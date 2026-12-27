/**
 * Pruebas del servicio de unidades.
 *
 *  Nacieron de la tanda L: cuatro sabotajes sobrevivieron porque la aritmetica
 *  estaba probada y el SERVICIO no. Lo que se prueba aqui son las decisiones
 *  que toma el servicio, no la cuenta:
 *
 *   · que el aviso de orden de magnitud FRENE el guardado        (S84)
 *   · que al convertir se lean SOLO las equivalencias vigentes   (S85)
 *   · que una equivalencia nueva cierre la anterior
 *   · que una clave del SAT inventada no entre
 *   · que no se escriba sobre el producto de otra empresa
 */

jest.mock('../../config/database', () => ({
  query: jest.fn(),
  transaction: jest.fn(),
}));

import { query, transaction } from '../../config/database';
import {
  guardarEquivalencia, equivalenciasDe, convertirDeProducto,
  guardarPresentacion, revisar,
} from './unidades.service';
import { ConversionImposible } from './unidades';
import { HOY_MX } from '../../utils/fecha-mx';

const q = query as unknown as jest.Mock;
const tx = transaction as unknown as jest.Mock;

const EMPRESA = '11111111-1111-1111-1111-111111111111';
const PRODUCTO = '22222222-2222-2222-2222-222222222222';

/** El producto existe y es de esta empresa. */
const productoOk = () => q.mockResolvedValueOnce({ rows: [{ id: PRODUCTO, name: 'Alambre' }] });
/** El producto no es de esta empresa. */
const productoAjeno = () => q.mockResolvedValueOnce({ rows: [] });

beforeEach(() => {
  jest.clearAllMocks();
  // transaction ejecuta el callback con un cliente de mentira.
  tx.mockImplementation(async (cb: any) =>
    cb({ query: jest.fn().mockResolvedValue({ rows: [{ id: 'nuevo', fue_correccion: false }], rowCount: 0 }) }));
});

describe('EL AVISO FRENA EL GUARDADO (S84)', () => {
  it('un gramaje mil veces mayor NO se guarda sin confirmar', async () => {
    productoOk();
    const r = await guardarEquivalencia(EMPRESA, PRODUCTO, {
      magnitudDe: 'MASA', magnitudA: 'SUPERFICIE', factor: '36800',
    });

    expect(r.guardada).toBe(false);
    expect(r.aviso.nivel).toBe('revisar');
    // Y de verdad no escribio: transaction ni se llamo.
    expect(tx).not.toHaveBeenCalled();
  });

  it('con confirmado SI se guarda: avisa, no impide', async () => {
    productoOk();
    const r = await guardarEquivalencia(EMPRESA, PRODUCTO, {
      magnitudDe: 'MASA', magnitudA: 'SUPERFICIE', factor: '36800',
      confirmado: true,
    });

    expect(r.guardada).toBe(true);
    expect(r.aviso.nivel).toBe('revisar');   // el aviso sigue ahi, para el registro
    expect(tx).toHaveBeenCalled();
  });

  it('un factor normal se guarda sin preguntar', async () => {
    productoOk();
    const r = await guardarEquivalencia(EMPRESA, PRODUCTO, {
      magnitudDe: 'MASA', magnitudA: 'PIEZA', factor: '0.0035',
    });

    expect(r.guardada).toBe(true);
    expect(r.aviso.nivel).toBe('bien');
  });

  it.each(['1,250', 'NaN', '0', '-0.08', ''])(
    'UN FACTOR QUE NO SIRVE (%p) NO SE GUARDA NI CONFIRMANDO', async (factor) => {
      /* El aviso se puede confirmar; esto no. Con «guardar de todos modos» el
       * "1,250" llegaba a la base y el NaN se guardaba: para Postgres es mayor
       * que cero y el CHECK lo deja pasar. */
      await expect(guardarEquivalencia(EMPRESA, PRODUCTO, {
        magnitudDe: 'SUPERFICIE', magnitudA: 'MASA', factor, confirmado: true,
      } as any)).rejects.toMatchObject({ statusCode: 400, message: expect.stringMatching(/el factor/) });
      expect(tx).not.toHaveBeenCalled();
    });

  it('el factor se guarda TAL CUAL se capturo, sin redondear', async () => {
    productoOk();
    let guardado: any[] = [];
    tx.mockImplementation(async (cb: any) =>
      cb({
        query: jest.fn().mockImplementation((_sql: string, params: any[]) => {
          if (params && params.length > 5) guardado = params;
          return Promise.resolve({ rows: [{ id: 'x' }], rowCount: 0 });
        }),
      }));

    await guardarEquivalencia(EMPRESA, PRODUCTO, {
      magnitudDe: 'MASA', magnitudA: 'SUPERFICIE', factor: '0.036800000001',
    });

    expect(guardado).toContain('0.036800000001');
  });
});

