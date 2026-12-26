/**
 * Auth Service
 * Business logic for authentication
 */

import bcryptjs from 'bcryptjs';
import { query, transaction } from '../../config/database';
import { generateToken, generateRefreshToken, verifyRefreshToken, verifyTokenIgnoreExpiration } from '../../middleware/authentication';
import { UnauthorizedError, ConflictError, NotFoundError, ValidationError } from '../../middleware/errorHandler';
import logger from '../../middleware/logger';
import * as redis from '../../config/redis';
import { User, AuthResponse } from '../../types';

/**
 * Hash password
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = await bcryptjs.genSalt(10);
  return bcryptjs.hash(password, salt);
}

/**
 * Compare passwords
 */
export async function comparePasswords(password: string, hash: string): Promise<boolean> {
  return bcryptjs.compare(password, hash);
}

/**
 * Login user
 */
export async function login(email: string, password: string): Promise<AuthResponse> {
  // Find user by email
  const result = await query<User>(
    'SELECT * FROM users WHERE email = $1 AND deleted_at IS NULL',
    [email]
  );

  if (result.rows.length === 0) {
    logger.warn(`Login attempt with non-existent email: ${email}`);
    throw new UnauthorizedError('Email or password is incorrect');
  }

  const user = result.rows[0];

  // Check if user is locked
  if (user.locked_until && new Date(user.locked_until) > new Date()) {
    logger.warn(`Login attempt for locked user: ${email}`);
    throw new UnauthorizedError('Account is temporarily locked due to failed login attempts');
  }

  // Verify password
  const passwordMatch = await comparePasswords(password, user.password_hash);
  if (!passwordMatch) {
    // Increment failed login attempts
    const failedAttempts = user.failed_login_attempts + 1;
    const lockUntil = failedAttempts >= 5 ? new Date(Date.now() + 30 * 60 * 1000) : null;

    await query(
      'UPDATE users SET failed_login_attempts = $1, locked_until = $2, updated_at = NOW() WHERE id = $3',
      [failedAttempts, lockUntil, user.id]
    );

    logger.warn(`Failed login attempt ${failedAttempts} for user: ${email}`);
    throw new UnauthorizedError('Email or password is incorrect');
  }

  // Check if user is active
  if (!user.is_active) {
    logger.warn(`Login attempt with inactive user: ${email}`);
    throw new UnauthorizedError('User account is inactive');
  }

  // Servicio suspendido por falta de pago: bloquea el acceso a la empresa
  // (el SUPER_ADMIN de la plataforma nunca se bloquea). La columna trae
  // DEFAULT FALSE, así que ninguna empresa al corriente se ve afectada.
  if (user.company_id && (user.role as string) !== 'SUPER_ADMIN') {
    const cr = await query<{ servicio_suspendido: boolean; pausada_at: Date | null }>(
      'SELECT servicio_suspendido, pausada_at FROM companies WHERE id = $1', [user.company_id]);

    /* LA PAUSA SE MIRA ANTES QUE EL IMPAGO, y no es un detalle de orden: son
     * dos situaciones distintas y el mensaje tiene que decir la verdad. A
     * quien se dio de baja no se le puede pedir que pague para reactivarse
     * —no debe nada—, y mandarlo a pagar sería cobrarle por un servicio que
     * él mismo canceló. */
    if (cr.rows[0]?.pausada_at) {
      logger.warn(`Login bloqueado: empresa en pausa (${email})`);
      throw new UnauthorizedError(
        'La cuenta de tu empresa está en pausa. Tus datos siguen guardados: '
        + 'escríbenos si quieres reactivarla.');
    }

    if (cr.rows[0]?.servicio_suspendido) {
      logger.warn(`Login bloqueado por servicio suspendido: ${email}`);
      throw new UnauthorizedError('El servicio de tu empresa está suspendido por falta de pago. Contacta a tu proveedor para reactivarlo.');
    }
  }

  // Reset failed login attempts and update last login
  await query(
    'UPDATE users SET failed_login_attempts = 0, locked_until = NULL, last_login = NOW(), updated_at = NOW() WHERE id = $1',
    [user.id]
  );

  // Generate tokens
  const token = generateToken({
    userId: user.id,
    email: user.email,
    role: user.role,
    companyId: user.company_id,
    workGroup: (user as any).work_group || 'ADMIN_ALL',
    extraModules: (user as any).extra_modules || [],
    deniedModules: (user as any).denied_modules || [],
  });

  const refreshToken = generateRefreshToken({
    userId: user.id,
    email: user.email,
    role: user.role,
  });

  // Store refresh token in Redis (7 days TTL)
  await redis.set(`refresh_token:${user.id}`, refreshToken, 7 * 24 * 60 * 60);

  logger.info(`User logged in successfully: ${email}`);

  return {
    success: true,
    user: {
      id: user.id,
      email: user.email,
      name: user.first_name ? `${user.first_name} ${user.last_name || ''}` : undefined,
      role: user.role,
      companyId: user.company_id,
      workGroup: (user as any).work_group || 'ADMIN_ALL',
      extraModules: (user as any).extra_modules || [],
      deniedModules: (user as any).denied_modules || [],
      // Flag para que el frontend fuerce el cambio de contraseña antes de
      // entregarle la app (super-admin recién creado, reset reciente, etc.)
      passwordChangeRequired: Boolean((user as any).password_change_required),
    },
    token,
    refreshToken,
  };
}

