/**
 * Conciliación bancaria V1.2 — lo que faltaba del documento
 * (`docs/CONCILIACION_BANCARIA_ESPEC_V1_2.md`):
 *
 *  §5 Comisiones bancarias: patrones configurables que SUGIEREN (nunca registran
 *     solos) y una ventana de registro asistido con vista previa de la póliza.
 *     El IVA sale del CFDI o de lo que el usuario lea en su documentación; NO se
 *     calcula un 16 % ni se supone que el total trae IVA. Sin CFDI se registra
 *     con la documentación marcada como pendiente.
 *  §6 Alta de cuenta bancaria desde la misma pantalla, con su cuenta contable:
 *     elegir una existente (se valida que sea compatible y se avisa si ya la usa
 *     otra cuenta) o crear una subcuenta, con el código agrupador SUGERIDO desde
 *     el catálogo de ESA empresa (el padre o las hermanas), nunca uno universal.
 *  BBVA: confirmar o voltear el lado de un movimiento «en duda», recalculando el
 *     saldo del estado para que se vea si cuadra.
 *
 * La versión del algoritmo y la auditoría (§8) viven en `conciliacion-historial.ts`.
 */
import { query } from '../../config/database';
import { crearPoliza } from '../accounting/polizas.service';
import * as catalogo from '../accounting/catalogo.service';
import * as bancos from './bancos.service';
import { BANKS_MX } from '../suppliers/banks-mx';
import { getConfig } from './conciliacion-contable.service';
import { registrarHistorial } from './conciliacion-historial';
import { ValidationError, NotFoundError, ConflictError } from '../../middleware/errorHandler';

const r2 = (n: any) => Math.round((Number(n) || 0) * 100) / 100;
const cent = (n: any) => Math.round((Number(n) || 0) * 100);
export const ALGORITMO_COMISION = 'comision-asistida 1.0';

/* ═════════════════════════════ §5.1 PATRONES ═════════════════════════════ */

/**
 * Los de fábrica. Se dejaron FUERA «SPEI» y «TRANSFERENCIA» solos (los cita el
 * documento como ejemplo): casi todo movimiento es una transferencia, y marcarlos
 * como comisión llenaría el filtro de falsos positivos. «COMISION SPEI» sí entra
 * por «COMISION». Cada empresa agrega los suyos.
 */
export const PATRONES_FABRICA = ['COMISION', 'MANEJO DE CUENTA', 'ANUALIDAD', 'SERVICIO BANCARIO', 'CUOTA MENSUAL', 'IVA COM'];

export const normaTxt = (t: string) =>
  String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

/** ¿El concepto sugiere comisión? Devuelve el patrón que coincidió (o null). */
export function patronComision(concepto: string, patrones: string[] = PATRONES_FABRICA): string | null {
  const c = normaTxt(concepto);
  for (const p of patrones) {
    const n = normaTxt(p);
    if (n && c.includes(n)) return p;
  }
  return null;
}

export async function getPatrones(companyId: string): Promise<{ patrones: string[]; deFabrica: boolean }> {
  const r = await query<any>(`SELECT patrones_comision FROM bancos_config WHERE company_id=$1`, [companyId])
    .catch(() => ({ rows: [] as any[] }));
  const p = r.rows[0]?.patrones_comision;
  return Array.isArray(p) && p.length ? { patrones: p, deFabrica: false } : { patrones: PATRONES_FABRICA, deFabrica: true };
}

export async function setPatrones(companyId: string, patrones: string[] | null) {
  const limpios = (patrones || []).map((p) => String(p || '').trim()).filter((p) => p.length >= 3).slice(0, 40);
  if (patrones && patrones.length && !limpios.length) throw new ValidationError('Cada patrón necesita al menos 3 letras.');
  await query(
    `INSERT INTO bancos_config (company_id, patrones_comision) VALUES ($1, $2)
     ON CONFLICT (company_id) DO UPDATE SET patrones_comision = EXCLUDED.patrones_comision, updated_at = NOW()`,
    [companyId, limpios.length ? limpios : null]);
  return getPatrones(companyId);
}

