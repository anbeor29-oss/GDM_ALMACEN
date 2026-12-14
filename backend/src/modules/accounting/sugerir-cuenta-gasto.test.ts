/**
 * La sugerencia de cuenta de gasto: aprende de lo que la empresa ya decidió.
 *
 * Lo que hay que probar no es el SQL —eso lo verifica el EXPLAIN— sino las
 * reglas que, si fallan, meten gastos en la cuenta equivocada sin avisar:
 *
 *   1. que gane la cuenta MÁS USADA, y a empate la MÁS RECIENTE,
 *   2. que NO se pise una cuenta puesta a mano,
 *   3. que sin historia NO se invente nada (ni se arrastre la del renglón de
 *      arriba, que es la tentación obvia),
 *   4. que una sugerencia que apunta a una cuenta borrada no se aplique.
 */
import * as fs from 'fs';
import * as path from 'path';

jest.mock('../../config/database', () => ({ query: jest.fn() }));
import { query } from '../../config/database';
import { sugerenciasCuentaGasto, aplicarSugerenciasCuentaGasto } from './sugerir-cuenta-gasto.service';

const consulta = query as unknown as jest.Mock;
const EMPRESA = 'emp-1';

/** Una fila como la devuelve el DISTINCT ON: ya es la ganadora de su RFC. */
const fila = (rfc: string, codigo: string, veces: number, ultima: string, nombre = 'GASTOS VARIOS', distintas = 1) =>
  ({ rfc_emisor: rfc, codigo, veces, ultima, nombre, distintas });

beforeEach(() => jest.clearAllMocks());

describe('qué se propone', () => {
  it('arma el mapa por RFC con su evidencia', async () => {
    consulta.mockResolvedValue({ rows: [
      fila('PIN010101AA1', '6-10-10-004', 7, '2026-11-12', 'RENTA'),
      fila('WAL9709244W4', '6-10-10-048', 3, '2026-11-20', 'COMBUSTIBLE', 2),
    ] });
    const m = await sugerenciasCuentaGasto(EMPRESA);
    expect(m['PIN010101AA1']).toEqual({
      rfc: 'PIN010101AA1', codigo: '6-10-10-004', nombre: 'RENTA',
      veces: 7, ultima: '2026-11-12', distintas: 1,
    });
    /* `distintas` > 1 avisa de que a ese proveedor se le han puesto cuentas
     * diferentes: la propuesta es la más usada, pero no es unánime. */
    expect(m['WAL9709244W4'].distintas).toBe(2);
  });

  it('marca sin nombre la cuenta que ya no está en el catálogo', async () => {
    /* Si se callara, el clic de «usar» guardaría un código muerto. */
    consulta.mockResolvedValue({ rows: [fila('PIN010101AA1', '6-99-99-999', 4, '2026-10-01', null as any)] });
    const m = await sugerenciasCuentaGasto(EMPRESA);
    expect(m['PIN010101AA1'].nombre).toBe('');
  });

  it('pide SÓLO los recibidos con cuenta puesta, y de esta empresa', async () => {
    consulta.mockResolvedValue({ rows: [] });
    await sugerenciasCuentaGasto(EMPRESA);
    const sql = String(consulta.mock.calls[0][0]);
    expect(sql).toMatch(/direccion = 'recibidos'/);
    expect(sql).toMatch(/cuenta_contable_2 IS NOT NULL/);
    expect(sql).toMatch(/company_id = \$1/);
    /* El desempate: más usada, y a igualdad la más reciente. */
    expect(sql).toMatch(/ORDER BY x\.rfc_emisor, x\.veces DESC, x\.ultima DESC/);
    expect(consulta.mock.calls[0][1]).toEqual([EMPRESA]);
  });
});

