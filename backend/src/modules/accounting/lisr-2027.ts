/**
 * lisr-2027 — el mecanismo de control de deducciones y pérdidas (Capítulo X del
 * Título II) y el límite a los intereses netos (Art. 28, fracción XXXII), de la
 * reforma publicada en el DOF el 13/11/2026, en vigor el 1-ene-2027.
 *
 * QUÉ CAMBIA, EN UNA LÍNEA
 * A la persona moral con más de 50 millones de ingresos acumulables se le topan
 * las deducciones (78-B) y la amortización de pérdidas (78-C), y a quien debe
 * más de 20 millones en intereses se le baja el límite de intereses netos del
 * 30 % al 20 % de su utilidad fiscal ajustada.
 *
 * POR QUÉ ES UN MOTOR PURO
 * No toca la base ni sabe de empresas: recibe números y devuelve números. Así se
 * puede probar contra los ejemplos de la ley —que es la única forma de tener
 * confianza en algo que se aplica una vez al año y que nadie va a revisar hasta
 * la auditoría— y así lo pueden usar tanto el papel de trabajo anual como el
 * cálculo del pago provisional.
 *
 * LO QUE NO HACE
 * No decide si una empresa está en alguna de las nueve excepciones del 78-E:
 * eso depende de su régimen, de su antigüedad en el RFC y de si aplicó ciertos
 * estímulos — datos que no se deducen de los CFDI. Lo marca quien captura y el
 * motor lo respeta.
 *
 * Ref: docs/LISR_2027.md. El texto se leyó del decreto, no de un resumen.
 */

/** Ingresos acumulables a partir de los cuales aplica el Capítulo X (78-A). */
export const UMBRAL_CAPITULO_X = 50_000_000;

/** Intereses devengados a cargo a partir de los cuales aplica el 28-XXXII. */
export const UMBRAL_INTERESES = 20_000_000;

/** Factores del Art. 78-B: el escalón y el recorte. */
export const FACTOR_ESCALON_78B = 0.9667;
export const FACTOR_RECORTE_78B = 0.9900;

/** Factor del Art. 78-C y del 78-D: la mitad. */
export const FACTOR_PERDIDAS = 0.5000;

/** Límite de intereses netos: 20 % desde 2027, 30 % hasta 2026. */
export const PORCENTAJE_INTERESES_2027 = 0.20;
export const PORCENTAJE_INTERESES_HASTA_2026 = 0.30;

/** Factores del transitorio para el coeficiente de utilidad de 2027. */
export const FACTOR_COEFICIENTE_BAJO = 1.0658;
export const FACTOR_COEFICIENTE_ALTO = 2.6162;

/** Años en que se pueden tomar las deducciones y pérdidas que no cupieron. */
export const EJERCICIOS_ARRASTRE_CAP_X = 20;
/** Años para los intereses no deducidos (28-XXXII, párrafo décimo). */
export const EJERCICIOS_ARRASTRE_INTERESES = 10;

/** Las nueve excepciones del Art. 78-E, como las enumera la ley. */
export const EXCEPCIONES_78E: Array<{ clave: string; texto: string }> = [
  { clave: 'COORDINADOS', texto: 'Tributa en el régimen de Coordinados (Título II, Capítulo VII).' },
  { clave: 'AGAPES', texto: 'Tributa en Actividades Agrícolas, Ganaderas, Silvícolas y Pesqueras (Título II, Capítulo VIII).' },
  { clave: 'MAQUILA', texto: 'Realiza operaciones de maquila (Art. 182) o ensamble de vehículos en depósito fiscal, salvo por lo que enajene en territorio nacional.' },
  { clave: 'QUIEBRA', texto: 'Fue declarada en quiebra conforme a la Ley de Concursos Mercantiles.' },
  { clave: 'ESTIMULOS', texto: 'Aplica la deducción inmediata de inversiones o la deducción adicional por capacitación, certificaciones, modelos de utilidad o patentes, mientras dure el beneficio y sólo por él.' },
  { clave: 'MENOS_5_ANIOS', texto: 'Tiene menos de cinco ejercicios desde su inscripción en el RFC (con la salvedad de quien recibe activos de una moral preexistente con los mismos socios).' },
  { clave: 'FUSION_ESCISION', texto: 'Subsiste o surge de una fusión o escisión y está dentro de esos cinco ejercicios.' },
  { clave: 'SEGUROS', texto: 'Es institución de seguros, por las operaciones propias de su objeto.' },
  { clave: 'GASOLINERA', texto: 'Expende, distribuye o comercializa gasolinas y diésel con permiso de la Ley del Sector Hidrocarburos.' },
];

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const num = (n: any) => Number(n) || 0;

