/**
 * UNA póliza para VARIOS movimientos del banco contra VARIAS facturas.
 *
 * Lo que se prueba aquí no es el SQL, es el ASIENTO: que el banco lleve un
 * renglón por movimiento (para que el auxiliar siga leyéndose como el estado de
 * cuenta), que la póliza cuadre al centavo, que el remanente caiga del lado que
 * le toca por el SIGNO de la diferencia, y que un solo movimiento siga
 * produciendo exactamente lo que producía antes de que existiera el lote.
 *
 * También se prueba que DESHACER una póliza de grupo libere al grupo entero: si
 * sólo se suelta el movimiento que se tocó, a los demás el FK les pone la póliza
 * en NULL y se quedan con cara de contabilizados sin asiento —y no vuelven a
 * aparecer como pendientes nunca más—.
 *
 * No necesita base: a `query` se le ponen las filas que devolvería.
 */
jest.mock('../../config/database', () => ({ query: jest.fn() }));
jest.mock('../accounting/polizas.service', () => ({ crearPoliza: jest.fn() }));
jest.mock('../accounting/catalogo-terceros.service', () => ({ resolverOCrearSubcuentaTercero: jest.fn() }));
jest.mock('../nomina/conceptos-cuenta.service', () => ({ conceptosConCuenta: jest.fn() }));
jest.mock('../../utils/reporte-pdf', () => ({ reporteTablaPdf: jest.fn() }));

import { query } from '../../config/database';
import { crearPoliza } from '../accounting/polizas.service';
import { resolverOCrearSubcuentaTercero } from '../accounting/catalogo-terceros.service';
import { contabilizarFacturasLote, descontabilizar } from './conciliacion-contable.service';

const consulta = query as unknown as jest.Mock;
const poliza = crearPoliza as unknown as jest.Mock;
const tercero = resolverOCrearSubcuentaTercero as unknown as jest.Mock;

const EMPRESA = '11111111-1111-1111-1111-111111111111';
const BANCO = 'cta-102-bbva';
const IVA_PAG = 'cta-118-iva-pagado';
const IVA_PP = 'cta-119-iva-por-pagar';
const REMANENTE = 'cta-remanente';

/** Un movimiento del estado de cuenta, como lo devuelve el SELECT del servicio. */
const mov = (id: string, fecha: string, retiro: number, deposito = 0, extra: any = {}) => ({
  id, fecha, concepto: `MOV ${id}`, deposito, retiro, poliza_id: null,
  banco_cuenta_id: BANCO, cuenta_tipo: 'CHEQUES', ...extra,
});

/** Una factura recibida; el IVA sale del XML, como en la vida real. */
const facturaRecibida = (id: string, total: number, iva: number, rfc = 'PRO010101AAA') => ({
  id, uuid: `uuid-${id}`, rfc_emisor: rfc, nombre_emisor: `PROVEEDOR ${rfc}`,
  total: String(total.toFixed(2)),
  xml: `<cfdi:Comprobante Version="4.0"><cfdi:Impuestos TotalImpuestosTrasladados="${iva.toFixed(2)}"/></cfdi:Comprobante>`,
});

const facturaEmitida = (id: string, total: number, rfc = 'CLI010101AAA') => ({
  id, uuid: `uuid-${id}`, rfc_receptor: rfc, nombre_receptor: `CLIENTE ${rfc}`,
  total: String(total.toFixed(2)),
});

/** La base contesta por la FORMA del SQL, así el orden de las llamadas da igual. */
function montarBase(datos: { movs?: any[]; facts?: any[]; cuentasValidas?: boolean }) {
  const movs = datos.movs || [];
  const facts = datos.facts || [];
  const valida = datos.cuentasValidas !== false;
  consulta.mockImplementation(async (sql: string) => {
    const s = String(sql);
    if (/FROM bancos_movimientos bm JOIN bancos_cuentas/.test(s)) return { rows: movs, rowCount: movs.length };
    if (/FROM accounting_accounts/.test(s)) return valida ? { rows: [{ ok: 1 }], rowCount: 1 } : { rows: [], rowCount: 0 };
    if (/FROM cfdi_recibidos/.test(s)) return { rows: facts, rowCount: facts.length };
    return { rows: [], rowCount: 0 };
  });
}

