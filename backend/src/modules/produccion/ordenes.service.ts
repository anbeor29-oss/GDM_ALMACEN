/**
 * ORDENES DE PRODUCCION: la parte que habla con la base.
 *
 * ESTA ES LA PRIMERA PIEZA DEL MOTOR QUE MUEVE EXISTENCIAS DE VERDAD. Las
 * fases 1 a 3 eran catalogos y simulaciones; de aqui en adelante una
 * equivocacion deja el almacen mal.
 *
 * Tres cosas que no se negocian:
 *
 *  1. NADA ESCRIBE warehouse_stock MAS QUE applyMovement. Es la regla de oro
 *     #4 del modulo de almacen. Produccion llama a `applyMovementTx` dentro de
 *     su propia transaccion, igual que ventas y compras, para que el consumo
 *     salga en el kardex junto a todo lo demas.
 *
 *  2. EL CONSUMO Y SU REGISTRO VAN EN LA MISMA TRANSACCION. Si el movimiento
 *     se aplicara y el renglon de `orden_consumos` fallara despues, habria
 *     stock movido que ninguna orden reclama: un faltante sin causa.
 *
 *  3. REINTENTAR NO DUPLICA, Y TAMPOCO DA ERROR. Devuelve lo que ya paso. Esa
 *     es la diferencia entre un reintento seguro y uno que el operario teme.
 */

import { PoolClient } from 'pg';
import { query, transaction, transactionQuery } from '../../config/database';
import {
  ValidationError, NotFoundError, ConflictError,
} from '../../middleware/errorHandler';
import { applyMovementTx, resolveCostingMethod } from '../inventory/inventory.service';
import { exigirCantidad } from './captura';
import { enMexico, HOY_MX } from '../../utils/fecha-mx';
import { simular } from './recetas.service';
import { unidad as leerUnidad } from './unidades.service';
import { _interno } from './unidades';
import {
  EstadoOrden, exigirTransicion, revisarTransicion, calcularDisponible,
  topeDeConsumo, normalizarClaveEvento, mismaCaptura,
  folioSiguiente, PREFIJO_FOLIO, PATRON_FOLIO, avanceDeInsumo,
  sumarMovimientos, importeDe, costoDeDevolucion, aCantidadDeInventario,
  admiteConsumo, admiteDevolucion, sePuedeEditar, tieneReserva, QUE_SIGNIFICA,
} from './ordenes';

const { aEntero } = _interno;

// ===========================================================================
// LO DISPONIBLE
// ===========================================================================

/* Un solo texto para las dos versiones. Eran dos copias iguales, y dos copias
 * de «cuanto hay disponible» acaban dando dos respuestas.
 *
 * El fisico pasa por `warehouses` porque `warehouse_stock` no tiene
 * company_id: sin ese JOIN, el almacen de otra empresa contestaba su
 * existencia (garantia G10). */
const SQL_FISICO =
  `COALESCE((SELECT ws.quantity FROM warehouse_stock ws
               JOIN warehouses w ON w.id = ws.warehouse_id
              WHERE ws.warehouse_id = $2 AND ws.product_id = $3
                AND w.company_id = $1), 0) AS fisico`;

const SQL_RESERVA_TIENDA =
  `COALESCE((SELECT SUM(ec.cantidad) FROM ec_inventory_reservation ec
              WHERE ec.company_id = $1 AND ec.product_id = $3
                AND ec.estado = 'ACTIVA'
                AND (ec.expira_at IS NULL OR ec.expira_at > NOW())), 0) AS res_ec`;

const SQL_DISPONIBLE =
  `SELECT ${SQL_FISICO},
          COALESCE((SELECT SUM(res.cantidad) FROM orden_reservas res
                     WHERE res.company_id = $1 AND res.warehouse_id = $2
                       AND res.product_id = $3
                       AND res.estado = 'ACTIVA' AND res.deleted_at IS NULL), 0) AS res_prod,
          ${SQL_RESERVA_TIENDA}`;

const aDisponible = (x: any, pedido?: string) => calcularDisponible({
  fisico: String(x.fisico),
  reservadoProduccion: String(x.res_prod),
  reservadoEcommerce: String(x.res_ec),
  pedido,
});

/**
 * Cuanto se puede comprometer de un producto en un almacen.
 *
 * Resta las reservas de produccion Y las del e-commerce. La tienda ya apartaba
 * stock antes de que existiera este motor y su reserva es tan valida como la
 * mia (garantia G7).
 */
export async function disponibleDe(
  companyId: string, warehouseId: string, productId: string, pedido?: string,
) {
  const r = await query<any>(SQL_DISPONIBLE, [companyId, warehouseId, productId]);
  return aDisponible(r.rows[0], pedido);
}

/**
 * Pone en fila a quien quiera tocar este producto en este almacen.
 *
 * Va en su propia consulta y ANTES de leer lo disponible. Si se bloqueara y se
 * sumara en la misma, al despertar Postgres releeria el renglon bloqueado pero
 * no las reservas, y la segunda orden decidiria con la foto vieja.
 *
 * Si el producto no tiene renglon en ese almacen no hay nada que bloquear, y
 * no se crea uno: warehouse_stock solo lo escribe applyMovement. Sin existencia
 * las dos ordenes ven que les falta, asi que ninguna aparta de mas.
 */
async function bloquearStock(
  c: PoolClient, warehouseId: string, productId: string,
): Promise<{ promedio: string }> {
  const r = await transactionQuery<any>(c,
    `SELECT avg_cost FROM warehouse_stock
      WHERE warehouse_id = $1 AND product_id = $2 FOR UPDATE`,
    [warehouseId, productId]);
  return { promedio: String(r.rows[0]?.avg_cost ?? 0) };
}

/** Lo disponible, con el stock ya bloqueado (garantia G7). */
async function disponibleDeTx(
  c: PoolClient, companyId: string, warehouseId: string,
  productId: string, pedido: string,
) {
  await bloquearStock(c, warehouseId, productId);
  const r = await transactionQuery<any>(c, SQL_DISPONIBLE,
    [companyId, warehouseId, productId]);
  return aDisponible(r.rows[0], pedido);
}

// ===========================================================================
// CONSULTAS
// ===========================================================================

export async function ordenesDe(
  companyId: string, filtros: { estado?: string; productId?: string } = {},
) {
  const cond: string[] = ['o.company_id = $1', 'o.deleted_at IS NULL'];
  const params: any[] = [companyId];

  if (filtros.estado) { params.push(filtros.estado); cond.push(`o.estado = $${params.length}`); }
  if (filtros.productId) { params.push(filtros.productId); cond.push(`o.product_id = $${params.length}`); }

  const r = await query<any>(
    `SELECT o.id, o.folio, o.estado, o.cantidad, o.unidad,
            /* Las fechas se formatean EN POSTGRES. Un DATE que viaja como
             * objeto Date pasa por la zona horaria y un 01/03 puede acabar
             * enseñandose como 28/02. */
            TO_CHAR(o.fecha_plan, 'DD/MM/YYYY') AS fecha_plan_txt,
            TO_CHAR(o.fecha_inicio, 'DD/MM/YYYY') AS fecha_inicio_txt,
            TO_CHAR(o.fecha_fin, 'DD/MM/YYYY') AS fecha_fin_txt,
            TO_CHAR(${enMexico('o.created_at')}, 'DD/MM/YYYY') AS creada_txt,
            p.sku, p.name AS producto,
            r.nombre AS receta, v.version,
            wi.name AS almacen_insumos, wt.name AS almacen_terminado,
            cc.nombre AS centro,
            (SELECT COUNT(*) FROM orden_insumos oi WHERE oi.orden_id = o.id) AS insumos,
            (SELECT COUNT(*) FROM orden_consumos oc
              WHERE oc.orden_id = o.id AND oc.deleted_at IS NULL) AS consumos
       FROM ordenes_produccion o
       JOIN products p        ON p.id = o.product_id
       JOIN recetas r         ON r.id = o.receta_id
       JOIN receta_versiones v ON v.id = o.version_id
       JOIN warehouses wi     ON wi.id = o.almacen_insumos_id
       JOIN warehouses wt     ON wt.id = o.almacen_terminado_id
       LEFT JOIN centros_costo cc ON cc.id = o.centro_costo_id
      WHERE ${cond.join(' AND ')}
      ORDER BY o.created_at DESC
      LIMIT 300`,
    params);

  return r.rows.map((x) => ({
    id: x.id,
    folio: x.folio,
    estado: x.estado,
    queSignifica: QUE_SIGNIFICA[x.estado as EstadoOrden],
    cantidad: String(x.cantidad),
    unidad: x.unidad,
    sku: x.sku,
    producto: x.producto,
    receta: x.receta,
    version: x.version,
    almacenInsumos: x.almacen_insumos,
    almacenTerminado: x.almacen_terminado,
    centro: x.centro,
    insumos: Number(x.insumos),
    consumos: Number(x.consumos),
    creada: x.creada_txt,
    fechaPlan: x.fecha_plan_txt,
    sePuedeEditar: sePuedeEditar(x.estado),
    admiteConsumo: admiteConsumo(x.estado),
  }));
}

