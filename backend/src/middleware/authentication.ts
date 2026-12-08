/**
 * JWT Authentication Middleware
 * Handles token verification and user authentication
 */

import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config/environment';
import { UnauthorizedError } from './errorHandler';
import logger from './logger';

/* Caché corto (60 s) de los módulos habilitados por empresa, para no pegarle a la
 * BD en cada request. Un cambio del Súper Admin se refleja en ≤ 60 s sin re-login.
 * NULL/vacío en la BD ⇒ se guarda [] y se interpreta como «sin restricción». */
const cacheModulos = new Map<string, { mods: string[]; exp: number }>();
async function modulosDeEmpresa(companyId: string): Promise<string[] | undefined> {
  const hit = cacheModulos.get(companyId);
  if (hit && hit.exp > Date.now()) return hit.mods.length ? hit.mods : undefined;
  const { query } = await import('../config/database');
  const r = await query<{ modulos_habilitados: string[] | null }>(
    'SELECT modulos_habilitados FROM companies WHERE id = $1', [companyId]);
  const mods = (r.rows[0]?.modulos_habilitados || []).filter(Boolean);
  cacheModulos.set(companyId, { mods, exp: Date.now() + 60_000 });
  return mods.length ? mods : undefined;
}
/** Invalida la caché de una empresa (tras cambiar sus módulos). */
export function invalidarModulosEmpresa(companyId: string): void {
  cacheModulos.delete(companyId);
}

// Extend Express Request to include user info
declare global {
  namespace Express {
    interface Request {
      user?: {
        userId: string;
        email: string;
        role: string;
        companyId?: string;
        /** Grupo de trabajo (VENTAS/ALMACEN/COMPRAS/TESORERIA/ADMIN_ALL). */
        workGroup?: string;
        /** Módulos EXTRA que se le otorgaron además de los de su grupo (una persona con varias funciones). */
        extraModules?: string[];
        /** Módulos QUITADOS a este usuario. Restan: ganan sobre el grupo y sobre los extra. */
        deniedModules?: string[];
        /** Si presente, indica que el SUPER_ADMIN está suplantando a este usuario. */
        impersonatedBy?: { userId: string; email: string };
        /** Módulos que la EMPRESA activa tiene habilitados (servicios contratados).
         *  undefined / vacío = sin restricción (todos). Se resuelve de la BD aquí. */
        empresaModulos?: string[];
      };
      token?: string;
    }
  }
}

interface TokenPayload {
  userId: string;
  email: string;
  role: string;
  companyId?: string;
  workGroup?: string;
  /** Módulos EXTRA otorgados además de los del grupo. */
  extraModules?: string[];
  /** Módulos quitados a este usuario (sustractivo). */
  deniedModules?: string[];
  /** Trazabilidad de impersonación — el JWT del usuario suplantado lleva quién lo está suplantando. */
  impersonatedBy?: { userId: string; email: string };
  iat?: number;
  exp?: number;
}

/**
 * Verify JWT token
 */
export function verifyToken(token: string): TokenPayload {
  try {
    const decoded = jwt.verify(token, config.jwt.secret);
    return decoded as TokenPayload;
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      throw new UnauthorizedError('Token has expired');
    }
    if (error instanceof jwt.JsonWebTokenError) {
      throw new UnauthorizedError('Invalid token');
    }
    throw error;
  }
}

/**
 * Verifica la FIRMA de un token pero IGNORA su expiración.
 *
 * Sirve para leer, al refrescar, la empresa ACTIVA del access token YA VENCIDO que
 * el front todavía manda en el header: la firma la pone el servidor, así que su
 * `companyId` es de fiar aunque el token haya expirado. Con esto, refrescar preserva
 * la empresa a la que el usuario cambió, en vez de revertir a `users.company_id` (el
 * default) y mezclar datos de otro RFC (documento §5.1/§5.5). Devuelve null si la
 * firma no es válida.
 */
export function verifyTokenIgnoreExpiration(token: string): TokenPayload | null {
  try {
    return jwt.verify(token, config.jwt.secret, { ignoreExpiration: true }) as TokenPayload;
  } catch {
    return null;
  }
}

/**
 * Generate JWT token
 */
