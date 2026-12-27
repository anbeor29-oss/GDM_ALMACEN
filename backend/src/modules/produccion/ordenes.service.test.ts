/**
 * Pruebas del servicio de ordenes.
 *
 * OJO CON EL ALCANCE: la base simulada NO prueba que el almacen se mueva. Eso
 * vive en `scripts/ensayo/ordenes.ts`, que habla con Postgres de verdad y mira
 * `warehouse_stock` antes y despues (ERRORES #136). Las dos cosas hacen falta y
 * prueban cosas distintas.
 *
 * LA BASE SIMULADA CONTESTA POR LO QUE SE LE PREGUNTA, NO POR TURNO
 * La version anterior de este archivo devolvia «la primera respuesta, la
 * segunda, la tercera». Bastaba agregar una consulta al servicio para que todas
 * contestaran lo que no era, y a la que no conocia le devolvia un renglon
 * cualquiera: una consulta de mas, o mal hecha, pasaba igual. Aqui:
 *
 *   · cada consulta se reconoce por su texto;
 *   · la que no se reconoce REVIENTA la prueba;
 *   · las lecturas de la orden devuelven SOLO las columnas que piden
 *     (ERRORES #134);
 *   · y todas tienen que mandar exactamente los parametros que usan. Postgres
 *     rechaza una consulta con uno de mas; un mock se la traga sin decir nada.
 */

jest.mock('../../config/database', () => ({
  query: jest.fn(),
  transaction: jest.fn(),
  transactionQuery: jest.fn(),
}));

jest.mock('../inventory/inventory.service', () => ({
  applyMovementTx: jest.fn(),
  resolveCostingMethod: jest.fn(),
}));

jest.mock('./recetas.service', () => ({ simular: jest.fn() }));

jest.mock('./unidades.service', () => ({ unidad: jest.fn() }));

import { query, transaction, transactionQuery } from '../../config/database';
import { applyMovementTx, resolveCostingMethod } from '../inventory/inventory.service';
import { simular } from './recetas.service';
import { unidad } from './unidades.service';
import { PATRON_FOLIO } from './ordenes';
import {
  crearOrden, editarOrden, consumir, devolver, cancelarOrden, soltarReserva,
  autorizarOrden, regresarABorrador, revisarLiberacion, liberarOrden,
  disponibleDe, ordenesDe, ordenDe,
} from './ordenes.service';

const q = query as unknown as jest.Mock;
const tx = transaction as unknown as jest.Mock;
const tq = transactionQuery as unknown as jest.Mock;
const mov = applyMovementTx as unknown as jest.Mock;
const politica = resolveCostingMethod as unknown as jest.Mock;
const sim = simular as unknown as jest.Mock;
const leerUnidad = unidad as unknown as jest.Mock;

const EMPRESA = '11111111-1111-1111-1111-111111111111';
const OTRA = '99999999-9999-9999-9999-999999999999';
const ORDEN = '22222222-2222-2222-2222-222222222222';
const VERSION = '33333333-3333-3333-3333-333333333333';
const ALMACEN = '55555555-5555-5555-5555-555555555555';
const PATIO = '55555555-5555-5555-5555-000000000002';
const CENTRO = '77777777-7777-7777-7777-777777777777';
const USUARIO = '66666666-6666-6666-6666-666666666666';
const RESERVA = '88888888-8888-8888-8888-888888888888';
/* En este orden: el alambre va antes que la arandela tambien por id. */
const ALAMBRE = 'aaaaaaaa-0000-0000-0000-000000000001';
const ARANDELA = 'bbbbbbbb-0000-0000-0000-000000000002';
const TORNILLO = 'cccccccc-0000-0000-0000-000000000003';

const vacio = { rows: [] as any[], rowCount: 0 };
const filas = (x: any[]) => ({ rows: x, rowCount: x.length });
const fila = (x: any) => filas([x]);

// ===========================================================================
// LA BASE SIMULADA
// ===========================================================================

/** Lo que hay en la base. Cada prueba cambia solo lo que le importa. */
const escenaNueva = () => ({
  version: {
    id: VERSION, estado: 'AUTORIZADA', receta_id: 'receta-1',
    product_id: TORNILLO, unidad_base: 'H87', nombre: 'Tornillo 1/4',
  } as any,
  almacenes: [
    { id: ALMACEN, name: 'General', is_active: true },
    { id: PATIO, name: 'Patio', is_active: true },
  ],
  centro: { id: CENTRO } as any,
  ultimoFolio: null as string | null,
  /** El error que da el alta, si da. */
  altaFalla: null as any,

  orden: {
    id: ORDEN, estado: 'LIBERADA', folio: 'OP-000001', cantidad: '100.000000',
    unidad: 'H87', version_id: VERSION, almacen_insumos_id: ALMACEN,
  } as any,
  /** Lo que ve la transaccion, si entre tanto alguien cambio la orden. */
  mientrasTanto: {} as any,

  previos: [] as any[],
  productos: {
    [ALAMBRE]: { id: ALAMBRE, sku: 'ALAMBRE', name: 'Alambre', unit_code: 'KGM',
                 unidad_congelada: 'KGM' },
    [ARANDELA]: { id: ARANDELA, sku: 'ARANDELA', name: 'Arandela', unit_code: 'H87',
                  unidad_congelada: 'H87' },
  } as Record<string, any>,
  /** El costo promedio que el almacen tiene hoy. */
  promedio: '50.000000',
  /** Lo disponible, por fuera y dentro de la transaccion. */
  disponible: { fisico: '10000', res_prod: '0', res_ec: '0' } as any,
  disponibleAdentro: null as any,
  /** Lo que mira la garantia G7 al consumir. */
  tope: { fisico: '500', propia: '100', anteriores: '0', posteriores: '0',
          res_ec: '0', folios: null } as any,
  /** Lo que la orden tiene en su poder y lo que eso le costo. */
  poder: { neto: '20.000000', cargado: '760.000000' } as any,
  enCero: [] as string[],
  enElPiso: [] as string[],
  reservaActiva: { cantidad: '30.000000', unidad_almacen: 'KGM', sku: 'ALAMBRE' } as any,

  /** Para el detalle. */
  detalle: { insumos: [], reservas: [], consumos: [], eventos: [] } as any,
  lista: [] as any[],
});

let e: ReturnType<typeof escenaNueva>;

interface Llamada { adentro: boolean; sql: string; params: any[]; cliente?: any }
let llamadas: Llamada[] = [];

const CLIENTE = { soy: 'el cliente de la transaccion' };

/** Lo que la consulta PIDE y nada mas. Si pide algo que no hay, revienta. */
function soloLoPedido(sql: string, x: any) {
  const lista = sql.match(/SELECT ([\w.,\s]+?)\s+FROM/)![1];
  return Object.fromEntries(lista.split(',').map((c) => {
    const col = c.trim().replace(/^\w+\./, '');
    if (!(col in x)) throw new Error(`La escena no tiene la columna "${col}"`);
    return [col, x[col]];
  }));
}

/** Postgres exige que se manden exactamente los parametros que se usan. */
function parametrosExactos(sql: string, params: any[]) {
  const usados = new Set([...sql.matchAll(/\$(\d+)/g)].map((m) => Number(m[1])));
  const maximo = Math.max(0, ...usados);
  if (maximo !== params.length || usados.size !== maximo) {
    throw new Error(
      `La consulta usa ${[...usados].sort((a, b) => a - b).map((n) => '$' + n).join(', ')} `
      + `y se le mandan ${params.length} parametros:\n${sql}`);
  }
}

