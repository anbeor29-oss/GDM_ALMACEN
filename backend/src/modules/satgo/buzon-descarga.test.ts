/**
 * BAJAR EL CONTENIDO, NO SÓLO EL TÍTULO.
 *
 * Hasta ahora el repaso semanal guardaba el encabezado de cada acto: quién lo
 * manda, cómo se llama y de qué día. Útil para saber QUE llegó algo, inútil
 * para saber QUÉ dice. Esto baja los PDF.
 *
 * Las cuatro cosas que, si se rompen, no dan error y se descubren el día que
 * hace falta el documento —que es el peor día para descubrirlo—:
 *
 *  1. **Son TRES documentos, no uno.** La notificación, el acto (qué te
 *     requieren) y el acuse (desde cuándo corre el plazo). La tabla tenía una
 *     sola columna y se quedaba con el primero.
 *  2. **El tope tiene que acotar la corrida.** Sin él, una empresa con el
 *     buzón lleno convierte el repaso de los lunes en una corrida de horas.
 *  3. **Lo ya bajado no se vuelve a pedir.** El portal cobra en tiempo y en
 *     cuota del proveedor.
 *  4. **«No vino el PDF» tiene que quedar escrito, con el motivo del
 *     proveedor.** Un `null` a secas no distingue «este acto no tiene PDF» de
 *     «falló y vale la pena volver el lunes».
 */
jest.mock('./satgo.consultas.service', () => ({
  buzonNotificaciones: jest.fn(),
  comunicadoContenido: jest.fn(),
  notificacionContenido: jest.fn(),
  comunicadosConDocumento: jest.fn(),
  notificacionesConDocumento: jest.fn(),
}));
jest.mock('./buzon-archivo.service', () => ({
  guardarEntradas: jest.fn(), guardarDocumento: jest.fn(), documentoGuardado: jest.fn(),
  listarGuardado: jest.fn(), resumenGuardado: jest.fn(), purgarAntiguos: jest.fn(),
  marcarLeido: jest.fn(), RETENCION_MESES: 24,
}));
jest.mock('../../config/database', () => ({ query: jest.fn() }));

import * as vivo from './satgo.consultas.service';
import * as arch from './buzon-archivo.service';
import { query } from '../../config/database';
import { bajarPendientes, TOPE_DESCARGA_CORRIDA } from './buzon-sync.service';

const traer = vivo.notificacionesConDocumento as unknown as jest.Mock;
const guardarDoc = arch.guardarDocumento as unknown as jest.Mock;
const q = query as unknown as jest.Mock;

/**
 * Un PDF de mentira, pero lo bastante largo: `esContenido` exige 100
 * caracteres para no confundir un contenido real con un resto de cadena.
 */
const PDF = Buffer.from(`%PDF-1.4 ${'cuerpo de prueba '.repeat(20)}`).toString('base64');

/**
 * Lo que de verdad queda guardado. `comoPdf` antepone el data-URI, que es lo
 * que la pantalla sabe abrir: comprobar contra el base64 pelado daria por
 * buena una cadena que el navegador no podria mostrar.
 */
const GUARDADO = `data:application/pdf;base64,${PDF}`;

/** Lo que la BD dice que falta por bajar. */
function faltan(ids: Array<[string, string]>) {
  /* SE RESPONDE SEGUN LA CONSULTA, como hace la base: la de notificaciones y
     la de comunicados son distintas y filtran por `clase`. Devolver las mismas
     filas a las dos hacia que un requerimiento pendiente contara ademas como
     comunicado pendiente, y el tope de la corrida salia mal. Un mock que no
     distingue lo que la base distingue no esta imitando a la base. */
  q.mockImplementation(async (sql: any) => {
    const esComunicado = /clase\s*=\s*'comunicado'/i.test(String(sql));
    const filas = ids
      .filter(([clase]) => (esComunicado ? clase === 'comunicado' : clase !== 'comunicado'))
      .map(([clase, id_sat]) => ({ clase, id_sat }));
    return { rows: filas };
  });
}

