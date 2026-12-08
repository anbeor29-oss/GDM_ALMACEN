/**
 * El token de Banxico guardado en la base.
 *
 * LO QUE SE VIGILA AQUÍ
 *   1. Que el token NUNCA salga. Ninguna función de consulta puede devolverlo:
 *      si se pudiera leer, guardarlo cifrado no serviría de nada.
 *   2. Que la BASE gane a la variable de entorno, y que la variable siga
 *      sirviendo cuando la base está vacía. Un despliegue que ya tenía
 *      `BANXICO_TOKEN` puesto no se puede enterar de este cambio.
 *   3. Que la base caída NO deje sin tipo de cambio. Si la tabla no existe
 *      todavía —despliegue a medias—, se cae a la variable de entorno en vez de
 *      reventar la consulta a Banxico.
 *   4. Que un token guardado que no se puede descifrar se DENUNCIE. Callarlo
 *      haría que el sistema se viera como si nunca lo hubieran capturado, y la
 *      persona lo teclearía una y otra vez sin entender por qué no entra.
 *   5. Que el cache de 30 s no retenga un token recién capturado.
 *   6. Que `probarTokenBanxico` distinga «Banxico lo rechazó» de «Banxico no
 *      contestó»: son dos consejos distintos para el usuario.
 */
