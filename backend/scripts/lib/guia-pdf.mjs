/**
 * EL DIBUJANTE DE LAS GUÍAS (pdfkit) — cajas, flechas, preguntas y caminos.
 *
 * Aquí vive sólo la FORMA: cómo se ve un paso, cómo se parte un camino en dos,
 * cómo se mide un bloque para que no se corte a media hoja. El CONTENIDO de
 * cada guía vive en su propio script (`guia-flujos-pdf.mjs`,
 * `guia-conciliacion-pdf.mjs`), que no tiene que volver a saber de márgenes.
 *
 * REVISIÓN DEL ACOMODO. En esta máquina no hay con qué convertir un PDF a
 * imagen (ni poppler, ni Ghostscript, ni ImageMagick), así que el armado no se
 * puede ver «a ojo». Con `GUIA_REVISAR=1` cada bloque dice en qué hoja cayó y
 * qué franja vertical ocupó, y se marca el que se sale del área útil o el que
 * encima al anterior. Es la forma de revisar una guía sin visor.
 *
 * CUIDADO CON EL PIE. Pintar debajo del margen inferior dispara el salto de
 * página automático de pdfkit: cada pie agregaría una hoja en blanco (ver
 * ERRORES #90). Por eso `cerrar()` apaga `page.margins.bottom` mientras lo
 * escribe, hoja por hoja.
 */
import PDFDocument from 'pdfkit';
import fs from 'fs';
import path from 'path';

export const MARINO = '#0f2a4a';
export const BLANCO = '#ffffff';
export const GRIS = '#4b5563';
export const GRIS2 = '#9ca3af';
export const LINEA = '#e5e7eb';
export const ORO = '#f59e0b';

/** Los tonos de cada tipo de bloque: letra, fondo y borde. */
export const T = {
  paso:     { fg: '#1d4ed8', bg: '#eff6ff', bd: '#bfdbfe' },
  pregunta: { fg: '#6d28d9', bg: '#f5f3ff', bd: '#ddd6fe' },
  verde:    { fg: '#047857', bg: '#ecfdf5', bd: '#a7f3d0' },
  ambar:    { fg: '#b45309', bg: '#fffbeb', bd: '#fde68a' },
  rojo:     { fg: '#b91c1c', bg: '#fef2f2', bd: '#fecaca' },
  gris:     { fg: '#374151', bg: '#f9fafb', bd: '#e5e7eb' },
};

