/**
 * Punto de venta — CAMBIOS Y DEVOLUCIONES de mostrador.
 *
 * LO QUE DECIDE EL CAMINO NO ES LA FECHA, ES EL COMPROBANTE
 *
 * La regla de la casa es «el mismo día no hay que cambiar nada; de dos o tres
 * días atrás va con nota de crédito», y la razón de fondo es el CFDI: el
 * ticket de mostrador no es comprobante fiscal, entra a la FACTURA GLOBAL del
 * día cuando se cierra la caja (23:55). Entonces:
 *
 *   · Ticket SIN factura todavía  → `DIRECTO`. Se cambia la mercancía, se
 *     corrige el ticket y el inventario, y no se emite nada. Es el caso del
 *     mismo día, antes del cierre.
 *   · Ticket YA facturado (global del día o su propia factura) → `NOTA_CREDITO`.
 *     Hay un CFDI que dice que se vendió eso; deshacerlo pide una nota de
 *     crédito tipo 03 «devolución de mercancía». Es el caso de días pasados.
 *
 * Se mira el comprobante y no el calendario porque el calendario miente en los
 * dos sentidos: un ticket de hace tres días cuya caja nunca se cerró no tiene
 * CFDI que acreditar (y una NC sobre una factura inexistente es imposible), y
 * un ticket de hoy que el cliente pidió facturado a su nombre SÍ tiene CFDI
 * desde el primer minuto. La pantalla muestra cuál de los dos toca ANTES de
 * que el cajero haga nada, para que no se entere a medio movimiento.
 *
 * Y UNA VEZ EMITIDA LA NOTA, EL CLIENTE ESCOGE
 *
 * Se lleva el dinero (DEVOLUCION) o se lleva otro producto (CAMBIO). Lo
 * segundo se cobra en un ticket NUEVO —que entra a la global de hoy, como
 * cualquier venta— y queda LIGADO a la nota de crédito en `pos_returns`: el
 * ticket viejo, la nota y el ticket nuevo dejan de ser tres cosas sueltas.
 *
 * LA MERCANCÍA VUELVE AL MISMO ALMACÉN de donde salió, igual que en la
 * cancelación de una venta. No se inventa un «almacén de devoluciones»: eso es
 * una decisión de operación del cliente, no algo que el programa deba suponer.
 */

import { PoolClient } from 'pg';
import { query, transaction, transactionQuery } from '../../config/database';
import { ValidationError, NotFoundError, ConflictError } from '../../middleware/errorHandler';
import logger from '../../middleware/logger';
import { applyMovementTx } from '../inventory/inventory.service';
import * as creditNotes from '../credit-notes/credit-notes.service';
import { createSale, todayMx } from './pos.service';
import { enElDiaMx, enMexicoSinZona, fechaMx } from '../../utils/fecha-mx';

const IVA_RATE = 0.16;
/** c_TipoRelacion 03 — devolución de mercancía sobre facturas previas. */
const TIPO_RELACION_DEVOLUCION = '03';

export interface LineaCambio {
  productId: string;
  quantity: number;
  /** Sólo para lo que SALE: si no viene, el precio de lista del producto. */
  unitPrice?: number;
}

export interface CambioInput {
  /** Lo que regresa el cliente. Siempre contra las partidas del ticket. */
  devuelve: LineaCambio[];
  /** Lo que se lleva. Vacío = quiere su dinero. */
  entrega?: LineaCambio[];
  motivo?: string;
}

type Via = 'DIRECTO' | 'NOTA_CREDITO';

const centavos = (n: number) => Math.round(n * 100) / 100;

/* ─────────────────────  LECTURA: EL TICKET Y SU ESTADO  ───────────────────── */

async function leerVenta(client: PoolClient | null, companyId: string, saleId: string, bloquear = false) {
  const sql = `SELECT s.id, s.folio, s.status, s.payment_form, s.subtotal, s.tax, s.total,
                      TO_CHAR(${enMexicoSinZona('s.sold_at')}, 'YYYY-MM-DD HH24:MI') AS sold_at,
                      s.warehouse_id, s.invoice_id, s.global_invoice_id, s.user_email,
                      w.code AS warehouse_code,
                      f.id    AS factura_id,   f.serie AS factura_serie,
                      f.folio AS factura_folio, f.cfdi_uuid AS factura_uuid,
                      f.customer_id AS factura_customer_id
                 FROM pos_sales s
                 JOIN warehouses w ON w.id = s.warehouse_id
                 LEFT JOIN invoices f ON f.id = COALESCE(s.invoice_id, s.global_invoice_id)
                                     AND f.deleted_at IS NULL
                WHERE s.id = $1 AND s.company_id = $2
                ${bloquear ? 'FOR NO KEY UPDATE OF s' : ''}`;
  const r = client
    ? await transactionQuery<any>(client, sql, [saleId, companyId])
    : await query<any>(sql, [saleId, companyId]);
  if (r.rows.length === 0) throw new NotFoundError('Esa venta no existe en esta empresa');
  return r.rows[0];
}

