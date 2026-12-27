/**
 * La lista de conceptos a los que se les pone cuenta tiene que cubrir TODO lo que un
 * recibo puede traer. Lo que falte aquí detiene la póliza y no hay pantalla donde
 * arreglarlo: así estuvieron las faltas, los préstamos y FONACOT.
 */
import { CONCEPTOS_NOMINA, claveDeConcepto } from './nomina-conceptos.data';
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
    ['PERCEPCION', '003', 'PTU'], ['PERCEPCION', '015', 'Despensa'], ['PERCEPCION', '022', 'Primas de antigüedad'],
    ['PERCEPCION', '023', 'Indemnizaciones'], ['PERCEPCION', '025', 'Indemnizaciones'],
    ['PERCEPCION', '049', 'Premios de asistencia'], ['PERCEPCION', '050', 'Viáticos y gastos de viaje'],
    ['PERCEPCION', '002', 'Aguinaldo'], ['PERCEPCION', '021', 'Prima vacacional'], ['PERCEPCION', '014', 'Cuotas sindicales'],
    ['PERCEPCION', '006', 'Fondo de ahorro'], ['PERCEPCION', '037', 'Transporte'],
    ['PERCEPCION', '038', 'Ayuda en gastos funerarios'], ['PERCEPCION', '004', 'Servicio médico'],
    ['PROVISION', 'ISN_G', 'Impuesto estatal sobre nóminas'],
    ['PROVISION', 'ISN_P', 'Provisión de impuesto estatal sobre nómina por pagar'],
  ])('%s %s → %s', (grupo, clave, nombre) => expect(propuesta(grupo, clave)).toBe(nombre));
});
