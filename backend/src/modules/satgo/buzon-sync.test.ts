/**
 * LA CONEXIÓN ENTRE EL SAT Y EL ARCHIVO.
 *
 * Tres cosas que, si se rompen, no dan error: se pierde información en
 * silencio.
 *
 *  1. **Se pide todo lo que el proveedor da**, no seis meses. Lo que se
 *     descarta hoy por «viejo» no vuelve a estar disponible mañana.
 *  2. **Un fallo del portal no vacía la pantalla.** Sin e.firma o con el SAT
 *     caído, lo guardado sigue ahí.
 *  3. **`descargaExitosa:false` no es «no hay PDF».** Es el proveedor diciendo
 *     que él no pudo bajarlo; confundirlos hacía que nadie reintentara.
 */
jest.mock('./satgo.consultas.service', () => ({
  buzonNotificaciones: jest.fn(),
  comunicadoContenido: jest.fn(),
  notificacionContenido: jest.fn(),
  comunicadosConDocumento: jest.fn(),
}));
jest.mock('./buzon-archivo.service', () => ({
  guardarEntradas: jest.fn(),
  guardarDocumento: jest.fn(),
  documentoGuardado: jest.fn(),
  fichaDeEntrada: jest.fn(),
  listarGuardado: jest.fn(),
  resumenGuardado: jest.fn(),
  purgarAntiguos: jest.fn(),
  marcarLeido: jest.fn(),
  /* EL VALOR DE VERDAD, no uno copiado a mano.
   *
   * Aqui decia `RETENCION_MESES: 24`. Cuando el plazo real paso a 240 este 24
   * se quedo igual, y ninguna prueba se entero: las de este archivo seguian
   * midiendo contra un numero que ya no existia en ningun sitio. Un mock con
   * una constante copiada es una copia que envejece sola (ERRORES #152).
   *
   * Las funciones siguen siendo de mentira -es lo que se quiere mockear-,
   * pero la constante se trae de la casa. */
  RETENCION_MESES: jest.requireActual('./buzon-archivo.service').RETENCION_MESES,
}));

import * as vivo from './satgo.consultas.service';
import * as arch from './buzon-archivo.service';
import {
  sincronizar, buzonDesdeArchivo, documentoDeEntrada, notaDeDescarga, MESES_MAXIMO,
  bajarPendientes, sinTelemetria,
} from './buzon-sync.service';

const m = {
  buzon: vivo.buzonNotificaciones as unknown as jest.Mock,
  comunicado: vivo.comunicadoContenido as unknown as jest.Mock,
  notif: vivo.notificacionContenido as unknown as jest.Mock,
  guardar: arch.guardarEntradas as unknown as jest.Mock,
  guardarDoc: arch.guardarDocumento as unknown as jest.Mock,
  docGuardado: arch.documentoGuardado as unknown as jest.Mock,
  ficha: arch.fichaDeEntrada as unknown as jest.Mock,
  listar: arch.listarGuardado as unknown as jest.Mock,
  resumen: arch.resumenGuardado as unknown as jest.Mock,
  purgar: arch.purgarAntiguos as unknown as jest.Mock,
  leido: arch.marcarLeido as unknown as jest.Mock,
};

const VACIO = {
  comunicado: { total: 0, sinLeer: 0, conDocumento: 0, masAntiguo: null, masReciente: null },
  notificacion: { total: 0, sinLeer: 0, conDocumento: 0, masAntiguo: null, masReciente: null },
  requerimiento: { total: 0, sinLeer: 0, conDocumento: 0, masAntiguo: null, masReciente: null },
};

