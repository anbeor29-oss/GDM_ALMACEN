/**
 * excel-nexo — el sello de la casa en TODO Excel que sale del sistema.
 *
 * Es el gemelo de `pie-nexo` para las hojas de cálculo: el logo de GDM NEXO y
 * la leyenda «Reporte emitido por GDM NEXO», más el nombre de la casa en las
 * propiedades del archivo y en el pie de impresión.
 *
 * DÓNDE VA LA MARCA
 * ARRIBA A LA DERECHA, en la banda del encabezado: el logo y debajo la leyenda
 * en azul marino, como el membrete de una hoja con papelería. Ahí se ve al
 * abrir el archivo —y casi todos los reportes congelan las primeras filas, así
 * que sigue a la vista aunque la hoja se recorra—.
 *
 * CUÁNDO SE VA ABAJO
 * Cuando el encabezado llega hasta la orilla derecha: hojas angostas, o con un
 * dato escrito en las últimas columnas. El texto de una celda se derrama sobre
 * las vecinas vacías, así que un membrete sin aire al lado le cortaría la cola
 * a un dato. Un membrete encima de una cifra no es un membrete: es una cifra
 * tapada. En esos casos la marca baja al pie, como estaba antes.
 *
 * POR QUÉ EN UN SOLO LUGAR
 * Hay una veintena de reportes en Excel repartidos entre contabilidad, nómina,
 * tesorería, inventario y la tienda. Casi todos terminan en `aBuffer()`, así que
 * sellar ahí los cubre de una vez; los pocos que escriben el libro por su cuenta
 * llaman a `sellarNexo` antes de hacerlo. Si cada reporte pusiera su propia
 * marca, el octavo saldría distinto —es exactamente lo que ya pasó con el pie
 * del PDF antes de unificarlo—.
 *
 * LAS PLANTILLAS NO LLEVAN LA MARCA
 * La plantilla de productos y la de empleados se descargan, se llenan y se
 * vuelven a SUBIR. Un renglón de leyenda entraría al importador como si fuera
 * un registro más. Ésas se sellan sólo en las propiedades del archivo y en el
 * pie de impresión, que no son datos.
 */

import ExcelJS from 'exceljs';
import { NEXO_LOGO_MARCA_PNG, NEXO_LOGO_MARCA_RATIO } from './nexo-logo-marca.data';

export const LEYENDA_EXCEL = 'Reporte emitido por GDM NEXO';

/**
 * Azul marino de la casa — el mismo de la banda INGRESOS de la paleta
 * (`C.ingresos` en nomina/estilo-excel). Va escrito aquí y no importado porque
 * estilo-excel ya importa este archivo: traerlo de vuelta sería un ciclo.
 */
const MARINO = 'FF1E3D6E';

const ALTO_LOGO = 22;      // px dentro de la hoja
const FILA_LOGO = 2;       // el membrete vive en la banda del encabezado:
const FILA_LEYENDA = 4;    // logo arriba, leyenda debajo

export interface OpcionesSello {
  /** true = plantilla para volver a subir: sin leyenda ni imagen. */
  plantilla?: boolean;
  /** Renglones en blanco entre los datos y la marca, cuando va al pie. */
  separacion?: number;
  /**
   * Obliga a la marca a irse al pie.
   *
   * Para las hojas que YA llevan algo arriba a la derecha y el detector no
   * puede verlo: la cotización pone ahí el logotipo de la empresa, que es una
   * IMAGEN, y el detector sólo mira celdas. Sin esto, las dos marcas caen en
   * la misma esquina, una encima de la otra.
   */
  alPie?: boolean;
}

/**
 * Sella el libro completo: propiedades, pie de impresión y, en cada hoja con
 * datos, el logo con su leyenda.
 *
 * Nunca tumba el reporte: si algo falla al dibujar la marca —una hoja sin filas,
 * una versión de ExcelJS que no acepta la imagen—, el libro sale igual. El
 * contenido es lo que el usuario está esperando.
 */
export function sellarNexo(wb: ExcelJS.Workbook, o: OpcionesSello = {}): void {
  try {
    wb.creator = 'GDM NEXO';
    wb.lastModifiedBy = 'GDM NEXO';
    if (!wb.created) wb.created = new Date();
    wb.modified = new Date();
  } catch { /* las propiedades son un extra */ }

  let imagenId: number | undefined;
  if (!o.plantilla) {
    try {
      imagenId = wb.addImage({ buffer: NEXO_LOGO_MARCA_PNG as any, extension: 'png' });
    } catch { /* sin imagen, queda la leyenda */ }
  }

  wb.eachSheet((ws) => {
    try {
      /* El pie de impresión va siempre: no es un dato, es del papel. */
      ws.headerFooter = { ...(ws.headerFooter || {}), oddFooter: `&C&"Helvetica"&8${LEYENDA_EXCEL}` };
      if (o.plantilla) return;

      const col = o.alPie ? 0 : columnaMembrete(ws);
      if (col) membrete(ws, col, imagenId);
      else alPie(ws, imagenId, o.separacion ?? 1);
    } catch { /* una hoja sin sellar no justifica perder el reporte */ }
  });
}

