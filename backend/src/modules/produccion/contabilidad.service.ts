/**
 * FASE 7 — LA CONTABILIZACION DE PRODUCCION, contra la base.
 *
 *   contabilizarOrden     una poliza por orden CERRADA (se llama sola al cerrar).
 *   contabilizarPendientes las cerradas que no pudieron (faltaba una cuenta…).
 *   costoVentasDelMes     lo fabricado que se vendio en un mes, y su poliza.
 *   conciliacionDelMes    los dos puentes: lo aplicado, lo real y saldarlos.
 *   cuadreDelMes          orden por orden: poliza = orden = kardex.
 *
 * REINTENTAR NO DUPLICA (G6): cada evento tiene su renglon en
 * `produccion_polizas` y su `origen_uuid` unico en `journal_entries`.
 * Lo asentado no se borra desde aqui.
 *
 * Las cuentas salen de `accounting_cuentas_fijas` con los papeles PROD_*. Sin
 * respaldo por agrupador SAT: si la empresa no eligio la cuenta, la poliza
 * espera y la pantalla dice cual falta.
 */
import { PoolClient } from 'pg';
import { query, transaction, transactionQuery } from '../../config/database';
import { NotFoundError, ValidationError } from '../../middleware/errorHandler';
import { HOY_MX, enMexico, inicioEnMexico } from '../../utils/fecha-mx';
import {
  Rol, ROLES, Renglon, FotoCosto, Puente, ROLES_PUENTE, asientoDeCierre, asientoCostoVentas,
  asientoSaldarPuente, exigirCuadre, rolesQueFaltan, nombreRol, centavos, pesos, totales,
} from './contabilidad';
import { prorratearPorDias } from './energia';

const MESES = ['', 'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
  'septiembre', 'octubre', 'noviembre', 'diciembre'];
const periodoTxt = (anio: number, mes: number) => `${MESES[mes]} ${anio}`;
const dos = (n: number) => String(n).padStart(2, '0');
const inicioMes = (anio: number, mes: number) => `${anio}-${dos(mes)}-01`;
function finMes(anio: number, mes: number) {
  const d = new Date(Date.UTC(anio, mes, 0));
  return `${anio}-${dos(mes)}-${dos(d.getUTCDate())}`;
}
const aMx = (iso: string) => { const [a, m, d] = iso.split('-'); return `${d}/${m}/${a}`; };
const CERO = BigInt(0);

export function exigirPeriodo(anio: unknown, mes: unknown) {
  const a = Number(anio); const m = Number(mes);
  if (!Number.isInteger(a) || a < 2000 || a > 2100) throw new ValidationError('El año no es válido.');
  if (!Number.isInteger(m) || m < 1 || m > 12) throw new ValidationError('El mes va del 1 al 12.');
  return { anio: a, mes: m };
}

// ===========================================================================
// CUENTAS
// ===========================================================================

type Cuenta = { id: string; codigo: string; nombre: string };

/** rol → cuenta asignada (activa y que acepta movimientos), o nada. */
export async function cuentasDeProduccion(companyId: string): Promise<Partial<Record<Rol, Cuenta>>> {
  const r = await query<any>(
    `SELECT f.agrupador AS rol, a.id, a.codigo, a.nombre
       FROM accounting_cuentas_fijas f
       JOIN accounting_accounts a ON a.id = f.account_id AND a.company_id = f.company_id
      WHERE f.company_id = $1 AND f.agrupador LIKE 'PROD\\_%'
        AND a.activa = true AND a.permite_movimientos = true`, [companyId]);
  const m: Partial<Record<Rol, Cuenta>> = {};
  for (const x of r.rows) m[x.rol as Rol] = { id: x.id, codigo: x.codigo, nombre: x.nombre };
  return m;
}

/** Lo que ensena la pestaña Produccion de Asignacion de cuentas. */
export async function rolesConCuenta(companyId: string) {
  const c = await cuentasDeProduccion(companyId);
  return ROLES.map((r) => ({ ...r, cuenta: c[r.rol] ?? null }));
}

async function periodoCerrado(companyId: string, fecha: string): Promise<boolean> {
  const r = await query<any>(
    `SELECT 1 FROM accounting_periods
      WHERE company_id = $1 AND anio = EXTRACT(YEAR FROM $2::date) AND mes = EXTRACT(MONTH FROM $2::date)
        AND estado = 'CERRADO'`, [companyId, fecha]);
  return r.rows.length > 0;
}