jest.mock('../../config/database', () => ({
  query: jest.fn(),
  transaction: jest.fn(),
  transactionQuery: jest.fn(),
}));
jest.mock('../../middleware/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

/* La bóveda real, no una simulada: así se prueba el viaje completo
 * cifrar → guardar → leer → descifrar, que es donde de verdad se rompe. */
process.env.SAT_VAULT_KEY = 'llave-de-prueba-con-mas-de-32-caracteres-para-la-boveda';

import { query } from '../../config/database';
import logger from '../../middleware/logger';
import { cifrar } from '../sat-descarga/boveda';
import {
  estadoTokenBanxico, guardarTokenBanxico, olvidarTokenBanxico,
  probarTokenBanxico, tokenBanxico,
} from './banxico-token.service';

const consulta = query as unknown as jest.Mock;
const log = logger as unknown as { warn: jest.Mock; error: jest.Mock };

const EN_BASE = 'token-que-vive-en-la-base-0001';
const EN_ENTORNO = 'token-que-vive-en-el-entorno-02';
const USUARIO = 'u0000000-0000-4000-8000-000000000001';

/** La fila de `banxico_config` como la devolvería Postgres. */
const fila = (token: string | null, extra: any = {}) => ({
  token: token ? cifrar(token) : null,
  cola: token ? token.slice(-4) : null,
  updated_at: extra.updated_at ?? null,
});

beforeEach(() => {
  consulta.mockReset();
  log.warn.mockReset();
  log.error.mockReset();
  olvidarTokenBanxico();
  delete process.env.BANXICO_TOKEN;
  process.env.SAT_VAULT_KEY = 'llave-de-prueba-con-mas-de-32-caracteres-para-la-boveda';
});

describe('de dónde sale el token', () => {
  it('lo descifra de la base', async () => {
    consulta.mockResolvedValue({ rows: [fila(EN_BASE)] });
    expect(await tokenBanxico()).toBe(EN_BASE);
  });

  it('la base GANA a la variable de entorno (así se corrige sin tocar Render)', async () => {
    process.env.BANXICO_TOKEN = EN_ENTORNO;
    consulta.mockResolvedValue({ rows: [fila(EN_BASE)] });
    expect(await tokenBanxico()).toBe(EN_BASE);
  });

  it('usa la variable de entorno cuando la base está vacía', async () => {
    process.env.BANXICO_TOKEN = EN_ENTORNO;
    consulta.mockResolvedValue({ rows: [fila(null)] });
    expect(await tokenBanxico()).toBe(EN_ENTORNO);
  });

  it('le quita los espacios a la variable de entorno (se pega con saltos de línea)', async () => {
    process.env.BANXICO_TOKEN = `  ${EN_ENTORNO}\n`;
    consulta.mockResolvedValue({ rows: [] });
    expect(await tokenBanxico()).toBe(EN_ENTORNO);
  });

  it('devuelve null cuando no hay ninguno de los dos', async () => {
    consulta.mockResolvedValue({ rows: [] });
    expect(await tokenBanxico()).toBeNull();
  });
});

describe('la base caída no deja sin tipo de cambio', () => {
  it('si la tabla no existe, cae a la variable de entorno sin reventar', async () => {
    process.env.BANXICO_TOKEN = EN_ENTORNO;
    consulta.mockRejectedValue(new Error('relation "banxico_config" does not exist'));
    expect(await tokenBanxico()).toBe(EN_ENTORNO);
    expect(log.warn).toHaveBeenCalled();
  });

  it('si la tabla no existe y tampoco hay variable, devuelve null (no lanza)', async () => {
    consulta.mockRejectedValue(new Error('timeout'));
    await expect(tokenBanxico()).resolves.toBeNull();
  });
});

describe('un token que no se puede descifrar se denuncia', () => {
  it('avisa por el log cuando hay token guardado y falta SAT_VAULT_KEY', async () => {
    const guardado = fila(EN_BASE);
    delete process.env.SAT_VAULT_KEY;      // la bóveda deja de estar lista
    consulta.mockResolvedValue({ rows: [guardado] });

    expect(await tokenBanxico()).toBeNull();
    expect(log.error).toHaveBeenCalled();
    /* El aviso tiene que NOMBRAR la variable que falta: un «error al descifrar»
     * no le dice a nadie qué hacer. */
    expect(String(log.error.mock.calls[0][0])).toContain('SAT_VAULT_KEY');
  });
});

describe('el cache no retiene un token recién capturado', () => {
  it('no vuelve a consultar la base dentro de los 30 s', async () => {
    consulta.mockResolvedValue({ rows: [fila(EN_BASE)] });
    await tokenBanxico();
    await tokenBanxico();
    await tokenBanxico();
    expect(consulta).toHaveBeenCalledTimes(1);
  });

  it('guardar olvida lo recordado: el token nuevo entra en la siguiente corrida', async () => {
    consulta.mockResolvedValue({ rows: [fila(EN_BASE)] });
    expect(await tokenBanxico()).toBe(EN_BASE);

    consulta.mockReset();
    consulta.mockResolvedValue({ rows: [] });          // el INSERT
    await guardarTokenBanxico('token-nuevo-recien-capturado', USUARIO);

    consulta.mockReset();
    consulta.mockResolvedValue({ rows: [fila('token-nuevo-recien-capturado')] });
    expect(await tokenBanxico()).toBe('token-nuevo-recien-capturado');
  });
});

describe('la pantalla no puede ver el token', () => {
  it('el estado dice que hay, de dónde y los últimos 4 — y nada más', async () => {
    consulta.mockResolvedValue({
      rows: [fila(EN_BASE, { updated_at: new Date('2026-12-08T19:30:00Z') })],
    });
    const e = await estadoTokenBanxico();

    expect(e.hay).toBe(true);
    expect(e.origen).toBe('base');
    expect(e.cola).toBe(EN_BASE.slice(-4));
    expect(e.actualizado).toBe('2026-12-08T19:30:00.000Z');

    /* Lo importante: NINGÚN campo trae el token, ni el claro ni el cifrado. */
    const serializado = JSON.stringify(e);
    expect(serializado).not.toContain(EN_BASE);
    expect(serializado).not.toContain(cifrar(EN_BASE).slice(0, 20));
    expect(Object.keys(e).sort()).toEqual(
      ['actualizado', 'bovedaLista', 'cola', 'hay', 'origen'],
    );
  });

  it('del token del entorno tampoco: sólo sus últimos 4', async () => {
    process.env.BANXICO_TOKEN = EN_ENTORNO;
    consulta.mockResolvedValue({ rows: [fila(null)] });
    const e = await estadoTokenBanxico();

    expect(e).toMatchObject({ hay: true, origen: 'entorno', cola: EN_ENTORNO.slice(-4) });
    expect(JSON.stringify(e)).not.toContain(EN_ENTORNO);
  });

  it('dice que no hay cuando no hay, sin inventar origen', async () => {
    consulta.mockResolvedValue({ rows: [fila(null)] });
    expect(await estadoTokenBanxico()).toMatchObject({ hay: false, origen: null, cola: null });
  });

  it('si la tabla no existe, el estado responde igual (no tumba la pantalla)', async () => {
    consulta.mockRejectedValue(new Error('relation "banxico_config" does not exist'));
    await expect(estadoTokenBanxico()).resolves.toMatchObject({ hay: false });
  });
});

describe('guardar', () => {
  it('escribe el token CIFRADO, nunca en claro', async () => {
    consulta.mockResolvedValue({ rows: [] });
    await guardarTokenBanxico(EN_BASE, USUARIO);

    const [sql, params] = consulta.mock.calls[0];
    expect(String(sql)).toContain('banxico_config');
    expect(params[0]).not.toBe(EN_BASE);
    expect(String(params[0])).not.toContain(EN_BASE);
    expect(params[1]).toBe(EN_BASE.slice(-4));   // la cola sí va en claro: es para reconocerlo
    expect(params[2]).toBe(USUARIO);
  });

  it('mandar vacío lo BORRA (para volver a la variable de entorno)', async () => {
    consulta.mockResolvedValue({ rows: [] });
    await guardarTokenBanxico(null);
    expect(consulta.mock.calls[0][1]).toEqual([null, null, null]);
  });

  it('le quita los espacios antes de cifrarlo', async () => {
    consulta.mockResolvedValue({ rows: [] });
    await guardarTokenBanxico(`\t${EN_BASE}  `);
    expect(consulta.mock.calls[0][1][1]).toBe(EN_BASE.slice(-4));
  });

  it('se niega a guardar si falta SAT_VAULT_KEY, en vez de escribirlo en claro', async () => {
    delete process.env.SAT_VAULT_KEY;
    consulta.mockResolvedValue({ rows: [] });
    await expect(guardarTokenBanxico(EN_BASE, USUARIO)).rejects.toThrow('SAT_VAULT_KEY');
    expect(consulta).not.toHaveBeenCalled();
  });

  it('borrar sí se puede sin bóveda: no hay nada que cifrar', async () => {
    delete process.env.SAT_VAULT_KEY;
    consulta.mockResolvedValue({ rows: [] });
    await expect(guardarTokenBanxico(null)).resolves.toBeUndefined();
  });
});

describe('probar el token contra Banxico', () => {
  const original = global.fetch;
  afterEach(() => { global.fetch = original; });

  const responde = (init: any) => {
    global.fetch = jest.fn().mockResolvedValue(init) as any;
  };

  it('manda el token en el header Bmx-Token, no en la URL', async () => {
    responde({
      ok: true, status: 200,
      json: async () => ({ bmx: { series: [{ datos: [{ fecha: '05/12/2026', dato: '17.1234' }] }] } }),
    });
    await probarTokenBanxico(EN_BASE);

    const [url, opciones] = (global.fetch as jest.Mock).mock.calls[0];
    expect(String(url)).not.toContain(EN_BASE);     // un token en la URL queda en los logs
    expect(opciones.headers['Bmx-Token']).toBe(EN_BASE);
  });

  it('cuando funciona, enseña el FIX que trajo (prueba de vida, no un «ok» a secas)', async () => {
    responde({
      ok: true, status: 200,
      json: async () => ({ bmx: { series: [{ datos: [{ fecha: '05/12/2026', dato: '17.1234' }] }] } }),
    });
    const r = await probarTokenBanxico(EN_BASE);
    expect(r.ok).toBe(true);
    expect(r.mensaje).toContain('17.1234');
  });

  /* 400 incluido: con un token inventado, Banxico contesta 400 —comprobado
   * contra el servicio real—. Dejarlo como «HTTP 400» mandaba al usuario a
   * buscar un problema de red que no existe. */
  it('400, 401 y 403 se traducen a «lo rechazó», con qué revisar', async () => {
    for (const status of [400, 401, 403]) {
      responde({ ok: false, status, json: async () => ({}) });
      const r = await probarTokenBanxico('token-malo');
      expect(r.ok).toBe(false);
      expect(r.mensaje).toMatch(/rechaz/i);
    }
  });

  it('un 500 de Banxico no se confunde con un token malo', async () => {
    responde({ ok: false, status: 500, json: async () => ({}) });
    const r = await probarTokenBanxico(EN_BASE);
    expect(r.ok).toBe(false);
    expect(r.mensaje).toContain('500');
    expect(r.mensaje).not.toMatch(/rechaz/i);
  });

  it('una respuesta 200 pero sin datos tampoco pasa por buena', async () => {
    responde({ ok: true, status: 200, json: async () => ({ bmx: { series: [{ datos: [] }] } }) });
    expect((await probarTokenBanxico(EN_BASE)).ok).toBe(false);
  });

  it('si Banxico no contesta, dice que NO se guardó nada', async () => {
    const abortado = Object.assign(new Error('abortado'), { name: 'AbortError' });
    global.fetch = jest.fn().mockRejectedValue(abortado) as any;
    const r = await probarTokenBanxico(EN_BASE);
    expect(r.ok).toBe(false);
    expect(r.mensaje).toMatch(/no se guard/i);
  });

  it('un error de red se reporta tal cual, sin culpar al token', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('getaddrinfo ENOTFOUND')) as any;
    const r = await probarTokenBanxico(EN_BASE);
    expect(r.ok).toBe(false);
    expect(r.mensaje).toContain('ENOTFOUND');
  });
});

