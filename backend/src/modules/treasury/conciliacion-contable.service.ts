/**
 * Conciliación banco → contabilidad.
 *
 * La contabilidad se arma CUADRANDO el estado de cuenta contra los XML: cada
 * movimiento del banco se casa con su comprobante (por importe y fecha) y genera
 * una póliza banco↔contraparte. Lo que el banco cobra o paga por su cuenta
 * (comisiones y su IVA) va a cuentas fijas que la empresa elige una sola vez.
 *
 * Reglas del match (las pidió el usuario):
 *  - Fecha del comprobante dentro de ±2 días del movimiento.
 *  - Importe igual; si difiere hasta ±10 centavos se SUGIERE (el usuario confirma);
 *    exacto (≤ ½ centavo) se marca listo. Más de 10 centavos no es match.
 *  - Depósito → comprobante EMITIDO (cobro a cliente). Retiro → RECIBIDO (pago a
 *    proveedor). Un concepto de comisión (o su IVA) no busca XML: va a su cuenta fija.
 */
import { query } from '../../config/database';
import { crearPoliza } from '../accounting/polizas.service';
import { conceptosConCuenta } from '../nomina/conceptos-cuenta.service';
import { resolverOCrearSubcuentaTercero } from '../accounting/catalogo-terceros.service';
import { reporteTablaPdf } from '../../utils/reporte-pdf';
import { ALGORITMO_COTEJO, CRITERIOS_COTEJO, metodoPorDiferencia, registrarHistorial } from './conciliacion-historial';

const round2 = (n: any) => Math.round((Number(n) || 0) * 100) / 100;
const TOL = 0.10;             // ±10 centavos: dentro de esto se pregunta
const EXACTO = 0.005;         // ≤ ½ centavo: se da por bueno solo
const DIA = 86_400_000;

const esComisionTxt = (c: string) => /COMIS/i.test(c || '');
const esIvaTxt = (c: string) =>
  /\bI\.?\s?V\.?\s?A\.?\b/i.test(c || '') || /IMPUESTO AL VALOR/i.test(c || '');

/* ── Cuentas fijas de comisiones (una vez por empresa) ─────────────────────── */
export async function getConfig(companyId: string) {
  const r = await query<any>(
    `SELECT bc.cuenta_comisiones_id, bc.cuenta_iva_comisiones_id, bc.cuenta_intereses_id,
            bc.cuenta_intereses_ganados_id, bc.cuenta_isr_retenido_id, bc.cuenta_no_deducibles_id,
            cc.codigo AS comisiones_codigo, cc.nombre AS comisiones_nombre,
            ci.codigo AS iva_codigo, ci.nombre AS iva_nombre,
            cn.codigo AS intereses_codigo, cn.nombre AS intereses_nombre
       FROM bancos_config bc
       LEFT JOIN accounting_accounts cc ON cc.id = bc.cuenta_comisiones_id
       LEFT JOIN accounting_accounts ci ON ci.id = bc.cuenta_iva_comisiones_id
       LEFT JOIN accounting_accounts cn ON cn.id = bc.cuenta_intereses_id
      WHERE bc.company_id=$1`, [companyId]);
  const x = r.rows[0] || {};
  return {
    cuentaComisionesId: x.cuenta_comisiones_id || null,
    cuentaIvaComisionesId: x.cuenta_iva_comisiones_id || null,
    cuentaInteresesId: x.cuenta_intereses_id || null,
    comisionesCodigo: x.comisiones_codigo || null,
    comisionesNombre: x.comisiones_nombre || null,
    ivaCodigo: x.iva_codigo || null,
    ivaNombre: x.iva_nombre || null,
    interesesCodigo: x.intereses_codigo || null,
    interesesNombre: x.intereses_nombre || null,
    /* Pólizas automáticas de inversiones (polizas-inversion.service.ts). */
    cuentaInteresesGanadosId: x.cuenta_intereses_ganados_id || null,
    cuentaIsrRetenidoId: x.cuenta_isr_retenido_id || null,
    cuentaNoDeduciblesId: x.cuenta_no_deducibles_id || null,
  };
}

export async function setCuentasComisiones(
  companyId: string, comisionesId: string | null, ivaId: string | null,
  interesesId?: string | null,
) {
  await query(
    `INSERT INTO bancos_config (company_id, cuenta_comisiones_id, cuenta_iva_comisiones_id, cuenta_intereses_id)
     VALUES ($1,$2,$3,$4)
     ON CONFLICT (company_id) DO UPDATE SET
       cuenta_comisiones_id = EXCLUDED.cuenta_comisiones_id,
       cuenta_iva_comisiones_id = EXCLUDED.cuenta_iva_comisiones_id,
       cuenta_intereses_id = COALESCE(EXCLUDED.cuenta_intereses_id, bancos_config.cuenta_intereses_id),
       updated_at=NOW()`,
    [companyId, comisionesId || null, ivaId || null, interesesId ?? null]);
  return getConfig(companyId);
}

/* ── Sugerir: analiza todos los movimientos de un estado y les pone su match ── */
export async function sugerir(companyId: string, estadoId: string) {
  const est = await query<any>(
    `SELECT e.id, e.cuenta_id, bc.tipo
       FROM bancos_estados_cuenta e JOIN bancos_cuentas bc ON bc.id = e.cuenta_id
      WHERE e.id=$1 AND e.company_id=$2`,
    [estadoId, companyId]);
  if (!est.rows[0]) return { error: 'no se encontró el estado de cuenta' };
  const esTarjeta = est.rows[0].tipo === 'TARJETA_CREDITO';

  const movs = (await query<any>(
    `SELECT id, fecha, concepto, retiro, deposito, poliza_id, concil_estado
       FROM bancos_movimientos
      WHERE company_id=$1 AND estado_id=$2 AND inferido=false
      ORDER BY orden, fecha`, [companyId, estadoId])).rows;
  if (!movs.length) return { revisados: 0, sugeridos: 0, confirmados: 0, comisiones: 0, otros: 0 };

  const tiempos = movs.map((m: any) => new Date(m.fecha).getTime()).filter((t: number) => !isNaN(t));
  const desde = new Date(Math.min(...tiempos) - 2 * DIA).toISOString().slice(0, 10);
  const hasta = new Date(Math.max(...tiempos) + 2 * DIA).toISOString().slice(0, 10);

  const cargar = async (direccion: 'emitidos' | 'recibidos') => (await query<any>(
    `SELECT uuid, total, fecha_emision::date AS fecha
       FROM cfdi_recibidos
      WHERE company_id=$1 AND direccion=$2 AND tipo_comprobante='I'
        AND (estado_sat IS NULL OR estado_sat<>'Cancelado') AND total IS NOT NULL
        AND fecha_emision::date BETWEEN $3 AND $4`, [companyId, direccion, desde, hasta])).rows;
  const emit = await cargar('emitidos');
  const recib = await cargar('recibidos');

  // No re-usar un XML ya amarrado a un movimiento contabilizado.
  const usados = new Set<string>((await query<any>(
    `SELECT DISTINCT cfdi_uuid FROM bancos_movimientos
      WHERE company_id=$1 AND cfdi_uuid IS NOT NULL AND poliza_id IS NOT NULL`, [companyId]))
    .rows.map((r: any) => String(r.cfdi_uuid)));

  const matchear = (monto: number, fechaMov: Date, cands: any[]) => {
    let best: any = null, bestDiff = Infinity, bestDia = Infinity;
    for (const c of cands) {
      if (usados.has(c.uuid)) continue;
      const diff = Math.abs(round2(c.total) - round2(monto));
      if (diff > TOL) continue;
      const dd = Math.abs(fechaMov.getTime() - new Date(c.fecha).getTime()) / DIA;
      if (dd > 2) continue;
      if (diff < bestDiff - 1e-4 || (Math.abs(diff - bestDiff) < 1e-4 && dd < bestDia)) {
        best = c; bestDiff = diff; bestDia = dd;
      }
    }
    return best ? { uuid: best.uuid, diff: round2(bestDiff) } : null;
  };

  let sugeridos = 0, confirmados = 0, comisiones = 0, otros = 0;
  for (const m of movs) {
    if (m.poliza_id || m.concil_estado === 'omitido') continue;   // ya cerrado por el usuario
    const fecha = new Date(m.fecha);
    const dep = round2(m.deposito), ret = round2(m.retiro);
    let clasificacion = 'otro', cfdi: string | null = null, estado = 'pendiente', diff: number | null = null;

    if (esTarjeta) {
      /* Tarjeta (pasivo): deposito = CARGO (compra) · retiro = ABONO (pago). */
      if (/INTER[EÉ]S/i.test(m.concepto)) { clasificacion = 'interes_tarjeta'; estado = 'confirmado'; comisiones++; }
      else if (esComisionTxt(m.concepto)) { clasificacion = esIvaTxt(m.concepto) ? 'iva_comision' : 'comision'; estado = 'confirmado'; comisiones++; }
      else if (dep > 0) {
        // Una compra: se casa con el CFDI del PROVEEDOR (lo pagó la tarjeta).
        const hit = matchear(dep, fecha, recib);
        if (hit) { clasificacion = 'compra_tarjeta'; cfdi = hit.uuid; diff = hit.diff; usados.add(hit.uuid); estado = hit.diff <= EXACTO ? 'confirmado' : 'sugerido'; estado === 'confirmado' ? confirmados++ : sugeridos++; }
        else { clasificacion = 'compra_tarjeta'; otros++; }   // sin CFDI: irá a la cuenta de gastos elegida
      }
      else if (ret > 0) { clasificacion = 'pago_tarjeta'; estado = 'confirmado'; otros++; }   // se concilia contra el banco
      else { otros++; }
    } else if (esComisionTxt(m.concepto)) {
      clasificacion = esIvaTxt(m.concepto) ? 'iva_comision' : 'comision';
      estado = 'confirmado'; comisiones++;
    } else if (dep > 0) {
      const hit = matchear(dep, fecha, emit);
      if (hit) { clasificacion = 'cobro'; cfdi = hit.uuid; diff = hit.diff; usados.add(hit.uuid); estado = hit.diff <= EXACTO ? 'confirmado' : 'sugerido'; estado === 'confirmado' ? confirmados++ : sugeridos++; }
      else { otros++; }
    } else if (ret > 0) {
      const hit = matchear(ret, fecha, recib);
      if (hit) { clasificacion = 'pago'; cfdi = hit.uuid; diff = hit.diff; usados.add(hit.uuid); estado = hit.diff <= EXACTO ? 'confirmado' : 'sugerido'; estado === 'confirmado' ? confirmados++ : sugeridos++; }
      else { otros++; }
    } else { otros++; }

    await query(
      `UPDATE bancos_movimientos SET clasificacion=$2, cfdi_uuid=$3, concil_estado=$4, concil_diff=$5
        WHERE id=$1`, [m.id, clasificacion, cfdi, estado, diff]);
  }
  return { revisados: movs.length, sugeridos, confirmados, comisiones, otros };
}

/* ── Los movimientos de un estado, con su match y su póliza (para la pantalla) ─ */
export async function listarMovimientos(companyId: string, estadoId: string) {
  return (await query<any>(
    `SELECT bm.id, bm.fecha, bm.concepto, bm.retiro, bm.deposito, bm.saldo,
            bm.clasificacion, bm.cfdi_uuid, bm.concil_estado, bm.concil_diff,
            bm.poliza_id, bm.contra_cuenta_id, bm.rfc_contraparte,
            bm.duda, bm.doc_pendiente, bm.concil_metodo, bm.concil_algoritmo,
            cf.rfc_emisor, cf.nombre_emisor, cf.rfc_receptor, cf.nombre_receptor,
            cf.total AS cfdi_total, cf.fecha_emision::date AS cfdi_fecha,
            je.folio AS poliza_folio, ca.codigo AS contra_codigo, ca.nombre AS contra_nombre
       FROM bancos_movimientos bm
       LEFT JOIN cfdi_recibidos cf ON cf.company_id=bm.company_id AND cf.uuid=bm.cfdi_uuid
       LEFT JOIN journal_entries je ON je.id = bm.poliza_id
       LEFT JOIN accounting_accounts ca ON ca.id = bm.contra_cuenta_id
      WHERE bm.company_id=$1 AND bm.estado_id=$2 AND bm.inferido=false
      ORDER BY bm.orden, bm.fecha`, [companyId, estadoId])).rows;
}

/* ── Marcar a mano: confirmar un sugerido, omitir, cambiar clasificación/contra ─ */
export async function marcar(
  companyId: string, movId: string,
  d: { clasificacion?: string; cfdiUuid?: string | null; concilEstado?: string; contraCuentaId?: string | null },
) {
  const campos: string[] = []; const args: any[] = [movId, companyId];
  const set = (c: string, v: any) => { args.push(v); campos.push(`${c}=$${args.length}`); };
  if (d.clasificacion !== undefined) set('clasificacion', d.clasificacion);
  if (d.cfdiUuid !== undefined) set('cfdi_uuid', d.cfdiUuid);
  if (d.concilEstado !== undefined) set('concil_estado', d.concilEstado);
  if (d.contraCuentaId !== undefined) set('contra_cuenta_id', d.contraCuentaId);
  if (!campos.length) return { error: 'nada que cambiar' };
  await query(
    `UPDATE bancos_movimientos SET ${campos.join(', ')}
      WHERE id=$1 AND company_id=$2 AND poliza_id IS NULL`, args);
  return { ok: true };
}

/* ── Contabilizar un movimiento de TARJETA (pasivo) ──────────────────────────
 * Compra → cargo a gasto (+ IVA acreditable si hay CFDI) / ABONO a la tarjeta.
 * Interés/comisión/IVA → su cuenta fija / ABONO a la tarjeta.
 * Pago → NO se asienta aquí: se concilia contra la póliza del banco. */
