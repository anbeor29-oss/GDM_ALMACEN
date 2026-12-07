/**
 * El impuesto se redondea RENGLON POR RENGLON, y despues se suma.
 *
 * CASO REAL (07/12/2026, factura F-000012): subtotal 1,206.90 y total
 * 1,400.02 guardados, pero al timbrar saltaba
 *
 *   "El total de la factura (1400.02) no cuadra: subtotal 1206.90 +
 *    impuestos 193.10 - retenciones 0.00 da 1400.00"
 *
 * Dos centavos. El motivo: invoices.service guarda el IVA sumando el de cada
 * renglon YA REDONDEADO (4 x 48.28 = 193.12), mientras que el armador del XML
 * sumaba los impuestos SIN redondear y redondeaba al final
 * (1,206.90 x 16% = 193.104 -> 193.10). Dos centavos de diferencia, y la
 * guardia de totales —que tolera uno— frenaba el timbrado.
 *
 * Y habia un segundo daño, mas callado: el Importe de cada concepto SI se
 * escribia redondeado en el XML, asi que el total de impuestos del comprobante
 * no era la suma de los impuestos de sus propios conceptos. Eso es justo lo que
 * revisa el SAT.
 *
 * La regla que cierra las dos: redondear donde se declara —en el renglon— y
 * acumular lo redondeado. Es la que ya usaba autofactura.service.ts.
 *
 * No necesita base: se le ponen a `query` las filas que devolveria.
 */
jest.mock('../../config/database', () => ({ query: jest.fn() }));

import { query } from '../../config/database';
import { buildCFDIJson } from './build-cfdi-json.service';

const consulta = query as unknown as jest.Mock;

const EMPRESA = {
  rfc: 'GHC1707275Y0',
  business_name: 'Grupo HCGM',
  fiscal_regime: '601',
  postal_code: '64000',
};

const FACTURA = {
  id: 'f-12',
  serie: 'F',
  folio: 12,
  payment_form: '99',
  payment_method: 'PPD',
  currency: 'MXN',
  cfdi_type: 'I',
  cfdi_use: 'G03',
  tax_retained: '0',
  discount: '0',
  date_issued: '2026-12-07',
  cust_rfc: 'REVJ800101AA1',
  cust_name: 'Jose Antonio Reyes Valtierra',
  cust_cp: '64000',
  cust_regime: '612',
};

/** Un renglon de 16% sin retenciones. */
function linea(n: number, importe: string, extra: any = {}) {
  return {
    line_number: n,
    quantity: '1.0000',
    unit_price: importe,
    subtotal: importe,
    description: `Concepto ${n}`,
    clave_sat: '01010101',
    unit_code: 'H87',
    tax_rate: '0.160000',
    ret_iva_rate: '0',
    ret_isr_rate: '0',
    ieps_rate: '0',
    ...extra,
  };
}

function montaConsultas(items: any[], factura: any) {
  consulta.mockReset();
  consulta
    .mockResolvedValueOnce({ rows: [factura] })   // factura + receptor
    .mockResolvedValueOnce({ rows: items })       // conceptos
    .mockResolvedValueOnce({ rows: [EMPRESA] });  // emisor
}

/** Suma los impuestos declarados renglon por renglon en el XML. */
function sumaTrasladosDeConceptos(doc: any, impuesto: string): number {
  let s = 0;
  for (const c of doc.Conceptos) {
    for (const t of c.Impuestos?.Traslados || []) {
      if (t.Impuesto === impuesto && t.Importe !== undefined) s += Number(t.Importe);
    }
  }
  return Math.round(s * 100) / 100;
}

function sumaRetencionesDeConceptos(doc: any, impuesto: string): number {
  let s = 0;
  for (const c of doc.Conceptos) {
    for (const r of c.Impuestos?.Retenciones || []) {
      if (r.Impuesto === impuesto) s += Number(r.Importe);
    }
  }
  return Math.round(s * 100) / 100;
}

/* Los cuatro renglones de la factura que no timbraba. Cada uno al 16%:
 *   301.72 x 0.16 = 48.2752 -> 48.28   (tres veces)
 *   301.74 x 0.16 = 48.2784 -> 48.28
 * Suman 1,206.90 de subtotal y 193.12 de IVA. La cuenta global da otra cosa:
 * 1,206.90 x 0.16 = 193.104 -> 193.10. Esos son los dos centavos. */
const CUATRO_RENGLONES = [
  linea(1, '301.72'),
  linea(2, '301.72'),
  linea(3, '301.72'),
  linea(4, '301.74'),
];

const FACTURA_1400 = { ...FACTURA, subtotal: '1206.90', tax_transferred: '193.12', total: '1400.02' };

