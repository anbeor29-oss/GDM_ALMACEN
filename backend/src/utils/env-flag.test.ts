/**
 * LAS BANDERAS DE ENTORNO QUE ENCIENDEN LOS RELOJES.
 *
 * POR QUÉ ESTA SUITE IMPORTA MÁS DE LO QUE PARECE
 *
 * Estas dos funciones de una línea deciden si los crons corren. Cuando fallan
 * no hay error, no hay excepción, no hay nada rojo: el reloj simplemente no
 * suena, deja un `info` que nadie lee y el buzón del SAT no se sincroniza
 * durante semanas. El síntoma llega tarde y disfrazado —«no me baja nada»— y se
 * diagnostica a ciegas.
 *
 * Ya pasó: el barrido de cumplimiento y la descarga del SAT estaban puestos en
 * `TRUE` y la comparación era `=== 'true'` exacta. Por eso existe el helper.
 *
 * Y el 15/12/2026 `ENABLE_BUZON_CRON` se capturó en Render otra vez como
 * **`TRUE`**, en mayúsculas. Hoy funciona. Lo que faltaba era algo que impidiera
 * que alguien «simplifique» el helper y lo rompa sin enterarse: el comentario de
 * arriba del archivo explica el porqué, pero un comentario no tumba una suite.
 */
import { banderaEncendida, banderaApagada } from './env-flag';

describe('banderaEncendida: lo que de verdad hay escrito en Render', () => {
  it('TRUE en mayusculas enciende — es el valor que esta puesto en produccion', () => {
    /* Si esta prueba cae, el buzón del SAT dejó de sincronizarse en producción
     * y nada más lo va a decir. */
    expect(banderaEncendida('TRUE')).toBe(true);
  });

  it.each(['true', 'TRUE', 'True', 'TrUe'])('«%s» enciende', (v) => {
    expect(banderaEncendida(v)).toBe(true);
  });

  it.each([
    [' true ', 'espacios de un pegado'],
    ['true\n', 'el enter que deja el textarea de Render'],
    ['\ntrue', 'un enter por delante'],
    ['\ttrue\t', 'tabuladores'],
    [' TRUE\n', 'las dos cosas a la vez'],
  ])('«%s» enciende (%s)', (v) => {
    /* El campo de Render es un textarea: al pegar un valor se cuela un salto de
     * línea con una facilidad pasmosa, y es invisible en pantalla. */
    expect(banderaEncendida(v)).toBe(true);
  });
});

describe('banderaEncendida: lo que NO debe encender', () => {
  it.each([
    [undefined, 'la variable no existe en Render'],
    [null, 'vino nula'],
    ['', 'se creo vacia'],
    ['   ', 'solo espacios'],
  ])('%s no enciende (%s)', (v, _porque) => {
    /* Un cron que se enciende solo porque la variable está vacía es peor que uno
     * apagado: sale a pedirle cosas al SAT sin que nadie lo haya decidido. */
    expect(banderaEncendida(v as any)).toBe(false);
  });

  it.each(['1', 'yes', 'si', 'sí', 'on', 'enabled', 'verdadero', 'y'])(
    '«%s» NO enciende: se tolera el formato, no se adivina la intencion', (v) => {
      /* Tolerar mayúsculas y espacios es corregir un descuido de captura; aceptar
       * `1` o `si` sería inventar un idioma propio que nadie documentó. Quien
       * escriba eso verá el cron apagado y lo corregirá. Peor sería lo contrario:
       * que `0` encendiera algo porque alguien decidió que «no vacío = sí». */
      expect(banderaEncendida(v)).toBe(false);
    });

  it('«false» no enciende, ni en mayusculas', () => {
    expect(banderaEncendida('false')).toBe(false);
    expect(banderaEncendida('FALSE')).toBe(false);
    expect(banderaEncendida(' False ')).toBe(false);
  });

  it('«truex» o «untrue» no encienden: es igualdad, no «contiene»', () => {
    /* Un `includes('true')` pasaría las pruebas de arriba y encendería con
     * `untrue`, que es justo lo contrario de lo que dice. */
    expect(banderaEncendida('truex')).toBe(false);
    expect(banderaEncendida('untrue')).toBe(false);
    expect(banderaEncendida('true false')).toBe(false);
  });
});

describe('banderaApagada: para lo que viene encendido de fabrica', () => {
  /* `ENABLE_SAT_LIMPIEZA_CRON` y compañía vienen encendidos por omisión y sólo
   * se apagan a propósito. Ahí la pregunta no es «¿dice true?» sino «¿alguien
   * dijo false explícitamente?», y la diferencia es todo. */

  it.each(['false', 'FALSE', 'False', ' false ', 'false\n'])('«%s» apaga', (v) => {
    expect(banderaApagada(v)).toBe(true);
  });

  it.each([
    [undefined, 'nadie la toco: sigue encendida de fabrica'],
    [null, 'nula'],
    ['', 'vacia'],
  ])('%s NO apaga (%s)', (v, _porque) => {
    /* ESTA ES LA REGLA QUE IMPORTA. Si una variable sin definir apagara, borrar
     * una bandera de Render apagaría la limpieza del SAT —y los XML se
     * acumularían sin que nadie lo pidiera—. Lo encendido por omisión sólo se
     * apaga diciéndolo. */
    expect(banderaApagada(v as any)).toBe(false);
  });

  it('«true» no apaga, y «0» tampoco', () => {
    expect(banderaApagada('true')).toBe(false);
    expect(banderaApagada('0')).toBe(false);
    expect(banderaApagada('no')).toBe(false);
  });
});

describe('las dos juntas', () => {
  it('nunca son las dos verdad a la vez', () => {
    for (const v of ['true', 'TRUE', 'false', 'FALSE', ' true ', '', '1', 'si', undefined]) {
      expect(banderaEncendida(v as any) && banderaApagada(v as any)).toBe(false);
    }
  });

  it('con la variable sin definir: ni enciende lo apagado ni apaga lo encendido', () => {
    /* El caso de «la variable no existe», que es el más común de todos: una
     * bandera nueva que todavía no se capturó en Render. Debe dejar cada cron
     * como venía de fábrica, sin sorpresas en ninguna dirección. */
    expect(banderaEncendida(undefined)).toBe(false);
    expect(banderaApagada(undefined)).toBe(false);
  });
});
