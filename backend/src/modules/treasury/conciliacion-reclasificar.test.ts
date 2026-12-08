/**
 * Reclasificar líneas del auxiliar de la 102.
 *
 * El caso: el auxiliar trae un pago que el estado de cuenta no tiene y no va a
 * tener. Como partida en tránsito se quedaría ahí para siempre. Se saca de la
 * 102 a otra cuenta con UNA póliza de diario, sin tocar la original.
 *
 * Lo que se prueba es el ASIENTO y, sobre todo, que el renglón NUEVO de la 102
 * no se quede a su vez en tránsito: el viejo y el nuevo entran juntos al grupo
 * de conciliación, que es lo que los saca a los dos de la lista de pendientes.
 */
jest.mock('../../config/database', () => ({ query: jest.fn() }));
jest.mock('../accounting/polizas.service', () => ({ crearPoliza: jest.fn() }));
jest.mock('../accounting/catalogo-terceros.service', () => ({ resolverOCrearSubcuentaTercero: jest.fn() }));
jest.mock('../nomina/conceptos-cuenta.service', () => ({ conceptosConCuenta: jest.fn() }));
jest.mock('../../utils/reporte-pdf', () => ({ reporteTablaPdf: jest.fn() }));

import { query } from '../../config/database';
import { crearPoliza } from '../accounting/polizas.service';
import { reclasificarLineas, deshacerGrupo } from './conciliacion-contable.service';

const consulta = query as unknown as jest.Mock;
const poliza = crearPoliza as unknown as jest.Mock;

const EMPRESA = '11111111-1111-1111-1111-111111111111';
const BANCO = 'cta-102-bbva';
const DESTINO = 'cta-205-acreedores';
const GRUPO = 'grupo-nuevo-1';

/** Una línea del auxiliar de la 102, como la devuelve el SELECT del servicio. */
const linea = (id: string, folio: number, fecha: string, cargo: number, abono: number, extra: any = {}) => ({
  id, entry_id: `e-${id}`, account_id: BANCO, concepto: `Pago ${id}`, cargo, abono, fecha, folio, ...extra,
});

function montarBase(datos: { lns?: any[]; yaUsadas?: any[]; nuevas?: any[] }) {
  const lns = datos.lns || [];
  consulta.mockImplementation(async (sql: string) => {
    const s = String(sql);
    if (/FROM journal_lines l JOIN journal_entries e/.test(s)) return { rows: lns, rowCount: lns.length };
    if (/FROM accounting_accounts/.test(s)) return { rows: [{ ok: 1 }], rowCount: 1 };
    if (/FROM bancos_conciliacion_lineas WHERE company_id=\$1 AND line_id/.test(s)) {
      const u = datos.yaUsadas || [];
      return { rows: u, rowCount: u.length };
    }
    if (/gen_random_uuid/.test(s)) return { rows: [{ id: GRUPO }], rowCount: 1 };
    if (/SELECT id FROM journal_lines WHERE entry_id=\$1 AND account_id=\$2/.test(s)) {
      const n = datos.nuevas || [];
      return { rows: n, rowCount: n.length };
    }
    return { rows: [], rowCount: 0 };
  });
}

const lineas = () => (poliza.mock.calls[poliza.mock.calls.length - 1][1].lineas as any[]);
const asiento = () => poliza.mock.calls[poliza.mock.calls.length - 1][1];
const suma = (lado: 'cargo' | 'abono') =>
  Math.round(lineas().reduce((a, l) => a + Number(l[lado] || 0), 0) * 100) / 100;
/** Los INSERT al grupo, con el id de línea que metieron. */
const metidasAlGrupo = () => consulta.mock.calls
  .filter((c) => /INSERT INTO bancos_conciliacion_lineas/.test(String(c[0])))
  .map((c) => c[1][2]);

beforeEach(() => {
  jest.clearAllMocks();
  poliza.mockResolvedValue({ id: 'pol-reclas', folio: 501 });
});

