/**
 * CFDI DE RETENCIONES.
 *
 * Lo que se fija aquí no es «que lea un XML» —eso se ve leyendo el código—,
 * sino las trampas que, adivinadas, dejan el documento entrando VACÍO y en
 * silencio:
 *
 *   1. La 1.0 y la 2.0 cambian la CAPITALIZACIÓN de los mismos campos.
 *      `montoTotRet` contra `MontoTotRet`. Si sólo se lee una forma, los
 *      comprobantes de la otra entran con el monto retenido en blanco — y el
 *      monto retenido ES el documento.
 *   2. Un CFDI normal con nodos `Retencion` dentro NO es un comprobante de
 *      retenciones. Confundirlos metería facturas en la familia equivocada.
 *   3. El receptor va un nivel más adentro, en `<Nacional>` o `<Extranjero>`,
 *      y el extranjero no tiene RFC.
 *   4. Un comprobante puede traer VARIOS renglones de impuestos.
 */
import {
  esRetencion, leerRetencion, fechaDeRetencion,
} from './retenciones-xml-sat';
import { xmlDeIndice } from './retenciones-sat.service';

jest.mock('../../config/database', () => ({ query: jest.fn() }));
jest.mock('../satgo/satgo.service', () => ({ accessToken: jest.fn() }));
jest.mock('../../middleware/logger', () => ({ __esModule: true, default: { warn: jest.fn(), info: jest.fn() } }));

/** Retenciones 2.0 — mayúscula inicial en los montos. */
const XML_20 = `<?xml version="1.0" encoding="UTF-8"?>
<retenciones:Retenciones xmlns:retenciones="http://www.sat.gob.mx/esquemas/retencionpago/2"
  Version="2.0" FolioInt="RET-100" FechaExp="2026-03-15T12:00:00"
  LugarExpRetenc="64000" CveRetenc="14">
  <retenciones:Emisor RfcE="AAA010101AAA" NomDenRazSocE="EMPRESA QUE RETIENE SA" RegimenFiscalE="601"/>
  <retenciones:Receptor NacionalidadR="Nacional">
    <retenciones:Nacional RfcR="BBB020202BBB" NomDenRazSocR="PERSONA RETENIDA" DomicilioFiscalR="64000"/>
  </retenciones:Receptor>
  <retenciones:Periodo MesIni="1" MesFin="3" Ejerc="2026"/>
  <retenciones:Totales MontoTotOperacion="100000.00" MontoTotGrav="100000.00"
    MontoTotExent="0.00" MontoTotRet="10000.00">
    <retenciones:ImpRetenidos BaseRet="100000.00" ImpuestoRet="01" MontoRet="10000.00" TipoPagoRet="Pago definitivo"/>
  </retenciones:Totales>
  <tfd:TimbreFiscalDigital xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital"
    UUID="11111111-2222-3333-4444-555555555555" FechaTimbrado="2026-03-15T12:05:00"/>
</retenciones:Retenciones>`;

/** Retenciones 1.0 — MINÚSCULA inicial en los montos. Ésta es la trampa. */
const XML_10 = `<?xml version="1.0" encoding="UTF-8"?>
<retenciones:Retenciones xmlns:retenciones="http://www.sat.gob.mx/esquemas/retencionpago/1"
  Version="1.0" FolioInt="RET-001" FechaExp="2022-06-10T09:30:00" CveRetenc="02">
  <retenciones:Emisor RFCEmisor="CCC030303CCC" NomDenRazSocE="PAGADORA ANTIGUA SA"/>
  <retenciones:Receptor Nacionalidad="Nacional">
    <retenciones:Nacional RFCRecep="DDD040404DDD" NomDenRazSocR="RECEPTOR VIEJO"/>
  </retenciones:Receptor>
  <retenciones:Periodo MesIni="6" MesFin="6" Ejerc="2022"/>
  <retenciones:Totales montoTotOperacion="50000.00" montoTotGrav="50000.00"
    montoTotExent="0.00" montoTotRet="5000.00">
    <retenciones:ImpRetenidos BaseRet="50000.00" Impuesto="01" montoRet="5000.00" TipoPagoRet="Pago provisional"/>
  </retenciones:Totales>
  <tfd:TimbreFiscalDigital xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital"
    UUID="99999999-8888-7777-6666-555555555555" FechaTimbrado="2022-06-10T09:35:00"/>
</retenciones:Retenciones>`;

