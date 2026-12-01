/**
 * conciliar-cobro — el cobro de una factura de servicios, venga de donde venga.
 *
 * EL PROBLEMA QUE RESUELVE
 * El cargo mensual (`facturacion_mensual`) guarda su propia COPIA de lo
 * cobrado: `cobrado_mxn`, la fecha, la forma y el complemento de pago. Esa
 * copia la mantenían únicamente los botones de la pantalla de súper admin. Si
 * el cobro se capturaba en Tesorería, o el complemento se timbraba desde
 * Facturas —que es lo normal cuando ya se está ahí—, el cargo no se enteraba y
 * la lista seguía diciendo «Sin cobrar» una factura que ya estaba pagada y
 * amparada ante el SAT.
 *
 * LA REGLA
 * El dinero entra UNA vez, y el renglón de `payments` es la constancia. Este
 * módulo lleva esa constancia al cargo. No inventa cobros: si no hay pagos, no
 * toca nada.
 *
 * POR QUÉ VIVE SOLO EN SU ARCHIVO
 * Para que `payments` pueda llamarlo sin ciclo: facturación ya importa a pagos
 * para timbrar complementos, así que la vuelta —pagos importando facturación—
 * cerraría el círculo. Aquí sólo entran la base y la bitácora.
 */

import { query } from '../../config/database';
import logger from '../../middleware/logger';

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Lo cobrado de UNA factura, leído de sus pagos vigentes.
 *
 * Suma por `payment_invoices` —el desglose de a qué factura va cada peso de un
 * pago que cubre varias— y cae a `payments.payment_amount` para los pagos
 * viejos, de cuando ese desglose no existía. Sin esa caída, un cobro anterior
 * a la tabla se contaría como cero.
 */
const SQL_COBRO = `
  SELECT COALESCE(SUM(COALESCE(pi.monto, p.payment_amount)), 0)  AS monto,
         TO_CHAR(MAX(p.payment_date), 'YYYY-MM-DD')              AS fecha
    FROM payments p
    LEFT JOIN payment_invoices pi
           ON pi.payment_id = p.id AND pi.invoice_id = $1
   WHERE p.deleted_at IS NULL
     AND COALESCE(p.document_status, '') <> 'CANCELLED'
     AND (pi.invoice_id = $1 OR p.invoice_id = $1)`;

/** El último complemento TIMBRADO (con UUID) de esa factura. */
const SQL_REP = `
  SELECT p.id, p.uuid, p.payment_form,
         COALESCE(p.serie, 'P') || '-' || LPAD(p.folio::text, 6, '0') AS folio
    FROM payments p
    LEFT JOIN payment_invoices pi
           ON pi.payment_id = p.id AND pi.invoice_id = $1
   WHERE p.deleted_at IS NULL
     AND COALESCE(p.document_status, '') <> 'CANCELLED'
     AND p.uuid IS NOT NULL
     AND (pi.invoice_id = $1 OR p.invoice_id = $1)
   ORDER BY p.payment_date DESC, p.created_at DESC
   LIMIT 1`;

/**
 * Pone al día el cargo mensual de las facturas que se acaban de pagar.
 *
 * Es idempotente: vuelve a calcular desde los pagos vigentes, así que correrla
 * dos veces da lo mismo. No baja lo ya cobrado —usa el mayor entre la copia y
 * los pagos—: si alguien marcó el cargo como pagado a mano sin registrar el
 * pago, ese dato sigue siendo el único que hay y borrarlo sería perder algo
 * que nadie puede recuperar.
 *
 * NUNCA LANZA. La llama quien acaba de timbrar un complemento de pago ante el
 * SAT: ese comprobante ya existe, y un tropiezo poniendo al día una pantalla
 * de administración no puede deshacerlo ni tumbar la respuesta.
 */
export async function conciliarCobroDeServicios(invoiceIds: Array<string | undefined | null>): Promise<void> {
  const ids = [...new Set(invoiceIds.filter((x): x is string => !!x))];
  if (!ids.length) return;

  try {
    const cargos = await query<any>(
      `SELECT fm.id, fm.factura_id, fm.company_id, fm.status, fm.rep_id,
              COALESCE(fm.cobrado_mxn, 0) AS cobrado_mxn,
              i.total AS factura_total
         FROM facturacion_mensual fm
         JOIN invoices i ON i.id = fm.factura_id AND i.deleted_at IS NULL
        WHERE fm.factura_id = ANY($1::uuid[])`, [ids]);
    if (!cargos.rows.length) return;      // la factura no es de un cargo de servicios

    for (const fm of cargos.rows) {
      const cob = (await query<any>(SQL_COBRO, [fm.factura_id])).rows[0] || {};
      const delPago = r2(cob.monto);
      if (delPago <= 0) continue;         // sin pagos vigentes no hay nada que conciliar

      const cobrado = Math.max(r2(fm.cobrado_mxn), delPago);
      const total = r2(fm.factura_total);
      // Un centavo de tolerancia: el redondeo del CFDI no siempre da exacto.
      const cubierta = total > 0 && cobrado >= total - 0.01;
      const rep = fm.rep_id ? null : (await query<any>(SQL_REP, [fm.factura_id])).rows[0] || null;

      await query(
        `UPDATE facturacion_mensual
            SET cobrado_mxn = $2,
                pago_fecha  = COALESCE(pago_fecha, $3::date),
                pago_forma  = COALESCE(pago_forma, $4),
                rep_id      = COALESCE(rep_id, $5),
                rep_folio   = COALESCE(rep_folio, $6),
                rep_uuid    = COALESCE(rep_uuid, $7),
                status      = CASE WHEN $8 THEN 'PAGADO' ELSE status END,
                pagado_at   = CASE WHEN $8 THEN COALESCE(pagado_at, NOW()) ELSE pagado_at END
          WHERE id = $1`,
        [fm.id, cobrado, cob.fecha || null, rep?.payment_form || null,
         rep?.id || null, rep?.folio || null, rep?.uuid || null, cubierta]);

      /* Pagar levanta la suspensión, igual que al marcarlo pagado a mano: el
       * cliente que ya puso el dinero no se queda fuera del sistema. */
      if (cubierta) {
        await query(
          `UPDATE companies SET servicio_suspendido = FALSE, updated_at = NOW()
            WHERE id = $1 AND servicio_suspendido = TRUE`, [fm.company_id]);
      }
      logger.info(
        `[facturacion] cargo ${fm.id} conciliado desde los pagos: ${cobrado} de ${total}` +
        `${cubierta ? ' → PAGADO' : ' (parcial)'}${rep ? ` · complemento ${rep.folio}` : ''}`);
    }
  } catch (e: any) {
    logger.warn(`[facturacion] no se pudo conciliar el cobro de servicios: ${e?.message}`);
  }
}
