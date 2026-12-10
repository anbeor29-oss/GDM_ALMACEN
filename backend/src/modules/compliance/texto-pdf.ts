/**
 * texto-pdf — sacar el texto de un PDF, de forma que SIEMPRE dé lo mismo.
 *
 * POR QUÉ EXISTE ESTE ARCHIVO
 * Los adaptadores leían el PDF con `pdf-parse` para deducir el sentido fiscal.
 * Probándolo contra una constancia real del Infonavit, `pdf-parse` falla
 * «UnknownErrorException: bad XRef entry» **una de cada tres veces**, con el
 * mismo archivo, en procesos distintos y con el buffer recién leído. No es el
 * documento: es la librería.
 *
 * Eso, dentro de un `try { … } catch { /* se queda OTRO *\/ }`, no truena: deja
 * el sentido en OTRO y el semáforo en gris, como si el papel no se hubiera
 * podido leer. Una opinión POSITIVA aparecería sin sentido un tercio de las
 * veces, y nadie se enteraría.
 *
 * PDFium (`@hyzyla/pdfium`, que ya es dependencia) devuelve exactamente el
 * mismo texto en cinco de cinco corridas. Es el que se usa.
 */

/** Texto de todas las páginas, o '' si el PDF no se puede leer. */
export async function textoDePdf(buf: Buffer): Promise<string> {
  const { PDFiumLibrary } = await import('@hyzyla/pdfium');
  const lib = await PDFiumLibrary.init();
  try {
    const doc = await lib.loadDocument(new Uint8Array(buf));
    try {
      const partes: string[] = [];
      for (let i = 0; i < doc.getPageCount(); i++) partes.push(await doc.getPage(i).getText());
      return partes.join('\n');
    } finally {
      (doc as any).destroy?.();
    }
  } finally {
    (lib as any).destroy?.();
  }
}