function contesta(sql: string, params: any[], adentro: boolean) {
  const es = (re: RegExp) => re.test(sql);

  // --- Escrituras ---------------------------------------------------------
  if (es(/^\s*INSERT INTO ordenes_produccion\b/)) {
    if (e.altaFalla) throw e.altaFalla;
    return fila({ id: ORDEN });
  }
  if (es(/^\s*INSERT INTO orden_(insumos|reservas|eventos|consumos)\b/)) {
    return fila({ id: 'renglon-nuevo' });
  }
  if (es(/^\s*UPDATE orden_reservas res[\s\S]*'SOLTADA'/)) {
    return e.reservaActiva ? fila(e.reservaActiva) : vacio;
  }
  if (es(/^\s*UPDATE orden_reservas[\s\S]*'SOLTADA'/)) return filas([{ id: RESERVA }]);
  if (es(/^\s*UPDATE (orden_reservas|ordenes_produccion)\b/)) return { rows: [], rowCount: 1 };

  // --- El alta ------------------------------------------------------------
  if (es(/FROM receta_versiones v/)) return e.version ? fila(e.version) : vacio;
  if (es(/FROM centros_costo/)) return e.centro ? fila(e.centro) : vacio;
  if (es(/SELECT id, name, is_active FROM warehouses/)) {
    return filas(e.almacenes.filter((a) => params[0].includes(a.id)));
  }
  if (es(/FROM companies/)) return fila({ id: EMPRESA });
  if (es(/SELECT folio FROM ordenes_produccion/)) {
    return e.ultimoFolio ? fila({ folio: e.ultimoFolio }) : vacio;
  }

  // --- La orden -----------------------------------------------------------
  if (es(/SELECT o\.\*/)) return e.orden ? fila(e.orden) : vacio;
  if (es(/FROM ordenes_produccion o\s+JOIN products p/)) return filas(e.lista);
  if (es(/FROM ordenes_produccion/) && !es(/WITH act AS/)) {
    if (!e.orden) return vacio;
    return fila(soloLoPedido(sql, adentro ? { ...e.orden, ...e.mientrasTanto } : e.orden));
  }

  // --- Consumos -----------------------------------------------------------
  if (es(/oc\.clave_evento\s*=\s*\$2/)) return filas(e.previos);
  if (es(/FROM products p/)) {
    const p = e.productos[params[0]];
    return p ? fila(p) : vacio;
  }
  if (es(/SELECT avg_cost FROM warehouse_stock/)) return fila({ avg_cost: e.promedio });
  if (es(/WITH act AS/)) return fila(e.tope);
  if (es(/AS cargado/)) return fila(e.poder);
  if (es(/AS res_prod/)) {
    return fila(adentro && e.disponibleAdentro ? e.disponibleAdentro : e.disponible);
  }
  if (es(/ws\.avg_cost = 0/)) return filas(e.enCero.map((product_id) => ({ product_id })));
  if (es(/HAVING SUM/)) return filas(e.enElPiso.map((product_id) => ({ product_id })));

  // --- El detalle ---------------------------------------------------------
  if (es(/FROM orden_insumos oi\s+JOIN/)) return filas(e.detalle.insumos);
  if (es(/FROM orden_reservas res\s+JOIN/)) return filas(e.detalle.reservas);
  if (es(/FROM orden_consumos oc\s+JOIN/)) return filas(e.detalle.consumos);
  if (es(/FROM orden_eventos ev/)) return filas(e.detalle.eventos);

  throw new Error(`Esta prueba no conoce la consulta:\n${sql}`);
}

const UNIDADES: Record<string, any> = {
  H87: { codigo: 'H87', nombre: 'Pieza', magnitud: 'PIEZA', factorBase: '1' },
  T3: { codigo: 'T3', nombre: 'Millar', magnitud: 'PIEZA', factorBase: '1000' },
  KGM: { codigo: 'KGM', nombre: 'Kilogramo', magnitud: 'MASA', factorBase: '1' },
};

beforeEach(() => {
  e = escenaNueva();
  llamadas = [];

  q.mockReset().mockImplementation(async (sql: string, params: any[] = []) => {
    llamadas.push({ adentro: false, sql, params });
    parametrosExactos(sql, params);
    return contesta(sql, params, false);
  });
  tq.mockReset().mockImplementation(async (cliente: any, sql: string, params: any[] = []) => {
    llamadas.push({ adentro: true, sql, params, cliente });
    parametrosExactos(sql, params);
    return contesta(sql, params, true);
  });
  tx.mockReset().mockImplementation(async (cb: any) => cb(CLIENTE));
  mov.mockReset().mockImplementation(async (cliente: any, m: any) => {
    llamadas.push({ adentro: true, sql: 'MOVIMIENTO', params: [m], cliente });
    return {
      movementId: `mov-${m.productId}`, productId: m.productId, warehouseId: ALMACEN,
      newQuantity: 480, avgCost: 38, appliedUnitCost: 38, costingMethod: 'PROMEDIO',
    };
  });
  politica.mockReset().mockResolvedValue('PROMEDIO');
  sim.mockReset();
  leerUnidad.mockReset().mockImplementation(
    async (c: string) => UNIDADES[String(c).trim().toUpperCase()] || null);
});

/** Un UPDATE que escribe, no el «FOR UPDATE» de un candado. */
const ESCRIBE = /^\s*UPDATE /;

const busca = (re: RegExp) => llamadas.find((l) => re.test(l.sql));
const todas = (re: RegExp) => llamadas.filter((l) => re.test(l.sql));
const donde = (re: RegExp) => llamadas.findIndex((l) => re.test(l.sql));

/**
 * Que se niegue CON ESE CODIGO y ese mensaje. Un `rejects.toThrow()` suelto da
 * por bueno un 500: para la pantalla, «falta la cantidad» y «algo trono» no son
 * lo mismo.
 */
async function seNiega(p: Promise<any>, codigo: 400 | 404 | 409, mensaje: RegExp) {
  const err: any = await p.then(
    () => { throw new Error('No se nego: siguio adelante.'); },
    (x) => x);
  expect({ codigo: err.statusCode, mensaje: err.message })
    .toEqual({ codigo, mensaje: expect.stringMatching(mensaje) });
}

// ===========================================================================
describe('EL ALTA DE UNA ORDEN', () => {
  const alta = (x: any = {}, empresa = EMPRESA) => crearOrden(empresa, USUARIO, {
    versionId: VERSION, cantidad: '10', almacenInsumosId: ALMACEN,
    almacenTerminadoId: PATIO, ...x,
  });

  it.each([
    ['la receta', { versionId: '' }, /qué receta/i],
    ['la cantidad', { cantidad: '' }, /Falta la cantidad a producir/],
    ['una cantidad mayor que cero', { cantidad: 0 }, /mayor que cero/i],
    ['una cantidad que se pueda leer', { cantidad: '1,000' }, /sin comas/i],
    ['el almacen de insumos', { almacenInsumosId: '' }, /materia prima/i],
    ['el almacen de terminado', { almacenTerminadoId: '' }, /producto terminado/i],
  ])('hace falta %s, y se dice antes de tocar la base', async (_que, falta, mensaje) => {
    await seNiega(alta(falta), 400, mensaje);
    expect(llamadas).toHaveLength(0);
  });

  it('con todo en regla, se da de alta y se le pone folio', async () => {
    const r = await alta();
    expect(r).toEqual({ id: ORDEN, folio: 'OP-000001', creado: true });

    const [empresa, folio, receta, version, producto, cantidad, u, insumos, terminado] =
      busca(/INSERT INTO ordenes_produccion/)!.params;
    expect([empresa, folio, receta, version, producto, cantidad, u, insumos, terminado])
      .toEqual([EMPRESA, 'OP-000001', 'receta-1', VERSION, TORNILLO, '10', 'H87',
                ALMACEN, PATIO]);
  });

  it('LA CANTIDAD SE GUARDA COMO TEXTO, sin pasar por un flotante', async () => {
    await alta({ cantidad: '123456789.000001' });
    expect(busca(/INSERT INTO ordenes_produccion/)!.params[5]).toBe('123456789.000001');
  });

  it('LA VERSION SE BUSCA EN ESTA EMPRESA', async () => {
    e.version = null;
    await seNiega(alta({}, OTRA), 404, /versión de receta no existe en esta empresa/i);
    const l = busca(/FROM receta_versiones/)!;
    expect(l.sql).toMatch(/v\.company_id\s*=\s*\$2/);
    expect(l.params).toEqual([VERSION, OTRA]);
  });

  it.each(['BORRADOR', 'CERRADA'])(
    'NO SE PRODUCE CONTRA UNA RECETA %s, y se dice por que', async (estado) => {
      e.version.estado = estado;
      await seNiega(alta(), 400, /AUTORIZADA[\s\S]*nadie revisó/i);
    });

  it('LOS ALMACENES TAMBIEN SE BUSCAN EN ESTA EMPRESA, los dos', async () => {
    e.almacenes = e.almacenes.filter((a) => a.id !== ALMACEN);
    await seNiega(alta(), 404, /almacén de insumos no existe/i);
    expect(busca(/FROM warehouses/)!.sql).toMatch(/company_id\s*=\s*\$2/);

    e = escenaNueva();
    e.almacenes = e.almacenes.filter((a) => a.id !== PATIO);
    await seNiega(alta(), 404, /almacén de terminado no existe/i);
  });

  it('un almacen inactivo se rechaza por su nombre', async () => {
    e.almacenes[1].is_active = false;
    await seNiega(alta(), 400, /Patio.*inactivo/i);
  });

  it('EL CENTRO DE COSTO TIENE QUE SER DE ESTA EMPRESA', async () => {
    e.centro = null;
    await seNiega(alta({ centroCostoId: CENTRO }), 404, /centro de costo no existe/i);
    const l = busca(/FROM centros_costo/)!;
    expect(l.sql).toMatch(/company_id\s*=\s*\$2/);
    expect(l.params).toEqual([CENTRO, EMPRESA]);
    expect(tx).not.toHaveBeenCalled();
  });

  describe('la unidad en que se pide', () => {
    it('otra de la misma magnitud vale: millares de algo que va por pieza', async () => {
      await alta({ unidad: 't3' });
      expect(busca(/INSERT INTO ordenes_produccion/)!.params.slice(5, 7)).toEqual(['10', 'T3']);
    });

    it('KILOS DE ALGO QUE SE CUENTA NO: se dice al capturar, no al repasar', async () => {
      await seNiega(alta({ unidad: 'KGM' }), 400, /Pieza[\s\S]*Kilogramo[\s\S]*no se puede comparar/i);
      expect(tx).not.toHaveBeenCalled();
    });

    it('una que no existe se nombra', async () => {
      await seNiega(alta({ unidad: 'BULTO' }), 400, /No conozco la unidad "BULTO"/);
    });
  });

  describe('el folio', () => {
    it('SE CALCULA CON LA EMPRESA BLOQUEADA, y el candado va antes de leerlo', async () => {
      /* Sin el candado, dos altas a la vez sacarian el mismo numero. */
      await alta();
      const candado = donde(/FROM companies WHERE id = \$1 FOR/);
      expect(candado).toBeGreaterThanOrEqual(0);
      expect(donde(/SELECT folio FROM/)).toBeGreaterThan(candado);
    });

    it('y el candado no estorba a las ventas: FOR NO KEY UPDATE', async () => {
      /* FOR UPDATE choca con el candado que toma cualquier INSERT que apunte a
       * companies: dar de alta una orden dejaba esperando a las facturas. */
      await alta();
      expect(busca(/FROM companies/)!.sql).toMatch(/FOR NO KEY UPDATE/);
    });

    it('SIGUE LA SERIE AUTOMATICA, y solo esa', async () => {
      /* «LIKE 'OP-%'» tomaba de base un OP-ESPECIAL capturado a mano y ya no se
       * podia dar de alta ninguna orden. Ver PATRON_FOLIO. */
      e.ultimoFolio = 'OP-000123';
      const r = await alta();
      expect(r.folio).toBe('OP-000124');

      const l = busca(/SELECT folio FROM/)!;
      expect(l.sql).toMatch(/company_id = \$1/);
      expect(l.sql).toMatch(/folio ~ \$2/);
      expect(l.sql).toMatch(/ORDER BY folio DESC/);
      expect(l.params).toEqual([EMPRESA, PATRON_FOLIO]);
    });

    it('uno capturado a mano NO dispara el calculo', async () => {
      const r = await alta({ folio: '  LINEA1-0001 ' });
      expect(r.folio).toBe('LINEA1-0001');
      expect(busca(/SELECT folio FROM/)).toBeUndefined();
    });

    it('uno repetido da conflicto nombrandolo', async () => {
      e.altaFalla = { code: '23505' };
      await seNiega(alta({ folio: 'OP-000007' }), 409, /"OP-000007"/);
    });

    it('pero otro error de la base no se disfraza de folio repetido', async () => {
      e.altaFalla = Object.assign(new Error('otra cosa'), { code: '23503' });
      await expect(alta()).rejects.toThrow('otra cosa');
    });
  });
});

