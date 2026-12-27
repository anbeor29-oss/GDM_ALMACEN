/**
 * Conversion de unidades — aritmetica pura, sin base de datos.
 *
 *  Este archivo NO consulta nada: recibe las unidades y los factores ya
 *  leidos y hace la cuenta. Asi se puede probar la aritmetica sin montar una
 *  base, y la aritmetica es justo lo que hay que probar.
 *
 *  EL SENTIDO DEL FACTOR DE EQUIVALENCIA. Aqui se equivoca todo el mundo:
 *
 *    factor = cuantas unidades BASE de `magnitudDe` equivalen a UNA unidad
 *             base de `magnitudA`.
 *
 *    densidad 0.92        un litro son 0.92 kg
 *    gramaje  0.0368      un metro cuadrado son 0.0368 kg
 *    peso unitario 0.0035 una pieza son 0.0035 kg
 *
 *  Para ir DE `magnitudDe` A `magnitudA` se DIVIDE. Al reves se multiplica.
 *
 *  POR QUE NO SE USA number. Un gramaje mal redondeado desvia un lote entero:
 *  100 kg entre 0.008832 son 11,322 bolsas, y entre 0.00883 son 11,325. Tres
 *  bolsas de diferencia en un lote, pero el costo unitario cambia en el sexto
 *  decimal y eso se multiplica por todo lo que se fabrique. Se trabaja con
 *  cadenas y aritmetica decimal exacta.
 */

/** Las ocho magnitudes. Mas no hay: son fisica, no configuracion. */
export const MAGNITUDES = [
  'MASA', 'VOLUMEN', 'LONGITUD', 'SUPERFICIE',
  'PIEZA', 'TIEMPO', 'ENERGIA', 'POTENCIA',
] as const;

export type Magnitud = (typeof MAGNITUDES)[number];

export function esMagnitud(x: unknown): x is Magnitud {
  return typeof x === 'string' && (MAGNITUDES as readonly string[]).includes(x);
}

export interface Unidad {
  codigo: string;
  nombre: string;
  magnitud: Magnitud;
  /** Cuantas unidades base de su magnitud vale una de estas. */
  factorBase: string;
  claveSat: string | null;
  esBase: boolean;
}

export interface Equivalencia {
  magnitudDe: Magnitud;
  magnitudA: Magnitud;
  /** Unidades base de magnitudDe por UNA unidad base de magnitudA. */
  factor: string;
  descripcion?: string | null;
  fuente?: string | null;
}

/** Como se le pide a una persona cada mitad de una equivalencia. En unidades
 *  base, que es como se captura: «0.0008 kilogramos por cada pieza». */
const COMO_SE_PIDE: Record<Magnitud, { cuanto: string; porCada: string }> = {
  MASA:       { cuanto: 'cuántos kilogramos',       porCada: 'kilogramo' },
  VOLUMEN:    { cuanto: 'cuántos litros',           porCada: 'litro' },
  LONGITUD:   { cuanto: 'cuántos metros',           porCada: 'metro' },
  SUPERFICIE: { cuanto: 'cuántos metros cuadrados', porCada: 'metro cuadrado' },
  PIEZA:      { cuanto: 'cuántas piezas',           porCada: 'pieza' },
  TIEMPO:     { cuanto: 'cuántas horas',            porCada: 'hora' },
  ENERGIA:    { cuanto: 'cuántos kWh',              porCada: 'kWh' },
  POTENCIA:   { cuanto: 'cuántos kW',               porCada: 'kW' },
};

/** Lo que no se pudo convertir, y por que. El motor se detiene con esto. */
export class ConversionImposible extends Error {
  /* Es un dato que falta, no una falla del servidor. Sin esto, la ruta que no la
   * atrapara contestaria 500 por algo que el usuario arregla capturando. */
  readonly statusCode = 422;

  constructor(
    public readonly motivo: string,
    public readonly faltaEquivalencia?: { de: Magnitud; a: Magnitud },
  ) {
    super(motivo);
    this.name = 'ConversionImposible';
  }
}

// ---------------------------------------------------------------------------
// Aritmetica decimal exacta sobre enteros grandes.
//
// No se usa una libreria para no sumar una dependencia por cuatro operaciones,
// y no se usa number porque el redondeo binario se acumula.
// ---------------------------------------------------------------------------

const ESCALA = 18;           // decimales internos de trabajo
const DIEZ = BigInt(10);
const UNO = DIEZ ** BigInt(ESCALA);

