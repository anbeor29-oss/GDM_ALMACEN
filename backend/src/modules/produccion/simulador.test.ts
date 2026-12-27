/**
 * Pruebas del simulador: de donde sale el costo de cada material.
 *
 * La cuenta esta en costeo.test.ts. Lo que se prueba aqui es lo de antes: que
 * costo se toma, en que unidad lo lleva el almacen y a cuanto entra lo que se
 * fabrica en casa. Es donde salian los numeros que «cuadraban» y no eran:
 *
 *   · un material agotado entraba en cero, porque `products.avg_cost` regresa a
 *     cero cuando se acaba la existencia;
 *   · 5 kilos se volvian 5 cajas si la unidad del almacen no se reconocia;
 *   · un compuesto que se fabrica por gramo entraba al costo del gramo aunque el
 *     almacen lo lleve en kilos.
 *
 * La base simulada contesta por el texto de la consulta y revienta con la que no
 * conoce (ver ordenes.service.test.ts).
 */

jest.mock('../../config/database', () => ({ query: jest.fn(), transaction: jest.fn() }));

import { query } from '../../config/database';
import { simular } from './recetas.service';

const q = query as unknown as jest.Mock;
const EMPRESA = '11111111-1111-1111-1111-111111111111';

const UNIDADES: Record<string, any> = {
  H87: { codigo: 'H87', nombre: 'Pieza', magnitud: 'PIEZA', factor_base: '1' },
  T3: { codigo: 'T3', nombre: 'Millar', magnitud: 'PIEZA', factor_base: '1000' },
  KGM: { codigo: 'KGM', nombre: 'Kilogramo', magnitud: 'MASA', factor_base: '1' },
  GRM: { codigo: 'GRM', nombre: 'Gramo', magnitud: 'MASA', factor_base: '0.001' },
};

interface Producto {
  unit_code: string; avg_cost: string; last_cost: string | null; existencia: string;
  capas?: { promedio: string; minimo: string; maximo: string };
  equivalencias?: any[]; presentaciones?: any[];
}

const NUNCA_COMPRADO: Producto = { unit_code: 'KGM', avg_cost: '0', last_cost: null, existencia: '0' };

let politica: string | null;
let productos: Record<string, Producto>;
/** version -> receta. La version se llama `v-` y el producto que hace. */
let recetas: Record<string, any>;

/** Una receta autorizada de `producto` con esos materiales. */
const receta = (producto: string, base: [string, string], insumos: any[]) => {
  recetas[`v-${producto}`] = { producto, base, insumos };
};
const lleva = (producto: string, cantidad: string, unidad: string, x: any = {}) =>
  ({ producto, cantidad, unidad, merma: '0', opcional: false, ...x });

