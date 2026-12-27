/**
 * satgo.consultas.service — consultas SatGo por EMPRESA (no super admin):
 *   · Información Fiscal (JSON)     → requiere clave CIEC de la empresa.
 *   · Declaraciones (ZIP)           → requiere clave CIEC + ejercicio/mes.
 *   · Validación de CFDI            → sólo el RFC de la empresa (sin CIEC).
 *
 * El RFC se toma de `companies`; la CIEC se lee cifrada de `cumplimiento_config`
 * (tipo SAT y, en su defecto, CSF) y se descifra SÓLO en memoria vía el contexto
 * efímero — se suelta (dispose) al terminar. Nunca se registra ni se serializa.
 */
import axios from 'axios';
import { query } from '../../config/database';
import { ValidationError } from '../../middleware/errorHandler';
import { EphemeralCredentialContext } from '../compliance/credential-context';
import { extraerBinarios, ZipSospechoso } from '../sat-descarga/zip-seguro';
import { credencialUsable } from '../sat-descarga/descarga.service';
import * as satgo from './satgo.service';
import { enMexicoSinZona } from '../../utils/fecha-mx';

import {
  documentosDeComunicado, documentosDeNotificacion, motivoSinDocumento, enlaceDelSat, enlaceCrudo,
} from './satgo-campos';
/** Mes (1-12) por nombre en español; 0 = no identificado / anual. */
const MES_NUM: Record<string, number> = {
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7,
  agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
};

/**
 * Clasifica un PDF de declaración por su NOMBRE: los paquetes del SAT vienen como
 * `Normal_2026_Abril.pdf`, `Complementaria_2026_Abril.pdf`. Devuelve el tipo
 * (Normal/Complementaria/…) y el mes (1-12, o 0 si es anual / no identificable),
 * para encasillarlo en la cuadrícula año×mes.
 */
function clasificarDeclaracion(nombre: string): { tipo: string; mes: number } {
  const base = nombre.replace(/\.[^.]+$/, '');
  const lower = base.toLowerCase();
  let mes = 0;
  for (const [n, v] of Object.entries(MES_NUM)) if (lower.includes(n)) { mes = v; break; }
  const primer = base.split(/[_\-\s]/)[0] || '';
  const tipo = primer ? primer.charAt(0).toUpperCase() + primer.slice(1).toLowerCase() : 'Declaración';
  return { tipo, mes };
}

async function rfcDe(companyId: string): Promise<string> {
  const r = await query<any>(`SELECT rfc FROM companies WHERE id=$1`, [companyId]);
  const rfc = String(r.rows[0]?.rfc || '').toUpperCase().trim();
  if (!rfc) throw new ValidationError('La empresa no tiene RFC capturado.');
  return rfc;
}

/** Carga la CIEC de la empresa (SAT y, si no, CSF). Devuelve la clave + dispose(). */
async function ciecDe(companyId: string): Promise<{ ciec: string; dispose: () => void }> {
  for (const tipo of ['SAT', 'CSF'] as const) {
    const ctx = await EphemeralCredentialContext.cargar(companyId, tipo);
    if (ctx?.credencial) return { ciec: ctx.credencial, dispose: () => ctx.dispose() };
    ctx?.dispose();
  }
  throw new ValidationError('Falta la e.firma de la empresa (o la clave CIEC). Carga la e.firma en XML del SAT → Descargar del SAT; con ella se baja todo sin CIEC.');
}

/** e.firma (FIEL) de la empresa si está cargada; null si no (para caer a CIEC). */
async function efirmaDe(companyId: string) {
  try { return await credencialUsable(companyId); } catch { return null; }
}

/** La misma, para quien la necesite desde fuera —las rutas de la colección que
 *  piden e.firma—. Se expone con nombre completo en vez de hacer pública la
 *  abreviatura interna: fuera de este archivo, `efirmaDe` no dice de qué. */
export const efirmaDeEmpresa = efirmaDe;

/** Información fiscal (JSON) — PREFIERE la e.firma (FIEL, sin CIEC); si no hay
 *  e.firma, cae a la CIEC. Consulta EN VIVO al SAT. */
export async function infoFiscal(companyId: string) {
  const rfc = await rfcDe(companyId);
  const cred = await efirmaDe(companyId);
  if (cred) return await satgo.infoFiscalFiel(cred.rfc || rfc, cred as any);
  const { ciec, dispose } = await ciecDe(companyId);
  try { return await satgo.infoFiscalCiec(rfc, ciec); }
  finally { dispose(); }
}

/** Información fiscal GUARDADA (sin tocar SatGo). null si nunca se consultó. */
export async function infoFiscalGuardada(companyId: string): Promise<{ info: any; actualizado_at: string } | null> {
  const r = await query<any>('SELECT data, actualizado_at FROM sat_info_fiscal WHERE company_id=$1', [companyId]);
  if (!r.rows[0]) return null;
  return { info: r.rows[0].data, actualizado_at: r.rows[0].actualizado_at };
}

/** Vuelve a consultar la información fiscal en el SAT (CIEC), la GUARDA y la devuelve. */
export async function infoFiscalRefrescar(companyId: string): Promise<{ info: any; actualizado_at: string }> {
  const info = await infoFiscal(companyId);
  const r = await query<any>(
    `INSERT INTO sat_info_fiscal (company_id, data, actualizado_at)
       VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (company_id) DO UPDATE SET data = EXCLUDED.data, actualizado_at = NOW()
     RETURNING actualizado_at`,
    [companyId, JSON.stringify(info ?? {})],
  );
  return { info, actualizado_at: r.rows[0].actualizado_at };
}

/** Declaraciones (ZIP) de un ejercicio/mes. mes=0 = todo el ejercicio. */
export async function declaraciones(companyId: string, ejercicio: number, mes = 0): Promise<{ buffer: Buffer; nombre: string }> {
  if (!Number.isInteger(ejercicio) || ejercicio < 2000 || ejercicio > 2100) throw new ValidationError('Ejercicio inválido.');
  const m = Number.isInteger(mes) ? Math.max(0, Math.min(12, mes)) : 0;
  const rfc = await rfcDe(companyId);
  const nombre = `Declaraciones_${rfc}_${ejercicio}${m ? '-' + String(m).padStart(2, '0') : ''}.zip`;
  // PREFIERE la e.firma (FIEL, sin CIEC); si no hay e.firma, cae a la CIEC.
  const cred = await efirmaDe(companyId);
  if (cred) {
    const buffer = await satgo.declaracionesFiel(cred.rfc || rfc, cred as any, ejercicio, m);
    return { buffer, nombre };
  }
  const { ciec, dispose } = await ciecDe(companyId);
  try {
    const buffer = await satgo.declaracionesCiec(rfc, ciec, ejercicio, m);
    return { buffer, nombre };
  } finally { dispose(); }
}

