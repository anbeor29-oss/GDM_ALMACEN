/**
 * Opinión de Cumplimiento — SAT (32-D), IMSS e INFONAVIT.
 *
 * Registro y seguimiento de las tres opiniones: la más reciente por tipo es la
 * vigente; se conserva el histórico. La descarga automática es una fase posterior;
 * hoy se captura lo que se obtiene del portal de cada dependencia.
 */
import { query } from '../../config/database';
import { NotFoundError, ValidationError } from '../../middleware/errorHandler';
import { cifrar, bovedaLista } from '../sat-descarga/boveda';
import * as motor from '../compliance/compliance.service';
import { proximaFecha } from '../compliance/programacion';
import { mapearSentido } from '../compliance/sat-parse';
import type { OrganismoTipo } from '../compliance/types';
import { enMexico } from '../../utils/fecha-mx';

export const TIPOS = ['SAT', 'IMSS', 'INFONAVIT', 'CSF'] as const;
export const SENTIDOS = ['POSITIVA', 'NEGATIVA', 'SIN_ADEUDOS', 'SUSPENDIDA', 'VIGENTE', 'OTRO'] as const;
export const METODOS = ['PORTAL', 'API', 'EFIRMA'] as const;
export const MODOS = ['MANUAL', 'AUTOMATICO', 'AMBOS'] as const;
const RX_PDF = /^data:application\/pdf;base64,[A-Za-z0-9+/=\s]+$/;

/** Resumen: la opinión vigente (más reciente) de cada tipo. */
export async function resumen(companyId: string) {
  const r = await query<any>(
    `SELECT DISTINCT ON (tipo) tipo, sentido,
            TO_CHAR(fecha_opinion,'YYYY-MM-DD') AS fecha_opinion, folio, observaciones,
            (pdf IS NOT NULL) AS tiene_pdf, id
       FROM opinion_cumplimiento
      WHERE company_id=$1
      ORDER BY tipo, fecha_opinion DESC, created_at DESC`,
    [companyId]);
  const porTipo: Record<string, any> = {};
  for (const x of r.rows) porTipo[x.tipo] = x;
  return { vigentes: porTipo };
}

/** Histórico de un tipo (o de todos si no se indica). */
export async function historial(companyId: string, tipo?: string) {
  const cond = ['company_id=$1']; const params: any[] = [companyId];
  if (tipo) { params.push(tipo); cond.push(`tipo=$${params.length}`); }
  const r = await query<any>(
    `SELECT id, tipo, sentido, TO_CHAR(fecha_opinion,'YYYY-MM-DD') AS fecha_opinion,
            folio, observaciones, (pdf IS NOT NULL) AS tiene_pdf,
            TO_CHAR(${enMexico('created_at')},'YYYY-MM-DD HH24:MI') AS registrado
       FROM opinion_cumplimiento
      WHERE ${cond.join(' AND ')}
      ORDER BY fecha_opinion DESC, created_at DESC`,
    params);
  return r.rows;
}

