/**
 * PÓLIZAS AUTOMÁTICAS DE INVERSIONES — se arman solas al cargar un estado de cuenta.
 *
 *  1. RENDIMIENTOS del periodo, una póliza por estado:
 *       cargo  banco (la cuenta contable de esa cuenta)  lo que de verdad entró
 *       cargo  ISR retenido por el banco                  lo que retuvo
 *       abono  intereses ganados                          el bruto
 *     Sirve a cualquier banco: Revolut paga el neto diario y el ISR sólo lo dice el
 *     resumen; otros traen el bruto y el ISR en renglones (ver rendimientos.ts).
 *  2. CARGOS CON IVA que el banco factura aparte (Revolut: «Redondeo en Revpoints»),
 *     una póliza por estado. Con CFDI al RFC de la empresa: comisión + IVA
 *     acreditable; si no, gasto no deducible por el total (criterio y fuentes en
 *     rendimientos.ts → armarCargosConIva).
 *  3. TRASPASOS entre la cuenta y su inversión (aportaciones y retiros): la póliza del
 *     traspaso entre cuentas propias de la conciliación, con sus dos puntas amarradas.
 *     Si la otra punta ya tiene póliza, este renglón se concilia contra ella.
 *
 * REINTENTAR NO DUPLICA: la llave (`origen_uuid`) es la cuenta y el periodo, y los
 * renglones quedan amarrados a su póliza. Si faltan cuentas, la póliza ESPERA y se
 * dice cuál; al elegirlas se arman las pendientes de toda la empresa.
 *
 * Ninguna cuenta va escrita aquí: las elige cada empresa (bancos_config y la cuenta
 * contable de cada cuenta de Tesorería).
 */
import { PoolClient } from 'pg';
import { query, transactionQuery } from '../../config/database';
import { crearPoliza } from '../accounting/polizas.service';
import { ValidationError } from '../../middleware/errorHandler';
import { contabilizarTraspaso } from './conciliacion-contable.service';
import {
  claseAutomatica, armarRendimientos, armarCargosConIva, RendimientosDeclarados, ClaseAuto,
} from './rendimientos';

export const REGLA_RENDIMIENTOS = 'tesoreria_rendimientos';
export const REGLA_CARGOS_IVA = 'tesoreria_cargos_con_iva';
export const REGLA_TRASPASO = 'tesoreria_traspaso_inversion';
export const REGLAS_AUTOMATICAS = [REGLA_RENDIMIENTOS, REGLA_CARGOS_IVA, REGLA_TRASPASO];

export interface ResultadoPoliza {
  tipo: 'rendimientos' | 'cargos_con_iva' | 'traspasos';
  estado: 'HECHA' | 'YA_ESTABA' | 'ESPERA' | 'ERROR' | 'AVISO';
  folio?: number;
  mensaje: string;
  avisos?: string[];
}

const n2 = (v: unknown) => Math.round((Number(v) || 0) * 100) / 100;
const dmy = (iso: string) => { const [a, m, d] = String(iso).slice(0, 10).split('-'); return `${d}/${m}/${a}`; };
const DIAS_ESPEJO = 5;

const DONDE_CUENTAS =
  'Contabilidad → Conciliación bancaria → botón «Cuentas de comisiones» (sección «Inversiones y cargos con IVA»)';

async function cuentaUsable(companyId: string, id: string | null | undefined): Promise<boolean> {
  if (!id) return false;
  const r = await query<any>(
    `SELECT 1 FROM accounting_accounts
      WHERE id=$1 AND company_id=$2 AND activa=true AND permite_movimientos=true`, [id, companyId]);
  return r.rows.length > 0;
}

async function periodoCerrado(companyId: string, fecha: string): Promise<boolean> {
  const r = await query<any>(
    `SELECT 1 FROM accounting_periods
      WHERE company_id=$1 AND anio=EXTRACT(YEAR FROM $2::date) AND mes=EXTRACT(MONTH FROM $2::date)
        AND estado='CERRADO'`, [companyId, fecha]);
  return r.rows.length > 0;
}

