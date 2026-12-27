/**
 * EL KARDEX CORTA EL MES EN MEXICO.
 *
 * `inventory_movements.created_at` no tiene zona y la base de Render corre en UTC: un
 * movimiento del 31 a las 19:00 aparecia en el mes siguiente y faltaba en el saldo con que
 * cierra el suyo (ERRORES #210). Que los numeros cuadren lo comprueba
 * `scripts/ensayo/hora-mexico.ts` contra Postgres; aqui se cuida que ninguna de sus tres
 * puertas vuelva a cortar sola, ni lo que Produccion saca del kardex: el costo de ventas
 * del mes y su papel de trabajo.
 */
import fs from 'fs';
import path from 'path';

jest.mock('../../config/database', () => ({ query: jest.fn() }));

import { query } from '../../config/database';
import { kardexDeProducto } from './kardex.service';
import { inicioEnMexico } from '../../utils/fecha-mx';

const q = query as unknown as jest.Mock;

describe('EL MES DEL KARDEX', () => {
  it('empieza y termina a las 00:00 de Mexico, y el saldo inicial corta en el mismo punto', async () => {
    q.mockReset().mockImplementation(async (sql: string) =>
      ({ rows: /FROM products/.test(sql) ? [{ id: 'p1' }] : /AS saldo\b/.test(sql) ? [{ saldo: '0' }] : [] }));
    await kardexDeProducto({ companyId: 'c1', productId: 'p1', anio: 2026, mes: 12 });

    const sql = (patron: RegExp) => q.mock.calls.map((c) => c[0]).find((s) => patron.test(s));
    const empieza = inicioEnMexico('$3::date');
    expect(sql(/AS saldo\b/)).toContain(`m.created_at < ${empieza}`);
    expect(sql(/AS fecha/)).toContain(`m.created_at >= ${empieza}`);
    expect(sql(/AS fecha/)).toContain(
      `m.created_at <  ${inicioEnMexico("$3::date + INTERVAL '1 month'")}`);
  });

  const lee = (f: string) => fs.readFileSync(path.join(__dirname, f), 'utf8');
  const CON_FECHA = ['kardex.service.ts', 'inventory.routes.ts', 'inventory-export.service.ts',
    '../produccion/papel-trabajo.service.ts'];

  it.each([...CON_FECHA, '../produccion/contabilidad.service.ts'])(
    '%s no corta con el dia de la base', (f) => {
      expect(lee(f).match(/m\.created_at\s*(?:>=|<)\s*\$\{/g)!.length).toBeGreaterThanOrEqual(2);
      expect(lee(f).match(/\b[mc]\.created_at\s*(?:>=|<)(?!\s*\$\{)/g) || []).toEqual([]);
    });

  it.each(CON_FECHA)('%s no manda la fecha de la base', (f) => {
    const loQueManda = lee(f).replace(/ORDER BY .*/g, '');
    expect(loQueManda).toContain("enMexicoSinZona('m.created_at')");
    expect(loQueManda.match(/DATE\(m\.created_at\)|\bm\.created_at,/g) || []).toEqual([]);
  });
});
