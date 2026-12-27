/**
 * EL BUZÓN GUARDADO.
 *
 * Lo que vigila esta suite son las tres reglas que, si se rompen, destruyen
 * información sin que nadie lo note hasta meses después:
 *
 *  1. **Leído no se desmarca.** El listado de «pendientes» del SAT trae todo
 *     como no leído; si cada sincronización pisara el campo, un requerimiento
 *     ya atendido volvería a aparecer como nuevo cada mañana.
 *  2. **Un documento descargado no se borra con un null.** El listado viene sin
 *     PDF a propósito; volver a sincronizar no puede tirar lo que costó bajar.
 *  3. **La purga mide por la fecha del ACTO**, no por cuándo se guardó. Si
 *     midiera por `visto_primera`, un requerimiento de hace tres años que se
 *     sincronizó ayer se quedaría otros dos años.
 */
jest.mock('../../config/database', () => ({
  query: jest.fn(),
  transaction: jest.fn(),
}));

import { query, transaction } from '../../config/database';
import {
  guardarEntradas, guardarDocumento, purgarAntiguos, listarGuardado,
  resumenGuardado, RETENCION_MESES, guardarTextoDePortal,
} from './buzon-archivo.service';
import { enMexico } from '../../utils/fecha-mx';

const q = query as unknown as jest.Mock;
const tx = transaction as unknown as jest.Mock;

/** Lo que el `transaction` escribió, en orden. */
function capturar(esNuevo = true) {
  const esc: Array<{ sql: string; params: any[] }> = [];
  tx.mockReset();
  tx.mockImplementation(async (fn: any) => fn({
    query: async (sql: string, params: any[] = []) => {
      esc.push({ sql: String(sql), params });
      return { rowCount: 1, rows: [{ es_nuevo: esNuevo }] };
    },
  }));
  return esc;
}

beforeEach(() => {
  q.mockReset();
  q.mockImplementation(() => Promise.resolve({ rows: [], rowCount: 0 }));
});

const entrada = (extra: any = {}) => ({
  clase: 'requerimiento' as const, idSat: 'R-1',
  asunto: 'Requerimiento de obligaciones', fecha: '2026-11-20',
  autoridad: 'ADMINISTRACION DESCONCENTRADA', folio: 'F-900', leido: false,
  ...extra,
});

/* ══════════════════════════════════════════════════════════════════════════
 * LO QUE NO SE PUEDE PISAR
 * ════════════════════════════════════════════════════════════════════════ */
