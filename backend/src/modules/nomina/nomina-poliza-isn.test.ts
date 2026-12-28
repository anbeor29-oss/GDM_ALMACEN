/**
 * El impuesto sobre nómina en la póliza: el gasto y su pasivo.
 */
jest.mock('../../config/database', () => ({ query: jest.fn() }));
jest.mock('../accounting/polizas.service', () => ({
  crearPoliza: jest.fn().mockResolvedValue({ id: 'poliza', folio: 7 }),
}));
jest.mock('./conceptos-cuenta.service', () => ({ conceptosConCuenta: jest.fn() }));

import { query } from '../../config/database';
import { crearPoliza } from '../accounting/polizas.service';
import { conceptosConCuenta } from './conceptos-cuenta.service';
import { CONCEPTOS_NOMINA } from './nomina-conceptos.data';
import {
  armarPoliza, armarPolizaPeriodo, generarPoliza, generarPolizaPeriodo, representacionFiniquito,
} from './nomina-poliza.service';

const q = query as unknown as jest.Mock;
const crear = crearPoliza as jest.Mock;
const EMPRESA = '11111111-1111-4111-8111-111111111111';
const PERIODO = '33333333-3333-4333-8333-333333333333';

const CUENTAS: any = {
  'PERCEPCION|001': '601.01', 'PERCEPCION|025': '601.13', 'DEDUCCION|002': '216.02', 'NETO|NETO': '210.01',
  'PROVISION|ISN_G': '601.29', 'PROVISION|ISN_P': '212.01',
};
/* Sobre la lista de verdad: a un concepto que no está en ella nadie puede ponerle cuenta. */
const asignadas = (c: Record<string, string | null>) => {
  const lista = CONCEPTOS_NOMINA.map((x) => ({ ...x, cuenta: c[`${x.grupo}|${x.clave}`] || null }));
  expect(lista.filter((x) => x.cuenta)).toHaveLength(Object.values(c).filter(Boolean).length);
  (conceptosConCuenta as jest.Mock).mockResolvedValue(lista);
};

interface Base {
  recibos: any[]; tasas: any[]; periodo?: any; hecha?: boolean; abonado?: string; capturadas?: number;
}
function base({ recibos, tasas, periodo, hecha = false, abonado = '0', capturadas = tasas.length }: Base) {
  q.mockImplementation(async (sql: string, args: any[]) => {
    if (/FROM nomina_periodos WHERE id/.test(sql)) {
      return { rows: [{
        id: PERIODO, anio: 2026, tipo: 'QUINCENAL', numero: 24, finiquito_tipo: null, estatus: 'CERRADO',
        fecha_fin: '2026-12-31', fecha_pago: '2026-12-30', es_asimilados: false, ...periodo }] };
    }
    if (/FROM nomina_isn_tasas/.test(sql)) {
      return /COUNT/.test(sql) ? { rows: [{ n: capturadas }] } : { rows: tasas };
    }
    if (/FROM nomina_recibos r/.test(sql)) return { rows: recibos };
    if (/FROM accounting_accounts/.test(sql)) return { rows: [{ id: `id-${args[1]}`, nombre: `Cuenta ${args[1]}` }] };
    if (/SUM\(l\.abono\)/.test(sql)) return { rows: [{ abonado }] };
    if (/SELECT 1 FROM journal_entries/.test(sql)) return { rowCount: hecha ? 1 : 0, rows: hecha ? [{}] : [] };
    throw new Error(`Consulta sin contestar: ${sql}`);
  });
}
const recibo = (entidad: string | null, sueldo: number, isr = 0, mas: any = {}) => ({
  entidad, total_otros_pagos: '0', neto: String(sueldo - isr), uuid: null,
  percepciones: [{ clave: '001', concepto: 'Sueldo', gravado: sueldo, exento: 0, importe: sueldo }],
  deducciones: isr ? [{ clave: '002', concepto: 'ISR', importe: isr }] : [],
  ...mas,
});
const tasa = (estado: string, t: string, excluye: string[] = []) => ({ estado, tasa: t, desde: '2026-01-01', excluye });
const partidas = (r: any) => r.lineas.map((l: any) => [l.codigo, l.cargo || 0, l.abono || 0]);
const partida = (r: any, codigo: string) => r.lineas.filter((l: any) => l.codigo === codigo);