/* ── Respaldo del ZIP del año (cuota: se baja una vez y se relee de la BD) ──
 * El paquete de declaraciones se guarda COMPRIMIDO por (empresa, ejercicio). La
 * cuadrícula se arma leyendo de aquí, sin volver a llamar a SatGo; sólo se vuelve
 * a bajar —y se SUSTITUYE— cuando se fuerza (clic en un año concreto). */

async function zipGuardado(companyId: string, ejercicio: number): Promise<{ buf: Buffer; descargadoAt: string } | null> {
  const r = await query<any>(
    `SELECT zip, TO_CHAR(${enMexicoSinZona('descargado_at')},'YYYY-MM-DD HH24:MI') AS descargado_at
       FROM satgo_declaraciones_zip WHERE company_id = $1 AND ejercicio = $2`,
    [companyId, ejercicio]);
  if (!r.rows[0]?.zip) return null;
  return { buf: Buffer.from(r.rows[0].zip), descargadoAt: r.rows[0].descargado_at };
}

async function guardarZip(companyId: string, ejercicio: number, rfc: string, buf: Buffer): Promise<void> {
  await query(
    `INSERT INTO satgo_declaraciones_zip (company_id, ejercicio, rfc, zip, bytes, descargado_at)
     VALUES ($1,$2,$3,$4,$5,NOW())
     ON CONFLICT (company_id, ejercicio)
       DO UPDATE SET zip = EXCLUDED.zip, bytes = EXCLUDED.bytes, rfc = EXCLUDED.rfc, descargado_at = NOW()`,
    [companyId, ejercicio, rfc, buf, buf.length]);
}

/** Abre el ZIP del año (o PDF suelto) y clasifica cada documento por mes. */
function abrirYClasificar(buf: Buffer, rfc: string, ejercicio: number):
  Array<{ nombre: string; esPdf: boolean; tipo: string; mes: number; contenido: Buffer }> {
  let archivos: Array<{ nombre: string; contenido: Buffer }> = [];
  try {
    archivos = extraerBinarios(buf, ['pdf', 'txt']);
  } catch (e) {
    // ¿SatGo devolvió un PDF suelto en vez de un ZIP?
    if (e instanceof ZipSospechoso && buf.slice(0, 5).toString('latin1') === '%PDF-') {
      archivos = [{ nombre: `Declaracion_${rfc}_${ejercicio}.pdf`, contenido: buf }];
    } else if (e instanceof ZipSospechoso) {
      throw new ValidationError('SatGo no devolvió declaraciones para ese periodo (o no es un ZIP/PDF válido).');
    } else { throw e; }
  }
  return archivos.map((a) => {
    const esPdf = /\.pdf$/i.test(a.nombre);
    const { tipo, mes } = clasificarDeclaracion(a.nombre);
    return { nombre: a.nombre, esPdf, tipo, mes, contenido: a.contenido };
  });
}

/**
 * Trae el ZIP del año: del respaldo si ya existe (SIN consumir cuota), o de SatGo
 * si se fuerza (clic en el año) o si aún no hay nada guardado — y en ese caso lo
 * GUARDA/sustituye. Siempre se baja el AÑO COMPLETO (mes=0) para cubrir toda la
 * cuadrícula con una sola consulta.
 */
async function zipDelAnio(companyId: string, rfc: string, ejercicio: number, forzar: boolean):
  Promise<{ buf: Buffer; desdeCache: boolean; descargadoAt?: string }> {
  if (!forzar) {
    const g = await zipGuardado(companyId, ejercicio);
    if (g) return { buf: g.buf, desdeCache: true, descargadoAt: g.descargadoAt };
  }
  // PREFIERE la e.firma (FIEL), igual que la descarga directa: las empresas operan
  // con e.firma y muchas NO tienen CIEC cargada. Antes esta ruta usaba SÓLO CIEC, así
  // que sin CIEC la cuadrícula marcaba «!» (no se podía descargar). Cae a CIEC si no
  // hay e.firma.
  let buf: Buffer;
  const cred = await efirmaDe(companyId);
  if (cred) {
    buf = await satgo.declaracionesFiel(cred.rfc || rfc, cred as any, ejercicio, 0);
  } else {
    const { ciec, dispose } = await ciecDe(companyId);
    try { buf = await satgo.declaracionesCiec(rfc, ciec, ejercicio, 0); }
    finally { dispose(); }
  }
  await guardarZip(companyId, ejercicio, rfc, buf).catch(() => { /* la vista no debe depender del guardado */ });
  return { buf, desdeCache: false };
}

/**
 * Declaraciones DESCOMPRIMIDAS de un ejercicio: abre el ZIP del año (del respaldo o
 * recién bajado) y devuelve cada documento como data-URL base64 (PDF o acuse),
 * clasificado por mes. `forzar=true` vuelve a bajarlo de SatGo y sustituye el
 * respaldo (clic en el año); si no, se sirve de lo guardado y NO gasta cuota.
 */
export async function declaracionesContenido(companyId: string, ejercicio: number, mes = 0, forzar = false) {
  if (!Number.isInteger(ejercicio) || ejercicio < 2000 || ejercicio > 2100) throw new ValidationError('Ejercicio inválido.');
  const m = Number.isInteger(mes) ? Math.max(0, Math.min(12, mes)) : 0;
  const rfc = await rfcDe(companyId);
  const { buf, desdeCache, descargadoAt } = await zipDelAnio(companyId, rfc, ejercicio, !!forzar);

  const todos = abrirYClasificar(buf, rfc, ejercicio);
  const sel = m ? todos.filter((a) => (a.mes || 0) === m) : todos;

  // Tope de respuesta (evita payloads gigantes); PDFs primero.
  const MAX_TOTAL = 12 * 1024 * 1024;
  let total = 0;
  const out: Array<{ nombre: string; esPdf: boolean; tipo: string; mes: number; base64: string }> = [];
  for (const a of [...sel].sort((x, y) => Number(y.esPdf) - Number(x.esPdf))) {
    total += a.contenido.length;
    if (total > MAX_TOTAL) break;
    out.push({
      nombre: a.nombre, esPdf: a.esPdf, tipo: a.tipo, mes: a.mes || m,
      base64: `data:${a.esPdf ? 'application/pdf' : 'text/plain'};base64,${a.contenido.toString('base64')}`,
    });
  }
  return { ejercicio, mes: m, total: sel.length, desdeCache, descargadoAt, archivos: out };
}

/**
 * Resumen de los años YA GUARDADOS (sin tocar SatGo): por cada ejercicio, cuántos
 * documentos hay en cada mes. Pinta la cuadrícula al entrar con lo ya bajado, sin
 * gastar cuota.
 */
