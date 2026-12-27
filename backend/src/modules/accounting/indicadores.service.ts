/**
 * indicadores.service — los indicadores económicos oficiales que usa la
 * contabilidad y la nómina, en un solo lugar para consultarlos:
 *
 *   · INPC  — Índice Nacional de Precios al Consumidor (INEGI). MENSUAL. Se
 *             ACTUALIZA SOLO desde la API del Banco de Indicadores del INEGI
 *             (requiere un token gratuito en la variable de entorno INEGI_TOKEN).
 *             Vive en la tabla `fiscal_inpc`.
 *   · UMA / SM / UMI / Tarifa Art. 96 — ya viven versionados por año en
 *             `nomina_ejercicios` / `nomina_tarifa_isr` (se editan y confirman en
 *             Nómina → Parámetros). Aquí sólo se LEEN para mostrarlos juntos; no
 *             se duplican ni se editan desde aquí.
 *
 * POR QUÉ EL INPC SÍ SE BAJA SOLO Y LOS DEMÁS NO
 * El INPC tiene una API pública real (INEGI BIE) y cambia cada mes. La UMA se
 * publica una vez al año (INEGI, 1-feb), el salario mínimo otra (CONASAMI, 1-ene)
 * y la UMI otra (INFONAVIT, 1-ene) sin una API limpia; por eso ésos se capturan y
 * confirman a mano una vez al año, donde ya se hacía.
 */

import { query } from '../../config/database';
import { ValidationError } from '../../middleware/errorHandler';
import { ExcelJS } from '../nomina/estilo-excel';
import { tokenBanxico } from '../exchange-rates/banxico-token.service';
import { enMexico } from '../../utils/fecha-mx';

/* ── INPC almacenado ──────────────────────────────────────────────────────── */

export async function serieInpc(limite = 36) {
  const r = await query<any>(
    `SELECT anio, mes, valor::float, base, fuente,
            TO_CHAR(${enMexico('updated_at')}, 'YYYY-MM-DD HH24:MI') AS actualizado
       FROM fiscal_inpc ORDER BY anio DESC, mes DESC LIMIT $1`, [limite]);
  return r.rows;
}

async function ultimoInpc() {
  const r = await query<any>(
    `SELECT anio, mes, valor::float FROM fiscal_inpc ORDER BY anio DESC, mes DESC LIMIT 1`);
  return r.rows[0] || null;
}

/* ── Resumen combinado (lo que ve la pantalla) ────────────────────────────── */

export async function resumen() {
  /* La tarifa del Art. 96 NO se consulta aquí: se captura en Nómina →
   * Parámetros y se mostraba en esta tabla sólo como un conteo de renglones,
   * que no dice nada útil y hacía pensar que se editaba desde aquí. */
  const [inpc, ejercicios, evid] = await Promise.all([
    ultimoInpc(),
    query<any>(
      `SELECT anio, uma_diaria::float, uma_mensual::float, umi_diaria::float,
              smg_general::float, smg_frontera::float, fuente, confirmado
         FROM nomina_ejercicios ORDER BY anio DESC LIMIT 20`),
    evidencia(),
  ]);
  const anios = ejercicios.rows.map((e: any) => ({
    anio: Number(e.anio),
    umaDiaria: e.uma_diaria, umaMensual: e.uma_mensual, umiDiaria: e.umi_diaria,
    smgGeneral: e.smg_general, smgFrontera: e.smg_frontera,
    fuente: e.fuente || null,
    confirmado: e.confirmado,
  }));
  return {
    inpc: inpc ? { anio: Number(inpc.anio), mes: Number(inpc.mes), valor: inpc.valor } : null,
    ejercicios: anios,
    evidencia: evid,
    fuentes: FUENTES_INDICADORES,
    // Hay conexión para actualizar el INPC si está el INEGI (token/URL) O Banxico (su
    // token, el mismo del tipo de cambio) — Banxico es el respaldo oficial del INEGI.
    // El de Banxico puede estar en la BASE, capturado desde Tipos de cambio, así que
    // se pregunta al resolvedor y no a `process.env` (que ya no es el único lugar).
    tieneToken: !!(process.env.INEGI_TOKEN || process.env.INEGI_INPC_URL || await tokenBanxico()),
  };
}

/* ── UMA propuesta a partir del INPC ──────────────────────────────────────── */

/**
 * De dónde sale cada indicador, para que la pantalla lo diga en vez de que haya
 * que buscarlo. Son las fuentes OFICIALES; los enlaces van a la página que
 * publica el dato, no a un resumen de terceros.
 */
