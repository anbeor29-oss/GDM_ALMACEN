/**
 * excel-nexo — el sello de la casa en TODO Excel que sale del sistema.
 *
 * Es el gemelo de `pie-nexo` para las hojas de cálculo: el logo de GDM NEXO y
 * la leyenda «Documento emitido por GDM NEXO», más el nombre de la casa en las
 * propiedades del archivo y en el pie de impresión.
 *
 * ARRIBA VA EL CLIENTE, ABAJO VA LA CASA
 * La esquina superior derecha —el sitio del membrete en cualquier papelería—
 * es del LOGOTIPO DE LA EMPRESA que está usando el sistema. Ahí se ve al abrir
 * el archivo, y casi todos los reportes congelan las primeras filas, así que
 * sigue a la vista aunque la hoja se recorra. La empresa que no subió logo no
 * ve un hueco: simplemente no hay membrete.
 *
 * GDM NEXO se queda ABAJO, debajo de los datos. Antes se peleaba la esquina
 * con el encabezado y bajaba sólo cuando no cabía; ahora que arriba va el
 * cliente, la marca de la casa tiene un solo sitio en todos los reportes.
 *
 * CUÁNDO NO CABE EL LOGO DEL CLIENTE
 * Cuando el encabezado llega hasta la orilla derecha: hojas angostas, o con un
 * dato escrito en las últimas columnas. El texto de una celda se derrama sobre
 * las vecinas vacías, así que un membrete sin aire al lado le cortaría la cola
 * a un dato. Un membrete encima de una cifra no es un membrete: es una cifra
 * tapada. En esas hojas el logotipo se omite y queda sólo el pie.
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

export const LEYENDA_EXCEL = 'Documento emitido por GDM NEXO';

/**
 * Azul marino de la casa — el mismo de la banda INGRESOS de la paleta
 * (`C.ingresos` en nomina/estilo-excel). Va escrito aquí y no importado porque
 * estilo-excel ya importa este archivo: traerlo de vuelta sería un ciclo.
 */
const MARINO = 'FF1E3D6E';

const ALTO_LOGO = 22;      // px dentro de la hoja, el de GDM NEXO al pie
const FILA_LOGO = 2;       // el membrete del cliente vive en la banda del encabezado
const FILA_LEYENDA = 4;    // hasta dónde se mira para saber si ahí cabe

/** Alto del logotipo del CLIENTE, en px dentro de la hoja. */
const ALTO_LOGO_EMPRESA = 46;
/** Tope de ancho del logotipo del cliente: un logo apaisado no se come el encabezado. */
const ANCHO_MAX_EMPRESA = 170;

export interface OpcionesSello {
  /** true = plantilla para volver a subir: sin leyenda ni imagen. */
  plantilla?: boolean;
  /**
   * Logotipo de la EMPRESA dueña del reporte, ya medido (`logoDeEmpresa`).
   * Va arriba a la derecha. Sin él, el reporte sale sin membrete.
   */
  logoEmpresa?: { buffer: Buffer; ratio: number } | null;
  /** Renglones en blanco entre los datos y la marca, cuando va al pie. */
  separacion?: number;
  /**
   * Omite el membrete de arriba.
   *
   * Para las hojas que YA llevan algo arriba a la derecha y el detector no
   * puede verlo: la cotización pone ahí el logotipo de la empresa por su
   * cuenta, que es una IMAGEN, y el detector sólo mira celdas. Sin esto, los
   * dos logos caerían en la misma esquina, uno encima del otro.
   */
  alPie?: boolean;
}

/**
 * Sella el libro completo: propiedades, pie de impresión, el logotipo de la
 * EMPRESA arriba a la derecha de cada hoja con datos, y el de GDM NEXO al pie.
 *
 * Nunca tumba el reporte: si algo falla al dibujar una marca —una hoja sin
 * filas, un logo corrupto, una versión de ExcelJS que no acepta la imagen—, el
 * libro sale igual. El contenido es lo que el usuario está esperando.
 */