/* El MISMO error visto por el otro lado, el que se vio al corregir la captura
 * para que el total saliera redondo: cuatro renglones iguales de 301.72.
 *
 *   subtotal  4 x 301.72          = 1,206.88
 *   IVA       4 x 48.28           =   193.12   (301.72 x 0.16 = 48.2752)
 *   total                           1,400.00   <- redondo, y asi se guardo
 *
 * La factura esta BIEN: renglon por renglon cierra en 1,400.00 exactos. Era el
 * XML el que hacia la cuenta al reves —1,206.88 x 0.16 = 193.1008 -> 193.10— y
 * declaraba 1,399.98. Dos centavos otra vez, y el mismo freno. */
const CUATRO_IGUALES = [1, 2, 3, 4].map((n) => linea(n, '301.72'));

const FACTURA_REDONDA = { ...FACTURA, subtotal: '1206.88', tax_transferred: '193.12', total: '1400.00' };

describe('redondeo del CFDI — la factura F-000012 que no timbraba', () => {
  it('ya no se frena: el total declarado es el total guardado', async () => {
    montaConsultas(CUATRO_RENGLONES, FACTURA_1400);
    const doc = await buildCFDIJson('emp-1', 'f-12');

    expect(doc.SubTotal).toBe('1206.90');
    expect(doc.Total).toBe('1400.02');
  });

  it('el impuesto del comprobante es 193.12 —la suma de los renglones—, no 193.10', async () => {
    montaConsultas(CUATRO_RENGLONES, FACTURA_1400);
    const doc = await buildCFDIJson('emp-1', 'f-12');

    expect(doc.Impuestos?.TotalImpuestosTrasladados).toBe('193.12');
    expect(doc.Impuestos?.Traslados?.[0].Importe).toBe('193.12');
  });

  it('cada renglon declara su propio IVA redondeado', async () => {
    montaConsultas(CUATRO_RENGLONES, FACTURA_1400);
    const doc = await buildCFDIJson('emp-1', 'f-12');

    const importes = doc.Conceptos.map((c: any) => c.Impuestos?.Traslados?.[0].Importe);
    expect(importes).toEqual(['48.28', '48.28', '48.28', '48.28']);
  });

  it('el XML cuadra CONTRA SI MISMO: el traslado del comprobante es la suma de los conceptos', async () => {
    montaConsultas(CUATRO_RENGLONES, FACTURA_1400);
    const doc = await buildCFDIJson('emp-1', 'f-12');

    expect(sumaTrasladosDeConceptos(doc, '002')).toBe(Number(doc.Impuestos?.Traslados?.[0].Importe));
    expect(sumaTrasladosDeConceptos(doc, '002')).toBe(Number(doc.Impuestos?.TotalImpuestosTrasladados));
  });

  it('y la base del traslado es la suma de los importes de los conceptos', async () => {
    montaConsultas(CUATRO_RENGLONES, FACTURA_1400);
    const doc = await buildCFDIJson('emp-1', 'f-12');

    const suma = doc.Conceptos.reduce((a: number, c: any) => a + Number(c.Importe), 0);
    expect(Number(doc.Impuestos?.Traslados?.[0].Base)).toBeCloseTo(suma, 2);
    expect(doc.Impuestos?.Traslados?.[0].Base).toBe('1206.90');
  });

  it('y con los renglones corregidos, el total redondo de 1,400.00 tambien sale', async () => {
    montaConsultas(CUATRO_IGUALES, FACTURA_REDONDA);
    const doc = await buildCFDIJson('emp-1', 'f-12');

    expect(doc.SubTotal).toBe('1206.88');
    expect(doc.Impuestos?.TotalImpuestosTrasladados).toBe('193.12');
    expect(doc.Total).toBe('1400.00');
  });

  it('el total redondo lo arma el renglon, no el global: 4 x 48.28, no 193.10', async () => {
    montaConsultas(CUATRO_IGUALES, FACTURA_REDONDA);
    const doc = await buildCFDIJson('emp-1', 'f-12');

    const importes = doc.Conceptos.map((c: any) => c.Impuestos?.Traslados?.[0].Importe);
    expect(importes).toEqual(['48.28', '48.28', '48.28', '48.28']);
    expect(sumaTrasladosDeConceptos(doc, '002')).toBe(193.12);

    // La cuenta global —la que hacia el armador viejo— habria dado 193.10.
    expect(Math.round(Number(doc.SubTotal) * 0.16 * 100) / 100).toBe(193.1);
  });

  it('la guardia sigue viva: un total que de verdad no cuadra se detiene', async () => {
    // El reverso del mismo caso. Si la factura trae guardado 1,400.00 pero sus
    // renglones declaran 193.12 de IVA, son dos centavos: fuera de la
    // tolerancia de uno que da el SAT. Se frena aqui, no en el PAC.
    montaConsultas(CUATRO_RENGLONES, { ...FACTURA_1400, total: '1400.00' });
    await expect(buildCFDIJson('emp-1', 'f-12')).rejects.toThrow(/no cuadra/i);
  });
});

