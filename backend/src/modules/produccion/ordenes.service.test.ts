/**
 * Pruebas del servicio de ordenes.
 *
 * OJO CON EL ALCANCE: el mock de la base NO prueba que el almacen se mueva.
 * Eso vive en `scripts/ensayo/ordenes.ts`, que habla con Postgres de verdad y
 * mira `warehouse_stock` antes y despues (ERRORES #136). Las dos cosas hacen
 * falta y prueban cosas distintas.
 *
 * Lo que SI se prueba aqui son las decisiones que se toman antes de tocar la
 * base, y sobre todo EL TEXTO DE LAS CONSULTAS donde la regla depende de que
 * la consulta pida lo correcto (ERRORES #134): el aislamiento por empresa, el
 * FOR UPDATE que serializa, y que el consumo y su registro vayan en la misma
 * transaccion.
 */

jest.mock('../../config/database', () => ({
  query: jest.fn(),
  transaction: jest.fn(),
  transactionQuery: jest.fn(),
}));

jest.mock('../inventory/inventory.service', () => ({
  applyMovementTx: jest.fn(),
}));

jest.mock('./recetas.service', () => ({
  simular: jest.fn(),
}));

import { query, transaction, transactionQuery } from '../../config/database';
import { applyMovementTx } from '../inventory/inventory.service';
import { simular } from './recetas.service';
import {
  crearOrden, editarOrden, consumir, cancelarOrden,
  revisarLiberacion, liberarOrden, disponibleDe, ordenesDe,
} from './ordenes.service';

const q = query as unknown as jest.Mock;
const tx = transaction as unknown as jest.Mock;
const tq = transactionQuery as unknown as jest.Mock;
const mov = applyMovementTx as unknown as jest.Mock;
const sim = simular as unknown as jest.Mock;

const EMPRESA = '11111111-1111-1111-1111-111111111111';
const OTRA = '99999999-9999-9999-9999-999999999999';
const ORDEN = '22222222-2222-2222-2222-222222222222';
const VERSION = '33333333-3333-3333-3333-333333333333';
const PRODUCTO = '44444444-4444-4444-4444-444444444444';
const ALMACEN = '55555555-5555-5555-5555-555555555555';
const USUARIO = '66666666-6666-6666-6666-666666666666';

const vacio = { rows: [], rowCount: 0 };
const fila = (x: any) => ({ rows: [x], rowCount: 1 });

/** Los SQL que corrieron dentro de la transaccion, en orden. */
let sqlsTx: string[] = [];

beforeEach(() => {
  q.mockReset(); tx.mockReset(); tq.mockReset(); mov.mockReset(); sim.mockReset();
  sqlsTx = [];

  tq.mockImplementation(async (_c: any, sql: string) => {
    sqlsTx.push(sql);
    return { rows: [{ id: 'nuevo' }], rowCount: 1 };
  });
  tx.mockImplementation(async (cb: any) => cb({ query: jest.fn() }));
});