async function polizaPorLlave(companyId: string, llave: string) {
  return (await query<any>(
    `SELECT id, folio FROM journal_entries WHERE company_id=$1 AND origen_uuid=$2 LIMIT 1`,
    [companyId, llave])).rows[0] || null;
}

async function amarrar(ids: string[], polizaId: string, clasif: (id: string) => string) {
  for (const id of ids) {
    await query(
      `UPDATE bancos_movimientos SET poliza_id=$2, concil_estado='contabilizado', clasificacion=$3
        WHERE id=$1 AND poliza_id IS NULL`, [id, polizaId, clasif(id)]);
  }
}

/** Las cifras para la pantalla (sin asentar nada). */
export function clasificar<T extends { concepto?: any; referencia?: any; deposito?: any; retiro?: any }>(
  movs: T[], tipoCuenta: string,
): Array<T & { clase: ClaseAuto | null }> {
  return movs.map((m) => ({ ...m, clase: claseAutomatica(m, tipoCuenta) }));
}

// ═════════════════════════════ POR ESTADO ═════════════════════════════

export async function contabilizarAutomaticas(
  companyId: string, estadoId: string, userId?: string,
): Promise<ResultadoPoliza[]> {
  const e = (await query<any>(
    `SELECT e.id, e.cuenta_id, e.datos_extra,
            TO_CHAR(COALESCE(e.periodo_inicio, MAKE_DATE(e.anio, e.mes, 1)),'YYYY-MM-DD') AS ini,
            TO_CHAR(COALESCE(e.periodo_fin, (MAKE_DATE(e.anio, e.mes, 1) + INTERVAL '1 month - 1 day')::date),
                    'YYYY-MM-DD') AS fin,
            c.alias, c.tipo, c.cuenta_contable_id, c.banco_clave, c.banco_nombre
       FROM bancos_estados_cuenta e JOIN bancos_cuentas c ON c.id = e.cuenta_id
      WHERE e.id=$1 AND e.company_id=$2`, [estadoId, companyId])).rows[0];
  if (!e) return [];
  if (e.tipo === 'TARJETA_CREDITO') return [];

  const movs = clasificar((await query<any>(
    `SELECT id, TO_CHAR(fecha,'YYYY-MM-DD') AS fecha, concepto, referencia, deposito, retiro,
            poliza_id, concil_estado
       FROM bancos_movimientos
      WHERE estado_id=$1 AND company_id=$2 AND inferido=false
      ORDER BY orden`, [estadoId, companyId])).rows, e.tipo);
  const cfg = (await query<any>(`SELECT * FROM bancos_config WHERE company_id=$1`, [companyId])).rows[0] || {};
  const extra = e.datos_extra || {};
  const out: ResultadoPoliza[] = [];

  const r1 = await polizaRendimientos(companyId, e, movs, cfg, extra.rendimientos || null, userId);
  if (r1) out.push(r1);
  const r2 = await polizaCargosConIva(companyId, e, movs, cfg, extra.cargosConIva || null, userId);
  if (r2) out.push(r2);
  const r3 = await traspasos(companyId, e, movs, userId);
  if (r3) out.push(r3);
  return out;
}

/** Nunca tumba la carga del estado: lo que falle se dice. */
export async function contabilizarAutomaticasSinFallar(companyId: string, estadoId: string, userId?: string) {
  try { return await contabilizarAutomaticas(companyId, estadoId, userId); }
  catch (err: any) {
    return [{ tipo: 'rendimientos', estado: 'ERROR', mensaje: `No se armaron las pólizas automáticas: ${err?.message || err}` }] as ResultadoPoliza[];
  }
}

// ─────────────────────────── 1. Rendimientos ───────────────────────────

