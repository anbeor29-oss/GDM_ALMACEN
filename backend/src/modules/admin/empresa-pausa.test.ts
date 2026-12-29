/**
 * PAUSAR UNA EMPRESA QUE SE FUE.
 *
 * Dos clases de prueba aquí, y la segunda es la que de verdad protege:
 *
 *   1. Las reglas de la pausa en sí.
 *   2. UNA PRUEBA-GUARDIÁN que lee los archivos de barrido y falla si alguno
 *      recorre empresas sin el filtro. Más de treinta consultas de este
 *      backend tocan `companies`; sin esto, dentro de seis meses alguien añade
 *      la trigésimo primera y una empresa pausada vuelve a recibir avisos del
 *      SAT. Una prueba sobre el TEXTO del SQL es la única forma de impedirlo
 *      (ERRORES #134).
 */
import * as fs from 'fs';
import * as path from 'path';

jest.mock('../../config/database', () => ({ query: jest.fn() }));

import { query } from '../../config/database';
import {
  OPERATIVA, MESES_CONSERVACION, pausarEmpresa, reanudarEmpresa,
  empresasPausadas, candidatasABaja,
} from './empresa-pausa.service';

const q = query as unknown as jest.Mock;
beforeEach(() => jest.clearAllMocks());

describe('el criterio de «esta empresa trabaja»', () => {
  it('exige las dos cosas: ni dada de baja ni en pausa', () => {
    const sql = OPERATIVA('c');
    expect(sql).toMatch(/c\.deleted_at IS NULL/);
    expect(sql).toMatch(/c\.pausada_at IS NULL/);
    expect(sql).toMatch(/\bAND\b/);
  });

  it('sirve con alias y sin alias', () => {
    expect(OPERATIVA('')).toBe('deleted_at IS NULL AND pausada_at IS NULL');
    expect(OPERATIVA('emp')).toContain('emp.pausada_at IS NULL');
  });
});

describe('pausar', () => {
  it('exige un motivo y no toca la base sin el', async () => {
    for (const m of ['', '  ', 'ok']) {
      await expect(pausarEmpresa('emp-1', m)).rejects.toThrow(/por qué|porque/i);
    }
    expect(q).not.toHaveBeenCalled();
  });

  it('guarda cuando, por que y quien', async () => {
    q.mockResolvedValue({ rowCount: 1, rows: [{ rfc: 'AAA010101AAA', business_name: 'X', pausada_at: new Date('2026-12-26T10:00:00') }] });
    const r = await pausarEmpresa('emp-1', 'Se cambio de despacho', 'admin-9');

    expect(r.ok).toBe(true);
    const [sql, ps] = q.mock.calls[0];
    expect(sql).toMatch(/pausada_at\s*=\s*NOW\(\)/);
    expect(ps).toContain('Se cambio de despacho');
    expect(ps).toContain('admin-9');
  });

  /* LA CONFUSIÓN CARA. `servicio_suspendido` es impago y lo quita el cobrador
     solo al entrar un pago (conciliar-cobro.service). Si la pausa usara ese
     campo, una conciliación automática reactivaría a un cliente que se fue. */
  it('NO toca servicio_suspendido: ese es el de impago y se quita solo', async () => {
    q.mockResolvedValue({ rowCount: 1, rows: [{ rfc: 'A', business_name: 'X', pausada_at: new Date() }] });
    await pausarEmpresa('emp-1', 'se fue', 'admin-9');
    expect(q.mock.calls[0][0]).not.toMatch(/servicio_suspendido/);
  });

  it('no pausa una que ya esta dada de baja', async () => {
    q.mockResolvedValueOnce({ rowCount: 0, rows: [] })
     .mockResolvedValueOnce({ rowCount: 1, rows: [{ rfc: 'A', pausada_at: null, deleted_at: new Date() }] });
    await expect(pausarEmpresa('emp-1', 'se fue')).rejects.toThrow(/ya está dada de baja/i);
  });

  it('si ya estaba en pausa lo dice, con desde cuando', async () => {
    q.mockResolvedValueOnce({ rowCount: 0, rows: [] })
     .mockResolvedValueOnce({ rowCount: 1, rows: [{ rfc: 'A', pausada_at: new Date('2026-03-15T12:00:00'), deleted_at: null }] });
    const r = await pausarEmpresa('emp-1', 'se fue');
    expect(r.ok).toBe(false);
    expect(r.motivo).toContain('15/03/2026');     // DD/MM/AAAA
  });
});

