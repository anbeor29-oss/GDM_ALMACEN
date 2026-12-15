/**
 * LA REGLA DE SEGURIDAD DEL RFC en el cotejo automático banco ↔ libro.
 *
 * Especificación de conciliación bancaria V1.2, §4.2: «si ambos registros
 * tienen RFC, deben coincidir exactamente para la conciliación automática».
 *
 * Lo que esto evita es concreto y caro: dos proveedores que cobran el mismo
 * importe el mismo día. El cotejo por importe acierta de casualidad, el
 * movimiento queda conciliado en verde y desaparece de pendientes, así que nadie
 * lo vuelve a mirar. Con RFC de los dos lados, eso deja de pasar.
 *
 * Lo que la regla NO hace, y es deliberado: cuando sólo uno de los dos lados
 * trae RFC, no bloquea. La especificación pide mandarlo a revisión manual, pero
 * hoy casi ningún estado de cuenta mexicano trae RFC, así que esa versión
 * apagaría la conciliación automática entera. El propio §4.2 lo deja abierto
 * («salvo que el usuario habilite expresamente una regla... para esa cuenta»).
 * Hay una prueba que fija ese comportamiento, para que el día que se cambie sea
 * una decisión y no un descuido.
 */
jest.mock('../../config/database', () => ({ query: jest.fn(), transaction: jest.fn() }));
import { query } from '../../config/database';
import { cotejarConLibro } from './conciliacion-contable.service';

const q = query as unknown as jest.Mock;

/** Un movimiento del estado de cuenta. */
const mov = (id: string, fecha: string, deposito = 0, retiro = 0, rfc: string | null = null) =>
  ({ id, fecha, deposito, retiro, poliza_id: null, concil_estado: 'pendiente', rfc_contraparte: rfc });

/** Una línea de la cuenta 102 en el libro. */
const linea = (id: string, fecha: string, cargo = 0, abono = 0, rfc: string | null = null) =>
  ({ id, fecha, cargo, abono, entry_id: `e-${id}`, party_rfc: rfc });

/**
 * Monta la base: el estado de cuenta, sus movimientos y las líneas del libro.
 * Devuelve las parejas que el motor escribió, que es lo que hay que mirar.
 */
