/**
 * La cotización en EXCEL — la MISMA hoja que la casa llena a mano.
 *
 * POR QUÉ ESTE ARCHIVO SE REESCRIBIÓ
 * La primera versión era una tabla limpia de siete columnas. Puesta al lado de
 * «COTIZACIÓN 2688.xlsx» —el formato que PROKINESPORT lleva años mandando— no
 * se parecía en nada: ni la retícula, ni el recuadro del cliente, ni las
 * bandas. Y el formato NO es decoración: el cliente que recibe la hoja
 * reconoce el documento antes de leerlo, y quien la llena sabe de memoria en
 * qué celda va cada cosa. Así que la hoja se copió **medida por medida** del
 * original.
 *
 * LO QUE SE COPIÓ, Y DE DÓNDE SALIÓ CADA NÚMERO
 *   · Los anchos de las NUEVE columnas (A=10.6 … I=13.4) y las combinaciones:
 *     la descripción es C:E, el cliente A:G, el folio H:I. Medidos del archivo.
 *   · Las bandas en VERDE OLIVO con letra blanca: en el original son el color
 *     `accent3` del tema «Office 2007 - 2010», que es #9BBB59. El título
 *     «COTIZACIÓN» es gris (#808080), que es el blanco del tema oscurecido al
 *     50 %.
 *   · El recuadro de arriba: CLIENTE a la izquierda con su domicilio, y a la
 *     derecha FOLIO en grande y debajo FECHA.
 *   · La terna Vigencia · Condiciones · Vendedor, cada una en su cajón.
 *   · ONCE renglones de captura aunque la cotización traiga tres: el cuadro
 *     conserva su forma, como en la hoja de la casa.
 *   · El formato de moneda contable del original, con el signo pegado a la
 *     orilla: `_-"$"* #,##0.00_-;…`.
 *
 * EL DESCUENTO, YA COMO EN LA HOJA DE LA CASA
 * En la hoja de PROKINESPORT el descuento es un PORCENTAJE y el importe sale de
 * `=(F*G)-((F*G)*H)`. Durante un tiempo NEXO lo guardó como importe en pesos y
 * esta columna llevaba pesos con la fórmula `=(F*G)-H`: la misma cuenta, pero
 * la columna significaba otra cosa que en el original. Desde el 06/12/2026 el
 * descuento se captura en por ciento (`cotizacion_lineas.descuento_pct`), así
 * que la celda lleva el por ciento con formato `0.00%` y la fórmula es la del
 * original. Una cotización capturada ANTES, en pesos, trae su por ciento
 * deducido por la migración: la hoja sigue cuadrando.
 *
 * POR QUÉ FÓRMULAS Y NO CIFRAS
 * El PDF es lo que se le manda al cliente: cerrado. El Excel es para la casa —
 * el vendedor que mueve un precio antes de mandarla—. Una hoja donde los
 * totales son cifras pegadas miente en cuanto alguien toca un renglón.
 *
 * MISMO ORIGEN QUE EL PAPEL. Lee la cotización ya armada y los mismos datos de
 * empresa y de pie (`cotizacion_config`) que el PDF: si mañana cambia el
 * formato, cambia en los dos. Lo que no puede pasar es que el papel y la hoja
 * digan cifras distintas.
 */

import ExcelJS from 'exceljs';
import { query } from '../../config/database';
import { sellarNexo } from '../../utils/excel-nexo';
import { fechaMx } from '../../utils/fecha-mx';

/** Verde olivo de las bandas: `accent3` del tema del archivo original. */
const OLIVO = 'FF9BBB59';
/** El gris del título: el blanco del tema, oscurecido al 50 %. */
const GRIS_TITULO = 'FF808080';
const BLANCO = 'FFFFFFFF';
/** Moneda contable, tal cual viene en la hoja de la casa. */
const DINERO = '_-"$"* #,##0.00_-;-"$"* #,##0.00_-;_-"$"* "-"??_-;_-@_-';
/** Renglones de captura que conserva el cuadro aunque sobren. */
const RENGLONES_MINIMOS = 11;

const LETRA = { name: 'Calibri', size: 11 };
const n = (v: any) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** El marco del cuadro: fino, como el del original. */
const FINO: Partial<ExcelJS.Borders> = {
  top: { style: 'thin' }, left: { style: 'thin' },
  bottom: { style: 'thin' }, right: { style: 'thin' },
};

