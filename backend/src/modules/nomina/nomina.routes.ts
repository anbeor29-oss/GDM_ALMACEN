/**
 * /nomina — expediente del personal y parámetros patronales.
 *
 * QUIÉN ENTRA AQUÍ
 * La nómina es el dato más sensible del sistema: sueldos, CURP, cuentas
 * bancarias y órdenes judiciales de pensión alimenticia. No es "un módulo más"
 * que se le pueda encender a quien captura facturas.
 *
 * Por eso el acceso está cerrado al grupo ADMIN_ALL (requireModule('nomina'))
 * y la escritura además exige rol ADMIN o SUPER_ADMIN. Es la postura
 * restrictiva a propósito: abrirlo después a un grupo de Recursos Humanos es
 * una línea; recoger sueldos que ya se vieron, no se puede.
 */

import { Router, Request, Response } from 'express';
import multer from 'multer';
import archiver from 'archiver';
import * as fs from 'fs';
import * as path from 'path';
import { authenticateToken, authorize, requireCapability } from '../../middleware/authentication';
import { requireModule } from '../../middleware/permissions';
import { asyncHandler, ValidationError, NotFoundError } from '../../middleware/errorHandler';
import * as empleados from './empleados.service';
import * as vacaciones from './vacaciones.service';
import * as imssIdse from './imss-idse.service';
import { TipoIdse, validarArchivoIdse } from './imss-idse';
import * as suaExport from './sua-export.service';
import { validarArchivoSua } from './sua-export';
import { armarLotePrueba } from './sua-lote-prueba.service';
import * as parametros from './parametros.service';
import * as registrosPatronales from './registros-patronales.service';
import * as isn from './isn.service';
import * as ejercicios from './ejercicios.service';
import { tablasIsr, aniosConTablasIsr } from './tablas-isr.data';
import * as periodos from './periodos.service';
import * as creditos from './creditos.service';
import * as expediente from './expediente.service';
import * as nominaImport from './nomina-import.service';
import * as prenomina from './prenomina.service';
import { generarExcel } from './prenomina-excel.service';
import { generarListaDeRaya } from './lista-de-raya.service';
import * as ptu from './ptu.service';
import { generarExcel as generarPtuExcel } from './ptu-excel.service';
import * as reportes from './reportes.service';
import * as finiquito from './finiquito.service';
import { generarReciboPDF } from './pdf-recibo.service';
import * as cierre from './cierre.service';
import * as conceptosCuenta from './conceptos-cuenta.service';
import * as nominaPoliza from './nomina-poliza.service';
import * as docBaja from './documento-baja.service';
import * as plantillaEmp from './plantilla-empleados.service';
import * as nominaRecuperados from './nomina-recuperados.service';
import { miConsumoDeTimbres } from '../billing/facturacion-usuarios.service';
import * as revisionNomina from './revision-nomina.service';
import { diasDescansoObligatorio, diasDescansoEnRango, diaDeLaSemana } from './dias-descanso';
import { generarExcelRevision, generarPdfRevision } from './revision-excel.service';
import * as tiempoExtra from './tiempo-extra.service';
import { generarExcelTe, generarPdfTe } from './tiempo-extra-excel.service';
import * as sbcBimestral from './sbc-bimestral.service';
import * as envioRecibos from './envio-recibos.service';
import { BANKS_MX } from '../suppliers/banks-mx';
import { PERCEPCIONES, DEDUCCIONES } from './motor';

const router = Router();

router.use(authenticateToken);
router.use(requireModule('nomina'));

/** Sólo ADMIN escribe. MANAGER no: puede ver la plantilla, no cambiar sueldos. */
/**
 * Quién puede MOVER la nómina.
 *
 * Antes era `authorize('ADMIN','SUPER_ADMIN')`: sólo administradores. Eso dejaba
 * a Recursos Humanos —el departamento cuyo trabajo ES la nómina— viendo las
 * pantallas en sólo lectura, y obligaba a darles rol de administrador de la
 * empresa entera para que pudieran capturar una quincena.
 *
 * Ahora es una capacidad. La trae el grupo RECURSOS_HUMANOS, y cualquier
 * administrador puede otorgarla a alguien más sin cambiarlo de grupo.
 *
 * OJO CON LO QUE **NO** CAMBIÓ
 * Un MANAGER no la hereda por su rango, aunque herede todas las demás. Sueldos,
 * CURP, cuentas bancarias y órdenes de pensión alimenticia son el dato más
 * sensible del sistema, y el gerente del almacén no tiene por qué verlos por el
 * hecho de ser gerente. Ver NO_HEREDA_MANAGER en capabilities.ts.
 */
const soloAdmin = requireCapability('nomina:manage');

/* El acuse del IDSE es un PDF chico; se recibe en memoria y se guarda en la base
 * (el disco de Render es efímero). 10 MB de tope: un acuse no llega ni cerca. */
const subirAcuse = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
const subirNomina = multer({ storage: multer.memoryStorage(), limits: { fileSize: 30 * 1024 * 1024, files: 10 } });

function companyId(req: Request): string {
  if (!req.user?.companyId) throw new ValidationError('Falta la empresa activa');
  return req.user.companyId;
}

/* ═════════════════════ CATÁLOGOS DEL SAT ═════════════════════ */

/** Lo que la pantalla necesita para pintar sus selectores. */
router.get(
  '/catalogos',
  asyncHandler(async (_req: Request, res: Response) => {
    res.json({
      success: true,
      data: {
        tiposContrato: empleados.TIPOS_CONTRATO,
        tiposRegimen: empleados.TIPOS_REGIMEN,
        tiposJornada: empleados.TIPOS_JORNADA,
        periodicidades: empleados.PERIODICIDADES,
        riesgosPuesto: empleados.RIESGOS_PUESTO,
        zonas: empleados.ZONAS,
        tiposNomina: empleados.TIPOS_NOMINA,
        /* Conceptos de percepción y deducción con su regla de exención — los
         * necesita la prenómina para ofrecer el catálogo y explicar por qué un
         * concepto gravó lo que gravó. */
        percepciones: PERCEPCIONES,
        deducciones: DEDUCCIONES,
        clavesSatPeriodicidad: periodos.CLAVE_SAT,
        /* Bancos con su clave de 3 dígitos — la misma que forma los primeros
         * tres de la CLABE y la que va en nomina12:Receptor/@Banco. Se reusa el
         * catálogo que ya usa Proveedores en vez de tener dos listas que un día
         * digan cosas distintas. */
        bancos: BANKS_MX,
        origenesCredito: creditos.ORIGENES,
        tiposBitacora: expediente.TIPOS_BITACORA,
        tiposEntrega: expediente.TIPOS_ENTREGA,
        estadosDevolucion: expediente.ESTADOS_DEVOLUCION,
      },
    });
  })
);


/* ═════════════════ BITÁCORA Y ENTREGAS ═════════════════
 *
 * Lo confidencial se filtra en el SERVIDOR, no en la pantalla: lo que no se
 * manda no se puede mirar en el inspector del navegador. Sólo ADMIN lo ve.
 */

router.get(
  '/empleados/:id/bitacora',
  asyncHandler(async (req: Request, res: Response) => {
    const esAdmin = ['ADMIN', 'SUPER_ADMIN'].includes(req.user?.role || '');
    const notas = await expediente.listarBitacora(companyId(req), req.params.id, {
      verConfidenciales: esAdmin,
    });
    res.json({ success: true, data: { notas, veConfidenciales: esAdmin } });
  })
);

router.post(
  '/bitacora',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const n = await expediente.crearNota(companyId(req), req.body || {}, req.user?.userId);
    res.status(201).json({ success: true, data: n });
  })
);

/** Se cancela con su motivo. No hay borrado: el rastro es parte del historial. */
router.post(
  '/bitacora/:id/cancelar',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const n = await expediente.cancelarNota(companyId(req), req.params.id, req.body?.motivo);
    res.json({ success: true, data: n });
  })
);

router.get(
  '/empleados/:id/entregas',
  asyncHandler(async (req: Request, res: Response) => {
    const entregas = await expediente.listarEntregas(companyId(req), req.params.id);
    res.json({ success: true, data: { entregas } });
  })
);

router.post(
  '/entregas',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const e = await expediente.registrarEntrega(companyId(req), req.body || {}, req.user?.userId);
    res.status(201).json({ success: true, data: e });
  })
);

/** La foto de una entrega (evidencia visual). Aparte del listado para no engordarlo. */
router.get(
  '/entregas/:id/foto',
  asyncHandler(async (req: Request, res: Response) => {
    const foto = await expediente.fotoDeEntrega(companyId(req), req.params.id);
    res.json({ success: true, data: { foto } });
  })
);

router.post(
  '/entregas/:id/devolucion',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const e = await expediente.registrarDevolucion(companyId(req), req.params.id, req.body || {});
    res.json({ success: true, data: e });
  })
);

/** Lo que el trabajador todavía tiene: es la consulta del finiquito. */
router.get(
  '/empleados/:id/en-su-poder',
  asyncHandler(async (req: Request, res: Response) => {
    const articulos = await expediente.enSuPoder(companyId(req), req.params.id);
    res.json({ success: true, data: { articulos } });
  })
);


/* ═════════════════ PRENÓMINA ═════════════════
 *
 * SÓLO CALCULA. La prenómina se corre veinte veces mientras se ajustan días y
 * conceptos; si escribiera, una corrida interrumpida dejaría medio periodo
 * pagado y medio no. Se persiste al cerrar el periodo, no antes.
 */

