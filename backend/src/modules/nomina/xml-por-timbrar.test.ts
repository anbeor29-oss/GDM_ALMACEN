/**
 * El XML de un recibo cerrado y sin timbrar: se timbra con las claves que hoy pide el SAT,
 * sin cambiar nada más de lo que se cerró, y lo que ya se sabe que va a rechazar no se manda.
 */
jest.mock('../../config/database', () => ({ query: jest.fn(), transaction: jest.fn(), transactionQuery: jest.fn() }));
jest.mock('../pac/pac.service', () => ({ timbrarXml: jest.fn() }));

import { query } from '../../config/database';
import * as pac from '../pac/pac.service';
import { construirXmlPretimbre, timbrarRecibo, xmlDelRecibo, xmlPorTimbrar, xmlYProblemasPorTimbrar } from './cierre.service';

const q = query as unknown as jest.Mock;
const timbrar = pac.timbrarXml as unknown as jest.Mock;
const EMPRESA = '11111111-1111-4111-8111-111111111111';

const P = (clave: string, concepto: string, gravado: number, exento = 0) =>
  ({ clave, concepto, gravado, exento, importe: gravado + exento });
const D = (clave: string, concepto: string, importe: number) => ({ clave, concepto, importe });

/** El XML tal como se arma al cerrar el periodo. */
const alCerrar = (percepciones: any[], deducciones: any[]) => {
  const suma = (l: any[]) => l.reduce((a, c) => a + c.importe, 0);
  return construirXmlPretimbre({
    empresa: { rfc: 'AAA010101AAA', business_name: 'EMPRESA DE ENSAYO', fiscal_regime: '601', postal_code: '44100',
      registro_patronal: 'Y0000000000' },
    periodo: { tipo: 'QUINCENAL', fecha_inicio: '2026-12-16', fecha_fin: '2026-12-31', fecha_pago: '2026-12-30' },
    recibo: {
      num_empleado: '7', nombre: 'PERSONA DE ENSAYO', rfc: 'XAXX010101000', nss: '00000000000', dias: 15,
      percepciones, deducciones,
      total_percepciones: suma(percepciones), total_deducciones: suma(deducciones), neto: suma(percepciones) - suma(deducciones),
    },
    empleado: { salario_diario_integrado: 367.26, puesto: 'Operador', entidad_federativa: 'JAL', fecha_ingreso: '2024-01-15',
      riesgo_puesto: '1' },
    tipoNomina: 'O',
  } as any);
};
const recibo = (percepciones: any[], deducciones: any[], mas: any = {}) => ({
  id: 'r1', num_empleado: '7', nombre: 'PERSONA DE ENSAYO', estatus: 'PENDIENTE', uuid: null, origen: 'NEXO',
  es_asimilados: false, percepciones, deducciones, xml_pretimbre: alCerrar(percepciones, deducciones),
  xml_timbrado: null, total_otros_pagos: '0', neto: '1000', ...mas,
});
const claves = (xml: string) => [...xml.matchAll(/Tipo(Percepcion|Deduccion)="(\w+)" Clave="(\w+)"/g)].map((m) => [m[2], m[3]]);
const fuera = (xml: string) => xml
  .replace(/<nomina12:Percepciones[\s\S]*<\/nomina12:Percepciones>/, '')
  .replace(/<nomina12:Deducciones[\s\S]*<\/nomina12:Deducciones>/, '');