export async function excelDeCotizacion(companyId: string, cot: any): Promise<Buffer> {
  const emp = (await query<any>(
    `SELECT business_name, rfc, street, ext_number, neighborhood, postal_code,
            city, municipality, state, logo_data, logo_mimetype
       FROM companies WHERE id = $1`, [companyId])).rows[0] || {};
  const cfg = (await query<any>(
    `SELECT condiciones, firma_nombre, firma_puesto, banco_texto
       FROM cotizacion_config WHERE company_id = $1`, [companyId])).rows[0] || {};

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(`COT-${cot.folio}`, {
    pageSetup: {
      /* Carta es el `undefined` de ExcelJS: no se pone. */
      orientation: 'portrait',
      fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      horizontalCentered: true,
      showGridLines: false,
      margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 },
    },
  });

  /* Los anchos del original. Nueve columnas: la descripción ocupa C:E. */
  const ANCHOS = [10.6, 7.9, 13.4, 12.1, 13.0, 8.1, 12.1, 10.9, 13.4];
  ANCHOS.forEach((w, i) => { ws.getColumn(i + 1).width = w; });

  /* ── Atajos ───────────────────────────────────────────────────────────── */

  const poner = (celda: string, valor: any, estilo: Partial<ExcelJS.Style> = {}) => {
    const c = ws.getCell(celda);
    c.value = valor;
    c.font = { ...LETRA, ...(estilo.font || {}) };
    if (estilo.alignment) c.alignment = estilo.alignment;
    if (estilo.fill) c.fill = estilo.fill;
    if (estilo.border) c.border = estilo.border;
    if (estilo.numFmt) c.numFmt = estilo.numFmt;
    return c;
  };

  /**
   * Una banda verde con letra blanca, del estilo del original.
   *
   * OJO CON LAS COMBINACIONES. ExcelJS hace que las celdas de un rango
   * combinado COMPARTAN el estilo del maestro: escribir el borde en cada una,
   * como hace Excel en el archivo original, deja a todas con el borde de la
   * última —orilla derecha repetida, orilla izquierda perdida—. Por eso aquí
   * el borde se pone UNA vez, en el maestro, con los lados que toquen.
   */
  const banda = (rango: string, texto: string) => {
    ws.mergeCells(rango);
    poner(rango.split(':')[0], texto, {
      font: { ...LETRA, bold: true, color: { argb: BLANCO } },
      fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: OLIVO } },
      alignment: { horizontal: 'center', vertical: 'middle' },
      border: FINO,
    });
  };

  /** Los lados de un cajón, para armar un recuadro de varios renglones. */
  const lados = (o: { t?: boolean; l?: boolean; b?: boolean; r?: boolean }): Partial<ExcelJS.Borders> => ({
    top: o.t ? { style: 'thin' } : undefined,
    left: o.l ? { style: 'thin' } : undefined,
    bottom: o.b ? { style: 'thin' } : undefined,
    right: o.r ? { style: 'thin' } : undefined,
  });

  /* ── 1. Emisor (renglones 1 a 5, columna A) ───────────────────────────── */
  const emisor = [
    emp.business_name || '',
    emp.rfc || '',
    [emp.street, emp.ext_number ? '#' + emp.ext_number : ''].filter(Boolean).join(' '),
    [emp.neighborhood ? 'Col. ' + emp.neighborhood : '',
     emp.postal_code ? 'CP ' + emp.postal_code : ''].filter(Boolean).join(', '),
    [emp.city || emp.municipality, emp.state].filter(Boolean).join(', '),
  ];
  emisor.forEach((t, i) => poner(`A${i + 1}`, t));

  /* El logotipo va donde lo tiene la hoja de la casa: arriba a la derecha,
   * sobre el bloque E1:I5. Se escala para que QUEPA, sin deformarlo —un logo
   * estirado es peor que ninguno—, y si no se puede leer su medida, se usa la
   * caja completa. */
  const conLogo = ponerLogo(wb, ws, emp.logo_data, emp.logo_mimetype, ANCHOS);

  /* ── 2. Título ────────────────────────────────────────────────────────── */
  ws.mergeCells('A6:I6');
  poner('A6', 'COTIZACIÓN', {
    font: { ...LETRA, bold: true, size: 14, color: { argb: GRIS_TITULO } },
    alignment: { horizontal: 'center' },
  });
  ws.getCell('A6').border = { bottom: { style: 'medium' } };
  ws.getRow(6).height = 19;

  /* ── 3. El recuadro: cliente a la izquierda, folio y fecha a la derecha ── */
  banda('A7:G7', 'CLIENTE');
  banda('H7:I7', 'FOLIO');

  const domicilio = [
    cot.cliente_nombre || '',
    [cot.cliente_calle, cot.cliente_rfc ? `RFC ${cot.cliente_rfc}` : ''].filter(Boolean).join('   ·   '),
    cot.cliente_colonia || '',
    cot.cliente_cp ? `C.P. ${cot.cliente_cp}` : '',
    cot.cliente_ciudad || '',
  ];
  for (let i = 0; i < 5; i++) {
    const f = 8 + i;
    ws.mergeCells(`A${f}:G${f}`);
    poner(`A${f}`, domicilio[i], {
      alignment: { horizontal: 'left', vertical: 'middle' },
      /* El cajón se arma renglón por renglón: tapa arriba, suelo abajo y los
       * dos costados en todos. */
      border: lados({ l: true, r: true, t: i === 0, b: i === 4 }),
    });
  }

  /* Serie y folio, en grande, como en la hoja de la casa. */
  ws.mergeCells('H8:H9');
  ws.mergeCells('I8:I9');
  poner('H8', cot.serie || '', {
    font: { ...LETRA, bold: true, size: 16 },
    alignment: { horizontal: 'right', vertical: 'middle' },
    border: lados({ t: true, l: true, b: true }),
  });
  poner('I8', Number(cot.folio) || cot.folio, {
    font: { ...LETRA, bold: true, size: 16 },
    alignment: { horizontal: 'left', vertical: 'middle' },
    border: lados({ t: true, b: true, r: true }),
  });

  banda('H10:I10', 'FECHA');
  ws.mergeCells('H11:I12');
  poner('H11', fechaMx(cot.fecha), {
    font: { ...LETRA, size: 14 },
    alignment: { horizontal: 'center', vertical: 'middle' }, border: FINO,
  });

  /* ── 4. Vigencia · Condiciones · Vendedor ─────────────────────────────── */
  banda('A13:B13', 'Vigencia');
  banda('C13:D13', 'Condiciones');
  banda('E13:I13', 'Vendedor');
  const terna: Array<[string, string]> = [
    ['A14:B14', cot.vigencia || ''],
    ['C14:D14', cot.condiciones || ''],
    ['E14:I14', cot.vendedor || ''],
  ];
  for (const [rango, valor] of terna) {
    ws.mergeCells(rango);
    poner(rango.split(':')[0], valor, {
      alignment: { horizontal: 'center', vertical: 'middle' }, border: FINO,
    });
  }

  /* ── 5. La tabla ──────────────────────────────────────────────────────── */
  const FILA_ENC = 16;
  const encabezados: Array<[string, string]> = [
    ['A16', 'Clave'], ['B16', 'U. Med.'], ['C16:E16', 'Descripción'],
    ['F16', 'Cantidad'], ['G16', 'Precio'], ['H16', 'Descuento'], ['I16', 'Importe'],
  ];
  for (const [donde, texto] of encabezados) {
    if (donde.includes(':')) banda(donde, texto);
    else {
      poner(donde, texto, {
        font: { ...LETRA, bold: true, color: { argb: BLANCO } },
        fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: OLIVO } },
        alignment: { horizontal: 'center', vertical: 'middle' },
        border: FINO,
      });
    }
  }

  /* Sólo los renglones con descripción: los treinta vacíos de la captura son
   * de la pantalla, no del documento. El cuadro se rellena hasta once. */
  const lineas = (cot.lineas || []).filter((l: any) => String(l.descripcion || '').trim());
  const cuantas = Math.max(lineas.length, RENGLONES_MINIMOS);
  const PRIMERA = FILA_ENC + 1;
  const ULTIMA = FILA_ENC + cuantas;

  for (let i = 0; i < cuantas; i++) {
    const f = PRIMERA + i;
    const l = lineas[i];
    ws.mergeCells(`C${f}:E${f}`);
    /* El alto, a ojo de lo que mide la descripción: C:E son unos 40
     * caracteres, y una celda combinada NO se autoajusta en Excel —si se deja
     * en un renglón, el nombre largo del producto se corta y nadie lo nota
     * hasta que el cliente pregunta qué le cotizaron—. */
    const largo = String((lineas[i] || {}).descripcion || '').length;
    ws.getRow(f).height = 15 * Math.min(3, Math.max(1, Math.ceil(largo / 40)));

    if (l) {
      /* Todo al centro vertical: cuando la descripción ocupa dos renglones,
       * la cantidad y el precio no pueden quedarse colgando abajo. */
      const medio = { vertical: 'middle' as const };
      poner(`A${f}`, l.clave || '', { alignment: { horizontal: 'center', ...medio } });
      poner(`B${f}`, l.unidad_sat || '', { alignment: { horizontal: 'center', ...medio } });
      poner(`C${f}`, l.descripcion || '', { alignment: { horizontal: 'left', wrapText: true, ...medio } });
      poner(`F${f}`, n(l.cantidad), { alignment: { horizontal: 'center', ...medio } });
      poner(`G${f}`, n(l.precio), { numFmt: DINERO, alignment: { horizontal: 'right', ...medio } });
      /* El descuento, en por ciento y con la fórmula del original. Excel guarda
       * un porcentaje como fracción: 7% es 0.07, y el formato le pone el signo.
       * La fracción se saca del por ciento guardado; si la cotización es de las
       * viejas (pesos) se deduce del importe, para que la hoja no mienta. */
      const brutoR = n(l.cantidad) * n(l.precio);
      const fracc = n(l.descuento_pct) > 0
        ? n(l.descuento_pct) / 100
        : (brutoR > 0 ? n(l.descuento) / brutoR : 0);
      poner(`H${f}`, fracc, { numFmt: '0.00%', alignment: { horizontal: 'right', ...medio } });
      poner(`I${f}`, { formula: `(F${f}*G${f})-((F${f}*G${f})*H${f})` } as any,
        { numFmt: DINERO, alignment: { horizontal: 'right', ...medio } });
    }
    /* El cuadro se cierra por los lados aunque el renglón vaya vacío, y el
     * último lleva el suelo. En C:E el borde va en el maestro (C), que es el
     * que manda en una combinación. */
    const ultimo = i === cuantas - 1;
    ws.getCell(`A${f}`).border = lados({ l: true, b: ultimo });
    ws.getCell(`I${f}`).border = lados({ r: true, b: ultimo });
    if (ultimo) {
      for (const col of ['B', 'C', 'F', 'G', 'H']) {
        ws.getCell(`${col}${f}`).border = lados({ b: true });
      }
    }
  }

  /* ── 6. Totales ───────────────────────────────────────────────────────── */
  const tasa = n(cot.iva_tasa) || 0.16;
  const fSub = ULTIMA + 1;
  const fIva = fSub + 1;
  const fTot = fSub + 2;

  const renglonTotal = (fila: number, etiqueta: string, formula: string, grande = false) => {
    poner(`H${fila}`, etiqueta, {
      font: { ...LETRA, bold: true },
      alignment: { horizontal: 'right', vertical: 'middle' }, border: FINO,
    });
    poner(`I${fila}`, { formula } as any, {
      font: { ...LETRA, bold: grande, size: grande ? 12 : 11 },
      numFmt: DINERO, alignment: { horizontal: 'right', vertical: 'middle' }, border: FINO,
    });
  };
  /* Las mismas tres fórmulas del original: el IVA se saca de la resta, para
   * que TOTAL − SUBTOTAL nunca discrepe de la cifra impresa. */
  renglonTotal(fSub, 'SUB-TOTAL', `SUM(I${PRIMERA}:I${ULTIMA})`);
  renglonTotal(fIva, `IVA`, `I${fTot}-I${fSub}`);
  renglonTotal(fTot, 'TOTAL', `I${fSub}*${1 + tasa}`, true);

  /* ── 7. El pie de la empresa ──────────────────────────────────────────── */
  let f = fTot + 2;
  const bloque = (titulo: string | null, texto: string | null, centrado = false) => {
    if (!texto) return;
    if (titulo) {
      poner(`A${f}`, titulo, { font: { ...LETRA, bold: true } });
      f += 1;
    }
    for (const l of String(texto).split(/\r?\n/)) {
      if (centrado) {
        ws.mergeCells(`A${f}:I${f}`);
        poner(`A${f}`, l, { alignment: { horizontal: 'center' } });
      } else {
        poner(`A${f}`, l);
      }
      f += 1;
    }
    f += 1;
  };

  bloque('Condiciones de Venta', cfg.condiciones);
  if (cfg.firma_nombre) {
    f += 1;
    bloque(null, [cfg.firma_nombre, cfg.firma_puesto].filter(Boolean).join('\n'), true);
  }
  bloque('Datos de transferencia electrónica:', cfg.banco_texto);

  /* El encabezado de la tabla se congela: la hoja se recorre bajo sus títulos. */
  ws.views = [{ state: 'frozen', ySplit: FILA_ENC }];

  /* Si la empresa puso su logotipo arriba a la derecha, la marca de NEXO se va
   * al pie: esa esquina ya está ocupada. */
  sellarNexo(wb, { alPie: conLogo });
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