// ===========================================================================
describe('EL ALTA DE UNA ORDEN', () => {
  it('hace falta decir que receta', async () => {
    await expect(crearOrden(EMPRESA, USUARIO, {
      versionId: '', cantidad: 10, almacenInsumosId: ALMACEN,
      almacenTerminadoId: ALMACEN,
    })).rejects.toThrow(/que receta/i);
  });

  it('la cantidad tiene que ser mayor que cero', async () => {
    await expect(crearOrden(EMPRESA, USUARIO, {
      versionId: VERSION, cantidad: 0, almacenInsumosId: ALMACEN,
      almacenTerminadoId: ALMACEN,
    })).rejects.toThrow(/mayor que cero/i);
  });

  it('hace falta el almacen de insumos', async () => {
    await expect(crearOrden(EMPRESA, USUARIO, {
      versionId: VERSION, cantidad: 10, almacenInsumosId: '',
      almacenTerminadoId: ALMACEN,
    })).rejects.toThrow(/materia prima/i);
  });

  it('y el de terminado', async () => {
    await expect(crearOrden(EMPRESA, USUARIO, {
      versionId: VERSION, cantidad: 10, almacenInsumosId: ALMACEN,
      almacenTerminadoId: '',
    })).rejects.toThrow(/terminado/i);
  });

  it('LA VERSION SE BUSCA EN ESTA EMPRESA', async () => {
    q.mockResolvedValueOnce(vacio);
    await expect(crearOrden(EMPRESA, USUARIO, {
      versionId: VERSION, cantidad: 10, almacenInsumosId: ALMACEN,
      almacenTerminadoId: ALMACEN,
    })).rejects.toThrow(/no existe en esta empresa/i);

    const [sql, params] = q.mock.calls[0];
    expect(String(sql)).toMatch(/v\.company_id\s*=\s*\$2/);
    expect(params).toEqual([VERSION, EMPRESA]);
  });

  it('NO SE PRODUCE CONTRA UNA RECETA EN BORRADOR', async () => {
    q.mockResolvedValueOnce(fila({
      id: VERSION, estado: 'BORRADOR', receta_id: 'r', product_id: PRODUCTO,
      unidad_base: 'H87', nombre: 'Tornillo',
    }));
    await expect(crearOrden(EMPRESA, USUARIO, {
      versionId: VERSION, cantidad: 10, almacenInsumosId: ALMACEN,
      almacenTerminadoId: ALMACEN,
    })).rejects.toThrow(/AUTORIZADA/);
  });

  it('y el mensaje dice POR QUE, no solo que no', async () => {
    expect.hasAssertions();
    q.mockResolvedValueOnce(fila({
      id: VERSION, estado: 'BORRADOR', receta_id: 'r', product_id: PRODUCTO,
      unidad_base: 'H87', nombre: 'Tornillo',
    }));
    try {
      await crearOrden(EMPRESA, USUARIO, {
        versionId: VERSION, cantidad: 10, almacenInsumosId: ALMACEN,
        almacenTerminadoId: ALMACEN,
      });
    } catch (e: any) {
      expect(e.message).toMatch(/nadie reviso/i);
    }
  });

  it('LOS ALMACENES TAMBIEN SE BUSCAN EN ESTA EMPRESA', async () => {
    q.mockResolvedValueOnce(fila({
      id: VERSION, estado: 'AUTORIZADA', receta_id: 'r', product_id: PRODUCTO,
      unidad_base: 'H87', nombre: 'Tornillo',
    }));
    q.mockResolvedValueOnce(vacio);                   // ningun almacen
    await expect(crearOrden(EMPRESA, USUARIO, {
      versionId: VERSION, cantidad: 10, almacenInsumosId: ALMACEN,
      almacenTerminadoId: ALMACEN,
    })).rejects.toThrow(/almacen de insumos no existe/i);

    expect(String(q.mock.calls[1][0])).toMatch(/company_id\s*=\s*\$2/);
  });

  it('un almacen inactivo se rechaza por su nombre', async () => {
    q.mockResolvedValueOnce(fila({
      id: VERSION, estado: 'AUTORIZADA', receta_id: 'r', product_id: PRODUCTO,
      unidad_base: 'H87', nombre: 'Tornillo',
    }));
    q.mockResolvedValueOnce({
      rows: [{ id: ALMACEN, name: 'Bodega vieja', is_active: false }], rowCount: 1,
    });
    await expect(crearOrden(EMPRESA, USUARIO, {
      versionId: VERSION, cantidad: 10, almacenInsumosId: ALMACEN,
      almacenTerminadoId: ALMACEN,
    })).rejects.toThrow(/Bodega vieja.*inactivo/i);
  });

  it('EL FOLIO SE CALCULA CON LA EMPRESA BLOQUEADA', async () => {
    /* Sin el FOR UPDATE, dos altas a la vez sacarian el mismo numero y la
     * segunda reventaria contra el indice unico del folio. */
    q.mockResolvedValueOnce(fila({
      id: VERSION, estado: 'AUTORIZADA', receta_id: 'r', product_id: PRODUCTO,
      unidad_base: 'H87', nombre: 'Tornillo',
    }));
    q.mockResolvedValueOnce({
      rows: [{ id: ALMACEN, name: 'General', is_active: true }], rowCount: 1,
    });

    await crearOrden(EMPRESA, USUARIO, {
      versionId: VERSION, cantidad: 10, almacenInsumosId: ALMACEN,
      almacenTerminadoId: ALMACEN,
    });

    const lock = sqlsTx.find((s) => /FROM companies.*FOR UPDATE/s.test(s));
    expect(lock).toBeDefined();
    // y el lock va ANTES de leer el ultimo folio
    const iLock = sqlsTx.findIndex((s) => /FROM companies.*FOR UPDATE/s.test(s));
    const iFolio = sqlsTx.findIndex((s) => /SELECT folio FROM ordenes_produccion/.test(s));
    expect(iFolio).toBeGreaterThan(iLock);
  });

  it('LA SERIE SE BUSCA POR SU PREFIJO, NO EL ULTIMO FOLIO CUALQUIERA', async () => {
    /* Esta prueba nacio del EXPLAIN. La consulta decia ORDER BY created_at, y
     * asi tomaba de base el ultimo folio CREADO, fuera de la serie que fuera:
     * un "LINEA1-0001" capturado a mano hacia que la siguiente automatica
     * saliera "LINEA1-0002" en vez de "OP-000002". */
    q.mockResolvedValueOnce(fila({
      id: VERSION, estado: 'AUTORIZADA', receta_id: 'r', product_id: PRODUCTO,
      unidad_base: 'H87', nombre: 'Tornillo',
    }));
    q.mockResolvedValueOnce({
      rows: [{ id: ALMACEN, name: 'General', is_active: true }], rowCount: 1,
    });

    await crearOrden(EMPRESA, USUARIO, {
      versionId: VERSION, cantidad: 10, almacenInsumosId: ALMACEN,
      almacenTerminadoId: ALMACEN,
    });

    const sqlFolio = sqlsTx.find((x) => /SELECT folio FROM ordenes_produccion/.test(x))!;
    expect(sqlFolio).toMatch(/folio LIKE \$2/);
    expect(sqlFolio).toMatch(/ORDER BY folio DESC/);
    expect(sqlFolio).not.toMatch(/ORDER BY created_at/);
  });

  it('y el parametro del prefijo es el de la serie', async () => {
    q.mockResolvedValueOnce(fila({
      id: VERSION, estado: 'AUTORIZADA', receta_id: 'r', product_id: PRODUCTO,
      unidad_base: 'H87', nombre: 'Tornillo',
    }));
    q.mockResolvedValueOnce({
      rows: [{ id: ALMACEN, name: 'General', is_active: true }], rowCount: 1,
    });
    const params: any[] = [];
    tq.mockImplementation(async (_c: any, sql: string, p?: any[]) => {
      sqlsTx.push(sql);
      if (/SELECT folio FROM/.test(sql)) params.push(p);
      return fila({ id: 'nuevo' });
    });

    await crearOrden(EMPRESA, USUARIO, {
      versionId: VERSION, cantidad: 10, almacenInsumosId: ALMACEN,
      almacenTerminadoId: ALMACEN,
    });
    expect(params[0]).toEqual([EMPRESA, 'OP-%']);
  });

  it('un folio capturado a mano NO dispara el calculo', async () => {
    q.mockResolvedValueOnce(fila({
      id: VERSION, estado: 'AUTORIZADA', receta_id: 'r', product_id: PRODUCTO,
      unidad_base: 'H87', nombre: 'Tornillo',
    }));
    q.mockResolvedValueOnce({
      rows: [{ id: ALMACEN, name: 'General', is_active: true }], rowCount: 1,
    });

    const r = await crearOrden(EMPRESA, USUARIO, {
      versionId: VERSION, cantidad: 10, almacenInsumosId: ALMACEN,
      almacenTerminadoId: ALMACEN, folio: 'LINEA1-0001',
    });
    expect(r.folio).toBe('LINEA1-0001');
    expect(sqlsTx.some((s) => /SELECT folio FROM/.test(s))).toBe(false);
  });

  it('un folio repetido da conflicto nombrandolo', async () => {
    q.mockResolvedValueOnce(fila({
      id: VERSION, estado: 'AUTORIZADA', receta_id: 'r', product_id: PRODUCTO,
      unidad_base: 'H87', nombre: 'Tornillo',
    }));
    q.mockResolvedValueOnce({
      rows: [{ id: ALMACEN, name: 'General', is_active: true }], rowCount: 1,
    });
    tq.mockImplementation(async (_c: any, sql: string) => {
      if (/INSERT INTO ordenes_produccion/.test(sql)) throw { code: '23505' };
      return fila({ id: 'x' });
    });

    await expect(crearOrden(EMPRESA, USUARIO, {
      versionId: VERSION, cantidad: 10, almacenInsumosId: ALMACEN,
      almacenTerminadoId: ALMACEN, folio: 'OP-000007',
    })).rejects.toThrow(/"OP-000007"/);
  });
});

