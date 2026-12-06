/**
 * La cotización en EXCEL — la misma hoja que el PDF, pero que se puede tocar.
 *
 * POR QUÉ LAS DOS COSAS Y NO UNA
 * El PDF es lo que se le manda al cliente: cerrado, con el pie y la firma. El
 * Excel es para la casa — el vendedor que quiere mover un precio antes de
 * mandarla, el que la pega en su concentrado del mes, el que le saca un
 * subtotal por su cuenta. Son dos usos distintos del mismo documento, y por eso
 * el Excel lleva las cifras como NÚMEROS, no como texto formateado: una hoja
 * donde no se puede sumar una columna no sirve para lo que se pide.
 *
 * MISMO ORIGEN QUE EL PAPEL
 * Lee la cotización ya armada (`svc.obtener`) y los mismos datos de empresa y
 * pie (`cotizacion_config`) que el PDF. Si mañana cambia el formato, cambia en
 * los dos; lo que no puede pasar es que el papel y la hoja digan cifras
 * distintas.
 */

import ExcelJS from 'exceljs';
import { query } from '../../config/database';
import { sellarNexo } from '../../utils/excel-nexo';
import { fechaMx } from '../../utils/fecha-mx';

const MARINO = 'FF1E3D6E';
const GRIS = 'FFF1F5F9';
const DINERO = '#,##0.00';