/* ───────────────────────  ¿Le aplica el Capítulo X?  ─────────────────────── */

export interface SujetoCapituloX {
  ingresosAcumulables: number;
  utilidadFiscal: number;
  /** Las excepciones del 78-E que marcó quien captura. */
  excepciones?: string[];
}

export interface ResultadoSujeto {
  aplica: boolean;
  motivo: string;
}

/**
 * El Capítulo X aplica a la persona moral con ingresos acumulables **superiores**
 * a 50 millones **que además determine utilidad fiscal** en el ejercicio. Quien
 * tiene pérdida no entra: no hay deducciones que topar contra una utilidad que
 * no existe.
 */
export function sujetoACapituloX(d: SujetoCapituloX): ResultadoSujeto {
  const excepcion = (d.excepciones || []).find((e) => EXCEPCIONES_78E.some((x) => x.clave === e));
  if (excepcion) {
    const t = EXCEPCIONES_78E.find((x) => x.clave === excepcion)!;
    return { aplica: false, motivo: `Exceptuada por el Art. 78-E: ${t.texto}` };
  }
  if (num(d.ingresosAcumulables) <= UMBRAL_CAPITULO_X) {
    return {
      aplica: false,
      motivo: `Sus ingresos acumulables no pasan de ${UMBRAL_CAPITULO_X.toLocaleString('es-MX')} (Art. 78-A).`,
    };
  }
  if (num(d.utilidadFiscal) <= 0) {
    return { aplica: false, motivo: 'No determinó utilidad fiscal en el ejercicio (Art. 78-A).' };
  }
  return { aplica: true, motivo: 'Ingresos acumulables superiores a 50 millones con utilidad fiscal (Art. 78-A).' };
}

/* ───────────────────────  Art. 78-B · Límite de deducciones  ─────────────── */

export interface ResultadoDeducciones {
  /** Lo que de verdad se puede deducir este ejercicio. */
  limite: number;
  /** El escalón: ingresos × 0.9667. */
  escalon: number;
  /** Cuál de las dos fracciones del apartado A resultó aplicable. */
  fraccion: 'I' | 'II';
  /** Lo que quedó fuera y se arrastra hasta veinte ejercicios. */
  noDisminuido: number;
}

/**
 * El límite de las deducciones autorizadas.
 *
 * Son dos reglas, y la que manda depende de cuánto deduce la empresa respecto de
 * sus ingresos:
 *
 *   · deducciones ≤ ingresos × 0.9667  →  límite = deducciones × 0.9900
 *     (le recortan el 1 % de lo que deduce)
 *   · deducciones > ingresos × 0.9667  →  límite = ingresos × 0.9667
 *     (le topan la deducción al 96.67 % de sus ingresos)
 *
 * Lo que no cupo NO es pérdida fiscal —la ley lo dice expresamente para efectos
 * del Art. 57— y por eso se lleva en su propio renglón: se arrastra hasta veinte
 * ejercicios, se actualiza por inflación, y se pierde si pudiendo tomarlo no se
 * tomó. Las deducciones arrastradas de ejercicios anteriores se SUMAN a las del
 * ejercicio antes de aplicar el límite (Apartado B, fracción I).
 */