/* ═══════════════════════════ §5.2 REGISTRO ASISTIDO ═══════════════════════ */

/**
 * IVA trasladado del comprobante, del nodo de Impuestos a nivel comprobante (el que
 * trae TotalImpuestosTrasladados), sumando sólo Impuesto="002". null si no hay nodo.
 */
export function ivaDeCfdi(xml: string): number | null {
  const bloques = [...String(xml || '').matchAll(/<(?:\w+:)?Impuestos\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?Impuestos>/g)];
  const nivelComprobante = bloques.filter((b) => /TotalImpuestosTrasladados=/.test(b[1])).pop();
  if (!nivelComprobante) return null;
  let iva = 0, hay = false;
  for (const t of nivelComprobante[2].matchAll(/<(?:\w+:)?Traslado\b([^>]*)\/?>/g)) {
    const at = t[1];
    if (/Impuesto="002"/.test(at)) {
      const m = /Importe="([\d.]+)"/.exec(at);
      if (m) { iva += Number(m[1]); hay = true; }
    }
  }
  return hay ? r2(iva) : 0;
}

export type FuenteDesglose = 'CFDI' | 'DOCUMENTO' | 'SIN_DESGLOSE';

export interface EntradaComision {
  total: number;            // lo que el banco cobró (o bonificó)
  esRetiro: boolean;
  fuente: FuenteDesglose;
  iva?: number | null;      // CFDI: el del XML · DOCUMENTO: el que leyó el usuario · SIN_DESGLOSE: se ignora
  cuentaGastoId: string;
  cuentaIvaId?: string | null;
  cuentaBancoId: string;
  concepto: string;
  uuid?: string | null;
  rfc?: string | null;
}

/**
 * Los renglones de la póliza. PURA. Base = total − IVA; el IVA sólo existe si
 * vino del CFDI o del documento que el usuario tiene a la vista.
 */
export function lineasComision(e: EntradaComision): { lineas: any[]; base: number; iva: number } {
  const total = r2(e.total);
  if (!(total > 0)) throw new ValidationError('El movimiento no tiene importe.');
  const iva = e.fuente === 'SIN_DESGLOSE' ? 0 : r2(e.iva || 0);
  if (iva < 0) throw new ValidationError('El IVA no puede ser negativo.');
  if (iva >= total) throw new ValidationError('El IVA no puede ser igual o mayor que el total cobrado.');
  if (iva > 0 && !e.cuentaIvaId) throw new ValidationError('Falta la cuenta de IVA acreditable de comisiones.');
  if (e.fuente === 'DOCUMENTO' && !(iva > 0)) {
    throw new ValidationError('Con «según mi documento» captura el IVA que trae; si no trae, usa «sin desglose».');
  }
  const base = r2(total - iva);
  const extra = { uuid_cfdi: e.uuid || undefined, party_rfc: e.rfc || undefined };
  const lado = (cargo: boolean, monto: number) => (cargo ? { cargo: monto } : { abono: monto });
  // Retiro: cargo gasto (+IVA), abono banco. Bonificación (depósito): al revés.
  const lineas = [
    { account_id: e.cuentaGastoId, ...lado(e.esRetiro, base), concepto: e.concepto, ...extra },
    ...(iva > 0 ? [{ account_id: e.cuentaIvaId, ...lado(e.esRetiro, iva), concepto: `IVA ${e.concepto}`.slice(0, 180), ...extra }] : []),
    { account_id: e.cuentaBancoId, ...lado(!e.esRetiro, total), concepto: e.concepto, ...extra },
  ];
  return { lineas, base, iva };
}

