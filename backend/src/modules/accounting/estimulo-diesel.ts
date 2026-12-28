/**
 * estimulo-diesel — reglas PURAS del acreditamiento del IEPS del diesel
 * (LIF 2026 y LIF 2027, art. 20, apartado A, fracciones I, II num. 1 y IV).
 *
 * Fuentes (leidas el 27/12/2026):
 *  - LIF 2027, DOF 13/11/2026, art. 20-A (Camara de Diputados, LIF_2027.pdf p. 23-27).
 *  - LIF 2026, DOF 07/11/2025, art. 20-A: el texto de las fr. I, II y IV es igual al de 2027.
 *  - Decreto DOF 27/12/2016, art. Primero: «El estimulo fiscal se aplicara en forma
 *    directa sobre las cuotas que correspondan, a efecto de disminuir estas ultimas».
 *    Por eso la cuota «con los ajustes que correspondan, vigente en el momento» de la
 *    LIF es la CUOTA DISMINUIDA del acuerdo semanal de la SHCP vigente en la fecha.
 *  - RMF 2026, regla 9.1.6: aviso 2/LIF (transporte) o 3/LIF (maquinaria) dentro de
 *    los 15 dias siguientes a la primera declaracion en que se aplique.
 *  - LISR art. 113-I, ultimo parrafo (RESICO persona fisica): «no podran aplicar
 *    conjuntamente otros tratamientos fiscales que otorguen beneficios o estimulos».
 *
 * Aqui no hay base de datos: todo se prueba con numeros a mano.
 */

export type Destino = 'TRANSPORTE' | 'MAQUINARIA' | 'NO_APLICA';
export type Estado = 'PROCEDE' | 'NO_PROCEDE' | 'REVISAR' | 'EXCLUIDO';

/* ── Parametros por ejercicio (cada uno con su fuente) ─────────────────── */

export interface ParametrosDiesel {
  /** Tope de ingresos totales anuales para maquinaria (fr. I). */
  topeIngresosMaquinaria: string;
  fuente: string;
}
export const PARAMETROS: Record<number, ParametrosDiesel> = {
  2026: { topeIngresosMaquinaria: '60000000', fuente: 'LIF 2026, art. 20, apartado A (DOF 07/11/2025)' },
  2027: { topeIngresosMaquinaria: '60000000', fuente: 'LIF 2027, art. 20, apartado A (DOF 13/11/2026)' },
};
export const parametrosDe = (anio: number): ParametrosDiesel | null => PARAMETROS[anio] || null;

/* ── Regimen fiscal ────────────────────────────────────────────────────── */

export interface Aplicacion { aplica: boolean; razon: string }

/**
 * ¿El regimen de la empresa puede aplicar el estimulo? Se acredita «contra el ISR
 * causado en el ejercicio», asi que hace falta un regimen con ISR propio y con
 * actividad que use el diesel (transporte o maquinaria).
 * RESICO comparte la clave 626 para fisicas y morales: se distingue por el RFC
 * (12 caracteres = moral, 13 = fisica).
 */
export function aplicaRegimen(regimen: string, rfc: string): Aplicacion {
  const r = String(regimen || '').trim();
  const moral = String(rfc || '').trim().length === 12;
  switch (r) {
    case '601': return { aplica: true, razon: 'General de Ley Personas Morales (Título II LISR).' };
    case '623': return { aplica: true, razon: 'Opcional para Grupos de Sociedades (Título II LISR).' };
    case '624': return { aplica: true, razon: 'Coordinados (autotransporte, arts. 72-73 LISR).' };
    case '622': return { aplica: true, razon: 'Actividades agrícolas, ganaderas, silvícolas y pesqueras (art. 74 LISR). Para el diésel de transporte o maquinaria; el factor agropecuario (fr. II num. 2) no está en esta versión.' };
    case '612': return { aplica: true, razon: 'Personas Físicas con Actividades Empresariales y Profesionales (Título IV, Cap. II, Sección I LISR).' };
    case '620': return { aplica: true, razon: 'Sociedades Cooperativas de Producción (Título VII LISR): causa ISR del ejercicio.' };
    case '626':
      return moral
        ? { aplica: true, razon: 'RESICO Personas Morales (Título VII, Cap. XII LISR): la ley no le prohíbe estímulos.' }
        : { aplica: false, razon: 'RESICO Personas Físicas: el art. 113-I LISR prohíbe aplicar otros tratamientos que otorguen beneficios o estímulos.' };
    case '':  return { aplica: false, razon: 'La empresa no tiene régimen fiscal capturado (Datos de mi empresa).' };
    case '603': return { aplica: false, razon: 'Personas Morales con Fines no Lucrativos: por regla general no causan ISR contra el cual acreditar.' };
    default:  return { aplica: false, razon: `El régimen ${r} no tiene actividad empresarial con ISR propio del ejercicio contra el cual acreditar.` };
  }
}

