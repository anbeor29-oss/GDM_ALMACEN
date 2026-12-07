/**
 * GUÍA DE FLUJOS (PDF) — los pasos de cuatro actividades, dibujados para el
 * usuario final: catálogo web → cotización → factura, el cambio de producto en
 * el punto de venta, la venta rápida y los niveles de precio 1 a 5.
 *
 * No es documentación técnica: no dice tablas ni endpoints. Dice en qué
 * pantalla se para la persona, qué botón toca y qué pasa después, y marca con
 * un «OJO» lo que hoy NO hace solo el programa.
 *
 * Uso: node scripts/guia-flujos-pdf.mjs [ruta_salida.pdf]
 * Por omisión: E:/Banco/GDM_NEXO_Guia_de_flujos.pdf
 *
 * Todo el texto sale del código que está en el repositorio (los módulos
 * cotizaciones, pos y products) y de las pantallas que lo usan. Si una pantalla
 * cambia, esta guía se vuelve a generar.
 */
import PDFDocument from 'pdfkit';
import fs from 'fs';
import path from 'path';

const SALIDA = process.argv[2] || 'E:/Banco/GDM_NEXO_Guia_de_flujos.pdf';
const FECHA = '07/12/2026';

/* ── Paleta ───────────────────────────────────────────────────────────────── */
const MARINO = '#0f2a4a';
const BLANCO = '#ffffff';
const GRIS = '#4b5563';
const GRIS2 = '#9ca3af';
const LINEA = '#e5e7eb';

const T = {
  paso:     { fg: '#1d4ed8', bg: '#eff6ff', bd: '#bfdbfe' },
  pregunta: { fg: '#6d28d9', bg: '#f5f3ff', bd: '#ddd6fe' },
  verde:    { fg: '#047857', bg: '#ecfdf5', bd: '#a7f3d0' },
  ambar:    { fg: '#b45309', bg: '#fffbeb', bd: '#fde68a' },
  rojo:     { fg: '#b91c1c', bg: '#fef2f2', bd: '#fecaca' },
  gris:     { fg: '#374151', bg: '#f9fafb', bd: '#e5e7eb' },
};

const doc = new PDFDocument({
  size: 'LETTER', margin: 48, bufferPages: true,
  info: {
    Title: 'GDM NEXO — Guía de flujos',
    Author: 'GDM NEXO',
    Subject: 'Catálogo web, cotización y factura; cambio de producto en el punto de venta; venta rápida; niveles de precio 1 a 5',
  },
});

const dir = path.dirname(SALIDA);
if (dir && !fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
doc.pipe(fs.createWriteStream(SALIDA));

const M = 48;
const W = doc.page.width - M * 2;
const HOJA = doc.page.height;
const FONDO = () => HOJA - M - 34;

const estado = { flujo: '' };

/* ── Utilidades de medida y salto de página ───────────────────────────────── */
function altoDe(txt, w, size, bold = false, lineGap = 1.5) {
  doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size);
  return doc.heightOfString(String(txt), { width: w, lineGap });
}

function nuevaPagina() {
  doc.addPage();
  if (estado.flujo) {
    doc.fillColor(GRIS2).font('Helvetica-Oblique').fontSize(8.5)
      .text(estado.flujo + '  (continúa)', M, M, { width: W });
    doc.moveTo(M, doc.y + 2).lineTo(M + W, doc.y + 2).strokeColor(LINEA).lineWidth(0.6).stroke();
    doc.y += 10;
  }
}

function salto(h) { if (doc.y + h > FONDO()) nuevaPagina(); }

/* ── Revisión del acomodo ─────────────────────────────────────────────────────
 * Con GUIA_REVISAR=1 cada bloque dice en qué hoja cayó y qué franja vertical
 * ocupó, y se marca el que se sale del área útil o el que encima al anterior.
 * Es la forma de revisar el armado sin un visor de PDF a la mano, que es lo que
 * hay en esta máquina. No cambia el documento: sólo imprime. */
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
  if (encima) avisos.push(`hoja ${hoja}: ${tipo} empieza en ${y0.toFixed(0)} y el bloque anterior acabó en ${finAnterior.toFixed(0)}`);
  console.log(`hoja ${hoja}  ${String(tipo).padEnd(9)} ${y0.toFixed(0).padStart(4)} -> ${y1.toFixed(0).padStart(4)}`
    + (sePasa ? '  SE PASA' : '') + (encima ? '  ENCIMA' : ''));
  finAnterior = y1;
}