export function generateToken(payload: Omit<TokenPayload, 'iat' | 'exp'>): string {
  const options: jwt.SignOptions = {
    expiresIn: config.jwt.expiration as jwt.SignOptions['expiresIn'],
  };
  return jwt.sign(payload, config.jwt.secret, options);
}

/**
 * Generate refresh token
 */
export function generateRefreshToken(
  payload: Omit<TokenPayload, 'iat' | 'exp'>
): string {
  const options: jwt.SignOptions = {
    expiresIn: config.jwt.refreshExpiration as jwt.SignOptions['expiresIn'],
  };
  return jwt.sign(payload, config.jwt.refreshSecret, options);
}

/**
 * Verify refresh token
 */
export function verifyRefreshToken(token: string): TokenPayload {
  try {
    const decoded = jwt.verify(token, config.jwt.refreshSecret);
    return decoded as TokenPayload;
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      throw new UnauthorizedError('Refresh token has expired');
    }
    if (error instanceof jwt.JsonWebTokenError) {
      throw new UnauthorizedError('Invalid refresh token');
    }
    throw error;
  }
}

/**
 * Extract token from request headers
 */
function extractToken(req: Request): string | null {
  const authHeader = req.headers.authorization;

  if (!authHeader) {
    return null;
  }

  const parts = authHeader.split(' ');

  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer') {
    return null;
  }

  return parts[1];
}

/**
 * Authentication middleware
 * Verifies JWT token and attaches user to request
 */
export const authenticateToken = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const token = extractToken(req);

    if (!token) {
      throw new UnauthorizedError('No token provided');
    }

    const payload = verifyToken(token);

    req.user = {
      userId: payload.userId,
      email: payload.email,
      role: payload.role,
      companyId: payload.companyId,
      workGroup: payload.workGroup,
      extraModules: payload.extraModules || [],
      deniedModules: payload.deniedModules || [],
      impersonatedBy: payload.impersonatedBy,
    };
    req.token = token;

    // Si el token es viejo (no incluye companyId/workGroup) o cambió la empresa
    // del usuario, recuperamos los datos actuales desde BD para que el request
    // no falle ni pierda el grupo de trabajo.
    /* `deniedModules === undefined` delata un token EMITIDO ANTES de que
     * existieran los módulos quitados. Importa releerlo: lo que se otorga de
     * más puede esperar al siguiente ingreso, pero una RESTRICCIÓN que no surte
     * efecto hasta que el usuario vuelva a entrar —y el token dura semanas— no
     * es una restricción. Los tokens nuevos ya la traen (aunque sea vacía), así
     * que esta relectura se apaga sola conforme la gente vuelve a entrar. */
    if (!req.user.companyId || !req.user.workGroup || payload.deniedModules === undefined) {
      try {
        const { query } = await import('../config/database');
        const r = await query<{ company_id: string | null; work_group: string | null; extra_modules: string[] | null; denied_modules: string[] | null }>(
          'SELECT company_id, work_group, extra_modules, denied_modules FROM users WHERE id = $1 AND deleted_at IS NULL',
          [payload.userId]
        );
        if (payload.deniedModules === undefined) {
          req.user.deniedModules = r.rows[0]?.denied_modules || [];
        }
        if (r.rows[0]?.company_id && !req.user.companyId) {
          req.user.companyId = r.rows[0].company_id;
        }
        if (r.rows[0]?.work_group && !req.user.workGroup) {
          req.user.workGroup = r.rows[0].work_group;
        }
        if (r.rows[0]?.extra_modules && (!req.user.extraModules || req.user.extraModules.length === 0)) {
          req.user.extraModules = r.rows[0].extra_modules;
        }
      } catch (e) {
        logger.warn('Could not recover companyId/workGroup from DB', {
          error: e instanceof Error ? e.message : 'unknown',
        });
      }
    }

    // Módulos habilitados de la EMPRESA activa (servicios contratados). Se
    // resuelve de la BD con caché corto; undefined/vacío = sin restricción. Nunca
    // lanza: si algo falla, se deja sin restricción (comportamiento de siempre).
    if (req.user.role !== 'SUPER_ADMIN' && req.user.companyId) {
      try { req.user.empresaModulos = await modulosDeEmpresa(req.user.companyId); }
      catch { /* sin restricción */ }
    }

    logger.debug(`User authenticated: ${payload.email}`);
    return next();
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return res.status(401).json({
        success: false,
        message: error.message,
      });
    }

    logger.error('Authentication error', {
      error: error instanceof Error ? error.message : 'Unknown error',
    });

    return res.status(401).json({
      success: false,
      message: 'Authentication failed',
    });
  }
};