router.get(
  '/prenomina/:periodoId',
  asyncHandler(async (req: Request, res: Response) => {
    const r = await prenomina.calcular(companyId(req), req.params.periodoId);
    res.json({ success: true, data: r });
  })
);

/**
 * POST /prenomina/:periodoId — recalcula con lo capturado en la rejilla.
 *
 * Body: { captura: [{ empleadoId, dias?, otrosIngresos?, otrasDeducciones? }] }
 *
 * Es POST y no GET porque la captura puede ser larga —cincuenta trabajadores
 * con sus conceptos no caben en una URL— pero NO escribe nada: el resultado se
 * calcula al vuelo, igual que el GET. Lo que se persiste es el cierre.
 */
router.post(
  '/prenomina/:periodoId',
  asyncHandler(async (req: Request, res: Response) => {
    /* Se guarda ANTES de calcular: si el cálculo truena por un dato del
     * expediente, lo que la persona tecleó ya quedó a salvo. Perder media hora
     * de captura por un RFC mal escrito sería el peor de los dos males. */
    if (Array.isArray(req.body?.captura)) {
      await prenomina.guardarCaptura(
        companyId(req), req.params.periodoId, req.body.captura, req.user?.userId
      );
    }
    const r = await prenomina.calcular(companyId(req), req.params.periodoId, {
      captura: Array.isArray(req.body?.captura) ? req.body.captura : [],
    });
    res.json({ success: true, data: r });
  })
);

/**
 * POST /prenomina/:periodoId/incidencias-checador — el reloj checador arma la
 * nómina: trae las FALTAS del periodo (y detecta retardos) y las aplica como la
 * deducción 020 (en días, con séptimo Art. 69). Sólo trabajadores con turno FIJO.
 */
router.post(
  '/prenomina/:periodoId/incidencias-checador',
  asyncHandler(async (req: Request, res: Response) => {
    const r = await prenomina.incidenciasChecador(companyId(req), req.params.periodoId, req.user?.userId);
    res.json({ success: true, data: r });
  })
);

/**
 * POST /prenomina/:periodoId/asistencia-default — asistencia COMPLETA a todos:
 * quita las faltas del checador y deja los días del periodo (7/15/16/30).
 */
router.post(
  '/prenomina/:periodoId/asistencia-default',
  asyncHandler(async (req: Request, res: Response) => {
    const r = await prenomina.asistenciaPorDefecto(companyId(req), req.params.periodoId, req.user?.userId);
    res.json({ success: true, data: r });
  })
);

/**
 * POST /prenomina/:periodoId/excel — la prenómina como hoja de cálculo.
 *
 * Es POST porque lleva la captura de la rejilla en el cuerpo: lo que se exporta
 * tiene que ser lo que se está viendo, no un recálculo sin los conceptos que
 * alguien acaba de teclear.
 */
router.post(
  '/prenomina/:periodoId/excel',
  asyncHandler(async (req: Request, res: Response) => {
    /* Por omisión sale la LISTA DE RAYA —el formato de la casa, con una columna
     * por concepto—. El desglose de dos hojas sigue disponible con
     * ?detalle=true: sirve cuando un número no cuadra y hay que ver el gravado
     * y el exento de cada percepción. */
    const armar = req.query.detalle === 'true' ? generarExcel : generarListaDeRaya;
    const { buffer, nombre } = await armar(
      companyId(req), req.params.periodoId,
      Array.isArray(req.body?.captura) ? req.body.captura : []
    );
    res.setHeader('Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(buffer);
  })
);

/**
 * POST /prenomina/:periodoId/cerrar — congela los recibos y genera los XML.
 *
 * Es lo ÚNICO de la nómina que escribe de verdad, y por eso sólo ADMIN. Va todo
 * en una transacción: recibos, abonos de créditos y el cambio de estatus del
 * periodo. Un cierre a medias —recibos sin abonar los préstamos— haría que al
 * trabajador se le descuente dos veces el periodo siguiente.
 */
router.post(
  '/prenomina/:periodoId/cerrar',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const r = await cierre.cerrarPeriodo(
      companyId(req), req.params.periodoId,
      Array.isArray(req.body?.captura) ? req.body.captura : [],
      req.user?.userId
    );
    res.json({ success: true, data: r });
  })
);


/* ═════════════════ CFDI DE NÓMINA ═════════════════ */

router.get(
  '/recibos',
  asyncHandler(async (req: Request, res: Response) => {
    const recibos = await cierre.listarRecibos(companyId(req), {
      estatus: req.query.estatus as string | undefined,
      periodoId: req.query.periodoId as string | undefined,
    });
    res.json({ success: true, data: { recibos } });
  })
);

/**
 * POST /recibos/timbrar — el paso que no se deshace.
 *
 * Va aparte del cierre a propósito: timbrar gasta timbres y deshacerlo exige
 * una cancelación ante el SAT.
 */
router.post(
  '/recibos/timbrar',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const ids: string[] = Array.isArray(req.body?.ids) ? req.body.ids : [];
    if (ids.length === 0) throw new ValidationError('No elegiste ningún recibo');
    const r = await cierre.timbrarVarios(companyId(req), ids);
    res.json({ success: true, data: r });
  })
);


/**
 * GET /recibos/:id/pdf — el recibo en papel.
 *
 * Sale del XML y no de la base: el XML es lo que se le mandó al SAT y lo que el
 * trabajador puede verificar. Armarlo con las columnas de la tabla haría que
 * una corrección al expediente cambiara el papel sin cambiar el comprobante.
 *
 * Sirve antes y después de timbrar; sin timbre lleva su sello de agua.
 */
