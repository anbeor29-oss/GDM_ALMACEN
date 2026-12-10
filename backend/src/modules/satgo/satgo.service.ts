/**
 * satgo.service — cliente de la API de SatGo (proveedor fiscal).
 *
 * Auth en dos pasos (contrato del cliente Python de SatGo):
 *   1) CreateKey: token del portal (web.sat-go.com) → API Key PERMANENTE.
 *   2) Auth/token: API Key → JWT de corta duración (Bearer) para cada consulta.
 * Por RFC: header `Secret` (CIEC) o FIEL (pendiente el multipart de .cer/.key).
 *
 * La API Key permanente se guarda CIFRADA en satgo_config; el JWT corto se cachea
 * en memoria y se regenera al expirar (sirve para el cron desatendido). La URL base
 * es configurable (prod/preprod) porque el README no la fija.
 *
 * NOTA: el README de SatGo lista los ENDPOINTS pero no todos los esquemas de
 * request/response; el parseo es DEFENSIVO (prueba varios nombres de campo) y se
 * afina con la primera prueba en vivo o con services/*.py del cliente de SatGo.
 */
import axios from 'axios';
import { query } from '../../config/database';
import { cifrar, descifrarTexto, bovedaLista } from '../sat-descarga/boveda';
import { ValidationError } from '../../middleware/errorHandler';

const DEFAULT_BASE = (process.env.SATGO_BASE_URL || 'https://api.sat-go.com').replace(/\/+$/, '');
const T = 45000;

/** Config visible (sin secretos): URL base, si ya hay API key, ambiente. */
export async function getConfig() {
  const r = await query<any>(`SELECT base_url, (api_key IS NOT NULL) AS tiene_key, ambiente FROM satgo_config WHERE id = 1`);
  const row = r.rows[0] || {};
  return { baseUrl: row.base_url || DEFAULT_BASE, tieneKey: row.tiene_key === true, ambiente: row.ambiente || 'PRUEBAS', bovedaLista: bovedaLista() };
}

async function baseUrl(): Promise<string> {
  const r = await query<any>(`SELECT base_url FROM satgo_config WHERE id = 1`);
  let b = String(r.rows[0]?.base_url || DEFAULT_BASE).replace(/\/+$/, '');
  // El PORTAL (web.sat-go.com) no sirve CFDI/consultas; la API REST vive en
  // api.sat-go.com. Si quedó guardada la URL del portal, la corregimos sola.
  b = b.replace(/^https?:\/\/web\.sat-go\.com/i, 'https://api.sat-go.com');
  return b;
}

async function getApiKey(): Promise<string | null> {
  const r = await query<any>(`SELECT api_key FROM satgo_config WHERE id = 1`);
  const enc = r.rows[0]?.api_key;
  return enc && bovedaLista() ? descifrarTexto(enc) : null;
}

/** Guarda URL base / ambiente / (opcional) API key en claro → se cifra. */
export async function setConfig(d: { baseUrl?: string; apiKey?: string; ambiente?: string }) {
  if (d.apiKey && !bovedaLista()) throw new ValidationError('Falta SAT_VAULT_KEY para cifrar la API key de SatGo.');
  const enc = d.apiKey ? cifrar(String(d.apiKey)) : null;
  await query(
    `INSERT INTO satgo_config (id, base_url, api_key, ambiente, updated_at) VALUES (1, $1, $2, $3, NOW())
     ON CONFLICT (id) DO UPDATE SET
       base_url = COALESCE($1, satgo_config.base_url),
       api_key  = COALESCE($2, satgo_config.api_key),
       ambiente = COALESCE($3, satgo_config.ambiente),
       updated_at = NOW()`,
    [d.baseUrl?.trim() || null, enc, d.ambiente || null]);
  return getConfig();
}

/**
 * Convierte un cuerpo de error de SatGo en un mensaje claro para el usuario.
 * SatGo devuelve JSON como {"success":false,"message":"Límite mensual excedido",
 * "featureCode":"imssoc","monthlyLimit":3,"monthlyUsage":6}; detectamos el tope de
 * cuota (plan de pruebas) y lo explicamos, en vez de mostrar el JSON crudo.
 */
