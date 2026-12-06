/**
 * VENTA RAPIDA — vender algo que no esta en el catalogo, sin frenar la venta.
 *
 * EL CASO
 * Llega un cliente y pide algo que la casa consigue facil pero que nunca se dio
 * de alta. Hoy el mostrador tiene dos salidas malas: mandar al cliente a
 * esperar a que alguien capture el producto completo —clave SAT, unidad,
 * impuestos— o venderlo "como otro" y dejar el ticket diciendo una mentira.
 *
 * LO QUE HACE
 * Pide lo minimo que hace falta para vender y para saber si se gano: QUE es,
 * EN CUANTO se compro y EN CUANTO se vende, con su clave del SAT para poder
 * facturarlo. Con eso da de alta el producto de verdad —el mismo `createProduct`
 * de siempre, con sus validaciones del Anexo 20— y lo devuelve listo para
 * agregarlo al ticket o al renglon de la factura.
 *
 * POR QUE SE DA DE ALTA Y NO SE VENDE "EN EL AIRE"
 * Porque el ticket, la factura global, el kardex y la contabilidad apuntan a un
 * producto. Una venta sin producto es una venta que despues nadie puede
 * explicar. Y de pasada queda capturado: la segunda vez ya esta en el catalogo.
 *
 * POR QUE NO MUEVE EXISTENCIAS
 * Nace SIN renglon en `warehouse_stock`, y el punto de venta pregunta justo eso
 * para decidir si descuenta inventario (`pos.service`: "Solo los productos con
 * control de inventario descuentan stock"). Es lo correcto: esa mercancia no
 * entro por una compra capturada, asi que inventarle una entrada dejaria el
 * kardex cuadrado con un documento que no existe. El costo queda en `last_cost`
 * para el margen, y el dia que ese producto se compre con factura, la compra
 * lo ingresa como cualquier otro.
 */

import { query } from '../../config/database';
import { ValidationError } from '../../middleware/errorHandler';
import * as productsService from './products.service';
import logger from '../../middleware/logger';

/** La clave del Anexo 20 para lo que no tiene clave propia. */
export const CLAVE_SAT_GENERICA = '01010101';

/** Pieza. */
export const UNIDAD_GENERICA = 'H87';

const r2 = (n: any) => Math.round((Number(n) || 0) * 100) / 100;
const num = (v: any) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const normNombre = (s: string) => String(s || '').trim().toUpperCase().replace(/\s+/g, ' ');

export interface VentaRapidaInput {
  descripcion: string;
  claveSat?: string;
  unidadSat?: string;
  costo?: number;          // precio de compra
  precio: number;          // precio de venta
  taxPresetId?: string;
  barcode?: string;
}

/** El siguiente SKU de venta rapida: VR-1, VR-2, … por empresa. */
export async function siguienteSku(companyId: string): Promise<string> {
  const r = await query<{ max_n: number | null }>(
    `SELECT COALESCE(MAX(CAST(SUBSTRING(sku FROM '^VR-(\\d+)$') AS INTEGER)), 0) AS max_n
       FROM products
      WHERE company_id = $1 AND sku ~ '^VR-\\d+$' AND deleted_at IS NULL`,
    [companyId]
  );
  return `VR-${(r.rows[0]?.max_n ?? 0) + 1}`;
}

/**
 * Da de alta (o reusa) el producto de una venta rapida.
 *
 * SI YA EXISTE, NO SE DUPLICA. `createProduct` rechaza dos productos con la
 * misma clave SAT y el mismo nombre —y hace bien, porque un gemelo parte las
 * existencias en dos—. Aqui eso no puede acabar en un error en la cara del
 * cajero:
 *   · si el gemelo es otra venta rapida, se REUSA y se le actualizan los
 *     precios: es el mismo articulo que se volvio a conseguir, quiza mas caro;
 *   · si el gemelo es un producto del catalogo, se detiene y se dice con que
 *     SKU buscarlo. Cambiarle el precio al catalogo desde el mostrador seria
 *     mover la lista de precios de la casa sin que nadie lo pidiera.
 */
