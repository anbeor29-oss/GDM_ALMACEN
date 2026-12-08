/**
 * La cédula de retenciones completa: del XML a la matriz de doce meses.
 *
 * Aquí se prueban las decisiones que NO viven en el lector de XML sino en el
 * armado: en qué mes cae cada retención, cómo se netea el subsidio contra el ISR
 * de nómina, y qué avisa la cédula de lo que NO puede ver. Un papel de trabajo
 * que calla lo que le falta es peor que uno que no existe.
 *
 * No necesita base: se le ponen a `query` las filas que devolvería.
 */
jest.mock('../../config/database', () => ({ query: jest.fn() }));

import { query } from '../../config/database';
import { cedulaRetenciones } from './retenciones.service';

const consulta = query as unknown as jest.Mock;

const facturaHonorarios = (importeIsr: number, importeIva: number) =>
  `<cfdi:Comprobante Version="4.0" SubTotal="10000.00">
    <cfdi:Emisor Rfc="PRO010101AAA" Nombre="DESPACHO" RegimenFiscal="612"/>
    <cfdi:Conceptos><cfdi:Concepto Importe="10000.00">
      <cfdi:Impuestos><cfdi:Retenciones>
        <cfdi:Retencion Base="10000.00" Impuesto="001" TipoFactor="Tasa" TasaOCuota="0.100000" Importe="${importeIsr}"/>
        <cfdi:Retencion Base="10000.00" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.106667" Importe="${importeIva}"/>
      </cfdi:Retenciones></cfdi:Impuestos>
    </cfdi:Concepto></cfdi:Conceptos>
    <cfdi:Impuestos><cfdi:Retenciones>
      <cfdi:Retencion Impuesto="001" Importe="${importeIsr}"/>
      <cfdi:Retencion Impuesto="002" Importe="${importeIva}"/>
    </cfdi:Retenciones></cfdi:Impuestos>
  </cfdi:Comprobante>`;

const recibo = (fechaPago: string, isr: number, subsidio: number, regimen = '02') =>
  `<cfdi:Comprobante Version="4.0" TipoDeComprobante="N">
    <nomina12:Nomina Version="1.2" FechaPago="${fechaPago}">
      <nomina12:Receptor TipoRegimen="${regimen}"/>
      <nomina12:Deducciones>
        <nomina12:Deduccion TipoDeduccion="002" Importe="${isr}"/>
      </nomina12:Deducciones>
      <nomina12:OtrosPagos>
        <nomina12:OtroPago TipoOtroPago="002" Importe="${subsidio}"/>
      </nomina12:OtrosPagos>
    </nomina12:Nomina>
  </cfdi:Comprobante>`;

/** Las cinco consultas, en el orden en que las hace el servicio. */
function monta(opciones: {
  pue?: any[]; complementos?: any[]; nomina?: any[]; ppd?: number;
} = {}) {
  consulta.mockReset();
  consulta
    .mockResolvedValueOnce({ rows: opciones.pue || [] })
    .mockResolvedValueOnce({ rows: opciones.complementos || [] })
    .mockResolvedValueOnce({ rows: opciones.nomina || [] })
    .mockResolvedValueOnce({ rows: [{ n: opciones.ppd || 0 }] });
}

const mes = (c: any, n: number) => c.filas[n - 1];