router.get(
  '/recibos/:id/pdf',
  asyncHandler(async (req: Request, res: Response) => {
    const { buffer, nombre } = await generarReciboPDF(companyId(req), req.params.id);
    const disp = req.query.descargar === 'true' ? 'attachment' : 'inline';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${disp}; filename="${nombre}"`);
    res.send(buffer);
  })
);


/** El XML del recibo — el timbrado si ya lo está, el pre-timbre si no. */
router.get(
  '/recibos/:id/xml',
  asyncHandler(async (req: Request, res: Response) => {
    const r = await cierre.xmlDelRecibo(companyId(req), req.params.id);
    if (req.query.descargar === 'true') {
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Content-Disposition',
        `attachment; filename="nomina-${r.num_empleado}.xml"`);
      res.send(r.xml);
      return;
    }
    res.json({ success: true, data: r });
  })
);

/* ── REVISIÓN ANUAL de la nómina ──
 * Arma desde la bóveda (emitidos tipo N) la base del año organizada por trabajador,
 * mes y semana, para revisar los recibos (etapa 1: datos; el recálculo legal sigue). */
router.get('/revision/anios', asyncHandler(async (req: Request, res: Response) =>
  res.json({ success: true, data: await revisionNomina.aniosConNomina(companyId(req)) })));

router.get('/revision/:anio', asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.params.anio);
  if (!Number.isInteger(anio) || anio < 2000 || anio > 2100) throw new ValidationError('Año inválido.');
  res.json({ success: true, data: await revisionNomina.revisionAnual(companyId(req), anio) });
}));

/** Revisión de cálculos — ISR mensual (Art. 96 + subsidio) recalculado vs. lo timbrado. */
router.get('/revision/:anio/isr', asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.params.anio);
  if (!Number.isInteger(anio) || anio < 2000 || anio > 2100) throw new ValidationError('Año inválido.');
  res.json({ success: true, data: await revisionNomina.revisionCalculosIsr(companyId(req), anio) });
}));

/** Revisión de cálculos — IMSS (cuota obrera) recalculado + consistencia de Infonavit. */
router.get('/revision/:anio/imss', asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.params.anio);
  if (!Number.isInteger(anio) || anio < 2000 || anio > 2100) throw new ValidationError('Año inválido.');
  res.json({ success: true, data: await revisionNomina.revisionCalculosImss(companyId(req), anio) });
}));

/** Revisión del año en Excel (varias hojas: base + ISR + IMSS/Infonavit). */
router.get('/revision/:anio/excel', asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.params.anio);
  if (!Number.isInteger(anio) || anio < 2000 || anio > 2100) throw new ValidationError('Año inválido.');
  const { buffer, nombre } = await generarExcelRevision(companyId(req), anio);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
  res.send(buffer);
}));

/** PDF formal de diferencias de la revisión (ISR / IMSS / Infonavit: original vs recalculado). */
router.get('/revision/:anio/pdf', asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.params.anio);
  if (!Number.isInteger(anio) || anio < 2000 || anio > 2100) throw new ValidationError('Año inválido.');
  const { buffer, nombre } = await generarPdfRevision(companyId(req), anio);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
  res.send(buffer);
}));

/* ── TIEMPO EXTRAORDINARIO (Checador, etapas 2/3) ──
 * Parámetros legales versionados (antes que :periodoId para no colisionar). */
router.get('/tiempo-extra/parametros', asyncHandler(async (req: Request, res: Response) =>
  res.json({ success: true, data: await tiempoExtra.listarParametros() })));

router.put('/tiempo-extra/parametros', soloAdmin, asyncHandler(async (req: Request, res: Response) =>
  res.json({ success: true, data: await tiempoExtra.guardarParametros(req.body || {}, req.user?.userId) })));

/** Autoriza/rechaza un renglón (segmento extra: no colisiona con :periodoId). */
router.post('/tiempo-extra/registro/:id/autorizar', soloAdmin, asyncHandler(async (req: Request, res: Response) =>
  res.json({ success: true, data: await tiempoExtra.autorizar(companyId(req), req.params.id, req.body?.minutos ?? null, req.user?.userId) })));

router.post('/tiempo-extra/registro/:id/rechazar', soloAdmin, asyncHandler(async (req: Request, res: Response) =>
  res.json({ success: true, data: await tiempoExtra.rechazar(companyId(req), req.params.id, String(req.body?.motivo || ''), req.user?.userId) })));

/** Detecta + calcula el TE del periodo. */
router.post('/tiempo-extra/:periodoId/detectar', soloAdmin, asyncHandler(async (req: Request, res: Response) =>
  res.json({ success: true, data: await tiempoExtra.detectarYCalcular(companyId(req), req.params.periodoId, req.user?.userId) })));

/** Autoriza TODO lo pendiente del periodo. */
router.post('/tiempo-extra/:periodoId/autorizar-todos', soloAdmin, asyncHandler(async (req: Request, res: Response) =>
  res.json({ success: true, data: await tiempoExtra.autorizarTodos(companyId(req), req.params.periodoId, req.user?.userId) })));

/** Manda el TE autorizado a la prenómina (percepción 019 Horas extra). */
router.post('/tiempo-extra/:periodoId/a-nomina', soloAdmin, asyncHandler(async (req: Request, res: Response) =>
  res.json({ success: true, data: await tiempoExtra.aNomina(companyId(req), req.params.periodoId, req.user?.userId) })));

/** Reporte del TE del periodo en Excel / PDF. */
router.get('/tiempo-extra/:periodoId/excel', asyncHandler(async (req: Request, res: Response) => {
  const { buffer, nombre } = await generarExcelTe(companyId(req), req.params.periodoId);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
  res.send(buffer);
}));
router.get('/tiempo-extra/:periodoId/pdf', asyncHandler(async (req: Request, res: Response) => {
  const { buffer, nombre } = await generarPdfTe(companyId(req), req.params.periodoId);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
  res.send(buffer);
}));

/* ── SBC bimestral / salario variable (Checador etapa 4) ── */
router.get('/sbc/integracion', asyncHandler(async (req: Request, res: Response) =>
  res.json({ success: true, data: await sbcBimestral.listarIntegracion(companyId(req)) })));

router.put('/sbc/integracion', soloAdmin, asyncHandler(async (req: Request, res: Response) =>
  res.json({ success: true, data: await sbcBimestral.guardarIntegracion(
    companyId(req), String(req.body?.clave || ''), req.body?.integra, req.user?.userId) })));

/** Calcula (y guarda) el SBC variable del bimestre. */
router.post('/sbc/:anio/:bimestre/calcular', soloAdmin, asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.params.anio), bim = Number(req.params.bimestre);
  if (!Number.isInteger(anio) || anio < 2000 || anio > 2100) throw new ValidationError('Año inválido.');
  res.json({ success: true, data: await sbcBimestral.calcular(companyId(req), anio, bim) });
}));

/** Lista el TE del periodo. */
router.get('/tiempo-extra/:periodoId', asyncHandler(async (req: Request, res: Response) =>
  res.json({ success: true, data: await tiempoExtra.listar(companyId(req), req.params.periodoId) })));

/* ── CFDI de nómina RECUPERADOS (histórico timbrado en la bóveda) ──
 * Timbrados de periodos anteriores rescatados del respaldo: se listan, se descarga
 * su XML (para dar de alta con el otro menú) y de un clic se pasa al trabajador a activo. */
router.get('/cfdi-recuperados', asyncHandler(async (req: Request, res: Response) =>
  res.json({ success: true, data: await nominaRecuperados.listar(companyId(req), {
    anio:   Number(req.query.anio) || undefined,
    desde:  String(req.query.desde  || '').trim() || undefined,
    hasta:  String(req.query.hasta  || '').trim() || undefined,
    nombre: String(req.query.nombre || '').trim() || undefined,
    uuid:   String(req.query.uuid   || '').trim() || undefined,
  }) })));

/** El consumo de timbres de MI empresa: incluidos, usados, excedente y lo que
 *  eso suma al cobro del mes. Es el mismo cálculo del corte del día 30. */
router.get('/mis-timbres', asyncHandler(async (req: Request, res: Response) =>
  res.json({ success: true, data: await miConsumoDeTimbres(companyId(req), String(req.query.periodo || '') || undefined) })));

/** Años con CFDI de nómina recuperados (para el filtro por ejercicio). */
router.get('/cfdi-recuperados/anios', asyncHandler(async (req: Request, res: Response) =>
  res.json({ success: true, data: await nominaRecuperados.aniosDisponibles(companyId(req)) })));

/** Completa los datos VACÍOS del trabajador desde el XML del recibo (migración). */
router.post('/cfdi-recuperados/:uuid/completar', soloAdmin, asyncHandler(async (req: Request, res: Response) =>
  res.json({ success: true, data: await nominaRecuperados.completarDesdeUuid(companyId(req), req.params.uuid) })));

router.get('/cfdi-recuperados/:uuid/xml', asyncHandler(async (req: Request, res: Response) => {
  const r = await nominaRecuperados.xmlDeUuid(companyId(req), req.params.uuid);
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${r.nombre}"`);
  res.send(r.xml);
}));

/** El PDF del recibo (formato detallado), armado desde el XML de la bóveda.
 *  `inline` lo abre en el visor; sin él, se descarga. */
router.get('/cfdi-recuperados/:uuid/pdf', asyncHandler(async (req: Request, res: Response) => {
  const r = await nominaRecuperados.pdfDeUuid(companyId(req), req.params.uuid);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition',
    `${req.query.inline ? 'inline' : 'attachment'}; filename="${r.nombre}"`);
  res.send(r.buffer);
}));

/** Manda el recibo al trabajador: PDF + XML, los dos con el UUID por nombre. */
router.post('/cfdi-recuperados/:uuid/enviar', asyncHandler(async (req: Request, res: Response) =>
  res.json({ success: true, data: await nominaRecuperados.enviarPorCorreo(
    companyId(req), req.params.uuid,
    { correo: req.body?.correo, actingUserEmail: (req as any).user?.email }) })));

/* Envío EN BLOQUE de recuperados. No choca con `/:uuid/enviar` de arriba:
 * aquella tiene un segmento más. */
router.post('/cfdi-recuperados/enviar-varios', asyncHandler(async (req: Request, res: Response) =>
  res.json({ success: true, data: await nominaRecuperados.enviarVariosPorCorreo(
    companyId(req), req.body?.uuids || [],
    { actingUserEmail: (req as any).user?.email }) })));

router.post('/cfdi-recuperados/:uuid/activar', soloAdmin, asyncHandler(async (req: Request, res: Response) =>
  res.json({ success: true, data: await nominaRecuperados.activarTrabajador(companyId(req), req.params.uuid) })));

/** Marca a quién se le manda el recibo por correo. Es decisión, no envío. */
/* ── Envío de recibos por correo ──────────────────────────────────────────
 * Marcar y mandar son dos actos (ver envio-recibos.service): el marcado de
 * arriba decide a quién, esto lo manda. Sólo sale lo TIMBRADO. */

/** Los recibos timbrados del periodo con su correo y si ya se mandaron. */
router.get(
  '/recibos/envio',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const periodoId = req.query.periodoId ? String(req.query.periodoId) : undefined;
    res.json({ success: true, data: await envioRecibos.listaDeEnvio(companyId(req), periodoId) });
  })
);

/** Captura o corrige el correo del trabajador (recibo + expediente). */
router.put(
  '/recibos/:id/correo',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const r = await envioRecibos.setCorreoTrabajador(companyId(req), req.params.id, String(req.body?.correo || ''));
    res.json({ success: true, data: r });
  })
);

/** Manda los recibos: los indicados, o todos los MARCADOS del periodo. */
router.post(
  '/recibos/enviar',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const r = await envioRecibos.enviarRecibos(companyId(req), {
      ids: Array.isArray(req.body?.ids) ? req.body.ids : undefined,
      periodoId: req.body?.periodoId ? String(req.body.periodoId) : undefined,
      reenviar: req.body?.reenviar === true,
      textoAdicional: req.body?.textoAdicional ? String(req.body.textoAdicional) : undefined,
    });
    res.json({
      success: true, data: r,
      message: `${r.enviados} recibo(s) enviado(s)` +
        (r.fallidos ? `, ${r.fallidos} con error` : '') +
        (r.omitidos ? `, ${r.omitidos} omitido(s)` : '') + '.',
    });
  })
);

router.put(
  '/recibos/envio-por-correo',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const r = await cierre.marcarEnvioPorCorreo(
      companyId(req), req.body?.ids || [], !!req.body?.enviar
    );
    res.json({ success: true, data: r });
  })
);


/**
 * POST /prenomina/:periodoId/aplicar-a-varios — el mismo concepto a muchos.
 *
 * Un bono de fin de mes o el día festivo le toca a la plantilla entera.
 * Capturarlo cien veces es donde se cuelan los errores.
 */
router.post(
  '/prenomina/:periodoId/aplicar-a-varios',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const r = await prenomina.aplicarAVarios(
      companyId(req), req.params.periodoId,
      {
        lado: req.body?.lado === 'egresos' ? 'egresos' : 'ingresos',
        clave: String(req.body?.clave || ''),
        importe: Number(req.body?.importe),
        dias: req.body?.dias === undefined ? undefined : Number(req.body.dias),
        empleadoIds: Array.isArray(req.body?.empleadoIds) ? req.body.empleadoIds : [],
        gravadoManual: req.body?.gravadoManual,
      },
      req.user?.userId
    );
    res.json({ success: true, data: r });
  })
);


