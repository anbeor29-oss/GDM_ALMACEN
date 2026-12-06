/**
 * /products/catalogo-web — la configuración del enlace público.
 *
 * POR QUÉ CUELGA DE PRODUCTOS Y NO DE COTIZACIONES. Nació del otro lado, bajo
 * `/cotizaciones`, que está cerrado con el módulo `invoices`. Resultado: la
 * opción aparecía en el menú de Productos (que no pide ese módulo) y al entrar
 * contestaba 403 a una empresa que tiene Productos y no Facturas. El catálogo
 * es el catálogo de PRODUCTOS con fotos; lo que devuelve son cotizaciones, pero
 * eso es su salida, no su puerta.
 *
 * QUIÉN PUEDE QUÉ:
 *   · VER la configuración: cualquiera con sesión en la empresa. Es el enlace
 *     que se reparte; esconderlo no protege nada.
 *   · CAMBIARLA: capacidad `catalogo_web:manage`. Prender el catálogo publica
 *     la lista de precios de la casa a quien tenga la dirección, y eso es una
 *     decisión comercial, no un clic de paso.
 */
import { Router, Request, Response } from 'express';
import { authenticateToken, requireCapability } from '../../middleware/authentication';
import { asyncHandler, ValidationError } from '../../middleware/errorHandler';
import * as cat from '../cotizaciones/catalogo-web.service';

const router = Router();
router.use(authenticateToken);

function companyId(req: Request): string {
  if (!req.user?.companyId) throw new ValidationError('Company ID is required');
  return req.user.companyId;
}

router.get('/catalogo-web', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await cat.leerConfig(companyId(req)) });
}));

router.put('/catalogo-web', requireCapability('catalogo_web:manage'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await cat.guardarConfig(companyId(req), req.body) });
  }));

export default router;
