/**
 * Las RUTAS del token de Banxico, montadas de verdad y pedidas por HTTP.
 *
 * POR QUÉ ADEMÁS DE `banxico-token.test.ts`
 * Aquélla prueba el servicio. Ésta prueba lo que el servicio no puede ver, y es
 * justo donde esto se rompería:
 *
 *   · que quien NO es administrador no pueda ni ver el estado ni escribir el
 *     token —es una credencial de la empresa, no una preferencia—;
 *   · que las rutas estén registradas ANTES de `GET /:moneda`: si quedaran
 *     después, «banxico» entraría como si fuera el nombre de una moneda;
 *   · que un token que Banxico RECHAZA no se escriba. Pisar con un token malo
 *     el que ya estaba sirviendo rompe el tipo de cambio de mañana, y el
 *     usuario no se enteraría hasta las 05:30.
 *
 * Express real en un puerto libre, pedido con fetch. Sin dependencias nuevas.
 */
jest.mock('../../config/database', () => ({
  query: jest.fn(),
  transaction: jest.fn(),
  transactionQuery: jest.fn(),
}));

/* El guardia de sesión se sustituye por uno que pone el rol que cada prueba
 * pide: lo que se prueba aquí es el permiso, no el login. */
let ROL = 'ADMIN';
jest.mock('../../middleware/authentication', () => ({
  authenticateToken: (req: any, _res: any, next: any) => {
    req.user = { userId: 'u-1', role: ROL, email: 'quien@sea.local', companyId: 'c-1' };
    next();
  },
  authorize: () => (_req: any, _res: any, next: any) => next(),
}));

process.env.SAT_VAULT_KEY = 'llave-de-prueba-con-mas-de-32-caracteres-para-la-boveda';

import express from 'express';
import type { Server } from 'http';
import { query } from '../../config/database';
import { errorHandler } from '../../middleware/errorHandler';
import rutas from './exchange-rate.routes';
import { olvidarTokenBanxico } from './banxico-token.service';

const consulta = query as unknown as jest.Mock;
const TOKEN = 'token-del-sie-de-banxico-0001';

let servidor: Server;
let base = '';
const fetchOriginal = global.fetch;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/exchange-rates', rutas);
  app.use(errorHandler);
  await new Promise<void>((listo) => { servidor = app.listen(0, '127.0.0.1', () => listo()); });
  base = `http://127.0.0.1:${(servidor.address() as any).port}`;
});

afterAll(() => new Promise<void>((listo) => servidor.close(() => listo())));

beforeEach(() => {
  ROL = 'ADMIN';
  consulta.mockReset();
  consulta.mockResolvedValue({ rows: [] });
  olvidarTokenBanxico();
  delete process.env.BANXICO_TOKEN;
  global.fetch = fetchOriginal;
});
afterEach(() => { global.fetch = fetchOriginal; });

/** Banxico contestando que el token sirve (o que no). */
const banxicoDice = (bien: boolean) => {
  const real = fetchOriginal;
  global.fetch = jest.fn((url: any, opc?: any) => {
    if (String(url).includes('banxico.org.mx')) {
      return Promise.resolve(bien
        ? {
          ok: true, status: 200,
          json: async () => ({ bmx: { series: [{ datos: [{ fecha: '05/12/2026', dato: '17.1234' }] }] } }),
        } as any
        : { ok: false, status: 401, json: async () => ({}) } as any);
    }
    return real(url, opc);   // las peticiones de la propia prueba pasan derecho
  }) as any;
};

describe('sólo un administrador toca el token', () => {
  for (const rol of ['USER', 'CONTADOR', 'VIEWER']) {
    it(`a un ${rol} no se le dice ni si hay token`, async () => {
      ROL = rol;
      const r = await fetch(`${base}/exchange-rates/banxico/estado`);
      expect(r.status).not.toBe(200);
      expect(await r.text()).not.toContain('"hay"');
    });

    it(`un ${rol} no puede escribirlo: no se toca la base`, async () => {
      ROL = rol;
      banxicoDice(true);
      const r = await fetch(`${base}/exchange-rates/banxico/token`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: TOKEN }),
      });
      expect(r.status).not.toBe(200);
      expect(consulta).not.toHaveBeenCalled();
    });
  }

  it('un SUPER_ADMIN sí', async () => {
    ROL = 'SUPER_ADMIN';
    const r = await fetch(`${base}/exchange-rates/banxico/estado`);
    expect(r.status).toBe(200);
  });
});

describe('GET /banxico/estado', () => {
  it('contesta en su dirección, no como si «banxico» fuera una moneda', async () => {
    const r = await fetch(`${base}/exchange-rates/banxico/estado`);
    expect(r.status).toBe(200);
    const j: any = await r.json();
    /* Si `/:moneda` se lo hubiera comido, la respuesta traería un tipo de
     * cambio o un error de «moneda no soportada», no este objeto. */
    expect(Object.keys(j).sort()).toEqual(
      ['actualizado', 'bovedaLista', 'cola', 'hay', 'origen'],
    );
  });

  it('nunca devuelve el token, ni cifrado', async () => {
    process.env.BANXICO_TOKEN = TOKEN;
    const r = await fetch(`${base}/exchange-rates/banxico/estado`);
    expect(await r.text()).not.toContain(TOKEN);
  });
});

describe('PUT /banxico/token', () => {
  it('guarda el token que Banxico acepta', async () => {
    banxicoDice(true);
    const r = await fetch(`${base}/exchange-rates/banxico/token`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: TOKEN }),
    });
    expect(r.status).toBe(200);
    const j: any = await r.json();
    expect(j.ok).toBe(true);

    const escritura = consulta.mock.calls.find((c) => String(c[0]).includes('banxico_config'));
    expect(escritura).toBeTruthy();
    expect(String(escritura![1][0])).not.toContain(TOKEN);   // cifrado
  });

  it('un token que Banxico RECHAZA no se escribe: 400 y la base intacta', async () => {
    banxicoDice(false);
    const r = await fetch(`${base}/exchange-rates/banxico/token`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'token-inventado' }),
    });
    expect(r.status).toBe(400);
    expect((await r.json() as any).mensaje).toMatch(/rechaz/i);
    expect(consulta).not.toHaveBeenCalled();
  });

  it('mandar vacío lo borra, y eso sí se escribe (sin preguntarle a Banxico)', async () => {
    global.fetch = jest.fn(() => { throw new Error('no se debe consultar a Banxico para borrar'); }) as any;
    const app = `${base}/exchange-rates/banxico/token`;
    /* La petición de la prueba necesita el fetch real; se pide con el original. */
    const r = await fetchOriginal(app, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: '' }),
    });
    expect(r.status).toBe(200);
    expect(consulta.mock.calls[0][1]).toEqual([null, null, 'u-1']);
  });
});
