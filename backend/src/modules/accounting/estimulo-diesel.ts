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
 *  - RMF 2026 y 2027, regla 9.1.6: aviso 2/LIF (transporte) o 3/LIF (maquinaria) dentro de
 *    los 15 dias siguientes a la primera declaracion en que se aplique.
 *  - LISR art. 113-I, ultimo parrafo (RESICO persona fisica): «no podran aplicar
 *    conjuntamente otros tratamientos fiscales que otorguen beneficios o estimulos».
 *
 * Aqui no hay base de datos: todo se prueba con numeros a mano.
 */

export type Destino = 'TRANSPORTE' | 'MAQUINARIA' | 'AGROPECUARIO' | 'MARINO' | 'NO_APLICA';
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

/**
 * Resoluciones Misceláneas ya cotejadas para el Título 9 (estímulos de la LIF).
 * La RMF 2027 (DOF 29/12/2026) conserva el número y el texto de las reglas que
 * usa NEXO: 9.1.2 (marino: aviso al 31 de marzo de 2027 o 30 días tras la
 * adquisición, informe trimestral), 9.1.3 (leyenda de la tarjeta inteligente,
 * ahora citando el art. 20, apartado A, fr. I y III de la LIF), 9.1.4 (concepto
 * de la anual), 9.1.5 (devolución por FED; Anexo 5, apartado C: 20 y 200 UMA
 * anuales de 2026 = 855,892.80 y 8,558,928.00), 9.1.6 (avisos 2/LIF y 3/LIF) y
 * 9.1.8 (casetas: aviso en marzo, bitácora, pago electrónico, factor 0.5).
 * Un año que no esté aquí sigue con las reglas del último publicado y se avisa.
 */
