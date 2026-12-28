/**
 * FASE 6 — entregar lo producido, terminar y cerrar una orden.
 *
 *   EN_PROCESO ──entregar parcial──► (sigue EN_PROCESO; entra al almacen al estandar)
 *   EN_PROCESO ──terminar──► TERMINADA   ya no saca material; se suelta lo apartado
 *   TERMINADA  ──reanudar──► EN_PROCESO
 *   TERMINADA  ──cerrar───► CERRADA      ultima entrega + costo real + foto del costo
 *
 * La cuenta vive en `cierre.ts` (pura, probada aparte). Aqui va lo que toca la
 * base: candados, idempotencia y los movimientos del kardex.
 *
 * TODO LO QUE ESCRIBE VA EN UNA TRANSACCION con la orden bloqueada. Consumir,
 * devolver, aplicar y anular un reparto bloquean la misma orden, asi que el
 * costo que se fija al cerrar no puede cambiar a media cuenta.
 *
 * REINTENTAR NO DUPLICA (G6): cada captura trae su clave. Si ya se aplico,
 * se contesta lo que quedo; cerrar dos veces devuelve la misma foto.
 */
import { PoolClient } from 'pg';
import { query, transaction, transactionQuery } from '../../config/database';
import { ValidationError, NotFoundError, ConflictError } from '../../middleware/errorHandler';
import { enMexico, HOY_MX } from '../../utils/fecha-mx';
import { applyMovementTx } from '../inventory/inventory.service';
import { exigirCantidad } from './captura';
import { simular } from './recetas.service';
import { convertirDeProducto } from './unidades.service';
import { ConversionImposible, _interno } from './unidades';
import { conversionDeOrden, conversionDeLote, manoObraEstandarDeLote } from './conversion.service';
import { calcularCierre, valorAlEstandar, valorDeSubproducto, ResultadoCierre } from './cierre';
import { contabilizarOrdenSinFallar } from './contabilidad.service';
import { revisionDeCierre } from './revision.service';
import {
  EstadoOrden, exigirTransicion, normalizarClaveEvento, aCantidadDeInventario, QUE_SIGNIFICA,
} from './ordenes';

const { aEntero, aTexto, div } = _interno;
const CERO = BigInt(0);
const aMx = (iso: string) => { const [a, m, d] = iso.split('-'); return `${d}/${m}/${a}`; };
const pesos2 = (n: bigint) => { const [e, d = ''] = aTexto(n, 2).split('.'); return `${e}.${d.padEnd(2, '0')}`; };

// ===========================================================================
// LECTURAS
// ===========================================================================

const SQL_ORDEN = `
  SELECT o.id, o.folio, o.estado, o.cantidad::text AS cantidad, o.unidad, o.version_id, o.product_id,
         o.almacen_terminado_id, o.centro_costo_id, o.costo_estandar_unitario::text AS costo_estandar_unitario,
         TO_CHAR(o.fecha_inicio, 'YYYY-MM-DD') AS fecha_inicio,
         TO_CHAR(o.fecha_fin, 'YYYY-MM-DD') AS fecha_fin,
         TO_CHAR(COALESCE(o.fecha_inicio, ${HOY_MX}), 'YYYY-MM-DD') AS fecha_ref,
         o.motivo_merma, v.merma_normal_pct::text AS merma_normal_pct,
         p.sku, p.name AS producto, p.unit_code
    FROM ordenes_produccion o
    JOIN receta_versiones v ON v.id = o.version_id
    JOIN products p ON p.id = o.product_id
   WHERE o.id = $1 AND o.company_id = $2 AND o.deleted_at IS NULL`;

/* Las cifras se leen COMO TEXTO: la conexion convierte NUMERIC a float
 * (config/database.ts) y «957.00» volveria «957»; peor, una suma de floats
 * deja de cuadrar al centavo. */
const SQL_FOTO = `
  SELECT ${['material', 'mano_obra', 'maquina', 'energia', 'costo_real', 'valor_subproductos', 'distribuible',
    'buenas', 'merma', 'tolerancia_pct', 'merma_normal_permitida', 'merma_anormal', 'costo_merma_anormal',
    'costo_buenas', 'costo_unitario', 'costo_estandar_unitario', 'valor_entregado_previo',
    'costo_ultima_entrega', 'variacion'].map((x) => `${x}::text AS ${x}`).join(', ')}, desglose
    FROM orden_costos WHERE orden_id = $1`;

