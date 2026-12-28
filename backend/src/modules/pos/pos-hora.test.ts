/**
 * El dia del mostrador va de medianoche a medianoche DE MEXICO (ERRORES #213).
 *
 * En Render la base corre en UTC: lo vendido despues de las 18:00 no salia en las ventas de
 * hoy y se facturaba al dia siguiente; el ultimo del mes, con el mes equivocado. Que la
 * cuenta salga bien se prueba contra Postgres en `scripts/ensayo/hora-mexico.ts`; aqui se
 * cuida lo que se podria deshacer sin que nada truene.
 */
jest.mock('../../config/database', () => ({ query: jest.fn(), transaction: jest.fn(), transactionQuery: jest.fn() }));

import * as fs from 'fs';
import * as path from 'path';
import { closeDayAllCompanies } from './pos.service';
import { estadoDeVenta } from './pos-cambios.service';

const { query } = require('../../config/database');

beforeEach(() => query.mockReset());
afterEach(() => jest.useRealTimers());

const sonLas = (iso: string) => jest.useFakeTimers().setSystemTime(new Date(iso));

describe('el corte y las horas', () => {
  it.each(['pos.routes.ts', 'pos.service.ts', 'pos-cambios.service.ts'])(
    '%s no usa el dia ni la hora de la base', (f) => {
      const t = fs.readFileSync(path.join(__dirname, f), 'utf8');
      expect(t).toContain('enElDiaMx(');
      expect(t.match(/(?:sold_at|created_at)::date/g) || []).toEqual([]);
      /* Cruda, `pg` la entrega como Date: en UTC sale seis horas adelante, y el aviso al
       * cajero decia «Venta del 27/ec/Sun». */
      expect(t.match(/\b[srv]\.(?:sold_at|created_at)(?:,|\s+AS\b)|, sold_at`/g) || []).toEqual([]);
    });
});

describe('el cierre de las 23:55', () => {
  const cerrados = () => query.mock.calls
    .filter(([sql]: [string]) => /FROM pos_sales/.test(sql)).map(([, p]: [string, any[]]) => p.join(' '));

  const conVentas = (ventas: (dia: string) => any[]) => query.mockImplementation(
    async (sql: string, p: any[]) => ({
      rows: /FROM companies/.test(sql) ? [{ id: 'A' }, { id: 'B' }] : ventas(p[1]),
    }));

  beforeEach(() => sonLas('2027-01-01T05:55:00Z'));       // 31/12/2026 23:55 en Mexico

  it('cierra lo que quedo de ayer y luego hoy, en cada empresa', async () => {
    conVentas(() => []);
    await closeDayAllCompanies();
    expect(cerrados()).toEqual(['A 2026-12-30', 'A 2026-12-31', 'B 2026-12-30', 'B 2026-12-31']);
  });

  it('si lo de ayer falla, hoy se cierra igual', async () => {
    conVentas((dia) => { if (dia === '2026-12-30') throw new Error('se cayo'); return []; });
    await closeDayAllCompanies();
    expect(cerrados()).toEqual(['A 2026-12-30', 'A 2026-12-31', 'B 2026-12-30', 'B 2026-12-31']);
  });
});

describe('lo que lee el cajero antes de un cambio', () => {
  /* Contesta como `pg`: texto si se le pide con TO_CHAR; la columna a secas, como Date. */
  const aviso = async (hora: string) => {
    query.mockImplementation(async (sql: string) => ({
      rows: /FROM pos_sales s/.test(sql) ? [{
        id: 'V', status: 'OPEN', total: '100',
        sold_at: /TO_CHAR\(s\.sold_at/.test(sql) ? hora : new Date(hora),
      }] : [],
    }));
    const r = await estadoDeVenta('A', 'V');
    return [r.esDeHoy, r.aviso.split(':')[0]];
  };

  it('la venta de hoy es de hoy, aunque en UTC ya sea manana', async () => {
    sonLas('2026-12-27T01:30:00Z');                       // 26/12/2026 19:30 en Mexico
    expect(await aviso('2026-12-26 19:10')).toEqual([true, 'Venta de hoy sin facturar']);
  });

  it('y la de otro dia trae su fecha', async () => {
    sonLas('2026-12-27T01:30:00Z');
    expect(await aviso('2026-12-23 19:00'))
      .toEqual([false, 'Venta del 23/12/2026 cuyo día no se ha cerrado']);
  });
});
