/**
 * LOS NOMBRES REALES DE LOS CAMPOS DE SATGO.
 *
 * Este archivo existe por un fallo que costó encontrar: el documento de un
 * comunicado **nunca se bajaba**, y el sistema decía «sin documento adjunto»
 * tan tranquilo.
 *
 * La causa no era el proveedor. Era que el código buscaba el PDF en
 * `archivo`, `contenido`, `pdf`, `documento`, `base64`… —una lista de nombres
 * plausibles, inventados— y el campo de verdad se llama **`fileContent`**. Se
 * habían adivinado los nombres en vez de leer el contrato, y adivinar nombres
 * falla en silencio: no hay error, sólo un `null` que parece una respuesta.
 *
 * Los nombres de aquí salen del **esquema publicado** en
 * `https://api.sat-go.com/swagger/v2/swagger.json` (leído el 15/12/2026):
 *
 *   ComunicadoFile      id, titulo, fechaComunicado, enlace, fileContent,
 *                       fileName, fechaDescarga, descargaExitosa,
 *                       errorDescarga, esLeido
 *
 *   NotificacionRow     rowIndex, rowKey, folio, autoridad, acto, fecha,
 *                       esSeleccionado, pdfDescargado, pdfContent,
 *                       pdfFileName, errorDescargaPdf,
 *                       actoAdministrativoRow, acuseRow
 *
 *   ActoADministrativoRow / AcuseRow    pdfDescargado, pdfContent, pdfFileName
 *
 * **Si el proveedor cambia el esquema, se cambia aquí y en ningún otro sitio.**
 * Y se vuelve a leer el swagger antes de añadir un nombre a cualquier lista.
 */

/** Un documento listo para la pantalla. */
export interface Documento {
  nombre: string;
  base64: string;
  /** El nombre de archivo que dio el SAT, cuando lo dio. */
  archivo?: string | null;
}

/**
 * ¿Esto es un documento de verdad?
 *
 * Un PDF en base64 pesa. Una cadena corta en uno de estos campos es el nombre
 * del archivo o una clave: aceptarla producía un PDF de nueve bytes que el
 * visor abría en blanco.
 */
function esContenido(v: any): v is string {
  return typeof v === 'string' && v.trim().length >= 100;
}

/** Le pone la cabecera `data:` que espera el visor, si no la trae. */
export function comoPdf(crudo: string): string {
  const s = String(crudo).trim();
  return s.startsWith('data:') ? s : `data:application/pdf;base64,${s.replace(/^data:[^,]*,/, '')}`;
}

/**
 * Los documentos de UN COMUNICADO.
 *
 * Es uno solo (`fileContent`), pero se devuelve lista para que la pantalla
 * trate igual a comunicados y notificaciones.
 */
export function documentosDeComunicado(c: any): Documento[] {
  if (!c || !esContenido(c.fileContent)) return [];
  return [{
    nombre: 'Comunicado',
    base64: comoPdf(c.fileContent),
    archivo: c.fileName || null,
  }];
}

/**
 * Los documentos de UNA NOTIFICACIÓN.
 *
 * Pueden ser tres, y los tres importan:
 *
 *   · `pdfContent` — la notificación en sí;
 *   · `actoAdministrativoRow.pdfContent` — **el acto**, que es el documento que
 *     dice qué te requieren y de cuánto. Sin esto, el requerimiento se ve pero
 *     no se sabe qué pide;
 *   · `acuseRow.pdfContent` — el acuse, que es la prueba de cuándo surtió
 *     efecto la notificación y desde cuándo corre el plazo.
 *
 * Se recogen todos los que vengan. Quedarse con el primero fue lo que hacía
 * que el acuse no se pudiera ver nunca.
 */
export function documentosDeNotificacion(n: any): Documento[] {
  if (!n) return [];
  const out: Documento[] = [];
  const meter = (nombre: string, fuente: any) => {
    if (fuente && esContenido(fuente.pdfContent)) {
      out.push({ nombre, base64: comoPdf(fuente.pdfContent), archivo: fuente.pdfFileName || null });
    }
  };
  meter('Notificación', n);
  meter('Acto administrativo', n.actoAdministrativoRow);
  meter('Acuse de notificación', n.acuseRow);
  return out;
}

