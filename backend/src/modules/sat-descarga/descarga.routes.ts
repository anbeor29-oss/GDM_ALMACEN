/**
 * /sat-descarga — el motor de descarga masiva, visto desde la pantalla.
 *
 * QUIÉN PUEDE QUÉ
 * Cargar la e.firma y lanzar trabajos: sólo ADMIN. Es la credencial con la que
 * el SAT identifica al contribuyente; no es una atribución que se reparta.
 * Consultar los comprobantes ya traídos: cualquiera con el módulo Auditoría,
 * porque para eso se trajeron.
 *
 * LO QUE NO EXISTE A PROPÓSITO
 * No hay ruta que devuelva el .cer, el .key ni la contraseña. Entran, se cifran
 * y se usan. Una bóveda con puerta de salida no es una bóveda.
 */

import { Router, Request, Response } from 'express';
import multer from 'multer';
import { authenticateToken, authorize } from '../../middleware/authentication';
import { asyncHandler, ValidationError } from '../../middleware/errorHandler';
import { query } from '../../config/database';
import * as service from './descarga.service';
import * as pdfComprobante from './pdf-comprobante.service';
import * as programacion from './programacion.service';
import * as nominaPf from './nomina-pf.service';
import * as nominaEmitidaXml from './nomina-emitida-xml.service';
import * as satgoConsultas from '../satgo/satgo.consultas.service';
import { bovedaLista } from './boveda';
import * as sugGasto from '../accounting/sugerir-cuenta-gasto.service';
import * as retenciones from './retenciones-sat.service';
import { EfirmaInvalida } from './efirma';
import logger from '../../middleware/logger';
import { OPERATIVA } from '../admin/empresa-pausa.service';
// archiver es CJS — require para evitar el namespace import (igual que /archive).
// eslint-disable-next-line @typescript-eslint/no-var-requires
const archiver = require('archiver');

const router = Router();
router.use(authenticateToken);

/* En memoria y con tope: la e.firma nunca toca el disco del servidor. En Render
 * el disco además es efímero, así que un archivo escrito ahí sería un secreto
 * abandonado en una máquina que se recicla. */
const subida = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 64 * 1024, files: 2 },
});

function companyId(req: Request): string {
  if (!req.user?.companyId) throw new ValidationError('Company ID is required');
  return req.user.companyId;
}

/**
 * POST /sat-descarga/reiniciar — borra trabajos, particiones, paquetes y el
 * consumo del día para monitorear en limpio. NO toca la e.firma ni la config.
 * Sólo ADMIN: es una acción destructiva sobre el histórico de solicitudes.
 */
router.post(
  '/reiniciar',
  authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await service.reiniciarDescarga(companyId(req));
    res.json({
      success: true,
      message: `Monitor reiniciado: ${r.trabajos} trabajo(s) borrados y cupo del día en cero.`,
      data: r,
    });
  })
);

/** POST /sat-descarga/verificar-cancelados — re-verifica por el proveedor fiscal el
 *  estatus de los CFDI guardados y marca los cancelados (captura cancelaciones
 *  posteriores a la descarga). Consume cuota: va con límite. */
router.post('/verificar-cancelados', asyncHandler(async (req: Request, res: Response) => {
  const r = await satgoConsultas.verificarCancelados(companyId(req), Number(req.body?.limite) || 50);
  res.json({
    success: true,
    message: `Revisados ${r.revisados}: ${r.cancelados} cancelado(s) marcado(s)${r.errores ? `, ${r.errores} sin respuesta` : ''}.`,
    data: r,
  });
}));

/** POST /sat-descarga/limpiar-terminados — quita de la lista los trabajos ya
 *  terminados/cancelados Y los que quedaron con error (los XML que sí bajaron se
 *  conservan; los de error se pueden volver a pedir por su periodo). */
router.post(
  '/limpiar-terminados',
  authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await service.limpiarTrabajosTerminados(companyId(req));
    res.json({
      success: true,
      message: `${r.trabajos} trabajo(s) terminados y con error quitados de la lista. Los comprobantes se conservan.`,
      data: r,
    });
  })
);

/** POST /sat-descarga/borrar-pendientes — borra SÓLO las descargas que siguen
 *  PENDIENTES / EN CURSO (trabajos CREADO/EN_PROCESO) con sus solicitudes; los XML
 *  ya bajados se conservan. Es lo contrario de "limpiar terminados": quita lo que
 *  quedó a medias/en cola, sin el "reiniciar" que borra TODO. */