export function limiteDeducciones78B(
  ingresosAcumulables: number,
  deduccionesDelEjercicio: number,
  deduccionesArrastradas = 0,
): ResultadoDeducciones {
  const ingresos = num(ingresosAcumulables);
  const total = num(deduccionesDelEjercicio) + num(deduccionesArrastradas);
  const escalon = r2(ingresos * FACTOR_ESCALON_78B);

  const fraccion: 'I' | 'II' = total <= escalon ? 'I' : 'II';
  const limite = fraccion === 'I' ? r2(total * FACTOR_RECORTE_78B) : escalon;

  return { limite, escalon, fraccion, noDisminuido: r2(Math.max(0, total - limite)) };
}

/* ───────────────────────  Art. 78-C · Límite de pérdidas  ────────────────── */

export interface ResultadoPerdidas {
  /** Lo que se puede amortizar este ejercicio. */
  aplicables: number;
  /** El tope: utilidad fiscal (ya con el límite del 78-B) × 0.5000. */
  limite: number;
  /** Lo que sigue pendiente para los ejercicios siguientes. */
  pendientes: number;
}

/**
 * La amortización de pérdidas se topa a la MITAD de la utilidad fiscal, y esa
 * utilidad es la que queda DESPUÉS de aplicar el límite a las deducciones: el
 * orden importa, porque topar primero las deducciones sube la utilidad y con
 * ella el tope de las pérdidas.
 *
 * Si las pérdidas pendientes son menores que el tope, sólo se disminuyen ésas:
 * el tope no es un derecho a deducir, es un techo.
 */
export function limitePerdidas78C(
  utilidadFiscalDespuesDel78B: number,
  perdidasPendientes: number,
): ResultadoPerdidas {
  const limite = r2(Math.max(0, num(utilidadFiscalDespuesDel78B)) * FACTOR_PERDIDAS);
  const pendientes = Math.max(0, num(perdidasPendientes));
  const aplicables = r2(Math.min(limite, pendientes));
  return { aplicables, limite, pendientes: r2(pendientes - aplicables) };
}

/* ───────────────  Art. 28-XXXII · Intereses netos no deducibles  ─────────── */

export interface DatosIntereses {
  /** Intereses devengados a cargo del ejercicio (sólo los deducibles). */
  interesesACargo: number;
  /** Ingresos por intereses acumulados en el mismo ejercicio (sólo gravados). */
  interesesAFavor: number;
  /** Utilidad fiscal del Art. 9, fr. I. Si hubo pérdida, va en 0 y se usa `perdidaFiscal`. */
  utilidadFiscal: number;
  /** Pérdida fiscal del ejercicio, si la hubo (positiva). */
  perdidaFiscal?: number;
  /** Deducción del ejercicio por activos fijos, gastos y cargos diferidos y preoperativos. */
  deduccionInversiones: number;
  /** Intereses netos no deducidos de ejercicios anteriores que se suman a los de éste. */
  arrastreAnterior?: number;
  /**
   * Los 20 millones que le tocan a esta empresa. Por omisión son los 20
   * completos; cuando hay grupo o partes relacionadas, la ley los reparte entre
   * todos en proporción a sus ingresos del ejercicio anterior, y ahí hay que
   * poner la parte que corresponda.
   */
  umbralAsignado?: number;
  /** 2027 en adelante usa 20 %; antes, 30 %. */
  porcentaje?: number;
}

export interface ResultadoIntereses {
  aplica: boolean;
  motivo: string;
  interesesNetos: number;
  utilidadFiscalAjustada: number;
  limite: number;
  noDeducibles: number;
  /** Lo no deducido se arrastra hasta diez ejercicios. */
  arrastre: number;
  porcentaje: number;
}

