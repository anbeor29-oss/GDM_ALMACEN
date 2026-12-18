/**
 * DESCARGA DE CFDI DE RETENCIONES desde el SAT, con e.firma.
 *
 * Era el agujero de «respaldamos TODOS los XML». Los comprobantes de
 * retenciones e información de pagos viajan por un canal aparte del SAT, con
 * su propio endpoint, y NEXO no los pedía: el respaldo decía estar completo y
 * le faltaba una familia entera de documentos.
 *
 * Se emiten para lo que no cabe en una factura: pagos al extranjero,
 * dividendos, intereses, premios, enajenación de acciones, arrendamiento en
 * fideicomiso. En varios de esos casos el retenido ni siquiera tiene RFC
 * mexicano, así que no hay factura ordinaria posible.
 *
 * ── LO QUE DICE EL CONTRATO (leído, no adivinado) ─────────────────────────
 * `POST /api/v2/Consultar/retencionfiel` responde un `RetencionResultV2`:
 *
 *   success · errorMessage · count · requestId · folioDescarga · folios
 *   indices[] → RetencionIndiceDto
 *
 * y cada índice trae `uuid`, `rfcEmisor`, `rfcReceptor`, `montoTotOperacion`,
 * `montoTotRetenido`, `estado`, `fechaCancelacion` y **`content`**, que es el
 * XML en base64. O sea: el listado y los documentos vienen en la MISMA
 * llamada, al revés que el buzón, donde el contenido había que pedirlo aparte.
 *
 * Y aquí el `requestId` viaja **en el cuerpo**, no en el encabezado: el
 * esquema lo declara como propiedad de la respuesta. Es lo que ya sabíamos de
 * los endpoints que devuelven JSON (ERRORES #158).
 */
import axios from 'axios';
import crypto from 'crypto';
import { query } from '../../config/database';
import { accessToken } from '../satgo/satgo.service';
import { leerRetencion, fechaDeRetencion, type RetencionLeida } from './retenciones-xml-sat';
import type { Credencial } from './soap';
import logger from '../../middleware/logger';

const BASE = (process.env.SATGO_BASE_URL || 'https://api.sat-go.com').replace(/\/+$/, '');

/** Tope de vueltas. El proveedor pagina por `requestId` igual que el buzón, y
 *  una consulta de un año puede traer varias tandas. Sin tope, un proveedor
 *  que devuelva siempre lo mismo deja el proceso girando para siempre. */
const MAX_VUELTAS = 20;

export interface OpcionesRetenciones {
  /** `recibidos` (a la empresa le retuvieron) o `emitidos` (la empresa retuvo). */
  direccion?: 'recibidos' | 'emitidos';
  /** `YYYY-MM-DD`. */
  desde: string;
  hasta: string;
  /** `true` deja fuera las canceladas. Por omisión vienen TODAS: una retención
   *  cancelada también es información, y esconderla deja un hueco inexplicable. */
  soloVigentes?: boolean;
}

/** El multipart con la e.firma, igual que el resto de llamadas FIEL. */
function efirmaForm(cred: Credencial): FormData {
  const form = new FormData();
  form.append('Certificado', new Blob([cred.cer]), 'efirma.cer');
  form.append('llavePrivada', new Blob([cred.key]), 'efirma.key');
  form.append('Contrasena', String(cred.password || ''));
  return form;
}

/** El SAT quiere `yyyy-MM-dd HH:mm:ss`, y el día completo de punta a punta.
 *  Sin la hora, el último día se queda fuera y nadie lo nota hasta que falta
 *  un comprobante. NO se pasa por `toISOString()`: son fechas FISCALES. */
function limites(desde: string, hasta: string) {
  const d = String(desde).slice(0, 10);
  const h = String(hasta).slice(0, 10);
  return { inicial: `${d} 00:00:00`, final: `${h} 23:59:59` };
}

/**
 * Pide las retenciones al SAT y devuelve los índices con su XML.
 *
 * No escribe en la base: eso lo hace `respaldarRetenciones`. Separado a
 * propósito, para poder probar la lectura sin tocar Postgres.
 */
