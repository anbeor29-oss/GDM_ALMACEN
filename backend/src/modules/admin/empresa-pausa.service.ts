/**
 * PAUSAR UNA EMPRESA QUE SE FUE.
 *
 * Cuando un cliente nos abandona no se le borra: se le PAUSA. Se detienen los
 * cobros y los trabajos de fondo —el SAT, la auditoría, la depreciación, los
 * correos—, pero sus datos siguen enteros por si vuelve, y porque el SAT puede
 * preguntar por ellos cinco años (CFF 30).
 *
 * A los dos años se puede proceder a la baja definitiva. Esa última parte NO
 * la hace sola una tarea programada: ver `candidatasABaja` abajo.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * POR QUÉ EL FILTRO VIVE AQUÍ Y NO REPARTIDO
 *
 * Más de treinta consultas de este backend recorren `companies`, y cada una
 * filtra a su manera: unas por `is_active`, otras por `deleted_at`, y la
 * auditoría por nada. Si cada una se parchea por su cuenta, dentro de seis
 * meses alguien añade la trigésimo primera sin el filtro y una empresa pausada
 * vuelve a recibir correos del SAT —que es exactamente lo que no debe pasar—.
 *
 * Por eso el criterio está escrito UNA vez, en `OPERATIVA`, y hay una prueba
 * que recorre los archivos de barrido y falla si alguno lo omite.
 * ──────────────────────────────────────────────────────────────────────────
 */
import { query } from '../../config/database';
import { ValidationError } from '../../middleware/errorHandler';

/**
 * El criterio de «esta empresa trabaja», en un solo sitio.
 *
 * Se pega dentro de un WHERE. El alias se pasa como argumento porque unas
 * consultas usan `companies c` y otras `companies` a secas.
 *
 *     WHERE ${OPERATIVA('c')} AND ...
 */
export function OPERATIVA(alias = 'c'): string {
  const a = alias ? `${alias}.` : '';
  return `${a}deleted_at IS NULL AND ${a}pausada_at IS NULL`;
}

/** Cuántos meses se conserva una empresa pausada antes de poder darla de baja. */
export const MESES_CONSERVACION = 24;

/**
 * Pone una empresa en pausa.
 *
 * NO toca `servicio_suspendido`: ése es el de impago y lo maneja el cobrador
 * solo —al entrar un pago lo quita—. Si se usara el mismo campo, un abono
 * perdido o una conciliación automática reactivarían a un cliente que se fue.
 */
export async function pausarEmpresa(
  companyId: string, motivo: string, superAdminId?: string | null,
) {
  const razon = String(motivo || '').trim();
  /* El motivo es obligatorio a propósito. Dentro de dos años, cuando haya que
   * decidir si se borra, «pausada» a secas no dice si se fue, si quebró o si
   * fue un error. */
  if (razon.length < 3) {
    throw new ValidationError(
      'Escribe por qué se pausa esta empresa. En dos años, cuando toque decidir '
      + 'si se borra, nadie se va a acordar.');
  }

  const r = await query<any>(
    `UPDATE companies
        SET pausada_at = NOW(), pausada_motivo = $2, pausada_por = $3, updated_at = NOW()
      WHERE id = $1 AND deleted_at IS NULL AND pausada_at IS NULL
      RETURNING rfc, business_name, pausada_at`,
    [companyId, razon, superAdminId || null]);

  if (!r.rowCount) {
    /* Puede ser que ya estuviera pausada o que esté dada de baja. Se mira, en
     * vez de contestar un «no se pudo» que no dice nada. */
    const q = await query<any>(
      'SELECT rfc, pausada_at, deleted_at FROM companies WHERE id = $1', [companyId]);
    const e = q.rows[0];
    if (!e) throw new ValidationError('Esa empresa no existe.');
    if (e.deleted_at) throw new ValidationError(`${e.rfc} ya está dada de baja.`);
    return { ok: false, motivo: `${e.rfc} ya estaba en pausa desde ${fecha(e.pausada_at)}.` };
  }

  const e = r.rows[0];
  return {
    ok: true, rfc: e.rfc, nombre: e.business_name,
    pausadaDesde: fecha(e.pausada_at),
    /* Se dice lo que acaba de pasar, no un «listo». Pausar para los cobros y
     * los avisos del SAT: quien lo hace tiene que ver las dos cosas. */
    efecto: 'Se detienen los trabajos de fondo (SAT, auditoría, depreciación, '
      + 'correos) y deja de facturarse. Sus datos quedan enteros.',
  };
}

