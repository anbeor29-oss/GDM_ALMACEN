/**
 * PDF de un CFDI de la bóveda — la representación impresa que se ve al dar clic
 * en el folio verde de «CFDI (XML del SAT)», en archivo.
 *
 * SALE DEL XML Y DE NADA MÁS
 * Los comprobantes de la bóveda son de terceros (recibidos) o ya timbrados
 * (emitidos): no hay datos de la base que mezclar. Todo lo que se imprime se lee
 * del XML —emisor, receptor, conceptos, impuestos, timbre—, así que el PDF dice
 * exactamente lo mismo que el documento fiscal. No lleva el logo de nadie: no es
 * la factura del proveedor con su diseño, es la representación que arma NEXO, y
 * así lo dice al pie. El documento con validez sigue siendo el XML.
 *
 * LAS FECHAS VAN COMO LAS TRAE EL CFDI
 * El atributo Fecha del XML ya es la hora local del emisor: se reescribe a
 * DD/MM/AAAA sin pasarla por ninguna zona horaria (una factura del día 2 a las
 * 23:00 no puede salir del día 3).
 */
import PDFDocument from 'pdfkit';
import { parseStringPromise, processors } from 'xml2js';
import { buildQrSatPng, montoEnLetra, FORMA_PAGO, METODO_PAGO } from '../cfdi/pdf-helpers';
import { pieNexoEnTodasLasPaginas } from '../../utils/pie-nexo';
import { xmlParaDescarga } from './descarga.service';

/* ─────────────────────────── lectura del XML ─────────────────────────── */

const at = (n: any, a: string): string => (n?.$?.[a] ?? '').toString();
const uno = (n: any, h: string): any => (Array.isArray(n?.[h]) ? n[h][0] : undefined);
const todos = (n: any, h: string): any[] => (Array.isArray(n?.[h]) ? n[h] : []);

export interface CfdiLeido {
  tipo: string; serie: string; folio: string; fecha: string;
  subtotal: string; descuento: string; total: string; moneda: string; tipoCambio: string;
  metodoPago: string; formaPago: string; lugarExpedicion: string; exportacion: string;
  totalTraslados: string; totalRetenciones: string;
  emisor: { rfc: string; nombre: string; regimen: string };
  receptor: { rfc: string; nombre: string; uso: string; domicilio: string; regimen: string };
  conceptos: Array<{ clave: string; cantidad: string; unidad: string; descripcion: string;
    valorUnitario: string; importe: string; descuento: string; iva: string }>;
  relaciones: Array<{ tipo: string; uuids: string[] }>;
  pagos: Array<{ fecha: string; forma: string; moneda: string; tipoCambio: string; monto: string;
    docs: Array<{ idDoc: string; serie: string; folio: string; moneda: string; parcialidad: string;
      saldoAnt: string; pagado: string; saldoInsoluto: string }> }>;
  timbre: { uuid: string; fechaTimbrado: string; rfcProv: string; selloCfd: string; selloSat: string;
    noCertSat: string; version: string };
  noCertificado: string;
}