/* ──────────────────────────────────────────────────────────────────────────────
 * La regresión que desharia todo esto sin que nadie lo note
 *
 * Que alguien, en cualquier archivo, vuelva a escribir `process.env.BANXICO_TOKEN`.
 * El código compilaría, las pruebas de arriba seguirían verdes y el token
 * capturado en la pantalla NO entraría por ese camino: el usuario vería su
 * token guardado y, en la bitácora, «falta el token». Ya pasó en tres lugares
 * (el repaso de las 06:30, el tablero de conectores y el mensaje del INPC).
 *
 * La variable de entorno se lee en UN solo archivo: el resolvedor.
 * ────────────────────────────────────────────────────────────────────────────── */
describe('la variable de entorno se lee en un solo lugar', () => {
  const fs = require('fs');
  const path = require('path');
  const RAIZ = path.resolve(__dirname, '..', '..');
  const DUENO = path.join('modules', 'exchange-rates', 'banxico-token.service.ts');

  const archivosTs = (dir: string, acc: string[] = []): string[] => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const completo = path.join(dir, e.name);
      if (e.isDirectory()) archivosTs(completo, acc);
      else if (e.name.endsWith('.ts') && !e.name.endsWith('.test.ts')) acc.push(completo);
    }
    return acc;
  };

  it('ningún archivo de producción, salvo el resolvedor, lee process.env.BANXICO_TOKEN', () => {
    const culpables = archivosTs(RAIZ)
      .filter((f: string) => !path.relative(RAIZ, f).endsWith(DUENO))
      .filter((f: string) => fs.readFileSync(f, 'utf8').includes('process.env.BANXICO_TOKEN'))
      .map((f: string) => path.relative(RAIZ, f));

    expect(culpables).toEqual([]);
  });

  it('el resolvedor sí la lee: si no, la compatibilidad se habría perdido', () => {
    const texto = fs.readFileSync(path.join(RAIZ, DUENO), 'utf8');
    expect(texto).toContain('process.env.BANXICO_TOKEN');
  });
});