function contesta(sql: string, p: any[]) {
  const es = (re: RegExp) => re.test(sql);
  const filas = (rows: any[]) => ({ rows, rowCount: rows.length });

  if (es(/FROM unidades_medida WHERE codigo = \$1/)) return filas([UNIDADES[p[0]]].filter(Boolean));
  if (es(/SELECT inventory_costing_method FROM companies/)) {
    return filas([{ inventory_costing_method: politica }]);
  }
  if (es(/r\.cantidad_base, r\.unidad_base/)) {
    const r = p[0] === EMPRESA && recetas[p[1]];
    return filas(r ? [{
      id: p[1], receta_id: `r-${r.producto}`, version: 1, estado: 'AUTORIZADA', notas: null,
      product_id: r.producto, nombre: `Receta de ${r.producto}`, cantidad_base: r.base[0],
      unidad_base: r.base[1], sku: r.producto, producto: r.producto,
    }] : []);
  }
  if (es(/FROM receta_insumos i JOIN products/)) {
    return filas(recetas[p[0]].insumos.map((i: any, n: number) => ({
      id: `i${n}`, product_id: i.producto, sku: i.producto, producto: i.producto,
      cantidad: i.cantidad, unidad: i.unidad, merma_pct: i.merma, es_opcional: i.opcional,
      orden: n, notas: null, unit_code: productos[i.producto].unit_code,
    })));
  }
  if (es(/FROM receta_salidas s JOIN products/)) {
    const r = recetas[p[0]];
    return filas([{
      id: 's0', product_id: r.producto, sku: r.producto, producto: r.producto,
      tipo: 'PRINCIPAL', cantidad: r.base[0], unidad: r.base[1], valor_unitario: null, orden: 0,
    }]);
  }
  if (es(/FROM receta_operaciones/)) return filas([]);
  if (es(/SELECT v\.id FROM receta_versiones v/)) {
    const v = p[0] === EMPRESA && recetas[`v-${p[1]}`] ? `v-${p[1]}` : null;
    return filas(v ? [{ id: v }] : []);
  }
  if (es(/SELECT p\.avg_cost, p\.last_cost/)) {
    return filas(p[1] === EMPRESA && productos[p[0]] ? [productos[p[0]]] : []);
  }
  if (es(/FROM stock_cost_layers/)) {
    return filas([productos[p[1]].capas || { promedio: null, minimo: null, maximo: null }]);
  }
  if (es(/FROM producto_equivalencias/)) return filas(productos[p[1]].equivalencias || []);
  if (es(/FROM producto_presentaciones/)) return filas(productos[p[1]].presentaciones || []);
  throw new Error(`Esta prueba no conoce la consulta:\n${sql}`);
}

beforeEach(() => {
  politica = 'PROMEDIO';
  productos = {
    alambre: { unit_code: 'KGM', avg_cost: '38.500000', last_cost: '40.00', existencia: '900' },
  };
  recetas = {};
  q.mockReset().mockImplementation(async (sql: string, p: any[] = []) => contesta(sql, p));
});

const simula = (producto: string, cantidad: string | null = null, unidad?: string) =>
  simular(EMPRESA, `v-${producto}`, cantidad, unidad);