/** Lee lo que se imprime. Sin importar el prefijo de los namespaces (cfdi:, pago20:…). */
export async function leerCfdi(xml: string): Promise<CfdiLeido> {
  const raiz = await parseStringPromise(xml, {
    tagNameProcessors: [processors.stripPrefix],
    attrNameProcessors: [],
    explicitArray: true,
  });
  const c = raiz?.Comprobante;
  if (!c) throw new Error('El archivo no es un CFDI: no trae el nodo Comprobante.');
  const em = uno(c, 'Emisor');
  const re = uno(c, 'Receptor');
  const imp = uno(c, 'Impuestos');
  const comp = uno(c, 'Complemento');
  const tfd = uno(comp, 'TimbreFiscalDigital');
  const pagosNodo = uno(comp, 'Pagos');

  const tasaIva = (cn: any): string => {
    const tr = uno(uno(uno(cn, 'Impuestos'), 'Traslados'), 'Traslado');
    const t = at(tr, 'TasaOCuota');
    if (!t) return at(tr, 'TipoFactor') === 'Exento' ? 'Exento' : '';
    return `${Math.round(Number(t) * 10000) / 100}%`;
  };

  return {
    tipo: at(c, 'TipoDeComprobante'), serie: at(c, 'Serie'), folio: at(c, 'Folio'), fecha: at(c, 'Fecha'),
    subtotal: at(c, 'SubTotal'), descuento: at(c, 'Descuento'), total: at(c, 'Total'),
    moneda: at(c, 'Moneda') || 'MXN', tipoCambio: at(c, 'TipoCambio'),
    metodoPago: at(c, 'MetodoPago'), formaPago: at(c, 'FormaPago'),
    lugarExpedicion: at(c, 'LugarExpedicion'), exportacion: at(c, 'Exportacion'),
    totalTraslados: at(imp, 'TotalImpuestosTrasladados'), totalRetenciones: at(imp, 'TotalImpuestosRetenidos'),
    emisor: { rfc: at(em, 'Rfc'), nombre: at(em, 'Nombre'), regimen: at(em, 'RegimenFiscal') },
    receptor: {
      rfc: at(re, 'Rfc'), nombre: at(re, 'Nombre'), uso: at(re, 'UsoCFDI'),
      domicilio: at(re, 'DomicilioFiscalReceptor'), regimen: at(re, 'RegimenFiscalReceptor'),
    },
    conceptos: todos(uno(c, 'Conceptos'), 'Concepto').map((x) => ({
      clave: at(x, 'ClaveProdServ'), cantidad: at(x, 'Cantidad'),
      unidad: at(x, 'ClaveUnidad') || at(x, 'Unidad'),
      // Renta de inmuebles: la cuenta predial (puede haber varias) se imprime
      // bajo la descripción, tal como viene en Concepto/CuentaPredial.
      descripcion: at(x, 'Descripcion') + todos(x, 'CuentaPredial')
        .map((p) => at(p, 'Numero')).filter(Boolean).map((n) => `\nCuenta predial: ${n}`).join(''),
      valorUnitario: at(x, 'ValorUnitario'), importe: at(x, 'Importe'), descuento: at(x, 'Descuento'),
      iva: tasaIva(x),
    })),
    relaciones: todos(c, 'CfdiRelacionados').map((r) => ({
      tipo: at(r, 'TipoRelacion'),
      uuids: todos(r, 'CfdiRelacionado').map((u) => at(u, 'UUID')),
    })),
    pagos: todos(pagosNodo, 'Pago').map((p) => ({
      fecha: at(p, 'FechaPago'), forma: at(p, 'FormaDePagoP'), moneda: at(p, 'MonedaP') || 'MXN',
      tipoCambio: at(p, 'TipoCambioP'), monto: at(p, 'Monto'),
      docs: todos(p, 'DoctoRelacionado').map((d) => ({
        idDoc: at(d, 'IdDocumento'), serie: at(d, 'Serie'), folio: at(d, 'Folio'),
        moneda: at(d, 'MonedaDR') || 'MXN', parcialidad: at(d, 'NumParcialidad'),
        saldoAnt: at(d, 'ImpSaldoAnt'), pagado: at(d, 'ImpPagado'), saldoInsoluto: at(d, 'ImpSaldoInsoluto'),
      })),
    })),
    timbre: {
      uuid: at(tfd, 'UUID'), fechaTimbrado: at(tfd, 'FechaTimbrado'), rfcProv: at(tfd, 'RfcProvCertif'),
      selloCfd: at(tfd, 'SelloCFD'), selloSat: at(tfd, 'SelloSAT'), noCertSat: at(tfd, 'NoCertificadoSAT'),
      version: at(tfd, 'Version') || '1.1',
    },
    noCertificado: at(c, 'NoCertificado'),
  };
}

/* ─────────────────────────── formatos ─────────────────────────── */

/** '2026-12-02T23:10:05' → '02/12/2026 23:10'. Sin zona horaria: la del CFDI. */
export function fechaCfdi(s: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(s || '');
  if (!m) return s || '—';
  return `${m[3]}/${m[2]}/${m[1]}${m[4] ? ` ${m[4]}:${m[5]}` : ''}`;
}