describe('xmlPorTimbrar', () => {
  test('un recibo de hoy se timbra tal como se cerró, letra por letra', () => {
    const r = recibo(
      [P('001', 'Sueldo', 5250), P('029', 'Vales de despensa', 0, 500), P('054', 'Días de descanso laborados', 350, 350)],
      [D('002', 'ISR', 150.44), D('009', 'Crédito INFONAVIT', 700), D('004', 'Seguro de daños INFONAVIT', 15)]);
    expect(xmlPorTimbrar(r)).toBe(r.xml_pretimbre);
  });

  test('uno cerrado con las claves viejas sale con las del SAT, y lo demás no se mueve', () => {
    const r = recibo(
      [P('001', 'Sueldo', 5250), P('015', 'Vales de despensa', 0, 500), P('046', 'Comisiones', 800)],
      [D('002', 'ISR', 150), D('004', 'Crédito INFONAVIT', 700), D('004', 'Seguro de daños INFONAVIT', 15)]);
    const xml = xmlPorTimbrar(r);
    expect(claves(xml)).toEqual([
      ['001', 'P001'], ['029', 'P029'], ['028', 'P028'], ['002', 'D002'], ['009', 'D009'], ['004', 'D004']]);
    expect(fuera(xml)).toBe(fuera(r.xml_pretimbre));
    expect(xml).toContain('TotalSueldos="6550.00" TotalGravado="6050.00" TotalExento="500.00"');
  });

  test('un asimilado sale en un solo renglón 046, aunque se haya cerrado con otras claves', () => {
    const r = recibo([P('001', 'Sueldo', 0), P('028', 'Comisiones', 7000), P('050', 'Viáticos', 0, 1000)],
      [D('002', 'ISR', 500)], { es_asimilados: true });
    const xml = xmlPorTimbrar(r);
    expect(xml.match(/<nomina12:Percepcion /g)).toHaveLength(1);
    expect(xml).toContain('TipoPercepcion="046" Clave="P046" Concepto="Ingresos asimilados a salarios" ' +
      'ImporteGravado="8000.00" ImporteExento="0.00"');
    expect(xml).toContain('TotalSueldos="8000.00" TotalGravado="8000.00" TotalExento="0.00"');
  });

  test('FormaPago no va en la nómina, y se le quita al recibo que se cerró con ella', () => {
    const r = recibo([P('001', 'Sueldo', 100)], []);
    expect(r.xml_pretimbre).toContain('MetodoPago="PUE"');
    expect(r.xml_pretimbre).not.toContain('FormaPago');
    const antes = r.xml_pretimbre.replace('MetodoPago="PUE"', 'MetodoPago="PUE" FormaPago="99"');
    expect(xmlPorTimbrar({ ...r, xml_pretimbre: antes })).toBe(r.xml_pretimbre);
  });

  test('un signo de pesos en el nombre del concepto se copia, no se interpreta', () => {
    const r = recibo([P('038', "Bono $& $1 $' <A&B>", 100)], []);
    expect(r.xml_pretimbre).toContain('Concepto="Bono $&amp; $1 $&apos; &lt;A&amp;B&gt;"');
    expect(xmlPorTimbrar(r)).toBe(r.xml_pretimbre);
  });

  test('lo que no hizo NEXO no se toca', () => {
    const ajeno = '<nomina12:Percepciones TotalSueldos="100"><otro/></nomina12:Percepciones>';
    const r = recibo([P('046', 'Comisiones', 100)], [], { origen: 'CONTPAQ', xml_pretimbre: ajeno });
    expect(xmlPorTimbrar(r)).toBe(ajeno);
    expect(xmlPorTimbrar({ ...r, origen: 'NEXO', xml_pretimbre: null as any })).toBeNull();
  });
});