// ===========================================================================
describe('EDITAR', () => {
  const edita = (d: any, empresa = EMPRESA) => editarOrden(empresa, USUARIO, ORDEN, d);
  const cambio = () => busca(/UPDATE ordenes_produccion SET/)!;

  it.each(['LIBERADA', 'EN_PROCESO', 'TERMINADA', 'CERRADA', 'CANCELADA'])(
    'una %s ya no se edita, y se dice que hacer en su lugar', async (estado) => {
      e.orden.estado = estado;
      await seNiega(edita({ cantidad: 50 }), 400, /ya no se edita[\s\S]*cancélala y levanta otra/i);
      expect(cambio()).toBeUndefined();
    });

  it('SE LEE CON LA ORDEN BLOQUEADA: nadie la puede liberar a media edicion', async () => {
    e.orden.estado = 'BORRADOR';
    await edita({ notas: 'x' });
    const leida = donde(/FROM ordenes_produccion[\s\S]*FOR UPDATE/);
    expect(leida).toBeGreaterThanOrEqual(0);
    expect(donde(/UPDATE ordenes_produccion SET/)).toBeGreaterThan(leida);
  });

  it('SOLO SE TOCA LO QUE VIENE: corregir las notas no borra el centro', async () => {
    e.orden.estado = 'BORRADOR';
    await edita({ notas: 'revisar el alambre' });
    expect(cambio().sql).not.toMatch(/centro_costo_id|cantidad|fecha_plan|estado/);
    expect(cambio().params).toEqual([ORDEN, EMPRESA, 'revisar el alambre']);
  });

  it('pero el centro si se puede quitar a proposito', async () => {
    e.orden.estado = 'BORRADOR';
    await edita({ centroCostoId: null });
    expect(cambio().sql).toMatch(/centro_costo_id = \$3/);
    expect(cambio().params[2]).toBeNull();
  });

  it('CAMBIAR LA CANTIDAD DE UNA AUTORIZADA LE QUITA LA AUTORIZACION', async () => {
    e.orden.estado = 'AUTORIZADA';
    const r = await edita({ cantidad: '100000' });
    expect(cambio().sql).toMatch(/estado = 'BORRADOR'/);
    expect(cambio().sql).toMatch(/autorizada_por = NULL/);
    expect(r.aviso).toMatch(/regresó a borrador/i);

    const evento = busca(/INSERT INTO orden_eventos/)!.params;
    expect(evento.slice(2, 5)).toEqual(
      ['AUTORIZADA', 'BORRADOR', expect.stringMatching(/de 100 a 100000[\s\S]*Pierde la autorización/)]);
  });

  it('escribir la misma cantidad de otro modo NO es cambiarla', async () => {
    e.orden.estado = 'AUTORIZADA';                 // la base dice 100.000000
    const r = await edita({ cantidad: '100' });
    expect(cambio().sql).not.toMatch(/estado/);
    expect(r.aviso).toBeUndefined();
    expect(busca(/INSERT INTO orden_eventos/)).toBeUndefined();
  });

  it('un BORRADOR cambia de cantidad sin perder nada, y queda escrito', async () => {
    e.orden.estado = 'BORRADOR';
    const r = await edita({ cantidad: '50' });
    expect(cambio().sql).not.toMatch(/estado/);
    expect(r.aviso).toBeUndefined();
    expect(busca(/INSERT INTO orden_eventos/)!.params.slice(2, 4)).toEqual(['BORRADOR', 'BORRADOR']);
  });

  it('una cantidad que no se puede leer se dice antes de tocar nada', async () => {
    await seNiega(edita({ cantidad: '1,5' }), 400, /sin comas/i);
    expect(llamadas).toHaveLength(0);
  });

  it('el centro nuevo tambien tiene que ser de esta empresa', async () => {
    e.orden.estado = 'BORRADOR';
    e.centro = null;
    await seNiega(edita({ centroCostoId: CENTRO }), 404, /centro de costo no existe/i);
    expect(tx).not.toHaveBeenCalled();
  });

  it('la orden se busca en esta empresa', async () => {
    e.orden = null;
    await seNiega(edita({ notas: 'x' }, OTRA), 404, /no existe en esta empresa/i);
    const l = busca(/FROM ordenes_produccion/)!;
    expect(l.sql).toMatch(/company_id\s*=\s*\$2/);
    expect(l.params).toEqual([ORDEN, OTRA]);
  });
});

