/**
 * Renumerar el separador del catálogo: 105.01 → 105-01.
 *
 * Lo que de verdad hay que probar no es el reemplazo —eso es un `split/join`—
 * sino las tres cosas que pueden salir mal sin ruido:
 *   1. que se ejecute con un código de destino YA ocupado,
 *   2. que se renumere el catálogo y se dejen las referencias por texto
 *      apuntando a la nada,
 *   3. que se toque el código agrupador del SAT y se rompa el Anexo 24.
 */
import * as renum from './renumerar-separador.service';

jest.mock('../../config/database', () => ({
  query: jest.fn(),
  transaction: jest.fn(),
}));
const db = require('../../config/database');

const EMPRESA = { id: 'c1', rfc: 'AAA010101AAA', business_name: 'Prueba', mascara_cuenta: '###.##' };

/** Encola las respuestas de `query` en el orden en que `simular` las pide. */
function conCatalogo(cuentas: Array<{ id: string; codigo: string; nombre: string }>, extra: any = {}) {
  const resp: any[] = [
    { rows: [EMPRESA] },                                   // la empresa
    { rows: cuentas },                                      // las cuentas con el separador
    { rows: [{ n: extra.sinSeparador ?? 3 }] },             // las que no lo traen
    { rows: extra.ocupados || [] },                         // choques
  ];
  /* Una respuesta por cada tabla de referencias. */
  for (let i = 0; i < 20; i++) resp.push({ rows: [{ n: (extra.referencias || {})[i] || 0 }] });
  db.query.mockReset();
  let k = 0;
  db.query.mockImplementation(() => Promise.resolve(resp[k++] || { rows: [] }));
}

describe('la simulación', () => {
  it('traduce el separador sin tocar la jerarquía', async () => {
    conCatalogo([
      { id: 'a', codigo: '105.01', nombre: 'Clientes nacionales' },
      { id: 'b', codigo: '201.01', nombre: 'Proveedores' },
    ]);
    const p = await renum.simular('c1', '.', '-');
    expect(p.cambios.map((c) => `${c.de}->${c.a}`)).toEqual(['105.01->105-01', '201.01->201-01']);
    expect(p.ejecutable).toBe(true);
  });

  it('propone la máscara nueva a partir de la vieja', async () => {
    conCatalogo([{ id: 'a', codigo: '105.01', nombre: 'X' }]);
    const p = await renum.simular('c1', '.', '-');
    expect(p.mascaraAntes).toBe('###.##');
    expect(p.mascaraDespues).toBe('###-##');
  });

  it('DETECTA un código de destino ya ocupado y se declara NO ejecutable', async () => {
    /* Si no, la restricción de unicidad lo descubre a media lista y el error
     * no dice cuál de las 548 fue. */
    conCatalogo(
      [{ id: 'a', codigo: '105.01', nombre: 'Clientes nacionales' }],
      { ocupados: [{ codigo: '105-01', nombre: 'Una cuenta vieja con guion' }] },
    );
    const p = await renum.simular('c1', '.', '-');
    expect(p.choques).toHaveLength(1);
    expect(p.choques[0]).toMatchObject({ de: '105.01', a: '105-01' });
    expect(p.ejecutable).toBe(false);
  });

  it('avisa de las referencias por texto que habrá que reescribir', async () => {
    conCatalogo([{ id: 'a', codigo: '105.01', nombre: 'X' }], { referencias: { 0: 4, 1: 2 } });
    const p = await renum.simular('c1', '.', '-');
    const filas = p.referencias.reduce((s, r) => s + Math.max(0, r.filas), 0);
    expect(filas).toBe(6);
    expect(p.avisos.join(' ')).toMatch(/reescribir/i);
  });

  it('SIEMPRE dice que el agrupador del SAT no se toca', async () => {
    conCatalogo([{ id: 'a', codigo: '105.01', nombre: 'X' }]);
    const p = await renum.simular('c1', '.', '-');
    expect(p.avisos.join(' ')).toMatch(/agrupador del SAT NO se toca/i);
  });

  it('no hace nada si no hay cuentas con ese separador', async () => {
    conCatalogo([]);
    const p = await renum.simular('c1', '.', '-');
    expect(p.ejecutable).toBe(false);
  });

  it('rechaza un separador que no es punto ni guion', async () => {
    conCatalogo([]);
    await expect(renum.simular('c1', '.', '/' as any)).rejects.toThrow(/no admitido/i);
  });

  it('rechaza origen igual a destino', async () => {
    conCatalogo([]);
    await expect(renum.simular('c1', '-', '-')).rejects.toThrow(/el mismo/i);
  });
});