describe('Dónde cae cada retención', () => {
  it('la factura PUE cuenta en su mes de emisión', async () => {
    monta({ pue: [{ mes: 3, rfc_emisor: 'PRO010101AAA', nombre_emisor: 'DESPACHO', xml: facturaHonorarios(1000, 1066.67) }] });
    const c = await cedulaRetenciones('emp', 2026);
    expect(mes(c, 3).ISR_HONORARIOS).toBe(1000);
    expect(mes(c, 3).IVA_DOS_TERCIOS).toBe(1066.67);
    expect(mes(c, 2).ISR_HONORARIOS).toBe(0);
  });

  it('suma varias facturas del mismo mes y proveedor', async () => {
    monta({ pue: [
      { mes: 5, rfc_emisor: 'PRO010101AAA', nombre_emisor: 'DESPACHO', xml: facturaHonorarios(1000, 1066.67) },
      { mes: 5, rfc_emisor: 'PRO010101AAA', nombre_emisor: 'DESPACHO', xml: facturaHonorarios(500, 533.33) },
    ] });
    const c = await cedulaRetenciones('emp', 2026);
    expect(mes(c, 5).ISR_HONORARIOS).toBe(1500);
    const d = c.detalle.find((x: any) => x.mes === 5 && x.clave === 'ISR_HONORARIOS')!;
    expect(d.comprobantes).toBe(2);
    expect(d.importe).toBe(1500);
    expect(d.rfc).toBe('PRO010101AAA');
  });

  it('la nómina cae en el mes de la FECHA DE PAGO, no en el de emisión', async () => {
    // Recibo de la última quincena de diciembre, timbrado en enero: es de diciembre.
    monta({ nomina: [{ mes_emision: 1, anio_emision: 2027, xml: recibo('2026-12-31', 700, 0) }] });
    const c = await cedulaRetenciones('emp', 2026);
    expect(mes(c, 12).NOM_SUELDOS).toBe(700);
    expect(mes(c, 1).NOM_SUELDOS).toBe(0);
  });

  it('un recibo pagado en OTRO año no entra', async () => {
    monta({ nomina: [{ mes_emision: 1, anio_emision: 2026, xml: recibo('2025-12-31', 700, 0) }] });
    const c = await cedulaRetenciones('emp', 2026);
    expect(c.filas.every((f: any) => f.NOM_SUELDOS === 0)).toBe(true);
  });

  it('sin FechaPago en el XML, cae en el mes de emisión', async () => {
    monta({ nomina: [{ mes_emision: 7, anio_emision: 2026, xml: recibo('', 700, 0).replace('FechaPago=""', '') }] });
    const c = await cedulaRetenciones('emp', 2026);
    expect(mes(c, 7).NOM_SUELDOS).toBe(700);
  });
});

describe('Los totales', () => {
  it('suma por impuesto y da el total a enterar', async () => {
    monta({
      pue: [{ mes: 4, rfc_emisor: 'PRO010101AAA', nombre_emisor: 'D', xml: facturaHonorarios(1000, 1066.67) }],
      nomina: [{ mes_emision: 4, anio_emision: 2026, xml: recibo('2026-04-15', 700, 0) }],
    });
    const f = mes(await cedulaRetenciones('emp', 2026), 4);
    expect(f.totalIsrProveedores).toBe(1000);
    expect(f.totalIvaProveedores).toBe(1066.67);
    expect(f.totalNominaIsr).toBe(700);
    expect(f.nominaAEnterar).toBe(700);
    expect(f.total).toBe(2766.67);
  });

  it('el subsidio ENTREGADO baja el ISR de nómina a enterar', async () => {
    monta({ nomina: [{ mes_emision: 6, anio_emision: 2026, xml: recibo('2026-06-15', 700, 200) }] });
    const f = mes(await cedulaRetenciones('emp', 2026), 6);
    expect(f.totalNominaIsr).toBe(700);
    expect(f.NOM_SUBSIDIO).toBe(200);
    expect(f.nominaAEnterar).toBe(500);
  });

  it('si el subsidio SUPERA al ISR, NO se tapa con un cero: queda en negativo y avisa', async () => {
    // El remanente se acredita contra el ISR propio o el retenido a terceros.
    // Recortarlo a cero perdería ese saldo sin que nadie se entere.
    monta({ nomina: [{ mes_emision: 2, anio_emision: 2026, xml: recibo('2026-02-15', 100, 500) }] });
    const c = await cedulaRetenciones('emp', 2026);
    expect(mes(c, 2).nominaAEnterar).toBe(-400);
    expect(c.avisos.join(' ')).toMatch(/subsidio entregado supera/i);
  });

  it('los asimilados van en su propio renglón, no en sueldos', async () => {
    monta({ nomina: [
      { mes_emision: 8, anio_emision: 2026, xml: recibo('2026-08-15', 700, 0, '02') },
      { mes_emision: 8, anio_emision: 2026, xml: recibo('2026-08-15', 300, 0, '09') },
    ] });
    const f = mes(await cedulaRetenciones('emp', 2026), 8);
    expect(f.NOM_SUELDOS).toBe(700);
    expect(f.NOM_ASIMILADOS).toBe(300);
    expect(f.totalNominaIsr).toBe(1000);
  });

  it('una cédula sin nada da doce ceros, no un error', async () => {
    monta();
    const c = await cedulaRetenciones('emp', 2026);
    expect(c.filas).toHaveLength(12);
    expect(c.filas.every((f: any) => f.total === 0)).toBe(true);
    expect(c.detalle).toHaveLength(0);
  });
});

