/**
 * EL BUZÓN NO CABE EN UNA PÁGINA.
 *
 * `notificacionesfiel` responde con `totalPaginas` / `paginaActual` y hasta
 * ahora sólo se leía la primera. Con un buzón que cupiera en una página nadie
 * lo notaría; con uno que no, se perdían notificaciones en silencio — y una
 * notificación perdida es un plazo que corre sin que nadie lo sepa.
 *
 * Lo incómodo es que el contrato del proveedor NO publica cómo pedir la página
 * 2. Sólo ofrece `requestId`, descrito como «ID de sesión con el SAT». Estas
 * pruebas fijan las dos mitades de esa apuesta:
 *
 *   · lo que SÍ sabemos del contrato: `requestId` no va en la primera llamada
 *     («cuando es una petición nueva no debe ir») y sí en las siguientes;
 *   · lo que NO sabemos: que el portal avance de verdad. Por eso hay guardias,
 *     y por eso se prueban. Si el proveedor ignora `requestId` y devuelve la
 *     página 1 para siempre, esto tiene que PARAR y DECIRLO, no girar en falso
 *     ni guardar el mismo registro cien veces.
 */
jest.mock('axios');
jest.mock('./satgo.service', () => ({ accessToken: jest.fn().mockResolvedValue('jwt-de-prueba') }));
jest.mock('../sat-descarga/descarga.service', () => ({
  credencialUsable: jest.fn().mockResolvedValue({ rfc: 'AAA010101AAA', cer: 'x', key: 'y', pass: 'z' }),
}));
jest.mock('../../config/database', () => ({ query: jest.fn().mockResolvedValue({ rows: [] }) }));

import axios from 'axios';
import { notificacionesConDocumento } from './satgo.consultas.service';

const post = axios.post as unknown as jest.Mock;

/** Una respuesta del proveedor con N filas y la paginación que se le diga. */
function pagina(opts: {
  pagina: number; total: number; filas: string[]; requestId?: string;
}) {
  return {
    status: 200,
    data: {
      success: true,
      requestId: opts.requestId ?? `sesion-${opts.pagina}`,
      paginaActual: opts.pagina,
      totalPaginas: opts.total,
      totalRegistros: opts.total * 2,
      registrosPorPagina: 2,
      notificaciones: opts.filas.map((k) => ({ rowKey: k, acto: `Acto ${k}`, fecha: '01/12/2026' })),
    },
  };
}

/** Las notificaciones piden en dos bolsas (pendientes y notificadas). */
const vacia = { status: 200, data: { success: true, paginaActual: 1, totalPaginas: 1, notificaciones: [] } };

beforeEach(() => {
  post.mockReset();
});

/** Sólo las llamadas de una bolsa, para mirar sus parámetros en orden. */
function llamadasDe(tipo: 'pendientes' | 'notificadas') {
  return post.mock.calls
    .filter((c: any[]) => c[2]?.params?.tipoNotificacion === tipo)
    .map((c: any[]) => c[2].params);
}

describe('se leen TODAS las paginas, no solo la primera', () => {
  it('con 3 paginas trae las 3 y no se queda en la primera', async () => {
    post.mockImplementation(async (_u: string, _f: any, cfg: any) => {
      if (cfg.params.tipoNotificacion === 'notificadas') return vacia;
      const p = cfg.params.requestId ? (Number(String(cfg.params.requestId).split('-')[1]) + 1) : 1;
      return pagina({ pagina: p, total: 3, filas: [`n${p}a`, `n${p}b`], requestId: `sesion-${p}` });
    });

    const r = await notificacionesConDocumento('empresa-1');

    /* Seis filas: dos por cada una de las tres paginas. Si se leyera solo la
     * primera serian dos, y las otras cuatro notificaciones no existirian. */
    expect(r.filas).toHaveLength(6);
    expect(r.filas.map((f: any) => f.rowKey))
      .toEqual(['n1a', 'n1b', 'n2a', 'n2b', 'n3a', 'n3b']);
    expect(r.avisos).toEqual([]);
  });

  it('con una sola pagina NO se pide una segunda', async () => {
    post.mockImplementation(async (_u: string, _f: any, cfg: any) =>
      cfg.params.tipoNotificacion === 'pendientes'
        ? pagina({ pagina: 1, total: 1, filas: ['unica'] })
        : vacia);

    await notificacionesConDocumento('empresa-1');

    /* Una llamada por bolsa y ni una mas. Pedir de mas al portal del SAT con
     * e.firma no es gratis: es lento y gasta cuota del proveedor. */
    expect(llamadasDe('pendientes')).toHaveLength(1);
  });
});

