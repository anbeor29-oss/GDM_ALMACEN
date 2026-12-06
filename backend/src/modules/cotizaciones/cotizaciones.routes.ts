/**
 * /cotizaciones — el documento anterior a la factura.
 *
 * Va bajo el módulo `invoices`: quien factura, cotiza. No hay capacidad aparte
 * porque no hay nada que proteger distinto —una cotización no es fiscal y no se
 * timbra—; lo que sí se protege es CONVERTIRLA, que crea una factura de verdad.
 */

import { Router, Request, Response } from 'express';
import { asyncHandler, ValidationError } from '../../middleware/errorHandler';
import * as svc from './cotizaciones.service';
import { pdfDeCotizacion } from './cotizacion-pdf.service';
import { excelDeCotizacion } from './cotizacion-excel.service';

const router = Router();

function companyId(req: Request): string {
  if (!req.user?.companyId) throw new ValidationError('Company ID is required');
  return req.user.companyId;
}

/* ── Catálogos de los tres combos ── */
router.get('/catalogos', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await svc.listarCatalogos(companyId(req)) });
}));

router.post('/catalogos', asyncHandler(async (req: Request, res: Response) => {
  const d = await svc.agregarCatalogo(companyId(req), req.body?.tipo, req.body?.nombre);
  res.status(201).json({ success: true, data: d });
}));

/* ── El pie del formato ── */
router.get('/config', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await svc.leerConfig(companyId(req)) });
}));

router.put('/config', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await svc.guardarConfig(companyId(req), req.body) });
}));

/* El catálogo web NO se configura aquí: vive en `/products/catalogo-web`.
 * Este router está cerrado con el módulo `invoices`, y la opción cuelga del
 * menú de Productos — una empresa con Productos y sin Facturas veía la opción
 * y recibía 403. */

/* ── Las cotizaciones ── */
router.get('/', asyncHandler(async (req: Request, res: Response) => {
  const d = await svc.listar(companyId(req), {
    estado: req.query.estado ? String(req.query.estado) : undefined,
    texto: req.query.texto ? String(req.query.texto) : undefined,
    limite: req.query.limite ? Number(req.query.limite) : undefined,
  });
  res.json({ success: true, data: d });
}));

router.get('/:id', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await svc.obtener(companyId(req), req.params.id) });
}));

router.post('/', asyncHandler(async (req: Request, res: Response) => {
  const d = await svc.guardar(companyId(req), req.body, req.user?.userId);
  res.status(201).json({ success: true, data: d, message: 'Cotización guardada' });
}));

router.put('/:id', asyncHandler(async (req: Request, res: Response) => {
  const d = await svc.guardar(companyId(req), { ...req.body, id: req.params.id }, req.user?.userId);
  res.json({ success: true, data: d, message: 'Cotización guardada' });
}));

router.post('/:id/cancelar', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await svc.cancelar(companyId(req), req.params.id) });
}));

router.delete('/:id', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await svc.eliminar(companyId(req), req.params.id) });
}));

/** Convertir en factura BORRADOR: pide cliente y qué renglones. */
router.post('/:id/facturar', asyncHandler(async (req: Request, res: Response) => {
  const d = await svc.convertirAFactura(companyId(req), req.params.id, {
    customerId: req.body?.customerId,
    lineas: Array.isArray(req.body?.lineas) ? req.body.lineas.map(Number) : undefined,
    paymentForm: req.body?.paymentForm,
    paymentMethod: req.body?.paymentMethod,
    cfdiUse: req.body?.cfdiUse,
  }, req.user?.userId);
  res.status(201).json({
    success: true, data: d,
    message: `Factura ${d.serie}-${d.folio} creada en BORRADOR. Revísala antes de timbrar.`,
  });
}));

/** La misma hoja, en Excel: para la casa, con las cifras como números. */
router.get('/:id/excel', asyncHandler(async (req: Request, res: Response) => {
  const cid = companyId(req);
  const cot = await svc.obtener(cid, req.params.id);
  const xlsx = await excelDeCotizacion(cid, cot);
  res.setHeader('Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition',
    `attachment; filename="COTIZACION-${cot.serie}-${cot.folio}.xlsx"`);
  res.send(xlsx);
}));

/** El papel, tal como se manda al cliente. */
router.get('/:id/pdf', asyncHandler(async (req: Request, res: Response) => {
  const cid = companyId(req);
  const cot = await svc.obtener(cid, req.params.id);
  const pdf = await pdfDeCotizacion(cid, cot);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition',
    `inline; filename="COTIZACION-${cot.serie}-${cot.folio}.pdf"`);
  res.send(pdf);
}));

export default router;