router.post(
  '/borrar-pendientes',
  authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await service.borrarPendientes(companyId(req));
    res.json({
      success: true,
      message: r.trabajos
        ? `${r.trabajos} descarga(s) pendiente(s)/en curso borradas. Los comprobantes ya bajados se conservan.`
        : 'No había descargas pendientes que borrar.',
      data: r,
    });
  })
);

/**
 * POST /sat-descarga/reintentar — re-arma las solicitudes atoradas (rechazadas o
 * fallidas) sin borrar nada más. Para usar tras corregir la causa del rechazo:
 * conserva lo que va en vuelo y el cupo ya gastado del día.
 */
router.post(
  '/reintentar',
  authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await service.reintentarAtoradas(companyId(req));
    res.json({
      success: true,
      message: r.particiones
        ? `${r.particiones} solicitud(es) re-armadas. Se volverán a pedir en la próxima corrida o con "Avanzar ahora".`
        : 'No había solicitudes atoradas que reintentar.',
      data: r,
    });
  })
);

/**
 * POST /sat-descarga/diagnostico — prueba de solo lectura: autentica la e.firma
 * y le pregunta al SAT qué pasa con las solicitudes en vuelo. No cambia nada.
 */
router.post(
  '/diagnostico',
  authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await service.diagnostico(companyId(req)) });
  })
);

/* ═══════════════════════════════════════════════════════════════════════════
   PROGRAMACIÓN — el día a día y los ejercicios completos
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * GET /sat-descarga/programacion
 *
 * Cómo va la descarga de verdad: el desglose por estado, el presupuesto del
 * día y cuándo corrió el último trabajo diario.
 *
 * El resumen anterior sumaba TERMINADA, SIN_DATOS, RECHAZADA y FALLIDA en un
 * solo número, así que "4/5" no decía si esas cuatro salieron bien sin
 * comprobantes o si el SAT las rechazó — que es justo lo que hay que saber
 * cuando se está probando una e.firma.
 */
router.get(
  '/programacion',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await programacion.comoVa(companyId(req));
    res.json({ success: true, data });
  })
);

/** GET /sat-descarga/automatizacion — ¿corre el descargador solo? y si no, por qué
 *  (bandera del cron, SAT_VAULT_KEY, transporte e.firma/SatGo, e.firma vigente). §6.6. */
router.get(
  '/automatizacion',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await programacion.estadoAutomatizacion(companyId(req));
    res.json({ success: true, data });
  })
);

/** GET /sat-descarga/cobertura?anio=&direccion= — estado por día para el calendario. */
router.get(
  '/cobertura',
  asyncHandler(async (req: Request, res: Response) => {
    const anio = Number(req.query.anio) || new Date().getFullYear();
    const direccion = req.query.direccion === 'emitidos' ? 'emitidos' : 'recibidos';
    const data = await programacion.coberturaDelAnio(companyId(req), anio, direccion);
    res.json({ success: true, data });
  })
);

/** GET /sat-descarga/cobertura-combinada?anio= — emitidos + recibidos en un calendario. */
router.get(
  '/cobertura-combinada',
  asyncHandler(async (req: Request, res: Response) => {
    const anio = Number(req.query.anio) || new Date().getFullYear();
    const data = await programacion.coberturaAnioCombinada(companyId(req), anio);
    res.json({ success: true, data });
  })
);

/** PUT /sat-descarga/programacion — cada cuánto y cuánto por día */
router.put(
  '/programacion',
  authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    const config = await programacion.guardarConfig(companyId(req), {
      diariaActiva: req.body.diariaActiva,
      diariaRecibidos: req.body.diariaRecibidos,
      diariaEmitidos: req.body.diariaEmitidos,
      diasAtras: req.body.diasAtras ? Number(req.body.diasAtras) : undefined,
      xmlPorDia: req.body.xmlPorDia ? Number(req.body.xmlPorDia) : undefined,
      solicitudesPorDia: req.body.solicitudesPorDia
        ? Number(req.body.solicitudesPorDia) : undefined,
    });
    res.json({ success: true, data: { config } });
  })
);

/**
 * POST /sat-descarga/diario — crea ahora el trabajo del día.
 *
 * El cron lo hace solo a las 6:00, pero el botón sirve para el primer día y
 * para cuando se quiere comprobar que la e.firma responde sin esperar.
 */