beforeEach(() => { q.mockReset(); crear.mockClear(); asignadas(CUENTAS); });

describe('la póliza del periodo', () => {
  test('el gasto y el pasivo por el mismo importe; el neto y las retenciones no se mueven', async () => {
    base({ recibos: [recibo('JAL', 60000, 5000), recibo('JAL', 40000, 3000)], tasas: [tasa('JAL', '3.00')] });
    const r = await armarPolizaPeriodo(EMPRESA, PERIODO);
    expect(partidas(r)).toEqual([
      ['601.01', 100000, 0], ['216.02', 0, 8000], ['210.01', 0, 92000],
      ['601.29', 3000, 0], ['212.01', 0, 3000],
    ]);
    expect(r.sumaCargo).toBe(103000);
    expect(r.sumaAbono).toBe(103000);
    expect(r.cuadra).toBe(true);
    expect(r.lineas[3].concepto).toBe('Impuesto sobre nómina Jalisco 3.00 % sobre 100,000.00');
    expect(r.avisos).toEqual([]);
  });

  test('una partida por estado, cada una con su tasa', async () => {
    base({ recibos: [recibo('JAL', 10000), recibo('NLE', 10000)], tasas: [tasa('JAL', '3.00'), tasa('NLE', '2.50')] });
    const r = await armarPolizaPeriodo(EMPRESA, PERIODO);
    expect(partidas(r).filter((l: any) => l[0] === '601.29')).toEqual([['601.29', 300, 0], ['601.29', 250, 0]]);
    expect(partidas(r).filter((l: any) => l[0] === '212.01')).toEqual([['212.01', 0, 300], ['212.01', 0, 250]]);
    expect(r.cuadra).toBe(true);
  });

  test('lo que no se pagó por faltas no causa impuesto', async () => {
    base({
      recibos: [recibo('JAL', 7000, 0, { neto: '6000', deducciones: [{ clave: '020', concepto: 'Faltas', importe: 1000 }] })],
      tasas: [tasa('JAL', '3.00')],
    });
    asignadas({ ...CUENTAS, 'DEDUCCION|020': '601.01' });
    const r = await armarPolizaPeriodo(EMPRESA, PERIODO);
    expect(r.isn.renglones[0]).toMatchObject({ percepciones: 7000, noPagado: 1000, base: 6000, impuesto: 180 });
    expect(r.cuadra).toBe(true);
  });

  test('en un periodo de asimilados se respeta que el estado no los grave', async () => {
    const pago = { percepciones: [{ clave: '001', concepto: 'Pago', gravado: 8000, exento: 0 }] };
    base({
      recibos: [recibo('JAL', 8000, 0, pago)], tasas: [tasa('JAL', '3.00', ['ASIMILADOS'])],
      periodo: { es_asimilados: true },
    });
    expect((await armarPolizaPeriodo(EMPRESA, PERIODO)).isn.impuesto).toBe(0);
    base({ recibos: [recibo('JAL', 8000, 0, pago)], tasas: [tasa('JAL', '3.00', ['ASIMILADOS'])] });
    expect((await armarPolizaPeriodo(EMPRESA, PERIODO)).isn.impuesto).toBe(240);
  });

  test('la tasa es la vigente a la fecha de PAGO, y el estado, el del recibo', async () => {
    base({ recibos: [recibo('JAL', 100)], tasas: [tasa('JAL', '3.00')] });
    await armarPolizaPeriodo(EMPRESA, PERIODO);
    const [, args] = q.mock.calls.find((c) => /DISTINCT ON \(estado\)/.test(c[0]))!;
    expect(args).toEqual([EMPRESA, '2026-12-30']);
    const sql = q.mock.calls.find((c) => /FROM nomina_recibos r/.test(c[0]))![0].replace(/\s+/g, ' ');
    expect(sql).toContain("COALESCE(NULLIF(TRIM(r.entidad_federativa), ''), NULLIF(TRIM(e.entidad_federativa), '')) AS entidad");
  });

  test('sin fecha de pago se usa el fin del periodo, igual que la fecha de la póliza', async () => {
    base({ recibos: [recibo('JAL', 100)], tasas: [tasa('JAL', '3.00')], periodo: { fecha_pago: null } });
    const r = await armarPolizaPeriodo(EMPRESA, PERIODO);
    const [, args] = q.mock.calls.find((c) => /DISTINCT ON \(estado\)/.test(c[0]))!;
    expect(args[1]).toBe('2026-12-31');
    expect(r.periodo.fecha).toBe('2026-12-31');
  });

  test.each([
    ['gasto', 'PROVISION|ISN_G'], ['pasivo', 'PROVISION|ISN_P'],
  ])('sin la cuenta de %s la póliza se detiene y dice cuál falta', async (que, clave) => {
    asignadas({ ...CUENTAS, [clave]: null });
    base({ recibos: [recibo('JAL', 1000)], tasas: [tasa('JAL', '3.00')] });
    const r = await armarPolizaPeriodo(EMPRESA, PERIODO);
    expect(r.cuadra).toBe(false);
    expect(r.faltantes).toEqual([expect.objectContaining({ concepto: `Impuesto sobre nómina — ${que}`, importe: 30 })]);
    await expect(generarPolizaPeriodo(EMPRESA, PERIODO)).rejects.toThrow(/Impuesto sobre nómina/);
    expect(crear).not.toHaveBeenCalled();
  });

  test('sin tasa capturada la póliza sale como antes, y lo dice', async () => {
    base({ recibos: [recibo('JAL', 1000)], tasas: [] });
    const r = await armarPolizaPeriodo(EMPRESA, PERIODO);
    expect(partidas(r)).toEqual([['601.01', 1000, 0], ['210.01', 0, 1000]]);
    expect(r.cuadra).toBe(true);
    expect(r.avisos[0]).toMatch(/falta capturar la tasa/);
    const g: any = await generarPolizaPeriodo(EMPRESA, PERIODO);
    expect(g.creada).toBe(true);
    expect(g.avisos[0]).toMatch(/falta capturar la tasa/);
  });

  test('una tasa de 0.00 no deja partidas en ceros ni pide cuentas', async () => {
    asignadas({ ...CUENTAS, 'PROVISION|ISN_G': null, 'PROVISION|ISN_P': null });
    base({ recibos: [recibo('JAL', 1000)], tasas: [tasa('JAL', '0.00')] });
    const r = await armarPolizaPeriodo(EMPRESA, PERIODO);
    expect(partidas(r)).toEqual([['601.01', 1000, 0], ['210.01', 0, 1000]]);
    expect(r.faltantes).toEqual([]);
    expect(r.cuadra).toBe(true);
  });

  test('al generarla, las partidas del impuesto se asientan con las demás', async () => {
    base({ recibos: [recibo('JAL', 1000)], tasas: [tasa('JAL', '3.00')] });
    await generarPolizaPeriodo(EMPRESA, PERIODO, 'usuario');
    const p = crear.mock.calls[0][1];
    expect(p.fecha).toBe('2026-12-30');
    expect(p.lineas).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: 'id-601.29', cargo: 30 }),
      expect.objectContaining({ account_id: 'id-212.01', abono: 30 }),
    ]));
  });

  describe('si la póliza ya existía', () => {
    const caso = (abonado: string) => base({
      recibos: [recibo('JAL', 1000)], tasas: [tasa('JAL', '3.00')], hecha: true, abonado });

    test('sin el impuesto: dice cuánto falta y cómo corregirlo', async () => {
      caso('0');
      const r = await armarPolizaPeriodo(EMPRESA, PERIODO);
      expect(r.yaGenerada).toBe(true);
      expect(r.avisos).toEqual([expect.stringMatching(/sin el impuesto sobre nómina \(\$30\.00\).*bórrala.*vuelve a generarla/)]);
    });
    test('con otro importe: dice los dos', async () => {
      caso('20.00');
      expect((await armarPolizaPeriodo(EMPRESA, PERIODO)).avisos)
        .toEqual([expect.stringMatching(/\$20\.00.*\$30\.00/)]);
    });
    test('con el importe correcto: nada que decir', async () => {
      caso('30.00');
      expect((await armarPolizaPeriodo(EMPRESA, PERIODO)).avisos).toEqual([]);
    });
    test('no se duplica', async () => {
      caso('0');
      const g: any = await generarPolizaPeriodo(EMPRESA, PERIODO);
      expect(g.creada).toBe(false);
      expect(g.avisos[0]).toMatch(/sin el impuesto/);
      expect(crear).not.toHaveBeenCalled();
    });
  });
});

