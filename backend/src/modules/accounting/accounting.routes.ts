/**
 * /accounting — catálogo de cuentas, ejercicios y periodos (Fase 1 contable).
 *
 *  Lectura del catálogo: cualquier usuario que alcance el módulo 'contabilidad'.
 *  Alta y edición de cuentas: capacidad 'contabilidad:catalogo'.
 *  Activar contabilidad / sembrar referencias: sólo ADMIN y SUPER_ADMIN.
 *
 * ── POR QUÉ LA SIEMBRA DE REFERENCIAS NO ES POR EMPRESA ──
 * Las NIF y el Anexo 24 son del país, no de la empresa: la ruta que las siembra
 * es de plataforma. Ponerla por empresa haría que la tercera empresa tuviera un
 * Anexo 24 distinto al de la primera sin que nadie lo notara.
 */

import { Router, Request, Response } from 'express';
import { authenticateToken, requireCapability, authorize } from '../../middleware/authentication';
import { asyncHandler, ValidationError, NotFoundError } from '../../middleware/errorHandler';
import * as catalogo from './catalogo.service';
import * as antidup from './antiduplicados.service';
import * as balanza from './balanza-lector.service';
import * as mapeador from './mapeador-sat.service';
import * as motorNif from './nif-motor.service';
import * as estados from './estados-financieros.service';
import * as periodos from './periodos.service';
import * as polizas from './polizas.service';
import { exportarLibroDiarioExcel } from './libro-diario-excel.service';
import * as terceros from './catalogo-terceros.service';
import * as ventas from './ventas-cuentas.service';
import * as compras from './compras-cuentas.service';
import * as activos from './activos-fijos.service';
import * as activosExport from './activos-export.service';
import * as estimulosDof from '../fiscal-dof/estimulos.service';
import * as reportesExport from './reportes-export.service';
import * as contpaqi from './contpaqi-import.service';
import * as cambioCuenta from './cambio-cuenta.service';
import * as autoAsignar from './auto-asignar-cuentas.service';
import * as apertura from './apertura.service';
import * as diagnosticoCfdi from './diagnostico-cfdi.service';
import * as opinionCumpl from './opinion-cumplimiento.service';
import * as cedulas from './cedulas-fiscales.service';
import * as estimuloDiesel from './estimulo-diesel.service';
import * as dieselExport from './estimulo-diesel-export';
import * as estimuloMarino from './estimulo-marino.service';
import * as estimuloCasetas from './estimulo-casetas.service';
import * as estimuloAgro from './estimulo-agro.service';
import { cedulaRetenciones } from './retenciones.service';
import * as validacion from './validacion-contable.service';
import * as especiales from './reportes-especiales.service';
import * as balanceGeneral from './balance-general.service';
import * as erContable from './estado-resultados-contable.service';
import * as indicadores from './indicadores.service';
import * as ejerciciosNomina from '../nomina/ejercicios.service';
import * as fuentes from '../nomina/fuentes-oficiales.service';
import * as contpaqiTxt from './contpaqi-txt.service';
import * as plantillas from './plantillas-cuentas.service';
import * as contalink from './contalink-import.service';
import { crearImportJob, getImportJob, correrImportEnFondo } from './import-jobs';
import * as cierre from './cierre-ejercicio.service';
import * as reparar from './reparar-enlaces.service';
import * as diotSvc from './diot.service';
import * as contabElec from './contabilidad-electronica.service';
import * as recuperacionCpq from './recuperacion-cpq.service';
import * as cuentasDup from './cuentas-duplicadas.service';
import * as cobranzaRecon from './cobranza-reconstruccion.service';
import * as codif from './codificacion-rfc.service';
import { query } from '../../config/database';
import { indexarCfdi } from '../sat-descarga/descarga.service';
import multer from 'multer';
import archiver from 'archiver';
import * as fs from 'fs';
import * as path from 'path';
import { extraerBinarios } from '../sat-descarga/zip-seguro';

const router = Router();
router.use(authenticateToken);

/* 25 MB (el objetivo pedido era 20): una balanza de 5,000 cuentas en PDF no llega
   ni a la mitad, y deja holgura para catálogos/pólizas CPQ grandes. */
const subir = multer({ storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 } });

/* Respaldo .zip de CPQ: más grande. Un respaldo con .bak pesado se procesa con la
 * herramienta local; aquí entra un .zip de XML (sueltos o exportados de la ADD). */
const subirRespaldo = multer({ storage: multer.memoryStorage(),
  limits: { fileSize: 300 * 1024 * 1024 } });

/* Libro diario / catálogo de Contalink (.xls): un libro de un solo archivo con TODOS los
 * años puede ser grande (≈8 MB por cada 6k pólizas). 120 MB cubre decenas de miles de
 * pólizas sin partir por ejercicios. El parseo va en modo `dense` y hoja por hoja para no
 * cargar todo doble en memoria. */
const subirLibro = multer({ storage: multer.memoryStorage(),
  limits: { fileSize: 120 * 1024 * 1024 } });

function companyId(req: Request): string {
  if (!req.user?.companyId) throw new ValidationError('Company ID is required');
  return req.user.companyId;
}

/* ═══════════════════════════════════════════════════════════════════════════
   REFERENCIAS (plataforma)
   ═══════════════════════════════════════════════════════════════════════════ */

/** POST /accounting/referencias/sembrar — NIF + código agrupador del SAT */
router.post(
  '/referencias/sembrar',
  authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (_req: Request, res: Response) => {
    const r = await catalogo.sembrarReferencias();
    res.json({
      success: true,
      data: {
        ...r,
        /* Se devuelve lo que FALTA, no sólo lo que se sembró: un catálogo
         * incompleto que se reporta como "listo" es el que nadie completa. */
        faltantes: catalogo.faltantesDelAnexo24(),
      },
      message:
        `${r.satSembrados} códigos del Anexo 24 y ${r.nifSembradas} normas NIF. ` +
        `Faltan ~${r.nivel2Pendiente} subcuentas que el resumen no detalla.`,
    });
  })
);

/** GET /accounting/referencias/faltantes — qué falta del Anexo 24 */
router.get(
  '/referencias/faltantes',
  asyncHandler(async (_req: Request, res: Response) => {
    res.json({ success: true, data: { faltantes: catalogo.faltantesDelAnexo24() } });
  })
);

/* ═══════════════════════════════════════════════════════════════════════════
   ACTIVACIÓN
   ═══════════════════════════════════════════════════════════════════════════ */

/** GET /accounting/estado — ¿ya hay catálogo? Sirve para decidir qué se ofrece
 *  en el menú: sin catálogo, sólo arrancar/importar; con catálogo, todo. */
router.get(
  '/estado',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await catalogo.estadoContabilidad(companyId(req)) });
  })
);

/** GET /accounting/periodo-activo — el mes de trabajo (siguiente al último cerrado),
 *  para que las pantallas arranquen ahí en vez del mes del calendario. */
router.get(
  '/periodo-activo',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await periodos.periodoActivo(companyId(req)) });
  })
);

/* ── Indicadores económicos (INPC, UMA, SM, UMI) ─────────────────────────── */

/** GET /accounting/indicadores — INPC más reciente + UMA/SM/UMI/ISR por año. */
router.get(
  '/indicadores',
  asyncHandler(async (_req: Request, res: Response) => {
    res.json({ success: true, data: await indicadores.resumen() });
  })
);

/** GET /accounting/indicadores/evidencia?anio — fuente, vigencia y estado por indicador. */
router.get(
  '/indicadores/evidencia',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await indicadores.evidencia(req.query.anio ? Number(req.query.anio) : undefined) });
  })
);

/** PUT /accounting/indicadores/evidencia/:anio/:indicador — SUPER_ADMIN. No toca valores. */
router.put(
  '/indicadores/evidencia/:anio/:indicador',
  authorize('SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await indicadores.guardarEvidencia(
      Number(req.params.anio), String(req.params.indicador), req.body || {}, String(req.user!.userId)) });
  })
);

/* ── Estimulo fiscal a combustibles (DOF) — SOLO lo aprobado ──────────── */

/** GET /accounting/indicadores/estimulos/vigente?combustible=DIESEL
 *  El registro aprobado que cubre HOY (hora de Mexico) y, aparte, el ultimo
 *  aprobado. Uno vencido nunca se presenta como vigente. */
router.get(
  '/indicadores/estimulos/vigente',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await estimulosDof.vigente(String(req.query.combustible || 'DIESEL')) });
  })
);

/** GET /accounting/indicadores/estimulos?ejercicio&mes&combustible — historico aprobado. */
router.get(
  '/indicadores/estimulos',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await estimulosDof.historico({
      ejercicio: req.query.ejercicio ? Number(req.query.ejercicio) : undefined,
      mes: req.query.mes ? Number(req.query.mes) : undefined,
      combustible: req.query.combustible ? String(req.query.combustible) : undefined,
    }) });
  })
);

/** GET /accounting/indicadores/estimulos/cuotas?anio — cuotas IEPS anuales aprobadas. */
router.get(
  '/indicadores/estimulos/cuotas',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await estimulosDof.cuotasDelAnio(Number(req.query.anio)) });
  })
);

/** POST /accounting/indicadores/estimulos/calcular — estimacion informativa. No guarda. */
router.post(
  '/indicadores/estimulos/calcular',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await estimulosDof.calcular({
      fecha: String(req.body?.fecha || ''), litros: String(req.body?.litros ?? ''),
      precioLitro: req.body?.precioLitro ? String(req.body.precioLitro) : undefined,
      combustible: String(req.body?.combustible || 'DIESEL'),
      uuidCfdi: req.body?.uuidCfdi ? String(req.body.uuidCfdi) : undefined,
    }) });
  })
);

/** GET /accounting/indicadores/inpc — la serie mensual del INPC. */
router.get(
  '/indicadores/inpc',
  asyncHandler(async (req: Request, res: Response) => {
    const limite = Math.min(240, Math.max(1, Number(req.query.limite) || 36));
    res.json({ success: true, data: await indicadores.serieInpc(limite) });
  })
);

/** GET /accounting/indicadores/salarios-conasami/:anio
 *  Baja de CONASAMI la tabla del anio y PROPONE los dos salarios minimos.
 *  No guarda: devuelve lo leido con su evidencia (URL, renglon del PDF, anio
 *  que declara el documento) para que alguien lo coteje. */
router.get(
  '/indicadores/salarios-conasami/:anio',
  authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await fuentes.bajarSalariosConasami(Number(req.params.anio)) });
  })
);

/** POST /accounting/indicadores/tarifa-art96 — lee la tarifa del Art. 96 del
 *  PDF del Anexo 8 de la RMF que suba el usuario.
 *
 *  Se SUBE y no se baja sola porque la ruta del Anexo 8 en el sitio del SAT
 *  lleva la fecha de publicacion en el DOF (Anexo-8-RMF-2026_DOF-28122025.pdf),
 *  que cambia cada anio y no se puede adivinar. Adivinar rutas del SAT es justo
 *  lo que no se hace aqui. */
router.post(
  '/indicadores/tarifa-art96',
  authorize('ADMIN', 'SUPER_ADMIN'),
  subir.single('archivo'),
  asyncHandler(async (req: Request, res: Response) => {
    const f = (req as any).file as { buffer: Buffer } | undefined;
    if (!f?.buffer) throw new ValidationError('Sube el PDF del Anexo 8 de la RMF.');
    const pdf = (await import('pdf-parse')).default as any;
    const d = await pdf(f.buffer);
    res.json({ success: true, data: { tarifa: fuentes.leerTarifaArt96(String(d?.text || '')) } });
  })
);

/** GET /accounting/indicadores/uma-propuesta/:anio — la UMA que sale del INPC.
 *  Es una PROPUESTA calculada con el metodo que publica el INEGI, para
 *  teclearla de un clic y cotejarla contra el boletin. No confirma nada. */
router.get(
  '/indicadores/uma-propuesta/:anio',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await indicadores.propuestaUma(Number(req.params.anio)) });
  })
);

/** PUT /accounting/indicadores/ejercicio/:anio — captura o actualiza UMA, SM y
 *  UMI de un anio (SUPER_ADMIN: son cifras de TODA la plataforma, no de una
 *  empresa). Llama al MISMO servicio que Nomina -> Parametros; no duplica la
 *  logica, solo abre otra puerta, porque esta pantalla vive en Contabilidad y
 *  el router de nomina esta cerrado por requireModule('nomina'). Guardar deja
 *  el anio SIN CONFIRMAR, como siempre. */
router.put(
  '/indicadores/ejercicio/:anio',
  authorize('SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    const anio = Number(req.params.anio);
    await ejerciciosNomina.guardar({ ...(req.body || {}), anio }, req.user?.userId);
    res.json({ success: true, data: await indicadores.resumen() });
  })
);

/** POST /accounting/indicadores/ejercicio/:anio/confirmar — la firma de que
 *  alguien cotejo los numeros contra el DOF / el boletin del INEGI. */
router.post(
  '/indicadores/ejercicio/:anio/confirmar',
  authorize('SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    await ejerciciosNomina.confirmar(Number(req.params.anio), req.user!.userId);
    res.json({ success: true, data: await indicadores.resumen() });
  })
);

/** POST /accounting/indicadores/inpc/actualizar — baja el INPC (ADMIN).
 *  `fuente` opcional ('inegi'|'banxico') fuerza una sola fuente; sin ella, auto. */
router.post(
  '/indicadores/inpc/actualizar',
  authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    const f = String((req.body?.fuente ?? req.query?.fuente) || '').toLowerCase();
    const fuente = f === 'banxico' ? 'banxico' : f === 'inegi' ? 'inegi' : undefined;
    res.json({ success: true, data: await indicadores.actualizarInpc(fuente) });
  })
);

/** POST /accounting/indicadores/inpc/importar — sube el INPC (CSV/XLSX del INEGI), sin token. */
router.post(
  '/indicadores/inpc/importar',
  authorize('ADMIN', 'SUPER_ADMIN'),
  subir.single('archivo'),
  asyncHandler(async (req: Request, res: Response) => {
    const f = (req as any).file as { buffer: Buffer; originalname?: string } | undefined;
    if (!f?.buffer) throw new ValidationError('Sube el archivo del INPC (CSV o XLSX del INEGI).');
    res.json({ success: true, data: await indicadores.importarInpc(f.buffer, f.originalname || 'inpc.csv') });
  })
);

/** POST /accounting/indicadores/actualizacion-recargos — pago extemporáneo (17-A y 21 CFF). */
router.post(
  '/indicadores/actualizacion-recargos',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await indicadores.actualizacionRecargos(req.body || {}) });
  })
);

/** POST /accounting/indicadores/ajuste-inflacion — ajuste anual por inflación (44 LISR). */
router.post(
  '/indicadores/ajuste-inflacion',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await indicadores.ajusteAnualInflacion(req.body || {}) });
  })
);

/** POST /accounting/indicadores/perdida-fiscal — actualización de pérdida fiscal (57 LISR). */
router.post(
  '/indicadores/perdida-fiscal',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await indicadores.perdidaFiscalActualizada(req.body || {}) });
  })
);

/** GET /accounting/cierre/:anio — utilidad/pérdida del ejercicio (sólo cálculo). */
router.get(
  '/cierre/:anio',
  requireCapability('contabilidad:cerrar'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await cierre.determinarResultado(companyId(req), Number(req.params.anio)) });
  })
);

/** GET /accounting/meses-cerrados/:anio — qué meses del año ya tienen cierre. */
router.get(
  '/meses-cerrados/:anio',
  requireCapability('contabilidad:cerrar'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await cierre.mesesCerrados(companyId(req), Number(req.params.anio)) });
  })
);

/** POST /accounting/cierre/:anio/generar — genera/regenera la póliza de cierre (ADMIN). */
router.post(
  '/cierre/:anio/generar',
  authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    const r: any = await cierre.generarPolizaDeCierre(companyId(req), Number(req.params.anio), req.user?.userId, req.body?.cuentaResultadoId || undefined);
    if (r?.error) { res.status(400).json({ success: false, message: r.error }); return; }
    res.json({
      success: true, data: r,
      message: `Cierre ${req.params.anio}: ${r.utilidad ? 'utilidad' : 'pérdida'} ${Math.abs(r.resultado).toFixed(2)} a ${r.cuenta305}` +
        (r.cuenta305Creada ? ' (cuenta creada)' : '') + `. Póliza #${r.folio}.`,
    });
  })
);

/** GET /accounting/cierre/:anio/:mes — utilidad/pérdida del MES (sólo cálculo). */
router.get(
  '/cierre/:anio/:mes',
  requireCapability('contabilidad:cerrar'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await cierre.determinarResultado(companyId(req), Number(req.params.anio), Number(req.params.mes)) });
  })
);

/** POST /accounting/cierre/:anio/:mes/generar — póliza de cierre MENSUAL (ADMIN). */
router.post(
  '/cierre/:anio/:mes/generar',
  authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    const r: any = await cierre.generarPolizaDeCierreMes(companyId(req), Number(req.params.anio), Number(req.params.mes), req.user?.userId, req.body?.cuentaResultadoId || undefined);
    if (r?.error) { res.status(400).json({ success: false, message: r.error }); return; }
    res.json({
      success: true, data: r,
      message: `Cierre ${req.params.mes}/${req.params.anio}: ${r.utilidad ? 'utilidad' : 'pérdida'} ${Math.abs(r.resultado).toFixed(2)} a ${r.cuenta305}` +
        (r.cuenta305Creada ? ' (cuenta creada)' : '') + `. Póliza #${r.folio}.`,
    });
  })
);

/** DELETE /accounting/cierre/:anio/:mes — deshace la póliza de cierre mensual (ADMIN). */
router.delete(
  '/cierre/:anio/:mes',
  authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await cierre.revertirCierreMes(companyId(req), Number(req.params.anio), Number(req.params.mes)) });
  })
);