describe('reanudar', () => {
  it('limpia los tres campos, para que no quede rastro falso', async () => {
    q.mockResolvedValue({ rowCount: 1, rows: [{ rfc: 'A', business_name: 'X' }] });
    await reanudarEmpresa('emp-1');
    const sql = q.mock.calls[0][0];
    expect(sql).toMatch(/pausada_at\s*=\s*NULL/);
    expect(sql).toMatch(/pausada_motivo\s*=\s*NULL/);
    expect(sql).toMatch(/pausada_por\s*=\s*NULL/);
  });

  /* Una baja definitiva no se deshace desde aquí: si `deleted_at` ya está
     puesto, decir «reanudada» haría creer que la empresa volvió a operar. */
  it('no resucita una empresa dada de baja', async () => {
    q.mockResolvedValueOnce({ rowCount: 0, rows: [] })
     .mockResolvedValueOnce({ rowCount: 1, rows: [{ rfc: 'A', deleted_at: new Date() }] });
    await expect(reanudarEmpresa('emp-1')).rejects.toThrow(/baja definitiva/i);
  });
});

describe('el plazo de los dos anos', () => {
  it('son 24 meses', () => {
    expect(MESES_CONSERVACION).toBe(24);
  });

  it('marca cumplida solo al llegar al plazo, no antes', async () => {
    q.mockResolvedValue({ rows: [
      { id: '1', rfc: 'A', business_name: 'Recien', pausada_at: new Date(), pausada_motivo: 'x', meses: 23 },
      { id: '2', rfc: 'B', business_name: 'Justo',  pausada_at: new Date(), pausada_motivo: 'x', meses: 24 },
      { id: '3', rfc: 'C', business_name: 'Vieja',  pausada_at: new Date(), pausada_motivo: 'x', meses: 40 },
    ] });
    const r = await empresasPausadas();
    expect(r.map((e) => e.cumplida)).toEqual([false, true, true]);
  });

  /* ESTO NO BORRA, Y NO ES UN DESCUIDO. Una tarea que borre empresas enteras
     es lo mas peligroso que se puede poner en un sistema contable: una fecha
     mal puesta o una pausa por equivocacion pierde años de contabilidad. Y el
     SAT puede pedirla hasta cinco años despues (CFF 30). */
  it('las candidatas se AVISAN, no se borran', async () => {
    q.mockResolvedValue({ rows: [
      { id: '1', rfc: 'A', business_name: 'Vieja', pausada_at: new Date(), pausada_motivo: 'x', meses: 30 },
      { id: '2', rfc: 'B', business_name: 'Nueva', pausada_at: new Date(), pausada_motivo: 'x', meses: 3 },
    ] });
    const r = await candidatasABaja();

    expect(r.total).toBe(1);
    expect(r.empresas[0].rfc).toBe('A');
    expect(r.nota).toMatch(/NO se hace sola/i);

    /* Ninguna de las llamadas borra nada. */
    for (const [sql] of q.mock.calls) {
      expect(String(sql)).not.toMatch(/\bDELETE\b/i);
      expect(String(sql)).not.toMatch(/deleted_at\s*=\s*NOW/i);
    }
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * LA PRUEBA-GUARDIÁN
 *
 * Lee los archivos que barren empresas y exige que usen el filtro. Sin esto,
 * el trabajo de hoy se deshace solo: basta que alguien añada un barrido nuevo
 * —o toque uno de estos— sin acordarse, y una empresa pausada vuelve a recibir
 * correos y consultas al SAT.
 *
 * Mide el TEXTO del SQL porque es lo único que se puede medir aquí: la regla
 * no vive en un valor de retorno, vive en lo que la consulta pide.
 * ══════════════════════════════════════════════════════════════════════════ */
describe('ningun barrido de empresas se olvida del filtro', () => {
  const RAIZ = path.resolve(__dirname, '../..');

  /** Los que recorren TODAS las empresas para trabajar sobre ellas. */
  const BARRIDOS = [
    'jobs/buzon-cron.ts',
    'jobs/depreciacion-cron.ts',
    'modules/auditoria/auditoria.service.ts',
    'modules/inventory/inventory-reports.service.ts',
    'modules/pos/pos.service.ts',
    'modules/billing/facturacion-usuarios.service.ts',
  ];

  it.each(BARRIDOS)('%s usa OPERATIVA', (rel) => {
    const txt = fs.readFileSync(path.join(RAIZ, rel), 'utf8');

    /* Lo importa Y lo usa. Importarlo sin usarlo fue un fallo real en otra
       tanda: el import queda, la llamada se pierde en un refactor. */
    expect(txt).toMatch(/import .*OPERATIVA.* from .*empresa-pausa\.service/);
    expect(txt).toMatch(/\$\{OPERATIVA\(/);
  });

  /* Y que ninguno se quedara con el filtro viejo a medias: un
     `deleted_at IS NULL` suelto en un barrido es justo lo que OPERATIVA
     reemplaza, y verlo ahí significa que quedó una consulta sin convertir. */
  it('el cobro mensual no recorre empresas con el filtro viejo', () => {
    const txt = fs.readFileSync(path.join(RAIZ, 'modules/billing/facturacion-usuarios.service.ts'), 'utf8');
    expect(txt).not.toMatch(/WHERE c\.deleted_at IS NULL AND c\.is_active = TRUE/);
  });
});

/* Las empresas pausadas tampoco estorban en lo que ve el usuario: la lista de
 * «Empresas que administras», el selector, el cambio de empresa, el resumen del
 * despacho y el botón «Avanzar descargas del SAT» (29/12/2026). */
describe('una empresa pausada no aparece entre las vigentes del usuario', () => {
  const RAIZ = path.resolve(__dirname, '../..');
  const LISTAS = [
    'modules/auth/companies-de-usuario.service.ts',
    'modules/sat-descarga/descarga.routes.ts',
  ];

  it.each(LISTAS)('%s usa OPERATIVA', (rel) => {
    const txt = fs.readFileSync(path.join(RAIZ, rel), 'utf8');
    expect(txt).toMatch(/import .*OPERATIVA.* from .*empresa-pausa\.service/);
    expect(txt).toMatch(/\$\{OPERATIVA\(/);
  });

  it('ninguna consulta de las empresas del usuario se quedó con el filtro viejo', () => {
    const txt = fs.readFileSync(path.join(RAIZ, 'modules/auth/companies-de-usuario.service.ts'), 'utf8');
    const ini = txt.indexOf('export async function empresasDelUsuario');
    const fin = txt.indexOf('export async function asociarEmpresa');
    /* Entre la lista y el cambio de empresa, el único `deleted_at IS NULL` suelto
     * permitido es el de la consulta que explica POR QUÉ no se pudo cambiar (la
     * que busca justamente la pausada) y el de la empresa cabecera del despacho. */
    const tramo = txt.slice(ini, fin);
    const sueltos = tramo.match(/c\.deleted_at IS NULL(?! AND c\.pausada_at IS NOT NULL)/g) || [];
    expect(sueltos).toHaveLength(1);
  });
});

describe('el login distingue pausa de impago', () => {
  const AUTH = path.resolve(__dirname, '../auth/auth.service.ts');

  it('BLOQUEA por pausa, y ANTES que por impago', () => {
    const txt = fs.readFileSync(AUTH, 'utf8');

    /* Se mide el `if` QUE DECIDE, no la mención de la columna. Buscar
       «pausada_at» a secas daba un verde falso: el SELECT la nombra aunque el
       bloqueo esté desactivado, y un sabotaje que cambiaba el `if` por
       `if (false)` no tumbaba nada. Lo destapó la tanda K (ERRORES #131: si el
       sabotaje no tumba nada, la prueba está mal). */
    const iPausa = txt.indexOf('if (cr.rows[0]?.pausada_at)');
    const iImpago = txt.indexOf('if (cr.rows[0]?.servicio_suspendido)');

    expect(iPausa).toBeGreaterThan(-1);
    expect(iImpago).toBeGreaterThan(-1);
    /* El orden importa: a quien se dio de baja no se le puede pedir que pague
       para reactivarse -no debe nada-, y mandarlo a pagar seria cobrarle por
       un servicio que el mismo cancelo. */
    expect(iPausa).toBeLessThan(iImpago);
  });

  it('el mensaje de la pausa NO habla de falta de pago', () => {
    const txt = fs.readFileSync(AUTH, 'utf8');
    const bloque = txt.slice(txt.indexOf('pausada_at'), txt.indexOf('if (cr.rows[0]?.servicio_suspendido)'));
    expect(bloque).toMatch(/en pausa/i);
    expect(bloque).not.toMatch(/falta de pago/i);
  });
});
