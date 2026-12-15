/**
 * Pólizas — genera y consulta los asientos (PLAN_CONTABILIDAD §2).
 *
 * PASO 1: la regla de VENTAS. De cada factura emitida (con su cuenta de ingreso
 * ya asignada) arma la póliza de tres renglones del Anexo 24:
 *
 *     105.01 Clientes            cargo  total
 *         4xx Ventas (asignada)      abono  total − IVA
 *         208/209 IVA trasladado     abono  IVA         (208 si PUE, 209 si PPD)
 *
 * El 208 vs 209 es la distinción de flujo del IVA mexicano: se causa al cobrar,
 * no al facturar. Lo decide `metodo_pago`. Los importes salen del XML.
 *
 * Lo que aún NO hace (siguiente paso): compras/recibidos —les falta el desglose
 * de IVA, que el metadato no trae—, cobros (complemento → traslado 209→208),
 * notas de crédito, nómina y depreciación. Lo que no puede cuadrar, se OMITE con
 * su motivo, no se inventa.
 */
import { query, transaction } from '../../config/database';
import { resolverOCrearSubcuentaTercero } from './catalogo-terceros.service';
import { conceptosDeXml, complementoDeXml, docsRelacionadosDeXml, mapaProductoCuenta } from './ventas-cuentas.service';
import { mapaProductoCuentaCompra } from './compras-cuentas.service';
import { cfdiSinPoliza, cfdiYaContabilizado, polizaDeCfdi } from './cfdi-contabilizado';
import * as antidup from './antiduplicados.service';
import { ConflictError } from '../../middleware/errorHandler';
import { cargarContexto as cargarContextoCodificacion, cuentaEfectiva } from './codificacion-rfc.service';

export interface LineaPoliza {
  account_id: string; cargo?: number; abono?: number; concepto?: string;
  uuid_cfdi?: string | null; party_rfc?: string | null;
}
export interface NuevaPoliza {
  tipo?: 'INGRESO' | 'EGRESO' | 'DIARIO';
  fecha: string; concepto?: string;
  origen?: string; origen_uuid?: string | null; regla?: string | null;
  lineas: LineaPoliza[];
  /** CFDI que se LIGAN a la póliza (journal_entry_cfdi) en la MISMA transacción que la
   *  crea. Para la póliza que agrega VARIOS comprobantes (p. ej. la nómina de una
   *  corrida): los deja «contabilizados» por la vía 3 de cfdiYaContabilizado, y si la
   *  póliza se borra, las ligas se van con ella (ON DELETE CASCADE). */
  cfdis?: Array<{ uuid: string; rfc?: string | null; tipo?: string | null; documento?: string | null }>;
}

const round2 = (n: any) => Math.round((Number(n) || 0) * 100) / 100;
// mes 1-12 = ese mes; mes 0 (o fuera de rango, p. ej. «Todo el año») = AÑO COMPLETO.
// Antes mes=0 armaba «AAAA-00-01» (Postgres: «date/time field value out of range»).
const finDeMes = (anio: number, mes: number) =>
  (mes >= 1 && mes <= 12) ? new Date(anio, mes, 0).toISOString().slice(0, 10) : `${anio}-12-31`;
const iniDeMes = (anio: number, mes: number) =>
  (mes >= 1 && mes <= 12) ? `${anio}-${String(mes).padStart(2, '0')}-01` : `${anio}-01-01`;

/** Totales de impuestos a nivel comprobante, leídos del XML sin parser completo. */
function impuestosDeXml(xml: string): { trasladados: number; retenidos: number } {
  const g = (re: RegExp) => { const m = re.exec(xml); return m ? Number(m[1]) : 0; };
  return {
    trasladados: g(/TotalImpuestosTrasladados="([\d.]+)"/),
    retenidos: g(/TotalImpuestosRetenidos="([\d.]+)"/),
  };
}

/**
 * Las retenciones del comprobante partidas por impuesto: ISR (001) e IVA (002).
 * Se lee SÓLO el nodo de Impuestos a nivel comprobante —el que trae
 * `TotalImpuestosRetenidos`— para no sumar las retenciones por concepto (que
 * duplicarían). Van a cuentas distintas: el ISR y el IVA no se mezclan.
 */
function retencionesDeXml(xml: string): { isr: number; iva: number } {
  const bloque = /<(?:\w+:)?Impuestos\b[^>]*TotalImpuestosRetenidos[^>]*>([\s\S]*?)<\/(?:\w+:)?Impuestos>/.exec(xml);
  if (!bloque) return { isr: 0, iva: 0 };
  let isr = 0, iva = 0;
  for (const r of bloque[1].match(/<(?:\w+:)?Retencion\b[^>]*>/g) || []) {
    const imp = /\bImpuesto\s*=\s*"([^"]*)"/.exec(r)?.[1] || '';
    const val = Number(/\bImporte\s*=\s*"([\d.]+)"/.exec(r)?.[1]) || 0;
    if (imp === '001') isr += val;
    else if (imp === '002') iva += val;
  }
  return { isr: round2(isr), iva: round2(iva) };
}

/** La primera cuenta de movimientos que exista para cualquiera de los agrupadores
 *  dados, en orden. Sirve para las cuentas de retención, cuyo agrupador Anexo 24
 *  (216.xx / 113.xx) puede estar armado distinto en cada catálogo. */
async function cuentaPorAgrupadores(companyId: string, agrupadores: string[]) {
  for (const a of agrupadores) {
    const c = await cuentaPorAgrupador(companyId, a);
    if (c) return c;
  }
  return null;
}

/* Agrupadores Anexo 24 de las cuentas de retención (se toma la primera que exista
 * como cuenta de movimientos en el catálogo de la empresa):
 *   VENTA  — el cliente nos retiene → es un impuesto A FAVOR (activo, cargo).
 *   COMPRA — nosotros retenemos al proveedor → es un pasivo POR ENTERAR (abono). */
const AGR_RET = {
  ventaISR:  ['113.02'],                             // ISR a favor
  ventaIVA:  ['113.01'],                             // IVA a favor
  compraISR: ['216.05', '216.04', '216.03', '216.01', '216'], // ISR retenido por enterar
  compraIVA: ['216.10', '216'],                      // IVA retenido por enterar
};

/**
 * El concepto de un renglón, con CON QUIÉN fue el movimiento.
 *
 * «Banco (pago)» a secas obliga a abrir la póliza para saber a quién se le pagó,
 * y conciliar es exactamente ir renglón por renglón comparando el auxiliar con
 * el estado de cuenta. Con el RFC y el principio del nombre, ese cruce se hace
 * de un vistazo: el RFC es la llave corta y única —es lo que distingue a dos
 * proveedores que se llaman parecido— y el nombre es lo que una persona
 * reconoce sin traducir.
 *
 * El nombre se recorta porque la columna del auxiliar es estrecha: una razón
 * social completa empujaría fuera al RFC, que es la parte que no se puede
 * adivinar.
 */
export function conQuienDeRenglon(papel: string, rfc?: string | null, nombre?: string | null): string {
  const r = String(rfc || '').trim().toUpperCase();
  const n = String(nombre || '').trim().replace(/\s+/g, ' ');
  const corto = n.length > 30 ? n.slice(0, 29).trimEnd() + '…' : n;
  const quien = [r, corto].filter(Boolean).join(' ');
  return quien ? `${papel} · ${quien}` : papel;
}

async function cuentaPorAgrupador(companyId: string, agrupador: string) {
  /* Override CONFIGURABLE: si el usuario asignó a mano una cuenta para este rol
   * (agrupador) en Asignación → Cobros y pagos, se usa ESA aunque el catálogo del
   * cliente no traiga el código del Anexo 24. Así el motor funciona con CUALQUIER
   * catálogo, no sólo con el que usa la numeración del SAT. */
  const ov = await query<any>(
    `SELECT a.id, a.codigo, a.nombre
       FROM accounting_cuentas_fijas f
       JOIN accounting_accounts a ON a.id = f.account_id AND a.company_id = f.company_id
      WHERE f.company_id=$1 AND f.agrupador=$2 AND a.activa=true AND a.permite_movimientos=true
      LIMIT 1`, [companyId, agrupador]);
  if (ov.rows.length) return ov.rows[0];

  const r = await query<any>(
    `SELECT id, codigo, nombre FROM accounting_accounts
      WHERE company_id=$1 AND activa=true AND permite_movimientos=true AND codigo_agrupador=$2
      ORDER BY codigo LIMIT 1`, [companyId, agrupador]);
  return r.rows[0] || null;
}

/* ── Cuentas fijas configurables (Cobros y pagos): rol/agrupador → cuenta ──
 * Resuelven las provisiones de IVA y el banco cuando el catálogo del cliente no
 * usa los códigos del SAT. El motor las respeta vía cuentaPorAgrupador (arriba). */
export async function getCuentasFijas(companyId: string): Promise<Record<string, any>> {
  const r = await query<any>(
    `SELECT f.agrupador, f.account_id, a.codigo, a.nombre
       FROM accounting_cuentas_fijas f
       JOIN accounting_accounts a ON a.id = f.account_id
      WHERE f.company_id=$1`, [companyId]);
  const map: Record<string, any> = {};
  for (const x of r.rows) map[x.agrupador] = { account_id: x.account_id, codigo: x.codigo, nombre: x.nombre };
  return map;
}

export async function setCuentaFija(companyId: string, agrupador: string, accountId: string | null) {
  if (!agrupador) throw new Error('Falta el rol (agrupador) a asignar.');
  if (!accountId) {
    await query(`DELETE FROM accounting_cuentas_fijas WHERE company_id=$1 AND agrupador=$2`, [companyId, agrupador]);
    return { agrupador, account_id: null };
  }
  const c = await query<any>(
    `SELECT id FROM accounting_accounts WHERE id=$1 AND company_id=$2 AND permite_movimientos=true`,
    [accountId, companyId]);
  if (!c.rows.length) throw new Error('La cuenta elegida no existe en esta empresa o no acepta movimientos.');
  await query(
    `INSERT INTO accounting_cuentas_fijas (company_id, agrupador, account_id)
     VALUES ($1,$2,$3)
     ON CONFLICT (company_id, agrupador) DO UPDATE SET account_id=EXCLUDED.account_id, updated_at=NOW()`,
    [companyId, agrupador, accountId]);
  return { agrupador, account_id: accountId };
}
async function cuentaPorCodigo(companyId: string, codigo: string) {
  const r = await query<any>(
    `SELECT id, codigo, nombre, permite_movimientos FROM accounting_accounts
      WHERE company_id=$1 AND codigo=$2 LIMIT 1`, [companyId, codigo]);
  return r.rows[0] || null;
}

/* ═══════════════════════════════════════════════════════════════════════════
   CANDADO ANTI-DUPLICIDAD — un CFDI = UNA póliza, venga de donde venga
   ───────────────────────────────────────────────────────────────────────────
   El motor sólo miraba `journal_entries.origen_uuid`, pero un CFDI puede estar ya
   contabilizado por OTRA vía que no toca esa columna, y entonces se duplicaba:
     · un respaldo de Contalink liga el CFDI en `journal_entry_cfdi` (su origen_uuid
       es 'CTLK:<hash>', NUNCA el UUID del CFDI) — ésta era la fuga del caso de octubre;
     · una póliza manual o importada etiqueta el renglón con `journal_lines.uuid_cfdi`.
   Esta condición (CORRELADA al alias `c` del comprobante) cierra las tres vías: si
   CUALQUIER póliza ya referencia el UUID, el motor lo salta. Se intercala en las
   consultas de generación (ventas, compras, cobros/pagos) con el alias `c`.
   OJO: la vía `uuid_cfdi` EXCLUYE las pólizas de banco (origen='BANCO'): un pago
   conciliado etiqueta el CFDI pero NO asienta el pasivo/ingreso, así que si el pago
   se concilió antes de generar la compra/venta, ésta SÍ debe generarse (lo asienta). */
const CFDI_SIN_POLIZA = cfdiSinPoliza('c');   // misma definición única (cfdi-contabilizado.ts)

/* Público en general: repetir importe el mismo día es normal (muchas facturas
 * iguales), así que la red de "mismo día/importe" NO aplica a estos RFC. */
const RFC_GENERICO = new Set(['XAXX010101000', 'XEXX010101000']);
/**
 * Red de seguridad (día + importe + tercero) para respaldos que NO ligaron el CFDI
 * por ninguna vía: ¿ya hay OTRA póliza del MISMO día con un renglón del MISMO tercero
 * (RFC) que lleva EXACTAMENTE este total (en cargo o abono)? El renglón del tercero
 * carga/abona el total de la factura tanto en el motor (Clientes/Proveedores) como en
 * los respaldos CTLK (que ponen el RFC en todos sus renglones), así que empata ambos.
 * Si empata, el comprobante se OMITE con su motivo —no se pierde: el usuario lo revisa—.
 * No aplica a XAXX/XEXX. Es "comparar el día" además del UUID, como se pidió.
 */
async function existeDuplicadoProbable(
  companyId: string, fecha: string, total: number, rfc?: string | null,
): Promise<boolean> {
  const r = (rfc || '').toUpperCase().trim();
  if (!r || RFC_GENERICO.has(r)) return false;
  const hit = await query<any>(
    `SELECT 1
       FROM journal_entries e
       JOIN journal_lines l ON l.entry_id=e.id
      WHERE e.company_id=$1 AND e.fecha=$2::date
        AND UPPER(l.party_rfc)=$3
        AND $4::numeric IN (l.cargo, l.abono)
      LIMIT 1`,
    [companyId, fecha, r, round2(total)]);
  return (hit.rowCount || 0) > 0;
}

/**
 * Crea una póliza (encabezado + partidas). El cuadre lo valida la base al COMMIT.
 *
 * ESTE ES EL EMBUDO. Todo asiento de NEXO pasa por aquí —el motor desde el XML,
 * la captura manual, los respaldos de CONTPAQi y Contalink, la reconstrucción de
 * ejercicios—, así que la revisión antiduplicados vive aquí y no en cada
 * llamador. Un camino que se olvide de revisar no puede existir si la revisión
 * está en el único lugar por el que todos pasan.
 *
 * Se revisa el NIVEL 1 —mismo evento, mismo comprobante—, que es el único
 * concluyente y el único que bloquea. Los niveles 2 y 3 son de aviso y van en
 * las pantallas de captura e importación: correrlos aquí, por cada renglon de
 * una generación masiva, costaría dos consultas más por póliza para producir
 * avisos que nadie va a leer en un proceso automático.
 *
 * La revisión corre DENTRO de la transacción, así que ve lo que esa misma
 * transacción ya escribió. Y si aun así dos usuarios se cruzan, el índice
 * único de la base lo impide y su error se traduce abajo a algo legible.
 */
