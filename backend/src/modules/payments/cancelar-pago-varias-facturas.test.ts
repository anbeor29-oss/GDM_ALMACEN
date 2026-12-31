/**
 * Cancelar un complemento de pago que cubría VARIAS facturas recalcula TODAS.
 *
 * Caso del 31/12/2026: el complemento P-000012 se canceló y la factura
 * F-000321 siguió «pagada». La cancelación sólo recalculaba
 * payments.invoice_id —la PRIMERA factura del pago— y sumaba lo pagado por esa
 * misma columna, sin mirar el desglose de payment_invoices.
 *
 * Sin base: `transactionQuery` contesta según la consulta.
 */
jest.mock('../../config/database', () => ({
  query: jest.fn(),
  transaction: jest.fn(async (fn: any) => fn({})),
  transactionQuery: jest.fn(),
}));
jest.mock('../pac/pac.service', () => ({ cancelarComprobante: jest.fn(async () => ({ success: true, errors: [] })) }));
jest.mock('../customers/customers.service', () => ({ updateCustomerBalance: jest.fn(async () => undefined) }));
jest.mock('../billing/conciliar-cobro.service', () => ({ conciliarCobroDeServicios: jest.fn() }));

import { query, transactionQuery } from '../../config/database';
import { cancelPayment } from './payments.service';
import { sqlPagadoDeFactura } from './pagado-de-factura';

const q = query as unknown as jest.Mock;
const tq = transactionQuery as unknown as jest.Mock;

const PAGO = { id: 'P12', invoice_id: 'F320', payment_amount: '300', document_status: 'STAMPED', uuid: 'U-P12', serie: 'P', folio: 12, customer_id: 'C1' };

function monta(pagadoPorFactura: Record<string, number>) {
  q.mockReset().mockResolvedValue({ rows: [PAGO] });
  tq.mockReset().mockImplementation(async (_c: any, sql: string, params: any[] = []) => {
    if (/FROM payments WHERE id = \$1 AND company_id/.test(sql)) return { rows: [PAGO] };
    if (/^\s*UPDATE payments/.test(sql)) return { rows: [], rowCount: 1 };
    if (/FROM payment_invoices pi WHERE pi.payment_id = \$1/.test(sql)) return { rows: [{ invoice_id: 'F320' }, { invoice_id: 'F321' }] };
    if (/SELECT status, total FROM invoices/.test(sql)) return { rows: [{ status: 'PAID', total: '150' }] };
    if (/AS paid/.test(sql)) return { rows: [{ paid: pagadoPorFactura[params[0]] ?? 0 }] };
    if (/AS credited/.test(sql)) return { rows: [{ credited: 0 }] };
    if (/^\s*UPDATE invoices/.test(sql)) return { rows: [], rowCount: 1 };
    if (/SELECT customer_id FROM payments/.test(sql)) return { rows: [{ customer_id: 'C1' }] };
    throw new Error('consulta no esperada: ' + sql.slice(0, 80));
  });
}

const actualizadas = () => tq.mock.calls
  .filter(([, sql]) => /^\s*UPDATE invoices/.test(sql))
  .map(([, , params]) => ({ id: params[1], status: params[0] }));

describe('cancelar un complemento de pago de varias facturas', () => {
  it('las DOS facturas vuelven a timbrada, no sólo la primera', async () => {
    monta({});
    const r: any = await cancelPayment('E1', 'P12', 'prueba', '02', undefined, false);
    expect(actualizadas()).toEqual([
      { id: 'F320', status: 'STAMPED' },
      { id: 'F321', status: 'STAMPED' },
    ]);
    expect(r.facturas).toHaveLength(2);
  });

  it('si a la segunda le queda otro pago vigente, queda en pago parcial', async () => {
    monta({ F321: 50 });
    await cancelPayment('E1', 'P12', 'prueba', '02', undefined, false);
    expect(actualizadas()).toContainEqual({ id: 'F321', status: 'PARTIAL_PAYMENT' });
  });
});

describe('lo pagado a una factura (una sola regla)', () => {
  const sql = sqlPagadoDeFactura('$1');
  it('suma el desglose de payment_invoices y sólo cae a invoice_id en pagos sin desglose', () => {
    expect(sql).toMatch(/SUM\(pi\.monto\)/);
    expect(sql).toMatch(/pi\.invoice_id = \$1/);
    expect(sql).toMatch(/p\.invoice_id = \$1[\s\S]*NOT EXISTS \(SELECT 1 FROM payment_invoices/);
  });
  it('no cuenta pagos cancelados ni borrados', () => {
    expect(sql.match(/<> 'CANCELLED'/g)?.length).toBe(2);
    expect(sql.match(/deleted_at IS NULL/g)?.length).toBe(2);
  });
});