/** Por dónde tiene que ir el movimiento de ese ticket. */
export function viaDeVenta(venta: any): Via {
  return venta.invoice_id || venta.global_invoice_id ? 'NOTA_CREDITO' : 'DIRECTO';
}

/**
 * El camino de una venta leyendo sólo lo indispensable. La ruta lo necesita
 * ANTES de dejar pasar la petición: el cambio directo lo hace el cajero, el que
 * emite nota de crédito pide gerente, y eso se decide por el estado real de la
 * venta y no por lo que mande la pantalla.
 */
export async function viaDeVentaPorId(companyId: string, saleId: string): Promise<Via> {
  const r = await query<any>(
    `SELECT invoice_id, global_invoice_id FROM pos_sales WHERE id = $1 AND company_id = $2`,
    [saleId, companyId]
  );
  if (r.rows.length === 0) throw new NotFoundError('Esa venta no existe en esta empresa');
  return viaDeVenta(r.rows[0]);
}

/**
 * Las partidas del ticket AGRUPADAS POR PRODUCTO, con lo ya devuelto.
 *
 * Se agrupa porque la devolución es por producto, no por renglón: el carrito
 * de la pantalla ya junta el mismo producto en una línea, pero un ticket
 * armado por otro camino puede traerlo dos veces y entonces «cuánto puede
 * regresar» es la suma. El precio efectivo sale de importe/cantidad y no de
 * `unit_price`: si el mismo producto se cobró a dos precios, lo que se le
 * devuelve al cliente es lo que pagó.
 *
 * CUIDADO CON RESTAR DOS VECES LO MISMO
 * Sólo lo devuelto POR NOTA DE CRÉDITO baja el tope, porque esos cambios
 * dejan el ticket intacto a propósito: el ticket ya está dentro de un CFDI y
 * ahí sigue diciendo lo que decía. El cambio DIRECTO, en cambio, reescribe el
 * ticket —le quita el renglón que regresó—, así que la resta ya está hecha en
 * `cantidad`. Restarla otra vez dejaba el tope en cero y el cajero no podía
 * cambiar la segunda pieza de un ticket de dos. Se separan las dos columnas en
 * lugar de sumarlas para que la pantalla pueda enseñar las dos cosas: lo que
 * aún se puede regresar, y lo que ya se cambió antes.
 */
async function partidasDelTicket(client: PoolClient | null, saleId: string) {
  const sql = `
    WITH vendido AS (
      SELECT i.product_id,
             SUM(i.quantity) AS cantidad,
             SUM(COALESCE(NULLIF(i.line_total, 0), i.quantity * i.unit_price)) AS importe
        FROM pos_sale_items i
       WHERE i.pos_sale_id = $1
       GROUP BY i.product_id
    ), devuelto AS (
      SELECT ri.product_id,
             SUM(CASE WHEN r.via = 'NOTA_CREDITO' THEN ri.quantity ELSE 0 END) AS con_nota,
             SUM(CASE WHEN r.via = 'DIRECTO'      THEN ri.quantity ELSE 0 END) AS directa
        FROM pos_return_items ri
        JOIN pos_returns r ON r.id = ri.pos_return_id
       WHERE r.pos_sale_id = $1 AND ri.direccion = 'ENTRA'
       GROUP BY ri.product_id
    )
    SELECT v.product_id, p.sku, p.name, p.barcode,
           v.cantidad::float8                        AS cantidad,
           v.importe::float8                         AS importe,
           COALESCE(d.con_nota, 0)::float8           AS devuelta,
           COALESCE(d.directa, 0)::float8            AS devuelta_directa,
           (v.importe / NULLIF(v.cantidad, 0))::float8 AS unit_price
      FROM vendido v
      JOIN products p ON p.id = v.product_id
      LEFT JOIN devuelto d ON d.product_id = v.product_id
     ORDER BY p.name`;
  const r = client
    ? await transactionQuery<any>(client, sql, [saleId])
    : await query<any>(sql, [saleId]);
  return r.rows;
}

/**
 * Todo lo que la pantalla necesita para plantear un cambio: el ticket, sus
 * partidas con lo que aún puede regresar, por dónde va a ir el movimiento y
 * por qué. El «por qué» viaja como texto a propósito: el cajero tiene que
 * poder leer en pantalla la razón, no deducirla de un color.
 */