describe('la ejecución', () => {
  it('se NIEGA cuando la simulación encontró un choque', async () => {
    conCatalogo(
      [{ id: 'a', codigo: '105.01', nombre: 'X' }],
      { ocupados: [{ codigo: '105-01', nombre: 'Ocupada' }] },
    );
    db.transaction.mockImplementation((fn: any) => fn({ query: jest.fn() }));
    await expect(renum.ejecutar('c1', '.', '-')).rejects.toThrow(/ocupados/i);
  });

  it('se NIEGA cuando no hay nada que renumerar', async () => {
    conCatalogo([]);
    db.transaction.mockImplementation((fn: any) => fn({ query: jest.fn() }));
    await expect(renum.ejecutar('c1', '.', '-')).rejects.toThrow(/nada que renumerar/i);
  });

  it('todo ocurre DENTRO de una sola transacción', async () => {
    conCatalogo([{ id: 'a', codigo: '105.01', nombre: 'X' }]);
    const cq = jest.fn().mockResolvedValue({ rowCount: 0, rows: [] });
    db.transaction.mockImplementation((fn: any) => fn({ query: cq }));
    await renum.ejecutar('c1', '.', '-');
    expect(db.transaction).toHaveBeenCalledTimes(1);
    /* Ni un solo UPDATE fuera de la transacción. */
    const fuera = db.query.mock.calls.filter((c: any[]) => /UPDATE|INSERT|DELETE/i.test(String(c[0])));
    expect(fuera).toHaveLength(0);
  });

  it('REESCRIBE las referencias por texto en la misma transacción', async () => {
    /* La propiedad mas importante de todas, y probada contra la base real: si
     * se renumera el catalogo y se dejan las referencias apuntando al codigo
     * viejo, la asignacion de cuentas queda huerfana y el motor de polizas
     * contesta «la cuenta no existe». En silencio, y a mitad de un cierre. */
    conCatalogo([{ id: 'a', codigo: '105.01', nombre: 'X' }], { referencias: { 0: 4 } });
    const cq = jest.fn().mockResolvedValue({ rowCount: 4, rows: [] });
    db.transaction.mockImplementation((fn: any) => fn({ query: cq }));
    const r = await renum.ejecutar('c1', '.', '-');

    const sql = cq.mock.calls.map((c: any[]) => String(c[0])).join('\n');
    expect(sql).toMatch(/UPDATE accounting_cuentas_excluidas/i);
    expect(r.referencias).toBe(4);
    expect(r.detalle.length).toBeGreaterThan(0);
  });

  it('empareja cada referencia con SU codigo nuevo, no con un replace a ciegas', async () => {
    /* Una columna de texto puede traer algo que no es un codigo de cuenta; un
     * `replace('.', '-')` masivo lo corromperia sin dejar rastro. */
    conCatalogo([{ id: 'a', codigo: '105.01', nombre: 'X' }], { referencias: { 0: 1 } });
    const cq = jest.fn().mockResolvedValue({ rowCount: 1, rows: [] });
    db.transaction.mockImplementation((fn: any) => fn({ query: cq }));
    await renum.ejecutar('c1', '.', '-');
    const ref = cq.mock.calls.find((c: any[]) => /UPDATE accounting_cuentas_excluidas/i.test(String(c[0])))!;
    expect(String(ref[0])).not.toMatch(/replace\s*\(/i);
    expect(String(ref[0])).toMatch(/=\s*m\.viejo/i);   // empareja por valor exacto
    expect(ref[1]).toEqual(['c1', ['105.01'], ['105-01']]);
  });

  it('también reescribe la máscara de la empresa', async () => {
    /* Si se deja la vieja, las cuentas NUEVAS vuelven a nacer con el separador
     * de antes y el catálogo se mezcla otra vez. */
    conCatalogo([{ id: 'a', codigo: '105.01', nombre: 'X' }]);
    const cq = jest.fn().mockResolvedValue({ rowCount: 0, rows: [] });
    db.transaction.mockImplementation((fn: any) => fn({ query: cq }));
    await renum.ejecutar('c1', '.', '-');
    const mascara = cq.mock.calls.find((c: any[]) => /UPDATE companies SET mascara_cuenta/i.test(String(c[0])));
    expect(mascara).toBeTruthy();
    expect(mascara![1]).toContain('###-##');
  });

  it('deja rastro en su TABLA PROPIA, no en la de catálogos externos', async () => {
    /* `accounting_account_equivalences` es el puente con CONTPAQi y Contalink,
     * y la pantalla de catálogos externos agrupa por `catalogo`: escribir ahí
     * anunciaría un sistema que no existe con cientos de cuentas. */
    conCatalogo([{ id: 'a', codigo: '105.01', nombre: 'X' }]);
    const cq = jest.fn().mockResolvedValue({ rowCount: 0, rows: [] });
    db.transaction.mockImplementation((fn: any) => fn({ query: cq }));
    await renum.ejecutar('c1', '.', '-');
    const sql = cq.mock.calls.map((c: any[]) => String(c[0])).join('\n');
    expect(sql).toMatch(/INSERT INTO accounting_renumeraciones/i);
    expect(sql).not.toMatch(/INSERT INTO accounting_account_equivalences/i);
  });

  it('NUNCA escribe sobre codigo_agrupador', async () => {
    /* Su formato lo fija el SAT y el Anexo 24 lo exige con punto. */
    conCatalogo([{ id: 'a', codigo: '105.01', nombre: 'X' }]);
    const cq = jest.fn().mockResolvedValue({ rowCount: 0, rows: [] });
    db.transaction.mockImplementation((fn: any) => fn({ query: cq }));
    await renum.ejecutar('c1', '.', '-');
    const sql = cq.mock.calls.map((c: any[]) => String(c[0])).join('\n');
    expect(sql).not.toMatch(/codigo_agrupador\s*=/i);
  });

  it('NUNCA toca las equivalencias con catálogos externos', async () => {
    conCatalogo([{ id: 'a', codigo: '105.01', nombre: 'X' }]);
    const cq = jest.fn().mockResolvedValue({ rowCount: 0, rows: [] });
    db.transaction.mockImplementation((fn: any) => fn({ query: cq }));
    await renum.ejecutar('c1', '.', '-');
    const sql = cq.mock.calls.map((c: any[]) => String(c[0])).join('\n');
    expect(sql).not.toMatch(/codigo_externo\s*=/i);
  });
});