/**
 * POST /conceptos/partir — cuánto grava y cuánto exenta lo que se está
 * capturando, antes de aplicarlo.
 *
 * La pantalla podría hacer esta cuenta sola, pero entonces habría DOS copias de
 * las exenciones del Art. 93 y sólo una se arreglaría el día que cambien.
 */
router.post(
  '/conceptos/partir',
  asyncHandler(async (req: Request, res: Response) => {
    const r = await prenomina.partirConceptos(
      companyId(req),
      String(req.body?.periodoId || ''),
      String(req.body?.empleadoId || ''),
      req.body?.lado === 'egresos' ? 'egresos' : 'ingresos',
      Array.isArray(req.body?.lineas) ? req.body.lineas : []
    );
    res.json({ success: true, data: r });
  })
);


/**
 * GET /empleados/:id/finiquito — qué se le debe a quien se va.
 *
 * Devuelve el finiquito y la liquidación POR SEPARADO. Cuál se paga es una
 * decisión jurídica —depende de si la salida fue renuncia o despido— y el
 * sistema no la toma: la muestra y quien liquida elige.
 *
 * No escribe nada. El pago se hace generando un periodo ESPECIAL.
 */
router.get(
  '/empleados/:id/finiquito',
  asyncHandler(async (req: Request, res: Response) => {
    const r = await finiquito.calcular(
      companyId(req),
      req.params.id,
      String(req.query.fechaBaja || new Date().toISOString().slice(0, 10)),
      {
        vacacionesYaDisfrutadas: Number(req.query.vacacionesYaDisfrutadas) || 0,
        diasPendientesDePagar:   Number(req.query.diasPendientesDePagar) || 0,
        indemnizacionDias: req.query.indemnizacionDias != null
          ? Number(req.query.indemnizacionDias) : undefined,
      }
    );
    res.json({ success: true, data: r });
  })
);


/**
 * POST /empleados/:id/finiquito/a-nomina-especial — deja el pago listo.
 *
 * Crea un periodo ESPECIAL de UNA sola persona con sus días pendientes y los
 * conceptos del finiquito o de la liquidación. No da de baja al trabajador: eso
 * es otra acción, y separarlas permite recalcular sin volver a darla.
 */
router.post(
  '/empleados/:id/finiquito/a-nomina-especial',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const r = await finiquito.pasarANominaEspecial(
      companyId(req),
      req.params.id,
      {
        fechaBaja: String(req.body?.fechaBaja || ''),
        tipo: req.body?.tipo === 'LIQUIDACION' ? 'LIQUIDACION' : 'FINIQUITO',
        desde: req.body?.desde,
        vacacionesYaDisfrutadas: Number(req.body?.vacacionesYaDisfrutadas) || 0,
        indemnizacionDias: req.body?.indemnizacionDias != null
          ? Number(req.body.indemnizacionDias) : undefined,
        motivo: req.body?.motivo,
        fechaPago: req.body?.fechaPago,
      }
    );
    res.json({ success: true, data: r });
  })
);


/* ═════════════════════ REPORTES ═════════════════════ */

/**
 * GET /reportes/periodos?anio= — qué periodos CERRADOS hay.
 *
 * La pantalla lo pide antes de ofrecer un rango: proponer "del 1 al 53" cuando
 * sólo hay ocho cerrados manda a pedir reportes vacíos.
 */
router.get(
  '/reportes/periodos',
  asyncHandler(async (req: Request, res: Response) => {
    const anio = Number(req.query.anio) || new Date().getFullYear();
    const r = await reportes.periodosDisponibles(companyId(req), anio);
    res.json({ success: true, data: { anio, porTipo: r } });
  })
);

/** GET /reportes/:que/excel — el mismo reporte, en hoja de cálculo. */
router.get(
  '/reportes/:que/excel',
  asyncHandler(async (req: Request, res: Response) => {
    const { buffer, nombre } = await reportes.generarExcel(
      companyId(req),
      req.params.que as reportes.TipoReporte,
      {
        anio:  Number(req.query.anio)  || new Date().getFullYear(),
        tipo:  (req.query.tipo as any) || 'SEMANAL',
        desde: Number(req.query.desde) || 1,
        hasta: Number(req.query.hasta) || Number(req.query.desde) || 1,
        empleadoId: (req.query.empleadoId as string) || undefined,
        acumulado: req.query.acumulado === 'true',
      }
    );
    res.setHeader('Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(buffer);
  })
);

/** GET /reportes/:que/pdf — el mismo reporte, en PDF (encabezado de la casa). */
router.get(
  '/reportes/:que/pdf',
  asyncHandler(async (req: Request, res: Response) => {
    const { buffer, nombre } = await reportes.generarPdf(
      companyId(req),
      req.params.que as reportes.TipoReporte,
      {
        anio:  Number(req.query.anio)  || new Date().getFullYear(),
        tipo:  (req.query.tipo as any) || 'SEMANAL',
        desde: Number(req.query.desde) || 1,
        hasta: Number(req.query.hasta) || Number(req.query.desde) || 1,
        empleadoId: (req.query.empleadoId as string) || undefined,
        acumulado: req.query.acumulado === 'true',
      }
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(buffer);
  })
);


/**
 * GET /reportes/:que — prenomina | cfdi | isr | imss
 *
 * Salen de los periodos CERRADOS, sin recalcular: un reporte que recalcula con
 * los datos de hoy daría cifras distintas de las que se pagaron y se
 * declararon, y entonces no sirve para cuadrar.
 */
router.get(
  '/reportes/:que',
  asyncHandler(async (req: Request, res: Response) => {
    const r = await reportes.generar(
      companyId(req),
      req.params.que as reportes.TipoReporte,
      {
        anio:  Number(req.query.anio)  || new Date().getFullYear(),
        tipo:  (req.query.tipo as any) || 'SEMANAL',
        desde: Number(req.query.desde) || 1,
        hasta: Number(req.query.hasta) || Number(req.query.desde) || 1,
        empleadoId: (req.query.empleadoId as string) || undefined,
        acumulado: req.query.acumulado === 'true',
      }
    );
    res.json({ success: true, data: r });
  })
);


/** Cuántos trabajadores le tocan a cada tipo — antes de generar nada. */
router.get(
  '/plantilla-por-tipo',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await prenomina.plantillaPorTipo(companyId(req)) });
  })
);


/* ═════════════════ DEPARTAMENTOS ═════════════════ */

router.get(
  '/departamentos',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: { departamentos: await creditos.listarDepartamentos(companyId(req)) } });
  })
);

router.post(
  '/departamentos',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const d = await creditos.crearDepartamento(companyId(req), req.body?.nombre);
    res.status(201).json({ success: true, data: d });
  })
);


/* ═════════════════ PRÉSTAMOS Y FONACOT ═════════════════
 *
 * No son atributos del trabajador como el INFONAVIT: empiezan, se descuentan y
 * se acaban. Por eso viven aparte y una persona puede tener varios a la vez.
 */

router.get(
  '/creditos',
  asyncHandler(async (req: Request, res: Response) => {
    const lista = await creditos.listar(companyId(req), {
      empleadoId: req.query.empleadoId as string | undefined,
      origen: req.query.origen as any,
      soloActivos: req.query.incluirCerrados === 'true' ? false : true,
    });
    res.json({ success: true, data: { creditos: lista } });
  })
);

router.get(
  '/creditos/:id',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await creditos.obtener(companyId(req), req.params.id) });
  })
);

/** Lo que hay que descontarle a alguien en el siguiente periodo. */
router.get(
  '/empleados/:id/creditos-por-descontar',
  asyncHandler(async (req: Request, res: Response) => {
    const l = await creditos.porDescontar(companyId(req), req.params.id);
    res.json({ success: true, data: { creditos: l } });
  })
);

router.post(
  '/creditos',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const c = await creditos.crear(companyId(req), req.body || {});
    res.status(201).json({ success: true, data: c });
  })
);

/** Aplica el descuento de un periodo: baja el saldo y deja el abono escrito. */
router.post(
  '/creditos/:id/abonar',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const r = await creditos.abonar(companyId(req), req.params.id, req.body || {});
    res.json({ success: true, data: r });
  })
);

router.put(
  '/creditos/:id/estatus',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const c = await creditos.cambiarEstatus(
      companyId(req), req.params.id, req.body?.estatus, req.body?.motivo
    );
    res.json({ success: true, data: c });
  })
);


/* ═════════════════ EJERCICIOS FISCALES ═════════════════
 *
 * Son GLOBALES: la UMA y la tarifa del ISR son del país, no de la empresa. Por
 * eso las escribe SUPER_ADMIN, que es quien opera la plataforma — si las
 * editara cada ADMIN, dos empresas del mismo NEXO calcularían distinto el mismo
 * impuesto. Leerlas sí puede cualquiera que tenga nómina.
 */

const soloPlataforma = authorize('SUPER_ADMIN');

router.get(
  '/ejercicios',
  asyncHandler(async (_req: Request, res: Response) => {
    res.json({ success: true, data: { ejercicios: await ejercicios.listar() } });
  })
);

router.get(
  '/ejercicios/:anio',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await ejercicios.detalle(Number(req.params.anio)) });
  })
);