export async function declaracionesResumen(companyId: string) {
  const rfc = await rfcDe(companyId).catch(() => '');
  const r = await query<any>(
    `SELECT ejercicio, bytes, TO_CHAR(${enMexicoSinZona('descargado_at')},'YYYY-MM-DD HH24:MI') AS descargado_at, zip
       FROM satgo_declaraciones_zip WHERE company_id = $1 ORDER BY ejercicio DESC`,
    [companyId]);
  const anios = r.rows.map((row: any) => {
    const porMes: Record<number, number> = {};
    try {
      for (const a of abrirYClasificar(Buffer.from(row.zip), rfc, Number(row.ejercicio))) {
        const k = a.mes || 0;
        porMes[k] = (porMes[k] || 0) + 1;
      }
    } catch { /* un ZIP corrupto no debe tumbar el resumen */ }
    return { ejercicio: Number(row.ejercicio), bytes: Number(row.bytes), descargadoAt: row.descargado_at, porMes };
  });
  return { anios };
}

/* ── Buzón tributario (comunicados + notificaciones) por SatGo con e.firma ── */
const SATGO_BASE = (process.env.SATGO_BASE_URL || 'https://api.sat-go.com').replace(/\/+$/, '');

/** multipart con la e.firma para los endpoints *fiel de SatGo. */
function efirmaFormBuzon(cred: { cer: Buffer; key: Buffer; password: string }): FormData {
  const form = new FormData();
  form.append('Certificado', new Blob([cred.cer]), 'efirma.cer');
  form.append('llavePrivada', new Blob([cred.key]), 'efirma.key');
  form.append('Contrasena', String(cred.password || ''));
  return form;
}

/**
 * La llamada con e.firma, devolviendo TAMBIÉN el `requestId` de la respuesta.
 *
 * EL REQUEST-ID VIAJA EN DOS SITIOS DISTINTOS SEGÚN EL ENDPOINT, y por eso se
 * miran los dos. No es paranoia: está comprobado en el cliente de referencia
 * que el propio proveedor publica (github.com/hebertpena88/sat-go-cliente,
 * leído el 17/12/2026), donde cada servicio lo busca en un lugar diferente:
 *
 *   · `DeclaracionService.cs` → del ENCABEZADO:
 *       if (response.Headers.TryGetValues("X-RequestId", out var vals))
 *     Tiene sentido: ese endpoint devuelve un ZIP binario, y en un binario no
 *     cabe un campo JSON.
 *   · `FacturaService.cs` → del CUERPO:
 *       if (data.TryGetProperty("requestId", out var rid))
 *     También tiene sentido: ese devuelve JSON.
 *
 * La regla, entonces, parece ser: respuesta binaria → encabezado; respuesta
 * JSON → cuerpo. `notificacionesfiel` devuelve JSON, así que lo más probable
 * es que venga en el cuerpo, que es donde se leía. PERO la documentación de la
 * colección dice lo contrario —«Valor del response header X-RequestId»— y
 * hasta el código del proveedor duda de sí mismo: su comentario dice «si la
 * API lo devuelve».
 *
 * Mirar los dos sitios cuesta una línea y cierra la duda, sea cual sea la
 * respuesta. Antes se miraba uno solo, y `postFiel` devolvía nada más `r.data`,
 * así que el encabezado no llegaba siquiera a poder consultarse.
 *
 * POR QUÉ IMPORTA. El `requestId` ES la sesión con el portal del SAT: sin él,
 * cada llamada abre una nueva. Eso rompe la paginación —el portal no acepta
 * «dame la página N»: se avanza repitiendo la llamada con el mismo id— y,
 * según advierte el proveedor, reabrir sesión una y otra vez puede hacer que
 * «el SAT te bloquee temporalmente».
 */
async function postFielConMeta(
  pathUrl: string, rfc: string, cred: any, params: Record<string, any>,
): Promise<{ datos: any; requestId?: string }> {
  const jwt = await satgo.accessToken();
  const r = await axios.post(`${SATGO_BASE}${pathUrl}`, efirmaFormBuzon(cred), {
    params,
    headers: { Authorization: `Bearer ${jwt}`, RFC: rfc },
    timeout: 90_000, validateStatus: () => true, maxBodyLength: Infinity, maxContentLength: Infinity,
  });

  const datos = (r.status >= 200 && r.status < 300)
    ? (r.data || {})
    : { success: false, errorMessage: `HTTP ${r.status}` };

  /* Axios pone los encabezados en minúscula. Se acepta también el cuerpo, por
   * si el proveedor lo manda por los dos sitios: lo que no se puede es mirar
   * sólo donde no está. */
  const delEncabezado = r.headers?.['x-requestid'] ?? r.headers?.['X-RequestId'];
  const requestId = String(delEncabezado || (r.data as any)?.requestId || '').trim();

  return { datos, requestId: requestId || undefined };
}

async function postFiel(pathUrl: string, rfc: string, cred: any, params: Record<string, any>): Promise<any> {
  return (await postFielConMeta(pathUrl, rfc, cred, params)).datos;
}

/* Meses abreviados en español como los manda el SAT ("29/jul/2024"). */
const MESES_ES: Record<string, string> = {
  ene: '01', feb: '02', mar: '03', abr: '04', may: '05', jun: '06',
  jul: '07', ago: '08', sep: '09', oct: '10', nov: '11', dic: '12',
};
/**
 * Parsea la fecha del SAT, que llega como **"29/jul/2024"** (día/mes-abrev/año) o,
 * en su defecto, como ISO. Devuelve el día para mostrar (DD/MM/AAAA) y una clave
 * ISO (AAAA-MM-DD) para ORDENAR. Antes se hacía `slice(0,10)` sobre "29/jul/2024",
 * que recortaba el año a "29/jul/202" y además ordenaba mal (alfabéticamente).
 */
function parseFechaSat(f?: string): { display: string; iso: string; date: Date | null } {
  const s = String(f || '').trim();
  if (!s) return { display: '', iso: '', date: null };
  // "29/jul/2024" o "29/Jul/2024"
  const m = s.match(/^(\d{1,2})[/-]([A-Za-zÁ-úñ]{3})[/-](\d{4})/);
  if (m) {
    const dd = m[1].padStart(2, '0');
    const mm = MESES_ES[m[2].toLowerCase().slice(0, 3)] || '01';
    const yyyy = m[3];
    return { display: `${dd}/${mm}/${yyyy}`, iso: `${yyyy}-${mm}-${dd}`, date: new Date(`${yyyy}-${mm}-${dd}T12:00:00`) };
  }
  // ISO "2024-07-29..." o cualquier cosa que Date entienda.
  const d = new Date(s);
  if (!isNaN(d.getTime())) {
    const iso = d.toISOString().slice(0, 10);
    const [yyyy, mm, dd] = iso.split('-');
    return { display: `${dd}/${mm}/${yyyy}`, iso, date: d };
  }
  return { display: s, iso: '', date: null };
}