/** Las líneas que se le pasaron a crearPoliza en la última llamada. */
const lineas = () => (poliza.mock.calls[poliza.mock.calls.length - 1][1].lineas as any[]);
const asiento = () => poliza.mock.calls[poliza.mock.calls.length - 1][1];
const suma = (lado: 'cargo' | 'abono') =>
  Math.round(lineas().reduce((a, l) => a + Number(l[lado] || 0), 0) * 100) / 100;
const deCuenta = (id: string) => lineas().filter((l) => l.account_id === id);

/** El UPDATE que marca los movimientos contabilizados, con sus parámetros. */
const updateMovs = () => consulta.mock.calls.find(
  (c) => /UPDATE bancos_movimientos SET poliza_id=\$2/.test(String(c[0])));
const updateFacturas = () => consulta.mock.calls.find(
  (c) => /UPDATE cfdi_recibidos SET pagado_mov_id=\$2/.test(String(c[0])));

const PAGO = {
  modo: 'proveedor_facturas', ivaPagadoCuentaId: IVA_PAG, ivaPorPagarCuentaId: IVA_PP,
};

beforeEach(() => {
  jest.clearAllMocks();
  poliza.mockResolvedValue({ id: 'pol-1', folio: 77 });
  tercero.mockImplementation(async (_c: string, tipo: string, rfc: string) => ({ id: `cta-${tipo}-${rfc}` }));
});

describe('pago: varios retiros contra varias facturas', () => {
  it('hace UNA póliza con un renglón de banco por cada movimiento', async () => {
    montarBase({
      movs: [mov('m1', '2026-11-03', 500), mov('m2', '2026-11-10', 300), mov('m3', '2026-11-20', 400)],
      facts: [facturaRecibida('f1', 1200, 165.52)],
    });
    const r = await contabilizarFacturasLote(EMPRESA, ['m1', 'm2', 'm3'], { ...PAGO, facturaIds: ['f1'] });

    expect(r).toMatchObject({ ok: true, folio: 77, movimientos: 3, facturas: 1 });
    expect(poliza).toHaveBeenCalledTimes(1);
    // Tres renglones de banco, uno por movimiento, con SU importe.
    const banco = deCuenta(BANCO);
    expect(banco).toHaveLength(3);
    expect(banco.map((l) => l.abono)).toEqual([500, 300, 400]);
    // Y con SU concepto: el auxiliar tiene que poder leerse como el estado.
    expect(banco.map((l) => l.concepto)).toEqual(['MOV m1', 'MOV m2', 'MOV m3']);
    expect(suma('cargo')).toBe(suma('abono'));
  });

  it('carga al proveedor y al IVA pagado, y cancela el IVA por pagar en un solo renglón', async () => {
    montarBase({
      movs: [mov('m1', '2026-11-03', 700), mov('m2', '2026-11-04', 500)],
      facts: [facturaRecibida('f1', 800, 110.34, 'AAA010101AAA'),
              facturaRecibida('f2', 400, 55.17, 'BBB010101BBB')],
    });
    await contabilizarFacturasLote(EMPRESA, ['m1', 'm2'], { ...PAGO, facturaIds: ['f1', 'f2'] });

    expect(deCuenta('cta-proveedor-AAA010101AAA')[0]).toMatchObject({ cargo: 800, uuid_cfdi: 'uuid-f1' });
    expect(deCuenta('cta-proveedor-BBB010101BBB')[0]).toMatchObject({ cargo: 400, uuid_cfdi: 'uuid-f2' });
    // Un cargo de IVA por factura (cada uno con su UUID) y UN abono con la suma.
    expect(deCuenta(IVA_PAG).map((l) => l.cargo)).toEqual([110.34, 55.17]);
    expect(deCuenta(IVA_PP)).toHaveLength(1);
    expect(deCuenta(IVA_PP)[0].abono).toBe(165.51);
    expect(suma('cargo')).toBe(suma('abono'));
  });

  it('marca las facturas contra el PRIMER movimiento y contabiliza los tres', async () => {
    montarBase({
      movs: [mov('m1', '2026-11-03', 500), mov('m2', '2026-11-10', 700)],
      facts: [facturaRecibida('f1', 1200, 165.52)],
    });
    await contabilizarFacturasLote(EMPRESA, ['m1', 'm2'], { ...PAGO, facturaIds: ['f1'] });

    expect(updateFacturas()?.[1]).toEqual([['f1'], 'm1']);
    expect(updateMovs()?.[1]).toEqual([['m1', 'm2'], 'pol-1', EMPRESA]);
  });

  it('un grupo se marca como LOTE y un solo movimiento conserva su origen de siempre', async () => {
    montarBase({ movs: [mov('m1', '2026-11-03', 500), mov('m2', '2026-11-04', 700)], facts: [facturaRecibida('f1', 1200, 165.52)] });
    await contabilizarFacturasLote(EMPRESA, ['m1', 'm2'], { ...PAGO, facturaIds: ['f1'] });
    expect(asiento().origen_uuid).toBe('BANCO:LOTE:m1');

    montarBase({ movs: [mov('m9', '2026-11-03', 1200)], facts: [facturaRecibida('f1', 1200, 165.52)] });
    await contabilizarFacturasLote(EMPRESA, ['m9'], { ...PAGO, facturaIds: ['f1'] });
    expect(asiento().origen_uuid).toBe('BANCO:m9');
  });

  it('la fecha de la póliza es la del ÚLTIMO movimiento: no puede ir antes del dinero', async () => {
    montarBase({
      movs: [mov('m1', '2026-11-03', 500), mov('m2', '2026-11-28', 700)],
      facts: [facturaRecibida('f1', 1200, 165.52)],
    });
    await contabilizarFacturasLote(EMPRESA, ['m1', 'm2'], { ...PAGO, facturaIds: ['f1'] });
    expect(asiento().fecha).toBe('2026-11-28');
    expect(asiento().tipo).toBe('EGRESO');
  });

  it('los centavos se los come el ÚLTIMO renglón del banco y la póliza cierra exacta', async () => {
    // Las facturas suman 1200.02 y los retiros 1200.00: dos centavos, dentro de
    // la tolerancia. No hay remanente; el último renglón del banco los absorbe.
    montarBase({
      movs: [mov('m1', '2026-11-03', 500), mov('m2', '2026-11-04', 700)],
      facts: [facturaRecibida('f1', 600.01, 82.76), facturaRecibida('f2', 600.01, 82.76)],
    });
    const r = await contabilizarFacturasLote(EMPRESA, ['m1', 'm2'], { ...PAGO, facturaIds: ['f1', 'f2'] });

    expect(r).toMatchObject({ ok: true });
    const banco = deCuenta(BANCO);
    expect(banco.map((l) => l.abono)).toEqual([500, 700.02]);
    expect(deCuenta(REMANENTE)).toHaveLength(0);
    expect(suma('cargo')).toBe(suma('abono'));
  });
});