/**
 * Los intereses netos que exceden del porcentaje de la utilidad fiscal ajustada
 * no son deducibles. Desde 2027 ese porcentaje es **20 %**, no 30 %.
 *
 * Tres cosas que se confunden al leer la fracción:
 *
 * 1. **El umbral se RESTA, no sólo filtra.** Los intereses netos son
 *    `a cargo − a favor − 20,000,000`. El umbral primero decide si la fracción
 *    aplica (sólo si los devengados a cargo pasan de 20 millones) y después baja
 *    la base.
 * 2. **La utilidad fiscal ajustada se determina aunque haya pérdida.** Es
 *    `utilidad fiscal + intereses a cargo + deducción de inversiones`, y si hubo
 *    pérdida fiscal se RESTA. Si queda en cero o negativa, no se deduce ningún
 *    interés sujeto a la fracción.
 * 3. **Si los intereses a favor igualan o superan a los de cargo, la fracción
 *    no aplica.** No hay interés neto que topar.
 */
export function interesesNoDeducibles28XXXII(d: DatosIntereses): ResultadoIntereses {
  const porcentaje = d.porcentaje ?? PORCENTAJE_INTERESES_2027;
  const aCargo = num(d.interesesACargo);
  const aFavor = num(d.interesesAFavor);
  const umbral = d.umbralAsignado == null ? UMBRAL_INTERESES : num(d.umbralAsignado);

  const vacio = (motivo: string): ResultadoIntereses => ({
    aplica: false, motivo, interesesNetos: 0, utilidadFiscalAjustada: 0,
    limite: 0, noDeducibles: 0, arrastre: r2(num(d.arrastreAnterior)), porcentaje,
  });

  if (aCargo <= UMBRAL_INTERESES) {
    return vacio(`Sus intereses devengados a cargo no pasan de ${UMBRAL_INTERESES.toLocaleString('es-MX')} (Art. 28-XXXII, segundo párrafo).`);
  }
  if (aFavor >= aCargo) {
    return vacio('Los intereses acumulados igualan o superan a los devengados: la fracción no aplica.');
  }

  const interesesNetos = r2(Math.max(0, aCargo - aFavor - umbral) + num(d.arrastreAnterior));

  const utilidadFiscalAjustada = r2(
    num(d.utilidadFiscal) - num(d.perdidaFiscal) + aCargo + num(d.deduccionInversiones),
  );

  if (utilidadFiscalAjustada <= 0) {
    /* Con utilidad ajustada en cero o negativa se niega la deducción de todo lo
     * sujeto a la fracción: el límite es cero, no "no aplica". */
    return {
      aplica: true,
      motivo: 'La utilidad fiscal ajustada resultó cero o negativa: no se deduce ningún interés sujeto a la fracción.',
      interesesNetos, utilidadFiscalAjustada, limite: 0,
      noDeducibles: interesesNetos, arrastre: interesesNetos, porcentaje,
    };
  }

  const limite = r2(utilidadFiscalAjustada * porcentaje);
  const noDeducibles = r2(Math.max(0, interesesNetos - limite));

  return {
    aplica: true,
    motivo: noDeducibles > 0
      ? `Los intereses netos exceden el ${(porcentaje * 100).toFixed(0)} % de la utilidad fiscal ajustada.`
      : `Los intereses netos caben en el ${(porcentaje * 100).toFixed(0)} % de la utilidad fiscal ajustada: se deducen todos.`,
    interesesNetos, utilidadFiscalAjustada, limite, noDeducibles,
    arrastre: noDeducibles, porcentaje,
  };
}

/* ───────────────  Pagos provisionales 2027 (transitorio y 78-D)  ─────────── */

export interface ResultadoCoeficiente {
  coeficiente: number;
  factor: number;
  aplicaAjuste: boolean;
  motivo: string;
}

/**
 * El coeficiente de utilidad para los pagos provisionales de **2027**.
 *
 * El transitorio no toca la utilidad del pago provisional: toca el COEFICIENTE,
 * y lo multiplica por un factor que depende de cuánto deducía la empresa en su
 * última anual. Es la forma de cobrar por adelantado el efecto del tope de
 * deducciones, sin esperar a la declaración del ejercicio.
 *
 *   · deducciones ≤ ingresos × 0.9667  →  coeficiente × 1.0658
 *   · deducciones > ingresos × 0.9667  →  coeficiente × 2.6162
 *
 * Sólo para quien declaró más de 50 millones de ingresos acumulables en su
 * última anual, y nunca para los exceptuados del 78-E.
 */