router.post(
  '/diario',
  authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await programacion.crearTrabajoDiario(companyId(req), req.user?.userId);
    res.json({
      success: true, data: r,
      message: r.creados.length
        ? `${r.creados.length} trabajo(s) creado(s): ` +
          r.creados.map((c: any) => `${c.direccion} ${c.desde} a ${c.hasta}`).join(' · ')
        : (r.omitidos[0] || 'No había nada nuevo que pedir.'),
    });
  })
);

/**
 * POST /sat-descarga/ejercicio — un año completo, mes por mes.
 *
 * No descarga de inmediato: crea los trabajos y el motor los va bajando dentro
 * del presupuesto diario. Un ejercicio con volumen tarda varios días, y eso es
 * lo correcto — bajarlo de golpe dejaría sin cupo a la descarga del día.
 */
router.post(
  '/ejercicio',
  authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    const ejercicio = Number(req.body.ejercicio);
    if (!ejercicio) throw new ValidationError('Falta el ejercicio.');
    const r = await programacion.crearTrabajoEjercicio(
      companyId(req), ejercicio,
      {
        recibidos: req.body.recibidos !== false,
        emitidos: req.body.emitidos !== false,
        hastaMes: req.body.hastaMes ? Number(req.body.hastaMes) : undefined,
      },
      req.user?.userId
    );
    res.json({ success: true, data: r, message: r.aviso });
  })
);

/** POST /sat-descarga/llenar-huecos — crea trabajos sólo para los meses del año
 *  con días en 'falta' (desde el calendario). No re-pide lo ya cubierto. */
router.post(
  '/llenar-huecos',
  authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    const anio = Number(req.body.anio) || new Date().getFullYear();
    const direccion = req.body.direccion === 'emitidos' ? 'emitidos' : 'recibidos';
    const r = await programacion.llenarHuecos(companyId(req), anio, direccion, req.user?.userId);
    res.json({
      success: true, data: r,
      message: r.creados
        ? `${r.creados} trabajo(s) creados para ${r.meses.length} mes(es) con huecos. El motor los bajará dentro del presupuesto.`
        : 'No había huecos que pedir en este año (o ya hay trabajos vivos sobre ellos).',
    });
  })
);

/** GET /sat-descarga/credencial — qué e.firma hay, sin devolverla */
router.get(
  '/credencial',
  asyncHandler(async (req: Request, res: Response) => {
    const credencial = await service.credencialDeEmpresa(companyId(req));
    res.json({ success: true, data: { credencial, bovedaLista: bovedaLista() } });
  })
);

/** Baja en 2.º plano la CIF (CSF) y el 32-D (SAT) de una empresa, best-effort.
 *  Se usa tras cargar la e.firma: con ella el motor baja ambos por FIEL, sin CIEC. */
function dispararCumplimientoConEfirma(companyId: string, userId?: string): void {
  (async () => {
    try {
      const compliance = await import('../compliance/compliance.service');
      for (const tipo of ['SAT', 'CSF'] as const) {
        try { await compliance.ejecutar(companyId, tipo, 'API', userId); } catch { /* best-effort */ }
      }
    } catch { /* compliance no disponible */ }
  })();
}

/** POST /sat-descarga/credencial — carga la e.firma (.cer + .key + contraseña) */
router.post(
  '/credencial',
  authorize('ADMIN', 'SUPER_ADMIN'),
  subida.fields([{ name: 'cer', maxCount: 1 }, { name: 'key', maxCount: 1 }]),
  asyncHandler(async (req: Request, res: Response) => {
    const archivos = req.files as Record<string, Express.Multer.File[]> | undefined;
    const cer = archivos?.cer?.[0]?.buffer;
    const key = archivos?.key?.[0]?.buffer;
    const password = String(req.body?.password || '');

    /* La bóveda se revisa ANTES de mirar los archivos.
     *
     * Sin esto, la contraseña de la e.firma ya viajó hasta aquí para morir en un
     * error de configuración del servidor —y el usuario recibía un 500 genérico
     * en vez de saber qué falta. Se contesta con el motivo y sin tocar nada. */
    if (!bovedaLista()) {
      throw new ValidationError(
        'El servidor todavía no tiene configurada la llave de la bóveda ' +
        '(SAT_VAULT_KEY). Hasta que exista, la e.firma no se puede guardar cifrada ' +
        'y el módulo no la acepta. Es una variable de entorno del backend.'
      );
    }

    if (!cer || !key) throw new ValidationError('Faltan los archivos .cer y .key de la e.firma');
    if (!password) throw new ValidationError('Falta la contraseña de la clave privada');

    try {
      const data = await service.guardarCredencial(
        companyId(req),
        { cer, key, password, borrarAlTerminar: req.body?.borrarAlTerminar !== 'false' },
        req.user?.userId
      );
      // Con la e.firma recién cargada, baja solos la CIF (CSF) y el 32-D (SAT) por FIEL.
      dispararCumplimientoConEfirma(companyId(req), req.user?.userId);
      res.status(201).json({ success: true, data });
    } catch (e) {
      /* Los motivos de EfirmaInvalida están escritos para que quien los lea sepa
       * qué hacer, así que viajan tal cual con un 400 en vez de convertirse en
       * un 500 genérico. */
      if (e instanceof EfirmaInvalida) throw new ValidationError(e.message);
      throw e;
    }
  })
);

