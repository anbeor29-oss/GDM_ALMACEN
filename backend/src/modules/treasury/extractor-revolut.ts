/**
 * Revolut Bank (México) — banca digital con INVERSIÓN DIARIA.
 *
 * Un mismo PDF trae DOS productos, cada uno con su tabla de movimientos y su saldo:
 *
 *   · «Cuenta en pesos mexicanos»: la banca digital (SPEI, compras con tarjeta,
 *     redondeos). Es la chequera.
 *   · «Rendimientos Diarios»: la inversión. Paga interés TODOS los días, ya neto
 *     de la retención de ISR, y recibe los traspasos que se le mandan desde la cuenta.
 *
 * Mezclarlos descuadra los dos: el traspaso «A MXN Rendimientos Diarios» es una
 * salida de la cuenta y una entrada de la inversión. Así que se leen por separado y
 * se carga el que corresponda al tipo de cuenta de Tesorería (cheques o inversión).
 * El otro viaja como resumen, para que quien carga sepa que existe.
 *
 * Cómo viene el texto (pdf-parse): «3 nov 2026A MXN Rendimientos Diarios$90.00$300.44».
 * La fecha, el concepto, el importe y el saldo van pegados, y el importe NO dice en
 * qué columna estaba (saliente o entrante). El lado sale de la diferencia de saldos,
 * que el banco imprime en cada renglón. Los renglones de abajo —contraparte, tarjeta,
 * «Comisión: $0.83 $5.17»— son detalle del movimiento, no movimientos.
 *
 * La inversión se VERIFICA contra lo que el propio estado declara (resumen del saldo
 * y resumen de ganancias): la suma de los rendimientos netos diarios contra el interés
 * obtenido menos la retención, y el interés recalculado con la tasa sobre el saldo de
 * cada día. Nada de eso es una tasa escrita en el código: la tasa y los totales los
 * da el documento.
 *
 * Al final del PDF Revolut adjunta el CFDI de los «Redondeo en Revpoints» (cargos con
 * IVA). Se coteja contra los redondeos de la cuenta.
 */
import type { MovimientoExtraido, ResultadoExtraccion } from './extractor-movimientos.service';

/* ══════════════════ TIPOS ══════════════════ */

export interface VerificacionInversion {
  prueba: string;
  ok: boolean;
  detalle: string;
}

export interface InversionExtraida {
  /** El nombre que le da el banco: «Rendimientos Diarios». */
  producto: string;
  saldoInicial: number | null;
  saldoFinal: number | null;
  movimientos: MovimientoExtraido[];
  /** Suma de los intereses netos pagados día por día. */
  rendimientosNetos: number;
  diasConRendimiento: number;
  /** Días del periodo sin rendimiento pagado (AAAA-MM-DD). */
  diasSinRendimiento: string[];
  /** Lo que entró a la inversión que no es interés (traspasos desde la cuenta). */
  aportaciones: number;
  /** Lo que salió de la inversión (traspasos a la cuenta). */
  retiros: number;
  /** Lo que declara el «Resumen de ganancias». `null` si no viene. */
  tasaAnualBruta: number | null;
  interesBruto: number | null;
  retencion: number | null;
  gatNominal: number | null;
  gatReal: number | null;
  /** Σ (saldo antes del interés del día × tasa ÷ base). */
  brutoRecalculado: number | null;
  /** La base de días con la que el recálculo cuadra mejor (360 o 365). */
  baseDias: 360 | 365 | null;
  /** Retención implícita, % anual sobre el saldo promedio (informativo). */
  retencionAnualImplicita: number | null;
  verificaciones: VerificacionInversion[];
  /** Todas las verificaciones pasan. */
  cuadra: boolean;
}

export interface CargosConIva {
  concepto: string;
  veces: number;
  /** Lo que salió de la cuenta, con IVA. */
  total: number;
  base: number;
  iva: number;
  cfdi: {
    uuid: string;
    rfcReceptor: string;
    usoCfdi: string;
    subtotal: number;
    iva: number;
    total: number;
    /** El CFDI suma lo mismo que los redondeos de la cuenta. */
    cuadra: boolean;
  } | null;
}

