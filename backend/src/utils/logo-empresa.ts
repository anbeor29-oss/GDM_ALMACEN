/**
 * logo-empresa — el logotipo del CLIENTE para el membrete de sus reportes.
 *
 * La papelería de un despacho lleva SU logo arriba a la derecha, no el de quien
 * le vendió el sistema. Eso es lo que pidió el usuario y es lo que hacen los
 * reportes desde aquí: si la empresa subió su logo en «Datos de mi empresa»,
 * sale en la esquina de cada reporte —Excel y PDF— y GDM NEXO se va al pie.
 *
 * La empresa que NO tiene logo no ve un hueco ni un sustituto: simplemente no
 * hay membrete, y el pie de GDM NEXO queda igual que siempre.
 *
 * POR QUÉ ADEMÁS DE `getCompanyLogo`
 * El caché de `modules/cfdi/logo-cache` ya trae el binario optimizado (JPEG de
 * 300 px, comprimido una sola vez por empresa) y eso no se duplica aquí. Lo que
 * falta para un MEMBRETE son las MEDIDAS: para pegar una imagen a la orilla
 * derecha hay que saber cuánto mide de ancho, y para no deformarla, su
 * proporción. Eso es lo que agrega este archivo, con su propio caché por hash
 * para no volver a medir lo mismo en cada reporte.
 *
 * NO TUMBA UN REPORTE
 * Todo está envuelto: una empresa sin logo, un binario corrupto, sharp que no
 * puede leerlo… devuelve `null` y el reporte sale sin membrete. Nadie pierde
 * una balanza porque su logo esté mal guardado.
 */

import sharp from 'sharp';
import * as crypto from 'crypto';
import { getCompanyLogo } from '../modules/cfdi/logo-cache';
import logger from '../middleware/logger';

export interface LogoEmpresa {
  /** JPEG optimizado, listo para `doc.image()` o `wb.addImage()`. */
  buffer: Buffer;
  /** Ancho ÷ alto. Con esto se calcula el ancho a partir del alto que se quiera. */
  ratio: number;
}

/** Medidas ya calculadas, por hash del binario. */
const medidas = new Map<string, LogoEmpresa>();

/**
 * El logo de una empresa, medido y listo para dibujarse, o `null` si no tiene.
 *
 * El `companyId` vacío devuelve `null` sin ir a la base: los reportes que no
 * saben de qué empresa son —no debería haberlos— salen sin membrete en vez de
 * reventar.
 */
export async function logoDeEmpresa(companyId?: string | null): Promise<LogoEmpresa | null> {
  if (!companyId) return null;
  try {
    const buffer = await getCompanyLogo(companyId);
    if (!buffer || !buffer.length) return null;

    const sha1 = crypto.createHash('sha1').update(buffer).digest('hex');
    const hit = medidas.get(sha1);
    if (hit) return hit;

    const meta = await sharp(buffer).metadata();
    const w = Number(meta.width) || 0;
    const h = Number(meta.height) || 0;
    /* Sin medidas no hay forma de colocarlo sin deformarlo: mejor sin membrete
     * que con el logo del cliente estirado. */
    if (w <= 0 || h <= 0) return null;

    const medido: LogoEmpresa = { buffer, ratio: w / h };
    medidas.set(sha1, medido);
    return medido;
  } catch (e) {
    logger.warn(`logoDeEmpresa falló para ${companyId}: ${e instanceof Error ? e.message : 'desconocido'}`);
    return null;
  }
}
