/**
 * Póliza de pasivo de nómina — coloca cada concepto del recibo TIMBRADO en su
 * cuenta (PLAN_CONTABILIDAD §2.4 F). No calcula importes: los da el recibo.
 *
 *   Percepciones            → CARGO a gasto 601.xx (por su clave del Anexo 20)
 *   Subsidio al empleo       → CARGO a 110.01 (activo: saldo a favor vs ISR). Sólo en
 *                              recibos viejos o importados: hoy baja el ISR y no se paga
 *   Deducciones (ISR, IMSS…) → ABONO a pasivo 216.xx / 205 (retención al trabajador)
 *   Neto por pagar           → ABONO a 210.01 (provisión de sueldos por pagar)
 *   Impuesto sobre nómina    → CARGO a gasto 601.29 y ABONO a pasivo 212.01, por
 *                              el mismo importe: lo paga la empresa, no sale del recibo
 *
 * SIEMPRE cuadra: por construcción del CFDI, neto = percepciones + otros pagos −
 * deducciones, así que Σcargo (perc + subsidio) = Σabono (deducciones + neto). El
 * impuesto sobre nómina suma lo mismo a los dos lados.
 *
 * Pensada para el FINIQUITO (un recibo timbrado de un periodo especial), pero
 * sirve para cualquier recibo timbrado. Idempotente por el UUID del CFDI: un
 * recibo = una póliza.
 */
import { query } from '../../config/database';
import { crearPoliza, LineaPoliza } from '../accounting/polizas.service';
import { conceptosConCuenta } from './conceptos-cuenta.service';
import { CONCEPTOS_NOMINA, claveDeConcepto, CONCEPTO_RESPALDO } from './nomina-conceptos.data';
import { percepcionesDeHoy } from './claves-sat';
import * as isnSvc from './isn.service';
import { ResultadoIsn, conceptoDePoliza } from './isn';
import { TIMBRADO_MX } from './timbrado-mx';
import { ValidationError, NotFoundError } from '../../middleware/errorHandler';

const round2 = (n: any) => Math.round((Number(n) || 0) * 100) / 100;

export interface ReciboPoliza {
  id: string; uuid: string | null; estatus: string | null;
  num_empleado: string; nombre: string; rfc: string; dias: number;
  total_percepciones: number; total_deducciones: number; total_otros_pagos: number;
  total_gravado: number; total_exento: number; isr: number; imss: number; neto: number;
  percepciones: Array<{ clave: string; concepto: string; gravado: number; exento: number }>;
  deducciones: Array<{ clave: string; concepto: string; importe: number }>;
  periodo_id: string; periodo_numero: number; periodo_concepto: string;
  fecha_inicio: string; fecha_fin: string; finiquito_tipo: string | null;
  /** Estado donde se prestó el servicio y día en que se pagó: deciden el impuesto sobre nómina. */
  entidad: string | null; fecha_pago: string; es_asimilados: boolean;
  /** Quién hizo el recibo: 'NEXO' o el sistema del que se importó. */
  origen: string;
}

type Partida = LineaPoliza & { codigo?: string; nombre?: string };
type AvisarFaltante = (grupo: string, clave: string, concepto: string, importe: number) => void;

/* El estado que quedó en el recibo al cerrar; si es de antes de que se guardara, el
 * del expediente. */
const ENTIDAD_DEL_RECIBO =
  `COALESCE(NULLIF(TRIM(r.entidad_federativa), ''), NULLIF(TRIM(e.entidad_federativa), ''))`;

async function cargarRecibo(companyId: string, reciboId: string): Promise<ReciboPoliza> {
  const r = await query<any>(
    `SELECT r.id, r.uuid, r.estatus, r.num_empleado, r.nombre, r.rfc, r.dias,
            r.total_percepciones, r.total_deducciones, COALESCE(r.total_otros_pagos,0) AS total_otros_pagos,
            r.total_gravado, r.total_exento, r.isr, r.imss, r.neto,
            r.percepciones, r.deducciones, r.periodo_id, r.origen,
            p.numero AS periodo_numero, p.concepto AS periodo_concepto,
            TO_CHAR(p.fecha_inicio,'YYYY-MM-DD') AS fecha_inicio,
            TO_CHAR(p.fecha_fin,'YYYY-MM-DD') AS fecha_fin, p.finiquito_tipo,
            TO_CHAR(COALESCE(p.fecha_pago, p.fecha_fin),'YYYY-MM-DD') AS fecha_pago, p.es_asimilados,
            ${ENTIDAD_DEL_RECIBO} AS entidad
       FROM nomina_recibos r
       JOIN nomina_periodos p ON p.id = r.periodo_id
       LEFT JOIN nomina_empleados e ON e.id = r.empleado_id
      WHERE r.id = $1 AND r.company_id = $2`,
    [reciboId, companyId]);
  if (r.rows.length === 0) throw new NotFoundError('No encontré ese recibo de nómina');
  const x = r.rows[0];
  return {
    ...x,
    percepciones: Array.isArray(x.percepciones) ? x.percepciones : [],
    deducciones: Array.isArray(x.deducciones) ? x.deducciones : [],
  };
}

