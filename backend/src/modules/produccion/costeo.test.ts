/**
 * Pruebas del costeo de un lote.
 *
 * Las cifras son las de docs/PRODUCCION_Y_COSTOS.md, calculadas aparte con
 * decimal exacto. El caso del tornillo cuadra al centavo:
 *   13,850 piezas con $1,977.80 distribuibles = $0.142801 cada una.
 */

import {
  costearLote, surtirConMerma, buscarCiclo,
  RecetaParaCostear, InsumoReceta, SalidaReceta,
} from './costeo';
import { ConversionImposible, Unidad } from './unidades';

const U = (codigo: string, nombre: string, magnitud: any, factorBase = '1'): Unidad =>
  ({ codigo, nombre, magnitud, factorBase, claveSat: codigo, esBase: factorBase === '1' });

const KGM = U('KGM', 'Kilogramo', 'MASA');
const GRM = U('GRM', 'Gramo', 'MASA', '0.001');
const H87 = U('H87', 'Pieza', 'PIEZA');
const MTK = U('MTK', 'Metro cuadrado', 'SUPERFICIE');
const LTR = U('LTR', 'Litro', 'VOLUMEN');

const PESO_TORNILLO = {
  magnitudDe: 'MASA' as const, magnitudA: 'PIEZA' as const,
  factor: '0.0035', descripcion: 'peso de un tornillo',
};

/** Una receta minima que se puede retocar en cada prueba. */
function receta(over: Partial<RecetaParaCostear> = {}): RecetaParaCostear {
  return {
    recetaId: 'r1', versionId: 'v1', version: 1, estado: 'AUTORIZADA',
    nombre: 'Tornillo 1/4', cantidadBase: '1000', unidadBase: H87,
    insumos: [], salidas: [], operaciones: [],
    ...over,
  };
}

function insumo(over: Partial<InsumoReceta> = {}): InsumoReceta {
  return {
    productId: 'p-alambre', sku: 'ALA-12', nombre: 'Alambre calibre 12',
    cantidad: '3.5', unidad: KGM, mermaPct: '0', esOpcional: false,
    unidadInventario: KGM, costoUnitario: '28', equivalencias: [],
    ...over,
  };
}

function salida(over: Partial<SalidaReceta> = {}): SalidaReceta {
  return {
    productId: 'p-tornillo', sku: 'TOR-14', nombre: 'Tornillo 1/4 x 1"',
    tipo: 'PRINCIPAL', cantidad: '1000', unidad: H87, valorUnitario: null,
    ...over,
  };
}

// ===========================================================================