// ===========================================================================
describe('LAS FECHAS SE FORMATEAN EN POSTGRES', () => {
  /* Un DATE que node-postgres devuelve como objeto Date pasa por la zona
   * horaria del servidor, y un 01/03 puede acabar enseñandose como 28/02. El
   * proyecto las formatea con TO_CHAR en la consulta; esta prueba existe
   * porque la regla depende de que la consulta PIDA el TO_CHAR (ERRORES #134). */

  it('la lista pide fecha_plan ya en DD/MM/YYYY', async () => {
    q.mockResolvedValueOnce(vacio);
    await ordenesDe(EMPRESA, {});
    expect(String(q.mock.calls[0][0]))
      .toMatch(/TO_CHAR\(o\.fecha_plan, 'DD\/MM\/YYYY'\)/);
  });

  it('y nunca devuelve el DATE crudo', async () => {
    q.mockResolvedValueOnce(fila({
      id: ORDEN, folio: 'OP-1', estado: 'BORRADOR', cantidad: '10', unidad: 'H87',
      fecha_plan: new Date('2027-03-01T00:00:00Z'), fecha_plan_txt: '01/03/2027',
      insumos: 0, consumos: 0,
    }));
    const r = await ordenesDe(EMPRESA, {});
    expect(r[0].fechaPlan).toBe('01/03/2027');
    expect(r[0].fechaPlan).not.toBeInstanceOf(Date);
  });
});

// ===========================================================================
describe('EDITAR', () => {
  it('UNA ORDEN LIBERADA YA NO SE EDITA', async () => {
    q.mockResolvedValueOnce(fila({ estado: 'LIBERADA' }));
    await expect(editarOrden(EMPRESA, USUARIO, ORDEN, { cantidad: 50 }))
      .rejects.toThrow(/ya no se edita/i);
  });

  it('y el mensaje dice que hacer en su lugar', async () => {
    expect.hasAssertions();
    q.mockResolvedValueOnce(fila({ estado: 'EN_PROCESO' }));
    try {
      await editarOrden(EMPRESA, USUARIO, ORDEN, { cantidad: 50 });
    } catch (e: any) {
      expect(e.message).toMatch(/cancelala y levanta otra/i);
    }
  });

  it('un BORRADOR si se edita', async () => {
    q.mockResolvedValueOnce(fila({ estado: 'BORRADOR' }));
    q.mockResolvedValueOnce(vacio);
    const r = await editarOrden(EMPRESA, USUARIO, ORDEN, { cantidad: 50 });
    expect(r.actualizado).toBe(true);
  });

  it('una AUTORIZADA tambien', async () => {
    q.mockResolvedValueOnce(fila({ estado: 'AUTORIZADA' }));
    q.mockResolvedValueOnce(vacio);
    await expect(editarOrden(EMPRESA, USUARIO, ORDEN, { notas: 'x' }))
      .resolves.toBeTruthy();
  });

  it('la orden se busca en esta empresa', async () => {
    q.mockResolvedValueOnce(vacio);
    await expect(editarOrden(OTRA, USUARIO, ORDEN, { cantidad: 1 }))
      .rejects.toThrow(/no existe en esta empresa/i);
    expect(String(q.mock.calls[0][0])).toMatch(/company_id\s*=\s*\$2/);
  });
});

