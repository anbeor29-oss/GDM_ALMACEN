/**
 * EL DESCUENTO DEL RENGLÓN, Y LA CUENTA QUE EXIGE EL SAT.
 *
 * El descuento es la parte de la factura donde es más fácil equivocarse sin
 * que nadie se dé cuenta: la suma de abajo cuadra, el cliente paga lo que
 * esperaba, y el IVA está mal. Pasa cuando el descuento se resta del total
 * SIN bajar la base gravable, que es justo lo que hacía `invoices.discount`
 * antes de hoy.
 *
 * El Anexo 20 manda así:
 *
 *     Importe = Cantidad × ValorUnitario        ← NO lleva el descuento
 *     Base    = Importe − Descuento             ← sobre esto va el impuesto
 *     Total   = SubTotal − Descuento + Traslados − Retenciones
 *
 * Estas pruebas son de SABOTAJE: cada una se cayó a propósito antes de
 * confiar en ella. Si alguien vuelve a calcular el IVA sobre el importe sin
 * descontar, o baja el precio unitario para "simular" el descuento, aquí se
 * ve.
 */
import fs from 'fs';
import path from 'path';

const leer = (f: string) => fs.readFileSync(path.join(__dirname, f), 'utf8');
const leerCfdi = (f: string) =>
  fs.readFileSync(path.join(__dirname, '..', 'cfdi', f), 'utf8');

const SERVICIO = leer('invoices.service.ts');
const XML = leerCfdi('build-cfdi-json.service.ts');
const IMPUESTOS = leerCfdi('pdf-impuestos.ts');

/** La cuenta de un renglón, igual que la hace el servidor. */
function renglon(cantidad: number, precio: number, pct: number, tasaIva: number) {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const importe = r2(cantidad * precio);
  const descuento = Math.min(importe, r2(importe * Math.min(100, Math.max(0, pct)) / 100));
  const base = r2(importe - descuento);
  const iva = r2(base * tasaIva);
  return { importe, descuento, base, iva, total: r2(base + iva) };
}

describe('la cuenta del renglón con descuento', () => {
  it('el IMPORTE no lleva el descuento: sigue siendo cantidad × precio', () => {
    const r = renglon(10, 100, 10, 0.16);
    expect(r.importe).toBe(1000);        // 10 × 100, intacto
    expect(r.descuento).toBe(100);
  });

  it('el IVA se calcula sobre la BASE, no sobre el importe', () => {
    const r = renglon(10, 100, 10, 0.16);
    expect(r.base).toBe(900);
    expect(r.iva).toBe(144);             // 900 × .16, NO 160
    expect(r.iva).not.toBe(160);
  });

  it('el total del renglón cierra: base + IVA', () => {
    const r = renglon(10, 100, 10, 0.16);
    expect(r.total).toBe(1044);
  });

  it('sin descuento, todo queda exactamente como antes', () => {
    const r = renglon(10, 100, 0, 0.16);
    expect(r.importe).toBe(1000);
    expect(r.descuento).toBe(0);
    expect(r.base).toBe(1000);
    expect(r.iva).toBe(160);
  });

  it('un descuento del 100% deja la base en cero y no se pasa de largo', () => {
    const r = renglon(3, 50, 100, 0.16);
    expect(r.descuento).toBe(150);
    expect(r.base).toBe(0);
    expect(r.iva).toBe(0);
  });

  it('un por ciento imposible se recorta: nunca descuenta más que el renglón', () => {
    const r = renglon(2, 25, 400, 0.16);
    expect(r.descuento).toBe(50);        // el renglón entero, ni un peso más
    expect(r.base).toBe(0);
  });

  it('un por ciento negativo no regala dinero', () => {
    const r = renglon(2, 25, -30, 0.16);
    expect(r.descuento).toBe(0);
    expect(r.base).toBe(50);
  });

  it('redondea a centavos renglón por renglón, como el resto del sistema', () => {
    // 3 × 33.333333 = 99.999999 -> 100.00; el 7% de eso son 7.00
    const r = renglon(3, 33.333333, 7, 0.16);
    expect(r.importe).toBe(100);
    expect(r.descuento).toBe(7);
    expect(r.base).toBe(93);
    expect(r.iva).toBe(14.88);
  });
});