async function polizaRendimientos(
  companyId: string, e: any, movs: any[], cfg: any, declarado: RendimientosDeclarados | null, userId?: string,
): Promise<ResultadoPoliza | null> {
  const todos = movs.filter((m) => m.clase === 'rendimiento' || m.clase === 'isr_rendimiento');
  const llave = `BANCO-REND:${e.cuenta_id}:${e.ini}:${e.fin}`;
  if (!todos.length) {
    const c = armarRendimientos([], declarado);
    return c?.avisos.length ? { tipo: 'rendimientos', estado: 'AVISO', mensaje: c.avisos.join(' ') } : null;
  }
  const libres = todos.filter((m) => !m.poliza_id && m.concil_estado !== 'omitido');
  if (!libres.length) return null;   // ya asentados (aquí o a mano)
  if (libres.length < todos.length) {
    return { tipo: 'rendimientos', estado: 'AVISO', mensaje:
      'Una parte de los rendimientos de este estado ya se contabilizó a mano: la póliza automática ' +
      'no se arma para no duplicar. Termina los que faltan en la conciliación.' };
  }

  const ya = await polizaPorLlave(companyId, llave);
  if (ya) {
    await amarrar(libres.map((m) => m.id), ya.id, (id) => libres.find((m) => m.id === id)!.clase);
    return { tipo: 'rendimientos', estado: 'YA_ESTABA', folio: ya.folio,
      mensaje: `Los rendimientos ya tenían su póliza (#${ya.folio}); los renglones quedaron amarrados a ella.` };
  }

  const c = armarRendimientos(libres, declarado)!;
  const faltan: string[] = [];
  if (!e.cuenta_contable_id || !(await cuentaUsable(companyId, e.cuenta_contable_id))) {
    faltan.push(`la cuenta contable de «${e.alias}» (Tesorería → Bancos)`);
  }
  if (!(await cuentaUsable(companyId, cfg.cuenta_intereses_ganados_id))) faltan.push('la cuenta de intereses ganados');
  if (c.isr > 0 && !(await cuentaUsable(companyId, cfg.cuenta_isr_retenido_id))) faltan.push('la cuenta de ISR retenido');
  const resumen = `bruto ${c.bruto.toFixed(2)}, ISR ${c.isr.toFixed(2)}, al banco ${c.neto.toFixed(2)}`;
  if (faltan.length) {
    return { tipo: 'rendimientos', estado: 'ESPERA', avisos: c.avisos, mensaje:
      `La póliza de rendimientos (${resumen}) espera: falta ${faltan.join(' y ')}. ` +
      `Las de intereses e ISR se eligen en ${DONDE_CUENTAS}; al guardarlas se arma sola.` };
  }
  if (await periodoCerrado(companyId, e.fin)) {
    return { tipo: 'rendimientos', estado: 'ERROR', avisos: c.avisos,
      mensaje: `El periodo de ${dmy(e.fin)} está cerrado: la póliza de rendimientos (${resumen}) no se asentó.` };
  }

  const lineas: any[] = [];
  const dias = c.dias ? ` (${c.dias} día${c.dias === 1 ? '' : 's'})` : '';
  if (c.neto > 0) lineas.push({ account_id: e.cuenta_contable_id, cargo: c.neto, concepto: `Rendimientos depositados${dias}` });
  if (c.neto < 0) lineas.push({ account_id: e.cuenta_contable_id, abono: -c.neto, concepto: 'Rendimientos menos ISR' });
  if (c.isr > 0) lineas.push({ account_id: cfg.cuenta_isr_retenido_id, cargo: c.isr, concepto: 'ISR retenido por el banco' });
  lineas.push({ account_id: cfg.cuenta_intereses_ganados_id, abono: c.bruto, concepto: 'Intereses ganados (bruto)' });

  const pol = await crearPoliza(companyId, {
    tipo: 'INGRESO', fecha: e.fin,
    concepto: `Rendimientos de ${e.alias} del ${dmy(e.ini)} al ${dmy(e.fin)}`.slice(0, 180),
    origen: 'BANCO', origen_uuid: llave, regla: REGLA_RENDIMIENTOS, lineas,
  }, userId);
  await amarrar(libres.map((m) => m.id), pol.id, (id) => libres.find((m) => m.id === id)!.clase);
  return { tipo: 'rendimientos', estado: 'HECHA', folio: pol.folio, avisos: c.avisos,
    mensaje: `Póliza de rendimientos #${pol.folio}: ${resumen}.` };
}