router.put(
  '/ejercicios/:anio',
  soloPlataforma,
  asyncHandler(async (req: Request, res: Response) => {
    await ejercicios.guardar(
      { ...(req.body || {}), anio: Number(req.params.anio) },
      req.user?.userId
    );
    res.json({ success: true, data: await ejercicios.detalle(Number(req.params.anio)) });
  })
);

/** Firma de que alguien cotejó los números contra el DOF. */
router.post(
  '/ejercicios/:anio/confirmar',
  soloPlataforma,
  asyncHandler(async (req: Request, res: Response) => {
    const d = await ejercicios.confirmar(Number(req.params.anio), req.user!.userId);
    res.json({ success: true, data: d });
  })
);

/**
 * Tablas del ISR para CONSULTA: las doce acumuladas por mes, la anual y las de
 * cada periodicidad. Es referencia de sólo lectura (el motor retiene con
 * `nomina_tarifa_isr`), así que la lee cualquiera que tenga nómina.
 */
router.get(
  '/tablas-isr/:anio',
  asyncHandler(async (req: Request, res: Response) => {
    const anio = Number(req.params.anio);
    const t = tablasIsr(anio);
    res.json({
      success: true,
      data: t
        ? { anio, disponible: true, anios: aniosConTablasIsr(), ...t }
        : { anio, disponible: false, anios: aniosConTablasIsr() },
    });
  })
);


/* ═════════════════ PERIODOS ═════════════════ */

router.get(
  '/periodos',
  asyncHandler(async (req: Request, res: Response) => {
    const lista = await periodos.listar(companyId(req), {
      anio: req.query.anio ? Number(req.query.anio) : undefined,
      tipo: req.query.tipo as periodos.TipoPeriodo | undefined,
      desde: req.query.desde ? Number(req.query.desde) : undefined,
      hasta: req.query.hasta ? Number(req.query.hasta) : undefined,
    });
    /* Cada periodo trae los días de descanso obligatorio (LFT art. 74) que caen
     * en él, para que la prenómina avise de la percepción 055. Sólo avisa. */
    const conDescanso = lista.map((p: any) => ({
      ...p,
      dias_descanso: diasDescansoEnRango(p.fecha_inicio, p.fecha_fin),
    }));
    res.json({ success: true, data: { periodos: conDescanso, maximos: periodos.MAXIMO_POR_TIPO } });
  })
);

/** GET /nomina/dias-descanso?anio=2027 — los días de descanso obligatorio del año (LFT art. 74). */
router.get(
  '/dias-descanso',
  asyncHandler(async (req: Request, res: Response) => {
    const anio = Number(req.query.anio) || new Date().getFullYear();
    const dias = diasDescansoObligatorio(anio).map((d) => ({ ...d, dia: diaDeLaSemana(d.fecha) }));
    res.json({ success: true, data: { anio, dias } });
  })
);

/** Vista previa del calendario SIN escribirlo — para poder revisarlo antes. */
router.post(
  '/periodos/previsualizar',
  asyncHandler(async (req: Request, res: Response) => {
    const { tipo, anio, fechaArranque } = req.body || {};
    res.json({
      success: true,
      data: { periodos: periodos.calendario(tipo, Number(anio), fechaArranque) },
    });
  })
);

router.post(
  '/periodos/generar',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const { tipo, anio, fechaArranque } = req.body || {};
    const r = await periodos.generar(companyId(req), tipo, Number(anio), fechaArranque);
    res.status(201).json({ success: true, data: r });
  })
);

/**
 * POST /periodos/especial — un finiquito, un aguinaldo, una PTU.
 *
 * No salen de un calendario: cada uno empieza y termina donde diga el caso, y
 * por eso se capturan de uno en uno con su concepto. El número se asigna solo,
 * siguiendo al último especial del año.
 */
router.post(
  '/periodos/especial',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const p = await periodos.crearEspecial(companyId(req), req.body || {});
    res.status(201).json({ success: true, data: p });
  })
);

/**
 * GET/PUT /periodos/:id/participantes — quiénes entran a un especial.
 *
 * La lista vacía significa "toda la plantilla", y así se devuelve: traducirla
 * aquí a todos los ids haría que un alta posterior ya no entrara al aguinaldo.
 */
router.get(
  '/periodos/:id/participantes',
  asyncHandler(async (req: Request, res: Response) => {
    const ids = await periodos.participantes(companyId(req), req.params.id);
    res.json({ success: true, data: { empleadoIds: ids, todos: ids.length === 0 } });
  })
);

/* ── PTU: reparto de utilidades sobre un periodo especial ── */
/** GET /periodos/:id/ptu — el reparto 50/50 con exención e ISR por trabajador. */
router.get(
  '/periodos/:id/ptu',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await ptu.obtener(companyId(req), req.params.id) });
  })
);
/** PUT /periodos/:id/ptu — guarda la cantidad a repartir y los ajustes por trabajador. */
router.put(
  '/periodos/:id/ptu',
  asyncHandler(async (req: Request, res: Response) => {
    await ptu.guardar(companyId(req), req.params.id, req.body || {});
    res.json({ success: true, data: await ptu.obtener(companyId(req), req.params.id) });
  })
);
/** GET /periodos/:id/ptu/excel — el reparto como hoja de cálculo (estilo nómina). */
router.get(
  '/periodos/:id/ptu/excel',
  asyncHandler(async (req: Request, res: Response) => {
    const { buffer, nombre } = await generarPtuExcel(companyId(req), req.params.id);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(buffer);
  })
);
/**
 * POST /periodos/:id/ptu/recibos — genera los recibos del reparto y cierra el periodo.
 *
 * Es lo único del PTU que escribe de verdad: congela un CFDI extraordinario por
 * trabajador (percepción 003 + ISR), igual que el cierre de una nómina. Timbrar,
 * marcar para correo y bajar en PDF/XML se hace después, en Nómina → CFDI, con
 * los mismos recibos. Por eso es soloAdmin, como el cierre.
 */
router.post(
  '/periodos/:id/ptu/recibos',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const r = await ptu.generarRecibos(companyId(req), req.params.id, req.user?.userId);
    res.json({ success: true, data: r });
  })
);

router.put(
  '/periodos/:id/participantes',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const r = await periodos.fijarParticipantes(
      companyId(req), req.params.id, req.body?.empleadoIds || []
    );
    res.json({ success: true, data: r });
  })
);

router.put(
  '/periodos/:id/fecha-pago',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const p = await periodos.fijarFechaDePago(companyId(req), req.params.id, req.body?.fecha_pago);
    res.json({ success: true, data: p });
  })
);

router.post(
  '/periodos/:id/cerrar',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const p = await periodos.cerrar(companyId(req), req.params.id, req.user!.userId);
    res.json({ success: true, data: p });
  })
);

/* ═════════════════════ PARÁMETROS PATRONALES ═════════════════════ */

router.get(
  '/parametros',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await parametros.obtener(companyId(req)) });
  })
);

router.put(
  '/parametros',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await parametros.actualizar(companyId(req), req.body || {}) });
  })
);

/* ── Registros patronales: uno o varios, cada uno con su clase y su prima ── */

router.get(
  '/registros-patronales',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await registrosPatronales.listar(companyId(req)) });
  })
);

router.post(
  '/registros-patronales',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await registrosPatronales.crear(companyId(req), req.body || {}) });
  })
);

router.put(
  '/registros-patronales/:id',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    res.json({
      success: true,
      data: await registrosPatronales.actualizar(companyId(req), String(req.params.id), req.body || {}),
    });
  })
);

router.post(
  '/registros-patronales/:id/principal',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    res.json({
      success: true,
      data: await registrosPatronales.hacerPrincipal(companyId(req), String(req.params.id)),
    });
  })
);

/* ── Impuesto sobre nómina: la tasa de cada estado ── */

router.get(
  '/isn',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await isn.obtener(companyId(req)) });
  })
);

router.put(
  '/isn',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await isn.guardar(companyId(req), req.body || {}, req.user!.userId) });
  })
);

router.delete(
  '/isn/:id',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await isn.quitar(companyId(req), req.params.id) });
  })
);

/* ═════════════════════ PUESTOS ═════════════════════ */

router.get(
  '/puestos',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: { puestos: await empleados.listarPuestos(companyId(req)) } });
  })
);

router.post(
  '/puestos',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const p = await empleados.crearPuesto(companyId(req), req.body?.nombre, req.body?.riesgo_puesto);
    res.status(201).json({ success: true, data: p });
  })
);

/* ═════════════════════ EXPEDIENTE ═════════════════════ */

router.get(
  '/empleados',
  asyncHandler(async (req: Request, res: Response) => {
    const lista = await empleados.listar(companyId(req), {
      buscar: req.query.buscar as string | undefined,
      /* Por omisión sólo la plantilla activa: quien busca a alguien casi
       * siempre busca a alguien que trabaja aquí hoy. */
      soloActivos: req.query.incluirBajas === 'true' ? false : true,
      departamento: req.query.departamento as string | undefined,
    });
    res.json({ success: true, data: { empleados: lista } });
  })
);

router.get(
  '/empleados/resumen',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await empleados.resumen(companyId(req)) });
  })
);

router.get(
  '/empleados/siguiente-numero',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: { numero: await empleados.siguienteNumero(companyId(req)) } });
  })
);