describe('la merma: se DIVIDE, no se suma', () => {
  it('para 100 netos con 3% hay que surtir 103.092784', () => {
    // 100 / 0.97. El error clasico es 103, que deja el lote corto.
    expect(surtirConMerma('100', '3')).toBe('103.092784');
  });

  it('sin merma no toca la cantidad', () => {
    expect(surtirConMerma('100', '0')).toBe('100');
  });

  it('surtir 103 con 3% de merma NO deja 100 netos', () => {
    // La comprobacion al reves: lo que pasa si alguien suma en vez de dividir.
    const malo = 103 * 0.97;
    expect(malo).toBeLessThan(100);
    expect(Number(surtirConMerma('100', '3')) * 0.97).toBeCloseTo(100, 4);
  });

  it('una merma del 5% sobre un numero chico', () => {
    expect(surtirConMerma('0.24', '5')).toBe('0.252632');
  });

  it('una merma del 100% se rechaza: no deja material', () => {
    expect(() => surtirConMerma('100', '100')).toThrow(/no deja material/i);
  });

  /* Nace del sabotaje S92: todas las demas pruebas de costearLote usaban merma
   * cero, asi que quitar la merma del costeo entero no rompia nada. La merma
   * tiene que llegar hasta el costo, no quedarse en su funcion. */
  it('Y LLEGA HASTA EL COSTO, no se queda en su funcion', () => {
    const r = receta({
      insumos: [insumo({ cantidad: '100', mermaPct: '3', costoUnitario: '28' })],
      salidas: [salida({ cantidad: '1000' })],
    });
    const s = costearLote(r, '1000', H87, 'PROMEDIO');

    expect(s.insumos[0].cantidadNeta).toBe('100');
    expect(s.insumos[0].cantidadASurtir).toBe('103.092784');
    // 103.092784 x 28 = 2886.597952 ; sin merma serian 2800
    expect(s.costoMateriales).toBe('2886.597952');
    expect(Number(s.costoMateriales)).toBeGreaterThan(2800);
  });

  it('la merma de un insumo no afecta a los demas', () => {
    const r = receta({
      insumos: [
        insumo({ cantidad: '100', mermaPct: '3', costoUnitario: '10' }),
        insumo({ productId: 'p-b', sku: 'B', nombre: 'Material B',
                 cantidad: '100', mermaPct: '0', costoUnitario: '10' }),
      ],
      salidas: [salida({ cantidad: '1000' })],
    });
    const s = costearLote(r, '1000', H87, 'PROMEDIO');

    expect(s.insumos[0].cantidadASurtir).toBe('103.092784');
    expect(s.insumos[1].cantidadASurtir).toBe('100');
  });

  it('la merma se aplica DESPUES de escalar, no antes', () => {
    const r = receta({
      insumos: [insumo({ cantidad: '100', mermaPct: '3', costoUnitario: '28' })],
      salidas: [salida({ cantidad: '1000' })],
    });
    // Al doble: 200 netos, y surtir 200/0.97 = 206.185567
    const s = costearLote(r, '2000', H87, 'PROMEDIO');
    expect(s.insumos[0].cantidadNeta).toBe('200');
    expect(s.insumos[0].cantidadASurtir).toBe('206.185567');
  });
});

describe('EL LOTE BASE Y LA SALIDA PRINCIPAL PUEDEN SER DISTINTOS', () => {
  /* Nace del sabotaje S94. Es el caso real: la receta se escribe «por 100 kg
   * de materia prima salen 950 piezas». El lote base esta en KILOS y la salida
   * principal en PIEZAS, asi que escalar contra uno u otro da numeros
   * distintos. Se escala contra LA SALIDA, que es lo que se pide producir. */
  const r = receta({
    nombre: 'Pieza moldeada',
    cantidadBase: '100',                 // 100 kg de materia prima
    unidadBase: KGM,
    insumos: [insumo({ productId: 'p-resina', sku: 'RES', nombre: 'Resina',
                       cantidad: '100', unidad: KGM, unidadInventario: KGM,
                       costoUnitario: '40' })],
    salidas: [salida({ productId: 'p-pieza', sku: 'PZA', nombre: 'Pieza',
                       cantidad: '950', unidad: H87 })],   // salen 950 piezas
  });

  it('pedir 950 piezas es escala 1', () => {
    const s = costearLote(r, '950', H87, 'PROMEDIO');
    expect(s.escala).toBe('1');
    expect(s.costoMateriales).toBe('4000');
  });

  it('pedir 1900 piezas es escala 2, no 19', () => {
    /* Con el sabotaje -escalar contra cantidadBase=100- saldria escala 19 y el
     * costo se iria por las nubes. */
    const s = costearLote(r, '1900', H87, 'PROMEDIO');
    expect(s.escala).toBe('2');
    expect(s.costoMateriales).toBe('8000');
    expect(Number(s.costoMateriales)).toBeLessThan(10000);
  });

  it('el unitario sale sobre las piezas, no sobre los kilos', () => {
    const s = costearLote(r, '950', H87, 'PROMEDIO');
    // 4000 / 950 = 4.210526 por pieza ; NO 4000/100 = 40
    expect(s.costoUnitario).toBe('4.210526');
  });

  it('y la unidad del resultado es la de la salida', () => {
    const s = costearLote(r, '950', H87, 'PROMEDIO');
    expect(s.unidadProducir).toBe('H87');
    expect(s.cantidadProducir).toBe('950');
  });
});

