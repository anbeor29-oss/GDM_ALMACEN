/**
 * minmax-excel — plantilla y carga masiva de mínimos y máximos por Excel.
 *
 * La plantilla sale LLENA con lo que hay hoy (cada producto en cada almacén, con
 * su existencia y sus límites actuales): se corrige lo que haga falta y se sube.
 * Al subir, primero se ENSEÑA qué va a cambiar y qué renglones traen error; sólo
 * se aplica si no hay errores (todo o nada, en una transacción). Un renglón con
 * mínimo y máximo vacíos se deja como está.
 *
 * Las mismas reglas que la pantalla y que PUT /inventory/stock-limits: no
 * negativos, y el máximo (si no es 0) no menor que el mínimo. Nada se sugiere:
 * el mínimo lo sabe quien compra.
 */
import ExcelJS from 'exceljs';
import { query, transaction, transactionQuery } from '../../config/database';
import { ValidationError } from '../../middleware/errorHandler';

export const TOPE_RENGLONES = 20000;
const COLUMNAS = ['Almacén (código)', 'Almacén', 'SKU', 'Producto', 'Unidad', 'Existencia', 'Mínimo', 'Máximo'];

const norma = (t: any) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

export async function plantillaMinMax(companyId: string): Promise<{ buffer: Buffer; nombre: string; renglones: number; recortada: boolean }> {
  const r = await query<any>(
    `SELECT w.code AS almacen_codigo, w.name AS almacen, p.sku, p.name AS producto, COALESCE(p.unit_name, p.unit_code, '') AS unidad,
            COALESCE(ws.quantity, 0)::float AS existencia, COALESCE(ws.stock_minimum, 0)::float AS minimo,
            COALESCE(ws.stock_maximum, 0)::float AS maximo
       FROM warehouses w
       JOIN products p ON p.company_id = w.company_id AND p.deleted_at IS NULL AND COALESCE(p.is_active, true)
       LEFT JOIN warehouse_stock ws ON ws.warehouse_id = w.id AND ws.product_id = p.id
      WHERE w.company_id = $1 AND w.deleted_at IS NULL AND COALESCE(w.is_active, true)
      ORDER BY w.code, p.sku
      LIMIT $2`, [companyId, TOPE_RENGLONES + 1]);
  const recortada = r.rows.length > TOPE_RENGLONES;
  const filas = r.rows.slice(0, TOPE_RENGLONES);

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Minimos y maximos', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = [
    { header: COLUMNAS[0], key: 'almacen_codigo', width: 16 },
    { header: COLUMNAS[1], key: 'almacen', width: 24 },
    { header: COLUMNAS[2], key: 'sku', width: 18 },
    { header: COLUMNAS[3], key: 'producto', width: 44 },
    { header: COLUMNAS[4], key: 'unidad', width: 12 },
    { header: COLUMNAS[5], key: 'existencia', width: 12 },
    { header: COLUMNAS[6], key: 'minimo', width: 12 },
    { header: COLUMNAS[7], key: 'maximo', width: 12 },
  ];
  const cab = ws.getRow(1);
  cab.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  cab.eachCell((c, n) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: n >= 7 ? 'FF1D4ED8' : 'FF475569' } };
  });
  for (const f of filas) ws.addRow(f);
  // Las columnas que se capturan, en amarillo claro; las de consulta, en gris.
  for (let i = 2; i <= filas.length + 1; i++) {
    const row = ws.getRow(i);
    for (const col of [7, 8]) row.getCell(col).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF9C3' } };
    for (const col of [1, 2, 3, 4, 5, 6]) row.getCell(col).font = { color: { argb: 'FF475569' } };
    row.getCell(6).numFmt = '#,##0.####';
    row.getCell(7).numFmt = '#,##0.####';
    row.getCell(8).numFmt = '#,##0.####';
  }
  ws.autoFilter = { from: 'A1', to: 'H1' };

  const ins = wb.addWorksheet('Instrucciones');
  ins.getColumn(1).width = 110;
  [
    'CARGA MASIVA DE MÍNIMOS Y MÁXIMOS',
    '',
    '1. Captura sólo las columnas en AZUL de la hoja «Minimos y maximos»: Mínimo y Máximo (celdas amarillas).',
    '2. No cambies «Almacén (código)» ni «SKU»: con ellos se encuentra el renglón. Las demás columnas son de consulta y se ignoran.',
    '3. El mínimo y el máximo no pueden ser negativos. Si el máximo no es 0, no puede ser menor que el mínimo.',
    '4. Un renglón con Mínimo y Máximo vacíos se deja como está. Para quitar un mínimo escribe 0.',
    '5. Puedes borrar los renglones que no quieras tocar, o filtrar y dejar sólo un almacén.',
    '6. Al subirlo, NEXO enseña primero qué va a cambiar y qué renglones traen error. Sólo se aplica si no hay errores.',
    '',
    'Sin mínimo, un producto nunca aparece en Faltantes. El mínimo depende de cuánto se vende y de cuánto tarda el proveedor: lo decide quien compra.',
    ...(recortada ? ['', `OJO: la plantilla trae los primeros ${TOPE_RENGLONES.toLocaleString('es-MX')} renglones. Para el resto, descárgala por almacén o captura en la pantalla.`] : []),
  ].forEach((t, i) => { const c = ins.getCell(i + 1, 1); c.value = t; if (i === 0) c.font = { bold: true, size: 13 }; c.alignment = { wrapText: true }; });

  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  return { buffer, nombre: 'Plantilla_minimos_maximos.xlsx', renglones: filas.length, recortada };
}

