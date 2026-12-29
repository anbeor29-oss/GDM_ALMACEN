jest.mock('../../config/database', () => ({ query: jest.fn(), transaction: jest.fn(), transactionQuery: jest.fn() }));
import { patronComision, PATRONES_FABRICA, ivaDeCfdi, lineasComision, compatibleConBanco, sugerirAgrupador, recalcularSaldos } from './conciliacion-v12.service';
import { metodoPorDiferencia, ALGORITMO_COTEJO, CRITERIOS_COTEJO } from './conciliacion-historial';

describe('§5.1 patrones de comisión (sólo sugieren)', () => {
  it('reconoce con o sin acento, en cualquier caja', () => {
    expect(patronComision('Comisión por manejo de cuenta')).toBe('COMISION');
    expect(patronComision('CUOTA MENSUAL MEMBRESIA')).toBe('CUOTA MENSUAL');
    expect(patronComision('iva com spei')).toBe('IVA COM');
  });
  it('NO marca una transferencia cualquiera ni a la CFE', () => {
    expect(patronComision('SPEI ENVIADO A PROVEEDOR')).toBeNull();
    expect(patronComision('TRANSFERENCIA A TERCEROS')).toBeNull();
    expect(patronComision('PAGO COM. FED. DE ELECTRICIDAD')).toBeNull();
    expect(PATRONES_FABRICA).not.toContain('SPEI');
  });
  it('usa los de la empresa si los tiene', () => {
    expect(patronComision('CARGO POR CHEQUERA', ['CHEQUERA'])).toBe('CHEQUERA');
    expect(patronComision('Comisión', ['CHEQUERA'])).toBeNull();
  });
});

const XML = `<cfdi:Comprobante SubTotal="100.00" Total="116.00"><cfdi:Conceptos><cfdi:Concepto Importe="100.00">
<cfdi:Impuestos><cfdi:Traslados><cfdi:Traslado Base="100.00" Impuesto="002" TasaOCuota="0.160000" Importe="16.00"/></cfdi:Traslados></cfdi:Impuestos>
</cfdi:Concepto></cfdi:Conceptos><cfdi:Impuestos TotalImpuestosTrasladados="16.00"><cfdi:Traslados>
<cfdi:Traslado Base="100.00" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="16.00"/></cfdi:Traslados></cfdi:Impuestos></cfdi:Comprobante>`;

describe('IVA del CFDI', () => {
  it('lee el del nodo a nivel comprobante, sin duplicar el del concepto', () => { expect(ivaDeCfdi(XML)).toBe(16); });
  it('sin nodo de impuestos: null (no se inventa)', () => { expect(ivaDeCfdi('<cfdi:Comprobante Total="50"/>')).toBeNull(); });
  it('IEPS (003) no cuenta como IVA', () => {
    const x = XML.replace(/Impuesto="002" TipoFactor/, 'Impuesto="003" TipoFactor');
    expect(ivaDeCfdi(x)).toBe(0);
  });
});

describe('§5.2 la póliza de la comisión', () => {
  const base = { total: 116, esRetiro: true, cuentaGastoId: 'G', cuentaIvaId: 'I', cuentaBancoId: 'B', concepto: 'Comisión' };
  it('con CFDI: gasto 100, IVA 16, banco 116', () => {
    const r = lineasComision({ ...base, fuente: 'CFDI', iva: 16 });
    expect(r).toMatchObject({ base: 100, iva: 16 });
    expect(r.lineas.map((l) => [l.account_id, l.cargo || 0, l.abono || 0])).toEqual([['G', 100, 0], ['I', 16, 0], ['B', 0, 116]]);
  });
  it('sin desglose: TODO al gasto, sin IVA aunque alguien mande uno', () => {
    const r = lineasComision({ ...base, fuente: 'SIN_DESGLOSE', iva: 16 });
    expect(r).toMatchObject({ base: 116, iva: 0 });
    expect(r.lineas).toHaveLength(2);
  });
  it('NO calcula un 16 % por su cuenta: según documento sin IVA se rechaza', () => {
    expect(() => lineasComision({ ...base, fuente: 'DOCUMENTO', iva: 0 })).toThrow(/sin desglose/);
  });
  it('una bonificación (depósito) va al revés', () => {
    const r = lineasComision({ ...base, esRetiro: false, fuente: 'CFDI', iva: 16 });
    expect(r.lineas.map((l) => [l.cargo || 0, l.abono || 0])).toEqual([[0, 100], [0, 16], [116, 0]]);
  });
  it('IVA mayor o igual que el total, o IVA sin cuenta: error', () => {
    expect(() => lineasComision({ ...base, fuente: 'CFDI', iva: 116 })).toThrow(/mayor/);
    expect(() => lineasComision({ ...base, cuentaIvaId: null, fuente: 'CFDI', iva: 16 })).toThrow(/IVA acreditable/);
  });
  it('cuadra siempre', () => {
    const r = lineasComision({ ...base, total: 3.48, fuente: 'DOCUMENTO', iva: 0.48 });
    const c = r.lineas.reduce((a, l) => a + (l.cargo || 0), 0), ab = r.lineas.reduce((a, l) => a + (l.abono || 0), 0);
    expect(Math.round(c * 100)).toBe(Math.round(ab * 100));
  });
});