/* ══════════════════ UTILIDADES ══════════════════ */

const pesos = (n: number) => Math.round(n * 100) / 100;
const num = (s: string) => Number(String(s).replace(/[$,\s]/g, '')) || 0;
const f2 = (n: number) => n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const MESES: Record<string, number> = {
  ENE: 1, FEB: 2, MAR: 3, ABR: 4, MAY: 5, JUN: 6, JUL: 7, AGO: 8, SEP: 9, SEPT: 9, OCT: 10, NOV: 11, DIC: 12,
  ENERO: 1, FEBRERO: 2, MARZO: 3, ABRIL: 4, MAYO: 5, JUNIO: 6, JULIO: 7, AGOSTO: 8,
  SEPTIEMBRE: 9, OCTUBRE: 10, NOVIEMBRE: 11, DICIEMBRE: 12,
};

const iso = (d: string | number, mes: string, a: string | number): string => {
  const m = MESES[String(mes).toUpperCase().replace('.', '')];
  if (!m) return '';
  return `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

/** Un renglón que empieza con fecha de Revolut: «3 nov 2026…». */
const RX_FECHA = /^(\d{1,2})\s+([A-Za-z]{3,4})\.?\s+(\d{4})(.*)$/;
const RX_IMPORTE = /\$\s*([\d,]+\.\d{2})/g;

/** Encabezados y pies que se repiten en cada hoja. */
const RX_RUIDO = new RegExp(
  [
    '^Estado de cuenta en ', '^Desde \\d{1,2} de ', '^©', '^Reportar tarjeta', '^\\+52',
    '^Obtener ayuda', '^Escanear c[óo]digo', '^Revolut Bank, S\\.A\\.', '^Ju[áa]rez, Alcald',
    '^P[áa]gina\\s', '^Fecha\\s*Descripci[óo]n',
  ].join('|'),
  'i',
);

/** ¿Es un estado de cuenta de Revolut? Por su razón social completa: «REVOLUT BANK»
 *  solo aparece también como contraparte en estados de otros bancos. */
export function esRevolut(texto: string): boolean {
  return /REVOLUT\s*BANK,\s*S\.\s*A\.,\s*INSTITUCI[ÓO]N\s*DE\s*BANCA/i.test(texto.slice(0, 4000));
}

/* ══════════════════ LECTURA ══════════════════ */

interface Bloque {
  fecha: string;
  titulo: string;
  detalle: string[];
  importe: number | null;
  saldo: number | null;
  /** «Comisión: $0.83 $5.17» → el IVA y la base del redondeo. */
  comision: { iva: number; base: number } | null;
  linea: string;
}

/** Parte una sección en movimientos: cada uno arranca en un renglón con fecha. */
function bloques(seccion: string): Bloque[] {
  const out: Bloque[] = [];
  let b: Bloque | null = null;
  for (const crudo of seccion.split(/\r?\n/)) {
    const l = crudo.trim();
    if (!l || RX_RUIDO.test(l)) continue;
    const m = RX_FECHA.exec(l);
    let resto = l;
    if (m && MESES[m[2].toUpperCase()]) {
      b = { fecha: iso(m[1], m[2], m[3]), titulo: '', detalle: [], importe: null, saldo: null, comision: null, linea: l };
      out.push(b);
      resto = m[4];
    }
    if (!b) continue;
    const importes = [...resto.matchAll(RX_IMPORTE)].map((x) => num(x[1]));
    const texto = resto.replace(/\$\s*[\d,]+\.\d{2}/g, '').trim();
    if (b.importe === null) {
      if (texto) b.titulo = b.titulo ? `${b.titulo} ${texto}` : texto;
      if (importes.length >= 2) { b.importe = importes[0]; b.saldo = importes[importes.length - 1]; }
      else if (importes.length === 1) b.importe = importes[0];
      continue;
    }
    if (/^Comisi[óo]n:/i.test(resto) && importes.length >= 2) {
      b.comision = { iva: importes[0], base: importes[1] };
      continue;
    }
    /* El «2026» que se fue a la hoja siguiente es parte de la fecha del título. */
    if (/^\d{4}$/.test(texto)) continue;
    if (texto) b.detalle.push(texto);
  }
  return out;
}

interface ResumenProducto { inicial: number; saliente: number; entrante: number; final: number }

/** «Resumen del saldo»: producto, saldo inicial, saliente, entrante, saldo final. */
function resumenDelSaldo(texto: string): Map<string, ResumenProducto> {
  const out = new Map<string, ResumenProducto>();
  const i = texto.search(/Resumen del saldo/i);
  if (i < 0) return out;
  const tramo = texto.slice(i, i + 1500).split(/\r?\n/);
  for (const l of tramo) {
    const imps = [...l.matchAll(RX_IMPORTE)].map((x) => num(x[1]));
    if (imps.length !== 4) continue;
    const nombre = l.slice(0, l.indexOf('$')).trim();
    if (!nombre || /^Total$/i.test(nombre)) continue;
    out.set(nombre.toUpperCase(), { inicial: imps[0], saliente: imps[1], entrante: imps[2], final: imps[3] });
  }
  return out;
}

interface Ganancias { tasa: number; interes: number; retencion: number; gatNominal: number; gatReal: number }

/** «Resumen de ganancias»: tasa anual bruta, interés obtenido, retención, GAT nominal y real.
 *  pdf-parse pega las cifras («15.00$119.52$7.0916.1711.82»): cada una lleva dos
 *  decimales, así que el corte es determinista. */
function ganancias(texto: string, producto: string): Ganancias | null {
  const i = texto.search(/Resumen de ganancias/i);
  if (i < 0) return null;
  const esc = producto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(
    `^${esc}\\s*(\\d+\\.\\d{2})\\s*\\$\\s*([\\d,]+\\.\\d{2})\\s*\\$\\s*([\\d,]+\\.\\d{2})\\s*(\\d+\\.\\d{2})\\s*(\\d+\\.\\d{2})\\s*$`,
    'im',
  );
  const m = re.exec(texto.slice(i, i + 1500));
  if (!m) return null;
  return { tasa: num(m[1]), interes: num(m[2]), retencion: num(m[3]), gatNominal: num(m[4]), gatReal: num(m[5]) };
}

function periodo(texto: string): { inicio: string; fin: string } | null {
  const m = /Desde\s+(\d{1,2})\s+de\s+([A-Za-zé]+)\s+de\s+(\d{4})\s+hasta\s+(\d{1,2})\s+de\s+([A-Za-zé]+)\s+de\s+(\d{4})/i.exec(texto);
  if (!m) return null;
  const inicio = iso(m[1], m[2], m[3]);
  const fin = iso(m[4], m[5], m[6]);
  return inicio && fin ? { inicio, fin } : null;
}

/** Convierte bloques en movimientos: el lado sale de la diferencia de saldos. */
function aMovimientos(
  bs: Bloque[], saldoInicial: number | null, nombrar: (b: Bloque, sale: boolean) => string,
): MovimientoExtraido[] {
  const movs: MovimientoExtraido[] = [];
  let previo = saldoInicial;
  bs.forEach((b, orden) => {
    const imp = b.importe ?? 0;
    let sale: boolean | null = null;
    let advertencia = '';
    if (previo !== null && b.saldo !== null) {
      if (Math.abs(previo - imp - b.saldo) <= 0.011) sale = true;
      else if (Math.abs(previo + imp - b.saldo) <= 0.011) sale = false;
    }
    let duda = false;
    if (sale === null) {
      /* El saldo no lo dice: por el concepto, y se marca para revisar. */
      sale = !/recibida|recibido|inter[ée]s|dep[óo]sito|reembolso|devoluci/i.test(b.titulo);
      duda = true;
      advertencia = b.saldo === null
        ? 'El renglón no trae saldo: el lado se dedujo del concepto.'
        : `El saldo del banco (${f2(b.saldo)}) no sale del renglón anterior: revisa el lado.`;
    }
    const referencia = [
      ...b.detalle,
      ...(b.comision ? [`IVA ${f2(b.comision.iva)} · base ${f2(b.comision.base)}`] : []),
    ].join(' · ').slice(0, 500);
    movs.push({
      fecha: b.fecha,
      concepto: nombrar(b, sale).slice(0, 140),
      referencia,
      retiro: sale ? pesos(imp) : 0,
      deposito: sale ? 0 : pesos(imp),
      saldo: b.saldo,
      saldoCalculado: 0,
      advertencia,
      inferido: false,
      duda,
      orden,
      lineaOrigen: b.linea.slice(0, 300),
    });
    previo = b.saldo ?? (previo === null ? null : pesos(previo + (sale ? -imp : imp)));
  });
  let corriendo = saldoInicial ?? 0;
  for (const m of movs) { corriendo = pesos(corriendo - m.retiro + m.deposito); m.saldoCalculado = corriendo; }
  return movs;
}

const RX_INTERES = /Inter[ée]s\s+neto\s+pagado/i;
const escaparRx = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/* ══════════════════ EXTRACTOR ══════════════════ */

export function extraerRevolut(
  texto: string,
  opciones: { producto?: 'cuenta' | 'inversion' },
  avisos: string[],
): ResultadoExtraccion {
  const resumen = resumenDelSaldo(texto);
  const per = periodo(texto);

  /* Las dos secciones de movimientos y dónde acaban. */
  const iCuenta = texto.search(/Transacciones de la cuenta desde/i);
  const rxInv = /Transacciones de ((?!la cuenta)[^\n$]+?) del \d{1,2} de/i;
  const mInv = rxInv.exec(texto);
  const iInv = mInv ? mInv.index : -1;
  const iFin = (() => {
    const k = texto.search(/Resumen de los saldos y movimientos/i);
    return k >= 0 ? k : texto.length;
  })();
  const producto = (mInv?.[1] || 'Rendimientos Diarios').trim();

  const cuentaTxt = iCuenta >= 0 ? texto.slice(iCuenta, iInv > iCuenta ? iInv : iFin) : '';
  const invTxt = iInv >= 0 ? texto.slice(iInv, iFin) : '';

  /* ── LA CUENTA (banca digital) ── */
  const resCuenta = [...resumen.entries()].find(([k]) => /CUENTA/.test(k))?.[1] ?? null;
  const bCuenta = bloques(cuentaTxt);
  const movCuenta = aMovimientos(bCuenta, resCuenta?.inicial ?? null, (b, sale) => {
    /* Un traspaso con la inversión es cualquier renglón que la NOMBRE, salga o entre.
     * Al mandar dinero Revolut escribe «A MXN Rendimientos Diarios»; el regreso no
     * se ha visto en un estado real («De MXN …», «Desde …»), así que no se exige
     * ninguna palabra delante: el lado lo da el saldo, no el texto. */
    if (!RX_INTERES.test(b.titulo) && new RegExp(escaparRx(producto), 'i').test(b.titulo)) {
      return sale ? `Traspaso a la inversión ${producto}` : `Traspaso desde la inversión ${producto}`;
    }
    return b.titulo || 'Movimiento';
  });

  /* ── LA INVERSIÓN ── */
  const resInv = resumen.get(producto.toUpperCase()) ?? null;
  const bInv = bloques(invTxt);
  const movInv = aMovimientos(bInv, resInv?.inicial ?? null, (b, sale) => {
    if (RX_INTERES.test(b.titulo)) {
      /* El día que se devengó, en DD/MM/AAAA. El año a veces se va a otro renglón
       * («…del 2 dic $3.33$10,806.42»), así que sale del día y el mes del título y
       * el año de la fecha del pago (un interés del 31/12 pagado el 01/01 es del año
       * anterior). Si el título no lo dice, la fecha del pago. */
      const d = /del\s+(\d{1,2})\s+([A-Za-z]{3,4})\.?/i.exec(b.titulo);
      const mes = d ? MESES[d[2].toUpperCase()] : 0;
      let [a, m, dia] = b.fecha.split('-').map(Number);
      if (d && mes) {
        if (mes > m) a -= 1;
        m = mes;
        dia = Number(d[1]);
      }
      return `Rendimiento neto del ${String(dia).padStart(2, '0')}/${String(m).padStart(2, '0')}/${a}`;
    }
    return sale ? 'Retiro a la cuenta en pesos' : 'Aportación desde la cuenta en pesos';
  });

  const inversion = invTxt ? verificarInversion(producto, bInv, movInv, resInv, ganancias(texto, producto), per, movCuenta) : undefined;

  /* ── Lo que se carga: la cuenta o la inversión ── */
  const cargarInversion = opciones.producto === 'inversion' && !!inversion;

  /* ── REDONDEOS (cargos con IVA) y su CFDI: son de la cuenta, no de la inversión ── */
  const cargosConIva = cargarInversion ? null : redondeos(bCuenta, texto);
  if (cargosConIva?.cfdi && !cargosConIva.cfdi.cuadra) {
    avisos.push(
      `El CFDI de Revolut por los redondeos suma ${f2(cargosConIva.cfdi.total)} y los redondeos ` +
      `de la cuenta suman ${f2(cargosConIva.total)}: no casan.`);
  }
  if (cargosConIva?.cfdi && cargosConIva.cfdi.rfcReceptor === 'XAXX010101000') {
    avisos.push(
      'El CFDI de los redondeos en Revpoints está a nombre de PÚBLICO EN GENERAL ' +
      `(XAXX010101000, uso ${cargosConIva.cfdi.usoCfdi || 'S01'}): con él no se acredita el IVA ` +
      `(${f2(cargosConIva.iva)}). Para acreditarlo, el titular pide a Revolut la factura a su RFC.`);
  }

  /* ── El recuadro final del banco ──
   * «Resumen de los saldos y movimientos» trae su propio saldo inicial, depósitos,
   * cargos y saldo final. Si no cuadra consigo mismo se dice, y se usa el resumen por
   * producto, que es el que se verifica contra los movimientos. */
  const caja = /Resumen de los saldos y movimientos[\s\S]{0,600}/i.exec(texto)?.[0] ?? '';
  const val = (re: RegExp) => { const m = re.exec(caja); return m ? num(m[1]) * (m[0].includes('-$') ? -1 : 1) : null; };
  const cIni = val(/Saldo inicial\s*-?\$\s*([\d,]+\.\d{2})/i);
  const cDep = val(/Dep[óo]sitos\s*-?\$\s*([\d,]+\.\d{2})/i);
  const cRet = val(/Retiros de efectivo\s*-?\$\s*([\d,]+\.\d{2})/i);
  const cCom = val(/Comisiones\s*-?\$\s*([\d,]+\.\d{2})/i);
  const cOtr = val(/Otros cargos\s*-?\$\s*([\d,]+\.\d{2})/i);
  const cFin = val(/Saldo final\s*-?\$\s*([\d,]+\.\d{2})/i);
  if (cIni !== null && cDep !== null && cOtr !== null && cFin !== null) {
    const calc = pesos(cIni + cDep - Math.abs(cRet ?? 0) - Math.abs(cCom ?? 0) - Math.abs(cOtr));
    if (Math.abs(calc - cFin) > 0.02) {
      avisos.push(
        `El recuadro «Resumen de los saldos y movimientos» del banco no cuadra consigo mismo: ` +
        `${f2(cIni)} + ${f2(cDep)} − ${f2(Math.abs(cOtr))} = ${f2(calc)}, y declara ${f2(cFin)}. ` +
        'NEXO se guía por el resumen de cada producto, que sí cuadra con los movimientos.');
    }
  }

  if (opciones.producto === 'inversion' && !inversion) {
    avisos.push('La cuenta es de INVERSIÓN, pero este estado de Revolut no trae la sección de la inversión: se cargó la cuenta en pesos.');
  }
  const movimientos = cargarInversion ? movInv : movCuenta;
  const res = cargarInversion ? resInv : resCuenta;
  const nombre = cargarInversion ? producto : 'Cuenta en pesos';

  const totalRetiros = pesos(movimientos.reduce((a, m) => a + m.retiro, 0));
  const totalDepositos = pesos(movimientos.reduce((a, m) => a + m.deposito, 0));
  const saldoInicial = res?.inicial ?? null;
  const saldoFinal = res?.final ?? null;
  const finalCalculado = pesos((saldoInicial ?? 0) - totalRetiros + totalDepositos);
  let cuadra = saldoFinal !== null && Math.abs(finalCalculado - saldoFinal) <= 0.02;

  if (saldoInicial === null) avisos.push(`Revolut: no se encontró el saldo inicial de «${nombre}».`);
  if (saldoFinal !== null && !cuadra) {
    avisos.push(
      `NO CUADRA: «${nombre}» declara saldo final ${f2(saldoFinal)} y los movimientos dan ` +
      `${f2(finalCalculado)} (dif ${f2(pesos(saldoFinal - finalCalculado))}).`);
  }
  /* El resumen del saldo también trae el saliente y el entrante de cada producto. En la
   * inversión el banco cuenta el interés BRUTO como entrante y la retención como saliente,
   * mientras los renglones van netos: esa comparación la hace la verificación de abajo. */
  if (res && !cargarInversion) {
    if (Math.abs(res.saliente - totalRetiros) > 0.02 || Math.abs(res.entrante - totalDepositos) > 0.02) {
      cuadra = false;
      avisos.push(
        `Los totales de «${nombre}» no coinciden con el resumen del banco: salidas ${f2(totalRetiros)} ` +
        `vs ${f2(res.saliente)}, entradas ${f2(totalDepositos)} vs ${f2(res.entrante)}.`);
    }
  }
  if (cargarInversion && inversion && !inversion.cuadra) cuadra = false;

  if (!cargarInversion && inversion) {
    avisos.push(
      `Este estado trae también la inversión «${producto}» (saldo final ${f2(inversion.saldoFinal ?? 0)}, ` +
      `rendimientos netos del periodo ${f2(inversion.rendimientosNetos)}). Se cargó sólo la cuenta en pesos. ` +
      'Para llevar la inversión, da de alta en Tesorería una cuenta tipo «Inversión» y sube ahí el mismo PDF.');
  }
  if (movimientos.length === 0) avisos.push(`Revolut: no se reconoció ningún movimiento de «${nombre}».`);

  return {
    banco: 'Revolut',
    saldoInicial,
    saldoFinal,
    movimientos,
    totalRetiros,
    totalDepositos,
    conAdvertencia: movimientos.filter((m) => m.advertencia).length,
    inferidos: 0,
    cuadra,
    avisos,
    periodo: per,
    producto: cargarInversion ? 'inversion' : 'cuenta',
    inversion,
    cargosConIva: cargosConIva ?? undefined,
  };
}

/* ══════════════════ VERIFICACIÓN DE LA INVERSIÓN ══════════════════ */

function verificarInversion(
  producto: string,
  bs: Bloque[],
  movs: MovimientoExtraido[],
  res: ResumenProducto | null,
  g: Ganancias | null,
  per: { inicio: string; fin: string } | null,
  movCuenta: MovimientoExtraido[],
): InversionExtraida {
  const v: VerificacionInversion[] = [];
  const esInteres = (i: number) => RX_INTERES.test(bs[i]?.titulo || '');

  let rendimientosNetos = 0, aportaciones = 0, retiros = 0;
  const fechasInteres = new Set<string>();
  /* Interés recalculado: el del día se gana sobre el saldo que había antes de pagarlo. */
  let saldo = res?.inicial ?? null;
  let base360 = 0, base365 = 0, sumaSaldos = 0, dias = 0;
  movs.forEach((m, i) => {
    if (esInteres(i)) {
      rendimientosNetos += m.deposito - m.retiro;
      fechasInteres.add(m.fecha);
      if (saldo !== null && g) {
        base360 += saldo * (g.tasa / 100) / 360;
        base365 += saldo * (g.tasa / 100) / 365;
        sumaSaldos += saldo;
        dias++;
      }
    } else {
      aportaciones += m.deposito;
      retiros += m.retiro;
    }
    saldo = m.saldo ?? (saldo === null ? null : saldo - m.retiro + m.deposito);
  });
  rendimientosNetos = pesos(rendimientosNetos);
  aportaciones = pesos(aportaciones);
  retiros = pesos(retiros);

  /* 1. El arrastre de saldos cierra en el saldo final declarado. */
  const ini = res?.inicial ?? null;
  const fin = res?.final ?? null;
  if (ini !== null && fin !== null) {
    const calc = pesos(ini + aportaciones + rendimientosNetos - retiros);
    v.push({
      prueba: 'Saldo inicial + aportaciones + rendimientos − retiros = saldo final',
      ok: Math.abs(calc - fin) <= 0.02,
      detalle: `${f2(ini)} + ${f2(aportaciones)} + ${f2(rendimientosNetos)} − ${f2(retiros)} = ${f2(calc)}; el banco declara ${f2(fin)}`,
    });
  }

  /* 2. Cada renglón cuadra con el anterior. */
  const sueltos = movs.filter((m) => m.duda).length;
  v.push({
    prueba: 'Cada renglón cuadra con el saldo del anterior',
    ok: sueltos === 0,
    detalle: sueltos ? `${sueltos} renglón(es) con el lado deducido del concepto` : `${movs.length} renglones, todos cuadran`,
  });

  /* 3. Los rendimientos netos diarios = interés obtenido − retención. */
  if (g) {
    const neto = pesos(g.interes - g.retencion);
    v.push({
      prueba: 'Suma de rendimientos netos diarios = interés obtenido − retención',
      ok: Math.abs(neto - rendimientosNetos) <= 0.05,
      detalle: `${f2(rendimientosNetos)} pagados día por día; ${f2(g.interes)} − ${f2(g.retencion)} = ${f2(neto)}`,
    });
  }

  /* 4 y 5. El resumen del saldo cuenta el interés BRUTO como entrante y la retención
   * como saliente. */
  if (g && res) {
    const entra = pesos(aportaciones + g.interes);
    const sale = pesos(retiros + g.retencion);
    v.push({
      prueba: 'Entrante del resumen = aportaciones + interés bruto',
      ok: Math.abs(entra - res.entrante) <= 0.02,
      detalle: `${f2(aportaciones)} + ${f2(g.interes)} = ${f2(entra)}; el resumen dice ${f2(res.entrante)}`,
    });
    v.push({
      prueba: 'Saliente del resumen = retiros + retención de ISR',
      ok: Math.abs(sale - res.saliente) <= 0.02,
      detalle: `${f2(retiros)} + ${f2(g.retencion)} = ${f2(sale)}; el resumen dice ${f2(res.saliente)}`,
    });
  }

  /* 6. El interés recalculado con la tasa sobre el saldo de cada día. La base no se
   * supone: se prueba con 360 y 365 y se dice con cuál cuadra. */
  let brutoRecalculado: number | null = null;
  let baseDias: 360 | 365 | null = null;
  let retencionAnualImplicita: number | null = null;
  if (g && dias > 0) {
    const d360 = Math.abs(base360 - g.interes);
    const d365 = Math.abs(base365 - g.interes);
    baseDias = d360 <= d365 ? 360 : 365;
    brutoRecalculado = pesos(baseDias === 360 ? base360 : base365);
    const tolerancia = Math.max(0.05, g.interes * 0.002);
    v.push({
      prueba: `Interés recalculado: saldo de cada día × ${f2(g.tasa)} % ÷ ${baseDias}`,
      ok: Math.abs(brutoRecalculado - g.interes) <= tolerancia,
      detalle: `${f2(brutoRecalculado)} recalculado sobre ${dias} días; el banco declara ${f2(g.interes)}`,
    });
    const promedio = sumaSaldos / dias;
    if (promedio > 0) retencionAnualImplicita = Math.round((g.retencion / promedio) * (365 / dias) * 10000) / 100;
  }

  /* 7. Un rendimiento por cada día del periodo. */
  const diasSinRendimiento: string[] = [];
  if (per) {
    for (let d = new Date(`${per.inicio}T00:00:00Z`); d <= new Date(`${per.fin}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
      const k = d.toISOString().slice(0, 10);
      if (!fechasInteres.has(k)) diasSinRendimiento.push(k);
    }
    v.push({
      prueba: 'Un rendimiento pagado por cada día del periodo',
      ok: diasSinRendimiento.length === 0,
      detalle: diasSinRendimiento.length
        ? `faltan ${diasSinRendimiento.length} día(s): ${diasSinRendimiento.slice(0, 5).join(', ')}${diasSinRendimiento.length > 5 ? '…' : ''}`
        : `${fechasInteres.size} días con rendimiento`,
    });
  }

  /* 8. Los traspasos de la cuenta casan con los de la inversión, día por día. */
  if (movCuenta.length) {
    const deCuenta = new Map<string, number>();
    const deInv = new Map<string, number>();
    const suma = (mp: Map<string, number>, k: string, n: number) => mp.set(k, pesos((mp.get(k) || 0) + n));
    for (const m of movCuenta) {
      if (!/inversi[óo]n/i.test(m.concepto)) continue;
      suma(deCuenta, m.fecha, m.retiro - m.deposito);
    }
    movs.forEach((m, i) => { if (!esInteres(i)) suma(deInv, m.fecha, m.deposito - m.retiro); });
    const fechas = new Set([...deCuenta.keys(), ...deInv.keys()]);
    const descasados = [...fechas].filter((k) => Math.abs((deCuenta.get(k) || 0) - (deInv.get(k) || 0)) > 0.005);
    const total = pesos([...deCuenta.values()].reduce((a, n) => a + n, 0));
    v.push({
      prueba: 'Los traspasos de la cuenta en pesos casan con la inversión, día por día',
      ok: descasados.length === 0,
      detalle: descasados.length
        ? `no casan: ${descasados.sort().slice(0, 5).join(', ')}`
        : `${fechas.size} día(s), ${f2(total)} en total`,
    });
  }

  return {
    producto,
    saldoInicial: ini,
    saldoFinal: fin,
    movimientos: movs,
    rendimientosNetos,
    diasConRendimiento: fechasInteres.size,
    diasSinRendimiento,
    aportaciones,
    retiros,
    tasaAnualBruta: g?.tasa ?? null,
    interesBruto: g?.interes ?? null,
    retencion: g?.retencion ?? null,
    gatNominal: g?.gatNominal ?? null,
    gatReal: g?.gatReal ?? null,
    brutoRecalculado,
    baseDias,
    retencionAnualImplicita,
    verificaciones: v,
    cuadra: v.every((x) => x.ok),
  };
}