/* ═══════════════════════════════════════════════════════════════════════════
   EL LOGOTIPO DE LA EMPRESA
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * Coloca el logo arriba a la DERECHA, pegado a la orilla de la columna I, como
 * en la hoja de la casa. Devuelve si lo puso.
 *
 * Pegarlo a la derecha pide cuentas: ExcelJS ancla por columna y por un
 * desplazamiento en EMU, así que hay que convertir los anchos de columna
 * —que están en CARACTERES— a píxeles, ver en qué columna cae la orilla
 * izquierda del logo y cuánto sobra dentro de ella.
 */
function ponerLogo(
  wb: ExcelJS.Workbook, ws: ExcelJS.Worksheet,
  datos: Buffer | null, tipo: string | null, anchos: number[],
): boolean {
  if (!datos || !datos.length) return false;
  try {
    const ext = /png/i.test(tipo || '') ? 'png' : 'jpeg';
    const id = wb.addImage({ buffer: datos as any, extension: ext as any });

    /* La caja donde cabe: el bloque E1:I5 del original. */
    const CAJA = { ancho: 300, alto: 72 };
    const medida = medirImagen(datos);
    let ancho = CAJA.ancho; let alto = CAJA.alto;
    if (medida) {
      const escala = Math.min(CAJA.ancho / medida.ancho, CAJA.alto / medida.alto);
      ancho = Math.round(medida.ancho * escala);
      alto = Math.round(medida.alto * escala);
    }

    /* Ancho de cada columna en píxeles: Excel cuenta 7 px por carácter más 5
     * de relleno. Es la cuenta de siempre y basta para colocar una imagen. */
    const px = anchos.map((a) => Math.round(a * 7 + 5));
    const orillaDerecha = px.reduce((s, x) => s + x, 0);
    let izquierda = Math.max(0, orillaDerecha - ancho);

    let col = 0;
    while (col < px.length - 1 && izquierda >= px[col]) { izquierda -= px[col]; col++; }

    ws.addImage(id, {
      tl: { nativeCol: col, nativeColOff: Math.round(izquierda * 9525), nativeRow: 0, nativeRowOff: 0 } as any,
      ext: { width: ancho, height: alto },
      editAs: 'oneCell',
    } as any);
    return true;
  } catch {
    /* Un logo que no se puede dibujar no tumba la cotización. */
    return false;
  }
}

/**
 * El ancho y el alto de un PNG o un JPEG, leídos de su cabecera.
 *
 * ExcelJS no los dice y sin ellos el logo se estira: hay que pedírselos al
 * archivo. En PNG están en el bloque IHDR, que es siempre el primero. En JPEG
 * hay que recorrer los marcadores hasta el SOF, que es donde vienen.
 */
function medirImagen(buf: Buffer): { ancho: number; alto: number } | null {
  try {
    if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) {
      return { ancho: buf.readUInt32BE(16), alto: buf.readUInt32BE(20) };
    }
    if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) { i++; continue; }
        const marca = buf[i + 1];
        /* SOF0..SOF15, saltando los que no llevan medidas (DHT, JPG, DAC). */
        if (marca >= 0xc0 && marca <= 0xcf && marca !== 0xc4 && marca !== 0xc8 && marca !== 0xcc) {
          return { alto: buf.readUInt16BE(i + 5), ancho: buf.readUInt16BE(i + 7) };
        }
        i += 2 + buf.readUInt16BE(i + 2);
      }
    }
  } catch { /* medida desconocida: se usa la caja completa */ }
  return null;
}
