/** Suministros del centro de trabajo: situación, sugerido y pedidos. */
jest.mock('../../config/database', () => ({
  query: jest.fn().mockResolvedValue({ rows: [] }),
  transaction: jest.fn(),
  transactionQuery: jest.fn(),
}));

import { query } from '../../config/database';
import {
  situacionDe, sugeridoDe, transicionValida, listarSuministros, crearSuministro, crearPedidos,
} from './suministros.service';

describe('situación', () => {
  test.each([
    [0, 5, 'agotado'],
    [0, 0, 'agotado'],
    [5, 5, 'bajo'],
    [3, 5, 'bajo'],
    [7, 5, 'cerca'],
    [7.5, 5, 'ok'],
    [10, 0, 'ok'],
  ])('existencia %p con mínimo %p → %p', (e, m, s) => {
    expect(situacionDe(e as number, m as number)).toBe(s);
  });
  test('margen 0: sólo lo que ya tocó el mínimo', () => {
    expect(situacionDe(6, 5, 0)).toBe('ok');
  });
});

describe('sugerido', () => {
  test('lo que falta para el máximo', () => expect(sugeridoDe(3, 12)).toBe(9));
  test('sin máximo no inventa', () => expect(sugeridoDe(0, 0)).toBe(0));
  test('arriba del máximo, cero', () => expect(sugeridoDe(15, 12)).toBe(0));
});

test('transiciones: recibido y cancelado no se mueven', () => {
  expect(transicionValida('PENDIENTE', 'PEDIDO')).toBe(true);
  expect(transicionValida('PEDIDO', 'RECIBIDO')).toBe(true);
  expect(transicionValida('RECIBIDO', 'CANCELADO')).toBe(false);
  expect(transicionValida('CANCELADO', 'PEDIDO')).toBe(false);
  expect(transicionValida('PEDIDO', 'PENDIENTE')).toBe(false);
});

test('la lista es de UNA empresa y descuenta lo que ya viene en camino', async () => {
  (query as jest.Mock).mockResolvedValueOnce({
    rows: [{ id: 'a', existencia: 2, minimo: 4, maximo: 10, en_camino: 0 }],
  });
  const r = await listarSuministros('empresa-1');
  const sql = String((query as jest.Mock).mock.calls.at(-1)[0]).replace(/\s+/g, ' ');
  expect(sql).toContain('s.company_id = $1 AND s.deleted_at IS NULL');
  expect(sql).toContain(`p.estado IN ('PENDIENTE','PEDIDO')`);
  expect((query as jest.Mock).mock.calls.at(-1)[1]).toEqual(['empresa-1']);
  expect(r[0]).toMatchObject({ situacion: 'bajo', sugerido: 8 });
});

describe('validación al dar de alta', () => {
  test('sin nombre', async () => {
    await expect(crearSuministro('e', { nombre: '  ' })).rejects.toThrow('nombre');
  });
  test('categoría inventada', async () => {
    await expect(crearSuministro('e', { nombre: 'Café', categoria: 'COMIDA' })).rejects.toThrow('Categoría');
  });
  test('negativos', async () => {
    await expect(crearSuministro('e', { nombre: 'Café', minimo: -1 })).rejects.toThrow('negativo');
  });
  test('máximo menor que el mínimo', async () => {
    await expect(crearSuministro('e', { nombre: 'Café', minimo: 5, maximo: 2 })).rejects.toThrow('máximo');
  });
});

test('un pedido sin cantidad no se genera', async () => {
  await expect(crearPedidos('e', [])).rejects.toThrow('Marca');
  await expect(crearPedidos('e', [{ suministroId: 'a', cantidad: 0 }])).rejects.toThrow('cantidad');
});
