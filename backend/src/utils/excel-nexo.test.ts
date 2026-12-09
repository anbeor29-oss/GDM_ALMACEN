/**
 * Dónde queda cada marca en los Excel.
 *
 * Son dos y no se pelean el sitio: ARRIBA A LA DERECHA va el LOGOTIPO DE LA
 * EMPRESA —el membrete, como en cualquier papelería— y ABAJO, debajo de los
 * datos, «Documento emitido por GDM NEXO».
 *
 * Lo que estas pruebas cuidan no es el adorno sino lo de abajo:
 *
 *  · que el membrete NUNCA se siente encima de un dato. El texto de una celda
 *    se derrama sobre las vecinas vacías, así que basta con que el logo
 *    aterrice cerca para cortarle la cola a un «Generado: …». Cuando no hay
 *    aire, el membrete NO se dibuja;
 *  · que la marca de la casa salga SIEMPRE, con logo del cliente o sin él:
 *    es lo único que identifica de dónde salió el archivo;
 *  · y que las PLANTILLAS no lleven ninguna de las dos, porque se vuelven a
 *    SUBIR y un renglón de leyenda entraría al importador como un registro.
 */
import ExcelJS from 'exceljs';
import { sellarNexo, LEYENDA_EXCEL } from './excel-nexo';

const MARINO = 'FF1E3D6E';

/** Un logotipo cualquiera: un PNG de 1×1 basta, lo que se prueba es dónde cae. */
const LOGO_CLIENTE = {
  buffer: Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  ),
  ratio: 2,
};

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

/** Las imágenes de la hoja, con su ancla en columna/fila (base 0). */
function imagenes(ws: ExcelJS.Worksheet): Array<{ col: number; fila: number }> {
  return (ws.getImages() || []).map((img: any) => ({
    col: Number(img.range?.tl?.nativeCol ?? img.range?.tl?.col ?? -1),
    fila: Number(img.range?.tl?.nativeRow ?? img.range?.tl?.row ?? -1),
  }));
}

/** Las imágenes ancladas en la banda del encabezado: el membrete del cliente. */
const arriba = (ws: ExcelJS.Worksheet) => imagenes(ws).filter((i) => i.fila <= 2);

describe('la marca de la casa, al pie', () => {
  it('va debajo de los datos, siempre', () => {
    const { wb, ws } = hoja(13);
    sellarNexo(wb);
    expect(dondeQuedo(ws)).toBe('B12');
  });

  it('va al pie aunque la hoja sea angosta y no quepa membrete arriba', () => {
    const { wb, ws } = hoja(2);
    sellarNexo(wb);
    expect(dondeQuedo(ws)).toBe('B12');
  });

  it('va al pie aunque la empresa SÍ tenga logotipo: no se pelean el sitio', () => {
    const { wb, ws } = hoja(13);
    sellarNexo(wb, { logoEmpresa: LOGO_CLIENTE });
    expect(dondeQuedo(ws)).toBe('B12');
  });

  it('la leyenda va en azul marino, negrita y cursiva', () => {
    const { wb, ws } = hoja(13);
    sellarNexo(wb);
    const f: any = ws.getCell('B12').font;
    expect(f.bold).toBe(true);
    expect(f.italic).toBe(true);
    expect(f.color.argb).toBe(MARINO);
  });

  it('dice «Documento emitido por GDM NEXO»', () => {
    expect(LEYENDA_EXCEL).toBe('Documento emitido por GDM NEXO');
  });

  it('el pie de impresión la lleva también: es del papel, no de los datos', () => {
    const { wb, ws } = hoja(13);
    sellarNexo(wb);
    expect(ws.headerFooter.oddFooter).toContain(LEYENDA_EXCEL);
  });
});

describe('el membrete del cliente, arriba a la derecha', () => {
  it('se pega a la orilla derecha de la tabla cuando hay lugar', () => {
    const { wb, ws } = hoja(13);
    sellarNexo(wb, { logoEmpresa: LOGO_CLIENTE });
    expect(arriba(ws)).toEqual([{ col: 12, fila: 1 }]);
  });

  it('NO se dibuja si la empresa no subió logotipo', () => {
    const { wb, ws } = hoja(13);
    sellarNexo(wb);
    expect(arriba(ws)).toEqual([]);
  });

  it('NO se sienta encima de un dato del encabezado', () => {
    /* Un reporte que escribe hasta la última columna allá arriba: ahí el
     * membrete taparía —o cortaría— el dato, así que no se pone. */
    const { wb, ws } = hoja(13);
    ws.getCell(4, 13).value = 'Generado:   30/11/2026';
    sellarNexo(wb, { logoEmpresa: LOGO_CLIENTE });
    expect(arriba(ws)).toEqual([]);
    expect(dondeQuedo(ws)).toBe('B12');     // la casa sí, como siempre
  });

  it('la hoja angosta se queda sin membrete', () => {
    // Con dos columnas no hay «arriba a la derecha»: quedaría pegado al dato.
    const { wb, ws } = hoja(2);
    sellarNexo(wb, { logoEmpresa: LOGO_CLIENTE });
    expect(arriba(ws)).toEqual([]);
  });

  it('`alPie` lo omite: esa hoja ya puso su propio logotipo', () => {
    // Es el caso de la cotización, que dibuja el logo por su cuenta.
    const { wb, ws } = hoja(13);
    sellarNexo(wb, { logoEmpresa: LOGO_CLIENTE, alPie: true });
    expect(arriba(ws)).toEqual([]);
    expect(dondeQuedo(ws)).toBe('B12');
  });

  it('alza el renglón del encabezado para que el logo no invada los datos', () => {
    const { wb, ws } = hoja(13);
    sellarNexo(wb, { logoEmpresa: LOGO_CLIENTE });
    expect(Number(ws.getRow(2).height)).toBeGreaterThanOrEqual(20);
  });

  it('un logotipo apaisado no se come el encabezado: hay tope de ancho', () => {
    const { wb, ws } = hoja(13);
    sellarNexo(wb, { logoEmpresa: { ...LOGO_CLIENTE, ratio: 40 } });
    const img: any = (ws.getImages() || []).find((i: any) => Number(i.range?.tl?.nativeRow) <= 2);
    expect(img).toBeTruthy();
    expect(Number(img.range.ext.width)).toBeLessThanOrEqual(170);
  });
});

describe('lo que NO se sella', () => {
  it('la plantilla no lleva leyenda ni logotipo: se vuelve a SUBIR', () => {
    const { wb, ws } = hoja(13);
    sellarNexo(wb, { plantilla: true, logoEmpresa: LOGO_CLIENTE });
    expect(dondeQuedo(ws)).toBe('');
    expect(imagenes(ws)).toEqual([]);
    // El pie de impresión sí: es del papel, no de los datos.
    expect(ws.headerFooter.oddFooter).toContain(LEYENDA_EXCEL);
  });

  it('sella el libro aunque la hoja venga vacía', () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('Vacía');
    expect(() => sellarNexo(wb)).not.toThrow();
    expect(wb.creator).toBe('GDM NEXO');
  });

  it('un logotipo corrupto no tumba el reporte', () => {
    const { wb, ws } = hoja(13);
    expect(() => sellarNexo(wb, {
      logoEmpresa: { buffer: Buffer.from('no soy una imagen'), ratio: 1 },
    })).not.toThrow();
    expect(dondeQuedo(ws)).toBe('B12');
  });
});
