/**
 * LO QUE SE TECLEA EN UN CAMPO DE NÚMERO.
 *
 * `Number('1,5')` da NaN, y NaN se cuela sin hacer ruido: una vista previa
 * enseña «= NaN kWh», y como `Math.abs(NaN) > 0.01` es falso, el botón que se
 * apaga mientras algo no cuadra se queda encendido.
 *
 * Quien manda es el servidor (`produccion/captura.ts`), que rechaza la coma y
 * explica por qué. Esto sólo evita enseñar un disparate mientras se escribe.
 */

/** El número tecleado. En blanco vale 0; si no se puede leer, `null`. */
export function leerNumero(v: string): number | null {
  const s = v.trim();
  if (!s) return 0;
  return /^\d*\.?\d+$/.test(s) ? Number(s) : null;
}

/** ¿Sirve como cantidad? Sólo dígitos y punto, y mayor que cero. */
export const esCantidad = (v: string) => (leerNumero(v) ?? 0) > 0;
