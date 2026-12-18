/**
 * /satgo/consultas — consultas SatGo por EMPRESA (gated: módulo contabilidad).
 *
 *  GET  /satgo/consultas/info-fiscal                      Información fiscal GUARDADA (sin tocar SatGo)
 *  POST /satgo/consultas/info-fiscal/refrescar            Re-consulta (CIEC), guarda y devuelve
 *  GET  /satgo/consultas/declaraciones?ejercicio=&mes=    Declaraciones (ZIP, CIEC)
 *  GET  /satgo/consultas/validar-cfdi?re=&rr=&tt=&id=&fe= Estado de un CFDI (sin CIEC)
 *
 * authenticateToken + requireModule('contabilidad') se aplican al montar (gated) en app.ts.
 */
import { Router, Request, Response } from 'express';
import { asyncHandler, ValidationError } from '../../middleware/errorHandler';
import * as consultas from './satgo.consultas.service';
import * as buzon from './buzon-sync.service';
import * as extras from './satgo-extras.service';
import { requerimientosSinLeer } from './buzon-archivo.service';
import { empresasDelUsuario } from '../auth/companies-de-usuario.service';

const router = Router();

function companyId(req: Request): string {
  if (!req.user?.companyId) throw new ValidationError('Company ID is required');
  return req.user.companyId;
}

// Lo GUARDADO (presentación): no toca SatGo; null si nunca se consultó.
router.get('/info-fiscal', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await consultas.infoFiscalGuardada(companyId(req)) });
}));

// Re-consulta en el SAT (CIEC), guarda y devuelve lo nuevo.
router.post('/info-fiscal/refrescar', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await consultas.infoFiscalRefrescar(companyId(req)) });
}));

router.get('/declaraciones', asyncHandler(async (req: Request, res: Response) => {
  const ejercicio = parseInt(String(req.query.ejercicio || ''), 10);
  const mes = parseInt(String(req.query.mes || '0'), 10) || 0;
  const { buffer, nombre } = await consultas.declaraciones(companyId(req), ejercicio, mes);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
  res.send(buffer);
}));

router.get('/declaraciones/contenido', asyncHandler(async (req: Request, res: Response) => {
  const ejercicio = parseInt(String(req.query.ejercicio || ''), 10);
  const mes = parseInt(String(req.query.mes || '0'), 10) || 0;
  // forzar=1 → vuelve a bajar de SatGo y sustituye el respaldo (clic en el año).
  const forzar = req.query.forzar === '1' || req.query.forzar === 'true';
  res.json({ success: true, data: await consultas.declaracionesContenido(companyId(req), ejercicio, mes, forzar) });
}));

// Resumen de los años ya respaldados (cuántos documentos por mes), SIN tocar SatGo.
router.get('/declaraciones/resumen', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await consultas.declaracionesResumen(companyId(req)) });
}));

// Buzón del SAT, en tres: comunicados, notificaciones y requerimientos.
//
// SE LEE DEL ARCHIVO, no del portal. El SAT retira del buzón lo que pasa de unos
// meses, y mientras esto se consultaba en vivo, eso se perdía. Ahora se guarda y
// se conserva dos años: la pantalla abre al instante y sigue enseñando lo que
// había aunque el portal esté caído. Para traer lo nuevo está «Actualizar».
router.get('/buzon', asyncHandler(async (req: Request, res: Response) => {
  const meses = Number(req.query.meses) || undefined;
  res.json({ success: true, data: await buzon.buzonDesdeArchivo(companyId(req), {
    meses,
    /* La primera vez de una empresa se pregunta una vez: un buzón vacío parece
     * decir «no tienes nada del SAT», que no es lo mismo que «no se ha mirado». */
    sincronizarSiVacio: true,
  }) });
}));