// ===========================================================================
describe('A CUANTO ENTRA UN MATERIAL', () => {
  /** El costo con que entra un material a una receta que lleva 1 kg de el. */
  const entra = async (material: Partial<Producto>) => {
    productos.material = { unit_code: 'KGM', avg_cost: '0', last_cost: null, existencia: '0', ...material };
    receta('final', ['1', 'H87'], [lleva('material', '1', 'KGM')]);
    const s = await simula('final');
    return { costo: s.insumos[0].costoUnitario, completa: s.completa, notas: s.notasCosto.join(' '),
             problema: s.insumos[0].tipoProblema };
  };

  it('al costo del almacen, si lo tiene', async () => {
    expect(await entra({ avg_cost: '38.123456', last_cost: '40', existencia: '5' }))
      .toEqual({ costo: '38.123456', completa: true, notas: '', problema: undefined });
  });

  it('SI SE ACABO, A LO DE LA ULTIMA COMPRA: no se abarata por agotarse', async () => {
    const r = await entra({ avg_cost: '0', last_cost: '40.00', existencia: '0' });
    expect(r).toMatchObject({ costo: '40.00', completa: true });
    expect(r.notas).toMatch(/no hay existencia[\s\S]*última compra/i);
  });

  it('SI HAY EXISTENCIA A COSTO CERO, ES CERO, y se avisa', async () => {
    /* Ese cero si es un dato: es lo que la orden va a pagar. */
    const r = await entra({ avg_cost: '0', last_cost: '40.00', existencia: '12' });
    expect(r).toMatchObject({ costo: '0', completa: true });
    expect(r.notas).toMatch(/costo cero[\s\S]*gratis/i);
  });

  it('SI NUNCA SE HA COMPRADO, NO SE SABE: ni cero ni completa', async () => {
    expect(await entra({})).toMatchObject({ costo: null, completa: false, problema: 'SIN_COSTO' });
    // la columna puede traer 0 en vez de nulo
    expect(await entra({ last_cost: '0.00' })).toMatchObject({ costo: null, completa: false });
  });

  it('CON «ULTIMO COSTO» SE LEE EL DEL ALMACEN, que tiene seis decimales', async () => {
    /* last_cost guarda dos: una arandela de 0.0345 salia a 0.03. */
    politica = 'ULTIMO';
    expect((await entra({ avg_cost: '0.034500', last_cost: '0.03', existencia: '9' })).costo)
      .toBe('0.034500');
  });

  it('el costo se busca en esta empresa, y la existencia tambien', async () => {
    await entra({ avg_cost: '1', existencia: '1' });
    const sql = q.mock.calls.map((c) => c[0]).find((s) => /p\.avg_cost, p\.last_cost/.test(s));
    expect(sql).toMatch(/p\.company_id = \$2/);
    expect(sql).toMatch(/w\.company_id = p\.company_id/);
  });

  describe('con capas', () => {
    beforeEach(() => { politica = 'CAPAS'; });
    const capas = (promedio: string, minimo: string, maximo: string) => ({ promedio, minimo, maximo });

    it('entra al promedio de lo que queda, no al del producto', async () => {
      const r = await entra({ avg_cost: '50', existencia: '10', capas: capas('41.250000000000', '41', '41.5') });
      expect(r).toMatchObject({ costo: '41.250000000000', notas: '' });
    });

    it('SI LAS CAPAS SON MUY DISTINTAS, se dice: depende de cuales se consuman', async () => {
      const r = await entra({ avg_cost: '50', existencia: '10', capas: capas('45', '30', '60') });
      expect(r.notas).toMatch(/30\.0000 a 60\.0000/);
    });

    it('capas gratis: cero, y se avisa', async () => {
      const r = await entra({ existencia: '10', capas: capas('0', '0', '0') });
      expect(r).toMatchObject({ costo: '0' });
      expect(r.notas).toMatch(/gratis/);
    });

    it('sin capas se cae al promedio, diciendolo', async () => {
      const r = await entra({ avg_cost: '50', existencia: '10' });
      expect(r).toMatchObject({ costo: '50' });
      expect(r.notas).toMatch(/No hay capas/);
    });

    it('y si se acabo, a la ultima compra, igual que con las otras', async () => {
      expect((await entra({ avg_cost: '0', last_cost: '40', existencia: '0' })).costo).toBe('40');
    });
  });
});

// ===========================================================================
describe('EN QUE UNIDAD LO LLEVA EL ALMACEN', () => {
  const cajas = (presentaciones: any[]) => {
    productos.pijas = { unit_code: 'XBX', avg_cost: '80', last_cost: null, existencia: '4', presentaciones };
    receta('mueble', ['1', 'H87'], [lleva('pijas', '250', 'H87')]);
  };
  const caja = (id: string, piezas: string, clave: string | null = 'XBX') =>
    ({ id, nombre: `Caja ${piezas}`, piezas, clave_sat: clave, es_venta: false, es_compra: true });

  it('UNA UNIDAD QUE NO SE SABE CUANTO ES NO SE SUPONE: 250 piezas no son 250 cajas', async () => {
    cajas([]);
    const s = await simula('mueble');
    expect(s.insumos[0]).toMatchObject({ tipoProblema: 'UNIDAD', costoTotal: null });
    expect(s.insumos[0].comoSeArregla).toMatch(/presentación con la clave XBX/);
    expect(s).toMatchObject({ completa: false, costoUnitario: null });
  });

  it('con su presentacion si: 250 piezas en cajas de 100 son 2.5 cajas', async () => {
    cajas([caja('a', '100')]);
    const s = await simula('mueble');
    expect(s.insumos[0]).toMatchObject({ cantidadInventario: '2.5', unidadInventario: 'XBX', costoTotal: '200' });
    expect(s.costoUnitario).toBe('200');
  });

  it('dos cajas distintas con la misma clave: no se escoge una', async () => {
    cajas([caja('a', '100'), caja('b', '144')]);
    const s = await simula('mueble');
    expect(s.insumos[0].tipoProblema).toBe('UNIDAD');
    expect(s.insumos[0].problema).toMatch(/Caja 100: 100, Caja 144: 144/);
  });

  it('dos con las mismas piezas no estorban, y las de otra clave tampoco', async () => {
    cajas([caja('a', '100'), caja('b', '100.000000'), caja('c', '12', 'H87'), caja('d', '6', null)]);
    expect((await simula('mueble')).insumos[0].cantidadInventario).toBe('2.5');
  });
});

