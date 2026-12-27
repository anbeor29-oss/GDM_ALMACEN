/**
 * Las tasas: qué se guarda, cuál rige y de quién son.
 */
jest.mock('../../config/database', () => ({ query: jest.fn() }));
jest.mock('./conceptos-cuenta.service', () => ({ conceptosConCuenta: jest.fn().mockResolvedValue([]) }));

import * as fs from 'fs';
import * as path from 'path';
import { query } from '../../config/database';
import { conceptosConCuenta } from './conceptos-cuenta.service';
import * as isn from './isn.service';

const q = query as unknown as jest.Mock;
const EMPRESA = '11111111-1111-4111-8111-111111111111';
const TASA = '22222222-2222-4222-8222-222222222222';
const plano = (s: string) => s.replace(/\s+/g, ' ');
const llamada = (patron: RegExp) => q.mock.calls.find((c) => patron.test(c[0]));

beforeEach(() => {
  q.mockReset();
  q.mockResolvedValue({ rows: [], rowCount: 0 });
  (conceptosConCuenta as jest.Mock).mockResolvedValue([]);
});

describe('cuál rige', () => {
  test('la más reciente de cada estado que ya empezó en la fecha de pago, y sólo de esta empresa', async () => {
    q.mockResolvedValueOnce({ rows: [{ estado: 'JAL', tasa: '3.00', desde: '2026-01-01', excluye: [] }] });
    const r = await isn.vigentesEn(EMPRESA, '2026-12-31');
    const [sql, args] = q.mock.calls[0];
    expect(plano(sql)).toContain('DISTINCT ON (estado)');
    expect(plano(sql)).toContain('WHERE company_id = $1 AND desde <= $2::date ORDER BY estado, desde DESC');
    expect(args).toEqual([EMPRESA, '2026-12-31']);
    expect(r).toEqual({ vigentes: [expect.objectContaining({ estado: 'JAL' })], capturadas: 1 });
    expect(q).toHaveBeenCalledTimes(1);
  });

  test('si ninguna rige, se averigua si hay capturadas: el aviso no es el mismo', async () => {
    q.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ n: 2 }] });
    const r = await isn.deRecibos(EMPRESA, '2025-12-31', [
      { estado: 'JAL', percepciones: [{ clave: '001', gravado: 100 }], deducciones: [] }]);
    expect(q.mock.calls[1][1]).toEqual([EMPRESA]);
    expect(r.avisos[0]).toMatch(/empiezan después/);
  });
});

describe('guardar', () => {
  const bueno = { estado: 'JAL', tasa: '3', desde: '2026-01-01', excluye: ['025', '003'] };

  test('la tasa viaja como texto con dos decimales, y repetir estado y fecha la corrige', async () => {
    await isn.guardar(EMPRESA, bueno, TASA);
    const [sql, args] = llamada(/INSERT INTO nomina_isn_tasas/)!;
    expect(args).toEqual([EMPRESA, 'JAL', '3.00', '2026-01-01', ['003', '025'], TASA]);
    expect(plano(sql)).toContain('ON CONFLICT (company_id, estado, desde) DO UPDATE SET tasa = EXCLUDED.tasa');
    expect(plano(sql)).toContain('excluye = EXCLUDED.excluye');
  });

  test.each([
    ['sin estado', { ...bueno, estado: '' }, /Elige el estado/],
    ['con un estado que no existe', { ...bueno, estado: 'ZZZ' }, /no es un estado/],
    ['con coma', { ...bueno, tasa: '3,00' }, /3\.00/],
    ['con dos enteros', { ...bueno, tasa: '15' }, /0\.00 a 9\.99/],
    ['sin fecha', { ...bueno, desde: '' }, /DD\/MM\/AAAA/],
    ['con un 31 de febrero', { ...bueno, desde: '2026-02-31' }, /DD\/MM\/AAAA/],
    ['con el sueldo fuera de la base', { ...bueno, excluye: ['001'] }, /base del impuesto/],
  ])('%s no escribe nada', async (_caso, datos, mensaje) => {
    await expect(isn.guardar(EMPRESA, datos)).rejects.toMatchObject({
      statusCode: 400, message: expect.stringMatching(mensaje),
    });
    expect(q).not.toHaveBeenCalled();
  });
});

