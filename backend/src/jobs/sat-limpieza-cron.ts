/**
 * sat-limpieza-cron — el mantenimiento diario de las 06:30 (hora de México).
 *
 * Hace dos cosas, independientes entre sí:
 *
 * 1. VACÍA las solicitudes de descarga del SAT que ya NO aportan valor: las
 *    TERMINADAS, CANCELADAS y las que quedaron CON ERRORES. Es el mismo botón
 *    «Limpiar» que el usuario tiene en la consola de Descarga (XML del SAT),
 *    pero para TODAS las empresas y automático. Sólo BORRA registros de control
 *    (`sat_trabajos`); los XML que alcanzaron a bajar están en `cfdi_recibidos` y
 *    se CONSERVAN (el ON DELETE CASCADE deja su paquete_id en NULL). Un periodo
 *    que quedó con error se puede volver a pedir por sus fechas.
 *
 * 2. REPASA el tipo de cambio del día. El reloj propio (`exchange-rate-cron`)
 *    ya actualiza a las 05:30; esto es la segunda oportunidad una hora después,
 *    por si esa corrida se perdió (el servicio reiniciando, Banxico sin
 *    responder). No consulta Banxico si ya hay valor que rija hoy, y el tipo de
 *    cambio es uno para toda la instalación: con una corrida, todos los usuarios
 *    quedan con el mismo dato del día.
 *
 * VIENE ENCENDIDO POR OMISIÓN (como la auditoría), porque no firma nada, no
 * mueve dinero ni inventario: limpia la BD y lee una serie pública de Banxico.
 * Para apagarlo: ENABLE_SAT_LIMPIEZA_CRON=false.
 */
import cron from 'node-cron';
import logger from '../middleware/logger';
import { banderaApagada } from '../utils/env-flag';
import { limpiarTrabajosTerminadosTodas } from '../modules/sat-descarga/descarga.service';
import { asegurarTiposDeCambioDelDia } from '../modules/exchange-rates/exchange-rate.service';

/**
 * Paso 2 del mantenimiento. Va en su propio try/catch porque las dos tareas no
 * se deben nada: que Banxico no responda no puede dejar la BD sin limpiar, ni
 * al revés.
 */
async function repasarTiposDeCambio(): Promise<void> {
  try {
    const r = await asegurarTiposDeCambioDelDia('CRON');
    if (r.omitido) {
      logger.warn(`[sat-limpieza-cron] tipos de cambio: ${r.omitido}`);
      return;
    }
    const partes: string[] = [];
    if (r.actualizadas.length) {
      partes.push(`actualizadas ${r.actualizadas.map((t) => `${t.moneda} ${t.valor}`).join(', ')}`);
    }
    if (r.alDia.length) partes.push(`ya al día ${r.alDia.join(', ')}`);
    if (r.fallidas.length) {
      partes.push(`sin dato ${r.fallidas.map((f) => `${f.moneda} (${f.error})`).join(', ')}`);
    }
    logger.info(`[sat-limpieza-cron] tipos de cambio: ${partes.join(' · ') || 'nada por hacer'}`);
  } catch (e: any) {
    logger.error(`[sat-limpieza-cron] tipos de cambio falló: ${e?.message || e}`);
  }
}

export function registerSatLimpiezaCron(): void {
  if (banderaApagada(process.env.ENABLE_SAT_LIMPIEZA_CRON)) {
    logger.info('[sat-limpieza-cron] Apagado a propósito (ENABLE_SAT_LIMPIEZA_CRON=false)');
    return;
  }

  // '30 6 * * *' → todos los días 06:30 (America/Mexico_City)
  cron.schedule('30 6 * * *', () => {
    limpiarTrabajosTerminadosTodas()
      .then((r) => logger.info(`[sat-limpieza-cron] corrida terminada: ${r.trabajos} trabajo(s) borrados`))
      .catch((e) => logger.error(`[sat-limpieza-cron] falló: ${e.message}`))
      .finally(() => { void repasarTiposDeCambio(); });
  }, { timezone: 'America/Mexico_City' });

  logger.info('[sat-limpieza-cron] Registrado: mantenimiento diario 06:30 (America/Mexico_City) — limpia solicitudes TERMINADO/CANCELADO/CON_ERRORES y repasa el tipo de cambio del día');
}