/* ── Encabezado de cada flujo ─────────────────────────────────────────────── */
function bandaFlujo(num, titulo, paraQue) {
  const hT = altoDe(titulo, W - 70, 15.5, true);
  const hP = altoDe(paraQue, W - 24, 9.5);
  const h = 16 + hT + 6 + hP;
  const y = doc.y;
  doc.roundedRect(M, y, W, h, 7).fillColor(MARINO).fill();
  doc.circle(M + 26, y + 12 + hT / 2, 14).fillColor('#f59e0b').fill();
  doc.fillColor(MARINO).font('Helvetica-Bold').fontSize(13)
    .text(String(num), M + 12, y + 12 + hT / 2 - 6, { width: 28, align: 'center' });
  doc.fillColor(BLANCO).font('Helvetica-Bold').fontSize(15.5)
    .text(titulo, M + 50, y + 12, { width: W - 70 });
  doc.fillColor('#cbd5e1').font('Helvetica').fontSize(9.5)
    .text(paraQue, M + 12, y + 12 + hT + 6, { width: W - 24, lineGap: 1.5 });
  doc.y = y + h + 12;
  marcar('banda', y);
}

/* ── Un paso ──────────────────────────────────────────────────────────────── */
function paso(num, titulo, detalle, tono = 'paso') {
  const c = T[tono];
  const wt = W - 48;
  const hT = altoDe(titulo, wt, 10.2, true);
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
    .text(titulo, M + 38, y + 11, { width: wt });
  if (detalle) {
    doc.fillColor(GRIS).font('Helvetica').fontSize(8.8)
      .text(detalle, M + 38, y + 11 + hT + 4, { width: wt, lineGap: 1.5 });
  }
  doc.y = y + h;
  marcar('paso', y);
}

/* ── La flecha entre dos pasos ────────────────────────────────────────────── */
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

/* ── La pregunta que parte el camino (hexágono) ───────────────────────────── */
function pregunta(txt) {
  const c = T.pregunta;
  const wt = W - 90;
  const hT = altoDe(txt, wt, 10.2, true);
  const h = Math.max(44, hT + 22);
  salto(h + 18);
  const y = doc.y;
  const puntosHex = () => {
    doc.moveTo(M + 22, y).lineTo(M + W - 22, y).lineTo(M + W, y + h / 2)
      .lineTo(M + W - 22, y + h).lineTo(M + 22, y + h).lineTo(M, y + h / 2).closePath();
  };
  puntosHex(); doc.fillColor(c.bg).fill();
  puntosHex(); doc.strokeColor(c.bd).lineWidth(1.2).stroke();
  doc.fillColor(c.fg).font('Helvetica-Bold').fontSize(10.2)
    .text(txt, M + 45, y + (h - hT) / 2, { width: wt, align: 'center' });
  doc.y = y + h;
  marcar('pregunta', y);
}

