/**
 * facturacion-usuarios.service — cobro POR USUARIO (modelo nuevo).
 *
 *   Renta del mes = precio_usuario × usuarios facturables (sin checador)
 *                 + (timbres del mes por arriba de los incluidos) × timbre_extra
 *
 * Prepago: la lista se genera el día 30; a quien entró después del día 1 se le
 * prorratea el primer mes (por días). El conteo de timbres sale de `stamp_usage`
 * (lo que NEXO timbró vía SW). Config editable por el super admin (sube por INPC).
 */
import { query } from '../../config/database';
import { OPERATIVA } from '../admin/empresa-pausa.service';
import { NotFoundError, ConflictError, ValidationError } from '../../middleware/errorHandler';
import logger from '../../middleware/logger';
import { getEmisoraComoPlatform, getPlatformCompany, upsertPlatformCustomer, upsertPlatformProduct } from './issue-invoice.service';
import * as invoicesService from '../invoices/invoices.service';
import * as pacService from '../pac/pac.service';
import * as paymentsService from '../payments/payments.service';

export interface FacturacionConfig {
  precioUsuario: number;
  timbresIncluidos: number;        // base (1 usuario)
  timbreExtra: number;             // base (1 usuario)
  timbresPorUsuario: number;       // +incluidos por cada usuario adicional
  timbreExtraPorUsuario: number;   // +$ del timbre extra por cada usuario adicional
}

/**
 * RFC de AMBIENTES DE PRUEBA / dueño / demo: NO se cobran (se muestran aparte con
 * $0). Son temporales hasta que se eliminen. (Distinto del par de «no bloqueo» de
 * login; aquí es sólo facturación.)
 */
export const RFCS_SIN_COBRO = [
  'GHC1707275Y0', 'AABA020418BW2',
  // FAMC800303RN4 (CARLOS ERNESTO FRANCO) salió de la lista: es el ÚNICO cliente de
  // HCGM con usuario propio, así que SÍ se cobra (cobro por usuario). Las demás
  // empresas del grupo no tienen usuarios → quedan «sin usuarios», no se facturan.
  'LOGJ9010071V0',  // JESSICA LOPEZ GONZALEZ — alta en pruebas
  'IAGD860819MP3',  // DAVID ISLAS GUERRERO   — alta en pruebas
  'VIGE6601128E1',  // EDGAR VILLAGRAN GARCIA — parte de GRUPO HCGM, a pruebas (sin cobro)
  /* Cuenta de DEMOSTRACIÓN para presentaciones (demofac@demo.com), creada con
   * scripts/crear-usuario-demo.js. No es un cliente: no se cobra. Se puso aquí
   * —y no en `billing_exempt`— porque un CHECK de la base reserva esa bandera a
   * dos RFC del grupo, y esta lista es justamente la de «ambientes de prueba /
   * dueño / demo». */
  'XAXX010101000',  // DEMOSTRACIÓN GDM NEXO — cuenta de presentación
  /* Demo para APRENDER Producción (scripts/demo-produccion.js, 29/12/2026). RFC inventado;
   * la empresa se borra al terminar la prueba. */
  'DPR261229AB1',   // DEMO PRODUCCIÓN GDM NEXO
];