describe('el remanente: lo que las facturas no explican', () => {
  it('sin cuenta de remanente, el error dice las dos cifras y la diferencia', async () => {
    montarBase({ movs: [mov('m1', '2026-11-03', 1000)], facts: [facturaRecibida('f1', 1200, 165.52)] });
    const r = await contabilizarFacturasLote(EMPRESA, ['m1'], { ...PAGO, facturaIds: ['f1'] });

    expect(r).toEqual({ error: expect.stringContaining('1200.00') });
    expect((r as any).error).toContain('1000.00');
    expect((r as any).error).toContain('200.00');
    expect(poliza).not.toHaveBeenCalled();
  });

  it('facturas MAYORES que los retiros: el remanente se ABONA (otro acreedor pagó el resto)', async () => {
    montarBase({
      movs: [mov('m1', '2026-11-03', 600), mov('m2', '2026-11-04', 400)],
      facts: [facturaRecibida('f1', 1200, 165.52)],
    });
    const r = await contabilizarFacturasLote(EMPRESA, ['m1', 'm2'],
      { ...PAGO, facturaIds: ['f1'], remanenteCuentaId: REMANENTE });

    expect(r).toMatchObject({ ok: true });
    expect(deCuenta(REMANENTE)).toEqual([{ account_id: REMANENTE, abono: 200, concepto: 'Remanente a cargo de otro acreedor' }]);
    // Con remanente, cada renglón del banco lleva su importe REAL.
    expect(deCuenta(BANCO).map((l) => l.abono)).toEqual([600, 400]);
    expect(suma('cargo')).toBe(suma('abono'));
  });

  it('retiros MAYORES que las facturas: el remanente se CARGA (salió más dinero del que se facturó)', async () => {
    montarBase({
      movs: [mov('m1', '2026-11-03', 900), mov('m2', '2026-11-04', 500)],
      facts: [facturaRecibida('f1', 1200, 165.52)],
    });
    const r = await contabilizarFacturasLote(EMPRESA, ['m1', 'm2'],
      { ...PAGO, facturaIds: ['f1'], remanenteCuentaId: REMANENTE, remanenteConcepto: 'Anticipo al proveedor' });

    expect(r).toMatchObject({ ok: true });
    expect(deCuenta(REMANENTE)).toEqual([{ account_id: REMANENTE, cargo: 200, concepto: 'Anticipo al proveedor' }]);
    expect(suma('cargo')).toBe(suma('abono'));
  });
});

