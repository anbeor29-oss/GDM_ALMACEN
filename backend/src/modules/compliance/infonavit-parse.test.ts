/**
 * El intérprete de la Constancia del INFONAVIT.
 *
 * SOBRE LOS DATOS DE ESTA PRUEBA. La REDACCIÓN es la real —es texto de machote
 * del Instituto, igual en todas las constancias— pero el RFC, el folio y la
 * razón social están INVENTADOS, y no va ningún sello digital. El documento
 * real de la empresa no entra al repositorio; lo que hace falta conservar aquí
 * es cómo está escrito, no de quién es.
 *
 * Calibrado contra una constancia verdadera del 28/11/2026.
 */
import {
  mapearSentidoInfonavit, folioInfonavit, rfcInfonavit, fechaInfonavit,
  vigenciaInfonavit, trabajadoresInfonavit, esBloqueoDelPortal, observacionesInfonavit,
} from './infonavit-parse';

/** Una constancia SIN adeudo, con el machote tal cual lo emite el Instituto. */
const SIN_ADEUDO = `
 Coordinación General de Recaudación Fiscal
 Ciudad de México, a 28 de Noviembre de 2026
Constancia de Situación Fiscal en materia obligaciones Fiscales relativa a las aportaciones patronales y entero de descuentos.
Folio: 0001234567/2026
RFC: AAA010101AAA
Nombre o Razón Social: EMPRESA DE PRUEBA SA DE CV
Estimado Patrón:
Se informa que al momento de realizar la consulta solicitada por usted en los sistemas electrónicos del Instituto respecto del cumplimiento de sus
obligaciones fiscales en materia de vivienda, y con relación a los datos de identificación que aparecen al inicio del presente documento, se detectó que Sí
se encuentra al corriente en las obligaciones patronales relativas a realizar la aportación del cinco por ciento sobre los salarios de los trabajadores, así
como retener y enterar los descuentos para el pago amortizaciones de crédito en términos de los artículos 29 y 30 de la Ley del Instituto del Fondo
Nacional de la Vivienda para los Trabajadores por lo que la constancia que se emite es sin adeudo.
Asimismo, se señala que de conformidad con los registros electrónicos consultados por este Instituto, ese solicitante cuenta con 1 trabajador(es)
activo(s) ante el Infonavit al 4to. Bimestre de 2026.
Cabe mencionar, que el presente documento no constituye una resolución definitiva en tanto que tiene una vigencia de 30 días a partir de la fecha de su
expedición.
`;

/** La misma constancia, pero del patrón que NO está al corriente. */
const CON_ADEUDO = SIN_ADEUDO
  .replace('se detectó que Sí\nse encuentra al corriente', 'se detectó que No\nse encuentra al corriente')
  .replace('la constancia que se emite es sin adeudo', 'la constancia que se emite es con adeudo');

describe('el sentido de la constancia', () => {
  it('«es sin adeudo» es estar al corriente', () => {
    expect(mapearSentidoInfonavit(SIN_ADEUDO)).toBe('SIN_ADEUDOS');
  });

  it('«es con adeudo» es una NEGATIVA, no un «no se entendió»', () => {
    expect(mapearSentidoInfonavit(CON_ADEUDO)).toBe('NEGATIVA');
  });

  it('«no se encuentra al corriente» no se confunde con «se encuentra al corriente»', () => {
    // Sin la frase que decide, manda el respaldo. Y el orden importa: la frase
    // negativa CONTIENE a la positiva.
    expect(mapearSentidoInfonavit('se detectó que no se encuentra al corriente en sus obligaciones'))
      .toBe('NEGATIVA');
    expect(mapearSentidoInfonavit('se detectó que sí se encuentra al corriente en sus obligaciones'))
      .toBe('SIN_ADEUDOS');
  });

  it('si el texto no lo dice, no se inventa', () => {
    expect(mapearSentidoInfonavit('')).toBeUndefined();
    expect(mapearSentidoInfonavit('Acuse de recibo de su solicitud.')).toBeUndefined();
  });

  it('los acentos y las mayúsculas no cambian la lectura', () => {
    expect(mapearSentidoInfonavit('LA CONSTANCIA QUE SE EMITE ES SIN ADEUDO')).toBe('SIN_ADEUDOS');
  });
});

describe('los datos del documento', () => {
  it('saca el folio con su año', () => {
    expect(folioInfonavit(SIN_ADEUDO)).toBe('0001234567/2026');
  });

  it('saca el RFC, para poder cotejarlo con el de la empresa', () => {
    expect(rfcInfonavit(SIN_ADEUDO)).toBe('AAA010101AAA');
  });

  it('convierte «28 de Noviembre de 2026» a 2026-11-28', () => {
    expect(fechaInfonavit(SIN_ADEUDO)).toBe('2026-11-28');
  });

  it('la fecha no se corre un día: se arma como texto, sin zonas horarias', () => {
    // El 1 de enero es el caso que delata una conversión a UTC-6.
    expect(fechaInfonavit('Ciudad de México, a 1 de Enero de 2027')).toBe('2027-01-01');
    expect(fechaInfonavit('Ciudad de México, a 31 de Diciembre de 2026')).toBe('2026-12-31');
  });

  it('un mes mal escrito no produce una fecha falsa', () => {
    expect(fechaInfonavit('a 28 de Noviembrr de 2026')).toBeUndefined();
  });

  it('los 30 días de vigencia se cuentan de calendario', () => {
    expect(vigenciaInfonavit('2026-11-28')).toBe('2026-12-28');
    expect(vigenciaInfonavit('2026-12-31')).toBe('2027-01-30');   // cruza el año
    expect(vigenciaInfonavit('2028-02-01')).toBe('2028-03-02');   // año bisiesto
    expect(vigenciaInfonavit(undefined)).toBeUndefined();
  });

  it('cuenta los trabajadores activos y su bimestre', () => {
    expect(trabajadoresInfonavit(SIN_ADEUDO)).toEqual({ activos: 1, bimestre: '4° bimestre de 2026' });
  });

  it('el resumen de la bitácora sale en DD/MM/AAAA y en singular cuando es uno', () => {
    expect(observacionesInfonavit(SIN_ADEUDO))
      .toBe('Vigente hasta 28/12/2026 (30 días) · 1 trabajador activo al 4° bimestre de 2026');
  });
});

describe('el bloqueo del portal no es una credencial equivocada', () => {
  it('reconoce el anti-bot del Infonavit', () => {
    expect(esBloqueoDelPortal('No se pudo iniciar sesion en el portal del Infonavit')).toBe(true);
    expect(esBloqueoDelPortal('Access Denied')).toBe(true);
  });

  it('una contraseña mala SIGUE siendo una contraseña mala', () => {
    expect(esBloqueoDelPortal('La contraseña del portal es incorrecta')).toBe(false);
    expect(esBloqueoDelPortal('El RFC no corresponde al registro patronal')).toBe(false);
  });
});
