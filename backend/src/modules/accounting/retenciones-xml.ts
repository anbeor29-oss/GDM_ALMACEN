/**
 * retenciones-xml — lectura PURA (sin base de datos) de las retenciones que la
 * empresa hace **como RETENEDOR**: lo que le descuenta a sus proveedores y a sus
 * trabajadores y que después entera al SAT.
 *
 * Es el otro lado de la cédula de IVA. Ahí, «IVA retenido» es lo que a la empresa
 * LE retienen sus clientes; aquí es lo que la empresa RETIENE y debe enterar. Son
 * dos renglones distintos de la declaración y confundirlos cuesta dinero.
 *
 * DE DÓNDE SALE CADA CIFRA
 *   · Proveedores → los nodos `Retencion` de los CFDI **recibidos** (el receptor es
 *     quien retiene) y los `RetencionDR`/`RetencionP` de los complementos de pago.
 *   · Nómina      → la deducción 002 (ISR) del complemento de nómina 1.2 de los
 *     CFDI **emitidos** tipo N, menos el subsidio para el empleo ENTREGADO.
 *
 * CÓMO SE LE PONE NOMBRE A CADA RETENCIÓN
 * El CFDI no dice «esto es honorarios». Dice dos cosas que sí son verificables: la
 * **tasa** del nodo de retención y el **régimen fiscal del emisor**. Con eso se
 * clasifica, y en ese orden: primero la tasa, que es la que determinó el importe;
 * el régimen sólo desempata (10 % es honorarios o arrendamiento según el emisor
 * sea 612 o 606). **Lo que no empata con un patrón conocido NO se fuerza**: cae en
 * «Otras retenciones», con su tasa a la vista, para que el contador lo revise. Una
 * retención mal etiquetada se entera en el renglón equivocado de la declaración.
 *
 * Las tasas y los fundamentos son los MISMOS del catálogo de productos y de la
 * pantalla de facturación (TAX_PRESETS): si el sistema retiene 10.6667 % al
 * facturar, aquí tiene que reconocer 10.6667 % al leer.
 */

const attr = (s: string, n: string) => {
  const m = new RegExp(`\\b${n}\\s*=\\s*"([^"]*)"`).exec(s);
  return m ? m[1] : '';
};
const num = (v: any) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
export const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

/* ═══════════════ El catálogo de conceptos ═══════════════ */

export interface ConceptoRetencion {
  clave: string;
  nombre: string;
  /**
   * El mismo concepto en pocas letras, para el PDF.
   *
   * El PDF va apaisado con doce columnas de meses: al renglón le quedan unos
   * 160 puntos y el nombre largo se corta con puntos suspensivos. Se escribe
   * aquí, junto al largo, para que los dos salgan del MISMO catálogo y no
   * puedan acabar diciendo cosas distintas.
   */
  corto: string;
  /** 001 ISR · 002 IVA · 003 IEPS · NOMINA para las de salarios. */
  impuesto: string;
  fundamento: string;
}

