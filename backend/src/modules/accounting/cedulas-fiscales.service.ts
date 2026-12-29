/**
 * Cédulas fiscales (papel de trabajo) — determinación mensual de impuestos.
 *
 *   · ISR de PERSONA FÍSICA con Actividad Empresarial y Profesional (régimen 612):
 *     pago provisional ACUMULADO. Ingresos acumulables − deducciones acumuladas −
 *     pérdida fiscal = base; se aplica la tarifa del Art. 96 ACUMULADA al mes
 *     (límite inferior, excedente × %, + cuota fija, todo × número de mes); menos
 *     pagos provisionales previos, subsidio e ISR retenido = ISR por pagar.
 *
 *   · ISR del RÉGIMEN SIMPLIFICADO DE CONFIANZA (626, RESICO PF): ingresos cobrados
 *     × tasa de la tabla del Art. 113-E, sin deducciones; menos el ISR retenido.
 *
 *   · CÉDULA DE IVA (mensual, definitivo) — sirve para TODOS los regímenes: IVA
 *     trasladado (16/8/0/exento − retenido) contra IVA acreditable, con arrastre
 *     del saldo a favor.
 *
 * BASE DE FLUJO DE EFECTIVO: se reconoce lo COBRADO/PAGADO — los CFDI PUE en su mes
 * de emisión y los PPD en el mes de su complemento de pago (tipo P). Los datos salen
 * de la bóveda de CFDI (ingresos = EMITIDOS, deducciones = RECIBIDOS); la tarifa ISR
 * mensual vive en `nomina_tarifa_isr`. PRIMERA VERSIÓN: validar contra el papel de
 * trabajo del contador (deducciones personales, pérdidas y el desglose por tasa del
 * complemento quedan como afinación posterior).
 */
import { query } from '../../config/database';
import { impuestosDeXml } from './diot.service';
import { complementoDeXml } from './ventas-cuentas.service';
import { aplicaRegimen, estimulosPorRegimen } from './estimulo-diesel';
import { NotFoundError, ValidationError } from '../../middleware/errorHandler';
import {
  cedulaCapituloX, coeficienteUtilidad2027, perdidaEnPagoProvisional78D,
  EXCEPCIONES_78E, PORCENTAJE_INTERESES_2027, PORCENTAJE_INTERESES_HASTA_2026,
} from './lisr-2027';

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const attr = (s: string, n: string) => {
  const m = new RegExp(`\\b${n}\\s*=\\s*"([^"]*)"`).exec(s);
  return m ? m[1] : '';
};
/** ISR retenido a nivel comprobante (retención impuesto 001). */
function isrRetenidoDeXml(xml: string): number {
  const i = xml.search(/<\/(?:\w+:)?Conceptos>/);
  const cuerpo = i >= 0 ? xml.slice(i) : xml;
  let isr = 0;
  for (const r of cuerpo.match(/<(?:\w+:)?Retencion\b[^>]*?\/?>/g) || []) {
    if (attr(r, 'Impuesto') === '001') isr += Number(attr(r, 'Importe')) || 0;
  }
  return isr;
}

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

interface MesAgg {
  base16: number; iva16: number; base8: number; iva8: number; base0: number; exento: number;
  ivaRet: number; isrRet: number; subtotal: number;
}
const mesVacio = (): MesAgg => ({ base16: 0, iva16: 0, base8: 0, iva8: 0, base0: 0, exento: 0, ivaRet: 0, isrRet: 0, subtotal: 0 });

function sumaImp(a: MesAgg, imp: ReturnType<typeof impuestosDeXml>, isrRet: number) {
  a.base16 += imp.base16; a.iva16 += imp.iva16;
  a.base8 += imp.base8; a.iva8 += imp.iva8;
  a.base0 += imp.base0; a.exento += imp.exento; a.ivaRet += imp.ivaRet;
  a.isrRet += isrRet;
  a.subtotal += imp.base16 + imp.base8 + imp.base0 + imp.exento;
}
const redondearMes = (a: MesAgg): MesAgg =>
  Object.fromEntries(Object.entries(a).map(([k, v]) => [k, r2(v)])) as unknown as MesAgg;

/**
 * Agrupa por mes (1..12) en BASE DE FLUJO DE EFECTIVO (lo cobrado/pagado):
 *   · CFDI tipo I con MetodoPago = PUE (pago en una exhibición) → en su mes de emisión.
 *   · Complementos de pago (tipo P) → en el mes del complemento (lo cobrado/pagado de
 *     los PPD). Los PPD tipo I NO se cuentan al emitirse: se reconocen al pagarse.
 * (v1: el desglose del complemento va a la tasa 16 %; el total sí es exacto.)
 */