export const FUENTES_INDICADORES = [
  {
    clave: 'uma',
    nombre: 'UMA (diaria, mensual y anual)',
    quien: 'INEGI',
    cuando: 'Se publica en enero y entra en vigor el 1 de febrero.',
    url: 'https://www.inegi.org.mx/temas/uma/',
    automatico: true,
    nota: 'NEXO la puede PROPONER: el INEGI la calcula con la inflación de diciembre, y esa serie (INPC) ya se baja sola.',
  },
  {
    clave: 'sm',
    nombre: 'Salarios mínimos (general y Zona Libre de la Frontera Norte)',
    quien: 'CONASAMI',
    cuando: 'Se publica en diciembre y entra en vigor el 1 de enero.',
    url: 'https://www.gob.mx/conasami/documentos/tabla-de-salarios-minimos-generales-y-profesionales-por-areas-geograficas',
    automatico: false,
    nota: 'Se captura a mano: la CONASAMI no publica una API, y la serie del Banco de México que existe (CL279) se quedó en 2018, antes de que la frontera se separara del general.',
  },
  {
    clave: 'umi',
    nombre: 'UMI (Unidad Mixta Infonavit)',
    quien: 'INFONAVIT',
    cuando: 'Se publica a fin de año y entra en vigor el 1 de enero.',
    url: 'https://portalmx.infonavit.org.mx/wps/portal/infonavitmx/mx2/patrones',
    automatico: false,
    nota: 'Se captura a mano: el INFONAVIT la publica en su portal y en el DOF, sin API.',
  },
  {
    clave: 'isr',
    nombre: 'Tarifa del Art. 96 LISR y subsidio para el empleo',
    quien: 'SAT (Anexo 8 de la RMF) y decreto del subsidio en el DOF',
    cuando: 'A finales de diciembre, para el año siguiente.',
    url: 'https://dof.gob.mx/',
    automatico: false,
    nota: 'El Anexo 8 de la RMF y el decreto del subsidio salen en el DOF. Se capturan en Nómina → Parámetros (la tarifa se lee del PDF del Anexo 8 que subas).',
  },
  {
    clave: 'dof',
    nombre: 'Estímulo fiscal a combustibles y cuotas IEPS',
    quien: 'SHCP, en el Diario Oficial de la Federación',
    cuando: 'El estímulo, cada semana (normalmente el viernes); las cuotas, en diciembre para el año siguiente.',
    url: 'https://sidof.segob.gob.mx/',
    automatico: true,
    nota: 'NEXO consulta el DOF y deja lo que encuentra PENDIENTE; sólo se muestra lo que aprueba Super Admin.',
  },
] as const;

/** Fuente, vigencia y estado de cada indicador por ejercicio (no trae cifras). */
export async function evidencia(anio?: number) {
  const r = await query<any>(
    `SELECT anio, indicador, estado, vigente_desde::text AS "vigenteDesde",
            to_char(vigente_desde,'DD/MM/YYYY') AS desde, to_char(vigente_hasta,'DD/MM/YYYY') AS hasta,
            fuente_nombre AS fuente, fuente_url AS url, dof_codigo AS "dofCodigo",
            to_char(fecha_publicacion,'DD/MM/YYYY') AS publicacion, nota,
            to_char(validado_at AT TIME ZONE 'America/Mexico_City','DD/MM/YYYY') AS validado
       FROM fiscal_indicador_evidencia
      ${anio ? 'WHERE anio = $1' : ''}
      ORDER BY anio DESC, indicador`, anio ? [anio] : []);
  return r.rows;
}

const ESTADOS_EVIDENCIA = ['PENDIENTE_PUBLICACION', 'PRESUNTO', 'CAPTURADO', 'VALIDADO'];
const INDICADORES_EVIDENCIA = ['UMA', 'SMG', 'SMG_ZLFN', 'UMI', 'INPC', 'ISR', 'SUBSIDIO', 'CUOTAS_IMSS', 'RECARGOS'];

/** SUPER_ADMIN: fija fuente, vigencia, publicacion y estado de un indicador. No toca su valor. */
export async function guardarEvidencia(anio: number, indicador: string, d: any, userId: string) {
  if (!Number.isInteger(anio) || anio < 2000 || anio > 2100) throw new ValidationError('El año no es válido.');
  if (!INDICADORES_EVIDENCIA.includes(indicador)) throw new ValidationError('Indicador desconocido.');
  if (!ESTADOS_EVIDENCIA.includes(d?.estado)) throw new ValidationError('Estado desconocido.');
  const fecha = (v: any) => (v ? (/^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v) : (() => { throw new ValidationError('Fecha no válida.'); })()) : null);
  if (d.url && !/^https:\/\//.test(String(d.url))) throw new ValidationError('El enlace de la fuente debe empezar con https://');
  const validado = d.estado === 'VALIDADO';
  await query(
    `INSERT INTO fiscal_indicador_evidencia (anio, indicador, estado, vigente_desde, vigente_hasta, fuente_nombre,
        fuente_url, dof_codigo, fecha_publicacion, nota, validado_por, validado_at, updated_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, CASE WHEN $11 THEN $12::uuid END, CASE WHEN $11 THEN NOW() END, $12)
     ON CONFLICT (anio, indicador) DO UPDATE SET estado = EXCLUDED.estado, vigente_desde = EXCLUDED.vigente_desde,
        vigente_hasta = EXCLUDED.vigente_hasta, fuente_nombre = EXCLUDED.fuente_nombre, fuente_url = EXCLUDED.fuente_url,
        dof_codigo = EXCLUDED.dof_codigo, fecha_publicacion = EXCLUDED.fecha_publicacion, nota = EXCLUDED.nota,
        validado_por = EXCLUDED.validado_por, validado_at = EXCLUDED.validado_at, updated_by = $12, updated_at = NOW()`,
    [anio, indicador, d.estado, fecha(d.vigenteDesde), fecha(d.vigenteHasta), d.fuente || null, d.url || null,
      d.dofCodigo ? Number(d.dofCodigo) : null, fecha(d.fechaPublicacion), d.nota || null, validado, userId]);
  return evidencia(anio);
}