describe('cada concepto del recibo encuentra su cuenta', () => {
  const con = (deducciones: any[], neto: string) =>
    base({ recibos: [recibo('JAL', 10000, 0, { neto, deducciones })], tasas: [] });

  test('FONACOT llega al recibo como 011 y se asigna por su nombre', async () => {
    con([{ clave: '011', concepto: 'Cuota FONACOT', importe: 500 }], '9500');
    asignadas({ ...CUENTAS, 'DEDUCCION|FONACOT': '213.01' });
    const r = await armarPolizaPeriodo(EMPRESA, PERIODO);
    expect(partida(r, '213.01')).toMatchObject([{ abono: 500, concepto: 'Cuota FONACOT' }]);
    expect(r.cuadra).toBe(true);
  });

  test('una clave que no está en la lista va a la cuenta de respaldo, y si falta pide ésa', async () => {
    const raro = [{ clave: '014', concepto: 'Errores', importe: 300 }];
    con(raro, '9700');
    asignadas({ ...CUENTAS, 'DEDUCCION|004': '205.06' });
    let r = await armarPolizaPeriodo(EMPRESA, PERIODO);
    expect(partida(r, '205.06')).toMatchObject([{ abono: 300, concepto: 'Errores' }]);
    con(raro, '9700');
    asignadas(CUENTAS);
    r = await armarPolizaPeriodo(EMPRESA, PERIODO);
    expect(r.faltantes).toMatchObject([{ grupo: 'DEDUCCION', clave: '004', concepto: 'Errores', importe: 300 }]);
  });
});