describe('EL TORNILLO, de punta a punta', () => {
  /* 50 kg de alambre a $28, 13,850 piezas buenas, 1.525 kg de rebaba a $8.
   *
   * OJO CON LA CIFRA: la fase 2 cuenta SOLO MATERIALES.
   *   Materiales 1,400 - recuperado 12.20 = 1,387.80 distribuibles
   *   Entre 13,850 = 0.100202 por pieza
   *
   * El 0.142801 del documento es el costo COMPLETO: lleva ademas 340 de mano
   * de obra y 250 de indirectos, que llegan en las fases 4 y 5. O sea que esta
   * fase captura el 70.2% del costo final, y el aviso de la simulacion lo dice
   * para que nadie tome el numero por el definitivo. */
  const r = receta({
    cantidadBase: '13850',
    insumos: [insumo({ cantidad: '50', costoUnitario: '28' })],
    salidas: [
      salida({ cantidad: '13850' }),
      salida({
        productId: 'p-rebaba', sku: 'REB', nombre: 'Rebaba de acero',
        tipo: 'RECUPERABLE', cantidad: '1.525', unidad: KGM, valorUnitario: '8',
      }),
    ],
  });

  it('los materiales son 1400', () => {
    const s = costearLote(r, '13850', H87, 'PROMEDIO');
    expect(s.costoMateriales).toBe('1400');
  });

  it('lo recuperado son 12.20', () => {
    const s = costearLote(r, '13850', H87, 'PROMEDIO');
    expect(s.valorRecuperado).toBe('12.2');
  });

  it('lo distribuible son 1387.80: materiales menos lo recuperado', () => {
    const s = costearLote(r, '13850', H87, 'PROMEDIO');
    expect(s.costoDistribuible).toBe('1387.8');
  });

  it('EL COSTO UNITARIO DE MATERIALES ES 0.100202', () => {
    const s = costearLote(r, '13850', H87, 'PROMEDIO');
    expect(s.costoUnitario).toBe('0.100202');
  });

  it('y NO es el 0.142801 del documento, que lleva mano de obra', () => {
    /* Fija la diferencia a proposito: si alguien algun dia hace que esta fase
     * devuelva el costo completo sin haber metido las tarifas, esta prueba se
     * entera. Lo que falta son 590 pesos de MO e indirectos. */
    const s = costearLote(r, '13850', H87, 'PROMEDIO');
    expect(s.costoUnitario).not.toBe('0.142801');
    const faltante = 1977.8 - Number(s.costoDistribuible);
    expect(faltante).toBeCloseTo(590, 2);
  });

  it('y cuadra al centavo al multiplicar de vuelta', () => {
    const s = costearLote(r, '13850', H87, 'PROMEDIO');
    const total = Number(s.costoUnitario) * 13850;
    expect(total).toBeCloseTo(1387.8, 1);
  });

  it('LO RECUPERABLE SE RESTA ANTES DE DIVIDIR, no despues', () => {
    const s = costearLote(r, '13850', H87, 'PROMEDIO');
    // Si se restara despues: 1400/13850 = 0.101083, y luego restar 12.20 no
    // tendria entre que repartirse. El unitario correcto es MENOR que el de
    // sin restar.
    expect(Number(s.costoUnitario)).toBeLessThan(1400 / 13850);
  });

  it('escala a la mitad del lote', () => {
    const s = costearLote(r, '6925', H87, 'PROMEDIO');
    expect(s.escala).toBe('0.5');
    expect(s.costoMateriales).toBe('700');
    // El unitario NO cambia: es proporcional
    expect(s.costoUnitario).toBe('0.100202');
  });

  it('escala al doble', () => {
    const s = costearLote(r, '27700', H87, 'PROMEDIO');
    expect(s.escala).toBe('2');
    expect(s.costoMateriales).toBe('2800');
    expect(s.costoUnitario).toBe('0.100202');
  });
});