export async function consultarRetenciones(
  cred: Credencial, opciones: OpcionesRetenciones,
): Promise<{ indices: any[]; avisos: string[]; folioDescarga: string | null }> {
  const { inicial, final } = limites(opciones.desde, opciones.hasta);
  const jwt = await accessToken();

  const indices: any[] = [];
  const avisos: string[] = [];
  const vistos = new Set<string>();
  let requestId: string | undefined;
  let folioDescarga: string | null = null;

  for (let vuelta = 0; vuelta < MAX_VUELTAS; vuelta++) {
    const r = await axios.post(`${BASE}/api/v2/Consultar/retencionfiel`, efirmaForm(cred), {
      params: {
        tipo: opciones.direccion || 'recibidos',
        tipoBusqueda: 1,                       // 1 = por fecha; 0 sería por UUID
        estatusFactura: opciones.soloVigentes ? 1 : -1,
        fecha_inicial: inicial,
        fecha_final: final,
        solicitaMetadata: false,
        descargaComprobantes: true,            // queremos el XML, no sólo la lista
        ...(requestId ? { requestId } : {}),   // en la PRIMERA no debe ir
      },
      headers: { Authorization: `Bearer ${jwt}`, RFC: cred.rfc },
      timeout: 180_000, validateStatus: () => true,
      maxBodyLength: Infinity, maxContentLength: Infinity,
    });

    if (r.status < 200 || r.status >= 300) {
      avisos.push(`El SAT no respondió a la consulta de retenciones (HTTP ${r.status}).`);
      break;
    }

    const d: any = r.data || {};
    if (d.success === false) {
      avisos.push(d.errorMessage || 'El proveedor rechazó la consulta de retenciones.');
      break;
    }

    folioDescarga = d.folioDescarga || folioDescarga;
    const lote: any[] = Array.isArray(d.indices) ? d.indices : [];

    /* SE PARA CUANDO DEJA DE LLEGAR ALGO NUEVO, no cuando el lote viene vacío.
     * Si el proveedor ignora el `requestId` y devuelve la misma tanda otra vez,
     * un bucle que sólo mire «¿vino vacío?» gira hasta el tope guardando lo
     * mismo veinte veces. */
    const nuevos = lote.filter((x) => {
      const u = String(x?.uuid || '').trim().toUpperCase();
      if (!u || vistos.has(u)) return false;
      vistos.add(u);
      return true;
    });
    indices.push(...nuevos);

    if (!nuevos.length) break;
    /* El requestId mantiene la sesión con el portal. Sin él, cada vuelta abre
     * una nueva y el SAT puede bloquear temporalmente. Aquí el contrato lo
     * declara en el CUERPO (RetencionResultV2.requestId). */
    requestId = String(d.requestId || requestId || '').trim() || undefined;
    if (!requestId) break;          // sin sesión no hay cómo pedir la siguiente
    if (lote.length !== nuevos.length) break;   // vino repetido: ya está todo
  }

  return { indices, avisos, folioDescarga };
}

/** Lo que trae un índice, ya decodificado. `null` si no venía el XML. */
export function xmlDeIndice(indice: any): string | null {
  const b64 = indice?.content;
  if (!b64) return null;
  try {
    const s = Buffer.from(String(b64), 'base64').toString('utf8');
    /* Un base64 que no era XML sale como basura silenciosa. Si no empieza por
     * `<`, mejor decir que no hay documento que guardar bytes sin sentido. */
    return s.trimStart().startsWith('<') ? s : null;
  } catch { return null; }
}

/**
 * Guarda una retención en la bóveda, como un CFDI más.
 *
 * VA A `cfdi_recibidos` CON `tipo_comprobante = 'R'`, no a una tabla aparte, y
 * eso es deliberado: el respaldo de XML es la fuente de verdad de esta casa, y
 * partirlo en dos sitios obligaría a acordarse del segundo en cada reporte,
 * cada respaldo y cada cierre. La familia se distingue por el tipo, que para
 * eso está.
 *
 * `direccion` dice de qué lado está la empresa: `recibidos` = se lo retuvieron.
 */
export async function guardarRetencion(
  companyId: string, rfcPropietario: string, direccion: string, xml: string,
): Promise<{ guardada: boolean; uuid: string | null; motivo?: string }> {
  const r: RetencionLeida | null = leerRetencion(xml);
  if (!r) return { guardada: false, uuid: null, motivo: 'El XML no es un comprobante de retenciones.' };
  if (!r.uuid) return { guardada: false, uuid: null, motivo: 'El comprobante no trae folio fiscal (UUID).' };

  const res = await query<any>(
    `INSERT INTO cfdi_recibidos
       (company_id, rfc_propietario, uuid, direccion, tipo_comprobante, folio,
        fecha_emision, fecha_timbrado, rfc_emisor, nombre_emisor,
        rfc_receptor, nombre_receptor, total, monto_retenido, xml, xml_sha256)
     VALUES ($1,$2,$3,$4,'R',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
     ON CONFLICT (company_id, rfc_propietario, uuid) DO UPDATE SET
       xml = EXCLUDED.xml, xml_sha256 = EXCLUDED.xml_sha256,
       tipo_comprobante = EXCLUDED.tipo_comprobante, folio = EXCLUDED.folio,
       fecha_emision = EXCLUDED.fecha_emision, fecha_timbrado = EXCLUDED.fecha_timbrado,
       rfc_emisor = EXCLUDED.rfc_emisor, nombre_emisor = EXCLUDED.nombre_emisor,
       rfc_receptor = EXCLUDED.rfc_receptor, nombre_receptor = EXCLUDED.nombre_receptor,
       total = EXCLUDED.total, monto_retenido = EXCLUDED.monto_retenido
     WHERE cfdi_recibidos.xml IS NULL
     RETURNING id`,
    [companyId, rfcPropietario, r.uuid, direccion, r.folioInterno,
     fechaDeRetencion(r), r.fechaTimbrado,
     r.rfcEmisor, r.nombreEmisor,
     /* Un receptor EXTRANJERO no tiene RFC. En vez de inventar uno, se deja en
      * blanco y el nombre lleva el número de registro fiscal, que es lo que el
      * SAT reconoce para identificarlo. */
     r.rfcReceptor, r.extranjero && r.numRegIdTrib
       ? `${r.nombreReceptor || 'Extranjero'} (Reg. ${r.numRegIdTrib})`
       : r.nombreReceptor,
     r.montoTotalOperacion, r.montoTotalRetenido,
     xml, crypto.createHash('sha256').update(xml).digest('hex')]);

  return { guardada: !!res.rows.length, uuid: r.uuid };
}