/**
 * Propone la UMA de un año con el MISMO método que publica el INEGI:
 *
 *   UMA diaria(n) = UMA diaria(n-1) × (1 + variación del INPC de diciembre(n-1)
 *                                          respecto a diciembre(n-2))
 *   UMA mensual   = UMA diaria × 30.4
 *   UMA anual     = UMA mensual × 12
 *
 * Los dos insumos ya están en la base: la UMA del año anterior en
 * `nomina_ejercicios` y el INPC en `fiscal_inpc`, que SÍ se baja solo del INEGI.
 *
 * ES UNA PROPUESTA, NO UN DATO. Se devuelve para teclearla de un clic y
 * cotejarla contra el boletín del INEGI; el ejercicio queda SIN CONFIRMAR hasta
 * que alguien firme que lo cotejó. El método está publicado, pero el valor
 * oficial es el del boletín: si difieren, manda el boletín.
 */
export async function propuestaUma(anio: number) {
  if (!Number.isInteger(anio) || anio < 2017 || anio > 2100) {
    return { anio, propuesta: null, falta: 'El año no es válido.' };
  }
  const [prev, inpc] = await Promise.all([
    query<any>(`SELECT uma_diaria::float FROM nomina_ejercicios WHERE anio = $1`, [anio - 1]),
    query<any>(
      `SELECT anio, valor::float FROM fiscal_inpc WHERE mes = 12 AND anio IN ($1, $2)`,
      [anio - 1, anio - 2]),
  ]);

  const umaPrevia = prev.rows[0]?.uma_diaria;
  const dic1 = inpc.rows.find((r: any) => Number(r.anio) === anio - 1)?.valor;
  const dic2 = inpc.rows.find((r: any) => Number(r.anio) === anio - 2)?.valor;

  const faltan: string[] = [];
  if (!umaPrevia) faltan.push(`la UMA de ${anio - 1}`);
  if (!dic1) faltan.push(`el INPC de diciembre de ${anio - 1}`);
  if (!dic2) faltan.push(`el INPC de diciembre de ${anio - 2}`);
  if (faltan.length) {
    return {
      anio, propuesta: null,
      falta: `Para proponer la UMA de ${anio} falta ${faltan.join(' y ')}. ` +
             (faltan.some((f) => f.includes('INPC'))
               ? 'El INPC se baja con el botón de arriba; el de diciembre sale a mediados de enero.'
               : 'Captura primero el año anterior.'),
    };
  }

  const variacion = dic1 / dic2 - 1;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const diaria = r2(umaPrevia * (1 + variacion));
  const mensual = r2(diaria * 30.4);
  return {
    anio,
    propuesta: { umaDiaria: diaria, umaMensual: mensual, umaAnual: r2(mensual * 12) },
    base: {
      umaPrevia, inpcDiciembreAnterior: dic1, inpcDiciembrePrevio: dic2,
      variacionPct: Math.round(variacion * 1000000) / 10000,
    },
    metodo: `UMA ${anio - 1} (${umaPrevia}) × (1 + ${(variacion * 100).toFixed(4)} %), ` +
            `con el INPC de diciembre ${anio - 1} contra diciembre ${anio - 2}. ` +
            'Mensual = diaria × 30.4; anual = mensual × 12.',
    falta: null as string | null,
  };
}

/* ── Actualización automática del INPC desde el INEGI ─────────────────────── */

/* El indicador del INPC general (base 2ª quincena de julio 2018) en el Banco de
 * Indicadores del INEGI. Se puede sobreescribir por si el INEGI reasigna la clave. */
const INDICADOR_INPC = process.env.INEGI_INDICADOR_INPC || '910417';
/* La FUENTE del API del INEGI. El INPC es una serie ECONÓMICA → vive en el BIE, no en
 * BISE; pedirlo con `BISE` devuelve «No se encontraron resultados» (era el bug: el
 * mismo indicador en BISE no existe). Se PRUEBAN varias porque el INEGI documenta
 * `BISE` en sus ejemplos pero las series económicas responden con `BIE`/`BIE-BISE`.
 * Se puede fijar una con INEGI_FUENTE. */
const FUENTE_INEGI = process.env.INEGI_FUENTE || 'BIE';
function fuentesCandidatas(): string[] {
  return [...new Set([FUENTE_INEGI, 'BIE', 'BIE-BISE', 'BISE'])];
}
/* Área geográfica. Para el INPC (serie económica) el INEGI usa `0700` (nacional);
 * NO `00`. Con `00` el API responde 400 Bad Request (era el bug reportado). Se puede
 * sobreescribir con INEGI_AREA por si el INEGI cambia la clave (p. ej. `00000`). */
const AREA_INPC = process.env.INEGI_AREA || '0700';