/** DELETE /accounting/cierre/:anio — deshace la póliza de cierre (ADMIN). */
router.delete(
  '/cierre/:anio',
  authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await cierre.revertirCierre(companyId(req), Number(req.params.anio)) });
  })
);

/** POST /accounting/activar — configuración + ejercicio + 12 periodos + catálogo */
router.post(
  '/activar',
  authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    const anio = Number(req.body.anio);
    if (!anio || anio < 2000 || anio > 2100) {
      throw new ValidationError('Falta el año del ejercicio, o está fuera de rango.');
    }
    const r = await catalogo.activarContabilidad(companyId(req), {
      anio,
      mesInicioEjercicio: req.body.mesInicioEjercicio
        ? Number(req.body.mesInicioEjercicio) : 1,
      metodoValuacionInv: req.body.metodoValuacionInv,
      sembrarCatalogo: req.body.sembrarCatalogo !== false,
      hastaNivel: req.body.hastaNivel === 1 ? 1 : 2,
    });
    res.json({
      success: true,
      data: r,
      message:
        `Ejercicio ${r.anio} listo: ${r.periodos} periodo(s) y ${r.cuentas} cuenta(s).`,
    });
  })
);

/**
 * GET /accounting/mascara — máscara de DESPLIEGUE del código de cuenta (por empresa).
 * PUT /accounting/mascara — la fija. Sólo cambia cómo se VE el código (ej.
 * 21030026 -> 21-03-00-26); el código guardado no se toca. La define el usuario.
 */
router.get(
  '/mascara',
  asyncHandler(async (req: Request, res: Response) => {
    const r = await query<{ mascara_cuenta: string | null }>(
      'SELECT mascara_cuenta FROM companies WHERE id = $1', [companyId(req)]);
    res.json({ success: true, data: { mascara: r.rows[0]?.mascara_cuenta || '' } });
  })
);
router.put(
  '/mascara',
  requireCapability('contabilidad:catalogo'),
  asyncHandler(async (req: Request, res: Response) => {
    const m = String(req.body?.mascara ?? '').trim().slice(0, 40);
    await query('UPDATE companies SET mascara_cuenta = $2 WHERE id = $1',
      [companyId(req), m || null]);
    res.json({ success: true, data: { mascara: m } });
  })
);

/**
 * GET /accounting/ejercicios — los años para el combo de año, del más nuevo al más
 * viejo. Incluye los ejercicios ACTIVADOS, los años que ya tienen PÓLIZAS (aunque
 * el ejercicio no se haya «activado» — p. ej. una contabilidad que empezó a medio
 * año) y el año en curso. Sin lo de pólizas, un año con movimientos pero sin
 * activar no aparecía y no se podía ni reconstruir ni ver.
 */
router.get(
  '/ejercicios',
  asyncHandler(async (req: Request, res: Response) => {
    const r = await query<{ anio: number }>(
      `SELECT DISTINCT anio FROM (
         SELECT anio FROM accounting_fiscal_years WHERE company_id = $1
         UNION
         SELECT EXTRACT(YEAR FROM fecha)::int AS anio FROM journal_entries WHERE company_id = $1
       ) t
       ORDER BY anio DESC`,
      [companyId(req)]);
    const set = new Set<number>(r.rows.map((x) => Number(x.anio)));
    set.add(new Date().getFullYear());
    const anios = [...set].sort((a, b) => b - a);
    res.json({ success: true, data: { anios } });
  })
);

/* ═══════════════════════════════════════════════════════════════════════════
   CAMBIO DE CUENTA — sustituir la temporal (MIG-TEMPORAL) y unificar duplicadas
   ═══════════════════════════════════════════════════════════════════════════ */

/** POST /accounting/cuentas/reasignar — mueve las partidas de una cuenta a otra
 *  (opcional por rango de fechas). Para sustituir la cuenta temporal por la real. */
router.post(
  '/cuentas/reasignar',
  requireCapability('contabilidad:catalogo'),
  asyncHandler(async (req: Request, res: Response) => {
    const { origenId, destinoId, desde, hasta } = req.body || {};
    const r = await cambioCuenta.reasignarMovimientos(companyId(req), origenId, destinoId,
      { desde: desde || undefined, hasta: hasta || undefined, userId: req.user?.userId });
    res.json({ success: true, data: r, message: `${r.partidas} partida(s) reasignada(s).` });
  })
);

/** POST /accounting/cuentas/fusionar — unifica dos cuentas duplicadas: mueve todo
 *  de la origen a la destino y borra la origen. */
router.post(
  '/cuentas/fusionar',
  requireCapability('contabilidad:catalogo'),
  asyncHandler(async (req: Request, res: Response) => {
    const { origenId, destinoId } = req.body || {};
    const r = await cambioCuenta.fusionarCuenta(companyId(req), origenId, destinoId, req.user?.userId);
    res.json({ success: true, data: r, message: `Cuentas unificadas: ${r.partidas} partida(s) movida(s).` });
  })
);

/** POST /accounting/cuentas/reorganizar-terceros — mueve cada tercero mal colocado
 *  (bajo un control equivocado) a su control correcto (105 cliente / 201 proveedor),
 *  renumerado. Sus partidas lo siguen (es la misma cuenta). */
router.post(
  '/cuentas/reorganizar-terceros',
  requireCapability('contabilidad:catalogo'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await terceros.reorganizarTerceros(companyId(req));
    const msg = `${r.movidas} tercero(s) reubicado(s) en su control correcto`
      + (r.agrupador ? ` · ${r.agrupador} reagrupado(s) al agrupador del SAT que les toca (105.01/201.01 en vez del 105/201 del mayor)` : '')
      + '.';
    res.json({ success: true, data: r, message: msg });
  })
);

/** POST /accounting/cuentas/asignar-agrupador — rellena el agrupador SAT de las
 *  cuentas que no lo tienen, heredándolo del padre. */
router.post(
  '/cuentas/asignar-agrupador',
  requireCapability('contabilidad:catalogo'),
  asyncHandler(async (req: Request, res: Response) => {
    const cid = companyId(req);
    const r = await catalogo.asignarAgrupadorFaltante(cid);
    /* La herencia copia el agrupador del padre TAL CUAL, y a una subcuenta de tercero
     * le toca el ESPECÍFICO (105.01/201.01), no el de RUBRO del mayor (105/201). Se
     * corrige aquí mismo para que el botón deje el catálogo bien de una pasada. */
    const t = await terceros.normalizarAgrupadorTerceros(cid);
    const msg = `${r.rellenadas} cuenta(s) recibieron agrupador del padre`
      + (t.corregidas ? ` · ${t.corregidas} subcuenta(s) de cliente/proveedor quedaron en su agrupador específico (105.01/105.02 · 201.01/201.02)` : '')
      + '.';
    res.json({ success: true, data: { ...r, ...t }, message: msg });
  })
);

/** GET /accounting/cuentas/siguiente-codigo?parentId= — el código que le TOCA a una
 *  cuenta nueva bajo ese padre: en la MÁSCARA de la empresa (1-10-25-001) y ocupando
 *  el primer hueco libre de la serie. La pantalla de alta lo propone. */
router.get(
  '/cuentas/siguiente-codigo',
  asyncHandler(async (req: Request, res: Response) => {
    const parentId = String(req.query.parentId || '');
    if (!parentId) throw new ValidationError('Falta la cuenta padre.');
    res.json({ success: true, data: await catalogo.sugerirCodigoHijo(companyId(req), parentId) });
  })
);

/** GET /accounting/cuentas/agrupador/propuestas — propone el agrupador SAT de las
 *  cuentas que no lo tienen, comparando el catálogo con el Anexo 24 (por nombre +
 *  herencia del padre). Sólo propone; no aplica nada. */
router.get(
  '/cuentas/agrupador/propuestas',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await catalogo.proponerAgrupadoresDelCatalogo(companyId(req));
    res.json({ success: true, data });
  })
);

/** POST /accounting/cuentas/agrupador/aplicar — aplica los agrupadores que el
 *  usuario confirmó de la propuesta. Body: { items: [{ id, codigo?, agrupador }] }. */
router.post(
  '/cuentas/agrupador/aplicar',
  requireCapability('contabilidad:catalogo'),
  asyncHandler(async (req: Request, res: Response) => {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    const r = await catalogo.aplicarAgrupadoresPropuestos(companyId(req), items);
    res.json({
      success: true, data: r,
      message: `${r.aplicadas} agrupador(es) aplicado(s)` + (r.errores.length ? `, ${r.errores.length} con error` : '') + '.',
    });
  })
);

/** GET /accounting/cuentas/invalidas — cuentas con CÓDIGO inválido (folios/fechas
 *  colados por un import viejo). Sólo previsualiza; no borra nada. */
router.get(
  '/cuentas/invalidas',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await catalogo.previsualizarLimpiezaCuentas(companyId(req));
    res.json({ success: true, data });
  })
);

/** POST /accounting/cuentas/limpiar-invalidas — borra las cuentas con código inválido
 *  que estén vacías y desactiva las que tengan datos. */
router.post(
  '/cuentas/limpiar-invalidas',
  requireCapability('contabilidad:catalogo'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await catalogo.limpiarCuentasConCodigoInvalido(companyId(req));
    res.json({
      success: true, data: r,
      message: `${r.borradas.length} cuenta(s) inválida(s) borrada(s)` +
        (r.desactivadas.length ? `, ${r.desactivadas.length} desactivada(s) por tener datos` : '') + '.',
    });
  })
);

/** GET /accounting/cuentas/duplicadas?q= — grupos de cuentas con el mismo nombre
 *  (posibles duplicados por typo/mayúsculas). */
router.get(
  '/cuentas/duplicadas',
  asyncHandler(async (req: Request, res: Response) => {
    const grupos = await cambioCuenta.candidatasDuplicadas(companyId(req), req.query.q as string | undefined);
    res.json({ success: true, data: { grupos } });
  })
);

/** GET /accounting/cuentas/:id/partidas — renglones de póliza que tocan la cuenta
 *  (para ver qué hay en MIG-TEMPORAL / en la cuenta origen antes de reasignar). */
router.get(
  '/cuentas/:id/partidas',
  asyncHandler(async (req: Request, res: Response) => {
    const desde = req.query.desde ? String(req.query.desde) : undefined;
    const hasta = req.query.hasta ? String(req.query.hasta) : undefined;
    const data = await cambioCuenta.partidasDeCuenta(companyId(req), req.params.id, 300, desde, hasta);
    res.json({ success: true, data });
  })
);

/** GET /accounting/cuentas/:id/auxiliar?desde=&hasta= — mayor auxiliar de la cuenta
 *  en un rango de fechas, con saldo corriente. */
router.get(
  '/cuentas/:id/auxiliar',
  asyncHandler(async (req: Request, res: Response) => {
    const anio = new Date().getFullYear();
    const desde = String(req.query.desde || `${anio}-01-01`);
    const hasta = String(req.query.hasta || `${anio}-12-31`);
    const data = await cambioCuenta.auxiliarDeCuentaRango(companyId(req), req.params.id, desde, hasta);
    res.json({ success: true, data });
  })
);

/* ═══════════════════════════════════════════════════════════════════════════
   CATÁLOGO
   ═══════════════════════════════════════════════════════════════════════════ */

/** GET /accounting/cuentas/catalogo/plantilla — plantilla en blanco para armar un
 *  catálogo desde cero en Excel e importarlo. */
router.get(
  '/cuentas/catalogo/plantilla',
  asyncHandler(async (_req: Request, res: Response) => {
    const { buffer, nombre } = await reportesExport.catalogoPlantillaExcel();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(buffer);
  })
);

/** GET /accounting/cuentas/catalogo/excel — el catálogo completo a Excel */
router.get(
  '/cuentas/catalogo/excel',
  asyncHandler(async (req: Request, res: Response) => {
    const { buffer, nombre } = await reportesExport.catalogoExcel(companyId(req));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(buffer);
  })
);

/** POST /accounting/cuentas/catalogo/importar — importa el catálogo desde Excel.
 *  Casa por CÓDIGO: actualiza las que existen y CREA las nuevas con su jerarquía. */
router.post(
  '/cuentas/catalogo/importar',
  requireCapability('contabilidad:catalogo'),
  subir.single('archivo'),
  asyncHandler(async (req: Request, res: Response) => {
    const f = (req as any).file;
    if (!f) throw new ValidationError('Falta el archivo de Excel.');
    const nombre = (f.originalname || '').toLowerCase();
    if (!/\.xlsx?$/.test(nombre) && !/spreadsheet|excel/.test(f.mimetype || '')) {
      throw new ValidationError('El archivo tiene que ser Excel (.xlsx).');
    }
    const rep = await catalogo.importarCatalogoExcel(companyId(req), f.buffer);
    res.json({
      success: true, data: rep,
      message: `Catálogo: ${rep.creadas} creada(s), ${rep.actualizadas} actualizada(s), ${rep.sinCambio} sin cambio` +
        (rep.errores.length ? `, ${rep.errores.length} con error` : '') + '.',
    });
  })
);

/** POST /accounting/cuentas/catalogo/importar-txt — importa el catálogo desde el TXT de
 *  CPQ (crea las cuentas con su jerarquía por el padre explícito y su agrupador SAT). */
router.post(
  '/cuentas/catalogo/importar-txt',
  requireCapability('contabilidad:catalogo'),
  subir.single('archivo'),
  asyncHandler(async (req: Request, res: Response) => {
    const f = (req as any).file;
    if (!f) throw new ValidationError('Falta el archivo TXT del catálogo.');
    const rep = await contpaqiTxt.importarCatalogoTxt(companyId(req), f.buffer);
    res.json({
      success: true, data: rep,
      message: `Catálogo CPQ: ${rep.creadas} creada(s), ${rep.yaExistian} ya existían` +
        (rep.sinAgrupador ? `, ${rep.sinAgrupador} sin agrupador` : '') +
        (rep.errores.length ? `, ${rep.errores.length} con error` : '') + '.',
    });
  })
);

/** POST /accounting/contalink/catalogo — catálogo de Contalink (CTLK) en Excel.
 *  Conserva los números de cuenta tal cual, por padre explícito + agrupador SAT. */
router.post(
  '/contalink/catalogo',
  requireCapability('contabilidad:catalogo'),
  subirLibro.single('archivo'),
  asyncHandler(async (req: Request, res: Response) => {
    const f = (req as any).file;
    if (!f) throw new ValidationError('Falta el archivo de Excel del catálogo.');
    if (!/\.xlsx?$/i.test(f.originalname || '') && !/spreadsheet|excel/.test(f.mimetype || '')) {
      throw new ValidationError('El catálogo de Contalink debe ser Excel (.xls/.xlsx).');
    }
    // Mismo patrón que las pólizas: segundo plano + jobId (ver /contalink/importar/:jobId).
    const cid = companyId(req);
    const buffer = f.buffer;
    const job = crearImportJob(cid);
    correrImportEnFondo(job, async () => {
      const rep = await contalink.importarCatalogoXls(cid, buffer,
        (proc, total) => { job.procesadas = proc; job.total = total; });
      return {
        rep,
        mensaje: `Catálogo CTLK: ${rep.creadas} creada(s), ${rep.yaExistian} ya existían` +
          (rep.sinAgrupador ? `, ${rep.sinAgrupador} sin agrupador` : '') +
          (rep.errores.length ? `, ${rep.errores.length} con error` : '') + '.',
      };
    });
    res.json({ success: true, data: { jobId: job.id } });
  })
);

/** POST /accounting/contalink/polizas — libro diario de Contalink (CTLK) en Excel.
 *  Asienta cada póliza (idempotente por hash) y liga sus CFDI. El catálogo va PRIMERO. */
router.post(
  '/contalink/polizas',
  requireCapability('contabilidad:capturar'),
  subirLibro.single('archivo'),
  asyncHandler(async (req: Request, res: Response) => {
    const f = (req as any).file;
    if (!f) throw new ValidationError('Falta el archivo de Excel del libro diario.');
    if (!/\.xlsx?$/i.test(f.originalname || '') && !/spreadsheet|excel/.test(f.mimetype || '')) {
      throw new ValidationError('El libro diario de Contalink debe ser Excel (.xls/.xlsx).');
    }
    // El import puede tardar minutos (miles de pólizas → decenas de miles de consultas).
    // Se corre EN SEGUNDO PLANO y se responde YA con un jobId: ninguna conexión larga
    // que cortar, ningún socket que reviente (antes el «latido» podía tumbar el proceso).
    // El frontend consulta el avance en GET /contalink/importar/:jobId. Idempotente:
    // si el proceso se reinicia, re-subir continúa.
    const cid = companyId(req);
    const userId = req.user?.userId;
    const buffer = f.buffer;
    const job = crearImportJob(cid);
    correrImportEnFondo(job, async () => {
      const rep = await contalink.importarPolizasXls(cid, buffer, userId,
        (proc, total) => { job.procesadas = proc; job.total = total; });
      return {
        rep,
        mensaje: `Pólizas CTLK: ${rep.creadas} creada(s), ${rep.yaExistian} ya estaban` +
          ((rep as any).sanadas ? `, ${(rep as any).sanadas} sanada(s) (encabezado sin renglones)` : '') +
          (rep.omitidas.length ? `, ${rep.omitidas.length} omitida(s)` : '') +
          (rep.conCuadre.length ? `, ${rep.conCuadre.length} por codificar` : '') +
          ` · ${rep.cfdiLigados} CFDI ligados` +
          ` · cargos ${rep.totalCargos.toFixed(2)} / abonos ${rep.totalAbonos.toFixed(2)}` +
          (Math.abs(rep.totalCargos - rep.totalAbonos) > 0.005 ? ` (dif ${(rep.totalCargos - rep.totalAbonos).toFixed(2)})` : '') +
          (rep.cuentasCreadas.length ? ` · ${rep.cuentasCreadas.length} cuenta(s) creada(s) al vuelo` : '') +
          (rep.cuentasNoHomologadas.length ? ` · ${rep.cuentasNoHomologadas.length} cuenta(s) sin homologar` : '') + '.',
      };
    });
    res.json({ success: true, data: { jobId: job.id } });
  })
);

