/**
 * extractor-movimientos — los movimientos de un estado de cuenta, desde texto.
 *
 * Portado del `extractor_movimientos.py` (v1.0.0) y su documentación. Se
 * conservó la lógica que importa —los patrones de fecha, la clasificación de
 * montos, el arrastre del saldo y la inferencia de comisiones de Bancrea— y se
 * cambió lo que no podía sobrevivir al viaje.
 *
 * ── LO QUE CAMBIÓ AL PORTARLO, Y POR QUÉ ──
 *
 * EL ORIGINAL LEE PDF; ÉSTE LEE TEXTO.
 * El script de Python usa `pdfplumber`, que conserva la disposición de la
 * página, y `pytesseract` para lo escaneado. En este servidor no hay ninguno de
 * los dos: el runtime de Render no tiene Python ni Tesseract, y el único lector
 * de PDF disponible —`pdf-parse`— **colapsa los espacios** (está documentado en
 * el extractor de CSF: "CódigoPostal:" en vez de "Código Postal:").
 *
 * En un estado de cuenta eso es fatal: "3,500.00 20,000.00" pegado se vuelve un
 * solo número. Por eso el extractor trabaja sobre TEXTO y se alimenta de varias
 * fuentes —pegar el texto, un CSV del portal del banco, o un PDF cuando su
 * texto sale limpio—. El CSV del banco, cuando existe, es siempre mejor que
 * cualquier PDF: no hay nada que adivinar.
 *
 * LA COMISIÓN INFERIDA SE MARCA.
 * El original INSERTA una comisión de $3.00 cuando la diferencia de saldos es
 * exactamente $3.48. La deducción es correcta —Bancrea a veces omite el
 * renglón— pero en un sistema contable un movimiento que el banco no reportó no
 * puede pasar por uno que sí. Aquí se inserta igual y se marca `inferido`.
 * Inventar un movimiento y no decirlo es peor que dejar el saldo descuadrado.
 *
 * EL SALDO SE ARRASTRA SIEMPRE.
 * El original valida el saldo sólo cuando el banco lo declara. Aquí se calcula
 * el arrastre en todos los renglones y se guarda aparte: es lo único que delata
 * un movimiento que el documento se comió.
 */

/* ══════════════════ TIPOS ══════════════════ */

import { esRevolut, extraerRevolut } from './extractor-revolut';
import { separarSantander } from './extractor-santander-inversion';
import type { InversionExtraida, CargosConIva } from './extractor-revolut';
export type { InversionExtraida, CargosConIva, VerificacionInversion } from './extractor-revolut';

export interface MovimientoExtraido {
  fecha: string;              // ISO AAAA-MM-DD
  concepto: string;
  referencia: string;
  retiro: number;
  deposito: number;
  /** El que declara el banco. `null` si el renglón no lo trae. */
  saldo: number | null;
  /** El que resulta de arrastrar. Siempre se calcula. */
  saldoCalculado: number;
  advertencia: string;
  inferido: boolean;
  /** El concepto no dijo si entra o sale (columna perdida): a resolver por saldo. */
  duda: boolean;
  orden: number;
  lineaOrigen: string;
}

export interface ResultadoExtraccion {
  banco: string;
  saldoInicial: number | null;
  saldoFinal: number | null;
  movimientos: MovimientoExtraido[];
  totalRetiros: number;
  totalDepositos: number;
  conAdvertencia: number;
  inferidos: number;
  /** Si el saldo final declarado cuadra con el arrastre. */
  cuadra: boolean;
  avisos: string[];
  /** EL PERIODO QUE CUBRE EL DOCUMENTO, en ISO, cuando la carátula lo dice.
   *  No todo banco cierra a fin de mes: Banamex corta el 26, así que un estado
   *  va del 27 de un mes al 26 del siguiente. Quien guarda el estado lo usa
   *  para encadenarlo con el anterior; si viene vacío se cae al mínimo y máximo
   *  de los movimientos. */
  periodo?: { inicio: string; fin: string } | null;
  /** Es un estado de TARJETA DE CRÉDITO (pasivo), no una chequera. Para una
   *  tarjeta: saldoInicial = adeudo anterior, saldoFinal = adeudo actual, y en
   *  cada movimiento deposito = CARGO (compra) y retiro = ABONO (pago). */
  esTarjeta?: boolean;
  /** COBRADOR DE PAGOS (Stripe y parecidos): la comisión del periodo con su IVA
   *  desglosado. La comisión se cobra con IVA INCLUIDO, así que la base es
   *  `total / 1.16` y el IVA la diferencia. El desglose es papel de trabajo: el
   *  respaldo para acreditar el IVA es el CFDI que emite el cobrador. */
  comisiones?: {
    /** Lo que cobró de comisión en el periodo, CON IVA. */
    total: number;
    base: number;
    iva: number;
    tasa: number;
    /** Comisión retenida en cada cobro (ya descontada del neto depositado). */
    porCobros?: number;
    /** Cargos de facturación, que salen del saldo como movimiento aparte. */
    porFacturacion?: number;
  };
  /** Qué producto del documento se cargó: la cuenta o la inversión (Revolut). */
  producto?: 'cuenta' | 'inversion';
  /** BANCO CON INVERSIÓN DIARIA (Revolut «Rendimientos Diarios»): la inversión con sus
   *  rendimientos y su verificación contra el resumen de ganancias. Viene aunque se
   *  haya cargado la cuenta, para que se sepa que existe. */
  inversion?: InversionExtraida;
  /** Cargos con IVA que no son comisión del banco (Revolut: redondeos en Revpoints),
   *  cotejados contra el CFDI que el banco adjunta. */
  cargosConIva?: CargosConIva;
}

/* ══════════════════ UTILIDADES ══════════════════ */

const MESES_ES: Record<string, number> = {
  ENE: 1, FEB: 2, MAR: 3, ABR: 4, MAY: 5, JUN: 6,
  JUL: 7, AGO: 8, SEP: 9, OCT: 10, NOV: 11, DIC: 12,
  ENERO: 1, FEBRERO: 2, MARZO: 3, ABRIL: 4, MAYO: 5, JUNIO: 6,
  JULIO: 7, AGOSTO: 8, SEPTIEMBRE: 9, OCTUBRE: 10, NOVIEMBRE: 11, DICIEMBRE: 12,
  /* Algunos portales exportan en inglés. */
  JAN: 1, APR: 4, AUG: 8, DEC: 12,
};

/** Montos con separador de miles y DOS decimales: 3,500.00 · 20000.00 */
const RX_MONTO = /-?\$?\d{1,3}(?:,\d{3})*\.\d{2}\b|-?\$?\d+\.\d{2}\b/g;

/** Un renglón de PUROS importes: 1 a 3 montos y nada más (con $ o signo/espacios
 * alrededor). Banorte parte el movimiento y pone su "MONTO SALDO" —o sólo el
 * saldo— en una línea propia; ésta la reconoce. Los renglones de referencia
 * traen texto/RFC además del número, así que un "IVA: 0.00" no la pasa. */
const RX_SOLO_IMPORTES = /^(?:[\s$-]*[\d,]+\.\d{2}[\s$-]*){1,3}$/;

const pesos = (n: number) => Math.round(n * 100) / 100;