describe('el asiento de la reclasificacion', () => {
  it('una linea que ABONA la 102 se revierte con un CARGO y abona a la cuenta destino', async () => {
    montarBase({ lns: [linea('l1', 218, '2026-10-28', 0, 171.07)], nuevas: [{ id: 'n1' }] });
    const r = await reclasificarLineas(EMPRESA, ['l1'], { cuentaDestinoId: DESTINO });

    expect(r).toMatchObject({ ok: true, folio: 501, lineas: 1, total: 171.07, grupo: GRUPO });
    expect(lineas()).toEqual([
      { account_id: BANCO, cargo: 171.07, concepto: expect.stringContaining('#218') },
      { account_id: DESTINO, abono: 171.07, concepto: expect.stringContaining('#218') },
    ]);
    expect(suma('cargo')).toBe(suma('abono'));
    expect(asiento().tipo).toBe('DIARIO');
  });

  it('una linea que CARGA la 102 se revierte al reves', async () => {
    montarBase({ lns: [linea('l1', 300, '2026-10-28', 980.5, 0)], nuevas: [{ id: 'n1' }] });
    await reclasificarLineas(EMPRESA, ['l1'], { cuentaDestinoId: DESTINO });

    expect(lineas()).toEqual([
      { account_id: BANCO, abono: 980.5, concepto: expect.any(String) },
      { account_id: DESTINO, cargo: 980.5, concepto: expect.any(String) },
    ]);
    expect(suma('cargo')).toBe(suma('abono'));
  });

  it('varias lineas van en UNA sola poliza, cada una con su renglon y su folio', async () => {
    montarBase({
      lns: [linea('l1', 218, '2026-10-28', 0, 171.07), linea('l2', 219, '2026-10-30', 0, 50)],
      nuevas: [{ id: 'n1' }, { id: 'n2' }],
    });
    const r = await reclasificarLineas(EMPRESA, ['l1', 'l2'], { cuentaDestinoId: DESTINO });

    expect(poliza).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ lineas: 2, total: 221.07 });
    expect(lineas()).toHaveLength(4);
    expect(lineas()[0].concepto).toContain('#218');
    expect(lineas()[2].concepto).toContain('#219');
    expect(suma('cargo')).toBe(suma('abono'));
  });

  it('la fecha por omision es la de la ULTIMA linea, y el concepto se respeta', async () => {
    montarBase({
      lns: [linea('l1', 218, '2026-10-28', 0, 171.07), linea('l2', 219, '2026-11-02', 0, 50)],
      nuevas: [{ id: 'n1' }],
    });
    await reclasificarLineas(EMPRESA, ['l1', 'l2'], { cuentaDestinoId: DESTINO, concepto: 'Se pago de la otra cuenta' });
    expect(asiento().fecha).toBe('2026-11-02');
    expect(asiento().concepto).toBe('Se pago de la otra cuenta');

    montarBase({ lns: [linea('l1', 218, '2026-10-28', 0, 171.07)], nuevas: [{ id: 'n1' }] });
    await reclasificarLineas(EMPRESA, ['l1'], { cuentaDestinoId: DESTINO, fecha: '2026-11-30' });
    expect(asiento().fecha).toBe('2026-11-30');
  });
});

describe('el renglon nuevo tampoco puede quedarse en transito', () => {
  it('mete al grupo la linea VIEJA y la NUEVA de la 102', async () => {
    montarBase({
      lns: [linea('l1', 218, '2026-10-28', 0, 171.07)],
      nuevas: [{ id: 'n1' }],
    });
    await reclasificarLineas(EMPRESA, ['l1'], { cuentaDestinoId: DESTINO });

    // Sin la nueva, el renglón que acaba de nacer en la 102 pediría contraparte
    // en el banco y la conciliación nunca cerraría.
    expect(metidasAlGrupo()).toEqual(['l1', 'n1']);
  });

  it('el grupo queda en el origen de la poliza, para que deshacerlo sepa cual borrar', async () => {
    montarBase({ lns: [linea('l1', 218, '2026-10-28', 0, 171.07)], nuevas: [{ id: 'n1' }] });
    await reclasificarLineas(EMPRESA, ['l1'], { cuentaDestinoId: DESTINO });
    expect(asiento().origen_uuid).toBe(`BANCO:RECLAS:${GRUPO}`);
    expect(asiento().regla).toBe('conciliacion_reclasificacion');
  });
});