/** GET /accounting/contalink/importar/:jobId — avance de un import en segundo plano
 *  (catálogo o pólizas). El frontend lo consulta hasta que `estado` sea listo/error. */
router.get(
  '/contalink/importar/:jobId',
  asyncHandler(async (req: Request, res: Response) => {
    const job = getImportJob(req.params.jobId, companyId(req));
    if (!job) throw new NotFoundError('El proceso de importación no existe o ya expiró. Vuelve a subir el archivo (lo ya hecho no se duplica).');
    res.json({
      success: true,
      data: {
        estado: job.estado,
        procesadas: job.procesadas,
        total: job.total,
        ...(job.estado === 'listo' ? { rep: job.rep, mensaje: job.mensaje } : {}),
        ...(job.estado === 'error' ? { error: job.error } : {}),
      },
    });
  })
);

/** GET /accounting/cuentas */
router.get(
  '/cuentas',
  asyncHandler(async (req: Request, res: Response) => {
    const cuentas = await catalogo.listarCuentas(companyId(req), {
      busqueda: req.query.q as string | undefined,
      tipo: req.query.tipo as string | undefined,
      soloMovimientos: req.query.soloMovimientos === 'true',
      soloActivas: req.query.soloActivas !== 'false',
      nivel: req.query.nivel ? Number(req.query.nivel) : undefined,
    });
    res.json({ success: true, data: { cuentas } });
  })
);

/** GET /accounting/cuentas/arbol */
router.get(
  '/cuentas/arbol',
  asyncHandler(async (req: Request, res: Response) => {
    const arbol = await catalogo.arbolDeCuentas(companyId(req));
    res.json({ success: true, data: { arbol } });
  })
);

/** GET /accounting/cuentas/revision — lo que está mal antes de que importe */
router.get(
  '/cuentas/revision',
  asyncHandler(async (req: Request, res: Response) => {
    const revision = await catalogo.revisarCatalogo(companyId(req));
    res.json({ success: true, data: revision });
  })
);

/** GET /accounting/agrupadores — los códigos del Anexo 24 para el desplegable */
router.get(
  '/agrupadores',
  asyncHandler(async (_req: Request, res: Response) => {
    res.json({ success: true, data: { agrupadores: await catalogo.listarAgrupadoresSat() } });
  })
);

/** GET /accounting/cuentas/:id */
router.get(
  '/cuentas/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const cuenta = await catalogo.obtenerCuenta(companyId(req), req.params.id);
    if (!cuenta) throw new ValidationError('La cuenta no existe.');
    const equivalencias = await catalogo.equivalenciasDeCuenta(companyId(req), req.params.id);
    res.json({ success: true, data: { cuenta, equivalencias } });
  })
);

/** POST /accounting/cuentas */
router.post(
  '/cuentas',
  requireCapability('contabilidad:catalogo'),
  asyncHandler(async (req: Request, res: Response) => {
    const cuenta = await catalogo.crearCuenta(companyId(req), req.body);
    res.status(201).json({ success: true, data: { cuenta } });
  })
);

/** PATCH /accounting/cuentas/:id */
router.patch(
  '/cuentas/:id',
  requireCapability('contabilidad:catalogo'),
  asyncHandler(async (req: Request, res: Response) => {
    const cuenta = await catalogo.actualizarCuenta(companyId(req), req.params.id, req.body);
    res.json({ success: true, data: { cuenta } });
  })
);

/** DELETE /accounting/cuentas/:id — desactiva, nunca borra */
router.delete(
  '/cuentas/:id',
  requireCapability('contabilidad:catalogo'),
  asyncHandler(async (req: Request, res: Response) => {
    // ?duro=1 → borrado REAL (para limpiar el catálogo importado con errores);
    // sin él, baja lógica que conserva la historia.
    if (req.query.duro === '1' || req.query.duro === 'true') {
      const cuenta = await catalogo.eliminarCuenta(companyId(req), req.params.id);
      return res.json({ success: true, data: { cuenta }, message: `Cuenta ${cuenta.codigo} borrada.` });
    }
    const cuenta = await catalogo.desactivarCuenta(companyId(req), req.params.id);
    return res.json({
      success: true,
      data: { cuenta },
      message: 'La cuenta quedó desactivada. No se borra: sus pólizas la siguen usando.',
    });
  })
);

/* ═══════════════════════════════════════════════════════════════════════════
   EQUIVALENCIAS CON OTROS CATÁLOGOS
   ═══════════════════════════════════════════════════════════════════════════ */

/** GET /accounting/catalogos-externos */
router.get(
  '/catalogos-externos',
  asyncHandler(async (req: Request, res: Response) => {
    const catalogos = await catalogo.listarCatalogosExternos(companyId(req));
    res.json({ success: true, data: { catalogos } });
  })
);

/** PUT /accounting/cuentas/:id/equivalencia */
router.put(
  '/cuentas/:id/equivalencia',
  requireCapability('contabilidad:catalogo'),
  asyncHandler(async (req: Request, res: Response) => {
    const { catalogo: cat, codigoExterno, descripcion } = req.body;
    const equivalencia = await catalogo.fijarEquivalencia(
      companyId(req), req.params.id, cat, codigoExterno, descripcion,
    );
    res.json({ success: true, data: { equivalencia } });
  })
);

/* ═══════════════════════════════════════════════════════════════════════════
   BALANZA DEL SISTEMA ANTERIOR
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * POST /accounting/balanza/analizar — lee y revisa, SIN guardar nada.
 *
 * Es un paso aparte a propósito. Una balanza que no cuadra no puede ser el
 * saldo inicial de nada, y enterarse de eso DESPUÉS de haberla cargado
 * significa deshacer una póliza de apertura con cientos de renglones.
 *
 * Primero se ve qué trae el archivo; cargar es otra decisión.
 */
router.post(
  '/balanza/analizar',
  requireCapability('contabilidad:capturar'),
  subir.single('archivo'),
  asyncHandler(async (req: Request, res: Response) => {
    const f = (req as any).file;
    if (!f) throw new ValidationError('Falta el archivo de la balanza.');

    const nombre = (f.originalname || '').toLowerCase();
    const esExcel = /\.xlsx?$/.test(nombre)
      || /spreadsheet|excel/.test(f.mimetype || '');
    const esPdf = /\.pdf$/.test(nombre) || /pdf/.test(f.mimetype || '');

    if (!esExcel && !esPdf) {
      throw new ValidationError(
        'El archivo tiene que ser Excel (.xlsx) o PDF. Si tu sistema exporta ' +
        'a otro formato, dilo y se agrega.',
      );
    }

    let lectura;
    try {
      lectura = esExcel
        ? await balanza.leerBalanzaExcel(f.buffer)
        : await balanza.leerBalanzaPdf(f.buffer);
    } catch (e: any) {
      throw new ValidationError(e.message);
    }

    const analisis = balanza.analizarBalanza(lectura);

    /* -- Acomodar el catalogo ajeno sobre la base del SAT --
     * Va en la misma respuesta a proposito: lo que hace falta saber antes
     * de cargar no es solo 'cuadra', es 'y donde va a caer cada cuenta'.
     * Las dos preguntas se contestan mirando el archivo una sola vez. */
    const validos = await mapeador.agrupadoresValidos();
    let mapeo = mapeador.proponerMapeo(lectura.filas, { agrupadoresValidos: validos });
    mapeo = await mapeador.conNombresDelSat(mapeo);
    const resumenMapeo = mapeador.resumenMapeo(mapeo);

    /* Se devuelven las filas para poder verlas en pantalla antes de cargar,
     * pero acotadas: una balanza de 5,000 cuentas no cabe en una respuesta
     * cómoda, y para revisar sirve el resumen más los renglones con problema. */
    res.json({
      success: true,
      data: {
        origen: lectura.origen,
        encabezado: lectura.encabezado,
        analisis,
        filas: analisis.totalFilas <= 1500 ? lectura.filas : undefined,
        mapeo: analisis.totalFilas <= 1500 ? mapeo : undefined,
        resumenMapeo,
        /* Lo dudoso viaja SIEMPRE, aunque el resto se omita por tamano:
         * es justo lo que hay que revisar a mano. */
        porRevisar: resumenMapeo.porRevisar,
        filasOmitidas: analisis.totalFilas > 1500 ? analisis.totalFilas : 0,
      },
      message: analisis.cuadra
        ? `Balanza leída: ${analisis.hojas} cuentas de detalle, cuadra, y ` +
          `${resumenMapeo.mapeadas} de ${resumenMapeo.total} quedaron acomodadas ` +
          `sobre el catálogo del SAT.`
        : `Balanza leída con ${analisis.avisos.filter((a) => a.nivel === 'ERROR').length} ` +
          `problema(s) que hay que resolver antes de cargarla.`,
    });
  })
);

/**
 * POST /accounting/apertura — la póliza de apertura (saldos iniciales) desde la
 * balanza del sistema anterior. Con `?dryRun=true` sólo PREVISUALIZA (arma las
 * partidas, resuelve cuentas y dice si cuadra) sin asentar; sin él, crea el
 * asiento. Idempotente por la fecha de apertura.
 */
router.post(
  '/apertura',
  requireCapability('contabilidad:capturar'),
  subir.single('archivo'),
  asyncHandler(async (req: Request, res: Response) => {
    const f = (req as any).file;
    if (!f) throw new ValidationError('Falta el archivo de la balanza.');
    const fecha = String(req.body?.fecha || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
      throw new ValidationError('Indica la fecha de apertura (AAAA-MM-DD), normalmente el último día del sistema anterior.');
    }
    const nombre = (f.originalname || '').toLowerCase();
    const esExcel = /\.xlsx?$/.test(nombre) || /spreadsheet|excel/.test(f.mimetype || '');
    const esPdf = /\.pdf$/.test(nombre) || /pdf/.test(f.mimetype || '');
    if (!esExcel && !esPdf) throw new ValidationError('El archivo tiene que ser Excel (.xlsx) o PDF.');

    let lectura;
    try { lectura = esExcel ? await balanza.leerBalanzaExcel(f.buffer) : await balanza.leerBalanzaPdf(f.buffer); }
    catch (e: any) { throw new ValidationError(e.message); }

    const dry = req.query.dryRun === 'true' || req.body?.dryRun === 'true';
    if (dry) {
      const armado = await apertura.armarApertura(companyId(req), lectura, fecha);
      res.json({ success: true, data: { ...armado, lineas: armado.lineas.slice(0, 1000), lineasTotal: armado.lineas.length } });
    } else {
      const r = await apertura.generarApertura(companyId(req), lectura, fecha, req.user?.userId);
      res.json({ success: true, data: r, message: r.creada ? `Póliza de apertura #${r.poliza?.folio} asentada con ${r.asentadas} cuenta(s).` : r.motivo });
    }
  })
);

/**
 * GET /accounting/cuadre-cfdi/:anio/:mes — diagnóstico de contabilización de CFDI
 * (solo lectura): cuántos emitidos/recibidos ya tienen póliza, cuántos están listos,
 * cuántos les falta cuenta de producto (con las claves) o bajaron sin XML, y si hay
 * pólizas descuadradas. Es el «cuadre / organización de XML».
 */
router.get(
  '/cuadre-cfdi/:anio/:mes',
  asyncHandler(async (req: Request, res: Response) => {
    const anio = Number(req.params.anio); const mes = Number(req.params.mes);
    if (!anio) throw new ValidationError('Año inválido.');
    res.json({ success: true, data: await diagnosticoCfdi.diagnosticarContabilizacion(companyId(req), anio, mes) });
  })
);

/* ── Cédulas fiscales (papel de trabajo): ISR PF 612 + IVA ── */
/** `?origen=contabilidad` alimenta la cédula de las PÓLIZAS en vez de los CFDI;
 *  por omisión, de los CFDI. Los dos nunca se suman: ver el servicio. */
const origenCedula = (req: Request): cedulas.OrigenCedula =>
  String(req.query.origen || '') === 'contabilidad' ? 'contabilidad' : 'cfdi';

router.get('/cedulas/regimen', asyncHandler(async (req: Request, res: Response) => {
  // El año importa: la pantalla decide con esto qué pestañas enseñar, y si la
  // empresa retuvo algo depende del ejercicio que se esté viendo.
  const anio = Number(req.query.anio) || new Date().getFullYear();
  res.json({ success: true, data: await cedulas.regimenCedulas(companyId(req), anio) });
}));
router.get('/cedulas/isr-pf/:anio', asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.params.anio);
  if (!anio) throw new ValidationError('Año inválido.');
  res.json({ success: true, data: await cedulas.cedulaIsrPF(companyId(req), anio, origenCedula(req)) });
}));
router.get('/cedulas/iva/:anio', asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.params.anio);
  if (!anio) throw new ValidationError('Año inválido.');
  res.json({ success: true, data: await cedulas.cedulaIva(companyId(req), anio, origenCedula(req)) });
}));
/** GET /accounting/cedulas/iva/:anio/excel — cédula de IVA a Excel (resalta la fila
 *  IVA A CARGO y la columna del mes vigente). Para cifras de control. */
router.get('/cedulas/iva/:anio/excel', asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.params.anio);
  if (!anio) throw new ValidationError('Año inválido.');
  const { buffer, nombre } = await reportesExport.cedulaIvaExcel(companyId(req), anio);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
  res.send(buffer);
}));
router.get('/cedulas/resico/:anio', asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.params.anio);
  if (!anio) throw new ValidationError('Año inválido.');
  res.json({ success: true, data: await cedulas.cedulaResico(companyId(req), anio, origenCedula(req)) });
}));
/** GET /accounting/cedulas/fuente/:anio — de dónde salen (o por qué no salen)
 *  los números de las cédulas. No entra en el cálculo: es para la pantalla. */
router.get('/cedulas/fuente/:anio', asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.params.anio);
  if (!anio) throw new ValidationError('Año inválido.');
  res.json({ success: true, data: await cedulas.fuenteCedulas(companyId(req), anio) });
}));
router.get('/cedulas/pm-601/:anio', asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.params.anio);
  if (!anio) throw new ValidationError('Año inválido.');
  res.json({ success: true, data: await cedulas.cedulaPM601(companyId(req), anio, origenCedula(req)) });
}));
router.put('/cedulas/coeficiente/:anio', requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    const anio = Number(req.params.anio);
    if (!anio) throw new ValidationError('Año inválido.');
    res.json({ success: true, data: await cedulas.setCoeficiente(companyId(req), anio, req.body?.coeficiente) });
  }));
router.get('/cedulas/plataformas/:anio', asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.params.anio);
  if (!anio) throw new ValidationError('Año inválido.');
  res.json({ success: true, data: await cedulas.cedulaPlataformas(companyId(req), anio, origenCedula(req)) });
}));

/** GET /accounting/cedulas/retenciones/:anio — lo que la empresa retiene como
 *  RETENEDOR (a RESICO, honorarios, arrendamiento, fletes y nómina) y entera. */
router.get('/cedulas/retenciones/:anio', asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.params.anio);
  if (!anio) throw new ValidationError('Año inválido.');
  res.json({ success: true, data: await cedulaRetenciones(companyId(req), anio) });
}));

/* ── Capítulo X + Art. 28-XXXII (LISR 2027): papel de trabajo anual ── */

router.get('/cedulas/capitulo-x/:anio', asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.params.anio);
  if (!anio) throw new ValidationError('Año inválido.');
  res.json({ success: true, data: await cedulas.cedulaCapituloXAnual(companyId(req), anio, origenCedula(req)) });
}));

router.put('/cedulas/capitulo-x/:anio', requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    const anio = Number(req.params.anio);
    if (!anio) throw new ValidationError('Año inválido.');
    const captura = await cedulas.setCapturaCapituloX(
      companyId(req), anio, req.body || {}, (req as any).user?.userId);
    res.json({ success: true, data: { captura } });
  }));

/* ── Acreditamiento del IEPS del diésel (LIF art. 20-A fr. I y IV) ──
 * Van ANTES de la ruta genérica de exportación: si no, su patrón se las traga. */
router.get('/cedulas/diesel/:anio', asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.params.anio);
  if (!anio) throw new ValidationError('Año inválido.');
  res.json({ success: true, data: await estimuloDiesel.cedulaDiesel(companyId(req), anio) });
}));
router.put('/cedulas/diesel/perfil', requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await estimuloDiesel.setPerfil(companyId(req), req.user?.userId ? String(req.user.userId) : null, req.body || {}) });
  }));
router.put('/cedulas/diesel/asignacion', requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await estimuloDiesel.asignar(companyId(req), req.user?.userId ? String(req.user.userId) : null, req.body?.filas || []) });
  }));
router.get('/cedulas/diesel/:anio/:formato(excel|pdf)', asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.params.anio);
  if (!anio) throw new ValidationError('Año inválido.');
  const mes = req.query.mes !== undefined && req.query.mes !== '' ? Number(req.query.mes) : undefined;
  const esPdf = req.params.formato === 'pdf';
  const { buffer, nombre } = esPdf
    ? await dieselExport.dieselPdf(companyId(req), anio, mes)
    : await dieselExport.dieselExcel(companyId(req), anio, mes);
  res.setHeader('Content-Type', esPdf ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
  res.send(buffer);
}));