/** Una fila del proveedor con los documentos que se le indiquen. */
function fila(rowKey: string, docs: { notif?: boolean; acto?: boolean; acuse?: boolean } = {}) {
  const f: any = { rowKey, acto: `Acto ${rowKey}`, fecha: '01/12/2026' };
  if (docs.notif) { f.pdfContent = PDF; f.pdfFileName = `${rowKey}-notif.pdf`; }
  if (docs.acto) f.actoAdministrativoRow = { pdfContent: PDF, pdfFileName: `${rowKey}-acto.pdf` };
  if (docs.acuse) f.acuseRow = { pdfContent: PDF, pdfFileName: `${rowKey}-acuse.pdf` };
  return f;
}

beforeEach(() => {
  q.mockReset(); traer.mockReset(); guardarDoc.mockReset();
  guardarDoc.mockResolvedValue(undefined);
  traer.mockResolvedValue({ filas: [], paginas: 1, avisos: [] });
  /* El repaso tambien va a por los comunicados desde el 17/12/2026. Este
     archivo prueba las NOTIFICACIONES: el lote de comunicados se deja vacio
     para que no se cruce. Sin esto el mock devuelve undefined y revienta el
     bucle -ERRORES #152: cuando una funcion cambia, el mock es parte de su
     contrato, y no se blinda el codigo para tapar un mock incompleto-. */
  (vivo.comunicadosConDocumento as jest.Mock).mockReset();
  (vivo.comunicadosConDocumento as jest.Mock).mockResolvedValue([]);
});

describe('los TRES documentos se guardan, no solo el primero', () => {
  it('notificacion, acto y acuse acaban cada uno en su columna', async () => {
    faltan([['requerimiento', 'R1']]);
    traer.mockResolvedValue({
      filas: [fila('R1', { notif: true, acto: true, acuse: true })], paginas: 1, avisos: [],
    });

    const r = await bajarPendientes('empresa-1');

    expect(r.bajados).toBe(1);
    const doc = guardarDoc.mock.calls[0][3];
    /* El acto dice QUE te requieren y el acuse DESDE CUANDO corre el plazo.
     * Guardar solo la notificacion deja el requerimiento sin lo unico que
     * sirve para contestarlo a tiempo. */
    expect(doc.base64).toBe(GUARDADO);
    expect(doc.acto).toBe(GUARDADO);
    expect(doc.acuse).toBe(GUARDADO);
    expect(doc.actoNombre).toBe('R1-acto.pdf');
    expect(doc.acuseNombre).toBe('R1-acuse.pdf');
  });

  it('si solo viene el acto, el acto se guarda igual', async () => {
    faltan([['requerimiento', 'R1']]);
    traer.mockResolvedValue({ filas: [fila('R1', { acto: true })], paginas: 1, avisos: [] });

    const r = await bajarPendientes('empresa-1');

    /* Que no venga la notificacion no puede hacer que se tire el acto: cuenta
     * como bajado porque algo se consiguio. */
    expect(r.bajados).toBe(1);
    const doc = guardarDoc.mock.calls[0][3];
    expect(doc.acto).toBe(GUARDADO);
    expect(doc.base64).toBeNull();
  });

  it('se guarda bajo la CLASE que tiene en el archivo', async () => {
    faltan([['requerimiento', 'R1'], ['notificacion', 'N1']]);
    traer.mockResolvedValue({
      filas: [fila('R1', { notif: true }), fila('N1', { notif: true })], paginas: 1, avisos: [],
    });

    await bajarPendientes('empresa-1');

    /* La clave de `sat_buzon` es (empresa, clase, id). Guardar con la clase
     * equivocada no actualiza nada y el documento se pierde sin ruido. */
    const clases = guardarDoc.mock.calls.map((c: any[]) => c[1]);
    expect(clases).toEqual(['requerimiento', 'notificacion']);
  });
});

