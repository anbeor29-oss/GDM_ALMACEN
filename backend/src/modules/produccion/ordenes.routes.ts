/**
 * Rutas de las ordenes de produccion (fase 4).
 *
 * TRES PERMISOS, cada uno por su motivo:
 *
 *   - Ver: quien tenga el modulo Produccion. Se exige al montar, en `app.ts`;
 *     los importes solo viajan a quien tiene `produccion:costos`.
 *   - Crear, liberar, cancelar: `produccion:ordenes`.
 *   - Autorizar y regresar a borrador: `produccion:autorizar`, el segundo par
 *     de ojos: quien captura no se autoriza solo.
 *   - Sacar y devolver material: `produccion:consumir`, porque baja existencias
 *     de verdad (ERRORES #182: con un permiso de catalogo se podia vaciar el
 *     almacen). La traen Almacen y Produccion.
 *   - Terminar y cerrar: `produccion:cerrar`.
 *
 * Todo lo que mueve existencias queda auditado. No por tramite: un consumo mal
 * capturado deja el almacen mal y hay que poder reconstruir quien lo metio.
 */

import { Router, Request, Response } from 'express';
import { authenticateToken, requireCapability } from '../../middleware/authentication';
import { asyncHandler, ValidationError } from '../../middleware/errorHandler';
import { audit } from '../admin/admin.middleware';
import {
  ordenesDe, ordenDe, crearOrden, editarOrden,
  revisarLiberacion, liberarOrden, consumir, devolver,
  autorizarOrden, regresarABorrador, cancelarOrden, soltarReserva,
  disponibleDe,
} from './ordenes.service';
import { QUE_SIGNIFICA, ESTADOS } from './ordenes';
import { conversionDeOrden } from './conversion.service';
import { revisionDeCierre, revisionesDelMes } from './revision.service';
import {
  estadoDelCierre, entregarParcial, terminarOrden, reanudarOrden, cerrarOrden,
} from './cierre.service';

const router = Router();
router.use(authenticateToken);

const empresa = (req: Request): string => {
  const id = req.user?.companyId;
  if (!id) throw new ValidationError('No hay empresa en la sesión.');
  return id;
};

// ---------------------------------------------------------------------------
// Consultas
// ---------------------------------------------------------------------------

router.get('/',
  asyncHandler(async (req: Request, res: Response) => {
    const datos = await ordenesDe(empresa(req), {
        estado: req.query.estado as string | undefined,
        productId: req.query.productId as string | undefined,
    });
    res.json({ success: true, data: datos });
  }));

/** Que significa cada estado. Lo usa la pantalla para explicarse sola. */
router.get('/estados',
  asyncHandler(async (_req: Request, res: Response) => {
    res.json({
      success: true,
      data: ESTADOS.map((e) => ({ estado: e, queSignifica: QUE_SIGNIFICA[e] })),
    });
  }));

router.get('/disponible',
  asyncHandler(async (req: Request, res: Response) => {
    const { warehouseId, productId, pedido } = req.query as any;
    if (!warehouseId || !productId) {
        res.status(400).json({
          success: false,
          message: 'Hacen falta el almacén y el producto.',
        });
        return;
    }
    const datos = await disponibleDe(empresa(req), warehouseId, productId, pedido);
    res.json({ success: true, data: datos });
  }));

/** FASE 8 (agentes A4 y A5). Las ordenes cerradas del mes con su revision:
 *  cuanto se movio el unitario contra el lote anterior y si la merma se salio
 *  del patron. Solo lee; los importes los quita el filtro de costos. */
router.get('/revision-cierres',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await revisionesDelMes(empresa(req), Number(req.query.anio), Number(req.query.mes)) });
  }));

router.get('/:id/revision',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await revisionDeCierre(empresa(req), req.params.id) });
  }));

router.get('/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const datos = await ordenDe(empresa(req), req.params.id);
    res.json({ success: true, data: datos });
  }));

/** Lo que impediria liberar, SIN liberar. La pantalla lo ensena antes. */
/** FASE 5. Lo que la orden lleva en gente, maquina y energia, ademas del
 *  material. Solo lee: la maquina es estandar y se calcula cada vez. */
router.get('/:id/conversion',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await conversionDeOrden(empresa(req), req.params.id) });
  }));

router.get('/:id/revisar-liberacion',
  asyncHandler(async (req: Request, res: Response) => {
    const datos = await revisarLiberacion(empresa(req), req.params.id);
    res.json({ success: true, data: datos });
  }));

