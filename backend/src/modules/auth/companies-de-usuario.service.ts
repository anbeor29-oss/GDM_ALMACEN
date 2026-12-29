/**
 * companies-de-usuario.service.ts — a qué empresas tiene acceso un usuario, y
 * cómo cambiar entre ellas.
 *
 * POR QUÉ EXISTE
 * La empresa activa era un atributo del usuario: `users.company_id`, grabado en
 * el token al iniciar sesión. Quien administraba dos RFC necesitaba dos cuentas
 * con correos distintos, y cambiar de empresa era cerrar sesión y entrar con la
 * otra.
 *
 * Con `user_companies` la empresa activa pasa a ser una ELECCIÓN de la sesión.
 * Este módulo es el que la resuelve.
 *
 * LO DELICADO ESTÁ EN UNA SOLA LÍNEA
 * `cambiarDeEmpresa` valida la pertenencia contra la tabla puente ANTES de
 * emitir el token. Si aceptara el companyId que manda el navegador sin
 * comprobarlo, cualquier usuario podría pedir el de otra empresa y entrar a sus
 * datos fiscales. No hay atajo por rol ni caché que valga: se consulta siempre.
 */
import { query } from '../../config/database';
import { generateToken } from '../../middleware/authentication';
import { NotFoundError, ForbiddenError } from '../../middleware/errorHandler';
import logger from '../../middleware/logger';
import { OPERATIVA } from '../admin/empresa-pausa.service';

export interface EmpresaDelUsuario {
  id: string;
  rfc: string;
  business_name: string;
  work_group: string | null;
  is_default: boolean;
  /** Nº de opiniones de cumplimiento VIGENTES con sentido NEGATIVA (para el punto
   *  rojo de alerta en el Dashboard). 0 = al corriente / sin dato. */
  opinion_negativa?: number;
  /** Módulos que la empresa tiene habilitados (servicios contratados). NULL/vacío
   *  = sin restricción (todos). El menú oculta los que no estén aquí. */
  modulos_habilitados?: string[] | null;
}

/* Subconsulta: por empresa, cuántas opiniones VIGENTES (la más reciente por tipo)
 * salieron NEGATIVA. Sirve para el punto rojo de alerta en «Empresas que administras». */
const SQL_OPINION_NEG = `
  LEFT JOIN (
    SELECT company_id, COUNT(*)::int AS n
      FROM (
        SELECT DISTINCT ON (company_id, tipo) company_id, sentido
          FROM opinion_cumplimiento
         ORDER BY company_id, tipo, fecha_opinion DESC, created_at DESC
      ) v
     WHERE v.sentido = 'NEGATIVA'
     GROUP BY company_id
  ) neg ON neg.company_id = c.id`;

/**
 * Empresas a las que este usuario tiene acceso.
 *
 * Sin las PAUSADAS (Super Admin → pausar): una empresa que se fue no debe
 * estorbar en «Empresas que administras» ni en el selector. Sus datos siguen
 * enteros; al reactivarla vuelve a aparecer sola.
 *
 * Incluye un respaldo por `users.company_id`: mientras haya usuarios sin migrar
 * a la tabla puente, devolver una lista vacía los dejaría sin poder entrar.
 */
export async function empresasDelUsuario(userId: string): Promise<EmpresaDelUsuario[]> {
  const r = await query<EmpresaDelUsuario>(
    `SELECT c.id, c.rfc, c.business_name,
            uc.work_group, uc.is_default,
            c.modulos_habilitados,
            COALESCE(neg.n, 0) AS opinion_negativa
       FROM user_companies uc
       JOIN companies c ON c.id = uc.company_id
       ${SQL_OPINION_NEG}
      WHERE uc.user_id = $1
        AND ${OPERATIVA('c')}
      ORDER BY uc.is_default DESC, c.business_name`,
    [userId]
  );
  if (r.rows.length) return r.rows;

  const legado = await query<EmpresaDelUsuario>(
    `SELECT c.id, c.rfc, c.business_name,
            u.work_group, true AS is_default,
            c.modulos_habilitados,
            COALESCE(neg.n, 0) AS opinion_negativa
       FROM users u
       JOIN companies c ON c.id = u.company_id
       ${SQL_OPINION_NEG}
      WHERE u.id = $1 AND ${OPERATIVA('c')}`,
    [userId]
  );
  return legado.rows;
}

/* ── Resumen de DESPACHO para el Dashboard ───────────────────────────────────
 * Cuando las empresas del usuario pertenecen a un despacho contable, el tablero
 * muestra una vista agregada de la cartera: total de empresas, cuántas morales y
 * cuántas físicas (por el largo del RFC: 12 = moral, 13 = física), y el resumen
 * de las opiniones 32-D del SAT y del IMSS (la vigente por empresa y tipo). */

type Bucket = { positiva: number; negativa: number; sinOpinion: number };
export interface ResumenDespacho {
  nombre: string;
  total: number;
  morales: number;
  fisicas: number;
  otras: number;
  sat: Bucket;
  imss: Bucket;
}