async function contabilizarTarjeta(
  companyId: string, m: any, tarjetaId: string, dep: number, ret: number,
  opts: { contraCuentaId?: string } | undefined, userId?: string,
): Promise<{ ok: true; folio: number } | { yaContabilizado: true } | { error: string }> {
  const fecha = m.fecha_ymd || String(m.fecha).slice(0, 10);
  const concepto = (m.concepto || 'Movimiento tarjeta').toString().slice(0, 180);
  const cfg = await getConfig(companyId);
  const clas = m.clasificacion;
  const lineas: any[] = [];
  const abonarTarjeta = (monto: number, uuid?: string | null) =>
    lineas.push({ account_id: tarjetaId, abono: monto, concepto, uuid_cfdi: uuid || undefined });

  /* Un PAGO (retiro > 0) no se asienta desde la tarjeta: sale del banco. */
  if (clas === 'pago_tarjeta' || (ret > 0 && dep <= 0)) {
    return { error: 'El pago de la tarjeta se contabiliza desde el estado del BANCO (ahí sale como retiro y abona al banco). Aquí sólo se concilia contra esa póliza con «Cotejar con el libro».' };
  }
  if (clas === 'interes_tarjeta') {
    if (!cfg.cuentaInteresesId) return { error: 'elige la cuenta de intereses de tarjeta (en «Cuentas de comisiones e intereses»)' };
    lineas.push({ account_id: cfg.cuentaInteresesId, cargo: dep, concepto });
    abonarTarjeta(dep);
  } else if (clas === 'comision') {
    if (!cfg.cuentaComisionesId) return { error: 'elige la cuenta de comisiones' };
    lineas.push({ account_id: cfg.cuentaComisionesId, cargo: dep, concepto });
    abonarTarjeta(dep);
  } else if (clas === 'iva_comision') {
    if (!cfg.cuentaIvaComisionesId) return { error: 'elige la cuenta de IVA de comisiones' };
    lineas.push({ account_id: cfg.cuentaIvaComisionesId, cargo: dep, concepto });
    abonarTarjeta(dep);
  } else {
    /* Compra: al gasto elegido (o el default de la tarjeta), con IVA acreditable
     * si el CFDI lo trae. El abono va SIEMPRE a la tarjeta (sube el adeudo). */
    const gastoId = opts?.contraCuentaId || m.contra_cuenta_id || m.cuenta_gastos_id;
    if (!gastoId) return { error: 'elige la cuenta de gasto de esta compra (o define la «cuenta de gastos» por defecto de la tarjeta)' };
    if (m.cfdi_uuid) {
      const c = (await query<any>(`SELECT subtotal, descuento, total FROM cfdi_recibidos WHERE company_id=$1 AND uuid=$2 LIMIT 1`, [companyId, m.cfdi_uuid])).rows[0];
      const total = round2(c?.total ?? dep);
      const neto = round2((Number(c?.subtotal) || 0) - (Number(c?.descuento) || 0));
      const iva = round2(total - neto);
      const ivaAcct = iva > 0 ? (await query<any>(`SELECT id FROM accounting_accounts WHERE company_id=$1 AND permite_movimientos AND codigo_agrupador IN ('119.01','119') ORDER BY codigo_agrupador DESC LIMIT 1`, [companyId])).rows[0] : null;
      if (neto > 0 && iva > 0 && ivaAcct) {
        lineas.push({ account_id: gastoId, cargo: neto, concepto, uuid_cfdi: m.cfdi_uuid });
        lineas.push({ account_id: ivaAcct.id, cargo: iva, concepto: 'IVA acreditable', uuid_cfdi: m.cfdi_uuid });
        abonarTarjeta(round2(neto + iva), m.cfdi_uuid);
      } else {
        lineas.push({ account_id: gastoId, cargo: total, concepto, uuid_cfdi: m.cfdi_uuid });
        abonarTarjeta(total, m.cfdi_uuid);
      }
    } else {
      lineas.push({ account_id: gastoId, cargo: dep, concepto });
      abonarTarjeta(dep);
    }
  }

  /* Idempotencia: una compra con CFDI usa el UUID (si el módulo de compras ya la
   * asentó, choca y se avisa); lo demás, la clave del movimiento. */
  const origenUuid = m.cfdi_uuid && clas === 'compra_tarjeta' ? m.cfdi_uuid : `TARJETA:${m.id}`;
  try {
    const pol = await crearPoliza(companyId, {
      tipo: 'EGRESO', fecha, concepto, origen: 'BANCO', origen_uuid: origenUuid, regla: 'tarjeta_credito', lineas,
    } as any, userId);
    await query(`UPDATE bancos_movimientos SET poliza_id=$2, concil_estado='contabilizado' WHERE id=$1`, [m.id, pol.id]);
    return { ok: true, folio: pol.folio };
  } catch (e: any) {
    if (e?.code === '23505' || /ya existe una p[oó]liza con ese UUID/i.test(e?.message || '')) {
      return { error: 'Esta compra ya está contabilizada (su CFDI ya tiene póliza, seguramente del módulo de compras). No se vuelve a asentar: concíliala contra el pasivo con «Cotejar con el libro».' };
    }
    return { error: (e?.message || 'no se pudo contabilizar').toString().slice(0, 180) };
  }
}

/** Un renglón del desglose: la cuenta y el lado al que va parte del movimiento. */
export type RenglonDesglose = {
  accountId: string; cargo?: number; abono?: number; concepto?: string;
};

/**
 * UN movimiento del banco repartido entre VARIAS cuentas, en una sola póliza.
 *
 * El caso que lo pidió: «4 NOV PAGO DE IMPUESTOS FOLIO 311070», un retiro de
 * $14,571.00 que por dentro son el ISR retenido, el IVA y las demás
 * contribuciones del mes. «Cuenta directa» sólo sabe mandar el total a una
 * cuenta, así que ese retiro no tenía forma de asentarse desde aquí: había que
 * capturarlo a mano en el libro diario y después volver a conciliarlo.
 *
 * El renglón del banco lo pone el sistema y no se negocia —es el dinero que ya
 * se movió, por el importe exacto que trae el estado de cuenta—. Los demás los
 * escribe el usuario, y la póliza nace sólo si CUADRA. Ese cuadre no es un
 * capricho de la pantalla: la base tiene un trigger que rechaza una póliza
 * descuadrada, y su error de Postgres no le dice nada a nadie.
 *
 * Se guarda con el MISMO `origen_uuid` que la póliza de un movimiento normal
 * (`BANCO:<movId>`), para no abrir una segunda forma de llegar al mismo estado:
 * sigue siendo una póliza por movimiento, y «deshacer» la trata igual.
 */
async function contabilizarDesglose(
  companyId: string,
  m: any,
  bankId: string,
  dep: number,
  ret: number,
  esTarjeta: boolean,
  opts: { desglose?: RenglonDesglose[]; fecha?: string; concepto?: string },
  userId?: string,
): Promise<{ ok: true; folio: number } | { error: string }> {
  const renglones = opts.desglose || [];
  if (dep <= 0 && ret <= 0) return { error: 'el movimiento no tiene importe' };

  const fecha = opts.fecha || m.fecha_ymd || String(m.fecha).slice(0, 10);
  const concepto = (opts.concepto || m.concepto || 'Movimiento bancario').toString().slice(0, 180);

  /* En el banco (activo) el depósito CARGA y el retiro ABONA. En una tarjeta
   * (pasivo) es al revés: la compra abona el adeudo y el pago lo carga. */
  const ladoBanco = (esDeposito: boolean) =>
    (esDeposito ? !esTarjeta : esTarjeta) ? 'cargo' : 'abono';

  const lineas: any[] = [];
  const delBanco: any = { account_id: bankId, concepto };
  if (m.cfdi_uuid) delBanco.uuid_cfdi = m.cfdi_uuid;
  delBanco[ladoBanco(dep > 0)] = dep > 0 ? dep : ret;
  lineas.push(delBanco);

  for (const r of renglones) {
    if (!r.accountId) return { error: 'hay un renglón del desglose sin cuenta' };
    const cargo = round2(r.cargo);
    const abono = round2(r.abono);
    if (cargo <= 0 && abono <= 0) return { error: 'hay un renglón del desglose en cero' };
    if (cargo > 0 && abono > 0) return { error: 'un renglón no puede llevar cargo y abono a la vez' };
    if (r.accountId === bankId) {
      /* Repetir la cuenta del banco cuadraría la póliza sin mover nada y dejaría
       * el estado de cuenta conciliado contra sí mismo. */
      return { error: 'un renglón del desglose no puede ir a la misma cuenta del banco' };
    }
    lineas.push({
      account_id: r.accountId, cargo, abono,
      concepto: (r.concepto || concepto).toString().slice(0, 180),
    });
  }

  const sumaCargo = round2(lineas.reduce((a, l) => a + Number(l.cargo || 0), 0));
  const sumaAbono = round2(lineas.reduce((a, l) => a + Number(l.abono || 0), 0));
  if (Math.abs(sumaCargo - sumaAbono) > EXACTO) {
    const dif = round2(sumaCargo - sumaAbono);
    return {
      error: `el desglose no cuadra: cargos ${sumaCargo.toFixed(2)} contra abonos ` +
             `${sumaAbono.toFixed(2)}. Faltan ${Math.abs(dif).toFixed(2)} ` +
             `${dif > 0 ? 'de abono' : 'de cargo'}`,
    };
  }

  try {
    const pol = await crearPoliza(companyId, {
      tipo: 'DIARIO', fecha, concepto,
      origen: 'BANCO', origen_uuid: `BANCO:${m.id}`, regla: 'conciliacion_desglose', lineas,
    } as any, userId);
    await query(
      `UPDATE bancos_movimientos SET poliza_id=$2, concil_estado='contabilizado' WHERE id=$1`,
      [m.id, pol.id]);
    return { ok: true, folio: pol.folio };
  } catch (e: any) {
    return { error: (e?.message || 'no se pudo contabilizar el desglose').toString().slice(0, 200) };
  }
}

/* ── Contabilizar un movimiento: genera la póliza banco↔contraparte ───────────
 *
 * `contraCuentaId` es el caso simple: TODO el movimiento contra UNA cuenta.
 * `desglose` es el caso que no cabía: un solo retiro que se reparte entre VARIAS
 * cuentas —un pago de impuestos con su ISR, su IVA y sus retenciones— y que
 * antes obligaba a asentarlo a mano en el libro diario o a pasar por la póliza
 * del remanente, que está pensada para juntar movimientos, no para partir uno.
 */
export async function contabilizar(
  companyId: string, movId: string,
  opts?: {
    contraCuentaId?: string;
    desglose?: RenglonDesglose[];
    fecha?: string;
    concepto?: string;
  },
  userId?: string,
): Promise<{ ok: true; folio: number } | { yaContabilizado: true } | { error: string }> {
  const m = (await query<any>(
    `SELECT bm.*, TO_CHAR(bm.fecha,'YYYY-MM-DD') AS fecha_ymd,
            bc.cuenta_contable_id AS banco_cuenta_id, bc.tipo AS cuenta_tipo,
            bc.cuenta_gastos_id
       FROM bancos_movimientos bm
       JOIN bancos_cuentas bc ON bc.id = bm.cuenta_id
      WHERE bm.id=$1 AND bm.company_id=$2`, [movId, companyId])).rows[0];
  if (!m) return { error: 'no se encontró el movimiento' };
  if (m.poliza_id) return { yaContabilizado: true };
  // Candado anti-duplicado de BANCO: si ESE MISMO CFDI ya se contabilizó desde OTRO
  // movimiento del banco (su cobro/pago ya abonó/cargó la 102), no se vuelve a asentar
  // —sería doble movimiento bancario—. El usuario lo concilia con «Cotejar con el libro».
  if (m.cfdi_uuid && ['cobro', 'pago', 'compra_tarjeta'].includes(m.clasificacion)) {
    const dup = (await query<any>(
      `SELECT 1 FROM bancos_movimientos
        WHERE company_id=$1 AND cfdi_uuid=$2 AND poliza_id IS NOT NULL AND id<>$3 LIMIT 1`,
      [companyId, m.cfdi_uuid, movId])).rows[0];
    if (dup) return { error: 'este CFDI ya se contabilizó desde otro movimiento del banco; no se duplica (concílialo con «Cotejar con el libro»)' };
  }
  const esTarjeta = m.cuenta_tipo === 'TARJETA_CREDITO';
  if (!m.banco_cuenta_id) return { error: esTarjeta
    ? 'define la cuenta de PASIVO (201/205-xx) de la tarjeta antes de contabilizar'
    : 'define la cuenta contable (102-xx) de esta cuenta bancaria antes de contabilizar' };

  const dep = round2(m.deposito), ret = round2(m.retiro);
  const bankId = m.banco_cuenta_id;

  /* ── UN MOVIMIENTO REPARTIDO ENTRE VARIAS CUENTAS ──────────────────────────
   *
   * Va ANTES de que el camino se bifurque (tarjeta / cobro / pago / comisión)
   * porque es una instrucción explícita de quien está mirando el movimiento, y
   * gana sobre la regla automática: si alguien se tomó la molestia de escribir
   * los renglones, es que la regla no servía para ese retiro.
   *
   * El lado del banco sale solo y NO se toca —es el dinero que ya se movió—; el
   * resto lo pone el usuario y la póliza tiene que cuadrar. El UUID del CFDI,
   * si lo hay, viaja en el renglón del banco para no romper la liga
   * documento↔póliza que el resto del módulo da por hecha. */
  if (opts?.desglose?.length) {
    return contabilizarDesglose(companyId, m, bankId, dep, ret, esTarjeta, opts, userId);
  }

  /* ── TARJETA DE CRÉDITO (pasivo): deposito = CARGO (compra) · retiro = ABONO
   *    (pago). Una compra ABONA la tarjeta (sube el adeudo); el pago la CARGA. ── */
  if (esTarjeta) {
    return contabilizarTarjeta(companyId, m, bankId, dep, ret, opts, userId);
  }
  // OJO: bm.fecha llega como Date de JS del lado servidor; String(Date) da
  // «Tue Jan 02» y truena el INSERT (invalid input syntax for type date). Se usa
  // el TO_CHAR de la consulta.
  const fecha = m.fecha_ymd || String(m.fecha).slice(0, 10);
  const concepto = (m.concepto || 'Movimiento bancario').toString().slice(0, 180);
  const cfg = await getConfig(companyId);
  const lineas: any[] = [];
  let tipo: 'INGRESO' | 'EGRESO' | 'DIARIO' = dep > 0 ? 'INGRESO' : 'EGRESO';

  if (m.clasificacion === 'cobro') {
    if (!m.cfdi_uuid) return { error: 'falta el XML del cobro' };
    const c = (await query<any>(`SELECT rfc_receptor, nombre_receptor FROM cfdi_recibidos WHERE company_id=$1 AND uuid=$2 LIMIT 1`, [companyId, m.cfdi_uuid])).rows[0];
    if (!c) return { error: 'no se encontró el XML del cobro' };
    const cli = await resolverOCrearSubcuentaTercero(companyId, 'cliente', c.rfc_receptor, c.nombre_receptor);
    if ('error' in cli) return { error: `cliente: ${cli.error}` };
    lineas.push({ account_id: bankId, cargo: dep, concepto, uuid_cfdi: m.cfdi_uuid });
    lineas.push({ account_id: cli.id, abono: dep, concepto: 'Cobro cliente', uuid_cfdi: m.cfdi_uuid, party_rfc: c.rfc_receptor });
  } else if (m.clasificacion === 'pago') {
    if (!m.cfdi_uuid) return { error: 'falta el XML del pago' };
    const c = (await query<any>(`SELECT rfc_emisor, nombre_emisor FROM cfdi_recibidos WHERE company_id=$1 AND uuid=$2 LIMIT 1`, [companyId, m.cfdi_uuid])).rows[0];
    if (!c) return { error: 'no se encontró el XML del pago' };
    const prov = await resolverOCrearSubcuentaTercero(companyId, 'proveedor', c.rfc_emisor, c.nombre_emisor);
    if ('error' in prov) return { error: `proveedor: ${prov.error}` };
    lineas.push({ account_id: prov.id, cargo: ret, concepto: 'Pago proveedor', uuid_cfdi: m.cfdi_uuid, party_rfc: c.rfc_emisor });
    lineas.push({ account_id: bankId, abono: ret, concepto, uuid_cfdi: m.cfdi_uuid });
  } else if (m.clasificacion === 'comision') {
    if (!cfg.cuentaComisionesId) return { error: 'elige la cuenta de comisiones (arriba, en «Cuentas de comisiones»)' };
    lineas.push({ account_id: cfg.cuentaComisionesId, cargo: ret, concepto });
    lineas.push({ account_id: bankId, abono: ret, concepto });
  } else if (m.clasificacion === 'iva_comision') {
    if (!cfg.cuentaIvaComisionesId) return { error: 'elige la cuenta de IVA de comisiones (arriba, en «Cuentas de comisiones»)' };
    lineas.push({ account_id: cfg.cuentaIvaComisionesId, cargo: ret, concepto });
    lineas.push({ account_id: bankId, abono: ret, concepto });
  } else {
    const contra = opts?.contraCuentaId || m.contra_cuenta_id;
    if (!contra) return { error: 'elige la cuenta contra la que va este movimiento' };
    if (dep > 0) { lineas.push({ account_id: bankId, cargo: dep, concepto }); lineas.push({ account_id: contra, abono: dep, concepto }); }
    else { lineas.push({ account_id: contra, cargo: ret, concepto }); lineas.push({ account_id: bankId, abono: ret, concepto }); }
    tipo = 'DIARIO';
    await query(`UPDATE bancos_movimientos SET contra_cuenta_id=$2 WHERE id=$1`, [movId, contra]);
  }

  const pol = await crearPoliza(companyId, {
    tipo, fecha, concepto, origen: 'BANCO', origen_uuid: `BANCO:${movId}`, regla: 'conciliacion_banco', lineas,
  }, userId);
  await query(`UPDATE bancos_movimientos SET poliza_id=$2, concil_estado='contabilizado' WHERE id=$1`, [movId, pol.id]);
  return { ok: true, folio: pol.folio };
}