/** DELETE /sat-descarga/credencial — borra la e.firma guardada */
router.delete(
  '/credencial',
  authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    await service.borrarCredencial(companyId(req));
    res.json({ success: true, message: 'e.firma borrada' });
  })
);

/** GET /sat-descarga/trabajos */
router.get(
  '/trabajos',
  asyncHandler(async (req: Request, res: Response) => {
    const trabajos = await service.listarTrabajos(companyId(req));
    res.json({ success: true, data: { trabajos } });
  })
);

/** GET /sat-descarga/trabajos/:id — con sus particiones */
router.get(
  '/trabajos/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await service.detalleTrabajo(companyId(req), req.params.id);
    res.json({ success: true, data });
  })
);

/**
 * POST /sat-descarga/trabajos — "tráeme lo de este periodo".
 *
 * `direccion` admite 'ambos', y entonces se crean DOS trabajos. No es un
 * capricho de la interfaz: el SAT tiene operaciones distintas para emitidos y
 * recibidos y no acepta pedir las dos en una solicitud. Que el usuario tenga
 * que apretar dos botones para expresar "todo lo del mes" era trasladarle esa
 * costura; aquí se resuelve del lado que sabe de ella.
 */
router.post(
  '/trabajos',
  authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    const pedida = String(req.body?.direccion || 'recibidos');
    const direcciones: Array<'recibidos' | 'emitidos'> =
      pedida === 'ambos' ? ['recibidos', 'emitidos']
      : pedida === 'emitidos' ? ['emitidos']
      : ['recibidos'];

    /* Recibidos y emitidos son SIMÉTRICOS: cada dirección baja su XML (CFDI) y su
     * Metadata. El XML se acota a VIGENTES —los únicos que el SAT entrega como
     * XML— y el Metadata trae Todos (para el estatus, incl. cancelados). Esto lo
     * fija el default de soap.ts (CFDI→"Vigente", Metadata→"Todos").
     *
     * El 301 de recibidos que se veía antes NO era una restricción del SAT: era
     * el EstadoComprobante mal codificado (se mandaba "1" en vez de la palabra
     * "Vigente"), ya corregido. Con la palabra correcta, los recibidos vigentes
     * SÍ traen su XML. */
    const tipoPedido = req.body?.tipo as 'CFDI' | 'Metadata' | undefined;
    const base = { desde: req.body?.desde, hasta: req.body?.hasta, filtros: req.body?.filtros };
    const nuevo = (direccion: 'recibidos' | 'emitidos', tipo: 'CFDI' | 'Metadata') =>
      service.crearTrabajo(companyId(req), { ...base, direccion, tipo }, req.user?.userId);

    const trabajos = [];
    for (const direccion of direcciones) {
      if (tipoPedido) {
        trabajos.push(await nuevo(direccion, tipoPedido));
      } else {
        trabajos.push(await nuevo(direccion, 'CFDI'));
        trabajos.push(await nuevo(direccion, 'Metadata'));
      }
    }

    res.status(201).json({
      success: true,
      data: {
        trabajos,
        /* Se devuelven sumados porque es lo que la pantalla anuncia: al usuario
         * le importa cuántas solicitudes salieron, no cómo se repartieron. */
        particiones_total: trabajos.reduce((a, t) => a + Number(t.particiones_total || 0), 0),
        dias_por_bloque: trabajos[0]?.dias_por_bloque,
      },
    });
  })
);

/**
 * POST /sat-descarga/avanzar — un paso del motor, a mano.
 *
 * Es la MISMA función que corre el cron. Dos caminos distintos para lo mismo
 * garantizarían que uno de los dos se quede atrás.
 */
router.post(
  '/avanzar',
  authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await service.avanzar(companyId(req), req.body?.trabajoId);
    res.json({ success: true, data: r });
  })
);

