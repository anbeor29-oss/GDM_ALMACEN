/**
 * Renumerar una serie: el caso del piloto.
 *
 * Los proveedores van de `2-10-00-100` a `2-10-09-900` y deben quedar en
 * `2-10-05-001`, `002`, `003`… con agrupador `201.01`.
 *
 * Lo que se prueba aquí no es que el motor sepa contar, sino las reglas que, si
 * fallan, dejan un catálogo peor del que había:
 *
 *   · el ORDEN de la secuencia, que es quién se queda con el `001`,
 *   · que no se toque la cuenta madre ni una concentradora,
 *   · que una serie que se renumera SOBRE SÍ MISMA no choque contra el índice
 *     único a media lista,
 *   · que no se invente capacidad cuando la máscara se queda corta,
 *   · que el agrupador del SAT no se pise nunca,
 *   · que la configuración que guarda el código como texto se arrastre.
 */
jest.mock('../../config/database', () => ({ query: jest.fn(), transaction: jest.fn() }));
import { query, transaction } from '../../config/database';
import { simularSerie, ejecutarSerie } from './renumerar-serie.service';

const q = query as unknown as jest.Mock;
const tx = transaction as unknown as jest.Mock;

interface Cta {
  id: string; codigo: string; nombre: string; codigo_agrupador: string | null;
  permite_movimientos: boolean; created_at: string; movimientos: number;
}

const cta = (
  id: string, codigo: string, nombre: string,
  extra: Partial<Cta> = {},
): Cta => ({
  id, codigo, nombre, codigo_agrupador: null, permite_movimientos: true,
  created_at: '2020-01-01', movimientos: 0, ...extra,
});

/** El caso del piloto: la madre, la concentradora y tres proveedores dispersos. */
function catalogoProveedores(): Cta[] {
  return [
    cta('m2', '2', 'PASIVO', { permite_movimientos: false }),
    cta('m210', '2-10', 'PROVEEDORES', { permite_movimientos: false }),
    cta('base', '2-10-05', 'PROVEEDORES NACIONALES', { permite_movimientos: false }),
    cta('p1', '2-10-00-100', 'PINTURAS DILAN', { created_at: '2021-03-01', movimientos: 12 }),
    cta('p2', '2-10-03-500', 'RODAMIENTOS SA', { created_at: '2022-07-15', movimientos: 4 }),
    cta('p3', '2-10-09-900', 'TORNILLOS DEL BAJIO', { created_at: '2023-11-30' }),
  ];
}

