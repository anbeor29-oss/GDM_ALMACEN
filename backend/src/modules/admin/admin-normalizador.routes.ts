/**
 * /admin/normalizador — Herramientas de integridad contable · Normalizador del
 * catálogo. Sólo SUPER_ADMIN.
 *
 *   GET /admin/normalizador/barrido         ¿la máscara configurada es la real? (todas)
 *   GET /admin/normalizador/:companyId      el diagnóstico de una empresa
 *
 * DE SÓLO LECTURA, Y NO ES UN DESCUIDO. Es la Etapa 2 del plan: diagnosticar.
 * No hay aquí ninguna ruta que escriba —ni POST, ni PUT, ni DELETE— porque la
 * corrección exige antes simulación, respaldo y autorización, y eso es Etapa 4.
 * Si alguien añade una ruta que modifique, que sea a sabiendas de que se salta
 * tres etapas del plan.
 */
import { Router, Request, Response } from 'express';
import { authenticateToken } from '../../middleware/authentication';
import { asyncHandler } from '../../middleware/errorHandler';
import { requireSuperAdmin } from './admin.middleware';
import * as norm from '../accounting/normalizador-catalogo.service';

const router = Router();
router.use(authenticateToken);
router.use(requireSuperAdmin);

router.get('/barrido', asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await norm.barridoDeMascaras() });
}));

router.get('/:companyId', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await norm.diagnosticar(req.params.companyId) });
}));

export default router;