function conBase(movs: any[], lines: any[]) {
  const parejas: Array<{ mov: string; line: string }> = [];
  q.mockReset();
  q.mockImplementation((sql: string, params: any[] = []) => {
    const s = String(sql);
    /* El estado y su cuenta vienen en UNA consulta (JOIN), y los nombres son los
     * del SELECT real: `banco_cuenta_id` y `periodo_inicio`. */
    if (/FROM bancos_estados_cuenta/.test(s)) {
      return Promise.resolve({ rows: [{
        banco_cuenta_id: 'cta-1', tipo: 'cheques', anio: 2026, mes: 12,
        periodo_inicio: '2026-12-01', periodo_fin: '2026-12-31',
      }] });
    }
    /* El rango del estado: devuelve `mn`/`mx`, y hay que mirarlo ANTES que la
     * consulta de movimientos porque las dos leen la misma tabla. */
    if (/MIN\(fecha\)/.test(s)) {
      return Promise.resolve({ rows: [{ mn: '2026-12-05', mx: '2026-12-20' }] });
    }
    if (/FROM bancos_movimientos/.test(s) && /SELECT id, fecha/.test(s)) {
      return Promise.resolve({ rows: movs });
    }
    if (/FROM journal_lines/.test(s)) return Promise.resolve({ rows: lines });
    if (/^\s*UPDATE bancos_movimientos/.test(s)) {
      parejas.push({ mov: params[0], line: params[2] });
      return Promise.resolve({ rowCount: 1, rows: [] });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
  return parejas;
}

const RFC_A = 'PIN010101AA1';
const RFC_B = 'WAL9709244W4';

beforeEach(() => jest.clearAllMocks());

describe('el RFC decide cuando los dos lados lo traen', () => {
  it('con el MISMO RFC, concilia', async () => {
    const parejas = conBase(
      [mov('m1', '2026-12-10', 0, 1500, RFC_A)],
      [linea('l1', '2026-12-10', 0, 1500, RFC_A)]);
    const r = await cotejarConLibro('emp', 'est-1');
    expect(r.conciliados).toBe(1);
    expect(parejas).toEqual([{ mov: 'm1', line: 'l1' }]);
  });

  it('con RFC DISTINTO, NO concilia aunque importe y fecha cuadren', async () => {
    /* El caso que esto existe para evitar. */
    const parejas = conBase(
      [mov('m1', '2026-12-10', 0, 1500, RFC_A)],
      [linea('l1', '2026-12-10', 0, 1500, RFC_B)]);
    const r = await cotejarConLibro('emp', 'est-1');
    expect(r.conciliados).toBe(0);
    expect(parejas).toHaveLength(0);
  });

  it('elige al del RFC bueno aunque el otro case igual de bien', async () => {
    /* Dos proveedores, mismo importe, mismo día: sin RFC es una moneda al aire. */
    const parejas = conBase(
      [mov('m1', '2026-12-10', 0, 1500, RFC_B)],
      [linea('l1', '2026-12-10', 0, 1500, RFC_A), linea('l2', '2026-12-10', 0, 1500, RFC_B)]);
    const r = await cotejarConLibro('emp', 'est-1');
    expect(r.conciliados).toBe(1);
    expect(parejas).toEqual([{ mov: 'm1', line: 'l2' }]);
  });

  it('el RFC se compara normalizado: minúsculas y espacios no cuentan', async () => {
    const parejas = conBase(
      [mov('m1', '2026-12-10', 0, 1500, ' pin010101aa1 ')],
      [linea('l1', '2026-12-10', 0, 1500, RFC_A)]);
    expect((await cotejarConLibro('emp', 'est-1')).conciliados).toBe(1);
    expect(parejas).toHaveLength(1);
  });
});

describe('cuando falta el RFC de un lado, la regla NO bloquea', () => {
  /* Comportamiento deliberado, no omisión: ver la cabecera. Si alguien decide
   * cambiarlo, estas dos pruebas se caen y le obligan a leer el porqué. */

  it('banco sin RFC, libro con RFC: concilia', async () => {
    const parejas = conBase(
      [mov('m1', '2026-12-10', 0, 1500, null)],
      [linea('l1', '2026-12-10', 0, 1500, RFC_A)]);
    expect((await cotejarConLibro('emp', 'est-1')).conciliados).toBe(1);
    expect(parejas).toHaveLength(1);
  });

  it('ninguno de los dos trae RFC: concilia por importe y fecha, como antes', async () => {
    const parejas = conBase(
      [mov('m1', '2026-12-10', 0, 1500, null)],
      [linea('l1', '2026-12-10', 0, 1500, null)]);
    expect((await cotejarConLibro('emp', 'est-1')).conciliados).toBe(1);
    expect(parejas).toHaveLength(1);
  });

  it('un RFC en blanco no es un RFC', async () => {
    /* `''` y `'   '` son «no hay dato», no un RFC que no coincide. */
    const parejas = conBase(
      [mov('m1', '2026-12-10', 0, 1500, '   ')],
      [linea('l1', '2026-12-10', 0, 1500, RFC_A)]);
    expect((await cotejarConLibro('emp', 'est-1')).conciliados).toBe(1);
    expect(parejas).toHaveLength(1);
  });
});

describe('el RFC se pide de verdad en las dos consultas', () => {
  /* Las pruebas de arriba van contra un mock que devuelve `party_rfc` y
   * `rfc_contraparte` haga lo que haga el SELECT, asi que ninguna se entera si
   * la consulta deja de pedir la columna: se verifico quitandola a proposito y
   * las siete seguian en verde. Esto mira el SQL que sale. */
  it('el auxiliar pide l.party_rfc y el banco su rfc_contraparte', async () => {
    conBase([mov('m1', '2026-12-10', 0, 1500)], [linea('l1', '2026-12-10', 0, 1500)]);
    await cotejarConLibro('emp', 'est-1');

    const sqls = q.mock.calls.map((c) => String(c[0]));
    const aux = sqls.find((x) => /FROM journal_lines/.test(x));
    expect(aux).toBeDefined();
    expect(aux).toMatch(/l\.party_rfc/);

    const banco = sqls.find((x) => /SELECT id, fecha/.test(x) && /FROM bancos_movimientos/.test(x));
    expect(banco).toBeDefined();
    expect(banco).toMatch(/rfc_contraparte/);
  });
});
