/**
 * /admin/satgo — configuración del proveedor fiscal SatGo (sólo SUPER_ADMIN).
 *
 *  GET   /admin/satgo/config      URL base, ambiente, si ya hay API key
 *  PUT   /admin/satgo/config      actualiza URL base / ambiente
 *  POST  /admin/satgo/bootstrap   { portalToken } → CreateKey → guarda la API key PERMANENTE cifrada
 */
import { Router, Request, Response } from 'express';
import { authenticateToken } from '../../middleware/authentication';
import { asyncHandler, ValidationError } from '../../middleware/errorHandler';
import { requireSuperAdmin, audit } from '../admin/admin.middleware';
import * as satgo from './satgo.service';
import * as fx from '../exchange-rates/exchange-rate.service';
import { tokenBanxico } from '../exchange-rates/banxico-token.service';
import * as indicadores from '../accounting/indicadores.service';

const router = Router();
router.use(authenticateToken);
router.use(requireSuperAdmin);

router.get('/config', asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await satgo.getConfig() });
}));

/**
 * GET /admin/satgo/conectores — tablero de TODOS los servicios externos de los
 * que depende NEXO, para vigilar de un vistazo si alguno cambió o dejó de
 * responder (es lo que pidió "coloca todos los conectores, para que se tenga en
 * cuenta cualquier cambio"):
 *   · SAT        — vía SatGo (CIF/CSF, 32-D, IMSS…).
 *   · Banco de México — tipo de cambio FIX/DOF (Art. 20 CFF). Token del SIE.
 *   · INEGI      — INPC (actualización, recargos, pérdidas). Token INEGI_TOKEN.
 * Nunca rompe: cada bloque cae a "sin dato" si su servicio falla.
 */
router.get('/conectores', asyncHandler(async (_req: Request, res: Response) => {
  const satgoCfg = await satgo.getConfig().catch(() => null as any);

  /* Banco de México — tipo de cambio. El token se pregunta al resolvedor, no a
   * `process.env`: también puede estar guardado en la base, capturado desde
   * Facturas → Tipos de cambio. Si aquí se mirara sólo la variable de entorno,
   * este tablero marcaría «sin token» con el token ya puesto. */
  let banxico: any = { token: !!(await tokenBanxico().catch(() => null)) };
  try {
    const log = await fx.getLog(30);
    const ok = log.find((l: any) => l.resultado === 'OK');
    const err = log.find((l: any) => l.resultado === 'ERROR');
    const usd = (await fx.getResumen()).find((r: any) => r.moneda === 'USD');
    banxico = {
      token: !!(await tokenBanxico()),
      ultimaOk: ok?.ejecutadoEn ?? null,
      ultimoError: err ? { cuando: err.ejecutadoEn, detalle: err.detalle } : null,
      usd: usd ? { valor: (usd as any).valor, fecha: (usd as any).fecha, vigente: (usd as any).vigente } : null,
    };
  } catch { /* panel informativo: no debe tumbar nada */ }

  // INEGI — INPC.
  let inegi: any = { token: !!(process.env.INEGI_TOKEN || process.env.INEGI_INPC_URL) };
  try {
    const r = await indicadores.resumen();
    inegi = { token: r.tieneToken, inpc: r.inpc };
  } catch { /* idem */ }

  res.json({
    success: true,
    data: {
      satgo: satgoCfg
        ? { token: !!satgoCfg.tieneKey, baseUrl: satgoCfg.baseUrl, ambiente: satgoCfg.ambiente, bovedaLista: !!satgoCfg.bovedaLista }
        : null,
      banxico,
      inegi,
    },
  });
}));

router.put('/config', asyncHandler(async (req: Request, res: Response) => {
  const data = await satgo.setConfig({ baseUrl: req.body?.baseUrl, ambiente: req.body?.ambiente });
  await audit(req, { action: 'SATGO_CONFIG', targetKind: 'satgo_config', payload: { baseUrl: data.baseUrl, ambiente: data.ambiente } });
  res.json({ success: true, data });
}));

router.post('/bootstrap', asyncHandler(async (req: Request, res: Response) => {
  const data = await satgo.bootstrapApiKey(String(req.body?.portalToken || ''));
  await audit(req, { action: 'SATGO_BOOTSTRAP', targetKind: 'satgo_config' });
  res.json({ success: true, data });
}));

/**
 * POST /admin/satgo/apikey  { apiKey }
 * Pega DIRECTO la API Key permanente de SatGo (p. ej. la misma que ya funciona en
 * otra app de la misma cuenta). Se guarda cifrada y se reinicia el JWT cacheado para
 * que tome efecto al instante. Alternativa al bootstrap cuando ya se tiene la llave.
 */
router.post('/apikey', asyncHandler(async (req: Request, res: Response) => {
  const apiKey = String(req.body?.apiKey || '').trim();
  if (!apiKey) throw new ValidationError('Pega la API Key de SatGo.');
  const data = await satgo.setConfig({ apiKey });
  satgo.resetTokenCache();
  await audit(req, { action: 'SATGO_APIKEY', targetKind: 'satgo_config' });
  res.json({ success: true, data });
}));

/** GET /admin/satgo/probar — prueba la conexión (Auth/token con la API Key).
 *  Devuelve { ok, mensaje } para avisar de inmediato si la llave caducó. */
router.get('/probar', asyncHandler(async (_req: Request, res: Response) => {
  res.json({ success: true, data: await satgo.probarConexion() });
}));

export default router;
