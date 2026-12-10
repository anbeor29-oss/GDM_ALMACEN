/**
 * Asignar la cuenta de un producto no puede romperse por lo LARGA que sea su
 * descripcion.
 *
 * El caso real: una ClaveProdServ cuya descripcion en el CFDI pasaba de 300
 * caracteres (equipo con numero de serie, modelo y garantia). La columna es
 * VARCHAR(300), Postgres rechazaba el renglon entero y el producto quedaba
 * IMPOSIBLE de asignar — sin un solo mensaje en pantalla.
 */
jest.mock('../../config/database', () => ({ query: jest.fn() }));

import { recorteDescripcion, asignarCuentaProducto } from './ventas-cuentas.service';
import { asignarCuentaProductoCompra } from './compras-cuentas.service';

const { query } = require('../../config/database');

/** El tope de la columna `descripcion` en ambas tablas. */
const TOPE = 300;

/** Una descripcion como las que manda el SAT: el campo admite hasta 1,000. */
const LARGA =
  'IMPRESORA MULTIFUNCIONAL A COLOR MARCA EPSON, MODELO L15150, NUMERO DE SERIE ' +
  'X4K9920381, INCLUYE TANQUE DE TINTA ORIGINAL, CABLE USB, GUIA DE INSTALACION Y ' +
  'POLIZA DE GARANTIA POR 12 MESES CONTRA DEFECTOS DE FABRICACION, ENTREGA EN ' +
  'DOMICILIO DEL CLIENTE CONFORME AL CONTRATO ABIERTO NUMERO SA-2026-0417 DE LA ' +
  'SECRETARIA DE ADMINISTRACION Y FINANZAS DEL ESTADO';

describe('recorteDescripcion', () => {
  it('corta en el tope de la columna', () => {
    expect(LARGA.length).toBeGreaterThan(TOPE);          // el caso es real
    expect(recorteDescripcion(LARGA)!.length).toBe(TOPE);
  });

  it('deja intacta una descripcion que si cabe', () => {
    expect(recorteDescripcion('TONER GENERICO NEGRO W2020A')).toBe('TONER GENERICO NEGRO W2020A');
  });

  it('vacio, espacios y nulo valen null (no cadena vacia)', () => {
    expect(recorteDescripcion('')).toBeNull();
    expect(recorteDescripcion('    ')).toBeNull();
    expect(recorteDescripcion(null)).toBeNull();
    expect(recorteDescripcion(undefined)).toBeNull();
  });
});

describe('lo que llega a la base', () => {
  beforeEach(() => { query.mockReset(); query.mockResolvedValue({ rows: [] }); });

  it('VENTAS guarda la descripcion ya recortada', async () => {
    await asignarCuentaProducto('c1', '43211503', LARGA, '401-01');
    const [, params] = query.mock.calls[0];
    expect(params[2].length).toBe(TOPE);
    expect(params[3]).toBe('401-01');
  });

  it('COMPRAS tambien: la tabla espejo tiene el mismo tope', async () => {
    await asignarCuentaProductoCompra('c1', '43211503', LARGA, '115-01');
    const [, params] = query.mock.calls[0];
    expect(params[2].length).toBe(TOPE);
  });

  it('la cuenta sigue recortandose a 40, que es SU tope', async () => {
    await asignarCuentaProducto('c1', '43211503', 'X', 'A'.repeat(60));
    expect(query.mock.calls[0][1][3].length).toBe(40);
  });

  it('sin clave no se escribe nada', async () => {
    expect(await asignarCuentaProducto('c1', '', LARGA, '401-01')).toBe(false);
    expect(query).not.toHaveBeenCalled();
  });
});
