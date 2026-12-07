/**
 * EL PERIODO DEL ESTADO DE CUENTA.
 *
 * No todo banco cierra a fin de mes: Banamex corta el 26, así que su estado va
 * del 27 de un mes al 26 del siguiente y ningún mes calendario lo describe.
 * Quien guarda el estado usa el periodo para encadenarlo con el anterior; si el
 * periodo sale mal, el enlace de saldos reclama siempre o —peor— calla cuando
 * debería reclamar.
 *
 * Lo que se prueba aquí es que el lector saca el periodo de las formas en que
 * los bancos lo escriben, y que NO inventa uno cuando no lo dice.
 */
import { detectarPeriodo, extraerMovimientos } from './extractor-movimientos.service';

describe('detectarPeriodo', () => {
  it('lee la forma larga, con el año al final (Banamex)', () => {
    const t = 'BANCO NACIONAL DE MEXICO\nPERIODO DEL 27 DE OCTUBRE AL 26 DE NOVIEMBRE DE 2026\nSaldo anterior';
    expect(detectarPeriodo(t)).toEqual({ inicio: '2026-10-27', fin: '2026-11-26' });
  });

  it('lee la forma larga aunque el renglón venga partido', () => {
    const t = 'DEL 27 DE OCTUBRE\nAL 26 DE NOVIEMBRE\nDE 2026';
    expect(detectarPeriodo(t)).toEqual({ inicio: '2026-10-27', fin: '2026-11-26' });
  });

  it('resuelve el cruce de año: del 27 de diciembre al 26 de enero de 2027', () => {
    const t = 'PERIODO DEL 27 DE DICIEMBRE AL 26 DE ENERO DE 2027';
    expect(detectarPeriodo(t)).toEqual({ inicio: '2026-12-27', fin: '2027-01-26' });
  });

  it('lee la forma corta con fechas completas', () => {
    const t = 'Periodo: 27/10/2026 al 26/11/2026';
    expect(detectarPeriodo(t)).toEqual({ inicio: '2026-10-27', fin: '2026-11-26' });
  });

  it('lee un mes cerrado a fin de mes, que es el caso de la mayoría', () => {
    const t = 'DEL 1 DE NOVIEMBRE AL 30 DE NOVIEMBRE DE 2026';
    expect(detectarPeriodo(t)).toEqual({ inicio: '2026-11-01', fin: '2026-11-30' });
  });

  it('NO inventa un periodo cuando el documento no lo dice', () => {
    const t = 'ESTADO DE CUENTA\nSALDO INICIAL 23,500.00\n6-JUL-26 TRANSFERENCIA SPEI ENVIADA 3,500.00 20,000.00';
    expect(detectarPeriodo(t)).toBeNull();
  });

  it('descarta un periodo al revés (texto que no era un periodo)', () => {
    /* «del 26 al 5» no es un periodo: o se leyó mal, o era otra cosa. Un
     * periodo invertido encadenaría el estado con el documento equivocado. */
    const t = 'DEL 26 DE NOVIEMBRE AL 5 DE NOVIEMBRE DE 2026';
    expect(detectarPeriodo(t)).toBeNull();
  });
});

describe('extraerMovimientos: el periodo viaja con el resultado', () => {
  it('cuelga el periodo de la carátula aunque el detalle no se haya podido leer', () => {
    const t = [
      'BANCO NACIONAL DE MEXICO, S.A.  BANCANET',
      'PERIODO DEL 27 DE OCTUBRE AL 26 DE NOVIEMBRE DE 2026',
      'Saldo anterior En pesos M.N. $1,746.25',
      'Saldo al corte $1,057.51',
    ].join('\n');
    const r = extraerMovimientos(t, { anio: 2026, mes: 11 });
    expect(r.periodo).toEqual({ inicio: '2026-10-27', fin: '2026-11-26' });
  });

  it('deja el periodo en null cuando el documento no lo declara', () => {
    const t = 'SALDO INICIAL 1,000.00\n6-JUL-26 PAGO 100.00 900.00\nSALDO FINAL 900.00';
    expect(extraerMovimientos(t, { anio: 2026, mes: 7 }).periodo).toBeNull();
  });
});