describe('LA BOLSA: conversion de magnitud dentro del costeo', () => {
  /* La receta se escribe en metros cuadrados de pelicula, pero el inventario
   * lleva el pellet en kilos. Hace falta el gramaje. */
  const GRAMAJE = {
    magnitudDe: 'MASA' as const, magnitudA: 'SUPERFICIE' as const,
    factor: '0.0368', descripcion: 'pelicula de 40 micras',
  };

  const r = receta({
    nombre: 'Bolsa 30x40',
    cantidadBase: '10750',
    insumos: [insumo({
      productId: 'p-pellet', sku: 'PEL', nombre: 'Polietileno',
      cantidad: '2580', unidad: MTK,          // 10,750 bolsas x 0.24 m2
      unidadInventario: KGM, costoUnitario: '32',
      equivalencias: [GRAMAJE],
    })],
    salidas: [salida({ productId: 'p-bolsa', sku: 'BOL', nombre: 'Bolsa 30x40', cantidad: '10750' })],
  });

  it('convierte los metros cuadrados a kilos con el gramaje', () => {
    const s = costearLote(r, '10750', H87, 'PROMEDIO');
    // 2580 m2 x 0.0368 kg/m2 = 94.944 kg
    expect(s.insumos[0].cantidadInventario).toBe('94.944');
    expect(s.insumos[0].unidadInventario).toBe('KGM');
  });

  it('y dice en palabras como lo convirtio', () => {
    const s = costearLote(r, '10750', H87, 'PROMEDIO');
    expect(s.insumos[0].conversion).toContain('0.0368');
    expect(s.insumos[0].conversion).toContain('pelicula de 40 micras');
  });

  it('valua sobre la unidad del INVENTARIO, no sobre la de la receta', () => {
    const s = costearLote(r, '10750', H87, 'PROMEDIO');
    // 94.944 kg x $32 = $3,038.208 ; NO 2580 x 32
    expect(s.costoMateriales).toBe('3038.208');
    expect(Number(s.costoMateriales)).toBeLessThan(2580 * 32);
  });

  it('SIN EL GRAMAJE SE DETIENE y lo dice en el renglon', () => {
    const sinFactor = receta({
      ...r,
      insumos: [insumo({
        productId: 'p-pellet', cantidad: '2580', unidad: MTK,
        unidadInventario: KGM, costoUnitario: '32', equivalencias: [],
      })],
      salidas: r.salidas,
    });
    const s = costearLote(sinFactor, '10750', H87, 'PROMEDIO');

    expect(s.completa).toBe(false);
    expect(s.costoUnitario).toBeNull();
    expect(s.insumos[0].problema).toMatch(/equivalencia/i);
  });
});

