/**
 * EL RENUMERADOR POR LISTA.
 *
 * El caso que lo pidió es el catálogo de BEOA730829LJ0: 93 proveedores
 * repartidos entre `2-0-00-00-001`, `2-1-00-37` y `2-10-05-001`, con la columna
 * del destino puesta a mano en la hoja. Lo que esta suite vigila es lo que
 * distingue a un renumerador de un destrozo:
 *
 *  - el destino ocupado por alguien QUE TAMBIÉN SE MUEVE es una cadena, no un
 *    choque: para eso están las dos pasadas;
 *  - el destino ocupado por alguien QUE SE QUEDA es una FUSIÓN, que sí mueve
 *    importes y es irreversible, así que no se hace sin pedirla;
 *  - una concentradora no se mueve por las buenas;
 *  - y al fusionar, los saldos ya calculados de cada periodo tienen que
 *    sumarse, o la balanza se queda corta justo por ese importe.
 */
jest.mock('../../config/database', () => ({
  query: jest.fn(),
  transaction: jest.fn(),
}));

import { query, transaction } from '../../config/database';
import { simularLista, ejecutarLista, paresDeHoja } from './renumerar-plan.service';

const q = query as unknown as jest.Mock;
const tx = transaction as unknown as jest.Mock;

interface Cta {
  id: string; codigo: string; nombre: string; codigo_agrupador: string | null;
  permite_movimientos: boolean; movimientos: number;
}

const cta = (id: string, codigo: string, nombre: string, extra: Partial<Cta> = {}): Cta => ({
  id, codigo, nombre, codigo_agrupador: null, permite_movimientos: true,
  movimientos: 0, ...extra,
});

/** Un trozo del catálogo real, con sus tres formas de código. */
function catalogoReal(): Cta[] {
  return [
    cta('mad', '2-1-00-00', 'PROVEEDORES', { permite_movimientos: false }),
    cta('hdi', '2-0-00-00-001', 'HDI SEGUROS', { movimientos: 7 }),
    cta('hcgm', '2-0-00-00-002', 'GRUPO HCGM', { movimientos: 3 }),
    cta('bbva', '2-1-00-01', 'BBVA MEXICO', { movimientos: 12 }),
    cta('tejada', '2-10-05-001', 'JESUS ENRIQUE TEJADA MARTINEZ', { movimientos: 5 }),
  ];
}

/** Los pares tal como salen de la hoja, para ese trozo. */
const PARES_REALES = [
  { de: '2-0-00-00-001', a: '2-10-05-001', fila: 8 },
  { de: '2-0-00-00-002', a: '2-10-05-002', fila: 9 },
  { de: '2-1-00-01', a: '2-10-05-006', fila: 13 },
  { de: '2-10-05-001', a: '2-10-05-053', fila: 60 },
];

