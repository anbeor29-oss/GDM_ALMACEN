/**
 * /produccion/mano-obra — el reparto de las horas de la gente y la capacidad
 * del mes.
 *
 *  TODO pide `producto:manage`, TAMBIEN VER. Es la unica parte de produccion
 *  donde ver no basta con el modulo Productos: un reparto ensena a que hora
 *  entro y salio cada trabajador y cuanto cuesta su hora. Eso no lo tiene que
 *  ver cualquiera que pueda consultar el catalogo.
 */
import { Router, Request, Response } from 'express';
import { authenticateToken, requireCapability } from '../../middleware/authentication';
import { asyncHandler, ValidationError } from '../../middleware/errorHandler';
import { audit } from '../admin/admin.middleware';
import {
  repartosDe, repartoDe, proponerReparto, ajustarLinea, aplicarReparto,
  anularReparto, descartarReparto, capacidadDelMes,
} from './conversion.service';

const router = Router();
router.use(authenticateToken);

const empresa = (req: Request): string => {
  const id = req.user?.companyId;
  if (!id) throw new ValidationError('No hay empresa en la sesión.');
  return id;
};

const PUEDE = requireCapability('producto:manage');

router.get('/', PUEDE, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await repartosDe(empresa(req)) });
}));

/* Antes que '/:id': con el orden al reves, «capacidad» se leia como un id. */
router.get('/capacidad', PUEDE, asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.query.anio);
  const mes = Number(req.query.mes);
  if (!Number.isInteger(anio) || anio < 2000 || anio > 2100) throw new ValidationError('Hace falta el año.');
  if (!Number.isInteger(mes) || mes < 1 || mes > 12) throw new ValidationError('Hace falta el mes, del 1 al 12.');
  res.json({ success: true, data: await capacidadDelMes(empresa(req), anio, mes) });
}));

router.get('/:id', PUEDE, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await repartoDe(empresa(req), req.params.id) });
}));

router.post('/', PUEDE, asyncHandler(async (req: Request, res: Response) => {
  const datos = await proponerReparto(empresa(req), req.user?.userId, req.body || {});
  await audit(req, {
    action: 'PRODUCCION_REPARTO_PROPONE', targetKind: 'reparto_mano_obra', targetId: datos.id,
    payload: { centroId: req.body?.centroId, desde: req.body?.desde, hasta: req.body?.hasta },
  });
  res.status(201).json({ success: true, data: datos });
}));

router.put('/:id/lineas', PUEDE, asyncHandler(async (req: Request, res: Response) => {
  const datos = await ajustarLinea(empresa(req), req.params.id, req.body || {});
  await audit(req, {
    action: 'PRODUCCION_REPARTO_AJUSTA', targetKind: 'reparto_mano_obra', targetId: req.params.id,
    payload: req.body,
  });
  res.json({ success: true, data: datos });
}));

router.post('/:id/aplicar', PUEDE, asyncHandler(async (req: Request, res: Response) => {
  const datos = await aplicarReparto(empresa(req), req.user?.userId, req.params.id);
  await audit(req, {
    action: 'PRODUCCION_REPARTO_APLICA', targetKind: 'reparto_mano_obra', targetId: req.params.id,
    payload: datos,
  });
  res.json({ success: true, data: datos });
}));

router.post('/:id/anular', PUEDE, asyncHandler(async (req: Request, res: Response) => {
  const datos = await anularReparto(empresa(req), req.user?.userId, req.params.id, req.body?.motivo);
  await audit(req, {
    action: 'PRODUCCION_REPARTO_ANULA', targetKind: 'reparto_mano_obra', targetId: req.params.id,
    payload: { motivo: req.body?.motivo },
  });
  res.json({ success: true, data: datos });
}));

router.delete('/:id', PUEDE, asyncHandler(async (req: Request, res: Response) => {
  const datos = await descartarReparto(empresa(req), req.params.id);
  await audit(req, {
    action: 'PRODUCCION_REPARTO_DESCARTA', targetKind: 'reparto_mano_obra', targetId: req.params.id,
    payload: {},
  });
  res.json({ success: true, data: datos });
}));

export default router;