const iso = (d: Date) => { const p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const r2 = (n: number) => Math.round(n * 100) / 100;
const primerDia = (input?: string) => { const b = input ? new Date(input + 'T00:00:00') : new Date(); return { anio: b.getFullYear(), mes: b.getMonth() }; };

/* ── PRECIO POR USUARIO: uno solo, el de la config ───────────────────────────
 * Hubo un calendario de precio de introducción (decidido el 13/10/2026): $750
 * para quien contrató en 2026, $1,000 para los de 2027 y brinco de todos el
 * 01/04/2027. Se QUITÓ el 08/12/2026: la lista subió a **$1,000** y aplica a
 * todas las empresas desde el siguiente corte, nuevas y actuales.
 * Lo ya facturado no se mueve: cada renglón de `facturacion_mensual` guarda el
 * precio con el que se cobró. Un despacho con precio propio negociado sigue
 * mandando sobre el global. */

/* ── Config ── */
export async function getConfig(): Promise<FacturacionConfig> {
  const r = await query<any>(`SELECT precio_usuario_mxn, timbres_incluidos, timbre_extra_mxn, timbres_por_usuario, timbre_extra_por_usuario FROM facturacion_config WHERE id = 1`);
  const row = r.rows[0] || {};
  return {
    precioUsuario: Number(row.precio_usuario_mxn ?? 1000),
    timbresIncluidos: Number(row.timbres_incluidos ?? 1000),
    timbreExtra: Number(row.timbre_extra_mxn ?? 1.30),
    timbresPorUsuario: Number(row.timbres_por_usuario ?? 250),
    timbreExtraPorUsuario: Number(row.timbre_extra_por_usuario ?? 0.20),
  };
}

/** Los precios que le tocan a una empresa: los de su despacho, o los globales.
 *  Cada campo NULL en el despacho hereda el valor global. */
type ConfigDespacho = FacturacionConfig;

/**
 * Mapa despacho_id → precios efectivos (overrides del despacho sobre el global).
 * Un campo NULL en el despacho hereda el valor global. Se precarga una vez por corrida
 * para no consultar por empresa.
 */
async function mapaPreciosDespacho(base: FacturacionConfig): Promise<Map<string, ConfigDespacho>> {
  const r = await query<any>(
    `SELECT id, precio_usuario_mxn, timbres_incluidos, timbre_extra_mxn, timbres_por_usuario, timbre_extra_por_usuario
       FROM despachos_contables WHERE deleted_at IS NULL`).catch(() => ({ rows: [] as any[] }));
  const m = new Map<string, ConfigDespacho>();
  for (const d of r.rows) {
    m.set(d.id, {
      precioUsuario:         d.precio_usuario_mxn       != null ? Number(d.precio_usuario_mxn)       : base.precioUsuario,
      timbresIncluidos:      d.timbres_incluidos        != null ? Number(d.timbres_incluidos)        : base.timbresIncluidos,
      timbreExtra:           d.timbre_extra_mxn         != null ? Number(d.timbre_extra_mxn)         : base.timbreExtra,
      timbresPorUsuario:     d.timbres_por_usuario      != null ? Number(d.timbres_por_usuario)      : base.timbresPorUsuario,
      timbreExtraPorUsuario: d.timbre_extra_por_usuario != null ? Number(d.timbre_extra_por_usuario) : base.timbreExtraPorUsuario,
    });
  }
  return m;
}
/** Precios de una empresa según su despacho (o el global si no tiene). */
function configDeEmpresa(mapa: Map<string, ConfigDespacho>, despachoId: string | null, base: FacturacionConfig): ConfigDespacho {
  return (despachoId && mapa.get(despachoId)) || { ...base };
}

export async function setConfig(d: Partial<FacturacionConfig>): Promise<FacturacionConfig> {
  const cur = await getConfig();
  const precio = d.precioUsuario ?? cur.precioUsuario;
  const incl = d.timbresIncluidos ?? cur.timbresIncluidos;
  const extra = d.timbreExtra ?? cur.timbreExtra;
  const inclPU = d.timbresPorUsuario ?? cur.timbresPorUsuario;
  const extraPU = d.timbreExtraPorUsuario ?? cur.timbreExtraPorUsuario;
  if ([precio, incl, extra, inclPU, extraPU].some((v) => v < 0)) throw new ValidationError('Los valores no pueden ser negativos.');
  await query(
    `INSERT INTO facturacion_config (id, precio_usuario_mxn, timbres_incluidos, timbre_extra_mxn, timbres_por_usuario, timbre_extra_por_usuario, updated_at)
     VALUES (1, $1, $2, $3, $4, $5, NOW())
     ON CONFLICT (id) DO UPDATE SET precio_usuario_mxn = $1, timbres_incluidos = $2, timbre_extra_mxn = $3, timbres_por_usuario = $4, timbre_extra_por_usuario = $5, updated_at = NOW()`,
    [precio, incl, extra, inclPU, extraPU]);
  return { precioUsuario: precio, timbresIncluidos: incl, timbreExtra: extra, timbresPorUsuario: inclPU, timbreExtraPorUsuario: extraPU };
}

/** Usuarios facturables de una empresa: activos, NO checador, NO super admin. */
async function usuariosFacturables(companyId: string): Promise<number> {
  const r = await query<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM users
      WHERE company_id = $1 AND is_active = TRUE AND deleted_at IS NULL
        AND role <> 'SUPER_ADMIN' AND COALESCE(work_group, '') <> 'CHECADOR'`,
    [companyId]);
  return Number(r.rows[0]?.n) || 0;
}

/**
 * Genera (o refresca) la lista de facturación del periodo. Idempotente: las
 * filas ya PAGADO/SUSPENDIDO no se tocan; las PENDIENTE se recalculan (por si
 * cambió el número de usuarios o los timbres).
 */
export async function generarLista(periodoInput?: string, userId?: string) {
  const { anio, mes } = primerDia(periodoInput);
  const periodo = iso(new Date(anio, mes, 1));
  const diasMes = new Date(anio, mes + 1, 0).getDate();
  const cfg = await getConfig();
  const mapaDesp = await mapaPreciosDespacho(cfg);

  const empresas = await query<any>(
    `SELECT c.id, c.rfc, c.business_name, c.created_at, c.prueba_inicio, ${DESPACHO_EFECTIVO} AS despacho_id,
            (SELECT MIN(sc.signed_at) FROM service_contracts sc WHERE sc.company_id = c.id) AS signed_at
       FROM companies c
      WHERE ${OPERATIVA('c')} AND c.is_active = TRUE
        AND COALESCE(c.billing_exempt, FALSE) = FALSE
        AND COALESCE(c.stamp_package_code, '') <> 'PKG_TRIAL'
        -- Ambientes de prueba / dueño / demo: no se cobran.
        AND UPPER(c.rfc) <> ALL($1::text[])
        -- Las altas de PRUEBA (72 h) NO se cobran hasta que FIRMAN el contrato.
        AND NOT (c.prueba_inicio IS NOT NULL
                 AND NOT EXISTS (SELECT 1 FROM service_contracts sc WHERE sc.company_id = c.id))`,
    [RFCS_SIN_COBRO]);

  let creadas = 0;
  for (const e of empresas.rows) {
    const ex = await query<{ status: string }>(`SELECT status FROM facturacion_mensual WHERE company_id = $1 AND periodo = $2`, [e.id, periodo]);
    if (ex.rows[0] && ex.rows[0].status !== 'PENDIENTE') continue;   // pagado/suspendido: no tocar

    const usuarios = await usuariosFacturables(e.id);

    // Prorrateo: desde que la empresa es FACTURABLE dentro de este mes. Para un
    // alta de prueba se cobra DESDE LA FIRMA (no los días gratis); para las demás,
    // desde su fecha de alta. Sólo prorratea si ese inicio cae después del día 1.
    const inicioCobro = (e.prueba_inicio && e.signed_at) ? new Date(e.signed_at) : new Date(e.created_at);
    let diasCobrados = diasMes, prorrateado = false;
    if (inicioCobro.getFullYear() === anio && inicioCobro.getMonth() === mes && inicioCobro.getDate() > 1) {
      diasCobrados = diasMes - inicioCobro.getDate() + 1;   // el día que se vuelve facturable se cobra
      prorrateado = true;
    }
    // Precios del despacho de la empresa (o el global si no tiene despacho).
    const cfgE = configDeEmpresa(mapaDesp, e.despacho_id, cfg);
    const precioU = cfgE.precioUsuario;
    const renta = r2(precioU * usuarios * (diasCobrados / diasMes));

    // Timbres del periodo (los de SW: stamp_usage tiene billing_period = 1.º de mes).
    const tR = await query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM stamp_usage WHERE company_id = $1 AND billing_period = $2`, [e.id, periodo]);
    const timbresUsados = Number(tR.rows[0]?.n) || 0;
    // Escalonado: los incluidos y el precio del timbre extra crecen con los usuarios.
    const nivel = Math.max(0, usuarios - 1);
    const incluidos = cfgE.timbresIncluidos + cfgE.timbresPorUsuario * nivel;
    const precioExtra = r2(cfgE.timbreExtra + cfgE.timbreExtraPorUsuario * nivel);
    const timbresExtra = Math.max(0, timbresUsados - incluidos);
    const extra = r2(timbresExtra * precioExtra);
    const total = r2(renta + extra);

    await query(
      `INSERT INTO facturacion_mensual
         (company_id, periodo, usuarios, dias_cobrados, dias_mes, prorrateado,
          precio_usuario_mxn, renta_mxn, timbres_usados, timbres_incluidos,
          timbres_extra, timbre_extra_mxn, extra_mxn, total_mxn, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'PENDIENTE')
       ON CONFLICT (company_id, periodo) DO UPDATE SET
         usuarios=EXCLUDED.usuarios, dias_cobrados=EXCLUDED.dias_cobrados, dias_mes=EXCLUDED.dias_mes,
         prorrateado=EXCLUDED.prorrateado, precio_usuario_mxn=EXCLUDED.precio_usuario_mxn, renta_mxn=EXCLUDED.renta_mxn,
         timbres_usados=EXCLUDED.timbres_usados, timbres_incluidos=EXCLUDED.timbres_incluidos,
         timbres_extra=EXCLUDED.timbres_extra, timbre_extra_mxn=EXCLUDED.timbre_extra_mxn,
         extra_mxn=EXCLUDED.extra_mxn, total_mxn=EXCLUDED.total_mxn
       WHERE facturacion_mensual.status = 'PENDIENTE'`,
      [e.id, periodo, usuarios, diasCobrados, diasMes, prorrateado, precioU, renta,
       timbresUsados, incluidos, timbresExtra, precioExtra, extra, total]);
    creadas++;
  }
  logger.info(`[facturacion] lista ${periodo}: ${creadas} empresas por ${userId || 'sistema'}`);
  return getLista(periodo);
}

/* Despacho EFECTIVO de una empresa: el que tiene asignado o, si aún no tiene
 * (altas posteriores a la siembra de despachos: onboarding, IVA, e-commerce), el
 * despacho cuya emisora predeterminada es la que le cobra (su empresa_cobro_id o
 * la emisora predeterminada de la plataforma). Así no salen dos grupos
 * «GRUPO HCGM» —uno por despacho y otro por emisora— y aplica el precio del despacho. */
const DESPACHO_EFECTIVO = `COALESCE(c.despacho_id, (
  SELECT d.id FROM despachos_contables d
   WHERE d.deleted_at IS NULL AND d.activo = TRUE
     AND d.emisora_predeterminada_id = COALESCE(c.empresa_cobro_id,
           (SELECT p.id FROM companies p WHERE p.emisor_predeterminado = TRUE AND p.deleted_at IS NULL LIMIT 1))
   ORDER BY d.created_at LIMIT 1))`;