/* ── Casetas (LIF art. 20-A fr. V; RMF 2026 regla 9.1.8). Antes de la genérica. */
router.get('/cedulas/casetas/:anio', asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.params.anio);
  if (!anio) throw new ValidationError('Año inválido.');
  res.json({ success: true, data: await estimuloCasetas.cedulaCasetas(companyId(req), anio) });
}));
router.get('/cedulas/casetas/:anio/:formato(excel|pdf)', asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.params.anio);
  if (!anio) throw new ValidationError('Año inválido.');
  const mes = req.query.mes !== undefined && req.query.mes !== '' ? Number(req.query.mes) : undefined;
  const esPdf = req.params.formato === 'pdf';
  const { buffer, nombre } = esPdf
    ? await dieselExport.casetasPdf(companyId(req), anio, mes)
    : await dieselExport.casetasExcel(companyId(req), anio, mes);
  res.setHeader('Content-Type', esPdf ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
  res.send(buffer);
}));

/* Aviso de marzo de casetas (regla 9.1.8-I): inventario de vehículos. */
const enviarArchivo = (res: Response, formato: string, a: { buffer: Buffer; nombre: string }) => {
  res.setHeader('Content-Type', formato === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${a.nombre}"`);
  res.send(a.buffer);
};
const usuario = (req: Request) => (req.user?.userId ? String(req.user.userId) : null);
router.get('/cedulas/casetas-vehiculos/:anio', asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.params.anio);
  if (!anio) throw new ValidationError('Año inválido.');
  res.json({ success: true, data: { inventario: await estimuloCasetas.inventarioAviso(companyId(req), anio) } });
}));
router.post('/cedulas/casetas-vehiculos', requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await estimuloCasetas.crearVehiculoAviso(companyId(req), usuario(req), req.body || {}) });
  }));
router.post('/cedulas/casetas-vehiculos/importar-carta-porte', requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await estimuloCasetas.importarDeCartaPorte(companyId(req), usuario(req)) });
  }));
router.put('/cedulas/casetas-vehiculos/:id', requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await estimuloCasetas.editarVehiculoAviso(companyId(req), req.params.id, req.body || {}) });
  }));
router.delete('/cedulas/casetas-vehiculos/:id', requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await estimuloCasetas.archivarVehiculoAviso(companyId(req), req.params.id) });
  }));
router.get('/cedulas/casetas-aviso/:anio/:formato(excel|pdf)', asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.params.anio);
  if (!anio) throw new ValidationError('Año inválido.');
  enviarArchivo(res, req.params.formato, await dieselExport.avisoCasetas(companyId(req), anio, req.params.formato as 'excel' | 'pdf'));
}));

/* ── Diésel marino (LIF art. 20-A fr. I, 2o párrafo; RMF 2026 regla 9.1.2). Antes de la genérica. */
router.get('/cedulas/marino/embarcaciones', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: { embarcaciones: await estimuloMarino.listarEmbarcaciones(companyId(req)) } });
}));
router.post('/cedulas/marino/embarcaciones', requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await estimuloMarino.crearEmbarcacion(companyId(req), usuario(req), req.body || {}) });
  }));
router.put('/cedulas/marino/embarcaciones/:id', requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await estimuloMarino.editarEmbarcacion(companyId(req), req.params.id, req.body || {}) });
  }));
router.delete('/cedulas/marino/embarcaciones/:id', requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await estimuloMarino.archivarEmbarcacion(companyId(req), req.params.id) });
  }));
router.put('/cedulas/marino/millas', requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    const b = req.body || {};
    res.json({ success: true, data: await estimuloMarino.guardarMillas(companyId(req), usuario(req),
      { embarcacionId: b.embarcacionId, anio: Number(b.anio), mes: Number(b.mes), millas: b.millas }) });
  }));
router.get('/cedulas/marino/:anio', asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.params.anio);
  if (!anio) throw new ValidationError('Año inválido.');
  res.json({ success: true, data: await estimuloMarino.cedulaMarino(companyId(req), anio) });
}));
router.get('/cedulas/marino/:anio/aviso/:formato(excel|pdf)', asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.params.anio);
  if (!anio) throw new ValidationError('Año inválido.');
  enviarArchivo(res, req.params.formato, await dieselExport.avisoMarino(companyId(req), anio, req.params.formato as 'excel' | 'pdf'));
}));
router.get('/cedulas/marino/:anio/trimestre/:t/:formato(excel|pdf)', asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.params.anio);
  if (!anio) throw new ValidationError('Año inválido.');
  enviarArchivo(res, req.params.formato,
    await dieselExport.informeTrimestralMarino(companyId(req), anio, Number(req.params.t), req.params.formato as 'excel' | 'pdf'));
}));

/* ── Diésel agropecuario (LIF art. 20-A fr. II num. 2 y fr. III). Antes de la genérica. */
router.get('/cedulas/agro/:anio', asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.params.anio);
  if (!anio) throw new ValidationError('Año inválido.');
  res.json({ success: true, data: await estimuloAgro.cedulaAgro(companyId(req), anio) });
}));
router.get('/cedulas/agro/:anio/:formato(excel|pdf)', asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.params.anio);
  if (!anio) throw new ValidationError('Año inválido.');
  const mes = req.query.mes !== undefined && req.query.mes !== '' ? Number(req.query.mes) : undefined;
  const esPdf = req.params.formato === 'pdf';
  const { buffer, nombre } = esPdf
    ? await dieselExport.agroPdf(companyId(req), anio, mes)
    : await dieselExport.agroExcel(companyId(req), anio, mes);
  res.setHeader('Content-Type', esPdf ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
  res.send(buffer);
}));

/**
 * GET /accounting/cedulas/:cedula/:anio/(excel|pdf) — cualquier cédula a archivo.
 *
 * Las cinco se ven como una matriz de conceptos por mes, así que exportan por la
 * misma puerta en vez de una ruta por cédula. La de IVA conserva su Excel con el
 * resaltado del mes vigente; el resto estrena los dos formatos.
 *
 * Va al final de las rutas de cédulas a propósito: declarada antes, su patrón se
 * tragaría `/cedulas/iva/:anio` y compañía.
 */
const CEDULAS_EXPORTABLES = ['isr-pf', 'iva', 'resico', 'pm-601', 'plataformas',
  'retenciones', 'capitulo-x'];

router.get('/cedulas/:cedula/:anio/:formato(excel|pdf)',
  asyncHandler(async (req: Request, res: Response) => {
    const cedula = String(req.params.cedula);
    const anio = Number(req.params.anio);
    if (!CEDULAS_EXPORTABLES.includes(cedula)) {
      throw new ValidationError(`Esa cédula no se puede exportar: ${CEDULAS_EXPORTABLES.join(', ')}.`);
    }
    if (!anio) throw new ValidationError('Año inválido.');

    const esPdf = req.params.formato === 'pdf';
    const { buffer, nombre } = cedula === 'capitulo-x'
      ? (esPdf
          ? await reportesExport.capituloXPdf(companyId(req), anio, origenCedula(req))
          : await reportesExport.capituloXExcel(companyId(req), anio, origenCedula(req)))
      : (esPdf
          ? await reportesExport.cedulaPdf(companyId(req), cedula as any, anio, origenCedula(req))
          : await reportesExport.cedulaExcel(companyId(req), cedula as any, anio, origenCedula(req)));

    res.setHeader('Content-Type', esPdf
      ? 'application/pdf'
      : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(buffer);
  }));

router.put('/cedulas/plataformas/:anio', requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    const anio = Number(req.params.anio);
    if (!anio) throw new ValidationError('Año inválido.');
    res.json({ success: true, data: await cedulas.setPlataformas(companyId(req), anio, req.body?.filas || []) });
  }));

/* ── Opinión de Cumplimiento (SAT 32-D / IMSS / INFONAVIT) ── */
router.get('/opinion-cumplimiento', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await opinionCumpl.resumen(companyId(req)) });
}));
router.get('/opinion-cumplimiento/historial', asyncHandler(async (req: Request, res: Response) => {
  const tipo = req.query.tipo ? String(req.query.tipo).toUpperCase() : undefined;
  res.json({ success: true, data: await opinionCumpl.historial(companyId(req), tipo) });
}));
router.post('/opinion-cumplimiento', requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    res.status(201).json({ success: true, data: await opinionCumpl.registrar(companyId(req), req.body, req.user?.userId) });
  }));
router.delete('/opinion-cumplimiento/:id', requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await opinionCumpl.borrar(companyId(req), req.params.id) });
  }));
router.get('/opinion-cumplimiento/config', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await opinionCumpl.getConfigTodas(companyId(req)) });
}));
router.put('/opinion-cumplimiento/config/:tipo', requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await opinionCumpl.setConfig(companyId(req), String(req.params.tipo).toUpperCase(), req.body) });
  }));
router.post('/opinion-cumplimiento/leer-pdf', requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await opinionCumpl.leerPdf(req.body?.pdf) });
  }));
router.get('/opinion-cumplimiento/bitacora', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await opinionCumpl.bitacora(companyId(req), Number(req.query.limite) || 50) });
}));
router.post('/opinion-cumplimiento/todas/descargar', requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await opinionCumpl.descargarTodas(companyId(req), req.user?.userId) });
  }));
router.post('/opinion-cumplimiento/:tipo/descargar', requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    const data = await opinionCumpl.descargarAutomatico(companyId(req), String(req.params.tipo).toUpperCase(), req.user?.userId);
    res.json({ success: true, data });
  }));
router.get('/opinion-cumplimiento/:id/pdf', asyncHandler(async (req: Request, res: Response) => {
  const dataUrl = await opinionCumpl.pdfDe(companyId(req), req.params.id);
  const base64 = dataUrl.replace(/^data:application\/pdf;base64,/, '');
  const buf = Buffer.from(base64, 'base64');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'inline; filename="opinion-cumplimiento.pdf"');
  res.send(buf);
}));

/* ═══════════════════════════════════════════════════════════════════════════
   PERIODOS — el acumulador que alimenta a todos los estados
   ═══════════════════════════════════════════════════════════════════════════ */

/** GET /accounting/periodos/:anio — los doce meses, con lo que tiene cada uno */
router.get(
  '/periodos/:anio',
  asyncHandler(async (req: Request, res: Response) => {
    const anio = Number(req.params.anio);
    if (!anio || anio < 2000 || anio > 2100) throw new ValidationError('Año inválido.');
    const data = await periodos.anioCompleto(companyId(req), anio);
    res.json({ success: true, data });
  })
);

/** GET /accounting/periodos/:anio/:mes */
router.get(
  '/periodos/:anio/:mes',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await periodos.estadoDelPeriodo(
      companyId(req), Number(req.params.anio), Number(req.params.mes));
    res.json({ success: true, data });
  })
);

/**
 * POST /accounting/periodos/:anio/:mes/balanza
 *
 * Alimenta el mes con una balanza externa. A diferencia de la ruta de estados
 * financieros —que sólo LEE un archivo—, esto lo DEJA GUARDADO en el periodo:
 * a partir de aquí todos los estados de ese mes salen de estos saldos, sin
 * volver a subir nada.
 */
router.post(
  '/periodos/:anio/:mes/balanza',
  requireCapability('contabilidad:capturar'),
  subir.single('archivo'),
  asyncHandler(async (req: Request, res: Response) => {
    const f = (req as any).file;
    if (!f) throw new ValidationError('Falta el archivo de la balanza.');
    const anio = Number(req.params.anio);
    const mes = Number(req.params.mes);

    const nombre = (f.originalname || '').toLowerCase();
    const esExcel = /\.xlsx?$/.test(nombre) || /spreadsheet|excel/.test(f.mimetype || '');
    const esPdf = /\.pdf$/.test(nombre) || /pdf/.test(f.mimetype || '');
    if (!esExcel && !esPdf) throw new ValidationError('El archivo tiene que ser Excel o PDF.');

    let lectura;
    try {
      lectura = esExcel ? await balanza.leerBalanzaExcel(f.buffer)
                        : await balanza.leerBalanzaPdf(f.buffer);
    } catch (e: any) { throw new ValidationError(e.message); }

    const analisis = balanza.analizarBalanza(lectura);
    /* No se carga una balanza que no cuadra: quedaría guardada, y todos los
     * estados del mes saldrían de ella. */
    if (!analisis.cuadra) {
      throw new ValidationError(
        `La balanza no cuadra: cargos ${analisis.sumaDebe.toFixed(2)} contra abonos ` +
        `${analisis.sumaHaber.toFixed(2)}. No se guarda: si se cargara, todos los ` +
        `estados de ese mes saldrían de un descuadre.`);
    }

    const validos = await mapeador.agrupadoresValidos();
    const mapeo = mapeador.proponerMapeo(lectura.filas, { agrupadoresValidos: validos });

    const r = await periodos.alimentarDesdeBalanza(
      companyId(req), anio, mes, lectura.filas, mapeo,
      { archivo: f.originalname, userId: req.user?.userId,
        descripcion: lectura.encabezado.razonSocial });

    res.json({
      success: true,
      data: { ...r, encabezado: lectura.encabezado, origen: lectura.origen },
      message:
        `${periodos.nombreMes(mes)} ${anio}: ${r.cuentas} cuentas cargadas` +
        (r.cuentasNuevas ? ` (${r.cuentasNuevas} nuevas en el catálogo)` : '') + '.',
    });
  })
);

/** POST /accounting/periodos/:anio/:mes/desde-polizas — deriva la balanza de las pólizas */
router.post(
  '/periodos/:anio/:mes/desde-polizas',
  requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await periodos.alimentarDesdePolizas(
      companyId(req), Number(req.params.anio), Number(req.params.mes), { userId: req.user?.userId });
    res.json({
      success: true, data: r,
      message: `${periodos.nombreMes(Number(req.params.mes))} ${req.params.anio}: balanza actualizada con ` +
        `${r.cuentas} cuenta(s) de las pólizas` + (r.cuadra ? '.' : ' — NO cuadra, revisa.'),
    });
  })
);

/** POST /accounting/periodos/:anio/:mes/saldo-manual — captura MANUAL del saldo inicial y/o
 *  final de una cuenta en la balanza del periodo (apertura/ajuste). */
router.post(
  '/periodos/:anio/:mes/saldo-manual',
  requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    const b = req.body || {};
    if (!b.codigo) throw new ValidationError('Falta el código de la cuenta.');
    const num = (v: any) => (v === '' || v == null ? null : Number(v));
    const r = await periodos.fijarSaldoManual(
      companyId(req), Number(req.params.anio), Number(req.params.mes), String(b.codigo),
      num(b.saldoInicial), num(b.saldoFinal));
    res.json({ success: true, data: r, message: `Saldo de ${r.codigo} actualizado.` });
  })
);

/** POST /accounting/periodos/:anio/desde-polizas-anual — reconstruye los 12 meses del
 *  año desde las pólizas, en orden (salta los meses sin pólizas, p.ej. la apertura). */
router.post(
  '/periodos/:anio/desde-polizas-anual',
  requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await periodos.alimentarAnioDesdePolizas(
      companyId(req), Number(req.params.anio), req.user?.userId);
    res.json({
      success: true, data: r,
      message: `${req.params.anio}: ${r.reconstruidos} mes(es) reconstruido(s) desde pólizas (en orden).`,
    });
  })
);

/** POST /accounting/periodos/reconstruir-integral — reconstruye la balanza de TODOS
 *  los ejercicios con pólizas, de un tirón (tras importar un respaldo). */
router.post(
  '/periodos/reconstruir-integral',
  requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await periodos.reconstruirIntegral(companyId(req), req.user?.userId);
    const aviso = (r as any).cerradosTotal
      ? ` · ⚠ ${(r as any).cerradosTotal} mes(es) con pólizas OMITIDO(S) por estar CERRADOS (${((r as any).cerradosDetalle || []).join('; ')}). Reábrelos en Balanza → «Reabrir» y vuelve a reconstruir.`
      : '';
    res.json({
      success: true, data: r,
      message: `Reconstrucción integral: ${r.anios} ejercicio(s) y ${r.meses} mes(es) reconstruido(s) desde pólizas.${aviso}`,
    });
  })
);

/** POST /accounting/periodos/:anio/:mes/cerrar */
router.post(
  '/periodos/:anio/:mes/cerrar',
  requireCapability('contabilidad:cerrar'),
  asyncHandler(async (req: Request, res: Response) => {
    const data = await periodos.cerrarPeriodo(
      companyId(req), Number(req.params.anio), Number(req.params.mes), req.user?.userId);
    res.json({
      success: true, data,
      message: `${periodos.nombreMes(Number(req.params.mes))} ${req.params.anio} cerrado. ` +
               `Sus saldos quedan congelados.`,
    });
  })
);

/** POST /accounting/periodos/:anio/:mes/reabrir */
router.post(
  '/periodos/:anio/:mes/reabrir',
  requireCapability('contabilidad:cerrar'),
  asyncHandler(async (req: Request, res: Response) => {
    const data = await periodos.reabrirPeriodo(
      companyId(req), Number(req.params.anio), Number(req.params.mes));
    res.json({ success: true, data });
  })
);

/**
 * GET /accounting/estados/:anio/:mes
 *
 * Todos los estados del mes, desde los saldos del periodo. Si se pasa
 * ?comparar=true toma el mes anterior para flujo, cambios en capital y
 * análisis horizontal.
 */
