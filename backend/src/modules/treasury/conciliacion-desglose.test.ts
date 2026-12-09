/**
 * UN movimiento del banco repartido entre VARIAS cuentas.
 *
 * El caso que lo pidió: «4 NOV 6287017 PAGO DE IMPUESTOS FOLIO: 311070», un
 * retiro de $14,571.00 que por dentro son el ISR retenido, el IVA y las demás
 * contribuciones del mes. «Cuenta directa» sólo sabe mandar el TOTAL a UNA
 * cuenta, así que ese retiro no tenía forma de asentarse desde la conciliación:
 * había que capturarlo a mano en el libro diario y volver a conciliarlo después.
 *
 * Lo que se prueba:
 *  · que el renglón del banco lo ponga el sistema, por el importe del estado de
 *    cuenta y del lado correcto (retiro = abono; depósito = cargo);
 *  · que la póliza NO nazca si no cuadra, y que el error traiga la cifra que
 *    falta —el trigger de la base rechaza una descuadrada con un mensaje de
 *    Postgres que no le dice nada a nadie—;
 *  · que un renglón no pueda apuntar a la MISMA cuenta del banco, que cuadraría
 *    la póliza sin mover nada y dejaría el estado conciliado contra sí mismo;
 *  · que la póliza sea de DIARIO y conserve el mismo `origen_uuid` que la de un
 *    movimiento normal: sigue siendo una póliza por movimiento.
 *
 * No necesita base: se le responde a `query` según el SQL que pide.
 */
jest.mock('../../config/database', () => ({ query: jest.fn() }));
jest.mock('../accounting/polizas.service', () => ({ crearPoliza: jest.fn() }));
jest.mock('../accounting/catalogo-terceros.service', () => ({ resolverOCrearSubcuentaTercero: jest.fn() }));
jest.mock('../nomina/conceptos-cuenta.service', () => ({ conceptosConCuenta: jest.fn() }));
jest.mock('../../utils/reporte-pdf', () => ({ reporteTablaPdf: jest.fn() }));

import { query } from '../../config/database';
import { crearPoliza } from '../accounting/polizas.service';
import { contabilizar } from './conciliacion-contable.service';

const consulta = query as unknown as jest.Mock;
const poliza = crearPoliza as unknown as jest.Mock;

const EMPRESA = '11111111-1111-1111-1111-111111111111';
const MOV = 'mov-impuestos';
const C102 = 'contable-102-banbajio';
const ISR = 'cta-2-10-20-006';
const IVA = 'cta-2-10-20-001';
const IMSS = 'cta-2-10-30-001';

/** El retiro del estado de cuenta, como lo devuelve el primer SELECT. */
const movimiento = (extra: any = {}) => ({
  id: MOV, company_id: EMPRESA, cuenta_id: 'cta-banco',
  fecha_ymd: '2026-11-04',
  concepto: '4 NOV 6287017 PAGO DE IMPUESTOS FOLIO: 311070',
  deposito: 0, retiro: 14571, poliza_id: null, cfdi_uuid: null,
  clasificacion: 'otro', contra_cuenta_id: null,
  banco_cuenta_id: C102, cuenta_tipo: 'CHEQUES', cuenta_gastos_id: null,
  ...extra,
});

function monta(mov: any = movimiento()) {
  consulta.mockReset();
  consulta.mockImplementation(async (sql: string) => {
    const s = String(sql);
    if (/FROM bancos_movimientos bm\s+JOIN bancos_cuentas bc/.test(s)) {
      return { rows: mov ? [mov] : [], rowCount: mov ? 1 : 0 };
    }
    return { rows: [], rowCount: 0 };
  });
  poliza.mockReset();
  poliza.mockResolvedValue({ id: 'pol-desglose', folio: 907 });
}

/** Las líneas con las que se llamó a crearPoliza. */
const lineas = () => (poliza.mock.calls[0]?.[1]?.lineas || []) as any[];
const asiento = () => poliza.mock.calls[0]?.[1] as any;
const buscar = (cuenta: string) => lineas().find((l: any) => l.account_id === cuenta);

/** El desglose real del recibo: ISR + IVA + IMSS suman el retiro. */
const DESGLOSE = [
  { accountId: ISR, cargo: 4421.74, concepto: 'ISR retenido' },
  { accountId: IVA, cargo: 8149.26, concepto: 'IVA por pagar' },
  { accountId: IMSS, cargo: 2000, concepto: 'Cuotas IMSS' },
];