/* ═══════════════════ EL REMANENTE, EN UNA SOLA PÓLIZA ═══════════════════════
 *
 * ── EL PROBLEMA ──
 * Una cuenta de mostrador deja cientos de depósitos chicos: 176 «liberaciones
 * de dinero» de Mercado Pago que suman $14,023.23. Cada uno con su póliza son
 * 176 pólizas de $80 que nadie quiere ver en el libro diario, y contabilizarlos
 * de uno en uno —eligiendo su contracuenta cada vez— no es trabajo que alguien
 * vaya a hacer.
 *
 * ── LO QUE HACE ──
 * Junta TODOS los movimientos seleccionados en UNA póliza: el lado del banco
 * sale solo —la suma de los depósitos carga la 102, la de los retiros la
 * abona— y el usuario completa la contrapartida hasta cuadrar. Los movimientos
 * quedan contabilizados contra esa póliza, así que ya no reaparecen.
 *
 * ── POR QUÉ SE EXIGE EL CUADRE AQUÍ ──
 * La base tiene un trigger que rechaza una póliza descuadrada, y ese rechazo
 * llega como un error de Postgres que no le dice nada a nadie. Más vale
 * devolver la diferencia con su cifra para que la pantalla la enseñe.
 */
export async function contabilizarRemanente(
  companyId: string,
  movIds: string[],
  contrapartidas: Array<{ accountId: string; cargo?: number; abono?: number; concepto?: string }>,
  opts: { fecha?: string; concepto?: string },
  userId?: string,
): Promise<{ ok: true; folio: number; movimientos: number; total: number } | { error: string }> {
  if (!movIds.length) return { error: 'no hay movimientos seleccionados' };
  if (!contrapartidas.length) return { error: 'falta la contrapartida: agrega al menos una cuenta' };

  const movs = (await query<any>(
    `SELECT bm.id, TO_CHAR(bm.fecha,'YYYY-MM-DD') AS fecha, bm.deposito::float AS deposito,
            bm.retiro::float AS retiro, bm.poliza_id, bc.cuenta_contable_id AS banco_cuenta_id,
            bc.tipo AS cuenta_tipo
       FROM bancos_movimientos bm JOIN bancos_cuentas bc ON bc.id = bm.cuenta_id
      WHERE bm.id = ANY($1::uuid[]) AND bm.company_id=$2
      ORDER BY bm.fecha`, [movIds, companyId])).rows;
  if (!movs.length) return { error: 'no se encontraron los movimientos' };

  const pendientes = movs.filter((m: any) => !m.poliza_id);
  if (!pendientes.length) return { error: 'todos los movimientos seleccionados ya estaban contabilizados' };

  const bankId = pendientes[0].banco_cuenta_id;
  if (!bankId) return { error: 'define la cuenta contable (102-xx) de esta cuenta bancaria antes de contabilizar' };
  /* Una póliza no puede mezclar dos bancos: el cargo iría a una 102 y el abono a
   * otra, y el estado de cuenta dejaría de cuadrar con las dos. */
  if (pendientes.some((m: any) => m.banco_cuenta_id !== bankId)) {
    return { error: 'los movimientos son de cuentas bancarias distintas; contabilízalos por separado' };
  }

  const esTarjeta = pendientes[0].cuenta_tipo === 'TARJETA_CREDITO';
  const sumaDep = round2(pendientes.reduce((a: number, m: any) => a + Number(m.deposito || 0), 0));
  const sumaRet = round2(pendientes.reduce((a: number, m: any) => a + Number(m.retiro || 0), 0));
  const total = round2(sumaDep - sumaRet);

  /* En un PASIVO (tarjeta) el lado se invierte: la compra ABONA la tarjeta y el
   * pago la CARGA — al revés que en el banco, que es activo. */
  const lineas: any[] = [];
  const conceptoBanco = (opts.concepto || 'Remanente del estado de cuenta').slice(0, 180);
  if (sumaDep > 0) {
    lineas.push({ account_id: bankId, [esTarjeta ? 'abono' : 'cargo']: sumaDep, concepto: conceptoBanco });
  }
  if (sumaRet > 0) {
    lineas.push({ account_id: bankId, [esTarjeta ? 'cargo' : 'abono']: sumaRet, concepto: conceptoBanco });
  }
  for (const c of contrapartidas) {
    if (!c.accountId) return { error: 'una de las líneas de la contrapartida no tiene cuenta' };
    const cargo = round2(Number(c.cargo || 0));
    const abono = round2(Number(c.abono || 0));
    if (cargo <= 0 && abono <= 0) return { error: 'una de las líneas de la contrapartida va en cero' };
    lineas.push({ account_id: c.accountId, cargo, abono, concepto: (c.concepto || conceptoBanco).slice(0, 180) });
  }

  const sumaCargo = round2(lineas.reduce((a, l) => a + Number(l.cargo || 0), 0));
  const sumaAbono = round2(lineas.reduce((a, l) => a + Number(l.abono || 0), 0));
  if (Math.abs(sumaCargo - sumaAbono) > EXACTO) {
    return { error: `la póliza no cuadra: cargos ${sumaCargo.toFixed(2)} contra abonos ${sumaAbono.toFixed(2)} (diferencia ${(sumaCargo - sumaAbono).toFixed(2)})` };
  }

  /* La fecha, por omisión, la del ÚLTIMO movimiento del grupo: la póliza no
   * puede quedar antes del dinero que ampara. */
  const fecha = opts.fecha || pendientes[pendientes.length - 1].fecha;
  const tipo: 'INGRESO' | 'EGRESO' | 'DIARIO' =
    sumaDep > 0 && sumaRet === 0 ? 'INGRESO' : sumaRet > 0 && sumaDep === 0 ? 'EGRESO' : 'DIARIO';

  const pol = await crearPoliza(companyId, {
    tipo, fecha, concepto: conceptoBanco,
    origen: 'BANCO', origen_uuid: `BANCO:LOTE:${pendientes[0].id}`,
    regla: 'conciliacion_remanente', lineas,
  }, userId);

  await query(
    `UPDATE bancos_movimientos SET poliza_id=$2, concil_estado='contabilizado'
      WHERE id = ANY($1::uuid[]) AND company_id=$3 AND poliza_id IS NULL`,
    [pendientes.map((m: any) => m.id), pol.id, companyId]);

  return { ok: true, folio: pol.folio, movimientos: pendientes.length, total };
}

/* ═══════════════════════ PAGO DE NÓMINA (modo "Nómina") ═══════════════════════
 * En la conciliación, un RETIRO puede ser el pago de la nómina. Se listan los
 * recibos TIMBRADOS que están por pagar; el usuario elige los que suman el egreso
 * y se asienta: CARGO 210.01 (Nómina por pagar) / ABONO Bancos. Los recibos quedan
 * marcados como pagados (pagado_mov_id) para no reaparecer; deshacer los libera. */

/** Recibos de nómina timbrados aún no pagados por banco (neto = lo que se paga). */
export async function listarNominaPorPagar(companyId: string) {
  const r = await query<any>(
    `SELECT r.id AS recibo_id, r.uuid, r.nombre, r.num_empleado, r.rfc, r.neto,
            p.numero AS periodo_numero,
            TO_CHAR(p.fecha_fin,'YYYY-MM-DD') AS fecha_fin
       FROM nomina_recibos r
       JOIN nomina_periodos p ON p.id = r.periodo_id
      WHERE r.company_id = $1
        AND r.uuid IS NOT NULL
        AND COALESCE(r.estatus,'') <> 'CANCELADO'
        AND r.pagado_mov_id IS NULL
        AND r.neto > 0
      ORDER BY p.fecha_fin DESC, r.nombre`,
    [companyId]);
  return r.rows;
}

/** Contabiliza el pago de nómina de un retiro contra los recibos seleccionados. */
export async function contabilizarNomina(
  companyId: string, movId: string, reciboIds: string[], userId?: string,
): Promise<{ ok: true; folio: number } | { error: string }> {
  if (!Array.isArray(reciboIds) || reciboIds.length === 0) return { error: 'selecciona al menos un recibo de nómina' };

  const m = (await query<any>(
    `SELECT bm.*, TO_CHAR(bm.fecha,'YYYY-MM-DD') AS fecha_ymd,
            bc.cuenta_contable_id AS banco_cuenta_id, bc.tipo AS cuenta_tipo
       FROM bancos_movimientos bm
       JOIN bancos_cuentas bc ON bc.id = bm.cuenta_id
      WHERE bm.id=$1 AND bm.company_id=$2`, [movId, companyId])).rows[0];
  if (!m) return { error: 'no se encontró el movimiento' };
  if (m.poliza_id) return { error: 'este movimiento ya está contabilizado' };
  if (m.cuenta_tipo === 'TARJETA_CREDITO') return { error: 'el pago de nómina se contabiliza desde una cuenta de banco, no de tarjeta' };
  if (!m.banco_cuenta_id) return { error: 'define la cuenta contable (102-xx) de esta cuenta bancaria antes de contabilizar' };
  const ret = round2(m.retiro);
  if (!(ret > 0)) return { error: 'el pago de nómina debe ser un retiro (egreso) del banco' };

  const recibos = (await query<any>(
    `SELECT r.id, r.uuid, r.nombre, r.rfc, r.neto
       FROM nomina_recibos r
      WHERE r.company_id=$1 AND r.id = ANY($2::uuid[])
        AND r.uuid IS NOT NULL AND COALESCE(r.estatus,'') <> 'CANCELADO'
        AND r.pagado_mov_id IS NULL`,
    [companyId, reciboIds])).rows;
  if (recibos.length === 0) return { error: 'los recibos ya no están disponibles (¿ya se pagaron?)' };
  if (recibos.length !== reciboIds.length) return { error: 'algunos recibos ya no están disponibles; recarga la lista' };

  const sumaNeto = round2(recibos.reduce((a: number, x: any) => a + Number(x.neto || 0), 0));
  if (Math.abs(sumaNeto - ret) > 0.02) {
    return { error: `los recibos suman ${sumaNeto.toFixed(2)} y el retiro es ${ret.toFixed(2)} (difieren por ${Math.abs(sumaNeto - ret).toFixed(2)})` };
  }

  // Cuenta "Nómina por pagar" (210.01): la MISMA del neto en el pasivo de nómina.
  const cfg = await conceptosConCuenta(companyId);
  const codNeto = (cfg.find((c: any) => c.grupo === 'NETO' && c.clave === 'NETO') as any)?.cuenta;
  if (!codNeto) return { error: 'falta asignar la cuenta de "Neto por pagar" (210.01) en Contabilidad → Asignación de cuentas (Nómina)' };
  const ctaNeto = (await query<any>(
    `SELECT id, nombre FROM accounting_accounts
      WHERE company_id=$1 AND codigo=$2 AND activa=true AND permite_movimientos=true LIMIT 1`,
    [companyId, codNeto])).rows[0];
  if (!ctaNeto) return { error: `la cuenta de nómina por pagar (${codNeto}) no existe o no admite movimientos` };

  const fecha = m.fecha_ymd || String(m.fecha).slice(0, 10);
  const concepto = (m.concepto || 'Pago de nómina').toString().slice(0, 180);
  const lineas: any[] = [];
  // Un cargo por recibo a 210.01 (trazabilidad por CFDI); un abono total a bancos.
  for (const r of recibos) {
    lineas.push({ account_id: ctaNeto.id, cargo: round2(r.neto), concepto: `Pago nómina ${r.nombre}`.slice(0, 180), uuid_cfdi: r.uuid, party_rfc: r.rfc });
  }
  lineas.push({ account_id: m.banco_cuenta_id, abono: sumaNeto, concepto });

  const pol = await crearPoliza(companyId, {
    tipo: 'EGRESO', fecha, concepto, origen: 'BANCO', origen_uuid: `BANCO:${movId}`, regla: 'conciliacion_nomina', lineas,
  }, userId);

  await query(`UPDATE nomina_recibos SET pagado_mov_id=$2, pagado_at=NOW() WHERE id = ANY($1::uuid[])`,
    [recibos.map((x: any) => x.id), movId]);
  await query(`UPDATE bancos_movimientos SET poliza_id=$2, concil_estado='contabilizado' WHERE id=$1`, [movId, pol.id]);
  return { ok: true, folio: pol.folio };
}

/* ═══════════════ CONTABILIZACIÓN ESPECIAL (depósito-ingreso / proveedor-pasivo) ═══
 * Modos extra de la sección verde cuando no hay match:
 *  · ingreso          (depósito): cargo Bancos / abono Ingresos + abono IVA trasladado
 *                      (desglosa el IVA del total por la tasa elegida).
 *  · proveedor_pasivo (retiro):   cancela el pasivo de una compra PPD →
 *                      cargo Proveedores + cargo IVA acreditable (pagado) /
 *                      abono Banco + abono IVA acreditable por pagar.
 * Las cuentas las elige el usuario (flexibles); el IVA se deriva de la tasa. */

async function cuentaValida(companyId: string, accountId: string): Promise<boolean> {
  if (!accountId) return false;
  const q = await query(
    `SELECT 1 FROM accounting_accounts WHERE id=$1 AND company_id=$2 AND activa=true AND permite_movimientos=true LIMIT 1`,
    [accountId, companyId]);
  return (q.rowCount || 0) > 0;
}

/** IVA trasladado de un CFDI (total de impuestos trasladados del comprobante). */
function ivaTrasladadoDeXml(xml: string): number {
  const m = String(xml || '').match(/TotalImpuestosTrasladados="([\d.]+)"/);
  return m ? round2(Number(m[1]) || 0) : 0;
}

/** Facturas recibidas (compras) aún no pagadas por banco — para el modo Proveedor.
 *  Trae su IVA trasladado (acreditable) para poder cuadrar el egreso y reclasificar. */
