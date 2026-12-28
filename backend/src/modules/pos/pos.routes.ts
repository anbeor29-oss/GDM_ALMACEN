/**
 * /pos — punto de venta y cierre del día (Fase 5 ALMACEN).
 *
 *  Vender: cualquier usuario de la empresa (incluye rol USER — cajeros).
 *  Cancelar venta y cerrar el día: ADMIN/MANAGER.
 */

import { Router, Request, Response } from 'express';
import { authenticateToken, authorize, requireCapability } from '../../middleware/authentication';
import { asyncHandler, ValidationError, ForbiddenError } from '../../middleware/errorHandler';
import { requireModule } from '../../middleware/permissions';
import { query } from '../../config/database';
import { enElDiaMx, enMexicoSinZona } from '../../utils/fecha-mx';
import { createSale, cancelSale, closeDay, todayMx } from './pos.service';
import { facturarVenta } from './factura-individual.service';
import {
  estadoDeVenta, procesarCambio, listarMovimientos, ventasRecientes, viaDeVentaPorId,
} from './pos-cambios.service';

const router = Router();
router.use(authenticateToken);
// Sobre la capacidad fina va el grupo de trabajo: un usuario de ALMACEN o de
// TESORERIA no vende en mostrador aunque tenga la capacidad 'pos:sell' de base.
router.use(requireModule('pos'));

function companyId(req: Request): string {
  if (!req.user?.companyId) throw new ValidationError('Company ID is required');
  return req.user.companyId;
}

/**
 * POST /pos/venta-rapida — dar de alta en el mostrador lo que no está en el catálogo.
 *
 * POR QUÉ AQUÍ Y NO SÓLO EN /products
 * La ruta de productos pide 'producto:manage', que el cajero no tiene —y no
 * debe tener: no le toca mover la lista de precios de la casa—. Pero el cliente
 * está enfrente con el artículo en la mano. Esta gemela pide 'pos:sell' y llama
 * al MISMO servicio: da de alta un producto marcado como venta rápida, sin
 * existencias, y lo devuelve listo para el ticket.
 */
router.post(
  '/venta-rapida',
  requireCapability('pos:sell'),
  asyncHandler(async (req: Request, res: Response) => {
    const { crearVentaRapida } = await import('../products/venta-rapida.service');
    const p = await crearVentaRapida(companyId(req), req.body || {}, {
      userId: req.user?.userId, email: req.user?.email,
    });
    res.status(201).json({ success: true, data: p });
  })
);

/** POST /pos/sales — cobrar una venta (descuenta inventario al momento) */
router.post(
  '/sales',
  requireCapability('pos:sell'),
  asyncHandler(async (req: Request, res: Response) => {
    const result = await createSale(companyId(req), req.body, {
      userId: req.user?.userId,
      email: req.user?.email,
    });
    res.status(201).json({ success: true, data: result });
  })
);

/** GET /pos/sales?date=YYYY-MM-DD — ventas del día con partidas */
router.get(
  '/sales',
  asyncHandler(async (req: Request, res: Response) => {
    // Regla #7: "hoy" en horario México, no UTC del servidor
    const day = String(req.query.date || todayMx());
    const r = await query<any>(
      `SELECT s.id, s.folio, s.status, s.payment_form, s.subtotal, s.tax, s.total,
              TO_CHAR(${enMexicoSinZona('s.sold_at')}, 'YYYY-MM-DD HH24:MI') AS sold_at,
              s.user_email, s.global_invoice_id,
              w.code AS warehouse_code,
              COUNT(i.id)::int AS items_count,
              COALESCE(SUM(i.quantity), 0) AS units
         FROM pos_sales s
         JOIN warehouses w ON w.id = s.warehouse_id
         LEFT JOIN pos_sale_items i ON i.pos_sale_id = s.id
        WHERE s.company_id = $1 AND ${enElDiaMx('s.sold_at', '$2::date')}
        GROUP BY s.id, w.code
        ORDER BY s.folio DESC`,
      [companyId(req), day]
    );

    const summary = {
      date: day,
      sales: r.rows.filter((s: any) => s.status !== 'CANCELLED').length,
      cancelled: r.rows.filter((s: any) => s.status === 'CANCELLED').length,
      open: r.rows.filter((s: any) => s.status === 'OPEN').length,
      total: r.rows
        .filter((s: any) => s.status !== 'CANCELLED')
        .reduce((a: number, s: any) => a + Number(s.total), 0),
    };
    res.json({ success: true, data: { sales: r.rows, summary } });
  })
);

/**
 * GET /pos/scan?code=XXXX — UN producto por código de barras (o SKU) EXACTO.
 *
 * Es lo que usa el lector del mostrador: a diferencia de la búsqueda por texto
 * (nombre/SKU/clave con ILIKE), aquí el match es exacto y devuelve un solo
 * producto para agregarlo al carrito al instante. Prioriza el código de barras;
 * cae al SKU si no hay barcode. Leer es de cualquier cajero (como ver ventas).
 */
