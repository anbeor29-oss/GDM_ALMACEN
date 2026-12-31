/**
 * LO PAGADO A UNA FACTURA — una sola definición para todo NEXO.
 *
 * Un pago puede liquidar varias facturas. El desglose vive en
 * `payment_invoices` (cuánto abona el pago a cada una) y `payments.invoice_id`
 * apunta sólo a la PRIMERA, por compatibilidad (migración 2026-08-04b).
 *
 * Sumar `payments.payment_amount WHERE invoice_id = X`, como hacían los pagos,
 * las notas de crédito y la lista de facturas, daba tres errores a la vez:
 *   · la segunda y las demás facturas del pago no veían ese pago;
 *   · la primera se llevaba el importe COMPLETO del pago, no su parte;
 *   · al cancelar el complemento, sólo la primera se recalculaba, y las demás
 *     se quedaban «pagadas» con un complemento que ya no existe.
 *
 * Regla: si el pago tiene desglose, vale el renglón de ESA factura; si no lo
 * tiene (pagos anteriores a la tabla), vale invoice_id con el importe completo.
 * Sólo cuentan los pagos vigentes (no cancelados ni borrados).
 *
 * `factura` es la expresión SQL del id de la factura: `$1` o `i.id`.
 */
/* Dos sumas en vez de un OR: así cada una entra por su índice
 * (payment_invoices.invoice_id y payments.invoice_id). Con un OR, el planeador
 * recorría la tabla de pagos completa por cada factura de la lista. */
const VIGENTE = `p.deleted_at IS NULL AND COALESCE(p.document_status, '') <> 'CANCELLED'`;
const SIN_DESGLOSE = `NOT EXISTS (SELECT 1 FROM payment_invoices x WHERE x.payment_id = p.id)`;

export function sqlPagadoDeFactura(factura: string): string {
  return `(COALESCE((
      SELECT SUM(pi.monto)
        FROM payment_invoices pi
        JOIN payments p ON p.id = pi.payment_id
       WHERE pi.invoice_id = ${factura} AND ${VIGENTE}
    ), 0) + COALESCE((
      SELECT SUM(p.payment_amount)
        FROM payments p
       WHERE p.invoice_id = ${factura} AND ${VIGENTE} AND ${SIN_DESGLOSE}
    ), 0))`;
}

/** Cuántos pagos vigentes tiene la factura (para NumParcialidad). */
export function sqlPagosDeFactura(factura: string): string {
  return `((
      SELECT COUNT(*)
        FROM payment_invoices pi
        JOIN payments p ON p.id = pi.payment_id
       WHERE pi.invoice_id = ${factura} AND ${VIGENTE}
    ) + (
      SELECT COUNT(*)
        FROM payments p
       WHERE p.invoice_id = ${factura} AND ${VIGENTE} AND ${SIN_DESGLOSE}
    ))`;
}