router.get(
  '/estados/:anio/:mes',
  asyncHandler(async (req: Request, res: Response) => {
    const cid = companyId(req);
    const anio = Number(req.params.anio);
    const mes = Number(req.params.mes);

    const estadoPeriodo = await periodos.estadoDelPeriodo(cid, anio, mes);
    const ctx = await periodos.contextoDelPeriodo(cid, anio, mes);

    if (!ctx) {
      /* El cascarón vacío: se dice qué falta y cómo se llena, en vez de
       * devolver un juego de estados en ceros que parece una empresa quieta. */
      res.json({
        success: true,
        data: {
          anio, mes, nombreMes: periodos.nombreMes(mes),
          periodo: estadoPeriodo, vacio: true,
          comoSeLlena: [
            'Cargando la balanza del mes desde otro sistema (Excel o PDF).',
            'Con los CFDI emitidos y recibidos del mes, cuando el motor contable los procese.',
            'Con las pólizas capturadas o importadas de otro sistema.',
          ],
        },
        message: `${periodos.nombreMes(mes)} ${anio} todavía no tiene saldos cargados.`,
      });
      return;
    }

    /* El mes anterior: puede ser diciembre del año pasado. */
    const mesAnt = mes === 1 ? 12 : mes - 1;
    const anioAnt = mes === 1 ? anio - 1 : anio;
    const ctxAnt = await periodos.contextoDelPeriodo(cid, anioAnt, mesAnt) ?? undefined;

    const p = await periodos.balanzaDelPeriodo(cid, anio, mes);
    const dias = p ? Math.round(
      (new Date(p.fechaFin).getTime() - new Date(p.fechaInicio).getTime()) / 86400000) + 1 : 30;

    const juego = estados.juegoCompleto(ctx, ctxAnt, dias);
    const nifRes = motorNif.evaluar(ctx);

    res.json({
      success: true,
      data: {
        anio, mes, nombreMes: periodos.nombreMes(mes),
        periodo: estadoPeriodo, vacio: false,
        diasPeriodo: dias,
        comparadoCon: ctxAnt ? { anio: anioAnt, mes: mesAnt } : null,
        ...juego,
        nif: {
          noCumple: nifRes.noCumple, revisar: nifRes.revisar, cumple: nifRes.cumple,
          hallazgos: nifRes.hallazgos.filter((h) => h.estado !== 'NO_APLICA'),
        },
      },
    });
  })
);

/**
 * GET /accounting/validacion/:anio/:mes — auditoría de cuadre.
 *
 * Revisa póliza por póliza que cada asiento cuadre (cargos = abonos), que la
 * balanza acumulada cuadre, y que el balance cierre con el estado de resultados.
 * Con :mes = 0 (o 13) revisa el año completo. No guarda nada: sólo diagnostica.
 */
router.get(
  '/validacion/:anio/:mes',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await validacion.validarContabilidad(
      companyId(req), Number(req.params.anio), Number(req.params.mes));
    res.json({ success: true, data });
  })
);

/** GET /accounting/reportes-especiales/balanza/:anio/:mes — balanza agrupada por
 *  agrupador SAT, con cada cuenta contable (para ver dónde falta/está mal el agrupador). */
router.get(
  '/reportes-especiales/balanza/:anio/:mes',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await especiales.balanzaEspecial(
      companyId(req), Number(req.params.anio), Number(req.params.mes));
    res.json({ success: true, data });
  })
);

/** GET /accounting/reportes-especiales/situacion/:anio/:mes — situación financiera por
 *  sección → agrupador → cuenta contable, con las cuentas que caen fuera de rubro. */
router.get(
  '/reportes-especiales/situacion/:anio/:mes',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await especiales.situacionEspecial(
      companyId(req), Number(req.params.anio), Number(req.params.mes));
    res.json({ success: true, data });
  })
);

/** GET /accounting/reportes-especiales/{balanza,situacion}/:anio/:mes/excel */
router.get(
  '/reportes-especiales/balanza/:anio/:mes/excel',
  asyncHandler(async (req: Request, res: Response) => {
    const { buffer, nombre } = await especiales.balanzaEspecialExcel(
      companyId(req), Number(req.params.anio), Number(req.params.mes));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(buffer);
  })
);
router.get(
  '/reportes-especiales/situacion/:anio/:mes/excel',
  asyncHandler(async (req: Request, res: Response) => {
    const { buffer, nombre } = await especiales.situacionEspecialExcel(
      companyId(req), Number(req.params.anio), Number(req.params.mes));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(buffer);
  })
);

/* ── Balance general (contable, no NIF): el árbol del catálogo con saldos ── */

/** GET /accounting/balance-general/:anio/:mes — el balance como árbol de cuentas. */
router.get(
  '/balance-general/:anio/:mes',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await balanceGeneral.balanceGeneral(
      companyId(req), Number(req.params.anio), Number(req.params.mes));
    res.json({ success: true, data });
  })
);

/** GET /accounting/balance-general/:anio/:mes/:formato — descarga (excel|pdf). */
router.get(
  '/balance-general/:anio/:mes/:formato',
  asyncHandler(async (req: Request, res: Response) => {
    const f = req.params.formato;
    if (f !== 'pdf' && f !== 'excel') throw new ValidationError('Formato no válido (excel|pdf).');
    const anio = Number(req.params.anio), mes = Number(req.params.mes);
    const { buffer, nombre } = f === 'pdf'
      ? await balanceGeneral.balanceGeneralPdf(companyId(req), anio, mes)
      : await balanceGeneral.balanceGeneralExcel(companyId(req), anio, mes);
    res.setHeader('Content-Type', f === 'pdf'
      ? 'application/pdf'
      : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(buffer);
  })
);

/* ── Estado de resultados (contable, no NIF): el árbol de cuentas de resultados ── */

/** GET /accounting/estado-resultados-contable/:anio/:mes — mensual (periodo + acumulado). */
router.get(
  '/estado-resultados-contable/:anio/:mes',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await erContable.estadoResultadosMensual(
      companyId(req), Number(req.params.anio), Number(req.params.mes));
    res.json({ success: true, data });
  })
);

/** GET /accounting/estado-resultados-contable/:anio/:mes/:formato — descarga mensual. */
router.get(
  '/estado-resultados-contable/:anio/:mes/:formato',
  asyncHandler(async (req: Request, res: Response) => {
    const f = req.params.formato;
    if (f !== 'pdf' && f !== 'excel') throw new ValidationError('Formato no válido (excel|pdf).');
    const anio = Number(req.params.anio), mes = Number(req.params.mes);
    const { buffer, nombre } = f === 'pdf'
      ? await erContable.estadoResultadosMensualPdf(companyId(req), anio, mes)
      : await erContable.estadoResultadosMensualExcel(companyId(req), anio, mes);
    res.setHeader('Content-Type', f === 'pdf'
      ? 'application/pdf'
      : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(buffer);
  })
);

/** GET /accounting/estado-resultados-contable-anual/:anio — anual (12 meses + total). */
router.get(
  '/estado-resultados-contable-anual/:anio',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await erContable.estadoResultadosAnual(companyId(req), Number(req.params.anio));
    res.json({ success: true, data });
  })
);

/** GET /accounting/estado-resultados-contable-anual/:anio/:formato — descarga anual. */
router.get(
  '/estado-resultados-contable-anual/:anio/:formato',
  asyncHandler(async (req: Request, res: Response) => {
    const f = req.params.formato;
    if (f !== 'pdf' && f !== 'excel') throw new ValidationError('Formato no válido (excel|pdf).');
    const anio = Number(req.params.anio);
    const { buffer, nombre } = f === 'pdf'
      ? await erContable.estadoResultadosAnualPdf(companyId(req), anio)
      : await erContable.estadoResultadosAnualExcel(companyId(req), anio);
    res.setHeader('Content-Type', f === 'pdf'
      ? 'application/pdf'
      : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(buffer);
  })
);

/** GET /accounting/estados/:anio/:mes/balanza — la balanza del periodo */
router.get(
  '/estados/:anio/:mes/balanza',
  asyncHandler(async (req: Request, res: Response) => {
    const cid = companyId(req);
    const anio = Number(req.params.anio), mes = Number(req.params.mes);
    /* `desactualizada` viaja SÓLO en esta ruta (la de la pantalla): los reportes
     * llaman a `balanzaDelPeriodo` en bucle de 12 meses y no deben pagar dos
     * consultas más por mes para algo que no muestran. */
    const [data, estado] = await Promise.all([
      periodos.balanzaDelPeriodo(cid, anio, mes),
      periodos.balanzaDesactualizada(cid, anio, mes),
    ]);
    res.json({ success: true, data: { ...(data ?? { vacio: true }), ...estado } });
  })
);

/** GET /accounting/estados/:anio/:mes/auxiliar?cuenta=CODIGO — el auxiliar de una cuenta */
router.get(
  '/estados/:anio/:mes/auxiliar',
  asyncHandler(async (req: Request, res: Response) => {
    const cuenta = String(req.query.cuenta || '').trim();
    if (!cuenta) throw new ValidationError('Falta la cuenta.');
    const data = await periodos.auxiliarDeCuenta(
      companyId(req), cuenta, Number(req.params.anio), Number(req.params.mes));
    if (!data) { res.status(404).json({ success: false, message: 'No se encontró la cuenta' }); return; }
    res.json({ success: true, data });
  })
);

/* ── Descargas (Excel / PDF) de los reportes contables, con encabezado de la casa ── */

/** GET /accounting/estados/:anio/:mes/balanza/excel */
router.get(
  '/estados/:anio/:mes/balanza/excel',
  asyncHandler(async (req: Request, res: Response) => {
    const { buffer, nombre } = await reportesExport.balanzaExcel(
      companyId(req), Number(req.params.anio), Number(req.params.mes));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(buffer);
  })
);

/** GET /accounting/estados/:anio/anual/excel?tipo=balanza|situacion|resultados
 *  — el reporte del ejercicio con 12 columnas (una por mes). */
router.get(
  '/estados/:anio/anual/excel',
  asyncHandler(async (req: Request, res: Response) => {
    const t = req.query.tipo as string;
    const validos = ['situacion', 'resultados', 'flujo', 'capital', 'razones'];
    const tipo = validos.includes(t) ? t : 'balanza';
    const { buffer, nombre } = await reportesExport.reporteAnualExcel(
      companyId(req), Number(req.params.anio), tipo as any);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(buffer);
  })
);

/** GET /accounting/estados/:anio/:mes/balanza/pdf */
router.get(
  '/estados/:anio/:mes/balanza/pdf',
  asyncHandler(async (req: Request, res: Response) => {
    const { buffer, nombre } = await reportesExport.balanzaPdf(
      companyId(req), Number(req.params.anio), Number(req.params.mes));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(buffer);
  })
);

/** GET /accounting/estados/:anio/:mes/auxiliar/excel?cuenta=CODIGO */
router.get(
  '/estados/:anio/:mes/auxiliar/excel',
  asyncHandler(async (req: Request, res: Response) => {
    const cuenta = String(req.query.cuenta || '').trim();
    if (!cuenta) throw new ValidationError('Falta la cuenta.');
    const { buffer, nombre } = await reportesExport.auxiliarExcel(
      companyId(req), cuenta, Number(req.params.anio), Number(req.params.mes));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(buffer);
  })
);

/** GET /accounting/estados/:anio/:mes/auxiliar/pdf?cuenta=CODIGO */
router.get(
  '/estados/:anio/:mes/auxiliar/pdf',
  asyncHandler(async (req: Request, res: Response) => {
    const cuenta = String(req.query.cuenta || '').trim();
    if (!cuenta) throw new ValidationError('Falta la cuenta.');
    const { buffer, nombre } = await reportesExport.auxiliarPdf(
      companyId(req), cuenta, Number(req.params.anio), Number(req.params.mes));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(buffer);
  })
);

const EXCEL_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
function enviarDescarga(res: Response, formato: string, r: { buffer: Buffer; nombre: string }) {
  res.setHeader('Content-Type', formato === 'pdf' ? 'application/pdf' : EXCEL_MIME);
  res.setHeader('Content-Disposition', `attachment; filename="${r.nombre}"`);
  res.send(r.buffer);
}

/** GET /accounting/estados/:anio/:mes/situacion/:formato — Estado de situación financiera (excel|pdf) */
router.get(
  '/estados/:anio/:mes/situacion/:formato',
  asyncHandler(async (req: Request, res: Response) => {
    const f = req.params.formato;
    if (f !== 'pdf' && f !== 'excel') throw new ValidationError('Formato no válido (excel|pdf).');
    const anio = Number(req.params.anio), mes = Number(req.params.mes);
    enviarDescarga(res, f, f === 'pdf'
      ? await reportesExport.situacionPdf(companyId(req), anio, mes)
      : await reportesExport.situacionExcel(companyId(req), anio, mes));
  })
);

/** GET /accounting/estados/:anio/:mes/resultados/:formato — Estado de resultados (excel|pdf) */
router.get(
  '/estados/:anio/:mes/resultados/:formato',
  asyncHandler(async (req: Request, res: Response) => {
    const f = req.params.formato;
    if (f !== 'pdf' && f !== 'excel') throw new ValidationError('Formato no válido (excel|pdf).');
    const anio = Number(req.params.anio), mes = Number(req.params.mes);
    enviarDescarga(res, f, f === 'pdf'
      ? await reportesExport.resultadosPdf(companyId(req), anio, mes)
      : await reportesExport.resultadosExcel(companyId(req), anio, mes));
  })
);

/** GET /accounting/estados/:anio/:mes/flujo/:formato — Estado de flujo de efectivo (excel|pdf) */
router.get(
  '/estados/:anio/:mes/flujo/:formato',
  asyncHandler(async (req: Request, res: Response) => {
    const f = req.params.formato;
    if (f !== 'pdf' && f !== 'excel') throw new ValidationError('Formato no válido (excel|pdf).');
    const anio = Number(req.params.anio), mes = Number(req.params.mes);
    enviarDescarga(res, f, f === 'pdf'
      ? await reportesExport.flujoPdf(companyId(req), anio, mes)
      : await reportesExport.flujoExcel(companyId(req), anio, mes));
  })
);

/** GET /accounting/estados/:anio/:mes/cambios/:formato — Cambios en el capital (excel|pdf) */
router.get(
  '/estados/:anio/:mes/cambios/:formato',
  asyncHandler(async (req: Request, res: Response) => {
    const f = req.params.formato;
    if (f !== 'pdf' && f !== 'excel') throw new ValidationError('Formato no válido (excel|pdf).');
    const anio = Number(req.params.anio), mes = Number(req.params.mes);
    enviarDescarga(res, f, f === 'pdf'
      ? await reportesExport.cambiosPdf(companyId(req), anio, mes)
      : await reportesExport.cambiosExcel(companyId(req), anio, mes));
  })
);

/** GET /accounting/estados/:anio/:mes/razones/:formato — Razones financieras (excel|pdf) */
router.get(
  '/estados/:anio/:mes/razones/:formato',
  asyncHandler(async (req: Request, res: Response) => {
    const f = req.params.formato;
    if (f !== 'pdf' && f !== 'excel') throw new ValidationError('Formato no válido (excel|pdf).');
    const anio = Number(req.params.anio), mes = Number(req.params.mes);
    enviarDescarga(res, f, f === 'pdf'
      ? await reportesExport.razonesPdf(companyId(req), anio, mes)
      : await reportesExport.razonesExcel(companyId(req), anio, mes));
  })
);

/* ═══════════════════════════════════════════════════════════════════════════
   MOTOR NIF
   ═══════════════════════════════════════════════════════════════════════════ */

/** POST /accounting/nif/sincronizar — registra las reglas y clasifica el catálogo */
router.post(
  '/nif/sincronizar',
  authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    const reglas = await motorNif.sincronizarReglas();
    const catalogo = await motorNif.clasificarCatalogoSat();
    const empresa = await motorNif.clasificarCuentasEmpresa(companyId(req));
    res.json({
      success: true,
      data: { reglas, catalogo, empresa },
      message:
        `${reglas.total} reglas activas. Catálogo: ${catalogo.especifica} cuentas con ` +
        `NIF específica, ${catalogo.noAplica} sin NIF aplicable y ${catalogo.depende} ` +
        `que dependen de su contenido.`,
    });
  })
);

/** GET /accounting/nif/reglas — el catálogo de reglas, con lo que exige cada una */
router.get(
  '/nif/reglas',
  asyncHandler(async (_req: Request, res: Response) => {
    const { query: q } = await import('../../config/database');
    const r = await q(
      `SELECT r.*, n.titulo AS norma_titulo FROM nif_reglas r
         JOIN nif_normas n ON n.clave = r.norma
        WHERE r.activa ORDER BY r.norma, r.clave`);
    res.json({ success: true, data: { reglas: r.rows } });
  })
);

/**
 * POST /accounting/nif/evaluar — corre las reglas sobre una balanza.
 *
 * Recibe el archivo y devuelve los hallazgos. Se guarda la corrida para poder
 * comparar contra la del mes pasado: lo que importa no es sólo qué está mal
 * hoy, es si se está corrigiendo.
 */
router.post(
  '/nif/evaluar',
  requireCapability('contabilidad:capturar'),
  subir.single('archivo'),
  asyncHandler(async (req: Request, res: Response) => {
    const f = (req as any).file;
    if (!f) throw new ValidationError('Falta el archivo de la balanza.');

    const nombre = (f.originalname || '').toLowerCase();
    const esExcel = /\.xlsx?$/.test(nombre) || /spreadsheet|excel/.test(f.mimetype || '');
    const esPdf = /\.pdf$/.test(nombre) || /pdf/.test(f.mimetype || '');
    if (!esExcel && !esPdf) throw new ValidationError('El archivo tiene que ser Excel o PDF.');

    let lectura;
    try {
      lectura = esExcel
        ? await balanza.leerBalanzaExcel(f.buffer)
        : await balanza.leerBalanzaPdf(f.buffer);
    } catch (e: any) { throw new ValidationError(e.message); }

    const validos = await mapeador.agrupadoresValidos();
    const mapeo = mapeador.proponerMapeo(lectura.filas, { agrupadoresValidos: validos });

    const fechaCorte = (req.body.fechaCorte as string)
      || new Date().toISOString().slice(0, 10);

    const ctx = motorNif.contextoDeBalanza(lectura.filas, mapeo, fechaCorte);
    const resultado = motorNif.evaluar(ctx);

    const guardar = req.body.guardar !== 'false';
    const evaluacionId = guardar
      ? await motorNif.guardarEvaluacion(companyId(req), resultado, 'BALANZA', req.user?.userId)
      : undefined;

    res.json({
      success: true,
      data: { ...resultado, evaluacionId, encabezado: lectura.encabezado },
      message:
        `${resultado.reglasCorridas} reglas: ${resultado.noCumple} incumplimiento(s), ` +
        `${resultado.revisar} por revisar, ${resultado.cumple} en orden.`,
    });
  })
);

