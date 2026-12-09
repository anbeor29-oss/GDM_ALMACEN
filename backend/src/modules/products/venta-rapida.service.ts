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

/**
 * Las ventas rapidas de la empresa, para verlas y PONERLES CLAVE DESPUES.
 *
 * LO QUE AGREGA ADEMAS DE LA LISTA
 * Por cada producto dice si ya salio en una factura y si esa factura se timbro.
 * Ese dato cambia lo que se puede hacer:
 *   · nunca facturado  → ponerle la clave buena y ya, no hay rastro de la generica;
 *   · facturado sin timbrar → se corrige la factura antes de timbrarla;
 *   · YA TIMBRADO → el renglon del CFDI guarda SU PROPIA clave (invoice_items
 *     tiene clave_sat), asi que cambiar el producto NO arregla lo que ya se
 *     timbro. Lo unico que queda es que la siguiente salga bien, y la pantalla
 *     tiene que decirlo en vez de dar a entender que se compuso algo.
 *
 * Las pendientes van PRIMERO: son las que traen la clave generica 01010101, que
 * es la que el SAT mira con lupa.
 */
export async function listarVentasRapidas(
  companyId: string,
  limite = 100,
  soloPendientes = false,
) {
  const r = await query<any>(
    `SELECT p.id, p.sku, p.name, p.clave_sat, p.unit_code, p.tax_preset_id,
            p.base_price::float AS base_price, p.last_cost::float AS last_cost,
            p.created_at,
            (p.clave_sat = $3) AS pendiente,
            (SELECT COUNT(*)::int FROM invoice_items ii
               JOIN invoices i ON i.id = ii.invoice_id
              WHERE ii.product_id = p.id AND i.company_id = p.company_id) AS facturado,
            (SELECT COUNT(*)::int FROM invoice_items ii
               JOIN invoices i ON i.id = ii.invoice_id
              WHERE ii.product_id = p.id AND i.company_id = p.company_id
                AND i.cfdi_uuid IS NOT NULL) AS timbrado,
            (SELECT COUNT(*)::int FROM pos_sale_items psi
               JOIN pos_sales ps ON ps.id = psi.pos_sale_id
              WHERE psi.product_id = p.id AND ps.company_id = p.company_id) AS vendido_pos
       FROM products p
      WHERE p.company_id = $1 AND p.es_venta_rapida AND p.deleted_at IS NULL
        ${soloPendientes ? `AND p.clave_sat = $3` : ''}
      ORDER BY (p.clave_sat = $3) DESC, p.created_at DESC
      LIMIT $2`,
    [companyId, Math.min(500, Math.max(1, num(limite) || 100)), CLAVE_SAT_GENERICA]
  );
  return r.rows;
}

/**
 * LE PONE LA CLAVE DEL SAT a un producto que nacio en el mostrador.
 *
 * POR QUE HACE FALTA UNA FUNCION APARTE
 * `updateProduct` ya sabe cambiar clave_sat y unit_code, y los valida contra el
 * catalogo del SAT. Lo que NO tiene es el candado de gemelos: ese candado solo
 * existe en el ALTA (`createProduct`). Al cambiarle la clave generica por la de
 * verdad, el producto del mostrador puede volverse gemelo de uno del catalogo
 * —misma clave, mismo nombre—, que es exactamente el caso que el alta se niega
 * a crear: dos renglones del mismo articulo parten las existencias en dos y el
 * kardex deja de cuadrar sin que nadie entienda por que.
 *
 * Asi que aqui se revisa ANTES, y si hay gemelo no se corrige a medias: se dice
 * con que SKU esta y se para. Fusionar dos productos mueve existencias, costos
 * y el historial de ventas; eso no se hace de pasada en una pantalla de claves.
 *
 * LO QUE NO TOCA
 * El marcador `es_venta_rapida` se queda puesto. No es un pendiente, es
 * historia: dice que ese producto nacio en el mostrador y por eso no tiene
 * renglon de existencias. Lo que deja de estar pendiente es la CLAVE, y eso se
 * ve en la clave misma.
 *
 * Y NO ARREGLA LO YA TIMBRADO. El renglon del CFDI guarda su propia clave; si
 * la factura ya se timbro con 01010101, se queda asi. Esto compone de aqui en
 * adelante.
 */
export async function asignarClaveSat(
  companyId: string,
  productId: string,
  d: { claveSat: string; unidadSat?: string; nombre?: string },
  user?: { userId?: string; email?: string }
) {
  const claveSat = String(d?.claveSat || '').trim();
  if (!/^\d{8}$/.test(claveSat)) {
    throw new ValidationError('La clave del SAT va de ocho digitos. Buscala por nombre en el catalogo.');
  }
  if (claveSat === CLAVE_SAT_GENERICA) {
    throw new ValidationError(
      `${CLAVE_SAT_GENERICA} es justamente la clave que hay que cambiar: es la generica ` +
      `("No existe en el catalogo"). Busca la que describe lo que se vendio.`
    );
  }

  const act = await query<any>(
    `SELECT id, sku, name, clave_sat, es_venta_rapida
       FROM products
      WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL
      LIMIT 1`,
    [productId, companyId]
  );
  const p = act.rows[0];
  if (!p) throw new ValidationError('Ese producto no existe en esta empresa.');
  if (!p.es_venta_rapida) {
    throw new ValidationError(
      `${p.sku} no es una venta rapida: cambiale la clave en el catalogo de productos, ` +
      `donde se ve todo lo demas del producto.`
    );
  }

  const nombre = String(d?.nombre || '').trim() || String(p.name || '');
  if (nombre.length > 255) {
    throw new ValidationError('La descripcion no puede pasar de 255 caracteres');
  }

  /* El candado de gemelos: mismo criterio que usa el alta. */
  const gemelo = await query<{ sku: string; es_venta_rapida: boolean }>(
    `SELECT sku, es_venta_rapida
       FROM products
      WHERE company_id = $1 AND clave_sat = $2
        AND UPPER(REGEXP_REPLACE(TRIM(name), '\\s+', ' ', 'g')) = $3
        AND id <> $4 AND deleted_at IS NULL
      LIMIT 1`,
    [companyId, claveSat, normNombre(nombre), productId]
  );
  if (gemelo.rows[0]) {
    const g = gemelo.rows[0];
    throw new ValidationError(
      `Con esa clave y ese nombre ya existe ${g.sku}` +
      `${g.es_venta_rapida ? ' (otra venta rapida)' : ' en el catalogo'}. ` +
      `Dejar los dos partiria las existencias en dos. Cambiale el nombre a ${p.sku} si ` +
      `de verdad es otra cosa, o borra ${p.sku} y usa ${g.sku} de aqui en adelante.`
    );
  }

  /* `updateProduct` valida la clave y la unidad contra el catalogo del SAT. */
  const actualizado = await productsService.updateProduct(companyId, productId, {
    claveSat,
    unitCode: String(d?.unidadSat || '').trim().toUpperCase() || undefined,
    name: nombre !== p.name ? nombre : undefined,
  } as any);

  logger.info(
    `Venta rapida ${p.sku}: clave SAT ${p.clave_sat} -> ${claveSat}` +
    `${user?.email ? ` por ${user.email}` : ''}`
  );
  return { ...actualizado, es_venta_rapida: true, pendiente: false };
}