describe('la equivalencia nueva CIERRA la anterior', () => {
  it('pide cerrar lo vigente antes de insertar', async () => {
    productoOk();
    const sqls: string[] = [];
    tx.mockImplementation(async (cb: any) =>
      cb({
        query: jest.fn().mockImplementation((sql: string) => {
          sqls.push(sql);
          return Promise.resolve({ rows: [{ id: 'x', fue_correccion: false }], rowCount: 1 });
        }),
      }));

    const r = await guardarEquivalencia(EMPRESA, PRODUCTO, {
      magnitudDe: 'MASA', magnitudA: 'PIEZA', factor: '0.0036',
    });

    // El UPDATE va PRIMERO. Si fuera al reves, el indice unico lo rechazaria.
    expect(sqls[0]).toContain('UPDATE producto_equivalencias');
    expect(sqls[0]).toContain('vigente_hasta');
    expect(sqls[1]).toContain('INSERT INTO producto_equivalencias');
    expect(r.cerroAnterior).toBe(true);
  });

  it('distingue CORREGIR lo de hoy de CAMBIAR lo de antes', async () => {
    productoOk();
    tx.mockImplementation(async (cb: any) =>
      cb({ query: jest.fn().mockResolvedValue({ rows: [{ id: 'x', fue_correccion: true }], rowCount: 1 }) }));

    const r = await guardarEquivalencia(EMPRESA, PRODUCTO, {
      magnitudDe: 'MASA', magnitudA: 'PIEZA', factor: '0.0036',
    });

    expect(r.fueCorreccion).toBe(true);
  });

  it('el UPDATE trata los dos casos y no solo uno', async () => {
    productoOk();
    const sqls: string[] = [];
    tx.mockImplementation(async (cb: any) =>
      cb({
        query: jest.fn().mockImplementation((sql: string) => {
          sqls.push(sql);
          return Promise.resolve({ rows: [{ id: 'x' }], rowCount: 0 });
        }),
      }));

    await guardarEquivalencia(EMPRESA, PRODUCTO, {
      magnitudDe: 'MASA', magnitudA: 'PIEZA', factor: '0.0035',
    });

    /* Sin el CASE, corregir un factor capturado hoy deja vigente_hasta antes
     * de vigente_desde y el CHECK de la base lo rechaza: el guardado revienta
     * con un error que el usuario no entiende. */
    expect(sqls[0]).toContain(`vigente_desde < ${HOY_MX}`);
    expect(sqls[0]).toContain('deleted_at');
  });
});

describe('AL CONVERTIR SE LEEN SOLO LAS VIGENTES (S85)', () => {
  it('la consulta de equivalencias filtra vigente_hasta IS NULL', async () => {
    q.mockResolvedValueOnce({ rows: [] });
    await equivalenciasDe(EMPRESA, PRODUCTO);

    const sql = q.mock.calls[0][0] as string;
    expect(sql).toContain('vigente_hasta IS NULL');
    expect(sql).toContain('e.deleted_at IS NULL');
  });

  it('con historial NO filtra, porque ahi se piden todas', async () => {
    q.mockResolvedValueOnce({ rows: [] });
    await equivalenciasDe(EMPRESA, PRODUCTO, { historial: true });

    expect(q.mock.calls[0][0]).not.toContain('AND e.vigente_hasta IS NULL');
  });

  it('convertir NO pide el historial: un factor cerrado no costea nada', async () => {
    // unidad() x2, luego equivalenciasDe()
    q.mockResolvedValueOnce({ rows: [{ codigo: 'KGM', nombre: 'Kilogramo', magnitud: 'MASA', factor_base: '1', clave_sat: 'KGM', es_base: true }] });
    q.mockResolvedValueOnce({ rows: [{ codigo: 'H87', nombre: 'Pieza', magnitud: 'PIEZA', factor_base: '1', clave_sat: 'H87', es_base: true }] });
    q.mockResolvedValueOnce({ rows: [{ id: 'e1', magnitud_de: 'MASA', magnitud_a: 'PIEZA', factor: '0.0035', vigente_desde_fmt: '26/12/2026', vigente_hasta_fmt: null }] });

    const r = await convertirDeProducto(EMPRESA, PRODUCTO, '50', 'KGM', 'H87', 2);

    expect(r.cantidad).toBe('14285.71');
    // La tercera llamada es la de equivalencias: tiene que filtrar.
    expect(q.mock.calls[2][0]).toContain('vigente_hasta IS NULL');
  });

  it('dentro de la misma magnitud NO consulta equivalencias', async () => {
    q.mockResolvedValueOnce({ rows: [{ codigo: 'KGM', nombre: 'Kilogramo', magnitud: 'MASA', factor_base: '1', clave_sat: 'KGM', es_base: true }] });
    q.mockResolvedValueOnce({ rows: [{ codigo: 'GRM', nombre: 'Gramo', magnitud: 'MASA', factor_base: '0.001', clave_sat: 'GRM', es_base: false }] });

    const r = await convertirDeProducto(EMPRESA, PRODUCTO, '1', 'KGM', 'GRM');

    expect(r.cantidad).toBe('1000');
    expect(q).toHaveBeenCalledTimes(2);   // las dos unidades y nada mas
  });

  it('sin equivalencia vigente, SE DETIENE', async () => {
    q.mockResolvedValueOnce({ rows: [{ codigo: 'KGM', nombre: 'Kilogramo', magnitud: 'MASA', factor_base: '1', clave_sat: 'KGM', es_base: true }] });
    q.mockResolvedValueOnce({ rows: [{ codigo: 'LTR', nombre: 'Litro', magnitud: 'VOLUMEN', factor_base: '1', clave_sat: 'LTR', es_base: true }] });
    q.mockResolvedValueOnce({ rows: [] });

    await expect(
      convertirDeProducto(EMPRESA, PRODUCTO, '50', 'KGM', 'LTR'),
    ).rejects.toThrow(ConversionImposible);
  });
});

