/**
 * Timbres de nómina RECUPERADOS: el envío al trabajador y los filtros.
 *
 * Lo que se cuida aquí:
 *   · que el PDF y el XML se manden con el MISMO nombre, el UUID — es lo que
 *     hace que el par quede emparejado en el escritorio de quien lo recibe;
 *   · que el correo se resuelva (el tecleado manda sobre el del expediente) y
 *     que cuando no hay se diga DE QUIÉN falta, no «falta un correo»;
 *   · que los filtros se apliquen EN LA BASE y que el «hasta» sea inclusivo:
 *     quien escribe 31/12 espera que el 31 entre.
 */
jest.mock('../../config/database', () => ({ query: jest.fn() }));
jest.mock('./pdf-recibo.service', () => ({ construirReciboPDF: jest.fn() }));
jest.mock('../mailer/mailer.service', () => ({ sendInvoiceMail: jest.fn() }));

import * as svc from './nomina-recuperados.service';

const { query } = require('../../config/database');
const { sendInvoiceMail } = require('../mailer/mailer.service');
const { construirReciboPDF } = require('./pdf-recibo.service');

const UUID = '938c9816-1c87-416f-ab3f-28ff3ce807c7';
const EN_MAYUS = UUID.toUpperCase();
const CFDI = { xml: '<cfdi:Comprobante/>', nombre_receptor: 'ANA SOFIA MENDEZ CASTRO', rfc_receptor: 'MECA920308EF3' };

beforeEach(() => {
  jest.clearAllMocks();
  sendInvoiceMail.mockResolvedValue({ messageId: 'x', recipients: ['a@b.com'], attached: 2, skipped: [] });
  construirReciboPDF.mockResolvedValue({ buffer: Buffer.from('%PDF'), nombre: `${EN_MAYUS}.pdf`, timbrado: true });
});

describe('el envío al trabajador', () => {
  it('manda PDF y XML con el UUID por nombre, y en mayúsculas', async () => {
    query.mockResolvedValueOnce({ rows: [CFDI] });                    // el CFDI
    const r = await svc.enviarPorCorreo('c1', UUID, { correo: 'ana@empresa.mx' });

    expect(r.enviadoA).toBe('ana@empresa.mx');
    const arg = sendInvoiceMail.mock.calls[0][0];
    expect(arg.attachments).toEqual([
      { kind: 'nomina_recuperado_pdf', id: EN_MAYUS },
      { kind: 'nomina_recuperado_xml', id: EN_MAYUS },
    ]);
    expect(arg.message).toContain(EN_MAYUS);     // el folio fiscal va en el cuerpo
  });

  it('si no se teclea correo, usa el del expediente del trabajador', async () => {
    query
      .mockResolvedValueOnce({ rows: [CFDI] })
      .mockResolvedValueOnce({ rows: [{ email: 'delexpediente@empresa.mx' }] });
    const r = await svc.enviarPorCorreo('c1', UUID);
    expect(r.enviadoA).toBe('delexpediente@empresa.mx');
  });

  it('el correo tecleado MANDA sobre el del expediente', async () => {
    query.mockResolvedValueOnce({ rows: [CFDI] });
    const r = await svc.enviarPorCorreo('c1', UUID, { correo: 'otro@empresa.mx' });
    expect(r.enviadoA).toBe('otro@empresa.mx');
    expect(query).toHaveBeenCalledTimes(1);      // ni se asoma al expediente
  });

  it('sin correo en ningún lado, dice DE QUIÉN falta', async () => {
    query
      .mockResolvedValueOnce({ rows: [CFDI] })
      .mockResolvedValueOnce({ rows: [] });
    await expect(svc.enviarPorCorreo('c1', UUID)).rejects.toThrow(/ANA SOFIA MENDEZ CASTRO/);
    expect(sendInvoiceMail).not.toHaveBeenCalled();
  });

  it('un correo mal escrito no se intenta mandar', async () => {
    query.mockResolvedValueOnce({ rows: [CFDI] });
    await expect(svc.enviarPorCorreo('c1', UUID, { correo: 'ana(arroba)empresa' }))
      .rejects.toThrow(/no parece un correo válido/);
    expect(sendInvoiceMail).not.toHaveBeenCalled();
  });

  it('si el timbre no está en la bóveda, no inventa nada', async () => {
    query.mockResolvedValueOnce({ rows: [] });
    await expect(svc.enviarPorCorreo('c1', UUID, { correo: 'ana@empresa.mx' })).rejects.toThrow();
    expect(sendInvoiceMail).not.toHaveBeenCalled();
  });
});

describe('el PDF', () => {
  it('se arma con el formato DETALLADO y se llama como el UUID', async () => {
    query.mockResolvedValueOnce({ rows: [CFDI] });
    const r = await svc.pdfDeUuid('c1', UUID);
    expect(r.nombre).toBe(`${EN_MAYUS}.pdf`);
    const a = construirReciboPDF.mock.calls[0][0];
    /* Forzado a propósito: el formato clásico se apoya en el periodo de nómina
     * de NEXO, y un timbre de la bóveda no tiene periodo propio. */
    expect(a.formato).toBe('detallado');
    expect(a.timbrado).toBe(true);
  });
});

