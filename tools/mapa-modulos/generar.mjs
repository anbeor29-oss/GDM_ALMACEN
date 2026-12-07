/**
 * Genera el PDF «Mapa de módulos — GDM NEXO»: mapa mental + diagrama de flujo
 * + referencia rápida de Facturación, Compras y Almacén.
 *
 * Dibuja los mapas con SVG calculado (no a ojo) y lo imprime con el Chromium de
 * Playwright, que es lo que permite usar iconos de color.
 *
 *   node generar.mjs            → PDF + PNG de cada página para revisar
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { MODULOS, FLUJOS, TABLAS, ENLACES } from './datos.mjs';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SALIDA_PDF = process.env.SALIDA_PDF || 'E:/Banco/GDM_NEXO_Mapa_del_Sistema.pdf';

const esc = (s) => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Parte un texto en renglones de a lo más `max` caracteres, por palabras. */
function envolver(texto, max) {
  const palabras = String(texto).split(/\s+/);
  const lineas = [];
  let actual = '';
  for (const p of palabras) {
    if (!actual) { actual = p; continue; }
    if ((actual + ' ' + p).length <= max) actual += ' ' + p;
    else { lineas.push(actual); actual = p; }
  }
  if (actual) lineas.push(actual);
  return lineas;
}

/* ═══════════════════════════════════════════════════════════════════════
   MAPA MENTAL — raíz al centro, ramas a los dos lados
   ═══════════════════════════════════════════════════════════════════════ */

const ANCHO = 1020;
const ALTO_UTIL = 700;        /* lo que cabe bajo el encabezado de la pagina */
const RAIZ_W = 150, RAIZ_H = 64;
const RAMA_W = 172, RAMA_H = 34;
const COL_HOJA = 200;         /* ancho de la columna de hojas */
const X_RAMA_DER = 628, X_HOJA_DER = 812;
const X_RAMA_IZQ = 392, X_HOJA_IZQ = 208;

/* Un modulo con pocas ramas dejaba media hoja en blanco: el mapa se dibuja con
 * un factor de escala que se busca por tanteo hasta llenar la pagina. */
function medidasDe(f) {
  const fs = Math.min(12.4, 9.6 * f);
  return {
    f, fs,
    lh: fs * 1.3,
    pad: 7 * f,
    sep: 15 * f,
    wrap: Math.max(22, Math.floor(COL_HOJA / (fs * 0.515))),
    fsRama: Math.min(15, 12.5 * Math.min(f, 1.22)),
    ramaH: RAMA_H * Math.min(f, 1.25),
  };
}

function medirRama(rama, m) {
  const hojas = rama.hojas.map((h) => envolver(h, m.wrap));
  const alto = hojas.reduce((s, l) => s + l.length * m.lh + m.pad, 0) + 6;
  return { hojas, alto: Math.max(alto, m.ramaH + 6) };
}

function medirLado(ramas, m) {
  const trozos = ramas.map((r) => medirRama(r, m));
  return { trozos, total: trozos.reduce((s, x) => s + x.alto + m.sep, 0) - m.sep };
}

function pintarLado(ramas, lado, m, color, borde, yInicio, raizX, raizY) {
  const der = lado === 'der';
  const xRama = der ? X_RAMA_DER : X_RAMA_IZQ;
  const xHoja = der ? X_HOJA_DER : X_HOJA_IZQ;
  let y = yInicio;
  let svg = '';

  ramas.trozos.forEach((t, i) => {
    const rama = ramas.ramas[i];
    const centro = y + t.alto / 2;
    const rx = der ? xRama : xRama - RAMA_W;
    const ry = centro - m.ramaH / 2;

    /* Conector raiz -> rama: una curva, que es lo que lo hace mapa mental y no
     * organigrama. */
    const x0 = der ? raizX + RAIZ_W / 2 : raizX - RAIZ_W / 2;
    const x1 = der ? rx : rx + RAMA_W;
    const dx = (x1 - x0) * 0.55;
    svg += `<path d="M ${x0} ${raizY} C ${x0 + dx} ${raizY}, ${x1 - dx} ${centro}, ${x1} ${centro}" `
         + `fill="none" stroke="${color}" stroke-width="2.6" opacity="0.75"/>`;

    svg += `<rect x="${rx}" y="${ry}" width="${RAMA_W}" height="${m.ramaH}" rx="9" fill="${color}"/>`;
    svg += `<text x="${rx + 10}" y="${centro + m.fsRama * 0.36}" font-size="${m.fsRama.toFixed(1)}" `
         + `font-weight="700" fill="#ffffff">${esc(rama.icono)}  ${esc(rama.titulo)}</text>`;

    let hy = y + 3;
    t.hojas.forEach((lineas) => {
      const altoHoja = lineas.length * m.lh;
      const hcy = hy + altoHoja / 2;
      const bx = der ? rx + RAMA_W : rx;
      const hx = der ? xHoja - 8 : xHoja + 8;
      const cdx = (hx - bx) * 0.5;
      svg += `<path d="M ${bx} ${centro} C ${bx + cdx} ${centro}, ${hx - cdx} ${hcy}, ${hx} ${hcy}" `
           + `fill="none" stroke="${borde}" stroke-width="1.3" opacity="0.9"/>`;
      svg += `<circle cx="${hx}" cy="${hcy}" r="2.4" fill="${color}" opacity="0.85"/>`;
      lineas.forEach((ln, k) => {
        svg += `<text x="${xHoja}" y="${hy + m.lh - m.fs * 0.28 + k * m.lh}" font-size="${m.fs.toFixed(1)}" `
             + `fill="#1f2937" text-anchor="${der ? 'start' : 'end'}">${esc(ln)}</text>`;
      });
      hy += altoHoja + m.pad;
    });

    y += t.alto + m.sep;
  });
  return svg;
}

