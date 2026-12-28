/**
 * /produccion/contabilidad — FASE 7 (y el papel de trabajo del piloto, fase 8).
 *
 * Todo es dinero, asi que todo pide `produccion:costos`, menos la lista de
 * papeles y sus cuentas (nombres y codigos, ni un importe): la usa la pestaña
 * Produccion de Asignacion de cuentas.
 *
 * Asentar una poliza queda auditado.
 */
import { Router, Request, Response } from 'express';
import { authenticateToken, requireCapability } from '../../middleware/authentication';
import { asyncHandler, ValidationError } from '../../middleware/errorHandler';
import { audit } from '../admin/admin.middleware';
import {
  rolesConCuenta, ordenesSinPoliza, contabilizarPendientes, contabilizarOrden, asientoDeOrden,
  cuentasDeProduccion, costoVentasDelMes, contabilizarCostoVentas, conciliacionDelMes, saldarPuente,
  cuadreDelMes, exigirPeriodo,
} from './contabilidad.service';
import { nombreRol, pesos } from './contabilidad';
import { papelDeTrabajoExcel } from './papel-trabajo.service';

const router = Router();
router.use(authenticateToken);

const empresa = (req: Request): string => {
  const id = req.user?.companyId;
  if (!id) throw new ValidationError('No hay empresa en la sesión.');
  return id;
};
const COSTOS = 'produccion:costos';
const periodoDe = (src: any) => exigirPeriodo(src?.anio, src?.mes);

router.get('/cuentas',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await rolesConCuenta(empresa(req)) });
  }));

router.get('/pendientes', requireCapability(COSTOS),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await ordenesSinPoliza(empresa(req)) });
  }));

router.post('/pendientes', requireCapability(COSTOS),
  asyncHandler(async (req: Request, res: Response) => {
    const datos = await contabilizarPendientes(empresa(req), req.user?.userId);
    await audit(req, { action: 'PRODUCCION_POLIZAS_PENDIENTES', targetKind: 'produccion_polizas',
      payload: { hechas: datos.hechas.length, pendientes: datos.pendientes.length } });
    res.json({ success: true, data: datos });
  }));

/** Lo que llevaria la poliza de una orden cerrada, con la cuenta de cada renglon. */
router.get('/ordenes/:id/asiento', requireCapability(COSTOS),
  asyncHandler(async (req: Request, res: Response) => {
    const { renglones } = await asientoDeOrden(empresa(req), req.params.id);
    const cuentas = await cuentasDeProduccion(empresa(req));
    res.json({ success: true, data: renglones.map((r) => ({
      rol: r.rol, papel: nombreRol(r.rol), cuenta: cuentas[r.rol] ?? null,
      cargo: pesos(r.cargo), abono: pesos(r.abono), concepto: r.concepto,
    })) });
  }));

router.post('/ordenes/:id', requireCapability(COSTOS),
  asyncHandler(async (req: Request, res: Response) => {
    const datos = await contabilizarOrden(empresa(req), req.params.id, req.user?.userId);
    if (datos.estado === 'HECHA') {
      await audit(req, { action: 'PRODUCCION_POLIZA_ORDEN', targetKind: 'orden_produccion', targetId: req.params.id,
        payload: { folio: datos.folio } });
    }
    res.json({ success: true, data: datos });
  }));

router.get('/costo-ventas', requireCapability(COSTOS),
  asyncHandler(async (req: Request, res: Response) => {
    const { anio, mes } = periodoDe(req.query);
    res.json({ success: true, data: await costoVentasDelMes(empresa(req), anio, mes) });
  }));

router.post('/costo-ventas', requireCapability(COSTOS),
  asyncHandler(async (req: Request, res: Response) => {
    const { anio, mes } = periodoDe(req.body);
    const datos: any = await contabilizarCostoVentas(empresa(req), anio, mes, req.user?.userId);
    if (datos.estado === 'HECHA') {
      await audit(req, { action: 'PRODUCCION_POLIZA_COSTO_VENTA', targetKind: 'produccion_polizas',
        payload: { anio, mes, folio: datos.folio, importe: datos.importe } });
    }
    res.json({ success: true, data: datos });
  }));

router.get('/conciliacion', requireCapability(COSTOS),
  asyncHandler(async (req: Request, res: Response) => {
    const { anio, mes } = periodoDe(req.query);
    res.json({ success: true, data: await conciliacionDelMes(empresa(req), anio, mes) });
  }));

router.post('/conciliacion', requireCapability(COSTOS),
  asyncHandler(async (req: Request, res: Response) => {
    const { anio, mes } = periodoDe(req.body);
    const puente = String(req.body?.puente || '');
    if (puente !== 'MO' && puente !== 'IND') throw new ValidationError('El puente es MO o IND.');
    const datos: any = await saldarPuente(empresa(req), anio, mes, puente, req.user?.userId);
    if (datos.estado === 'HECHA') {
      await audit(req, { action: 'PRODUCCION_POLIZA_PUENTE', targetKind: 'produccion_polizas',
        payload: { anio, mes, puente, folio: datos.folio, importe: datos.importe } });
    }
    res.json({ success: true, data: datos });
  }));

router.get('/cuadre', requireCapability(COSTOS),
  asyncHandler(async (req: Request, res: Response) => {
    const { anio, mes } = periodoDe(req.query);
    res.json({ success: true, data: await cuadreDelMes(empresa(req), anio, mes) });
  }));

/** FASE 8. El papel de trabajo del mes en Excel: cada cifra de NEXO junto a su
 *  formula «a mano», para cuadrar el piloto sin creerle al sistema. */
router.get('/papel-trabajo', requireCapability(COSTOS),
  asyncHandler(async (req: Request, res: Response) => {
    const { anio, mes } = periodoDe(req.query);
    const { buffer, nombre } = await papelDeTrabajoExcel(empresa(req), anio, mes);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(buffer);
  }));

export default router;