async function movimiento(companyId: string, movId: string) {
  const m = (await query<any>(
    `SELECT bm.id, bm.estado_id, bm.cuenta_id, TO_CHAR(bm.fecha,'YYYY-MM-DD') AS fecha, bm.concepto, bm.referencia,
            bm.retiro::float AS retiro, bm.deposito::float AS deposito, bm.cfdi_uuid, bm.clasificacion,
            bm.poliza_id, bm.rfc_contraparte,
            bc.alias, bc.banco_nombre, bc.numero_cuenta, bc.moneda, bc.cuenta_contable_id,
            a.codigo AS banco_codigo, a.nombre AS banco_cuenta_nombre
       FROM bancos_movimientos bm
       JOIN bancos_cuentas bc ON bc.id = bm.cuenta_id
       LEFT JOIN accounting_accounts a ON a.id = bc.cuenta_contable_id
      WHERE bm.id=$1 AND bm.company_id=$2`, [movId, companyId])).rows[0];
  if (!m) throw new NotFoundError('No se encontró el movimiento.');
  return m;
}

/** Todo lo que la ventana flotante necesita para registrar una comisión. */
export async function datosComision(companyId: string, movId: string) {
  const m = await movimiento(companyId, movId);
  const cfg = await getConfig(companyId);
  const { patrones } = await getPatrones(companyId);
  const total = r2(m.retiro > 0 ? m.retiro : m.deposito);
  // CFDI candidatos: recibidos, no cancelados, mismo importe (±10¢) y ±40 días.
  const cands = (await query<any>(
    `SELECT uuid, rfc_emisor, nombre_emisor, TO_CHAR(fecha_emision,'YYYY-MM-DD') AS fecha,
            subtotal::float AS subtotal, COALESCE(descuento,0)::float AS descuento, total::float AS total, xml
       FROM cfdi_recibidos
      WHERE company_id=$1 AND direccion='recibidos' AND tipo_comprobante='I'
        AND COALESCE(estado_sat,'') NOT ILIKE 'cancel%'
        AND ABS(total - $2) <= 0.10
        AND fecha_emision BETWEEN $3::date - 40 AND $3::date + 40
        AND ($4::text IS NULL OR rfc_emisor = $4)
      ORDER BY ABS(fecha_emision::date - $3::date) LIMIT 10`,
    [companyId, total, m.fecha, m.rfc_contraparte || null])).rows
    .map((c: any) => ({ uuid: c.uuid, rfc: c.rfc_emisor, nombre: c.nombre_emisor, fecha: c.fecha,
      subtotal: c.subtotal, descuento: c.descuento, total: c.total, iva: ivaDeCfdi(c.xml) }));
  // El IVA que el banco cargó APARTE el mismo día (renglón propio).
  const ivaAparte = (await query<any>(
    `SELECT id, concepto, retiro::float AS retiro, poliza_id FROM bancos_movimientos
      WHERE company_id=$1 AND estado_id=$2 AND fecha=$3::date AND id<>$4
        AND (clasificacion='iva_comision' OR concepto ILIKE '%IVA%') LIMIT 5`,
    [companyId, m.estado_id, m.fecha, movId])).rows;
  return {
    movimiento: {
      id: m.id, fecha: m.fecha, concepto: m.concepto, referencia: m.referencia, total,
      esRetiro: m.retiro > 0, contabilizado: !!m.poliza_id, rfc: m.rfc_contraparte || null, uuid: m.cfdi_uuid || null,
      patron: patronComision(m.concepto, patrones),
    },
    banco: { alias: m.alias, nombre: m.banco_nombre, numero: m.numero_cuenta, moneda: m.moneda,
      cuentaContableId: m.cuenta_contable_id, codigo: m.banco_codigo, cuentaNombre: m.banco_cuenta_nombre },
    cuentas: {
      gastoId: cfg.cuentaComisionesId, gastoCodigo: cfg.comisionesCodigo, gastoNombre: cfg.comisionesNombre,
      ivaId: cfg.cuentaIvaComisionesId, ivaCodigo: (cfg as any).ivaCodigo ?? null, ivaNombre: (cfg as any).ivaNombre ?? null,
    },
    candidatos: cands,
    ivaAparte,
  };
}