describe('construirXmlPretimbre: los nodos que dependen de lo pagado', () => {
  const xml = (percepciones: any[], deducciones: any[], mas: any = {}) => {
    const r = recibo(percepciones, deducciones);
    return mas.subsidio !== undefined
      ? construirXmlPretimbre({
          empresa: { rfc: 'AAA010101AAA', business_name: 'E', postal_code: '44100', registro_patronal: 'Y0000000000' },
          periodo: { tipo: 'QUINCENAL', fecha_inicio: '2026-12-16', fecha_fin: '2026-12-31' },
          recibo: { num_empleado: '7', nombre: 'P', rfc: 'XAXX010101000', nss: '00000000000', dias: 15,
            percepciones, deducciones, subsidio_causado: mas.subsidio },
          empleado: { fecha_ingreso: '2024-01-15', riesgo_puesto: '1', salario_diario: 400 },
        } as any)
      : r.xml_pretimbre;
  };

  test('TotalPercepciones y SubTotal incluyen la separación (NOM37, NOM20)', () => {
    const x = xml([P('001', 'Sueldo', 6000), P('025', 'Indemnización', 20000, 10000)], [D('002', 'ISR', 3000)]);
    expect(x).toMatch(/<nomina12:Nomina [^>]*TotalPercepciones="36000.00"/);
    expect(x).toMatch(/<cfdi:Comprobante [^>]*SubTotal="36000.00"[^>]*Descuento="3000.00"[^>]*Total="33000.00"/);
    expect(x).toContain('ValorUnitario="36000.00" Importe="36000.00" Descuento="3000.00"');
    expect(x).toContain('<nomina12:SeparacionIndemnizacion TotalPagado="30000.00"');
  });

  test('el subsidio va en OtrosPagos con importe cero y no cambia el total', () => {
    const x = xml([P('001', 'Sueldo', 3000)], [], { subsidio: 210.5 });
    expect(x).toContain('<nomina12:SubsidioAlEmpleo SubsidioCausado="210.50"/>');
    expect(x).toMatch(/TotalOtrosPagos="0.00"/);
    expect(x).toMatch(/SubTotal="3000.00"[^>]*Total="3000.00"/);
    expect(x).not.toContain('<nomina12:Deducciones');   // NOM38: sin deducciones no va el nodo
    expect(x).not.toMatch(/TotalDeducciones=/);
  });

  test('registro patronal: antigüedad y riesgo del puesto (NOM44); sin él, el atributo no va vacío', () => {
    const con = xml([P('001', 'Sueldo', 3000)], [], { subsidio: 0 });
    expect(con).toMatch(/Antigüedad="P15\dW"/);
    expect(con).toContain('RiesgoPuesto="1"');
    const sin = recibo([P('001', 'Sueldo', 100)], []).xml_pretimbre.replace(/RegistroPatronal="[^"]*"/, 'RegistroPatronal=""');
    const r = xmlYProblemasPorTimbrar({ origen: 'NEXO', es_asimilados: false, percepciones: [P('001', 'Sueldo', 100)], deducciones: [], xml_pretimbre: sin });
    expect(r.xml).not.toContain('RegistroPatronal');
    expect(r.problemas.join(' ')).toMatch(/NOM42/);
  });

  test('la fecha del CFDI va en hora de México, no en UTC', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-29T03:30:00Z'));   // 28/12 21:30 en México
    try {
      expect(xml([P('001', 'Sueldo', 100)], [], { subsidio: 0 })).toContain('Fecha="2026-12-28T21:30:00"');
    } finally { jest.useRealTimers(); }
  });
});