beforeEach(() => {
  for (const f of Object.values(m)) f.mockReset();
  (vivo as any).comunicadosConDocumento.mockReset();
  (vivo as any).comunicadosConDocumento.mockResolvedValue([]);
  m.guardar.mockResolvedValue({ nuevos: 0, actualizados: 0, total: 0 });
  m.purgar.mockResolvedValue(0);
  m.listar.mockResolvedValue([]);
  m.resumen.mockResolvedValue(VACIO);
  m.docGuardado.mockResolvedValue(null);
  /* `guardarDocumento` devuelve el texto que acaba de extraer y guardar, para
     que el llamador no vuelva a preguntarlo a la base. Un mock que contesta
     `undefined` donde el servicio devuelve un objeto no comprueba el código:
     lo hace reventar por una razón que en producción no existe. */
  m.guardarDoc.mockResolvedValue({ texto: null, origen: null });
  m.ficha.mockResolvedValue(null);
  m.leido.mockResolvedValue(undefined);
});

const respuesta = (extra: any = {}) => ({
  conectado: true, meses: 24, comunicados: [], notificaciones: [],
  requerimientos: [], avisos: [], ...extra,
});

/* ══════════════════════════════════════════════════════════════════════════
 * SE PIDE TODO
 * ════════════════════════════════════════════════════════════════════════ */
