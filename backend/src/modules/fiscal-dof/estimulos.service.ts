/**
 * estimulos.service — publicaciones del DOF sobre combustibles: estimulo fiscal
 * semanal y cuotas IEPS anuales.
 *
 *   correr()           detecta, guarda la publicacion, extrae, valida y deja PENDIENTE
 *   importarHistorico() lo mismo, desde la busqueda por titulo (P1)
 *   aprobar/rechazar/corregir   solo SUPER_ADMIN, con bitacora
 *   vigente/historico/calcular  lectura: SOLO lo APROBADO
 *
 * Nada se aprueba solo. Si la fuente falla a medio camino, lo guardado se queda,
 * la corrida dice PARCIAL o ERROR_FUENTE y ningun registro anterior cambia.
 * Los importes viajan como texto NUMERIC (el parser global de pg los vuelve
 * float si no se castean).
 */
import crypto from 'crypto';
import { PoolClient } from 'pg';
import { query, transaction } from '../../config/database';
import logger from '../../middleware/logger';
import { ValidationError, NotFoundError, ConflictError } from '../../middleware/errorHandler';
import { HOY_MX, enMexico } from '../../utils/fecha-mx';
import {
  clasificar, extraerEstimuloSemanal, extraerCuotasAnuales, fechaSidof, plano,
  Combustible, COMBUSTIBLES, TipoPublicacion, NOMBRE_COMBUSTIBLE,
} from './extractor';
import { validarSemanal, validarCuotas, cotejarCuota } from './validador';
import { ClienteDof, ErrorFuente, NotaIndice, crearClienteSidof, urlDof, urlSidof } from './dof-cliente';
import { esDecimal, aMicro } from './decimal';

export type Tabla = 'ESTIMULO' | 'CUOTA';
const TABLA_SQL: Record<Tabla, string> = { ESTIMULO: 'fiscal_estimulo_combustible', CUOTA: 'fiscal_ieps_cuota_combustible' };
const MAX_DIAS_MANUAL = 62;

const esFecha = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
  && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));

function sumarDias(iso: string, n: number): string {
  const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

async function hoyMx(): Promise<string> {
  const r = await query<{ hoy: string }>(`SELECT ${HOY_MX}::text AS hoy`);
  return r.rows[0].hoy;
}

/* ── Configuracion ────────────────────────────────────────────────────── */

export async function leerConfig() {
  const r = await query(`SELECT activo, hora, dias_atras AS "diasAtras",
      to_char(${enMexico('updated_at')}, 'DD/MM/YYYY HH24:MI') AS actualizado FROM fiscal_dof_config WHERE id = 1`);
  return r.rows[0] || { activo: true, hora: '08:30', diasAtras: 7, actualizado: null };
}

export async function guardarConfig(c: { activo?: boolean; hora?: string; diasAtras?: number }, usuarioId: string) {
  if (c.hora !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(c.hora))) throw new ValidationError('La hora va como HH:MM (00:00 a 23:59).');
  if (c.diasAtras !== undefined && !(Number.isInteger(c.diasAtras) && c.diasAtras >= 0 && c.diasAtras <= 31)) {
    throw new ValidationError('Los días hacia atrás van de 0 a 31.');
  }
  await query(`UPDATE fiscal_dof_config SET activo = COALESCE($1, activo), hora = COALESCE($2, hora),
      dias_atras = COALESCE($3, dias_atras), updated_by = $4, updated_at = NOW() WHERE id = 1`,
  [c.activo ?? null, c.hora ?? null, c.diasAtras ?? null, usuarioId]);
  return leerConfig();
}

/* ── Corridas ─────────────────────────────────────────────────────────── */

interface Cuenta { detectadas: number; nuevos: number; duplicados: number; errores: string[] }

async function abrirCorrida(origen: string, usuarioId: string | null, desde: string | null, hasta: string | null) {
  const r = await query<{ id: string }>(
    `INSERT INTO fiscal_dof_corrida (origen, usuario_id, desde, hasta) VALUES ($1, $2, $3, $4) RETURNING id`,
    [origen, usuarioId, desde, hasta]);
  return r.rows[0].id;
}

async function cerrarCorrida(id: string, cuenta: Cuenta, falloFuente: string | null) {
  const extraccion = cuenta.errores.length > 0;
  const resultado = falloFuente
    ? (cuenta.nuevos > 0 ? 'PARCIAL' : 'ERROR_FUENTE')
    : extraccion ? (cuenta.nuevos > 0 ? 'PARCIAL' : 'ERROR_EXTRACCION')
      : cuenta.nuevos > 0 ? 'OK' : 'SIN_NOVEDAD';
  const detalle = [falloFuente, ...cuenta.errores].filter(Boolean).join('\n') || null;
  await query(`UPDATE fiscal_dof_corrida SET terminada_at = NOW(), resultado = $2, publicaciones_detectadas = $3,
      registros_nuevos = $4, duplicados = $5, detalle = $6 WHERE id = $1`,
  [id, resultado, cuenta.detectadas, cuenta.nuevos, cuenta.duplicados, detalle]);
  return resultado;
}

export interface OpcionesCorrida {
  origen: 'CRON' | 'MANUAL' | 'ENSAYO';
  usuarioId?: string | null;
  desde?: string; hasta?: string;
  cliente?: ClienteDof;
  esPrueba?: boolean;
}

/** Consulta los dias [desde, hasta] del DOF. Por omision: hoy y los dias_atras anteriores. */
export async function correr(o: OpcionesCorrida) {
  const cfg = await leerConfig();
  const hasta = o.hasta || await hoyMx();
  const desde = o.desde || sumarDias(hasta, -cfg.diasAtras);
  if (!esFecha(desde) || !esFecha(hasta) || desde > hasta) throw new ValidationError('Las fechas de la consulta no son válidas.');
  const dias: string[] = [];
  for (let d = desde; d <= hasta; d = sumarDias(d, 1)) dias.push(d);
  if (o.origen === 'MANUAL' && dias.length > MAX_DIAS_MANUAL) {
    throw new ValidationError(`A mano se consultan a lo más ${MAX_DIAS_MANUAL} días; para un año completo usa «Importar histórico».`);
  }
  const cliente = o.cliente || crearClienteSidof();
  const corridaId = await abrirCorrida(o.origen, o.usuarioId ?? null, desde, hasta);
  const cuenta: Cuenta = { detectadas: 0, nuevos: 0, duplicados: 0, errores: [] };
  let falloFuente: string | null = null;
  try {
    for (const dia of dias) {
      const notas = await cliente.notasDelDia(dia);
      await procesarNotas(notas, cliente, corridaId, cuenta, !!o.esPrueba);
    }
  } catch (e: any) {
    if (!(e instanceof ErrorFuente)) throw e;
    falloFuente = e.message;
  } finally {
    const resultado = await cerrarCorrida(corridaId, cuenta, falloFuente);
    logger.info(`[dof-estimulos] corrida ${o.origen} ${desde}→${hasta}: ${resultado} (${cuenta.nuevos} nuevos, ${cuenta.duplicados} repetidos)`);
  }
  return { corridaId, ...(await corrida(corridaId)) };
}