export function aNumero(texto: string): number {
  const limpio = String(texto).replace(/[$,\s]/g, '').trim();
  const n = Number(limpio);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Separa importes pegados. `pdf-parse` colapsa los espacios y deja
 * "3,500.0020,000.00". Como TODO importe termina en centavos (.dd), el corte es
 * determinista: se mete un espacio después de cada .dd SÓLO cuando lo que sigue
 * es otro importe (un dígito, dígitos/comas y .dd). Así no se parte un tipo de
 * cambio de cuatro decimales ni una referencia. No inventa cifras: sólo separa
 * lo que ya estaba ahí.
 */
export function separarImportesPegados(texto: string): string {
  let out = texto;
  /* Fechas pegadas: BBVA pone la de operación y la de liquidación juntas
   * ("01/JUL01/JUL"). Se separa metiendo un espacio después de "/MMM" cuando
   * sigue un dígito. Sólo afecta fechas (nada más tiene "/MMM"). */
  out = out.replace(/([/-][A-Za-z]{3})(?=\d)/g, '$1 ');
  /* Fecha numérica de año COMPLETO pegada al texto que sigue (VePorMás:
   * "06-07-2026FT26187…"). Se exige año de 4 dígitos para no tocar la sección de
   * "detalle de comisiones" de BanBajío, que repite con año de 2 dígitos. */
  out = out.replace(/(\d{1,2}[-/]\d{1,2}[-/]\d{4})(?=[A-Za-z])/g, '$1 ');
  /* Fecha con mes en palabra y año de 2 dígitos, pegada a lo que sigue
   * (Banorte: "01-JUL-261498061…" o "31-JUL-26MERCADO PAGO…"). Se separa antes
   * del número o del texto. El año de 4 dígitos queda intacto: tras "-YY" sólo
   * se corta si siguen 3+ dígitos (ya no son año) o una letra (la descripción).
   * Es clave para Banorte, que parte casi cada renglón: fecha+descripción arriba
   * y "MONTO SALDO" en una línea aparte; sin separar la fecha del texto, esos
   * movimientos se fundían con el anterior y se perdían. */
  /* SANTANDER pega a la fecha de AÑO COMPLETO el folio de 7 dígitos y luego la
   * descripción: "03-JUL-20231234567COMISION…". La regla de Banorte de abajo veía
   * "03-JUL-20" + "231234567" y se quedaba con el año 2020 (28/12/2026: todos los
   * movimientos de un estado de julio de 2023 caían en 2020). Va antes, sólo en
   * Santander: en Banorte "01-JUL-201498061…" sí es año 20 + referencia. */
  if (/BANCO\s*SANTANDER|BSM9\d/.test(out.slice(0, 6000))) {
    out = out.replace(/(\d{1,2}-[A-Za-z]{3}-(?:19|20)\d{2})(\d{7})(?=[A-Za-zÁÉÍÓÚÑáéíóúñ])/g, '$1 $2 ');
    /* «…CUOTA SIMPLIFICADA JUN 202350.00»: el año del concepto pegado al importe.
     * Sin separarlo, «202350.00» no es un importe creíble y el cargo se perdía. */
    out = out.replace(/(\b(?:ENE|FEB|MAR|ABR|MAY|JUN|JUL|AGO|SEP|OCT|NOV|DIC)[A-Z]*\s+(?:19|20)\d{2})(?=\d{1,3}(?:,\d{3})*\.\d{2})/g, '$1 ');
    /* El recuadro de la carátula «CORTE AL 31/07/2023= SALDO ACTUAL… COMISIONES
     * COBRADAS 50.00» NO es un movimiento, pero su fecha y su importe lo parecían:
     * entraba como un cargo de 50 el día 31 (y tapaba el cargo real perdido). La
     * fecha se escribe con puntos para que nadie la tome por renglón. */
    out = out.replace(/^(CORTE AL )(\d{2})\/(\d{2})\/(\d{4})=/gim, '$1$2.$3.$4 =');
  }
  out = out.replace(/(\d{1,2}[-/][A-Za-z]{3}[-/]\d{2})(?=\d{3,}|[A-Za-zÁÉÍÓÚÑáéíóúñ])/g, '$1 ');
  /* Importes pegados: cada uno termina en centavos, corte determinista. */
  for (let k = 0; k < 4; k++) {
    const n = out.replace(/(\.\d{2})(?=\d[\d,]*\.\d{2})/g, '$1 ');
    if (n === out) break;
    out = n;
  }
  return out;
}

/**
 * Normaliza a ISO. Acepta 6-JUL-26, 06/07/2026, 6 JULIO 2026, 2026-07-06.
 *
 * El año de dos dígitos se resuelve a 2000+YY: un estado de cuenta de 1926 no
 * existe, y uno de 2126 tampoco.
 */
export function aFechaIso(texto: string, anioSugerido?: number): string {
  const t = String(texto).toUpperCase().trim();

  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;

  m = /^(\d{1,2})[-/\s]([A-Z]{3,10})[-/\s](\d{2,4})$/.exec(t);
  if (m) {
    const mes = MESES_ES[m[2]];
    if (!mes) return '';
    let a = Number(m[3]);
    if (a < 100) a += 2000;
    return `${a}-${String(mes).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }

  m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/.exec(t);
  if (m) {
    let a = Number(m[3]);
    if (a < 100) a += 2000;
    return `${a}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }

  /* Sin año: "6-JUL". Se completa con el del periodo que se está cargando. */
  m = /^(\d{1,2})[-/\s]([A-Z]{3,10})$/.exec(t);
  if (m && anioSugerido) {
    const mes = MESES_ES[m[2]];
    if (mes) return `${anioSugerido}-${String(mes).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }

  return '';
}

/** La fecha que aparezca primero en una línea, en cualquiera de los formatos. */
function fechaDeLinea(linea: string, anio?: number): string {
  const patrones = [
    /\b(\d{1,2}[-/][A-Za-z]{3,10}[-/]\d{2,4})\b/, // 6-JUL-26
    /\b(\d{4}-\d{1,2}-\d{1,2})\b/,                 // 2026-07-06
    /\b(\d{1,2}[-/]\d{1,2}[-/]\d{2,4})\b/,         // 06-07-2026
    /\b(\d{1,2}\s+[A-Za-z]{3,10}\s+\d{2,4})\b/,    // 1 JULIO 2026
    /\b(\d{1,2}[-/][A-Za-z]{3,10})\b/,             // 6-JUL
    /\b(\d{1,2}\s+[A-Za-z]{3,10})\b/,              // 1 JUL (BanBajío) — el mes lo valida aFechaIso
  ];
  for (const rx of patrones) {
    const m = rx.exec(linea);
    if (m) {
      const iso = aFechaIso(m[1], anio);
      if (iso) return iso;
    }
  }
  return '';
}

/**
 * EL PERIODO QUE DICE LA CARÁTULA — «DEL 27 DE OCTUBRE AL 26 DE NOVIEMBRE».
 *
 * No todo banco cierra a fin de mes. Banamex corta el día 26, así que un estado
 * va del 27 de un mes al 26 del siguiente, y ningún mes calendario lo describe.
 * Esto lee el periodo que el propio documento declara; si no lo dice, el que
 * guarda el estado lo saca del primero y el último movimiento.
 *
 * Sólo devuelve algo cuando las DOS fechas salen y van en orden. Media fecha no
 * sirve para encadenar nada, y un periodo al revés es un falso positivo (un
 * «del 1 al 5» que era un texto cualquiera).
 */
export function detectarPeriodo(
  texto: string, anioSugerido?: number
): { inicio: string; fin: string } | null {
  const t = texto.replace(/\s+/g, ' ');
  const MES = '[A-Za-zÁÉÍÓÚÑáéíóúñ]{3,10}';
  const patrones: RegExp[] = [
    // DEL 27 DE OCTUBRE AL 26 DE NOVIEMBRE DE 2026   (el año va al final)
    new RegExp(`DEL\\s*(\\d{1,2})\\s*(?:DE\\s*)?(${MES})\\s*(?:DE\\s*(\\d{4})\\s*)?AL?\\s*(\\d{1,2})\\s*(?:DE\\s*)?(${MES})\\s*(?:DE\\s*)?(\\d{4})?`, 'i'),
    // PERIODO 27/OCT/2026 AL 26/NOV/2026  ·  27/10/2026 - 26/11/2026
    /(\d{1,2}[-/][A-Za-z0-9]{1,10}[-/]\d{2,4})\s*(?:AL?|A|-|–|hasta)\s*(\d{1,2}[-/][A-Za-z0-9]{1,10}[-/]\d{2,4})/i,
  ];

  for (const rx of patrones) {
    const m = rx.exec(t);
    if (!m) continue;
    let inicio = '', fin = '';
    if (m.length > 3) {
      /* La forma larga: el año del inicio puede faltar y entonces es el del fin
       * —salvo que el periodo cruce diciembre, donde el inicio es un año antes. */
      const anioFin = Number(m[6] || m[3] || anioSugerido || 0) || undefined;
      fin = aFechaIso(`${m[4]}-${m[5]}-${anioFin ?? ''}`.replace(/-$/, ''), anioFin);
      const anioIni = Number(m[3]) || anioFin;
      inicio = aFechaIso(`${m[1]}-${m[2]}-${anioIni ?? ''}`.replace(/-$/, ''), anioIni);
      /* El año del inicio sólo se retrocede cuando el periodo CRUZA diciembre
       * —el mes de inicio es posterior al de cierre, como «del 27 de diciembre
       * al 26 de enero»—. Sin esa condición, un «del 26 al 5 de noviembre»
       * (que no es un periodo, es texto mal leído) se rescataría como once
       * meses a caballo de dos años. */
      if (inicio && fin && inicio > fin && !m[3] && anioFin
          && Number(inicio.slice(5, 7)) > Number(fin.slice(5, 7))) {
        inicio = aFechaIso(`${m[1]}-${m[2]}-${anioFin - 1}`, anioFin - 1);
      }
    } else {
      inicio = aFechaIso(m[1], anioSugerido);
      fin = aFechaIso(m[2], anioSugerido);
    }
    /* Un periodo de estado de cuenta es de un mes, a veces de un trimestre en
     * una cuenta dormida. Medio año arriba no es un periodo: es un renglón mal
     * leído, y encadenaría este estado con el documento equivocado. */
    const DIAS = 24 * 60 * 60 * 1000;
    const largo = inicio && fin
      ? (Date.parse(fin + 'T00:00:00Z') - Date.parse(inicio + 'T00:00:00Z')) / DIAS : -1;
    if (inicio && fin && inicio <= fin && largo <= 185) return { inicio, fin };
  }
  return null;
}

/** Los conceptos que el documento nombra, en orden de especificidad. */
const CONCEPTOS = [
  'TRANSFERENCIA SPEI ENVIADA',
  'TRANSFERENCIA SPEI RECIBIDA',
  'COMISION TRANSFERENCIA SPEI',
  'TRANSFERENCIA - ENVIO',
  'TRANSFERENCIA RECIBIDA',
  'TRANSFERENCIA ENVIADA',
  'SPEI ENVIADA',
  'SPEI RECIBIDA',
  'SPEI ENVIADO',
  'SPEI RECIBIDO',
  'IVA DE COMISION',
  'PAGO DE SERVICIOS',
  'DEPOSITO EN EFECTIVO',
  'RETIRO EN EFECTIVO',
  'COMISION',
  'DEPOSITO',
  'RETIRO',
  'ABONO',
  'CARGO',
];

function conceptoDe(texto: string): string {
  const t = texto.toUpperCase();
  for (const c of CONCEPTOS) if (t.includes(c)) return c;
  return 'MOVIMIENTO BANCARIO';
}

/** Palabras que delatan de qué lado va un importe cuando viene solo. */
const ENTRA = ['RECIBIDA', 'RECIBIDO', 'DEPOSITO', 'DEPÓSITO', 'ABONO', 'INGRESO', 'DEVOLUCION', 'REEMBOLSO'];

/* Conceptos que el documento NO desambigua: en BBVA "PAGO CUENTA DE TERCERO" se
 * usa para lo que te pagan (abono) Y para lo que pagas (cargo) —el sentido lo
 * daba la columna CARGOS/ABONOS, que el PDF pegado perdió—. Se marcan como duda
 * para que el usuario los revise; NO se inventa el lado. */
const AMBIGUOS = ['CUENTA DE TERCERO'];
const SALE  = ['ENVIADA', 'ENVIADO', 'RETIRO', 'COMISION', 'IVA', 'CARGO', 'PAGO', 'DOMICILIA', 'COMPRA'];

/**
 * Reparte los importes de una línea en retiro / depósito / saldo.
 *
 * ── LA HEURÍSTICA, Y DÓNDE SE EQUIVOCA ──
 * Con tres o más importes, los últimos tres son retiro, depósito y saldo — es
 * el orden de columnas de todos los estados de cuenta que se han visto.
 *
 * Con dos, hay ambigüedad real: puede ser (movimiento, saldo) o (retiro,
 * depósito). Se resuelve por el CONCEPTO, que es más confiable que comparar
 * magnitudes: el original suponía que el saldo siempre es diez veces mayor que
 * el movimiento, y eso falla justo cuando la cuenta está por vaciarse.
 *
 * Con uno, sólo el concepto decide. Y si el concepto no dice nada, se marca:
 * adivinar el lado de un importe es adivinar el signo del saldo.
 */
export function repartirImportes(
  importes: number[],
  concepto: string,
  orden: OrdenColumnas = 'retiro-deposito',
  dosSaldos = false
): { retiro: number; deposito: number; saldo: number | null; duda: boolean } {
  const t = concepto.toUpperCase();
  let entra = ENTRA.some((k) => t.includes(k));
  let sale  = SALE.some((k) => t.includes(k));
  /* Un concepto ambiguo (el sentido lo daba una columna que se perdió) no se
   * adivina: se deja como duda para que el usuario lo revise. */
  if (AMBIGUOS.some((k) => t.includes(k))) { entra = false; sale = false; }

  if (importes.length === 0) return { retiro: 0, deposito: 0, saldo: null, duda: false };

  /* ── BBVA y otros con DOS columnas de saldo (operación y liquidación) ──
   * El renglón es: [cargo|abono] · saldo operación · saldo liquidación. Un
   * movimiento llena SÓLO cargo o abono, así que el importe del movimiento es el
   * que va ANTES de los dos saldos, y el saldo real es el último (liquidación).
   * Tomar los "últimos tres como retiro/depósito/saldo" —lo genérico— leería un
   * saldo como depósito. El lado (entra/sale) lo dice el concepto. */
  if (dosSaldos) {
    const abs = importes.map(Math.abs);
    let mov = 0, saldo: number | null = null;
    /* [movimiento · saldo OPERACIÓN · saldo LIQUIDACIÓN]. Se valida contra el de
     * OPERACIÓN (el penúltimo): es el que refleja el saldo en el orden del
     * documento; el de liquidación puede ser de otro día y descuadraría el
     * arrastre. */
    if (abs.length >= 3)      { mov = abs[abs.length - 3]; saldo = abs[abs.length - 2]; }
    else if (abs.length === 2) { mov = abs[0]; saldo = abs[1]; }
    else                       { mov = abs[0]; saldo = null; }
    if (entra) return { retiro: 0, deposito: mov, saldo, duda: false };
    if (sale)  return { retiro: mov, deposito: 0, saldo, duda: false };
    return { retiro: mov, deposito: 0, saldo, duda: true };
  }

  if (importes.length === 1) {
    const v = Math.abs(importes[0]);
    if (entra) return { retiro: 0, deposito: v, saldo: null, duda: false };
    if (sale)  return { retiro: v, deposito: 0, saldo: null, duda: false };
    return { retiro: v, deposito: 0, saldo: null, duda: true };
  }

  if (importes.length === 2) {
    const [a, b] = importes.map(Math.abs);
    if (entra) return { retiro: 0, deposito: a, saldo: b, duda: false };
    if (sale)  return { retiro: a, deposito: 0, saldo: b, duda: false };
    return { retiro: a, deposito: 0, saldo: b, duda: true };
  }

  const [a, b, s] = importes.slice(-3).map(Math.abs);
  return orden === 'deposito-retiro'
    ? { retiro: b, deposito: a, saldo: s, duda: false }
    : { retiro: a, deposito: b, saldo: s, duda: false };
}

/* ══════════════════ EL EXTRACTOR ══════════════════ */

/* El importe puede estar a sesenta espacios del rótulo: los estados de cuenta
 * alinean por columnas, no por proximidad. Por eso no hay tope de caracteres —
 * sólo la restricción de no salirse del renglón (`[^
\d]`), que es lo que
 * impide agarrar un número de la línea siguiente. */
/* El importe puede estar a sesenta espacios del rótulo: los estados de cuenta
 * alinean por columnas, no por proximidad. Por eso no hay tope de caracteres —
 * sólo la restricción de no salirse del renglón, que es lo que impide agarrar
 * un número de la línea siguiente.
 *
 * El tope de 40 que traía el original dejaba fuera justo los estados bien
 * alineados, que son la mayoría. */
/* Se permite texto entre SALDO y INICIAL/FINAL porque BBVA lo escribe como
 * "Saldo de Liquidación Inicial18,386.71" / "Saldo Final (+)20,000.00". El
 * `[^\d\n]` de en medio no cruza números ni renglones, así que no se va a otro. */
const RX_SALDO_INICIAL =
  /SALDO[^\d\n]{0,30}?(?:INICIAL|ANTERIOR)[^\n\d]*(-?[\d,]+\.\d{2})/i;
const RX_SALDO_FINAL =
  /SALDO[^\d\n]{0,30}?(?:FINAL|ACTUAL|AL\s*CORTE)[^\n\d]*(-?[\d,]+\.\d{2})/i;

/**
 * ── LO QUE NO ES UN MOVIMIENTO AUNQUE LO PAREZCA ──
 *
 * Cuando el estado de cuenta pasa de una hoja a dos, entre los movimientos se
 * cuelan encabezados repetidos, pies de página, "PÁGINA 2 DE 3", "VIENE DE LA
 * PÁGINA ANTERIOR" y el número de cuenta otra vez.
 *
 * Esas líneas no traen fecha, así que se pegaban al movimiento ANTERIOR como si
 * fueran su referencia. Y ahí estaba el daño: si el pie traía un número con
 * decimales, entraba a la lista de importes del movimiento — y como los importes
 * se leen de los ÚLTIMOS tres, los del pie ganaban sobre los verdaderos. El
 * movimiento pegado al salto de hoja salía con las cifras de otro renglón.
 *
 * Por eso el patrón busca en CUALQUIER parte de la línea, no sólo al principio.
 */
const RX_RUIDO = new RegExp(
  [
    /* BBVA repite el encabezado "OPERLIQ COD. DESCRIPCIÓN…CARGOS ABONOS…" en cada
     * hoja; si se cuela como continuación, su "ABONOS/CARGOS" voltea el lado del
     * movimiento pegado al salto de página. Por eso "OPER…" también es ruido. */
    '^(FECHA\\s*SALDO|FECHA|OPER\\s*LIQ|OPERLIQ|OPER|CONCEPTO|DESCRIPCI|REFERENCIA|RETIROS?|CARGOS?|DEPOSITOS?|ABONOS?|SALDOS?)',
    'P[ÁA]GINA\\s*\\d+',
    '\\d+\\s*DE\\s*\\d+\\s*$',
    'VIENE\\s+DE\\s+LA\\s+P[ÁA]GINA',
    'CONTIN[ÚU]A\\s+EN',
    'SUMA\\s+Y\\s+SIGUE',
    'ESTADO\\s+DE\\s+CUENTA',
    'R\\.?F\\.?C\\.?\\s*DEL?\\s*(CLIENTE|BANCO)',
    '^-{3,}',
  ].join('|'),
  'i'
);

/**
 * ── EL ORDEN DE LAS COLUMNAS SE LEE, NO SE SUPONE ──
 *
 * Bancrea pone RETIROS antes de DEPOSITOS. Otros bancos ponen DEPOSITOS antes
 * de RETIROS. Suponer un orden invierte los importes de la mitad de los bancos
 * —el retiro entra como depósito— y el saldo sale con el signo cambiado.
 *
 * La única fuente confiable es el ENCABEZADO del documento, que lo dice. Si no
 * hay encabezado se conserva el orden de Bancrea, que es el que se documentó, y
 * se avisa: es una suposición, y las suposiciones se dicen.
 */
export type OrdenColumnas = 'retiro-deposito' | 'deposito-retiro';

export function ordenDeColumnas(texto: string): { orden: OrdenColumnas; leido: boolean } {
  for (const linea of texto.split(/\r?\n/)) {
    const t = linea.toUpperCase();
    if (!/SALDO/.test(t)) continue;
    const iRetiro = Math.max(t.indexOf('RETIRO'), t.indexOf('CARGO'));
    const iDepos  = Math.max(t.indexOf('DEPOSITO'), t.indexOf('ABONO'), t.indexOf('DEPÓSITO'));
    if (iRetiro >= 0 && iDepos >= 0) {
      return { orden: iRetiro < iDepos ? 'retiro-deposito' : 'deposito-retiro', leido: true };
    }
  }
  return { orden: 'retiro-deposito', leido: false };
}

/**
 * El banco EMISOR, no una contraparte. El nombre corto de un banco ("BBVA",
 * "Banorte", "Bajío") aparece en los renglones como beneficiario/ordenante de un
 * SPEI, así que detectar por él confunde a casi todos. Se detecta por marcas del
 * EMISOR —su RFC (único) o su nombre en forma legal ("BBVA MEXICO, S.A.")—, y de
 * preferencia en el ENCABEZADO, que es donde el emisor se identifica.
 */
function detectarBanco(texto: string): string {
  /* Sólo el ENCABEZADO: ahí el emisor se identifica (RFC, nombre legal). Las
   * contrapartes —el otro banco de un SPEI— van en los renglones, más abajo, y
   * son las que confundían la detección. */
  const t = texto.toUpperCase().slice(0, 3500);
  /* STRIPE va primero y con DOS marcas a la vez: la palabra «Stripe» sola
   * aparece como contraparte en los renglones de cualquier banco («SPEI STRIPE
   * PAYMENTS»), así que por sí misma no identifica al emisor. Se exige el
   * encabezado del estado o su vocabulario propio (comisiones + payout). */
  if (/ESTADO\s*DE\s*CUENTA\s*STRIPE/.test(t)
      || (/STRIPE/.test(t) && /(COMISIONES\s*STRIPE|BALANCE\s*TRANSACTIONS|PAGOS?\s*A\s*BANCO|PAYOUT)/.test(t))) {
    return 'Stripe';
  }
  if (esRevolut(texto))                                                   return 'Revolut';
  if (/BBA130722BR7|MULTIPLE,?\s*BANCREA|SOYBANCREA/.test(t))            return 'Bancrea';
  if (/BBA830831LJ2|MAESTRA\s*PYME|BBVA\s*M[ÉE]XICO,?\s*S/.test(t))      return 'BBVA';
  if (/BRM940216|BANREGIO\s*GRUPO|BANCO\s*REGIONAL/.test(t))             return 'BanRegio';
  if (/BANCO\s*DEL\s*BAJ[ÍI]O|CONECTA\s*BANBAJIO|BB\.COM\.MX/.test(t))   return 'BanBajío';
  if (/CUENTA\s*NU\b|¡HOLA,|NU\s*M[ÉE]XICO/.test(t))                     return 'Nu';
  if (/CUST\s*ID|ESTADO\s*DE\s*SALDOS\s*Y\s*MOVIMIENTOS/.test(t))        return 'MercadoPago';
  if (/BVM951002|VE\s*POR\s*M[ÁA]S/.test(t))                            return 'VePorMás';
  if (/CITIBANAMEX|BANCO\s*NACIONAL\s*DE\s*M[ÉE]XICO|BNM840515|BANCANET|MICUENTA\s*BANAMEX|APP\s*BANAMEX/.test(t)) return 'Banamex';
  if (/BANCA\s*AFIRME|AFI9\d{5}/.test(t))                               return 'Afirme';
  if (/BNO951005|MERCANTIL\s*DEL\s*NORTE/.test(t))                       return 'Banorte';
  if (/BANCO\s*SANTANDER|BSM9\d/.test(t))                                return 'Santander';
  if (/SCOTIABANK\s*INVERLAT/.test(t))                                  return 'Scotiabank';
  if (/HSBC\s*M[ÉE]XICO/.test(t))                                       return 'HSBC';
  if (/CONSUBANCO|CONSUCUENTA|BFS060308V14/.test(t))                    return 'Consubanco';
  return 'Genérico';
}

/**
 * Nu (Nu México Financiera) — estado NARRATIVO, no tabular.
 *
 * Cada movimiento son varios renglones: la fecha sola ("29 JUN 2026"), el
 * concepto ("OPENAI Compra"), y el importe FIRMADO en su propio renglón
 * ("+$1.00" / "-$1,747.00"); a veces siguen el tipo de cambio USD y la narrativa
 * del SPEI. NO hay saldo por movimiento, así que el lado sale del SIGNO, no de
 * una diferencia de saldos. Los importes del resumen de arriba (Depósitos,
 * Gastos) NO son movimientos: la lectura arranca en "Detalle de movimientos" y
 * termina en el bloque de "Dinero generado".
 */
function extraerNu(
  texto: string, opciones: { anio?: number; mes?: number }, avisos: string[]
): ResultadoExtraccion {
  const lineas = texto.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const buscar = (re: RegExp): number | null => { const m = re.exec(texto); return m ? aNumero(m[1]) : null; };

  const saldoInicial = buscar(/Saldo\s*inicial\s*\$?\s*([\d,]+\.\d{2})/i);
  const saldoFinal =
    buscar(/Saldo\s*al\s*generar\s*este\s*estado\s*de\s*cuenta\s*\$?\s*([\d,]+\.\d{2})/i) ??
    buscar(/Saldo\s*final\s*\$?\s*([\d,]+\.\d{2})/i);

  /** Un renglón que es SÓLO la fecha de Nu: "29 JUN 2026". */
  const esFecha = (l: string) => /^\d{1,2}\s+[A-Za-zÁÉÍÓÚÑáéíóúñ]{3,}\s+\d{4}$/.test(l);
  /** El importe firmado en su propio renglón: "+$1.00", "-$1,747.00". */
  const RX_FIRMADO = /^([+-])\s*\$?\s*([\d,]+\.\d{2})$/;
  /** Fin de los movimientos. */
  const esFin = (l: string) => /DINERO\s+GENERADO\s+EN\s+TU\s+CUENTA|Con\s+estos\s+movimientos/i.test(l);

  const movimientos: MovimientoExtraido[] = [];
  let orden = 0;
  let enDetalle = false;

  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i];
    if (!enDetalle) { if (/Detalle\s+de\s+movimientos/i.test(l)) enDetalle = true; continue; }
    if (esFin(l)) break;
    if (!esFecha(l)) continue;

    const fecha = aFechaIso(l, opciones.anio);
    if (!fecha) continue;

    // El bloque va hasta la próxima fecha o el fin de los movimientos.
    const cont: string[] = [];
    let j = i + 1;
    for (; j < lineas.length; j++) {
      if (esFecha(lineas[j]) || esFin(lineas[j])) break;
      cont.push(lineas[j]);
    }

    // Importe FIRMADO (el primero) y concepto (el primer renglón con texto que
    // no sea importe, tipo de cambio USD ni un pie de página que se coló).
    let signo = '', monto = 0, concepto = '';
    for (const c of cont) {
      const m = RX_FIRMADO.exec(c.replace(/\s+/g, ''));
      if (m && monto === 0) { signo = m[1]; monto = aNumero(m[2]); continue; }
      if (!concepto &&
          !RX_FIRMADO.test(c.replace(/\s+/g, '')) &&
          !/^\$?[\d,]+\.\d{2}$/.test(c) &&
          !/^USD\b/i.test(c) &&
          !/^Cuenta\s*Nu|^Nu\s*M[ée]xico|^C\.P\.|^\d+\s*de\s*\d+$|^FECHADEL|Ávila\s*Camacho/i.test(c)) {
        concepto = c.slice(0, 140);
      }
    }

    if (monto > 0 && (signo === '+' || signo === '-')) {
      movimientos.push({
        fecha, concepto: concepto || 'Movimiento',
        referencia: cont.join(' ').slice(0, 500),
        retiro: signo === '-' ? pesos(monto) : 0,
        deposito: signo === '+' ? pesos(monto) : 0,
        saldo: null, saldoCalculado: 0, advertencia: '',
        inferido: false, duda: false, orden: orden++, lineaOrigen: l,
      });
    }
    i = j - 1;
  }

  // Arrastre desde el saldo inicial (Nu no da saldo por renglón).
  let corriendo = saldoInicial ?? 0;
  for (const m of movimientos) { corriendo = pesos(corriendo - m.retiro + m.deposito); m.saldoCalculado = corriendo; }

  const totalRetiros = pesos(movimientos.reduce((a, m) => a + m.retiro, 0));
  const totalDepositos = pesos(movimientos.reduce((a, m) => a + m.deposito, 0));
  const finalCalculado = pesos((saldoInicial ?? 0) - totalRetiros + totalDepositos);
  const cuadra = saldoFinal !== null && Math.abs(saldoFinal - finalCalculado) <= 0.02;

  if (saldoInicial === null) avisos.push('Nu: no se encontró el saldo inicial.');
  if (saldoFinal !== null && !cuadra) {
    avisos.push(
      `NO CUADRA: Nu declara saldo final ${saldoFinal.toFixed(2)} y los movimientos dan ` +
      `${finalCalculado.toFixed(2)} (dif ${pesos(saldoFinal - finalCalculado).toFixed(2)}).`);
  }
  if (movimientos.length === 0) {
    avisos.push('Nu: no se reconoció ningún movimiento en el detalle.');
  }

  return {
    banco: 'Nu',
    saldoInicial,
    saldoFinal,
    movimientos,
    totalRetiros,
    totalDepositos,
    conAdvertencia: movimientos.filter((m) => m.advertencia).length,
    inferidos: 0,
    cuadra,
    avisos,
  };
}

/**
 * MercadoPago — "Estado de saldos y movimientos". Cada movimiento son varios
 * renglones: la fecha sola ("01-07-2026", DD-MM-YYYY), la descripción
 * ("Liberación de dinero", "Transferencia enviada …"), el ID de la operación
 * (un número largo que pdf-parse a veces parte en dos), y al final el VALOR y el
 * SALDO **pegados** con signo de peso: "$ 89.22$ 428.37" (o con el ID pegado
 * enfrente: "166755449692$ 89.22$ 428.37"). El VALOR viene FIRMADO —negativo es
 * salida—, así que el lado sale del signo, no de una diferencia de saldos. Trae
 * saldo por renglón, que se guarda para cotejar. La lectura arranca en "DETALLE
 * DE MOVIMIENTOS"; los "1/20" de página y los encabezados de columna se ignoran.
 */
function extraerMercadoPago(
  texto: string, opciones: { anio?: number; mes?: number }, avisos: string[]
): ResultadoExtraccion {
  const buscar = (re: RegExp): number | null => { const m = re.exec(texto); return m ? aNumero(m[1]) : null; };
  const saldoInicial = buscar(/Saldo\s*inicial:?\s*\$?\s*(-?[\d,]+\.\d{2})/i);
  const saldoFinal = buscar(/Saldo\s*final:?\s*\$?\s*(-?[\d,]+\.\d{2})/i);

  const lineas = texto.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let ini = lineas.findIndex((l) => /DETALLE\s+DE\s+MOVIMIENTOS/i.test(l));
  if (ini < 0) ini = 0;

  const esFecha = (l: string) => /^\d{2}-\d{2}-\d{4}$/.test(l);
  // El cierre del movimiento: VALOR y SALDO pegados al final del renglón.
  const RX_VALOR_SALDO = /\$\s*(-?[\d,]+\.\d{2})\s*\$\s*(-?[\d,]+\.\d{2})\s*$/;
  const esRuido = (l: string) =>
    /^\d+\/\d+$/.test(l) ||
    /^Fecha|^Descripci|^ID\s*de\s*la|^operaci[óo]n|^Valor\s*Saldo|^ValorSaldo|^Valor$|^Saldo$/i.test(l);

  const movimientos: MovimientoExtraido[] = [];
  let orden = 0;
  let fecha = '';
  let desc: string[] = [];

  for (let i = ini + 1; i < lineas.length; i++) {
    const l = lineas[i];
    if (esRuido(l)) continue;
    if (esFecha(l)) { fecha = `${l.slice(6, 10)}-${l.slice(3, 5)}-${l.slice(0, 2)}`; desc = []; continue; }

    const m = RX_VALOR_SALDO.exec(l);
    if (m && fecha) {
      const valor = aNumero(m[1]);   // firmado: negativo = salida
      const saldo = aNumero(m[2]);
      const concepto = desc.filter((d) => /[a-záéíóúñ]/i.test(d)).join(' ').slice(0, 140) || 'Movimiento';
      // El ID puede venir pegado enfrente del valor, o en las líneas de puros dígitos.
      const idPref = (l.split('$')[0] || '').replace(/\D/g, '');
      const idDesc = desc.filter((d) => /^\d+$/.test(d)).join('');
      movimientos.push({
        fecha, concepto, referencia: (idPref || idDesc || '').slice(0, 60),
        retiro: valor < 0 ? pesos(Math.abs(valor)) : 0,
        deposito: valor > 0 ? pesos(valor) : 0,
        saldo: pesos(saldo), saldoCalculado: 0, advertencia: '',
        inferido: false, duda: false, orden: orden++, lineaOrigen: l,
      });
      desc = [];
      continue;
    }
    desc.push(l); // descripción o ID (se resuelve al cerrar)
  }

  // Arrastre desde el saldo inicial y cotejo contra el saldo final declarado.
  let corriendo = saldoInicial ?? 0;
  for (const mv of movimientos) { corriendo = pesos(corriendo - mv.retiro + mv.deposito); mv.saldoCalculado = corriendo; }
  const totalRetiros = pesos(movimientos.reduce((a, m) => a + m.retiro, 0));
  const totalDepositos = pesos(movimientos.reduce((a, m) => a + m.deposito, 0));
  const finalCalculado = pesos((saldoInicial ?? 0) - totalRetiros + totalDepositos);
  const cuadra = saldoFinal !== null && Math.abs(saldoFinal - finalCalculado) <= 0.02;

  if (saldoInicial === null) avisos.push('MercadoPago: no se encontró el saldo inicial.');
  if (saldoFinal !== null && !cuadra) {
    avisos.push(
      `NO CUADRA: MercadoPago declara saldo final ${saldoFinal.toFixed(2)} y los movimientos dan ` +
      `${finalCalculado.toFixed(2)} (dif ${pesos(saldoFinal - finalCalculado).toFixed(2)}).`);
  }
  if (movimientos.length === 0) avisos.push('MercadoPago: no se reconoció ningún movimiento en el detalle.');

  return {
    banco: 'MercadoPago', saldoInicial, saldoFinal, movimientos,
    totalRetiros, totalDepositos,
    conAdvertencia: 0, inferidos: 0, cuadra, avisos,
  };
}

/* Parser propio de Bancrea. Su "Detalle de Movimientos" no pone la fila en un
 * renglón: primero imprime los tres importes de la fila (Saldo · Depósito ·
 * Retiro, en ese orden y explícitos —no hay que inferir signo—) y DESPUÉS, en
 * uno o varios renglones, el concepto y la fecha, esta última pegada al final
 * del texto ("TRANSFERENCIA SPEI ENVIADA6-JUL-26"). Los saldos del período se
 * imprimen "valor+etiqueta" ("8,924.55Saldo Inicial del Período"). */
function extraerBancrea(
  texto: string, opciones: { anio?: number; mes?: number }, avisos: string[]
): ResultadoExtraccion {
  const lineas = texto.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  // Saldos del período: el valor va pegado ANTES de la etiqueta.
  const buscarAntes = (re: RegExp): number | null => { const m = re.exec(texto); return m ? aNumero(m[1]) : null; };
  const saldoInicial = buscarAntes(/([\d,]+\.\d{2})\s*SALDO\s*INICIAL/i);
  const saldoFinal = buscarAntes(/([\d,]+\.\d{2})\s*SALDO\s*FINAL/i);

  // Renglón de importes de una fila: Saldo, Depósito, Retiro (3 importes al inicio).
  const RX_TRES = /^([\d,]+\.\d{2})\s+([\d,]+\.\d{2})\s+([\d,]+\.\d{2})/;
  // La fecha "6-JUL-26" esté donde esté, aunque venga pegada a letras.
  const fechaEnBloque = (lns: string[]): string => {
    for (const l of lns) {
      const m = /(\d{1,2})[-/]([A-Za-zÁÉÍÓÚÑáéíóúñ]{3})[-/](\d{2,4})(?!\d)/.exec(l);
      if (m) { const iso = aFechaIso(`${m[1]}-${m[2]}-${m[3]}`, opciones.anio); if (iso) return iso; }
    }
    return '';
  };
  // Cortes que terminan el bloque de detalle de un movimiento (otra fila o pie de página).
  const esCorte = (l: string) =>
    RX_TRES.test(l) ||
    /Detalle de Movimientos|SaldosDep[óo]sitos|P[ÁA]G\.\s*\d|BANCO BANCREA|ESTADO DE CUENTA|www\.bancrea|SALDO\s*(INICIAL|FINAL)|NO\.\s*DE\s*CUENTA/i.test(l);

  const movimientos: MovimientoExtraido[] = [];
  let orden = 0;
  let enDetalle = false;

  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i];
    if (!enDetalle) { if (/Detalle de Movimientos/i.test(l)) enDetalle = true; continue; }
    const m = RX_TRES.exec(l);
    if (!m) continue;

    const saldo = aNumero(m[1]), deposito = aNumero(m[2]), retiro = aNumero(m[3]);
    // Detalle: lo que sobra de esta línea (tras los 3 importes) + renglones siguientes hasta el próximo corte.
    const cont: string[] = [];
    const resto = l.slice(m[0].length).trim();
    if (resto) cont.push(resto);
    let j = i + 1;
    for (; j < lineas.length; j++) { if (esCorte(lineas[j])) break; cont.push(lineas[j]); }

    const fecha = fechaEnBloque(cont);
    // Concepto: se le quita una ref BCREA pegada al inicio y la fecha (con lo que la sigue) al final.
    const limpiar = (c: string) => c
      .replace(/^BCREA\d+/i, '')
      .replace(/(\d{1,2})[-/][A-Za-zÁÉÍÓÚÑáéíóúñ]{3}[-/]\d{2,4}.*$/, '')
      .trim();
    // La descripción del movimiento es la línea con la palabra clave (ENVIADA/RECIBIDA/COMISIÓN…);
    // sólo si no la hay se cae a la línea de la fecha y, por último, al primer texto no-bancario.
    const KW = /TRANSFERENCIA|COMISI|SPEI|DEP[ÓO]SITO|RETIRO|\bPAGO\b|ABONO|CARGO|INTER[ÉE]S|TRASPASO/i;
    const noDato = (c: string) => /[A-Za-zÁÉÍÓÚÑ]/.test(c) && !/^Bco\.|^Cta:|^Rastreo|^Ref:|^Rfc:|^T\.C\.|^Iva:|^Cve\./i.test(c);
    let concepto =
      limpiar(cont.find((c) => KW.test(c) && noDato(c)) || '') ||
      limpiar(cont.find((c) => /\d{1,2}[-/][A-Za-zÁÉÍÓÚÑáéíóúñ]{3}[-/]\d{2,4}/.test(c) && noDato(c)) || '') ||
      limpiar(cont.find(noDato) || '') ||
      'Movimiento';

    if (deposito > 0 || retiro > 0) {
      movimientos.push({
        fecha, concepto: concepto.slice(0, 140),
        referencia: [resto, ...cont].filter(Boolean).join(' ').slice(0, 500),
        retiro: pesos(retiro), deposito: pesos(deposito),
        saldo: pesos(saldo), saldoCalculado: 0, advertencia: '',
        inferido: false, duda: false, orden: orden++, lineaOrigen: l,
      });
    }
    i = j - 1;
  }

  // Arrastre desde el saldo inicial; se coteja contra el saldo por renglón que sí trae Bancrea.
  let corriendo = saldoInicial ?? 0;
  for (const mv of movimientos) {
    corriendo = pesos(corriendo - mv.retiro + mv.deposito);
    mv.saldoCalculado = corriendo;
    if (mv.saldo !== null && Math.abs(mv.saldo - corriendo) > 0.02) {
      mv.advertencia = 'el saldo declarado no coincide con el arrastre';
    }
  }

  const totalRetiros = pesos(movimientos.reduce((a, m) => a + m.retiro, 0));
  const totalDepositos = pesos(movimientos.reduce((a, m) => a + m.deposito, 0));
  const finalCalculado = pesos((saldoInicial ?? 0) - totalRetiros + totalDepositos);
  const cuadra = saldoFinal !== null && Math.abs(saldoFinal - finalCalculado) <= 0.02;

  if (saldoInicial === null) avisos.push('Bancrea: no se encontró el saldo inicial.');
  if (saldoFinal !== null && !cuadra) {
    avisos.push(
      `NO CUADRA: Bancrea declara saldo final ${saldoFinal.toFixed(2)} y los movimientos dan ` +
      `${finalCalculado.toFixed(2)} (dif ${pesos(saldoFinal - finalCalculado).toFixed(2)}).`);
  }
  if (movimientos.length === 0) avisos.push('Bancrea: no se reconoció ningún movimiento en el detalle.');

  return {
    banco: 'Bancrea',
    saldoInicial,
    saldoFinal,
    movimientos,
    totalRetiros,
    totalDepositos,
    conAdvertencia: movimientos.filter((m) => m.advertencia).length,
    inferidos: 0,
    cuadra,
    avisos,
  };
}

/* Busca un importe que sigue a una etiqueta aunque estén en renglones distintos
 * (Afirme/Banamex imprimen "Saldo inicial$" y el número aparte). \s incluye \n. */
function importeTrasEtiqueta(texto: string, re: RegExp): number | null {
  const m = re.exec(texto);
  return m ? aNumero(m[1]) : null;
}

/**
 * Afirme entrega el estado como CFDI. En el "DETALLE DE OPERACIONES" cada
 * movimiento es un renglón "DD$ <saldo><descripción/referencia>[ $ <importe>]":
 * el PRIMER importe es el SALDO CORRIENTE, no el movimiento. El movimiento (y su
 * lado) salen de la diferencia contra el saldo anterior — telescopia y cuadra
 * sola contra el "Saldo al corte". El mes viene del período del corte.
 */
function extraerAfirme(
  texto: string, opciones: { anio?: number; mes?: number }, avisos: string[]
): ResultadoExtraccion {
  const lineas = texto.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  const saldoInicial = importeTrasEtiqueta(texto, /Saldo\s*inicial\s*\$?\s*([\d,]+\.\d{2})/i);
  const saldoFinal =
    importeTrasEtiqueta(texto, /Saldo\s*al\s*corte\s*\$?\s*([\d,]+\.\d{2})/i) ??
    importeTrasEtiqueta(texto, /Saldo\s*final\s*\$?\s*([\d,]+\.\d{2})/i);

  // El mes/año del período del corte ("01ENE2025AL31ENE2025"); si no, lo de opciones.
  let anio = opciones.anio, mesNum = opciones.mes;
  const per = /(\d{2})([A-Za-zÁÉÍÓÚÑ]{3})(\d{4})\s*AL\s*\d{2}[A-Za-zÁÉÍÓÚÑ]{3}\d{4}/i.exec(texto);
  if (per) { const iso = aFechaIso(`${per[1]}-${per[2]}-${per[3]}`); if (iso) { anio = Number(iso.slice(0, 4)); mesNum = Number(iso.slice(5, 7)); } }
  const fechaDeDia = (dia: string) =>
    anio && mesNum ? `${anio}-${String(mesNum).padStart(2, '0')}-${dia.padStart(2, '0')}` : '';

  const movimientos: MovimientoExtraido[] = [];
  let orden = 0, enDetalle = false;
  let prev = saldoInicial ?? 0;
  const RX_MOV = /^(\d{2})\$\s*([\d,]+\.\d{2})(.*)$/;

  for (const l of lineas) {
    if (!enDetalle) { if (/DETALLE\s+DE\s+OPERACIONES/i.test(l)) enDetalle = true; continue; }
    const m = RX_MOV.exec(l);
    if (!m) continue;
    const dia = m[1];
    const saldo = aNumero(m[2]);
    const delta = pesos(saldo - prev);
    prev = saldo;
    if (delta === 0) continue; // sin efecto (p.ej. un ajuste que no mueve saldo)
    // Descripción: lo que sigue al saldo, sin el importe pegado al final ni relleno.
    const concepto = (m[3] || '')
      .replace(/\$?\s*[\d,]+\.\d{2}\s*$/, '')
      .replace(/\s{2,}/g, ' ').trim() || 'Movimiento';
    movimientos.push({
      fecha: fechaDeDia(dia), concepto: concepto.slice(0, 140),
      referencia: l.slice(0, 300),
      retiro: delta < 0 ? pesos(-delta) : 0,
      deposito: delta > 0 ? pesos(delta) : 0,
      saldo: pesos(saldo), saldoCalculado: 0, advertencia: '',
      inferido: false, duda: false, orden: orden++, lineaOrigen: l,
    });
  }

  let corriendo = saldoInicial ?? 0;
  for (const mv of movimientos) { corriendo = pesos(corriendo - mv.retiro + mv.deposito); mv.saldoCalculado = corriendo; }
  const totalRetiros = pesos(movimientos.reduce((a, m) => a + m.retiro, 0));
  const totalDepositos = pesos(movimientos.reduce((a, m) => a + m.deposito, 0));
  const finalCalculado = pesos((saldoInicial ?? 0) - totalRetiros + totalDepositos);
  const cuadra = saldoFinal !== null && Math.abs((saldoFinal ?? 0) - finalCalculado) <= 0.02;

  if (saldoInicial === null) avisos.push('Afirme: no se encontró el saldo inicial.');
  if (saldoFinal !== null && !cuadra) {
    avisos.push(`NO CUADRA: Afirme declara saldo final ${saldoFinal.toFixed(2)} y los movimientos dan ${finalCalculado.toFixed(2)} (dif ${pesos((saldoFinal ?? 0) - finalCalculado).toFixed(2)}).`);
  }
  if (movimientos.length === 0) avisos.push('Afirme: no se reconoció ningún movimiento en el detalle.');

  return {
    banco: 'Afirme', saldoInicial, saldoFinal, movimientos, totalRetiros, totalDepositos,
    conAdvertencia: 0, inferidos: 0, cuadra, avisos,
  };
}

/**
 * Consubanco (CONSUCUENTA) — estado TABULAR. Cada movimiento abre con
 * "DD mmm YYYY <concepto><monto> <saldo>" (concepto pegado al importe; el separador de
 * importes ya desenganchó monto y saldo), y debajo trae líneas de descripción y
 * "Referencia NNN". El ÚLTIMO importe de la línea de fecha es el SALDO corriente; el
 * movimiento —y su lado abono/cargo— sale de la DIFERENCIA de saldos (como Afirme/BBVA),
 * robusto aunque las columnas Abono/Cargo se pierdan al colapsar los espacios.
 */
function extraerConsubanco(
  texto: string, _opciones: { anio?: number; mes?: number }, avisos: string[]
): ResultadoExtraccion {
  const lineas = texto.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const saldoInicial = importeTrasEtiqueta(texto, /Saldo\s*Inicial\s*del\s*Periodo\s*\$?\s*([\d,]+\.\d{2})/i);
  const saldoFinal = importeTrasEtiqueta(texto, /Saldo\s*final\s*\(?\+?\)?\s*\$?\s*([\d,]+\.\d{2})/i);

  const RX_FECHA = /^(\d{1,2})\s+([A-Za-zÁÉÍÓÚÑ]{3,})\s+(\d{4})(.*)$/;
  const RX_IMP = /[\d,]+\.\d{2}/g;
  const mesOk = (s: string) => !!MESES_ES[s.toUpperCase().slice(0, 3)];

  // Líneas que ABREN un movimiento (fecha con mes válido), dentro del detalle.
  const idx: number[] = [];
  let enDetalle = false;
  for (let i = 0; i < lineas.length; i++) {
    if (!enDetalle) { if (/Detalle\s+de\s+operaciones/i.test(lineas[i])) enDetalle = true; continue; }
    const m = RX_FECHA.exec(lineas[i]);
    if (m && mesOk(m[2]) && (m[4] || '').match(RX_IMP)) idx.push(i);
  }

  const movimientos: MovimientoExtraido[] = [];
  let prev = saldoInicial ?? 0; let orden = 0;
  for (let k = 0; k < idx.length; k++) {
    const i = idx[k];
    const fin = k + 1 < idx.length ? idx[k + 1] : lineas.length;
    const m = RX_FECHA.exec(lineas[i])!;
    const fecha = aFechaIso(`${m[1]}-${m[2].slice(0, 3)}-${m[3]}`);
    const resto = m[4] || '';
    const nums = resto.match(RX_IMP) || [];
    const saldo = aNumero(nums[nums.length - 1]);
    const delta = pesos(saldo - prev);
    prev = saldo;
    if (delta === 0) continue;   // un movimiento que no mueve el saldo no aporta
    let concepto = resto.replace(RX_IMP, ' ').replace(/\s{2,}/g, ' ').trim();
    let referencia = '';
    for (let j = i + 1; j < fin; j++) {
      const c = lineas[j];
      const ref = /Referencia\s+([\w-]+)/i.exec(c);
      if (ref) { referencia = ref[1]; continue; }
      if (concepto.length < 110) concepto = `${concepto} ${c.replace(RX_IMP, ' ')}`.replace(/\s{2,}/g, ' ').trim();
    }
    movimientos.push({
      fecha, concepto: (concepto || 'Movimiento').slice(0, 140), referencia,
      retiro: delta < 0 ? pesos(-delta) : 0, deposito: delta > 0 ? pesos(delta) : 0,
      saldo: pesos(saldo), saldoCalculado: 0, advertencia: '', inferido: false, duda: false,
      orden: orden++, lineaOrigen: lineas[i].slice(0, 300),
    });
  }

  let corr = saldoInicial ?? 0;
  for (const mv of movimientos) { corr = pesos(corr - mv.retiro + mv.deposito); mv.saldoCalculado = corr; }
  const totalRetiros = pesos(movimientos.reduce((a, m) => a + m.retiro, 0));
  const totalDepositos = pesos(movimientos.reduce((a, m) => a + m.deposito, 0));
  const finalCalc = pesos((saldoInicial ?? 0) - totalRetiros + totalDepositos);
  const cuadra = saldoFinal !== null && Math.abs((saldoFinal ?? 0) - finalCalc) <= 0.02;
  if (saldoInicial === null) avisos.push('Consubanco: no se encontró el saldo inicial.');
  if (saldoFinal !== null && !cuadra) {
    avisos.push(`NO CUADRA: Consubanco declara saldo final ${saldoFinal.toFixed(2)} y los movimientos dan ${finalCalc.toFixed(2)} (dif ${pesos((saldoFinal ?? 0) - finalCalc).toFixed(2)}).`);
  }
  if (!movimientos.length) avisos.push('Consubanco: no se reconoció ningún movimiento en el detalle.');

  return {
    banco: 'Consubanco', saldoInicial, saldoFinal, movimientos, totalRetiros, totalDepositos,
    conAdvertencia: 0, inferidos: 0, cuadra, avisos,
  };
}

/**
 * Banregio (CUENTA NARANJA FULL) — estado TABULAR con columnas DIA·CONCEPTO·CARGOS·
 * ABONOS·SALDO. Cada movimiento ABRE con "DD<CODE> …" (p. ej. "01TRA …", "02INT …"),
 * el concepto se extiende por VARIAS líneas, y al final van `importe`+`saldo` (el
 * separador de importes ya los desenganchó). El ÚLTIMO importe del bloque es el SALDO
 * corriente; el movimiento —y su lado abono/cargo— sale de la DIFERENCIA de saldos
 * (como Afirme/Banamex/Consubanco), robusto aunque las columnas Cargo/Abono se fundan
 * al colapsar los espacios. Antes caía al parser genérico, que sólo pescaba ~9-10 de
 * las 40+ operaciones (los renglones de UNA sola línea), perdiendo todos los SPEI
 * (concepto multilínea). El día sólo trae DD: el mes/año salen del periodo
 * ("del 01 al 31 de OCTUBRE 2026") o de las opciones de la carga.
 */
function extraerBanregio(
  texto: string, opciones: { anio?: number; mes?: number }, avisos: string[]
): ResultadoExtraccion {
  // Saldo inicial: "3,134.72Saldo Inicial" (importe ANTES de la etiqueta en la tabla).
  const mIni = /([\d,]+\.\d{2})\s*Saldo\s*Inicial/i.exec(texto);
  const saldoInicial = mIni ? aNumero(mIni[1]) : null;
  // Saldo final: la fila de totales "… 3,802.68Total" o el resumen "= Saldo Final … $3,802.68".
  const mFin = /([\d,]+\.\d{2})\s*Total\b/i.exec(texto)
    || /Saldo\s*Final[\s\S]{0,60}?\$\s*([\d,]+\.\d{2})/i.exec(texto);
  const saldoFinal = mFin ? aNumero(mFin[1]) : null;

  // Mes/año del periodo ("del 01 al 31 de OCTUBRE 2026"); las opciones mandan si vienen.
  const mPer = /de\s+([A-Za-zÁÉÍÓÚÑ]{3,12})\s+(\d{4})/i.exec(texto);
  const anio = opciones.anio || (mPer ? Number(mPer[2]) : undefined);
  const mes = opciones.mes || (mPer ? MESES_ES[mPer[1].toUpperCase()] || MESES_ES[mPer[1].toUpperCase().slice(0, 3)] : undefined);

  // Quita el ENCABEZADO/PIE que se repite en cada página (todo lo que va de un
  // "Página N de M" hasta el siguiente encabezado "DIACONCEPTO…"), para que un
  // movimiento que cruza el corte de página no arrastre esa basura en su concepto.
  const crudas = texto.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const lineas: string[] = [];
  let saltando = false;
  for (const l of crudas) {
    if (/^P[áa]gina\s+\d+\s+de\s+\d+/i.test(l)) { saltando = true; continue; }
    if (saltando) { if (/DIACONCEPTO|DIA\s*CONCEPTO/i.test(l)) saltando = false; continue; }
    lineas.push(l);
  }

  const RX_IMP = /[\d,]+\.\d{2}/g;
  // Arranque de movimiento: DD (01-31) + código de 2-5 letras (TRA/INT/…) + espacio o
  // guion. Las líneas de continuación arrancan con texto o con números largos de
  // referencia (DD seguido de más dígitos), así que no colisionan.
  const RX_MOV = /^(\d{2})([A-Z]{2,5})[\s-]/;
  const diaOk = (s: string) => { const d = Number(s); return d >= 1 && d <= 31; };

  let ini = lineas.findIndex((l) => /DIACONCEPTO|DIA\s*CONCEPTO/i.test(l));
  if (ini < 0) ini = 0;
  // Fin del detalle de la CHEQUERA: donde arranca otra sección —detalle del crédito
  // ("27036 - DISPOSICION-CAPITAL…"), detalle de comisiones— o la fila de totales. El
  // PRIMERO que aparezca tras los movimientos. Sin esto, el último movimiento absorbía
  // esa sección y tomaba un saldo equivocado (descuadre). Ojo: una «Disposición del
  // Crédito» que SÍ es movimiento viene como "27TRA …", no como "27036 - DISPOSICION".
  const RX_FIN = [
    /Detalle\s*de\s*Comisiones/i,
    /^Total[\d,]/i,                                               // "Total99,400.00 0.00"
    /^\d{3,}\s*-\s*DISPOSICION/i,                                 // detalle del crédito
    /[\d,]+\.\d{2}\s+[\d,]+\.\d{2}\s+[\d,]+\.\d{2}\s*Total\b/i,    // fila de totales (3 montos)
    /Saldo\s*M[íi]nimo/i,
  ];
  let fin = lineas.length;
  for (let i = ini + 1; i < lineas.length; i++) {
    if (RX_FIN.some((rx) => rx.test(lineas[i]))) { fin = i; break; }
  }

  const idx: number[] = [];
  for (let i = ini; i < fin; i++) {
    const m = RX_MOV.exec(lineas[i]);
    if (m && diaOk(m[1])) idx.push(i);
  }

  const movimientos: MovimientoExtraido[] = [];
  let prev = saldoInicial ?? 0; let orden = 0;
  for (let k = 0; k < idx.length; k++) {
    const a = idx[k];
    const b = k + 1 < idx.length ? idx[k + 1] : fin;
    const bloque = lineas.slice(a, b).join(' ');
    const dia = RX_MOV.exec(lineas[a])![1];
    const nums = bloque.match(RX_IMP) || [];
    if (!nums.length) continue;                 // sin importe = no es un movimiento real
    const saldo = aNumero(nums[nums.length - 1]);
    const delta = pesos(saldo - prev);
    prev = saldo;
    if (delta === 0) continue;                  // no mueve el saldo (comisión exenta, etc.)
    const concepto = bloque.replace(/^\d{2}/, '').replace(RX_IMP, ' ').replace(/\s{2,}/g, ' ').trim();
    const fecha = (anio && mes) ? `${anio}-${String(mes).padStart(2, '0')}-${dia.padStart(2, '0')}` : '';
    movimientos.push({
      fecha, concepto: (concepto || 'Movimiento').slice(0, 160), referencia: '',
      retiro: delta < 0 ? pesos(-delta) : 0, deposito: delta > 0 ? pesos(delta) : 0,
      saldo: pesos(saldo), saldoCalculado: 0, advertencia: '', inferido: false, duda: false,
      orden: orden++, lineaOrigen: lineas[a].slice(0, 300),
    });
  }

  let corr = saldoInicial ?? 0;
  for (const mv of movimientos) { corr = pesos(corr - mv.retiro + mv.deposito); mv.saldoCalculado = corr; }
  const totalRetiros = pesos(movimientos.reduce((a, m) => a + m.retiro, 0));
  const totalDepositos = pesos(movimientos.reduce((a, m) => a + m.deposito, 0));
  const finalCalc = pesos((saldoInicial ?? 0) - totalRetiros + totalDepositos);
  const cuadra = saldoFinal !== null && Math.abs((saldoFinal ?? 0) - finalCalc) <= 0.02;
  if (saldoInicial === null) avisos.push('Banregio: no se encontró el saldo inicial.');
  if (!anio || !mes) avisos.push('Banregio: no se reconoció el mes/año del periodo; captura el periodo al subir el PDF.');
  if (saldoFinal !== null && !cuadra) {
    avisos.push(`NO CUADRA: Banregio declara saldo final ${saldoFinal.toFixed(2)} y los movimientos dan ${finalCalc.toFixed(2)} (dif ${pesos((saldoFinal ?? 0) - finalCalc).toFixed(2)}).`);
  }
  if (!movimientos.length) avisos.push('Banregio: no se reconoció ningún movimiento en el detalle.');

  return {
    banco: 'BanRegio', saldoInicial, saldoFinal, movimientos, totalRetiros, totalDepositos,
    conAdvertencia: 0, inferidos: 0, cuadra, avisos,
  };
}

/**
 * Banamex reparte cada operación en un bloque largo delimitado por su FECHA
 * ("09   JUL"), y AL CIERRE imprime "…SUC <4 díg><importe> <saldo>" con el saldo
 * pegado a la sucursal. Se lee por bloques: el SALDO corriente es el último
 * importe tras "SUC dddd" (los 4 dígitos de sucursal lo aíslan del importe), y el
 * movimiento —y su lado— salen de la diferencia contra el saldo anterior.
 */
function extraerBanamex(
  texto: string, opciones: { anio?: number; mes?: number }, avisos: string[]
): ResultadoExtraccion {
  const lineas = texto.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  const saldoInicial =
    importeTrasEtiqueta(texto, /Saldo\s*anterior\s*(?:En\s*pesos\s*M\.?N\.?\s*)?\$?\s*([\d,]+\.\d{2})/i);
  const saldoFinal =
    importeTrasEtiqueta(texto, /Saldo\s*al\s*[Cc]orte\s*\$?\s*([\d,]+\.\d{2})/i);

  /* La fecha va sola en su renglón: "09 JUL" (con espacio) o "07AGO" (pegada, sin
   * año) según la plantilla. Se valida el mes para no confundir un código con una
   * fecha. */
  const RX_FECHA = /^(\d{1,2})\s*([A-Za-zÁÉÍÓÚÑ]{3})\.?$/;
  const esFechaBmx = (l: string) => { const m = RX_FECHA.exec(l); return !!m && !!MESES_ES[m[2].toUpperCase()]; };
  // La línea de cierre de cada operación lleva "HORA HH:MM" y/o "SUC dddd"; ahí,
  // al final, va el SALDO. Pero el saldo suele venir pegado a la hora o a la
  // sucursal ("HORA 14:52<retiro> <saldo>", "SUC 0511<saldo>"): se desengancha
  // metiendo un espacio tras la hora y tras los 4 dígitos de sucursal, y el saldo
  // es el ÚLTIMO importe de la última línea de cierre del bloque.
  const esCierre = /HORA\s?\d{1,2}:\d{2}|SUC\s?\d{4}/i;
  const desglosar = (s: string) => s
    .replace(/(SUC\s?\d{4})(?=\d)/gi, '$1 ')
    .replace(/(HORA\s?\d{1,2}:\d{2})(?=\d)/gi, '$1 ');
  const RX_IMPORTE = /[\d,]+\.\d{2}/g;

  const movimientos: MovimientoExtraido[] = [];
  let orden = 0, enDetalle = false;
  let prev = saldoInicial ?? 0;

  // Índices de las líneas de fecha dentro del detalle.
  const idxFecha: number[] = [];
  for (let i = 0; i < lineas.length; i++) {
    if (!enDetalle) { if (/Detalle\s+de\s+Operaciones/i.test(lineas[i])) enDetalle = true; continue; }
    if (esFechaBmx(lineas[i])) idxFecha.push(i);
  }

  for (let k = 0; k < idxFecha.length; k++) {
    const ini = idxFecha[k];
    const fin = k + 1 < idxFecha.length ? idxFecha[k + 1] : lineas.length;
    const bloque = lineas.slice(ini, fin);
    const fm = RX_FECHA.exec(lineas[ini])!;

    // El saldo corriente: el último importe de la última línea de cierre del bloque.
    let saldo: number | null = null;
    for (const b of bloque) {
      if (!esCierre.test(b)) continue;
      const nums = desglosar(b).match(RX_IMPORTE);
      if (nums && nums.length) saldo = aNumero(nums[nums.length - 1]);
    }
    if (saldo === null) continue; // bloque sin línea de cierre (no mueve saldo con certeza)

    const delta = pesos(saldo - prev);
    prev = saldo;
    if (delta === 0) continue; // comisión exenta u otro sin efecto

    // Concepto: primeras líneas de texto tras la fecha (antes de las referencias).
    const concepto = bloque.slice(1).find((b) => /[A-Za-zÁÉÍÓÚÑ]/.test(b) && !/^SUC|^CAJA|^HORA|^RASTREO|^REF\.|^CTA|^CLAVE|^\d/.test(b)) || 'Movimiento';
    const fecha = aFechaIso(`${fm[1]}-${fm[2]}-${opciones.anio || ''}`.replace(/-$/, ''), opciones.anio);

    movimientos.push({
      fecha, concepto: concepto.slice(0, 140), referencia: bloque.join(' ').slice(0, 400),
      retiro: delta < 0 ? pesos(-delta) : 0,
      deposito: delta > 0 ? pesos(delta) : 0,
      saldo: pesos(saldo), saldoCalculado: 0, advertencia: '',
      inferido: false, duda: false, orden: orden++, lineaOrigen: lineas[ini],
    });
  }

  let corriendo = saldoInicial ?? 0;
  for (const mv of movimientos) { corriendo = pesos(corriendo - mv.retiro + mv.deposito); mv.saldoCalculado = corriendo; }
  const totalRetiros = pesos(movimientos.reduce((a, m) => a + m.retiro, 0));
  const totalDepositos = pesos(movimientos.reduce((a, m) => a + m.deposito, 0));
  const finalCalculado = pesos((saldoInicial ?? 0) - totalRetiros + totalDepositos);
  const cuadra = saldoFinal !== null && Math.abs((saldoFinal ?? 0) - finalCalculado) <= 0.02;

  if (saldoInicial === null) avisos.push('Banamex: no se encontró el saldo anterior.');
  if (saldoFinal !== null && !cuadra) {
    avisos.push(`NO CUADRA: Banamex declara saldo al corte ${saldoFinal.toFixed(2)} y los movimientos dan ${finalCalculado.toFixed(2)} (dif ${pesos((saldoFinal ?? 0) - finalCalculado).toFixed(2)}).`);
  }
  if (movimientos.length === 0) avisos.push('Banamex: no se reconoció ningún movimiento en el detalle.');

  return {
    banco: 'Banamex', saldoInicial, saldoFinal, movimientos, totalRetiros, totalDepositos,
    conAdvertencia: 0, inferidos: 0, cuadra, avisos,
  };
}

/* ═══════════════════════════════════════════════════════════════════════════
   BBVA CON COLUMNAS OPER / LIQ  —  y el lado que el PDF no dice
   ───────────────────────────────────────────────────────────────────────────
   La plantilla (Maestra PYME y parientes) trae ocho columnas:

     FECHA OPER · FECHA LIQ · [COD.] · DESCRIPCIÓN · REFERENCIA ·
     CARGOS · ABONOS · SALDO OPERACIÓN · SALDO LIQUIDACIÓN

   y dos problemas que el texto solo no resuelve:

   1. CARGOS y ABONOS son dos columnas, pero `pdf-parse` colapsa los espacios:
      llega UN importe y nada dice de qué columna salió. El lado NO está en el
      texto.
   2. Los dos saldos se imprimen SÓLO en algunos renglones (el último de cada
      tanda), no en todos.

   De ahí sale el método. Cada tanda que termina en un renglón con saldo es un
   GRUPO, y para el grupo hay una ecuación que el banco mismo firma:

       Σ(abonos) − Σ(cargos) = saldo declarado − saldo anterior

   Con S = suma de los importes del grupo y Δ esa diferencia, los cargos del
   grupo tienen que sumar exactamente C = (S − Δ) / 2. Falta repartir, y se
   reparte POR CONCEPTO: medido contra estados reales, un mismo concepto cae
   siempre del mismo lado dentro de un estado —el único que va de los dos es
   «PAGO CUENTA DE TERCERO», que se resuelve renglón por renglón—.

   Se prueba el reparto que CONTRADICE A LA MENOS CONCEPTOS del diccionario, y
   primero a los que el diccionario no conoce. Si en ese mínimo hay una sola
   lectura que cuadra, ésa es —con la aritmética del banco como aval—. Si hay
   dos, el saldo no decide: el grupo queda EN DUDA y lo acomoda el usuario.
   Nunca se adivina.

   Lo que se resuelve con certeza se APRENDE («VENTAS DEBITO es abono») y sirve
   para los grupos grandes, donde buscar a ciegas sería imposible.
   ═══════════════════════════════════════════════════════════════════════════ */

/** Los dos renglones de fecha al inicio: "01/FEB 01/FEB" (o pegados). */
const RX_BBVA_ANCLA = /^(\d{2}\/[A-Z]{3})\s*(\d{2}\/[A-Z]{3})\s*(.*)$/;

/**
 * ¿Es esta plantilla? Lo dice el ENCABEZADO DE COLUMNAS, que esta plantilla
 * repite en cada hoja ("OPER LIQ [COD.] DESCRIPCIÓN REFERENCIA CARGOS ABONOS
 * OPERACIÓN LIQUIDACIÓN"). No basta contar renglones de movimiento: un estado
 * de un solo movimiento se caería al lector genérico, que lee esta plantilla al
 * revés. Si el encabezado no se pudo extraer, tres renglones con las dos fechas
 * valen como segunda señal.
 */
function pareceBbvaOperLiq(texto: string): boolean {
  if (/OPER\s*LIQ/i.test(texto)) return true;
  let n = 0;
  for (const l of texto.split(/\r?\n/)) {
    if (RX_BBVA_ANCLA.test(l.trim()) && ++n >= 3) return true;
  }
  return false;
}

/* ───────────────────────────────────────────────────────────────────────────
   LA FILA, PRIMERO
   ───────────────────────────────────────────────────────────────────────────
   La misma plantilla OPER/LIQ sale de dos maneras según el contrato. En la de
   empresa, el movimiento cabe en UN renglón de texto. En la de persona física
   («TARJETA BASICA BBVA»), el extractor de PDF lo parte en TRES:

       27/DIC29/DIC                        <- las dos fechas, solas
       RECARGAS Y PAQUETES BMOV            <- la descripción
       300.008,204.146,890.86              <- importe + saldo oper + saldo liq
          27/DIC 13:51 AUT:087735 …        <- la referencia, sangrada

   Las columnas son las mismas y el método para deducir el lado también: lo
   único distinto es DÓNDE EMPIEZA Y TERMINA UNA FILA. Así que no hay un lector
   nuevo — se arma la fila y se le entrega al que ya existe.

   El pliegue es inerte en la plantilla de empresa: allí el renglón de fechas
   nunca viene solo, y sin eso no se pliega nada.
   ─────────────────────────────────────────────────────────────────────────── */

/**
 * Un renglón que es SÓLO importes: "300.008,204.146,890.86".
 *
 * Admite que vengan ya separados ("300.00 8,204.14 6,890.86"): el despachador
 * corre `separarImportesPegados` antes que cualquier lector, así que aquí
 * pueden llegar de las dos formas. Exigir una sola dejaba fuera justo los
 * renglones que traen saldo —los que sostienen todo el cuadre—.
 */
const RX_BBVA_SOLO_IMPORTES = /^-?\d[\d,]*\.\d{2}(?:\s*-?\d[\d,]*\.\d{2})*$/;

/**
 * Lo que BBVA mete entre hoja y hoja, por si parte un movimiento en dos.
 *
 * OJO: aquí NO sirve `RX_RUIDO`. Esa lista lleva «DEPOSITOS?» y «CARGOS?» para
 * tumbar el ENCABEZADO de columnas cuando se cuela como continuación, pero en
 * esta plantilla hay descripciones REALES que empiezan igual —«DEPOSITO
 * EFECTIVO PRACTIC»— y usarla se comía el concepto del movimiento. Aquí se
 * nombra sólo lo que de verdad es mobiliario de la hoja.
 */
const RX_BBVA_CORTE = new RegExp(
  [
    '^No\\.\\s*de\\s*(Cuenta|Cliente)$',
    '^Estado de Cuenta$',
    '^TARJETA\\b.*BBVA$',
    '^BBVA MEXICO,',
    '^Av\\. Paseo de la Reforma',
    '^Detalle de Movimientos',
    '^FECHA\\s*SALDO$',
    '^OPER\\s*LIQ',        // el encabezado de columnas, pegado o no
    '^P[ÁA]GINA\\s',
    '^\\d{6,}$',           // el número de cuenta, suelto bajo su etiqueta
    '^[A-Z]\\d{6,}$',      // el número de cliente, suelto
  ].join('|'),
  'i'
);

/**
 * Pliega el movimiento repartido en varios renglones a UNO solo, con la forma
 * que el lector ya entiende: «OPER LIQ DESCRIPCIÓN IMPORTE [SALDOS]».
 *
 * Se pliega sólo cuando el renglón de fechas viene SOLO. De ahí se busca una
 * línea de texto (la descripción) y una de importes, saltando lo que el corte
 * de hoja mete en medio. Si antes de los importes aparece una SEGUNDA línea de
 * texto, o llega el siguiente movimiento, no se pliega: eso ya no es esta
 * forma y adivinarla sería inventar.
 */
function plegarRenglonesBbva(texto: string): string {
  const lineas = texto.split(/\r?\n/);
  const salida: string[] = [];

  for (let i = 0; i < lineas.length; i++) {
    const m = RX_BBVA_ANCLA.exec(lineas[i].trim());
    if (!m || m[3].trim()) { salida.push(lineas[i]); continue; }

    let desc = '', nums = '', hasta = -1;
    for (let j = i + 1; j < lineas.length && j <= i + 14; j++) {
      const t = lineas[j].trim();
      if (!t) continue;
      if (RX_BBVA_ANCLA.test(t)) break;             // el siguiente movimiento
      /* El renglón de importes se reconoce ANTES que el mobiliario: así un
       * importe de seis cifras no se confunde con un número de cuenta. */
      if (RX_BBVA_SOLO_IMPORTES.test(t)) { nums = t; hasta = j; break; }
      if (RX_BBVA_CORTE.test(t)) continue;
      if (desc) break;                              // dos textos antes del importe
      desc = t;
    }

    if (!nums) { salida.push(lineas[i]); continue; }
    salida.push(`${m[1]} ${m[2]} ${desc} ${nums}`.replace(/\s+/g, ' ').trim());
    i = hasta;
  }

  return salida.join('\n');
}

/** Importe mexicano estricto: la parte entera NO pasa de 3 dígitos sin coma. */
const RX_BBVA_IMPORTE = /\d{1,3}(?:,\d{3})*\.\d{2}/g;
const RX_BBVA_SOLO = /^\d{1,3}(?:,\d{3})*\.\d{2}$/;
const BBVA_TOPE_MAPA = 200000;
const BBVA_TOPE_CONCEPTOS = 14;
const BBVA_TOPE_VARIANTES = 6;

const aCentavos = (s: string) => Math.round(aNumero(s) * 100);

interface MovBbva {
  oper: string;
  liq: string;
  cod: string;
  /** Las lecturas posibles del importe (ver `variantesBbva`). */
  variantes: { valor: number; desc: string }[];
  v: number;
  /** Los saldos que el renglón imprime, cuando los imprime. */
  saldos: number[];
  ref: string[];
  linea: string;
  lado: 'cargo' | 'abono';
  duda: boolean;
  deducido: boolean;
}

/**
 * DÓNDE ACABA LA DESCRIPCIÓN Y EMPIEZA EL IMPORTE.
 *
 * Al colapsar los espacios, "FARM GUAD 1259" + "67.00" llega pegado como
 * "FARM GUAD 125967.00", que se puede leer de tres maneras (967.00, 67.00,
 * 7.00) y las tres son sintácticamente válidas. Las reglas para no inventar:
 *
 *   · El importe acaba en centavos y su parte entera lleva coma de miles si
 *     pasa de mil: nunca son más de 3 dígitos seguidos sin coma.
 *   · Lo que sobra (la cola de la descripción) NO puede traer coma: una coma de
 *     miles huérfana no existe.
 *   · Si el primer corte válido se come el tramo entero, no hay ambigüedad.
 *
 * Cuando quedan varias lecturas, el que decide es el SALDO, no una preferencia.
 */
function variantesBbva(resto: string): { variantes: { valor: number; desc: string }[]; saldos: number[] } {
  RX_BBVA_IMPORTE.lastIndex = 0;
  const m = RX_BBVA_IMPORTE.exec(resto);
  if (!m) return { variantes: [], saldos: [] };
  const saldos = (resto.match(RX_BBVA_IMPORTE) || []).slice(1).map(aCentavos);
  let i0 = m.index;
  while (i0 > 0 && /[\d,]/.test(resto[i0 - 1])) i0--;
  const tramo = resto.slice(i0, m.index + m[0].length);
  const variantes: { valor: number; desc: string }[] = [];
  for (let s = 0; s < tramo.length; s++) {
    const cifra = tramo.slice(s), sobra = tramo.slice(0, s);
    if (!RX_BBVA_SOLO.test(cifra) || sobra.includes(',')) continue;
    variantes.push({ valor: aCentavos(cifra), desc: (resto.slice(0, i0) + sobra).trim() });
    if (s === 0) break;
  }
  return { variantes, saldos };
}

/**
 * DE QUÉ LADO VA EL IMPORTE según lo que dice el concepto.
 *
 * La lista se recorre en orden, de lo MÁS específico a lo más general: «COMISION
 * VENTAS CREDITO» trae la palabra "ventas" y no es una venta. Lo que no cae en
 * ninguna regla se trata como cargo —en una chequera, un nombre de comercio
 * pelón es una compra— pero NO cuenta como pista firme: el saldo puede voltearlo.
 *
 * `firme` dice si la regla se da por buena o es sólo una corazonada. Lo que
 * DEVUELVE algo no tiene lado propio: voltea el de lo que devuelve. Un SPEI
 * devuelto reversa un envío (era cargo), así que entra; un cheque devuelto
 * reversa un depósito (era abono), así que sale. Y «cheque devuelto» también
 * puede ser uno que YO expedí y no se pagó, y entonces es lo contrario. Esas
 * reglas van sin firmar: el saldo del grupo las voltea sin pagar penalización.
 */
const PISTAS_BBVA: [RegExp, 'cargo' | 'abono' | '?', boolean?][] = [
  [/CUENTA\s*DE\s*TERCERO/, '?'],
  [/^I\.?V\.?A\.?\b/, 'cargo'],
  [/COMISION|^COM\b|\bCUOTA\b/, 'cargo'],
  [/CHEQUE\s*DEVUELT/, 'cargo', false],
  [/SPEI\s*DEVUELT|REVERSO|DEVOLUCION/, 'abono', false],
  [/SPEI\s*ENVIAD|TRASPASO\s*A\b|RETIRO|DISPOSICION|SERV\s*BANCA|PAGO\s*DE\s*N[OÓ]MINA/, 'cargo'],
  [/SPEI\s*RECIBID|DEP[OÓ]SITO|DEPOSITO|DEP\.?\s*CHEQUE|\bVENTAS?\b|BONIFICACION|^ABONO|INTERESES\s*A\s*FAVOR|TRASPASO\s*DE/, 'abono'],
];

/**
 * De cuántas maneras puede un subconjunto sumar `objetivo`, contadas POR
 * IMPORTE y no por renglón: dos renglones de 900.00 no son dos respuestas
 * distintas, son la misma. Devuelve cuántos de cada importe van del lado del
 * cargo. Acotado: si el mapa de sumas parciales crece de más se rinde, en vez
 * de colgar el servidor con un estado de mil movimientos.
 */
function repartosBbva(valores: number[], objetivo: number): {
  n: number; distintos: number[]; toma: number[];
} {
  const vacio = { n: 0, distintos: [], toma: [] };
  if (objetivo < 0) return vacio;
  const distintos = [...new Set(valores)];
  const cuantos = distintos.map((v) => valores.filter((x) => x === v).length);
  let mapa = new Map<number, { n: number; w: number[] }>([[0, { n: 1, w: distintos.map(() => 0) }]]);
  for (let i = 0; i < distintos.length; i++) {
    const nuevo = new Map(mapa);
    for (const [suma, o] of mapa) {
      for (let k = 1; k <= cuantos[i]; k++) {
        const s2 = suma + distintos[i] * k;
        if (s2 > objetivo) break;
        const y = nuevo.get(s2);
        if (y) y.n = Math.min(2, y.n + o.n);
        else { const w = o.w.slice(); w[i] = k; nuevo.set(s2, { n: Math.min(2, o.n), w }); }
      }
    }
    if (nuevo.size > BBVA_TOPE_MAPA) return vacio;
    mapa = nuevo;
  }
  const r = mapa.get(objetivo);
  return r ? { n: r.n, distintos, toma: r.w } : vacio;
}

function extraerBbvaOperLiq(
  texto: string, opciones: { anio?: number; mes?: number }, avisos: string[]
): ResultadoExtraccion {
  /* Primero la FILA: si el PDF repartió el movimiento en varios renglones, se
   * arma antes de leer nada. El resto del documento no se toca. */
  texto = plegarRenglonesBbva(texto);

  const periodo = detectarPeriodo(texto, opciones.anio);
  const leer = (re: RegExp) => { const m = re.exec(texto); return m ? aCentavos(m[1]) : null; };
  const saldoIniC = leer(/Saldo\s*(?:Anterior|(?:de\s*Liquidaci[óo]n\s*)?Inicial)[^\d]{0,4}(\d{1,3}(?:,\d{3})*\.\d{2})/i);
  /* El "(+)" sólo lo pone la plantilla de empresa; la de persona física escribe
   * "Saldo Final10,198.56" a secas. Sin este saldo no hay contra qué cuadrar. */
  const saldoFinC = leer(/Saldo\s*Final\s*(?:\(\+\))?[^\d]{0,4}(\d{1,3}(?:,\d{3})*\.\d{2})/i);

  /* El año de "01/FEB" lo pone el periodo del documento: el estado puede ir del
   * 27 de diciembre al 26 de enero y entonces hay dos años en juego. */
  const anioPara = (mes: number): number | undefined => {
    if (!periodo) return opciones.anio;
    const ai = Number(periodo.inicio.slice(0, 4)), af = Number(periodo.fin.slice(0, 4));
    for (const a of ai === af ? [ai] : [ai, af]) {
      const ym = `${a}-${String(mes).padStart(2, '0')}`;
      if (ym >= periodo.inicio.slice(0, 7) && ym <= periodo.fin.slice(0, 7)) return a;
    }
    return af;
  };
  const aIso = (ddMes: string): string => {
    const [dd, mmm] = ddMes.split('/');
    const mes = MESES_ES[mmm.toUpperCase()];
    if (!mes) return '';
    const a = anioPara(mes);
    return a ? `${a}-${String(mes).padStart(2, '0')}-${dd}` : '';
  };

  /* ── los renglones ── */
  const lineas = texto.split(/\r?\n/).map((l) => l.trim());
  const movs: MovBbva[] = [];
  for (let i = 0; i < lineas.length; i++) {
    const m = RX_BBVA_ANCLA.exec(lineas[i]);
    if (!m) continue;
    let resto = m[3], cod = '';
    /* COD. de operación (N06, V42, T20…): tres caracteres con al menos un
     * dígito. Sin el dígito sería "IVA COM SERV…", que no es un código. */
    const mc = /^([A-Z0-9]{3})\s+(?=\S)/.exec(resto);
    if (mc && /\d/.test(mc[1])) { cod = mc[1]; resto = resto.slice(mc[0].length); }
    const { variantes, saldos } = variantesBbva(resto);
    if (!variantes.length) continue;
    const ref: string[] = [];
    for (let j = i + 1; j < lineas.length && ref.length < 4; j++) {
      const l = lineas[j];
      if (!l || RX_BBVA_ANCLA.test(l) || RX_RUIDO.test(l)) break;
      ref.push(l);
    }
    movs.push({
      oper: m[1], liq: m[2], cod, variantes, v: 0, saldos, ref,
      linea: lineas[i], lado: 'cargo', duda: false, deducido: false,
    });
  }

  const imp = (m: MovBbva) => m.variantes[m.v].valor;
  const dsc = (m: MovBbva) => m.variantes[m.v].desc;
  /* El banco de la contraparte viene PEGADO al concepto ("SPEI RECIBIDOHSBC").
   * Se separa: el concepto es el movimiento y la contraparte es referencia. Así
   * todos los SPEI recibidos son UN concepto —no uno por banco—, que es lo que
   * hace que el lado aprendido sirva para todos. */
  const RX_SPEI = /^(SPEI\s+(?:RECIBIDO|ENVIADO|DEVUELTO))\s*(.+)$/i;
  const concepto = (m: MovBbva) => { const x = RX_SPEI.exec(dsc(m)); return x ? x[1] : dsc(m); };
  const contraparte = (m: MovBbva) => { const x = RX_SPEI.exec(dsc(m)); return x ? x[2] : ''; };
  const clave = (m: MovBbva) => (m.cod ? m.cod + '|' : '') + concepto(m).toUpperCase().replace(/\d+/g, '#').slice(0, 40);

  /* Lo que se aprende del PROPIO estado manda sobre el diccionario. */
  const aprendido = new Map<string, 'cargo' | 'abono'>();
  const pistaDe = (m: MovBbva): { lado: 'cargo' | 'abono' | '?'; firme: boolean } => {
    const ap = aprendido.get(clave(m));
    if (ap) return { lado: ap, firme: true };
    const u = concepto(m).toUpperCase();
    for (const [rx, lado, firme] of PISTAS_BBVA) {
      if (rx.test(u)) return { lado, firme: lado !== '?' && firme !== false };
    }
    return { lado: 'cargo', firme: false };
  };

  interface Reparto { lados: boolean[]; empatados: number[]; via: string; volteados: number }

  /** Reparte un grupo con la lectura de importes que tenga puesta. */
  const resolver = (g: MovBbva[], declarado: number, saldoPrev: number): Reparto | null => {
    const S = g.reduce((a, m) => a + imp(m), 0);
    const C = (S - (declarado - saldoPrev)) / 2;
    if (!Number.isInteger(C) || C < 0 || C > S) return null;

    const pistas = g.map(pistaDe);
    const sueltos: number[] = [];                                    // terceros: lado libre
    const conceptos = new Map<string, { filas: number[]; lado: 'cargo' | 'abono'; firme: boolean }>();
    g.forEach((m, i) => {
      if (pistas[i].lado === '?') { sueltos.push(i); return; }
      const k = clave(m);
      if (!conceptos.has(k)) {
        conceptos.set(k, { filas: [], lado: pistas[i].lado as 'cargo' | 'abono', firme: pistas[i].firme });
      }
      conceptos.get(k)!.filas.push(i);
    });
    const lista = [...conceptos.values()];
    const montos = sueltos.map((i) => imp(g[i]));

    const probar = (flips: Set<number>): { lados: boolean[]; empatados: number[] } | null => {
      let cargos = 0;
      const lados = g.map(() => false);
      lista.forEach((c, i) => {
        const cargo = flips.has(i) ? c.lado !== 'cargo' : c.lado === 'cargo';
        if (cargo) for (const f of c.filas) { lados[f] = true; cargos += imp(g[f]); }
      });
      const r = repartosBbva(montos, C - cargos);
      if (r.n !== 1) return null;
      /* El reparto por importe es único, pero si de un mismo importe van unos de
       * cargo y otros de abono, CUÁL renglón es cuál no lo dice el saldo: esos
       * quedan marcados para que los acomode el usuario. */
      const empatados: number[] = [];
      r.distintos.forEach((v, i) => {
        const filas = sueltos.filter((f) => imp(g[f]) === v);
        for (let k = 0; k < r.toma[i]; k++) lados[filas[k]] = true;
        if (r.toma[i] > 0 && r.toma[i] < filas.length) empatados.push(...filas);
      });
      return { lados, empatados };
    };

    /* Dos tandas: primero se permite voltear SÓLO los conceptos que el
     * diccionario no conoce (son los sospechosos naturales); si así no sale, se
     * permite contradecir una regla explícita. Dentro de cada tanda, de menos
     * conceptos volteados a más. */
    const noFirmes = lista.map((c, i) => i).filter((i) => !lista[i].firme);
    const todos = lista.map((_, i) => i);
    for (const universo of [noFirmes, todos]) {
      const k = Math.min(universo.length, BBVA_TOPE_CONCEPTOS);
      for (let n = 0; n <= Math.min(k, 3); n++) {
        const sols: { r: { lados: boolean[]; empatados: number[] } }[] = [];
        const combinar = (desde: number, flips: Set<number>) => {
          if (sols.length > 1) return;
          if (flips.size === n) { const r = probar(flips); if (r) sols.push({ r }); return; }
          for (let i = desde; i < k; i++) {
            flips.add(universo[i]); combinar(i + 1, flips); flips.delete(universo[i]);
            if (sols.length > 1) return;
          }
        };
        combinar(0, new Set());
        if (sols.length === 1) {
          const via = n === 0
            ? (sueltos.length ? 'el saldo del grupo, con el concepto de cada renglón'
                              : 'el concepto de cada renglón, cuadrado con el saldo')
            : `el saldo del grupo (${n} concepto${n > 1 ? 's' : ''} que el concepto no delataba)`;
          return { lados: sols[0].r.lados, empatados: sols[0].r.empatados, via, volteados: n };
        }
        if (sols.length > 1) break;   // el mínimo ya es ambiguo: a la siguiente tanda
      }
    }
    return null;
  };

  /** Si no sale, se prueban las otras lecturas posibles de los importes. */
  const resolverConVariantes = (g: MovBbva[], declarado: number, saldoPrev: number): Reparto | null => {
    const base = resolver(g, declarado, saldoPrev);
    if (base) return base;
    const amb = g.map((m, i) => (m.variantes.length > 1 ? i : -1)).filter((i) => i >= 0);
    if (!amb.length || amb.length > BBVA_TOPE_VARIANTES) return null;
    const sols: { r: Reparto; fijar: [number, number][] }[] = [];
    const rec = (k: number) => {
      if (sols.length > 1) return;
      if (k === amb.length) {
        const r = resolver(g, declarado, saldoPrev);
        if (r) sols.push({ r, fijar: amb.map((i) => [i, g[i].v] as [number, number]) });
        return;
      }
      const i = amb[k];
      for (let v = 0; v < g[i].variantes.length; v++) { g[i].v = v; rec(k + 1); if (sols.length > 1) break; }
      g[i].v = 0;
    };
    rec(0);
    if (sols.length !== 1) return null;
    sols[0].fijar.forEach(([i, v]) => { g[i].v = v; });
    for (const [i] of sols[0].fijar) g[i].deducido = true;
    return { ...sols[0].r, via: sols[0].r.via + ', que además fijó dónde acaba la descripción' };
  };

  /* ── grupos: cada uno termina en el renglón que imprime saldo ── */
  const grupos: MovBbva[][] = [];
  let tanda: MovBbva[] = [];
  for (const m of movs) { tanda.push(m); if (m.saldos.length) { grupos.push(tanda); tanda = []; } }
  const colaSinSaldo = tanda.length;
  if (colaSinSaldo) grupos.push(tanda);

  const declaradoDe = (g: MovBbva[]) => {
    const u = g[g.length - 1];
    return u.saldos.length ? u.saldos[0] : saldoFinC;
  };

  /* Varias vueltas: la primera resuelve lo que el saldo permite y aprende de ahí
   * el lado de cada concepto; las siguientes reintentan con lo aprendido, que es
   * lo que hace posibles los grupos de sesenta movimientos. */
  const resueltos = new Map<MovBbva[], Reparto>();
  for (let vuelta = 0; vuelta < 5; vuelta++) {
    let saldo = saldoIniC ?? 0, nuevos = 0;
    for (const g of grupos) {
      const declarado = declaradoDe(g);
      let r = resueltos.get(g);
      if (!r && declarado !== null) {
        r = resolverConVariantes(g, declarado, saldo) ?? undefined;
        if (r) { resueltos.set(g, r); nuevos++; }
      }
      if (r) {
        g.forEach((m, i) => { m.lado = r!.lados[i] ? 'cargo' : 'abono'; });
        for (const m of g) {
          /* El único concepto que de veras va de los dos lados: no se aprende. */
          if (/CUENTA\s*DE\s*TERCERO/.test(concepto(m).toUpperCase())) continue;
          const k = clave(m);
          if (!aprendido.has(k)) aprendido.set(k, m.lado);
        }
      }
      if (declarado !== null) saldo = declarado;
    }
    if (!nuevos) break;
  }

  /* ── al formato común ── */
  const movimientos: MovimientoExtraido[] = [];
  let orden = 0, enDuda = 0;
  for (const g of grupos) {
    const r = resueltos.get(g);
    const declarado = declaradoDe(g);
    g.forEach((m, i) => {
      const cargo = r ? r.lados[i] : pistaDe(m).lado === 'cargo';
      const empatado = !!r && r.empatados.includes(i);
      const duda = !r || empatado;
      if (duda) enDuda++;
      const liqDistinta = m.liq !== m.oper;
      const referencia = [
        contraparte(m),
        m.cod ? `COD ${m.cod}` : '',
        liqDistinta ? `liquida ${m.liq}` : '',
        ...m.ref,
      ].filter(Boolean).join(' · ').slice(0, 400);
      movimientos.push({
        fecha: aIso(m.oper),
        concepto: concepto(m).slice(0, 140) || 'Movimiento',
        referencia,
        retiro: cargo ? m.variantes[m.v].valor / 100 : 0,
        deposito: cargo ? 0 : m.variantes[m.v].valor / 100,
        saldo: m.saldos.length ? m.saldos[0] / 100 : null,
        saldoCalculado: 0,
        advertencia: !r
          ? 'El PDF no dice si este importe es cargo o abono, y el saldo del grupo no alcanza para deducirlo. Revísalo.'
          : empatado
            ? 'Hay otro movimiento del mismo importe en el grupo y uno es cargo y el otro abono: el saldo no dice cuál es cuál.'
            : '',
        inferido: m.deducido || (!!r && r.volteados > 0),
        duda,
        orden: orden++,
        lineaOrigen: m.linea,
      });
    });
    void declarado;
  }

  const saldoInicial = saldoIniC === null ? null : saldoIniC / 100;
  const saldoFinal = saldoFinC === null ? null : saldoFinC / 100;
  let corriendo = saldoInicial ?? 0;
  for (const mv of movimientos) { corriendo = pesos(corriendo - mv.retiro + mv.deposito); mv.saldoCalculado = corriendo; }
  const totalRetiros = pesos(movimientos.reduce((a, m) => a + m.retiro, 0));
  const totalDepositos = pesos(movimientos.reduce((a, m) => a + m.deposito, 0));
  const finalCalculado = pesos((saldoInicial ?? 0) - totalRetiros + totalDepositos);
  const cuadra = saldoFinal !== null && Math.abs(saldoFinal - finalCalculado) <= 0.02;

  if (saldoInicial === null) {
    avisos.push('BBVA: no se encontró el saldo inicial del periodo. Sin él no hay contra qué cuadrar.');
  }
  if (!movimientos.length) {
    avisos.push('BBVA: no se reconoció ningún movimiento en el detalle.');
  }
  if (colaSinSaldo && saldoFinC === null) {
    avisos.push(
      `Los últimos ${colaSinSaldo} movimientos no traen saldo impreso y el documento no declara saldo final: ` +
      'de ésos no se puede deducir el lado.'
    );
  }
  if (enDuda) {
    avisos.push(
      `${enDuda} movimiento(s) quedaron EN DUDA: el PDF no imprime de qué columna salió el importe ` +
      '(cargo o abono) y el saldo del grupo no alcanzó para deducirlo. Cada uno trae su advertencia ' +
      'en la lista; coteja esos contra el estado de cuenta antes de conciliar.'
    );
  }
  if (saldoFinal !== null && !cuadra) {
    avisos.push(
      `NO CUADRA: BBVA declara saldo final ${saldoFinal.toFixed(2)} y los movimientos dan ` +
      `${finalCalculado.toFixed(2)} (dif ${pesos(saldoFinal - finalCalculado).toFixed(2)}).`
    );
  }
  /* El renglón de totales trae el CONTEO pegado al importe ("112307,337.60") y
   * el corte es ambiguo: no se parsea, se VERIFICA contra lo calculado. */
  const verificar = (etiqueta: RegExp, calculado: number, nombre: string) => {
    const m = etiqueta.exec(texto);
    if (!m) return;
    const tramo = m[1];
    for (let s = 0; s < tramo.length; s++) {
      const c = tramo.slice(s);
      if (RX_BBVA_SOLO.test(c) && Math.abs(aNumero(c) - calculado) <= 0.02) return;
    }
    avisos.push(
      `Los ${nombre} suman ${calculado.toFixed(2)} y el resumen del estado declara otra cifra ` +
      `(dice "${tramo}", con el conteo pegado). Revisa los movimientos marcados.`
    );
  };
  verificar(/Retiros?\s*\/\s*Cargos\s*\(-\)\s*([\d,]+\.\d{2})/i, totalRetiros, 'cargos');
  verificar(/Dep[oó]sitos?\s*\/\s*Abonos\s*\(\+\)\s*([\d,]+\.\d{2})/i, totalDepositos, 'abonos');

  return {
    banco: 'BBVA', saldoInicial, saldoFinal, movimientos, totalRetiros, totalDepositos,
    conAdvertencia: movimientos.filter((m) => m.advertencia).length,
    inferidos: movimientos.filter((m) => m.inferido).length,
    cuadra, avisos, periodo,
  };
}

/* ═══════════════════════════════════════════════════════════════════════════
   TARJETA DE CRÉDITO  (Banorte, Plata; Stori cuando trae texto)
   ───────────────────────────────────────────────────────────────────────────
   Un estado de tarjeta NO es una chequera: es un PASIVO. Su cuadre es
   «adeudo del periodo anterior + cargos − pagos = adeudo actual», no un arrastre
   de saldo bancario. Por eso tiene su propio tipo, con CARGO (compra/interés/
   comisión, sube el adeudo) y ABONO (pago/devolución, baja el adeudo) —en lugar
   de retiro/depósito, que en un pasivo confundirían el lado contable—.

   Los dos emisores comparten la misma forma de renglón:
     fecha_operación · fecha_cargo · [últimos 4] · descripción · ±importe
   con «Total cargos» y «Total abonos» impresos para verificar que no se perdió
   ningún renglón. El signo manda: «+» es CARGO, «−»/«-» es ABONO.
   ═══════════════════════════════════════════════════════════════════════════ */
export interface MovimientoTarjeta {
  fecha: string;            // ISO — fecha de CARGO (cuándo pega en la cuenta)
  fechaOperacion: string;   // ISO — cuándo se hizo la compra
  concepto: string;
  importe: number;          // siempre positivo; el lado lo da `tipo`
  tipo: 'CARGO' | 'ABONO';  // CARGO = compra/interés/comisión · ABONO = pago/devolución
  lineaOrigen: string;
}
export interface ResultadoTarjeta {
  emisor: string;                 // 'Banorte' | 'Plata' | 'Stori'
  tarjeta: string | null;         // últimos 4, si se leyeron
  adeudoAnterior: number | null;
  totalCargos: number;            // lo que declara el estado
  totalAbonos: number;            // lo que declara el estado (positivo)
  adeudoActual: number | null;    // adeudoAnterior + totalCargos − totalAbonos
  movimientos: MovimientoTarjeta[];
  sumaCargos: number;             // Σ de los renglones extraídos
  sumaAbonos: number;
  cuadra: boolean;                // Σ extraído == totales declarados
  avisos: string[];
}

/** El emisor de la tarjeta, por marcas propias del estado (no por la contraparte
 *  de un renglón). `null` si no se reconoce —entonces mejor no inventar el layout—.
 *
 *  OJO: esto contesta «¿DE QUIÉN es?», NO «¿ES una tarjeta?». Las marcas de
 *  Banorte son el membrete del banco —su razón social y su RFC— y salen igual
 *  en una chequera. Para lo otro está `esEstadoDeTarjeta`, y se pregunta ANTES.
 */
export function detectarEmisorTarjeta(texto: string): 'Banorte' | 'Plata' | 'Stori' | null {
  const t = texto.toUpperCase();
  if (/BANCO\s*PLATA|BANCOPLATA\.MX|PLATA\s*CARD|PLATA\+/.test(t)) return 'Plata';
  if (/BNO951005|MERCANTIL\s*DEL\s*NORTE|UNE@BANORTE\.COM|PUNTOS\s*BANORTE/.test(t)) return 'Banorte';
  if (/\bSTORI\b|STORICARD|TARJETA\s*STORI/.test(t)) return 'Stori';
  return null;
}

/* Lo que SÓLO dice un estado de TARJETA: un crédito revolvente tiene pago
 * mínimo, adeudo, límite y fecha límite de pago. Una chequera no tiene nada de
 * eso, porque no se le debe nada a nadie. */
const MARCAS_DE_TARJETA: RegExp[] = [
  /PAGO\s*M[ÍI]NIMO/,
  /ADEUDO\s+(ANTERIOR|DEL\s+PERIODO|ACTUAL|TOTAL)/,
  /NO\s+GENERAR\s+INTERESES/,
  /SALDO\s+DEUDOR/,
  /PUNTOS\s+BANORTE/,
  /L[ÍI]MITE\s+DE\s+CR[ÉE]DITO/,
  /CR[ÉE]DITO\s+DISPONIBLE/,
  /FECHA\s+L[ÍI]MITE\s+DE\s+PAGO/,
];

/* Lo que SÓLO dice una cuenta de DEPÓSITO. El **GAT** (Ganancia Anual Total) es
 * el mejor de todos y no es casualidad: la regulación obliga a publicarlo en los
 * productos donde el dinero es del cliente y GANA rendimiento. Una tarjeta de
 * crédito publica **CAT** (Costo Anual Total), que es lo contrario. */
const MARCAS_DE_DEPOSITO: RegExp[] = [
  /\bGAT\b/,
  /GANANCIA\s+ANUAL\s+TOTAL/,
  /CUENTA\s+DE\s+CHEQUES/,
];

/**
 * ¿Es un estado de TARJETA DE CRÉDITO?
 *
 * POR QUÉ NO BASTA RECONOCER AL BANCO
 * Antes esto se contestaba con `detectarEmisorTarjeta`, y eso marcaba como
 * tarjeta **cualquier** documento de Banorte: «BANCO MERCANTIL DEL NORTE» y
 * «une@banorte.com» son el membrete, están en todas sus hojas. Una chequera
 * Enlace Negocios entraba al parser de tarjetas, salía con cero movimientos y
 * —lo peor— con el aviso de «¿estará escaneado?», mandando al usuario a buscar
 * un problema de OCR en un PDF que traía su texto completo y perfecto.
 *
 * POR QUÉ LAS MARCAS DE TARJETA SÓLO SE BUSCAN EN EL ENCABEZADO
 * Porque en el CUERPO de una chequera aparecen como descripción de un
 * movimiento. Este mismo estado trae un SPEI que dice «Pago tarjeta de credito
 * plata»: buscar en todo el documento lo volvería a clasificar mal. El recuadro
 * de resumen de una tarjeta siempre va arriba.
 *
 * SI HAY SEÑALES DE LAS DOS, GANA DEPÓSITO. Leer una chequera como tarjeta deja
 * todo con el signo invertido y sin un solo renglón; al revés, el camino normal
 * degrada mejor. Y la chequera es, de lejos, lo que más se sube.
 */
export function esEstadoDeTarjeta(texto: string): boolean {
  const T = texto.toUpperCase();
  const cab = T.slice(0, 4000);
  if (!MARCAS_DE_TARJETA.some((re) => re.test(cab))) return false;
  return !MARCAS_DE_DEPOSITO.some((re) => re.test(T));
}

const importeCon = (s: string) => aNumero(s.replace(/[−–]/g, '-'));  // normaliza el signo Unicode

/** Lee «Etiqueta … ±$1,234.56» y devuelve el número con su signo. */
function montoTrasEtiqueta(texto: string, re: RegExp): number | null {
  const m = re.exec(texto);
  return m ? importeCon(m[1]) : null;
}

export function parsearTarjetaCredito(
  texto: string,
  opciones: { anio?: number } = {},
): ResultadoTarjeta | null {
  const emisor = detectarEmisorTarjeta(texto);
  if (!emisor) return null;

  const avisos: string[] = [];
  const lineas = texto.split(/\r?\n/);
  const movimientos: MovimientoTarjeta[] = [];

  /* Dos fechas pegadas (operación + cargo), la 2ª es la de cargo. Año de 4
   * dígitos (Banorte MAYÚS, Plata minús). Plata mete los últimos 4 y el monto de
   * origen antes del importe en MXN; se toma SIEMPRE el último ±$ como importe. */
  /* Un renglón empieza con la fecha de operación y la de cargo PEGADAS (la 2ª es
   * la de cargo), año de 4 dígitos. El importe firmado va al final… o, en Banorte,
   * en el renglón SIGUIENTE cuando pdf-parse parte el movimiento largo. */
  const RX_INICIO     = /^(\d{1,2}-[A-Za-zÁÉÍÓÚ]{3}-\d{4})\s*(\d{1,2}-[A-Za-zÁÉÍÓÚ]{3}-\d{4})\s*(.*)$/;
  const RX_MONTO_FIN  = /([+\-−–]\s?\$[\d,]+\.\d{2})\s*$/;
  const RX_SOLO_MONTO = /^([+\-−–]\s?\$[\d,]+\.\d{2})$/;
  /* No confundir con la sección «compras a meses» (una sola fecha, importes SIN
   * signo): RX_INICIO exige DOS fechas, así que esas líneas ni se miran. */
  const limpiar = (s: string) => (s.replace(/\s{2,}/g, ' ').trim().slice(0, 180) || 'Movimiento');

  if (emisor === 'Stori') {
    /* Stori: una sola fecha DD/MM/AAAA, descripción (con su cuota si va a meses) y
     * el importe firmado al final. «+» = cargo (compra/interés/IVA) · «−» = pago. */
    const RX_STORI = /^(\d{2})\/(\d{2})\/(\d{4})\s*(.*?)([+\-−–]\s?\$?[\d,]+\.\d{2})\s*$/;
    for (const raw of lineas) {
      const m = RX_STORI.exec(raw.trim());
      if (!m) continue;
      const importe = Math.abs(importeCon(m[5]));
      if (!importe) continue;
      const iso = `${m[3]}-${m[2]}-${m[1]}`;
      movimientos.push({
        fecha: iso, fechaOperacion: iso, concepto: limpiar(m[4]), importe,
        tipo: /[-−–]/.test(m[5]) ? 'ABONO' : 'CARGO', lineaOrigen: raw.trim(),
      });
    }
  } else {
    for (let i = 0; i < lineas.length; i++) {
      const inicio = lineas[i].trim();
      const mi = RX_INICIO.exec(inicio);
      if (!mi) continue;
      const fOper = mi[1], fCargo = mi[2];
      let resto = mi[3];

      let montoTxt: string | null = null;
      const mf = RX_MONTO_FIN.exec(resto);
      if (mf) { montoTxt = mf[1]; resto = resto.slice(0, mf.index); }
      else {
        /* Importe en el renglón inmediato siguiente (Banorte parte el movimiento). */
        const nx = (lineas[i + 1] || '').trim();
        const sm = RX_SOLO_MONTO.exec(nx);
        if (sm) { montoTxt = sm[1]; i++; }
      }
      if (!montoTxt) continue;

      /* Plata antepone los últimos 4 y mete «±montoOrigen MONEDA TC» ENTRE la
       * descripción y el importe en MXN. Dos cosas que antes lo dejaban sucio:
       *
       *   1. EL ESPACIO TRAS EL SIGNO. PDFium —el motor que de verdad lee el
       *      PDF en producción— entrega «Transferencia + 30.00 MXN 1.00», con
       *      espacio. El patrón exigía «+30.00» pegado, no casaba nunca, y el
       *      concepto llegaba a la conciliación como «Transferencia + 30.00
       *      MXN 1.00». Buscar un RFC o emparejar un CFDI sobre eso es peor,
       *      y es lo que se ve en pantalla.
       *   2. SÓLO CONTEMPLABA MXN. Una compra en dólares no se limpiaba.
       *
       * La moneda de origen NO se tira cuando dice algo: si la compra no fue
       * en pesos —o el tipo de cambio no es 1—, se deja legible al final del
       * concepto, porque una compra en dólares hay que poder reconocerla. En
       * MXN a 1.00 no aporta nada y estorba. */
      if (emisor === 'Plata') {
        resto = resto.replace(/^\d{4}/, '').trim();
        const mo = /[+\-−–]\s*([\d,]+\.\d{2})\s*([A-Za-z]{3})\s*([\d.]+)\s*$/.exec(resto);
        if (mo) {
          const moneda = mo[2].toUpperCase();
          const tc = Number(mo[3]);
          resto = resto.slice(0, mo.index).trim();
          if (moneda !== 'MXN' || !(Math.abs(tc - 1) < 1e-9)) {
            resto = `${resto} (${mo[1]} ${moneda} @ ${mo[3]})`.trim();
          }
        }
        resto = resto.trim();
      }

      const importe = Math.abs(importeCon(montoTxt));
      if (!importe) continue;
      const esAbono = /[-−–]/.test(montoTxt);   // «−»/«-» = pago/abono · «+» = cargo/compra
      movimientos.push({
        fecha: aFechaIso(fCargo.toUpperCase(), opciones.anio) || aFechaIso(fOper.toUpperCase(), opciones.anio),
        fechaOperacion: aFechaIso(fOper.toUpperCase(), opciones.anio),
        concepto: limpiar(resto),
        importe,
        tipo: esAbono ? 'ABONO' : 'CARGO',
        lineaOrigen: inicio,
      });
    }
  }

  const adeudoAnterior = montoTrasEtiqueta(texto, /Adeudo\s+del\s+periodo\s+anterior\s*\$?\s*([\d,]+\.\d{2})/i)
    ?? montoTrasEtiqueta(texto, /Saldo\s+inicial\s+del\s+periodo\s*=?\s*\$?\s*([\d,]+\.\d{2})/i);
  const totCargosDecl  = montoTrasEtiqueta(texto, /Total\s+cargos\s*([+\-−–]?\s?\$?[\d,]+\.\d{2})/i);
  const totAbonosDecl  = montoTrasEtiqueta(texto, /Total\s+abonos\s*([+\-−–]?\s?\$?[\d,]+\.\d{2})/i);
  /* Saldo al corte que declara el estado (Stori: «Saldo Nuevo al Corte …=$…»), para
   * validar el arrastre cuando no hay «Total cargos/abonos» impresos. */
  const adeudoActualDecl = montoTrasEtiqueta(texto, /Saldo\s+Nuevo\s+al\s+Corte[\s\S]{0,120}?=\s?\$?\s*([\d,]+\.\d{2})/i);

  const sumaCargos = pesos(movimientos.filter((x) => x.tipo === 'CARGO').reduce((s, x) => s + x.importe, 0));
  const sumaAbonos = pesos(movimientos.filter((x) => x.tipo === 'ABONO').reduce((s, x) => s + x.importe, 0));
  const totalCargos = totCargosDecl !== null ? Math.abs(totCargosDecl) : sumaCargos;
  const totalAbonos = totAbonosDecl !== null ? Math.abs(totAbonosDecl) : sumaAbonos;
  const adeudoActual = adeudoAnterior !== null ? pesos(adeudoAnterior + totalCargos - totalAbonos) : (adeudoActualDecl ?? null);

  const cuadraCargos = Math.abs(sumaCargos - totalCargos) <= 0.02;
  const cuadraAbonos = Math.abs(sumaAbonos - totalAbonos) <= 0.02;
  /* Si el estado declara el saldo al corte, el arrastre tiene que llegar a él. */
  const cuadraSaldo = adeudoActualDecl == null || adeudoActual == null || Math.abs(adeudoActual - adeudoActualDecl) <= 0.02;
  if (!movimientos.length) avisos.push(`${emisor}: no se reconoció ningún movimiento en el desglose de la tarjeta.`);
  if (!cuadraCargos) avisos.push(`Los cargos extraídos suman ${sumaCargos.toFixed(2)} y el estado declara ${totalCargos.toFixed(2)}: falta o sobra algún renglón.`);
  if (!cuadraAbonos) avisos.push(`Los pagos/abonos extraídos suman ${sumaAbonos.toFixed(2)} y el estado declara ${totalAbonos.toFixed(2)}.`);
  if (!cuadraSaldo) avisos.push(`El adeudo calculado (${adeudoActual?.toFixed(2)}) no coincide con el saldo al corte declarado (${adeudoActualDecl?.toFixed(2)}).`);
  if (adeudoAnterior === null) avisos.push(`${emisor}: no se encontró el saldo/adeudo del periodo anterior; no hay contra qué arrastrar el adeudo.`);

  return {
    emisor,
    tarjeta: null,
    adeudoAnterior,
    totalCargos,
    totalAbonos,
    adeudoActual,
    movimientos,
    sumaCargos,
    sumaAbonos,
    cuadra: !!movimientos.length && cuadraCargos && cuadraAbonos && cuadraSaldo,
    avisos,
  };
}

/** Convierte el resultado de tarjeta al formato común, con la convención del
 *  pasivo: deposito = CARGO (compra, sube el adeudo) y retiro = ABONO (pago). El
 *  arrastre (saldo += deposito − retiro) reproduce «adeudo anterior + cargos −
 *  pagos», así que el motor de cuadre y el enlace mes a mes funcionan igual. */
function tarjetaAResultado(rt: ResultadoTarjeta, avisos: string[]): ResultadoExtraccion {
  const saldoInicial = rt.adeudoAnterior;
  let corriente = saldoInicial ?? 0;
  const movimientos: MovimientoExtraido[] = rt.movimientos.map((m, i) => {
    const deposito = m.tipo === 'CARGO' ? m.importe : 0;   // compra: sube el adeudo
    const retiro   = m.tipo === 'ABONO' ? m.importe : 0;   // pago: baja el adeudo
    corriente = pesos(corriente + deposito - retiro);
    return {
      fecha: m.fecha,
      concepto: m.concepto,
      referencia: '',
      retiro,
      deposito,
      saldo: null,                       // la tarjeta no imprime saldo por renglón
      saldoCalculado: corriente,
      advertencia: '',
      inferido: false,
      duda: false,
      orden: i + 1,
      lineaOrigen: m.lineaOrigen,
    };
  });
  return {
    banco: rt.emisor,
    saldoInicial,
    saldoFinal: rt.adeudoActual,
    movimientos,
    totalRetiros: rt.totalAbonos,      // pagos
    totalDepositos: rt.totalCargos,    // cargos
    conAdvertencia: 0,
    inferidos: 0,
    cuadra: rt.cuadra,
    avisos: [...avisos, ...rt.avisos],
    esTarjeta: true,
  };
}

/* ═══════════════════════════════════════════════════════════════════════════
   HSBC — el PDF trae una fuente que pdf-parse decodifica mal (mojibake). El
   cifrado es FIJO: mayúsculas por bloques del alfabeto (A–J +0x80, K–R +0x87,
   S–Z +0x8F), dígitos en 0xF0–0xF9, y una tabla de puntuación. Se de-cifra y
   luego se parsea el «DETALLE DE MOVIMIENTOS»: cada renglón trae «$ importe $
   saldo», y el lado (depósito/retiro) sale de si el saldo sube o baja.
   ═══════════════════════════════════════════════════════════════════════════ */
const HSBC_PUNT: Record<string, string> = { '@': ' ', '`': '-', 'z': ':', 'k': ',', 'K': '.', '[': '$', 'a': '/' };
export function deGarbleHSBC(s: string): string {
  let o = '';
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c >= 0xC1 && c <= 0xCA) o += String.fromCharCode(65 + (c - 0xC1));       // A–J
    else if (c >= 0xD2 && c <= 0xD9) o += String.fromCharCode(75 + (c - 0xD2));  // K–R
    else if (c >= 0xE2 && c <= 0xE9) o += String.fromCharCode(83 + (c - 0xE2));  // S–Z
    else if (c >= 0xF0 && c <= 0xF9) o += String.fromCharCode(48 + (c - 0xF0));  // 0–9
    else o += HSBC_PUNT[ch] ?? ch;
  }
  return o;
}

/** ¿El texto es un estado HSBC con la fuente mal codificada? Se reconoce por la
 *  firma de «HSBC» cifrada (ÈâÂÃ) o el RFC HMI950125 cifrado. */
function pareceHSBCcifrado(texto: string): boolean {
  return /ÈâÂÃ/.test(texto) || /ÈÔÉ.?ùõðñòõ/.test(texto);
}

function extraerHSBC(
  textoGarbled: string, opciones: { anio?: number; mes?: number }, avisos: string[]
): ResultadoExtraccion {
  const texto = deGarbleHSBC(textoGarbled);
  const lineas = texto.split(/\r?\n/).map((l) => l.trim());

  /* EL PERIODO.
   *
   * HSBC lo imprime como «DEL 01/11/2026 AL 30/11/2026», y a veces no en la
   * primera hoja. Antes se exigía que las dos fechas fueran seguidas (`\s+`),
   * así que la palabra «AL» en medio bastaba para no reconocerlo. Se acepta
   * cualquier separador corto entre las dos (AL, A, un guion).
   *
   * Si aun así no aparece, manda el mes/año que eligió el usuario en la
   * pantalla, que SIEMPRE vienen. El `|| ` de cada uno es la última red: sin
   * ellos se armarían fechas como «-00-01», que la base rechaza. */
  const per = /(\d{2})\/(\d{2})\/(\d{4})[\s,.-]*(?:AL?|A)?[\s,.-]*(\d{2})\/(\d{2})\/(\d{4})/i.exec(texto);
  const hoy = new Date();
  const mes = per ? per[2] : String(opciones.mes || (hoy.getMonth() + 1)).padStart(2, '0');
  const anio = per ? per[3] : String(opciones.anio || hoy.getFullYear());

  /* Saldo inicial y final: los importes del bloque «RESUMEN DE CUENTAS»
   * (el 1º es el inicial; el último, el final). */
  let saldoInicial: number | null = null, saldoFinalDecl: number | null = null;
  const idxRes = lineas.findIndex((l) => /RESUMEN DE CUENTAS/i.test(l));
  if (idxRes >= 0) {
    const amts: number[] = [];
    for (let i = idxRes + 1; i < Math.min(idxRes + 30, lineas.length); i++) {
      const m = /\$ ?([\d,]+\.\d{2})/.exec(lineas[i]);
      if (m) amts.push(aNumero(m[1]));
      if (amts.length && /DETALLE|N[UÚ]MERO DE CUENTA/i.test(lineas[i])) break;
    }
    if (amts.length) { saldoInicial = amts[0]; saldoFinalDecl = amts[amts.length - 1]; }
  }

  /* El renglón termina en «$ importe $ saldo». La descripción va ANTES en la
   * misma línea (día + concepto + ref) o, si la línea sólo trae los importes, en
   * el renglón anterior. */
  const RX_MOV = /^(.*?)\$ ?([\d,]+\.\d{2})\s+\$ ?([\d,]+\.\d{2})\s*$/;
  const RX_DESC = /^(\d{2})\d{0,2}.*[A-Za-z]/;   // día (2 díg) + tipo opcional + descripción
  /* La fuente de HSBC tiene COLISIONES (acentos y minúsculas comparten byte con
   * dígitos y signos), así que los IMPORTES decodifican bien pero el texto deja
   * símbolos sueltos del cifrado (control 0x80–0x9F y 0xA0–0xBF, p. ej. «¢£¤»). En el
   * concepto —que no se usa para cuadrar— se quitan para que la descripción quede
   * legible; no se inventan letras (lo que no se puede decodificar, se omite). */
  const saneaConcepto = (s: string) => s
    .replace(/[\u0080-\u009F -¿]/g, '')
    .replace(/\s{2,}/g, ' ').trim();
  const descDe = (linea: string) =>
    saneaConcepto(linea.replace(/^\d+/, '').replace(/\d{6,}\s*$/, '')) || 'Movimiento';
  const movimientos: MovimientoExtraido[] = [];
  let prev = saldoInicial ?? 0, orden = 0, enDetalle = false;
  /* EL DÍA SE ARRASTRA.
   *
   * HSBC imprime el día UNA vez y los renglones que siguen lo heredan: así se
   * lee un estado de cuenta en papel. Antes, el renglón sin día se guardaba con
   * `fecha: ''`, y como la columna es `date NOT NULL`, la carga entera moría con
   * «invalid input syntax for type date: ""» — sin decir qué renglón ni por qué.
   *
   * Arrastrar el último día visto es lo que hace cualquiera que lo lea a mano, y
   * es correcto: el detalle va en orden cronológico. */
  let ultimoDia = '';

  for (let i = 0; i < lineas.length; i++) {
    if (/DETALLE\s+MOVIMIENTOS/i.test(lineas[i])) { enDetalle = true; continue; }
    /* Fin del detalle: el desglose de comisiones y la info general no son movtos. */
    if (/DESGLOSE\s+DE|COMISIONES\s+COBRADAS|INFORMACI[OÓ]N\s+(GENERAL|FINANCIERA)/i.test(lineas[i])) enDetalle = false;
    if (!enDetalle) continue;
    const m = RX_MOV.exec(lineas[i]);
    if (!m) continue;
    const prefijo = m[1].trim();
    const imp = aNumero(m[2]), saldo = aNumero(m[3]);

    let desc = 'Movimiento', dia = '';
    if (RX_DESC.test(prefijo)) { dia = prefijo.slice(0, 2); desc = descDe(prefijo); }
    else {
      for (let j = i - 1; j >= Math.max(0, i - 3); j--) {
        if (RX_DESC.test(lineas[j])) { dia = lineas[j].slice(0, 2); desc = descDe(lineas[j]); break; }
      }
    }

    /* El lado sale del encadenamiento del saldo: sube = depósito, baja = retiro.
     * El importe explícito confirma; si no encaja, manda la diferencia de saldos. */
    let deposito = 0, retiro = 0;
    if (Math.abs(saldo - (prev + imp)) <= 0.02) deposito = imp;
    else if (Math.abs(saldo - (prev - imp)) <= 0.02) retiro = imp;
    else { const d = pesos(saldo - prev); if (d >= 0) deposito = pesos(d); else retiro = pesos(-d); }

    /* Sin día propio, hereda el del renglón anterior; si es el PRIMERO y
     * tampoco lo trae, se usa el inicio del periodo y se AVISA, para que
     * quien revise sepa que esa fecha la puso el sistema. */
    let aviso = '';
    if (dia) ultimoDia = dia;
    else if (ultimoDia) dia = ultimoDia;
    else { dia = '01'; aviso = 'El renglón no traía día; se tomó el inicio del periodo.'; }

    movimientos.push({
      fecha: `${anio}-${mes}-${dia}`,
      concepto: desc.slice(0, 140), referencia: '', retiro, deposito,
      saldo, saldoCalculado: 0, advertencia: aviso, inferido: false, duda: false,
      orden: orden++, lineaOrigen: lineas[i],
    });
    prev = saldo;
  }

  let corr = saldoInicial ?? 0;
  for (const mv of movimientos) { corr = pesos(corr - mv.retiro + mv.deposito); mv.saldoCalculado = corr; }
  const totalRetiros = pesos(movimientos.reduce((a, m) => a + m.retiro, 0));
  const totalDepositos = pesos(movimientos.reduce((a, m) => a + m.deposito, 0));
  const finalCalc = pesos((saldoInicial ?? 0) - totalRetiros + totalDepositos);
  const saldoFinal = movimientos.length ? movimientos[movimientos.length - 1].saldo : saldoFinalDecl;
  const cuadra = saldoFinalDecl !== null && Math.abs((saldoFinalDecl ?? 0) - finalCalc) <= 0.02;

  if (saldoInicial === null) avisos.push('HSBC: no se encontró el saldo inicial en el resumen.');
  if (movimientos.length === 0) avisos.push('HSBC: no se reconocieron movimientos en el detalle.');
  if (saldoFinalDecl !== null && !cuadra) {
    avisos.push(`NO CUADRA: HSBC declara saldo final ${saldoFinalDecl.toFixed(2)} y los movimientos dan ${finalCalc.toFixed(2)} (dif ${pesos((saldoFinalDecl ?? 0) - finalCalc).toFixed(2)}).`);
  }
  avisos.push('HSBC: el PDF traía el texto codificado y se decodificó automáticamente; verifica que los saldos cuadren.');

  return {
    banco: 'HSBC', saldoInicial, saldoFinal: saldoFinal ?? null, movimientos,
    totalRetiros, totalDepositos, conAdvertencia: 0, inferidos: 0, cuadra, avisos,
  };
}

/* ══════════════════ STRIPE (cobrador de pagos) ══════════════════ */

/**
 * Stripe NO es un banco: es un COBRADOR de pagos. Recibe el ingreso del cliente,
 * se queda su comisión —con IVA incluido— y lo que resta se acumula en un saldo
 * que después se manda («payout») a un banco de verdad.
 *
 * ── QUÉ HAY QUE CONTROLAR (regla del usuario) ──
 * El SALDO INICIAL y el FINAL, y la COMISIÓN del periodo con su IVA desglosado.
 * Los cobros uno por uno se cuadran por el lado de la cobranza (CFDI) en la
 * conciliación bancaria, como cualquier depósito; no es aquí donde se amarran.
 *
 * ── LOS RENGLONES Y DE QUÉ LADO VAN ──
 *   · Cobro            — IMPORTE (bruto) · COMISIÓN · NETO. Al saldo entra el
 *                        NETO: la comisión nunca llegó a la cuenta. Así cuadra
 *                        el arrastre y la comisión queda como gasto aparte.
 *   · Comisión Stripe  — cargo de facturación; sale del saldo (retiro).
 *   · Pago a banco     — el payout; sale del saldo hacia otro banco (retiro).
 * En el documento los payouts vienen con signo NEGATIVO (-$12,345.67) y los
 * cobros en positivo. Cuando el signo está, manda el signo; cuando no, el TIPO.
 *
 * ── EL IVA DE LA COMISIÓN ──
 * Stripe la cobra con IVA INCLUIDO, así que la base es `comisión / 1.16` y el
 * IVA es la diferencia. Se desglosa para poder acreditarlo. Ojo: el respaldo
 * formal del acreditamiento es el CFDI que Stripe emite por sus comisiones —la
 * división es el papel de trabajo, no el comprobante—.
 */
const TIPOS_STRIPE = ['COMISIÓN STRIPE', 'COMISION STRIPE', 'PAGO A BANCO', 'COBRO', 'REEMBOLSO', 'CONTRACARGO', 'AJUSTE'];

/**
 * Quita los caracteres del ÁREA DE USO PRIVADO (U+E000–U+F8FF).
 *
 * Hay PDF que escriben parte del texto con una fuente cuyo subconjunto de
 * glifos NO trae mapa a Unicode: cada carácter llega como un código del área
 * privada. En el estado de Stripe pasa justo con la tabla: la fecha
 * «2026-10-01» llega como `2026·10·01` con los guiones en U+E088, y las CIFRAS
 * de los importes llegan completas en esa área —de ahí que sólo se vean los
 * «$»—. Quitándolos, la fecha queda «20261001» y el concepto legible; los
 * importes NO se recuperan, y eso se avisa en vez de inventarlos.
 *
 * NO se intenta adivinar qué dígito es cada glifo: el orden del subconjunto
 * depende de cómo se generó el PDF, y una cifra adivinada en contabilidad es
 * peor que una cifra ausente.
 */
export function limpiarPua(texto: string): { texto: string; quitados: number } {
  const rx = /[-]/g;
  const quitados = (texto.match(rx) || []).length;
  return { texto: quitados ? texto.replace(rx, '') : texto, quitados };
}

/* Confusiones clásicas del OCR entre letra y dígito. Sólo se usan DENTRO del mes
 * de una fecha, donde el resultado se valida contra la lista de meses: fuera de
 * ahí, cambiar un 0 por una O en un estado de cuenta sería inaceptable. */
const OCR_DIGITO_A_LETRA: Record<string, string> = {
  '0': 'O', '1': 'I', '5': 'S', '8': 'B', '6': 'G', '2': 'Z', '4': 'A',
};

/**
 * EL MES QUE EL OCR LEYÓ CON DÍGITOS: «03-N0V-26» por «03-NOV-26».
 *
 * Caso real, Banorte Enlace Negocios: tesseract lee la O de NOV como un cero en
 * unos renglones y no en otros, según el grano de la imagen. El daño no es
 * cosmético: `fechaDeLinea` busca el mes con `[A-Za-z]{3,10}`, así que «N0V» no
 * es una fecha, el renglón **deja de ser el principio de un movimiento** y se
 * pega como descripción del anterior. En el estado que lo destapó se perdieron
 * dos movimientos —un depósito de 30,000.00 y un cargo de 931.25— y el saldo
 * final quedó 931.25 arriba. Sólo el cuadre lo delató, y quien lo subió vio un
 * «NO CUADRA» sin ninguna pista de por qué.
 *
 * La reparación es deliberadamente estrecha: únicamente el bloque del mes de
 * algo que YA tiene forma de fecha (día-mes-año), y sólo si al deshacer la
 * confusión resulta un mes REAL. «03-N0V-26» se arregla; «03-X9Z-26» se queda
 * como está. No inventa fechas donde no las había.
 */
export function repararFechasOcr(texto: string): { texto: string; reparadas: number } {
  let reparadas = 0;
  const fuera = String(texto).replace(
    /\b(\d{1,2})([-/])([A-Za-z0-9]{3})([-/])(\d{2,4})\b/g,
    (todo, dia, sep1, mes, sep2, anio) => {
      const arriba = String(mes).toUpperCase();
      if (MESES_ES[arriba]) return todo;                       // ya era un mes válido
      const sano = arriba.replace(/[0-9]/g, (d) => OCR_DIGITO_A_LETRA[d] ?? d);
      if (sano === arriba || !MESES_ES[sano]) return todo;     // no se pudo rescatar
      reparadas++;
      return `${dia}${sep1}${sano}${sep2}${anio}`;
    },
  );
  return { texto: fuera, reparadas };
}

/** Renglones de TOTALES/resumen: nunca son movimientos, aunque traigan cifras. */
const RX_RESUMEN_STRIPE =
  /RESUMEN|SALDO\s*(INICIAL|FINAL)|ACTIVIDAD\s*NETA|PAGOS?\s*A\s*BANCO\s*$|COBROS\s*\(|COMISIONES\s*STRIPE|^TOTAL/i;

/** El IVA va con la comisión incluida: base = total / (1 + tasa). */
const IVA_COMISION = 0.16;

function desglosarIva(total: number, tasa = IVA_COMISION) {
  const base = pesos(total / (1 + tasa));
  return { total: pesos(total), base, iva: pesos(total - base), tasa };
}

function extraerStripe(
  texto: string, _opciones: { anio?: number; mes?: number }, avisos: string[]
): ResultadoExtraccion {
  /* Primero se limpian los glifos de uso privado: sin esto la fecha de cada
   * renglón («2026·10·01», con los guiones sin mapa Unicode) no se reconoce y
   * el detalle entero se pierde en silencio. */
  const pua = limpiarPua(texto);
  texto = pua.texto;

  const montoTras = (rx: RegExp): number | null => {
    const m = rx.exec(texto);
    return m ? aNumero(m[1]) : null;
  };
  /* El resumen es la parte FIABLE del documento: son rótulo + importe, en la
   * fuente normal. (Las cifras de la tabla a veces vienen en una fuente que el
   * lector de PDF no sabe mapear; eso se detecta abajo.) */
  const saldoInicial  = montoTras(RX_SALDO_INICIAL);
  const saldoFinal    = montoTras(RX_SALDO_FINAL);
  const cobrosBruto   = montoTras(/COBROS\s*\(?\s*BRUTO\s*\)?[^\d]{0,12}(-?[\d,]+\.\d{2})/i);
  const actividadNeta = montoTras(/ACTIVIDAD\s*NETA[^\d]{0,12}(-?[\d,]+\.\d{2})/i);
  const pagosABanco   = montoTras(/PAGOS\s*A\s*BANCO[^\d]{0,12}(-?[\d,]+\.\d{2})/i);

  /* El renglón «Comisiones Stripe del mes: $T $A por cobros · $B cargos de
   * facturación» trae el total Y su partición. Se prefiere a la tarjeta suelta. */
  let comTotal = montoTras(/COMISIONES\s*STRIPE[^\d]{0,12}(-?[\d,]+\.\d{2})/i);
  let comPorCobros: number | null = null;
  let comPorFacturacion: number | null = null;
  const lineaCom = texto.split(/\r?\n/).find((l) => /COMISIONES\s*STRIPE\s*DEL\s*MES/i.test(l));
  if (lineaCom) {
    const ms = (lineaCom.match(RX_MONTO) || []).map(String);
    if (ms.length >= 1) comTotal = aNumero(ms[0]);
    if (ms.length >= 3) { comPorCobros = aNumero(ms[1]); comPorFacturacion = aNumero(ms[2]); }
  }

  /* ── El detalle ──
   *
   * El estado trae DOS columnas de dinero: IMPORTE (con signo) y COMISIÓN. El
   * acomodo es el que fijó el usuario:
   *   · DEPÓSITOS — los importes POSITIVOS se SUMAN por DÍA: un solo depósito
   *     por fecha, que es como entra la cobranza del día a la cuenta.
   *   · RETIROS   — los importes NEGATIVOS van UNO POR UNO con su fecha: cada
   *     payout a otro banco y cada cargo se ve por separado.
   *   · COMISIÓN  — la columna de comisión no es un importe aparte: se RETIENE
   *     del cobro. Sale del saldo como UN renglón por día y se totaliza con su
   *     IVA, que es lo que la vuelve gasto deducible e IVA acreditable.
   *
   * Ese renglón de comisión no es invento: la cifra está en el documento, en su
   * columna. Sin él el arrastre no llegaría al saldo final —es dinero que salió
   * aunque el estado no lo imprima como movimiento— y el depósito del día
   * dejaría de coincidir con lo facturado, que es contra lo que se concilia.
   */
  type FilaStripe = { fecha: string; concepto: string; tipo: string; amount: number; fee: number; linea: string };
  const filas: FilaStripe[] = [];
  let sinCifras = 0;

  for (const cruda of texto.split(/\r?\n/)) {
    const linea = cruda.trim();
    if (!linea) continue;

    /* La fecha va PEGADA al concepto y sin separadores («20261003Plan…») en el
     * PDF; del CSV del portal llega con guiones. Se aceptan las dos. */
    let fecha = '';
    let cola = linea;
    const m = /^(\d{4})(\d{2})(\d{2})(.*)$/.exec(linea);
    if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12 && Number(m[3]) >= 1 && Number(m[3]) <= 31) {
      fecha = `${m[1]}-${m[2]}-${m[3]}`;
      cola = m[4];
    } else {
      /* Sólo se mira la CABEZA del renglón: un movimiento empieza por su fecha.
       * Si se busca en toda la línea, el renglón del RESUMEN —«Resumen: Saldo
       * inicial $62,241.30 30 sep) …»— pesca su «30 sep» y entra como un
       * movimiento de 62,241.30 que descuadra todo. Pasó. */
      const iso = fechaDeLinea(linea.slice(0, 14), _opciones.anio);
      if (!iso) continue;
      fecha = iso;
    }
    /* Los renglones de TOTALES no son movimientos aunque traigan fecha e importe. */
    if (RX_RESUMEN_STRIPE.test(linea)) continue;

    const tipo = TIPOS_STRIPE.find((t) => cola.toUpperCase().includes(t)) || '';
    const importes = (cola.match(RX_MONTO) || []).map(aNumero);

    /* La firma de la fuente ilegible: hay columnas de importe (los «$») pero sin
     * una sola cifra. Inventar un cero aquí sería meter un movimiento falso. */
    if (importes.length === 0) {
      if (/\$/.test(cola)) sinCifras++;
      continue;
    }

    /* IMPORTE y COMISIÓN. El TIPO manda cuando está —el PDF imprime los cargos
     * en positivo aunque salgan—; si no está, manda el SIGNO. La tercera cifra
     * del PDF es el NETO (importe − comisión): no se usa, sería contarla dos
     * veces. Una comisión nunca llega a la mitad del cobro, y eso distingue la
     * columna de comisión de una de neto cuando sólo vienen dos cifras. */
    let amount = importes[0];
    let fee = 0;
    const comisionPosible = (i: number) => importes.length > i && Math.abs(importes[i]) < Math.abs(importes[0]) / 2;
    if (tipo === 'COBRO' || tipo === 'AJUSTE') {
      amount = Math.abs(importes[0]);
      if (importes.length >= 3 || comisionPosible(1)) fee = Math.abs(importes[1]);
    } else if (tipo) {
      // Comisión de facturación, payout, reembolso, contracargo: SALEN del saldo.
      amount = -Math.abs(importes[0]);
    } else if (comisionPosible(1)) {
      fee = Math.abs(importes[1]);
    }

    const concepto = cola.replace(RX_MONTO, '').replace(/\$/g, '').replace(/\s{2,}/g, ' ').trim();
    filas.push({ fecha, concepto: concepto.slice(0, 140), tipo, amount, fee, linea });
  }

  /* ── El acomodo: positivos SUMADOS por día, negativos uno por uno ── */
  const movimientos: MovimientoExtraido[] = [];
  let sumComisionCobros = 0, sumComisionFacturacion = 0, orden = 1;

  for (const dia of Array.from(new Set(filas.map((f) => f.fecha))).sort()) {
    const delDia = filas.filter((f) => f.fecha === dia);
    const entran = delDia.filter((f) => f.amount > 0);
    const salen = delDia.filter((f) => f.amount < 0);

    if (entran.length) {
      movimientos.push({
        fecha: dia,
        concepto: entran.length === 1
          ? (entran[0].concepto || 'Cobro')
          : `Cobros del día (${entran.length} movimientos)`,
        referencia: '', retiro: 0,
        deposito: pesos(entran.reduce((a, f) => a + f.amount, 0)),
        saldo: null, saldoCalculado: 0, advertencia: '', inferido: false, duda: false,
        orden: orden++, lineaOrigen: entran.map((f) => f.linea).join(' | ').slice(0, 400),
      });

      const com = pesos(entran.reduce((a, f) => a + f.fee, 0));
      if (com > 0) {
        sumComisionCobros = pesos(sumComisionCobros + com);
        movimientos.push({
          fecha: dia,
          concepto: `Comisión Stripe retenida (${entran.length} cobro${entran.length === 1 ? '' : 's'})`,
          referencia: '', retiro: com, deposito: 0, saldo: null, saldoCalculado: 0,
          advertencia: '', inferido: false, duda: false, orden: orden++, lineaOrigen: '',
        });
      }
    }

    for (const f of salen) {
      if (f.tipo.startsWith('COMISI')) {
        sumComisionFacturacion = pesos(sumComisionFacturacion + Math.abs(f.amount));
      }
      movimientos.push({
        fecha: dia, concepto: f.concepto || 'Movimiento', referencia: '',
        retiro: pesos(Math.abs(f.amount) + f.fee), deposito: 0,
        saldo: null, saldoCalculado: 0, advertencia: '', inferido: false,
        duda: !f.tipo, orden: orden++, lineaOrigen: f.linea,
      });
    }
  }

  let corr = saldoInicial ?? 0;
  for (const mv of movimientos) { corr = pesos(corr - mv.retiro + mv.deposito); mv.saldoCalculado = corr; }
  const totalRetiros   = pesos(movimientos.reduce((a, x) => a + x.retiro, 0));
  const totalDepositos = pesos(movimientos.reduce((a, x) => a + x.deposito, 0));

  /* La comisión declarada manda sobre la sumada: el documento la totaliza él
   * mismo y así el IVA no depende de que se hayan podido leer los renglones. */
  const sumada = pesos(sumComisionCobros + sumComisionFacturacion);
  const total = comTotal ?? (sumada || null);
  const comisiones = total !== null ? {
    ...desglosarIva(total),
    porCobros: comPorCobros ?? (sumComisionCobros || undefined),
    porFacturacion: comPorFacturacion ?? (sumComisionFacturacion || undefined),
  } : undefined;

  /* ── EL CUADRE ──
   * Con movimientos legibles se valida el ARRASTRE, como en cualquier banco.
   * Sin ellos se valida la IDENTIDAD DEL RESUMEN —inicial + neta − payouts =
   * final—, que es justo lo que el usuario pide controlar. */
  const finalCalc = pesos((saldoInicial ?? 0) - totalRetiros + totalDepositos);
  const porResumen = saldoInicial !== null && saldoFinal !== null && actividadNeta !== null && pagosABanco !== null
    ? Math.abs(pesos(saldoInicial + actividadNeta - pagosABanco) - saldoFinal) <= 0.02
    : null;
  const cuadra = movimientos.length
    ? saldoFinal !== null && Math.abs(saldoFinal - finalCalc) <= 0.02
    : porResumen === true;

  if (sinCifras > 0) {
    avisos.push(
      `Stripe: ${sinCifras} renglón(es) traen las columnas de importe pero SIN cifras — este PDF ` +
      'escribe los números con una fuente sin mapa a Unicode' +
      (pua.quitados ? ` (${pua.quitados} glifos de uso privado)` : '') +
      ', así que las cifras de la tabla no se pueden leer y NO se inventan. Los SALDOS y los ' +
      'totales sí se leyeron (van en la fuente normal). Para tener el detalle movimiento por ' +
      'movimiento, pega el texto del estado o sube el CSV de «balance transactions» del portal ' +
      'de Stripe, que no hay nada que adivinar.'
    );
  }
  if (saldoInicial === null || saldoFinal === null) {
    avisos.push('Stripe: no se encontró el saldo inicial y/o final en el resumen; sin ellos no hay contra qué cuadrar.');
  }
  if (porResumen === false) {
    avisos.push(
      `NO CUADRA EL RESUMEN: saldo inicial ${(saldoInicial ?? 0).toFixed(2)} + actividad neta ` +
      `${(actividadNeta ?? 0).toFixed(2)} − pagos a banco ${(pagosABanco ?? 0).toFixed(2)} = ` +
      `${pesos((saldoInicial ?? 0) + (actividadNeta ?? 0) - (pagosABanco ?? 0)).toFixed(2)}, ` +
      `pero declara saldo final ${(saldoFinal ?? 0).toFixed(2)}.`
    );
  }
  if (cobrosBruto !== null && total !== null && actividadNeta !== null
      && Math.abs(pesos(cobrosBruto - total) - actividadNeta) > 0.02) {
    avisos.push(
      `Los cobros brutos (${cobrosBruto.toFixed(2)}) menos las comisiones (${total.toFixed(2)}) dan ` +
      `${pesos(cobrosBruto - total).toFixed(2)}, pero el documento declara actividad neta ` +
      `${actividadNeta.toFixed(2)}. Revisa si hubo reembolsos o contracargos en el periodo.`
    );
  }
  if (comTotal !== null && sumada > 0 && Math.abs(comTotal - sumada) > 0.02) {
    avisos.push(
      `Las comisiones de los renglones suman ${sumada.toFixed(2)} y el documento declara ` +
      `${comTotal.toFixed(2)}. Se usó la DECLARADA para el IVA.`
    );
  }
  if (comisiones) {
    avisos.push(
      `Comisión Stripe del periodo ${comisiones.total.toFixed(2)} = base ${comisiones.base.toFixed(2)} ` +
      `+ IVA ${comisiones.iva.toFixed(2)} (IVA incluido, ÷1.16). Acredita el IVA con el CFDI que ` +
      'Stripe emite por sus comisiones, no con este desglose.'
    );
  }
  if (movimientos.length === 0) {
    avisos.push(
      'No se cargó ningún movimiento: de este estado quedan los SALDOS y la COMISIÓN del periodo. ' +
      'La cobranza se cuadra por el lado del CFDI en la conciliación bancaria.'
    );
  }

  return {
    banco: 'Stripe',
    saldoInicial, saldoFinal, movimientos, totalRetiros, totalDepositos,
    conAdvertencia: movimientos.filter((x) => x.duda).length,
    inferidos: 0, cuadra, avisos, comisiones,
  };
}

/**
 * La puerta de entrada. Reparte entre los lectores de cada banco y, al salir,
 * le cuelga al resultado el PERIODO que declare la carátula.
 *
 * El periodo se lee aquí —una sola vez, sobre el texto tal como llegó— y no en
 * cada lector: la carátula está arriba del documento y no depende de cómo se
 * acomoden las columnas del detalle. Quien lo necesita es el que GUARDA el
 * estado, para encadenarlo con el anterior cuando el banco no cierra a fin de
 * mes.
 */
export function extraerMovimientos(
  texto: string,
  /** `producto`: de un estado con cuenta e inversión (Revolut), cuál se carga.
   *  Lo decide el tipo de la cuenta de Tesorería. */
  opciones: { anio?: number; mes?: number; producto?: 'cuenta' | 'inversion' } = {}
): ResultadoExtraccion {
  /* SANTANDER con «Dinero Creciente»: cada cuenta de Tesorería lee SU sección. */
  const sant = separarSantander(texto, opciones.producto);
  if (sant) {
    const r = extraerMovimientosBase(sant.texto, opciones);
    if (sant.producto === 'cuenta' && sant.conMovimientos) {
      r.avisos.push(
        `Este estado trae también la inversión «${sant.nombre}» con movimientos. Para llevarla, da de alta ` +
        'en Tesorería una cuenta tipo «Inversión» y sube ahí el mismo PDF.');
    }
    if (sant.producto === 'inversion' && !sant.conMovimientos) {
      // Una inversión sin movimientos no es un PDF escaneado: se dice lo que es.
      r.avisos = r.avisos.filter((a) => !/No se reconoci[óo] ning[úu]n movimiento/i.test(a));
      r.avisos.push(`La inversión «${sant.nombre}» no tuvo movimientos en este periodo.`);
    } else if (sant.producto === 'inversion') {
      r.avisos.push(
        `Se cargó sólo la sección «${sant.nombre}». Revisa el primer mes contra el PDF: el lector de esta ` +
        'sección se probó con el acomodo real pero todavía no con un estado que traiga movimientos en ella.');
    }
    return { ...r, producto: sant.producto, periodo: r.periodo ?? detectarPeriodo(texto, opciones.anio) };
  }
  const r = extraerMovimientosBase(texto, opciones);
  return { ...r, periodo: r.periodo ?? detectarPeriodo(texto, opciones.anio) };
}

function extraerMovimientosBase(
  texto: string,
  opciones: { anio?: number; mes?: number; producto?: 'cuenta' | 'inversion' } = {}
): ResultadoExtraccion {
  const avisos: string[] = [];

  /* HSBC con la fuente mal codificada: se de-cifra y parsea aparte, ANTES de
   * cualquier otra cosa (su texto crudo es ilegible para el resto de reglas). */
  if (pareceHSBCcifrado(texto)) return extraerHSBC(texto, opciones, avisos);

  /* TARJETA DE CRÉDITO: se reconoce y se lee ANTES de separar importes. Su
   * desglose trae las dos fechas y el año PEGADOS ("10-JUL-202613-JUL-2026…") y
   * el separador —pensado para chequeras— partiría el año de 4 dígitos. Es un
   * PASIVO: se lee con su parser (adeudo anterior + cargos − pagos) y se marca
   * para que la conciliación invierta el lado contable.
   *
   * Quién decide es `esEstadoDeTarjeta`, que mira marcas de PRODUCTO (pago
   * mínimo, adeudo, límite de crédito) y no el membrete del banco. Antes
   * bastaba reconocer al emisor, y como «MERCANTIL DEL NORTE» sale en todas las
   * hojas de Banorte, cualquier chequera suya caía aquí. */
  if (esEstadoDeTarjeta(texto)) {
    const rt = parsearTarjetaCredito(texto, { anio: opciones.anio });
    if (rt && rt.movimientos.length) return tarjetaAResultado(rt, avisos);
    /* Se ve como tarjeta pero no se pudo leer el desglose (emisor no soportado o
     * PDF escaneado): se avisa claro en vez de tratarla como chequera. */
    return {
      banco: rt?.emisor ? `Tarjeta ${rt.emisor}` : 'Tarjeta de crédito',
      saldoInicial: null, saldoFinal: null, movimientos: [],
      totalRetiros: 0, totalDepositos: 0, conAdvertencia: 0, inferidos: 0, cuadra: false,
      esTarjeta: true,
      avisos: [
        ...avisos,
        'Es un estado de TARJETA DE CRÉDITO pero no se pudo leer el desglose de ' +
        'movimientos. Si el PDF está escaneado (sin texto), este servidor no tiene ' +
        'OCR: sube el PDF con texto o el detalle que exporte la app del banco.',
      ],
    };
  }

  /* REVOLUT: banca digital e inversión diaria en el mismo PDF. Va ANTES de separar
   * importes pegados: su lector ya sabe cortar «$90.00$300.44», y la separación
   * genérica le dejaría el aviso de «importes pegados» a un documento que se lee
   * completo. */
  if (esRevolut(texto)) return extraerRevolut(texto, { producto: opciones.producto }, avisos);

  /* Si el PDF trajo los importes pegados (pdf-parse colapsa espacios), se
   * separan por sus centavos ANTES de nada. Es determinista y no inventa cifras. */
  const AVISO_PEGADOS =
    'Los importes venían pegados en el PDF; se separaron por sus centavos ' +
    '(cada importe termina en .dd). Revisa que los saldos cuadren.';
  const separado = separarImportesPegados(texto);
  if (separado !== texto) {
    avisos.push(AVISO_PEGADOS);
    texto = separado;
  }

  const banco = detectarBanco(texto);

  /* Stripe no es un banco sino un COBRADOR: la fecha va pegada al concepto sin
   * separadores («20261003Plan Profesional…Cobro») y cada cobro trae tres
   * columnas (bruto · comisión · neto). Lo que hay que controlar son los saldos
   * y la comisión con su IVA; tiene su propio lector. */
  if (banco === 'Stripe') return extraerStripe(texto, opciones, avisos);

  /* Nu no es tabular: no trae columnas ni saldo por movimiento. La fecha, el
   * concepto y el importe FIRMADO van en renglones distintos. Se lee con su
   * propio parser, que devuelve el mismo formato. */
  if (banco === 'Nu') return extraerNu(texto, opciones, avisos);

  /* Bancrea tampoco es tabular a la manera de los demás: los importes
   * (Saldo · Depósito · Retiro) van en un renglón AL INICIO del movimiento y el
   * concepto con la fecha (pegada, "…ENVIADA6-JUL-26") viene después. Además el
   * saldo inicial/final se imprime "valor+etiqueta". Tiene su propio parser. */
  if (banco === 'Bancrea') return extraerBancrea(texto, opciones, avisos);

  /* Afirme imprime el estado de cuenta como un CFDI y NO trae columna de
   * depósito/retiro fiable: el primer importe de cada renglón es el SALDO
   * corriente. El movimiento se saca de la diferencia de saldos (como BBVA). */
  if (banco === 'Afirme') return extraerAfirme(texto, opciones, avisos);

  /* Banamex pega el saldo al número de sucursal ("SUC 0511144.71") y reparte el
   * movimiento en un bloque largo por operación. Se lee por bloques (delimitados
   * por la fecha) y el lado sale de la diferencia del saldo corriente. */
  if (banco === 'Banamex') return extraerBanamex(texto, opciones, avisos);

  /* MercadoPago: fecha, descripción e ID en renglones aparte y el VALOR (firmado)
   * + SALDO pegados al final ("$ 89.22$ 428.37"). El lado sale del signo del valor. */
  if (banco === 'MercadoPago') return extraerMercadoPago(texto, opciones, avisos);

  /* BBVA con columnas OPER/LIQ: cada renglón trae las DOS fechas (operación y
   * liquidación), el importe en UNA sola columna —el PDF no dice si salió de
   * CARGOS o de ABONOS— y el saldo sólo en algunos renglones. El lado se deduce
   * de la aritmética del propio banco, por grupos. Tiene su propio lector. */
  if (banco === 'BBVA' && pareceBbvaOperLiq(texto)) {
    /* Aquí los importes vienen pegados SIEMPRE —es como imprime la plantilla—,
     * y este lector verifica por su cuenta el saldo final y los totales que el
     * propio estado declara. El aviso genérico salía en todos los estados de
     * BBVA pidiendo revisar algo que ya quedó revisado. */
    return extraerBbvaOperLiq(texto, opciones, avisos.filter((a) => a !== AVISO_PEGADOS));
  }

  /* Consubanco (CONSUCUENTA): cada movimiento es "DD mmm YYYY <concepto><monto> <saldo>"
   * con líneas de descripción y "Referencia" debajo. El ÚLTIMO importe de la línea de
   * fecha es el saldo corriente; el movimiento sale de la diferencia de saldos. */
  if (banco === 'Consubanco') return extraerConsubanco(texto, opciones, avisos);

  /* Banregio (CUENTA NARANJA FULL): tabular DIA·CONCEPTO·CARGOS·ABONOS·SALDO, pero el
   * concepto de los SPEI ocupa varias líneas y el genérico sólo pescaba los de una
   * línea. El ÚLTIMO importe de cada bloque es el saldo; el lado sale de su diferencia. */
  if (banco === 'BanRegio') return extraerBanregio(texto, opciones, avisos);

  const mIni = RX_SALDO_INICIAL.exec(texto);
  const mFin = RX_SALDO_FINAL.exec(texto);
  const saldoInicial = mIni ? aNumero(mIni[1]) : null;
  const saldoFinal   = mFin ? aNumero(mFin[1]) : null;

  if (saldoInicial === null) {
    avisos.push(
      'El documento no declara SALDO INICIAL. Sin él no hay contra qué cuadrar: ' +
      'el arrastre empieza en cero y todos los saldos van a salir desfasados.'
    );
  }

  const { orden, leido: ordenLeido } = ordenDeColumnas(texto);
  if (!ordenLeido && banco !== 'BBVA') {
    avisos.push(
      'El documento no trae un encabezado de columnas legible, así que se supuso ' +
      'RETIROS antes de DEPÓSITOS (el orden de Bancrea). Si tu banco los pone al ' +
      'revés, los importes van a salir invertidos: revísalos.'
    );
  }

  /* ── Cada movimiento con sus renglones de continuación ──
   *
   * Una transferencia SPEI ocupa tres o cuatro líneas: la del importe, y las de
   * beneficiario, concepto y clave de rastreo. Sin juntarlas se pierde la
   * referencia —que es con lo que se aclara un pago ante el banco—.
   *
   * PERO LOS IMPORTES SALEN SÓLO DE LA PRIMERA LÍNEA.
   *
   * Ésa es la que trae las columnas. Las de continuación traen texto, y a veces
   * números: un concepto que dice "PAGO FACTURA 1,234.00", o un pie de página
   * que se coló. Leyendo los importes del bloque entero, esos números entraban a
   * la lista y —como se toman los ÚLTIMOS tres— GANABAN sobre los verdaderos.
   *
   * Es exactamente lo que fallaba al pasar de una hoja a dos: el movimiento
   * pegado al salto salía con las cifras de otro renglón.
   */
  const lineas = texto.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  interface Bloque { principal: string; continuacion: string[] }
  const bloques: Bloque[] = [];

  /* Banorte: los movimientos SÓLO valen dentro de "DETALLE DE MOVIMIENTOS". El
   * resumen de arriba trae fechas sueltas ("Periodo 01/Julio/2026", "01 Jul al
   * 31 Jul") y totales ($264,518.00 depósitos, $250,891.67 retiros) que —al
   * recolectar los renglones de puros importes— se colaban como movimientos
   * gigantes y duplicaban el bruto. Se arranca la lectura tras ese encabezado. */
  const RX_DETALLE = /DETALLE\s+DE\s+MOVIMIENTOS/i;
  const conDetalle = banco === 'Banorte' && RX_DETALLE.test(texto);
  let enDetalle = !conDetalle;

  /* Un estado de cuenta puede traer VARIOS productos (Banorte lista la cuenta de
   * cheques y, seguido, otro producto que arranca en su propio "SALDO ANTERIOR
   * 0.00"). Encadenar los dos como un solo hilo de saldos descuadra todo. Se
   * concilia el PRINCIPAL: al toparse con el SEGUNDO "SALDO ANTERIOR <importe>"
   * —el que reinicia la cadena— se corta. BBVA/BanBajío usan "Inicial", no
   * "Anterior", así que a ellos no les aplica. */
  const RX_ANTERIOR = /SALDO\s*ANTERIOR[^A-Za-z]*[\d,]+\.\d{2}/i;
  let anteriores = 0;
  for (const linea of lineas) {
    if (RX_RUIDO.test(linea)) continue;
    if (!enDetalle) { if (RX_DETALLE.test(linea)) enDetalle = true; continue; }
    if (RX_ANTERIOR.test(linea) && ++anteriores >= 2) break;
    if (fechaDeLinea(linea, opciones.anio)) bloques.push({ principal: linea, continuacion: [] });
    else if (bloques.length) bloques[bloques.length - 1].continuacion.push(linea);
  }

  const movimientos: MovimientoExtraido[] = [];
  let orden_ = 0;

  for (const b of bloques) {
    const fecha = fechaDeLinea(b.principal, opciones.anio);
    if (!fecha) continue;

    /* Los renglones de saldo del resumen no son movimientos. */
    if (/SALDO\s*(INICIAL|ANTERIOR|FINAL|ACTUAL)/i.test(b.principal) &&
        !/TRANSFEREN|COMISION|DEPOSITO|RETIRO/i.test(b.principal)) continue;

    const importes = (b.principal.match(RX_MONTO) || []).map(aNumero);
    /* Banorte parte casi cada movimiento: fecha y descripción en un renglón, y
     * el "MONTO SALDO" (o sólo el saldo) en una línea aparte de puros importes.
     * Se anexa esa línea para no perder el SALDO —de donde el movimiento sale por
     * diferencia—. Las de referencia (texto + RFC) no son "solo importes", así
     * que no se cuelan. El saldo, que va al final, queda de último en la lista. */
    if (banco === 'Banorte') {
      for (const c of b.continuacion) {
        if (RX_SOLO_IMPORTES.test(c.trim()))
          for (const x of c.match(RX_MONTO) || []) importes.push(aNumero(x));
      }
    }
    if (importes.length === 0) continue;

    const completo = [b.principal, ...b.continuacion].join(' ');
    /* El concepto y el LADO (entra/sale) se leen de la línea PRINCIPAL, no del
     * texto completo: las continuaciones traen la referencia y —cuando el bloque
     * cruza un salto de página— el encabezado repetido con "CARGOS/ABONOS", que
     * voltearía el lado del movimiento. En la principal está "SPEI ENVIADO/
     * RECIBIDO" o "CUENTA DE TERCERO", que es lo que decide. BBVA trae dos
     * columnas de saldo: el reparto lo sabe (dosSaldos) para no leer un saldo
     * como depósito. */
    // El concepto lleva el DETALLE completo del movimiento (todas las líneas del
    // estado: contraparte, referencia SPEI, etc.), no solo la etiqueta genérica. El
    // LADO (retiro/depósito) y la desambiguación se siguen leyendo de b.principal,
    // así que la conciliación no se afecta.
    const detalle = completo.replace(/\s+/g, ' ').trim();
    const concepto = detalle || conceptoDe(b.principal);
    const r = repartirImportes(importes, b.principal, orden, banco === 'BBVA');
    if (r.retiro === 0 && r.deposito === 0) continue;

    movimientos.push({
      fecha,
      concepto: concepto.slice(0, 1000),
      referencia: completo.slice(0, 500),
      retiro: pesos(r.retiro),
      deposito: pesos(r.deposito),
      saldo: r.saldo === null ? null : pesos(r.saldo),
      saldoCalculado: 0,
      advertencia: r.duda
        ? 'No se pudo saber si entra o sale: el concepto no lo dice. Se tomó como retiro.'
        : '',
      inferido: false,
      duda: r.duda,
      orden: orden_++,
      lineaOrigen: b.principal.slice(0, 1000),
    });
  }

  /* ── BBVA: resolver los ambiguos con los saldos como puntos de control ──
   *
   * "PAGO CUENTA DE TERCERO" no dice si entra o sale. Pero entre dos saldos
   * declarados, la diferencia MENOS los movimientos de lado conocido es lo que
   * deben sumar los ambiguos. Si hay una ÚNICA combinación de signos que da esa
   * cifra, se resuelve; si no, se deja marcado. No se inventa el lado: se deduce
   * de lo que el propio banco declaró. */
  if (movimientos.some((m) => m.duda) && movimientos.some((m) => m.saldo !== null)) {
    let prev = saldoInicial ?? 0;
    let i = 0;
    while (i < movimientos.length) {
      let j = i;
      while (j < movimientos.length && movimientos[j].saldo === null) j++;
      if (j >= movimientos.length) break;                    // sin más puntos de control
      const seg = movimientos.slice(i, j + 1);
      const objetivo = pesos(movimientos[j].saldo! - prev);
      let claros = 0;
      const amb: MovimientoExtraido[] = [];
      for (const m of seg) {
        if (m.duda) amb.push(m);
        else claros = pesos(claros - m.retiro + m.deposito);
      }
      const faltante = pesos(objetivo - claros);
      if (amb.length >= 1 && amb.length <= 14) {
        const mag = amb.map((m) => m.retiro || m.deposito);
        let sol: number[] | null = null, cuantas = 0;
        for (let mask = 0; mask < (1 << amb.length); mask++) {
          let s = 0; const sg: number[] = [];
          for (let b = 0; b < amb.length; b++) {
            const v = (mask >> b) & 1 ? 1 : -1; sg.push(v); s = pesos(s + v * mag[b]);
          }
          if (Math.abs(s - faltante) < 0.02) { sol = sg; cuantas++; }
        }
        if (cuantas === 1 && sol) {
          amb.forEach((m, k) => {
            const v = m.retiro || m.deposito;
            if (sol![k] > 0) { m.deposito = v; m.retiro = 0; } else { m.retiro = v; m.deposito = 0; }
            m.duda = false; m.advertencia = '';
          });
        }
      }
      prev = movimientos[j].saldo!;
      i = j + 1;
    }
  }

  /* ── El movimiento, de la DIFERENCIA de saldos (no BBVA) ──
   *
   * Cuando un renglón trae su saldo, el movimiento y su lado salen de restar el
   * saldo anterior: es exacto y —clave para Banorte— ignora la basura de un
   * número de tarjeta o RFC pegado al importe ("…162179.00"). El saldo, que va al
   * final, sí llega limpio. Sin saldo en el renglón, se conserva lo parseado por
   * concepto. (BBVA usa su propio solucionador, arriba, por sus dos saldos.) */
  if (banco !== 'BBVA') {
    let prev = saldoInicial ?? 0;
    for (const m of movimientos) {
      if (m.saldo !== null) {
        const delta = pesos(m.saldo - prev);
        if (delta >= 0) { m.deposito = delta; m.retiro = 0; }
        else { m.retiro = pesos(-delta); m.deposito = 0; }
        m.duda = false; m.advertencia = '';
        prev = m.saldo;
      } else {
        prev = pesos(prev - m.retiro + m.deposito);
      }
    }
  }

  /* ── El arrastre del saldo, y lo que delata ── */
  let corriendo = saldoInicial ?? 0;
  for (const m of movimientos) {
    corriendo = pesos(corriendo - m.retiro + m.deposito);
    m.saldoCalculado = corriendo;
    if (m.saldo !== null && Math.abs(m.saldo - corriendo) > 0.02 && !m.advertencia) {
      m.advertencia =
        `El banco declara ${m.saldo.toFixed(2)} y el arrastre da ${corriendo.toFixed(2)}: ` +
        'falta o sobra un movimiento antes de éste.';
    }
  }

  /* ── La comisión que Bancrea omite ──
   *
   * Cada SPEI enviada genera $3.00 de comisión y $0.48 de IVA. El PDF a veces
   * trae sólo el IVA. Cuando el hueco entre el saldo declarado y el arrastrado
   * es exactamente $3.00, se inserta la comisión — MARCADA. */
  let inferidos = 0;
  if (banco === 'Bancrea') {
    for (let i = 0; i < movimientos.length; i++) {
      const m = movimientos[i];
      if (m.saldo === null) continue;
      const hueco = pesos(m.saldoCalculado - m.saldo);
      if (Math.abs(hueco - 3.0) > 0.02) continue;
      if (/COMISION/.test(m.concepto)) continue;

      movimientos.splice(i, 0, {
        fecha: m.fecha,
        concepto: 'COMISION TRANSFERENCIA SPEI',
        referencia: 'Deducida por la diferencia de saldos — no venía en el documento',
        retiro: 3.0,
        deposito: 0,
        saldo: null,
        saldoCalculado: 0,
        advertencia: 'Movimiento INFERIDO: el banco no lo reportó, se dedujo del saldo.',
        inferido: true,
        duda: false,
        orden: 0,
        lineaOrigen: '',
      });
      inferidos++;
      i++;
    }

    if (inferidos > 0) {
      /* Se rehace el arrastre con las comisiones dentro, y se renumera. */
      corriendo = saldoInicial ?? 0;
      movimientos.forEach((m, i) => {
        m.orden = i;
        corriendo = pesos(corriendo - m.retiro + m.deposito);
        m.saldoCalculado = corriendo;
        if (!m.inferido && m.saldo !== null && Math.abs(m.saldo - corriendo) > 0.02) {
          m.advertencia =
            `El banco declara ${m.saldo.toFixed(2)} y el arrastre da ${corriendo.toFixed(2)}.`;
        } else if (!m.inferido && m.saldo !== null) {
          m.advertencia = '';
        }
      });
      avisos.push(
        `Se dedujeron ${inferidos} comisión(es) que el documento no traía, por la ` +
        'diferencia de saldos. Van marcadas: NO las reportó el banco.'
      );
    }
  }

  const totalRetiros   = pesos(movimientos.reduce((a, m) => a + m.retiro, 0));
  const totalDepositos = pesos(movimientos.reduce((a, m) => a + m.deposito, 0));
  const finalCalculado = pesos((saldoInicial ?? 0) - totalRetiros + totalDepositos);

  /* Si el resumen no trae SALDO FINAL, se usa el ÚLTIMO saldo que el banco puso
   * en un renglón: BanBajío y otros lo traen por movimiento, no en un resumen.
   * Verificar el arrastre contra ese último saldo declarado sí dice algo —si un
   * movimiento saliera mal, el arrastre se separaría de él—. */
  let finalDeclarado = saldoFinal;
  if (finalDeclarado === null) {
    for (let k = movimientos.length - 1; k >= 0; k--) {
      if (movimientos[k].saldo !== null) { finalDeclarado = movimientos[k].saldo; break; }
    }
  }

  const cuadra = finalDeclarado !== null && Math.abs(finalDeclarado - finalCalculado) <= 0.02;
  if (finalDeclarado !== null && !cuadra) {
    avisos.push(
      `NO CUADRA: el saldo final declarado es ${finalDeclarado.toFixed(2)} y los ` +
      `movimientos extraídos dan ${finalCalculado.toFixed(2)}. La diferencia es ` +
      `${pesos(finalDeclarado - finalCalculado).toFixed(2)} — falta o sobra algo.`
    );
  }
  if (finalDeclarado === null) {
    avisos.push('El documento no declara SALDO FINAL: no hay contra qué verificar lo extraído.');
  }
  if (movimientos.length === 0) {
    avisos.push(
      'No se reconoció ningún movimiento. Si el estado de cuenta es un PDF escaneado, ' +
      'este servidor no puede leerlo: pega el texto o sube el CSV que da el portal del banco.'
    );
  }
  /* HSBC imprime el PDF con una fuente que pdf-parse decodifica mal (mojibake), así
   * que el texto llega ilegible y no se puede parsear con fiabilidad. Se avisa
   * puntual: lo que funciona es el CSV/Excel del portal, o pegar el texto. */
  if (banco === 'HSBC' && (movimientos.length === 0 || !cuadra)) {
    avisos.push(
      'HSBC: su PDF suele venir con el texto codificado de forma que no se lee bien. ' +
      'Sube el CSV/Excel que exporta la banca en línea de HSBC, o pega el texto, para ' +
      'poder extraer los movimientos.'
    );
  }

  return {
    banco,
    saldoInicial,
    saldoFinal: finalDeclarado,
    movimientos,
    totalRetiros,
    totalDepositos,
    conAdvertencia: movimientos.filter((m) => m.advertencia).length,
    inferidos,
    cuadra,
    avisos,
  };
}

/**
 * El texto de un PDF, cuando se puede.
 *
 * `pdf-parse` colapsa los espacios en muchos PDF —está documentado en el
 * extractor de CSF— y en un estado de cuenta eso pega los importes entre sí:
 * "3,500.00 20,000.00" se vuelve un solo número y el movimiento sale con el
 * importe equivocado. Por eso se revisa el texto ANTES de devolverlo, y si
 * viene pegado se dice, en vez de entregar cifras inventadas.
 *
 * Hay TRES intentos, de más fiel a más caro:
 *   1. `pdf-parse`, que es contra quien están afinados los extractores de cada banco.
 *   2. **PDFium**, para lo que ese pdf.js de 2018 no abre: un PDF con contraseña
 *      (Banorte) o uno moderno con «bad XRef entry». El texto sigue siendo el
 *      del documento, exacto, sin adivinar nada.
 *   3. El **OCR**, que ya es leer una foto y hay que cotejar las cifras.
 *
 * El paso 2 es el que evita el rodeo que se volvió costumbre: como el PDF con
 * clave no abría, se le volvía a imprimir con «Microsoft Print to PDF», y eso
 * CONVIERTE EL TEXTO EN IMAGEN. Se perdía gratis la única fuente exacta que
 * había y se terminaba pagando un OCR para recuperar lo que estaba escrito.
 */
export async function textoDePdf(
  buffer: Buffer,
  opts?: { permitirOcr?: boolean; clave?: string },
): Promise<{
  texto: string; utilizable: boolean; motivo?: string;
  escaneado?: boolean; requiereClave?: boolean;
}> {
  const clave = opts?.clave?.trim() || undefined;
  let texto = '';
  let fallaPdfParse = '';
  try {
    /* Con contraseña ni se intenta: el pdf.js que trae `pdf-parse` no llega al
     * descifrado —truena con «Illegal character» aunque se le pase la clave—, y
     * su excepción sólo ensuciaría el diagnóstico. */
    if (!clave) {
      const pdfParse = (await import('pdf-parse')).default;
      const r = await pdfParse(buffer);
      texto = r.text || '';
    }
  } catch (e: any) {
    fallaPdfParse = String(e?.message || e);
  }

  /* Segundo lector. Entra sólo cuando el primero no dejó nada, así que no mueve
   * el piso de ningún banco que hoy funcione. */
  if (!texto.trim()) {
    try {
      const pdfTexto = await import('./pdf-texto.service');
      const r = await pdfTexto.textoConPdfium(buffer, clave);
      if (r.texto.trim()) {
        return {
          texto: r.texto, utilizable: true,
          motivo: clave
            ? 'PDF protegido: se abrió con la contraseña y se leyó su texto ' +
              'original (sin OCR, cifras exactas).'
            : undefined,
        };
      }
    } catch (e: any) {
      const pdfTexto = await import('./pdf-texto.service');
      if (pdfTexto.pideClave(e)) {
        /* Cifrado. Decirlo con todas sus letras: sin esto la persona sale a
         * buscar «otro archivo» cuando lo único que faltaba era la clave que
         * ya tiene —y el atajo de reimprimirlo es lo que mata el texto. */
        return {
          texto: '', utilizable: false, requiereClave: true,
          motivo: clave
            ? 'La contraseña no abre este PDF. Revísala: en Banorte suele ser el ' +
              'RFC sin homoclave o los primeros datos del titular, tal como venga ' +
              'en el correo del banco.'
            : 'Este PDF está protegido con contraseña. Escríbela aquí abajo y lo ' +
              'leo tal cual, con sus cifras exactas. No lo vuelvas a imprimir a ' +
              'PDF: eso lo convierte en una foto y obliga a usar OCR.',
        };
      }
      /* Cualquier OTRO fallo de PDFium se ignora a propósito. PDFium es la
       * segunda opinión: que él no sepa abrir el archivo no convierte en
       * ilegible un PDF escaneado —el caso normal, donde pdf-parse lo lee
       * perfectamente y devuelve vacío porque no hay letras que leer—. Adoptar
       * aquí su error cortaba el camino al OCR antes de llegar a él. */
    }
  }

  /* Ninguno de los dos lectores dejó texto y EL PRIMERO tronó: es un archivo que
   * no se puede abrir, no una foto. Son salidas distintas a propósito. */
  if (!texto.trim() && fallaPdfParse) {
    return {
      texto: '', utilizable: false,
      motivo: `No se pudo leer el PDF (${fallaPdfParse}). Si está escaneado, pega el ` +
              'texto o sube el CSV del banco.',
    };
  }

  if (!texto.trim()) {
    /* PDF escaneado (imagen, sin capa de texto). El OCR corre si quien subió el
     * archivo lo PIDIÓ (`permitirOcr`, el botón de la pantalla) o si el servidor
     * lo trae siempre encendido (`ENABLE_OCR`). Se eligió el permiso por subida
     * en vez de dejarlo sólo en la variable de entorno por lo de ERRORES #107: un
     * interruptor que únicamente se alcanza desde el panel de Render es un
     * interruptor que la persona frente al problema no puede tocar. Y es caro
     * —segundos por página—, así que pagarlo cuando alguien lo pide a propósito
     * es mejor que pagarlo en cada carga.
     *
     * El texto del OCR es REAL (no el mojibake de HSBC) → pasa por el extractor
     * normal, con aviso de REVISIÓN porque el OCR puede equivocarse. */
    const pedido = opts?.permitirOcr === true;
    let ocrOn = false;
    let fallo = '';
    try {
      const ocr = await import('./ocr-estado.service');
      ocrOn = pedido || ocr.ocrHabilitado();
      if (ocrOn) {
        const r = await ocr.ocrPdf(buffer, clave);
        if (r.texto.trim()) {
          /* Si el PDF traía más hojas que el tope, el texto está INCOMPLETO y
           * hay que decirlo: callarlo entrega un estado al que le faltan
           * movimientos y sólo lo delata el cuadre de saldos, tarde. */
          const faltan = Math.max(0, (r.totalPaginas || r.paginas) - r.paginas);
          /* El mes leído con dígitos («03-N0V-26») tira el renglón entero: deja
           * de parecer fecha y el movimiento se pierde pegado al anterior. */
          const fechas = repararFechasOcr(r.texto);
          return {
            texto: fechas.texto, utilizable: true,
            motivo: `OCR: se reconocieron ${r.paginas} página(s) de un PDF escaneado. ` +
                    (faltan
                      ? `FALTAN ${faltan} página(s): el tope del servidor es ${r.paginas}. ` +
                        'Lo cargado está INCOMPLETO; sube el resto aparte o usa el CSV. '
                      : '') +
                    (fechas.reparadas
                      ? `Se corrigieron ${fechas.reparadas} fecha(s) que el OCR leyó con ` +
                        'dígitos en el mes (N0V → NOV). '
                      : '') +
                    'REVISA los importes contra el estado: el OCR puede equivocarse.',
          };
        }
      }
    } catch (e: any) {
      /* El motivo real del fallo IMPORTA: si se traga la excepción, un OCR que
       * se quedó sin memoria se ve igual que un OCR apagado, y se manda a la
       * persona a buscar un interruptor que ya estaba encendido. */
      fallo = String(e?.message || e).slice(0, 200);
    }
    return {
      texto: '', utilizable: false, escaneado: true,
      motivo: 'El PDF no trae texto: está escaneado (es una foto). ' +
        (fallo
          ? `El OCR falló: ${fallo}`
          : ocrOn
            ? 'El OCR no reconoció texto — sube el PDF digital del portal o el CSV.'
            : 'Puedes intentar leerlo con OCR aquí mismo (tarda un rato y hay que ' +
              'revisar las cifras). Si este archivo salió de reimprimir con ' +
              '«Microsoft Print to PDF» un PDF que pedía contraseña, mejor sube el ' +
              'original y escribe la clave: ahí las cifras son exactas.'),
    };
  }

  /* Los importes pegados ("3,500.0020,000.00") YA NO se rechazan: se separan por
   * sus centavos en la extracción (separarImportesPegados), que es determinista.
   * Aquí sólo se entrega el texto; el rechazo se reserva para lo que de verdad no
   * se puede leer (un PDF escaneado, arriba). */
  return { texto, utilizable: true };
}
