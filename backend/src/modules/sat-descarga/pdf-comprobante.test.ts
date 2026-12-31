/**
 * El PDF de un CFDI de la bóveda: sale del XML, dice lo mismo que el XML y no
 * mueve las fechas de zona.
 */
jest.mock('../../config/database', () => ({ query: jest.fn() }));

import { query } from '../../config/database';
import { leerCfdi, pdfDeCfdi, fechaCfdi, cadenaTimbre, pdfParaDescarga } from './pdf-comprobante.service';

const q = query as unknown as jest.Mock;

const TFD = `<tfd:TimbreFiscalDigital xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="1.1"
  UUID="AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE" FechaTimbrado="2026-12-02T23:40:00" RfcProvCertif="SPR190613I52"
  SelloCFD="SELLOCFDDEPRUEBA12345678" NoCertificadoSAT="00001000000500000000" SelloSAT="SELLOSATDEPRUEBA"/>`;

const factura = (n = 1) => `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0" Serie="F" Folio="151"
  Fecha="2026-12-02T23:10:05" SubTotal="${n * 100}" Total="${n * 116}" Moneda="MXN" TipoDeComprobante="I"
  MetodoPago="PPD" FormaPago="99" LugarExpedicion="44100" NoCertificado="00001000000500000001" Exportacion="01">
  <cfdi:Emisor Rfc="EKU9003173C9" Nombre="EMISOR DE PRUEBA" RegimenFiscal="612"/>
  <cfdi:Receptor Rfc="XAXX010101000" Nombre="RECEPTOR DE PRUEBA" UsoCFDI="G03" DomicilioFiscalReceptor="44100" RegimenFiscalReceptor="616"/>
  <cfdi:Conceptos>${Array.from({ length: n }, (_, i) => `
    <cfdi:Concepto ClaveProdServ="01010101" Cantidad="1" ClaveUnidad="E48" Descripcion="Servicio de prueba ${i + 1}"
      ValorUnitario="100" Importe="100" ObjetoImp="02">
      <cfdi:Impuestos><cfdi:Traslados><cfdi:Traslado Base="100" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="16"/></cfdi:Traslados></cfdi:Impuestos>
    </cfdi:Concepto>`).join('')}
  </cfdi:Conceptos>
  <cfdi:Impuestos TotalImpuestosTrasladados="${n * 16}"/>
  <cfdi:Complemento>${TFD}</cfdi:Complemento>
</cfdi:Comprobante>`;

const pago = `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:pago20="http://www.sat.gob.mx/Pagos20"
  Version="4.0" Serie="P" Folio="9" Fecha="2026-12-20T10:00:00" SubTotal="0" Total="0" Moneda="XXX" TipoDeComprobante="P" LugarExpedicion="44100">
  <cfdi:Emisor Rfc="EKU9003173C9" Nombre="EMISOR DE PRUEBA" RegimenFiscal="612"/>
  <cfdi:Receptor Rfc="XAXX010101000" Nombre="RECEPTOR DE PRUEBA" UsoCFDI="CP01"/>
  <cfdi:Conceptos><cfdi:Concepto ClaveProdServ="84111506" Cantidad="1" ClaveUnidad="ACT" Descripcion="Pago" ValorUnitario="0" Importe="0" ObjetoImp="01"/></cfdi:Conceptos>
  <cfdi:Complemento>
    <pago20:Pagos Version="2.0">
      <pago20:Pago FechaPago="2026-12-19T12:00:00" FormaDePagoP="03" MonedaP="MXN" Monto="116.00">
        <pago20:DoctoRelacionado IdDocumento="AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE" Serie="F" Folio="151"
          MonedaDR="MXN" NumParcialidad="1" ImpSaldoAnt="116.00" ImpPagado="116.00" ImpSaldoInsoluto="0.00" ObjetoImpDR="01"/>
      </pago20:Pago>
    </pago20:Pagos>
    ${TFD}
  </cfdi:Complemento>
</cfdi:Comprobante>`;

