/**
 * LOS NUMEROS QUE TECLEA UNA PERSONA.
 *
 *  POR QUE HACE FALTA UN ARCHIVO PARA ESTO
 *  `Number('1,250')` da NaN, y NaN atraviesa casi todo lo que se le ponga
 *  enfrente:
 *   · `NaN <= 0` es falso, asi que un «if (n <= 0) rechazar» lo deja pasar.
 *   · PostgreSQL acepta NaN en una columna NUMERIC y lo considera MAYOR que
 *     cualquier numero: un CHECK (valor >= 0) se cumple.
 *  O sea que una coma tecleada en la pantalla podia acabar guardada como un
 *  costo que no es un numero, sin que ni el codigo ni la base dijeran nada.
 *
 *  LAS COMAS SE RECHAZAN, NO SE QUITAN
 *  «1,250» es mil doscientos cincuenta para quien captura en Mexico, y uno y
 *  cuarto para quien trajo la cifra de una ficha europea. Adivinar cual de los
 *  dos es equivocarse por mil la mitad de las veces.
 *
 *  SE DEVUELVE EL TEXTO, NO UN NUMBER
 *  El NUMERIC de la base es exacto. Pasarlo por un flotante a medio camino lo
 *  deja de ser.
 */

import { ValidationError } from '../../middleware/errorHandler';

/* Sin notacion cientifica a proposito: nadie teclea 2.5e-7, y aceptarla dejaria
 * pasar un «1e5» que se quiso escribir de otro modo. */
const NUMERO = /^-?[0-9]*\.?[0-9]+$/;

const estaVacio = (v: unknown) => v == null || String(v).trim() === '';

function leer(v: unknown, que: string): string {
  const s = String(v).trim();
  if (!NUMERO.test(s)) {
    throw new ValidationError(
      `Revisa ${que}: "${s}" no se puede leer. Va sólo con números y punto `
      + 'decimal, sin comas ni letras: 1250 o 12.5.');
  }
  return s;
}

/**
 * Un dato obligatorio que tiene que ser mayor que cero.
 *
 * @param que     con su articulo: «la cantidad a producir», «el lote base».
 * @param explica una frase que diga que es ese dato, para quien lo dejo vacio o
 *                en cero porque no sabia que poner.
 */
export function exigirCantidad(v: unknown, que: string, explica?: string): string {
  const cola = explica ? ` ${explica}` : '';
  if (estaVacio(v)) throw new ValidationError(`Falta ${que}.${cola}`);
  const s = leer(v, que);
  if (Number(s) <= 0) {
    throw new ValidationError(`Revisa ${que}: tiene que ser mayor que cero.${cola}`);
  }
  return s;
}

/**
 * Un dato que se puede dejar vacio. Vacio da `null`, que no es lo mismo que
 * cero: «no se capturo» y «no cuesta nada» llevan a costos distintos.
 *
 * El cero vale, salvo que se diga lo contrario: una densidad de cero no existe,
 * una hora de mantenimiento a cero si.
 */
export function numeroOpcional(
  v: unknown, que: string, cero: 'vale' | 'no vale' = 'vale',
): string | null {
  if (estaVacio(v)) return null;
  const s = leer(v, que);
  if (Number(s) < 0) {
    throw new ValidationError(`Revisa ${que}: no puede ser menor que cero.`);
  }
  if (cero === 'no vale' && Number(s) === 0) {
    throw new ValidationError(
      `Revisa ${que}: tiene que ser mayor que cero. Si no se sabe, se deja vacío.`);
  }
  return s;
}
