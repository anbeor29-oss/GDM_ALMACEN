/**
 * /catalogo-web — la API PÚBLICA del catálogo. SIN login.
 *
 * Es la página que la empresa reparte por enlace: cualquiera con la dirección
 * ve los productos y puede pedir una cotización. La configuración —prenderlo,
 * cambiar la dirección, subir fotos— vive del otro lado, en /cotizaciones y
 * /products, que sí piden sesión.
 *
 * NO lleva `router.use(authenticateToken)`. No es un olvido: un router con auth
 * de router mata con 401 todo lo que se monte después (pasó con el storefront;
 * está contado en `app-montaje.test.ts`), y además aquí el 401 sería absurdo:
 * la <img> de un producto no manda cabeceras.
 *
 * El ORDEN de las rutas importa: `/mini/:id` y `/img/:id` van ANTES que
 * `/:slug`, o una foto se interpretaría como el nombre de un catálogo.
 */
import { Router } from 'express';
import { asyncHandler } from '../../middleware/errorHandler';
import { obtenerImagen, obtenerMini } from '../ecommerce/ecommerce-media.service';
import * as svc from './catalogo-web.service';

const router = Router();

/** Un día de caché: la foto es inmutable (si cambia, cambia su id). */
const CACHE = 'public, max-age=86400, immutable';

/** GET /catalogo-web/mini/:mediaId — miniatura para la rejilla. */
router.get('/mini/:mediaId', asyncHandler(async (req, res) => {
  const img = await obtenerMini(req.params.mediaId);
  if (!img) { res.status(404).end(); return; }
  res.set('Content-Type', img.contentType);
  res.set('Cache-Control', CACHE);
  res.send(img.buffer);
}));

/** GET /catalogo-web/img/:mediaId — la foto buena, la que se abre al hacer clic. */
router.get('/img/:mediaId', asyncHandler(async (req, res) => {
  const img = await obtenerImagen(req.params.mediaId);
  if (!img) { res.status(404).end(); return; }
  res.set('Content-Type', img.contentType);
  res.set('Cache-Control', CACHE);
  res.send(img.buffer);
}));

/** GET /catalogo-web/:slug — de quién es el catálogo y qué dice su portada. */
router.get('/:slug', asyncHandler(async (req, res) => {
  const c = await svc.porSlug(req.params.slug);
  res.json({
    success: true,
    data: {
      slug: c.slug, empresa: c.empresa, titulo: c.titulo, mensaje: c.mensaje,
      mostrarPrecios: c.mostrarPrecios,
    },
  });
}));

/** GET /catalogo-web/:slug/productos — la rejilla, paginada. */
router.get('/:slug/productos', asyncHandler(async (req, res) => {
  const c = await svc.porSlug(req.params.slug);
  const d = await svc.productos(c.companyId, {
    texto: String(req.query.texto || ''),
    pagina: Number(req.query.pagina) || 1,
  });
  /* Un catálogo sin precios sigue sirviendo para pedir cotización: se pide
   * justamente para saber el precio. Se quitan aquí, no en la pantalla, para
   * que no viajen al navegador de quien no debe verlos. */
  if (!c.mostrarPrecios) d.productos = d.productos.map((p) => ({ ...p, precio: null as any }));
  res.json({ success: true, data: d });
}));

/** POST /catalogo-web/:slug/cotizacion — el carrito se convierte en cotización. */
router.post('/:slug/cotizacion', asyncHandler(async (req, res) => {
  const r = await svc.pedirCotizacion(req.params.slug, req.body || {});
  res.status(201).json({ success: true, data: r });
}));

export default router;
