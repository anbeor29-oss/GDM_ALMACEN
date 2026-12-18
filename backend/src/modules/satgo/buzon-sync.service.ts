/**
 * CONECTAR LA CONSULTA EN VIVO CON EL ARCHIVO.
 *
 * `satgo.consultas.service` pregunta al SAT. `buzon-archivo.service` guarda.
 * Esto los une, y decide **qué se le muestra a la pantalla**.
 *
 * La regla es: la pantalla lee del ARCHIVO, no del SAT.
 *
 * Suena a detalle y no lo es. Antes, cada vez que alguien abría el Panel fiscal
 * se hacían tres llamadas con e.firma al portal, lentas, para volver a traer lo
 * mismo; y lo que el SAT ya había retirado simplemente dejaba de existir. Ahora
 * el portal se consulta cuando se pide —«Actualizar», o el repaso semanal— y lo
 * que trae se queda. Si el SAT se cae, la pantalla sigue enseñando lo que había.
 *
 * Y se pide **todo lo que el proveedor da** (24 meses, su tope), no seis: lo que
 * se descarta hoy por «viejo» no vuelve a estar disponible mañana.
 */
import {
  guardarEntradas, guardarDocumento, documentoGuardado, listarGuardado,
  resumenGuardado, purgarAntiguos, marcarLeido, RETENCION_MESES,
  fichaDeEntrada, guardarTextoDePortal,
  type Clase, type EntradaBuzon,
} from './buzon-archivo.service';

/* Se reexporta para que las rutas entren por una sola puerta. El buzon se
 * atiende desde `buzon-sync`; que la pantalla tenga que saber en cual de los
 * dos archivos vive cada funcion es ruido que acaba en un import equivocado. */
export { guardarTextoDePortal };
import { textoDeEncabezado } from './buzon-texto.service';
import {
  buzonNotificaciones, comunicadoContenido, notificacionContenido, comunicadosConDocumento,
  notificacionesConDocumento,
} from './satgo.consultas.service';
import { documentosDeNotificacion, motivoSinDocumento, enlaceDelSat } from './satgo-campos';
import { query } from '../../config/database';

/** El tope del proveedor. Se pide siempre todo: lo que no se guarde, se pierde. */
export const MESES_MAXIMO = 240;

/**
 * Pregunta al SAT y guarda lo que traiga.
 *
 * Devuelve lo que pasó —cuántos nuevos, cuántos ya estaban, cuántos se
 * borraron por viejos— para que la pantalla lo pueda decir y no haya que
 * adivinar si sirvió de algo.
 */
export async function sincronizar(companyId: string, opciones: { meses?: number } = {}) {
  const meses = Math.min(MESES_MAXIMO, Math.max(1, Number(opciones.meses) || MESES_MAXIMO));
  const vivo = await buzonNotificaciones(companyId, meses);

  if (!vivo.conectado) {
    /* Sin e.firma no se puede preguntar, pero lo guardado sigue ahí: el error
     * del portal no borra el archivo ni vacía la pantalla. */
    return {
      conectado: false, motivo: (vivo as any).motivo || 'Sin e.firma vigente',
      meses, nuevos: 0, actualizados: 0, purgados: 0,
    };
  }

  const entradas: EntradaBuzon[] = [];

  for (const c of vivo.comunicados || []) {
    entradas.push({
      clase: 'comunicado', idSat: String((c as any).id ?? ''),
      asunto: (c as any).asunto, fecha: (c as any).fechaOrden,
      leido: !!(c as any).leido, porOmision: !!(c as any).porOmision,
      datos: (c as any).datos,
    });
  }

  /* Requerimientos y notificaciones salen de las mismas dos bolsas; lo que las
   * separa es `clase`, que ya calculó la consulta en vivo. Se guarda esa
   * separación y no se vuelve a decidir aquí: una sola regla, en un solo sitio. */
  for (const n of [...(vivo.requerimientos || []), ...(vivo.notificaciones || [])]) {
    const clase: Clase = (n as any).clase === 'requerimiento' ? 'requerimiento' : 'notificacion';
    entradas.push({
      clase, idSat: String((n as any).id ?? ''),
      asunto: (n as any).asunto, fecha: (n as any).fechaOrden,
      autoridad: (n as any).texto, folio: (n as any).folio,
      leido: !!(n as any).leido, datos: (n as any).datos,
    });
  }

  const g = await guardarEntradas(companyId, entradas);

  /* La purga va DESPUÉS de guardar y sólo de esta empresa. Antes sería tirar
   * algo que la sincronización iba a volver a traer, y de todas no es asunto de
   * quien abrió una pantalla. */
  const purgados = await purgarAntiguos({ companyId, meses: RETENCION_MESES });

  return {
    conectado: true, meses,
    nuevos: g.nuevos, actualizados: g.actualizados, purgados,
    vistos: entradas.length,
  };
}