/** GET /nomina/empleados/plantilla-excel — la plantilla para dar de alta
 *  trabajadores por Excel (con hoja de catálogos).
 *  DEBE ir ANTES de '/empleados/:id': si no, Express toma "plantilla-excel" como
 *  el :id y el Excel nunca se genera («no baja»). */
router.get(
  '/empleados/plantilla-excel',
  asyncHandler(async (_req: Request, res: Response) => {
    const { buffer, nombre } = await plantillaEmp.plantillaEmpleadosExcel();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(buffer);
  })
);

router.get(
  '/empleados/:id',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await empleados.obtener(companyId(req), req.params.id) });
  })
);

/** POST /nomina/empleados/importar-excel — da de alta los trabajadores de la
 *  plantilla; una fila por trabajador. Devuelve creados y errores por fila. */
router.post(
  '/empleados/importar-excel',
  soloAdmin,
  subirNomina.single('archivo'),
  asyncHandler(async (req: Request, res: Response) => {
    const f = (req as any).file;
    if (!f) throw new ValidationError('Falta el archivo Excel de trabajadores.');
    const r = await plantillaEmp.importarEmpleadosExcel(companyId(req), f.buffer);
    res.json({
      success: true, data: r,
      message: `Trabajadores: ${r.creados} de ${r.total} creado(s)` +
        (r.creditos ? `, ${r.creditos} crédito(s)` : '') +
        (r.errores.length ? `, ${r.errores.length} con error` : '') + '.',
    });
  })
);

router.post(
  '/empleados',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const cid = companyId(req);
    const e = await empleados.crear(cid, req.body || {});
    /* Un alta manual es un alta ante el IMSS (movimiento 08): se encola con su
     * fecha de ingreso y su SBC, y aparece en IMSS · IDSE. La importación masiva
     * de XML NO pasa por aquí (usa su propia ruta), así que no encola altas de
     * trabajadores ya registrados. Si un alta no aplicara, se descarta en la cola. */
    if (e?.activo && /^\d{4}-\d{2}-\d{2}$/.test(String(e.fecha_ingreso || ''))) {
      try {
        await imssIdse.encolarPendiente(cid, {
          empleadoId: e.id, tipo: 'ALTA', fecha: e.fecha_ingreso,
          sbc: Number(e.salario_diario_integrado) || undefined, origen: 'alta',
        });
      } catch { /* el alta ya quedó; el pendiente es un extra */ }
    }
    res.status(201).json({ success: true, data: e });
  })
);

router.put(
  '/empleados/:id',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const e = await empleados.actualizar(companyId(req), req.params.id, req.body || {});
    res.json({ success: true, data: e });
  })
);

/**
 * Baja. No es un DELETE porque no se borra nada: los recibos timbrados siguen
 * apuntando al expediente y la autoridad puede pedirlos cinco años después.
 */
router.post(
  '/empleados/:id/baja',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const cid = companyId(req);
    const r = await empleados.darDeBaja(cid, req.params.id, req.body?.fecha_baja, req.body?.motivo);
    /* La baja se encola para el IDSE: aparece sola en Nómina → IMSS · IDSE. Es
     * secundario a la baja misma, así que un fallo aquí no la tumba. */
    const fechaBaja = String(req.body?.fecha_baja || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(fechaBaja)) {
      try {
        await imssIdse.encolarPendiente(cid, {
          empleadoId: req.params.id, tipo: 'BAJA', fecha: fechaBaja, origen: 'baja',
        });
      } catch { /* el pendiente es un extra: la baja ya quedó registrada */ }
    }
    res.json({ success: true, data: r });
  })
);

router.post(
  '/empleados/:id/reingreso',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const cid = companyId(req);
    const r = await empleados.reingresar(cid, req.params.id, req.body?.fecha_reingreso);
    /* El reingreso es un alta ante el IMSS (movimiento 08): también se encola. */
    const fechaRe = String(req.body?.fecha_reingreso || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(fechaRe)) {
      try {
        await imssIdse.encolarPendiente(cid, {
          empleadoId: req.params.id, tipo: 'ALTA', fecha: fechaRe, origen: 'reingreso',
        });
      } catch { /* extra: el reingreso ya quedó */ }
    }
    res.json({ success: true, data: r });
  })
);

/* ── Vacaciones (control + prima) ── */
router.get(
  '/empleados/:id/vacaciones',
  asyncHandler(async (req: Request, res: Response) => {
    const [lista, res_] = await Promise.all([
      vacaciones.listar(companyId(req), req.params.id),
      vacaciones.resumen(companyId(req), req.params.id),
    ]);
    res.json({ success: true, data: { vacaciones: lista, resumen: res_ } });
  })
);

router.post(
  '/empleados/:id/vacaciones',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const r = await vacaciones.agregar(companyId(req), req.params.id, {
      fechaInicio: String(req.body?.fechaInicio || ''),
      fechaFin: String(req.body?.fechaFin || ''),
      dias: Number(req.body?.dias),
      tipo: req.body?.tipo === 'PAGADA' ? 'PAGADA' : 'DISFRUTADA',
      motivo: req.body?.motivo,
    });
    res.json({ success: true, data: r });
  })
);

router.delete(
  '/empleados/:id/vacaciones/:vacId',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    await vacaciones.eliminar(companyId(req), req.params.id, req.params.vacId);
    res.json({ success: true });
  })
);

/* ── Modificaciones de salario (ModifSal) ── */
router.get(
  '/empleados/:id/modificaciones-salario',
  asyncHandler(async (req: Request, res: Response) => {
    const modificaciones = await empleados.listarModificacionesSalario(companyId(req), req.params.id);
    res.json({ success: true, data: { modificaciones } });
  })
);

router.post(
  '/empleados/:id/modificaciones-salario',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const cid = companyId(req);
    const r = await empleados.agregarModificacionSalario(cid, req.params.id, {
      fecha: String(req.body?.fecha || ''),
      salarioDiario: Number(req.body?.salarioDiario),
      sdi: req.body?.sdi != null ? Number(req.body.sdi) : null,
      motivo: req.body?.motivo,
    });
    /* La modificación se avisa al IMSS: se encola como movimiento 07 del IDSE con
     * su fecha efectiva y el nuevo SBC. Secundario a la modificación misma. */
    try {
      await imssIdse.encolarPendiente(cid, {
        empleadoId: req.params.id, tipo: 'MODIFICACION', fecha: r.fecha,
        sbc: r.sdi ?? undefined, origen: 'modif_salario',
      });
    } catch { /* el pendiente es un extra: la modificación ya quedó */ }
    res.json({ success: true, data: r });
  })
);

/* ═════════════════════ IMSS · IDSE (§5–§8, §25) ═════════════════════
 *
 * Genera el archivo de longitud fija que sube al IDSE: altas/reingresos, bajas
 * y modificaciones de salario. Es una atribución de nómina, no de cualquiera con
 * el módulo abierto —mueve la afiliación de la gente ante el instituto—, así que
 * va con la misma llave que el resto de lo sensible: `nomina:manage`.
 *
 * Devuelve el TXT tal cual (text/plain, adjunto). El IDSE espera el archivo, no
 * un JSON; envolverlo obligaría a la pantalla a desenvolverlo y a nadie le sirve.
 */
router.post(
  '/imss/idse',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const tipo = String(req.body?.tipo || '').toUpperCase() as TipoIdse;
    if (!['ALTA', 'BAJA', 'MODIFICACION'].includes(tipo)) {
      throw new ValidationError('Tipo de movimiento inválido. Usa ALTA, BAJA o MODIFICACION.');
    }
    const cfg = {
      guia: req.body?.guia,
      tipoTrabajador: req.body?.tipoTrabajador,
      tipoSalario: req.body?.tipoSalario,
      jornada: req.body?.jornada,
    };
    const { contenido, nombre } = await imssIdse.generar(
      companyId(req), tipo, req.body?.movimientos || [], cfg,
    );
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(contenido);
  })
);

/**
 * POST /nomina/imss/idse/mixto — UN archivo con movimientos de tipos mezclados.
 * Cada movimiento trae su tipo (ALTA/BAJA/MODIFICACION) y sus datos; es lo que
 * genera el constructor unificado con un solo botón.
 */
router.post(
  '/imss/idse/mixto',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const cfg = {
      guia: req.body?.guia, tipoTrabajador: req.body?.tipoTrabajador,
      tipoSalario: req.body?.tipoSalario, jornada: req.body?.jornada,
    };
    const { contenido, nombre } = await imssIdse.generarMixto(
      companyId(req), req.body?.movimientos || [], cfg, req.user?.userId,
    );
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(contenido);
  })
);

/**
 * POST /nomina/imss/idse/validar — revisa un TXT del IDSE (el que generó este
 * módulo o uno de otro sistema) contra las posiciones de la guía, antes de
 * subirlo. Devuelve todos los problemas de una vez.
 */
router.post(
  '/imss/idse/validar',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const contenido = String(req.body?.contenido ?? '');
    if (!contenido.trim()) throw new ValidationError('Pega o sube el contenido del archivo a validar.');
    res.json({ success: true, data: validarArchivoIdse(contenido) });
  })
);

/* Cola de pendientes: lo que la baja (y el reingreso) mandan al menú IDSE. */
router.get(
  '/imss/idse/pendientes',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: { pendientes: await imssIdse.listarPendientes(companyId(req)) } });
  })
);

router.delete(
  '/imss/idse/pendientes/:id',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    await imssIdse.descartarPendiente(companyId(req), req.params.id);
    res.json({ success: true });
  })
);

