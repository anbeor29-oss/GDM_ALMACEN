/**
 * TRASPASO entre cuentas propias: una póliza, las dos puntas.
 *
 * El mismo dinero aparece dos veces —sale del banco A, entra al banco B— y no
 * hay CFDI que los una, porque nadie se factura a sí mismo. Antes esto se
 * resolvía con «Cuenta directa» en UNA punta y confiando en que la otra se
 * cotejara sola; si alguien contabilizaba las dos, **se duplicaba sin que nada
 * avisara**: el candado anti-duplicado del motor es por `cfdi_uuid`, y aquí no
 * hay UUID.
 *
 * Lo que se prueba:
 *  · el asiento, en las dos direcciones (carga quien recibe, abona quien entrega);
 *  · que la punta espejo quede amarrada a ESTA póliza, que es lo que impide la
 *    segunda contabilización;
 *  · que si la espejo YA está contabilizada, la función se niegue y no asiente
 *    nada —ése es el daño que se vino a evitar—;
 *  · y que cuando no hay espejo todavía, la póliza se haga igual pero se DIGA,
 *    en vez de dejarlo a la suerte.
 *
 * No necesita base: se le responde a `query` según el SQL que pide.
 */
jest.mock('../../config/database', () => ({ query: jest.fn() }));
jest.mock('../accounting/polizas.service', () => ({ crearPoliza: jest.fn() }));
jest.mock('../accounting/catalogo-terceros.service', () => ({ resolverOCrearSubcuentaTercero: jest.fn() }));
jest.mock('../nomina/conceptos-cuenta.service', () => ({ conceptosConCuenta: jest.fn() }));
jest.mock('../../utils/reporte-pdf', () => ({ reporteTablaPdf: jest.fn() }));

import { query } from '../../config/database';
import { crearPoliza } from '../accounting/polizas.service';
import { contabilizarTraspaso } from './conciliacion-contable.service';

const consulta = query as unknown as jest.Mock;
const poliza = crearPoliza as unknown as jest.Mock;

const EMPRESA = '11111111-1111-1111-1111-111111111111';
const MOV = 'mov-origen';
const CTA_ORIGEN = 'cta-banco-A';
const CTA_DESTINO = 'cta-banco-B';
const C102_A = 'contable-102-01';
const C102_B = 'contable-102-02';
const GRUPO = 'grupo-traspaso';

/** El movimiento que se está contabilizando, como lo devuelve el primer SELECT. */
const movimiento = (extra: any = {}) => ({
  id: MOV, company_id: EMPRESA, cuenta_id: CTA_ORIGEN,
  fecha_ymd: '2026-11-18', concepto: 'TRASPASO A CUENTA PROPIA',
  deposito: 0, retiro: 50000, poliza_id: null,
  banco_cuenta_id: C102_A, banco_alias: 'BBVA Principal',
  ...extra,
});

const destino = (extra: any = {}) => ({
  id: CTA_DESTINO, alias: 'Banorte Nómina', cuenta_contable_id: C102_B, tipo: 'CHEQUES', ...extra,
});