/**
 * Carga el historico de un ejercicio desde la busqueda por titulo del SIDOF:
 * los acuerdos semanales publicados para ese anio y el acuerdo anual de cuotas.
 * Todo entra PENDIENTE. Corre en segundo plano: devuelve la corrida en seguida.
 */
export async function importarHistorico(anio: number, usuarioId: string, opts: { cliente?: ClienteDof; esperar?: boolean; esPrueba?: boolean } = {}) {
  if (!Number.isInteger(anio) || anio < 2017 || anio > 2100) throw new ValidationError('El ejercicio no es válido.');
  const enCurso = await query(`SELECT 1 FROM fiscal_dof_corrida WHERE resultado = 'EN_CURSO' AND iniciada_at > NOW() - INTERVAL '2 hours'`);
  if (enCurso.rowCount) throw new ConflictError('Ya hay una consulta al DOF en curso. Espera a que termine.');
  const desde = `${anio - 1}-12-15`; const hasta = `${anio}-12-31`;
  const corridaId = await abrirCorrida('HISTORICO', usuarioId, desde, hasta);
  const cliente = opts.cliente || crearClienteSidof();
  const trabajo = (async () => {
    const cuenta: Cuenta = { detectadas: 0, nuevos: 0, duplicados: 0, errores: [] };
    let falloFuente: string | null = null;
    try {
      const notas: NotaIndice[] = [];
      // Las cuotas anuales primero: asi aparecen en «Por revisar» antes que los
      // semanales y Super Admin puede aprobarlas mientras termina el resto.
      for (const [texto, tope] of [['actualizan las cuotas', 30], ['cuotas disminuidas', 120]] as const) {
        for (let pagina = 1; pagina <= 3; pagina++) {
          const r = await cliente.buscarPorTitulo(texto, pagina, 60);
          const enRango = r.notas.filter((n) => { const f = fechaSidof(n.fecha); return f && f >= desde && f <= hasta; });
          notas.push(...enRango);
          const masViejas = r.notas.some((n) => { const f = fechaSidof(n.fecha); return f && f < desde; });
          if (masViejas || r.notas.length < 60 || pagina * 60 >= Math.min(r.total, tope)) break;
        }
      }
      // Del acuerdo anual solo interesa el del ejercicio (publicado en diciembre del anterior).
      const filtradas = notas.filter((n) => {
        const t = clasificar(n.titulo, n.codOrgaDos);
        if (t !== 'CUOTAS_IEPS_ANUAL') return true;
        return plano(n.titulo).includes(`para ${anio}`) || plano(n.titulo).includes(`para el ${anio}`);
      });
      await procesarNotas(filtradas, cliente, corridaId, cuenta, !!opts.esPrueba);
    } catch (e: any) {
      falloFuente = e instanceof ErrorFuente ? e.message : `Error interno: ${e?.message || e}`;
      if (!(e instanceof ErrorFuente)) logger.error(`[dof-estimulos] historico ${anio}: ${e?.stack || e}`);
    } finally {
      await cerrarCorrida(corridaId, cuenta, falloFuente);
    }
  })();
  if (opts.esperar) await trabajo; else trabajo.catch(() => undefined);
  return { corridaId };
}

async function procesarNotas(notas: NotaIndice[], cliente: ClienteDof, corridaId: string, cuenta: Cuenta, esPrueba: boolean) {
  for (const n of notas) {
    const tipo = clasificar(n.titulo, n.codOrgaDos);
    if (!tipo) continue;
    cuenta.detectadas++;
    const ya = await query(`SELECT 1 FROM fiscal_dof_publicacion WHERE dof_codigo = $1`, [n.codNota]);
    if (ya.rowCount) { cuenta.duplicados++; continue; }
    const nota = await cliente.nota(n.codNota);           // ErrorFuente sube y corta la corrida
    const fecha = fechaSidof(nota.fecha) || fechaSidof(n.fecha);
    if (!fecha) { cuenta.errores.push(`Nota ${n.codNota}: fecha ilegible «${nota.fecha}».`); continue; }
    const r = await guardarPublicacion({ ...nota, edicion: nota.edicion }, tipo, fecha, corridaId, esPrueba);
    cuenta.nuevos += r.nuevos;
    if (r.error) cuenta.errores.push(`Nota ${n.codNota}: ${r.error}`);
  }
}