describe('timbrarRecibo', () => {
  beforeEach(() => {
    q.mockReset(); timbrar.mockReset();
    timbrar.mockResolvedValue({ success: true, uuid: 'U-1', xml_stamped: '<sellado/>' });
  });
  const con = (r: any) => q.mockImplementation(async (sql: string) => (/^\s*SELECT/.test(sql) ? { rows: [r] } : { rows: [], rowCount: 1 }));
  const guardado = () => q.mock.calls.find((c) => /UPDATE nomina_recibos/.test(c[0]));

  test('al PAC va el XML con las claves de hoy, y se guarda el que él sella', async () => {
    con(recibo([P('015', 'Vales de despensa', 0, 500)], []));
    await timbrarRecibo(EMPRESA, 'r1');
    expect(timbrar).toHaveBeenCalledTimes(1);
    expect(claves(timbrar.mock.calls[0][1])).toEqual([['029', 'P029']]);
    expect(guardado()![1]).toContain('<sellado/>');
  });

  test('si el PAC no devuelve el XML, se guarda el que se le mandó, no el viejo', async () => {
    timbrar.mockResolvedValue({ success: true, uuid: 'U-1' });
    con(recibo([P('015', 'Vales de despensa', 0, 500)], []));
    await timbrarRecibo(EMPRESA, 'r1');
    expect(guardado()![1]).toContain(timbrar.mock.calls[0][1]);
  });

  /* Hasta el 28/12/2026 la jubilación no se mandaba: faltaba su nodo. Ya va. */
  test.each([
    ['039', 'Jubilaciones y pensiones', 'TotalUnaExhibicion="5000.00"'],
    ['040', 'Jubilaciones y pensiones', 'TotalUnaExhibicion="5000.00"'],   // la 040 no existe: es 039
    ['044', 'Pensión en parcialidades', 'TotalParcialidad="5000.00"'],
  ])('una jubilación (%s) se manda con su nodo', async (clave, concepto, nodo) => {
    con(recibo([P('001', 'Sueldo', 100), P(clave, concepto, 5000)], []));
    await timbrarRecibo(EMPRESA, 'r1');
    expect(timbrar).toHaveBeenCalledTimes(1);
    expect(timbrar.mock.calls[0][1]).toContain(nodo);
    expect(timbrar.mock.calls[0][1]).toContain('TotalJubilacionPensionRetiro="5000.00"');
    expect(timbrar.mock.calls[0][1]).toMatch(/<nomina12:Nomina [^>]*TotalPercepciones="5100.00"/);
  });

  test('lo que el SAT va a rechazar no se manda, y se dice qué falta', async () => {
    con(recibo([P('001', 'Sueldo', 100), P('019', 'Horas extra', 300, 300)], []));
    await expect(timbrarRecibo(EMPRESA, 'r1')).rejects.toThrow(/PERSONA DE ENSAYO.*Horas extra \(019\) sin el desglose/);
    expect(timbrar).not.toHaveBeenCalled();
  });

  test('un recibo cerrado antes de que el XML llevara la clase de riesgo la toma del puesto', async () => {
    const r = recibo([P('001', 'Sueldo', 100)], []);
    r.xml_pretimbre = r.xml_pretimbre.replace(/\s+RiesgoPuesto="1"/, '');
    con({ ...r, riesgo_puesto: '3' });
    await timbrarRecibo(EMPRESA, 'r1');
    expect(timbrar.mock.calls[0][1]).toContain('RiesgoPuesto="3"');
    con({ ...r, riesgo_puesto: null });
    await expect(timbrarRecibo(EMPRESA, 'r1')).rejects.toThrow(/clase de riesgo del puesto/);
  });

  test('«039 Otros ingresos gravados» es de los viejos: ése sí se timbra, como 038', async () => {
    con(recibo([P('039', 'Otros ingresos gravados', 100)], []));
    await timbrarRecibo(EMPRESA, 'r1');
    expect(claves(timbrar.mock.calls[0][1])).toEqual([['038', 'P038']]);
  });

  test('con el subsidio sumado al neto no se manda, y dice los dos importes', async () => {
    con(recibo([P('001', 'Sueldo', 5250)], [], { total_otros_pagos: '264.30', neto: '5265.78' }));
    await expect(timbrarRecibo(EMPRESA, 'r1')).rejects.toThrow(/\$264\.30.*\$5001\.48.*\$5265\.78/);
    expect(timbrar).not.toHaveBeenCalled();
  });

  test('pide el origen y si el periodo es de asimilados: sin eso no hay cómo traducir', async () => {
    con(recibo([P('001', 'Sueldo', 100)], []));
    await timbrarRecibo(EMPRESA, 'r1');
    expect(q.mock.calls[0][0]).toMatch(/r\.origen[\s\S]*p\.es_asimilados[\s\S]*r\.company_id = \$2/);
  });
});

describe('xmlDelRecibo', () => {
  const con = (r: any) => { q.mockReset(); q.mockResolvedValue({ rows: [r] }); };

  test('sin timbrar enseña lo mismo que se va a timbrar', async () => {
    con(recibo([P('015', 'Vales de despensa', 0, 500)], []));
    const r = await xmlDelRecibo(EMPRESA, 'r1');
    expect(claves(r.xml)).toEqual([['029', 'P029']]);
    expect(Object.keys(r).sort()).toEqual(['estatus', 'nombre', 'num_empleado', 'xml']);
  });

  test('ya timbrado enseña el que tiene el SAT, con la clave con la que salió', async () => {
    con(recibo([P('015', 'Vales de despensa', 0, 500)], [], { xml_timbrado: '<timbrado TipoPercepcion="015"/>' }));
    expect((await xmlDelRecibo(EMPRESA, 'r1')).xml).toBe('<timbrado TipoPercepcion="015"/>');
  });
});
