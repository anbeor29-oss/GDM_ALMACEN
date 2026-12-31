/**
 * estatus-por-pagos — facturas que se quedaron «pagadas» con un complemento de
 * pago CANCELADO, y su arreglo.
 *
 * ── POR QUÉ EXISTE ──
 * Hasta el 31/12/2026, cancelar un complemento de pago sólo recalculaba la
 * PRIMERA factura del pago (payments.invoice_id). Si el complemento cubría
 * varias, las demás se quedaban en PAID aunque su único pago ya no existiera.
 * (Caso real: el complemento P-000012 se canceló y la F-000321 siguió pagada.)
 * El arreglo del código evita que vuelva a pasar; este script pone al día las
 * facturas que ya quedaron mal.
 *
 * ── QUÉ REVISA ──
 *   1. Facturas ligadas a un complemento CANCELADO cuyo estatus no es el que
 *      dan sus pagos y notas de crédito vigentes.
 *   2. Complementos que en NEXO siguen vigentes pero que el SAT ya reporta
 *      cancelados (bóveda de XML). Ésos se cancelaron FUERA de NEXO: el script
 *      no los toca; se cancelan con «Cancelar sólo en el sistema» en la
 *      pantalla de pagos, y eso recalcula sus facturas.
 *
 * ── NO TOCA NADA SIN --aplicar ──
 *
 * USO (Web Shell de Render, ya dentro de backend/; requiere dist/ compilado):
 *   node scripts/estatus-por-pagos.js RAHJ9010072V9            (sólo lista)
 *   node scripts/estatus-por-pagos.js RAHJ9010072V9 --aplicar  (corrige)
 * El RFC puede ser el de la empresa que factura o el del cliente.
 */

const path = require('path');
const { Pool } = require('pg');

let sqlPagadoDeFactura;
try {
  ({ sqlPagadoDeFactura } = require(path.join(__dirname, '..', 'dist', 'modules', 'payments', 'pagado-de-factura')));
} catch (e) {
  console.error('\nNo encontré dist/: compila primero (npm run build) y vuelve a correrlo.\n');
  process.exit(1);
}

const RFC = (process.argv[2] || '').toUpperCase().trim();
const APLICAR = process.argv.includes('--aplicar');
if (!RFC || RFC.startsWith('--')) {
  console.error('\nUso: node scripts/estatus-por-pagos.js <RFC> [--aplicar]\n');
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL && process.env.DATABASE_URL.includes('localhost')
    ? false
    : { rejectUnauthorized: false },
});

const mx = (n) => Number(n).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const folio = (s, f) => `${s || ''}-${String(f || '').padStart(6, '0')}`;

/* Mismas reglas que payments.service → estatusSegunPagos. */
function estatusCalculado(total, pagado, acreditado) {
  if (pagado + acreditado >= total - 0.01) return 'PAID';
  if (pagado > 0) return 'PARTIAL_PAYMENT';
  return 'STAMPED';
}

(async () => {
  const client = await pool.connect();
  try {
    /* Facturas de la empresa con ese RFC, o del cliente con ese RFC, que
     * aparecen en al menos un complemento CANCELADO. */
    const r = await client.query(
      `SELECT i.id, i.serie, i.folio, i.status, i.total::float AS total,
              UPPER(COALESCE(i.payment_method, '')) AS metodo,
              co.rfc AS rfc_empresa, cu.rfc AS rfc_cliente, cu.business_name AS cliente,
              ${sqlPagadoDeFactura('i.id')}::float AS pagado,
              COALESCE((SELECT SUM(n.total) FROM credit_notes n
                         WHERE n.invoice_id = i.id AND n.deleted_at IS NULL
                           AND n.status <> 'CANCELLED'), 0)::float AS acreditado,
              (SELECT string_agg(DISTINCT COALESCE(p.serie,'P') || '-' || LPAD(p.folio::text, 6, '0'), ', ')
                 FROM payments p
                 LEFT JOIN payment_invoices pi ON pi.payment_id = p.id
                WHERE p.document_status = 'CANCELLED'
                  AND (pi.invoice_id = i.id OR p.invoice_id = i.id)) AS pagos_cancelados
         FROM invoices i
         JOIN companies co ON co.id = i.company_id
         JOIN customers cu ON cu.id = i.customer_id
        WHERE (UPPER(co.rfc) = $1 OR UPPER(cu.rfc) = $1)
          AND i.deleted_at IS NULL
          AND i.status NOT IN ('DRAFT', 'CANCELLED')
          AND EXISTS (
            SELECT 1 FROM payments p
              LEFT JOIN payment_invoices pi ON pi.payment_id = p.id
             WHERE p.document_status = 'CANCELLED'
               AND (pi.invoice_id = i.id OR p.invoice_id = i.id))
        ORDER BY i.serie, i.folio`,
      [RFC]
    );

    const mal = r.rows
      .filter((f) => !f.metodo.startsWith('PUE'))   // la PUE se tiene por pagada al timbrar
      .map((f) => ({ ...f, calculado: estatusCalculado(f.total, f.pagado, f.acreditado) }))
      .filter((f) => f.calculado !== f.status);

    console.log(`\nRFC ${RFC}: ${r.rows.length} factura(s) con algún complemento cancelado; ${mal.length} con el estatus equivocado.\n`);
    for (const f of mal) {
      console.log(
        `  ${folio(f.serie, f.folio)}  ${f.cliente}  total ${mx(f.total)}  pagado vigente ${mx(f.pagado)}` +
        `  NC ${mx(f.acreditado)}  ·  ${f.status} → ${f.calculado}  (cancelado: ${f.pagos_cancelados})`
      );
    }

    /* Complementos vigentes en NEXO que el SAT ya reporta cancelados. */
    const fuera = await client.query(
      `SELECT COALESCE(p.serie,'P') AS serie, p.folio, p.uuid, b.fecha_cancelacion
         FROM payments p
         JOIN companies co ON co.id = p.company_id
         JOIN customers cu ON cu.id = p.customer_id
         JOIN cfdi_recibidos b ON b.company_id = p.company_id AND UPPER(b.uuid) = UPPER(p.uuid)
        WHERE (UPPER(co.rfc) = $1 OR UPPER(cu.rfc) = $1)
          AND p.deleted_at IS NULL
          AND COALESCE(p.document_status, '') <> 'CANCELLED'
          AND b.estado_sat = 'Cancelado'`,
      [RFC]
    );
    if (fuera.rows.length) {
      console.log('\n  OJO — complementos que el SAT reporta CANCELADOS pero en NEXO siguen vigentes:');
      for (const p of fuera.rows) {
        console.log(`    ${folio(p.serie, p.folio)}  ${p.uuid}  (cancelado en el SAT ${p.fecha_cancelacion || ''})`);
      }
      console.log('  Se cancelaron fuera de NEXO. En Pagos → ese complemento → «Cancelar sólo en el sistema».');
    }

    if (!mal.length) { console.log('\nNada que corregir.\n'); return; }
    if (!APLICAR) { console.log('\nNo se cambió nada. Para corregir, vuelve a correrlo con --aplicar.\n'); return; }

    await client.query('BEGIN');
    for (const f of mal) {
      await client.query(`UPDATE invoices SET status = $1, updated_at = NOW() WHERE id = $2`, [f.calculado, f.id]);
    }
    await client.query('COMMIT');
    console.log(`\nCorregidas ${mal.length} factura(s).\n`);
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch { /* nada */ }
    console.error('\nError:', e.message, '\n');
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
})();