// ─────────────────────────── 2. Cargos con IVA ───────────────────────────

async function polizaCargosConIva(
  companyId: string, e: any, movs: any[], cfg: any, declarado: any, userId?: string,
): Promise<ResultadoPoliza | null> {
  const todos = movs.filter((m) => m.clase === 'cargo_con_iva');
  if (!todos.length) return null;
  const libres = todos.filter((m) => !m.poliza_id && m.concil_estado !== 'omitido');
  if (!libres.length) return null;
  if (libres.length < todos.length) {
    return { tipo: 'cargos_con_iva', estado: 'AVISO', mensaje:
      'Una parte de los cargos con IVA ya se contabilizó a mano: la póliza automática no se arma.' };
  }
  const llave = `BANCO-CARGOSIVA:${e.cuenta_id}:${e.ini}:${e.fin}`;
  const ya = await polizaPorLlave(companyId, llave);
  if (ya) {
    await amarrar(libres.map((m) => m.id), ya.id, () => 'cargo_con_iva');
    return { tipo: 'cargos_con_iva', estado: 'YA_ESTABA', folio: ya.folio,
      mensaje: `Los cargos con IVA ya tenían su póliza (#${ya.folio}).` };
  }

  const rfc = (await query<any>(`SELECT rfc FROM companies WHERE id=$1`, [companyId])).rows[0]?.rfc || null;
  const c = armarCargosConIva(libres, declarado?.cfdi || null, rfc)!;
  const concepto = String(declarado?.concepto || 'Cargos con IVA del banco');
  const faltan: string[] = [];
  if (!e.cuenta_contable_id || !(await cuentaUsable(companyId, e.cuenta_contable_id))) {
    faltan.push(`la cuenta contable de «${e.alias}» (Tesorería → Bancos)`);
  }
  if (c.deducible) {
    if (!(await cuentaUsable(companyId, cfg.cuenta_comisiones_id))) faltan.push('la cuenta de comisiones');
    if (c.iva > 0 && !(await cuentaUsable(companyId, cfg.cuenta_iva_comisiones_id))) faltan.push('la cuenta de IVA de comisiones');
  } else if (!(await cuentaUsable(companyId, cfg.cuenta_no_deducibles_id))) {
    faltan.push('la cuenta de gastos no deducibles');
  }
  const resumen = `${c.veces} cargo(s), ${c.total.toFixed(2)} = ${c.base.toFixed(2)} + IVA ${c.iva.toFixed(2)}`;
  if (faltan.length) {
    return { tipo: 'cargos_con_iva', estado: 'ESPERA', avisos: [c.motivo], mensaje:
      `La póliza de «${concepto}» (${resumen}) espera: falta ${faltan.join(' y ')}. Se eligen en ${DONDE_CUENTAS}.` };
  }
  if (await periodoCerrado(companyId, e.fin)) {
    return { tipo: 'cargos_con_iva', estado: 'ERROR', avisos: [c.motivo],
      mensaje: `El periodo de ${dmy(e.fin)} está cerrado: la póliza de «${concepto}» no se asentó.` };
  }

  const uuid = declarado?.cfdi?.uuid || undefined;
  const lineas: any[] = c.deducible
    ? [
        { account_id: cfg.cuenta_comisiones_id, cargo: c.base, concepto, uuid_cfdi: uuid },
        ...(c.iva > 0 ? [{ account_id: cfg.cuenta_iva_comisiones_id, cargo: c.iva, concepto: 'IVA acreditable', uuid_cfdi: uuid }] : []),
        { account_id: e.cuenta_contable_id, abono: c.total, concepto },
      ]
    : [
        { account_id: cfg.cuenta_no_deducibles_id, cargo: c.total, concepto: `${concepto} (no deducible, IVA incluido)` },
        { account_id: e.cuenta_contable_id, abono: c.total, concepto },
      ];
  const pol = await crearPoliza(companyId, {
    tipo: 'EGRESO', fecha: e.fin,
    concepto: `${concepto} de ${e.alias} del ${dmy(e.ini)} al ${dmy(e.fin)}`.slice(0, 180),
    origen: 'BANCO', origen_uuid: llave, regla: REGLA_CARGOS_IVA, lineas,
  }, userId);
  await amarrar(libres.map((m) => m.id), pol.id, () => 'cargo_con_iva');
  return { tipo: 'cargos_con_iva', estado: 'HECHA', folio: pol.folio, avisos: [c.motivo],
    mensaje: `Póliza de «${concepto}» #${pol.folio}: ${resumen}${c.deducible ? '' : ', a gasto no deducible'}.` };
}

