/**
 * Pruebas del servicio de recetas.
 *
 *  Lo que se prueba son las DECISIONES, no la cuenta -esa esta en
 *  costeo.test.ts-:
 *
 *   · que una version AUTORIZADA no se deje editar
 *   · que no haya dos borradores abiertos a la vez
 *   · que la explosion simule el LOTE BASE y no una unidad
 *   · que el costo de referencia salga de la politica de la empresa
 *   · que no se autorice una receta que no se puede costear
 */

jest.mock('../../config/database', () => ({
  query: jest.fn(),
  transaction: jest.fn(),
}));

jest.mock('./unidades.service', () => {
  const real = jest.requireActual('./unidades.service');
  return {
    ...real,
    unidad: jest.fn(async (c: string) => ({
      codigo: c, nombre: c, magnitud: c === 'KGM' ? 'MASA' : 'PIEZA',
      factorBase: '1', claveSat: c, esBase: true,
    })),
  };
});

import { query, transaction } from '../../config/database';
import {
  agregarInsumo, agregarSalida, quitarSalida, autorizarVersion,
  nuevaVersionDesde, guardarOperacion, quitarOperacion, crearReceta,
} from './recetas.service';

const q = query as unknown as jest.Mock;
const tx = transaction as unknown as jest.Mock;

const EMPRESA = '11111111-1111-1111-1111-111111111111';
const VERSION = '22222222-2222-2222-2222-222222222222';
const PRODUCTO = '33333333-3333-3333-3333-333333333333';

/** La version existe y es un borrador editable. */
const versionBorrador = () =>
  q.mockResolvedValueOnce({ rows: [{ id: VERSION, estado: 'BORRADOR',
                                     receta_id: 'r1', product_id: 'p-final' }] });
const versionAutorizada = () =>
  q.mockResolvedValueOnce({ rows: [{ id: VERSION, estado: 'AUTORIZADA',
                                     receta_id: 'r1', product_id: 'p-final' }] });

beforeEach(() => {
  jest.clearAllMocks();
  tx.mockImplementation(async (cb: any) =>
    cb({ query: jest.fn().mockResolvedValue({ rows: [{ id: 'x', siguiente: 2 }], rowCount: 1 }) }));
});

describe('UNA VERSION AUTORIZADA NO SE EDITA', () => {
  it('no deja agregar un insumo', async () => {
    versionAutorizada();
    await expect(
      agregarInsumo(EMPRESA, VERSION, { productId: PRODUCTO, cantidad: 1, unidad: 'KGM' }),
    ).rejects.toThrow(/autorizada y no se edita/i);
  });

  it('no deja agregar una salida', async () => {
    versionAutorizada();
    await expect(
      agregarSalida(EMPRESA, VERSION,
        { productId: PRODUCTO, tipo: 'SUBPRODUCTO', cantidad: 1, unidad: 'KGM' }),
    ).rejects.toThrow(/autorizada y no se edita/i);
  });

  it('no deja tocar una operacion', async () => {
    versionAutorizada();
    await expect(
      guardarOperacion(EMPRESA, VERSION, { secuencia: 1, nombre: 'Corte' }),
    ).rejects.toThrow(/autorizada y no se edita/i);
  });

  it('y el mensaje explica POR QUE, no solo que no', async () => {
    versionAutorizada();
    expect.hasAssertions();
    try {
      await agregarInsumo(EMPRESA, VERSION, { productId: PRODUCTO, cantidad: 1, unidad: 'KGM' });
    } catch (e: any) {
      expect(e.message).toMatch(/versión nueva/i);
      expect(e.message).toMatch(/defenderse|costearon/i);
    }
  });

  it('una version que no existe se distingue de una no editable', async () => {
    q.mockResolvedValueOnce({ rows: [] });
    await expect(
      agregarInsumo(EMPRESA, VERSION, { productId: PRODUCTO, cantidad: 1, unidad: 'KGM' }),
    ).rejects.toThrow(/no existe en esta empresa/i);
  });
});