describe('qué se aplica', () => {
  /** Encola: primero los documentos sin cuenta, luego el mapa de sugerencias. */
  function conDocs(docs: any[], sugs: any[]) {
    consulta.mockReset();
    consulta.mockImplementation(async (sql: string) => {
      const s = String(sql);
      if (/SELECT id, rfc_emisor/.test(s)) return { rows: docs, rowCount: docs.length };
      if (/DISTINCT ON/.test(s)) return { rows: sugs, rowCount: sugs.length };
      if (/^UPDATE/.test(s.trim())) return { rows: [], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
  }

  it('pone la sugerencia en los que no tienen cuenta', async () => {
    conDocs(
      [{ id: 'd1', rfc_emisor: 'PIN010101AA1' }, { id: 'd2', rfc_emisor: 'PIN010101AA1' }],
      [fila('PIN010101AA1', '6-10-10-004', 7, '2026-11-12', 'RENTA')]);
    const r = await aplicarSugerenciasCuentaGasto(EMPRESA, ['d1', 'd2']);
    expect(r).toEqual({ aplicadas: 2, sinHistoria: 0, cuentaPerdida: 0 });
  });

  it('NUNCA pisa una cuenta puesta a mano', async () => {
    /* Doble candado: el SELECT sólo trae los vacíos y el UPDATE lo vuelve a
     * exigir. Apartarse del histórico es justo la decisión que hay que
     * respetar, y es la que una estadística se llevaría por delante. */
    conDocs([], [fila('PIN010101AA1', '6-10-10-004', 7, '2026-11-12')]);
    const r = await aplicarSugerenciasCuentaGasto(EMPRESA, ['d1']);
    expect(r.aplicadas).toBe(0);

    const sel = consulta.mock.calls.find((c) => /SELECT id, rfc_emisor/.test(String(c[0])));
    expect(String(sel![0])).toMatch(/cuenta_contable_2 IS NULL OR cuenta_contable_2 = ''/);
  });

  it('el UPDATE tambien exige que siga vacia', async () => {
    conDocs([{ id: 'd1', rfc_emisor: 'PIN010101AA1' }],
      [fila('PIN010101AA1', '6-10-10-004', 7, '2026-11-12')]);
    await aplicarSugerenciasCuentaGasto(EMPRESA, ['d1']);
    const upd = consulta.mock.calls.find((c) => /^\s*UPDATE/.test(String(c[0])));
    expect(String(upd![0])).toMatch(/cuenta_contable_2 IS NULL OR cuenta_contable_2 = ''/);
  });

  it('SIN HISTORIA no inventa nada ni arrastra la del renglon de arriba', async () => {
    /* Arrastrar la anterior es lo que mete el gasto de un proveedor en la
     * cuenta de otro. Sin historia, se cuenta y se deja vacía. */
    conDocs(
      [{ id: 'd1', rfc_emisor: 'CON010101AA1' }, { id: 'd2', rfc_emisor: 'NUE020202BB2' }],
      [fila('CON010101AA1', '6-10-10-004', 5, '2026-11-01', 'RENTA')]);
    const r = await aplicarSugerenciasCuentaGasto(EMPRESA, ['d1', 'd2']);
    expect(r).toEqual({ aplicadas: 1, sinHistoria: 1, cuentaPerdida: 0 });

    const updates = consulta.mock.calls.filter((c) => /^\s*UPDATE/.test(String(c[0])));
    expect(updates).toHaveLength(1);
    expect(updates[0][1]).toEqual([EMPRESA === 'emp-1' ? 'd1' : 'd1', EMPRESA, '6-10-10-004']);
  });

  it('NO aplica una sugerencia cuya cuenta ya no existe', async () => {
    conDocs([{ id: 'd1', rfc_emisor: 'PIN010101AA1' }],
      [fila('PIN010101AA1', '6-99-99-999', 4, '2026-10-01', null as any)]);
    const r = await aplicarSugerenciasCuentaGasto(EMPRESA, ['d1']);
    expect(r).toEqual({ aplicadas: 0, sinHistoria: 0, cuentaPerdida: 1 });
    expect(consulta.mock.calls.filter((c) => /^\s*UPDATE/.test(String(c[0])))).toHaveLength(0);
  });

  it('con la lista vacia no toca la base', async () => {
    conDocs([], []);
    expect(await aplicarSugerenciasCuentaGasto(EMPRESA, [])).toEqual(
      { aplicadas: 0, sinHistoria: 0, cuentaPerdida: 0 });
    expect(consulta).not.toHaveBeenCalled();
  });
});

/**
 * EL ORDEN DE LAS RUTAS. Express casa la PRIMERA que encaje, y para
 * `/comprobantes/:id` la dirección `/comprobantes/sugerencias-cuenta-gasto` es
 * un `id` que se llama así. Puesta después, nunca se alcanzaría y la pantalla
 * recibiría «no se encontró el comprobante» sin que nada apuntara al porqué.
 *
 * Es una prueba sobre el texto del archivo, no sobre una función, y aun así es
 * la que caza este fallo: no hay ninguna firma que lo exprese.
 */
describe('la ruta se puede alcanzar', () => {
  it('va ANTES que /comprobantes/:id', () => {
    const ruta = path.join(__dirname, '..', 'sat-descarga', 'descarga.routes.ts');
    const txt = fs.readFileSync(ruta, 'utf8');
    const sug = txt.indexOf("'/comprobantes/sugerencias-cuenta-gasto'");
    const id = txt.indexOf("'/comprobantes/:id'");
    expect(sug).toBeGreaterThan(-1);
    expect(id).toBeGreaterThan(-1);
    expect(sug).toBeLessThan(id);
  });
});