/** Genera UN archivo con los movimientos pendientes elegidos (tipos mezclados). */
router.post(
  '/imss/idse/pendientes/generar',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
    const cfg = {
      guia: req.body?.guia,
      tipoTrabajador: req.body?.tipoTrabajador,
      tipoSalario: req.body?.tipoSalario,
      jornada: req.body?.jornada,
    };
    const { contenido, nombre } = await imssIdse.generarDesdePendientes(companyId(req), ids, cfg, req.user?.userId);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(contenido);
  })
);

/* ── Bitácora de lotes IDSE + el acuse que devuelve el portal ── */

/** GET /nomina/imss/idse/lotes — la bitácora de archivos generados */
router.get(
  '/imss/idse/lotes',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: { lotes: await imssIdse.listarLotes(companyId(req)) } });
  })
);

/** POST /nomina/imss/idse/lotes/:id/acuse — sube el acuse (PDF) del IDSE al lote */
router.post(
  '/imss/idse/lotes/:id/acuse',
  soloAdmin,
  subirAcuse.single('acuse'),
  asyncHandler(async (req: Request, res: Response) => {
    const f = req.file;
    if (!f?.buffer?.length) throw new ValidationError('Falta el archivo del acuse.');
    const ok = await imssIdse.adjuntarAcuse(
      companyId(req), req.params.id, f.buffer, f.originalname || 'acuse.pdf', f.mimetype || 'application/pdf');
    if (!ok) { res.status(404).json({ success: false, message: 'No se encontró el lote' }); return; }
    res.json({ success: true });
  })
);

/** GET /nomina/imss/idse/lotes/:id/acuse — ve/descarga el acuse guardado */
router.get(
  '/imss/idse/lotes/:id/acuse',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const a = await imssIdse.acuseDeLote(companyId(req), req.params.id);
    if (!a) { res.status(404).json({ success: false, message: 'Este lote no tiene acuse' }); return; }
    res.setHeader('Content-Type', a.tipo || 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${(a.nombre || 'acuse.pdf').replace(/"/g, '')}"`);
    res.send(a.pdf);
  })
);

/** DELETE /nomina/imss/idse/lotes/:id — borra un lote de la bitácora (y su acuse) */
router.delete(
  '/imss/idse/lotes/:id',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const ok = await imssIdse.borrarLote(companyId(req), req.params.id);
    if (!ok) { res.status(404).json({ success: false, message: 'No se encontró el lote' }); return; }
    res.json({ success: true });
  })
);

/** Confirma que los movimientos ya pasaron en el IDSE (pasan a la lista de enviados). */
router.post(
  '/imss/idse/pendientes/enviados',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
    await imssIdse.marcarEnviados(companyId(req), ids);
    res.json({ success: true });
  })
);

/** La segunda lista: lo ya confirmado en el IDSE. */
router.get(
  '/imss/idse/enviados',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: { enviados: await imssIdse.listarEnviados(companyId(req)) } });
  })
);

/** Regresa movimientos enviados a la lista de pendientes. */
router.post(
  '/imss/idse/enviados/regresar',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
    await imssIdse.regresarPendientes(companyId(req), ids);
    res.json({ success: true });
  })
);

/* ═════════════════════ SUA · NEXO alimenta al SUA ═════════════════════
 *
 * Genera los .txt que el SUA IMPORTA, para no recapturar el padrón ni los
 * movimientos. Dos pasos, y en ese orden: primero las altas (Aseg/Afil), luego
 * los movimientos (Movt) y los créditos (Cred) — un movimiento de alguien que el
 * SUA todavía no conoce se rechaza.
 *
 * Devuelve JSON, no el archivo pelado como el IDSE: las altas son DOS archivos y
 * además hay avisos (datos que fueron en ceros, créditos por porcentaje) que
 * quien captura necesita leer antes de importar. Ref: docs/NEXO_A_SUA.md
 */
const cfgSua = (b: any) => ({
  tipoTrabajador: b?.tipoTrabajador, semanaJornada: b?.semanaJornada,
  tipoSalario: b?.tipoSalario, umf: b?.umf, ocupacion: b?.ocupacion,
  claveUbicacion: b?.claveUbicacion, claveMunicipio: b?.claveMunicipio,
  pensionado: b?.pensionado, tablaDisminucion: b?.tablaDisminucion,
});

/**
 * GET /nomina/sua/lote-prueba?nrp=&mes=&municipio=&nss= — el LOTE DE PRUEBA en ZIP.
 *
 * Trabajadores inventados (apellido ZZPRUEBA) y la secuencia completa de
 * movimientos, más los cuatro casos que el SUA DEBE rechazar. Existía sólo como
 * script de línea de comandos, lo que dejaba la prueba en manos de quien tuviera
 * el repositorio clonado —y el SUA está en la máquina del usuario, no ahí—.
 *
 * NO toca la base de NEXO ni la del SUA: devuelve archivos. Lo que escribe en el
 * SUA es la importación que hace el usuario después, y el LEEME le dice cómo
 * dejarlo todo como estaba.
 */
router.get(
  '/sua/lote-prueba',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    let lote;
    try {
      lote = armarLotePrueba({
        nrp: String(req.query.nrp || ''),
        mes: req.query.mes ? String(req.query.mes) : undefined,
        municipio: req.query.municipio ? String(req.query.municipio) : undefined,
        nss: req.query.nss ? String(req.query.nss).split(',') : undefined,
      });
    } catch (e: any) {
      throw new ValidationError(e.message);
    }

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition',
      `attachment; filename="sua-lote-prueba-${lote.nrp}-${lote.mes}.zip"`);
    const zip = (archiver as unknown as (f: string, o?: any) => import('archiver').Archiver)('zip', { zlib: { level: 9 } });
    zip.on('error', (e: Error) => { res.destroy(e); });
    zip.pipe(res);
    /* latin1 a propósito: el SUA lee ASCII extendido, no UTF-8. Mandarlo en
     * UTF-8 le mete dos bytes por cada acento y recorre todas las posiciones de
     * un formato de ancho fijo. */
    zip.append(Buffer.from(lote.leeme, 'latin1'), { name: '00-LEEME.txt' });
    for (const a of lote.archivos) {
      zip.append(Buffer.from(a.contenido, 'latin1'), { name: a.nombre });
    }
    await zip.finalize();
  })
);

/** GET /nomina/sua/candidatos?desde=&hasta= — qué hay para mandar al SUA */
router.get(
  '/sua/candidatos',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const desde = String(req.query.desde || '');
    const hasta = String(req.query.hasta || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(desde) || !/^\d{4}-\d{2}-\d{2}$/.test(hasta)) {
      throw new ValidationError('Indica el rango con desde y hasta en formato AAAA-MM-DD.');
    }
    const candidatos = await suaExport.candidatos(companyId(req), desde, hasta);
    res.json({ success: true, data: { candidatos } });
  })
);

/** POST /nomina/sua/altas — Aseg.txt (+ Afil.txt). Es el primer paso. */
router.post(
  '/sua/altas',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const conAfiliatorios = req.body?.afiliatorios !== false;
    const { archivos, avisos, loteId } = await suaExport.altas(
      companyId(req), req.body?.altas || [], cfgSua(req.body), conAfiliatorios, req.user?.userId,
    );
    res.json({ success: true, data: { archivos, avisos, loteId } });
  })
);

/**
 * GET /nomina/sua/faltas-sugeridas?desde=&hasta= — las faltas que ya se
 * capturaron en la prenómina (deducción 020, que se captura en días), para no
 * volver a teclearlas al armar el movimiento 11 del SUA.
 */
router.get(
  '/sua/faltas-sugeridas',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const desde = String(req.query.desde || '');
    const hasta = String(req.query.hasta || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(desde) || !/^\d{4}-\d{2}-\d{2}$/.test(hasta)) {
      throw new ValidationError('Indica el rango con desde y hasta en formato AAAA-MM-DD.');
    }
    const faltas = await suaExport.faltasSugeridas(companyId(req), desde, hasta);
    res.json({ success: true, data: { faltas } });
  })
);

/** POST /nomina/sua/movimientos — Movt.txt: bajas, salarios, reingresos, faltas e incapacidades. */
router.post(
  '/sua/movimientos',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const { archivo, avisos, loteId } = await suaExport.movimientos(
      companyId(req), req.body?.movimientos || [], cfgSua(req.body), req.user?.userId,
    );
    res.json({ success: true, data: { archivos: [archivo], avisos, loteId } });
  })
);

/** POST /nomina/sua/creditos — Cred.txt: inicio, suspensión, reinicio, valor. */
router.post(
  '/sua/creditos',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const { archivo, avisos, loteId } = await suaExport.creditos(
      companyId(req), req.body?.creditos || [], cfgSua(req.body), req.user?.userId,
    );
    res.json({ success: true, data: { archivos: [archivo], avisos, loteId } });
  })
);

/**
 * POST /nomina/sua/automatico — todo lo pendiente del rango de un golpe.
 *
 * Arma los tres pasos en el orden que el SUA necesita, con lo que NEXO ya sabe.
 * Lo que le falta un dato se omite y se nombra, en vez de tumbar la corrida: en
 * el modo a mano frenar tiene sentido porque alguien marcó ese renglón; aquí
 * nadie eligió al que viene sin NSS.
 */
router.post(
  '/sua/automatico',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const desde = String(req.body?.desde || '');
    const hasta = String(req.body?.hasta || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(desde) || !/^\d{4}-\d{2}-\d{2}$/.test(hasta)) {
      throw new ValidationError('Indica el rango con desde y hasta en formato AAAA-MM-DD.');
    }
    const r = await suaExport.automatico(
      companyId(req), desde, hasta, cfgSua(req.body), req.user?.userId,
      req.body?.afiliatorios !== false,
    );
    res.json({ success: true, data: r });
  })
);

/* ── Bitácora del SUA: qué se mandó y cómo le fue ──
 *
 * El SUA no devuelve acuse como el IDSE: deja sus rechazos en los ErrImp*.txt de
 * su carpeta. Así que el cierre del lote lo captura quien importó, y si hubo
 * errores se pega ese texto. Un lote CON_ERRORES deja de contar como enviado y
 * sus movimientos vuelven a aparecer como pendientes.
 */
router.get(
  '/sua/lotes',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: { lotes: await suaExport.listarLotes(companyId(req)) } });
  })
);

router.post(
  '/sua/lotes/:id/resultado',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const ok = await suaExport.registrarResultado(
      companyId(req), req.params.id,
      String(req.body?.resultado || '').toUpperCase() as any,
      req.body?.erroresTxt, req.body?.notas,
    );
    if (!ok) throw new NotFoundError('Ese lote no existe en esta empresa.');
    res.json({ success: true });
  })
);

/** El ErrImp del SUA guardado con el lote, como texto. */
router.get(
  '/sua/lotes/:id/errores',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const txt = await suaExport.erroresDeLote(companyId(req), req.params.id);
    if (txt == null) throw new NotFoundError('Ese lote no tiene errores guardados.');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.send(txt);
  })
);

router.delete(
  '/sua/lotes/:id',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const ok = await suaExport.borrarLote(companyId(req), req.params.id);
    if (!ok) throw new NotFoundError('Ese lote no existe en esta empresa.');
    res.json({ success: true });
  })
);

/** POST /nomina/sua/validar — revisa un .txt del SUA antes de importarlo. */
router.post(
  '/sua/validar',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const archivo = String(req.body?.archivo || '');
    if (!['Aseg', 'Afil', 'Movt', 'Cred'].includes(archivo)) {
      throw new ValidationError('Di qué archivo es: Aseg, Afil, Movt o Cred.');
    }
    const contenido = String(req.body?.contenido ?? '');
    if (!contenido.trim()) throw new ValidationError('Pega el contenido del archivo a revisar.');
    res.json({
      success: true,
      data: validarArchivoSua(archivo as 'Aseg' | 'Afil' | 'Movt' | 'Cred', contenido),
    });
  })
);

/* ── Conceptos de nómina → cuenta (config de la póliza de pasivo) ── */
router.get(
  '/conceptos-cuenta',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: { conceptos: await conceptosCuenta.conceptosConCuenta(companyId(req)) } });
  })
);
router.put(
  '/conceptos-cuenta',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const ok = await conceptosCuenta.asignarCuentaConcepto(
      companyId(req), String(req.body?.grupo), String(req.body?.clave), req.body?.cuenta ?? null);
    if (!ok) { res.status(404).json({ success: false, message: 'Concepto no reconocido' }); return; }
    res.json({ success: true });
  })
);

/** POST /nomina/conceptos-cuenta/auto-respaldo — asigna las cuentas de los conceptos
 *  tomándolas del respaldo importado (CPQ/CTLK): casa por agrupador y por nombre de la
 *  cuenta. Sólo rellena vacíos; deja sin cuenta los conceptos sin coincidencia. */
router.post(
  '/conceptos-cuenta/auto-respaldo',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const r = await conceptosCuenta.autoAsignarDesdeRespaldo(companyId(req));
    res.json({
      success: true, data: r,
      message: `${r.asignadas} concepto(s) tomaron su cuenta del respaldo; ${r.sinCuenta} quedaron sin cuenta (no venían en el respaldo).`,
    });
  })
);

/* ── Póliza de pasivo de nómina (finiquitos timbrados) ── */
router.get(
  '/poliza/finiquitos',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: { finiquitos: await nominaPoliza.finiquitosTimbrados(companyId(req)) } });
  })
);
router.get(
  '/poliza/:reciboId',
  asyncHandler(async (req: Request, res: Response) => {
    const [representacion, armado] = await Promise.all([
      nominaPoliza.representacionFiniquito(companyId(req), req.params.reciboId),
      nominaPoliza.armarPoliza(companyId(req), req.params.reciboId),
    ]);
    res.json({ success: true, data: { representacion, poliza: armado } });
  })
);
router.post(
  '/poliza/:reciboId/generar',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const r = await nominaPoliza.generarPoliza(companyId(req), req.params.reciboId, req.user?.userId);
    res.json({ success: true, data: r });
  })
);

/* ── Documento legal de la baja (finiquito / renuncia / liquidación) ── */
router.get(
  '/baja/:reciboId/documento',
  asyncHandler(async (req: Request, res: Response) => {
    await docBaja.asegurarBaja(companyId(req), req.params.reciboId);
    const q = String(req.query.variante || '');
    const variante = (['finiquito', 'renuncia', 'liquidacion'].includes(q) ? q : undefined) as docBaja.VarianteDoc | undefined;
    const { buffer, nombre } = await docBaja.documentoLegalBaja(companyId(req), req.params.reciboId, variante);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${nombre}"`);
    res.send(buffer);
  })
);

