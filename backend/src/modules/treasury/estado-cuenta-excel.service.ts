/**
 * Estado de cuenta por EXCEL — plantilla + lector.
 *
 * A veces del banco sólo se consigue un RESUMEN (no un PDF/CSV completo). Para
 * esos casos se ofrece una plantilla de Excel con columnas fijas: el usuario
 * captura (o pega) los movimientos y la sube. Leer columnas es más confiable que
 * adivinar dónde termina una y empieza otra en un PDF pegado.
 *
 * Columnas (fila 1, encabezados):
 *   A Fecha (AAAA-MM-DD o DD/MM/AAAA) · B Concepto · C Cargo (sale) ·
 *   D Abono (entra) · E Saldo (opcional)
 * Una fila cuyo concepto sea "SALDO INICIAL" fija el saldo inicial del mes.
 */
import ExcelJS from 'exceljs';
import { sellarNexo } from '../../utils/excel-nexo';
import type { ResultadoExtraccion, MovimientoExtraido } from './extractor-movimientos.service';

const pesos = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const ROJO = 'FFB91C1C';

/** La plantilla en blanco: encabezados, un par de ejemplos y las instrucciones. */
export async function plantillaEstadoCuentaExcel(): Promise<{ buffer: Buffer; nombre: string }> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'GDM NEXO';
  const ws = wb.addWorksheet('Estado de cuenta');

  // Formato CANÓNICO del documento §4.2: Fecha · Folio · Descripción · RFC · Depósito ·
  // Retiros · UUID. Se agrega «Saldo» al final (opcional) para poder verificar el cuadre;
  // no forma parte de las 7 columnas de intercambio y puede dejarse vacío.
  ws.columns = [
    { header: 'Fecha', key: 'fecha', width: 13 },
    { header: 'Folio', key: 'folio', width: 12 },
    { header: 'Descripción', key: 'concepto', width: 44 },
    { header: 'RFC', key: 'rfc', width: 15 },
    { header: 'Depósito', key: 'abono', width: 15 },
    { header: 'Retiros', key: 'cargo', width: 15 },
    { header: 'UUID', key: 'uuid', width: 38 },
    { header: 'Saldo (opcional)', key: 'saldo', width: 16 },
  ];

  // Encabezado con formato.
  const enc = ws.getRow(1);
  enc.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  enc.alignment = { vertical: 'middle', horizontal: 'center' };
  enc.height = 20;
  enc.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ROJO } }; });
  ws.views = [{ state: 'frozen', ySplit: 1 }];

  // Ejemplos (el usuario los borra). Se ignoran al leer (concepto empieza con "EJEMPLO").
  ws.addRow({ fecha: 'SALDO INICIAL', concepto: 'SALDO INICIAL', saldo: 23500 });
  ws.addRow({ fecha: '2025-12-06', folio: '0012345', concepto: 'EJEMPLO · SPEI ENVIADO A PROVEEDOR', rfc: 'AAA010101AAA', abono: null, cargo: 3500, saldo: 20000 });
  ws.addRow({ fecha: '2025-12-11', folio: '0012346', concepto: 'EJEMPLO · DEPOSITO RECIBIDO', rfc: '', abono: 6380, cargo: null, saldo: 26380 });
  for (let n = 2; n <= 4; n++) {
    ['E', 'F', 'H'].forEach((col) => { ws.getCell(`${col}${n}`).numFmt = '#,##0.00'; });
  }

  // Hoja de instrucciones aparte.
  const ins = wb.addWorksheet('Instrucciones');
  ins.getColumn(1).width = 100;
  const filas = [
    'Cómo llenar el estado de cuenta',
    '',
    '1. Un renglón por movimiento del banco, en orden de fecha.',
    '2. Fecha: AAAA-MM-DD (2025-12-06) o DD/MM/AAAA (06/12/2025).',
    '3. Folio: la referencia o folio del banco (opcional; déjalo vacío si no hay).',
    '4. Descripción: el texto completo del movimiento (beneficiario, concepto, referencia).',
    '5. RFC: el de la contraparte si se identifica con certeza; si no, déjalo vacío (no lo inventes).',
    '6. Retiros = lo que SALE (pagos, comisiones). Depósito = lo que ENTRA (cobros).',
    '   Un movimiento usa Depósito O Retiros, nunca los dos.',
    '7. UUID: el folio fiscal del CFDI si aplica (opcional; normalmente vacío en banca).',
    '8. Saldo es opcional; si lo pones, el sistema verifica que cuadre.',
    '9. La fila con descripción "SALDO INICIAL" fija el saldo con el que abre el mes',
    '   (pon el importe en la columna Saldo). Es opcional pero recomendable.',
    '10. Borra las filas de EJEMPLO antes de subir. No cambies los encabezados.',
    '11. Montos sin signo de pesos ni texto: 3500 o 3,500.00 (no "$3,500").',
    '',
    'No pongas el saldo anterior como un movimiento, ni cuadros informativos',
    '(inversiones, resumen de comisiones): sólo los movimientos de la cuenta.',
  ];
  filas.forEach((t, i) => {
    const r = ins.addRow([t]);
    if (i === 0) r.font = { bold: true, size: 13, color: { argb: ROJO } };
  });

  sellarNexo(wb, { plantilla: true });
  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  return { buffer, nombre: 'Plantilla_estado_de_cuenta.xlsx' };
}