export async function estadoDeVenta(companyId: string, saleId: string) {
  const venta = await leerVenta(null, companyId, saleId);
  const partidas = await partidasDelTicket(null, saleId);
  const via = viaDeVenta(venta);
  const esDeHoy = venta.sold_at.slice(0, 10) === todayMx();

  let aviso: string;
  if (venta.status === 'CANCELLED') {
    aviso = 'Esta venta está cancelada: la mercancía ya regresó al inventario.';
  } else if (via === 'DIRECTO') {
    aviso = esDeHoy
      ? 'Venta de hoy sin facturar: el cambio se hace directo, no se emite ningún comprobante.'
      : `Venta del ${fechaMx(venta.sold_at)} cuyo día no se ha cerrado: todavía no está en ` +
        'ninguna factura, así que el cambio se hace directo.';
  } else if (!venta.factura_uuid) {
    aviso = `Esta venta quedó en la factura ${venta.factura_serie || ''}${venta.factura_folio}, ` +
      'que NO está timbrada. Hasta que se timbre no se puede emitir la nota de crédito: ' +
      'revisa el timbrado en Facturas.';
  } else {
    aviso = `Esta venta ya está en la factura ${venta.factura_serie || ''}${venta.factura_folio} ` +
      '(timbrada): la devolución se hace con NOTA DE CRÉDITO, y si se lleva otro producto se ' +
      'cobra un ticket nuevo ligado a esa nota.';
  }

  const movimientos = await listarMovimientosDeVenta(companyId, saleId);

  return {
    venta: {
      id: venta.id, folio: venta.folio, status: venta.status, total: Number(venta.total),
      soldAt: venta.sold_at, paymentForm: venta.payment_form,
      warehouseId: venta.warehouse_id, warehouseCode: venta.warehouse_code,
      usuario: venta.user_email,
      facturaId: venta.factura_id, facturaFolio: venta.factura_folio,
      facturaSerie: venta.factura_serie, facturaUuid: venta.factura_uuid,
    },
    via,
    puedeCambiar: venta.status !== 'CANCELLED' && (via === 'DIRECTO' || !!venta.factura_uuid),
    esDeHoy,
    aviso,
    partidas: partidas.map((p: any) => ({
      productId: p.product_id, sku: p.sku, name: p.name, barcode: p.barcode,
      cantidad: Number(p.cantidad),
      devuelta: Number(p.devuelta),                       // acreditada con nota
      devueltaDirecta: Number(p.devuelta_directa),        // ya salió del ticket
      disponible: centavos(Number(p.cantidad) - Number(p.devuelta)),
      unitPrice: centavos(Number(p.unit_price || 0)),
      importe: centavos(Number(p.importe || 0)),
    })),
    movimientos,
  };
}

/* ─────────────────────  VALIDACIÓN COMÚN  ───────────────────── */

interface Resuelto {
  productId: string; sku: string; name: string;
  quantity: number; unitPrice: number; lineTotal: number;
}

/** Lo que regresa: tiene que estar en el ticket y no exceder lo no devuelto. */
function resolverDevolucion(partidas: any[], lineas: LineaCambio[]): Resuelto[] {
  if (!Array.isArray(lineas) || lineas.length === 0) {
    throw new ValidationError('Marca al menos un producto que regrese el cliente');
  }
  const out: Resuelto[] = [];
  const pedidoPorProducto = new Map<string, number>();
  for (const l of lineas) {
    const qty = Number(l.quantity);
    if (!l.productId || !qty || qty <= 0) {
      throw new ValidationError('Cada renglón que regresa necesita producto y cantidad mayor a cero');
    }
    const p = partidas.find((x: any) => x.product_id === l.productId);
    if (!p) {
      throw new ValidationError(
        'Ese producto no está en el ticket, así que no se puede devolver con él. ' +
        'Verifica que sea la venta correcta.'
      );
    }
    const yaPedido = pedidoPorProducto.get(l.productId) || 0;
    const disponible = Number(p.cantidad) - Number(p.devuelta) - yaPedido;
    if (qty > disponible + 0.000001) {
      throw new ValidationError(
        `De ${p.sku} ${p.name} el ticket trae ${Number(p.cantidad)}` +
        (Number(p.devuelta) > 0 ? ` y ya se acreditaron ${Number(p.devuelta)} con nota de crédito` : '') +
        `: puedes regresar hasta ${centavos(disponible)}.`
      );
    }
    pedidoPorProducto.set(l.productId, yaPedido + qty);
    const unitPrice = centavos(Number(p.unit_price || 0));
    out.push({
      productId: l.productId, sku: p.sku, name: p.name,
      quantity: qty, unitPrice, lineTotal: centavos(unitPrice * qty),
    });
  }
  return out;
}

/** Lo que se lleva: producto vivo de la empresa, con su precio. */
async function resolverEntrega(
  client: PoolClient, companyId: string, lineas: LineaCambio[]
): Promise<Resuelto[]> {
  const out: Resuelto[] = [];
  for (const l of lineas || []) {
    const qty = Number(l.quantity);
    if (!l.productId || !qty || qty <= 0) {
      throw new ValidationError('Cada renglón que se lleva necesita producto y cantidad mayor a cero');
    }
    const r = await transactionQuery<any>(
      client,
      `SELECT id, sku, name, base_price FROM products
        WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL AND is_active = true`,
      [l.productId, companyId]
    );
    if (r.rows.length === 0) throw new NotFoundError(`Producto ${l.productId} no encontrado`);
    const p = r.rows[0];
    const unitPrice = l.unitPrice != null ? Number(l.unitPrice) : Number(p.base_price || 0);
    if (unitPrice < 0) throw new ValidationError(`Precio inválido en ${p.sku}`);
    out.push({
      productId: p.id, sku: p.sku, name: p.name,
      quantity: qty, unitPrice: centavos(unitPrice), lineTotal: centavos(unitPrice * qty),
    });
  }
  return out;
}

