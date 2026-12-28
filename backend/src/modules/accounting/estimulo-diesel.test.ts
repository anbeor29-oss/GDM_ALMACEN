import {
  aplicaRegimen, evaluarFormas, conceptosDiesel, comprobanteDe, formasDeComplemento,
  montoAcreditable, sumar, evaluarRenglon, Entrada, PARAMETROS,
} from './estimulo-diesel';

const base: Entrada = {
  esBiodiesel: false, claveUnidad: 'LTR', cantidad: '250', destino: 'TRANSPORTE', formas: ['04'],
  cuotaDisminuida: '3.8936', acuerdosEnFecha: 1, parteRelacionada: false, regimenAplica: true,
  maquinariaSobreTope: false,
};

describe('monto acreditable (litros × cuota disminuida, un solo redondeo)', () => {
  it('números a mano', () => {
    expect(montoAcreditable('250', '3.8936')).toBe('973.40');        // 973.4
    expect(montoAcreditable('250', '1.2345')).toBe('308.63');        // 308.625 → arriba
    expect(montoAcreditable('100.555', '3.4755')).toBe('349.48');    // 349.4789025
    expect(montoAcreditable('0.001', '0.0001')).toBe('0.00');
  });
  it('no redondea dos veces', () => {
    // 1.000001 × 0.004999 = 0.004999004999 → 0.00 (redondear primero a 6 decimales daría 0.004999 → 0.00 igual);
    // 1 × 0.005 = 0.005 → 0.01
    expect(montoAcreditable('1', '0.005')).toBe('0.01');
    expect(montoAcreditable('1.000001', '0.004999')).toBe('0.00');
  });
  it('suma exacta', () => { expect(sumar(['973.40', '308.63', '0.01'])).toBe('1282.04'); });
  it('rechaza basura', () => { expect(() => montoAcreditable('abc', '1')).toThrow(); });
});

describe('régimen fiscal', () => {
  it('aplican los que causan ISR con actividad', () => {
    for (const r of ['601', '612', '624', '622', '623', '620']) expect(aplicaRegimen(r, 'AAA010101AAA').aplica).toBe(true);
  });
  it('RESICO: moral sí, física no (art. 113-I LISR)', () => {
    expect(aplicaRegimen('626', 'ABC010101AB1').aplica).toBe(true);       // 12 = moral
    const pf = aplicaRegimen('626', 'ABCD010101AB1');                       // 13 = física
    expect(pf.aplica).toBe(false); expect(pf.razon).toMatch(/113-I/);
  });
  it('no aplican sueldos, arrendamiento, sin régimen', () => {
    for (const r of ['605', '606', '616', '625', '603', '']) expect(aplicaRegimen(r, 'ABCD010101AB1').aplica).toBe(false);
  });
});

describe('formas de pago (fr. IV)', () => {
  it('efectivo no procede', () => { expect(evaluarFormas(['01']).estado).toBe('NO_PROCEDE'); });
  it('mezcla con efectivo no procede', () => { expect(evaluarFormas(['04', '01']).estado).toBe('NO_PROCEDE'); });
  it('permitidas', () => { for (const f of ['02', '03', '04', '05', '28', '29']) expect(evaluarFormas([f]).estado).toBe('OK'); });
  it('otras se revisan', () => { expect(evaluarFormas(['06']).estado).toBe('REVISAR'); expect(evaluarFormas(['99']).estado).toBe('REVISAR'); });
  it('sin forma se revisa', () => { expect(evaluarFormas([]).estado).toBe('REVISAR'); });
});