/** Un CFDI ORDINARIO que trae retenciones dentro. NO es un comprobante de retenciones. */
const XML_CFDI_CON_RETENCION = `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0"
  Fecha="2026-05-01T10:00:00" TipoDeComprobante="I" SubTotal="1000.00" Total="1026.67">
  <cfdi:Emisor Rfc="EEE050505EEE" Nombre="PROVEEDOR"/>
  <cfdi:Receptor Rfc="AAA010101AAA" Nombre="CLIENTE"/>
  <cfdi:Impuestos>
    <cfdi:Retenciones>
      <cfdi:Retencion Base="1000.00" Impuesto="002" TasaOCuota="0.106667" Importe="106.67"/>
    </cfdi:Retenciones>
  </cfdi:Impuestos>
  <tfd:TimbreFiscalDigital xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital"
    UUID="AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE"/>
</cfdi:Comprobante>`;

describe('distinguir un comprobante de retenciones', () => {
  it('reconoce la 2.0 y la 1.0', () => {
    expect(esRetencion(XML_20)).toBe(true);
    expect(esRetencion(XML_10)).toBe(true);
  });

  /* LA CONFUSIÓN CARA. Un CFDI normal lleva <cfdi:Retenciones> dentro de
     <cfdi:Impuestos> cada vez que a alguien le retienen IVA, que es
     constantemente. Si eso contara como comprobante de retenciones, media
     bóveda acabaría reclasificada. */
  it('NO confunde un CFDI normal que trae retenciones dentro', () => {
    expect(esRetencion(XML_CFDI_CON_RETENCION)).toBe(false);
    expect(leerRetencion(XML_CFDI_CON_RETENCION)).toBeNull();
  });

  it('aguanta basura sin reventar', () => {
    expect(esRetencion('')).toBe(false);
    expect(esRetencion('no soy xml')).toBe(false);
    expect(leerRetencion('<otra/>')).toBeNull();
  });
});

