/**
 * FASE 6 — la cuenta del cierre de una orden, sin base de datos.
 *
 * Decidido con el usuario el 28/12/2026:
 *
 *  1. ENTREGAS PARCIALES AL ESTANDAR, AJUSTE AL CIERRE. Lo que se entrega antes
 *     de cerrar entra al almacen al costo estandar de la orden. Al cerrar, la
 *     ULTIMA entrega absorbe la diferencia contra el costo real. El kardex no
 *     revalua lo que ya entro, asi que la diferencia viaja en la ultima entrada.
 *     Si no cabe -no hay ultima entrega de buenas, o le tocaria un costo
 *     negativo porque el estandar fue alto- la ultima entra en cero y lo que
 *     sobra va a una VARIACION del periodo, visible y con su cifra. Entrar en
 *     cero y no al estandar es a proposito: al estandar el inventario quedaria
 *     inflado por toda la ultima entrega, y la variacion creceria igual.
 *
 *  2. MERMA CON TOLERANCIA EN LA RECETA (garantia G4). Hasta la tolerancia la
 *     merma es normal y encarece las buenas. Lo que pasa de ahi es anormal: su
 *     costo SALE del inventario al resultado, y cerrar con ella pide motivo.
 *     Sin tolerancia capturada, toda cuenta como anormal: es la manera de que
 *     alguien la mire en vez de esconderla en el costo.
 *
 * EL ORDEN DE LA CUENTA (el mismo del simulador, `costeo.ts`):
 *
 *   costo real  - subproductos y recuperables   = distribuible
 *   distribuible / (buenas + merma)             = costo de cada unidad procesada
 *   merma anormal x ese costo                   = sale al resultado
 *   distribuible - merma anormal                = costo de las buenas
 *   costo de las buenas / buenas                = costo unitario
 *
 * Restar los subproductos DESPUES de dividir repartiria un costo que nadie
 * pago; dividir solo entre las buenas sin separar la anormal meteria al
 * inventario el costo de una falla.
 *
 * G9, LOS CENTAVOS CUADRAN: cada importe se redondea a centavos UNA vez y el
 * ultimo se saca por diferencia, asi que
 *     costo real = subproductos + buenas + merma anormal            (al centavo)
 *     buenas     = entregado al estandar + ultima entrega + variacion (al centavo)
 * La base lo vuelve a exigir con dos CHECK en `orden_costos`.
 */
import { ValidationError } from '../../middleware/errorHandler';
import { _interno } from './unidades';

const { aEntero, aTexto, mul, div } = _interno;
const CERO = BigInt(0);
const CIEN = aEntero('100');

/** Pesos a centavos exactos, medio hacia arriba. */
function centavos(n: bigint): bigint {
  return aEntero(aTexto(n, 2));
}

/** «80.00», no «80». */
function pesos(n: bigint): string {
  const [e, d = ''] = aTexto(n, 2).split('.');
  return `${e}.${d.padEnd(2, '0')}`;
}

const legible = (n: bigint, dec = 2) =>
  Number(aTexto(n, dec)).toLocaleString('es-MX', { minimumFractionDigits: dec, maximumFractionDigits: dec });

// ===========================================================================
// 1. UNA ENTREGA PARCIAL
// ===========================================================================

/**
 * Con cuanto entra una entrega parcial de buenas: cantidad x estandar, a
 * centavos. Es lo que luego se descuenta al cerrar.
 */
export function valorAlEstandar(cantidad: string, estandarUnitario: string): string {
  return pesos(centavos(mul(aEntero(cantidad), aEntero(estandarUnitario))));
}

/**
 * Con cuanto entra un subproducto o un recuperable: lo que vale segun la
 * receta. No se ajusta al cerrar: lo que vale es lo que se resta del costo.
 * Sin valor capturado entra en cero, y se dice.
 */
export function valorDeSubproducto(cantidad: string, valorUnitario: string | null): string {
  if (valorUnitario == null) return '0.00';
  return pesos(centavos(mul(aEntero(cantidad), aEntero(valorUnitario))));
}