/** Los finiquitos/liquidaciones TIMBRADOS (con UUID): lo que se puede contabilizar. */
export async function finiquitosTimbrados(companyId: string) {
  const r = await query<any>(
    `SELECT r.id AS recibo_id, r.uuid, r.nombre, r.num_empleado, r.neto,
            p.numero AS periodo_numero, p.finiquito_tipo,
            TO_CHAR(p.fecha_fin,'YYYY-MM-DD') AS fecha_baja,
            TO_CHAR(${TIMBRADO_MX},'YYYY-MM-DD HH24:MI') AS timbrado_at,
            EXISTS (SELECT 1 FROM journal_entries e
                     WHERE e.company_id = r.company_id AND e.origen_uuid = r.uuid) AS con_poliza
       FROM nomina_recibos r
       JOIN nomina_periodos p ON p.id = r.periodo_id
      WHERE r.company_id = $1 AND p.finiquito_tipo IS NOT NULL AND r.uuid IS NOT NULL
      ORDER BY p.fecha_fin DESC, r.nombre`,
    [companyId]);
  return r.rows;
}

/**
 * La representación del finiquito: el ingreso por concepto con su parte gravada
 * y exenta, el ISR y el neto a cobrar. Es lo que se enseña y va al PDF.
 */
export async function representacionFiniquito(companyId: string, reciboId: string) {
  const r = await cargarRecibo(companyId, reciboId);
  const percepciones = r.percepciones.map((p) => ({
    clave: p.clave, concepto: p.concepto,
    gravado: round2(p.gravado), exento: round2(p.exento),
    importe: round2((Number(p.gravado) || 0) + (Number(p.exento) || 0)),
  }));
  return {
    empleado: { num_empleado: r.num_empleado, nombre: r.nombre, rfc: r.rfc },
    periodo: {
      numero: r.periodo_numero, concepto: r.periodo_concepto,
      fecha_inicio: r.fecha_inicio, fecha_fin: r.fecha_fin,
      tipo: r.finiquito_tipo, dias: r.dias, uuid: r.uuid,
    },
    percepciones,
    deducciones: r.deducciones.map((d) => ({ clave: d.clave, concepto: d.concepto, importe: round2(d.importe) })),
    subsidio: round2(r.total_otros_pagos),
    totales: {
      percepciones: round2(r.total_percepciones),
      gravado: round2(r.total_gravado),
      exento: round2(r.total_exento),
      isr: round2(r.isr),
      deducciones: round2(r.total_deducciones),
      neto: round2(r.neto),
    },
  };
}

/**
 * Cómo se lee en la póliza un renglón que junta varios recibos.
 *
 * Con un solo nombre, ése. Con varios —el crédito y el seguro del INFONAVIT, dos
 * uniformes distintos, los bonos y los «otros»— el de la lista: poner el del primero que
 * apareció decía «Botas» para todo lo que se vendió en la quincena.
 */
function rotuloJunto(grupo: string, clave: string, nombres: Set<string>): string {
  const [primero] = nombres;
  if (nombres.size === 1) return primero;
  return CONCEPTOS_NOMINA.find((c) => c.grupo === grupo && c.clave === clave)?.nombre || primero;
}

