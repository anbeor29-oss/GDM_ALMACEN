/**
 * Que ningún concepto de nómina mande al CFDI una clave que no existe en el
 * catálogo del SAT, o la clave de OTRO concepto (ERRORES #211).
 */
import * as fs from 'fs';
import * as path from 'path';
import { PERCEPCIONES, DEDUCCIONES, calcularRecibo, Ejercicio } from './motor';
import { CONCEPTOS_NOMINA, CONCEPTO_RESPALDO } from './nomina-conceptos.data';
import { C_TIPO_PERCEPCION, C_TIPO_DEDUCCION, REMAPEO_PERCEPCION_2026_12 } from './claves-sat';

/** Quita acentos, mayúsculas y signos para comparar nombres. */
const norm = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ');

/**
 * Una palabra que el nombre del concepto en NEXO y el del catálogo deben
 * compartir. Así no basta con que la clave exista: tiene que ser la de ESE
 * concepto. (La 015 de antes existía… y era «becas».)
 */
const PALABRA: Record<string, string> = {
  '002': 'aguinaldo', '003': 'ptu', '004': 'medic', '006': 'caja', '010': 'puntualidad',
  '012': 'medicos mayores', '013': 'sindicales', '014': 'incapacidad', '015': 'becas',
  '019': 'horas extra', '020': 'dominical', '021': 'vacacional', '022': 'antig',
  '023': 'separacion', '024': 'retiro', '025': 'indemniza', '028': 'comisiones',
  '029': 'despensa', '034': 'escolares', '035': 'anteojos', '036': 'transporte',
  '037': 'funeral', '038': 'otros ingresos', '039': 'jubilaciones', '047': 'alimentacion',
  '048': 'habitacion', '049': 'asistencia', '050': 'viaticos',
};

describe('claves de percepción del motor = c_TipoPercepcion del SAT', () => {
  const delCfdi = PERCEPCIONES.filter((p) => p.clave !== '050NC');

  it.each(delCfdi.map((p) => [p.clave, p.nombre]))('%s «%s» existe en el catálogo', (clave) => {
    expect(C_TIPO_PERCEPCION[clave as string]).toBeDefined();
  });

  it.each(delCfdi.map((p) => [p.clave, p.nombre]))('%s «%s» es ESE concepto', (clave, nombre) => {
    const palabra = PALABRA[clave as string];
    expect(palabra).toBeDefined();   // concepto nuevo: agregar aquí su palabra
    expect(norm(nombre as string)).toContain(palabra);
    expect(norm(C_TIPO_PERCEPCION[clave as string])).toContain(palabra);
  });

  it('no repite claves', () => {
    const claves = PERCEPCIONES.map((p) => p.clave);
    expect(new Set(claves).size).toBe(claves.length);
  });

  it('la 040 no existe y nadie la usa', () => {
    expect(C_TIPO_PERCEPCION['040']).toBeUndefined();
    expect(PERCEPCIONES.some((p) => p.clave === '040')).toBe(false);
  });

  it('el catálogo tiene las 48 claves publicadas', () => {
    expect(Object.keys(C_TIPO_PERCEPCION)).toHaveLength(48);
  });
});

describe('claves de deducción', () => {
  it.each(DEDUCCIONES.map((d) => [d.clave, d.nombre]))('%s «%s» existe en c_TipoDeduccion', (clave) => {
    expect(C_TIPO_DEDUCCION[clave as string]).toBeDefined();
  });

  it('el crédito INFONAVIT y su seguro de daños salen con 009, no con 004', () => {
    /* Un ejercicio de banco de pruebas: aquí sólo importa la clave, no el ISR. */
    const e: Ejercicio = {
      anio: 2026, umaDiaria: 113.14, umaMensual: 3300.72, umiDiaria: 100.81,
      smgGeneral: 315.04, smgFrontera: 440.87,
      tarifaIsr: [{ limite_inferior: 0.01, limite_superior: null, cuota_fija: 0, porcentaje: 10 }],
      subsidio: [],
    };
    const r = calcularRecibo({
      salarioDiario: 500, sdi: 525, dias: 15, zona: 'general', periodicidad: 'QUINCENAL',
      infonavit: { tiene: true, tipo: 'cuota_fija', valor: 1000, seguroDanosDiario: 0.5 },
    } as any, e);
    const inf = r.deducciones.filter((d) => /INFONAVIT/.test(d.concepto));
    expect(inf.length).toBeGreaterThan(0);
    for (const d of inf) expect(d.clave).toBe('009');
  });
});

describe('catálogo de cuentas de la póliza', () => {
  it('cada percepción con clave numérica existe en el SAT y con el mismo concepto', () => {
    for (const c of CONCEPTOS_NOMINA.filter((x) => x.grupo === 'PERCEPCION' && /^\d{3}$/.test(x.clave))) {
      expect(C_TIPO_PERCEPCION[c.clave]).toBeDefined();
      const palabra = PALABRA[c.clave];
      if (palabra) expect(norm(c.nombre)).toContain(palabra);
    }
  });

  it('el concepto de respaldo es «otros ingresos por salarios» (038)', () => {
    expect(CONCEPTO_RESPALDO.PERCEPCION).toBe('038');
  });

  it('cada percepción del motor tiene su concepto para la póliza', () => {
    const enPoliza = new Set(CONCEPTOS_NOMINA.filter((c) => c.grupo === 'PERCEPCION').map((c) => c.clave));
    for (const p of PERCEPCIONES) {
      const clave = p.clave === '050NC' ? '050' : p.clave;
      if (['047', '048'].includes(clave) || enPoliza.has(clave)) continue;
      throw new Error(`La percepción ${clave} «${p.nombre}» no tiene concepto en la póliza`);
    }
  });
});

describe('la migración traduce con la misma tabla que el código', () => {
  const sql = fs.readFileSync(
    path.join(__dirname, '../../database/migrations/2026-12-31a_claves_nomina_sat.sql'), 'utf8');

  it('cada par viejo→nuevo del código está en la migración, y nada más', () => {
    const bloque = sql.slice(sql.indexOf('INSERT INTO _mapa_percepcion VALUES'));
    const pares = [...bloque.slice(0, bloque.indexOf(';')).matchAll(/\('(\d{3})','(\d{3})'\)/g)]
      .map((m) => [m[1], m[2]]);
    expect(Object.fromEntries(pares)).toEqual(REMAPEO_PERCEPCION_2026_12);
  });

  it('cada clave nueva es la del mismo concepto en el motor', () => {
    const nuevas = new Set(PERCEPCIONES.map((p) => p.clave));
    for (const nueva of Object.values(REMAPEO_PERCEPCION_2026_12)) expect(nuevas.has(nueva)).toBe(true);
  });
});
