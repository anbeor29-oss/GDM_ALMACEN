/**
 * excel-nexo — el sello de la casa en TODO Excel que sale del sistema.
 *
 * Es el gemelo de `pie-nexo` para las hojas de cálculo: el logo de GDM NEXO y
 * la leyenda «Reporte emitido por GDM NEXO» al pie de cada hoja, más el nombre
 * de la casa en las propiedades del archivo y en el pie de impresión.
 *
 * POR QUÉ EN UN SOLO LUGAR
 * Hay una veintena de reportes en Excel repartidos entre contabilidad, nómina,
 * tesorería, inventario y la tienda. Casi todos terminan en `aBuffer()`, así que
 * sellar ahí los cubre de una vez; los pocos que escriben el libro por su cuenta
 * llaman a `sellarNexo` antes de hacerlo. Si cada reporte pusiera su propia
 * marca, el octavo saldría distinto —es exactamente lo que ya pasó con el pie
 * del PDF antes de unificarlo—.
 *
 * LAS PLANTILLAS NO LLEVAN EL RENGLÓN
 * La plantilla de productos y la de empleados se descargan, se llenan y se
 * vuelven a SUBIR. Un renglón de leyenda al final entraría al importador como
 * si fuera un registro más. Ésas se sellan sólo en las propiedades del archivo
 * y en el pie de impresión, que no son datos.
 */

import ExcelJS from 'exceljs';
import { NEXO_LOGO_MARCA_PNG, NEXO_LOGO_MARCA_RATIO } from './nexo-logo-marca.data';

export const LEYENDA_EXCEL = 'Reporte emitido por GDM NEXO';

/** Gris discreto: la marca acompaña al reporte, no compite con él. */
const GRIS = 'FF8A94A6';
const ALTO_LOGO = 22;   // px dentro de la hoja

export interface OpcionesSello {
  /** true = plantilla para volver a subir: sin renglón de leyenda ni imagen. */
  plantilla?: boolean;
  /** Renglones en blanco entre los datos y la marca. */
  separacion?: number;
}

/**
 * Sella el libro completo: propiedades, pie de impresión y, en cada hoja con
 * datos, el logo con su leyenda debajo de la última fila.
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

      const ultima = ws.rowCount;
      const fila = ultima + 1 + (o.separacion ?? 1);

      const celda = ws.getCell(fila, 2);
      celda.value = LEYENDA_EXCEL;
      celda.font = { name: 'Calibri', size: 8, italic: true, color: { argb: GRIS } };
      ws.getRow(fila).height = 18;

      if (imagenId !== undefined) {
        const ancho = Math.round(ALTO_LOGO * NEXO_LOGO_MARCA_RATIO);
        ws.addImage(imagenId, {
          tl: { col: 0.15, row: fila - 1 + 0.1 } as any,
          ext: { width: ancho, height: ALTO_LOGO },
          editAs: 'oneCell',
        } as any);
      }
    } catch { /* una hoja sin sellar no justifica perder el reporte */ }
  });
}