export const RMF_TITULO9: Record<number, string> = {
  2026: 'RMF 2026 (DOF 28/12/2025)',
  2027: 'RMF 2027 (DOF 29/12/2026)',
};
export const rmfPublicada = (anio: number): boolean => !!RMF_TITULO9[anio];
/** Aviso para un ejercicio cuya RMF aún no se registra en NEXO; null si ya está. */
export function avisoRmfPendiente(anio: number, reglas: string): string | null {
  if (rmfPublicada(anio)) return null;
  const ultimo = Math.max(...Object.keys(RMF_TITULO9).map(Number).filter((a) => a < anio));
  if (!Number.isFinite(ultimo)) return `No hay RMF registrada para ${anio}: revisa ${reglas} en la publicación oficial.`;
  return `La RMF ${anio} no está registrada en NEXO: ${reglas} se tomaron de la ${RMF_TITULO9[ultimo]}. Cotejar cuando se publique.`;
}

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
    case '622': return { aplica: true, razon: 'Actividades agrícolas, ganaderas, silvícolas y pesqueras (art. 74 LISR): diésel de transporte, de maquinaria o agropecuario con factor (fr. II num. 2); como persona moral puede pedir la devolución (fr. III).' };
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
  /** IVA trasladado del concepto (Impuesto 002), suma exacta en texto. '' si no se pudo leer. */
  iva: string;
  /** El concepto traslada IEPS (Impuesto 003) por separado. */
  iepsDesglosado: boolean;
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
    // Sólo los Traslado del concepto («Traslados» no casa por el \b).
    let iva = 0n; let ivaOk = true; let ieps = false;
    for (const t of cuerpo.match(/<(?:\w+:)?Traslado\b[^>]*>/g) || []) {
      const imp = attr(t, 'Impuesto');
      if (imp === '003') ieps = true;
      if (imp === '002' && attr(t, 'Importe')) { try { iva += aEntero(attr(t, 'Importe')); } catch { ivaOk = false; } }
    }
    out.push({
      indice: i++, clave: attr(tag, 'ClaveProdServ'), descripcion: attr(tag, 'Descripcion'),
      cantidad: attr(tag, 'Cantidad'), claveUnidad: attr(tag, 'ClaveUnidad'), unidad: attr(tag, 'Unidad'),
      valorUnitario: attr(tag, 'ValorUnitario'), importe: attr(tag, 'Importe'), descuento: attr(tag, 'Descuento'),
      pedimento: ped ? ped[1] : '',
      iva: ivaOk ? aTexto(iva, 6) : '', iepsDesglosado: ieps,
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
  /** Sólo MARINO: el renglón ya está cargado a una embarcación registrada (regla 9.1.2-III). */
  embarcacionAsignada?: boolean;
}
export interface Resultado { estado: Estado; motivo: string; monto: string; litros: string }

export function evaluarRenglon(e: Entrada): Resultado {
  const base = { monto: '0.00', litros: e.cantidad };
  if (e.destino === 'NO_APLICA') return { ...base, estado: 'EXCLUIDO', motivo: 'Marcado como «no aplica» (no se usó en transporte ni en maquinaria).' };
  if (e.destino === 'AGROPECUARIO') return { ...base, estado: 'EXCLUIDO', motivo: 'Agropecuario: se calcula con el factor de la fr. II num. 2 en la sub-pestaña «Agropecuario».' };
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
  /* Vehículos marinos: LIF 20-A fr. I, segundo párrafo. Mismo cálculo y mismo tope
   * de ingresos que la maquinaria (es la misma fracción); la regla 9.1.2 pide además
   * el aviso de embarcaciones y un informe trimestral POR EMBARCACIÓN, así que sin
   * embarcación no hay a qué informe cargarlo. */
  if (e.destino === 'MARINO' && e.maquinariaSobreTope) {
    return { ...base, estado: 'REVISAR', motivo: 'Vehículos marinos (fr. I): los ingresos del ejercicio (según los CFDI emitidos) llegan al tope de 60 millones.' };
  }
  if (e.destino === 'MARINO' && !e.embarcacionAsignada) {
    return { ...base, estado: 'REVISAR', motivo: 'Vehículos marinos: carga el renglón a una embarcación registrada; el informe trimestral es por embarcación (RMF 2026 y 2027, regla 9.1.2-III).' };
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
 * RMF 2026 y 2027, regla 9.1.8: pago con TAG u otro sistema electronico de pago (III);
 * monto = importe pagado SIN IVA x 0.5, para toda la red (IV); aviso en marzo del
 * año siguiente con el inventario de vehiculos (I); bitacora de viaje que cuadre
 * con el estado de cuenta del TAG (II).
 */
export interface ParametrosCasetas { topeIngresos: string; factor: string; fuenteTope: string; fuenteFactor: string }
export const PARAMETROS_CASETAS: Record<number, ParametrosCasetas> = {
  2026: { topeIngresos: '300000000', factor: '0.5', fuenteTope: 'LIF 2026, art. 20, apartado A, fr. V (DOF 07/11/2025)', fuenteFactor: 'RMF 2026, regla 9.1.8, fr. IV' },
  2027: { topeIngresos: '250000000', factor: '0.5', fuenteTope: 'LIF 2027, art. 20, apartado A, fr. V (DOF 13/11/2026)', fuenteFactor: 'RMF 2027, regla 9.1.8, fr. IV (DOF 29/12/2026)' },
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

/* ══ DIESEL AGROPECUARIO (fr. II num. 2 y fr. III) ═══════════════════════
 * LIF 2026 y 2027, art. 20, apartado A:
 *  - fr. I: actividad empresarial, ingresos del año menores a 60 millones, diesel
 *    DEDUCIBLE, usado sólo en maquinaria (no vehiculos); no partes relacionadas.
 *  - fr. II num. 2: quien se dedique EXCLUSIVAMENTE a actividades agropecuarias o
 *    silvicolas (art. 74 LISR, parrafo sexto) acredita, en lugar de litros x cuota,
 *    «el precio consignado en el comprobante [...] incluido el impuesto al valor
 *    agregado, por el factor de 0.355», sin considerar el IEPS del art. 2o.-A
 *    incluido en el precio. Contra el ISR causado del mismo ejercicio.
 *  - fr. III: la persona moral del art. 74 puede pedir DEVOLUCION en lugar de
 *    acreditar: ingresos del año anterior hasta 20 UMA anuales por socio (maximo
 *    200), hasta 1,495.39 mensuales por socio (maximo 14,947.81), solicitud
 *    trimestral, vigencia de un año desde la compra, registro de consumo mensual.
 *  - fr. III, ultimo parrafo: no aplica al diesel usado en autotransporte.
 * RMF 2026 y 2027: regla 9.1.3 (leyenda de la tarjeta inteligente: ese monto no cuenta),
 * 9.1.4 (concepto en la declaracion anual), 9.1.5 (devolucion por FED).
 */
export interface ParametrosAgro {
  factor: string; cuota2A: string; topeIngresos: string;
  devolucionPorSocio: string; devolucionMaxima: string; umaAnio: number;
  fuenteFactor: string; fuenteCuota2A: string; fuenteDevolucion: string;
}
export const PARAMETROS_AGRO: Record<number, ParametrosAgro> = {
  2026: {
    factor: '0.355', cuota2A: '0.490817', topeIngresos: '60000000',
    devolucionPorSocio: '1495.39', devolucionMaxima: '14947.81', umaAnio: 2025,
    fuenteFactor: 'LIF 2026, art. 20, apartado A, fr. II, num. 2 (DOF 07/11/2025)',
    fuenteCuota2A: 'Acuerdo de cuotas del IEPS para 2026, art. Cuarto (DOF 22/12/2025): diésel 49.0817 centavos por litro (LIEPS art. 2o.-A)',
    fuenteDevolucion: 'LIF 2026, art. 20, apartado A, fr. III (UMA de 2025)',
  },
  2027: {
    factor: '0.355', cuota2A: '0.509811', topeIngresos: '60000000',
    devolucionPorSocio: '1495.39', devolucionMaxima: '14947.81', umaAnio: 2026,
    fuenteFactor: 'LIF 2027, art. 20, apartado A, fr. II, num. 2 (DOF 13/11/2026)',
    fuenteCuota2A: 'Acuerdo de cuotas del IEPS para 2027, art. Quinto (DOF 22/12/2026): diésel 50.9811 centavos por litro (LIEPS art. 2o.-A)',
    fuenteDevolucion: 'LIF 2027, art. 20, apartado A, fr. III (UMA de 2026); RMF 2027, Anexo 5, apartado C: 20 UMA anuales = 855,892.80 y 200 = 8,558,928.00',
  },
};
export const parametrosAgroDe = (anio: number): ParametrosAgro | null => PARAMETROS_AGRO[anio] || null;

/** RMF 2026 y 2027, regla 9.1.3-II: leyenda del CFDI pagado con tarjeta inteligente. */
export function traeLeyendaTarjeta(xml: string): boolean {
  const t = String(xml || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => { const n = parseInt(h, 16); return n <= 0x10ffff ? String.fromCodePoint(n) : ''; })
    .replace(/&#(\d+);/g, (_, d) => { const n = Number(d); return n <= 0x10ffff ? String.fromCodePoint(n) : ''; })
    .replace(/&aacute;/gi, 'á').replace(/&iacute;/gi, 'í');
  return /regla\s+9\.1\.3/i.test(t) || /no\s+deber[aá]\s+considerarse\s+para\s+el\s+c[aá]lculo\s+del\s+est[ií]mulo/i.test(t);
}

/**
 * La fr. I exige que el diesel sea deducible. LISR art. 27-III: el combustible de
 * vehiculos, y todo pago de mas de $2,000, se deduce sólo pagado con cheque
 * nominativo, tarjeta, monedero o transferencia. Efectivo u otra forma: revisar.
 */
export function evaluarFormasAgro(formas: string[]): { estado: 'OK' | 'REVISAR'; motivo?: string } {
  const fs = [...new Set(formas.filter(Boolean))];
  if (!fs.length) return { estado: 'REVISAR', motivo: 'No se pudo saber con qué se pagó (PPD sin complemento de pago en la bóveda).' };
  if (fs.includes('01')) return { estado: 'REVISAR', motivo: 'Pagado en efectivo: el combustible de vehículos y los pagos de más de $2,000 sólo se deducen pagados con cheque nominativo, tarjeta, monedero o transferencia (LISR art. 27-III), y la fr. I exige que el diésel sea deducible.' };
  const otras = fs.filter((f) => !FORMAS_PERMITIDAS.has(f));
  if (otras.length) return { estado: 'REVISAR', motivo: `Forma de pago ${otras.map((f) => `${f} (${NOMBRE_FORMA[f] || 'otra'})`).join(', ')}: revisa que el diésel sea deducible (LISR art. 27-III).` };
  return { estado: 'OK' };
}

/**
 * (Importe − Descuento + IVA) − litros × cuota del art. 2o.-A = base; monto = base × factor.
 * Todo exacto; el monto se redondea UNA sola vez a centavos. null si algo no es
 * número o la base no queda positiva.
 */
export function montoAgro(importe: string, descuento: string, iva: string, litros: string, cuota2A: string, factor: string):
  { bruto: string; ieps2A: string; base: string; monto: string } | null {
  try {
    const bruto = aEntero(importe) - aEntero(descuento || '0') + aEntero(iva || '0');     // escala 6
    const ieps = aEntero(litros) * aEntero(cuota2A);                                      // escala 12
    const base12 = bruto * F - ieps;
    if (bruto <= 0n || base12 <= 0n) return null;
    const a2 = (n: bigint, esc: number) => { const d = 10n ** BigInt(esc - 2); const c = (n + d / 2n) / d; return `${c / 100n}.${(c % 100n).toString().padStart(2, '0')}`; };
    return { bruto: aTexto(bruto, 2), ieps2A: a2(ieps, 12), base: a2(base12, 12), monto: a2(base12 * aEntero(factor), 18) };
  } catch { return null; }
}

export interface EntradaAgro {
  destino: Destino; esBiodiesel: boolean; claveUnidad: string; cantidad: string; moneda: string;
  importe: string; descuento: string; iva: string; iepsDesglosado: boolean; leyendaTarjeta: boolean;
  formas: string[]; regimenAplica: boolean; parteRelacionada: boolean; agroExclusivo: boolean | null;
  sobreTope: boolean; parametros: ParametrosAgro | null;
}
export interface ResultadoAgro { estado: Estado; motivo: string; bruto: string; ieps2A: string; base: string; monto: string }

export function evaluarAgro(e: EntradaAgro): ResultadoAgro {
  const calc = e.parametros ? montoAgro(e.importe, e.descuento, e.iva, e.cantidad, e.parametros.cuota2A, e.parametros.factor) : null;
  const r = (estado: Estado, motivo: string): ResultadoAgro => ({
    estado, motivo, bruto: calc?.bruto || '0.00', ieps2A: calc?.ieps2A || '0.00', base: calc?.base || '0.00', monto: '0.00',
  });
  if (e.destino !== 'AGROPECUARIO') return r('EXCLUIDO', 'No está marcado como agropecuario.');
  if (!e.regimenAplica) return r('NO_PROCEDE', 'El régimen fiscal de la empresa no permite aplicar el estímulo.');
  if (e.parteRelacionada) return r('NO_PROCEDE', 'Parte relacionada (art. 179 LISR): la fr. I la excluye.');
  if (e.agroExclusivo === false) return r('NO_PROCEDE', 'La empresa no se dedica exclusivamente a actividades agropecuarias o silvícolas (art. 74 LISR, párrafo sexto): el factor no le aplica; si es maquinaria, usa la fr. I.');
  if (e.agroExclusivo === null) return r('REVISAR', 'Falta indicar si la empresa se dedica exclusivamente a actividades agropecuarias o silvícolas (casilla arriba).');
  if (!e.parametros) return r('REVISAR', 'No hay parámetros verificados para este ejercicio.');
  if (e.sobreTope) return r('REVISAR', 'Los ingresos del ejercicio (según los CFDI emitidos) llegan al tope de 60 millones de la fr. I; revisa si incluyen venta de activo fijo.');
  if (e.leyendaTarjeta) return r('NO_PROCEDE', 'El CFDI trae la leyenda de la regla 9.1.3 (pagado con tarjeta inteligente): ese monto no cuenta para el estímulo.');
  if (e.esBiodiesel) return r('REVISAR', 'Biodiésel o mezcla: exige la proporción de cada combustible y el pedimento; se calcula a mano.');
  if (String(e.moneda || 'MXN').toUpperCase() !== 'MXN') return r('REVISAR', `El CFDI viene en ${e.moneda}: revísalo a mano.`);
  if (e.claveUnidad.toUpperCase() !== 'LTR') return r('REVISAR', `La unidad del concepto es «${e.claveUnidad || '—'}», no litros (LTR): sin litros no se puede quitar el IEPS del art. 2o.-A.`);
  if (e.iepsDesglosado) return r('REVISAR', 'El CFDI traslada el IEPS por separado: el factor va sobre el precio al público con IVA; revísalo a mano.');
  if (e.iva === '') return r('REVISAR', 'No se pudo leer el IVA trasladado del concepto.');
  if (!calc) return r('REVISAR', `Importe «${e.importe}», descuento, IVA o litros «${e.cantidad}» no válidos, o la base queda en cero.`);
  const f = evaluarFormasAgro(e.formas);
  if (f.estado !== 'OK') return r(f.estado, f.motivo!);
  return { estado: 'PROCEDE', motivo: '', ...calc };
}

/* ── Devolucion (fr. III) ── */

const minimo = (a: string, b: string) => (aEntero(a) <= aEntero(b) ? a : b);
/** Ley para Determinar el Valor de la UMA, art. 4: valor anual = valor mensual × 12. */
export const umaAnual = (umaMensual: string) => aTexto(aEntero(umaMensual) * 12n, 2);
/** Ingresos del año anterior: hasta 20 UMA anuales por socio, sin exceder de 200. */
export const topeIngresosDevolucion = (uma: string, socios: number) =>
  minimo(aTexto(aEntero(uma) * 20n * BigInt(socios), 2), aTexto(aEntero(uma) * 200n, 2));
/** Hasta 1,495.39 mensuales por socio, sin exceder de 14,947.81. */
export const topeDevolucionMensual = (p: ParametrosAgro, socios: number) =>
  minimo(aTexto(aEntero(p.devolucionPorSocio) * BigInt(socios), 2), p.devolucionMaxima);
export const devolucionDelMes = (monto: string, tope: string) => minimo(monto, tope);
/** fr. III: «trimestralmente en los meses de abril, julio y octubre [del año] y enero [del siguiente]». */
export const solicitudTrimestre = (anio: number, t: number) =>
  (['abril', 'julio', 'octubre'][t - 1] ? `${['abril', 'julio', 'octubre'][t - 1]} de ${anio}` : `enero de ${anio + 1}`);

export interface EntradaDevolucion {
  rfc: string; regimen: string; agroExclusivo: boolean | null; socios: number | null;
  ingresosAnterior: string | null; umaAnual: string | null; parametros: ParametrosAgro | null;
}
export function evaluarDevolucion(e: EntradaDevolucion): { estado: 'OK' | 'NO' | 'REVISAR'; motivo: string; topeIngresos: string | null; topeMensual: string | null } {
  const r = (estado: 'OK' | 'NO' | 'REVISAR', motivo: string, ti: string | null = null, tm: string | null = null) => ({ estado, motivo, topeIngresos: ti, topeMensual: tm });
  if (!e.parametros) return r('REVISAR', 'No hay parámetros verificados para este ejercicio.');
  if (String(e.rfc || '').trim().length !== 12) return r('NO', 'La devolución (fr. III) es sólo para personas morales.');
  if (String(e.regimen || '') !== '622') return r('NO', 'La devolución es para las personas morales que tributan en los arts. 74 y 75 LISR (régimen 622).');
  if (e.agroExclusivo === false) return r('NO', 'La empresa no se dedica exclusivamente a actividades agropecuarias o silvícolas.');
  if (e.agroExclusivo === null) return r('REVISAR', 'Falta indicar si la empresa se dedica exclusivamente a actividades agropecuarias o silvícolas.');
  if (!e.socios || e.socios < 1) return r('REVISAR', 'Captura el número de socios o asociados: de él salen los topes.');
  const tm = topeDevolucionMensual(e.parametros, e.socios);
  if (!e.umaAnual) return r('REVISAR', `Falta la UMA de ${e.parametros.umaAnio} en Indicadores fiscales.`, null, tm);
  const ti = topeIngresosDevolucion(e.umaAnual, e.socios);
  if (e.ingresosAnterior === null) return r('REVISAR', 'No hay CFDI emitidos del año anterior en la bóveda para medir el tope de ingresos.', ti, tm);
  if (aEntero(e.ingresosAnterior) > aEntero(ti)) return r('NO', 'Los ingresos del año anterior (según los CFDI emitidos) pasan del tope de la fr. III.', ti, tm);
  return r('OK', '', ti, tm);
}

/* ══ QUÉ SUB-PESTAÑA LE TOCA A CADA RÉGIMEN ════════════════════════════════
 * Sólo decide qué se ENSEÑA en Cédulas fiscales; el cálculo de cada renglón sigue
 * pasando por aplicaRegimen y por el perfil de la empresa. «Ver todas» enseña las
 * cuatro aunque no le toquen.
 *  - Diésel (fr. I y IV): cualquier régimen con ISR propio del ejercicio.
 *  - Casetas (fr. V): sólo quien se dedica EXCLUSIVAMENTE al transporte terrestre;
 *    el 622 es por definición de actividades agropecuarias exclusivas (art. 74 LISR).
 *  - Agropecuario (fr. II num. 2 y III): quien se dedica exclusivamente a esas
 *    actividades tributa en el 622 (art. 74 LISR); la devolución es del 622 moral.
 *  - Marino (fr. I, segundo párrafo): cualquiera con ISR propio salvo los
 *    Coordinados (624), que son de autotransporte TERRESTRE (art. 72 LISR).
 */
export type SubEstimulo = 'diesel' | 'casetas' | 'agro' | 'marino';
export function estimulosPorRegimen(regimen: string, rfc: string): Record<SubEstimulo, Aplicacion> {
  const base = aplicaRegimen(regimen, rfc);
  const r = String(regimen || '').trim();
  const no = (razon: string): Aplicacion => ({ aplica: false, razon });
  if (!base.aplica) return { diesel: base, casetas: base, agro: base, marino: base };
  return {
    diesel: base,
    casetas: r === '622'
      ? no('Casetas (fr. V) es sólo para quien se dedica exclusivamente al transporte terrestre; el régimen 622 es de actividades agropecuarias exclusivas.')
      : { aplica: true, razon: r === '624' ? 'Coordinados de autotransporte: es el caso de la fr. V.' : 'Aplica si la empresa se dedica exclusivamente al transporte terrestre de carga o pasaje.' },
    agro: r === '622'
      ? { aplica: true, razon: 'Actividades agropecuarias o silvícolas (art. 74 LISR).' }
      : no('El factor agropecuario es para quien se dedica exclusivamente a actividades agropecuarias o silvícolas, que tributa en el régimen 622 (art. 74 LISR).'),
    marino: r === '624'
      ? no('Los Coordinados (624) son de autotransporte terrestre (art. 72 LISR): no abastecen embarcaciones.')
      : { aplica: true, razon: r === '622' ? 'Pesca y embarcaciones propias o en posesión (fr. I, segundo párrafo).' : 'Aplica si el diésel abastece exclusivamente embarcaciones propias o en posesión (fr. I, segundo párrafo).' },
  };
}

/* ══ DIÉSEL MARINO: aviso e informe (RMF 2026 y 2027, regla 9.1.2) ════════════════
 * II. Aviso por buzón tributario «a más tardar el 31 de marzo» del ejercicio en que
 *     se aplicará, con las embarcaciones (nombre, matrícula, eslora y tonelaje,
 *     capacidad de carga de combustible, consumo promedio en millas náuticas por
 *     litro). Las que se adquieran durante el año: dentro de los 30 días siguientes
 *     a la adquisición.
 * III. Informe TRIMESTRAL por embarcación: litros consumidos por mes, millas
 *     náuticas recorridas en el mes y copia de los comprobantes. La regla no fija
 *     el día: NEXO no inventa uno.
 * La RMF 2027 (DOF 29/12/2026) repite la regla 9.1.2 con el plazo al 31 de marzo
 * de 2027. Un año cuya RMF no esté en RMF_TITULO9 se marca como pendiente de cotejo.
 */
export const fechaMasDias = (iso: string, dias: number): string => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + dias)).toISOString().slice(0, 10);
};
export interface PlazoAviso { fecha: string; motivo: string; cotejar: boolean }
export function plazoAvisoMarino(anio: number, fechaAdquisicion: string | null): PlazoAviso {
  const cotejar = !rmfPublicada(anio);
  if (fechaAdquisicion && fechaAdquisicion.slice(0, 4) === String(anio) && fechaAdquisicion > `${anio}-01-01`) {
    return { fecha: fechaMasDias(fechaAdquisicion, 30), cotejar,
      motivo: 'Adquirida durante el ejercicio: dentro de los 30 días siguientes a su adquisición (regla 9.1.2-II).' };
  }
  return { fecha: `${anio}-03-31`, cotejar, motivo: 'A más tardar el 31 de marzo del ejercicio en que se aplica (regla 9.1.2-II).' };
}

export interface DatosEmbarcacion {
  nombre?: string | null; matricula?: string | null; esloraM?: string | null; tonelaje?: string | null;
  capacidadCombustibleL?: string | null; consumoMnPorLitro?: string | null;
}
/** Lo que le falta a una embarcación para el aviso (incisos a) a e)). */
export function faltantesEmbarcacion(e: DatosEmbarcacion): string[] {
  const vacio = (v: any) => v === null || v === undefined || String(v).trim() === '';
  const f: string[] = [];
  if (vacio(e.nombre)) f.push('nombre');
  if (vacio(e.matricula)) f.push('matrícula');
  if (vacio(e.esloraM)) f.push('eslora');
  if (vacio(e.tonelaje)) f.push('tonelaje');
  if (vacio(e.capacidadCombustibleL)) f.push('capacidad de combustible');
  if (vacio(e.consumoMnPorLitro)) f.push('consumo en millas náuticas por litro');
  return f;
}

/** Millas náuticas ÷ litros, a 4 decimales; null si no hay litros o millas. Exacto (BigInt). */
export function millasPorLitro(millas: string | null, litros: string | null): string | null {
  if (millas === null || litros === null) return null;
  let m: bigint, l: bigint;
  try { m = aEntero(millas); l = aEntero(litros); } catch { return null; }
  if (l <= 0n) return null;
  // Los dos vienen escalados por F: m·F/l es el cociente escalado por F (truncado a
  // 6 decimales, que no cruza ninguna frontera de .5 a 4 decimales); aTexto redondea.
  return aTexto((m * F) / l, 4);
}

export const trimestreDe = (mes: number) => Math.ceil(mes / 3);

/* ══ CASETAS: inventario del aviso de marzo (RMF 2026 y 2027, regla 9.1.8-I) ══════
 * a) denominación del equipo (nombre técnico y comercial) y capacidad de carga o de
 *    pasajeros; b) modelo; c) número de control de inventario o, en su defecto, número
 *    de serie y placa; d) fecha de incorporación o baja cuando cambió en el año.
 */
export interface DatosVehiculoAviso {
  nombreTecnico?: string | null; nombreComercial?: string | null; capacidad?: string | null;
  capacidadUnidad?: string | null; modelo?: number | null; numInventario?: string | null;
  numSerie?: string | null; placa?: string | null;
}
export function faltantesVehiculoAviso(v: DatosVehiculoAviso): string[] {
  const vacio = (x: any) => x === null || x === undefined || String(x).trim() === '';
  const f: string[] = [];
  if (vacio(v.nombreTecnico)) f.push('nombre técnico');
  if (vacio(v.nombreComercial)) f.push('nombre comercial');
  if (vacio(v.capacidad) || vacio(v.capacidadUnidad)) f.push('capacidad de carga o de pasajeros');
  if (vacio(v.modelo)) f.push('modelo');
  if (vacio(v.numInventario) && (vacio(v.numSerie) || vacio(v.placa))) f.push('número de inventario, o número de serie y placa');
  return f;
}
/** ¿El vehículo estuvo en el inventario en algún momento del año? */
export function enInventarioDelAnio(anio: number, alta: string | null, baja: string | null): boolean {
  if (alta && alta > `${anio}-12-31`) return false;
  if (baja && baja < `${anio}-01-01`) return false;
  return true;
}