/** Lee la lista de un periodo (con totales). */
export async function getLista(periodoInput?: string) {
  const { anio, mes } = primerDia(periodoInput);
  const periodo = iso(new Date(anio, mes, 1));
  const r = await query<any>(
    `SELECT f.id, f.periodo, f.usuarios, f.dias_cobrados, f.dias_mes, f.prorrateado,
            f.precio_usuario_mxn, f.renta_mxn, f.timbres_usados, f.timbres_incluidos,
            f.timbres_extra, f.timbre_extra_mxn, f.extra_mxn, f.total_mxn, f.status,
            TO_CHAR(f.pagado_at,'YYYY-MM-DD') AS pagado_at,
            c.rfc, c.business_name, c.servicio_suspendido
       FROM facturacion_mensual f JOIN companies c ON c.id = f.company_id
      WHERE f.periodo = $1
      ORDER BY c.business_name`, [periodo]);
  const filas = r.rows;
  const suma = (k: string) => filas.reduce((a, x) => a + Number(x[k] || 0), 0);
  return {
    periodo,
    filas,
    totales: {
      empresas: filas.length,
      usuarios: suma('usuarios'),
      renta: r2(suma('renta_mxn')),
      extra: r2(suma('extra_mxn')),
      total: r2(suma('total_mxn')),
      porCobrar: r2(filas.filter((x: any) => x.status === 'PENDIENTE').reduce((a: number, x: any) => a + Number(x.total_mxn || 0), 0)),
    },
  };
}

/**
 * Resumen CONSOLIDADO del periodo para el super admin: TODAS las empresas activas,
 * agrupadas en «prueba» (sin cobro) y «reales» (cobro por usuario), con su consumo
 * de timbres. Es de sólo lectura (no genera cargos); trae el cargo del periodo si
 * ya se generó (para pagar/suspender). Modelo puro $precio/usuario — sin paquetes.
 */
/**
 * Lo que REALMENTE se cobró de cada cargo del periodo, leído de los pagos.
 *
 * Va en su propio viaje a la base, no pegada a la consulta grande, **a
 * propósito**: es la parte nueva, y si fallara —una columna que no está en un
 * despliegue viejo, un tipo que no cuadra— la pantalla entera se caería con
 * ella. Así, lo peor que pasa es que la lista se dibuje con lo que el cargo
 * guardó, que es justo como estaba antes.
 *
 * Se suma por `payment_invoices` —el desglose de a qué factura va cada peso de
 * un pago que cubre varias— con caída a `payment_amount` para los pagos
 * anteriores a ese desglose, que si no contarían cero.
 */
async function cobrosDelPeriodo(periodo: string): Promise<Map<string, any>> {
  const mapa = new Map<string, any>();
  try {
    const r = await query<any>(
      `SELECT fm.id,
              COALESCE(cob.monto, 0) AS pagos_monto, cob.fecha AS pagos_fecha,
              rep.id AS rep_pago_id, rep.folio AS rep_pago_folio, rep.uuid AS rep_pago_uuid
         FROM facturacion_mensual fm
         LEFT JOIN LATERAL (
           SELECT COALESCE(SUM(COALESCE(pi.monto, p.payment_amount)), 0) AS monto,
                  TO_CHAR(MAX(p.payment_date), 'YYYY-MM-DD')             AS fecha
             FROM payments p
             LEFT JOIN payment_invoices pi ON pi.payment_id = p.id AND pi.invoice_id = fm.factura_id
            WHERE p.deleted_at IS NULL
              AND COALESCE(p.document_status, '') <> 'CANCELLED'
              AND (pi.invoice_id = fm.factura_id OR p.invoice_id = fm.factura_id)
         ) cob ON TRUE
         LEFT JOIN LATERAL (
           SELECT p.id, p.uuid,
                  COALESCE(p.serie, 'P') || '-' || LPAD(p.folio::text, 6, '0') AS folio
             FROM payments p
             LEFT JOIN payment_invoices pi ON pi.payment_id = p.id AND pi.invoice_id = fm.factura_id
            WHERE p.deleted_at IS NULL
              AND COALESCE(p.document_status, '') <> 'CANCELLED' AND p.uuid IS NOT NULL
              AND (pi.invoice_id = fm.factura_id OR p.invoice_id = fm.factura_id)
            ORDER BY p.payment_date DESC, p.created_at DESC
            LIMIT 1
         ) rep ON TRUE
        WHERE fm.periodo = $1 AND fm.factura_id IS NOT NULL`, [periodo]);
    /* Sólo los campos del cobro, NO el renglón entero: el que lo recibe se
     * fusiona con `Object.assign`, y este `f.id` —el del cargo— le pisaría el
     * `id` de la EMPRESA. Un campo de más aquí sale caro allá. */
    for (const f of r.rows) mapa.set(f.id, {
      pagos_monto: f.pagos_monto, pagos_fecha: f.pagos_fecha,
      rep_pago_id: f.rep_pago_id, rep_pago_folio: f.rep_pago_folio, rep_pago_uuid: f.rep_pago_uuid,
    });
  } catch (e: any) {
    logger.warn(`[facturacion] no se pudo leer el cobro real de los pagos: ${e?.message}`);
  }
  return mapa;
}

/**
 * Lo cobrado de un cargo: el MAYOR entre la copia del cargo y los pagos de su
 * factura.
 *
 * No es un empate arbitrario — cada fuente sabe algo que la otra no. La copia
 * (`cobrado_mxn`) la escriben los botones de la pantalla de súper admin, y
 * puede existir sin que haya un pago registrado: alguien marcó «ya pagó». Los
 * pagos (`payments`) son la constancia de que el dinero entró, y pueden existir
 * sin que la copia se enterara: el cobro se capturó en Tesorería o el
 * complemento se timbró desde Facturas.
 *
 * Quedarse con el mayor nunca esconde un cobro que ya ocurrió, que es el error
 * que importa: cobrar dos veces a quien ya pagó.
 */
export function cobroDelCargo(e: any): { cobrado: number; fecha: string | null } {
  return {
    cobrado: Math.max(Number(e.cobrado_mxn || 0), Number(e.pagos_monto || 0)),
    fecha: e.pago_fecha || e.pagos_fecha || null,
  };
}

/**
 * ¿El cargo está cobrado? Mira el dinero, no la etiqueta.
 *
 * Cubierto = lo cobrado (por cualquiera de las dos vías) alcanza el total del
 * CFDI, con un centavo de tolerancia por el redondeo del Anexo 20. Sin factura
 * no hay total contra qué comparar, así que sólo vale lo que diga el cargo.
 */
export function cargoPagado(e: any): boolean {
  if (e.cargo_status === 'PAGADO') return true;
  const total = Number(e.factura_total || 0);
  if (!(total > 0)) return false;
  return cobroDelCargo(e).cobrado >= total - 0.01;
}