function mapaMental(mod) {
  /* Se busca el factor mas grande que todavia cabe en la hoja. */
  let m = medidasDe(1), der = null, izq = null;
  for (let f = 1.5; f >= 0.84; f -= 0.02) {
    const mm = medidasDe(f);
    const d = medirLado(mod.derecha, mm);
    const i = medirLado(mod.izquierda, mm);
    if (Math.max(d.total, i.total) + 16 <= ALTO_UTIL || f <= 0.86) {
      m = mm; der = { ...d, ramas: mod.derecha }; izq = { ...i, ramas: mod.izquierda };
      break;
    }
  }

  const alto = Math.max(der.total, izq.total) + 16;
  const raizX = ANCHO / 2, raizY = alto / 2;

  let svg = `<svg viewBox="0 0 ${ANCHO} ${alto.toFixed(0)}" xmlns="http://www.w3.org/2000/svg" class="mapa">`;
  svg += `<defs><filter id="s" x="-20%" y="-20%" width="140%" height="140%">`
       + `<feDropShadow dx="0" dy="1.5" stdDeviation="1.6" flood-opacity="0.18"/></filter></defs>`;
  /* Un solo tamano de titulo para todas las ramas: el que hace caber al mas largo. */
  const largo = [...mod.derecha, ...mod.izquierda].reduce((x, r) => Math.max(x, r.titulo.length), 0);
  m.fsRama = Math.max(9.8, Math.min(m.fsRama, (RAMA_W - 18) / (0.56 * largo + 1.4)));

  svg += pintarLado(der, 'der', m, mod.color, mod.borde, (alto - der.total) / 2, raizX, raizY);
  svg += pintarLado(izq, 'izq', m, mod.color, mod.borde, (alto - izq.total) / 2, raizX, raizY);

  /* La raiz va encima de los conectores */
  svg += `<rect x="${raizX - RAIZ_W / 2}" y="${raizY - RAIZ_H / 2}" width="${RAIZ_W}" height="${RAIZ_H}" `
       + `rx="14" fill="#0f2f5c" filter="url(#s)"/>`;
  svg += `<text x="${raizX}" y="${raizY - 6}" font-size="22" text-anchor="middle">${esc(mod.icono)}</text>`;
  svg += `<text x="${raizX}" y="${raizY + 18}" font-size="13.5" font-weight="800" text-anchor="middle" `
       + `fill="#ffffff" letter-spacing="0.5">${esc(mod.titulo)}</text>`;
  svg += `</svg>`;
  return svg;
}

/* ═══════════════════════════════════════════════════════════════════════
   DIAGRAMA DE FLUJO — tres carriles de izquierda a derecha
   ═══════════════════════════════════════════════════════════════════════ */

const F_ANCHO = 900;   /* mas angosto = el SVG escala mas y se lee mejor */
const PASO_W = 128, PASO_H = 62, PASO_GAP = 22;
const RAMA_ALTO = 46;
const CARRIL_ALTO = PASO_H + RAMA_ALTO + 76;

const RELLENO = {
  inicio:  { bg: '#e0e7ff', borde: '#6366f1', texto: '#312e81' },
  proceso: { bg: '#ffffff', borde: '#94a3b8', texto: '#1f2937' },
  decision:{ bg: '#fef3c7', borde: '#d97706', texto: '#7c2d12' },
  dato:    { bg: '#ecfdf5', borde: '#10b981', texto: '#065f46' },
  doc:     { bg: '#f1f5f9', borde: '#64748b', texto: '#334155' },
  fin:     { bg: '#dcfce7', borde: '#16a34a', texto: '#14532d' },
  alerta:  { bg: '#fee2e2', borde: '#dc2626', texto: '#7f1d1d' },
  nota:    { bg: '#f8fafc', borde: '#cbd5e1', texto: '#475569' },
};