/** Guarda la publicacion y, segun su tipo, sus renglones PENDIENTES. Una transaccion por publicacion. */
export async function guardarPublicacion(
  nota: { codNota: number; titulo: string; codOrgaDos: string | null; edicion: string; html: string },
  tipo: TipoPublicacion, fecha: string, corridaId: string | null, esPrueba: boolean,
): Promise<{ publicacionId: string; nuevos: number; error: string | null }> {
  return transaction(async (c) => {
    const sha = crypto.createHash('sha256').update(nota.html, 'utf8').digest('hex');
    const ins = await c.query<{ id: string }>(
      `INSERT INTO fiscal_dof_publicacion (dof_codigo, fecha_dof, edicion, titulo, organismo, tipo, url_dof, url_sidof,
          contenido_html, contenido_sha256, estado_extraccion, es_prueba, corrida_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'PENDIENTE',$11,$12)
       ON CONFLICT (dof_codigo) DO NOTHING RETURNING id`,
      [nota.codNota, fecha, nota.edicion, nota.titulo, nota.codOrgaDos, tipo, urlDof(nota.codNota, fecha),
        urlSidof(nota.codNota), nota.html, sha, esPrueba, corridaId]);
    if (!ins.rows[0]) return { publicacionId: '', nuevos: 0, error: null };
    const pubId = ins.rows[0].id;
    const url = urlDof(nota.codNota, fecha);

    if (tipo === 'ESTIMULO_SEMANAL') return { publicacionId: pubId, ...(await guardarSemanal(c, pubId, nota.html, fecha, url, esPrueba)) };
    if (tipo === 'CUOTAS_IEPS_ANUAL') return { publicacionId: pubId, ...(await guardarCuotas(c, pubId, nota.html, fecha, url, nota.codNota, esPrueba)) };
    const nota_ = tipo === 'OTRO' ? ['Parece de combustibles pero no coincide con los acuerdos conocidos: revísala a mano.']
      : ['Acuerdo de región fronteriza: se guarda, no se extrae en esta versión.'];
    await c.query(`UPDATE fiscal_dof_publicacion SET estado_extraccion = 'NO_APLICA', avisos = $2::jsonb WHERE id = $1`,
      [pubId, JSON.stringify(nota_)]);
    return { publicacionId: pubId, nuevos: 0, error: null };
  });
}

async function cuotasAprobadas(c: PoolClient, fecha: string, esPrueba: boolean): Promise<Partial<Record<Combustible, string>>> {
  const r = await c.query<{ combustible: Combustible; cuota: string }>(
    `SELECT DISTINCT ON (combustible) combustible, cuota::text AS cuota
       FROM fiscal_ieps_cuota_combustible
      WHERE estado_validacion = 'APROBADO' AND vigente_desde <= $1 AND es_prueba = $2
        AND combustible <> 'NO_FOSILES'
      ORDER BY combustible, vigente_desde DESC`, [fecha, esPrueba]);
  return Object.fromEntries(r.rows.map((x) => [x.combustible, x.cuota]));
}

async function guardarSemanal(c: PoolClient, pubId: string, html: string, fechaPub: string, url: string, esPrueba: boolean) {
  const ext = extraerEstimuloSemanal(html);
  const cuotas = ext.fechaInicio ? await cuotasAprobadas(c, ext.fechaInicio, esPrueba) : {};
  const rev = validarSemanal(ext, fechaPub, cuotas);
  if (rev.errores.length) {
    await c.query(`UPDATE fiscal_dof_publicacion SET estado_extraccion = 'ERROR', error = $2, avisos = $3::jsonb WHERE id = $1`,
      [pubId, rev.errores.join(' '), JSON.stringify(rev.avisos)]);
    return { nuevos: 0, error: rev.errores.join(' ') };
  }
  let nuevos = 0;
  for (const f of ext.filas) {
    const prev = await c.query<{ id: string; version: number; iguales: boolean }>(
      `SELECT id, version, (porcentaje_estimulo = $5::numeric AND estimulo_por_litro = $6::numeric
               AND cuota_disminuida = $7::numeric AND estimulo_complementario = $8::numeric) AS iguales
         FROM fiscal_estimulo_combustible
        WHERE numero_acuerdo = $1 AND combustible = $2 AND fecha_inicio = $3 AND fecha_fin = $4 AND es_prueba = $9
          AND estado_validacion <> 'RECHAZADO'
        ORDER BY version DESC LIMIT 1`,
      [ext.numeroAcuerdo, f.combustible, ext.fechaInicio, ext.fechaFin, f.porcentaje, f.estimulo, f.cuotaDisminuida, f.complementario, esPrueba]);
    const p = prev.rows[0];
    if (p?.iguales) continue;                                   // ya estaba, igual: no se duplica
    // Avisos generales + los de este combustible (los de otro no le tocan).
    const avisos = [...rev.generales, ...(rev.porCombustible[f.combustible] || [])];
    if (p) avisos.unshift(`Difiere del registro existente (versión ${p.version}) del mismo acuerdo y periodo.`);
    const ins = await c.query<{ id: string }>(
      `INSERT INTO fiscal_estimulo_combustible (publicacion_id, ejercicio, combustible, combustible_dof, fecha_inicio, fecha_fin,
          porcentaje_estimulo, estimulo_por_litro, cuota_disminuida, estimulo_complementario, numero_acuerdo, fecha_publicacion,
          url_fuente, version, sustituye_a, avisos_validacion, es_prueba)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::jsonb, $17) RETURNING id`,
      [pubId, Number(ext.fechaInicio!.slice(0, 4)), f.combustible, f.combustibleDof, ext.fechaInicio, ext.fechaFin,
        f.porcentaje, f.estimulo, f.cuotaDisminuida, f.complementario, ext.numeroAcuerdo, fechaPub, url,
        p ? p.version + 1 : 1, p ? p.id : null, JSON.stringify(avisos), esPrueba]);
    await bitacora(c, 'ESTIMULO', ins.rows[0].id, 'CREADO', null);
    nuevos++;
  }
  // En la publicacion sólo los avisos generales: los de cada combustible viven
  // en su renglon y se recotejan al aprobar la cuota (aqui se quedarian viejos).
  await c.query(`UPDATE fiscal_dof_publicacion SET estado_extraccion = 'EXTRAIDO', avisos = $2::jsonb WHERE id = $1`,
    [pubId, JSON.stringify(rev.generales)]);
  return { nuevos, error: null };
}