describe('el INFONAVIT: dos claves del SAT, una sola cuenta', () => {
  const deducciones = [
    { clave: '009', concepto: 'Crédito INFONAVIT', importe: 700 },
    { clave: '004', concepto: 'Seguro de daños INFONAVIT', importe: 15 },
    { clave: '004', concepto: 'Botas', importe: 285 },
  ];
  const caso = () => base({ recibos: [recibo('JAL', 10000, 0, { neto: '9000', deducciones, origen: 'NEXO' })], tasas: [] });

  test('el crédito y el seguro se juntan; lo demás de la 004 va aparte', async () => {
    caso();
    asignadas({ ...CUENTAS, 'DEDUCCION|INFONAVIT': '211.03', 'DEDUCCION|004': '205.06' });
    const r = await armarPolizaPeriodo(EMPRESA, PERIODO);
    expect(partida(r, '211.03')).toMatchObject([
      { abono: 715, concepto: 'INFONAVIT: crédito y seguro de daños (descuento al trabajador)' }]);
    expect(partida(r, '205.06')).toMatchObject([{ abono: 285, concepto: 'Botas' }]);
    expect(r.cuadra).toBe(true);
  });

  test('sin la cuenta INFONAVIT la póliza se detiene y pide ésa', async () => {
    caso();
    asignadas({ ...CUENTAS, 'DEDUCCION|004': '205.06' });
    const r = await armarPolizaPeriodo(EMPRESA, PERIODO);
    expect(r.cuadra).toBe(false);
    expect(r.faltantes).toMatchObject([{ grupo: 'DEDUCCION', clave: 'INFONAVIT', importe: 715 }]);
  });
});