export interface PeticionComision {
  fuente: FuenteDesglose;
  uuid?: string | null;
  iva?: number | null;
  ivaNota?: string | null;
  cuentaGastoId?: string | null;
  cuentaIvaId?: string | null;
}

async function armar(companyId: string, movId: string, p: PeticionComision) {
  const m = await movimiento(companyId, movId);
  if (m.poliza_id) throw new ConflictError('Este movimiento ya está contabilizado o conciliado.');
  if (!m.cuenta_contable_id) throw new ValidationError('La cuenta bancaria no tiene cuenta contable: ligala primero.');
  const cfg = await getConfig(companyId);
  const gasto = p.cuentaGastoId || cfg.cuentaComisionesId;
  const ivaCta = p.cuentaIvaId || cfg.cuentaIvaComisionesId;
  if (!gasto) throw new ValidationError('Elige la cuenta de gasto de comisiones.');
  const total = r2(m.retiro > 0 ? m.retiro : m.deposito);
  let iva: number | null = null, uuid: string | null = null, rfc: string | null = m.rfc_contraparte || null;
  if (p.fuente === 'CFDI') {
    if (!p.uuid) throw new ValidationError('Elige el CFDI.');
    const c = (await query<any>(
      `SELECT uuid, rfc_emisor, total::float AS total, xml, estado_sat FROM cfdi_recibidos
        WHERE company_id=$1 AND uuid = ANY($2::text[]) LIMIT 1`,
      /* La bóveda guarda el UUID como lo trajo el XML (mayúsculas del SAT o
       * minúsculas de otros emisores): se buscan las dos formas sin perder el índice. */
      [companyId, [String(p.uuid).trim().toUpperCase(), String(p.uuid).trim().toLowerCase()]])).rows[0];
    if (!c) throw new ValidationError('Ese UUID no está en los CFDI recibidos de la empresa.');
    if (/cancel/i.test(c.estado_sat || '')) throw new ValidationError('Ese CFDI está cancelado.');
    if (Math.abs(cent(c.total) - cent(total)) > 10) {
      throw new ValidationError(`El CFDI es por ${r2(c.total).toFixed(2)} y el banco cobró ${total.toFixed(2)}: no ampara este movimiento.`);
    }
    iva = ivaDeCfdi(c.xml);
    if (iva === null) iva = 0;
    uuid = c.uuid; rfc = c.rfc_emisor;
  } else if (p.fuente === 'DOCUMENTO') {
    iva = Number(p.iva);
    if (!Number.isFinite(iva)) throw new ValidationError('Captura el IVA que trae tu documento.');
    if (!String(p.ivaNota || '').trim()) throw new ValidationError('Di de qué documento sale el IVA (p. ej. «estado de cuenta, página 3»).');
  }
  const concepto = (`Comisión bancaria · ${m.concepto || ''}`).slice(0, 180);
  const { lineas, base, iva: ivaFinal } = lineasComision({
    total, esRetiro: m.retiro > 0, fuente: p.fuente, iva, cuentaGastoId: gasto, cuentaIvaId: ivaCta,
    cuentaBancoId: m.cuenta_contable_id, concepto, uuid, rfc,
  });
  return { m, lineas, base, iva: ivaFinal, total, uuid, rfc, concepto, docPendiente: !uuid };
}

/** Vista previa: los renglones con código y nombre de cada cuenta, sin guardar nada. */
export async function previaComision(companyId: string, movId: string, p: PeticionComision) {
  const a = await armar(companyId, movId, p);
  const ids = [...new Set(a.lineas.map((l) => l.account_id))];
  const ctas = (await query<any>(`SELECT id, codigo, nombre FROM accounting_accounts WHERE company_id=$1 AND id = ANY($2::uuid[])`,
    [companyId, ids])).rows;
  const de = (id: string) => ctas.find((c: any) => c.id === id) || {};
  return {
    fecha: a.m.fecha, concepto: a.concepto, base: a.base, iva: a.iva, total: a.total, uuid: a.uuid, rfc: a.rfc,
    docPendiente: a.docPendiente,
    lineas: a.lineas.map((l) => ({ codigo: de(l.account_id).codigo, nombre: de(l.account_id).nombre,
      cargo: l.cargo || 0, abono: l.abono || 0, concepto: l.concepto })),
  };
}