/** El detalle de una orden: insumos congelados, reservas, consumos y bitacora. */
export async function ordenDe(companyId: string, id: string) {
  const o = await query<any>(
    `SELECT o.*, p.sku, p.name AS producto, p.unit_code,
            r.nombre AS receta, v.version,
            wi.name AS almacen_insumos, wt.name AS almacen_terminado,
            cc.nombre AS centro,
            TO_CHAR(${enMexico('o.created_at')}, 'DD/MM/YYYY') AS creada_txt,
            TO_CHAR(${enMexico('o.liberada_at')}, 'DD/MM/YYYY') AS liberada_txt,
            TO_CHAR(o.fecha_plan, 'DD/MM/YYYY') AS fecha_plan_txt,
            TO_CHAR(o.fecha_inicio, 'DD/MM/YYYY') AS fecha_inicio_txt,
            TO_CHAR(o.fecha_fin, 'DD/MM/YYYY') AS fecha_fin_txt,
            ul.first_name || ' ' || ul.last_name AS liberada_quien,
            ua.first_name || ' ' || ua.last_name AS autorizada_quien
       FROM ordenes_produccion o
       JOIN products p        ON p.id = o.product_id
       JOIN recetas r         ON r.id = o.receta_id
       JOIN receta_versiones v ON v.id = o.version_id
       JOIN warehouses wi     ON wi.id = o.almacen_insumos_id
       JOIN warehouses wt     ON wt.id = o.almacen_terminado_id
       LEFT JOIN centros_costo cc ON cc.id = o.centro_costo_id
       LEFT JOIN users ul     ON ul.id = o.liberada_por
       LEFT JOIN users ua     ON ua.id = o.autorizada_por
      WHERE o.id = $1 AND o.company_id = $2 AND o.deleted_at IS NULL`,
    [id, companyId]);

  const x = o.rows[0];
  if (!x) throw new NotFoundError('Esa orden no existe en esta empresa.');

  const [ins, res, cons, evs] = await Promise.all([
    query<any>(
      `SELECT oi.*, p.sku, p.name AS producto
         FROM orden_insumos oi
         JOIN products p ON p.id = oi.product_id
        WHERE oi.orden_id = $1 ORDER BY oi.orden, p.name`, [id]),
    query<any>(
      `SELECT res.*, p.sku, p.name AS producto, w.name AS almacen
         FROM orden_reservas res
         JOIN products p   ON p.id = res.product_id
         JOIN warehouses w ON w.id = res.warehouse_id
        WHERE res.orden_id = $1 AND res.deleted_at IS NULL
        ORDER BY p.name`, [id]),
    query<any>(
      `SELECT oc.*, p.sku, p.name AS producto, w.name AS almacen,
              TO_CHAR(${enMexico('oc.created_at')}, 'DD/MM/YYYY HH24:MI') AS cuando,
              u.first_name || ' ' || u.last_name AS quien
         FROM orden_consumos oc
         JOIN products p   ON p.id = oc.product_id
         JOIN warehouses w ON w.id = oc.warehouse_id
         LEFT JOIN users u ON u.id = oc.created_by
        WHERE oc.orden_id = $1 AND oc.deleted_at IS NULL
        ORDER BY oc.created_at`, [id]),
    query<any>(
      `SELECT ev.*, TO_CHAR(${enMexico('ev.created_at')}, 'DD/MM/YYYY HH24:MI') AS cuando,
              u.first_name || ' ' || u.last_name AS quien
         FROM orden_eventos ev
         LEFT JOIN users u ON u.id = ev.created_by
        WHERE ev.orden_id = $1 ORDER BY ev.created_at DESC`, [id]),
  ]);

  // Lo consumido y lo devuelto, por producto.
  const porProducto = new Map<string, any[]>();
  for (const c of cons.rows) {
    porProducto.set(c.product_id, [...(porProducto.get(c.product_id) || []), c]);
  }

  /* Lo que la orden tiene en su poder: lo que saco y no ha regresado. Es lo
   * unico que se puede devolver, y no se arma desde los insumos de la receta
   * porque tambien pudo sacar material que la receta no lleva. */
  const enPoder = [...porProducto.values()]
    .map((movs) => ({
      productId: movs[0].product_id, sku: movs[0].sku, producto: movs[0].producto,
      unidad: movs[0].unidad_almacen, cantidad: sumarMovimientos(movs).neto,
    }))
    .filter((m) => Number(m.cantidad) > 0);

  const apartado = new Map<string, string>(
    res.rows.filter((r) => r.estado === 'ACTIVA')
      .map((r) => [r.product_id, String(r.cantidad)]));

  const insumos = ins.rows.map((i) => {
    const mov = sumarMovimientos(porProducto.get(i.product_id) || []);
    const { productId: _ignorado, ...av } = avanceDeInsumo({
      productId: i.product_id,
      requerido: String(i.cantidad_almacen),
      consumido: mov.consumido,
      devuelto: mov.devuelto,
    });
    return {
      id: i.id,
      productId: i.product_id,
      sku: i.sku,
      producto: i.producto,
      cantidadReceta: String(i.cantidad_receta),
      unidadReceta: i.unidad_receta,
      mermaPct: String(i.merma_pct),
      cantidadAlmacen: String(i.cantidad_almacen),
      unidadAlmacen: i.unidad_almacen,
      factorUsado: String(i.factor_usado),
      factorOrigen: i.factor_origen,
      esOpcional: i.es_opcional,
      /** Lo que sigue apartado para esta orden. */
      apartado: apartado.get(i.product_id) ?? '0',
      ...av,
    };
  });

  return {
    id: x.id,
    folio: x.folio,
    estado: x.estado as EstadoOrden,
    queSignifica: QUE_SIGNIFICA[x.estado as EstadoOrden],
    cantidad: String(x.cantidad),
    unidad: x.unidad,
    productId: x.product_id,
    sku: x.sku,
    producto: x.producto,
    recetaId: x.receta_id,
    versionId: x.version_id,
    receta: x.receta,
    version: x.version,
    almacenInsumosId: x.almacen_insumos_id,
    almacenInsumos: x.almacen_insumos,
    almacenTerminadoId: x.almacen_terminado_id,
    almacenTerminado: x.almacen_terminado,
    centroCostoId: x.centro_costo_id,
    centro: x.centro,
    notas: x.notas,
    creada: x.creada_txt,
    fechaPlan: x.fecha_plan_txt,
    fechaInicio: x.fecha_inicio_txt,
    fechaFin: x.fecha_fin_txt,
    liberada: x.liberada_txt,
    liberadaPor: x.liberada_quien,
    autorizadaPor: x.autorizada_quien,
    motivoCancela: x.motivo_cancela,
    sePuedeEditar: sePuedeEditar(x.estado),
    admiteConsumo: admiteConsumo(x.estado),
    admiteDevolucion: admiteDevolucion(x.estado) && enPoder.length > 0,
    tieneReserva: tieneReserva(x.estado),
    /** A donde puede ir, para que la pantalla sepa que botones ensenar. */
    transiciones: (['AUTORIZADA', 'LIBERADA', 'EN_PROCESO', 'BORRADOR', 'CANCELADA'] as EstadoOrden[])
      .map((a) => revisarTransicion(x.estado, a))
      .filter((t) => t.legal)
      .map((t) => ({ a: t.a, efectos: t.efectos })),
    insumos,
    enPoder,
    /** Lo que esta orden lleva cargado en material: lo que saco menos lo que
     *  devolvio, en pesos. Es la misma suma de arriba, exacta y sin `number`. */
    costoMaterial: sumarMovimientos(cons.rows.map((c) => ({
      tipo: c.tipo, cantidad: c.costo_total ?? 0,
    }))).neto,
    reservas: res.rows.map((r) => ({
      id: r.id, productId: r.product_id, sku: r.sku, producto: r.producto,
      almacen: r.almacen,
      cantidad: String(r.cantidad), unidad: r.unidad_almacen, estado: r.estado,
    })),
    consumos: cons.rows.map((c) => ({
      id: c.id, sku: c.sku, producto: c.producto, almacen: c.almacen,
      cantidad: String(c.cantidad), unidad: c.unidad_almacen, tipo: c.tipo,
      costoUnitario: c.costo_unitario == null ? null : String(c.costo_unitario),
      costoTotal: c.costo_total == null ? null : String(c.costo_total),
      movementId: c.movement_id, claveEvento: c.clave_evento,
      nota: c.nota, cuando: c.cuando, quien: c.quien,
    })),
    eventos: evs.rows.map((e) => ({
      id: e.id, antes: e.estado_antes, despues: e.estado_despues,
      detalle: e.detalle, cuando: e.cuando, quien: e.quien,
    })),
  };
}

