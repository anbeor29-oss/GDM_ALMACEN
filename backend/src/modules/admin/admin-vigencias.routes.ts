/**
 * /admin/vigencias — cuándo caduca el certificado de cada cliente (SUPER_ADMIN).
 *
 *   GET /admin/vigencias            la lista, el que caduca antes primero
 *
 * No escribe nada. Es una consulta de lectura sobre `companies` y
 * `sat_credenciales`, pensada para mirarla una vez por semana y adelantarse a
 * la llamada del cliente que ya no puede timbrar.
 */
import { Router, Request, Response } from 'express';
import { authenticateToken } from '../../middleware/authentication';
import { asyncHandler } from '../../middleware/errorHandler';
import { requireSuperAdmin } from './admin.middleware';
import { listarVigencias, resumen } from './admin-vigencias.service';

const router = Router();
router.use(authenticateToken);
router.use(requireSuperAdmin);

router.get('/', asyncHandler(async (req: Request, res: Response) => {
  const soloActivas = String(req.query.soloActivas || '') === 'true';
  const filas = await listarVigencias({ soloActivas });
  res.json({ success: true, data: { filas, resumen: resumen(filas) } });
}));

export default router;