function cajaPaso(x, y, paso) {
  const t = RELLENO[paso.tipo] || RELLENO.proceso;
  const esDecision = paso.tipo === 'decision';
  let svg = '';
  if (esDecision) {
    /* Rombo achatado: un rombo de verdad desperdicia la mitad del ancho. */
    const cx = x + PASO_W / 2, cy = y + PASO_H / 2;
    svg += `<path d="M ${x} ${cy} L ${cx} ${y} L ${x + PASO_W} ${cy} L ${cx} ${y + PASO_H} Z" `
         + `fill="${t.bg}" stroke="${t.borde}" stroke-width="1.8"/>`;
  } else {
    svg += `<rect x="${x}" y="${y}" width="${PASO_W}" height="${PASO_H}" rx="9" `
         + `fill="${t.bg}" stroke="${t.borde}" stroke-width="1.8"/>`;
  }
  const lineas = envolver(paso.texto, esDecision ? 16 : 19);
  const n = lineas.length;
  const y0 = y + PASO_H / 2 - (n * 11.5) / 2 + 2;
  svg += `<text x="${x + PASO_W / 2}" y="${y0}" font-size="13" text-anchor="middle">${esc(paso.icono)}</text>`;
  lineas.forEach((ln, k) => {
    svg += `<text x="${x + PASO_W / 2}" y="${y0 + 14 + k * 11.5}" font-size="9.8" font-weight="600" `
         + `text-anchor="middle" fill="${t.texto}">${esc(ln)}</text>`;
  });
  return svg;
}

function cajaRama(x, y, rama) {
  const t = RELLENO[rama.tipo] || RELLENO.nota;
  const lineas = envolver(rama.texto, 22);
  const alto = Math.max(26, lineas.length * 10.5 + 10);
  let svg = `<rect x="${x}" y="${y}" width="${PASO_W}" height="${alto}" rx="7" `
          + `fill="${t.bg}" stroke="${t.borde}" stroke-width="1" stroke-dasharray="3 2"/>`;
  lineas.forEach((ln, k) => {
    svg += `<text x="${x + PASO_W / 2}" y="${y + 13 + k * 10.5}" font-size="8.6" text-anchor="middle" `
         + `fill="${t.texto}">${k === 0 ? esc(rama.icono) + ' ' : ''}${esc(ln)}</text>`;
  });
  return svg;
}

function carril(cfg, y0, color) {
  const n = cfg.pasos.length;
  const usado = n * PASO_W + (n - 1) * PASO_GAP;
  const x0 = Math.max(8, (F_ANCHO - usado) / 2);
  let svg = '';

  /* Título del carril */
  svg += `<rect x="8" y="${y0}" width="${F_ANCHO - 16}" height="19" rx="5" fill="${color}" opacity="0.12"/>`;
  svg += `<text x="16" y="${y0 + 13.5}" font-size="10.5" font-weight="800" fill="${color}" `
       + `letter-spacing="0.8">${esc(cfg.titulo)}</text>`;

  const yPaso = y0 + 26;
  cfg.pasos.forEach((paso, i) => {
    const x = x0 + i * (PASO_W + PASO_GAP);
    svg += cajaPaso(x, yPaso, paso);
    if (i < n - 1) {
      const xa = x + PASO_W + 4, xb = x + PASO_W + PASO_GAP - 4;
      svg += `<line x1="${xa}" y1="${yPaso + PASO_H / 2}" x2="${xb}" y2="${yPaso + PASO_H / 2}" `
           + `stroke="#64748b" stroke-width="1.8" marker-end="url(#flecha)"/>`;
    }
    if (paso.rama) {
      const yr = yPaso + PASO_H + 12;
      svg += `<line x1="${x + PASO_W / 2}" y1="${yPaso + PASO_H}" x2="${x + PASO_W / 2}" y2="${yr - 1}" `
           + `stroke="#94a3b8" stroke-width="1.1" stroke-dasharray="2 2"/>`;
      svg += cajaRama(x, yr, paso.rama);
    }
  });
  return svg;
}

