/**
 * RENTA DE CASA O LOCAL: cuenta predial en el concepto y resumen del exento.
 *
 * Anexo 20 (cfdv40.xsd):
 *   · Concepto/CuentaPredial/@Numero — «el número de la cuenta predial del
 *     inmueble cubierto por el presente concepto». Sólo letras y números.
 *   · Comprobante/Impuestos/Traslados/Traslado — Base es requerida («la suma
 *     de los atributos Base de los conceptos»); TasaOCuota e Importe son
 *     condicionales: el exento va con Base y sin tasa ni importe.
 *
 * Casos de práctica (RFC y montos inventados):
 *   · casa habitación: IVA exento (LIVA 20-II) y, si la paga una persona
 *     moral a un RESICO persona física, retención de ISR 1.25 % (LISR 113-J).
 *   · local comercial: IVA 16 % y retenciones 2/3 de IVA + 10 % de ISR
 *     (persona física del Capítulo III, LISR 116).
 *
 * No necesita base: se le ponen a `query` las filas que devolvería.
 */
jest.mock('../../config/database', () => ({ query: jest.fn() }));

import { query } from '../../config/database';
import { buildCFDIJson } from './build-cfdi-json.service';

const consulta = query as unknown as jest.Mock;

const EMPRESA = { rfc: 'PAPJ700101AB1', business_name: 'Juan Pérez de Práctica', fiscal_regime: '626', postal_code: '64000' };
const FACTURA = {
  id: 'f-renta', serie: 'R', folio: 1, payment_form: '03', payment_method: 'PUE',
  currency: 'MXN', cfdi_type: 'I', cfdi_use: 'G03', discount: '0', date_issued: '2027-01-05',
  cust_rfc: 'EPR010101AB1', cust_name: 'Empresa de Práctica', cust_cp: '64000', cust_regime: '601',
};

function linea(extra: any) {
  return {
    line_number: 1, quantity: '1', unit_price: '10000.00', subtotal: '10000.00',
    description: 'RENTA', clave_sat: '80131500', unit_code: 'E48',
    tax_rate: '0', ret_iva_rate: '0', ret_isr_rate: '0', ieps_rate: '0', tax_type: 'IVA',
    ...extra,
  };
}

function monta(items: any[], total: string, subtotal = '10000.00') {
  consulta.mockReset();
  consulta
    .mockResolvedValueOnce({ rows: [{ ...FACTURA, subtotal, total }] })
    .mockResolvedValueOnce({ rows: items })
    .mockResolvedValueOnce({ rows: [EMPRESA] });
}

describe('cuenta predial en el concepto', () => {
  it('el renglón con predial lleva CuentaPredial.Numero; el que no, no lleva el nodo', async () => {
    monta([
      linea({ cuenta_predial: '010120345', is_exempt: true }),
      linea({ line_number: 2, cuenta_predial: null, is_exempt: true, description: 'MANTENIMIENTO' }),
    ], '20000.00', '20000.00');
    const doc: any = await buildCFDIJson('emp', 'f-renta');
    expect(doc.Conceptos[0].CuentaPredial).toEqual({ Numero: '010120345' });
    expect(doc.Conceptos[1]).not.toHaveProperty('CuentaPredial');
  });

  it('queda DESPUÉS de Impuestos dentro del concepto (orden del XSD)', async () => {
    monta([linea({ cuenta_predial: 'A1B2', tax_rate: '0.16' })], '11600.00');
    const doc: any = await buildCFDIJson('emp', 'f-renta');
    const llaves = Object.keys(doc.Conceptos[0]);
    expect(llaves.indexOf('CuentaPredial')).toBeGreaterThan(llaves.indexOf('Impuestos'));
    expect(llaves[llaves.length - 1]).toBe('CuentaPredial');
  });
});

