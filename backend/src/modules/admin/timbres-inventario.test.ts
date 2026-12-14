/**
 * El inventario de timbres: la aritmética que decide cuándo comprar.
 *
 * Lo que se prueba aquí no es el SQL (eso lo ve la base), sino las decisiones:
 * qué cuenta como consumido, qué es stock libre, cuándo se avisa, y —sobre
 * todo— qué pasa cuando el PAC no contesta. Un saldo inventado dispararía una
 * compra que no hace falta, o peor, tranquilizaría sin razón.
 */
jest.mock('../../config/database');
jest.mock('../pac/pac.service');

import { query } from '../../config/database';
import * as pacService from '../pac/pac.service';
import { inventario } from './timbres-inventario.service';

const q = query as jest.Mock;
const pac = pacService as jest.Mocked<typeof pacService>;

/** Las cuatro consultas del servicio, en el orden en que las hace. */
function responder(opts: {
  porMes?: any[]; facturas?: number; nomina?: number;
  empresas?: number; comprometidos?: number;
  facturable?: number; facturableMes?: number;
} = {}) {
  const hoy = new Date();
  const mes = (n: number) => {
    const d = new Date(hoy.getFullYear(), hoy.getMonth() - n, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  };
  const porMes = opts.porMes ?? [
    { mes: mes(0), facturas: 40, nomina: 10, total: 50 },
    { mes: mes(1), facturas: 80, nomina: 20, total: 100 },
    { mes: mes(2), facturas: 90, nomina: 10, total: 100 },
    { mes: mes(3), facturas: 90, nomina: 10, total: 100 },
  ];
  q.mockReset();
  q.mockResolvedValueOnce({ rows: porMes })
   .mockResolvedValueOnce({ rows: [{ facturas: opts.facturas ?? 300, nomina: opts.nomina ?? 50 }] })
   .mockResolvedValueOnce({ rows: [{ empresas: opts.empresas ?? 2, timbres: opts.comprometidos ?? 500 }] })
   .mockResolvedValueOnce({ rows: [{ total: opts.facturable ?? 320, este_mes: opts.facturableMes ?? 45 }] });
  return { mes };
}

function pacDice(disponibles: number | typeof Infinity, consumidos = 1000) {
  (pac.getAccountStatusDirecto as jest.Mock).mockResolvedValue({
    provider: 'SW', timbres_disponibles: disponibles,
    timbres_consumidos: consumidos, is_test_mode: false,
  });
}

describe('qué cuenta como consumido', () => {
  it('suma facturas Y nómina — la nómina no deja renglón en pac_stamps', async () => {
    responder({ facturas: 300, nomina: 50 });
    pacDice(5000);
    const r = await inventario();
    expect(r.consumo.facturas).toBe(300);
    expect(r.consumo.nomina).toBe(50);
    expect(r.consumo.total).toBe(350);
  });

  it('separa lo facturable de lo consumido: el hueco lo absorbe NEXO', async () => {
    responder({ facturas: 300, nomina: 50, facturable: 320 });
    pacDice(5000);
    const r = await inventario();
    expect(r.facturable.sinCobro).toBe(30);
  });

  it('nunca da un «sin cobro» negativo', async () => {
    responder({ facturas: 10, nomina: 0, facturable: 99 });
    pacDice(5000);
    const r = await inventario();
    expect(r.facturable.sinCobro).toBe(0);
  });
});

describe('el ritmo', () => {
  it('promedia los meses COMPLETOS, sin el mes en curso que va a medias', async () => {
    responder();   // en curso 50; completos 100, 100, 100
    pacDice(5000);
    const r = await inventario();
    expect(r.consumo.esteMes).toBe(50);
    expect(r.consumo.promedioMensual).toBe(100);
  });

  it('con un solo mes completo promedia sobre ESE, no sobre tres', async () => {
    const hoy = new Date();
    const m = (n: number) => {
      const d = new Date(hoy.getFullYear(), hoy.getMonth() - n, 1);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    };
    responder({ porMes: [
      { mes: m(0), facturas: 10, nomina: 0, total: 10 },
      { mes: m(1), facturas: 90, nomina: 0, total: 90 },
    ] });
    pacDice(5000);
    const r = await inventario();
    /* 90/1, no 90/3 = 30: una instalación nueva no debe parecer lenta. */
    expect(r.consumo.promedioMensual).toBe(90);
  });
});

describe('cuándo comprar', () => {
  it('descuenta lo comprometido: el prepago ya tiene dueño', async () => {
    responder({ comprometidos: 500 });
    pacDice(1000);
    const r = await inventario();
    /* 1000 - 500 = 500 libres, a 100/mes = 5 meses. */
    expect(r.proyeccion!.mesesRestantes).toBe(5);
    expect(r.proyeccion!.nivel).toBe('OK');
  });

  it('avisa PRONTO cuando quedan menos de dos meses y medio', async () => {
    responder({ comprometidos: 0 });
    pacDice(200);
    const r = await inventario();
    expect(r.proyeccion!.nivel).toBe('PRONTO');
  });

  it('avisa URGENTE cuando no alcanza ni para un mes', async () => {
    responder({ comprometidos: 0 });
    pacDice(80);
    const r = await inventario();
    expect(r.proyeccion!.nivel).toBe('URGENTE');
  });

  it('lo comprometido puede dejar en URGENTE un saldo que se ve sano', async () => {
    responder({ comprometidos: 950 });
    pacDice(1000);
    const r = await inventario();
    /* 1000 se ve bien, pero 950 ya tienen dueño: quedan 50. */
    expect(r.proyeccion!.nivel).toBe('URGENTE');
  });
});

describe('cuando el PAC no contesta', () => {
  it('no inventa un saldo: lo dice', async () => {
    responder();
    pacDice(-1, -1);
    const r = await inventario();
    expect(r.pac.hayDato).toBe(false);
    expect(r.pac.disponibles).toBeNull();
    expect(r.pac.error).toMatch(/no contestó/i);
  });

  it('y NO proyecta una fecha de compra con datos que no tiene', async () => {
    responder();
    pacDice(-1, -1);
    const r = await inventario();
    expect(r.proyeccion).toBeNull();
  });

  it('pero el consumo sí se sigue viendo: no depende del PAC', async () => {
    responder({ facturas: 300, nomina: 50 });
    pacDice(-1, -1);
    const r = await inventario();
    expect(r.consumo.total).toBe(350);
    expect(r.consumo.promedioMensual).toBe(100);
  });

  it('si la llamada revienta, tampoco se cae la pantalla', async () => {
    responder();
    (pac.getAccountStatusDirecto as jest.Mock).mockRejectedValue(new Error('timeout'));
    const r = await inventario();
    expect(r.pac.hayDato).toBe(false);
    expect(r.consumo.total).toBeGreaterThan(0);
  });
});

describe('plan ilimitado', () => {
  it('no proyecta una fecha de compra que nunca llega', async () => {
    responder();
    pacDice(Infinity);
    const r = await inventario();
    expect(r.pac.ilimitado).toBe(true);
    expect(r.proyeccion).toBeNull();
  });
});

describe('sin consumo todavía', () => {
  it('no divide entre cero', async () => {
    responder({ porMes: [], facturas: 0, nomina: 0, facturable: 0 });
    pacDice(5000);
    const r = await inventario();
    expect(r.consumo.promedioMensual).toBe(0);
    expect(r.proyeccion).toBeNull();
  });
});
