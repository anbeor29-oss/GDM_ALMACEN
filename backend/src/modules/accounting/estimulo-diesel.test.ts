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

/* ══ Agropecuario (fr. II num. 2 y fr. III) ═══════════════════════════════ */
import {
  evaluarAgro, EntradaAgro, montoAgro, evaluarFormasAgro, traeLeyendaTarjeta, PARAMETROS_AGRO,
  umaAnual, topeIngresosDevolucion, topeDevolucionMensual, devolucionDelMes, solicitudTrimestre, evaluarDevolucion,
} from './estimulo-diesel';

const p26 = PARAMETROS_AGRO[2026];
const ag: EntradaAgro = {
  destino: 'AGROPECUARIO', esBiodiesel: false, claveUnidad: 'LTR', cantidad: '100', moneda: 'MXN',
  importe: '2155.17', descuento: '0', iva: '344.83', iepsDesglosado: false, leyendaTarjeta: false,
  formas: ['04'], regimenAplica: true, parteRelacionada: false, agroExclusivo: true, sobreTope: false, parametros: p26,
};

describe('agropecuario: parámetros con fuente', () => {
  it('factor 0.355 y cuota del art. 2o.-A de cada año', () => {
    expect(p26.factor).toBe('0.355');
    expect(p26.cuota2A).toBe('0.490817');                 // 49.0817 centavos (DOF 22/12/2025)
    expect(PARAMETROS_AGRO[2027].cuota2A).toBe('0.509811'); // 50.9811 centavos (DOF 22/12/2026)
    expect(p26.umaAnio).toBe(2025);
    expect(PARAMETROS_AGRO[2027].umaAnio).toBe(2026);
    for (const a of [2026, 2027]) expect(PARAMETROS_AGRO[a].fuenteFactor).toMatch(/fr\. II, num\. 2/);
  });
});

describe('agropecuario: monto = (precio con IVA − litros × IEPS 2o.-A) × 0.355', () => {
  it('a mano', () => {
    // 2155.17 + 344.83 = 2500.00; 100 × 0.490817 = 49.0817; base 2450.9183; × 0.355 = 870.0759965
    expect(montoAgro('2155.17', '0', '344.83', '100', '0.490817', '0.355'))
      .toEqual({ bruto: '2500.00', ieps2A: '49.08', base: '2450.92', monto: '870.08' });
    expect(evaluarAgro(ag)).toMatchObject({ estado: 'PROCEDE', monto: '870.08', base: '2450.92' });
  });
  it('resta el descuento antes del IVA y usa los litros exactos', () => {
    // 1000 − 100 + 144 = 1044; 37.123 × 0.490817 = 18.220599... ; base 1025.779400...; × 0.355 = 364.1516...
    expect(montoAgro('1000', '100', '144', '37.123', '0.490817', '0.355'))
      .toEqual({ bruto: '1044.00', ieps2A: '18.22', base: '1025.78', monto: '364.15' });
  });
  it('un solo redondeo', () => {
    // base exacta 0.014000 → 0.01; × 0.355 = 0.00497 → 0.00 (redondear la base primero daría 0.01 × 0.355 = 0.00355 → 0.00 igual)
    // base exacta 1.4084507 … : 1.408451 × 0.355 = 0.5000001 → 0.50; con la base redondeada (1.41) daría 0.50055 → 0.50
    expect(montoAgro('1.408451', '0', '0', '0', '0.490817', '0.355')).toMatchObject({ monto: '0.50' });
    // 0.014085 × 0.355 = 0.005000175 → 0.01 ; base redondeada 0.01 × 0.355 = 0.00355 → 0.00
    expect(montoAgro('0.014085', '0', '0', '0', '0.490817', '0.355')).toMatchObject({ base: '0.01', monto: '0.01' });
  });
  it('null si no hay base positiva o hay basura', () => {
    expect(montoAgro('10', '0', '0', '100', '0.490817', '0.355')).toBeNull();   // el IEPS se come el precio
    expect(montoAgro('abc', '0', '0', '1', '0.490817', '0.355')).toBeNull();
    expect(montoAgro('10', '20', '0', '1', '0.490817', '0.355')).toBeNull();
  });
});