describe('la merma se valida al capturar', () => {
  it('97 por ciento se rechaza y nombra el error tipico', async () => {
    versionBorrador();
    expect.hasAssertions();
    try {
      await agregarInsumo(EMPRESA, VERSION,
        { productId: PRODUCTO, cantidad: 1, unidad: 'KGM', mermaPct: 97 });
    } catch (e: any) {
      expect(e.message).toMatch(/RENDIMIENTO/);
      expect(e.message).toMatch(/0 a 95/);
    }
  });

  it('95 justo tambien se rechaza', async () => {
    versionBorrador();
    await expect(
      agregarInsumo(EMPRESA, VERSION,
        { productId: PRODUCTO, cantidad: 1, unidad: 'KGM', mermaPct: 95 }),
    ).rejects.toThrow(/0 a 95/);
  });

  it('negativa se rechaza', async () => {
    versionBorrador();
    await expect(
      agregarInsumo(EMPRESA, VERSION,
        { productId: PRODUCTO, cantidad: 1, unidad: 'KGM', mermaPct: -1 }),
    ).rejects.toThrow(/0 a 95/);
  });

  it('cero y 94 pasan la validacion', async () => {
    versionBorrador();
    q.mockResolvedValueOnce({ rows: [{ id: PRODUCTO, name: 'Material' }] });  // producto
    q.mockResolvedValueOnce({ rows: [] });                                    // aristas: sin ciclo
    q.mockResolvedValueOnce({ rows: [{ id: 'i1' }] });                        // insert
    const r = await agregarInsumo(EMPRESA, VERSION,
      { productId: PRODUCTO, cantidad: 1, unidad: 'KGM', mermaPct: 94 });
    expect(r.id).toBe('i1');
  });
});

describe('cantidades', () => {
  it('un insumo en cero se rechaza', async () => {
    versionBorrador();
    await expect(
      agregarInsumo(EMPRESA, VERSION, { productId: PRODUCTO, cantidad: 0, unidad: 'KGM' }),
    ).rejects.toThrow(/mayor que cero/i);
  });

  it('un lote base en cero se rechaza al crear la receta', async () => {
    await expect(
      crearReceta(EMPRESA, { productId: PRODUCTO, nombre: 'X', cantidadBase: 0, unidadBase: 'H87' }),
    ).rejects.toThrow(/mayor que cero/i);
  });

  it('y el mensaje dice para que sirve el lote base', async () => {
    expect.hasAssertions();
    try {
      await crearReceta(EMPRESA,
        { productId: PRODUCTO, nombre: 'X', cantidadBase: -5, unidadBase: 'H87' });
    } catch (e: any) {
      expect(e.message).toMatch(/sobre la que se escriben los insumos/i);
    }
  });

  it('sin nombre no se crea la receta', async () => {
    await expect(
      crearReceta(EMPRESA, { productId: PRODUCTO, nombre: '  ', cantidadBase: 10, unidadBase: 'H87' }),
    ).rejects.toThrow(/necesita nombre/i);
  });
});

describe('LA SALIDA PRINCIPAL ESTA PROTEGIDA', () => {
  it('no se puede quitar', async () => {
    versionBorrador();
    q.mockResolvedValueOnce({ rows: [{ tipo: 'PRINCIPAL' }] });
    await expect(quitarSalida(EMPRESA, VERSION, 's1')).rejects.toThrow(/no se quita/i);
  });

  it('un subproducto si', async () => {
    versionBorrador();
    q.mockResolvedValueOnce({ rows: [{ tipo: 'SUBPRODUCTO' }] });
    q.mockResolvedValueOnce({ rowCount: 1 });
    expect((await quitarSalida(EMPRESA, VERSION, 's1')).quitado).toBe(true);
  });

  it('el tipo de salida se valida', async () => {
    versionBorrador();
    await expect(
      agregarSalida(EMPRESA, VERSION,
        { productId: PRODUCTO, tipo: 'LO_QUE_SEA', cantidad: 1, unidad: 'KGM' }),
    ).rejects.toThrow(/PRINCIPAL, SUBPRODUCTO o RECUPERABLE/);
  });
});