async function guardarCuotas(c: PoolClient, pubId: string, html: string, fechaPub: string, url: string, codigo: number, esPrueba: boolean) {
  const ext = extraerCuotasAnuales(html);
  const rev = validarCuotas(ext, fechaPub);
  if (rev.errores.length) {
    await c.query(`UPDATE fiscal_dof_publicacion SET estado_extraccion = 'ERROR', error = $2, avisos = $3::jsonb WHERE id = $1`,
      [pubId, rev.errores.join(' '), JSON.stringify(rev.avisos)]);
    return { nuevos: 0, error: rev.errores.join(' ') };
  }
  const acuerdo = `Cuotas IEPS ${ext.anio} (DOF ${fechaPub.split('-').reverse().join('/')}, nota ${codigo})`;
  let nuevos = 0;
  for (const f of ext.filas) {
    const prev = await c.query<{ id: string; version: number; iguales: boolean }>(
      `SELECT id, version, cuota = $4::numeric AS iguales FROM fiscal_ieps_cuota_combustible
        WHERE anio = $1 AND combustible = $2 AND vigente_desde = $3 AND es_prueba = $5 AND estado_validacion <> 'RECHAZADO'
        ORDER BY version DESC LIMIT 1`, [ext.anio, f.combustible, ext.vigenteDesde, f.cuota, esPrueba]);
    const p = prev.rows[0];
    if (p?.iguales) continue;
    const avisos = [...rev.avisos];
    if (p) avisos.unshift(`Difiere de la cuota existente (versión ${p.version}).`);
    const ins = await c.query<{ id: string }>(
      `INSERT INTO fiscal_ieps_cuota_combustible (publicacion_id, anio, combustible, combustible_dof, cuota, vigente_desde,
          numero_acuerdo, fecha_publicacion, url_fuente, version, sustituye_a, avisos_validacion, es_prueba)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13) RETURNING id`,
      [pubId, ext.anio, f.combustible, f.combustibleDof, f.cuota, ext.vigenteDesde, acuerdo, fechaPub, url,
        p ? p.version + 1 : 1, p ? p.id : null, JSON.stringify(avisos), esPrueba]);
    await bitacora(c, 'CUOTA', ins.rows[0].id, 'CREADO', null);
    nuevos++;
  }
  await c.query(`UPDATE fiscal_dof_publicacion SET estado_extraccion = 'EXTRAIDO', avisos = $2::jsonb WHERE id = $1`,
    [pubId, JSON.stringify(rev.avisos)]);
  return { nuevos, error: null };
}

async function bitacora(c: PoolClient, tabla: Tabla, id: string, accion: string, usuarioId: string | null,
  extra: { campo?: string; antes?: string | null; despues?: string | null; justificacion?: string | null } = {}) {
  await c.query(`INSERT INTO fiscal_dof_auditoria (tabla, registro_id, accion, campo, valor_anterior, valor_nuevo, justificacion, usuario_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
  [tabla, id, accion, extra.campo ?? null, extra.antes ?? null, extra.despues ?? null, extra.justificacion ?? null, usuarioId]);
}

/* ── Aprobar, rechazar, corregir ──────────────────────────────────────── */

function traducirTraslape(e: any): never {
  if (e?.code === '23P01' || String(e?.message || '').startsWith('TRASLAPE')) {
    throw new ConflictError(String(e.message).replace(/^TRASLAPE:\s*/, 'No se puede aprobar: '));
  }
  throw e;
}

/** Aprueba varios de una vez: o pasan todos o ninguno. */
/**
 * Vuelve a cotejar los semanales PENDIENTES contra la cuota anual aprobada que
 * les toca hoy. Sin esto, lo importado antes de aprobar la cuota se quedaba con
 * «no se cotejó» aunque Super Admin la aprobara primero (visto con el histórico
 * real 2026: 159 de 159). Sólo reemplaza los avisos del cotejo de SU combustible;
 * los generales (periodo largo, «Difiere…») se quedan.
 */
async function recotejarPendientes(c: PoolClient): Promise<number> {
  const r = await c.query<any>(`
    SELECT e.id, e.combustible, e.porcentaje_estimulo::text AS porcentaje, e.estimulo_por_litro::text AS estimulo,
           e.cuota_disminuida::text AS "cuotaDisminuida", to_char(e.fecha_inicio,'YYYY') AS anio,
           COALESCE(e.avisos_validacion, '[]'::jsonb) AS avisos, q.cuota
      FROM fiscal_estimulo_combustible e
      LEFT JOIN LATERAL (
        SELECT q.cuota::text AS cuota FROM fiscal_ieps_cuota_combustible q
         WHERE q.combustible = e.combustible AND q.estado_validacion = 'APROBADO'
           AND q.vigente_desde <= e.fecha_inicio AND q.es_prueba = e.es_prueba
         ORDER BY q.vigente_desde DESC LIMIT 1) q ON true
     WHERE e.estado_validacion = 'PENDIENTE'
     FOR UPDATE OF e`);
  let cambiados = 0;
  for (const x of r.rows) {
    const nombre = NOMBRE_COMBUSTIBLE[x.combustible as Combustible];
    const propios = (x.avisos as string[]).filter((a) => !a.startsWith(`${nombre}: `));
    const nuevos = [...propios, ...cotejarCuota(x, x.cuota, x.anio).map((m) => `${nombre}: ${m}`)];
    if (JSON.stringify(nuevos) === JSON.stringify(x.avisos)) continue;
    await c.query(`UPDATE fiscal_estimulo_combustible SET avisos_validacion = $2::jsonb, updated_at = NOW() WHERE id = $1`,
      [x.id, JSON.stringify(nuevos)]);
    cambiados++;
  }
  return cambiados;
}

export async function aprobar(tabla: Tabla, ids: string[], usuarioId: string) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 500) throw new ValidationError('Elige de 1 a 500 registros.');
  const t = TABLA_SQL[tabla];
  try {
    return await transaction(async (c) => {
      const r = await c.query<{ id: string; estado_validacion: string; sustituye_a: string | null; version: number }>(
        `SELECT id, estado_validacion, sustituye_a, version FROM ${t} WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [ids]);
      if (r.rowCount !== new Set(ids).size) throw new NotFoundError('Alguno de los registros ya no existe.');
      const noPend = r.rows.filter((x) => x.estado_validacion !== 'PENDIENTE');
      if (noPend.length) throw new ConflictError(`Solo se aprueba lo pendiente; ${noPend.length} ya no lo está. Recarga la lista.`);
      for (const x of r.rows) {
        if (x.sustituye_a) {
          const s = await c.query(`UPDATE ${t} SET estado_validacion = 'SUSTITUIDO'${tabla === 'ESTIMULO' ? ', updated_at = NOW()' : ''}
              WHERE id = $1 AND estado_validacion = 'APROBADO' RETURNING id`, [x.sustituye_a]);
          if (s.rowCount) await bitacora(c, tabla, x.sustituye_a, 'SUSTITUIDO', usuarioId, { justificacion: `Sustituido por la versión ${x.version} aprobada.` });
        }
        await c.query(`UPDATE ${t} SET estado_validacion = 'APROBADO', aprobado_por = $2, aprobado_at = NOW()${tabla === 'ESTIMULO' ? ', updated_at = NOW()' : ''} WHERE id = $1`, [x.id, usuarioId]);
        await bitacora(c, tabla, x.id, 'APROBADO', usuarioId);
      }
      const recotejados = tabla === 'CUOTA' ? await recotejarPendientes(c) : 0;
      return { aprobados: r.rowCount, recotejados };
    });
  } catch (e) { return traducirTraslape(e); }
}

