/** Días de descanso obligatorio — LFT art. 74. */
import { diasDescansoObligatorio, diasDescansoEnRango, enesimoLunes, diaDeLaSemana } from './dias-descanso';

const fechas = (anio: number) => diasDescansoObligatorio(anio).map((d) => d.fecha);

describe('2027 (cotejado contra el art. 74 y el calendario)', () => {
  test('los siete fijos y la jornada electoral federal', () => {
    expect(fechas(2027)).toEqual([
      '2027-01-01', '2027-02-01', '2027-03-15', '2027-05-01',
      '2027-06-06', '2027-09-16', '2027-11-15', '2027-12-25',
    ]);
  });
  test('días de la semana', () => {
    const d = Object.fromEntries(diasDescansoObligatorio(2027).map((x) => [x.fecha, diaDeLaSemana(x.fecha)]));
    expect(d['2027-01-01']).toBe('viernes');
    expect(d['2027-02-01']).toBe('lunes');
    expect(d['2027-03-15']).toBe('lunes');
    expect(d['2027-05-01']).toBe('sábado');   // la LFT no lo recorre
    expect(d['2027-06-06']).toBe('domingo');
    expect(d['2027-11-15']).toBe('lunes');
    expect(d['2027-12-25']).toBe('sábado');
  });
  test('no hay 1o. de octubre en 2027', () => {
    expect(fechas(2027)).not.toContain('2027-10-01');
  });
});

test('2026: lunes de febrero, marzo y noviembre', () => {
  expect(fechas(2026)).toEqual([
    '2026-01-01', '2026-02-02', '2026-03-16', '2026-05-01',
    '2026-09-16', '2026-11-16', '2026-12-25',
  ]);
});

test('fr. VII: 1o. de octubre en 2024 y 2030; 1o. de diciembre en 2018', () => {
  expect(fechas(2024)).toContain('2024-10-01');
  expect(fechas(2030)).toContain('2030-10-01');
  expect(fechas(2018)).toContain('2018-12-01');
  expect(fechas(2025)).not.toContain('2025-10-01');
});

test('antes de la reforma de 2006 no se calcula', () => {
  expect(diasDescansoObligatorio(2005)).toEqual([]);
});

test('enesimoLunes cuando el mes empieza en lunes', () => {
  expect(enesimoLunes(2027, 3, 1)).toBe('2027-03-01');
  expect(enesimoLunes(2027, 3, 3)).toBe('2027-03-15');
});

describe('días en un periodo', () => {
  test('quincena con el 1o. de enero', () => {
    const r = diasDescansoEnRango('2027-01-01', '2027-01-15');
    expect(r.map((d) => d.fecha)).toEqual(['2027-01-01']);
    expect(r[0].dia).toBe('viernes');
  });
  test('los extremos cuentan', () => {
    expect(diasDescansoEnRango('2026-12-20', '2027-01-01').map((d) => d.fecha)).toEqual(['2026-12-25', '2027-01-01']);
  });
  test('periodo sin festivos', () => {
    expect(diasDescansoEnRango('2027-01-02', '2027-01-31')).toEqual([]);
  });
  test('fechas malas no truenan', () => {
    expect(diasDescansoEnRango('', '2027-01-31')).toEqual([]);
    expect(diasDescansoEnRango('2027-02-01', '2027-01-01')).toEqual([]);
  });
});