describe('agropecuario: requisitos', () => {
  it('orden de revisión', () => {
    expect(evaluarAgro({ ...ag, destino: 'MAQUINARIA' }).estado).toBe('EXCLUIDO');
    expect(evaluarAgro({ ...ag, regimenAplica: false }).estado).toBe('NO_PROCEDE');
    expect(evaluarAgro({ ...ag, parteRelacionada: true }).estado).toBe('NO_PROCEDE');
    expect(evaluarAgro({ ...ag, agroExclusivo: false }).estado).toBe('NO_PROCEDE');
    expect(evaluarAgro({ ...ag, agroExclusivo: null }).estado).toBe('REVISAR');
    expect(evaluarAgro({ ...ag, parametros: null }).estado).toBe('REVISAR');
    expect(evaluarAgro({ ...ag, sobreTope: true }).estado).toBe('REVISAR');
    expect(evaluarAgro({ ...ag, leyendaTarjeta: true }).estado).toBe('NO_PROCEDE');
    expect(evaluarAgro({ ...ag, esBiodiesel: true }).estado).toBe('REVISAR');
    expect(evaluarAgro({ ...ag, moneda: 'USD' }).estado).toBe('REVISAR');
    expect(evaluarAgro({ ...ag, claveUnidad: 'H87' }).estado).toBe('REVISAR');
    expect(evaluarAgro({ ...ag, iepsDesglosado: true }).estado).toBe('REVISAR');
    expect(evaluarAgro({ ...ag, iva: '' }).estado).toBe('REVISAR');
    expect(evaluarAgro({ ...ag, cantidad: 'x' }).estado).toBe('REVISAR');
  });
  it('lo que no procede no suma', () => {
    for (const x of [{ agroExclusivo: null }, { formas: ['01'] }, { leyendaTarjeta: true }] as Partial<EntradaAgro>[]) {
      expect(evaluarAgro({ ...ag, ...x }).monto).toBe('0.00');
    }
  });
  it('formas: efectivo y otras se revisan (deducibilidad, LISR 27-III)', () => {
    expect(evaluarFormasAgro(['01']).estado).toBe('REVISAR');
    expect(evaluarFormasAgro(['08']).estado).toBe('REVISAR');
    expect(evaluarFormasAgro([]).estado).toBe('REVISAR');
    for (const f of ['02', '03', '04', '05', '28', '29']) expect(evaluarFormasAgro([f]).estado).toBe('OK');
  });
  it('leyenda de la regla 9.1.3', () => {
    expect(traeLeyendaTarjeta('<x Leyenda="... de conformidad con lo dispuesto en la regla 9.1.3., de la RMF"/>')).toBe(true);
    expect(traeLeyendaTarjeta('El monto total consignado en el presente comprobante no deber&#225; considerarse para el c&#225;lculo del est&#237;mulo')).toBe(true);
    expect(traeLeyendaTarjeta('<cfdi:Comprobante Total="100"/>')).toBe(false);
  });
});