export async function crearPoliza(
  companyId: string, p: NuevaPoliza, userId?: string,
  opciones: { revisarDuplicados?: boolean; evento?: antidup.EventoContable; email?: string } = {},
) {
  return transaction(async (client) => {
    /* Por omisión SÍ se revisa. Un llamador puede apagarlo sólo cuando YA
     * revisó él —los generadores masivos filtran antes con `cfdiSinPoliza`—,
     * nunca para «que pase». */
    if (opciones.revisarDuplicados !== false && p.origen_uuid) {
      const r = await antidup.revisar(companyId, {
        evento: opciones.evento || antidup.eventoDeLlave(p.origen_uuid),
        origenUuid: p.origen_uuid,
        uuid: p.cfdis?.[0]?.uuid || null,
        fecha: p.fecha,
        origen: p.origen || null,
      }, client);
      const bloqueo = r.hallazgos.find((h) => h.bloquea);
      if (bloqueo) {
        void antidup.registrar(companyId, {
          evento: opciones.evento || antidup.eventoDeLlave(p.origen_uuid),
          origenUuid: p.origen_uuid, uuid: p.cfdis?.[0]?.uuid || null,
          fecha: p.fecha, origen: p.origen || null,
        }, bloqueo, { userId, email: opciones.email });
        throw new ConflictError(bloqueo.motivo);
      }
    }

    // Folio que REINICIA en 1 cada MES y por TIPO (Ingreso/Egreso/Diario), como el
    // Anexo 24 — para no arrastrar consecutivos gigantes (#7000) año con año.
    const f = await client.query(
      `SELECT COALESCE(MAX(folio),0)+1 AS n FROM journal_entries
        WHERE company_id=$1
          AND EXTRACT(YEAR FROM fecha)=EXTRACT(YEAR FROM $2::date)
          AND EXTRACT(MONTH FROM fecha)=EXTRACT(MONTH FROM $2::date)
          AND tipo=$3`,
      [companyId, p.fecha, p.tipo || 'DIARIO']);
    const folio = Number(f.rows[0].n);
    const e = await client.query(
      `INSERT INTO journal_entries
         (company_id, tipo, folio, fecha, concepto, estado, origen, origen_uuid, regla, created_by)
       VALUES ($1,$2,$3,$4,$5,'ASENTADA',$6,$7,$8,$9)
       RETURNING id, folio`,
      [companyId, p.tipo || 'DIARIO', folio, p.fecha, p.concepto || null,
       p.origen || 'MANUAL', p.origen_uuid || null, p.regla || null, userId || null]);
    const entryId = e.rows[0].id;
    let orden = 1;
    for (const l of p.lineas) {
      await client.query(
        `INSERT INTO journal_lines (entry_id, orden, account_id, cargo, abono, concepto, uuid_cfdi, party_rfc)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [entryId, orden++, l.account_id, round2(l.cargo || 0), round2(l.abono || 0),
         l.concepto || null, l.uuid_cfdi || null, l.party_rfc || null]);
    }
    for (const c of p.cfdis || []) {
      await client.query(
        `INSERT INTO journal_entry_cfdi (entry_id, company_id, uuid, rfc, tipo_comprobante, documento)
         VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (entry_id, uuid) DO NOTHING`,
        [entryId, companyId, String(c.uuid).slice(0, 40),
         c.rfc ? String(c.rfc).slice(0, 13) : null,
         c.tipo ? String(c.tipo).slice(0, 8) : null,
         c.documento ? String(c.documento).slice(0, 60) : null]);
    }
    return { id: entryId, folio: e.rows[0].folio };
  }).catch((err: any) => {
    /* EL ÍNDICE ÚNICO HABLÓ. Pasa cuando dos procesos guardan la misma operación
     * a la vez: la revisión de arriba no vio nada porque el otro todavía no había
     * confirmado. La base sí lo impide —para eso está—, pero su mensaje
     * («duplicate key value violates unique constraint») no le dice nada a quien
     * está capturando. Se traduce, sin tragarse ningún otro error. */
    if (err?.code === '23505' && String(err?.constraint || '').includes('origen_uuid')) {
      throw new ConflictError(
        'Esta operación ya quedó contabilizada hace un momento (alguien más la guardó ' +
        'al mismo tiempo). Búscala en las pólizas del periodo antes de volver a intentarlo.'
      );
    }
    throw err;
  });
}

/**
 * Genera las pólizas de VENTA del mes: UNA por factura emitida (tipo I), PARTIDA
 * POR PRODUCTO. Cada ClaveProdServ va a su 401 (mapaProductoCuenta) por su NETO
 * (importe − descuento); el cargo es la subcuenta del cliente (se crea al vuelo)
 * y el IVA va a 208 (PUE) o 209 (PPD). Si el cliente nos retiene ISR/IVA, esa
 * retención es un impuesto A FAVOR (cargo). Idempotente (UNIQUE por origen_uuid).
 * Lo que no cuadra —producto sin 401, falta la cuenta de retención— se OMITE con
 * su motivo.
 */
export async function generarVentasDelMes(
  companyId: string, anio: number, mes: number, userId?: string, soloUuid?: string
): Promise<{ creadas: number; cobrosPue: number; omitidas: Array<{ folio: string; motivo: string }> }> {
  const mapaProd = await mapaProductoCuenta(companyId);
  // Modo «UNA SOLA CUENTA»: si la empresa asignó la cuenta única de ventas (rol
  // VENTA_CUENTA_UNICA en Asignación → Ventas), TODA la factura va a ESA cuenta de
  // ingreso, sin separar por producto —útil cuando no se quiere mapear cada
  // ClaveProdServ—. Sin ella, se parte por producto como siempre.
  const ctaVentaUnica = await cuentaPorAgrupador(companyId, 'VENTA_CUENTA_UNICA');
  // CANDADO por comprobante. El `NOT EXISTS` ya evita re-contabilizar un UUID que
  // YA tiene póliza. `soloUuid` acota a UNA factura (su folio fiscal): al timbrar
  // se contabiliza SÓLO esa, sin barrer el mes —así el timbrado no re-contabiliza
  // otras facturas ya capturadas y no se duplican pólizas—. Sin `soloUuid`, el
  // botón «Ventas» sí barre el mes como siempre.
  const params: any[] = [companyId];
  const conds: string[] = [
    `c.company_id=$1`, `c.direccion='emitidos'`, `c.tipo_comprobante='I'`,
    `c.xml IS NOT NULL`, `(c.estado_sat IS NULL OR c.estado_sat <> 'Cancelado')`,
    CFDI_SIN_POLIZA,
  ];
  if (soloUuid) {
    params.push(soloUuid.toUpperCase());
    conds.push(`UPPER(c.uuid) = $${params.length}`);
  } else {
    params.push(iniDeMes(anio, mes)); const iIdx = params.length;
    params.push(finDeMes(anio, mes)); const fIdx = params.length;
    conds.push(`c.fecha_emision::date BETWEEN $${iIdx} AND $${fIdx}`);
  }
  const r = await query<any>(
    `SELECT c.uuid, c.serie, c.folio, TO_CHAR(c.fecha_emision, 'YYYY-MM-DD') AS fecha_emision, c.total, c.descuento, c.metodo_pago, c.forma_pago,
            c.nombre_receptor, c.rfc_receptor, c.cuenta_contable, c.xml
       FROM cfdi_recibidos c
      WHERE ${conds.join(' AND ')}
      ORDER BY c.fecha_emision`,
    params);

  let creadas = 0;
  let cobrosPue = 0;
  const omitidas: Array<{ folio: string; motivo: string }> = [];
  // Para el COBRO AUTOMÁTICO de las ventas PUE (cancela el activo/cuenta por cobrar en el
  // acto): el banco de cobros y pagos (102.01) y la Caja (101, para el efectivo). Una vez.
  const cta102Cobro = await cuentaPorAgrupador(companyId, '102.01');
  const ctaCajaCobro = await cuentaPorAgrupadores(companyId, ['101.01', '101.02', '101']);

  for (const c of r.rows) {
    const folioTxt = [c.serie, c.folio].filter(Boolean).join('-') || String(c.uuid).slice(0, 8);
    try {
      const imp = impuestosDeXml(String(c.xml));
      const ret = retencionesDeXml(String(c.xml));

      // Partir el subtotal NETO (importe − descuento) por producto → su 401. El
      // IVA se causa sobre el neto, así que la cuenta de ingreso lleva el neto.
      // En modo «una sola cuenta» todos los conceptos caen en la misma (ctaVentaUnica).
      const porCuenta = new Map<string, number>();
      let faltaProducto: string | null = null;
      for (const cn of conceptosDeXml(String(c.xml))) {
        const cod = ctaVentaUnica ? ctaVentaUnica.codigo : mapaProd.get(cn.clave);
        if (!cod) { faltaProducto = cn.clave; break; }
        porCuenta.set(cod, round2((porCuenta.get(cod) || 0) + cn.importe - cn.descuento));
      }
      if (faltaProducto) { omitidas.push({ folio: folioTxt, motivo: `producto ${faltaProducto} sin cuenta 401 asignada` }); continue; }
      if (porCuenta.size === 0) { omitidas.push({ folio: folioTxt, motivo: 'la factura no trae conceptos' }); continue; }

      // La cuenta del CLIENTE: si el usuario la CAPTURÓ en la pestaña Ventas
      // (cuenta_contable del CFDI) y es una cuenta de movimiento válida, se USA
      // ÉSA —así el combo de la pantalla manda—. Si no, se resuelve por RFC como
      // siempre (subcuenta de cliente creada al vuelo). Si tampoco se puede, la
      // factura queda PENDIENTE (número de cuenta que no se conoce).
      let cli: { id: string };
      if (c.cuenta_contable) {
        const ctaCap = await cuentaPorCodigo(companyId, String(c.cuenta_contable).trim());
        if (ctaCap && ctaCap.permite_movimientos) {
          cli = { id: ctaCap.id };
        } else {
          omitidas.push({ folio: folioTxt, motivo: `la cuenta del cliente ${c.cuenta_contable} no está en el catálogo o no admite movimientos` }); continue;
        }
      } else {
        const r2 = await resolverOCrearSubcuentaTercero(companyId, 'cliente', c.rfc_receptor, c.nombre_receptor);
        if ('error' in r2) { omitidas.push({ folio: folioTxt, motivo: `clientes: ${r2.error}` }); continue; }
        cli = r2;
      }

      const total = round2(c.total);
      const iva = round2(imp.trasladados);
      let sumaVentas = round2(Array.from(porCuenta.values()).reduce((a, b) => a + b, 0));
      // Las ventas deben sumar: total + retenciones − IVA. El residuo (centavos por
      // el redondeo del propio CFDI) se absorbe en la cuenta de mayor importe; más
      // de 5 centavos ya no es redondeo y se OMITE.
      const requerido = round2(total + ret.isr + ret.iva - iva);
      const residuo = round2(requerido - sumaVentas);
      if (Math.abs(residuo) > 0.05) {
        omitidas.push({ folio: folioTxt, motivo: `no cuadra: ventas ${sumaVentas} + IVA ${iva} − retención ${round2(ret.isr + ret.iva)} ≠ total ${total}` }); continue;
      }
      if (residuo !== 0) {
        let cod = '', max = -1;
        for (const [k, v] of porCuenta) if (v > max) { max = v; cod = k; }
        porCuenta.set(cod, round2((porCuenta.get(cod) || 0) + residuo));
        sumaVentas = round2(sumaVentas + residuo);
      }

      const lineas: LineaPoliza[] = [
        { account_id: cli.id, cargo: total, concepto: conQuienDeRenglon('Clientes', c.rfc_receptor, c.nombre_receptor), uuid_cfdi: c.uuid, party_rfc: c.rfc_receptor },
      ];
      // Lo que el cliente nos retiene es un impuesto A FAVOR (activo, cargo).
      if (ret.isr > 0) {
        const cta = await cuentaPorAgrupadores(companyId, AGR_RET.ventaISR);
        if (!cta) { omitidas.push({ folio: folioTxt, motivo: `tiene ISR retenido pero no hay cuenta a favor (agrupador ${AGR_RET.ventaISR.join('/')})` }); continue; }
        lineas.push({ account_id: cta.id, cargo: ret.isr, concepto: 'ISR retenido a favor', uuid_cfdi: c.uuid });
      }
      if (ret.iva > 0) {
        const cta = await cuentaPorAgrupadores(companyId, AGR_RET.ventaIVA);
        if (!cta) { omitidas.push({ folio: folioTxt, motivo: `tiene IVA retenido pero no hay cuenta a favor (agrupador ${AGR_RET.ventaIVA.join('/')})` }); continue; }
        lineas.push({ account_id: cta.id, cargo: ret.iva, concepto: 'IVA retenido a favor', uuid_cfdi: c.uuid });
      }
      if (iva > 0) {
        const agrupIva = c.metodo_pago === 'PPD' ? '209.01' : '208.01';
        const ctaIva = await cuentaPorAgrupador(companyId, agrupIva);
        if (!ctaIva) { omitidas.push({ folio: folioTxt, motivo: `falta la cuenta de IVA (agrupador ${agrupIva})` }); continue; }
        lineas.push({
          account_id: ctaIva.id, abono: iva, uuid_cfdi: c.uuid,
          concepto: c.metodo_pago === 'PPD' ? 'IVA trasladado no cobrado' : 'IVA trasladado cobrado',
        });
      }
      let faltaCuenta: string | null = null;
      for (const [cod, monto] of porCuenta) {
        const cuenta = await cuentaPorCodigo(companyId, cod);
        if (!cuenta || !cuenta.permite_movimientos) { faltaCuenta = cod; break; }
        lineas.push({ account_id: cuenta.id, abono: monto, concepto: `Ventas ${cod}`, uuid_cfdi: c.uuid });
      }
      if (faltaCuenta) { omitidas.push({ folio: folioTxt, motivo: `la cuenta ${faltaCuenta} no está en el catálogo o no admite movimientos` }); continue; }

      // Red de día + importe + tercero (además del UUID): si ya hay una póliza del
      // mismo día, mismo cliente y mismo total, se OMITE (posible duplicado por un
      // respaldo que no ligó el CFDI). Se reporta; no se pierde.
      if (await existeDuplicadoProbable(companyId, String(c.fecha_emision).slice(0, 10), total, c.rfc_receptor)) {
        omitidas.push({ folio: folioTxt, motivo: 'posible duplicado: ya hay una póliza del mismo día, cliente e importe (revísala)' }); continue;
      }

      await crearPoliza(companyId, {
        tipo: 'INGRESO', fecha: String(c.fecha_emision).slice(0, 10),
        concepto: `Venta ${folioTxt} · ${(c.nombre_receptor || c.rfc_receptor || '').toString().slice(0, 80)}`.trim(),
        origen: 'CFDI', origen_uuid: c.uuid, regla: 'ventas_cfdi_v2', lineas,
      }, userId);
      creadas++;

      // PUE = cobrada en una sola exhibición: además de la venta (el activo/cuenta por
      // cobrar) se genera SU COBRO, que la CANCELA: cargo banco|caja / abono cliente.
      //
      // SIN LÍNEAS DE IVA, y es la parte importante: en PUE el IVA ya se abonó a
      // 208 (trasladado COBRADO) en la póliza de la venta, unas líneas más
      // arriba. Reclasificarlo aquí lo sacaría de 208 —que es el saldo que se
      // declara— y lo dejaría en 209 como si no se hubiera cobrado. La
      // reclasificación 209→208 es de las PPD, cuando llega su complemento.
      // Efectivo (forma 01) → Caja (101); el resto → banco 102.01. Idempotente (COBROPUE:uuid).
      // Con retención se omite el auto-cobro (la venta ya quedó; es un caso raro en PUE).
      const metodoPagoV = (String(c.xml).match(/MetodoPago\s*=\s*"([^"]+)"/)?.[1] || c.metodo_pago || '').toUpperCase();
      const formaPagoV = String(c.xml).match(/FormaPago\s*=\s*"([^"]+)"/)?.[1] || c.forma_pago || '';
      if (metodoPagoV === 'PUE' && ret.isr === 0 && ret.iva === 0) {
        const efectivoV = String(formaPagoV) === '01';
        const destV = (efectivoV && ctaCajaCobro) ? ctaCajaCobro : cta102Cobro;
        if (destV) {
          try {
            await crearPoliza(companyId, {
              tipo: 'INGRESO', fecha: String(c.fecha_emision).slice(0, 10),
              concepto: `Cobro ${folioTxt} · ${(c.nombre_receptor || c.rfc_receptor || '').toString().slice(0, 80)}`.trim(),
              origen: 'BANCO', origen_uuid: `COBROPUE:${c.uuid}`, regla: 'cobro_pue_v1',
              lineas: [
                { account_id: destV.id, cargo: total, concepto: `${(efectivoV && ctaCajaCobro) ? 'Caja' : 'Banco'} (cobro PUE)`, uuid_cfdi: c.uuid },
                { account_id: cli.id, abono: total, concepto: 'Clientes (cobro PUE)', uuid_cfdi: c.uuid, party_rfc: c.rfc_receptor },
              ],
            }, userId);
            cobrosPue++;
          } catch { /* ya existe COBROPUE:uuid o es duplicado — la venta ya quedó */ }
        }
      }
    } catch (e: any) {
      omitidas.push({ folio: folioTxt, motivo: (e?.message || 'error').toString().slice(0, 140) });
    }
  }
  return { creadas, cobrosPue, omitidas };
}

/**
 * Genera las pólizas de COMPRA del mes: UNA por factura recibida (tipo I) con
 * XML, PARTIDA POR PRODUCTO. Cada ClaveProdServ va a su 115 (inventario) o 601
 * (gasto) por su NETO (importe − descuento); el IVA acreditable va al cargo
 * (119.01) y el abono al proveedor (subcuenta de 201, creada al vuelo). Si le
 * retenemos ISR/IVA al proveedor, esa retención es un pasivo POR ENTERAR (abono)
 * y el proveedor recibe el neto. Idempotente.
 *
 * Los recibidos que sólo tienen metadato (sin XML —la mayoría, por la
 * restricción del SAT) se OMITEN con su motivo: sin conceptos no hay póliza.
 */
export async function generarComprasDelMes(
  companyId: string, anio: number, mes: number, userId?: string, soloUuid?: string
): Promise<{ creadas: number; pagosPue: number; omitidas: Array<{ folio: string; motivo: string }> }> {
  const mapaProd = await mapaProductoCuentaCompra(companyId);
  // Modo «UNA SOLA CUENTA»: si la empresa asignó la cuenta única de compras (rol
  // COMPRA_CUENTA_UNICA en Asignación → Compras), TODA la factura va a ESA cuenta de
  // gasto/inventario, sin separar por producto. Sin ella, se parte como siempre.
  const ctaCompraUnica = await cuentaPorAgrupador(companyId, 'COMPRA_CUENTA_UNICA');
  // Motor inteligente por RFC: decisiones factura-por-factura del usuario y reglas
  // APROBADAS (proveedor + producto). Orden: decisión › una sola cuenta › regla › producto.
  const ctxCod = await cargarContextoCodificacion(companyId);
  if (ctaCompraUnica) ctxCod.unica = ctaCompraUnica.codigo;
  const r = await query<any>(
    `SELECT c.uuid, c.serie, c.folio, TO_CHAR(c.fecha_emision, 'YYYY-MM-DD') AS fecha_emision, c.total, c.descuento,
            c.nombre_emisor, c.rfc_emisor, c.cuenta_contable, c.cuenta_contable_2, c.xml, c.metodo_pago, c.forma_pago
       FROM cfdi_recibidos c
      WHERE c.company_id=$1 AND c.direccion='recibidos'
        AND (c.tipo_comprobante='I' OR c.tipo_comprobante IS NULL)
        AND (c.estado_sat IS NULL OR c.estado_sat <> 'Cancelado')
        AND c.fecha_emision::date BETWEEN $2 AND $3
        AND ${CFDI_SIN_POLIZA}
        ${soloUuid ? 'AND UPPER(c.uuid) = UPPER($4)' : ''}
      ORDER BY c.fecha_emision`,
    soloUuid
      ? [companyId, iniDeMes(anio, mes), finDeMes(anio, mes), soloUuid]
      : [companyId, iniDeMes(anio, mes), finDeMes(anio, mes)]);

  let creadas = 0;
  let pagosPue = 0;
  const omitidas: Array<{ folio: string; motivo: string }> = [];
  void mapaProd; // la asignación por producto ya va dentro de ctxCod.producto
  // Para el PAGO AUTOMÁTICO de las facturas PUE (cancela el pasivo en el acto): el banco
  // de cobros y pagos (102.01) y la Caja (101, para el efectivo). Se resuelven una vez.
  const cta102Pago = await cuentaPorAgrupador(companyId, '102.01');
  const ctaCajaPago = await cuentaPorAgrupadores(companyId, ['101.01', '101.02', '101']);

  const uuidsMes = r.rows.map((x: any) => x.uuid);
  const decisiones = uuidsMes.length ? (await query<any>(
    `SELECT uuid, idx, cuenta_codigo FROM cfdi_concepto_cuenta WHERE company_id=$1 AND uuid = ANY($2::text[])`,
    [companyId, uuidsMes])).rows : [];
  const decMap = new Map<string, string>(decisiones.map((d: any) => [`${d.uuid}#${d.idx}`, d.cuenta_codigo]));
  const ETIQ: Record<string, string> = { DECISION: 'decisión', CUENTA_UNICA: 'cuenta única', REGLA: 'regla RFC', PRODUCTO: 'producto' };

  for (const c of r.rows) {
    const folioTxt = [c.serie, c.folio].filter(Boolean).join('-') || String(c.uuid).slice(0, 8);
    try {
      if (!c.xml) { omitidas.push({ folio: folioTxt, motivo: 'sin XML (bajó como metadato) — no hay conceptos que contabilizar' }); continue; }
      const imp = impuestosDeXml(String(c.xml));
      const ret = retencionesDeXml(String(c.xml));

      // Si en la pestaña Compras se CAPTURÓ la 2ª cuenta (gasto/compra/activo/costo)
      // TODA la factura va a ESA cuenta (como «cuenta única» pero por factura), sin
      // partir por producto. Si es inválida, la factura queda PENDIENTE.
      let usarCuenta2: string | null = null;
      if (c.cuenta_contable_2) {
        const cc2 = await cuentaPorCodigo(companyId, String(c.cuenta_contable_2).trim());
        if (cc2 && cc2.permite_movimientos) usarCuenta2 = cc2.codigo;
        else { omitidas.push({ folio: folioTxt, motivo: `la cuenta de gasto/activo ${c.cuenta_contable_2} no está en el catálogo o no admite movimientos` }); continue; }
      }

      // Cada concepto va NETO (importe − descuento) a su 115/601, según cuentaEfectiva:
      // decisión del usuario en esa factura › una sola cuenta › regla aprobada › producto.
      const porCuenta = new Map<string, number>();
      const fuentes = new Map<string, Set<string>>();
      const rfcProv = String(c.rfc_emisor || '').toUpperCase();
      if (!usarCuenta2) {
        let faltaProducto: string | null = null;
        conceptosDeXml(String(c.xml)).forEach((cn, idx) => {
          if (faltaProducto) return;
          const ef = cuentaEfectiva(ctxCod, decMap.get(`${c.uuid}#${idx}`), rfcProv, cn.clave);
          if (!ef.cuenta) { faltaProducto = cn.clave || `concepto ${idx + 1}`; return; }
          porCuenta.set(ef.cuenta, round2((porCuenta.get(ef.cuenta) || 0) + cn.importe - cn.descuento));
          const f = fuentes.get(ef.cuenta) || new Set<string>(); f.add(ETIQ[ef.fuente] || ef.fuente); fuentes.set(ef.cuenta, f);
        });
        if (faltaProducto) { omitidas.push({ folio: folioTxt, motivo: `producto ${faltaProducto} sin cuenta (115/601): codifícalo en Asignación → Compras (bandeja por factura)` }); continue; }
        if (porCuenta.size === 0) { omitidas.push({ folio: folioTxt, motivo: 'la factura no trae conceptos' }); continue; }
      }

      // La cuenta del PROVEEDOR: si se capturó en la pestaña Compras (cuenta_contable)
      // se USA ÉSA; si no, se resuelve por RFC (subcuenta creada al vuelo).
      let prov: { id: string };
      if (c.cuenta_contable) {
        const ctaProv = await cuentaPorCodigo(companyId, String(c.cuenta_contable).trim());
        if (ctaProv && ctaProv.permite_movimientos) prov = { id: ctaProv.id };
        else { omitidas.push({ folio: folioTxt, motivo: `la cuenta del proveedor ${c.cuenta_contable} no está en el catálogo o no admite movimientos` }); continue; }
      } else {
        const r2 = await resolverOCrearSubcuentaTercero(companyId, 'proveedor', c.rfc_emisor, c.nombre_emisor);
        if ('error' in r2) { omitidas.push({ folio: folioTxt, motivo: `proveedores: ${r2.error}` }); continue; }
        prov = r2;
      }

      const total = round2(c.total);
      const iva = round2(imp.trasladados);
      // Los cargos deben sumar: total + retenciones − IVA.
      const requerido = round2(total + ret.isr + ret.iva - iva);
      if (usarCuenta2) {
        // Toda la factura a la cuenta de gasto/activo capturada (cuadre exacto).
        porCuenta.set(usarCuenta2, requerido);
        fuentes.set(usarCuenta2, new Set<string>(['captura']));
      } else {
        // El residuo (centavos por el redondeo del propio CFDI) se absorbe en la
        // cuenta de mayor importe; más de 5 centavos ya no es redondeo y se OMITE.
        const sumaCargos = round2(Array.from(porCuenta.values()).reduce((a, b) => a + b, 0));
        const residuo = round2(requerido - sumaCargos);
        if (Math.abs(residuo) > 0.05) {
          omitidas.push({ folio: folioTxt, motivo: `no cuadra: compras ${sumaCargos} + IVA ${iva} − retención ${round2(ret.isr + ret.iva)} ≠ total ${total}` }); continue;
        }
        if (residuo !== 0) {
          let cod = '', max = -1;
          for (const [k, v] of porCuenta) if (v > max) { max = v; cod = k; }
          porCuenta.set(cod, round2((porCuenta.get(cod) || 0) + residuo));
        }
      }

      const lineas: LineaPoliza[] = [];
      let faltaCuenta: string | null = null;
      for (const [cod, monto] of porCuenta) {
        const cuenta = await cuentaPorCodigo(companyId, cod);
        if (!cuenta || !cuenta.permite_movimientos) { faltaCuenta = cod; break; }
        lineas.push({ account_id: cuenta.id, cargo: monto, concepto: `Compra ${cod} (${[...(fuentes.get(cod) || [])].join(', ')})`, uuid_cfdi: c.uuid });
      }
      if (faltaCuenta) { omitidas.push({ folio: folioTxt, motivo: `la cuenta ${faltaCuenta} no está en el catálogo o no admite movimientos` }); continue; }

      if (iva > 0) {
        const ctaIva = await cuentaPorAgrupador(companyId, '119.01');
        if (!ctaIva) { omitidas.push({ folio: folioTxt, motivo: 'falta la cuenta de IVA acreditable (agrupador 119.01)' }); continue; }
        lineas.push({ account_id: ctaIva.id, cargo: iva, concepto: 'IVA acreditable por pagar', uuid_cfdi: c.uuid });
      }
      // El proveedor recibe el NETO de la retención; lo retenido es un pasivo POR ENTERAR (abono).
      lineas.push({ account_id: prov.id, abono: total, concepto: conQuienDeRenglon('Proveedores', c.rfc_emisor, c.nombre_emisor), uuid_cfdi: c.uuid, party_rfc: c.rfc_emisor });
      if (ret.isr > 0) {
        const cta = await cuentaPorAgrupadores(companyId, AGR_RET.compraISR);
        if (!cta) { omitidas.push({ folio: folioTxt, motivo: `le retienes ISR pero no hay cuenta por enterar (agrupador ${AGR_RET.compraISR.join('/')})` }); continue; }
        lineas.push({ account_id: cta.id, abono: ret.isr, concepto: 'ISR retenido por enterar', uuid_cfdi: c.uuid });
      }
      if (ret.iva > 0) {
        const cta = await cuentaPorAgrupadores(companyId, AGR_RET.compraIVA);
        if (!cta) { omitidas.push({ folio: folioTxt, motivo: `le retienes IVA pero no hay cuenta por enterar (agrupador ${AGR_RET.compraIVA.join('/')})` }); continue; }
        lineas.push({ account_id: cta.id, abono: ret.iva, concepto: 'IVA retenido por enterar', uuid_cfdi: c.uuid });
      }

      // Red de día + importe + tercero (además del UUID): si ya hay una póliza del
      // mismo día, mismo proveedor y mismo total, se OMITE (posible duplicado por un
      // respaldo que no ligó el CFDI). Se reporta; no se pierde.
      if (await existeDuplicadoProbable(companyId, String(c.fecha_emision).slice(0, 10), total, c.rfc_emisor)) {
        omitidas.push({ folio: folioTxt, motivo: 'posible duplicado: ya hay una póliza del mismo día, proveedor e importe (revísala)' }); continue;
      }

      await crearPoliza(companyId, {
        tipo: 'EGRESO', fecha: String(c.fecha_emision).slice(0, 10),
        concepto: `Compra ${folioTxt} · ${(c.nombre_emisor || c.rfc_emisor || '').toString().slice(0, 80)}`.trim(),
        origen: 'CFDI', origen_uuid: c.uuid, regla: 'compras_cfdi_v1', lineas,
      }, userId);
      creadas++;

      // PUE = pagada en una sola exhibición: además de la compra (el pasivo) se genera SU
      // PAGO, que lo CANCELA (cargo proveedor / abono banco|caja + IVA 119→118). En PUE el
      // pago es implícito (no hay complemento de pago), así que los DOS asientos van juntos.
      // Efectivo (forma 01) → Caja (101) si existe; el resto → banco de cobros y pagos
      // (102.01). Idempotente (PAGOPUE:uuid) y con guardas (si ya se pagó por banco, omite).
      // El método de pago se lee del PROPIO XML (más confiable que la columna, que puede
      // venir vacía en CFDI indexados antes de poblarla); la columna es respaldo.
      const metodoPago = (String(c.xml).match(/MetodoPago\s*=\s*"([^"]+)"/)?.[1] || c.metodo_pago || '').toUpperCase();
      const formaPago = String(c.xml).match(/FormaPago\s*=\s*"([^"]+)"/)?.[1] || c.forma_pago || '';
      if (metodoPago === 'PUE') {
        const efectivo = String(formaPago) === '01';
        const dest = (efectivo && ctaCajaPago) ? ctaCajaPago : cta102Pago;
        if (dest) {
          const rp = await generarPagoPue(companyId, c.uuid, '', userId,
            { accountId: dest.id, etiqueta: (efectivo && ctaCajaPago) ? 'Caja' : 'Banco' });
          if ('ok' in rp) pagosPue++;
        }
      }
    } catch (e: any) {
      omitidas.push({ folio: folioTxt, motivo: (e?.message || 'error').toString().slice(0, 140) });
    }
  }
  return { creadas, pagosPue, omitidas };
}

/**
 * LAS DOS LÍNEAS DEL IVA CUANDO SE COBRA UNA VENTA. La regla, en un solo lugar.
 *
 *   Cargo   209.01  IVA trasladado NO cobrado   (cancela lo pendiente)
 *   Abono   208.01  IVA trasladado cobrado      (ya se debe al SAT)
 *
 * POR QUÉ ESE SENTIDO Y NO EL CONTRARIO
 * Los nombres son del catálogo del SAT y dicen exactamente qué es cada cuenta:
 * **208 = trasladado COBRADO**, **209 = trasladado NO cobrado**. El IVA de una
 * venta a crédito nace en 209 —se causó, pero no se ha cobrado— y al cobrar se
 * MUDA a 208, que es el saldo que se declara y se entera. Invertirlo deja el
 * IVA ya cobrado marcado como pendiente: la declaración sale corta y el SAT lo
 * cobra con actualización y recargos.
 *
 * Es el espejo exacto del lado de compras, que ya lo hacía bien: al pagar,
 * cargo a 118 (acreditable pagado) y abono a 119 (por acreditar).
 *
 * SÓLO APLICA SI EL IVA ESTÁ EN 209. Una venta PUE nace cobrada: su IVA ya
 * quedó en 208 al facturar, y volver a moverlo lo sacaría de donde debe estar.
 * Por eso quien llama decide, con el método de pago del CFDI.
 */
export interface IvaDelDevengo {
  /** ¿Se encontró la póliza del devengo (la venta o la compra) de este CFDI? */
  hayPoliza: boolean;
  /** La cuenta donde el devengo dejó el IVA pendiente (209 en ventas, 119 en compras). */
  accountId: string | null;
  /** Saldo que sigue pendiente ahí (abonos − cargos). */
  saldo: number;
}

/**
 * ¿Cuánto IVA hay que reclasificar al cobrar/pagar, y en qué cuenta?
 *
 * LO DICE LA PÓLIZA DEL DEVENGO, NO EL MÉTODO DE PAGO. El método de pago sólo
 * predice dónde habría puesto NEXO el IVA al facturar —PUE a 208, PPD a 209—, y
 * esa predicción falla con todo lo que NO asentó NEXO: una venta traída de un
 * respaldo (`ventas_migrado`) la asentó el sistema anterior, y los hay que abonan
 * el IVA a 209 aunque la factura sea PUE.
 *
 * Con la predicción, ese cobro no tocaba el IVA y se quedaba en 209 PARA SIEMPRE:
 * la póliza cuadra, la cuenta por cobrar se cancela, todo se ve bien —y la
 * declaración sale corta por un IVA que sí se cobró—. Es justo el error que esta
 * misma regla evitaba en un sentido y abría en el otro.
 *
 * Leyendo el devengo las dos salen bien, y además:
 *  - nunca se mueve MÁS de lo que quedó pendiente (`Math.min`), y
 *  - si ya se reclasificó, el saldo neto es 0 y no se vuelve a mover.
 *
 * `reclasificarSinPoliza` es qué hacer cuando NO hay devengo que leer (el cobro
 * se capturó antes que la venta): ahí sí queda el pronóstico de quien llama.
 */
export function reclasificacionIva(
  devengo: IvaDelDevengo, iva: number, reclasificarSinPoliza: boolean,
): { monto: number; accountId: string | null } {
  const nada = { monto: 0, accountId: null };
  if (!(iva > 0)) return nada;
  if (!devengo.hayPoliza) {
    return reclasificarSinPoliza ? { monto: round2(iva), accountId: null } : nada;
  }
  const monto = round2(Math.min(iva, devengo.saldo));
  return monto > 0.005 ? { monto, accountId: devengo.accountId } : nada;
}

/**
 * Lee del libro diario cuánto IVA dejó PENDIENTE el devengo de este CFDI.
 *
 * Busca su póliza por las MISMAS tres vías que `asientoPorUuid` —origen_uuid,
 * renglón etiquetado con el uuid, y el enlace `journal_entry_cfdi` de los
 * respaldos—, porque una venta migrada no siempre trae las tres.
 *
 * Toma TODAS las pólizas del CFDI, la del cobro incluida: así el saldo es el NETO
 * y una factura ya reclasificada da 0.
 */
export async function ivaPendienteDelCfdi(
  companyId: string, uuid: string, prefijo: '209' | '119',
): Promise<IvaDelDevengo> {
  const r = await query<any>(
    `SELECT a.id AS account_id, a.codigo, COALESCE(a.codigo_agrupador,'') AS agrupador,
            SUM(l.abono - l.cargo)::float AS saldo
       FROM journal_lines l
       JOIN journal_entries e ON e.id = l.entry_id
       JOIN accounting_accounts a ON a.id = l.account_id
      WHERE e.company_id=$1 AND ${polizaDeCfdi('e', '= $2')}
      GROUP BY a.id, a.codigo, a.codigo_agrupador`, [companyId, uuid]);
  if (!r.rows.length) return { hayPoliza: false, accountId: null, saldo: 0 };
  /* La cuenta se reconoce por el AGRUPADOR del Anexo 24 —que es lo que el motor
   * usa en todas partes— y, como red, por el código: hay catálogos migrados a los
   * que el respaldo no les trajo agrupador, y ahí el código (209-01) es lo único
   * que queda. */
  const esLaCuenta = (x: any) => String(x.agrupador).startsWith(prefijo)
    || String(x.codigo || '').replace(/\D/g, '').startsWith(prefijo);
  const cand = r.rows.filter(esLaCuenta).sort((a: any, b: any) => b.saldo - a.saldo)[0];
  return {
    hayPoliza: true,
    accountId: cand ? String(cand.account_id) : null,
    saldo: cand ? Number(cand.saldo) : 0,
  };
}

export function lineasIvaCobro(
  cta209: { id: string }, cta208: { id: string }, iva: number, uuid?: string,
): LineaPoliza[] {
  if (!(iva > 0)) return [];
  return [
    { account_id: cta209.id, cargo: iva, concepto: 'IVA trasladado no cobrado', uuid_cfdi: uuid },
    { account_id: cta208.id, abono: iva, concepto: 'IVA trasladado cobrado', uuid_cfdi: uuid },
  ];
}

/**
 * Genera las pólizas de COBRO y PAGO del mes, desde los complementos de pago
 * (tipo P) con XML — una por complemento (PLAN_CONTABILIDAD §2.4 C y E):
 *
 *   COBRO (complemento EMITIDO):        PAGO (complemento RECIBIDO):
 *     102 Banco            cargo monto    201 Proveedor        cargo monto
 *     209 IVA no cobrado   cargo iva      118 IVA pagado       cargo iva
 *         105 Cliente      abono monto        102 Banco        abono monto
 *         208 IVA cobrado  abono iva          119 IVA por pagar abono iva
 *
 * El IVA sale del propio complemento (TrasladoDR), así que respeta el de la
 * factura original. El banco es la cuenta de control 102.01 (si hay varias, la
 * primera). Idempotente por origen_uuid.
 */
export async function generarCobrosPagosDelMes(
  companyId: string, anio: number, mes: number, userId?: string, soloUuid?: string,
  // `direccion` separa los botones: 'cobros' = complementos EMITIDOS (cobros de venta),
  // 'pagos' = complementos RECIBIDOS (pagos de compra). Sin él, hace ambos (compat.).
  direccion?: 'cobros' | 'pagos',
): Promise<{ creadas: number; omitidas: Array<{ folio: string; motivo: string }> }> {
  let creadas = 0;
  const omitidas: Array<{ folio: string; motivo: string }> = [];
  const banco = await cuentaPorAgrupador(companyId, '102.01');

  // `soloUuid` acota a UN complemento (al timbrar); sin él barre el mes (botón).
  // El `NOT EXISTS` ya evita re-contabilizar un UUID con póliza (candado).
  const traer = (direccion: 'emitidos' | 'recibidos') => {
    const params: any[] = [companyId, direccion];
    const conds: string[] = [
      `c.company_id=$1`, `c.direccion=$2`, `c.tipo_comprobante='P'`, `c.xml IS NOT NULL`,
      `(c.estado_sat IS NULL OR c.estado_sat <> 'Cancelado')`,
      CFDI_SIN_POLIZA,
    ];
    if (soloUuid) {
      params.push(soloUuid.toUpperCase());
      conds.push(`UPPER(c.uuid) = $${params.length}`);
    } else {
      params.push(iniDeMes(anio, mes)); const iIdx = params.length;
      params.push(finDeMes(anio, mes)); const fIdx = params.length;
      conds.push(`c.fecha_emision::date BETWEEN $${iIdx} AND $${fIdx}`);
    }
    return query<any>(
      `SELECT c.uuid, c.serie, c.folio, TO_CHAR(c.fecha_emision, 'YYYY-MM-DD') AS fecha_emision, c.moneda,
              c.nombre_emisor, c.rfc_emisor, c.nombre_receptor, c.rfc_receptor, c.xml
         FROM cfdi_recibidos c
        WHERE ${conds.join(' AND ')}
        ORDER BY c.fecha_emision`,
      params);
  };

  // Según el botón: 'cobros' sólo emitidos, 'pagos' sólo recibidos, sin él ambos.
  const cobros = (!direccion || direccion === 'cobros') ? await traer('emitidos') : { rows: [] as any[] };   // los que NOSOTROS timbramos = cobros a clientes
  const pagos = (!direccion || direccion === 'pagos') ? await traer('recibidos') : { rows: [] as any[] };   // los que el proveedor timbró = pagos a proveedores

  for (const c of cobros.rows) {
    const folioTxt = [c.serie, c.folio].filter(Boolean).join('-') || String(c.uuid).slice(0, 8);
    try {
      if (!banco) { omitidas.push({ folio: folioTxt, motivo: 'falta la cuenta de banco (agrupador 102.01)' }); continue; }
      const { monto, iva } = complementoDeXml(String(c.xml));
      if (monto <= 0) { omitidas.push({ folio: folioTxt, motivo: 'el complemento no trae monto' }); continue; }
      const cli = await resolverOCrearSubcuentaTercero(companyId, 'cliente', c.rfc_receptor, c.nombre_receptor);
      if ('error' in cli) { omitidas.push({ folio: folioTxt, motivo: `clientes: ${cli.error}` }); continue; }

      const lineas: LineaPoliza[] = [
        { account_id: banco.id, cargo: monto, concepto: conQuienDeRenglon('Banco (cobro)', c.rfc_receptor, c.nombre_receptor), uuid_cfdi: c.uuid, party_rfc: c.rfc_receptor },
        { account_id: cli.id, abono: monto, concepto: conQuienDeRenglon('Clientes', c.rfc_receptor, c.nombre_receptor), uuid_cfdi: c.uuid, party_rfc: c.rfc_receptor },
      ];
      if (iva > 0) {
        const c209 = await cuentaPorAgrupador(companyId, '209.01');
        const c208 = await cuentaPorAgrupador(companyId, '208.01');
        if (!c209 || !c208) { omitidas.push({ folio: folioTxt, motivo: 'falta cuenta de IVA (208.01 / 209.01)' }); continue; }
        lineas.push(...lineasIvaCobro(c209, c208, iva, c.uuid));
      }
      await crearPoliza(companyId, {
        tipo: 'INGRESO', fecha: String(c.fecha_emision).slice(0, 10),
        concepto: `Cobro ${folioTxt} · ${(c.nombre_receptor || c.rfc_receptor || '').toString().slice(0, 80)}`.trim(),
        origen: 'CFDI', origen_uuid: c.uuid, regla: 'cobro_cfdi_v1', lineas,
      }, userId);
      creadas++;
    } catch (e: any) { omitidas.push({ folio: folioTxt, motivo: (e?.message || 'error').toString().slice(0, 140) }); }
  }

  for (const c of pagos.rows) {
    const folioTxt = [c.serie, c.folio].filter(Boolean).join('-') || String(c.uuid).slice(0, 8);
    try {
      if (!banco) { omitidas.push({ folio: folioTxt, motivo: 'falta la cuenta de banco (agrupador 102.01)' }); continue; }
      const { monto, iva } = complementoDeXml(String(c.xml));
      if (monto <= 0) { omitidas.push({ folio: folioTxt, motivo: 'el complemento no trae monto' }); continue; }
      // Si la(s) factura(s) de este complemento ya se pagaron a mano (pago PPD/PUE
      // en la pantalla de pólizas), el pasivo ya se canceló: no se duplica aquí.
      const relac = docsRelacionadosDeXml(String(c.xml));
      if (relac.length) {
        const yaManual = (await query<any>(
          `SELECT 1 FROM journal_entries WHERE company_id=$1 AND origen_uuid = ANY($2::text[]) LIMIT 1`,
          [companyId, relac.map((u) => `PAGOPUE:${u}`)])).rows[0];
        if (yaManual) { omitidas.push({ folio: folioTxt, motivo: 'su factura ya se pagó a mano; no se duplica' }); continue; }
      }
      const prov = await resolverOCrearSubcuentaTercero(companyId, 'proveedor', c.rfc_emisor, c.nombre_emisor);
      if ('error' in prov) { omitidas.push({ folio: folioTxt, motivo: `proveedores: ${prov.error}` }); continue; }

      const lineas: LineaPoliza[] = [
        { account_id: prov.id, cargo: monto, concepto: conQuienDeRenglon('Proveedores', c.rfc_emisor, c.nombre_emisor), uuid_cfdi: c.uuid, party_rfc: c.rfc_emisor },
        { account_id: banco.id, abono: monto, concepto: conQuienDeRenglon('Banco (pago)', c.rfc_emisor, c.nombre_emisor), uuid_cfdi: c.uuid, party_rfc: c.rfc_emisor },
      ];
      if (iva > 0) {
        const c118 = await cuentaPorAgrupador(companyId, '118.01');
        const c119 = await cuentaPorAgrupador(companyId, '119.01');
        if (!c118 || !c119) { omitidas.push({ folio: folioTxt, motivo: 'falta cuenta de IVA (118.01 / 119.01)' }); continue; }
        lineas.push({ account_id: c118.id, cargo: iva, concepto: 'IVA acreditable pagado', uuid_cfdi: c.uuid });
        lineas.push({ account_id: c119.id, abono: iva, concepto: 'IVA acreditable por pagar', uuid_cfdi: c.uuid });
      }
      await crearPoliza(companyId, {
        tipo: 'EGRESO', fecha: String(c.fecha_emision).slice(0, 10),
        concepto: `Pago ${folioTxt} · ${(c.nombre_emisor || c.rfc_emisor || '').toString().slice(0, 80)}`.trim(),
        origen: 'CFDI', origen_uuid: c.uuid, regla: 'pago_cfdi_v1', lineas,
      }, userId);
      creadas++;
    } catch (e: any) { omitidas.push({ folio: folioTxt, motivo: (e?.message || 'error').toString().slice(0, 140) }); }
  }

  return { creadas, omitidas };
}

/* ═══════════════════════════════════════════════════════════════════════════
   PAGO de facturas PUE (pagadas en una sola exhibición)
   ───────────────────────────────────────────────────────────────────────────
   Una factura PUE ya está pagada, pero NO trae complemento de pago (el SAT no lo
   exige en PUE), así que `generarCobrosPagosDelMes` —que sólo procesa complementos
   tipo P— nunca le hace el pago: sólo queda el pasivo (la compra). Aquí se genera
   el pago, EXACTAMENTE como el de un complemento recibido, pero con el banco que
   el USUARIO elige (el CFDI PUE no dice con qué cuenta se pagó):

     201 Proveedor        cargo  total      (baja el adeudo)
     118 IVA acred. pagado cargo iva        (realiza el acreditamiento)
         102 Banco elegido  abono total
         119 IVA por pagar  abono iva

   El banco no se inventa: si la empresa tiene una sola cuenta se usa esa; con
   varias, el usuario asigna cuál pagó cada factura. Idempotente por
   origen_uuid = 'PAGOPUE:'+uuid (no choca con la compra, que usa el uuid a secas).
   ═══════════════════════════════════════════════════════════════════════════ */

/** Recibidos PUE del mes que ya tienen su compra (pasivo) pero aún no su pago. */
export async function pagosPuePendientes(companyId: string, anio: number, mes: number) {
  const r = await query<any>(
    `SELECT c.uuid, c.serie, c.folio, TO_CHAR(c.fecha_emision,'YYYY-MM-DD') AS fecha_emision,
            c.total, c.nombre_emisor, c.rfc_emisor, c.forma_pago, c.metodo_pago, c.xml
       FROM cfdi_recibidos c
      WHERE c.company_id=$1 AND c.direccion='recibidos' AND c.tipo_comprobante='I'
        AND c.xml IS NOT NULL
        AND (c.estado_sat IS NULL OR c.estado_sat <> 'Cancelado')
        AND c.fecha_emision::date BETWEEN $2 AND $3
        AND EXISTS (SELECT 1 FROM journal_entries e
                     WHERE e.company_id=c.company_id AND e.origen_uuid=c.uuid)
        AND NOT EXISTS (SELECT 1 FROM journal_entries e
                     WHERE e.company_id=c.company_id AND e.origen_uuid='PAGOPUE:'||c.uuid)
        -- Si el pago ya se registró desde el banco (conciliación cotejó ese CFDI),
        -- no se ofrece aquí: evitaría duplicar el abono a la 102.
        AND NOT EXISTS (SELECT 1 FROM bancos_movimientos bm
                     WHERE bm.company_id=c.company_id AND bm.cfdi_uuid=c.uuid
                       AND bm.poliza_id IS NOT NULL)
      ORDER BY c.fecha_emision`,
    [companyId, iniDeMes(anio, mes), finDeMes(anio, mes)]);
  return r.rows
    // PUE según el PROPIO XML (la columna metodo_pago puede venir vacía en CFDI indexados
    // antes de poblarla); la columna es sólo respaldo. Así el panel SÍ las encuentra.
    .filter((c) => (String(c.xml).match(/MetodoPago\s*=\s*"([^"]+)"/)?.[1] || c.metodo_pago || '').toUpperCase() === 'PUE')
    .map((c) => ({
      uuid: c.uuid,
      folio: [c.serie, c.folio].filter(Boolean).join('-') || String(c.uuid).slice(0, 8),
      proveedor: c.nombre_emisor || c.rfc_emisor || '', rfc: c.rfc_emisor,
      fecha: c.fecha_emision, total: round2(c.total), formaPago: c.forma_pago || '',
      iva: round2(impuestosDeXml(String(c.xml)).trasladados),
    }))
    .filter((x) => x.total > 0);
}

/** ¿Esta factura (recibida) ya quedó pagada por un complemento de pago (REP)
 *  que YA se contabilizó? El REP la referencia en DoctoRelacionado@IdDocumento,
 *  pero su póliza se liga por el UUID DEL COMPLEMENTO (origen_uuid = uuid del REP),
 *  así que buscamos los REP recibidos que mencionan esta factura y vemos si alguno
 *  ya tiene su pago. Cierra el punto ciego: sin esto el pago manual (abajo) y el
 *  pago por complemento (`generarCobrosPagosDelMes`) podrían cancelar dos veces el
 *  mismo pasivo. */
/**
 * Los COMPLEMENTOS DE PAGO (REP) que amparan a esta factura.
 *
 * Un complemento se contabiliza con SU PROPIO UUID, no con el de la factura que
 * liquida; el enlace entre los dos vive dentro del XML, en los DoctoRelacionado.
 * Por eso, para llegar de una factura a su cobro (o a su pago) hay que pasar por
 * aquí.
 *
 * El `ILIKE` acota la lectura a los XML que mencionan ese UUID —antes se traían
 * TODOS los complementos de la empresa para filtrarlos en memoria—; el filtro
 * de verdad lo hace `docsRelacionadosDeXml`, que lee los nodos y no se conforma
 * con que el texto aparezca en cualquier parte.
 */
async function repsQueAmparan(
  companyId: string, uuidFactura: string, direccion: 'emitidos' | 'recibidos',
): Promise<string[]> {
  const u = String(uuidFactura).toUpperCase();
  if (!u) return [];
  const reps = (await query<any>(
    `SELECT uuid, xml FROM cfdi_recibidos
      WHERE company_id=$1 AND direccion=$2 AND tipo_comprobante='P' AND xml IS NOT NULL
        AND (estado_sat IS NULL OR estado_sat <> 'Cancelado')
        AND xml ILIKE '%' || $3 || '%'`,
    [companyId, direccion, u])).rows;
  return reps
    .filter((r) => docsRelacionadosDeXml(String(r.xml)).includes(u))
    .map((r) => String(r.uuid));
}

export async function pagadaPorComplemento(companyId: string, uuidFactura: string): Promise<boolean> {
  const repsRelac = await repsQueAmparan(companyId, uuidFactura, 'recibidos');
  if (!repsRelac.length) return false;
  const hit = (await query<any>(
    `SELECT 1 FROM journal_entries WHERE company_id=$1 AND origen_uuid = ANY($2::text[]) LIMIT 1`,
    [companyId, repsRelac])).rows[0];
  return !!hit;
}

/** Genera la póliza de pago de UN recibido (PUE o PPD) contra la cuenta bancaria
 *  elegida. En PUE no hay complemento; en PPD es el pago "a mano" de una factura
 *  cuyo complemento aún no está en el sistema (p. ej. el proveedor no lo emitió):
 *  antes de asentarlo se verifica que no exista ya el pago por complemento. */
export async function generarPagoPue(
  companyId: string, uuid: string, bancoCuentaId: string, userId?: string,
  // Destino explícito del abono (p. ej. CAJA 101 para pagos en efectivo). Si viene,
  // se usa en lugar de buscar la cuenta contable del banco elegido.
  destino?: { accountId: string; etiqueta?: string },
): Promise<{ ok: true; folio: number } | { error: string }> {
  const c = (await query<any>(
    `SELECT uuid, serie, folio, TO_CHAR(fecha_emision,'YYYY-MM-DD') AS fecha_emision,
            total, nombre_emisor, rfc_emisor, xml, metodo_pago, tipo_comprobante, pagado_mov_id
       FROM cfdi_recibidos WHERE company_id=$1 AND uuid=$2 AND direccion='recibidos' LIMIT 1`,
    [companyId, uuid])).rows[0];
  if (!c) return { error: 'no se encontró el CFDI' };
  if (c.tipo_comprobante && c.tipo_comprobante !== 'I') return { error: 'solo se paga desde aquí una factura de ingreso (I)' };
  if (!c.xml) return { error: 'el CFDI no tiene XML' };
  const total = round2(c.total);
  if (total <= 0) return { error: 'el CFDI no tiene importe' };
  const esPpd = (c.metodo_pago || '') === 'PPD';

  // Si ese CFDI ya se pagó desde el banco (conciliación), no se duplica el abono a la 102.
  const yaBanco = (await query<any>(
    `SELECT 1 FROM bancos_movimientos WHERE company_id=$1 AND cfdi_uuid=$2 AND poliza_id IS NOT NULL LIMIT 1`,
    [companyId, uuid])).rows[0];
  if (yaBanco || c.pagado_mov_id) return { error: 'esta factura ya se pagó desde el banco (conciliación); no se duplica' };

  // PPD: si su complemento (REP) ya se contabilizó, el pasivo ya se canceló allí.
  if (esPpd && await pagadaPorComplemento(companyId, uuid)) {
    return { error: 'esta factura ya se pagó por su complemento (REP); no se duplica' };
  }

  // Cuenta de abono: el banco elegido (102-xx) por defecto; o el destino explícito
  // (CAJA 101 para efectivo) si viene.
  let abonoCuentaId: string;
  let destinoEtiqueta = 'Banco';
  if (destino?.accountId) {
    abonoCuentaId = destino.accountId;
    destinoEtiqueta = destino.etiqueta || 'Caja';
  } else {
    const bc = (await query<any>(
      `SELECT cuenta_contable_id FROM bancos_cuentas WHERE id=$1 AND company_id=$2 AND deleted_at IS NULL`,
      [bancoCuentaId, companyId])).rows[0];
    if (!bc?.cuenta_contable_id) return { error: 'la cuenta de banco elegida no tiene cuenta contable (102-xx) asignada' };
    abonoCuentaId = bc.cuenta_contable_id;
  }

  const prov = await resolverOCrearSubcuentaTercero(companyId, 'proveedor', c.rfc_emisor, c.nombre_emisor);
  if ('error' in prov) return { error: `proveedores: ${prov.error}` };

  const iva = round2(impuestosDeXml(String(c.xml)).trasladados);
  const folioTxt = [c.serie, c.folio].filter(Boolean).join('-') || String(c.uuid).slice(0, 8);
  const etiqueta = esPpd ? 'pago PPD' : 'pago PUE';
  const lineas: LineaPoliza[] = [
    { account_id: prov.id, cargo: total, concepto: `Proveedores (${etiqueta})`, uuid_cfdi: c.uuid, party_rfc: c.rfc_emisor },
    { account_id: abonoCuentaId, abono: total, concepto: `${destinoEtiqueta} (${etiqueta})`, uuid_cfdi: c.uuid },
  ];
  if (iva > 0) {
    const c118 = await cuentaPorAgrupador(companyId, '118.01');
    const c119 = await cuentaPorAgrupador(companyId, '119.01');
    if (!c118 || !c119) return { error: 'falta cuenta de IVA (118.01 / 119.01)' };
    lineas.push({ account_id: c118.id, cargo: iva, concepto: 'IVA acreditable pagado', uuid_cfdi: c.uuid });
    lineas.push({ account_id: c119.id, abono: iva, concepto: 'IVA acreditable por pagar', uuid_cfdi: c.uuid });
  }
  try {
    const pol = await crearPoliza(companyId, {
      tipo: 'EGRESO', fecha: String(c.fecha_emision).slice(0, 10),
      concepto: `Pago ${folioTxt} · ${(c.nombre_emisor || c.rfc_emisor || '').toString().slice(0, 80)}`.trim(),
      origen: 'BANCO', origen_uuid: `PAGOPUE:${c.uuid}`, regla: 'pago_pue_v1', lineas,
    }, userId);
    return { ok: true, folio: pol.folio };
  } catch (e: any) {
    if (e?.code === '23505' || /ya existe una p[oó]liza con ese UUID/i.test(e?.message || '')) {
      return { error: 'esta factura ya tiene su póliza de pago' };
    }
    return { error: (e?.message || 'no se pudo contabilizar el pago').toString().slice(0, 140) };
  }
}

/** Genera los pagos PUE del mes. `asignaciones` = {uuid: bancoCuentaId} por factura;
 *  lo que falte usa `bancoCuentaId` por defecto (el único banco, si la empresa tiene uno). */
export async function generarPagosPueDelMes(
  companyId: string, anio: number, mes: number,
  opts: { bancoCuentaId?: string; asignaciones?: Record<string, string> }, userId?: string,
): Promise<{ creadas: number; omitidas: Array<{ folio: string; motivo: string }> }> {
  const pend = await pagosPuePendientes(companyId, anio, mes);
  let creadas = 0;
  const omitidas: Array<{ folio: string; motivo: string }> = [];
  for (const p of pend) {
    const bancoId = opts.asignaciones?.[p.uuid] || opts.bancoCuentaId;
    if (!bancoId) { omitidas.push({ folio: p.folio, motivo: 'no se eligió con qué banco se pagó' }); continue; }
    const r = await generarPagoPue(companyId, p.uuid, bancoId, userId);
    if ('ok' in r) creadas++; else omitidas.push({ folio: p.folio, motivo: r.error });
  }
  return { creadas, omitidas };
}

/**
 * COBRO de una factura EMITIDA (el espejo de generarPagoPue, del lado ventas).
 * Es el asiento de la pestaña «Pagos de ventas», DISTINTO de la venta (devengo):
 *   Cargo  Banco (102.01, o el destino que se pase)        total
 *   Abono  Cliente (cuenta capturada o por RFC)             total
 *   Cargo  209.01 IVA trasladado no cobrado   ─ sólo PPD ─  iva
 *   Abono  208.01 IVA trasladado cobrado      ─ sólo PPD ─  iva
 * Las dos líneas del IVA son `lineasIvaCobro` y SÓLO van en PPD: una venta PUE
 * nace cobrada y su IVA ya quedó en 208 al facturar.
 * El banco y el IVA salen de las Asignaciones. Idempotente por COBROPUE:uuid (no
 * choca con la venta, que usa el uuid a secas, ni con el cobro_pue automático).
 */
export async function generarCobroPue(
  companyId: string, uuid: string, userId?: string,
  destino?: { accountId: string; etiqueta?: string },
): Promise<{ ok: true; folio: number } | { error: string }> {
  const c = (await query<any>(
    `SELECT uuid, serie, folio, TO_CHAR(fecha_emision,'YYYY-MM-DD') AS fecha_emision,
            subtotal, descuento, total, nombre_receptor, rfc_receptor, cuenta_contable, xml,
            tipo_comprobante, metodo_pago
       FROM cfdi_recibidos WHERE company_id=$1 AND uuid=$2 AND direccion='emitidos' LIMIT 1`,
    [companyId, uuid])).rows[0];
  if (!c) return { error: 'no se encontró el CFDI' };
  if (c.tipo_comprobante && c.tipo_comprobante !== 'I') return { error: 'solo se cobra una factura de ingreso (I)' };
  const total = round2(c.total);
  if (total <= 0) return { error: 'el CFDI no tiene importe' };
  // IVA: del XML si lo hay; si no (migrado), del subtotal/descuento/total.
  const iva = c.xml ? round2(impuestosDeXml(String(c.xml)).trasladados)
    : (c.subtotal != null ? round2(total - (Number(c.subtotal) - Number(c.descuento || 0))) : 0);

  // Banco de cobro: destino explícito o la asignación 102.01.
  let bancoId: string; const etiquetaBanco = destino?.etiqueta || 'Banco';
  if (destino?.accountId) { bancoId = destino.accountId; }
  else {
    const b = await cuentaPorAgrupador(companyId, '102.01');
    if (!b) return { error: 'falta la cuenta de banco (agrupador 102.01)' };
    bancoId = b.id;
  }
  // Cliente: la cuenta capturada manda; si no, se resuelve por RFC.
  let cliId: string;
  if (c.cuenta_contable) {
    const cc = await cuentaPorCodigo(companyId, String(c.cuenta_contable).trim());
    if (!cc || !cc.permite_movimientos) return { error: `la cuenta del cliente ${c.cuenta_contable} no es válida` };
    cliId = cc.id;
  } else {
    const cli = await resolverOCrearSubcuentaTercero(companyId, 'cliente', c.rfc_receptor, c.nombre_receptor);
    if ('error' in cli) return { error: `clientes: ${cli.error}` };
    cliId = cli.id;
  }

  const folioTxt = [c.serie, c.folio].filter(Boolean).join('-') || String(c.uuid).slice(0, 8);
  const lineas: LineaPoliza[] = [
    { account_id: bancoId, cargo: total, concepto: `${etiquetaBanco} (cobro)`, uuid_cfdi: c.uuid },
    { account_id: cliId, abono: total, concepto: 'Clientes (cobro)', uuid_cfdi: c.uuid, party_rfc: c.rfc_receptor },
  ];
  /* El IVA se reclasifica 209 → 208 sólo si la VENTA lo dejó pendiente, y eso se
   * LEE de su póliza (ver `reclasificacionIva`). Antes se deducía del método de
   * pago —PPD sí, PUE no—, que sólo acierta cuando la venta la asentó NEXO: una
   * venta migrada PUE que el sistema anterior abonó a 209 se quedaba ahí para
   * siempre, con la declaración corta y la póliza cuadrada. */
  const metodoPago = (String(c.xml || '').match(/MetodoPago\s*=\s*"([^"]+)"/)?.[1]
    || c.metodo_pago || '').toUpperCase();
  const rec = reclasificacionIva(
    await ivaPendienteDelCfdi(companyId, c.uuid, '209'), iva, metodoPago === 'PPD');
  if (rec.monto > 0) {
    const c208 = await cuentaPorAgrupador(companyId, '208.01');
    // La 209 es LA QUE USÓ LA VENTA (un catálogo migrado puede tener varias); si no
    // se pudo leer, la del agrupador.
    const c209 = rec.accountId ? { id: rec.accountId } : await cuentaPorAgrupador(companyId, '209.01');
    if (!c208 || !c209) return { error: 'falta cuenta de IVA (208.01 / 209.01)' };
    lineas.push(...lineasIvaCobro(c209, c208, rec.monto, c.uuid));
  }
  try {
    const pol = await crearPoliza(companyId, {
      tipo: 'INGRESO', fecha: String(c.fecha_emision).slice(0, 10),
      concepto: `Cobro ${folioTxt} · ${(c.nombre_receptor || c.rfc_receptor || '').toString().slice(0, 80)}`.trim(),
      origen: 'BANCO', origen_uuid: `COBROPUE:${c.uuid}`, regla: 'cobro_pue_v1', lineas,
    }, userId);
    return { ok: true, folio: pol.folio };
  } catch (e: any) {
    if (e?.code === '23505' || /ya existe una p[oó]liza con ese UUID/i.test(e?.message || '')) return { error: 'esta factura ya tiene su cobro' };
    return { error: (e?.message || 'no se pudo contabilizar el cobro').toString().slice(0, 140) };
  }
}

/**
 * Genera en BLOQUE los COBROS de las ventas PUE del mes que YA tienen su venta
 * (devengo) pero aún NO su cobro. Sólo PUE: las PPD se cobran con su complemento
 * (REP) en generarCobrosPagosDelMes, para no cobrar algo que aún no se paga.
 */
export async function generarCobrosPueDelMes(
  companyId: string, anio: number, mes: number, userId?: string,
): Promise<{ creadas: number; omitidas: Array<{ folio: string; motivo: string }> }> {
  const r = await query<any>(
    `SELECT c.uuid, c.serie, c.folio, c.metodo_pago, c.xml
       FROM cfdi_recibidos c
      WHERE c.company_id=$1 AND c.direccion='emitidos' AND c.tipo_comprobante='I'
        AND (c.estado_sat IS NULL OR c.estado_sat <> 'Cancelado')
        AND c.fecha_emision::date BETWEEN $2 AND $3
        AND ${cfdiYaContabilizado('c')}
        AND NOT EXISTS (SELECT 1 FROM journal_entries e
                         WHERE e.company_id=c.company_id AND e.origen_uuid='COBROPUE:'||c.uuid)
      ORDER BY c.fecha_emision`,
    [companyId, iniDeMes(anio, mes), finDeMes(anio, mes)]);
  let creadas = 0;
  const omitidas: Array<{ folio: string; motivo: string }> = [];
  for (const c of r.rows) {
    const folioTxt = [c.serie, c.folio].filter(Boolean).join('-') || String(c.uuid).slice(0, 8);
    // PUE según el XML (la columna puede venir vacía); los PPD se dejan a su REP.
    const metodo = (String(c.xml || '').match(/MetodoPago\s*=\s*"([^"]+)"/)?.[1] || c.metodo_pago || '').toUpperCase();
    if (metodo && metodo !== 'PUE') { continue; }
    const rr = await generarCobroPue(companyId, c.uuid, userId);
    if ('ok' in rr) creadas++; else omitidas.push({ folio: folioTxt, motivo: rr.error });
  }
  return { creadas, omitidas };
}

/**
 * PAGO de una compra (espejo de generarCobroPue, del lado compras). Es el asiento de
 * la pestaña «Pago de compras», DISTINTO de la compra (devengo):
 *   Cargo  Proveedor (cuenta capturada o por RFC)   total
 *   Cargo  118.01 IVA acreditable                    iva
 *   Abono  Banco (102.01, o destino)                 total
 *   Abono  119.01 IVA por acreditar                  iva
 * Banco e IVA de las Asignaciones. Idempotente por PAGOPUE:uuid. Funciona también
 * con compras MIGRADAS (sin XML): el IVA sale de subtotal/total.
 */
export async function generarPagoPueDirecto(
  companyId: string, uuid: string, userId?: string,
  destino?: { accountId: string; etiqueta?: string },
): Promise<{ ok: true; folio: number } | { error: string }> {
  const c = (await query<any>(
    `SELECT uuid, serie, folio, TO_CHAR(fecha_emision,'YYYY-MM-DD') AS fecha_emision,
            subtotal, descuento, total, nombre_emisor, rfc_emisor, cuenta_contable, xml, tipo_comprobante
       FROM cfdi_recibidos WHERE company_id=$1 AND uuid=$2 AND direccion='recibidos' LIMIT 1`,
    [companyId, uuid])).rows[0];
  if (!c) return { error: 'no se encontró el CFDI' };
  if (c.tipo_comprobante && c.tipo_comprobante !== 'I') return { error: 'solo se paga una factura de ingreso (I)' };
  const total = round2(c.total);
  if (total <= 0) return { error: 'el CFDI no tiene importe' };
  const iva = c.xml ? round2(impuestosDeXml(String(c.xml)).trasladados)
    : (c.subtotal != null ? round2(total - (Number(c.subtotal) - Number(c.descuento || 0))) : 0);

  let bancoId: string; const etiquetaBanco = destino?.etiqueta || 'Banco';
  if (destino?.accountId) { bancoId = destino.accountId; }
  else {
    const b = await cuentaPorAgrupador(companyId, '102.01');
    if (!b) return { error: 'falta la cuenta de banco (agrupador 102.01)' };
    bancoId = b.id;
  }
  let provId: string;
  if (c.cuenta_contable) {
    const cc = await cuentaPorCodigo(companyId, String(c.cuenta_contable).trim());
    if (!cc || !cc.permite_movimientos) return { error: `la cuenta del proveedor ${c.cuenta_contable} no es válida` };
    provId = cc.id;
  } else {
    const prov = await resolverOCrearSubcuentaTercero(companyId, 'proveedor', c.rfc_emisor, c.nombre_emisor);
    if ('error' in prov) return { error: `proveedores: ${prov.error}` };
    provId = prov.id;
  }

  const folioTxt = [c.serie, c.folio].filter(Boolean).join('-') || String(c.uuid).slice(0, 8);
  const lineas: LineaPoliza[] = [
    { account_id: provId, cargo: total, concepto: 'Proveedores (pago)', uuid_cfdi: c.uuid, party_rfc: c.rfc_emisor },
    { account_id: bancoId, abono: total, concepto: `${etiquetaBanco} (pago)`, uuid_cfdi: c.uuid },
  ];
  /* Mismo criterio que el cobro, del lado compras: se LEE cuánto dejó pendiente la
   * compra en 119, en vez de reclasificar siempre. Una compra migrada que el
   * sistema anterior cargó directo a 118 (ya acreditable) se volvía a mover aquí:
   * 118 duplicado y 119 en negativo. Sin póliza de compra que leer se conserva lo
   * de antes —reclasificar—, porque la compra de NEXO siempre nace en 119. */
  const recP = reclasificacionIva(
    await ivaPendienteDelCfdi(companyId, c.uuid, '119'), iva, true);
  if (recP.monto > 0) {
    const c118 = await cuentaPorAgrupador(companyId, '118.01');
    const c119 = recP.accountId ? { id: recP.accountId } : await cuentaPorAgrupador(companyId, '119.01');
    if (!c118 || !c119) return { error: 'falta cuenta de IVA (118.01 / 119.01)' };
    lineas.push({ account_id: c118.id, cargo: recP.monto, concepto: 'IVA acreditable (pagado)', uuid_cfdi: c.uuid });
    lineas.push({ account_id: c119.id, abono: recP.monto, concepto: 'IVA por acreditar', uuid_cfdi: c.uuid });
  }
  try {
    const pol = await crearPoliza(companyId, {
      tipo: 'EGRESO', fecha: String(c.fecha_emision).slice(0, 10),
      concepto: `Pago ${folioTxt} · ${(c.nombre_emisor || c.rfc_emisor || '').toString().slice(0, 80)}`.trim(),
      origen: 'BANCO', origen_uuid: `PAGOPUE:${c.uuid}`, regla: 'pago_pue_v1', lineas,
    }, userId);
    return { ok: true, folio: pol.folio };
  } catch (e: any) {
    if (e?.code === '23505' || /ya existe una p[oó]liza con ese UUID/i.test(e?.message || '')) return { error: 'esta factura ya tiene su pago' };
    return { error: (e?.message || 'no se pudo contabilizar el pago').toString().slice(0, 140) };
  }
}

/** Genera en BLOQUE los PAGOS de las compras PUE del mes que tienen compra pero no pago. */
export async function generarPagosPueDirectoDelMes(
  companyId: string, anio: number, mes: number, userId?: string,
): Promise<{ creadas: number; omitidas: Array<{ folio: string; motivo: string }> }> {
  const r = await query<any>(
    `SELECT c.uuid, c.serie, c.folio, c.metodo_pago, c.xml
       FROM cfdi_recibidos c
      WHERE c.company_id=$1 AND c.direccion='recibidos' AND c.tipo_comprobante='I'
        AND (c.estado_sat IS NULL OR c.estado_sat <> 'Cancelado')
        AND c.fecha_emision::date BETWEEN $2 AND $3
        AND ${cfdiYaContabilizado('c')}
        AND NOT EXISTS (SELECT 1 FROM journal_entries e
                         WHERE e.company_id=c.company_id AND e.origen_uuid='PAGOPUE:'||c.uuid)
      ORDER BY c.fecha_emision`,
    [companyId, iniDeMes(anio, mes), finDeMes(anio, mes)]);
  let creadas = 0;
  const omitidas: Array<{ folio: string; motivo: string }> = [];
  for (const c of r.rows) {
    const folioTxt = [c.serie, c.folio].filter(Boolean).join('-') || String(c.uuid).slice(0, 8);
    const metodo = (String(c.xml || '').match(/MetodoPago\s*=\s*"([^"]+)"/)?.[1] || c.metodo_pago || '').toUpperCase();
    if (metodo && metodo !== 'PUE') { continue; }
    const rr = await generarPagoPueDirecto(companyId, c.uuid, userId);
    if ('ok' in rr) creadas++; else omitidas.push({ folio: folioTxt, motivo: rr.error });
  }
  return { creadas, omitidas };
}

/**
 * Genera en BLOQUE las pólizas de pago de las compras PUE del mes, ruteando por la
 * FORMA DE PAGO del CFDI para llevar control de bancos:
 *   · modo 'todo-banco'   → todo al banco elegido (102-xx).
 *   · modo 'caja-y-banco' → el EFECTIVO (forma 01) a CAJA (101) y el resto
 *     (transferencia 03, tarjeta 04/28, etc.) al banco elegido.
 * Asiento por factura (el mismo de `generarPagoPue`): Cargo proveedor + Cargo 118.01
 * IVA acreditable pagado / Abono caja|banco + Abono 119.01 IVA por acreditar. Es la
 * póliza de DIARIO que cancela el pasivo de la compra PUE. Idempotente (PAGOPUE:uuid).
 */
export async function generarPagosPueMasivo(
  companyId: string, anio: number, mes: number,
  opts: { modo: 'todo-banco' | 'caja-y-banco'; bancoCuentaId?: string; asignaciones?: Record<string, string> },
  userId?: string,
): Promise<{ creadas: number; enCaja: number; enBanco: number; omitidas: Array<{ folio: string; motivo: string }> }> {
  const pend = await pagosPuePendientes(companyId, anio, mes);
  let creadas = 0, enCaja = 0, enBanco = 0;
  const omitidas: Array<{ folio: string; motivo: string }> = [];

  // Cuenta de CAJA (101) una sola vez, sólo si se separa el efectivo.
  const cajaCuenta = opts.modo === 'caja-y-banco'
    ? await cuentaPorAgrupadores(companyId, ['101.01', '101.02', '101'])
    : null;

  for (const p of pend) {
    const esEfectivo = String((p as any).formaPago || '') === '01';
    if (opts.modo === 'caja-y-banco' && esEfectivo) {
      if (!cajaCuenta) { omitidas.push({ folio: p.folio, motivo: 'falta la cuenta de CAJA (agrupador 101) para contabilizar el efectivo' }); continue; }
      const r = await generarPagoPue(companyId, p.uuid, '', userId, { accountId: cajaCuenta.id, etiqueta: 'Caja' });
      if ('ok' in r) { creadas++; enCaja++; } else omitidas.push({ folio: p.folio, motivo: r.error });
    } else {
      const bancoId = opts.asignaciones?.[p.uuid] || opts.bancoCuentaId;
      if (!bancoId) { omitidas.push({ folio: p.folio, motivo: 'no se eligió el banco para transferencias/tarjetas' }); continue; }
      const r = await generarPagoPue(companyId, p.uuid, bancoId, userId);
      if ('ok' in r) { creadas++; enBanco++; } else omitidas.push({ folio: p.folio, motivo: r.error });
    }
  }
  return { creadas, enCaja, enBanco, omitidas };
}

/**
 * Pólizas que tocan la CUENTA DE CUADRE (MIG-TEMPORAL): entraron con un ajuste
 * porque no cuadraban de origen (migración), y hay que corregirlas a mano. Del
 * periodo (o todo el año si mes = 0/omitido). Devuelve folio + el ajuste que
 * quedó en la cuenta de cuadre, para listarlas y abrirlas desde Pólizas.
 */
export async function polizasConCuadre(companyId: string, anio?: number, mes?: number) {
  // anio 0/null = TODOS los ejercicios (el aviso en Pólizas lista todas las
  // pendientes, no sólo las del periodo en pantalla). mes 0/null = todo el año.
  const r = await query<any>(
    `SELECT e.id, e.folio, e.tipo, TO_CHAR(e.fecha,'YYYY-MM-DD') AS fecha, e.concepto,
            EXTRACT(YEAR FROM e.fecha)::int AS anio, EXTRACT(MONTH FROM e.fecha)::int AS mes,
            COALESCE(SUM(l.cargo - l.abono), 0)::float AS ajuste
       FROM journal_entries e
       JOIN journal_lines l ON l.entry_id = e.id
       JOIN accounting_accounts a ON a.id = l.account_id
      WHERE e.company_id=$1 AND a.codigo='MIG-TEMPORAL'
        AND ($2::int IS NULL OR $2 = 0 OR EXTRACT(YEAR FROM e.fecha)=$2)
        AND ($3::int IS NULL OR $3 = 0 OR EXTRACT(MONTH FROM e.fecha)=$3)
      GROUP BY e.id, e.folio, e.tipo, e.fecha, e.concepto
      ORDER BY e.fecha, e.folio`,
    [companyId, anio ?? null, mes ?? null]);
  return r.rows.map((x: any) => ({
    id: x.id, folio: x.folio, tipo: x.tipo, fecha: x.fecha,
    anio: x.anio, mes: x.mes, concepto: x.concepto, ajuste: round2(x.ajuste),
  }));
}

/**
 * El ASIENTO CONTABLE de un CFDI: todas las pólizas que lo tocan (su compra y su
 * pago, sea por complemento, conciliación o PUE), con sus partidas. Sirve para
 * ver, desde el comprobante, cómo quedó contabilizado. Se ligan por `origen_uuid`
 * (la compra) y por `uuid_cfdi` en las partidas (los pagos referencian el CFDI).
 */
export async function asientoPorUuid(companyId: string, uuid: string) {
  const c = (await query<any>(
    `SELECT uuid, serie, folio, total, moneda, metodo_pago, nombre_emisor, rfc_emisor, tipo_comprobante, direccion,
            TO_CHAR(fecha_emision,'YYYY-MM-DD') AS fecha
       FROM cfdi_recibidos WHERE company_id=$1 AND uuid=$2 LIMIT 1`, [companyId, uuid])).rows[0];

  /* El COBRO o PAGO por complemento se contabiliza con el UUID DEL COMPLEMENTO,
   * no con el de la factura, así que buscando sólo por el de la factura nunca
   * aparecía: el ojo de «Cobro de ventas» enseñaba la póliza de la VENTA —la
   * misma que ya se ve en Ventas— y el cobro parecía no existir. Se resuelven
   * primero los complementos que amparan esta factura y se buscan todos juntos. */
  const claves = [uuid, ...(c ? await repsQueAmparan(
    companyId, uuid, c.direccion === 'emitidos' ? 'emitidos' : 'recibidos') : [])];

  // Busca la póliza por las MISMAS 3 vías que `cfdiYaContabilizado` (el que marca
  // «codificada»): (1) origen_uuid, (2) renglón etiquetado uuid_cfdi, (3) enlace de
  // respaldo journal_entry_cfdi. Antes faltaba la 3ª → la lista decía «codificada»
  // pero el ojo decía «sin póliza» (desajuste en respaldos CPQ/CTLK).
  const ents = (await query<any>(
    `SELECT e.id, e.folio, TO_CHAR(e.fecha,'YYYY-MM-DD') AS fecha, e.concepto, e.regla, e.tipo, e.origen_uuid
       FROM journal_entries e
      WHERE e.company_id=$1 AND ${polizaDeCfdi('e', '= ANY($2::text[])')}
      ORDER BY e.fecha, e.folio`, [companyId, claves])).rows;

  const ids = ents.map((e) => e.id);
  const lineas = ids.length ? (await query<any>(
    `SELECT l.entry_id, l.cargo::float AS cargo, l.abono::float AS abono, l.concepto,
            a.codigo, a.nombre
       FROM journal_lines l JOIN accounting_accounts a ON a.id=l.account_id
      WHERE l.entry_id = ANY($1::uuid[])
      ORDER BY (l.cargo IS NULL), a.codigo`, [ids])).rows : [];

  const asientos = ents.map((e) => ({
    id: e.id, folio: e.folio, fecha: e.fecha, concepto: e.concepto, regla: e.regla, tipo: e.tipo,
    lineas: lineas.filter((l) => l.entry_id === e.id)
      .map((l) => ({ codigo: l.codigo, nombre: l.nombre, concepto: l.concepto, cargo: l.cargo, abono: l.abono })),
  }));

  // ¿Ya se pagó? PUE con su póliza PAGOPUE, o un pago (por banco/complemento) que
  // abona una cuenta 102 referenciando este CFDI.
  const pagadaPue = ents.some((e) => e.origen_uuid === `PAGOPUE:${uuid}`);
  const pagadaBanco = asientos.some((a) =>
    a.regla !== 'compras_cfdi_v1' && a.lineas.some((l: any) => /^102/.test(l.codigo || '') && Number(l.abono) > 0));
  const esRecibido = (c?.direccion || '') === 'recibidos';
  // PPD recibido: su complemento (REP) se contabiliza con el UUID del complemento,
  // no con el de la factura, así que `pagadaBanco` no lo ve. Lo detectamos aparte
  // para no volver a ofrecer el pago manual de algo que ya quedó pagado por el REP.
  const pagadaComplemento = esRecibido && (c?.metodo_pago || '') === 'PPD' && c?.tipo_comprobante === 'I'
    ? await pagadaPorComplemento(companyId, uuid) : false;

  return {
    comprobante: c ? {
      uuid: c.uuid, folio: [c.serie, c.folio].filter(Boolean).join('-') || String(c.uuid).slice(0, 8),
      proveedor: c.nombre_emisor || c.rfc_emisor || '', rfc: c.rfc_emisor,
      total: round2(c.total), moneda: c.moneda || 'MXN', metodoPago: c.metodo_pago, fecha: c.fecha,
    } : null,
    asientos,
    tieneCompra: ents.some((e) => e.origen_uuid === uuid),
    esRecibido,
    esPue: (c?.metodo_pago || '') === 'PUE',
    yaPagada: pagadaPue || pagadaBanco || pagadaComplemento,
  };
}

/**
 * Póliza MANUAL — cargos y abonos capturados a mano, con CUALQUIER cuenta del
 * catálogo (a diferencia de ventas/compras/nómina, que sólo tocan sus cuentas).
 * Cuadra o no se guarda: se valida Σcargo = Σabono antes de asentar, y la base
 * lo revalida al COMMIT. El UUID es opcional; si se pone, liga la póliza a un CFDI.
 */
export async function crearPolizaManual(
  companyId: string,
  d: {
    tipo?: 'INGRESO' | 'EGRESO' | 'DIARIO';
    fecha: string; concepto?: string; uuid?: string | null;
    lineas: Array<{ codigo: string; cargo?: number; abono?: number; concepto?: string; party_rfc?: string | null }>;
  },
  userId?: string
) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d.fecha || ''))) {
    throw new Error('La fecha debe venir como AAAA-MM-DD.');
  }
  const filas = (d.lineas || []).filter((l) => l && l.codigo && (round2(l.cargo) !== 0 || round2(l.abono) !== 0));
  if (filas.length < 2) throw new Error('Una póliza necesita al menos dos partidas con importe.');

  const lineas: LineaPoliza[] = [];
  let sumaCargo = 0, sumaAbono = 0;
  for (const l of filas) {
    const cargo = round2(l.cargo), abono = round2(l.abono);
    if (cargo !== 0 && abono !== 0) throw new Error(`La cuenta ${l.codigo} no puede llevar cargo y abono a la vez.`);
    const cuenta = await cuentaPorCodigo(companyId, String(l.codigo).trim());
    if (!cuenta) throw new Error(`La cuenta ${l.codigo} no está en el catálogo.`);
    if (!cuenta.permite_movimientos) throw new Error(`La cuenta ${l.codigo} es de agrupación (tiene subcuentas): no admite movimientos.`);
    sumaCargo = round2(sumaCargo + cargo);
    sumaAbono = round2(sumaAbono + abono);
    lineas.push({
      account_id: cuenta.id, cargo, abono,
      concepto: (l.concepto || d.concepto || '').toString().slice(0, 200) || undefined,
      uuid_cfdi: d.uuid || null, party_rfc: l.party_rfc || null,
    });
  }
  // Sin tope de signo: con pólizas de ajuste, Σcargo puede ser ≤ 0; el cuadre y las ≥2 partidas bastan.
  if (sumaCargo === 0 && sumaAbono === 0 && filas.length < 2) throw new Error('La póliza no tiene importes.');
  if (sumaCargo !== sumaAbono) {
    throw new Error(`No cuadra: cargos ${sumaCargo.toFixed(2)} ≠ abonos ${sumaAbono.toFixed(2)} (diferencia ${(sumaCargo - sumaAbono).toFixed(2)}).`);
  }
  if (d.uuid) {
    const dup = await query('SELECT 1 FROM journal_entries WHERE company_id=$1 AND origen_uuid=$2 LIMIT 1', [companyId, d.uuid]);
    if ((dup.rowCount || 0) > 0) throw new Error('Ya existe una póliza con ese UUID.');
  }

  const poliza = await crearPoliza(companyId, {
    tipo: d.tipo || 'DIARIO', fecha: d.fecha, concepto: d.concepto || 'Póliza manual',
    origen: 'MANUAL', origen_uuid: d.uuid || null, regla: 'manual', lineas,
  }, userId);
  return { ...poliza, sumaCargo, sumaAbono };
}

