/**
 * buzon-cron — REPASO SEMANAL DEL BUZÓN (lunes 06:00 CDMX).
 *
 * Pregunta al SAT por el buzón de cada empresa con e.firma vigente, guarda lo
 * que traiga y borra lo que pasó de dos años.
 *
 * POR QUÉ HACE FALTA UN REPASO, habiendo botón de «Actualizar»:
 *
 * el SAT retira del portal lo que pasa de unos meses. Un requerimiento que llegó
 * en marzo y que nadie abrió puede no estar ya en noviembre. Mientras esto se
 * consultaba en vivo, para perder un acto bastaba con no entrar a esa empresa a
 * tiempo —y a las empresas sin movimiento no entra nadie—. Con el repaso, lo que
 * el SAT publique se queda guardado aunque nadie abra la pantalla.
 *
 * **Las 06:00 del lunes, media hora después del barrido de cumplimiento**, para
 * no pedirle al proveedor dos cosas a la vez con la misma e.firma.
 *
 * Se enciende con ENABLE_BUZON_CRON=true: usa las credenciales guardadas, así
 * que en dev y en réplicas queda apagado a propósito. Si el archivo no se
 * actualiza solo, lo primero que hay que mirar es si esa variable está puesta
 * en Render.
 */
import cron from 'node-cron';
import logger from '../middleware/logger';
import { banderaEncendida } from '../utils/env-flag';
import { query } from '../config/database';
import { OPERATIVA } from '../modules/admin/empresa-pausa.service';
import { sincronizar, bajarPendientes } from '../modules/satgo/buzon-sync.service';
import { purgarAntiguos, RETENCION_MESES } from '../modules/satgo/buzon-archivo.service';

/**
 * Las empresas a las que se les puede preguntar: activas y con e.firma que
 * todavía sirve. Sin e.firma vigente la llamada falla de todas formas, y
 * hacerla igual sólo gasta tiempo y llena el registro de errores que no lo son.
 */
async function empresasConFirma(): Promise<Array<{ id: string; rfc: string }>> {
  return (await query<any>(
    `SELECT DISTINCT c.id, c.rfc
       FROM companies c
       JOIN sat_credenciales s ON s.company_id = c.id
      WHERE c.is_active
        AND ${OPERATIVA('c')}
        AND s.estado = 'ACTIVA'
        AND s.vigencia_hasta > NOW()
      ORDER BY c.rfc`)).rows;
}

/** El repaso completo. Exportada para poder correrla a mano. */
export async function correrRepaso(): Promise<{
  empresas: number; nuevos: number; purgados: number; documentos: number;
}> {
  const empresas = await empresasConFirma();
  let nuevos = 0, documentos = 0;

  if (empresas.length) {
    logger.info(`[buzon-cron] repaso semanal: ${empresas.length} empresa(s) con e.firma vigente…`);
  }

  for (const e of empresas) {
    try {
      const r = await sincronizar(e.id);
      nuevos += r.nuevos;
      if (r.nuevos) {
        logger.info(`[buzon-cron] ${e.rfc}: ${r.nuevos} nuevo(s), ${r.actualizados} ya estaban.`);
      }

      /* SEGUNDA PASADA: el contenido.
       *
       * `sincronizar` trae los titulos; esto baja los PDF de lo que obliga
       * —requerimientos y notificaciones— y los guarda. Va DESPUES y aparte
       * porque es lento: el portal entrega el lote de cada pagina entero, asi
       * que se hace con tope y lo que no entre hoy entra el lunes que viene.
       *
       * Su error se atrapa por separado a proposito: que no se pueda bajar un
       * PDF no puede tirar el repaso de los titulos, que es lo que avisa de que
       * hay un requerimiento esperando. */
      try {
        const d = await bajarPendientes(e.id);
        documentos += d.bajados;
        if (d.intentados) {
          logger.info(
            `[buzon-cron] ${e.rfc}: ${d.bajados} documento(s) bajado(s), ` +
            `${d.sinDocumento} sin PDF, ${d.pendientes} pendiente(s).`);
        }
        for (const aviso of d.avisos) logger.warn(`[buzon-cron] ${e.rfc}: ${aviso}`);
      } catch (err) {
        logger.error(`[buzon-cron] ${e.rfc}: documentos: ${(err as Error).message}`);
      }
    } catch (err) {
      /* Un error con una empresa no puede parar el repaso de las demás: son
       * llamadas independientes y la que falla hoy suele funcionar mañana. */
      logger.error(`[buzon-cron] ${e.rfc}: ${(err as Error).message}`);
    }
  }

  /* La purga general va al final y una sola vez. `sincronizar` ya purga la
   * empresa que acaba de repasar; esto alcanza también a las que ya no tienen
   * e.firma vigente y por eso no se repasaron: su buzón viejo tampoco se queda
   * para siempre. */
  const purgados = await purgarAntiguos({ meses: RETENCION_MESES });
  if (purgados) logger.info(`[buzon-cron] purgados ${purgados} registro(s) de más de ${RETENCION_MESES} meses.`);

  return { empresas: empresas.length, nuevos, purgados, documentos };
}

export function registerBuzonCron(): void {
  if (!banderaEncendida(process.env.ENABLE_BUZON_CRON)) {
    logger.info('[buzon-cron] Deshabilitado (ENABLE_BUZON_CRON != true)');
    return;
  }
  // Lunes 06:00 CDMX, media hora después del barrido de cumplimiento, para no
  // pedirle dos cosas a la vez al proveedor con la misma e.firma.
  cron.schedule('0 6 * * 1', () => {
    correrRepaso().catch((e) => logger.error(`[buzon-cron] error: ${e.message}`));
  }, { timezone: 'America/Mexico_City' });
  logger.info('[buzon-cron] Registrado: repaso SEMANAL del buzon (lunes 06:00 CDMX).');
}
