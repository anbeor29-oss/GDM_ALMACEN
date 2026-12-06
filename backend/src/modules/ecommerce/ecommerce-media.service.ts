/**
 * ecommerce-media.service — FOTOS de producto (rebanada 6).
 *
 * La imagen se OPTIMIZA a JPEG (máx 900px, calidad 80) al subir y se guarda como
 * BYTEA en `ec_product_media` (persistente en Render, como el logo de la empresa).
 * El storefront la sirve por un endpoint público por id (UUID no adivinable).
 */
import sharp from 'sharp';
import { query } from '../../config/database';
import { ValidationError, NotFoundError } from '../../middleware/errorHandler';

const MAX_PX = 900;
const JPEG_Q = 80;
const MAX_IMG = 6; // tope de imágenes por producto

/* Miniatura para las rejillas (cockpit, tienda, catálogo web). La rejilla
 * muestra decenas de productos a la vez: servir ahí la foto de 900 px es bajar
 * varios megas para pintar cuadros de 95 px. Se guarda aparte, en la misma
 * fila, y la grande se reserva para el clic. */
const MINI_PX = 240;
const MINI_Q = 70;

/** La miniatura de un JPEG ya optimizado. Si falla, se devuelve null: una foto
 *  sin miniatura se sirve en grande, que es peor pero no rompe nada. */
async function miniatura(jpg: Buffer): Promise<Buffer | null> {
  try {
    return await sharp(jpg)
      .resize(MINI_PX, MINI_PX, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: MINI_Q, mozjpeg: true })
      .toBuffer();
  } catch { return null; }
}

async function assertProductoDeEmpresa(companyId: string, productId: string) {
  const r = await query(`SELECT 1 FROM products WHERE id=$1 AND company_id=$2 AND deleted_at IS NULL`, [productId, companyId]);
  if (!r.rows[0]) throw new NotFoundError('Producto no encontrado en esta empresa.');
}

/** Sube y optimiza una imagen para un producto. Devuelve el id. */
export async function subirImagen(companyId: string, productId: string, buffer: Buffer) {
  await assertProductoDeEmpresa(companyId, productId);
  if (!buffer || !buffer.length) throw new ValidationError('No llegó ningún archivo.');
  const cnt = await query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM ec_product_media WHERE product_id=$1`, [productId]);
  if (Number(cnt.rows[0].n) >= MAX_IMG) throw new ValidationError(`Máximo ${MAX_IMG} imágenes por producto.`);
  let jpg: Buffer;
  try {
    jpg = await sharp(buffer)
      .resize(MAX_PX, MAX_PX, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: JPEG_Q, mozjpeg: true })
      .toBuffer();
  } catch {
    throw new ValidationError('El archivo no es una imagen válida.');
  }
  const mini = await miniatura(jpg);
  const r = await query<{ id: string }>(
    `INSERT INTO ec_product_media (company_id, product_id, imagen, mini, content_type, orden)
     VALUES ($1,$2,$3,$4,'image/jpeg', COALESCE((SELECT MAX(orden)+1 FROM ec_product_media WHERE product_id=$2),0))
     RETURNING id`,
    [companyId, productId, jpg, mini]);
  return { id: r.rows[0].id };
}

/** Ids + orden de las imágenes de un producto (sin binario), para el cockpit. */
export async function listarImagenes(companyId: string, productId: string) {
  await assertProductoDeEmpresa(companyId, productId);
  const r = await query<any>(
    `SELECT id, orden FROM ec_product_media WHERE product_id=$1 ORDER BY orden, created_at`, [productId]);
  return r.rows;
}

/**
 * Las fotos de TODA la empresa, agrupadas por producto (sólo ids).
 *
 * Es para las pantallas que listan muchos productos a la vez: pedir las fotos
 * producto por producto serían 500 peticiones para pintar una tabla.
 */
export async function fotosDeEmpresa(companyId: string) {
  const r = await query<any>(
    `SELECT product_id, ARRAY_AGG(id ORDER BY orden, created_at) AS fotos
       FROM ec_product_media WHERE company_id = $1 GROUP BY product_id`, [companyId]);
  const porProducto: Record<string, string[]> = {};
  for (const f of r.rows) porProducto[f.product_id] = f.fotos;
  return porProducto;
}

export async function eliminarImagen(companyId: string, mediaId: string) {
  const r = await query(`DELETE FROM ec_product_media WHERE id=$1 AND company_id=$2 RETURNING id`, [mediaId, companyId]);
  if (!r.rows[0]) throw new NotFoundError('Imagen no encontrada.');
  return { id: mediaId };
}

/**
 * Público: la MINIATURA por id (para las rejillas).
 *
 * Las fotos que se subieron antes de que existiera la columna no la tienen, y
 * no se van a regenerar todas de golpe con un UPDATE sobre una tabla de
 * binarios: se genera la primera vez que alguien pide esa foto y se guarda. Si
 * la conversión falla, se devuelve la grande —se ve igual, pesa más—.
 */
export async function obtenerMini(mediaId: string): Promise<{ buffer: Buffer; contentType: string } | null> {
  const r = await query<{ mini: Buffer | null; imagen: Buffer }>(
    `SELECT mini, imagen FROM ec_product_media WHERE id=$1`, [mediaId]);
  const row = r.rows[0];
  if (!row || !row.imagen) return null;
  if (row.mini && row.mini.length) return { buffer: row.mini, contentType: 'image/jpeg' };
  const mini = await miniatura(row.imagen);
  if (!mini) return { buffer: row.imagen, contentType: 'image/jpeg' };
  await query(`UPDATE ec_product_media SET mini=$2 WHERE id=$1`, [mediaId, mini]);
  return { buffer: mini, contentType: 'image/jpeg' };
}

/** Público: bytes de la imagen por id (para <img src> del storefront). */
export async function obtenerImagen(mediaId: string): Promise<{ buffer: Buffer; contentType: string } | null> {
  const r = await query<{ imagen: Buffer; content_type: string }>(
    `SELECT imagen, content_type FROM ec_product_media WHERE id=$1`, [mediaId]);
  const row = r.rows[0];
  if (!row || !row.imagen) return null;
  return { buffer: row.imagen, contentType: row.content_type || 'image/jpeg' };
}
