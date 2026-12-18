/**
 * EL BUZÓN DEL SAT, LEGIBLE.
 *
 * El problema que resuelve: leer una notificación obligaba a bajar un PDF, y el
 * PDF falla seguido —el SAT no siempre lo entrega—. En los comunicados muchas
 * veces ni existe: son un mensaje del portal. La pantalla quedaba enseñando un
 * aviso amarillo y nada que leer.
 *
 * Aquí se saca el CONTENIDO, que casi siempre sí se puede tener:
 *
 *   · `textoDePdf`        — el texto del documento, con PDFium (el mismo motor
 *                           que lee los estados de cuenta en Tesorería).
 *   · `textoDeEncabezado` — cuando no hay documento, la ficha de lo que el SAT
 *                           sí mandó. No es el acto, y se dice.
 *
 * NO SUSTITUYE AL PDF. Cuando el documento llega se sigue guardando: es el
 * respaldo ante el SAT, y un texto extraído no lo es. Esto es para LEER.
 */
import { textoConPdfium, pideClave } from '../treasury/pdf-texto.service';

/** Tope de lo que se guarda por entrada. Un acto largo no pasa de unas decenas
 *  de miles; más que esto es casi seguro basura de extracción, y la fila de la
 *  base no es sitio para un libro. */
const TOPE_TEXTO = 200_000;

/** Quita la cabecera `data:...;base64,` que le pone `comoPdf` al guardar. */
function soloBase64(v: string): string {
  return String(v).trim().replace(/^data:[^,]*,/, '');
}

/**
 * El texto de un PDF del buzón. `null` si no se pudo (y el motivo, aparte).
 *
 * Nunca lanza: esto corre dentro del repaso semanal, detrás de varias empresas.
 * Un PDF ilegible de una no puede tumbar el repaso de las demás.
 */
export async function textoDePdf(
  base64: string | null | undefined,
): Promise<{ texto: string | null; motivo: string | null }> {
  if (!base64) return { texto: null, motivo: null };
  try {
    const buf = Buffer.from(soloBase64(base64), 'base64');
    if (buf.length < 100) return { texto: null, motivo: 'El documento llegó vacío.' };
    const { texto } = await textoConPdfium(buf);
    const limpio = limpiarTexto(texto);
    if (!limpio) {
      /* Un PDF sin una sola letra es casi siempre un escaneo (puro mapa de
       * bits). Decirlo evita que alguien busque un error que no existe. */
      return { texto: null, motivo: 'El documento no trae texto: parece escaneado (imagen).' };
    }
    return { texto: limpio.slice(0, TOPE_TEXTO), motivo: null };
  } catch (e) {
    if (pideClave(e)) return { texto: null, motivo: 'El documento viene protegido con contraseña.' };
    return { texto: null, motivo: 'No se pudo leer el documento.' };
  }
}

/** Espacios de más y líneas en blanco repetidas, fuera. */
function limpiarTexto(s: string): string {
  return String(s || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/* Los campos del SAT llegan en camelCase. Esto los vuelve legibles sin
 * inventarles nombre: se separan las palabras y se pone mayúscula inicial. */
const ROTULOS: Record<string, string> = {
  acto: 'Acto', asunto: 'Asunto', autoridad: 'Autoridad', folio: 'Folio',
  fecha: 'Fecha', fechaComunicado: 'Fecha del comunicado',
  fechaNotificacion: 'Fecha de notificación', medioNotificacion: 'Medio de notificación',
  estatus: 'Estatus', vencimiento: 'Vencimiento', numeroDocumento: 'Número de documento',
  esLeido: 'Leído', descargaExitosa: 'El proveedor pudo bajar el documento',
  fechaDescarga: 'Fecha de descarga', rowKey: 'Clave del renglón',
};

function rotulo(k: string): string {
  if (ROTULOS[k]) return ROTULOS[k];
  const s = k.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/* Lo que no aporta nada a quien lee: identificadores internos y los campos que
 * ya van en el encabezado de la pantalla. */
const NO_INTERESA = new Set(['id', 'rowIndex', 'esSeleccionado', 'titulo']);

/**
 * La ficha de una entrada, cuando no hay documento que leer.
 *
 * Es deliberadamente HONESTA: encabeza diciendo que el SAT no entregó el
 * documento, para que nadie confunda esta ficha con el acto. Enseñar sólo los
 * campos sin ese encabezado haría creer que eso es todo lo que dice el
 * requerimiento, y un requerimiento siempre dice más.
 */
export function textoDeEncabezado(
  e: { asunto?: string | null; fecha?: string | null; clase?: string | null; datos?: any },
): string {
  const lineas: string[] = [];
  /* Con la preposición ya contraída: «de el comunicado» no se escribe. */
  const quees = e.clase === 'requerimiento' ? 'del requerimiento'
    : e.clase === 'notificacion' ? 'de la notificación' : 'del comunicado';

  lineas.push(`El SAT no entregó el documento ${quees}. Esto es lo que sí mandó:`);
  lineas.push('');
  if (e.asunto) lineas.push(`${rotulo('asunto')}: ${e.asunto}`);
  if (e.fecha) lineas.push(`${rotulo('fecha')}: ${fechaMx(e.fecha)}`);

  const datos = (e.datos && typeof e.datos === 'object') ? e.datos : {};
  for (const [k, v] of Object.entries(datos)) {
    if (NO_INTERESA.has(k)) continue;
    if (v === null || v === undefined || v === '') continue;
    if (typeof v === 'object') continue;
    const texto = String(v);
    /* Un base64 de PDF colado entre los datos planos no es un dato legible. */
    if (texto.length > 300) continue;
    lineas.push(`${rotulo(k)}: ${esFecha(texto) ? fechaMx(texto) : texto}`);
  }

  return lineas.join('\n');
}

const RX_ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ]|$)/;

function esFecha(s: string): boolean {
  return RX_ISO.test(s);
}

/** DD/MM/AAAA. Se parte la cadena, NO se construye un Date: una fecha fiscal
 *  pasada por zona horaria se corre un día, y aquí los días cuentan plazos. */
function fechaMx(s: string): string {
  const m = RX_ISO.exec(String(s));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(s);
}
