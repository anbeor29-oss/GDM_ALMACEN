/**
 * EJERCICIO 2027: la tarifa del ISR es la de 2026 por el art. 152 LISR.
 *
 * Hasta el 29/12/2026 la tarifa 2027 estaba «sembrada por probabilidad» y marcada
 * presunta (migración 2026-12-15_tarifas_2027_presuntas.sql, ya ELIMINADA). Ese día
 * se decidió por ley: el art. 152, último párrafo, sólo manda actualizar cuando la
 * inflación acumulada desde noviembre de 2025 excede del 10 %, y no ocurrió. La
 * reemplaza 2026-12-15_ejercicio_2027_art152.sql (y 2027-01-01f hace la cuenta).
 *
 * Esta suite vigila: que los números de 2027 sean EXACTAMENTE los de 2026, que ya
 * no se siembren como presuntos, y que el aviso genérico de «tarifa presunta» siga
 * funcionando para cualquier tabla futura que se siembre antes de publicarse.
 */
import fs from 'fs';
import path from 'path';
import { calcularIsr, Ejercicio } from './motor';
import { revisar } from './ejercicios.service';
import { TABLAS_ISR } from './tablas-isr.data';

const MIGRACION = path.join(
  __dirname, '..', '..', 'database', 'migrations', '2026-12-15_ejercicio_2027_art152.sql',
);
const sql = fs.readFileSync(MIGRACION, 'utf8');

/* La tarifa mensual de 2026, tecleada una sola vez desde el Anexo 8 de la RMF
 * 2026 (DOF 28/12/2025). Es contra esto que se coteja lo sembrado para 2027. */
const TARIFA_2026 = [
  { limite_inferior: 0.01, limite_superior: 844.59, cuota_fija: 0.00, porcentaje: 1.92 },
  { limite_inferior: 844.60, limite_superior: 7168.51, cuota_fija: 16.22, porcentaje: 6.40 },
  { limite_inferior: 7168.52, limite_superior: 12598.02, cuota_fija: 420.95, porcentaje: 10.88 },
];

const base = (extra: Partial<Ejercicio> = {}): Ejercicio => ({
  anio: 2027,
  umaDiaria: 117.31, umaMensual: 3566.22, umiDiaria: 100.81,
  smgGeneral: 348.12, smgFrontera: 462.91,
  tarifaIsr: [
    { limite_inferior: 0.01, limite_superior: 844.59, cuota_fija: 0, porcentaje: 1.92 },
    { limite_inferior: 844.60, limite_superior: 7168.51, cuota_fija: 16.22, porcentaje: 6.40 },
    { limite_inferior: 7168.52, limite_superior: null, cuota_fija: 420.95, porcentaje: 10.88 },
  ],
  subsidio: [{ limite_inferior: 0.01, limite_superior: 11492.66, subsidio: 535.65, porcentaje_uma: 15.02 }],
  ...extra,
});

/* ══════════════════════════════════════════════════════════════════════════
 * LO QUE SE SIEMBRA ES EXACTAMENTE 2026
 * ════════════════════════════════════════════════════════════════════════ */