/** ¿la fecha cae en los últimos 6 meses? (si no se puede parsear, se conserva). */
function dentroDe(f: string | undefined, meses: number): boolean {
  const { date } = parseFechaSat(f);
  if (!date) return true;
  const corte = new Date(); corte.setMonth(corte.getMonth() - meses);
  return date >= corte;
}
function dentro6Meses(f?: string): boolean { return dentroDe(f, 6); }

/* ─────────── CÓMO SE SEPARAN LOS TRES BUZONES ───────────
 *
 * El SAT manda al buzón cosas de peso MUY distinto y el proveedor las entrega
 * en dos bolsas nada más (comunicados y notificaciones). Verlas revueltas hace
 * que un requerimiento con plazo se pierda entre avisos informativos.
 *
 *   COMUNICADO    — informativo. Lo dice él mismo: «no establece obligaciones
 *                   ni crea derechos». Viene de `comunicadosfiel`.
 *   NOTIFICACIÓN  — acto notificado legalmente. Viene de `notificacionesfiel`.
 *   REQUERIMIENTO — una notificación que EXIGE algo y corre un plazo. Si se
 *                   deja pasar, lo que sigue es multa o crédito fiscal.
 *
 * El proveedor no marca cuál es cuál: hay que mirar el ACTO, que es texto del
 * propio SAT. Se reconoce por las palabras con las que el SAT los nombra.
 *
 * ANTE LA DUDA SE QUEDA EN «NOTIFICACIONES», nunca al revés: meter de más en
 * requerimientos convierte la pestaña en ruido y deja de mirarse, que es
 * exactamente lo que se quiere evitar. */
const RX_REQUERIMIENTO =
  /REQUERIMIENT|REQUERIR|\bREQ\b|APREMIO|OBLIGACION(ES)?\s+OMITID|DECLARACION(ES)?\s+OMITID|OMISION(ES)?\s+DE\s+(DECLARACION|OBLIGACION)|EXIGIBLE|MANDAMIENTO\s+DE\s+EJECUCION|EMBARGO/i;

export function esRequerimiento(acto?: string, asunto?: string): boolean {
  return RX_REQUERIMIENTO.test(`${acto || ''} ${asunto || ''}`);
}

/* Un COMUNICADO sobre obligaciones omitidas no es un requerimiento —no obliga a
 * nada— pero tampoco es un aviso cualquiera: es la advertencia que llega ANTES
 * del requerimiento. Se queda en su pestaña y se marca, para que se atienda a
 * tiempo sin alarmar de más. */
export function avisaOmision(titulo?: string): boolean {
  return /OMISION|OMITID|NO\s+IDENTIFICAMOS|ACLARACION/i.test(String(titulo || ''));
}

/* Los campos que traen el DOCUMENTO (base64) no se enseñan como dato: pesan y
 * no se leen. Van por su lado, como archivos. */
const CAMPO_BINARIO = /^(archivo|documento|acuse|pdf|base64|contenido|constancia)/i;

/**
 * TODO lo que mandó el SAT de un renglón, sin los binarios: pares rótulo→valor.
 *
 * El listado se quedaba con cuatro campos (acto, autoridad, folio, fecha) y
 * tiraba el resto —medio de notificación, fecha de notificación, estatus,
 * vencimiento, número de documento—, que es justo lo que se necesita para
 * atender una notificación a tiempo. Se pasa completo y la pantalla lo enseña
 * sin tener que adivinar cómo se llama cada campo en el proveedor.
 */
function datosPlanos(r: any): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(r || {})) {
    if (v === null || v === undefined || v === '') continue;
    if (CAMPO_BINARIO.test(k)) continue;
    if (typeof v === 'object') continue;
    out[k] = String(v);
  }
  return out;
}

/**
 * Trae TODAS las páginas de `notificacionesfiel`, no sólo la primera.
 *
 * El contrato de SatGo publica `totalPaginas`, `paginaActual` y
 * `registrosPorPagina`, pero **no publica un parámetro para pedir la página
 * N**. Lo único que ofrece es `requestId`, que describe así:
 *
 *   «RequestId (Opcional) - Representa un ID de sesión con el SAT, si no va,
 *    se iniciará una nueva sesión con el SAT.»
 *
 * O sea: repetir la llamada con el mismo `requestId` continúa la sesión, y es
 * el propio portal el que avanza el cursor. Eso es lo que hace esta función.
 *
 * COMO NO ESTÁ DOCUMENTADO, NO SE DA POR HECHO. Hay dos guardias:
 *
 *   1. Si `paginaActual` no avanza entre vueltas, se para y se devuelve un
 *      aviso. Sin esto, un proveedor que ignore `requestId` devolvería la
 *      página 1 una y otra vez: el bucle no terminaría nunca y se guardarían
 *      los mismos registros repetidos hasta agotar el tope.
 *   2. Un tope duro de páginas, por si acaso.
 *
 * Devolver `aviso` en vez de lanzar es deliberado: media lista es mejor que
 * ninguna, pero la pantalla tiene que poder decir que está incompleta en vez
 * de aparentar que eso es todo lo que hay en el buzón.
 */