function diagrama(flujo, mod) {
  const alto = flujo.carriles.length * CARRIL_ALTO + 66;
  let svg = `<svg viewBox="0 0 ${F_ANCHO} ${alto}" xmlns="http://www.w3.org/2000/svg" class="mapa">`;
  svg += `<defs><marker id="flecha" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" `
       + `markerHeight="6" orient="auto-start-reverse">`
       + `<path d="M 0 0 L 10 5 L 0 10 z" fill="#64748b"/></marker></defs>`;
  flujo.carriles.forEach((c, i) => { svg += carril(c, i * CARRIL_ALTO, mod.color); });

  /* El pie: lo que pasa solo, sin que nadie lo pida */
  const yp = flujo.carriles.length * CARRIL_ALTO + 2;
  svg += `<rect x="8" y="${yp}" width="${F_ANCHO - 16}" height="56" rx="8" fill="#0f2f5c" opacity="0.06" `
       + `stroke="#0f2f5c" stroke-opacity="0.25" stroke-width="1"/>`;
  svg += `<text x="18" y="${yp + 15}" font-size="9.5" font-weight="800" fill="#0f2f5c" `
       + `letter-spacing="0.6">LO QUE PASA SOLO</text>`;
  const w = (F_ANCHO - 36) / flujo.pie.length;
  flujo.pie.forEach((p, i) => {
    const x = 18 + i * w;
    const lineas = envolver(p.texto, 44);
    svg += `<text x="${x}" y="${yp + 32}" font-size="11">${esc(p.icono)}</text>`;
    lineas.forEach((ln, k) => {
      svg += `<text x="${x + 17}" y="${yp + 31 + k * 10.5}" font-size="8.8" fill="#334155">${esc(ln)}</text>`;
    });
  });
  svg += `</svg>`;
  return svg;
}

/* ═══════════════════════════════════════════════════════════════════════
   HTML
   ═══════════════════════════════════════════════════════════════════════ */

const hoy = new Date();
const dd = String(hoy.getDate()).padStart(2, '0');
const mm = String(hoy.getMonth() + 1).padStart(2, '0');
const FECHA = `${dd}/${mm}/${hoy.getFullYear()}`;

function encabezado(mod, titulo, cual) {
  return `<header class="enc" style="--c:${mod ? mod.color : '#0f2f5c'}">
    <div class="enc-izq"><span class="enc-ico">${mod ? esc(mod.icono) : '🗺️'}</span>
      <div><h2>${esc(titulo)}</h2>
      <p>${esc(cual)}</p></div></div>
    <div class="enc-der">GDM NEXO<br><span>${FECHA}</span></div>
  </header>`;
}

function paginaMapa(mod) {
  return `<section class="pagina">
    ${encabezado(mod, `Mapa mental — ${mod.titulo}`, mod.subtitulo)}
    <div class="lienzo">${mapaMental(mod)}</div>
    <footer class="pie">Cada rama es un grupo de funciones que existe en el sistema; cada hoja, lo que esa función hace.</footer>
  </section>`;
}

function paginaFlujo(mod, flujo) {
  return `<section class="pagina">
    ${encabezado(mod, `Diagrama de flujo — ${mod.titulo}`, flujo.titulo)}
    <div class="lienzo">${diagrama(flujo, mod)}</div>
    <footer class="pie">
      <span class="lg"><i style="background:#e0e7ff;border-color:#6366f1"></i>inicio</span>
      <span class="lg"><i style="background:#fff;border-color:#94a3b8"></i>proceso</span>
      <span class="lg"><i style="background:#fef3c7;border-color:#d97706"></i>decisión</span>
      <span class="lg"><i style="background:#ecfdf5;border-color:#10b981"></i>dato que queda</span>
      <span class="lg"><i style="background:#dcfce7;border-color:#16a34a"></i>fin</span>
      <span class="lg"><i style="background:#fee2e2;border-color:#dc2626"></i>se detiene</span>
      <span class="lg"><i style="background:#f8fafc;border-color:#cbd5e1;border-style:dashed"></i>nota</span>
    </footer>
  </section>`;
}

function paginaTabla(mod, tabla, parte, partes) {
  const filas = tabla.filas.map((f) => `<tr>
      <td class="fn">${esc(f[0])}</td>
      <td class="qu">${esc(f[1])}</td>
      <td class="co">${esc(f[2])}</td>
    </tr>`).join('');
  const sub = partes > 1 ? `${tabla.titulo} (${parte} de ${partes})` : tabla.titulo;
  return `<section class="pagina">
    ${encabezado(mod, `Qué hace y cómo lo hace — ${mod.titulo}`, sub)}
    <table class="tabla">
      <thead><tr><th style="width:17%">Función</th><th style="width:28%">Qué hace</th>
      <th style="width:55%">Cómo lo hace</th></tr></thead>
      <tbody>${filas}</tbody>
    </table>
  </section>`;
}