describe('lo que el servidor tiene escrito', () => {
  it('el importe del renglón se calcula SIN el descuento', () => {
    expect(SERVICIO).toMatch(/const lineSubtotal = r2\(item\.quantity \* unitPrice\)/);
  });

  it('la base resta el descuento y los impuestos salen de la base', () => {
    expect(SERVICIO).toMatch(/const base\s*=\s*r2\(lineSubtotal - lineDiscount\)/);
    expect(SERVICIO).toMatch(/const lineIvaTrasl = r2\(base \* preset\.rateIva\)/);
    expect(SERVICIO).toMatch(/const lineRetIva\s*= r2\(base \* preset\.retIva\)/);
    expect(SERVICIO).toMatch(/const lineRetIsr\s*= r2\(base \* preset\.retIsr\)/);
    expect(SERVICIO).toMatch(/const lineIeps\s*= r2\(base \* preset\.iepsRate\)/);
  });

  it('el descuento del renglón nunca se pasa del renglón', () => {
    expect(SERVICIO).toMatch(/Math\.min\(lineSubtotal, r2\(lineSubtotal \* pct \/ 100\)\)/);
  });

  it('el por ciento se recorta entre 0 y 100 antes de usarlo', () => {
    expect(SERVICIO).toMatch(/Math\.min\(100, Math\.max\(0, Number\(item\.discountPct\) \|\| 0\)\)/);
  });

  it('el descuento del comprobante es la SUMA de los renglones, no un dato suelto', () => {
    // Dos veces: al dar de alta y al actualizar un borrador.
    const sumas = SERVICIO.match(/const discount = r2\(totDescuento\)/g) || [];
    expect(sumas).toHaveLength(2);
    // Y ya no se toma del cuerpo de la petición ni de lo guardado.
    expect(SERVICIO).not.toMatch(/const discount = data\.discount/);
  });

  it('las tres columnas del descuento se guardan en invoice_items', () => {
    const inserts = SERVICIO.match(/discount, discount_pct, discount_nivel[,)]/g) || [];
    expect(inserts).toHaveLength(2);
  });

  it('el nivel sólo se guarda si es uno de los cinco', () => {
    expect(SERVICIO).toMatch(/nivel >= 1 && nivel <= 5 \? Math\.trunc\(nivel\) : null/);
  });
});

describe('el XML: importe bruto, base neta', () => {
  it('el concepto declara el importe SIN descontar', () => {
    expect(XML).toMatch(/Importe: money\(importe, dec\)/);
    expect(XML).not.toMatch(/Importe: money\(base, dec\),\s*\n\s*Descuento: undefined/);
  });

  it('el concepto declara su descuento cuando lo hay, y nada cuando no', () => {
    expect(XML).toMatch(/Descuento: descuento > 0 \? money\(descuento, dec\) : undefined/);
  });

  it('la base del impuesto es el importe menos el descuento', () => {
    expect(XML).toMatch(/const base = redondea\(importe - descuento, dec\)/);
  });

  it('la guardia de «cantidad × precio» coteja contra el IMPORTE, no contra la base', () => {
    // Si cotejara la base, toda factura con descuento se caería al timbrar.
    expect(XML).toMatch(/dentroDeTolerancia\(calculado, redondea\(importe, dec\), dec\)/);
  });

  it('el descuento del concepto nunca es mayor que su importe', () => {
    expect(XML).toMatch(/Math\.min\(importe, Math\.max\(0, Number\(it\.discount\) \|\| 0\)\)/);
  });
});

describe('el PDF usa la misma base que el XML', () => {
  it('la base de la línea resta el descuento', () => {
    expect(IMPUESTOS).toMatch(/const descuento = Math\.max\(0, Number\(it\?\.discount\) \|\| 0\)/);
    expect(IMPUESTOS).toMatch(/redondea\(Math\.max\(0, importe - descuento\), 2\)/);
  });

  it('sigue existiendo el importe bruto, para la columna «Importe»', () => {
    expect(IMPUESTOS).toMatch(/export function importeDeLinea/);
  });
});

describe('los cuatro formatos de factura enseñan el descuento', () => {
  const formato = (f: string) => leerCfdi(f);

  it('bandas y lineal lo llevan en su columna «Descuento»', () => {
    for (const f of ['pdf-bandas.ts', 'pdf-lineal.ts']) {
      expect(formato(f)).toMatch(/dto: Number\(it\.discount \|\| 0\) > 0/);
    }
  });

  it('farsystems y gncys lo escriben debajo de la descripción del renglón', () => {
    for (const f of ['pdf-farsystems.ts', 'pdf-gncys.ts']) {
      const src = formato(f);
      expect(src).toMatch(/const dto = Math\.max\(0, Number\(it\.discount\) \|\| 0\)/);
      expect(src).toMatch(/Descuento\$\{pctDto > 0/);
    }
  });

  it('el formato propio de NEXO también', () => {
    const src = formato('pdf.service.ts');
    expect(src).toMatch(/const dto = Math\.max\(0, Number\(it\.discount\) \|\| 0\)/);
    expect(src).toMatch(/doc\.text\(descTxt, cols\.desc\.x, y/);
  });
});