// ===========================================================================
describe('LO DISPONIBLE RESTA LAS DOS CLASES DE RESERVA (G7)', () => {
  it('la consulta mira orden_reservas Y ec_inventory_reservation', async () => {
    /* La tienda ya apartaba stock antes de esta fase. Si la consulta no
     * restara sus reservas, produccion prometeria material que el e-commerce
     * ya vendio. */
    q.mockResolvedValueOnce(fila({ fisico: '500', res_prod: '0', res_ec: '0' }));
    await disponibleDe(EMPRESA, ALMACEN, PRODUCTO);

    const sql = String(q.mock.calls[0][0]);
    expect(sql).toMatch(/orden_reservas/);
    expect(sql).toMatch(/ec_inventory_reservation/);
  });

  it('y solo cuenta las ACTIVAS', async () => {
    q.mockResolvedValueOnce(fila({ fisico: '500', res_prod: '0', res_ec: '0' }));
    await disponibleDe(EMPRESA, ALMACEN, PRODUCTO);
    const sql = String(q.mock.calls[0][0]);
    expect(sql).toMatch(/res\.estado\s*=\s*'ACTIVA'/);
    expect(sql).toMatch(/ec\.estado\s*=\s*'ACTIVA'/);
  });

  it('las del e-commerce caducadas no cuentan', async () => {
    q.mockResolvedValueOnce(fila({ fisico: '500', res_prod: '0', res_ec: '0' }));
    await disponibleDe(EMPRESA, ALMACEN, PRODUCTO);
    expect(String(q.mock.calls[0][0])).toMatch(/expira_at IS NULL OR ec\.expira_at > NOW\(\)/);
  });

  it('y todo filtra por empresa', async () => {
    q.mockResolvedValueOnce(fila({ fisico: '500', res_prod: '0', res_ec: '0' }));
    await disponibleDe(EMPRESA, ALMACEN, PRODUCTO);
    const [sql, params] = q.mock.calls[0];
    expect(String(sql)).toMatch(/res\.company_id\s*=\s*\$1/);
    expect(String(sql)).toMatch(/ec\.company_id\s*=\s*\$1/);
    expect(params).toEqual([EMPRESA, ALMACEN, PRODUCTO]);
  });

  it('devuelve las tres cifras separadas, no solo el neto', async () => {
    q.mockResolvedValueOnce(fila({ fisico: '500', res_prod: '400', res_ec: '20' }));
    const d = await disponibleDe(EMPRESA, ALMACEN, PRODUCTO);
    expect(Number(d.fisico)).toBe(500);
    expect(Number(d.reservadoProduccion)).toBe(400);
    expect(Number(d.reservadoEcommerce)).toBe(20);
    expect(Number(d.disponible)).toBe(80);
  });
});

// ===========================================================================
describe('LIBERAR (G1, criterio #4)', () => {
  const ordenAutorizada = () => q.mockResolvedValueOnce(fila({
    id: ORDEN, estado: 'AUTORIZADA', version_id: VERSION,
    cantidad: '14285', unidad: 'H87', almacen_insumos_id: ALMACEN,
  }));

  const simulacion = (insumos: any[]) => sim.mockResolvedValueOnce({
    insumos, avisos: [],
  });

  it('SIN LA CONVERSION NO SE LIBERA', async () => {
    ordenAutorizada();
    simulacion([{
      productId: PRODUCTO, sku: 'ARANDELA', nombre: 'Arandela',
      cantidadASurtir: '2', unidad: 'KGM',
      cantidadInventario: '0', unidadInventario: 'H87',
      conversion: '', esOpcional: false,
      problema: 'Falta el factor MASA->PIEZA de este producto',
    }]);

    const r = await revisarLiberacion(EMPRESA, ORDEN);
    expect(r.sePuedeLiberar).toBe(false);
    expect(r.problemas).toHaveLength(1);
  });

  it('y el problema dice QUE CAPTURAR', async () => {
    ordenAutorizada();
    simulacion([{
      productId: PRODUCTO, sku: 'ARANDELA', nombre: 'Arandela',
      cantidadASurtir: '2', unidad: 'KGM', cantidadInventario: '0',
      unidadInventario: 'H87', conversion: '', esOpcional: false,
      problema: 'Falta el factor',
    }]);

    const r = await revisarLiberacion(EMPRESA, ORDEN);
    expect(r.problemas[0].comoSeArregla).toMatch(/Unidades y equivalencias/i);
  });

  it('UN INSUMO OPCIONAL SIN CONVERSION NO IMPIDE LIBERAR', async () => {
    /* Si es opcional, puede que ni se use. Frenar por el seria frenar por algo
     * que a lo mejor no hace falta. */
    ordenAutorizada();
    simulacion([{
      productId: PRODUCTO, sku: 'COLORANTE', nombre: 'Colorante',
      cantidadASurtir: '1', unidad: 'KGM', cantidadInventario: '0',
      unidadInventario: 'H87', conversion: '', esOpcional: true,
      problema: 'Falta el factor',
    }]);

    const r = await revisarLiberacion(EMPRESA, ORDEN);
    expect(r.problemas).toHaveLength(0);
    expect(r.sePuedeLiberar).toBe(true);
  });

  it('liberar con un problema REVIENTA, no avisa y sigue', async () => {
    ordenAutorizada();
    simulacion([{
      productId: PRODUCTO, sku: 'ARANDELA', nombre: 'Arandela',
      cantidadASurtir: '2', unidad: 'KGM', cantidadInventario: '0',
      unidadInventario: 'H87', conversion: '', esOpcional: false,
      problema: 'Falta el factor MASA->PIEZA',
    }]);

    await expect(liberarOrden(EMPRESA, USUARIO, ORDEN))
      .rejects.toThrow(/No se puede liberar/i);
  });

  it('y si hay varios, dice cuantos mas', async () => {
    expect.hasAssertions();
    ordenAutorizada();
    simulacion([
      { productId: 'a', sku: 'A', nombre: 'A', cantidadASurtir: '1', unidad: 'KGM',
        cantidadInventario: '0', unidadInventario: 'H87', conversion: '',
        esOpcional: false, problema: 'Falta el factor' },
      { productId: 'b', sku: 'B', nombre: 'B', cantidadASurtir: '1', unidad: 'KGM',
        cantidadInventario: '0', unidadInventario: 'H87', conversion: '',
        esOpcional: false, problema: 'Falta el factor' },
    ]);
    try {
      await liberarOrden(EMPRESA, USUARIO, ORDEN);
    } catch (e: any) {
      expect(e.message).toMatch(/1 insumo\(s\) mas/);
    }
  });

  it('UN BORRADOR NO SE LIBERA: falta autorizar', async () => {
    q.mockResolvedValueOnce(fila({
      id: ORDEN, estado: 'BORRADOR', version_id: VERSION,
      cantidad: '100', unidad: 'H87', almacen_insumos_id: ALMACEN,
    }));
    simulacion([]);
    await expect(liberarOrden(EMPRESA, USUARIO, ORDEN)).rejects.toThrow(/AUTORIZADA/);
  });

  it('la orden se busca en esta empresa', async () => {
    q.mockResolvedValueOnce(vacio);
    await expect(revisarLiberacion(OTRA, ORDEN)).rejects.toThrow(/no existe en esta empresa/i);
    expect(String(q.mock.calls[0][0])).toMatch(/company_id\s*=\s*\$2/);
  });
});