describe('EL ZAPATO: el semiterminado entra a su costo de fabricacion', () => {
  const r = receta({
    nombre: 'Zapato caballero',
    cantidadBase: '264',
    insumos: [
      // La suela se fabrica: su costo viene de simularla, no del inventario.
      insumo({
        productId: 'p-suela', sku: 'SUE-26', nombre: 'Suela del 26',
        cantidad: '270', unidad: H87, unidadInventario: H87,
        costoUnitario: '14',             // lo que dice el inventario
        costoFabricado: '21.2593',       // lo que costo hacerla
      }),
      insumo({
        productId: 'p-piel', sku: 'PIE', nombre: 'Piel',
        cantidad: '37.8', unidad: MTK, unidadInventario: MTK, costoUnitario: '320',
      }),
      insumo({
        productId: 'p-pegamento', sku: 'PEG', nombre: 'Pegamento',
        cantidad: '9.45', unidad: LTR, unidadInventario: LTR, costoUnitario: '180',
      }),
    ],
    salidas: [salida({ productId: 'p-zapato', sku: 'ZAP', nombre: 'Zapato', cantidad: '264' })],
  });

  it('usa el costo de FABRICACION de la suela, no el del inventario', () => {
    const s = costearLote(r, '264', H87, 'PROMEDIO');
    const suela = s.insumos.find((i) => i.sku === 'SUE-26')!;

    expect(suela.costoUnitario).toBe('21.2593');
    expect(suela.origenCosto).toBe('fabricado');
    // 270 x 21.2593 = 5,740.011
    expect(suela.costoTotal).toBe('5740.011');
  });

  it('los materiales suman piel, pegamento y suelas', () => {
    const s = costearLote(r, '264', H87, 'PROMEDIO');
    // 5740.011 + 12096 + 1701 = 19537.011
    expect(s.costoMateriales).toBe('19537.011');
  });

  it('los kilos de hule de la suela NO reaparecen en el zapato', () => {
    const s = costearLote(r, '264', H87, 'PROMEDIO');
    // La receta del zapato lleva SUELAS, no hule: contar el hule otra vez
    // seria contar el mismo material dos veces.
    expect(s.insumos.map((i) => i.sku)).not.toContain('HUL');
    expect(s.insumos).toHaveLength(3);
  });

  it('cuando no hay costo de fabricacion, cae al del inventario', () => {
    const sinFabricado = receta({
      ...r,
      insumos: r.insumos.map((i) =>
        i.sku === 'SUE-26' ? { ...i, costoFabricado: null } : i),
    });
    const s = costearLote(sinFabricado, '264', H87, 'PROMEDIO');
    const suela = s.insumos.find((i) => i.sku === 'SUE-26')!;

    expect(suela.costoUnitario).toBe('14');
    expect(suela.origenCosto).toBe('inventario');
  });
});

describe('cuando falta un costo, NO se pone cero', () => {
  it('un material sin costo deja la simulacion incompleta', () => {
    const r = receta({
      insumos: [insumo({ costoUnitario: null })],
      salidas: [salida()],
    });
    const s = costearLote(r, '1000', H87, 'PROMEDIO');

    expect(s.completa).toBe(false);
    expect(s.costoUnitario).toBeNull();
    expect(s.insumos[0].costoTotal).toBeNull();
    expect(s.insumos[0].origenCosto).toBe('sin costo');
    expect(s.insumos[0].problema).toMatch(/no tiene costo/i);
  });

  it('y el aviso lo dice arriba, no solo en el renglon', () => {
    const r = receta({ insumos: [insumo({ costoUnitario: null })], salidas: [salida()] });
    const s = costearLote(r, '1000', H87, 'PROMEDIO');
    expect(s.avisos.join(' ')).toMatch(/no se puede costear/i);
  });

  it('un material OPCIONAL sin costo no detiene nada', () => {
    const r = receta({
      insumos: [
        insumo({ costoUnitario: '28' }),
        insumo({ productId: 'p-color', sku: 'COL', nombre: 'Colorante',
                 cantidad: '0.5', costoUnitario: null, esOpcional: true }),
      ],
      salidas: [salida()],
    });
    const s = costearLote(r, '1000', H87, 'PROMEDIO');

    expect(s.completa).toBe(true);
    expect(s.costoUnitario).not.toBeNull();
    expect(s.insumos[1].problema).toMatch(/opcional/i);
  });

  it('cero NO es lo mismo que sin costo', () => {
    const r = receta({
      insumos: [insumo({ costoUnitario: '0' })],
      salidas: [salida()],
    });
    const s = costearLote(r, '1000', H87, 'PROMEDIO');

    // Un costo de cero es un dato -material regalado, muestra-, no una falta.
    expect(s.completa).toBe(true);
    expect(s.costoMateriales).toBe('0');
    expect(s.insumos[0].origenCosto).toBe('inventario');
  });
});