describe('casa habitación: IVA exento + retención de ISR', () => {
  it('RESICO PF → PM: Traslado Exento resumido en el comprobante, ISR 1.25 % retenido', async () => {
    monta([linea({ is_exempt: true, ret_isr_rate: '0.0125', cuenta_predial: '010120345' })], '9875.00');
    const doc: any = await buildCFDIJson('emp', 'f-renta');

    const c = doc.Conceptos[0];
    expect(c.ObjetoImp).toBe('02');
    expect(c.Impuestos.Traslados).toEqual([{ Base: '10000.00', Impuesto: '002', TipoFactor: 'Exento' }]);
    expect(c.Impuestos.Retenciones).toEqual([
      { Base: '10000.00', Impuesto: '001', TipoFactor: 'Tasa', TasaOCuota: '0.012500', Importe: '125.00' },
    ]);

    // Comprobante: el exento con Base y sin tasa ni importe…
    expect(doc.Impuestos.Traslados).toEqual([{ Base: '10000.00', Impuesto: '002', TipoFactor: 'Exento' }]);
    // …y sin TotalImpuestosTrasladados, porque no se trasladó impuesto.
    expect(doc.Impuestos).not.toHaveProperty('TotalImpuestosTrasladados');
    expect(doc.Impuestos.TotalImpuestosRetenidos).toBe('125.00');
    expect(doc.Impuestos.Retenciones).toEqual([{ Impuesto: '001', Importe: '125.00' }]);
  });

  it('exento junto a un renglón al 16 %: cada uno en su grupo y el total sólo con lo trasladado', async () => {
    monta([
      linea({ is_exempt: true }),
      linea({ line_number: 2, tax_rate: '0.16', description: 'ESTACIONAMIENTO', unit_price: '1000.00', subtotal: '1000.00' }),
    ], '11160.00', '11000.00');
    const doc: any = await buildCFDIJson('emp', 'f-renta');
    expect(doc.Impuestos.Traslados).toEqual(expect.arrayContaining([
      { Base: '10000.00', Impuesto: '002', TipoFactor: 'Exento' },
      { Base: '1000.00', Impuesto: '002', TipoFactor: 'Tasa', TasaOCuota: '0.160000', Importe: '160.00' },
    ]));
    expect(doc.Impuestos.Traslados).toHaveLength(2);
    expect(doc.Impuestos.TotalImpuestosTrasladados).toBe('160.00');
  });
});

describe('local comercial: IVA 16 % con retenciones', () => {
  it('PF arrendamiento → PM: IVA 1,600, retiene 1,066.67 de IVA y 1,000 de ISR', async () => {
    monta([linea({ tax_rate: '0.16', ret_iva_rate: '0.106667', ret_isr_rate: '0.10', cuenta_predial: 'LOC77' })], '9533.33');
    const doc: any = await buildCFDIJson('emp', 'f-renta');
    expect(doc.Impuestos.TotalImpuestosTrasladados).toBe('1600.00');
    expect(doc.Impuestos.TotalImpuestosRetenidos).toBe('2066.67');
    expect(doc.Conceptos[0].CuentaPredial).toEqual({ Numero: 'LOC77' });
  });
});

describe('régimen del emisor de la factura', () => {
  it('con emisor_regimen (606) el CFDI lo usa; sin él, el de la empresa', async () => {
    monta([linea({ is_exempt: true })], '10000.00');
    consulta.mockReset();
    consulta
      .mockResolvedValueOnce({ rows: [{ ...FACTURA, subtotal: '10000.00', total: '10000.00', emisor_regimen: '606' }] })
      .mockResolvedValueOnce({ rows: [linea({ is_exempt: true })] })
      .mockResolvedValueOnce({ rows: [{ ...EMPRESA, fiscal_regime: '612' }] });
    const con: any = await buildCFDIJson('emp', 'f-renta');
    expect(con.Emisor.RegimenFiscal).toBe('606');

    consulta.mockReset();
    consulta
      .mockResolvedValueOnce({ rows: [{ ...FACTURA, subtotal: '10000.00', total: '10000.00', emisor_regimen: null }] })
      .mockResolvedValueOnce({ rows: [linea({ is_exempt: true })] })
      .mockResolvedValueOnce({ rows: [{ ...EMPRESA, fiscal_regime: '612' }] });
    const sin: any = await buildCFDIJson('emp', 'f-renta');
    expect(sin.Emisor.RegimenFiscal).toBe('612');
  });
});