function mensajeErrorSatgo(status: number, body: string): string {
  let j: any = null;
  try { j = JSON.parse(body); } catch { /* texto plano */ }
  if (j && typeof j === 'object') {
    const base = String(j.message || j.error || j.title || `código ${status}`);
    if (j.monthlyLimit != null || j.dailyLimit != null) {
      const lim = j.monthlyLimit != null
        ? `${j.monthlyUsage ?? '?'} de ${j.monthlyLimit} al mes`
        : `${j.dailyUsage ?? '?'} de ${j.dailyLimit} al día`;
      return `Límite del plan excedido (${lim}). Amplía el plan para subir el tope; mientras, usa el asistente.`;
    }
    return `No se pudo obtener en línea: ${base}`;
  }
  /* 403 ANTES del texto plano: su cuerpo suele ser un «Forbidden» pelón que el
   * bloque de abajo mostraría tal cual, y «Forbidden» no le dice nada a nadie.
   * Un 403 no es una credencial mala: es que el PLAN de la API Key no incluye
   * esa consulta. Sin decirlo, el usuario se va a revisar contraseñas que están
   * bien. Lo distingue así el cliente Java de referencia de SatGo. */
  if (status === 403) {
    return 'Tu plan de SatGo no incluye esta consulta. Pídele a SatGo que la habilite en tu API Key.';
  }

  /* TEXTO PLANO. No todo SatGo contesta JSON: /constancia-infonavit devuelve el
   * 400 con el mensaje del portal **en texto pelón**. Antes se tiraba y al
   * usuario le llegaba «código 400», con lo que no había manera de saber CUÁL
   * de las tres credenciales estaba mal. Si hay texto legible, se enseña. */
  const limpio = String(body || '')
    .replace(/<[^>]*>/g, ' ')      // por si viene una página de error en HTML
    .replace(/\s+/g, ' ')
    .trim();
  if (limpio && limpio.length <= 300 && /[a-záéíóúñ]{4}/i.test(limpio)) {
    return `No se pudo obtener en línea: ${limpio}`;
  }
  return `No se pudo obtener en línea (código ${status}).`;
}

/** Extrae el primer valor de una lista de posibles nombres de campo. */
function pick(obj: any, ...keys: string[]): string | null {
  if (typeof obj === 'string') return obj;
  for (const k of keys) {
    const v = obj?.[k] ?? obj?.data?.[k];
    if (v) return String(v);
  }
  return null;
}

/**
 * BOOTSTRAP: con el token del portal de SatGo obtiene la API Key PERMANENTE y la
 * guarda cifrada. Se hace UNA vez; después NEXO ya no necesita el token del portal.
 */
export async function bootstrapApiKey(portalToken: string) {
  if (!portalToken?.trim()) throw new ValidationError('Falta el token del portal de SatGo.');
  if (!bovedaLista()) throw new ValidationError('Falta SAT_VAULT_KEY para guardar la API key cifrada.');
  const base = await baseUrl();
  const r = await axios.post(`${base}/api/v1/Users/CreateKey`, {}, {
    headers: { Authorization: `Bearer ${portalToken.trim()}` }, timeout: T, validateStatus: () => true,
  });
  if (r.status < 200 || r.status >= 300) throw new ValidationError(`SatGo CreateKey respondió ${r.status}. Revisa la URL base y el token del portal.`);
  const apiKey = pick(r.data, 'apiKey', 'apikey', 'key', 'apiKeyValue');
  if (!apiKey) throw new ValidationError('SatGo no devolvió una API key reconocible (revisa el esquema de CreateKey).');
  await setConfig({ apiKey });
  return { ok: true };
}

/**
 * Bootstrap por VARIABLE DE ENTORNO: si `SATGO_PORTAL_TOKEN` está puesto y aún no
 * hay API key guardada, canjea el token del portal por la API Key PERMANENTE al
 * arrancar. Pensado para PRODUCCIÓN: se pone el token en Render (una vez) y NEXO se
 * configura solo, sin pegar nada en la UI. No tumba el server si falla.
 */