export async function rechazar(tabla: Tabla, id: string, justificacion: string, usuarioId: string) {
  if (!String(justificacion || '').trim()) throw new ValidationError('Escribe por qué se rechaza.');
  const t = TABLA_SQL[tabla];
  return transaction(async (c) => {
    const r = await c.query(`UPDATE ${t} SET estado_validacion = 'RECHAZADO' WHERE id = $1 AND estado_validacion = 'PENDIENTE' RETURNING id`, [id]);
    if (!r.rowCount) throw new ConflictError('Solo se rechaza lo pendiente.');
    await bitacora(c, tabla, id, 'RECHAZADO', usuarioId, { justificacion: justificacion.trim() });
    return { rechazado: id };
  });
}

const CAMPOS_ESTIMULO: Record<string, { col: string; tipo: 'pct' | 'imp' | 'fecha' }> = {
  porcentaje: { col: 'porcentaje_estimulo', tipo: 'pct' },
  estimulo: { col: 'estimulo_por_litro', tipo: 'imp' },
  cuotaDisminuida: { col: 'cuota_disminuida', tipo: 'imp' },
  complementario: { col: 'estimulo_complementario', tipo: 'imp' },
  fechaInicio: { col: 'fecha_inicio', tipo: 'fecha' },
  fechaFin: { col: 'fecha_fin', tipo: 'fecha' },
};
const CAMPOS_CUOTA: Record<string, { col: string; tipo: 'pct' | 'imp' | 'fecha' }> = {
  cuota: { col: 'cuota', tipo: 'imp' },
  vigenteDesde: { col: 'vigente_desde', tipo: 'fecha' },
};

/**
 * Corrige un registro. PENDIENTE: en su lugar. APROBADO: NUNCA se edita; se
 * crea la version siguiente ya aprobada (la correccion la hace un SUPER_ADMIN
 * con justificacion) y la anterior pasa a SUSTITUIDO en la misma transaccion,
 * sin dejar un hueco sin registro vigente.
 */
export async function corregir(tabla: Tabla, id: string, cambios: Record<string, unknown>, justificacion: string, usuarioId: string) {
  if (!String(justificacion || '').trim()) throw new ValidationError('Escribe la justificación de la corrección.');
  const campos = tabla === 'ESTIMULO' ? CAMPOS_ESTIMULO : CAMPOS_CUOTA;
  const pares = Object.entries(cambios || {}).filter(([k, v]) => k in campos && v !== undefined && v !== null && v !== '');
  if (!pares.length) throw new ValidationError('No hay nada que corregir.');
  for (const [k, v] of pares) {
    const { tipo } = campos[k];
    if (tipo === 'fecha' && !esFecha(v)) throw new ValidationError(`${k}: fecha no válida.`);
    if (tipo !== 'fecha' && !esDecimal(v, tipo === 'pct' ? 4 : 6)) throw new ValidationError(`${k}: «${v}» no es un importe válido.`);
    if (tipo === 'pct' && Number(v) > 100) throw new ValidationError('El porcentaje va de 0 a 100.');
  }
  const t = TABLA_SQL[tabla];
  try {
    return await transaction(async (c) => {
      const cols = pares.map(([k]) => campos[k].col);
      const r = await c.query(`SELECT *, ${cols.map((col) => `${col}::text AS "_${col}"`).join(', ')} FROM ${t} WHERE id = $1 FOR UPDATE`, [id]);
      const reg = r.rows[0];
      if (!reg) throw new NotFoundError('Ese registro no existe.');
      const cambiosReales = pares.filter(([k, v]) => {
        const antes = reg[`_${campos[k].col}`];
        return campos[k].tipo === 'fecha' ? String(antes) !== String(v) : aMicro(String(antes)) !== aMicro(String(v));
      });
      if (!cambiosReales.length) throw new ValidationError('Los valores son los mismos que ya tiene.');

      if (reg.estado_validacion === 'PENDIENTE') {
        const sets = cambiosReales.map(([k], i) => `${campos[k].col} = $${i + 2}`).join(', ');
        await c.query(`UPDATE ${t} SET ${sets}${tabla === 'ESTIMULO' ? ', updated_at = NOW()' : ''} WHERE id = $1`, [id, ...cambiosReales.map(([, v]) => v)]);
        for (const [k, v] of cambiosReales) {
          await bitacora(c, tabla, id, 'CORREGIDO', usuarioId, { campo: k, antes: reg[`_${campos[k].col}`], despues: String(v), justificacion: justificacion.trim() });
        }
        if (tabla === 'ESTIMULO') await recotejarPendientes(c);
        return { id, version: reg.version, enSuLugar: true };
      }
      if (reg.estado_validacion !== 'APROBADO') throw new ConflictError('Un registro rechazado o sustituido ya no se corrige.');

      await c.query(`UPDATE ${t} SET estado_validacion = 'SUSTITUIDO' WHERE id = $1`, [id]);
      const ver = await c.query<{ v: number }>(
        tabla === 'ESTIMULO'
          ? `SELECT COALESCE(MAX(version),0)+1 AS v FROM ${t} WHERE numero_acuerdo = $1 AND combustible = $2 AND fecha_inicio = $3 AND fecha_fin = $4`
          : `SELECT COALESCE(MAX(version),0)+1 AS v FROM ${t} WHERE anio = $1 AND combustible = $2 AND vigente_desde = $3`,
        tabla === 'ESTIMULO' ? [reg.numero_acuerdo, reg.combustible, reg.fecha_inicio, reg.fecha_fin] : [reg.anio, reg.combustible, reg.vigente_desde]);
      let insId: string;
      if (tabla === 'ESTIMULO') {
        const ins = await c.query<{ id: string }>(
          `INSERT INTO ${t} (publicacion_id, ejercicio, combustible, combustible_dof, fecha_inicio, fecha_fin, porcentaje_estimulo,
              estimulo_por_litro, cuota_disminuida, estimulo_complementario, numero_acuerdo, fecha_publicacion, url_fuente,
              estado_validacion, version, sustituye_a, avisos_validacion, es_prueba, aprobado_por, aprobado_at, created_by)
           SELECT publicacion_id, EXTRACT(YEAR FROM COALESCE($2::date, fecha_inicio))::int, combustible, combustible_dof,
                  COALESCE($2::date, fecha_inicio), COALESCE($3::date, fecha_fin), COALESCE($4::numeric, porcentaje_estimulo),
                  COALESCE($5::numeric, estimulo_por_litro), COALESCE($6::numeric, cuota_disminuida), COALESCE($7::numeric, estimulo_complementario),
                  numero_acuerdo, fecha_publicacion, url_fuente, 'APROBADO', $8, id, '[]'::jsonb, es_prueba, $9, NOW(), $9
             FROM ${t} WHERE id = $1 RETURNING id`,
          [id, cambio(cambiosReales, 'fechaInicio'), cambio(cambiosReales, 'fechaFin'),
            cambio(cambiosReales, 'porcentaje'), cambio(cambiosReales, 'estimulo'), cambio(cambiosReales, 'cuotaDisminuida'),
            cambio(cambiosReales, 'complementario'), ver.rows[0].v, usuarioId]);
        insId = ins.rows[0].id;
      } else {
        const ins = await c.query<{ id: string }>(
          `INSERT INTO ${t} (publicacion_id, anio, combustible, combustible_dof, cuota, unidad, vigente_desde, numero_acuerdo,
              fecha_publicacion, url_fuente, estado_validacion, version, sustituye_a, es_prueba, aprobado_por, aprobado_at)
           SELECT publicacion_id, anio, combustible, combustible_dof, COALESCE($2::numeric, cuota), unidad, COALESCE($3::date, vigente_desde),
                  numero_acuerdo, fecha_publicacion, url_fuente, 'APROBADO', $4, id, es_prueba, $5, NOW()
             FROM ${t} WHERE id = $1 RETURNING id`,
          [id, cambio(cambiosReales, 'cuota'), cambio(cambiosReales, 'vigenteDesde'), ver.rows[0].v, usuarioId]);
        insId = ins.rows[0].id;
      }
      await bitacora(c, tabla, id, 'SUSTITUIDO', usuarioId, { justificacion: `Corregido en la versión ${ver.rows[0].v}: ${justificacion.trim()}` });
      for (const [k, v] of cambiosReales) {
        await bitacora(c, tabla, insId, 'CORREGIDO', usuarioId, { campo: k, antes: reg[`_${campos[k].col}`], despues: String(v), justificacion: justificacion.trim() });
      }
      await bitacora(c, tabla, insId, 'APROBADO', usuarioId);
      if (tabla === 'CUOTA') await recotejarPendientes(c);
      return { id: insId, version: ver.rows[0].v, enSuLugar: false };
    });
  } catch (e) { return traducirTraslape(e); }
}

