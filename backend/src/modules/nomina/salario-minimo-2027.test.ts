/**
 * Salarios mínimos 2027 — que el número correcto llegue a donde decide dinero.
 *
 * POR QUÉ ESTA PRUEBA
 * El salario mínimo no se "usa" en un solo lugar: decide quién queda exento de
 * la cuota obrera del IMSS (Art. 36 LSS), hasta dónde se puede descontar
 * (Art. 97 y 110 LFT) y cuánto se paga de finiquito a quien gana el mínimo.
 * Un dedo cambiado en la migración no rompe nada visible: sólo hace que, todo
 * 2027, a alguien se le descuente de más.
 *
 * Aquí se cotejan las dos cifras contra la publicación de la CONASAMI
 * —boletín 09/2026 del 07/12/2026, vigentes desde el 01/01/2027— y se
 * comprueba que el motor cambia de respuesta con ellas.
 */
import fs from 'fs';
import path from 'path';
import { calcularImssObrero, calcularIsr, smgDeZona, Ejercicio } from './motor';

/* ── Lo que dice la publicación, tecleado una sola vez ── */
const PUBLICADO = {
  general2026: 315.04,
  general2027: 348.12,
  alzaGeneral: 0.105,     // +10.5 %
  frontera2026: 440.87,
  frontera2027: 462.91,
  alzaFrontera: 0.05,     // +5.0 %
};

const MIGRACION = path.join(
  __dirname, '..', '..', 'database', 'migrations', '2026-12-08b_salario_minimo_2027.sql',
);

/* El ejercicio 2027 tal como lo siembra la migración: salarios nuevos, y sin
 * tarifa del Art. 96 ni subsidio, porque el SAT no los había publicado. */
const E2027: Ejercicio = {
  anio: 2027,
  umaDiaria: 117.31,      // la de 2026: la UMA entra en vigor el 1 de febrero
  umaMensual: 3566.22,
  umiDiaria: 100.81,
  smgGeneral: PUBLICADO.general2027,
  smgFrontera: PUBLICADO.frontera2027,
  tarifaIsr: [],
  subsidio: [],
};

describe('salarios mínimos 2027 (CONASAMI, boletín 09/2026)', () => {
  it('la migración siembra las dos cifras publicadas', () => {
    const sql = fs.readFileSync(MIGRACION, 'utf8');
    expect(sql).toContain('348.12');
    expect(sql).toContain('462.91');
    /* Que estén los dos y en el renglón de 2027, no sueltos en un comentario. */
    expect(sql).toContain('(2027, 117.31, 3566.22, 100.81, 348.12, 462.91,');
  });

  it('las cifras cuadran con los porcentajes que anunció la CONASAMI', () => {
    const general = PUBLICADO.general2026 * (1 + PUBLICADO.alzaGeneral);
    const frontera = PUBLICADO.frontera2026 * (1 + PUBLICADO.alzaFrontera);
    /* Al centavo: 315.04 × 1.105 = 348.1192 → 348.12 publicado.
     *             440.87 × 1.05  = 462.9135 → 462.91 publicado. */
    expect(general).toBeCloseTo(PUBLICADO.general2027, 1);
    expect(frontera).toBeCloseTo(PUBLICADO.frontera2027, 1);
  });

  it('la frontera sigue arriba del general (si no, la exención sale al revés)', () => {
    expect(PUBLICADO.frontera2027).toBeGreaterThan(PUBLICADO.general2027);
    expect(smgDeZona(E2027, 'general')).toBe(348.12);
    expect(smgDeZona(E2027, 'frontera_norte')).toBe(462.91);
  });
});

describe('a quién le cambia el dinero con el mínimo de 2027', () => {
  /* ESTE ES EL CASO QUE IMPORTA. Quien ganaba el mínimo de 2026 —$315.04— y no
   * recibe aumento queda, en 2027, POR DEBAJO del mínimo: la cuota obrera del
   * IMSS la absorbe el patrón completa (Art. 36 LSS). Con la cifra vieja
   * sembrada se le seguiría descontando. */
  it('un salario de $330 ya no paga cuota obrera en 2027', () => {
    const e2026: Ejercicio = { ...E2027, anio: 2026, smgGeneral: PUBLICADO.general2026 };
    expect(calcularImssObrero(330, 345, 7, 'general', e2026).total).toBeGreaterThan(0);
    expect(calcularImssObrero(330, 345, 7, 'general', E2027).total).toBe(0);
  });

  it('el umbral queda exactamente en $348.12', () => {
    expect(calcularImssObrero(348.12, 365, 7, 'general', E2027).total).toBe(0);
    expect(calcularImssObrero(348.13, 365, 7, 'general', E2027).total).toBeGreaterThan(0);
  });

  it('en la frontera el umbral es $462.91', () => {
    expect(calcularImssObrero(462.91, 480, 7, 'frontera_norte', E2027).total).toBe(0);
    expect(calcularImssObrero(462.92, 480, 7, 'frontera_norte', E2027).total).toBeGreaterThan(0);
  });
});

describe('lo que 2027 todavía NO trae', () => {
  /* La migración sube el salario mínimo y NADA MÁS: la tarifa del Art. 96 sale
   * del Anexo 8 de la RMF 2027, que el SAT publica a fin de diciembre. Que el
   * cálculo se DETENGA es el comportamiento correcto — retener con la tabla de
   * 2026 sería un error que nadie nota hasta la declaración anual. */
  it('sin tarifa del Art. 96, el ISR de 2027 se detiene en vez de usar la de 2026', () => {
    expect(() => calcularIsr(20000, 'MENSUAL', E2027)).toThrow(/No hay tarifa/);
    expect(() => calcularIsr(20000, 'MENSUAL', E2027)).toThrow(/2027/);
  });

  it('el ejercicio nace sin confirmar y lo dice en su origen', () => {
    const sql = fs.readFileSync(MIGRACION, 'utf8');
    expect(sql).toContain('false)');
    expect(sql).toContain('NO');
    expect(sql).toContain('confirmado');
    /* El origen tiene que nombrar la publicación: sin eso, dentro de un año
     * nadie sabrá de dónde salieron los números. */
    expect(sql).toContain('CONASAMI');
    expect(sql).toContain('07/12/2026');
  });
});