export async function bootstrapDesdeEnv(): Promise<'sin-token' | 'sin-boveda' | 'ya-configurado' | 'ok' | 'error'> {
  const token = (process.env.SATGO_PORTAL_TOKEN || '').trim();
  if (!token) return 'sin-token';
  if (!bovedaLista()) return 'sin-boveda';
  try {
    if ((await getConfig()).tieneKey) return 'ya-configurado';
    await bootstrapApiKey(token);
    return 'ok';
  } catch { return 'error'; }
}

/* ── JWT corto (caché en memoria) ── */
let tokenCache: { jwt: string; exp: number } | null = null;

/** Borra el JWT cacheado. Se llama al cambiar la API Key para que la nueva tome
 *  efecto de inmediato (si no, se seguiría usando el token de la llave anterior). */
export function resetTokenCache() { tokenCache = null; }

export async function accessToken(): Promise<string> {
  const now = Date.now();
  if (tokenCache && tokenCache.exp > now + 60_000) return tokenCache.jwt;
  const apiKey = await getApiKey();
  if (!apiKey) throw new ValidationError('SatGo no está configurado (falta la API key). Haz el bootstrap con el token del portal.');
  const base = await baseUrl();
  // Contrato SatGo: POST /api/Auth/token?key=<API Key> → { token }
  // (alterno: /api/Auth/token-json con body {key} → tokens.access.value)
  const r = await axios.post(`${base}/api/Auth/token?key=${encodeURIComponent(apiKey)}`, {}, { timeout: T, validateStatus: () => true });
  if (r.status < 200 || r.status >= 300) {
    const pista = r.status === 401
      ? ' La API Key no es válida o CADUCÓ (las de prueba vencen). Renuévala en Súper admin → Conector fiscal: genera una nueva, pruébala con «Probar conexión» y pégala en la sección 3.'
      : '';
    throw new ValidationError(`SatGo Auth/token respondió ${r.status}.${pista}`);
  }
  const jwt = pick(r.data, 'token', 'access_token', 'accessToken', 'jwt') || r.data?.tokens?.access?.value || null;
  if (!jwt) throw new ValidationError('SatGo no devolvió un token de acceso reconocible.');
  // Vigencia: si el JWT trae exp lo usamos; si no, 4 min por defecto.
  let exp = now + 4 * 60_000;
  try { const p = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64').toString('utf8')); if (p?.exp) exp = p.exp * 1000; } catch { /* default */ }
  tokenCache = { jwt, exp };
  return jwt;
}

/** Prueba la conexión pidiendo un JWT real (ignora el caché). Para el botón «Probar
 *  conexión» del Conector fiscal: avisa de inmediato si la API Key caducó. */
export async function probarConexion(): Promise<{ ok: boolean; mensaje: string }> {
  try {
    resetTokenCache();
    await accessToken();
    return { ok: true, mensaje: 'Conexión correcta: la API Key es válida.' };
  } catch (e: any) {
    return { ok: false, mensaje: e?.message || 'No se pudo conectar con SatGo.' };
  }
}

export type RecursoPdf = 'csf' | 'oc' | 'ocpublico' | 'imssoc';

/**
 * Consulta que devuelve un PDF. Contrato SatGo (GET /api/v2/Consultar/<recurso>):
 *   - `csf`, `oc`            → header `RFC` + header `Secret` (clave CIEC).
 *   - `ocpublico`, `imssoc`  → SOLO header `RFC` (sin CIEC): pública / IMSS por RFC.
 * `Authorization: Bearer <JWT>` siempre.
 */
export async function consultarPdf(recurso: RecursoPdf, rfc: string, secretCiec?: string): Promise<Buffer> {
  const jwt = await accessToken();
  const base = await baseUrl();
  const headers: Record<string, string> = { Authorization: `Bearer ${jwt}`, RFC: rfc };
  if (secretCiec) headers.Secret = secretCiec;   // sólo csf/oc lo requieren
  const r = await axios.get(`${base}/api/v2/Consultar/${recurso}`, {
    params: { rfc },
    headers,
    responseType: 'arraybuffer', timeout: T, validateStatus: () => true,
  });
  if (r.status < 200 || r.status >= 300) {
    const msg = Buffer.isBuffer(r.data) ? r.data.toString('utf8').slice(0, 400) : '';
    throw new ValidationError(mensajeErrorSatgo(r.status, msg));
  }
  return Buffer.isBuffer(r.data) ? r.data : Buffer.from(r.data || []);
}

/** @deprecated usa consultarPdf. */
export const consultarPdfCiec = (recurso: 'csf' | 'oc', rfc: string, secretCiec: string) =>
  consultarPdf(recurso, rfc, secretCiec);

/**
 * CSF / Opinión 32-D por **e.firma (FIEL)** — SIN CIEC.
 * SatGo: `POST /api/v2/Consultar/<csffiel|ocfiel>?api-version=2`, multipart con la
 * e.firma (.cer/.key/contraseña); la respuesta es el **PDF en binario** (igual que
 * la vía CIEC, pero autenticando con la e.firma de la empresa).
 */
export async function consultarPdfFiel(
  recurso: 'csffiel' | 'ocfiel', rfc: string, cred: { cer: Buffer; key: Buffer; password: string },
): Promise<Buffer> {
  const jwt = await accessToken();
  const base = await baseUrl();
  const form = new FormData();
  form.append('Certificado', new Blob([cred.cer]), 'efirma.cer');
  form.append('llavePrivada', new Blob([cred.key]), 'efirma.key');
  form.append('Contrasena', String(cred.password || ''));
  const r = await axios.post(`${base}/api/v2/Consultar/${recurso}`, form, {
    params: { 'api-version': '2' },
    headers: { Authorization: `Bearer ${jwt}`, RFC: rfc },
    responseType: 'arraybuffer', timeout: T, validateStatus: () => true,
    maxBodyLength: Infinity, maxContentLength: Infinity,
  });
  if (r.status < 200 || r.status >= 300) {
    const msg = Buffer.isBuffer(r.data) ? r.data.toString('utf8').slice(0, 400) : '';
    throw new ValidationError(mensajeErrorSatgo(r.status, msg));
  }
  return Buffer.isBuffer(r.data) ? r.data : Buffer.from(r.data || []);
}

/**
 * POST multipart con la e.firma (FIEL) a /Consultar/<recurso>, genérico.
 * `responseType` 'arraybuffer' para PDF/ZIP, 'json' para informacionfiscal/
 * comunicados/notificaciones. Mismo contrato que `consultarPdfFiel`.
 */
async function postFiel(
  recurso: string, rfc: string, cred: { cer: Buffer; key: Buffer; password: string },
  opts: { params?: Record<string, any>; responseType?: 'arraybuffer' | 'json' } = {},
): Promise<any> {
  const jwt = await accessToken();
  const base = await baseUrl();
  const form = new FormData();
  form.append('Certificado', new Blob([cred.cer]), 'efirma.cer');
  form.append('llavePrivada', new Blob([cred.key]), 'efirma.key');
  form.append('Contrasena', String(cred.password || ''));
  const responseType = opts.responseType || 'json';
  const r = await axios.post(`${base}/api/v2/Consultar/${recurso}`, form, {
    params: { 'api-version': '2', ...(opts.params || {}) },
    headers: { Authorization: `Bearer ${jwt}`, RFC: rfc },
    responseType, timeout: T, validateStatus: () => true,
    maxBodyLength: Infinity, maxContentLength: Infinity,
  });
  if (r.status < 200 || r.status >= 300) {
    const msg = Buffer.isBuffer(r.data) ? r.data.toString('utf8').slice(0, 400)
      : typeof r.data === 'string' ? r.data.slice(0, 400) : JSON.stringify(r.data || {}).slice(0, 400);
    throw new ValidationError(mensajeErrorSatgo(r.status, msg));
  }
  return responseType === 'arraybuffer' ? (Buffer.isBuffer(r.data) ? r.data : Buffer.from(r.data || [])) : r.data;
}

/** Información fiscal (JSON) por **e.firma (FIEL)** — SIN CIEC. */
export async function infoFiscalFiel(rfc: string, cred: { cer: Buffer; key: Buffer; password: string }): Promise<any> {
  return postFiel('informacionfiscalfiel', rfc, cred, { responseType: 'json' });
}
/** Declaraciones (ZIP) por **e.firma (FIEL)** — SIN CIEC. */
export async function declaracionesFiel(
  rfc: string, cred: { cer: Buffer; key: Buffer; password: string }, ejercicio: number, mes = 0,
): Promise<Buffer> {
  return postFiel('decfiel', rfc, cred, { params: { ejercicio, mes }, responseType: 'arraybuffer' });
}
/** Información fiscal (JSON) por RFC (CIEC). */
export async function infoFiscalCiec(rfc: string, secretCiec: string, requestId?: string): Promise<any> {
  const jwt = await accessToken();
  const base = await baseUrl();
  const r = await axios.get(`${base}/api/v2/Consultar/informacionfiscal`, {
    params: { rfc, requestId: requestId || undefined },
    headers: { Authorization: `Bearer ${jwt}`, Secret: secretCiec, RFC: rfc },
    timeout: T, validateStatus: () => true,
  });
  if (r.status < 200 || r.status >= 300) throw new ValidationError(`SatGo info fiscal respondió ${r.status}.`);
  return r.data;
}

/** Declaraciones (ZIP) por RFC (CIEC). */
export async function declaracionesCiec(rfc: string, secretCiec: string, ejercicio: number, mes = 0): Promise<Buffer> {
  const jwt = await accessToken();
  const base = await baseUrl();
  const r = await axios.get(`${base}/api/v2/Consultar/dec`, {
    params: { rfc, ejercicio, mes },
    headers: { Authorization: `Bearer ${jwt}`, Secret: secretCiec, RFC: rfc },
    responseType: 'arraybuffer', timeout: T, validateStatus: () => true,
  });
  if (r.status < 200 || r.status >= 300) throw new ValidationError(`SatGo declaraciones respondió ${r.status}.`);
  return Buffer.isBuffer(r.data) ? r.data : Buffer.from(r.data || []);
}

/**
 * CONSTANCIA DE SITUACIÓN FISCAL DEL **INFONAVIT** (Art. 32-D en materia de
 * vivienda). SatGo entra al Portal Empresarial del Instituto por nosotros.
 *
 * OJO CON EL NOMBRE: el Infonavit le dice «Constancia de Situación Fiscal», que
 * es EXACTAMENTE como se llama la del SAT (la CIF, con RFC y domicilio) y son
 * documentos distintos. Aquí es la de vivienda; en NEXO vive bajo INFONAVIT, no
 * bajo CSF.
 *
 * TRES CREDENCIALES, dos de ellas contraseñas, y es facilísimo cruzarlas:
 *   · `ContrasenaInfonavit` → la del PORTAL del Infonavit.
 *   · `Contrasena`          → la de la LLAVE PRIVADA de la e.firma.
 * Cruzadas, el portal contesta un 400 que no dice cuál de las dos falló.
 *
 * SE TARDA. La API abre un navegador de verdad para pasar el control anti-bot
 * del portal: la primera llamada son 30-60 s. Por eso NO usa `T` (45 s), que la
 * cortaría a media descarga; lleva su propio plazo.
 *
 * El `X-RequestId` de la respuesta sirve para reutilizar la sesión del portal en
 * la siguiente llamada y bajar muchísimo el tiempo. Se devuelve para guardarlo.
 */
const T_INFONAVIT = 150_000;   // 2.5 min: la primera llamada son 30-60 s, con holgura

export async function constanciaInfonavit(d: {
  registroPatronal: string;
  correo: string;
  passwordPortal: string;
  efirma: { cer: Buffer; key: Buffer; password: string };
  requestId?: string;
}): Promise<{ pdf: Buffer; requestId?: string; nombreArchivo?: string }> {
  const base = await baseUrl();

  /* El multipart se arma de cero en cada intento: un FormData ya consumido no
   * se puede volver a enviar. */
  const armar = () => {
    const form = new FormData();
    form.append('RegistroPatronal', String(d.registroPatronal || '').trim());
    form.append('CorreoElectronico', String(d.correo || '').trim());
    form.append('ContrasenaInfonavit', String(d.passwordPortal || ''));
    form.append('Certificado', new Blob([d.efirma.cer]), 'efirma.cer');
    form.append('llavePrivada', new Blob([d.efirma.key]), 'efirma.key');
    form.append('Contrasena', String(d.efirma.password || ''));
    return form;
  };

  const enviar = (jwt: string) =>
    axios.post(`${base}/api/v2/Consultar/constancia-infonavit`, armar(), {
      // Esta ruta NO lleva header RFC ni ?api-version: el contrato que se probó en
      // vivo manda sólo el Bearer y el multipart. No se le agrega nada de más.
      params: d.requestId ? { requestId: d.requestId } : undefined,
      headers: { Authorization: `Bearer ${jwt}` },
      responseType: 'arraybuffer', timeout: T_INFONAVIT, validateStatus: () => true,
      maxBodyLength: Infinity, maxContentLength: Infinity,
    });

  let r = await enviar(await accessToken());

  /* 401 A MEDIO CAMINO. El JWT se cachea por su propio `exp`, pero si SatGo lo
   * invalida antes (se renovó la API Key, se reinició su lado) el 401 llegaba
   * hasta el usuario como «código 401» y había que volver a darle clic a un
   * botón que tarda un minuto. Se tira el caché y se reintenta UNA vez. */
  if (r.status === 401) {
    resetTokenCache();
    r = await enviar(await accessToken());
  }

  if (r.status < 200 || r.status >= 300) {
    const msg = Buffer.isBuffer(r.data) ? r.data.toString('utf8').slice(0, 400) : '';
    throw new ValidationError(mensajeErrorSatgo(r.status, msg));
  }

  const pdf = Buffer.isBuffer(r.data) ? r.data : Buffer.from(r.data || []);
  /* Que conteste 200 no basta: si el plan se agotó o el portal devolvió una
   * página, llega un 200 que NO es un PDF. Se revisa la firma del archivo. */
  if (pdf.length < 1000 || pdf.subarray(0, 4).toString('latin1') !== '%PDF') {
    throw new ValidationError(
      mensajeErrorSatgo(r.status, pdf.toString('utf8').slice(0, 400))
      + ' (la respuesta no es un PDF)');
  }

  const cd = String(r.headers?.['content-disposition'] || '');
  /* filename* (RFC 5987) va PRIMERO: cuando viene, manda sobre filename. */
  const nom = /filename\*\s*=\s*[^']*''([^;]+)/i.exec(cd) || /filename\s*=\s*([^;]+)/i.exec(cd);
  return {
    pdf,
    requestId: (r.headers?.['x-requestid'] as string) || undefined,
    /* Se le quitan comillas, rutas y caracteres que Windows no admite: hoy
     * este nombre no se escribe a disco, pero el día que alguien lo use para
     * guardar un archivo, un `..\..\algo` venido de fuera ya no servirá. */
    nombreArchivo: nom
      ? decodeURIComponent(nom[1].trim().replace(/^"|"$/g, ''))
          .split(/[\\/]/).pop()!
          .replace(/[:*?"<>|]/g, '_') || undefined
      : undefined,
  };
}

/**
 * Validación de un CFDI ante el SAT (SatWebService/consulta-cfdi). NO usa CIEC:
 * sólo Bearer + header `RFC` (el del consultante) + los datos del comprobante:
 *   re = RFC emisor, rr = RFC receptor, tt = total, id = UUID, fe = 8 últimos del sello.
 * Devuelve el estado del comprobante (Vigente / Cancelado / No encontrado).
 */
export async function consultaCfdi(
  rfcConsultante: string,
  d: { re: string; rr: string; tt: string | number; id: string; fe?: string },
): Promise<any> {
  const jwt = await accessToken();
  const base = await baseUrl();
  const r = await axios.get(`${base}/api/v2/SatWebService/consulta-cfdi`, {
    params: { re: d.re, rr: d.rr, tt: d.tt, id: d.id, fe: d.fe || undefined },
    headers: { Authorization: `Bearer ${jwt}`, RFC: rfcConsultante },
    timeout: T, validateStatus: () => true,
  });
  if (r.status < 200 || r.status >= 300) {
    const msg = typeof r.data === 'string' ? r.data.slice(0, 300) : (r.data?.message || '');
    throw new ValidationError(`SatGo consulta-cfdi respondió ${r.status}. ${msg}`);
  }
  return r.data;
}