export const CONCEPTOS_RETENCION: ConceptoRetencion[] = [
  /* ── ISR a proveedores ── */
  { clave: 'ISR_RESICO', impuesto: '001',
    nombre: 'ISR retenido a RESICO (1.25 %)',
    corto: 'ISR ret. RESICO (1.25 %)',
    fundamento: 'Art. 113-J LISR' },
  { clave: 'ISR_HONORARIOS', impuesto: '001',
    nombre: 'ISR retenido por honorarios / servicios profesionales (10 %)',
    corto: 'ISR ret. honorarios (10 %)',
    fundamento: 'Art. 106, último párrafo, LISR' },
  { clave: 'ISR_ARRENDAMIENTO', impuesto: '001',
    nombre: 'ISR retenido por arrendamiento (10 %)',
    corto: 'ISR ret. arrendamiento (10 %)',
    fundamento: 'Art. 116, último párrafo, LISR' },
  { clave: 'ISR_DIEZ', impuesto: '001',
    nombre: 'ISR retenido 10 % (sin régimen identificado)',
    corto: 'ISR ret. 10 % (sin régimen)',
    fundamento: 'Arts. 106 o 116 LISR — el emisor no declaró un régimen que los distinga' },
  { clave: 'ISR_OTRAS', impuesto: '001',
    nombre: 'Otras retenciones de ISR',
    corto: 'Otras retenciones de ISR',
    fundamento: 'Tasa fuera de los patrones conocidos — revísala' },

  /* ── IVA a proveedores ── */
  { clave: 'IVA_DOS_TERCIOS', impuesto: '002',
    nombre: 'IVA retenido 2/3 — 10.6667 % (honorarios, arrendamiento, comisión)',
    corto: 'IVA ret. 2/3 (10.6667 %)',
    fundamento: 'Art. 1o.-A fr. II inciso a) LIVA y Art. 3 RLIVA' },
  { clave: 'IVA_FLETES', impuesto: '002',
    nombre: 'IVA retenido 4 % — autotransporte terrestre de carga',
    corto: 'IVA ret. 4 % (fletes)',
    fundamento: 'Art. 1o.-A fr. II inciso c) LIVA y Art. 3 fr. II RLIVA' },
  { clave: 'IVA_SERVICIOS_PERSONAL', impuesto: '002',
    nombre: 'IVA retenido 6 % — servicios con personal a disposición',
    corto: 'IVA ret. 6 % (personal)',
    fundamento: 'Art. 1o.-A fr. IV LIVA' },
  { clave: 'IVA_TOTAL', impuesto: '002',
    nombre: 'IVA retenido 100 % (desperdicios, residentes en el extranjero)',
    corto: 'IVA ret. 100 % (desperdicios)',
    fundamento: 'Art. 1o.-A fr. II inciso b) y fr. III LIVA' },
  { clave: 'IVA_OTRAS', impuesto: '002',
    nombre: 'Otras retenciones de IVA',
    corto: 'Otras retenciones de IVA',
    fundamento: 'Tasa fuera de los patrones conocidos — revísala' },

  /* ── IEPS a proveedores ── */
  { clave: 'IEPS_RET', impuesto: '003',
    nombre: 'IEPS retenido',
    corto: 'IEPS retenido',
    fundamento: 'Art. 5o.-A LIEPS' },

  /* ── Nómina ── */
  { clave: 'NOM_SUELDOS', impuesto: 'NOMINA',
    nombre: 'ISR retenido por sueldos y salarios',
    corto: 'ISR ret. sueldos y salarios',
    fundamento: 'Art. 96 LISR (complemento de nómina, TipoRegimen 02)' },
  { clave: 'NOM_ASIMILADOS', impuesto: 'NOMINA',
    nombre: 'ISR retenido por asimilados a salarios',
    corto: 'ISR ret. asimilados',
    fundamento: 'Arts. 94 y 96 LISR (TipoRegimen 05 a 11)' },
  { clave: 'NOM_JUBILACION', impuesto: 'NOMINA',
    nombre: 'ISR retenido por jubilaciones, pensiones y otros pagos de nómina',
    corto: 'ISR ret. jubilaciones y otros',
    fundamento: 'Arts. 95 y 96 LISR (TipoRegimen 03, 04 y demás)' },
  { clave: 'NOM_SUBSIDIO', impuesto: 'NOMINA',
    nombre: '(−) Subsidio para el empleo ENTREGADO',
    corto: '(-) Subsidio al empleo entregado',
    fundamento: 'Decreto del subsidio para el empleo — se acredita contra el ISR retenido' },
];

export const conceptoDe = (clave: string) =>
  CONCEPTOS_RETENCION.find((c) => c.clave === clave);

/* ═══════════════ Lectura del XML ═══════════════ */

export interface RetencionLeida {
  /** 001 ISR · 002 IVA · 003 IEPS */
  impuesto: string;
  importe: number;
  /** Base declarada en el nodo; 0 cuando el CFDI sólo trae el resumen. */
  base: number;
  /** Tasa declarada (o derivada de base e importe). `null` = no se sabe. */
  tasa: number | null;
}