/**
 * Arma la URL de la API del INEGI. Dos caminos:
 *  · INEGI_INPC_URL — la URL COMPLETA que da el «Constructor de Consultas» del
 *    INEGI (ya trae el indicador, la fuente y el token). Es la más a prueba de
 *    cambios: se pega tal cual y se usa. Si trae `{TOKEN}`, se sustituye.
 *  · si no, se construye con INEGI_TOKEN + el indicador y fuente por defecto.
 */
/** Áreas geográficas a PROBAR, en orden. El INPC suele ir con `0700`; se dejan
 *  alternativas por si el INEGI usa otra tras la consolidación de dic-2025, y así el
 *  mismo 400 «No se encontraron resultados» no depende de adivinar el área correcta. */
function areasCandidatas(): string[] {
  return [...new Set([AREA_INPC, '0700', '00000', '00'])];
}

/** Arma la URL para un área y fuente concretas (o la plantilla completa del Constructor). */
function urlInpcPara(area: string, fuente: string): string | null {
  const token = process.env.INEGI_TOKEN || '';
  const plantilla = process.env.INEGI_INPC_URL;
  if (plantilla) return plantilla.includes('{TOKEN}') ? plantilla.replace('{TOKEN}', token) : plantilla;
  if (!token) return null;
  return `https://www.inegi.org.mx/app/api/indicadores/desarrolladores/jsonxml/INDICATOR/` +
    `${INDICADOR_INPC}/es/${area}/false/${fuente}/2.0/${token}?type=json`;
}

type FilasInpc = Array<{ anio: number; mes: number; valor: number }>;

/** Baja e interpreta la serie de UNA URL. Devuelve las filas si las hay; null si el
 *  INEGI respondió pero sin observaciones (se prueba el siguiente candidato); o
 *  `{error}` con el detalle (p. ej. el 400 «No se encontraron resultados»). */
async function descargarSerieInpc(url: string): Promise<FilasInpc | { error: string } | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 20000);
  try {
    const resp = await fetch(url, { signal: ctrl.signal });
    const texto = await resp.text();
    if (!resp.ok) return { error: `HTTP ${resp.status} · ${texto.slice(0, 140)}` };
    let json: any;
    try { json = JSON.parse(texto); } catch { return { error: 'el INEGI no devolvió JSON' }; }
    // { Series: [ { OBSERVATIONS: [ { TIME_PERIOD:'2026/07', OBS_VALUE:'...' } ] } ] }
    const series = json?.Series?.[0]?.OBSERVATIONS || json?.series?.[0]?.OBSERVATIONS || [];
    if (!Array.isArray(series) || series.length === 0) return null;
    const filas: FilasInpc = [];
    for (const o of series) {
      const per = String(o.TIME_PERIOD || o.time_period || '');
      const val = Number(o.OBS_VALUE ?? o.obs_value);
      const m = per.match(/^(\d{4})[/\-](\d{1,2})$/);   // 'YYYY/MM'
      if (!m || !Number.isFinite(val)) continue;
      filas.push({ anio: Number(m[1]), mes: Number(m[2]), valor: val });
    }
    return filas.length ? filas : null;
  } catch (e: any) {
    if (e?.name === 'AbortError') throw new Error('El INEGI no respondió a tiempo. Intenta de nuevo.');
    throw new Error(`No se pudo consultar el INEGI: ${e?.message || e}.`);
  } finally {
    clearTimeout(t);
  }
}

/** Baja el INPC del INEGI (probando varias áreas). Devuelve null si el INEGI NO está
 *  configurado (sin token ni URL) para que el llamador intente otra fuente. */
async function descargarInpcInegi(): Promise<FilasInpc | { error: string } | null> {
  const plantilla = process.env.INEGI_INPC_URL;
  const token = process.env.INEGI_TOKEN || '';
  if (!plantilla && !token) return null;   // INEGI no configurado → que intente otra fuente
  // La plantilla del Constructor ya trae fuente y área: una sola llamada. Sin plantilla,
  // se prueban combinaciones de FUENTE (BIE/BIE-BISE/BISE) y ÁREA hasta que una traiga datos.
  if (plantilla) {
    const url = urlInpcPara('', '');
    if (url) {
      const r = await descargarSerieInpc(url);
      if (Array.isArray(r) && r.length) return r;
      if (r && 'error' in r) return { error: `indicador=${INDICADOR_INPC} (plantilla) · ${r.error}` };
    }
    return null;
  }
  const fallos: string[] = [];
  for (const fuente of fuentesCandidatas()) {
    for (const area of areasCandidatas()) {
      const url = urlInpcPara(area, fuente);
      if (!url) continue;
      const r = await descargarSerieInpc(url);
      if (Array.isArray(r) && r.length) return r;
      if (r && 'error' in r) fallos.push(`${fuente}/${area}: ${r.error}`);
    }
  }
  return fallos.length
    ? { error: `indicador=${INDICADOR_INPC} · ${fallos.slice(0, 4).join(' · ')}${fallos.length > 4 ? ' · …' : ''}` }
    : null;
}

