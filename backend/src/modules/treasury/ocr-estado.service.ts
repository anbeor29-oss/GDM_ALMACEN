/**
 * OCR de estados de cuenta ESCANEADOS (documento §4.4).
 *
 * El runtime de Render NO tiene Tesseract ni Python nativos, así que todo es **puro
 * WASM / JS con licencia permisiva** (apto para un producto comercial):
 *   · `@hyzyla/pdfium` (MIT · PDFium) → renderiza cada página del PDF a un bitmap RGBA.
 *   · `pngjs` (MIT) → empaqueta el bitmap como PNG para el OCR.
 *   · `tesseract.js` (Apache-2.0) → reconoce el texto (español + inglés).
 * (Se evitó `mupdf` a propósito: es AGPL-3.0 y en un SaaS obligaría a liberar el código.)
 *
 * Es LENTO y pesado (segundos por página), así que va **apagado por defecto**: se
 * enciende con `ENABLE_OCR=true` en el servidor, igual que los demás motores que
 * actúan. El texto que produce es REAL (no el mojibake de HSBC), así que pasa por el
 * extractor normal; como el OCR puede equivocarse, el resultado se marca para REVISIÓN
 * y el cuadre de saldos es la red que delata una cifra mal leída.
 */
import os from 'os';
import logger from '../../middleware/logger';
import { banderaEncendida } from '../../utils/env-flag';

// Tope de páginas (un estado de cuenta rara vez pasa de ~12; evita que un PDF enorme
// amarre el proceso). Escala 2× = mejor lectura sin disparar la memoria.
const MAX_PAGINAS = Math.min(30, Math.max(1, Number(process.env.OCR_MAX_PAGINAS) || 12));
const ESCALA = Math.min(4, Math.max(1, Number(process.env.OCR_ESCALA) || 2));
const IDIOMAS = process.env.OCR_IDIOMAS || 'spa+eng';

/* DÓNDE guarda tesseract los diccionarios que se baja (≈8 MB entre spa y eng).
 *
 * Por omisión los escribe en el DIRECTORIO DE TRABAJO, y eso se vio en la
 * primera prueba: aparecieron `eng.traineddata` y `spa.traineddata` sueltos
 * dentro de `backend/`, a un `git add .` de entrar al repositorio. En Render es
 * peor: el disco es efímero, así que cada arranque frío volvería a bajarlos,
 * y si la carpeta no fuera escribible el OCR tronaría por una razón que no
 * tiene nada que ver con el OCR. Van al temporal del sistema. */
const CACHE_DIR = process.env.OCR_CACHE_DIR || os.tmpdir();

/** ¿Está encendido el OCR? (ENABLE_OCR=true). Apagado, los escaneados se rechazan igual. */
export function ocrHabilitado(): boolean {
  return banderaEncendida(process.env.ENABLE_OCR);
}

/**
 * Convierte un PDF escaneado (imagen) a TEXTO por OCR, página por página. Lanza si algo
 * falla; el llamador decide el respaldo (seguir mostrando «escaneado»). No cachea el
 * worker de tesseract entre llamadas a propósito: una carga de estado de cuenta es
 * esporádica y mantener el worker vivo gastaría memoria en Render.
 *
 * `clave` es la contraseña de apertura del PDF, cuando la pide (Banorte manda así
 * los estados de Enlace Negocios). Sin ella PDFium ni siquiera abre el documento.
 */
export async function ocrPdf(
  buffer: Buffer,
  clave?: string,
): Promise<{ texto: string; paginas: number; totalPaginas: number }> {
  const t0 = Date.now();
  const { PDFiumLibrary } = await import('@hyzyla/pdfium');
  const { PNG } = (await import('pngjs')) as any;   // pngjs no trae tipos; se usa como any
  const { createWorker } = await import('tesseract.js');

  const lib = await PDFiumLibrary.init();
  let worker: any = null;
  let texto = '';
  let paginas = 0;
  /* Las que TRAE el PDF, no las que alcanzamos a leer. El llamador necesita las
   * dos para poder avisar que el texto quedó incompleto por el tope. */
  let totalPaginas = 0;
  try {
    const doc = await lib.loadDocument(new Uint8Array(buffer), clave);
    totalPaginas = doc.getPageCount();
    const total = Math.min(totalPaginas, MAX_PAGINAS);
    if (total === 0) return { texto: '', paginas: 0, totalPaginas };

    worker = await createWorker(IDIOMAS, undefined, { cachePath: CACHE_DIR });
    for (let i = 0; i < total; i++) {
      const page = doc.getPage(i);
      try {
        const render = await page.render({ scale: ESCALA, colorSpace: 'RGBA' });
        const png = new PNG({ width: render.width, height: render.height });
        png.data = Buffer.from(render.data);
        const pngBuf = PNG.sync.write(png);
        const { data } = await worker.recognize(pngBuf);
        texto += (data?.text || '') + '\n';
        paginas++;
      } finally {
        /* PDFium deja la página CARGADA hasta que alguien la cierra. Sin esto,
         * un estado de 12 hojas conserva las 12 en memoria —cada una con su
         * mapa de bits a escala 2— mientras el OCR avanza, y en una instancia
         * chica eso se traduce en que el proceso muere a media carga y el
         * navegador recibe un 502 sin explicación. */
        try { page.close(); } catch { /* ya cerrada */ }
      }
    }
    try { (doc as any).destroy?.(); } catch { /* opcional */ }
  } finally {
    try { await worker?.terminate(); } catch { /* ya terminado */ }
    try { (lib as any).destroy?.(); } catch { /* opcional */ }
  }
  logger.info(
    `[ocr] ${paginas} de ${totalPaginas} página(s) reconocidas en ` +
    `${((Date.now() - t0) / 1000).toFixed(1)}s` +
    (totalPaginas > paginas ? ` — TOPE ${MAX_PAGINAS}, el texto queda incompleto` : ''),
  );
  return { texto, paginas, totalPaginas };
}
