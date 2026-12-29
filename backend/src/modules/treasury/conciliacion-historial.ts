/**
 * conciliacion-historial — la auditoría de cada conciliación (espec. V1.2 §8).
 *
 * Cada vez que un movimiento del banco se amarra a una partida del libro (o se
 * desamarra) queda un renglón con: método, VERSIÓN DEL ALGORITMO, criterios con
 * que se decidió, fecha/importe/RFC de los dos lados, usuario y hora. Así una
 * conciliación de hace un año se explica con las reglas de SU momento, no con las
 * de hoy. Deshacer no borra: agrega un DESHACER que apunta a lo que deshizo.
 *
 * ── HISTORIA DEL ALGORITMO (subir la versión cada vez que cambie una regla) ──
 *  1.0  importe ±10¢ y fecha más cercana dentro del periodo del estado.
 *  1.1  (16/12/2026) regla de seguridad del RFC: si los dos lados traen RFC y no
 *       coinciden, el candidato se descarta.
 *  1.2  (29/12/2026) se registra método/versión/criterios; ventana de 45 días.
 */
import { query } from '../../config/database';
import logger from '../../middleware/logger';

export const ALGORITMO_COTEJO = 'cotejo-libro 1.2';

export const CRITERIOS_COTEJO = {
  toleranciaPesos: 0.10,
  exactoPesos: 0.005,
  ventanaDias: 45,
  rfc: 'si ambos lados traen RFC y difieren, se descarta; si falta en uno, no se exige',
  desempate: 'menor diferencia de importe y luego fecha más cercana',
} as const;

export type MetodoConcil = 'AUTO_EXACTO' | 'AUTO_TOLERANCIA' | 'MANUAL' | 'REGISTRO_ASISTIDO';

/** Exacto si la diferencia es de medio centavo o menos; si no, por tolerancia. */
export function metodoPorDiferencia(diff: number): MetodoConcil {
  return Math.abs(diff) <= CRITERIOS_COTEJO.exactoPesos ? 'AUTO_EXACTO' : 'AUTO_TOLERANCIA';
}

export interface RenglonHistorial {
  companyId: string;
  cuentaId?: string | null;
  movimientoId?: string | null;
  accion: 'CONCILIAR' | 'DESHACER' | 'REGISTRAR' | 'DESREGISTRAR' | 'VOLTEAR_LADO' | 'CONFIRMAR_LADO';
  metodo?: MetodoConcil | null;
  algoritmo?: string | null;
  criterios?: any;
  grupoId?: string | null;
  lineId?: string | null;
  entryId?: string | null;
  bancoFecha?: string | Date | null;
  bancoImporte?: number | null;
  libroFecha?: string | Date | null;
  libroImporte?: number | null;
  rfcBanco?: string | null;
  rfcLibro?: string | null;
  usuarioId?: string | null;
}

/* pg entrega un DATE como Date de JS a medianoche LOCAL: String(Date) da
 * «Wed Dec 09 2026…» y .slice(0,10) lo vuelve basura (ERRORES #224). Se toman
 * las partes locales del Date; un texto se usa tal cual. */
export function aFechaYmd(v: unknown): string | null {
  if (v == null || v === '') return null;
  if (v instanceof Date) {
    if (isNaN(v.getTime())) return null;
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  }
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v));
  return m ? m[1] : null;
}

const rfc = (r?: string | null) => {
  const t = String(r || '').trim().toUpperCase();
  return t ? t.slice(0, 13) : null;
};

/**
 * Agrega un renglón al historial. Para DESHACER, busca solo la última
 * conciliación viva del movimiento y la referencia.
 *
 * Si la tabla todavía no existe (migración 2027-01-01g pendiente) avisa en el log
 * y deja seguir: el cotejo no debe pararse por eso. Cualquier otro error sí truena.
 */
export async function registrarHistorial(h: RenglonHistorial): Promise<number | null> {
  try {
    let revierte: number | null = null;
    if (h.accion === 'DESHACER' || h.accion === 'DESREGISTRAR') {
      const r = await query<any>(
        `SELECT id FROM bancos_conciliacion_historial
          WHERE company_id=$1 AND movimiento_id=$2 AND accion IN ('CONCILIAR','REGISTRAR')
            AND NOT EXISTS (SELECT 1 FROM bancos_conciliacion_historial d WHERE d.revierte_id = bancos_conciliacion_historial.id)
          ORDER BY id DESC LIMIT 1`, [h.companyId, h.movimientoId]);
      revierte = r.rows?.[0]?.id ?? null;
    }
    const r = await query<any>(
      `INSERT INTO bancos_conciliacion_historial
         (company_id, cuenta_id, movimiento_id, accion, metodo, algoritmo, criterios, grupo_id, line_id, entry_id,
          banco_fecha, banco_importe, libro_fecha, libro_importe, rfc_banco, rfc_libro, revierte_id, usuario_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::date,$12,$13::date,$14,$15,$16,$17,$18)
       RETURNING id`,
      [h.companyId, h.cuentaId ?? null, h.movimientoId ?? null, h.accion, h.metodo ?? null, h.algoritmo ?? null,
        h.criterios ? JSON.stringify(h.criterios) : null, h.grupoId ?? null, h.lineId ?? null, h.entryId ?? null,
        aFechaYmd(h.bancoFecha), h.bancoImporte ?? null,
        aFechaYmd(h.libroFecha), h.libroImporte ?? null,
        rfc(h.rfcBanco), rfc(h.rfcLibro), revierte, h.usuarioId ?? null]);
    return r.rows?.[0]?.id ?? null;
  } catch (e: any) {
    if (e?.code === '42P01') {
      logger.warn('[conciliacion] falta la tabla bancos_conciliacion_historial (migración 2027-01-01g): no se registró la auditoría');
      return null;
    }
    throw e;
  }
}

/** El historial de un movimiento, del más reciente al más viejo. */
export async function historialDeMovimiento(companyId: string, movId: string) {
  const r = await query<any>(
    `SELECT h.id, h.accion, h.metodo, h.algoritmo, h.criterios,
            TO_CHAR(h.banco_fecha,'YYYY-MM-DD') AS banco_fecha, h.banco_importe::float AS banco_importe,
            TO_CHAR(h.libro_fecha,'YYYY-MM-DD') AS libro_fecha, h.libro_importe::float AS libro_importe,
            h.rfc_banco, h.rfc_libro, h.revierte_id, h.grupo_id,
            TO_CHAR(h.created_at AT TIME ZONE 'America/Mexico_City','YYYY-MM-DD HH24:MI') AS cuando,
            NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), '') AS usuario
       FROM bancos_conciliacion_historial h
       LEFT JOIN users u ON u.id = h.usuario_id
      WHERE h.company_id=$1 AND h.movimiento_id=$2
      ORDER BY h.id DESC LIMIT 50`, [companyId, movId]);
  return r.rows;
}