const paginas = (b: Buffer) => (b.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;

describe('leerCfdi', () => {
  test('lee factura, conceptos con su IVA y el timbre, sin importar el prefijo', async () => {
    const f = await leerCfdi(factura(2));
    expect(f.tipo).toBe('I');
    expect([f.serie, f.folio]).toEqual(['F', '151']);
    expect(f.emisor.nombre).toBe('EMISOR DE PRUEBA');
    expect(f.conceptos).toHaveLength(2);
    expect(f.conceptos[0].iva).toBe('16%');
    expect(f.totalTraslados).toBe('32');
    expect(f.timbre.uuid).toBe('AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE');
  });
  test('lee el complemento de pago 2.0 y sus documentos relacionados', async () => {
    const f = await leerCfdi(pago);
    expect(f.pagos).toHaveLength(1);
    expect(f.pagos[0].monto).toBe('116.00');
    expect(f.pagos[0].docs[0]).toMatchObject({ folio: '151', pagado: '116.00', saldoInsoluto: '0.00' });
  });
  test('un archivo que no es CFDI se dice, no se imprime en blanco', async () => {
    await expect(leerCfdi('<otra><cosa/></otra>')).rejects.toThrow(/no es un CFDI/);
  });
});

test('la fecha sale como la trae el CFDI: el 2 a las 23:10 no se vuelve día 3', () => {
  expect(fechaCfdi('2026-12-02T23:10:05')).toBe('02/12/2026 23:10');
  expect(fechaCfdi('2026-12-19')).toBe('19/12/2026');
});

test('cadena original del timbre (TFD 1.1)', async () => {
  const f = await leerCfdi(factura());
  expect(cadenaTimbre(f.timbre)).toBe(
    '||1.1|AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE|2026-12-02T23:40:00|SPR190613I52|SELLOCFDDEPRUEBA12345678|00001000000500000000||');
});

describe('pdfDeCfdi', () => {
  test('factura, nota y pago salen como PDF de una página', async () => {
    for (const x of [factura(), pago]) {
      const b = await pdfDeCfdi(x);
      expect(b.subarray(0, 5).toString()).toBe('%PDF-');
      expect(paginas(b)).toBe(1);
    }
  });
  test('una factura de 80 conceptos sigue en otra hoja, con la tabla entera (2 o 3 hojas, no una por renglón)', async () => {
    const n = paginas(await pdfDeCfdi(factura(80)));
    expect(n).toBeGreaterThan(1);
    expect(n).toBeLessThanOrEqual(3);
  });
});

describe('pdfParaDescarga', () => {
  beforeEach(() => q.mockReset());
  test('se llama como su XML, con .pdf', async () => {
    q.mockResolvedValueOnce({ rows: [{ uuid: 'AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE', serie: 'F', folio: '151', xml: factura() }] });
    const r: any = await pdfParaDescarga('c', 'id');
    expect(r.estado).toBe('ok');
    expect(r.nombre).toMatch(/^F-151_.*\.pdf$/);
  });
  test('sin XML en la bóveda no hay PDF, y lo dice', async () => {
    q.mockResolvedValueOnce({ rows: [{ uuid: 'X', serie: null, folio: null, xml: null }] });
    const r: any = await pdfParaDescarga('c', 'id');
    expect(r.estado).toBe('falta');
    expect(r.motivo).toMatch(/sólo hay metadatos/);
  });
});

describe('renta de inmueble: cuenta predial', () => {
  it('cada CuentaPredial del concepto queda bajo su descripción; sin nodo, la descripción no cambia', async () => {
    const xml = factura(2).replace(
      /(Descripcion="Servicio de prueba 1"[\s\S]*?<\/cfdi:Impuestos>)/,
      '$1<cfdi:CuentaPredial Numero="010120345"/><cfdi:CuentaPredial Numero="LOC77"/>',
    );
    const c: any = await leerCfdi(xml);
    expect(c.conceptos[0].descripcion).toBe('Servicio de prueba 1\nCuenta predial: 010120345\nCuenta predial: LOC77');
    expect(c.conceptos[1].descripcion).toBe('Servicio de prueba 2');
  });
});
