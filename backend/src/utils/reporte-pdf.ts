/**
 * reporte-pdf — un PDF tabular con el encabezado de la casa, en un solo lugar.
 *
 * El encabezado que pidió el usuario es igual para todos los reportes
 * (Contabilidad y Nómina): NOMBRE DE LA EMPRESA · nombre del reporte · RFC ·
 * fecha de generación, y debajo la tabla. Si cada reporte lo dibujara por su
 * cuenta, el octavo saldría distinto. Reparte las columnas al ancho de la hoja,
 * corta en páginas repitiendo el encabezado de columnas, y pinta una fila de
 * totales opcional.
 *
 * Los importes se formatean con `pesos` en la columna; el texto se recorta con
 * ellipsis para no desbordar. Devuelve el Buffer listo para `res.send`.
 */

import PDFDocument from 'pdfkit';
import { fechaHoraMx, fechaMx } from './fecha-mx';
import { pieNexo, logoEmpresaPdf } from './pie-nexo';
import { logoDeEmpresa } from './logo-empresa';

export interface ColumnaPdf {
  titulo: string;
  clave: string;                          // llave del valor en cada fila
  ancho: number;                          // peso relativo (se escala al ancho útil)
  align?: 'left' | 'right' | 'center';
  pesos?: boolean;                        // formatea como importe (#,##0.00)
}

export interface ReportePdfOpts {
  titulo: string;                         // nombre del reporte
  empresa: string;                        // razón social
  rfc?: string;
  subtitulos?: string[];                  // periodo, cuenta, etc.
  columnas: ColumnaPdf[];
  filas: Array<Record<string, any>>;
  totales?: Record<string, any> | null;   // fila de totales (por clave), opcional
  orientacion?: 'portrait' | 'landscape';
  nota?: string;                          // pie
  firmas?: string[];                      // líneas de firma al pie (p. ej. Representante Legal · Contador Público)
  /** Rango de fechas SOLICITADO del reporte; se imprime en el encabezado en DD/MM/AAAA. */
  rango?: { desde?: any; hasta?: any; etiqueta?: string };
  /**
   * Empresa dueña del reporte. Con esto se trae SU logotipo para el membrete
   * de la esquina superior derecha. La que no tiene logo sale sin membrete:
   * no se sustituye por nada ni se deja un hueco.
   */
  empresaId?: string | null;
}

