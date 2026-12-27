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
import { applyMovementTx } from '../inventory/inventory.service';
import { simular } from './recetas.service';
import {
  EstadoOrden, exigirTransicion, revisarTransicion, calcularDisponible,
  normalizarClaveEvento, folioSiguiente, PREFIJO_FOLIO, avanceDeInsumo,
  aCantidadDeInventario, admiteConsumo, sePuedeEditar, tieneReserva,
  QUE_SIGNIFICA,
} from './ordenes';

// ===========================================================================
// LO DISPONIBLE
// ===========================================================================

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
  const r = await query<any>(
    `SELECT
       COALESCE((SELECT ws.quantity FROM warehouse_stock ws
                  WHERE ws.warehouse_id = $2 AND ws.product_id = $3), 0) AS fisico,
       COALESCE((SELECT SUM(res.cantidad) FROM orden_reservas res
                  WHERE res.company_id = $1 AND res.warehouse_id = $2
                    AND res.product_id = $3
                    AND res.estado = 'ACTIVA' AND res.deleted_at IS NULL), 0) AS res_prod,
       COALESCE((SELECT SUM(ec.cantidad) FROM ec_inventory_reservation ec
                  WHERE ec.company_id = $1 AND ec.product_id = $3
                    AND ec.estado = 'ACTIVA'
                    AND (ec.expira_at IS NULL OR ec.expira_at > NOW())), 0) AS res_ec`,
    [companyId, warehouseId, productId]);

  const x = r.rows[0];
  return calcularDisponible({
    fisico: String(x.fisico),
    reservadoProduccion: String(x.res_prod),
    reservadoEcommerce: String(x.res_ec),
    pedido,
  });
}

/** Igual, pero dentro de una transaccion ya abierta y con el stock bloqueado. */
async function disponibleDeTx(
  client: PoolClient, companyId: string, warehouseId: string,
  productId: string, pedido?: string,
) {
  /* FOR UPDATE sobre el renglon de stock: sin esto, dos liberaciones a la vez
   * leerian el mismo disponible y las dos creerian que les alcanza. El bloqueo
   * las pone en fila (garantia G7). applyMovementTx vuelve a tomarlo despues,
   * y FOR UPDATE es reentrante dentro de la misma transaccion. */
  await transactionQuery(client,
    `INSERT INTO warehouse_stock (warehouse_id, product_id)
     VALUES ($1, $2) ON CONFLICT (warehouse_id, product_id) DO NOTHING`,
    [warehouseId, productId]);
  await transactionQuery(client,
    `SELECT id FROM warehouse_stock
      WHERE warehouse_id = $1 AND product_id = $2 FOR UPDATE`,
    [warehouseId, productId]);

  const r = await transactionQuery<any>(client,
    `SELECT
       COALESCE((SELECT ws.quantity FROM warehouse_stock ws
                  WHERE ws.warehouse_id = $2 AND ws.product_id = $3), 0) AS fisico,
       COALESCE((SELECT SUM(res.cantidad) FROM orden_reservas res
                  WHERE res.company_id = $1 AND res.warehouse_id = $2
                    AND res.product_id = $3
                    AND res.estado = 'ACTIVA' AND res.deleted_at IS NULL), 0) AS res_prod,
       COALESCE((SELECT SUM(ec.cantidad) FROM ec_inventory_reservation ec
                  WHERE ec.company_id = $1 AND ec.product_id = $3
                    AND ec.estado = 'ACTIVA'
                    AND (ec.expira_at IS NULL OR ec.expira_at > NOW())), 0) AS res_ec`,
    [companyId, warehouseId, productId]);

  const x = r.rows[0];
  return calcularDisponible({
    fisico: String(x.fisico),
    reservadoProduccion: String(x.res_prod),
    reservadoEcommerce: String(x.res_ec),
    pedido,
  });
}

// ===========================================================================
// CONSULTAS
// ===========================================================================

