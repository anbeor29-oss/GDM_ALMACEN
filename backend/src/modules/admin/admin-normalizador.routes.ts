/**
 * /admin/normalizador — Herramientas de integridad contable · Normalizador del
 * catálogo. Sólo SUPER_ADMIN.
 *
 *   GET  /admin/normalizador/barrido                    ¿la máscara configurada es la real?
 *   GET  /admin/normalizador/:companyId                 el diagnóstico de una empresa
 *   POST /admin/normalizador/:companyId/simular-separador   qué pasaría (no escribe)
 *   POST /admin/normalizador/:companyId/renumerar-separador SÍ ESCRIBE
 *
 * LAS DOS PRIMERAS NO ESCRIBEN NADA: son la Etapa 2 del plan, diagnosticar.
 *
 * LA ÚLTIMA SÍ. Es la Etapa 4 —ejecución autorizada— y existe porque el dueño
 * del sistema la pidió explícitamente para pasar su catálogo de punto a guión.
 * Va en UNA transacción, exige `confirmar: true` en el cuerpo, y vuelve a
 * simular por dentro antes de escribir. Quien añada aquí otra ruta que
 * modifique, que lo haga con el mismo cuidado: simulación primero, una sola
 * transacción, y rastro de quién lo hizo.
 */
import { Router, Request, Response } from 'express';
import { authenticateToken } from '../../middleware/authentication';
import { asyncHandler } from '../../middleware/errorHandler';
import { requireSuperAdmin } from './admin.middleware';
import * as norm from '../accounting/normalizador-catalogo.service';
import * as renum from '../accounting/renumerar-separador.service';

const router = Router();
router.use(authenticateToken);
router.use(requireSuperAdmin);

router.get('/barrido', asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await norm.barridoDeMascaras() });
}));

router.get('/:companyId', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await norm.diagnosticar(req.params.companyId) });
}));

/* Qué pasaría. No escribe. */
router.post('/:companyId/simular-separador', asyncHandler(async (req: Request, res: Response) => {
  const { de, a } = req.body || {};
  res.json({ success: true, data: await renum.simular(req.params.companyId, de, a) });
}));

/* SÍ ESCRIBE. Pide `confirmar: true` a propósito: un POST se dispara por
 * accidente mucho más fácil que un POST con una bandera que hay que escribir. */
router.post('/:companyId/renumerar-separador', asyncHandler(async (req: Request, res: Response) => {
  const { de, a, confirmar } = req.body || {};
  if (confirmar !== true) {
    return res.status(400).json({
      success: false,
      message: 'Falta confirmar. Esta operaci\u00f3n reescribe el c\u00f3digo de todas las cuentas ' +
               'con ese separador y sus referencias; corre la simulaci\u00f3n antes.',
    });
  }
  const u = (req as any).user || {};
  const data = await renum.ejecutar(req.params.companyId, de, a, { userId: u.id, email: u.email });
  return res.json({ success: true, data });
}));

export default router;