export interface RenglonLeido { fila: number; almacen: string; sku: string; min: string; max: string }

/** Lee el Excel: encuentra la fila de encabezados y las columnas por nombre. */
export async function leerExcel(buffer: Buffer): Promise<RenglonLeido[]> {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buffer as any); } catch { throw new ValidationError('El archivo no es un Excel (.xlsx) válido.'); }
  const ws = wb.worksheets.find((w) => /m[ií]nimos/i.test(w.name)) || wb.worksheets[0];
  if (!ws) throw new ValidationError('El Excel no tiene hojas.');
  let filaCab = 0; const idx: Record<string, number> = {};
  for (let i = 1; i <= Math.min(ws.rowCount, 10) && !filaCab; i++) {
    const row = ws.getRow(i);
    const mapa: Record<string, number> = {};
    row.eachCell((c, n) => { mapa[norma(c.text)] = n; });
    if (mapa['sku'] && (mapa['minimo'] || mapa['mínimo'])) {
      filaCab = i;
      idx.sku = mapa['sku'];
      idx.almacen = mapa['almacen (codigo)'] || mapa['almacen codigo'] || mapa['codigo almacen'] || 0;
      idx.min = mapa['minimo'];
      idx.max = mapa['maximo'] || 0;
    }
  }
  if (!filaCab) throw new ValidationError('No encontré los encabezados «SKU» y «Mínimo». Usa la plantilla que da NEXO.');
  if (!idx.almacen) throw new ValidationError('Falta la columna «Almacén (código)». Usa la plantilla que da NEXO.');
  const celda = (row: ExcelJS.Row, n: number) => {
    if (!n) return '';
    const v: any = row.getCell(n).value;
    if (v === null || v === undefined) return '';
    if (typeof v === 'object' && 'result' in v) return String(v.result ?? '');
    return String(row.getCell(n).text ?? v).trim();
  };
  const out: RenglonLeido[] = [];
  for (let i = filaCab + 1; i <= ws.rowCount; i++) {
    const row = ws.getRow(i);
    const sku = celda(row, idx.sku), almacen = celda(row, idx.almacen);
    if (!sku && !almacen) continue;
    out.push({ fila: i, almacen, sku, min: celda(row, idx.min).replace(/,/g, ''), max: celda(row, idx.max).replace(/,/g, '') });
  }
  return out;
}

export interface Actual { warehouseId: string; productId: string; producto: string; min: number; max: number }

/**
 * Valida y compara. PURA: recibe lo leído y el mapa (almacén|sku → actual).
 * Devuelve los cambios, los errores (con su fila) y cuántos quedan igual.
 */
