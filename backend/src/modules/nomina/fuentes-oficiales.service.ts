/**
 * fuentes-oficiales — traer de la FUENTE los números que hoy se teclean a mano:
 * los salarios mínimos (CONASAMI) y la tarifa del Art. 96 (Anexo 8 de la RMF).
 *
 * LO QUE SE INVESTIGÓ ANTES DE ESCRIBIR ESTO (30/11/2026), porque el resultado
 * manda sobre el diseño:
 *
 *   · `datos.gob.mx` (API CKAN) → **403 Forbidden** a un cliente servidor. Las
 *     tres rutas probadas. No es intermitente: contesta 403 siempre.
 *   · `www.gob.mx/conasami/api/v1/levels` → **no es una API**: devuelve HTML.
 *   · Lo único oficial y descargable son **PDF anuales**. Probado: el de 2026
 *     baja con HTTP 200 y su texto se lee limpio.
 *
 * O sea: **no existe una API oficial**. Lo que sí existe es un PDF en un
 * dominio del gobierno, por HTTPS, y eso es lo que se usa.
 *
 * REGLA QUE NO SE NEGOCIA: esto **PROPONE**, no aplica. Devuelve lo que leyó
 * junto con la evidencia (de qué URL, qué documento, qué año declara el propio
 * PDF) para que alguien lo coteje y lo confirme. Un número fiscal equivocado que
 * entró solo es peor que un campo vacío: el vacío se ve, el número no.
 */

import axios from 'axios';
import { ValidationError } from '../../middleware/errorHandler';
import logger from '../../middleware/logger';

/** Página de CONASAMI que lista una tabla por año desde 1992. Es la entrada
 *  ESTABLE: la URL del PDF de cada año lleva un id opaco que no se puede
 *  adivinar, así que se busca el enlace del año en esta página. */
const PAGINA_CONASAMI =
  'https://www.gob.mx/conasami/documentos/tabla-de-salarios-minimos-generales-y-profesionales-por-areas-geograficas';

const DOMINIOS_PERMITIDOS = ['www.gob.mx', 'gob.mx'];

/** Sólo se descarga de dominios del gobierno, y sólo por HTTPS. */
function urlConfiable(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return false;
    return DOMINIOS_PERMITIDOS.some((d) => u.hostname === d || u.hostname.endsWith('.' + d));
  } catch { return false; }
}

export interface SalariosLeidos {
  general: number;
  frontera: number;
  anioDeclarado: number | null;   // el año que dice el PROPIO documento
  url: string;
  evidencia: string;              // el trozo de texto de donde salieron
}

/* ── Lectura del PDF de CONASAMI ──────────────────────────────────────────── */

/**
 * Saca los dos salarios del texto del PDF de CONASAMI.
 *
 * El documento trae, por zona, un renglón con VARIOS importes:
 *
 *   Zona del Salario Mínimo General
 *   $278.80 $17.01 6.5% $315.04 13.0%
 *   │       │            └── el vigente (el que queremos)
 *   │       └── Monto Independiente de Recuperación
 *   └── el del año anterior
 *
 * Se toma el ÚLTIMO importe en pesos del renglón: es el vigente. Tomar el
 * primero daría el del año pasado, que es justo el error que nadie notaría.
 */