export interface RetencionesCfdi {
  /** c_RegimenFiscal del emisor, tal como viene en el XML. */
  regimenEmisor: string;
  retenciones: RetencionLeida[];
  /** true cuando el desglose por concepto NO cuadró con el resumen y se usó el resumen. */
  sinDesglose: boolean;
}

/** La tasa de un nodo de retención: la declarada si es por Tasa; si no, la derivada. */
function tasaDeNodo(nodo: string, sufijo: string, base: number, importe: number): number | null {
  const factor = attr(nodo, `TipoFactor${sufijo}`);
  if (factor === 'Cuota') return null;               // IEPS por cuota: no es una tasa
  const declarada = attr(nodo, `TasaOCuota${sufijo}`);
  if (declarada !== '' && Number.isFinite(Number(declarada))) return Number(declarada);
  if (base > 0 && importe > 0) return importe / base;
  return null;
}

function leerNodos(texto: string, elemento: string, sufijo: string): RetencionLeida[] {
  const out: RetencionLeida[] = [];
  const re = new RegExp(`<(?:\\w+:)?${elemento}\\b[^>]*?/?>`, 'g');
  for (const nodo of texto.match(re) || []) {
    const impuesto = attr(nodo, `Impuesto${sufijo}`);
    const importe = num(attr(nodo, `Importe${sufijo}`));
    if (!impuesto || importe === 0) continue;
    const base = num(attr(nodo, `Base${sufijo}`));
    out.push({ impuesto, importe, base, tasa: tasaDeNodo(nodo, sufijo, base, importe) });
  }
  return out;
}

/** Junta las retenciones que comparten impuesto y tasa (dos conceptos al 10 % son uno). */
function agrupa(lista: RetencionLeida[]): RetencionLeida[] {
  const mapa = new Map<string, RetencionLeida>();
  for (const r of lista) {
    const k = `${r.impuesto}|${r.tasa === null ? '' : r.tasa.toFixed(6)}`;
    const e = mapa.get(k);
    if (e) { e.importe = r2(e.importe + r.importe); e.base = r2(e.base + r.base); }
    else mapa.set(k, { ...r, importe: r2(r.importe), base: r2(r.base) });
  }
  return [...mapa.values()];
}

/** El c_RegimenFiscal que declara el emisor del CFDI (cadena vacía si no lo trae). */
export function regimenEmisorDeXml(xml: string): string {
  for (const e of xml.match(/<(?:\w+:)?Emisor\b[^>]*>/g) || []) {
    const rf = attr(e, 'RegimenFiscal');
    if (rf) return rf;
  }
  return '';
}

/**
 * Las retenciones de un CFDI de ingreso (tipo I) recibido.
 *
 * El resumen del comprobante (`cfdi:Impuestos/Retenciones`) trae SÓLO impuesto e
 * importe: es el total que se entera, pero no dice a qué tasa. El desglose por
 * concepto sí trae Base y TasaOCuota. Por eso se usan los dos: el importe bueno es
 * el del resumen y la tasa sale del desglose.
 *
 * SI NO CUADRAN, NO SE INVENTA EL REPARTO. Se toma el total del resumen —que es lo
 * que de verdad se retuvo— y se marca `sinDesglose`, para que caiga en «otras» y
 * alguien lo mire, en vez de prorratearlo a unas tasas que el XML no respalda.
 */
