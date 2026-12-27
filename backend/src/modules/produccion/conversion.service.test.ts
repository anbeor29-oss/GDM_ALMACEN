/**
 * Las DECISIONES del reparto de mano de obra, con la base simulada.
 *
 *  La cuenta esta probada en conversion.test.ts. Aqui va lo que el servicio
 *  decide: que se reparte, que se rechaza y que nunca se repite. Lo que la base
 *  acepta de verdad -tipos, CHECK, el candado- lo prueba el ensayo
 *  `scripts/ensayo/conversion.ts` contra Postgres (ERRORES #136).
 *
 *  El mock contesta por el TEXTO del SQL. Una consulta que nadie espera
 *  revienta la prueba: asi un SQL nuevo no pasa sin que alguien lo mire.
 */
const mockSqls: Array<[string, any[]]> = [];
let mockRutas: Array<[RegExp, any]> = [];
function mockResponde(sql: string, params: any[]) {
  mockSqls.push([sql, params]);
  const r = mockRutas.find(([re]) => re.test(sql));
  if (!r) return Promise.reject(new Error(`SQL sin respuesta en la prueba: ${sql.replace(/\s+/g, ' ').slice(0, 90)}`));
  const v = typeof r[1] === 'function' ? r[1](sql, params) : r[1];
  return Promise.resolve(Array.isArray(v) ? { rows: v, rowCount: v.length } : v);
}
jest.mock('../../config/database', () => ({
  query: (sql: string, p: any[]) => mockResponde(sql, p || []),
  transaction: (fn: any) => fn({}),
  transactionQuery: (_c: any, sql: string, p: any[]) => mockResponde(sql, p || []),
}));
jest.mock('./unidades.service', () => ({
  unidad: async (c: string) => ({ H87: { codigo: 'H87', nombre: 'Pieza', magnitud: 'PIEZA', factorBase: '1', claveSat: 'H87', esBase: true } } as any)[c] ?? null,
}));

import {
  proponerReparto, aplicarReparto, anularReparto, descartarReparto, ajustarLinea,
  conversionDeOrden, capacidadDelMes, exigirFecha,
} from './conversion.service';

const EMPRESA = 'e0000000-0000-0000-0000-000000000001';
const CENTRO = 'c0000000-0000-0000-0000-000000000001';
const JUAN = 'r0000000-0000-0000-0000-00000000000a';
const EMP_JUAN = 'n0000000-0000-0000-0000-00000000000a';
const OP_A = 'o0000000-0000-0000-0000-00000000000a';
const OP_B = 'o0000000-0000-0000-0000-00000000000b';
const REPARTO = 'p0000000-0000-0000-0000-000000000001';

const sqlCon = (re: RegExp) => mockSqls.filter(([s]) => re.test(s));
const ts = (f: string, h: string) => new Date(Date.parse(`${f}T${h}:00-06:00`));

beforeEach(() => { mockSqls.length = 0; mockRutas = []; });

// ===========================================================================
describe('LAS FECHAS', () => {
  it('AAAA-MM-DD y que exista', () => {
    expect(exigirFecha('2026-12-07', 'x')).toBe('2026-12-07');
    expect(() => exigirFecha('2026-02-30', 'el día')).toThrow(/no es una fecha válida/);
    expect(() => exigirFecha('07/12/2026', 'el día')).toThrow(/no es una fecha válida/);
    expect(() => exigirFecha('', 'el día')).toThrow();
  });
});

