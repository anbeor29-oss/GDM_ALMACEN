/**
 * /treasury — programación de pagos a proveedores (Fase 6 ALMACEN).
 *
 *  Lectura: cualquier usuario de la empresa.
 *  Pagar / reprogramar / cancelar / alta manual: ADMIN, MANAGER.
 */

import { Router, Request, Response } from 'express';
import { authenticateToken, requireCapability } from '../../middleware/authentication';
import { requireModule } from '../../middleware/permissions';
import { asyncHandler, ValidationError } from '../../middleware/errorHandler';
import * as service from './treasury.service';
import * as remesas from './remesas.service';
import { generarPdfRemesa } from './pdf-remesa.service';
import multer from 'multer';
import * as bancos from './bancos.service';
import * as concil from './conciliacion-contable.service';
import * as v12 from './conciliacion-v12.service';
import { historialDeMovimiento } from './conciliacion-historial';
import * as polizasInv from './polizas-inversion.service';
import * as rfcConcepto from './rfc-en-concepto';
import { BANKS_MX } from '../suppliers/banks-mx';
import { textoDePdf } from './extractor-movimientos.service';
import { plantillaEstadoCuentaExcel, movimientosDeExcel } from './estado-cuenta-excel.service';

const router = Router();
router.use(authenticateToken);

/* ── BANCOS: una sub-pantalla que se puede quitar ──
 *
 * Todas las rutas de bancos —cuentas, estados de cuenta, conciliación— cuelgan
 * de este prefijo, así que un solo candado las cubre. Quien tenga Tesorería sin
 * 'treasury_banks' ve sus cuentas por pagar y sus pagos programados, y los
 * saldos bancarios de la empresa no: ni en la pantalla ni escribiendo la URL.
 */
router.use('/bancos', requireModule('treasury_banks'));

function companyId(req: Request): string {
  if (!req.user?.companyId) throw new ValidationError('Company ID is required');
  return req.user.companyId;
}

/** GET /treasury/payments — lista de pagos programados */
router.get(
  '/payments',
  asyncHandler(async (req: Request, res: Response) => {
    const payments = await service.listPayments(companyId(req), {
      status: req.query.status as any,
      supplierId: req.query.supplierId as string | undefined,
      from: req.query.from as string | undefined,
      to: req.query.to as string | undefined,
      sinRemesa: req.query.sinRemesa === 'true',
    });
    res.json({ success: true, data: { payments } });
  })
);

/** GET /treasury/summary — KPIs (vencido / esta semana / pendiente total) */
router.get(
  '/summary',
  asyncHandler(async (req: Request, res: Response) => {
    const summary = await service.getSummary(companyId(req));
    res.json({ success: true, data: summary });
  })
);

/** POST /treasury/payments — alta manual */
router.post(
  '/payments',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    const result = await service.createManual(companyId(req), req.body);
    res.status(201).json({ success: true, data: result });
  })
);

/** POST /treasury/payments/:id/pay — marcar pagado (libera crédito) */
router.post(
  '/payments/:id/pay',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    const result = await service.markPaid(companyId(req), req.params.id, {
      paidAt: req.body?.paidAt,
      notes: req.body?.notes,
    });
    res.json({ success: true, data: result });
  })
);

/** PUT /treasury/payments/:id/reschedule — cambiar fecha de vencimiento */
router.put(
  '/payments/:id/reschedule',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    const result = await service.reschedule(companyId(req), req.params.id, req.body?.dueDate);
    res.json({ success: true, data: result });
  })
);

/** POST /treasury/payments/:id/cancel — cancelar pago (libera crédito) */
router.post(
  '/payments/:id/cancel',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    const result = await service.cancelPayment(companyId(req), req.params.id, req.body?.motivo);
    res.json({ success: true, data: result });
  })
);

/* ═══════════════ REMESAS — la lista del viernes para el lunes ═══════════════ */

/** GET /treasury/payment-runs — corridas con sus totales */
router.get(
  '/payment-runs',
  asyncHandler(async (req: Request, res: Response) => {
    const runs = await remesas.listarRemesas(companyId(req), {
      from:   req.query.from as string | undefined,
      to:     req.query.to as string | undefined,
      status: req.query.status as string | undefined,
    });
    res.json({ success: true, data: { runs } });
  })
);

