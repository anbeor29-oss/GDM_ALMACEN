/**
 * El motor antiduplicados.
 *
 * El principio que se prueba aquí, y que es el que puede salir mal de un modo
 * caro: UNA FACTURA TIENE VARIOS ASIENTOS LEGÍTIMOS. La venta, cada cobro, la
 * nota de crédito, la cancelación. Lo que no se repite es el MISMO EVENTO.
 *
 * Un antiduplicados que compare sólo el UUID impediría contabilizar el pago de
 * una PPD —porque su factura "ya está"— y eso es peor que el duplicado que
 * pretende evitar: rompe la contabilidad de quien tiene razón.
 */
jest.mock('../../config/database');

import { query } from '../../config/database';
import {
  llaveEvento, eventoDeLlave, revisar, registrar,
} from './antiduplicados.service';

const q = query as jest.Mock;
const EMPRESA = '11111111-1111-1111-1111-111111111111';
const UUID = 'AAAABBBB-CCCC-DDDD-EEEE-FFFF00001111';

/** Una póliza como la devuelve la consulta. */
const poliza = (over: any = {}) => ({
  id: 'p1', tipo: 'INGRESO', folio: 7, fecha: '2026-11-30',
  concepto: 'Venta', origen: 'CFDI', origen_uuid: UUID, ...over,
});

/** Hace que TODAS las consultas no encuentren nada. */
const nadaEnLaBase = () => q.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });

beforeEach(() => { nadaEnLaBase(); });

describe('la llave es EVENTO + UUID, no el UUID solo', () => {
  it('la venta y su cobro NO comparten llave', () => {
    expect(llaveEvento('VENTA', UUID)).not.toBe(llaveEvento('COBRO', UUID));
  });

  it('los eventos que pueden coexistir sobre un mismo CFDI no se pisan', () => {
    const llaves = (['VENTA', 'COBRO', 'PAGO', 'NOTA_CREDITO'] as const)
      .map((e) => llaveEvento(e, UUID));
    expect(new Set(llaves).size).toBe(llaves.length);
  });

  it('la depreciación y la nómina del periodo NO se llavean por UUID', () => {
    /* Se identifican por PERIODO (DEPRE-AAAA-MM, NOMINA-PERIODO:<id>) y cada
     * una trae su propia guardia. Inventarles un prefijo aquí haría que la
     * llave nunca empatara con la real: la revisión parecería mirar y
     * estaría ciega. Se reconocen al LEER, que es para lo que sirven. */
    expect(eventoDeLlave('DEPRE-2026-11')).toBe('DEPRECIACION');
    expect(eventoDeLlave('NOMINA-PERIODO:abc')).toBe('NOMINA');
  });

  it('reconoce también las llaves de los respaldos importados', () => {
    expect(eventoDeLlave('CTLK:9f3a')).toBe('OTRO');
    expect(eventoDeLlave('CPQ:1234')).toBe('OTRO');
  });

  it('VENTA y COMPRA SÍ comparten llave, y está bien', () => {
    /* Un comprobante o lo emite la empresa o lo recibe: nunca las dos cosas.
     * Darles llaves distintas no protegeria de nada y romperia la
     * idempotencia de todo lo ya asentado, que usa el UUID pelon. */
    expect(llaveEvento('VENTA', UUID)).toBe(llaveEvento('COMPRA', UUID));
  });

  it('la de VENTA es el UUID pelón — la convención histórica no se rompe', () => {
    /* Cambiarla invalidaría la idempotencia de todo lo ya asentado: cada
     * póliza existente dejaría de reconocerse y se regeneraría DUPLICADA. */
    expect(llaveEvento('VENTA', UUID)).toBe(UUID);
    expect(llaveEvento('COMPRA', UUID)).toBe(UUID);
  });

  it('normaliza a mayúsculas: el mismo UUID en minúsculas es el mismo', () => {
    expect(llaveEvento('COBRO', UUID.toLowerCase())).toBe(llaveEvento('COBRO', UUID));
  });

  it('sin UUID no hay llave', () => {
    expect(llaveEvento('VENTA', null)).toBeNull();
    expect(llaveEvento('VENTA', '   ')).toBeNull();
  });

  it('y se puede leer al revés: de la llave al evento', () => {
    expect(eventoDeLlave(`COBROPUE:${UUID}`)).toBe('COBRO');
    expect(eventoDeLlave(`PAGOPUE:${UUID}`)).toBe('PAGO');
    expect(eventoDeLlave(null)).toBe('MANUAL');
  });
});

