/**
 * La UMA PROPUESTA a partir del INPC.
 *
 * El INEGI publica el método: la UMA del año se obtiene multiplicando la del
 * año anterior por uno más la variación anual del INPC de diciembre. El
 * mensual es el diario × 30.4 y el anual es el mensual × 12.
 *
 * NEXO ya baja el INPC solo, así que puede PROPONER la UMA. La propuesta no
 * confirma nada: el ejercicio queda sin firmar hasta que alguien lo coteje
 * contra el boletín. Estas pruebas cubren la aritmética y, sobre todo, los
 * casos en que NO hay con qué proponer —que es cuando una cifra inventada
 * haría más daño que una ausente—.
 *
 * No necesita base: se le ponen a `query` las filas que devolvería.
 */
jest.mock('../../config/database', () => ({ query: jest.fn() }));

import { query } from '../../config/database';
import { propuestaUma } from './indicadores.service';

const consulta = query as unknown as jest.Mock;

/** Monta las dos consultas que hace la función: UMA previa, luego INPC. */
function monta(umaPrevia: number | null, inpc: Array<{ anio: number; valor: number }>) {
  consulta.mockReset();
  consulta
    .mockResolvedValueOnce({ rows: umaPrevia === null ? [] : [{ uma_diaria: umaPrevia }] })
    .mockResolvedValueOnce({ rows: inpc });
}

describe('la aritmética', () => {
  it('aplica la variación del INPC de diciembre a la UMA anterior', async () => {
    // INPC 100 → 105 es 5 %: una UMA de 100.00 pasa a 105.00.
    monta(100, [{ anio: 2026, valor: 105 }, { anio: 2025, valor: 100 }]);
    const r = await propuestaUma(2027);
    expect(r.propuesta).toEqual({ umaDiaria: 105, umaMensual: 3192, umaAnual: 38304 });
  });

  it('el mensual es el diario × 30.4 y el anual el mensual × 12', async () => {
    monta(100, [{ anio: 2026, valor: 100 }, { anio: 2025, valor: 100 }]);
    const r = await propuestaUma(2027);
    expect(r.propuesta!.umaDiaria).toBe(100);
    expect(r.propuesta!.umaMensual).toBe(3040);       // 100 × 30.4
    expect(r.propuesta!.umaAnual).toBe(36480);        // 3040 × 12
  });

  it('redondea a dos decimales, como se publica', async () => {
    // 113.14 × (1 + 3.6857 %) = 117.3098… → 117.31
    monta(113.14, [{ anio: 2025, valor: 103.6857 }, { anio: 2024, valor: 100 }]);
    const r = await propuestaUma(2026);
    expect(r.propuesta!.umaDiaria).toBe(117.31);
    expect(r.propuesta!.umaMensual).toBe(3566.22);    // 117.31 × 30.4
  });

  it('con deflación la UMA baja, no se queda igual', async () => {
    monta(100, [{ anio: 2026, valor: 98 }, { anio: 2025, valor: 100 }]);
    const r = await propuestaUma(2027);
    expect(r.propuesta!.umaDiaria).toBe(98);
  });

  it('informa con qué números se calculó', async () => {
    monta(113.14, [{ anio: 2025, valor: 104 }, { anio: 2024, valor: 100 }]);
    const r = await propuestaUma(2026);
    expect(r.base).toEqual({
      umaPrevia: 113.14, inpcDiciembreAnterior: 104, inpcDiciembrePrevio: 100, variacionPct: 4,
    });
    expect(r.metodo).toContain('diciembre 2025');
    expect(r.metodo).toContain('diciembre 2024');
  });
});

describe('cuando NO hay con qué proponer', () => {
  it('sin la UMA del año anterior, no inventa nada', async () => {
    monta(null, [{ anio: 2026, valor: 105 }, { anio: 2025, valor: 100 }]);
    const r = await propuestaUma(2027);
    expect(r.propuesta).toBeNull();
    expect(r.falta).toContain('la UMA de 2026');
  });

  it('sin el INPC de diciembre, dice cuál falta y dónde se baja', async () => {
    monta(117.31, [{ anio: 2025, valor: 100 }]);     // falta diciembre de 2026
    const r = await propuestaUma(2027);
    expect(r.propuesta).toBeNull();
    expect(r.falta).toContain('INPC de diciembre de 2026');
    expect(r.falta).toContain('mediados de enero');
  });

  it('sin ninguno de los dos INPC, los nombra a los dos', async () => {
    monta(117.31, []);
    const r = await propuestaUma(2027);
    expect(r.propuesta).toBeNull();
    expect(r.falta).toContain('diciembre de 2026');
    expect(r.falta).toContain('diciembre de 2025');
  });

  it('un año fuera de rango se rechaza sin tocar la base', async () => {
    consulta.mockReset();
    const r = await propuestaUma(1999);
    expect(r.propuesta).toBeNull();
    expect(consulta).not.toHaveBeenCalled();
  });
});