/**
 * POST /sat-descarga/avanzar-todas — avanza el motor de descarga del SAT para
 * TODAS las empresas del usuario que tengan e.firma vigente, de un tirón (desde
 * «Empresas que administras» del Dashboard). Crea el trabajo del día y empuja los
 * pendientes de cada una —lo mismo que el cron— pero a petición, sin ir empresa
 * por empresa. Corre en SEGUNDO PLANO: responde de inmediato y los XML van
 * apareciendo en el menú XML conforme el SAT los libera.
 *
 * Alcance acotado al usuario: sólo sus empresas (tabla puente), nunca todas las
 * del sistema. Requiere e.firma ACTIVA y vigente (sin ella no hay nada que pedir).
 */
router.post(
  '/avanzar-todas',
  authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId;
    if (!userId) throw new ValidationError('Sesión inválida.');
    if (!bovedaLista()) throw new ValidationError('Falta SAT_VAULT_KEY: no se puede usar la e.firma.');

    const empresas = await query<any>(
      `SELECT DISTINCT c.company_id, co.business_name
         FROM sat_credenciales c
         JOIN user_companies uc ON uc.company_id = c.company_id
         JOIN companies co ON co.id = c.company_id AND ${OPERATIVA('co')}
        WHERE uc.user_id = $1 AND c.estado = 'ACTIVA'
          AND (c.vigencia_hasta IS NULL OR c.vigencia_hasta > NOW())`,
      [userId]);
    const ids: string[] = empresas.rows.map((r: any) => r.company_id);

    // Segundo plano: crear el trabajo del día y avanzar cada empresa en serie (con
    // factor 2, como una corrida enérgica). Los errores por empresa no detienen al resto.
    void (async () => {
      for (const id of ids) {
        try {
          await programacion.crearTrabajoDiario(id, userId);
          await service.avanzar(id, undefined, 2);
        } catch (e) {
          logger.warn(`[avanzar-todas] ${id}: ${(e as Error).message}`);
        }
      }
      logger.info(`[avanzar-todas] usuario ${userId}: avance disparado para ${ids.length} empresa(s)`);
    })();

    res.json({
      success: true,
      data: { empresas: ids.length },
      message: ids.length
        ? `Avance del SAT iniciado para ${ids.length} empresa(s). Los XML irán apareciendo en el menú XML de cada una.`
        : 'Ninguna de tus empresas tiene e.firma vigente: no hay nada que avanzar.',
    });
  })
);

/** GET /sat-descarga/comprobantes — los XML ya traídos */
router.get(
  '/comprobantes',
  asyncHandler(async (req: Request, res: Response) => {
    const comprobantes = await service.listarComprobantes(companyId(req), {
      anio:      req.query.anio ? Number(req.query.anio) : undefined,
      mes:       req.query.mes ? Number(req.query.mes) : undefined,
      direccion: req.query.direccion as string | undefined,
      rfc:       req.query.rfc as string | undefined,
      buscar:    req.query.buscar as string | undefined,
      fuente:    req.query.fuente === 'xml' || req.query.fuente === 'metadato' ? req.query.fuente : undefined,
      cancelados: req.query.cancelados === 'true' || req.query.cancelados === '1',
    });
    res.json({ success: true, data: { comprobantes } });
  })
);

/** GET /sat-descarga/comprobantes/resumen */
router.get(
  '/comprobantes/resumen',
  asyncHandler(async (req: Request, res: Response) => {
    const resumen = await service.resumenComprobantes(
      companyId(req),
      req.query.anio ? Number(req.query.anio) : undefined,
      req.query.mes ? Number(req.query.mes) : undefined
    );
    res.json({ success: true, data: resumen });
  })
);

/** GET /sat-descarga/pf/nomina?anio=&mes= — nómina RECIBIDA por la persona física
 *  (sueldos/asimilados), desglosada del complemento nómina 1.2. */
router.get('/pf/nomina', asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.query.anio) || new Date().getFullYear();
  const mes = Number(req.query.mes) || 0;
  res.json({ success: true, data: await nominaPf.nominaRecibidaPF(companyId(req), anio, mes) });
}));

/** GET /sat-descarga/pf/resumen?anio= — resumen por mes: ingresos de nómina, ISR/
 *  IMSS, ingresos facturados (emitidos I) y egresos (recibidos I). */
router.get('/pf/resumen', asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.query.anio) || new Date().getFullYear();
  res.json({ success: true, data: await nominaPf.resumenPF(companyId(req), anio) });
}));