describe('§6 alta de cuenta: compatibilidad y agrupador sugerido', () => {
  it('banco = activo deudor; tarjeta = pasivo acreedor', () => {
    expect(compatibleConBanco('CHEQUES', { tipo: 'ACTIVO', naturaleza: 'DEUDORA' })).toBeNull();
    expect(compatibleConBanco('CHEQUES', { tipo: 'PASIVO', naturaleza: 'ACREEDORA' })).toMatch(/ACTIVO/);
    expect(compatibleConBanco('TARJETA_CREDITO', { tipo: 'PASIVO', naturaleza: 'ACREEDORA' })).toBeNull();
    expect(compatibleConBanco('TARJETA_CREDITO', { tipo: 'ACTIVO', naturaleza: 'DEUDORA' })).toMatch(/PASIVO/);
  });
  it('el agrupador sale del padre, luego de las hermanas; si no, ninguno', () => {
    expect(sugerirAgrupador({ codigo_agrupador: '102.01' }, [])).toMatchObject({ codigo: '102.01' });
    expect(sugerirAgrupador({ codigo_agrupador: null }, [{ codigo_agrupador: '102.02' }, { codigo_agrupador: '102.01' }, { codigo_agrupador: '102.01' }]))
      .toMatchObject({ codigo: '102.01' });
    expect(sugerirAgrupador(null, [])).toMatchObject({ codigo: null });
  });
});

describe('BBVA: recalcular el saldo al voltear un lado', () => {
  const movs = [{ id: 'a', retiro: 0, deposito: 500 }, { id: 'b', retiro: 200, deposito: 0 }];
  it('cuadra contra el saldo final declarado', () => {
    expect(recalcularSaldos(1000, movs, 1300)).toMatchObject({ cuadra: true, saldoCalculado: 1300, totalRetiros: 200, totalDepositos: 500 });
  });
  it('si el lado está mal, no cuadra y dice por cuánto', () => {
    const mal = [{ id: 'a', retiro: 500, deposito: 0 }, movs[1]];
    expect(recalcularSaldos(1000, mal, 1300)).toMatchObject({ cuadra: false, diferencia: 1000 });
  });
  it('sin saldo final declarado no opina', () => { expect(recalcularSaldos(0, movs, null).cuadra).toBeNull(); });
});

describe('§8 versión del algoritmo', () => {
  it('exacto hasta medio centavo; si no, por tolerancia', () => {
    expect(metodoPorDiferencia(0)).toBe('AUTO_EXACTO');
    expect(metodoPorDiferencia(0.005)).toBe('AUTO_EXACTO');
    expect(metodoPorDiferencia(0.06)).toBe('AUTO_TOLERANCIA');
  });
  it('la versión y los criterios están escritos', () => {
    expect(ALGORITMO_COTEJO).toMatch(/1\.2/);
    expect(CRITERIOS_COTEJO).toMatchObject({ toleranciaPesos: 0.10, ventanaDias: 45 });
  });
});

describe('historial: fechas que llegan como Date de pg (ERRORES #224)', () => {
  const { aFechaYmd } = require('./conciliacion-historial');
  it('un Date a medianoche local NO se vuelve «Wed Dec 09»', () => {
    expect(aFechaYmd(new Date(2026, 11, 9))).toBe('2026-12-09');
  });
  it('texto con hora se recorta; basura y vacío dan null', () => {
    expect(aFechaYmd('2026-12-09T00:00:00Z')).toBe('2026-12-09');
    expect(aFechaYmd('Wed Dec 09 2026')).toBeNull();
    expect(aFechaYmd(null)).toBeNull();
    expect(aFechaYmd(new Date('x'))).toBeNull();
  });
});