describe('aislamiento entre empresas', () => {
  it('no se escribe una equivalencia sobre un producto ajeno', async () => {
    productoAjeno();
    await expect(
      guardarEquivalencia(EMPRESA, PRODUCTO, {
        magnitudDe: 'MASA', magnitudA: 'PIEZA', factor: '0.0035',
      }),
    ).rejects.toThrow(/no existe en esta empresa/i);
    expect(tx).not.toHaveBeenCalled();
  });

  it('la comprobacion del producto filtra por company_id', async () => {
    productoAjeno();
    await guardarEquivalencia(EMPRESA, PRODUCTO, {
      magnitudDe: 'MASA', magnitudA: 'PIEZA', factor: '0.0035',
    }).catch(() => {});

    const sql = q.mock.calls[0][0] as string;
    expect(sql).toContain('company_id = $2');
    expect(q.mock.calls[0][1]).toContain(EMPRESA);
  });

  it('la lectura de equivalencias tambien filtra', async () => {
    q.mockResolvedValueOnce({ rows: [] });
    await equivalenciasDe(EMPRESA, PRODUCTO);
    expect(q.mock.calls[0][0]).toContain('e.company_id = $1');
  });
});

describe('las magnitudes no se inventan', () => {
  it('una magnitud desconocida se rechaza', async () => {
    await expect(
      guardarEquivalencia(EMPRESA, PRODUCTO, {
        magnitudDe: 'DINERO', magnitudA: 'PIEZA', factor: '1',
      }),
    ).rejects.toThrow(/Magnitud desconocida/i);
  });

  it('una equivalencia de una magnitud consigo misma se rechaza', async () => {
    await expect(
      guardarEquivalencia(EMPRESA, PRODUCTO, {
        magnitudDe: 'MASA', magnitudA: 'MASA', factor: '1',
      }),
    ).rejects.toThrow(/magnitudes DISTINTAS/i);
  });

  it('ni siquiera consulta el producto si la magnitud esta mal', async () => {
    await guardarEquivalencia(EMPRESA, PRODUCTO, {
      magnitudDe: 'XXX', magnitudA: 'PIEZA', factor: '1',
    }).catch(() => {});
    expect(q).not.toHaveBeenCalled();
  });

  it('revisar() con magnitud mala no revienta', () => {
    expect(revisar('DINERO', 'PIEZA', '1').nivel).toBe('revisar');
  });
});

describe('la clave del SAT de una presentacion se COTEJA', () => {
  it('una clave que el catalogo no tiene se rechaza', async () => {
    productoOk();
    q.mockResolvedValueOnce({ rows: [] });        // la clave no esta

    await expect(
      guardarPresentacion(EMPRESA, PRODUCTO, { nombre: 'Caja', piezas: 10, claveSat: 'ZZZ' }),
    ).rejects.toThrow(/no está en el catálogo/i);
  });

  it('la busca en c_ClaveUnidad y no en otro catalogo', async () => {
    productoOk();
    q.mockResolvedValueOnce({ rows: [] });

    await guardarPresentacion(EMPRESA, PRODUCTO,
      { nombre: 'Caja', piezas: 10, claveSat: 'ZZZ' }).catch(() => {});

    const sql = q.mock.calls[1][0] as string;
    expect(sql).toContain("catalog_name = 'c_ClaveUnidad'");
  });

  it('sin clave del SAT se guarda igual', async () => {
    productoOk();
    q.mockResolvedValueOnce({ rows: [{ id: 'p1' }] });

    const r = await guardarPresentacion(EMPRESA, PRODUCTO, { nombre: 'Atado', piezas: 25 });
    expect(r.id).toBe('p1');
  });

  it('piezas en cero o negativas se rechazan', async () => {
    await expect(
      guardarPresentacion(EMPRESA, PRODUCTO, { nombre: 'Nada', piezas: 0 }),
    ).rejects.toThrow(/mayor que cero/i);

    await expect(
      guardarPresentacion(EMPRESA, PRODUCTO, { nombre: 'Nada', piezas: -5 }),
    ).rejects.toThrow(/mayor que cero/i);
  });

  it('sin nombre se rechaza', async () => {
    await expect(
      guardarPresentacion(EMPRESA, PRODUCTO, { nombre: '   ', piezas: 10 }),
    ).rejects.toThrow(/necesita nombre/i);
  });
});