async function porMesFlujo(companyId: string, direccion: 'emitidos' | 'recibidos', anio: number): Promise<MesAgg[]> {
  const meses: MesAgg[] = Array.from({ length: 12 }, mesVacio);

  const pue = await query<any>(
    `SELECT EXTRACT(MONTH FROM fecha_emision)::int AS mes, xml
       FROM cfdi_recibidos
      WHERE company_id=$1 AND direccion=$2 AND tipo_comprobante='I' AND metodo_pago='PUE' AND xml IS NOT NULL
        AND (estado_sat IS NULL OR estado_sat <> 'Cancelado')
        AND EXTRACT(YEAR FROM fecha_emision) = $3`,
    [companyId, direccion, anio]);
  for (const row of pue.rows) {
    const m = Number(row.mes); if (m < 1 || m > 12) continue;
    sumaImp(meses[m - 1], impuestosDeXml(String(row.xml)), isrRetenidoDeXml(String(row.xml)));
  }

  const comp = await query<any>(
    `SELECT EXTRACT(MONTH FROM fecha_emision)::int AS mes, xml
       FROM cfdi_recibidos
      WHERE company_id=$1 AND direccion=$2 AND tipo_comprobante='P' AND xml IS NOT NULL
        AND (estado_sat IS NULL OR estado_sat <> 'Cancelado')
        AND EXTRACT(YEAR FROM fecha_emision) = $3`,
    [companyId, direccion, anio]);
  for (const row of comp.rows) {
    const m = Number(row.mes); if (m < 1 || m > 12) continue;
    const c = complementoDeXml(String(row.xml));
    const base = r2(c.monto - c.iva);   // Monto incluye IVA; la base cobrada es la diferencia.
    const a = meses[m - 1];
    a.base16 += base; a.iva16 += c.iva; a.subtotal += base;
    a.isrRet += isrRetenidoDeXml(String(row.xml));
  }

  /* LO TIMBRADO EN NEXO, cuando todavía no está en la bóveda.
   *
   * La bóveda (`cfdi_recibidos`) se llena con la descarga masiva del SAT, que es
   * un proceso aparte y puede llevar semanas de atraso —o no estar prendida—.
   * Una empresa que factura DESDE NEXO tiene sus ingresos en `invoices` desde el
   * minuto en que timbra: la póliza de venta sale bien y la cédula salía en
   * CEROS, que es justo lo que se reportó.
   *
   * Así que se leen también de ahí, SALTANDO los UUID que la bóveda ya tiene
   * (`NOT EXISTS`), para no contar dos veces lo mismo cuando la descarga por fin
   * llegue. Cuando hay XML timbrado se usa, igual que en la bóveda, para que el
   * desglose por tasa sea el del comprobante y no una suposición; si no lo hay,
   * se cae a las columnas de la factura.
   */
  if (direccion === 'emitidos') {
    const propias = await query<any>(
      `SELECT EXTRACT(MONTH FROM i.date_issued)::int AS mes, i.xml_content AS xml,
              i.subtotal::float AS subtotal, i.discount::float AS descuento,
              i.tax_transferred::float AS iva, i.tax_retained_isr::float AS isr_ret
         FROM invoices i
        WHERE i.company_id=$1 AND i.cfdi_type='I' AND i.payment_method='PUE'
          AND i.is_stamped = true AND i.cfdi_uuid IS NOT NULL
          AND i.status NOT IN ('DRAFT','CANCELLED') AND i.deleted_at IS NULL
          AND EXTRACT(YEAR FROM i.date_issued) = $2
          AND NOT EXISTS (SELECT 1 FROM cfdi_recibidos c
                           WHERE c.company_id = i.company_id AND c.direccion='emitidos'
                             AND c.uuid = UPPER(i.cfdi_uuid) AND c.xml IS NOT NULL)`,
      [companyId, anio]);
    for (const row of propias.rows) {
      const m = Number(row.mes); if (m < 1 || m > 12) continue;
      if (row.xml) { sumaImp(meses[m - 1], impuestosDeXml(String(row.xml)), isrRetenidoDeXml(String(row.xml))); continue; }
      const base = r2(Number(row.subtotal || 0) - Number(row.descuento || 0));
      const iva = r2(row.iva); const a = meses[m - 1];
      const tasa = base > 0 ? iva / base : 0;
      if (tasa >= 0.15) { a.base16 += base; a.iva16 += iva; }
      else if (tasa >= 0.07) { a.base8 += base; a.iva8 += iva; }
      else { a.base0 += base; }
      a.subtotal += base;
      a.isrRet += r2(row.isr_ret);
    }

    /* Y los COMPLEMENTOS DE PAGO timbrados en NEXO: en flujo de efectivo, un PPD
     * no se reconoce al emitirse sino al cobrarse, así que sin esto la cédula de
     * quien factura a crédito se queda corta por todo lo que cobró. */
    const reps = await query<any>(
      `SELECT EXTRACT(MONTH FROM p.payment_date)::int AS mes, p.xml_content AS xml,
              p.payment_amount::float AS monto
         FROM payments p
        WHERE p.company_id=$1 AND p.document_status='STAMPED' AND p.uuid IS NOT NULL
          AND p.deleted_at IS NULL AND EXTRACT(YEAR FROM p.payment_date) = $2
          AND NOT EXISTS (SELECT 1 FROM cfdi_recibidos c
                           WHERE c.company_id = p.company_id AND c.direccion='emitidos'
                             AND c.uuid = UPPER(p.uuid) AND c.xml IS NOT NULL)`,
      [companyId, anio]);
    for (const row of reps.rows) {
      const m = Number(row.mes); if (m < 1 || m > 12) continue;
      const a = meses[m - 1];
      if (row.xml) {
        const c = complementoDeXml(String(row.xml));
        const base = r2(c.monto - c.iva);
        a.base16 += base; a.iva16 += c.iva; a.subtotal += base;
        a.isrRet += isrRetenidoDeXml(String(row.xml));
      } else {
        // Sin XML sólo se tiene el monto cobrado, que viene con IVA: se desglosa a 16 %.
        const base = r2(Number(row.monto || 0) / 1.16);
        a.base16 += base; a.iva16 += r2(Number(row.monto || 0) - base); a.subtotal += base;
      }
    }
  }

  // INGRESOS por póliza MANUAL (no vienen de un CFDI). El contador puede capturar
  // ventas que no se facturaron en NEXO —p. ej. ingresos a tasa 0%— con una póliza
  // manual; la cédula debe reflejarlas. Sólo `regla='manual'` SIN CFDI ligado (para
  // no duplicar lo que ya cuenta la bóveda), y sólo del lado de INGRESOS (emitidos).
  // La tasa se deduce del IVA trasladado (208/209) de la propia póliza: ~16 %, ~8 %
  // o 0 % (tasa cero). Es papel de trabajo: el contador lo verifica.
  if (direccion === 'emitidos') {
    const man = await query<any>(
      `SELECT EXTRACT(MONTH FROM e.fecha)::int AS mes,
              SUM(CASE WHEN a.tipo='INGRESO' THEN (l.abono - l.cargo) ELSE 0 END)::float AS ingreso,
              SUM(CASE WHEN a.codigo_agrupador LIKE '208%' OR a.codigo_agrupador LIKE '209%'
                       THEN (l.abono - l.cargo) ELSE 0 END)::float AS iva
         FROM journal_entries e
         JOIN journal_lines l ON l.entry_id = e.id
         JOIN accounting_accounts a ON a.id = l.account_id
        WHERE e.company_id=$1 AND e.regla='manual' AND e.origen_uuid IS NULL
          AND EXTRACT(YEAR FROM e.fecha) = $2
        GROUP BY mes`,
      [companyId, anio]);
    for (const row of man.rows) {
      const m = Number(row.mes); if (m < 1 || m > 12) continue;
      const ingreso = r2(row.ingreso); const iva = r2(row.iva);
      if (ingreso <= 0) continue;
      const a = meses[m - 1];
      const tasa = ingreso > 0 ? iva / ingreso : 0;
      if (tasa >= 0.15) { a.base16 += ingreso; a.iva16 += iva; }
      else if (tasa >= 0.07) { a.base8 += ingreso; a.iva8 += iva; }
      else { a.base0 += ingreso; }           // tasa 0 % (o exento si no hay IVA)
      a.subtotal += ingreso;
    }
  }

  return meses.map(redondearMes);
}

/* ═══════════════ LA CÉDULA DESDE LA CONTABILIDAD ═══════════════
 *
 * ── POR QUÉ EXISTE ──
 * El Anexo 24 habla de CFDI, y la cédula nació leyendo CFDI. Pero una buena
 * parte de los contribuyentes NO factura todo lo que cobra —por desconocimiento
 * o por no tener con qué—, y al despacho le toca contabilizar lo que entró al
 * banco. Ahí la bóveda está en ceros del lado de los ingresos y la cédula
 * también, aunque la contabilidad esté completa y cuadrada.
 *
 * Entonces la cédula puede alimentarse de las PÓLIZAS, que es de donde sale la
 * balanza del menú NIF: las que nacieron de un CFDI y las que nacieron de un
 * depósito del banco, juntas y cada una una sola vez.
 *
 * ── POR QUÉ NO SE DUPLICA ──
 * Porque los dos orígenes NO se mezclan. O la cédula lee CFDI, o lee pólizas.
 * Un CFDI contabilizado ya es una póliza: sumar los dos sería contar el mismo
 * ingreso dos veces. La pantalla elige uno y dice cuál.
 *
 * ── LA MISMA REGLA QUE EL ESTADO DE RESULTADOS ──
 * Cuentas de resultados por `tipo` O por agrupador SAT (4 = ingresos,
 * 5/6/7 = costos y gastos) —hay catálogos importados con el `tipo` mal puesto—,
 * y FUERA las pólizas de cierre (`regla LIKE 'cierre%'`), que ponen las
 * nominales en cero: sin eso, diciembre se comería el año.
 */