export function leerTablaConasami(texto: string): { general: number; frontera: number; anioDeclarado: number | null; evidencia: string } {
  const limpio = String(texto || '').replace(/ /g, ' ');

  const importeVigente = (etiqueta: RegExp, nombre: string): { valor: number; linea: string } => {
    const m = limpio.match(etiqueta);
    if (!m || m.index === undefined) {
      throw new ValidationError(
        `No encontré «${nombre}» en el documento. ¿Es la tabla de salarios mínimos de CONASAMI?`);
    }
    /* SOLO EL RENGLON DE ESTA ZONA. Mirar «los siguientes 200 caracteres» se
     * come el renglon de la zona de abajo y, en el caso de la frontera, la
     * tabla de profesiones: con eso se leia $440.87 como salario general.
     * Comprobado contra el PDF real de 2026 — y lo atrapo el guardia de
     * «frontera menor que general», no una revision a ojo. */
    const cola = limpio.slice(m.index + m[0].length);
    const renglon = cola.split('\n').find((l) => /\$\s?[\d,]+\.\d{2}/.test(l)) || '';
    const importes = Array.from(renglon.matchAll(/\$\s?([\d,]+\.\d{2})/g)).map((x) => Number(x[1].replace(/,/g, '')));
    if (!importes.length) {
      throw new ValidationError(`Encontré «${nombre}» pero no un importe después. El formato del PDF cambió.`);
    }
    const valor = importes[importes.length - 1];
    if (!Number.isFinite(valor) || valor <= 0) {
      throw new ValidationError(`El importe que leí para «${nombre}» no es válido.`);
    }
    return { valor, linea: cola.split('\n').slice(0, 2).join(' ').trim() };
  };

  const g = importeVigente(/Zona del Salario M[ií]nimo General/i, 'Zona del Salario Mínimo General');
  const f = importeVigente(/Zona Libre de la Frontera Norte/i, 'Zona Libre de la Frontera Norte');

  if (f.valor < g.valor) {
    throw new ValidationError(
      'Leí un salario de frontera MENOR que el general, y eso no puede ser. ' +
      'Prefiero no proponer nada antes que proponer dos cifras volteadas.');
  }

  // El propio documento dice desde cuándo rige: «Vigentes a partir del 1º de
  // enero de 2026». Sirve para cachar que no nos dieron el PDF del año pasado.
  const ma = limpio.match(/Vigentes?\s+a\s+partir\s+del?.{0,30}?(\d{4})/i);
  const anioDeclarado = ma ? Number(ma[1]) : null;

  return {
    general: g.valor,
    frontera: f.valor,
    anioDeclarado,
    evidencia: `General: ${g.linea} · Frontera: ${f.linea}`,
  };
}

/* ── Descarga ─────────────────────────────────────────────────────────────── */

async function pdfATexto(buf: Buffer): Promise<string> {
  const pdf = (await import('pdf-parse')).default as any;
  const d = await pdf(buf);
  return String(d?.text || '');
}

/** El enlace del PDF del año dentro de la página de CONASAMI. */
export function enlaceDelAnio(html: string, anio: number): string | null {
  // Los enlaces son del tipo /cms/uploads/attachment/file/1041076/Tabla_de_Salarios_M_nimos_2026.pdf
  const re = /href="([^"]*\/cms\/uploads\/attachment\/file\/[^"]*\.pdf)"/gi;
  for (const m of Array.from(html.matchAll(re))) {
    const href = m[1];
    if (href.includes(String(anio))) {
      return href.startsWith('http') ? href : `https://www.gob.mx${href}`;
    }
  }
  return null;
}

/**
 * Baja de CONASAMI la tabla del año y propone los dos salarios.
 * No guarda nada: devuelve la propuesta y la evidencia.
 */
export async function bajarSalariosConasami(anio: number): Promise<SalariosLeidos> {
  if (!Number.isInteger(anio) || anio < 1992 || anio > 2100) {
    throw new ValidationError('El año no es válido.');
  }

  const pagina = await axios.get(PAGINA_CONASAMI, {
    timeout: 20000,
    // Un cliente automatizado se identifica como tal y no se hace pasar por
    // nadie. No se mandan datos del usuario ni de la empresa.
    headers: { 'User-Agent': 'GDM-NEXO/1.0 (+indicadores fiscales)' },
    responseType: 'text',
    validateStatus: (s) => s === 200,
  }).catch((e) => {
    throw new ValidationError(
      `No pude abrir la página de CONASAMI (${e?.message || 'sin respuesta'}). ` +
      'Puedes bajar el PDF a mano y subirlo.');
  });

  const url = enlaceDelAnio(String(pagina.data || ''), anio);
  if (!url) {
    throw new ValidationError(
      `CONASAMI todavía no publica la tabla de ${anio} (o cambió el nombre del archivo). ` +
      'La de cada año suele salir a finales de diciembre.');
  }
  if (!urlConfiable(url)) {
    // Si la página alguna vez enlazara fuera de gob.mx, no se sigue.
    throw new ValidationError(`El enlace que encontré no es de gob.mx y no lo voy a abrir: ${url}`);
  }

  const archivo = await axios.get(url, {
    timeout: 30000, responseType: 'arraybuffer',
    headers: { 'User-Agent': 'GDM-NEXO/1.0 (+indicadores fiscales)' },
    maxContentLength: 25 * 1024 * 1024,
    validateStatus: (s) => s === 200,
  }).catch((e) => {
    throw new ValidationError(`No pude bajar el PDF de CONASAMI (${e?.message || 'sin respuesta'}).`);
  });

  const texto = await pdfATexto(Buffer.from(archivo.data));
  const leido = leerTablaConasami(texto);

  if (leido.anioDeclarado && leido.anioDeclarado !== anio) {
    throw new ValidationError(
      `El PDF que bajé dice que rige desde ${leido.anioDeclarado}, no ${anio}. ` +
      'No voy a proponer cifras de un año distinto al que pediste.');
  }

  logger.info(`[conasami] ${anio}: general ${leido.general}, frontera ${leido.frontera} (${url})`);
  return { ...leido, url };
}