/* Sentidos que cuentan como «al corriente» para la opinión de cumplimiento. */
const SENTIDO_POSITIVO = new Set(['POSITIVA', 'SIN_ADEUDOS', 'VIGENTE']);

/** La opinión vigente (más reciente) de un tipo, por empresa, en una subconsulta. */
const opinionVigente = (tipo: string) => `
  LEFT JOIN LATERAL (
    SELECT sentido FROM opinion_cumplimiento o
     WHERE o.company_id = c.id AND o.tipo = '${tipo}'
     ORDER BY o.fecha_opinion DESC, o.created_at DESC
     LIMIT 1
  ) ${tipo.toLowerCase()} ON TRUE`;

export async function resumenDespacho(userId: string, companyId?: string): Promise<ResumenDespacho | null> {
  // El resumen agregado de la cartera (físicas/morales + 32-D) es una vista del
  // DESPACHO, no de una empresa cliente: sólo tiene sentido en la empresa CABECERA
  // (la que se llama como el despacho, p. ej. GRUPO HCGM, donde están todos los
  // datos). Para cualquier otra empresa activa de la cartera se omite.
  if (companyId) {
    const act = (await query<any>(
      `SELECT c.business_name, d.nombre AS despacho_nombre
         FROM companies c
         LEFT JOIN despachos_contables d ON d.id = c.despacho_id AND d.deleted_at IS NULL
        WHERE c.id = $1 AND c.deleted_at IS NULL`, [companyId])).rows[0];
    const norm = (s: any) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (!act || !act.despacho_nombre || norm(act.business_name) !== norm(act.despacho_nombre)) {
      return null;
    }
  }

  const sql = (fuente: 'puente' | 'legado') => `
    SELECT c.rfc, d.nombre AS despacho_nombre,
           sat.sentido AS sat_sentido, imss.sentido AS imss_sentido
      FROM ${fuente === 'puente'
        ? 'user_companies uc JOIN companies c ON c.id = uc.company_id'
        : 'users u JOIN companies c ON c.id = u.company_id'}
      JOIN despachos_contables d ON d.id = c.despacho_id AND d.deleted_at IS NULL
      ${opinionVigente('SAT')}
      ${opinionVigente('IMSS')}
     WHERE ${fuente === 'puente' ? 'uc.user_id' : 'u.id'} = $1
       AND ${OPERATIVA('c')}`;

  let rows = (await query<any>(sql('puente'), [userId])).rows;
  if (!rows.length) rows = (await query<any>(sql('legado'), [userId])).rows;
  if (!rows.length) return null;   // ninguna empresa del usuario tiene despacho

  const despachos = Array.from(new Set(rows.map((r) => r.despacho_nombre).filter(Boolean)));
  const nombre = despachos.length === 1 ? despachos[0] : `${despachos.length} despachos`;

  const bucket = (campo: 'sat_sentido' | 'imss_sentido'): Bucket => {
    const b: Bucket = { positiva: 0, negativa: 0, sinOpinion: 0 };
    for (const r of rows) {
      const s = String(r[campo] || '').toUpperCase();
      if (SENTIDO_POSITIVO.has(s)) b.positiva++;
      else if (s === 'NEGATIVA') b.negativa++;
      else b.sinOpinion++;       // SUSPENDIDA/OTRO/sin registro → sin dato al corriente
    }
    return b;
  };

  const largo = (rfc: string) => String(rfc || '').replace(/\s/g, '').length;
  const morales = rows.filter((r) => largo(r.rfc) === 12).length;
  const fisicas = rows.filter((r) => largo(r.rfc) === 13).length;

  return {
    nombre,
    total: rows.length,
    morales,
    fisicas,
    otras: rows.length - morales - fisicas,
    sat: bucket('sat_sentido'),
    imss: bucket('imss_sentido'),
  };
}

/**
 * Emite un token nuevo con la empresa elegida.
 *
 * Se emite uno NUEVO en vez de modificar el actual porque un JWT está firmado:
 * cambiarle un campo lo invalida. Y porque así el cambio de empresa queda
 * registrado como lo que es —una nueva sesión sobre otro contexto— y no como una
 * mutación silenciosa de la que ya existía.
 */