/**
 * Lo que la pantalla enseña: el archivo.
 *
 * `sincronizarSiVacio` existe para la primera vez de una empresa: si no hay
 * nada guardado, preguntar una vez es mejor que enseñar un buzón vacío que
 * parece decir «no tienes nada del SAT».
 */
export async function buzonDesdeArchivo(
  companyId: string, opciones: { meses?: number; sincronizarSiVacio?: boolean } = {},
) {
  let sync: any = null;
  const resumenPrevio = await resumenGuardado(companyId);
  const vacio = !resumenPrevio.comunicado.total
    && !resumenPrevio.notificacion.total && !resumenPrevio.requerimiento.total;

  if (vacio && opciones.sincronizarSiVacio) sync = await sincronizar(companyId);

  const filas = await listarGuardado(companyId, { meses: opciones.meses });
  const de = (c: Clase) => filas.filter((f: any) => f.clase === c).map(fila);

  const notificaciones = de('notificacion');
  const requerimientos = de('requerimiento');

  return {
    /* `conectado` y `avisos` siguen ahí porque el Panel fiscal los consume. El
     * archivo responde siempre, así que `conectado` es true aunque el portal
     * esté caído: lo que se enseña es real, sólo que guardado. Si falta algo,
     * lo dice `sincronizacion`. */
    conectado: true,
    meses: opciones.meses || RETENCION_MESES,
    comunicados: de('comunicado'),
    notificaciones,
    requerimientos,
    /* Las dos bolsas juntas: es lo que venía sumando el contador de arriba.
     * Quitarlo lo pondría en cero sin que nada avisara. */
    avisos: [...requerimientos, ...notificaciones],
    resumen: await resumenGuardado(companyId),
    retencionMeses: RETENCION_MESES,
    sincronizacion: sync,
  };
}

/** Un renglón guardado, con los nombres que ya usa la pantalla. */
/* TELEMETRIA DE LA DESCARGA: no sale de aqui.
 *
 * Son los campos con que SatGo cuenta COMO LE FUE bajando el documento, no lo
 * que el SAT dijo. Mezclados con el contenido se leen como si fueran parte del
 * aviso, y uno de ellos -«Leido: false»- se entendio literalmente como «no se
 * puede leer» (ERRORES #155).
 *
 * YA SE FILTRABAN EN LA PANTALLA, y aun asi el usuario los seguia viendo en
 * tres capturas seguidas: un filtro que vive en el navegador depende de que el
 * navegador tenga el codigo de hoy, y un bundle cacheado lo anula entero. Aqui
 * no hay cache que valga.
 *
 * Se quitan AL SERVIR, no al guardar: en la base siguen, porque son la unica
 * prueba de que se intento y de como fue. */
const TELEMETRIA = new Set([
  'esLeido', 'leido', 'descargaExitosa', 'fechaDescarga', 'errorDescarga',
  'pdfDescargado', 'errorDescargaPdf', 'descargaNota',
]);

export function sinTelemetria(datos: any): any {
  if (!datos || typeof datos !== 'object' || Array.isArray(datos)) return datos;
  const out: any = {};
  for (const [k, v] of Object.entries(datos)) if (!TELEMETRIA.has(k)) out[k] = v;
  return out;
}