/** GET /treasury/payment-runs/:id — el reporte que se lleva al banco */
router.get(
  '/payment-runs/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await remesas.detalleRemesa(companyId(req), req.params.id);
    res.json({ success: true, data });
  })
);

/**
 * GET /treasury/payment-runs/:id/pdf — la remesa en una hoja.
 *
 * Quien autoriza firma un papel, no una pantalla, y quien captura las
 * transferencias necesita las CLABE junto a los importes. Se abre en el
 * navegador con ?inline=1 y si no, se descarga.
 */
router.get(
  '/payment-runs/:id/pdf',
  asyncHandler(async (req: Request, res: Response) => {
    const buf = await generarPdfRemesa(companyId(req), req.params.id);
    const inline = req.query.inline === '1' || req.query.inline === 'true';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `${inline ? 'inline' : 'attachment'}; filename="remesa-${req.params.id.slice(0, 8)}.pdf"`
    );
    res.send(buf);
  })
);

/** POST /treasury/payment-runs — arma la remesa con las facturas elegidas */
router.post(
  '/payment-runs',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    const result = await remesas.crearRemesa(companyId(req), {
      paymentDate: req.body?.paymentDate,
      notes:       req.body?.notes,
      paymentIds:  req.body?.paymentIds,
    }, { userId: req.user?.userId, email: req.user?.email });
    res.status(201).json({ success: true, data: result });
  })
);

/** POST /treasury/payment-runs/:id/payments — agregar más facturas */
router.post(
  '/payment-runs/:id/payments',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    const result = await remesas.agregarPagosARemesa(
      companyId(req), req.params.id, req.body?.paymentIds || []
    );
    res.json({ success: true, data: result });
  })
);

/** DELETE /treasury/payment-runs/:id/payments/:paymentId — sacar una factura */
router.delete(
  '/payment-runs/:id/payments/:paymentId',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    const result = await remesas.quitarPagoDeRemesa(
      companyId(req), req.params.id, req.params.paymentId
    );
    res.json({ success: true, data: result });
  })
);

/** PUT /treasury/payment-runs/:id/status — autorizar, pagar o cancelar */
router.put(
  '/payment-runs/:id/status',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    const status = String(req.body?.status || '').toUpperCase() as remesas.EstadoRemesa;
    if (!status) throw new ValidationError('status es obligatorio');
    const result = await remesas.cambiarEstadoRemesa(
      companyId(req), req.params.id, status,
      { userId: req.user?.userId, email: req.user?.email }
    );
    res.json({ success: true, data: result });
  })
);



/* ═══════════════════ BANCOS ═══════════════════
 *
 * Cuentas bancarias, estados de cuenta y el saldo AL CORTE. Todo pide
 * `treasury:pay`: quien programa los pagos es quien necesita saber cuánto hay.
 */

const subir = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

/**
 * GET /treasury/bancos/catalogo — los bancos con su clave de 3 dígitos.
 *
 * Es el catálogo de participantes SPEI (claves ABM/CNBV), el mismo que usa
 * nómina. Se expone también aquí porque el grupo TESORERIA no alcanza el módulo
 * de nómina, y sin esto tendría que teclear el nombre del banco a mano — que es
 * como nacen "Bancrea", "BANCREA" y "Banco Bancrea" como tres bancos distintos.
 *
 * La clave importa más que el nombre: son los tres primeros dígitos de la
 * CLABE, y si no cuadran con la cuenta, la transferencia rebota.
 */
router.get(
  '/bancos/catalogo',
  asyncHandler(async (_req: Request, res: Response) => {
    res.json({ success: true, data: { bancos: BANKS_MX } });
  })
);

router.get(
  '/bancos/cuentas',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: { cuentas: await bancos.listarCuentas(companyId(req)) } });
  })
);

router.post(
  '/bancos/cuentas',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    const c = await bancos.crearCuenta(companyId(req), req.body || {});
    res.status(201).json({ success: true, data: c });
  })
);

