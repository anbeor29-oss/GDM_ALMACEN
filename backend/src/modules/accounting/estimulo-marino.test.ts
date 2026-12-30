import {
  evaluarRenglon, Entrada, estimulosPorRegimen, plazoAvisoMarino, fechaMasDias, faltantesEmbarcacion,
  millasPorLitro, trimestreDe, faltantesVehiculoAviso, enInventarioDelAnio,
  avisoRmfPendiente, rmfPublicada, PARAMETROS_CASETAS,
} from './estimulo-diesel';
import { esDieselMaritimo } from './estimulo-diesel.service';

const marino: Entrada = {
  esBiodiesel: false, claveUnidad: 'LTR', cantidad: '250', destino: 'MARINO', formas: ['01'],
  cuotaDisminuida: '3.8936', acuerdosEnFecha: 1, parteRelacionada: false, regimenAplica: true,
  maquinariaSobreTope: false, embarcacionAsignada: true,
};

describe('diésel marino (LIF 20-A fr. I, 2o párrafo; RMF 2026 regla 9.1.2)', () => {
  it('procede con embarcación: litros × cuota, sin exigir forma de pago (no es la fr. IV)', () => {
    expect(evaluarRenglon(marino)).toMatchObject({ estado: 'PROCEDE', monto: '973.40' });
  });
  it('sin embarcación se revisa (el informe es por embarcación)', () => {
    const r = evaluarRenglon({ ...marino, embarcacionAsignada: false });
    expect(r.estado).toBe('REVISAR'); expect(r.motivo).toMatch(/9\.1\.2-III/); expect(r.monto).toBe('0.00');
  });
  it('mismo tope de 60 millones que la maquinaria', () => {
    expect(evaluarRenglon({ ...marino, maquinariaSobreTope: true }).estado).toBe('REVISAR');
  });
  it('régimen y parte relacionada pesan antes', () => {
    expect(evaluarRenglon({ ...marino, regimenAplica: false }).estado).toBe('NO_PROCEDE');
    expect(evaluarRenglon({ ...marino, parteRelacionada: true }).estado).toBe('NO_PROCEDE');
  });
  it('«Combustible marítimo» sólo cuenta como diésel si la descripción lo dice', () => {
    expect(esDieselMaritimo('DIESEL MARINO')).toBe(true);
    expect(esDieselMaritimo('Diésel marino bajo azufre')).toBe(true);
    expect(esDieselMaritimo('COMBUSTOLEO IFO 380')).toBe(false);
    expect(esDieselMaritimo('')).toBe(false);
  });
});

describe('plazo del aviso de embarcaciones (regla 9.1.2-II)', () => {
  it('31 de marzo del ejercicio', () => {
    expect(plazoAvisoMarino(2026, null)).toMatchObject({ fecha: '2026-03-31', cotejar: false });
    expect(plazoAvisoMarino(2026, '2020-05-10').fecha).toBe('2026-03-31');   // comprada antes
  });
  it('adquirida en el año: 30 días después', () => {
    expect(plazoAvisoMarino(2026, '2026-07-15').fecha).toBe('2026-08-14');
    expect(plazoAvisoMarino(2026, '2026-12-15').fecha).toBe('2027-01-14');   // cruza el año
  });
  it('2027 ya está cotejado contra la RMF 2027 (DOF 29/12/2026): mismo plazo, sin marca', () => {
    expect(plazoAvisoMarino(2027, null)).toMatchObject({ fecha: '2027-03-31', cotejar: false });
    expect(plazoAvisoMarino(2027, '2027-05-10')).toMatchObject({ fecha: '2027-06-09', cotejar: false });
  });
  it('un año sin RMF registrada (2028) se marca y avisa de dónde salió la regla', () => {
    expect(plazoAvisoMarino(2028, null)).toMatchObject({ fecha: '2028-03-31', cotejar: true });
    expect(rmfPublicada(2028)).toBe(false);
    expect(avisoRmfPendiente(2028, 'la regla 9.1.2')).toMatch(/RMF 2028 no está registrada.*RMF 2027 \(DOF 29\/12\/2026\)/);
  });
  it('2026 y 2027 no generan aviso de RMF pendiente', () => {
    expect(avisoRmfPendiente(2026, 'x')).toBeNull();
    expect(avisoRmfPendiente(2027, 'x')).toBeNull();
    expect(PARAMETROS_CASETAS[2027].fuenteFactor).toMatch(/RMF 2027, regla 9\.1\.8/);
  });
  it('suma de días en UTC (febrero bisiesto)', () => {
    expect(fechaMasDias('2028-02-15', 30)).toBe('2028-03-16');
    expect(fechaMasDias('2027-02-15', 30)).toBe('2027-03-17');
  });
});