async function leerOrden(companyId: string, id: string, c?: PoolClient) {
  const r = c
    ? await transactionQuery<any>(c, `${SQL_ORDEN} FOR UPDATE OF o`, [id, companyId])
    : await query<any>(SQL_ORDEN, [id, companyId]);
  if (!r.rows[0]) throw new NotFoundError('Esa orden no existe en esta empresa.');
  return r.rows[0];
}

/** Los subproductos y recuperables que la receta dice que salen. */
async function salidasSecundarias(companyId: string, versionId: string) {
  const r = await query<any>(
    `SELECT s.product_id, s.tipo, s.unidad, s.valor_unitario::text AS valor_unitario, s.cantidad::text AS cantidad,
            p.sku, p.name, p.unit_code
       FROM receta_salidas s JOIN products p ON p.id = s.product_id
      WHERE s.version_id = $1 AND s.company_id = $2 AND s.tipo <> 'PRINCIPAL'
      ORDER BY s.orden`, [versionId, companyId]);
  return r.rows.map((x) => ({
    productId: x.product_id, tipo: x.tipo as 'SUBPRODUCTO' | 'RECUPERABLE', unidad: x.unidad,
    valorUnitario: x.valor_unitario == null ? null : String(x.valor_unitario),
    cantidadReceta: String(x.cantidad), sku: x.sku, nombre: x.name, unidadAlmacen: x.unit_code,
  }));
}

async function entregasDe(ordenId: string, c?: PoolClient) {
  const sql = `SELECT e.id, e.product_id, e.tipo, e.cantidad::text AS cantidad, e.unidad,
                      e.cantidad_almacen::text AS cantidad_almacen, e.unidad_almacen,
                      e.costo_unitario::text AS costo_unitario, e.costo_total::text AS costo_total, e.es_cierre, e.clave_evento,
                      e.nota, e.created_at, TO_CHAR(${enMexico('e.created_at')}, 'DD/MM/YYYY HH24:MI') AS cuando, p.sku, p.name AS producto
                 FROM orden_entregas e JOIN products p ON p.id = e.product_id
                WHERE e.orden_id = $1
                ORDER BY e.created_at, e.tipo`;
  const r = c ? await transactionQuery<any>(c, sql, [ordenId]) : await query<any>(sql, [ordenId]);
  return r.rows;
}

function totalesDe(entregas: any[]) {
  let buenas = CERO; let merma = CERO; let valorPrevio = CERO;
  for (const e of entregas) {
    if (e.tipo === 'PRINCIPAL') {
      buenas += aEntero(String(e.cantidad));
      valorPrevio += aEntero(String(e.costo_total ?? 0));
    }
    if (e.tipo === 'MERMA') merma += aEntero(String(e.cantidad));
  }
  return { buenas, merma, valorPrevio };
}

// ===========================================================================
// EL COSTO ESTANDAR
// ===========================================================================

/**
 * Lo que la receta dice que cuesta cada unidad de esta orden:
 *
 *   (materiales + gente + maquina + energia - subproductos) / cantidad
 *
 * Materiales y subproductos del simulador; maquina y energia con los tiempos
 * de la receta; la gente, con la tarifa promedio de su centro. Se FIJA en la
 * primera entrega y ya no cambia: todas las parciales entran al mismo precio,
 * y el cierre corrige contra el real.
 */
export async function costoEstandarDeOrden(companyId: string, ordenId: string) {
  const o = await leerOrden(companyId, ordenId);
  const cantidad = String(o.cantidad);
  const sim = await simular(companyId, o.version_id, cantidad, o.unidad);
  const [maq, gente] = await Promise.all([
    conversionDeLote(companyId, o.version_id, sim.cantidadProducir, sim.unidadProducir),
    manoObraEstandarDeLote(companyId, o.version_id, cantidad, o.unidad, o.centro_costo_id, o.fecha_ref),
  ]);
  const total = aEntero(sim.costoMateriales) + aEntero(gente.importe) + aEntero(maq.importeMaquina)
    + aEntero(maq.importeEnergia) - aEntero(sim.valorRecuperado);
  const avisos = [...sim.avisos, ...gente.avisos, ...maq.avisos];
  if (!sim.completa) avisos.push('Hay insumos sin costo: el estándar sale bajo. El cierre lo corrige con lo real.');
  return {
    unitario: aTexto(div(total < CERO ? CERO : total, aEntero(cantidad)), 6),
    total: pesos2(total),
    desglose: {
      materiales: sim.costoMateriales, gente: gente.importe, horasGente: gente.horas,
      maquina: maq.importeMaquina, energia: maq.importeEnergia, subproductos: sim.valorRecuperado,
    },
    avisos,
  };
}

