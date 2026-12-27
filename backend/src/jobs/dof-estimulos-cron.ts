/**
 * dof-estimulos-cron — consulta el DOF una vez al dia buscando los acuerdos de
 * combustibles (estimulo semanal y cuotas IEPS anuales).
 *
 * Se programa cada 15 minutos y solo trabaja cuando toca segun la hora guardada
 * en fiscal_dof_config (Super Admin la cambia sin reiniciar el servicio). Revisa
 * hoy y los dias_atras anteriores: repetir es inofensivo (dof_codigo unico).
 *
 * NO APRUEBA NADA. Lo que encuentra queda PENDIENTE para Super Admin. Si la
 * fuente falla, queda en la bitacora de corridas y los datos anteriores no
 * cambian.
 *
 * Activacion: ENABLE_DOF_ESTIMULOS_CRON=true (apagado por omision: baja datos
 * de un servidor ajeno).
 */
import cron from 'node-cron';
import logger from '../middleware/logger';
import { banderaEncendida } from '../utils/env-flag';
import { query } from '../config/database';
import { correr, leerConfig } from '../modules/fiscal-dof/estimulos.service';

const ZONA = 'America/Mexico_City';
let trabajando = false;

/** ¿Ya toca? Despues de la hora configurada y sin corrida CRON hoy (hora de Mexico). */
export async function tocaHoy(): Promise<boolean> {
  const cfg = await leerConfig();
  if (!cfg.activo) return false;
  const r = await query<{ toca: boolean }>(`
    SELECT to_char(NOW() AT TIME ZONE '${ZONA}', 'HH24:MI') >= $1
       AND NOT EXISTS (SELECT 1 FROM fiscal_dof_corrida
                        WHERE origen = 'CRON'
                          AND (iniciada_at AT TIME ZONE '${ZONA}')::date = (NOW() AT TIME ZONE '${ZONA}')::date)
       AND NOT EXISTS (SELECT 1 FROM fiscal_dof_corrida
                        WHERE resultado = 'EN_CURSO' AND iniciada_at > NOW() - INTERVAL '2 hours') AS toca`, [cfg.hora]);
  return !!r.rows[0]?.toca;
}

export async function revisarDof(): Promise<void> {
  if (trabajando) return;
  trabajando = true;
  try {
    if (await tocaHoy()) await correr({ origen: 'CRON' });
  } catch (e: any) {
    logger.warn(`[dof-estimulos-cron] ${e?.message || e}`);
  } finally {
    trabajando = false;
  }
}

export function registerDofEstimulosCron(): void {
  if (!banderaEncendida(process.env.ENABLE_DOF_ESTIMULOS_CRON)) {
    logger.info('[dof-estimulos-cron] Deshabilitado (ENABLE_DOF_ESTIMULOS_CRON != true)');
    return;
  }
  cron.schedule('*/15 * * * *', () => {
    revisarDof().catch((e) => logger.error(`[dof-estimulos-cron] error no capturado: ${e.message}`));
  }, { timezone: ZONA });
  logger.info('[dof-estimulos-cron] Registrado: revisa cada 15 min si ya toca la consulta diaria (hora en Super Admin)');
}