/** GET /accounting/nif/evaluaciones — el histórico */
router.get(
  '/nif/evaluaciones',
  asyncHandler(async (req: Request, res: Response) => {
    const evaluaciones = await motorNif.evaluacionesDe(companyId(req));
    res.json({ success: true, data: { evaluaciones } });
  })
);

/** GET /accounting/nif/evaluaciones/:id — los hallazgos de una corrida */
router.get(
  '/nif/evaluaciones/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const hallazgos = await motorNif.hallazgosDe(req.params.id);
    res.json({ success: true, data: { hallazgos } });
  })
);

/* ═══════════════════════════════════════════════════════════════════════════
   NIF
   ═══════════════════════════════════════════════════════════════════════════ */

/** GET /accounting/nif — las normas, para el combo de clasificación */
router.get(
  '/nif',
  asyncHandler(async (_req: Request, res: Response) => {
    const { query } = await import('../../config/database');
    const r = await query(
      `SELECT clave, serie, titulo, ambito, resumen FROM nif_normas
        WHERE vigente ORDER BY serie, clave`,
    );
    res.json({ success: true, data: { normas: r.rows } });
  })
);

/* ═══════════════════════════════════════════════════════════════════════════
   PÓLIZAS — paso 1: ventas (de facturas emitidas asignadas)
   ═══════════════════════════════════════════════════════════════════════════ */

/** GET /accounting/sugerencias-cuenta?direccion=ventas|compras — base para que el
 *  motor SUGIERA la cuenta de un producto nuevo (claves ya asignadas + dominante). */
router.get(
  '/sugerencias-cuenta',
  asyncHandler(async (req: Request, res: Response) => {
    const direccion = req.query.direccion === 'compras' ? 'compras' : 'ventas';
    res.json({ success: true, data: await ventas.sugerenciasCuenta(companyId(req), direccion) });
  })
);

/** GET /accounting/ventas/productos?anio&mes — ClaveProdServ de emitidos con su 401 */
router.get(
  '/ventas/productos',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await ventas.clavesProdServDeEmitidos(
      companyId(req), Number(req.query.anio), Number(req.query.mes));
    res.json({ success: true, data: { productos: data } });
  })
);

/** PUT /accounting/ventas/productos — asigna la cuenta 401 a una ClaveProdServ */
router.put(
  '/ventas/productos',
  requireCapability('contabilidad:catalogo'),
  asyncHandler(async (req: Request, res: Response) => {
    await ventas.asignarCuentaProducto(
      companyId(req), String(req.body?.clave), req.body?.descripcion ?? null, req.body?.cuenta ?? null);
    res.json({ success: true });
  })
);

/** GET /accounting/compras/productos?anio&mes — ClaveProdServ de recibidos con su cuenta */
router.get(
  '/compras/productos',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await compras.clavesProdServDeRecibidos(
      companyId(req), Number(req.query.anio), Number(req.query.mes));
    res.json({ success: true, data: { productos: data } });
  })
);

/* ═══════════════════════════════════════════════════════════════════════════
   MOTOR INTELIGENTE DE CODIFICACIÓN POR RFC — memoria, bandeja por factura, reglas
   (spec E:\Banco\GDM_NEXO_Motor_Inteligente_Codificacion_RFC.md). Sólo LEE pólizas.
   ═══════════════════════════════════════════════════════════════════════════ */

/** GET /accounting/codificacion/resumen — recuperación y aprendizaje de la historia */
router.get('/codificacion/resumen', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await codif.resumen(companyId(req)) });
}));

/** POST /accounting/codificacion/aprender — reconstruye la memoria por RFC desde las pólizas + XML */
router.post('/codificacion/aprender', requireCapability('contabilidad:catalogo'), asyncHandler(async (req: Request, res: Response) => {
  const r = await codif.aprender(companyId(req), req.user?.userId);
  res.json({ success: true, data: r });
}));

/** GET /accounting/codificacion/bandeja?anio&mes — Compras 115/601 factura por factura */
router.get('/codificacion/bandeja', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await codif.bandeja(companyId(req), Number(req.query.anio), Number(req.query.mes) || 0) });
}));

/** PUT /accounting/codificacion/factura — cuentas por concepto de UNA factura (+ guardar regla) */
router.put('/codificacion/factura', requireCapability('contabilidad:catalogo'), asyncHandler(async (req: Request, res: Response) => {
  const b = req.body || {};
  if (!b.uuid || !Array.isArray(b.conceptos)) throw new ValidationError('Faltan uuid y conceptos.');
  try {
    const r = await codif.codificarFactura(companyId(req), String(b.uuid), b.conceptos,
      { guardarRegla: !!b.guardarRegla, motivo: b.motivo || undefined }, req.user?.userId);
    res.json({ success: true, data: r });
  } catch (e: any) { throw new ValidationError(e?.message || 'No se pudo codificar.'); }
}));

/** POST /accounting/codificacion/aceptar — acepta sugerencias de confianza ≥ minimo (ALTO|MEDIO) */
router.post('/codificacion/aceptar', requireCapability('contabilidad:catalogo'), asyncHandler(async (req: Request, res: Response) => {
  const b = req.body || {};
  try {
    const r = await codif.aceptarSugerencias(companyId(req), Number(b.anio), Number(b.mes) || 0,
      (String(b.minimo || 'ALTO').toUpperCase() as any), req.user?.userId);
    res.json({ success: true, data: r });
  } catch (e: any) { throw new ValidationError(e?.message || 'No se pudieron aceptar.'); }
}));

/** GET /accounting/codificacion/evidencia?rfc&clave — pólizas y XML que sostienen una sugerencia */
router.get('/codificacion/evidencia', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await codif.evidencia(companyId(req), String(req.query.rfc || ''), String(req.query.clave || '')) });
}));

/** GET /accounting/codificacion/memoria?q= — memoria por proveedor (RFC) con detalle por producto */
router.get('/codificacion/memoria', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await codif.memoria(companyId(req), req.query.q ? String(req.query.q) : undefined) });
}));

/** GET /accounting/codificacion/reglas?estado= — reglas (propuestas, aprobadas, historial) */
router.get('/codificacion/reglas', asyncHandler(async (req: Request, res: Response) => {
  const estado = req.query.estado ? String(req.query.estado).toUpperCase() : undefined;
  res.json({ success: true, data: await codif.listarReglas(companyId(req), estado) });
}));

/** POST /accounting/codificacion/reglas — crea una regla aprobada a mano (proveedor [+ producto] → cuenta) */
router.post('/codificacion/reglas', requireCapability('contabilidad:catalogo'), asyncHandler(async (req: Request, res: Response) => {
  try { res.json({ success: true, data: { id: await codif.crearRegla(companyId(req), req.body || {}, req.user?.userId) } }); }
  catch (e: any) { throw new ValidationError(e?.message || 'No se pudo crear la regla.'); }
}));

/** POST /accounting/codificacion/reglas/aprobar — aprueba propuestas (ids[] o todas) */
router.post('/codificacion/reglas/aprobar', requireCapability('contabilidad:catalogo'), asyncHandler(async (req: Request, res: Response) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : null;
  res.json({ success: true, data: await codif.aprobarPropuestas(companyId(req), ids, req.user?.userId) });
}));

/** PATCH /accounting/codificacion/reglas/:id — estado (APROBADA|RECHAZADA|SUSPENDIDA) o nueva cuenta (versión) */
router.patch('/codificacion/reglas/:id', requireCapability('contabilidad:catalogo'), asyncHandler(async (req: Request, res: Response) => {
  try { res.json({ success: true, data: await codif.gobernarRegla(companyId(req), String(req.params.id), req.body || {}, req.user?.userId) }); }
  catch (e: any) { throw new ValidationError(e?.message || 'No se pudo actualizar la regla.'); }
}));

/** GET /accounting/codificacion/pendientes?anio&mes — compras sin codificar (validación previa a EF) */
router.get('/codificacion/pendientes', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await codif.pendientesDeCodificar(companyId(req), Number(req.query.anio), Number(req.query.mes) || 0) });
}));

/** GET /accounting/cobranza/reconstruir?rfc= — cartera reconstruida desde XML (PPD − complementos de pago) */
router.get(
  '/cobranza/reconstruir',
  asyncHandler(async (req: Request, res: Response) => {
    const rfc = req.query.rfc ? String(req.query.rfc) : undefined;
    res.json({ success: true, data: await cobranzaRecon.reconstruirCartera(companyId(req), rfc) });
  })
);

/** GET /accounting/cuentas-duplicadas — cuentas del catálogo con el MISMO código (preview, solo lectura) */
router.get(
  '/cuentas-duplicadas',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await cuentasDup.detectar(companyId(req)) });
  })
);

/** POST /accounting/cuentas-duplicadas/fusionar — consolida cada código en una sola cuenta */
router.post(
  '/cuentas-duplicadas/fusionar',
  requireCapability('contabilidad:catalogo'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await cuentasDup.fusionar(companyId(req));
    res.json({ success: true, data: r, message: r.mensaje });
  })
);

/** GET /accounting/cuentas-duplicadas/por-nombre — clientes/proveedores (105/201/205) con la
 *  MISMA razón social escrita con/sin forma legal (SA de CV, S de RL…). Solo lectura (preview). */
router.get(
  '/cuentas-duplicadas/por-nombre',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await cuentasDup.detectarPorNombre(companyId(req)) });
  })
);

/** POST /accounting/cuentas-duplicadas/por-nombre/fusionar — concentra cada tercero en su
 *  cuenta sin forma legal (traspasa los movimientos de las demás). */
router.post(
  '/cuentas-duplicadas/por-nombre/fusionar',
  requireCapability('contabilidad:catalogo'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await cuentasDup.fusionarPorNombre(companyId(req));
    res.json({ success: true, data: r, message: r.mensaje });
  })
);

/** GET /accounting/cfdi/:uuid/conceptos — CONCEPTOS (qué es el gasto/venta) de un CFDI de la
 *  bóveda, para previsualizarlo desde la worklist de Pólizas y codificar más fácil. */
router.get(
  '/cfdi/:uuid/conceptos',
  asyncHandler(async (req: Request, res: Response) => {
    const uuid = String(req.params.uuid || '').toUpperCase();
    const r = await query<any>(
      `SELECT serie, folio, nombre_emisor, nombre_receptor, rfc_emisor, rfc_receptor,
              total, moneda, direccion, fecha_emision, xml
         FROM cfdi_recibidos WHERE company_id=$1 AND UPPER(uuid)=$2 LIMIT 1`,
      [companyId(req), uuid]);
    const c = r.rows[0];
    if (!c) throw new NotFoundError('CFDI no encontrado en la bóveda.');
    const emitido = c.direccion === 'emitidos';
    const conceptos = c.xml
      ? ventas.conceptosDeXml(String(c.xml)).map((x) => ({
          clave: x.clave, descripcion: x.descripcion,
          importe: Math.round((x.importe - (x.descuento || 0)) * 100) / 100,
        }))
      : [];
    res.json({
      success: true,
      data: {
        folio: [c.serie, c.folio].filter(Boolean).join('-') || '—',
        nombre: (emitido ? c.nombre_receptor : c.nombre_emisor) || '—',
        rfc: (emitido ? c.rfc_receptor : c.rfc_emisor) || '',
        total: Number(c.total || 0), moneda: c.moneda || 'MXN',
        fecha: c.fecha_emision, conceptos, sinXml: !c.xml,
      },
    });
  })
);

/** GET /accounting/enlaces-respaldo/diagnostico?anio — por año: XML vs enlazados vs pólizas de respaldo (solo lectura) */
router.get(
  '/enlaces-respaldo/diagnostico',
  asyncHandler(async (req: Request, res: Response) => {
    const anio = Number(req.query.anio) || undefined;
    res.json({ success: true, data: await reparar.diagnosticoEnlaces(companyId(req), anio) });
  })
);

/** POST /accounting/enlaces-respaldo/reparar — empareja XML con su póliza de respaldo por importe+RFC+fecha.
 *  body: { anio?, aplicar?, confianza? }. Sin `aplicar` es simulacro (dry-run). */
router.post(
  '/enlaces-respaldo/reparar',
  requireCapability('contabilidad:catalogo'),
  asyncHandler(async (req: Request, res: Response) => {
    const anio = Number(req.body?.anio) || undefined;
    const aplicar = req.body?.aplicar === true;
    const confianza = ['ALTA', 'MEDIA', 'BAJA'].includes(req.body?.confianza) ? req.body.confianza : 'ALTA';
    const data = await reparar.repararEnlacesRespaldo(companyId(req), { anio, aplicar, confianza });
    res.json({ success: true, data });
  })
);

/** GET /accounting/facturas-sin-clasificar?anio&mes — ClaveProdServ (compras/ventas) SIN cuenta */
router.get(
  '/facturas-sin-clasificar',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await compras.facturasSinClasificar(
      companyId(req), Number(req.query.anio), Number(req.query.mes) || 0);
    res.json({ success: true, data });
  })
);

/** PUT /accounting/compras/productos — asigna la cuenta (115/601) a una ClaveProdServ */
router.put(
  '/compras/productos',
  requireCapability('contabilidad:catalogo'),
  asyncHandler(async (req: Request, res: Response) => {
    await compras.asignarCuentaProductoCompra(
      companyId(req), String(req.body?.clave), req.body?.descripcion ?? null, req.body?.cuenta ?? null);
    res.json({ success: true });
  })
);

/** GET /accounting/subcuentas?tipo=cliente|proveedor — las subcuentas ya creadas */
router.get(
  '/subcuentas',
  asyncHandler(async (req: Request, res: Response) => {
    const tipo = req.query.tipo === 'proveedor' ? 'proveedor' : 'cliente';
    res.json({ success: true, data: { subcuentas: await terceros.listarSubcuentasTercero(companyId(req), tipo) } });
  })
);

/** PUT /accounting/subcuentas/:id/codigo — captura/override manual del código */
router.put(
  '/subcuentas/:id/codigo',
  requireCapability('contabilidad:catalogo'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await terceros.fijarCodigoSubcuenta(companyId(req), req.params.id, String(req.body?.codigo || ''));
    if ('error' in r) { res.status(400).json({ success: false, message: r.error }); return; }
    res.json({ success: true, data: r });
  })
);

/** POST /accounting/subcuentas/generar — da de alta la subcuenta de cada tercero */
router.post(
  '/subcuentas/generar',
  requireCapability('contabilidad:catalogo'),
  asyncHandler(async (req: Request, res: Response) => {
    const dir = req.body?.direccion === 'recibidos' ? 'recibidos' : 'emitidos';
    res.json({ success: true, data: await terceros.generarSubcuentasDeComprobantes(companyId(req), dir) });
  })
);

/** POST /accounting/cuentas/auto-asignar — «de un tirón»: asigna la cuenta a los
 *  productos con match CLARO (familia SAT) de una dirección; deja los dudosos. */
router.post(
  '/cuentas/auto-asignar',
  requireCapability('contabilidad:catalogo'),
  asyncHandler(async (req: Request, res: Response) => {
    const dir = req.body?.direccion === 'compras' ? 'compras' : 'ventas';
    const anio = Number(req.body?.anio); const mes = Number(req.body?.mes);
    if (!anio) throw new ValidationError('Falta el año.');
    res.json({ success: true, data: await autoAsignar.autoAsignarCuentasProducto(companyId(req), dir, anio, mes) });
  })
);

/** POST /accounting/cuentas/auto-asignar-todo — «de un tirón» completo: ventas +
 *  compras + subcuentas de clientes/proveedores del periodo, en una sola pasada. */
router.post(
  '/cuentas/auto-asignar-todo',
  requireCapability('contabilidad:catalogo'),
  asyncHandler(async (req: Request, res: Response) => {
    const anio = Number(req.body?.anio); const mes = Number(req.body?.mes);
    if (!anio) throw new ValidationError('Falta el año.');
    res.json({ success: true, data: await autoAsignar.autoAsignarTodo(companyId(req), anio, mes) });
  })
);

/** POST /accounting/terceros/capturar-catalogo — mete en el catálogo de clientes/
 *  proveedores los terceros conocidos por CFDI y subcuentas (RFC + nombre). */
router.post(
  '/terceros/capturar-catalogo',
  requireCapability('contabilidad:catalogo'),
  asyncHandler(async (req: Request, res: Response) => {
    const tipo = req.body?.tipo === 'proveedor' ? 'proveedor' : 'cliente';
    const r = await terceros.capturarTercerosEnCatalogo(companyId(req), tipo);
    res.json({
      success: true, data: r,
      message: `${r.creados} ${tipo}(s) nuevo(s) en el catálogo · ${r.actualizados} ya existían${r.omitidos ? ` · ${r.omitidos} omitido(s)` : ''}.`,
    });
  })
);

/** GET /accounting/polizas?anio&mes — las pólizas del mes con sus partidas */
router.get(
  '/polizas',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await polizas.listarPolizas(companyId(req), Number(req.query.anio), Number(req.query.mes));
    res.json({ success: true, data: { polizas: data } });
  })
);