describe('agropecuario: IVA del concepto en el XML', () => {
  const xml = `<cfdi:Comprobante><cfdi:Conceptos>
    <cfdi:Concepto ClaveProdServ="15101505" Cantidad="100" ClaveUnidad="LTR" Importe="2155.17" Descripcion="DIESEL">
      <cfdi:Impuestos><cfdi:Traslados>
        <cfdi:Traslado Base="2155.17" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="344.83"/>
      </cfdi:Traslados><cfdi:Retenciones><cfdi:Retencion Base="1" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.04" Importe="9.99"/></cfdi:Retenciones></cfdi:Impuestos>
    </cfdi:Concepto>
    <cfdi:Concepto ClaveProdServ="15101505" Cantidad="10" ClaveUnidad="LTR" Importe="200" Descripcion="DIESEL IEPS">
      <cfdi:Impuestos><cfdi:Traslados>
        <cfdi:Traslado Base="10" Impuesto="003" TipoFactor="Cuota" TasaOCuota="7.000000" Importe="70.00"/>
        <cfdi:Traslado Base="270" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="43.20"/>
      </cfdi:Traslados></cfdi:Impuestos>
    </cfdi:Concepto>
    <cfdi:Concepto ClaveProdServ="15101505" Cantidad="5" ClaveUnidad="LTR" Importe="100"/>
  </cfdi:Conceptos></cfdi:Comprobante>`;
  it('suma sólo los traslados 002, sin retenciones, y marca el IEPS desglosado', () => {
    const cs = conceptosDiesel(xml);
    expect(cs.map((c) => [c.iva, c.iepsDesglosado])).toEqual([['344.830000', false], ['43.200000', true], ['0.000000', false]]);
  });
});

describe('devolución (fr. III)', () => {
  it('UMA anual y topes', () => {
    expect(umaAnual('3439.46')).toBe('41273.52');
    expect(topeIngresosDevolucion('41273.52', 3)).toBe('2476411.20');      // 20 × 3 socios
    expect(topeIngresosDevolucion('41273.52', 15)).toBe('8254704.00');     // se topa en 200 UMA
    expect(topeDevolucionMensual(p26, 3)).toBe('4486.17');
    expect(topeDevolucionMensual(p26, 9)).toBe('13458.51');
    expect(topeDevolucionMensual(p26, 10)).toBe('14947.81');               // 14,953.90 se topa
    expect(devolucionDelMes('20000.00', '14947.81')).toBe('14947.81');
    expect(devolucionDelMes('870.08', '4486.17')).toBe('870.08');
  });
  it('meses de solicitud', () => {
    expect([1, 2, 3, 4].map((t) => solicitudTrimestre(2026, t))).toEqual(['abril de 2026', 'julio de 2026', 'octubre de 2026', 'enero de 2027']);
  });
  const dv = { rfc: 'AGR010101AA1', regimen: '622', agroExclusivo: true as boolean | null, socios: 3 as number | null,
    ingresosAnterior: '1000000.00' as string | null, umaAnual: '41273.52' as string | null, parametros: p26 };
  it('quién puede', () => {
    expect(evaluarDevolucion(dv)).toEqual({ estado: 'OK', motivo: '', topeIngresos: '2476411.20', topeMensual: '4486.17' });
    expect(evaluarDevolucion({ ...dv, rfc: 'AGRO010101AA1' }).estado).toBe('NO');        // persona física
    expect(evaluarDevolucion({ ...dv, regimen: '601' }).estado).toBe('NO');
    expect(evaluarDevolucion({ ...dv, agroExclusivo: false }).estado).toBe('NO');
    expect(evaluarDevolucion({ ...dv, agroExclusivo: null }).estado).toBe('REVISAR');
    expect(evaluarDevolucion({ ...dv, socios: null }).estado).toBe('REVISAR');
    expect(evaluarDevolucion({ ...dv, umaAnual: null }).estado).toBe('REVISAR');
    expect(evaluarDevolucion({ ...dv, ingresosAnterior: null }).estado).toBe('REVISAR');
    expect(evaluarDevolucion({ ...dv, ingresosAnterior: '2476411.20' }).estado).toBe('OK');   // «no hayan excedido»
    expect(evaluarDevolucion({ ...dv, ingresosAnterior: '2476411.21' }).estado).toBe('NO');
    expect(evaluarDevolucion({ ...dv, parametros: null }).estado).toBe('REVISAR');
  });
});

describe('diésel de la fr. I/IV ignora lo agropecuario', () => {
  it('renglón agropecuario queda fuera de la cédula de diésel', () => {
    expect(evaluarRenglon({ ...base, destino: 'AGROPECUARIO' }).estado).toBe('EXCLUIDO');
  });
});