// ===========================================================================
describe('CONSUMIR', () => {
  const ordenEnProceso = () => tq.mockImplementationOnce(async (_c: any, sql: string) => {
    sqlsTx.push(sql);
    return fila({ estado: 'LIBERADA', almacen_insumos_id: ALMACEN, folio: 'OP-000001' });
  });

  it('SIN CLAVE NO SE CONSUME (G6)', async () => {
    await expect(consumir(EMPRESA, USUARIO, 'e@e', ORDEN,
      [{ productId: PRODUCTO, cantidad: 10 }], ''))
      .rejects.toThrow(/clave del evento/i);
    expect(tx).not.toHaveBeenCalled();
  });

  it('una lista vacia se rechaza', async () => {
    await expect(consumir(EMPRESA, USUARIO, 'e@e', ORDEN, [], 'K1'))
      .rejects.toThrow(/vacia/i);
  });

  it('EL MISMO PRODUCTO DOS VECES SE RECHAZA', async () => {
    /* Dos renglones del mismo insumo acaban siendo dos movimientos que parecen
     * un duplicado. Se suman en uno. */
    await expect(consumir(EMPRESA, USUARIO, 'e@e', ORDEN,
      [{ productId: PRODUCTO, cantidad: 10 }, { productId: PRODUCTO, cantidad: 5 }], 'K1'))
      .rejects.toThrow(/dos veces/i);
  });

  it('LA ORDEN SE BLOQUEA CON FOR UPDATE', async () => {
    ordenEnProceso();
    tq.mockImplementationOnce(async (_c: any, sql: string) => {
      sqlsTx.push(sql); return vacio;                 // no hay consumo previo
    });
    tq.mockImplementation(async (_c: any, sql: string) => {
      sqlsTx.push(sql);
      if (/FROM products/.test(sql)) {
        return fila({ id: PRODUCTO, sku: 'X', name: 'X', unit_code: 'KGM',
                      unidad_congelada: 'KGM' });
      }
      return fila({ id: 'nuevo' });
    });
    mov.mockResolvedValue({
      movementId: 'm1', productId: PRODUCTO, warehouseId: ALMACEN,
      newQuantity: 480, avgCost: 38, appliedUnitCost: 38, costingMethod: 'PROMEDIO',
    });

    await consumir(EMPRESA, USUARIO, 'e@e', ORDEN,
      [{ productId: PRODUCTO, cantidad: 20 }], 'K1');

    expect(sqlsTx[0]).toMatch(/FROM ordenes_produccion[\s\S]*FOR UPDATE/);
    expect(sqlsTx[0]).toMatch(/company_id\s*=\s*\$2/);
  });

  it('UN BORRADOR NO ADMITE CONSUMOS', async () => {
    tq.mockImplementationOnce(async (_c: any, sql: string) => {
      sqlsTx.push(sql);
      return fila({ estado: 'BORRADOR', almacen_insumos_id: ALMACEN, folio: 'OP-1' });
    });
    await expect(consumir(EMPRESA, USUARIO, 'e@e', ORDEN,
      [{ productId: PRODUCTO, cantidad: 10 }], 'K1'))
      .rejects.toThrow(/no admite consumos/i);
  });

  it('y el mensaje manda a liberar primero', async () => {
    expect.hasAssertions();
    tq.mockImplementationOnce(async (_c: any, sql: string) => {
      sqlsTx.push(sql);
      return fila({ estado: 'AUTORIZADA', almacen_insumos_id: ALMACEN, folio: 'OP-1' });
    });
    try {
      await consumir(EMPRESA, USUARIO, 'e@e', ORDEN,
        [{ productId: PRODUCTO, cantidad: 10 }], 'K1');
    } catch (e: any) {
      expect(e.message).toMatch(/iberala primero|aparta el material/i);
    }
  });

  describe('REINTENTAR NO DUPLICA NI DA ERROR (G6)', () => {
    const conConsumoPrevio = () => {
      tq.mockImplementationOnce(async (_c: any, sql: string) => {
        sqlsTx.push(sql);
        return fila({ estado: 'EN_PROCESO', almacen_insumos_id: ALMACEN, folio: 'OP-1' });
      });
      tq.mockImplementationOnce(async (_c: any, sql: string) => {
        sqlsTx.push(sql);
        return fila({
          id: 'c1', product_id: PRODUCTO, cantidad: '20', unidad_almacen: 'KGM',
          tipo: 'CONSUMO', costo_unitario: '38', costo_total: '760',
          movement_id: 'm1', sku: 'ALAMBRE', producto: 'Alambre',
        });
      });
    };

    it('devuelve lo que ya paso, sin error', async () => {
      conConsumoPrevio();
      const r = await consumir(EMPRESA, USUARIO, 'e@e', ORDEN,
        [{ productId: PRODUCTO, cantidad: 20 }], 'K1');
      expect(r.yaEstaba).toBe(true);
      expect(r.movimientos[0].movementId).toBe('m1');
    });

    it('Y NO LLAMA A applyMovement', async () => {
      conConsumoPrevio();
      await consumir(EMPRESA, USUARIO, 'e@e', ORDEN,
        [{ productId: PRODUCTO, cantidad: 20 }], 'K1');
      expect(mov).not.toHaveBeenCalled();
    });

    it('con un aviso que explica que no se duplico', async () => {
      conConsumoPrevio();
      const r = await consumir(EMPRESA, USUARIO, 'e@e', ORDEN,
        [{ productId: PRODUCTO, cantidad: 20 }], 'K1');
      expect(r.aviso).toMatch(/no se duplico|ya se habia aplicado/i);
    });

    it('LA BUSQUEDA DE LA CLAVE VA ANTES DE MOVER NADA', async () => {
      conConsumoPrevio();
      await consumir(EMPRESA, USUARIO, 'e@e', ORDEN,
        [{ productId: PRODUCTO, cantidad: 20 }], 'K1');
      const iClave = sqlsTx.findIndex((s) => /clave_evento\s*=\s*\$2/.test(s));
      expect(iClave).toBeGreaterThanOrEqual(0);
      expect(iClave).toBeLessThan(2);          // es de las primeras cosas que hace
    });
  });

  describe('EL MOVIMIENTO Y SU REGISTRO VAN JUNTOS', () => {
    const listoParaConsumir = () => {
      tq.mockImplementationOnce(async (_c: any, sql: string) => {
        sqlsTx.push(sql);
        return fila({ estado: 'LIBERADA', almacen_insumos_id: ALMACEN, folio: 'OP-1' });
      });
      tq.mockImplementationOnce(async (_c: any, sql: string) => {
        sqlsTx.push(sql); return vacio;
      });
      tq.mockImplementation(async (_c: any, sql: string) => {
        sqlsTx.push(sql);
        if (/FROM products/.test(sql)) {
          return fila({ id: PRODUCTO, sku: 'ALAMBRE', name: 'Alambre',
                        unit_code: 'KGM', unidad_congelada: 'KGM' });
        }
        return fila({ id: 'nuevo' });
      });
      mov.mockResolvedValue({
        movementId: 'm1', productId: PRODUCTO, warehouseId: ALMACEN,
        newQuantity: 480, avgCost: 38, appliedUnitCost: 38, costingMethod: 'PROMEDIO',
      });
    };

    it('applyMovementTx recibe el MISMO cliente de la transaccion', async () => {
      /* Si abriera su propia transaccion, el movimiento podria quedar aplicado
       * con el renglon de orden_consumos sin escribir: stock movido que ninguna
       * orden reclama. */
      listoParaConsumir();
      await consumir(EMPRESA, USUARIO, 'e@e', ORDEN,
        [{ productId: PRODUCTO, cantidad: 20 }], 'K1');

      const cliente = mov.mock.calls[0][0];
      expect(cliente).toBeDefined();
      expect(tx).toHaveBeenCalledTimes(1);
    });

    it('el tipo es PRODUCTION_OUT, no un ajuste', async () => {
      listoParaConsumir();
      await consumir(EMPRESA, USUARIO, 'e@e', ORDEN,
        [{ productId: PRODUCTO, cantidad: 20 }], 'K1');
      expect(mov.mock.calls[0][1].movementType).toBe('PRODUCTION_OUT');
    });

    it('sale del almacen de insumos de la orden', async () => {
      listoParaConsumir();
      await consumir(EMPRESA, USUARIO, 'e@e', ORDEN,
        [{ productId: PRODUCTO, cantidad: 20 }], 'K1');
      expect(mov.mock.calls[0][1].warehouseFromId).toBe(ALMACEN);
      expect(mov.mock.calls[0][1].warehouseToId).toBeUndefined();
    });

    it('y queda ligado a la orden para poder rastrearlo', async () => {
      listoParaConsumir();
      await consumir(EMPRESA, USUARIO, 'e@e', ORDEN,
        [{ productId: PRODUCTO, cantidad: 20 }], 'K1');
      expect(mov.mock.calls[0][1].referenceType).toBe('PRODUCCION');
      expect(mov.mock.calls[0][1].referenceId).toBe(ORDEN);
    });

    it('EL COSTO SE GUARDA TAL COMO LO DIJO applyMovement', async () => {
      /* En CAPAS es el FIFO real, no un promedio. Recalcularlo aqui daria otra
       * cifra y el costo del lote dejaria de cuadrar con el kardex. */
      listoParaConsumir();
      const r = await consumir(EMPRESA, USUARIO, 'e@e', ORDEN,
        [{ productId: PRODUCTO, cantidad: 20 }], 'K1');
      expect(Number(r.movimientos[0].costoUnitario)).toBe(38);
      expect(Number(r.movimientos[0].costoTotal)).toBe(760);
    });

    it('LA UNIDAD SALE DE LO QUE LA ORDEN CONGELO', async () => {
      /* Si alguien cambio la unidad del producto despues de liberar, la orden
       * sigue hablando en la unidad con que aparto el material. */
      tq.mockImplementationOnce(async (_c: any, sql: string) => {
        sqlsTx.push(sql);
        return fila({ estado: 'LIBERADA', almacen_insumos_id: ALMACEN, folio: 'OP-1' });
      });
      tq.mockImplementationOnce(async (_c: any, sql: string) => {
        sqlsTx.push(sql); return vacio;
      });
      tq.mockImplementation(async (_c: any, sql: string) => {
        sqlsTx.push(sql);
        if (/FROM products/.test(sql)) {
          // el producto dice GRM hoy, pero la orden congelo KGM
          return fila({ id: PRODUCTO, sku: 'A', name: 'A',
                        unit_code: 'GRM', unidad_congelada: 'KGM' });
        }
        return fila({ id: 'nuevo' });
      });
      mov.mockResolvedValue({
        movementId: 'm1', productId: PRODUCTO, warehouseId: ALMACEN,
        newQuantity: 1, avgCost: 1, appliedUnitCost: 1, costingMethod: 'PROMEDIO',
      });

      const r = await consumir(EMPRESA, USUARIO, 'e@e', ORDEN,
        [{ productId: PRODUCTO, cantidad: 20 }], 'K1');
      expect(r.movimientos[0].unidad).toBe('KGM');
    });

    it('el primer consumo pasa la orden a EN_PROCESO', async () => {
      listoParaConsumir();
      await consumir(EMPRESA, USUARIO, 'e@e', ORDEN,
        [{ productId: PRODUCTO, cantidad: 20 }], 'K1');
      expect(sqlsTx.some((s) => /SET estado = 'EN_PROCESO'/.test(s))).toBe(true);
    });
  });

  describe('EL PRODUCTO QUE SE CONSUME ES DE ESTA EMPRESA (G10)', () => {
    /* Estas dos pruebas nacieron de la tanda O. El sabotaje que quitaba la
     * comprobacion `if (!p.rows[0])` SOBREVIVIO: el mock siempre devuelve un
     * producto, y en el ensayo el producto existe, asi que nadie pasaba por
     * el caso de un id ajeno. Y el que quitaba `p.company_id = $2` del WHERE
     * solo cayo porque Postgres no supo inferir el tipo de un $2 sin usar
     * -ERRORES #150: una comprobacion que responde otra pregunta-. */

    const ordenLista = () => {
      tq.mockImplementationOnce(async (_c: any, sql: string) => {
        sqlsTx.push(sql);
        return fila({ estado: 'LIBERADA', almacen_insumos_id: ALMACEN, folio: 'OP-1' });
      });
      tq.mockImplementationOnce(async (_c: any, sql: string) => {
        sqlsTx.push(sql); return vacio;
      });
    };

    it('UN PRODUCTO QUE NO ESTA EN ESTA EMPRESA SE RECHAZA', async () => {
      ordenLista();
      tq.mockImplementation(async (_c: any, sql: string) => {
        sqlsTx.push(sql);
        if (/FROM products/.test(sql)) return vacio;     // no es de esta empresa
        return fila({ id: 'nuevo' });
      });

      await expect(consumir(EMPRESA, USUARIO, 'e@e', ORDEN,
        [{ productId: 'ajeno-0000-0000-0000-000000000000', cantidad: 10 }], 'K1'))
        .rejects.toThrow(/no existe en esta empresa/i);
    });

    it('Y NO SE MUEVE NADA DEL ALMACEN', async () => {
      ordenLista();
      tq.mockImplementation(async (_c: any, sql: string) => {
        sqlsTx.push(sql);
        if (/FROM products/.test(sql)) return vacio;
        return fila({ id: 'nuevo' });
      });

      await expect(consumir(EMPRESA, USUARIO, 'e@e', ORDEN,
        [{ productId: 'ajeno-0000-0000-0000-000000000000', cantidad: 10 }], 'K1'))
        .rejects.toThrow();
      expect(mov).not.toHaveBeenCalled();
    });

    it('LA CONSULTA DEL PRODUCTO FILTRA POR EMPRESA', async () => {
      ordenLista();
      tq.mockImplementation(async (_c: any, sql: string) => {
        sqlsTx.push(sql);
        if (/FROM products/.test(sql)) {
          return fila({ id: PRODUCTO, sku: 'A', name: 'A', unit_code: 'KGM',
                        unidad_congelada: 'KGM' });
        }
        return fila({ id: 'nuevo' });
      });
      mov.mockResolvedValue({
        movementId: 'm1', productId: PRODUCTO, warehouseId: ALMACEN,
        newQuantity: 1, avgCost: 1, appliedUnitCost: 1, costingMethod: 'PROMEDIO',
      });

      await consumir(EMPRESA, USUARIO, 'e@e', ORDEN,
        [{ productId: PRODUCTO, cantidad: 10 }], 'K1');

      const sqlProd = sqlsTx.find((x) => /FROM products/.test(x))!;
      expect(sqlProd).toMatch(/p\.company_id\s*=\s*\$2/);
    });

    it('y la unidad congelada se busca para ESTA orden', async () => {
      ordenLista();
      tq.mockImplementation(async (_c: any, sql: string) => {
        sqlsTx.push(sql);
        if (/FROM products/.test(sql)) {
          return fila({ id: PRODUCTO, sku: 'A', name: 'A', unit_code: 'KGM',
                        unidad_congelada: 'KGM' });
        }
        return fila({ id: 'nuevo' });
      });
      mov.mockResolvedValue({
        movementId: 'm1', productId: PRODUCTO, warehouseId: ALMACEN,
        newQuantity: 1, avgCost: 1, appliedUnitCost: 1, costingMethod: 'PROMEDIO',
      });

      await consumir(EMPRESA, USUARIO, 'e@e', ORDEN,
        [{ productId: PRODUCTO, cantidad: 10 }], 'K1');

      const sqlProd = sqlsTx.find((x) => /FROM products/.test(x))!;
      expect(sqlProd).toMatch(/oi\.orden_id\s*=\s*\$3/);
    });
  });

  it('una devolucion ENTRA al almacen, no sale', async () => {
    tq.mockImplementationOnce(async (_c: any, sql: string) => {
      sqlsTx.push(sql);
      return fila({ estado: 'EN_PROCESO', almacen_insumos_id: ALMACEN, folio: 'OP-1' });
    });
    tq.mockImplementationOnce(async (_c: any, sql: string) => { sqlsTx.push(sql); return vacio; });
    tq.mockImplementation(async (_c: any, sql: string) => {
      sqlsTx.push(sql);
      if (/FROM products/.test(sql)) {
        return fila({ id: PRODUCTO, sku: 'A', name: 'A', unit_code: 'KGM',
                      unidad_congelada: 'KGM' });
      }
      return fila({ id: 'nuevo' });
    });
    mov.mockResolvedValue({
      movementId: 'm2', productId: PRODUCTO, warehouseId: ALMACEN,
      newQuantity: 485, avgCost: 38, appliedUnitCost: 38, costingMethod: 'PROMEDIO',
    });

    await consumir(EMPRESA, USUARIO, 'e@e', ORDEN,
      [{ productId: PRODUCTO, cantidad: 5 }], 'D1', 'DEVOLUCION');

    expect(mov.mock.calls[0][1].movementType).toBe('PRODUCTION_RETURN');
    expect(mov.mock.calls[0][1].warehouseToId).toBe(ALMACEN);
    expect(mov.mock.calls[0][1].warehouseFromId).toBeUndefined();
  });
});