// ===========================================================================
describe('LO DISPONIBLE RESTA LAS DOS CLASES DE RESERVA (G7)', () => {
  const pregunta = async () => {
    const d = await disponibleDe(EMPRESA, ALMACEN, ALAMBRE);
    return { d, sql: llamadas[0].sql, params: llamadas[0].params };
  };

  it('la consulta mira orden_reservas Y ec_inventory_reservation, solo las activas', async () => {
    /* La tienda ya apartaba stock antes de esta fase. Si no se restara,
     * produccion prometeria material que el e-commerce ya vendio. */
    const { sql } = await pregunta();
    expect(sql).toMatch(/FROM orden_reservas res[\s\S]*res\.estado\s*=\s*'ACTIVA'/);
    expect(sql).toMatch(/FROM ec_inventory_reservation ec[\s\S]*ec\.estado\s*=\s*'ACTIVA'/);
  });

  it('las de la tienda que ya caducaron no cuentan', async () => {
    const { sql } = await pregunta();
    expect(sql).toMatch(/ec\.expira_at IS NULL OR ec\.expira_at > NOW\(\)/);
  });

  it('LAS TRES CIFRAS SON DE ESTA EMPRESA, tambien la existencia (G10)', async () => {
    /* warehouse_stock no tiene company_id. Sin pasar por warehouses, el almacen
     * de otra empresa contestaba su existencia. */
    const { sql, params } = await pregunta();
    expect(sql).toMatch(/w\.company_id = \$1/);
    expect(sql).toMatch(/res\.company_id = \$1/);
    expect(sql).toMatch(/ec\.company_id = \$1/);
    expect(params).toEqual([EMPRESA, ALMACEN, ALAMBRE]);
  });

  it('devuelve las tres cifras separadas, no solo el neto', async () => {
    e.disponible = { fisico: '500', res_prod: '400', res_ec: '20' };
    const { d } = await pregunta();
    expect([d.fisico, d.reservadoProduccion, d.reservadoEcommerce, d.disponible].map(Number))
      .toEqual([500, 400, 20, 80]);
  });
});

// ===========================================================================
// Lo que contesta el simulador
// ===========================================================================

const insumo = (x: any = {}) => ({
  productId: ALAMBRE, sku: 'ALAMBRE', nombre: 'Alambre',
  cantidadNeta: '19.4', cantidadASurtir: '20', unidad: 'KGM',
  cantidadInventario: '20.000000', unidadInventario: 'KGM',
  conversion: '', factorConversion: '1', mermaPct: '3',
  costoUnitario: '38', costoTotal: '760', origenCosto: 'inventario',
  esOpcional: false, ...x,
});

const arandela = (x: any = {}) => insumo({
  productId: ARANDELA, sku: 'ARANDELA', nombre: 'Arandela',
  cantidadASurtir: '2', cantidadInventario: '2500.000000', unidadInventario: 'H87',
  conversion: '2 kg = 2500 piezas', factorConversion: '1250', mermaPct: '5', ...x,
});

const sinConversion = (x: any = {}) => arandela({
  cantidadInventario: '0', conversion: '',
  problema: 'No se puede pasar de Kilogramo a Pieza sin la equivalencia de este producto.',
  tipoProblema: 'CONVERSION',
  comoSeArregla: 'Captura la equivalencia del producto en Producción → Unidades y equivalencias.',
  ...x,
});

const simulacion = (...insumos: any[]) => sim.mockResolvedValue({ insumos, avisos: [] });

// ===========================================================================
describe('EL REPASO ANTES DE LIBERAR', () => {
  const repasa = () => revisarLiberacion(EMPRESA, ORDEN);
  beforeEach(() => { e.orden.estado = 'AUTORIZADA'; });

  it('con todo en orden, se puede liberar', async () => {
    simulacion(insumo(), arandela());
    const r = await repasa();
    expect(r).toMatchObject({ sePuedeLiberar: true, problemas: [], faltantes: [], sinCosto: [] });
  });

  it('se simula LO QUE LA ORDEN PIDE, en la unidad en que lo pide', async () => {
    simulacion(insumo());
    const r = await repasa();
    expect(sim).toHaveBeenCalledWith(EMPRESA, VERSION, '100.000000', 'H87');
    expect(r.basadoEn).toEqual({
      cantidad: '100.000000', unidad: 'H87', versionId: VERSION, almacenId: ALMACEN });
  });

  describe('LO QUE IMPIDE LIBERAR (G1)', () => {
    it('SIN LA CONVERSION NO SE LIBERA, y se dice que capturar y donde', async () => {
      simulacion(insumo(), sinConversion());
      const r = await repasa();
      expect(r.sePuedeLiberar).toBe(false);
      expect(r.problemas).toEqual([expect.objectContaining({
        sku: 'ARANDELA',
        comoSeArregla: expect.stringMatching(/Unidades y equivalencias/i),
        esDeUnidades: true,
      })]);
    });

    it('una unidad de almacen que no se sabe cuanto es, tampoco', async () => {
      simulacion(sinConversion({ tipoProblema: 'UNIDAD' }));
      const r = await repasa();
      expect(r.sePuedeLiberar).toBe(false);
      expect(r.problemas[0].esDeUnidades).toBe(true);
    });

    it('una merma imposible tambien, pero esa no se arregla en Unidades', async () => {
      simulacion(sinConversion({ tipoProblema: 'MERMA' }));
      const r = await repasa();
      expect(r.sePuedeLiberar).toBe(false);
      expect(r.problemas[0].esDeUnidades).toBe(false);
    });

    it('UN PROBLEMA QUE EL COSTEO ESTRENE MANANA, tambien frena', async () => {
      /* La regla esta escrita al reves a proposito: todo impide, menos lo que se
       * decidio que no. */
      simulacion(sinConversion({ tipoProblema: 'ALGO_NUEVO' }));
      expect((await repasa()).sePuedeLiberar).toBe(false);
    });

    it('una cantidad tan chica que el almacen no la puede registrar', async () => {
      simulacion(insumo({ cantidadInventario: '0.000000' }));
      const r = await repasa();
      expect(r.sePuedeLiberar).toBe(false);
      expect(r.problemas[0].que).toMatch(/millonésima de KGM/);
      expect(r.problemas[0].esDeUnidades).toBe(false);
    });

    it('un borrador no se libera, y se dice por que', async () => {
      e.orden.estado = 'BORRADOR';
      simulacion(insumo());
      const r = await repasa();
      expect(r.sePuedeLiberar).toBe(false);
      expect(r.transicion.motivo).toMatch(/AUTORIZADA/);
    });
  });

  describe('lo que NO impide, pero se dice', () => {
    it('QUE NO TENGA COSTO: se sabe cuanto sacar, falta saber a cuanto entra', async () => {
      simulacion(insumo({ costoUnitario: null, problema: 'Nunca ha entrado al almacén.',
                          tipoProblema: 'SIN_COSTO' }));
      const r = await repasa();
      expect(r.sePuedeLiberar).toBe(true);
      expect(r.sinCosto).toEqual([expect.objectContaining(
        { sku: 'ALAMBRE', que: 'Nunca ha entrado al almacén.' })]);
    });

    it('QUE EN ESE ALMACEN ESTE A COSTO CERO, aunque el simulador le vea costo', async () => {
      e.enCero = [ALAMBRE];
      simulacion(insumo(), arandela());
      const r = await repasa();
      expect(r.sePuedeLiberar).toBe(true);
      expect(r.sinCosto.map((s) => s.sku)).toEqual(['ALAMBRE']);
      expect(r.sinCosto[0].que).toMatch(/costo cero[\s\S]*ajuste/i);

      const l = busca(/ws\.avg_cost = 0/)!;
      expect(l.sql).toMatch(/w\.company_id = \$1/);
      expect(l.params).toEqual([EMPRESA, ALMACEN, [ALAMBRE, ARANDELA]]);
    });

    it('que falte material: puede llegar antes de empezar', async () => {
      e.disponible = { fisico: '15', res_prod: '0', res_ec: '0' };
      simulacion(insumo());
      const r = await repasa();
      expect(r.sePuedeLiberar).toBe(true);
      expect(r.faltantes).toEqual([expect.objectContaining(
        { sku: 'ALAMBRE', pide: '20.000000', unidad: 'KGM',
          aviso: expect.stringMatching(/Faltan 5/) })]);
    });

    it('UN OPCIONAL SIN CONVERSION: se avisa que se queda fuera', async () => {
      simulacion(insumo(), sinConversion({ esOpcional: true }));
      const r = await repasa();
      expect(r.sePuedeLiberar).toBe(true);
      expect(r.problemas).toEqual([]);
      expect(r.avisos.join(' ')).toMatch(/opcional ARANDELA no entra a la orden/);
    });

    it('un opcional que no alcanza no es un faltante: no se aparta', async () => {
      e.disponible = { fisico: '0', res_prod: '0', res_ec: '0' };
      simulacion(insumo({ esOpcional: true }));
      expect((await repasa()).faltantes).toEqual([]);
    });
  });

  it('la orden se busca en esta empresa', async () => {
    e.orden = null;
    await seNiega(revisarLiberacion(OTRA, ORDEN), 404, /no existe en esta empresa/i);
    expect(llamadas[0].sql).toMatch(/company_id\s*=\s*\$2/);
    expect(llamadas[0].params).toEqual([ORDEN, OTRA]);
  });
});