router.put(
  '/bancos/cuentas/:id',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    const c = await bancos.actualizarCuenta(companyId(req), req.params.id, req.body || {});
    res.json({ success: true, data: c });
  })
);

router.delete(
  '/bancos/cuentas/:id',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await bancos.borrarCuenta(companyId(req), req.params.id) });
  })
);

/**
 * POST /treasury/bancos/estados — carga un estado de cuenta.
 *
 * Acepta el texto pegado o un archivo. Con un PDF se intenta leer su texto y
 * **se rechaza si los importes llegan pegados**: entregar cifras que se
 * partieron mal es peor que no entregar nada.
 *
 * Un PDF **escaneado** (sin capa de texto) se rechaza con `escaneado: true` en
 * el cuerpo, para que la pantalla pueda ofrecer el botón de OCR en vez de dejar
 * al usuario buscando una variable de entorno. Si vuelve con `ocr=true`, se
 * reconoce el texto aquí mismo (tarda segundos por página).
 *
 * Un PDF **con contraseña** se rechaza con `requiereClave: true`, y la pantalla
 * pide la clave y reintenta mandándola en `clavePdf`. Ese camino es el bueno: el
 * texto sale exacto. El rodeo de reimprimir el PDF protegido con una «impresora
 * digital» lo deja sin una sola letra y obliga a pagar OCR por lo que ya estaba
 * escrito.
 */
router.post(
  '/bancos/estados',
  requireCapability('treasury:pay'),
  subir.single('archivo'),
  asyncHandler(async (req: Request, res: Response) => {
    let texto = String(req.body?.texto || '');
    let origen: 'PDF' | 'TEXTO' | 'CSV' | 'EXCEL' = 'TEXTO';
    let archivoNombre: string | undefined;
    let extraccionPre;
    /* Lo que hubo que hacer para LEER el archivo (hoy: el aviso del OCR). Viaja
     * con el resultado porque «se reconoció por OCR, revisa las cifras» es algo
     * que el usuario tiene que ver junto a los movimientos, no en un log. */
    let avisoLectura: string | undefined;
    const anio = Number(req.body?.anio);
    const mes = Number(req.body?.mes);

    if (req.file) {
      archivoNombre = req.file.originalname;
      const esPdf = /\.pdf$/i.test(archivoNombre) || /pdf/i.test(req.file.mimetype || '');
      const esExcel = /\.xlsx?$/i.test(archivoNombre) || /spreadsheet|excel/i.test(req.file.mimetype || '');
      if (esExcel) {
        // La plantilla de Excel se lee por columnas fijas (más confiable que el texto).
        extraccionPre = await movimientosDeExcel(req.file.buffer, { anio, mes });
        origen = 'EXCEL';
      } else if (esPdf) {
        /* El OCR es caro: sólo corre si lo pidieron en esta subida (o si el
         * servidor lo trae siempre encendido con ENABLE_OCR). */
        const permitirOcr = /^(true|1|si|sí)$/i.test(String(req.body?.ocr || '').trim());
        /* Contraseña de apertura del PDF (Banorte manda así los estados de
         * Enlace Negocios). Se usa y se tira: NO se guarda en la base, NO se
         * escribe en ningún log y no vuelve en la respuesta. El nombre del campo
         * es `clavePdf` y no `clave` a propósito: así lo tacha la lista de
         * `activity-log` sin arrastrar a `clave_sat` y compañía. */
        const clave = String(req.body?.clavePdf || '');
        const r = await textoDePdf(req.file.buffer, { permitirOcr, clave });
        if (!r.utilizable) {
          /* `escaneado` y `requiereClave` viajan aparte del mensaje para que la
           * pantalla no tenga que adivinar leyendo el texto del error: con esas
           * banderas dibuja el botón «Leerlo con OCR» o el campo de contraseña y
           * reintenta la misma subida. */
          res.status(400).json({
            success: false, statusCode: 400,
            message: r.motivo || 'No se pudo leer el PDF',
            escaneado: r.escaneado === true,
            requiereClave: r.requiereClave === true,
            ocrIntentado: permitirOcr,
          });
          return;
        }
        texto = r.texto;
        origen = 'PDF';
        if (r.motivo) avisoLectura = r.motivo;
      } else {
        /* CSV o texto plano: es la fuente más confiable que hay, porque no hay
         * nada que adivinar sobre la disposición de las columnas. */
        texto = req.file.buffer.toString('utf8');
        origen = /\.csv$/i.test(archivoNombre) ? 'CSV' : 'TEXTO';
      }
    }

    const r = await bancos.cargarEstadoDeCuenta(
      companyId(req),
      { cuentaId: req.body?.cuentaId, anio, mes, texto, origen, archivoNombre, extraccionPre },
      req.user?.userId
    );
    res.status(201).json({ success: true, data: { ...r, avisoLectura } });
  })
);