/** Las cuentas que la empresa asignó a cada concepto, y la lista de lo que haga falta. */
async function cuentasDeConcepto(companyId: string) {
  const cfg = await conceptosConCuenta(companyId);
  const buscar = (grupo: string, clave: string) => cfg.find((c) => c.grupo === grupo && c.clave === clave);
  const de = (grupo: string, clave: string) => buscar(grupo, claveDeConcepto(grupo, clave))
    || buscar(grupo, (CONCEPTO_RESPALDO as Record<string, string>)[grupo]);
  const faltantes: Array<{ grupo: string; clave: string; concepto: string; importe: number; sugerida: string | null }> = [];
  return {
    faltantes,
    cuentaDe: (grupo: string, clave: string): string | null => de(grupo, clave)?.cuenta || null,
    pushFaltante: (grupo: string, clave: string, concepto: string, importe: number) => {
      const c = de(grupo, clave);
      faltantes.push({
        grupo, clave: c?.clave || clave, concepto, importe: round2(importe), sugerida: c?.sugerida || null,
      });
    },
  };
}

/**
 * Arma las partidas de la póliza (sin escribir): resuelve cada concepto a su
 * cuenta por el mapeo de la empresa. Lo que no tenga cuenta se reporta como
 * faltante en vez de armar una póliza incompleta.
 */
export async function armarPoliza(companyId: string, reciboId: string) {
  const r = await cargarRecibo(companyId, reciboId);
  const percepciones = percepcionesDeHoy(r.percepciones, r.origen);
  const { cuentaDe, pushFaltante, faltantes } = await cuentasDeConcepto(companyId);
  const lineas: Partida[] = [];

  // Resuelve un código de cuenta a su id y nombre (debe existir y admitir movimientos).
  const resolver = async (codigo: string): Promise<{ id: string; nombre: string } | null> => {
    const q = await query<any>(
      `SELECT id, nombre FROM accounting_accounts
        WHERE company_id=$1 AND codigo=$2 AND activa=true AND permite_movimientos=true LIMIT 1`,
      [companyId, codigo]);
    return q.rows[0] ? { id: q.rows[0].id, nombre: q.rows[0].nombre } : null;
  };

  // ── Percepciones → cargo 601.xx ──
  for (const p of percepciones) {
    const importe = round2((Number(p.gravado) || 0) + (Number(p.exento) || 0));
    if (importe <= 0) continue;
    const cod = cuentaDe('PERCEPCION', p.clave);
    if (!cod) { pushFaltante('PERCEPCION', p.clave, p.concepto, importe); continue; }
    const cta = await resolver(cod);
    if (!cta) { pushFaltante('PERCEPCION', p.clave, `${p.concepto} (cuenta ${cod} inexistente)`, importe); continue; }
    lineas.push({ account_id: cta.id, codigo: cod, nombre: cta.nombre, cargo: importe, concepto: p.concepto, uuid_cfdi: r.uuid });
  }

  // ── Subsidio al empleo entregado → cargo 110.01 (activo) ──
  const subsidio = round2(r.total_otros_pagos);
  if (subsidio > 0) {
    const cod = cuentaDe('PERCEPCION', 'SUBSIDIO');
    const cta = cod ? await resolver(cod) : null;
    if (!cta) pushFaltante('PERCEPCION', 'SUBSIDIO', 'Subsidio al empleo por aplicar', subsidio);
    else lineas.push({ account_id: cta.id, codigo: cod!, nombre: cta.nombre, cargo: subsidio, concepto: 'Subsidio al empleo por aplicar', uuid_cfdi: r.uuid });
  }

  // ── Deducciones → abono 216.xx / 205 ──
  for (const d of r.deducciones) {
    const importe = round2(d.importe);
    if (importe <= 0) continue;
    const clave = claveDeConcepto('DEDUCCION', d.clave, d.concepto);
    const cod = cuentaDe('DEDUCCION', clave);
    if (!cod) { pushFaltante('DEDUCCION', clave, d.concepto, importe); continue; }
    const cta = await resolver(cod);
    if (!cta) { pushFaltante('DEDUCCION', clave, `${d.concepto} (cuenta ${cod} inexistente)`, importe); continue; }
    lineas.push({ account_id: cta.id, codigo: cod, nombre: cta.nombre, abono: importe, concepto: d.concepto, uuid_cfdi: r.uuid });
  }

  // ── Neto por pagar → abono 210.01 ──
  const neto = round2(r.neto);
  if (neto > 0) {
    const cod = cuentaDe('NETO', 'NETO');
    const cta = cod ? await resolver(cod) : null;
    if (!cta) pushFaltante('NETO', 'NETO', 'Neto por pagar (provisión de sueldos)', neto);
    else lineas.push({ account_id: cta.id, codigo: cod!, nombre: cta.nombre, abono: neto, concepto: 'Neto por pagar', uuid_cfdi: r.uuid });
  }

  // ── Impuesto sobre nómina → cargo 601.29 / abono 212.01 ──
  const isn = await isnSvc.deRecibos(companyId, r.fecha_pago, [{
    estado: r.entidad, percepciones, deducciones: r.deducciones, asimilado: !!r.es_asimilados,
  }]);
  lineas.push(...await partidasIsn(companyId, isn, cuentaDe, pushFaltante));

  const sumaCargo = round2(lineas.reduce((a, l) => a + (l.cargo || 0), 0));
  const sumaAbono = round2(lineas.reduce((a, l) => a + (l.abono || 0), 0));

  const yaGenerada = r.uuid ? await existePoliza(companyId, r.uuid) : false;
  return {
    recibo: { id: r.id, uuid: r.uuid, nombre: r.nombre, periodo_numero: r.periodo_numero, fecha: r.fecha_fin, finiquito_tipo: r.finiquito_tipo },
    lineas, faltantes,
    sumaCargo, sumaAbono,
    cuadra: faltantes.length === 0 && Math.abs(sumaCargo - sumaAbono) <= 0.02,
    yaGenerada,
    isn,
    avisos: yaGenerada
      ? await avisosDePolizaHecha(companyId, r.uuid!, isn, cuentaDe('PROVISION', 'ISN_P'))
      : isn.avisos,
  };
}