export function retencionesDeCfdi(xml: string): RetencionesCfdi {
  const regimenEmisor = regimenEmisorDeXml(xml);

  const iConc = xml.search(/<\/(?:\w+:)?Conceptos>/);
  // Sin el corte no se puede distinguir desglose de resumen: se cuenta UNA vez.
  const seccionConceptos = iConc >= 0 ? xml.slice(0, iConc) : '';
  const resumen = iConc >= 0 ? xml.slice(iConc) : xml;

  const detalle = agrupa(leerNodos(seccionConceptos, 'Retencion', ''));
  const totales = agrupa(leerNodos(resumen, 'Retencion', ''));

  if (!totales.length) return { regimenEmisor, retenciones: detalle, sinDesglose: false };

  const out: RetencionLeida[] = [];
  let sinDesglose = false;
  for (const imp of new Set(totales.map((t) => t.impuesto))) {
    const total = r2(totales.filter((t) => t.impuesto === imp).reduce((a, t) => a + t.importe, 0));
    const grupos = detalle.filter((d) => d.impuesto === imp);
    const suma = r2(grupos.reduce((a, g) => a + g.importe, 0));
    // 5 centavos de holgura: el redondeo por concepto no da exacto con el resumen.
    if (grupos.length && Math.abs(suma - total) <= 0.05) out.push(...grupos);
    else { out.push({ impuesto: imp, importe: total, base: 0, tasa: null }); sinDesglose = true; }
  }
  return { regimenEmisor, retenciones: out, sinDesglose };
}

/**
 * Las retenciones de un complemento de pago (tipo P).
 *
 * Una factura PPD no se retiene al emitirse sino al PAGARSE, así que la retención
 * vive en el complemento. `RetencionDR` (por documento relacionado) sí trae base y
 * tasa; `RetencionP` (el resumen del pago) sólo impuesto e importe. Mismo criterio
 * que arriba: se prefiere el detalle y el resumen es la red.
 *
 * El complemento de pago **1.0** (de los CFDI 3.3) NO llevaba impuestos: de esos
 * años no hay de dónde leerlos, y la cédula lo avisa en vez de callarlo.
 */
export function retencionesDeComplementoPago(xml: string): RetencionLeida[] {
  const porDocumento = agrupa(leerNodos(xml, 'RetencionDR', 'DR'));
  if (porDocumento.length) return porDocumento;
  return agrupa(leerNodos(xml, 'RetencionP', 'P'));
}

/** true si el complemento de pago es la versión 1.0, que no trae impuestos. */
export function esComplementoPago10(xml: string): boolean {
  const nodo = (/<(?:\w+:)?Pagos\b[^>]*>/.exec(xml) || [''])[0];
  return !!nodo && /\bVersion\s*=\s*"1\.0"/.test(nodo);
}

/* ═══════════════ Clasificación ═══════════════ */

const cerca = (a: number | null, b: number, tol = 0.0005) =>
  a !== null && Math.abs(a - b) <= tol;

/**
 * c_TipoRegimen del complemento de nómina → clase legible.
 * 02 = sueldos; 05-11 = asimilados; 03/04 = jubilación y pensión; el resto, otro.
 * Vive aquí para que la cédula y la vista de persona física lo lean IGUAL.
 */
export function claseRegimen(tipoRegimen: string): 'sueldos' | 'asimilados' | 'jubilacion' | 'otro' {
  if (tipoRegimen === '02') return 'sueldos';
  if (['05', '06', '07', '08', '09', '10', '11'].includes(tipoRegimen)) return 'asimilados';
  if (['03', '04'].includes(tipoRegimen)) return 'jubilacion';
  return 'otro';
}

/**
 * De una retención leída al concepto que le toca.
 *
 * **La tasa manda; el régimen sólo desempata.** La tasa es lo que determinó el
 * importe que se retuvo; el régimen es una declaración del emisor que puede venir
 * mal. Cuando no hay tasa (el CFDI sólo trajo el resumen), entonces sí se usa el
 * régimen, y si tampoco alcanza, va a «otras» — nunca a un cajón bonito.
 */