beforeEach(() => monta());

describe('el retiro que va contra tres cuentas', () => {
  it('se asienta: abono al banco por el total, un cargo por cada cuenta', async () => {
    const r: any = await contabilizar(EMPRESA, MOV, { desglose: DESGLOSE });
    expect(r.ok).toBe(true);
    expect(r.folio).toBe(907);
    expect(lineas()).toHaveLength(4);
    expect(buscar(C102)).toMatchObject({ abono: 14571 });
    expect(buscar(ISR)).toMatchObject({ cargo: 4421.74, abono: 0 });
    expect(buscar(IVA)).toMatchObject({ cargo: 8149.26, abono: 0 });
    expect(buscar(IMSS)).toMatchObject({ cargo: 2000, abono: 0 });
  });

  it('el renglón del banco lo pone el sistema: no viene del desglose', async () => {
    await contabilizar(EMPRESA, MOV, { desglose: DESGLOSE });
    const delBanco = lineas().filter((l: any) => l.account_id === C102);
    expect(delBanco).toHaveLength(1);
    expect(Number(delBanco[0].abono)).toBe(14571);
  });

  it('la póliza es de DIARIO, no de egreso', async () => {
    await contabilizar(EMPRESA, MOV, { desglose: DESGLOSE });
    expect(asiento().tipo).toBe('DIARIO');
  });

  it('conserva el origen_uuid de un movimiento normal: una póliza por movimiento', async () => {
    await contabilizar(EMPRESA, MOV, { desglose: DESGLOSE });
    expect(asiento().origen_uuid).toBe(`BANCO:${MOV}`);
    expect(asiento().regla).toBe('conciliacion_desglose');
  });

  it('deja el movimiento contabilizado y ligado a su póliza', async () => {
    await contabilizar(EMPRESA, MOV, { desglose: DESGLOSE });
    const upd = consulta.mock.calls.find((c: any[]) => /UPDATE bancos_movimientos SET poliza_id/.test(String(c[0])));
    expect(upd).toBeTruthy();
    expect(upd![1]).toEqual([MOV, 'pol-desglose']);
  });

  it('toma la fecha y el concepto que mandó la pantalla', async () => {
    await contabilizar(EMPRESA, MOV, {
      desglose: DESGLOSE, fecha: '2026-11-30', concepto: 'Impuestos de noviembre',
    });
    expect(asiento().fecha).toBe('2026-11-30');
    expect(asiento().concepto).toBe('Impuestos de noviembre');
  });

  it('sin fecha propia usa la del movimiento, que es cuando salió el dinero', async () => {
    await contabilizar(EMPRESA, MOV, { desglose: DESGLOSE });
    expect(asiento().fecha).toBe('2026-11-04');
  });

  it('cada renglón conserva SU concepto, no el del movimiento', async () => {
    await contabilizar(EMPRESA, MOV, { desglose: DESGLOSE });
    expect(buscar(ISR).concepto).toBe('ISR retenido');
    expect(buscar(IMSS).concepto).toBe('Cuotas IMSS');
  });
});

describe('un depósito repartido', () => {
  it('carga al banco y los renglones van del otro lado', async () => {
    monta(movimiento({ deposito: 10000, retiro: 0, concepto: 'DEPOSITO VARIOS' }));
    const r: any = await contabilizar(EMPRESA, MOV, {
      desglose: [
        { accountId: ISR, abono: 6000 },
        { accountId: IVA, abono: 4000 },
      ],
    });
    expect(r.ok).toBe(true);
    expect(buscar(C102)).toMatchObject({ cargo: 10000 });
    expect(buscar(ISR)).toMatchObject({ abono: 6000 });
  });

  it('admite un renglón del MISMO lado del banco (un depósito neto de comisión)', async () => {
    /* Llegaron 9,800 pero la venta fue de 10,000: la comisión de 200 se CARGA,
     * igual que el banco. Obligar a que todo fuera del lado contrario habría
     * dejado este caso fuera. */
    monta(movimiento({ deposito: 9800, retiro: 0, concepto: 'DEPOSITO NETO' }));
    const r: any = await contabilizar(EMPRESA, MOV, {
      desglose: [
        { accountId: IMSS, cargo: 200, concepto: 'Comisión' },
        { accountId: IVA, abono: 10000, concepto: 'Venta' },
      ],
    });
    expect(r.ok).toBe(true);
    expect(buscar(IMSS)).toMatchObject({ cargo: 200 });
    expect(buscar(IVA)).toMatchObject({ abono: 10000 });
  });
});