/* ═════════════════════ IMPUESTO SOBRE NÓMINA ═════════════════════ */

/**
 * Las partidas del impuesto: por cada estado, el gasto al cargo y su pasivo al
 * abono, por el mismo importe. No llevan el UUID del CFDI porque no salen de él.
 *
 * Sin cuenta asignada se reporta como faltante, igual que cualquier concepto: la
 * empresa capturó su tasa para que el pasivo quede registrado, y una póliza que
 * lo omitiera en silencio diría que no debe nada.
 */
async function partidasIsn(
  companyId: string, isn: ResultadoIsn,
  cuentaDe: (grupo: string, clave: string) => string | null, pushFaltante: AvisarFaltante,
): Promise<Partida[]> {
  if (isn.impuesto <= 0) return [];
  const partidas: Partida[] = [];
  for (const [clave, que, lado] of [['ISN_G', 'gasto', 'cargo'], ['ISN_P', 'pasivo', 'abono']] as const) {
    const cod = cuentaDe('PROVISION', clave);
    const cta = cod ? await resolverCuenta(companyId, cod) : null;
    if (!cod || !cta) {
      pushFaltante('PROVISION', clave,
        `Impuesto sobre nómina — ${que}${cod ? ` (cuenta ${cod} inexistente)` : ''}`, isn.impuesto);
      continue;
    }
    for (const r of isn.renglones) {
      if (r.impuesto <= 0) continue;
      partidas.push({
        account_id: cta.id, codigo: cod, nombre: cta.nombre, [lado]: r.impuesto, concepto: conceptoDePoliza(r),
      });
    }
  }
  return partidas;
}

/**
 * Qué decir de una póliza que YA existe.
 *
 * Las que se generaron antes de capturar la tasa no traen el impuesto, y las que
 * se generaron con otra tasa traen otro importe. En los dos casos la pantalla
 * enseñaría una cuenta que no es la de la póliza, así que se compara contra lo
 * que de verdad quedó asentado.
 */
