/**
 * `requireAnyCapability` — pasar con CUALQUIERA de varias capacidades.
 *
 * POR QUÉ SE PRUEBA DE VERDAD Y NO SÓLO LEYENDO EL ARCHIVO
 * `limites-permiso.test.ts` vigila DÓNDE está puesta la puerta. Esto vigila
 * que la puerta ABRA Y CIERRE: que un usuario con una sola de las dos llaves
 * entre, y que uno sin ninguna reciba 403 y no un 500 ni, peor, un `next()`.
 *
 * Un guardia que se equivoca al permitir no rompe ninguna pantalla: deja
 * pasar, y eso no se ve nunca.
 */
jest.mock('../../config/database', () => ({ query: jest.fn() }));

import { query } from '../../config/database';
import { requireAnyCapability } from '../../middleware/authentication';

const consulta = query as unknown as jest.Mock;

const LLAVES = ['inventory:adjust', 'producto:manage'];

/** Lo que `getEffectiveCapabilities` le pregunta a la base para un USER. */
function baseResponde(workGroup: string | null, otorgadas: string[]) {
  consulta.mockReset();
  consulta.mockResolvedValue({
    rows: otorgadas.length
      ? otorgadas.map((c) => ({ capability: c, work_group: workGroup }))
      : [{ capability: null, work_group: workGroup }],
  });
}

function peticion(role: string) {
  return { user: { userId: 'u-1', role, email: 'quien@sea.local' } } as any;
}

function respuesta() {
  const r: any = { code: 0, cuerpo: null as any };
  r.status = (c: number) => { r.code = c; return r; };
  r.json = (b: any) => { r.cuerpo = b; return r; };
  return r;
}

async function correr(role: string) {
  const req = peticion(role);
  const res = respuesta();
  let paso = false;
  await requireAnyCapability(LLAVES)(req, res, () => { paso = true; });
  return { paso, code: res.code, cuerpo: res.cuerpo };
}

describe('requireAnyCapability deja pasar con una sola llave', () => {
  it('USER del grupo VENTAS entra: trae producto:manage, aunque no ajuste inventario', () => {
    baseResponde('VENTAS', []);
    return correr('USER').then((r) => {
      expect(r.paso).toBe(true);
      expect(r.code).toBe(0);
    });
  });

  it('USER del grupo ALMACEN entra por la otra llave', async () => {
    baseResponde('ALMACEN', []);
    const r = await correr('USER');
    expect(r.paso).toBe(true);
  });

  it('USER sin grupo pero con el otorgamiento individual entra', async () => {
    baseResponde(null, ['producto:manage']);
    const r = await correr('USER');
    expect(r.paso).toBe(true);
  });

  it('ADMIN entra sin tocar la base', async () => {
    consulta.mockReset();
    const r = await correr('ADMIN');
    expect(r.paso).toBe(true);
    expect(consulta).not.toHaveBeenCalled();
  });
});

describe('y cierra cuando no hay ninguna', () => {
  it('USER pelado recibe 403, no pasa', async () => {
    baseResponde(null, []);
    const r = await correr('USER');
    expect(r.paso).toBe(false);
    expect(r.code).toBe(403);
    expect(r.cuerpo.success).toBe(false);
  });

  it('el mensaje nombra las dos llaves y dice a quién pedirlas', async () => {
    /* «No tienes permiso» a secas deja al usuario sin saber qué hacer, y a
     * quien lo atiende sin saber qué otorgar. */
    baseResponde(null, []);
    const r = await correr('USER');
    expect(r.cuerpo.message).toContain('inventory:adjust');
    expect(r.cuerpo.message).toContain('producto:manage');
    expect(r.cuerpo.message).toContain('administrador');
  });

  it('un grupo que no tiene ninguna de las dos no entra', async () => {
    /* TESORERIA paga y mantiene proveedores; no toca el catálogo. */
    baseResponde('TESORERIA', []);
    const r = await correr('USER');
    expect(r.paso).toBe(false);
    expect(r.code).toBe(403);
  });

  it('sin sesión es 401, no 403', async () => {
    const res = respuesta();
    let paso = false;
    await requireAnyCapability(LLAVES)({} as any, res as any, () => { paso = true; });
    expect(paso).toBe(false);
    expect(res.code).toBe(401);
  });
});