/* ── Formas de pago (fr. IV) ───────────────────────────────────────────── */

/**
 * LIF 20-A-IV: el pago a distribuidores o estaciones debe hacerse con monedero
 * electronico autorizado por el SAT, tarjeta de credito, debito o de servicios a
 * nombre del contribuyente, cheque nominativo o transferencia. c_FormaPago:
 * 02 cheque nominativo, 03 transferencia, 04 credito, 05 monedero electronico,
 * 28 debito, 29 servicios. 01 = efectivo (no procede). Cualquier otra: revisar.
 */
export const FORMAS_PERMITIDAS = new Set(['02', '03', '04', '05', '28', '29']);
export const NOMBRE_FORMA: Record<string, string> = {
  '01': 'Efectivo', '02': 'Cheque nominativo', '03': 'Transferencia', '04': 'Tarjeta de crédito',
  '05': 'Monedero electrónico', '06': 'Dinero electrónico', '08': 'Vales de despensa',
  '28': 'Tarjeta de débito', '29': 'Tarjeta de servicios', '30': 'Aplicación de anticipos', '99': 'Por definir',
};

export function evaluarFormas(formas: string[]): { estado: 'OK' | 'NO_PROCEDE' | 'REVISAR'; motivo?: string } {
  const fs = [...new Set(formas.filter(Boolean))];
  if (!fs.length) return { estado: 'REVISAR', motivo: 'No se pudo saber con qué se pagó (PPD sin complemento de pago en la bóveda).' };
  if (fs.includes('01')) return { estado: 'NO_PROCEDE', motivo: 'Pagado en efectivo: la fr. IV exige monedero, tarjeta, cheque nominativo o transferencia.' };
  const otras = fs.filter((f) => !FORMAS_PERMITIDAS.has(f));
  if (otras.length) return { estado: 'REVISAR', motivo: `Forma de pago ${otras.map((f) => `${f} (${NOMBRE_FORMA[f] || 'otra'})`).join(', ')}: no está en la lista de la fr. IV.` };
  return { estado: 'OK' };
}

/* ── XML ───────────────────────────────────────────────────────────────── */

const attr = (tag: string, n: string): string => {
  const m = new RegExp(`\\s${n}="([^"]*)"`).exec(tag);
  return m ? m[1] : '';
};

export interface ConceptoXml {
  indice: number; clave: string; descripcion: string; cantidad: string; claveUnidad: string;
  unidad: string; valorUnitario: string; importe: string; descuento: string; pedimento: string;
}