describe('no se molesta al portal sin necesidad', () => {
  it('sin pendientes NO se llama al SAT', async () => {
    faltan([]);

    const r = await bajarPendientes('empresa-1');

    /* Una consulta local barata ahorra una conversacion con e.firma cara. */
    expect(traer).not.toHaveBeenCalled();
    expect(r).toEqual({ bajados: 0, sinDocumento: 0, pendientes: 0, intentados: 0, avisos: [] });
  });

  it('solo se piden requerimientos y notificaciones, nunca comunicados', async () => {
    faltan([['requerimiento', 'R1']]);
    traer.mockResolvedValue({ filas: [fila('R1', { notif: true })], paginas: 1, avisos: [] });

    await bajarPendientes('empresa-1');

    /* Decision tomada: de los comunicados se guarda el enlace, no el PDF. Son
     * los mas numerosos y los que menos obligan; bajarlos seria la mayor parte
     * del peso a cambio de lo que menos importa. */
    const sql = String(q.mock.calls[0][0]);
    expect(sql).toMatch(/clase\s+IN\s*\(\s*'notificacion'\s*,\s*'requerimiento'\s*\)/i);
    expect(sql).not.toMatch(/'comunicado'/);
  });

  it('solo se piden los que NO tienen documento', async () => {
    faltan([['requerimiento', 'R1']]);
    traer.mockResolvedValue({ filas: [fila('R1', { notif: true })], paginas: 1, avisos: [] });

    await bajarPendientes('empresa-1');

    /* Sin este filtro cada lunes se volveria a bajar todo el historico: lento,
     * caro en cuota del proveedor y sin ganar nada. */
    expect(String(q.mock.calls[0][0])).toMatch(/documento\s+IS\s+NULL/i);
  });

  it('los pendientes se atienden del mas RECIENTE al mas viejo', async () => {
    faltan([['requerimiento', 'R1']]);
    traer.mockResolvedValue({ filas: [fila('R1', { notif: true })], paginas: 1, avisos: [] });

    await bajarPendientes('empresa-1');

    /* Cuando el tope corta la corrida, lo que se queda fuera tiene que ser lo
     * viejo. Un requerimiento recien llegado es el que tiene el plazo vivo. */
    expect(String(q.mock.calls[0][0])).toMatch(/ORDER BY fecha DESC/i);
  });
});

describe('el tope acota la corrida', () => {
  it('con el tope en 2 solo se intentan 2, aunque falten 5', async () => {
    faltan([['requerimiento', 'R1'], ['requerimiento', 'R2'], ['requerimiento', 'R3'],
      ['requerimiento', 'R4'], ['requerimiento', 'R5']]);
    traer.mockResolvedValue({
      filas: ['R1', 'R2', 'R3', 'R4', 'R5'].map((k) => fila(k, { notif: true })),
      paginas: 1, avisos: [],
    });

    const r = await bajarPendientes('empresa-1', { tope: 2 });

    expect(guardarDoc).toHaveBeenCalledTimes(2);
    expect(r.intentados).toBe(2);
    /* Y lo que queda se dice, para que la siguiente corrida —y quien lea el
     * log— sepa que esto todavia no termina. */
    expect(r.pendientes).toBe(3);
  });

  it('el tope por omision es el acordado, no un numero cualquiera', () => {
    expect(TOPE_DESCARGA_CORRIDA).toBe(40);
  });
});