/* ── Tarifa del Art. 96 (Anexo 8 de la RMF) ───────────────────────────────── */

export interface RenglonTarifa {
  limite_inferior: number;
  limite_superior: number | null;
  cuota_fija: number;
  porcentaje: number;
}

/**
 * Lee la tarifa del Art. 96 del texto de un PDF del Anexo 8.
 *
 * POR QUÉ SE SUBE EL ARCHIVO Y NO SE BAJA SOLO: la ruta del Anexo 8 en el sitio
 * del SAT lleva la FECHA de publicación en el DOF
 * (`Anexo-8-RMF-2026_DOF-28122025.pdf`), que cambia cada año y no se puede
 * adivinar. Adivinarla es justo lo que no se hace con cosas del SAT. Se sube el
 * PDF, como ya se hace con la CIF/CSF y con la opinión del 32-D.
 *
 * El lector es ESTRICTO a propósito: o encuentra una tabla completa y coherente
 * —renglones consecutivos, límites que suben, porcentajes que suben— o no
 * devuelve nada. Un lector que entrega una tarifa a medias calcularía ISR mal
 * en silencio.
 */
export function leerTarifaArt96(texto: string): RenglonTarifa[] {
  const limpio = String(texto || '').replace(/ /g, ' ').replace(/,/g, '');

  /* Cada renglón son cuatro números: límite inferior, límite superior, cuota
   * fija y por ciento. El último trae «En adelante» en vez del superior. */
  const re = /(\d+\.\d{2})\s+(?:(\d+\.\d{2})|En\s+adelante)\s+(\d+\.\d{2})\s+(\d+\.\d{2})/gi;
  const filas: RenglonTarifa[] = [];
  for (const m of Array.from(limpio.matchAll(re))) {
    filas.push({
      limite_inferior: Number(m[1]),
      limite_superior: m[2] === undefined ? null : Number(m[2]),
      cuota_fija: Number(m[3]),
      porcentaje: Number(m[4]),
    });
  }

  const coherente = (f: RenglonTarifa[]): boolean => {
    if (f.length < 5) return false;
    if (f[0].limite_inferior > 1) return false;                 // el primero arranca en 0.01
    if (f[f.length - 1].limite_superior !== null) return false;  // el último es «En adelante»
    for (let i = 1; i < f.length; i++) {
      if (f[i].limite_inferior <= f[i - 1].limite_inferior) return false;
      if (f[i].porcentaje < f[i - 1].porcentaje) return false;
      if (f[i].cuota_fija < f[i - 1].cuota_fija) return false;
      const supPrevio = f[i - 1].limite_superior;
      // El renglón nuevo arranca justo arriba del anterior (0.01 más). Se deja
      // un peso de holgura por si el PDF trae un centavo distinto.
      if (supPrevio !== null && f[i].limite_inferior <= supPrevio - 1) return false;
    }
    return true;
  };

  // El Anexo 8 trae VARIAS tarifas (mensual, anual, por periodicidad). Se parte
  // la corrida en bloques y se devuelve el PRIMERO que cuadre entero.
  for (let ini = 0; ini < filas.length; ini++) {
    for (let fin = filas.length; fin > ini + 4; fin--) {
      const bloque = filas.slice(ini, fin);
      if (coherente(bloque)) return bloque;
    }
  }

  throw new ValidationError(
    'No encontré una tarifa completa y coherente en ese PDF. ' +
    'Prefiero no entregar una tarifa a medias: con renglones faltantes el ISR saldría mal sin que se note. ' +
    'Revisa que sea el Anexo 8 de la RMF y que el PDF tenga texto (no una foto escaneada).'
  );
}