async function porMesContabilidad(
  companyId: string, anio: number, lado: 'ingresos' | 'deducciones',
): Promise<MesAgg[]> {
  const meses: MesAgg[] = Array.from({ length: 12 }, mesVacio);
  const esIng = lado === 'ingresos';

  const r = await query<any>(
    `SELECT EXTRACT(MONTH FROM e.fecha)::int AS mes,
            COALESCE(SUM(CASE WHEN ${esIng
              ? `a.tipo='INGRESO' OR LEFT(COALESCE(a.codigo_agrupador,''),1)='4'`
              : `a.tipo IN ('COSTO','GASTO') OR LEFT(COALESCE(a.codigo_agrupador,''),1) IN ('5','6','7')`}
                 THEN ${esIng ? '(l.abono - l.cargo)' : '(l.cargo - l.abono)'} ELSE 0 END),0)::float AS base,
            COALESCE(SUM(CASE WHEN COALESCE(a.codigo_agrupador,'') LIKE $3
                 THEN ${esIng ? '(l.abono - l.cargo)' : '(l.cargo - l.abono)'} ELSE 0 END),0)::float AS iva
       FROM journal_lines l
       JOIN journal_entries e ON e.id = l.entry_id
       JOIN accounting_accounts a ON a.id = l.account_id
      WHERE e.company_id=$1 AND EXTRACT(YEAR FROM e.fecha)=$2
        AND COALESCE(e.regla,'') NOT LIKE 'cierre%'
      GROUP BY mes`,
    // IVA trasladado (208) del lado del ingreso; IVA acreditable PAGADO (118)
    // del lado de la deducción. El pendiente (119/209) todavía no es del mes.
    [companyId, anio, esIng ? '208%' : '118%']);

  for (const row of r.rows) {
    const m = Number(row.mes); if (m < 1 || m > 12) continue;
    const base = r2(row.base); const iva = r2(row.iva);
    if (base === 0 && iva === 0) continue;
    const a = meses[m - 1];
    // La tasa se deduce del IVA contra la base, igual que en las pólizas
    // manuales: ~16 %, ~8 % o cero (tasa cero o exento).
    const tasa = base > 0 ? iva / base : 0;
    if (tasa >= 0.15) { a.base16 += base; a.iva16 += iva; }
    else if (tasa >= 0.07) { a.base8 += base; a.iva8 += iva; }
    else { a.base0 += base; }
    a.subtotal += base;
  }
  return meses.map(redondearMes);
}

/** El origen de los números de una cédula: los CFDI o las pólizas. */
export type OrigenCedula = 'cfdi' | 'contabilidad';

/** Un solo lugar que decide de dónde salen los meses, para que las cuatro
 *  cédulas no se contradigan entre ellas. */
async function mesesDe(
  companyId: string, anio: number, lado: 'ingresos' | 'deducciones',
  origen: OrigenCedula, base: 'flujo' | 'devengado' = 'flujo',
): Promise<MesAgg[]> {
  if (origen === 'contabilidad') return porMesContabilidad(companyId, anio, lado);
  const dir: 'emitidos' | 'recibidos' = lado === 'ingresos' ? 'emitidos' : 'recibidos';
  return base === 'devengado'
    ? porMesDevengado(companyId, dir, anio)
    : porMesFlujo(companyId, dir, anio);
}

/* ═══════════════ DE DÓNDE SALEN (O NO SALEN) LOS NÚMEROS ═══════════════
 *
 * Una cédula en ceros no dice si es que no hubo ingresos, si los comprobantes
 * no han llegado, o si son todos PPD que nadie ha cobrado todavía. Las tres
 * cosas se ven igual en pantalla y las tres se arreglan distinto, así que la
 * pantalla tiene que poder decir cuál es.
 *
 * Esto NO entra en el cálculo: es el recuento de lo que hay en cada fuente,
 * para enseñarlo debajo de la tabla.
 */
export async function fuenteCedulas(companyId: string, anio: number) {
  const uno = async (sql: string, params: any[]) =>
    Number((await query<any>(sql, params)).rows[0]?.n || 0);

  const [
    bovedaI, bovedaIpue, bovedaP, bovedaSinXml, bovedaRecibidos,
    nexoTimbradas, nexoPue, nexoReps, nexoBorrador,
  ] = await Promise.all([
    uno(`SELECT COUNT(*) n FROM cfdi_recibidos WHERE company_id=$1 AND direccion='emitidos'
           AND tipo_comprobante='I' AND xml IS NOT NULL
           AND (estado_sat IS NULL OR estado_sat <> 'Cancelado')
           AND EXTRACT(YEAR FROM fecha_emision)=$2`, [companyId, anio]),
    uno(`SELECT COUNT(*) n FROM cfdi_recibidos WHERE company_id=$1 AND direccion='emitidos'
           AND tipo_comprobante='I' AND metodo_pago='PUE' AND xml IS NOT NULL
           AND (estado_sat IS NULL OR estado_sat <> 'Cancelado')
           AND EXTRACT(YEAR FROM fecha_emision)=$2`, [companyId, anio]),
    uno(`SELECT COUNT(*) n FROM cfdi_recibidos WHERE company_id=$1 AND direccion='emitidos'
           AND tipo_comprobante='P' AND xml IS NOT NULL
           AND (estado_sat IS NULL OR estado_sat <> 'Cancelado')
           AND EXTRACT(YEAR FROM fecha_emision)=$2`, [companyId, anio]),
    // Filas que llegaron por METADATO (la lista del SAT) y todavía sin XML: no
    // se pueden sumar, porque el desglose de impuestos vive en el comprobante.
    uno(`SELECT COUNT(*) n FROM cfdi_recibidos WHERE company_id=$1 AND direccion='emitidos'
           AND xml IS NULL AND EXTRACT(YEAR FROM fecha_emision)=$2`, [companyId, anio]),
    uno(`SELECT COUNT(*) n FROM cfdi_recibidos WHERE company_id=$1 AND direccion='recibidos'
           AND xml IS NOT NULL AND EXTRACT(YEAR FROM fecha_emision)=$2`, [companyId, anio]),
    uno(`SELECT COUNT(*) n FROM invoices WHERE company_id=$1 AND cfdi_type='I' AND is_stamped=true
           AND cfdi_uuid IS NOT NULL AND status NOT IN ('DRAFT','CANCELLED') AND deleted_at IS NULL
           AND EXTRACT(YEAR FROM date_issued)=$2`, [companyId, anio]),
    uno(`SELECT COUNT(*) n FROM invoices WHERE company_id=$1 AND cfdi_type='I' AND is_stamped=true
           AND payment_method='PUE' AND cfdi_uuid IS NOT NULL
           AND status NOT IN ('DRAFT','CANCELLED') AND deleted_at IS NULL
           AND EXTRACT(YEAR FROM date_issued)=$2`, [companyId, anio]),
    uno(`SELECT COUNT(*) n FROM payments WHERE company_id=$1 AND document_status='STAMPED'
           AND uuid IS NOT NULL AND deleted_at IS NULL
           AND EXTRACT(YEAR FROM payment_date)=$2`, [companyId, anio]),
    // Facturas capturadas pero SIN timbrar: no son ingreso fiscal, y son la
    // explicación más común de «yo sí facturé y no aparece».
    uno(`SELECT COUNT(*) n FROM invoices WHERE company_id=$1 AND deleted_at IS NULL
           AND (is_stamped IS NOT TRUE OR status='DRAFT')
           AND EXTRACT(YEAR FROM date_issued)=$2`, [companyId, anio]),
  ]);

  /* Y lo que hay del lado de la CONTABILIDAD: si las pólizas sí traen ingresos,
   * la cédula tiene de dónde salir aunque no haya un solo CFDI emitido. */
  const cont = await porMesContabilidad(companyId, anio, 'ingresos');
  const contTotal = r2(cont.reduce((a, m) => a + m.subtotal, 0));
  const contMeses = cont.filter((m) => m.subtotal !== 0).length;

  const ppdSinCobro = Math.max(0, bovedaI - bovedaIpue) + Math.max(0, nexoTimbradas - nexoPue);
  const cuentanEnFlujo = bovedaIpue + bovedaP + nexoPue + nexoReps;

  /* El diagnóstico en una frase, que es lo que alguien va a leer. */
  let diagnostico: string;
  if (cuentanEnFlujo === 0 && contTotal > 0) {
    diagnostico = `No hay comprobantes emitidos en ${anio}, pero la contabilidad sí tiene ingresos ` +
      `(${contMeses} mes(es)). Pon el origen en «Contabilidad» para que la cédula salga de las pólizas.`;
  } else if (cuentanEnFlujo > 0) {
    diagnostico = `${cuentanEnFlujo} comprobante(s) entran a la cédula en base de flujo.`;
  } else if (nexoBorrador > 0 && bovedaI + nexoTimbradas === 0) {
    diagnostico = `Hay ${nexoBorrador} factura(s) capturadas pero SIN timbrar en ${anio}: ` +
      'una factura sin timbrar no es ingreso fiscal y no entra a la cédula.';
  } else if (ppdSinCobro > 0) {
    diagnostico = `Los ${ppdSinCobro} comprobante(s) del año son PPD y no hay complementos de pago timbrados: ` +
      'en base de flujo el ingreso se reconoce al COBRARSE, así que la cédula está bien en ceros hasta que se timbre el complemento.';
  } else if (bovedaSinXml > 0) {
    diagnostico = `Hay ${bovedaSinXml} comprobante(s) emitidos en la bóveda SOLO como metadato, sin su XML: ` +
      'el desglose de impuestos vive en el comprobante, así que baja los XML en XML del SAT para que entren.';
  } else {
    diagnostico = `No hay ningún comprobante emitido en ${anio}: ni en la bóveda del SAT ni timbrado en NEXO. ` +
      'Si facturas fuera de NEXO, baja los XML en XML del SAT.';
  }

  return {
    anio,
    boveda: { emitidosI: bovedaI, emitidosPue: bovedaIpue, complementos: bovedaP,
              soloMetadato: bovedaSinXml, recibidos: bovedaRecibidos },
    nexo: { timbradas: nexoTimbradas, pue: nexoPue, complementos: nexoReps, sinTimbrar: nexoBorrador },
    contabilidad: { meses: contMeses, ingresos: contTotal },
    cuentanEnFlujo, ppdSinCobro, diagnostico,
  };
}

