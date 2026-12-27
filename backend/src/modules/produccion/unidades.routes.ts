/**
 * /produccion/unidades — catalogo de unidades, presentaciones y equivalencias.
 *
 *  Lecturas: cualquiera que pueda ver productos.
 *  Escrituras: quien administra productos. Un factor de conversion decide el
 *  costo de todo lo que se fabrique con ese material, asi que no lo toca
 *  cualquiera.
 */

import { Router, Request, Response } from 'express';
import { authenticateToken, requireCapability } from '../../middleware/authentication';
import { asyncHandler, ValidationError } from '../../middleware/errorHandler';
import { audit } from '../admin/admin.middleware';
import {
  catalogoUnidades, unidad, equivalenciasDe, guardarEquivalencia, revisar,
  presentacionesDe, guardarPresentacion, borrarPresentacion,
  convertirDeProducto, fichaUnidades,
} from './unidades.service';
import { exigirCantidad } from './captura';
import { ConversionImposible } from './unidades';

const router = Router();
router.use(authenticateToken);

function companyId(req: Request): string {
  if (!req.user?.companyId) throw new ValidationError('Company ID is required');
  return req.user.companyId;
}

/** GET /produccion/unidades — el catalogo global, agrupado por magnitud. */
router.get(
  '/',
  asyncHandler(async (_req: Request, res: Response) => {
    res.json({ success: true, data: await catalogoUnidades() });
  }),
);

/** GET /produccion/unidades/:codigo — una unidad suelta. */
router.get(
  '/u/:codigo',
  asyncHandler(async (req: Request, res: Response) => {
    const u = await unidad(req.params.codigo);
    if (!u) throw new ValidationError(`No conozco la unidad "${req.params.codigo}".`);
    res.json({ success: true, data: u });
  }),
);

/**
 * POST /produccion/unidades/revisar — revisa un factor SIN guardarlo.
 * La pantalla lo llama al teclear, para enseñar el peso que saldria.
 */
router.post(
  '/revisar',
  asyncHandler(async (req: Request, res: Response) => {
    const { magnitudDe, magnitudA, factor, ejemplo } = req.body || {};
    if (factor === undefined || factor === null || factor === '') {
      throw new ValidationError('Falta el factor que hay que revisar.');
    }
    res.json({ success: true, data: revisar(magnitudDe, magnitudA, factor, ejemplo) });
  }),
);

/** GET /produccion/unidades/producto/:id — la ficha completa del producto. */
router.get(
  '/producto/:id',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await fichaUnidades(companyId(req), req.params.id) });
  }),
);

// --- Equivalencias --------------------------------------------------------

router.get(
  '/producto/:id/equivalencias',
  asyncHandler(async (req: Request, res: Response) => {
    const eqs = await equivalenciasDe(companyId(req), req.params.id, {
      historial: req.query.historial === 'true',
    });
    res.json({ success: true, data: eqs });
  }),
);

/**
 * POST /produccion/unidades/producto/:id/equivalencias
 *
 * Si el factor sale del rango de cordura y no viene `confirmado: true`,
 * responde 200 con `guardada: false` y el aviso. NO es un error: es la
 * pantalla preguntando si de verdad.
 */
router.post(
  '/producto/:id/equivalencias',
  requireCapability('producto:manage'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await guardarEquivalencia(
      companyId(req), req.params.id, req.body || {}, req.user?.userId,
    );

    if (r.guardada) {
      await audit(req, {
        action: 'PRODUCCION_EQUIVALENCIA_GUARDAR',
        targetKind: 'product',
        targetId: req.params.id,
        payload: {
          de: req.body?.magnitudDe, a: req.body?.magnitudA,
          factor: String(req.body?.factor),
          cerroAnterior: r.cerroAnterior,
          /* Que quede si se guardo pasando por encima de un aviso: si dentro
           * de un ano el costo no cuadra, esto es lo primero que se mira. */
          sobreAviso: r.aviso.nivel === 'revisar',
        },
      });
    }

    res.json({ success: true, data: r });
  }),
);

// --- Presentaciones -------------------------------------------------------

router.get(
  '/producto/:id/presentaciones',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await presentacionesDe(companyId(req), req.params.id) });
  }),
);

router.post(
  '/producto/:id/presentaciones',
  requireCapability('producto:manage'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await guardarPresentacion(
      companyId(req), req.params.id, req.body || {}, req.user?.userId,
    );
    await audit(req, {
      action: 'PRODUCCION_PRESENTACION_CREAR',
      targetKind: 'product',
      targetId: req.params.id,
      payload: { nombre: req.body?.nombre, piezas: req.body?.piezas },
    });
    res.json({ success: true, data: r });
  }),
);

router.delete(
  '/presentaciones/:presentacionId',
  requireCapability('producto:manage'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await borrarPresentacion(companyId(req), req.params.presentacionId);
    if (r.borrada) {
      await audit(req, {
        action: 'PRODUCCION_PRESENTACION_BORRAR',
        targetKind: 'product',
        targetId: req.params.presentacionId,
      });
    }
    res.json({ success: true, data: r });
  }),
);

// --- Conversion -----------------------------------------------------------

/**
 * POST /produccion/unidades/producto/:id/convertir
 *
 * Cuando falta la equivalencia responde 422 con el par de magnitudes, para que
 * la pantalla pueda ofrecer capturarlo ahi mismo. No es un error del servidor:
 * es un dato que nadie ha dado todavia.
 */
router.post(
  '/producto/:id/convertir',
  asyncHandler(async (req: Request, res: Response) => {
    const { desde, hasta, decimales } = req.body || {};
    const cantidad = exigirCantidad(req.body?.cantidad, 'la cantidad a convertir');
    if (!desde || !hasta) throw new ValidationError('Hacen falta las dos unidades.');
    const dec = decimales === undefined ? 6 : Number(decimales);
    if (!Number.isInteger(dec) || dec < 0 || dec > 12) {
      throw new ValidationError('Los decimales van de 0 a 12.');
    }

    try {
      const r = await convertirDeProducto(
        companyId(req), req.params.id, cantidad, desde, hasta, dec);
      res.json({ success: true, data: r });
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
