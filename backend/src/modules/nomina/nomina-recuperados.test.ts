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
