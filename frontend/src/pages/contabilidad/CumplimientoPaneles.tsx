/**
 * Cumplimiento — paneles reutilizables (Notificaciones · Declaraciones · Información
 * fiscal · Validar CFDI). Antes vivían en el hub «Cumplimiento fiscal» (ServiciosSat,
 * ya retirado); ahora se consultan en VENTANAS EMERGENTES desde el Panel fiscal.
 * Consultas en línea con la CIEC de la empresa (salvo Validar CFDI, que sólo usa el RFC).
 */
import { useState, useEffect, Fragment, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileSearch, BadgeCheck, AlertTriangle, Loader2, FileText, Mail, MailOpen, RefreshCw, Upload, X, ExternalLink, Ban, ClipboardPaste } from 'lucide-react';
import api from '@/services/api';
import { PuntosCargando } from '@/components/PuntosCargando';
import { aTextoMx } from '@/components/CampoFecha';

const Q_INFO = ['cumpl-info-fiscal'];

/**
 * Abre un documento (data-URL base64) y lo DEJA EN «Descargas».
 *
 * Antes sólo se abría en una pestaña: el acuse o la declaración se veían pero
 * no quedaban guardados, y había que volver a consultarlos al SAT para
 * archivarlos. Ahora se descarga siempre y además se abre para verlo.
 */
function abrirDoc(dataUrl: string, nombre = 'Documento_SAT') {
  try {
    const [meta, b64] = dataUrl.split(',');
    const mime = meta.match(/data:(.*?);/)?.[1] || 'application/pdf';
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const blob = new Blob([arr], { type: mime });
    const ext = mime.includes('pdf') ? 'pdf' : mime.includes('xml') ? 'xml' : mime.includes('zip') ? 'zip' : 'bin';
    void api.verYDescargar(blob, `${nombre.replace(/[^\w.-]+/g, '_').slice(0, 80)}.${ext}`);
  } catch { /* noop */ }
}

/* ═══════════════ Notificaciones y comunicados ═══════════════ */
interface Notif {
  id?: string; asunto?: string; titulo?: string; fecha?: string; fechaOrden?: string;
  leido?: boolean; texto?: string; folio?: string;
  /** 'comunicado' | 'aviso' — cada uno se lee con su propio endpoint. */
  tipo?: string;
  /** 'requerimiento' | 'notificacion' — en qué pestaña va. No cambia cómo se lee. */
  clase?: string;
  /** Comunicado que avisa de una omisión: no obliga, pero conviene atenderlo. */
  porOmision?: boolean;
  /** Todo lo que mandó el SAT de ese renglón (rótulo → valor). */
  datos?: Record<string, string>;
}

function ItemNotif({ n, onOpen }: { n: Notif; onOpen: (n: Notif) => void }) {
  const leido = !!n.leido;
  return (
    <li>
      <button onClick={() => onOpen(n)}
        title="Abrir para leer"
        className="w-full flex items-start gap-2.5 py-2 text-left hover:bg-gray-50 rounded px-1 -mx-1">
        {leido ? <MailOpen size={18} className="text-emerald-500 mt-0.5 shrink-0" />
          : <Mail size={18} className="text-rose-500 mt-0.5 shrink-0" />}
        <div className="min-w-0 flex-1">
          <p className={`text-sm truncate ${leido ? 'text-gray-600' : 'text-gray-900 font-medium'}`}>{n.asunto || n.titulo || 'Sin asunto'}</p>
          {n.porOmision && (
            <span className="inline-block text-[10px] bg-amber-100 text-amber-800 border border-amber-200 rounded px-1 py-px mt-0.5">
              avisa de una omisión
            </span>
          )}
          {n.fecha && <p className="text-[11px] text-gray-400">{n.fecha}</p>}
          {n.texto && <p className="text-xs text-gray-500 line-clamp-2">{n.texto}</p>}
        </div>
      </button>
    </li>
  );
}

function ColumnaNotif({ titulo, items, onOpen, tono, vacio }: {
  titulo: string; items: Notif[]; onOpen: (n: Notif) => void;
  tono?: 'rojo'; vacio?: string;
}) {
  // Descendente: primero la más reciente. Se ordena por la clave ISO (fechaOrden),
  // NO por la fecha visible (DD/MM/AAAA), que ordenaría por día en vez de por año.
  const orden = [...items].sort((a, b) => String(b.fechaOrden || b.fecha || '').localeCompare(String(a.fechaOrden || a.fecha || '')));
  const sinLeer = orden.filter((n) => !n.leido).length;
  return (
    <div className={`rounded-lg shadow p-4 ${tono === 'rojo' && orden.length ? 'bg-rose-50 border border-rose-200' : 'bg-white'}`}>
      <h4 className="text-sm font-semibold text-gray-800 mb-1 flex items-center justify-between gap-2">
        <span>{titulo}</span>
        {orden.length > 0 && (
          <span className={`text-[11px] font-normal px-1.5 py-0.5 rounded ${
            sinLeer > 0 ? 'bg-rose-600 text-white' : 'bg-gray-100 text-gray-500'}`}>
            {sinLeer > 0 ? `${sinLeer} sin abrir` : `${orden.length}`}
          </span>
        )}
      </h4>
      {orden.length === 0
        ? <p className="text-sm text-gray-400 italic py-8 text-center">{vacio || `Sin ${titulo.toLowerCase()} por ahora.`}</p>
        : <ul className="divide-y">{orden.map((n, i) => <ItemNotif key={n.id || i} n={n} onOpen={onOpen} />)}</ul>}
    </div>
  );
}

/** Rótulos legibles para los campos que manda el SAT (los nombra en camelCase). */
const ROTULO_SAT: Record<string, string> = {
  acto: 'Acto', autoridad: 'Autoridad', folio: 'Folio', fecha: 'Fecha',
  estatus: 'Estatus', estado: 'Estado', tipoNotificacion: 'Tipo de notificación',
  medioNotificacion: 'Medio de notificación', fechaNotificacion: 'Fecha de notificación',
  fechaVencimiento: 'Vence', fechaPublicacion: 'Publicado', numeroDocumento: 'Número de documento',
  rfc: 'RFC', titulo: 'Título', esLeido: 'Leído', id: 'Id', rowKey: 'Clave',
};
/** camelCase → «Camel case», para lo que no esté en la tabla de arriba. */
const rotulo = (k: string) =>
  ROTULO_SAT[k] || k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());

/* No se repite arriba y abajo lo que ya va en el encabezado del modal. */
const EN_ENCABEZADO = new Set(['acto', 'asunto', 'titulo', 'fecha', 'id', 'rowKey']);

/* TELEMETRÍA DE LA DESCARGA — no se enseña, y la razón importa.
 *
 * El LISTADO pide `comunicadosfiel` con `descargar:false`, que según la
 * documentación del proveedor «solo devuelve el título». Su respuesta trae por
 * tanto `descargaExitosa:false` —no se pidió descargar nada— y eso es lo que
 * queda guardado en `datos`.
 *
 * Enseñarlo hacía leer un fallo donde no lo hubo. «Leído: false» se entendió
 * como «no se puede leer» y «Descarga Exitosa: false» como «el SAT no lo
 * mandó», cuando ninguna de las dos cosas era cierta. El estado real de la
 * descarga lo dice el aviso de abajo, que lo calcula el backend sobre una
 * llamada que SÍ pidió el documento. */
const TELEMETRIA = new Set([
  'esLeido', 'leido', 'descargaExitosa', 'fechaDescarga', 'errorDescarga',
  'pdfDescargado', 'errorDescargaPdf',
]);

/* EL BUZÓN TRIBUTARIO. La salida de última instancia cuando el documento no
 * baja y el proveedor tampoco manda enlace directo —que es lo normal—. Esta
 * dirección es estable; `buzontributario.sat.gob.mx` no responde. */
const BUZON_SAT = 'https://www.sat.gob.mx/portal/public/tramites/buzon-tributario';

/** Modal para LEER un comunicado/aviso: trae del SAT (vía SatGo) su documento,
 *  su texto y TODOS los campos del trámite. */