function partirTabla(tabla, porPagina) {
  const trozos = [];
  for (let i = 0; i < tabla.filas.length; i += porPagina) {
    trozos.push({ ...tabla, filas: tabla.filas.slice(i, i + porPagina) });
  }
  return trozos;
}

function paginaPortada() {
  const items = MODULOS.map((m) => `<div class="pcard" style="--c:${m.color};background:${m.colorSuave};border-color:${m.borde}">
      <span class="pico">${esc(m.icono)}</span>
      <h3>${esc(m.titulo)}</h3>
      <p>${[...m.derecha, ...m.izquierda].map((r) => esc(r.titulo)).join(' · ')}</p>
    </div>`).join('');
  const hojas = MODULOS.length;
  return `<section class="pagina portada">
    <div class="port-top">
      <div class="port-logo">🗺️</div>
      <div>
        <h1>Mapa del sistema</h1>
        <h2>GDM NEXO — ${hojas} módulos, función por función</h2>
        <p class="port-sub">Qué hace cada cosa y cómo lo hace: mapa mental, diagrama de flujo y referencia</p>
      </div>
      <div class="port-fecha">${FECHA}</div>
    </div>
    <div class="pcards">${items}</div>
    <div class="reglas3">
      <div><span>🥇</span><b>Un solo motor mueve existencias.</b> Compra, venta, traspaso, merma o ajuste:
        todos entran por la misma puerta, y por eso el kardex siempre cuadra con el stock.</div>
      <div><span>🧾</span><b>Cada documento deja su póliza.</b> El UUID es único en la empresa; la póliza
        nace cuadrada o no nace, y el asiento se arma con la cuenta asignada, no adivinada.</div>
      <div><span>🔒</span><b>Nada se borra, todo se corrige.</b> Nota de crédito, cancelación con motivo
        del SAT o movimiento contrario: el error queda a la vista y con rastro.</div>
    </div>
    <div class="port-nota">
      <b>Cómo leer esto.</b> De cada módulo hay tres hojas: el <b>mapa mental</b> —todas sus
      funciones de un vistazo—, el <b>diagrama de flujo</b> —el orden en que ocurren— y una
      <b>tabla</b> con el detalle de cómo está hecho. La última hoja dice dónde se tocan entre sí.
    </div>
  </section>`;
}

/** El contenido va en hoja aparte: con todos los módulos ya no cabe en la portada. */
function paginaContenido(indice) {
  const filas = indice.map((p) => `<li><span class="ipag">p. ${p.n}</span> <span class="iico">${esc(p.icono)}</span> ${esc(p.titulo)}<span class="idet">${esc(p.detalle)}</span></li>`).join('');
  return `<section class="pagina">
    ${encabezado(null, 'Contenido', `${indice.length} hojas · ${MODULOS.length} módulos`)}
    <div class="indice indice-hoja"><ol>${filas}</ol></div>
  </section>`;
}