/** Confirmar registro: la póliza, el movimiento contabilizado y la auditoría. */
export async function registrarComision(companyId: string, movId: string, p: PeticionComision, userId?: string) {
  const a = await armar(companyId, movId, p);
  const pol = await crearPoliza(companyId, {
    tipo: a.m.retiro > 0 ? 'EGRESO' : 'INGRESO', fecha: a.m.fecha, concepto: a.concepto,
    origen: 'BANCO', origen_uuid: `BANCO:${movId}`, regla: 'comision_asistida', lineas: a.lineas,
  } as any, userId);
  await query(
    `UPDATE bancos_movimientos
        SET clasificacion=$3, cfdi_uuid=$4, poliza_id=$5, concil_estado='contabilizado',
            doc_pendiente=$6, concil_metodo='REGISTRO_ASISTIDO', concil_algoritmo=$7
      WHERE id=$1 AND company_id=$2`,
    [movId, companyId, 'comision', a.uuid, pol.id, a.docPendiente, ALGORITMO_COMISION]);
  if (a.uuid) {
    await query(`UPDATE cfdi_recibidos SET pagado_mov_id=$3, pagado_at=NOW() WHERE company_id=$1 AND uuid=$2`,
      [companyId, a.uuid, movId]);
  }
  await registrarHistorial({
    companyId, cuentaId: a.m.cuenta_id, movimientoId: movId, accion: 'REGISTRAR', metodo: 'REGISTRO_ASISTIDO',
    algoritmo: ALGORITMO_COMISION,
    criterios: { fuente: p.fuente, base: a.base, iva: a.iva, ivaNota: p.ivaNota || null, docPendiente: a.docPendiente },
    entryId: pol.id, bancoFecha: a.m.fecha, bancoImporte: a.total, libroFecha: a.m.fecha, libroImporte: a.total,
    rfcBanco: a.m.rfc_contraparte, rfcLibro: a.rfc, usuarioId: userId,
  });
  return { ok: true, folio: pol.folio, docPendiente: a.docPendiente, base: a.base, iva: a.iva };
}

/* ═══════════════════════ §6 ALTA DE CUENTA BANCARIA ═══════════════════════ */

const TIPOS_BANCO = ['CHEQUES', 'TARJETA_CREDITO', 'INVERSION'];

/** Qué cuenta contable es compatible con cada tipo de cuenta bancaria. PURA. */
export function compatibleConBanco(tipoBanco: string, cta: { tipo?: string; naturaleza?: string }): string | null {
  const t = String(cta.tipo || '').toUpperCase(), n = String(cta.naturaleza || '').toUpperCase();
  if (tipoBanco === 'TARJETA_CREDITO') {
    return t === 'PASIVO' && n === 'ACREEDORA' ? null
      : 'Una tarjeta de crédito es un PASIVO de naturaleza acreedora: elige una cuenta de pasivo.';
  }
  return t === 'ACTIVO' && n === 'DEUDORA' ? null
    : 'Una cuenta de banco (cheques o inversión) es un ACTIVO de naturaleza deudora: elige una cuenta de activo.';
}

/**
 * Código agrupador sugerido para una subcuenta NUEVA, desde el catálogo de la
 * empresa: el del padre; si el padre no tiene, el más usado entre sus hijas. Si
 * no hay de dónde, ninguno (lo elige el usuario). PURA sobre los datos dados.
 */