/** GET /treasury/bancos/estados/plantilla — plantilla de Excel para capturar un estado de cuenta. */
router.get(
  '/bancos/estados/plantilla',
  asyncHandler(async (_req: Request, res: Response) => {
    const { buffer, nombre } = await plantillaEstadoCuentaExcel();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(buffer);
  })
);

router.get(
  '/bancos/cuentas/:id/estados',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({
      success: true,
      data: { estados: await bancos.listarEstados(companyId(req), req.params.id) },
    });
  })
);

router.get(
  '/bancos/cuentas/:id/control',
  asyncHandler(async (req: Request, res: Response) => {
    const anio = req.query.anio ? Number(req.query.anio) : undefined;
    res.json({
      success: true,
      data: await bancos.controlMensual(companyId(req), req.params.id, anio),
    });
  })
);

router.get(
  '/bancos/estados/:id',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await bancos.detalleEstado(companyId(req), req.params.id) });
  })
);

router.delete(
  '/bancos/estados/:id',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await bancos.borrarEstado(companyId(req), req.params.id) });
  })
);

/**
 * GET /treasury/bancos/estados/:id/csv — el archivo puente.
 *
 * Las mismas columnas del banco, ya normalizadas, con el saldo arrastrado al
 * lado del declarado y una columna INFERIDO: un movimiento que dedujo el
 * sistema no puede llegar a contabilidad sin decir que lo es.
 */
router.get(
  '/bancos/estados/:id/csv',
  asyncHandler(async (req: Request, res: Response) => {
    const { csv, nombre } = await bancos.csvDeEstado(companyId(req), req.params.id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(csv);
  })
);

/** GET /treasury/bancos/estados/:id/excel — el estado de cuenta como .xlsx. */
router.get(
  '/bancos/estados/:id/excel',
  asyncHandler(async (req: Request, res: Response) => {
    const { buffer, nombre } = await bancos.excelDeEstado(companyId(req), req.params.id);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(buffer);
  })
);

/* ─────────────  CONCILIACIÓN BANCO → CONTABILIDAD  ───────────── */

/** Las cuentas fijas de comisiones/IVA de la empresa. */
router.get(
  '/bancos/config',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await concil.getConfig(companyId(req)) });
  })
);

/** Elegir la cuenta de comisiones, la de su IVA y la de intereses de tarjeta
 *  (una vez, se aplican a todas las cuentas y tarjetas). */
router.put(
  '/bancos/config/comisiones',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    const data = await concil.setCuentasComisiones(
      companyId(req), req.body?.comisionesId || null, req.body?.ivaId || null,
      req.body?.interesesId ?? null);
    res.json({ success: true, data });
  })
);

/** Las cuentas de las pólizas automáticas de inversiones (intereses ganados, ISR
 *  retenido, gastos no deducibles). Al guardarlas se arman las que esperaban. */
router.put(
  '/bancos/config/inversion',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    await polizasInv.setCuentasInversion(companyId(req), {
      interesesGanadosId: req.body?.interesesGanadosId || null,
      isrRetenidoId: req.body?.isrRetenidoId || null,
      noDeduciblesId: req.body?.noDeduciblesId || null,
    });
    const pendientes = await polizasInv.contabilizarPendientesEmpresa(companyId(req), req.user?.userId);
    res.json({ success: true, data: { config: await concil.getConfig(companyId(req)), pendientes } });
  })
);

/** Volver a intentar las pólizas automáticas de un estado (rendimientos, cargos con
 *  IVA, traspasos con la inversión). No duplica: lo ya asentado se queda. */