// ===========================================================================
describe('PROPONER UN REPARTO', () => {
  const centro = (tipo = 'PRODUCTIVO') => [/FROM centros_costo/, [{ id: CENTRO, codigo: 'L1', nombre: 'Línea 1', tipo }]] as [RegExp, any];
  const hoy: [RegExp, any] = [/AS hoy/, [{ hoy: '2026-12-27' }]];
  const base = (extra: Array<[RegExp, any]> = []) => {
    mockRutas = [
      hoy, centro(),
      [/FROM recursos\s+WHERE company_id = \$1 AND centro_costo_id/, [{ id: JUAN, codigo: 'P01', nombre: 'Juan', empleado_id: EMP_JUAN }]],
      [/FROM checador_evento/, [
        { empleado_id: EMP_JUAN, tipo: 'ENTRADA', ts: ts('2026-12-07', '08:00'), fecha: '2026-12-07' },
        { empleado_id: EMP_JUAN, tipo: 'SALIDA', ts: ts('2026-12-07', '16:00'), fecha: '2026-12-07' },
        { empleado_id: EMP_JUAN, tipo: 'ENTRADA', ts: ts('2026-12-08', '08:00'), fecha: '2026-12-08' },
        { empleado_id: EMP_JUAN, tipo: 'SALIDA', ts: ts('2026-12-08', '12:00'), fecha: '2026-12-08' },
      ]],
      [/FROM reparto_dias_aplicados d\s+JOIN repartos_mano_obra/, []],
      [/FROM ordenes_produccion o\s+JOIN receta_operaciones/, [
        { id: OP_A, folio: 'OP-000001', cantidad: '1000', unidad: 'H87', version_id: 'v', inicio: '2026-12-01', fin: null, minutos: '45' },
        { id: OP_B, folio: 'OP-000002', cantidad: '250', unidad: 'H87', version_id: 'v', inicio: '2026-12-08', fin: null, minutos: '60' },
      ]],
      [/FROM receta_salidas/, [{ cantidad: '250', unidad: 'H87' }]],
      [/INSERT INTO repartos_mano_obra/, [{ id: REPARTO }]],
      [/INSERT INTO reparto_lineas/, { rows: [], rowCount: 3 }],
      [/FROM repartos_mano_obra rp\s+JOIN centros_costo/, [{ id: REPARTO, estado: 'PROPUESTO', centro_costo_id: CENTRO, centro_codigo: 'L1', centro: 'Línea 1', avisos: [] }]],
      [/FROM reparto_lineas l\s+JOIN recursos/, []],
      ...extra,
    ];
    // las de `extra` mandan: se buscan primero
    mockRutas = [...extra, ...mockRutas];
  };
  const propone = (d: any = {}) => proponerReparto(EMPRESA, 'yo',
    { centroId: CENTRO, desde: '2026-12-07', hasta: '2026-12-08', ...d });
  const lineasInsertadas = () => {
    const p = sqlCon(/INSERT INTO reparto_lineas/)[0][1];
    return p[2].map((_: any, i: number) => ({ fecha: p[3][i], checador: p[4][i], orden: p[5][i], horas: p[6][i] }));
  };

  it('reparte cada dia entre las ordenes que ya habian empezado, por su tiempo estandar', async () => {
    base();
    await propone();
    /* El 07 solo estaba OP-000001: sus 8 h van completas. El 08 ya estaban las
     * dos: OP-000001 pide 45 min x escala 4 = 3 h y OP-000002 60 min x 1 = 1 h,
     * asi que las 4 h se parten 3 a 1. */
    expect(lineasInsertadas()).toEqual([
      { fecha: '2026-12-07', checador: '8', orden: OP_A, horas: '8' },
      { fecha: '2026-12-08', checador: '4', orden: OP_A, horas: '3' },
      { fecha: '2026-12-08', checador: '4', orden: OP_B, horas: '1' },
    ]);
  });

  it('EL PESO ES EL TIEMPO DE GENTE: los minutos de las etapas del centro, no cuantas son', async () => {
    /* Con fixtures la base no corre: lo unico que se puede vigilar aqui es que
     * se pidan los minutos. Contar etapas daria el mismo reparto en el ensayo,
     * donde las dos ordenes usan la misma receta (lo encontro el sabotaje S18). */
    base();
    await propone();
    const [sql] = sqlCon(/FROM ordenes_produccion o\s+JOIN receta_operaciones/)[0];
    expect(sql).toMatch(/SUM\(op\.minutos_hombre\) AS minutos/);
    expect(sql).toMatch(/COALESCE\(op\.centro_costo_id, o\.centro_costo_id\) = \$2/);
  });

  it('SIN ORDENES EN PROCESO todo va a «sin orden», no se pierde', async () => {
    base([[/FROM ordenes_produccion o\s+JOIN receta_operaciones/, []]]);
    const r = await propone();
    expect(lineasInsertadas().map((l: any) => [l.orden, l.horas])).toEqual([[null, '8'], [null, '4']]);
    expect(String(sqlCon(/INSERT INTO repartos_mano_obra/)[0][1][4])).toMatch(/sin orden/);
    expect(r.id).toBe(REPARTO);
  });

  it('UN DIA YA REPARTIDO NO SE VUELVE A PROPONER', async () => {
    base([[/FROM reparto_dias_aplicados d\s+JOIN repartos_mano_obra/,
      [{ recurso_id: JUAN, fecha: '2026-12-07', r_desde: '01/12/2026', r_hasta: '07/12/2026' }]]]);
    await propone();
    expect(lineasInsertadas().map((l: any) => l.fecha)).toEqual(['2026-12-08', '2026-12-08']);
    expect(String(sqlCon(/INSERT INTO repartos_mano_obra/)[0][1][4])).toMatch(/ya se repartió/);
  });

  it('LAS CHECADAS SE LEEN EN HORA DE MEXICO, con un dia de margen a cada lado', async () => {
    base();
    await propone();
    const [sql, p] = sqlCon(/FROM checador_evento/)[0];
    expect(sql).toMatch(/\$3::date - 1\)::timestamp AT TIME ZONE 'America\/Mexico_City'/);
    expect(sql).toMatch(/\$4::date \+ 2\)::timestamp AT TIME ZONE 'America\/Mexico_City'/);
    expect(sql).toMatch(/TO_CHAR\(e\.ts AT TIME ZONE 'America\/Mexico_City', 'YYYY-MM-DD'\)/);
    expect(sql).toMatch(/e\.company_id = \$1/);
    expect(p).toEqual([EMPRESA, [EMP_JUAN], '2026-12-07', '2026-12-08']);
  });

  it('SOLO LAS ORDENES EN PROCESO DE ESE CENTRO, que pidan tiempo de gente', async () => {
    base();
    await propone();
    const [sql, p] = sqlCon(/FROM ordenes_produccion o\s+JOIN receta_operaciones/)[0];
    expect(p[4]).toEqual(['EN_PROCESO', 'TERMINADA']);
    expect(sql).toMatch(/COALESCE\(op\.centro_costo_id, o\.centro_costo_id\) = \$2/);
    expect(sql).toMatch(/op\.minutos_hombre > 0/);
    expect(sql).toMatch(/o\.fecha_inicio <= \$4::date/);
    expect(sql).toMatch(/o\.fecha_fin IS NULL OR o\.fecha_fin >= \$3::date/);
  });

  it('una persona sin trabajador ligado se avisa, no se inventa', async () => {
    base([[/FROM recursos\s+WHERE company_id = \$1 AND centro_costo_id/, [
      { id: JUAN, codigo: 'P01', nombre: 'Juan', empleado_id: EMP_JUAN },
      { id: 'r2', codigo: 'P02', nombre: 'Ana', empleado_id: null },
    ]]]);
    await propone();
    expect(String(sqlCon(/INSERT INTO repartos_mano_obra/)[0][1][4])).toMatch(/P02 — Ana no está ligada/);
  });

  it('RECHAZA: dias que no han pasado, mas de un mes, al reves', async () => {
    base();
    await expect(propone({ hasta: '2026-12-28' })).rejects.toThrow(/no han pasado: hoy es 27\/12\/2026/);
    await expect(propone({ desde: '2026-10-01', hasta: '2026-12-01' })).rejects.toThrow(/a lo más un mes/);
    await expect(propone({ desde: '2026-12-09' })).rejects.toThrow(/termina antes de empezar/);
  });

  it('RECHAZA un centro de gasto: su gente no trabaja en las ordenes', async () => {
    base([centro('GASTO')]);
    await expect(propone()).rejects.toThrow(/centro de gasto/);
  });

  it('rechaza un centro sin gente, y uno de otra empresa', async () => {
    base([[/FROM recursos\s+WHERE company_id = \$1 AND centro_costo_id/, []]]);
    await expect(propone()).rejects.toThrow(/no tiene personas/);
    base([[/FROM centros_costo/, []]]);
    await expect(propone()).rejects.toThrow(/Elige el centro/);
  });

  it('SIN HORAS NO HAY REPARTO: entrada sin salida no da nada que repartir', async () => {
    base([[/FROM checador_evento/, [
      { empleado_id: EMP_JUAN, tipo: 'ENTRADA', ts: ts('2026-12-07', '08:00'), fecha: '2026-12-07' }]]]);
    await expect(propone()).rejects.toThrow(/No hay horas que repartir.*no tiene salida/);
    expect(sqlCon(/INSERT INTO/)).toHaveLength(0);
  });
});

