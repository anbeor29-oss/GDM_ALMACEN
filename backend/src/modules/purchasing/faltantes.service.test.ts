/** Qué entra en Compras → Faltantes. */
jest.mock('../../config/database', () => ({ query: jest.fn().mockResolvedValue({ rows: [] }) }));

import { query } from '../../config/database';
import { listarFaltantes } from './faltantes.service';

const sql = () => String((query as jest.Mock).mock.calls[0][0]).replace(/\s+/g, ' ');

test('un servicio sin mínimo no sale como agotado', async () => {
  await listarFaltantes('empresa');
  expect(sql()).toContain(`AND (ws.stock_minimum > 0 OR COALESCE(pr.unit_code, '') NOT IN ('E48', 'ACT'))`);
});

test.each([[undefined, 2], [0, 0], ['3' as any, 3], [-1, 0], [NaN, 2]])('margen %p → %p', async (margen, usado) => {
  await listarFaltantes('empresa', margen as any);
  expect((query as jest.Mock).mock.calls[0][1]).toEqual(['empresa', usado]);
});