/** GET /sat-descarga/pf/nomina-contabilizable?anio=&mes= — nómina RECIBIDA del
 *  periodo con su estado contable (para la pestaña Nómina → Recibida). */
router.get('/pf/nomina-contabilizable', asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.query.anio) || new Date().getFullYear();
  const mes = Number(req.query.mes) || 0;
  res.json({ success: true, data: { nominas: await nominaPf.nominaRecibidaContabilizable(companyId(req), anio, mes) } });
}));

/** POST /sat-descarga/pf/nomina/:uuid/contabilizar — contabiliza UNA nómina recibida. */
router.post('/pf/nomina/:uuid/contabilizar', authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await nominaPf.generarPolizaNominaRecibida(companyId(req), req.params.uuid, req.user?.userId);
    res.json({ success: true, data: r });
  }));

/** POST /sat-descarga/pf/nomina-contabilizar — contabiliza en BLOQUE la del mes. */
router.post('/pf/nomina-contabilizar', authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    const r = await nominaPf.generarPolizasNominaRecibidaMes(
      companyId(req), Number(req.body?.anio), Number(req.body?.mes), req.user?.userId);
    res.json({ success: true, data: r });
  }));

/** GET /sat-descarga/nomina-emitida/corridas?anio=&mes= — la nómina EMITIDA que está en
 *  la bóveda de XML y NO salió del módulo de Nómina (timbrada en otro sistema), en
 *  corridas y con su estado contable (Pólizas → Nómina → Emitida). Va aquí y no bajo
 *  /nomina porque quien timbra fuera de NEXO puede no tener el módulo de Nómina. */
router.get('/nomina-emitida/corridas', asyncHandler(async (req: Request, res: Response) => {
  const anio = Number(req.query.anio) || new Date().getFullYear();
  const mes = Number(req.query.mes) || 0;
  res.json({ success: true, data: await nominaEmitidaXml.corridasBoveda(companyId(req), anio, mes) });
}));

/** POST /sat-descarga/nomina-emitida/contabilizar — {anio, mes, clave?, forzar?}: baja a la
 *  contabilidad UNA corrida (clave) o todas las pendientes del periodo. */
router.post('/nomina-emitida/contabilizar', authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    const b = req.body || {};
    const r = await nominaEmitidaXml.generarPolizasBoveda(
      companyId(req), Number(b.anio) || new Date().getFullYear(), Number(b.mes) || 0,
      { clave: b.clave ? String(b.clave) : undefined, forzar: b.forzar === true }, req.user?.userId);
    res.json({ success: true, data: r });
  }));

/**
 * GET /sat-descarga/respaldo.zip?anio=&mes=&direccion=
 * El RESPALDO de los XML del SAT —la fuente de la verdad—: un ZIP con cada CFDI
 * almacenado (emitidos y recibidos), en carpetas por dirección, con manifiesto.
 * Se transmite en streaming (apto para miles de comprobantes).
 */