// ---------------------------------------------------------------------------
// Alta y edicion
// ---------------------------------------------------------------------------

router.post('/', requireCapability('produccion:ordenes'),
  asyncHandler(async (req: Request, res: Response) => {
    const datos = await crearOrden(empresa(req), req.user?.userId, req.body);
    await audit(req, {
        action: 'PRODUCCION_ORDEN_ALTA',
        targetKind: 'orden_produccion',
        targetId: datos.id,
        payload: { folio: datos.folio, versionId: req.body.versionId,
                   cantidad: req.body.cantidad },
    });
    res.status(201).json({ success: true, data: datos });
  }));

router.put('/:id', requireCapability('produccion:ordenes'),
  asyncHandler(async (req: Request, res: Response) => {
    const datos = await editarOrden(
        empresa(req), req.user?.userId, req.params.id, req.body);
    await audit(req, {
        action: 'PRODUCCION_ORDEN_EDITA',
        targetKind: 'orden_produccion',
        targetId: req.params.id,
        payload: req.body,
    });
    res.json({ success: true, data: datos });
  }));

// ---------------------------------------------------------------------------
// Cambios de estado
// ---------------------------------------------------------------------------

router.post('/:id/autorizar', requireCapability('produccion:autorizar'),
  asyncHandler(async (req: Request, res: Response) => {
    const datos = await autorizarOrden(empresa(req), req.user?.userId, req.params.id);
    await audit(req, {
        action: 'PRODUCCION_ORDEN_AUTORIZA',
        targetKind: 'orden_produccion',
        targetId: req.params.id,
        payload: {},
    });
    res.json({ success: true, data: datos });
  }));

router.post('/:id/regresar-borrador', requireCapability('produccion:autorizar'),
  asyncHandler(async (req: Request, res: Response) => {
    const datos = await regresarABorrador(empresa(req), req.user?.userId, req.params.id);
    await audit(req, {
        action: 'PRODUCCION_ORDEN_DESAUTORIZA',
        targetKind: 'orden_produccion',
        targetId: req.params.id,
        payload: {},
    });
    res.json({ success: true, data: datos });
  }));

/**
 * Liberar: congela la receta y aparta el material.
 *
 * `aunqueFalteMaterial` existe porque faltar material al liberar es normal — el
 * proveedor entrega el lunes y la orden se prepara el viernes. Lo que no es
 * normal es que el sistema lo deje pasar sin que nadie lo haya visto, asi que
 * hay que pedirlo a proposito.
 */
router.post('/:id/liberar', requireCapability('produccion:ordenes'),
  asyncHandler(async (req: Request, res: Response) => {
    const datos = await liberarOrden(
        empresa(req), req.user?.userId, req.params.id,
        { aunqueFalteMaterial: req.body?.aunqueFalteMaterial === true });
    await audit(req, {
        action: 'PRODUCCION_ORDEN_LIBERA',
        targetKind: 'orden_produccion',
        targetId: req.params.id,
        payload: { insumosCongelados: datos.insumosCongelados,
                   faltantes: datos.faltantes,
                   aunqueFalteMaterial: req.body?.aunqueFalteMaterial === true },
    });
    res.json({ success: true, data: datos });
  }));

router.post('/:id/cancelar', requireCapability('produccion:ordenes'),
  asyncHandler(async (req: Request, res: Response) => {
    const datos = await cancelarOrden(
        empresa(req), req.user?.userId, req.params.id, req.body?.motivo);
    await audit(req, {
        action: 'PRODUCCION_ORDEN_CANCELA',
        targetKind: 'orden_produccion',
        targetId: req.params.id,
        payload: { motivo: req.body?.motivo,
                   reservasSoltadas: datos.reservasSoltadas },
    });
    res.json({ success: true, data: datos });
  }));

// ---------------------------------------------------------------------------
// Consumos — lo que mueve el almacen
// ---------------------------------------------------------------------------

/**
 * Consumir material.
 *
 * `claveEvento` es obligatoria y la manda el cliente: es lo que hace que
 * reintentar no duplique. La pantalla genera una por captura y la reenvia tal
 * cual si hay que reintentar.
 */