async function folioDeMovimiento(client: PoolClient, companyId: string): Promise<number> {
  const r = await transactionQuery<{ next: number }>(
    client,
    `SELECT COALESCE(MAX(folio), 0) + 1 AS next FROM pos_returns WHERE company_id = $1`,
    [companyId]
  );
  return Number(r.rows[0].next);
}

/** La mercancía que regresa, de vuelta al almacén de donde salió. */
async function meterMercancia(
  client: PoolClient, companyId: string, warehouseId: string,
  returnId: string, folio: number, lineas: Resuelto[],
  user: { userId?: string; email?: string }
) {
  for (const l of lineas) {
    await transactionQuery(
      client,
      `INSERT INTO pos_return_items
         (pos_return_id, direccion, product_id, quantity, unit_price, line_total)
       VALUES ($1, 'ENTRA', $2, $3, $4, $5)`,
      [returnId, l.productId, l.quantity, l.unitPrice, l.lineTotal]
    );
    await applyMovementTx(client, {
      companyId,
      productId: l.productId,
      movementType: 'CUSTOMER_RETURN',
      quantity: l.quantity,
      warehouseToId: warehouseId,
      referenceType: 'pos_return',
      referenceId: returnId,
      reason: `Devolución de mostrador #${folio}`,
      userId: user.userId,
      userEmail: user.email,
    });
  }
}

/* ─────────────────────  CAMINO 1: CAMBIO DIRECTO  ───────────────────── */

/**
 * El ticket todavía no está en ningún CFDI: se corrige el ticket mismo.
 *
 * El ticket se MODIFICA en lugar de dejarse como estaba porque es lo que luego
 * entra a la factura global del día: si el cliente cambió una blusa de $300
 * por una de $450, la global tiene que decir $450. Cuando los precios son
 * iguales —el caso normal, el mismo artículo en otro color— el total no se
 * mueve y lo único que cambia es la existencia de cada uno, que es
 * exactamente el problema que esto resuelve.
 */
export async function cambioDirecto(
  companyId: string, saleId: string, input: CambioInput,
  user: { userId?: string; email?: string }
) {
  return transaction(async (client) => {
    const venta = await leerVenta(client, companyId, saleId, true);
    if (venta.status === 'CANCELLED') {
      throw new ConflictError('Esa venta está cancelada: su mercancía ya regresó al inventario.');
    }
    if (viaDeVenta(venta) !== 'DIRECTO') {
      throw new ConflictError(
        `La venta #${venta.folio} ya está en la factura ${venta.factura_serie || ''}${venta.factura_folio}: ` +
        'el cambio directo ya no procede, va con nota de crédito.'
      );
    }

    const partidas = await partidasDelTicket(client, saleId);
    const entran = resolverDevolucion(partidas, input.devuelve);
    const salen = await resolverEntrega(client, companyId, input.entrega || []);

    const warehouseId = venta.warehouse_id;
    const folio = await folioDeMovimiento(client, companyId);
    const devuelto = centavos(entran.reduce((a, l) => a + l.lineTotal, 0));
    const entregado = centavos(salen.reduce((a, l) => a + l.lineTotal, 0));

    const retR = await transactionQuery<any>(
      client,
      `INSERT INTO pos_returns
         (company_id, folio, tipo, via, pos_sale_id, warehouse_id,
          importe_devuelto, importe_entregado, diferencia, motivo, user_id, user_email)
       VALUES ($1, $2, $3, 'DIRECTO', $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING id, folio`,
      [companyId, folio, salen.length > 0 ? 'CAMBIO' : 'DEVOLUCION', saleId, warehouseId,
       devuelto, entregado, centavos(entregado - devuelto),
       input.motivo || null, user.userId || null, user.email || null]
    );
    const mov = retR.rows[0];

    /* 1) Lo que regresa: al inventario y fuera del ticket. */
    await meterMercancia(client, companyId, warehouseId, mov.id, folio, entran, user);
    for (const l of entran) {
      await bajarDelTicket(client, saleId, l.productId, l.quantity);
    }

    /* 2) Lo que se lleva: sale del inventario y entra al ticket.
     *    El movimiento se apunta a 'pos_sale' —no a 'pos_return'— para que
     *    cancelar la venta después devuelva también este producto: la
     *    cancelación suma los SALE_OUT del ticket. */
    for (const l of salen) {
      await sacarMercancia(client, companyId, warehouseId, saleId, venta.folio, l, user);
      await subirAlTicket(client, saleId, l);
    }

    /* 3) El ticket vuelve a cuadrar con lo que el cliente se llevó. */
    const totales = await recalcularTicket(client, saleId);

    logger.info(
      `[pos-cambio] #${folio} DIRECTO sobre venta #${venta.folio}: ` +
      `regresa $${devuelto}, se lleva $${entregado} (ticket queda en $${totales.total})`
    );

    return {
      id: mov.id, folio, via: 'DIRECTO' as Via,
      tipo: salen.length > 0 ? 'CAMBIO' : 'DEVOLUCION',
      ventaFolio: venta.folio,
      importeDevuelto: devuelto, importeEntregado: entregado,
      diferencia: centavos(entregado - devuelto),
      ticket: totales,
      creditNote: null,
      nuevaVenta: null,
      mensaje: mensajeDeCaja(centavos(entregado - devuelto), totales.cancelada),
    };
  });
}