export function sellarNexo(wb: ExcelJS.Workbook, o: OpcionesSello = {}): void {
  try {
    wb.creator = 'GDM NEXO';
    wb.lastModifiedBy = 'GDM NEXO';
    if (!wb.created) wb.created = new Date();
    wb.modified = new Date();
  } catch { /* las propiedades son un extra */ }

  /* Las dos imágenes se registran UNA vez en el libro y se referencian por id
   * en cada hoja: así un reporte de doce hojas no guarda doce copias del PNG. */
  let idNexo: number | undefined;
  let idEmpresa: number | undefined;
  if (!o.plantilla) {
    try {
      idNexo = wb.addImage({ buffer: NEXO_LOGO_MARCA_PNG as any, extension: 'png' });
    } catch { /* sin imagen, queda la leyenda */ }
    if (o.logoEmpresa?.buffer?.length) {
      try {
        /* `logoDeEmpresa` siempre entrega JPEG: lo produce sharp al optimizar. */
        idEmpresa = wb.addImage({ buffer: o.logoEmpresa.buffer as any, extension: 'jpeg' });
      } catch { /* sin logo del cliente, el reporte sale sin membrete */ }
    }
  }

  wb.eachSheet((ws) => {
    try {
      /* El pie de impresión va siempre: no es un dato, es del papel. */
      ws.headerFooter = { ...(ws.headerFooter || {}), oddFooter: `&C&"Helvetica"&8${LEYENDA_EXCEL}` };
      if (o.plantilla) return;

      /* El sitio del membrete se DECIDE primero, con la hoja todavía como la
       * dejó el reporte: `alPie` escribe un renglón al final y eso mueve el
       * `rowCount` del que dependen `columnaMembrete` y `anchoReal`. Medir
       * después daría membrete a hojas que casi no tienen datos. */
      const col = (idEmpresa !== undefined && !o.alPie && o.logoEmpresa)
        ? columnaMembrete(ws) : 0;

      /* La casa, SIEMPRE al pie. */
      alPie(ws, idNexo, o.separacion ?? 1);

      /* El cliente, arriba a la derecha, si subió logo y si ahí cabe. */
      if (col && idEmpresa !== undefined && o.logoEmpresa) {
        membreteEmpresa(ws, col, idEmpresa, o.logoEmpresa.ratio);
      }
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

/**
 * El membrete del CLIENTE: su logotipo solo, pegado a la orilla derecha de la
 * banda del encabezado. Sin leyenda: la leyenda es de la casa y vive al pie.
 *
 * El ancho sale del alto por la proporción real de la imagen, para no
 * deformarla, y se limita a dos columnas de ancho: un logo apaisado muy largo
 * se comería el encabezado por la izquierda.
 */
function membreteEmpresa(ws: ExcelJS.Worksheet, col: number, imagenId: number, ratio: number): void {
  const ancho = Math.min(Math.round(ALTO_LOGO_EMPRESA * (ratio || 1)), ANCHO_MAX_EMPRESA);
  const alto = Math.round(ancho / (ratio || 1));
  /* La banda del encabezado se alza para que el logo no se salga por abajo
   * sobre la primera fila de datos. */
  const fila = ws.getRow(FILA_LOGO);
  if (!fila.height || fila.height < alto) fila.height = alto;
  ponerLogo(ws, imagenId, col - 1, FILA_LOGO - 1, { ancho, alto });
}

/** La marca de la casa, debajo de los datos, en todas las hojas con contenido. */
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
function ponerLogo(
  ws: ExcelJS.Worksheet, imagenId: number, col: number, fila: number,
  medida?: { ancho: number; alto: number },
): void {
  ws.addImage(imagenId, {
    tl: { nativeCol: col, nativeColOff: 0, nativeRow: fila, nativeRowOff: 0 } as any,
    ext: medida
      ? { width: medida.ancho, height: medida.alto }
      : { width: Math.round(ALTO_LOGO * NEXO_LOGO_MARCA_RATIO), height: ALTO_LOGO },
    editAs: 'oneCell',
  } as any);
}