describe('un recibo timbrado con las claves viejas se asienta por lo que quiso decir', () => {
  const percepciones = [
    { clave: '001', concepto: 'Sueldo', gravado: 1000, exento: 0 },
    { clave: '015', concepto: 'Vales de despensa', gravado: 0, exento: 200 },
    { clave: '046', concepto: 'Comisiones', gravado: 300, exento: 0 },
  ];
  const cuentas = {
    ...CUENTAS, 'PERCEPCION|029': '601.14', 'PERCEPCION|028': '601.10',
    'PERCEPCION|015': '601.23', 'PERCEPCION|046': '601.31',
  };
  const caso = async (origen: string, excluye: string[] = []) => {
    base({ recibos: [recibo('JAL', 1500, 0, { percepciones, origen })], tasas: [tasa('JAL', '3.00', excluye)] });
    asignadas(cuentas);
    return armarPolizaPeriodo(EMPRESA, PERIODO);
  };

  test('si lo hizo NEXO: despensa y comisiones, no becas ni asimilados', async () => {
    const r = await caso('NEXO');
    expect(partida(r, '601.14')).toMatchObject([{ cargo: 200, concepto: 'Vales de despensa' }]);
    expect(partida(r, '601.10')).toMatchObject([{ cargo: 300, concepto: 'Comisiones' }]);
    expect([...partida(r, '601.23'), ...partida(r, '601.31')]).toEqual([]);
    expect(r.cuadra).toBe(true);
  });

  test('si lo hizo otro sistema, la clave ya era la del SAT', async () => {
    const r = await caso('CONTPAQ');
    expect(partida(r, '601.23')).toMatchObject([{ cargo: 200 }]);
    expect(partida(r, '601.31')).toMatchObject([{ cargo: 300 }]);
  });

  test('y el impuesto sobre nómina deja fuera lo que el estado dice, por su concepto', async () => {
    expect((await caso('NEXO', ['029'])).isn.renglones[0]).toMatchObject({ noGravado: 200, base: 1300 });
    expect((await caso('NEXO', ['ASIMILADOS'])).isn.renglones[0]).toMatchObject({ noGravado: 0, base: 1500 });
    expect((await caso('CONTPAQ', ['ASIMILADOS'])).isn.renglones[0]).toMatchObject({ noGravado: 300, base: 1200 });
  });

  test('las dos consultas traen quién hizo el recibo', async () => {
    await caso('NEXO');
    base({ recibos: [], tasas: [] });
    await armarPoliza(EMPRESA, 'r1').catch(() => undefined);
    const sqls = q.mock.calls.map((c) => c[0]).filter((s: string) => /FROM nomina_recibos r/.test(s));
    expect(sqls.length).toBeGreaterThan(1);
    for (const s of sqls) expect(s).toMatch(/r\.origen/);
  });
});

test('un renglón que junta varios nombres lleva el de la lista; con uno solo, el suyo', async () => {
  const bonos = (concepto: string) => recibo('JAL', 100, 0, {
    percepciones: [{ clave: '038', concepto, gravado: 100, exento: 0 }] });
  asignadas({ ...CUENTAS, 'PERCEPCION|038': '601.25' });
  base({ recibos: [bonos('Bono de fin de obra'), bonos('Bono de fin de obra')], tasas: [] });
  expect(partida(await armarPolizaPeriodo(EMPRESA, PERIODO), '601.25')).toMatchObject([{ cargo: 200, concepto: 'Bono de fin de obra' }]);
  base({ recibos: [bonos('Bono de fin de obra'), bonos('Premio')], tasas: [] });
  const [junto] = partida(await armarPolizaPeriodo(EMPRESA, PERIODO), '601.25');
  expect(junto.concepto).toBe(CONCEPTOS_NOMINA.find((c) => c.grupo === 'PERCEPCION' && c.clave === '038')!.nombre);
});