describe('NO HAY DOS BORRADORES A LA VEZ', () => {
  it('con uno abierto, no se saca otro', async () => {
    q.mockResolvedValueOnce({ rows: [{ receta_id: 'r1' }] });        // la version base
    q.mockResolvedValueOnce({ rows: [{ id: 'v9', version: 3 }] });   // ya hay borrador
    await expect(nuevaVersionDesde(EMPRESA, VERSION)).rejects.toThrow(/borrador abierto/i);
  });

  it('y dice cual es, para poder ir a el', async () => {
    q.mockResolvedValueOnce({ rows: [{ receta_id: 'r1' }] });
    q.mockResolvedValueOnce({ rows: [{ id: 'v9', version: 3 }] });
    expect.hasAssertions();
    try {
      await nuevaVersionDesde(EMPRESA, VERSION);
    } catch (e: any) {
      expect(e.message).toContain('versión 3');
    }
  });

  it('sin borrador abierto si se saca', async () => {
    q.mockResolvedValueOnce({ rows: [{ receta_id: 'r1' }] });
    q.mockResolvedValueOnce({ rows: [] });
    const r = await nuevaVersionDesde(EMPRESA, VERSION);
    expect(r.version).toBe(2);
  });

  it('la version nueva COPIA el contenido de la anterior', async () => {
    q.mockResolvedValueOnce({ rows: [{ receta_id: 'r1' }] });
    q.mockResolvedValueOnce({ rows: [] });
    const sqls: string[] = [];
    tx.mockImplementation(async (cb: any) =>
      cb({
        query: jest.fn().mockImplementation((sql: string) => {
          sqls.push(sql);
          return Promise.resolve({ rows: [{ id: 'nueva', siguiente: 2 }], rowCount: 1 });
        }),
      }));

    await nuevaVersionDesde(EMPRESA, VERSION);

    const todo = sqls.join(' ');
    expect(todo).toContain('INSERT INTO receta_insumos');
    expect(todo).toContain('INSERT INTO receta_salidas');
    expect(todo).toContain('INSERT INTO receta_operaciones');
  });

  it('Y COPIA LA MAQUINA Y EL CENTRO DE CADA ETAPA: sin eso, la version nueva deja de costear maquina', async () => {
    q.mockResolvedValueOnce({ rows: [{ receta_id: 'r1' }] });
    q.mockResolvedValueOnce({ rows: [] });
    const sqls: string[] = [];
    tx.mockImplementation(async (cb: any) =>
      cb({ query: jest.fn().mockImplementation((sql: string) => {
        sqls.push(sql);
        return Promise.resolve({ rows: [{ id: 'nueva', siguiente: 2 }], rowCount: 1 });
      }) }));
    await nuevaVersionDesde(EMPRESA, VERSION);
    const copia = sqls.find((s) => s.includes('INSERT INTO receta_operaciones'))!;
    const [destino, origen] = copia.split('SELECT');
    for (const col of ['recurso_id', 'centro_costo_id']) {
      expect(destino).toContain(col);
      expect(origen).toContain(col);
    }
  });
});