describe('lo que ya estaba no se destruye al volver a sincronizar', () => {
  it('«leido» solo puede ir de false a true, nunca al reves', async () => {
    /* La bolsa de «pendientes» del SAT trae TODO como no leido. Si el UPDATE
     * pisara el campo, cada sincronizacion resucitaria lo ya atendido. */
    const esc = capturar();
    await guardarEntradas('c1', [entrada({ leido: false })]);

    const sql = esc[0].sql;
    expect(sql).toMatch(/leido\s*=\s*sat_buzon\.leido\s+OR\s+EXCLUDED\.leido/);
    expect(sql).not.toMatch(/leido\s*=\s*EXCLUDED\.leido\s*,/);
  });

  it('un campo que llega vacio no borra el que ya habia', async () => {
    const esc = capturar();
    await guardarEntradas('c1', [entrada({ asunto: null, autoridad: null })]);

    const sql = esc[0].sql;
    for (const campo of ['asunto', 'fecha', 'autoridad', 'folio', 'datos']) {
      expect(sql).toMatch(new RegExp(`${campo}\\s*=\\s*COALESCE\\(EXCLUDED\\.${campo}`));
    }
  });

  it('«por_omision» tampoco se apaga solo', async () => {
    const esc = capturar();
    await guardarEntradas('c1', [entrada({ porOmision: false })]);

    expect(esc[0].sql).toMatch(/por_omision\s*=\s*sat_buzon\.por_omision\s+OR\s+EXCLUDED/);
  });

  it('guardar el documento NO lo borra cuando viene vacio', async () => {
    /* Se llama tambien para apuntar un intento fallido; si el UPDATE no
     * protegiera el campo, un reintento fallido borraria el PDF bueno. */
    await guardarDocumento('c1', 'comunicado', 'C-1', { base64: null, nota: 'fallo' });

    const sql = String(q.mock.calls[0][0]);
    expect(sql).toMatch(/documento\s*=\s*COALESCE\(\$4, documento\)/);
    expect(sql).toMatch(/descargado_at\s*=\s*CASE WHEN \$4 IS NOT NULL/);
  });

  it('cada intento de descarga se cuenta, salga bien o mal', async () => {
    await guardarDocumento('c1', 'comunicado', 'C-1', { base64: null, nota: 'descargaExitosa=false' });

    expect(String(q.mock.calls[0][0])).toMatch(/descarga_intentos\s*=\s*descarga_intentos \+ 1/);
    expect(q.mock.calls[0][1]).toContain('descargaExitosa=false');
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * NO DUPLICAR
 * ════════════════════════════════════════════════════════════════════════ */
describe('sincronizar dos veces no duplica', () => {
  it('se inserta con ON CONFLICT sobre (empresa, clase, id del SAT)', async () => {
    const esc = capturar();
    await guardarEntradas('c1', [entrada()]);

    expect(esc[0].sql).toMatch(/ON CONFLICT \(company_id, clase, id_sat\) DO UPDATE/);
  });

  it('distingue lo nuevo de lo que ya estaba', async () => {
    capturar(true);
    expect(await guardarEntradas('c1', [entrada(), entrada({ idSat: 'R-2' })]))
      .toEqual({ nuevos: 2, actualizados: 0, total: 2 });

    capturar(false);
    expect(await guardarEntradas('c1', [entrada()]))
      .toEqual({ nuevos: 0, actualizados: 1, total: 1 });
  });

  it('una entrada sin id del SAT se descarta: no hay con que identificarla', async () => {
    const esc = capturar();
    const r = await guardarEntradas('c1', [entrada({ idSat: '' }), entrada({ idSat: '  ' })]);

    expect(esc).toHaveLength(0);
    expect(r.nuevos).toBe(0);
  });

  it('sin entradas no abre transaccion', async () => {
    const esc = capturar();
    expect(await guardarEntradas('c1', [])).toEqual({ nuevos: 0, actualizados: 0, total: 0 });
    expect(tx).not.toHaveBeenCalled();
    expect(esc).toHaveLength(0);
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * LAS FECHAS
 * ════════════════════════════════════════════════════════════════════════ */
describe('la fecha se guarda como fecha, venga como venga', () => {
  const fechaDe = (esc: any[]) => esc[0].params[4];

  it('ISO se guarda igual', async () => {
    const esc = capturar();
    await guardarEntradas('c1', [entrada({ fecha: '2026-11-20' })]);
    expect(fechaDe(esc)).toBe('2026-11-20');
  });

  it('DD/MM/AAAA del portal se convierte, no se guarda al reves', async () => {
    /* «11/12/2026» es 11 de diciembre. Leido como mes/dia seria el 12 de
     * noviembre, y un plazo de quince dias caeria en otra semana. */
    const esc = capturar();
    await guardarEntradas('c1', [entrada({ fecha: '11/12/2026' })]);
    expect(fechaDe(esc)).toBe('2026-12-11');
  });

  it('un timestamp con hora conserva el dia', async () => {
    const esc = capturar();
    await guardarEntradas('c1', [entrada({ fecha: '2026-12-11T21:42:00.000Z' })]);
    expect(fechaDe(esc)).toBe('2026-12-11');
  });

  it('sin fecha se guarda null, no la de hoy', async () => {
    const esc = capturar();
    await guardarEntradas('c1', [entrada({ fecha: null })]);
    expect(fechaDe(esc)).toBeNull();
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * LA PURGA
 * ════════════════════════════════════════════════════════════════════════ */
describe('se conserva el historial y solo despues se borra', () => {
  /* ESTE BLOQUE SE LLAMABA «se conservan dos anos». Eran dos, y ahora es todo
     el historial: el usuario comparo su portal contra la pantalla el
     17/12/2026 y le faltaban mensajes de 2016 y 2022. Ver ERRORES #160.

     Las dos pruebas de aqui clavaban un 24 a mano, asi que se cayeron al
     cambiar el plazo. No es que midieran mal la regla: es que median EL
     NUMERO en vez de la regla. La regla es «se purga por el plazo que diga la
     constante», y asi escrita sobrevive al proximo cambio. */
  it('purga por el plazo de la casa, sea cual sea', async () => {
    await purgarAntiguos();
    expect(q.mock.calls[0][1][0]).toBe(String(RETENCION_MESES));
  });

  it('el plazo cubre mas de dos anos: el buzon del SAT guarda desde 2014', () => {
    expect(RETENCION_MESES).toBeGreaterThan(24);
  });

  /* La fecha del acto y, si no trae, el dia en que se vio: el de Mexico (#210). */
  const EDAD = `COALESCE(fecha, (${enMexico('visto_primera')})::date)`;

  it('mide por la fecha del ACTO, no por cuando se guardo', async () => {
    /* Si midiera por `visto_primera`, un requerimiento de hace tres anos que se
     * sincronizo ayer se quedaria otros dos. */
    await purgarAntiguos();

    const sql = String(q.mock.calls[0][0]).replace(/\s+/g, ' ');
    expect(sql).toContain(`${EDAD} <`);
  });

  it('lo que no trae fecha se mide por cuando se vio por primera vez', async () => {
    await purgarAntiguos();
    expect(String(q.mock.calls[0][0])).toContain(EDAD);
  });

  it('se puede purgar una sola empresa sin tocar a las demas', async () => {
    await purgarAntiguos({ companyId: 'c1' });

    expect(String(q.mock.calls[0][0])).toMatch(/company_id=\$2/);
    expect(q.mock.calls[0][1]).toEqual([String(RETENCION_MESES), 'c1']);
  });

  it('devuelve cuantos borro', async () => {
    q.mockImplementation(() => Promise.resolve({ rows: [], rowCount: 7 }));
    expect(await purgarAntiguos()).toBe(7);
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * LEER LO GUARDADO
 * ════════════════════════════════════════════════════════════════════════ */
describe('el listado', () => {
  it('NO trae el documento: son cientos de kilobytes por renglon', async () => {
    await listarGuardado('c1');

    const sql = String(q.mock.calls[0][0]);
    expect(sql).toMatch(/\(documento IS NOT NULL\) AS tiene_documento/);
    expect(sql).not.toMatch(/SELECT[\s\S]*\bdocumento\b\s*,/);
  });

  it('lo mas reciente arriba, y lo que no tiene fecha al final', async () => {
    await listarGuardado('c1');
    expect(String(q.mock.calls[0][0])).toMatch(/ORDER BY fecha DESC NULLS LAST/);
  });

  it('filtra por clase cuando se pide', async () => {
    await listarGuardado('c1', { clase: 'requerimiento' });
    expect(q.mock.calls[0][1]).toEqual(['c1', 'requerimiento']);
  });

  it('el resumen devuelve las tres clases aunque no haya nada', async () => {
    const r = await resumenGuardado('c1');

    expect(Object.keys(r).sort()).toEqual(['comunicado', 'notificacion', 'requerimiento']);
    expect(r.requerimiento.total).toBe(0);
  });

  it('el resumen cuenta lo sin leer por separado', async () => {
    q.mockImplementation(() => Promise.resolve({ rows: [
      { clase: 'requerimiento', total: 5, sin_leer: 2, con_documento: 3,
        mas_antiguo: '2025-01-01', mas_reciente: '2026-12-01' },
    ] }));
    const r = await resumenGuardado('c1');

    expect(r.requerimiento).toMatchObject({ total: 5, sinLeer: 2, conDocumento: 3 });
    expect(r.comunicado.total).toBe(0);
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * EL TEXTO QUE SE PEGA DEL PORTAL DEL SAT.
 *
 * Existe porque el contrato de SatGo tiene un solo endpoint de comunicados y
 * ninguno de sus diez campos lleva el cuerpo: el SAT lo publica como HTML
 * dentro de su portal. No se puede traer; sí guardar.
 *
 * Y lo que se guarda no es cualquier cosa: es un texto que escribió una
 * PERSONA, no el SAT. De ahí las dos reglas de abajo.
 * ══════════════════════════════════════════════════════════════════════════ */
describe('guardar el texto pegado del portal', () => {
  it('lo guarda marcando de donde salio y quien lo puso', async () => {
    q.mockImplementation(() => Promise.resolve({ rows: [], rowCount: 1 }));
    const r = await guardarTextoDePortal('emp-1', 'comunicado', 'SAT-9', '  Hola SAT  ', 'usr-7');

    expect(r.guardado).toBe(true);
    const [sql, ps] = q.mock.calls[0];

    /* `portal` y no `pdf`: dentro de tres años hay que poder distinguir lo que
       certificó el SAT de lo que transcribió alguien. */
    expect(sql).toMatch(/texto_origen\s*=\s*'portal'/);
    expect(sql).toMatch(/texto_at\s*=\s*NOW\(\)/);
    expect(ps).toContain('usr-7');
    expect(ps).toContain('Hola SAT');        // recortado
  });

  /* GUARDAR UN VACIO ES PEOR QUE EL HUECO. Dejaría el registro afirmando que
     hay cuerpo -con fecha y firma de quien lo puso- cuando no hay nada. */
  it('un texto en blanco NO se guarda ni toca la base', async () => {
    q.mockImplementation(() => Promise.resolve({ rows: [], rowCount: 1 }));

    for (const vacio of ['', '   ', '\n\t  \n']) {
      const r = await guardarTextoDePortal('emp-1', 'comunicado', 'SAT-9', vacio, 'usr-7');
      expect(r.guardado).toBe(false);
    }
    expect(q).not.toHaveBeenCalled();
  });

  /* Si el UPDATE no tocó ninguna fila, el mensaje no está en el archivo. Decir
     «guardado» ahí perdería el texto sin que nadie se entere: la pantalla
     cerraría el cuadro y el usuario creería que ya lo tiene. */
  it('si el mensaje no esta en el archivo, lo dice en vez de fingir', async () => {
    q.mockImplementation(() => Promise.resolve({ rows: [], rowCount: 0 }));
    const r = await guardarTextoDePortal('emp-1', 'comunicado', 'NO-ESTA', 'texto');

    expect(r.guardado).toBe(false);
    expect(r.motivo).toMatch(/no está en el archivo/i);
  });

  it('el aislamiento por empresa va en el WHERE, no en la confianza', async () => {
    q.mockImplementation(() => Promise.resolve({ rows: [], rowCount: 1 }));
    await guardarTextoDePortal('emp-1', 'comunicado', 'SAT-9', 'texto');

    expect(q.mock.calls[0][0]).toMatch(/WHERE\s+company_id\s*=\s*\$1/);
    expect(q.mock.calls[0][1][0]).toBe('emp-1');
  });
});