describe('el requestId se manda como dice el contrato', () => {
  it('NO va en la primera llamada, y SI en las siguientes', async () => {
    post.mockImplementation(async (_u: string, _f: any, cfg: any) => {
      if (cfg.params.tipoNotificacion === 'notificadas') return vacia;
      const p = cfg.params.requestId ? 2 : 1;
      return pagina({ pagina: p, total: 2, filas: [`f${p}`], requestId: 'sesion-viva' });
    });

    await notificacionesConDocumento('empresa-1');
    const ps = llamadasDe('pendientes');

    /* «Cuando es una peticion nueva no debe ir»: mandarlo vacio abriria sesion
     * nueva cada vez y se leeria la pagina 1 para siempre. */
    expect(ps[0]).not.toHaveProperty('requestId');
    /* Y en la segunda SI, con el que devolvio el portal: es lo que continua la
     * sesion en vez de empezar otra. */
    expect(ps[1].requestId).toBe('sesion-viva');
  });
});

describe('si el portal NO avanza, se para y se dice', () => {
  it('devolver siempre la pagina 1 no provoca un bucle', async () => {
    /* El caso que de verdad da miedo: un proveedor que ignore `requestId`.
     * Sin guardia, esto no terminaria nunca. */
    post.mockImplementation(async (_u: string, _f: any, cfg: any) =>
      cfg.params.tipoNotificacion === 'pendientes'
        ? pagina({ pagina: 1, total: 9, filas: ['siempre-la-misma'] })
        : vacia);

    const r = await notificacionesConDocumento('empresa-1');

    /* Dos intentos: el primero no sabe que no avanzara, el segundo lo descubre.
     * Lo que NO puede pasar es que sean nueve, ni infinitos. */
    expect(llamadasDe('pendientes')).toHaveLength(2);
    expect(r.avisos).toHaveLength(1);
    expect(r.avisos[0]).toMatch(/misma p.gina/i);
  });

  it('el aviso dice en que pagina se quedo y cuantas habia', async () => {
    post.mockImplementation(async (_u: string, _f: any, cfg: any) =>
      cfg.params.tipoNotificacion === 'pendientes'
        ? pagina({ pagina: 1, total: 9, filas: ['x'] })
        : vacia);

    const r = await notificacionesConDocumento('empresa-1');

    /* Un aviso que no dice cuanto falta no sirve para decidir si hay que
     * volver a intentarlo ni para reclamarle al proveedor. */
    expect(r.avisos[0]).toContain('1');
    expect(r.avisos[0]).toContain('9');
  });

  it('una pagina vacia en medio tambien para, y avisa', async () => {
    post.mockImplementation(async (_u: string, _f: any, cfg: any) => {
      if (cfg.params.tipoNotificacion === 'notificadas') return vacia;
      return cfg.params.requestId
        ? pagina({ pagina: 2, total: 5, filas: [] })
        : pagina({ pagina: 1, total: 5, filas: ['a'] });
    });

    const r = await notificacionesConDocumento('empresa-1');

    expect(r.filas.map((f: any) => f.rowKey)).toEqual(['a']);
    expect(r.avisos[0]).toMatch(/vac/i);
  });
});

describe('el tope de paginas acota la corrida', () => {
  it('no se leen mas paginas que el tope, y se avisa de lo que falta', async () => {
    post.mockImplementation(async (_u: string, _f: any, cfg: any) => {
      if (cfg.params.tipoNotificacion === 'notificadas') return vacia;
      const p = cfg.params.requestId ? (Number(String(cfg.params.requestId).split('-')[1]) + 1) : 1;
      return pagina({ pagina: p, total: 99, filas: [`f${p}`], requestId: `sesion-${p}` });
    });

    const r = await notificacionesConDocumento('empresa-1', { maxPaginas: 3 });

    /* Un buzon enorme no puede convertir el repaso de los lunes en una corrida
     * eterna: se leen tres paginas y el resto queda para la semana siguiente. */
    expect(llamadasDe('pendientes')).toHaveLength(3);
    expect(r.filas).toHaveLength(3);
    expect(r.avisos[0]).toMatch(/siguiente repaso/i);
  });
});

describe('se piden los PDF, que es la diferencia con el listado', () => {
  it('descargarNotificaciones va en true', async () => {
    post.mockImplementation(async () => vacia);

    await notificacionesConDocumento('empresa-1');

    /* Sin esto la llamada devuelve metadata y el archivo se queda sin
     * contenido: exactamente el problema que esto viene a resolver. */
    for (const p of post.mock.calls.map((c: any[]) => c[2].params)) {
      expect(p.descargarNotificaciones).toBe(true);
    }
  });

  it('se piden las DOS bolsas: pendientes y notificadas', async () => {
    post.mockImplementation(async () => vacia);

    await notificacionesConDocumento('empresa-1');

    /* Las pendientes son las que todavia no surten efecto y las notificadas
     * las que ya; quedarse con una sola bolsa deja medio buzon fuera. */
    const tipos = post.mock.calls.map((c: any[]) => c[2].params.tipoNotificacion);
    expect(tipos).toContain('pendientes');
    expect(tipos).toContain('notificadas');
  });
});