/** Texto decimal -> entero escalado. Acepta notacion cientifica. */
function aEntero(v: string | number): bigint {
  let s = String(v).trim();
  if (!s) throw new ConversionImposible('Llegó un número vacío.');

  // Notacion cientifica: 2.5e-7 -> se desplaza el punto.
  const cientifica = /^([+-]?[0-9]*\.?[0-9]+)[eE]([+-]?[0-9]+)$/.exec(s);
  if (cientifica) {
    const exp = Number(cientifica[2]);
    const base = aEntero(cientifica[1]);
    return exp >= 0
      ? base * DIEZ ** BigInt(exp)
      : base / DIEZ ** BigInt(-exp);
  }

  if (!/^[+-]?[0-9]*\.?[0-9]+$/.test(s)) {
    throw new ConversionImposible(`"${v}" no es un número.`);
  }

  const negativo = s.startsWith('-');
  if (negativo || s.startsWith('+')) s = s.slice(1);

  const [enteraRaw, decimalRaw = ''] = s.split('.');
  const entera = enteraRaw || '0';
  // Se trunca lo que pase de la escala interna: 18 decimales es mas de lo que
  // cualquier bascula o ficha tecnica entrega.
  const decimal = decimalRaw.slice(0, ESCALA).padEnd(ESCALA, '0');
  const n = BigInt(entera + decimal);
  return negativo ? -n : n;
}

/** Entero escalado -> texto decimal, sin ceros de relleno al final. */
function aTexto(n: bigint, decimalesMax = 12): string {
  const negativo = n < BigInt(0);
  if (negativo) n = -n;

  let entera = (n / UNO).toString();
  let decimal = (n % UNO).toString().padStart(ESCALA, '0');

  if (decimalesMax < ESCALA) {
    // Redondeo al mas cercano, medio hacia arriba.
    const corte = BigInt(decimal.slice(0, decimalesMax) || '0');
    const resto = decimal.slice(decimalesMax);
    const sube = resto && Number(resto[0]) >= 5;
    let red = corte + (sube ? BigInt(1) : BigInt(0));
    const tope = DIEZ ** BigInt(decimalesMax);
    if (red >= tope) {
      red -= tope;
      entera = (BigInt(entera) + BigInt(1)).toString();
    }
    decimal = decimalesMax > 0 ? red.toString().padStart(decimalesMax, '0') : '';
  }

  decimal = decimal.replace(/0+$/, '');
  const texto = decimal ? `${entera}.${decimal}` : entera;
  return negativo && texto !== '0' ? `-${texto}` : texto;
}

function mul(a: bigint, b: bigint): bigint { return (a * b) / UNO; }

function div(a: bigint, b: bigint): bigint {
  if (b === BigInt(0)) throw new ConversionImposible('Division entre cero.');
  return (a * UNO) / b;
}

// ---------------------------------------------------------------------------
// Conversion
// ---------------------------------------------------------------------------

export interface ResultadoConversion {
  /** La cantidad convertida, como texto decimal. */
  cantidad: string;
  unidad: string;
  /** Que se hizo, en palabras, para poder enseñarlo en pantalla. */
  explicacion: string;
  /** TRUE si hizo falta un factor del producto (salto de magnitud). */
  usoEquivalencia: boolean;
}

/**
 * Convierte dentro de UNA misma magnitud. No necesita nada del producto:
 * un kilo son mil gramos aqui y en cualquier empresa.
 */
export function convertirMismaMagnitud(
  cantidad: string | number,
  desde: Unidad,
  hasta: Unidad,
  decimales = 12,
): ResultadoConversion {
  if (desde.magnitud !== hasta.magnitud) {
    throw new ConversionImposible(
      `${desde.codigo} mide ${desde.magnitud} y ${hasta.codigo} mide ${hasta.magnitud}. `
      + 'Para pasar de una magnitud a otra hace falta un factor del producto.',
      { de: desde.magnitud, a: hasta.magnitud },
    );
  }

  const q = aEntero(cantidad);
  const enBase = mul(q, aEntero(desde.factorBase));
  const r = div(enBase, aEntero(hasta.factorBase));

  return {
    cantidad: aTexto(r, decimales),
    unidad: hasta.codigo,
    explicacion: desde.codigo === hasta.codigo
      ? `${aTexto(q, decimales)} ${desde.codigo}`
      : `${aTexto(q, decimales)} ${desde.codigo} = ${aTexto(r, decimales)} ${hasta.codigo}`,
    usoEquivalencia: false,
  };
}

/**
 * Convierte entre magnitudes distintas usando el factor del producto.
 *
 * El sentido importa: `factor` dice cuantas unidades base de `magnitudDe`
 * equivalen a UNA de `magnitudA`, asi que para ir de `de` a `a` se DIVIDE.
 */
