/**
 * Lectura y clasificación de las retenciones que la empresa hace como RETENEDOR.
 *
 * Lo que de verdad se prueba aquí no es que sume: es que **no se invente el
 * nombre**. Una retención del 4 % etiquetada como «honorarios» se entera en el
 * renglón equivocado de la declaración y nadie lo nota hasta la carta del SAT.
 * Por eso casi todas las pruebas de abajo son de lo que NO debe pasar.
 */
import {
  clasificaRetencion, claseRegimen, conceptoNomina, esComplementoPago10,
  regimenEmisorDeXml, retencionDeNomina, retencionesDeCfdi, retencionesDeComplementoPago,
} from './retenciones-xml';

/** Honorarios de una PF 612 a una PM: 10 % de ISR y 2/3 del IVA. */
const HONORARIOS = `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante Version="4.0" SubTotal="10000.00" Total="9533.33" MetodoPago="PUE">
  <cfdi:Emisor Rfc="XAXX010101000" Nombre="PROVEEDOR" RegimenFiscal="612"/>
  <cfdi:Receptor Rfc="AAA010101AAA" UsoCFDI="G03"/>
  <cfdi:Conceptos>
    <cfdi:Concepto ClaveProdServ="84111506" Importe="10000.00" ObjetoImp="02">
      <cfdi:Impuestos>
        <cfdi:Traslados>
          <cfdi:Traslado Base="10000.00" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="1600.00"/>
        </cfdi:Traslados>
        <cfdi:Retenciones>
          <cfdi:Retencion Base="10000.00" Impuesto="001" TipoFactor="Tasa" TasaOCuota="0.100000" Importe="1000.00"/>
          <cfdi:Retencion Base="10000.00" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.106667" Importe="1066.67"/>
        </cfdi:Retenciones>
      </cfdi:Impuestos>
    </cfdi:Concepto>
  </cfdi:Conceptos>
  <cfdi:Impuestos TotalImpuestosRetenidos="2066.67" TotalImpuestosTrasladados="1600.00">
    <cfdi:Retenciones>
      <cfdi:Retencion Impuesto="001" Importe="1000.00"/>
      <cfdi:Retencion Impuesto="002" Importe="1066.67"/>
    </cfdi:Retenciones>
    <cfdi:Traslados>
      <cfdi:Traslado Base="10000.00" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="1600.00"/>
    </cfdi:Traslados>
  </cfdi:Impuestos>
</cfdi:Comprobante>`;

/** El mismo XML con otro régimen y otras tasas. */
const conRegimen = (xml: string, reg: string) => xml.replace('RegimenFiscal="612"', `RegimenFiscal="${reg}"`);

describe('Retenciones de un CFDI recibido', () => {
  it('lee las dos retenciones y NO cuenta los traslados', () => {
    const r = retencionesDeCfdi(HONORARIOS);
    expect(r.retenciones).toHaveLength(2);
    expect(r.retenciones.map((x) => x.importe).sort()).toEqual([1000, 1066.67]);
  });

  it('NO cuenta dos veces el desglose y el resumen', () => {
    // El nodo del concepto y el del resumen traen el MISMO peso. Sumarlos sería
    // declarar el doble de lo retenido.
    const total = retencionesDeCfdi(HONORARIOS).retenciones.reduce((a, x) => a + x.importe, 0);
    expect(Math.round(total * 100) / 100).toBe(2066.67);
  });

  it('saca el régimen fiscal del emisor', () => {
    expect(regimenEmisorDeXml(HONORARIOS)).toBe('612');
    expect(regimenEmisorDeXml('<cfdi:Emisor Rfc="X"/>')).toBe('');
  });

  it('conserva base y tasa del desglose', () => {
    const isr = retencionesDeCfdi(HONORARIOS).retenciones.find((x) => x.impuesto === '001')!;
    expect(isr.base).toBe(10000);
    expect(isr.tasa).toBeCloseTo(0.10, 6);
  });

  it('si el desglose NO cuadra con el resumen, manda el resumen y lo marca', () => {
    // El desglose dice 900 y el resumen 1000: no se reparte a ojo, se usa el
    // resumen (que es lo que se enteró) y se avisa.
    const roto = HONORARIOS
      .replace('TasaOCuota="0.100000" Importe="1000.00"', 'TasaOCuota="0.100000" Importe="900.00"');
    const r = retencionesDeCfdi(roto);
    expect(r.sinDesglose).toBe(true);
    const isr = r.retenciones.find((x) => x.impuesto === '001')!;
    expect(isr.importe).toBe(1000);
    expect(isr.tasa).toBeNull();      // sin tasa: irá a «otras» y alguien lo mira
  });

  it('tolera el centavo de redondeo entre desglose y resumen', () => {
    const casi = HONORARIOS.replace('Impuesto="002" Importe="1066.67"', 'Impuesto="002" Importe="1066.68"');
    expect(retencionesDeCfdi(casi).sinDesglose).toBe(false);
  });

  it('un CFDI sin retenciones no devuelve nada', () => {
    const limpio = HONORARIOS.replace(/<cfdi:Retenciones>[\s\S]*?<\/cfdi:Retenciones>/g, '');
    expect(retencionesDeCfdi(limpio).retenciones).toHaveLength(0);
  });
});

