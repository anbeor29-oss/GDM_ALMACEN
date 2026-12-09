/**
 * pie-nexo — el sello de la casa al pie de TODO reporte.
 *
 * Logo de GDM NEXO en plata y, a su derecha, «Documento emitido por GDM NEXO».
 * Va en todas las páginas, centrado abajo.
 *
 * QUÉ LO LLEVA Y QUÉ NO
 * Lo llevan los REPORTES —lo que alguien descarga para leer o analizar: balanza,
 * estados financieros, cobranza, ventas, inventario, nómina, remesas…— con la
 * leyenda «Documento emitido por GDM NEXO», y los COMPROBANTES —factura en sus
 * seis formatos, nota de crédito y complemento de pago— con «Sistema de GDM
 * NEXO», que es la línea discreta que la factura ya traía desde antes.
 *
 * NO lo llevan los documentos que alguien FIRMA o presenta ante una autoridad
 * —manifiesto PAC, documento de baja—: ahí la marca del software es ruido en el
 * peor sitio. El recibo de nómina detallado lleva la suya en su propio recuadro
 * «Emitido desde», que es donde los recibos la ponen.
 *
 * ARRIBA VA EL CLIENTE, ABAJO VA LA CASA
 * La esquina superior derecha —el sitio del membrete en cualquier papelería— es
 * del LOGOTIPO DE LA EMPRESA que está usando el sistema, no del nuestro: lo pidió
 * el usuario y es lo que se espera de un reporte que el contador le entrega a su
 * cliente. Lo dibuja `logoEmpresaPdf`, y la empresa que no subió logo no ve un
 * hueco: simplemente no hay membrete.
 *
 * GDM NEXO se queda ABAJO, en todas las hojas. Antes alternaba —membrete arriba
 * en la primera, pie en las de continuación— porque arriba no había nadie más;
 * ahora que arriba va el cliente, la marca de la casa tiene un solo sitio y es
 * el mismo en todas las páginas. Los COMPROBANTES no cambian: su línea discreta
 * sigue al pie, en plata.
 *
 * CÓMO SE DIBUJA
 * Con `bufferPages: true` las páginas siguen abiertas al terminar, así que se
 * recorren y se estampa la marca en cada una. Los márgenes se anulan MIENTRAS
 * se escribe: sin eso PDFKit ve que el cursor pasó el margen inferior y crea
 * una página de más —en blanco, con su propio pie— al final de cada reporte.
 */

import { NEXO_LOGO_MARCA_PNG, NEXO_LOGO_MARCA_RATIO } from './nexo-logo-marca.data';

const LEYENDA = 'Documento emitido por GDM NEXO';
const GRIS = '#8a94a6';
/** Azul marino de la casa, el mismo del encabezado de los reportes. */
const MARINO = '#1E3D6E';
/** Negrita y cursiva: PDFKit las pide en el nombre de la fuente, no por opción. */
const FUENTE_MARCA = 'Helvetica-BoldOblique';
const ALTO_LOGO = 16;      // pt
const HUECO = 5;           // pt entre el logo y la leyenda
const DESDE_ABAJO = 30;    // pt desde el borde inferior de la hoja

/**
 * Dibuja el logo + la leyenda, centrados, en la Y que se le diga.
 *
 * Es la pieza que comparten el pie de los reportes y el de los comprobantes
 * —factura en sus seis formatos, nota de crédito y complemento de pago—. Antes
 * cada formato llevaba su propia copia de estas doce líneas; tres copias ya se
 * habían separado entre sí.
 *
 * Los márgenes se anulan MIENTRAS se escribe y se restauran siempre: sin eso
 * PDFKit ve que el cursor pasó el margen inferior y crea una página de más.
 */
