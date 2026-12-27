/**
 * /produccion/recetas — fichas tecnicas versionadas y simulador de costo.
 *
 *  Lecturas: quien tenga el modulo Produccion (los pesos del simulador, solo
 *  con `produccion:costos`).
 *  Escrituras: `produccion:recetas`; autorizar una version, `produccion:autorizar`
 *  -quien la captura no se la autoriza-. Una receta decide el costo de todo lo que se
 *  fabrique con ella, y un error no se nota hasta tres meses despues, en el
 *  costo de ventas.
 */

import { Router, Request, Response } from 'express';
import { authenticateToken, requireCapability } from '../../middleware/authentication';
import { asyncHandler, ValidationError } from '../../middleware/errorHandler';
import { audit } from '../admin/admin.middleware';
import {
  recetasDe, versionesDe, contenidoDeVersion, crearReceta, guardarToleranciaMerma,
  agregarInsumo, quitarInsumo, agregarSalida, quitarSalida,
  guardarOperacion, quitarOperacion, autorizarVersion, nuevaVersionDesde, simular,
} from './recetas.service';
import { conversionDeLote } from './conversion.service';
import { exigirCantidad } from './captura';
import { ConversionImposible } from './unidades';

const router = Router();
router.use(authenticateToken);

function companyId(req: Request): string {
  if (!req.user?.companyId) throw new ValidationError('Company ID is required');
  return req.user.companyId;
}

// --- Lectura --------------------------------------------------------------

router.get(
  '/',
  asyncHandler(async (req: Request, res: Response) => {
    const productId = req.query.productId ? String(req.query.productId) : undefined;
    res.json({ success: true, data: await recetasDe(companyId(req), productId) });
  }),
);

router.get(
  '/:recetaId/versiones',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await versionesDe(companyId(req), req.params.recetaId) });
  }),
);

router.get(
  '/versiones/:versionId',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await contenidoDeVersion(companyId(req), req.params.versionId) });
  }),
);

// --- Escritura ------------------------------------------------------------

router.post(
  '/',
  requireCapability('produccion:recetas'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await crearReceta(companyId(req), req.body || {}, req.user?.userId);
    await audit(req, {
      action: 'PRODUCCION_RECETA_CREAR',
      targetKind: 'product',
      targetId: req.body?.productId,
      payload: { nombre: req.body?.nombre, recetaId: r.recetaId },
    });
    res.json({ success: true, data: r });
  }),
);

router.post(
  '/versiones/:versionId/insumos',
  requireCapability('produccion:recetas'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await agregarInsumo(companyId(req), req.params.versionId, req.body || {});
    res.json({ success: true, data: r });
  }),
);

router.delete(
  '/versiones/:versionId/insumos/:insumoId',
  requireCapability('produccion:recetas'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({
      success: true,
      data: await quitarInsumo(companyId(req), req.params.versionId, req.params.insumoId),
    });
  }),
);

router.post(
  '/versiones/:versionId/salidas',
  requireCapability('produccion:recetas'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await agregarSalida(companyId(req), req.params.versionId, req.body || {});
    res.json({ success: true, data: r });
  }),
);

router.delete(
  '/versiones/:versionId/salidas/:salidaId',
  requireCapability('produccion:recetas'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({
      success: true,
      data: await quitarSalida(companyId(req), req.params.versionId, req.params.salidaId),
    });
  }),
);

router.post(
  '/versiones/:versionId/operaciones',
  requireCapability('produccion:recetas'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await guardarOperacion(companyId(req), req.params.versionId, req.body || {});
    res.json({ success: true, data: r });
  }),
);

router.delete(
  '/versiones/:versionId/operaciones/:operacionId',
  requireCapability('produccion:recetas'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({
      success: true,
      data: await quitarOperacion(companyId(req), req.params.versionId, req.params.operacionId),
    });
  }),
);

/** Autorizar: deja de ser borrador y cierra la que estuviera vigente. */
/** Fase 6: la merma normal de la salida principal. Solo en borrador. */
router.put(
  '/versiones/:versionId/tolerancia',
  requireCapability('produccion:recetas'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await guardarToleranciaMerma(companyId(req), req.params.versionId, req.body?.mermaNormalPct ?? null);
    await audit(req, { action: 'PRODUCCION_RECETA_TOLERANCIA', targetKind: 'receta_version',
      targetId: req.params.versionId, payload: r });
    res.json({ success: true, data: r });
  }),
);

router.post(
  '/versiones/:versionId/autorizar',
  requireCapability('produccion:autorizar'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await autorizarVersion(companyId(req), req.params.versionId, req.user?.userId);
    if (!r.yaEstaba) {
      await audit(req, {
        action: 'PRODUCCION_RECETA_AUTORIZAR',
        targetKind: 'receta_version',
        targetId: req.params.versionId,
      });
    }
    res.json({ success: true, data: r });
  }),
);

/** Sacar una version nueva copiando otra. */
router.post(
  '/versiones/:versionId/nueva',
  requireCapability('produccion:recetas'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await nuevaVersionDesde(companyId(req), req.params.versionId, req.user?.userId);
    res.json({ success: true, data: r });
  }),
);

// --- El simulador ---------------------------------------------------------

/**
 * POST /produccion/recetas/versiones/:versionId/simular
 *
 * No guarda nada. Si falta una equivalencia responde 422 con el par de
 * magnitudes, igual que el convertidor: es un dato que nadie ha dado, no un
 * error del servidor.
 */
router.post(
  '/versiones/:versionId/simular',
  asyncHandler(async (req: Request, res: Response) => {
    const { unidad } = req.body || {};
    const cantidad = exigirCantidad(req.body?.cantidad, 'cuánto se va a producir');

    try {
      const r = await simular(
        companyId(req), req.params.versionId, cantidad,
        unidad ? String(unidad) : undefined,
      );
      /* FASE 5. La maquina y la energia, aparte del costo de materiales: el
       * unitario de arriba lo usan las sub-recetas y no se mezcla. Si no se
       * puede calcular se dice por que, sin tumbar la simulacion. */
      let conversion: any = null;
      let conversionError: string | null = null;
      try {
        conversion = await conversionDeLote(
          companyId(req), req.params.versionId, r.cantidadProducir, r.unidadProducir);
      } catch (e: any) {
        conversionError = e?.message || 'No se pudo calcular la máquina y la energía.';
      }
      res.json({ success: true, data: { ...r, conversion, conversionError } });
    } catch (e: any) {
      if (e instanceof ConversionImposible) {
        res.status(422).json({
          success: false,
          message: e.motivo,
          faltaEquivalencia: e.faltaEquivalencia || null,
        });
        return;
      }
      throw e;
    }
  }),
);

export default router;