describe('NO SE AUTORIZA LO QUE NO SE PUEDE COSTEAR', () => {
  it('una receta sin materiales se niega', async () => {
    q.mockResolvedValueOnce({ rows: [{ id: VERSION, estado: 'BORRADOR', receta_id: 'r1', version: 1 }] });
    q.mockResolvedValueOnce({ rows: [{ n: '0' }] });    // sin insumos
    await expect(autorizarVersion(EMPRESA, VERSION)).rejects.toThrow(/ningún material/i);
  });

  it('una receta sin salida principal se niega', async () => {
    q.mockResolvedValueOnce({ rows: [{ id: VERSION, estado: 'BORRADOR', receta_id: 'r1', version: 1 }] });
    q.mockResolvedValueOnce({ rows: [{ n: '2' }] });    // con insumos
    q.mockResolvedValueOnce({ rows: [{ n: '0' }] });    // sin principal
    await expect(autorizarVersion(EMPRESA, VERSION)).rejects.toThrow(/qué produce/i);
  });

  it('con materiales y salida, autoriza', async () => {
    q.mockResolvedValueOnce({ rows: [{ id: VERSION, estado: 'BORRADOR', receta_id: 'r1', version: 1 }] });
    q.mockResolvedValueOnce({ rows: [{ n: '2' }] });
    q.mockResolvedValueOnce({ rows: [{ n: '1' }] });
    const r = await autorizarVersion(EMPRESA, VERSION);
    expect(r.autorizada).toBe(true);
    expect(r.yaEstaba).toBe(false);
  });

  it('autorizar dos veces no hace nada la segunda', async () => {
    q.mockResolvedValueOnce({ rows: [{ id: VERSION, estado: 'AUTORIZADA', receta_id: 'r1', version: 1 }] });
    const r = await autorizarVersion(EMPRESA, VERSION);
    expect(r.yaEstaba).toBe(true);
    expect(tx).not.toHaveBeenCalled();
  });

  it('una version CERRADA no se puede reautorizar', async () => {
    q.mockResolvedValueOnce({ rows: [{ id: VERSION, estado: 'CERRADA', receta_id: 'r1', version: 1 }] });
    await expect(autorizarVersion(EMPRESA, VERSION)).rejects.toThrow(/ya se cerró/i);
  });

  it('al autorizar, CIERRA la que estuviera vigente antes de abrir la nueva', async () => {
    q.mockResolvedValueOnce({ rows: [{ id: VERSION, estado: 'BORRADOR', receta_id: 'r1', version: 2 }] });
    q.mockResolvedValueOnce({ rows: [{ n: '2' }] });
    q.mockResolvedValueOnce({ rows: [{ n: '1' }] });

    const sqls: string[] = [];
    tx.mockImplementation(async (cb: any) =>
      cb({
        query: jest.fn().mockImplementation((sql: string) => {
          sqls.push(sql);
          return Promise.resolve({ rows: [], rowCount: 1 });
        }),
      }));

    await autorizarVersion(EMPRESA, VERSION);

    // Primero cerrar, luego abrir. Al reves, el indice unico lo rechazaria.
    expect(sqls[0]).toContain("estado = 'CERRADA'");
    expect(sqls[1]).toContain("estado = 'AUTORIZADA'");
    /* Y cierra con GREATEST, no con CURRENT_DATE - 1 a secas: si la vigente se
     * autorizo hoy, restarle un dia la dejaria con vigente_hasta antes de
     * vigente_desde y el CHECK la rechazaria (ERRORES #169). */
    expect(sqls[0]).toContain('GREATEST');
  });
});

describe('aislamiento entre empresas', () => {
  it('la version se busca filtrando por company_id', async () => {
    q.mockResolvedValueOnce({ rows: [] });
    await agregarInsumo(EMPRESA, VERSION,
      { productId: PRODUCTO, cantidad: 1, unidad: 'KGM' }).catch(() => {});

    const sql = q.mock.calls[0][0] as string;
    expect(sql).toContain('v.company_id = $1');
    expect(q.mock.calls[0][1]).toContain(EMPRESA);
  });

  it('el material tambien', async () => {
    versionBorrador();
    q.mockResolvedValueOnce({ rows: [] });      // producto no es de la empresa
    await expect(
      agregarInsumo(EMPRESA, VERSION, { productId: PRODUCTO, cantidad: 1, unidad: 'KGM' }),
    ).rejects.toThrow(/no existe en esta empresa/i);

    expect(q.mock.calls[1][0]).toContain('company_id = $2');
  });
});

