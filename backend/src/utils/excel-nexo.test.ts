/**
 * Dónde queda la marca de la casa en los Excel.
 *
 * El membrete va ARRIBA A LA DERECHA, que es donde se ve al abrir el archivo.
 * Lo que estas pruebas cuidan no es el adorno sino lo de abajo: que el membrete
 * NUNCA se siente encima de un dato. El texto de una celda se derrama sobre las
 * vecinas vacías, así que basta con que la marca aterrice cerca para cortarle
 * la cola a un «Generado: …». Cuando no hay aire, la marca se va al pie.
 */
import ExcelJS from 'exceljs';
import { sellarNexo, LEYENDA_EXCEL } from './excel-nexo';

const MARINO = 'FF1E3D6E';

/** Una hoja con la papelería de la casa: título combinado y datos debajo. */
function hoja(columnas: number, filasDeDatos = 4): { wb: ExcelJS.Workbook; ws: ExcelJS.Worksheet } {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Hoja');
  ws.getCell('A1').value = 'Reporte de prueba';
  ws.mergeCells(1, 1, 1, Math.max(columnas, 6));
  ws.getCell('A3').value = 'Empresa:   PRUEBAS';
  ws.getCell('A4').value = 'Ejercicio:   2026';
  for (let c = 1; c <= columnas; c++) ws.getCell(6, c).value = `COL${c}`;
  for (let f = 0; f < filasDeDatos; f++) {
    for (let c = 1; c <= columnas; c++) ws.getCell(7 + f, c).value = c === 1 ? 'Concepto' : 100;
  }
  return { wb, ws };
}

/** Busca la leyenda en toda la hoja y devuelve su celda, o '' si no está. */
function dondeQuedo(ws: ExcelJS.Worksheet): string {
  let ref = '';
  ws.eachRow({ includeEmpty: false }, (row) => {
    row.eachCell({ includeEmpty: false }, (c) => {
      if (c.value === LEYENDA_EXCEL) ref = c.address;
    });
  });
  return ref;
}

describe('sellarNexo', () => {
  it('pone el membrete arriba a la derecha cuando hay lugar', () => {
    const { wb, ws } = hoja(13);
    sellarNexo(wb);
    expect(dondeQuedo(ws)).toBe('M4');
  });

  it('la leyenda va en azul marino, negrita y cursiva', () => {
    const { wb, ws } = hoja(13);
    sellarNexo(wb);
    const f: any = ws.getCell('M4').font;
    expect(f.bold).toBe(true);
    expect(f.italic).toBe(true);
    expect(f.color.argb).toBe(MARINO);
    // A la derecha: el texto es más largo que la columna y debe derramarse
    // hacia adentro de la hoja, no salirse por la orilla.
    expect((ws.getCell('M4').alignment || {}).horizontal).toBe('right');
  });

  it('NO se sienta encima de un dato del encabezado', () => {
    // Un reporte que escribe hasta la última columna allá arriba: aquí el
    // membrete taparía —o cortaría— el dato, así que tiene que bajarse.
    const { wb, ws } = hoja(13);
    ws.getCell(4, 13).value = 'Generado:   30/11/2026';
    sellarNexo(wb);
    expect(dondeQuedo(ws)).toBe('B12');
  });

  it('la hoja angosta manda la marca al pie', () => {
    // Con dos columnas no hay «arriba a la derecha»: queda pegado al dato.
    const { wb, ws } = hoja(2);
    sellarNexo(wb);
    expect(dondeQuedo(ws)).toBe('B12');
  });

  it('al pie la leyenda también va en azul marino, negrita y cursiva', () => {
    const { wb, ws } = hoja(2);
    sellarNexo(wb);
    const f: any = ws.getCell('B12').font;
    expect(f.bold).toBe(true);
    expect(f.italic).toBe(true);
    expect(f.color.argb).toBe(MARINO);
  });

  it('la plantilla no lleva leyenda: se volvería un registro al reimportarla', () => {
    const { wb, ws } = hoja(13);
    sellarNexo(wb, { plantilla: true });
    expect(dondeQuedo(ws)).toBe('');
    // El pie de impresión sí: es del papel, no de los datos.
    expect(ws.headerFooter.oddFooter).toContain(LEYENDA_EXCEL);
  });

  it('sella el libro aunque la hoja venga vacía', () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('Vacía');
    expect(() => sellarNexo(wb)).not.toThrow();
    expect(wb.creator).toBe('GDM NEXO');
  });
});