// ===========================================================================
// 2. EL CIERRE
// ===========================================================================

export interface SubproductoEntregado {
  nombre: string;
  cantidad: string;
  valorUnitario: string | null;
}

export interface DatosCierre {
  /** Material neto + mano de obra aplicada + maquina y energia estandar. */
  costoReal: string;
  /** TODOS los subproductos y recuperables de la orden, parciales y final. */
  subproductos: SubproductoEntregado[];
  /** Buenas que ya entraron en entregas parciales. */
  buenasPrevias: string;
  /** Los pesos con que entraron esas parciales (al estandar). */
  valorEntregadoPrevio: string;
  /** Buenas de la ultima entrega, la del cierre. Puede ser cero. */
  buenasFinales: string;
  /** Unidades rechazadas en toda la orden, en la unidad de la salida principal. */
  merma: string;
  /** El porcentaje de merma normal de la receta. NULL = no se capturo. */
  toleranciaPct: string | null;
  /** Para los avisos. */
  unidad: string;
}

export interface ResultadoCierre {
  costoReal: string;
  valorSubproductos: string;
  distribuible: string;
  buenas: string;
  merma: string;
  procesadas: string;
  mermaPct: string;
  toleranciaPct: string | null;
  mermaNormalPermitida: string;
  mermaAnormal: string;
  /** Costo de cada unidad procesada, buena o mala. */
  costoPorProcesada: string;
  costoMermaAnormal: string;
  costoBuenas: string;
  costoUnitario: string | null;
  valorEntregadoPrevio: string;
  /** Con cuanto entra la ultima entrega de buenas. */
  costoUltimaEntrega: string;
  unitarioUltimaEntrega: string | null;
  /** Lo que no cupo en la ultima entrega: va al resultado del periodo. */
  variacion: string;
  /** Cerrar con merma anormal pide motivo. */
  exigeMotivo: boolean;
  avisos: string[];
}