/** Resta del ticket lo que el cliente regresó; si el renglón queda en cero, se va. */
async function bajarDelTicket(client: PoolClient, saleId: string, productId: string, qty: number) {
  let restante = qty;
  const r = await transactionQuery<any>(
    client,
    `SELECT id, quantity, unit_price FROM pos_sale_items
      WHERE pos_sale_id = $1 AND product_id = $2
      ORDER BY created_at DESC NULLS LAST, id DESC
      FOR UPDATE`,
    [saleId, productId]
  );
  for (const it of r.rows) {
    if (restante <= 0) break;
    const tiene = Number(it.quantity);
    const quita = Math.min(tiene, restante);
    restante = centavos(restante - quita);
    const queda = centavos(tiene - quita);
    if (queda <= 0) {
      await transactionQuery(client, `DELETE FROM pos_sale_items WHERE id = $1`, [it.id]);
    } else {
      await transactionQuery(
        client,
        `UPDATE pos_sale_items SET quantity = $1, line_total = $2 WHERE id = $3`,
        [queda, centavos(queda * Number(it.unit_price)), it.id]
      );
    }
  }
}

/** Mete al ticket el producto del cambio (si ya estaba, le suma la cantidad). */
async function subirAlTicket(client: PoolClient, saleId: string, l: Resuelto) {
  const r = await transactionQuery<any>(
    client,
    `SELECT id, quantity FROM pos_sale_items
      WHERE pos_sale_id = $1 AND product_id = $2 AND unit_price = $3
      LIMIT 1 FOR UPDATE`,
    [saleId, l.productId, l.unitPrice]
  );
  if (r.rows.length > 0) {
    const nueva = centavos(Number(r.rows[0].quantity) + l.quantity);
    await transactionQuery(
      client,
      `UPDATE pos_sale_items SET quantity = $1, line_total = $2 WHERE id = $3`,
      [nueva, centavos(nueva * l.unitPrice), r.rows[0].id]
    );
    return;
  }
  await transactionQuery(
    client,
    `INSERT INTO pos_sale_items (pos_sale_id, product_id, quantity, unit_price, line_total)
     VALUES ($1, $2, $3, $4, $5)`,
    [saleId, l.productId, l.quantity, l.unitPrice, l.lineTotal]
  );
}

/**
 * Saca del almacén lo que el cliente se lleva, con la MISMA regla que la venta
 * normal: si la empresa bloquea venta sin existencia, se detiene; si no, se
 * descuenta lo que haya y el faltante queda anotado en el kárdex.
 */
async function sacarMercancia(
  client: PoolClient, companyId: string, warehouseId: string,
  saleId: string, ventaFolio: number, l: Resuelto,
  user: { userId?: string; email?: string }
) {
  const tracked = await transactionQuery(
    client, `SELECT 1 FROM warehouse_stock WHERE product_id = $1 LIMIT 1`, [l.productId]
  );
  if (tracked.rows.length === 0) return;   // producto sin control de inventario

  const blockR = await transactionQuery<{ inventory_block_no_stock: boolean }>(
    client, `SELECT inventory_block_no_stock FROM companies WHERE id = $1`, [companyId]
  );
  const stR = await transactionQuery<{ quantity: number }>(
    client,
    `SELECT quantity FROM warehouse_stock
      WHERE warehouse_id = $1 AND product_id = $2 FOR UPDATE`,
    [warehouseId, l.productId]
  );
  const disponible = Number(stR.rows[0]?.quantity ?? 0);
  if (blockR.rows[0]?.inventory_block_no_stock && disponible < l.quantity) {
    throw new ConflictError(
      `No hay existencia de ${l.sku} ${l.name} para el cambio: disponible ${disponible}, ` +
      `pide ${l.quantity}.`
    );
  }
  const saca = Math.min(disponible, l.quantity);
  if (saca <= 0) return;
  await applyMovementTx(client, {
    companyId,
    productId: l.productId,
    movementType: 'SALE_OUT',
    quantity: saca,
    warehouseFromId: warehouseId,
    referenceType: 'pos_sale',
    referenceId: saleId,
    reason: `Cambio sobre venta POS #${ventaFolio}`,
    userId: user.userId,
    userEmail: user.email,
  });
}

/**
 * Vuelve a sumar el ticket desde sus renglones. Si no quedó ninguno —el cliente
 * devolvió todo y no se llevó nada— el ticket se cancela: dejarlo en cero lo
 * metería a la factura global del día con un concepto de $0.
 */