export async function ordenesDe(
  companyId: string, filtros: { estado?: string; productId?: string; desde?: string } = {},
) {
  const cond: string[] = ['o.company_id = $1', 'o.deleted_at IS NULL'];
  const params: any[] = [companyId];

  if (filtros.estado) { params.push(filtros.estado); cond.push(`o.estado = $${params.length}`); }
  if (filtros.productId) { params.push(filtros.productId); cond.push(`o.product_id = $${params.length}`); }
  if (filtros.desde) { params.push(filtros.desde); cond.push(`o.created_at >= $${params.length}`); }

  const r = await query<any>(
    `SELECT o.id, o.folio, o.estado, o.cantidad, o.unidad,
            /* Las fechas se formatean EN POSTGRES. Un DATE que viaja como
             * objeto Date pasa por la zona horaria y un 01/03 puede acabar
             * enseñandose como 28/02. */
            TO_CHAR(o.fecha_plan, 'DD/MM/YYYY') AS fecha_plan_txt,
            TO_CHAR(o.fecha_inicio, 'DD/MM/YYYY') AS fecha_inicio_txt,
            TO_CHAR(o.fecha_fin, 'DD/MM/YYYY') AS fecha_fin_txt,
            TO_CHAR(o.created_at, 'DD/MM/YYYY') AS creada_txt,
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
            TO_CHAR(o.created_at, 'DD/MM/YYYY') AS creada_txt,
            TO_CHAR(o.liberada_at, 'DD/MM/YYYY') AS liberada_txt,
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
              TO_CHAR(oc.created_at, 'DD/MM/YYYY HH24:MI') AS cuando,
              u.first_name || ' ' || u.last_name AS quien
         FROM orden_consumos oc
         JOIN products p   ON p.id = oc.product_id
         JOIN warehouses w ON w.id = oc.warehouse_id
         LEFT JOIN users u ON u.id = oc.created_by
        WHERE oc.orden_id = $1 AND oc.deleted_at IS NULL
        ORDER BY oc.created_at`, [id]),
    query<any>(
      `SELECT ev.*, TO_CHAR(ev.created_at, 'DD/MM/YYYY HH24:MI') AS cuando,
              u.first_name || ' ' || u.last_name AS quien
         FROM orden_eventos ev
         LEFT JOIN users u ON u.id = ev.created_by
        WHERE ev.orden_id = $1 ORDER BY ev.created_at DESC`, [id]),
  ]);

  // Lo consumido y lo devuelto, por insumo.
  const porProducto = new Map<string, { cons: number; dev: number }>();
  for (const c of cons.rows) {
    const k = c.product_id;
    const v = porProducto.get(k) || { cons: 0, dev: 0 };
    if (c.tipo === 'DEVOLUCION') v.dev += Number(c.cantidad);
    else v.cons += Number(c.cantidad);
    porProducto.set(k, v);
  }

  const insumos = ins.rows.map((i) => {
    const mov = porProducto.get(i.product_id) || { cons: 0, dev: 0 };
    const { productId: _ignorado, ...av } = avanceDeInsumo({
      productId: i.product_id,
      requerido: String(i.cantidad_almacen),
      consumido: String(mov.cons),
      devuelto: String(mov.dev),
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
    tieneReserva: tieneReserva(x.estado),
    /** A donde puede ir, para que la pantalla sepa que botones ensenar. */
    transiciones: (['AUTORIZADA', 'LIBERADA', 'EN_PROCESO', 'BORRADOR', 'CANCELADA'] as EstadoOrden[])
      .map((a) => revisarTransicion(x.estado, a))
      .filter((t) => t.legal)
      .map((t) => ({ a: t.a, efectos: t.efectos })),
    insumos,
    reservas: res.rows.map((r) => ({
      id: r.id, sku: r.sku, producto: r.producto, almacen: r.almacen,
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
      antes: e.estado_antes, despues: e.estado_despues,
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
  if (!d.versionId) throw new ValidationError('Hay que decir que receta se va a producir.');
  if (!d.cantidad || Number(d.cantidad) <= 0) {
    throw new ValidationError('La cantidad a producir tiene que ser mayor que cero.');
  }
  if (!d.almacenInsumosId) {
    throw new ValidationError('Falta de que almacen sale la materia prima.');
  }
  if (!d.almacenTerminadoId) {
    throw new ValidationError('Falta a que almacen entra el producto terminado.');
  }

  // La version tiene que ser de esta empresa y estar AUTORIZADA.
  const v = await query<any>(
    `SELECT v.id, v.estado, v.receta_id, r.product_id, r.unidad_base, r.nombre
       FROM receta_versiones v
       JOIN recetas r ON r.id = v.receta_id
      WHERE v.id = $1 AND v.company_id = $2 AND v.deleted_at IS NULL`,
    [d.versionId, companyId]);
  if (!v.rows[0]) throw new NotFoundError('Esa version de receta no existe en esta empresa.');

  if (v.rows[0].estado !== 'AUTORIZADA') {
    throw new ValidationError(
      `La receta "${v.rows[0].nombre}" esta en ${v.rows[0].estado}. Una orden solo `
      + 'se puede basar en una version AUTORIZADA: producir contra un borrador es '
      + 'producir contra algo que nadie reviso.',
    );
  }

  // Los dos almacenes, de esta empresa.
  const w = await query<any>(
    `SELECT id, name, is_active FROM warehouses
      WHERE id = ANY($1::uuid[]) AND company_id = $2 AND deleted_at IS NULL`,
    [[d.almacenInsumosId, d.almacenTerminadoId], companyId]);
  const ids = new Set(w.rows.map((x: any) => x.id));
  if (!ids.has(d.almacenInsumosId)) {
    throw new NotFoundError('El almacen de insumos no existe en esta empresa.');
  }
  if (!ids.has(d.almacenTerminadoId)) {
    throw new NotFoundError('El almacen de terminado no existe en esta empresa.');
  }
  const inactivo = w.rows.find((x: any) => !x.is_active);
  if (inactivo) {
    throw new ValidationError(`El almacen "${inactivo.name}" esta inactivo.`);
  }

  const unidad = d.unidad || v.rows[0].unidad_base;

  return transaction(async (c) => {
    let folio = (d.folio || '').trim();
    if (!folio) {
      /* El folio se calcula DENTRO de la transaccion y con el renglon de la
       * empresa bloqueado: si no, dos altas simultaneas sacarian el mismo
       * numero y la segunda reventaria contra el indice unico. */
      await transactionQuery(c, `SELECT id FROM companies WHERE id = $1 FOR UPDATE`, [companyId]);
      /* SE BUSCA EL ULTIMO FOLIO DE ESTA SERIE, ORDENADO POR FOLIO.
       *
       * Antes esto decia `ORDER BY created_at DESC`, y estaba mal por dos
       * razones. La de fondo: tomaba de base el ultimo folio CREADO, fuera de
       * la serie que fuera. Si alguien capturaba a mano "LINEA1-0001" -que se
       * permite a proposito-, la siguiente orden automatica salia "LINEA1-0002"
       * en vez de "OP-000002", y la numeracion de la empresa se partia en dos.
       *
       * La de forma: `created_at` no tiene indice, asi que era un Seq Scan de
       * la tabla entera CON LA EMPRESA BLOQUEADA. Medido con 20,000 ordenes:
       * 6.26 ms de Seq Scan contra 0.11 ms de Index Only Scan Backward sobre
       * idx_orden_folio_unico, que ya existe y es (company_id, folio). Y el
       * Seq Scan crece con la tabla; el otro no. */
      const u = await transactionQuery<any>(c,
        `SELECT folio FROM ordenes_produccion
          WHERE company_id = $1 AND deleted_at IS NULL AND folio LIKE $2
          ORDER BY folio DESC LIMIT 1`, [companyId, `${PREFIJO_FOLIO}-%`]);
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
         String(d.cantidad), unidad, d.almacenInsumosId, d.almacenTerminadoId,
         d.centroCostoId || null, d.fechaPlan || null, d.notas || null, userId || null]);

      await transactionQuery(c,
        `INSERT INTO orden_eventos (company_id, orden_id, estado_despues, detalle, created_by)
         VALUES ($1,$2,'BORRADOR',$3,$4)`,
        [companyId, r.rows[0].id,
         `Alta de la orden: ${d.cantidad} ${unidad} de ${v.rows[0].nombre}`, userId || null]);

      return { id: r.rows[0].id, folio, creado: true };
    } catch (e: any) {
      if (e.code === '23505') {
        throw new ConflictError(`Ya hay una orden con el folio "${folio}".`);
      }
      throw e;
    }
  });
}

/** Cambia lo editable de una orden. Solo en BORRADOR o AUTORIZADA. */
export async function editarOrden(
  companyId: string, userId: string | undefined, id: string,
  d: { cantidad?: string | number; fechaPlan?: string | null;
       centroCostoId?: string | null; notas?: string },
) {
  const o = await query<any>(
    `SELECT estado FROM ordenes_produccion
      WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`, [id, companyId]);
  if (!o.rows[0]) throw new NotFoundError('Esa orden no existe en esta empresa.');

  const estado = o.rows[0].estado as EstadoOrden;
  if (!sePuedeEditar(estado)) {
    throw new ValidationError(
      `Una orden ${estado} ya no se edita. ${QUE_SIGNIFICA[estado]} Si hay que `
      + 'cambiarle algo, cancelala y levanta otra.',
    );
  }
  if (d.cantidad != null && Number(d.cantidad) <= 0) {
    throw new ValidationError('La cantidad tiene que ser mayor que cero.');
  }

  await query(
    `UPDATE ordenes_produccion
        SET cantidad = COALESCE($3, cantidad),
            fecha_plan = COALESCE($4, fecha_plan),
            centro_costo_id = $5,
            notas = COALESCE($6, notas),
            updated_at = NOW()
      WHERE id = $1 AND company_id = $2`,
    [id, companyId, d.cantidad != null ? String(d.cantidad) : null,
     d.fechaPlan || null, d.centroCostoId || null, d.notas ?? null]);

  return { id, actualizado: true };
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

  for (const i of sim.insumos) {
    if (i.esOpcional) continue;

    /* GARANTIA G1 Y CRITERIO #4: sin la conversion, NO SE LIBERA.
     *
     * Aqui es donde de verdad muerde. El simulador avisa y sigue -es una
     * simulacion, no pasa nada-, pero una orden liberada aparta material de un
     * almacen real: si el motor no sabe cuantos kilos son 14,285 piezas, no
     * puede apartar nada y adivinarlo seria mover existencias a ojo. */
    if (i.problema) {
      problemas.push({
        productId: i.productId,
        sku: i.sku,
        producto: i.nombre,
        que: i.problema,
        comoSeArregla: 'Captura la equivalencia del producto en Productos -> '
                     + 'Unidades y equivalencias, y vuelve a intentar.',
      });
      continue;
    }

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
    /* Lo que IMPIDE liberar: conversiones que faltan. */
    problemas,
    /* Lo que no impide pero hay que saber: material que no alcanza. Se puede
     * liberar igual -el material llega manana- pero se avisa. */
    faltantes,
    insumos: sim.insumos.map((i) => ({
      productId: i.productId, sku: i.sku, producto: i.nombre,
      cantidadReceta: i.cantidadASurtir, unidadReceta: i.unidad,
      cantidadAlmacen: i.cantidadInventario, unidadAlmacen: i.unidadInventario,
      conversion: i.conversion, esOpcional: i.esOpcional, problema: i.problema,
    })),
    avisos: sim.avisos,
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
        ? ` Y hay ${previo.problemas.length - 1} insumo(s) mas en la misma situacion.`
        : ''),
    );
  }

  if (previo.faltantes.length > 0 && !opciones.aunqueFalteMaterial) {
    const f = previo.faltantes[0];
    throw new ConflictError(
      `No alcanza el material: ${f.sku} — ${f.producto}. ${f.aviso} `
      + 'Si el material va a llegar antes de empezar, puedes liberar de todos modos; '
      + 'el apartado quedara en negativo y se vera.',
    );
  }

  return transaction(async (c) => {
    /* Se vuelve a leer el estado DENTRO de la transaccion. Entre el repaso de
     * arriba y este punto pudo pasar cualquier cosa, incluida otra liberacion
     * de la misma orden. */
    const o = await transactionQuery<any>(c,
      `SELECT estado, almacen_insumos_id FROM ordenes_produccion
        WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE`,
      [id, companyId]);
    if (!o.rows[0]) throw new NotFoundError('Esa orden no existe en esta empresa.');
    exigirTransicion(o.rows[0].estado, 'LIBERADA');

    const almacen = o.rows[0].almacen_insumos_id;

    for (const i of previo.insumos) {
      if (i.esOpcional) continue;

      await transactionQuery(c,
        `INSERT INTO orden_insumos
           (company_id, orden_id, product_id, cantidad_receta, unidad_receta,
            cantidad_almacen, unidad_almacen, factor_origen)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (orden_id, product_id) DO NOTHING`,
        [companyId, id, i.productId, i.cantidadReceta, i.unidadReceta,
         i.cantidadAlmacen, i.unidadAlmacen, i.conversion || null]);

      // Y se aparta. Una reserva activa por producto y almacen.
      await transactionQuery(c,
        `INSERT INTO orden_reservas
           (company_id, orden_id, product_id, warehouse_id, cantidad, unidad_almacen, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (orden_id, product_id, warehouse_id)
           WHERE estado = 'ACTIVA' AND deleted_at IS NULL
         DO UPDATE SET cantidad = EXCLUDED.cantidad`,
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
       `Receta congelada (${previo.insumos.filter((i) => !i.esOpcional).length} insumos) `
       + 'y material apartado'
       + (previo.faltantes.length > 0
         ? `. Se libero aunque falte material en ${previo.faltantes.length} insumo(s)`
         : ''),
       userId || null]);

    return {
      id,
      liberada: true,
      insumosCongelados: previo.insumos.filter((i) => !i.esOpcional).length,
      faltantes: previo.faltantes.length,
    };
  });
}

// ===========================================================================
// CONSUMIR — donde el almacen baja de verdad
// ===========================================================================

export interface LineaConsumo {
  productId: string;
  cantidad: string | number;
  nota?: string;
}

/**
 * Saca material del almacen a cuenta de la orden.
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
export async function consumir(
  companyId: string,
  userId: string | undefined,
  userEmail: string | undefined,
  ordenId: string,
  lineas: LineaConsumo[],
  claveEvento: string,
  tipo: 'CONSUMO' | 'DEVOLUCION' = 'CONSUMO',
) {
  const clave = normalizarClaveEvento(claveEvento);

  if (!Array.isArray(lineas) || lineas.length === 0) {
    throw new ValidationError('No hay nada que consumir: la lista viene vacia.');
  }

  const repetidos = lineas.map((l) => l.productId)
    .filter((p, i, a) => a.indexOf(p) !== i);
  if (repetidos.length > 0) {
    throw new ValidationError(
      'El mismo producto viene dos veces en la misma captura. Sumalo en un solo '
      + 'renglon: dos renglones del mismo insumo acaban siendo dos movimientos '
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
    if (!admiteConsumo(estado)) {
      throw new ValidationError(
        `Una orden ${estado} no admite consumos. ${QUE_SIGNIFICA[estado]}`
        + (estado === 'AUTORIZADA' || estado === 'BORRADOR'
          ? ' Libérala primero: liberar es lo que aparta el material y congela la receta.'
          : ''),
      );
    }

    const almacen = o.rows[0].almacen_insumos_id;

    /* IDEMPOTENCIA. Se mira ANTES de mover nada. El indice unico sobre
     * (orden_id, clave_evento) es lo que lo garantiza de verdad si dos
     * peticiones corren a la vez; esta consulta es para el caso normal, que es
     * el reintento secuencial. */
    const ya = await transactionQuery<any>(c,
      `SELECT oc.id, oc.product_id, oc.cantidad, oc.unidad_almacen, oc.tipo,
              oc.costo_unitario, oc.costo_total, oc.movement_id,
              p.sku, p.name AS producto
         FROM orden_consumos oc
         JOIN products p ON p.id = oc.product_id
        WHERE oc.orden_id = $1 AND oc.clave_evento = $2`,
      [ordenId, clave]);

    if (ya.rows.length > 0) {
      return {
        yaEstaba: true,
        clave,
        movimientos: ya.rows.map((x) => ({
          productId: x.product_id, sku: x.sku, producto: x.producto,
          cantidad: String(x.cantidad), unidad: x.unidad_almacen, tipo: x.tipo,
          costoUnitario: x.costo_unitario == null ? null : String(x.costo_unitario),
          costoTotal: x.costo_total == null ? null : String(x.costo_total),
          movementId: x.movement_id,
        })),
        aviso: 'Este consumo ya se habia aplicado con esta misma clave. No se '
             + 'duplico nada: esto es lo que quedo registrado la primera vez.',
      };
    }

    const movimientos: any[] = [];

    for (const l of lineas) {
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

      const cantidad = aCantidadDeInventario(String(l.cantidad));

      const mov = await applyMovementTx(c, {
        companyId,
        productId: l.productId,
        movementType: tipo === 'DEVOLUCION' ? 'PRODUCTION_RETURN' : 'PRODUCTION_OUT',
        quantity: cantidad,
        ...(tipo === 'DEVOLUCION'
          ? { warehouseToId: almacen }
          : { warehouseFromId: almacen }),
        referenceType: 'PRODUCCION',
        referenceId: ordenId,
        reason: `Orden ${o.rows[0].folio}${l.nota ? ` — ${l.nota}` : ''}`,
        userId,
        userEmail,
      });

      const costoUnit = mov.appliedUnitCost;
      const costoTotal = costoUnit == null ? null : (costoUnit * cantidad);

      const ins = await transactionQuery<any>(c,
        `INSERT INTO orden_consumos
           (company_id, orden_id, product_id, warehouse_id, cantidad, unidad_almacen,
            tipo, costo_unitario, costo_total, movement_id, clave_evento, nota, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
        [companyId, ordenId, l.productId, almacen, String(cantidad), unidad,
         tipo, costoUnit, costoTotal == null ? null : costoTotal.toFixed(2),
         mov.movementId, clave, l.nota || null, userId || null]);

      movimientos.push({
        id: ins.rows[0].id,
        productId: l.productId,
        sku: prod.sku,
        producto: prod.name,
        cantidad: String(cantidad),
        unidad,
        tipo,
        costoUnitario: costoUnit == null ? null : String(costoUnit),
        costoTotal: costoTotal == null ? null : costoTotal.toFixed(2),
        movementId: mov.movementId,
        existenciaQueda: String(mov.newQuantity),
        metodoCosteo: mov.costingMethod,
      });
    }

    /* La reserva se marca consumida cuando ya no queda pendiente. Se hace
     * despues de mover, no antes: si el movimiento falla, la reserva sigue
     * apartando el material, que es lo correcto. */
    if (tipo === 'CONSUMO') {
      await transactionQuery(c,
        `UPDATE orden_reservas res
            SET estado = 'CONSUMIDA', cerrada_at = NOW()
          WHERE res.orden_id = $1 AND res.estado = 'ACTIVA' AND res.deleted_at IS NULL
            AND res.product_id = ANY($2::uuid[])
            AND res.cantidad <= (
              SELECT COALESCE(SUM(CASE WHEN oc.tipo = 'DEVOLUCION'
                                       THEN -oc.cantidad ELSE oc.cantidad END), 0)
                FROM orden_consumos oc
               WHERE oc.orden_id = res.orden_id AND oc.product_id = res.product_id
                 AND oc.deleted_at IS NULL)`,
        [ordenId, lineas.map((l) => l.productId)]);
    }

    // Primer consumo: la orden pasa a EN_PROCESO.
    if (estado === 'LIBERADA' && tipo === 'CONSUMO') {
      await transactionQuery(c,
        `UPDATE ordenes_produccion
            SET estado = 'EN_PROCESO',
                fecha_inicio = COALESCE(fecha_inicio, CURRENT_DATE),
                updated_at = NOW()
          WHERE id = $1 AND company_id = $2`,
        [ordenId, companyId]);
      await transactionQuery(c,
        `INSERT INTO orden_eventos
           (company_id, orden_id, estado_antes, estado_despues, detalle, created_by)
         VALUES ($1,$2,'LIBERADA','EN_PROCESO',$3,$4)`,
        [companyId, ordenId, 'Primer consumo: el almacen bajo', userId || null]);
    }

    return { yaEstaba: false, clave, movimientos };
  });
}

/** Devuelve material al almacen. Es un consumo al reves. */
export async function devolver(
  companyId: string, userId: string | undefined, userEmail: string | undefined,
  ordenId: string, lineas: LineaConsumo[], claveEvento: string,
) {
  return consumir(companyId, userId, userEmail, ordenId, lineas, claveEvento, 'DEVOLUCION');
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
      'Hace falta decir por que se cancela. Dentro de seis meses, una orden '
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

    return {
      id, cancelada: true,
      reservasSoltadas: sueltas.rows.length,
      efectos: t.efectos,
      /* Lo consumido NO se devuelve solo. Si ya salio material, alguien tiene
       * que decidir si vuelve al almacen o se quedo en el piso. */
      aviso: antes === 'EN_PROCESO'
        ? 'Esta orden ya habia consumido material. Lo consumido NO se devolvio al '
          + 'almacen: si parte de ese material se puede reusar, captura la '
          + 'devolucion a mano.'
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

/** Suelta a mano una reserva, sin cancelar la orden. */
export async function soltarReserva(
  companyId: string, userId: string | undefined, reservaId: string,
) {
  const r = await query<any>(
    `UPDATE orden_reservas
        SET estado = 'SOLTADA', cerrada_at = NOW()
      WHERE id = $1 AND company_id = $2 AND estado = 'ACTIVA' AND deleted_at IS NULL
      RETURNING orden_id, product_id`,
    [reservaId, companyId]);
  if (!r.rows[0]) {
    throw new NotFoundError(
      'Esa reserva no existe, no es de esta empresa o ya no estaba activa.');
  }

  await query(
    `INSERT INTO orden_eventos
       (company_id, orden_id, estado_antes, estado_despues, detalle, created_by)
     SELECT $1, $2, estado, estado, 'Se solto a mano el material apartado de un insumo', $3
       FROM ordenes_produccion WHERE id = $2`,
    [companyId, r.rows[0].orden_id, userId || null]);

  return { soltada: true };
}
