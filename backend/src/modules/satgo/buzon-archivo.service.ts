/**
 * EL BUZÓN GUARDADO.
 *
 * `satgo.consultas.service` habla con el SAT. Esto guarda lo que trae.
 *
 * La diferencia importa: lo que el SAT enseña en el portal tiene fecha de
 * caducidad —unos meses— y después desaparece. Un requerimiento que llegó en
 * marzo y que en noviembre ya no está en el portal sigue existiendo para el
 * SAT, y es justo el que hace falta cuando aparece un crédito fiscal. Si el
 * sistema sólo consultaba en vivo, esa información se perdía sin que nadie lo
 * notara.
 *
 * Aquí se guarda lo que llega, se conserva **dos años**, y después se borra
 * solo. No es un archivo histórico: es una copia de trabajo. Un buzón de diez
 * años acabaría pesando más que la contabilidad y nadie mira tan atrás.
 */
import { query, transaction } from '../../config/database';

/** Dos años. El plazo que se pidió. */
export const RETENCION_MESES = 24;

export type Clase = 'comunicado' | 'notificacion' | 'requerimiento';

/** Un renglón tal como lo devuelve la consulta en vivo. */
export interface EntradaBuzon {
  clase: Clase;
  idSat: string;
  asunto?: string | null;
  /** ISO AAAA-MM-DD. */
  fecha?: string | null;
  autoridad?: string | null;
  folio?: string | null;
  leido?: boolean;
  porOmision?: boolean;
  datos?: any;
}

export interface ResultadoGuardado {
  nuevos: number;
  actualizados: number;
  total: number;
}