function conBase(
  cuentas: Cta[], mascara: string | null = '#-##-##-###', refs = 0,
  agrupadoresSat: string[] = ['201', '201.01', '201.02'],
) {
  q.mockReset();
  q.mockImplementation((sql: string, ps: any[] = []) => {
    const s = String(sql);
    if (/FROM sat_codigos_agrupadores/.test(s)) {
      return Promise.resolve({ rows: agrupadoresSat.includes(String(ps[0])) ? [{ '?column?': 1 }] : [] });
    }
    if (/FROM companies/.test(s)) {
      return Promise.resolve({ rows: [{
        id: 'c1', rfc: 'BEOA730829LJ0', business_name: 'ANTONIO BERNAL ORNELAS',
        mascara_cuenta: mascara,
      }] });
    }
    if (/FROM accounting_accounts/.test(s)) return Promise.resolve({ rows: cuentas });
    if (/count\(\*\)::int AS n/.test(s)) return Promise.resolve({ rows: [{ n: refs }] });
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
}

/** Lo que el ejecutar escribió, en orden. */
function capturarEscrituras() {
  const esc: Array<{ sql: string; params: any[] }> = [];
  tx.mockReset();
  tx.mockImplementation(async (fn: any) => fn({
    query: async (sql: string, params: any[] = []) => {
      esc.push({ sql: String(sql), params });
      return { rowCount: params?.[1]?.length || 1, rows: [] };
    },
  }));
  return esc;
}

const OP = { prefijo: '2-10', base: '2-10-05', desde: 1, agrupador: '201.01' };

/** Simular y aplicar como lo haría la pantalla. */
async function aplicar(op = OP) {
  const plan = await simularSerie('c1', op);
  return ejecutarSerie('c1', op, { huella: plan.huella, userId: 'u1' });
}

beforeEach(() => jest.clearAllMocks());

describe('qué propone', () => {
  it('pone los proveedores en 001, 002, 003 por fecha de alta', async () => {
    conBase(catalogoProveedores());
    const p = await simularSerie('c1', OP);
    expect(p.cambios.map((c) => [c.de, c.a])).toEqual([
      ['2-10-00-100', '2-10-05-001'],
      ['2-10-03-500', '2-10-05-002'],
      ['2-10-09-900', '2-10-05-003'],
    ]);
    expect(p.ejecutable).toBe(true);
  });

  it('DECLARA el criterio del orden, que es la decisión de fondo', async () => {
    /* Quién se queda con el 001 no puede salir de un orden implícito: tiene que
     * poder aprobarse o rechazarse. */
    conBase(catalogoProveedores());
    const p = await simularSerie('c1', OP);
    expect(p.criterio).toMatch(/fecha de alta/i);
  });

  it('a igualdad de fecha, manda el código de hoy', async () => {
    const c = catalogoProveedores();
    c[3].created_at = '2021-01-01';
    c[4].created_at = '2021-01-01';
    c[5].created_at = '2021-01-01';
    conBase(c);
    const p = await simularSerie('c1', OP);
    expect(p.cambios.map((x) => x.de)).toEqual(['2-10-00-100', '2-10-03-500', '2-10-09-900']);
  });

  it('NO toca la madre ni las concentradoras', async () => {
    /* Mover una concentradora deja a sus hijas colgando de un código que ya no
     * existe, y eso sí rompe el balance. */
    conBase(catalogoProveedores());
    const p = await simularSerie('c1', OP);
    const tocadas = p.cambios.map((c) => c.de);
    expect(tocadas).not.toContain('2-10');
    expect(tocadas).not.toContain('2-10-05');
    expect(p.intactas.map((i) => i.codigo)).toEqual(expect.arrayContaining(['2-10', '2-10-05']));
  });

  it('deja fuera las que ya están en su sitio', async () => {
    const c = catalogoProveedores();
    c[3].codigo = '2-10-05-001';
    conBase(c);
    const p = await simularSerie('c1', OP);
    expect(p.cambios.map((x) => x.de)).not.toContain('2-10-05-001');
    expect(p.intactas.some((i) => i.motivo === 'Ya está en su sitio.')).toBe(true);
  });

  it('dice cuántas partidas tiene cada cuenta, y que no se mueven', async () => {
    conBase(catalogoProveedores());
    const p = await simularSerie('c1', OP);
    expect(p.cambios.find((c) => c.de === '2-10-00-100')!.movimientos).toBe(12);
    expect(p.avisos.join(' ')).toMatch(/NO se mueve ninguna/i);
  });
});

describe('cuándo se niega', () => {
  it('si la máscara usa PUNTO, manda corregir el separador primero', async () => {
    /* El código interno siempre lleva guion. */
    conBase(catalogoProveedores(), '#.##.##.###');
    const p = await simularSerie('c1', OP);
    expect(p.ejecutable).toBe(false);
    expect(p.avisos.join(' ')).toMatch(/guion/i);
  });

  it('si la base no encaja en la máscara, lo dice en vez de improvisar', async () => {
    conBase(catalogoProveedores());
    const p = await simularSerie('c1', { ...OP, base: '2-10' });
    expect(p.ejecutable).toBe(false);
    expect(p.avisos.join(' ')).toMatch(/segmento/i);
  });

  it('si no caben en el último segmento, se para y pide una decisión', async () => {
    /* «Nunca agregar segmentos o dígitos por iniciativa propia». */
    const muchas = [
      cta('base', '2-10-05', 'NACIONALES', { permite_movimientos: false }),
    ];
    for (let i = 0; i < 1200; i++) {
      muchas.push(cta(`x${i}`, `2-10-01-${String(i).padStart(3, '0')}`, `P${i}`,
        { created_at: `2020-01-01T00:00:${String(i % 60).padStart(2, '0')}` }));
    }
    conBase(muchas);
    const p = await simularSerie('c1', OP);
    expect(p.ejecutable).toBe(false);
    expect(p.avisos.join(' ')).toMatch(/no caben/i);
    expect(p.avisos.join(' ')).toMatch(/no agrega dígitos/i);
  });

  it('si un destino está ocupado por una cuenta que NO se mueve, se para', async () => {
    const c = catalogoProveedores();
    /* Una cuenta de otra familia aterrizada justo en el 001. */
    c.push(cta('otra', '2-10-05-001', 'ALGO QUE YA ESTABA', { permite_movimientos: false }));
    conBase(c);
    const p = await simularSerie('c1', OP);
    expect(p.choques.length).toBeGreaterThan(0);
    expect(p.ejecutable).toBe(false);
  });

  it('aplicar sin la huella se niega', async () => {
    conBase(catalogoProveedores());
    capturarEscrituras();
    await expect(ejecutarSerie('c1', OP, {})).rejects.toThrow(/simular antes/i);
  });

  it('aplicar con una huella vieja se niega', async () => {
    conBase(catalogoProveedores());
    capturarEscrituras();
    await expect(ejecutarSerie('c1', OP, { huella: 'noesla' })).rejects.toThrow(/cambi/i);
  });
});

describe('qué escribe', () => {
  it('renumera en DOS pasadas para no chocar consigo misma', async () => {
    /* Una serie se renumera sobre sí misma: la que está en el 003 puede tener
     * que irse al 001 mientras otra llega al 003. A una sola pasada, el índice
     * único (company_id, codigo) revienta a media lista. */
    const c = [
      cta('base', '2-10-05', 'NACIONALES', { permite_movimientos: false }),
      cta('a', '2-10-05-003', 'LA TERCERA', { created_at: '2020-01-01' }),
      cta('b', '2-10-05-001', 'LA PRIMERA', { created_at: '2021-01-01' }),
    ];
    conBase(c);
    const esc = capturarEscrituras();
    await aplicar({ ...OP, agrupador: '' });

    const ups = esc.filter((e) => /UPDATE accounting_accounts SET codigo=/.test(e.sql));
    /* Dos cuentas × dos pasadas. */
    expect(ups).toHaveLength(4);
    /* La primera mitad son temporales, y ninguno se parece a un código real. */
    const temporales = ups.slice(0, 2).map((u) => u.params[2]);
    expect(temporales.every((t: string) => t.startsWith('~'))).toBe(true);
    /* Y los definitivos llegan después. */
    expect(ups.slice(2).map((u) => u.params[2]).sort()).toEqual(['2-10-05-001', '2-10-05-002']);
  });

  it('arrastra la configuración que guarda el código como texto', async () => {
    conBase(catalogoProveedores(), '#-##-##-###', 3);
    const esc = capturarEscrituras();
    const r = await aplicar();
    const refs = esc.filter((e) => /SET \w+ = m\.nuevo/.test(e.sql));
    expect(refs.length).toBeGreaterThan(0);
    expect(r.referencias).toBeGreaterThan(0);
  });

  it('deja rastro de cada cambio, con motivo SERIE', async () => {
    conBase(catalogoProveedores());
    const esc = capturarEscrituras();
    await aplicar();
    const rastro = esc.find((e) => /accounting_renumeraciones/.test(e.sql));
    expect(rastro).toBeDefined();
    expect(rastro!.sql).toMatch(/'SERIE'/);
    expect(rastro!.params[2]).toEqual(['2-10-00-100', '2-10-03-500', '2-10-09-900']);
  });
});

describe('el agrupador del SAT', () => {
  it('se pone SÓLO donde falta', async () => {
    conBase(catalogoProveedores());
    const esc = capturarEscrituras();
    await aplicar();
    const up = esc.find((e) => /codigo_agrupador=\$3/.test(e.sql));
    expect(up).toBeDefined();
    expect(up!.params[2]).toBe('201.01');
    /* Y el propio UPDATE lo vuelve a exigir, no sólo el filtro de la lista. */
    expect(up!.sql).toMatch(/codigo_agrupador IS NULL OR codigo_agrupador=''/);
  });

  it('NUNCA pisa uno distinto: lo avisa y lo deja', async () => {
    /* El agrupador se le declara al SAT. Cambiarlo solo sería decidir por quien
     * lleva la contabilidad. */
    const c = catalogoProveedores();
    c[4].codigo_agrupador = '205.01';
    conBase(c);
    const p = await simularSerie('c1', OP);
    expect(p.agrupadorDistinto).toEqual([
      { codigo: '2-10-03-500', nombre: 'RODAMIENTOS SA', tiene: '205.01', esperado: '201.01' },
    ]);
    expect(p.avisos.join(' ')).toMatch(/NO se les cambia/i);
    /* Y aun así la renumeración sigue siendo posible: son cosas distintas. */
    expect(p.ejecutable).toBe(true);
  });

  it('sin agrupador declarado, no toca ninguno', async () => {
    conBase(catalogoProveedores());
    const esc = capturarEscrituras();
    const r = await aplicar({ ...OP, agrupador: '' });
    expect(esc.some((e) => /codigo_agrupador=\$3/.test(e.sql))).toBe(false);
    expect(r.agrupadorPuesto).toBe(0);
  });
});

/* ──────────────────────────────────────────────────────────────────────────
 * EL AGRUPADOR TIENE QUE EXISTIR EN EL CATALOGO DEL SAT
 *
 * La columna lleva llave foránea contra `sat_codigos_agrupadores`, así que un
 * agrupador inventado no se guarda igualmente. Lo que esta regla evita es que
 * el error llegue a mitad de la transacción, en el idioma de Postgres y sin
 * decir cuál de los cuatro campos está mal. «201.1» en vez de «201.01» es un
 * dedazo de un carácter.
 * ────────────────────────────────────────────────────────────────────────── */
describe('el agrupador se comprueba contra el catalogo del SAT', () => {
  it('con un agrupador que no existe, la simulacion NO es ejecutable', async () => {
    conBase(catalogoProveedores());
    const plan = await simularSerie('c1', { ...OP, agrupador: '201.1' });

    expect(plan.agrupadorDesconocido).toBe(true);
    expect(plan.ejecutable).toBe(false);
    expect(plan.avisos.join(' ')).toMatch(/no está en el catálogo del SAT/);
    /* Y dice cuáles son los buenos, que es lo que hace falta para corregirlo. */
    expect(plan.avisos.join(' ')).toMatch(/201\.01/);
  });

  it('aplicar con un agrupador inventado se niega, y lo dice por su nombre', async () => {
    conBase(catalogoProveedores());
    const plan = await simularSerie('c1', { ...OP, agrupador: '201.1' });
    const esc = capturarEscrituras();

    await expect(
      ejecutarSerie('c1', { ...OP, agrupador: '201.1' }, { huella: plan.huella }),
    ).rejects.toThrow(/«201\.1».*catálogo del SAT/s);

    expect(esc).toHaveLength(0);
  });

  it('con el agrupador bueno del piloto, sigue adelante', async () => {
    conBase(catalogoProveedores());
    const plan = await simularSerie('c1', { ...OP, agrupador: '201.01' });

    expect(plan.agrupadorDesconocido).toBe(false);
    expect(plan.ejecutable).toBe(true);
  });

  it('sin agrupador no se consulta el catalogo: es opcional', async () => {
    conBase(catalogoProveedores());
    const plan = await simularSerie('c1', { prefijo: '2-10', base: '2-10-05', desde: 1 });

    expect(plan.agrupadorDesconocido).toBe(false);
    expect(plan.ejecutable).toBe(true);
    const consultas = q.mock.calls.map((c: any[]) => String(c[0])).join(' ');
    expect(consultas).not.toMatch(/sat_codigos_agrupadores/);
  });
});

/* ──────────────────────────────────────────────────────────────────────────
 * LA FECHA LLEGA COMO Date, NO COMO CADENA
 *
 * Lo encontró el ensayo contra Postgres, no esta suite: las fixtures de arriba
 * escriben '2021-03-01' y el orden alfabético de una cadena ISO coincide con el
 * cronológico, así que el fallo era invisible aquí. El driver devuelve un Date
 * para una columna `timestamp`, y `String(new Date())` da «Thu Feb 19 2026
 * 09:52:35 GMT-0600»: comparado como texto, eso ordena por DIA DE LA SEMANA.
 * ────────────────────────────────────────────────────────────────────────── */
describe('el orden con fechas como las devuelve la base', () => {
  /** Tres jueves/lunes/viernes elegidos para que el texto mienta: alfabéticamente
   *  «Fri» < «Mon» < «Thu», pero cronológicamente van al revés. */
  const catalogoConDates = () => [
    cta('m210', '2-10', 'PROVEEDORES', { permite_movimientos: false }),
    cta('base', '2-10-05', 'PROVEEDORES NACIONALES', { permite_movimientos: false }),
    cta('viejo', '2-10-09-900', 'EL MAS ANTIGUO',
      { created_at: new Date('2021-01-07T10:00:00Z') as any }),   // jueves
    cta('medio', '2-10-00-100', 'EL DE ENMEDIO',
      { created_at: new Date('2022-01-10T10:00:00Z') as any }),   // lunes
    cta('nuevo', '2-10-03-500', 'EL MAS NUEVO',
      { created_at: new Date('2023-01-06T10:00:00Z') as any }),   // viernes
  ];

  it('el 001 es la mas antigua de verdad, no la que gana alfabeticamente', async () => {
    conBase(catalogoConDates() as any);
    const plan = await simularSerie('c1', OP);

    const porDestino = Object.fromEntries(plan.cambios.map((c) => [c.a, c.nombre]));
    expect(porDestino['2-10-05-001']).toBe('EL MAS ANTIGUO');
    expect(porDestino['2-10-05-002']).toBe('EL DE ENMEDIO');
    expect(porDestino['2-10-05-003']).toBe('EL MAS NUEVO');
  });

  it('una cuenta sin fecha de alta se va al final, no al primer numero', async () => {
    const ctas = catalogoConDates() as any[];
    ctas.push(cta('sinfecha', '2-10-01-000', 'SIN FECHA', { created_at: null as any }));
    conBase(ctas);
    const plan = await simularSerie('c1', OP);

    const ultimo = plan.cambios[plan.cambios.length - 1];
    expect(ultimo.nombre).toBe('SIN FECHA');
    expect(ultimo.a).toBe('2-10-05-004');
  });
});