router.get(
  '/respaldo.zip',
  asyncHandler(async (req: Request, res: Response) => {
    const cid = companyId(req);
    const anio = req.query.anio ? Number(req.query.anio) : undefined;
    const mes = req.query.mes ? Number(req.query.mes) : undefined;
    const dir = ['emitidos', 'recibidos'].includes(String(req.query.direccion))
      ? String(req.query.direccion) : undefined;

    const filtros = ['company_id = $1', 'xml IS NOT NULL'];
    const params: any[] = [cid];
    if (anio) {
      /* RANGO, no EXTRACT(). Con `EXTRACT(YEAR FROM fecha_emision) = $n` el
       * índice (company_id, fecha_emision) no puede usarse para la fecha: la
       * empresa entra por índice y el año se aplica como filtro, así que bajar
       * UN mes recorre todo el histórico de la empresa. Ahora que este ZIP
       * tiene botón en la pantalla de consulta —y no sólo en la de respaldos—
       * eso se paga en cada clic. Con el rango, el índice sirve para las dos
       * columnas.
       *
       * `fecha_emision` es `timestamp SIN zona` (fecha fiscal = hora de pared).
       * Por eso el límite se arma como texto 'AAAA-MM-DD' y NO con
       * `toISOString()`, que lo pasaría a UTC y correría el corte del mes. */
      const dosDigitos = (n: number) => String(n).padStart(2, '0');
      const desde = mes ? `${anio}-${dosDigitos(mes)}-01` : `${anio}-01-01`;
      const hasta = mes
        ? (mes === 12 ? `${anio + 1}-01-01` : `${anio}-${dosDigitos(mes + 1)}-01`)
        : `${anio + 1}-01-01`;
      params.push(desde); filtros.push(`fecha_emision >= $${params.length}`);
      params.push(hasta); filtros.push(`fecha_emision < $${params.length}`);
    } else if (mes) {
      /* Un mes suelto SIN año —"todos los diciembres"— no es un rango. Se queda
       * con EXTRACT, que para ese caso es lo correcto aunque recorra. */
      params.push(mes); filtros.push(`EXTRACT(MONTH FROM fecha_emision) = $${params.length}`);
    }
    if (dir) { params.push(dir); filtros.push(`direccion = $${params.length}`); }

    const r = await query<any>(
      `SELECT uuid, serie, folio, direccion, fecha_emision, xml
         FROM cfdi_recibidos WHERE ${filtros.join(' AND ')} ORDER BY fecha_emision`, params);
    if (!r.rows.length) throw new ValidationError('No hay XML respaldados en ese periodo.');

    const nombre = `Respaldo_XML_${dir || 'todos'}_${anio || 'todo'}${mes ? '-' + String(mes).padStart(2, '0') : ''}.zip`;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    const safe = service.nombreSeguroDeArchivo;
    const zip = archiver('zip', { zlib: { level: 6 } });
    zip.on('error', () => res.end());
    zip.pipe(res);
    for (const c of r.rows) {
      const carpeta = c.direccion === 'emitidos' ? 'Emitidos' : 'Recibidos';
      const base = safe([c.serie, c.folio].filter(Boolean).join('-') || c.uuid);
      zip.append(c.xml, { name: `${carpeta}/${base}_${safe(c.uuid)}.xml` });
    }
    zip.append(JSON.stringify({
      generado: new Date().toISOString(), empresa: cid, total: r.rows.length,
      anio: anio || null, mes: mes || null, direccion: dir || 'todos',
    }, null, 2), { name: 'MANIFIESTO.json' });
    await zip.finalize();
  })
);

/** GET /sat-descarga/comprobantes/vista — la tabla del submenú (Emitidos/Recibidos) */
router.get(
  '/comprobantes/vista',
  asyncHandler(async (req: Request, res: Response) => {
    const comprobantes = await service.listarComprobantesVista(companyId(req), {
      direccion: (req.query.direccion as string) || 'emitidos',
      anio:      req.query.anio ? Number(req.query.anio) : undefined,
      mes:       req.query.mes ? Number(req.query.mes) : undefined,
      buscar:    req.query.buscar as string | undefined,
    });
    res.json({ success: true, data: { comprobantes } });
  })
);

/** GET /sat-descarga/comprobantes/:id — detalle: XML+pagos (emitidos) o ficha (recibidos) */
/** GET /sat-descarga/comprobantes/sugerencias-cuenta-gasto - que cuenta de gasto
 *  uso esta empresa antes con cada proveedor. NO escribe: solo propone, con su
 *  evidencia (cuantas veces y desde cuando).
 *
 *  VA ANTES DE `/comprobantes/:id`, y no por estilo: Express casa la PRIMERA
 *  ruta que encaje, y para `/comprobantes/:id` esta direccion es un `id` que se
 *  llama "sugerencias-cuenta-gasto". Puesta despues, nunca se alcanzaria y la
 *  pantalla recibiria "no se encontro el comprobante". */
router.get(
  '/comprobantes/sugerencias-cuenta-gasto',
  authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await sugGasto.sugerenciasCuentaGasto(companyId(req)) });
  })
);

router.get(
  '/comprobantes/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const data = await service.detalleComprobante(companyId(req), req.params.id);
    if (!data) { res.status(404).json({ success: false, message: 'No se encontró el comprobante' }); return; }
    res.json({ success: true, data });
  })
);

/**
 * GET /sat-descarga/comprobantes/:id/xml — el XML, tal como llegó.
 *
 * Sale byte por byte como se recibió: cualquier retoque —reindentar, reordenar,
 * quitar un atributo— rompe el sello del SAT y el archivo deja de servir para lo
 * único que importa, que es poder comprobarlo.
 *
 * Lo baja quien ya ve la lista: es el mismo dato de la pantalla, en archivo.
 */
router.get(
  '/comprobantes/:id/xml',
  asyncHandler(async (req: Request, res: Response) => {
    const r = await service.xmlParaDescarga(companyId(req), req.params.id);
    if (r.estado !== 'ok') {
      res.status(404).json({ success: false, message: r.motivo });
      return;
    }
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${r.nombre}"`);
    res.send(r.xml);
  })
);