async function notificacionesTodas(
  rfc: string, cred: any, tipoNotificacion: 'pendientes' | 'notificadas',
  opts: { descargar?: boolean; maxPaginas?: number } = {},
): Promise<{ filas: any[]; paginas: number; aviso?: string }> {
  const MAX_PAGINAS = Math.max(1, Math.min(25, Number(opts.maxPaginas) || 12));
  const filas: any[] = [];
  let requestId: string | undefined;
  let anterior = 0;
  let paginas = 0;
  let aviso: string | undefined;

  for (let vuelta = 0; vuelta < MAX_PAGINAS; vuelta++) {
    const params: Record<string, any> = {
      tipoNotificacion,
      descargarNotificaciones: !!opts.descargar,
    };
    /* `requestId` NO va en la primera vuelta: el contrato dice «cuando es una
     * petición nueva no debe ir». Mandarlo vacío abriría sesión nueva cada vez
     * y siempre se leería la página 1. */
    if (requestId) params.requestId = requestId;

    const meta = await postFielConMeta('/api/v2/Consultar/notificacionesfiel', rfc, cred, params)
      .catch(() => ({ datos: {} as any, requestId: undefined }));
    const res = meta.datos;

    const lote: any[] = res?.notificaciones || [];
    const total = Number(res?.totalPaginas) || 1;
    const actual = Number(res?.paginaActual) || 1;

    /* EL GUARDIA VA ANTES DE ACUMULAR. Estaba después, así que cuando el
     * portal devolvía la misma página otra vez su contenido ya se había
     * metido en la lista: se paraba bien, pero con el lote repetido dentro.
     * Lo tapaba que más adelante las filas se indexan por `rowKey` y el
     * duplicado se pisaba solo. */
    if (vuelta > 0 && actual <= anterior) {
      aviso = `No se pudo pasar de la página ${actual} de ${total} en ${tipoNotificacion}: `
            + 'el proveedor devolvió la misma página otra vez. Se muestra lo que llegó hasta ahí.';
      break;
    }

    filas.push(...lote);
    paginas++;
    /* Del ENCABEZADO `X-RequestId` (ver `postFielConMeta`). Antes se leía
     * `res.requestId`, del cuerpo, donde el proveedor no lo manda: salía
     * siempre `undefined`, cada vuelta abría sesión nueva y el portal
     * devolvía la página 1 una y otra vez. */
    if (meta.requestId) requestId = meta.requestId;

    if (actual >= total) break;          // era la última: salida normal
    if (!lote.length) {                  // dice que hay más pero no manda nada
      aviso = `El SAT dijo tener ${total} páginas de ${tipoNotificacion} pero la ${actual} vino vacía; `
            + 'la lista puede estar incompleta.';
      break;
    }
    /* El guardia del cursor ya corrió arriba, ANTES de acumular. */
    anterior = actual;

    if (vuelta === MAX_PAGINAS - 1) {
      aviso = `Se leyeron ${MAX_PAGINAS} páginas de ${tipoNotificacion} y el SAT dice tener ${total}; `
            + 'el resto queda para el siguiente repaso.';
    }
  }

  return { filas, paginas, aviso };
}

/**
 * Buzón tributario: **comunicados** y **notificaciones (avisos)** del SAT, por SatGo
 * con la **e.firma** de la empresa (`comunicadosfiel`/`notificacionesfiel`). Trae ~6
 * meses: comunicados (con su `esLeido`) y notificaciones separadas en **pendientes**
 * (no leídas = nuevas) y **notificadas** (ya leídas = historial), para distinguir lo
 * nuevo de lo viejo. Sólo metadata (sin bajar los PDF). Sin e.firma → `conectado:false`.
 */
/**
 * Hasta dónde atrás se puede pedir. Era 24 y recortaba en silencio: quien
 * pidiera diez años recibía dos sin que nadie se lo dijera. Ver ERRORES #160.
 */
export const MESES_TOPE = 240;

export async function buzonNotificaciones(companyId: string, mesesAtras = 6) {
  /* Cuánto se mira hacia atrás. Seis meses por omisión porque es lo que tarda
   * el portal sin volverse lento; se puede pedir más desde la pantalla cuando
   * hace falta revisar un ejercicio completo. Se acota a 24 para no dejar que
   * una petición pida la historia entera y el portal corte la sesión. */
  const meses = Math.min(MESES_TOPE, Math.max(1, Number(mesesAtras) || 6));
  let cred: any;
  try { cred = await credencialUsable(companyId); }
  catch (e: any) {
    return {
      conectado: false, comunicados: [], notificaciones: [], requerimientos: [],
      avisos: [], meses, motivo: e?.message || 'Sin e.firma vigente',
    };
  }

  // Las 3 consultas al portal en PARALELO (cada una lleva su propia e.firma; no
  // comparten sesión en la primera página), para no sumar sus tiempos.
  const [comRes, pend, notif] = await Promise.all([
    postFiel('/api/v2/Consultar/comunicadosfiel', cred.rfc, cred, { descargar: false }).catch(() => ({} as any)),
    notificacionesTodas(cred.rfc, cred, 'pendientes'),
    notificacionesTodas(cred.rfc, cred, 'notificadas'),
  ]);
  /* Lo que no se pudo leer entero se dice, no se esconde. Si el recorrido de
   * páginas se quedó a medias, la pantalla tiene que poder avisar en vez de
   * presentar media lista como si fuera el buzón completo. */
  const incompleto = [pend.aviso, notif.aviso].filter(Boolean) as string[];
  const pendRes = { notificaciones: pend.filas };
  const notifRes = { notificaciones: notif.filas };

  const comunicados = (comRes.comunicados || [])
    .filter((c: any) => dentroDe(c.fechaComunicado, meses))
    .map((c: any) => {
      const f = parseFechaSat(c.fechaComunicado);
      return {
        tipo: 'comunicado', id: c.id, asunto: c.titulo,
        fecha: f.display, fechaOrden: f.iso, leido: !!c.esLeido,
        /* Marca el comunicado que avisa de una omisión: no obliga, pero es el
         * que conviene atender antes de que llegue el requerimiento. */
        porOmision: avisaOmision(c.titulo),
        /* El enlace al documento en el portal. Se guarda SIEMPRE porque de
         * los comunicados no se baja el PDF (son muchos y casi siempre
         * informativos) y porque es la unica salida cuando el proveedor
         * contesta `descargaExitosa:false` sin decir por que. */
        enlace: c.enlace || null,
        datos: datosPlanos(c),
      };
    });

  const mapNotif = (arr: any[] | undefined, leido: boolean) => (arr || [])
    .filter((r: any) => dentroDe(r.fecha, meses))
    .map((r: any) => {
      const f = parseFechaSat(r.fecha);
      const req = esRequerimiento(r.acto, r.asunto);
      return {
        /* `tipo` dice con qué endpoint se lee el contenido, y los dos se leen
         * con el de notificaciones: por eso un requerimiento sigue siendo
         * 'aviso' aquí. La pestaña en que se muestra la decide `clase`. */
        tipo: 'aviso',
        clase: req ? 'requerimiento' : 'notificacion',
        id: r.rowKey || r.folio, asunto: r.acto || r.asunto || 'Notificación',
        fecha: f.display, fechaOrden: f.iso, texto: r.autoridad, folio: r.folio, leido,
        enlace: r.enlace || null,
        datos: datosPlanos(r),
      };
    });

  /* Pendientes = todavía no notificadas (el plazo NO ha corrido); notificadas =
   * ya surtieron efecto. Se marcan como no leídas/leídas respectivamente. */
  const todas = [...mapNotif(pendRes.notificaciones, false), ...mapNotif(notifRes.notificaciones, true)];
  const requerimientos = todas.filter((n: any) => n.clase === 'requerimiento');
  const notificaciones = todas.filter((n: any) => n.clase !== 'requerimiento');

  return {
    conectado: true, meses, incompleto,
    comunicados, notificaciones, requerimientos,
    /* `avisos` se conserva —son las dos bolsas juntas— porque el contador del
     * Panel fiscal lo venía sumando. Quitarlo pondría el contador en cero sin
     * que nada avisara. */
    avisos: todas,
  };
}

