/**
 * Redondeo de dinero en pantalla — el espejo de backend/src/modules/cfdi/decimales.ts.
 *
 * POR QUÉ EXISTE
 * El total que ve el usuario mientras captura tiene que ser EL MISMO que se
 * guarda y el mismo que se declara en el XML. Si la pantalla suma los importes
 * sin redondear y el backend redondea renglón por renglón, con cuatro
 * conceptos al 16% ya se separan dos centavos: la pantalla dice 1,400.00, la
 * base guarda 1,400.02 y al timbrar el PAC —o nuestra propia guardia de
 * totales— frena la factura. Pasó de verdad; está en ERRORES_Y_SOLUCIONES.
 *
 * LA REGLA, UNA SOLA
 * Se redondea CADA RENGLÓN a los decimales de la moneda y después se suma.
 * Nunca al revés. Aquí y en el backend, en el mismo lugar.
 *
 * Este archivo no importa nada del backend a propósito: son dos compilaciones
 * distintas. Si cambias la regla, cámbiala en los dos.
 */

/**
 * Redondea a `dec` decimales, medio hacia arriba, limpiando el ruido binario.
 *
 * `Math.round(1.005 * 100) / 100` da 1.00, no 1.01: en binario 1.005 es
 * 1.00499999999999989. Escalamos primero y recortamos a 12 cifras
 * significativas antes de redondear, que es donde vive el ruido.
 */
export function redondea(n: number | string | null | undefined, dec = 2): number {
  const v = Number(n);
  if (!isFinite(v)) return 0;
  const f = Math.pow(10, dec);
  const escalado = v * f;
  const limpio = Math.abs(escalado) < 1e12 ? Number(escalado.toPrecision(12)) : escalado;
  return Math.round(limpio) / f;
}

/** Atajo a 2 decimales (todas las monedas que facturamos hoy). */
export function r2(n: number | string | null | undefined): number {
  return redondea(n, 2);
}