export function coeficienteUtilidad2027(
  coeficiente: number,
  ingresosUltimaAnual: number,
  deduccionesUltimaAnual: number,
  excepciones: string[] = [],
): ResultadoCoeficiente {
  const base = num(coeficiente);
  const sinAjuste = (motivo: string): ResultadoCoeficiente =>
    ({ coeficiente: base, factor: 1, aplicaAjuste: false, motivo });

  const excepcion = (excepciones || []).find((e) => EXCEPCIONES_78E.some((x) => x.clave === e));
  if (excepcion) return sinAjuste('Exceptuada por el Art. 78-E: el transitorio no le aplica.');
  if (num(ingresosUltimaAnual) <= UMBRAL_CAPITULO_X) {
    return sinAjuste('En su última anual no pasó de 50 millones de ingresos acumulables.');
  }

  const escalon = r2(num(ingresosUltimaAnual) * FACTOR_ESCALON_78B);
  const alto = num(deduccionesUltimaAnual) > escalon;
  const factor = alto ? FACTOR_COEFICIENTE_ALTO : FACTOR_COEFICIENTE_BAJO;

  return {
    /* Cuatro decimales, que es como se expresa el coeficiente. */
    coeficiente: Math.round(base * factor * 10000) / 10000,
    factor,
    aplicaAjuste: true,
    motivo: alto
      ? `Sus deducciones pasaron el escalón de ${FACTOR_ESCALON_78B}: el coeficiente se multiplica por ${FACTOR_COEFICIENTE_ALTO}.`
      : `Sus deducciones no pasaron el escalón de ${FACTOR_ESCALON_78B}: el coeficiente se multiplica por ${FACTOR_COEFICIENTE_BAJO}.`,
  };
}

/**
 * Lo que se puede amortizar de pérdidas en un PAGO PROVISIONAL (Art. 78-D y el
 * transitorio): la mitad de la utilidad fiscal del pago, ya con el coeficiente
 * ajustado. Mismo techo que el anual, aplicado mes con mes.
 */
export function perdidaEnPagoProvisional78D(
  utilidadDelPagoProvisional: number,
  perdidasPendientes: number,
): ResultadoPerdidas {
  return limitePerdidas78C(utilidadDelPagoProvisional, perdidasPendientes);
}

/* ───────────────────────  El papel de trabajo completo  ──────────────────── */

export interface DatosAnuales {
  anio: number;
  ingresosAcumulables: number;
  deduccionesAutorizadas: number;
  /** Deducciones que no cupieron en ejercicios anteriores (78-B, Apartado B). */
  deduccionesArrastradas?: number;
  perdidasPendientes?: number;
  /** PTU pagada en el ejercicio (Art. 9, fr. I). */
  ptuPagada?: number;
  excepciones?: string[];
  intereses?: Partial<DatosIntereses>;
  tasa?: number;
}

export interface CedulaCapituloX {
  anio: number;
  sujeto: ResultadoSujeto;
  ingresosAcumulables: number;
  deduccionesAutorizadas: number;
  deduccionesArrastradas: number;
  ptuPagada: number;
  /** Lo que la empresa deduciría sin el Capítulo X. */
  utilidadFiscalSinLimite: number;
  deducciones: ResultadoDeducciones;
  utilidadFiscal: number;
  perdidas: ResultadoPerdidas;
  resultadoFiscal: number;
  tasa: number;
  isr: number;
  intereses: ResultadoIntereses;
  /** Lo que el mecanismo le costó de más respecto del cálculo sin topes. */
  efecto: { isrSinLimites: number; diferencia: number };
  /** Renta gravable de la PTU: se determina SIN los límites (78-A, segundo párrafo). */
  rentaGravablePtu: number;
}

