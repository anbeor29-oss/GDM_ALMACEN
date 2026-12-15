/**
 * /admin/normalizador — Herramientas de integridad contable · Normalizador del
 * catálogo. Sólo SUPER_ADMIN.
 *
 *   GET  /admin/normalizador/barrido      ¿la máscara configurada es la real?
 *   GET  /admin/normalizador/:companyId   el diagnóstico de una empresa
 *
 * Y las correcciones, SIEMPRE EN PAREJA: una que dice qué pasaría y otra que lo
 * hace. Nunca hay una ejecución sin su simulación.
 *
 *   POST .../simular-mascara     ·  POST .../adoptar-mascara       (la de la empresa)
 *   POST .../simular-codigos     ·  POST .../normalizar-codigos    (los ya escritos)
 *   POST .../simular-separador   ·  POST .../renumerar-separador   (punto ↔ guion)
 *
 * LAS DOS PRIMERAS RUTAS NO ESCRIBEN NADA: son la Etapa 2 del plan, diagnosticar.
 * Las `simular-*` tampoco.
 *
 * LAS `adoptar-`, `normalizar-` y `renumerar-` SÍ. Son la Etapa 4 —ejecución
 * autorizada—: van en UNA transacción, exigen `confirmar: true` en el cuerpo, y
 * vuelven a simular por dentro antes de escribir, porque entre que alguien miró
 * la pantalla y apretó el botón el catálogo pudo cambiar. Quien añada aquí otra
 * ruta que modifique, que lo haga con el mismo cuidado: simulación primero, una
 * sola transacción, y rastro de quién lo hizo.
 */
import { Router, Request, Response } from 'express';
import { authenticateToken } from '../../middleware/authentication';
import { asyncHandler } from '../../middleware/errorHandler';
import { requireSuperAdmin } from './admin.middleware';
import * as norm from '../accounting/normalizador-catalogo.service';
import * as renum from '../accounting/renumerar-separador.service';
import * as corr from '../accounting/corregir-catalogo.service';
import * as serie from '../accounting/renumerar-serie.service';

/**
 * La bandera que separa mirar de escribir.
 *
 * Un POST se dispara por accidente —un doble clic, un reintento del navegador—
 * mucho más fácil que un POST con una bandera que hay que poner a mano.
 */
function faltaConfirmar(req: Request, res: Response, que: string): boolean {
  if ((req.body || {}).confirmar === true) return false;
  res.status(400).json({
    success: false,
    message: `Falta confirmar. Esta operación ${que}; corre la simulación antes.`,
  });
  return true;
}

/** Quién lo hizo, para el rastro. */
const quien = (req: Request) => {
  const u = (req as any).user || {};
  /* La huella de la simulacion revisada viaja con quien aprieta el boton: el
   * servicio la compara con la del estado de AHORA y se niega si cambio. Asi
   * no se aplica nunca un plan distinto del que se reviso. */
  return { userId: u.id, email: u.email, huella: String((req.body || {}).huella || '') };
};

const router = Router();
router.use(authenticateToken);
router.use(requireSuperAdmin);

router.get('/barrido', asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await norm.barridoDeMascaras() });
}));

router.get('/:companyId', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await norm.diagnosticar(req.params.companyId) });
}));

/* ── 1. La máscara de la empresa: corrige el FUTURO, no toca ningún código. ── */

router.post('/:companyId/simular-mascara', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await corr.simularMascara(req.params.companyId) });
}));

/* SÍ ESCRIBE, pero sólo un campo: ninguna cuenta cambia de código. */
router.post('/:companyId/adoptar-mascara', asyncHandler(async (req: Request, res: Response) => {
  if (faltaConfirmar(req, res, 'cambia la estructura con la que nacerán las cuentas nuevas')) return;
  res.json({ success: true, data: await corr.ejecutarMascara(req.params.companyId, quien(req)) });
}));

/* ── 2. Los códigos ya escritos: corrige el PASADO. ── */

router.post('/:companyId/simular-codigos', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await corr.simularCodigos(req.params.companyId) });
}));

/* SÍ ESCRIBE. */
router.post('/:companyId/normalizar-codigos', asyncHandler(async (req: Request, res: Response) => {
  if (faltaConfirmar(req, res, 'reescribe el código de varias cuentas y sus referencias')) return;
  res.json({ success: true, data: await corr.ejecutarCodigos(req.params.companyId, quien(req)) });
}));

/* ── 3. El separador: punto ↔ guion en todo el catálogo. ── */

router.post('/:companyId/simular-separador', asyncHandler(async (req: Request, res: Response) => {
  const { de, a } = req.body || {};
  res.json({ success: true, data: await renum.simular(req.params.companyId, de, a) });
}));

/* SÍ ESCRIBE. */
router.post('/:companyId/renumerar-separador', asyncHandler(async (req: Request, res: Response) => {
  if (faltaConfirmar(req, res,
    'reescribe el código de todas las cuentas con ese separador y sus referencias')) return;
  const { de, a } = req.body || {};
  res.json({
    success: true,
    data: await renum.ejecutar(req.params.companyId, de, a, quien(req)),
  });
}));

/** POST .../simular-serie - que pasaria si se renumera una familia de cuentas. */
router.post(
  '/:companyId/simular-serie',
  asyncHandler(async (req: Request, res: Response) => {
    const b = req.body || {};
    res.json({ success: true, data: await serie.simularSerie(req.params.companyId, {
      prefijo: String(b.prefijo || ''), base: String(b.base || ''),
      desde: Number(b.desde) || 1, agrupador: String(b.agrupador || ''),
    }) });
  })
);

/** POST .../renumerar-serie - la aplica. Exige confirmacion y la huella revisada. */
router.post(
  '/:companyId/renumerar-serie',
  asyncHandler(async (req: Request, res: Response) => {
    if (faltaConfirmar(req, res, 'renumerar la serie')) return;
    const b = req.body || {};
    res.json({ success: true, data: await serie.ejecutarSerie(req.params.companyId, {
      prefijo: String(b.prefijo || ''), base: String(b.base || ''),
      desde: Number(b.desde) || 1, agrupador: String(b.agrupador || ''),
    }, quien(req)) });
  })
);

export default router;