/* ── Dos caminos, lado a lado ─────────────────────────────────────────────── */
function caminos(cols) {
  const gap = 16;
  const cw = (W - gap) / 2;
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

/* ── Notas: la regla de la casa, un aviso, y el «OJO» ─────────────────────── */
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

/* ── Lista de puntos (los campos de una pantalla, los detalles de un paso) ── */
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

function tituloChico(txt) {
  salto(altoDe(txt, W, 11, true) + 14);
  doc.fillColor(MARINO).font('Helvetica-Bold').fontSize(11).text(txt, M, doc.y, { width: W });
  doc.y += 6;
}

/* ═══════════════════════════════════════════════════════════════════════════
   PORTADA
   ═══════════════════════════════════════════════════════════════════════════ */
doc.rect(0, 0, doc.page.width, 190).fillColor(MARINO).fill();
doc.fillColor('#f59e0b').font('Helvetica-Bold').fontSize(10)
  .text('GDM NEXO', M, 48, { width: W, characterSpacing: 2 });
doc.fillColor(BLANCO).font('Helvetica-Bold').fontSize(27)
  .text('Cómo se hace, paso a paso', M, 68, { width: W - 40 });
doc.fillColor('#cbd5e1').font('Helvetica').fontSize(11)
  .text('Cuatro actividades del día, dibujadas de principio a fin: dónde se para la persona, '
      + 'qué botón toca y qué pasa después.', M, 112, { width: W - 40, lineGap: 2 });
doc.fillColor('#94a3b8').font('Helvetica').fontSize(9).text(FECHA, M, 162, { width: W });

doc.y = 215;
tituloChico('Lo que viene en estas hojas');
[
  ['1', 'Del catálogo web a la factura',
    'El enlace que se reparte, la cotización que regresa y la factura que sale de ella.'],
  ['2', 'Cambio de producto en el Punto de Venta',
    'El cliente trae algo: cuándo se corrige el ticket y cuándo va con nota de crédito.'],
  ['3', 'Venta rápida',
    'Vender algo que no está en el catálogo, sin hacer esperar al cliente.'],
  ['4', 'Niveles de precio 1 a 5',
    'Los cinco escalones de descuento y cómo se le cobra a cada cliente el suyo.'],
].forEach(([n, t, d]) => {
  const hT = altoDe(t, W - 70, 10.5, true);
  const hD = altoDe(d, W - 70, 8.8);
  const h = 10 + hT + 3 + hD + 10;
  const y = doc.y;
  doc.roundedRect(M, y, W, h, 6).fillColor('#f8fafc').fill();
  doc.roundedRect(M, y, W, h, 6).strokeColor(LINEA).lineWidth(1).stroke();
  doc.circle(M + 22, y + h / 2, 12).fillColor(MARINO).fill();
  doc.fillColor(BLANCO).font('Helvetica-Bold').fontSize(11)
    .text(n, M + 11, y + h / 2 - 5.5, { width: 22, align: 'center' });
  doc.fillColor('#111827').font('Helvetica-Bold').fontSize(10.5)
    .text(t, M + 44, y + 10, { width: W - 70 });
  doc.fillColor(GRIS).font('Helvetica').fontSize(8.8)
    .text(d, M + 44, y + 10 + hT + 3, { width: W - 70, lineGap: 1.4 });
  doc.y = y + h + 8;
});

doc.y += 10;
tituloChico('Cómo leer los dibujos');
[
  ['paso', 'Un paso que hay que hacer. Van en orden, de arriba hacia abajo.'],
  ['pregunta', 'Una pregunta que parte el camino en dos. La contesta el sistema solo: no se escoge.'],
  ['verde', 'Camino corto: no hay comprobante fiscal de por medio.'],
  ['ambar', 'Camino con CFDI: hay algo timbrado, y hay que emitir un documento.'],
  ['rojo', 'OJO. Lo que no se puede deshacer, o lo que hoy el programa no hace solo.'],
].forEach(([tono, txt]) => {
  const c = T[tono];
  const h = Math.max(18, altoDe(txt, W - 64, 8.8) + 8);
  const y = doc.y;
  doc.roundedRect(M, y + 2, 44, h - 4, 4).fillColor(c.bg).fill();
  doc.roundedRect(M, y + 2, 44, h - 4, 4).strokeColor(c.bd).lineWidth(1).stroke();
  doc.rect(M, y + 3, 3, h - 6).fillColor(c.fg).fill();
  doc.fillColor(GRIS).font('Helvetica').fontSize(8.8)
    .text(txt, M + 54, y + 4, { width: W - 64, lineGap: 1.4 });
  doc.y = y + h + 4;
});

/* ═══════════════════════════════════════════════════════════════════════════
   FLUJO 1 — CATÁLOGO WEB · COTIZACIÓN · FACTURA
   ═══════════════════════════════════════════════════════════════════════════ */
doc.addPage();
estado.flujo = 'FLUJO 1 · Del catálogo web a la factura';
bandaFlujo(1, 'Del catálogo web a la factura',
  'Un enlace con las fotos y los precios de la casa, que cualquiera abre sin usuario ni contraseña. '
  + 'Lo que regresa son COTIZACIONES, no pedidos pagados: aquí no hay dinero ni inventario comprometido.');

paso(1, 'Ten los productos listos',
  'Almacén » Productos. Al catálogo salen SÓLO los productos activos y con precio. No se publica uno por uno: '
  + 'si un producto no se vende, se desactiva; si todavía no tiene precio, no está listo para cotizarse.');
flecha();
paso(2, 'Prende el catálogo',
  'Almacén » Productos » Catálogo web. Escribe la dirección (queda «…/c/tu-empresa»), el título y el mensaje de '
  + 'arriba, y palomea «Catálogo en línea». Nace APAGADO a propósito: una página con los precios de la casa se '
  + 'prende cuando alguien lo decide, no por sí sola.');
puntos([
  '«Mostrar precios» se puede apagar, si prefieres que te pregunten el precio.',
  'Un catálogo apagado contesta lo mismo que uno que no existe: el enlace simplemente no abre.',
]);
flecha();
paso(3, 'Reparte el enlace',
  'Botón «Copiar», junto a la dirección. Se manda por WhatsApp, por correo o se imprime: el cliente no necesita '
  + 'darse de alta en nada para verlo.');
flecha();
paso(4, 'El cliente arma su carrito',
  'Busca, elige cantidades, escribe su nombre o razón social, RFC, correo, teléfono y domicilio, y pide la '
  + 'cotización. El mismo producto dos veces es un renglón con más piezas, no dos renglones.');
nota('Dos cosas que pasan por debajo',
  'El PRECIO lo pone el servidor leyendo tu catálogo, no el navegador: nadie puede cotizarse un tractor en un '
  + 'peso. Y el visitante NO queda dado de alta como cliente: sus datos viajan dentro de la cotización. '
  + 'Topes: hasta 30 productos distintos por cotización, y 30 solicitudes por hora.');
flecha();
paso(5, 'La solicitud cae en Cotizaciones',
  'Facturas » Cotizaciones. Nace una cotización ABIERTA con su folio, con la etiqueta «web» y, si quien pidió no '
  + 'está en tu catálogo de clientes, también «cliente nuevo». En las notas quedan su RFC, su correo, su teléfono '
  + 'y lo que escribió.');
flecha();
paso(6, 'Atiéndela',
  'Ábrela: ajusta los renglones, el descuento por renglón (en por ciento), la vigencia, las condiciones y el '
  + 'vendedor. Bájala en PDF para mandársela, o en Excel si quieres las cifras como números.');
puntos([
  'Tope de 50 cotizaciones ABIERTAS por empresa. Ninguna se borra sola: se factura o se cancela.',
]);
flecha();
pregunta('¿Quien pide ya está dado de alta como CLIENTE, con RFC, régimen fiscal y código postal?');
caminos([
  { titulo: 'NO — hay que abrirle expediente', tono: 'ambar',
    pasos: [
      'Facturas » Clientes: dalo de alta con sus datos fiscales (régimen, uso del CFDI y domicilio del SAT).',
      'Regresa a la cotización y sigue en el paso 7.',
    ],
    nota: 'Lo que él escribió en la página no lo ha verificado nadie: por eso llega como nota de la cotización y no como expediente.' },
  { titulo: 'SÍ — ya tiene expediente', tono: 'verde',
    pasos: [
      'La cotización ya quedó ligada a su expediente cuando llegó: se busca por RFC y, si no lo dio, por correo.',
      'Sigue en el paso 7.',
    ] },
]);
doc.y += 12;
flecha();
paso(7, 'Convertirla en factura',
  'Botón «Facturar». Se preguntan dos cosas: a QUÉ CLIENTE se le factura, y QUÉ RENGLONES se facturan '
  + '(casi nunca se aprueba la cotización completa).');
nota('OJO',
  'Los renglones que NO palomees SE QUITAN de la cotización: queda el documento con lo que sí se facturó. '
  + 'Si todavía vas a vender los otros, cierra la ventana y haz otra cotización con ellos ANTES de convertir ésta.',
  'rojo');
flecha();
paso(8, 'Sale la factura en BORRADOR',
  'Nada se timbra todavía. La cotización pasa a FACTURADA y guarda su liga con la factura; la factura trae en sus '
  + 'notas el folio de la cotización. El descuento del renglón BAJA el precio unitario, para que la base y el IVA '
  + 'del CFDI salgan correctos.');
flecha();
paso(9, 'Revísala y tímbrala',
  'Facturas » Facturas: ahí se revisa y se timbra. Hasta ese momento es un CFDI.', 'verde');

/* ═══════════════════════════════════════════════════════════════════════════
   FLUJO 2 — PUNTO DE VENTA: EL CAMBIO DEL PRODUCTO
   ═══════════════════════════════════════════════════════════════════════════ */
doc.addPage();
estado.flujo = 'FLUJO 2 · Cambio de producto en el Punto de Venta';
bandaFlujo(2, 'Cambio de producto en el Punto de Venta',
  'El cliente regresa con algo y quiere otro producto, o quiere su dinero. Son dos caminos distintos, y el '
  + 'programa dice cuál toca ANTES de que el cajero haga nada.');

nota('LA REGLA DE LA CASA',
  'Lo que decide el camino no es la fecha: es el COMPROBANTE. El ticket de mostrador no es comprobante fiscal — '
  + 'entra a la FACTURA GLOBAL del día cuando se cierra la caja. Si el ticket todavía no está en ninguna factura, '
  + 'se corrige el ticket y no se emite nada. Si ya quedó dentro de un CFDI (la global del día, o su propia '
  + 'factura a nombre del cliente), hay un comprobante que dice que se vendió eso, y deshacerlo pide una NOTA DE '
  + 'CRÉDITO. Por eso un ticket de hace tres días cuya caja nunca se cerró va «directo», y uno de hoy que el '
  + 'cliente pidió facturado va con nota.');

paso(1, 'Entra a la pestaña',
  'Punto de Venta » pestaña «Cambios y devoluciones». Arriba, el tablero del día dice cuántos movimientos van y '
  + 'cuántos fueron con nota.');
flecha();
paso(2, 'Busca la venta del cliente',
  'Se busca por el folio del ticket, o por el nombre o la clave del producto, en Hoy / últimos 7 / 30 / 90 días. '
  + 'Cada renglón de la lista ya dice si va directo o si va con nota, y con qué factura.');
flecha();
paso(3, 'Abre el ticket y arma el movimiento',
  'A la IZQUIERDA, lo que regresa el cliente: sólo lo que trae ese ticket, con el precio de ese día. A la '
  + 'DERECHA, lo que se lleva. Si la derecha queda vacía, quiere su dinero. La diferencia se va calculando a la '
  + 'vista, que es lo único que al cajero le urge saber: si cobra o si devuelve.');
flecha();
pregunta('¿Ese ticket ya está dentro de una factura?');
caminos([
  { titulo: 'NO — CAMBIO DIRECTO', tono: 'verde',
    pasos: [
      'Botón «Hacer el cambio» (o «Devolver», si no se lleva nada).',
      'La mercancía que regresa vuelve al MISMO almacén de donde salió.',
      'El ticket se corrige y se vuelve a sumar: si cambió una blusa de $300 por una de $450, el ticket dice $450 y así entra a la global del día.',
      'No se emite ningún comprobante. Si el ticket queda sin productos, se cancela.',
    ],
    nota: 'Es el caso del mismo día, antes del cierre de caja. Cuando los precios son iguales —el mismo artículo en otro color— la caja ni se mueve.' },
  { titulo: 'SÍ — CON NOTA DE CRÉDITO', tono: 'ambar',
    pasos: [
      'Botón «Emitir nota y cambiar» (o «Emitir nota y devolver»).',
      'Se timbra una NOTA DE CRÉDITO tipo 03 «devolución de mercancía», ligada a esa factura, por el importe devuelto.',
      'La mercancía vuelve al MISMO almacén.',
      'Si se lleva otro producto, se le cobra un TICKET NUEVO, que queda ligado a la nota y entra a la global de hoy. Si no, se le devuelven los pesos de la nota.',
    ],
    nota: 'Requisito: la factura de ese ticket tiene que estar TIMBRADA y tener cliente. Si no lo está, se timbra primero en Facturas.' },
]);
doc.y += 12;
flecha();
paso(4, 'La caja',
  'El movimiento lo dice en una línea: «el cliente paga» tanto, «se le devuelve» tanto, o «cambio parejo: no se '
  + 'mueve la caja».');
flecha();
paso(5, 'Queda registrado y ligado',
  'El movimiento aparece en «Cambios y devoluciones» con su folio, y el ticket viejo, la nota de crédito y el '
  + 'ticket nuevo dejan de ser tres cosas sueltas: quedan amarrados. Al abrir otra vez ese ticket se ve lo que ya '
  + 'se movió antes.', 'verde');

nota('OJO',
  'Timbrar es una llamada al SAT y no se puede deshacer. Todo lo que se puede revisar se revisa ANTES '
  + '(que la venta esté facturada y timbrada, que las cantidades no pasen de lo que trae el ticket, que haya '
  + 'existencia de lo que se lleva). Una vez emitida, la nota existe ante el SAT y queda en '
  + 'Facturas » Notas de Crédito.', 'rojo');

/* ═══════════════════════════════════════════════════════════════════════════
   FLUJO 3 — VENTA RÁPIDA
   ═══════════════════════════════════════════════════════════════════════════ */
doc.addPage();
estado.flujo = 'FLUJO 3 · Venta rápida';
bandaFlujo(3, 'Venta rápida',
  'Vender algo que la casa consigue fácil pero que nunca se dio de alta, sin hacer esperar al cliente y sin que '
  + 'el ticket diga una mentira.');

paso(1, 'Dónde está el botón',
  'En el mostrador: Punto de Venta. En la factura: Facturas » Facturas » factura nueva. En las dos pantallas es '
  + 'el botón amarillo «Venta rápida», junto a la búsqueda de productos.');
flecha();
paso(2, 'Captura lo mínimo',
  'Son cinco datos, y cada uno está ahí por una razón:');
puntos([
  '«¿Qué se está vendiendo?» — tal como lo va a leer el cliente en su ticket o en su factura.',
  'Precio de compra — si no se captura en este momento, no se captura nunca, y el margen de esa venta se pierde para siempre.',
  'Precio de venta — debajo te dice cuánto deja y el por ciento, y te avisa en rojo si se está vendiendo por debajo del costo.',
  'Clave del SAT — viene propuesta la genérica 01010101, «No existe en el catálogo», que es la que el Anexo 20 tiene justo para esto. Se puede buscar la propia.',
  'Cantidad.',
]);
flecha();
paso(3, 'Guardar',
  'Se da de alta un producto DE VERDAD, con las mismas validaciones del Anexo 20 que el alta normal, y con su '
  + 'propio SKU: VR-1, VR-2, VR-3…');
flecha();
pregunta('¿Ya había algo con ese mismo nombre y la misma clave del SAT?');
caminos([
  { titulo: 'Era otra venta rápida', tono: 'verde',
    pasos: [
      'Se REUSA ese producto: no se crea un gemelo, que partiría las existencias en dos.',
      'Se le actualizan los precios: es el mismo artículo que se volvió a conseguir, quizá más caro.',
    ] },
  { titulo: 'Era un producto del catálogo', tono: 'ambar',
    pasos: [
      'Se detiene y te dice con qué SKU buscarlo.',
      'No se le cambia el precio: la lista de precios de la casa no se mueve desde el mostrador.',
    ] },
]);
doc.y += 12;
flecha();
paso(4, 'Se agrega solo',
  'El producto cae en el ticket, o en el renglón de la factura, con su cantidad y su precio. Se cobra o se timbra '
  + 'como cualquier otra venta.', 'verde');

nota('OJO — no mueve existencias, a propósito',
  'Ese producto nace sin renglón de almacén: no descuenta inventario y no aparece en el kardex. Es lo correcto, '
  + 'porque esa mercancía no entró por una compra capturada, e inventarle una entrada dejaría el kardex cuadrado '
  + 'contra un documento que no existe. El día que ese producto se compre con factura, la compra lo ingresa como '
  + 'cualquier otro. El costo queda guardado para poder ver el margen.', 'rojo');
nota('Y queda capturado',
  'La próxima vez ya está en el catálogo: Almacén » Productos, buscándolo por su SKU «VR-». Ahí se le pone su '
  + 'clave del SAT de verdad, su unidad y su precio de mayoreo cuando haya tiempo.');

/* ═══════════════════════════════════════════════════════════════════════════
   FLUJO 4 — NIVELES DE PRECIO 1 A 5
   ═══════════════════════════════════════════════════════════════════════════ */
doc.addPage();
estado.flujo = 'FLUJO 4 · Niveles de precio 1 a 5';
bandaFlujo(4, 'Niveles de precio 1 a 5',
  'Cinco escalones de descuento sobre el PRECIO DE LISTA de cada producto: el del que compra cuatro, el del que '
  + 'surte su changarro y el del cliente grande. De arranque son 5%, 7%, 10%, 15% y 20%.');

paso(1, 'Abre los cinco niveles del producto',
  'Almacén » Productos. DOBLE CLIC en la columna «Mayoreo» del renglón del producto; la columna misma lo dice: '
  + '«Mayoreo (doble clic)». Es donde se está mirando cuando surge la pregunta: ¿y a éste cuánto le doy si se '
  + 'lleva la caja?');
puntos([
  'Si el producto todavía no tiene mayoreo, la celda muestra en gris una sugerencia del nivel 1. Es una propuesta: la caja no cobra eso hasta que alguien elige el nivel.',
  'Si sólo tienes permiso de ver productos, el cuadro se abre de vista y no deja guardar.',
]);
flecha();
paso(2, 'Acomoda los escalones',
  'Cada nivel tiene su nombre, su por ciento, su precio y una casilla para prenderlo:');
puntos([
  'Prende sólo los niveles que de verdad uses.',
  'Mueve el POR CIENTO y el precio se recalcula solo.',
  'O escribe el PRECIO redondo que quieres cobrar, y el por ciento sale de ahí. Las dos cosas se usan: unas veces se negocia «te doy el 10%» y otras «te lo dejo en $90».',
]);
nota('El precio que escribes a mano queda marcado',
  'Un precio con el fondo ámbar lo escribiste tú: ése NO se recalcula cuando cambie el precio de lista. Los otros '
  + 'sí se vuelven a sacar de su por ciento. Sin esa marca, subir el precio de lista borraría en silencio el '
  + 'precio que ya negociaste con un cliente.');
flecha();
paso(3, 'Si quieres, deja esos por cientos como los de la casa',
  'Botón «Usar estos % en toda la empresa»: con eso los productos NUEVOS nacen con esos escalones. No cambia los '
  + 'productos que ya existen.');
flecha();
paso(4, 'Di cuál de los cinco es «el mayoreo»',
  'Uno de los cinco se marca como el precio de mayoreo del producto, y ese importe se copia a la columna '
  + '«Mayoreo» — que es el número que lee el resto del sistema: el mostrador, la plantilla de Excel y la factura. '
  + 'En la lista de productos aparece con su etiqueta N1, N2… N5.');
flecha();
paso(5, 'Guarda',
  'Botón «Guardar los niveles». Los otros cuatro escalones quedan ahí como referencia para cotizar.', 'verde');
flecha();
paso(6, 'Cóbrale a cada cliente el nivel que le toca',
  'Hay dos caminos, según dónde se esté vendiendo:');
caminos([
  { titulo: 'Cotizando (lo normal)', tono: 'paso',
    pasos: [
      'Facturas » Cotizaciones: en el renglón del producto, captura el DESCUENTO EN POR CIENTO — que es el nivel que le diste a ese cliente: 5, 7, 10, 15 o 20.',
      'La hoja muestra el importe y el total con el descuento ya aplicado, y así se manda en PDF.',
      'Al convertirla en factura, ese descuento BAJA el precio unitario: la base y el IVA del CFDI salen correctos.',
    ] },
  { titulo: 'En el mostrador', tono: 'gris',
    pasos: [
      'El renglón del ticket arranca al PRECIO DE LISTA del producto.',
      'El precio del renglón se puede cambiar ahí mismo, antes de cobrar: ahí se le pone el precio del nivel que le toca.',
    ] },
]);
doc.y += 12;
nota('OJO — lo que hoy NO pasa solo',
  'El nivel no se guarda en el expediente del cliente: no existe todavía un «este cliente es nivel 3» que el '
  + 'sistema aplique por su cuenta. Y el mostrador tampoco brinca solo al precio de mayoreo por la cantidad: el '
  + 'cuadro de niveles dice «el mostrador cobrará tanto a partir de 4 piezas», pero hoy quien cobra es el que '
  + 'pone el precio. Mientras eso no se programe, el nivel se aplica de dos maneras: capturando el por ciento en '
  + 'la cotización, o escribiendo el precio en el renglón del ticket.', 'rojo');

/* ═══════════════════════════════════════════════════════════════════════════
   DÓNDE ESTÁ CADA COSA
   ═══════════════════════════════════════════════════════════════════════════ */
doc.addPage();
estado.flujo = '';
doc.fillColor(MARINO).font('Helvetica-Bold').fontSize(16)
  .text('Dónde está cada cosa', M, M, { width: W });
doc.moveTo(M, doc.y + 4).lineTo(M + W, doc.y + 4).strokeColor('#f59e0b').lineWidth(1.5).stroke();
doc.y += 16;

const WC1 = W * 0.52;
[
  ['Configurar el catálogo web', 'Almacén » Productos » Catálogo web'],
  ['El catálogo que ve el cliente', 'El enlace «…/c/tu-empresa» — sin usuario ni contraseña'],
  ['Cotizaciones (las de la casa y las que llegan por la web)', 'Facturas » Cotizaciones'],
  ['Facturas y timbrado', 'Facturas » Facturas'],
  ['Dar de alta un cliente con sus datos fiscales', 'Facturas » Clientes'],
  ['Notas de crédito emitidas', 'Facturas » Notas de Crédito'],
  ['Vender en el mostrador', 'Punto de Venta » pestaña «Vender»'],
  ['Las ventas de hoy', 'Punto de Venta » pestaña «Ventas de hoy»'],
  ['Cambios y devoluciones', 'Punto de Venta » pestaña «Cambios y devoluciones»'],
  ['Venta rápida', 'Botón amarillo, en Punto de Venta y en la factura nueva'],
  ['Productos y la columna Mayoreo', 'Almacén » Productos'],
  ['Los cinco niveles de un producto', 'Doble clic en la columna «Mayoreo» de ese producto'],
].forEach(([a, b], i) => {
  const h = Math.max(22, Math.max(altoDe(a, WC1 - 20, 9, true), altoDe(b, W - WC1 - 10, 9)) + 12);
  salto(h + 4);
  const y = doc.y;
  if (i % 2 === 0) doc.rect(M, y, W, h).fillColor('#f8fafc').fill();
  doc.fillColor('#111827').font('Helvetica-Bold').fontSize(9).text(a, M + 10, y + 6, { width: WC1 - 20 });
  doc.fillColor(GRIS).font('Helvetica').fontSize(9).text(b, M + WC1, y + 6, { width: W - WC1 - 10 });
  doc.moveTo(M, y + h).lineTo(M + W, y + h).strokeColor(LINEA).lineWidth(0.5).stroke();
  doc.y = y + h;
});

doc.y += 18;
nota('Si algo de estas hojas no coincide con la pantalla',
  'Esta guía se genera del propio sistema. Cuando una pantalla cambie, se vuelve a generar con '
  + '«node scripts/guia-flujos-pdf.mjs».');

/* ── Pie de todas las páginas ─────────────────────────────────────────────────
 * El pie se escribe DEBAJO del margen inferior, y ahí pdfkit da un salto de
 * página automático: cada pie habría agregado una hoja en blanco (el primer
 * intento salió de 30 páginas). Se apaga el margen de abajo mientras se
 * escribe, que es la forma documentada de pintar en esa franja. */
const rango = doc.bufferedPageRange();
for (let i = 0; i < rango.count; i++) {
  doc.switchToPage(rango.start + i);
  const abajo = doc.page.margins.bottom;
  doc.page.margins.bottom = 0;
  const y = HOJA - M + 6;
  doc.moveTo(M, y).lineTo(M + W, y).strokeColor(LINEA).lineWidth(0.5).stroke();
  doc.fillColor(GRIS2).font('Helvetica').fontSize(7.5)
    .text('GDM NEXO · Cómo se hace, paso a paso · ' + FECHA, M, y + 5, { width: W / 2, lineBreak: false });
  doc.fillColor(GRIS2).font('Helvetica').fontSize(7.5)
    .text((i + 1) + ' de ' + rango.count, M + W / 2, y + 5, { width: W / 2, align: 'right', lineBreak: false });
  doc.page.margins.bottom = abajo;
}

doc.end();
console.log('Listo: ' + SALIDA);
