/**
 * LA SIMULACIÓN QUE SE REVISÓ, Y NO OTRA.
 *
 * La especificación del piloto (BEOA730829LJ0) lo pide con todas sus letras:
 * «verificar que el estado de los datos siga siendo el mismo que se simuló» y
 * «si cambió el catálogo, invalidar la simulación y exigir una nueva».
 *
 * El agujero que esto tapa era silencioso: ejecutar vuelve a simular por dentro
 * —lo cual está bien— pero aplicaba lo que saliera ENTONCES. Si alguien daba de
 * alta tres cuentas mientras el administrador leía la simulación, se aplicaba un
 * plan que nadie había visto, y el reporte final cuadraba consigo mismo.
 */
import { huellaDeEstado } from './corregir-catalogo.service';

const ctas = (...pares: Array<[string, string]>) =>
  pares.map(([id, codigo]) => ({ id, codigo, nombre: 'X' }));

describe('la huella del estado analizado', () => {
  it('el mismo estado da la misma huella', () => {
    const a = huellaDeEstado('###.##', ctas(['i1', '101.01'], ['i2', '102.01']));
    const b = huellaDeEstado('###.##', ctas(['i1', '101.01'], ['i2', '102.01']));
    expect(a).toBe(b);
    expect(a).toHaveLength(16);
  });

  it('cambia si CAMBIA un código', () => {
    /* El caso del piloto: alguien renumeró a mano mientras se revisaba. */
    const antes = huellaDeEstado('###.##', ctas(['i1', '101.01'], ['i2', '102.01']));
    const ahora = huellaDeEstado('###.##', ctas(['i1', '101.01'], ['i2', '102.02']));
    expect(ahora).not.toBe(antes);
  });

  it('cambia si APARECE una cuenta', () => {
    /* El caso más probable de todos: un alta normal durante la revisión. */
    const antes = huellaDeEstado('###.##', ctas(['i1', '101.01']));
    const ahora = huellaDeEstado('###.##', ctas(['i1', '101.01'], ['i2', '102.01']));
    expect(ahora).not.toBe(antes);
  });

  it('cambia si DESAPARECE una cuenta', () => {
    const antes = huellaDeEstado('###.##', ctas(['i1', '101.01'], ['i2', '102.01']));
    const ahora = huellaDeEstado('###.##', ctas(['i1', '101.01']));
    expect(ahora).not.toBe(antes);
  });

  it('cambia si cambia la máscara configurada', () => {
    const antes = huellaDeEstado('###.##', ctas(['i1', '101.01']));
    const ahora = huellaDeEstado('#.##.###', ctas(['i1', '101.01']));
    expect(ahora).not.toBe(antes);
  });

  it('distingue (ninguna máscara) de una máscara vacía escrita', () => {
    expect(huellaDeEstado(null, ctas(['i1', '101.01'])))
      .toBe(huellaDeEstado('', ctas(['i1', '101.01'])));
  });

  it('NO confunde dos catálogos cuyos códigos se intercambian de dueño', () => {
    /* Si la huella sólo mirara el conjunto de códigos, un intercambio entre dos
     * cuentas daría la misma huella: el catálogo «no cambió» pero cada partida
     * histórica quedó colgando de otra cuenta. Por eso entra el id. */
    const antes = huellaDeEstado('###.##', ctas(['i1', '101.01'], ['i2', '102.01']));
    const ahora = huellaDeEstado('###.##', ctas(['i1', '102.01'], ['i2', '101.01']));
    expect(ahora).not.toBe(antes);
  });

  it('no se deja engañar por un código que contiene el separador interno', () => {
    /* `|` y `=` se usan para unir los campos. Dos catálogos distintos no deben
     * colisionar porque un código traiga esos caracteres. */
    const a = huellaDeEstado(null, ctas(['i1', 'A'], ['i2', 'B']));
    const b = huellaDeEstado(null, ctas(['i1', 'A|i2=B'], ['i2', '']));
    expect(a).not.toBe(b);
  });
});