/** Dibujo del sistema: cada modulo y lo que le entrega a la contabilidad. */
function diagramaEnlaces() {
  const ALTO = 420, ANCHO_D = 740;   /* mas angosto y mas alto: el SVG escala y se lee */
  const BW = 188, BH = 56, GAP = 36;
  const COL_IZQ = 8, COL_DER = ANCHO_D - BW - 8;
  const CX = ANCHO_D / 2, CY = ALTO / 2;
  const CW = 150, CH = 76;

  /* Modulo -> que le manda a la contabilidad. El orden pinta las dos columnas. */
  const SATELITES = [
    { icono: '🧾', titulo: 'Facturación', texto: 'ingreso 401 · IVA en 208 o 209', color: '#b45309' },
    { icono: '🛒', titulo: 'Compras', texto: 'inventario 115 o gasto 601 · IVA 119.01', color: '#047857' },
    { icono: '🏭', titulo: 'Almacén', texto: 'valuación del inventario y costo', color: '#1d4ed8' },
    { icono: '🧮', titulo: 'Punto de venta', texto: 'factura global del día', color: '#9d174d' },
    { icono: '👥', titulo: 'Nómina', texto: 'sueldos y su pasivo', color: '#be123c' },
    { icono: '🏦', titulo: 'Tesorería', texto: 'cobros, pagos y conciliación', color: '#0369a1' },
    { icono: '🗂️', titulo: 'XML del SAT', texto: 'la bóveda de donde salen las pólizas', color: '#0f766e' },
    { icono: '🛍️', titulo: 'Comercio electrónico', texto: 'el pedido pagado se factura', color: '#a21caf' },
  ];

  const mitad = Math.ceil(SATELITES.length / 2);
  const alturaCol = mitad * BH + (mitad - 1) * GAP;
  const y0 = (ALTO - alturaCol) / 2;

  let svg = `<svg viewBox="0 0 ${ANCHO_D} ${ALTO}" xmlns="http://www.w3.org/2000/svg" class="mapa">`;
  svg += `<defs><marker id="fl" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" `
       + `orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#64748b"/></marker></defs>`;

  SATELITES.forEach((m, i) => {
    const der = i >= mitad;
    const fila = der ? i - mitad : i;
    const x = der ? COL_DER : COL_IZQ;
    const y = y0 + fila * (BH + GAP);

    /* Flecha hacia el centro */
    const xa = der ? x : x + BW;
    const xb = der ? CX + CW / 2 + 4 : CX - CW / 2 - 4;
    const dx = (xb - xa) * 0.45;
    svg += `<path d="M ${xa} ${y + BH / 2} C ${xa + dx} ${y + BH / 2}, ${xb - dx} ${CY}, ${xb} ${CY}" `
         + `fill="none" stroke="${m.color}" stroke-width="1.8" opacity="0.7" marker-end="url(#fl)"/>`;

    svg += `<rect x="${x}" y="${y}" width="${BW}" height="${BH}" rx="10" fill="#ffffff" `
         + `stroke="${m.color}" stroke-width="1.8"/>`;
    svg += `<text x="${x + 11}" y="${y + 22}" font-size="11.5" font-weight="800" fill="${m.color}">`
         + `${esc(m.icono)}  ${esc(m.titulo)}</text>`;
    envolver(m.texto, 34).slice(0, 2).forEach((ln, k) => {
      svg += `<text x="${x + 11}" y="${y + 36 + k * 10.5}" font-size="8.8" fill="#475569">${esc(ln)}</text>`;
    });
  });

  svg += `<rect x="${CX - CW / 2}" y="${CY - CH / 2}" width="${CW}" height="${CH}" rx="14" `
       + `fill="#0f2f5c"/>`;
  svg += `<text x="${CX}" y="${CY - 10}" font-size="22" text-anchor="middle">📚</text>`;
  svg += `<text x="${CX}" y="${CY + 12}" font-size="12.5" font-weight="800" text-anchor="middle" `
       + `fill="#ffffff" letter-spacing="0.4">CONTABILIDAD</text>`;
  svg += `<text x="${CX}" y="${CY + 27}" font-size="8.6" text-anchor="middle" fill="#cbd5e1">`
       + `todo acaba aquí</text>`;
  svg += `</svg>`;
  return svg;
}

function paginaDibujo() {
  return `<section class="pagina">
    ${encabezado(null, 'El sistema de un vistazo', 'Cada módulo y lo que le entrega a la contabilidad')}
    <div class="dibujo">${diagramaEnlaces()}</div>
    <footer class="pie">Las flechas dicen qué le entrega cada módulo a la contabilidad; lo que los módulos
      se hacen entre sí va en la hoja siguiente.</footer>
  </section>`;
}

function paginaEnlaces() {
  const filas = ENLACES.filas.map((f) => `<tr>
      <td class="en-de">${esc(f.de)}</td>
      <td class="en-fl">${esc(f.icono)} ⟶</td>
      <td class="en-a">${esc(f.a)}</td>
      <td class="en-tx">${esc(f.texto)}</td>
    </tr>`).join('');
  return `<section class="pagina">
    ${encabezado(null, ENLACES.titulo, 'Lo que un módulo le hace al otro, sin que nadie lo pida')}
    <table class="tabla enlaces">
      <thead><tr><th>Desde</th><th></th><th>Hacia</th><th>Qué ocurre</th></tr></thead>
      <tbody>${filas}</tbody>
    </table>
    <div class="regla">🥇 ${esc(ENLACES.nota)}</div>
  </section>`;
}