/** Texto de una celda (maneja Date, número serial, fórmula, richText). */
function celdaTexto(v: any): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('text' in v) return String((v as any).text);
    if ('result' in v) return String((v as any).result ?? '');
    if ('richText' in v) return (v as any).richText.map((t: any) => t.text).join('');
    if ('hyperlink' in v) return String((v as any).text ?? '');
  }
  return String(v);
}

/** Un número de una celda: acepta 3500, "3,500.00", "$3,500", vacío = 0. */
function celdaNumero(v: any): number {
  if (v === null || v === undefined || v === '') return 0;
  if (typeof v === 'number') return pesos(v);
  if (typeof v === 'object' && 'result' in v) return pesos(Number((v as any).result) || 0);
  const n = Number(String(v).replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? pesos(n) : 0;
}

/** Fecha ISO a partir de Date, "AAAA-MM-DD", "DD/MM/AAAA" o serial de Excel. */
function aFechaISO(v: any, anio: number, mes: number): string | null {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  // Serial de Excel (por si la celda quedó como número): días desde 1899-12-30.
  if (typeof v === 'number' && v > 59 && v < 60000) {
    return new Date(Date.UTC(1899, 11, 30 + Math.floor(v))).toISOString().slice(0, 10);
  }
  const s = celdaTexto(v).trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/.exec(s);
  if (m) {
    const d = m[1].padStart(2, '0'); const mm = m[2].padStart(2, '0');
    let y = m[3]; if (y.length === 2) y = `20${y}`;
    return `${y}-${mm}-${d}`;
  }
  // Sólo día (DD): se completa con el mes/año del estado.
  m = /^(\d{1,2})$/.exec(s);
  if (m) return `${anio}-${String(mes).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

/**
 * Lee la plantilla de Excel a la estructura del extractor. Mapea las columnas por
 * el NOMBRE del encabezado (tolerante a orden y sinónimos), no por posición fija.
 */
export async function movimientosDeExcel(
  buffer: Buffer, opts: { anio: number; mes: number },
): Promise<ResultadoExtraccion> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as any);
  const ws = wb.worksheets[0];
  const avisos: string[] = [];
  if (!ws) {
    return { banco: 'Excel', saldoInicial: null, saldoFinal: null, movimientos: [],
      totalRetiros: 0, totalDepositos: 0, conAdvertencia: 0, inferidos: 0, cuadra: false,
      avisos: ['El archivo no tiene ninguna hoja.'] };
  }

  // Localiza la fila de encabezados y mapea columnas por nombre. Acepta el formato
  // CANÓNICO del documento §4.2 (Fecha · Folio · Descripción · RFC · Depósito · Retiros ·
  // UUID) y el histórico (Fecha · Concepto · Cargo · Abono · Saldo), por sinónimos.
  const col = { fecha: 0, concepto: 0, cargo: 0, abono: 0, saldo: 0, folio: 0 };
  let filaEnc = 0;
  for (let n = 1; n <= Math.min(ws.rowCount, 10) && !filaEnc; n++) {
    const row = ws.getRow(n);
    const nombres: Record<number, string> = {};
    row.eachCell((c, i) => { nombres[i] = celdaTexto(c.value).toLowerCase().trim(); });
    const idx = (re: RegExp) => Number(Object.keys(nombres).find((k) => re.test(nombres[Number(k)])) || 0);
    const fFecha = idx(/fecha/), fConcepto = idx(/concepto|descrip/);
    const fCargo = idx(/cargo|retiro|salida|dep[oó]sito|abono/); // sólo para confirmar que es encabezado
    if (fFecha && fConcepto && fCargo) {
      col.fecha = fFecha; col.concepto = fConcepto;
      col.cargo = idx(/cargo|retiro|salida/);
      col.abono = idx(/abono|dep[oó]sito|entrada/);
      col.saldo = idx(/saldo/);
      col.folio = idx(/folio|referencia|rastreo/);   // §4.2: la columna Folio → referencia
      filaEnc = n;
    }
  }
  if (!filaEnc) {
    return { banco: 'Excel', saldoInicial: null, saldoFinal: null, movimientos: [],
      totalRetiros: 0, totalDepositos: 0, conAdvertencia: 0, inferidos: 0, cuadra: false,
      avisos: ['No se encontraron los encabezados (Fecha, Concepto, Cargo, Abono). Usa la plantilla y no cambies la fila 1.'] };
  }

  let saldoInicial: number | null = null;
  const movimientos: MovimientoExtraido[] = [];
  let orden = 0;

  for (let n = filaEnc + 1; n <= ws.rowCount; n++) {
    const row = ws.getRow(n);
    const concepto = celdaTexto(col.concepto ? row.getCell(col.concepto).value : '').trim();
    const cargo = celdaNumero(col.cargo ? row.getCell(col.cargo).value : 0);
    const abono = celdaNumero(col.abono ? row.getCell(col.abono).value : 0);
    const saldoCel = col.saldo ? row.getCell(col.saldo).value : null;
    const saldo = saldoCel === null || saldoCel === '' || saldoCel === undefined ? null : celdaNumero(saldoCel);

    // Fila de saldo inicial (fija el saldo del mes, no es movimiento).
    if (/saldo\s*inicial/i.test(concepto)) {
      if (saldo !== null) saldoInicial = saldo;
      continue;
    }
    if (/^ejemplo\b/i.test(concepto)) continue;          // filas de ejemplo de la plantilla
    if (!concepto && !cargo && !abono) continue;          // fila vacía

    const fecha = aFechaISO(col.fecha ? row.getCell(col.fecha).value : '', opts.anio, opts.mes);
    let advertencia = '';
    if (!fecha) advertencia = 'Fecha inválida o vacía.';
    if (cargo > 0 && abono > 0) advertencia = 'Trae Cargo y Abono a la vez; deja sólo uno.';
    if (!cargo && !abono) advertencia = 'Sin importe (ni cargo ni abono).';

    movimientos.push({
      fecha: fecha || `${opts.anio}-${String(opts.mes).padStart(2, '0')}-01`,
      // La columna concepto es VARCHAR(200): se recorta (los conceptos de algunos
      // bancos —Bancrea— traen toda la referencia y pasan de 200).
      concepto: (concepto || '(sin concepto)').slice(0, 200),
      referencia: (col.folio ? celdaTexto(row.getCell(col.folio).value).trim() : '').slice(0, 120),
      retiro: cargo, deposito: abono,
      saldo,
      saldoCalculado: 0,       // se arrastra abajo
      advertencia, inferido: false, duda: false,
      orden: orden++,
      lineaOrigen: `Excel fila ${n}`,
    });
  }

  // Arrastre del saldo y cuadre.
  let corriendo = saldoInicial ?? 0;
  for (const m of movimientos) { corriendo = pesos(corriendo + m.deposito - m.retiro); m.saldoCalculado = corriendo; }
  const totalRetiros = pesos(movimientos.reduce((a, m) => a + m.retiro, 0));
  const totalDepositos = pesos(movimientos.reduce((a, m) => a + m.deposito, 0));
  const saldoFinal = movimientos.length
    ? (movimientos[movimientos.length - 1].saldo ?? corriendo) : saldoInicial;
  const finalCalculado = pesos((saldoInicial ?? 0) - totalRetiros + totalDepositos);
  const cuadra = saldoFinal !== null && Math.abs(saldoFinal - finalCalculado) <= 0.02;

  if (!movimientos.length) avisos.push('No se leyó ningún movimiento. Revisa que las filas estén bajo los encabezados.');
  if (saldoInicial === null) avisos.push('Sin "SALDO INICIAL": no se puede verificar que el mes cuadre ni enlazar con el anterior.');
  if (saldoFinal !== null && saldoInicial !== null && !cuadra) {
    avisos.push(`No cuadra: con el saldo inicial y los movimientos da ${finalCalculado.toFixed(2)}, ` +
      `pero el último saldo es ${saldoFinal.toFixed(2)}.`);
  }
  const conAdvertencia = movimientos.filter((m) => m.advertencia).length;

  return {
    banco: 'Excel', saldoInicial, saldoFinal, movimientos,
    totalRetiros, totalDepositos, conAdvertencia, inferidos: 0, cuadra, avisos,
    esTarjeta: false,
  };
}

export default { plantillaEstadoCuentaExcel, movimientosDeExcel };