describe('las tarifas de 2027 son las de 2026, al centavo', () => {
  it('la migracion COPIA de la base, no teclea los numeros otra vez', () => {
    /* Teclear once renglones a mano produce tarde o temprano un centavo
     * distinto, y ese centavo no lo encuentra nadie. Copiando con un SELECT,
     * o son idénticas o no hay nada. */
    expect(sql).toMatch(/INSERT INTO nomina_tarifa_isr[\s\S]*?SELECT\s+2027/i);
    expect(sql).toMatch(/FROM nomina_tarifa_isr t\s*\n?\s*WHERE t\.anio = 2026/i);
  });

  it('copia las TRES periodicidades, no solo la mensual', () => {
    /* El motor usa la MENSUAL, pero la pantalla de parámetros enseña las tres y
     * la quincenal es la que más se usa en la práctica. Copiar sólo una dejaba
     * dos vacías sin que nada lo dijera. */
    expect(sql).toMatch(/SELECT 2027, t\.periodicidad, t\.renglon/i);
    expect(sql).not.toMatch(/WHERE anio = 2026 AND periodicidad = 'MENSUAL'[\s\S]*?INSERT/i);
  });

  it('la tabla de CONSULTA de 2027 apunta a los mismos objetos de 2026', () => {
    /* Si fueran copias, corregir 2026 dejaría 2027 con los números viejos. */
    expect(TABLAS_ISR[2027].meses).toBe(TABLAS_ISR[2026].meses);
    expect(TABLAS_ISR[2027].anual).toBe(TABLAS_ISR[2026].anual);
    expect(TABLAS_ISR[2027].periodicas.MENSUAL).toBe(TABLAS_ISR[2026].periodicas.MENSUAL);
  });

  it('y sus primeros renglones son los del Anexo 8 de 2026', () => {
    const t = TABLAS_ISR[2027].periodicas.MENSUAL;
    for (let i = 0; i < TARIFA_2026.length; i++) {
      expect(t[i].limite_inferior).toBeCloseTo(TARIFA_2026[i].limite_inferior, 2);
      expect(t[i].limite_superior).toBeCloseTo(TARIFA_2026[i].limite_superior, 2);
      expect(t[i].cuota_fija).toBeCloseTo(TARIFA_2026[i].cuota_fija, 2);
      expect(t[i].porcentaje).toBeCloseTo(TARIFA_2026[i].porcentaje, 4);
    }
  });

  it('el ultimo renglon queda abierto: nadie se sale de la tarifa', () => {
    const t = TABLAS_ISR[2027].periodicas.MENSUAL;
    expect(t[t.length - 1].limite_superior).toBeNull();
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * QUE SE NOTE QUE ES PRESUNTA — LA MITAD QUE IMPORTA
 * ════════════════════════════════════════════════════════════════════════ */
describe('2027 ya no es presunta; el aviso genérico sigue vivo', () => {
  it('la migracion siembra 2027 con presunta=false y el fundamento del art. 152', () => {
    expect(sql).toMatch(/presunta\b[\s\S]*?BOOLEAN NOT NULL DEFAULT false/i);
    expect(sql).toMatch(/t\.porcentaje, false,/);
    expect(sql).toMatch(/art\. 152/);
    expect(sql).not.toMatch(/'PRESUNTA: copia/i);
  });

  it('borra la leyenda vieja de «tarifa presunta» del ejercicio', () => {
    expect(sql).toMatch(/UPDATE nomina_ejercicios[\s\S]*?ILIKE '%PRESUNTA%'/i);
  });

  it('NO toca lo que ya estaba bien (un UPDATE vacío dispararía el candado)', () => {
    expect(sql).toMatch(/WHERE anio = 2026 AND \(presunta OR fuente IS NULL\)/i);
    expect(sql).toMatch(/set_config\('nexo\.tarifa_isr_motivo'/);
  });

  it('el ejercicio 2027 NO se confirma: la firma es del usuario', () => {
    expect(sql).not.toMatch(/SET\s+confirmado\s*=\s*true/i);
  });

  it('el subsidio NO se siembra aquí (lo pone el decreto, 2027-01-01c)', () => {
    expect(sql).not.toMatch(/INSERT INTO nomina_subsidio/i);
  });

  it('«revisar» lo avisa', () => {
    const avisos = revisar(base({ tarifaPresunta: true }));

    expect(avisos[0]).toMatch(/SEMBRADA POR PROBABILIDAD/i);
    expect(avisos[0]).toMatch(/2027/);
    expect(avisos[0]).toMatch(/Anexo 8/i);
  });

  it('y va el PRIMERO, por delante de los avisos de huecos en la tabla', () => {
    /* Con un solo aviso, ponerlo delante o detrás da igual y la prueba de
     * arriba pasa de las dos formas. Hace falta un ejercicio que levante
     * VARIOS avisos para que el orden signifique algo: el de la tarifa
     * presunta habla de que los números pueden no ser los del año, y
     * enterrado entre tres avisos de centavos se pierde. */
    const conHueco = base({
      tarifaPresunta: true,
      tarifaIsr: [
        { limite_inferior: 0.01, limite_superior: 844.59, cuota_fija: 0, porcentaje: 1.92 },
        /* Salto de 100 pesos en vez de un centavo: eso levanta su propio aviso. */
        { limite_inferior: 944.60, limite_superior: 7168.51, cuota_fija: 16.22, porcentaje: 6.40 },
        { limite_inferior: 7168.52, limite_superior: null, cuota_fija: 420.95, porcentaje: 10.88 },
      ],
    });
    const avisos = revisar(conHueco);

    expect(avisos.length).toBeGreaterThan(1);                      // hay con qué competir
    expect(avisos[0]).toMatch(/SEMBRADA POR PROBABILIDAD/i);       // y gana el que importa
    expect(avisos.slice(1).some((a) => /salto/i.test(a))).toBe(true);
  });

  it('el aviso dice que habria que RECALCULAR, no solo que es dudosa', () => {
    /* Saber que es presunta no basta: lo que decide es que si el DOF publica
     * otra, hay que rehacer lo ya timbrado. */
    expect(revisar(base({ tarifaPresunta: true }))[0]).toMatch(/recalcular/i);
  });

  it('el subsidio presunto tambien avisa, y por su propio motivo', () => {
    const avisos = revisar(base({ subsidioPresunto: true }));
    const a = avisos.find((x) => /subsidio al empleo de 2027/i.test(x));

    expect(a).toBeDefined();
    expect(a).toMatch(/decreto/i);
    expect(a).toMatch(/tope/i);
    expect(a).toMatch(/UMA/);
  });

  it('un ejercicio COTEJADO no se llena de avisos falsos', () => {
    const avisos = revisar(base({ anio: 2026, tarifaPresunta: false, subsidioPresunto: false }));
    expect(avisos.some((a) => /PROBABILIDAD|presunt/i.test(a))).toBe(false);
  });

  it('la tabla de consulta de 2027 ya no es presunta: se conserva la de 2026 por el art. 152', () => {
    /* 29/12/2026: el art. 152 último párrafo LISR sólo manda actualizar si la
     * inflación acumulada desde nov-2025 excede del 10 %; no ocurrió, así que 2027
     * conserva 2026 por ley, no por probabilidad (migración 2027-01-01f). */
    expect(TABLAS_ISR[2027].presunta).toBe(false);
    expect(TABLAS_ISR[2027].fuente).toMatch(/art\. 152/);
    expect(TABLAS_ISR[2027].fuente).toMatch(/mismas tablas de 2026/);
    expect(TABLAS_ISR[2026].presunta).toBeFalsy();
  });

  it('el Anexo 8 de la RMF 2027 (DOF 29/12/2026) lo confirma: mismos objetos que 2026', () => {
    /* Cotejo del 29/12/2026 (migración 2027-01-01i): 19 tablas, 0 diferencias.
     * Apuntar a los MISMOS objetos garantiza que no se separen por un centavo. */
    expect(TABLAS_ISR[2027].fuente).toMatch(/Anexo 8 de la RMF 2027 \(DOF 29\/12\/2026\)/);
    expect(TABLAS_ISR[2027].anual).toBe(TABLAS_ISR[2026].anual);
    expect(TABLAS_ISR[2027].periodicas.QUINCENAL).toBe(TABLAS_ISR[2026].periodicas.QUINCENAL);
    // Tres renglones leídos del Anexo 8 de 2027 (B.V mensual, B.II 7 días, C.II anual):
    expect(TABLAS_ISR[2027].periodicas.MENSUAL[10]).toMatchObject({ limite_inferior: 425642.00, cuota_fija: 133488.54, porcentaje: 35 });
    expect(TABLAS_ISR[2027].periodicas.SEMANAL[5]).toMatchObject({ limite_inferior: 4037.33, limite_superior: 8142.75, cuota_fija: 427.56 });
    expect(TABLAS_ISR[2027].anual[10]).toMatchObject({ limite_inferior: 5107703.93, cuota_fija: 1601862.46 });
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * QUE EL CÁLCULO SALGA IGUAL QUE EN 2026
 * ════════════════════════════════════════════════════════════════════════ */
describe('con las mismas tarifas, se retiene lo mismo que en 2026', () => {
  it('una base de 10,000 da el mismo ISR en 2026 y en 2027', () => {
    /* Es la consecuencia práctica de la decisión: si alguien gana igual, se le
     * retiene igual. Si esta prueba cambia, es que las tablas dejaron de ser
     * las mismas — y eso tiene que ser una decisión, no un descuido. */
    const a = calcularIsr(10000, 'MENSUAL', base());
    const b = calcularIsr(10000, 'MENSUAL', base({ anio: 2026 }));

    expect(a.isr).toBeCloseTo(b.isr, 2);
    expect(a.isr).toBeGreaterThan(0);          // que de verdad calculó algo
  });

  it('la quincenal tambien, que es la que mas se usa', () => {
    const a = calcularIsr(5000, 'QUINCENAL', base());
    const b = calcularIsr(5000, 'QUINCENAL', base({ anio: 2026 }));

    expect(a.isr).toBeCloseTo(b.isr, 2);
  });

  it('el calculo NO depende de que la tarifa sea presunta', () => {
    /* La marca es para avisar, no para cambiar el resultado. Si alterara el
     * cálculo, nadie se atrevería a sembrar nada. */
    const conMarca = calcularIsr(10000, 'MENSUAL', base({ tarifaPresunta: true }));
    const sinMarca = calcularIsr(10000, 'MENSUAL', base({ tarifaPresunta: false }));

    expect(conMarca.isr).toBeCloseTo(sinMarca.isr, 2);
    expect(conMarca.subsidio).toBeCloseTo(sinMarca.subsidio, 2);
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * LO QUE NO SE INVENTÓ
 * ════════════════════════════════════════════════════════════════════════ */
describe('lo que no se sabe no se siembra', () => {
  it('la UMA de 2027 NO se toca: la publica el INEGI en enero', () => {
    /* En enero de 2027 rige la de 2026, que es la que ya está guardada. */
    expect(sql).not.toMatch(/UPDATE nomina_ejercicios[\s\S]*?SET[\s\S]*?uma_diaria\s*=/i);
    expect(sql).not.toMatch(/uma_mensual\s*=\s*\d/i);
  });

  /* El subsidio ya no se siembra en esta migración: lo pone el decreto (DOF
   * 28/12/2026, migración 2027-01-01c), y lo vigila la suite de abajo. */

  it('los salarios minimos no se tocan: ya estaban cotejados', () => {
    expect(sql).not.toMatch(/SET[\s\S]{0,80}smg_general\s*=\s*\d/i);
    expect(sql).toMatch(/COTEJADOS el 15\/12\/2026 contra el documento de la CONASAMI/i);
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * SUBSIDIO 2027: DECRETO DOF 28/12/2026 (vespertina).
 * Tope $12,699.39; 17.13% de la UMA mensual; en enero 17.82% de la UMA 2026.
 * ══════════════════════════════════════════════════════════════════════════ */
describe('subsidio para el empleo 2027 (decreto DOF 28/12/2026)', () => {
  const sql2027 = fs.readFileSync(
    path.join(__dirname, '../../database/migrations/2027-01-01c_subsidio_empleo_2027.sql'), 'utf8');
  const renglon = (n: number) => {
    const m = new RegExp(`\\(2027, 'MENSUAL', ${n}, ([^,]+), ([^,]+), ([^,]+),\\s*DATE '([^']+)', (NULL|DATE '[^']+'), ([^,]+), (true|false)`).exec(sql2027);
    if (!m) throw new Error(`no encontré el renglón ${n}`);
    return { li: Number(m[1]), ls: Number(m[2]), subsidio: Number(m[3]), desde: m[4], hasta: m[5], pct: Number(m[6]), presunta: m[7] === 'true' };
  };

  it('enero: 17.82% de la UMA mensual 2026, cotejado', () => {
    const r = renglon(1);
    expect(r).toMatchObject({ li: 0.01, ls: 12699.39, pct: 17.82, desde: '2027-01-01', presunta: false });
    expect(r.hasta).toBe("DATE '2027-01-31'");
    expect(r.subsidio).toBe(Math.round(3566.22 * 0.1782 * 100) / 100);
  });

  it('desde febrero: 17.13% y el mismo tope; el importe espera la UMA 2027', () => {
    const r = renglon(2);
    expect(r).toMatchObject({ li: 0.01, ls: 12699.39, pct: 17.13, desde: '2027-02-01', hasta: 'NULL', presunta: true });
    expect(r.subsidio).toBe(635.38);
  });
});