/** La tarifa ISR mensual (Art. 96) del año, para derivar la acumulada del mes. */
async function tarifaMensual(anio: number) {
  const r = await query<any>(
    `SELECT limite_inferior, limite_superior, cuota_fija, porcentaje
       FROM nomina_tarifa_isr WHERE anio=$1 AND periodicidad='MENSUAL'
      ORDER BY limite_inferior`, [anio]);
  if (!r.rows.length) {
    throw new ValidationError(`Faltan las tarifas de ISR mensual de ${anio}. Cárgalas en Nómina → Parámetros.`);
  }
  return r.rows.map((t: any) => ({
    li: Number(t.limite_inferior), ls: t.limite_superior == null ? Infinity : Number(t.limite_superior),
    cuota: Number(t.cuota_fija), pct: Number(t.porcentaje),
  }));
}

/** ISR sobre una base con la tarifa ACUMULADA al mes N (tarifa mensual × N). */
function isrDeBase(base: number, tarifa: Array<{ li: number; ls: number; cuota: number; pct: number }>, n: number) {
  if (base <= 0) return { li: 0, excedente: 0, pct: 0, marginal: 0, cuota: 0, determinado: 0 };
  // Renglón cuya (li×n) ≤ base ≤ (ls×n).
  let row = tarifa[0];
  for (const t of tarifa) { if (base >= t.li * n) row = t; else break; }
  const li = r2(row.li * n), cuota = r2(row.cuota * n);
  const excedente = r2(base - li);
  const marginal = r2(excedente * row.pct);
  return { li, excedente, pct: row.pct, marginal, cuota, determinado: r2(marginal + cuota) };
}

/** Cédula de ISR — PF con Actividad Empresarial y Profesional (612). */
export async function cedulaIsrPF(companyId: string, anio: number, origen: OrigenCedula = 'cfdi') {
  const [ingresos, deducciones, tarifa] = await Promise.all([
    mesesDe(companyId, anio, 'ingresos', origen),
    mesesDe(companyId, anio, 'deducciones', origen),
    tarifaMensual(anio),
  ]);

  const filas: any[] = [];
  let ingAcum = 0, dedAcum = 0, isrRetAcum = 0, pagosPrevios = 0;
  for (let i = 0; i < 12; i++) {
    const ingMes = ingresos[i].subtotal;
    const dedMes = deducciones[i].subtotal;
    ingAcum = r2(ingAcum + ingMes);
    dedAcum = r2(dedAcum + dedMes);
    isrRetAcum = r2(isrRetAcum + ingresos[i].isrRet);
    const base = Math.max(0, r2(ingAcum - dedAcum));
    const t = isrDeBase(base, tarifa, i + 1);
    const porPagar = Math.max(0, r2(t.determinado - pagosPrevios - isrRetAcum));
    filas.push({
      mes: MESES[i], n: i + 1,
      ingresoMes: ingMes, ingresoAcum: ingAcum,
      deduccionMes: dedMes, deduccionAcum: dedAcum,
      base, limiteInferior: t.li, excedente: t.excedente, pct: t.pct,
      marginal: t.marginal, cuotaFija: t.cuota, determinado: t.determinado,
      pagosProvPrevios: pagosPrevios, isrRetenidoAcum: isrRetAcum, isrPorPagar: porPagar,
    });
    pagosPrevios = r2(pagosPrevios + porPagar);
  }
  return { anio, origen, regimen: '612', filas };
}

/** Cédula de IVA (mensual definitivo) — para cualquier régimen. */
export async function cedulaIva(companyId: string, anio: number, origen: OrigenCedula = 'cfdi') {
  const [ing, ded] = await Promise.all([
    mesesDe(companyId, anio, 'ingresos', origen),
    mesesDe(companyId, anio, 'deducciones', origen),
  ]);
  const filas: any[] = [];
  let saldoFavor = 0;
  for (let i = 0; i < 12; i++) {
    const trasladado = r2(ing[i].iva16 + ing[i].iva8 - ing[i].ivaRet);   // menos lo que le retuvieron
    const acreditable = r2(ded[i].iva16 + ded[i].iva8);
    const aCargoBruto = Math.max(0, r2(trasladado - acreditable));
    const aFavorMes = Math.max(0, r2(acreditable - trasladado));
    // El saldo a favor previo reduce el cargo; lo que sobra se arrastra.
    const acreditadoDeSaldo = Math.min(saldoFavor, aCargoBruto);
    const aCargo = r2(aCargoBruto - acreditadoDeSaldo);
    saldoFavor = r2(saldoFavor - acreditadoDeSaldo + aFavorMes);
    filas.push({
      mes: MESES[i], n: i + 1,
      base16Ing: ing[i].base16, base8Ing: ing[i].base8, base0Ing: ing[i].base0, exentoIng: ing[i].exento,
      trasladado16: ing[i].iva16, trasladado8: ing[i].iva8, ivaRetenido: ing[i].ivaRet, trasladado,
      baseAcred: r2(ded[i].base16 + ded[i].base8), acreditable16: ded[i].iva16, acreditable8: ded[i].iva8, acreditable,
      aCargoPeriodo: aCargoBruto, aFavorPeriodo: aFavorMes, saldoFavorArrastre: saldoFavor, aCargo,
    });
  }
  return { anio, origen, filas };
}