describe('quitar', () => {
  test('sólo la de esta empresa', async () => {
    q.mockResolvedValueOnce({ rowCount: 1, rows: [] });
    await isn.quitar(EMPRESA, TASA);
    const [sql, args] = q.mock.calls[0];
    expect(plano(sql)).toContain('DELETE FROM nomina_isn_tasas WHERE id = $1 AND company_id = $2');
    expect(args).toEqual([TASA, EMPRESA]);
  });

  test('la que no existe, o es de otra empresa, contesta 404', async () => {
    await expect(isn.quitar(EMPRESA, TASA)).rejects.toMatchObject({ statusCode: 404 });
  });

  test('un id que no es uuid no llega a la base', async () => {
    await expect(isn.quitar(EMPRESA, 'x')).rejects.toMatchObject({ statusCode: 404 });
    expect(q).not.toHaveBeenCalled();
  });
});

test('la pantalla recibe los estados con gente y sin tasa, y las cuentas de la póliza', async () => {
  (conceptosConCuenta as jest.Mock).mockResolvedValue([
    { grupo: 'PROVISION', clave: 'ISN_G', cuenta: '601.29' },
    { grupo: 'PROVISION', clave: 'ISN_P', cuenta: null },
  ]);
  q.mockImplementation(async (sql: string) => {
    if (/FROM nomina_isn_tasas t/.test(sql)) {
      return { rows: [{ id: TASA, estado: 'JAL', tasa: '3.00', desde: '2026-01-01', excluye: [], vigente: true }] };
    }
    if (/FROM nomina_empleados/.test(sql)) {
      return { rows: [
        { estado: 'JAL', trabajadores: 12 }, { estado: 'NLE', trabajadores: 3 }, { estado: null, trabajadores: 2 },
      ] };
    }
    return { rows: [] };
  });
  const r = await isn.obtener(EMPRESA);
  expect(r.estados).toHaveLength(32);
  expect(r.tasas).toEqual([expect.objectContaining({ nombre: 'Jalisco', tasa: '3.00', trabajadores: 12, vigente: true })]);
  expect(r.sinTasa).toEqual([{ estado: 'NLE', nombre: 'Nuevo León', trabajadores: 3 }]);
  expect(r.sinEstado).toBe(2);
  expect(r.cuentas).toEqual({ gasto: '601.29', pasivo: null });
  /* Todas las consultas van amarradas a la empresa. */
  for (const [sql, args] of q.mock.calls) {
    expect(plano(sql)).toMatch(/company_id = \$1/);
    expect(args[0]).toBe(EMPRESA);
  }
});

describe('el estado queda congelado en el recibo', () => {
  /* Los dos lugares que escriben recibos calculados por NEXO. Se cuenta columna
   * contra parámetro: agregar una columna sin su valor truena hasta producción. */
  test.each(['cierre.service.ts', 'ptu.service.ts'])('%s guarda la entidad del trabajador', (archivo) => {
    const t = fs.readFileSync(path.resolve(__dirname, archivo), 'utf8');
    const m = /INSERT INTO nomina_recibos\s*\(([^)]*)\)\s*VALUES\s*\(([\s\S]*?)\)\s*ON CONFLICT/.exec(t);
    expect(m).not.toBeNull();
    const columnas = m![1].split(',').map((c) => c.trim());
    const valores = m![2].split(',').map((c) => c.trim());
    expect(columnas).toContain('entidad_federativa');
    expect(valores).toHaveLength(columnas.length);
    expect(valores[columnas.indexOf('entidad_federativa')]).toBe(`$${columnas.length}`);
    expect(t.slice(m!.index)).toMatch(/xml, e\.email \|\| null, e\.entidad_federativa \|\| null,\s*\]/);
  });
});