/* Honorarios PF -> PM: IVA 16% + Ret. IVA 10.6667% + Ret. ISR 10%.
 *   333.33 x 0.160000 = 53.3328   -> 53.33
 *   333.33 x 0.106667 = 35.555311 -> 35.56
 *   333.33 x 0.100000 = 33.333    -> 33.33
 * Tres renglones: subtotal 999.99, IVA 159.99, ret IVA 106.68, ret ISR 99.99.
 * Total = 999.99 + 159.99 - 106.68 - 99.99 = 953.31.
 *
 * Con la cuenta vieja el XML declaraba IVA 160.00 y retenido 206.66 (suma sin
 * redondear, redondeada al final) y daba un total de 953.33: dos centavos
 * arriba de lo guardado, y ademas en desacuerdo con sus propios renglones. */
const HONORARIOS = [1, 2, 3].map((n) =>
  linea(n, '333.33', { ret_iva_rate: '0.106667', ret_isr_rate: '0.100000' })
);

const FACTURA_HON = {
  ...FACTURA,
  subtotal: '999.99',
  tax_transferred: '159.99',
  tax_retained: '206.67',
  total: '953.31',
};

describe('redondeo del CFDI — tambien en las retenciones', () => {
  it('el total con retenciones cuadra contra el guardado', async () => {
    montaConsultas(HONORARIOS, FACTURA_HON);
    const doc = await buildCFDIJson('emp-1', 'f-12');

    expect(doc.SubTotal).toBe('999.99');
    expect(doc.Total).toBe('953.31');
  });

  it('los totales de impuestos son la suma de los renglones', async () => {
    montaConsultas(HONORARIOS, FACTURA_HON);
    const doc = await buildCFDIJson('emp-1', 'f-12');

    expect(doc.Impuestos?.TotalImpuestosTrasladados).toBe('159.99');
    expect(doc.Impuestos?.TotalImpuestosRetenidos).toBe('206.67');

    expect(sumaTrasladosDeConceptos(doc, '002')).toBe(159.99);
    expect(sumaRetencionesDeConceptos(doc, '002')).toBe(106.68);
    expect(sumaRetencionesDeConceptos(doc, '001')).toBe(99.99);
  });

  it('cada retencion del comprobante es la suma de las de sus conceptos', async () => {
    montaConsultas(HONORARIOS, FACTURA_HON);
    const doc = await buildCFDIJson('emp-1', 'f-12');

    const porImpuesto = new Map<string, number>();
    for (const r of doc.Impuestos?.Retenciones || []) porImpuesto.set(r.Impuesto, Number(r.Importe));

    expect(porImpuesto.get('002')).toBe(sumaRetencionesDeConceptos(doc, '002'));
    expect(porImpuesto.get('001')).toBe(sumaRetencionesDeConceptos(doc, '001'));

    const suma = [...porImpuesto.values()].reduce((a, b) => a + b, 0);
    expect(Math.round(suma * 100) / 100).toBe(Number(doc.Impuestos?.TotalImpuestosRetenidos));
  });

  it('la cuenta del Anexo 20 cierra: SubTotal + trasladados - retenidos = Total', async () => {
    montaConsultas(HONORARIOS, FACTURA_HON);
    const doc = await buildCFDIJson('emp-1', 'f-12');

    const cuenta =
      Number(doc.SubTotal) +
      Number(doc.Impuestos?.TotalImpuestosTrasladados || 0) -
      Number(doc.Impuestos?.TotalImpuestosRetenidos || 0);
    expect(Math.round(cuenta * 100) / 100).toBe(Number(doc.Total));
  });
});

describe('redondeo del CFDI — lo que ya funcionaba sigue igual', () => {
  it('un solo renglon al 16% no cambia', async () => {
    montaConsultas(
      [linea(1, '500.00')],
      { ...FACTURA, subtotal: '500.00', tax_transferred: '80.00', total: '580.00' },
    );
    const doc = await buildCFDIJson('emp-1', 'f-12');

    expect(doc.SubTotal).toBe('500.00');
    expect(doc.Impuestos?.TotalImpuestosTrasladados).toBe('80.00');
    expect(doc.Total).toBe('580.00');
  });

  it('dos tasas distintas se agrupan cada una por su lado', async () => {
    // 16% sobre 100.00 = 16.00 ; 8% sobre 200.00 = 16.00
    montaConsultas(
      [linea(1, '100.00'), linea(2, '200.00', { tax_rate: '0.080000' })],
      { ...FACTURA, subtotal: '300.00', tax_transferred: '32.00', total: '332.00' },
    );
    const doc = await buildCFDIJson('emp-1', 'f-12');

    const tasas = (doc.Impuestos?.Traslados || []).map((t: any) => t.TasaOCuota).sort();
    expect(tasas).toEqual(['0.080000', '0.160000']);
    expect(doc.Impuestos?.TotalImpuestosTrasladados).toBe('32.00');
    expect(doc.Total).toBe('332.00');
  });
});