describe('lo que el portal no mando no se cuenta como fallo', () => {
  it('un pendiente que no vino no se toca', async () => {
    faltan([['requerimiento', 'R1'], ['requerimiento', 'R2']]);
    traer.mockResolvedValue({ filas: [fila('R1', { notif: true })], paginas: 1, avisos: [] });

    const r = await bajarPendientes('empresa-1');

    /* R2 pudo quedarse en una pagina que no se alcanzo. Apuntarle un intento
     * fallido ensuciaria el historial con un fallo que nunca ocurrio. */
    expect(guardarDoc).toHaveBeenCalledTimes(1);
    expect(guardarDoc.mock.calls[0][2]).toBe('R1');
    expect(r.intentados).toBe(1);
  });

  it('los avisos de paginacion se devuelven, no se tragan', async () => {
    faltan([['requerimiento', 'R1']]);
    traer.mockResolvedValue({
      filas: [fila('R1', { notif: true })], paginas: 2,
      avisos: ['No se pudo pasar de la pagina 1 de 9'],
    });

    const r = await bajarPendientes('empresa-1');

    /* Si la lista venia incompleta, quien lea el resultado tiene que poder
     * saberlo: «0 pendientes» significa otra cosa muy distinta cuando media
     * lista no llego. */
    expect(r.avisos).toEqual(['No se pudo pasar de la pagina 1 de 9']);
  });
});

describe('cuando no viene el PDF, queda escrito por que', () => {
  it('se apunta el motivo que dio el proveedor', async () => {
    faltan([['requerimiento', 'R1']]);
    const sinPdf: any = fila('R1');
    sinPdf.errorDescargaPdf = 'El SAT no respondio a tiempo';
    traer.mockResolvedValue({ filas: [sinPdf], paginas: 1, avisos: [] });

    const r = await bajarPendientes('empresa-1');

    expect(r.bajados).toBe(0);
    expect(r.sinDocumento).toBe(1);
    /* Con las palabras del proveedor, no con una deduccion nuestra. */
    expect(guardarDoc.mock.calls[0][3].nota).toContain('El SAT no respondio a tiempo');
  });

  it('un acto sin PDF cuenta como intento, para que no se reintente en bucle', async () => {
    faltan([['requerimiento', 'R1']]);
    traer.mockResolvedValue({ filas: [fila('R1')], paginas: 1, avisos: [] });

    const r = await bajarPendientes('empresa-1');

    /* `guardarDocumento` sube `descarga_intentos` e `intento_ultimo_at` aunque
     * no haya documento: es lo que deja distinguir «nunca se intento» de «se
     * intento y no habia nada». */
    expect(guardarDoc).toHaveBeenCalledTimes(1);
    expect(r.intentados).toBe(1);
  });
});

describe('el enlace al portal se guarda', () => {
  it('cuando el acto trae enlace, se conserva', async () => {
    faltan([['requerimiento', 'R1']]);
    const con: any = fila('R1');
    con.enlace = 'https://buzon.sat.gob.mx/acto/R1';
    traer.mockResolvedValue({ filas: [con], paginas: 1, avisos: [] });

    await bajarPendientes('empresa-1');

    /* Es la unica salida cuando el proveedor contesta `descargaExitosa:false`
     * sin decir por que, que es lo que esta pasando hoy en produccion. */
    expect(guardarDoc.mock.calls[0][3].enlace).toBe('https://buzon.sat.gob.mx/acto/R1');
  });
});

describe('el enlace guardado LLEGA a la pantalla', () => {
  it('documentoGuardado lo devuelve junto a los archivos', async () => {
    /* El hueco que tenia esto: el enlace se guardaba en la base y no se
     * devolvia al leer. La pantalla sabe pintarlo —tiene el <a href>— pero le
     * llegaba undefined, asi que el unico recurso que queda cuando el
     * proveedor no pudo bajar el PDF era invisible JUSTO en el caso para el
     * que se guardo. Se vio con un comunicado real de cancelacion. */
    const sql = String(
      (jest.requireActual('fs') as typeof import('fs'))
        .readFileSync(require.resolve('./buzon-archivo.service.ts'), 'utf8'));

    /* La columna tiene que estar en el SELECT: sin ella `r.enlace` es
     * undefined y el resto del codigo no se entera de nada. */
    const select = sql.slice(sql.indexOf('documento_acuse_nombre'));
    expect(select.slice(0, 120)).toMatch(/enlace/);
  });
});