describe('LAS ETAPAS', () => {
  const etapa = (x: any) => guardarOperacion(EMPRESA, VERSION, { secuencia: 1, nombre: 'Corte', ...x });

  describe('donde se hace y en que maquina (fase 5)', () => {
    const recurso = (x: any) => q.mockResolvedValueOnce({ rows: [{
      codigo: 'EXT', nombre: 'Extrusora', tipo: 'MAQUINA', centro_costo_id: 'c1', centro: 'Línea 1', ...x }] });

    it('LA MAQUINA MANDA SU CENTRO: la etapa queda donde esta la maquina', async () => {
      versionBorrador(); recurso({});
      q.mockResolvedValueOnce({ rows: [{ id: 'op1' }] });
      await etapa({ minutosMaquina: '30', recursoId: 'm1' });
      expect(q.mock.calls[2][1].slice(-2)).toEqual(['c1', 'm1']);
    });

    it('una persona no se asigna a una etapa: sus horas se reparten', async () => {
      versionBorrador(); recurso({ tipo: 'PERSONA' });
      await expect(etapa({ recursoId: 'p1' })).rejects.toThrow(/no es una máquina/);
    });

    it('la maquina de otro centro no se pone en este', async () => {
      versionBorrador(); recurso({});
      await expect(etapa({ recursoId: 'm1', centroCostoId: 'c2' })).rejects.toThrow(/está en Línea 1/);
    });

    it('la maquina de otra empresa no existe', async () => {
      versionBorrador(); q.mockResolvedValueOnce({ rows: [] });
      await expect(etapa({ recursoId: 'm1' })).rejects.toThrow(/no existe en esta empresa/);
      expect(q.mock.calls[1][1]).toEqual(['m1', EMPRESA]);
    });

    it('en un centro que no es productivo no se fabrica', async () => {
      versionBorrador(); q.mockResolvedValueOnce({ rows: [{ nombre: 'Oficina', tipo: 'GASTO' }] });
      await expect(etapa({ centroCostoId: 'c9' })).rejects.toThrow(/Oficina no es un centro productivo/);
    });
  });

  it('una de una version autorizada no se quita', async () => {
    versionAutorizada();
    await expect(quitarOperacion(EMPRESA, VERSION, 'op1')).rejects.toThrow(/no se edita/i);
    expect(q).toHaveBeenCalledTimes(1);
  });

  it('de un borrador si, y solo de esa version y esa empresa', async () => {
    versionBorrador();
    q.mockResolvedValueOnce({ rows: [], rowCount: 1 });
    expect(await quitarOperacion(EMPRESA, VERSION, 'op1')).toEqual({ quitado: true });
    const [sql, params] = q.mock.calls[1];
    expect(sql).toMatch(/DELETE FROM receta_operaciones[\s\S]*version_id = \$2 AND company_id = \$3/);
    expect(params).toEqual(['op1', VERSION, EMPRESA]);
  });

  it('si no estaba, lo dice en vez de darlo por hecho', async () => {
    versionBorrador();
    q.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    expect(await quitarOperacion(EMPRESA, VERSION, 'op1')).toEqual({ quitado: false });
  });

  it.each([
    ['sin nombre', { nombre: ' ' }, /necesita nombre/],
    ['sin orden', { secuencia: '' }, /Falta el orden de la etapa/],
    ['en el lugar cero', { secuencia: 0 }, /mayor que cero/],
    ['en el lugar 1.5', { secuencia: '1.5' }, /enteros/],
    ['con minutos que no se leen', { minutosMaquina: '1,5' }, /minutos de máquina.*sin comas/],
    ['con minutos de gente negativos', { minutosHombre: '-3' }, /minutos de persona.*menor que cero/],
  ])('una %s no se guarda', async (_que, x, mensaje) => {
    versionBorrador();
    await expect(etapa(x)).rejects.toMatchObject({ statusCode: 400, message: expect.stringMatching(mensaje) });
    expect(q).toHaveBeenCalledTimes(1);                 // solo miro la version
  });

  it('los minutos vacios son cero: esa etapa no lleva maquina', async () => {
    versionBorrador();
    q.mockResolvedValueOnce({ rows: [{ id: 'op1' }] });
    await etapa({ secuencia: '20', minutosMaquina: '', minutosHombre: '12.5' });
    expect(q.mock.calls[1][1]).toEqual([EMPRESA, VERSION, 20, 'Corte', '0', '12.5', null, null, null]);
  });
});
