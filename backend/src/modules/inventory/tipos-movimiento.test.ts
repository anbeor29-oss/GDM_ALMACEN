/**
 * LOS TIPOS DE MOVIMIENTO ESTAN EN TRES SITIOS Y TIENEN QUE CUADRAR.
 *
 * El propio kardex lo avisa en su comentario:
 *
 *   «Un tipo que se olvide no rompe nada: simplemente dejaria de contarse, y
 *    el saldo saldria mal sin avisar.»
 *
 * Esa es la peor clase de fallo: el sistema no protesta, el reporte sale, los
 * numeros estan mal y nadie lo nota hasta que alguien cuenta a mano.
 *
 * Paso justo por ahi al anadir los tipos de produccion en la fase 4: los puse
 * en `inventory.service` y el motor los acepto tan contento, pero el kardex no
 * los habria contado. Estas pruebas no comprueban que MIS tipos esten, sino
 * que NO FALTE NINGUNO — para que al proximo que alguien anada le pase lo
 * mismo que a mi, pero en rojo y antes de desplegar.
 *
 * La cuarta copia vive en el frontend (`MOVEMENT_LABEL` en Inventory.tsx) y en
 * el CHECK de la base. Esas dos no se pueden importar desde aqui; estan
 * anotadas al final.
 */

import { IN_TYPES, OUT_TYPES, MovementType } from './inventory.service';
import { ENTRADAS, SALIDAS, NOMBRE } from './kardex.service';

/** Los tipos que el motor de inventario reconoce. Es la fuente de verdad. */
const DEL_MOTOR: MovementType[] = [...IN_TYPES, ...OUT_TYPES];
/** Los que el kardex cuenta para armar el saldo. */
const DEL_KARDEX: string[] = [...ENTRADAS, ...SALIDAS];

describe('EL KARDEX CUENTA TODOS LOS TIPOS QUE EL MOTOR ACEPTA', () => {
  it('ninguno del motor se queda fuera del kardex', () => {
    const olvidados = DEL_MOTOR.filter((t) => !DEL_KARDEX.includes(t));
    expect(olvidados).toEqual([]);
  });

  it('y el kardex no cuenta ninguno que el motor no acepte', () => {
    /* Al reves tambien importa: un tipo en el kardex que el motor rechaza es
     * un tipo que nunca va a existir, y su presencia hace creer que se
     * contempla algo que no. */
    const fantasmas = DEL_KARDEX.filter((t) => !(DEL_MOTOR as string[]).includes(t));
    expect(fantasmas).toEqual([]);
  });

  it('una entrada del motor es una entrada del kardex, no una salida', () => {
    for (const t of IN_TYPES) {
      expect((ENTRADAS as readonly string[])).toContain(t);
      expect((SALIDAS as readonly string[])).not.toContain(t);
    }
  });

  it('y una salida es una salida', () => {
    for (const t of OUT_TYPES) {
      expect((SALIDAS as readonly string[])).toContain(t);
      expect((ENTRADAS as readonly string[])).not.toContain(t);
    }
  });

  it('ningun tipo esta en las dos listas del motor', () => {
    /* Si uno estuviera en las dos, `applyMovementTx` lo tomaria por entrada
     * -comprueba isIn primero- y una salida aumentaria la existencia. */
    const enAmbas = IN_TYPES.filter((t) => OUT_TYPES.includes(t));
    expect(enAmbas).toEqual([]);
  });
});

describe('TODOS TIENEN NOMBRE LEGIBLE', () => {
  it('porque el reporte lo lee gente de almacen, no de TI', () => {
    const sinNombre = DEL_MOTOR.filter((t) => !NOMBRE[t]);
    expect(sinNombre).toEqual([]);
  });

  it('y ningun nombre esta vacio ni es el propio codigo', () => {
    for (const t of DEL_MOTOR) {
      expect(NOMBRE[t].trim().length).toBeGreaterThan(2);
      expect(NOMBRE[t]).not.toBe(t);
    }
  });

  it('dos tipos distintos no comparten nombre', () => {
    /* «Ajuste» para dos cosas distintas deja al de almacen sin forma de
     * saber cual mirar. */
    const nombres = DEL_MOTOR.map((t) => NOMBRE[t]);
    expect(new Set(nombres).size).toBe(nombres.length);
  });
});

describe('LOS TIPOS DE PRODUCCION, EN CONCRETO', () => {
  it('el consumo SALE y la devolucion ENTRA', () => {
    expect(OUT_TYPES).toContain('PRODUCTION_OUT');
    expect(IN_TYPES).toContain('PRODUCTION_RETURN');
    expect(IN_TYPES).toContain('PRODUCTION_IN');
  });

  it('NO SE LLAMAN «AJUSTE»', () => {
    /* Un ajuste es «conte y habia otra cosa»; un consumo de produccion es «me
     * lo lleve para fabricar». Van a cuentas contables distintas en la fase 7,
     * asi que el kardex tiene que poder separarlos. */
    expect(NOMBRE.PRODUCTION_OUT).not.toMatch(/ajuste/i);
    expect(NOMBRE.PRODUCTION_OUT).toMatch(/producci/i);
    expect(NOMBRE.PRODUCTION_RETURN).toMatch(/producci/i);
  });
});

/* PENDIENTE, y a sabiendas: hay dos copias mas de esta lista que no se pueden
 * comprobar desde aqui.
 *
 *  · `MOVEMENT_LABEL` en frontend/src/pages/Inventory.tsx — un tipo que falte
 *    sale sin etiqueta en la pantalla. Se actualizo a mano en la fase 4.
 *  · El CHECK `inventory_movements_movement_type_check` en la base — un tipo
 *    que falte revienta el INSERT con 23514. Lo comprueba el ensayo
 *    `scripts/ensayo/ordenes.ts`, que si habla con Postgres.
 *
 * Anotado en docs/PENDIENTES.md: lo que de verdad resuelve esto es que la
 * lista viva en UN sitio y los demas la importen. */
