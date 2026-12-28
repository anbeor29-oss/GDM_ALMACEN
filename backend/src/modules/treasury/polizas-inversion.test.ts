/**
 * Pólizas automáticas de inversiones: lo que NO puede pasar.
 *  · que se asiente sin las cuentas (debe ESPERAR y decir cuál falta);
 *  · que se duplique al reintentar (la llave es cuenta + periodo);
 *  · que se arme encima de rendimientos que alguien ya contabilizó a mano;
 *  · que la póliza no cuadre, o mueva el banco distinto que el estado.
 * No necesita base: se le responde a `query` según el SQL que pide. Cifras inventadas.
 */
jest.mock('../../config/database', () => ({ query: jest.fn(), transactionQuery: jest.fn() }));
jest.mock('../accounting/polizas.service', () => ({ crearPoliza: jest.fn() }));
jest.mock('./conciliacion-contable.service', () => ({ contabilizarTraspaso: jest.fn() }));

import { query } from '../../config/database';
import { crearPoliza } from '../accounting/polizas.service';
import { contabilizarAutomaticas } from './polizas-inversion.service';

const consulta = query as unknown as jest.Mock;
const poliza = crearPoliza as unknown as jest.Mock;

const EMPRESA = 'emp-1', ESTADO = 'est-1';
const ESTADO_ROW = {
  id: ESTADO, cuenta_id: 'cta-inv', ini: '2026-12-01', fin: '2026-12-04',
  alias: 'Inversión diaria', tipo: 'INVERSION', cuenta_contable_id: 'c-102-inv',
  banco_clave: '170', banco_nombre: 'REVOLUT',
  datos_extra: { rendimientos: { bruto: 14.14, isr: 1.05, tasa: 12, fuente: 'x' } },
};
const RENGLONES = [
  { id: 'm1', fecha: '2026-12-01', concepto: 'Rendimiento neto del 01/12/2026', deposito: 3.09, retiro: 0 },
  { id: 'm2', fecha: '2026-12-02', concepto: 'Rendimiento neto del 02/12/2026', deposito: 3.33, retiro: 0 },
  { id: 'm3', fecha: '2026-12-03', concepto: 'Rendimiento neto del 03/12/2026', deposito: 3.34, retiro: 0 },
  { id: 'm4', fecha: '2026-12-04', concepto: 'Rendimiento neto del 04/12/2026', deposito: 3.34, retiro: 0 },
];
const CONFIG = { cuenta_intereses_ganados_id: 'c-intereses', cuenta_isr_retenido_id: 'c-isr' };

function monta(o: { movs?: any[]; config?: any; ya?: any; cerrado?: boolean } = {}) {
  const movs = (o.movs ?? RENGLONES).map((m) => ({ poliza_id: null, concil_estado: 'pendiente', referencia: '', ...m }));
  consulta.mockReset();
  poliza.mockReset();
  poliza.mockResolvedValue({ id: 'pol-1', folio: 7 });
  consulta.mockImplementation(async (sql: string) => {
    const s = String(sql);
    if (/FROM bancos_estados_cuenta e JOIN bancos_cuentas c/.test(s)) return { rows: [ESTADO_ROW] };
    if (/FROM bancos_movimientos\s+WHERE estado_id=\$1/.test(s)) return { rows: movs };
    if (/FROM bancos_config/.test(s)) return { rows: [o.config ?? CONFIG] };
    if (/FROM accounting_accounts/.test(s)) return { rows: [{ ok: 1 }] };
    if (/FROM accounting_periods/.test(s)) return { rows: o.cerrado ? [{ x: 1 }] : [] };
    if (/FROM journal_entries WHERE company_id=\$1 AND origen_uuid=\$2/.test(s)) return { rows: o.ya ? [o.ya] : [] };
    return { rows: [] };
  });
}

const actualizaciones = () => consulta.mock.calls.filter(([s]) => /UPDATE bancos_movimientos SET poliza_id/.test(String(s)));

describe('póliza automática de rendimientos', () => {
  it('cargo al banco por lo que entró, cargo al ISR, abono al bruto — y cuadra', async () => {
    monta();
    const [r] = await contabilizarAutomaticas(EMPRESA, ESTADO);
    expect(r).toMatchObject({ tipo: 'rendimientos', estado: 'HECHA', folio: 7 });
    const p = poliza.mock.calls[0][1];
    expect(p).toMatchObject({ tipo: 'INGRESO', fecha: '2026-12-04', regla: 'tesoreria_rendimientos',
      origen_uuid: 'BANCO-REND:cta-inv:2026-12-01:2026-12-04' });
    expect(p.lineas).toEqual([
      expect.objectContaining({ account_id: 'c-102-inv', cargo: 13.1 }),
      expect.objectContaining({ account_id: 'c-isr', cargo: 1.05 }),
      expect.objectContaining({ account_id: 'c-intereses', abono: 14.15 }),
    ]);
    const cargos = p.lineas.reduce((a: number, l: any) => a + (l.cargo || 0), 0);
    const abonos = p.lineas.reduce((a: number, l: any) => a + (l.abono || 0), 0);
    expect(Math.round(cargos * 100)).toBe(Math.round(abonos * 100));
    expect(actualizaciones()).toHaveLength(4);   // los cuatro renglones quedan amarrados
  });

  it('sin la cuenta de intereses NO asienta: espera y dice cuál falta', async () => {
    monta({ config: { cuenta_isr_retenido_id: 'c-isr' } });
    consulta.mockImplementation(((orig) => async (sql: string, args: any[]) => {
      if (/FROM accounting_accounts/.test(String(sql))) return { rows: args?.[0] ? [{ ok: 1 }] : [] };
      return orig(sql, args);
    })(consulta.getMockImplementation()!));
    const [r] = await contabilizarAutomaticas(EMPRESA, ESTADO);
    expect(r.estado).toBe('ESPERA');
    expect(r.mensaje).toMatch(/intereses ganados/);
    expect(poliza).not.toHaveBeenCalled();
    expect(actualizaciones()).toHaveLength(0);
  });

  it('reintentar no duplica: si la llave ya existe, se amarra a esa póliza', async () => {
    monta({ ya: { id: 'pol-vieja', folio: 3 } });
    const [r] = await contabilizarAutomaticas(EMPRESA, ESTADO);
    expect(r).toMatchObject({ estado: 'YA_ESTABA', folio: 3 });
    expect(poliza).not.toHaveBeenCalled();
    expect(actualizaciones().every(([, args]) => args[1] === 'pol-vieja')).toBe(true);
  });

  it('si una parte ya se contabilizó a mano, no se arma encima', async () => {
    monta({ movs: RENGLONES.map((m, i) => (i === 0 ? { ...m, poliza_id: 'manual' } : m)) });
    const [r] = await contabilizarAutomaticas(EMPRESA, ESTADO);
    expect(r.estado).toBe('AVISO');
    expect(poliza).not.toHaveBeenCalled();
  });

  it('periodo cerrado: no se asienta', async () => {
    monta({ cerrado: true });
    const [r] = await contabilizarAutomaticas(EMPRESA, ESTADO);
    expect(r.estado).toBe('ERROR');
    expect(poliza).not.toHaveBeenCalled();
  });
});
