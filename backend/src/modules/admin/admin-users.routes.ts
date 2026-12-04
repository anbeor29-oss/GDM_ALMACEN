/**
 * /admin/users — gestión de usuarios por el SUPER_ADMIN.
 *
 *  GET    /admin/users              listado (con filtros)
 *  POST   /admin/users              crear usuario + assignar empresa + password temporal
 *  PUT    /admin/users/:id          editar (nombre, rol, company_id)
 *  POST   /admin/users/:id/reset-password   genera nueva password temporal
 *  POST   /admin/users/:id/disable  desactiva (soft — preserva auditoría)
 *  POST   /admin/users/:id/enable   re-activa
 *
 *  Seguridad:
 *   · Solo SUPER_ADMIN
 *   · Cada acción → audit_log
 *   · Password siempre vía bcrypt 10 rounds
 *   · password_change_required=true para forzar cambio en primer login
 *   · No se permite deshabilitar al PROPIO super-admin
 */
import { Router, Request, Response } from 'express';
import { empresasDelUsuario, asociarEmpresa, desasociarEmpresa } from '../auth/companies-de-usuario.service';
import bcrypt from 'bcryptjs';
import { authenticateToken, generateToken } from '../../middleware/authentication';
import { asyncHandler, ValidationError, NotFoundError, ConflictError, UnauthorizedError } from '../../middleware/errorHandler';
import { query } from '../../config/database';
import { requireSuperAdmin, audit } from './admin.middleware';
import logger from '../../middleware/logger';
import { GROUP_MODULES } from '../../middleware/permissions';
import { sendPlainMail } from '../mailer/mailer.service';

const router = Router();
router.use(authenticateToken);
router.use(requireSuperAdmin);

/* Correo de SEGURIDAD al que se manda el código para resetear un SUPER_ADMIN. */
const SECURITY_EMAIL = (process.env.SECURITY_EMAIL || 'anbeor@hotmail.com').trim();
/* Códigos de confirmación de reseteo de super admin, en memoria y de vida corta
 * (15 min). Clave = userId del super admin a resetear. */
const superResetCodes = new Map<string, { code: string; exp: number }>();

const VALID_ROLES = ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'USER'] as const;
type Role = typeof VALID_ROLES[number];
/**
 * Los grupos válidos SE DERIVAN del mapa de permisos.
 *
 * ── POR QUÉ, Y QUÉ ROMPIÓ ANTES ──
 * Esta lista estaba escrita a mano y se quedó en cinco cuando el mapa ya tenía
 * siete. El resultado: la pantalla ofrecía "Recursos Humanos (sólo nómina)" en
 * su combo, el usuario lo elegía, y el servidor lo rechazaba con "workGroup
 * inválido". El grupo existía, sus permisos estaban definidos y hasta el CHECK
 * de la base lo aceptaba — el único que no se había enterado era este renglón.
 *
 * Derivarla de GROUP_MODULES cierra esa puerta: agregar un grupo al mapa lo
 * hace válido aquí solo. Quedan dos lugares que sincronizar a mano —el CHECK de
 * users.work_group y el mapa del frontend— y los dos avisan cuando faltan: el
 * primero rechaza el INSERT, el segundo deja el menú vacío.
 */
const VALID_WORK_GROUPS: string[] = Object.keys(GROUP_MODULES);

/** Genera password temporal legible: ej. "Lima-9248" — fácil de transmitir al usuario. */
function generateTemporaryPassword(): string {
  const words = ['Lima', 'Roma', 'Toro', 'Sole', 'Cima', 'Vega', 'Bahia', 'Rio', 'Mar', 'Sol'];
  const w = words[Math.floor(Math.random() * words.length)];
  const n = Math.floor(1000 + Math.random() * 9000);
  return `${w}-${n}`;
}