export async function listarFacturasRecibidasPorPagar(companyId: string) {
  const r = await query<any>(
    `SELECT id, uuid, rfc_emisor, nombre_emisor, subtotal, total, forma_pago, metodo_pago,
            TO_CHAR(fecha_emision,'YYYY-MM-DD') AS fecha, xml
       FROM cfdi_recibidos
      WHERE company_id=$1
        AND direccion='recibidos'
        AND pagado_mov_id IS NULL
        AND COALESCE(total,0) > 0
        AND COALESCE(tipo_comprobante,'I') = 'I'
        AND COALESCE(estado_sat,'Vigente') <> 'Cancelado'
      ORDER BY fecha_emision DESC
      LIMIT 400`,
    [companyId]);
  return r.rows.map((f: any) => ({
    id: f.id, uuid: f.uuid, rfc_emisor: f.rfc_emisor, nombre_emisor: f.nombre_emisor,
    total: round2(Number(f.total) || 0), iva: ivaTrasladadoDeXml(String(f.xml || '')),
    fecha: f.fecha, forma_pago: f.forma_pago, metodo_pago: f.metodo_pago,
  }));
}

/** Facturas EMITIDAS (ventas) aún no cobradas por banco — para el modo Cliente de un
 *  DEPÓSITO. La contraparte es el receptor (cliente). */
export async function listarFacturasEmitidasPorCobrar(companyId: string) {
  const r = await query<any>(
    `SELECT id, uuid, rfc_receptor, nombre_receptor, subtotal, total, forma_pago, metodo_pago,
            TO_CHAR(fecha_emision,'YYYY-MM-DD') AS fecha, xml
       FROM cfdi_recibidos
      WHERE company_id=$1
        AND direccion='emitidos'
        AND pagado_mov_id IS NULL
        AND COALESCE(total,0) > 0
        AND COALESCE(tipo_comprobante,'I') = 'I'
        AND COALESCE(estado_sat,'Vigente') <> 'Cancelado'
      ORDER BY fecha_emision DESC
      LIMIT 400`,
    [companyId]);
  return r.rows.map((f: any) => ({
    id: f.id, uuid: f.uuid, rfc_receptor: f.rfc_receptor, nombre_receptor: f.nombre_receptor,
    total: round2(Number(f.total) || 0), iva: ivaTrasladadoDeXml(String(f.xml || '')),
    fecha: f.fecha, forma_pago: f.forma_pago, metodo_pago: f.metodo_pago,
  }));
}

/* ═════════ UNA PÓLIZA PARA VARIOS MOVIMIENTOS Y VARIAS FACTURAS ═════════════
 * El caso real: un paquete de facturas se paga con VARIOS cargos del banco (o
 * el cliente deposita en varias partidas). Contabilizar uno por uno obliga a
 * partir las facturas a mano y deja la conciliación llena de renglones; aquí se
 * hace UNA póliza para todo el grupo.
 *
 * El asiento es EL MISMO que el de un solo movimiento —por eso el modo de un
 * movimiento se delega aquí, para que no se separen con el tiempo—:
 *
 *   proveedor_facturas (RETIROS)        cliente_facturas (DEPÓSITOS)
 *   CARGO  proveedor, por factura       CARGO  banco, por movimiento
 *   CARGO  IVA acreditable (pagado)     ABONO  cliente, por factura
 *   ABONO  banco, por movimiento        [remanente]
 *   ABONO  IVA acreditable por pagar
 *   [remanente]
 *
 * ── LO QUE SE CUIDA ──
 * · UNA LÍNEA DE BANCO POR MOVIMIENTO. Podría abonarse la suma en un solo
 *   renglón, pero entonces el auxiliar de la 102 dejaría de leerse como el
 *   estado de cuenta y la siguiente conciliación no tendría contra qué empatar
 *   renglón por renglón.
 * · NO SE IGNORA LO YA CONTABILIZADO. El remanente sí descarta en silencio los
 *   movimientos que ya tienen póliza; aquí no se puede: la suma de las facturas
 *   se compara contra la suma de los movimientos, y descartar uno dejaría la
 *   póliza cuadrada contra un importe que no es el que el usuario vio.
 * · UN SOLO BANCO Y UN SOLO LADO. Dos bancos en una póliza descuadran los dos
 *   estados de cuenta; depósitos y retiros juntos no son ni un pago ni un cobro.
 * · EL LADO DEL REMANENTE LO DECIDE EL SIGNO, no el usuario.
 */
export async function contabilizarFacturasLote(
  companyId: string, movIds: string[], payload: any, userId?: string,
): Promise<{ ok: true; folio: number; movimientos: number; facturas: number } | { error: string }> {
  const modo = String(payload?.modo || '');
  if (modo !== 'proveedor_facturas' && modo !== 'cliente_facturas') return { error: 'modo no reconocido' };
  const esCobro = modo === 'cliente_facturas';

  const ids = Array.from(new Set((movIds || []).map(String).filter(Boolean)));
  if (!ids.length) return { error: 'no hay movimientos seleccionados' };

  const movs = (await query<any>(
    `SELECT bm.id, TO_CHAR(bm.fecha,'YYYY-MM-DD') AS fecha, bm.concepto,
            bm.deposito::float AS deposito, bm.retiro::float AS retiro, bm.poliza_id,
            bc.cuenta_contable_id AS banco_cuenta_id, bc.tipo AS cuenta_tipo
       FROM bancos_movimientos bm JOIN bancos_cuentas bc ON bc.id = bm.cuenta_id
      WHERE bm.id = ANY($1::uuid[]) AND bm.company_id=$2
      ORDER BY bm.fecha, bm.orden NULLS LAST, bm.id`, [ids, companyId])).rows;
  if (!movs.length) return { error: 'no se encontraron los movimientos' };
  if (movs.length !== ids.length) return { error: 'algunos movimientos ya no existen; recarga la pantalla' };

  const yaCont = movs.filter((m: any) => m.poliza_id).length;
  if (yaCont) {
    return { error: yaCont === movs.length
      ? 'los movimientos seleccionados ya están contabilizados'
      : `${yaCont} de los ${movs.length} movimientos seleccionados ya están contabilizados; quítalos de la selección` };
  }
  if (movs.some((m: any) => m.cuenta_tipo === 'TARJETA_CREDITO')) {
    return { error: 'esta opción es para cuentas de banco, no de tarjeta' };
  }
  const bankId = movs[0].banco_cuenta_id;
  if (!bankId) return { error: 'define la cuenta contable (102-xx) de esta cuenta bancaria antes de contabilizar' };
  if (movs.some((m: any) => m.banco_cuenta_id !== bankId)) {
    return { error: 'los movimientos son de cuentas bancarias distintas; contabilízalos por separado' };
  }

  const sumaDep = round2(movs.reduce((a: number, m: any) => a + Number(m.deposito || 0), 0));
  const sumaRet = round2(movs.reduce((a: number, m: any) => a + Number(m.retiro || 0), 0));
  if (sumaDep > 0 && sumaRet > 0) {
    return { error: 'la selección mezcla depósitos y retiros; una póliza de pago o de cobro va de un solo lado' };
  }
  const banco = esCobro ? sumaDep : sumaRet;
  if (!(banco > 0)) return { error: esCobro ? 'este modo es para un depósito' : 'este modo es para un retiro' };

  const facturaIds = Array.isArray(payload?.facturaIds) ? payload.facturaIds.map(String) : [];
  if (facturaIds.length === 0) return { error: 'selecciona al menos una factura' };

  /* ── 1. LAS FACTURAS, antes de armar nada ──────────────────────────────
   * Se leen primero y se construyen las líneas después, porque el importe de
   * una de ellas puede depender de la diferencia contra el banco (ver el
   * ajuste, más abajo) y eso no se sabe hasta tener la suma completa. */
  interface Fact { id: string; uuid: string; rfc: string; nombre: string; total: number; iva: number }
  let facts: Fact[];
  const ivaPagId = String(payload?.ivaPagadoCuentaId || '');
  const ivaPpId = String(payload?.ivaPorPagarCuentaId || '');

  if (esCobro) {
    const r = (await query<any>(
      `SELECT id, uuid, rfc_receptor, nombre_receptor, total FROM cfdi_recibidos
        WHERE company_id=$1 AND id = ANY($2::uuid[]) AND pagado_mov_id IS NULL AND direccion='emitidos'`,
      [companyId, facturaIds])).rows;
    if (r.length === 0) return { error: 'las facturas ya no están disponibles (¿ya se cobraron?)' };
    if (r.length !== facturaIds.length) return { error: 'algunas facturas ya no están disponibles; recarga la lista' };
    /* Sin IVA: el trasladado se reconoció al emitir. */
    facts = r.map((f: any) => ({
      id: f.id, uuid: f.uuid, rfc: f.rfc_receptor, nombre: f.nombre_receptor,
      total: round2(Number(f.total) || 0), iva: 0,
    }));
  } else {
    if (!(await cuentaValida(companyId, ivaPagId))) return { error: 'elige la cuenta de IVA acreditable (pagado)' };
    if (!(await cuentaValida(companyId, ivaPpId))) return { error: 'elige la cuenta de IVA acreditable por pagar' };
    const r = (await query<any>(
      `SELECT id, uuid, rfc_emisor, nombre_emisor, total, xml FROM cfdi_recibidos
        WHERE company_id=$1 AND id = ANY($2::uuid[]) AND pagado_mov_id IS NULL AND direccion='recibidos'`,
      [companyId, facturaIds])).rows;
    if (r.length === 0) return { error: 'las facturas ya no están disponibles (¿ya se pagaron?)' };
    if (r.length !== facturaIds.length) return { error: 'algunas facturas ya no están disponibles; recarga la lista' };
    facts = r.map((f: any) => ({
      id: f.id, uuid: f.uuid, rfc: f.rfc_emisor, nombre: f.nombre_emisor,
      total: round2(Number(f.total) || 0), iva: ivaTrasladadoDeXml(String(f.xml || '')),
    }));
  }

  /* EN EL ORDEN QUE MANDÓ LA PANTALLA. `= ANY(...)` devuelve lo que la base
   * quiera, y «la última factura» tiene que ser la que la persona ve última,
   * no la que Postgres saque primero. */
  const posicion = new Map<string, number>(facturaIds.map((id: string, i: number) => [id, i]));
  facts.sort((a, b) => (posicion.get(a.id) ?? 0) - (posicion.get(b.id) ?? 0));

  const sumaTotal = round2(facts.reduce((a, f) => a + f.total, 0));

  /* ── 2. LA DIFERENCIA CONTRA EL BANCO, y qué se hace con ella ──────────
   *
   * Cotejar un paquete de facturas contra lo que de verdad salió del banco casi
   * nunca cuadra al peso. Hay DOS formas de resolverlo, y no son lo mismo:
   *
   *   A) AJUSTAR LA ÚLTIMA FACTURA  — cuando las facturas suman MÁS que el
   *      dinero. No es una diferencia: es que la última se pagó (o se cobró) a
   *      medias. El saldo se queda donde pertenece —en la cuenta del propio
   *      proveedor o cliente, en esa factura— y la factura NO se marca saldada,
   *      así que vuelve a salir en la lista por el resto. Es lo que de verdad
   *      pasó, y deja el auxiliar del tercero contando la historia completa.
   *
   *   B) UNA CUENTA DE REMANENTE — para lo que ninguna factura explica. Si del
   *      banco salió MÁS que lo facturado no hay factura a la que aplicarlo: ese
   *      dinero es un gasto sin comprobante, un anticipo o un deudor, y tiene
   *      que ir a su cuenta. Por eso (A) sólo existe en un sentido.
   *
   * El LADO del remanente lo decide el signo, nunca el usuario:
   *   PAGO  facturas > retiro:  ABONO  (otro acreedor asumió el resto)
   *         retiro > facturas:  CARGO  (salió más dinero que lo facturado)
   *   COBRO facturas > depósito: CARGO (descuento, retención, comisión)
   *         depósito > facturas: ABONO (anticipo del cliente, otro deudor)
   *
   * La tolerancia crece con el número de renglones: cada factura y cada
   * movimiento puede traer su propio centavo de redondeo.
   */
  const tol = Math.max(0.02, 0.01 * (facts.length + movs.length));
  const difer = round2(sumaTotal - banco);
  const hayDiferencia = Math.abs(difer) > tol;

  const ajusteId = String(payload?.ajusteFacturaId || '');
  let parcialId = '';
  if (hayDiferencia && ajusteId) {
    const f = facts.find((x) => x.id === ajusteId);
    if (!f) return { error: 'la factura elegida para el ajuste no está entre las seleccionadas' };
    if (difer < 0) {
      return { error: `del banco ${esCobro ? 'entraron' : 'salieron'} ${Math.abs(difer).toFixed(2)} MÁS que lo facturado: ` +
        'eso no se puede aplicar a una factura (sería pagarla de más). Elige la cuenta del remanente.' };
    }
    if (round2(f.total - difer) <= 0) {
      return { error: `la diferencia (${difer.toFixed(2)}) se come entera la factura elegida ` +
        `(${f.total.toFixed(2)}): sobra una factura en la selección, quítala en vez de ajustar` };
    }
    parcialId = f.id;
  }

  const hayRemanente = hayDiferencia && !parcialId;
  const remId = String(payload?.remanenteCuentaId || '');
  if (hayRemanente) {
    if (!remId) {
      return { error: `las facturas suman ${sumaTotal.toFixed(2)} y ${esCobro ? 'el depósito es' : 'el retiro es'} ${banco.toFixed(2)} (difieren por ${Math.abs(difer).toFixed(2)}): aplica la diferencia a la última factura o elige la cuenta del remanente` };
    }
    if (!(await cuentaValida(companyId, remId))) return { error: 'elige una cuenta válida para el remanente' };
  }

  /* ── 3. LAS LÍNEAS DE LOS TERCEROS ────────────────────────────────────── */
  const lineas: any[] = [];
  const facturasAMarcar: string[] = [];
  let sumaIva = 0;

  for (const f of facts) {
    const esParcial = f.id === parcialId;
    const importe = esParcial ? round2(f.total - difer) : f.total;
    /* EL IVA DE UN PAGO PARCIAL VA EN PROPORCIÓN. El IVA se acredita cuando se
     * paga de verdad (LIVA 5-III): acreditar el de la factura entera por un pago
     * a medias sería acreditar un IVA que todavía no se ha desembolsado. */
    const iva = esParcial && f.total > 0 ? round2(f.iva * importe / f.total) : f.iva;

    if (esCobro) {
      const cli = await resolverOCrearSubcuentaTercero(companyId, 'cliente', f.rfc, f.nombre);
      if ('error' in cli) return { error: `cliente ${f.rfc}: ${cli.error}` };
      lineas.push({ account_id: cli.id, abono: importe, uuid_cfdi: f.uuid, party_rfc: f.rfc,
        concepto: `${esParcial ? 'Cobro parcial' : 'Cobro'} ${f.nombre || f.rfc}`.slice(0, 180) });
    } else {
      const prov = await resolverOCrearSubcuentaTercero(companyId, 'proveedor', f.rfc, f.nombre);
      if ('error' in prov) return { error: `proveedor ${f.rfc}: ${prov.error}` };
      lineas.push({ account_id: prov.id, cargo: importe, uuid_cfdi: f.uuid, party_rfc: f.rfc,
        concepto: `${esParcial ? 'Pago parcial' : 'Pago/pasivo'} ${f.nombre || f.rfc}`.slice(0, 180) });
      if (iva > 0) {
        sumaIva = round2(sumaIva + iva);
        lineas.push({ account_id: ivaPagId, cargo: iva, uuid_cfdi: f.uuid,
          concepto: esParcial ? 'IVA acreditable (pagado, parcial)' : 'IVA acreditable (pagado)' });
      }
    }
    /* La parcial NO se marca saldada: le queda saldo y tiene que volver a
     * aparecer en la lista por el resto. Marcarla sería perder ese pendiente. */
    if (!esParcial) facturasAMarcar.push(f.id);
  }
  if (!esCobro && sumaIva > 0) {
    lineas.push({ account_id: ivaPpId, abono: sumaIva, concepto: 'IVA acreditable por pagar (cancelado)' });
  }

  /* ── 4. El banco: un renglón por movimiento ──
   * Cada renglón lleva su importe REAL del estado de cuenta cuando hay
   * remanente o cuando la última factura se ajustó: en los dos casos la
   * diferencia ya está asentada donde toca. Sólo cuando las facturas cuadran
   * dentro de la tolerancia se le comen los centavos al ÚLTIMO renglón del
   * banco —como siempre— para que la póliza cierre exacta. */
  const lado = esCobro ? 'cargo' : 'abono';
  const campo = esCobro ? 'deposito' : 'retiro';
  const ajuste = (hayRemanente || parcialId) ? 0 : difer;
  movs.forEach((m: any, i: number) => {
    const propio = round2(Number(m[campo] || 0));
    const imp = round2(i === movs.length - 1 ? propio + ajuste : propio);
    lineas.push({
      account_id: bankId, [lado]: imp,
      concepto: String(m.concepto || 'Movimiento bancario').slice(0, 180),
    });
  });
  if (hayRemanente) {
    const txtRem = String(payload?.remanenteConcepto || '').trim().slice(0, 180)
      || (esCobro
        ? (difer > 0 ? 'Diferencia del cobro (descuento o retención)' : 'Depósito sin factura que lo ampare')
        : (difer > 0 ? 'Remanente a cargo de otro acreedor' : 'Diferencia del egreso sin comprobante'));
    const impRem = round2(Math.abs(difer));
    const abonaRem = esCobro ? difer < 0 : difer > 0;
    lineas.push(abonaRem
      ? { account_id: remId, abono: impRem, concepto: txtRem }
      : { account_id: remId, cargo: impRem, concepto: txtRem });
  }

  /* La base rechaza una póliza descuadrada con un error de Postgres que no le
   * dice nada a nadie: más vale devolver la diferencia con su cifra. */
  const sumaCargo = round2(lineas.reduce((a, l) => a + Number(l.cargo || 0), 0));
  const sumaAbono = round2(lineas.reduce((a, l) => a + Number(l.abono || 0), 0));
  if (Math.abs(sumaCargo - sumaAbono) > EXACTO) {
    return { error: `la póliza no cuadra: cargos ${sumaCargo.toFixed(2)} contra abonos ${sumaAbono.toFixed(2)} (diferencia ${(sumaCargo - sumaAbono).toFixed(2)})` };
  }

  /* La fecha, la del ÚLTIMO movimiento del grupo: la póliza no puede quedar
   * antes del dinero que ampara. */
  const fecha = movs[movs.length - 1].fecha;
  const concepto = movs.length === 1
    ? String(movs[0].concepto || 'Movimiento bancario').slice(0, 180)
    : (String(payload?.concepto || '').trim().slice(0, 180)
      || `${esCobro ? 'Cobro' : 'Pago'} de ${facturasAMarcar.length} facturas con ${movs.length} movimientos del banco`);

  const pol = await crearPoliza(companyId, {
    tipo: esCobro ? 'INGRESO' : 'EGRESO', fecha, concepto, origen: 'BANCO',
    /* Un solo movimiento conserva su origen de siempre: así una póliza vieja y
     * una nueva del mismo movimiento son la MISMA para la base. */
    origen_uuid: movs.length === 1 ? `BANCO:${movs[0].id}` : `BANCO:LOTE:${movs[0].id}`,
    regla: `conciliacion_${modo}`, lineas,
  }, userId);

  /* Las facturas se marcan contra el PRIMER movimiento del grupo; deshacer
   * cualquiera de ellos las libera todas (ver descontabilizar). */
  await query(`UPDATE cfdi_recibidos SET pagado_mov_id=$2, pagado_at=NOW() WHERE id = ANY($1::uuid[])`, [facturasAMarcar, movs[0].id]);
  await query(
    `UPDATE bancos_movimientos SET poliza_id=$2, concil_estado='contabilizado'
      WHERE id = ANY($1::uuid[]) AND company_id=$3`,
    [movs.map((m: any) => m.id), pol.id, companyId]);

  return { ok: true, folio: pol.folio, movimientos: movs.length, facturas: facturasAMarcar.length };
}