export function marcaNexo(doc: any, o: {
  y: number;                 // borde superior del logo
  alto?: number;             // alto del logo en pt
  leyenda?: string;
  color?: string;
  x?: number; ancho?: number; // área donde se centra; por omisión, la hoja
  fuente?: string;           // 'Helvetica-BoldOblique' en reportes; plana en comprobantes
} ): void {
  const margenes = { ...doc.page.margins };
  doc.page.margins = { top: 0, bottom: 0, left: 0, right: 0 };
  try {
    const alto = o.alto ?? ALTO_LOGO;
    const leyenda = o.leyenda ?? LEYENDA;
    const anchoLogo = alto * NEXO_LOGO_MARCA_RATIO;
    doc.font(o.fuente ?? 'Helvetica').fontSize(7.5);
    const anchoTexto = doc.widthOfString(leyenda);
    const zonaX = o.x ?? 0;
    const zonaW = o.ancho ?? doc.page.width;
    const x = zonaX + (zonaW - (anchoLogo + HUECO + anchoTexto)) / 2;

    doc.image(NEXO_LOGO_MARCA_PNG, x, o.y, { width: anchoLogo, height: alto });
    doc.fillColor(o.color ?? GRIS)
      .text(leyenda, x + anchoLogo + HUECO, o.y + alto / 2 - 4, { lineBreak: false });
    doc.fillColor('#000000');
  } catch {
    /* Una marca que no se pudo dibujar NO debe tumbar el documento: el
     * contenido es lo que importa y el usuario ya lo está esperando. */
  } finally {
    doc.page.margins = margenes;
  }
}

/**
 * Escribe una linea centrada en una Y dada SIN que PDFKit invente una pagina.
 *
 * Es el mismo cuidado que marcaNexo: si la Y cae por debajo del margen
 * inferior, un text() normal dispara addPage() antes de escribir y el documento
 * termina con una hoja de mas, en blanco. Pasaba con la leyenda «Este documento
 * es una representacion impresa de un CFDI» en cuanto la factura traia
 * suficientes conceptos para empujarla hasta abajo.
 */
