/**
 * Ponerle la clave del SAT a lo que se vendió de prisa.
 *
 * Lo que se vende en el mostrador sin estar en el catálogo nace con la clave
 * genérica **01010101** —«no existe en el catálogo»—, que es justo la que el SAT
 * mira con lupa. Esta prueba cubre el regreso: cambiarla por la de verdad.
 *
 * LO QUE DE VERDAD IMPORTA AQUÍ es el candado de gemelos. `updateProduct` sabe
 * cambiar la clave y la valida contra el catálogo del SAT, pero NO revisa
 * duplicados: ese candado sólo existe en el alta. Al cambiar la genérica por la
 * buena, el producto del mostrador puede volverse gemelo de uno del catálogo
 * —misma clave, mismo nombre—, y dejar los dos parte las existencias en dos:
 * el kardex deja de cuadrar y nadie entiende por qué falta mercancía que sí
 * está en el anaquel. Por eso la mitad de estas pruebas es sobre eso.
 */
jest.mock('../../config/database', () => ({ query: jest.fn() }));
jest.mock('./products.service', () => ({
  updateProduct: jest.fn(),
  createProduct: jest.fn(),
}));
jest.mock('../../middleware/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import { query } from '../../config/database';
import { updateProduct } from './products.service';
import { asignarClaveSat, listarVentasRapidas, CLAVE_SAT_GENERICA } from './venta-rapida.service';

const consulta = query as unknown as jest.Mock;
const actualizar = updateProduct as unknown as jest.Mock;

const EMPRESA = '11111111-1111-1111-1111-111111111111';
const ID = 'prod-vr-1';
const CLAVE_BUENA = '31161509';

const producto = (extra: any = {}) => ({
  id: ID, sku: 'VR-7', name: 'TORNILLO 1/4', clave_sat: CLAVE_SAT_GENERICA,
  es_venta_rapida: true, ...extra,
});

/** Responde según el SQL que se pide: el producto actual y el posible gemelo. */
function monta(datos: { act?: any; gemelo?: any } = {}) {
  const act = datos.act === null ? null : (datos.act || producto());
  consulta.mockReset();
  consulta.mockImplementation(async (sql: string) => {
    const s = String(sql);
    if (/SELECT id, sku, name, clave_sat, es_venta_rapida/.test(s)) {
      return { rows: act ? [act] : [], rowCount: act ? 1 : 0 };
    }
    if (/SELECT sku, es_venta_rapida/.test(s)) {
      return { rows: datos.gemelo ? [datos.gemelo] : [], rowCount: datos.gemelo ? 1 : 0 };
    }
    return { rows: [], rowCount: 0 };
  });
}

const loQueSeActualizo = () => actualizar.mock.calls[actualizar.mock.calls.length - 1][2];

beforeEach(() => {
  jest.clearAllMocks();
  actualizar.mockResolvedValue({ id: ID, sku: 'VR-7', clave_sat: CLAVE_BUENA, unit_code: 'H87' });
});

describe('la clave se cambia', () => {
  it('pasa la clave y la unidad al producto', async () => {
    monta();
    await asignarClaveSat(EMPRESA, ID, { claveSat: CLAVE_BUENA, unidadSat: 'kgm' });

    expect(actualizar).toHaveBeenCalledTimes(1);
    expect(loQueSeActualizo()).toMatchObject({ claveSat: CLAVE_BUENA, unitCode: 'KGM' });
  });

  it('corrige también la descripción, que en el mostrador se escribe de prisa', async () => {
    monta();
    await asignarClaveSat(EMPRESA, ID, { claveSat: CLAVE_BUENA, nombre: 'Tornillo de 1/4 pulgada' });
    expect(loQueSeActualizo().name).toBe('Tornillo de 1/4 pulgada');
  });

  it('si el nombre no cambia, no se manda: no hay por qué revalidarlo', async () => {
    monta();
    await asignarClaveSat(EMPRESA, ID, { claveSat: CLAVE_BUENA, nombre: 'TORNILLO 1/4' });
    expect(loQueSeActualizo().name).toBeUndefined();
  });

  it('el marcador de venta rápida NO se borra: es historia, no un pendiente', async () => {
    /* `es_venta_rapida` dice que ese producto nació en el mostrador y por eso no
     * tiene renglón de existencias. Lo que deja de estar pendiente es la clave. */
    monta();
    const r: any = await asignarClaveSat(EMPRESA, ID, { claveSat: CLAVE_BUENA });
    expect(r.es_venta_rapida).toBe(true);
    expect(r.pendiente).toBe(false);
    const updates = consulta.mock.calls.filter((c) => /UPDATE products/.test(String(c[0])));
    expect(updates).toHaveLength(0);
  });
});

describe('EL CANDADO DE GEMELOS', () => {
  it('con la clave buena ya hay otro con el mismo nombre: se niega', async () => {
    monta({ gemelo: { sku: 'P-123', es_venta_rapida: false } });
    await expect(asignarClaveSat(EMPRESA, ID, { claveSat: CLAVE_BUENA }))
      .rejects.toThrow(/P-123/);
  });

  it('y al negarse NO cambia nada', async () => {
    monta({ gemelo: { sku: 'P-123', es_venta_rapida: false } });
    await expect(asignarClaveSat(EMPRESA, ID, { claveSat: CLAVE_BUENA })).rejects.toThrow();
    expect(actualizar).not.toHaveBeenCalled();
  });

  it('dice si el gemelo es del catálogo o es otra venta rápida', async () => {
    monta({ gemelo: { sku: 'VR-3', es_venta_rapida: true } });
    await expect(asignarClaveSat(EMPRESA, ID, { claveSat: CLAVE_BUENA }))
      .rejects.toThrow(/otra venta rapida/);
  });

  it('no se cuenta a sí mismo como gemelo', async () => {
    /* La consulta excluye el propio id; si no, cambiar sólo la unidad de un
     * producto que ya tiene clave buena se negaría contra sí mismo. */
    monta();
    await asignarClaveSat(EMPRESA, ID, { claveSat: CLAVE_BUENA });
    const busqueda = consulta.mock.calls.find((c) => /SELECT sku, es_venta_rapida/.test(String(c[0])));
    expect(String(busqueda![0])).toMatch(/id <> \$4/);
    expect(busqueda![1][3]).toBe(ID);
  });

  it('el gemelo se busca con el nombre NUEVO, no con el viejo', async () => {
    /* Si se renombra y se pone clave de un golpe, el choque es contra el nombre
     * que va a quedar. Buscar con el viejo dejaría pasar el duplicado. */
    monta();
    await asignarClaveSat(EMPRESA, ID, { claveSat: CLAVE_BUENA, nombre: 'Tornillo  de   acero' });
    const busqueda = consulta.mock.calls.find((c) => /SELECT sku, es_venta_rapida/.test(String(c[0])));
    expect(busqueda![1][2]).toBe('TORNILLO DE ACERO');
  });
});

describe('lo que no deja pasar', () => {
  it('la clave genérica, que es justo la que se viene a quitar', async () => {
    monta();
    await expect(asignarClaveSat(EMPRESA, ID, { claveSat: CLAVE_SAT_GENERICA }))
      .rejects.toThrow(/justamente la clave que hay que cambiar/);
    expect(actualizar).not.toHaveBeenCalled();
  });

  it('una clave que no es de ocho dígitos', async () => {
    monta();
    await expect(asignarClaveSat(EMPRESA, ID, { claveSat: '3116' }))
      .rejects.toThrow(/ocho digitos/);
  });

  it('una clave con letras', async () => {
    monta();
    await expect(asignarClaveSat(EMPRESA, ID, { claveSat: '3116A509' }))
      .rejects.toThrow(/ocho digitos/);
  });

  it('un producto que no es de esta empresa', async () => {
    monta({ act: null });
    await expect(asignarClaveSat(EMPRESA, ID, { claveSat: CLAVE_BUENA }))
      .rejects.toThrow(/no existe en esta empresa/);
  });

  it('un producto del catálogo normal: ésa no es esta pantalla', async () => {
    monta({ act: producto({ es_venta_rapida: false, sku: 'P-9' }) });
    await expect(asignarClaveSat(EMPRESA, ID, { claveSat: CLAVE_BUENA }))
      .rejects.toThrow(/P-9 no es una venta rapida/);
  });

  it('una descripción más larga de lo que cabe', async () => {
    monta();
    await expect(asignarClaveSat(EMPRESA, ID, { claveSat: CLAVE_BUENA, nombre: 'x'.repeat(256) }))
      .rejects.toThrow(/255/);
  });
});

describe('la lista', () => {
  beforeEach(() => {
    consulta.mockReset();
    consulta.mockResolvedValue({ rows: [], rowCount: 0 });
  });

  it('marca pendiente lo que trae la clave genérica', async () => {
    await listarVentasRapidas(EMPRESA);
    const sql = String(consulta.mock.calls[0][0]);
    expect(sql).toMatch(/\(p\.clave_sat = \$3\) AS pendiente/);
    expect(consulta.mock.calls[0][1][2]).toBe(CLAVE_SAT_GENERICA);
  });

  it('cuenta aparte lo FACTURADO y lo TIMBRADO, que no es lo mismo', async () => {
    /* Timbrado no se arregla: el renglón del CFDI guarda su propia clave. */
    await listarVentasRapidas(EMPRESA);
    const sql = String(consulta.mock.calls[0][0]);
    expect(sql).toMatch(/AS facturado/);
    expect(sql).toMatch(/i\.cfdi_uuid IS NOT NULL/);
    expect(sql).toMatch(/AS timbrado/);
  });

  it('las pendientes van primero', async () => {
    await listarVentasRapidas(EMPRESA);
    expect(String(consulta.mock.calls[0][0])).toMatch(/ORDER BY \(p\.clave_sat = \$3\) DESC/);
  });

  it('se puede pedir sólo las pendientes', async () => {
    await listarVentasRapidas(EMPRESA, 100, true);
    expect(String(consulta.mock.calls[0][0])).toMatch(/AND p\.clave_sat = \$3\s*\n?\s*ORDER BY/);
  });

  it('el tope no se puede volar', async () => {
    await listarVentasRapidas(EMPRESA, 99999);
    expect(consulta.mock.calls[0][1][1]).toBe(500);
  });
});
