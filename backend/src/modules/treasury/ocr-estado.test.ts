/**
 * El OCR de estados de cuenta ESCANEADOS: cuándo corre y qué dice cuando no.
 *
 * El caso real: el usuario sube la foto de un estado de cuenta de Banorte y la
 * pantalla le contesta «Activa el OCR en el servidor (ENABLE_OCR)». Ese mensaje
 * manda a la única persona que no puede resolverlo —quien está frente a la
 * pantalla, no frente al panel de Render— a buscar un interruptor que no
 * alcanza. Es ERRORES #107 otra vez, con otro disfraz.
 *
 * Lo que se prueba aquí NO es el reconocimiento (eso es tesseract y se verificó
 * aparte contra un PDF escaneado de mentiras: 1 página, 2.8 s, las seis cifras
 * correctas). Lo que se prueba es la DECISIÓN alrededor del OCR, que es donde
 * estaba el daño:
 *   · que corra cuando quien sube el archivo lo pide, sin tocar el servidor;
 *   · que el mensaje de «escaneado» ya no mande a nadie a Render;
 *   · que un OCR que TRUENA no se disfrace de OCR apagado;
 *   · que un PDF con más hojas que el tope avise que el texto quedó incompleto.
 *
 * `pdf-parse` se simula devolviendo texto vacío: eso es, exactamente, un PDF
 * escaneado.
 */