/**
 * Optional authentication middleware
 * Does not require token, but verifies if present
 */
export const optionalAuthentication = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const token = extractToken(req);

    if (token) {
      const payload = verifyToken(token);
      req.user = {
        userId: payload.userId,
        email: payload.email,
        role: payload.role,
        companyId: payload.companyId,
      };
      req.token = token;
      logger.debug(`User authenticated: ${payload.email}`);
    }
  } catch (error) {
    logger.debug('Optional authentication skipped - no valid token');
  }

  next();
};

/**
 * Role-based authorization middleware
 */
export const authorize = (...allowedRoles: string[]) => {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required',
      });
    }

    if (!allowedRoles.includes(req.user.role)) {
      logger.warn(`Unauthorized access attempt by ${req.user.email}`, {
        allowedRoles,
        userRole: req.user.role,
      });

      return res.status(403).json({
        success: false,
        message: 'Insufficient permissions',
      });
    }

    return next();
  };
};

/**
 * requireCapability — permiso fino por usuario, más allá del rol.
 *
 * Viene de GDM Almacén: alguien de VENTAS puede necesitar recibir mercancía
 * sin ser ADMIN, y un ADMIN puede querer negarle el punto de venta a alguien
 * de su equipo. El rol solo no alcanza para eso.
 *
 * La capacidad se resuelve contra la base en cada petición y no desde el JWT,
 * para que revocar un permiso surta efecto de inmediato y no cuando expire el
 * token del usuario.
 */
export const requireCapability = (capability: string) => {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }
    try {
      const { userHasCapability } = await import('../modules/auth/capabilities');
      const ok = await userHasCapability(req.user.userId, req.user.role, capability);
      if (!ok) {
        logger.warn(`Capability denied: ${req.user.email} carece de '${capability}'`);
        return res.status(403).json({
          success: false,
          message: `No tienes la capacidad requerida (${capability}). Pide a tu administrador que te la otorgue.`,
        });
      }
      return next();
    } catch (e) {
      logger.error('requireCapability error', { error: e instanceof Error ? e.message : 'unknown' });
      return res.status(500).json({ success: false, message: 'Error verificando permisos' });
    }
  };
};

/**
 * requireAnyCapability — pasa con CUALQUIERA de las capacidades de la lista.
 *
 * POR QUE HACE FALTA
 * Hay acciones que caen en el terreno de dos oficios a la vez. Fijar el minimo
 * y el maximo de un producto es el caso: el encargado de almacen lo hace
 * porque conoce el consumo, y quien mantiene el catalogo lo hace porque es
 * parte de la ficha del producto. Con `requireCapability` habia que elegir uno
 * y dejar al otro afuera, o darle de paso una capacidad mas ancha de la que
 * necesita -que es como alguien acaba pudiendo mover existencias porque lo
 * unico que queria era escribir un numero-.
 *
 * Resuelve con UNA sola consulta: pide el conjunto efectivo y lo cruza, en vez
 * de preguntar capacidad por capacidad.
 */
export const requireAnyCapability = (capabilities: string[]) => {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }
    try {
      const { getEffectiveCapabilities } = await import('../modules/auth/capabilities');
      const suyas = await getEffectiveCapabilities(req.user.userId, req.user.role);
      if (!capabilities.some((c) => suyas.includes(c))) {
        logger.warn(`Capability denied: ${req.user.email} carece de todas (${capabilities.join(', ')})`);
        return res.status(403).json({
          success: false,
          message:
            'No tienes ninguna de las capacidades requeridas (' + capabilities.join(' o ') + '). ' +
            'Pide a tu administrador que te otorgue una.',
        });
      }
      return next();
    } catch (e) {
      logger.error('requireAnyCapability error', { error: e instanceof Error ? e.message : 'unknown' });
      return res.status(500).json({ success: false, message: 'Error verificando permisos' });
    }
  };
};

export default {
  verifyToken,
  generateToken,
  generateRefreshToken,
  verifyRefreshToken,
  extractToken,
  authenticateToken,
  optionalAuthentication,
  authorize,
  requireCapability,
  requireAnyCapability,
};