/* ═════════════════ TRASPASO ENTRE CUENTAS PROPIAS ══════════════════════════
 *
 * ── EL PROBLEMA ──
 * El mismo dinero aparece DOS VECES: sale del banco A y entra al banco B, y
 * cada estado de cuenta trae su renglón. No hay CFDI —nadie se factura a sí
 * mismo—, así que `sugerir` los deja en «Otro» en las dos puntas.
 *
 * Antes se resolvía con «Cuenta directa» contra la 102 del otro banco, en UNA
 * punta, y la otra se cotejaba sola cuando el extractor encontraba la partida
 * en el auxiliar. Funcionaba, pero dependía por completo de que la persona
 * supiera el truco, y **si contabilizaba las dos puntas se duplicaba**: el
 * candado anti-duplicado del motor es por `cfdi_uuid`, y aquí no hay UUID.
 * Quedaban dos pólizas idénticas, los dos bancos movidos el doble, y nada que
 * avisara.
 *
 * ── LO QUE HACE ──
 * UNA póliza por el traspaso completo —cargo a la cuenta que RECIBE, abono a la
 * que ENTREGA— y las DOS puntas marcadas de una vez: ésta contabilizada, la
 * espejo conciliada contra la línea de esta misma póliza. Así la segunda ya no
 * se puede volver a asentar, que es justo el daño que había que evitar.
 *
 * La punta espejo se busca en el banco destino por IMPORTE exacto, lado
 * contrario y fecha cercana (±`DIAS_ESPEJO`), entre las que no estén ya
 * contabilizadas. Un traspaso tarda entre cero y unos días en aparecer del otro
 * lado, y el importe es idéntico porque la comisión —si la hay— viene en su
 * propio renglón.
 *
 * ── LAS TRES SALIDAS, TODAS DICHAS ──
 *  1. Hay espejo libre      → póliza + las dos puntas amarradas.
 *  2. El espejo YA está contabilizado → **no se hace nada** y se dice con qué
 *     póliza: asentarlo otra vez es exactamente la duplicación de arriba.
 *  3. No hay espejo (todavía no se sube ese estado de cuenta) → **la póliza se
 *     crea igual** y se avisa. Es lo que ya pasaba y lo que el usuario espera:
 *     cuando suba el otro estado, «Cotejar con el libro» encuentra la partida
 *     que esta póliza dejó en esa 102. Lo que cambia es que ahora se dice en
 *     voz alta en vez de dejarlo a la suerte.
 *
 * ── LA TARJETA DE CRÉDITO TAMBIÉN ES DESTINO VÁLIDO ──
 * Pagar la tarjeta propia es un traspaso: sale del banco y entra al pasivo. El
 * asiento es el mismo —cargo al destino (baja el adeudo), abono al banco—, así
 * que no se excluye.
 */
const DIAS_ESPEJO = Math.min(30, Math.max(0, Number(process.env.TRASPASO_DIAS_ESPEJO) || 5));

export async function contabilizarTraspaso(
  companyId: string,
  movId: string,
  cuentaDestinoId: string,
  userId?: string,
  /** `regla` distingue la póliza que armó la carga automática (para soltarla si el
   *  estado se vuelve a subir) de la que hizo una persona. */
  opciones: { regla?: string } = {},
): Promise<
  | { ok: true; folio: number; espejo: 'amarrado' | 'no_encontrado'; aviso: string }
  | { error: string }
> {
  if (!cuentaDestinoId) return { error: 'elige la cuenta de banco a la que va (o de la que viene) el dinero' };

  const m = (await query<any>(
    `SELECT bm.*, TO_CHAR(bm.fecha,'YYYY-MM-DD') AS fecha_ymd,
            bc.cuenta_contable_id AS banco_cuenta_id, bc.alias AS banco_alias
       FROM bancos_movimientos bm JOIN bancos_cuentas bc ON bc.id = bm.cuenta_id
      WHERE bm.id=$1 AND bm.company_id=$2`, [movId, companyId])).rows[0];
  if (!m) return { error: 'no se encontró el movimiento' };
  if (m.poliza_id) return { error: 'este movimiento ya está contabilizado' };
  if (!m.banco_cuenta_id) {
    return { error: 'define la cuenta contable (102-xx) de ESTA cuenta bancaria antes de contabilizar' };
  }
  if (String(m.cuenta_id) === String(cuentaDestinoId)) {
    return { error: 'el origen y el destino son la misma cuenta: eso no es un traspaso' };
  }

  const destino = (await query<any>(
    `SELECT id, alias, cuenta_contable_id, tipo FROM bancos_cuentas
      WHERE id=$1 AND company_id=$2`, [cuentaDestinoId, companyId])).rows[0];
  if (!destino) return { error: 'no se encontró la cuenta de banco elegida' };
  if (!destino.cuenta_contable_id) {
    return { error: `«${destino.alias}» no tiene su cuenta contable ligada: ponla en Tesorería → Bancos y vuelve` };
  }

  const dep = round2(m.deposito), ret = round2(m.retiro);
  const importe = dep > 0 ? dep : ret;
  if (!(importe > 0)) return { error: 'el movimiento no tiene importe' };
  if (dep > 0 && ret > 0) return { error: 'el movimiento trae depósito y retiro a la vez: revísalo' };

  /* ── La punta espejo, antes de asentar nada ── */
  const espejo = (await query<any>(
    `SELECT bm.id, bm.poliza_id, bm.concil_estado,
            TO_CHAR(bm.fecha,'DD/MM/YYYY') AS fecha_dmy,
            je.folio, je.tipo AS poliza_tipo
       FROM bancos_movimientos bm
       LEFT JOIN journal_entries je ON je.id = bm.poliza_id
      WHERE bm.company_id=$1 AND bm.cuenta_id=$2
        AND ABS(COALESCE(${dep > 0 ? 'bm.retiro' : 'bm.deposito'}, 0) - $3::numeric) < 0.005
        AND COALESCE(${dep > 0 ? 'bm.deposito' : 'bm.retiro'}, 0) = 0
        AND bm.fecha BETWEEN $4::date - $5::int AND $4::date + $5::int
      ORDER BY bm.poliza_id IS NULL DESC, ABS(bm.fecha - $4::date)
      LIMIT 1`,
    [companyId, cuentaDestinoId, importe, m.fecha_ymd, DIAS_ESPEJO])).rows[0];

  if (espejo?.poliza_id) {
    return { error:
      `la otra punta de este traspaso (${espejo.fecha_dmy}, en «${destino.alias}») YA está ` +
      `contabilizada en la póliza ${espejo.poliza_tipo} #${espejo.folio}. Asentar ésta también ` +
      'movería los dos bancos el doble. Déjala así: este movimiento se concilia con «Cotejar con el libro».' };
  }

  /* ── El asiento: carga quien RECIBE, abona quien ENTREGA ── */
  const fecha = m.fecha_ymd || String(m.fecha).slice(0, 10);
  const concepto = (m.concepto || 'Traspaso entre cuentas').toString().slice(0, 180);
  const recibeId = dep > 0 ? m.banco_cuenta_id : destino.cuenta_contable_id;
  const entregaId = dep > 0 ? destino.cuenta_contable_id : m.banco_cuenta_id;
  const glosa = dep > 0
    ? `Traspaso recibido de ${destino.alias}`
    : `Traspaso enviado a ${destino.alias}`;

  const pol = await crearPoliza(companyId, {
    tipo: 'DIARIO', fecha, concepto: `${glosa} — ${concepto}`.slice(0, 180),
    origen: 'BANCO', origen_uuid: `BANCO:${movId}`, regla: opciones.regla || 'conciliacion_traspaso',
    lineas: [
      { account_id: recibeId, cargo: importe, concepto: glosa },
      { account_id: entregaId, abono: importe, concepto: glosa },
    ],
  }, userId);

  await query(
    `UPDATE bancos_movimientos
        SET poliza_id=$2, concil_estado='contabilizado',
            clasificacion='traspaso', contra_cuenta_id=$3
      WHERE id=$1`,
    [movId, pol.id, destino.cuenta_contable_id]);

  if (!espejo) {
    return { ok: true, folio: pol.folio, espejo: 'no_encontrado', aviso:
      `Póliza #${pol.folio} creada. NO se encontró la otra punta en «${destino.alias}» ` +
      `(±${DIAS_ESPEJO} días): seguramente ese estado de cuenta todavía no se sube. Cuando lo subas, ` +
      'esta póliza ya dejó su partida en esa 102 y «Conciliar todo» la empata sola. ' +
      'NO la contabilices otra vez.' };
  }

  /* ── Amarrar la punta espejo a la línea que esta póliza dejó en SU 102 ── */
  const linea = (await query<any>(
    `SELECT id FROM journal_lines WHERE entry_id=$1 AND account_id=$2 LIMIT 1`,
    [pol.id, destino.cuenta_contable_id])).rows[0];
  if (linea) {
    const grupo = (await query<{ id: string }>('SELECT gen_random_uuid() AS id')).rows[0].id;
    await query(
      `UPDATE bancos_movimientos
          SET concil_estado='conciliado', poliza_id=$2, conciliado_line_id=$3,
              conciliado_grupo_id=$4, clasificacion='traspaso'
        WHERE id=$1`,
      [espejo.id, pol.id, linea.id, grupo]);
    await query(
      `INSERT INTO bancos_conciliacion_lineas (company_id, grupo_id, line_id, entry_id)
       VALUES ($1,$2,$3,$4) ON CONFLICT (company_id, line_id) DO NOTHING`,
      [companyId, grupo, linea.id, pol.id]);
  }

  return { ok: true, folio: pol.folio, espejo: 'amarrado', aviso:
    `Póliza #${pol.folio}: una sola, para las dos puntas. El movimiento del ${espejo.fecha_dmy} ` +
    `en «${destino.alias}» quedó conciliado con ésta y ya no pide contrapartida.` };
}