/** Conceptos del CFDI con cantidad, unidad y pedimento (si lo trae). */
export function conceptosDiesel(xml: string): ConceptoXml[] {
  const out: ConceptoXml[] = [];
  const re = /<((?:\w+:)?)Concepto\b([^>]*?)(\/>|>([\s\S]*?)<\/\1Concepto>)/g;
  let m: RegExpExecArray | null; let i = 0;
  while ((m = re.exec(xml))) {
    const tag = `<Concepto ${m[2]}>`;
    const cuerpo = m[4] || '';
    const ped = /<(?:\w+:)?InformacionAduanera\b[^>]*\sNumeroPedimento="([^"]*)"/.exec(cuerpo);
    out.push({
      indice: i++, clave: attr(tag, 'ClaveProdServ'), descripcion: attr(tag, 'Descripcion'),
      cantidad: attr(tag, 'Cantidad'), claveUnidad: attr(tag, 'ClaveUnidad'), unidad: attr(tag, 'Unidad'),
      valorUnitario: attr(tag, 'ValorUnitario'), importe: attr(tag, 'Importe'), descuento: attr(tag, 'Descuento'),
      pedimento: ped ? ped[1] : '',
    });
  }
  return out;
}

export function comprobanteDe(xml: string): { formaPago: string; metodoPago: string; fecha: string } {
  const m = /<(?:\w+:)?Comprobante\b[^>]*>/.exec(xml);
  const t = m ? m[0] : '';
  return { formaPago: attr(t, 'FormaPago'), metodoPago: attr(t, 'MetodoPago'), fecha: attr(t, 'Fecha') };
}

/** Formas de pago de un complemento de pago que liquida `uuid`. */
export function formasDeComplemento(xml: string, uuid: string): string[] {
  const out: string[] = [];
  const re = /<((?:\w+:)?)Pago\b([^>]*?)>([\s\S]*?)<\/\1Pago>/g;
  let m: RegExpExecArray | null;
  const u = uuid.toUpperCase();
  while ((m = re.exec(xml))) {
    if (m[3].toUpperCase().includes(`IDDOCUMENTO="${u}"`)) out.push(attr(` ${m[2]}`, 'FormaDePagoP'));
  }
  return out;
}

/* ── Aritmetica exacta ─────────────────────────────────────────────────── */

const ESC = 6; const F = 10n ** BigInt(ESC);
export function aEntero(v: string): bigint {
  const s = String(v ?? '').trim();
  const m = /^(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) throw new Error(`No es un número: «${v}»`);
  const fr = (m[2] || '').padEnd(ESC, '0');
  if (fr.length > ESC && /[1-9]/.test(fr.slice(ESC))) throw new Error(`Más de ${ESC} decimales: «${v}»`);
  return BigInt(m[1]) * F + BigInt(fr.slice(0, ESC));
}
export function aTexto(n: bigint, dec: number): string {
  const d = 10n ** BigInt(ESC - dec);
  const a = (n + d / 2n) / d;
  const f = 10n ** BigInt(dec);
  return dec ? `${a / f}.${(a % f).toString().padStart(dec, '0')}` : `${a / f}`;
}
/** litros × cuota, redondeado UNA sola vez a centavos (mitad hacia arriba). */
export function montoAcreditable(litros: string, cuota: string): string {
  const p = aEntero(litros) * aEntero(cuota);          // escala 12
  const d = 10n ** BigInt(2 * ESC - 2);
  const c = (p + d / 2n) / d;
  return `${c / 100n}.${(c % 100n).toString().padStart(2, '0')}`;
}
export function sumar(xs: string[]): string {
  return aTexto(xs.reduce((a, x) => a + aEntero(x || '0'), 0n), 2);
}

/* ── Evaluacion de un renglon ──────────────────────────────────────────── */

export interface Entrada {
  esBiodiesel: boolean;
  claveUnidad: string;
  cantidad: string;
  destino: Destino;
  formas: string[];                 // del comprobante (PUE) o de sus complementos (PPD)
  cuotaDisminuida: string | null;   // del acuerdo aprobado vigente en la fecha
  acuerdosEnFecha: number;          // cuantos acuerdos aprobados cubren la fecha
  parteRelacionada: boolean;
  regimenAplica: boolean;
  maquinariaSobreTope: boolean;     // ingresos del ejercicio >= tope de la fr. I
}
export interface Resultado { estado: Estado; motivo: string; monto: string; litros: string }