async function avisosDePolizaHecha(
  companyId: string, origenUuid: string, isn: ResultadoIsn, cuentaPasivo: string | null,
): Promise<string[]> {
  const q = await query<any>(
    `SELECT COALESCE(SUM(l.abono), 0) AS abonado
       FROM journal_entries e
       JOIN journal_lines l ON l.entry_id = e.id
       LEFT JOIN accounting_accounts a ON a.id = l.account_id
      WHERE e.company_id = $1 AND e.origen_uuid = $2
        AND (l.concepto LIKE $3 OR a.codigo = $4)`,
    [companyId, origenUuid, 'Impuesto sobre nómina%', cuentaPasivo]);
  const abonado = round2(q.rows[0]?.abonado);
  if (Math.abs(abonado - isn.impuesto) < 0.01) return [];
  const m = (n: number) => `$${n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const como = 'bórrala en Contabilidad → Pólizas → Libro diario y vuelve a generarla';
  return [abonado === 0
    ? `Esta póliza se generó sin el impuesto sobre nómina (${m(isn.impuesto)}). Para incluirlo, ${como}.`
    : `Esta póliza trae ${m(abonado)} de impuesto sobre nómina y con las tasas capturadas hoy serían ${m(isn.impuesto)}. Si hay que corregirla, ${como}.`];
}

async function existePoliza(companyId: string, uuid: string): Promise<boolean> {
  const q = await query(
    `SELECT 1 FROM journal_entries WHERE company_id=$1 AND origen_uuid=$2 LIMIT 1`,
    [companyId, uuid]);
  return (q.rowCount || 0) > 0;
}

/* ═══════════════════════════════════════════════════════════════════════════
   PÓLIZA DE NÓMINA ORDINARIA (por PERIODO, no por recibo)
   Agrega TODOS los recibos de un periodo (semanal/quincenal/mensual) en UNA sola
   póliza de pasivo: percepciones→601, subsidio→110, deducciones→216/205, neto→210.
   Es la práctica normal: una póliza por corrida de nómina, no una por trabajador.
   Idempotente por el propio periodo (origen_uuid = NOMINA-PERIODO:<id>).
   ═══════════════════════════════════════════════════════════════════════════ */

const PREFIJO_PERIODO = 'NOMINA-PERIODO:';
const ETIQUETA_TIPO: Record<string, string> = { SEMANAL: 'Semana', QUINCENAL: 'Quincena', MENSUAL: 'Mes' };

/** Los periodos ORDINARIOS (no finiquitos) con su conteo de recibos y si ya tienen póliza. */
export async function periodosOrdinarios(companyId: string) {
  const r = await query<any>(
    `SELECT p.id, p.anio, p.tipo, p.numero, p.concepto, p.estatus,
            TO_CHAR(p.fecha_inicio,'YYYY-MM-DD') AS fecha_inicio,
            TO_CHAR(p.fecha_fin,'YYYY-MM-DD')    AS fecha_fin,
            TO_CHAR(p.fecha_pago,'YYYY-MM-DD')   AS fecha_pago,
            (SELECT count(*)::int FROM nomina_recibos r WHERE r.periodo_id = p.id) AS recibos,
            (SELECT count(*)::int FROM nomina_recibos r WHERE r.periodo_id = p.id AND r.uuid IS NOT NULL) AS timbrados,
            EXISTS (SELECT 1 FROM journal_entries e
                     WHERE e.company_id = p.company_id AND e.origen_uuid = $2 || p.id::text) AS con_poliza
       FROM nomina_periodos p
      WHERE p.company_id = $1 AND p.finiquito_tipo IS NULL
      ORDER BY p.anio DESC, p.fecha_fin DESC`,
    [companyId, PREFIJO_PERIODO]);
  return r.rows;
}

/** Resuelve un código de cuenta a {id, nombre} si existe y admite movimientos. */
async function resolverCuenta(companyId: string, codigo: string): Promise<{ id: string; nombre: string } | null> {
  const q = await query<any>(
    `SELECT id, nombre FROM accounting_accounts
      WHERE company_id=$1 AND codigo=$2 AND activa=true AND permite_movimientos=true LIMIT 1`,
    [companyId, codigo]);
  return q.rows[0] ? { id: q.rows[0].id, nombre: q.rows[0].nombre } : null;
}

/** Arma (sin escribir) la póliza AGREGADA del periodo: suma los recibos por concepto. */
export async function armarPolizaPeriodo(companyId: string, periodoId: string) {
  const per = await query<any>(
    `SELECT id, anio, tipo, numero, concepto, finiquito_tipo, estatus,
            TO_CHAR(fecha_fin,'YYYY-MM-DD')  AS fecha_fin,
            TO_CHAR(fecha_pago,'YYYY-MM-DD') AS fecha_pago, es_asimilados
       FROM nomina_periodos WHERE id=$1 AND company_id=$2`,
    [periodoId, companyId]);
  if (!per.rows.length) throw new NotFoundError('No encontré ese periodo de nómina');
  const p = per.rows[0];
  if (p.finiquito_tipo) throw new ValidationError('Ese periodo es un finiquito/liquidación: usa la póliza por recibo.');

  const rec = await query<any>(
    `SELECT COALESCE(r.total_otros_pagos,0) AS total_otros_pagos, r.neto, r.percepciones, r.deducciones, r.uuid, r.origen,
            ${ENTIDAD_DEL_RECIBO} AS entidad
       FROM nomina_recibos r
       LEFT JOIN nomina_empleados e ON e.id = r.empleado_id
      WHERE r.periodo_id=$1 AND r.company_id=$2`,
    [periodoId, companyId]);
  if (rec.rows.length === 0) throw new ValidationError('El periodo no tiene recibos calculados todavía.');

  // Agregado por concepto de la lista (percepciones y deducciones), más subsidio y neto.
  type Junto = Map<string, { nombres: Set<string>; importe: number }>;
  const perc: Junto = new Map();
  const ded: Junto = new Map();
  const juntar = (m: Junto, clave: string, concepto: string, importe: number) => {
    if (importe <= 0) return;
    const e = m.get(clave) || { nombres: new Set<string>(), importe: 0 };
    e.nombres.add(concepto); e.importe += importe; m.set(clave, e);
  };
  let subsidio = 0, neto = 0, timbrados = 0;
  for (const row of rec.rows) {
    if (row.uuid) timbrados++;
    row.percepciones = percepcionesDeHoy(row.percepciones, row.origen);
    for (const x of row.percepciones) {
      juntar(perc, x.clave, x.concepto, (Number(x.gravado) || 0) + (Number(x.exento) || 0));
    }
    for (const x of (Array.isArray(row.deducciones) ? row.deducciones : [])) {
      juntar(ded, claveDeConcepto('DEDUCCION', x.clave, x.concepto), x.concepto, Number(x.importe) || 0);
    }
    subsidio += Number(row.total_otros_pagos) || 0;
    neto += Number(row.neto) || 0;
  }

  const { cuentaDe, pushFaltante, faltantes } = await cuentasDeConcepto(companyId);
  const lineas: Partida[] = [];

  // Percepciones → cargo 601.xx
  for (const [clave, v] of perc) {
    const importe = round2(v.importe); if (importe <= 0) continue;
    const concepto = rotuloJunto('PERCEPCION', clave, v.nombres);
    const cod = cuentaDe('PERCEPCION', clave);
    if (!cod) { pushFaltante('PERCEPCION', clave, concepto, importe); continue; }
    const cta = await resolverCuenta(companyId, cod);
    if (!cta) { pushFaltante('PERCEPCION', clave, `${concepto} (cuenta ${cod} inexistente)`, importe); continue; }
    lineas.push({ account_id: cta.id, codigo: cod, nombre: cta.nombre, cargo: importe, concepto });
  }
  // Subsidio al empleo → cargo 110.01
  const subs = round2(subsidio);
  if (subs > 0) {
    const cod = cuentaDe('PERCEPCION', 'SUBSIDIO');
    const cta = cod ? await resolverCuenta(companyId, cod) : null;
    if (!cta) pushFaltante('PERCEPCION', 'SUBSIDIO', 'Subsidio al empleo por aplicar', subs);
    else lineas.push({ account_id: cta.id, codigo: cod!, nombre: cta.nombre, cargo: subs, concepto: 'Subsidio al empleo por aplicar' });
  }
  // Deducciones → abono 216.xx / 205
  for (const [clave, v] of ded) {
    const importe = round2(v.importe); if (importe <= 0) continue;
    const concepto = rotuloJunto('DEDUCCION', clave, v.nombres);
    const cod = cuentaDe('DEDUCCION', clave);
    if (!cod) { pushFaltante('DEDUCCION', clave, concepto, importe); continue; }
    const cta = await resolverCuenta(companyId, cod);
    if (!cta) { pushFaltante('DEDUCCION', clave, `${concepto} (cuenta ${cod} inexistente)`, importe); continue; }
    lineas.push({ account_id: cta.id, codigo: cod, nombre: cta.nombre, abono: importe, concepto });
  }
  // Neto → abono 210.01
  const netoR = round2(neto);
  if (netoR > 0) {
    const cod = cuentaDe('NETO', 'NETO');
    const cta = cod ? await resolverCuenta(companyId, cod) : null;
    if (!cta) pushFaltante('NETO', 'NETO', 'Neto por pagar (provisión de sueldos)', netoR);
    else lineas.push({ account_id: cta.id, codigo: cod!, nombre: cta.nombre, abono: netoR, concepto: 'Neto por pagar' });
  }
  // Impuesto sobre nómina → cargo 601.29 / abono 212.01, por estado
  const isn = await isnSvc.deRecibos(companyId, p.fecha_pago || p.fecha_fin, rec.rows.map((row) => ({
    estado: row.entidad || null,
    percepciones: row.percepciones,
    deducciones: Array.isArray(row.deducciones) ? row.deducciones : [],
    asimilado: !!p.es_asimilados,
  })));
  lineas.push(...await partidasIsn(companyId, isn, cuentaDe, pushFaltante));

  const sumaCargo = round2(lineas.reduce((a, l) => a + (l.cargo || 0), 0));
  const sumaAbono = round2(lineas.reduce((a, l) => a + (l.abono || 0), 0));
  const etiqueta = `Nómina ${ETIQUETA_TIPO[p.tipo] || p.tipo} ${p.numero}/${p.anio}`;
  const yaGenerada = await existePoliza(companyId, PREFIJO_PERIODO + periodoId);
  return {
    periodo: { id: p.id, anio: p.anio, tipo: p.tipo, numero: p.numero, etiqueta,
               fecha: p.fecha_pago || p.fecha_fin, estatus: p.estatus, recibos: rec.rows.length, timbrados },
    lineas, faltantes, sumaCargo, sumaAbono,
    cuadra: faltantes.length === 0 && Math.abs(sumaCargo - sumaAbono) <= 0.02,
    yaGenerada,
    isn,
    avisos: yaGenerada
      ? await avisosDePolizaHecha(companyId, PREFIJO_PERIODO + periodoId, isn, cuentaDe('PROVISION', 'ISN_P'))
      : isn.avisos,
  };
}

/** Crea la póliza AGREGADA del periodo. Idempotente por NOMINA-PERIODO:<id>. */
export async function generarPolizaPeriodo(companyId: string, periodoId: string, userId?: string) {
  const armado = await armarPolizaPeriodo(companyId, periodoId);
  if (armado.yaGenerada) return { creada: false, motivo: 'Ya existía la póliza de este periodo.', avisos: armado.avisos };
  if (armado.faltantes.length > 0) {
    throw new ValidationError(
      `Faltan ${armado.faltantes.length} concepto(s) por asignar cuenta: ` +
      armado.faltantes.map((f) => f.concepto).join(', ').slice(0, 200));
  }
  if (!armado.cuadra) throw new ValidationError(`La póliza no cuadra: cargo ${armado.sumaCargo} vs abono ${armado.sumaAbono}.`);

  const poliza = await crearPoliza(companyId, {
    tipo: 'DIARIO', fecha: armado.periodo.fecha,
    concepto: `${armado.periodo.etiqueta} — provisión de nómina (${armado.periodo.recibos} recibo(s))`.slice(0, 200),
    origen: 'NOMINA', origen_uuid: PREFIJO_PERIODO + periodoId, regla: 'nomina_ordinaria_v1',
    lineas: armado.lineas,
  }, userId);
  return { creada: true, poliza, avisos: armado.avisos };
}

/** Crea la póliza de pasivo del recibo. Idempotente por el UUID del CFDI. */
export async function generarPoliza(companyId: string, reciboId: string, userId?: string) {
  const armado = await armarPoliza(companyId, reciboId);
  if (!armado.recibo.uuid) throw new ValidationError('El recibo no está timbrado: sin UUID no hay póliza.');
  if (armado.yaGenerada) return { creada: false, motivo: 'Ya existía la póliza de este recibo.', avisos: armado.avisos };
  if (armado.faltantes.length > 0) {
    throw new ValidationError(
      `Faltan ${armado.faltantes.length} concepto(s) por asignar cuenta: ` +
      armado.faltantes.map((f) => `${f.concepto}`).join(', ').slice(0, 200));
  }
  if (!armado.cuadra) throw new ValidationError(`La póliza no cuadra: cargo ${armado.sumaCargo} vs abono ${armado.sumaAbono}.`);

  const etiqueta = armado.recibo.finiquito_tipo === 'LIQUIDACION' ? 'Liquidación' : 'Finiquito';
  const poliza = await crearPoliza(companyId, {
    tipo: 'DIARIO', fecha: armado.recibo.fecha,
    concepto: `${etiqueta} de ${armado.recibo.nombre} — periodo ${armado.recibo.periodo_numero}`.slice(0, 200),
    origen: 'NOMINA', origen_uuid: armado.recibo.uuid, regla: 'nomina_pasivo_v1',
    lineas: armado.lineas,
  }, userId);
  return { creada: true, poliza, avisos: armado.avisos };
}
