import { excede10, inflacionAcumulada, factorActualizacion, evaluarArt152, umbral, ULTIMA_ACTUALIZACION, MesInpc } from './art152';
import { validarCambio, mismaTarifa } from './tarifa-isr-version.service';

/* INPC de la base local (reconstruido de las variaciones del INEGI) y los del DOF
 * que cita la RMF 2026: nov-2022 125.997, feb-2025 138.726, nov-2025 142.645. */
const serie: MesInpc[] = [
  { anio: 2025, mes: 11, valor: '142.645' }, { anio: 2025, mes: 12, valor: '143.042' },
  { anio: 2026, mes: 1, valor: '143.588' }, { anio: 2026, mes: 2, valor: '144.307' },
  { anio: 2026, mes: 3, valor: '145.544' }, { anio: 2026, mes: 4, valor: '145.831' },
  { anio: 2026, mes: 5, valor: '145.527' }, { anio: 2026, mes: 6, valor: '145.131' },
  { anio: 2026, mes: 7, valor: '145.169' }, { anio: 2026, mes: 8, valor: '145.462' },
];

describe('art. 152 LISR, último párrafo: «exceda del 10%»', () => {
  it('la RMF 2026: de nov-2022 a feb-2025 fue 10.10 % y excedió', () => {
    expect(inflacionAcumulada('125.997', '138.726')).toBe('10.1026');
    expect(excede10('125.997', '138.726')).toBe(true);
  });
  it('el factor publicado de 2026: 142.645 ÷ 125.997 = 1.1321 (truncado al diezmilésimo)', () => {
    expect(factorActualizacion('125.997', '142.645')).toBe('1.1321');
    expect(factorActualizacion(ULTIMA_ACTUALIZACION.inpcAnterior.valor, ULTIMA_ACTUALIZACION.inpcBase.valor)).toBe(ULTIMA_ACTUALIZACION.factor);
  });
  it('exactamente 10 % NO excede; una milésima más, sí', () => {
    expect(umbral('142.645')).toBe('156.910');           // 156.9095 → 3 decimales
    expect(excede10('142.645', '156.9095')).toBe(false);
    expect(excede10('142.645', '156.9096')).toBe(true);
    expect(inflacionAcumulada('142.645', '156.9095')).toBe('10.0000');
  });
  it('inflación negativa también se mide', () => { expect(inflacionAcumulada('100', '99')).toBe('-1.0000'); });
});

describe('¿se actualiza la tarifa para 2027?', () => {
  const r = evaluarArt152(2027, serie);
  it('no: desde nov-2025 hasta ago-2026 va 1.97 %', () => {
    expect(r.procede).toBe(false);
    expect(r.inflacionUltimo).toBe('1.9748');
    expect(r.ultimo).toEqual({ anio: 2026, mes: 8, valor: '145.462' });
    expect(r.factor).toBeNull();
    expect(r.explicacion).toMatch(/no excede del 10 %/);
  });
  it('dice que faltan meses (sep-dic 2026) y qué índice habría que rebasar', () => {
    expect(r.completo).toBe(false);
    expect(r.explicacion).toMatch(/156\.910/);
  });
  it('con un mes que excede en 2026, procede para 2027 con el factor de noviembre', () => {
    const s2 = [...serie, { anio: 2026, mes: 10, valor: '157.000' }, { anio: 2026, mes: 11, valor: '158.000' }];
    const x = evaluarArt152(2027, s2);
    expect(x.procede).toBe(true);
    expect(x.primerExceso).toEqual({ anio: 2026, mes: 10, valor: '157.000' });
    expect(x.factor).toBe(factorActualizacion('142.645', '158.000'));     // 1.1076
    expect(x.factor).toBe('1.1076');
  });
  it('un exceso en 2027 no adelanta la actualización: cuenta para 2028', () => {
    const s3 = [...serie, { anio: 2027, mes: 3, valor: '160.000' }];
    expect(evaluarArt152(2027, s3).procede).toBe(false);
    expect(evaluarArt152(2028, s3).procede).toBe(true);
  });
  it('el mes base no cuenta (la inflación se mide DESDE él)', () => {
    expect(evaluarArt152(2027, [{ anio: 2025, mes: 11, valor: '999' }]).procede).toBe(false);
  });
  it('2026 y antes: son las publicadas', () => {
    expect(evaluarArt152(2026, serie).explicacion).toMatch(/publicadas/);
  });
});

describe('candado del cambio de tarifa', () => {
  const t = (cuota: number) => [
    { limite_inferior: 0.01, limite_superior: 844.59, cuota_fija: 0, porcentaje: 1.92 },
    { limite_inferior: 844.60, limite_superior: null, cuota_fija: cuota, porcentaje: 6.4 },
  ];
  const noProcede = evaluarArt152(2027, serie);
  const procede = evaluarArt152(2027, [...serie, { anio: 2026, mes: 11, valor: '158.000' }]);
  it('misma tarifa al centavo', () => {
    expect(mismaTarifa(t(16.22), t(16.22))).toBe(true);
    expect(mismaTarifa(t(16.22), t(16.23))).toBe(false);
    expect(mismaTarifa([{ limite_inferior: '0.010', limite_superior: null, cuota_fija: '0', porcentaje: '1.9200' }],
      [{ limite_inferior: 0.01, limite_superior: null, cuota_fija: 0, porcentaje: 1.92 }])).toBe(true);
  });
  it('sin motivo no pasa', () => {
    expect(() => validarCambio(2027, t(17), undefined, t(16.22), noProcede)).toThrow(/no se cambia sin decir por qué/);
  });
  it('por inflación sin exceder el 10 % no pasa', () => {
    expect(() => validarCambio(2027, t(17), { origen: 'ACTUALIZACION_INFLACION' }, t(16.22), noProcede)).toThrow(/No procede actualizar/);
  });
  it('por inflación con exceso demostrado sí pasa', () => {
    expect(validarCambio(2027, t(17.96), { origen: 'ACTUALIZACION_INFLACION' }, t(16.22), procede).origen).toBe('ACTUALIZACION_INFLACION');
  });
  it('«se conservan» exige cifras idénticas y que el 152 no mande actualizar', () => {
    expect(() => validarCambio(2027, t(17), { origen: 'SIN_ACTUALIZAR_ART152' }, t(16.22), noProcede)).toThrow(/idénticas/);
    expect(validarCambio(2027, t(16.22), { origen: 'SIN_ACTUALIZAR_ART152' }, t(16.22), noProcede).fundamento).toMatch(/art\. 152/);
    expect(() => validarCambio(2027, t(16.22), { origen: 'SIN_ACTUALIZAR_ART152' }, t(16.22), procede)).toThrow(/No se pueden conservar/);
  });
  it('publicación oficial pide fecha del DOF y fuente', () => {
    expect(() => validarCambio(2027, t(17), { origen: 'PUBLICACION_OFICIAL', fundamento: 'Anexo 8 RMF 2027' }, t(16.22), noProcede)).toThrow(/fecha del DOF/);
    expect(validarCambio(2027, t(17), { origen: 'PUBLICACION_OFICIAL', fundamento: 'Anexo 8 de la RMF 2027, DOF 30/12/2026', fechaPublicacion: '2026-12-30' }, t(16.22), noProcede).fechaPublicacion).toBe('2026-12-30');
  });
  it('corrección de captura pide contra qué fuente', () => {
    expect(() => validarCambio(2027, t(17), { origen: 'CORRECCION_CAPTURA', fundamento: 'error' }, t(16.22), noProcede)).toThrow(/contra qué fuente/);
  });
});