function fila(f: any) {
  return {
    tipo: f.clase === 'comunicado' ? 'comunicado' : 'aviso',
    clase: f.clase,
    id: f.id_sat,
    asunto: f.asunto,
    fecha: f.fecha ? fechaMx(f.fecha) : null,
    fechaOrden: isoDe(f.fecha),
    texto: f.autoridad,
    folio: f.folio,
    leido: !!f.leido,
    porOmision: !!f.por_omision,
    tieneDocumento: !!f.tiene_documento,
    descargaIntentos: f.descarga_intentos,
    descargaNota: f.descarga_nota,
    datos: sinTelemetria(f.datos),
    /* Desde cuándo lo tenemos. Importa cuando el SAT ya lo retiró del portal:
     * es la prueba de que estaba, y desde cuándo. */
    vistoDesde: f.visto_primera ? fechaMx(f.visto_primera) : null,
  };
}

/** AAAA-MM-DD a DD/MM/AAAA, sin pasar por zona horaria. */
function fechaMx(v: any): string | null {
  const s = isoDe(v);
  return s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : null;
}

function isoDe(v: any): string | null {
  if (!v) return null;
  if (v instanceof Date) {
    const p = (n: number) => String(n).padStart(2, '0');
    return `${v.getUTCFullYear()}-${p(v.getUTCMonth() + 1)}-${p(v.getUTCDate())}`;
  }
  const s = String(v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

/**
 * El documento de una entrada.
 *
 * Primero mira lo guardado: si ya se bajó una vez, no hay por qué volver a
 * molestar al portal —ni esperar a que conteste—.
 *
 * Cuando no está, se pide, y pase lo que pase se apunta el resultado. Eso es lo
 * que arregla el «Descarga Exitosa: false» que se veía sin explicación: el
 * proveedor dice que ÉL no pudo bajarlo del SAT, que no es lo mismo que «este
 * acto no tiene PDF», y mezclarlos hacía que nadie reintentara.
 */
export async function documentoDeEntrada(
  companyId: string, clase: Clase, idSat: string, opciones: { forzar?: boolean } = {},
) {
  if (!opciones.forzar) {
    const ya = await documentoGuardado(companyId, clase, idSat);
    /* `ya.archivos` trae los tres que puede tener una notificacion. Antes se
     * construia a mano una lista de UNO con `ya.base64`, asi que el acto y el
     * acuse quedaban guardados en la base sin forma de llegar a ellos. */
    if (ya) return { id: idSat, clase, base64: ya.base64, desdeArchivo: true,
      archivos: ya.archivos, enlace: ya.enlace,
      texto: ya.texto, textoOrigen: ya.textoOrigen };
  }

  const r = clase === 'comunicado'
    ? await comunicadoContenido(companyId, idSat)
    : await notificacionContenido(companyId, idSat);

  const nota = notaDeDescarga(r);
  /* `notificacionContenido` ya devuelve los tres documentos; lo que faltaba era
   * guardarlos. Se buscan por nombre —el mismo que pone `documentosDeNotificacion`—
   * en vez de por posicion, porque cuando el SAT no manda la notificacion el
   * acto pasa a ser el primero y por posicion se guardaria en la columna
   * equivocada. */
  const archivos: Array<{ nombre: string; base64: string }> = (r as any).archivos || [];
  const de = (nombre: string) => archivos.find((a) => a.nombre === nombre);
  const acto = de('Acto administrativo');
  const acuse = de('Acuse de notificacion') || de('Acuse de notificación');
  const notif = de('Notificacion') || de('Notificación');

  const guardado = await guardarDocumento(companyId, clase, idSat, {
    /* Para un comunicado no hay tres documentos: va el que vino. */
    base64: (clase === 'comunicado' ? (r as any).base64 : notif?.base64) || null,
    nombre: (clase === 'comunicado' ? archivos[0]?.nombre : notif?.nombre) || null,
    acto: acto?.base64 || null,
    actoNombre: acto?.nombre || null,
    acuse: acuse?.base64 || null,
    acuseNombre: acuse?.nombre || null,
    enlace: (r as any).enlace || null,
    nota,
  });

  /* `comunicadosfiel` no sabe filtrar por id: la llamada que acaba de hacerse
   * bajó el lote entero. Se guardan los demás también, que ya están pagados.
   * Si falla, no se toca el resultado: era una mejora, no el encargo. */
  if (clase === 'comunicado') {
    guardarElResto(companyId, idSat).catch(() => {});
  }

  /* Si vino el documento, se da por leído: ya se abrió. */
  if ((r as any).base64) await marcarLeido(companyId, clase, idSat);

  return {
    ...r, clase, desdeArchivo: false, descargaNota: nota,
    texto: guardado.texto, textoOrigen: guardado.origen,
  };
}

/**
 * El CONTENIDO de una entrada para leerlo en pantalla, pase lo que pase.
 *
 * Es `documentoDeEntrada` más la garantía de que siempre hay algo que leer:
 *
 *   · si el PDF llegó (hoy o antes), su texto;
 *   · si no llegó, la ficha de lo que el SAT sí mandó, encabezada diciendo que
 *     el documento no se consiguió. Un requerimiento dice más que su ficha, y
 *     la pantalla no puede dar a entender que eso es todo.
 *
 * POR QUÉ LA FICHA NO SE GUARDA: se deriva de `datos`, que ya está en la fila.
 * Guardarla sería una copia que envejece sola el día que el SAT mande un campo
 * más.
 */
export async function contenidoDeEntrada(
  companyId: string, clase: Clase, idSat: string, opciones: { forzar?: boolean } = {},
) {
  const r: any = await documentoDeEntrada(companyId, clase, idSat, opciones);
  /* `datos` puede venir del proveedor dentro de `r`. Esta es la otra puerta por
     la que la telemetria llegaba a la pantalla, y la pantalla las mezcla:
     `{ ...item.datos, ...det.datos }`. Se tapan las dos o no se tapa ninguna. */
  if (r?.texto) return { ...r, ...(r.datos ? { datos: sinTelemetria(r.datos) } : {}) };

  const ficha = await fichaDeEntrada(companyId, clase, idSat);
  if (!ficha) return r;
  return {
    ...r,
    ...(r?.datos ? { datos: sinTelemetria(r.datos) } : {}),
    texto: textoDeEncabezado(ficha), textoOrigen: 'encabezado',
  };
}

/**
 * Qué decir cuando no vino el documento.
 *
 * SatGo manda `descargaExitosa` y hasta ahora nadie lo miraba: llegaba dentro de
 * los datos crudos, se pintaba en la tabla de abajo, y la pantalla concluía por
 * su cuenta «el SAT mandó los datos pero no el PDF». Eso es una interpretación,
 * y era la equivocada: cuando el campo viene en `false`, el que no pudo bajarlo
 * es el proveedor, y reintentar más tarde suele funcionar.
 */
export function notaDeDescarga(r: any): string | null {
  if (r?.base64) return null;

  /* Lo que dijo el proveedor, leyendo sus campos de verdad (`errorDescarga` /
   * `errorDescargaPdf`). Ver `satgo-campos.ts`: esto lo calcula quien tiene el
   * objeto crudo delante, y aquí sólo se repite. Lo de abajo es el respaldo
   * para respuestas viejas o inesperadas. */
  if (typeof r?.motivo === 'string' && r.motivo.trim()) return r.motivo.trim();

  const d = r?.datos || {};
  const exitosa = primeraClave(d, ['descargaExitosa', 'DescargaExitosa', 'descarga_exitosa']);
  const mensaje = primeraClave(d, ['mensaje', 'Mensaje', 'error', 'Error', 'detalle']);

  if (exitosa !== undefined && !esVerdadero(exitosa)) {
    return 'El proveedor no pudo bajar el documento del SAT (descargaExitosa=false)'
      + (mensaje ? `: ${mensaje}` : '') + '. Se puede reintentar.';
  }
  /* Aquí había «El SAT mandó el texto del comunicado, sin PDF adjunto», que no
   * podía pasar nunca: el contrato de SatGo no tiene campo de cuerpo de texto
   * para el buzón —el contenido sólo viaja como PDF—, así que ese `r.texto`
   * era siempre null. Un mensaje que no se puede dar es peor que ninguno:
   * hacía creer que había una vía de leer sin PDF, y no la hay. */
  return 'El SAT no devolvió documento para este acto.';
}

function primeraClave(o: any, llaves: string[]): any {
  for (const k of llaves) if (o && o[k] !== undefined) return o[k];
  return undefined;
}

function esVerdadero(v: any): boolean {
  if (typeof v === 'boolean') return v;
  const s = String(v).trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'si' || s === 'sí';
}

/** Lo purga todo, de todas las empresas. Lo llama el repaso semanal. */
export async function purgarTodo(): Promise<number> {
  return purgarAntiguos({ meses: RETENCION_MESES });
}

/**
 * Los demás comunicados que vinieron en la misma llamada.
 *
 * Pedirle al proveedor UN comunicado con su PDF baja TODOS igual —no sabe
 * filtrar por id—. Antes se tiraban y a la siguiente se repetía la llamada,
 * cara y lenta, para bajar otra vez lo mismo. Esto los guarda.
 *
 * Se excluye el que ya se guardó arriba para no contar dos veces el intento.
 */
async function guardarElResto(companyId: string, menosEste: string): Promise<void> {
  const todos = await comunicadosConDocumento(companyId);
  for (const c of todos) {
    if (c.id === menosEste) continue;
    if (!c.base64) continue;      // sin PDF no hay nada que guardar ni que apuntar
    await guardarDocumento(companyId, 'comunicado', c.id, {
      base64: c.base64,
      nombre: c.archivos[0]?.nombre || 'Comunicado',
      nota: null,
    });
  }
}

/**
 * Cuántos documentos se intenta bajar en UNA corrida del repaso semanal.
 *
 * El número sale del coste, no del gusto: cada notificación son hasta tres PDF
 * y el proveedor los entrega en base64, que abulta ~33% más que el binario. Un
 * tope bajo deja la corrida corta y el atraso se absorbe en unas semanas; subirlo
 * alarga la corrida sin que nadie lo esté esperando, porque corre a las 6:00.
 */
export const TOPE_DESCARGA_CORRIDA = 40;

/**
 * BAJA EL CONTENIDO de lo que está guardado sin documento.
 *
 * Qué baja y qué no, y por qué:
 *
 *   · REQUERIMIENTOS y NOTIFICACIONES: el PDF completo, los tres. Son los que
 *     tienen efectos legales y plazo; sin el acto no se sabe qué piden y sin el
 *     acuse no se sabe desde cuándo corre el término.
 *   · COMUNICADOS: también, desde el 17/12/2026. Antes NO se bajaban, y hay que
 *     decir de frente lo que eso causaba, porque costó caro:
 *
 *     El listado pide `comunicadosfiel` con `descargar:false`, que según la
 *     documentación del proveedor «solo devuelve el título». La respuesta trae
 *     entonces `descargaExitosa:false` —claro: no se pidió descargar nada—, y
 *     eso es lo que quedaba guardado. La pantalla lo leía como un FALLO y
 *     enseñaba «El proveedor no pudo bajar el documento del SAT y no dijo por
 *     qué», cuando la verdad era que nadie se lo había pedido. Se llegó a
 *     explicar al usuario que el SAT no tenía ese documento. No era cierto.
 *
 *     El argumento de peso que justificaba excluirlos —«son muchos y casi
 *     siempre informativos»— no compensa: quien recibe un comunicado quiere
 *     leerlo, y mandarlo al portal es justo lo que se quería evitar.
 *
 *     Van aparte de las notificaciones porque se bajan de otra manera:
 *     `comunicadosfiel` con `descargar:true` entrega el lote ENTERO con sus
 *     PDF en UNA sola llamada. No hay páginas que recorrer ni una llamada por
 *     comunicado, así que el coste es una petición, no cuarenta.
 *
 * LA PARTE INCÓMODA, dicha de frente: el portal del SAT no sabe entregar un
 * acto suelto —`notificacionesfiel` baja el lote de su página entera—. Así que
 * cada corrida vuelve a leer desde la primera página; lo que ya está guardado
 * se salta sin volver a pedirlo, pero la lectura se repite. Por eso el tope se
 * cuenta en INTENTOS: garantiza que la corrida termina, y como los pendientes
 * se recorren de más reciente a más viejo, lo que llega hoy se atiende hoy.
 */
export async function bajarPendientes(
  companyId: string,
  opciones: { tope?: number; maxPaginas?: number } = {},
): Promise<{
  bajados: number; sinDocumento: number; pendientes: number;
  intentados: number; avisos: string[];
}> {
  const tope = Math.max(1, Math.min(200, Number(opciones.tope) || TOPE_DESCARGA_CORRIDA));

  /* Primero el archivo, después el portal: si no falta nada, no se molesta al
   * SAT. Una consulta local barata evita una conversación con e.firma cara. */
  const pendientes = await query(
    `SELECT clase, id_sat
       FROM sat_buzon
      WHERE company_id = $1
        AND documento IS NULL
        AND clase IN ('notificacion','requerimiento')
      ORDER BY fecha DESC NULLS LAST`,
    [companyId]);

  /* Sin notificaciones pendientes NO se vuelve con las manos vacías: los
   * comunicados tienen su propia cola y su propio endpoint, y están al final de
   * esta función. Salir aquí dejaría sin contenido justo a la empresa que lleva
   * su buzón al día, que es la que menos lo merece.
   *
   * La primera versión de esto SÍ salía aquí, con una copia del try/catch de
   * abajo. Dos copias del mismo manejo de error significan dos caminos, y una
   * prueba que recorre uno deja el otro sin cubrir: un sabotaje que quitaba la
   * protección de errores pasó inadvertido porque la prueba iba por la copia
   * que él no tocaba. Un solo sitio, y se acabó el problema. */
  const traido = pendientes.rows.length
    ? await notificacionesConDocumento(companyId, { maxPaginas: opciones.maxPaginas })
    : { filas: [] as any[], avisos: [] as string[] };

  /* Índice por el id que guardamos (`rowKey`, y `folio` como respaldo), para
   * emparejar lo que vino con lo que falta sin recorrer la lista por cada uno. */
  const porId = new Map<string, any>();
  for (const r of traido.filas) {
    const k = String(r?.rowKey ?? r?.folio ?? '').trim();
    if (k) porId.set(k, r);
  }

  let bajados = 0, sinDocumento = 0, intentados = 0;

  for (const p of pendientes.rows as Array<{ clase: Clase; id_sat: string }>) {
    if (intentados >= tope) break;

    const fila = porId.get(String(p.id_sat).trim());
    /* El portal no lo mandó en esta vuelta: ni se cuenta como intento ni se
     * apunta un fallo que no hubo. Puede ser que quedara en una página que no
     * se alcanzó, y eso ya lo dice `avisos`. */
    if (!fila) continue;

    const docs = documentosDeNotificacion(fila);
    const de = (nombre: string) => docs.find((d) => d.nombre === nombre);
    const notif = de('Notificación');
    const acto = de('Acto administrativo');
    const acuse = de('Acuse de notificación');

    await guardarDocumento(companyId, p.clase, p.id_sat, {
      base64: notif?.base64 || null,
      nombre: notif?.archivo || (notif ? 'Notificación' : null),
      acto: acto?.base64 || null,
      actoNombre: acto?.archivo || (acto ? 'Acto administrativo' : null),
      acuse: acuse?.base64 || null,
      acuseNombre: acuse?.archivo || (acuse ? 'Acuse de notificación' : null),
      enlace: enlaceDelSat(fila),
      /* Lo que dijo el proveedor cuando no vino nada, con sus palabras. Sin
       * esto sólo quedaría un null, y un null no distingue «este acto no tiene
       * PDF» de «la descarga falló y vale la pena volver el lunes». */
      nota: motivoSinDocumento(fila, docs.length > 0),
    });

    intentados++;
    if (docs.length) bajados++; else sinDocumento++;
  }

  /* Los comunicados, con su propia vía y su propio tope. Su error no tumba lo
   * anterior: las notificaciones son lo que obliga y ya están guardadas. */
  let com = { bajados: 0, sinDocumento: 0, intentados: 0, pendientes: 0 };
  try {
    com = await bajarComunicadosPendientes(companyId, tope);
  } catch (e: any) {
    traido.avisos.push(`No se pudieron bajar los comunicados: ${e?.message || e}`);
  }

  return {
    bajados: bajados + com.bajados,
    sinDocumento: sinDocumento + com.sinDocumento,
    intentados: intentados + com.intentados,
    pendientes: Math.max(0, pendientes.rows.length - bajados) + com.pendientes,
    avisos: traido.avisos,
  };
}

/**
 * Los comunicados guardados que todavía NO tienen documento, del más reciente
 * al más viejo.
 *
 * Está exportada a propósito, para poder probarla contra Postgres de verdad.
 * Con un mock de `query` no se prueba: la prueba mira el TEXTO del SQL, y un
 * `AND false` de más en el WHERE lo deja idéntico mientras devuelve cero filas
 * siempre. Fue justo ese sabotaje el que no tumbó nada y destapó el hueco
 * (ERRORES #136: lo que depende del motor se prueba contra el motor).
 */
export async function comunicadosSinDocumento(companyId: string): Promise<string[]> {
  const r = await query(
    `SELECT id_sat
       FROM sat_buzon
      WHERE company_id = $1
        AND documento IS NULL
        AND clase = 'comunicado'
      ORDER BY fecha DESC NULLS LAST`,
    [companyId]);
  return (r.rows as Array<{ id_sat: string }>).map((x) => x.id_sat);
}

/**
 * EL CONTENIDO DE LOS COMUNICADOS.
 *
 * Una llamada basta: `comunicadosfiel` con `descargar:true` trae el lote entero
 * con sus PDF. Por eso no se recorren páginas ni se gasta un intento por
 * comunicado, como sí pasa con las notificaciones.
 *
 * El tope se sigue respetando aunque la red ya esté pagada: lo que cuesta a
 * partir de aquí es ESCRIBIR, y un buzón con años de atraso metería miles de
 * PDF en una sola corrida. Lo que no entre hoy entra el lunes siguiente, y como
 * se recorren de más reciente a más viejo, lo de esta semana se atiende esta
 * semana.
 */
async function bajarComunicadosPendientes(
  companyId: string, tope: number,
): Promise<{ bajados: number; sinDocumento: number; intentados: number; pendientes: number }> {
  const vacio = { bajados: 0, sinDocumento: 0, intentados: 0, pendientes: 0 };

  /* Primero el archivo: si no falta ninguno, no se molesta al portal. */
  const pendientes = { rows: (await comunicadosSinDocumento(companyId)).map((id_sat) => ({ id_sat })) };

  if (!pendientes.rows.length) return vacio;

  const todos = await comunicadosConDocumento(companyId);
  const porId = new Map<string, any>();
  for (const c of todos) porId.set(String(c.id).trim(), c);

  let bajados = 0, sinDocumento = 0, intentados = 0;

  for (const p of pendientes.rows as Array<{ id_sat: string }>) {
    if (intentados >= tope) break;

    const c = porId.get(String(p.id_sat).trim());
    /* El portal no lo devolvió en esta vuelta: ni intento ni fallo apuntado. */
    if (!c) continue;

    await guardarDocumento(companyId, 'comunicado', p.id_sat, {
      base64: c.base64 || null,
      nombre: c.archivos?.[0]?.nombre || (c.base64 ? 'Comunicado' : null),
      /* Un comunicado no tiene acto ni acuse: eso es de las notificaciones. */
      acto: null, actoNombre: null, acuse: null, acuseNombre: null,
      enlace: c.enlace || null,
      /* Ahora sí es un motivo de verdad: viene de una llamada que SÍ pidió el
       * documento. El `descargaExitosa:false` del listado no lo era. */
      nota: c.motivo || null,
    });

    intentados++;
    if (c.base64) bajados++; else sinDocumento++;
  }

  return {
    bajados, sinDocumento, intentados,
    pendientes: Math.max(0, pendientes.rows.length - bajados),
  };
}