describe('leer una retencion 2.0', () => {
  const r = leerRetencion(XML_20)!;

  it('saca folio fiscal, version y clave de retencion', () => {
    expect(r.uuid).toBe('11111111-2222-3333-4444-555555555555');
    expect(r.version).toBe('2.0');
    expect(r.claveRetencion).toBe('14');
    expect(r.folioInterno).toBe('RET-100');
  });

  it('saca emisor y receptor, con el receptor un nivel mas adentro', () => {
    expect(r.rfcEmisor).toBe('AAA010101AAA');
    expect(r.nombreEmisor).toBe('EMPRESA QUE RETIENE SA');
    expect(r.rfcReceptor).toBe('BBB020202BBB');
    expect(r.nombreReceptor).toBe('PERSONA RETENIDA');
    expect(r.extranjero).toBe(false);
  });

  it('saca EL DATO: el monto retenido', () => {
    expect(r.montoTotalRetenido).toBe(10000);
    expect(r.montoTotalOperacion).toBe(100000);
  });

  it('saca el periodo, que es lo que ampara', () => {
    expect(r.ejercicio).toBe(2026);
    expect(r.mesInicial).toBe(1);
    expect(r.mesFinal).toBe(3);
  });

  it('saca el desglose de impuestos', () => {
    expect(r.impuestos).toHaveLength(1);
    expect(r.impuestos[0]).toEqual({
      base: 100000, impuesto: '01', monto: 10000, tipoPago: 'Pago definitivo',
    });
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * LA TRAMPA DE LA 1.0: los mismos campos con otra capitalizacion.
 *
 * Si el lector sólo conoce la forma de la 2.0, estos comprobantes entran con
 * TODOS los montos en null y nadie se entera: la fila existe, el XML está
 * guardado, y el importe que hay que enterar al SAT sale en blanco.
 * ══════════════════════════════════════════════════════════════════════════ */
describe('leer una retencion 1.0, que escribe los montos en minuscula', () => {
  const r = leerRetencion(XML_10)!;

  it('saca el monto retenido pese a que se llama montoTotRet', () => {
    expect(r.montoTotalRetenido).toBe(5000);
    expect(r.montoTotalOperacion).toBe(50000);
    expect(r.montoTotalGravado).toBe(50000);
  });

  it('saca el emisor pese a que se llama RFCEmisor y no RfcE', () => {
    expect(r.rfcEmisor).toBe('CCC030303CCC');
  });

  it('saca el receptor pese a que se llama RFCRecep y no RfcR', () => {
    expect(r.rfcReceptor).toBe('DDD040404DDD');
  });

  it('saca el impuesto pese a que se llama Impuesto y montoRet', () => {
    expect(r.impuestos[0].impuesto).toBe('01');
    expect(r.impuestos[0].monto).toBe(5000);
  });

  it('y reconoce la version', () => {
    expect(r.version).toBe('1.0');
  });
});

describe('receptor extranjero', () => {
  const XML_EXT = XML_20
    .replace('NacionalidadR="Nacional"', 'NacionalidadR="Extranjero"')
    .replace(
      '<retenciones:Nacional RfcR="BBB020202BBB" NomDenRazSocR="PERSONA RETENIDA" DomicilioFiscalR="64000"/>',
      '<retenciones:Extranjero NumRegIdTribR="US-123456" NomDenRazSocR="FOREIGN CORP LLC"/>');

  it('no tiene RFC y no se le inventa uno', () => {
    const r = leerRetencion(XML_EXT)!;
    expect(r.extranjero).toBe(true);
    expect(r.rfcReceptor).toBeNull();
    expect(r.numRegIdTrib).toBe('US-123456');
    expect(r.nombreReceptor).toBe('FOREIGN CORP LLC');
  });
});

describe('varios impuestos en un comprobante', () => {
  const XML_DOS = XML_20.replace(
    '<retenciones:ImpRetenidos BaseRet="100000.00" ImpuestoRet="01" MontoRet="10000.00" TipoPagoRet="Pago definitivo"/>',
    '<retenciones:ImpRetenidos BaseRet="100000.00" ImpuestoRet="01" MontoRet="10000.00" TipoPagoRet="Pago definitivo"/>'
    + '<retenciones:ImpRetenidos BaseRet="100000.00" ImpuestoRet="02" MontoRet="16000.00" TipoPagoRet="Pago definitivo"/>');

  /* Quedarse con el primero perderia dinero, y en silencio. */
  it('los lee TODOS, no solo el primero', () => {
    const r = leerRetencion(XML_DOS)!;
    expect(r.impuestos).toHaveLength(2);
    expect(r.impuestos.map((x) => x.monto)).toEqual([10000, 16000]);
  });
});

describe('la fecha con la que entra a contabilidad', () => {
  it('es la de expedicion, no la del periodo', () => {
    /* El periodo de este comprobante es enero-marzo; la fecha es 15/03. Usar
       el periodo metería el documento en el mes equivocado. */
    expect(fechaDeRetencion(leerRetencion(XML_20)!)).toBe('2026-03-15T12:00:00');
  });

  it('si faltara la expedicion, cae en la del timbre', () => {
    const sinExp = XML_20.replace('FechaExp="2026-03-15T12:00:00"', '');
    expect(fechaDeRetencion(leerRetencion(sinExp)!)).toBe('2026-03-15T12:05:00');
  });
});

describe('el XML que manda el proveedor viene en base64', () => {
  it('lo decodifica', () => {
    const b64 = Buffer.from(XML_20, 'utf8').toString('base64');
    expect(xmlDeIndice({ content: b64 })).toContain('<retenciones:Retenciones');
  });

  it('sin content, no hay documento', () => {
    expect(xmlDeIndice({})).toBeNull();
    expect(xmlDeIndice({ content: '' })).toBeNull();
  });

  /* Un base64 que no era XML entraria como basura silenciosa en la boveda. */
  it('un base64 que no es XML NO se guarda como si lo fuera', () => {
    expect(xmlDeIndice({ content: Buffer.from('no soy xml').toString('base64') })).toBeNull();
  });
});