describe('las salidas que no son el producto', () => {
  it('un subproducto con valor se resta del costo', () => {
    const r = receta({
      insumos: [insumo({ cantidad: '50', costoUnitario: '28' })],
      salidas: [
        salida({ cantidad: '1000' }),
        salida({ productId: 'p-sub', sku: 'SUB', nombre: 'Retazo',
                 tipo: 'SUBPRODUCTO', cantidad: '10', unidad: KGM, valorUnitario: '15' }),
      ],
    });
    const s = costearLote(r, '1000', H87, 'PROMEDIO');

    expect(s.valorRecuperado).toBe('150');
    expect(s.costoDistribuible).toBe('1250');     // 1400 - 150
  });

  it('un subproducto SIN valor se valua en cero y se avisa', () => {
    const r = receta({
      insumos: [insumo({ cantidad: '50', costoUnitario: '28' })],
      salidas: [
        salida({ cantidad: '1000' }),
        salida({ productId: 'p-sub', sku: 'SUB', nombre: 'Retazo',
                 tipo: 'SUBPRODUCTO', cantidad: '10', unidad: KGM, valorUnitario: null }),
      ],
    });
    const s = costearLote(r, '1000', H87, 'PROMEDIO');

    expect(s.valorRecuperado).toBe('0');
    expect(s.avisos.join(' ')).toMatch(/Retazo.*valua en cero|valua en cero/i);
  });

  it('si lo recuperado vale MAS que los materiales, se avisa', () => {
    const r = receta({
      insumos: [insumo({ cantidad: '1', costoUnitario: '10' })],
      salidas: [
        salida({ cantidad: '1000' }),
        salida({ productId: 'p-sub', sku: 'SUB', nombre: 'Oro',
                 tipo: 'SUBPRODUCTO', cantidad: '1', unidad: KGM, valorUnitario: '5000' }),
      ],
    });
    const s = costearLote(r, '1000', H87, 'PROMEDIO');

    expect(Number(s.costoDistribuible)).toBeLessThan(0);
    expect(s.avisos.join(' ')).toMatch(/negativo/i);
  });

  it('sin salida PRINCIPAL no se puede costear', () => {
    const r = receta({
      insumos: [insumo()],
      salidas: [salida({ tipo: 'SUBPRODUCTO' })],
    });
    expect(() => costearLote(r, '1000', H87, 'PROMEDIO')).toThrow(/salida principal/i);
  });
});

describe('los minutos se escalan pero todavia no cuestan', () => {
  const r = receta({
    insumos: [insumo({ cantidad: '50', costoUnitario: '28' })],
    salidas: [salida({ cantidad: '13850' })],
    cantidadBase: '13850',
    operaciones: [
      { secuencia: 1, nombre: 'Troquelado', minutosMaquina: '240', minutosHombre: '240', centroCostoId: null },
    ],
  });

  it('se escalan con el lote', () => {
    const s = costearLote(r, '13850', H87, 'PROMEDIO');
    expect(s.minutosMaquina).toBe('240');
    expect(s.minutosHombre).toBe('240');

    const doble = costearLote(r, '27700', H87, 'PROMEDIO');
    expect(doble.minutosMaquina).toBe('480');
  });

  it('y el aviso dice claramente que el costo es SOLO de materiales', () => {
    const s = costearLote(r, '13850', H87, 'PROMEDIO');
    expect(s.avisos.join(' ')).toMatch(/sólo de materiales.*la máquina y la energía van aparte/i);
  });

  it('sin operaciones tambien se avisa', () => {
    const sinOps = receta({ ...r, operaciones: [] });
    const s = costearLote(sinOps, '13850', H87, 'PROMEDIO');
    expect(s.avisos.join(' ')).toMatch(/no declara operaciones/i);
  });
});

describe('estado de la version', () => {
  it('un borrador se puede simular, pero se avisa', () => {
    const r = receta({
      estado: 'BORRADOR',
      insumos: [insumo()], salidas: [salida()],
    });
    const s = costearLote(r, '1000', H87, 'PROMEDIO');

    expect(s.costoUnitario).not.toBeNull();
    expect(s.avisos.join(' ')).toMatch(/borrador/i);
    expect(s.avisos.join(' ')).toMatch(/no producir/i);
  });

  it('una autorizada no lleva ese aviso', () => {
    const r = receta({ insumos: [insumo()], salidas: [salida()] });
    const s = costearLote(r, '1000', H87, 'PROMEDIO');
    expect(s.avisos.join(' ')).not.toMatch(/borrador/i);
  });
});