describe('A cada retención, su nombre', () => {
  const clasificaDe = (xml: string, impuesto: string) => {
    const r = retencionesDeCfdi(xml);
    const ret = r.retenciones.find((x) => x.impuesto === impuesto)!;
    return clasificaRetencion(ret, r.regimenEmisor);
  };

  it('PF 612 al 10 % = honorarios', () => {
    expect(clasificaDe(HONORARIOS, '001')).toBe('ISR_HONORARIOS');
  });

  it('PF 606 al 10 % = arrendamiento, NO honorarios', () => {
    expect(clasificaDe(conRegimen(HONORARIOS, '606'), '001')).toBe('ISR_ARRENDAMIENTO');
  });

  it('al 10 % sin un régimen que lo distinga, NO se elige por el emisor', () => {
    // 601 es persona moral: ni honorarios ni arrendamiento. No se adivina.
    expect(clasificaDe(conRegimen(HONORARIOS, '601'), '001')).toBe('ISR_DIEZ');
  });

  it('1.25 % = RESICO', () => {
    const resico = conRegimen(HONORARIOS, '626')
      .replace('TasaOCuota="0.100000" Importe="1000.00"', 'TasaOCuota="0.012500" Importe="125.00"')
      .replace('Impuesto="001" Importe="1000.00"', 'Impuesto="001" Importe="125.00"');
    expect(clasificaDe(resico, '001')).toBe('ISR_RESICO');
  });

  it('la TASA manda sobre el régimen declarado', () => {
    // Un emisor 626 que retuvo al 10 % no se clasifica como RESICO sólo porque
    // dijo 626: lo que se retuvo fue el 10 %.
    expect(clasificaDe(conRegimen(HONORARIOS, '626'), '001')).toBe('ISR_DIEZ');
  });

  it('el régimen SÓLO desempata cuando no hay tasa', () => {
    expect(clasificaRetencion({ impuesto: '001', tasa: null }, '626')).toBe('ISR_RESICO');
    expect(clasificaRetencion({ impuesto: '001', tasa: null }, '606')).toBe('ISR_ARRENDAMIENTO');
    expect(clasificaRetencion({ impuesto: '001', tasa: null }, '')).toBe('ISR_OTRAS');
  });

  it('10.6667 % de IVA = 2/3', () => {
    expect(clasificaDe(HONORARIOS, '002')).toBe('IVA_DOS_TERCIOS');
  });

  it('66.6667 % sobre el IVA también es 2/3 (la otra forma de declararlo)', () => {
    expect(clasificaRetencion({ impuesto: '002', tasa: 0.666667 })).toBe('IVA_DOS_TERCIOS');
  });

  it('4 % de IVA = autotransporte de carga', () => {
    expect(clasificaRetencion({ impuesto: '002', tasa: 0.04 })).toBe('IVA_FLETES');
  });

  it('6 % de IVA = servicios con personal', () => {
    expect(clasificaRetencion({ impuesto: '002', tasa: 0.06 })).toBe('IVA_SERVICIOS_PERSONAL');
  });

  it('16 % de IVA retenido = el 100 % del impuesto', () => {
    expect(clasificaRetencion({ impuesto: '002', tasa: 0.16 })).toBe('IVA_TOTAL');
    expect(clasificaRetencion({ impuesto: '002', tasa: 0.08 })).toBe('IVA_TOTAL');
  });

  it('una tasa desconocida va a «otras», NO al cajón más parecido', () => {
    expect(clasificaRetencion({ impuesto: '002', tasa: 0.0275 })).toBe('IVA_OTRAS');
    expect(clasificaRetencion({ impuesto: '001', tasa: 0.20 })).toBe('ISR_OTRAS');
  });

  it('IEPS retenido se reconoce aunque sea por cuota (sin tasa)', () => {
    expect(clasificaRetencion({ impuesto: '003', tasa: null })).toBe('IEPS_RET');
  });
});