// ─────────────────────────── 3. Traspasos ───────────────────────────

async function traspasos(companyId: string, e: any, movs: any[], userId?: string): Promise<ResultadoPoliza | null> {
  const libres = movs.filter((m) => m.clase === 'traspaso_inversion' && !m.poliza_id && m.concil_estado !== 'omitido');
  if (!libres.length) return null;

  /* La otra cuenta: la del mismo banco y del otro tipo (cheques ↔ inversión). */
  const otroTipo = e.tipo === 'INVERSION' ? 'CHEQUES' : 'INVERSION';
  const otras = (await query<any>(
    `SELECT id, alias, cuenta_contable_id FROM bancos_cuentas
      WHERE company_id=$1 AND deleted_at IS NULL AND id<>$2 AND tipo=$3
        AND ((banco_clave IS NOT NULL AND banco_clave=$4) OR UPPER(banco_nombre)=UPPER($5))`,
    [companyId, e.cuenta_id, otroTipo, e.banco_clave || null, e.banco_nombre || ''])).rows;
  const nombreOtra = otroTipo === 'INVERSION' ? 'de inversión' : 'de cheques';
  if (otras.length !== 1) {
    return { tipo: 'traspasos', estado: 'ESPERA', mensaje: otras.length
      ? `${libres.length} traspaso(s) con la inversión esperan: hay ${otras.length} cuentas ${nombreOtra} de ${e.banco_nombre} y no se sabe cuál es la otra punta. Concílialos a mano.`
      : `${libres.length} traspaso(s) con la inversión esperan: da de alta en Tesorería la cuenta ${nombreOtra} de ${e.banco_nombre} y sube ahí el mismo estado.` };
  }
  const otra = otras[0];

  let nuevas = 0, amarrados = 0;
  const errores: string[] = [];
  for (const m of libres) {
    const dep = n2(m.deposito), ret = n2(m.retiro);
    const importe = dep > 0 ? dep : ret;
    /* ¿La otra punta ya tiene póliza? Entonces este renglón se concilia contra la
     * partida que esa póliza dejó en ESTA cuenta, en vez de asentar otra. */
    const espejo = e.cuenta_contable_id ? (await query<any>(
      `SELECT jl.id AS line_id, jl.entry_id
         FROM bancos_movimientos bm
         JOIN journal_lines jl ON jl.entry_id = bm.poliza_id AND jl.account_id = $5
              AND ABS(${dep > 0 ? 'jl.cargo' : 'jl.abono'} - $3::numeric) < 0.005
        WHERE bm.company_id=$1 AND bm.cuenta_id=$2 AND bm.poliza_id IS NOT NULL
          AND ABS(COALESCE(${dep > 0 ? 'bm.retiro' : 'bm.deposito'},0) - $3::numeric) < 0.005
          AND bm.fecha BETWEEN $4::date - ${DIAS_ESPEJO} AND $4::date + ${DIAS_ESPEJO}
          AND NOT EXISTS (SELECT 1 FROM bancos_movimientos x WHERE x.conciliado_line_id = jl.id)
          AND NOT EXISTS (SELECT 1 FROM bancos_conciliacion_lineas cl WHERE cl.line_id = jl.id)
          AND NOT EXISTS (SELECT 1 FROM bancos_movimientos x
                           WHERE x.poliza_id = jl.entry_id AND x.cuenta_id = $6 AND x.id <> $7)
        ORDER BY ABS(bm.fecha - $4::date) LIMIT 1`,
      [companyId, otra.id, importe, m.fecha, e.cuenta_contable_id, e.cuenta_id, m.id])).rows[0] : null;
    if (espejo) {
      const grupo = (await query<{ id: string }>('SELECT gen_random_uuid() AS id')).rows[0].id;
      await query(
        `UPDATE bancos_movimientos
            SET concil_estado='conciliado', poliza_id=$2, conciliado_line_id=$3,
                conciliado_grupo_id=$4, clasificacion='traspaso'
          WHERE id=$1 AND poliza_id IS NULL`, [m.id, espejo.entry_id, espejo.line_id, grupo]);
      await query(
        `INSERT INTO bancos_conciliacion_lineas (company_id, grupo_id, line_id, entry_id)
         VALUES ($1,$2,$3,$4) ON CONFLICT (company_id, line_id) DO NOTHING`,
        [companyId, grupo, espejo.line_id, espejo.entry_id]);
      amarrados++;
      continue;
    }
    const r = await contabilizarTraspaso(companyId, m.id, otra.id, userId, { regla: REGLA_TRASPASO });
    if ('ok' in r) nuevas++;
    else errores.push(`${dmy(m.fecha)} ${importe.toFixed(2)}: ${r.error}`);
  }
  const partes = [
    nuevas ? `${nuevas} póliza(s) de traspaso nuevas` : '',
    amarrados ? `${amarrados} amarrado(s) a la póliza que ya tenía la otra punta` : '',
  ].filter(Boolean);
  return {
    tipo: 'traspasos',
    estado: errores.length ? (partes.length ? 'AVISO' : 'ESPERA') : 'HECHA',
    mensaje: `Traspasos con «${otra.alias}»: ${partes.join(', ') || 'ninguno asentado'}.`,
    avisos: errores.slice(0, 5),
  };
}