/**
 * Por qué no vino el documento, **dicho por el proveedor**.
 *
 * `errorDescarga` (comunicados) y `errorDescargaPdf` (notificaciones) traen el
 * motivo y hasta ahora no se leían: el sistema sólo veía un `null` y deducía
 * por su cuenta «el SAT no mandó el PDF», que es una conclusión y no un dato.
 *
 * Devuelve null cuando sí hay documento: no hay nada que explicar.
 */
export function motivoSinDocumento(x: any, hayDocumento: boolean): string | null {
  if (hayDocumento) return null;
  if (!x) return 'El SAT no devolvió nada para este acto.';

  const err = primero(x, ['errorDescarga', 'errorDescargaPdf', 'ErrorDescarga', 'ErrorDescargaPdf']);
  if (typeof err === 'string' && err.trim()) return `El SAT respondió: ${err.trim()}`;

  const exitosa = primero(x, ['descargaExitosa', 'pdfDescargado', 'DescargaExitosa', 'PdfDescargado']);
  if (exitosa !== undefined && !esSi(exitosa)) {
    return 'El proveedor no pudo bajar el documento del SAT y no dijo por qué. Se puede reintentar.';
  }
  return 'El SAT no devolvió documento para este acto.';
}

/**
 * El enlace al comunicado en el portal del SAT, cuando viene.
 *
 * ESTO ERA UN `^https?://` A SECAS, y tiraba dato bueno en silencio.
 *
 * `ComunicadoFile.enlace` es el ÚNICO campo del contrato que puede llevar al
 * texto del comunicado —el cuerpo no viaja en ningún otro—, así que
 * descartarlo por la forma es perder lo único que había. Y una API puede
 * mandar una dirección de cuatro maneras igual de legítimas:
 *
 *   https://sat.gob.mx/x   absoluta        se usa tal cual
 *   //sat.gob.mx/x         sin esquema     se le pone https
 *   www.sat.gob.mx/x       sin esquema     se le pone https
 *   /Comunicados/Ver?id=1  relativa        NO se resuelve: ver abajo
 *
 * La relativa no se completa inventando el host. El buzón del SAT vive en
 * varios dominios y acertar por deducción llevaría al usuario a una página
 * equivocada, que es peor que no llevarlo a ninguna. Se devuelve `null` como
 * enlace —porque no es uno que se pueda abrir— pero el valor crudo se conserva
 * en `enlaceCrudo` para que la pantalla pueda enseñarlo y se vea QUÉ mandó el
 * proveedor, en vez de que desaparezca.
 */
export function enlaceDelSat(x: any): string | null {
  const v = primero(x, ['enlace', 'Enlace', 'url', 'Url']);
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s) return null;

  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith('//')) return `https:${s}`;
  /* `www.algo.algo/...` o `algo.gob.mx/...`: un host reconocible sin esquema.
   * Se exige un punto y que no empiece por `/` para no confundir una ruta
   * relativa con un dominio. */
  if (/^[a-z0-9][a-z0-9.\-]*\.[a-z]{2,}(\/|$|\?)/i.test(s)) return `https://${s}`;
  return null;
}

/**
 * Lo que el proveedor mandó como enlace cuando NO se pudo convertir en una
 * dirección que se pueda abrir.
 *
 * Existe para que un valor inesperado se vea en vez de desaparecer. Si algún
 * día llega `/Comunicados/Ver?id=123`, se sabrá —y con eso se puede preguntar
 * al proveedor cuál es el host— en lugar de seguir creyendo que el campo viene
 * siempre vacío.
 */
export function enlaceCrudo(x: any): string | null {
  const v = primero(x, ['enlace', 'Enlace', 'url', 'Url']);
  if (typeof v !== 'string' || !v.trim()) return null;
  return enlaceDelSat(x) ? null : v.trim();
}

function primero(o: any, llaves: string[]): any {
  for (const k of llaves) if (o && o[k] !== undefined && o[k] !== null) return o[k];
  return undefined;
}

function esSi(v: any): boolean {
  if (typeof v === 'boolean') return v;
  const s = String(v).trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'si' || s === 'sí';
}