router.post(
  '/bancos/estados/:id/polizas-automaticas',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    const data = await polizasInv.contabilizarAutomaticas(companyId(req), req.params.id, req.user?.userId);
    res.json({ success: true, data });
  })
);

/** Los movimientos de un estado con su match y su póliza. */
router.get(
  '/bancos/estados/:id/conciliacion',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: { movimientos: await concil.listarMovimientos(companyId(req), req.params.id) } });
  })
);

/** Analiza el estado y propone el match de cada movimiento (importe ±10¢, fecha ±2d). */
router.post(
  '/bancos/estados/:id/sugerir',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await concil.sugerir(companyId(req), req.params.id) });
  })
);

/** Relee los conceptos del estado y llena los RFC que el banco escribio. */
router.post(
  '/bancos/estados/:id/detectar-rfc',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await rfcConcepto.detectarRfcDeEstado(companyId(req), req.params.id) });
  })
);

/** Captura (o borra) a mano el RFC de un movimiento, para los bancos que no lo mandan. */
router.put(
  '/bancos/movimientos/:id/rfc',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    const rfc = await rfcConcepto.ponerRfcManual(
      companyId(req), req.params.id, (req.body?.rfc ?? null) as string | null);
    res.json({ success: true, data: { rfc } });
  })
);

/** Cateja los movimientos del banco contra la contabilidad ya asentada (102). */
router.post(
  '/bancos/estados/:id/cotejar',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await concil.cotejarConLibro(companyId(req), req.params.id, req.user?.userId) });
  })
);

/** Los movimientos de la cuenta 102 del banco en el periodo (el "libro"). */
router.get(
  '/bancos/estados/:id/libro',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await concil.movimientosDelLibro(companyId(req), req.params.id) });
  })
);

/** GET /treasury/bancos/estados/:id/conciliacion/pdf — el documento formal de conciliación bancaria. */
router.get(
  '/bancos/estados/:id/conciliacion/pdf',
  asyncHandler(async (req: Request, res: Response) => {
    const { buffer, nombre } = await concil.conciliacionPdf(companyId(req), req.params.id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(buffer);
  })
);

/** GET /treasury/bancos/soportados/pdf — lista en PDF de los bancos cuyo estado de cuenta se puede leer. */
router.get(
  '/bancos/soportados/pdf',
  asyncHandler(async (req: Request, res: Response) => {
    const { buffer, nombre } = await bancos.bancosSoportadosPdf(companyId(req));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(buffer);
  })
);

/** Contabiliza de golpe todo lo confirmado del estado. */
router.post(
  '/bancos/estados/:id/contabilizar',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await concil.contabilizarLote(companyId(req), req.params.id, req.user?.userId) });
  })
);

/** Marcar a mano un movimiento (confirmar sugerido, omitir, cambiar clasificación/contra). */
router.put(
  '/bancos/movimientos/:id/marcar',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await concil.marcar(companyId(req), req.params.id, req.body || {}) });
  })
);

/** Contabiliza un solo movimiento.
 *
 *  `contraCuentaId` manda TODO contra una cuenta. `desglose` lo reparte entre
 *  varias —un pago de impuestos con su ISR, su IVA y sus retenciones—: el
 *  renglón del banco lo pone el servidor y la póliza sólo nace si cuadra. */
router.post(
  '/bancos/movimientos/:id/contabilizar',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    const desglose = Array.isArray(req.body?.desglose) && req.body.desglose.length
      ? req.body.desglose
      : undefined;
    const r = await concil.contabilizar(
      companyId(req), req.params.id,
      {
        contraCuentaId: req.body?.contraCuentaId,
        desglose,
        fecha: req.body?.fecha,
        concepto: req.body?.concepto,
      },
      req.user?.userId,
    );
    /* Un desglose que no cuadra es un 400 con su cifra, no un 200 con un
     * `error` adentro que la pantalla tenga que ir a buscar. */
    if (desglose && 'error' in r) { res.status(400).json({ success: false, message: r.error }); return; }
    res.json({ success: true, data: r });
  })
);