jest.mock('pdf-parse', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('./ocr-estado.service', () => ({
  __esModule: true,
  ocrHabilitado: jest.fn(() => false),
  ocrPdf: jest.fn(),
}));
/* El segundo lector (PDFium) también se simula, y falla. Es lo que pasa de
 * verdad aquí: un PDF escaneado no tiene texto que PDFium pueda rescatar. Se
 * simula para que estas pruebas no levanten el WASM en cada caso —y para dejar
 * dicho que un fallo suyo NO debe desviar el camino del OCR. */
jest.mock('./pdf-texto.service', () => ({
  __esModule: true,
  pideClave: jest.fn(() => false),
  textoConPdfium: jest.fn(async () => ({ texto: '', paginas: 0 })),
}));

import pdfParse from 'pdf-parse';
import { ocrHabilitado, ocrPdf } from './ocr-estado.service';
import { textoDePdf } from './extractor-movimientos.service';

const leerPdf = pdfParse as unknown as jest.Mock;
const encendido = ocrHabilitado as unknown as jest.Mock;
const reconocer = ocrPdf as unknown as jest.Mock;

const PDF = Buffer.from('%PDF-1.4 da igual: pdf-parse está simulado');

beforeEach(() => {
  jest.clearAllMocks();
  leerPdf.mockResolvedValue({ text: '' });   // sin capa de texto = escaneado
  encendido.mockReturnValue(false);
});

describe('un PDF escaneado, sin que nadie pida OCR', () => {
  it('se rechaza marcando `escaneado` para que la pantalla ofrezca el botón', async () => {
    const r = await textoDePdf(PDF);
    expect(r.utilizable).toBe(false);
    expect(r.escaneado).toBe(true);
  });

  it('NO corre el OCR: es caro y nadie lo pidió', async () => {
    await textoDePdf(PDF);
    expect(reconocer).not.toHaveBeenCalled();
  });

  it('el mensaje ya NO manda a encender una variable en el servidor', async () => {
    const r = await textoDePdf(PDF);
    expect(r.motivo).not.toMatch(/ENABLE_OCR/i);
    expect(r.motivo).not.toMatch(/en el servidor/i);
  });

  it('el mensaje ofrece el OCR aquí mismo y dice que tarda', async () => {
    const r = await textoDePdf(PDF);
    expect(r.motivo).toMatch(/OCR aquí mismo/i);
    expect(r.motivo).toMatch(/tarda/i);
  });
});

describe('cuando quien sube el archivo SÍ pide el OCR', () => {
  it('lo corre aunque el servidor lo traiga apagado', async () => {
    reconocer.mockResolvedValue({ texto: 'SALDO INICIAL 1,000.00', paginas: 1, totalPaginas: 1 });
    const r = await textoDePdf(PDF, { permitirOcr: true });
    expect(reconocer).toHaveBeenCalledTimes(1);
    expect(r.utilizable).toBe(true);
    expect(r.texto).toContain('SALDO INICIAL');
  });

  it('avisa que hay que cotejar las cifras: el OCR no es exacto', async () => {
    reconocer.mockResolvedValue({ texto: 'algo', paginas: 3, totalPaginas: 3 });
    const r = await textoDePdf(PDF, { permitirOcr: true });
    expect(r.motivo).toMatch(/REVISA/);
    expect(r.motivo).toContain('3 página(s)');
  });

  it('si el PDF traía más hojas que el tope, DICE que falta texto', async () => {
    /* Callarlo entrega un estado al que le faltan movimientos, y lo único que
     * lo delataría es el cuadre de saldos, mucho después. */
    reconocer.mockResolvedValue({ texto: 'algo', paginas: 12, totalPaginas: 20 });
    const r = await textoDePdf(PDF, { permitirOcr: true });
    expect(r.motivo).toMatch(/FALTAN 8 página\(s\)/);
    expect(r.motivo).toMatch(/INCOMPLETO/);
  });

  it('no inventa un faltante cuando se leyeron todas', async () => {
    reconocer.mockResolvedValue({ texto: 'algo', paginas: 4, totalPaginas: 4 });
    const r = await textoDePdf(PDF, { permitirOcr: true });
    expect(r.motivo).not.toMatch(/FALTAN/);
  });

  it('si el OCR no reconoció nada, lo dice sin culpar al interruptor', async () => {
    reconocer.mockResolvedValue({ texto: '   ', paginas: 2, totalPaginas: 2 });
    const r = await textoDePdf(PDF, { permitirOcr: true });
    expect(r.utilizable).toBe(false);
    expect(r.escaneado).toBe(true);
    expect(r.motivo).toMatch(/no reconoció texto/i);
    expect(r.motivo).not.toMatch(/ENABLE_OCR/i);
  });

  it('si el OCR TRUENA, el motivo real sale a la luz', async () => {
    /* Antes el catch se tragaba la excepción y un OCR sin memoria se veía
     * idéntico a un OCR apagado. */
    reconocer.mockRejectedValue(new Error('WASM memory allocation failed'));
    const r = await textoDePdf(PDF, { permitirOcr: true });
    expect(r.utilizable).toBe(false);
    expect(r.motivo).toMatch(/El OCR falló/);
    expect(r.motivo).toContain('WASM memory allocation failed');
  });
});

describe('ENABLE_OCR sigue sirviendo como «siempre sí»', () => {
  it('con el servidor encendido corre sin que nadie lo pida en la subida', async () => {
    encendido.mockReturnValue(true);
    reconocer.mockResolvedValue({ texto: 'texto', paginas: 1, totalPaginas: 1 });
    const r = await textoDePdf(PDF);
    expect(reconocer).toHaveBeenCalledTimes(1);
    expect(r.utilizable).toBe(true);
  });
});

describe('un PDF que SÍ trae texto', () => {
  it('ni se asoma al OCR', async () => {
    leerPdf.mockResolvedValue({ text: '01-NOV-26 DEPOSITO 1,000.00' });
    const r = await textoDePdf(PDF, { permitirOcr: true });
    expect(reconocer).not.toHaveBeenCalled();
    expect(r.utilizable).toBe(true);
    expect(r.escaneado).toBeUndefined();
  });
});

describe('un PDF que ni pdf-parse puede abrir', () => {
  it('no se marca como escaneado: es otro problema y otra salida', async () => {
    leerPdf.mockRejectedValue(new Error('archivo corrupto'));
    const r = await textoDePdf(PDF);
    expect(r.utilizable).toBe(false);
    expect(r.escaneado).toBeUndefined();
    expect(r.motivo).toContain('archivo corrupto');
  });

  it('tampoco ese mensaje habla de variables del servidor', async () => {
    leerPdf.mockRejectedValue(new Error('archivo corrupto'));
    const r = await textoDePdf(PDF);
    expect(r.motivo).not.toMatch(/ENABLE_OCR|no tiene OCR/i);
  });
});