/**
 * El trabajo completo: pedir al SAT y respaldar.
 *
 * Devuelve el conteo para poder decirlo en pantalla y en el log del cron, en
 * vez de dejar a quien lo corre adivinando si sirvió de algo.
 */
export async function respaldarRetenciones(
  companyId: string, cred: Credencial, opciones: OpcionesRetenciones,
) {
  const direccion = opciones.direccion || 'recibidos';
  const { indices, avisos, folioDescarga } = await consultarRetenciones(cred, opciones);

  let guardadas = 0;
  let yaEstaban = 0;
  let sinDocumento = 0;

  for (const ix of indices) {
    const xml = xmlDeIndice(ix);
    if (!xml) { sinDocumento++; continue; }
    try {
      const r = await guardarRetencion(companyId, cred.rfc, direccion, xml);
      if (r.guardada) guardadas++; else yaEstaban++;
    } catch (e: any) {
      /* Un comprobante que no entra NO tumba los demás: se apunta y se sigue.
       * Perder veinte por culpa de uno sería el peor de los dos males. */
      logger.warn(`[retenciones] ${ix?.uuid}: ${e?.message || e}`);
      avisos.push(`No se pudo guardar ${ix?.uuid}: ${e?.message || 'error al escribir'}`);
    }
  }

  return {
    direccion,
    desde: opciones.desde,
    hasta: opciones.hasta,
    encontradas: indices.length,
    guardadas,
    yaEstaban,
    sinDocumento,
    folioDescarga,
    avisos,
  };
}

/**
 * La METADATA de una descarga de retenciones, por folio.
 *
 * `descargaretencionmetadatafiel` devuelve el índice sin los XML. Sirve para
 * comprobar qué debería haber llegado cuando una descarga vino corta, sin
 * volver a pedir los documentos enteros.
 */
export async function metadataRetenciones(cred: Credencial, folioDescarga: string) {
  const jwt = await accessToken();
  const r = await axios.post(
    `${BASE}/api/v2/Consultar/descargaretencionmetadatafiel`, efirmaForm(cred), {
      params: { folioDescarga },
      headers: { Authorization: `Bearer ${jwt}`, RFC: cred.rfc },
      timeout: 120_000, validateStatus: () => true,
      maxBodyLength: Infinity, maxContentLength: Infinity,
    });

  if (r.status < 200 || r.status >= 300) {
    return { ok: false, motivo: `HTTP ${r.status}`, indices: [] as any[] };
  }
  const d: any = r.data || {};
  return {
    ok: d.success !== false,
    motivo: d.success === false ? (d.errorMessage || 'El proveedor no dijo por qué.') : null,
    indices: Array.isArray(d.indices) ? d.indices : [],
  };
}

/**
 * Lo que ya está respaldado, para la pantalla.
 *
 * No trae el XML: son kilobytes por renglón y la lista sólo necesita saber qué
 * hay. Quien quiera el documento lo pide por UUID, como el resto de la bóveda.
 */
export async function retencionesGuardadas(
  companyId: string,
  opciones: { direccion?: string; desde?: string; hasta?: string } = {},
) {
  const ps: any[] = [companyId, opciones.direccion === 'emitidos' ? 'emitidos' : 'recibidos'];
  let w = `company_id = $1 AND direccion = $2 AND tipo_comprobante = 'R'`;
  if (opciones.desde) { ps.push(opciones.desde); w += ` AND fecha_emision >= $${ps.length}::date`; }
  if (opciones.hasta) {
    ps.push(opciones.hasta);
    /* `< hasta + 1 día` y no `<= hasta`: `fecha_emision` lleva hora, y un
     * comprobante timbrado a las 14:00 del último día se quedaría fuera. */
    w += ` AND fecha_emision < ($${ps.length}::date + interval '1 day')`;
  }

  const r = await query<any>(
    `SELECT uuid, folio, fecha_emision, rfc_emisor, nombre_emisor,
            rfc_receptor, nombre_receptor, total, monto_retenido,
            estado_sat, fecha_cancelacion
       FROM cfdi_recibidos
      WHERE ${w}
      ORDER BY fecha_emision DESC NULLS LAST`, ps);

  const filas = r.rows;
  return {
    direccion: ps[1],
    total: filas.length,
    /* La suma se hace aquí y no en la pantalla: es la cifra que se entera al
     * SAT y no puede depender de cómo redondee el navegador. */
    sumaRetenido: filas.reduce((a: number, x: any) => a + Number(x.monto_retenido || 0), 0),
    sumaOperacion: filas.reduce((a: number, x: any) => a + Number(x.total || 0), 0),
    filas,
  };
}