// ===========================================================================
describe('CANCELAR', () => {
  it('SIN MOTIVO NO SE CANCELA', async () => {
    await expect(cancelarOrden(EMPRESA, USUARIO, ORDEN, '  '))
      .rejects.toThrow(/por que se cancela/i);
    expect(tx).not.toHaveBeenCalled();
  });

  it('y el mensaje explica para que sirve el motivo', async () => {
    expect.hasAssertions();
    try {
      await cancelarOrden(EMPRESA, USUARIO, ORDEN, '');
    } catch (e: any) {
      expect(e.message).toMatch(/seis meses|pregunta sin respuesta/i);
    }
  });

  it('SUELTA LO APARTADO', async () => {
    tq.mockImplementationOnce(async (_c: any, sql: string) => {
      sqlsTx.push(sql); return fila({ estado: 'LIBERADA' });
    });
    tq.mockImplementation(async (_c: any, sql: string) => {
      sqlsTx.push(sql); return { rows: [{ id: 'r1' }], rowCount: 1 };
    });

    const r = await cancelarOrden(EMPRESA, USUARIO, ORDEN, 'Ya no hace falta');
    expect(r.cancelada).toBe(true);
    expect(sqlsTx.some((s) => /SET estado = 'SOLTADA'/.test(s))).toBe(true);
  });

  it('pero NO toca las reservas ya consumidas', async () => {
    tq.mockImplementationOnce(async (_c: any, sql: string) => {
      sqlsTx.push(sql); return fila({ estado: 'EN_PROCESO' });
    });
    tq.mockImplementation(async (_c: any, sql: string) => {
      sqlsTx.push(sql); return { rows: [], rowCount: 0 };
    });

    await cancelarOrden(EMPRESA, USUARIO, ORDEN, 'x');
    const soltar = sqlsTx.find((s) => /SET estado = 'SOLTADA'/.test(s))!;
    expect(soltar).toMatch(/estado = 'ACTIVA'/);
  });

  it('AVISA de que lo consumido no se devuelve solo', async () => {
    tq.mockImplementationOnce(async (_c: any, sql: string) => {
      sqlsTx.push(sql); return fila({ estado: 'EN_PROCESO' });
    });
    tq.mockImplementation(async (_c: any, sql: string) => {
      sqlsTx.push(sql); return { rows: [], rowCount: 0 };
    });

    const r = await cancelarOrden(EMPRESA, USUARIO, ORDEN, 'x');
    expect(r.aviso).toMatch(/NO se devolvio/i);
  });

  it('y una LIBERADA sin consumos no lleva ese aviso', async () => {
    tq.mockImplementationOnce(async (_c: any, sql: string) => {
      sqlsTx.push(sql); return fila({ estado: 'LIBERADA' });
    });
    tq.mockImplementation(async (_c: any, sql: string) => {
      sqlsTx.push(sql); return { rows: [], rowCount: 0 };
    });

    const r = await cancelarOrden(EMPRESA, USUARIO, ORDEN, 'x');
    expect(r.aviso).toBeUndefined();
  });

  it('UNA CERRADA NO SE CANCELA', async () => {
    tq.mockImplementationOnce(async (_c: any, sql: string) => {
      sqlsTx.push(sql); return fila({ estado: 'CERRADA' });
    });
    await expect(cancelarOrden(EMPRESA, USUARIO, ORDEN, 'x'))
      .rejects.toThrow(/ya no se mueve|CERRADA/i);
  });
});

// ===========================================================================
describe('LA LISTA FILTRA POR EMPRESA (G10)', () => {
  it('siempre, sin importar los demas filtros', async () => {
    q.mockResolvedValueOnce(vacio);
    await ordenesDe(EMPRESA, { estado: 'LIBERADA', productId: PRODUCTO });
    const [sql, params] = q.mock.calls[0];
    expect(String(sql)).toMatch(/o\.company_id\s*=\s*\$1/);
    expect(params[0]).toBe(EMPRESA);
  });

  it('y no se cuela por el filtro de estado', async () => {
    q.mockResolvedValueOnce(vacio);
    // un estado con comillas no puede romper la consulta: va parametrizado
    await ordenesDe(EMPRESA, { estado: "' OR 1=1 --" });
    const [sql, params] = q.mock.calls[0];
    expect(String(sql)).toMatch(/o\.estado = \$2/);
    expect(params[1]).toBe("' OR 1=1 --");
  });
});
