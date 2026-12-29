/**
 * /suministros — compras del centro de trabajo que no pasan por almacén
 * (cafetería, papelería, limpieza, higiene, botiquín). Ver suministros.service.
 *
 *  Lectura: cualquier usuario con el módulo de compras.
 *  Altas, conteo, pedidos y recepción: `purchasing:capture`.
 *  Multi-tenant estricto por company_id del JWT.
 */
import { Router, Request, Response } from 'express';
import { authenticateToken, requireCapability } from '../../middleware/authentication';
import { asyncHandler, ValidationError } from '../../middleware/errorHandler';
import {
  listarSuministros, crearSuministro, editarSuministro, archivarSuministro,
  crearPedidos, listarPedidos, cambiarEstadoPedido, CATEGORIAS_SUMINISTRO,
} from './suministros.service';

const router = Router();
router.use(authenticateToken);

function companyId(req: Request): string {
  if (!req.user?.companyId) throw new ValidationError('Company ID is required');
  return req.user.companyId;
}

router.get('/', asyncHandler(async (req: Request, res: Response) => {
  const margen = Number.isFinite(Number(req.query.margen))
    ? Math.max(0, Math.trunc(Number(req.query.margen))) : 2;
  res.json({
    success: true,
    data: { suministros: await listarSuministros(companyId(req), margen), categorias: CATEGORIAS_SUMINISTRO },
  });
}));

router.get('/pedidos', asyncHandler(async (req: Request, res: Response) => {
  res.json({
    success: true,
    data: { pedidos: await listarPedidos(companyId(req), req.query.incluirCerrados === 'true') },
  });
}));

router.post('/pedidos', requireCapability('purchasing:capture'),
  asyncHandler(async (req: Request, res: Response) => {
    const creados = await crearPedidos(companyId(req), req.body?.items, req.user?.email, req.body?.notas);
    res.status(201).json({ success: true, data: { pedidos: creados } });
  }));

router.put('/pedidos/:id/estado', requireCapability('purchasing:capture'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await cambiarEstadoPedido(companyId(req), req.params.id, req.body?.estado) });
  }));

router.post('/', requireCapability('purchasing:capture'),
  asyncHandler(async (req: Request, res: Response) => {
    res.status(201).json({ success: true, data: await crearSuministro(companyId(req), req.body || {}) });
  }));

router.put('/:id', requireCapability('purchasing:capture'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await editarSuministro(companyId(req), req.params.id, req.body || {}) });
  }));

router.delete('/:id', requireCapability('purchasing:capture'),
  asyncHandler(async (req: Request, res: Response) => {
    await archivarSuministro(companyId(req), req.params.id);
    res.json({ success: true });
  }));

export default router;