/**
 * Lee el INPC desde el SIE de Banxico (RESPALDO del INEGI). Reusa el MISMO token del
 * tipo de cambio —el guardado en la base o, de respaldo, `BANXICO_TOKEN`—, así que
 * no hace falta otra credencial. Banxico
 * republica el INPC que produce el INEGI con la misma base (2ª quincena jul-2018), por
 * lo que los valores coinciden con lo que NEXO guarda. Serie SP1 (configurable con
 * INPC_SERIE_BANXICO). Devuelve null si no hay token de Banxico (esta fuente no aplica).
 */
async function descargarInpcBanxico(): Promise<FilasInpc | { error: string } | null> {
  /* El MISMO token del tipo de cambio: base primero, variable de entorno de
   * respaldo. Ver `exchange-rates/banxico-token.service`. */
  const token = await tokenBanxico();
  if (!token) return null;
  const serie = process.env.INPC_SERIE_BANXICO || 'SP1';
  const hoy = new Date();
  const dd = (n: number) => String(n).padStart(2, '0');
  // OJO: el SIE de Banxico pide las fechas de la URL en `yyyy-MM-dd`. Antes se armaban
  // como `dd/MM/yyyy`; las barras de «01/01/2018» metían segmentos de más en la ruta y
  // Banxico devolvía 404 («resource removed») — ese era el bug. (La RESPUESTA sí trae la
  // fecha en dd/MM/yyyy, que es lo que parsea abajo.)
  const desde = `${hoy.getFullYear() - 8}-01-01`;                                  // ~8 años de histórico
  const hasta = `${hoy.getFullYear()}-${dd(hoy.getMonth() + 1)}-${dd(hoy.getDate())}`;
  const url = `https://www.banxico.org.mx/SieAPIRest/service/v1/series/${encodeURIComponent(serie)}/datos/${desde}/${hasta}`;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 20000);
  try {
    const resp = await fetch(url, { signal: ctrl.signal, headers: { 'Bmx-Token': token, Accept: 'application/json' } });
    const texto = await resp.text();
    if (!resp.ok) return { error: `HTTP ${resp.status} (serie ${serie}) · ${texto.slice(0, 120)}` };
    let json: any;
    try { json = JSON.parse(texto); } catch { return { error: 'Banxico no devolvió JSON.' }; }
    const datos: any[] = json?.bmx?.series?.[0]?.datos || [];
    if (!Array.isArray(datos) || !datos.length) return { error: `la serie ${serie} no devolvió datos.` };
    const filas: FilasInpc = [];
    for (const d of datos) {
      const m = String(d?.fecha || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);        // Banxico: dd/mm/aaaa
      const val = Number(String(d?.dato ?? '').replace(/,/g, ''));
      if (!m || !Number.isFinite(val) || val <= 0) continue;                        // 'N/E' = sin dato
      filas.push({ anio: Number(m[3]), mes: Number(m[2]), valor: val });
    }
    return filas.length ? filas : { error: 'no se pudieron interpretar los datos de Banxico.' };
  } catch (e: any) {
    if (e?.name === 'AbortError') return { error: 'Banxico no respondió a tiempo.' };
    return { error: `no se pudo consultar Banxico: ${e?.message || e}` };
  } finally {
    clearTimeout(t);
  }
}

/**
 * Baja la serie del INPC y la guarda en `fiscal_inpc`. Fuentes oficiales, en orden:
 * INEGI y, de respaldo, **Banxico** (SIE, reusa el token del tipo de cambio). Con `INPC_VIA=banxico`
 * se prueba Banxico primero. Si una fuente no está configurada se salta a la siguiente.
 *
 * `fuenteForzada` limita a UNA sola fuente (el botón «Desde Banxico» pasa 'banxico'
 * para no depender del INEGI, que a veces responde vacío o lento). Sin ella, auto.
 */