describe('lo que NO se deja pasar', () => {
  it('sin cuenta destino no hay a donde mandarlo', async () => {
    consulta.mockImplementation(async (sql: string) =>
      /FROM accounting_accounts/.test(String(sql)) ? { rows: [], rowCount: 0 } : { rows: [], rowCount: 0 });
    const r = await reclasificarLineas(EMPRESA, ['l1'], { cuentaDestinoId: '' });
    expect(r).toEqual({ error: expect.stringContaining('cuenta a la que se reclasifica') });
    expect(poliza).not.toHaveBeenCalled();
  });

  it('la cuenta destino no puede ser la misma de la que sale', async () => {
    montarBase({ lns: [linea('l1', 218, '2026-10-28', 0, 171.07)] });
    const r = await reclasificarLineas(EMPRESA, ['l1'], { cuentaDestinoId: BANCO });
    expect(r).toEqual({ error: expect.stringContaining('la misma de la que sale') });
    expect(poliza).not.toHaveBeenCalled();
  });

  it('dos cuentas distintas dejarian dos auxiliares sin explicar', async () => {
    montarBase({
      lns: [linea('l1', 218, '2026-10-28', 0, 171.07),
            linea('l2', 219, '2026-10-29', 0, 50, { account_id: 'otra-102' })],
    });
    const r = await reclasificarLineas(EMPRESA, ['l1', 'l2'], { cuentaDestinoId: DESTINO });
    expect(r).toEqual({ error: expect.stringContaining('cuentas distintas') });
  });

  it('una linea ya conciliada en otro grupo no se reusa: se contaria dos veces', async () => {
    montarBase({
      lns: [linea('l1', 218, '2026-10-28', 0, 171.07)],
      yaUsadas: [{ line_id: 'l1' }],
    });
    const r = await reclasificarLineas(EMPRESA, ['l1'], { cuentaDestinoId: DESTINO });
    expect(r).toEqual({ error: expect.stringContaining('ya están conciliadas en otro grupo') });
    expect(poliza).not.toHaveBeenCalled();
  });

  it('si una linea ya no existe, la pantalla esta vieja y no se adivina', async () => {
    montarBase({ lns: [linea('l1', 218, '2026-10-28', 0, 171.07)] });
    const r = await reclasificarLineas(EMPRESA, ['l1', 'l2'], { cuentaDestinoId: DESTINO });
    expect(r).toEqual({ error: expect.stringContaining('recarga la pantalla') });
  });

  it('una linea en cero no se asienta', async () => {
    montarBase({ lns: [linea('l1', 218, '2026-10-28', 0, 0)] });
    const r = await reclasificarLineas(EMPRESA, ['l1'], { cuentaDestinoId: DESTINO });
    expect(r).toEqual({ error: expect.stringContaining('va en cero') });
  });
});

describe('deshacer el grupo', () => {
  it('borra la poliza de la reclasificacion, porque nacio aqui', async () => {
    const sqls: string[] = [];
    consulta.mockImplementation(async (sql: string) => {
      const s = String(sql);
      sqls.push(s);
      if (/SELECT id FROM journal_entries WHERE company_id=\$1 AND origen_uuid=\$2/.test(s)) {
        return { rows: [{ id: 'pol-reclas' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    const r = await deshacerGrupo(EMPRESA, GRUPO);
    expect(r).toMatchObject({ ok: true, polizaBorrada: true });
    expect(sqls.some((s) => /DELETE FROM journal_entries/.test(s))).toBe(true);
  });

  it('un COTEJO normal no tiene poliza propia y no se borra nada de la contabilidad', async () => {
    const sqls: string[] = [];
    consulta.mockImplementation(async (sql: string) => {
      sqls.push(String(sql));
      return { rows: [], rowCount: 0 };
    });
    const r = await deshacerGrupo(EMPRESA, 'grupo-de-cotejo');
    expect(r).toMatchObject({ ok: true, polizaBorrada: false });
    expect(sqls.some((s) => /DELETE FROM journal_entries/.test(s))).toBe(false);
  });
});