/**
 * El papel de trabajo anual completo, en el orden en que la ley lo manda hacer:
 * primero se topan las deducciones, con la utilidad que queda se calcula el tope
 * de las pérdidas, y los intereses no deducibles se determinan aparte porque son
 * una deducción rechazada, no un límite al resultado.
 *
 * LA PTU NO SE TOCA
 * El 78-A lo dice en su segundo párrafo: la renta gravable para la PTU se
 * determina conforme al Art. 9, párrafos cuarto y quinto, SIN los límites de
 * este Capítulo. Topar las deducciones subiría la base del reparto, y el
 * legislador no quiso que el tope le costara a los trabajadores.
 */
export function cedulaCapituloX(d: DatosAnuales): CedulaCapituloX {
  const ingresos = num(d.ingresosAcumulables);
  const deducciones = num(d.deduccionesAutorizadas);
  const arrastradas = num(d.deduccionesArrastradas);
  const ptu = num(d.ptuPagada);
  const tasa = d.tasa ?? 0.30;

  const utilidadSinLimite = r2(ingresos - deducciones - ptu);
  const sujeto = sujetoACapituloX({
    ingresosAcumulables: ingresos, utilidadFiscal: utilidadSinLimite, excepciones: d.excepciones,
  });

  /* Sin Capítulo X, el límite es lo que de verdad se dedujo: el papel de trabajo
   * se arma igual para que se vea el cálculo y el porqué del "no aplica". */
  const deduccionesTopadas: ResultadoDeducciones = sujeto.aplica
    ? limiteDeducciones78B(ingresos, deducciones, arrastradas)
    : {
        limite: r2(deducciones + arrastradas), escalon: r2(ingresos * FACTOR_ESCALON_78B),
        fraccion: 'I', noDisminuido: 0,
      };

  const utilidadFiscal = r2(Math.max(0, ingresos - deduccionesTopadas.limite - ptu));

  const perdidas = sujeto.aplica
    ? limitePerdidas78C(utilidadFiscal, num(d.perdidasPendientes))
    : {
        aplicables: r2(Math.min(utilidadFiscal, num(d.perdidasPendientes))),
        limite: utilidadFiscal,
        pendientes: r2(Math.max(0, num(d.perdidasPendientes) - utilidadFiscal)),
      };

  const resultadoFiscal = r2(Math.max(0, utilidadFiscal - perdidas.aplicables));
  const isr = r2(resultadoFiscal * tasa);

  const intereses = interesesNoDeducibles28XXXII({
    interesesACargo: num(d.intereses?.interesesACargo),
    interesesAFavor: num(d.intereses?.interesesAFavor),
    utilidadFiscal,
    perdidaFiscal: utilidadSinLimite < 0 ? r2(-utilidadSinLimite) : 0,
    deduccionInversiones: num(d.intereses?.deduccionInversiones),
    arrastreAnterior: num(d.intereses?.arrastreAnterior),
    umbralAsignado: d.intereses?.umbralAsignado,
    porcentaje: d.intereses?.porcentaje,
  });

  /* El mismo cálculo sin topes, para poder decir cuánto costó el mecanismo. */
  const utilidadLibre = r2(Math.max(0, ingresos - deducciones - arrastradas - ptu));
  const perdidasLibres = r2(Math.min(utilidadLibre, num(d.perdidasPendientes)));
  const isrSinLimites = r2(Math.max(0, utilidadLibre - perdidasLibres) * tasa);

  return {
    anio: d.anio, sujeto,
    ingresosAcumulables: ingresos,
    deduccionesAutorizadas: deducciones,
    deduccionesArrastradas: arrastradas,
    ptuPagada: ptu,
    utilidadFiscalSinLimite: utilidadSinLimite,
    deducciones: deduccionesTopadas,
    utilidadFiscal,
    perdidas,
    resultadoFiscal,
    tasa, isr,
    intereses,
    efecto: { isrSinLimites, diferencia: r2(isr - isrSinLimites) },
    rentaGravablePtu: r2(Math.max(0, ingresos - deducciones)),
  };
}