/** AAAA-MM-DD de lo que venga, o null. Sin pasar por zona horaria. */
function fechaIso(v: any): string | null {
  if (!v) return null;
  const s = String(v);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  /* DD/MM/AAAA, que es como llega de algunas respuestas del portal. */
  const d = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (d) return `${d[3]}-${d[2]}-${d[1]}`;
  const t = new Date(s);
  if (Number.isNaN(t.getTime())) return null;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}`;
}

/**
 * Guarda lo que trajo la consulta en vivo. Idempotente: lo que ya está se
 * actualiza, no se duplica.
 *
 * **Lo que NUNCA se pisa es `leido: true`.** Si el SAT dejó de informar que una
 * notificación estaba leída —o se consultó la bolsa de pendientes, donde todo
 * viene como no leído— pisarlo haría que un acto ya atendido volviera a
 * aparecer como nuevo. Una vez leído, leído.
 *
 * Tampoco se pisa el documento ya descargado con un null: el listado viene sin
 * PDF a propósito, y volver a sincronizar no debería borrar lo que costó bajar.
 */
export async function guardarEntradas(
  companyId: string, entradas: EntradaBuzon[],
): Promise<ResultadoGuardado> {
  if (!entradas.length) return { nuevos: 0, actualizados: 0, total: 0 };

  let nuevos = 0, actualizados = 0;

  await transaction(async (client) => {
    for (const e of entradas) {
      const idSat = String(e.idSat || '').trim();
      if (!idSat) continue;

      const r = await client.query(
        `INSERT INTO sat_buzon
           (company_id, clase, id_sat, asunto, fecha, autoridad, folio, leido, por_omision, datos)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (company_id, clase, id_sat) DO UPDATE SET
           asunto       = COALESCE(EXCLUDED.asunto, sat_buzon.asunto),
           fecha        = COALESCE(EXCLUDED.fecha, sat_buzon.fecha),
           autoridad    = COALESCE(EXCLUDED.autoridad, sat_buzon.autoridad),
           folio        = COALESCE(EXCLUDED.folio, sat_buzon.folio),
           leido        = sat_buzon.leido OR EXCLUDED.leido,
           por_omision  = sat_buzon.por_omision OR EXCLUDED.por_omision,
           datos        = COALESCE(EXCLUDED.datos, sat_buzon.datos),
           visto_ultima = NOW()
         RETURNING (xmax = 0) AS es_nuevo`,
        [companyId, e.clase, idSat, e.asunto || null, fechaIso(e.fecha),
          e.autoridad || null, e.folio || null, !!e.leido, !!e.porOmision,
          e.datos ? JSON.stringify(e.datos) : null]);

      if (r.rows[0]?.es_nuevo) nuevos++; else actualizados++;
    }
  });

  return { nuevos, actualizados, total: entradas.length };
}

/**
 * Guarda el documento de una entrada.
 *
 * `nota` recoge lo que dijo el proveedor cuando no se pudo: SatGo responde
 * `descargaExitosa:false` cuando él mismo no logró bajarlo del SAT, y sin
 * guardarlo no habría forma de distinguir «este acto no tiene PDF» de «la
 * descarga falló y vale la pena reintentar».
 */
export async function guardarDocumento(
  companyId: string, clase: Clase, idSat: string,
  doc: { base64?: string | null; nombre?: string | null; nota?: string | null },
): Promise<void> {
  await query(
    `UPDATE sat_buzon
        SET documento        = COALESCE($4, documento),
            documento_nombre = COALESCE($5, documento_nombre),
            descargado_at    = CASE WHEN $4 IS NOT NULL THEN NOW() ELSE descargado_at END,
            descarga_intentos = descarga_intentos + 1,
            descarga_nota    = $6
      WHERE company_id=$1 AND clase=$2 AND id_sat=$3`,
    [companyId, clase, idSat, doc.base64 || null, doc.nombre || null, doc.nota || null]);
}

/** El documento guardado, si lo hay. Evita volver a pedírselo al SAT. */
export async function documentoGuardado(
  companyId: string, clase: Clase, idSat: string,
): Promise<{ base64: string; nombre: string | null } | null> {
  const r = (await query<any>(
    `SELECT documento, documento_nombre FROM sat_buzon
      WHERE company_id=$1 AND clase=$2 AND id_sat=$3 AND documento IS NOT NULL`,
    [companyId, clase, idSat])).rows[0];
  return r ? { base64: r.documento, nombre: r.documento_nombre } : null;
}

/**
 * Lo guardado de una empresa, lo más reciente arriba.
 *
 * El documento NO se trae en el listado: son cientos de kilobytes por renglón y
 * la pantalla sólo necesita saber si existe.
 */
export async function listarGuardado(
  companyId: string, opciones: { clase?: Clase; meses?: number; desde?: string } = {},
) {
  const ps: any[] = [companyId];
  let w = 'company_id=$1';

  if (opciones.clase) { ps.push(opciones.clase); w += ` AND clase=$${ps.length}`; }
  if (opciones.desde) { ps.push(opciones.desde); w += ` AND fecha >= $${ps.length}::date`; }
  else if (opciones.meses) {
    ps.push(String(opciones.meses));
    w += ` AND fecha >= (CURRENT_DATE - ($${ps.length} || ' months')::interval)`;
  }

  return (await query<any>(
    `SELECT id, clase, id_sat, asunto, fecha, autoridad, folio, leido, por_omision,
            datos, documento_nombre, descargado_at, descarga_intentos, descarga_nota,
            (documento IS NOT NULL) AS tiene_documento,
            visto_primera, visto_ultima
       FROM sat_buzon
      WHERE ${w}
      ORDER BY fecha DESC NULLS LAST, visto_primera DESC`, ps)).rows;
}

/** Marca uno como leído. No hay vuelta atrás: leído es leído. */
export async function marcarLeido(companyId: string, clase: Clase, idSat: string) {
  await query(
    'UPDATE sat_buzon SET leido=true, visto_ultima=NOW() WHERE company_id=$1 AND clase=$2 AND id_sat=$3',
    [companyId, clase, idSat]);
}

/**
 * Borra lo que pasó de los dos años.
 *
 * Se mide por la **fecha del acto**, no por cuándo se guardó: lo que importa es
 * la antigüedad de lo que el SAT notificó. Lo que no trae fecha se mide por
 * cuándo se vio por primera vez, que es lo más parecido que hay.
 *
 * Devuelve cuántos borró, para que quien la llame pueda dejarlo escrito.
 */
export async function purgarAntiguos(
  opciones: { companyId?: string; meses?: number } = {},
): Promise<number> {
  const meses = Math.max(1, Number(opciones.meses) || RETENCION_MESES);
  const ps: any[] = [String(meses)];
  let w = `(COALESCE(fecha, visto_primera::date) < (CURRENT_DATE - ($1 || ' months')::interval))`;
  if (opciones.companyId) { ps.push(opciones.companyId); w += ` AND company_id=$${ps.length}`; }

  const r = await query(`DELETE FROM sat_buzon WHERE ${w}`, ps);
  return r.rowCount || 0;
}

/** Qué hay guardado, para el contador del Panel fiscal y la pantalla de arriba. */
export async function resumenGuardado(companyId: string) {
  const r = (await query<any>(
    `SELECT clase,
            count(*)::int                                   AS total,
            count(*) FILTER (WHERE NOT leido)::int          AS sin_leer,
            count(*) FILTER (WHERE documento IS NOT NULL)::int AS con_documento,
            min(fecha)                                      AS mas_antiguo,
            max(fecha)                                      AS mas_reciente
       FROM sat_buzon WHERE company_id=$1 GROUP BY clase`, [companyId])).rows;

  const vacio = { total: 0, sinLeer: 0, conDocumento: 0, masAntiguo: null, masReciente: null };
  const out: Record<string, typeof vacio> = {
    comunicado: { ...vacio }, notificacion: { ...vacio }, requerimiento: { ...vacio },
  };
  for (const x of r) {
    out[x.clase] = {
      total: x.total, sinLeer: x.sin_leer, conDocumento: x.con_documento,
      masAntiguo: x.mas_antiguo, masReciente: x.mas_reciente,
    };
  }
  return out;
}