// «Actualizar»: pregunta al portal, guarda lo que traiga y purga lo de más de
// dos años. Se pide TODO lo que el proveedor da (24 meses), no seis: lo que se
// descarte hoy por viejo no vuelve a estar disponible mañana.
router.post('/buzon/sincronizar', asyncHandler(async (req: Request, res: Response) => {
  const meses = Number(req.body?.meses) || undefined;
  res.json({ success: true, data: await buzon.sincronizar(companyId(req), { meses }) });
}));

// El buzón EN VIVO, sin pasar por el archivo. Para comprobar la conexión cuando
// algo no cuadra: dice lo que el portal contesta ahora mismo.
router.get('/buzon/en-vivo', asyncHandler(async (req: Request, res: Response) => {
  const meses = Number(req.query.meses) || undefined;
  res.json({ success: true, data: await consultas.buzonNotificaciones(companyId(req), meses) });
}));

// Contenido de un comunicado (para leerlo): PDF y/o texto. Si ya se bajó una
// vez, sale del archivo sin molestar al portal. `?forzar=true` reintenta, que es
// lo que hace falta cuando el proveedor contestó `descargaExitosa:false`.
router.get('/buzon/comunicado/:id', asyncHandler(async (req: Request, res: Response) => {
  const forzar = String(req.query.forzar || '') === 'true';
  res.json({ success: true, data: await buzon.contenidoDeEntrada(
    companyId(req), 'comunicado', String(req.params.id), { forzar }) });
}));

// POST /buzon/:clase/:id/texto — guardar el texto que el contribuyente pego
// del portal del SAT.
//
// POR QUE HACE FALTA UNA RUTA PARA ESTO. El contrato de SatGo tiene UN endpoint
// de comunicados y su `ComunicadoFile` tiene diez campos; ninguno lleva el
// cuerpo. El cuerpo existe -el SAT lo publica como HTML desplegable dentro de
// su portal, con tablas de periodos e importes- pero el proveedor no lo expone.
// Reintentar la descarga no lo va a traer nunca.
//
// Guardarlo si aporta lo que el portal no da: PERMANENCIA. El buzon del SAT no
// conserva los comunicados para siempre; NEXO guarda veinte anos.
router.post('/buzon/:clase/:id/texto', asyncHandler(async (req: Request, res: Response) => {
  const clase = String(req.params.clase);
  if (clase !== 'comunicado' && clase !== 'notificacion' && clase !== 'requerimiento') {
    throw new ValidationError('Clase de mensaje desconocida.');
  }
  const data = await buzon.guardarTextoDePortal(
    companyId(req), clase as any, String(req.params.id),
    String(req.body?.texto || ''), req.user?.userId || null);
  res.json({ success: true, data });
}));

// Contenido de una NOTIFICACIÓN o un REQUERIMIENTO: documento notificado, acuse y
// todos los campos del trámite. Es otra consulta distinta a la de comunicados —
// pedirle a `comunicadosfiel` un aviso no devuelve nada, que es lo que pasaba.
router.get('/buzon/notificacion/:id', asyncHandler(async (req: Request, res: Response) => {
  const forzar = String(req.query.forzar || '') === 'true';
  const clase = String(req.query.clase || '') === 'requerimiento' ? 'requerimiento' : 'notificacion';
  res.json({ success: true, data: await buzon.contenidoDeEntrada(
    companyId(req), clase as any, String(req.params.id), { forzar }) });
}));

// LA ALERTA DE REQUERIMIENTOS, de TODAS las empresas del usuario.
//
// Por qué no va por empresa como el resto del buzón: un requerimiento obliga y
// corre plazo, y quien lleva varias empresas no puede abrir el panel de cada
// una a ver si llegó algo. Esta dice cuál empresa y qué llegó, de una vez.
//
// Es un AVISO, no una lectura: no trae el documento ni el texto. Atender un
// requerimiento se hace en el portal del SAT, no aquí.
router.get('/buzon/requerimientos', asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user?.userId;
  if (!userId) throw new ValidationError('Sesión requerida');
  const dias = Number(req.query.dias) || undefined;

  const empresas = await empresasDelUsuario(userId);
  const ids = empresas.map((e) => e.id);
  const pendientes = await requerimientosSinLeer(ids, { dias });

  res.json({ success: true, data: { total: pendientes.length, empresas: ids.length, pendientes } });
}));