describe('Complemento de pago', () => {
  const REP = `<cfdi:Comprobante Version="4.0" TipoDeComprobante="P">
    <cfdi:Emisor Rfc="XAXX010101000" RegimenFiscal="612"/>
    <cfdi:Conceptos><cfdi:Concepto ClaveProdServ="84111506" Importe="0"/></cfdi:Conceptos>
    <pago20:Pagos Version="2.0">
      <pago20:Pago FechaPago="2026-03-15T12:00:00" Monto="9533.33">
        <pago20:DoctoRelacionado IdDocumento="AAA" ImpPagado="11600.00">
          <pago20:ImpuestosDR>
            <pago20:RetencionesDR>
              <pago20:RetencionDR BaseDR="10000.00" ImpuestoDR="001" TipoFactorDR="Tasa" TasaOCuotaDR="0.100000" ImporteDR="1000.00"/>
              <pago20:RetencionDR BaseDR="10000.00" ImpuestoDR="002" TipoFactorDR="Tasa" TasaOCuotaDR="0.106667" ImporteDR="1066.67"/>
            </pago20:RetencionesDR>
            <pago20:TrasladosDR>
              <pago20:TrasladoDR BaseDR="10000.00" ImpuestoDR="002" TipoFactorDR="Tasa" TasaOCuotaDR="0.160000" ImporteDR="1600.00"/>
            </pago20:TrasladosDR>
          </pago20:ImpuestosDR>
        </pago20:DoctoRelacionado>
      </pago20:Pago>
    </pago20:Pagos>
  </cfdi:Comprobante>`;

  it('lee las retenciones del documento relacionado', () => {
    const r = retencionesDeComplementoPago(REP);
    expect(r).toHaveLength(2);
    expect(r.find((x) => x.impuesto === '001')!.importe).toBe(1000);
  });

  it('NO confunde TrasladoDR con RetencionDR (los dos usan ImporteDR)', () => {
    const total = retencionesDeComplementoPago(REP).reduce((a, x) => a + x.importe, 0);
    expect(Math.round(total * 100) / 100).toBe(2066.67);   // sin los 1,600 del traslado
  });

  it('si sólo hay el resumen del pago, lo usa', () => {
    const soloP = `<pago20:Pagos Version="2.0"><pago20:Pago Monto="100">
      <pago20:ImpuestosP><pago20:RetencionesP>
        <pago20:RetencionP ImpuestoP="001" ImporteP="125.00"/>
      </pago20:RetencionesP></pago20:ImpuestosP></pago20:Pago></pago20:Pagos>`;
    const r = retencionesDeComplementoPago(soloP);
    expect(r).toEqual([{ impuesto: '001', importe: 125, base: 0, tasa: null }]);
  });

  it('reconoce el complemento 1.0, que no traía impuestos', () => {
    expect(esComplementoPago10('<pago10:Pagos Version="1.0"><pago10:Pago/></pago10:Pagos>')).toBe(true);
    expect(esComplementoPago10(REP)).toBe(false);
  });
});

describe('Nómina — ISR retenido y subsidio', () => {
  const NOMINA = `<cfdi:Comprobante Version="4.0" TipoDeComprobante="N">
    <cfdi:Emisor Rfc="AAA010101AAA" RegimenFiscal="601"/>
    <cfdi:Receptor Rfc="XOJI740919XXX"/>
    <nomina12:Nomina Version="1.2" TipoNomina="O" FechaPago="2026-01-15"
      FechaInicialPago="2026-01-01" FechaFinalPago="2026-01-15"
      TotalPercepciones="8000.00" TotalDeducciones="900.00" TotalOtrosPagos="500.00">
      <nomina12:Receptor Curp="XOJI740919MJCDMN08" TipoContrato="01" TipoRegimen="02"/>
      <nomina12:Deducciones TotalImpuestosRetenidos="700.00" TotalOtrasDeducciones="200.00">
        <nomina12:Deduccion TipoDeduccion="002" Clave="D002" Concepto="ISR" Importe="700.00"/>
        <nomina12:Deduccion TipoDeduccion="001" Clave="D001" Concepto="IMSS" Importe="200.00"/>
      </nomina12:Deducciones>
      <nomina12:OtrosPagos>
        <nomina12:OtroPago TipoOtroPago="002" Clave="OP002" Concepto="Subsidio" Importe="500.00">
          <nomina12:SubsidioAlEmpleo SubsidioCausado="535.65"/>
        </nomina12:OtroPago>
      </nomina12:OtrosPagos>
    </nomina12:Nomina>
  </cfdi:Comprobante>`;

  it('toma el ISR (deducción 002) y NO el IMSS', () => {
    expect(retencionDeNomina(NOMINA)!.isr).toBe(700);
  });

  it('el subsidio es el ENTREGADO, no el causado', () => {
    // 500 entregado contra 535.65 causado: acreditar el causado sería cobrarse
    // dos veces el mismo peso, porque la parte aplicada ya bajó el ISR.
    expect(retencionDeNomina(NOMINA)!.subsidio).toBe(500);
  });

  it('el mes lo manda la FechaPago, no la emisión', () => {
    expect(retencionDeNomina(NOMINA)!.fechaPago).toBe('2026-01-15');
  });

  it('distingue sueldos de asimilados por el TipoRegimen', () => {
    expect(retencionDeNomina(NOMINA)!.clase).toBe('sueldos');
    const asim = NOMINA.replace('TipoRegimen="02"', 'TipoRegimen="09"');
    expect(retencionDeNomina(asim)!.clase).toBe('asimilados');
    expect(conceptoNomina('asimilados')).toBe('NOM_ASIMILADOS');
  });

  it('jubilación y pensión no se cuelan en sueldos', () => {
    expect(claseRegimen('03')).toBe('jubilacion');
    expect(claseRegimen('04')).toBe('jubilacion');
    expect(conceptoNomina('jubilacion')).toBe('NOM_JUBILACION');
    expect(claseRegimen('99')).toBe('otro');
  });

  it('un CFDI que no es de nómina devuelve null', () => {
    expect(retencionDeNomina(HONORARIOS)).toBeNull();
  });
});