const CSS = `
  * { box-sizing: border-box; }
  body { margin:0; font-family:"Segoe UI","Segoe UI Emoji",system-ui,sans-serif; color:#1f2937; }
  .pagina { width:1056px; height:816px; padding:16px 18px 14px; page-break-after:always;
            display:flex; flex-direction:column; overflow:hidden; }
  .pagina:last-child { page-break-after:auto; }
  .enc { display:flex; justify-content:space-between; align-items:flex-start;
         border-bottom:3px solid var(--c); padding:0 4px 7px; margin-bottom:8px; }
  .enc-izq { display:flex; gap:10px; align-items:center; }
  .enc-ico { font-size:26px; }
  .enc h2 { margin:0; font-size:19px; color:var(--c); letter-spacing:.2px; }
  .enc p { margin:1px 0 0; font-size:10.5px; color:#64748b; }
  .enc-der { text-align:right; font-size:11px; font-weight:800; font-style:italic;
             color:#0f2f5c; line-height:1.25; }
  .enc-der span { font-weight:600; font-style:normal; color:#64748b; }
  .lienzo { flex:1; display:flex; align-items:center; justify-content:center; min-height:0; }
  svg.mapa { width:100%; height:100%; max-height:100%; }
  .pie { border-top:1px solid #e2e8f0; padding-top:5px; margin-top:4px;
         font-size:8.6px; color:#64748b; display:flex; gap:14px; flex-wrap:wrap; }
  .lg { display:flex; align-items:center; gap:4px; }
  .lg i { width:11px; height:9px; border:1.4px solid; border-radius:2px; display:inline-block; }

  table.tabla { width:100%; border-collapse:collapse; font-size:11.1px; }
  table.tabla th { background:#0f2f5c; color:#fff; text-align:left; padding:7px 9px;
                   font-size:10.4px; letter-spacing:.4px; }
  table.tabla td { padding:9px 9px; border-bottom:1px solid #e5e7eb; vertical-align:top; line-height:1.5; }
  table.tabla tr:nth-child(even) td { background:#f8fafc; }
  td.fn { font-weight:700; color:#0f2f5c; }
  td.qu { color:#334155; }
  td.co { color:#475569; }
  .enlaces td.en-de, .enlaces td.en-a { font-weight:700; white-space:nowrap; }
  .enlaces td.en-fl { text-align:center; color:#64748b; white-space:nowrap; }
  .enlaces td.en-tx { color:#475569; }
  .dibujo { flex:1; min-height:0; display:flex; align-items:center; justify-content:center;
            margin-top:8px; }
  .dibujo svg { width:100%; height:100%; }
  .regla { margin-top:10px; background:#fffbeb; border:1.5px solid #fcd34d; border-radius:9px;
           padding:9px 12px; font-size:10.5px; color:#78350f; }

  .portada { justify-content:flex-start; }
  .indice { margin-top:16px; border:1px solid #e2e8f0; border-radius:12px; padding:10px 16px 12px;
            background:#fcfdff; }
  .indice h4 { margin:0 0 7px; font-size:10px; letter-spacing:1.4px; color:#0f2f5c; }
  .indice ol { margin:0; padding:0; list-style:none; columns:2; column-gap:30px; }
  .indice-hoja { margin-top:4px; border:0; background:transparent; padding:0; flex:1; }
  .indice-hoja ol { columns:2; column-gap:34px; }
  .indice-hoja li { font-size:11.4px; padding:4.6px 0; }
  .indice li { font-size:10.6px; color:#1f2937; padding:2.6px 0; break-inside:avoid;
               border-bottom:1px dotted #e2e8f0; }
  .ipag { display:inline-block; width:32px; font-weight:800; color:#b45309; font-size:9.4px; }
  .iico { font-size:10px; }
  .idet { color:#94a3b8; font-size:9px; margin-left:6px; }
  .port-top { display:flex; gap:16px; align-items:center; border-bottom:4px solid #0f2f5c;
              padding-bottom:12px; }
  .port-logo { font-size:52px; }
  .port-top h1 { margin:0; font-size:38px; color:#0f2f5c; letter-spacing:-.5px; }
  .port-top h2 { margin:2px 0 0; font-size:20px; color:#b45309; font-weight:700; }
  .port-sub { margin:5px 0 0; font-size:12px; color:#64748b; }
  .port-fecha { margin-left:auto; font-size:13px; font-weight:800; font-style:italic; color:#0f2f5c; }
  .pcards { display:flex; flex-wrap:wrap; gap:10px; margin-top:16px; }
  .pcard { flex:1 1 calc(25% - 10px); min-width:190px; border:2px solid; border-radius:12px;
           padding:9px 12px; }
  .pico { font-size:22px; }
  .pcard h3 { margin:2px 0 2px; font-size:14.5px; color:var(--c); letter-spacing:.3px; }
  .pcard p { margin:0; font-size:8.8px; color:#64748b; line-height:1.4; }
  .pcard ul { margin:0; padding-left:14px; }
  .pcard li { font-size:10.2px; color:#334155; margin-bottom:3px; }
  .reglas3 { display:flex; gap:12px; margin-top:14px; }
  .reglas3 > div { flex:1; background:#fffbeb; border:1px solid #fcd34d; border-radius:10px;
                   padding:9px 12px; font-size:9.6px; color:#78350f; line-height:1.45; }
  .reglas3 span { font-size:15px; display:block; margin-bottom:2px; }
  .reglas3 b { color:#92400e; }
  .port-nota { margin-top:auto; background:#f8fafc; border:1px solid #e2e8f0; border-left:5px solid #0f2f5c;
               border-radius:8px; padding:11px 14px; font-size:11px; color:#334155; line-height:1.5; }
`;