export function validarCarga(leidos: RenglonLeido[], actuales: Map<string, Actual>) {
  const cambios: Array<Actual & { fila: number; almacen: string; sku: string; minNuevo: number; maxNuevo: number }> = [];
  const errores: Array<{ fila: number; motivo: string }> = [];
  const vistos = new Set<string>();
  let sinCambio = 0, vacios = 0;
  for (const l of leidos) {
    const k = `${norma(l.almacen)}|${norma(l.sku)}`;
    if (!l.almacen || !l.sku) { errores.push({ fila: l.fila, motivo: 'falta el código de almacén o el SKU' }); continue; }
    if (vistos.has(k)) { errores.push({ fila: l.fila, motivo: `${l.sku} en ${l.almacen} viene repetido` }); continue; }
    vistos.add(k);
    const a = actuales.get(k);
    if (!a) { errores.push({ fila: l.fila, motivo: `no existe el SKU «${l.sku}» o el almacén «${l.almacen}» en esta empresa` }); continue; }
    if (l.min === '' && l.max === '') { vacios++; continue; }
    const mn = l.min === '' ? a.min : Number(l.min);
    const mx = l.max === '' ? a.max : Number(l.max);
    if (!Number.isFinite(mn) || !Number.isFinite(mx)) { errores.push({ fila: l.fila, motivo: 'mínimo o máximo no es un número' }); continue; }
    if (mn < 0 || mx < 0) { errores.push({ fila: l.fila, motivo: 'no puede ser negativo' }); continue; }
    if (mx > 0 && mx < mn) { errores.push({ fila: l.fila, motivo: `el máximo (${mx}) es menor que el mínimo (${mn})` }); continue; }
    if (mn === a.min && mx === a.max) { sinCambio++; continue; }
    cambios.push({ ...a, fila: l.fila, almacen: l.almacen, sku: l.sku, minNuevo: mn, maxNuevo: mx });
  }
  return { cambios, errores, sinCambio, vacios };
}

async function actualesDe(companyId: string): Promise<Map<string, Actual>> {
  const r = await query<any>(
    `SELECT w.id AS warehouse_id, w.code, p.id AS product_id, p.sku, p.name,
            COALESCE(ws.stock_minimum, 0)::float AS minimo, COALESCE(ws.stock_maximum, 0)::float AS maximo
       FROM warehouses w
       JOIN products p ON p.company_id = w.company_id AND p.deleted_at IS NULL
       LEFT JOIN warehouse_stock ws ON ws.warehouse_id = w.id AND ws.product_id = p.id
      WHERE w.company_id = $1 AND w.deleted_at IS NULL`, [companyId]);
  const m = new Map<string, Actual>();
  for (const x of r.rows) {
    m.set(`${norma(x.code)}|${norma(x.sku)}`, { warehouseId: x.warehouse_id, productId: x.product_id, producto: x.name, min: Number(x.minimo), max: Number(x.maximo) });
  }
  return m;
}

/** Sube el Excel. `aplicar=false` sólo enseña; `aplicar=true` guarda si no hay errores. */
export async function cargarMinMax(companyId: string, buffer: Buffer, aplicar: boolean) {
  const leidos = await leerExcel(buffer);
  if (!leidos.length) throw new ValidationError('El Excel no trae renglones.');
  const v = validarCarga(leidos, await actualesDe(companyId));
  const resumen = {
    leidos: leidos.length, cambios: v.cambios.length, sinCambio: v.sinCambio, vacios: v.vacios, errores: v.errores.slice(0, 200),
    totalErrores: v.errores.length,
    muestra: v.cambios.slice(0, 300).map((c) => ({ fila: c.fila, almacen: c.almacen, sku: c.sku, producto: c.producto,
      minAntes: c.min, maxAntes: c.max, min: c.minNuevo, max: c.maxNuevo })),
    aplicado: false,
  };
  if (!aplicar) return resumen;
  if (v.errores.length) throw new ValidationError(`El Excel trae ${v.errores.length} renglón(es) con error: corrígelos y vuelve a subirlo. No se guardó nada.`);
  await transaction(async (client) => {
    for (const c of v.cambios) {
      await transactionQuery(client,
        `INSERT INTO warehouse_stock (warehouse_id, product_id, stock_minimum, stock_maximum)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (warehouse_id, product_id)
         DO UPDATE SET stock_minimum = $3, stock_maximum = $4, updated_at = NOW()`,
        [c.warehouseId, c.productId, c.minNuevo, c.maxNuevo]);
    }
  });
  return { ...resumen, aplicado: true };
}
