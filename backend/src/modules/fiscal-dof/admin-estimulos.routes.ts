/**
 * /admin/estimulos-combustibles — revision y aprobacion de lo que el robot leyo
 * del DOF (SOLO SUPER_ADMIN). Cada escritura queda en audit_log y en
 * fiscal_dof_auditoria.
 *
 *   GET  /registros?estado&ejercicio&combustible
 *   GET  /registros/:id/historial
 *   POST /registros/:id/simular
 *   POST /aprobar            { tabla, ids[] }       todos o ninguno
 *   POST /rechazar           { tabla, id, justificacion }
 *   POST /corregir           { tabla, id, cambios, justificacion }
 *   GET  /publicaciones?desde&hasta&tipo
 *   GET  /corridas
 *   POST /ejecutar           { desde?, hasta? }    consulta manual (tope de dias)
 *   POST /importar-historico { anio }              en segundo plano
 *   GET/PUT /config
 */
import { Router, Request, Response } from 'express';
import { authenticateToken } from '../../middleware/authentication';
import { asyncHandler, ValidationError } from '../../middleware/errorHandler';
import { requireSuperAdmin, audit } from '../admin/admin.middleware';
import * as svc from './estimulos.service';

const router = Router();
router.use(authenticateToken);
router.use(requireSuperAdmin);

const tabla = (v: unknown): svc.Tabla => {
  if (v === 'ESTIMULO' || v === 'CUOTA') return v;
  throw new ValidationError('Tabla desconocida.');
};
const usuario = (req: Request) => String(req.user!.userId);
const RX_UUID = /^[0-9a-f-]{36}$/i;
const id = (v: unknown) => { if (typeof v !== 'string' || !RX_UUID.test(v)) throw new ValidationError('Identificador no válido.'); return v; };

router.get('/registros', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await svc.registros({
    estado: req.query.estado ? String(req.query.estado) : undefined,
    ejercicio: req.query.ejercicio ? Number(req.query.ejercicio) : undefined,
    combustible: req.query.combustible ? String(req.query.combustible) : undefined,
  }) });
}));

router.get('/registros/:id/historial', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await svc.historial(id(req.params.id)) });
}));

router.post('/registros/:id/simular', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await svc.simular(id(req.params.id)) });
}));

router.post('/aprobar', asyncHandler(async (req: Request, res: Response) => {
  const t = tabla(req.body?.tabla); const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(id);
  const r = await svc.aprobar(t, ids, usuario(req));
  await audit(req, { action: 'DOF_ESTIMULO_APROBADO', targetKind: t === 'ESTIMULO' ? 'estimulo_combustible' : 'cuota_ieps', targetId: ids[0], payload: { ids } });
  res.json({ success: true, data: r });
}));

router.post('/rechazar', asyncHandler(async (req: Request, res: Response) => {
  const t = tabla(req.body?.tabla); const i = id(req.body?.id);
  const r = await svc.rechazar(t, i, String(req.body?.justificacion || ''), usuario(req));
  await audit(req, { action: 'DOF_ESTIMULO_RECHAZADO', targetKind: t === 'ESTIMULO' ? 'estimulo_combustible' : 'cuota_ieps', targetId: i, payload: { justificacion: req.body?.justificacion } });
  res.json({ success: true, data: r });
}));

router.post('/corregir', asyncHandler(async (req: Request, res: Response) => {
  const t = tabla(req.body?.tabla); const i = id(req.body?.id);
  const r = await svc.corregir(t, i, req.body?.cambios || {}, String(req.body?.justificacion || ''), usuario(req));
  await audit(req, { action: 'DOF_ESTIMULO_CORREGIDO', targetKind: t === 'ESTIMULO' ? 'estimulo_combustible' : 'cuota_ieps', targetId: r.id, payload: { anterior: i, cambios: req.body?.cambios, justificacion: req.body?.justificacion } });
  res.json({ success: true, data: r });
}));

router.get('/publicaciones', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await svc.publicaciones({
    desde: req.query.desde ? String(req.query.desde) : undefined,
    hasta: req.query.hasta ? String(req.query.hasta) : undefined,
    tipo: req.query.tipo ? String(req.query.tipo) : undefined,
  }) });
}));

router.get('/corridas', asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await svc.corridas() });
}));

router.post('/ejecutar', asyncHandler(async (req: Request, res: Response) => {
  const r = await svc.correr({ origen: 'MANUAL', usuarioId: usuario(req),
    desde: req.body?.desde || undefined, hasta: req.body?.hasta || undefined });
  await audit(req, { action: 'DOF_CONSULTA_MANUAL', targetKind: 'dof_corrida', targetId: r.corridaId, payload: { desde: req.body?.desde, hasta: req.body?.hasta } });
  res.json({ success: true, data: r });
}));

router.post('/importar-historico', asyncHandler(async (req: Request, res: Response) => {
  const r = await svc.importarHistorico(Number(req.body?.anio), usuario(req));
  await audit(req, { action: 'DOF_IMPORTAR_HISTORICO', targetKind: 'dof_corrida', targetId: r.corridaId, payload: { anio: req.body?.anio } });
  res.json({ success: true, data: r });
}));

router.get('/config', asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await svc.leerConfig() });
}));

router.put('/config', asyncHandler(async (req: Request, res: Response) => {
  const r = await svc.guardarConfig({
    activo: typeof req.body?.activo === 'boolean' ? req.body.activo : undefined,
    hora: req.body?.hora !== undefined ? String(req.body.hora) : undefined,
    diasAtras: req.body?.diasAtras !== undefined ? Number(req.body.diasAtras) : undefined,
  }, usuario(req));
  await audit(req, { action: 'DOF_CONFIG', targetKind: 'dof_config', payload: req.body });
  res.json({ success: true, data: r });
}));

export default router;
