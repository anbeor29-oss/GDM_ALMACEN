/**
 * El membrete del CLIENTE y el pie de la CASA en los PDF.
 *
 * La regla que pidió el usuario es de una línea —«arriba a la derecha el logo
 * de la empresa, abajo lo de documento emitido por GDM NEXO»— y por eso mismo
 * conviene amarrarla: es de las cosas que se rompen sin que nadie se dé cuenta
 * hasta que un cliente abre el reporte y ve el logo deformado, encima de una
 * cifra, o la marca de la casa sólo en la primera hoja.
 *
 * Lo que se prueba:
 *  · la geometría del membrete, que es donde está el riesgo real: pegado a la
 *    orilla derecha, sin deformarse, y sin salirse del hueco que le dieron;
 *  · que el pie salga en TODAS las páginas, leyendo el PDF terminado —no el
 *    código— con el mismo lector que usa tesorería;
 *  · que el logotipo del cliente viaje DENTRO del archivo cuando la empresa
 *    tiene uno, y que la que no tiene saque el reporte igual.
 */

/* El logo se trae de la base; aquí se finge para no necesitarla. `con-logo`
 * tiene; cualquier otra empresa, no. */
jest.mock('./logo-empresa', () => ({
  __esModule: true,
  logoDeEmpresa: jest.fn(async (id?: string | null) =>
    id === 'con-logo' ? { buffer: (global as any).__LOGO_PRUEBA__, ratio: 2 } : null),
}));

import { logoEmpresaPdf } from './pie-nexo';
import { reporteTablaPdf } from './reporte-pdf';
import { textoConPdfium } from '../modules/treasury/pdf-texto.service';

/** JPEG mínimo de 2×1, inventado para la prueba: lo que importa es que viaje. */
const LOGO = Buffer.from(
  '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0a'
  + 'HBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAIBAREA/8QAFAABAAAAAAAA'
  + 'AAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==',
  'base64',
);
(global as any).__LOGO_PRUEBA__ = LOGO;

const LEYENDA = 'Documento emitido por GDM NEXO';

/** Un `doc` de mentira que sólo apunta dónde le pidieron dibujar la imagen. */
function docFalso() {
  const dibujos: Array<{ x: number; y: number; ancho: number; alto: number }> = [];
  return {
    dibujos,
    page: { margins: { top: 1, bottom: 2, left: 3, right: 4 }, width: 612, height: 792 },
    image(_b: Buffer, x: number, y: number, o: any) {
      dibujos.push({ x, y, ancho: o.width, alto: o.height });
    },
  };
}

describe('la geometría del membrete', () => {
  it('se pega a la orilla DERECHA del hueco', () => {
    const doc: any = docFalso();
    logoEmpresaPdf(doc, { y: 36, x: 36, ancho: 120, alto: 34, logo: { buffer: LOGO, ratio: 1 } });
    const d = doc.dibujos[0];
    expect(d.ancho).toBe(34);                    // cuadrado: ancho = alto
    expect(d.x + d.ancho).toBe(36 + 120);        // su borde derecho toca la orilla
  });

  it('no se deforma: el ancho sale del alto por la proporción real', () => {
    const doc: any = docFalso();
    logoEmpresaPdf(doc, { y: 0, x: 0, ancho: 500, alto: 30, logo: { buffer: LOGO, ratio: 3 } });
    const d = doc.dibujos[0];
    expect(d.ancho / d.alto).toBeCloseTo(3, 5);
  });

  it('un logo muy apaisado NO se sale del hueco: manda el tope', () => {
    const doc: any = docFalso();
    logoEmpresaPdf(doc, { y: 0, x: 0, ancho: 120, alto: 34, logo: { buffer: LOGO, ratio: 10 } });
    const d = doc.dibujos[0];
    expect(d.ancho).toBe(120);
    expect(d.alto).toBe(12);
    expect(d.ancho / d.alto).toBeCloseTo(10, 5);  // sigue sin deformarse
  });

  it('`anchoMax` limita lo que MIDE el logo sin moverlo de la orilla', () => {
    /* Los dos anchos hacen cosas distintas y confundirlos deja el logotipo
     * encima del título: `ancho` es el área contra la que se alinea, `anchoMax`
     * es el hueco que el encabezado le dejó. */
    const doc: any = docFalso();
    logoEmpresaPdf(doc, {
      y: 0, x: 36, ancho: 740, anchoMax: 120, alto: 46, logo: { buffer: LOGO, ratio: 6 },
    });
    const d = doc.dibujos[0];
    expect(d.ancho).toBe(120);                   // no se pasa del hueco
    expect(d.x + d.ancho).toBe(36 + 740);        // pero sigue pegado a la orilla
  });

  it('se centra en el alto disponible en vez de colgar de arriba', () => {
    const doc: any = docFalso();
    logoEmpresaPdf(doc, { y: 36, x: 0, ancho: 120, alto: 34, logo: { buffer: LOGO, ratio: 10 } });
    expect(doc.dibujos[0].y).toBe(36 + (34 - 12) / 2);
  });

  it('devuelve los márgenes como estaban: si no, PDFKit inventa una página', () => {
    const doc: any = docFalso();
    logoEmpresaPdf(doc, { y: 0, x: 0, ancho: 120, alto: 34, logo: { buffer: LOGO, ratio: 1 } });
    expect(doc.page.margins).toEqual({ top: 1, bottom: 2, left: 3, right: 4 });
  });

  it('una imagen que no se puede dibujar NO tumba el reporte', () => {
    const doc: any = docFalso();
    doc.image = () => { throw new Error('PNG corrupto'); };
    expect(() => logoEmpresaPdf(doc, {
      y: 0, x: 0, ancho: 120, alto: 34, logo: { buffer: LOGO, ratio: 1 },
    })).not.toThrow();
    expect(doc.page.margins).toEqual({ top: 1, bottom: 2, left: 3, right: 4 });
  });
});