/**
 * Contenido de UN comunicado del buzón para LEERLO: se vuelve a llamar a SatGo con
 * `descargar: true` y se extrae el documento (PDF) y/o el texto del comunicado que
 * coincida con el `id`. El proveedor puede nombrar el campo del contenido de varias
 * formas, así que se prueban las usuales; si no viene ninguno, se devuelve sólo el
 * encabezado y la pantalla lo dice.
 */
/**
 * Las notificaciones **con sus PDF**, de las dos bolsas y de todas las páginas.
 *
 * Es lo que usa el repaso semanal para llenar el archivo. Va aparte de
 * `buzonNotificaciones` a propósito: aquélla alimenta una pantalla y pide
 * `descargarNotificaciones:false` para contestar rápido; ésta pide los PDF, que
 * es lento y pesado, y sólo tiene sentido en una tarea de fondo.
 *
 * AVISO SOBRE EL COSTE. El portal no sabe entregar un acto suelto: cada
 * llamada baja el lote entero de su página. Por eso no se llama «bajar estos
 * tres documentos» sino «traer todo y quedarse con lo que falta», y por eso el
 * tope de la corrida se cuenta en documentos GUARDADOS, no en peticiones.
 */
export async function notificacionesConDocumento(
  companyId: string, opts: { maxPaginas?: number } = {},
) {
  const cred = await credencialUsable(companyId);
  const [pend, notif] = await Promise.all([
    notificacionesTodas(cred.rfc, cred, 'pendientes', { descargar: true, maxPaginas: opts.maxPaginas }),
    notificacionesTodas(cred.rfc, cred, 'notificadas', { descargar: true, maxPaginas: opts.maxPaginas }),
  ]);
  return {
    filas: [...pend.filas, ...notif.filas],
    paginas: pend.paginas + notif.paginas,
    avisos: [pend.aviso, notif.aviso].filter(Boolean) as string[],
  };
}

export async function comunicadoContenido(companyId: string, id: string) {
  const cred = await credencialUsable(companyId);
  /* OJO: `comunicadosfiel` NO acepta filtrar por id —el esquema publicado sólo
   * admite `descargar`—, así que pedir «este comunicado» trae TODOS con su PDF.
   * Antes se mandaba un `id` que el proveedor ignoraba en silencio; se quita
   * para no sugerir que filtra algo. Como la llamada es cara, `comunicadosCon
   * Documento` la aprovecha entera en vez de tirar los demás. */
  const res = await postFiel('/api/v2/Consultar/comunicadosfiel', cred.rfc, cred, { descargar: true });
  const lista: any[] = res.comunicados || res.Comunicados || [];
  const c = lista.find((x: any) => String(x.id ?? x.Id ?? '') === String(id)) || lista[0] || res || {};

  /* Los nombres salen del esquema del proveedor, no de adivinar: ver
   * `satgo-campos.ts`. El PDF de un comunicado es `fileContent`. */
  const archivos = documentosDeComunicado(c);
  const base64 = archivos.length ? archivos[0].base64 : null;

  /* NO HAY CUERPO DE TEXTO. Aquí había `c.texto || c.cuerpo || c.mensaje ||
   * c.descripcion || c.Texto` —cinco nombres adivinados— tres líneas debajo de
   * un comentario que dice «no de adivinar». Ninguno de los cinco existe.
   *
   * Comprobado contra el contrato entero el 17/12/2026 (42 rutas, todos los
   * esquemas): `ComunicadoFile` tiene exactamente diez campos —id, titulo,
   * fechaComunicado, enlace, fileContent, fileName, fechaDescarga,
   * descargaExitosa, errorDescarga, esLeido— y el contenido SÓLO viaja en
   * `fileContent`, que es un PDF. Los únicos campos llamados texto/cuerpo/
   * mensaje/descripcion de todo el contrato son de OcQr, PeticionesPendientes
   * y Repse, que no tienen nada que ver con el buzón.
   *
   * Importa decirlo porque el codigo muerto mentía: fingía una vía de obtener
   * el texto que no existe, y hacía parecer cubierto un hueco que no lo está.
   * Si el PDF no viene, por este proveedor no hay contenido que pedir. */
  const texto = null;

  return {
    id,
    tipo: 'comunicado',
    asunto: c.titulo || c.Titulo || null,
    fecha: String(c.fechaComunicado || c.fecha || '').slice(0, 10) || null,
    base64,
    archivos,
    texto,
    /* Lo que dijo el proveedor cuando no vino el PDF, y el enlace al portal
     * para abrirlo a mano si aun asi no se consigue. */
    motivo: motivoSinDocumento(c, archivos.length > 0),
    enlace: enlaceDelSat(c),
    /* Si el proveedor mandó algo en `enlace` que no se pudo convertir en una
     * dirección abrible, se enseña tal cual en vez de tragárselo. Hoy creemos
     * que el campo viene siempre vacío; esto es lo que lo desmentiría. */
    enlaceCrudo: enlaceCrudo(c),
    datos: datosPlanos(c),
  };
}

/**
 * TODOS los comunicados con su PDF, en una sola llamada.
 *
 * `comunicadosfiel` no sabe filtrar por id: pedir uno con `descargar:true` baja
 * el lote entero igual. Antes se tiraba todo menos uno y a la siguiente se
 * repetía la llamada —cara y lenta— para bajar otra vez lo mismo. Esto la
 * aprovecha: se guardan todos los que vinieron.
 */
export async function comunicadosConDocumento(companyId: string) {
  const cred = await credencialUsable(companyId);
  const res = await postFiel('/api/v2/Consultar/comunicadosfiel', cred.rfc, cred, { descargar: true });
  const lista: any[] = res.comunicados || res.Comunicados || [];

  return lista.map((c: any) => {
    const archivos = documentosDeComunicado(c);
    return {
      id: String(c.id ?? c.Id ?? ''),
      asunto: c.titulo || c.Titulo || null,
      archivos,
      base64: archivos.length ? archivos[0].base64 : null,
      motivo: motivoSinDocumento(c, archivos.length > 0),
      enlace: enlaceDelSat(c),
      enlaceCrudo: enlaceCrudo(c),
    };
  }).filter((x) => x.id);
}
/**
 * El contenido COMPLETO de UNA notificación del buzón.
 *
 * El listado sólo trae el encabezado (acto, autoridad, fecha) porque se pide con
 * `descargarNotificaciones:false` —si no, bajar seis meses de PDF tardaría una
 * eternidad—. Para LEER una, se vuelve a preguntar con `descargarNotificaciones:
 * true`: ahí vienen el documento notificado, su acuse y los campos del trámite.
 *
 * Se consultan las DOS bolsas (pendientes y notificadas) porque el id puede
 * estar en cualquiera y el proveedor no dice en cuál.
 *
 * ANTES ESTA PANTALLA PEDÍA EL CONTENIDO DE UN **COMUNICADO** PARA UN AVISO:
 * `comunicadosfiel` no lo encontraba y devolvía el primer comunicado o nada, así
 * que la notificación se veía siempre con el puro encabezado.
 */