describe('cobro: varios depósitos contra varias facturas emitidas', () => {
  const COBRO = { modo: 'cliente_facturas' };

  it('carga el banco por movimiento y abona al cliente por factura', async () => {
    montarBase({
      movs: [mov('m1', '2026-11-03', 0, 1000), mov('m2', '2026-11-09', 0, 500)],
      facts: [facturaEmitida('f1', 900, 'AAA010101AAA'), facturaEmitida('f2', 600, 'BBB010101BBB')],
    });
    const r = await contabilizarFacturasLote(EMPRESA, ['m1', 'm2'], { ...COBRO, facturaIds: ['f1', 'f2'] });

    expect(r).toMatchObject({ ok: true, movimientos: 2, facturas: 2 });
    expect(asiento().tipo).toBe('INGRESO');
    expect(deCuenta(BANCO).map((l) => l.cargo)).toEqual([1000, 500]);
    expect(deCuenta('cta-cliente-AAA010101AAA')[0]).toMatchObject({ abono: 900, uuid_cfdi: 'uuid-f1' });
    expect(deCuenta('cta-cliente-BBB010101BBB')[0]).toMatchObject({ abono: 600, uuid_cfdi: 'uuid-f2' });
    // El cobro no toca IVA: el trasladado se reconoció al emitir.
    expect(deCuenta(IVA_PAG)).toHaveLength(0);
    expect(suma('cargo')).toBe(suma('abono'));
  });

  it('facturas MAYORES que el depósito: el remanente se CARGA (descuento o retención)', async () => {
    montarBase({
      movs: [mov('m1', '2026-11-03', 0, 900), mov('m2', '2026-11-04', 0, 100)],
      facts: [facturaEmitida('f1', 1200)],
    });
    const r = await contabilizarFacturasLote(EMPRESA, ['m1', 'm2'],
      { ...COBRO, facturaIds: ['f1'], remanenteCuentaId: REMANENTE });

    expect(r).toMatchObject({ ok: true });
    expect(deCuenta(REMANENTE)).toEqual([{ account_id: REMANENTE, cargo: 200, concepto: 'Diferencia del cobro (descuento o retención)' }]);
    expect(suma('cargo')).toBe(suma('abono'));
  });

  it('depósito MAYOR que las facturas: el sobrante se ABONA (anticipo del cliente)', async () => {
    montarBase({ movs: [mov('m1', '2026-11-03', 0, 1500)], facts: [facturaEmitida('f1', 1200)] });
    const r = await contabilizarFacturasLote(EMPRESA, ['m1'],
      { ...COBRO, facturaIds: ['f1'], remanenteCuentaId: REMANENTE });

    expect(r).toMatchObject({ ok: true });
    expect(deCuenta(REMANENTE)).toEqual([{ account_id: REMANENTE, abono: 300, concepto: 'Depósito sin factura que lo ampare' }]);
    expect(suma('cargo')).toBe(suma('abono'));
  });
});

