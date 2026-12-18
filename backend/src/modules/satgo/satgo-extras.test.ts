/**
 * LOS ENDPOINTS QUE FALTABAN DE LA COLECCION.
 *
 * Lo que se fija aquí son las decisiones que, mal tomadas, mienten en la
 * dirección peligrosa:
 *
 *   · Un fallo de red NO es «este proveedor está limpio». «No se pudo
 *     comprobar» y «comprobado y limpio» son cosas distintas, y confundirlas
 *     hace deducir una factura que no ampara nada.
 *   · Un 404 del 69-B SÍ es buena noticia: significa que no está en la lista.
 *     Enseñarlo como error alarmaría por lo contrario de lo que pasa.
 *   · Un DEFINITIVO no deduce; un DESVIRTUADO sí. Tratarlos igual es injusto
 *     con uno y caro con el otro.
 */
jest.mock('axios');
jest.mock('./satgo.service', () => ({ accessToken: jest.fn().mockResolvedValue('jwt') }));

import axios from 'axios';
import {
  consultarEfos, estadoDeEfos, deducible, validarOpinionPdf, solicitarCfdiPorFolio,
} from './satgo-extras.service';

const get = axios.get as unknown as jest.Mock;
const post = axios.post as unknown as jest.Mock;

beforeEach(() => jest.clearAllMocks());

/* ══════════════════════════════════════════════════════════════════════════
 * EFOS — la lista del 69-B
 * ══════════════════════════════════════════════════════════════════════════ */
describe('en que etapa del 69-B esta un contribuyente', () => {
  it('definitivo: sus facturas NO amparan deduccion', () => {
    const e = estadoDeEfos({ rfc: 'X', publicacionDOFDefinitivos: '2025-04-01' });
    expect(e).toBe('definitivo');
    expect(deducible(e)).toBe(false);
  });

  it('presunto: todavia puede desvirtuar, pero tampoco deduce', () => {
    const e = estadoDeEfos({ rfc: 'X', publicacionDOFPresuntos: '2025-01-01' });
    expect(e).toBe('presunto');
    expect(deducible(e)).toBe(false);
  });

  /* LA DISTINCION QUE IMPORTA. Quien desvirtuo quedo limpio, y seguir
     tratandolo como EFO le cierra la puerta sin motivo. */
  it('desvirtuado: quedo limpio y SI deduce', () => {
    const e = estadoDeEfos({
      rfc: 'X', publicacionDOFPresuntos: '2025-01-01', publicacionDOFDesvirtuados: '2025-03-01',
    });
    expect(e).toBe('desvirtuado');
    expect(deducible(e)).toBe(true);
  });

  /* Y una sentencia favorable POSTERIOR deja sin efecto al definitivo. */
  it('sentencia favorable gana al definitivo anterior', () => {
    const e = estadoDeEfos({
      rfc: 'X', publicacionDOFDefinitivos: '2025-04-01',
      publicacionDOFSentenciaFavorable: '2026-02-01',
    });
    expect(e).toBe('sentencia-favorable');
    expect(deducible(e)).toBe(true);
  });

  it('sin expediente no hay etapa', () => {
    expect(estadoDeEfos(null)).toBe('ninguno');
    expect(deducible('ninguno')).toBe(true);
  });
});