export function evaluarRenglon(e: Entrada): Resultado {
  const base = { monto: '0.00', litros: e.cantidad };
  if (e.destino === 'NO_APLICA') return { ...base, estado: 'EXCLUIDO', motivo: 'Marcado como «no aplica» (no se usó en transporte ni en maquinaria).' };
  if (!e.regimenAplica) return { ...base, estado: 'NO_PROCEDE', motivo: 'El régimen fiscal de la empresa no permite aplicar el estímulo.' };
  if (e.parteRelacionada) return { ...base, estado: 'NO_PROCEDE', motivo: 'Parte relacionada (art. 179 LISR): la fr. I y la fr. IV la excluyen.' };
  if (e.esBiodiesel) return { ...base, estado: 'REVISAR', motivo: 'Biodiésel o mezcla: la cuota depende de la proporción de cada combustible y exige pedimento; se calcula a mano.' };
  if (e.claveUnidad.toUpperCase() !== 'LTR') return { ...base, estado: 'REVISAR', motivo: `La unidad del concepto es «${e.claveUnidad || '—'}», no litros (LTR).` };
  let litrosOk = true;
  try { aEntero(e.cantidad); } catch { litrosOk = false; }
  if (!litrosOk) return { ...base, estado: 'REVISAR', motivo: `La cantidad «${e.cantidad}» no es un número de litros válido.` };
  if (e.destino === 'MAQUINARIA' && e.maquinariaSobreTope) {
    return { ...base, estado: 'REVISAR', motivo: 'Maquinaria: los ingresos del ejercicio (según los CFDI emitidos) llegan al tope de 60 millones de la fr. I.' };
  }
  if (e.destino === 'TRANSPORTE') {
    const f = evaluarFormas(e.formas);
    if (f.estado !== 'OK') return { ...base, estado: f.estado, motivo: f.motivo! };
  }
  if (e.acuerdosEnFecha > 1) return { ...base, estado: 'REVISAR', motivo: 'Hay más de un acuerdo aprobado para la fecha: avisa a Super Admin.' };
  if (!e.cuotaDisminuida) return { ...base, estado: 'REVISAR', motivo: 'No hay acuerdo semanal APROBADO que cubra la fecha (Super Admin → Estímulos a combustibles).' };
  return { ...base, estado: 'PROCEDE', motivo: '', monto: montoAcreditable(e.cantidad, e.cuotaDisminuida) };
}

/* ══ CASETAS (fr. V) ═══════════════════════════════════════════════════════
 * LIF 2026 y 2027, art. 20, apartado A, fr. V: quien se dedique EXCLUSIVAMENTE al
 * transporte terrestre publico o privado de carga o pasaje (o turistico), con
 * ingresos totales anuales menores al tope del año (sin venta de activo fijo),
 * acredita hasta el 50 % de lo pagado en la Red Nacional de Autopistas de Cuota,
 * contra el ISR causado del mismo ejercicio. No aplica a personas morales partes
 * relacionadas (art. 179 LISR).
 * RMF 2026, regla 9.1.8: pago con TAG u otro sistema electronico de pago (III);
 * monto = importe pagado SIN IVA x 0.5, para toda la red (IV); aviso en marzo del
 * año siguiente con el inventario de vehiculos (I); bitacora de viaje que cuadre
 * con el estado de cuenta del TAG (II).
 */
export interface ParametrosCasetas { topeIngresos: string; factor: string; fuenteTope: string; fuenteFactor: string }
export const PARAMETROS_CASETAS: Record<number, ParametrosCasetas> = {
  2026: { topeIngresos: '300000000', factor: '0.5', fuenteTope: 'LIF 2026, art. 20, apartado A, fr. V (DOF 07/11/2025)', fuenteFactor: 'RMF 2026, regla 9.1.8, fr. IV' },
  2027: { topeIngresos: '250000000', factor: '0.5', fuenteTope: 'LIF 2027, art. 20, apartado A, fr. V (DOF 13/11/2026)', fuenteFactor: 'RMF 2026, regla 9.1.8, fr. IV (la RMF 2027 aún no se publicaba)' },
};
export const parametrosCasetasDe = (anio: number): ParametrosCasetas | null => PARAMETROS_CASETAS[anio] || null;