export async function crearVentaRapida(
  companyId: string,
  d: VentaRapidaInput,
  user?: { userId?: string; email?: string }
) {
  const descripcion = String(d?.descripcion || '').trim();
  if (!descripcion) throw new ValidationError('Escribe que se esta vendiendo');
  if (descripcion.length > 255) {
    throw new ValidationError('La descripcion no puede pasar de 255 caracteres');
  }

  const precio = r2(d?.precio);
  if (!(precio > 0)) throw new ValidationError('El precio de venta tiene que ser mayor a cero');
  const costo = r2(d?.costo);
  if (costo < 0) throw new ValidationError('El precio de compra no puede ser negativo');

  const claveSat = String(d?.claveSat || '').trim() || CLAVE_SAT_GENERICA;
  const unidadSat = String(d?.unidadSat || '').trim().toUpperCase() || UNIDAD_GENERICA;

  /* ¿Ya existe? Mismo criterio que usa el anti-duplicados del alta normal. */
  const ya = await query<any>(
    `SELECT id, sku, name, es_venta_rapida
       FROM products
      WHERE company_id = $1 AND clave_sat = $2
        AND UPPER(REGEXP_REPLACE(TRIM(name), '\\s+', ' ', 'g')) = $3
        AND deleted_at IS NULL
      LIMIT 1`,
    [companyId, claveSat, normNombre(descripcion)]
  );

  if (ya.rows[0]) {
    const p = ya.rows[0];
    if (!p.es_venta_rapida) {
      throw new ValidationError(
        `"${descripcion}" ya esta en el catalogo con el SKU ${p.sku}: buscalo por su clave ` +
        `en lugar de darlo de alta otra vez. Asi el precio de la casa no se mueve desde el mostrador.`
      );
    }
    const upd = await query<any>(
      `UPDATE products
          SET base_price = $3,
              last_cost  = CASE WHEN $4 > 0 THEN $4 ELSE last_cost END,
              is_active  = true,
              updated_at = NOW()
        WHERE id = $1 AND company_id = $2
        RETURNING *`,
      [p.id, companyId, precio, costo]
    );
    logger.info(`Venta rapida reusada: ${p.sku} (${descripcion})`);
    return { ...upd.rows[0], reusado: true };
  }

  const sku = await siguienteSku(companyId);
  const creado = await productsService.createProduct(companyId, {
    sku,
    name: descripcion,
    description: `Venta rapida capturada en el mostrador${user?.email ? ` por ${user.email}` : ''}`,
    claveSat,
    unitCode: unidadSat,
    basePrice: precio,
    lastCost: costo,
    taxPresetId: d?.taxPresetId || 'iva16',
    taxType: 'IVA',
    taxRate: 0.16,
    barcode: d?.barcode ? String(d.barcode).trim() : undefined,
  } as any);

  await query(
    `UPDATE products SET es_venta_rapida = true WHERE id = $1 AND company_id = $2`,
    [creado.id, companyId]
  );

  logger.info(`Venta rapida dada de alta: ${sku} (${descripcion}) $${precio}`);
  return { ...creado, es_venta_rapida: true, reusado: false };
}

/** Las ventas rapidas de la empresa, para verlas y ponerles clave despues. */
export async function listarVentasRapidas(companyId: string, limite = 100) {
  const r = await query<any>(
    `SELECT id, sku, name, clave_sat, unit_code,
            base_price::float AS base_price, last_cost::float AS last_cost,
            created_at
       FROM products
      WHERE company_id = $1 AND es_venta_rapida AND deleted_at IS NULL
      ORDER BY created_at DESC
      LIMIT $2`,
    [companyId, Math.min(500, Math.max(1, num(limite) || 100))]
  );
  return r.rows;
}