/* Tarifa mensual del RESICO (Art. 113-E LISR): tasa sobre ingresos cobrados.
 *
 * Las tasas (1.00 % a 2.50 %) no se han movido nunca. Lo que cambia es el ÚLTIMO
 * escalón, que es el tope de ingresos del régimen: 3,500,000 hasta 2026 y
 * 5,000,000 a partir de 2027 (reforma DOF 13-11-2026, en vigor el 1-ene-2027).
 *
 * Va POR AÑO a propósito: la cédula se consulta de ejercicios viejos, así que un
 * solo número falsearía el papel de trabajo de 2026 y anteriores. Cuando la LISR
 * vuelva a mover el tope, se agrega un renglón arriba y ya.
 */
const TOPES_RESICO: Array<{ desde: number; tope: number; fundamento: string }> = [
  { desde: 2027, tope: 5000000, fundamento: 'Art. 113-E LISR reformado (DOF 13-11-2026)' },
  { desde: 2022, tope: 3500000, fundamento: 'Art. 113-E LISR (DOF 12-11-2021)' },
];
const topeResico = (anio: number) =>
  (TOPES_RESICO.find((t) => anio >= t.desde) || TOPES_RESICO[TOPES_RESICO.length - 1]).tope;

const tablaResico = (anio: number): Array<{ hasta: number; tasa: number }> => [
  { hasta: 25000, tasa: 0.01 },
  { hasta: 50000, tasa: 0.011 },
  { hasta: 83333.33, tasa: 0.015 },
  { hasta: 208333.33, tasa: 0.02 },
  { hasta: topeResico(anio), tasa: 0.025 },
];
const tasaResico = (ingreso: number, anio: number) => {
  const tabla = tablaResico(anio);
  return (tabla.find((t) => ingreso <= t.hasta) || tabla[tabla.length - 1]).tasa;
};

/**
 * Cédula de ISR — Régimen Simplificado de Confianza (626, PF): el ISR del mes es
 * los ingresos EFECTIVAMENTE COBRADOS × la tasa de la tabla (SIN deducciones para
 * ISR); menos el ISR retenido (1.25 % que retienen las personas morales, Art. 113-J).
 */
export async function cedulaResico(companyId: string, anio: number, origen: OrigenCedula = 'cfdi') {
  const ing = await mesesDe(companyId, anio, 'ingresos', origen);
  const filas: any[] = [];
  for (let i = 0; i < 12; i++) {
    const ingreso = ing[i].subtotal;
    const tasa = tasaResico(ingreso, anio);
    const determinado = r2(ingreso * tasa);
    const isrRet = ing[i].isrRet;
    const porPagar = Math.max(0, r2(determinado - isrRet));
    filas.push({ mes: MESES[i], n: i + 1, ingreso, tasa, isrDeterminado: determinado, isrRetenido: isrRet, isrPorPagar: porPagar });
  }
  return { anio, origen, regimen: '626', filas };
}

/** Agrupa por mes en base DEVENGADA (todos los tipo I en su mes de emisión). Para
 *  personas MORALES (601), cuyo ISR provisional es sobre ingresos NOMINALES. */
async function porMesDevengado(companyId: string, direccion: 'emitidos' | 'recibidos', anio: number): Promise<MesAgg[]> {
  const meses: MesAgg[] = Array.from({ length: 12 }, mesVacio);
  const r = await query<any>(
    `SELECT EXTRACT(MONTH FROM fecha_emision)::int AS mes, xml
       FROM cfdi_recibidos
      WHERE company_id=$1 AND direccion=$2 AND tipo_comprobante='I' AND xml IS NOT NULL
        AND (estado_sat IS NULL OR estado_sat <> 'Cancelado')
        AND EXTRACT(YEAR FROM fecha_emision) = $3`,
    [companyId, direccion, anio]);
  for (const row of r.rows) {
    const m = Number(row.mes); if (m < 1 || m > 12) continue;
    sumaImp(meses[m - 1], impuestosDeXml(String(row.xml)), isrRetenidoDeXml(String(row.xml)));
  }

  // Lo timbrado en NEXO que la bóveda todavía no tiene (ver `porMesFlujo`). En
  // devengado entra TODO el tipo I al emitirse, PUE y PPD por igual: el ISR de
  // la moral es sobre ingresos nominales, no sobre lo cobrado.
  if (direccion === 'emitidos') {
    const propias = await query<any>(
      `SELECT EXTRACT(MONTH FROM i.date_issued)::int AS mes, i.xml_content AS xml,
              i.subtotal::float AS subtotal, i.discount::float AS descuento,
              i.tax_transferred::float AS iva, i.tax_retained_isr::float AS isr_ret
         FROM invoices i
        WHERE i.company_id=$1 AND i.cfdi_type='I'
          AND i.is_stamped = true AND i.cfdi_uuid IS NOT NULL
          AND i.status NOT IN ('DRAFT','CANCELLED') AND i.deleted_at IS NULL
          AND EXTRACT(YEAR FROM i.date_issued) = $2
          AND NOT EXISTS (SELECT 1 FROM cfdi_recibidos c
                           WHERE c.company_id = i.company_id AND c.direccion='emitidos'
                             AND c.uuid = UPPER(i.cfdi_uuid) AND c.xml IS NOT NULL)`,
      [companyId, anio]);
    for (const row of propias.rows) {
      const m = Number(row.mes); if (m < 1 || m > 12) continue;
      if (row.xml) { sumaImp(meses[m - 1], impuestosDeXml(String(row.xml)), isrRetenidoDeXml(String(row.xml))); continue; }
      const base = r2(Number(row.subtotal || 0) - Number(row.descuento || 0));
      const iva = r2(row.iva); const a = meses[m - 1];
      const tasa = base > 0 ? iva / base : 0;
      if (tasa >= 0.15) { a.base16 += base; a.iva16 += iva; }
      else if (tasa >= 0.07) { a.base8 += base; a.iva8 += iva; }
      else { a.base0 += base; }
      a.subtotal += base;
      a.isrRet += r2(row.isr_ret);
    }
  }

  return meses.map(redondearMes);
}

/** Coeficiente de utilidad capturado (empresa/año); 0 si no se ha capturado. */
export async function getCoeficiente(companyId: string, anio: number): Promise<number> {
  const r = await query<any>(`SELECT coeficiente FROM cedula_pm_coeficiente WHERE company_id=$1 AND anio=$2`, [companyId, anio]);
  return r.rows.length ? Number(r.rows[0].coeficiente) : 0;
}
export async function setCoeficiente(companyId: string, anio: number, coef: any): Promise<{ coeficiente: number }> {
  const c = Math.max(0, Number(coef) || 0);
  if (c > 9.9999) throw new ValidationError('El coeficiente parece inválido (debe ir en fracción, p. ej. 0.1234).');
  await query(
    `INSERT INTO cedula_pm_coeficiente (company_id, anio, coeficiente, updated_at) VALUES ($1,$2,$3,NOW())
     ON CONFLICT (company_id, anio) DO UPDATE SET coeficiente=EXCLUDED.coeficiente, updated_at=NOW()`,
    [companyId, anio, c]);
  return { coeficiente: c };
}

/**
 * Cédula ISR — Persona Moral, Régimen General de Ley (601): pago provisional con el
 * COEFICIENTE DE UTILIDAD. Ingresos NOMINALES acumulados × coeficiente = utilidad
 * estimada; × 30 % = ISR; − pérdidas amortizables − pagos provisionales previos −
 * ISR retenido = por pagar.
 *
 * DESDE 2027 EL COEFICIENTE PUEDE VENIR AJUSTADO
 * El transitorio de la reforma (DOF 13-11-2026) manda multiplicar el coeficiente
 * por 1.0658 o por 2.6162 —según cuánto deducía la empresa en su última anual—
 * cuando esa anual pasó de 50 millones de ingresos. Y el Art. 78-D topa la
 * pérdida que se puede amortizar en el pago provisional a la MITAD de la
 * utilidad. Las dos cosas sólo aplican a quien no esté exceptuado por el 78-E.
 *
 * El ajuste NO se inventa: sale de lo que el usuario capturó de su última anual
 * en el papel de trabajo del Capítulo X. Sin esos datos, el coeficiente queda
 * como estaba y la cédula lo dice.
 */