describe('NIVEL 1 — exacto: bloquea', () => {
  it('la misma operación dos veces se bloquea', async () => {
    q.mockReset().mockResolvedValueOnce({ rows: [poliza()] });
    const r = await revisar(EMPRESA, { evento: 'VENTA', uuid: UUID, fecha: '2026-11-30' });
    expect(r.bloquea).toBe(true);
    expect(r.hallazgos[0].nivel).toBe(1);
    expect(r.hallazgos[0].poliza!.folio).toBe(7);
  });

  it('el mensaje dice CUÁL póliza, no «error»', async () => {
    q.mockReset().mockResolvedValueOnce({ rows: [poliza()] });
    const r = await revisar(EMPRESA, { evento: 'VENTA', uuid: UUID, fecha: '2026-11-30' });
    expect(r.hallazgos[0].motivo).toMatch(/INGRESO 7/);
  });

  it('un comprobante ligado por OTRA vía (respaldo importado) también bloquea', async () => {
    /* La primera consulta —por llave— no encuentra; la segunda —las tres
     * vías— sí. Es el caso del respaldo de Contalink, cuyo origen_uuid es
     * «CTLK:<hash>» y liga el UUID en otra tabla. */
    q.mockReset()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [poliza({ origen: 'CTLK', origen_uuid: 'CTLK:abc123' })] });
    const r = await revisar(EMPRESA, { evento: 'COMPRA', uuid: UUID, fecha: '2026-11-30' });
    expect(r.bloquea).toBe(true);
    expect(r.hallazgos[0].comoEmpato).toMatch(/ya está ligado/i);
  });

  it('cuando bloquea NO sigue buscando: un solo hallazgo, el concluyente', async () => {
    q.mockReset().mockResolvedValueOnce({ rows: [poliza()] });
    const r = await revisar(EMPRESA, { evento: 'VENTA', uuid: UUID, fecha: '2026-11-30', total: 100 });
    expect(r.hallazgos).toHaveLength(1);
  });
});

describe('PPD: la factura y sus pagos son asientos DISTINTOS', () => {
  /* LA BASE DICE QUE SÍ: la factura ya tiene póliza.
   *
   * La 1ª consulta (por llave COBROPUE:uuid) no encuentra —ese cobro es
   * nuevo—; la 2ª (las tres vías del UUID) SÍ encuentra la póliza de la
   * venta. Un motor ingenuo bloquearía aquí. Este no debe: son eventos
   * distintos del mismo comprobante. */
  const facturaYaContabilizada = () => q.mockReset()
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValue({ rows: [poliza()] });

  it('el COBRO no se bloquea aunque la factura YA esté contabilizada', async () => {
    facturaYaContabilizada();
    const r = await revisar(EMPRESA, { evento: 'COBRO', uuid: UUID, fecha: '2026-12-05' });
    expect(r.bloquea).toBe(false);
  });

  it('el PAGO tampoco', async () => {
    facturaYaContabilizada();
    const r = await revisar(EMPRESA, { evento: 'PAGO', uuid: UUID, fecha: '2026-12-05' });
    expect(r.bloquea).toBe(false);
  });

  it('y para comparar: con esa MISMA base, una VENTA repetida sí se bloquea', async () => {
    /* Mismo estado de la base, distinto evento, distinta decisión. Es la
     * prueba de que lo que separa los casos es el EVENTO. */
    facturaYaContabilizada();
    const r = await revisar(EMPRESA, { evento: 'VENTA', uuid: UUID, fecha: '2026-11-30' });
    expect(r.bloquea).toBe(true);
  });

  it('pero el MISMO cobro dos veces sí se bloquea', async () => {
    q.mockReset().mockResolvedValueOnce({ rows: [poliza({ origen_uuid: `COBROPUE:${UUID}`, tipo: 'DIARIO', folio: 3 })] });
    const r = await revisar(EMPRESA, { evento: 'COBRO', uuid: UUID, fecha: '2026-12-05' });
    expect(r.bloquea).toBe(true);
    expect(r.hallazgos[0].poliza!.evento).toBe('COBRO');
  });

  it('la NOTA DE CRÉDITO es su propio evento, no un duplicado de la venta', async () => {
    expect(llaveEvento('NOTA_CREDITO', UUID)).not.toBe(llaveEvento('VENTA', UUID));
  });
});

