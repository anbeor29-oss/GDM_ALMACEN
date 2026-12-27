/**
 * isn.service — las tasas del impuesto sobre nómina y quién las usa.
 *
 * La cuenta vive en `isn.ts`, sin base de datos. Aquí se guardan las tasas, se
 * elige la vigente a la fecha de pago y se arma lo que enseña la pantalla.
 */
import { query } from '../../config/database';
import { HOY_MX } from '../../utils/fecha-mx';
import { ValidationError, NotFoundError } from '../../middleware/errorHandler';
import { conceptosConCuenta } from './conceptos-cuenta.service';
import {
  ESTADOS_MX, EXCLUIBLES, ReciboParaIsn, ResultadoIsn, TasaIsn,
  calcularIsn, leerEstado, leerExcluye, leerTasa, nombreEstado,
} from './isn';

/** AAAA-MM-DD que además exista: el 31 de febrero no es una vigencia. */
function leerDesde(v: unknown): string {
  const s = String(v ?? '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) {
    const f = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (f.getUTCFullYear() === +m[1] && f.getUTCMonth() === +m[2] - 1 && f.getUTCDate() === +m[3]
        && +m[1] >= 2000 && +m[1] <= 2100) return s;
  }
  throw new ValidationError('Captura desde qué fecha aplica la tasa (DD/MM/AAAA).');
}

/** La tasa de cada estado que está vigente en una fecha, y cuántas hay en total. */
export async function vigentesEn(
  companyId: string, fecha: string,
): Promise<{ vigentes: TasaIsn[]; capturadas: number }> {
  const r = await query<any>(
    `SELECT DISTINCT ON (estado)
            estado, tasa::text AS tasa, TO_CHAR(desde, 'YYYY-MM-DD') AS desde, excluye
       FROM nomina_isn_tasas
      WHERE company_id = $1 AND desde <= $2::date
      ORDER BY estado, desde DESC`,
    [companyId, fecha]);
  if (r.rows.length > 0) return { vigentes: r.rows, capturadas: r.rows.length };
  /* Sólo cuando no hay ninguna vigente hace falta saber si es que no se han
   * capturado o si empiezan después: el aviso es distinto. */
  const t = await query<any>(
    `SELECT COUNT(*)::int AS n FROM nomina_isn_tasas WHERE company_id = $1`, [companyId]);
  return { vigentes: [], capturadas: Number(t.rows[0]?.n) || 0 };
}

/** El impuesto de un juego de recibos, con las tasas vigentes a su fecha de pago. */
export async function deRecibos(
  companyId: string, fechaPago: string, recibos: ReciboParaIsn[],
): Promise<ResultadoIsn> {
  const { vigentes, capturadas } = await vigentesEn(companyId, fechaPago);
  return calcularIsn(recibos, vigentes, { capturadas, fechaPago });
}

/** Todo lo que necesita la tarjeta de Parámetros. */
export async function obtener(companyId: string) {
  const [tasas, personal, conceptos] = await Promise.all([
    query<any>(
      `SELECT id, estado, tasa::text AS tasa, TO_CHAR(desde, 'YYYY-MM-DD') AS desde, excluye,
              /* La que rige HOY: la de fecha más reciente que ya empezó. */
              id = (SELECT v.id FROM nomina_isn_tasas v
                     WHERE v.company_id = t.company_id AND v.estado = t.estado
                       AND v.desde <= ${HOY_MX}
                     ORDER BY v.desde DESC LIMIT 1) AS vigente
         FROM nomina_isn_tasas t
        WHERE company_id = $1
        ORDER BY estado, desde DESC`,
      [companyId]),
    query<any>(
      `SELECT NULLIF(TRIM(entidad_federativa), '') AS estado, COUNT(*)::int AS trabajadores
         FROM nomina_empleados
        WHERE company_id = $1 AND deleted_at IS NULL AND activo
        GROUP BY 1`,
      [companyId]),
    conceptosConCuenta(companyId),
  ]);

  const porEstado = new Map<string, number>();
  let sinEstado = 0;
  for (const p of personal.rows) {
    if (p.estado) porEstado.set(p.estado, Number(p.trabajadores));
    else sinEstado = Number(p.trabajadores);
  }
  const conTasa = new Set(tasas.rows.map((t: any) => t.estado));
  const cuentaDe = (clave: string) =>
    conceptos.find((c: any) => c.grupo === 'PROVISION' && c.clave === clave)?.cuenta || null;

  return {
    estados: ESTADOS_MX,
    conceptos: EXCLUIBLES,
    tasas: tasas.rows
      .map((t: any) => ({
        id: t.id, estado: t.estado, nombre: nombreEstado(t.estado),
        tasa: t.tasa, desde: t.desde, excluye: t.excluye || [],
        vigente: t.vigente === true,
        trabajadores: porEstado.get(t.estado) || 0,
      }))
      .sort((a: any, b: any) => a.nombre.localeCompare(b.nombre, 'es') || b.desde.localeCompare(a.desde)),
    /* Estados donde hay gente y no hay tasa: la nómina de esas personas saldría
     * sin su impuesto. */
    sinTasa: [...porEstado.entries()]
      .filter(([e]) => !conTasa.has(e))
      .map(([estado, trabajadores]) => ({ estado, nombre: nombreEstado(estado), trabajadores }))
      .sort((a, b) => b.trabajadores - a.trabajadores || a.nombre.localeCompare(b.nombre, 'es')),
    sinEstado,
    cuentas: { gasto: cuentaDe('ISN_G'), pasivo: cuentaDe('ISN_P') },
  };
}

/**
 * Guarda la tasa de un estado desde una fecha.
 *
 * El mismo estado con la misma fecha se CORRIGE; con otra fecha se agrega, y la
 * anterior sigue rigiendo las nóminas que se pagaron antes.
 */
export async function guardar(companyId: string, d: any, userId?: string) {
  const estado = leerEstado(d?.estado);
  const tasa = leerTasa(d?.tasa);
  const desde = leerDesde(d?.desde);
  const excluye = leerExcluye(d?.excluye);
  await query(
    `INSERT INTO nomina_isn_tasas (company_id, estado, tasa, desde, excluye, created_by)
     VALUES ($1, $2, $3::numeric, $4::date, $5::text[], $6)
     ON CONFLICT (company_id, estado, desde)
       DO UPDATE SET tasa = EXCLUDED.tasa, excluye = EXCLUDED.excluye, updated_at = NOW()`,
    [companyId, estado, tasa, desde, excluye, userId || null]);
  return obtener(companyId);
}

export async function quitar(companyId: string, id: string) {
  if (!/^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(String(id))) {
    throw new NotFoundError('Esa tasa ya no existe.');
  }
  const r = await query(
    `DELETE FROM nomina_isn_tasas WHERE id = $1 AND company_id = $2`, [id, companyId]);
  if ((r.rowCount || 0) === 0) throw new NotFoundError('Esa tasa ya no existe.');
  return obtener(companyId);
}