describe('lo que NO se deja pasar', () => {
  it('mezclar depósitos y retiros no es ni un pago ni un cobro', async () => {
    montarBase({
      movs: [mov('m1', '2026-11-03', 500), mov('m2', '2026-11-04', 0, 300)],
      facts: [facturaRecibida('f1', 500, 68.97)],
    });
    const r = await contabilizarFacturasLote(EMPRESA, ['m1', 'm2'], { ...PAGO, facturaIds: ['f1'] });
    expect(r).toEqual({ error: expect.stringContaining('mezcla depósitos y retiros') });
    expect(poliza).not.toHaveBeenCalled();
  });

  it('dos cuentas bancarias distintas descuadrarían los dos estados de cuenta', async () => {
    montarBase({
      movs: [mov('m1', '2026-11-03', 500), mov('m2', '2026-11-04', 700, 0, { banco_cuenta_id: 'otra-102' })],
      facts: [facturaRecibida('f1', 1200, 165.52)],
    });
    const r = await contabilizarFacturasLote(EMPRESA, ['m1', 'm2'], { ...PAGO, facturaIds: ['f1'] });
    expect(r).toEqual({ error: expect.stringContaining('cuentas bancarias distintas') });
  });

  it('NO ignora en silencio un movimiento ya contabilizado: la suma dejaría de ser la que se vio', async () => {
    montarBase({
      movs: [mov('m1', '2026-11-03', 500), mov('m2', '2026-11-04', 700, 0, { poliza_id: 'pol-vieja' })],
      facts: [facturaRecibida('f1', 1200, 165.52)],
    });
    const r = await contabilizarFacturasLote(EMPRESA, ['m1', 'm2'], { ...PAGO, facturaIds: ['f1'] });
    expect(r).toEqual({ error: expect.stringContaining('ya están contabilizados') });
    expect(poliza).not.toHaveBeenCalled();
  });

  it('una tarjeta de crédito no se asienta por aquí', async () => {
    montarBase({
      movs: [mov('m1', '2026-11-03', 500, 0, { cuenta_tipo: 'TARJETA_CREDITO' })],
      facts: [facturaRecibida('f1', 500, 68.97)],
    });
    const r = await contabilizarFacturasLote(EMPRESA, ['m1'], { ...PAGO, facturaIds: ['f1'] });
    expect(r).toEqual({ error: expect.stringContaining('no de tarjeta') });
  });

  it('sin cuenta contable del banco no hay dónde asentar', async () => {
    montarBase({
      movs: [mov('m1', '2026-11-03', 500, 0, { banco_cuenta_id: null })],
      facts: [facturaRecibida('f1', 500, 68.97)],
    });
    const r = await contabilizarFacturasLote(EMPRESA, ['m1'], { ...PAGO, facturaIds: ['f1'] });
    expect(r).toEqual({ error: expect.stringContaining('102-xx') });
  });

  it('sin facturas no hay nada que cancelar', async () => {
    montarBase({ movs: [mov('m1', '2026-11-03', 500)] });
    const r = await contabilizarFacturasLote(EMPRESA, ['m1'], { ...PAGO, facturaIds: [] });
    expect(r).toEqual({ error: expect.stringContaining('al menos una factura') });
  });

  it('si una factura ya se pagó, la lista está vieja y no se adivina', async () => {
    montarBase({ movs: [mov('m1', '2026-11-03', 1200)], facts: [facturaRecibida('f1', 1200, 165.52)] });
    const r = await contabilizarFacturasLote(EMPRESA, ['m1'], { ...PAGO, facturaIds: ['f1', 'f2'] });
    expect(r).toEqual({ error: expect.stringContaining('recarga la lista') });
  });

  it('un modo que no existe no inventa un asiento', async () => {
    montarBase({ movs: [mov('m1', '2026-11-03', 500)] });
    const r = await contabilizarFacturasLote(EMPRESA, ['m1'], { modo: 'lo_que_sea', facturaIds: ['f1'] });
    expect(r).toEqual({ error: 'modo no reconocido' });
  });
});