async function recalcularTicket(client: PoolClient, saleId: string) {
  const r = await transactionQuery<{ total: number; renglones: number }>(
    client,
    `SELECT COALESCE(SUM(COALESCE(NULLIF(line_total, 0), quantity * unit_price)), 0)::float8 AS total,
            COUNT(*)::int AS renglones
       FROM pos_sale_items WHERE pos_sale_id = $1`,
    [saleId]
  );
  const total = centavos(Number(r.rows[0].total));
  const renglones = Number(r.rows[0].renglones);
  const subtotal = centavos(total / (1 + IVA_RATE));
  const tax = centavos(total - subtotal);

  if (renglones === 0) {
    /* La mercancía ya regresó con el movimiento de devolución, así que aquí
     * sólo se marca el estado: llamar a cancelSale la devolvería otra vez. */
    await transactionQuery(
      client,
      `UPDATE pos_sales
          SET subtotal = 0, tax = 0, total = 0,
              status = 'CANCELLED', cancelled_at = NOW()
        WHERE id = $1`,
      [saleId]
    );
    return { total: 0, subtotal: 0, tax: 0, renglones: 0, cancelada: true };
  }

  await transactionQuery(
    client,
    `UPDATE pos_sales SET subtotal = $1, tax = $2, total = $3 WHERE id = $4`,
    [subtotal, tax, total, saleId]
  );
  return { total, subtotal, tax, renglones, cancelada: false };
}

function mensajeDeCaja(diferencia: number, cancelada = false): string {
  if (cancelada) return 'El ticket quedó sin productos y se canceló.';
  if (Math.abs(diferencia) < 0.01) return 'Cambio parejo: no se mueve la caja.';
  return diferencia > 0
    ? `El cliente paga $${diferencia.toFixed(2)} de diferencia.`
    : `Se le devuelven $${Math.abs(diferencia).toFixed(2)} al cliente.`;
}

/* ─────────────────────  CAMINO 2: CON NOTA DE CRÉDITO  ───────────────────── */

/**
 * El ticket ya está dentro de un CFDI: se emite una NOTA DE CRÉDITO tipo 03 por
 * el importe devuelto y, si el cliente se lleva otro producto, se le cobra un
 * TICKET NUEVO ligado a esa nota.
 *
 * ORDEN Y POR QUÉ NO ES UNA SOLA TRANSACCIÓN
 * Timbrar es una llamada al PAC: el folio fiscal lo da el SAT y no se puede
 * deshacer con un ROLLBACK. Entonces todo lo que se puede revisar se revisa
 * ANTES de timbrar (que la venta esté facturada y timbrada, que las cantidades
 * no excedan el ticket, que haya existencia del producto del cambio), y después
 * se timbra y se registra. Si algo fallara entre una cosa y otra, la nota
 * existe ante el SAT y queda en Notas de crédito: se avisa con el folio para
 * que nadie la busque a ciegas.
 *
 * LA DEVOLUCIÓN AL INVENTARIO LA HACE ESTE MÓDULO, no `createCreditNote`.
 * Esa función sabe devolver mercancía, pero valida cada producto contra las
 * partidas de la FACTURA, y en la factura global del día las partidas son el
 * producto genérico «VENTA MOSTRADOR»: la blusa que regresó el cliente no
 * aparece ahí y la validación la rechazaría. El tope correcto para un cambio
 * de mostrador es el TICKET, que es lo que aquí se usa.
 */
