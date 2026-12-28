/**
 * El impuesto sobre nómina, sin base de datos.
 *
 * Lo que aquí se vigila es lo que saldría mal en silencio: una tasa leída a
 * medias, un estado calculado con la tasa de otro, o un redondeo que no es la
 * tasa por la base.
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  ASIMILADOS, ESTADOS_MX, EXCLUIBLES, ReciboParaIsn, TasaIsn,
  baseDelRecibo, calcularIsn, conceptoDePoliza, impuestoDe,
  leerEstado, leerExcluye, leerTasa, nombreEstado,
} from './isn';

const tasa = (estado: string, t: string, excluye: string[] = []): TasaIsn =>
  ({ estado, tasa: t, desde: '2026-01-01', excluye });

const recibo = (estado: string | null, sueldo: number, mas: Partial<ReciboParaIsn> = {}): ReciboParaIsn => ({
  estado,
  percepciones: [{ clave: '001', gravado: sueldo, exento: 0 }],
  deducciones: [],
  ...mas,
});

const ctx = { capturadas: 1, fechaPago: '2026-12-31' };

describe('la tasa que se captura: un entero y dos decimales', () => {
  test.each([
    ['3', '3.00'], ['3.0', '3.00'], ['3.00', '3.00'], ['2.5', '2.50'], ['0', '0.00'],
    ['9.99', '9.99'], [' 3.00 ', '3.00'], ['3.00 %', '3.00'], ['4%', '4.00'], [3, '3.00'], [2.5, '2.50'],
  ])('%p se guarda como %p', (v, esperado) => {
    expect(leerTasa(v)).toBe(esperado);
  });

  test.each([
    '3,00', '10', '10.00', '30', '3.125', '.5', '-1', '1e1', 'NaN', 'Infinity', 'tres', '3.', '3 .0',
  ])('%p no se acepta, y el mensaje dice cómo se escribe', (v) => {
    expect(() => leerTasa(v)).toThrow(/3\.00/);
    expect(() => leerTasa(v)).toThrow(v);
  });

  test.each(['', '   ', null, undefined])('sin tasa (%p) se pide', (v) => {
    expect(() => leerTasa(v)).toThrow(/Falta la tasa/);
  });
});

describe('los estados', () => {
  test('son 32, sin repetir, con su clave de tres letras', () => {
    expect(ESTADOS_MX).toHaveLength(32);
    expect(new Set(ESTADOS_MX.map((e) => e.clave)).size).toBe(32);
    expect(new Set(ESTADOS_MX.map((e) => e.nombre)).size).toBe(32);
    for (const e of ESTADOS_MX) expect(e.clave).toMatch(/^[A-Z]{3}$/);
  });

  test('son los mismos que ofrece el expediente del trabajador', () => {
    /* Si una clave difiere entre las dos listas, la persona queda en un estado
     * que nunca encuentra su tasa. */
    const modal = fs.readFileSync(
      path.resolve(__dirname, '../../../../frontend/src/pages/nomina/EmpleadoModal.tsx'), 'utf8');
    const lista = /const ESTADOS_MX[^=]*=\s*\[([\s\S]*?)\n\];/.exec(modal);
    expect(lista).not.toBeNull();
    const claves = [...lista![1].matchAll(/\['([A-Z]{3})',/g)].map((m) => m[1]);
    expect([...claves].sort()).toEqual(ESTADOS_MX.map((e) => e.clave).sort());
  });

  test('se elige de la lista: lo que no está se rechaza', () => {
    expect(leerEstado('jal')).toBe('JAL');
    expect(() => leerEstado('XXX')).toThrow(/no es un estado/);
    expect(() => leerEstado('')).toThrow(/Elige el estado/);
    expect(nombreEstado('NLE')).toBe('Nuevo León');
  });
});

describe('lo que el estado no grava', () => {
  test('el sueldo no está en la lista y no se puede colar', () => {
    expect(EXCLUIBLES.map((e) => e.clave)).not.toContain('001');
    expect(() => leerExcluye(['001'])).toThrow(/base del impuesto/);
  });

  test('las claves son las que quedan en el recibo, y ninguna se repite', () => {
    const claves = EXCLUIBLES.map((e) => e.clave);
    expect(claves).not.toContain('050NC');   // en el recibo queda como 050
    expect(claves).toContain('050');
    expect(claves).toEqual(expect.arrayContaining(['003', '025', ASIMILADOS]));
    expect(new Set(claves).size).toBe(claves.length);
  });

  test('se guarda sin repetir y en un orden fijo; lo desconocido se rechaza', () => {
    expect(leerExcluye(['025', '003', '025'])).toEqual(['003', '025']);
    expect(leerExcluye(undefined)).toEqual([]);
    expect(() => leerExcluye(['999'])).toThrow(/999/);
    expect(() => leerExcluye('003')).toThrow(/lista/);
  });
});