export async function actualizarInpc(
  fuenteForzada?: 'inegi' | 'banxico',
): Promise<{ actualizados: number; desde?: string; hasta?: string; fuente?: string; mensaje?: string }> {
  const INEGI = { nombre: 'INEGI', etiqueta: 'INEGI API', fn: descargarInpcInegi };
  const BANXICO = { nombre: 'Banxico', etiqueta: 'Banxico SIE', fn: descargarInpcBanxico };
  let fuentes: Array<{ nombre: string; etiqueta: string; fn: () => Promise<FilasInpc | { error: string } | null> }>;
  if (fuenteForzada === 'banxico') fuentes = [BANXICO];
  else if (fuenteForzada === 'inegi') fuentes = [INEGI];
  else {
    fuentes = [INEGI, BANXICO];
    if (String(process.env.INPC_VIA || '').toLowerCase() === 'banxico') fuentes.reverse();
  }

  let filas: FilasInpc | null = null;
  let etiqueta = fuentes[0].etiqueta;
  let fuenteOk = '';
  const fallos: string[] = [];
  let noConfig = false;
  for (const f of fuentes) {
    const r = await f.fn();
    if (Array.isArray(r) && r.length) { filas = r; etiqueta = f.etiqueta; fuenteOk = f.nombre; break; }
    if (r && 'error' in r) fallos.push(`${f.nombre}: ${r.error}`);
    else if (r === null) noConfig = true;   // fuente no configurada (sin token/URL)
    // null → fuente no configurada; se intenta la siguiente.
  }

  if (!filas || !filas.length) {
    /* Mensaje a la medida de lo que se pidió: cada token se arregla en un lugar
     * distinto, y decir el equivocado manda al usuario a donde no puede hacer
     * nada. El de Banxico se captura en la PANTALLA (Facturas → Tipos de
     * cambio); el del INEGI sigue siendo variable de entorno. */
    const quien = fuenteForzada === 'banxico' ? 'Banxico' : fuenteForzada === 'inegi' ? 'el INEGI' : 'ninguna fuente (INEGI/Banxico)';
    const donde = fuenteForzada === 'banxico'
      ? 'el token de Banxico (se captura en Facturas → Tipos de cambio)'
      : fuenteForzada === 'inegi'
        ? 'INEGI_TOKEN en el servidor'
        : 'INEGI_TOKEN en el servidor o el token de Banxico (Facturas → Tipos de cambio)';
    throw new Error(
      `No se pudo obtener el INPC de ${quien}. ` +
      (fallos.length ? `Detalle: ${fallos.join(' · ')}. `
        : noConfig ? `Falta ${donde}. ` : `Revisa ${donde}. `) +
      'Como respaldo manual, sube el «Índice general» del INPC (CSV/XLSX) con el botón de importar.');
  }

  for (const f of filas) {
    await query(
      `INSERT INTO fiscal_inpc (anio, mes, valor, base, fuente, updated_at)
       VALUES ($1,$2,$3,$4,$5,NOW())
       ON CONFLICT (anio, mes) DO UPDATE
         SET valor=EXCLUDED.valor, base=EXCLUDED.base, fuente=EXCLUDED.fuente, updated_at=NOW()`,
      [f.anio, f.mes, f.valor, '2Q Jul 2018 = 100', etiqueta]);
  }

  filas.sort((a, b) => (a.anio - b.anio) || (a.mes - b.mes));
  const p = (x: { anio: number; mes: number }) => `${x.anio}-${String(x.mes).padStart(2, '0')}`;
  return { actualizados: filas.length, desde: p(filas[0]), hasta: p(filas[filas.length - 1]), fuente: fuenteOk };
}

/* ── Importar el INPC desde un archivo del INEGI (CSV/XLSX), SIN token ──────
 * Alternativa cuando no se puede generar el token: en la página del INPC del
 * INEGI se descarga «Índice general» (botón CSV o XLS) y se sube aquí. El parser
 * es tolerante con el formato: busca en cada renglón un PERIODO (2026/08, «Ago
 * 2026», «Agosto 2026»…) y un ÍNDICE (número con decimales). */