function html() {
  /* Se arman primero las paginas para poder numerar el indice de la portada. */
  const indice = [];
  const paginas = [];
  const anota = (icono, titulo, detalle) =>
    indice.push({ n: paginas.length + 3, icono, titulo, detalle });

  for (const mod of MODULOS) {
    const flujo = FLUJOS.find((f) => f.clave === mod.clave);
    const tabla = TABLAS.find((t) => t.clave === mod.clave);
    anota(mod.icono, `Mapa mental — ${mod.titulo}`, 'todas sus funciones de un vistazo');
    paginas.push(paginaMapa(mod));
    anota(mod.icono, `Diagrama de flujo — ${mod.titulo}`, flujo.titulo);
    paginas.push(paginaFlujo(mod, flujo));
    const trozos = partirTabla(tabla, 12);
    trozos.forEach((t, i) => {
      anota(mod.icono, `Qué hace y cómo lo hace — ${mod.titulo}`,
        trozos.length > 1 ? `${i + 1} de ${trozos.length}` : `${t.filas.length} funciones`);
      paginas.push(paginaTabla(mod, t, i + 1, trozos.length));
    });
  }
  anota('🗺️', 'El sistema de un vistazo', 'qué le entrega cada módulo');
  paginas.push(paginaDibujo());
  anota('🔗', ENLACES.titulo, 'lo que un módulo le hace al otro');
  paginas.push(paginaEnlaces());

  let cuerpo = paginaPortada() + paginaContenido(indice) + paginas.join('');
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
    <title>Mapa de módulos — GDM NEXO</title><style>${CSS}</style></head>
    <body>${cuerpo}</body></html>`;
}

/* ═══════════════════════════════════════════════════════════════════════
   IMPRIMIR
   ═══════════════════════════════════════════════════════════════════════ */

const archivoHtml = path.join(AQUI, 'revision', 'mapa.html');
fs.mkdirSync(path.dirname(archivoHtml), { recursive: true });
fs.writeFileSync(archivoHtml, html(), 'utf8');
console.log(`HTML: ${archivoHtml}`);

/* Playwright vive en la herramienta del IMSS; se importa por ruta porque NODE_PATH no aplica a modulos ESM. */
const RUTA_PW = process.env.RUTA_PLAYWRIGHT
  || path.join(AQUI, '..', 'imss-opinion', 'node_modules', 'playwright', 'index.js');
const pw = await import(pathToFileURL(RUTA_PW).href);
const chromium = pw.chromium || (pw.default && pw.default.chromium);  /* playwright es CommonJS: queda en .default */
const navegador = await chromium.launch();
const pagina = await navegador.newPage({ viewport: { width: 1056, height: 816 } });
await pagina.goto('file:///' + archivoHtml.replace(/\\/g, '/'));
await pagina.waitForTimeout(600);

/* PNG de cada página, para revisar el acomodo antes de dar nada por bueno.
 * Solo con --png: son archivos de trabajo, no van al repositorio. */
const desbordadas = await pagina.evaluate(() => [...document.querySelectorAll('.pagina')]
  .map((p, i) => ({ n: i + 1, sobra: Math.round(p.scrollHeight - p.clientHeight) }))
  .filter((x) => x.sobra > 1));
if (desbordadas.length) console.log('OJO, paginas que se desbordan:', JSON.stringify(desbordadas));
else console.log('ninguna pagina se desborda');

const secciones = await pagina.$$('.pagina');
console.log(`páginas: ${secciones.length}`);
if (process.argv.includes('--png')) {
  const dir = path.join(AQUI, 'revision');
  fs.mkdirSync(dir, { recursive: true });
  for (let i = 0; i < secciones.length; i++) {
    await secciones[i].screenshot({ path: path.join(dir, `pagina-${String(i + 1).padStart(2, '0')}.png`) });
  }
  console.log(`capturas en ${dir}`);
}

fs.mkdirSync(path.dirname(SALIDA_PDF), { recursive: true });
await pagina.pdf({
  path: SALIDA_PDF,
  width: '11in',          /* carta horizontal exacta */
  height: '8.5in',
  printBackground: true,
  margin: { top: '0', right: '0', bottom: '0', left: '0' },
});
await navegador.close();

const kb = Math.round(fs.statSync(SALIDA_PDF).size / 1024);
console.log(`PDF: ${SALIDA_PDF} (${kb} KB)`);