export function lineaAlPie(doc: any, texto: string, o: {
  y: number; x: number; ancho: number; color?: string; tam?: number; negrita?: boolean;
}): void {
  const margenes = { ...doc.page.margins };
  doc.page.margins = { top: 0, bottom: 0, left: 0, right: 0 };
  try {
    doc.font(o.negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(o.tam ?? 7)
      .fillColor(o.color ?? '#6b7280')
      .text(texto, o.x, o.y, { width: o.ancho, align: 'center', lineBreak: false });
    doc.fillColor('#000000');
  } catch {
    /* Una leyenda que no se pudo dibujar no debe tumbar el comprobante. */
  } finally {
    doc.page.margins = margenes;
  }
}

/** Leyenda de los COMPROBANTES (factura, nota de crédito, complemento de pago). */
export const LEYENDA_COMPROBANTE = 'Sistema de GDM NEXO';

/**
 * Estampa el pie en UNA página ya activa. Se usa suelto cuando el documento no
 * guarda sus páginas (sin bufferPages) y hay que llamarlo antes de cada salto.
 */
export function pieNexo(doc: any): void {
  marcaNexo(doc, { y: doc.page.height - DESDE_ABAJO, color: MARINO, fuente: FUENTE_MARCA });
}

/**
 * El MEMBRETE: logo arriba y la leyenda debajo, pegados a la orilla DERECHA del
 * área que se le dé. Es la versión de arriba de la marca, la misma que llevan
 * los Excel desde que dejó de ser un pie.
 *
 * Quien lo llame tiene que haberle hecho sitio: el encabezado del reporte debe
 * recortar su ancho, o el nombre de una empresa larga se mete por debajo del
 * logo. Por eso no se dibuja solo —no hay forma de saber desde aquí qué hay
 * escrito arriba—.
 */
export function membreteNexo(doc: any, o: {
  y: number; x: number; ancho: number; alto?: number; leyenda?: string; color?: string;
}): void {
  const margenes = { ...doc.page.margins };
  doc.page.margins = { top: 0, bottom: 0, left: 0, right: 0 };
  try {
    const alto = o.alto ?? ALTO_LOGO;
    const leyenda = o.leyenda ?? LEYENDA;
    const anchoLogo = alto * NEXO_LOGO_MARCA_RATIO;
    doc.font(FUENTE_MARCA).fontSize(7.5);
    const anchoTexto = doc.widthOfString(leyenda);
    const derecha = o.x + o.ancho;

    // El logo va centrado sobre la leyenda; la leyenda termina en la orilla.
    doc.image(NEXO_LOGO_MARCA_PNG, derecha - anchoTexto / 2 - anchoLogo / 2, o.y,
      { width: anchoLogo, height: alto });
    doc.fillColor(o.color ?? MARINO)
      .text(leyenda, derecha - anchoTexto, o.y + alto + 2, { lineBreak: false });
    doc.fillColor('#000000');
  } catch {
    /* Igual que el pie: una marca que no se pudo dibujar no tumba el documento. */
  } finally {
    doc.page.margins = margenes;
  }
}

/**
 * El MEMBRETE DEL CLIENTE: su logotipo pegado a la orilla derecha del área que
 * se le dé, centrado verticalmente en el alto disponible.
 *
 * Es el reemplazo de `membreteNexo` en los reportes. Dos cuidados:
 *
 *  · **No se deforma.** El ancho sale del alto por la proporción real de la
 *    imagen, y si con eso se pasa del tope, manda el tope y el alto se
 *    recalcula. Un logo apaisado y uno cuadrado caben los dos.
 *  · **No tumba el reporte.** Si la imagen no se puede dibujar, no pasa nada:
 *    el reporte sale sin membrete. Nadie pierde una balanza por un PNG roto.
 *
 * `ancho` y `anchoMax` son DOS cosas distintas y confundirlas se ve feo:
 *
 *  · `ancho` es el ÁREA contra cuya orilla derecha se pega —normalmente el
 *    ancho útil de la hoja—;
 *  · `anchoMax` es lo más que puede MEDIR el logotipo, o sea el hueco que el
 *    encabezado le dejó. Sin él, un logo muy apaisado se extiende hacia la
 *    izquierda hasta montarse sobre el título.
 *
 * Pasar el hueco en `ancho` deja el logo pegado a la orilla derecha DEL HUECO
 * —a 120 pt del margen izquierdo—, es decir encima del título. Es el error que
 * se vio al mirar la primera hoja impresa; no lo delata ninguna prueba de
 * texto, porque el PDF sale perfecto salvo por dónde cae la imagen.
 */
export function logoEmpresaPdf(doc: any, o: {
  y: number; x: number; ancho: number; alto: number; anchoMax?: number;
  logo: { buffer: Buffer; ratio: number };
}): void {
  const margenes = { ...doc.page.margins };
  doc.page.margins = { top: 0, bottom: 0, left: 0, right: 0 };
  try {
    const tope = Math.min(o.anchoMax ?? o.ancho, o.ancho);
    let alto = o.alto;
    let ancho = alto * o.logo.ratio;
    if (ancho > tope) { ancho = tope; alto = ancho / o.logo.ratio; }

    const x = o.x + o.ancho - ancho;          // pegado a la orilla derecha
    const y = o.y + (o.alto - alto) / 2;      // centrado en el alto disponible
    doc.image(o.logo.buffer, x, y, { width: ancho, height: alto });
  } catch {
    /* Igual que la marca de la casa: un logo que no se pudo dibujar no tumba
     * el documento. El contenido es lo que el usuario está esperando. */
  } finally {
    doc.page.margins = margenes;
  }
}

/**
 * Estampa el pie en TODAS las páginas del documento. Es la forma normal de
 * usarlo: se llama una sola vez, justo antes de `doc.end()`, en un documento
 * creado con `bufferPages: true`.
 */
export function pieNexoEnTodasLasPaginas(doc: any): void {
  try {
    const paginas = doc.bufferedPageRange();          // { start, count }
    for (let i = 0; i < paginas.count; i++) {
      doc.switchToPage(paginas.start + i);
      pieNexo(doc);
    }
  } catch {
    /* Sin bufferPages no hay páginas que recorrer; se omite en silencio. */
  }
}
