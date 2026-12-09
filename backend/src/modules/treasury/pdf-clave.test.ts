/**
 * EL PDF QUE VIENE CON CONTRASEÑA, Y EL MES QUE EL OCR LEE CON DÍGITOS.
 *
 * El caso real que destapó las dos cosas: un estado de cuenta de Banorte Enlace
 * Negocios. Banorte lo manda protegido con clave; como NEXO no sabía pedirla, se
 * volvió costumbre quitarle la protección **reimprimiéndolo** con «Microsoft
 * Print to PDF». Eso no desprotege nada: convierte el documento en CINCO FOTOS.
 * El texto exacto que el banco había escrito se tira a la basura y después hay
 * que pagar un OCR lento para adivinarlo. El archivo que llegó lo confesaba en
 * su propia ficha: `Producer: Microsoft: Print To PDF`, 0 caracteres de texto.
 *
 * Y cuando el OCR por fin corría, el estado NO CUADRABA por 931.25, sin decir
 * por qué: tesseract había leído «03-NOV-26» como «03-N0V-26» —la O como un
 * cero— en dos renglones, esos dos dejaban de parecer fechas, dejaban de ser el
 * principio de un movimiento y se pegaban como descripción del anterior. Se
 * perdieron un depósito de 30,000.00 y un cargo de 931.25.
 *
 * Aquí se prueban las dos reparaciones. Los PDF se arman al vuelo con pdfkit y
 * con datos INVENTADOS: el estado de cuenta de un cliente no entra al repositorio.
 */
import PDFDocument from 'pdfkit';
import { textoDePdf, repararFechasOcr } from './extractor-movimientos.service';
import { pideClave, textoConPdfium } from './pdf-texto.service';

jest.setTimeout(60_000);

const CLAVE = 'MIVE800101';

/** Un PDF chico con renglones de estado de cuenta; cifrado si se le da clave. */
function armarPdf(clave?: string): Promise<Buffer> {
  return new Promise((resolve) => {
    const doc = new PDFDocument({
      size: 'LETTER',
      ...(clave ? { userPassword: clave, ownerPassword: clave } : {}),
    });
    const trozos: Buffer[] = [];
    doc.on('data', (c: Buffer) => trozos.push(c));
    doc.on('end', () => resolve(Buffer.concat(trozos)));
    doc.fontSize(10);
    doc.text('ESTADO DE CUENTA / ENLACE NEGOCIOS');
    doc.text('31-OCT-26 SALDO ANTERIOR 1,000.00');
    doc.text('03-NOV-26 SPEI RECIBIDO 5,000.00 6,000.00');
    doc.text('17-NOV-26 CARGO COBRANZA DOMICILIADA 250.00 5,750.00');
    doc.end();
  });
}

describe('el mes que el OCR leyó con dígitos', () => {
  it('«03-N0V-26» se repara a «03-NOV-26»', () => {
    const r = repararFechasOcr('03-N0V-26 SPEI RECIBIDO 30,000.00');
    expect(r.texto).toContain('03-NOV-26');
    expect(r.reparadas).toBe(1);
  });

  it('también «31-0CT-26», que es donde va el saldo anterior', () => {
    const r = repararFechasOcr('31-0CT-26 SALDO ANTERIOR 3,579.42');
    expect(r.texto).toContain('31-OCT-26');
    expect(r.reparadas).toBe(1);
  });

  it('repara los renglones del estado real que se perdían (los dos)', () => {
    const ocr = [
      '31-0CT-26 SALDO ANTERIOR 3,579.42',
      '03-N0V-26 B85131315020773 SPEI RECIBIDO 30,000.00 33,579.42',
      '03-NOV-26 COMPRA ORDEN DE PAGO SPEI 3,579.42 30,000.00',
      '17-N0V-26 CARGO COBRANZA DOMICILIADA 931.25 2,161.09',
    ].join('\n');
    const r = repararFechasOcr(ocr);
    expect(r.reparadas).toBe(3);
    expect(r.texto).not.toMatch(/N0V|0CT/);
  });

  it('NO toca una fecha que ya estaba bien', () => {
    const r = repararFechasOcr('05-NOV-26 PAGO DE IVA 926.65');
    expect(r.reparadas).toBe(0);
    expect(r.texto).toBe('05-NOV-26 PAGO DE IVA 926.65');
  });

  it('NO inventa un mes donde no lo hay: «03-X9Z-26» se queda igual', () => {
    const r = repararFechasOcr('03-X9Z-26 ALGO 100.00');
    expect(r.reparadas).toBe(0);
    expect(r.texto).toBe('03-X9Z-26 ALGO 100.00');
  });

  it('NO cambia dígitos fuera del mes de una fecha: los importes son sagrados', () => {
    /* Lo único que se toca es el bloque del mes. Un 0 en una cifra, en una
     * referencia o en una CLABE se queda donde está. */
    const linea = 'REF:0V10000468025800014390029500001092680108 IMPORTE 1,050.00 CLABE 072010013222963370';
    const r = repararFechasOcr(linea);
    expect(r.texto).toBe(linea);
    expect(r.reparadas).toBe(0);
  });

  it('no se come el día ni el año al reparar', () => {
    const r = repararFechasOcr('03-N0V-2026 ALGO');
    expect(r.texto).toBe('03-NOV-2026 ALGO');
  });
});