// ===========================================================================
describe('LIBERAR', () => {
  const libera = (op: any = {}) => liberarOrden(EMPRESA, USUARIO, ORDEN, op);
  const reservado = () => todas(/INSERT INTO orden_reservas/).map((l) => l.params[2]);
  const congelado = () => todas(/INSERT INTO orden_insumos/).map((l) => l.params[2]);
  beforeEach(() => { e.orden.estado = 'AUTORIZADA'; });

  it('CON UN PROBLEMA REVIENTA, no avisa y sigue', async () => {
    simulacion(sinConversion());
    await seNiega(libera(), 400, /No se puede liberar[\s\S]*ARANDELA[\s\S]*Unidades y equivalencias/i);
    expect(tx).not.toHaveBeenCalled();
  });

  it('y si hay varios, dice cuantos mas', async () => {
    simulacion(sinConversion(), sinConversion({ productId: ALAMBRE, sku: 'ALAMBRE' }));
    await seNiega(libera(), 400, /1 insumo\(s\) más/);
  });

  it('UN BORRADOR NO SE LIBERA: falta autorizar', async () => {
    e.orden.estado = 'BORRADOR';
    simulacion(insumo());
    await seNiega(libera(), 400, /AUTORIZADA/);
    expect(tx).not.toHaveBeenCalled();
  });

  it('LA RECETA SE CONGELA con todo lo que hace falta para defenderla despues', async () => {
    simulacion(arandela());
    await libera();
    expect(busca(/INSERT INTO orden_insumos/)!.params).toEqual([
      EMPRESA, ORDEN, ARANDELA, '2', 'KGM', '5', '2500.000000', 'H87', '1250',
      '2 kg = 2500 piezas', false, 0]);
  });

  it('EN EL ORDEN DE LA RECETA, aunque el candado se tome en otro', async () => {
    simulacion(arandela(), insumo());
    await libera();
    expect(todas(/INSERT INTO orden_insumos/).map((l) => [l.params[2], l.params[11]]))
      .toEqual([[ARANDELA, 0], [ALAMBRE, 1]]);
  });

  it('y se aparta lo mismo que se congelo, en el almacen de la orden', async () => {
    simulacion(insumo(), arandela());
    const r = await libera();
    expect(r).toMatchObject({ liberada: true, insumosCongelados: 2, faltantes: 0 });
    expect(todas(/INSERT INTO orden_reservas/).map((l) => l.params.slice(2, 6))).toEqual([
      [ALAMBRE, ALMACEN, '20.000000', 'KGM'],
      [ARANDELA, ALMACEN, '2500.000000', 'H87'],
    ]);
    expect(busca(/SET estado = 'LIBERADA'/)!.params).toEqual([ORDEN, EMPRESA, USUARIO]);
  });

  it('QUIEN APARTO PRIMERO SE DECIDE CON EL RELOJ, no con el inicio de la transaccion', async () => {
    /* NOW() es la hora en que EMPEZO la transaccion. La que espero el candado
     * empezo antes y aparto despues, y se colaba adelante. */
    simulacion(insumo());
    await libera();
    expect(busca(/INSERT INTO orden_reservas/)!.sql).toMatch(/clock_timestamp\(\)/);
  });

  describe('lo opcional', () => {
    it('SE CONGELA PERO NO SE APARTA: no se bloquea material por si acaso', async () => {
      simulacion(insumo(), arandela({ esOpcional: true }));
      await libera();
      expect(congelado()).toEqual([ALAMBRE, ARANDELA]);
      expect(reservado()).toEqual([ALAMBRE]);
    });

    it('y el que no se sabe convertir se queda fuera de las dos cosas', async () => {
      simulacion(insumo(), sinConversion({ esOpcional: true }));
      await libera();
      expect(congelado()).toEqual([ALAMBRE]);
      expect(reservado()).toEqual([ALAMBRE]);
    });
  });

  describe('dos encargados liberando a la vez (G7)', () => {
    it('LO QUE DECIDE ES LO QUE SE LEE ADENTRO, no el repaso', async () => {
      /* El repaso vio 500 libres; mientras, otra orden aparto 490. */
      e.disponible = { fisico: '500', res_prod: '0', res_ec: '0' };
      e.disponibleAdentro = { fisico: '500', res_prod: '490', res_ec: '0' };
      simulacion(insumo());
      await seNiega(libera(), 409, /No alcanza el material: ALAMBRE[\s\S]*Faltan 10/);
      expect(reservado()).toEqual([]);
      expect(busca(/SET estado = 'LIBERADA'/)).toBeUndefined();
    });

    it('EL STOCK SE BLOQUEA ANTES DE LEER LO DISPONIBLE, producto por producto', async () => {
      simulacion(insumo(), arandela());
      await libera();
      const paso = llamadas.filter((l) => l.adentro)
        .map((l) => (/avg_cost FROM warehouse_stock[\s\S]*FOR UPDATE/.test(l.sql) ? `candado ${l.params[1]}`
          : /AS res_prod/.test(l.sql) ? `lee ${l.params[2]}` : null))
        .filter(Boolean);
      expect(paso).toEqual([
        `candado ${ALAMBRE}`, `lee ${ALAMBRE}`, `candado ${ARANDELA}`, `lee ${ARANDELA}`]);
    });

    it('SIEMPRE EN EL MISMO ORDEN, venga como venga la receta', async () => {
      /* Dos ordenes que comparten insumos y los bloquean al reves se quedan
       * esperando la una a la otra. */
      simulacion(arandela(), insumo());
      await libera();
      expect(todas(/avg_cost FROM warehouse_stock/).map((l) => l.params[1]))
        .toEqual([ALAMBRE, ARANDELA]);
    });

    it('la segunda vez que alguien libera la misma orden, ya no', async () => {
      e.mientrasTanto = { estado: 'LIBERADA' };
      simulacion(insumo());
      await seNiega(libera(), 400, /ya está LIBERADA/);
      expect(reservado()).toEqual([]);
    });
  });

  it.each([
    ['la cantidad', { cantidad: '5000.000000' }],
    ['la unidad', { unidad: 'T3' }],
    ['la version', { version_id: 'otra-version' }],
    ['el almacen', { almacen_insumos_id: PATIO }],
  ])('SI CAMBIARON %s MIENTRAS SE REVISABA, no se aparta lo de antes', async (_que, cambio) => {
    e.mientrasTanto = cambio;
    simulacion(insumo());
    await seNiega(libera(), 409, /Alguien cambió la orden/);
    expect(reservado()).toEqual([]);
  });

  describe('cuando no alcanza el material', () => {
    beforeEach(() => { e.disponible = { fisico: '15', res_prod: '0', res_ec: '0' }; });

    it('no se libera, y se dice que se puede hacer a proposito', async () => {
      simulacion(insumo());
      await seNiega(libera(), 409, /Faltan 5[\s\S]*puedes liberar de todos modos/);
    });

    it('a proposito si, y queda escrito que falto', async () => {
      simulacion(insumo());
      const r = await libera({ aunqueFalteMaterial: true });
      expect(r.faltantes).toBe(1);
      expect(reservado()).toEqual([ALAMBRE]);
      expect(busca(/INSERT INTO orden_eventos/)!.params[3])
        .toMatch(/aunque falte material en 1 insumo/);
    });
  });
});