/**
 * La columna donde cabe el membrete, o 0 si no cabe.
 *
 * Pide dos cosas: que la hoja tenga banda de encabezado (el título del renglón
 * 1 y los datos debajo) y que quede una columna entera libre entre lo último
 * escrito ahí arriba y la orilla derecha. Ese respiro es por el derrame: Excel
 * deja que un texto largo se extienda sobre las celdas vacías de al lado, y en
 * cuanto una deja de estarlo, lo corta.
 */
function columnaMembrete(ws: ExcelJS.Worksheet): number {
  const cols = anchoReal(ws);
  if (cols < 4 || ws.rowCount <= FILA_LEYENDA) return 0;

  let ocupada = 0;
  for (let f = FILA_LOGO; f <= FILA_LEYENDA + 1; f++) {
    ws.getRow(f).eachCell({ includeEmpty: false }, (c, n) => {
      if (n > ocupada && !vacia(c)) ocupada = n;
    });
  }
  return ocupada <= cols - 2 ? cols : 0;
}

/**
 * El ancho de la TABLA, que no es el de la hoja.
 *
 * `ws.columnCount` cuenta también el título combinado del renglón 1, que por
 * convención se extiende a seis columnas aunque el reporte tenga dos. Pegar la
 * marca a esa orilla la dejaría flotando en el vacío, lejos del cuadro. Por eso
 * el ancho se mide donde están los datos, del renglón 2 para abajo.
 */
function anchoReal(ws: ExcelJS.Worksheet): number {
  let ancho = 0;
  for (let f = FILA_LOGO; f <= ws.rowCount; f++) {
    ws.getRow(f).eachCell({ includeEmpty: false }, (c, n) => {
      if (n > ancho && !vacia(c)) ancho = n;
    });
  }
  return ancho;
}

/** Una celda cuenta como ocupada sólo si tiene algo que mirar. */
function vacia(c: ExcelJS.Cell): boolean {
  const v: any = (c as any).value;
  return v === null || v === undefined || String(v).trim() === '';
}

/** El membrete: logo arriba, leyenda debajo, pegados a la orilla derecha. */
function membrete(ws: ExcelJS.Worksheet, col: number, imagenId?: number): void {
  const c = ws.getCell(FILA_LEYENDA, col);
  c.value = LEYENDA_EXCEL;
  c.font = { name: 'Calibri', size: 9, bold: true, italic: true, color: { argb: MARINO } };
  /* A la derecha: el texto es más largo que la columna y se derrama hacia la
   * izquierda, sobre las celdas vacías, en vez de salirse de la hoja. */
  c.alignment = { horizontal: 'right' };

  if (imagenId === undefined) return;
  ponerLogo(ws, imagenId, col - 1, FILA_LOGO - 1);
}

/** La marca al pie, para las hojas donde el encabezado llega hasta la orilla. */
function alPie(ws: ExcelJS.Worksheet, imagenId: number | undefined, separacion: number): void {
  const fila = ws.rowCount + 1 + separacion;

  const c = ws.getCell(fila, 2);
  c.value = LEYENDA_EXCEL;
  c.font = { name: 'Calibri', size: 9, bold: true, italic: true, color: { argb: MARINO } };
  ws.getRow(fila).height = 18;

  if (imagenId === undefined) return;
  ponerLogo(ws, imagenId, 0, fila - 1);
}

/**
 * El logo, clavado en la esquina de una celda.
 *
 * Va con `nativeCol`/`nativeRow` —el ancla en crudo— y no con la fracción de
 * columna que acepta ExcelJS: esa fracción se multiplica por el ancho EN
 * CARACTERES y el resultado se escribe como si fueran EMU, así que un «0.6»
 * no deja el logo a media columna sino a unos pocos píxeles. Mejor la esquina,
 * que sí cae donde dice.
 */
function ponerLogo(ws: ExcelJS.Worksheet, imagenId: number, col: number, fila: number): void {
  ws.addImage(imagenId, {
    tl: { nativeCol: col, nativeColOff: 0, nativeRow: fila, nativeRowOff: 0 } as any,
    ext: { width: Math.round(ALTO_LOGO * NEXO_LOGO_MARCA_RATIO), height: ALTO_LOGO },
    editAs: 'oneCell',
  } as any);
}