describe('Lo que la cédula NO puede ver, lo dice', () => {
  it('avisa de las PPD con retención que todavía no se pagan', async () => {
    monta({ ppd: 4 });
    const c = await cedulaRetenciones('emp', 2026);
    expect(c.avisos.join(' ')).toMatch(/4 factura\(s\) PPD/);
  });

  it('avisa de los complementos 1.0, que no traían impuestos', async () => {
    monta({ complementos: [{ mes: 2, rfc_emisor: 'P', nombre_emisor: 'P', xml: '<pago10:Pagos Version="1.0"/>' }] });
    const c = await cedulaRetenciones('emp', 2026);
    expect(c.avisos.join(' ')).toMatch(/versión 1\.0/i);
  });

  const roto = () => facturaHonorarios(1000, 1066.67)
    .replace('TasaOCuota="0.100000" Importe="1000"', 'TasaOCuota="0.100000" Importe="900"');

  it('cuando el desglose no cuadra, manda el IMPORTE del resumen y avisa', async () => {
    // El desglose dice 900 y el resumen 1,000. Se entera lo del resumen; no se
    // reparten 1,000 a unas tasas que el XML no respalda.
    monta({ pue: [{ mes: 9, rfc_emisor: 'P', nombre_emisor: 'P', xml: roto() }] });
    const c = await cedulaRetenciones('emp', 2026);
    expect(mes(c, 9).totalIsrProveedores).toBe(1000);
    expect(c.avisos.join(' ')).toMatch(/no cuadra/i);
  });

  it('sin tasa legible, el concepto lo da el régimen del emisor…', async () => {
    monta({ pue: [{ mes: 9, rfc_emisor: 'P', nombre_emisor: 'P', xml: roto() }] });
    const c = await cedulaRetenciones('emp', 2026);
    expect(mes(c, 9).ISR_HONORARIOS).toBe(1000);   // el emisor es 612
  });

  it('…y si el régimen tampoco distingue, cae en «otras»', async () => {
    // 601 es persona moral: ni honorarios ni arrendamiento ni RESICO. No se adivina.
    monta({ pue: [{ mes: 9, rfc_emisor: 'P', nombre_emisor: 'P', xml: roto().replace('RegimenFiscal="612"', 'RegimenFiscal="601"') }] });
    const c = await cedulaRetenciones('emp', 2026);
    expect(mes(c, 9).ISR_HONORARIOS).toBe(0);
    expect(mes(c, 9).ISR_OTRAS).toBe(1000);
  });

  it('siempre dice que los CFDI de retenciones no entran', async () => {
    monta();
    const c = await cedulaRetenciones('emp', 2026);
    expect(c.avisos.join(' ')).toMatch(/Retenciones e información de pagos/);
  });
});

/**
 * LA REGLA DEL ORIGEN.
 *
 * Las demás cédulas obedecen el selector «Origen» (CFDI o Contabilidad). Ésta
 * no, y la diferencia tiene que ser visible: es un papel por RFC y por
 * concepto, y de la contabilidad sólo sale el saldo de la cuenta de
 * retenciones —un total por mes, sin tercero—. Lo que se prueba es que la
 * cédula DECLARE la regla, porque de eso depende que la pantalla apague el
 * selector en vez de dejarlo encendido sin efecto.
 */
describe('El origen no se elige: siempre el XML', () => {
  it('la cédula declara que su origen es fijo', async () => {
    monta();
    const c: any = await cedulaRetenciones('emp', 2026);
    expect(c.origenFijo).toBe(true);
    expect(c.origen).toBe('cfdi');
  });

  it('trae la regla escrita, para que pantalla y PDF digan lo mismo', async () => {
    monta();
    const c: any = await cedulaRetenciones('emp', 2026);
    expect(c.reglaOrigen).toMatch(/SIEMPRE de los XML/);
    expect(c.reglaOrigen).toMatch(/por RFC y por concepto/);
  });

  it('no acepta un origen aunque se lo manden: la firma no lo recibe', async () => {
    /* Si algún día alguien le agrega un parámetro `origen`, este caso deja de
     * compilar o deja de pasar, que es justo lo que se quiere: la regla no se
     * cambia por accidente. */
    monta();
    const conExtra = (cedulaRetenciones as any)('emp', 2026, 'contabilidad');
    const c: any = await conExtra;
    expect(c.origen).toBe('cfdi');
    expect(cedulaRetenciones.length).toBe(2);   // companyId y anio, nada más
  });
});