function ModalComunicado({ item, onClose }: { item: Notif; onClose: () => void }) {
  const [det, setDet] = useState<any>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  /* Cada «Reintentar» sube este contador y vuelve a pedirlo FORZANDO la
     descarga, que es lo que hace falta cuando el proveedor contestó
     `descargaExitosa:false`: no es que no haya PDF, es que él no pudo bajarlo. */
  const [intento, setIntento] = useState(0);
  /* El texto que el contribuyente pega del portal del SAT. Ver el boton de
     abajo: en un comunicado el cuerpo vive como HTML dentro del portal y el
     proveedor no lo expone, asi que o se pega o se pierde cuando el SAT lo
     purgue. */
  const [pegando, setPegando] = useState(false);
  const [borrador, setBorrador] = useState('');
  const [guardando, setGuardando] = useState(false);
  const esAviso = item.tipo === 'aviso';
  const esComunicado = item.tipo === 'comunicado' || esAviso;

  async function guardarTexto() {
    const limpio = borrador.trim();
    if (!limpio) return;
    setGuardando(true);
    try {
      await api.guardarTextoBuzon(esComunicado ? 'comunicado' : 'notificacion', String(item.id), limpio);
      /* Se vuelve a pedir la ficha en vez de pintar el borrador: asi lo que se
         ve es lo que QUEDO GUARDADO, no lo que se escribio. Si algo se perdio
         por el camino, se nota ahora y no dentro de tres anos. */
      setPegando(false); setBorrador(''); setIntento((n) => n + 1);
    } catch (e: any) {
      setError(e?.response?.data?.message || 'No se pudo guardar el texto.');
    } finally { setGuardando(false); }
  }
  useEffect(() => {
    let vivo = true;
    (async () => {
      setCargando(true); setError('');
      try {
        if (item.id) {
          /* Cada cosa por su endpoint: un AVISO no está en «comunicados», y
             pedirlo ahí devolvía el encabezado y nada más. */
          const forzar = intento > 0;
          const r: any = esAviso
            ? await api.getNotificacionContenido(item.id, { forzar, clase: (item as any).clase })
            : await api.getComunicadoContenido(item.id, forzar);
          if (vivo) setDet(r?.data || {});
        } else if (vivo) setDet({});
      } catch (e: any) { if (vivo) setError(e?.response?.data?.message || 'No se pudo traer el contenido del SAT.'); }
      finally { if (vivo) setCargando(false); }
    })();
    return () => { vivo = false; };
  }, [item.id, esAviso, intento]);

  const texto = det?.texto || item.texto;
  /* DE DÓNDE SALIÓ EL TEXTO. «pdf» es el contenido del acto; «encabezado» es la
     ficha de lo que el SAT mandó, que NO es el acto y hay que decirlo: enseñarla
     sin distinguir haría creer que el requerimiento dice sólo eso. */
  const esFicha = det?.textoOrigen === 'encabezado';
  /* Los archivos del detalle; si el proveedor sólo mandó uno suelto, ése. */
  const archivos: Array<{ nombre: string; base64: string }> =
    det?.archivos?.length ? det.archivos : (det?.base64 ? [{ nombre: 'Documento', base64: det.base64 }] : []);
  /* Todos los campos: los del detalle mandan sobre los del listado. */
  const datos: Record<string, string> = { ...(item.datos || {}), ...(det?.datos || {}) };
  const campos = Object.entries(datos).filter(
    ([k, v]) => !EN_ENCABEZADO.has(k) && !TELEMETRIA.has(k) && String(v).trim() !== '');
  /* Lo dice el backend leyendo `descargaExitosa`, que es el único que lo sabe. */
  const nota: string = String(det?.descargaNota || det?.motivo || '');
  /* Reintentar sólo tiene sentido cuando el fallo fue del proveedor. Si el SAT
     dijo que no hay documento, el botón sería una promesa falsa. */
  const falloProveedor = !archivos.length && /proveedor no pudo bajar|sesi[oó]n|intenta|timeout|tiempo/i.test(nota);
  const enlace: string | null = det?.enlace || null;
  /* Lo que el proveedor mandó en `enlace` y no se pudo abrir. Se enseña en vez
     de tragárselo: hoy creemos que ese campo viene siempre vacío, y esto es lo
     único que lo desmentiría. Si algún día sale aquí una ruta relativa, se
     sabrá qué preguntarle al proveedor. */
  const enlaceCrudo: string | null = det?.enlaceCrudo || null;

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      {/* ANCHO. Un comunicado del SAT es una carta entera —pasos para aclarar,
          fundamento legal, teléfonos— y en 512 px salía en una columna
          intransitable. Con 56rem se lee de corrido. */}
      <div className="bg-white rounded-xl shadow-2xl max-w-4xl w-full max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 px-5 py-3 border-b">
          <div className="min-w-0">
            <h3 className="font-bold text-gray-900">{item.asunto || item.titulo || (esAviso ? 'Notificación' : 'Comunicado')}</h3>
            {item.fecha && <p className="text-xs text-gray-400">{item.fecha}</p>}
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700 shrink-0"><X size={18} /></button>
        </div>
        <div className="p-5 space-y-3 text-sm">
          {cargando && <p className="text-primary flex items-center gap-2"><PuntosCargando /> Trayendo el contenido del SAT…</p>}
          {error && <p className="text-rose-700 bg-rose-50 border border-rose-200 rounded px-3 py-2">{error}</p>}
          {!cargando && !error && (
            <>
              {/* EL CONTENIDO VA PRIMERO, no el botón de descargar.
                  Antes esta pantalla sólo ofrecía un PDF: si el proveedor no lo
                  conseguía —y falla seguido—, no había nada que leer. Ahora el
                  texto se saca del documento al guardarlo, y cuando no hay
                  documento se arma la ficha con lo que el SAT sí mandó. Se lee
                  aquí, sin descargar nada. */}
              {texto && (
                <div className={`whitespace-pre-wrap leading-relaxed border rounded-lg p-4 max-h-[55vh] overflow-y-auto font-mono text-[13px] ${
                  esFicha ? 'bg-amber-50/50 border-amber-200 text-gray-700'
                          : 'bg-gray-50 text-gray-800'}`}>
                  {texto}
                </div>
              )}

              {/* El PDF, cuando lo hay, queda como RESPALDO: es el documento
                  ante el SAT, pero ya no es la única forma de enterarse. */}
              {archivos.map((a, i) => (
                <button key={i} onClick={() => abrirDoc(a.base64, `${a.nombre}_${item.asunto || ''}`)}
                  title="Se abre para verlo y queda guardado en Descargas"
                  className="inline-flex items-center gap-2 border border-rose-300 text-rose-700 bg-white px-3 py-1.5 rounded-lg hover:bg-rose-50 text-sm font-semibold mr-2">
                  <FileText size={16} /> {a.nombre} (PDF)
                </button>
              ))}

              {/* TODOS los campos del trámite: medio y fecha de notificación,
                  estatus, vencimiento, número de documento… El listado sólo
                  enseñaba el acto y la autoridad, que no alcanza para atenderla. */}
              {/* Si el texto de arriba ES la ficha, esta tabla repite lo mismo
                  campo por campo. Se calla. */}
              {campos.length > 0 && !esFicha && (
                <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 border-t pt-3 text-xs">
                  {campos.map(([k, v]) => (
                    <Fragment key={k}>
                      <dt className="text-gray-500 whitespace-nowrap">{rotulo(k)}</dt>
                      <dd className="text-gray-800 break-words">{String(v)}</dd>
                    </Fragment>
                  ))}
                </dl>
              )}

              {/* QUÉ SE DICE CUANDO NO VINO EL PDF.
                  Antes siempre decía «el SAT mandó los datos pero no el PDF», y
                  eso era una conclusión nuestra, no un dato. SatGo manda
                  `descargaExitosa` y nadie lo miraba: cuando viene en false, el
                  que no pudo bajarlo es el PROVEEDOR, y reintentar suele
                  funcionar. Ahora lo dice el backend y aquí sólo se repite. */}
              {!archivos.length && (
                <div className={`rounded-lg px-3 py-2 text-xs ${
                  falloProveedor ? 'bg-amber-50 border border-amber-200 text-amber-800'
                                 : 'bg-gray-50 border text-gray-500'}`}>
                  {/* Cuando arriba ya está la ficha, ésta no repite que el
                      documento no llegó: lo dice su primera línea. Aquí quedan
                      el motivo del proveedor y las dos salidas. */}
                  <p>
                    {esFicha
                      ? (nota || `Arriba está lo que el SAT mandó de este ${esAviso ? 'aviso' : 'comunicado'}; el documento en sí no se consiguió.`)
                      : (nota
                        || (texto || campos.length > 0
                          ? `Sin documento adjunto en este ${esAviso ? 'aviso' : 'comunicado'}.`
                          : `El SAT no devolvió el contenido de este ${esAviso ? 'aviso' : 'comunicado'} (sólo el encabezado). Ábrelo en el buzón tributario del SAT si necesitas el detalle.`))}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {/* EL REINTENTO SOLO DONDE PUEDE FUNCIONAR.
                        En una notificacion o un requerimiento hay un PDF de
                        verdad y volver a pedirlo a veces lo trae. En un
                        COMUNICADO no: el contrato de SatGo tiene diez campos y
                        ninguno lleva el cuerpo, porque el SAT lo publica como
                        HTML dentro de su portal. Ahi el boton era una promesa
                        falsa —se puede pulsar cien veces y nunca traera nada—,
                        y encima el aviso ambar lo presentaba como una averia
                        pasajera. No lo es: es como funciona. */}
                    {falloProveedor && !esComunicado && (
                      <button onClick={() => setIntento((n) => n + 1)} disabled={cargando}
                        className="inline-flex items-center gap-1.5 border border-amber-300 bg-white px-3 py-1 rounded hover:bg-amber-100 disabled:opacity-50">
                        <RefreshCw size={12} /> Reintentar la descarga
                      </button>
                    )}
                    {/* LO QUE SI RESUELVE EL HUECO. NEXO no puede traer ese
                        HTML, pero puede GUARDARLO cuando lo pegas: el buzon del
                        SAT no conserva los comunicados para siempre y NEXO
                        guarda veinte anos. El dia que el SAT lo quite, esta
                        copia sera la unica que haya. */}
                    {esComunicado && !pegando && (
                      <button onClick={() => { setPegando(true); setBorrador(''); }}
                        className="inline-flex items-center gap-1.5 border border-blue-300 bg-white px-3 py-1 rounded text-blue-700 hover:bg-blue-50">
                        <ClipboardPaste size={12} /> Pegar aqui el texto del comunicado
                      </button>
                    )}
                    {/* LA SALIDA DE VERDAD cuando el PDF no baja. Reintentar a
                        veces funciona y a veces no; el enlace del SAT siempre
                        lleva al documento. Dejar sólo el botón era dejar al
                        usuario sin camino cuando el reintento fallaba. */}
                    {/* SIEMPRE hay una salida al portal. El enlace directo sólo
                        existe cuando el proveedor lo manda —y muchas veces no
                        lo manda—; entonces se va al buzón tributario, que
                        siempre está en la misma dirección. Dejar únicamente el
                        botón de reintentar era dejar sin camino a quien ya lo
                        había pulsado tres veces. */}
                    <a href={enlace || BUZON_SAT} target="_blank" rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 border border-gray-300 bg-white px-3 py-1 rounded hover:bg-gray-100">
                      <ExternalLink size={12} />
                      {enlace ? 'Abrirlo en el buzón del SAT' : 'Ir al buzón tributario del SAT'}
                    </a>
                  </div>

                  {/* El proveedor mandó algo como enlace pero no es una
                      dirección que se pueda abrir. No se completa inventando el
                      host -llevaría a una página equivocada, peor que a
                      ninguna-, pero tampoco se esconde. */}
                  {enlaceCrudo && (
                    <p className="mt-2 text-[11px] text-gray-500">
                      El proveedor mandó esto como enlace, y no es una dirección que se pueda
                      abrir: <code className="rounded bg-gray-100 px-1">{enlaceCrudo}</code>
                    </p>
                  )}

                  {/* EL AREA DE PEGADO. Se abre bajo los botones para que el
                      usuario tenga a la vista el enlace al portal mientras
                      copia: son dos ventanas y el ir y venir es el trabajo. */}
                  {pegando && (
                    <div className="mt-3 border-t pt-3">
                      <p className="mb-1.5 text-gray-600">
                        Abre el comunicado en el buzón del SAT con el signo «+», copia el texto
                        —tablas incluidas— y pégalo aquí. Queda guardado en NEXO aunque el SAT lo quite.
                      </p>
                      <textarea
                        value={borrador} onChange={(e) => setBorrador(e.target.value)}
                        rows={10} autoFocus
                        placeholder="Pega aquí el texto del comunicado…"
                        className="w-full rounded border border-gray-300 p-2 font-mono text-[11px] focus:border-blue-400 focus:outline-none" />
                      <div className="mt-2 flex items-center gap-2">
                        <button onClick={guardarTexto} disabled={guardando || !borrador.trim()}
                          className="rounded bg-blue-600 px-3 py-1 text-white hover:bg-blue-700 disabled:opacity-40">
                          {guardando ? 'Guardando…' : 'Guardar el texto'}
                        </button>
                        <button onClick={() => { setPegando(false); setBorrador(''); }}
                          className="rounded border border-gray-300 bg-white px-3 py-1 hover:bg-gray-100">
                          Cancelar
                        </button>
                        {/* El contador no es adorno: pegar media pagina y que
                            entren 40 caracteres significa que el copiado se
                            corto, y eso se ve aqui antes de guardar. */}
                        {borrador.trim() && (
                          <span className="text-[11px] text-gray-400">
                            {borrador.trim().length.toLocaleString('es-MX')} caracteres
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
              {det?.desdeArchivo && archivos.length > 0 && (
                <p className="text-[11px] text-gray-400">
                  Este documento ya estaba guardado; no se volvió a pedir al SAT.
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * SOLICITUDES DE CANCELACIÓN PENDIENTES.
 *
 * Cuando un proveedor cancela una factura que requiere tu aceptación, el SAT te
 * pone la petición y **corren 72 horas**: pasado el plazo se cancela sola por
 * silencio. Una factura de la que ya dedujiste el IVA puede quedar cancelada
 * sin que nadie haya dicho que sí, sólo porque nadie entró al portal.
 *
 * Por eso va ARRIBA del buzón y en rojo, aunque técnicamente no sea un
 * requerimiento: es lo único de esta pantalla con un reloj de 72 horas.
 *
 * Aceptar o rechazar se hace en el portal del SAT. Aquí se AVISA, que es lo que
 * faltaba — no se decide por nadie.
 */
function AvisoCancelaciones() {
  const q = useQuery({
    queryKey: ['cancelaciones-pendientes'],
    queryFn: () => api.getCancelacionesPendientes(),
    /* Si el proveedor no contesta, esto no puede tumbar el buzón entero. */
    retry: false,
  });

  const pesos = (n: number | null, m: string | null) =>
    n == null ? '' : `${n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${m || 'MXN'}`;

  const [enviando, setEnviando] = useState<string | null>(null);
  const [resultado, setResultado] = useState<string | null>(null);

  const d: any = (q.data as any)?.data || {};
  const pend: any[] = (d.peticiones || []).filter((p: any) => !p.yaCancelada);

  /* RESPONDER DESDE AQUI. Antes esta tarjeta terminaba diciendo «aceptar o
     rechazar se hace en el buzon tributario del SAT», y mientras tanto el
     plazo de 72 horas corria. Ahora se contesta sin salir.

     SIEMPRE con confirmacion, y nombrando lo que esta en juego: aceptar es
     IRREVERSIBLE y si ya dedujiste esa factura te quedas sin el comprobante
     del gasto. Rechazar conserva la factura, asi que es la opcion segura. */
  const responder = async (p: any, respuesta: 'Aceptacion' | 'Rechazo') => {
    const quien = p.emisorNombre || p.emisorRfc || 'el emisor';
    const cuanto = p.total != null ? ` por ${pesos(p.total, p.moneda)}` : '';
    const aviso = respuesta === 'Aceptacion'
      ? `ACEPTAR la cancelacion de la factura de ${quien}${cuanto}.\n\n`
        + 'Esto NO se puede deshacer. Si ya dedujiste esta factura, te quedas '
        + 'sin el comprobante del gasto.\n\n¿Continuar?'
      : `RECHAZAR la cancelacion de la factura de ${quien}${cuanto}.\n\n`
        + 'La factura sigue vigente. ¿Continuar?';
    if (!window.confirm(aviso)) return;

    setEnviando(p.uuid);
    setResultado(null);
    try {
      const r: any = await api.responderCancelacion(p.uuid, respuesta);
      const dato = r?.data || {};
      /* Un error del portal NO se enseña como «listo»: el plazo sigue
         corriendo y quien lea esto tiene que saber que le toca el portal. */
      setResultado(dato.ok
        ? `${respuesta === 'Aceptacion' ? 'Aceptada' : 'Rechazada'}. El SAT lo registró.`
        : `No se pudo: ${dato.motivo || 'el proveedor no dijo por qué'}. `
          + 'El plazo sigue corriendo: respóndela en el buzón tributario del SAT.');
      if (dato.ok) q.refetch();
    } catch (e: any) {
      setResultado(e?.response?.data?.message
        || 'No se pudo responder. El plazo sigue corriendo: ve al buzón tributario del SAT.');
    } finally { setEnviando(null); }
  };

  if (q.isLoading || !pend.length) return null;

  return (
    <div className="bg-rose-50 border-2 border-rose-300 rounded-lg px-4 py-3 space-y-2">
      <div className="flex items-start gap-2 text-rose-900">
        <Ban size={17} className="shrink-0 mt-0.5" />
        <div className="text-sm">
          <b>{pend.length} solicitud(es) de cancelación</b> esperando tu respuesta.
          {' '}<b>Corren 72 horas</b>: si nadie contesta, la factura <b>se cancela sola</b>.
          {' '}Si ya dedujiste su IVA, eso te deja sin el comprobante.
        </div>
      </div>
      <ul className="text-xs text-rose-900 space-y-1 pl-6">
        {pend.map((p) => (
          <li key={p.uuid} className="flex flex-wrap gap-x-2 items-baseline">
            {p.conocida ? (
              <>
                <span className="font-semibold">{p.emisorNombre || p.emisorRfc}</span>
                <span className="font-mono text-[10px] text-rose-700">{p.emisorRfc}</span>
                {p.total != null && <span className="tabular-nums">{pesos(p.total, p.moneda)}</span>}
                {(p.serie || p.folio) && <span className="text-rose-700">{[p.serie, p.folio].filter(Boolean).join('-')}</span>}
              </>
            ) : (
              /* Puede ser una factura que todavía no se ha bajado del SAT. Se
                 enseña igual —el plazo corre igual— diciendo que no la tenemos,
                 en vez de esconderla porque no la reconocemos. */
              <span className="italic">Factura que aún no está en la bóveda</span>
            )}
            <span className="font-mono text-[10px] text-rose-600 break-all">{p.uuid}</span>
            {/* RECHAZAR PRIMERO, y a propósito: es la opción segura -conserva la
                factura- y aceptar no se deshace. El botón peligroso no va
                donde cae el dedo por inercia. */}
            <span className="flex gap-1.5 ml-auto shrink-0">
              <button onClick={() => responder(p, 'Rechazo')} disabled={enviando === p.uuid}
                title="La factura sigue vigente"
                className="border border-rose-400 bg-white text-rose-800 px-2 py-0.5 rounded hover:bg-rose-100 disabled:opacity-50 font-semibold">
                {enviando === p.uuid ? '…' : 'Rechazar'}
              </button>
              <button onClick={() => responder(p, 'Aceptacion')} disabled={enviando === p.uuid}
                title="Irreversible: la factura queda cancelada"
                className="border border-gray-300 bg-white text-gray-600 px-2 py-0.5 rounded hover:bg-gray-100 disabled:opacity-50">
                {enviando === p.uuid ? '…' : 'Aceptar'}
              </button>
            </span>
          </li>
        ))}
      </ul>
      {resultado && (
        <p className="text-[11px] font-semibold text-rose-900 bg-white border border-rose-300 rounded px-2 py-1 ml-6">
          {resultado}
        </p>
      )}
      <p className="text-[11px] text-rose-800 pl-6">
        Se responde desde aquí con tu e.firma. También puedes hacerlo en el{' '}
        <b>buzón tributario del SAT</b>.
      </p>
    </div>
  );
}

export function PanelNotificaciones() {
  /* EL BUZÓN, EN TRES.
   *
   * Antes eran dos columnas: «Comunicados» y «Avisos», y en la segunda caía
   * todo lo notificado junto. Un REQUERIMIENTO —que corre plazo y acaba en
   * multa si se deja pasar— se veía igual que un aviso informativo, perdido
   * entre veinte renglones.
   *
   * Ahora van separados por lo que OBLIGAN:
   *   Requerimientos — exigen algo y corre el reloj. Primero y en rojo.
   *   Notificaciones — actos notificados legalmente.
   *   Comunicados    — informativos; el SAT mismo dice que no obligan.
   *
   * Sobre rojo (cerrado) = sin leer; sobre verde (abierto) = leído. */
  const [meses, setMeses] = useState(6);
  const [sincronizando, setSincronizando] = useState(false);
  const [ultimaSync, setUltimaSync] = useState<string>('');
  const q = useQuery({
    queryKey: ['buzon-notif', meses],
    queryFn: () => api.getBuzonNotificaciones(meses),
  });

  /* «Actualizar» ya no es recargar la pantalla: pregunta al PORTAL, guarda lo
     nuevo y purga lo de más de dos años. Tarda —son tres consultas con
     e.firma—, por eso se avisa en el botón y se dice qué trajo. */
  const actualizar = async () => {
    setSincronizando(true); setUltimaSync('');
    try {
      const r: any = await api.sincronizarBuzon();
      const d = r?.data || {};
      setUltimaSync(!d.conectado
        ? (d.motivo || 'Sin e.firma vigente: no se pudo preguntar al SAT.')
        : d.nuevos
          ? `${d.nuevos} nuevo(s) del SAT.`
          : 'Nada nuevo en el SAT.');
      await q.refetch();
    } catch (e: any) {
      setUltimaSync(e?.response?.data?.message || 'No se pudo preguntar al SAT.');
    } finally { setSincronizando(false); }
  };
  const d: any = (q.data as any)?.data || {};
  const comunicados: Notif[] = d.comunicados || [];
  /* Si el backend es viejo y sólo manda `avisos`, se reparten aquí en vez de
   * dejar dos pestañas vacías. */
  const notificaciones: Notif[] = d.notificaciones || (d.avisos || []).filter((n: any) => n.clase !== 'requerimiento');
  const requerimientos: Notif[] = d.requerimientos || (d.avisos || []).filter((n: any) => n.clase === 'requerimiento');
  /* Ya no se pregunta «¿conecta?»: la pantalla lee del archivo y ése responde
     siempre. Lo que puede fallar es TRAER LO NUEVO, y eso lo dice
     `sincronizacion` cuando la primera consulta de una empresa no pudo hacerse
     —casi siempre, por e.firma vencida—. */
  const noPudoTraer: string = d.sincronizacion && !d.sincronizacion.conectado
    ? (d.sincronizacion.motivo || 'Sin e.firma vigente') : '';
  const [abierto, setAbierto] = useState<Notif | null>(null);

  const sinLeer = (xs: Notif[]) => xs.filter((n) => !n.leido).length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-gray-500 bg-gray-50 border rounded px-3 py-1.5 flex items-center gap-2 flex-1 min-w-[16rem]">
          <Mail size={13} className="text-rose-500" /> Sin leer &nbsp;·&nbsp; <MailOpen size={13} className="text-emerald-500" /> Leído
          &nbsp;— el más reciente arriba. Se conserva {Math.round((d.retencionMeses || 24) / 12)} años
          aunque el SAT lo retire del portal.
          {(ultimaSync || noPudoTraer) && (
            <span className="ml-1 font-semibold text-gray-700">{ultimaSync || `No se pudo traer lo nuevo: ${noPudoTraer}.`}</span>
          )}
        </p>
        <div className="flex items-center gap-2 shrink-0">
          {/* Cuánto se mira hacia atrás. El portal del SAT se vuelve lento con
              periodos largos, por eso arranca en 6 meses y se amplía a mano.
              «Todo el buzón» existe porque el SAT guarda desde 2014: hay
              quien tiene mensajes de hace diez años, y la pantalla enseñaba
              dos donde el portal mostraba once. Tarda más, y por eso no es
              el valor de inicio. */}
          <label className="text-xs text-gray-500">Últimos</label>
          <select value={meses} onChange={(e) => setMeses(Number(e.target.value))}
            className="border rounded-lg px-2 py-1.5 text-sm text-gray-700">
            <option value={3}>3 meses</option>
            <option value={6}>6 meses</option>
            <option value={12}>12 meses</option>
            <option value={24}>24 meses</option>
            <option value={60}>5 años</option>
            <option value={240}>Todo el buzón</option>
          </select>
          <button onClick={actualizar} disabled={sincronizando || q.isFetching}
            title="Le pregunta al SAT y guarda lo nuevo. Tarda: son tres consultas con e.firma."
            className="flex items-center gap-1.5 border px-3 py-1.5 rounded-lg hover:bg-gray-50 text-sm text-gray-600 disabled:opacity-50">
            {sincronizando || q.isFetching ? <PuntosCargando /> : <RefreshCw size={14} />} Actualizar
          </button>
        </div>
      </div>

      <AvisoCancelaciones />

      {/* Los requerimientos primero y a lo ancho: son los que tienen plazo. */}
      {requerimientos.length > 0 && (
        <div className="bg-rose-50 border border-rose-200 text-rose-900 rounded-lg px-3 py-2 text-sm flex items-center gap-2">
          <AlertTriangle size={15} className="shrink-0" />
          <span>
            <b>{requerimientos.length} requerimiento(s)</b> del SAT
            {sinLeer(requerimientos) > 0 && <> — {sinLeer(requerimientos)} sin abrir</>}.
            Corren plazo: atiéndelos antes que lo demás.
          </span>
        </div>
      )}

      <div className="grid md:grid-cols-3 gap-4">
        <ColumnaNotif titulo="Requerimientos" items={requerimientos} onOpen={setAbierto} tono="rojo"
          vacio="Sin requerimientos. Es la buena noticia del día." />
        <ColumnaNotif titulo="Notificaciones" items={notificaciones} onOpen={setAbierto} />
        <ColumnaNotif titulo="Comunicados" items={comunicados} onOpen={setAbierto} />
      </div>
      {abierto && <ModalComunicado item={abierto} onClose={() => setAbierto(null)} />}
    </div>
  );
}

/* ═══════════════ Declaraciones — cuadrícula año × mes ═══════════════ */
const MESES_ABBR = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
type AnioEstado = {
  estado: 'cargando' | 'listo' | 'error' | 'guardado';
  conteos?: Record<number, number>;   // del resumen (sólo cuántos, sin el PDF)
  porMes?: Record<number, any[]>;       // contenido completo (con base64) tras abrir el año
  contenidoCargado?: boolean;
  descargadoAt?: string;
  error?: string;
};

export function PanelDeclaraciones() {
  const anioActual = new Date().getFullYear();
  const anios: number[] = [];
  for (let a = anioActual; a >= 2018; a--) anios.push(a);
  const [datos, setDatos] = useState<Record<number, AnioEstado>>({});
  const [sel, setSel] = useState<string | null>(null);

  // Al entrar: pinta la cuadrícula con los años YA respaldados (conteo por mes),
  // SIN tocar SatGo. Así "lo que ya bajaste queda en el calendario".
  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        const r: any = await api.satgoDeclaracionesResumen();
        const lista = r?.data?.anios || [];
        if (!vivo || !lista.length) return;
        setDatos((p) => {
          const n = { ...p };
          for (const a of lista) n[a.ejercicio] = { estado: 'guardado', conteos: a.porMes || {}, descargadoAt: a.descargadoAt };
          return n;
        });
      } catch { /* sin respaldo todavía: arranca vacía */ }
    })();
    return () => { vivo = false; };
  }, []);

  // Trae el contenido (con PDF) de un año. forzar=true vuelve a bajarlo de SatGo y
  // SUSTITUYE el respaldo (es lo que hace el clic en el año).
  const cargarAnio = async (anio: number, forzar = false) => {
    const st = datos[anio];
    if (!forzar && st?.contenidoCargado) return;   // ya está completo en memoria
    if (st?.estado === 'cargando') return;
    setDatos((p) => ({ ...p, [anio]: { ...(p[anio] || { estado: 'cargando' }), estado: 'cargando' } }));
    try {
      const r: any = await api.satgoDeclaracionesContenido(anio, 0, forzar);
      const archivos = r?.data?.archivos || [];
      const porMes: Record<number, any[]> = {};
      for (const f of archivos) (porMes[f.mes] ??= []).push(f);
      setDatos((p) => ({ ...p, [anio]: { estado: 'listo', porMes, contenidoCargado: true, descargadoAt: r?.data?.descargadoAt } }));
    } catch (e: any) {
      setDatos((p) => ({ ...p, [anio]: { ...(p[anio] || { estado: 'error' }), estado: 'error', error: e?.response?.data?.message || 'No se pudo.' } }));
    }
  };

  const clickCelda = (anio: number, mes: number) => {
    const st = datos[anio];
    // Abrir una celda NO regasta cuota: si el año ya está respaldado, su contenido
    // se trae del respaldo (forzar=false). Sólo se baja la primera vez.
    if (!st?.contenidoCargado && st?.estado !== 'cargando') cargarAnio(anio, false);
    setSel(`${anio}-${mes}`);
  };

  /** Cuántos documentos hay en un mes: del contenido cargado o del conteo guardado. */
  const cuentaMes = (a: AnioEstado | undefined, mes: number): number | null => {
    if (!a) return null;
    if (a.porMes) return (a.porMes[mes] || []).length;
    if (a.conteos) return a.conteos[mes] || 0;
    return null;
  };

  const celda = (anio: number, mes: number) => {
    const a = datos[anio];
    const key = `${anio}-${mes}`;
    const activa = sel === key;
    const n = cuentaMes(a, mes);
    let contenido: ReactNode = <span className="text-gray-300">·</span>;
    if (a?.estado === 'cargando') contenido = <Loader2 size={12} className="animate-spin text-primary mx-auto" />;
    else if (a?.estado === 'error') contenido = <span className="text-rose-400" title={a.error}>!</span>;
    else if (n != null) contenido = n > 0
      ? <span className="inline-flex items-center gap-0.5 text-emerald-700"><FileText size={11} />{n}</span>
      : <span className="text-gray-200">—</span>;
    return (
      <td key={mes} className="p-0.5">
        <button onClick={() => clickCelda(anio, mes)}
          className={`w-full h-8 rounded text-xs flex items-center justify-center border transition
            ${activa ? 'border-primary ring-1 ring-primary/40' : 'border-gray-100 hover:border-primary/40 hover:bg-primary/5'}`}>
          {contenido}
        </button>
      </td>
    );
  };

  const [selAnio, selMes] = sel ? sel.split('-').map(Number) : [0, 0];
  const docsSel: any[] = sel ? (datos[selAnio]?.porMes?.[selMes] || []) : [];
  const estadoSel = sel ? datos[selAnio]?.estado : undefined;

  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-600">
        Cuadrícula de declaraciones: <b>años en vertical, meses en horizontal</b>. Lo que ya bajaste <b>queda
        guardado</b> y se muestra al entrar sin volver a consultar. Abre una celda para ver sus PDF; cada uno se
        <b> encasilla en el mes</b> en que se presentó. El número indica cuántos documentos hay (Normal, Complementaria…).
      </p>
      <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-1.5 flex items-start gap-1.5">
        <AlertTriangle size={12} className="mt-0.5 shrink-0" /> El año se baja <b>una sola vez</b> y se conserva comprimido. Da clic en el
        botón <RefreshCw size={11} className="inline mx-0.5" /> de un <b>año</b> sólo cuando quieras <b>volver a bajarlo</b> y sustituir lo guardado (consume cuota).
      </p>

      <div className="bg-white rounded-lg shadow overflow-x-auto">
        <table className="text-center border-collapse">
          <thead>
            <tr className="bg-gray-50 border-b">
              <th className="px-3 py-2 text-xs font-semibold text-gray-600 text-left sticky left-0 bg-gray-50">Año</th>
              {MESES_ABBR.map((m) => <th key={m} className="px-1 py-2 text-[11px] font-semibold text-gray-500 w-12">{m}</th>)}
              <th className="px-1 py-2 text-[11px] font-semibold text-gray-500 w-12">Otros</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {anios.map((a) => (
              <tr key={a} className="hover:bg-gray-50/50">
                <td className="px-2 py-1 text-left sticky left-0 bg-white">
                  <div className="flex items-center gap-1">
                    <button onClick={() => { setSel(`${a}-1`); if (!datos[a]?.contenidoCargado) cargarAnio(a, false); }}
                      className="text-sm font-medium text-gray-700 hover:text-primary flex items-center gap-1">
                      {datos[a]?.estado === 'cargando' && <Loader2 size={12} className="animate-spin" />}{a}
                    </button>
                    <button onClick={() => cargarAnio(a, true)} disabled={datos[a]?.estado === 'cargando'}
                      title={`Volver a bajar ${a} de SatGo y sustituir lo guardado${datos[a]?.descargadoAt ? ' (respaldo del ' + datos[a]?.descargadoAt + ')' : ''}`}
                      className="text-gray-300 hover:text-primary disabled:opacity-40">
                      <RefreshCw size={12} className={datos[a]?.estado === 'cargando' ? 'animate-spin' : ''} />
                    </button>
                  </div>
                </td>
                {MESES_ABBR.map((_, i) => celda(a, i + 1))}
                {celda(a, 0)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {sel && (
        <div className="bg-white rounded-lg shadow p-4 space-y-2">
          <h4 className="text-sm font-semibold text-gray-800 flex items-center justify-between gap-2">
            <span>{selMes === 0 ? `Otros documentos ${selAnio}` : `${MESES_ABBR[selMes - 1]} ${selAnio}`}</span>
            {datos[selAnio]?.descargadoAt && <span className="text-[11px] font-normal text-gray-400">respaldo del {datos[selAnio]?.descargadoAt}</span>}
          </h4>
          {estadoSel === 'cargando' && <p className="text-sm text-primary flex items-center gap-2"><PuntosCargando /> Trayendo las declaraciones del año…</p>}
          {estadoSel === 'error' && <p className="text-sm text-rose-700 flex items-center gap-1.5"><AlertTriangle size={14} /> {datos[selAnio]?.error}</p>}
          {(estadoSel === 'listo' || estadoSel === 'guardado') && (docsSel.length
            ? <ul className="divide-y">
                {docsSel.map((f: any, i: number) => (
                  <li key={i} className="flex items-center justify-between py-1.5">
                    <span className="text-sm text-gray-700 flex items-center gap-1.5 truncate">
                      <FileText size={14} className={f.esPdf ? 'text-rose-500' : 'text-gray-400'} />
                      {f.tipo && <span className={`text-[10px] px-1.5 py-0.5 rounded ${/complementaria/i.test(f.tipo) ? 'bg-amber-100 text-amber-700' : 'bg-gray-100 text-gray-600'}`}>{f.tipo}</span>}
                      {f.nombre}
                    </span>
                    <button onClick={() => abrirDoc(f.base64, f.nombre || 'Declaracion')}
                      title="Se abre para verlo y queda guardado en Descargas"
                      className="text-xs text-primary hover:underline shrink-0 ml-3">Abrir</button>
                  </li>
                ))}
              </ul>
            : <p className="text-sm text-gray-500 italic">Sin declaraciones en este periodo.</p>)}
        </div>
      )}
    </div>
  );
}

/* ═══════════════ Información fiscal — vista legible, en memoria ═══════════════ */
const LBL: Record<string, string> = {
  rfc: 'RFC', nombre: 'Nombre / Razón social', curp: 'CURP', situacion: 'Situación',
  detalleSituacion: 'Detalle de situación', fechaSituacion: 'Fecha de situación', fechaNacimiento: 'Fecha de nacimiento',
  fecha: 'Fecha de consulta', hora: 'Hora', ubicacionFiscal: 'Domicilio fiscal', datosIdentificacion: 'Identificación',
  regimenes: 'Regímenes', regimenesFiscales: 'Regímenes fiscales', obligaciones: 'Obligaciones',
  actividadesEconomicas: 'Actividades económicas', estatusDomicilio: 'Estatus del domicilio',
  estatusContribuyenteEnDomicilio: 'Estatus del contribuyente', fechaAltaDomicilio: 'Alta del domicilio',
  entidadFederativa: 'Entidad federativa', municipioDemarcacionTerritorial: 'Municipio / Demarcación',
  localidad: 'Localidad', colonia: 'Colonia', nombreVialidad: 'Vialidad', numeroExterior: 'No. exterior',
  numeroInterior: 'No. interior', entreCalle: 'Entre calle', yCalle: 'y calle', tipoVialidad: 'Tipo de vialidad',
  codigoPostal: 'Código postal', tipoInmueble: 'Tipo de inmueble', telefonoFijo: 'Teléfono fijo',
  telefonoMovil: 'Teléfono móvil', ad: 'Administración', correoElectronico: 'Correo electrónico',
};
const etiqueta = (k: string) => LBL[k] || k.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
const fmt = (v: any) => v === true ? 'Sí' : v === false ? 'No' : (v == null || v === '') ? '—' : String(v);
const esEscalar = (v: any) => v == null || typeof v !== 'object';

function domicilioLinea(u: any): string {
  const p: string[] = [];
  const via = [u.tipoVialidad, u.nombreVialidad].filter(Boolean).join(' ');
  if (via) p.push(via);
  if (u.numeroExterior) p.push('No. ' + u.numeroExterior);
  if (u.numeroInterior) p.push('Int. ' + u.numeroInterior);
  if (u.colonia) p.push('Col. ' + u.colonia);
  if (u.codigoPostal) p.push('C.P. ' + u.codigoPostal);
  const mun = u.municipioDemarcacionTerritorial || u.localidad;
  if (mun) p.push(mun);
  if (u.entidadFederativa) p.push(u.entidadFederativa);
  return p.join(', ');
}

function Campos({ obj }: { obj: any }) {
  const ent = Object.entries(obj).filter(([, v]) => esEscalar(v));
  return (
    <div className="grid grid-cols-2 md:grid-cols-3 gap-x-4 gap-y-1.5">
      {ent.map(([k, v]) => (
        <div key={k}>
          <p className="text-[11px] text-gray-400">{etiqueta(k)}</p>
          <p className="text-sm text-gray-800 break-words">{fmt(v)}</p>
        </div>
      ))}
    </div>
  );
}

function Tabla({ filas }: { filas: any[] }) {
  if (!filas.length) return <p className="text-sm text-gray-400 italic">—</p>;
  if (esEscalar(filas[0])) return <p className="text-sm text-gray-800">{filas.map(fmt).join(', ')}</p>;
  const cols = Array.from(new Set(filas.flatMap((f) => Object.keys(f))));
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr className="border-b">{cols.map((c) => <th key={c} className="px-2 py-1 text-left text-[11px] font-semibold text-gray-500">{etiqueta(c)}</th>)}</tr></thead>
        <tbody className="divide-y">
          {filas.map((f, i) => <tr key={i}>{cols.map((c) => <td key={c} className="px-2 py-1 text-gray-700">{fmt(f[c])}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  );
}

function VistaInfoFiscal({ data }: { data: any }) {
  const entries = Object.entries(data || {});
  const objetos = entries.filter(([, v]) => v && typeof v === 'object' && !Array.isArray(v));
  const arreglos = entries.filter(([, v]) => Array.isArray(v));
  const hayEscalarRaiz = entries.some(([, v]) => esEscalar(v));
  const todos: any = { ...data };
  for (const [, v] of objetos) Object.assign(todos, v);
  const situacion = todos.situacion || todos.detalleSituacion;
  const activo = /activo/i.test(String(situacion || ''));

  return (
    <div className="space-y-3">
      {(todos.rfc || todos.nombre) && (
        <div className="bg-white rounded-lg shadow p-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-lg font-bold text-gray-900">{todos.nombre || '—'}</p>
            <p className="text-sm font-mono text-gray-500">{todos.rfc || ''}</p>
          </div>
          {situacion && <span className={`text-xs px-2.5 py-1 rounded-full font-medium ${activo ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-600'}`}>{fmt(situacion)}</span>}
        </div>
      )}
      {hayEscalarRaiz && (
        <div className="bg-white rounded-lg shadow p-4">
          <h4 className="text-sm font-semibold text-gray-800 mb-2">Datos generales</h4>
          <Campos obj={Object.fromEntries(entries.filter(([, v]) => esEscalar(v)))} />
        </div>
      )}
      {objetos.map(([k, v]) => (
        <div key={k} className="bg-white rounded-lg shadow p-4 space-y-2">
          <h4 className="text-sm font-semibold text-gray-800">{etiqueta(k)}</h4>
          {/rfc$|domicili|ubicacion/i.test(k) && domicilioLinea(v as any) && (
            <p className="text-sm text-gray-700 bg-gray-50 border rounded px-3 py-1.5">{domicilioLinea(v as any)}</p>
          )}
          <Campos obj={v} />
        </div>
      ))}
      {arreglos.map(([k, v]) => (
        <div key={k} className="bg-white rounded-lg shadow p-4 space-y-2">
          <h4 className="text-sm font-semibold text-gray-800">{etiqueta(k)}</h4>
          <Tabla filas={v as any[]} />
        </div>
      ))}
    </div>
  );
}

export function PanelInfoFiscal() {
  const qc = useQueryClient();
  const [verJson, setVerJson] = useState(false);
  const [refrescando, setRefrescando] = useState(false);
  const [error, setError] = useState('');

  // GUARDADO: se presenta lo que ya se consultó (lectura barata de la BD, sin SatGo).
  const q = useQuery({ queryKey: Q_INFO, queryFn: () => api.satgoInfoFiscal() });
  const saved = (q.data as any)?.data as { info: any; actualizado_at?: string } | null | undefined;
  const info = saved?.info ?? null;

  // ACTUALIZAR: re-consulta en el SAT (CIEC), la guarda y refresca la vista.
  const actualizar = async () => {
    setRefrescando(true); setError('');
    try { await api.satgoInfoFiscalRefrescar(); await qc.invalidateQueries({ queryKey: Q_INFO }); }
    catch (e: any) { setError(e?.response?.data?.message || 'No se pudo consultar. Revisa la clave CIEC (Panel fiscal → 32-D → Configurar).'); }
    finally { setRefrescando(false); }
  };

  return (
    <div className="space-y-3">
      <div className="bg-white rounded-lg shadow p-4 flex items-center justify-between gap-2">
        <p className="text-sm text-gray-600">
          Información fiscal de la empresa en el SAT (identidad, domicilio, régimen y obligaciones). Se <b>guarda</b> y se
          presenta aquí; <b>actualízala</b> cuando quieras (requiere la clave CIEC).
          {saved?.actualizado_at && <> · <span className="text-gray-500">Actualizada: {aTextoMx(saved.actualizado_at)}</span></>}
        </p>
        <div className="flex items-center gap-2 shrink-0">
          {info && <button onClick={() => setVerJson((v) => !v)} className="text-xs text-gray-500 hover:underline">{verJson ? 'Ver formato' : 'Ver JSON'}</button>}
          <button onClick={actualizar} disabled={refrescando}
            className="flex items-center gap-1.5 bg-primary text-white px-4 py-2 rounded-lg hover:opacity-90 disabled:opacity-50 text-sm">
            {refrescando ? <PuntosCargando /> : <FileSearch size={15} />} {info ? 'Actualizar' : 'Consultar'}
          </button>
        </div>
      </div>
      {error && <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded px-3 py-2 flex items-center gap-1.5"><AlertTriangle size={14} /> {error}</p>}
      {!info && !refrescando && !error && <p className="text-sm text-gray-400 italic">Aún no se ha consultado. Da clic en «Consultar» para traerla del SAT y guardarla.</p>}
      {info && (verJson
        ? <pre className="text-xs bg-gray-50 border rounded p-3 overflow-x-auto max-h-[30rem] whitespace-pre-wrap">{JSON.stringify(info, null, 2)}</pre>
        : <VistaInfoFiscal data={info} />)}
    </div>
  );
}

/* ═══════════════ Validación de CFDI ═══════════════ */
/** Extrae del XML del CFDI los 5 datos que pide la consulta del SAT:
 *  re (RFC emisor), rr (RFC receptor), tt (Total), id (UUID) y fe (últimos 8 del sello).
 *  Tolera cualquier prefijo de namespace (cfdi:/tfd: o sin prefijo). */
function datosDeCfdi(xml: string) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('El archivo no es un XML válido.');
  const first = (local: string): Element | undefined => doc.getElementsByTagNameNS('*', local)[0];
  const comp = first('Comprobante');
  if (!comp) throw new Error('No parece un CFDI (no se encontró el nodo Comprobante).');
  const tfd = first('TimbreFiscalDigital');
  const sello = comp.getAttribute('Sello') || tfd?.getAttribute('SelloCFD') || '';
  return {
    re: (first('Emisor')?.getAttribute('Rfc') || '').toUpperCase(),
    rr: (first('Receptor')?.getAttribute('Rfc') || '').toUpperCase(),
    tt: comp.getAttribute('Total') || '',
    id: (tfd?.getAttribute('UUID') || '').toUpperCase(),
    fe: sello ? sello.slice(-8) : '',
  };
}

export function PanelValidarCfdi() {
  const [f, setF] = useState({ re: '', rr: '', tt: '', id: '', fe: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState<any>(null);
  const [cargaMsg, setCargaMsg] = useState('');
  const set = (k: string) => (e: any) => setF((p) => ({ ...p, [k]: e.target.value }));

  // Carga el XML del CFDI y rellena los 5 campos; el usuario sólo da clic en Validar.
  const cargarXml = (file?: File) => {
    if (!file) return;
    const rd = new FileReader();
    rd.onload = () => {
      try {
        setF(datosDeCfdi(String(rd.result || '')));
        setError(''); setData(null);
        setCargaMsg(`Datos cargados de ${file.name}. Revisa y da clic en Validar.`);
      } catch (e: any) { setCargaMsg(''); setError(e?.message || 'No se pudo leer el XML.'); }
    };
    rd.readAsText(file);
  };

  const validar = async () => {
    setBusy(true); setError(''); setData(null);
    try { const r: any = await api.satgoValidarCfdi(f); setData(r?.data ?? r); }
    catch (e: any) { setError(e?.response?.data?.message || 'No se pudo validar el CFDI.'); }
    finally { setBusy(false); }
  };

  const estado = data ? String(
    data?.estado || data?.Estado || data?.estatus || data?.estadoComprobante || data?.CodigoEstatus || '',
  ) : '';
  const esVigente = /vigente/i.test(estado);
  const esCancelado = /cancel/i.test(estado);
  // Campos del SAT, interpretados para el usuario final (ver más abajo).
  const efos = data ? String(data.validacionEFOS ?? data.ValidacionEFOS ?? '').trim() : '';
  const efosOk = efos === '200';
  const cancelable = data ? String(data.esCancelable || data.EsCancelable || '').trim() : '';
  const estatusCanc = data ? String(data.estatusCancelacion || data.EstatusCancelacion || '').trim() : '';
  const codigoSat = data ? String(data.codigoEstatus || data.CodigoEstatus || '').trim() : '';
  const errorMsg = data?.errorMessage ? String(data.errorMessage) : '';

  return (
    <div className="bg-white rounded-lg shadow p-5 space-y-4 max-w-2xl">
      <p className="text-sm text-gray-600">Consulta el estatus de un CFDI ante el SAT (vigente / cancelado). Sólo usa el RFC de la empresa; no requiere CIEC.</p>
      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex items-center gap-1.5 border border-primary/40 text-primary rounded-lg px-3 py-2 hover:bg-primary/5 cursor-pointer text-sm font-medium">
          <input type="file" accept=".xml,text/xml,application/xml" className="hidden" onChange={(e) => cargarXml(e.target.files?.[0])} />
          <Upload size={15} /> Cargar XML del CFDI
        </label>
        <span className="text-xs text-gray-500">Rellena los campos solo; luego da clic en Validar.</span>
      </div>
      {cargaMsg && <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-2 py-1">{cargaMsg}</p>}
      <div className="grid grid-cols-2 gap-3">
        <label className="block"><span className="text-xs text-gray-600">RFC emisor (re)</span>
          <input value={f.re} onChange={set('re')} className="input w-full font-mono uppercase" placeholder="AAA010101AAA" /></label>
        <label className="block"><span className="text-xs text-gray-600">RFC receptor (rr)</span>
          <input value={f.rr} onChange={set('rr')} className="input w-full font-mono uppercase" placeholder="BBB020202BBB" /></label>
        <label className="block"><span className="text-xs text-gray-600">Total (tt)</span>
          <input value={f.tt} onChange={set('tt')} className="input w-full font-mono" placeholder="1160.00" /></label>
        <label className="block"><span className="text-xs text-gray-600">Últimos 8 del sello (fe) — opcional</span>
          <input value={f.fe} onChange={set('fe')} className="input w-full font-mono" placeholder="Xx12Yy34" /></label>
        <label className="block col-span-2"><span className="text-xs text-gray-600">UUID / Folio fiscal (id)</span>
          <input value={f.id} onChange={set('id')} className="input w-full font-mono uppercase" placeholder="12345678-90ab-cdef-1234-567890abcdef" /></label>
      </div>
      <button onClick={validar} disabled={busy}
        className="flex items-center gap-1.5 bg-primary text-white px-4 py-2 rounded-lg hover:opacity-90 disabled:opacity-50 text-sm">
        {busy ? <Loader2 size={15} className="animate-spin" /> : <BadgeCheck size={15} />} Validar
      </button>
      {error && <p className="text-sm text-rose-700 flex items-center gap-1.5"><AlertTriangle size={14} /> {error}</p>}
      {data && (
        <div className="space-y-3">
          {/* Resumen grande: lo primero que debe entender el usuario. */}
          <div className={`flex items-start gap-3 rounded-xl px-4 py-3 border ${
            esVigente ? 'bg-emerald-50 border-emerald-200'
              : esCancelado ? 'bg-rose-50 border-rose-200'
              : 'bg-gray-50 border-gray-200'}`}>
            {esCancelado
              ? <AlertTriangle size={22} className="text-rose-600 mt-0.5 shrink-0" />
              : <BadgeCheck size={22} className={`${esVigente ? 'text-emerald-600' : 'text-gray-500'} mt-0.5 shrink-0`} />}
            <div>
              <p className={`font-semibold ${esVigente ? 'text-emerald-800' : esCancelado ? 'text-rose-800' : 'text-gray-700'}`}>
                {esVigente ? 'Comprobante vigente' : esCancelado ? 'Comprobante cancelado' : (estado || 'Estado desconocido')}
              </p>
              <p className="text-xs text-gray-600 mt-0.5">
                {esVigente ? 'El SAT lo reconoce y está activo.'
                  : esCancelado ? 'El SAT lo tiene registrado como cancelado.'
                  : 'Estado reportado por el SAT.'}
              </p>
            </div>
          </div>

          {/* Detalle, renglón por renglón y en lenguaje claro. */}
          <dl className="rounded-xl border border-gray-200 divide-y divide-gray-100 text-sm">
            <div className="flex flex-col sm:flex-row sm:gap-3 px-4 py-2.5">
              <dt className="text-xs font-medium text-gray-500 sm:w-56 shrink-0">Estado ante el SAT</dt>
              <dd className="text-gray-800">{estado || '—'}</dd>
            </div>
            <div className="flex flex-col sm:flex-row sm:gap-3 px-4 py-2.5">
              <dt className="text-xs font-medium text-gray-500 sm:w-56 shrink-0">Lista negra 69-B (EFOS)</dt>
              <dd>
                {efosOk
                  ? <span className="inline-flex items-center gap-1.5 text-emerald-700">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" /> Sin observaciones — el SAT no reporta al emisor en la lista de EFOS
                    </span>
                  : efos
                    ? <span className="text-amber-700">Código {efos} — conviene revisarlo en el portal del SAT</span>
                    : <span className="text-gray-400">No disponible</span>}
              </dd>
            </div>
            {cancelable && (
              <div className="flex flex-col sm:flex-row sm:gap-3 px-4 py-2.5">
                <dt className="text-xs font-medium text-gray-500 sm:w-56 shrink-0">¿Se puede cancelar?</dt>
                <dd className="text-gray-800">{cancelable}</dd>
              </div>
            )}
            <div className="flex flex-col sm:flex-row sm:gap-3 px-4 py-2.5">
              <dt className="text-xs font-medium text-gray-500 sm:w-56 shrink-0">Proceso de cancelación</dt>
              <dd className="text-gray-800">{estatusCanc || <span className="text-gray-400">Ninguno en curso</span>}</dd>
            </div>
            {codigoSat && (
              <div className="flex flex-col sm:flex-row sm:gap-3 px-4 py-2.5">
                <dt className="text-xs font-medium text-gray-500 sm:w-56 shrink-0">Mensaje del SAT</dt>
                <dd className="text-gray-600">{codigoSat}</dd>
              </div>
            )}
          </dl>

          {errorMsg && (
            <p className="text-sm text-rose-700 flex items-center gap-1.5">
              <AlertTriangle size={14} /> {errorMsg}
            </p>
          )}

          {/* El JSON crudo queda disponible para quien lo necesite, pero oculto. */}
          <details className="text-xs">
            <summary className="cursor-pointer text-gray-500 hover:text-gray-700 select-none">Ver detalle técnico (JSON)</summary>
            <pre className="mt-2 bg-gray-50 border rounded p-3 overflow-x-auto max-h-80 whitespace-pre-wrap">{JSON.stringify(data, null, 2)}</pre>
          </details>
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   ALERTA DE REQUERIMIENTOS
   ───────────────────────────────────────────────────────────────────────────
   Un REQUERIMIENTO no es un aviso más: obliga y corre plazo. Los demás
   paneles son por empresa, pero quien lleva varias no puede ir abriendo el de
   cada una a ver si llegó algo —y cuando se entera, el plazo ya corrió—.

   Esta alerta mira TODAS las empresas del usuario de una vez y dice lo único
   que hace falta para reaccionar: qué llegó, DE QUÉ EMPRESA, y por dónde se
   atiende. No trae el documento ni intenta bajarlo: los requerimientos se
   atienden en el portal del SAT, no aquí, y fingir lo contrario haría perder
   el tiempo justo cuando menos hay.
   ═══════════════════════════════════════════════════════════════════════════ */
export function AlertaRequerimientos({ dias }: { dias?: number } = {}) {
  const [oculto, setOculto] = useState(false);

  const { data } = useQuery({
    queryKey: ['requerimientos-pendientes', dias ?? null],
    queryFn: () => api.getRequerimientosPendientes(dias),
    /* Cada cinco minutos basta: el buzón se llena con el repaso de los lunes,
       no a cada segundo. */
    refetchInterval: 5 * 60 * 1000,
    staleTime: 60 * 1000,
  });

  const pendientes: any[] = (data as any)?.data?.pendientes || [];
  if (oculto || !pendientes.length) return null;

  const n = pendientes.length;

  return (
    <div className="mb-4 rounded-xl border-2 border-rose-300 bg-rose-50 overflow-hidden">
      <div className="flex items-start gap-3 px-4 py-3">
        <AlertTriangle size={22} className="text-rose-600 shrink-0 mt-0.5" />
        <div className="min-w-0 flex-1">
          <p className="font-bold text-rose-900">
            {n === 1 ? 'Llegó un requerimiento del SAT' : `Llegaron ${n} requerimientos del SAT`}
          </p>
          <p className="text-xs text-rose-700 mt-0.5">
            Un requerimiento obliga y corre plazo. Se atiende en el portal del SAT.
          </p>

          <ul className="mt-2 space-y-1.5">
            {pendientes.map((r) => (
              <li key={`${r.companyId}-${r.idSat}`}
                className="text-sm bg-white border border-rose-200 rounded-lg px-3 py-2">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  {/* DE QUÉ EMPRESA. Es lo primero que hace falta saber cuando
                      se llevan varias: sin esto la alerta no sirve de nada. */}
                  <span className="font-semibold text-gray-900">{r.empresa || 'Empresa sin nombre'}</span>
                  {r.rfc && <span className="text-xs text-gray-500">{r.rfc}</span>}
                  {r.fecha && <span className="text-xs text-gray-400 ml-auto">{aTextoMx(r.fecha)}</span>}
                </div>
                <p className="text-gray-700">{r.asunto || 'Requerimiento'}</p>
                {(r.autoridad || r.folio) && (
                  <p className="text-xs text-gray-500">
                    {[r.autoridad, r.folio && `Folio ${r.folio}`].filter(Boolean).join(' · ')}
                  </p>
                )}
              </li>
            ))}
          </ul>

          <a href={BUZON_SAT} target="_blank" rel="noopener noreferrer"
            className="mt-2.5 inline-flex items-center gap-1.5 bg-rose-600 text-white px-3 py-1.5 rounded-lg hover:bg-rose-700 text-sm font-semibold">
            <ExternalLink size={14} /> Revisarlo en el portal del SAT
          </a>
        </div>
        <button onClick={() => setOculto(true)} title="Ocultar hasta recargar"
          className="text-rose-400 hover:text-rose-700 shrink-0">
          <X size={18} />
        </button>
      </div>
    </div>
  );
}