describe('pedir el lote en otra unidad', () => {
  it('convierte dentro de la misma magnitud', () => {
    const r = receta({
      cantidadBase: '100',
      insumos: [insumo({ cantidad: '10', unidad: KGM, unidadInventario: KGM, costoUnitario: '50' })],
      salidas: [salida({ productId: 'p-polvo', sku: 'POL', nombre: 'Polvo',
                         cantidad: '100', unidad: KGM })],
    });
    // Se piden 50,000 gramos = 50 kg = medio lote
    const s = costearLote(r, '50000', GRM, 'PROMEDIO');

    expect(s.escala).toBe('0.5');
    expect(s.unidadProducir).toBe('KGM');
    expect(s.costoMateriales).toBe('250');
  });

  it('pedir en una magnitud distinta se rechaza con un mensaje claro', () => {
    const r = receta({ insumos: [insumo()], salidas: [salida()] });
    // La receta produce PIEZAS y se piden KILOS
    expect(() => costearLote(r, '50', KGM, 'PROMEDIO')).toThrow(ConversionImposible);
    expect(() => costearLote(r, '50', KGM, 'PROMEDIO'))
      .toThrow(/Kilogramo|magnitud/i);
  });
});

describe('CICLOS: lo que impide que el simulador se cuelgue', () => {
  it('un producto que se lleva a si mismo', () => {
    const hijos = (p: string) => (p === 'A' ? ['A'] : []);
    expect(buscarCiclo('A', hijos)).toEqual(['A', 'A']);
  });

  it('un ciclo de dos: A lleva B y B lleva A', () => {
    const hijos = (p: string) => ({ A: ['B'], B: ['A'] } as any)[p] || [];
    const c = buscarCiclo('A', hijos);
    expect(c).toEqual(['A', 'B', 'A']);
  });

  it('UN CICLO LARGO, que es el que nadie ve al capturarlo', () => {
    const hijos = (p: string) => ({ A: ['B'], B: ['C'], C: ['D'], D: ['A'] } as any)[p] || [];
    expect(buscarCiclo('A', hijos)).toEqual(['A', 'B', 'C', 'D', 'A']);
  });

  it('un arbol legitimo de dos niveles NO es ciclo', () => {
    // zapato -> suela -> hule ; y tambien piel y pegamento
    const hijos = (p: string) => ({
      zapato: ['suela', 'piel', 'pegamento'],
      suela: ['hule'],
    } as any)[p] || [];
    expect(buscarCiclo('zapato', hijos)).toBeNull();
  });

  it('un rombo NO es ciclo: dos caminos al mismo material', () => {
    /* El zapato lleva suela y plantilla, y las dos llevan pegamento. Eso es
     * normal -el mismo material en dos sitios-, no un ciclo. Un detector
     * ingenuo que solo mire "ya lo vi" lo marcaria mal. */
    const hijos = (p: string) => ({
      zapato: ['suela', 'plantilla'],
      suela: ['pegamento'],
      plantilla: ['pegamento'],
    } as any)[p] || [];
    expect(buscarCiclo('zapato', hijos)).toBeNull();
  });

  it('corta por profundidad aunque no haya ciclo', () => {
    // Una cadena de 20 niveles sin ciclo: igual se detiene.
    const hijos = (p: string) => {
      const n = Number(p);
      return n < 20 ? [String(n + 1)] : [];
    };
    const c = buscarCiclo('0', hijos, 5);
    expect(c).not.toBeNull();
    expect(c!.join(' ')).toMatch(/más de 5 niveles/);
  });

  it('un arbol de tres niveles cabe en el tope por omision', () => {
    const hijos = (p: string) => ({
      zapato: ['suela'], suela: ['hule'], hule: ['pigmento'],
    } as any)[p] || [];
    expect(buscarCiclo('zapato', hijos)).toBeNull();
  });

  it('una hoja suelta no es ciclo', () => {
    expect(buscarCiclo('solo', () => [])).toBeNull();
  });
});