/**
 * Edita las partidas (y el encabezado) de una póliza, del origen que sea. Se
 * reemplazan TODAS las partidas por las nuevas; útil para corregir a mano una
 * póliza automática que quedó con la cuenta equivocada. Cuadra o no se guarda.
 */
export async function editarPoliza(
  companyId: string, id: string,
  d: { fecha?: string; concepto?: string; lineas: Array<{ codigo: string; cargo?: number; abono?: number; concepto?: string }> }
) {
  const filas = (d.lineas || []).filter((l) => l && l.codigo && (round2(l.cargo) !== 0 || round2(l.abono) !== 0));
  if (filas.length < 2) throw new Error('Una póliza necesita al menos dos partidas con importe.');

  const nuevas: Array<{ account_id: string; cargo: number; abono: number; concepto: string | null }> = [];
  let sumaCargo = 0, sumaAbono = 0;
  for (const l of filas) {
    const cargo = round2(l.cargo), abono = round2(l.abono);
    if (cargo !== 0 && abono !== 0) throw new Error(`La cuenta ${l.codigo} no puede llevar cargo y abono a la vez.`);
    const cuenta = await cuentaPorCodigo(companyId, String(l.codigo).trim());
    if (!cuenta) throw new Error(`La cuenta ${l.codigo} no está en el catálogo.`);
    if (!cuenta.permite_movimientos) throw new Error(`La cuenta ${l.codigo} es de agrupación: no admite movimientos.`);
    sumaCargo = round2(sumaCargo + cargo); sumaAbono = round2(sumaAbono + abono);
    nuevas.push({ account_id: cuenta.id, cargo, abono, concepto: (l.concepto || d.concepto || '').toString().slice(0, 200) || null });
  }
  // Sin tope de signo: con pólizas de ajuste, Σcargo puede ser ≤ 0; el cuadre y las ≥2 partidas bastan.
  if (sumaCargo === 0 && sumaAbono === 0 && filas.length < 2) throw new Error('La póliza no tiene importes.');
  if (sumaCargo !== sumaAbono) throw new Error(`No cuadra: cargos ${sumaCargo.toFixed(2)} ≠ abonos ${sumaAbono.toFixed(2)}.`);

  return transaction(async (client) => {
    const own = await client.query<any>(
      `SELECT origen_uuid FROM journal_entries WHERE company_id=$1 AND id=$2`, [companyId, id]);
    if (own.rows.length === 0) throw new Error('No se encontró la póliza.');
    const origen = own.rows[0].origen_uuid || null;
    // A la dimensión `uuid_cfdi` (VARCHAR(40)) sólo va un UUID de CFDI REAL. Las
    // pólizas de banco/pago usan una clave con prefijo como origen_uuid
    // ('BANCO:uuid', 'PAGOPUE:uuid'): NO es un CFDI y además se pasa de 40 (era el
    // «value too long for character varying(40)» al editar una póliza conciliada).
    const RX_UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
    const uuid = origen && RX_UUID.test(origen) ? origen : null;

    const fechaValida = d.fecha && /^\d{4}-\d{2}-\d{2}$/.test(d.fecha) ? d.fecha : null;
    if (fechaValida || d.concepto !== undefined) {
      await client.query(
        `UPDATE journal_entries SET fecha = COALESCE($3, fecha), concepto = COALESCE($4, concepto)
          WHERE id=$1 AND company_id=$2`,
        [id, companyId, fechaValida, d.concepto ?? null]);
    }
    await client.query(`DELETE FROM journal_lines WHERE entry_id=$1`, [id]);
    let orden = 1;
    for (const l of nuevas) {
      await client.query(
        `INSERT INTO journal_lines (entry_id, orden, account_id, cargo, abono, concepto, uuid_cfdi)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [id, orden++, l.account_id, l.cargo, l.abono, l.concepto, uuid]);
    }
    return { id, sumaCargo, sumaAbono };
  });
}

/** Borra UNA póliza (encabezado + partidas), sea cual sea su origen. */
export async function borrarPoliza(companyId: string, id: string): Promise<boolean> {
  return transaction(async (client) => {
    const own = await client.query(
      `SELECT 1 FROM journal_entries WHERE company_id=$1 AND id=$2`, [companyId, id]);
    if (own.rows.length === 0) return false;
    await client.query(`DELETE FROM journal_lines WHERE entry_id=$1`, [id]);
    await client.query(`DELETE FROM journal_entries WHERE id=$1 AND company_id=$2`, [id, companyId]);
    return true;
  });
}

/** Las pólizas del mes, con sus partidas, para revisarlas. */
/**
 * FORZAR RECODIFICACIÓN del mes (ignorar enlaces de respaldo).
 *
 * Caso real: un CFDI del periodo sale «codificado» porque tiene un enlace de
 * respaldo (`journal_entry_cfdi`) a una póliza de OTRO periodo (p. ej. un respaldo
 * viejo o un emparejamiento que no corresponde), pero NO tiene su propia póliza de
 * devengo en el mes → el motor no lo re-genera y no aparece en el Libro diario del
 * mes. Esto DESLIGA ese respaldo SÓLO para los CFDI del periodo que NO tienen
 * póliza real (ni `origen_uuid`, ni renglón `uuid_cfdi` fuera de banco), y luego
 * corre el motor para que se asienten en el mes. No borra ninguna póliza existente
 * (sólo la fila de enlace); los respaldos legítimos del mismo mes no se tocan
 * porque ésos SÍ tienen su póliza.
 */
export async function recodificarPeriodo(
  companyId: string, anio: number, mes: number, modo: 'ventas' | 'compras', userId?: string,
): Promise<{ desligados: number; creadas: number; omitidas: Array<{ folio: string; motivo: string }> }> {
  const direccion = modo === 'ventas' ? 'emitidos' : 'recibidos';
  const soloBackup = await query<any>(
    `SELECT c.uuid
       FROM cfdi_recibidos c
      WHERE c.company_id=$1 AND c.direccion=$2 AND c.tipo_comprobante='I'
        AND c.fecha_emision::date BETWEEN $3 AND $4
        AND EXISTS (SELECT 1 FROM journal_entry_cfdi jec WHERE jec.company_id=c.company_id AND jec.uuid=c.uuid)
        AND NOT EXISTS (SELECT 1 FROM journal_entries e WHERE e.company_id=c.company_id AND e.origen_uuid=c.uuid)
        AND NOT EXISTS (SELECT 1 FROM journal_lines jl JOIN journal_entries je ON je.id=jl.entry_id
                         WHERE je.company_id=c.company_id AND jl.uuid_cfdi=c.uuid AND je.origen <> 'BANCO')`,
    [companyId, direccion, iniDeMes(anio, mes), finDeMes(anio, mes)]);
  const uuids = soloBackup.rows.map((r) => r.uuid);
  let desligados = 0;
  if (uuids.length) {
    const del = await query(
      `DELETE FROM journal_entry_cfdi WHERE company_id=$1 AND uuid = ANY($2::text[])`,
      [companyId, uuids]);
    desligados = del.rowCount || 0;
  }
  const r = modo === 'ventas'
    ? await generarVentasDelMes(companyId, anio, mes, userId)
    : await generarComprasDelMes(companyId, anio, mes, userId);
  return { desligados, creadas: r.creadas, omitidas: r.omitidas };
}

export async function listarPolizas(companyId: string, anio: number, mes: number) {
  // mes 0 (o fuera de 1..12) = TODO EL AÑO: el usuario ve el libro diario completo.
  const anioValido = mes >= 1 && mes <= 12;
  const desde = anioValido ? iniDeMes(anio, mes) : `${anio}-01-01`;
  const hasta = anioValido ? finDeMes(anio, mes) : `${anio}-12-31`;
  const r = await query<any>(
    `SELECT e.id, e.folio, e.tipo, e.fecha, e.concepto, e.estado, e.origen, e.regla, e.origen_uuid,
            COALESCE(json_agg(json_build_object(
              'codigo', a.codigo, 'nombre', a.nombre,
              'cargo', l.cargo, 'abono', l.abono, 'concepto', l.concepto
            ) ORDER BY l.orden) FILTER (WHERE l.id IS NOT NULL), '[]') AS lineas
       FROM journal_entries e
       LEFT JOIN journal_lines l ON l.entry_id = e.id
       LEFT JOIN accounting_accounts a ON a.id = l.account_id
      WHERE e.company_id=$1 AND e.fecha BETWEEN $2 AND $3
      GROUP BY e.id
      ORDER BY e.fecha, e.folio`,
    [companyId, desde, hasta]);
  return r.rows;
}

/**
 * Borra las pólizas de ORIGEN CFDI del mes. Es una comodidad de arranque: durante
 * el afinado de la regla hace falta re-generar. No toca las manuales ni las de
 * otros orígenes. (Cuando esto sea producción, se sustituye por reversa.)
 */
export async function borrarVentasDelMes(companyId: string, anio: number, mes: number): Promise<number> {
  const r = await query(
    `DELETE FROM journal_entries
      WHERE company_id=$1 AND origen='CFDI' AND fecha BETWEEN $2 AND $3`,
    [companyId, iniDeMes(anio, mes), finDeMes(anio, mes)]);
  return r.rowCount || 0;
}

/* ═══════════════════════════════════════════════════════════════════════════
   DESCONTABILIZAR EL MES — deshacer SÓLO las pólizas que generó el motor
   ───────────────────────────────────────────────────────────────────────────
   Para cuando el motor duplicó (p. ej. octubre: se corrió "Compras" sobre CFDI que
   ya venían de un respaldo). Borra las pólizas AUTOMÁTICAS del mes, por tipo, y NO
   toca las importadas (CTLK/CPQ, origen MANUAL), las manuales, la apertura ni las de
   conciliación bancaria (origen BANCO/regla conciliacion_*, que se deshacen desde su
   pantalla por estar ligadas al movimiento). Tras descontabilizar hay que reconstruir
   la balanza del mes (Pólizas → "desde pólizas") para que los saldos reflejen el borrado.
*/
const COND_DESCONTAB: Record<string, string> = {
  // Motor de CFDI: ventas/compras y sus cobros/pagos por complemento.
  ventas:  `origen='CFDI' AND regla LIKE 'ventas\\_%' ESCAPE '\\'`,
  cobros:  `origen='CFDI' AND regla LIKE 'cobro\\_%' ESCAPE '\\'`,
  compras: `origen='CFDI' AND regla LIKE 'compras\\_%' ESCAPE '\\'`,
  pagos:   `origen='CFDI' AND regla LIKE 'pago\\_cfdi%' ESCAPE '\\'`,
  // Contado (PUE) y depreciación: generados por el motor, no por el banco. PUE abarca el
  // PAGO de las compras PUE y el COBRO de las ventas PUE (ambos cancelan su pasivo/activo).
  // Cada LIKE lleva su propio ESCAPE: en Postgres ESCAPE va PEGADO a su LIKE, no tras un
  // paréntesis (si no, da «syntax error at or near ESCAPE»).
  pue:          `(regla LIKE 'pago\\_pue%' ESCAPE '\\' OR regla LIKE 'cobro\\_pue%' ESCAPE '\\')`,
  depreciacion: `origen='DEPRECIACION'`,
  // Nómina recibida (CFDI tipo N que te pagan): por si se clasificó de más y hay que rehacerla.
  nomina_recibida: `regla = 'nomina_recibida_v1'`,
};
export type TipoDescontab = keyof typeof COND_DESCONTAB;

export async function descontabilizarMes(
  companyId: string, anio: number, mes: number, tipos?: TipoDescontab[],
): Promise<{ borradas: number; porTipo: Record<string, number> }> {
  const quiere = (tipos && tipos.length ? tipos : (Object.keys(COND_DESCONTAB) as TipoDescontab[]))
    .filter((t) => COND_DESCONTAB[t]);
  const desde = iniDeMes(anio, mes), hasta = finDeMes(anio, mes);
  const porTipo: Record<string, number> = {};
  let borradas = 0;
  await transaction(async (client) => {
    for (const t of quiere) {
      const ids = (await client.query<any>(
        `SELECT id FROM journal_entries
          WHERE company_id=$1 AND fecha BETWEEN $2 AND $3 AND (${COND_DESCONTAB[t]})`,
        [companyId, desde, hasta])).rows.map((r: any) => r.id);
      porTipo[t] = ids.length;
      if (!ids.length) continue;
      // Partidas primero (el trigger de cuadre tolera la póliza sin renglones), luego
      // el encabezado. El UNIQUE de origen_uuid queda libre para re-generar limpio.
      await client.query(`DELETE FROM journal_lines WHERE entry_id = ANY($1::uuid[])`, [ids]);
      await client.query(`DELETE FROM journal_entries WHERE id = ANY($1::uuid[]) AND company_id=$2`, [ids, companyId]);
      borradas += ids.length;
    }
  });
  return { borradas, porTipo };
}

/* ── "Todo el año" ──────────────────────────────────────────────────────────
 * Recorre los meses y suma. Del año EN CURSO sólo hasta el mes actual (los meses
 * que aún no pasan no traen comprobantes); de años pasados, los 12. No duplica:
 * cada mes es idempotente por sí mismo. */
function mesesDelAnio(anio: number): number[] {
  const hoy = new Date();
  const ultimo = anio >= hoy.getFullYear() ? hoy.getMonth() + 1 : 12;
  return Array.from({ length: ultimo }, (_, i) => i + 1);
}
type ResultadoGen = { creadas: number; omitidas: Array<{ folio: string; motivo: string }> };
async function porTodoElAnio(
  anio: number, gen: (mes: number) => Promise<ResultadoGen>,
): Promise<ResultadoGen & { porMes: Array<{ mes: number; creadas: number }> }> {
  let creadas = 0;
  const omitidas: Array<{ folio: string; motivo: string }> = [];
  const porMes: Array<{ mes: number; creadas: number }> = [];
  for (const mes of mesesDelAnio(anio)) {
    const r = await gen(mes);
    creadas += r.creadas;
    for (const o of r.omitidas) omitidas.push({ folio: `${String(mes).padStart(2, '0')}·${o.folio}`, motivo: o.motivo });
    porMes.push({ mes, creadas: r.creadas });
  }
  return { creadas, omitidas, porMes };
}
export const generarVentasDelAnio = (companyId: string, anio: number, userId?: string) =>
  porTodoElAnio(anio, (mes) => generarVentasDelMes(companyId, anio, mes, userId));
export const generarComprasDelAnio = (companyId: string, anio: number, userId?: string) =>
  porTodoElAnio(anio, (mes) => generarComprasDelMes(companyId, anio, mes, userId));
export const generarCobrosPagosDelAnio = (companyId: string, anio: number, userId?: string, direccion?: 'cobros' | 'pagos') =>
  porTodoElAnio(anio, (mes) => generarCobrosPagosDelMes(companyId, anio, mes, userId, undefined, direccion));