describe('consultar un RFC contra el 69-B', () => {
  it('un 404 es BUENA noticia: no esta en la lista', async () => {
    get.mockResolvedValue({ status: 404, data: null });
    const r = await consultarEfos('AAA010101AAA');

    expect(r.enLista).toBe(false);
    expect(r.deducible).toBe(true);
    expect(r.consultado).toBe(true);
  });

  /* ESTA ES LA IMPORTANTE. Si un fallo de red se tradujera a «limpio», el
     usuario deduciria facturas de un EFO creyendo que lo comprobo. */
  it('un fallo de red NO se traduce a «esta limpio»', async () => {
    get.mockResolvedValue({ status: 500, data: null });
    const r = await consultarEfos('AAA010101AAA');

    expect(r.consultado).toBe(false);
    expect(r.deducible).toBeNull();
    expect(r.enLista).toBeNull();
    expect(r.motivo).toMatch(/no se pudo/i);
  });

  it('cuando si esta, dice en que etapa y si deduce', async () => {
    get.mockResolvedValue({
      status: 200,
      data: {
        rfc: 'BBB020202BBB', nombreContribuyente: 'FACTURERA SA',
        situacionContribuyente: 'Definitivo', publicacionDOFDefinitivos: '2025-04-01',
      },
    });
    const r = await consultarEfos('bbb020202bbb');

    expect(r.rfc).toBe('BBB020202BBB');          // normalizado
    expect(r.enLista).toBe(true);
    expect(r.estado).toBe('definitivo');
    expect(r.deducible).toBe(false);
    expect(r.nombre).toBe('FACTURERA SA');
  });

  it('no sale a la red con algo que no es un RFC', async () => {
    await expect(consultarEfos('ABC')).rejects.toThrow(/RFC/i);
    await expect(consultarEfos('')).rejects.toThrow();
    expect(get).not.toHaveBeenCalled();
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * VALIDAR LA OPINION EN PDF
 * ══════════════════════════════════════════════════════════════════════════ */
describe('validar una opinion de cumplimiento en PDF', () => {
  it('separa lo que dice el PAPEL de lo que dice el SAT', async () => {
    post.mockResolvedValue({
      status: 200,
      data: {
        datosDelPdf: { nombre: 'EMPRESA SA', rfc: 'AAA010101AAA', folio: 'F1', sentido: 'Positiva' },
        validacionSat: { esValido: true, folio: 'F1', rfc: 'AAA010101AAA', sentido: 'Positiva' },
        datosCoinciden: true,
      },
    });
    const r = await validarOpinionPdf(Buffer.from('%PDF-1.4'));

    expect(r.pdf.sentido).toBe('Positiva');
    expect(r.sat.sentido).toBe('Positiva');
    expect(r.coincide).toBe(true);
  });

  /* EL CASO QUE JUSTIFICA LA FUNCION: el QR es real pero el texto fue
     retocado. Si solo se mirara `esValido`, pasaria por buena. */
  it('detecta un PDF cuyo QR es valido pero el texto fue alterado', async () => {
    post.mockResolvedValue({
      status: 200,
      data: {
        datosDelPdf: { rfc: 'AAA010101AAA', sentido: 'Positiva' },
        validacionSat: { esValido: true, sentido: 'Negativa' },
        datosCoinciden: false,
      },
    });
    const r = await validarOpinionPdf(Buffer.from('%PDF-1.4'));

    expect(r.sat.valido).toBe(true);     // el QR existe
    expect(r.coincide).toBe(false);      // pero el papel miente
    expect(r.pdf.sentido).not.toBe(r.sat.sentido);
  });

  it('sin PDF no sale a la red', async () => {
    await expect(validarOpinionPdf(Buffer.alloc(0))).rejects.toThrow(/PDF/i);
    expect(post).not.toHaveBeenCalled();
  });

  it('un error del validador no se cuenta como validado', async () => {
    post.mockResolvedValue({ status: 502, data: null });
    const r = await validarOpinionPdf(Buffer.from('%PDF'));
    expect(r.ok).toBe(false);
    expect(r.coincide).toBeNull();
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * SOLICITAR UN CFDI POR FOLIO
 * ══════════════════════════════════════════════════════════════════════════ */
describe('pedir UN CFDI por folio fiscal', () => {
  const cred = { rfc: 'AAA010101AAA', cer: Buffer.from('c'), key: Buffer.from('k'), password: 'p' };
  const UUID = 'C5A76A62-2AEA-4E41-ABAF-D0A3A5E10607';

  it('manda el folio y devuelve el id de solicitud', async () => {
    post.mockResolvedValue({ status: 200, data: { success: true, idSolicitud: 'S-1' } });
    const r = await solicitarCfdiPorFolio(cred, UUID);

    expect(post.mock.calls[0][0]).toContain('/SatWebService/solicita-folio');
    expect(post.mock.calls[0][2].params.folio).toBe(UUID);
    expect(r.idSolicitud).toBe('S-1');
    expect(r.ok).toBe(true);
  });

  it('un UUID incompleto no sale a la red', async () => {
    await expect(solicitarCfdiPorFolio(cred, 'ABC')).rejects.toThrow(/folio|UUID/i);
    expect(post).not.toHaveBeenCalled();
  });

  it('un rechazo del SAT se dice, no se disfraza', async () => {
    post.mockResolvedValue({ status: 200, data: { success: false, errorMessage: 'No existe' } });
    const r = await solicitarCfdiPorFolio(cred, UUID);
    expect(r.ok).toBe(false);
    expect(r.motivo).toBe('No existe');
  });
});