describe('la base de un recibo', () => {
  test('entra lo gravado y también lo exento de ISR', () => {
    const b = baseDelRecibo({
      estado: 'JAL', deducciones: [],
      percepciones: [{ clave: '001', gravado: 5000, exento: 0 }, { clave: '021', gravado: 0, exento: 750.5 }],
    }, []);
    expect(b).toEqual({ percepciones: 575050n, noGravado: 0n, noPagado: 0n, base: 575050n });
  });

  test('lo que el estado no grava sale de la base, y lo demás se queda', () => {
    const b = baseDelRecibo({
      estado: 'JAL', deducciones: [],
      percepciones: [{ clave: '001', gravado: 5000 }, { clave: '025', gravado: 20000, exento: 10000 }],
    }, ['025']);
    expect(b).toEqual({ percepciones: 3500000n, noGravado: 3000000n, noPagado: 0n, base: 500000n });
  });

  test('las faltas y las incapacidades no se pagaron; el ISR y los préstamos sí', () => {
    const b = baseDelRecibo({
      estado: 'JAL',
      percepciones: [{ clave: '001', gravado: 7000 }],
      deducciones: [
        { clave: '020', importe: 1166.67 }, { clave: '006', importe: 500 },
        { clave: '002', importe: 900 }, { clave: '001', importe: 180 }, { clave: '012', importe: 300 },
      ],
    }, []);
    expect(b.noPagado).toBe(166667n);
    expect(b.base).toBe(533333n);
  });

  test('las faltas nunca dejan una base negativa', () => {
    const b = baseDelRecibo({
      estado: 'JAL',
      percepciones: [{ clave: '001', gravado: 100 }],
      deducciones: [{ clave: '020', importe: 400 }],
    }, []);
    expect(b.base).toBe(0n);
    expect(b.percepciones - b.noGravado - b.noPagado).toBe(b.base);
  });

  test('excluir a los asimilados deja fuera el pago completo, sólo en sus periodos', () => {
    const p = [{ clave: '039', gravado: 8000 }];
    const pago = { estado: 'JAL', percepciones: p, deducciones: [] };
    expect(baseDelRecibo({ ...pago, asimilado: true }, [ASIMILADOS]).base).toBe(0n);
    expect(baseDelRecibo({ ...pago, asimilado: true }, []).base).toBe(800000n);
    expect(baseDelRecibo({ ...pago, asimilado: false }, [ASIMILADOS]).base).toBe(800000n);
  });

  test('la clave 046 es de asimilados aunque el periodo no lo diga', () => {
    const pago = { estado: 'JAL', percepciones: [{ clave: '001', gravado: 500 }, { clave: '046', gravado: 8000 }], deducciones: [] };
    expect(baseDelRecibo(pago, [ASIMILADOS]).base).toBe(50000n);
    expect(baseDelRecibo(pago, []).base).toBe(850000n);
  });
});

describe('el impuesto', () => {
  test.each([
    [10000000n, '3.00', 300000n],   // 3 % de 100,000.00 = 3,000.00
    [10000000n, '0.00', 0n],
    [1650n, '3.00', 50n],           // 0.495 → 0.50, el medio centavo sube
    [1649n, '3.00', 49n],           // 0.4947 → 0.49
    [123456789n, '2.95', 3641975n], // 1,234,567.89 × 2.95 % = 36,419.7528
    [0n, '3.00', 0n],
    [-5000n, '3.00', 0n],
  ])('%p centavos al %p %% son %p', (base, t, esperado) => {
    expect(impuestoDe(base, t)).toBe(esperado);
  });

  test('se redondea UNA vez por estado, no por trabajador', () => {
    /* 0.17 × 3 % = 0.0051 → 0.01 cada uno, y tres suman 0.03. Sobre la base
     * completa son 0.51 × 3 % = 0.0153 → 0.02, que es lo que se debe. */
    const r = calcularIsn([recibo('JAL', 0.17), recibo('JAL', 0.17), recibo('JAL', 0.17)],
      [tasa('JAL', '3.00')], ctx);
    expect(r.renglones[0].base).toBe(0.51);
    expect(r.impuesto).toBe(0.02);
  });
});