export async function notificacionContenido(companyId: string, id: string) {
  const cred = await credencialUsable(companyId);
  const [pend, notif] = await Promise.all([
    postFiel('/api/v2/Consultar/notificacionesfiel', cred.rfc, cred,
      { tipoNotificacion: 'pendientes', descargarNotificaciones: true, id }).catch(() => ({} as any)),
    postFiel('/api/v2/Consultar/notificacionesfiel', cred.rfc, cred,
      { tipoNotificacion: 'notificadas', descargarNotificaciones: true, id }).catch(() => ({} as any)),
  ]);

  const todas: any[] = [...(pend.notificaciones || pend.Notificaciones || []), ...(notif.notificaciones || notif.Notificaciones || [])];
  const r = todas.find((x: any) => String(x.rowKey ?? x.folio ?? '') === String(id)) || todas[0] || {};

  /* LOS NOMBRES SALEN DEL ESQUEMA DEL PROVEEDOR, no de adivinar.
   *
   * Aquí había una lista de alias inventados —`documento`, `acuse`,
   * `constancia`…— y ninguno existe. Los de verdad son `pdfContent`, y dentro
   * de `actoAdministrativoRow` y `acuseRow` otros dos. Son TRES documentos y
   * los tres importan: la notificación, **el acto** (que dice qué te
   * requieren) y el acuse (que prueba desde cuándo corre el plazo). */
  const archivos = documentosDeNotificacion(r);

  const f = parseFechaSat(r.fecha);
  return {
    id,
    tipo: 'aviso',
    asunto: r.acto || r.asunto || 'Notificación',
    fecha: f.display || null,
    /* `NotificacionRow` tampoco tiene cuerpo de texto: sus campos son rowIndex,
     * rowKey, folio, autoridad, acto, fecha, esSeleccionado, pdfDescargado,
     * pdfContent, pdfFileName, errorDescargaPdf, actoAdministrativoRow y
     * acuseRow. Aquí se adivinaban `descripcion`, `mensaje` y `texto`, que no
     * existen, y el valor que de verdad salía siempre era `autoridad` —el
     * cuarto de la lista—, etiquetado como si fuera el cuerpo del acto. */
    texto: null,
    archivos,
    /** El primero, para la pantalla que sólo sabe de un documento. */
    base64: archivos.length ? archivos[0].base64 : null,
    /** Lo que dijo el proveedor cuando no vino el PDF (`errorDescargaPdf`). */
    motivo: motivoSinDocumento(r, archivos.length > 0),
    /** TODO lo demás que mandó el SAT. */
    datos: datosPlanos(r),
  };
}


/**
 * VERIFICA por SatGo el estatus de los CFDI almacenados y marca los CANCELADOS en la
 * bóveda (cfdi_recibidos.estado_sat='Cancelado'). Capta cancelaciones POSTERIORES a la
 * descarga (el Metadata del SAT sólo marca el estatus al momento de bajarlo). Revisa
 * los que hoy NO están cancelados, del más reciente al más viejo. Consume cuota de
 * SatGo (1 por CFDI): va con límite.
 */
export async function verificarCancelados(companyId: string, limite = 50) {
  const lim = Math.min(Math.max(Number(limite) || 50, 1), 300);
  const rfc = await rfcDe(companyId);   // la empresa es la consultante
  const r = await query<any>(
    `SELECT id, uuid, rfc_emisor, rfc_receptor, total
       FROM cfdi_recibidos
      WHERE company_id = $1 AND uuid IS NOT NULL
        AND COALESCE(estado_sat, 'Vigente') <> 'Cancelado'
      ORDER BY fecha_emision DESC NULLS LAST
      LIMIT $2`, [companyId, lim]);

  let revisados = 0, cancelados = 0, errores = 0;
  for (const c of r.rows) {
    revisados++;
    try {
      const data: any = await satgo.consultaCfdi(rfc, { re: c.rfc_emisor, rr: c.rfc_receptor, tt: c.total, id: c.uuid });
      const texto = JSON.stringify(data || {}).toLowerCase();
      const estado = String(data?.estado || data?.Estado || data?.estatus || data?.estadoComprobante || data?.estatusCancelacion || '').toLowerCase();
      const estaCancelado = /cancel/.test(estado) || (/cancel/.test(texto) && !/vigente/.test(estado));
      if (estaCancelado) {
        await query(`UPDATE cfdi_recibidos SET estado_sat = 'Cancelado' WHERE id = $1`, [c.id]);
        cancelados++;
      }
    } catch { errores++; }
  }
  return { revisados, cancelados, errores, restantes: Math.max(0, r.rows.length === lim ? lim : 0) };
}

/** Valida un CFDI ante el SAT (sin CIEC; sólo el RFC de la empresa como consultante). */
export async function validarCfdi(companyId: string, d: { re?: string; rr?: string; tt?: string | number; id?: string; fe?: string }) {
  const re = String(d?.re || '').toUpperCase().trim();
  const rr = String(d?.rr || '').toUpperCase().trim();
  const id = String(d?.id || '').trim();
  if (!re || !rr || !id || d?.tt == null || d?.tt === '') {
    throw new ValidationError('Faltan datos del CFDI: RFC emisor, RFC receptor, total y UUID (folio fiscal).');
  }
  const rfc = await rfcDe(companyId);
  return satgo.consultaCfdi(rfc, { re, rr, tt: d.tt, id, fe: d.fe });
}

/**
 * SOLICITUDES DE CANCELACIÓN PENDIENTES DE APROBAR.
 *
 * Cuando un proveedor cancela una factura que ya te timbró, y esa factura
 * requiere tu aceptación (regla del 29-A: si el receptor no acepta, no se
 * cancela), el SAT te pone la petición en el buzón **y corren 72 horas**.
 * Pasado ese plazo **se cancela sola** por silencio.
 *
 * Esa es la parte cara: una factura de la que ya dedujiste el IVA puede quedar
 * cancelada sin que nadie en la empresa haya dicho que sí, simplemente porque
 * nadie entró al portal esa semana.
 *
 * El proveedor lo expone en `SatWebService/peticiones-pendientes` (GET, por el
 * **RFC receptor**, sin e.firma). Devuelve sólo los UUID, así que aquí se
 * cruzan con los CFDI que ya tenemos guardados para poder decir **de quién es
 * y de cuánto** — un UUID suelto no le dice nada a nadie.
 */