export async function registrar(companyId: string, d: any, userId?: string) {
  const tipo = String(d?.tipo || '').toUpperCase();
  if (!TIPOS.includes(tipo as any)) throw new ValidationError('Tipo inválido (SAT, IMSS o INFONAVIT).');
  const sentido = String(d?.sentido || 'POSITIVA').toUpperCase();
  if (!SENTIDOS.includes(sentido as any)) throw new ValidationError('Sentido inválido.');
  const fecha = String(d?.fecha_opinion || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new ValidationError('Fecha de la opinión inválida (AAAA-MM-DD).');
  const pdf = d?.pdf ? String(d.pdf) : null;
  if (pdf && !RX_PDF.test(pdf)) throw new ValidationError('El PDF debe ser un archivo .pdf.');
  if (pdf && pdf.length > 2_200_000) throw new ValidationError('El PDF es muy grande (máximo ~1.5 MB).');

  const r = await query<any>(
    `INSERT INTO opinion_cumplimiento (company_id, tipo, sentido, fecha_opinion, folio, observaciones, pdf, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [companyId, tipo, sentido, fecha, d?.folio || null, d?.observaciones || null, pdf, userId || null]);
  const id = r.rows[0].id;
  // No acumular: se conserva SOLO la vigente por (empresa, tipo) (ahorra espacio).
  await query(`DELETE FROM opinion_cumplimiento WHERE company_id=$1 AND tipo=$2 AND id<>$3`, [companyId, tipo, id]);
  return { id };
}

export async function borrar(companyId: string, id: string) {
  const r = await query<any>(`DELETE FROM opinion_cumplimiento WHERE id=$1 AND company_id=$2 RETURNING id`, [id, companyId]);
  if (!r.rows.length) throw new NotFoundError('Registro no encontrado');
  return { borrado: true };
}

export async function pdfDe(companyId: string, id: string): Promise<string> {
  const r = await query<any>(`SELECT pdf FROM opinion_cumplimiento WHERE id=$1 AND company_id=$2`, [id, companyId]);
  if (!r.rows.length || !r.rows[0].pdf) throw new NotFoundError('Sin PDF para este registro');
  return r.rows[0].pdf;
}

/* ─────────────────── LECTURA del PDF (autollenado) ─────────────────── */

const MESES: Record<string, string> = {
  enero: '01', febrero: '02', marzo: '03', abril: '04', mayo: '05', junio: '06',
  julio: '07', agosto: '08', septiembre: '09', setiembre: '09', octubre: '10', noviembre: '11', diciembre: '12',
};
function extraerFechaDePdf(texto: string): string | null {
  let m = texto.match(/(\d{2})\/(\d{2})\/(\d{4})/);            // dd/mm/aaaa
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  m = texto.match(/(\d{1,2})\s+de\s+([a-zA-ZáéíóúÁÉÍÓÚ]+)\s+de\s+(\d{4})/i);  // "DD de MES de AAAA"
  if (m) { const mes = MESES[m[2].toLowerCase()]; if (mes) return `${m[3]}-${mes}-${String(m[1]).padStart(2, '0')}`; }
  return null;
}

/**
 * Lee un PDF (data-URL) de opinión/constancia del SAT y DETECTA sentido, fecha y
 * folio con pdf-parse — SIN guardar nada. Sirve para autollenar el formulario de
 * registro tras subir el PDF que el usuario bajó del portal. Si el PDF es una
 * imagen escaneada (sin texto), devuelve todo en null para capturar a mano.
 */
export async function leerPdf(pdfDataUrl: string) {
  if (!pdfDataUrl || !RX_PDF.test(pdfDataUrl)) throw new ValidationError('El archivo debe ser un PDF.');
  const buf = Buffer.from(pdfDataUrl.replace(/^data:application\/pdf;base64,/, ''), 'base64');
  let texto = '';
  try {
    const pdfParse = (await import('pdf-parse')).default as any;
    texto = (await pdfParse(buf))?.text || '';
  } catch { /* PDF ilegible / escaneado: se devuelve vacío */ }
  if (!texto) return { sentido: null, fecha_opinion: null, folio: null, texto_ok: false };
  const folioM = texto.match(/folio[:\s]+([A-Z0-9][A-Z0-9\-/]{3,})/i)
    || texto.match(/n[uú]mero de operaci[oó]n[:\s]+([A-Z0-9][A-Z0-9\-/]{3,})/i);
  return {
    sentido: mapearSentido(texto) || null,
    fecha_opinion: extraerFechaDePdf(texto),
    folio: folioM ? folioM[1].trim() : null,
    texto_ok: true,
  };
}

/* ─────────────────── CONFIGURACIÓN de la descarga automática ─────────────────── */

/** La config de un tipo SIN secretos: dice si hay contraseña/token guardados, no cuáles. */
export async function getConfig(companyId: string, tipo: string) {
  const r = await query<any>(
    `SELECT metodo, base_url, usuario, extra, activo,
            modo, dia_mes, frecuencia_dias, ultimo_estado,
            TO_CHAR(${enMexico('ultima_ejecucion')},'YYYY-MM-DD HH24:MI')  AS ultima_ejecucion,
            TO_CHAR(${enMexico('proxima_ejecucion')},'YYYY-MM-DD HH24:MI') AS proxima_ejecucion,
            (credencial IS NOT NULL) AS tiene_credencial,
            (token IS NOT NULL)      AS tiene_token
       FROM cumplimiento_config WHERE company_id=$1 AND tipo=$2`,
    [companyId, tipo]);
  if (!r.rows.length) return {
    tipo, metodo: 'API', base_url: '', usuario: '', extra: null, activo: false,
    modo: 'MANUAL', dia_mes: null, frecuencia_dias: null,
    ultimo_estado: null, ultima_ejecucion: null, proxima_ejecucion: null,
    tiene_credencial: false, tiene_token: false,
  };
  return { tipo, ...r.rows[0] };
}

export async function getConfigTodas(companyId: string) {
  const out: Record<string, any> = {};
  for (const t of TIPOS) out[t] = await getConfig(companyId, t);
  return { configs: out, bovedaLista: bovedaLista() };
}

/**
 * Guarda la config. Los SECRETOS (credencial/token) se CIFRAN con la bóveda; si el
 * campo llega vacío ('') se BORRA, si llega undefined/omitido se CONSERVA lo que había
 * (para no perder la contraseña al editar sólo la URL).
 */
export async function setConfig(companyId: string, tipo: string, d: any) {
  if (!TIPOS.includes(tipo as any)) throw new ValidationError('Tipo inválido.');
  const metodo = String(d?.metodo || 'API').toUpperCase();
  if (!METODOS.includes(metodo as any)) throw new ValidationError('Método inválido (PORTAL, API o EFIRMA).');
  const modo = String(d?.modo || 'MANUAL').toUpperCase();
  if (!MODOS.includes(modo as any)) throw new ValidationError('Modo inválido (MANUAL, AUTOMATICO o AMBOS).');
  if ((d?.credencial || d?.token) && !bovedaLista()) {
    throw new ValidationError('Falta la variable SAT_VAULT_KEY en el servidor para cifrar las credenciales.');
  }
  // Programación: día del mes (1–28) o cada N días. '' / null = sin ese criterio.
  const diaMes = d?.dia_mes != null && d.dia_mes !== ''
    ? (Math.max(1, Math.min(28, parseInt(String(d.dia_mes), 10) || 0)) || null) : null;
  const frecDias = d?.frecuencia_dias != null && d.frecuencia_dias !== ''
    ? (Math.max(1, parseInt(String(d.frecuencia_dias), 10) || 0) || null) : null;

  const actual = await query<any>(`SELECT credencial, token FROM cumplimiento_config WHERE company_id=$1 AND tipo=$2`, [companyId, tipo]);
  const prev = actual.rows[0] || {};
  // undefined = conservar; '' = borrar; valor = cifrar.
  const secreto = (nuevo: any, anterior: any) =>
    nuevo === undefined ? (anterior ?? null) : (String(nuevo) === '' ? null : cifrar(String(nuevo)));
  const credencial = secreto(d?.credencial, prev.credencial);
  const token = secreto(d?.token, prev.token);

  const proxima = proximaFecha({ modo }, tipo as OrganismoTipo);   // regla: domingo en la noche

  await query(
    `INSERT INTO cumplimiento_config
       (company_id, tipo, metodo, base_url, usuario, credencial, token, extra, activo,
        modo, dia_mes, frecuencia_dias, proxima_ejecucion, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13,NOW())
     ON CONFLICT (company_id, tipo) DO UPDATE SET
       metodo=EXCLUDED.metodo, base_url=EXCLUDED.base_url, usuario=EXCLUDED.usuario,
       credencial=EXCLUDED.credencial, token=EXCLUDED.token, extra=EXCLUDED.extra,
       activo=EXCLUDED.activo, modo=EXCLUDED.modo, dia_mes=EXCLUDED.dia_mes,
       frecuencia_dias=EXCLUDED.frecuencia_dias, proxima_ejecucion=EXCLUDED.proxima_ejecucion,
       updated_at=NOW()`,
    [companyId, tipo, metodo, d?.base_url || null, d?.usuario || null, credencial, token,
     d?.extra ? JSON.stringify(d.extra) : null, d?.activo === true || d?.activo === 'true',
     modo, diaMes, frecDias, proxima]);

  /* Si se acaba de CAPTURAR una credencial (p. ej. la CIEC), intenta la descarga de
   * una vez en segundo plano: así la CIF/32-D bajan solos al guardar la credencial,
   * sin tener que volver a dar clic. Best-effort, no truena si falla. */
  if (d?.credencial && String(d.credencial).trim() !== '') {
    (async () => { try { await motor.ejecutar(companyId, tipo as OrganismoTipo, 'API'); } catch { /* best-effort */ } })();
  }

  return getConfig(companyId, tipo);
}

/**
 * DESCARGA AUTOMÁTICA — delega al MOTOR de cumplimiento (modules/compliance).
 *
 * El motor abre una ejecución en la bitácora, descifra las credenciales sólo en
 * memoria y llama al adaptador del organismo. Con COMPLIANCE_MOCK=true se prueba
 * el flujo completo; sin el adaptador real conectado, el motor responde
 * REQUIRES_USER_ACTION (no inventa la opinión) y deja registrado el intento.
 * CAPTCHA/MFA nunca se evaden: el adaptador los reporta como REQUIRES_USER_ACTION.
 */
export async function descargarAutomatico(companyId: string, tipo: string, userId?: string) {
  if (!TIPOS.includes(tipo as any)) throw new ValidationError('Tipo inválido.');
  return motor.ejecutar(companyId, tipo as OrganismoTipo, 'MANUAL', userId);
}

/** Consulta los cuatro tipos de una empresa en serie (botón "Consultar todo"). */
export async function descargarTodas(companyId: string, userId?: string) {
  return motor.ejecutarTodos(companyId, undefined, 'MANUAL', userId);
}

/** Bitácora reciente de ejecuciones del motor (sin secretos). */
export async function bitacora(companyId: string, limite?: number) {
  return motor.bitacora(companyId, limite ?? 50);
}