export async function resumenConsolidado(periodoInput?: string) {
  const { anio, mes } = primerDia(periodoInput);
  const periodo = iso(new Date(anio, mes, 1));
  const cfg = await getConfig();
  const mapaDesp = await mapaPreciosDespacho(cfg);

  const empresas = await query<any>(
    `SELECT c.id, c.rfc, c.business_name, c.billing_exempt, c.prueba_inicio, c.servicio_suspendido,
            c.created_at, c.empresa_cobro_id, COALESCE(c.emisor_predeterminado,false) AS emisor_predeterminado,
            COALESCE(c.es_emisor_cobro,false) AS es_emisor_cobro,
            COALESCE(c.costo_contable_mxn,0) AS costo_contable_mxn,
            COALESCE(c.renta_servicio_mxn,0) AS renta_servicio_mxn,
            ${DESPACHO_EFECTIVO} AS despacho_id,
            (SELECT d2.nombre FROM despachos_contables d2 WHERE d2.id = ${DESPACHO_EFECTIVO} AND d2.deleted_at IS NULL) AS despacho_nombre,
            COALESCE(c.producto,'NEXO') AS producto,
            TO_CHAR(c.iva_pagado_desde,'YYYY-MM-DD') AS iva_pagado_desde, TO_CHAR(c.iva_vigencia_fin,'YYYY-MM-DD') AS iva_vigencia_fin,
            (SELECT MIN(sc.signed_at) FROM service_contracts sc WHERE sc.company_id = c.id) AS signed_at,
            (SELECT COUNT(*) FROM service_contracts sc WHERE sc.company_id = c.id) > 0 AS firmado,
            fm.id AS cargo_id, fm.status AS cargo_status, fm.factura_id AS cargo_factura_id, fm.total_mxn AS cargo_total,
            -- El consecutivo y el cobro viven en el cargo: la lista los enseña sin
            -- mandar al súper admin a otra pantalla a averiguar cuál factura fue.
            fm.factura_folio, fm.factura_uuid, fm.rep_id, fm.rep_folio, fm.rep_uuid,
            COALESCE(fm.listo_para_facturar, FALSE) AS listo_para_facturar,
            COALESCE(fm.cobrado_mxn, 0) AS cobrado_mxn, fm.pago_forma,
            TO_CHAR(fm.pago_fecha,'YYYY-MM-DD') AS pago_fecha,
            -- El importe REAL del CFDI (con IVA y con los conceptos que se editaron),
            -- no el cálculo por usuario: es contra esto que se cobra.
            (SELECT i.total FROM invoices i WHERE i.id = fm.factura_id AND i.deleted_at IS NULL) AS factura_total,
            (SELECT i.payment_method FROM invoices i WHERE i.id = fm.factura_id AND i.deleted_at IS NULL) AS factura_metodo
       FROM companies c
       LEFT JOIN facturacion_mensual fm ON fm.company_id = c.id AND fm.periodo = $1
      WHERE ${OPERATIVA('c')} AND c.is_active = TRUE
      ORDER BY c.business_name`, [periodo]);

  const cobros = await cobrosDelPeriodo(periodo);

  const prueba: any[] = [], reales: any[] = [];
  for (const e of empresas.rows) {
    const rfc = String(e.rfc || '').toUpperCase();
    // Las EMISORAS de cobro (GHC/SAJ) NO se listan como clientes: son quien factura,
    // no a quién se factura. Sólo son el encabezado del despacho en el árbol.
    if (e.es_emisor_cobro === true) continue;

    // Lo cobrado de verdad (los pagos de su factura), si se pudo leer.
    Object.assign(e, cobros.get(e.cargo_id) || {});

    const cfgE = configDeEmpresa(mapaDesp, e.despacho_id, cfg);
    const usuarios = await usuariosFacturables(e.id);
    const tR = await query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM stamp_usage WHERE company_id = $1 AND billing_period = $2`, [e.id, periodo]);
    const timbresUsados = Number(tR.rows[0]?.n) || 0;
    const nivel = Math.max(0, usuarios - 1);
    const incluidos = cfgE.timbresIncluidos + cfgE.timbresPorUsuario * nivel;
    const precioExtra = r2(cfgE.timbreExtra + cfgE.timbreExtraPorUsuario * nivel);
    const timbresExtra = Math.max(0, timbresUsados - incluidos);

    // «Ambiente de prueba» = SÓLO altas nuevas en su prueba de 72 h (solicitudes de
    // IVA/NEXO). Las SIN_COBRO/exentas NO son prueba: van a «Usuarios reales» como
    // EXENTAS ($0), para que la sección de prueba quede sólo con lo realmente nuevo.
    // Cliente del servicio IVA con anualidad pagada (iva_vigencia_fin) = usuario real.
    const esPrueba = !!(e.prueba_inicio && !e.firmado && !e.iva_vigencia_fin);
    let exenta = false, motivo = '';
    if (esPrueba) motivo = 'Prueba 72 h';
    else if (RFCS_SIN_COBRO.includes(rfc)) { exenta = true; motivo = 'Sin cobro'; }
    else if (e.billing_exempt === true) { exenta = true; motivo = 'Exenta'; }

    // Precio por usuario: el del despacho si tiene el suyo, si no el global.
    const precioU = cfgE.precioUsuario;
    const sinCobro = esPrueba || exenta;
    const renta = sinCobro ? 0 : r2(precioU * usuarios);
    const extra = sinCobro ? 0 : r2(timbresExtra * precioExtra);
    const fila = {
      company_id: e.id, rfc: e.rfc, business_name: e.business_name,
      empresa_cobro_id: e.empresa_cobro_id || null, emisor_predeterminado: e.emisor_predeterminado === true,
      despacho_id: e.despacho_id || null, despacho_nombre: e.despacho_nombre || null,
      usuarios, timbres_usados: timbresUsados, timbres_incluidos: incluidos, timbres_extra: timbresExtra,
      renta_mxn: renta, extra_mxn: extra, total_mxn: r2(renta + extra),
      // Igualado contable (editable por el super admin). NO se suma al total por usuario;
      // se factura como 2.º concepto del CFDI (84111500) junto con la renta de software.
      costo_contable: Number(e.costo_contable_mxn || 0),
      // Renta de software editable (override). > 0 manda sobre el cálculo por usuario
      // para la precarga del concepto 81112218 en la factura de servicios.
      renta_servicio: Number(e.renta_servicio_mxn || 0),
      esPrueba, exenta, motivo, producto: e.producto || 'NEXO',
      iva_pagado_desde: e.iva_pagado_desde || null, iva_vigencia_fin: e.iva_vigencia_fin || null,
      cargo_id: e.cargo_id || null,
      facturado: !!e.cargo_factura_id, cargo_total: e.cargo_total != null ? Number(e.cargo_total) : null,
      // Consecutivo del CFDI emitido, su cobro y su complemento de pago.
      factura_folio: e.factura_folio || null, factura_uuid: e.factura_uuid || null,
      factura_total: e.factura_total != null ? Number(e.factura_total) : null,
      factura_metodo: e.factura_metodo || null,
      listo_para_facturar: e.listo_para_facturar === true,
      /* Lo cobrado: el MAYOR entre la copia del cargo y los pagos de la factura.
       * No es un empate arbitrario —cada fuente sabe algo que la otra no—: un
       * cargo marcado pagado a mano puede no tener pago registrado, y un pago
       * capturado en Tesorería no actualizaba la copia. Quedarse con el mayor
       * nunca esconde un cobro que ya ocurrió. */
      cobrado_mxn: cobroDelCargo(e).cobrado,
      pago_fecha: cobroDelCargo(e).fecha, pago_forma: e.pago_forma || null,
      rep_id: e.rep_id || e.rep_pago_id || null,
      rep_folio: e.rep_folio || e.rep_pago_folio || null,
      rep_uuid: e.rep_uuid || e.rep_pago_uuid || null,
      /* Y el estatus sigue al dinero: una factura cubierta está PAGADA aunque
       * el cargo no se haya enterado. Al revés —decir «Facturado» sobre algo ya
       * cobrado— manda a cobrar dos veces. */
      status: cargoPagado(e) ? 'PAGADO' : (e.cargo_status || (sinCobro ? 'SIN_COBRO' : 'SIN_GENERAR')),
      servicio_suspendido: e.servicio_suspendido === true,
    };
    (esPrueba ? prueba : reales).push(fila);
  }

  const suma = (arr: any[], k: string) => r2(arr.reduce((a, x) => a + Number(x[k] || 0), 0));
  const timbresTotal = [...reales, ...prueba].reduce((a, x) => a + x.timbres_usados, 0);
  // Emisora predeterminada (p.ej. GRUPO HCGM): bajo ella se agrupan en el árbol las
  // empresas que no tengan «quién factura» capturado.
  const predet = empresas.rows.find((e: any) => e.emisor_predeterminado === true);
  const emisoraPredeterminada = predet ? { id: predet.id, business_name: predet.business_name, rfc: predet.rfc } : null;
  /* ACUMULADO DEL MES. Lo que se calcula (renta + extra) es la estimación; lo que
   * se facturó y lo que entró son hechos, y son los que se usan para saber cómo va
   * el mes. Se suman los importes REALES de los CFDI, con su IVA, no el cálculo. */
  const conFactura = [...reales, ...prueba].filter((x: any) => x.facturado);
  const facturado = r2(conFactura.reduce((a: number, x: any) => a + Number(x.factura_total || 0), 0));
  const cobrado = r2([...reales, ...prueba].reduce((a: number, x: any) => a + Number(x.cobrado_mxn || 0), 0));
  return {
    periodo, prueba, reales, emisoraPredeterminada,
    totales: {
      empresasReales: reales.length,
      usuariosReales: reales.reduce((a, x) => a + x.usuarios, 0),
      renta: suma(reales, 'renta_mxn'),
      extra: suma(reales, 'extra_mxn'),
      total: suma(reales, 'total_mxn'),
      timbresUsados: timbresTotal,
      // Acumulado del periodo: cuántas facturas, por cuánto, cuánto entró y qué falta.
      facturas: conFactura.length,
      facturado,
      cobrado,
      porCobrar: r2(Math.max(0, facturado - cobrado)),
      marcados: [...reales, ...prueba].filter((x: any) => x.listo_para_facturar && !x.facturado).length,
      sinComplemento: conFactura.filter((x: any) =>
        String(x.factura_metodo || '').toUpperCase() !== 'PUE' && Number(x.cobrado_mxn || 0) > 0 && !x.rep_id).length,
    },
  };
}

/**
 * Registra el COBRO de un cargo y reactiva el servicio.
 *
 * Antes esto era una bandera: «pagado, sí». Una bandera no sirve para cobrar —
 * no dice cuánto entró, cuándo ni por dónde— y sin esos tres datos no se puede
 * emitir el complemento de pago, que el SAT exige para toda factura PPD. Por eso
 * ahora se guardan importe, fecha y forma de pago del Anexo 20.
 *
 * El importe por omisión es el TOTAL CON IVA del cargo (el cargo guarda la base;
 * lo que el cliente deposita trae el 16 % encima). Si abonó otra cantidad, se
 * captura y manda la capturada.
 */
export async function marcarPagado(
  id: string,
  facturaId?: string,
  cobro?: { monto?: number; fecha?: string; forma?: string; nota?: string },
) {
  const prev = await query<any>(
    `SELECT company_id, total_mxn, status FROM facturacion_mensual WHERE id = $1`, [id]);
  if (!prev.rows.length) throw new NotFoundError('Cargo no encontrado.');
  if (prev.rows[0].status === 'PAGADO') throw new ConflictError('Ese cargo ya está pagado.');

  const monto = cobro?.monto != null && Number(cobro.monto) > 0
    ? r2(Number(cobro.monto))
    : r2(Number(prev.rows[0].total_mxn || 0) * 1.16);
  const fecha = cobro?.fecha && /^\d{4}-\d{2}-\d{2}$/.test(cobro.fecha) ? cobro.fecha : iso(new Date());
  // 03 = transferencia electrónica de fondos: cómo entra el 99 % de los cobros
  // del despacho. Se puede cambiar en la captura.
  const forma = (cobro?.forma || '03').padStart(2, '0').slice(0, 2);

  const r = await query<{ company_id: string }>(
    `UPDATE facturacion_mensual
        SET status='PAGADO', pagado_at=NOW(), factura_id=COALESCE($2, factura_id),
            cobrado_mxn=$3, pago_fecha=$4, pago_forma=$5, pago_nota=$6
      WHERE id=$1 AND status <> 'PAGADO' RETURNING company_id`,
    [id, facturaId || null, monto, fecha, forma, cobro?.nota || null]);
  if (!r.rows.length) throw new NotFoundError('Cargo no encontrado o ya pagado.');
  await query(`UPDATE companies SET servicio_suspendido = FALSE, updated_at = NOW() WHERE id = $1`, [r.rows[0].company_id]);
  return { pagado: true, cobrado: monto, fecha, forma };
}

/**
 * El CHECK de control de la lista: «a éste ya le cobré, se le puede facturar».
 *
 * Vivía en la memoria del navegador, así que se borraba al recargar y no sabía
 * de meses. Vive en el cargo del periodo: se conserva dentro del mes y queda
 * LIMPIO solo al cambiar de mes, porque el mes nuevo es otro renglón. No hay
 * nada que vaciar a mano ni un día en que alguien tenga que acordarse.
 */
export async function setListoParaFacturar(companyId: string, periodoInput: string, listo: boolean) {
  if (!companyId) throw new ValidationError('Falta la empresa.');
  const { anio, mes } = primerDia(periodoInput);
  const periodo = iso(new Date(anio, mes, 1));
  const cargoId = await asegurarCargo(companyId, periodo);
  await query(`UPDATE facturacion_mensual SET listo_para_facturar = $2 WHERE id = $1`, [cargoId, listo === true]);
  return { companyId, periodo, listo: listo === true, cargoId };
}

/**
 * El cargo del periodo, creándolo vacío si no existe.
 *
 * Tres caminos lo necesitaban (servicios, IVA y ahora el check) y los tres lo
 * resolvían por su cuenta con el mismo INSERT copiado. El cargo es el gancho
 * donde cuelgan el CFDI, el cobro y el complemento: si no existe, no hay dónde
 * guardar nada.
 */
async function asegurarCargo(companyId: string, periodo: string): Promise<string> {
  const ex = await query<{ id: string }>(
    `SELECT id FROM facturacion_mensual WHERE company_id = $1 AND periodo = $2`, [companyId, periodo]);
  if (ex.rows.length) return ex.rows[0].id;
  const d = new Date(periodo + 'T00:00:00');
  const diasMes = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  const ins = await query<{ id: string }>(
    `INSERT INTO facturacion_mensual
       (company_id, periodo, usuarios, dias_cobrados, dias_mes, prorrateado, precio_usuario_mxn, renta_mxn,
        timbres_usados, timbres_incluidos, timbres_extra, timbre_extra_mxn, extra_mxn, total_mxn)
     VALUES ($1,$2,0,$3,$3,false,0,0,0,0,0,0,0,0) RETURNING id`, [companyId, periodo, diasMes]);
  return ins.rows[0].id;
}

/** Suspende el servicio de la empresa por falta de pago (corte del día 5). */
export async function suspender(id: string) {
  const r = await query<{ company_id: string; status: string }>(`SELECT company_id, status FROM facturacion_mensual WHERE id = $1`, [id]);
  if (!r.rows.length) throw new NotFoundError('Cargo no encontrado.');
  if (r.rows[0].status === 'PAGADO') throw new ConflictError('Ese cargo ya está pagado; no se suspende.');
  await query(`UPDATE facturacion_mensual SET status='SUSPENDIDO', suspendido_at=NOW() WHERE id=$1`, [id]);
  await query(`UPDATE companies SET servicio_suspendido = TRUE, updated_at = NOW() WHERE id = $1`, [r.rows[0].company_id]);
  return { suspendido: true };
}

/** Levanta la suspensión (vuelve a PENDIENTE). */
export async function reactivar(id: string) {
  const r = await query<{ company_id: string }>(
    `UPDATE facturacion_mensual SET status='PENDIENTE', suspendido_at=NULL WHERE id=$1 AND status='SUSPENDIDO' RETURNING company_id`, [id]);
  if (!r.rows.length) throw new NotFoundError('Ese cargo no estaba suspendido.');
  await query(`UPDATE companies SET servicio_suspendido = FALSE, updated_at = NOW() WHERE id = $1`, [r.rows[0].company_id]);
  return { reactivado: true };
}

/**
 * EMITE el CFDI del cargo mensual (servicio por usuario) desde la emisora ELEGIDA
 * (GHC o SAJ). Reúsa los helpers de emisión de la plataforma (cliente/producto +
 * timbrado real por el PAC). Guarda el `factura_id` en el cargo; no lo marca pagado
 * (el pago se registra aparte). Idempotente: si el cargo ya tiene factura, no re-emite.
 */
export async function emitirFacturaMensual(cargoId: string, emisoraId?: string, descripcion?: string): Promise<{ folio: string; uuid?: string; emisora: string }> {
  const r = await query<any>(
    `SELECT fm.id, fm.company_id, fm.periodo, fm.total_mxn, fm.timbres_extra, fm.factura_id, fm.status,
            TO_CHAR(fm.periodo,'YYYY-MM') AS periodo_label,
            c.rfc AS client_rfc, c.business_name AS client_name, c.fiscal_regime AS client_regime,
            c.postal_code AS client_cp, c.contact_email AS client_email
       FROM facturacion_mensual fm JOIN companies c ON c.id = fm.company_id
      WHERE fm.id = $1`, [cargoId]);
  const fm = r.rows[0];
  if (!fm) throw new NotFoundError('Cargo mensual no encontrado.');
  if (fm.factura_id) throw new ConflictError('Ese cargo ya tiene una factura emitida.');
  if (Number(fm.total_mxn) <= 0) throw new ValidationError('El total es 0: no hay nada que facturar.');
  if (!fm.client_cp || !fm.client_regime) {
    throw new ValidationError(`Al cliente ${fm.client_rfc} le falta CP o régimen fiscal — complétalos antes de facturar.`);
  }

  // Emisora elegida (o la predeterminada / única).
  const platform = emisoraId ? await getEmisoraComoPlatform(emisoraId) : await getPlatformCompany();
  if (!platform) throw new ValidationError('La emisora elegida no existe o no está marcada como emisora de cobro.');
  if (platform.id === fm.company_id) throw new ValidationError('La emisora no se factura a sí misma.');

  const customerId = await upsertPlatformCustomer(platform.id, {
    rfc: fm.client_rfc, business_name: fm.client_name,
    fiscal_regime: fm.client_regime, postal_code: fm.client_cp, contact_email: fm.client_email,
  });
  const productId = await upsertPlatformProduct(platform.id);
  const desc = descripcion || `Servicio de facturación electrónica ${fm.periodo_label} (cobro por usuario)` +
    (Number(fm.timbres_extra) > 0 ? ` — incluye ${fm.timbres_extra} timbres extra` : '');
  const invoice = await invoicesService.createInvoice(platform.id, {
    customerId, cfdiType: 'I', paymentForm: '99', paymentMethod: 'PPD', cfdiUse: 'G03',
    items: [{ productId, quantity: 1, unitPrice: Number(fm.total_mxn), taxPresetId: 'iva16', description: desc } as any],
  });
  const stamp = await pacService.stampInvoice(platform.id, invoice.id);
  const folio = `${invoice.serie || 'FAC'}-${String(invoice.folio).padStart(6, '0')}`;

  // Se guarda el CONSECUTIVO (serie-folio) y el UUID junto al cargo: la lista del
  // súper admin enseña «Facturado» y hay que poder decir CUÁL factura, sin ir a
  // buscarla a otra pantalla. La emisora también, porque el complemento de pago
  // tiene que salir de la MISMA empresa que emitió la factura.
  await query(
    `UPDATE facturacion_mensual SET factura_id = $2, factura_folio = $3, factura_uuid = $4, emisora_id = $5 WHERE id = $1`,
    [cargoId, invoice.id, folio, stamp.uuid || null, platform.id]);
  logger.info(`[facturacion] CFDI de cobro emitido: ${folio} (${stamp.uuid}) desde ${platform.rfc} → ${fm.client_rfc} [${fm.periodo_label}]`);
  return { folio, uuid: stamp.uuid, emisora: platform.business_name };
}

/** Fija el IGUALADO mensual de servicios contables de una empresa (columna editable de la lista). */
export async function setCostoContable(companyId: string, monto: number) {
  if (!companyId) throw new ValidationError('Falta la empresa.');
  const m = r2(Number(monto) || 0);
  if (m < 0) throw new ValidationError('El costo contable no puede ser negativo.');
  const r = await query<{ id: string }>(
    `UPDATE companies SET costo_contable_mxn = $2, updated_at = NOW() WHERE id = $1 AND deleted_at IS NULL RETURNING id`,
    [companyId, m]);
  if (!r.rows.length) throw new NotFoundError('Empresa no encontrada.');
  return { companyId, costo_contable: m };
}

/** Fija la RENTA de software editable (override) de una empresa para la factura de servicios. */
export async function setRentaServicio(companyId: string, monto: number) {
  if (!companyId) throw new ValidationError('Falta la empresa.');
  const m = r2(Number(monto) || 0);
  if (m < 0) throw new ValidationError('La renta no puede ser negativa.');
  const r = await query<{ id: string }>(
    `UPDATE companies SET renta_servicio_mxn = $2, updated_at = NOW() WHERE id = $1 AND deleted_at IS NULL RETURNING id`,
    [companyId, m]);
  if (!r.rows.length) throw new NotFoundError('Empresa no encontrada.');
  return { companyId, renta_servicio: m };
}

export interface ConceptoServicio { clave: string; descripcion: string; cantidad: number; precio: number; preset?: string; unidad?: string; }

/**
 * Emite el CFDI de SERVICIOS (renta de software 81112218 + servicios contables 84111500)
 * desde la emisora ELEGIDA hacia el cliente del cargo. Los conceptos vienen de la pantalla
 * FLOTANTE (editables): se timbra lo que el super admin confirmó, un comprobante por cliente.
 * NO es automático: se hace «cuando ya se cobró» (de ahí el check en la lista). Es un CFDI de
 * servicio: SIN carta porte. Guarda `factura_id` en el cargo. Idempotente: si ya tiene factura,
 * no re-emite. Reúsa los helpers de emisión de la plataforma (cliente + timbrado real por PAC).
 */
export async function emitirFacturaServicios(
  companyId: string, periodoInput: string, emisoraId: string, conceptos: ConceptoServicio[],
  opts?: { usoCfdi?: string; formaPago?: string; metodoPago?: string },
): Promise<{ folio: string; uuid?: string; emisora: string }> {
  if (!companyId) throw new ValidationError('Falta la empresa.');
  const { anio, mes } = primerDia(periodoInput);
  const periodo = iso(new Date(anio, mes, 1));
  const diasMes = new Date(anio, mes + 1, 0).getDate();

  // Datos fiscales del cliente. Se factura POR EMPRESA (no por cargo): así una empresa
  // «sin cobro» por usuario —que sólo paga contabilidad— también se puede facturar.
  const cr = await query<any>(
    `SELECT id, rfc AS client_rfc, business_name AS client_name, fiscal_regime AS client_regime,
            postal_code AS client_cp, contact_email AS client_email
       FROM companies WHERE id = $1 AND deleted_at IS NULL`, [companyId]);
  const cli = cr.rows[0];
  if (!cli) throw new NotFoundError('Empresa no encontrada.');
  if (!cli.client_cp || !cli.client_regime) {
    throw new ValidationError(`Al cliente ${cli.client_rfc} le falta CP o régimen fiscal — complétalos antes de facturar.`);
  }

  // Sólo los conceptos con importe > 0 (el super admin pudo dejar uno en 0).
  const items = (conceptos || [])
    .map((c) => ({
      clave: String(c.clave || '').trim(), descripcion: String(c.descripcion || '').trim(),
      cantidad: Number(c.cantidad) || 1, precio: r2(Number(c.precio) || 0),
      preset: c.preset || 'iva16', unidad: c.unidad || 'E48',
    }))
    .filter((c) => c.precio > 0 && c.clave && c.descripcion);
  if (!items.length) throw new ValidationError('No hay conceptos con importe para facturar.');

  const platform = emisoraId ? await getEmisoraComoPlatform(emisoraId) : await getPlatformCompany();
  if (!platform) throw new ValidationError('La emisora elegida no existe o no está marcada como emisora de cobro.');
  if (platform.id === companyId) throw new ValidationError('La emisora no se factura a sí misma.');

  // Cargo del periodo: find-or-create (como cobrarIva). Es el «gancho» donde se guarda
  // el factura_id para marcar «Facturado» y evitar re-emitir. Para una empresa sin cobro
  // por usuario, el cargo nace en 0 (sólo sirve de contenedor del CFDI de servicios).
  const ex = await query<any>(`SELECT id, factura_id FROM facturacion_mensual WHERE company_id = $1 AND periodo = $2`, [companyId, periodo]);
  if (ex.rows[0]?.factura_id) throw new ConflictError('Este cliente ya tiene una factura emitida en el periodo.');
  const cargoId = await asegurarCargo(companyId, periodo);

  const customerId = await upsertPlatformCustomer(platform.id, {
    rfc: cli.client_rfc, business_name: cli.client_name,
    fiscal_regime: cli.client_regime, postal_code: cli.client_cp, contact_email: cli.client_email,
  });
  // Conceptos de TEXTO LIBRE (sin producto): el CFDI toma clave/unidad/descripción de invoice_items.
  const invoice = await invoicesService.createInvoice(platform.id, {
    customerId, cfdiType: 'I',
    paymentForm: opts?.formaPago || '99', paymentMethod: opts?.metodoPago || 'PPD', cfdiUse: opts?.usoCfdi || 'G03',
    items: items.map((c) => ({
      quantity: c.cantidad, unitPrice: c.precio, taxPresetId: c.preset,
      claveSat: c.clave, unitCode: c.unidad, description: c.descripcion,
    } as any)),
  });
  const stamp = await pacService.stampInvoice(platform.id, invoice.id);
  const folio = `${invoice.serie || 'FAC'}-${String(invoice.folio).padStart(6, '0')}`;
  await query(
    `UPDATE facturacion_mensual SET factura_id = $2, factura_folio = $3, factura_uuid = $4, emisora_id = $5 WHERE id = $1`,
    [cargoId, invoice.id, folio, stamp.uuid || null, platform.id]);
  logger.info(`[facturacion] CFDI de servicios emitido: ${folio} (${stamp.uuid}) desde ${platform.rfc} → ${cli.client_rfc} [${items.length} concepto(s)]`);
  return { folio, uuid: stamp.uuid, emisora: platform.business_name };
}

/**
 * COBRO del servicio IVA (IVA.HTML): no es por usuario, es un monto (anualidad o
 * paquete de créditos). Crea —o ajusta, si aún no se facturó— el cargo del periodo
 * con ese monto y lo emite desde la emisora ELEGIDA. Base sin IVA: el CFDI suma el 16 %.
 */
export async function cobrarIva(companyId: string, monto: number, emisoraId: string, concepto?: string) {
  if (!(monto > 0)) throw new ValidationError('Captura el monto a cobrar (sin IVA).');
  if (!emisoraId) throw new ValidationError('Elige la emisora.');
  const hoy = new Date();
  const periodo = iso(new Date(hoy.getFullYear(), hoy.getMonth(), 1));
  const diasMes = new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0).getDate();
  const ex = await query<any>(`SELECT id, factura_id FROM facturacion_mensual WHERE company_id = $1 AND periodo = $2`, [companyId, periodo]);
  if (ex.rows[0]?.factura_id) throw new ConflictError('Este cliente ya tiene una factura emitida en el periodo.');
  const cargoId = await asegurarCargo(companyId, periodo);
  await query(
    `UPDATE facturacion_mensual SET renta_mxn = $2, total_mxn = $2, extra_mxn = 0, status = 'PENDIENTE' WHERE id = $1`,
    [cargoId, r2(monto)]);
  const desc = (concepto && concepto.trim()) || 'Servicio de consulta y cálculo de IVA mensual (IVA GDM)';
  const data = await emitirFacturaMensual(cargoId, emisoraId, desc);
  return { ...data, cargoId };
}

/**
 * COMPLEMENTO DE PAGO (CFDI tipo P) del cobro de un cargo.
 *
 * POR QUÉ HACÍA FALTA
 * Las facturas de cobro se emiten PPD —método «en parcialidades o diferido»—
 * porque al emitirlas el cliente todavía no ha pagado. El SAT exige que TODA
 * factura PPD termine en un complemento de pago cuando el dinero entra; sin él
 * la operación queda abierta ante el SAT aunque en la lista diga «PAGADO».
 * Marcar pagado era un dato interno; esto es el comprobante.
 *
 * SALE DE LA MISMA EMISORA QUE LA FACTURA
 * Un complemento de pago se refiere a un UUID concreto: lo tiene que emitir
 * quien emitió esa factura. Por eso la emisora se lee de la factura y no se
 * elige otra vez —elegirla mal produciría un CFDI que el SAT rechaza.
 */
export async function emitirComplementoPago(
  cargoId: string,
  datos?: { monto?: number; fecha?: string; forma?: string; nota?: string },
): Promise<{ folio: string; uuid?: string; monto: number; emisora: string }> {
  const r = await query<any>(
    `SELECT fm.id, fm.company_id, fm.factura_id, fm.emisora_id, fm.rep_id, fm.status,
            fm.total_mxn, fm.cobrado_mxn, fm.factura_folio,
            TO_CHAR(fm.pago_fecha,'YYYY-MM-DD') AS pago_fecha, fm.pago_forma,
            c.business_name AS client_name
       FROM facturacion_mensual fm JOIN companies c ON c.id = fm.company_id
      WHERE fm.id = $1`, [cargoId]);
  const fm = r.rows[0];
  if (!fm) throw new NotFoundError('Cargo mensual no encontrado.');
  if (fm.rep_id) throw new ConflictError('Ese cobro ya tiene complemento de pago.');
  if (!fm.factura_id) {
    throw new ValidationError('Primero emite la FACTURA: un complemento de pago se refiere al UUID de una factura timbrada.');
  }

  // La emisora se lee de la factura (no del cargo) para que valga también en las
  // facturas emitidas antes de que el cargo guardara ese dato.
  const invR = await query<any>(
    `SELECT i.id, i.company_id, i.total, i.currency, i.payment_method, i.cfdi_uuid, i.status,
            e.business_name AS emisora_nombre,
            COALESCE((SELECT SUM(p.payment_amount) FROM payments p
                       WHERE p.invoice_id = i.id AND p.deleted_at IS NULL
                         AND p.document_status <> 'CANCELLED'), 0) AS pagado
       FROM invoices i JOIN companies e ON e.id = i.company_id
      WHERE i.id = $1 AND i.deleted_at IS NULL`, [fm.factura_id]);
  const inv = invR.rows[0];
  if (!inv) throw new NotFoundError('La factura de ese cargo ya no existe.');
  if (!inv.cfdi_uuid) throw new ValidationError('La factura no está timbrada: sin UUID no hay complemento posible.');
  if (String(inv.payment_method || '').toUpperCase() === 'PUE') {
    throw new ValidationError('Esa factura es PUE (pagada en una sola exhibición): el SAT NO pide complemento de pago para ella.');
  }

  const saldo = r2(Number(inv.total || 0) - Number(inv.pagado || 0));
  if (saldo <= 0) throw new ConflictError('Esa factura ya está cubierta: no queda saldo que amparar.');

  // Por omisión se ampara TODO el saldo. Si el cliente abonó menos, se captura.
  const monto = datos?.monto != null && Number(datos.monto) > 0 ? r2(Number(datos.monto)) : saldo;
  const fecha = datos?.fecha && /^\d{4}-\d{2}-\d{2}$/.test(datos.fecha)
    ? datos.fecha : (fm.pago_fecha || iso(new Date()));
  const forma = (datos?.forma || fm.pago_forma || '03').padStart(2, '0').slice(0, 2);

  const rep = await paymentsService.createPayment(inv.company_id, {
    invoiceId: inv.id,
    paymentAmount: monto,
    paymentDate: fecha,
    paymentForm: forma,
    paymentMethod: 'PPD',
    notes: datos?.nota || `Cobro de servicios ${fm.factura_folio || ''}`.trim(),
  });
  const pago = (rep as any).payment;
  const folio = `${pago.serie || 'P'}-${String(pago.folio).padStart(6, '0')}`;

  await query(
    `UPDATE facturacion_mensual SET rep_id = $2, rep_folio = $3, rep_uuid = $4 WHERE id = $1`,
    [cargoId, pago.id, folio, pago.uuid || null]);

  // Emitir el complemento ES afirmar que el dinero entró: si el cargo todavía
  // decía PENDIENTE, queda cobrado con estos mismos datos. Dejarlo pendiente
  // mostraría «por cobrar» algo que ya se le comprobó al SAT.
  if (fm.status !== 'PAGADO') {
    await marcarPagado(cargoId, undefined, { monto, fecha, forma, nota: datos?.nota })
      .catch((e) => logger.warn(
        `[facturacion] complemento ${folio} timbrado pero el cargo ${cargoId} no quedó marcado como pagado: ${e?.message}`));
  }

  logger.info(`[facturacion] complemento de pago ${folio} (${pago.uuid}) por ${monto} sobre ${fm.factura_folio} → ${fm.client_name}`);
  return { folio, uuid: pago.uuid, monto, emisora: inv.emisora_nombre };
}

/* ────────────────────────────────────────────────────────────────────────────
 * LO QUE VE LA EMPRESA DE SUS PROPIOS TIMBRES
 *
 * Hasta hoy el consumo sólo lo veía el súper admin. La empresa timbraba a
 * ciegas y se enteraba del excedente cuando le llegaba el cobro del día 30.
 * Esto es el mismo cálculo —a propósito el MISMO, reusando `configDeEmpresa`,
 * `usuariosFacturables` y la cuenta de `stamp_usage`— pero contestado para UNA
 * empresa y de cara a ella. Si algún día cambia la fórmula del cobro, esta
 * pantalla cambia con ella sola, porque es la misma línea de código.
 * ────────────────────────────────────────────────────────────────────────── */

export interface MiConsumoTimbres {
  periodo: string;             // AAAA-MM-01
  usuarios: number;
  incluidos: number;           // los del mes, según usuarios
  usados: number;              // timbrados este mes
  restantes: number;
  excedente: number;           // timbres por arriba de los incluidos
  precioExtra: number;         // $ por timbre excedente
  cargoExtra: number;          // excedente × precioExtra
  precioUsuario: number;
  renta: number;               // precioUsuario × usuarios
  totalMes: number;            // renta + cargoExtra
  acumuladoHistorico: number;  // todos los timbres de la empresa, desde siempre
  seCobra: boolean;            // false en ambientes de prueba / demo / exentos
}

/** El consumo de timbres de UNA empresa, para su propia pantalla. */
export async function miConsumoDeTimbres(companyId: string, periodoInput?: string): Promise<MiConsumoTimbres> {
  const { anio, mes } = primerDia(periodoInput);
  const periodo = iso(new Date(anio, mes, 1));

  const cfg = await getConfig();
  const mapaDesp = await mapaPreciosDespacho(cfg);

  const c = await query<any>(
    `SELECT c.id, c.rfc, COALESCE(c.billing_exempt, FALSE) AS exenta,
            c.prueba_inicio, c.stamp_package_code, ${DESPACHO_EFECTIVO} AS despacho_id
       FROM companies c WHERE c.id = $1`, [companyId]);
  const emp = c.rows[0];
  if (!emp) throw new ValidationError('No encontré la empresa.');

  const cfgE = configDeEmpresa(mapaDesp, emp.despacho_id, cfg);
  const usuarios = await usuariosFacturables(companyId);
  const nivel = Math.max(0, usuarios - 1);

  const [mesR, totR] = await Promise.all([
    query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM stamp_usage WHERE company_id = $1 AND billing_period = $2`, [companyId, periodo]),
    query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM stamp_usage WHERE company_id = $1`, [companyId]),
  ]);
  const usados = Number(mesR.rows[0]?.n) || 0;

  const incluidos   = cfgE.timbresIncluidos + cfgE.timbresPorUsuario * nivel;
  const precioExtra = r2(cfgE.timbreExtra + cfgE.timbreExtraPorUsuario * nivel);
  const excedente   = Math.max(0, usados - incluidos);
  const cargoExtra  = r2(excedente * precioExtra);
  const renta       = r2(cfgE.precioUsuario * usuarios);

  /* Las mismas exclusiones que usa el corte del día 30. Si no se cobra, la
   * pantalla lo DICE: un contador que enseña un total en pesos a quien no paga
   * nada asusta de balde. */
  const seCobra = !emp.exenta
    && String(emp.stamp_package_code || '') !== 'PKG_TRIAL'
    && !RFCS_SIN_COBRO.includes(String(emp.rfc || '').toUpperCase());

  return {
    periodo, usuarios, incluidos, usados,
    restantes: Math.max(0, incluidos - usados),
    excedente, precioExtra, cargoExtra,
    precioUsuario: cfgE.precioUsuario, renta,
    totalMes: r2(renta + cargoExtra),
    acumuladoHistorico: Number(totR.rows[0]?.n) || 0,
    seCobra,
  };
}