/**
 * RESPONDER UNA SOLICITUD DE CANCELACIÓN: aceptarla o rechazarla.
 *
 * Hasta ahora NEXO sólo sabía **enseñar** las peticiones pendientes. Decidir
 * había que ir a hacerlo al portal del SAT, y como el plazo son 72 horas y
 * el silencio vale por un sí, la factura se cancelaba sola si nadie entraba.
 *
 * El endpoint estaba en la colección del proveedor desde el principio:
 *   POST /api/v2/SatWebService/procesar-respuesta?uuid=…&respuesta=…
 *
 * TRES COSAS QUE EL CONTRATO EXIGE Y SE PIERDEN SI SE ADIVINAN:
 *
 *   1. `respuesta` se escribe **«Aceptacion» SIN ACENTO**, o «Rechazo». La
 *      colección lo subraya; en castellano uno escribiría «Aceptación» y el
 *      SAT lo rechazaría.
 *   2. El RFC del header es el del **RECEPTOR** —quien decide—, no el del
 *      emisor que pidió cancelar.
 *   3. Va con la **e.firma del receptor**, no con el CSD de facturar.
 *
 * NO SE DECIDE SOLO. Esta función la dispara una persona que ya vio de quién
 * es la factura y de cuánto; aceptar es irreversible y tiene efecto fiscal
 * —si ya dedujiste esa factura, aceptar la cancelación te deja sin el
 * comprobante del gasto—, así que la pantalla pide confirmación antes.
 */
export async function responderCancelacion(
  companyId: string, uuid: string, respuesta: 'Aceptacion' | 'Rechazo',
) {
  const limpio = String(uuid || '').trim().toUpperCase();
  if (limpio.length < 36) {
    throw new ValidationError('Falta el folio fiscal (UUID) de la factura que se quiere responder.');
  }
  /* Se valida contra la lista cerrada en vez de confiar en lo que llegue: un
   * «Aceptación» con acento viajaría tal cual y el SAT lo tiraría sin decir
   * por qué. Mejor fallar aquí, con un mensaje que se entiende. */
  if (respuesta !== 'Aceptacion' && respuesta !== 'Rechazo') {
    throw new ValidationError('La respuesta sólo puede ser «Aceptacion» o «Rechazo».');
  }

  const rfc = await rfcDe(companyId);
  const cred = await efirmaDe(companyId);
  /* SIN E.FIRMA NO SE PUEDE, y hay que decirlo con todas las letras en vez de
   * fallar con un error de tipos. El plazo corre igual: quien lea esto tiene
   * que saber que le toca ir al portal HOY, no que «algo salio mal». */
  if (!cred) {
    throw new ValidationError(
      'Para responder una cancelación hace falta la e.firma de esta empresa, y no está cargada. '
      + 'Cárgala en Datos de mi empresa, o responde desde el buzón tributario del SAT: '
      + 'el plazo de 72 horas sigue corriendo y el silencio acepta la cancelación.');
  }
  const jwt = await satgo.accessToken();

  const r = await axios.post(
    `${SATGO_BASE}/api/v2/SatWebService/procesar-respuesta`,
    efirmaFormBuzon(cred as any),
    {
      params: { uuid: limpio, respuesta },
      headers: { Authorization: `Bearer ${jwt}`, RFC: rfc },
      timeout: 90_000, validateStatus: () => true,
    });

  if (r.status < 200 || r.status >= 300) {
    /* UN ERROR DE PORTAL NUNCA SE TRADUCE A «YA QUEDÓ». Si no se pudo, se dice
     * que no se pudo: dar por buena una respuesta que no llegó dejaría correr
     * las 72 horas creyendo que estaba contestada. */
    return {
      ok: false, uuid: limpio, respuesta,
      motivo: (r.data as any)?.errorMessage || (r.data as any)?.mensaje || `HTTP ${r.status}`,
    };
  }

  const d: any = r.data || {};
  const ok = d.success !== false;
  return {
    ok,
    uuid: limpio,
    respuesta,
    motivo: ok ? null : (d.errorMessage || d.mensaje || 'El proveedor no dijo por qué.'),
    /* Lo que devuelva el WS de cancelación, para dejarlo escrito: es el acuse
     * de que se contestó y cuándo. */
    acuse: d.acuse ?? d.Acuse ?? d.respuesta ?? null,
  };
}

export async function cancelacionesPendientes(companyId: string) {
  const rfc = await rfcDe(companyId);
  const jwt = await satgo.accessToken();

  const r = await axios.get(`${SATGO_BASE}/api/v2/SatWebService/peticiones-pendientes`, {
    headers: { Authorization: `Bearer ${jwt}`, Rfc: rfc },
    timeout: 60_000, validateStatus: () => true,
  });

  if (r.status < 200 || r.status >= 300) {
    return { conectado: false, motivo: `HTTP ${r.status}`, rfc, peticiones: [] as any[] };
  }

  const d = r.data || {};
  const crudas: any[] = d.peticiones || d.Peticiones || [];
  const uuids = crudas
    .map((x: any) => String(x?.uuid ?? x?.Uuid ?? x ?? '').trim().toUpperCase())
    .filter((u) => u.length >= 36);

  if (!uuids.length) {
    return {
      conectado: d.success !== false, motivo: d.errorMessage || d.mensaje || null,
      rfc, peticiones: [],
    };
  }

  /* El UUID solo no sirve para decidir. Lo que hace falta para aceptar o
   * rechazar es de quién es la factura, de cuánto y de cuándo — y eso ya está
   * en la bóveda, sin volver a preguntarle a nadie. */
  const datos = (await query<any>(
    `SELECT uuid, rfc_emisor, nombre_emisor, total, moneda, fecha_emision, serie, folio, fecha_cancelacion
       FROM cfdi_recibidos
      WHERE company_id = $1 AND upper(uuid) = ANY($2::text[])`,
    [companyId, uuids])).rows;

  const porUuid = new Map(datos.map((x: any) => [String(x.uuid).toUpperCase(), x]));

  return {
    conectado: true, motivo: null, rfc,
    peticiones: uuids.map((u) => {
      const c = porUuid.get(u);
      return {
        uuid: u,
        /* `conocida:false` no es un error: puede ser una factura que todavía no
         * se ha bajado del SAT. Se enseña igual —el plazo corre igual— y se
         * dice que no la tenemos, en vez de esconderla. */
        conocida: !!c,
        emisorRfc: c?.rfc_emisor || null,
        emisorNombre: c?.nombre_emisor || null,
        total: c?.total != null ? Number(c.total) : null,
        moneda: c?.moneda || null,
        fechaEmision: c?.fecha_emision || null,
        serie: c?.serie || null,
        folio: c?.folio || null,
        /* Si ya consta cancelada en la boveda, la peticion esta resuelta —o la
         * resolvio el silencio—. Decirlo evita que alguien «acepte» algo que
         * ya paso. */
        yaCancelada: !!c?.fecha_cancelacion,
      };
    }),
  };
}