export async function contabilizarEspecial(
  companyId: string, movId: string, payload: any, userId?: string,
): Promise<{ ok: true; folio: number } | { error: string }> {
  const m = (await query<any>(
    `SELECT bm.*, TO_CHAR(bm.fecha,'YYYY-MM-DD') AS fecha_ymd,
            bc.cuenta_contable_id AS banco_cuenta_id, bc.tipo AS cuenta_tipo
       FROM bancos_movimientos bm JOIN bancos_cuentas bc ON bc.id = bm.cuenta_id
      WHERE bm.id=$1 AND bm.company_id=$2`, [movId, companyId])).rows[0];
  if (!m) return { error: 'no se encontró el movimiento' };
  if (m.poliza_id) return { error: 'este movimiento ya está contabilizado' };
  if (m.cuenta_tipo === 'TARJETA_CREDITO') return { error: 'esta opción es para cuentas de banco, no de tarjeta' };
  if (!m.banco_cuenta_id) return { error: 'define la cuenta contable (102-xx) de esta cuenta bancaria antes de contabilizar' };

  const bankId = m.banco_cuenta_id;
  const dep = round2(m.deposito), ret = round2(m.retiro);
  const fecha = m.fecha_ymd || String(m.fecha).slice(0, 10);
  const concepto = (m.concepto || 'Movimiento bancario').toString().slice(0, 180);
  const modo = String(payload?.modo || '');
  const lineas: any[] = [];
  const facturasAMarcar: string[] = [];
  let tipo: 'INGRESO' | 'EGRESO' = 'INGRESO';

  if (modo === 'ingreso') {
    if (!(dep > 0)) return { error: 'el modo Ingreso es para un depósito' };
    const tasa = Number(payload?.tasa);
    if (!(tasa >= 0 && tasa <= 1)) return { error: 'tasa de IVA inválida' };
    const ingresosId = String(payload?.ingresosCuentaId || '');
    if (!(await cuentaValida(companyId, ingresosId))) return { error: 'elige la cuenta de Ingresos' };
    const base = tasa > 0 ? round2(dep / (1 + tasa)) : dep;
    const iva = round2(dep - base);
    lineas.push({ account_id: bankId, cargo: dep, concepto, uuid_cfdi: m.cfdi_uuid || undefined });
    lineas.push({ account_id: ingresosId, abono: base, concepto: 'Ingreso', uuid_cfdi: m.cfdi_uuid || undefined });
    if (iva > 0) {
      const ivaId = String(payload?.ivaCuentaId || '');
      if (!(await cuentaValida(companyId, ivaId))) return { error: 'elige la cuenta de IVA trasladado' };
      lineas.push({ account_id: ivaId, abono: iva, concepto: 'IVA trasladado' });
    }
    tipo = 'INGRESO';
  } else if (modo === 'proveedor_pasivo') {
    if (!(ret > 0)) return { error: 'el modo Proveedor (pasivo) es para un retiro' };
    const tasa = Number(payload?.tasa);
    if (!(tasa > 0 && tasa <= 1)) return { error: 'tasa de IVA inválida' };
    const provId = String(payload?.proveedorCuentaId || '');
    const ivaPagId = String(payload?.ivaPagadoCuentaId || '');
    const ivaPpId = String(payload?.ivaPorPagarCuentaId || '');
    if (!(await cuentaValida(companyId, provId))) return { error: 'elige la cuenta de Proveedores' };
    if (!(await cuentaValida(companyId, ivaPagId))) return { error: 'elige la cuenta de IVA acreditable (pagado)' };
    if (!(await cuentaValida(companyId, ivaPpId))) return { error: 'elige la cuenta de IVA acreditable por pagar' };
    const iva = round2(ret - ret / (1 + tasa));
    lineas.push({ account_id: provId, cargo: ret, concepto: 'Pago / cancelación de pasivo (proveedor)' });
    lineas.push({ account_id: ivaPagId, cargo: iva, concepto: 'IVA acreditable (pagado)' });
    lineas.push({ account_id: bankId, abono: ret, concepto });
    lineas.push({ account_id: ivaPpId, abono: iva, concepto: 'IVA acreditable por pagar (cancelado)' });
    tipo = 'EGRESO';
  } else if (modo === 'proveedor_facturas' || modo === 'cliente_facturas') {
    /* Contra FACTURAS reales: cuadra el movimiento con sus totales e IVA, carga
     * (o abona) la subcuenta del tercero de cada una y las marca pagadas para no
     * dejarlas "volando" con el pasivo abierto. Un movimiento es el caso de UNO
     * del lote, así que se delega: el asiento vive en un solo lugar. */
    return contabilizarFacturasLote(companyId, [movId], payload, userId);
  } else {
    return { error: 'modo no reconocido' };
  }

  const pol = await crearPoliza(companyId, {
    tipo, fecha, concepto, origen: 'BANCO', origen_uuid: `BANCO:${movId}`, regla: `conciliacion_${modo}`, lineas,
  }, userId);
  if (facturasAMarcar.length) {
    await query(`UPDATE cfdi_recibidos SET pagado_mov_id=$2, pagado_at=NOW() WHERE id = ANY($1::uuid[])`, [facturasAMarcar, movId]);
  }
  await query(`UPDATE bancos_movimientos SET poliza_id=$2, concil_estado='contabilizado' WHERE id=$1`, [movId, pol.id]);
  return { ok: true, folio: pol.folio };
}


/* ── Contabilizar de golpe lo confirmado del estado ────────────────────────── */
export async function contabilizarLote(companyId: string, estadoId: string, userId?: string) {
  const movs = (await query<any>(
    `SELECT id FROM bancos_movimientos
      WHERE company_id=$1 AND estado_id=$2 AND poliza_id IS NULL
        AND concil_estado='confirmado'
        AND clasificacion IN ('cobro','pago','comision','iva_comision','compra_tarjeta','interes_tarjeta')
      ORDER BY orden`, [companyId, estadoId])).rows;
  let contabilizadas = 0; const errores: Array<{ id: string; error: string }> = [];
  for (const m of movs) {
    const r = await contabilizar(companyId, m.id, undefined, userId);
    if ('ok' in r) contabilizadas++;
    else if ('error' in r) errores.push({ id: m.id, error: r.error });
  }
  return { contabilizadas, errores };
}

/* ── Deshacer: borra la póliza CREADA (o desliga el cotejo) ─────────────────── */
export async function descontabilizar(companyId: string, movId: string, userId?: string) {
  const m = (await query<any>(
    `SELECT poliza_id, concil_estado, conciliado_line_id, conciliado_grupo_id, cuenta_id
       FROM bancos_movimientos WHERE id=$1 AND company_id=$2`,
    [movId, companyId])).rows[0];
  if (!m) return { error: 'no se encontró el movimiento' };
  /* Si venía de un cotejo N↔M, se suelta el GRUPO entero: dejar sueltos los
   * demás movimientos y amarradas sus líneas sería media conciliación viva, y
   * nadie sabría de dónde salió el descuadre. */
  if (m.conciliado_grupo_id) return deshacerGrupo(companyId, m.conciliado_grupo_id, userId);
  // Si era un COTEJO con el libro (la póliza ya existía), sólo se desliga; NO se
  // borra la póliza —es de la contabilidad, no la creó la conciliación—.
  if (m.concil_estado === 'conciliado') {
    await query(`UPDATE bancos_movimientos SET poliza_id=NULL, conciliado_line_id=NULL, concil_estado='confirmado' WHERE id=$1`, [movId]);
    await registrarHistorial({ companyId, cuentaId: m.cuenta_id, movimientoId: movId, accion: 'DESHACER',
      algoritmo: ALGORITMO_COTEJO, usuarioId: userId });
    return { ok: true };
  }
  /* ── EL GRUPO: todos los movimientos que comparten la póliza ──
   * Una póliza puede amparar VARIOS movimientos (lote de facturas, remanente).
   * Si se borra y sólo se suelta este, a los demás el FK les pone la póliza en
   * NULL pero se quedan en 'contabilizado': quedan con cara de asentados sin
   * asiento, y no vuelven a aparecer como pendientes NUNCA. Hay que leer los
   * hermanos ANTES de borrar la póliza, que es lo que los une. */
  let grupo = [movId];
  if (m.poliza_id) {
    const hermanos = (await query<any>(
      `SELECT id FROM bancos_movimientos WHERE company_id=$1 AND poliza_id=$2`,
      [companyId, m.poliza_id])).rows.map((r: any) => String(r.id));
    if (hermanos.length) grupo = hermanos;
    await query(`DELETE FROM journal_lines WHERE entry_id=$1`, [m.poliza_id]);
    await query(`DELETE FROM journal_entries WHERE id=$1 AND company_id=$2`, [m.poliza_id, companyId]);
  }
  /* Si era un pago de nómina o de facturas, vuelven a quedar por pagar. Las
   * facturas del lote se marcaron contra el PRIMER movimiento del grupo, así
   * que se liberan por el grupo entero, no por el movimiento que se tocó. */
  await query(`UPDATE nomina_recibos SET pagado_mov_id=NULL, pagado_at=NULL WHERE pagado_mov_id = ANY($1::uuid[]) AND company_id=$2`, [grupo, companyId]);
  await query(`UPDATE cfdi_recibidos SET pagado_mov_id=NULL, pagado_at=NULL WHERE pagado_mov_id = ANY($1::uuid[]) AND company_id=$2`, [grupo, companyId]);
  await query(`UPDATE bancos_movimientos SET poliza_id=NULL, conciliado_line_id=NULL, concil_estado='confirmado' WHERE id = ANY($1::uuid[]) AND company_id=$2`, [grupo, companyId]);
  /* doc_pendiente se limpia aparte: si la migración 2027-01-01g no ha corrido, la
   * columna no existe y no debe tumbar el «deshacer». */
  await query(`UPDATE bancos_movimientos SET doc_pendiente=false WHERE id = ANY($1::uuid[]) AND company_id=$2 AND doc_pendiente`, [grupo, companyId]).catch(() => undefined);
  for (const id of grupo) {
    await registrarHistorial({ companyId, cuentaId: m.cuenta_id, movimientoId: id, accion: 'DESREGISTRAR', usuarioId: userId });
  }
  return { ok: true, movimientos: grupo.length };
}

/* ── Rango de fechas del estado (min/max de sus movimientos, ±2 días) ──────── */
async function rangoDelEstado(companyId: string, estadoId: string): Promise<{ desde: string; hasta: string } | null> {
  const r = (await query<any>(
    `SELECT TO_CHAR(MIN(fecha),'YYYY-MM-DD') AS mn, TO_CHAR(MAX(fecha),'YYYY-MM-DD') AS mx
       FROM bancos_movimientos WHERE company_id=$1 AND estado_id=$2 AND inferido=false`,
    [companyId, estadoId])).rows[0];
  if (!r?.mn) return null;
  const desde = new Date(new Date(r.mn + 'T00:00:00Z').getTime() - 2 * DIA).toISOString().slice(0, 10);
  const hasta = new Date(new Date(r.mx + 'T00:00:00Z').getTime() + 2 * DIA).toISOString().slice(0, 10);
  return { desde, hasta };
}

/**
 * COTEJO banco ↔ contabilidad: empata cada movimiento del banco con un movimiento
 * YA ASENTADO en la cuenta 102 del banco (por importe ±10¢ y fecha ±2 días), en vez
 * de crear una póliza nueva. Depósito ↔ cargo a la 102; retiro ↔ abono. Lo empatado
 * queda 'conciliado' (apunta a la póliza existente, sin duplicar).
 */
export async function cotejarConLibro(companyId: string, estadoId: string, userId?: string) {
  const est = (await query<any>(
    `SELECT bc.cuenta_contable_id AS banco_cuenta_id, bc.tipo, e.anio, e.mes, e.cuenta_id,
            TO_CHAR(e.periodo_inicio,'YYYY-MM-DD') AS periodo_inicio,
            TO_CHAR(e.periodo_fin,'YYYY-MM-DD')    AS periodo_fin
       FROM bancos_estados_cuenta e JOIN bancos_cuentas bc ON bc.id = e.cuenta_id
      WHERE e.id=$1 AND e.company_id=$2`, [estadoId, companyId])).rows[0];
  if (!est) return { error: 'no se encontró el estado de cuenta' };
  if (!est.banco_cuenta_id) return { error: est.tipo === 'TARJETA_CREDITO'
    ? 'define la cuenta de PASIVO (201/205-xx) de la tarjeta antes de cotejar'
    : 'define la cuenta contable (102-xx) del banco antes de cotejar' };
  /* En un PASIVO el lado se invierte: la compra (deposito) ABONA la cuenta y el
   * pago (retiro) la CARGA — al revés que en el banco (activo). */
  const esTarjeta = est.tipo === 'TARJETA_CREDITO';
  const rango = await rangoDelEstado(companyId, estadoId);
  if (!rango) return { conciliados: 0, enLibroSinBanco: 0 };

  // Candidatos de TODO el PERIODO del estado (no sólo ±2 días de las líneas): un
  // pago se asienta con la fecha de la factura (p. ej. 18) y el banco lo aplica
  // días después (p. ej. 22); si sólo miramos ±2 días nunca casan aunque sean el
  // mismo movimiento.
  //
  // Es el periodo del documento, no el mes calendario: Banamex corta el 26, así
  // que su estado va del 27 al 26 y «el mes» abriría la ventana sobre días que
  // este documento no cubre —los del estado vecino— y empataría partidas que no
  // le tocan. Para un banco que cierra a fin de mes, periodo y mes son lo mismo.
  const mm = String(est.mes).padStart(2, '0');
  const periIni = est.periodo_inicio || `${est.anio}-${mm}-01`;
  const periFin = est.periodo_fin
    || new Date(Date.UTC(est.anio, est.mes, 0)).toISOString().slice(0, 10);
  const desde = rango.desde < periIni ? rango.desde : periIni;
  const hasta = rango.hasta > periFin ? rango.hasta : periFin;

  const movs = (await query<any>(
    `SELECT id, fecha, retiro, deposito, poliza_id, concil_estado, rfc_contraparte
       FROM bancos_movimientos
      WHERE company_id=$1 AND estado_id=$2 AND inferido=false
      ORDER BY orden, fecha`, [companyId, estadoId])).rows;

  const lines = (await query<any>(
    `SELECT l.id, TO_CHAR(e.fecha,'YYYY-MM-DD') AS fecha, l.cargo::float AS cargo, l.abono::float AS abono,
            e.id AS entry_id, l.party_rfc
       FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
      WHERE e.company_id=$1 AND l.account_id=$2 AND e.fecha BETWEEN $3 AND $4
        AND NOT EXISTS (SELECT 1 FROM bancos_movimientos bm WHERE bm.conciliado_line_id = l.id)
        AND NOT EXISTS (SELECT 1 FROM bancos_conciliacion_lineas bl
                         WHERE bl.company_id=$1 AND bl.line_id = l.id)
      ORDER BY e.fecha`, [companyId, est.banco_cuenta_id, desde, hasta])).rows;

  const usados = new Set<string>();
  // Ventana de fecha amplia (los candidatos ya están acotados al mes): el importe
  // manda (±10¢) y, entre los que empatan, se prefiere el de fecha más cercana.
  const VENTANA_DIAS = CRITERIOS_COTEJO.ventanaDias;
  /** RFC comparable: mayúsculas y sin espacios. Vacío = no hay dato. */
  const normaRfc = (r?: string | null) => String(r || '').trim().toUpperCase();

  const buscar = (monto: number, fechaMov: Date, lado: 'cargo' | 'abono', rfcBanco?: string | null) => {
    let best: any = null, bd = Infinity, bday = Infinity;
    const rfcB = normaRfc(rfcBanco);
    for (const ln of lines) {
      if (usados.has(ln.id)) continue;
      /* REGLA DE SEGURIDAD DEL RFC (especificación V1.2, §4.2).
       *
       * Cuando LOS DOS lados traen RFC y no es el mismo, no son el mismo
       * movimiento por mucho que el importe y la fecha coincidan: dos
       * proveedores cobrando lo mismo el mismo día es justo el caso en que un
       * emparejamiento por importe acierta de casualidad y nadie lo revisa.
       *
       * SÓLO ACTÚA CUANDO HAY DATO DE LOS DOS LADOS. La especificación pide
       * además mandar a revisión manual cuando sólo uno tiene RFC, y eso NO se
       * implementó aquí a propósito: hoy prácticamente ningún estado de cuenta
       * mexicano trae RFC, así que esa regla apagaría la conciliación
       * automática entera. El propio §4.2 lo deja abierto («salvo que el
       * usuario habilite expresamente una regla específica y auditable para esa
       * cuenta»): queda como decisión del usuario, no como omisión. */
      const rfcL = normaRfc(ln.party_rfc);
      if (rfcB && rfcL && rfcB !== rfcL) continue;
      const val = lado === 'cargo' ? Number(ln.cargo) : Number(ln.abono);
      const diff = Math.abs(round2(val) - round2(monto));
      if (diff > TOL) continue;
      const dd = Math.abs(fechaMov.getTime() - new Date(ln.fecha + 'T00:00:00Z').getTime()) / DIA;
      if (dd > VENTANA_DIAS) continue;
      if (diff < bd - 1e-4 || (Math.abs(diff - bd) < 1e-4 && dd < bday)) { best = ln; bd = diff; bday = dd; }
    }
    return best;
  };

  let conciliados = 0;
  for (const m of movs) {
    if (m.poliza_id || ['omitido', 'contabilizado', 'conciliado'].includes(m.concil_estado)) continue;
    const dep = round2(m.deposito), ret = round2(m.retiro);
    const fecha = new Date(String(m.fecha).slice(0, 10) + 'T00:00:00Z');
    let ln: any = null;
    if (dep > 0) ln = buscar(dep, fecha, esTarjeta ? 'abono' : 'cargo', m.rfc_contraparte);
    else if (ret > 0) ln = buscar(ret, fecha, esTarjeta ? 'cargo' : 'abono', m.rfc_contraparte);
    if (ln) {
      usados.add(ln.id);
      const montoBanco = dep > 0 ? dep : ret;
      const montoLibro = round2(Number(ln.cargo) > 0 ? ln.cargo : ln.abono);
      const metodo = metodoPorDiferencia(montoBanco - montoLibro);
      /* §8: método y versión del algoritmo en el movimiento, y el renglón completo
       * en el historial (parámetros $4/$5 al final: las pruebas leen $1 y $3). */
      await query(
        `UPDATE bancos_movimientos SET concil_estado='conciliado', poliza_id=$2, conciliado_line_id=$3,
                concil_metodo=$4, concil_algoritmo=$5 WHERE id=$1`,
        [m.id, ln.entry_id, ln.id, metodo, ALGORITMO_COTEJO]);
      await registrarHistorial({
        companyId, cuentaId: est.cuenta_id, movimientoId: m.id, accion: 'CONCILIAR', metodo,
        algoritmo: ALGORITMO_COTEJO,
        criterios: { ...CRITERIOS_COTEJO, diferencia: round2(montoBanco - montoLibro),
          dias: Math.round(Math.abs(fecha.getTime() - new Date(ln.fecha + 'T00:00:00Z').getTime()) / DIA) },
        lineId: ln.id, entryId: ln.entry_id,
        bancoFecha: m.fecha, bancoImporte: montoBanco,
        libroFecha: ln.fecha, libroImporte: montoLibro,
        rfcBanco: m.rfc_contraparte, rfcLibro: ln.party_rfc, usuarioId: userId,
      });
      conciliados++;
    }
  }
  const enLibroSinBanco = lines.filter((l: any) => !usados.has(l.id)).length;
  return { conciliados, enLibroSinBanco };
}