// ===========================================================================
// CREAR Y EDITAR
// ===========================================================================

export async function crearOrden(
  companyId: string,
  userId: string | undefined,
  d: {
    versionId: string; cantidad: string | number; unidad?: string;
    almacenInsumosId: string; almacenTerminadoId: string;
    centroCostoId?: string | null; fechaPlan?: string | null;
    folio?: string; notas?: string;
  },
) {
  if (!d.versionId) throw new ValidationError('Hay que decir qué receta se va a producir.');
  const cantidad = exigirCantidad(d.cantidad, 'la cantidad a producir');
  if (!d.almacenInsumosId) {
    throw new ValidationError('Falta decir de qué almacén sale la materia prima.');
  }
  if (!d.almacenTerminadoId) {
    throw new ValidationError('Falta decir a qué almacén entra el producto terminado.');
  }

  // La version tiene que ser de esta empresa y estar AUTORIZADA.
  const v = await query<any>(
    `SELECT v.id, v.estado, v.receta_id, r.product_id, r.unidad_base, r.nombre
       FROM receta_versiones v
       JOIN recetas r ON r.id = v.receta_id AND r.deleted_at IS NULL
      WHERE v.id = $1 AND v.company_id = $2 AND v.deleted_at IS NULL`,
    [d.versionId, companyId]);
  if (!v.rows[0]) throw new NotFoundError('Esa versión de receta no existe en esta empresa.');

  if (v.rows[0].estado !== 'AUTORIZADA') {
    throw new ValidationError(
      `La receta "${v.rows[0].nombre}" está en ${v.rows[0].estado}. Una orden solo `
      + 'se puede basar en una versión AUTORIZADA: producir contra un borrador es '
      + 'producir contra algo que nadie revisó.',
    );
  }

  // Los dos almacenes, de esta empresa.
  const w = await query<any>(
    `SELECT id, name, is_active FROM warehouses
      WHERE id = ANY($1::uuid[]) AND company_id = $2 AND deleted_at IS NULL`,
    [[d.almacenInsumosId, d.almacenTerminadoId], companyId]);
  const ids = new Set(w.rows.map((x: any) => x.id));
  if (!ids.has(d.almacenInsumosId)) {
    throw new NotFoundError('El almacén de insumos no existe en esta empresa.');
  }
  if (!ids.has(d.almacenTerminadoId)) {
    throw new NotFoundError('El almacén de terminado no existe en esta empresa.');
  }
  const inactivo = w.rows.find((x: any) => !x.is_active);
  if (inactivo) {
    throw new ValidationError(`El almacén "${inactivo.name}" está inactivo.`);
  }

  if (d.centroCostoId) await exigirCentro(companyId, d.centroCostoId);

  /* La orden puede pedirse en otra unidad de la misma magnitud -millares, si la
   * receta va por pieza-, pero no en kilos de algo que se cuenta: eso reventaba
   * mucho despues, al repasar, y sin decir de donde venia. */
  let unidad = v.rows[0].unidad_base as string;
  if (d.unidad && d.unidad !== unidad) {
    const [pide, base] = await Promise.all([leerUnidad(d.unidad), leerUnidad(unidad)]);
    if (!pide) throw new ValidationError(`No conozco la unidad "${d.unidad}".`);
    if (!base || pide.magnitud !== base.magnitud) {
      throw new ValidationError(
        `La receta "${v.rows[0].nombre}" produce en ${base?.nombre || unidad} y la orden `
        + `viene en ${pide.nombre}: no se puede comparar una cosa con la otra.`);
    }
    unidad = pide.codigo;
  }

  return transaction(async (c) => {
    let folio = (d.folio || '').trim();
    if (!folio) {
      /* El folio se calcula DENTRO de la transaccion y con el renglon de la
       * empresa bloqueado: si no, dos altas simultaneas sacarian el mismo
       * numero y la segunda reventaria contra el indice unico.
       *
       * FOR NO KEY UPDATE y no FOR UPDATE: el segundo choca con el FOR KEY
       * SHARE que toma cualquier INSERT que apunte a `companies`, o sea que dar
       * de alta una orden dejaba esperando a las ventas y a las facturas de la
       * misma empresa. Este sigue poniendo en fila a las ordenes entre si, que
       * es lo unico que hace falta. */
      await transactionQuery(c,
        `SELECT id FROM companies WHERE id = $1 FOR NO KEY UPDATE`, [companyId]);

      /* EL ULTIMO FOLIO DE ESTA SERIE, ORDENADO POR FOLIO.
       *
       * Por fecha de alta estaba mal: tomaba de base el ultimo folio creado,
       * fuera de la serie que fuera, y un "LINEA1-0001" capturado a mano hacia
       * que la siguiente automatica saliera "LINEA1-0002". Por prefijo tambien
       * estaba mal -ver PATRON_FOLIO-. Se filtra por el formato completo.
       *
       * Sale de idx_orden_folio_unico, que ya es (company_id, folio), leido de
       * atras para adelante. Importa porque corre con la empresa bloqueada. */
      const u = await transactionQuery<any>(c,
        `SELECT folio FROM ordenes_produccion
          WHERE company_id = $1 AND deleted_at IS NULL AND folio ~ $2
          ORDER BY folio DESC LIMIT 1`, [companyId, PATRON_FOLIO]);
      folio = folioSiguiente(u.rows[0]?.folio ?? null, PREFIJO_FOLIO);
    }

    try {
      const r = await transactionQuery<any>(c,
        `INSERT INTO ordenes_produccion
           (company_id, folio, receta_id, version_id, product_id, cantidad, unidad,
            almacen_insumos_id, almacen_terminado_id, centro_costo_id,
            fecha_plan, notas, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
        [companyId, folio, v.rows[0].receta_id, d.versionId, v.rows[0].product_id,
         cantidad, unidad, d.almacenInsumosId, d.almacenTerminadoId,
         d.centroCostoId || null, d.fechaPlan || null, d.notas || null, userId || null]);

      await transactionQuery(c,
        `INSERT INTO orden_eventos (company_id, orden_id, estado_despues, detalle, created_by)
         VALUES ($1,$2,'BORRADOR',$3,$4)`,
        [companyId, r.rows[0].id,
         `Alta de la orden: ${cantidad} ${unidad} de ${v.rows[0].nombre}`, userId || null]);

      return { id: r.rows[0].id, folio, creado: true };
    } catch (e: any) {
      if (e.code === '23505') {
        throw new ConflictError(`Ya hay una orden con el folio "${folio}".`);
      }
      throw e;
    }
  });
}

/** El centro de costo tiene que ser de esta empresa (garantia G10). */
async function exigirCentro(companyId: string, centroId: string) {
  const r = await query<any>(
    `SELECT id FROM centros_costo
      WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`, [centroId, companyId]);
  if (!r.rows[0]) throw new NotFoundError('Ese centro de costo no existe en esta empresa.');
}

/**
 * Cambia lo editable de una orden. Solo en BORRADOR o AUTORIZADA.
 *
 * SOLO SE TOCA LO QUE VIENE. Antes el centro de costo se escribia siempre, asi
 * que corregir las notas lo borraba sin decir nada.
 *
 * CAMBIAR LA CANTIDAD DE UNA AUTORIZADA LE QUITA LA AUTORIZACION. Lo que
 * alguien reviso fueron 100 piezas, no 100,000: si la autorizacion sobreviviera
 * al cambio, no querria decir nada.
 */
export async function editarOrden(
  companyId: string, userId: string | undefined, id: string,
  d: { cantidad?: string | number; fechaPlan?: string | null;
       centroCostoId?: string | null; notas?: string | null },
) {
  const cantidad = d.cantidad == null
    ? null : exigirCantidad(d.cantidad, 'la cantidad a producir');
  if (d.centroCostoId) await exigirCentro(companyId, d.centroCostoId);

  return transaction(async (c) => {
    /* Con la orden bloqueada: sin esto, alguien podia liberarla entre la
     * lectura y el UPDATE, y quedaba una orden liberada pidiendo una cantidad
     * distinta de la que aparto. */
    const o = await transactionQuery<any>(c,
      `SELECT estado, cantidad FROM ordenes_produccion
        WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE`,
      [id, companyId]);
    if (!o.rows[0]) throw new NotFoundError('Esa orden no existe en esta empresa.');

    const estado = o.rows[0].estado as EstadoOrden;
    if (!sePuedeEditar(estado)) {
      throw new ValidationError(
        `Una orden ${estado} ya no se edita. ${QUE_SIGNIFICA[estado]} Si hay que `
        + 'cambiarle algo, cancélala y levanta otra.',
      );
    }

    const cambiaCantidad = cantidad != null
      && aEntero(cantidad) !== aEntero(String(o.rows[0].cantidad));
    const pierdeAutorizacion = cambiaCantidad && estado === 'AUTORIZADA';

    const sets = ['updated_at = NOW()'];
    const params: any[] = [id, companyId];
    const pon = (columna: string, valor: any) => {
      params.push(valor);
      sets.push(`${columna} = $${params.length}`);
    };
    if (cantidad != null) pon('cantidad', cantidad);
    if (d.fechaPlan !== undefined) pon('fecha_plan', d.fechaPlan || null);
    if (d.centroCostoId !== undefined) pon('centro_costo_id', d.centroCostoId || null);
    if (d.notas !== undefined) pon('notas', d.notas || null);
    if (pierdeAutorizacion) {
      sets.push(`estado = 'BORRADOR'`, 'autorizada_por = NULL', 'autorizada_at = NULL');
    }

    await transactionQuery(c,
      `UPDATE ordenes_produccion SET ${sets.join(', ')}
        WHERE id = $1 AND company_id = $2`, params);

    if (cambiaCantidad) {
      await transactionQuery(c,
        `INSERT INTO orden_eventos
           (company_id, orden_id, estado_antes, estado_despues, detalle, created_by)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [companyId, id, estado, pierdeAutorizacion ? 'BORRADOR' : estado,
         `Cambió la cantidad: de ${Number(o.rows[0].cantidad)} a ${Number(cantidad)}`
         + (pierdeAutorizacion ? '. Pierde la autorización: era para otra cantidad' : ''),
         userId || null]);
    }

    return {
      id, actualizado: true,
      aviso: pierdeAutorizacion
        ? 'La orden regresó a borrador: estaba autorizada para otra cantidad y hay '
          + 'que volver a autorizarla.'
        : undefined,
    };
  });
}