/** El candado FOR SHARE de las ordenes (fase 6): contesta el estado que se le
 *  diga, o el que traen las filas. */
const candado = (estados: Record<string, string>): [RegExp, any] =>
  [/FROM ordenes_produccion WHERE id = ANY\(\$1::uuid\[\]\) ORDER BY id FOR SHARE/,
    (_s: string, p: any[]) => p[0].map((id: string) => ({ id, estado: estados[id] }))];

// ===========================================================================
describe('APLICAR', () => {
  const tarifa = { tarifa_id: 't1', costo_directo_hora: '50', factor_prestaciones: '40', depreciacion_hora: '0',
    mantenimiento_hora: '0', energia_hora: '0', otros_hora: '0' };
  const linea = (x: any = {}) => ({
    id: 'l1', recurso_id: JUAN, codigo: 'P01', nombre: 'Juan', fecha: '2026-12-07',
    horas_checador: '8', horas: '8', orden_id: OP_A, folio: 'OP-000001', estado_orden: 'EN_PROCESO',
    ...tarifa, ...x,
  });
  const escenario = (lineas: any[], extra: Array<[RegExp, any]> = [], estado = 'PROPUESTO') => {
    mockRutas = [
      ...extra,
      candado(Object.fromEntries(lineas.filter((l) => l.orden_id).map((l) => [l.orden_id, l.estado_orden]))),
      [/FROM repartos_mano_obra WHERE id = \$1 AND company_id = \$2 FOR UPDATE/, [{ id: REPARTO, estado }]],
      [/FROM reparto_lineas l\s+JOIN recursos rc/, lineas],
      [/INSERT INTO reparto_dias_aplicados/, (_s: string, p: any[]) => p[2].map((r: string) => ({ recurso_id: r }))],
      [/UPDATE reparto_lineas SET tarifa_id/, { rows: [], rowCount: 1 }],
      [/UPDATE repartos_mano_obra SET estado = 'APLICADO'/, { rows: [], rowCount: 1 }],
      [/INSERT INTO orden_eventos/, { rows: [], rowCount: 1 }],
    ];
  };

  it('fotografia la tarifa con sus prestaciones y deja la historia en la orden', async () => {
    escenario([linea({ horas: '6' }), linea({ id: 'l2', horas: '2', orden_id: null, folio: null, estado_orden: null })]);
    const r = await aplicarReparto(EMPRESA, 'yo', REPARTO);
    expect(r).toMatchObject({ aplicado: true, yaEstaba: false, dias: 1, ordenes: 1 });
    const fotos = sqlCon(/UPDATE reparto_lineas SET tarifa_id/).map(([, p]) => p);
    expect(fotos).toEqual([['l1', 't1', '70', '420'], ['l2', 't1', '70', '140']]);
    expect(sqlCon(/INSERT INTO orden_eventos/)[0][1][3]).toBe('Se le aplicaron 6 h de mano de obra (reparto)');
  });

  it('APLICAR DOS VECES NO REPITE NADA (G6)', async () => {
    escenario([linea()], [], 'APLICADO');
    expect(await aplicarReparto(EMPRESA, 'yo', REPARTO)).toMatchObject({ yaEstaba: true });
    expect(sqlCon(/INSERT INTO|UPDATE \w+ SET/)).toHaveLength(0);
  });

  it('UN DIA QUE NO CUADRA DETIENE TODO: las horas no se inventan ni se pierden', async () => {
    escenario([linea({ horas: '7' })]);
    await expect(aplicarReparto(EMPRESA, 'yo', REPARTO)).rejects.toThrow(/No cuadra: el 07\/12\/2026.*checó 8.*suma 7/);
    expect(sqlCon(/INSERT INTO|UPDATE \w+ SET/)).toHaveLength(0);
  });

  it('SIN TARIFA ESE DIA NO SE APLICA, aunque la tenga hoy', async () => {
    escenario([linea({ tarifa_id: null, costo_directo_hora: null })]);
    await expect(aplicarReparto(EMPRESA, 'yo', REPARTO)).rejects.toThrow(/no tiene tarifa vigente el 07\/12\/2026/);
    const sql = sqlCon(/FROM reparto_lineas l\s+JOIN recursos rc/)[0][0];
    expect(sql).toMatch(/t\.vigente_desde <= l\.fecha/);
    expect(sql).toMatch(/t\.vigente_hasta IS NULL OR t\.vigente_hasta >= l\.fecha/);
  });

  it('una orden que ya no esta en proceso no recibe horas', async () => {
    escenario([linea({ estado_orden: 'CANCELADA' })]);
    await expect(aplicarReparto(EMPRESA, 'yo', REPARTO)).rejects.toThrow(/OP-000001 ya no está en proceso/);
  });

  it('UN DIA DE UNA PERSONA SE REPARTE UNA SOLA VEZ: el candado dice con cual choco', async () => {
    escenario([linea()], [
      [/INSERT INTO reparto_dias_aplicados/, []],
      [/FROM reparto_dias_aplicados d\s+JOIN recursos rc/, [{ fecha: '07/12/2026', codigo: 'P01', nombre: 'Juan', r_desde: '01/12/2026', r_hasta: '07/12/2026' }]],
    ]);
    await expect(aplicarReparto(EMPRESA, 'yo', REPARTO))
      .rejects.toThrow(/P01 — Juan: el 07\/12\/2026 ya se repartió en el reparto del 01\/12\/2026 al 07\/12\/2026/);
    expect(sqlCon(/UPDATE \w+ SET/)).toHaveLength(0);
  });

  it('EL ESTADO SE LEE CON CANDADO: si la cerraron mientras tanto, ya no recibe horas', async () => {
    escenario([linea()], [candado({ [OP_A]: 'CERRADA' })]);
    await expect(aplicarReparto(EMPRESA, 'yo', REPARTO)).rejects.toThrow(/OP-000001 ya no está en proceso \(está cerrada\)/);
    expect(sqlCon(/FOR SHARE/)[0][1]).toEqual([[OP_A]]);
    expect(sqlCon(/UPDATE \w+ SET/)).toHaveLength(0);
  });

  it('lo anulado no se aplica', async () => {
    escenario([linea()], [], 'ANULADO');
    await expect(aplicarReparto(EMPRESA, 'yo', REPARTO)).rejects.toThrow(/anulado/);
  });
});