export function sugerirAgrupador(padre: { codigo_agrupador?: string | null } | null,
  hermanas: Array<{ codigo_agrupador?: string | null }>): { codigo: string | null; motivo: string } {
  if (padre?.codigo_agrupador) return { codigo: padre.codigo_agrupador, motivo: 'el de la cuenta padre' };
  const cuenta = new Map<string, number>();
  for (const h of hermanas) if (h.codigo_agrupador) cuenta.set(h.codigo_agrupador, (cuenta.get(h.codigo_agrupador) || 0) + 1);
  const top = [...cuenta.entries()].sort((a, b) => b[1] - a[1])[0];
  if (top) return { codigo: top[0], motivo: `el de ${top[1]} subcuenta(s) hermana(s)` };
  return { codigo: null, motivo: 'ni el padre ni sus subcuentas tienen agrupador: elígelo tú' };
}

/** Lo que la ventana de alta necesita: bancos, cuentas contables candidatas y agrupadores. */
export async function apoyoAltaCuenta(companyId: string) {
  const ctas = (await query<any>(
    `SELECT a.id, a.codigo, a.nombre, a.tipo, a.naturaleza, a.codigo_agrupador, s.nombre AS agrupador_nombre,
            EXISTS (SELECT 1 FROM accounting_accounts h WHERE h.parent_id = a.id) AS tiene_hijas,
            (SELECT string_agg(bc.alias, ', ') FROM bancos_cuentas bc
              WHERE bc.company_id = a.company_id AND bc.cuenta_contable_id = a.id AND bc.deleted_at IS NULL) AS ligada_a
       FROM accounting_accounts a
       LEFT JOIN sat_codigos_agrupadores s ON s.codigo = a.codigo_agrupador
      WHERE a.company_id=$1 AND COALESCE(a.activa, true)
        AND a.tipo IN ('ACTIVO','PASIVO')
      ORDER BY a.codigo`, [companyId])).rows;
  const agrupadores = (await query<any>(
    `SELECT codigo, nombre FROM sat_codigos_agrupadores WHERE codigo LIKE '102%' OR codigo LIKE '205%' OR codigo LIKE '201%'
      ORDER BY codigo`)).rows;
  return { bancos: BANKS_MX, cuentas: ctas, agrupadores, tipos: TIPOS_BANCO };
}

export async function sugerenciaAgrupador(companyId: string, parentId: string) {
  const padre = (await query<any>(`SELECT id, codigo, codigo_agrupador FROM accounting_accounts WHERE company_id=$1 AND id=$2`,
    [companyId, parentId])).rows[0];
  if (!padre) throw new NotFoundError('La cuenta padre no existe en esta empresa.');
  const hermanas = (await query<any>(`SELECT codigo_agrupador FROM accounting_accounts WHERE company_id=$1 AND parent_id=$2`,
    [companyId, parentId])).rows;
  return sugerirAgrupador(padre, hermanas);
}

export interface AltaCuenta {
  bancoClave?: string; bancoNombre?: string; alias?: string; numeroCuenta?: string; clabe?: string;
  moneda?: string; tipo?: string; fechaInicio?: string; activa?: boolean;
  cuentaContableId?: string | null;
  nueva?: { parentId: string; nombre: string; codigoAgrupador?: string | null } | null;
  aunqueLigada?: boolean;
}

