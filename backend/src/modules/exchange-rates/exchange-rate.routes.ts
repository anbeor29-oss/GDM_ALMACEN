/**
 * exchange-rate.routes — API interna de tipos de cambio.
 *
 *   GET  /exchange-rates                 → cuadro de las 4 monedas
 *   GET  /exchange-rates/log             → bitácora de actualizaciones
 *   GET  /exchange-rates/:moneda         → TC vigente (o de una fecha)
 *   GET  /exchange-rates/:moneda/history → histórico
 *   POST /exchange-rates/update          → forzar consulta a Banxico
 *   POST /exchange-rates/manual          → captura manual
 *   GET  /exchange-rates/banxico/estado  → ¿hay token? (nunca el token)
 *   PUT  /exchange-rates/banxico/token   → capturar/borrar el token
 *
 * Consultar es de cualquier usuario autenticado (la pantalla de factura lo
 * necesita). Escribir es de ADMIN: un tipo de cambio equivocado altera la
 * base gravable de todo lo que se emita ese día.
 */

import { Router, Request, Response } from 'express';
import { authenticateToken } from '../../middleware/authentication';
import { asyncHandler, ValidationError } from '../../middleware/errorHandler';
import {
  getExchangeRate, getHistory, getLog, getResumen,
  setManualRate, updateExchangeRate, updateExchangeRates,
  MONEDAS, type Moneda,
} from './exchange-rate.service';
import {
  estadoTokenBanxico, guardarTokenBanxico, probarTokenBanxico,
} from './banxico-token.service';

const router = Router();
router.use(authenticateToken);

function soloAdmin(req: Request) {
  const rol = req.user?.role;
  if (rol !== 'ADMIN' && rol !== 'SUPER_ADMIN') {
    throw new ValidationError('Solo un administrador puede modificar tipos de cambio');
  }
}

function parseMoneda(v: unknown): Moneda {
  const m = String(v || '').toUpperCase();
  if (!MONEDAS.includes(m as Moneda)) {
    throw new ValidationError(`Moneda no soportada: ${m}. Disponibles: ${MONEDAS.join(', ')}`);
  }
  return m as Moneda;
}

router.get('/', asyncHandler(async (req: Request, res: Response) => {
  res.json({ items: await getResumen(req.query.fecha as string | undefined) });
}));

router.get('/log', asyncHandler(async (req: Request, res: Response) => {
  res.json({ items: await getLog(Number(req.query.limit) || 50) });
}));

/* ── El token de Banxico, capturable desde la pantalla ───────────────────────
 * Sin token no hay actualización automática. Antes sólo se podía poner como
 * variable de entorno en Render —panel de infraestructura y reinicio del
 * servicio—, y quien descubre el problema aquí, en la bitácora, no suele tener
 * ese acceso. El token del SIE es gratuito y se saca del portal de Banxico.
 *
 * NUNCA se devuelve el token. Sólo si hay, de dónde sale y sus últimos 4. */

router.get('/banxico/estado', asyncHandler(async (req: Request, res: Response) => {
  soloAdmin(req);
  res.json(await estadoTokenBanxico());
}));

/** Guarda (o borra, mandando vacío) el token. Se PRUEBA antes de guardar: si
 *  Banxico lo rechaza no se escribe nada, para no dejar un token malo pisando
 *  al que ya estaba sirviendo. Por eso no hay un endpoint de «sólo probar»:
 *  probar sin guardar no serviría de nada —el token guardado no se devuelve,
 *  así que lo único que se puede probar es uno que se acaba de pegar, y ése se
 *  quiere guardar—. Una sola llamada, un solo botón. */
router.put('/banxico/token', asyncHandler(async (req: Request, res: Response) => {
  soloAdmin(req);
  const token = String(req.body?.token ?? '').trim();
  if (!token) {
    await guardarTokenBanxico(null, req.user?.userId);
    res.json({ ok: true, mensaje: 'Token borrado. Se usará la variable de entorno, si existe.' });
    return;
  }
  const prueba = await probarTokenBanxico(token);
  if (!prueba.ok) { res.status(400).json({ ok: false, mensaje: prueba.mensaje }); return; }
  await guardarTokenBanxico(token, req.user?.userId);
  res.json({ ok: true, mensaje: `${prueba.mensaje} Guardado; el reloj de las 5:30 ya lo usará.` });
}));

router.post('/update', asyncHandler(async (req: Request, res: Response) => {
  soloAdmin(req);
  const moneda = req.body?.moneda;
  if (moneda) {
    res.json({ actualizadas: [await updateExchangeRate(parseMoneda(moneda), 'MANUAL')], fallidas: [] });
    return;
  }
  res.json(await updateExchangeRates('MANUAL'));
}));

router.post('/manual', asyncHandler(async (req: Request, res: Response) => {
  soloAdmin(req);
  const { moneda, fecha, valor } = req.body || {};
  const r = await setManualRate(
    parseMoneda(moneda),
    String(fecha || ''),
    Number(valor),
    req.user?.email || 'desconocido',
  );
  res.status(201).json(r);
}));

// Va al final: si estuviera antes, /log y /update entrarían aquí como si
// fueran nombres de moneda.
router.get('/:moneda', asyncHandler(async (req: Request, res: Response) => {
  res.json(await getExchangeRate(parseMoneda(req.params.moneda), req.query.fecha as string | undefined));
}));

router.get('/:moneda/history', asyncHandler(async (req: Request, res: Response) => {
  res.json({ items: await getHistory(parseMoneda(req.params.moneda), Number(req.query.limit) || 60) });
}));

export default router;