export function convertirConEquivalencia(
  cantidad: string | number,
  desde: Unidad,
  hasta: Unidad,
  equivalencia: Equivalencia,
  decimales = 12,
): ResultadoConversion {
  const directa =
    equivalencia.magnitudDe === desde.magnitud && equivalencia.magnitudA === hasta.magnitud;
  const inversa =
    equivalencia.magnitudDe === hasta.magnitud && equivalencia.magnitudA === desde.magnitud;

  if (!directa && !inversa) {
    throw new ConversionImposible(
      `El factor de ${equivalencia.magnitudDe} a ${equivalencia.magnitudA} no sirve para `
      + `pasar de ${desde.magnitud} a ${hasta.magnitud}.`,
      { de: desde.magnitud, a: hasta.magnitud },
    );
  }

  const q = aEntero(cantidad);
  const f = aEntero(equivalencia.factor);
  if (f === BigInt(0)) {
    throw new ConversionImposible(
      'El factor de equivalencia es cero. Con eso no se puede convertir nada.',
    );
  }

  // A la unidad base de la magnitud de origen.
  const enBaseDe = mul(q, aEntero(desde.factorBase));
  // Salto de magnitud: dividir si va en el sentido del factor, multiplicar si no.
  const enBaseA = directa ? div(enBaseDe, f) : mul(enBaseDe, f);
  // De la base de destino a la unidad pedida.
  const r = div(enBaseA, aEntero(hasta.factorBase));

  const comoSeUso = directa
    ? `entre ${equivalencia.factor}`
    : `por ${equivalencia.factor}`;

  return {
    cantidad: aTexto(r, decimales),
    unidad: hasta.codigo,
    explicacion:
      `${aTexto(q, decimales)} ${desde.codigo} ${comoSeUso}`
      + `${equivalencia.descripcion ? ` (${equivalencia.descripcion})` : ''}`
      + ` = ${aTexto(r, decimales)} ${hasta.codigo}`,
    usoEquivalencia: true,
  };
}

/**
 * La puerta: convierte lo que se pueda y se DETIENE cuando falta el factor.
 *
 * Nunca toma el factor de otro producto ni uno "tipico": dos plasticos
 * distintos tienen densidades distintas y el costo saldria mal sin que nadie
 * lo note.
 */
export function convertir(
  cantidad: string | number,
  desde: Unidad,
  hasta: Unidad,
  equivalencias: Equivalencia[] = [],
  decimales = 12,
): ResultadoConversion {
  if (desde.magnitud === hasta.magnitud) {
    return convertirMismaMagnitud(cantidad, desde, hasta, decimales);
  }

  const util = equivalencias.find(
    (e) =>
      (e.magnitudDe === desde.magnitud && e.magnitudA === hasta.magnitud) ||
      (e.magnitudDe === hasta.magnitud && e.magnitudA === desde.magnitud),
  );

  if (!util) {
    throw new ConversionImposible(
      `No se puede pasar de ${desde.nombre} a ${hasta.nombre} sin la equivalencia de `
      + `este producto: falta capturar ${COMO_SE_PIDE[desde.magnitud].cuanto} hay por `
      + `cada ${COMO_SE_PIDE[hasta.magnitud].porCada}.`,
      { de: desde.magnitud, a: hasta.magnitud },
    );
  }

  return convertirConEquivalencia(cantidad, desde, hasta, util, decimales);
}

// ---------------------------------------------------------------------------
// Validador de orden de magnitud
//
// Escribiendo el plan nos equivocamos por MIL en un gramaje. Lo cazo
// recalcular el peso de una pieza en voz alta. Esto hace eso siempre: antes de
// guardar un factor, dice cuanto pesaria una pieza con el. Un error de
// magnitud se ve al instante; dentro de una hoja de calculo, no.
// ---------------------------------------------------------------------------

export interface AvisoFactor {
  /** 'bien' no impide guardar. 'revisar' pide confirmacion expresa. */
  nivel: 'bien' | 'revisar';
  /** Lo que se le enseña a la persona antes de guardar. */
  mensaje: string;
  /** El calculo de comprobacion, para que se vea de donde sale. */
  comprobacion?: string;
}

/** Rangos de cordura por par de magnitudes, en unidades base.
 *
 *  NO son limites de la fisica: son el intervalo donde cae lo que se fabrica
 *  en un taller. Fuera de ahi casi siempre hay un error de mil, y por eso el
 *  motor AVISA en vez de impedir: hay materiales legitimamente fuera de rango
 *  -una lamina de plomo, un aerogel- y a esos se les confirma y ya. */
const RANGOS: Record<string, { min: number; max: number; que: string }> = {
  // Densidad: un litro de lo que sea pesa entre 10 g y 25 kg.
  'MASA>VOLUMEN':    { min: 0.01,     max: 25,    que: 'la densidad' },
  // Gramaje: un metro cuadrado, entre 1 g (papel de seda) y 100 kg (placa).
  'MASA>SUPERFICIE': { min: 0.001,    max: 100,   que: 'el gramaje' },
  // Peso lineal: un metro, entre 0.1 g (hilo) y 500 kg (viga).
  'MASA>LONGITUD':   { min: 0.0001,   max: 500,   que: 'el peso por metro' },
  // Peso unitario: una pieza, entre 1 mg (lentejuela) y 2 t (maquina).
  'MASA>PIEZA':      { min: 0.000001, max: 2000,  que: 'el peso por pieza' },
  // Volumen por pieza: entre 1 microlitro y mil litros.
  'VOLUMEN>PIEZA':   { min: 0.000001, max: 1000,  que: 'el volumen por pieza' },
};

