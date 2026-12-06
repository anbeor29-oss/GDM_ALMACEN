/**
 * El PAPEL de la cotización — el formato tal como se le manda al cliente.
 *
 * Reproduce el formato de la empresa (COTIZACIÓN 2688.xlsx): encabezado con los
 * datos del emisor y el logo, recuadro de cliente con folio y fecha, la terna
 * Vigencia · Condiciones · Vendedor, la tabla de renglones, los totales, y el
 * pie largo —condiciones de venta, firma y datos de transferencia—.
 *
 * EL PIE NO ESTÁ EN EL CÓDIGO. Es el nombre, el RFC, la cuenta y la CLABE de
 * UNA empresa, y NEXO es multiempresa: sale de `cotizacion_config`, una fila
 * por empresa, editable desde la pantalla. Una empresa que no lo haya capturado
 * imprime la cotización sin pie, no con el banco de otra.
 */

import PDFDocument from 'pdfkit';
import { query } from '../../config/database';
import { fechaMx } from '../../utils/fecha-mx';

const fmt = new Intl.NumberFormat('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (n: any) => '$' + fmt.format(Number(n) || 0);
const cant = (n: any) => new Intl.NumberFormat('es-MX', { maximumFractionDigits: 3 }).format(Number(n) || 0);
/** El descuento del renglón se captura en por ciento y se imprime `0.00%`. */
const pct = (n: any) => fmt.format(Number(n) || 0) + '%';

/* Anchos tomados del formato (columnas A..I del Excel), escalados al ancho útil
 * de la hoja. La columna de descripción es la fusión C:E. */
const PESOS = { clave: 10.6, umed: 7.9, desc: 38.5, cantidad: 8.1, precio: 12.1, descuento: 10.9, importe: 13.4 };

export async function pdfDeCotizacion(companyId: string, cot: any): Promise<Buffer> {
  const emp = (await query<any>(
    `SELECT business_name, rfc, street, ext_number, neighborhood, postal_code,
            city, municipality, state, logo_data, logo_mimetype
       FROM companies WHERE id = $1`, [companyId])).rows[0] || {};
  const cfg = (await query<any>(
    `SELECT condiciones, firma_nombre, firma_puesto, banco_texto
       FROM cotizacion_config WHERE company_id = $1`, [companyId])).rows[0] || {};

  const doc = new PDFDocument({ size: 'LETTER', margin: 36 });
  const trozos: Buffer[] = [];
  doc.on('data', (c: Buffer) => trozos.push(c));
  const listo = new Promise<Buffer>((res) => doc.on('end', () => res(Buffer.concat(trozos))));

  const x0 = doc.page.margins.left;
  const ancho = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const sumaPesos = Object.values(PESOS).reduce((a, b) => a + b, 0);
  const W = Object.fromEntries(
    Object.entries(PESOS).map(([k, v]) => [k, (v / sumaPesos) * ancho])
  ) as Record<keyof typeof PESOS, number>;

  /* ── 1. Emisor (izquierda) y logo (derecha) ── */
  let y = doc.y;
  doc.fontSize(10).font('Helvetica-Bold').text(emp.business_name || '', x0, y, { width: ancho * 0.6 });
  doc.font('Helvetica').fontSize(9);
  const domicilio = [
    emp.rfc,
    [emp.street, emp.ext_number ? '#' + emp.ext_number : ''].filter(Boolean).join(' '),
    [emp.neighborhood ? 'Col. ' + emp.neighborhood : '', emp.postal_code ? 'CP ' + emp.postal_code : '']
      .filter(Boolean).join(', '),
    [emp.city || emp.municipality, emp.state].filter(Boolean).join(', '),
  ].filter(Boolean);
  for (const l of domicilio) doc.text(String(l), x0, doc.y, { width: ancho * 0.6 });

  if (emp.logo_data) {
    try { doc.image(emp.logo_data, x0 + ancho - 120, y - 4, { fit: [120, 55], align: 'right' }); }
    catch { /* un logo que no se puede dibujar no tumba la cotización */ }
  }

  /* ── 2. Título ── */
  y = Math.max(doc.y, y + 58) + 6;
  doc.font('Helvetica-Bold').fontSize(14).text('COTIZACIÓN', x0, y, { width: ancho });
  y = doc.y + 2;
  doc.moveTo(x0, y).lineTo(x0 + ancho, y).lineWidth(1).stroke();
  y += 8;

  /* ── 3. Recuadro: cliente a la izquierda, folio y fecha a la derecha ── */
  const anchoDer = W.descuento + W.importe;
  const anchoIzq = ancho - anchoDer;
  const altoCaja = 78;
  doc.lineWidth(0.8).rect(x0, y, anchoIzq, altoCaja).stroke();
  doc.rect(x0 + anchoIzq, y, anchoDer, altoCaja).stroke();

  doc.font('Helvetica-Bold').fontSize(8).text('CLIENTE', x0 + 5, y + 5, { width: anchoIzq - 10 });
  doc.font('Helvetica').fontSize(9);
  let yc = y + 17;
  for (const l of [cot.cliente_nombre, cot.cliente_calle, cot.cliente_colonia,
                   cot.cliente_cp ? 'C.P. ' + cot.cliente_cp : '', cot.cliente_ciudad]) {
    if (!l) continue;
    doc.text(String(l), x0 + 5, yc, { width: anchoIzq - 10, lineBreak: false, ellipsis: true });
    yc += 11;
  }

  const xd = x0 + anchoIzq;
  doc.font('Helvetica-Bold').fontSize(8).text('FOLIO', xd + 5, y + 5, { width: anchoDer - 10, align: 'center' });
  doc.fontSize(15).text(`${cot.serie} ${cot.folio}`, xd + 5, y + 16,
    { width: anchoDer - 10, align: 'center' });
  doc.moveTo(xd, y + 38).lineTo(xd + anchoDer, y + 38).lineWidth(0.8).stroke();
  doc.fontSize(8).text('FECHA', xd + 5, y + 43, { width: anchoDer - 10, align: 'center' });
  doc.font('Helvetica').fontSize(12).text(fechaMx(cot.fecha), xd + 5, y + 55,
    { width: anchoDer - 10, align: 'center' });
  y += altoCaja;

  /* ── 4. Vigencia · Condiciones · Vendedor ── */
  const terna: Array<[string, string]> = [
    ['Vigencia', cot.vigencia || ''],
    ['Condiciones', cot.condiciones || ''],
    ['Vendedor', cot.vendedor || ''],
  ];
  const anchoT = ancho / 3;
  for (let i = 0; i < 3; i++) {
    const x = x0 + i * anchoT;
    doc.lineWidth(0.8).rect(x, y, anchoT, 15).stroke();
    doc.rect(x, y + 15, anchoT, 15).stroke();
    doc.font('Helvetica-Bold').fontSize(8).text(terna[i][0], x + 4, y + 4,
      { width: anchoT - 8, lineBreak: false, ellipsis: true });
    doc.font('Helvetica').fontSize(9).text(terna[i][1], x + 4, y + 19,
      { width: anchoT - 8, lineBreak: false, ellipsis: true });
  }
  y += 30 + 8;

  /* ── 5. Los renglones ── */
  const cols: Array<{ k: keyof typeof PESOS; t: string; al: 'left' | 'right' | 'center' }> = [
    { k: 'clave', t: 'Clave', al: 'left' },
    { k: 'umed', t: 'U. Med.', al: 'center' },
    { k: 'desc', t: 'Descripción', al: 'left' },
    { k: 'cantidad', t: 'Cantidad', al: 'center' },
    { k: 'precio', t: 'Precio', al: 'right' },
    { k: 'descuento', t: 'Descuento', al: 'right' },
    { k: 'importe', t: 'Importe', al: 'right' },
  ];
  const xDe = (i: number) => x0 + cols.slice(0, i).reduce((a, c) => a + W[c.k], 0);

  const encabezado = (yy: number) => {
    doc.lineWidth(0.8).rect(x0, yy, ancho, 16).stroke();
    cols.forEach((c, i) => {
      const x = xDe(i);
      if (i) doc.moveTo(x, yy).lineTo(x, yy + 16).stroke();
      doc.font('Helvetica-Bold').fontSize(8).text(c.t, x + 3, yy + 5,
        { width: W[c.k] - 6, align: c.al, lineBreak: false, ellipsis: true });
    });
    return yy + 16;
  };
  y = encabezado(y);

  const alto = 14;
  for (const l of cot.lineas || []) {
    if (y + alto > doc.page.height - doc.page.margins.bottom - 40) {
      doc.addPage(); y = doc.page.margins.top; y = encabezado(y);
    }
    const vals: Record<string, string> = {
      clave: l.clave || '',
      umed: l.unidad_sat || '',
      desc: l.descripcion || '',
      cantidad: cant(l.cantidad),
      precio: money(l.precio),
      /* El descuento se negocia y se captura en POR CIENTO, y el importe del
       * renglón ya viene descontado. Se imprime el por ciento —lo que el
       * cliente reconoce de la plática— y no los pesos, que ya están restados
       * en la columna de al lado. Una cotización vieja, capturada en pesos, se
       * sigue imprimiendo en pesos: decía eso cuando se mandó. */
      descuento: Number(l.descuento_pct)
        ? pct(l.descuento_pct)
        : (Number(l.descuento) ? money(l.descuento) : '0'),
      importe: money(l.importe),
    };
    doc.lineWidth(0.5).rect(x0, y, ancho, alto).stroke();
    cols.forEach((c, i) => {
      const x = xDe(i);
      if (i) doc.moveTo(x, y).lineTo(x, y + alto).stroke();
      doc.font('Helvetica').fontSize(8).text(vals[c.k], x + 3, y + 4,
        { width: W[c.k] - 6, align: c.al, lineBreak: false, ellipsis: true });
    });
    y += alto;
  }

  /* ── 6. Totales ── */
  const xTot = xDe(5);
  const anchoTot = W.descuento + W.importe;
  for (const [etiqueta, valor] of [['SUB-TOTAL', cot.subtotal], ['IVA', cot.iva], ['TOTAL', cot.total]] as const) {
    doc.lineWidth(0.8).rect(xTot, y, W.descuento, 15).stroke();
    doc.rect(xTot + W.descuento, y, W.importe, 15).stroke();
    doc.font('Helvetica-Bold').fontSize(8).text(etiqueta, xTot + 3, y + 4,
      { width: W.descuento - 6, align: 'left' });
    doc.font('Helvetica').fontSize(9).text(money(valor), xTot + W.descuento + 3, y + 4,
      { width: W.importe - 6, align: 'right' });
    y += 15;
  }
  y += 14;
  void anchoTot;

  /* ── 7. El pie de la empresa ── */
  const bloque = (titulo: string | null, texto: string | null, opciones: { centrado?: boolean } = {}) => {
    if (!texto) return;
    const lineas = String(texto).split(/\r?\n/).filter((s) => s.trim() !== '');
    const necesita = (titulo ? 14 : 0) + lineas.length * 10 + 10;
    if (y + necesita > doc.page.height - doc.page.margins.bottom) { doc.addPage(); y = doc.page.margins.top; }
    if (titulo) {
      doc.font('Helvetica-Bold').fontSize(9).text(titulo, x0, y, { width: ancho });
      y = doc.y + 2;
    }
    doc.font('Helvetica').fontSize(8);
    for (const l of lineas) {
      doc.text(l, x0, y, { width: ancho, align: opciones.centrado ? 'center' : 'left' });
      y = doc.y;
    }
    y += 10;
  };

  bloque('Condiciones de Venta', cfg.condiciones);

  if (cfg.firma_nombre || cfg.firma_puesto) {
    if (y + 60 > doc.page.height - doc.page.margins.bottom) { doc.addPage(); y = doc.page.margins.top; }
    y += 24;
    doc.moveTo(x0 + ancho / 3, y).lineTo(x0 + (ancho * 2) / 3, y).lineWidth(0.8).stroke();
    y += 4;
    doc.font('Helvetica-Bold').fontSize(9).text(cfg.firma_nombre || '', x0, y, { width: ancho, align: 'center' });
    y = doc.y;
    doc.font('Helvetica').fontSize(8).text(cfg.firma_puesto || '', x0, y, { width: ancho, align: 'center' });
    y = doc.y + 14;
  }

  bloque('Datos de transferencia electrónica:', cfg.banco_texto);

  doc.end();
  return listo;
}

export default { pdfDeCotizacion };
