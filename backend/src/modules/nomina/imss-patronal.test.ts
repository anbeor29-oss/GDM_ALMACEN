/**
 * La escala de Cesantía y Vejez del patrón (LSS art. 168 fr. II y transitorio
 * Segundo del decreto DOF 16/12/2020).
 */
import * as fs from 'fs';
import * as path from 'path';
import { porcentajeCv, TasasImss } from './imss-patronal.service';

/* Escala 2026 tal como está en la base (renglón 1 = «1.00 SM»). */
const ESCALA_2026: TasasImss['escalaCv'] = [
  { desde_uma: 0.00, hasta_uma: null, es_minimo: true,  patron_pct: 3.150 },
  { desde_uma: 1.01, hasta_uma: 1.50, es_minimo: false, patron_pct: 3.676 },
  { desde_uma: 1.51, hasta_uma: 2.00, es_minimo: false, patron_pct: 4.851 },
  { desde_uma: 2.01, hasta_uma: 2.50, es_minimo: false, patron_pct: 5.556 },
  { desde_uma: 2.51, hasta_uma: 3.00, es_minimo: false, patron_pct: 6.026 },
  { desde_uma: 3.01, hasta_uma: 3.50, es_minimo: false, patron_pct: 6.361 },
  { desde_uma: 3.51, hasta_uma: 4.00, es_minimo: false, patron_pct: 6.613 },
  { desde_uma: 4.01, hasta_uma: null, es_minimo: false, patron_pct: 7.513 },
];
const SM = 315.04;
const UMA = 117.31;

describe('porcentajeCv', () => {
  it('al salario mínimo, la tasa base', () => {
    expect(porcentajeCv(SM, SM, UMA, ESCALA_2026)).toBe(3.150);
  });

  it('un centavo arriba del mínimo ya es la escala (2.69 UMA en 2026 → «2.51 a 3.00»)', () => {
    expect(porcentajeCv(SM + 0.01, SM, UMA, ESCALA_2026)).toBe(6.026);
  });

  it('dentro de un renglón, su tasa', () => {
    expect(porcentajeCv(2.75 * UMA, SM, UMA, ESCALA_2026)).toBe(6.026);
    expect(porcentajeCv(10 * UMA, SM, UMA, ESCALA_2026)).toBe(7.513);
  });

  it('en el tope exacto de un renglón, ese renglón', () => {
    expect(porcentajeCv(3.00 * UMA, SM, UMA, ESCALA_2026)).toBe(6.026);
  });

  /* ERRORES #212: entre 3.00 y 3.01 no había renglón y se cobraba la MÁS ALTA
   * (7.513 %). «3.01 a 3.50» se lee «más de 3.00 y hasta 3.50». (Con el mínimo
   * de 2026 —2.69 UMA— lo de abajo de 2.69 UMA ya es la tasa base.) */
  it('en el hueco de una centésima entre renglones, el renglón de arriba, no la tasa máxima', () => {
    expect(porcentajeCv(3.005 * UMA, SM, UMA, ESCALA_2026)).toBe(6.361);
    expect(porcentajeCv(3.505 * UMA, SM, UMA, ESCALA_2026)).toBe(6.613);
    expect(porcentajeCv(4.005 * UMA, SM, UMA, ESCALA_2026)).toBe(7.513);
  });

  it('el orden en que lleguen los renglones no cambia el resultado', () => {
    const revuelta = [...ESCALA_2026].reverse();
    expect(porcentajeCv(3.005 * UMA, SM, UMA, revuelta)).toBe(6.361);
    expect(porcentajeCv(1.2 * UMA, 0, UMA, revuelta)).toBe(3.676);
  });

  it('sin escala, cero (y el reporte lo dice aparte)', () => {
    expect(porcentajeCv(500, SM, UMA, [])).toBe(0);
  });
});

describe('la migración 2023–2030 contra el DOF', () => {
  const sql = fs.readFileSync(
    path.join(__dirname, '../../database/migrations/2026-12-31b_cuotas_imss_2023_2030.sql'), 'utf8');
  const filas = [...sql.matchAll(/\((20\d\d),(\d),([\d.]+),(NULL(?:::numeric)?|[\d.]+),(true|false),([\d.]+)\)/g)]
    .map((m) => ({ anio: +m[1], renglon: +m[2], pct: +m[6], minimo: m[5] === 'true' }));
  const columna = (anio: number) =>
    filas.filter((f) => f.anio === anio).sort((a, b) => a.renglon - b.renglon).map((f) => f.pct);

  it('trae ocho renglones por año, de 2023 a 2030', () => {
    for (let a = 2023; a <= 2030; a++) expect(columna(a)).toHaveLength(8);
    expect(filas).toHaveLength(64);
  });

  /* Texto del art. 168 fr. II a), tal como lo publica el DOF del 16/12/2020. */
  it('2030 es la tabla definitiva del art. 168', () => {
    expect(columna(2030)).toEqual([3.150, 4.202, 6.552, 7.962, 8.902, 9.573, 10.077, 11.875]);
  });

  it('2026 es la que NEXO ya tenía validada', () => {
    expect(columna(2026)).toEqual(ESCALA_2026.map((e) => e.patron_pct));
  });

  it('el renglón del salario mínimo se queda en 3.150 % todos los años', () => {
    for (let a = 2023; a <= 2030; a++) expect(columna(a)[0]).toBe(3.150);
    expect(filas.filter((f) => f.minimo).every((f) => f.renglon === 1)).toBe(true);
  });

  it('cada renglón sube año con año (la reforma es gradual, nunca baja)', () => {
    for (let r = 1; r < 8; r++) {
      for (let a = 2024; a <= 2030; a++) {
        expect(columna(a)[r]).toBeGreaterThan(columna(a - 1)[r]);
      }
    }
  });
});
