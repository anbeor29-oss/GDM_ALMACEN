/**
 * Revision del cierre contra la base: arma los lotes desde la foto del cierre
 * (orden_costos) y los consumos, y llama a los calculos puros de revision.ts.
 * No escribe nada.
 */
import { query } from '../../config/database';
import { NotFoundError, ValidationError } from '../../middleware/errorHandler';
import { enMexico } from '../../utils/fecha-mx';
import { explicarDesviacion, vigilarMerma, LoteParaComparar, MOTOR_REVISION } from './revision';

const SQL_LOTE = `
  SELECT o.id, o.folio, o.receta_id, o.cerrada_at,
         TO_CHAR((${enMexico('o.cerrada_at')})::date, 'DD/MM/YYYY') AS cerrada,
         p.sku, p.name AS producto,
         c.buenas::text AS buenas, c.merma::text AS merma, c.material::text AS material,
         c.mano_obra::text AS mano_obra, c.maquina::text AS maquina, c.energia::text AS energia,
         c.valor_subproductos::text AS valor_subproductos, c.costo_merma_anormal::text AS costo_merma_anormal,
         c.costo_unitario::text AS costo_unitario, c.costo_estandar_unitario::text AS costo_estandar_unitario
    FROM ordenes_produccion o
    JOIN orden_costos c ON c.orden_id = o.id
    JOIN products p ON p.id = o.product_id
   WHERE o.company_id = $1 AND o.deleted_at IS NULL AND o.estado = 'CERRADA'`;

async function insumosDe(ordenId: string) {
  const r = await query<any>(
    `SELECT oc.product_id, p.name,
            SUM(CASE oc.tipo WHEN 'CONSUMO' THEN oc.cantidad ELSE -oc.cantidad END)::text AS cantidad,
            SUM(CASE oc.tipo WHEN 'CONSUMO' THEN 1 ELSE -1 END * COALESCE(oc.costo_total, 0))::text AS costo
       FROM orden_consumos oc JOIN products p ON p.id = oc.product_id
      WHERE oc.orden_id = $1 AND oc.deleted_at IS NULL
      GROUP BY oc.product_id, p.name`, [ordenId]);
  return r.rows.map((x: any) => ({ productId: x.product_id, nombre: x.name, cantidad: x.cantidad, costo: x.costo }));
}

async function armar(x: any): Promise<LoteParaComparar> {
  return {
    folio: x.folio, cerrada: x.cerrada, buenas: x.buenas, merma: x.merma, material: x.material,
    manoObra: x.mano_obra, maquina: x.maquina, energia: x.energia, valorSubproductos: x.valor_subproductos,
    costoMermaAnormal: x.costo_merma_anormal, costoUnitario: x.costo_unitario,
    costoEstandarUnitario: x.costo_estandar_unitario, insumos: await insumosDe(x.id),
  };
}

export async function revisionDeCierre(companyId: string, ordenId: string) {
  const o = (await query<any>(`${SQL_LOTE} AND o.id = $2`, [companyId, ordenId])).rows[0];
  if (!o) {
    const existe = await query(`SELECT 1 FROM ordenes_produccion WHERE company_id = $1 AND id = $2 AND deleted_at IS NULL`,
      [companyId, ordenId]);
    if (!existe.rows[0]) throw new NotFoundError('Orden');
    throw new ValidationError('La revisión es del cierre: la orden todavía no está cerrada.');
  }
  /* Los lotes ANTERIORES de la misma receta: el mas reciente primero. */
  const previos = (await query<any>(
    `${SQL_LOTE} AND o.receta_id = $2 AND o.cerrada_at < $3 AND o.id <> $4
     ORDER BY o.cerrada_at DESC LIMIT 12`, [companyId, o.receta_id, o.cerrada_at, o.id])).rows;
  const actual = await armar(o);
  const anterior = previos[0] ? await armar(previos[0]) : null;

  let desviacion: any;
  try { desviacion = explicarDesviacion(actual, anterior); }
  catch (e: any) { desviacion = { hayAnterior: false, factores: [], frase: e.message }; }
  const merma = vigilarMerma(actual, previos.map((p: any) => ({ folio: p.folio, buenas: p.buenas, merma: p.merma })));
  return {
    ordenId: o.id, folio: o.folio, producto: `${o.sku} — ${o.producto}`, cerrada: o.cerrada,
    desviacion: renombrar(desviacion), merma, motor: MOTOR_REVISION,
  };
}

/* Los nombres que el filtro de costos reconoce como pesos (costos-visibles). */
function renombrar(d: any) {
  if (!d?.contraEstandar) return d;
  const { estandar, real, ...resto } = d.contraEstandar;
  return { ...d, contraEstandar: { unitarioEstandar: estandar, unitarioReal: real, ...resto } };
}

/** Las ordenes cerradas de un mes con su revision resumida. */
export async function revisionesDelMes(companyId: string, anio: number, mes: number) {
  if (!Number.isInteger(anio) || anio < 2000 || anio > 2100 || !Number.isInteger(mes) || mes < 1 || mes > 12) {
    throw new ValidationError('Periodo inválido.');
  }
  const ids = (await query<any>(
    `SELECT o.id FROM ordenes_produccion o
      WHERE o.company_id = $1 AND o.deleted_at IS NULL AND o.estado = 'CERRADA'
        AND (${enMexico('o.cerrada_at')})::date >= make_date($2, $3, 1)
        AND (${enMexico('o.cerrada_at')})::date < (make_date($2, $3, 1) + INTERVAL '1 month')
      ORDER BY o.cerrada_at`, [companyId, anio, mes])).rows;
  const ordenes = [];
  for (const { id } of ids) {
    const r = await revisionDeCierre(companyId, id);
    ordenes.push({
      ordenId: r.ordenId, folio: r.folio, producto: r.producto, cerrada: r.cerrada,
      unitario: r.desviacion.unitario ?? null,
      anterior: r.desviacion.anterior?.folio ?? null,
      cambioPct: r.desviacion.cambioPct ?? null,
      mermaPct: r.merma.pct, mermaFuera: r.merma.fuera, mermaLado: (r.merma as any).lado ?? null,
      mermaSuficiente: r.merma.suficiente,
    });
  }
  return { anio, mes, ordenes, motor: MOTOR_REVISION };
}