/** GET /accounting/polizas/excel?desde=&hasta= — Libro diario a Excel por rango de fechas. */
router.get(
  '/polizas/excel',
  asyncHandler(async (req: Request, res: Response) => {
    const desde = String(req.query.desde || ''), hasta = String(req.query.hasta || '');
    const buf = await exportarLibroDiarioExcel(companyId(req), desde, hasta);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="libro-diario_${desde}_${hasta}.xlsx"`);
    res.send(buf);
  })
);

/** GET /accounting/polizas/con-cuadre?anio&mes — pólizas que tocan la cuenta de
 *  cuadre (MIG-TEMPORAL): entraron con ajuste por descuadre de origen; a corregir. */
router.get(
  '/polizas/con-cuadre',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await polizas.polizasConCuadre(companyId(req), Number(req.query.anio) || 0, Number(req.query.mes) || 0);
    res.json({ success: true, data });
  })
);

/** POST /accounting/polizas/generar-ventas — arma las pólizas de venta del mes */
router.post(
  '/polizas/generar-ventas',
  requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    const anio = Number(req.body?.anio);
    const r = req.body?.todoElAnio
      ? await polizas.generarVentasDelAnio(companyId(req), anio, req.user?.userId)
      : await polizas.generarVentasDelMes(companyId(req), anio, Number(req.body?.mes), req.user?.userId);
    res.json({ success: true, data: r });
  })
);

/**
 * POST /accounting/compras/subir-xml — sube uno o varios XML de facturas RECIBIDAS
 * y los indexa en cfdi_recibidos, para contabilizarlos aunque no vinieran de la
 * descarga masiva (recibidos que sólo bajaron como metadato, o compras cargadas
 * por el almacén). El compra debe tener a la empresa como RECEPTOR.
 */
router.post(
  '/compras/subir-xml',
  requireCapability('contabilidad:capturar'),
  subir.array('archivos', 60),
  asyncHandler(async (req: Request, res: Response) => {
    const files = ((req as any).files || []) as Array<{ originalname: string; buffer: Buffer }>;
    if (!files.length) throw new ValidationError('Sube al menos un archivo XML.');
    const cid = companyId(req);
    const comp = await query<any>('SELECT UPPER(rfc) AS rfc FROM companies WHERE id=$1', [cid]);
    const rfc = (comp.rows[0]?.rfc || '').trim();
    if (!rfc) throw new ValidationError('La empresa activa no tiene RFC configurado.');

    let indexados = 0;
    const errores: Array<{ archivo: string; motivo: string }> = [];
    for (const f of files) {
      try {
        const xml = f.buffer.toString('utf8');
        const emisor = (/<(?:\w+:)?Emisor\b[^>]*\bRfc\s*=\s*"([^"]*)"/i.exec(xml)?.[1] || '').toUpperCase().trim();
        const receptor = (/<(?:\w+:)?Receptor\b[^>]*\bRfc\s*=\s*"([^"]*)"/i.exec(xml)?.[1] || '').toUpperCase().trim();
        if (emisor && emisor === rfc) { errores.push({ archivo: f.originalname, motivo: 'lo emitió la empresa: es una venta, no una compra' }); continue; }
        if (receptor && receptor !== rfc) { errores.push({ archivo: f.originalname, motivo: `el receptor es ${receptor}, no la empresa (${rfc})` }); continue; }
        await indexarCfdi(cid, rfc, 'recibidos', xml);
        indexados++;
      } catch (e: any) {
        errores.push({ archivo: f.originalname, motivo: (e?.message || 'no se pudo leer el XML').slice(0, 140) });
      }
    }
    res.json({ success: true, data: { indexados, errores } });
  })
);

/** POST /accounting/polizas/generar-compras — arma las pólizas de compra del mes */
router.post(
  '/polizas/generar-compras',
  requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    const anio = Number(req.body?.anio);
    const r = req.body?.todoElAnio
      ? await polizas.generarComprasDelAnio(companyId(req), anio, req.user?.userId)
      : await polizas.generarComprasDelMes(companyId(req), anio, Number(req.body?.mes), req.user?.userId);
    res.json({ success: true, data: r });
  })
);

/** POST /accounting/polizas/generar-cobros-pagos — cobros y pagos (del complemento) del mes.
 *  body.direccion opcional: 'cobros' (sólo cobros de venta) | 'pagos' (sólo pagos de
 *  compra); sin él, ambos (compat). Así los botones «Cobro/Venta» y «Pago/Compra» corren
 *  por separado. */
router.post(
  '/polizas/generar-cobros-pagos',
  requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    const anio = Number(req.body?.anio);
    const direccion = req.body?.direccion === 'cobros' ? 'cobros'
      : req.body?.direccion === 'pagos' ? 'pagos' : undefined;
    const r = req.body?.todoElAnio
      ? await polizas.generarCobrosPagosDelAnio(companyId(req), anio, req.user?.userId, direccion)
      : await polizas.generarCobrosPagosDelMes(companyId(req), anio, Number(req.body?.mes), req.user?.userId, undefined, direccion);
    res.json({ success: true, data: r });
  })
);

/** POST /accounting/polizas/generar-cobros-pue — genera el COBRO de las ventas PUE del
 *  mes que tienen venta pero aún no cobro (Cargo Banco/209 · Abono Cliente/208). */
router.post(
  '/polizas/generar-cobros-pue',
  requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await polizas.generarCobrosPueDelMes(
      companyId(req), Number(req.body?.anio), Number(req.body?.mes), req.user?.userId);
    res.json({ success: true, data: r });
  })
);

/** POST /accounting/polizas/generar-pagos-pue-directo — genera el PAGO de las compras
 *  PUE del mes que tienen compra pero aún no pago (Cargo Proveedor/118 · Abono Banco/119).
 *  Distinto del masivo con banco (/generar-pagos-pue): éste usa 102.01 y sirve a migradas. */
router.post(
  '/polizas/generar-pagos-pue-directo',
  requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await polizas.generarPagosPueDirectoDelMes(
      companyId(req), Number(req.body?.anio), Number(req.body?.mes), req.user?.userId);
    res.json({ success: true, data: r });
  })
);

/** POST /accounting/polizas/recodificar — desliga los enlaces de respaldo de los CFDI
 *  del mes que no tienen póliza real y recodifica (ventas o compras). body:{anio,mes,modo}. */
router.post(
  '/polizas/recodificar',
  requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    const modo = req.body?.modo === 'ventas' ? 'ventas' : 'compras';
    const r = await polizas.recodificarPeriodo(
      companyId(req), Number(req.body?.anio), Number(req.body?.mes), modo, req.user?.userId);
    res.json({ success: true, data: r });
  })
);

/** POST /accounting/polizas/descontabilizar — deshace las pólizas AUTOMÁTICAS del mes
 *  (motor de CFDI, PUE y depreciación), por tipo. body: { anio, mes, tipos? }. No toca
 *  importadas, manuales, apertura ni conciliación bancaria. Para re-generar limpio tras
 *  un duplicado. */
router.post(
  '/polizas/descontabilizar',
  requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    const anio = Number(req.body?.anio); const mes = Number(req.body?.mes);
    if (!anio || !mes) throw new ValidationError('Indica el año y el mes a descontabilizar.');
    const tipos = Array.isArray(req.body?.tipos) ? req.body.tipos : undefined;
    const r = await polizas.descontabilizarMes(companyId(req), anio, mes, tipos);
    res.json({
      success: true, data: r,
      message: r.borradas ? `Se descontabilizaron ${r.borradas} póliza(s) automática(s) del mes.`
        : 'No había pólizas automáticas que descontabilizar en el mes.',
    });
  })
);

/** GET /accounting/pagos-pue/:anio/:mes — facturas PUE (de contado) pendientes de su póliza de pago. */
router.get(
  '/pagos-pue/:anio/:mes',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await polizas.pagosPuePendientes(companyId(req), Number(req.params.anio), Number(req.params.mes));
    res.json({ success: true, data: { pendientes: data } });
  })
);

/** POST /accounting/polizas/generar-pagos-pue — genera el pago de las PUE del mes.
 *  body: { anio, mes, bancoCuentaId?, asignaciones?, modo? }. Con modo 'caja-y-banco'
 *  rutea el efectivo (forma 01) a CAJA (101) y el resto al banco; 'todo-banco' = todo
 *  al banco (equivale al comportamiento anterior). */
router.post(
  '/polizas/generar-pagos-pue',
  requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    const modo = req.body?.modo === 'caja-y-banco' ? 'caja-y-banco' : 'todo-banco';
    const r = await polizas.generarPagosPueMasivo(
      companyId(req), Number(req.body?.anio), Number(req.body?.mes),
      { modo, bancoCuentaId: req.body?.bancoCuentaId || undefined, asignaciones: req.body?.asignaciones || undefined },
      req.user?.userId);
    res.json({ success: true, data: r });
  })
);

/** POST /accounting/polizas/pago-pue — genera el pago de UNA factura recibida (PUE,
 *  o PPD sin complemento) y cancela su pasivo. body: { uuid, bancoCuentaId }. */
router.post(
  '/polizas/pago-pue',
  requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await polizas.generarPagoPue(
      companyId(req), String(req.body?.uuid || ''), String(req.body?.bancoCuentaId || ''), req.user?.userId);
    if ('error' in r) { res.status(400).json({ success: false, message: r.error }); return; }
    res.json({ success: true, data: r, message: `Pago contabilizado (póliza #${r.folio}).` });
  })
);

/** GET /accounting/asiento/:uuid — el asiento contable (pólizas) que tocan un CFDI. */
router.get(
  '/asiento/:uuid',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await polizas.asientoPorUuid(companyId(req), String(req.params.uuid));
    res.json({ success: true, data });
  })
);

/** GET /accounting/cuentas-fijas — cuentas asignadas para cobros/pagos (IVA, banco). */
router.get(
  '/cuentas-fijas',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await polizas.getCuentasFijas(companyId(req)) });
  })
);

/** PUT /accounting/cuentas-fijas — asigna (o limpia) la cuenta de un rol (agrupador). */
router.put(
  '/cuentas-fijas',
  requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await polizas.setCuentaFija(
      companyId(req), String(req.body?.agrupador || ''), req.body?.account_id || null);
    res.json({ success: true, data: r });
  })
);

/** POST /accounting/polizas/manual — una póliza capturada a mano (cargos/abonos) */
router.post(
  '/polizas/manual',
  requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await polizas.crearPolizaManual(companyId(req), req.body || {}, req.user?.userId);
    res.json({ success: true, data: { poliza: r } });
  })
);

/* ═══════════════ ANTIDUPLICADOS ═══════════════
   Consultar ANTES de capturar, y revisar DESPUÉS lo que ya pasó. El bloqueo
   del nivel 1 no vive aquí: vive en `crearPoliza`, por donde pasa todo. */

/** POST /accounting/antiduplicados/revisar — ¿esto ya está contabilizado?
 *  Para la pantalla de captura y los importadores: avisa ANTES de guardar.
 *  No escribe nada salvo la constancia del intento. */
router.post(
  '/antiduplicados/revisar',
  requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    const b = req.body || {};
    if (!b.fecha) throw new ValidationError('Falta la fecha de la operación.');
    const r = await antidup.revisarYRegistrar(companyId(req), {
      evento: b.evento || 'MANUAL',
      uuid: b.uuid || null, origenUuid: b.origenUuid || null,
      fecha: String(b.fecha).slice(0, 10),
      total: b.total ?? null,
      rfcEmisor: b.rfcEmisor || null, rfcReceptor: b.rfcReceptor || null,
      serie: b.serie || null, folio: b.folio || null,
      moneda: b.moneda || null, tipoComprobante: b.tipoComprobante || null,
      origen: b.origen || 'MANUAL',
    }, { userId: req.user?.userId, email: (req.user as any)?.email });
    res.json({ success: true, data: r });
  })
);

/** GET /accounting/antiduplicados/registro — qué está contabilizado y con qué
 *  póliza. El registro central que puede consultar cualquier módulo. */
router.get(
  '/antiduplicados/registro',
  asyncHandler(async (req: Request, res: Response) => {
    const q = req.query;
    res.json({ success: true, data: await antidup.registroDeContabilizados(companyId(req), {
      desde: q.desde ? String(q.desde) : undefined,
      hasta: q.hasta ? String(q.hasta) : undefined,
      uuid: q.uuid ? String(q.uuid) : undefined,
      rfc: q.rfc ? String(q.rfc) : undefined,
      limite: q.limite ? Number(q.limite) : undefined,
    }) });
  })
);

/** GET /accounting/antiduplicados/bitacora — los intentos que hubo. */
router.get(
  '/antiduplicados/bitacora',
  asyncHandler(async (req: Request, res: Response) => {
    const q = req.query;
    res.json({ success: true, data: await antidup.bitacora(companyId(req), {
      desde: q.desde ? String(q.desde) : undefined,
      hasta: q.hasta ? String(q.hasta) : undefined,
      soloBloqueados: q.soloBloqueados === 'true',
      limite: q.limite ? Number(q.limite) : undefined,
    }) });
  })
);

/** GET /accounting/antiduplicados/historicos?anio — duplicados YA asentados.
 *  Sólo los REPORTA: corregirlos es decisión del contador, con su reversa. */
router.get(
  '/antiduplicados/historicos',
  asyncHandler(async (req: Request, res: Response) => {
    const anio = req.query.anio ? Number(req.query.anio) : undefined;
    res.json({ success: true, data: await antidup.duplicadosHistoricos(companyId(req), anio) });
  })
);

/** DELETE /accounting/polizas/cfdi?anio&mes — borra las de origen CFDI (re-generar) */
router.delete(
  '/polizas/cfdi',
  requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    const borradas = await polizas.borrarVentasDelMes(companyId(req), Number(req.query.anio), Number(req.query.mes));
    res.json({ success: true, data: { borradas } });
  })
);

/** PUT /accounting/polizas/:id — edita las partidas/encabezado de una póliza */
router.put(
  '/polizas/:id',
  requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await polizas.editarPoliza(companyId(req), req.params.id, req.body || {});
    res.json({ success: true, data: { poliza: r } });
  })
);

/** DELETE /accounting/polizas/:id — borra UNA póliza (cualquier origen) */
router.delete(
  '/polizas/:id',
  requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    const ok = await polizas.borrarPoliza(companyId(req), req.params.id);
    if (!ok) { res.status(404).json({ success: false, message: 'No se encontró la póliza' }); return; }
    res.json({ success: true });
  })
);

/* ═══════════════════════════════════════════════════════════════════════════
   ACTIVOS FIJOS Y DEPRECIACIÓN (LISR 33-35)
   ═══════════════════════════════════════════════════════════════════════════ */

/** GET /accounting/activos — la cédula (con depreciación mensual/anual y valor en libros) */
router.get(
  '/activos',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await activos.listarActivos(companyId(req));
    res.json({ success: true, data: { activos: data } });
  })
);

/** GET /accounting/activos/detectar?anio&mes — propone activos fijos desde las compras con XML */
router.get(
  '/activos/detectar',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await activos.detectarDesdeCompras(
      companyId(req), Number(req.query.anio), Number(req.query.mes),
      { desde: req.query.desde as string | undefined, hasta: req.query.hasta as string | undefined });
    res.json({ success: true, data: { detectados: data } });
  })
);

/** GET /accounting/activos/cedula.xlsx — Excel de las cédulas de depreciación y amortización */
router.get(
  '/activos/cedula.xlsx',
  asyncHandler(async (req: Request, res: Response) => {
    const { buffer, nombre } = await activosExport.cedulaExcel(companyId(req));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(buffer);
  })
);

/** GET /accounting/activos/cedula.pdf — PDF de las cédulas de depreciación y amortización */
router.get(
  '/activos/cedula.pdf',
  asyncHandler(async (req: Request, res: Response) => {
    const { buffer, nombre } = await activosExport.cedulaPdf(companyId(req));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(buffer);
  })
);

/** GET /accounting/activos/:id/cedula — la depreciación mes a mes de un activo */
router.get(
  '/activos/:id/cedula',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await activos.cedulaMensual(companyId(req), req.params.id);
    if (!data) { res.status(404).json({ success: false, message: 'No se encontró el activo' }); return; }
    res.json({ success: true, data });
  })
);

/** POST /accounting/activos — registra un activo (alta manual o desde un candidato) */
router.post(
  '/activos',
  requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await activos.registrarActivo(companyId(req), req.body || {}, req.user?.userId);
    res.json({ success: true, data: r });
  })
);

/** POST /accounting/activos/registrar-detectados — registra en bloque los candidatos elegidos */
router.post(
  '/activos/registrar-detectados',
  requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await activos.registrarDetectados(companyId(req), req.body?.activos || [], req.user?.userId);
    res.json({ success: true, data: r });
  })
);

/** PUT /accounting/activos/:id — edita tasa, cuentas, mes de inicio, baja… */
router.put(
  '/activos/:id',
  requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await activos.actualizarActivo(companyId(req), req.params.id, req.body || {});
    res.json({ success: true, data: r });
  })
);

/** DELETE /accounting/activos/:id — borra un activo sin depreciación asentada */
router.delete(
  '/activos/:id',
  requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await activos.borrarActivo(companyId(req), req.params.id);
    if (!r.ok) { res.status(400).json({ success: false, message: r.motivo || 'No se pudo borrar' }); return; }
    res.json({ success: true });
  })
);

/** POST /accounting/polizas/generar-depreciacion — la póliza de depreciación del mes */
router.post(
  '/polizas/generar-depreciacion',
  requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await activos.generarDepreciacionDelMes(
      companyId(req), Number(req.body?.anio), Number(req.body?.mes), req.user?.userId);
    res.json({ success: true, data: r });
  })
);