export function crearGuia({ salida, titulo, bajada, fecha, asunto }) {
  const doc = new PDFDocument({
    size: 'LETTER', margin: 48, bufferPages: true,
    info: { Title: 'GDM NEXO — ' + titulo, Author: 'GDM NEXO', Subject: asunto || titulo },
  });

  const dir = path.dirname(salida);
  if (dir && !fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  doc.pipe(fs.createWriteStream(salida));

  const M = 48;
  const W = doc.page.width - M * 2;
  const HOJA = doc.page.height;
  const FONDO = () => HOJA - M - 34;

  /* ── Letras que pdfkit NO puede escribir ─────────────────────────────────────
   * Con las fuentes estándar (Helvetica) pdfkit escribe WinAnsi, o sea lo que
   * cabe en CP1252. Las comillas «», los acentos, el punto volado ·, la raya —,
   * los puntos suspensivos … y el ± están dentro. Las FLECHAS no: un ↔ sale
   * impreso como «!"» y nadie lo nota hasta que el PDF ya se entregó. Por eso
   * cada texto que se va a dibujar pasa por aquí, y al final `cerrar()` lo
   * reclama con el carácter y la frase donde apareció. */
  const CP1252_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
  const rotos = [];
  const letraOk = (c) => {
    const n = c.codePointAt(0);
    return n === 9 || n === 10 || n === 13 || (n >= 32 && n <= 126)
      || (n >= 160 && n <= 255) || CP1252_EXTRA.includes(c);
  };
  function vigilar(txt) {
    const s = String(txt == null ? '' : txt);
    const malas = [...new Set([...s].filter((c) => !letraOk(c)))];
    if (malas.length) rotos.push({ letras: malas.join(' '), frase: s.slice(0, 90) });
    return s;
  }

  /* ── Medida y salto de página ───────────────────────────────────────────── */
  const altoDe = (txt, w, size, bold = false, lineGap = 1.5) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size);
    return doc.heightOfString(vigilar(txt), { width: w, lineGap });
  };

  const estado = { flujo: '' };
  const setFlujo = (t) => { estado.flujo = t || ''; };

  function nuevaPagina() {
    doc.addPage();
    if (estado.flujo) {
      doc.fillColor(GRIS2).font('Helvetica-Oblique').fontSize(8.5)
        .text(estado.flujo + '  (continúa)', M, M, { width: W });
      doc.moveTo(M, doc.y + 2).lineTo(M + W, doc.y + 2).strokeColor(LINEA).lineWidth(0.6).stroke();
      doc.y += 10;
    }
  }
  const salto = (h) => { if (doc.y + h > FONDO()) nuevaPagina(); };

  /* ── Revisión del acomodo (GUIA_REVISAR=1) ──────────────────────────────── */
  const REVISAR = process.env.GUIA_REVISAR === '1';
  const avisos = [];
  let hoja = 1;
  let finAnterior = 0;
  doc.on('pageAdded', () => { hoja += 1; finAnterior = 0; });
  function marcar(tipo, y0) {
    if (!REVISAR) return;
    const y1 = doc.y;
    const sePasa = y1 > HOJA - M;
    const encima = y0 + 0.5 < finAnterior;
    if (sePasa) avisos.push(`hoja ${hoja}: ${tipo} termina en ${y1.toFixed(0)} (el área útil acaba en ${HOJA - M})`);
    if (encima) avisos.push(`hoja ${hoja}: ${tipo} empieza en ${y0.toFixed(0)} y el anterior acabó en ${finAnterior.toFixed(0)}`);
    console.log(`hoja ${String(hoja).padStart(2)}  ${String(tipo).padEnd(9)} ${y0.toFixed(0).padStart(4)} -> ${y1.toFixed(0).padStart(4)}`
      + (sePasa ? '  SE PASA' : '') + (encima ? '  ENCIMA' : ''));
    finAnterior = y1;
  }

  /* ── Título chico dentro de una hoja ────────────────────────────────────── */
  function tituloChico(txt) {
    salto(altoDe(txt, W, 11, true) + 14);
    doc.fillColor(MARINO).font('Helvetica-Bold').fontSize(11).text(txt, M, doc.y, { width: W });
    doc.y += 6;
  }

  /* ── Encabezado de un flujo ─────────────────────────────────────────────── */
  function bandaFlujo(num, titulo2, paraQue) {
    const hT = altoDe(titulo2, W - 70, 15.5, true);
    const hP = altoDe(paraQue, W - 24, 9.5);
    const h = 16 + hT + 6 + hP;
    const y = doc.y;
    doc.roundedRect(M, y, W, h, 7).fillColor(MARINO).fill();
    doc.circle(M + 26, y + 12 + hT / 2, 14).fillColor(ORO).fill();
    doc.fillColor(MARINO).font('Helvetica-Bold').fontSize(13)
      .text(String(num), M + 12, y + 12 + hT / 2 - 6, { width: 28, align: 'center' });
    doc.fillColor(BLANCO).font('Helvetica-Bold').fontSize(15.5)
      .text(titulo2, M + 50, y + 12, { width: W - 70 });
    doc.fillColor('#cbd5e1').font('Helvetica').fontSize(9.5)
      .text(paraQue, M + 12, y + 12 + hT + 6, { width: W - 24, lineGap: 1.5 });
    doc.y = y + h + 12;
    marcar('banda', y);
  }

  /* ── Un paso ────────────────────────────────────────────────────────────── */
  function paso(num, titulo2, detalle, tono = 'paso') {
    const c = T[tono];
    const wt = W - 48;
    const hT = altoDe(titulo2, wt, 10.2, true);
    const hD = detalle ? altoDe(detalle, wt, 8.8) : 0;
    const h = Math.max(36, 11 + hT + (detalle ? 4 + hD : 0) + 11);
    salto(h + 18);
    const y = doc.y;
    doc.roundedRect(M, y, W, h, 6).fillColor(c.bg).fill();
    doc.roundedRect(M, y, W, h, 6).strokeColor(c.bd).lineWidth(1).stroke();
    doc.circle(M + 20, y + 20, 11).fillColor(c.fg).fill();
    doc.fillColor(BLANCO).font('Helvetica-Bold').fontSize(9.5)
      .text(String(num), M + 9, y + 16.5, { width: 22, align: 'center' });
    doc.fillColor('#111827').font('Helvetica-Bold').fontSize(10.2)
      .text(titulo2, M + 38, y + 11, { width: wt });
    if (detalle) {
      doc.fillColor(GRIS).font('Helvetica').fontSize(8.8)
        .text(detalle, M + 38, y + 11 + hT + 4, { width: wt, lineGap: 1.5 });
    }
    doc.y = y + h;
    marcar('paso', y);
  }

  /* ── La flecha entre dos pasos ──────────────────────────────────────────── */
  function flecha(alto = 15) {
    salto(alto + 6);
    const x = M + 20;
    const y = doc.y + 2;
    doc.moveTo(x, y).lineTo(x, y + alto - 5).strokeColor(GRIS2).lineWidth(1.4).stroke();
    doc.moveTo(x - 4, y + alto - 6).lineTo(x + 4, y + alto - 6).lineTo(x, y + alto)
      .fillColor(GRIS2).fill();
    doc.y = y + alto + 2;
    marcar('flecha', y);
  }

  /* ── La pregunta que parte el camino (hexágono) ─────────────────────────── */
  function pregunta(txt) {
    const c = T.pregunta;
    const wt = W - 90;
    const hT = altoDe(txt, wt, 10.2, true);
    const h = Math.max(44, hT + 22);
    salto(h + 18);
    const y = doc.y;
    const hex = () => {
      doc.moveTo(M + 22, y).lineTo(M + W - 22, y).lineTo(M + W, y + h / 2)
        .lineTo(M + W - 22, y + h).lineTo(M + 22, y + h).lineTo(M, y + h / 2).closePath();
    };
    hex(); doc.fillColor(c.bg).fill();
    hex(); doc.strokeColor(c.bd).lineWidth(1.2).stroke();
    doc.fillColor(c.fg).font('Helvetica-Bold').fontSize(10.2)
      .text(txt, M + 45, y + (h - hT) / 2, { width: wt, align: 'center' });
    doc.y = y + h;
    marcar('pregunta', y);
  }

  /* ── Dos (o tres) caminos, lado a lado ──────────────────────────────────── */
  function caminos(cols) {
    const gap = 16;
    const cw = (W - gap * (cols.length - 1)) / cols.length;
    const medir = (col) => {
      let h = 10 + altoDe(col.titulo, cw - 20, 9.8, true) + 8;
      for (const p of col.pasos) h += altoDe(p, cw - 40, 8.8) + 7;
      if (col.nota) h += 6 + altoDe(col.nota, cw - 34, 8.2) + 8;
      return h + 8;
    };
    const h = Math.max(...cols.map(medir));
    salto(h + 16);
    const y0 = doc.y;

    cols.forEach((col, i) => {
      const c = T[col.tono || 'gris'];
      const x = M + i * (cw + gap);
      const hCab = 10 + altoDe(col.titulo, cw - 20, 9.8, true) + 8;
      doc.roundedRect(x, y0, cw, h, 6).fillColor(c.bg).fill();
      doc.roundedRect(x, y0, cw, h, 6).strokeColor(c.bd).lineWidth(1).stroke();
      doc.roundedRect(x, y0, cw, hCab, 6).fillColor(c.fg).fill();
      doc.rect(x, y0 + hCab - 6, cw, 6).fillColor(c.fg).fill();
      doc.fillColor(BLANCO).font('Helvetica-Bold').fontSize(9.8)
        .text(col.titulo, x + 10, y0 + 9, { width: cw - 20 });

      let y = y0 + hCab + 8;
      col.pasos.forEach((p, k) => {
        doc.fillColor(c.fg).font('Helvetica-Bold').fontSize(8.8)
          .text(String(k + 1) + ')', x + 10, y, { width: 14 });
        doc.fillColor('#1f2937').font('Helvetica').fontSize(8.8)
          .text(p, x + 26, y, { width: cw - 40, lineGap: 1.5 });
        y += altoDe(p, cw - 40, 8.8) + 7;
      });
      if (col.nota) {
        const hN = altoDe(col.nota, cw - 34, 8.2);
        doc.rect(x + 10, y + 2, 2.5, hN + 6).fillColor(c.fg).fill();
        doc.fillColor(GRIS).font('Helvetica-Oblique').fontSize(8.2)
          .text(col.nota, x + 20, y + 5, { width: cw - 34, lineGap: 1.3 });
      }
    });
    doc.y = y0 + h;
    marcar('caminos', y0);
  }

  /* ── Nota: la regla de la casa, un aviso, el «OJO» ──────────────────────── */
  function nota(etiqueta, txt, tono = 'gris') {
    const c = T[tono];
    const wt = W - 28;
    const hE = etiqueta ? altoDe(etiqueta, wt, 8.6, true) + 3 : 0;
    const hT = altoDe(txt, wt, 8.8);
    const h = 10 + hE + hT + 10;
    salto(h + 14);
    const y = doc.y;
    doc.roundedRect(M, y, W, h, 5).fillColor(c.bg).fill();
    doc.roundedRect(M, y, W, h, 5).strokeColor(c.bd).lineWidth(1).stroke();
    doc.rect(M, y + 1, 3.5, h - 2).fillColor(c.fg).fill();
    if (etiqueta) {
      doc.fillColor(c.fg).font('Helvetica-Bold').fontSize(8.6)
        .text(etiqueta, M + 14, y + 9, { width: wt });
    }
    doc.fillColor('#1f2937').font('Helvetica').fontSize(8.8)
      .text(txt, M + 14, y + 9 + hE, { width: wt, lineGap: 1.6 });
    doc.y = y + h + 10;
    marcar('nota', y);
  }

  /* ── Lista de puntos (los campos de una pantalla, los detalles de un paso) ─ */
  function puntos(items) {
    const x = M + 38;
    const w = W - 50;
    for (const it of items) {
      const h = altoDe(it, w - 14, 8.8);
      salto(h + 8);
      const y = doc.y;
      doc.circle(x + 3, y + 4.5, 1.8).fillColor(GRIS2).fill();
      doc.fillColor(GRIS).font('Helvetica').fontSize(8.8)
        .text(it, x + 12, y, { width: w - 14, lineGap: 1.5 });
      doc.y = y + h + 5;
    }
    doc.y += 3;
  }

  /* ── Hoja de referencia: título con subrayado de oro ────────────────────── */
  function hojaTitulo(txt) {
    doc.addPage();
    setFlujo('');
    doc.fillColor(MARINO).font('Helvetica-Bold').fontSize(16).text(txt, M, M, { width: W });
    doc.moveTo(M, doc.y + 4).lineTo(M + W, doc.y + 4).strokeColor(ORO).lineWidth(1.5).stroke();
    doc.y += 16;
  }

  /* ── Tabla de dos columnas (qué / dónde) ────────────────────────────────── */
  function tabla(filas, proporcion = 0.52) {
    const WC1 = W * proporcion;
    filas.forEach(([a, b], i) => {
      const h = Math.max(22, Math.max(altoDe(a, WC1 - 20, 9, true), altoDe(b, W - WC1 - 10, 9)) + 12);
      salto(h + 4);
      const y = doc.y;
      if (i % 2 === 0) doc.rect(M, y, W, h).fillColor('#f8fafc').fill();
      doc.fillColor('#111827').font('Helvetica-Bold').fontSize(9).text(a, M + 10, y + 6, { width: WC1 - 20 });
      doc.fillColor(GRIS).font('Helvetica').fontSize(9).text(b, M + WC1, y + 6, { width: W - WC1 - 10 });
      doc.moveTo(M, y + h).lineTo(M + W, y + h).strokeColor(LINEA).lineWidth(0.5).stroke();
      doc.y = y + h;
    });
    doc.y += 8;
  }

  /* ── Portada ────────────────────────────────────────────────────────────── */
  function portada({ indice = [], leyenda = true, tituloIndice = 'Lo que viene en estas hojas' } = {}) {
    doc.rect(0, 0, doc.page.width, 190).fillColor(MARINO).fill();
    doc.fillColor(ORO).font('Helvetica-Bold').fontSize(10)
      .text('GDM NEXO', M, 48, { width: W, characterSpacing: 2 });
    doc.fillColor(BLANCO).font('Helvetica-Bold').fontSize(27).text(vigilar(titulo), M, 68, { width: W - 40 });
    doc.fillColor('#cbd5e1').font('Helvetica').fontSize(11)
      .text(vigilar(bajada), M, 112, { width: W - 40, lineGap: 2 });
    doc.fillColor('#94a3b8').font('Helvetica').fontSize(9).text(vigilar(fecha), M, 162, { width: W });

    doc.y = 215;
    if (indice.length) {
      tituloChico(tituloIndice);
      indice.forEach(([n, t, d]) => {
        const hT = altoDe(t, W - 70, 10.5, true);
        const hD = altoDe(d, W - 70, 8.8);
        const h = 9 + hT + 2 + hD + 9;
        salto(h + 8);
        const y = doc.y;
        doc.roundedRect(M, y, W, h, 6).fillColor('#f8fafc').fill();
        doc.roundedRect(M, y, W, h, 6).strokeColor(LINEA).lineWidth(1).stroke();
        doc.circle(M + 22, y + h / 2, 12).fillColor(MARINO).fill();
        doc.fillColor(BLANCO).font('Helvetica-Bold').fontSize(11)
          .text(String(n), M + 11, y + h / 2 - 5.5, { width: 22, align: 'center' });
        doc.fillColor('#111827').font('Helvetica-Bold').fontSize(10.5)
          .text(t, M + 44, y + 9, { width: W - 70 });
        doc.fillColor(GRIS).font('Helvetica').fontSize(8.8)
          .text(d, M + 44, y + 9 + hT + 2, { width: W - 70, lineGap: 1.4 });
        doc.y = y + h + 7;
        marcar('indice', y);
      });
    }

    if (leyenda) {
      doc.y += 6;
      tituloChico('Cómo leer los dibujos');
      [
        ['paso', 'Un paso que hay que hacer. Van en orden, de arriba hacia abajo.'],
        ['pregunta', 'Una pregunta que parte el camino en dos. La contesta el sistema solo: no se escoge.'],
        ['verde', 'Camino corto, o el paso con el que se acaba.'],
        ['ambar', 'Camino largo: hay que decidir algo, o hay un CFDI de por medio.'],
        ['rojo', 'OJO. Lo que no se puede deshacer, o lo que hoy el programa no hace solo.'],
      ].forEach(([tono, txt]) => {
        const c = T[tono];
        const h = Math.max(18, altoDe(txt, W - 64, 8.8) + 8);
        salto(h + 4);
        const y = doc.y;
        doc.roundedRect(M, y + 2, 44, h - 4, 4).fillColor(c.bg).fill();
        doc.roundedRect(M, y + 2, 44, h - 4, 4).strokeColor(c.bd).lineWidth(1).stroke();
        doc.rect(M, y + 3, 3, h - 6).fillColor(c.fg).fill();
        doc.fillColor(GRIS).font('Helvetica').fontSize(8.8)
          .text(txt, M + 54, y + 4, { width: W - 64, lineGap: 1.4 });
        doc.y = y + h + 3;
        marcar('leyenda', y);
      });
    }
  }

  /* ── Cerrar: el pie de todas las hojas ──────────────────────────────────── */
  function cerrar() {
    const rango = doc.bufferedPageRange();
    for (let i = 0; i < rango.count; i++) {
      doc.switchToPage(rango.start + i);
      const abajo = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;        // aquí ya no hay salto automático
      const y = HOJA - M + 6;
      doc.moveTo(M, y).lineTo(M + W, y).strokeColor(LINEA).lineWidth(0.5).stroke();
      doc.fillColor(GRIS2).font('Helvetica').fontSize(7.5)
        .text('GDM NEXO · ' + titulo + ' · ' + fecha, M, y + 5, { width: W / 2, lineBreak: false });
      doc.fillColor(GRIS2).font('Helvetica').fontSize(7.5)
        .text((i + 1) + ' de ' + rango.count, M + W / 2, y + 5,
          { width: W / 2, align: 'right', lineBreak: false });
      doc.page.margins.bottom = abajo;
    }
    doc.end();
    if (rotos.length) {
      console.log('');
      console.log('LETRAS QUE NO SE PUDIERON ESCRIBIR (' + rotos.length + '):');
      for (const r of rotos) console.log('  ' + r.letras + '   en: ' + r.frase);
      console.log('  (pdfkit escribe WinAnsi con las fuentes estandar: las flechas y los',
        'simbolos de matematicas salen como basura. Ver ERRORES #91.)');
    }
    if (avisos.length) {
      console.log('');
      console.log('AVISOS DEL ACOMODO (' + avisos.length + '):');
      for (const a of avisos) console.log('  · ' + a);
    }
    console.log('Listo: ' + salida + '  (' + rango.count + ' hojas)');
  }

  return {
    doc, M, W, HOJA, altoDe, salto, setFlujo,
    portada, bandaFlujo, paso, flecha, pregunta, caminos, nota, puntos,
    tituloChico, hojaTitulo, tabla, cerrar,
    nuevaHoja: () => doc.addPage(),
  };
}