// ===========================================================================
// LIBERAR — el momento critico
// ===========================================================================

export interface ProblemaLiberacion {
  productId: string;
  sku: string;
  producto: string;
  que: string;
  /** Que hay que capturar para arreglarlo. */
  comoSeArregla: string;
  /** Se arregla en Unidades y equivalencias, con ESTE producto. La pantalla pone
   *  ahi un enlace en vez de mandar a buscarlo. */
  esDeUnidades: boolean;
}

/**
 * Lo que impediria liberar la orden, sin liberarla.
 *
 * Existe aparte para que la pantalla lo pueda ensenar ANTES de que alguien
 * aprete el boton. Decirle a un encargado «no se pudo» cuando ya decidio
 * producir es la peor forma de dar esta informacion.
 */
export async function revisarLiberacion(companyId: string, id: string) {
  const o = await query<any>(
    `SELECT id, estado, version_id, cantidad, unidad, almacen_insumos_id
       FROM ordenes_produccion
      WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`, [id, companyId]);
  if (!o.rows[0]) throw new NotFoundError('Esa orden no existe en esta empresa.');
  const orden = o.rows[0];

  const t = revisarTransicion(orden.estado, 'LIBERADA');

  const sim = await simular(companyId, orden.version_id, String(orden.cantidad), orden.unidad);

  const problemas: ProblemaLiberacion[] = [];
  const faltantes: any[] = [];
  const sinCosto: any[] = [];
  const avisos: string[] = [...sim.avisos];

  const insumos = sim.insumos.map((i) => {
    /* GARANTIA G1 Y CRITERIO #4: sin la conversion, NO SE LIBERA.
     *
     * Aqui es donde de verdad muerde. El simulador avisa y sigue -es una
     * simulacion, no pasa nada-, pero una orden liberada aparta material de un
     * almacen real: si el motor no sabe cuantos kilos son 14,285 piezas, no
     * puede apartar nada y adivinarlo seria mover existencias a ojo.
     *
     * QUE NO TENGA COSTO NO LO IMPIDE. Se sabe cuanto sacar; lo que no se sabe
     * es a cuanto entra al lote. Un material nuevo que llega el lunes no tiene
     * costo el viernes, y frenarlo pidiendo «captura la equivalencia» mandaba
     * a arreglar algo que no estaba roto. Se avisa aparte.
     *
     * Se escribe al reves -todo problema impide, menos ese- para que uno nuevo
     * que se agregue al costeo frene hasta que alguien decida que no. */
    const muyPoco = !i.problema && Number(i.cantidadInventario) <= 0;
    const impide = (!!i.problema && i.tipoProblema !== 'SIN_COSTO') || muyPoco;
    return { ...i, impide, muyPoco };
  });

  /* LO QUE LA ORDEN VA A PAGAR ES EL COSTO DEL ALMACEN DEL QUE SALE, no la
   * referencia del simulador. Existencia que entro con un ajuste sin costo esta
   * en cero: se consume gratis y el lote sale barato sin que nada lo diga. */
  const enCero = await query<any>(
    `SELECT ws.product_id
       FROM warehouse_stock ws
       JOIN warehouses w ON w.id = ws.warehouse_id
      WHERE w.company_id = $1 AND ws.warehouse_id = $2
        AND ws.product_id = ANY($3::uuid[])
        AND ws.quantity > 0 AND ws.avg_cost = 0`,
    [companyId, orden.almacen_insumos_id, insumos.map((i) => i.productId)]);
  const gratis = new Set(enCero.rows.map((x) => x.product_id));

  for (const i of insumos) {
    if (i.impide) {
      const que = i.muyPoco
        ? `Para esta cantidad sale menos de una millonésima de ${i.unidadInventario}, `
          + 'y el almacén no la puede registrar.'
        : i.problema!;
      if (i.esOpcional) {
        avisos.push(`El insumo opcional ${i.sku} no entra a la orden: ${que}`);
        continue;
      }
      problemas.push({
        productId: i.productId,
        sku: i.sku,
        producto: i.nombre,
        que,
        comoSeArregla: i.muyPoco
          ? 'Sube la cantidad de la orden, o lleva ese material en una unidad más chica.'
          : i.comoSeArregla || '',
        esDeUnidades: i.tipoProblema === 'UNIDAD' || i.tipoProblema === 'CONVERSION',
      });
      continue;
    }

    if (i.tipoProblema === 'SIN_COSTO' || gratis.has(i.productId)) {
      sinCosto.push({
        productId: i.productId, sku: i.sku, producto: i.nombre,
        que: gratis.has(i.productId)
          ? 'Hay existencia en este almacén, pero a costo cero: entraría gratis al lote. Si '
            + 'no fue un regalo, corrígelo en Almacén → Existencias con un ajuste: sale lo '
            + 'que hay y vuelve a entrar con su costo.'
          : i.problema,
      });
    }
    if (i.esOpcional) continue;

    const disp = await disponibleDe(
      companyId, orden.almacen_insumos_id, i.productId, i.cantidadInventario);
    if (disp.aviso) {
      faltantes.push({
        productId: i.productId, sku: i.sku, producto: i.nombre,
        pide: i.cantidadInventario, unidad: i.unidadInventario,
        ...disp,
      });
    }
  }

  return {
    estado: orden.estado as EstadoOrden,
    sePuedeLiberar: t.legal && problemas.length === 0,
    transicion: t,
    /* Lo que IMPIDE liberar: no se sabe cuanto material sacar. */
    problemas,
    /* Lo que no impide pero hay que saber: material que no alcanza. Se puede
     * liberar igual -el material llega manana- pero se avisa. */
    faltantes,
    /* Tampoco impide: material que entraria al lote sin costo. */
    sinCosto,
    insumos: insumos.map((i) => ({
      productId: i.productId, sku: i.sku, producto: i.nombre,
      cantidadReceta: i.cantidadASurtir, unidadReceta: i.unidad,
      mermaPct: i.mermaPct,
      cantidadAlmacen: i.cantidadInventario, unidadAlmacen: i.unidadInventario,
      factorConversion: i.factorConversion, conversion: i.conversion,
      esOpcional: i.esOpcional, impide: i.impide,
    })),
    avisos,
    /** Con que datos de la orden se hizo este repaso. */
    basadoEn: {
      cantidad: String(orden.cantidad), unidad: orden.unidad,
      versionId: orden.version_id, almacenId: orden.almacen_insumos_id,
    },
  };
}