const dinero = (v: string | number, moneda = 'MXN'): string => {
  const n = Number(v);
  if (v === '' || v === null || v === undefined || !Number.isFinite(n)) return '—';
  const s = n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return moneda === 'MXN' ? `$${s}` : `${s} ${moneda}`;
};
const cantidad = (v: string): string => {
  const n = Number(v);
  return Number.isFinite(n) ? n.toLocaleString('es-MX', { maximumFractionDigits: 6 }) : v;
};
const formaTxt = (c: string) => (c ? `${c} — ${FORMA_PAGO[c] || 'Otra'}` : '—');
const metodoTxt = (c: string) => (c ? `${c} — ${METODO_PAGO[c] || ''}` : '—');

const TITULO: Record<string, [string, string]> = {
  I: ['FACTURA', '#1e40af'],
  E: ['NOTA DE CRÉDITO', '#be123c'],
  P: ['COMPLEMENTO DE PAGO', '#047857'],
  N: ['RECIBO DE NÓMINA', '#6d28d9'],
  T: ['TRASLADO', '#475569'],
};
const TIPO_RELACION: Record<string, string> = {
  '01': 'Nota de crédito de los documentos relacionados',
  '02': 'Nota de débito de los documentos relacionados',
  '03': 'Devolución de mercancía sobre facturas o traslados previos',
  '04': 'Sustitución de los CFDI previos',
  '05': 'Traslados de mercancías facturados previamente',
  '06': 'Factura generada por los traslados previos',
  '07': 'CFDI por aplicación de anticipo',
};

/** Cadena original del complemento de certificación digital del SAT (TFD 1.1). */
export function cadenaTimbre(t: CfdiLeido['timbre']): string {
  if (!t.uuid) return '';
  return `||${t.version}|${t.uuid}|${t.fechaTimbrado}|${t.rfcProv}|${t.selloCfd}|${t.noCertSat}||`;
}

/* ─────────────────────────── dibujo ─────────────────────────── */

const IZQ = 40;
const DER = 572;            // carta: 612 - 40
const ANCHO = DER - IZQ;
const LIMITE = 712;         // deja sitio al pie de NEXO
const GRIS = '#6b7280';

interface Col { t: string; w: number; a?: 'left' | 'right' | 'center'; mono?: boolean }

/** Tabla con salto de página que repite el encabezado. Devuelve la Y final. */
function tabla(doc: any, y: number, cols: Col[], filas: string[][], color: string): number {
  const encabezado = (yy: number) => {
    doc.rect(IZQ, yy, ANCHO, 16).fill(color);
    let x = IZQ;
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#ffffff');
    for (const c of cols) {
      doc.text(c.t, x + 3, yy + 4.5, { width: c.w - 6, align: c.a || 'left' });
      x += c.w;
    }
    return yy + 16;
  };
  y = encabezado(y);
  for (const f of filas) {
    doc.fontSize(7.5);
    const alto = Math.max(...cols.map((c, i) => {
      doc.font(c.mono ? 'Courier' : 'Helvetica');
      return doc.heightOfString(f[i] || '', { width: c.w - 6 });
    })) + 6;
    if (y + alto > LIMITE) { doc.addPage(); y = encabezado(40); }
    let x = IZQ;
    for (let i = 0; i < cols.length; i++) {
      const c = cols[i];
      doc.font(c.mono ? 'Courier' : 'Helvetica').fontSize(7.5).fillColor(c.mono ? GRIS : '#111827')
        .text(f[i] || '', x + 3, y + 3, { width: c.w - 6, align: c.a || 'left' });
      x += c.w;
    }
    y += alto;
    doc.moveTo(IZQ, y).lineTo(DER, y).lineWidth(0.4).strokeColor('#e5e7eb').stroke();
  }
  return y;
}

/** Si lo que sigue no cabe, página nueva. */
function sitio(doc: any, y: number, alto: number): number {
  if (y + alto > LIMITE) { doc.addPage(); return 40; }
  return y;
}

