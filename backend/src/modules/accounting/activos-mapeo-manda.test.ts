/**
 * La asignacion de cuentas MANDA sobre el texto al detectar activos fijos.
 *
 * El caso real: una COMERCIALIZADORA de equipo de computo. «Impresora
 * multifuncional» cae en el agrupador 156 por su texto Y por su ClaveProdServ
 * (4321...), asi que el detector le proponia como activo fijo todo su
 * inventario de reventa. Lo que una impresora ES depende de a que se dedica
 * quien la compra, y eso el texto no lo sabe: lo sabe la asignacion.
 */
jest.mock('../../config/database', () => ({ query: jest.fn() }));

import { detectarDesdeCompras } from './activos-fijos.service';

const { query } = require('../../config/database');

/** Un CFDI de compra con un solo concepto. */
const cfdi = (clave: string, desc: string, importe: number) => ({
  uuid: 'U1', serie: 'A', folio: '1', fecha: '2026-11-15',
  nombre_emisor: 'PROVEEDOR SA', rfc_emisor: 'PRO010101AA1',
  xml: `<Comprobante><Conceptos><Concepto ClaveProdServ="${clave}" ` +
       `Descripcion="${desc}" Importe="${importe}" Descuento="0"/></Conceptos></Comprobante>`,
});

/**
 * Encadena lo que pide `detectarDesdeCompras`, en orden:
 * mapa producto->cuenta, cuentas de activo por agrupador, los CFDI, los ya
 * registrados.
 */
function responder(mapeo: Array<[string, string]>, cfdis: any[]) {
  query.mockReset();
  query
    .mockResolvedValueOnce({ rows: mapeo.map(([clave_prod_serv, cuenta_codigo]) => ({ clave_prod_serv, cuenta_codigo })) })
    .mockResolvedValueOnce({ rows: [{ codigo: '156.01' }, { codigo: '154.01' }] })
    .mockResolvedValueOnce({ rows: cfdis })
    .mockResolvedValueOnce({ rows: [] });
}

const IMPRESORA = ['43211503', 'IMPRESORA MULTIFUNCIONAL A COLOR MARCA EPSON'] as const;

describe('una impresora para REVENDER no es activo fijo', () => {
  it('mapeada a inventario (115), el detector la deja en paz', async () => {
    responder([['43211503', '115.01']], [cfdi(...IMPRESORA, 20070)]);
    expect(await detectarDesdeCompras('c1', 2026, 11)).toEqual([]);
  });

  it('mapeada a gasto (601), tampoco se propone', async () => {
    responder([['43211503', '601.84']], [cfdi(...IMPRESORA, 20070)]);
    expect(await detectarDesdeCompras('c1', 2026, 11)).toEqual([]);
  });
});

describe('sin asignacion, el texto sigue mandando', () => {
  it('una impresora SIN mapear si se propone como activo', async () => {
    responder([], [cfdi(...IMPRESORA, 20070)]);
    const r = await detectarDesdeCompras('c1', 2026, 11);
    expect(r).toHaveLength(1);
    expect(r[0].deteccion).toBe('concepto');
    expect(r[0].cuenta_activo).toBe('156.01');
  });

  it('mapeada a una cuenta de activo, se propone por la CUENTA', async () => {
    responder([['43211503', '156.01']], [cfdi(...IMPRESORA, 20070)]);
    const r = await detectarDesdeCompras('c1', 2026, 11);
    expect(r).toHaveLength(1);
    expect(r[0].deteccion).toBe('cuenta');
  });
});