export async function importarInpc(buffer: Buffer, nombre: string): Promise<{ actualizados: number; desde?: string; hasta?: string }> {
  const texto = buffer.toString('utf8');
  const MES: Record<string, number> = { ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sep: 9, oct: 10, nov: 11, dic: 12 };
  const reg = new Map<string, { anio: number; mes: number; valor: number }>();
  const add = (anio: number, mes: number, valor: number) => {
    if (anio >= 1960 && anio <= 2100 && mes >= 1 && mes <= 12 && Number.isFinite(valor) && valor > 0) {
      reg.set(`${anio}-${mes}`, { anio, mes, valor });
    }
  };

  const esXml = /^\s*<\?xml|<(?:\w+:)?Obs\b|OBS_VALOR=/i.test(texto);
  if (esXml) {
    /* SDMX Compact del INEGI. El archivo puede traer VARIAS <Series> (índice,
     * variación mensual, variación anual…). Nos quedamos con la de valores más
     * grandes: el ÍNDICE anda ~40–200; las variaciones, en unidades. */
    const obsDe = (bloque: string) => {
      const obs: Array<{ anio: number; mes: number; valor: number }> = [];
      for (const t of bloque.match(/<(?:\w+:)?Obs\b[^>]*>/g) || []) {
        const per = t.match(/PERIODO="(\d{4})[\/\-](\d{1,2})"/);
        const val = t.match(/OBS_VALOR="(-?[\d.]+)"/i);
        if (per && val) obs.push({ anio: Number(per[1]), mes: Number(per[2]), valor: Number(val[1]) });
      }
      return obs;
    };
    const bloques = texto.split(/<(?:\w+:)?Series\b/).slice(1);
    let mejor: Array<{ anio: number; mes: number; valor: number }> = [];
    let mejorMax = -Infinity;
    for (const b of (bloques.length ? bloques : [texto])) {
      const obs = obsDe(b);
      if (!obs.length) continue;
      const mx = Math.max(...obs.map((o) => o.valor));
      if (mx > mejorMax) { mejorMax = mx; mejor = obs; }
    }
    for (const o of mejor) add(o.anio, o.mes, o.valor);
  } else {
    let filas: any[][] = [];
    if (/\.xlsx?$/i.test(nombre)) {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buffer as any);
      const ws = wb.worksheets[0];
      if (ws) ws.eachRow((row: any) => { filas.push(((row.values as any[]) || []).slice(1)); });
    } else {
      filas = texto.split(/\r?\n/).map((l) => l.split(/[,;\t]/).map((c) => c.replace(/^"|"$/g, '').trim()));
    }
    for (const cells of filas) {
      let anio: number | null = null, mes: number | null = null, valor: number | null = null;
      for (const c of cells) {
        const s = String(c ?? '').trim();
        if (!s) continue;
        let m = s.match(/^(19|20)(\d{2})[\/\-](\d{1,2})$/);         // 2026/08
        if (m && anio === null) { anio = Number(m[1] + m[2]); mes = Number(m[3]); continue; }
        const mm = s.toLowerCase().match(/^([a-záéíóú]{3})[a-z]*\.?[\s\-\/]+((?:19|20)\d{2})$/);  // Ago 2026
        if (mm && MES[mm[1]] && anio === null) { mes = MES[mm[1]]; anio = Number(mm[2]); continue; }
        const numTxt = s.replace(/,(?=\d{3}(\D|$))/g, '').replace(/[^\d.\-]/g, '');
        if (/^-?\d+\.\d+$/.test(numTxt)) valor = Number(numTxt);   // el índice trae decimales
      }
      if (anio !== null && mes !== null && valor !== null) add(anio, mes, valor);
    }
  }
  if (!reg.size) throw new Error('No se reconocieron periodos e índices en el archivo. Descarga «Índice general» del INPC (INEGI) en CSV, XLSX o XML y súbelo.');

  // Guardia: el ÍNDICE anda ~40–200 (base 2018). Si el máximo es chico, subiste la
  // VARIACIÓN mensual (%), no el índice.
  const maxV = Math.max(...[...reg.values()].map((r) => r.valor));
  if (maxV < 20) {
    throw new Error('El archivo trae VARIACIONES (%), no el índice. En el INEGI exporta el «Índice general» del INPC —valores alrededor de 145—, no la variación mensual (indicador distinto).');
  }

  for (const r of reg.values()) {
    await query(
      `INSERT INTO fiscal_inpc (anio, mes, valor, base, fuente, updated_at)
       VALUES ($1,$2,$3,$4,'INEGI archivo',NOW())
       ON CONFLICT (anio, mes) DO UPDATE SET valor=EXCLUDED.valor, base=EXCLUDED.base, fuente='INEGI archivo', updated_at=NOW()`,
      [r.anio, r.mes, r.valor, '2Q Jul 2018 = 100']);
  }
  const arr = [...reg.values()].sort((a, b) => (a.anio - b.anio) || (a.mes - b.mes));
  const p = (x: { anio: number; mes: number }) => `${x.anio}-${String(x.mes).padStart(2, '0')}`;
  return { actualizados: arr.length, desde: p(arr[0]), hasta: p(arr[arr.length - 1]) };
}

/* ═══════════════════════════════════════════════════════════════════════════
   CALCULADORAS QUE USAN EL INPC (a la orden cuando se necesiten)
   ═══════════════════════════════════════════════════════════════════════════ */

const r2 = (n: number) => Math.round(n * 100) / 100;
const f4 = (n: number) => Math.round(n * 10000) / 10000;   // factores: al diezmilésimo (Art. 17-A)

/** El INPC de un mes concreto; si no está, dice que se actualice. */
async function inpcDe(anio: number, mes: number): Promise<number> {
  const r = await query<any>(`SELECT valor::float FROM fiscal_inpc WHERE anio=$1 AND mes=$2`, [anio, mes]);
  if (!r.rows.length) {
    throw new Error(`No hay INPC de ${String(mes).padStart(2, '0')}/${anio}. Actualízalo desde INEGI (botón «Actualizar desde INEGI»).`);
  }
  return Number(r.rows[0].valor);
}

/** La tasa de recargos por mora del año (o la del año más cercano si falta). */
async function tasaRecargos(anio: number): Promise<number> {
  const r = await query<any>(`SELECT tasa_mora::float FROM fiscal_tasa_recargos WHERE anio=$1`, [anio]);
  if (r.rows.length) return Number(r.rows[0].tasa_mora);
  const f = await query<any>(`SELECT tasa_mora::float FROM fiscal_tasa_recargos ORDER BY ABS(anio-$1), anio DESC LIMIT 1`, [anio]);
  return f.rows.length ? Number(f.rows[0].tasa_mora) : 2.07;
}

interface Ymd { anio: number; mes: number; dia: number; }
function parseYmd(s: string): Ymd | null {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return { anio: +m[1], mes: +m[2], dia: +m[3] };
}
const mesAnterior = (anio: number, mes: number) => mes <= 1 ? { anio: anio - 1, mes: 12 } : { anio, mes: mes - 1 };
const mesSiguiente = (anio: number, mes: number) => mes >= 12 ? { anio: anio + 1, mes: 1 } : { anio, mes: mes + 1 };