router.post('/:id/consumir', requireCapability('produccion:consumir'),
  asyncHandler(async (req: Request, res: Response) => {
    const datos = await consumir(
        empresa(req), req.user?.userId, req.user?.email,
        req.params.id, req.body?.lineas, req.body?.claveEvento);

      /* Un reintento tambien se audita, marcado como tal: si no, la bitacora
       * diria que hubo un solo intento cuando hubo tres, y eso es justo lo que
       * hay que poder ver cuando alguien pregunta que paso. */
    await audit(req, {
        action: datos.yaEstaba ? 'PRODUCCION_CONSUMO_REINTENTO' : 'PRODUCCION_CONSUMO',
        targetKind: 'orden_produccion',
        targetId: req.params.id,
        payload: { clave: datos.clave, movimientos: datos.movimientos.length,
                   yaEstaba: datos.yaEstaba },
    });
    res.json({ success: true, data: datos });
  }));

router.post('/:id/devolver', requireCapability('produccion:consumir'),
  asyncHandler(async (req: Request, res: Response) => {
    const datos = await devolver(
        empresa(req), req.user?.userId, req.user?.email,
        req.params.id, req.body?.lineas, req.body?.claveEvento);
    await audit(req, {
        action: datos.yaEstaba ? 'PRODUCCION_DEVOLUCION_REINTENTO' : 'PRODUCCION_DEVOLUCION',
        targetKind: 'orden_produccion',
        targetId: req.params.id,
        payload: { clave: datos.clave, movimientos: datos.movimientos.length,
                   yaEstaba: datos.yaEstaba },
    });
    res.json({ success: true, data: datos });
  }));

router.delete('/reservas/:id', requireCapability('produccion:ordenes'),
  asyncHandler(async (req: Request, res: Response) => {
    const datos = await soltarReserva(empresa(req), req.user?.userId, req.params.id);
    await audit(req, {
        action: 'PRODUCCION_RESERVA_SUELTA',
        targetKind: 'orden_reserva',
        targetId: req.params.id,
        payload: {},
    });
    res.json({ success: true, data: datos });
  }));

// ---------------------------------------------------------------------------
// Fase 6 — entregar, terminar y cerrar. Todo pide `produccion:cerrar`; ver el
// cierre tambien, porque ensena el costo que se va a fijar (los importes, ademas,
// solo los recibe quien tiene `produccion:costos`).
// ---------------------------------------------------------------------------

router.get('/:id/cierre', requireCapability('produccion:cerrar'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await estadoDelCierre(empresa(req), req.params.id) });
  }));

router.post('/:id/entregar', requireCapability('produccion:cerrar'),
  asyncHandler(async (req: Request, res: Response) => {
    const datos = await entregarParcial(empresa(req), req.user?.userId, req.user?.email, req.params.id, req.body || {});
    await audit(req, {
      action: datos.yaEstaba ? 'PRODUCCION_ENTREGA_REINTENTO' : 'PRODUCCION_ENTREGA',
      targetKind: 'orden_produccion', targetId: req.params.id,
      payload: { clave: datos.clave, yaEstaba: datos.yaEstaba },
    });
    res.json({ success: true, data: datos });
  }));

router.post('/:id/terminar', requireCapability('produccion:cerrar'),
  asyncHandler(async (req: Request, res: Response) => {
    const datos = await terminarOrden(empresa(req), req.user?.userId, req.params.id);
    await audit(req, { action: 'PRODUCCION_TERMINA', targetKind: 'orden_produccion', targetId: req.params.id });
    res.json({ success: true, data: datos });
  }));

router.post('/:id/reanudar', requireCapability('produccion:cerrar'),
  asyncHandler(async (req: Request, res: Response) => {
    const datos = await reanudarOrden(empresa(req), req.user?.userId, req.params.id);
    await audit(req, { action: 'PRODUCCION_REANUDA', targetKind: 'orden_produccion', targetId: req.params.id });
    res.json({ success: true, data: datos });
  }));

/** Con `vistaPrevia: true` calcula y no escribe nada: la pantalla enseña el
 *  costo antes de que alguien lo fije. */
router.post('/:id/cerrar', requireCapability('produccion:cerrar'),
  asyncHandler(async (req: Request, res: Response) => {
    const datos: any = await cerrarOrden(empresa(req), req.user?.userId, req.user?.email, req.params.id, req.body || {});
    if (!datos.vistaPrevia) {
      await audit(req, {
        action: datos.yaEstaba ? 'PRODUCCION_CIERRE_REINTENTO' : 'PRODUCCION_CIERRE',
        targetKind: 'orden_produccion', targetId: req.params.id,
        payload: { yaEstaba: datos.yaEstaba, motivo: req.body?.motivo || null },
      });
    }
    res.json({ success: true, data: datos });
  }));

export default router;