export async function cedulaPM601(companyId: string, anio: number, origen: OrigenCedula = 'cfdi') {
  const [ing, coefBase, captura] = await Promise.all([
    mesesDe(companyId, anio, 'ingresos', origen, 'devengado'),
    getCoeficiente(companyId, anio),
    getCapturaCapituloX(companyId, anio),
  ]);

  const ajuste = anio >= PRIMER_ANIO_CAPITULO_X
    ? coeficienteUtilidad2027(
        coefBase, captura.ingresos_ultima_anual, captura.deducciones_ultima_anual, captura.excepciones)
    : { coeficiente: coefBase, factor: 1, aplicaAjuste: false,
        motivo: `El transitorio del coeficiente aplica a partir de ${PRIMER_ANIO_CAPITULO_X}.` };
  const coef = ajuste.coeficiente;

  const filas: any[] = [];
  let ingAcum = 0, isrRetAcum = 0, pagosPrevios = 0;
  let perdidasPendientes = captura.perdidas_pendientes;

  for (let i = 0; i < 12; i++) {
    const ingMes = ing[i].subtotal;
    ingAcum = r2(ingAcum + ingMes);
    isrRetAcum = r2(isrRetAcum + ing[i].isrRet);
    const utilidad = r2(ingAcum * coef);

    /* La pérdida se amortiza contra la utilidad ACUMULADA del pago, así que se
     * recalcula cada mes desde el saldo original; no se va restando mes a mes. */
    const tope = ajuste.aplicaAjuste
      ? perdidaEnPagoProvisional78D(utilidad, captura.perdidas_pendientes)
      : { aplicables: r2(Math.min(utilidad, captura.perdidas_pendientes)),
          limite: utilidad, pendientes: 0 };
    const perdidaAplicada = tope.aplicables;
    perdidasPendientes = r2(Math.max(0, captura.perdidas_pendientes - perdidaAplicada));

    const base = r2(Math.max(0, utilidad - perdidaAplicada));
    const determinado = r2(base * 0.30);
    const porPagar = Math.max(0, r2(determinado - pagosPrevios - isrRetAcum));
    filas.push({
      mes: MESES[i], n: i + 1, ingresoMes: ingMes, ingresoAcum: ingAcum,
      coeficiente: coef, utilidad,
      perdidaAplicada, topePerdida: tope.limite, baseGravable: base,
      tasa: 0.30, isrDeterminado: determinado,
      pagosProvPrevios: pagosPrevios, isrRetenidoAcum: isrRetAcum, isrPorPagar: porPagar,
    });
    pagosPrevios = r2(pagosPrevios + porPagar);
  }

  return {
    anio, origen, regimen: '601', coeficiente: coef, filas,
    coeficienteBase: coefBase,
    ajusteCoeficiente: ajuste,
    perdidasPendientes,
    avisos: ajuste.aplicaAjuste
      ? [`Coeficiente ajustado por el transitorio 2027: ${coefBase} × ${ajuste.factor} = ${coef}. ${ajuste.motivo}`,
         'La pérdida amortizable en el pago provisional está topada al 50 % de la utilidad (Art. 78-D).']
      : [],
  };
}


/* ═══════════════ CAPÍTULO X + ART. 28-XXXII (LISR 2027) ═══════════════
 *
 * El papel de trabajo anual de la persona moral grande. El cálculo vive en
 * `lisr-2027.ts` (motor puro, probado contra el texto del decreto); aquí sólo se
 * juntan los datos: lo que NEXO puede proponer desde los CFDI y lo que el
 * usuario captura porque no está en ningún comprobante.
 *
 * DESDE CUÁNDO
 * El Capítulo X entra en vigor el 1-ene-2027. Para ejercicios anteriores la
 * cédula se calcula igual —sirve para simular qué habría pasado— pero lo dice.
 */

export const PRIMER_ANIO_CAPITULO_X = 2027;

export interface CapturaCapituloX {
  perdidas_pendientes: number;
  deducciones_arrastradas: number;
  intereses_arrastrados: number;
  intereses_a_cargo: number;
  intereses_a_favor: number;
  deduccion_inversiones: number;
  ptu_pagada: number;
  umbral_intereses: number | null;
  ingresos_acumulables: number | null;
  deducciones_autorizadas: number | null;
  excepciones: string[];
  ingresos_ultima_anual: number;
  deducciones_ultima_anual: number;
  notas: string | null;
}

const CAPTURA_VACIA: CapturaCapituloX = {
  perdidas_pendientes: 0, deducciones_arrastradas: 0, intereses_arrastrados: 0,
  intereses_a_cargo: 0, intereses_a_favor: 0, deduccion_inversiones: 0, ptu_pagada: 0,
  umbral_intereses: null, ingresos_acumulables: null, deducciones_autorizadas: null,
  excepciones: [], ingresos_ultima_anual: 0, deducciones_ultima_anual: 0, notas: null,
};

export async function getCapturaCapituloX(companyId: string, anio: number): Promise<CapturaCapituloX> {
  const r = await query<any>(
    'SELECT * FROM cedula_capitulo_x WHERE company_id=$1 AND anio=$2', [companyId, anio]);
  if (!r.rows[0]) return { ...CAPTURA_VACIA };
  const x = r.rows[0];
  const n = (v: any) => Number(v) || 0;
  return {
    perdidas_pendientes: n(x.perdidas_pendientes),
    deducciones_arrastradas: n(x.deducciones_arrastradas),
    intereses_arrastrados: n(x.intereses_arrastrados),
    intereses_a_cargo: n(x.intereses_a_cargo),
    intereses_a_favor: n(x.intereses_a_favor),
    deduccion_inversiones: n(x.deduccion_inversiones),
    ptu_pagada: n(x.ptu_pagada),
    umbral_intereses: x.umbral_intereses == null ? null : n(x.umbral_intereses),
    ingresos_acumulables: x.ingresos_acumulables == null ? null : n(x.ingresos_acumulables),
    deducciones_autorizadas: x.deducciones_autorizadas == null ? null : n(x.deducciones_autorizadas),
    excepciones: Array.isArray(x.excepciones) ? x.excepciones : [],
    ingresos_ultima_anual: n(x.ingresos_ultima_anual),
    deducciones_ultima_anual: n(x.deducciones_ultima_anual),
    notas: x.notas || null,
  };
}