/* ── Cotejo MANUAL: N movimientos del banco ↔ M líneas de la 102 ────────────
 *
 * Para cuando el importe o la fecha no casaron solos pero el usuario SABE que
 * corresponden. No crea pólizas: deja los movimientos «conciliados» contra las
 * pólizas que ya existen.
 *
 * ── POR QUÉ N↔M Y NO N↔1 ──
 * La versión anterior ligaba varios movimientos del banco a UNA sola línea
 * (tres comisiones contra un cargo de 179.80). Pero en una cuenta de mostrador
 * lo normal es lo otro: varias liberaciones de dinero del banco contra varias
 * pólizas de ventas del mes. Eso no cabía, y obligaba a conciliar a mano de a
 * una o a dejarlo pendiente.
 *
 * Los dos lados se amarran con un GRUPO, así que deshacerlo los suelta a los
 * dos: no se puede quedar media conciliación viva.
 *
 * ── LOS IMPORTES PUEDEN NO CUADRAR ──
 * No se rechaza la diferencia: hay cortes donde sobran movimientos del banco
 * porque los del auxiliar se acabaron. Se DEVUELVE la diferencia para que la
 * pantalla la enseñe antes de aceptar; quien concilia decide.
 */
export async function cotejarManual(companyId: string, movIds: string[], lineIds: string[], userId?: string) {
  if (!movIds.length) return { error: 'no hay movimientos del banco seleccionados' };
  if (!lineIds.length) return { error: 'no hay líneas de la contabilidad seleccionadas' };

  const lns = (await query<any>(
    `SELECT l.id, l.entry_id, l.cargo::float AS cargo, l.abono::float AS abono,
            TO_CHAR(e.fecha,'YYYY-MM-DD') AS fecha, l.party_rfc
       FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
      WHERE l.id = ANY($1::uuid[]) AND e.company_id=$2`, [lineIds, companyId])).rows;
  if (!lns.length) return { error: 'no se encontraron las líneas de la contabilidad' };

  /* Una línea ya amarrada a otro grupo no se puede reusar: sería contarla dos
   * veces y el saldo conciliado dejaría de cuadrar. */
  const yaUsadas = (await query<any>(
    `SELECT line_id FROM bancos_conciliacion_lineas WHERE company_id=$1 AND line_id = ANY($2::uuid[])`,
    [companyId, lineIds])).rows;
  if (yaUsadas.length) {
    return { error: `${yaUsadas.length} línea(s) de la contabilidad ya están conciliadas en otro grupo` };
  }

  const movs = (await query<any>(
    `SELECT id, deposito::float AS deposito, retiro::float AS retiro, poliza_id,
            cuenta_id, TO_CHAR(fecha,'YYYY-MM-DD') AS fecha, rfc_contraparte
       FROM bancos_movimientos WHERE id = ANY($1::uuid[]) AND company_id=$2`,
    [movIds, companyId])).rows;

  const grupo = (await query<{ id: string }>('SELECT gen_random_uuid() AS id')).rows[0].id;
  const primera = lns[0];

  let ok = 0;
  const omitidos: string[] = [];
  for (const m of movs) {
    if (m.poliza_id) { omitidos.push('un movimiento ya estaba contabilizado/conciliado'); continue; }
    await query(
      `UPDATE bancos_movimientos
          SET concil_estado='conciliado', poliza_id=$2, conciliado_line_id=$3, conciliado_grupo_id=$4,
              concil_metodo='MANUAL', concil_algoritmo=$5
        WHERE id=$1`,
      [m.id, primera.entry_id, primera.id, grupo, ALGORITMO_COTEJO]);
    await registrarHistorial({
      companyId, cuentaId: m.cuenta_id, movimientoId: m.id, accion: 'CONCILIAR', metodo: 'MANUAL',
      algoritmo: ALGORITMO_COTEJO,
      criterios: { manual: true, movimientos: movs.length, lineas: lns.length },
      grupoId: grupo, lineId: primera.id, entryId: primera.entry_id,
      bancoFecha: m.fecha, bancoImporte: round2(Number(m.deposito) > 0 ? m.deposito : m.retiro),
      libroFecha: primera.fecha, libroImporte: round2(lns.reduce((a: number, l: any) => a + (Number(l.cargo) > 0 ? Number(l.cargo) : Number(l.abono)), 0)),
      rfcBanco: m.rfc_contraparte, rfcLibro: primera.party_rfc, usuarioId: userId,
    });
    ok++;
  }
  if (!ok) return { error: 'ninguno de los movimientos seleccionados se pudo conciliar', omitidos };

  for (const ln of lns) {
    await query(
      `INSERT INTO bancos_conciliacion_lineas (company_id, grupo_id, line_id, entry_id)
       VALUES ($1,$2,$3,$4) ON CONFLICT (company_id, line_id) DO NOTHING`,
      [companyId, grupo, ln.id, ln.entry_id]);
  }

  const sumaBanco = round2(movs.reduce(
    (a: number, m: any) => a + (Number(m.deposito) > 0 ? Number(m.deposito) : Number(m.retiro)), 0));
  const sumaLibro = round2(lns.reduce(
    (a: number, l: any) => a + (Number(l.cargo) > 0 ? Number(l.cargo) : Number(l.abono)), 0));

  return {
    ok, grupo, omitidos,
    lineas: lns.length,
    sumaBanco, sumaLibro,
    diferencia: round2(sumaBanco - sumaLibro),
  };
}

/* ═══════════ RECLASIFICAR: sacar de la 102 lo que nunca pasó por el banco ════
 * El caso: el auxiliar de la 102 trae un pago que el estado de cuenta no tiene y
 * no va a tener —se pagó de otra cuenta, o la póliza lo codificó mal—. Como
 * partida en tránsito se quedaría ahí para siempre, ensuciando la conciliación
 * de todos los meses que vienen.
 *
 * NO se toca la póliza original: lo asentado, asentado queda. Se hace UNA póliza
 * de diario que saca el importe de la 102 y lo manda a la cuenta que el usuario
 * elija, renglón por renglón y por el lado contrario al original:
 *
 *   la línea ABONA la 102  →  CARGO 102 / ABONO destino
 *   la línea CARGA la 102  →  ABONO 102 / CARGO destino
 *
 * ── EL DETALLE QUE NO ES OBVIO ──
 * Esa póliza mete en la 102 un renglón NUEVO, que por sí solo también quedaría
 * «en tránsito» (tampoco tiene movimiento del banco). Por eso el original y su
 * compensación entran JUNTOS a un grupo de conciliación: se cancelan entre
 * ellos, y ninguno de los dos vuelve a pedir contraparte en el banco.
 */
export async function reclasificarLineas(
  companyId: string,
  lineIds: string[],
  opts: { cuentaDestinoId: string; concepto?: string; fecha?: string },
  userId?: string,
): Promise<{ ok: true; folio: number; lineas: number; total: number; grupo: string } | { error: string }> {
  const ids = Array.from(new Set((lineIds || []).map(String).filter(Boolean)));
  if (!ids.length) return { error: 'no hay líneas de la contabilidad seleccionadas' };
  const destino = String(opts?.cuentaDestinoId || '');
  if (!(await cuentaValida(companyId, destino))) return { error: 'elige la cuenta a la que se reclasifica' };

  const lns = (await query<any>(
    `SELECT l.id, l.entry_id, l.account_id, l.concepto, l.cargo::float AS cargo, l.abono::float AS abono,
            TO_CHAR(e.fecha,'YYYY-MM-DD') AS fecha, e.folio
       FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
      WHERE l.id = ANY($1::uuid[]) AND e.company_id=$2
      ORDER BY e.fecha, e.folio`, [ids, companyId])).rows;
  if (!lns.length) return { error: 'no se encontraron las líneas de la contabilidad' };
  if (lns.length !== ids.length) return { error: 'algunas líneas ya no existen; recarga la pantalla' };

  /* Todas de la MISMA cuenta: si no, la póliza estaría sacando dinero de dos
   * bancos a la vez y ninguno de los dos auxiliares quedaría explicado. */
  const origenId = lns[0].account_id;
  if (lns.some((l: any) => l.account_id !== origenId)) {
    return { error: 'las líneas son de cuentas distintas; reclasifícalas por separado' };
  }
  if (origenId === destino) return { error: 'la cuenta destino es la misma de la que sale: no habría nada que reclasificar' };

  /* Una línea ya amarrada a otro grupo no se puede reusar: sería contarla dos
   * veces y el saldo conciliado dejaría de cuadrar. */
  const yaUsadas = (await query<any>(
    `SELECT line_id FROM bancos_conciliacion_lineas WHERE company_id=$1 AND line_id = ANY($2::uuid[])`,
    [companyId, ids])).rows;
  if (yaUsadas.length) {
    return { error: `${yaUsadas.length} línea(s) ya están conciliadas en otro grupo` };
  }

  const grupo = (await query<{ id: string }>('SELECT gen_random_uuid() AS id')).rows[0].id;
  const texto = String(opts?.concepto || '').trim().slice(0, 180) || 'Reclasificación de la cuenta de banco';
  const lineas: any[] = [];
  let total = 0;
  for (const l of lns) {
    const cargo = round2(Number(l.cargo) || 0);
    const abono = round2(Number(l.abono) || 0);
    const imp = cargo > 0 ? cargo : abono;
    if (!(imp > 0)) return { error: `la línea de la póliza #${l.folio} va en cero` };
    total = round2(total + imp);
    const concepto = `${texto} (póliza #${l.folio})`.slice(0, 180);
    if (abono > 0) {
      lineas.push({ account_id: origenId, cargo: imp, concepto });
      lineas.push({ account_id: destino, abono: imp, concepto });
    } else {
      lineas.push({ account_id: origenId, abono: imp, concepto });
      lineas.push({ account_id: destino, cargo: imp, concepto });
    }
  }

  const fecha = opts?.fecha || lns[lns.length - 1].fecha;
  const pol = await crearPoliza(companyId, {
    tipo: 'DIARIO', fecha, concepto: texto, origen: 'BANCO',
    /* Con el grupo en el origen, deshacer el grupo sabe qué póliza borrar. */
    origen_uuid: `BANCO:RECLAS:${grupo}`, regla: 'conciliacion_reclasificacion', lineas,
  }, userId);

  /* El original y su compensación, al mismo grupo: se cancelan entre ellos y
   * ninguno vuelve a salir «en tránsito». */
  const nuevas = (await query<any>(
    `SELECT id FROM journal_lines WHERE entry_id=$1 AND account_id=$2`, [pol.id, origenId])).rows;
  for (const l of [...lns.map((l: any) => ({ id: l.id, entry_id: l.entry_id })),
                   ...nuevas.map((n: any) => ({ id: n.id, entry_id: pol.id }))]) {
    await query(
      `INSERT INTO bancos_conciliacion_lineas (company_id, grupo_id, line_id, entry_id)
       VALUES ($1,$2,$3,$4) ON CONFLICT (company_id, line_id) DO NOTHING`,
      [companyId, grupo, l.id, l.entry_id]);
  }

  return { ok: true, folio: pol.folio, lineas: lns.length, total, grupo };
}

/** Suelta un grupo de cotejo completo: los movimientos del banco y sus líneas. */
export async function deshacerGrupo(companyId: string, grupoId: string, userId?: string) {
  const delGrupo = (await query<any>(
    `SELECT id, cuenta_id FROM bancos_movimientos WHERE company_id=$1 AND conciliado_grupo_id=$2`,
    [companyId, grupoId])).rows || [];
  for (const g of delGrupo) {
    await registrarHistorial({ companyId, cuentaId: g.cuenta_id, movimientoId: g.id, accion: 'DESHACER',
      grupoId, algoritmo: ALGORITMO_COTEJO, usuarioId: userId });
  }
  const r = await query(
    `UPDATE bancos_movimientos
        SET poliza_id=NULL, conciliado_line_id=NULL, conciliado_grupo_id=NULL, concil_estado='confirmado'
      WHERE company_id=$1 AND conciliado_grupo_id=$2`, [companyId, grupoId]);
  await query(`DELETE FROM bancos_conciliacion_lineas WHERE company_id=$1 AND grupo_id=$2`, [companyId, grupoId]);
  /* Si el grupo era una RECLASIFICACIÓN, su póliza nació aquí y se va con él.
   * La del cotejo no se toca: esa es de la contabilidad. */
  const rec = (await query<any>(
    `SELECT id FROM journal_entries WHERE company_id=$1 AND origen_uuid=$2`,
    [companyId, `BANCO:RECLAS:${grupoId}`])).rows[0];
  if (rec) {
    await query(`DELETE FROM journal_lines WHERE entry_id=$1`, [rec.id]);
    await query(`DELETE FROM journal_entries WHERE id=$1 AND company_id=$2`, [rec.id, companyId]);
  }
  return { ok: true, movimientos: r.rowCount || 0, polizaBorrada: !!rec };
}