/* ══════════════════ REDONDEOS EN REVPOINTS ══════════════════ */

function redondeos(bs: Bloque[], texto: string): CargosConIva | null {
  const rs = bs.filter((b) => /Redondeo\s+en\s+Revpoints/i.test(b.titulo));
  if (!rs.length) return null;
  const total = pesos(rs.reduce((a, b) => a + (b.importe ?? 0), 0));
  const iva = pesos(rs.reduce((a, b) => a + (b.comision?.iva ?? 0), 0));
  const base = pesos(rs.reduce((a, b) => a + (b.comision?.base ?? (b.importe ?? 0)), 0));

  /* El CFDI que Revolut adjunta al final del PDF. */
  let cfdi: CargosConIva['cfdi'] = null;
  const uuid = /FOLIO\s*FISCAL:\s*([0-9a-fA-F-]{36})/.exec(texto)?.[1];
  const sub = /^SUBTOTAL\s*([\d,]+\.\d{2})\s*$/im.exec(texto)?.[1];
  const tras = /^IMPUESTOS\s*FEDERALES\s*TRASLADADOS\s*([\d,]+\.\d{2})\s*$/im.exec(texto)?.[1];
  const tot = /^TOTAL\s*([\d,]+\.\d{2})\s*$/im.exec(texto)?.[1];
  if (uuid && tot) {
    const t = num(tot);
    const i = tras ? num(tras) : 0;
    cfdi = {
      uuid: uuid.toUpperCase(),
      rfcReceptor: /R\.F\.C\.:\s*([A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3})/.exec(texto)?.[1] || '',
      usoCfdi: /USO\s*DE\s*CFDI:\s*([A-Z]\d{2})/.exec(texto)?.[1] || '',
      subtotal: sub ? num(sub) : pesos(t - i),
      iva: i,
      total: t,
      cuadra: Math.abs(t - total) <= 0.01 && Math.abs(i - iva) <= 0.01,
    };
  }
  return { concepto: 'Redondeo en Revpoints', veces: rs.length, total, base, iva, cfdi };
}