describe('se pide todo lo que el proveedor da', () => {
  /* ESTAS DOS CLAVABAN UN 24. Cuando el tope subio a 240 se cayeron, y con
     razon: estaban midiendo el numero, no la regla. La regla es «por omision
     se pide el tope» y «no se deja pedir mas del tope»; ninguna de las dos
     habla de 24. Atadas a la constante, sobreviven al proximo cambio. */
  it('por omision se pide el tope entero, no los 6 meses de la pantalla', async () => {
    m.buzon.mockResolvedValue(respuesta());
    await sincronizar('c1');

    expect(m.buzon).toHaveBeenCalledWith('c1', MESES_MAXIMO);
  });

  it('no deja pedir mas del tope: el portal corta la sesion', async () => {
    m.buzon.mockResolvedValue(respuesta());
    await sincronizar('c1', { meses: MESES_MAXIMO + 100 });

    expect(m.buzon).toHaveBeenCalledWith('c1', MESES_MAXIMO);
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * LO QUE SE GUARDA
 * ════════════════════════════════════════════════════════════════════════ */
describe('lo que trae el SAT se guarda', () => {
  it('las tres clases, cada una en la suya', async () => {
    m.buzon.mockResolvedValue(respuesta({
      comunicados: [{ id: 'C-1', asunto: 'Te invitamos a cumplir', fechaOrden: '2026-12-11', porOmision: true }],
      requerimientos: [{ clase: 'requerimiento', id: 'R-1', asunto: 'Requerimiento', fechaOrden: '2026-11-01', folio: 'F-1' }],
      notificaciones: [{ clase: 'notificacion', id: 'N-1', asunto: 'Acto', fechaOrden: '2026-10-01' }],
    }));
    await sincronizar('c1');

    const entradas = m.guardar.mock.calls[0][1];
    expect(entradas.map((e: any) => [e.clase, e.idSat])).toEqual([
      ['comunicado', 'C-1'], ['requerimiento', 'R-1'], ['notificacion', 'N-1'],
    ]);
  });

  it('respeta la clase que ya decidio la consulta en vivo', async () => {
    /* La regla de que un acto es requerimiento vive en un solo sitio. Si aqui
     * se volviera a decidir, dos reglas acabarian discrepando. */
    m.buzon.mockResolvedValue(respuesta({
      requerimientos: [{ clase: 'requerimiento', id: 'R-1', asunto: 'Cualquier cosa' }],
    }));
    await sincronizar('c1');

    expect(m.guardar.mock.calls[0][1][0].clase).toBe('requerimiento');
  });

  it('se guarda «por omision», que es el que conviene atender antes', async () => {
    m.buzon.mockResolvedValue(respuesta({
      comunicados: [{ id: 'C-1', porOmision: true }],
    }));
    await sincronizar('c1');

    expect(m.guardar.mock.calls[0][1][0].porOmision).toBe(true);
  });

  it('se guarda la fecha ORDENABLE, no la de pantalla', async () => {
    /* `fecha` viene como DD/MM/AAAA para la pantalla; `fechaOrden` es la ISO.
     * Guardar la de pantalla metería el día en el mes. */
    m.buzon.mockResolvedValue(respuesta({
      comunicados: [{ id: 'C-1', fecha: '11/12/2026', fechaOrden: '2026-12-11' }],
    }));
    await sincronizar('c1');

    expect(m.guardar.mock.calls[0][1][0].fecha).toBe('2026-12-11');
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * CUANDO EL PORTAL FALLA
 * ════════════════════════════════════════════════════════════════════════ */
describe('un fallo del portal no destruye lo guardado', () => {
  it('sin e.firma no se guarda NI SE PURGA nada', async () => {
    m.buzon.mockResolvedValue({ conectado: false, motivo: 'Sin e.firma vigente', meses: 24 });
    const r = await sincronizar('c1');

    expect(r.conectado).toBe(false);
    expect(r.motivo).toBe('Sin e.firma vigente');
    expect(m.guardar).not.toHaveBeenCalled();
    expect(m.purgar).not.toHaveBeenCalled();
  });

  it('la pantalla sigue leyendo del archivo aunque el SAT no conteste', async () => {
    m.resumen.mockResolvedValue({ ...VACIO, requerimiento: { ...VACIO.requerimiento, total: 3 } });
    m.listar.mockResolvedValue([
      { clase: 'requerimiento', id_sat: 'R-1', asunto: 'Requerimiento', fecha: '2026-11-01' },
    ]);
    const r = await buzonDesdeArchivo('c1');

    expect(r.requerimientos).toHaveLength(1);
    expect(m.buzon).not.toHaveBeenCalled();   // ni se le pregunta
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * LA PURGA
 * ════════════════════════════════════════════════════════════════════════ */
describe('la purga', () => {
  it('va DESPUES de guardar: al reves tiraria lo que acaba de llegar', async () => {
    const orden: string[] = [];
    m.guardar.mockImplementation(async () => { orden.push('guardar'); return { nuevos: 1, actualizados: 0, total: 1 }; });
    m.purgar.mockImplementation(async () => { orden.push('purgar'); return 0; });
    m.buzon.mockResolvedValue(respuesta({ comunicados: [{ id: 'C-1' }] }));

    await sincronizar('c1');
    expect(orden).toEqual(['guardar', 'purgar']);
  });

  it('solo de esta empresa: las demas no son asunto de quien abrio la pantalla', async () => {
    m.buzon.mockResolvedValue(respuesta());
    await sincronizar('c1');

    expect(m.purgar).toHaveBeenCalledWith({ companyId: 'c1', meses: arch.RETENCION_MESES });
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * EL DOCUMENTO — LO DE LA CAPTURA
 * ════════════════════════════════════════════════════════════════════════ */
describe('el documento', () => {
  it('si ya se bajo, no se vuelve a molestar al portal', async () => {
    m.docGuardado.mockResolvedValue({ base64: 'data:application/pdf;base64,AAA', nombre: 'Comunicado' });
    const r = await documentoDeEntrada('c1', 'comunicado', 'C-1');

    expect(r.desdeArchivo).toBe(true);
    expect(m.comunicado).not.toHaveBeenCalled();
  });

  it('con «forzar» se reintenta aunque haya copia', async () => {
    m.docGuardado.mockResolvedValue({ base64: 'data:...AAA', nombre: 'x' });
    m.comunicado.mockResolvedValue({ id: 'C-1', base64: 'data:...BBB', datos: {} });

    await documentoDeEntrada('c1', 'comunicado', 'C-1', { forzar: true });
    expect(m.comunicado).toHaveBeenCalled();
  });

  it('lo que se baja se guarda, para no volver a pedirlo', async () => {
    m.comunicado.mockResolvedValue({
      id: 'C-1', base64: 'data:application/pdf;base64,AAA',
      archivos: [{ nombre: 'Comunicado', base64: 'data:...' }], datos: {},
    });
    await documentoDeEntrada('c1', 'comunicado', 'C-1');

    expect(m.guardarDoc).toHaveBeenCalledWith('c1', 'comunicado', 'C-1',
      expect.objectContaining({ base64: 'data:application/pdf;base64,AAA' }));
  });

  it('un intento FALLIDO tambien se apunta, con lo que dijo el proveedor', async () => {
    /* Si no se apuntara, no habria forma de saber que ya se intentó tres veces
     * ni por qué falló. */
    m.comunicado.mockResolvedValue({ id: 'C-1', base64: null, datos: { descargaExitosa: 'false' } });
    await documentoDeEntrada('c1', 'comunicado', 'C-1');

    const arg = m.guardarDoc.mock.calls[0][3];
    expect(arg.base64).toBeNull();
    expect(arg.nota).toMatch(/no pudo bajar/i);
  });

  it('un requerimiento se lee por el endpoint de notificaciones', async () => {
    m.notif.mockResolvedValue({ id: 'R-1', base64: null, datos: {} });
    await documentoDeEntrada('c1', 'requerimiento', 'R-1');

    expect(m.notif).toHaveBeenCalledWith('c1', 'R-1');
    expect(m.comunicado).not.toHaveBeenCalled();
  });

  it('abrirlo con exito lo marca leido; fallar NO', async () => {
    m.comunicado.mockResolvedValue({ id: 'C-1', base64: 'data:...AAA', datos: {} });
    await documentoDeEntrada('c1', 'comunicado', 'C-1');
    expect(m.leido).toHaveBeenCalledWith('c1', 'comunicado', 'C-1');

    m.leido.mockClear();
    m.comunicado.mockResolvedValue({ id: 'C-2', base64: null, datos: { descargaExitosa: false } });
    await documentoDeEntrada('c1', 'comunicado', 'C-2');
    expect(m.leido).not.toHaveBeenCalled();
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * EL MENSAJE — LO QUE SE VEIA MAL EN LA CAPTURA
 * ════════════════════════════════════════════════════════════════════════ */
describe('que se dice cuando no vino el documento', () => {
  it('«descargaExitosa:false» se dice como lo que es: fallo el PROVEEDOR', async () => {
    /* La pantalla decia «el SAT mandó los datos pero no el PDF». Eso es una
     * conclusión, y era la equivocada: el campo venia en los datos crudos y
     * nadie lo miraba. Cuando es false, reintentar suele funcionar. */
    const n = notaDeDescarga({ base64: null, datos: { descargaExitosa: false } });

    expect(n).toMatch(/proveedor no pudo bajar/i);
    expect(n).toMatch(/reintentar/i);
  });

  it('lo lee tambien en mayuscula y como texto, que es como lo manda el proveedor', () => {
    for (const d of [{ DescargaExitosa: false }, { descargaExitosa: 'false' }, { descarga_exitosa: 0 }]) {
      expect(notaDeDescarga({ base64: null, datos: d })).toMatch(/proveedor no pudo bajar/i);
    }
  });

  /* Antes esta prueba pasaba `texto: 'Texto del comunicado'` y esperaba «sin PDF
     adjunto». Estaba verde validando algo IMPOSIBLE: el contrato de SatGo no
     tiene campo de cuerpo de texto para el buzon -comprobado el 17/12/2026
     sobre las 42 rutas-, asi que ese `texto` no llega nunca. La intencion si
     valia, y es la que se conserva: si la descarga fue BIEN y aun asi no hay
     PDF, el que no mando nada fue el SAT, y no se culpa al proveedor ni se
     ofrece un reintento que no va a cambiar nada. */
  it('cuando la descarga SI fue bien y aun asi no hay PDF, no culpa al proveedor', async () => {
    const n = notaDeDescarga({ base64: null, datos: { descargaExitosa: true } });
    expect(n).not.toMatch(/reintentar/i);
    expect(n).toMatch(/El SAT no devolvi[óo] documento/i);
    expect(n).not.toMatch(/proveedor/i);
  });

  it('con documento no hay nada que explicar', () => {
    expect(notaDeDescarga({ base64: 'data:...AAA', datos: {} })).toBeNull();
  });

  it('si el proveedor manda un mensaje de error, se repite tal cual', () => {
    const n = notaDeDescarga({ base64: null, datos: { descargaExitosa: false, mensaje: 'Servicio no disponible' } });
    expect(n).toContain('Servicio no disponible');
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * LA PANTALLA
 * ════════════════════════════════════════════════════════════════════════ */
describe('lo que ve la pantalla', () => {
  it('la fecha sale en DD/MM/AAAA, y la ordenable aparte', async () => {
    m.listar.mockResolvedValue([{ clase: 'comunicado', id_sat: 'C-1', fecha: '2026-12-11' }]);
    const r = await buzonDesdeArchivo('c1');

    expect(r.comunicados[0].fecha).toBe('11/12/2026');
    expect(r.comunicados[0].fechaOrden).toBe('2026-12-11');
  });

  it('una fecha que llega como Date del driver no pierde el dia', async () => {
    /* El driver de Postgres devuelve Date para las columnas date. Pasarlo por
     * toISOString en una zona al oeste restaria un dia. */
    m.listar.mockResolvedValue([
      { clase: 'comunicado', id_sat: 'C-1', fecha: new Date(Date.UTC(2026, 11, 11)) },
    ]);
    const r = await buzonDesdeArchivo('c1');

    expect(r.comunicados[0].fecha).toBe('11/12/2026');
  });

  it('dice desde cuando lo tenemos, que es la prueba de que estaba', async () => {
    m.listar.mockResolvedValue([
      { clase: 'comunicado', id_sat: 'C-1', visto_primera: new Date(Date.UTC(2026, 11, 15)) },
    ]);
    const r = await buzonDesdeArchivo('c1');

    expect(r.comunicados[0].vistoDesde).toBe('15/12/2026');
  });

  it('la primera vez de una empresa se sincroniza, para no enseñar un buzon vacio', async () => {
    m.buzon.mockResolvedValue(respuesta());
    await buzonDesdeArchivo('c1', { sincronizarSiVacio: true });

    expect(m.buzon).toHaveBeenCalled();
  });

  it('con algo guardado NO se sincroniza sola: eso lo pide el boton', async () => {
    m.resumen.mockResolvedValue({ ...VACIO, comunicado: { ...VACIO.comunicado, total: 1 } });
    await buzonDesdeArchivo('c1', { sincronizarSiVacio: true });

    expect(m.buzon).not.toHaveBeenCalled();
  });

  it('dice cuanto se conserva, para que la pantalla no lo invente', async () => {
    expect((await buzonDesdeArchivo('c1')).retencionMeses).toBe(arch.RETENCION_MESES);
  });
});

describe('no se rompe lo que el Panel fiscal ya consumia', () => {
  it('siguen estando «conectado» y «avisos»', async () => {
    /* El contador de arriba suma `avisos`. Quitarlo lo pondria en cero sin que
     * nada avisara: ni un error, ni una prueba roja. */
    m.listar.mockResolvedValue([
      { clase: 'requerimiento', id_sat: 'R-1' },
      { clase: 'notificacion', id_sat: 'N-1' },
    ]);
    const r: any = await buzonDesdeArchivo('c1');

    expect(r.conectado).toBe(true);
    expect(r.avisos).toHaveLength(2);
    expect(r.avisos.map((a: any) => a.id)).toEqual(['R-1', 'N-1']);
  });

  it('«avisos» son requerimientos Y notificaciones, no una de las dos', async () => {
    m.listar.mockResolvedValue([{ clase: 'notificacion', id_sat: 'N-1' }]);
    const r: any = await buzonDesdeArchivo('c1');

    expect(r.avisos).toHaveLength(1);
    expect(r.requerimientos).toHaveLength(0);
  });
});

describe('el motivo lo dice el PROVEEDOR, no lo deduce la pantalla', () => {
  it('cuando viene «motivo» del campo errorDescarga, ese manda', async () => {
    /* `satgo-campos` lee `errorDescarga`/`errorDescargaPdf`, que es el unico
     * que sabe por que fallo. Lo de aqui es solo repetirlo. */
    const n = notaDeDescarga({ base64: null, motivo: 'El SAT respondió: Sesion expirada', datos: {} });
    expect(n).toBe('El SAT respondió: Sesion expirada');
  });

  it('sin «motivo» se cae al respaldo de descargaExitosa', async () => {
    const n = notaDeDescarga({ base64: null, datos: { descargaExitosa: false } });
    expect(n).toMatch(/proveedor no pudo bajar/i);
  });

  it('con documento no hay motivo, venga lo que venga', async () => {
    expect(notaDeDescarga({ base64: 'data:...AAA', motivo: 'algo' })).toBeNull();
  });
});

describe('la llamada cara se aprovecha entera', () => {
  it('al abrir un comunicado se guardan tambien los otros que vinieron', async () => {
    /* `comunicadosfiel` no sabe filtrar por id: pedir uno baja TODOS. Antes se
     * tiraban y a la siguiente se repetia la llamada para bajar lo mismo. */
    const otros = vivo as any;
    otros.comunicadosConDocumento.mockResolvedValue([
      { id: 'C-1', base64: 'data:...AAA', archivos: [{ nombre: 'Comunicado' }] },
      { id: 'C-2', base64: 'data:...BBB', archivos: [{ nombre: 'Comunicado' }] },
      { id: 'C-3', base64: null, archivos: [] },
    ]);
    m.comunicado.mockResolvedValue({ id: 'C-1', base64: 'data:...AAA', archivos: [], datos: {} });

    await documentoDeEntrada('c1', 'comunicado', 'C-1');
    await new Promise((r) => setImmediate(r));   // el guardado del resto va en segundo plano

    const ids = m.guardarDoc.mock.calls.map((c: any[]) => c[2]);
    expect(ids).toContain('C-2');          // el otro que si traia PDF
    expect(ids.filter((x: string) => x === 'C-1')).toHaveLength(1);  // el pedido, una sola vez
    expect(ids).not.toContain('C-3');      // sin PDF no hay nada que guardar
  });

  it('con una NOTIFICACION no se toca el lote de comunicados', async () => {
    m.notif.mockResolvedValue({ id: 'R-1', base64: null, datos: {} });
    await documentoDeEntrada('c1', 'requerimiento', 'R-1');
    await new Promise((r) => setImmediate(r));

    expect((vivo as any).comunicadosConDocumento).not.toHaveBeenCalled();
  });
});

/* ─────────────────────────────────────────────────────────────────────────────
 * EL CONTENIDO DE LOS COMUNICADOS
 *
 * Esto es lo que fallaba de verdad, y no daba ningun error: el repaso semanal
 * pedia `clase IN ('notificacion','requerimiento')`, asi que los comunicados
 * NUNCA bajaban su PDF. El usuario los pidio dos veces -«el contenido total de
 * los comunicados», «lo mismo el contenido de los comunicados»- y el sistema,
 * en silencio, no los traia. Peor: el listado pide `descargar:false`, que solo
 * devuelve el titulo, y el `descargaExitosa:false` resultante se leia como si
 * el SAT no hubiera mandado nada.
 * ────────────────────────────────────────────────────────────────────────── */
describe('el repaso semanal baja TAMBIEN los comunicados', () => {
  const bd = require('../../config/database');

  beforeEach(() => {
    jest.clearAllMocks();
    m.guardarDoc.mockResolvedValue({ texto: null, origen: null });
  });

  it('la consulta de pendientes NO deja fuera a los comunicados', async () => {
    const sql: string[] = [];
    jest.spyOn(bd, 'query').mockImplementation(async (q: any) => {
      sql.push(String(q));
      return { rows: [] };
    });
    (vivo.comunicadosConDocumento as jest.Mock).mockResolvedValue([]);

    await bajarPendientes('EMP');

    const texto = sql.join('\n');
    expect(texto).toMatch(/clase\s*=\s*'comunicado'/i);
  });

  it('baja el PDF de un comunicado pendiente y lo guarda', async () => {
    jest.spyOn(bd, 'query').mockImplementation(async (q: any) => {
      /* Sin notificaciones pendientes: se prueba que AUN ASI va a por los
         comunicados, que es justo donde estaba el agujero. */
      if (/clase\s*=\s*'comunicado'/i.test(String(q))) {
        return { rows: [{ id_sat: 'COM-1' }] };
      }
      return { rows: [] };
    });
    (vivo.comunicadosConDocumento as jest.Mock).mockResolvedValue([
      { id: 'COM-1', asunto: 'Invitacion', base64: 'JVBERi0x', motivo: null,
        enlace: 'https://sat.gob.mx/x', archivos: [{ nombre: 'Comunicado.pdf', base64: 'JVBERi0x' }] },
    ]);

    const r = await bajarPendientes('EMP');

    expect(vivo.comunicadosConDocumento).toHaveBeenCalledWith('EMP');
    expect(m.guardarDoc).toHaveBeenCalledWith('EMP', 'comunicado', 'COM-1',
      expect.objectContaining({ base64: 'JVBERi0x' }));
    expect(r.bajados).toBe(1);
  });

  it('si no falta ningun comunicado NO molesta al portal', async () => {
    jest.spyOn(bd, 'query').mockResolvedValue({ rows: [] } as any);
    (vivo.comunicadosConDocumento as jest.Mock).mockResolvedValue([]);

    await bajarPendientes('EMP');

    expect(vivo.comunicadosConDocumento).not.toHaveBeenCalled();
  });

  /* Que la rama de comunicados reviente no puede tirar lo ya bajado de las
     notificaciones, que es lo que obliga y corre plazo. */
  it('un fallo bajando comunicados no tumba la corrida', async () => {
    jest.spyOn(bd, 'query').mockImplementation(async (q: any) => (
      /clase\s*=\s*'comunicado'/i.test(String(q)) ? { rows: [{ id_sat: 'COM-1' }] } : { rows: [] }
    ));
    (vivo.comunicadosConDocumento as jest.Mock).mockRejectedValue(new Error('portal caido'));

    const r = await bajarPendientes('EMP');

    expect(r.avisos.join(' ')).toMatch(/comunicados/i);
    expect(r.bajados).toBe(0);
  });
});

/* ------------------------------------------------------------------ *
 * EL PLAZO DE GUARDA Y EL DE CONSULTA TIENEN QUE IR DEL BRAZO
 *
 * Son dos numeros en dos archivos distintos y nadie los ata. Si la purga
 * borra antes de lo que el repaso pide, cada lunes se vuelve a bajar lo que
 * se borro el lunes pasado: trabajo infinito, trafico contra el SAT -que es
 * justo lo que puede hacer que te bloquee- y un archivo que nunca crece.
 *
 * El dano no se ve: todo sale verde y el usuario solo nota que faltan
 * mensajes viejos, sin saber por que. Por eso se vigila aqui.
 * ------------------------------------------------------------------ */
describe('plazos de guarda y de consulta', () => {
  /* Se lee del modulo REAL, no del mock de arriba. Si algun dia alguien vuelve
     a clavar un numero en el mock, esta prueba seguira midiendo el de verdad
     y no se dejara enganar. */
  const RETENCION_REAL: number =
    jest.requireActual('./buzon-archivo.service').RETENCION_MESES;
  const PEDIDO_REAL: number =
    jest.requireActual('./buzon-sync.service').MESES_MAXIMO;
  /* El tercero en discordia: el recorte que hace la consulta misma. Vive en
     otro archivo, nunca se ejerce en las pruebas -buzonNotificaciones esta
     siempre mockeada- y si se queda corto recorta EN SILENCIO lo que el
     repaso pidio. Es el mismo fallo de arriba en otro sitio. */
  const TOPE_CONSULTA: number =
    jest.requireActual('./satgo.consultas.service').MESES_TOPE;

  it('la constante importada es la de verdad, no una copia del mock', () => {
    expect(arch.RETENCION_MESES).toBe(RETENCION_REAL);
    expect(MESES_MAXIMO).toBe(PEDIDO_REAL);
  });

  it('no se guarda MENOS de lo que se pide: la purga no puede comerse el repaso', () => {
    expect(RETENCION_REAL).toBeGreaterThanOrEqual(PEDIDO_REAL);
  });

  it('la consulta no recorta en silencio lo que el repaso pide', () => {
    expect(TOPE_CONSULTA).toBeGreaterThanOrEqual(PEDIDO_REAL);
  });

  it('se piden mas de dos anos: el buzon del SAT guarda desde 2014', () => {
    /* El usuario comparo portal contra pantalla el 17/12/2026: once mensajes
       contra dos, y los que faltaban eran de 2016 y 2022. Con 24 meses esto
       vuelve a pasar. */
    expect(PEDIDO_REAL).toBeGreaterThan(24);
    expect(RETENCION_REAL).toBeGreaterThan(24);
  });

  it('pero no es infinito: una fecha corrupta no se queda para siempre', () => {
    expect(RETENCION_REAL).toBeLessThan(1200);
  });
});

/* ------------------------------------------------------------------ *
 * LA TELEMETRIA NO SALE DEL BACKEND
 *
 * El usuario mando TRES capturas seguidas con «Leido: true» y «Descarga
 * Exitosa: false» pintados bajo el texto del comunicado. El filtro existia
 * -en la pantalla- y era correcto. Pero un filtro que vive en el navegador
 * depende de que el navegador tenga el codigo de hoy, y un bundle cacheado lo
 * anula entero.
 *
 * Asi que ademas se quita aqui, donde ningun cache alcanza. En la BASE siguen:
 * son la unica prueba de que se intento bajar el documento y de como fue.
 * ------------------------------------------------------------------ */
describe('la telemetria de descarga no se sirve', () => {
  it('quita los campos que cuentan COMO fue la descarga', () => {
    const limpio = sinTelemetria({
      esLeido: true, leido: false, descargaExitosa: false,
      fechaDescarga: '2026-12-18T02:46:14Z', errorDescarga: '',
      pdfDescargado: false, errorDescargaPdf: null,
    });
    expect(Object.keys(limpio)).toHaveLength(0);
  });

  it('pero NO toca lo que el SAT si dijo', () => {
    const limpio = sinTelemetria({
      folio: 'BTITCCPEADPF1126021416', autoridad: 'SAT',
      fechaComunicado: '15/dic/2026 17:48 hrs', esLeido: true,
    });
    expect(limpio).toEqual({
      folio: 'BTITCCPEADPF1126021416', autoridad: 'SAT',
      fechaComunicado: '15/dic/2026 17:48 hrs',
    });
  });

  it('aguanta lo que no es un objeto sin reventar', () => {
    expect(sinTelemetria(null)).toBeNull();
    expect(sinTelemetria(undefined)).toBeUndefined();
    expect(sinTelemetria('texto')).toBe('texto');
    expect(sinTelemetria([1, 2])).toEqual([1, 2]);
  });

  it('la fila que ve la pantalla ya viene limpia', async () => {
    (arch.listarGuardado as jest.Mock).mockResolvedValue([{
      clase: 'comunicado', id_sat: 'C1', asunto: 'Invitacion', fecha: '2026-11-19',
      leido: true, datos: { esLeido: true, descargaExitosa: false, folio: 'F-1' },
    }]);
    const r: any = await buzonDesdeArchivo('c1');
    const uno = r.comunicados[0];

    expect(uno.datos).toEqual({ folio: 'F-1' });
    expect(uno.datos).not.toHaveProperty('esLeido');
    expect(uno.datos).not.toHaveProperty('descargaExitosa');
    /* `leido` sigue existiendo como campo propio de la fila: ahi SI es util,
       porque la lista lo usa para marcar en negrita lo no leido. Lo que no
       puede es colarse entre los datos del aviso. */
    expect(uno.leido).toBe(true);
  });
});