/**
 * Refresh token — emite un NUEVO access token a partir del refresh token.
 *
 * El userId sale del PROPIO refresh token (se verifica su firma), no de req.user:
 * así funciona justo cuando el access token ya expiró (que es cuando hace falta).
 * La validación contra Redis (revocación en logout) se aplica SÓLO si Redis está
 * disponible; en «modo degradado» (sin Redis, como suele correr en prod) se confía
 * en la firma del refresh token. Sin esto el endpoint respondía siempre «Invalid
 * refresh token» (Redis null) o «User not authenticated» (req.user vacío).
 */
export async function refreshAccessToken(refreshToken: string, accessTokenPrevio?: string): Promise<AuthResponse> {
  // Verifica la firma del refresh token → userId (sirve con el access token expirado).
  const payload = verifyRefreshToken(refreshToken);
  const userId = payload.userId;

  // Con Redis disponible, exige que sea el refresh token VIGENTE (permite revocarlo
  // en logout). En modo degradado (sin Redis) se confía en la firma JWT.
  if (redis.isRedisReady()) {
    const storedToken = await redis.get<string>(`refresh_token:${userId}`);
    if (!storedToken || storedToken !== refreshToken) {
      logger.warn(`Invalid refresh token attempt for user: ${userId}`);
      throw new UnauthorizedError('Invalid refresh token');
    }
  }

  // Get user info
  const result = await query<User>(
    'SELECT * FROM users WHERE id = $1 AND is_active = true AND deleted_at IS NULL',
    [userId]
  );

  if (result.rows.length === 0) {
    await redis.del(`refresh_token:${userId}`).catch(() => { /* degradado */ });
    throw new NotFoundError('User not found');
  }

  const user = result.rows[0];

  /* La empresa ACTIVA viaja en el access token (la fija «Cambiar empresa»), NO en
   * `users.company_id` (que es sólo el default). Al refrescar se PRESERVA leyéndola
   * del access token vencido que el front todavía manda en el header (su firma la
   * puso el servidor, así que es de fiar aunque haya expirado). Sin esto, una sesión
   * que cambió de empresa revertía sola a la empresa por defecto al expirar el token
   * (~10 min) y empezaba a mostrar datos de OTRO RFC — la fuga del documento §5.1/§5.5.
   * Si no hay access token previo válido o no trae empresa, cae al default. */
  let companyId = user.company_id;
  let workGroup = (user as any).work_group || 'ADMIN_ALL';
  let extraModules = (user as any).extra_modules || [];
  if (accessTokenPrevio) {
    const prev = verifyTokenIgnoreExpiration(accessTokenPrevio);
    if (prev && prev.userId === userId && prev.companyId) {
      companyId = prev.companyId;
      if (prev.workGroup) workGroup = prev.workGroup;
      if (Array.isArray(prev.extraModules)) extraModules = prev.extraModules;
    }
  }
  /* Los módulos QUITADOS se releen siempre de la BD, nunca del token anterior:
   * si el administrador acaba de restringir algo, el refresco es la primera
   * oportunidad de que surta efecto, y arrastrar el valor viejo la perdería. */
  const deniedModules = (user as any).denied_modules || [];

  // Generate new token
  const newToken = generateToken({
    userId: user.id,
    email: user.email,
    role: user.role,
    companyId,
    workGroup,
    extraModules,
    deniedModules,
  });

  logger.info(`Token refreshed for user: ${user.email} (empresa ${companyId || 'default'})`);

  return {
    success: true,
    token: newToken,
  };
}