describe('datos del aviso de embarcaciones (incisos a) a e))', () => {
  it('completo', () => {
    expect(faltantesEmbarcacion({ nombre: 'Lucero', matricula: 'X1', esloraM: '12', tonelaje: '8', capacidadCombustibleL: '900', consumoMnPorLitro: '0.8' })).toEqual([]);
  });
  it('dice qué falta', () => {
    expect(faltantesEmbarcacion({ nombre: 'Lucero', matricula: ' ' })).toEqual(
      ['matrícula', 'eslora', 'tonelaje', 'capacidad de combustible', 'consumo en millas náuticas por litro']);
  });
});

describe('millas por litro (informe trimestral)', () => {
  it('números a mano', () => {
    expect(millasPorLitro('120', '150')).toBe('0.8000');
    expect(millasPorLitro('100', '3')).toBe('33.3333');
    expect(millasPorLitro('2', '3')).toBe('0.6667');          // 0.666666… → arriba
    expect(millasPorLitro('1', '8')).toBe('0.1250');
  });
  it('sin litros o sin millas no hay cociente', () => {
    expect(millasPorLitro(null, '10')).toBeNull();
    expect(millasPorLitro('10', null)).toBeNull();
    expect(millasPorLitro('10', '0')).toBeNull();
  });
  it('trimestres', () => { expect([1, 3, 4, 6, 7, 12].map(trimestreDe)).toEqual([1, 1, 2, 2, 3, 4]); });
});

describe('qué sub-pestaña le toca a cada régimen', () => {
  const v = (r: string, rfc = 'AAA010101AAA') => {
    const e = estimulosPorRegimen(r, rfc);
    return { d: e.diesel.aplica, c: e.casetas.aplica, a: e.agro.aplica, m: e.marino.aplica };
  };
  it('601 y 612: diésel, casetas y marino; agro no', () => {
    expect(v('601')).toEqual({ d: true, c: true, a: false, m: true });
    expect(v('612', 'AAAA010101AAA')).toEqual({ d: true, c: true, a: false, m: true });
  });
  it('624 Coordinados: terrestre, sin marino ni agro', () => { expect(v('624')).toEqual({ d: true, c: true, a: false, m: false }); });
  it('622: agro y marino (pesca), casetas no', () => { expect(v('622')).toEqual({ d: true, c: false, a: true, m: true }); });
  it('RESICO física y sin régimen: ninguna', () => {
    expect(v('626', 'ABCD010101AB1')).toEqual({ d: false, c: false, a: false, m: false });
    expect(v('')).toEqual({ d: false, c: false, a: false, m: false });
  });
  it('cada «no» trae su razón', () => {
    expect(estimulosPorRegimen('622', 'AAA010101AAA').casetas.razon).toMatch(/exclusivamente al transporte/);
    expect(estimulosPorRegimen('624', 'AAA010101AAA').marino.razon).toMatch(/art\. 72/);
  });
});

describe('inventario del aviso de casetas (regla 9.1.8-I)', () => {
  const completo = { nombreTecnico: 'Tractocamión T3S2', nombreComercial: 'Marca Línea', capacidad: '30', capacidadUnidad: 'TONELADAS',
    modelo: 2022, numInventario: 'INV-7', numSerie: '', placa: '' };
  it('con número de inventario basta (inciso c)', () => { expect(faltantesVehiculoAviso(completo)).toEqual([]); });
  it('sin inventario: serie Y placa', () => {
    expect(faltantesVehiculoAviso({ ...completo, numInventario: '', numSerie: 'VIN1' })).toEqual(['número de inventario, o número de serie y placa']);
    expect(faltantesVehiculoAviso({ ...completo, numInventario: '', numSerie: 'VIN1', placa: 'AB123' })).toEqual([]);
  });
  it('capacidad sin unidad no cuenta', () => {
    expect(faltantesVehiculoAviso({ ...completo, capacidadUnidad: null })).toContain('capacidad de carga o de pasajeros');
  });
  it('en el inventario del año según alta y baja', () => {
    expect(enInventarioDelAnio(2026, null, null)).toBe(true);
    expect(enInventarioDelAnio(2026, '2026-12-31', null)).toBe(true);
    expect(enInventarioDelAnio(2026, '2027-01-01', null)).toBe(false);
    expect(enInventarioDelAnio(2026, null, '2026-01-01')).toBe(true);
    expect(enInventarioDelAnio(2026, null, '2025-12-31')).toBe(false);
  });
});
