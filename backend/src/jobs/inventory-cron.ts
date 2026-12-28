/**
 * inventory-cron — snapshot mensual del valor del inventario.
 *
 * Cron: 00:30 del día 1 de cada mes (después del cierre de billing 00:15).
 * Congela la valuación de TODAS las empresas activas en
 * inventory_value_snapshots (consolidado + por almacén).
 *
 * Idempotente: repetir el snapshot del mismo mes solo lo actualiza
 * (ON CONFLICT en company+warehouse+mes), así que un doble disparo es inocuo.
 *
 * Activación: ENABLE_INVENTORY_CRON=true (mismo patrón que billing-cron).
 */

import cron from 'node-cron';
import logger from '../middleware/logger';
import { banderaEncendida } from '../utils/env-flag';
import { takeSnapshotAllCompanies } from '../modules/inventory/inventory-reports.service';
import { runReorderCheckAllCompanies } from '../modules/purchasing/purchasing.service';

export function registerInventoryCron(): void {
  if (!banderaEncendida(process.env.ENABLE_INVENTORY_CRON)) {
    logger.info('[inventory-cron] Deshabilitado (ENABLE_INVENTORY_CRON != true)');
    return;
  }

  // '30 0 1 * *' → minuto 30, hora 0, día 1 de cada mes
  cron.schedule('30 0 1 * *', () => {
    takeSnapshotAllCompanies().catch((e) =>
      logger.error(`[inventory-cron] snapshot mensual falló: ${e.message}`)
    );
  }, { timezone: 'America/Mexico_City' });

  // '0 7 * * *' → diario 07:00 (hora servidor): análisis de mínimos y
  // proyección a 15 días → órdenes de cotización AUTO + alerta email (§2).
  // Idempotente: productos con orden abierta no se vuelven a proponer.
  cron.schedule('0 7 * * *', () => {
    runReorderCheckAllCompanies().catch((e) =>
      logger.error(`[inventory-cron] análisis de reorden falló: ${e.message}`)
    );
  }, { timezone: 'America/Mexico_City' });

  // '55 23 * * *' → diario 23:55: cierre POS — factura global al público en
  // general con las ventas OPEN del día (conclusión de ALMACEN.MD), y antes
  // la de lo que quedó abierto de ayer, si algo se cobró después de las 23:55.
  // Idempotente: las ventas quedan IN_GLOBAL y no se re-facturan.
  cron.schedule('55 23 * * *', () => {
    import('../modules/pos/pos.service')
      .then((m) => m.closeDayAllCompanies())
      .catch((e) =>
        logger.error(`[inventory-cron] cierre POS global falló: ${e.message}`)
      );
  }, { timezone: 'America/Mexico_City' });

  logger.info(
    '[inventory-cron] Registrado: snapshot de valuación (día 1 00:30) · ' +
    'análisis de reorden (diario 07:00) · factura global POS (diario 23:55)'
  );
}
