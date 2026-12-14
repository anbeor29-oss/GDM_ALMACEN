/**
 * /admin/timbres — el inventario de timbres de la plataforma. Sólo SUPER_ADMIN.
 *
 *   GET /admin/timbres            el panel completo (saldo, consumo, proyección)
 *   GET /admin/timbres/empresas   quién gastó más, por mes
 *
 * Es de SÓLO LECTURA a propósito: comprar timbres se hace en el panel del PAC,
 * con una tarjeta y una factura de por medio. Aquí se mira, no se compra.
 */
import { Router, Request, Response } from 'express';
import { authenticateToken } from '../../middleware/authentication';
import { asyncHandler } from '../../middleware/errorHandler';
import { requireSuperAdmin } from './admin.middleware';
import * as inv from './timbres-inventario.service';

const router = Router();
router.use(authenticateToken);
router.use(requireSuperAdmin);

router.get('/', asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await inv.inventario() });
}));

router.get('/empresas', asyncHandler(async (req: Request, res: Response) => {
  const mes = typeof req.query.mes === 'string' ? req.query.mes : undefined;
  res.json({ success: true, data: await inv.consumoPorEmpresa(mes) });
}));

export default router;