export async function altaCuentaBancaria(companyId: string, d: AltaCuenta) {
  const tipo = TIPOS_BANCO.includes(String(d.tipo)) ? String(d.tipo) : 'CHEQUES';
  if (!d.cuentaContableId && !d.nueva) throw new ValidationError('Elige la cuenta contable o crea una nueva.');
  if (d.cuentaContableId) {
    const c = (await query<any>(
      `SELECT a.id, a.tipo, a.naturaleza,
              EXISTS (SELECT 1 FROM accounting_accounts h WHERE h.parent_id = a.id) AS tiene_hijas,
              (SELECT string_agg(bc.alias, ', ') FROM bancos_cuentas bc
                WHERE bc.company_id = a.company_id AND bc.cuenta_contable_id = a.id AND bc.deleted_at IS NULL) AS ligada_a
         FROM accounting_accounts a WHERE a.company_id=$1 AND a.id=$2`, [companyId, d.cuentaContableId])).rows[0];
    if (!c) throw new ValidationError('La cuenta contable no es de esta empresa.');
    if (c.tiene_hijas) throw new ValidationError('Esa cuenta tiene subcuentas (es acumulativa): elige una de detalle o crea una nueva bajo ella.');
    const inc = compatibleConBanco(tipo, c);
    if (inc) throw new ValidationError(inc);
    if (c.ligada_a && !d.aunqueLigada) {
      return { requiereConfirmar: true, advertencia: `Esa cuenta contable ya la usa «${c.ligada_a}». Dos cuentas bancarias en la misma cuenta contable no se pueden conciliar por separado.` };
    }
  } else if (d.nueva) {
    if (!d.nueva.parentId || !String(d.nueva.nombre || '').trim()) throw new ValidationError('La cuenta nueva necesita la cuenta padre y un nombre.');
    const padre = (await query<any>(`SELECT tipo, naturaleza FROM accounting_accounts WHERE company_id=$1 AND id=$2`,
      [companyId, d.nueva.parentId])).rows[0];
    if (!padre) throw new ValidationError('La cuenta padre no existe en esta empresa.');
    const inc = compatibleConBanco(tipo, padre);
    if (inc) throw new ValidationError(inc);
  }
  // Primero la cuenta bancaria (valida banco, alias y CLABE); luego la contable.
  const cta = await bancos.crearCuenta(companyId, {
    bancoClave: d.bancoClave, bancoNombre: d.bancoNombre, alias: d.alias, numeroCuenta: d.numeroCuenta,
    clabe: d.clabe, moneda: d.moneda, tipo, saldoInicialFecha: d.fechaInicio || undefined,
    cuentaContableId: d.cuentaContableId || null,
  } as any);
  let cuentaContable: any = null;
  if (d.nueva) {
    try {
      cuentaContable = await catalogo.crearCuenta(companyId, {
        parentId: d.nueva.parentId, nombre: String(d.nueva.nombre).trim(), codigoAgrupador: d.nueva.codigoAgrupador || null,
      } as any);
    } catch (e: any) {
      await bancos.borrarCuenta(companyId, cta.id).catch(() => undefined);
      throw new ValidationError(`No se pudo crear la cuenta contable: ${e.message}`);
    }
    await query(`UPDATE bancos_cuentas SET cuenta_contable_id=$3, updated_at=NOW() WHERE id=$1 AND company_id=$2`,
      [cta.id, companyId, cuentaContable.id]);
  }
  if (d.activa === false) await query(`UPDATE bancos_cuentas SET activa=false WHERE id=$1 AND company_id=$2`, [cta.id, companyId]);
  return { ok: true, cuenta: { id: cta.id, alias: cta.alias }, cuentaContable: cuentaContable && { id: cuentaContable.id, codigo: cuentaContable.codigo } };
}

/* ═══════════════════════ BBVA: EL LADO DUDOSO ═════════════════════════════ */

/**
 * Recalcula el saldo corrido de un estado. PURA: movimientos en su orden, saldo
 * inicial y final declarado → saldos y si cuadra (½ centavo).
 */
export function recalcularSaldos(saldoInicial: number, movs: Array<{ id: string; retiro: number; deposito: number }>, saldoFinal: number | null) {
  let s = cent(saldoInicial), ret = 0, dep = 0;
  const saldos = movs.map((m) => {
    s += cent(m.deposito) - cent(m.retiro); ret += cent(m.retiro); dep += cent(m.deposito);
    return { id: m.id, saldo: s / 100 };
  });
  const final = s / 100;
  return {
    saldos, saldoCalculado: final, totalRetiros: ret / 100, totalDepositos: dep / 100,
    cuadra: saldoFinal === null || saldoFinal === undefined ? null : Math.abs(cent(saldoFinal) - s) <= 0,
    diferencia: saldoFinal === null || saldoFinal === undefined ? null : (cent(saldoFinal) - s) / 100,
  };
}