// ===========================================================================
describe('CONSUMIR', () => {
  const consume = (lineas: any = [{ productId: ALAMBRE, cantidad: '20' }], clave = 'K1') =>
    consumir(EMPRESA, USUARIO, 'quien@taller', ORDEN, lineas, clave);

  /** Un consumo que ya se aplico con esa clave. */
  const yaAplicado = (x: any = {}) => ({
    id: 'c1', product_id: ALAMBRE, cantidad: '20.000000', unidad_almacen: 'KGM',
    tipo: 'CONSUMO', costo_unitario: '38.000000', costo_total: '760.00',
    movement_id: 'm1', sku: 'ALAMBRE', producto: 'Alambre', ...x,
  });

  it.each([
    ['sin clave (G6)', [{ productId: ALAMBRE, cantidad: 10 }], '  ', /clave del evento/i],
    ['una lista vacia', [], 'K1', /vacía/i],
    ['algo que no es una lista', undefined, 'K1', /vacía/i],
    ['un renglon sin producto', [{ cantidad: 10 }], 'K1', /renglón 1[\s\S]*qué producto/i],
    ['una cantidad con coma', [{ productId: ALAMBRE, cantidad: '1,5' }], 'K1', /renglón 1[\s\S]*sin comas/i],
    ['un cero', [{ productId: ALAMBRE, cantidad: 0 }], 'K1', /mayor que cero/i],
    ['mas decimales de los que guarda el almacen',
      [{ productId: ALAMBRE, cantidad: '1.0000005' }], 'K1', /7 decimales/i],
    ['el mismo producto dos veces',
      [{ productId: ALAMBRE, cantidad: 10 }, { productId: ALAMBRE, cantidad: 5 }], 'K1', /dos veces/i],
  ])('no se acepta %s, y no se toca nada', async (_que, lineas: any, clave, mensaje) => {
    await seNiega(consumir(EMPRESA, USUARIO, 'e@e', ORDEN, lineas, clave), 400, mensaje);
    expect(tx).not.toHaveBeenCalled();
  });

  it('LO PRIMERO ES BLOQUEAR LA ORDEN, y es la de esta empresa', async () => {
    await consume();
    expect(llamadas[0].sql).toMatch(/FROM ordenes_produccion[\s\S]*company_id = \$2[\s\S]*FOR UPDATE/);
    expect(llamadas[0].params).toEqual([ORDEN, EMPRESA]);
  });

  it('una orden que no es de esta empresa no existe', async () => {
    e.orden = null;
    await seNiega(consume(), 404, /no existe en esta empresa/i);
  });

  it.each(['BORRADOR', 'AUTORIZADA', 'TERMINADA', 'CERRADA', 'CANCELADA'])(
    'una %s no admite consumos', async (estado) => {
      e.orden.estado = estado;
      await seNiega(consume(), 400, /no admite consumos/i);
      expect(mov).not.toHaveBeenCalled();
    });

  it('y a la que no se ha liberado se le dice que es lo que falta', async () => {
    e.orden.estado = 'AUTORIZADA';
    await seNiega(consume(), 400, /Libérala primero[\s\S]*aparta el material/i);
  });

  // -------------------------------------------------------------------------
  describe('REINTENTAR NO DUPLICA NI DA ERROR (G6)', () => {
    beforeEach(() => { e.orden.estado = 'EN_PROCESO'; e.previos = [yaAplicado()]; });

    it('devuelve lo que ya paso, no mueve nada y lo explica', async () => {
      const r = await consume();
      expect(r.yaEstaba).toBe(true);
      expect(r.movimientos).toEqual([expect.objectContaining(
        { movementId: 'm1', costoTotal: '760.00', unidad: 'KGM' })]);
      expect(r.aviso).toMatch(/ya se había aplicado/i);
      expect(mov).not.toHaveBeenCalled();
      expect(busca(/INSERT INTO/)).toBeUndefined();
    });

    it('LA CLAVE SE BUSCA EN ESTA ORDEN, sin los espacios que traiga', async () => {
      await consume(undefined, '  K1 ');
      const l = busca(/oc\.clave_evento = \$2/)!;
      expect(l.sql).toMatch(/oc\.orden_id = \$1/);
      expect(l.params).toEqual([ORDEN, 'K1']);
    });

    it('AUNQUE ENTRE TANTO HAYAN CANCELADO LA ORDEN: el consumo si quedo', async () => {
      /* La respuesta se perdio, alguien cancelo y el operario reintenta. Si el
       * estado se mirara antes, contestaria «no admite consumos» y lo dejaria
       * creyendo que el material no salio. */
      e.orden.estado = 'CANCELADA';
      expect((await consume()).yaEstaba).toBe(true);
    });

    it.each([
      ['otra cantidad', [{ productId: ALAMBRE, cantidad: '25' }]],
      ['otro producto', [{ productId: ARANDELA, cantidad: '20' }]],
      ['un renglon de mas', [{ productId: ALAMBRE, cantidad: '20' },
                              { productId: ARANDELA, cantidad: '1' }]],
    ])('LA MISMA CLAVE CON %s NO ES UN REINTENTO', async (_que, lineas) => {
      await seNiega(consume(lineas), 409, /consumo de 20 KGM de ALAMBRE[\s\S]*NO se aplicó/);
      expect(mov).not.toHaveBeenCalled();
    });

    it('ni una devolucion con la clave de un consumo', async () => {
      await seNiega(
        devolver(EMPRESA, USUARIO, 'e@e', ORDEN, [{ productId: ALAMBRE, cantidad: '20' }], 'K1'),
        409, /con otros datos/);
      expect(mov).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  describe('NO SE COME LO QUE APARTO OTRA ORDEN (G7)', () => {
    beforeEach(() => {
      e.tope = { fisico: '500', propia: '0', anteriores: '400', posteriores: '0',
                 res_ec: '0', folios: 'OP-000009' };
    });

    it('se niega, dice cuanto si puede y quien lo tiene', async () => {
      await seNiega(consume([{ productId: ALAMBRE, cantidad: '200' }]), 409,
        /ALAMBRE[\s\S]*solo puede sacar 100[\s\S]*OP-000009[\s\S]*suelta su apartado/);
      expect(mov).not.toHaveBeenCalled();
    });

    it('justo lo que queda libre, si', async () => {
      await consume([{ productId: ALAMBRE, cantidad: '100' }]);
      expect(mov).toHaveBeenCalledTimes(1);
    });

    it('SE MIRA CON EL STOCK YA BLOQUEADO, y antes de mover', async () => {
      await consume([{ productId: ALAMBRE, cantidad: '100' }]);
      const candado = donde(/SELECT avg_cost FROM warehouse_stock[\s\S]*FOR UPDATE/);
      const mira = donde(/WITH act AS/);
      expect(candado).toBeGreaterThanOrEqual(0);
      expect(mira).toBeGreaterThan(candado);
      expect(donde(/^MOVIMIENTO$/)).toBeGreaterThan(mira);
      expect(llamadas[mira].params).toEqual([EMPRESA, ALMACEN, ALAMBRE, ORDEN]);
    });
  });

  // -------------------------------------------------------------------------
  describe('EL MOVIMIENTO Y SU REGISTRO VAN JUNTOS', () => {
    it('TODO usa el cliente de la misma transaccion', async () => {
      /* Si el movimiento abriera la suya, podria quedar aplicado con el renglon
       * de la orden sin escribir: stock movido que ninguna orden reclama. */
      await consume();
      expect(tx).toHaveBeenCalledTimes(1);
      expect(llamadas.length).toBeGreaterThan(5);
      for (const l of llamadas) expect(l.cliente).toBe(CLIENTE);
    });

    it('sale del almacen de la orden, como consumo y ligado a ella', async () => {
      await consume([{ productId: ALAMBRE, cantidad: '20', nota: 'turno 2' }]);
      const m = mov.mock.calls[0][1];
      expect(m).toEqual({
        companyId: EMPRESA, productId: ALAMBRE, movementType: 'PRODUCTION_OUT',
        quantity: 20, warehouseFromId: ALMACEN,
        referenceType: 'orden_produccion', referenceId: ORDEN,
        reason: 'Orden OP-000001 — turno 2', userId: USUARIO, userEmail: 'quien@taller',
      });
    });

    it('EL COSTO ES EL QUE QUEDO EN EL MOVIMIENTO, no otro calculo', async () => {
      /* En CAPAS es el FIFO real. Recalcularlo aqui daria otra cifra y la orden
       * dejaria de cuadrar con el kardex. */
      mov.mockResolvedValue({ movementId: 'm9', appliedUnitCost: 41.123457, newQuantity: 1 });
      const r = await consume([{ productId: ALAMBRE, cantidad: '3' }]);
      expect(r.movimientos[0]).toMatchObject(
        { costoUnitario: '41.123457', costoTotal: '123.37', movementId: 'm9' });
      expect(busca(/INSERT INTO orden_consumos/)!.params.slice(4, 11)).toEqual(
        ['3', 'KGM', 'CONSUMO', '41.123457', '123.37', 'm9', 'K1']);
    });

    it('si el movimiento salio sin costo, la orden no inventa un cero', async () => {
      mov.mockResolvedValue({ movementId: 'm9', appliedUnitCost: null, newQuantity: 1 });
      const r = await consume();
      expect(r.movimientos[0]).toMatchObject({ costoUnitario: null, costoTotal: null });
    });

    it('si el movimiento falla, falla todo', async () => {
      mov.mockRejectedValue(new Error('no hay existencia'));
      await expect(consume()).rejects.toThrow('no hay existencia');
      expect(busca(/INSERT INTO orden_consumos/)).toBeUndefined();
    });

    it('LA UNIDAD SALE DE LO QUE LA ORDEN CONGELO', async () => {
      /* Alguien cambio la unidad del producto despues de liberar. */
      e.productos[ALAMBRE].unit_code = 'GRM';
      const r = await consume();
      expect(r.movimientos[0].unidad).toBe('KGM');
      expect(busca(/FROM products p/)!.sql).toMatch(/oi\.orden_id = \$3/);
    });

    it('y lo que la receta no lleva, en la unidad del producto', async () => {
      e.productos[ALAMBRE].unidad_congelada = null;
      expect((await consume()).movimientos[0].unidad).toBe('KGM');
    });
  });

  // -------------------------------------------------------------------------
  it('UN PRODUCTO DE OTRA EMPRESA NO SE PUEDE SACAR (G10)', async () => {
    await seNiega(consume([{ productId: 'ajeno', cantidad: '10' }]), 404,
      /no existe en esta empresa/i);
    expect(mov).not.toHaveBeenCalled();
    const l = busca(/FROM products p/)!;
    expect(l.sql).toMatch(/p\.company_id = \$2/);
    expect(l.params).toEqual(['ajeno', EMPRESA, ORDEN]);
  });

  it('SE MUEVE SIEMPRE EN EL MISMO ORDEN, y se contesta en el de la captura', async () => {
    const r = await consume([{ productId: ARANDELA, cantidad: '50' },
                             { productId: ALAMBRE, cantidad: '20' }]);
    expect(mov.mock.calls.map((c) => c[1].productId)).toEqual([ALAMBRE, ARANDELA]);
    expect(r.movimientos.map((m: any) => m.sku)).toEqual(['ARANDELA', 'ALAMBRE']);
  });

  // -------------------------------------------------------------------------
  describe('lo apartado es siempre lo que falta por sacar', () => {
    const ajuste = () => busca(/UPDATE orden_reservas/)!;

    it('SE RECALCULA DESPUES DE ANOTAR EL CONSUMO, y solo lo que se movio', async () => {
      /* Antes se quedaba completo: sacar 60 de 100 bajaba 60 la existencia y
       * seguia apartando 100. */
      await consume([{ productId: ALAMBRE, cantidad: '20' }]);
      expect(donde(/UPDATE orden_reservas/)).toBeGreaterThan(donde(/INSERT INTO orden_consumos/));
      expect(ajuste().params).toEqual([ORDEN, [ALAMBRE]]);
      expect(ajuste().sql).toMatch(/oi\.cantidad_almacen - COALESCE\(/);
    });

    it('y no revive la que alguien solto a mano', async () => {
      await consume();
      expect(ajuste().sql).toMatch(/res\.estado IN \('ACTIVA', 'CONSUMIDA'\)/);
    });
  });

  it('EL PRIMER CONSUMO PASA LA ORDEN A EN PROCESO, y queda escrito', async () => {
    await consume();
    expect(busca(/SET estado = 'EN_PROCESO'/)!.params).toEqual([ORDEN, EMPRESA]);
    expect(busca(/INSERT INTO orden_eventos/)!.sql).toMatch(/'LIBERADA','EN_PROCESO'/);
  });

  it('el segundo ya no cambia nada', async () => {
    e.orden.estado = 'EN_PROCESO';
    await consume();
    expect(busca(/UPDATE ordenes_produccion/)).toBeUndefined();
    expect(busca(/INSERT INTO orden_eventos/)).toBeUndefined();
  });
});

// ===========================================================================
describe('DEVOLVER', () => {
  const devuelve = (cantidad: any = '5') =>
    devolver(EMPRESA, USUARIO, 'quien@taller', ORDEN, [{ productId: ALAMBRE, cantidad }], 'D1');
  beforeEach(() => { e.orden.estado = 'EN_PROCESO'; });

  it('ENTRA al almacen, no sale', async () => {
    const r = await devuelve();
    expect(mov.mock.calls[0][1]).toMatchObject(
      { movementType: 'PRODUCTION_RETURN', quantity: 5, warehouseToId: ALMACEN,
        referenceType: 'orden_produccion', referenceId: ORDEN });
    expect(mov.mock.calls[0][1].warehouseFromId).toBeUndefined();
    expect(r.movimientos[0].tipo).toBe('DEVOLUCION');
  });

  it('AL COSTO QUE LA ORDEN CARGA, no al que el almacen tiene hoy', async () => {
    /* Saco 20 kg que le costaron 760: regresan a 38, aunque hoy valgan 50. Sin
     * costo, el kardex se quedaba con una entrada en blanco. */
    await devuelve();
    expect(mov.mock.calls[0][1].unitCost).toBe(38);
  });

  it('CON «ULTIMO COSTO», al de hoy: devolver no es comprar', async () => {
    /* En esa politica el costo de una entrada revalua toda la existencia. */
    politica.mockResolvedValue('ULTIMO');
    await devuelve();
    expect(mov.mock.calls[0][1].unitCost).toBe(50);
  });

  it('NO SE DEVUELVE MAS DE LO QUE LA ORDEN TIENE', async () => {
    await seNiega(devuelve('20.000001'), 409, /solo tiene 20 en su poder/);
    expect(mov).not.toHaveBeenCalled();
  });

  it('todo lo que tiene, si', async () => {
    await devuelve('20');
    expect(mov).toHaveBeenCalledTimes(1);
  });

  it('y si no tiene nada, se dice que hacer con lo que sobro de otro lado', async () => {
    e.poder = { neto: '0', cargado: '0' };
    await seNiega(devuelve(), 409, /no tiene nada[\s\S]*ajuste de inventario/i);
  });

  it('LO QUE TIENE SE CUENTA EN ESTA ORDEN, restando lo ya devuelto', async () => {
    await devuelve();
    const l = busca(/AS cargado/)!;
    expect(l.params).toEqual([ORDEN, ALAMBRE]);
    expect(l.sql).toMatch(/WHEN tipo = 'DEVOLUCION' THEN -1 ELSE 1/);
  });

  it('para devolver no hace falta que haya existencia', async () => {
    await devuelve();
    expect(busca(/WITH act AS/)).toBeUndefined();
  });

  it('UNA CANCELADA LO ACEPTA -el material sigue en el piso- y no se lo vuelve a apartar', async () => {
    e.orden.estado = 'CANCELADA';
    await devuelve();
    expect(mov).toHaveBeenCalledTimes(1);
    expect(busca(/UPDATE orden_reservas/)).toBeUndefined();
  });

  it('en una viva, la orden vuelve a tener derecho a ese material', async () => {
    await devuelve();
    expect(busca(/UPDATE orden_reservas/)!.params).toEqual([ORDEN, [ALAMBRE]]);
  });

  it.each([
    ['LIBERADA', /Todavía no ha sacado nada/],
    ['AUTORIZADA', /no admite devoluciones/],
    ['CERRADA', /no admite devoluciones/],
  ])('una %s no', async (estado, mensaje) => {
    e.orden.estado = estado;
    await seNiega(devuelve(), 400, mensaje);
    expect(mov).not.toHaveBeenCalled();
  });

  it('UNA TERMINADA SI: terminar es justo cuando se ve lo que sobro (fase 6)', async () => {
    e.orden.estado = 'TERMINADA';
    await devuelve();
    expect(mov).toHaveBeenCalled();
  });

  it('devolver no cambia el estado de la orden', async () => {
    await devuelve();
    expect(busca(/UPDATE ordenes_produccion/)).toBeUndefined();
  });
});

// ===========================================================================
describe('CANCELAR', () => {
  const cancela = (motivo = 'Ya no hace falta') => cancelarOrden(EMPRESA, USUARIO, ORDEN, motivo);

  it('SIN MOTIVO NO SE CANCELA, y se explica para que sirve', async () => {
    await seNiega(cancela('  '), 400, /por qué se cancela[\s\S]*seis meses/i);
    expect(tx).not.toHaveBeenCalled();
  });

  it('SUELTA LO APARTADO, y nada mas: lo consumido no se toca', async () => {
    const r = await cancela();
    expect(r).toMatchObject({ cancelada: true, reservasSoltadas: 1 });
    const l = busca(/SET estado = 'SOLTADA'/)!;
    expect(l.sql).toMatch(/orden_id = \$1 AND estado = 'ACTIVA'/);
    expect(l.params).toEqual([ORDEN]);
  });

  it('guarda quien y por que', async () => {
    await cancela('El cliente se arrepintió');
    expect(busca(/SET estado = 'CANCELADA'/)!.params)
      .toEqual([ORDEN, EMPRESA, USUARIO, 'El cliente se arrepintió']);
  });

  it('AVISA de que el material que saco no se devuelve solo', async () => {
    e.orden.estado = 'EN_PROCESO';
    e.enElPiso = [ALAMBRE];
    expect((await cancela()).aviso).toMatch(/NO se devolvió solo[\s\S]*captura la devolución/i);
  });

  it('SI YA LO DEVOLVIO TODO, no se avisa de algo que no hay', async () => {
    e.orden.estado = 'EN_PROCESO';
    e.enElPiso = [];
    expect((await cancela()).aviso).toBeUndefined();
    expect(busca(/HAVING SUM/)!.sql).toMatch(/WHEN tipo = 'DEVOLUCION' THEN -cantidad/);
  });

  it.each(['TERMINADA', 'CERRADA', 'CANCELADA'])('una %s no se cancela', async (estado) => {
    e.orden.estado = estado;
    await seNiega(cancela(), 400, new RegExp(estado));
    expect(busca(ESCRIBE)).toBeUndefined();
  });

  it('la orden se bloquea y es de esta empresa', async () => {
    await cancela();
    expect(llamadas[0].sql).toMatch(/company_id = \$2[\s\S]*FOR UPDATE/);
  });
});

// ===========================================================================
describe('SOLTAR A MANO LO APARTADO', () => {
  it('PRIMERO SE BLOQUEA LA ORDEN Y LUEGO LA RESERVA, igual que al consumir', async () => {
    /* Al reves, soltar y consumir a la vez se esperarian el uno al otro. */
    const r = await soltarReserva(EMPRESA, USUARIO, RESERVA);
    expect(r).toMatchObject({ soltada: true, unidad: 'KGM', sku: 'ALAMBRE' });
    const candado = donde(/FROM ordenes_produccion o[\s\S]*FOR UPDATE/);
    expect(candado).toBe(0);
    expect(donde(/SET estado = 'SOLTADA'/)).toBeGreaterThan(candado);
    expect(llamadas[0].params).toEqual([RESERVA, EMPRESA]);
  });

  it('queda en la bitacora, con cuanto y de que', async () => {
    await soltarReserva(EMPRESA, USUARIO, RESERVA);
    expect(busca(/INSERT INTO orden_eventos/)!.params[3])
      .toMatch(/Se soltó a mano lo apartado: 30 KGM de ALAMBRE/);
  });

  it('una reserva de otra empresa, o que ya no esta activa, no existe', async () => {
    e.orden = null;
    await seNiega(soltarReserva(OTRA, USUARIO, RESERVA), 404, /no existe/i);
    expect(busca(ESCRIBE)).toBeUndefined();

    e = escenaNueva();
    e.reservaActiva = null;
    await seNiega(soltarReserva(EMPRESA, USUARIO, RESERVA), 404, /ya no estaba activa/i);
  });
});

// ===========================================================================
describe('AUTORIZAR Y REGRESAR A BORRADOR', () => {
  it('autorizar guarda quien', async () => {
    e.orden.estado = 'BORRADOR';
    expect((await autorizarOrden(EMPRESA, USUARIO, ORDEN)).estado).toBe('AUTORIZADA');
    expect(busca(/SET estado = 'AUTORIZADA', autorizada_por = \$3/)!.params)
      .toEqual([ORDEN, EMPRESA, USUARIO]);
  });

  it('regresar a borrador borra la firma', async () => {
    e.orden.estado = 'AUTORIZADA';
    await regresarABorrador(EMPRESA, USUARIO, ORDEN);
    expect(busca(/SET estado = 'BORRADOR', autorizada_por = NULL, autorizada_at = NULL/))
      .toBeDefined();
  });

  it('una LIBERADA ya no regresa a borrador: tiene material apartado', async () => {
    await seNiega(regresarABorrador(EMPRESA, USUARIO, ORDEN), 400, /LIBERADA/);
    expect(busca(ESCRIBE)).toBeUndefined();
  });

  it('cada cambio queda escrito, con de donde a donde', async () => {
    e.orden.estado = 'BORRADOR';
    await autorizarOrden(EMPRESA, USUARIO, ORDEN);
    expect(busca(/INSERT INTO orden_eventos/)!.params.slice(2, 4)).toEqual(['BORRADOR', 'AUTORIZADA']);
  });
});

// ===========================================================================
describe('LA LISTA', () => {
  it('SIEMPRE FILTRA POR EMPRESA, con cualquier otro filtro (G10)', async () => {
    // un estado con comillas no puede romper la consulta: va como parametro
    await ordenesDe(EMPRESA, { estado: "' OR 1=1 --", productId: TORNILLO });
    expect(llamadas[0].sql).toMatch(/o\.company_id = \$1/);
    expect(llamadas[0].sql).toMatch(/o\.estado = \$2/);
    expect(llamadas[0].params).toEqual([EMPRESA, "' OR 1=1 --", TORNILLO]);
  });

  it('LAS FECHAS VIENEN YA ESCRITAS DESDE POSTGRES, no como Date', async () => {
    /* Un DATE que viaja como objeto pasa por la zona horaria del servidor, y un
     * 01/03 puede acabar enseñandose como 28/02. */
    e.lista = [{ id: ORDEN, estado: 'BORRADOR', cantidad: '10', insumos: '0', consumos: '0',
                 fecha_plan: new Date('2027-03-01T00:00:00Z'), fecha_plan_txt: '01/03/2027' }];
    const [o] = await ordenesDe(EMPRESA, {});
    expect(o.fechaPlan).toBe('01/03/2027');
    expect(llamadas[0].sql).toMatch(/TO_CHAR\(o\.fecha_plan, 'DD\/MM\/YYYY'\)/);
  });
});

// ===========================================================================
describe('EL DETALLE DE UNA ORDEN', () => {
  const mvto = (tipo: string, cantidad: string, costo: string, x: any = {}) => ({
    id: `${tipo}-${cantidad}`, product_id: ALAMBRE, sku: 'ALAMBRE', producto: 'Alambre',
    unidad_almacen: 'KGM', almacen: 'General', tipo, cantidad,
    costo_unitario: '38', costo_total: costo, ...x,
  });

  beforeEach(() => {
    e.orden.estado = 'EN_PROCESO';
    e.detalle.insumos = [{
      id: 'i1', product_id: ALAMBRE, sku: 'ALAMBRE', producto: 'Alambre',
      cantidad_receta: '0.3', unidad_receta: 'KGM', merma_pct: '0', cantidad_almacen: '0.300000',
      unidad_almacen: 'KGM', factor_usado: '1', factor_origen: null, es_opcional: false,
    }];
    e.detalle.reservas = [
      { id: 'r1', product_id: ALAMBRE, estado: 'ACTIVA', cantidad: '0.1', unidad_almacen: 'KGM' },
      { id: 'r2', product_id: ARANDELA, estado: 'SOLTADA', cantidad: '9', unidad_almacen: 'H87' },
    ];
  });

  it('LO SACADO SE SUMA EXACTO: 0.1 + 0.2 es 0.3, y no «se paso»', async () => {
    e.detalle.consumos = [mvto('CONSUMO', '0.1', '3.80'), mvto('CONSUMO', '0.2', '7.60')];
    const o = await ordenDe(EMPRESA, ORDEN);
    expect(o.insumos[0]).toMatchObject({ consumidoNeto: '0.3', pendiente: '0', excedido: false });
    expect(o.costoMaterial).toBe('11.4');
  });

  it('LO QUE SE PUEDE DEVOLVER ES LO QUE TIENE, tambien lo que la receta no lleva', async () => {
    e.detalle.consumos = [
      mvto('CONSUMO', '0.3', '11.40'), mvto('DEVOLUCION', '0.1', '3.80'),
      mvto('CONSUMO', '4', '2.00', { product_id: ARANDELA, sku: 'ARANDELA', unidad_almacen: 'H87' }),
    ];
    const o = await ordenDe(EMPRESA, ORDEN);
    expect(o.enPoder.map((m) => [m.sku, m.cantidad])).toEqual([['ALAMBRE', '0.2'], ['ARANDELA', '4']]);
    expect(o.admiteDevolucion).toBe(true);
    expect(o.costoMaterial).toBe('9.6');
  });

  it('SI YA LO DEVOLVIO TODO, no se ofrece devolver', async () => {
    e.detalle.consumos = [mvto('CONSUMO', '0.3', '11.40'), mvto('DEVOLUCION', '0.3', '11.40')];
    const o = await ordenDe(EMPRESA, ORDEN);
    expect(o.enPoder).toEqual([]);
    expect(o.admiteDevolucion).toBe(false);
    expect(o.costoMaterial).toBe('0');
  });

  it('lo apartado es solo lo ACTIVO', async () => {
    e.detalle.insumos.push({ ...e.detalle.insumos[0], id: 'i2', product_id: ARANDELA });
    const o = await ordenDe(EMPRESA, ORDEN);
    expect(o.insumos.map((i) => i.apartado)).toEqual(['0.1', '0']);
  });

  it('una orden de otra empresa no existe', async () => {
    e.orden = null;
    await seNiega(ordenDe(OTRA, ORDEN), 404, /no existe en esta empresa/i);
    expect(llamadas[0].sql).toMatch(/o\.company_id = \$2/);
    expect(llamadas[0].params).toEqual([ORDEN, OTRA]);
  });
});