// ===========================================================================
describe('LO QUE SE FABRICA EN CASA', () => {
  it('ENTRA A LO QUE CUESTA FABRICARLO, no al costo del inventario', async () => {
    productos.suela = { unit_code: 'H87', avg_cost: '99', last_cost: null, existencia: '10' };
    receta('suela', ['10', 'H87'], [lleva('alambre', '2', 'KGM')]);        // 77 / 10
    receta('zapato', ['1', 'H87'], [lleva('suela', '2', 'H87')]);
    const s = await simula('zapato');
    expect(s.insumos[0]).toMatchObject({ costoUnitario: '7.7', origenCosto: 'fabricado', costoTotal: '15.4' });
    expect(s.notasCosto.join(' ')).toMatch(/suela se fabrica[\s\S]*7\.7 por H87/);
  });

  it('SE FABRICA POR GRAMO Y SE LLEVA POR KILO: entra al costo del kilo', async () => {
    /* 500 g cuestan 38.50. El gramo sale a 0.077 y el kilo a 77: entraba a 0.077
     * el kilo, mil veces mas barato, y nadie avisaba. */
    productos.compuesto = { unit_code: 'KGM', avg_cost: '0', last_cost: null, existencia: '0' };
    receta('compuesto', ['500', 'GRM'], [lleva('alambre', '1', 'KGM')]);
    receta('pieza', ['1', 'H87'], [lleva('compuesto', '200', 'GRM')]);
    const s = await simula('pieza');
    expect(s.insumos[0]).toMatchObject({ costoUnitario: '77', cantidadInventario: '0.2', costoTotal: '15.4' });
  });

  it('SE COSTEA EL LOTE BASE, no una unidad: dividir primero pierde decimales', async () => {
    /* 0.0035 kg para 270 piezas. Por pieza son 0.00001296 kg, que a seis
     * decimales es 0.000013: sale 0.0005005 en vez de 0.000499. */
    productos.remache = { unit_code: 'H87', avg_cost: '0', last_cost: null, existencia: '0' };
    receta('remache', ['270', 'H87'], [lleva('alambre', '0.0035', 'KGM')]);
    receta('lamina', ['1', 'H87'], [lleva('remache', '1', 'H87')]);
    expect((await simula('lamina')).insumos[0].costoUnitario).toBe('0.000499');
  });

  it('SI SU PROPIA RECETA NO SE PUEDE COSTEAR, el del inventario, diciendolo', async () => {
    productos.nuevo = NUNCA_COMPRADO;
    productos.suela = { unit_code: 'H87', avg_cost: '9', last_cost: null, existencia: '10' };
    receta('suela', ['10', 'H87'], [lleva('nuevo', '2', 'KGM')]);
    receta('zapato', ['1', 'H87'], [lleva('suela', '2', 'H87')]);
    const s = await simula('zapato');
    expect(s.insumos[0]).toMatchObject({ costoUnitario: '9', origenCosto: 'inventario' });
    expect(s.notasCosto.join(' ')).toMatch(/su propia receta no se puede costear/);
  });

  it('si no se puede pasar a la unidad del almacen, lo mismo: y dice que falta', async () => {
    productos.pasta = { unit_code: 'H87', avg_cost: '9', last_cost: null, existencia: '10' };
    receta('pasta', ['1', 'KGM'], [lleva('alambre', '1', 'KGM')]);
    receta('final', ['1', 'H87'], [lleva('pasta', '2', 'H87')]);
    const s = await simula('final');
    expect(s.insumos[0].costoUnitario).toBe('9');
    expect(s.notasCosto.join(' ')).toMatch(/no se pudo usar lo que cuesta fabricarlo/);
  });

  it('A LOS TRES NIVELES SE CORTA, y se dice', async () => {
    for (const [hace, usa] of [['n0', 'n1'], ['n1', 'n2'], ['n2', 'n3'], ['n3', 'n4'], ['n4', 'alambre']]) {
      productos[hace] = { unit_code: 'KGM', avg_cost: '7', last_cost: null, existencia: '1' };
      receta(hace, ['1', 'KGM'], [lleva(usa, '1', 'KGM')]);
    }
    const s = await simula('n0');
    // n0 -> n1 -> n2 -> n3, y n4 ya entra al costo del inventario
    expect(s.costoUnitario).toBe('7');
    expect(s.notasCosto).toContain(
      'n1 → n2 → n3 → n4 también se fabrica, pero queda a más de 3 niveles: entró a su costo de '
      + 'inventario.');
    const versiones = q.mock.calls.filter((c) => /r\.cantidad_base/.test(c[0])).map((c) => c[1][1]);
    expect(versiones).toEqual(['v-n0', 'v-n1', 'v-n2', 'v-n3']);
  });
});