const faltanTxt = (fs: Rol[]) => fs.map(nombreRol).join(', ');

// ===========================================================================
// ASENTAR (comun a los cuatro eventos)
// ===========================================================================

interface Asentar {
  companyId: string; userId?: string; evento: 'CIERRE_ORDEN' | 'COSTO_VENTA' | 'CONCILIA_MO' | 'CONCILIA_IND';
  ordenId?: string | null; anio: number; mes: number; fecha: string; concepto: string;
  origenUuid: string; regla: string; renglones: Renglon[]; cuentas: Partial<Record<Rol, Cuenta>>;
}

/** Inserta poliza + renglones + el lazo. Si otro llego primero, devuelve el suyo. */
async function asentar(a: Asentar): Promise<{ folio: number; entryId: string; yaEstaba: boolean }> {
  exigirCuadre(a.renglones);
  const t = totales(a.renglones);
  return transaction(async (c: PoolClient) => {
    /* Un candado por empresa para el folio: dos polizas a la vez no se llevan el
     * mismo numero. Y dentro, se vuelve a mirar si el evento ya tiene poliza. */
    await transactionQuery(c, `SELECT pg_advisory_xact_lock(hashtext($1))`, [`folio-poliza:${a.companyId}`]);
    const ya = await transactionQuery<any>(c,
      `SELECT e.id, e.folio FROM journal_entries e WHERE e.company_id = $1 AND e.origen_uuid = $2`,
      [a.companyId, a.origenUuid]);
    if (ya.rows[0]) return { folio: ya.rows[0].folio, entryId: ya.rows[0].id, yaEstaba: true };

    const f = await transactionQuery<any>(c,
      `SELECT COALESCE(MAX(folio),0)+1 AS n FROM journal_entries
        WHERE company_id=$1 AND EXTRACT(YEAR FROM fecha)=EXTRACT(YEAR FROM $2::date)`, [a.companyId, a.fecha]);
    const e = await transactionQuery<any>(c,
      `INSERT INTO journal_entries
         (company_id, tipo, folio, fecha, concepto, estado, origen, origen_uuid, regla, created_by)
       VALUES ($1,'DIARIO',$2,$3,$4,'ASENTADA','PRODUCCION',$5,$6,$7)
       RETURNING id, folio`,
      [a.companyId, Number(f.rows[0].n), a.fecha, a.concepto, a.origenUuid, a.regla, a.userId || null]);
    const entryId = e.rows[0].id;
    let orden = 1;
    for (const r of a.renglones) {
      await transactionQuery(c,
        `INSERT INTO journal_lines (entry_id, orden, account_id, cargo, abono, concepto)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [entryId, orden++, a.cuentas[r.rol]!.id, pesos(r.cargo), pesos(r.abono), r.concepto]);
    }
    await transactionQuery(c,
      `INSERT INTO produccion_polizas (company_id, evento, orden_id, anio, mes, entry_id, importe, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [a.companyId, a.evento, a.ordenId ?? null, a.anio, a.mes, entryId, pesos(t.cargos), a.userId || null]);
    return { folio: e.rows[0].folio, entryId, yaEstaba: false };
  });
}

// ===========================================================================
// 1. LA ORDEN CERRADA
// ===========================================================================

export type EstadoPoliza =
  | { estado: 'HECHA' | 'YA_ESTABA'; folio: number; fecha: string }
  | { estado: 'PENDIENTE'; motivo: string; faltan?: Rol[] }
  | { estado: 'SIN_IMPORTE'; motivo: string };

const SQL_FOTO_ORDEN = `
  SELECT o.id, o.folio, o.estado, TO_CHAR((${enMexico('o.cerrada_at')})::date, 'YYYY-MM-DD') AS fecha,
         ${['material', 'mano_obra', 'maquina', 'energia', 'costo_real', 'valor_subproductos',
    'valor_entregado_previo', 'costo_ultima_entrega', 'variacion', 'costo_merma_anormal']
    .map((x) => `oc.${x}::text AS ${x}`).join(', ')}
    FROM ordenes_produccion o
    LEFT JOIN orden_costos oc ON oc.orden_id = o.id
   WHERE o.id = $1 AND o.company_id = $2 AND o.deleted_at IS NULL`;

/** Lo que la poliza de una orden llevaria, sin asentar nada. */
export async function asientoDeOrden(companyId: string, ordenId: string) {
  const r = await query<any>(SQL_FOTO_ORDEN, [ordenId, companyId]);
  const o = r.rows[0];
  if (!o) throw new NotFoundError('Esa orden no existe en esta empresa.');
  if (o.estado !== 'CERRADA' || o.costo_real == null) {
    throw new ValidationError(`La orden ${o.folio} no está cerrada: su costo todavía puede cambiar.`);
  }
  return { orden: o, renglones: asientoDeCierre(o as FotoCosto, o.folio) };
}

export async function contabilizarOrden(companyId: string, ordenId: string, userId?: string): Promise<EstadoPoliza> {
  const ya = await query<any>(
    `SELECT e.folio, TO_CHAR(e.fecha, 'YYYY-MM-DD') AS fecha FROM produccion_polizas p
       JOIN journal_entries e ON e.id = p.entry_id
      WHERE p.orden_id = $1 AND p.company_id = $2 AND p.evento = 'CIERRE_ORDEN'`, [ordenId, companyId]);
  if (ya.rows[0]) return { estado: 'YA_ESTABA', folio: ya.rows[0].folio, fecha: aMx(ya.rows[0].fecha) };

  const { orden: o, renglones } = await asientoDeOrden(companyId, ordenId);
  if (renglones.length === 0) {
    return { estado: 'SIN_IMPORTE', motivo: `La orden ${o.folio} no tuvo costo: no hay nada que contabilizar.` };
  }
  const cuentas = await cuentasDeProduccion(companyId);
  const faltan = rolesQueFaltan(renglones, cuentas);
  if (faltan.length) {
    return { estado: 'PENDIENTE', faltan,
      motivo: `Falta asignar ${faltan.length === 1 ? 'la cuenta' : 'las cuentas'} de: ${faltanTxt(faltan)}.` };
  }
  if (await periodoCerrado(companyId, o.fecha)) {
    return { estado: 'PENDIENTE',
      motivo: `El mes del cierre (${aMx(o.fecha).slice(3)}) está cerrado en contabilidad: hay que reabrirlo.` };
  }
  const [anio, mes] = o.fecha.split('-').map(Number);
  const res = await asentar({
    companyId, userId, evento: 'CIERRE_ORDEN', ordenId, anio, mes, fecha: o.fecha,
    concepto: `Producción · cierre de la orden ${o.folio}`,
    origenUuid: `PROD-OP:${ordenId}`, regla: 'produccion_cierre_v1', renglones, cuentas,
  });
  return { estado: res.yaEstaba ? 'YA_ESTABA' : 'HECHA', folio: res.folio, fecha: aMx(o.fecha) };
}

/** Para el cierre: contabilizar no puede tumbar un cierre que ya se hizo. */
export async function contabilizarOrdenSinFallar(companyId: string, ordenId: string, userId?: string)
  : Promise<EstadoPoliza> {
  try {
    return await contabilizarOrden(companyId, ordenId, userId);
  } catch (e: any) {
    return { estado: 'PENDIENTE', motivo: e?.message || 'No se pudo contabilizar.' };
  }
}

/** Las cerradas sin poliza, con lo que les falta. */
export async function ordenesSinPoliza(companyId: string) {
  const r = await query<any>(
    `SELECT o.id, o.folio, TO_CHAR((${enMexico('o.cerrada_at')})::date, 'YYYY-MM-DD') AS fecha,
            oc.costo_real::text AS costo_real, p.sku, p.name AS producto
       FROM ordenes_produccion o
       JOIN orden_costos oc ON oc.orden_id = o.id
       JOIN products p ON p.id = o.product_id
      WHERE o.company_id = $1 AND o.estado = 'CERRADA' AND o.deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM produccion_polizas x
                         WHERE x.orden_id = o.id AND x.evento = 'CIERRE_ORDEN')
      ORDER BY o.cerrada_at`, [companyId]);
  const cuentas = await cuentasDeProduccion(companyId);
  const out = [];
  for (const o of r.rows) {
    let motivo = '';
    try {
      const rs = asientoDeCierre(
        (await query<any>(SQL_FOTO_ORDEN, [o.id, companyId])).rows[0] as FotoCosto, o.folio);
      const faltan = rolesQueFaltan(rs, cuentas);
      if (rs.length === 0) motivo = 'Sin costo: no hay nada que contabilizar.';
      else if (faltan.length) motivo = `Falta asignar: ${faltanTxt(faltan)}.`;
      else if (await periodoCerrado(companyId, o.fecha)) motivo = 'Su mes está cerrado en contabilidad.';
    } catch (e: any) { motivo = e?.message || 'No se pudo armar la póliza.'; }
    out.push({ id: o.id, folio: o.folio, fecha: aMx(o.fecha), producto: `${o.sku} — ${o.producto}`,
      costoReal: o.costo_real, motivo, lista: motivo === '' });
  }
  return out;
}

export async function contabilizarPendientes(companyId: string, userId?: string) {
  const ps = await ordenesSinPoliza(companyId);
  const hechas: any[] = []; const pendientes: any[] = [];
  for (const p of ps) {
    const r = await contabilizarOrdenSinFallar(companyId, p.id, userId);
    if (r.estado === 'HECHA' || r.estado === 'YA_ESTABA') hechas.push({ folio: p.folio, poliza: r.folio });
    else pendientes.push({ folio: p.folio, motivo: 'motivo' in r ? r.motivo : '' });
  }
  return { hechas, pendientes };
}

// ===========================================================================
// 2. COSTO DE VENTAS DEL MES
// ===========================================================================

/* Lo fabricado: lo que alguna receta dice que sale, o lo que ya entro de una
 * orden. Lo de reventa no esta aqui: su costo de ventas se sigue haciendo como
 * hoy. */
/** Salidas de terminados que no son venta ni traspaso: van a la cuenta de ajustes. */
const SALIDAS_AJUSTE = `'ADJUSTMENT_OUT', 'SHRINKAGE', 'THEFT', 'DAMAGED'`;

const SQL_FABRICADOS = `
  SELECT r.product_id FROM recetas r WHERE r.company_id = $1
  UNION SELECT s.product_id FROM receta_salidas s WHERE s.company_id = $1
  UNION SELECT e.product_id FROM orden_entregas e WHERE e.company_id = $1 AND e.tipo <> 'MERMA'`;

/* El mes se corta igual que el kardex (kardex.service), a la medianoche de
 * Mexico: asi los dos dicen lo mismo del mismo mes. */
export async function costoVentasDelMes(companyId: string, anio: number, mes: number) {
  const ini = inicioMes(anio, mes);
  const r = await query<any>(
    `SELECT m.product_id, p.sku, p.name,
            SUM(m.quantity) FILTER (WHERE m.movement_type = 'SALE_OUT')::text AS vendido,
            SUM(m.quantity) FILTER (WHERE m.movement_type = 'CUSTOMER_RETURN')::text AS devuelto,
            COALESCE(ROUND(SUM(CASE m.movement_type WHEN 'SALE_OUT' THEN 1 WHEN 'CUSTOMER_RETURN' THEN -1 ELSE 0 END
                      * m.quantity * COALESCE(m.unit_cost, 0)), 2), 0)::text AS costo,
            COALESCE(ROUND(SUM(m.quantity * COALESCE(m.unit_cost, 0))
                      FILTER (WHERE m.movement_type IN (${SALIDAS_AJUSTE})), 2), 0)::text AS aj_salidas,
            COALESCE(ROUND(SUM(m.quantity * COALESCE(m.unit_cost, 0))
                      FILTER (WHERE m.movement_type = 'ADJUSTMENT_IN'), 2), 0)::text AS aj_entradas,
            COUNT(*) FILTER (WHERE m.unit_cost IS NULL)::int AS sin_costo
       FROM inventory_movements m
       JOIN products p ON p.id = m.product_id
      WHERE m.company_id = $1
        AND m.movement_type IN ('SALE_OUT', 'CUSTOMER_RETURN', 'ADJUSTMENT_IN', ${SALIDAS_AJUSTE})
        AND m.created_at >= ${inicioEnMexico('$2::date')}
        AND m.created_at < ${inicioEnMexico("$2::date + INTERVAL '1 month'")}
        AND m.product_id IN (${SQL_FABRICADOS})
      GROUP BY m.product_id, p.sku, p.name
      ORDER BY p.sku`, [companyId, ini]);
  const total = r.rows.reduce((s: bigint, x: any) => s + centavos(x.costo), CERO);
  const ajSalidas = r.rows.reduce((s: bigint, x: any) => s + centavos(x.aj_salidas), CERO);
  const ajEntradas = r.rows.reduce((s: bigint, x: any) => s + centavos(x.aj_entradas), CERO);
  const term = await query<any>(
    `SELECT ($1::date + INTERVAL '1 month')::date <= ${HOY_MX} AS terminado`, [ini]);
  const pol = await query<any>(
    `SELECT e.folio, p.importe::text AS importe FROM produccion_polizas p
       JOIN journal_entries e ON e.id = p.entry_id
      WHERE p.company_id = $1 AND p.evento = 'COSTO_VENTA' AND p.anio = $2 AND p.mes = $3`,
    [companyId, anio, mes]);
  return {
    anio, mes, periodo: periodoTxt(anio, mes),
    productos: r.rows.map((x: any) => ({
      productId: x.product_id, producto: `${x.sku} — ${x.name}`,
      vendido: x.vendido ?? '0', devuelto: x.devuelto ?? '0', costo: x.costo, sinCosto: x.sin_costo,
      ajusteSalidas: x.aj_salidas, ajusteEntradas: x.aj_entradas,
    })),
    total: pesos(total),
    ajustes: { salidas: pesos(ajSalidas), entradas: pesos(ajEntradas) },
    mesTerminado: term.rows[0].terminado === true,
    poliza: pol.rows[0] ? { folio: pol.rows[0].folio, importe: pol.rows[0].importe } : null,
  };
}

export async function contabilizarCostoVentas(companyId: string, anio: number, mes: number, userId?: string) {
  const d = await costoVentasDelMes(companyId, anio, mes);
  if (d.poliza) return { estado: 'YA_ESTABA', folio: d.poliza.folio };
  /* Solo meses terminados: el kardex de un mes que ya paso no cambia (sus
   * movimientos se sellan con la hora en que se hacen), asi que la poliza queda
   * exacta y no hay que reversarla despues. */
  if (!d.mesTerminado) {
    throw new ValidationError(`${d.periodo} no ha terminado: su costo de ventas se contabiliza a partir del día 1 siguiente.`);
  }
  const renglones = asientoCostoVentas(d.total, d.periodo, d.ajustes);
  if (renglones.length === 0) {
    return { estado: 'SIN_IMPORTE', motivo: `En ${d.periodo} no se vendió ni se ajustó nada fabricado.` };
  }
  const cuentas = await cuentasDeProduccion(companyId);
  const faltan = rolesQueFaltan(renglones, cuentas);
  if (faltan.length) throw new ValidationError(`Falta asignar la cuenta de: ${faltanTxt(faltan)}.`);
  const fecha = finMes(anio, mes);
  if (await periodoCerrado(companyId, fecha)) throw new ValidationError(`${d.periodo} está cerrado en contabilidad.`);
  const res = await asentar({
    companyId, userId, evento: 'COSTO_VENTA', anio, mes, fecha,
    concepto: `Producción · costo de ventas y ajustes de lo fabricado, ${d.periodo}`,
    origenUuid: `PROD-CV-${anio}-${dos(mes)}`, regla: 'produccion_costo_venta_v1', renglones, cuentas,
  });
  return { estado: res.yaEstaba ? 'YA_ESTABA' : 'HECHA', folio: res.folio, importe: d.total };
}

// ===========================================================================
// 3. LOS PUENTES
// ===========================================================================

/** abonos − cargos de una cuenta hasta una fecha (sin borradores). */
async function saldoAcreedor(cuentaId: string, hasta: string, desde?: string, soloProduccionCierre = false) {
  const r = await query<any>(
    `SELECT COALESCE(SUM(l.abono - l.cargo), 0)::text AS s
       FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
      WHERE l.account_id = $1 AND e.estado <> 'BORRADOR' AND e.fecha <= $2::date
        AND ($3::date IS NULL OR e.fecha >= $3::date)
        AND (NOT $4::boolean OR e.id IN (SELECT entry_id FROM produccion_polizas WHERE evento = 'CIERRE_ORDEN'))`,
    [cuentaId, hasta, desde ?? null, soloProduccionCierre]);
  return centavos(redondea2(String(r.rows[0].s)));
}

/** La nomina CERRADA del mes de las personas ligadas a un recurso (percepciones). */
async function nominaReal(companyId: string, anio: number, mes: number) {
  const r = await query<any>(
    `SELECT COALESCE(SUM(rc.total_percepciones), 0)::text AS s, COUNT(DISTINCT rc.empleado_id)::int AS personas
       FROM nomina_recibos rc
       JOIN nomina_periodos np ON np.id = rc.periodo_id AND np.estatus = 'CERRADO'
      WHERE rc.company_id = $1
        AND COALESCE(np.fecha_pago, np.fecha_fin) BETWEEN $2::date AND $3::date
        AND rc.empleado_id IN (SELECT empleado_id FROM recursos
                                WHERE company_id = $1 AND tipo = 'PERSONA' AND empleado_id IS NOT NULL)`,
    [companyId, inicioMes(anio, mes), finMes(anio, mes)]);
  return { importe: pesosDeTexto(r.rows[0].s), personas: r.rows[0].personas };
}

/** Depreciacion del mes de las maquinas ligadas + facturas de energia del mes (por dias). */
async function indirectosReales(companyId: string, anio: number, mes: number) {
  const dep = await query<any>(
    `SELECT COALESCE(SUM(d.monto), 0)::text AS s FROM activo_fijo_depreciacion d
      WHERE d.company_id = $1 AND d.anio = $2 AND d.mes = $3
        AND d.activo_id IN (SELECT activo_fijo_id FROM recursos
                             WHERE company_id = $1 AND activo_fijo_id IS NOT NULL)`, [companyId, anio, mes]);
  const ene = await query<any>(
    `SELECT TO_CHAR(periodo_desde, 'YYYY-MM-DD') AS desde, TO_CHAR(periodo_hasta, 'YYYY-MM-DD') AS hasta,
            cantidad::text AS cantidad, (importe_energia + importe_demanda + otros_cargos)::text AS importe
       FROM energia_consumos
      WHERE company_id = $1 AND deleted_at IS NULL
        AND periodo_desde <= $3::date AND periodo_hasta >= $2::date`,
    [companyId, inicioMes(anio, mes), finMes(anio, mes)]);
  let energia = CERO;
  for (const f of ene.rows) {
    const t = prorratearPorDias(f.desde, f.hasta, f.cantidad, f.importe).find((x) => x.anio === anio && x.mes === mes);
    if (t) energia += centavos(redondea2(t.importe));
  }
  return { depreciacion: pesosDeTexto(dep.rows[0].s), energia: pesos(energia) };
}

/** NUMERIC como texto con cualquier numero de decimales → 2 decimales (mitad hacia arriba). */
function redondea2(s: string): string {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(s).trim());
  if (!m) throw new Error(`«${s}» no es un número.`);
  const dec = (m[3] || '').padEnd(3, '0');
  let c = BigInt(m[2]) * BigInt(100) + BigInt(dec.slice(0, 2));
  if (Number(dec[2]) >= 5) c += BigInt(1);
  return pesos(m[1] ? -c : c);
}
const pesosDeTexto = (s: string) => redondea2(String(s ?? '0'));

export async function conciliacionDelMes(companyId: string, anio: number, mes: number) {
  const ini = inicioMes(anio, mes); const fin = finMes(anio, mes);
  const cuentas = await cuentasDeProduccion(companyId);
  const term = await query<any>(`SELECT $1::date < ${HOY_MX} AS terminado`, [fin]);
  const cerrado = await periodoCerrado(companyId, fin);
  const polizas = await query<any>(
    `SELECT p.evento, e.folio, p.importe::text AS importe FROM produccion_polizas p
       JOIN journal_entries e ON e.id = p.entry_id
      WHERE p.company_id = $1 AND p.anio = $2 AND p.mes = $3 AND p.evento IN ('CONCILIA_MO','CONCILIA_IND')`,
    [companyId, anio, mes]);
  const [nom, ind] = await Promise.all([nominaReal(companyId, anio, mes), indirectosReales(companyId, anio, mes)]);

  const puente = async (p: Puente) => {
    const roles = ROLES_PUENTE[p];
    const cta = cuentas[roles.puente];
    const gasto = cuentas[roles.gasto];
    const pol = polizas.rows.find((x: any) => x.evento === (p === 'MO' ? 'CONCILIA_MO' : 'CONCILIA_IND'));
    const aplicado = cta ? await saldoAcreedor(cta.id, fin, ini, true) : CERO;
    const saldo = cta ? await saldoAcreedor(cta.id, fin) : CERO;
    const real = p === 'MO' ? centavos(nom.importe) : centavos(ind.depreciacion) + centavos(ind.energia);
    return {
      puente: p, nombre: roles.nombre,
      cuentaPuente: cta ?? null, cuentaGasto: gasto ?? null,
      faltan: [roles.puente, roles.gasto].filter((r) => !cuentas[r]).map((r) => ({ rol: r, nombre: nombreRol(r) })),
      aplicadoMes: pesos(aplicado),
      real: pesos(real),
      detalleReal: p === 'MO'
        ? { nomina: nom.importe, personas: nom.personas }
        : { depreciacion: ind.depreciacion, energia: ind.energia },
      /* Positivo: la produccion no absorbio todo lo real (tiempo ocioso, se queda
       * en el gasto). Negativo: aplico MAS de lo real; la tarifa esta alta. */
      noAbsorbido: pesos(real - aplicado),
      saldoAlCierre: pesos(saldo),
      poliza: pol ? { folio: pol.folio, importe: pol.importe } : null,
    };
  };

  return {
    anio, mes, periodo: periodoTxt(anio, mes),
    mesTerminado: term.rows[0].terminado === true, periodoCerrado: cerrado,
    puentes: [await puente('MO'), await puente('IND')],
  };
}

export async function saldarPuente(companyId: string, anio: number, mes: number, p: Puente, userId?: string) {
  if (p !== 'MO' && p !== 'IND') throw new ValidationError('El puente es MO o IND.');
  const d = await conciliacionDelMes(companyId, anio, mes);
  const x = d.puentes.find((y) => y.puente === p)!;
  if (x.poliza) return { estado: 'YA_ESTABA', folio: x.poliza.folio };
  if (!d.mesTerminado) throw new ValidationError(`${d.periodo} no ha terminado: el puente se salda con el mes completo.`);
  if (d.periodoCerrado) throw new ValidationError(`${d.periodo} está cerrado en contabilidad.`);
  if (x.faltan.length) throw new ValidationError(`Falta asignar la cuenta de: ${x.faltan.map((f) => f.nombre).join(', ')}.`);
  /* Se salda el saldo ACUMULADO, no solo lo del mes: si una orden de un mes ya
   * saldado se contabilizo tarde, su resto se recoge aqui. */
  const renglones = asientoSaldarPuente(p, x.saldoAlCierre, d.periodo);
  if (renglones.length === 0) return { estado: 'SIN_IMPORTE', motivo: `El puente de ${x.nombre} ya está en cero.` };
  const cuentas = await cuentasDeProduccion(companyId);
  const res = await asentar({
    companyId, userId, evento: p === 'MO' ? 'CONCILIA_MO' : 'CONCILIA_IND', anio, mes, fecha: finMes(anio, mes),
    concepto: `Producción · se salda el puente de ${x.nombre}, ${d.periodo}`,
    origenUuid: `PROD-CONC-${p}-${anio}-${dos(mes)}`, regla: 'produccion_puente_v1', renglones, cuentas,
  });
  return { estado: res.yaEstaba ? 'YA_ESTABA' : 'HECHA', folio: res.folio, importe: x.saldoAlCierre };
}

// ===========================================================================
// 4. EL CUADRE: poliza = orden = kardex
// ===========================================================================

export async function cuadreDelMes(companyId: string, anio: number, mes: number) {
  const ini = inicioMes(anio, mes); const fin = finMes(anio, mes);
  const cuentas = await cuentasDeProduccion(companyId);

  /* Orden por orden, las cerradas en el mes. Lo de la poliza sale de la foto;
   * lo de la orden, de sus renglones; lo del kardex, de los movimientos que
   * esos renglones dicen haber hecho. */
  const r = await query<any>(
    `SELECT o.id, o.folio, oc.material::text AS material,
            (oc.valor_subproductos + oc.valor_entregado_previo + oc.costo_ultima_entrega)::text AS terminados,
            (SELECT COALESCE(SUM(CASE WHEN c.tipo = 'CONSUMO' THEN c.costo_total ELSE -c.costo_total END), 0)
               FROM orden_consumos c WHERE c.orden_id = o.id AND c.deleted_at IS NULL)::text AS material_orden,
            (SELECT COALESCE(ROUND(SUM(CASE WHEN m.movement_type = 'PRODUCTION_OUT' THEN 1 ELSE -1 END
                                       * m.quantity * COALESCE(m.unit_cost, 0)), 2), 0)
               FROM orden_consumos c JOIN inventory_movements m ON m.id = c.movement_id
              WHERE c.orden_id = o.id AND c.deleted_at IS NULL)::text AS material_kardex,
            (SELECT COALESCE(SUM(e.costo_total), 0) FROM orden_entregas e
              WHERE e.orden_id = o.id AND e.tipo <> 'MERMA')::text AS terminados_orden,
            (SELECT COALESCE(ROUND(SUM(m.quantity * COALESCE(m.unit_cost, 0)), 2), 0)
               FROM orden_entregas e JOIN inventory_movements m ON m.id = e.movement_id
              WHERE e.orden_id = o.id AND e.tipo <> 'MERMA')::text AS terminados_kardex,
            (SELECT COUNT(*) FROM orden_entregas e WHERE e.orden_id = o.id AND e.tipo <> 'MERMA')::int AS entradas,
            je.folio AS poliza
       FROM ordenes_produccion o
       JOIN orden_costos oc ON oc.orden_id = o.id
       LEFT JOIN produccion_polizas pp ON pp.orden_id = o.id AND pp.evento = 'CIERRE_ORDEN'
       LEFT JOIN journal_entries je ON je.id = pp.entry_id
      WHERE o.company_id = $1 AND o.estado = 'CERRADA' AND o.deleted_at IS NULL
        AND (${enMexico('o.cerrada_at')})::date BETWEEN $2::date AND $3::date
      ORDER BY o.folio`, [companyId, ini, fin]);

  const ordenes = r.rows.map((x: any) => {
    const mat = [x.material, x.material_orden, x.material_kardex].map((v) => centavos(redondea2(v)));
    const ter = [x.terminados, x.terminados_orden, x.terminados_kardex].map((v) => centavos(redondea2(v)));
    /* El kardex guarda el unitario de cada entrada con 6 decimales; cantidad ×
     * unitario puede bailar un centavo por entrada. Mas que eso, no cuadra. */
    const holgura = BigInt(Math.max(1, x.entradas));
    const difTer = ter[0] - ter[2];
    return {
      id: x.id, folio: x.folio, poliza: x.poliza ?? null,
      material: { poliza: pesos(mat[0]), orden: pesos(mat[1]), kardex: pesos(mat[2]),
        cuadra: mat[0] === mat[1] && mat[1] === mat[2] },
      terminados: { poliza: pesos(ter[0]), orden: pesos(ter[1]), kardex: pesos(ter[2]),
        cuadra: ter[0] === ter[1] && (difTer < CERO ? -difTer : difTer) <= holgura },
    };
  });

  /* Lo que el kardex ya saco y la contabilidad todavia no ve: el material de
   * las ordenes que no estan cerradas. Es la diferencia ESPERADA entre el
   * kardex de materias primas y su cuenta. */
  const abiertas = await query<any>(
    `SELECT o.folio, o.estado,
            SUM(CASE WHEN c.tipo = 'CONSUMO' THEN c.costo_total ELSE -c.costo_total END)::text AS material
       FROM ordenes_produccion o JOIN orden_consumos c ON c.orden_id = o.id AND c.deleted_at IS NULL
      WHERE o.company_id = $1 AND o.estado <> 'CERRADA' AND o.deleted_at IS NULL
        AND c.created_at < ${inicioEnMexico("$2::date + INTERVAL '1 day'")}
      GROUP BY o.folio, o.estado
     HAVING SUM(CASE WHEN c.tipo = 'CONSUMO' THEN c.costo_total ELSE -c.costo_total END) <> 0
      ORDER BY o.folio`, [companyId, fin]);
  const enProceso = abiertas.rows.reduce((s: bigint, x: any) => s + centavos(redondea2(x.material)), CERO);

  const pep = cuentas.PROD_PEP ? await saldoAcreedor(cuentas.PROD_PEP.id, fin) : null;
  return {
    anio, mes, periodo: periodoTxt(anio, mes), ordenes,
    todoCuadra: ordenes.every((o: any) => o.material.cuadra && o.terminados.cuadra),
    sinPoliza: ordenes.filter((o: any) => !o.poliza).map((o: any) => o.folio),
    materialEnOrdenesAbiertas: { total: pesos(enProceso),
      ordenes: abiertas.rows.map((x: any) => ({ folio: x.folio, estado: x.estado, material: redondea2(x.material) })) },
    /* Con una poliza por orden al cerrar, producción en proceso siempre debe
     * quedar en cero: cada poliza la carga y la descarga completa. */
    saldoProduccionEnProceso: pep == null ? null : pesos(-pep),
  };
}