const cambio = (pares: Array<[string, unknown]>, k: string) => {
  const p = pares.find(([kk]) => kk === k); return p ? String(p[1]) : null;
};

/* ── Listados para Super Admin ────────────────────────────────────────── */

const SQL_ESTIMULO = `
  SELECT e.id, e.combustible, e.combustible_dof AS "combustibleDof", e.ejercicio,
         e.fecha_inicio::text AS "fechaInicio", e.fecha_fin::text AS "fechaFin",
         to_char(e.fecha_inicio,'DD/MM/YYYY') AS "inicio", to_char(e.fecha_fin,'DD/MM/YYYY') AS "fin",
         e.porcentaje_estimulo::text AS porcentaje, e.estimulo_por_litro::text AS estimulo,
         e.cuota_disminuida::text AS "cuotaDisminuida", e.estimulo_complementario::text AS complementario,
         q.cuota AS "cuotaIeps", e.numero_acuerdo AS "numeroAcuerdo",
         to_char(e.fecha_publicacion,'DD/MM/YYYY') AS "publicacion", e.url_fuente AS "urlFuente",
         e.estado_validacion AS estado, e.version, e.sustituye_a AS "sustituyeA", e.avisos_validacion AS avisos,
         to_char(${enMexico('e.aprobado_at')},'DD/MM/YYYY HH24:MI') AS "aprobado",
         to_char(${enMexico('e.updated_at')},'DD/MM/YYYY HH24:MI') AS "actualizado", e.es_prueba AS "esPrueba"
    FROM fiscal_estimulo_combustible e
    LEFT JOIN LATERAL (
      SELECT cuota::text AS cuota FROM fiscal_ieps_cuota_combustible q
       WHERE q.combustible = e.combustible AND q.estado_validacion = 'APROBADO'
         AND q.vigente_desde <= e.fecha_inicio AND q.es_prueba = e.es_prueba
       ORDER BY q.vigente_desde DESC LIMIT 1) q ON true`;

const SQL_CUOTA = `
  SELECT q.id, q.anio, q.combustible, q.combustible_dof AS "combustibleDof", q.cuota::text AS cuota, q.unidad,
         q.vigente_desde::text AS "vigenteDesde", to_char(q.vigente_desde,'DD/MM/YYYY') AS desde,
         q.numero_acuerdo AS "numeroAcuerdo", to_char(q.fecha_publicacion,'DD/MM/YYYY') AS publicacion,
         q.url_fuente AS "urlFuente", q.estado_validacion AS estado, q.version, q.avisos_validacion AS avisos,
         to_char(${enMexico('q.aprobado_at')},'DD/MM/YYYY HH24:MI') AS aprobado, q.es_prueba AS "esPrueba"
    FROM fiscal_ieps_cuota_combustible q`;