/* ── 1) Actualización + recargos (Art. 17-A y 21 CFF) — pagos extemporáneos ── */
export async function actualizacionRecargos(d: { monto: number; fechaDebio: string; fechaPago: string }) {
  const monto = Number(d.monto);
  if (!(monto > 0)) throw new Error('El monto debe ser mayor que cero.');
  const debio = parseYmd(d.fechaDebio), pago = parseYmd(d.fechaPago);
  if (!debio || !pago) throw new Error('Las fechas deben ser AAAA-MM-DD.');

  const clave = (x: Ymd) => x.anio * 372 + x.mes * 31 + x.dia;
  if (clave(pago) <= clave(debio)) {
    return { alCorriente: true, monto, fa: 1, montoActualizado: monto, actualizacion: 0, meses: 0, sumaTasas: 0, recargos: 0, total: monto };
  }

  // Actualización: INPC del mes anterior al pago / INPC del mes anterior al que debió pagarse.
  const antPago = mesAnterior(pago.anio, pago.mes);
  const antDebio = mesAnterior(debio.anio, debio.mes);
  const inpcPago = await inpcDe(antPago.anio, antPago.mes);
  const inpcDebio = await inpcDe(antDebio.anio, antDebio.mes);
  let fa = f4(inpcPago / inpcDebio);
  if (fa < 1) fa = 1;                                   // nunca a la baja (Art. 17-A)
  const montoActualizado = r2(monto * fa);
  const actualizacion = r2(montoActualizado - monto);

  // Meses de mora: cada mes o fracción a partir del día en que debió pagarse.
  let meses = (pago.anio - debio.anio) * 12 + (pago.mes - debio.mes);
  if (pago.dia > debio.dia) meses += 1;
  meses = Math.max(0, meses);

  // Recargos: suma de la tasa de cada mes de mora (la del año que corresponda).
  let sumaTasas = 0;
  const tasasPorAnio: Record<number, { tasa: number; meses: number }> = {};
  let cur = { anio: debio.anio, mes: debio.mes };
  for (let i = 0; i < meses; i++) {
    const t = await tasaRecargos(cur.anio);
    sumaTasas += t;
    tasasPorAnio[cur.anio] = { tasa: t, meses: (tasasPorAnio[cur.anio]?.meses || 0) + 1 };
    cur = mesSiguiente(cur.anio, cur.mes);
  }
  sumaTasas = f4(sumaTasas);
  const recargos = r2(montoActualizado * sumaTasas / 100);
  const total = r2(montoActualizado + recargos);

  return {
    alCorriente: false, monto, fa, montoActualizado, actualizacion,
    meses, sumaTasas, recargos, total,
    tasas: Object.entries(tasasPorAnio).map(([anio, v]) => ({ anio: Number(anio), tasa: v.tasa, meses: v.meses })),
    inpc: {
      pago: { anio: antPago.anio, mes: antPago.mes, valor: inpcPago },
      debio: { anio: antDebio.anio, mes: antDebio.mes, valor: inpcDebio },
    },
  };
}

/* ── 2) Ajuste anual por inflación (Art. 44 LISR) ── */
export async function ajusteAnualInflacion(d: { anio: number; saldoPromedioCreditos: number; saldoPromedioDeudas: number }) {
  const anio = Number(d.anio);
  const inpcDic = await inpcDe(anio, 12);
  const inpcDicPrev = await inpcDe(anio - 1, 12);
  const factor = f4(inpcDic / inpcDicPrev - 1);
  const creditos = Number(d.saldoPromedioCreditos) || 0;
  const deudas = Number(d.saldoPromedioDeudas) || 0;
  const diff = r2(deudas - creditos);
  const ajuste = r2(Math.abs(diff) * factor);
  const tipo = diff > 0 ? 'ACUMULABLE' : diff < 0 ? 'DEDUCIBLE' : 'NINGUNO';
  return { anio, factor, ajuste, tipo, base: Math.abs(diff), creditos, deudas, inpcDic, inpcDicPrev };
}

/* ── 3) Actualización de pérdida fiscal (Art. 57 LISR) ── */
export async function perdidaFiscalActualizada(d: { perdida: number; anioPerdida: number; anioAplicacion: number }) {
  const perdida = Number(d.perdida);
  const aP = Number(d.anioPerdida), aA = Number(d.anioAplicacion);
  if (!(perdida > 0)) throw new Error('La pérdida debe ser mayor que cero.');
  if (!Number.isInteger(aP) || !Number.isInteger(aA)) throw new Error('Años inválidos.');
  if (aA < aP) throw new Error('El año de aplicación no puede ser anterior al de la pérdida.');

  // 1ª actualización (cierre del año de la pérdida): dic / julio de ese año.
  const jul = await inpcDe(aP, 7);
  const dic = await inpcDe(aP, 12);
  const fa1 = f4(dic / jul);
  // 2ª actualización (al aplicarla): junio del año de aplicación / dic de la última actualización.
  let fa2 = 1, jun: number | null = null;
  if (aA > aP) { jun = await inpcDe(aA, 6); fa2 = f4(jun / dic); }
  const factorTotal = f4(fa1 * fa2);
  const actualizada = r2(perdida * fa1 * fa2);
  return { perdida, anioPerdida: aP, anioAplicacion: aA, fa1, fa2, factorTotal, actualizada, inpc: { jul, dic, jun } };
}

export default {
  serieInpc, resumen, actualizarInpc,
  actualizacionRecargos, ajusteAnualInflacion, perdidaFiscalActualizada,
};