/**
 * Logout user
 */
export async function logout(userId: string): Promise<void> {
  // Delete refresh token from Redis
  await redis.del(`refresh_token:${userId}`);

  logger.info(`User logged out: ${userId}`);
}

/**
 * Create user (register or admin creation)
 */
export async function createUser(data: {
  email: string;
  password: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  role: string;
  companyId?: string;
}): Promise<User> {
  // Check if user already exists
  const existingUser = await query<User>(
    'SELECT id FROM users WHERE email = $1',
    [data.email]
  );

  if (existingUser.rows.length > 0) {
    throw new ConflictError('User with this email already exists');
  }

  // Hash password
  const passwordHash = await hashPassword(data.password);

  // Insert user
  const result = await query<User>(
    `INSERT INTO users (email, password_hash, first_name, last_name, phone, role, company_id, is_active, failed_login_attempts)
     VALUES ($1, $2, $3, $4, $5, $6, $7, true, 0)
     RETURNING *`,
    [data.email, passwordHash, data.firstName, data.lastName, data.phone, data.role, data.companyId]
  );

  if (result.rows.length === 0) {
    throw new Error('Failed to create user');
  }

  logger.info(`User created: ${data.email}`);

  return result.rows[0];
}

/**
 * Change password
 */
export async function changePassword(userId: string, oldPassword: string, newPassword: string): Promise<void> {
  // Get user
  const result = await query<User>(
    'SELECT * FROM users WHERE id = $1 AND deleted_at IS NULL',
    [userId]
  );

  if (result.rows.length === 0) {
    throw new NotFoundError('User not found');
  }

  const user = result.rows[0];

  // Verify old password
  const passwordMatch = await comparePasswords(oldPassword, user.password_hash);
  if (!passwordMatch) {
    throw new UnauthorizedError('Current password is incorrect');
  }

  // Hash new password
  const newPasswordHash = await hashPassword(newPassword);

  // Update password + apaga el flag de "cambio pendiente" (primer login).
  await query(
    `UPDATE users SET password_hash = $1, password_change_required = FALSE,
                       failed_login_attempts = 0, locked_until = NULL, updated_at = NOW()
      WHERE id = $2`,
    [newPasswordHash, userId]
  );

  // Onboarding: si venía de una contraseña TEMPORAL (primer reset), el reloj de la
  // prueba de 72 h arranca AHORA (es cuando realmente entra). Sólo empresas de
  // prueba sin firmar; no afecta a las demás.
  if ((user as any).password_change_required && user.company_id) {
    await query(
      `UPDATE companies SET prueba_inicio = NOW()
        WHERE id = $1 AND prueba_inicio IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM service_contracts sc WHERE sc.company_id = $1)`,
      [user.company_id]
    );
  }

  // Logout all sessions (delete refresh tokens)
  await redis.del(`refresh_token:${userId}`);

  logger.info(`Password changed for user: ${user.email}`);
}

/**
 * Validate RFC (basic check, detailed validation in API)
 */
export function validateRFC(rfc: string): boolean {
  const rfcRegex = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}(\d{3})?$/;
  return rfcRegex.test(rfc.trim().toUpperCase());
}

export default {
  hashPassword,
  comparePasswords,
  login,
  refreshAccessToken,
  logout,
  createUser,
  changePassword,
  validateRFC,
};