export function clasificaRetencion(
  r: Pick<RetencionLeida, 'impuesto' | 'tasa'>, regimenEmisor = '',
): string {
  if (r.impuesto === '001') {
    if (cerca(r.tasa, 0.0125)) return 'ISR_RESICO';
    if (cerca(r.tasa, 0.10)) {
      if (regimenEmisor === '606') return 'ISR_ARRENDAMIENTO';
      if (regimenEmisor === '612') return 'ISR_HONORARIOS';
      return 'ISR_DIEZ';
    }
    if (r.tasa === null) {
      if (regimenEmisor === '626') return 'ISR_RESICO';
      if (regimenEmisor === '606') return 'ISR_ARRENDAMIENTO';
      if (regimenEmisor === '612') return 'ISR_HONORARIOS';
    }
    return 'ISR_OTRAS';
  }
  if (r.impuesto === '002') {
    // 2/3 del IVA: unos lo declaran 10.6667 % sobre el valor del acto y otros
    // 66.6667 % sobre el IVA. Las dos formas son la misma retención.
    if (cerca(r.tasa, 0.106667, 0.001) || cerca(r.tasa, 0.666667, 0.001)) return 'IVA_DOS_TERCIOS';
    if (cerca(r.tasa, 0.04)) return 'IVA_FLETES';
    if (cerca(r.tasa, 0.06)) return 'IVA_SERVICIOS_PERSONAL';
    // El 100 % del IVA: 16 % general u 8 % de frontera sobre el valor del acto,
    // o 1.0 cuando se declara como «todo el impuesto».
    if (cerca(r.tasa, 0.16) || cerca(r.tasa, 0.08) || cerca(r.tasa, 1)) return 'IVA_TOTAL';
    return 'IVA_OTRAS';
  }
  if (r.impuesto === '003') return 'IEPS_RET';
  return 'ISR_OTRAS';
}

/* ═══════════════ Nómina ═══════════════ */

export interface RetencionNomina {
  clase: 'sueldos' | 'asimilados' | 'jubilacion' | 'otro';
  /** AAAA-MM-DD del nodo Nomina@FechaPago: el mes en que nace la obligación. */
  fechaPago: string;
  isr: number;
  /** Subsidio ENTREGADO al trabajador (OtroPago 002), que es el acreditable. */
  subsidio: number;
}

/**
 * El ISR retenido y el subsidio entregado de un CFDI de nómina (complemento 1.2).
 *
 * El subsidio que se acredita es el **entregado** (`OtroPago@Importe`), no el
 * causado: el causado que se aplicó contra el ISR ya está restado en la deducción.
 * Acreditar el causado sería cobrarse dos veces el mismo peso.
 */
export function retencionDeNomina(xml: string): RetencionNomina | null {
  const nom = (/<(?:\w+:)?Nomina\b[^>]*>/.exec(xml) || [''])[0];
  if (!nom) return null;

  let regimen = '';
  for (const rec of xml.match(/<(?:\w+:)?Receptor\b[^>]*>/g) || []) {
    const tr = attr(rec, 'TipoRegimen');
    if (tr) { regimen = tr; break; }
  }

  let isr = 0;
  for (const d of xml.match(/<(?:\w+:)?Deduccion\b[^>]*>/g) || []) {
    if (attr(d, 'TipoDeduccion') === '002') isr += num(attr(d, 'Importe'));
  }
  let subsidio = 0;
  for (const o of xml.match(/<(?:\w+:)?OtroPago\b[^>]*>/g) || []) {
    if (attr(o, 'TipoOtroPago') === '002') subsidio += num(attr(o, 'Importe'));
  }

  const fp = attr(nom, 'FechaPago');
  const ffp = attr(nom, 'FechaFinalPago');
  const fecha = /^\d{4}-\d{2}-\d{2}/.test(fp) ? fp.slice(0, 10)
    : /^\d{4}-\d{2}-\d{2}/.test(ffp) ? ffp.slice(0, 10) : '';

  return { clase: claseRegimen(regimen), fechaPago: fecha, isr: r2(isr), subsidio: r2(subsidio) };
}

/** El concepto de nómina al que va el ISR de un recibo, según su régimen. */
export const conceptoNomina = (clase: RetencionNomina['clase']) =>
  clase === 'sueldos' ? 'NOM_SUELDOS'
    : clase === 'asimilados' ? 'NOM_ASIMILADOS'
      : 'NOM_JUBILACION';