const fmt = new Intl.NumberFormat('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (n: any) => fmt.format(Number(n) || 0);

/**
 * Helvetica (la de serie de PDFKit) sólo sabe escribir la tabla WinAnsi. Un
 * signo que no esté ahí NO avisa: sale otro glifo. El caso que lo destapó fue
 * el MENOS de «(−) Subsidio», que en el PDF salía como una comilla doble —en
 * pantalla y en Excel se veía bien, así que sólo se cacha mirando el papel—.
 *
 * Se cambian por su equivalente de toda la vida ANTES de dibujar. En pantalla
 * se conserva el signo bonito: esto es sólo la salida impresa.
 */
const EQUIVALENTES: Array<[RegExp, string]> = [
  [/[−‒―]/g, '-'],     // menos matemático y rayas largas
  [/≤/g, '<='], [/≥/g, '>='], [/≈/g, '~'], [/≠/g, '<>'],
  [/[→➡]/g, '->'], [/←/g, '<-'],
  [/[✓✔]/g, 'OK'], [/[✗✘]/g, 'X'],
  [/ /g, ' '],                   // espacio duro
];
export function textoImprimible(s: any): string {
  let t = s === null || s === undefined ? '' : String(s);
  for (const [re, a] of EQUIVALENTES) t = t.replace(re, a);
  return t;
}

/** Hueco reservado para el membrete del cliente en la esquina superior derecha, en pt. */
const ANCHO_MEMBRETE = 120;
/** Alto del logotipo de la empresa: el de las dos primeras líneas del encabezado. */
const ALTO_LOGO_EMPRESA = 46;

const AZUL_OSCURO = '#162840';
const AZUL = '#1E3D6E';
const GRIS = '#666666';
const TOTAL_FONDO = '#DCE6F5';
const LINEA = '#E5E7EB';

export async function reporteTablaPdf(o: ReportePdfOpts): Promise<Buffer> {
  /* El logotipo del cliente, ANTES de abrir el documento: traerlo es ir a la
   * base y comprimir, y eso no se hace con un PDFDocument a medio escribir. */
  const logo = await logoDeEmpresa(o.empresaId);
  const landscape = o.orientacion !== 'portrait';
  const M = 36;
  const doc = new PDFDocument({ size: 'LETTER', layout: landscape ? 'landscape' : 'portrait', margin: M, bufferPages: true });
  const trozos: Buffer[] = [];
  doc.on('data', (c: Buffer) => trozos.push(c));
  const listo = new Promise<Buffer>((res) => doc.on('end', () => res(Buffer.concat(trozos))));

  const contentW = doc.page.width - M * 2;
  const pesoTotal = o.columnas.reduce((a, c) => a + c.ancho, 0) || 1;
  const cols = o.columnas.map((c) => ({ ...c, w: (c.ancho / pesoTotal) * contentW }));
  const bottom = doc.page.height - M - 22;

  const encabezadoColumnas = (y: number): number => {
    doc.rect(M, y, contentW, 16).fill(AZUL_OSCURO);
    doc.font('Helvetica-Bold').fontSize(8).fillColor('#ffffff');
    let x = M;
    for (const c of cols) {
      doc.text(textoImprimible(c.titulo), x + 3, y + 4.5, { width: c.w - 6, align: c.align || (c.pesos ? 'right' : 'left'), ellipsis: true });
      x += c.w;
    }
    return y + 16;
  };

  // Encabezado del reporte. Las dos primeras líneas dejan libre la esquina
  // derecha: ahí va el LOGOTIPO DE LA EMPRESA, y una razón social larga se le
  // metería por debajo. De la tercera línea para abajo ya no estorba. El hueco
  // se reserva tenga logo o no: así el encabezado de dos empresas distintas
  // corta en el mismo sitio y los reportes se ven iguales entre sí.
  const anchoTitulos = contentW - ANCHO_MEMBRETE;
  let y = M;
  // `height` además de `width`: sin él, `ellipsis` no recorta —PDFKit parte el
  // texto en dos renglones— y como el encabezado avanza una altura FIJA, la
  // segunda línea de una razón social larga se encimaba con el título. Es el
  // mismo cuidado que ya tenían las celdas de la tabla.
  doc.font('Helvetica-Bold').fontSize(14).fillColor(AZUL_OSCURO).text(textoImprimible(o.empresa || 'Empresa'), M, y, { width: anchoTitulos, height: 17, ellipsis: true });
  y += 19;
  doc.font('Helvetica-Bold').fontSize(11).fillColor(AZUL).text(textoImprimible(o.titulo), M, y, { width: anchoTitulos, height: 14, ellipsis: true });
  y += 15;
  doc.font('Helvetica').fontSize(8).fillColor(GRIS);
  // Rango de fechas SOLICITADO (DD/MM/AAAA), si el reporte lo trae.
  const rangoTxt = o.rango && (o.rango.desde || o.rango.hasta)
    ? `${o.rango.etiqueta || 'Periodo solicitado'}: ${fechaMx(o.rango.desde) || '—'} al ${fechaMx(o.rango.hasta) || '—'}`
    : '';
  const meta = [
    o.rfc ? `RFC: ${o.rfc}` : '',
    ...(o.subtitulos || []),
    rangoTxt,
    `Elaborado: ${fechaHoraMx()}`,        // fecha de elaboración, DD/MM/AAAA HH:MM
  ].filter(Boolean);
  for (const m of meta) { doc.text(textoImprimible(m), M, y, { width: contentW }); y += 11; }
  y += 5;

  y = encabezadoColumnas(y);

  const rowH = 13;
  const fila = (f: Record<string, any>, opts: { bold?: boolean; fondo?: string } = {}) => {
    if (y + rowH > bottom) { doc.addPage(); y = M; y = encabezadoColumnas(y); }
    if (opts.fondo) doc.rect(M, y, contentW, rowH).fill(opts.fondo);
    doc.font(opts.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8).fillColor('#111827');
    let x = M;
    for (const c of cols) {
      const raw = f[c.clave];
      const txt = raw === null || raw === undefined || raw === '' ? '' : (c.pesos ? money(raw) : String(raw));
      // width + height (una línea) + ellipsis mantiene cada celda en UN renglón y la
      // recorta con «…». Sin el height, un texto largo se parte y se encima con la
      // fila de abajo, porque las filas avanzan una altura fija (rowH).
      doc.text(textoImprimible(txt), x + 3, y + 3.5, { width: c.w - 6, height: rowH - 3, align: c.align || (c.pesos ? 'right' : 'left'), ellipsis: true });
      x += c.w;
    }
    y += rowH;
    doc.moveTo(M, y).lineTo(M + contentW, y).strokeColor(LINEA).lineWidth(0.3).stroke();
  };

  // Cada fila puede pedir negrita/fondo propios con `_bold` / `_fondo` (útil en
  // estados financieros: encabezados de sección y subtotales). No son columnas.
  for (const f of o.filas) fila(f, { bold: !!f._bold, fondo: f._fondo });
  if (o.totales) fila(o.totales, { bold: true, fondo: TOTAL_FONDO });

  if (o.nota) {
    if (y + 22 > bottom) { doc.addPage(); y = M; }
    doc.font('Helvetica-Oblique').fontSize(7).fillColor(GRIS).text(textoImprimible(o.nota), M, y + 7, { width: contentW });
    y = doc.y;
  }

  // Firmas al pie: una línea por cada etiqueta, repartidas al ancho de la hoja.
  if (o.firmas && o.firmas.length) {
    const necesita = 46;
    if (y + necesita > bottom) { doc.addPage(); y = M; }
    const yLinea = y + 34;
    const n = o.firmas.length;
    const hueco = 30;
    const anchoFirma = (contentW - hueco * (n - 1)) / n;
    o.firmas.forEach((f, i) => {
      const x = M + i * (anchoFirma + hueco);
      doc.moveTo(x + 10, yLinea).lineTo(x + anchoFirma - 10, yLinea).strokeColor('#111827').lineWidth(0.5).stroke();
      doc.font('Helvetica').fontSize(8).fillColor('#111827').text(textoImprimible(f), x, yLinea + 4, { width: anchoFirma, align: 'center' });
    });
  }

  /* Pie de cada página: número de página a la derecha y el sello de GDM NEXO
   * centrado. El total se conoce hasta el final gracias a bufferPages.
   *
   * ⚠ LOS MÁRGENES SE ANULAN MIENTRAS SE ESCRIBE. PDFKit con bufferPages tiene
   * un defecto conocido: switchToPage() no reinicia el control del margen
   * inferior, así que un text() por debajo de ese margen —aunque lleve Y
   * explícito y lineBreak:false— dispara addPage() antes de escribir. Sin esto
   * CADA reporte salía con tantas páginas EN BLANCO al final como páginas de
   * contenido tenía: una balanza de dos hojas se imprimía en cuatro. Estaba así
   * desde que existe este archivo; se vio al montar el pie de la casa.
   * (drawPageNumbers, en modules/cfdi/pdf-helpers, ya hacía este mismo truco.) */
  const paginas = doc.bufferedPageRange();   // { start, count }
  for (let i = 0; i < paginas.count; i++) {
    doc.switchToPage(paginas.start + i);
    const margenes = { ...doc.page.margins };
    doc.page.margins = { top: 0, bottom: 0, left: 0, right: 0 };
    doc.font('Helvetica').fontSize(8).fillColor(GRIS)
      .text(`${i + 1}/${paginas.count}`, M, doc.page.height - 26, { width: contentW, align: 'right', lineBreak: false });
    doc.page.margins = margenes;
    /* La marca de la casa va ABAJO en TODAS las hojas. Arriba a la derecha ya
     * no cabe —ése es ahora el sitio del logotipo del cliente— y además en las
     * hojas de continuación la cinta oscura de encabezados empieza en el
     * margen superior, así que un membrete ahí taparía los títulos. */
    pieNexo(doc);
    /* El logotipo del cliente, sólo en la PRIMERA hoja, por lo mismo: de la
     * segunda en adelante arriba va la cinta de encabezados de la tabla. */
    if (i === 0 && logo) {
      logoEmpresaPdf(doc, {
        y: M, x: M, ancho: contentW, anchoMax: ANCHO_MEMBRETE,
        alto: ALTO_LOGO_EMPRESA, logo,
      });
    }
  }

  doc.end();
  return listo;
}