// ===========================================================================
// LO QUE VE LA PANTALLA
// ===========================================================================

export async function estadoDelCierre(companyId: string, ordenId: string) {
  const o = await leerOrden(companyId, ordenId);
  const [secundarias, entregas, pendientes, apartado, foto] = await Promise.all([
    salidasSecundarias(companyId, o.version_id),
    entregasDe(ordenId),
    query<any>(
      `SELECT DISTINCT rp.id, TO_CHAR(rp.desde, 'DD/MM/YYYY') AS desde, TO_CHAR(rp.hasta, 'DD/MM/YYYY') AS hasta
         FROM repartos_mano_obra rp JOIN reparto_lineas l ON l.reparto_id = rp.id
        WHERE rp.company_id = $1 AND rp.estado = 'PROPUESTO' AND l.orden_id = $2 AND l.horas > 0`,
      [companyId, ordenId]),
    query<any>(
      `SELECT COUNT(*)::int AS n FROM orden_reservas
        WHERE orden_id = $1 AND estado = 'ACTIVA' AND deleted_at IS NULL`, [ordenId]),
    query<any>(SQL_FOTO, [ordenId]),
  ]);
  const t = totalesDe(entregas);

  let estandar: any = null;
  let estandarError: string | null = null;
  if (o.costo_estandar_unitario != null) {
    estandar = { unitario: String(o.costo_estandar_unitario), fijo: true };
  } else if (['EN_PROCESO', 'TERMINADA'].includes(o.estado)) {
    try {
      estandar = { ...(await costoEstandarDeOrden(companyId, ordenId)), fijo: false };
    } catch (e: any) {
      estandarError = e?.motivo || e?.message || 'No se pudo calcular el costo estándar.';
    }
  }

  let real: any = null;
  try {
    const cv = await conversionDeOrden(companyId, ordenId);
    real = { total: cv.total, completo: cv.completo, avisos: cv.avisos };
  } catch (e: any) {
    real = { total: null, completo: false, avisos: [e?.message || 'No se pudo calcular el costo real.'] };
  }

  return {
    ordenId: o.id, folio: o.folio, estado: o.estado, queSignifica: QUE_SIGNIFICA[o.estado as EstadoOrden],
    producto: { id: o.product_id, sku: o.sku, nombre: o.producto, unidadAlmacen: o.unit_code },
    cantidadPlaneada: String(o.cantidad), unidad: o.unidad,
    toleranciaPct: o.merma_normal_pct == null ? null : String(o.merma_normal_pct),
    secundarias,
    entregas: entregas.map((e) => ({
      id: e.id, tipo: e.tipo, productId: e.product_id, sku: e.sku, producto: e.producto,
      cantidad: String(e.cantidad), unidad: e.unidad,
      cantidadAlmacen: e.cantidad_almacen == null ? null : String(e.cantidad_almacen),
      unidadAlmacen: e.unidad_almacen,
      costoUnitario: e.costo_unitario == null ? null : String(e.costo_unitario),
      costoTotal: e.costo_total == null ? null : String(e.costo_total),
      esCierre: e.es_cierre, cuando: e.cuando, nota: e.nota,
    })),
    buenasEntregadas: aTexto(t.buenas, 6),
    mermaReportada: aTexto(t.merma, 6),
    valorEntregado: pesos2(t.valorPrevio),
    estandar, estandarError,
    costoReal: real,
    repartosPendientes: pendientes.rows,
    apartadoActivo: apartado.rows[0].n > 0,
    costos: foto.rows[0] ? fotoLegible(foto.rows[0]) : null,
    puede: {
      entregar: o.estado === 'EN_PROCESO',
      terminar: o.estado === 'EN_PROCESO',
      reanudar: o.estado === 'TERMINADA',
      cerrar: o.estado === 'TERMINADA',
    },
  };
}