/** Recibos de nómina timbrados por pagar (para el modo "Nómina" de la conciliación). */
router.get(
  '/bancos/nomina-por-pagar',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await concil.listarNominaPorPagar(companyId(req)) });
  })
);

/** Facturas recibidas (compras) por pagar (para el modo "Proveedor" de la conciliación). */
router.get(
  '/bancos/facturas-por-pagar',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await concil.listarFacturasRecibidasPorPagar(companyId(req)) });
  })
);

/** Facturas emitidas (ventas) por cobrar (para el modo "Cliente" de un depósito). */
router.get(
  '/bancos/facturas-por-cobrar',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await concil.listarFacturasEmitidasPorCobrar(companyId(req)) });
  })
);

/** Contabiliza un retiro como PAGO DE NÓMINA contra los recibos elegidos
 *  (body: { reciboIds: string[] }) → cargo 210.01 Nómina por pagar / abono Bancos. */
router.post(
  '/bancos/movimientos/:id/contabilizar-nomina',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    const reciboIds = Array.isArray(req.body?.reciboIds) ? req.body.reciboIds.map(String) : [];
    res.json({ success: true, data: await concil.contabilizarNomina(companyId(req), req.params.id, reciboIds, req.user?.userId) });
  })
);

/** Contabilización ESPECIAL de un movimiento sin match: modo 'ingreso' (depósito con
 *  desglose de IVA) o 'proveedor_pasivo' (retiro que cancela el pasivo PPD con IVA).
 *  body: { modo, tasa, ...cuentas } */
router.post(
  '/bancos/movimientos/:id/contabilizar-especial',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await concil.contabilizarEspecial(companyId(req), req.params.id, req.body || {}, req.user?.userId) });
  })
);

/** TRASPASO entre cuentas propias (body: { cuentaDestinoId }). Una sola póliza
 *  —cargo a la que recibe, abono a la que entrega— y las DOS puntas marcadas:
 *  ésta contabilizada y la espejo conciliada, para que no se asiente dos veces. */
router.post(
  '/bancos/movimientos/:id/contabilizar-traspaso',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await concil.contabilizarTraspaso(
      companyId(req), req.params.id, String(req.body?.cuentaDestinoId || ''), req.user?.userId) });
  })
);

/** Cotejo MANUAL N↔M: liga uno o varios movimientos del banco con una o varias
 *  líneas de la 102 (body: { movIds: string[], lineIds: string[] }).
 *  `lineId` suelto se sigue aceptando por si queda alguna pantalla vieja. */
router.post(
  '/bancos/cotejar-manual',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    const movIds = Array.isArray(req.body?.movIds) ? req.body.movIds.map(String) : [];
    const lineIds = Array.isArray(req.body?.lineIds)
      ? req.body.lineIds.map(String).filter(Boolean)
      : [String(req.body?.lineId || '').trim()].filter(Boolean);
    if (!movIds.length || !lineIds.length) {
      res.status(400).json({ success: false, message: 'Falta seleccionar movimientos y las líneas de la contabilidad.' });
      return;
    }
    res.json({ success: true, data: await concil.cotejarManual(companyId(req), movIds, lineIds, req.user?.userId) });
  })
);

/** Suelta un grupo de cotejo manual completo (los dos lados). */
router.post(
  '/bancos/cotejar-manual/:grupoId/deshacer',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await concil.deshacerGrupo(companyId(req), req.params.grupoId, req.user?.userId) });
  })
);

/** BORRA la conciliación completa de un estado de cuenta (lo deja como recién subido). */
router.post(
  '/bancos/estados/:id/conciliacion/eliminar',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await concil.eliminarConciliacion(companyId(req), req.params.id, req.user?.userId) });
  })
);

/** UNA póliza para TODO el remanente seleccionado: el lado del banco sale de la
 *  suma de los movimientos y el usuario manda la contrapartida. */
router.post(
  '/bancos/contabilizar-remanente',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    const movIds = Array.isArray(req.body?.movIds) ? req.body.movIds.map(String) : [];
    const contrapartidas = Array.isArray(req.body?.contrapartidas) ? req.body.contrapartidas : [];
    const r = await concil.contabilizarRemanente(
      companyId(req), movIds, contrapartidas,
      { fecha: req.body?.fecha, concepto: req.body?.concepto },
      req.user?.userId,
    );
    if ('error' in r) { res.status(400).json({ success: false, message: r.error }); return; }
    res.json({ success: true, data: r });
  })
);