export async function registros(f: { estado?: string; ejercicio?: number; combustible?: string; incluirPrueba?: boolean }) {
  const cond: string[] = []; const args: any[] = [];
  if (f.estado) { args.push(f.estado); cond.push(`e.estado_validacion = $${args.length}`); }
  if (f.ejercicio) { args.push(f.ejercicio); cond.push(`e.ejercicio = $${args.length}`); }
  if (f.combustible) { args.push(f.combustible); cond.push(`e.combustible = $${args.length}`); }
  if (!f.incluirPrueba) cond.push('e.es_prueba = false');
  const est = await query(`${SQL_ESTIMULO} ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''}
     ORDER BY e.fecha_inicio DESC, e.combustible, e.version DESC LIMIT 600`, args);
  const condQ: string[] = []; const argsQ: any[] = [];
  if (f.estado) { argsQ.push(f.estado); condQ.push(`q.estado_validacion = $${argsQ.length}`); }
  if (f.ejercicio) { argsQ.push(f.ejercicio); condQ.push(`q.anio = $${argsQ.length}`); }
  if (!f.incluirPrueba) condQ.push('q.es_prueba = false');
  const cuo = await query(`${SQL_CUOTA} ${condQ.length ? 'WHERE ' + condQ.join(' AND ') : ''} ORDER BY q.anio DESC, q.combustible, q.version DESC`, argsQ);
  return { estimulos: est.rows, cuotas: cuo.rows };
}

export async function publicaciones(f: { desde?: string; hasta?: string; tipo?: string }) {
  const cond: string[] = ['p.es_prueba = false']; const args: any[] = [];
  if (esFecha(f.desde)) { args.push(f.desde); cond.push(`p.fecha_dof >= $${args.length}`); }
  if (esFecha(f.hasta)) { args.push(f.hasta); cond.push(`p.fecha_dof <= $${args.length}`); }
  if (f.tipo) { args.push(f.tipo); cond.push(`p.tipo = $${args.length}`); }
  const r = await query(`
    SELECT p.id, p.dof_codigo AS codigo, to_char(p.fecha_dof,'DD/MM/YYYY') AS fecha, p.edicion, p.titulo, p.tipo,
           p.url_dof AS "urlDof", p.url_sidof AS "urlSidof", p.estado_extraccion AS estado, p.error, p.avisos,
           p.contenido_sha256 AS sha256,
           (SELECT count(*)::int FROM fiscal_estimulo_combustible e WHERE e.publicacion_id = p.id)
         + (SELECT count(*)::int FROM fiscal_ieps_cuota_combustible q WHERE q.publicacion_id = p.id) AS registros
      FROM fiscal_dof_publicacion p WHERE ${cond.join(' AND ')}
     ORDER BY p.fecha_dof DESC, p.dof_codigo DESC LIMIT 300`, args);
  return r.rows;
}

export async function corrida(id: string) {
  const r = await query(`SELECT id, origen, resultado, to_char(${enMexico('iniciada_at')},'DD/MM/YYYY HH24:MI') AS iniciada,
      to_char(${enMexico('terminada_at')},'DD/MM/YYYY HH24:MI') AS terminada,
      to_char(desde,'DD/MM/YYYY') AS desde, to_char(hasta,'DD/MM/YYYY') AS hasta,
      publicaciones_detectadas AS detectadas, registros_nuevos AS nuevos, duplicados, detalle
     FROM fiscal_dof_corrida WHERE id = $1`, [id]);
  return r.rows[0];
}

export async function corridas(limite = 60) {
  const r = await query(`SELECT id, origen, resultado, to_char(${enMexico('iniciada_at')},'DD/MM/YYYY HH24:MI') AS iniciada,
      to_char(${enMexico('terminada_at')},'DD/MM/YYYY HH24:MI') AS terminada,
      to_char(desde,'DD/MM/YYYY') AS desde, to_char(hasta,'DD/MM/YYYY') AS hasta,
      publicaciones_detectadas AS detectadas, registros_nuevos AS nuevos, duplicados, detalle
     FROM fiscal_dof_corrida WHERE origen <> 'ENSAYO' ORDER BY iniciada_at DESC LIMIT $1`, [Math.min(200, Math.max(1, limite))]);
  return r.rows;
}

export async function historial(id: string) {
  const r = await query(`SELECT a.tabla, a.accion, a.campo, a.valor_anterior AS antes, a.valor_nuevo AS despues, a.justificacion,
      to_char(${enMexico('a.at')},'DD/MM/YYYY HH24:MI') AS cuando, u.email AS usuario
     FROM fiscal_dof_auditoria a LEFT JOIN users u ON u.id = a.usuario_id
    WHERE a.registro_id = $1 ORDER BY a.at, a.id`, [id]);
  return r.rows;
}

/** Como quedaria la tarjeta si se aprueba, y con que choca. No guarda nada. */
export async function simular(id: string) {
  const r = await query(`${SQL_ESTIMULO} WHERE e.id = $1`, [id]);
  const reg = r.rows[0];
  if (!reg) throw new NotFoundError('Ese registro no existe.');
  const choques = await query(`${SQL_ESTIMULO}
     WHERE e.combustible = $1 AND e.estado_validacion = 'APROBADO' AND e.es_prueba = $4
       AND e.fecha_inicio <= $3::date AND e.fecha_fin >= $2::date AND e.id <> $5 AND e.id IS DISTINCT FROM $6`,
  [reg.combustible, reg.fechaInicio, reg.fechaFin, reg.esPrueba, reg.id, reg.sustituyeA]);
  return { registro: reg, choques: choques.rows, sePuedeAprobar: reg.estado === 'PENDIENTE' && choques.rowCount === 0 };
}

/* ── Lectura para Indicadores (solo APROBADO) ─────────────────────────── */

