/**
 * /products/:id/fotos — las fotos del producto, desde el menú de Productos.
 *
 * POR QUÉ AQUÍ. Las fotos existían, pero sólo se podían subir desde Comercio
 * Electrónico → Catálogo web, o sea que una empresa que no contrató e-commerce
 * no tenía forma de ponerle foto a un producto. Y la foto no es un asunto de la
 * tienda: es del producto. Desde que hay catálogo web para cotizar, hacía falta
 * del lado de Productos.
 *
 * LA MISMA FOTO, NO OTRA. Se reusa `ec_product_media` y su servicio tal cual.
 * Dos tablas de fotos del mismo producto acabarían discrepando, y entonces
 * habría que explicar cuál es «la buena».
 */
import { Router, Request, Response } from 'express';
import multer from 'multer';
import { authenticateToken, requireCapability } from '../../middleware/authentication';
import { asyncHandler, ValidationError } from '../../middleware/errorHandler';
import * as media from '../ecommerce/ecommerce-media.service';

const router = Router();
router.use(authenticateToken);

/* 8 MB: una foto de teléfono cabe de sobra y el servicio la reduce a 900 px
 * antes de guardarla, así que lo que se recibe no es lo que se almacena. */
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 1 },
});

function companyId(req: Request): string {
  if (!req.user?.companyId) throw new ValidationError('Company ID is required');
  return req.user.companyId;
}

/** GET /products/fotos — todas las del catálogo, por producto. Va ANTES de
 *  `/:id/fotos` por claridad; son patrones distintos, no choca. */
router.get('/fotos', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: { porProducto: await media.fotosDeEmpresa(companyId(req)) } });
}));

/** GET /products/:id/fotos — ids y orden (sin binario). */
router.get('/:id/fotos', asyncHandler(async (req: Request, res: Response) => {
  const imagenes = await media.listarImagenes(companyId(req), req.params.id);
  res.json({ success: true, data: { imagenes } });
}));

/* La foto es parte del producto: subirla o quitarla pide la misma capacidad
 * que editarlo. Verla no pide nada —la sirve el catálogo público—. */
const puedeEscribirProductos = requireCapability('producto:manage');

/** POST /products/:id/fotos — campo «file». */
router.post('/:id/fotos', puedeEscribirProductos, upload.single('file'), asyncHandler(async (req: Request, res: Response) => {
  const buffer = (req.file as any)?.buffer;
  if (!buffer) throw new ValidationError('Elige una imagen.');
  const r = await media.subirImagen(companyId(req), req.params.id, buffer);
  res.status(201).json({ success: true, data: r });
}));

/** DELETE /products/fotos/:mediaId */
router.delete('/fotos/:mediaId', puedeEscribirProductos, asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await media.eliminarImagen(companyId(req), req.params.mediaId) });
}));

export default router;