function conBase(cuentas: Cta[], mascara: string | null = '#-##-##-###', refs = 0, balances = true) {
  q.mockReset();
  q.mockImplementation((sql: string) => {
    const s = String(sql);
    if (/FROM companies/.test(s)) {
      return Promise.resolve({ rows: [{
        id: 'c1', rfc: 'BEOA730829LJ0', business_name: 'ANTONIO BERNAL ORNELAS',
        mascara_cuenta: mascara,
      }] });
    }
    if (/FROM accounting_accounts/.test(s)) return Promise.resolve({ rows: cuentas });
    if (/to_regclass/.test(s)) return Promise.resolve({ rows: [{ hay: balances }] });
    if (/count\(\*\)::int AS n/.test(s)) return Promise.resolve({ rows: [{ n: refs }] });
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
}

function capturarEscrituras() {
  const esc: Array<{ sql: string; params: any[] }> = [];
  tx.mockReset();
  tx.mockImplementation(async (fn: any) => fn({
    query: async (sql: string, params: any[] = []) => {
      esc.push({ sql: String(sql), params });
      return { rowCount: 1, rows: [] };
    },
  }));
  return esc;
}

/* ══════════════════════════════════════════════════════════════════════════
 * LEER LA HOJA
 * ════════════════════════════════════════════════════════════════════════ */
describe('sacar los pares de la hoja del catalogo', () => {
  /** Como la exporta NEXO: títulos arriba, cabeceras en la 7, datos desde la 8. */
  const hoja = () => ([
    ['Catálogo de cuentas'], [], ['Empresa:   ANTONIO BERNAL ORNELAS'],
    ['Cuentas:   179'], ['Para reimportar conserva la columna CÓDIGO'], [],
    ['CÓDIGO', 'NOMBRE', 'AGRUPADOR SAT', 'NOMBRE DEL AGRUPADOR', 'NATURALEZA', 'TIPO', 'NIVEL', 'MOVIMIENTOS'],
    ['2-0-00-00-001', 'HDI SEGUROS', '201', 'Proveedores', 'A', 'PASIVO', 2, 'Sí', '2-10-05-001'],
    ['2-1-00-01', 'BBVA MEXICO', '201.01', 'Proveedores nacionales', 'A', 'PASIVO', 3, 'Sí', '2-10-05-006'],
  ]);

  it('encuentra el codigo en la A y el destino en la columna añadida', () => {
    const { pares, columnaDestino } = paresDeHoja(hoja());

    expect(columnaDestino).toBe(8);                     // la I, contando desde 0
    expect(pares).toEqual([
      { de: '2-0-00-00-001', a: '2-10-05-001', fila: 8 },
      { de: '2-1-00-01', a: '2-10-05-006', fila: 9 },
    ]);
  });

  it('las cabeceras y los titulos no se cuelan como pares', () => {
    const { pares } = paresDeHoja(hoja());

    expect(pares.some((p) => /CÓDIGO|Catálogo|Empresa/.test(p.de))).toBe(false);
  });

  it('si la columna del destino se mueve de sitio, la encuentra igual', () => {
    /* No se da por sentada la I: una hoja con una columna de más o de menos no
     * debería romper la importación. */
    const h = hoja().map((f) => (f.length > 2 ? [f[0], f[1], f[8], ...f.slice(2, 8)] : f));
    const { pares, columnaDestino } = paresDeHoja(h as any[][]);

    expect(columnaDestino).toBe(2);
    expect(pares.map((p) => p.a)).toEqual(['2-10-05-001', '2-10-05-006']);
  });

  it('una hoja sin columna de destino devuelve cero pares, no basura', () => {
    const h = hoja().map((f) => f.slice(0, 8));
    const { pares } = paresDeHoja(h as any[][]);

    expect(pares).toHaveLength(0);
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * EL DESTINO OCUPADO: CADENA O FUSIÓN
 * ════════════════════════════════════════════════════════════════════════ */
describe('un destino ocupado por alguien que tambien se mueve es una cadena', () => {
  it('HDI toma el 001 que TEJADA deja al irse al 053', async () => {
    conBase(catalogoReal());
    const plan = await simularLista('c1', { pares: PARES_REALES });

    /* El caso exacto de la hoja real: `2-10-05-001` está ocupado HOY, pero su
     * dueño se va al `053`. No es un choque ni una fusión. */
    expect(plan.fusiones).toHaveLength(0);
    const porDestino = Object.fromEntries(plan.cambios.map((c) => [c.a, c.nombre]));
    expect(porDestino['2-10-05-001']).toBe('HDI SEGUROS');
    expect(porDestino['2-10-05-053']).toBe('JESUS ENRIQUE TEJADA MARTINEZ');
    expect(plan.ejecutable).toBe(true);
  });

  it('se aplica en DOS pasadas: nadie aterriza antes de que todos despeguen', async () => {
    conBase(catalogoReal());
    const plan = await simularLista('c1', { pares: PARES_REALES });
    const esc = capturarEscrituras();
    await ejecutarLista('c1', { pares: PARES_REALES }, { huella: plan.huella });

    const codigos = esc
      .filter((e) => /UPDATE accounting_accounts SET codigo=\$3/.test(e.sql))
      .map((e) => String(e.params[2]));
    const temporales = codigos.filter((c) => c.startsWith('~')).length;

    expect(temporales).toBe(plan.cambios.length);
    /* Y el último temporal va ANTES del primer definitivo. */
    expect(codigos.findIndex((c) => !c.startsWith('~')))
      .toBeGreaterThan(codigos.map((c) => c.startsWith('~')).lastIndexOf(true) - 1);
  });
});

describe('un destino ocupado por alguien que SE QUEDA es una fusion', () => {
  /** PINTURAS quiere el código de FERRETERA, que no se mueve. */
  const dosDeVerdad = () => [
    cta('p', '2-1-00-07', 'PINTURAS DILAN', { movimientos: 9 }),
    cta('f', '2-10-05-020', 'FERRETERA LA PIEDAD', { movimientos: 4 }),
  ];
  const par = [{ de: '2-1-00-07', a: '2-10-05-020', fila: 17 }];

  it('se detecta como fusion, no como renombrado', async () => {
    conBase(dosDeVerdad());
    const plan = await simularLista('c1', { pares: par });

    expect(plan.cambios).toHaveLength(0);
    expect(plan.fusiones).toHaveLength(1);
    expect(plan.fusiones[0]).toMatchObject({
      de: '2-1-00-07', a: '2-10-05-020',
      nombre: 'PINTURAS DILAN', nombreDestino: 'FERRETERA LA PIEDAD',
    });
  });

  it('sin pedirla, NO se hace: el aviso lo dice y no queda nada que aplicar', async () => {
    conBase(dosDeVerdad());
    const plan = await simularLista('c1', { pares: par });

    expect(plan.ejecutable).toBe(false);
    expect(plan.avisos.join(' ')).toMatch(/FUSIONAR/);
    expect(plan.avisos.join(' ')).toMatch(/no se deshace/);
  });

  /* ESTA es la que faltaba, y la descubrió un sabotaje que no tumbaba nada.
   * Las de arriba miran un plan que SÓLO tiene fusiones: ahí `ejecutable` queda
   * en false y `ejecutarLista` se niega antes de escribir, así que la puerta
   * parecía cerrada. Pero un plan de verdad trae las dos cosas —91 renombrados
   * y 2 fusiones—, `ejecutable` es true por los renombrados, y la ejecución
   * llega hasta el final. Si ahí no se filtran las fusiones, se mueven partidas
   * que nadie autorizó. */
  it('en un plan MIXTO, sin pedirlas, las fusiones no se aplican y el resto si', async () => {
    const ctas = [
      cta('p', '2-1-00-07', 'PINTURAS DILAN', { movimientos: 9 }),
      cta('f', '2-10-05-020', 'FERRETERA LA PIEDAD', { movimientos: 4 }),
      cta('otro', '2-1-00-08', 'ESTACION CUSTODIA', { movimientos: 2 }),
    ];
    const pares = [
      { de: '2-1-00-07', a: '2-10-05-020', fila: 17 },   // fusión: el destino se queda
      { de: '2-1-00-08', a: '2-10-05-011', fila: 18 },   // renombrado limpio
    ];
    conBase(ctas);
    const plan = await simularLista('c1', { pares });

    expect(plan.cambios).toHaveLength(1);
    expect(plan.fusiones).toHaveLength(1);
    expect(plan.ejecutable).toBe(true);                  // por el renombrado

    const esc = capturarEscrituras();
    const r = await ejecutarLista('c1', { pares }, { huella: plan.huella });

    /* NI UNA partida movida, y la cuenta de la fusión sigue activa. */
    expect(esc.some((e) => /UPDATE journal_lines SET account_id/.test(e.sql))).toBe(false);
    expect(esc.some((e) => /SET activa=false/.test(e.sql))).toBe(false);
    expect(r.fusionadas).toBe(0);
    expect(r.partidasMovidas).toBe(0);
    /* Y el renombrado sí se hizo. */
    expect(r.renumeradas).toBe(1);
  });

  it('pedida, mueve las partidas a la cuenta que queda', async () => {
    conBase(dosDeVerdad());
    const op = { pares: par, permitirFusiones: true };
    const plan = await simularLista('c1', op);
    const esc = capturarEscrituras();
    await ejecutarLista('c1', op, { huella: plan.huella });

    const mov = esc.find((e) => /UPDATE journal_lines SET account_id/.test(e.sql));
    expect(mov).toBeTruthy();
    expect(mov!.params).toEqual(['p', 'f']);          // de la que se va, a la que queda
  });

  it('pedida, SUMA los saldos ya calculados de cada periodo', async () => {
    /* Si no se suman, la balanza de los periodos cerrados se queda corta justo
     * por el importe de la cuenta que desaparece. Es el descuadre que esto
     * venía a evitar. */
    conBase(dosDeVerdad());
    const op = { pares: par, permitirFusiones: true };
    const plan = await simularLista('c1', op);
    const esc = capturarEscrituras();
    await ejecutarLista('c1', op, { huella: plan.huella });

    const sql = esc.map((e) => e.sql).join(' | ');
    expect(sql).toMatch(/saldo_inicial\s*=\s*d\.saldo_inicial\s*\+\s*o\.saldo_inicial/);
    expect(sql).toMatch(/cargos\s*=\s*d\.cargos\s*\+\s*o\.cargos/);
    expect(sql).toMatch(/abonos\s*=\s*d\.abonos\s*\+\s*o\.abonos/);
    /* Y los periodos que sólo tiene la que se vacía se llevan tal cual. */
    expect(sql).toMatch(/SET account_id=\$2[\s\S]*periodo_id NOT IN/);
  });

  it('la cuenta vaciada se DESACTIVA, no se borra', async () => {
    /* Borrarla dejaría el rastro apuntando a una fila que ya no está, y es el
     * rastro lo que hace falta el día que alguien pregunte de dónde salió un
     * importe. */
    conBase(dosDeVerdad());
    const op = { pares: par, permitirFusiones: true };
    const plan = await simularLista('c1', op);
    const esc = capturarEscrituras();
    await ejecutarLista('c1', op, { huella: plan.huella });

    const sql = esc.map((e) => e.sql).join(' | ');
    expect(sql).toMatch(/UPDATE accounting_accounts SET activa=false/);
    expect(sql).not.toMatch(/DELETE FROM accounting_accounts/);
  });

  it('deja rastro con motivo FUSION, diciendo en quien se fusiono', async () => {
    conBase(dosDeVerdad());
    const op = { pares: par, permitirFusiones: true };
    const plan = await simularLista('c1', op);
    const esc = capturarEscrituras();
    await ejecutarLista('c1', op, { huella: plan.huella });

    const r = esc.find((e) => /accounting_renumeraciones/.test(e.sql)
      && e.params.includes('FUSION') === false && /FUSION/.test(e.sql));
    expect(r).toBeTruthy();
    expect(String(r!.params[4])).toMatch(/PINTURAS DILAN fusionada en FERRETERA LA PIEDAD/);
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * LO QUE NO SE TOCA
 * ════════════════════════════════════════════════════════════════════════ */
describe('las concentradoras no se mueven por las buenas', () => {
  const par = [{ de: '2-1-00-00', a: '2-10-05-005', fila: 12 }];

  it('se apartan y se dice por que', async () => {
    /* Es el renglón 12 de la hoja real: PROVEEDORES, que agrupa a otras 60. */
    conBase(catalogoReal());
    const plan = await simularLista('c1', { pares: par });

    expect(plan.cambios).toHaveLength(0);
    expect(plan.concentradoras).toHaveLength(1);
    expect(plan.concentradoras[0].nombre).toBe('PROVEEDORES');
    expect(plan.avisos.join(' ')).toMatch(/hijas colgando/);
  });

  it('marcandolo a proposito, se mueven y se avisa de lo que hay que revisar', async () => {
    conBase(catalogoReal());
    const plan = await simularLista('c1', { pares: par, incluirConcentradoras: true });

    expect(plan.cambios).toHaveLength(1);
    expect(plan.avisos.join(' ')).toMatch(/sus hijas sigan colgando/);
  });
});

describe('los renglones que no se pueden leer', () => {
  it('un destino que no encaja en la mascara se rechaza con su fila', async () => {
    conBase(catalogoReal());
    const plan = await simularLista('c1', {
      pares: [{ de: '2-0-00-00-001', a: '2-10-5-1', fila: 8 }],
    });

    expect(plan.cambios).toHaveLength(0);
    expect(plan.rechazados[0]).toMatchObject({ fila: 8 });
    expect(plan.rechazados[0].motivo).toMatch(/no encaja en la máscara/);
  });

  it('dos cuentas que quieren el mismo destino: se rechaza la segunda', async () => {
    conBase(catalogoReal());
    const plan = await simularLista('c1', {
      pares: [
        { de: '2-0-00-00-001', a: '2-10-05-009', fila: 8 },
        { de: '2-0-00-00-002', a: '2-10-05-009', fila: 9 },
      ],
    });

    expect(plan.cambios).toHaveLength(1);
    expect(plan.rechazados).toHaveLength(1);
    expect(plan.rechazados[0].motivo).toMatch(/quieren quedarse con/);
  });

  it('un codigo que no esta en el catalogo se lista aparte, no se inventa', async () => {
    conBase(catalogoReal());
    const plan = await simularLista('c1', {
      pares: [{ de: '9-99-99-999', a: '2-10-05-009', fila: 50 }],
    });

    expect(plan.cambios).toHaveLength(0);
    expect(plan.noEncontradas).toEqual([{ de: '9-99-99-999', a: '2-10-05-009', fila: 50 }]);
    expect(plan.avisos.join(' ')).toMatch(/no están en el catálogo de esta empresa/);
  });

  it('un renglon que no cambia nada se ignora sin llamarlo error', async () => {
    conBase(catalogoReal());
    const plan = await simularLista('c1', {
      pares: [{ de: '2-10-05-001', a: '2-10-05-001', fila: 60 }],
    });

    expect(plan.cambios).toHaveLength(0);
    expect(plan.rechazados).toHaveLength(0);
  });

  it('con mascara de punto se niega en redondo', async () => {
    conBase(catalogoReal(), '#.##.##.###');
    const plan = await simularLista('c1', { pares: PARES_REALES });

    expect(plan.ejecutable).toBe(false);
    expect(plan.avisos[0]).toMatch(/siempre lleva guion/);
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * LA HUELLA Y LA CONFIGURACIÓN
 * ════════════════════════════════════════════════════════════════════════ */
describe('la huella y las referencias', () => {
  it('aplicar sin huella se niega', async () => {
    conBase(catalogoReal());
    const esc = capturarEscrituras();

    await expect(ejecutarLista('c1', { pares: PARES_REALES }, {}))
      .rejects.toThrow(/Hay que simular antes/);

    expect(esc).toHaveLength(0);
  });

  it('si el catalogo cambio desde la simulacion, se niega', async () => {
    conBase(catalogoReal());
    const plan = await simularLista('c1', { pares: PARES_REALES });

    const otras = catalogoReal();
    otras.push(cta('nueva', '2-10-05-099', 'LLEGO DESPUES'));
    conBase(otras);
    const esc = capturarEscrituras();

    await expect(ejecutarLista('c1', { pares: PARES_REALES }, { huella: plan.huella }))
      .rejects.toThrow(/ya no vale/);

    expect(esc).toHaveLength(0);
  });

  it('cambiar la LISTA tambien invalida la huella', async () => {
    /* La huella cubre los pares, no sólo el catálogo: revisar un plan y aplicar
     * otro distinto sería exactamente el fallo que la huella viene a evitar. */
    conBase(catalogoReal());
    const plan = await simularLista('c1', { pares: PARES_REALES });
    const otrosPares = [...PARES_REALES, { de: '2-1-00-01', a: '2-10-05-077', fila: 99 }];
    const esc = capturarEscrituras();

    await expect(ejecutarLista('c1', { pares: otrosPares }, { huella: plan.huella }))
      .rejects.toThrow(/ya no vale/);

    expect(esc).toHaveLength(0);
  });

  it('arrastra la configuracion que guarda el codigo como texto', async () => {
    conBase(catalogoReal(), '#-##-##-###', 3);
    const plan = await simularLista('c1', { pares: PARES_REALES });

    expect(plan.referencias.length).toBeGreaterThan(0);
    expect(plan.avisos.join(' ')).toMatch(/guardan estos códigos como texto/);

    const esc = capturarEscrituras();
    await ejecutarLista('c1', { pares: PARES_REALES }, { huella: plan.huella });
    const upd = esc.filter((e) => /FROM \(SELECT \* FROM unnest/.test(e.sql));
    expect(upd.length).toBeGreaterThan(0);
    /* Los pares viejo→nuevo van completos, no sólo el primero. */
    expect(upd[0].params[1]).toHaveLength(plan.cambios.length);
  });

  it('dice que los importes NO se mueven en un renombrado', async () => {
    conBase(catalogoReal());
    const plan = await simularLista('c1', { pares: PARES_REALES });

    expect(plan.avisos.join(' ')).toMatch(/NO se mueve ninguna/);
    expect(plan.avisos.join(' ')).toMatch(/la balanza no cambia/);
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * ¿ES SIQUIERA LA HOJA QUE TOCA?
 *
 * Pasó de verdad: se subió la hoja de VUELTA ATRÁS —la misma con las columnas
 * invertidas, que sólo sirve después de renumerar— y lo que se vio fue una
 * lista de noventa y dos «no encaja en la máscara». Cierto, pero no dice lo
 * único que hacía falta saber.
 * ════════════════════════════════════════════════════════════════════════ */
describe('la hoja equivocada se dice por su nombre', () => {
  it('la hoja AL REVES se detecta y se dice que lo esta', async () => {
    conBase(catalogoReal());
    /* Los mismos pares de la hoja buena, con las columnas cambiadas. */
    const alReves = PARES_REALES.map((p) => ({ de: p.a, a: p.de, fila: p.fila }));
    const plan = await simularLista('c1', { pares: alReves });

    expect(plan.cambios).toHaveLength(0);
    expect(plan.avisos[0]).toMatch(/AL REVÉS/);
    expect(plan.avisos[0]).toMatch(/vuelta atrás/);
    expect(plan.ejecutable).toBe(false);
  });

  it('una hoja de OTRA empresa se dice de otra forma, no «al reves»', async () => {
    conBase(catalogoReal());
    /* Códigos que encajan en la máscara pero no existen en este catálogo: no es
     * una inversión, es otra empresa o una hoja ya aplicada. */
    const plan = await simularLista('c1', {
      pares: [
        { de: '5-11-11-111', a: '2-10-05-001', fila: 8 },
        { de: '5-22-22-222', a: '2-10-05-002', fila: 9 },
        { de: '5-33-33-333', a: '2-10-05-003', fila: 10 },
      ],
    });

    expect(plan.avisos[0]).toMatch(/no aplican a este catálogo/);
    expect(plan.avisos[0]).not.toMatch(/AL REVÉS/);
    expect(plan.avisos[0]).toMatch(/no se haya aplicado ya/);
  });

  it('la hoja BUENA no dispara ningun aviso de esos', async () => {
    conBase(catalogoReal());
    const plan = await simularLista('c1', { pares: PARES_REALES });

    expect(plan.avisos.join(' ')).not.toMatch(/AL REVÉS|no aplican a este catálogo/);
    expect(plan.ejecutable).toBe(true);
  });

  it('unos pocos renglones malos NO disparan el aviso: no es la hoja, son ellos', async () => {
    /* El aviso es para «el archivo esta mal», no para «hay dos erratas». */
    conBase(catalogoReal());
    const plan = await simularLista('c1', {
      pares: [...PARES_REALES, { de: '9-99-99-999', a: '2-10-05-077', fila: 94 }],
    });

    expect(plan.avisos.join(' ')).not.toMatch(/AL REVÉS|no aplican a este catálogo/);
    expect(plan.noEncontradas).toHaveLength(1);
  });
});
