/**
 * Products Routes with SAT Catalog Integration
 */

import { Router, Request, Response } from 'express';
import multer from 'multer';
import * as productsController from './products.controller';
import * as plantilla from './products-plantilla.service';
import * as niveles from './precios-nivel.service';
import * as ventaRapida from './venta-rapida.service';
import { authenticateToken, requireCapability } from '../../middleware/authentication';
import { asyncHandler, ValidationError } from '../../middleware/errorHandler';

const router = Router();
const uploadXlsx = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

/**
 * ESCRIBIR el catálogo pide capacidad, consultarlo no.
 *
 * Hasta hoy cualquier usuario con sesión podía dar de alta, editar o borrar un
 * producto: las rutas sólo pedían estar autenticado. Eso incluye al cajero del
 * punto de venta y al inquilino de la tienda, que no tienen por qué tocar
 * precios ni claves del SAT. `producto:manage` la da el rol (ADMIN, MANAGER) y
 * los grupos que capturan productos —Ventas, Almacén, Compras—; a cualquier
 * otro usuario se le palomea en Usuarios → Permisos.
 *
 * CONSECUENCIA, para que no sorprenda: un USER sin grupo de trabajo, o de un
 * grupo que no la trae (Punto de venta, Tesorería, Nómina, E-commerce), deja
 * de poder dar de alta productos hasta que se la otorguen. LEER no cambia.
 */
const puedeEscribirProductos = requireCapability('producto:manage');

// All routes require authentication
router.use(authenticateToken);

/**
 * GET /api/v1/products/next-sku
 * Preview del siguiente SKU automático "P-N" para la empresa.
 */
router.get(
  '/next-sku',
  asyncHandler(productsController.getNextSku)
);

/**
 * GET /api/v1/products/sat-search?type=prodserv|unidad&q=texto
 * Búsqueda de claves SAT (autocomplete) por código o descripción.
 */
router.get(
  '/sat-search',
  asyncHandler(productsController.searchSAT)
);

/**
 * GET /api/v1/products/plantilla.xlsx
 * Exporta los productos actuales en una plantilla Excel (editable y re-cargable).
 */
router.get('/plantilla.xlsx', asyncHandler(async (req: Request, res: Response) => {
  const companyId = (req as any).user?.companyId;
  if (!companyId) throw new ValidationError('Company ID is required');
  const { buffer, nombre } = await plantilla.plantillaProductosExcel(companyId);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
  res.send(buffer);
}));

/**
 * POST /api/v1/products/importar-plantilla  (multipart: file = .xlsx)
 * Carga productos en lote desde la plantilla Excel (crea/actualiza por SKU).
 */
router.post('/importar-plantilla', puedeEscribirProductos, uploadXlsx.single('file'), asyncHandler(async (req: Request, res: Response) => {
  const companyId = (req as any).user?.companyId;
  if (!companyId) throw new ValidationError('Company ID is required');
  const file = (req as any).file;
  if (!file?.buffer) throw new ValidationError('Sube el archivo Excel (.xlsx) de la plantilla.');
  const data = await plantilla.importarProductosExcel(companyId, file.buffer);
  res.json({ success: true, data });
}));

/**
 * POST /api/v1/products
 * Create product with SAT validation
 */
router.post(
  '/',
  puedeEscribirProductos,
  asyncHandler(productsController.createProduct)
);

/**
 * GET /api/v1/products
 * List products with filters
 */
router.get(
  '/',
  asyncHandler(productsController.listProducts)
);

/**
 * GET /api/v1/products/catalogs/claves
 * Get SAT product classification codes
 */
router.get(
  '/catalogs/claves',
  asyncHandler(productsController.getSATProductCodes)
);

/**
 * GET /api/v1/products/catalogs/units
 * Get SAT measurement units
 */
router.get(
  '/catalogs/units',
  asyncHandler(productsController.getSATUnits)
);

/**
 * GET /api/v1/products/catalogs/taxes
 * Get SAT tax types
 */
router.get(
  '/catalogs/taxes',
  asyncHandler(productsController.getSATTaxes)
);

/**
 * GET /api/v1/products/catalogs/rates
 * Get SAT tax rates
 */
router.get(
  '/catalogs/rates',
  asyncHandler(productsController.getSATRates)
);

/**
 * GET /api/v1/products/search/:clavesat
 * Search products by SAT Clave
 */
router.get(
  '/search/:clavesat',
  asyncHandler(productsController.searchByClavesat)
);

/* ═══════════════════════════════════════════════════════════════════════════
   NIVELES DE PRECIO Y VENTA RAPIDA
   Van ANTES de '/:id': Express toma la primera ruta que casa, y
   '/niveles-precio' tambien casa con '/:id'. Puestas despues, pedirian un
   producto con id "niveles-precio" y contestarian 404.
   ═══════════════════════════════════════════════════════════════════════════ */