describe('NIVEL 2 — datos fiscales: avisa, no bloquea', () => {
  const cand = {
    evento: 'COMPRA' as const, fecha: '2026-11-30', total: 1160,
    rfcEmisor: 'AAA010101AAA', rfcReceptor: 'BBB020202BB2', folio: '1234',
  };

  it('avisa cuando empatan tercero, folio y fecha', async () => {
    /* Sin UUID el nivel 1 no consulta nada (no hay llave que buscar), asi
     * que la PRIMERA consulta es la del nivel 2. */
    q.mockReset()
      .mockResolvedValueOnce({ rows: [poliza({ tipo: 'EGRESO', folio: 12 })] })  // n2
      .mockResolvedValueOnce({ rows: [] });                                      // n3
    const r = await revisar(EMPRESA, cand);
    expect(r.duplicado).toBe(true);
    expect(r.bloquea).toBe(false);
    expect(r.hallazgos[0].nivel).toBe(2);
  });

  it('NO corre sin las dos puntas: con menos, degenera en el nivel 3', async () => {
    const r = await revisar(EMPRESA, { ...cand, rfcReceptor: null });
    /* Si hubiera corrido, la consulta del nivel 2 sería la 2ª llamada. */
    expect(r.hallazgos.every((h) => h.nivel !== 2)).toBe(true);
  });

  it('no aplica al público en general: repetir folio e importe ahí es normal', async () => {
    const r = await revisar(EMPRESA, { ...cand, rfcReceptor: 'XAXX010101000' });
    expect(r.hallazgos.every((h) => h.nivel !== 2)).toBe(true);
  });
});

describe('NIVEL 3 — económico: avisa, NUNCA bloquea', () => {
  const cand = {
    evento: 'PAGO' as const, fecha: '2026-11-30', total: 5000,
    rfcEmisor: 'AAA010101AAA',
  };

  it('avisa con misma fecha, importe y tercero', async () => {
    /* Sin UUID y sin folio, ni el nivel 1 ni el 2 consultan: la unica
     * consulta es la del nivel 3. */
    q.mockReset().mockResolvedValueOnce({ rows: [poliza({ tipo: 'EGRESO', folio: 44 })] });
    const r = await revisar(EMPRESA, cand);
    expect(r.duplicado).toBe(true);
    expect(r.bloquea).toBe(false);
    expect(r.hallazgos[0].nivel).toBe(3);
  });

  it('el aviso DICE que puede ser legítimo', async () => {
    q.mockReset().mockResolvedValueOnce({ rows: [poliza()] });
    const r = await revisar(EMPRESA, cand);
    expect(r.hallazgos[0].motivo).toMatch(/puede ser leg[ií]timo/i);
  });

  it('sin importe no dice nada: todo empataría con todo', async () => {
    const r = await revisar(EMPRESA, { ...cand, total: 0 });
    expect(r.duplicado).toBe(false);
  });

  it('sin tercero tampoco', async () => {
    const r = await revisar(EMPRESA, { ...cand, rfcEmisor: null });
    expect(r.duplicado).toBe(false);
  });

  it('no aplica al público en general', async () => {
    const r = await revisar(EMPRESA, { ...cand, rfcEmisor: 'XAXX010101000' });
    expect(r.duplicado).toBe(false);
  });
});

describe('no se repite el mismo hallazgo dos veces', () => {
  it('si el nivel 2 y el 3 señalan la MISMA póliza, se reporta una vez', async () => {
    const misma = poliza({ id: 'p9', folio: 99 });
    q.mockReset()
      .mockResolvedValueOnce({ rows: [misma] })   // n2
      .mockResolvedValueOnce({ rows: [misma] });  // n3, la MISMA póliza
    const r = await revisar(EMPRESA, {
      evento: 'COMPRA', fecha: '2026-11-30', total: 1160,
      rfcEmisor: 'AAA010101AAA', rfcReceptor: 'BBB020202BB2', folio: '1234',
    });
    expect(r.hallazgos).toHaveLength(1);
  });
});

describe('la bitácora no puede tumbar la contabilidad', () => {
  it('si el registro falla, no revienta hacia afuera', async () => {
    q.mockReset().mockRejectedValue(new Error('se cayó la tabla del log'));
    await expect(registrar(EMPRESA,
      { evento: 'VENTA', uuid: UUID, fecha: '2026-11-30' },
      { nivel: 1, bloquea: true, motivo: 'x', comoEmpato: 'y', poliza: null },
    )).resolves.toBeUndefined();
  });
});

describe('sin nada que comparar', () => {
  it('una póliza manual sin UUID ni importe no dispara nada', async () => {
    const r = await revisar(EMPRESA, { evento: 'MANUAL', fecha: '2026-11-30' });
    expect(r.duplicado).toBe(false);
    expect(r.bloquea).toBe(false);
  });
});