/**
 * BORRA la conciliación completa de un estado de cuenta y la deja como recién
 * subido.
 *
 * ── POR QUÉ HACE FALTA ──
 * Deshacer movimiento por movimiento es imposible en un estado de 228 renglones.
 * Cuando el cotejo salió mal —cuenta contable equivocada, pólizas duplicadas de
 * un respaldo— lo que se quiere es empezar de cero.
 *
 * Lo COTEJADO sólo se desliga: esas pólizas son de la contabilidad y no las creó
 * la conciliación. Lo CONTABILIZADO desde aquí sí se borra con su póliza, porque
 * nació de este estado de cuenta y si no quedaría huérfano. Las facturas y los
 * recibos de nómina que se habían marcado pagados vuelven a quedar por pagar.
 */
export async function eliminarConciliacion(companyId: string, estadoId: string, userId?: string) {
  const movs = (await query<any>(
    `SELECT id, poliza_id, concil_estado FROM bancos_movimientos
      WHERE company_id=$1 AND estado_id=$2 AND (poliza_id IS NOT NULL OR concil_estado <> 'pendiente')`,
    [companyId, estadoId])).rows;

  let deshechos = 0, polizasBorradas = 0;
  for (const m of movs) {
    const borraPoliza = m.concil_estado !== 'conciliado' && !!m.poliza_id;
    const r: any = await descontabilizar(companyId, m.id, userId);
    if (!r?.error) { deshechos++; if (borraPoliza) polizasBorradas++; }
  }
  /* Y los que quedaron 'omitido' o 'confirmado' a mano vuelven a pendiente: la
   * idea es dejar el estado como recién subido, no a medio camino. */
  await query(
    `UPDATE bancos_movimientos SET concil_estado='pendiente', clasificacion=NULL
      WHERE company_id=$1 AND estado_id=$2 AND poliza_id IS NULL`, [companyId, estadoId]);
  return { ok: true, deshechos, polizasBorradas };
}

/**
 * Los movimientos de la CUENTA 102 del banco en el rango del estado (el "libro"),
 * marcando cuáles ya empataron con un movimiento bancario. Sirve para ver el otro
 * lado de la conciliación: lo que está en la contabilidad pero no en el banco (en
 * tránsito) queda sin marca.
 */
export async function movimientosDelLibro(companyId: string, estadoId: string) {
  const est = (await query<any>(
    `SELECT bc.cuenta_contable_id AS banco_cuenta_id, e.anio, e.mes, aa.codigo, aa.nombre
       FROM bancos_estados_cuenta e JOIN bancos_cuentas bc ON bc.id = e.cuenta_id
       LEFT JOIN accounting_accounts aa ON aa.id = bc.cuenta_contable_id
      WHERE e.id=$1 AND e.company_id=$2`, [estadoId, companyId])).rows[0];
  if (!est || !est.banco_cuenta_id) return { cuenta: null, lineas: [] };
  const cuenta = { codigo: est.codigo, nombre: est.nombre };

  /* El "libro" del banco es TODO el mes del estado de cuenta, no sólo ±2 días
   * alrededor de cada línea: así se ven TODOS los movimientos de la 102 del
   * periodo —aunque todavía no tengan su contraparte en el banco (quedan "en
   * tránsito")—. Se une con el rango real de las líneas por si el corte del banco
   * se sale del mes calendario. Antes, con un estado de pocas líneas, se ocultaban
   * los demás movimientos contables del mes. */
  const mm = String(est.mes).padStart(2, '0');
  const mesIni = `${est.anio}-${mm}-01`;
  const mesFin = new Date(Date.UTC(est.anio, est.mes, 0)).toISOString().slice(0, 10);
  const rango = await rangoDelEstado(companyId, estadoId);
  const desde = rango && rango.desde < mesIni ? rango.desde : mesIni;
  const hasta = rango && rango.hasta > mesFin ? rango.hasta : mesFin;

  const lineas = (await query<any>(
    `SELECT l.id, TO_CHAR(e.fecha,'YYYY-MM-DD') AS fecha, e.folio, e.concepto AS poliza_concepto,
            l.concepto, l.cargo::float AS cargo, l.abono::float AS abono,
            -- Conciliada si un movimiento del banco la COTEJÓ (conciliado_line_id) o
            -- si su póliza NACIÓ de un movimiento del banco (poliza_id = e.id).
            -- …o si entró a un cotejo manual N↔M, donde la liga la lleva el GRUPO
            -- y no la columna del movimiento: sin esto, las líneas de un cotejo
            -- de varios contra varios seguirían saliendo «en tránsito».
            COALESCE(
              (SELECT bm.id FROM bancos_movimientos bm
                WHERE bm.company_id=$1 AND (bm.conciliado_line_id = l.id OR bm.poliza_id = e.id) LIMIT 1),
              (SELECT bl.grupo_id FROM bancos_conciliacion_lineas bl
                WHERE bl.company_id=$1 AND bl.line_id = l.id LIMIT 1)
            ) AS empatado_con,
            (SELECT bl.grupo_id FROM bancos_conciliacion_lineas bl
              WHERE bl.company_id=$1 AND bl.line_id = l.id LIMIT 1) AS grupo_id
       FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
      WHERE e.company_id=$1 AND l.account_id=$2 AND e.fecha BETWEEN $3 AND $4
      ORDER BY e.fecha, e.folio`, [companyId, est.banco_cuenta_id, desde, hasta])).rows;
  return { cuenta, lineas };
}

/* ═══════════════════════════════════════════════════════════════════════════
   REPORTE DE CONCILIACIÓN BANCARIA (el documento formal, imprimible)
   ───────────────────────────────────────────────────────────────────────────
   El clásico de saldos ajustados:
     Saldo según estado de cuenta (banco)
       (+) depósitos en tránsito     (en libros, no en el banco: cargos a la 102 sin banco)
       (−) cheques/pagos en circulación (en libros, no en el banco: abonos a la 102 sin banco)
       = SALDO CONCILIADO
     Saldo según libros (102)
       (+) depósitos del banco no registrados  (en el banco, no en libros)
       (−) cargos/comisiones del banco no registrados
       = SALDO CONCILIADO
   Los dos saldos conciliados deben coincidir. Los importes salen de lo mismo que
   ve la pantalla; no se inventa nada.
   ═══════════════════════════════════════════════════════════════════════════ */

const MESES_REP = ['', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio',
  'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

export async function datosConciliacion(companyId: string, estadoId: string) {
  const est = (await query<any>(
    `SELECT e.anio, e.mes, e.saldo_final::float AS saldo_banco,
            bc.cuenta_contable_id AS banco_cuenta_id, bc.alias, bc.banco_nombre,
            aa.codigo AS cuenta_codigo, aa.nombre AS cuenta_nombre
       FROM bancos_estados_cuenta e JOIN bancos_cuentas bc ON bc.id = e.cuenta_id
       LEFT JOIN accounting_accounts aa ON aa.id = bc.cuenta_contable_id
      WHERE e.id=$1 AND e.company_id=$2`, [estadoId, companyId])).rows[0];
  if (!est) return { error: 'no se encontró el estado de cuenta' as const };

  const cutoff = new Date(Date.UTC(est.anio, est.mes, 0)).toISOString().slice(0, 10);

  // Saldo según libros (102) acumulado al corte.
  let saldoLibros = 0;
  if (est.banco_cuenta_id) {
    const r = await query<any>(
      `SELECT COALESCE(SUM(l.cargo - l.abono),0)::float AS s
         FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id
        WHERE e.company_id=$1 AND l.account_id=$2 AND e.fecha <= $3`,
      [companyId, est.banco_cuenta_id, cutoff]);
    saldoLibros = r.rows[0]?.s || 0;
  }

  // Movimientos del banco sin contabilizar (en el banco, no en libros).
  const bancoSinReg = (await query<any>(
    `SELECT TO_CHAR(fecha,'YYYY-MM-DD') AS fecha, concepto, deposito::float, retiro::float
       FROM bancos_movimientos
      WHERE company_id=$1 AND estado_id=$2 AND inferido=false
        AND poliza_id IS NULL AND concil_estado <> 'omitido' AND (deposito>0 OR retiro>0)
      ORDER BY orden, fecha`, [companyId, estadoId])).rows;
  const bancoDep = bancoSinReg.filter((m) => Number(m.deposito) > 0);
  const bancoRet = bancoSinReg.filter((m) => Number(m.retiro) > 0);

  // Movimientos de la 102 en tránsito (en libros, no en el banco).
  const libro = await movimientosDelLibro(companyId, estadoId);
  const transito = (libro.lineas || []).filter((l: any) => !l.empatado_con);
  const depTransito = transito.filter((l: any) => Number(l.cargo) > 0);
  const chequesCirc = transito.filter((l: any) => Number(l.abono) > 0);

  const sum = (arr: any[], k: string) => round2(arr.reduce((a, x) => a + Number(x[k] || 0), 0));
  const tDepTransito = sum(depTransito, 'cargo');
  const tChequesCirc = sum(chequesCirc, 'abono');
  const tBancoDep = sum(bancoDep, 'deposito');
  const tBancoRet = sum(bancoRet, 'retiro');

  const saldoConcBanco = round2(est.saldo_banco + tDepTransito - tChequesCirc);
  const saldoConcLibros = round2(saldoLibros + tBancoDep - tBancoRet);
  const diferencia = round2(saldoConcBanco - saldoConcLibros);

  return {
    est, cutoff,
    saldoBanco: round2(est.saldo_banco), saldoLibros: round2(saldoLibros),
    depTransito, chequesCirc, bancoDep, bancoRet,
    tDepTransito, tChequesCirc, tBancoDep, tBancoRet,
    saldoConcBanco, saldoConcLibros, diferencia,
    cuadra: Math.abs(diferencia) <= 0.02,
  };
}

/**
 * El documento de conciliación bancaria en el formato de SALDOS AJUSTADOS
 * (modelo del usuario, en bloques verticales): balance según banco ± partidas =
 * conciliado; balance según libros ± partidas = conciliado; los dos deben
 * coincidir. Dos columnas de importe: «Parcial» (cada partida) e «Importe»
 * (subtotales y balances). Los datos salen de `datosConciliacion`.
 */
export async function conciliacionPdf(companyId: string, estadoId: string): Promise<{ buffer: Buffer; nombre: string }> {
  const d = await datosConciliacion(companyId, estadoId);
  if ('error' in d) throw new Error(d.error);
  const emp = (await query<any>(`SELECT business_name, rfc FROM companies WHERE id=$1`, [companyId])).rows[0] || {};
  const alCorte = d.cutoff.split('-').reverse().join('/');   // dd/mm/aaaa

  const filas: Array<Record<string, any>> = [];
  const balance = (c: string, total: number) => filas.push({ concepto: c, total, _bold: true, _fondo: '#DCE6F5' });
  const encab = (c: string, total: number) => filas.push({ concepto: c, total, _bold: true, _fondo: '#EEF2F7' });
  const grupo = (c: string) => filas.push({ concepto: c, _bold: true });
  const det = (c: string, parcial: number) => filas.push({ concepto: `      ${c}`, parcial });
  const totGrupo = (c: string, total: number) => filas.push({ concepto: `   ${c}`, total });
  const blanco = () => filas.push({});

  // ── Bloque BANCO ──
  encab(`BALANCE SEGÚN ESTADO DE CUENTA (BANCO) al ${alCorte}`, d.saldoBanco);
  grupo('(+) Depósitos en tránsito (en libros, aún no en el banco)');
  d.depTransito.forEach((l: any) => det(`${l.fecha} · ${l.concepto || l.poliza_concepto || 'Depósito'} (pól. #${l.folio})`, l.cargo));
  totGrupo('Total depósitos en tránsito', d.tDepTransito);
  grupo('(−) Cheques / pagos en circulación (en libros, aún no en el banco)');
  d.chequesCirc.forEach((l: any) => det(`${l.fecha} · ${l.concepto || l.poliza_concepto || 'Pago'} (pól. #${l.folio})`, l.abono));
  totGrupo('Total cheques / pagos en circulación', d.tChequesCirc);
  balance('= BALANCE CONCILIADO SEGÚN BANCO', d.saldoConcBanco);

  blanco();

  // ── Bloque LIBROS ──
  encab(`BALANCE SEGÚN LIBROS (cuenta ${d.est.cuenta_codigo || '102'}) al ${alCorte}`, d.saldoLibros);
  grupo('(+) Depósitos del banco no registrados en libros');
  d.bancoDep.forEach((m: any) => det(`${m.fecha} · ${m.concepto || 'Depósito'}`, m.deposito));
  totGrupo('Total por registrar (ingresos)', d.tBancoDep);
  grupo('(−) Cargos / comisiones del banco no registrados en libros');
  d.bancoRet.forEach((m: any) => det(`${m.fecha} · ${m.concepto || 'Cargo'}`, m.retiro));
  totGrupo('Total por registrar (egresos)', d.tBancoRet);
  balance('= BALANCE CONCILIADO SEGÚN LIBROS', d.saldoConcLibros);

  const buffer = await reporteTablaPdf({
    titulo: 'CONCILIACIÓN BANCARIA',
    empresa: emp.business_name || '', rfc: emp.rfc || '',
    empresaId: companyId,
    subtitulos: [
      `Banco: ${d.est.banco_nombre || d.est.alias}   ·   Cuenta contable: ${d.est.cuenta_codigo || '—'}`,
      `Periodo: ${MESES_REP[d.est.mes]} ${d.est.anio}`,
      d.cuadra ? '✓ CUADRA: los dos balances conciliados coinciden'
               : `DIFERENCIA de ${d.diferencia.toFixed(2)} — hay partidas por revisar (falta conciliar movimientos)`,
    ],
    columnas: [
      { titulo: 'Concepto', clave: 'concepto', ancho: 64, align: 'left' },
      { titulo: 'Parcial', clave: 'parcial', ancho: 18, align: 'right', pesos: true },
      { titulo: 'Importe', clave: 'total', ancho: 18, align: 'right', pesos: true },
    ],
    filas,
    nota: 'Depósitos en tránsito y cheques/pagos en circulación = movimientos ya en libros que el banco aún no refleja. '
      + 'Los cargos/comisiones del banco no registrados deben capturarse en libros («Conciliar todo»). Los dos balances conciliados deben coincidir.',
    orientacion: 'portrait',
  });

  // Nombre único (con fecha y hora) para NO sobrescribir un PDF anterior.
  const s = new Date(); const z = (n: number) => String(n).padStart(2, '0');
  const stamp = `${s.getFullYear()}${z(s.getMonth() + 1)}${z(s.getDate())}-${z(s.getHours())}${z(s.getMinutes())}${z(s.getSeconds())}`;
  return { buffer, nombre: `Conciliacion_${(emp.rfc || '').trim()}_${d.est.anio}${z(d.est.mes)}_${stamp}.pdf` };
}