// ===========================================================================
describe('ANULAR, DESCARTAR Y CORREGIR', () => {
  const bloqueo = (estado: string): [RegExp, any] =>
    [/FROM repartos_mano_obra WHERE id = \$1 AND company_id = \$2 FOR UPDATE/, [{ id: REPARTO, estado }]];

  it('anular pide motivo y solo se anula lo aplicado', async () => {
    await expect(anularReparto(EMPRESA, 'yo', REPARTO, '  ')).rejects.toThrow(/Di por qué/);
    mockRutas = [bloqueo('PROPUESTO')];
    await expect(anularReparto(EMPRESA, 'yo', REPARTO, 'error')).rejects.toThrow(/no se ha aplicado/);
  });

  it('ANULAR SUELTA EL CANDADO y deja la historia en cada orden', async () => {
    mockRutas = [bloqueo('APLICADO'),
      [/FROM reparto_lineas l JOIN ordenes_produccion o/, [{ id: OP_A, folio: 'OP-000001', estado: 'EN_PROCESO', horas: '6' }]],
      candado({ [OP_A]: 'EN_PROCESO' }),
      [/DELETE FROM reparto_dias_aplicados WHERE reparto_id = \$1/, { rows: [], rowCount: 1 }],
      [/UPDATE repartos_mano_obra\s+SET estado = 'ANULADO'/, { rows: [], rowCount: 1 }],
      [/INSERT INTO orden_eventos/, { rows: [], rowCount: 1 }]];
    await anularReparto(EMPRESA, 'yo', REPARTO, 'se le cargó a la orden equivocada');
    expect(sqlCon(/DELETE FROM reparto_dias_aplicados/)).toHaveLength(1);
    expect(sqlCon(/INSERT INTO orden_eventos/)[0][1][3]).toMatch(/quitaron 6 h.*orden equivocada/);
  });

  it('una orden cerrada ya fijo su costo: su reparto no se anula', async () => {
    mockRutas = [bloqueo('APLICADO'),
      [/FROM reparto_lineas l JOIN ordenes_produccion o/, [{ id: OP_A, folio: 'OP-000001', estado: 'CERRADA', horas: '6' }]],
      candado({ [OP_A]: 'CERRADA' })];
    await expect(anularReparto(EMPRESA, 'yo', REPARTO, 'x')).rejects.toThrow(/ya está cerrada/);
    expect(sqlCon(/DELETE/)).toHaveLength(0);
  });

  it('Y SE LEE CON CANDADO: si la cerraron mientras tanto, ya no se anula', async () => {
    mockRutas = [bloqueo('APLICADO'),
      [/FROM reparto_lineas l JOIN ordenes_produccion o/, [{ id: OP_A, folio: 'OP-000001', estado: 'TERMINADA', horas: '6' }]],
      candado({ [OP_A]: 'CERRADA' })];
    await expect(anularReparto(EMPRESA, 'yo', REPARTO, 'x')).rejects.toThrow(/ya está cerrada/);
    expect(sqlCon(/DELETE/)).toHaveLength(0);
  });

  it('descartar es solo para propuestas', async () => {
    mockRutas = [[/DELETE FROM repartos_mano_obra/, { rows: [], rowCount: 0 }]];
    await expect(descartarReparto(EMPRESA, REPARTO)).rejects.toThrow(/Sólo se descarta una propuesta/);
    expect(sqlCon(/DELETE/)[0][0]).toMatch(/estado = 'PROPUESTO'/);
  });

  describe('corregir un renglon', () => {
    const dia: [RegExp, any] = [/SELECT horas_checador FROM reparto_lineas/, [{ horas_checador: '8' }]];
    const orden = (x: any): [RegExp, any] => [/FROM ordenes_produccion\s+WHERE id = \$1/, [{ folio: 'OP-000002', estado: 'EN_PROCESO', ya_empezo: true, ...x }]];
    const corrige = (d: any = {}) => ajustarLinea(EMPRESA, REPARTO,
      { recursoId: JUAN, fecha: '2026-12-07', ordenId: OP_B, horas: '2', ...d });
    const resto: Array<[RegExp, any]> = [
      [/UPDATE reparto_lineas SET horas/, { rows: [], rowCount: 0 }],
      [/INSERT INTO reparto_lineas/, { rows: [], rowCount: 1 }],
      [/DELETE FROM reparto_lineas/, { rows: [], rowCount: 0 }],
      [/FROM repartos_mano_obra rp\s+JOIN centros_costo/, [{ id: REPARTO, estado: 'PROPUESTO', avisos: [] }]],
      [/FROM reparto_lineas l\s+JOIN recursos/, []],
    ];

    it('lo aplicado ya no se corrige', async () => {
      mockRutas = [bloqueo('APLICADO')];
      await expect(corrige()).rejects.toThrow(/ya no se corrige/);
    });

    it('solo se mueven horas de un dia que la persona checo', async () => {
      mockRutas = [bloqueo('PROPUESTO'), [/SELECT horas_checador FROM reparto_lineas/, []]];
      await expect(corrige()).rejects.toThrow(/no tiene horas checadas ese día/);
    });

    it('a una orden en proceso, que ya hubiera empezado ese dia', async () => {
      mockRutas = [bloqueo('PROPUESTO'), dia, orden({ estado: 'LIBERADA' })];
      await expect(corrige()).rejects.toThrow(/OP-000002 no está en proceso/);
      mockRutas = [bloqueo('PROPUESTO'), dia, orden({ ya_empezo: false })];
      await expect(corrige()).rejects.toThrow(/no había empezado el 07\/12\/2026/);
    });

    it('un renglon nuevo se agrega con lo checado del dia, y propuesto en cero', async () => {
      mockRutas = [bloqueo('PROPUESTO'), dia, orden({}), ...resto];
      await corrige();
      expect(sqlCon(/INSERT INTO reparto_lineas/)[0][1]).toEqual([EMPRESA, REPARTO, JUAN, '2026-12-07', '8', OP_B, '2']);
    });

    it('las horas: sin comas y no negativas', async () => {
      await expect(corrige({ horas: '-1' })).rejects.toThrow(/no puede ser menor que cero/);
      await expect(corrige({ horas: '1,5' })).rejects.toThrow(/no se puede leer/);
      await expect(corrige({ horas: '' })).rejects.toThrow(/Faltan las horas/);
    });
  });
});