/**
 * Revisa un factor antes de guardarlo y devuelve lo que hay que enseñar.
 *
 * `cantidadEjemplo` es opcional y sirve para la frase util: con un gramaje y
 * el area de una bolsa, dice cuanto pesaria esa bolsa.
 */
export function revisarFactor(
  magnitudDe: Magnitud,
  magnitudA: Magnitud,
  factor: string | number,
  ejemplo?: { cantidad: string | number; unidad: string; nombre?: string },
): AvisoFactor {
  let f: bigint;
  try {
    f = aEntero(factor);
  } catch (e: any) {
    return { nivel: 'revisar', mensaje: e.message };
  }

  if (f <= BigInt(0)) {
    return {
      nivel: 'revisar',
      mensaje: 'El factor tiene que ser mayor que cero. Con cero o negativo no se puede convertir.',
    };
  }

  const rango = RANGOS[`${magnitudDe}>${magnitudA}`] || RANGOS[`${magnitudA}>${magnitudDe}`];
  const valor = Number(aTexto(f, 12));

  // La frase util: que pesaria una pieza con este factor.
  let comprobacion: string | undefined;
  if (ejemplo) {
    try {
      const q = aEntero(ejemplo.cantidad);
      const resultado = mul(q, f);
      const cosa = ejemplo.nombre ? `una ${ejemplo.nombre}` : 'una pieza';
      comprobacion =
        `Con este factor, ${cosa} de ${aTexto(q, 6)} ${ejemplo.unidad} `
        + `pesaría ${aTexto(resultado, 6)} kg (${aTexto(mul(resultado, aEntero(1000)), 2)} g).`;
    } catch {
      /* el ejemplo es ayuda, no requisito: si viene mal, se omite */
    }
  }

  if (!rango) {
    return {
      nivel: 'bien',
      mensaje: `Factor ${aTexto(f, 12)} para pasar de ${magnitudDe} a ${magnitudA}.`,
      comprobacion,
    };
  }

  if (valor < rango.min || valor > rango.max) {
    const lado = valor < rango.min ? 'bajo' : 'alto';
    const factorDeDiez = valor < rango.min
      ? Math.round(rango.min / valor)
      : Math.round(valor / rango.max);
    return {
      nivel: 'revisar',
      mensaje:
        `Revisa ${rango.que}: ${aTexto(f, 12)} se ve ${lado}. Lo normal está entre `
        + `${rango.min} y ${rango.max}. Si te equivocaste de unidad, el número sale `
        + `desviado unas ${factorDeDiez} veces. Puedes guardarlo igual si es correcto.`,
      comprobacion,
    };
  }

  return {
    nivel: 'bien',
    mensaje: `${rango.que.charAt(0).toUpperCase()}${rango.que.slice(1)} de ${aTexto(f, 12)}, dentro de lo normal.`,
    comprobacion,
  };
}

// ---------------------------------------------------------------------------
// Ayudas de calculo que piden los casos reales
// ---------------------------------------------------------------------------

/**
 * Gramaje a partir del calibre y la densidad, que es como vienen las fichas
 * de las peliculas plasticas.
 *
 *   1 m2 a 0.04 mm = 40 cm3 ; x 0.92 g/cm3 = 36.8 g  ->  0.0368 kg/m2
 */
export function gramajeDeCalibre(calibreMm: string | number, densidadGcm3: string | number): string {
  const c = aEntero(calibreMm);
  const d = aEntero(densidadGcm3);
  // cm3 por m2 = 10000 cm2 x (mm / 10) cm
  const cm3 = mul(aEntero(10000), div(c, aEntero(10)));
  const gramos = mul(cm3, d);
  return aTexto(div(gramos, aEntero(1000)), 12);   // a kg/m2
}

/** Poder calorifico y densidad a energia por litro: asi se compara el LP con la luz. */
export function energiaPorLitro(
  densidadKgL: string | number,
  poderCalorificoMJkg: string | number,
): string {
  const kwhPorKg = div(aEntero(poderCalorificoMJkg), aEntero('3.6'));
  return aTexto(mul(aEntero(densidadKgL), kwhPorKg), 12);
}

/** Se exportan para las pruebas de la aritmetica, no para uso general. */
export const _interno = { aEntero, aTexto, mul, div, ESCALA };