export function fotoLegible(f: any) {
  const s = (v: any) => (v == null ? null : String(v));
  return {
    material: s(f.material), manoObra: s(f.mano_obra), maquina: s(f.maquina), energia: s(f.energia),
    costoReal: s(f.costo_real), valorSubproductos: s(f.valor_subproductos), distribuible: s(f.distribuible),
    buenas: s(f.buenas), merma: s(f.merma), toleranciaPct: s(f.tolerancia_pct),
    mermaNormalPermitida: s(f.merma_normal_permitida), mermaAnormal: s(f.merma_anormal),
    costoMermaAnormal: s(f.costo_merma_anormal), costoBuenas: s(f.costo_buenas),
    costoUnitario: s(f.costo_unitario), costoEstandarUnitario: s(f.costo_estandar_unitario),
    valorEntregadoPrevio: s(f.valor_entregado_previo), costoUltimaEntrega: s(f.costo_ultima_entrega),
    variacion: s(f.variacion), avisos: f.desglose?.avisos || [],
  };
}

// ===========================================================================
// LO QUE SE CAPTURA
// ===========================================================================

export interface CapturaEntrega {
  buenas?: string | number;
  merma?: string | number;
  subproductos?: Array<{ productId: string; cantidad: string | number }>;
  nota?: string;
  claveEvento?: string;
}

function leerCaptura(d: CapturaEntrega, secundarias: Awaited<ReturnType<typeof salidasSecundarias>>) {
  const num = (v: unknown, que: string) =>
    (v === undefined || v === null || String(v).trim() === '' || Number(v) === 0
      ? '0' : exigirCantidad(v, que));
  const buenas = num(d.buenas, 'las piezas buenas');
  const merma = num(d.merma, 'la merma');
  const subs = (d.subproductos || [])
    .filter((s) => s && s.cantidad !== undefined && String(s.cantidad).trim() !== '' && Number(s.cantidad) !== 0)
    .map((s, n) => {
      const sal = secundarias.find((x) => x.productId === s.productId);
      if (!sal) {
        throw new ValidationError(`El renglón ${n + 1} de subproductos no es una salida de esta receta: `
          + 'solo entra lo que la receta dice que sale.');
      }
      return { ...sal, cantidad: exigirCantidad(s.cantidad, `la cantidad de ${sal.nombre}`) };
    });
  const dup = subs.map((s) => s.productId).filter((p, i, a) => a.indexOf(p) !== i);
  if (dup.length) throw new ValidationError('El mismo subproducto viene dos veces: súmalo en un renglón.');
  return { buenas, merma, subs, nota: d.nota?.trim() || null };
}

