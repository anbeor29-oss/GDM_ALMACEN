/**
 * La capa de texto de un PDF, leída con **PDFium**.
 *
 * NEXO lee los estados de cuenta con `pdf-parse`, y ése arrastra un pdf.js de
 * 2018 (v1.10.100) que se queda corto en dos casos que sí pasan a diario:
 *
 *   1. **El PDF viene con contraseña.** Banorte manda así los estados de Enlace
 *      Negocios. Ese pdf.js ni siquiera llega al descifrado: truena con
 *      «Illegal character» y ni aunque se le pase la clave la usa. Para
 *      esquivarlo, el cliente vuelve a IMPRIMIR el PDF con una «impresora
 *      digital» —Microsoft Print to PDF—, y eso **lo convierte en una foto**:
 *      el documento llega sin una sola letra y hay que pagar un OCR lento y
 *      aproximado para recuperar lo que ya estaba escrito. PDFium abre el
 *      documento con su clave y entrega el texto intacto.
 *
 *   2. **El PDF es moderno** y ese mismo pdf.js no lo entiende («bad XRef
 *      entry»). Hoy eso se ve idéntico a un escaneado y manda a la persona al
 *      OCR para leer un texto que estaba ahí.
 *
 * PDFium ya estaba en el proyecto (lo usa el OCR para dibujar las páginas), así
 * que esto no suma dependencias: usa lo que ya se paga. Licencia BSD de PDFium,
 * MIT del envoltorio — apto para producto comercial, igual que el resto.
 *
 * NO sustituye a `pdf-parse` en el camino normal: los extractores de cada banco
 * están afinados contra el texto que ÉSE produce, y cambiarlo de golpe movería
 * el piso de todos. Entra sólo donde hoy no hay nada que perder.
 */

/** Lo que PDFium contesta cuando el documento está cifrado y la clave falta o no abre. */
const RX_CLAVE = /password/i;

/**
 * ¿Este error es «falta la contraseña» (o está equivocada)?
 *
 * Importa distinguirlo: un PDF cifrado que se reporta como «no se pudo leer»
 * manda a la persona a buscar un archivo mejor, cuando lo único que faltaba era
 * teclear la clave que ya tiene.
 */
export function pideClave(e: unknown): boolean {
  return RX_CLAVE.test(String((e as any)?.message ?? e ?? ''));
}

/**
 * El texto de un PDF según PDFium. `clave` es la contraseña de apertura, si la
 * pide. Lanza si el documento no abre; `pideClave()` distingue el motivo.
 *
 * Cierra cada página en cuanto la termina: PDFium las deja cargadas hasta que
 * alguien las cierra, y en un estado de varias hojas eso se acumula.
 */
export async function textoConPdfium(
  buffer: Buffer,
  clave?: string,
): Promise<{ texto: string; paginas: number }> {
  const { PDFiumLibrary } = await import('@hyzyla/pdfium');
  const lib = await PDFiumLibrary.init();
  let texto = '';
  let paginas = 0;
  try {
    const doc = await lib.loadDocument(new Uint8Array(buffer), clave);
    try {
      paginas = doc.getPageCount();
      for (let i = 0; i < paginas; i++) {
        const page = doc.getPage(i);
        try {
          texto += page.getText() + '\n';
        } finally {
          try { page.close(); } catch { /* ya cerrada */ }
        }
      }
    } finally {
      try { (doc as any).destroy?.(); } catch { /* opcional */ }
    }
  } finally {
    try { (lib as any).destroy?.(); } catch { /* opcional */ }
  }
  /* PDFium corta renglón con CRLF; el resto del extractor trabaja con \n. */
  return { texto: texto.replace(/\r\n/g, '\n'), paginas };
}
