/**
 * Application Entry Point
 * Initializes and starts the server
 */

import { config } from './config/environment';
import { initRedis, closeRedis } from './config/redis';
import { checkConnection, closePool } from './config/database';
import createApp from './app';
import logger from './middleware/logger';

async function bootstrap() {
  try {
    logger.info(`Starting ${config.appName}...`);
    logger.info(`Environment: ${config.nodeEnv}`);
    logger.info(`API Version: ${config.apiVersion}`);

    // Check database connection
    logger.info('Checking database connection...');
    const dbConnected = await checkConnection();
    if (!dbConnected) {
      throw new Error('Failed to connect to database');
    }

    // Initialize Redis
    logger.info('Initializing Redis...');
    await initRedis();

    // Pre-cargar índice del catálogo SAT c_ClaveProdServ en memoria
    try {
      const { warmup } = await import('./modules/products/clave-prodserv-index');
      warmup();
    } catch (e: any) {
      logger.warn(`No se pudo precargar c_ClaveProdServ: ${e.message}`);
    }

    // Create Express app
    const app = createApp();

    // Start server
    const server = app.listen(config.appPort, () => {
      logger.info(`✅ Backend running on http://localhost:${config.appPort}`);
      logger.info(`📚 API Docs: http://localhost:${config.appPort}/api/docs`);
      logger.info(`🏥 Health Check: http://localhost:${config.appPort}/health`);
    });

    // Cron de cierre mensual (solo si ENABLE_BILLING_CRON=true)
    try {
      const { registerBillingCron } = await import('./jobs/billing-cron');
      registerBillingCron();
    } catch (e: any) {
      logger.warn(`No se pudo registrar billing-cron: ${e.message}`);
    }

    // Tipos de cambio: se registra SIEMPRE. El token de Banxico vive en la base
    // y se captura en pantalla, así que puede llegar con el servicio ya corriendo.
    try {
      const { registerExchangeRateCron } = await import('./jobs/exchange-rate-cron');
      registerExchangeRateCron();
    } catch (e: any) {
      logger.warn(`No se pudo registrar exchange-rate-cron: ${e.message}`);
    }

    // Snapshot mensual de valuación + análisis de reorden
    // (solo si ENABLE_INVENTORY_CRON=true)
    try {
      const { registerInventoryCron } = await import('./jobs/inventory-cron');
      registerInventoryCron();
    } catch (e: any) {
      logger.warn(`No se pudo registrar inventory-cron: ${e.message}`);
    }

    // Auditoría: estado de los CFDI ante el SAT cada 72 h
    // (solo si ENABLE_AUDITORIA_CRON=true)
    try {
      const { registerAuditoriaCron } = await import('./jobs/auditoria-cron');
      registerAuditoriaCron();
    } catch (e: any) {
      logger.warn(`No se pudo registrar auditoria-cron: ${e.message}`);
    }

    // Padrón del 69-B: se baja del portal del SAT cada domingo
    // (solo si ENABLE_69B_CRON=true — reemplaza el padrón con el que se juzga
    //  a los proveedores, así que se enciende a conciencia)
    try {
      const { registerLista69BCron } = await import('./jobs/lista-69b-cron');
      registerLista69BCron();
    } catch (e: any) {
      logger.warn(`No se pudo registrar 69b-cron: ${e.message}`);
    }

    // Descarga masiva del SAT: avanza los trabajos abiertos
    // (solo si ENABLE_SAT_DESCARGA_CRON=true — usa la e.firma de la empresa)
    try {
      const { registerSatDescargaCron } = await import('./jobs/sat-descarga-cron');
      registerSatDescargaCron();
    } catch (e: any) {
      logger.warn(`No se pudo registrar sat-descarga-cron: ${e.message}`);
    }

    // Limpieza de solicitudes de descarga: a diario 06:30 (México) borra las
    // TERMINADAS/CANCELADAS/CON ERRORES — sólo registros de control, los XML se
    // conservan. Encendido por omisión (ENABLE_SAT_LIMPIEZA_CRON=false lo apaga).
    try {
      const { registerSatLimpiezaCron } = await import('./jobs/sat-limpieza-cron');
      registerSatLimpiezaCron();
    } catch (e: any) {
      logger.warn(`No se pudo registrar sat-limpieza-cron: ${e.message}`);
    }

    // Depreciación/amortización: al cambio de mes genera la póliza del mes que
    // cerró y actualiza la balanza (solo si ENABLE_DEPRECIACION_CRON=true)
    try {
      const { registerDepreciacionCron } = await import('./jobs/depreciacion-cron');
      registerDepreciacionCron();
    } catch (e: any) {
      logger.warn(`No se pudo registrar depreciacion-cron: ${e.message}`);
    }

    // INPC: baja la serie del INEGI a fin de mes/quincena (solo si
    // ENABLE_INPC_CRON=true y hay INEGI_TOKEN)
    try {
      const { registerInpcCron } = await import('./jobs/inpc-cron');
      registerInpcCron();
    } catch (e: any) {
      logger.warn(`No se pudo registrar inpc-cron: ${e.message}`);
    }

    // DOF: acuerdos de estimulo a combustibles y cuotas IEPS. Solo detecta y deja
    // PENDIENTE; aprobar es de Super Admin (solo si ENABLE_DOF_ESTIMULOS_CRON=true)
    try {
      const { registerDofEstimulosCron } = await import('./jobs/dof-estimulos-cron');
      registerDofEstimulosCron();
    } catch (e: any) {
      logger.warn(`No se pudo registrar dof-estimulos-cron: ${e.message}`);
    }

    // Cumplimiento (Opinión 32-D/CSF/IMSS/INFONAVIT): refresca las opiniones de
    // las empresas con config activa cuando vence su próxima ejecución
    // (solo si ENABLE_COMPLIANCE_CRON=true — usa las credenciales guardadas)
    try {
      const { registerComplianceCron } = await import('./jobs/compliance-cron');
      registerComplianceCron();
    } catch (e: any) {
      logger.warn(`No se pudo registrar compliance-cron: ${e.message}`);
    }

    // Buzón tributario: guarda comunicados, notificaciones y requerimientos para
    // que no se pierdan cuando el SAT los retira del portal, y borra lo de más
    // de dos años (solo si ENABLE_BUZON_CRON=true — usa la e.firma guardada)
    try {
      const { registerBuzonCron } = await import('./jobs/buzon-cron');
      registerBuzonCron();
    } catch (e: any) {
      logger.warn(`No se pudo registrar buzon-cron: ${e.message}`);
    }

    // Conector fiscal (SatGo): si SATGO_PORTAL_TOKEN está puesto y aún no hay API
    // key, se canjea el token del portal por la key permanente al arrancar (así
    // producción se configura solo, sin pegar nada en la UI).
    try {
      const { bootstrapDesdeEnv } = await import('./modules/satgo/satgo.service');
      const r = await bootstrapDesdeEnv();
      if (r === 'ok') logger.info('Conector fiscal: API key obtenida desde SATGO_PORTAL_TOKEN.');
      else if (r === 'error') logger.warn('Conector fiscal: no se pudo canjear SATGO_PORTAL_TOKEN (revisa el token/URL).');
    } catch (e: any) {
      logger.warn(`No se pudo auto-configurar el conector fiscal: ${e.message}`);
    }

    // Graceful shutdown
    const shutdown = async (signal: string) => {
      logger.info(`Received ${signal}, shutting down gracefully...`);

      server.close(async () => {
        try {
          await closeRedis();
          await closePool();
          logger.info('✅ Server shut down successfully');
          process.exit(0);
        } catch (error) {
          logger.error('Error during shutdown', {
            error: error instanceof Error ? error.message : 'Unknown error',
          });
          process.exit(1);
        }
      });

      // Force shutdown after 10 seconds
      setTimeout(() => {
        logger.error('⚠️ Forcing shutdown after 10 seconds...');
        process.exit(1);
      }, 10000);
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));

    // Unhandled promise rejection
    process.on('unhandledRejection', (reason, promise) => {
      logger.error('Unhandled Rejection at:', {
        promise: String(promise),
        reason: reason instanceof Error ? reason.message : String(reason),
      });
    });

    // Uncaught exception
    process.on('uncaughtException', (error) => {
      logger.error('Uncaught Exception:', {
        message: error.message,
        stack: error.stack,
      });
      process.exit(1);
    });
  } catch (error) {
    logger.error('Bootstrap failed', {
      error: error instanceof Error ? error.message : 'Unknown error',
      stack: error instanceof Error ? error.stack : undefined,
    });
    process.exit(1);
  }
}

// Run bootstrap
bootstrap();

export default bootstrap;