describe('lectura del XML', () => {
  const xml = `<?xml version="1.0"?><cfdi:Comprobante Version="4.0" Fecha="2027-01-15T10:00:00" FormaPago="04" MetodoPago="PUE">
    <cfdi:Conceptos>
      <cfdi:Concepto ClaveProdServ="15101505" Cantidad="250.000" ClaveUnidad="LTR" Unidad="Litro" Descripcion="DIESEL" ValorUnitario="20.00" Importe="5000.00"><cfdi:Impuestos/></cfdi:Concepto>
      <cfdi:Concepto ClaveProdServ="15101801" Cantidad="10" ClaveUnidad="LTR" Descripcion="BIODIESEL B5" ValorUnitario="20" Importe="200"><cfdi:InformacionAduanera NumeroPedimento="26  47  3807  6000123"/></cfdi:Concepto>
      <cfdi:Concepto ClaveProdServ="78111804" Cantidad="1" ClaveUnidad="E48" Descripcion="Servicio" ValorUnitario="5" Importe="5"/>
    </cfdi:Conceptos></cfdi:Comprobante>`;
  it('conceptos con cantidad, unidad y pedimento', () => {
    const c = conceptosDiesel(xml);
    expect(c).toHaveLength(3);
    expect(c[0]).toMatchObject({ indice: 0, clave: '15101505', cantidad: '250.000', claveUnidad: 'LTR', pedimento: '' });
    expect(c[1]).toMatchObject({ indice: 1, clave: '15101801', pedimento: '26  47  3807  6000123' });
    expect(c[2]).toMatchObject({ indice: 2, clave: '78111804', claveUnidad: 'E48' });
  });
  it('comprobante', () => { expect(comprobanteDe(xml)).toEqual({ formaPago: '04', metodoPago: 'PUE', fecha: '2027-01-15T10:00:00' }); });
  it('complemento de pago: sólo la forma del Pago que liquida ese UUID', () => {
    const rep = `<pago20:Pagos><pago20:Pago FechaPago="2027-02-01" FormaDePagoP="03" Monto="10"><pago20:DoctoRelacionado IdDocumento="aaaaaaaa-0000-0000-0000-000000000001"/></pago20:Pago>
      <pago20:Pago FormaDePagoP="01" Monto="5"><pago20:DoctoRelacionado IdDocumento="bbbbbbbb-0000-0000-0000-000000000002"/></pago20:Pago></pago20:Pagos>`;
    expect(formasDeComplemento(rep, 'AAAAAAAA-0000-0000-0000-000000000001')).toEqual(['03']);
    expect(formasDeComplemento(rep, 'bbbbbbbb-0000-0000-0000-000000000002')).toEqual(['01']);
    expect(formasDeComplemento(rep, 'cccccccc-0000-0000-0000-000000000003')).toEqual([]);
  });
});

describe('evaluación de un renglón', () => {
  it('procede', () => { expect(evaluarRenglon(base)).toMatchObject({ estado: 'PROCEDE', monto: '973.40' }); });
  it('no aplica = excluido', () => { expect(evaluarRenglon({ ...base, destino: 'NO_APLICA' }).estado).toBe('EXCLUIDO'); });
  it('régimen que no aplica', () => { expect(evaluarRenglon({ ...base, regimenAplica: false }).estado).toBe('NO_PROCEDE'); });
  it('parte relacionada', () => { expect(evaluarRenglon({ ...base, parteRelacionada: true }).estado).toBe('NO_PROCEDE'); });
  it('efectivo en transporte no procede, en maquinaria sí', () => {
    expect(evaluarRenglon({ ...base, formas: ['01'] }).estado).toBe('NO_PROCEDE');
    expect(evaluarRenglon({ ...base, formas: ['01'], destino: 'MAQUINARIA' })).toMatchObject({ estado: 'PROCEDE', monto: '973.40' });
  });
  it('maquinaria sobre el tope se revisa', () => {
    expect(evaluarRenglon({ ...base, destino: 'MAQUINARIA', maquinariaSobreTope: true }).estado).toBe('REVISAR');
    expect(evaluarRenglon({ ...base, maquinariaSobreTope: true }).estado).toBe('PROCEDE');   // transporte no tiene tope
  });
  it('sin acuerdo aprobado, varios acuerdos, biodiésel, unidad', () => {
    expect(evaluarRenglon({ ...base, cuotaDisminuida: null }).estado).toBe('REVISAR');
    expect(evaluarRenglon({ ...base, acuerdosEnFecha: 2 }).estado).toBe('REVISAR');
    expect(evaluarRenglon({ ...base, esBiodiesel: true }).estado).toBe('REVISAR');
    expect(evaluarRenglon({ ...base, claveUnidad: 'H87' }).estado).toBe('REVISAR');
    expect(evaluarRenglon({ ...base, cantidad: 'x' }).estado).toBe('REVISAR');
  });
  it('cuota disminuida en cero da cero (semana con estímulo al 100%)', () => {
    expect(evaluarRenglon({ ...base, cuotaDisminuida: '0.0000' })).toMatchObject({ estado: 'PROCEDE', monto: '0.00' });
  });
});