export async function devolucionConNota(
  companyId: string, saleId: string, input: CambioInput,
  user: { userId?: string; email?: string }
) {
  /* ── 1. Revisar todo lo que se puede revisar antes de timbrar ── */
  const venta = await leerVenta(null, companyId, saleId);
  if (venta.status === 'CANCELLED') {
    throw new ConflictError('Esa venta está cancelada: su mercancía ya regresó al inventario.');
  }
  if (viaDeVenta(venta) === 'DIRECTO') {
    throw new ConflictError(
      `La venta #${venta.folio} no está en ninguna factura todavía: no hay comprobante que ` +
      'acreditar, el cambio se hace directo.'
    );
  }
  if (!venta.factura_uuid) {
    throw new ConflictError(
      `La factura ${venta.factura_serie || ''}${venta.factura_folio} de esa venta no está timbrada. ` +
      'Una nota de crédito sólo puede referirse a un comprobante que ya tiene folio fiscal: ' +
      'timbra la factura primero desde Facturas.'
    );
  }
  if (!venta.factura_customer_id) {
    throw new ConflictError('La factura de esa venta no tiene cliente: no se puede emitir la nota.');
  }

  const partidas = await partidasDelTicket(null, saleId);
  const entran = resolverDevolucion(partidas, input.devuelve);
  const devuelto = centavos(entran.reduce((a, l) => a + l.lineTotal, 0));
  if (devuelto <= 0) {
    throw new ValidationError('Lo que regresa el cliente suma cero: revisa los precios del ticket.');
  }

  const lleva = Array.isArray(input.entrega) ? input.entrega.filter((l) => Number(l.quantity) > 0) : [];

  /* ── 2. La nota de crédito (timbra; si el PAC rechaza, no se guarda nada) ── */
  const motivo = input.motivo
    || `Devolución de mercancía del ticket de mostrador #${venta.folio}`;
  const nc = await creditNotes.createCreditNote(companyId, {
    customerId: venta.factura_customer_id,
    invoiceId: venta.factura_id,
    tipoRelacion: TIPO_RELACION_DEVOLUCION,
    motivo,
    amount: devuelto,
    applyToInvoice: true,
  });

  /* ── 3. El registro en el punto de venta, con la nota ligada ── */
  const mov = await transaction(async (client) => {
    const folio = await folioDeMovimiento(client, companyId);
    const r = await transactionQuery<any>(
      client,
      `INSERT INTO pos_returns
         (company_id, folio, tipo, via, pos_sale_id, credit_note_id, warehouse_id,
          importe_devuelto, importe_entregado, diferencia, motivo, user_id, user_email)
       VALUES ($1, $2, $3, 'NOTA_CREDITO', $4, $5, $6, $7, 0, $8, $9, $10, $11)
       RETURNING id, folio`,
      [companyId, folio, lleva.length > 0 ? 'CAMBIO' : 'DEVOLUCION', saleId, nc.id,
       venta.warehouse_id, devuelto, centavos(-devuelto), motivo,
       user.userId || null, user.email || null]
    );
    const fila = r.rows[0];
    await meterMercancia(client, companyId, venta.warehouse_id, fila.id, fila.folio, entran, user);
    return fila;
  });

  /* ── 4. ¿Se lleva otro producto? Ticket nuevo, ligado a la nota ── */
  let nuevaVenta: any = null;
  let entregado = 0;
  if (lleva.length > 0) {
    nuevaVenta = await createSale(
      companyId,
      {
        warehouseId: venta.warehouse_id,
        paymentForm: venta.payment_form || '01',
        items: lleva.map((l) => ({
          productId: l.productId, quantity: Number(l.quantity),
          ...(l.unitPrice != null ? { unitPrice: Number(l.unitPrice) } : {}),
        })),
      },
      user
    );
    entregado = centavos(Number(nuevaVenta.total || 0));

    await query(
      `UPDATE pos_returns
          SET nueva_venta_id = $1, importe_entregado = $2, diferencia = $3
        WHERE id = $4`,
      [nuevaVenta.id, entregado, centavos(entregado - devuelto), mov.id]
    );

    /* Las partidas del cambio, para que el movimiento diga qué se llevó. */
    await transaction(async (client) => {
      const salen = await resolverEntrega(client, companyId, lleva);
      for (const l of salen) {
        await transactionQuery(
          client,
          `INSERT INTO pos_return_items
             (pos_return_id, direccion, product_id, quantity, unit_price, line_total)
           VALUES ($1, 'SALE', $2, $3, $4, $5)`,
          [mov.id, l.productId, l.quantity, l.unitPrice, l.lineTotal]
        );
      }
    });
  }

  logger.info(
    `[pos-cambio] #${mov.folio} NOTA_CREDITO sobre venta #${venta.folio}: ` +
    `NC ${nc.serie}-${nc.folio} por $${devuelto}` +
    (nuevaVenta ? ` · ticket nuevo #${nuevaVenta.folio} por $${entregado}` : ' · dinero al cliente')
  );

  return {
    id: mov.id, folio: mov.folio, via: 'NOTA_CREDITO' as Via,
    tipo: lleva.length > 0 ? 'CAMBIO' : 'DEVOLUCION',
    ventaFolio: venta.folio,
    importeDevuelto: devuelto, importeEntregado: entregado,
    diferencia: centavos(entregado - devuelto),
    creditNote: {
      id: nc.id, serie: nc.serie, folio: nc.folio, uuid: nc.uuid, total: Number(nc.total),
    },
    nuevaVenta: nuevaVenta
      ? { id: nuevaVenta.id, folio: nuevaVenta.folio, total: entregado,
          warnings: nuevaVenta.warnings || [] }
      : null,
    ticket: null,
    mensaje:
      `Nota de crédito ${nc.serie}-${nc.folio} por $${devuelto.toFixed(2)}. ` +
      (lleva.length > 0
        ? `Ticket nuevo #${nuevaVenta.folio} por $${entregado.toFixed(2)}. ` +
          mensajeDeCaja(centavos(entregado - devuelto))
        : `Se le devuelven $${devuelto.toFixed(2)} al cliente.`),
  };
}

/* ─────────────────────  EL CAMINO LO ESCOGE EL SERVIDOR  ───────────────────── */

/**
 * Una sola puerta. La pantalla manda qué regresa y qué se lleva; cuál de los
 * dos caminos toca lo resuelve aquí el servidor, con el estado real de la
 * venta, y no el navegador: si lo decidiera la pantalla, una pestaña abierta
 * desde antes del cierre de caja intentaría un cambio directo sobre un ticket
 * que ya quedó facturado.
 */
export async function procesarCambio(
  companyId: string, saleId: string, input: CambioInput,
  user: { userId?: string; email?: string }
) {
  const venta = await leerVenta(null, companyId, saleId);
  return viaDeVenta(venta) === 'DIRECTO'
    ? cambioDirecto(companyId, saleId, input, user)
    : devolucionConNota(companyId, saleId, input, user);
}

/* ─────────────────────  CONSULTAS PARA LA PANTALLA  ───────────────────── */