router.get(
  '/scan',
  asyncHandler(async (req: Request, res: Response) => {
    const code = String(req.query.code || '').trim();
    if (!code) throw new ValidationError('Falta el código a buscar');
    const r = await query<any>(
      `SELECT id, sku, name, base_price, wholesale_price, barcode, stock_quantity
         FROM products
        WHERE company_id = $1 AND deleted_at IS NULL AND is_active = true
          AND (barcode = $2 OR UPPER(sku) = UPPER($2))
        ORDER BY CASE WHEN barcode = $2 THEN 0 ELSE 1 END
        LIMIT 1`,
      [companyId(req), code]
    );
    res.json({ success: true, data: { product: r.rows[0] || null, code } });
  })
);

/** POST /pos/sales/:id/cancel — cancelar (devuelve el stock descontado) */
router.post(
  '/sales/:id/cancel',
  requireCapability('pos:sell'),
  asyncHandler(async (req: Request, res: Response) => {
    const result = await cancelSale(companyId(req), req.params.id, {
      userId: req.user?.userId,
      email: req.user?.email,
    });
    res.json({ success: true, data: result });
  })
);

/** POST /pos/close-day — factura global de las ventas OPEN del día (§ conclusión) */
router.post(
  '/close-day',
  authorize('ADMIN', 'MANAGER', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    const result = await closeDay(companyId(req), req.body?.date, {
      userId: req.user?.userId,
      email: req.user?.email,
    });
    res.json({ success: true, data: result });
  })
);

/**
 * POST /pos/sales/:id/facturar — el cliente pidió su factura.
 *
 * Se emite a su nombre con las partidas reales del ticket y la venta sale de la
 * factura global del día. El inventario NO se vuelve a descontar: los
 * movimientos que ya generó la venta se reapuntan a la factura.
 */
router.post(
  '/sales/:id/facturar',
  requireCapability('pos:sell'),
  asyncHandler(async (req: Request, res: Response) => {
    const { customerId, cfdiUse } = req.body || {};
    if (!customerId) throw new ValidationError('Falta el cliente al que se le factura');
    const r = await facturarVenta({
      companyId: companyId(req),
      saleId: req.params.id,
      customerId,
      cfdiUse,
      user: { userId: req.user?.userId, email: req.user?.email },
    });
    res.json({ success: true, data: r });
  })
);

/* ─────────────────────  CAMBIOS Y DEVOLUCIONES  ───────────────────── */

/**
 * GET /pos/ventas-recientes?dias=7&q=  — para encontrar el ticket del cliente.
 *
 * La lista de la pantalla es sólo de HOY, y un cambio de hace tres días empieza
 * justo por no poder encontrar esa venta. Busca por folio exacto o por producto.
 */
router.get(
  '/ventas-recientes',
  asyncHandler(async (req: Request, res: Response) => {
    const ventas = await ventasRecientes(
      companyId(req),
      Number(req.query.dias || 7),
      String(req.query.q || '')
    );
    res.json({ success: true, data: { ventas } });
  })
);

/** GET /pos/cambios?date=YYYY-MM-DD — los cambios y devoluciones del día */
router.get(
  '/cambios',
  asyncHandler(async (req: Request, res: Response) => {
    const r = await listarMovimientos(companyId(req), req.query.date ? String(req.query.date) : undefined);
    res.json({ success: true, data: r });
  })
);

/**
 * GET /pos/sales/:id/cambio — el ticket, lo que aún puede regresar, y POR DÓNDE
 * va a ir el movimiento (directo o con nota de crédito) ANTES de tocar nada.
 */
router.get(
  '/sales/:id/cambio',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await estadoDeVenta(companyId(req), req.params.id) });
  })
);

/**
 * POST /pos/sales/:id/cambio — hace el cambio o la devolución.
 *
 * Quién puede: el cambio DIRECTO es trabajo de mostrador y lo hace el cajero
 * (`pos:sell`, igual que vender o cancelar una venta del día). El que va con
 * NOTA DE CRÉDITO emite un CFDI a nombre de la empresa, así que pide
 * ADMIN/MANAGER —el mismo nivel que cerrar el día—. Si al cliente le urge y no
 * hay quien autorice, eso se afloja cambiando esta línea, no el motor.
 */
router.post(
  '/sales/:id/cambio',
  requireCapability('pos:sell'),
  asyncHandler(async (req: Request, res: Response) => {
    const via = await viaDeVentaPorId(companyId(req), req.params.id);
    if (via === 'NOTA_CREDITO' && !['ADMIN', 'MANAGER', 'SUPER_ADMIN'].includes(req.user?.role || '')) {
      throw new ForbiddenError(
        'Esa venta ya está facturada: la devolución va con nota de crédito y eso lo autoriza ' +
        'un administrador o el gerente.'
      );
    }
    const r = await procesarCambio(companyId(req), req.params.id, req.body || {}, {
      userId: req.user?.userId,
      email: req.user?.email,
    });
    res.status(201).json({ success: true, data: r });
  })
);

export default router;