/** Pago electronico (regla 9.1.8-III): transferencia, tarjetas, monedero, dinero electronico. */
export const FORMAS_ELECTRONICAS = new Set(['03', '04', '05', '06', '28', '29']);
export function evaluarFormasCaseta(formas: string[]): { estado: 'OK' | 'NO_PROCEDE' | 'REVISAR'; motivo?: string } {
  const fs = [...new Set(formas.filter(Boolean))];
  if (!fs.length) return { estado: 'REVISAR', motivo: 'No se pudo saber con qué se pagó (PPD sin complemento de pago en la bóveda).' };
  if (fs.includes('01')) return { estado: 'NO_PROCEDE', motivo: 'Pagado en efectivo: la regla 9.1.8 exige TAG u otro sistema electrónico de pago.' };
  const otras = fs.filter((f) => !FORMAS_ELECTRONICAS.has(f));
  if (otras.length) return { estado: 'REVISAR', motivo: `Forma de pago ${otras.map((f) => `${f} (${NOMBRE_FORMA[f] || 'otra'})`).join(', ')}: no es TAG ni medio electrónico.` };
  return { estado: 'OK' };
}

/** a − b, exacto, en texto con 2 decimales; null si no son numeros validos o da negativo. */
export function restaImporte(a: string, b: string): string | null {
  try {
    const r = aEntero(a || '0') - aEntero(b || '0');
    return r < 0n ? null : aTexto(r, 2);
  } catch { return null; }
}
/** base × factor, redondeado una vez a centavos (mitad hacia arriba). */
export const montoCaseta = (base: string, factor: string) => montoAcreditable(base, factor);

export interface EntradaCaseta {
  destino: Destino; moneda: string; importe: string; descuento: string; formas: string[];
  regimenAplica: boolean; parteRelacionada: boolean; transporteExclusivo: boolean | null;
  sobreTope: boolean; factor: string | null;
}
export interface ResultadoCaseta { estado: Estado; motivo: string; base: string; monto: string }

export function evaluarCaseta(e: EntradaCaseta): ResultadoCaseta {
  const base = restaImporte(e.importe, e.descuento);
  const r = (estado: Estado, motivo: string): ResultadoCaseta => ({ estado, motivo, base: base || '0.00', monto: '0.00' });
  if (e.destino !== 'TRANSPORTE') return r('EXCLUIDO', 'Marcado como «no aplica» (no se usó en el transporte).');
  if (!e.regimenAplica) return r('NO_PROCEDE', 'El régimen fiscal de la empresa no permite aplicar el estímulo.');
  if (e.parteRelacionada) return r('NO_PROCEDE', 'Parte relacionada (art. 179 LISR): la fr. V la excluye.');
  if (e.transporteExclusivo === false) return r('NO_PROCEDE', 'La empresa no se dedica exclusivamente al transporte terrestre: la fr. V no le aplica.');
  if (e.transporteExclusivo === null) return r('REVISAR', 'Falta indicar si la empresa se dedica exclusivamente al transporte terrestre (casilla arriba).');
  if (!e.factor) return r('REVISAR', 'No hay parámetros verificados para este ejercicio.');
  if (e.sobreTope) return r('REVISAR', 'Los ingresos del ejercicio (según los CFDI emitidos) llegan al tope de la fr. V; revisa si incluyen venta de activo fijo.');
  if (String(e.moneda || 'MXN').toUpperCase() !== 'MXN') return r('REVISAR', `El CFDI viene en ${e.moneda}: el peaje se paga en pesos; revísalo a mano.`);
  if (base === null) return r('REVISAR', `El importe «${e.importe}» o el descuento «${e.descuento}» no son válidos.`);
  const f = evaluarFormasCaseta(e.formas);
  if (f.estado !== 'OK') return r(f.estado, f.motivo!);
  return { estado: 'PROCEDE', motivo: '', base, monto: montoCaseta(base, e.factor) };
}