/* ═══════════════════════════════════════════════════════════════════════════
   IMPORTADOR CPQ (migración de respaldos, cualquier empresa/RFC)
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * POST /accounting/contpaqi/importar — sube el paquete JSON que produce el
 * extractor (cuentas, polizas, movimientos, poliza_cfdi, cfdi, saldos) y lo
 * carga en la empresa activa usando el motor de NEXO. Idempotente.
 */
router.post(
  '/contpaqi/importar',
  requireCapability('contabilidad:capturar'),
  subir.fields([
    { name: 'empresa', maxCount: 1 }, { name: 'cuentas', maxCount: 1 }, { name: 'polizas', maxCount: 1 },
    { name: 'movimientos', maxCount: 1 }, { name: 'poliza_cfdi', maxCount: 1 },
    { name: 'cfdi', maxCount: 1 }, { name: 'saldos', maxCount: 1 },
  ]),
  asyncHandler(async (req: Request, res: Response) => {
    const files = req.files as Record<string, Express.Multer.File[]> | undefined;
    const leer = (n: string): any[] => {
      const f = files?.[n]?.[0];
      if (!f) return [];
      const txt = f.buffer.toString('utf8').replace(/^﻿/, ''); // quita BOM de PowerShell
      try { const j = JSON.parse(txt); return Array.isArray(j) ? j : []; }
      catch { throw new ValidationError(`El archivo ${n}.json no es JSON válido.`); }
    };
    const paquete = {
      empresa: leer('empresa'), cuentas: leer('cuentas'), polizas: leer('polizas'), movimientos: leer('movimientos'),
      poliza_cfdi: leer('poliza_cfdi'), cfdi: leer('cfdi'), saldos: leer('saldos'),
    };
    if (!paquete.cuentas.length || !paquete.polizas.length) {
      throw new ValidationError('El paquete necesita al menos cuentas.json y polizas.json.');
    }
    const forzar = req.body?.forzar === 'true' || req.body?.forzar === true;
    const soloCatalogo = req.body?.soloCatalogo === 'true' || req.body?.soloCatalogo === true;
    // Formato del código que indica el usuario (ej. '#-##-##-###'): define los
    // niveles del catálogo y cómo se despliega. Vacío = no tocar la de la empresa.
    const mascara = String(req.body?.mascara || '').trim().slice(0, 40) || undefined;
    // ejercicios (años) elegidos desde NEXO: lista separada por comas; vacío = todos.
    const ejercicios = String(req.body?.ejercicios || '')
      .split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0);
    const rep = await contpaqi.importarContpaqi(companyId(req), paquete, req.user?.userId, { forzar, ejercicios, soloCatalogo, mascara });
    res.json({ success: true, data: rep });
  })
);

/* ── Importación CPQ desde el .zip, descomprimido en el SERVIDOR ──
 * El navegador NO puede con respaldos grandes: `cfdi.json`/`movimientos.json` de
 * varios años revientan el `JSON.parse` del navegador (o `Compress-Archive` deja un
 * ZIP que fflate no abre) → el botón "no hacía nada". Aquí se sube el .zip comprimido
 * (va chico) y el servidor lo abre con el lector seguro, casa los .json por nombre y
 * arma el MISMO `paquete` que ya conoce el importador. `preview=true` sólo resume. */
const ARCHIVOS_CPQ = ['empresa', 'cuentas', 'polizas', 'movimientos', 'poliza_cfdi', 'cfdi', 'saldos'];
function leerPaqueteCpqZip(buf: Buffer): Record<string, any[]> {
  const archivos = extraerBinarios(buf, ['json'], { maxArchivo: 220 * 1024 * 1024, maxPaquete: 600 * 1024 * 1024 });
  const paquete: Record<string, any[]> = {};
  for (const a of archivos) {
    const base = a.nombre.replace(/^.*[\\/]/, '').replace(/\.json$/i, '').toLowerCase();
    if (!ARCHIVOS_CPQ.includes(base)) continue;
    const txt = a.contenido.toString('utf8').replace(/^﻿/, '');   // quita BOM de PowerShell
    try { const j = JSON.parse(txt); paquete[base] = Array.isArray(j) ? j : []; }
    catch { throw new ValidationError(`El archivo ${base}.json del paquete .zip no es JSON válido.`); }
  }
  return paquete;
}

router.post(
  '/contpaqi/importar-zip',
  requireCapability('contabilidad:capturar'),
  subirRespaldo.single('paquete'),
  asyncHandler(async (req: Request, res: Response) => {
    const f = (req as any).file;
    if (!f) throw new ValidationError('Falta el paquete .zip de la herramienta.');
    let paq: Record<string, any[]>;
    try { paq = leerPaqueteCpqZip(f.buffer); }
    catch (e: any) {
      if (e?.name === 'ZipSospechoso') throw new ValidationError(e.message);
      throw e;
    }
    const empresa = paq.empresa || [], cuentas = paq.cuentas || [];
    const polizas = paq.polizas || [], movimientos = paq.movimientos || [];
    if (!cuentas.length || !polizas.length) {
      throw new ValidationError('El .zip no trae cuentas.json y polizas.json. ¿Lo generó la herramienta a partir del .bak de CPQ?');
    }
    // Simulacro (preview): resumen para la pantalla, sin importar.
    if (req.body?.preview === 'true' || req.body?.preview === true) {
      const car = movimientos.filter((m: any) => Number(m.tm) === 0).reduce((s: number, m: any) => s + Number(m.importe || 0), 0);
      const ab = movimientos.filter((m: any) => Number(m.tm) === 1).reduce((s: number, m: any) => s + Number(m.importe || 0), 0);
      const ejercicios = ([...new Set(polizas.map((p: any) => Number(p.ejercicio)))].filter(Boolean) as number[]).sort((a, b) => a - b);
      res.json({
        success: true,
        data: {
          empresa: empresa[0] || null,
          cuentas: cuentas.length, polizas: polizas.length, movimientos: movimientos.length,
          cfdi: (paq.cfdi || []).length, ligas: (paq.poliza_cfdi || []).length,
          cargos: Math.round(car * 100) / 100, abonos: Math.round(ab * 100) / 100, ejercicios,
        },
      });
      return;
    }
    // Importar de verdad (mismo motor que /contpaqi/importar).
    const forzar = req.body?.forzar === 'true' || req.body?.forzar === true;
    const soloCatalogo = req.body?.soloCatalogo === 'true' || req.body?.soloCatalogo === true;
    const mascara = String(req.body?.mascara || '').trim().slice(0, 40) || undefined;
    const ejercicios = String(req.body?.ejercicios || '')
      .split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0);
    const paquete = {
      empresa, cuentas, polizas, movimientos,
      poliza_cfdi: paq.poliza_cfdi || [], cfdi: paq.cfdi || [], saldos: paq.saldos || [],
    };
    const rep = await contpaqi.importarContpaqi(companyId(req), paquete, req.user?.userId, { forzar, ejercicios, soloCatalogo, mascara });
    res.json({ success: true, data: rep });
  })
);

/* ── Recuperación de XML desde un respaldo .zip de CPQ → bóveda + calendario ──
 * Recupera los CFDI del respaldo (sueltos y embebidos) y los ingresa a
 * `cfdi_recibidos` con `indexarCfdi`, así aparecen solos en el calendario. Idempotente. */
router.post(
  '/recuperacion-cpq',
  requireCapability('contabilidad:capturar'),
  subirRespaldo.single('archivo'),
  asyncHandler(async (req: Request, res: Response) => {
    const f = (req as any).file;
    if (!f) throw new ValidationError('Falta el archivo .zip del respaldo.');
    const rep = await recuperacionCpq.recuperarXmlsDeZip(
      companyId(req), f.originalname || 'respaldo.zip', f.buffer, req.user?.userId);
    res.json({
      success: true, data: rep,
      message: `Recuperación: ${rep.cfdiValidos} CFDI (${rep.nuevos} nuevo(s), ${rep.duplicados} ya estaban) de ${rep.archivosEnZip} archivo(s).`,
    });
  })
);
router.get(
  '/recuperacion-cpq/corridas',
  requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) =>
    res.json({ success: true, data: await recuperacionCpq.listarCorridas(companyId(req)) })),
);
/* El navegador extrae los CFDI del respaldo y los sube en LOTES (JSON, pocos por vez):
 * no se sube el .zip entero ni se procesa el .bak en el servidor. */
router.post(
  '/recuperacion-cpq/lote',
  requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) =>
    res.json({ success: true, data: await recuperacionCpq.ingestarLote(companyId(req), (req.body?.xmls) || []) })),
);
router.post(
  '/recuperacion-cpq/corrida',
  requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) =>
    res.json({ success: true, data: await recuperacionCpq.registrarCorrida(companyId(req), req.body?.archivo, req.body?.resumen || {}, req.user?.userId) })),
);

/** POST /accounting/polizas/importar-txt — importa pólizas desde el TXT de CPQ
 *  (mapea las cuentas por su código; el catálogo debe estar importado antes). */
router.post(
  '/polizas/importar-txt',
  requireCapability('contabilidad:capturar'),
  subir.single('archivo'),
  asyncHandler(async (req: Request, res: Response) => {
    const f = (req as any).file;
    if (!f) throw new ValidationError('Falta el archivo TXT de pólizas.');
    const rep = await contpaqiTxt.importarPolizasTxt(companyId(req), f.buffer, req.user?.userId);
    res.json({
      success: true, data: rep,
      message: `Pólizas CPQ: ${rep.creadas} creada(s), ${rep.yaExistian} ya existían` +
        (rep.omitidas.length ? `, ${rep.omitidas.length} omitida(s)` : '') + '.',
    });
  })
);

/** GET /accounting/polizas-pendientes — las pólizas del respaldo que no entraron. */
router.get(
  '/polizas-pendientes',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await contpaqi.listarPolizasPendientes(companyId(req)) });
  })
);

/** GET /accounting/polizas-pendientes/:guid — el detalle crudo (movimientos del respaldo). */
router.get(
  '/polizas-pendientes/:guid',
  asyncHandler(async (req: Request, res: Response) => {
    const det = await contpaqi.detallePolizaPendiente(companyId(req), req.params.guid);
    if (!det) { res.status(404).json({ success: false, message: 'No se encontró la pendiente.' }); return; }
    res.json({ success: true, data: det });
  })
);

/** DELETE /accounting/polizas-pendientes/:guid — descarta una pendiente. */
router.delete(
  '/polizas-pendientes/:guid',
  requireCapability('contabilidad:capturar'),
  asyncHandler(async (req: Request, res: Response) => {
    await contpaqi.descartarPolizaPendiente(companyId(req), req.params.guid);
    res.json({ success: true, message: 'Pendiente descartada.' });
  })
);

/**
 * GET /accounting/contpaqi/herramienta — descarga la herramienta local que lee
 * el .bak de CPQ y deja un paquete .zip para subir aquí. Incluye nexo.txt
 * con la dirección de NEXO y el correo del usuario (para pre-llenar y confirmar
 * su identidad antes de generar el paquete). La subida sigue siendo por pantalla.
 */
router.get(
  '/contpaqi/herramienta',
  asyncHandler(async (req: Request, res: Response) => {
    const dir = path.resolve(__dirname, '../../../scripts/contpaqi');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="Importar respaldo NEXO.zip"');
    // @types/archiver v8 no tipa el default como callable, aunque en runtime lo es.
    const zip = (archiver as unknown as (f: string, o?: any) => import('archiver').Archiver)(
      'zip', { zlib: { level: 9 } });
    zip.on('error', (e: Error) => { res.destroy(e); });
    zip.pipe(res);
    for (const f of ['importar-respaldo.ps1', 'extraer-contpaqi.ps1', 'Importar respaldo.cmd']) {
      const p = path.join(dir, f);
      if (fs.existsSync(p)) zip.file(p, { name: f });
    }
    const baseUrl = process.env.RENDER_EXTERNAL_URL || `https://${req.get('host')}`;
    zip.append(`url=${baseUrl}\nemail=${req.user?.email ?? ''}\n`, { name: 'nexo.txt' });
    await zip.finalize();
  })
);

/* ═══════════════════════════════════════════════════════════════════════════
   REPORTES FISCALES — DIOT y Contabilidad Electrónica (Anexo 24)
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * GET /accounting/diot/:anio/:mes — DIOT (clientes y proveedores).
 * Devuelve las compras del mes por proveedor con el IVA desglosado por tasa y el
 * IVA retenido. Se alimenta de los XML recibidos: sin descargas no hay DIOT.
 */
router.get(
  '/diot/:anio/:mes',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await diotSvc.diot(companyId(req), Number(req.params.anio), Number(req.params.mes));
    res.json({ success: true, data });
  })
);

/**
 * GET /accounting/diot/:anio/:mes/batch — archivo .txt de carga masiva DIOT 2025.
 * opts por query: tipoOperacion (02|03|06|85), region (none|norte|sur), proporcion (true|false).
 * Son decisiones fiscales que el CFDI no trae; llegan de la pantalla, con default conservador.
 */
router.get(
  '/diot/:anio/:mes/batch',
  asyncHandler(async (req: Request, res: Response) => {
    const r = await diotSvc.diotBatchTxt(companyId(req), Number(req.params.anio), Number(req.params.mes), {
      tipoOperacion: req.query.tipoOperacion ? String(req.query.tipoOperacion) : undefined,
      region: req.query.region === 'norte' || req.query.region === 'sur' ? req.query.region : 'none',
      proporcion: req.query.proporcion === 'true',
    });
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${r.nombre}"`);
    res.setHeader('X-DIOT-Cuantos', String(r.cuantos));
    res.setHeader('X-DIOT-Extranjeros', String(r.extranjeros));
    res.send(r.txt);
  })
);

/** Envía un XML como descarga con su nombre del SAT. */
function enviarXml(res: Response, r: { xml: string; nombre: string }) {
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${r.nombre}"`);
  res.send(r.xml);
}

/** Envía el mismo XML pero COMPRIMIDO en .zip (el XML conserva su nombre del SAT
 *  adentro). Útil para subir la balanza como paquete .zip. */
async function enviarXmlZip(res: Response, r: { xml: string; nombre: string }) {
  const base = r.nombre.replace(/\.xml$/i, '');
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${base}.zip"`);
  // @types/archiver v8 no tipa el default como callable, aunque en runtime lo es.
  const zip = (archiver as unknown as (f: string, o?: any) => import('archiver').Archiver)(
    'zip', { zlib: { level: 9 } });
  zip.on('error', (e: Error) => { res.destroy(e); });
  zip.pipe(res);
  zip.append(r.xml, { name: r.nombre });
  await zip.finalize();
}

/** GET /accounting/contabilidad-electronica/catalogo/:anio/:mes — Catálogo XML (Anexo 24). */
router.get(
  '/contabilidad-electronica/catalogo/:anio/:mes',
  asyncHandler(async (req: Request, res: Response) => {
    enviarXml(res, await contabElec.catalogoXml(
      companyId(req), Number(req.params.anio), Number(req.params.mes)));
  })
);

/** GET /accounting/contabilidad-electronica/balanza/:anio/:mes?tipoEnvio=N|C — Balanza XML. */
router.get(
  '/contabilidad-electronica/balanza/:anio/:mes',
  asyncHandler(async (req: Request, res: Response) => {
    const tipo = req.query.tipoEnvio === 'C' ? 'C' : 'N';
    enviarXml(res, await contabElec.balanzaXml(
      companyId(req), Number(req.params.anio), Number(req.params.mes), tipo));
  })
);

/** GET /accounting/contabilidad-electronica/balanza/:anio/:mes/zip?tipoEnvio=N|C — Balanza XML en .zip. */
router.get(
  '/contabilidad-electronica/balanza/:anio/:mes/zip',
  asyncHandler(async (req: Request, res: Response) => {
    const tipo = req.query.tipoEnvio === 'C' ? 'C' : 'N';
    await enviarXmlZip(res, await contabElec.balanzaXml(
      companyId(req), Number(req.params.anio), Number(req.params.mes), tipo));
  })
);

/** GET /accounting/contabilidad-electronica/catalogo/:anio/:mes/preview — vista previa (JSON). */
router.get(
  '/contabilidad-electronica/catalogo/:anio/:mes/preview',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await contabElec.catalogoPreview(companyId(req), Number(req.params.anio), Number(req.params.mes)) });
  })
);

/** GET /accounting/contabilidad-electronica/balanza/:anio/:mes/preview — vista previa (JSON). */
router.get(
  '/contabilidad-electronica/balanza/:anio/:mes/preview',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await contabElec.balanzaPreview(companyId(req), Number(req.params.anio), Number(req.params.mes)) });
  })
);

/* ── Plantillas de cuentas (2027-01-01h): la configuración que «se queda para todos».
 * Viaja por NOMBRE y agrupador, nunca por número; aplicarla pide confirmar cada renglón. */
router.get(
  '/plantillas-cuentas/:clave',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await plantillas.obtenerPlantilla(String(req.params.clave)) });
  })
);
router.get(
  '/plantillas-cuentas/:clave/propuesta',
  requireCapability('contabilidad:catalogo'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await plantillas.propuestaPlantilla(companyId(req), String(req.params.clave)) });
  })
);
router.post(
  '/plantillas-cuentas/:clave/aplicar',
  requireCapability('contabilidad:catalogo'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await plantillas.aplicarPlantilla(companyId(req), String(req.params.clave), req.body?.decisiones) });
  })
);
/** Guardarla es de plataforma: la ven TODAS las empresas. Sólo el súper admin. */
router.post(
  '/plantillas-cuentas/:clave/guardar',
  authorize('SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await plantillas.guardarPlantilla(companyId(req), String(req.params.clave), req.user?.userId) });
  })
);

export default router;