/** Arma el PDF a partir del XML. Pura: no toca la base. */
export async function pdfDeCfdi(xml: string): Promise<Buffer> {
  const f = await leerCfdi(xml);
  const [titulo, color] = TITULO[f.tipo] || ['COMPROBANTE FISCAL', '#1e40af'];
  const qr = await buildQrSatPng({
    uuid: f.timbre.uuid, rfcEmisor: f.emisor.rfc, rfcReceptor: f.receptor.rfc,
    total: f.total, selloCfd: f.timbre.selloCfd,
  });

  const doc: any = new PDFDocument({
    size: 'LETTER', margin: 40, bufferPages: true,
    info: { Title: `${titulo} ${[f.serie, f.folio].filter(Boolean).join('-') || f.timbre.uuid}`, Creator: 'GDM NEXO' },
  });
  const partes: Buffer[] = [];
  doc.on('data', (b: Buffer) => partes.push(b));
  const fin = new Promise<Buffer>((ok) => doc.on('end', () => ok(Buffer.concat(partes))));

  /* ── Encabezado: título y emisor a la izquierda; datos a la derecha ── */
  const cajaX = 362, cajaW = DER - cajaX;
  doc.font('Helvetica-Bold').fontSize(18).fillColor(color).text(titulo, IZQ, 40, { width: 310 });
  doc.font('Helvetica-Bold').fontSize(10).fillColor('#111827').text(f.emisor.nombre || '—', IZQ, doc.y + 4, { width: 310 });
  doc.font('Helvetica').fontSize(8.5).fillColor(GRIS).text(`RFC: ${f.emisor.rfc}`, IZQ, doc.y + 2, { width: 310 });
  if (f.emisor.regimen) doc.text(`Régimen fiscal ${f.emisor.regimen}`, { width: 310 });
  if (f.lugarExpedicion) doc.text(`Lugar de expedición (CP): ${f.lugarExpedicion}`, { width: 310 });
  const yIzq = doc.y;

  const datos: Array<[string, string]> = [
    ['FOLIO', [f.serie, f.folio].filter(Boolean).join('-') || '—'],
    ['FECHA', fechaCfdi(f.fecha)],
  ];
  if (f.formaPago) datos.push(['FORMA PAGO', formaTxt(f.formaPago)]);
  if (f.metodoPago) datos.push(['MÉTODO', metodoTxt(f.metodoPago)]);
  datos.push(['MONEDA', f.moneda + (f.tipoCambio && f.moneda !== 'MXN' ? ` · TC ${f.tipoCambio}` : '')]);
  datos.push(['TIPO', f.tipo || '—']);
  if (f.noCertificado) datos.push(['CERT. EMISOR', f.noCertificado]);
  let yc = 44;
  doc.fontSize(7.5);
  const altoCaja = datos.length * 11 + 30;
  doc.roundedRect(cajaX, 40, cajaW, altoCaja, 4).lineWidth(0.6).strokeColor('#d1d5db').stroke();
  for (const [k, v] of datos) {
    doc.font('Helvetica').fillColor(GRIS).text(k, cajaX + 6, yc, { width: 62 });
    doc.font(k === 'FOLIO' ? 'Helvetica-Bold' : 'Helvetica').fillColor('#111827')
      .text(v, cajaX + 70, yc, { width: cajaW - 76 });
    yc += 11;
  }
  doc.font('Helvetica').fillColor(GRIS).text('UUID (FOLIO FISCAL)', cajaX + 6, yc + 2, { width: cajaW - 12 });
  doc.font('Courier').fontSize(7).fillColor('#111827').text(f.timbre.uuid || '—', cajaX + 6, yc + 12, { width: cajaW - 12 });

  let y = Math.max(yIzq, 40 + altoCaja) + 8;
  doc.moveTo(IZQ, y).lineTo(DER, y).lineWidth(1.5).strokeColor(color).stroke();
  y += 8;

  /* ── Receptor ── */
  doc.font('Helvetica-Bold').fontSize(7.5).fillColor(GRIS).text('RECEPTOR', IZQ, y);
  doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#111827').text(f.receptor.nombre || '—', IZQ, doc.y + 1, { width: ANCHO });
  const detRec = [
    `RFC: ${f.receptor.rfc}`,
    f.receptor.domicilio && `CP: ${f.receptor.domicilio}`,
    f.receptor.regimen && `Régimen ${f.receptor.regimen}`,
    f.receptor.uso && `Uso CFDI ${f.receptor.uso}`,
  ].filter(Boolean).join(' · ');
  doc.font('Helvetica').fontSize(8).fillColor(GRIS).text(detRec, IZQ, doc.y + 1, { width: ANCHO });
  y = doc.y + 6;
  doc.moveTo(IZQ, y).lineTo(DER, y).lineWidth(0.4).strokeColor('#e5e7eb').stroke();
  y += 8;

  /* ── CFDI relacionados ── */
  for (const r of f.relaciones) {
    const alto = 14 + r.uuids.length * 10 + 6;
    y = sitio(doc, y, alto);
    doc.roundedRect(IZQ, y, ANCHO, alto, 4).lineWidth(0.6).strokeColor(color).stroke();
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor(color)
      .text(`CFDI RELACIONADO — ${r.tipo} ${TIPO_RELACION[r.tipo] || ''}`, IZQ + 6, y + 4, { width: ANCHO - 12 });
    let yu = y + 15;
    for (const u of r.uuids) {
      doc.font('Courier').fontSize(7.5).fillColor('#111827').text(u, IZQ + 6, yu, { width: ANCHO - 12 });
      yu += 10;
    }
    y += alto + 8;
  }

  /* ── Complemento de pago ── */
  if (f.tipo === 'P' && f.pagos.length) {
    for (const p of f.pagos) {
      y = sitio(doc, y, 70);
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(GRIS).text('DATOS DEL PAGO', IZQ, y);
      y += 11;
      doc.font('Helvetica').fontSize(8).fillColor('#111827')
        .text(`Fecha: ${fechaCfdi(p.fecha)}   ·   Forma: ${formaTxt(p.forma)}   ·   Moneda: ${p.moneda}` +
          (p.tipoCambio && p.moneda !== 'MXN' ? ` (TC ${p.tipoCambio})` : ''), IZQ, y, { width: ANCHO });
      y = doc.y + 3;
      doc.font('Helvetica-Bold').fontSize(10).fillColor(color).text(`Monto pagado: ${dinero(p.monto, p.moneda)}`, IZQ, y);
      y = doc.y + 1;
      doc.font('Helvetica-Oblique').fontSize(7.5).fillColor(GRIS)
        .text(`Importe con letra: ${montoEnLetra(Number(p.monto) || 0, p.moneda)}`, IZQ, y, { width: ANCHO });
      y = doc.y + 6;
      y = tabla(doc, y, [
        { t: 'Folio', w: 62 }, { t: 'UUID', w: 170, mono: true }, { t: 'Moneda', w: 42, a: 'center' },
        { t: 'Parc.', w: 32, a: 'center' }, { t: 'Saldo ant.', w: 76, a: 'right' },
        { t: 'Imp. pagado', w: 76, a: 'right' }, { t: 'Saldo insoluto', w: 74, a: 'right' },
      ], p.docs.map((d) => [
        [d.serie, d.folio].filter(Boolean).join('-') || '—', d.idDoc, d.moneda, d.parcialidad,
        dinero(d.saldoAnt, d.moneda), dinero(d.pagado, d.moneda), dinero(d.saldoInsoluto, d.moneda),
      ]), color) + 10;
    }
  }

  /* ── Conceptos (en un complemento de pago es el renglón genérico «Pago»: se omite) ── */
  if (f.tipo !== 'P' && f.conceptos.length) {
    y = tabla(doc, y, [
      { t: 'Cant.', w: 44, a: 'right' }, { t: 'Descripción', w: 190 }, { t: 'Unidad', w: 40 },
      { t: 'Clave SAT', w: 54 }, { t: 'P. Unit.', w: 70, a: 'right' }, { t: 'IVA', w: 40, a: 'right' },
      { t: 'Importe', w: 94, a: 'right' },
    ], f.conceptos.map((x) => [
      cantidad(x.cantidad), x.descripcion, x.unidad, x.clave, dinero(x.valorUnitario, f.moneda), x.iva,
      dinero(x.importe, f.moneda),
    ]), color) + 8;

    /* Totales a la derecha, importe con letra a la izquierda */
    const renglones: Array<[string, string]> = [['Subtotal', dinero(f.subtotal, f.moneda)]];
    if (Number(f.descuento) > 0) renglones.push(['Descuento', `-${dinero(f.descuento, f.moneda)}`]);
    if (Number(f.totalTraslados) > 0) renglones.push(['Impuestos trasladados', dinero(f.totalTraslados, f.moneda)]);
    if (Number(f.totalRetenciones) > 0) renglones.push(['Impuestos retenidos', `-${dinero(f.totalRetenciones, f.moneda)}`]);
    y = sitio(doc, y, renglones.length * 12 + 26);
    const tx = 372, tw = DER - tx;
    let yt = y;
    for (const [k, v] of renglones) {
      doc.font('Helvetica').fontSize(8.5).fillColor(GRIS).text(k, tx, yt, { width: 110 });
      doc.fillColor('#111827').text(v, tx + 110, yt, { width: tw - 110, align: 'right' });
      yt += 12;
    }
    doc.rect(tx, yt, tw, 16).fill(color);
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#ffffff')
      .text(f.tipo === 'E' ? 'TOTAL NC' : 'TOTAL', tx + 4, yt + 4, { width: 100 })
      .text(`${dinero(f.total, f.moneda)} ${f.moneda === 'MXN' ? 'MXN' : ''}`.trim(), tx + 100, yt + 4, { width: tw - 104, align: 'right' });
    doc.font('Helvetica-Oblique').fontSize(7.5).fillColor(GRIS)
      .text(`Importe con letra: ${montoEnLetra(Number(f.total) || 0, f.moneda)}`, IZQ, y, { width: tx - IZQ - 14 });
    y = Math.max(yt + 16, doc.y) + 12;
  }

  /* ── Timbre fiscal digital ── */
  const cadena = cadenaTimbre(f.timbre);
  doc.fontSize(6.3);
  const anchoTexto = ANCHO - 100;
  const altoTimbre = 34 + ['Sello digital del CFDI: ' + f.timbre.selloCfd, 'Sello del SAT: ' + f.timbre.selloSat,
    'Cadena original del complemento de certificación digital del SAT: ' + cadena]
    .reduce((a, s) => a + doc.font('Courier').heightOfString(s, { width: anchoTexto }) + 3, 0);
  y = sitio(doc, y, Math.max(altoTimbre, 100));
  doc.moveTo(IZQ, y).lineTo(DER, y).lineWidth(0.6).strokeColor(color).stroke();
  y += 5;
  if (qr) doc.image(qr, IZQ, y, { width: 90, height: 90 });
  const xt = IZQ + 100;
  doc.font('Helvetica-Bold').fontSize(7.5).fillColor(color)
    .text('TIMBRE FISCAL DIGITAL DEL SAT', xt, y, { width: anchoTexto });
  doc.font('Helvetica').fontSize(7).fillColor('#111827')
    .text(`UUID: ${f.timbre.uuid || '—'}   ·   Timbrado: ${fechaCfdi(f.timbre.fechaTimbrado)}   ·   ` +
      `Cert. SAT: ${f.timbre.noCertSat || '—'}   ·   PAC: ${f.timbre.rfcProv || '—'}`, xt, doc.y + 2, { width: anchoTexto });
  for (const [k, v] of [['Sello digital del CFDI', f.timbre.selloCfd], ['Sello del SAT', f.timbre.selloSat],
    ['Cadena original del complemento de certificación digital del SAT', cadena]] as Array<[string, string]>) {
    doc.font('Helvetica-Bold').fontSize(6.3).fillColor(GRIS).text(`${k}:`, xt, doc.y + 3, { width: anchoTexto });
    doc.font('Courier').fontSize(6.3).fillColor('#374151').text(v || '—', xt, doc.y, { width: anchoTexto });
  }
  y = Math.max(doc.y, y + 92) + 8;
  y = sitio(doc, y, 20);
  doc.font('Helvetica').fontSize(7).fillColor(GRIS).text(
    'Este documento es una representación impresa de un CFDI, armada por NEXO a partir de su XML. ' +
    'El comprobante con validez fiscal es el XML; se puede verificar en el portal del SAT con el código QR.',
    IZQ, y, { width: ANCHO, align: 'center' });

  pieNexoEnTodasLasPaginas(doc);
  doc.end();
  return fin;
}

/** El PDF de un comprobante de la bóveda de la empresa, con el mismo nombre que su XML. */
export async function pdfParaDescarga(companyId: string, id: string): Promise<
  { estado: 'ok'; pdf: Buffer; nombre: string } | { estado: 'falta'; motivo: string }
> {
  const r = await xmlParaDescarga(companyId, id);
  if (r.estado !== 'ok') return r;
  try {
    return { estado: 'ok', pdf: await pdfDeCfdi(r.xml), nombre: r.nombre.replace(/\.xml$/i, '.pdf') };
  } catch (e: any) {
    return { estado: 'falta', motivo: `No se pudo leer el XML para armar el PDF: ${e?.message || e}` };
  }
}