/* ── Póliza de nómina ORDINARIA (agregada por periodo) ── */
router.get(
  '/poliza-periodos',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: { periodos: await nominaPoliza.periodosOrdinarios(companyId(req)) } });
  })
);
router.get(
  '/poliza-periodo/:periodoId',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: { poliza: await nominaPoliza.armarPolizaPeriodo(companyId(req), req.params.periodoId) } });
  })
);
router.post(
  '/poliza-periodo/:periodoId/generar',
  soloAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const r = await nominaPoliza.generarPolizaPeriodo(companyId(req), req.params.periodoId, req.user?.userId);
    res.json({ success: true, data: r });
  })
);

/**
 * POST /nomina/importar — sube el paquete JSON del extractor de NomiPaq (empresa,
 * departamentos, puestos, empleados, periodos, conceptos, movimientos, cfdi) y lo
 * carga en la empresa activa. Idempotente. `ejercicios` (años, coma-separados)
 * filtra; `forzar` salta la validación de RFC.
 */
router.post(
  '/importar',
  soloAdmin,
  subirNomina.fields([
    { name: 'empresa', maxCount: 1 }, { name: 'departamentos', maxCount: 1 }, { name: 'puestos', maxCount: 1 },
    { name: 'empleados', maxCount: 1 }, { name: 'periodos', maxCount: 1 }, { name: 'conceptos', maxCount: 1 },
    { name: 'movimientos', maxCount: 1 }, { name: 'cfdi', maxCount: 1 },
  ]),
  asyncHandler(async (req: Request, res: Response) => {
    const files = req.files as Record<string, Express.Multer.File[]> | undefined;
    const leer = (n: string): any[] => {
      const f = files?.[n]?.[0];
      if (!f) return [];
      const txt = f.buffer.toString('utf8').replace(/^﻿/, '');
      try { const j = JSON.parse(txt); return Array.isArray(j) ? j : [j]; }
      catch { throw new ValidationError(`El archivo ${n}.json no es JSON válido.`); }
    };
    const paquete = {
      empresa: leer('empresa'), departamentos: leer('departamentos'), puestos: leer('puestos'),
      empleados: leer('empleados'), periodos: leer('periodos'), conceptos: leer('conceptos'),
      movimientos: leer('movimientos'), cfdi: leer('cfdi'),
    } as any;
    if (!paquete.empleados.length || !paquete.periodos.length) {
      throw new ValidationError('El paquete necesita al menos empleados.json y periodos.json.');
    }
    const forzar = req.body?.forzar === 'true' || req.body?.forzar === true;
    const ejercicios = String(req.body?.ejercicios || '')
      .split(',').map((s) => Number(s.trim())).filter((x) => Number.isInteger(x) && x > 0);
    const rep = await nominaImport.importarNomina(companyId(req), paquete, req.user?.userId, { forzar, ejercicios });
    res.json({ success: true, data: rep });
  })
);

/**
 * GET /nomina/herramienta — descarga la herramienta local que lee el .bak de
 * NomiPaq y deja un paquete .zip para subir aquí. Incluye nexo.txt con la
 * dirección de NEXO y el correo del usuario (para pre-llenar y confirmar su
 * identidad antes de generar el paquete). La subida sigue siendo por pantalla.
 */
router.get(
  '/herramienta',
  asyncHandler(async (req: Request, res: Response) => {
    const dir = path.resolve(__dirname, '../../../scripts/nomina');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="Importar respaldo nomina NEXO.zip"');
    const zip = (archiver as unknown as (f: string, o?: any) => import('archiver').Archiver)('zip', { zlib: { level: 9 } });
    zip.on('error', (e: Error) => { res.destroy(e); });
    zip.pipe(res);
    for (const f of ['importar-respaldo-nomina.ps1', 'extraer-nomina.ps1', 'Importar respaldo nomina.cmd']) {
      const p = path.join(dir, f);
      if (fs.existsSync(p)) zip.file(p, { name: f });
    }
    const baseUrl = process.env.RENDER_EXTERNAL_URL || `https://${req.get('host')}`;
    zip.append(`url=${baseUrl}\nemail=${req.user?.email ?? ''}\n`, { name: 'nexo.txt' });
    await zip.finalize();
  })
);

export default router;