// ===========================================================================
describe('LO QUE HAY QUE SABER DEL COSTO DE ABAJO LLEGA HASTA ARRIBA', () => {
  it('un material agotado dentro de la sub-receta se dice en la de arriba', async () => {
    /* El costo del zapato sale del de la suela. Si aquel se hizo con la ultima
     * compra, quien simula el zapato tiene que enterarse. */
    productos.hule = { unit_code: 'KGM', avg_cost: '0', last_cost: '25', existencia: '0' };
    productos.suela = { unit_code: 'H87', avg_cost: '9', last_cost: null, existencia: '10' };
    receta('suela', ['10', 'H87'], [lleva('hule', '2', 'KGM')]);
    receta('zapato', ['1', 'H87'], [lleva('suela', '2', 'H87')]);
    expect((await simula('zapato')).notasCosto[0]).toMatch(/^suela → hule: Hoy no hay existencia/);
  });

  it('una materia prima al fondo no avisa de nada: no se corto ninguna receta', async () => {
    for (const [hace, usa] of [['n0', 'n1'], ['n1', 'n2'], ['n2', 'n3'], ['n3', 'alambre']]) {
      productos[hace] = { unit_code: 'KGM', avg_cost: '7', last_cost: null, existencia: '1' };
      receta(hace, ['1', 'KGM'], [lleva(usa, '1', 'KGM')]);
    }
    const s = await simula('n0');
    expect(s.costoUnitario).toBe('38.5');
    expect(s.notasCosto.join(' ')).not.toMatch(/niveles/);
  });
});

// ===========================================================================
describe('CUANTO SE SIMULA', () => {
  beforeEach(() => { receta('clavo', ['1000', 'H87'], [lleva('alambre', '3.5', 'KGM', { merma: '3' })]); });

  it('sin cantidad, el lote base', async () => {
    expect(await simula('clavo')).toMatchObject({ escala: '1', cantidadProducir: '1000' });
  });

  it('lo que se pida, en la unidad en que se pida', async () => {
    const s = await simula('clavo', '2', 'T3');
    expect(s).toMatchObject({ escala: '2', cantidadProducir: '2000', unidadProducir: 'H87' });
    // 7 kg netos con 3 % de merma
    expect(s.insumos[0].cantidadASurtir).toBe('7.216495');
  });

  it('una unidad que no existe se nombra', async () => {
    await expect(simula('clavo', '2', 'BULTO')).rejects.toMatchObject(
      { statusCode: 400, message: expect.stringMatching(/no conozco la unidad "BULTO"/) });
  });

  it('una version de otra empresa no existe', async () => {
    await expect(simular('99999999-9999-9999-9999-999999999999', 'v-clavo', null))
      .rejects.toMatchObject({ statusCode: 404 });
  });
});