// ═════════════════════════ AL VOLVER A SUBIR UN ESTADO ═════════════════════════

/**
 * Antes de reemplazar un estado (se borran sus movimientos en cascada), se sueltan las
 * pólizas que armó la carga automática, para que la nueva carga las vuelva a armar
 * con las cifras nuevas. Sólo las automáticas y sólo en periodo abierto; una de
 * periodo cerrado se queda y la nueva carga se amarra a ella (misma llave).
 */
export async function soltarAutomaticas(client: PoolClient, companyId: string, estadoIds: string[]): Promise<string[]> {
  if (!estadoIds.length) return [];
  const avisos: string[] = [];
  const pols = (await transactionQuery<any>(client,
    `SELECT DISTINCT je.id, je.folio, je.tipo, TO_CHAR(je.fecha,'YYYY-MM-DD') AS fecha,
            EXISTS (SELECT 1 FROM accounting_periods p
                     WHERE p.company_id = je.company_id AND p.estado='CERRADO'
                       AND p.anio = EXTRACT(YEAR FROM je.fecha) AND p.mes = EXTRACT(MONTH FROM je.fecha)) AS cerrado
       FROM bancos_movimientos bm
       JOIN journal_entries je ON je.id = bm.poliza_id
      WHERE bm.company_id=$1 AND bm.estado_id = ANY($2::uuid[])
        AND je.regla = ANY($3::text[])
        AND (je.origen_uuid LIKE 'BANCO-REND:%' OR je.origen_uuid LIKE 'BANCO-CARGOSIVA:%'
             OR je.origen_uuid = 'BANCO:' || bm.id::text)`,
    [companyId, estadoIds, REGLAS_AUTOMATICAS])).rows;
  for (const p of pols) {
    if (p.cerrado) {
      avisos.push(`La póliza ${p.tipo} #${p.folio} (${dmy(p.fecha)}) es de un periodo cerrado: se queda como está.`);
      continue;
    }
    /* La otra punta de un traspaso queda libre otra vez, no «conciliada» contra nada. */
    await transactionQuery(client,
      `UPDATE bancos_movimientos
          SET poliza_id=NULL, conciliado_line_id=NULL, conciliado_grupo_id=NULL,
              concil_estado='pendiente', clasificacion=NULL
        WHERE company_id=$1 AND poliza_id=$2 AND NOT (estado_id = ANY($3::uuid[]))`,
      [companyId, p.id, estadoIds]);
    await transactionQuery(client, `DELETE FROM bancos_conciliacion_lineas WHERE company_id=$1 AND entry_id=$2`, [companyId, p.id]);
    await transactionQuery(client, `DELETE FROM journal_lines WHERE entry_id=$1`, [p.id]);
    await transactionQuery(client, `DELETE FROM journal_entries WHERE id=$1 AND company_id=$2`, [p.id, companyId]);
  }
  /* Un renglón que sólo estaba CONCILIADO contra la póliza de la otra punta deja su
   * cotejo: si no, la partida queda «ocupada» por un renglón que ya no existe. */
  await transactionQuery(client,
    `DELETE FROM bancos_conciliacion_lineas cl
      USING bancos_movimientos bm
      WHERE bm.company_id=$1 AND bm.estado_id = ANY($2::uuid[])
        AND bm.concil_estado='conciliado' AND bm.conciliado_grupo_id = cl.grupo_id
        AND bm.clasificacion='traspaso'`,
    [companyId, estadoIds]);
  return avisos;
}