export async function vigente(combustible: string = 'DIESEL', opts: { fecha?: string; incluirPrueba?: boolean } = {}) {
  if (!(COMBUSTIBLES as string[]).includes(combustible)) throw new ValidationError('Combustible desconocido.');
  const prueba = !!opts.incluirPrueba;
  const fecha = opts.fecha && esFecha(opts.fecha) ? `$3::date` : HOY_MX;
  const args: any[] = [combustible, prueba]; if (opts.fecha && esFecha(opts.fecha)) args.push(opts.fecha);
  const v = await query(`${SQL_ESTIMULO} WHERE e.combustible = $1 AND e.estado_validacion = 'APROBADO' AND e.es_prueba = $2
      AND ${fecha} BETWEEN e.fecha_inicio AND e.fecha_fin ORDER BY e.fecha_inicio DESC`, args);
  const u = await query(`${SQL_ESTIMULO} WHERE e.combustible = $1 AND e.estado_validacion = 'APROBADO' AND e.es_prueba = $2
      ORDER BY e.fecha_fin DESC LIMIT 1`, [combustible, prueba]);
  const hoy = await query<{ hoy: string }>(`SELECT to_char(${opts.fecha && esFecha(opts.fecha) ? '$1::date' : HOY_MX},'DD/MM/YYYY') AS hoy`,
    opts.fecha && esFecha(opts.fecha) ? [opts.fecha] : []);
  return {
    fecha: hoy.rows[0].hoy,
    vigente: v.rowCount === 1 ? v.rows[0] : null,
    ambiguo: v.rowCount > 1,                   // no debe pasar (trigger); si pasa, no se presenta ninguno
    ultimo: u.rows[0] || null,
  };
}

export async function historico(f: { ejercicio?: number; mes?: number; combustible?: string; incluirPrueba?: boolean }) {
  const cond = [`e.estado_validacion = 'APROBADO'`, `e.es_prueba = $1`]; const args: any[] = [!!f.incluirPrueba];
  if (f.combustible) { args.push(f.combustible); cond.push(`e.combustible = $${args.length}`); }
  if (f.ejercicio) {
    args.push(f.ejercicio);
    if (f.mes && f.mes >= 1 && f.mes <= 12) {
      args.push(f.mes);
      // Periodos que tocan ese mes (uno de fin de mes puede empezar en el anterior).
      cond.push(`e.fecha_inicio <= (make_date($${args.length - 1}, $${args.length}, 1) + INTERVAL '1 month - 1 day')::date
             AND e.fecha_fin >= make_date($${args.length - 1}, $${args.length}, 1)`);
    } else cond.push(`e.ejercicio = $${args.length}`);
  }
  const r = await query(`${SQL_ESTIMULO} WHERE ${cond.join(' AND ')} ORDER BY e.fecha_inicio DESC, e.combustible LIMIT 400`, args);
  const anios = await query<{ anio: number }>(`SELECT DISTINCT ejercicio AS anio FROM fiscal_estimulo_combustible
     WHERE estado_validacion = 'APROBADO' AND es_prueba = $1 ORDER BY 1 DESC`, [!!f.incluirPrueba]);
  return { filas: r.rows, ejercicios: anios.rows.map((x) => x.anio) };
}

/** Cuotas IEPS anuales del ejercicio: las APROBADAS y cuantas siguen pendientes. */
export async function cuotasDelAnio(anio: number) {
  if (!Number.isInteger(anio)) throw new ValidationError('El año no es válido.');
  const r = await query(`${SQL_CUOTA} WHERE q.anio = $1 AND q.estado_validacion = 'APROBADO' AND NOT q.es_prueba ORDER BY q.combustible`, [anio]);
  const p = await query<{ n: number }>(`SELECT count(*)::int AS n FROM fiscal_ieps_cuota_combustible
     WHERE anio = $1 AND estado_validacion = 'PENDIENTE' AND NOT es_prueba`, [anio]);
  return { aprobadas: r.rows, pendientes: p.rows[0].n };
}

const RX_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Estimacion informativa: litros × monto del estimulo vigente en la fecha.
 * No guarda nada ni genera polizas. No es el acreditamiento del IEPS de la LIF.
 */
export async function calcular(e: { fecha: string; litros: string; precioLitro?: string; combustible: string; uuidCfdi?: string; incluirPrueba?: boolean }) {
  if (!esFecha(e.fecha)) throw new ValidationError('La fecha de adquisición no es válida.');
  if (!esDecimal(e.litros, 3) || Number(e.litros) <= 0) throw new ValidationError('Los litros van como número positivo, hasta 3 decimales.');
  if (e.precioLitro && !esDecimal(e.precioLitro, 4)) throw new ValidationError('El precio por litro no es válido.');
  if (!(COMBUSTIBLES as string[]).includes(e.combustible)) throw new ValidationError('Combustible desconocido.');
  if (e.uuidCfdi && !RX_UUID.test(e.uuidCfdi.trim())) throw new ValidationError('El UUID del CFDI no tiene el formato correcto.');
  const r = await query(`
    SELECT e.id, e.numero_acuerdo AS "numeroAcuerdo", to_char(e.fecha_inicio,'DD/MM/YYYY') AS inicio,
           to_char(e.fecha_fin,'DD/MM/YYYY') AS fin, e.url_fuente AS "urlFuente",
           e.porcentaje_estimulo::text AS porcentaje, e.estimulo_por_litro::text AS estimulo,
           e.estimulo_complementario::text AS complementario,
           ($1::numeric * e.estimulo_por_litro)::text AS "estimuloExacto",
           ROUND($1::numeric * e.estimulo_por_litro, 2)::text AS "importeEstimulo",
           ROUND($1::numeric * e.estimulo_complementario, 2)::text AS "importeComplementario",
           (ROUND($1::numeric * e.estimulo_por_litro, 2) + ROUND($1::numeric * e.estimulo_complementario, 2))::text AS "importeTotal",
           CASE WHEN $5::numeric IS NULL THEN NULL ELSE ROUND($1::numeric * $5::numeric, 2)::text END AS "importeCompra"
      FROM fiscal_estimulo_combustible e
     WHERE e.combustible = $2 AND e.estado_validacion = 'APROBADO' AND e.es_prueba = $4
       AND $3::date BETWEEN e.fecha_inicio AND e.fecha_fin`,
  [e.litros, e.combustible, e.fecha, !!e.incluirPrueba, e.precioLitro || null]);
  if (r.rowCount === 0) {
    return { calculado: false, motivo: `No hay un estímulo aprobado que cubra el ${e.fecha.split('-').reverse().join('/')}.` };
  }
  if (r.rowCount > 1) return { calculado: false, motivo: 'Hay más de un registro aprobado para esa fecha: avisa a Super Admin.' };
  return {
    calculado: true, litros: e.litros, uuidCfdi: e.uuidCfdi?.trim() || null, ...r.rows[0],
    leyenda: 'Estimación sujeta a los requisitos legales y fiscales aplicables. No es el acreditamiento del IEPS previsto en la Ley de Ingresos.',
  };
}