/** Guarda la captura. Los importes negativos se rechazan: ninguno lo admite. */
export async function setCapturaCapituloX(
  companyId: string, anio: number, d: any, userId?: string,
): Promise<CapturaCapituloX> {
  const n = (v: any, etiqueta: string) => {
    const x = Number(v ?? 0);
    if (!Number.isFinite(x) || x < 0) throw new ValidationError(`${etiqueta}: pon una cantidad válida, sin signo negativo.`);
    return Math.round(x * 100) / 100;
  };
  const opcional = (v: any, etiqueta: string) =>
    v === null || v === undefined || v === '' ? null : n(v, etiqueta);

  const excepciones: string[] = Array.isArray(d?.excepciones)
    ? d.excepciones.filter((e: any) => EXCEPCIONES_78E.some((x) => x.clave === e))
    : [];

  await query(
    `INSERT INTO cedula_capitulo_x
       (company_id, anio, perdidas_pendientes, deducciones_arrastradas, intereses_arrastrados,
        intereses_a_cargo, intereses_a_favor, deduccion_inversiones, ptu_pagada,
        umbral_intereses, ingresos_acumulables, deducciones_autorizadas, excepciones,
        ingresos_ultima_anual, deducciones_ultima_anual, notas, updated_by, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,NOW())
     ON CONFLICT (company_id, anio) DO UPDATE SET
       perdidas_pendientes = EXCLUDED.perdidas_pendientes,
       deducciones_arrastradas = EXCLUDED.deducciones_arrastradas,
       intereses_arrastrados = EXCLUDED.intereses_arrastrados,
       intereses_a_cargo = EXCLUDED.intereses_a_cargo,
       intereses_a_favor = EXCLUDED.intereses_a_favor,
       deduccion_inversiones = EXCLUDED.deduccion_inversiones,
       ptu_pagada = EXCLUDED.ptu_pagada,
       umbral_intereses = EXCLUDED.umbral_intereses,
       ingresos_acumulables = EXCLUDED.ingresos_acumulables,
       deducciones_autorizadas = EXCLUDED.deducciones_autorizadas,
       excepciones = EXCLUDED.excepciones,
       ingresos_ultima_anual = EXCLUDED.ingresos_ultima_anual,
       deducciones_ultima_anual = EXCLUDED.deducciones_ultima_anual,
       notas = EXCLUDED.notas, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
    [companyId, anio,
     n(d?.perdidas_pendientes, 'Pérdidas pendientes'),
     n(d?.deducciones_arrastradas, 'Deducciones arrastradas'),
     n(d?.intereses_arrastrados, 'Intereses arrastrados'),
     n(d?.intereses_a_cargo, 'Intereses a cargo'),
     n(d?.intereses_a_favor, 'Intereses a favor'),
     n(d?.deduccion_inversiones, 'Deducción de inversiones'),
     n(d?.ptu_pagada, 'PTU pagada'),
     opcional(d?.umbral_intereses, 'Umbral de intereses'),
     opcional(d?.ingresos_acumulables, 'Ingresos acumulables'),
     opcional(d?.deducciones_autorizadas, 'Deducciones autorizadas'),
     excepciones,
     n(d?.ingresos_ultima_anual, 'Ingresos de la última anual'),
     n(d?.deducciones_ultima_anual, 'Deducciones de la última anual'),
     (d?.notas || '').slice(0, 4000) || null,
     userId || null],
  );
  return getCapturaCapituloX(companyId, anio);
}

/**
 * El papel de trabajo completo del ejercicio.
 *
 * Los ingresos acumulables y las deducciones autorizadas se PROPONEN desde los
 * CFDI en base devengada —que es la del Título II— y quien captura puede
 * pisarlos con los de su declaración, que es el número bueno. Se devuelven los
 * dos, propuesto y usado, para que se vea de dónde salió cada cosa.
 */
export async function cedulaCapituloXAnual(
  companyId: string, anio: number, origen: OrigenCedula = 'cfdi',
) {
  const [ing, ded, captura] = await Promise.all([
    mesesDe(companyId, anio, 'ingresos', origen, 'devengado'),
    mesesDe(companyId, anio, 'deducciones', origen, 'devengado'),
    getCapturaCapituloX(companyId, anio),
  ]);

  const propuesto = {
    ingresosAcumulables: r2(ing.reduce((a, m) => a + m.subtotal, 0)),
    deduccionesAutorizadas: r2(ded.reduce((a, m) => a + m.subtotal, 0)),
  };
  const ingresos = captura.ingresos_acumulables ?? propuesto.ingresosAcumulables;
  const deducciones = captura.deducciones_autorizadas ?? propuesto.deduccionesAutorizadas;

  const cedula = cedulaCapituloX({
    anio,
    ingresosAcumulables: ingresos,
    deduccionesAutorizadas: deducciones,
    deduccionesArrastradas: captura.deducciones_arrastradas,
    perdidasPendientes: captura.perdidas_pendientes,
    ptuPagada: captura.ptu_pagada,
    excepciones: captura.excepciones,
    intereses: {
      interesesACargo: captura.intereses_a_cargo,
      interesesAFavor: captura.intereses_a_favor,
      deduccionInversiones: captura.deduccion_inversiones,
      arrastreAnterior: captura.intereses_arrastrados,
      umbralAsignado: captura.umbral_intereses ?? undefined,
      porcentaje: anio >= PRIMER_ANIO_CAPITULO_X
        ? PORCENTAJE_INTERESES_2027 : PORCENTAJE_INTERESES_HASTA_2026,
    },
  });

  const avisos: string[] = [];
  if (anio < PRIMER_ANIO_CAPITULO_X) {
    avisos.push(
      `El Capítulo X entra en vigor el 01/01/${PRIMER_ANIO_CAPITULO_X}. Para ${anio} este papel ` +
      'de trabajo es una simulación: el ISR del ejercicio se determina sin estos topes.',
    );
  }
  if (captura.ingresos_acumulables == null || captura.deducciones_autorizadas == null) {
    avisos.push(
      `Los ingresos y las deducciones salen de ${origen === 'contabilidad'
        ? 'las pólizas de la contabilidad' : 'los CFDI en base devengada'}. Son una propuesta: ` +
      'captura los de tu declaración si no coinciden (la depreciación, el ajuste anual por ' +
      'inflación y el costo de lo vendido no están en un comprobante).',
    );
  }
  if (cedula.sujeto.aplica && captura.deduccion_inversiones === 0 && captura.intereses_a_cargo > 0) {
    avisos.push(
      'Capturaste intereses a cargo pero la deducción de inversiones va en cero: esa deducción ' +
      'SUMA a la utilidad fiscal ajustada, así que dejarla vacía baja el límite y rechaza ' +
      'intereses de más.',
    );
  }

  return {
    origen, propuesto, captura, avisos,
    excepciones: EXCEPCIONES_78E,
    ...cedula,
  };
}

/* ─────────────── PLATAFORMAS DIGITALES (625) ─────────────── */

/** Actividades de plataformas con su tasa de retención de ISR (Art. 113-A LISR). */
export const ACTIVIDADES_PLATAFORMA: Array<{ clave: string; nombre: string; tasaIsr: number }> = [
  { clave: 'PASAJE_ENTREGA', nombre: 'Transporte de pasajeros y entrega de bienes', tasaIsr: 0.021 },
  { clave: 'HOSPEDAJE', nombre: 'Servicios de hospedaje', tasaIsr: 0.04 },
  { clave: 'ENAJENACION', nombre: 'Enajenación de bienes y prestación de servicios', tasaIsr: 0.01 },
];
const CLAVES_PLAT = ACTIVIDADES_PLATAFORMA.map((a) => a.clave);

/** Guarda (batch) los ingresos capturados por actividad y mes. */
export async function setPlataformas(companyId: string, anio: number, filas: Array<{ mes: number; actividad: string; ingreso: number }>) {
  let n = 0;
  for (const f of filas || []) {
    const mes = Number(f.mes);
    if (mes < 1 || mes > 12 || !CLAVES_PLAT.includes(f.actividad)) continue;
    await query(
      `INSERT INTO cedula_plataformas (company_id, anio, mes, actividad, ingreso, updated_at)
       VALUES ($1,$2,$3,$4,$5,NOW())
       ON CONFLICT (company_id, anio, mes, actividad) DO UPDATE SET ingreso=EXCLUDED.ingreso, updated_at=NOW()`,
      [companyId, anio, mes, f.actividad, r2(f.ingreso)]);
    n++;
  }
  return { guardadas: n };
}

/**
 * Cédula de Plataformas Digitales (625): por ACTIVIDAD y mes, el ISR retenido por la
 * plataforma (ingreso × tasa Art. 113-A) y el IVA (causado 16 %, retenido 8 %).
 *
 * DE DÓNDE SALE EL INGRESO. Nació como cédula de pura captura porque los CFDI de
 * retención que emite la plataforma no entran a la bóveda como tipo I. Pero el
 * ingreso sí está en el sistema: en los CFDI que el contribuyente emite y cobra
 * o, si no factura todo, en las pólizas. Teclear doce cifras que el sistema ya
 * tiene es trabajo tirado y doce oportunidades de equivocarse, así que la cédula
 * las PROPONE desde el origen elegido —el mismo selector CFDI/Contabilidad de las
 * demás cédulas, y el mismo cálculo, para que no se contradigan entre ellas— y lo
 * capturado manda siempre sobre la propuesta.
 *
 * EL REPARTO ENTRE ACTIVIDADES. El origen da UN ingreso por mes para toda la
 * empresa, y la cédula lo necesita por actividad porque cada una retiene a su
 * tasa (2.1 %, 4 %, 1 %). El reparto no se puede adivinar, así que no se inventa:
 * lo capturado en las otras actividades se respeta y sólo el RESTO se propone, a
 * una sola actividad —la «principal», la que más ingreso tiene capturado en el
 * año; sin nada capturado, la primera—. Así la suma de las tres nunca pasa del
 * ingreso del mes, que es el error que costaría dinero. `disponible` lleva ese
 * resto en TODAS las actividades, para que la pantalla pueda ofrecérselo a otra
 * cuando la principal no sea la que el contribuyente factura.
 */
export async function cedulaPlataformas(
  companyId: string, anio: number, origen: OrigenCedula = 'cfdi',
) {
  const [r, mesesFuente] = await Promise.all([
    query<any>(
      `SELECT mes, actividad, ingreso FROM cedula_plataformas WHERE company_id=$1 AND anio=$2`,
      [companyId, anio]),
    mesesDe(companyId, anio, 'ingresos', origen),
  ]);
  const capt = new Map<string, number>();   // `${mes}|${actividad}` → ingreso capturado
  for (const row of r.rows) capt.set(`${row.mes}|${row.actividad}`, Number(row.ingreso) || 0);
  const capturado = (m: number, clave: string) => r2(capt.get(`${m}|${clave}`) || 0);

  // La principal: la que más tiene capturado en el año; sin captura, la primera.
  const delAnio = (clave: string) => {
    let t = 0;
    for (let m = 1; m <= 12; m++) t += capturado(m, clave);
    return t;
  };
  let principal = ACTIVIDADES_PLATAFORMA[0].clave;
  let mayor = 0;
  for (const a of ACTIVIDADES_PLATAFORMA) {
    const t = delAnio(a.clave);
    if (t > mayor) { mayor = t; principal = a.clave; }
  }

  const fuente = {
    origen,
    filas: mesesFuente.map((m, i) => ({ n: i + 1, mes: MESES[i], importe: r2(m.subtotal) })),
    total: r2(mesesFuente.reduce((a, m) => a + m.subtotal, 0)),
  };

  let propuestas = 0;
  const actividades = ACTIVIDADES_PLATAFORMA.map((act) => {
    const filas = [];
    for (let m = 1; m <= 12; m++) {
      const capturadoMes = capturado(m, act.clave);
      const otras = ACTIVIDADES_PLATAFORMA.reduce(
        (a, o) => (o.clave === act.clave ? a : a + capturado(m, o.clave)), 0);
      // Lo que el origen trae y las demás actividades no se llevaron.
      const disponible = Math.max(0, r2(fuente.filas[m - 1].importe - otras));
      const sugerido = act.clave === principal ? disponible : 0;
      const propuesto = capturadoMes === 0 && sugerido > 0;
      if (propuesto) propuestas++;
      const ingreso = propuesto ? sugerido : capturadoMes;
      filas.push({
        mes: MESES[m - 1], n: m, ingreso,
        capturado: capturadoMes, disponible, sugerido, propuesto,
        isrRetenido: r2(ingreso * act.tasaIsr),
        ivaCausado: r2(ingreso * 0.16),
        ivaRetenido: r2(ingreso * 0.08),
      });
    }
    return {
      clave: act.clave, nombre: act.nombre, tasaIsr: act.tasaIsr,
      principal: act.clave === principal, filas,
    };
  });
  return { anio, origen, principal, fuente, propuestas, actividades };
}

/** El régimen fiscal de la empresa (para activar la cédula correcta). */
export async function regimenEmpresa(companyId: string): Promise<string> {
  const r = await query<any>(`SELECT fiscal_regime FROM companies WHERE id=$1`, [companyId]);
  if (!r.rows.length) throw new NotFoundError('Empresa no encontrada');
  return String(r.rows[0].fiscal_regime || '');
}

/** Qué cédulas tiene sentido enseñarle a ESTA empresa. */
export interface RegimenCedulas {
  regimen: string;
  /** ¿Es retenedora? Hay nómina timbrada o CFDI recibidos con retención. */
  retiene: boolean;
  porNomina: boolean;
  porRetencionesCfdi: boolean;
  /** ¿El régimen permite el acreditamiento del IEPS del diésel? (estimulo-diesel.ts) */
  diesel: { aplica: boolean; razon: string };
  /** Qué sub-pestaña de estímulos le toca a ese régimen (sólo qué se enseña). */
  estimulos: Record<'diesel' | 'casetas' | 'agro' | 'marino', { aplica: boolean; razon: string }>;
}

/**
 * El régimen de la empresa y si además RETIENE.
 *
 * La pantalla esconde las cédulas que no le tocan, y retener no depende del
 * régimen sino de a quién se le paga: cualquier empresa que le pague a un
 * RESICO, a un honorario o a un trabajador es retenedora. Por eso la respuesta
 * no se deduce de `fiscal_regime` sino de lo que hay en la bóveda.
 *
 * La NÓMINA se busca en todo el histórico y la retención en CFDI sólo en el año
 * que se está viendo: un recibo de nómina timbrado una vez vuelve retenedora a
 * la empresa para siempre —hay que seguir enterando y declarando—, mientras que
 * una retención a proveedores es del ejercicio. Pararse en un año vacío no debe
 * esconder la pestaña de quien ya tuvo trabajadores.
 */
export async function regimenCedulas(companyId: string, anio: number): Promise<RegimenCedulas> {
  const regimen = await regimenEmpresa(companyId);
  const r = await query<any>(
    `SELECT
       EXISTS (SELECT 1 FROM cfdi_recibidos
                WHERE company_id=$1 AND direccion='emitidos' AND tipo_comprobante='N') AS nomina,
       EXISTS (SELECT 1 FROM cfdi_recibidos
                WHERE company_id=$1 AND direccion='recibidos'
                  AND tipo_comprobante IN ('I','P')
                  AND EXTRACT(YEAR FROM fecha_emision) = $2
                  AND xml LIKE '%Retencion%') AS retenciones`,
    [companyId, anio],
  );
  const porNomina = r.rows[0]?.nomina === true;
  const porRetencionesCfdi = r.rows[0]?.retenciones === true;
  const rfc = (await query<any>(`SELECT rfc FROM companies WHERE id=$1`, [companyId])).rows[0]?.rfc || '';
  return { regimen, retiene: porNomina || porRetencionesCfdi, porNomina, porRetencionesCfdi,
    diesel: aplicaRegimen(regimen, rfc),
    /* Qué sub-pestaña de estímulos le toca (diésel, casetas, agropecuario, marino). */
    estimulos: estimulosPorRegimen(regimen, rfc) };
}