function monta(datos: { mov?: any; dest?: any; espejo?: any; linea?: any } = {}) {
  const mov = datos.mov === null ? null : (datos.mov || movimiento());
  const dest = datos.dest === null ? null : (datos.dest || destino());
  consulta.mockReset();
  consulta.mockImplementation(async (sql: string) => {
    const s = String(sql);
    if (/FROM bancos_movimientos bm JOIN bancos_cuentas bc/.test(s)) {
      return { rows: mov ? [mov] : [], rowCount: mov ? 1 : 0 };
    }
    if (/FROM bancos_cuentas\s+WHERE id=\$1/.test(s)) {
      return { rows: dest ? [dest] : [], rowCount: dest ? 1 : 0 };
    }
    if (/LEFT JOIN journal_entries je ON je\.id = bm\.poliza_id/.test(s)) {
      return { rows: datos.espejo ? [datos.espejo] : [], rowCount: datos.espejo ? 1 : 0 };
    }
    if (/SELECT id FROM journal_lines WHERE entry_id=\$1 AND account_id=\$2/.test(s)) {
      const l = datos.linea === undefined ? { id: 'linea-102-B' } : datos.linea;
      return { rows: l ? [l] : [], rowCount: l ? 1 : 0 };
    }
    if (/gen_random_uuid/.test(s)) return { rows: [{ id: GRUPO }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
}

const asiento = () => poliza.mock.calls[poliza.mock.calls.length - 1][1];
const lineas = () => asiento().lineas as any[];
/** Los UPDATE a bancos_movimientos, con sus parámetros. */
const updates = () => consulta.mock.calls
  .filter((c) => /UPDATE bancos_movimientos/.test(String(c[0])))
  .map((c) => ({ sql: String(c[0]), args: c[1] }));

beforeEach(() => {
  jest.clearAllMocks();
  poliza.mockResolvedValue({ id: 'pol-traspaso', folio: 77 });
});

describe('el asiento', () => {
  it('un RETIRO carga la cuenta que recibe y abona la que entrega', async () => {
    monta();
    const r: any = await contabilizarTraspaso(EMPRESA, MOV, CTA_DESTINO);

    expect(r.ok).toBe(true);
    expect(lineas()).toEqual([
      { account_id: C102_B, cargo: 50000, concepto: expect.stringContaining('Traspaso enviado') },
      { account_id: C102_A, abono: 50000, concepto: expect.stringContaining('Traspaso enviado') },
    ]);
    expect(asiento().tipo).toBe('DIARIO');
  });

  it('un DEPÓSITO lo hace al revés: carga ésta y abona la de donde vino', async () => {
    monta({ mov: movimiento({ deposito: 50000, retiro: 0, concepto: 'ABONO DE CUENTA PROPIA' }) });
    const r: any = await contabilizarTraspaso(EMPRESA, MOV, CTA_DESTINO);

    expect(r.ok).toBe(true);
    expect(lineas()).toEqual([
      { account_id: C102_A, cargo: 50000, concepto: expect.stringContaining('Traspaso recibido') },
      { account_id: C102_B, abono: 50000, concepto: expect.stringContaining('Traspaso recibido') },
    ]);
  });

  it('es UNA sola póliza, no una por punta', async () => {
    monta({ espejo: { id: 'mov-espejo', poliza_id: null, fecha_dmy: '18/11/2026' } });
    await contabilizarTraspaso(EMPRESA, MOV, CTA_DESTINO);
    expect(poliza).toHaveBeenCalledTimes(1);
  });

  it('la póliza nombra la otra cuenta, para que el libro diario se entienda', async () => {
    monta();
    await contabilizarTraspaso(EMPRESA, MOV, CTA_DESTINO);
    expect(asiento().concepto).toContain('Banorte Nómina');
    expect(asiento().regla).toBe('conciliacion_traspaso');
  });
});

describe('la punta espejo', () => {
  it('si está libre, queda CONCILIADA contra la línea de esta misma póliza', async () => {
    monta({ espejo: { id: 'mov-espejo', poliza_id: null, fecha_dmy: '19/11/2026' } });
    const r: any = await contabilizarTraspaso(EMPRESA, MOV, CTA_DESTINO);

    expect(r.espejo).toBe('amarrado');
    const upEspejo = updates().find((u) => u.args[0] === 'mov-espejo');
    expect(upEspejo).toBeDefined();
    expect(upEspejo!.sql).toMatch(/concil_estado='conciliado'/);
    expect(upEspejo!.args).toEqual(['mov-espejo', 'pol-traspaso', 'linea-102-B', GRUPO]);
  });

  it('la línea de la 102 destino se aparta, para que no la coteje otro grupo', async () => {
    monta({ espejo: { id: 'mov-espejo', poliza_id: null, fecha_dmy: '19/11/2026' } });
    await contabilizarTraspaso(EMPRESA, MOV, CTA_DESTINO);

    const ins = consulta.mock.calls.find((c) => /INSERT INTO bancos_conciliacion_lineas/.test(String(c[0])));
    expect(ins).toBeDefined();
    expect(ins![1]).toEqual([EMPRESA, GRUPO, 'linea-102-B', 'pol-traspaso']);
  });

  it('el aviso dice que las dos puntas quedaron', async () => {
    monta({ espejo: { id: 'mov-espejo', poliza_id: null, fecha_dmy: '19/11/2026' } });
    const r: any = await contabilizarTraspaso(EMPRESA, MOV, CTA_DESTINO);
    expect(r.aviso).toContain('19/11/2026');
    expect(r.aviso).toContain('Banorte Nómina');
  });
});

describe('LA DUPLICACIÓN, que es lo que se vino a evitar', () => {
  it('si la otra punta YA está contabilizada, se niega', async () => {
    monta({ espejo: { id: 'mov-espejo', poliza_id: 'pol-vieja', folio: 12, poliza_tipo: 'DIARIO', fecha_dmy: '19/11/2026' } });
    const r: any = await contabilizarTraspaso(EMPRESA, MOV, CTA_DESTINO);

    expect(r.error).toBeDefined();
    expect(r.error).toContain('#12');
    expect(r.error).toMatch(/doble/);
  });

  it('y al negarse NO asienta nada ni toca ningún movimiento', async () => {
    monta({ espejo: { id: 'mov-espejo', poliza_id: 'pol-vieja', folio: 12, poliza_tipo: 'DIARIO', fecha_dmy: '19/11/2026' } });
    await contabilizarTraspaso(EMPRESA, MOV, CTA_DESTINO);

    expect(poliza).not.toHaveBeenCalled();
    expect(updates()).toHaveLength(0);
  });

  it('un movimiento ya contabilizado no se vuelve a asentar', async () => {
    monta({ mov: movimiento({ poliza_id: 'pol-x' }) });
    const r: any = await contabilizarTraspaso(EMPRESA, MOV, CTA_DESTINO);
    expect(r.error).toMatch(/ya está contabilizado/);
    expect(poliza).not.toHaveBeenCalled();
  });
});

describe('cuando la otra punta todavía no existe', () => {
  it('la póliza se crea igual: es lo que ya pasaba y lo que el usuario espera', async () => {
    monta({ espejo: null });
    const r: any = await contabilizarTraspaso(EMPRESA, MOV, CTA_DESTINO);
    expect(r.ok).toBe(true);
    expect(r.espejo).toBe('no_encontrado');
    expect(poliza).toHaveBeenCalledTimes(1);
  });

  it('pero lo DICE, y advierte que no se contabilice otra vez', async () => {
    monta({ espejo: null });
    const r: any = await contabilizarTraspaso(EMPRESA, MOV, CTA_DESTINO);
    expect(r.aviso).toMatch(/NO se encontró la otra punta/);
    expect(r.aviso).toMatch(/NO la contabilices otra vez/);
  });
});

describe('lo que se marca en la punta que sí se asienta', () => {
  it('queda contabilizada, clasificada como traspaso y apuntando a la 102 destino', async () => {
    monta({ espejo: null });
    await contabilizarTraspaso(EMPRESA, MOV, CTA_DESTINO);

    const up = updates().find((u) => u.args[0] === MOV);
    expect(up).toBeDefined();
    expect(up!.sql).toMatch(/concil_estado='contabilizado'/);
    expect(up!.sql).toMatch(/clasificacion='traspaso'/);
    expect(up!.args).toEqual([MOV, 'pol-traspaso', C102_B]);
  });
});

describe('lo que no deja pasar', () => {
  it('sin cuenta destino elegida', async () => {
    monta();
    const r: any = await contabilizarTraspaso(EMPRESA, MOV, '');
    expect(r.error).toMatch(/elige la cuenta de banco/);
  });

  it('la misma cuenta como origen y destino no es un traspaso', async () => {
    monta();
    const r: any = await contabilizarTraspaso(EMPRESA, MOV, CTA_ORIGEN);
    expect(r.error).toMatch(/misma cuenta/);
    expect(poliza).not.toHaveBeenCalled();
  });

  it('el destino sin cuenta contable ligada se nombra por su alias', async () => {
    monta({ dest: destino({ cuenta_contable_id: null }) });
    const r: any = await contabilizarTraspaso(EMPRESA, MOV, CTA_DESTINO);
    expect(r.error).toContain('Banorte Nómina');
    expect(r.error).toMatch(/Tesorería → Bancos/);
  });

  it('el ORIGEN sin cuenta contable también se detiene', async () => {
    monta({ mov: movimiento({ banco_cuenta_id: null }) });
    const r: any = await contabilizarTraspaso(EMPRESA, MOV, CTA_DESTINO);
    expect(r.error).toMatch(/ESTA cuenta bancaria/);
  });

  it('un movimiento sin importe', async () => {
    monta({ mov: movimiento({ deposito: 0, retiro: 0 }) });
    const r: any = await contabilizarTraspaso(EMPRESA, MOV, CTA_DESTINO);
    expect(r.error).toMatch(/no tiene importe/);
  });

  it('un movimiento con depósito Y retiro a la vez: se revisa, no se adivina', async () => {
    monta({ mov: movimiento({ deposito: 100, retiro: 50 }) });
    const r: any = await contabilizarTraspaso(EMPRESA, MOV, CTA_DESTINO);
    expect(r.error).toMatch(/depósito y retiro a la vez/);
    expect(poliza).not.toHaveBeenCalled();
  });
});