/** La vuelve a poner a trabajar. Si el cliente regresa, no hay que rehacer nada. */
export async function reanudarEmpresa(companyId: string) {
  const r = await query<any>(
    `UPDATE companies
        SET pausada_at = NULL, pausada_motivo = NULL, pausada_por = NULL, updated_at = NOW()
      WHERE id = $1 AND deleted_at IS NULL AND pausada_at IS NOT NULL
      RETURNING rfc, business_name`,
    [companyId]);

  if (!r.rowCount) {
    const q = await query<any>('SELECT rfc, deleted_at FROM companies WHERE id = $1', [companyId]);
    if (!q.rows[0]) throw new ValidationError('Esa empresa no existe.');
    if (q.rows[0].deleted_at) {
      throw new ValidationError(
        `${q.rows[0].rfc} está dada de baja definitiva, no en pausa. Eso no se deshace desde aquí.`);
    }
    return { ok: false, motivo: `${q.rows[0].rfc} no estaba en pausa.` };
  }
  return { ok: true, rfc: r.rows[0].rfc, nombre: r.rows[0].business_name };
}

/** Las que están en pausa, con cuánto llevan. */
export async function empresasPausadas() {
  const r = await query<any>(
    `SELECT c.id, c.rfc, c.business_name, c.pausada_at, c.pausada_motivo,
            u.first_name || ' ' || u.last_name AS pausada_por_nombre,
            EXTRACT(YEAR  FROM AGE(NOW(), c.pausada_at)) * 12
          + EXTRACT(MONTH FROM AGE(NOW(), c.pausada_at)) AS meses
       FROM companies c
       LEFT JOIN users u ON u.id = c.pausada_por
      WHERE c.pausada_at IS NOT NULL AND c.deleted_at IS NULL
      ORDER BY c.pausada_at`);

  return r.rows.map((e: any) => ({
    id: e.id, rfc: e.rfc, nombre: e.business_name,
    desde: fecha(e.pausada_at), motivo: e.pausada_motivo,
    porNombre: (e.pausada_por_nombre || '').trim() || null,
    meses: Number(e.meses) || 0,
    /* `cumplida` NO significa «bórrala»: significa que ya se puede decidir.
     * La decisión es de una persona, ver abajo. */
    cumplida: Number(e.meses) >= MESES_CONSERVACION,
  }));
}

/**
 * Las que ya cumplieron los dos años.
 *
 * ESTO NO BORRA NADA, Y NO ES UN DESCUIDO.
 *
 * Una tarea programada que borre empresas enteras es lo más peligroso que se
 * puede poner en un sistema contable: basta un error en la fecha, un reloj mal
 * puesto o una pausa hecha por equivocación para perder años de contabilidad
 * de un cliente que quizá sólo estaba de baja temporal. Y el SAT puede pedir
 * esa información hasta cinco años después (CFF 30), mientras que aquí se
 * esperan dos.
 *
 * Así que se avisa, y la baja la ejecuta una persona que lo mira. Es lo que
 * significa «proceder a darlos de baja»: se procede, no sucede solo.
 */
export async function candidatasABaja() {
  const todas = await empresasPausadas();
  return {
    mesesConservacion: MESES_CONSERVACION,
    total: todas.filter((e) => e.cumplida).length,
    empresas: todas.filter((e) => e.cumplida),
    nota: 'Estas ya cumplieron el plazo. La baja definitiva NO se hace sola: '
      + 'revísalas y dales de baja una a una desde el botón de eliminar.',
  };
}

/** DD/MM/AAAA, sin pasar por zonas horarias. */
function fecha(v: any): string | null {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return null;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
}