const SELECT_MOVIMIENTO = `
  SELECT r.id, r.folio, r.tipo, r.via, r.importe_devuelto, r.importe_entregado,
         r.diferencia, r.motivo, r.user_email,
         TO_CHAR(${enMexicoSinZona('r.created_at')}, 'YYYY-MM-DD HH24:MI') AS created_at,
         v.folio  AS venta_folio,
         TO_CHAR(${enMexicoSinZona('v.sold_at')}, 'YYYY-MM-DD HH24:MI') AS venta_fecha,
         nv.folio AS nueva_venta_folio,
         cn.serie AS nc_serie, cn.folio AS nc_folio, cn.uuid AS nc_uuid, cn.total AS nc_total,
         (SELECT COALESCE(json_agg(json_build_object(
                   'direccion', i.direccion, 'sku', p.sku, 'name', p.name,
                   'cantidad', i.quantity::float8, 'unitPrice', i.unit_price::float8,
                   'importe', i.line_total::float8) ORDER BY i.direccion DESC, p.name), '[]'::json)
            FROM pos_return_items i JOIN products p ON p.id = i.product_id
           WHERE i.pos_return_id = r.id) AS partidas
    FROM pos_returns r
    JOIN pos_sales v        ON v.id = r.pos_sale_id
    LEFT JOIN pos_sales nv  ON nv.id = r.nueva_venta_id
    LEFT JOIN credit_notes cn ON cn.id = r.credit_note_id`;

/** Los cambios y devoluciones de un día (default hoy). */
export async function listarMovimientos(companyId: string, dateStr?: string) {
  const day = dateStr || todayMx();
  const r = await query<any>(
    `${SELECT_MOVIMIENTO}
      WHERE r.company_id = $1 AND ${enElDiaMx('r.created_at', '$2::date')}
      ORDER BY r.folio DESC`,
    [companyId, day]
  );
  const total = (k: string) => r.rows.reduce((a: number, x: any) => a + Number(x[k] || 0), 0);
  return {
    movimientos: r.rows,
    resumen: {
      date: day,
      movimientos: r.rows.length,
      cambios: r.rows.filter((x: any) => x.tipo === 'CAMBIO').length,
      devoluciones: r.rows.filter((x: any) => x.tipo === 'DEVOLUCION').length,
      conNota: r.rows.filter((x: any) => x.via === 'NOTA_CREDITO').length,
      devuelto: centavos(total('importe_devuelto')),
      entregado: centavos(total('importe_entregado')),
      diferencia: centavos(total('diferencia')),
    },
  };
}

/** Los movimientos de UNA venta, para la ficha del ticket. */
export async function listarMovimientosDeVenta(companyId: string, saleId: string) {
  const r = await query<any>(
    `${SELECT_MOVIMIENTO}
      WHERE r.company_id = $1 AND r.pos_sale_id = $2
      ORDER BY r.folio DESC`,
    [companyId, saleId]
  );
  return r.rows;
}

/**
 * Las ventas de los últimos días, para encontrar el ticket que trae el cliente.
 *
 * La pantalla de venta sólo lista las de HOY, y un cambio de hace tres días
 * empieza justo por no poder encontrar esa venta. Se busca por folio exacto o
 * por producto del ticket, que es lo que la persona tiene enfrente.
 */
export async function ventasRecientes(
  companyId: string, dias = 7, texto?: string, limite = 60
) {
  const t = (texto || '').trim();
  const folio = /^\d+$/.test(t) ? Number(t) : null;
  const d = Math.min(Math.max(Number(dias) || 7, 1), 120);

  const r = await query<any>(
    `SELECT s.id, s.folio, s.status, s.total, s.payment_form, s.user_email,
            TO_CHAR(${enMexicoSinZona('s.sold_at')}, 'YYYY-MM-DD HH24:MI') AS sold_at,
            s.invoice_id, s.global_invoice_id,
            f.serie AS factura_serie, f.folio AS factura_folio, f.cfdi_uuid AS factura_uuid,
            COUNT(i.id)::int AS items_count,
            STRING_AGG(DISTINCT p.name, ' · ') AS productos,
            EXISTS (SELECT 1 FROM pos_returns r WHERE r.pos_sale_id = s.id) AS tiene_movimientos
       FROM pos_sales s
       LEFT JOIN pos_sale_items i ON i.pos_sale_id = s.id
       LEFT JOIN products p       ON p.id = i.product_id
       LEFT JOIN invoices f       ON f.id = COALESCE(s.invoice_id, s.global_invoice_id)
                                 AND f.deleted_at IS NULL
      WHERE s.company_id = $1
        AND s.sold_at >= (NOW() - ($2 || ' days')::interval)
        AND s.status <> 'CANCELLED'
        AND ($3::int IS NULL OR s.folio = $3::int)
        AND ($4 = '' OR p.name ILIKE '%' || $4 || '%' OR p.sku ILIKE '%' || $4 || '%'
             OR $3::int IS NOT NULL)
      GROUP BY s.id, f.serie, f.folio, f.cfdi_uuid
      ORDER BY s.sold_at DESC
      LIMIT $5`,
    [companyId, String(d), folio, folio != null ? '' : t, limite]
  );

  return r.rows.map((s: any) => ({
    ...s,
    via: s.invoice_id || s.global_invoice_id ? 'NOTA_CREDITO' : 'DIRECTO',
  }));
}