describe('deshacer una póliza de grupo', () => {
  it('libera a TODOS los movimientos de la póliza y a sus facturas, no sólo al que se tocó', async () => {
    const updates: Array<{ sql: string; params: any }> = [];
    consulta.mockImplementation(async (sql: string, params?: any[]) => {
      const s = String(sql);
      updates.push({ sql: s, params });
      if (/SELECT poliza_id, concil_estado/.test(s)) {
        return { rows: [{ poliza_id: 'pol-grupo', concil_estado: 'contabilizado', conciliado_line_id: null, conciliado_grupo_id: null }], rowCount: 1 };
      }
      if (/SELECT id FROM bancos_movimientos WHERE company_id=\$1 AND poliza_id=\$2/.test(s)) {
        return { rows: [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }], rowCount: 3 };
      }
      return { rows: [], rowCount: 0 };
    });

    const r = await descontabilizar(EMPRESA, 'm2');
    expect(r).toEqual({ ok: true, movimientos: 3 });

    // Los hermanos se leen ANTES de borrar la póliza, que es lo que los une.
    const iLee = updates.findIndex((u) => /SELECT id FROM bancos_movimientos WHERE company_id=\$1 AND poliza_id=\$2/.test(u.sql));
    const iBorra = updates.findIndex((u) => /DELETE FROM journal_entries/.test(u.sql));
    expect(iLee).toBeGreaterThanOrEqual(0);
    expect(iLee).toBeLessThan(iBorra);

    const libera = updates.find((u) => /UPDATE bancos_movimientos SET poliza_id=NULL/.test(u.sql));
    expect(libera?.params?.[0]).toEqual(['m1', 'm2', 'm3']);
    const facturas = updates.find((u) => /UPDATE cfdi_recibidos SET pagado_mov_id=NULL/.test(u.sql));
    expect(facturas?.params?.[0]).toEqual(['m1', 'm2', 'm3']);
  });

  it('un COTEJO con el libro sólo se desliga: la póliza es de la contabilidad, no la creó la conciliación', async () => {
    const sqls: string[] = [];
    consulta.mockImplementation(async (sql: string) => {
      const s = String(sql);
      sqls.push(s);
      if (/SELECT poliza_id, concil_estado/.test(s)) {
        return { rows: [{ poliza_id: 'pol-de-ventas', concil_estado: 'conciliado', conciliado_line_id: 'l1', conciliado_grupo_id: null }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const r = await descontabilizar(EMPRESA, 'm1');
    expect(r).toEqual({ ok: true });
    expect(sqls.some((s) => /DELETE FROM journal_entries/.test(s))).toBe(false);
  });
});

/**
 * EL SALDO SE QUEDA EN LA FACTURA, no en una cuenta de balance.
 *
 * Cuando las facturas suman más que el dinero del banco, lo que pasó casi
 * siempre es que la última se pagó a medias. Mandar esa diferencia a una cuenta
 * de remanente la saca del auxiliar del proveedor, y entonces el saldo de ese
 * proveedor deja de ser lo que se le debe: hay que cruzarlo con otra cuenta para
 * saberlo. Aplicándola a la factura, el pendiente queda donde pertenece.
 *
 * Lo que de verdad hay que probar aquí:
 *   1. que la factura ajustada NO se marque saldada (si no, el resto se pierde),
 *   2. que el IVA acreditable vaya EN PROPORCIÓN a lo pagado (LIVA 5-III),
 *   3. que el banco siga yendo por su importe real y la póliza cierre exacta,
 *   4. que no se pueda aplicar en el sentido que no tiene sentido contable.
 */
describe('aplicar la diferencia a la ULTIMA factura', () => {
  it('NO marca saldada la factura ajustada: le queda saldo', async () => {
    montarBase({
      movs: [mov('m1', '2026-11-20', 900)],
      facts: [facturaRecibida('f1', 500, 0), facturaRecibida('f2', 500, 0)],
    });
    const r = await contabilizarFacturasLote(
      EMPRESA, ['m1'], { ...PAGO, facturaIds: ['f1', 'f2'], ajusteFacturaId: 'f2' });

    expect(r).toMatchObject({ ok: true });
    /* Sólo f1 se marca: f2 debe volver a salir en la lista por los 100 que faltan. */
    expect(updateFacturas()![1][0]).toEqual(['f1']);
    expect((r as any).facturas).toBe(1);
  });

  it('carga al proveedor SOLO lo que se le pago', async () => {
    montarBase({
      movs: [mov('m1', '2026-11-20', 900)],
      facts: [facturaRecibida('f1', 500, 0), facturaRecibida('f2', 500, 0)],
    });
    await contabilizarFacturasLote(
      EMPRESA, ['m1'], { ...PAGO, facturaIds: ['f1', 'f2'], ajusteFacturaId: 'f2' });

    const alProveedor = lineas().filter((l) => String(l.account_id).startsWith('cta-proveedor'));
    expect(alProveedor.map((l) => l.cargo)).toEqual([500, 400]);
    expect(alProveedor[1].concepto).toMatch(/parcial/i);
    expect(suma('cargo')).toBe(suma('abono'));
    expect(suma('abono')).toBe(900);
  });

  it('acredita el IVA EN PROPORCION a lo pagado, no el de la factura entera', async () => {
    /* Factura de 1,160 con 160 de IVA; se pagan 580, o sea la mitad: el IVA
     * acreditable es 80. Acreditar los 160 seria acreditar un IVA que todavia
     * no se desembolso. */
    montarBase({
      movs: [mov('m1', '2026-11-20', 580)],
      facts: [facturaRecibida('f1', 1160, 160)],
    });
    await contabilizarFacturasLote(
      EMPRESA, ['m1'], { ...PAGO, facturaIds: ['f1'], ajusteFacturaId: 'f1' });

    expect(deCuenta(IVA_PAG).map((l) => l.cargo)).toEqual([80]);
    expect(deCuenta(IVA_PP).map((l) => l.abono)).toEqual([80]);
    expect(suma('cargo')).toBe(suma('abono'));
  });

  it('en un COBRO abona al cliente solo lo que entro', async () => {
    montarBase({
      movs: [mov('m1', '2026-11-20', 0, 10755)],
      facts: [facturaEmitida('f1', 10000), facturaEmitida('f2', 799)],
    });
    const r = await contabilizarFacturasLote(
      EMPRESA, ['m1'], { modo: 'cliente_facturas', facturaIds: ['f1', 'f2'], ajusteFacturaId: 'f2' });

    expect(r).toMatchObject({ ok: true });
    const alCliente = lineas().filter((l) => String(l.account_id).startsWith('cta-cliente'));
    expect(alCliente.map((l) => l.abono)).toEqual([10000, 755]);
    expect(suma('cargo')).toBe(10755);
    expect(updateFacturas()![1][0]).toEqual(['f1']);
  });

  it('SE NIEGA cuando del banco salio MAS que lo facturado', async () => {
    /* Ahi no hay factura a la que aplicarlo: pagarla de mas no es un pago
     * parcial. Ese dinero es un gasto sin comprobante o un anticipo, y va a su
     * cuenta. Por eso el ajuste existe en un solo sentido. */
    montarBase({
      movs: [mov('m1', '2026-11-20', 1303.75)],
      facts: [facturaRecibida('f1', 1261.73, 0)],
    });
    const r = await contabilizarFacturasLote(
      EMPRESA, ['m1'], { ...PAGO, facturaIds: ['f1'], ajusteFacturaId: 'f1' });

    expect(r).toHaveProperty('error');
    expect((r as any).error).toMatch(/remanente/i);
  });

  it('SE NIEGA si la diferencia se come entera la factura elegida', async () => {
    /* Eso no es un pago parcial: es que sobra una factura en la seleccion, y
     * ajustar la taparia dejando un renglon en cero o en negativo. */
    montarBase({
      movs: [mov('m1', '2026-11-20', 500)],
      facts: [facturaRecibida('f1', 500, 0), facturaRecibida('f2', 300, 0)],
    });
    const r = await contabilizarFacturasLote(
      EMPRESA, ['m1'], { ...PAGO, facturaIds: ['f1', 'f2'], ajusteFacturaId: 'f2' });

    expect(r).toHaveProperty('error');
    expect((r as any).error).toMatch(/sobra una factura/i);
  });

  it('SE NIEGA si la factura del ajuste no esta entre las elegidas', async () => {
    montarBase({
      movs: [mov('m1', '2026-11-20', 900)],
      facts: [facturaRecibida('f1', 500, 0), facturaRecibida('f2', 500, 0)],
    });
    const r = await contabilizarFacturasLote(
      EMPRESA, ['m1'], { ...PAGO, facturaIds: ['f1', 'f2'], ajusteFacturaId: 'f9' });

    expect(r).toHaveProperty('error');
    expect((r as any).error).toMatch(/no esta entre las seleccionadas|no está entre las seleccionadas/i);
  });

  it('el error de siempre ahora OFRECE las dos salidas', async () => {
    montarBase({
      movs: [mov('m1', '2026-11-20', 900)],
      facts: [facturaRecibida('f1', 500, 0), facturaRecibida('f2', 500, 0)],
    });
    const r = await contabilizarFacturasLote(EMPRESA, ['m1'], { ...PAGO, facturaIds: ['f1', 'f2'] });
    expect((r as any).error).toMatch(/ultima factura|última factura/i);
    expect((r as any).error).toMatch(/remanente/i);
  });
});