/** Movimientos en duda de un estado (para la lista). */
export async function enDuda(companyId: string, estadoId: string) {
  return (await query<any>(
    `SELECT id, TO_CHAR(fecha,'YYYY-MM-DD') AS fecha, concepto, retiro::float AS retiro, deposito::float AS deposito, advertencia
       FROM bancos_movimientos WHERE company_id=$1 AND estado_id=$2 AND duda ORDER BY orden`, [companyId, estadoId])).rows;
}

/**
 * Confirmar (`voltear=false`) o voltear el lado de un movimiento en duda. Voltear
 * cambia retiro↔depósito, recalcula el saldo corrido y los totales del estado, y
 * devuelve si ahora cuadra. No se permite si ya está contabilizado o conciliado:
 * su póliza se hizo con el lado viejo.
 */
export async function resolverDuda(companyId: string, movId: string, voltear: boolean, userId?: string) {
  const m = (await query<any>(
    `SELECT id, estado_id, cuenta_id, retiro::float AS retiro, deposito::float AS deposito, poliza_id, duda,
            TO_CHAR(fecha,'YYYY-MM-DD') AS fecha
       FROM bancos_movimientos WHERE id=$1 AND company_id=$2`, [movId, companyId])).rows[0];
  if (!m) throw new NotFoundError('No se encontró el movimiento.');
  if (voltear && m.poliza_id) throw new ConflictError('Ya está contabilizado o conciliado: deshazlo antes de voltear el lado.');
  if (voltear) {
    await query(`UPDATE bancos_movimientos SET retiro=$3, deposito=$4, duda_volteado = NOT duda_volteado WHERE id=$1 AND company_id=$2`,
      [movId, companyId, m.deposito, m.retiro]);
  }
  await query(`UPDATE bancos_movimientos SET duda=false, duda_resuelta_por=$3, duda_resuelta_at=NOW() WHERE id=$1 AND company_id=$2`,
    [movId, companyId, userId || null]);
  // Recalcular el estado entero.
  const est = (await query<any>(`SELECT saldo_inicial::float AS si, saldo_final::float AS sf FROM bancos_estados_cuenta WHERE id=$1 AND company_id=$2`,
    [m.estado_id, companyId])).rows[0];
  const movs = (await query<any>(`SELECT id, retiro::float AS retiro, deposito::float AS deposito FROM bancos_movimientos
      WHERE company_id=$1 AND estado_id=$2 ORDER BY orden, fecha`, [companyId, m.estado_id])).rows;
  const rc = recalcularSaldos(Number(est?.si) || 0, movs, est?.sf ?? null);
  if (voltear) {
    for (const s of rc.saldos) {
      await query(`UPDATE bancos_movimientos SET saldo_calculado=$2 WHERE id=$1`, [s.id, s.saldo]);
    }
    await query(`UPDATE bancos_estados_cuenta SET total_retiros=$3, total_depositos=$4, cuadra=COALESCE($5, cuadra) WHERE id=$1 AND company_id=$2`,
      [m.estado_id, companyId, rc.totalRetiros, rc.totalDepositos, rc.cuadra]);
  }
  await registrarHistorial({
    companyId, cuentaId: m.cuenta_id, movimientoId: movId, accion: voltear ? 'VOLTEAR_LADO' : 'CONFIRMAR_LADO',
    criterios: { antes: { retiro: m.retiro, deposito: m.deposito }, cuadra: rc.cuadra, diferencia: rc.diferencia },
    bancoFecha: m.fecha, bancoImporte: m.retiro || m.deposito, usuarioId: userId,
  });
  const quedan = (await query<any>(`SELECT count(*)::int n FROM bancos_movimientos WHERE company_id=$1 AND estado_id=$2 AND duda`,
    [companyId, m.estado_id])).rows[0].n;
  return { ok: true, volteado: voltear, cuadra: rc.cuadra, diferencia: rc.diferencia, quedanEnDuda: quedan };
}