/** RECLASIFICA líneas del auxiliar de la 102 que nunca pasaron por el banco:
 *  UNA póliza de diario que las saca de la 102 y las manda a otra cuenta.
 *  body: { lineIds: string[], cuentaDestinoId, concepto?, fecha? } */
router.post(
  '/bancos/reclasificar-lineas',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    const lineIds = Array.isArray(req.body?.lineIds) ? req.body.lineIds.map(String) : [];
    if (!lineIds.length) {
      res.status(400).json({ success: false, message: 'Selecciona al menos una línea del auxiliar.' });
      return;
    }
    const r = await concil.reclasificarLineas(companyId(req), lineIds, {
      cuentaDestinoId: String(req.body?.cuentaDestinoId || ''),
      concepto: req.body?.concepto, fecha: req.body?.fecha,
    }, req.user?.userId);
    if ('error' in r) { res.status(400).json({ success: false, message: r.error }); return; }
    res.json({ success: true, data: r });
  })
);

/** UNA póliza para VARIOS movimientos del banco contra VARIAS facturas.
 *  body: { movIds: string[], modo: 'proveedor_facturas'|'cliente_facturas',
 *          facturaIds: string[], ...cuentas } */
router.post(
  '/bancos/contabilizar-facturas-lote',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    const movIds = Array.isArray(req.body?.movIds) ? req.body.movIds.map(String) : [];
    if (!movIds.length) {
      res.status(400).json({ success: false, message: 'Selecciona al menos un movimiento del estado de cuenta.' });
      return;
    }
    const r = await concil.contabilizarFacturasLote(companyId(req), movIds, req.body || {}, req.user?.userId);
    if ('error' in r) { res.status(400).json({ success: false, message: r.error }); return; }
    res.json({ success: true, data: r });
  })
);

/** Deshace la póliza de un movimiento (para rehacerlo). */
router.post(
  '/bancos/movimientos/:id/descontabilizar',
  requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await concil.descontabilizar(companyId(req), req.params.id, req.user?.userId) });
  })
);

/* ═══ Conciliación bancaria V1.2 (§5 comisiones, §6 alta de cuenta, §8 historial) y duda BBVA ═══ */

router.get('/bancos/comisiones/patrones', requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await v12.getPatrones(companyId(req)) });
  }));
router.put('/bancos/comisiones/patrones', requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    const p = req.body?.patrones;
    res.json({ success: true, data: await v12.setPatrones(companyId(req), Array.isArray(p) ? p : null) });
  }));
router.get('/bancos/movimientos/:id/comision', requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await v12.datosComision(companyId(req), req.params.id) });
  }));
router.post('/bancos/movimientos/:id/comision/previa', requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await v12.previaComision(companyId(req), req.params.id, req.body || {}) });
  }));
router.post('/bancos/movimientos/:id/comision/registrar', requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await v12.registrarComision(companyId(req), req.params.id, req.body || {}, req.user?.userId) });
  }));
router.get('/bancos/movimientos/:id/historial', requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await historialDeMovimiento(companyId(req), req.params.id) });
  }));
router.get('/bancos/alta-cuenta/apoyo', requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await v12.apoyoAltaCuenta(companyId(req)) });
  }));
router.get('/bancos/alta-cuenta/agrupador/:parentId', requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await v12.sugerenciaAgrupador(companyId(req), req.params.parentId) });
  }));
router.post('/bancos/alta-cuenta', requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await v12.altaCuentaBancaria(companyId(req), req.body || {}) });
  }));
router.get('/bancos/estados/:id/duda', requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await v12.enDuda(companyId(req), req.params.id) });
  }));
router.post('/bancos/movimientos/:id/duda', requireCapability('treasury:pay'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await v12.resolverDuda(companyId(req), req.params.id, !!req.body?.voltear, req.user?.userId) });
  }));

export default router;