/* ── El PDF terminado ───────────────────────────────────────────────────── */

const columnas = [
  { titulo: 'Concepto', clave: 'c', ancho: 6 },
  { titulo: 'Importe', clave: 'i', ancho: 2, pesos: true },
];
/** Filas de sobra para que el reporte pase de una hoja. */
const muchasFilas = Array.from({ length: 120 }, (_, n) => ({ c: `Renglon ${n + 1}`, i: 100 }));

const base = {
  titulo: 'Reporte de prueba', empresa: 'EMPRESA DE PRUEBA SA DE CV', rfc: 'XAXX010101000',
  columnas, filas: muchasFilas,
};

describe('el pie de la casa', () => {
  it('sale en TODAS las páginas, no sólo en la primera', async () => {
    const pdf = await reporteTablaPdf({ ...base, empresaId: 'con-logo' });
    const { texto, paginas } = await textoConPdfium(pdf);
    expect(paginas).toBeGreaterThan(1);
    const veces = texto.split(LEYENDA).length - 1;
    expect(veces).toBe(paginas);
  });

  it('dice «Documento emitido por GDM NEXO», no «Reporte»', async () => {
    const pdf = await reporteTablaPdf({ ...base, filas: [{ c: 'Uno', i: 1 }] });
    const { texto } = await textoConPdfium(pdf);
    expect(texto).toContain(LEYENDA);
    expect(texto).not.toContain('Reporte emitido por GDM NEXO');
  });
});

describe('el logotipo del cliente dentro del PDF', () => {
  /**
   * DÓNDE cae, en coordenadas de la hoja. Esta prueba existe porque la primera
   * versión pasaba todas las demás y aun así ponía el logotipo ENCIMA DEL
   * TÍTULO: el PDF llevaba su imagen, el pie estaba en las dos páginas y el
   * texto salía perfecto. Sólo se vio al mirar la hoja impresa.
   */
  it('aterriza en la MITAD DERECHA y pegado al borde de arriba', async () => {
    const dibujos: Array<{ x: number; y: number; w: number }> = [];
    const PDFDocument = require('pdfkit');
    const real = PDFDocument.prototype.image;
    PDFDocument.prototype.image = function (b: any, x: number, y: number, o: any) {
      if (Buffer.isBuffer(b) && b.equals(LOGO)) dibujos.push({ x, y, w: o?.width ?? 0 });
      return real.call(this, b, x, y, o);
    };
    try {
      await reporteTablaPdf({ ...base, filas: [{ c: 'Uno', i: 1 }], empresaId: 'con-logo' });
    } finally {
      PDFDocument.prototype.image = real;
    }
    expect(dibujos).toHaveLength(1);
    const d = dibujos[0];
    const anchoHoja = 792;                  // LETTER apaisada, que es el valor por omisión
    expect(d.x).toBeGreaterThan(anchoHoja / 2);        // mitad derecha, no sobre el título
    expect(d.x + d.w).toBeLessThanOrEqual(anchoHoja - 36 + 0.5);   // dentro del margen
    expect(d.y).toBeLessThan(100);                     // arriba, no a media hoja
  });

  it('viaja en el archivo cuando la empresa tiene logo', async () => {
    const pdf = await reporteTablaPdf({ ...base, filas: [{ c: 'Uno', i: 1 }], empresaId: 'con-logo' });
    /* PDFKit incrusta el JPEG tal cual: sus bytes están dentro del archivo. */
    expect(pdf.includes(LOGO.subarray(6, 60))).toBe(true);
  });

  it('la empresa SIN logo saca su reporte igual, sin hueco ni sustituto', async () => {
    const pdf = await reporteTablaPdf({ ...base, filas: [{ c: 'Uno', i: 1 }], empresaId: 'sin-logo' });
    expect(pdf.includes(LOGO.subarray(6, 60))).toBe(false);
    const { texto } = await textoConPdfium(pdf);
    expect(texto).toContain('EMPRESA DE PRUEBA SA DE CV');
    expect(texto).toContain(LEYENDA);
  });

  it('un reporte sin empresaId no revienta: sale sin membrete', async () => {
    const pdf = await reporteTablaPdf({ ...base, filas: [{ c: 'Uno', i: 1 }] });
    expect(pdf.length).toBeGreaterThan(500);
    const { texto } = await textoConPdfium(pdf);
    expect(texto).toContain(LEYENDA);
  });
});