// ═════════════════════════ LAS CUENTAS (una vez por empresa) ═════════════════════════

/** Elegir (o quitar) las cuentas de intereses ganados, ISR retenido y no deducibles. */
export async function setCuentasInversion(
  companyId: string,
  c: { interesesGanadosId?: string | null; isrRetenidoId?: string | null; noDeduciblesId?: string | null },
) {
  for (const id of [c.interesesGanadosId, c.isrRetenidoId, c.noDeduciblesId]) {
    if (id && !(await cuentaUsable(companyId, id))) {
      throw new ValidationError('Una de las cuentas elegidas no existe en esta empresa o no acepta movimientos.');
    }
  }
  await query(
    `INSERT INTO bancos_config (company_id, cuenta_intereses_ganados_id, cuenta_isr_retenido_id, cuenta_no_deducibles_id)
     VALUES ($1,$2,$3,$4)
     ON CONFLICT (company_id) DO UPDATE SET
       cuenta_intereses_ganados_id = EXCLUDED.cuenta_intereses_ganados_id,
       cuenta_isr_retenido_id = EXCLUDED.cuenta_isr_retenido_id,
       cuenta_no_deducibles_id = EXCLUDED.cuenta_no_deducibles_id,
       updated_at = NOW()`,
    [companyId, c.interesesGanadosId || null, c.isrRetenidoId || null, c.noDeduciblesId || null]);
}

// ═════════════════════════ PENDIENTES DE LA EMPRESA ═════════════════════════

/** Al elegir las cuentas: se arman las pólizas que esperaban, en toda la empresa. */
export async function contabilizarPendientesEmpresa(companyId: string, userId?: string) {
  const estados = (await query<any>(
    `SELECT DISTINCT bm.estado_id
       FROM bancos_movimientos bm
       JOIN bancos_cuentas c ON c.id = bm.cuenta_id AND c.tipo <> 'TARJETA_CREDITO'
      WHERE bm.company_id=$1 AND bm.poliza_id IS NULL AND bm.inferido=false
        AND bm.concil_estado <> 'omitido'
        AND bm.concepto ~* '(RENDIM|INTER[EÉ]S|ISR|RETEN|REVPOINTS|INVERSI|APORTACI|RETIRO A LA CUENTA|DINERO GENERADO)'`,
    [companyId])).rows;
  let hechas = 0, esperan = 0;
  const detalle: Array<{ estadoId: string; resultados: ResultadoPoliza[] }> = [];
  for (const { estado_id } of estados) {
    const rs = await contabilizarAutomaticasSinFallar(companyId, estado_id, userId);
    hechas += rs.filter((r) => r.estado === 'HECHA').length;
    esperan += rs.filter((r) => r.estado === 'ESPERA').length;
    if (rs.length) detalle.push({ estadoId: estado_id, resultados: rs });
  }
  return { revisados: estados.length, hechas, esperan, detalle };
}