describe('la póliza del finiquito', () => {
  const UUID = '44444444-4444-4444-8444-444444444444';
  const finiquito = (mas: any = {}) => ({
    id: 'r1', uuid: UUID, nombre: 'PERSONA DE ENSAYO', periodo_numero: 3, finiquito_tipo: 'LIQUIDACION',
    fecha_fin: '2026-12-15', fecha_pago: '2026-12-18', es_asimilados: false, entidad: 'JAL',
    total_otros_pagos: '0', neto: '34000', isr: '1000',
    percepciones: [
      { clave: '001', concepto: 'Sueldo', gravado: 5000, exento: 0 },
      { clave: '025', concepto: 'Indemnización', gravado: 20000, exento: 10000 },
    ],
    deducciones: [{ clave: '002', concepto: 'ISR', importe: 1000 }],
    ...mas,
  });

  test('lleva su impuesto, sin lo que el estado no grava, y las partidas no traen el UUID del CFDI', async () => {
    base({ recibos: [finiquito()], tasas: [tasa('JAL', '3.00', ['025'])] });
    const r = await armarPoliza(EMPRESA, 'r1');
    const isn = r.lineas.filter((l: any) => ['601.29', '212.01'].includes(l.codigo));
    expect(isn.map((l: any) => [l.codigo, l.cargo || 0, l.abono || 0])).toEqual([['601.29', 150, 0], ['212.01', 0, 150]]);
    for (const l of isn) expect((l as any).uuid_cfdi).toBeUndefined();
    expect(r.cuadra).toBe(true);
    const [, args] = q.mock.calls.find((c) => /DISTINCT ON \(estado\)/.test(c[0]))!;
    expect(args).toEqual([EMPRESA, '2026-12-18']);
  });

  test('tampoco aquí causan impuesto las faltas', async () => {
    asignadas({ ...CUENTAS, 'DEDUCCION|020': '601.01' });
    base({
      recibos: [finiquito({ neto: '33000', deducciones: [
        { clave: '002', concepto: 'ISR', importe: 1000 }, { clave: '020', concepto: 'Faltas', importe: 1000 }] })],
      tasas: [tasa('JAL', '3.00')],
    });
    expect((await armarPoliza(EMPRESA, 'r1')).isn).toMatchObject({ base: 34000, impuesto: 1020 });
  });

  test('con claves viejas y seguro INFONAVIT, igual que la del periodo; lo que se imprime no se traduce', async () => {
    const percepciones = [{ clave: '039', concepto: 'Otros ingresos gravados', gravado: 35000, exento: 0 }];
    base({
      recibos: [finiquito({ origen: 'NEXO', percepciones, neto: '34985', isr: '0',
        deducciones: [{ clave: '004', concepto: 'Seguro de daños INFONAVIT', importe: 15 }] })],
      tasas: [tasa('JAL', '3.00', ['038'])],
    });
    asignadas({ ...CUENTAS, 'PERCEPCION|038': '601.25', 'DEDUCCION|INFONAVIT': '211.03' });
    const r = await armarPoliza(EMPRESA, 'r1');
    expect(partida(r, '601.25')).toMatchObject([{ cargo: 35000 }]);
    expect(partida(r, '211.03')).toMatchObject([{ abono: 15 }]);
    expect(r.isn).toMatchObject({ base: 0, impuesto: 0 });
    expect(r.cuadra).toBe(true);
    const papel = await representacionFiniquito(EMPRESA, 'r1');
    expect(papel.percepciones).toMatchObject([{ clave: '039', concepto: 'Otros ingresos gravados' }]);
  });

  test('se asienta al generarla', async () => {
    base({ recibos: [finiquito()], tasas: [tasa('JAL', '3.00')] });
    await generarPoliza(EMPRESA, 'r1');
    expect(crear.mock.calls[0][1].lineas).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: 'id-601.29', cargo: 1050 }),
      expect.objectContaining({ account_id: 'id-212.01', abono: 1050 }),
    ]));
  });
});