describe('una tarjeta de crédito invierte el lado', () => {
  it('la compra ABONA el pasivo, no lo carga', async () => {
    monta(movimiento({ deposito: 3000, retiro: 0, cuenta_tipo: 'TARJETA_CREDITO' }));
    const r: any = await contabilizar(EMPRESA, MOV, {
      desglose: [{ accountId: IMSS, cargo: 3000, concepto: 'Gasto' }],
    });
    expect(r.ok).toBe(true);
    expect(buscar(C102)).toMatchObject({ abono: 3000 });
  });
});

describe('lo que NO debe pasar', () => {
  it('si no cuadra, no se crea nada y el error trae la cifra que falta', async () => {
    const r: any = await contabilizar(EMPRESA, MOV, {
      desglose: [{ accountId: ISR, cargo: 4421.74 }],   // faltan 10,149.26
    });
    expect(r.error).toMatch(/no cuadra/i);
    expect(r.error).toContain('10149.26');
    expect(r.error).toMatch(/de cargo/);
    expect(poliza).not.toHaveBeenCalled();
  });

  it('un renglón NO puede ir a la misma cuenta del banco', async () => {
    const r: any = await contabilizar(EMPRESA, MOV, {
      desglose: [{ accountId: C102, cargo: 14571 }],
    });
    expect(r.error).toMatch(/misma cuenta del banco/i);
    expect(poliza).not.toHaveBeenCalled();
  });

  it('un renglón sin cuenta se rechaza', async () => {
    const r: any = await contabilizar(EMPRESA, MOV, {
      desglose: [{ accountId: '', cargo: 14571 }],
    });
    expect(r.error).toMatch(/sin cuenta/i);
    expect(poliza).not.toHaveBeenCalled();
  });

  it('un renglón en cero se rechaza: un asiento de 0.00 no dice nada', async () => {
    const r: any = await contabilizar(EMPRESA, MOV, {
      desglose: [{ accountId: ISR, cargo: 14571 }, { accountId: IVA, cargo: 0 }],
    });
    expect(r.error).toMatch(/en cero/i);
    expect(poliza).not.toHaveBeenCalled();
  });

  it('un renglón con cargo Y abono a la vez se rechaza', async () => {
    const r: any = await contabilizar(EMPRESA, MOV, {
      desglose: [{ accountId: ISR, cargo: 14571, abono: 14571 }],
    });
    expect(r.error).toMatch(/cargo y abono a la vez/i);
    expect(poliza).not.toHaveBeenCalled();
  });

  it('un movimiento YA contabilizado no se vuelve a asentar', async () => {
    monta(movimiento({ poliza_id: 'pol-vieja' }));
    const r: any = await contabilizar(EMPRESA, MOV, { desglose: DESGLOSE });
    expect(r.yaContabilizado).toBe(true);
    expect(poliza).not.toHaveBeenCalled();
  });

  it('sin cuenta contable del banco no se asienta', async () => {
    monta(movimiento({ banco_cuenta_id: null }));
    const r: any = await contabilizar(EMPRESA, MOV, { desglose: DESGLOSE });
    expect(r.error).toMatch(/cuenta contable/i);
    expect(poliza).not.toHaveBeenCalled();
  });
});

describe('«Cuenta directa» sigue intacta', () => {
  it('sin desglose, el camino de una sola contracuenta no cambia', async () => {
    const r: any = await contabilizar(EMPRESA, MOV, { contraCuentaId: ISR });
    expect(r.ok).toBe(true);
    expect(lineas()).toHaveLength(2);
    expect(buscar(ISR)).toMatchObject({ cargo: 14571 });
    expect(buscar(C102)).toMatchObject({ abono: 14571 });
    expect(asiento().regla).toBe('conciliacion_banco');
  });

  it('un desglose VACÍO no se confunde con un desglose: pide la contracuenta', async () => {
    const r: any = await contabilizar(EMPRESA, MOV, { desglose: [] });
    expect(r.error).toMatch(/elige la cuenta/i);
    expect(poliza).not.toHaveBeenCalled();
  });
});