// ===========================================================================
describe('LO QUE LLEVA UNA ORDEN', () => {
  it('material neto + gente aplicada + maquina y energia estandar, con las tarifas de su primer dia', async () => {
    mockRutas = [
      [/FROM ordenes_produccion o\s+WHERE o\.id = \$1/, [{ id: OP_A, folio: 'OP-000001', estado: 'EN_PROCESO', cantidad: '1000',
        unidad: 'H87', version_id: 'v', empezo: true, fecha_ref: '2026-12-01' }]],
      [/FROM receta_salidas/, [{ cantidad: '250', unidad: 'H87' }]],
      [/FROM receta_operaciones op/, [{ secuencia: 10, nombre: 'Extrusión', minutos_maquina: '30', minutos_hombre: '45',
        recurso_id: 'm1', codigo: 'EXT', recurso: 'Extrusora', consumo_especifico_unidad: null, tarifa_id: 't',
        costo_directo_hora: '0', factor_prestaciones: '0', depreciacion_hora: '40', mantenimiento_hora: '0', energia_hora: '0', otros_hora: '0' }]],
      [/FROM recurso_consumo_energia/, [{ recurso_id: 'm1', consumo: '10', base: 'HORA', fuente_id: 'f', codigo: 'CFE', nombre: 'Luz',
        kwh_por_unidad: null, densidad_kg_por_unidad: null, poder_calorifico_mj_kg: null, precio_unidad: '3' }]],
      [/FROM reparto_lineas l\s+JOIN repartos_mano_obra rp/, [{ recurso_id: JUAN, codigo: 'P01', nombre: 'Juan', horas: '2.5', importe: '175.000000', dias: '1' }]],
      [/FROM orden_consumos/, [{ tipo: 'CONSUMO', total: '500.00' }, { tipo: 'DEVOLUCION', total: '120.50' }]],
    ];
    const c = await conversionDeOrden(EMPRESA, OP_A);
    expect(c.material).toBe('379.50');
    expect(c.manoObra).toMatchObject({ horasEstandar: '3', horasAplicadas: '2.5', importe: '175.00' });
    expect(c.maquina).toMatchObject({ horas: '2', importe: '80.00' });
    expect(c.energia).toEqual({ kwh: '20', importe: '60.00' });
    expect(c.total).toBe('694.50');
    expect(c.fechaTarifas).toBe('01/12/2026');
    expect(c.avisos.join(' ')).toMatch(/pide 3\.00 h de gente y se le han aplicado 2\.50 h \(menos/);
    // la tarifa de la maquina y la de la luz, las de ESE dia
    expect(sqlCon(/FROM receta_operaciones op/)[0][1][2]).toBe('2026-12-01');
    expect(sqlCon(/FROM recurso_consumo_energia/)[0][1][2]).toBe('2026-12-01');
    // la gente: solo de repartos aplicados
    expect(sqlCon(/FROM reparto_lineas l\s+JOIN repartos_mano_obra rp/)[0][0]).toMatch(/rp\.estado = 'APLICADO'/);
  });
});

describe('LA CAPACIDAD DEL MES (G3)', () => {
  it('lo no usado va al resultado; las canceladas no cuentan como horas de maquina', async () => {
    mockRutas = [
      [/AS fin/, [{ fin: '2026-12-31' }]],
      [/FROM recursos r\s+JOIN centros_costo c/, [
        { id: 'm1', codigo: 'EXT', nombre: 'Extrusora', tipo: 'MAQUINA', horas_normales_mes: '100', centro_codigo: 'L1', centro: 'Línea',
          tarifa_id: 't', costo_directo_hora: '0', factor_prestaciones: '0', depreciacion_hora: '40', mantenimiento_hora: '0', energia_hora: '0', otros_hora: '0' },
        { id: JUAN, codigo: 'P01', nombre: 'Juan', tipo: 'PERSONA', horas_normales_mes: '200', centro_codigo: 'L1', centro: 'Línea',
          tarifa_id: null, costo_directo_hora: null },
      ]],
      [/FROM reparto_lineas l\s+JOIN repartos_mano_obra rp/, [{ recurso_id: JUAN, a_ordenes: '150', sin_orden: '20' }]],
      [/FROM ordenes_produccion o\s+JOIN receta_operaciones op/, [
        { id: OP_A, folio: 'OP-000001', cantidad: '1000', unidad: 'H87', version_id: 'v', recurso_id: 'm1', minutos: '600' }]],
      [/FROM receta_salidas/, [{ cantidad: '250', unidad: 'H87' }]],
    ];
    const c = await capacidadDelMes(EMPRESA, 2026, 12);
    const maq = c.renglones.find((r: any) => r.recursoId === 'm1') as any;
    expect(maq).toMatchObject({ horasReales: '40', absorbido: '1600.00', noAbsorbido: '2400.00' });
    const juan = c.renglones.find((r: any) => r.recursoId === JUAN) as any;
    expect(juan).toMatchObject({ horasReales: '150', sinOrden: '20', absorbido: null });
    expect(juan.aviso).toMatch(/Sin tarifa vigente el 31\/12\/2026/);
    expect(c.noAbsorbido).toBe('2400.00');
    const sql = sqlCon(/FROM ordenes_produccion o\s+JOIN receta_operaciones op/)[0][0];
    expect(sql).toMatch(/o\.estado <> 'CANCELADA'/);
    expect(sql).toMatch(/o\.fecha_inicio >= make_date\(\$2, \$3, 1\)/);
  });
});