export async function cambiarDeEmpresa(
  userId: string,
  email: string,
  role: string,
  companyId: string,
) {
  /* LA COMPROBACIÓN QUE SOSTIENE TODO EL AISLAMIENTO.
   * Se consulta la pertenencia real; no se confía en lo que llegó del cliente. */
  const r = await query<{ id: string; rfc: string; business_name: string; work_group: string | null }>(
    `SELECT c.id, c.rfc, c.business_name, uc.work_group
       FROM user_companies uc
       JOIN companies c ON c.id = uc.company_id
      WHERE uc.user_id = $1 AND uc.company_id = $2 AND ${OPERATIVA('c')}`,
    [userId, companyId]
  );
  let empresa = r.rows[0];

  if (!empresa) {
    /* Respaldo para usuarios aún no migrados: si la empresa pedida es la suya de
     * siempre, se acepta. Cualquier otra, no. */
    const legado = await query<any>(
      `SELECT c.id, c.rfc, c.business_name, u.work_group
         FROM users u JOIN companies c ON c.id = u.company_id
        WHERE u.id = $1 AND c.id = $2 AND ${OPERATIVA('c')}`,
      [userId, companyId]
    );
    empresa = legado.rows[0];
  }

  if (!empresa) {
    /* Si es suya pero está en pausa, se le dice así: «no tienes acceso» haría
     * pensar que le quitaron la empresa. */
    const pausada = await query<{ business_name: string }>(
      `SELECT c.business_name
         FROM companies c
        WHERE c.id = $2 AND c.deleted_at IS NULL AND c.pausada_at IS NOT NULL
          AND (EXISTS (SELECT 1 FROM user_companies uc WHERE uc.user_id = $1 AND uc.company_id = c.id)
               OR EXISTS (SELECT 1 FROM users u WHERE u.id = $1 AND u.company_id = c.id))`,
      [userId, companyId]
    );
    if (pausada.rows[0]) {
      throw new ForbiddenError(
        `${pausada.rows[0].business_name} está en pausa. Sus datos siguen guardados; se reactiva en Super Admin.`);
    }
    logger.warn(`Intento de cambiar a una empresa sin acceso: usuario ${userId} → ${companyId}`);
    throw new ForbiddenError('No tienes acceso a esa empresa.');
  }

  /* El grupo de trabajo es EL DE ESA EMPRESA. Arrastrar el de la anterior sería
   * darle permisos que aquí no le tocan. */
  const ug = await query<{ work_group: string | null; extra_modules: string[] | null; denied_modules: string[] | null }>(
    `SELECT work_group, extra_modules, denied_modules FROM users WHERE id = $1`, [userId]
  );
  const workGroup = empresa.work_group || ug.rows[0]?.work_group || 'ADMIN_ALL';
  // Los módulos EXTRA son del USUARIO (no de la empresa): se conservan al cambiar.
  const extraModules = ug.rows[0]?.extra_modules || [];
  // Lo QUITADO también es del usuario y viaja con él a cualquier empresa suya.
  const deniedModules = ug.rows[0]?.denied_modules || [];

  const token = generateToken({ userId, email, role, companyId: empresa.id, workGroup, extraModules, deniedModules });

  logger.info(`Usuario ${email} cambió a la empresa ${empresa.rfc} (${empresa.business_name})`);

  return {
    token,
    company: {
      id: empresa.id,
      rfc: empresa.rfc,
      business_name: empresa.business_name,
    },
    workGroup,
  };
}

/** Asocia un usuario con una empresa. Para el panel de SUPER_ADMIN. */
export async function asociarEmpresa(
  userId: string,
  companyId: string,
  workGroup?: string,
) {
  const u = await query(`SELECT id FROM users WHERE id = $1`, [userId]);
  if (!u.rows.length) throw new NotFoundError('Usuario no encontrado');
  const c = await query(`SELECT id FROM companies WHERE id = $1 AND deleted_at IS NULL`, [companyId]);
  if (!c.rows.length) throw new NotFoundError('Empresa no encontrada');

  /* La primera asociación es la de omisión: si no, un usuario con una sola
   * empresa se quedaría sin ninguna marcada y la pantalla no sabría cuál abrir. */
  const previas = await query<{ n: string }>(
    `SELECT COUNT(*) AS n FROM user_companies WHERE user_id = $1`, [userId]
  );
  const esPrimera = Number(previas.rows[0]?.n || 0) === 0;

  await query(
    `INSERT INTO user_companies (user_id, company_id, work_group, is_default)
     VALUES ($1,$2,$3,$4)
     ON CONFLICT (user_id, company_id)
     DO UPDATE SET work_group = EXCLUDED.work_group`,
    [userId, companyId, workGroup || null, esPrimera]
  );

  return empresasDelUsuario(userId);
}

/** Quita el acceso de un usuario a una empresa. */
export async function desasociarEmpresa(userId: string, companyId: string) {
  const r = await query<{ is_default: boolean }>(
    `DELETE FROM user_companies WHERE user_id = $1 AND company_id = $2
     RETURNING is_default`,
    [userId, companyId]
  );

  /* Si se quitó la de omisión y quedan otras, hay que marcar una: sin ninguna,
   * el usuario entraría sin empresa activa y las consultas filtrarían por
   * undefined — que no falla, simplemente no devuelve nada, y eso es peor que
   * un error porque parece que se perdieron los datos. */
  if (r.rows[0]?.is_default) {
    await query(
      `UPDATE user_companies SET is_default = true
        WHERE id = (SELECT id FROM user_companies WHERE user_id = $1 ORDER BY created_at LIMIT 1)`,
      [userId]
    );
  }
  return empresasDelUsuario(userId);
}
