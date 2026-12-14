/**
 * QUÉ CUENTA DE GASTO LE TOCA A ESTA FACTURA — la sugerencia que aprende sola.
 *
 * En «Documentos por contabilizar» cada factura recibida necesita DOS cuentas:
 * la del proveedor y la del gasto (o del inventario, o del activo). La primera
 * es casi mecánica —un proveedor, una subcuenta—; la segunda es la que de verdad
 * cuesta, porque hay que mirar de qué es el gasto, y se repite factura tras
 * factura con el mismo proveedor.
 *
 * ── DE DÓNDE SALE LA SUGERENCIA ───────────────────────────────────────────
 * De lo que esta empresa ya decidió. Para cada RFC se mira qué cuenta de gasto
 * se le puso en sus facturas anteriores y se propone la MÁS USADA; a igualdad
 * de veces, la MÁS RECIENTE, porque un cambio de criterio es más nuevo que el
 * criterio viejo.
 *
 * Eso es todo el aprendizaje, y es a propósito que no sea más: cada vez que
 * alguien asigna una cuenta, la siguiente factura de ese proveedor ya la trae
 * propuesta. No hay modelo que entrenar ni nada que se desincronice.
 *
 * ── LO QUE ESTE MOTOR NO HACE, Y POR QUÉ ──────────────────────────────────
 * NO ASIGNA NADA. Devuelve propuestas con su evidencia —cuántas veces, desde
 * cuándo— y quien mira decide. Una cuenta de gasto puesta sola y en silencio
 * acaba en la declaración: el día que el proveedor cambia de giro, la sugerencia
 * sigue siendo la de antes y nadie se entera.
 *
 * NO ARRASTRA LA CUENTA DEL RENGLÓN ANTERIOR. Es la tentación obvia cuando una
 * factura no tiene historia, y es justo lo que mete gastos de un proveedor en la
 * cuenta de otro. Sin historia no hay sugerencia, y se dice.
 */
import { query } from '../../config/database';

export interface Sugerencia {
  rfc: string;
  /** El código tal cual está en el catálogo. */
  codigo: string;
  nombre: string;
  /** En cuántas facturas de ESE RFC se usó. Es la fuerza de la propuesta. */
  veces: number;
  /** La última vez que se usó, AAAA-MM-DD. */
  ultima: string | null;
  /** Cuántas cuentas DISTINTAS se le han puesto a este RFC. Más de una = ojo. */
  distintas: number;
}

/**
 * Las cuentas de gasto que esta empresa ya usó, por RFC de proveedor.
 *
 * Se devuelve el mapa entero en vez de una consulta por factura: la pantalla
 * pinta cincuenta renglones de golpe y cincuenta idas y vueltas al servidor
 * para leer la misma tabla no se justifican.
 */
export async function sugerenciasCuentaGasto(companyId: string): Promise<Record<string, Sugerencia>> {
  const r = await query<any>(
    `SELECT DISTINCT ON (x.rfc_emisor)
            x.rfc_emisor,
            x.cuenta_contable_2 AS codigo,
            x.veces,
            TO_CHAR(x.ultima, 'YYYY-MM-DD') AS ultima,
            x.distintas,
            a.nombre
       FROM (
         SELECT rfc_emisor, cuenta_contable_2,
                count(*)::int AS veces,
                max(fecha_emision) AS ultima,
                count(*) OVER (PARTITION BY rfc_emisor)::int AS distintas
           FROM cfdi_recibidos
          WHERE company_id = $1
            AND direccion = 'recibidos'
            AND cuenta_contable_2 IS NOT NULL
            AND cuenta_contable_2 <> ''
          GROUP BY rfc_emisor, cuenta_contable_2
       ) x
       LEFT JOIN accounting_accounts a
              ON a.company_id = $1 AND a.codigo = x.cuenta_contable_2
      ORDER BY x.rfc_emisor, x.veces DESC, x.ultima DESC`,
    [companyId]);

  const mapa: Record<string, Sugerencia> = {};
  for (const f of r.rows) {
    mapa[f.rfc_emisor] = {
      rfc: f.rfc_emisor,
      codigo: f.codigo,
      /* Sin nombre = el código quedó apuntando a una cuenta que ya no está. Se
       * dice en vez de callarlo: proponer una cuenta inexistente haría que el
       * clic de «usar» fallara sin explicación. */
      nombre: f.nombre || '',
      veces: Number(f.veces) || 0,
      ultima: f.ultima || null,
      distintas: Number(f.distintas) || 1,
    };
  }
  return mapa;
}

export interface ResultadoAplicar {
  aplicadas: number;
  /** Las que no tenían historia de la que aprender. */
  sinHistoria: number;
  /** Las que la tenían, pero apunta a una cuenta que ya no está en el catálogo. */
  cuentaPerdida: number;
}

/**
 * Pone la sugerencia en los documentos que NO tienen cuenta de gasto.
 *
 * SÓLO EN LOS VACÍOS. Pisar una cuenta puesta a mano con la estadística sería
 * deshacer una decisión que alguien ya tomó, que es lo contrario de ayudar: el
 * caso en que una persona se aparta del histórico es justamente el que hay que
 * respetar.
 */
export async function aplicarSugerenciasCuentaGasto(
  companyId: string, ids: string[],
): Promise<ResultadoAplicar> {
  const limpios = Array.from(new Set((ids || []).map(String).filter(Boolean)));
  if (!limpios.length) return { aplicadas: 0, sinHistoria: 0, cuentaPerdida: 0 };

  const docs = (await query<any>(
    `SELECT id, rfc_emisor FROM cfdi_recibidos
      WHERE company_id=$1 AND id = ANY($2::uuid[]) AND direccion='recibidos'
        AND (cuenta_contable_2 IS NULL OR cuenta_contable_2 = '')`,
    [companyId, limpios])).rows;

  const sug = await sugerenciasCuentaGasto(companyId);

  let aplicadas = 0, sinHistoria = 0, cuentaPerdida = 0;
  for (const d of docs) {
    const s = sug[d.rfc_emisor];
    if (!s) { sinHistoria++; continue; }
    if (!s.nombre) { cuentaPerdida++; continue; }
    const r = await query(
      `UPDATE cfdi_recibidos SET cuenta_contable_2 = $3
        WHERE id=$1 AND company_id=$2 AND (cuenta_contable_2 IS NULL OR cuenta_contable_2 = '')`,
      [d.id, companyId, s.codigo]);
    if (r.rowCount) aplicadas++;
  }
  return { aplicadas, sinHistoria, cuentaPerdida };
}