describe('un PDF protegido con contraseña', () => {
  it('sin la clave, se pide: NO se reporta como ilegible ni como foto', async () => {
    const pdf = await armarPdf(CLAVE);
    const r = await textoDePdf(pdf);
    expect(r.utilizable).toBe(false);
    expect(r.requiereClave).toBe(true);
    expect(r.escaneado).toBeUndefined();
    expect(r.motivo).toMatch(/contraseña/i);
  });

  it('el aviso desaconseja el atajo que rompe el archivo (reimprimirlo)', async () => {
    const pdf = await armarPdf(CLAVE);
    const r = await textoDePdf(pdf);
    expect(r.motivo).toMatch(/imprim/i);
  });

  it('CON la clave se lee el texto original, exacto y sin OCR', async () => {
    const pdf = await armarPdf(CLAVE);
    const r = await textoDePdf(pdf, { clave: CLAVE });
    expect(r.utilizable).toBe(true);
    expect(r.texto).toContain('03-NOV-26 SPEI RECIBIDO 5,000.00 6,000.00');
    expect(r.texto).toContain('17-NOV-26 CARGO COBRANZA DOMICILIADA 250.00 5,750.00');
    expect(r.motivo).toMatch(/sin OCR/i);
  });

  it('con la clave EQUIVOCADA lo dice, y vuelve a pedirla', async () => {
    const pdf = await armarPdf(CLAVE);
    const r = await textoDePdf(pdf, { clave: 'nopes' });
    expect(r.utilizable).toBe(false);
    expect(r.requiereClave).toBe(true);
    expect(r.motivo).toMatch(/no abre/i);
  });

  it('la contraseña NUNCA viaja de regreso en la respuesta', async () => {
    const pdf = await armarPdf(CLAVE);
    const r = await textoDePdf(pdf, { clave: CLAVE });
    expect(JSON.stringify(r)).not.toContain(CLAVE);
  });
});

describe('PDFium como segundo lector', () => {
  it('rescata un PDF con texto que el pdf.js viejo de pdf-parse no abre', async () => {
    /* pdf-parse arrastra pdf.js v1.10.100 (2018) y con estos PDF truena con
     * «bad XRef entry». Antes eso se contestaba como «está escaneado» y mandaba
     * al OCR a adivinar un texto que estaba ahí, intacto. */
    const pdf = await armarPdf();
    const r = await textoDePdf(pdf);
    expect(r.utilizable).toBe(true);
    expect(r.texto).toContain('31-OCT-26 SALDO ANTERIOR 1,000.00');
  });

  it('entrega los renglones separados, no todo en una línea', async () => {
    const pdf = await armarPdf();
    const r = await textoConPdfium(pdf);
    const lineas = r.texto.split('\n').filter((l) => l.trim());
    expect(lineas.length).toBeGreaterThanOrEqual(4);
    expect(r.paginas).toBe(1);
  });

  it('no deja retornos de carro sueltos del lado de PDFium', async () => {
    const pdf = await armarPdf();
    const r = await textoConPdfium(pdf);
    expect(r.texto).not.toContain('\r');
  });

  it('`pideClave` distingue el error de cifrado de cualquier otro', () => {
    expect(pideClave(new Error('Password required or incorrect password'))).toBe(true);
    expect(pideClave(new Error('bad XRef entry'))).toBe(false);
    expect(pideClave(undefined)).toBe(false);
  });
});