/** GET /api/v1/products/niveles-precio — los por cientos de la empresa. */
router.get('/niveles-precio', asyncHandler(async (req: Request, res: Response) => {
  const companyId = (req as any).user?.companyId;
  if (!companyId) throw new ValidationError('Company ID is required');
  res.json({ success: true, data: await niveles.nivelesDeEmpresa(companyId) });
}));

/** PUT /api/v1/products/niveles-precio — cambiarlos. */
router.put('/niveles-precio', puedeEscribirProductos, asyncHandler(async (req: Request, res: Response) => {
  const companyId = (req as any).user?.companyId;
  if (!companyId) throw new ValidationError('Company ID is required');
  const data = await niveles.guardarNivelesDeEmpresa(companyId, req.body?.niveles);
  res.json({ success: true, data });
}));

/**
 * POST /api/v1/products/venta-rapida
 * Da de alta el producto de una venta rapida para FACTURARLA. El mostrador usa
 * la gemela de esta ruta en el modulo del punto de venta, que pide 'pos:sell'
 * en lugar de 'producto:manage': el cajero no administra el catalogo, pero
 * tiene que poder vender lo que el cliente trae en la mano.
 */
router.post('/venta-rapida', puedeEscribirProductos, asyncHandler(async (req: Request, res: Response) => {
  const companyId = (req as any).user?.companyId;
  if (!companyId) throw new ValidationError('Company ID is required');
  const p = await ventaRapida.crearVentaRapida(companyId, req.body || {}, {
    userId: (req as any).user?.userId, email: (req as any).user?.email,
  });
  res.status(201).json({ success: true, data: p });
}));

/**
 * GET /api/v1/products/venta-rapida — las que se han capturado.
 * `pendientes=1` deja solo las que traen la clave generica 01010101.
 */
router.get('/venta-rapida', asyncHandler(async (req: Request, res: Response) => {
  const companyId = (req as any).user?.companyId;
  if (!companyId) throw new ValidationError('Company ID is required');
  const soloPendientes = /^(1|true|si|sí)$/i.test(String(req.query.pendientes || ''));
  const data = await ventaRapida.listarVentasRapidas(
    companyId, Number(req.query.limite) || 100, soloPendientes,
  );
  res.json({ success: true, data });
}));

/**
 * PUT /api/v1/products/venta-rapida/:id/clave-sat — cambiarle la generica por
 * la de verdad. Pide permiso de escribir productos: lo que se esta tocando es
 * el catalogo, no una venta.
 */
router.put('/venta-rapida/:id/clave-sat', puedeEscribirProductos,
  asyncHandler(async (req: Request, res: Response) => {
    const companyId = (req as any).user?.companyId;
    if (!companyId) throw new ValidationError('Company ID is required');
    const data = await ventaRapida.asignarClaveSat(companyId, req.params.id, {
      claveSat: req.body?.claveSat,
      unidadSat: req.body?.unidadSat,
      nombre: req.body?.nombre,
    }, { userId: (req as any).user?.userId, email: (req as any).user?.email });
    res.json({ success: true, data });
  }));

/** GET /api/v1/products/:id/niveles — los cinco escalones de un producto. */
router.get('/:id/niveles', asyncHandler(async (req: Request, res: Response) => {
  const companyId = (req as any).user?.companyId;
  if (!companyId) throw new ValidationError('Company ID is required');
  const data = await niveles.leerNivelesProducto(companyId, req.params.id);
  res.json({ success: true, data });
}));

/** PUT /api/v1/products/:id/niveles — guardarlos y elegir el de mayoreo. */
router.put('/:id/niveles', puedeEscribirProductos, asyncHandler(async (req: Request, res: Response) => {
  const companyId = (req as any).user?.companyId;
  if (!companyId) throw new ValidationError('Company ID is required');
  const data = await niveles.guardarNivelesProducto(companyId, req.params.id, {
    niveles: req.body?.niveles,
    nivelMayoreo: req.body?.nivelMayoreo,
  });
  res.json({ success: true, data });
}));

/**
 * GET /api/v1/products/:id
 * Get product by ID with SAT details
 */
router.get(
  '/:id',
  asyncHandler(productsController.getProduct)
);

/**
 * PUT /api/v1/products/:id
 * Update product with SAT validation
 */
router.put(
  '/:id',
  puedeEscribirProductos,
  asyncHandler(productsController.updateProduct)
);

/**
 * DELETE /api/v1/products/:id
 * Delete product (soft delete)
 */
router.delete(
  '/:id',
  puedeEscribirProductos,
  asyncHandler(productsController.deleteProduct)
);

export default router;
