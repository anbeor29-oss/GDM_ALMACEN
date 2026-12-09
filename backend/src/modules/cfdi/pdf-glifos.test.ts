/**
 * NINGÚN SIGNO RARO EN EL PAPEL DE LA FACTURA.
 *
 * Helvetica —la fuente de serie de PDFKit— sólo sabe escribir la tabla
 * WinAnsi. Un signo que no esté ahí no truena: sale OTRO glifo. El menos
 * matemático «−» (U+2212) se imprime como una comilla doble.
 *
 * Ya había pasado en los reportes («(−) Subsidio» salía «(") Subsidio», ver
 * utils/reporte-pdf.ts) y volvió a pasar hoy en la factura: el renglón de
 * «Descuento» del total se imprimía con una comilla. Nadie lo vio en dos años
 * porque el descuento siempre valía cero; el día que empezó a traer importe,
 * apareció en el papel.
 *
 * Esta prueba mira el TEXTO QUE SE IMPRIME —no los comentarios— de los seis
 * formatos de factura y del recibo de nómina, y exige que no lleve ninguno de
 * esos signos. Se cacha al escribir el código, no al mirar un PDF.
 */
import fs from 'fs';
import path from 'path';

/** Fuera comentarios: ahí el signo bonito es bienvenido. */
function soloCodigo(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')   // bloque
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1'); // línea (sin tocar las http://)
}

/** Lo que Helvetica NO sabe escribir y se cuela a menudo. */
const PROHIBIDOS: Array<[string, string]> = [
  ['−', 'menos matemático U+2212 (sale como comilla doble)'],
  ['≤', '≤'], ['≥', '≥'], ['≈', '≈'], ['≠', '≠'],
  ['→', '→'], ['←', '←'],
  ['✓', '✓'], ['✔', '✔'], ['✗', '✗'], ['✘', '✘'],
];

const ARCHIVOS = [
  'pdf.service.ts',          // esmeralda y carbón
  'pdf-lineal.ts',
  'pdf-bandas.ts',
  'pdf-farsystems.ts',
  'pdf-gncys.ts',
  'pdf-credit-note.service.ts',
  'pdf-payment.service.ts',
];

describe('los formatos de factura no imprimen signos que Helvetica no tiene', () => {
  for (const archivo of ARCHIVOS) {
    const ruta = path.join(__dirname, archivo);
    if (!fs.existsSync(ruta)) continue;

    it(`${archivo} está limpio`, () => {
      const codigo = soloCodigo(fs.readFileSync(ruta, 'utf8'));
      const encontrados: string[] = [];
      for (const [signo, nombre] of PROHIBIDOS) {
        if (!codigo.includes(signo)) continue;
        // El renglón, para que el que lo rompa sepa dónde.
        const n = codigo.split('\n').findIndex((l) => l.includes(signo)) + 1;
        encontrados.push(`${nombre} en el renglón ~${n}`);
      }
      expect(encontrados).toEqual([]);
    });
  }
});