/** Una entrada de producto al almacen, con su renglon en `orden_entregas`. */
async function darEntrada(c: PoolClient, x: {
  companyId: string; userId?: string; userEmail?: string; ordenId: string; folio: string;
  almacen: string; productId: string; tipo: 'PRINCIPAL' | 'SUBPRODUCTO' | 'RECUPERABLE';
  cantidad: string; unidad: string; unidadAlmacen: string; costoTotal: string;
  clave: string; esCierre: boolean; nota: string | null;
}) {
  let cantAlm: string;
  try {
    cantAlm = (await convertirDeProducto(x.companyId, x.productId, x.cantidad, x.unidad, x.unidadAlmacen, 6)).cantidad;
  } catch (e: any) {
    if (e instanceof ConversionImposible) throw new ValidationError(e.motivo);
    throw e;
  }
  if (aEntero(cantAlm) <= CERO) throw new ValidationError('La cantidad convertida al almacén sale en cero: revisa la unidad.');
  const unitario = aTexto(div(aEntero(x.costoTotal), aEntero(cantAlm)), 6);
  const mov = await applyMovementTx(c, {
    companyId: x.companyId, productId: x.productId, movementType: 'PRODUCTION_IN',
    quantity: aCantidadDeInventario(cantAlm), warehouseToId: x.almacen, unitCost: Number(unitario),
    referenceType: 'orden_produccion', referenceId: x.ordenId,
    reason: `Orden ${x.folio} — ${x.esCierre ? 'entrega del cierre' : 'entrega parcial'}${x.nota ? ` — ${x.nota}` : ''}`,
    userId: x.userId, userEmail: x.userEmail,
  });
  await transactionQuery(c,
    `INSERT INTO orden_entregas
       (company_id, orden_id, product_id, tipo, cantidad, unidad, cantidad_almacen, unidad_almacen,
        warehouse_id, costo_unitario, costo_total, movement_id, es_cierre, clave_evento, nota, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
    [x.companyId, x.ordenId, x.productId, x.tipo, x.cantidad, x.unidad, cantAlm, x.unidadAlmacen,
     x.almacen, unitario, x.costoTotal, mov.movementId, x.esCierre, x.clave, x.nota, x.userId || null]);
  return { productId: x.productId, tipo: x.tipo, cantidad: x.cantidad, unidad: x.unidad,
    cantidadAlmacen: cantAlm, unidadAlmacen: x.unidadAlmacen, costoTotal: x.costoTotal,
    costoUnitario: unitario, movementId: mov.movementId };
}

async function anotarMerma(c: PoolClient, companyId: string, userId: string | undefined, o: any,
  merma: string, clave: string, esCierre: boolean, nota: string | null) {
  await transactionQuery(c,
    `INSERT INTO orden_entregas
       (company_id, orden_id, product_id, tipo, cantidad, unidad, es_cierre, clave_evento, nota, created_by)
     VALUES ($1,$2,$3,'MERMA',$4,$5,$6,$7,$8,$9)`,
    [companyId, o.id, o.product_id, merma, o.unidad, esCierre, clave, nota, userId || null]);
}

/** Si la clave ya se aplico: igual -> lo que quedo; distinta -> conflicto. */
async function yaAplicada(c: PoolClient, ordenId: string, clave: string,
  pedida: { buenas: string; merma: string; subs: Array<{ productId: string; cantidad: string }> }) {
  const r = await transactionQuery<any>(c,
    'SELECT tipo, product_id, cantidad, es_cierre FROM orden_entregas WHERE orden_id = $1 AND clave_evento = $2',
    [ordenId, clave]);
  if (r.rows.length === 0) return null;
  const de = (tipo: string, prod?: string) => r.rows
    .filter((x) => x.tipo === tipo && (!prod || x.product_id === prod))
    .reduce((s, x) => s + aEntero(String(x.cantidad)), CERO);
  const igual = de('PRINCIPAL') === aEntero(pedida.buenas) && de('MERMA') === aEntero(pedida.merma)
    && pedida.subs.every((s) => r.rows.some((x) => x.product_id === s.productId && x.tipo !== 'PRINCIPAL'
      && x.tipo !== 'MERMA' && aEntero(String(x.cantidad)) === aEntero(s.cantidad)))
    && r.rows.filter((x) => x.tipo === 'SUBPRODUCTO' || x.tipo === 'RECUPERABLE').length === pedida.subs.length;
  if (!igual) {
    throw new ConflictError('Esa captura ya se había aplicado, pero con otras cantidades. Lo que mandas ahora '
      + 'NO se aplicó: recarga la orden y captura solo la diferencia.');
  }
  return { yaEstaba: true, esCierre: r.rows.some((x) => x.es_cierre) };
}

// ===========================================================================
// ENTREGA PARCIAL
// ===========================================================================

export async function entregarParcial(
  companyId: string, userId: string | undefined, userEmail: string | undefined,
  ordenId: string, d: CapturaEntrega,
) {
  const clave = normalizarClaveEvento(d.claveEvento);
  const o0 = await leerOrden(companyId, ordenId);
  const secundarias = await salidasSecundarias(companyId, o0.version_id);
  const cap = leerCaptura(d, secundarias);
  if (aEntero(cap.buenas) === CERO && aEntero(cap.merma) === CERO && cap.subs.length === 0) {
    throw new ValidationError('No hay nada que entregar: escribe las piezas buenas, la merma o algún subproducto.');
  }

  /* El estandar se calcula FUERA de la transaccion (son muchas lecturas) y se
   * fija dentro con COALESCE: si dos entregas llegan a la vez, gana la primera
   * y las dos usan el mismo. */
  let estandarNuevo: string | null = null;
  if (o0.costo_estandar_unitario == null && aEntero(cap.buenas) > CERO) {
    try {
      estandarNuevo = (await costoEstandarDeOrden(companyId, ordenId)).unitario;
    } catch (e: any) {
      throw new ValidationError(`No se puede dar entrada al estándar: ${e?.motivo || e?.message}`);
    }
  }

  return transaction(async (c) => {
    const o = await leerOrden(companyId, ordenId, c);
    const ya = await yaAplicada(c, ordenId, clave, cap);
    if (ya) return { ...ya, clave, aviso: 'Esta entrega ya se había aplicado con esta misma clave. No se duplicó nada.' };

    if (o.estado !== 'EN_PROCESO') {
      throw new ValidationError(`Una orden ${o.estado} no recibe entregas parciales. ${QUE_SIGNIFICA[o.estado as EstadoOrden]}`
        + (o.estado === 'TERMINADA' ? ' Lo que falta entregar se captura al cerrarla.' : ''));
    }

    const f = await transactionQuery<any>(c,
      `UPDATE ordenes_produccion
          SET costo_estandar_unitario = COALESCE(costo_estandar_unitario, $3::numeric),
              costo_estandar_at = COALESCE(costo_estandar_at, CASE WHEN $3::numeric IS NULL THEN NULL ELSE NOW() END),
              updated_at = NOW()
        WHERE id = $1 AND company_id = $2
        RETURNING costo_estandar_unitario::text AS costo_estandar_unitario`, [ordenId, companyId, estandarNuevo]);
    const estandar = f.rows[0].costo_estandar_unitario == null ? null : String(f.rows[0].costo_estandar_unitario);

    const hechos: any[] = [];
    const base = { companyId, userId, userEmail, ordenId, folio: o.folio, almacen: o.almacen_terminado_id,
      clave, esCierre: false, nota: cap.nota };
    if (aEntero(cap.buenas) > CERO) {
      hechos.push(await darEntrada(c, { ...base, productId: o.product_id, tipo: 'PRINCIPAL',
        cantidad: cap.buenas, unidad: o.unidad, unidadAlmacen: o.unit_code,
        costoTotal: valorAlEstandar(cap.buenas, estandar!) }));
    }
    for (const s of cap.subs) {
      hechos.push(await darEntrada(c, { ...base, productId: s.productId, tipo: s.tipo,
        cantidad: s.cantidad, unidad: s.unidad, unidadAlmacen: s.unidadAlmacen,
        costoTotal: valorDeSubproducto(s.cantidad, s.valorUnitario) }));
    }
    if (aEntero(cap.merma) > CERO) await anotarMerma(c, companyId, userId, o, cap.merma, clave, false, cap.nota);

    await transactionQuery(c,
      `INSERT INTO orden_eventos (company_id, orden_id, estado_antes, estado_despues, detalle, created_by)
       VALUES ($1,$2,'EN_PROCESO','EN_PROCESO',$3,$4)`,
      [companyId, ordenId, `Entrega parcial: ${Number(cap.buenas)} ${o.unidad} buenas`
        + (aEntero(cap.merma) > CERO ? `, ${Number(cap.merma)} de merma` : '')
        + (cap.subs.length ? `, ${cap.subs.length} subproducto(s)` : ''), userId || null]);

    return { yaEstaba: false, clave, estandarUnitario: estandar, movimientos: hechos };
  });
}

// ===========================================================================
// TERMINAR Y REANUDAR
// ===========================================================================

export async function terminarOrden(companyId: string, userId: string | undefined, ordenId: string) {
  return transaction(async (c) => {
    const o = await leerOrden(companyId, ordenId, c);
    const t = exigirTransicion(o.estado, 'TERMINADA');
    const sueltas = await transactionQuery<any>(c,
      `UPDATE orden_reservas SET estado = 'SOLTADA', cerrada_at = NOW()
        WHERE orden_id = $1 AND estado = 'ACTIVA' AND deleted_at IS NULL RETURNING id`, [ordenId]);
    await transactionQuery(c,
      `UPDATE ordenes_produccion
          SET estado = 'TERMINADA', fecha_fin = ${HOY_MX}, terminada_por = $3, terminada_at = NOW(),
              updated_at = NOW()
        WHERE id = $1 AND company_id = $2`, [ordenId, companyId, userId || null]);
    await transactionQuery(c,
      `INSERT INTO orden_eventos (company_id, orden_id, estado_antes, estado_despues, detalle, created_by)
       VALUES ($1,$2,$3,'TERMINADA',$4,$5)`,
      [companyId, ordenId, o.estado, t.efectos.join(' '), userId || null]);
    return { id: ordenId, estado: 'TERMINADA', efectos: t.efectos, apartadosSueltos: sueltas.rows.length };
  });
}

export async function reanudarOrden(companyId: string, userId: string | undefined, ordenId: string) {
  return transaction(async (c) => {
    const o = await leerOrden(companyId, ordenId, c);
    const t = exigirTransicion(o.estado, 'EN_PROCESO');
    await transactionQuery(c,
      `UPDATE ordenes_produccion
          SET estado = 'EN_PROCESO', fecha_fin = NULL, terminada_por = NULL, terminada_at = NULL,
              updated_at = NOW()
        WHERE id = $1 AND company_id = $2`, [ordenId, companyId]);
    await transactionQuery(c,
      `INSERT INTO orden_eventos (company_id, orden_id, estado_antes, estado_despues, detalle, created_by)
       VALUES ($1,$2,'TERMINADA','EN_PROCESO',$3,$4)`,
      [companyId, ordenId, t.efectos.join(' '), userId || null]);
    return { id: ordenId, estado: 'EN_PROCESO', efectos: t.efectos };
  });
}

// ===========================================================================
// CERRAR
// ===========================================================================

export interface CapturaCierre extends CapturaEntrega {
  motivo?: string;
  vistaPrevia?: boolean;
}

export async function cerrarOrden(
  companyId: string, userId: string | undefined, userEmail: string | undefined,
  ordenId: string, d: CapturaCierre,
) {
  const clave = normalizarClaveEvento(d.claveEvento || (d.vistaPrevia ? 'vista-previa' : undefined));
  const o0 = await leerOrden(companyId, ordenId);
  const secundarias = await salidasSecundarias(companyId, o0.version_id);
  const cap = leerCaptura(d, secundarias);
  const motivo = String(d.motivo || '').trim();

  const res: any = await transaction(async (c) => {
    const o = await leerOrden(companyId, ordenId, c);

    // Cerrar dos veces: la misma foto (criterio 6 del plan, del lado del costo).
    if (o.estado === 'CERRADA') {
      const foto = await transactionQuery<any>(c, SQL_FOTO, [ordenId]);
      return { yaEstaba: true, vistaPrevia: false, costos: foto.rows[0] ? fotoLegible(foto.rows[0]) : null,
        aviso: 'Esta orden ya estaba cerrada. No se volvió a cerrar: este es el costo que quedó.' };
    }
    if (o.estado !== 'TERMINADA') {
      throw new ValidationError(`Para cerrar, la orden tiene que estar TERMINADA y está ${o.estado}. `
        + (o.estado === 'EN_PROCESO' ? 'Termínala primero: así se dejan de sacar materiales y se ve lo que sobró.' : ''));
    }

    const pend = await transactionQuery<any>(c,
      `SELECT DISTINCT TO_CHAR(rp.desde, 'DD/MM/YYYY') AS desde, TO_CHAR(rp.hasta, 'DD/MM/YYYY') AS hasta
         FROM repartos_mano_obra rp JOIN reparto_lineas l ON l.reparto_id = rp.id
        WHERE rp.company_id = $1 AND rp.estado = 'PROPUESTO' AND l.orden_id = $2 AND l.horas > 0`,
      [companyId, ordenId]);
    if (pend.rows[0]) {
      throw new ConflictError(`Hay un reparto de horas sin aplicar que le toca a ${o.folio} (del ${pend.rows[0].desde} `
        + `al ${pend.rows[0].hasta}). Aplícalo o descártalo antes de cerrar: si se cierra primero, esas horas ya no entran.`);
    }

    const cv = await conversionDeOrden(companyId, ordenId);
    if (!cv.completo) {
      throw new ValidationError(`No se puede fijar el costo de ${o.folio}: ${cv.avisos.join(' ')}`);
    }

    const previas = await entregasDe(ordenId, c);
    const t = totalesDe(previas);
    const subsPrevios = previas
      .filter((e) => e.tipo === 'SUBPRODUCTO' || e.tipo === 'RECUPERABLE')
      .map((e) => {
        const sal = secundarias.find((s) => s.productId === e.product_id);
        return { nombre: e.producto, cantidad: String(e.cantidad), valorUnitario: sal?.valorUnitario ?? null };
      });

    const r: ResultadoCierre = calcularCierre({
      costoReal: cv.total,
      subproductos: [...subsPrevios, ...cap.subs.map((s) => ({ nombre: s.nombre, cantidad: s.cantidad, valorUnitario: s.valorUnitario }))],
      buenasPrevias: aTexto(t.buenas, 6),
      valorEntregadoPrevio: pesos2(t.valorPrevio),
      buenasFinales: cap.buenas,
      merma: aTexto(t.merma + aEntero(cap.merma), 6),
      toleranciaPct: o.merma_normal_pct == null ? null : String(o.merma_normal_pct),
      unidad: o.unidad,
    });

    const desglose = {
      material: cv.material, manoObra: cv.manoObra.importe, horasGente: cv.manoObra.horasAplicadas,
      maquina: cv.maquina.importe, energia: cv.energia.importe, kwh: cv.energia.kwh,
    };

    if (d.vistaPrevia) {
      return { yaEstaba: false, vistaPrevia: true, resultado: r, desglose,
        faltaMotivo: r.exigeMotivo && !motivo };
    }
    if (r.exigeMotivo && !motivo) {
      throw new ValidationError(`Hay ${Number(r.mermaAnormal)} ${o.unidad} de merma anormal y su costo sale al `
        + 'resultado: escribe el motivo para cerrar.');
    }

    const hechos: any[] = [];
    const base = { companyId, userId, userEmail, ordenId, folio: o.folio, almacen: o.almacen_terminado_id,
      clave, esCierre: true, nota: cap.nota };
    if (aEntero(cap.buenas) > CERO) {
      /* Si la ultima entrega entra en cero (el estandar fue alto), el 0 viaja
       * explicito: un costo «no dicho» haria que el kardex usara el promedio. */
      hechos.push(await darEntrada(c, { ...base, productId: o.product_id, tipo: 'PRINCIPAL',
        cantidad: cap.buenas, unidad: o.unidad, unidadAlmacen: o.unit_code, costoTotal: r.costoUltimaEntrega }));
    }
    for (const s of cap.subs) {
      hechos.push(await darEntrada(c, { ...base, productId: s.productId, tipo: s.tipo,
        cantidad: s.cantidad, unidad: s.unidad, unidadAlmacen: s.unidadAlmacen,
        costoTotal: valorDeSubproducto(s.cantidad, s.valorUnitario) }));
    }
    if (aEntero(cap.merma) > CERO) await anotarMerma(c, companyId, userId, o, cap.merma, clave, true, cap.nota);

    await transactionQuery(c,
      `INSERT INTO orden_costos
         (company_id, orden_id, material, mano_obra, maquina, energia, costo_real, valor_subproductos,
          distribuible, buenas, merma, tolerancia_pct, merma_normal_permitida, merma_anormal,
          costo_merma_anormal, costo_buenas, costo_unitario, costo_estandar_unitario,
          valor_entregado_previo, costo_ultima_entrega, variacion, desglose, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)`,
      [companyId, ordenId, cv.material, cv.manoObra.importe, cv.maquina.importe, cv.energia.importe,
       r.costoReal, r.valorSubproductos, r.distribuible, r.buenas, r.merma, r.toleranciaPct,
       r.mermaNormalPermitida, r.mermaAnormal, r.costoMermaAnormal, r.costoBuenas, r.costoUnitario,
       o.costo_estandar_unitario, r.valorEntregadoPrevio, r.costoUltimaEntrega, r.variacion,
       JSON.stringify({ ...desglose, avisos: [...r.avisos, ...cv.avisos] }), userId || null]);

    await transactionQuery(c,
      `UPDATE ordenes_produccion
          SET estado = 'CERRADA', cerrada_por = $3, cerrada_at = NOW(), motivo_merma = $4, updated_at = NOW()
        WHERE id = $1 AND company_id = $2`, [ordenId, companyId, userId || null, motivo || null]);
    await transactionQuery(c,
      `INSERT INTO orden_eventos (company_id, orden_id, estado_antes, estado_despues, detalle, created_by)
       VALUES ($1,$2,'TERMINADA','CERRADA',$3,$4)`,
      [companyId, ordenId,
       `Cierre: ${Number(r.buenas)} ${o.unidad} buenas a $${r.costoUnitario ?? '—'} c/u`
         + (aEntero(r.mermaAnormal) > CERO ? `; merma anormal ${Number(r.mermaAnormal)} — ${motivo}` : '')
         + (aEntero(r.variacion) !== CERO ? `; variación $${r.variacion}` : ''),
       userId || null]);

    return { yaEstaba: false, vistaPrevia: false, resultado: r, desglose, movimientos: hechos,
      fechaCierre: aMx((await transactionQuery<any>(c, `SELECT TO_CHAR(${HOY_MX}, 'YYYY-MM-DD') AS h`)).rows[0].h) };
  });

  /* FASE 7: la poliza de la orden. Va DESPUES de la transaccion del cierre y
   * no la puede tumbar: si falta una cuenta, la orden queda cerrada y la poliza
   * espera en Produccion → Contabilizacion. Reintentar el cierre la vuelve a
   * intentar; nunca hace dos (G6). */
  if (!res.vistaPrevia) {
    res.poliza = await contabilizarOrdenSinFallar(companyId, ordenId, userId);
    /* A5: si la merma se salio del patron de la receta, el aviso del cierre lo
     * dice. Solo avisa; un fallo aqui no tumba nada. */
    try { res.revisionMerma = (await revisionDeCierre(companyId, ordenId)).merma; } catch { /* informativo */ }
  }
  return res;
}