/**
 * Libera la orden: congela la receta y aparta el material.
 *
 * Es el momento en que la orden deja de ser un plan. Dos cosas pasan aqui y
 * las dos importan:
 *
 *  · LA RECETA SE CONGELA. `orden_insumos` guarda la explosion tal como esta
 *    hoy. Si manana alguien autoriza otra version, esta orden no cambia. Sin
 *    esto, el costo de un lote dependeria de cuando se mire.
 *
 *  · SE APARTA EL MATERIAL. No se descuenta: se compromete. Lo fisico sigue
 *    ahi; lo que baja es lo disponible para las demas ordenes.
 */
export async function liberarOrden(
  companyId: string, userId: string | undefined, id: string,
  opciones: { aunqueFalteMaterial?: boolean } = {},
) {
  const previo = await revisarLiberacion(companyId, id);

  exigirTransicion(previo.estado, 'LIBERADA');

  if (previo.problemas.length > 0) {
    const p = previo.problemas[0];
    throw new ValidationError(
      `No se puede liberar: ${p.que} (${p.sku} — ${p.producto}). ${p.comoSeArregla}`
      + (previo.problemas.length > 1
        ? ` Y hay ${previo.problemas.length - 1} insumo(s) más en la misma situación.`
        : ''),
    );
  }

  return transaction(async (c) => {
    /* Se vuelve a leer la orden DENTRO de la transaccion. Entre el repaso de
     * arriba y este punto pudo pasar cualquier cosa, incluida otra liberacion
     * de la misma orden. */
    const o = await transactionQuery<any>(c,
      `SELECT estado, cantidad, unidad, version_id, almacen_insumos_id
         FROM ordenes_produccion
        WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE`,
      [id, companyId]);
    if (!o.rows[0]) throw new NotFoundError('Esa orden no existe en esta empresa.');
    exigirTransicion(o.rows[0].estado, 'LIBERADA');

    const hoy = o.rows[0];
    const almacen = hoy.almacen_insumos_id;
    if (String(hoy.cantidad) !== previo.basadoEn.cantidad
        || hoy.unidad !== previo.basadoEn.unidad
        || hoy.version_id !== previo.basadoEn.versionId
        || almacen !== previo.basadoEn.almacenId) {
      throw new ConflictError(
        'Alguien cambió la orden mientras se revisaba. Repásala otra vez: lo que se '
        + 'iba a apartar ya no corresponde a lo que la orden pide.');
    }

    /* LO DISPONIBLE SE DECIDE AQUI, CON EL STOCK BLOQUEADO (garantia G7).
     *
     * El repaso sirve para avisar, no para decidir: corre sin bloquear nada.
     * Decidiendo alla, dos encargados que liberaban a la vez veian los dos los
     * mismos 500 kg y apartaban 400 cada uno.
     *
     * Siempre en el mismo orden: dos liberaciones que comparten insumos y los
     * bloquean al reves se quedarian esperando la una a la otra. */
    const porProducto = [...previo.insumos]
      .sort((a, b) => (a.productId < b.productId ? -1 : 1));

    const faltantes: Array<{ sku: string; producto: string; aviso: string }> = [];
    for (const i of porProducto) {
      if (i.esOpcional) continue;
      const d = await disponibleDeTx(c, companyId, almacen, i.productId, i.cantidadAlmacen);
      if (d.aviso) faltantes.push({ sku: i.sku, producto: i.producto, aviso: d.aviso });
    }

    if (faltantes.length > 0 && !opciones.aunqueFalteMaterial) {
      const f = faltantes[0];
      throw new ConflictError(
        `No alcanza el material: ${f.sku} — ${f.producto}. ${f.aviso} `
        + 'Si el material va a llegar antes de empezar, puedes liberar de todos modos: '
        + 'lo disponible quedará en negativo, a la vista, hasta que llegue.',
      );
    }

    let congelados = 0;
    for (const [n, i] of previo.insumos.entries()) {
      // Aqui solo puede ser un opcional: los demas ya frenaron arriba.
      if (i.impide) continue;

      await transactionQuery(c,
        `INSERT INTO orden_insumos
           (company_id, orden_id, product_id, cantidad_receta, unidad_receta, merma_pct,
            cantidad_almacen, unidad_almacen, factor_usado, factor_origen,
            es_opcional, orden)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [companyId, id, i.productId, i.cantidadReceta, i.unidadReceta, i.mermaPct,
         i.cantidadAlmacen, i.unidadAlmacen, i.factorConversion, i.conversion || null,
         i.esOpcional, n]);
      congelados += 1;

      /* Un opcional se congela -para poder sacarlo si se usa- pero no se aparta:
       * seria bloquear material por si acaso. */
      if (i.esOpcional) continue;

      /* `created_at` lleva la hora del reloj y no la del inicio de la
       * transaccion: es lo que decide quien aparto primero, y eso es quien tomo
       * antes el candado, no quien empezo antes. */
      await transactionQuery(c,
        `INSERT INTO orden_reservas
           (company_id, orden_id, product_id, warehouse_id, cantidad, unidad_almacen,
            created_by, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,clock_timestamp())`,
        [companyId, id, i.productId, almacen, i.cantidadAlmacen, i.unidadAlmacen,
         userId || null]);
    }

    await transactionQuery(c,
      `UPDATE ordenes_produccion
          SET estado = 'LIBERADA', liberada_por = $3, liberada_at = NOW(),
              updated_at = NOW()
        WHERE id = $1 AND company_id = $2`,
      [id, companyId, userId || null]);

    await transactionQuery(c,
      `INSERT INTO orden_eventos
         (company_id, orden_id, estado_antes, estado_despues, detalle, created_by)
       VALUES ($1,$2,$3,'LIBERADA',$4,$5)`,
      [companyId, id, previo.estado,
       `Receta congelada (${congelados} insumos) y material apartado`
       + (faltantes.length > 0
         ? `. Se liberó aunque falte material en ${faltantes.length} insumo(s)`
         : ''),
       userId || null]);

    return {
      id,
      liberada: true,
      insumosCongelados: congelados,
      faltantes: faltantes.length,
    };
  });
}

// ===========================================================================
// CONSUMIR Y DEVOLVER — donde el almacen se mueve de verdad
// ===========================================================================

export interface LineaConsumo {
  productId: string;
  cantidad: string | number;
  nota?: string;
}

/**
 * Lo que hay y de quien es, visto desde una orden.
 *
 * `anteriores` y `posteriores` se separan por cuando se aparto, no por el folio:
 * quien aparto antes tiene derecho antes (ver `topeDeConsumo`). Si la orden no
 * tiene nada apartado de este producto, todas las demas cuentan como ajenas y
 * da lo mismo de que lado caigan.
 */
const SQL_TOPE =
  `WITH act AS (
     SELECT res.id, res.orden_id, res.cantidad, res.created_at
       FROM orden_reservas res
      WHERE res.company_id = $1 AND res.warehouse_id = $2 AND res.product_id = $3
        AND res.estado = 'ACTIVA' AND res.deleted_at IS NULL),
   mia AS (SELECT * FROM act WHERE orden_id = $4)
   SELECT ${SQL_FISICO},
          COALESCE((SELECT SUM(cantidad) FROM mia), 0) AS propia,
          COALESCE((SELECT SUM(a.cantidad) FROM act a
                     WHERE a.orden_id <> $4
                       AND EXISTS (SELECT 1 FROM mia m
                                    WHERE (a.created_at, a.id) < (m.created_at, m.id))), 0)
            AS anteriores,
          COALESCE((SELECT SUM(a.cantidad) FROM act a
                     WHERE a.orden_id <> $4
                       AND NOT EXISTS (SELECT 1 FROM mia m
                                        WHERE (a.created_at, a.id) < (m.created_at, m.id))), 0)
            AS posteriores,
          (SELECT STRING_AGG(o.folio, ', ' ORDER BY o.folio)
             FROM act a JOIN ordenes_produccion o ON o.id = a.orden_id
            WHERE a.orden_id <> $4) AS folios,
          ${SQL_RESERVA_TIENDA}`;

/** Revienta si la orden no puede sacar esa cantidad (garantia G7). */
async function exigirQueAlcance(
  c: PoolClient, companyId: string, almacen: string, ordenId: string,
  prod: { id: string; sku: string; name: string }, cantidad: string,
) {
  const r = await transactionQuery<any>(c, SQL_TOPE,
    [companyId, almacen, prod.id, ordenId]);
  const x = r.rows[0];
  const t = topeDeConsumo({
    fisico: x.fisico, propia: x.propia,
    anteriores: x.anteriores, posteriores: x.posteriores,
    ecommerce: x.res_ec, pide: cantidad,
  });
  if (t.alcanza) return;
  throw new ConflictError(
    `${prod.sku} — ${prod.name}: ${t.motivo}`
    + (x.folios
      ? ` Lo tiene apartado: ${x.folios}. Si esa orden ya no lo va a usar, suelta su `
        + 'apartado y vuelve a intentar.'
      : ''));
}

/** A que costo regresa, y de paso revienta si la orden no tiene tanto. */
async function exigirQueLoTenga(
  c: PoolClient, companyId: string, ordenId: string,
  prod: { id: string; sku: string; name: string }, unidad: string,
  cantidad: string, promedioAlmacen: string,
): Promise<string> {
  const r = await transactionQuery<any>(c,
    `SELECT COALESCE(SUM(m.signo * m.cantidad), 0) AS neto,
            COALESCE(SUM(m.signo * m.cantidad * COALESCE(m.costo_unitario, 0)), 0) AS cargado
       FROM (SELECT CASE WHEN tipo = 'DEVOLUCION' THEN -1 ELSE 1 END AS signo,
                    cantidad, costo_unitario
               FROM orden_consumos
              WHERE orden_id = $1 AND product_id = $2 AND deleted_at IS NULL) m`,
    [ordenId, prod.id]);
  const { neto, cargado } = r.rows[0];

  if (aEntero(cantidad) > aEntero(String(neto))) {
    throw new ConflictError(
      Number(neto) > 0
        ? `${prod.sku} — ${prod.name}: se quieren devolver ${Number(cantidad)} ${unidad} y `
          + `esta orden solo tiene ${Number(neto)} en su poder. Devolver de más inventaria `
          + 'existencia que no hay.'
        : `${prod.sku} — ${prod.name}: esta orden no tiene nada de ese producto que `
          + 'devolver. Si sobró material de otro lado, entra con un ajuste de inventario.');
  }

  return costoDeDevolucion({
    metodo: await resolveCostingMethod(c, companyId),
    neto: String(neto), cargado: String(cargado), promedioAlmacen,
  });
}

/**
 * Saca material del almacen a cuenta de la orden, o lo regresa.
 *
 * TODO VA EN UNA SOLA TRANSACCION: la comprobacion de idempotencia, el
 * movimiento de inventario y el renglon de `orden_consumos`. Si el movimiento
 * se aplicara y el renglon fallara, habria stock movido que ninguna orden
 * reclama — un faltante sin causa, de los que se descubren contando a mano.
 *
 * REINTENTAR NO DUPLICA NI DA ERROR (garantia G6): si la clave ya existe,
 * devuelve lo que ya paso. En un taller la pantalla se reenvia y el operario
 * le da dos veces al boton porque la primera «no hizo nada»; un reintento que
 * contesta «ya estaba» es un reintento que no da miedo.
 */
async function moverMaterial(
  companyId: string,
  userId: string | undefined,
  userEmail: string | undefined,
  ordenId: string,
  lineas: LineaConsumo[],
  claveEvento: string,
  tipo: 'CONSUMO' | 'DEVOLUCION',
) {
  const clave = normalizarClaveEvento(claveEvento);
  const verbo = tipo === 'CONSUMO' ? 'consumir' : 'devolver';

  if (!Array.isArray(lineas) || lineas.length === 0) {
    throw new ValidationError(`No hay nada que ${verbo}: la lista viene vacía.`);
  }

  const pedidas = lineas.map((l, n) => {
    if (!l?.productId) {
      throw new ValidationError(`Al renglón ${n + 1} le falta decir qué producto es.`);
    }
    const cantidad = exigirCantidad(l.cantidad, `la cantidad del renglón ${n + 1}`);
    return {
      productId: l.productId, nota: l.nota || null,
      cantidad, mueve: aCantidadDeInventario(cantidad),
    };
  });

  const repetidos = pedidas.map((l) => l.productId)
    .filter((p, i, a) => a.indexOf(p) !== i);
  if (repetidos.length > 0) {
    throw new ValidationError(
      'El mismo producto viene dos veces en la misma captura. Súmalo en un solo '
      + 'renglón: dos renglones del mismo insumo acaban siendo dos movimientos '
      + 'que parecen un duplicado.',
    );
  }

  return transaction(async (c) => {
    const o = await transactionQuery<any>(c,
      `SELECT estado, almacen_insumos_id, folio FROM ordenes_produccion
        WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE`,
      [ordenId, companyId]);
    if (!o.rows[0]) throw new NotFoundError('Esa orden no existe en esta empresa.');

    const estado = o.rows[0].estado as EstadoOrden;
    const almacen = o.rows[0].almacen_insumos_id;

    /* IDEMPOTENCIA, ANTES QUE EL ESTADO. Si el consumo se aplico, la respuesta
     * se perdio y entre tanto alguien cancelo la orden, el reintento tiene que
     * contestar «si quedo», no «una orden CANCELADA no admite consumos».
     *
     * Dos peticiones a la vez no se cuelan: la orden esta bloqueada, asi que la
     * segunda espera aqui arriba y al llegar ya ve lo que escribio la primera.
     * El indice unico queda de respaldo. */
    const ya = await transactionQuery<any>(c,
      `SELECT oc.id, oc.product_id, oc.cantidad, oc.unidad_almacen, oc.tipo,
              oc.costo_unitario, oc.costo_total, oc.movement_id,
              p.sku, p.name AS producto
         FROM orden_consumos oc
         JOIN products p ON p.id = oc.product_id
        WHERE oc.orden_id = $1 AND oc.clave_evento = $2`,
      [ordenId, clave]);

    if (ya.rows.length > 0) {
      const antes = ya.rows.map((x) => ({
        productId: x.product_id, cantidad: String(x.cantidad), tipo: x.tipo }));
      if (!mismaCaptura(tipo, pedidas, antes)) {
        const queda = ya.rows
          .map((x) => `${x.tipo === 'DEVOLUCION' ? 'devolución' : 'consumo'} de `
                    + `${Number(x.cantidad)} ${x.unidad_almacen} de ${x.sku}`)
          .join(', ');
        throw new ConflictError(
          `Esa captura ya se había aplicado, pero con otros datos: ${queda}. Lo que mandas `
          + 'ahora es distinto y NO se aplicó. Recarga la orden y captura solo la '
          + 'diferencia.');
      }
      return {
        yaEstaba: true,
        clave,
        movimientos: ya.rows.map((x) => ({
          id: x.id, productId: x.product_id, sku: x.sku, producto: x.producto,
          cantidad: String(x.cantidad), unidad: x.unidad_almacen, tipo: x.tipo,
          costoUnitario: x.costo_unitario == null ? null : String(x.costo_unitario),
          costoTotal: x.costo_total == null ? null : String(x.costo_total),
          movementId: x.movement_id,
        })),
        aviso: 'Este movimiento ya se había aplicado con esta misma clave. No se '
             + 'duplicó nada: esto es lo que quedó registrado la primera vez.',
      };
    }

    const seAdmite = tipo === 'CONSUMO' ? admiteConsumo(estado) : admiteDevolucion(estado);
    if (!seAdmite) {
      const porque = estado === 'AUTORIZADA' || estado === 'BORRADOR'
        ? ' Libérala primero: liberar es lo que aparta el material y congela la receta.'
        : estado === 'LIBERADA' ? ' Todavía no ha sacado nada que devolver.' : '';
      throw new ValidationError(
        `Una orden ${estado} no admite ${tipo === 'CONSUMO' ? 'consumos' : 'devoluciones'}. `
        + `${QUE_SIGNIFICA[estado]}${porque}`);
    }

    /* Se mueve siempre en el mismo orden de producto, se haya capturado como se
     * haya capturado. Dos ordenes que comparten insumos y los tocan al reves se
     * quedarian esperando la una a la otra. */
    const enOrden = [...pedidas].sort((a, b) => (a.productId < b.productId ? -1 : 1));
    const hechos = new Map<string, any>();

    for (const l of enOrden) {
      const p = await transactionQuery<any>(c,
        `SELECT p.id, p.sku, p.name, p.unit_code,
                (SELECT oi.unidad_almacen FROM orden_insumos oi
                  WHERE oi.orden_id = $3 AND oi.product_id = p.id) AS unidad_congelada
           FROM products p
          WHERE p.id = $1 AND p.company_id = $2 AND p.deleted_at IS NULL`,
        [l.productId, companyId, ordenId]);
      if (!p.rows[0]) {
        throw new NotFoundError(`El producto ${l.productId} no existe en esta empresa.`);
      }
      const prod = p.rows[0];

      /* La unidad se toma de lo que la orden CONGELO, no de la del producto
       * hoy. Si alguien cambio la unidad del producto despues de liberar, la
       * orden sigue hablando en la unidad con que se aparto el material. */
      const unidad = prod.unidad_congelada || prod.unit_code;

      const { promedio } = await bloquearStock(c, almacen, l.productId);

      let regresaA: string | undefined;
      if (tipo === 'CONSUMO') {
        await exigirQueAlcance(c, companyId, almacen, ordenId, prod, l.cantidad);
      } else {
        regresaA = await exigirQueLoTenga(
          c, companyId, ordenId, prod, unidad, l.cantidad, promedio);
      }

      const mov = await applyMovementTx(c, {
        companyId,
        productId: l.productId,
        movementType: tipo === 'DEVOLUCION' ? 'PRODUCTION_RETURN' : 'PRODUCTION_OUT',
        quantity: l.mueve,
        ...(tipo === 'DEVOLUCION'
          ? { warehouseToId: almacen, unitCost: Number(regresaA) }
          : { warehouseFromId: almacen }),
        referenceType: 'orden_produccion',
        referenceId: ordenId,
        reason: `Orden ${o.rows[0].folio}${l.nota ? ` — ${l.nota}` : ''}`,
        userId,
        userEmail,
      });

      /* El importe sale del costo que quedo EN EL MOVIMIENTO, no de otro
       * calculo: asi el kardex y la orden dicen la misma cifra. */
      const imp = mov.appliedUnitCost == null
        ? null : importeDe(l.cantidad, mov.appliedUnitCost);

      const ins = await transactionQuery<any>(c,
        `INSERT INTO orden_consumos
           (company_id, orden_id, product_id, warehouse_id, cantidad, unidad_almacen,
            tipo, costo_unitario, costo_total, movement_id, clave_evento, nota, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
        [companyId, ordenId, l.productId, almacen, l.cantidad, unidad,
         tipo, imp?.unitario ?? null, imp?.total ?? null,
         mov.movementId, clave, l.nota, userId || null]);

      hechos.set(l.productId, {
        id: ins.rows[0].id,
        productId: l.productId,
        sku: prod.sku,
        producto: prod.name,
        cantidad: l.cantidad,
        unidad,
        tipo,
        costoUnitario: imp?.unitario ?? null,
        costoTotal: imp?.total ?? null,
        movementId: mov.movementId,
        existenciaQueda: String(mov.newQuantity),
        metodoCosteo: mov.costingMethod,
      });
    }

    /* LO APARTADO ES SIEMPRE LO QUE FALTA POR SACAR.
     *
     * El apartado se quedaba completo hasta que se consumia todo, y mientras
     * tanto el material se descontaba dos veces: sacar 60 de 100 bajaba la
     * existencia en 60 y seguia apartando 100, asi que a las demas ordenes les
     * faltaban 60 kg que si estaban.
     *
     * Vale para los dos sentidos: al devolver, la orden vuelve a tener derecho
     * a ese material. Si de verdad sobro, se suelta a mano.
     *
     * Solo mientras la orden siga viva. Una CANCELADA solto lo suyo, y devolver
     * lo que tenia en el piso no puede volver a apartarselo. */
    if (tieneReserva(estado)) {
      await transactionQuery(c,
        `UPDATE orden_reservas res
            SET cantidad   = CASE WHEN f.pendiente > 0 THEN f.pendiente ELSE f.requerido END,
                estado     = CASE WHEN f.pendiente > 0 THEN 'ACTIVA' ELSE 'CONSUMIDA' END,
                cerrada_at = CASE WHEN f.pendiente > 0 THEN NULL ELSE NOW() END
           FROM (SELECT oi.product_id, oi.cantidad_almacen AS requerido,
                        oi.cantidad_almacen - COALESCE((
                          SELECT SUM(CASE WHEN oc.tipo = 'DEVOLUCION'
                                          THEN -oc.cantidad ELSE oc.cantidad END)
                            FROM orden_consumos oc
                           WHERE oc.orden_id = oi.orden_id AND oc.product_id = oi.product_id
                             AND oc.deleted_at IS NULL), 0) AS pendiente
                   FROM orden_insumos oi
                  WHERE oi.orden_id = $1 AND oi.product_id = ANY($2::uuid[])) f
          WHERE res.orden_id = $1 AND res.product_id = f.product_id
            AND res.estado IN ('ACTIVA', 'CONSUMIDA') AND res.deleted_at IS NULL`,
        [ordenId, pedidas.map((l) => l.productId)]);
    }

    // Primer consumo: la orden pasa a EN_PROCESO.
    if (estado === 'LIBERADA' && tipo === 'CONSUMO') {
      await transactionQuery(c,
        `UPDATE ordenes_produccion
            SET estado = 'EN_PROCESO',
                fecha_inicio = COALESCE(fecha_inicio, ${HOY_MX}),
                updated_at = NOW()
          WHERE id = $1 AND company_id = $2`,
        [ordenId, companyId]);
      await transactionQuery(c,
        `INSERT INTO orden_eventos
           (company_id, orden_id, estado_antes, estado_despues, detalle, created_by)
         VALUES ($1,$2,'LIBERADA','EN_PROCESO',$3,$4)`,
        [companyId, ordenId, 'Primer consumo: el almacén bajó', userId || null]);
    }

    return {
      yaEstaba: false,
      clave,
      movimientos: pedidas.map((l) => hechos.get(l.productId)),
    };
  });
}

/** Saca material del almacen a cuenta de la orden. */
export async function consumir(
  companyId: string, userId: string | undefined, userEmail: string | undefined,
  ordenId: string, lineas: LineaConsumo[], claveEvento: string,
) {
  return moverMaterial(companyId, userId, userEmail, ordenId, lineas, claveEvento, 'CONSUMO');
}

/** Devuelve material al almacen. Es un consumo al reves. */
export async function devolver(
  companyId: string, userId: string | undefined, userEmail: string | undefined,
  ordenId: string, lineas: LineaConsumo[], claveEvento: string,
) {
  return moverMaterial(companyId, userId, userEmail, ordenId, lineas, claveEvento, 'DEVOLUCION');
}

// ===========================================================================
// CAMBIOS DE ESTADO
// ===========================================================================

export async function autorizarOrden(
  companyId: string, userId: string | undefined, id: string,
) {
  return cambiarEstado(companyId, userId, id, 'AUTORIZADA');
}

export async function regresarABorrador(
  companyId: string, userId: string | undefined, id: string,
) {
  return cambiarEstado(companyId, userId, id, 'BORRADOR');
}

/**
 * Cancela la orden y suelta el material apartado.
 *
 * El motivo es obligatorio porque una orden cancelada sin razon es una pregunta
 * sin respuesta dentro de seis meses, cuando alguien revise por que ese lote no
 * se hizo.
 */
export async function cancelarOrden(
  companyId: string, userId: string | undefined, id: string, motivo: string,
) {
  const m = (motivo || '').trim();
  if (!m) {
    throw new ValidationError(
      'Hace falta decir por qué se cancela. Dentro de seis meses, una orden '
      + 'cancelada sin motivo es una pregunta sin respuesta.',
    );
  }

  return transaction(async (c) => {
    const o = await transactionQuery<any>(c,
      `SELECT estado FROM ordenes_produccion
        WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE`,
      [id, companyId]);
    if (!o.rows[0]) throw new NotFoundError('Esa orden no existe en esta empresa.');

    const antes = o.rows[0].estado as EstadoOrden;
    const t = exigirTransicion(antes, 'CANCELADA');

    // Soltar lo apartado. Las reservas ya consumidas no se tocan.
    const sueltas = await transactionQuery<any>(c,
      `UPDATE orden_reservas
          SET estado = 'SOLTADA', cerrada_at = NOW()
        WHERE orden_id = $1 AND estado = 'ACTIVA' AND deleted_at IS NULL
        RETURNING id`,
      [id]);

    await transactionQuery(c,
      `UPDATE ordenes_produccion
          SET estado = 'CANCELADA', cancelada_por = $3, cancelada_at = NOW(),
              motivo_cancela = $4, updated_at = NOW()
        WHERE id = $1 AND company_id = $2`,
      [id, companyId, userId || null, m]);

    await transactionQuery(c,
      `INSERT INTO orden_eventos
         (company_id, orden_id, estado_antes, estado_despues, detalle, created_by)
       VALUES ($1,$2,$3,'CANCELADA',$4,$5)`,
      [companyId, id, antes, m, userId || null]);

    const enElPiso = await transactionQuery<any>(c,
      `SELECT product_id FROM orden_consumos
        WHERE orden_id = $1 AND deleted_at IS NULL
        GROUP BY product_id
       HAVING SUM(CASE WHEN tipo = 'DEVOLUCION' THEN -cantidad ELSE cantidad END) > 0`,
      [id]);

    return {
      id, cancelada: true,
      reservasSoltadas: sueltas.rows.length,
      efectos: t.efectos,
      /* Lo consumido NO se devuelve solo. Si ya salio material, alguien tiene
       * que decidir si vuelve al almacen o se quedo en el piso. */
      aviso: enElPiso.rows.length > 0
        ? 'Esta orden ya había sacado material y NO se devolvió solo al almacén. Si parte '
          + 'se puede reusar, captura la devolución en la misma orden: aunque esté '
          + 'cancelada, la acepta.'
        : undefined,
    };
  });
}

async function cambiarEstado(
  companyId: string, userId: string | undefined, id: string, a: EstadoOrden,
) {
  return transaction(async (c) => {
    const o = await transactionQuery<any>(c,
      `SELECT estado FROM ordenes_produccion
        WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE`,
      [id, companyId]);
    if (!o.rows[0]) throw new NotFoundError('Esa orden no existe en esta empresa.');

    const antes = o.rows[0].estado as EstadoOrden;
    const t = exigirTransicion(antes, a);

    /* Cada rama escribe su propio SQL con sus propios parametros.
     *
     * El primer intento armaba el SET con una plantilla y pasaba siempre
     * cuatro parametros: con BORRADOR el SQL no usaba $3 y Postgres rechaza
     * una consulta con un parametro de mas. Jest no lo habria visto -el mock
     * se traga cualquier cosa- y habria reventado en la pantalla. Explicito
     * es mas largo y no se rompe. */
    if (a === 'AUTORIZADA') {
      await transactionQuery(c,
        `UPDATE ordenes_produccion
            SET estado = 'AUTORIZADA', autorizada_por = $3, autorizada_at = NOW(),
                updated_at = NOW()
          WHERE id = $1 AND company_id = $2`,
        [id, companyId, userId || null]);
    } else if (a === 'BORRADOR') {
      await transactionQuery(c,
        `UPDATE ordenes_produccion
            SET estado = 'BORRADOR', autorizada_por = NULL, autorizada_at = NULL,
                updated_at = NOW()
          WHERE id = $1 AND company_id = $2`,
        [id, companyId]);
    } else {
      await transactionQuery(c,
        `UPDATE ordenes_produccion
            SET estado = $3, updated_at = NOW()
          WHERE id = $1 AND company_id = $2`,
        [id, companyId, a]);
    }

    await transactionQuery(c,
      `INSERT INTO orden_eventos
         (company_id, orden_id, estado_antes, estado_despues, detalle, created_by)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [companyId, id, antes, a, t.efectos.join(' ') || null, userId || null]);

    return { id, estado: a, efectos: t.efectos };
  });
}

/**
 * Suelta a mano una reserva, sin cancelar la orden.
 *
 * Primero se bloquea la ORDEN y luego la reserva, igual que al consumir. Al
 * reves, soltar y consumir a la vez se quedarian esperando el uno al otro.
 */
export async function soltarReserva(
  companyId: string, userId: string | undefined, reservaId: string,
) {
  return transaction(async (c) => {
    const o = await transactionQuery<any>(c,
      `SELECT o.id, o.estado FROM ordenes_produccion o
        WHERE o.company_id = $2
          AND o.id = (SELECT res.orden_id FROM orden_reservas res
                       WHERE res.id = $1 AND res.company_id = $2)
          FOR UPDATE`,
      [reservaId, companyId]);

    const r = o.rows[0] ? await transactionQuery<any>(c,
      `UPDATE orden_reservas res
          SET estado = 'SOLTADA', cerrada_at = NOW()
         FROM products p
        WHERE res.id = $1 AND res.company_id = $2 AND res.estado = 'ACTIVA'
          AND res.deleted_at IS NULL AND p.id = res.product_id
        RETURNING res.cantidad, res.unidad_almacen, p.sku`,
      [reservaId, companyId]) : { rows: [] as any[] };

    if (!r.rows[0]) {
      throw new NotFoundError(
        'Esa reserva no existe, no es de esta empresa o ya no estaba activa.');
    }

    const { cantidad, unidad_almacen: unidad, sku } = r.rows[0];
    await transactionQuery(c,
      `INSERT INTO orden_eventos
         (company_id, orden_id, estado_antes, estado_despues, detalle, created_by)
       VALUES ($1,$2,$3,$3,$4,$5)`,
      [companyId, o.rows[0].id, o.rows[0].estado,
       `Se soltó a mano lo apartado: ${Number(cantidad)} ${unidad} de ${sku}`,
       userId || null]);

    return { soltada: true, cantidad: String(cantidad), unidad, sku };
  });
}