describe('los filtros se aplican en la BASE', () => {
  const sqlDe = () => String(query.mock.calls[0][0]).replace(/\s+/g, ' ');
  const paramsDe = () => query.mock.calls[0][1];

  beforeEach(() => query.mockResolvedValue({ rows: [] }));

  it('sin filtros no agrega condiciones de más', async () => {
    await svc.listar('c1');
    expect(sqlDe()).not.toMatch(/fecha_emision >=|ILIKE|uuid LIKE/);
    expect(paramsDe()).toEqual(['c1']);
  });

  it('el «hasta» es INCLUSIVO (compara contra el día siguiente)', async () => {
    await svc.listar('c1', { hasta: '2026-12-31' });
    expect(sqlDe()).toContain('::date + 1');
    expect(paramsDe()).toContain('2026-12-31');
  });

  it('el nombre busca también por RFC', async () => {
    await svc.listar('c1', { nombre: 'mendez' });
    expect(sqlDe()).toMatch(/nombre_receptor ILIKE .* OR .*rfc_receptor ILIKE/);
    expect(paramsDe()).toContain('%mendez%');
  });

  it('el folio fiscal busca por el PRINCIPIO y en mayúsculas', async () => {
    await svc.listar('c1', { uuid: '938c98' });
    expect(sqlDe()).toContain('c.uuid LIKE');
    expect(paramsDe()).toContain('938C98%');
  });

  it('se pueden combinar todos a la vez', async () => {
    await svc.listar('c1', { anio: 2026, desde: '2026-01-01', hasta: '2026-12-31', nombre: 'ruiz', uuid: 'AB' });
    const p = paramsDe();
    expect(p).toEqual(['c1', 2026, '2026-01-01', '2026-12-31', '%ruiz%', 'AB%']);
  });
});

/* ─────────────────────────────────────────────────────────────────────────
   ENVÍO EN BLOQUE
   Lo que se cuida: que uno que falla no se lleve a los demás, que quien se
   queda fuera salga NOMBRADO con el motivo, y que falta de correo (un dato
   que el usuario puede arreglar) se distinga de un error de verdad.
   ───────────────────────────────────────────────────────────────────────── */
describe('envío en bloque', () => {
  const U2 = 'ab000000-0000-0000-0000-000000000002';
  const CFDI2 = { xml: '<x/>', nombre_receptor: 'JORGE ALBERTO PEREZ LIMA', rfc_receptor: 'PELJ850620CD2' };

  /** Para cada UUID el servicio pide: CFDI (nombre), núm. de empleado, CFDI
   *  otra vez (dentro de enviarPorCorreo) y el correo del expediente. */
  const unRecibo = (cfdi: any, num: string, email: string | null) => {
    query.mockResolvedValueOnce({ rows: [cfdi] })
         .mockResolvedValueOnce({ rows: num ? [{ num_empleado: num }] : [] })
         .mockResolvedValueOnce({ rows: [cfdi] })
         .mockResolvedValueOnce({ rows: email ? [{ email }] : [] });
  };

  it('manda los dos y los cuenta', async () => {
    unRecibo(CFDI, '003', 'ana@empresa.mx');
    unRecibo(CFDI2, '004', 'jorge@empresa.mx');
    const r = await svc.enviarVariosPorCorreo('c1', [UUID, U2]);

    expect(r.enviados).toBe(2);
    expect(r.fallidos).toBe(0);
    expect(sendInvoiceMail).toHaveBeenCalledTimes(2);
    expect(r.detalle.map((d) => d.correo)).toEqual(['ana@empresa.mx', 'jorge@empresa.mx']);
  });

  it('a quien no tiene correo se le OMITE y se le NOMBRA; el otro sí sale', async () => {
    unRecibo(CFDI, '003', null);                       // sin correo
    unRecibo(CFDI2, '004', 'jorge@empresa.mx');
    const r = await svc.enviarVariosPorCorreo('c1', [UUID, U2]);

    expect(r.enviados).toBe(1);
    expect(r.omitidos).toBe(1);
    expect(r.fallidos).toBe(0);                        // falta un dato, no es un error
    const fuera = r.detalle.find((d) => d.estado === 'OMITIDO')!;
    expect(fuera.nombre).toBe('ANA SOFIA MENDEZ CASTRO');
    expect(fuera.num_empleado).toBe('003');
    expect(fuera.mensaje).toContain('ANA SOFIA MENDEZ CASTRO');
    expect(sendInvoiceMail).toHaveBeenCalledTimes(1);  // el otro NO se detuvo
  });

  it('un error de verdad cuenta como FALLO, no como omitido', async () => {
    unRecibo(CFDI, '003', 'ana@empresa.mx');
    sendInvoiceMail.mockRejectedValueOnce(new Error('SMTP no responde'));
    const r = await svc.enviarVariosPorCorreo('c1', [UUID]);

    expect(r.fallidos).toBe(1);
    expect(r.omitidos).toBe(0);
    expect(r.detalle[0].mensaje).toContain('SMTP');
  });

  it('el UUID repetido se manda UNA vez', async () => {
    unRecibo(CFDI, '003', 'ana@empresa.mx');
    const r = await svc.enviarVariosPorCorreo('c1', [UUID, UUID.toUpperCase()]);
    expect(r.detalle).toHaveLength(1);
    expect(sendInvoiceMail).toHaveBeenCalledTimes(1);
  });

  it('sin nada marcado no se manda nada', async () => {
    await expect(svc.enviarVariosPorCorreo('c1', [])).rejects.toThrow(/ningún recibo/i);
    expect(sendInvoiceMail).not.toHaveBeenCalled();
  });

  it('una tanda enorme se rechaza en vez de tumbar el correo', async () => {
    const muchos = Array.from({ length: 201 }, (_, i) => `ab000000-0000-0000-0000-${String(i).padStart(12, '0')}`);
    await expect(svc.enviarVariosPorCorreo('c1', muchos)).rejects.toThrow(/tandas de 200/i);
    expect(sendInvoiceMail).not.toHaveBeenCalled();
  });
});