function validEmail(s: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

/* ────────────────────────  LIST  ──────────────────────── */
router.get('/', asyncHandler(async (req: Request, res: Response) => {
  const limit  = Math.min(200, Math.max(1, parseInt(String(req.query.limit  || '50'), 10)));
  const offset = Math.max(0, parseInt(String(req.query.offset || '0'), 10));
  const search = String(req.query.search || '').trim();
  const companyId = String(req.query.companyId || '').trim();

  const filters = ['1=1'];
  const params: any[] = [];
  if (search) {
    params.push(`%${search}%`);
    // También casa por RFC y razón social de la empresa (filtrar usuarios por RFC).
    filters.push(`(u.email ILIKE $${params.length} OR u.first_name ILIKE $${params.length} OR u.last_name ILIKE $${params.length} OR c.rfc ILIKE $${params.length} OR c.business_name ILIKE $${params.length})`);
  }
  if (/^[0-9a-f-]{36}$/i.test(companyId)) {
    params.push(companyId);
    filters.push(`u.company_id = $${params.length}`);
  }

  params.push(limit, offset);
  const r = await query<any>(
    `SELECT u.id, u.email, u.first_name, u.last_name, u.role, u.work_group, u.is_active,
            u.password_change_required, u.last_login, u.disabled_at,
            u.company_id, c.business_name AS company_name, c.rfc AS company_rfc,
            c.es_emisor_cobro, c.empresa_cobro_id,
            COALESCE(ec.id, CASE WHEN c.es_emisor_cobro THEN c.id END) AS despacho_id,
            COALESCE(ec.business_name, CASE WHEN c.es_emisor_cobro THEN c.business_name END) AS despacho_nombre,
            (SELECT COUNT(*)::int FROM users u2
               WHERE u2.company_id = u.company_id AND u2.is_active = TRUE AND u2.deleted_at IS NULL) AS company_users,
            u.created_at, u.created_by_user_id
       FROM users u
       LEFT JOIN companies c ON c.id = u.company_id
       LEFT JOIN companies ec ON ec.id = c.empresa_cobro_id
      WHERE ${filters.join(' AND ')}
      ORDER BY c.business_name ASC NULLS LAST, u.last_name ASC, u.first_name ASC, u.created_at DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  const totalR = await query<{ total: string }>(
    `SELECT COUNT(*)::text AS total FROM users u
       LEFT JOIN companies c ON c.id = u.company_id
      WHERE ${filters.join(' AND ')}`,
    params.slice(0, -2)
  );
  res.json({ success: true, data: { users: r.rows, total: Number(totalR.rows[0].total) } });
}));

/* ────────────────────────  GET ONE  ──────────────────────── */
router.get('/:id', asyncHandler(async (req: Request, res: Response) => {
  const r = await query<any>(
    `SELECT u.id, u.email, u.first_name, u.last_name, u.role, u.work_group, u.is_active,
            u.password_change_required, u.last_login, u.disabled_at, u.created_at,
            u.company_id, c.business_name AS company_name, c.rfc AS company_rfc
       FROM users u LEFT JOIN companies c ON c.id = u.company_id
      WHERE u.id = $1`,
    [req.params.id]
  );
  if (r.rows.length === 0) throw new NotFoundError('Usuario no encontrado');
  res.json({ success: true, data: r.rows[0] });
}));

/* ────────────────────────  CREATE  ──────────────────────── */
router.post('/', asyncHandler(async (req: Request, res: Response) => {
  const { email, firstName, lastName, role, companyId } = req.body as any;
  const workGroup = String(req.body?.workGroup || 'ADMIN_ALL').toUpperCase();
  if (!email || !validEmail(email)) throw new ValidationError('Email inválido');
  if (!firstName || !lastName)      throw new ValidationError('firstName y lastName son requeridos');
  if (!VALID_ROLES.includes(role))  throw new ValidationError(`role inválido. Válidos: ${VALID_ROLES.join(', ')}`);
  if (!VALID_WORK_GROUPS.includes(workGroup)) {
    throw new ValidationError(`workGroup inválido. Válidos: ${VALID_WORK_GROUPS.join(', ')}`);
  }
  if (role !== 'SUPER_ADMIN' && !companyId) {
    throw new ValidationError('companyId es requerido para roles distintos a SUPER_ADMIN');
  }
  if (companyId && !/^[0-9a-f-]{36}$/i.test(companyId)) {
    throw new ValidationError('companyId UUID inválido');
  }

  // Módulos EXTRA (además de los del grupo), opcionales al dar de alta: un cliente
  // puede querer solo "facturación + contabilidad" u otro solo "nómina". Aditivo y
  // se valida contra el catálogo (igual que el PUT de permisos).
  const { GROUP_MODULES } = await import('../../middleware/permissions');
  const validosMod = new Set<string>((GROUP_MODULES as any).ADMIN_ALL || []);
  const rawExtra: any[] = Array.isArray(req.body?.extraModules) ? req.body.extraModules : [];
  const extraModules: string[] = Array.from(new Set(rawExtra.map((m) => String(m))));
  const invalidMod = extraModules.filter((m) => !validosMod.has(m));
  if (invalidMod.length) throw new ValidationError(`Módulos desconocidos: ${invalidMod.join(', ')}`);

  const dup = await query('SELECT 1 FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1', [email]);
  if (dup.rowCount! > 0) throw new ConflictError('Ya existe un usuario con ese email');

  const tempPass = generateTemporaryPassword();
  const hash     = await bcrypt.hash(tempPass, 10);

  const r = await query<any>(
    `INSERT INTO users (email, first_name, last_name, password_hash, role, work_group,
                        extra_modules, company_id, is_active, password_change_required, created_by_user_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true, true, $9)
     RETURNING id, email, role, work_group, company_id, password_change_required, created_at`,
    [email.toLowerCase(), firstName, lastName, hash, role, workGroup,
     extraModules,
     role === 'SUPER_ADMIN' ? null : companyId,
     req.user!.userId]
  );
  const user = r.rows[0];
  await audit(req, { action: 'USER_CREATED', targetKind: 'user', targetId: user.id,
    payload: { email, role, companyId } });

  // Devolvemos la contraseña temporal UNA VEZ — el operador debe comunicársela al usuario
  res.status(201).json({
    success: true,
    message: 'Usuario creado. Comparte la contraseña temporal y se forzará cambio en el primer login.',
    data: { ...user, temporary_password: tempPass },
  });
}));

/* ────────────────────────  UPDATE  ──────────────────────── */
router.put('/:id', asyncHandler(async (req: Request, res: Response) => {
  const { firstName, lastName, role, companyId, workGroup } = req.body as any;
  const fields: string[] = [];
  const params: any[] = [];
  const push = (f: string, v: any) => { params.push(v); fields.push(`${f} = $${params.length}`); };

  if (firstName) push('first_name', firstName);
  if (lastName)  push('last_name',  lastName);
  if (role) {
    if (!VALID_ROLES.includes(role)) throw new ValidationError('role inválido');
    push('role', role);
  }
  if (workGroup) {
    const wg = String(workGroup).toUpperCase();
    if (!VALID_WORK_GROUPS.includes(wg)) throw new ValidationError('workGroup inválido');
    push('work_group', wg);
  }
  if (companyId !== undefined) push('company_id', companyId || null);

  if (fields.length === 0) throw new ValidationError('Nada que actualizar');
  params.push(req.params.id);
  const r = await query<any>(
    `UPDATE users SET ${fields.join(', ')}, updated_at = NOW()
      WHERE id = $${params.length} RETURNING id, email, role, company_id`,
    params
  );
  if (r.rows.length === 0) throw new NotFoundError('Usuario no encontrado');
  await audit(req, { action: 'USER_UPDATED', targetKind: 'user', targetId: req.params.id,
    payload: { firstName, lastName, role, companyId } });
  res.json({ success: true, data: r.rows[0] });
}));

/* ────────────────────────  BORRADO DEFINITIVO  ────────────────────────
 * DELETE /admin/users/:id?confirmEmail=...
 *
 * Solo borra usuarios SIN historial. No es una limitación técnica que haya que
 * sortear: es la regla correcta.
 *
 * Ocho tablas referencian users(id) con ON DELETE NO ACTION —
 * companies.csd_uploaded_by_user_id, service_contracts.signed_by_user,
 * sw_manifests.signed_by_user, pos_sales.sold_by, monthly_invoicing.generated_by,
 * prepaid_stamp_purchases.granted_by, users.created_by_user_id y
 * users.monitoring_set_by. Borrar a quien firmó un contrato o subió un CSD
 * destruiría la evidencia de QUIÉN lo hizo, en un sistema que debe conservar
 * rastro fiscal 5 años.
 *
 * Por eso: si el usuario tiene historial, se rechaza con el detalle de qué lo
 * ata y se sugiere darlo de baja (soft), que preserva la auditoría. El borrado
 * real queda para el caso legítimo: el usuario capturado por error que nunca
 * operó.
 *
 * audit_log, user_activity_log y xml_imports son ON DELETE SET NULL: conservan
 * `user_email`, así que el rastro sobrevive al borrado aunque se pierda el id.
 */
router.delete('/:id', asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ValidationError('id inválido');

  const uR = await query<any>('SELECT id, email, role, is_active FROM users WHERE id = $1', [id]);
  if (uR.rows.length === 0) throw new NotFoundError('Usuario no encontrado');
  const user = uR.rows[0];

  // PASO EXTRA de seguridad: el borrado DEFINITIVO solo aplica a usuarios ya
  // DESHABILITADOS. Primero se da de baja (soft, reversible), luego se elimina.
  if (user.is_active) {
    throw new ValidationError('Primero deshabilita al usuario; el borrado definitivo solo aplica a usuarios deshabilitados.');
  }

  // Confirmación server-side: hay que escribir el email exacto. Mismo patrón
  // que el borrado de empresa — la fricción es deliberada.
  const confirmEmail = String(req.query.confirmEmail || req.body?.confirmEmail || '').toLowerCase().trim();
  if (confirmEmail !== String(user.email).toLowerCase()) {
    throw new ValidationError(
      `Para borrar definitivamente escribe el correo exacto del usuario: ${user.email}`
    );
  }

  // Nadie se borra a sí mismo: quedarías fuera de tu propia plataforma.
  if (id === req.user!.userId) {
    throw new ValidationError('No puedes borrar tu propio usuario');
  }

  // ¿Qué lo ata? Se consulta ANTES para dar un error útil en vez de un
  // "violación de llave foránea" que no le dice nada al operador.
  const blockers: Array<{ que: string; n: number }> = [];
  const count = async (label: string, sql: string) => {
    const r = await query<{ n: string }>(sql, [id]);
    const n = parseInt(r.rows[0]?.n || '0', 10);
    if (n > 0) blockers.push({ que: label, n });
  };
  await count('subió el CSD de una empresa', 'SELECT COUNT(*) n FROM companies WHERE csd_uploaded_by_user_id = $1');
  await count('firmó el contrato de servicios', 'SELECT COUNT(*) n FROM service_contracts WHERE signed_by_user = $1');
  await count('firmó un manifiesto del PAC', 'SELECT COUNT(*) n FROM sw_manifests WHERE signed_by_user = $1');
  // La columna es user_id, no sold_by: al fusionar los dos productos el
  // esquema de pos_sales convergió en el de ALMACÉN (ver la migración
  // 2026-07-28_fusion_pos_unificado.sql). Con el nombre viejo, intentar
  // borrar un usuario reventaba con "column sold_by does not exist".
  await count('registró ventas en el punto de venta', 'SELECT COUNT(*) n FROM pos_sales WHERE user_id = $1');
  await count('generó una facturación mensual', 'SELECT COUNT(*) n FROM monthly_invoicing WHERE generated_by = $1');
  await count('otorgó timbres prepago', 'SELECT COUNT(*) n FROM prepaid_stamp_purchases WHERE granted_by = $1');
  await count('creó otros usuarios', 'SELECT COUNT(*) n FROM users WHERE created_by_user_id = $1');
  await count('configuró el monitoreo de otros usuarios', 'SELECT COUNT(*) n FROM users WHERE monitoring_set_by = $1');

  if (blockers.length > 0) {
    throw new ConflictError(
      `No se puede borrar a ${user.email}: tiene historial que es evidencia y debe conservarse (` +
      blockers.map((b) => `${b.que}: ${b.n}`).join('; ') +
      `). Dalo de baja en vez de borrarlo: deja de poder entrar y se preserva la auditoría.`
    );
  }

  await query('DELETE FROM users WHERE id = $1', [id]);
  await audit(req, {
    action: 'USER_DELETED', targetKind: 'user', targetId: id,
    payload: { email: user.email, role: user.role },
  });
  logger.warn(`Usuario BORRADO definitivamente: ${user.email} (por ${req.user?.email})`);

  res.json({ success: true, message: `Usuario ${user.email} borrado definitivamente.` });
}));

/* ────────────────────────  RESET PASSWORD  ──────────────────────── */
router.post('/:id/reset-password', asyncHandler(async (req: Request, res: Response) => {
  const tempPass = generateTemporaryPassword();
  const hash = await bcrypt.hash(tempPass, 10);
  const r = await query<any>(
    `UPDATE users SET password_hash = $1, password_change_required = true,
                       failed_login_attempts = 0, locked_until = NULL, updated_at = NOW()
      WHERE id = $2 RETURNING id, email`,
    [hash, req.params.id]
  );
  if (r.rows.length === 0) throw new NotFoundError('Usuario no encontrado');
  await audit(req, { action: 'USER_PASSWORD_RESET', targetKind: 'user', targetId: req.params.id });
  res.json({ success: true, data: { ...r.rows[0], temporary_password: tempPass } });
}));

/* ──────────  RESET PROTEGIDO de un SUPER_ADMIN (código por correo)  ──────────
 * Paso 1: genera un código de 12 dígitos, lo manda al correo de seguridad y lo
 * guarda 15 min. Paso 2: verifica el código y resetea la contraseña. Protege la
 * administración de usuarios de accesos no autorizados. */
router.post('/:id/reset-super/solicitar', asyncHandler(async (req: Request, res: Response) => {
  const u = (await query<any>(`SELECT id, email, role FROM users WHERE id=$1 AND deleted_at IS NULL`, [req.params.id])).rows[0];
  if (!u) throw new NotFoundError('Usuario no encontrado');
  if (u.role !== 'SUPER_ADMIN') throw new ValidationError('Este flujo es sólo para super administradores.');

  const code = String(Math.floor(Math.random() * 1e12)).padStart(12, '0');
  superResetCodes.set(u.id, { code, exp: Date.now() + 15 * 60 * 1000 });
  const correoOculto = SECURITY_EMAIL.replace(/^(.{2}).*(@.*)$/, '$1•••$2');
  try {
    await sendPlainMail({
      to: SECURITY_EMAIL,
      subject: 'NEXO · Código para resetear un super administrador',
      message:
        `Se solicitó RESETEAR la contraseña del super administrador ${u.email}.\n\n` +
        `Código de confirmación (12 dígitos): ${code}\n\n` +
        `Vence en 15 minutos. Si NO fuiste tú, IGNORA este correo y revisa quién tiene acceso a la administración de usuarios.`,
    });
  } catch (e: any) {
    throw new ValidationError(`No se pudo enviar el código al correo de seguridad: ${e?.message || 'revisa el SMTP de la plataforma'}.`);
  }
  await audit(req, { action: 'SUPERADMIN_RESET_CODE_SENT', targetKind: 'user', targetId: u.id });
  res.json({ success: true, data: { correo: correoOculto }, message: 'Código enviado al correo de seguridad.' });
}));

router.post('/:id/reset-super/confirmar', asyncHandler(async (req: Request, res: Response) => {
  const u = (await query<any>(`SELECT id, email, role FROM users WHERE id=$1 AND deleted_at IS NULL`, [req.params.id])).rows[0];
  if (!u) throw new NotFoundError('Usuario no encontrado');
  if (u.role !== 'SUPER_ADMIN') throw new ValidationError('Este flujo es sólo para super administradores.');

  const guardado = superResetCodes.get(u.id);
  const codigo = String(req.body?.codigo || '').trim();
  if (!guardado || guardado.exp < Date.now()) { superResetCodes.delete(u.id); throw new ValidationError('El código venció. Solicita uno nuevo.'); }
  if (codigo !== guardado.code) throw new ValidationError('Código incorrecto.');
  superResetCodes.delete(u.id);

  const tempPass = generateTemporaryPassword();
  const hash = await bcrypt.hash(tempPass, 10);
  await query(
    `UPDATE users SET password_hash=$1, password_change_required=true,
            failed_login_attempts=0, locked_until=NULL, updated_at=NOW() WHERE id=$2`,
    [hash, u.id]);
  await audit(req, { action: 'SUPERADMIN_PASSWORD_RESET', targetKind: 'user', targetId: u.id });
  res.json({ success: true, data: { tempPassword: tempPass }, message: 'Contraseña reseteada.' });
}));

/* ────────────────────────  DISABLE / ENABLE  ──────────────────────── */
router.post('/:id/disable', asyncHandler(async (req: Request, res: Response) => {
  if (req.params.id === req.user!.userId) {
    throw new ValidationError('No puedes deshabilitar tu propia cuenta');
  }
  // Un SUPER_ADMIN es el acceso a la plataforma: no se deshabilita (protegido).
  const tgt = (await query<any>(`SELECT role FROM users WHERE id=$1`, [req.params.id])).rows[0];
  if (tgt?.role === 'SUPER_ADMIN') throw new ValidationError('Un super administrador no se puede deshabilitar.');
  const r = await query<any>(
    `UPDATE users SET is_active = false, disabled_at = NOW(), updated_at = NOW()
      WHERE id = $1 RETURNING id, email, is_active`,
    [req.params.id]
  );
  if (r.rows.length === 0) throw new NotFoundError('Usuario no encontrado');
  await audit(req, { action: 'USER_DISABLED', targetKind: 'user', targetId: req.params.id });
  res.json({ success: true, data: r.rows[0] });
}));

router.post('/:id/enable', asyncHandler(async (req: Request, res: Response) => {
  const r = await query<any>(
    `UPDATE users SET is_active = true, disabled_at = NULL, updated_at = NOW()
      WHERE id = $1 RETURNING id, email, is_active`,
    [req.params.id]
  );
  if (r.rows.length === 0) throw new NotFoundError('Usuario no encontrado');
  await audit(req, { action: 'USER_ENABLED', targetKind: 'user', targetId: req.params.id });
  res.json({ success: true, data: r.rows[0] });
}));

/* ────────────────────────  IMPERSONATE  ────────────────────────
 *  POST /admin/users/:id/impersonate
 *
 *  El SUPER_ADMIN obtiene un JWT que actúa en nombre del usuario target,
 *  pero con un claim `impersonatedBy` que:
 *   · permite al frontend pintar el banner "Estás suplantando a X"
 *   · queda auditado en cada request a través del audit log de cualquier acción
 *
 *  Reglas:
 *   · No se puede impersonar al propio SUPER_ADMIN
 *   · No se puede impersonar a un usuario inactivo
 *   · Token de impersonación tiene ventana corta (config.jwt.expiration) — el
 *     SUPER_ADMIN debe re-impersonar si caduca, lo que vuelve a auditarse
 *   · Auditoría OBLIGATORIA (USER_IMPERSONATED) con IP + UA + ts
 */
router.post('/:id/impersonate', asyncHandler(async (req, res) => {
  if (req.params.id === req.user!.userId) {
    throw new ValidationError('No puedes impersonarte a ti mismo');
  }
  const r = await query<any>(
    `SELECT u.id, u.email, u.role, u.is_active, u.company_id,
            c.business_name, c.rfc
       FROM users u LEFT JOIN companies c ON c.id = u.company_id
      WHERE u.id = $1`,
    [req.params.id]
  );
  if (r.rows.length === 0) throw new NotFoundError('Usuario no encontrado');
  const target = r.rows[0];
  if (!target.is_active) throw new UnauthorizedError('El usuario objetivo está deshabilitado');
  if (target.role === 'SUPER_ADMIN') {
    throw new ValidationError('No se permite impersonar a otro SUPER_ADMIN');
  }

  const impersonationToken = generateToken({
    userId: target.id,
    email: target.email,
    role: target.role,
    companyId: target.company_id,
    impersonatedBy: { userId: req.user!.userId, email: req.user!.email },
  });

  await audit(req, {
    action: 'USER_IMPERSONATED',
    targetKind: 'user',
    targetId: target.id,
    payload: {
      target_email: target.email,
      target_role:  target.role,
      target_company: target.business_name,
    },
  });
  logger.info(`[IMPERSONATE] ${req.user!.email} → ${target.email}`);

  res.json({
    success: true,
    data: {
      token: impersonationToken,
      user: {
        id: target.id, email: target.email, role: target.role,
        companyId: target.company_id,
        impersonatedBy: { userId: req.user!.userId, email: req.user!.email },
      },
    },
  });
}));

/* ══════════════════════════════════════════════════════════════════════════
 * PERMISOS DEL USUARIO — grupo de trabajo + capacidades finas
 *
 * Los mismos datos que gestiona el ADMIN de una empresa en /team, pero desde
 * el panel de plataforma. Existe por separado porque /team los bloquea a
 * propósito para el SUPER_ADMIN: aquel router exige rol ADMIN y filtra por la
 * empresa del JWT, y el SUPER_ADMIN no tiene empresa.
 *
 * Las dos capas son distintas y conviene no confundirlas:
 *   · work_group  → QUÉ PANTALLAS ve (lo decide GROUP_MODULES)
 *   · capacidades → QUÉ PUEDE HACER dentro de ellas (requireCapability)
 * ADMIN, MANAGER y SUPER_ADMIN tienen todas las capacidades por su rol, así
 * que las finas solo tienen sentido para un USER.
 * ══════════════════════════════════════════════════════════════════════════ */

/** GET /admin/users/:id/permissions — estado actual + catálogos para la UI. */
router.get('/:id/permissions', asyncHandler(async (req: Request, res: Response) => {
  const r = await query<any>(
    `SELECT id, email, first_name, last_name, role, work_group, company_id,
            extra_modules, denied_modules
       FROM users WHERE id = $1`,
    [req.params.id]
  );
  if (r.rows.length === 0) throw new NotFoundError('Usuario no encontrado');
  const u = r.rows[0];

  const { CAPABILITIES, CAPABILITY_TEMPLATES, getEffectiveCapabilities } =
    await import('../auth/capabilities');
  const { GROUP_MODULES } = await import('../../middleware/permissions');

  // Otorgamientos explícitos (lo que el operador puede marcar y desmarcar),
  // separados de las efectivas (que incluyen la base que da el rol).
  const granted = await query<{ capability: string }>(
    `SELECT capability FROM user_capabilities WHERE user_id = $1`, [u.id]
  );
  // Módulos HABILITADOS de la empresa del usuario: el acceso REAL es la INTERSECCIÓN
  // (grupo/extra del usuario) ∩ (módulos de la empresa). Se devuelven para que la UI
  // muestre qué bloquea cada módulo y no parezca que «no se guardó».
  const emp = u.company_id ? (await query<any>(
    `SELECT business_name, modulos_habilitados FROM companies WHERE id = $1`, [u.company_id])).rows[0] : null;

  res.json({
    success: true,
    data: {
      user: u,
      work_group: u.work_group,
      /** Módulos que ve hoy con ese grupo — para enseñarlos sin adivinar. */
      modules: (GROUP_MODULES as any)[u.work_group] || [],
      /** Módulos EXTRA otorgados (además del grupo) y TODOS los módulos para elegir. */
      extra_modules: u.extra_modules || [],
      /** Módulos QUITADOS: la única capa que resta, y gana sobre grupo y extra. */
      denied_modules: u.denied_modules || [],
      all_modules: (GROUP_MODULES as any).ADMIN_ALL || [],
      /** Módulos HABILITADOS de la empresa (null = todos). El acceso real = intersección con los del usuario. */
      empresa_nombre: emp?.business_name || null,
      empresa_modulos: (Array.isArray(emp?.modulos_habilitados) && emp!.modulos_habilitados.length) ? emp!.modulos_habilitados : null,
      granted_capabilities: granted.rows.map((x) => x.capability),
      effective_capabilities: await getEffectiveCapabilities(u.id, u.role),
      /** El rol ya se las da todas: la UI desactiva el bloque. */
      capabilities_apply: u.role === 'USER',
      catalog: Object.entries(CAPABILITIES).map(([key, label]) => ({ key, label })),
      templates: Object.entries(CAPABILITY_TEMPLATES).map(([key, t]) => ({
        key, label: t.label, caps: t.caps,
      })),
    },
  });
}));

/** PUT /admin/users/:id/permissions — { workGroup?, capabilities?, extraModules?, deniedModules? } */
router.put('/:id/permissions', asyncHandler(async (req: Request, res: Response) => {
  const { workGroup, capabilities, extraModules, deniedModules } = req.body as any;

  const r = await query<any>('SELECT id, email, role FROM users WHERE id = $1', [req.params.id]);
  if (r.rows.length === 0) throw new NotFoundError('Usuario no encontrado');
  const u = r.rows[0];

  if (workGroup !== undefined) {
    const wg = String(workGroup).toUpperCase();
    if (!VALID_WORK_GROUPS.includes(wg)) {
      throw new ValidationError(`workGroup inválido. Válidos: ${VALID_WORK_GROUPS.join(', ')}`);
    }
    await query('UPDATE users SET work_group = $1, updated_at = NOW() WHERE id = $2', [wg, u.id]);
  }

  // Módulos EXTRA (además del grupo): una persona con varias funciones. Aditivo.
  if (extraModules !== undefined) {
    const { GROUP_MODULES } = await import('../../middleware/permissions');
    const validos = new Set<string>((GROUP_MODULES as any).ADMIN_ALL || []);
    const mods = Array.from(new Set((Array.isArray(extraModules) ? extraModules : []).map((m: any) => String(m))));
    const invalid = mods.filter((m) => !validos.has(m));
    if (invalid.length) throw new ValidationError(`Módulos desconocidos: ${invalid.join(', ')}`);
    await query('UPDATE users SET extra_modules = $1, updated_at = NOW() WHERE id = $2', [mods, u.id]);
  }

  /* Módulos QUITADOS: lo que no ve aunque su grupo se lo dé. Es la vuelta de
   * tuerca que faltaba —hasta hoy sólo se podía sumar—, y sirve para recortar
   * sin inventar un grupo de trabajo nuevo por cada caso. */
  if (deniedModules !== undefined) {
    const { GROUP_MODULES } = await import('../../middleware/permissions');
    const validos = new Set<string>((GROUP_MODULES as any).ADMIN_ALL || []);
    const mods = Array.from(new Set((Array.isArray(deniedModules) ? deniedModules : []).map((m: any) => String(m))));
    const invalid = mods.filter((m) => !validos.has(m));
    if (invalid.length) throw new ValidationError(`Módulos desconocidos: ${invalid.join(', ')}`);
    await query('UPDATE users SET denied_modules = $1, updated_at = NOW() WHERE id = $2', [mods, u.id]);
  }

  if (capabilities !== undefined) {
    if (u.role !== 'USER') {
      throw new ValidationError(
        `${u.email} tiene rol ${u.role}, que ya incluye todas las capacidades operativas. ` +
        'Las capacidades finas solo aplican a usuarios operativos (USER).'
      );
    }
    const { isValidCapability } = await import('../auth/capabilities');
    const caps: string[] = Array.isArray(capabilities) ? capabilities : [];
    const invalid = caps.filter((c) => !isValidCapability(c));
    if (invalid.length) throw new ValidationError(`Capacidades desconocidas: ${invalid.join(', ')}`);

    // Reemplazo completo: la pantalla manda el set final, no un delta.
    await query('DELETE FROM user_capabilities WHERE user_id = $1', [u.id]);
    for (const c of caps) {
      await query(
        `INSERT INTO user_capabilities (user_id, capability, granted_by)
         VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        [u.id, c, req.user!.userId]
      );
    }
  }

  await audit(req, {
    action: 'USER_PERMISSIONS_UPDATED', targetKind: 'user', targetId: u.id,
    payload: { email: u.email, workGroup, capabilities, extraModules, deniedModules },
  });
  res.json({ success: true, message: 'Permisos actualizados' });
}));

logger.info('admin-users routes loaded');

/* ─────────────── EMPRESAS DE UN USUARIO (multi-empresa) ─────────────── */
router.get('/:id/companies', asyncHandler(async (req: Request, res: Response) => {
  res.status(200).json({ success: true, data: await empresasDelUsuario(req.params.id) });
}));

router.post('/:id/companies', asyncHandler(async (req: Request, res: Response) => {
  const { companyId, workGroup } = req.body || {};
  if (!companyId) throw new ValidationError('Indica la empresa a asociar.');
  const empresas = await asociarEmpresa(req.params.id, String(companyId), workGroup);
  res.status(200).json({ success: true, message: 'Empresa asociada al usuario', data: empresas });
}));

router.delete('/:id/companies/:companyId', asyncHandler(async (req: Request, res: Response) => {
  const empresas = await desasociarEmpresa(req.params.id, req.params.companyId);
  res.status(200).json({ success: true, message: 'Se retiró el acceso a esa empresa', data: empresas });
}));

export default router;