export function calcularCierre(d: DatosCierre): ResultadoCierre {
  const avisos: string[] = [];

  const real = centavos(aEntero(d.costoReal));
  if (real < CERO) throw new ValidationError('El costo de la orden salió negativo: revisa las devoluciones.');

  // --- Subproductos y recuperables: se restan ANTES de repartir -----------
  let valorSub = CERO;
  for (const s of d.subproductos) {
    if (s.valorUnitario == null) {
      avisos.push(`${s.nombre} entró sin valor: la receta no dice cuánto vale, así que no se le `
        + 'restó nada al costo de las buenas.');
    }
    valorSub += aEntero(valorDeSubproducto(s.cantidad, s.valorUnitario));
  }
  const distribuible = real - valorSub;
  if (distribuible < CERO) {
    throw new ValidationError(
      `Los subproductos y recuperables valen $${legible(valorSub)} y toda la orden costó `
      + `$${legible(real)}: dejarían las piezas buenas con costo negativo. Revisa el valor que `
      + 'la receta les da.');
  }

  // --- Lo procesado ---------------------------------------------------------
  const buenasPrevias = aEntero(d.buenasPrevias);
  const buenasFinales = aEntero(d.buenasFinales);
  const merma = aEntero(d.merma);
  if (buenasPrevias < CERO || buenasFinales < CERO || merma < CERO) {
    throw new ValidationError('Las cantidades no pueden ser negativas.');
  }
  const buenas = buenasPrevias + buenasFinales;
  const procesadas = buenas + merma;
  if (procesadas === CERO) {
    throw new ValidationError(
      'No se reportó nada: ni piezas buenas ni merma. Sin eso no hay entre qué repartir el costo.');
  }

  // --- La merma: normal hasta la tolerancia, anormal lo demas --------------
  let tol = CERO;
  if (d.toleranciaPct == null) {
    if (merma > CERO) {
      avisos.push('La receta no dice qué merma es normal: toda la merma cuenta como anormal y sale '
        + 'al resultado. Si una parte es normal, captura la tolerancia en una versión nueva de la receta.');
    }
  } else {
    tol = aEntero(d.toleranciaPct);
    if (tol < CERO || tol >= CIEN) throw new ValidationError('La tolerancia de merma va de 0 a menos de 100%.');
  }
  const permitida = div(mul(procesadas, tol), CIEN);
  let anormal = merma > permitida ? merma - permitida : CERO;

  const porProcesada = div(distribuible, procesadas);
  let costoAnormal: bigint;
  let costoBuenas: bigint;
  if (buenas === CERO) {
    /* Nada salio bueno: todo el costo es perdida. No hay a que piezas
     * cargarselo, asi que sale entero al resultado, sea cual sea la tolerancia. */
    anormal = merma;
    costoAnormal = distribuible;
    costoBuenas = CERO;
    avisos.push('No salió ninguna pieza buena: todo el costo de la orden sale al resultado como merma.');
  } else {
    costoAnormal = centavos(mul(anormal, porProcesada));
    costoBuenas = distribuible - costoAnormal;
  }

  const mermaPct = div(mul(merma, CIEN), procesadas);
  if (anormal > CERO && buenas > CERO) {
    avisos.push(`La merma fue de ${legible(mermaPct)}% y la receta tolera `
      + `${d.toleranciaPct == null ? 'nada' : `${legible(tol)}%`}: `
      + `${legible(anormal, 2)} ${d.unidad} son merma anormal y sus $${legible(costoAnormal)} salen al `
      + 'resultado del periodo, no al inventario.');
  }

  const costoUnitario = buenas > CERO ? div(costoBuenas, buenas) : null;

  // --- La ultima entrega absorbe la diferencia -----------------------------
  const previo = centavos(aEntero(d.valorEntregadoPrevio));
  let ultima = costoBuenas - previo;
  let variacion = CERO;
  let unitarioUltima: bigint | null = null;

  if (buenasFinales > CERO && ultima >= CERO) {
    unitarioUltima = div(ultima, buenasFinales);
  } else {
    /* No cabe: la ultima entrega (si la hay) entra en cero y la diferencia
     * completa se reconoce como variacion. */
    ultima = CERO;
    unitarioUltima = buenasFinales > CERO ? CERO : null;
    variacion = costoBuenas - previo;
    if (variacion !== CERO) {
      avisos.push(
        (buenasFinales > CERO
          ? 'Las entregas parciales entraron a un estándar más alto que el costo real: la última '
            + 'entrega entra en cero y '
          : 'Todas las buenas ya habían entrado al estándar y no hay última entrega que absorba la '
            + 'diferencia: ')
        + `$${legible(variacion < CERO ? -variacion : variacion)} `
        + `${variacion > CERO ? 'que faltaron' : 'que sobraron'} van al resultado del periodo como variación.`);
    }
  }

  return {
    costoReal: pesos(real),
    valorSubproductos: pesos(valorSub),
    distribuible: pesos(distribuible),
    buenas: aTexto(buenas, 6),
    merma: aTexto(merma, 6),
    procesadas: aTexto(procesadas, 6),
    mermaPct: aTexto(mermaPct, 4),
    toleranciaPct: d.toleranciaPct == null ? null : aTexto(tol, 4),
    mermaNormalPermitida: aTexto(permitida, 6),
    mermaAnormal: aTexto(anormal, 6),
    costoPorProcesada: aTexto(porProcesada, 6),
    costoMermaAnormal: pesos(costoAnormal),
    costoBuenas: pesos(costoBuenas),
    costoUnitario: costoUnitario == null ? null : aTexto(costoUnitario, 6),
    valorEntregadoPrevio: pesos(previo),
    costoUltimaEntrega: pesos(ultima),
    unitarioUltimaEntrega: unitarioUltima == null ? null : aTexto(unitarioUltima, 6),
    variacion: pesos(variacion),
    exigeMotivo: anormal > CERO,
    avisos,
  };
}