describe('parámetros con fuente', () => {
  it('2026 y 2027 citan su LIF', () => {
    expect(PARAMETROS[2026].fuente).toMatch(/LIF 2026.*07\/11\/2025/);
    expect(PARAMETROS[2027].fuente).toMatch(/LIF 2027.*13\/11\/2026/);
  });
});

import { evaluarCaseta, evaluarFormasCaseta, restaImporte, montoCaseta, PARAMETROS_CASETAS, EntradaCaseta } from './estimulo-diesel';

describe('casetas (fr. V; RMF 9.1.8)', () => {
  const c: EntradaCaseta = {
    destino: 'TRANSPORTE', moneda: 'MXN', importe: '431.03', descuento: '', formas: ['04'],
    regimenAplica: true, parteRelacionada: false, transporteExclusivo: true, sobreTope: false, factor: '0.5',
  };
  it('parámetros por año con su fuente: 300 M en 2026, 250 M en 2027, factor 0.5', () => {
    expect(PARAMETROS_CASETAS[2026]).toMatchObject({ topeIngresos: '300000000', factor: '0.5' });
    expect(PARAMETROS_CASETAS[2027]).toMatchObject({ topeIngresos: '250000000', factor: '0.5' });
    expect(PARAMETROS_CASETAS[2026].fuenteFactor).toMatch(/9\.1\.8/);
  });
  it('importe sin IVA × 0.5, un solo redondeo', () => {
    expect(evaluarCaseta(c)).toMatchObject({ estado: 'PROCEDE', base: '431.03', monto: '215.52' });  // 215.515 → arriba
    expect(montoCaseta('100.00', '0.5')).toBe('50.00');
    expect(montoCaseta('0.01', '0.5')).toBe('0.01');                                                   // 0.005 → arriba
  });
  it('resta el descuento del concepto', () => {
    expect(restaImporte('500.00', '100.00')).toBe('400.00');
    expect(evaluarCaseta({ ...c, importe: '500', descuento: '100' })).toMatchObject({ base: '400.00', monto: '200.00' });
    expect(restaImporte('10', '20')).toBeNull();
    expect(restaImporte('x', '')).toBeNull();
  });
  it('formas: efectivo no, cheque se revisa, electrónicas sí', () => {
    expect(evaluarFormasCaseta(['01']).estado).toBe('NO_PROCEDE');
    expect(evaluarFormasCaseta(['02']).estado).toBe('REVISAR');
    for (const f of ['03', '04', '05', '06', '28', '29']) expect(evaluarFormasCaseta([f]).estado).toBe('OK');
    expect(evaluarFormasCaseta([]).estado).toBe('REVISAR');
  });
  it('requisitos del contribuyente', () => {
    expect(evaluarCaseta({ ...c, transporteExclusivo: false }).estado).toBe('NO_PROCEDE');
    expect(evaluarCaseta({ ...c, transporteExclusivo: null }).estado).toBe('REVISAR');
    expect(evaluarCaseta({ ...c, parteRelacionada: true }).estado).toBe('NO_PROCEDE');
    expect(evaluarCaseta({ ...c, regimenAplica: false }).estado).toBe('NO_PROCEDE');
    expect(evaluarCaseta({ ...c, sobreTope: true }).estado).toBe('REVISAR');
    expect(evaluarCaseta({ ...c, factor: null }).estado).toBe('REVISAR');
  });
  it('destino, moneda, importe', () => {
    expect(evaluarCaseta({ ...c, destino: 'NO_APLICA' }).estado).toBe('EXCLUIDO');
    expect(evaluarCaseta({ ...c, destino: 'MAQUINARIA' }).estado).toBe('EXCLUIDO');
    expect(evaluarCaseta({ ...c, moneda: 'USD' }).estado).toBe('REVISAR');
    expect(evaluarCaseta({ ...c, importe: 'abc' }).estado).toBe('REVISAR');
    expect(evaluarCaseta({ ...c, formas: ['01'] }).estado).toBe('NO_PROCEDE');
  });
});
