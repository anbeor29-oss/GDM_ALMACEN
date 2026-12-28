/**
 * La lista de conceptos a los que se les pone cuenta tiene que cubrir TODO lo que un
 * recibo puede traer. Lo que falte aquí detiene la póliza y no hay pantalla donde
 * arreglarlo: así estuvieron las faltas, los préstamos y FONACOT.
 */
jest.mock('../../config/database', () => ({ query: jest.fn() }));

import { CONCEPTOS_NOMINA, claveDeConcepto } from './nomina-conceptos.data';
import { PALABRAS_CONCEPTO } from './conceptos-cuenta.service';
import { PERCEPCIONES, DEDUCCIONES } from './motor';
import { construirCatalogoSat } from '../accounting/catalogo-sat.data';

const enLista = (grupo: string, clave: string) =>
  CONCEPTOS_NOMINA.find((c) => c.grupo === grupo && c.clave === claveDeConcepto(grupo, clave));

/* «050NC» se captura así pero al recibo llega como 050. */
const DEL_RECIBO: Array<[string, string, string]> = [
  ...PERCEPCIONES.filter((p) => p.clave !== '050NC').map((p) => ['PERCEPCION', p.clave, p.nombre] as [string, string, string]),
  ...DEDUCCIONES.map((d) => ['DEDUCCION', d.clave, d.nombre] as [string, string, string]),
];

const palabras = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
  .split(/[^A-Z]+/).filter((p) => p.length >= 3 && !['POR', 'LOS', 'LAS', 'DEL', 'CON', 'PARA'].includes(p))
  .map((p) => p.slice(0, 6));

test.each(DEL_RECIBO)('%s %s (%s) tiene dónde ponerle cuenta, con el mismo nombre', (grupo, clave, nombre) => {
  const c = enLista(grupo, clave);
  expect(c).toBeDefined();
  const suyas = palabras(c!.nombre);
  expect(palabras(nombre).some((p) => suyas.includes(p))).toBe(true);
});

test('ningún concepto se repite', () => {
  const k = CONCEPTOS_NOMINA.map((c) => `${c.grupo}|${c.clave}`);
  expect(new Set(k).size).toBe(k.length);
});

test('la cuenta del subsidio no se exige: NEXO ya no lo paga, sólo la usan los recibos que lo traen', () => {
  expect(CONCEPTOS_NOMINA.find((c) => c.clave === 'SUBSIDIO')?.opcional).toBe(true);
});

test('las faltas y las incapacidades bajan el gasto de sueldos, no crean una deuda', () => {
  const sueldo = enLista('PERCEPCION', '001')!.sugerida;
  expect(enLista('DEDUCCION', '020')!.sugerida).toBe(sueldo);
  expect(enLista('DEDUCCION', '006')!.sugerida).toBe(sueldo);
});

describe('la cuenta de gasto que se propone es la que el SAT llama así', () => {
  const sat = new Map(construirCatalogoSat().map((c) => [c.codigo, c.nombre]));
  const propuesta = (grupo: string, clave: string) => sat.get(enLista(grupo, clave)!.sugerida);

  test('todas existen en el código agrupador', () => {
    const malas = CONCEPTOS_NOMINA.filter((c) => c.sugerida.startsWith('601') && !sat.has(c.sugerida));
    expect(malas).toEqual([]);
  });

  test.each([
    ['PERCEPCION', '003', 'PTU'], ['PERCEPCION', '029', 'Despensa'], ['PERCEPCION', '022', 'Primas de antigüedad'],
    ['PERCEPCION', '023', 'Indemnizaciones'], ['PERCEPCION', '025', 'Indemnizaciones'],
    ['PERCEPCION', '049', 'Premios de asistencia'], ['PERCEPCION', '050', 'Viáticos y gastos de viaje'],
    ['PERCEPCION', '002', 'Aguinaldo'], ['PERCEPCION', '021', 'Prima vacacional'], ['PERCEPCION', '013', 'Cuotas sindicales'],
    ['PERCEPCION', '006', 'Fondo de ahorro'], ['PERCEPCION', '036', 'Transporte'],
    ['PERCEPCION', '005', 'Fondo de ahorro'], ['PERCEPCION', '011', 'Previsión social'],
    ['PERCEPCION', '054', 'Días festivos'], ['PERCEPCION', '055', 'Días festivos'],
    ['PERCEPCION', '046', 'Asimilados a salarios'],
    ['PERCEPCION', '037', 'Ayuda en gastos funerarios'], ['PERCEPCION', '004', 'Servicio médico'],
    ['PROVISION', 'ISN_G', 'Impuesto estatal sobre nóminas'],
    ['PROVISION', 'ISN_P', 'Provisión de impuesto estatal sobre nómina por pagar'],
  ])('%s %s → %s', (grupo, clave, nombre) => expect(propuesta(grupo, clave)).toBe(nombre));
});

describe('el crédito y el seguro de daños del INFONAVIT van a la misma cuenta', () => {
  test.each([
    ['009', 'Crédito INFONAVIT', 'INFONAVIT'], ['009', undefined, 'INFONAVIT'],
    ['004', 'Seguro de daños INFONAVIT', 'INFONAVIT'],
    ['004', 'Botas', '004'], ['004', undefined, '004'], ['011', 'Cuota FONACOT', 'FONACOT'],
  ])('deducción %s «%s» → %s', (clave, concepto, va) =>
    expect(claveDeConcepto('DEDUCCION', clave, concepto)).toBe(va));

  test('en percepciones la clave no cambia', () => {
    expect(claveDeConcepto('PERCEPCION', '011', 'Prima de seguro de vida')).toBe('011');
    expect(claveDeConcepto('PERCEPCION', '009', undefined)).toBe('009');
  });
});

describe('la cuenta del respaldo se le propone al concepto que dice su nombre', () => {
  const propuestaPara = (cuenta: string) => Object.entries(PALABRAS_CONCEPTO)
    .filter(([k, palabrasDe]) => k.startsWith('PERCEPCION|') && palabrasDe.some((p) => cuenta.includes(p)))
    .map(([k]) => k.split('|')[1]);

  test.each([
    ['BONOS Y GRATIFICACIONES', '038'], ['OTROS INGRESOS GRAVADOS', '038'], ['VALES DE DESPENSA', '029'],
    ['COMISIONES A VENDEDORES', '028'], ['HONORARIOS ASIMILADOS', '046'],
  ])('«%s» → %s', (cuenta, clave) => expect(propuestaPara(cuenta)).toEqual([clave]));

  test('todas las palabras son de un concepto que existe', () => {
    const lista = new Set(CONCEPTOS_NOMINA.map((c) => `${c.grupo}|${c.clave}`));
    expect(Object.keys(PALABRAS_CONCEPTO).filter((k) => !lista.has(k))).toEqual([]);
  });
});