const n = (v: any) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export async function excelDeCotizacion(companyId: string, cot: any): Promise<Buffer> {
  const emp = (await query<any>(
    `SELECT business_name, rfc, street, ext_number, neighborhood, postal_code,
            city, municipality, state
       FROM companies WHERE id = $1`, [companyId])).rows[0] || {};
  const cfg = (await query<any>(
    `SELECT condiciones, firma_nombre, firma_puesto, banco_texto
       FROM cotizacion_config WHERE company_id = $1`, [companyId])).rows[0] || {};

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(`COT-${cot.folio}`);

  ws.columns = [
    { key: 'clave', width: 13 },
    { key: 'umed', width: 11 },
    { key: 'desc', width: 46 },
    { key: 'cantidad', width: 10 },
    { key: 'precio', width: 14 },
    { key: 'descuento', width: 12 },
    { key: 'importe', width: 15 },
  ];

  const titulo = (txt: string, negrita = true, tam = 11) => {
    const f = ws.addRow([txt]);
    f.getCell(1).font = { bold: negrita, size: tam, color: { argb: MARINO } };
    return f;
  };

  /* ── Emisor ── */
  titulo(emp.business_name || '', true, 13);
  const domicilio = [
    emp.rfc,
    [emp.street, emp.ext_number ? '#' + emp.ext_number : ''].filter(Boolean).join(' '),
    [emp.neighborhood ? 'Col. ' + emp.neighborhood : '',
     emp.postal_code ? 'CP ' + emp.postal_code : ''].filter(Boolean).join(', '),
    [emp.city || emp.municipality, emp.state].filter(Boolean).join(', '),
  ].filter(Boolean);
  for (const l of domicilio) ws.addRow([String(l)]);
  ws.addRow([]);

  /* ── Folio, fecha y cliente ── */
  const enc = ws.addRow(['COTIZACIÓN', '', '', '', 'Folio', `${cot.serie}-${cot.folio}`]);
  enc.getCell(1).font = { bold: true, size: 14, color: { argb: MARINO } };
  enc.getCell(5).font = { bold: true };
  ws.addRow(['', '', '', '', 'Fecha', fechaMx(cot.fecha)]).getCell(5).font = { bold: true };

  const cli = ws.addRow(['Cliente', cot.cliente_nombre || '']);
  cli.getCell(1).font = { bold: true };
  const dirCliente = [
    cot.cliente_rfc,
    [cot.cliente_calle, cot.cliente_colonia ? 'Col. ' + cot.cliente_colonia : ''].filter(Boolean).join(', '),
    [cot.cliente_cp ? 'CP ' + cot.cliente_cp : '', cot.cliente_ciudad].filter(Boolean).join(', '),
    [cot.cliente_email, cot.cliente_tel].filter(Boolean).join(' · '),
  ].filter((x) => x && String(x).trim());
  for (const l of dirCliente) ws.addRow(['', String(l)]);

  /* La terna del formato de la casa. */
  const terna = ws.addRow(['Vigencia', cot.vigencia || '', 'Condiciones', cot.condiciones || '',
                           'Vendedor', cot.vendedor || '']);
  for (const c of [1, 3, 5]) terna.getCell(c).font = { bold: true };
  ws.addRow([]);

  /* ── Los renglones ── */
  const cab = ws.addRow(['CLAVE', 'U. MEDIDA', 'DESCRIPCIÓN', 'CANTIDAD',
                         'PRECIO UNIT.', 'DESCUENTO', 'IMPORTE']);
  cab.font = { bold: true, color: { argb: MARINO } };
  cab.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: GRIS } };
    c.border = { bottom: { style: 'thin', color: { argb: MARINO } } };
  });

  /* Sólo los renglones con descripción: los treinta vacíos de la captura son
   * de la pantalla, no del documento. */
  const lineas = (cot.lineas || []).filter((l: any) => String(l.descripcion || '').trim());
  for (const l of lineas) {
    const f = ws.addRow([
      l.clave || '', l.unidad_sat || '', l.descripcion || '',
      n(l.cantidad), n(l.precio), n(l.descuento) || null, n(l.importe),
    ]);
    for (const c of [4, 5, 6, 7]) f.getCell(c).numFmt = DINERO;
  }

  /* ── Totales: fórmulas, no cifras. Si alguien mueve un precio, la hoja se
   *    recalcula sola; una cifra pegada se quedaría mintiendo. ── */
  const primera = ws.rowCount - lineas.length + 1;
  const ultima = ws.rowCount;
  const sumaImportes = lineas.length ? `SUM(G${primera}:G${ultima})` : '0';

  const fSub = ws.addRow(['', '', '', '', '', 'SUB-TOTAL', { formula: sumaImportes } as any]);
  const tasa = n(cot.iva_tasa) || 0.16;
  const fIva = ws.addRow(['', '', '', '', '',
    `IVA ${(tasa * 100).toFixed(tasa * 100 % 1 ? 2 : 0)} %`,
    { formula: `ROUND(G${fSub.number}*${tasa},2)` } as any]);
  const fTot = ws.addRow(['', '', '', '', '', 'TOTAL',
    { formula: `G${fSub.number}+G${fIva.number}` } as any]);
  for (const f of [fSub, fIva, fTot]) {
    f.getCell(6).font = { bold: true };
    f.getCell(7).font = { bold: true };
    f.getCell(7).numFmt = DINERO;
  }
  fTot.getCell(7).font = { bold: true, size: 12, color: { argb: MARINO } };

  /* ── El pie de la empresa, el mismo del papel ── */
  if (cfg.condiciones || cfg.firma_nombre || cfg.banco_texto) {
    ws.addRow([]);
    if (cfg.condiciones) {
      titulo('CONDICIONES DE VENTA', true, 10);
      for (const l of String(cfg.condiciones).split('\n')) ws.addRow([l]);
    }
    if (cfg.banco_texto) {
      ws.addRow([]);
      titulo('DATOS PARA TRANSFERENCIA', true, 10);
      for (const l of String(cfg.banco_texto).split('\n')) ws.addRow([l]);
    }
    if (cfg.firma_nombre) {
      ws.addRow([]);
      ws.addRow([cfg.firma_nombre]).getCell(1).font = { bold: true };
      if (cfg.firma_puesto) ws.addRow([cfg.firma_puesto]);
    }
  }

  /* El encabezado se congela para que la tabla se recorra bajo sus títulos. */
  ws.views = [{ state: 'frozen', ySplit: cab.number }];

  sellarNexo(wb);
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}