describe('por estado', () => {
  test('cada quien con la tasa del suyo, y el total es la suma', () => {
    const r = calcularIsn(
      [recibo('JAL', 10000), recibo('NLE', 20000), recibo('JAL', 5000)],
      [tasa('JAL', '3.00'), tasa('NLE', '2.50')], { ...ctx, capturadas: 2 });
    expect(r.renglones.map((x) => [x.nombre, x.trabajadores, x.base, x.tasa, x.impuesto])).toEqual([
      ['Jalisco', 2, 15000, '3.00', 450],
      ['Nuevo León', 1, 20000, '2.50', 500],
    ]);
    expect(r.base).toBe(35000);
    expect(r.impuesto).toBe(950);
    expect(r.avisos).toEqual([]);
  });

  test('un estado sin tasa NO se calcula con la de otro: se dice cuál falta', () => {
    const r = calcularIsn(
      [recibo('JAL', 10000), recibo('NLE', 20000), recibo('NLE', 20000)], [tasa('JAL', '3.00')], ctx);
    expect(r.impuesto).toBe(300);
    expect(r.renglones).toHaveLength(1);
    expect(r.avisos).toHaveLength(1);
    expect(r.avisos[0]).toMatch(/Nuevo León \(2 trabajadores\).*no está incluido/);
  });

  test('sin estado en el expediente: se toma el único que hay, si no hay de dónde equivocarse', () => {
    const r = calcularIsn([recibo(null, 10000), recibo('JAL', 10000)], [tasa('JAL', '3.00')], ctx);
    expect(r.impuesto).toBe(600);
    expect(r.renglones[0].trabajadores).toBe(2);
    expect(r.avisos).toEqual([]);
  });

  test.each([
    ['hay gente en otro estado', [tasa('JAL', '3.00')], [recibo(null, 10000), recibo('NLE', 10000)]],
    ['hay dos tasas', [tasa('JAL', '3.00'), tasa('NLE', '2.50')], [recibo(null, 10000), recibo('JAL', 0.01)]],
  ])('sin estado y %s: no se adivina, se avisa', (_caso, tasas, recibos) => {
    const r = calcularIsn(recibos, tasas, ctx);
    expect(r.avisos.join(' ')).toMatch(/1 trabajador no tiene entidad federativa/);
    expect(r.base).toBeLessThan(1);
  });

  test('en cada renglón, lo pagado menos lo que no cuenta es la base', () => {
    const r = calcularIsn([
      recibo('JAL', 7000.1, { deducciones: [{ clave: '020', importe: 1000.03 }] }),
      recibo('JAL', 3000.2, { percepciones: [{ clave: '001', gravado: 3000.2 }, { clave: '003', gravado: 1.1, exento: 2.2 }] }),
    ], [tasa('JAL', '3.00', ['003'])], ctx);
    const x = r.renglones[0];
    expect(x.percepciones).toBe(10003.6);
    expect(x.noGravado).toBe(3.3);
    expect(x.noPagado).toBe(1000.03);
    expect(Math.round((x.percepciones - x.noGravado - x.noPagado) * 100)).toBe(Math.round(x.base * 100));
    expect(x.impuesto).toBe(270.01);   // 9,000.27 × 3 % = 270.0081
  });
});

describe('cuando no hay impuesto que calcular, se dice por qué', () => {
  test('sin ninguna tasa: dónde se captura', () => {
    const r = calcularIsn([recibo('JAL', 10000)], [], { capturadas: 0, fechaPago: '2026-12-31' });
    expect(r.impuesto).toBe(0);
    expect(r.avisos).toEqual([expect.stringMatching(/falta capturar la tasa.*Nómina → Parámetros/)]);
  });

  test('con tasas que empiezan después: la fecha de pago, en DD/MM/AAAA', () => {
    const r = calcularIsn([recibo('JAL', 10000)], [], { capturadas: 2, fechaPago: '2025-12-31' });
    expect(r.avisos).toEqual([expect.stringMatching(/empiezan después.*31\/12\/2025/)]);
  });

  test('sin nadie a quien pagarle no hay nada que avisar', () => {
    expect(calcularIsn([], [], { capturadas: 0, fechaPago: '2026-12-31' }).avisos).toEqual([]);
    expect(calcularIsn([{ estado: null, percepciones: [], deducciones: [] }], [tasa('JAL', '3.00')], ctx).avisos)
      .toEqual([]);
  });
});

test('la partida de la póliza lleva con qué rehacer la cuenta', () => {
  const r = calcularIsn([recibo('JAL', 100000)], [tasa('JAL', '3.00')], ctx);
  expect(conceptoDePoliza(r.renglones[0])).toBe('Impuesto sobre nómina Jalisco 3.00 % sobre 100,000.00');
});
