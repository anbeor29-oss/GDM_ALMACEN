/**
 * LO QUE PRODUCCION DEJA A LA VISTA EN ALMACEN: el folio de la orden en el
 * Kardex y lo apartado en Existencias.
 *
 * Son los dos hilos de los que se jala para saber por que bajo un material. El
 * Kardex decia «PRODUCCION» y nada mas: no habia modo de llegar a la orden.
 */
import fs from 'fs';
import path from 'path';

jest.mock('../../config/database', () => ({ query: jest.fn(), transaction: jest.fn() }));

import { query } from '../../config/database';
import { kardexDeProducto } from './kardex.service';

const q = query as unknown as jest.Mock;
const ORDEN = '22222222-2222-2222-2222-222222222222';

const mov = (x: any) => ({
  created_at: '2026-12-26T10:00:00Z', movement_type: 'PRODUCTION_OUT', quantity: '20.000000',
  unit_cost: '38.000000', reference_type: 'orden_produccion', reference_id: ORDEN,
  reason: 'Orden OP-000002', user_email: 'quien@taller', almacen_code: 'GEN', almacen_name: 'General',
  inv_serie: null, inv_folio: null, proveedor: null, compra_uuid: null, orden_folio: 'OP-000002', ...x,
});

let movimientos: any[];
beforeEach(() => {
  q.mockReset().mockImplementation(async (sql: string) => {
    if (/FROM products/.test(sql)) return { rows: [{ id: 'p1', sku: 'ALAMBRE', name: 'Alambre', unit: 'KGM' }] };
    if (/AS saldo\b/.test(sql)) return { rows: [{ saldo: '100' }] };
    if (/m\.movement_type, m\.quantity/.test(sql)) return { rows: movimientos };
    if (/FROM warehouse_stock/.test(sql)) return { rows: [{ cantidad: '85', valor: '3230' }] };
    throw new Error(`Esta prueba no conoce la consulta:\n${sql}`);
  });
});

const kardex = async (...filas: any[]) => {
  movimientos = filas;
  return kardexDeProducto({ companyId: 'c1', productId: 'p1', anio: 2026, mes: 12 });
};

describe('EL KARDEX DICE DE QUE ORDEN ES', () => {
  it('con su folio, y con que abrirla', async () => {
    const k = await kardex(mov({}));
    expect(k.movimientos[0]).toMatchObject(
      { documento: 'OP-000002', ordenId: ORDEN, tipoNombre: 'Consumo a producción', salida: 20, saldo: 80 });
  });

  it('la devolucion ENTRA, y tambien dice de donde viene', async () => {
    const k = await kardex(mov({}), mov({ movement_type: 'PRODUCTION_RETURN', quantity: '5' }));
    expect(k.movimientos[1]).toMatchObject({ documento: 'OP-000002', entrada: 5, saldo: 85 });
  });

  it('una venta no se confunde con una orden', async () => {
    const k = await kardex(mov({ movement_type: 'SALE_OUT', reference_type: 'invoice',
                                 inv_serie: 'A', inv_folio: '7', orden_folio: null }));
    expect(k.movimientos[0]).toMatchObject({ documento: 'A-000007', ordenId: null });
  });

  it('SI LA ORDEN NO SE ENCUENTRA NO SE OFRECE ABRIRLA', async () => {
    const k = await kardex(mov({ orden_folio: null }));
    expect(k.movimientos[0]).toMatchObject({ documento: 'orden produccion', ordenId: null });
  });

  it('y se busca en la empresa del movimiento (G10)', async () => {
    await kardex();
    const sql = q.mock.calls.map((c) => c[0]).find((s) => /ordenes_produccion op/.test(s));
    expect(sql).toMatch(/op\.id = m\.reference_id\s+AND op\.company_id = m\.company_id/);
  });

  it('EL NOMBRE DEL DOCUMENTO ES EL MISMO QUE ESCRIBE PRODUCCION', () => {
    /* Son dos modulos que se hablan por una palabra. Si uno la cambia, el Kardex
     * se queda sin folio y nada truena. */
    const ordenes = fs.readFileSync(path.join(__dirname, '../produccion/ordenes.service.ts'), 'utf8');
    const kdx = fs.readFileSync(path.join(__dirname, 'kardex.service.ts'), 'utf8');
    const escribe = ordenes.match(/referenceType: '(\w+)'/)![1];
    expect(kdx).toContain(`m.reference_type = '${escribe}'`);
  });
});

describe('EXISTENCIAS ENSEÑA LO APARTADO', () => {
  const rutas = fs.readFileSync(path.join(__dirname, 'inventory.routes.ts'), 'utf8');
  const sub = rutas.match(/COALESCE\(\(SELECT SUM\(res\.cantidad\)[\s\S]*?AS apartado_produccion/)![0];

  it('de ese producto EN ESE ALMACEN, y solo lo que sigue apartado', () => {
    expect(sub).toMatch(/res\.warehouse_id = ws\.warehouse_id/);
    expect(sub).toMatch(/res\.product_id = ws\.product_id/);
    expect(sub).toMatch(/res\.estado = 'ACTIVA' AND res\.deleted_at IS NULL/);
  });
});