/**
 * GET /sat-descarga/comprobantes/:id/pdf — la representación impresa del CFDI
 * (lo mismo que se ve al dar clic en el folio), armada a partir de su XML.
 */
router.get(
  '/comprobantes/:id/pdf',
  asyncHandler(async (req: Request, res: Response) => {
    const r = await pdfComprobante.pdfParaDescarga(companyId(req), req.params.id);
    if (r.estado !== 'ok') {
      res.status(404).json({ success: false, message: r.motivo });
      return;
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${r.nombre}"`);
    res.send(r.pdf);
  })
);

/** PUT /sat-descarga/comprobantes/:id/cuenta — asigna la cuenta contable (CC).
 *  Acepta `cuenta` (proveedor/cliente) y, opcional, `cuenta2` (gasto/compra/activo
 *  en Compras); si `cuenta2` no viene, no se toca. */
router.put(
  '/comprobantes/:id/cuenta',
  authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    const cuenta2 = ('cuenta2' in (req.body || {})) ? ((req.body?.cuenta2 ?? null) as string | null) : undefined;
    const ok = await service.asignarCuentaContable(
      companyId(req), req.params.id, (req.body?.cuenta ?? null) as string | null, cuenta2);
    if (!ok) { res.status(404).json({ success: false, message: 'No se encontró el comprobante' }); return; }
    res.json({ success: true });
  })
);

/** PUT /sat-descarga/comprobantes/:id/cuenta2 — asigna SÓLO la segunda cuenta
 *  (gasto/compra/activo) sin tocar la del proveedor. */
router.put(
  '/comprobantes/:id/cuenta2',
  authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    const ok = await service.asignarCuentaContable2(
      companyId(req), req.params.id, (req.body?.cuenta2 ?? req.body?.cuenta ?? null) as string | null);
    if (!ok) { res.status(404).json({ success: false, message: 'No se encontró el comprobante' }); return; }
    res.json({ success: true });
  })
);

/** POST /sat-descarga/comprobantes/aplicar-cuenta-gasto — pone la sugerencia en
 *  los documentos que NO tienen cuenta de gasto. No pisa ninguna puesta a mano. */
router.post(
  '/comprobantes/aplicar-cuenta-gasto',
  authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    res.json({ success: true, data: await sugGasto.aplicarSugerenciasCuentaGasto(companyId(req), ids) });
  })
);

/* ══════════════════════════════════════════════════════════════════════════
 * CFDI DE RETENCIONES
 *
 * Era el hueco de «respaldamos TODOS los XML». Los comprobantes de retenciones
 * e informacion de pagos viajan por un canal aparte del SAT -pagos al
 * extranjero, dividendos, intereses, premios, enajenacion de acciones- y no se
 * pedian nunca. El respaldo decia estar completo y le faltaba una familia.
 * ══════════════════════════════════════════════════════════════════════════ */

/** POST /sat-descarga/retenciones — pide al SAT y respalda. Necesita e.firma. */
router.post(
  '/retenciones',
  authorize('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    const { desde, hasta, direccion, soloVigentes } = req.body || {};
    if (!desde || !hasta) {
      res.status(400).json({ success: false, message: 'Faltan las fechas: desde y hasta.' });
      return;
    }
    const cred = await service.credencialUsable(companyId(req));
    if (!cred) {
      /* Sin e.firma no hay retenciones: este endpoint del SAT no admite CIEC.
         Se dice con todas las letras en vez de devolver una lista vacia que
         pareceria «no tienes ninguna». */
      res.status(400).json({
        success: false,
        message: 'Para bajar retenciones hace falta la e.firma de la empresa, y no esta cargada. '
               + 'Este canal del SAT no admite contrasena CIEC.',
      });
      return;
    }
    res.json({
      success: true,
      data: await retenciones.respaldarRetenciones(companyId(req), cred as any, {
        desde, hasta,
        direccion: direccion === 'emitidos' ? 'emitidos' : 'recibidos',
        soloVigentes: !!soloVigentes,
      }),
    });
  })
);

/** GET /sat-descarga/retenciones/guardadas — lo que ya esta en la boveda. */
router.get(
  '/retenciones/guardadas',
  asyncHandler(async (req: Request, res: Response) => {
    res.json({
      success: true,
      data: await retenciones.retencionesGuardadas(companyId(req), {
        direccion: req.query.direccion === 'emitidos' ? 'emitidos' : 'recibidos',
        desde: req.query.desde as string,
        hasta: req.query.hasta as string,
      }),
    });
  })
);

export default router;