// SOLICITUDES DE CANCELACIÓN pendientes de aprobar.
//
// Cuando un proveedor cancela una factura que requiere tu aceptación, el SAT te
// pone la petición y corren 72 horas: pasado el plazo SE CANCELA SOLA. Una
// factura de la que ya dedujiste el IVA puede quedar cancelada sin que nadie
// haya dicho que sí, sólo porque nadie entró al portal esa semana.
//
// El proveedor devuelve sólo los UUID; aquí se cruzan con la bóveda para decir
// de quién es y de cuánto. No requiere e.firma.
router.get('/cancelaciones-pendientes', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await consultas.cancelacionesPendientes(companyId(req)) });
}));

// RESPONDER una de esas peticiones: aceptarla o rechazarla sin ir al portal.
//
// Es POST y no GET a proposito: ACEPTAR ES IRREVERSIBLE y tiene efecto fiscal
// -si ya dedujiste esa factura, aceptar la cancelacion te deja sin el
// comprobante del gasto-. Un GET lo dispararia un prefetch del navegador, un
// robot de busqueda o un historial; esto tiene que pedirlo una persona.
//
// La pantalla ensena de quien es la factura y de cuanto ANTES de preguntar, y
// pide confirmacion. Aqui solo se comprueba que venga lo minimo.
router.post('/cancelaciones/responder', asyncHandler(async (req: Request, res: Response) => {
  const { uuid, respuesta } = req.body || {};
  res.json({
    success: true,
    data: await consultas.responderCancelacion(companyId(req), uuid, respuesta),
  });
}));

router.get('/validar-cfdi', asyncHandler(async (req: Request, res: Response) => {
  const data = await consultas.validarCfdi(companyId(req), {
    re: req.query.re as string, rr: req.query.rr as string,
    tt: req.query.tt as string, id: req.query.id as string, fe: req.query.fe as string,
  });
  res.json({ success: true, data });
}));

/* ══════════════════════════════════════════════════════════════════════════
 * LO QUE FALTABA DE LA COLECCION DEL PROVEEDOR
 * ══════════════════════════════════════════════════════════════════════════ */

// GET /satgo/consultas/efos/:rfc — la lista negra del 69-B.
//
// Si un proveedor esta como DEFINITIVO, sus facturas NO amparan deduccion. Hoy
// eso se descubre cuando el SAT lo rechaza, con los ejercicios ya presentados.
// No requiere e.firma ni CIEC: es un padron publico.
router.get('/efos/:rfc', asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await extras.consultarEfos(req.params.rfc) });
}));

// POST /satgo/consultas/opinion/validar-pdf — cotejar contra el SAT la opinion
// de cumplimiento que manda un tercero. Un PDF se retoca en dos minutos.
router.post('/opinion/validar-pdf', asyncHandler(async (req: Request, res: Response) => {
  const b64 = String(req.body?.pdfBase64 || '');
  if (!b64) throw new ValidationError('Falta el PDF de la opinion (pdfBase64).');
  const data = await extras.validarOpinionPdf(
    Buffer.from(b64.replace(/^data:[^,]+,/, ''), 'base64'),
    String(req.body?.nombre || 'opinion.pdf'));
  res.json({ success: true, data });
}));

// POST /satgo/consultas/cfdi/solicitar-folio — pedir UN CFDI por UUID, sin
// rango de fechas. Para tapar un hueco suelto de la boveda sin bajar un mes.
router.post('/cfdi/solicitar-folio', asyncHandler(async (req: Request, res: Response) => {
  const cred = await consultas.efirmaDeEmpresa(companyId(req));
  if (!cred) throw new ValidationError('Hace falta la e.firma de la empresa, y no esta cargada.');
  res.json({
    success: true,
    data: await extras.solicitarCfdiPorFolio(cred as any, String(req.body?.uuid || '')),
  });
}));

export default router;
