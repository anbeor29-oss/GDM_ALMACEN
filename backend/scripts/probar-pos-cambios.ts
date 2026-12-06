/**
 * Prueba de punta a punta de los CAMBIOS Y DEVOLUCIONES del punto de venta.
 *
 * ── POR QUÉ ESTA PRUEBA ──
 * Lo que aquí se arregla —el cliente devuelve la blusa roja y se lleva la
 * azul— es casi todo movimiento de EXISTENCIAS, y la suite de Jest no toca
 * base de datos: una prueba estructural puede decir que la ruta existe, pero
 * no que la camisa roja volvió al almacén y la azul salió. El error que se
 * busca es el de siempre en inventarios: devolver dos veces la misma pieza, o
 * no devolverla. Eso sólo se ve contando el stock antes y después.
 *
 * Se corre contra la base de DESARROLLO y DEJA LA BASE COMO ESTABA: anota las
 * existencias y las filas que había antes, hace los movimientos, comprueba, y
 * borra todo lo que creó. Si falla a medias, igual limpia.
 *
 *   npx ts-node --files -r dotenv/config scripts/probar-pos-cambios.ts
 *
 * Se niega a correr si la base no se llama *_dev: esto escribe de verdad.
 */

import { pool, query } from '../src/config/database';
import * as pos from '../src/modules/pos/pos.service';
import * as cambios from '../src/modules/pos/pos-cambios.service';

let ok = 0, ko = 0;
const bien = (t: string) => { ok++; console.log('  OK  ' + t); };
const mal  = (t: string, extra = '') => { ko++; console.log('  MAL ' + t + (extra ? ' — ' + extra : '')); };
const casi = (a: number, b: number) => Math.abs(Number(a) - Number(b)) < 0.005;
const comp = (t: string, got: any, esperado: any) =>
  casi(Number(got), Number(esperado)) ? bien(`${t} = ${esperado}`) : mal(t, `esperaba ${esperado}, dio ${got}`);

const USUARIO = { userId: undefined as string | undefined, email: 'prueba-cambios@local' };

/** Existencia de un producto en un almacén. */
async function stock(warehouseId: string, productId: string): Promise<number> {
  const r = await query<{ quantity: string }>(
    `SELECT quantity FROM warehouse_stock WHERE warehouse_id = $1 AND product_id = $2`,
    [warehouseId, productId]
  );
  return Number(r.rows[0]?.quantity ?? 0);
}

async function main() {
  const db = await query<{ d: string }>(`SELECT current_database() AS d`);
  const nombre = db.rows[0].d;
  if (!/_dev$/.test(nombre)) {
    console.error(`Esta prueba escribe en la base. "${nombre}" no termina en _dev — abortando.`);
    process.exit(1);
  }
  console.log(`base: ${nombre}\n`);

  /* ── Con qué se trabaja: una empresa con almacén y productos con existencia ── */
  const emp = await query<any>(
    `SELECT c.id, c.business_name, w.id AS warehouse_id, w.code
       FROM companies c
       JOIN warehouses w ON w.company_id = c.id
      WHERE c.deleted_at IS NULL AND c.is_active = true
      ORDER BY w.is_default DESC
      LIMIT 1`
  );
  if (!emp.rows[0]) { console.error('la base no tiene empresa con almacén'); process.exit(1); }
  const { id: companyId, warehouse_id: warehouseId, business_name } = emp.rows[0];

  const prods = await query<any>(
    `SELECT p.id, p.sku, p.name, p.base_price, ws.quantity
       FROM products p JOIN warehouse_stock ws ON ws.product_id = p.id
      WHERE p.company_id = $1 AND p.deleted_at IS NULL AND p.is_active = true
        AND ws.warehouse_id = $2 AND ws.quantity >= 5
      ORDER BY p.sku
      LIMIT 4`,
    [companyId, warehouseId]
  );
  if (prods.rows.length < 4) {
    console.error('se necesitan 4 productos con existencia; corre `npm run seed:demo` primero');
    process.exit(1);
  }
  const [A, B, C, D] = prods.rows;
  console.log(`empresa: ${business_name}`);
  console.log(`productos: A=${A.sku} B=${B.sku} C=${C.sku} D=${D.sku}\n`);

  /* Existencias de partida, para restaurarlas al final. */
  const inicial: Record<string, number> = {};
  for (const p of [A, B, C, D]) inicial[p.id] = await stock(warehouseId, p.id);

  const creado = {
    ventas: [] as string[],
    returns: [] as string[],
    notas: [] as string[],
    facturas: [] as string[],
  };

  try {
    /* ══════════ 1. CAMBIO DEL MISMO DÍA (sin documento) ══════════ */
    console.log('1. Cambio del mismo día: el ticket no está en ninguna factura');

    const venta1 = await pos.createSale(companyId, {
      warehouseId, paymentForm: '01',
      items: [{ productId: A.id, quantity: 2, unitPrice: 100 }],
    }, USUARIO);
    creado.ventas.push(venta1.id);
    comp('   total del ticket', venta1.total, 200);
    comp('   salieron 2 de A', inicial[A.id] - await stock(warehouseId, A.id), 2);

    const est1 = await cambios.estadoDeVenta(companyId, venta1.id);
    est1.via === 'DIRECTO' ? bien('   la vía es DIRECTO') : mal('   vía', est1.via);
    est1.partidas.length === 1 && est1.partidas[0].disponible === 2
      ? bien('   el ticket ofrece devolver 2 de A')
      : mal('   partidas', JSON.stringify(est1.partidas));

    /* Cambia 1 de A (100) por 1 de B (100): el mismo precio, otro color. */
    const c1 = await cambios.procesarCambio(companyId, venta1.id, {
      devuelve: [{ productId: A.id, quantity: 1 }],
      entrega:  [{ productId: B.id, quantity: 1, unitPrice: 100 }],
      motivo: 'prueba — mismo precio, otro color',
    }, USUARIO);
    creado.returns.push(c1.id);

    c1.via === 'DIRECTO' && c1.creditNote === null
      ? bien('   no se emitió ningún comprobante')
      : mal('   emitió comprobante', JSON.stringify(c1.creditNote));
    comp('   diferencia a la caja', c1.diferencia, 0);
    comp('   el ticket sigue en', c1.ticket!.total, 200);
    comp('   A regresó 1 (neto -1)', inicial[A.id] - await stock(warehouseId, A.id), 1);
    comp('   B salió 1', inicial[B.id] - await stock(warehouseId, B.id), 1);

    const est1b = await cambios.estadoDeVenta(companyId, venta1.id);
    const pa = est1b.partidas.find((p: any) => p.productId === A.id);
    const pb = est1b.partidas.find((p: any) => p.productId === B.id);
    pa && pa.cantidad === 1 && pb && pb.cantidad === 1
      ? bien('   el ticket quedó con 1 de A y 1 de B')
      : mal('   ticket tras el cambio', JSON.stringify(est1b.partidas));
    /* El cambio directo reescribe el ticket, así que lo devuelto NO vuelve a
     * restarse del tope: queda anotado aparte y la segunda pieza se puede
     * cambiar igual. */
    pa && pa.devueltaDirecta === 1 && pa.disponible === 1
      ? bien('   lo cambiado queda anotado y la otra pieza se puede cambiar')
      : mal('   devuelta/disponible', JSON.stringify(pa));

    /* Diferencia de precio: cambia el otro A (100) por C (160). */
    const c2 = await cambios.procesarCambio(companyId, venta1.id, {
      devuelve: [{ productId: A.id, quantity: 1 }],
      entrega:  [{ productId: C.id, quantity: 1, unitPrice: 160 }],
    }, USUARIO);
    creado.returns.push(c2.id);
    comp('   el cliente paga la diferencia', c2.diferencia, 60);
    comp('   el ticket subió a', c2.ticket!.total, 260);

    /* Lo que ya no está en el ticket no se puede volver a devolver. */
    try {
      await cambios.procesarCambio(companyId, venta1.id, {
        devuelve: [{ productId: A.id, quantity: 1 }],
      }, USUARIO);
      mal('   devolver más de lo vendido se rechaza');
    } catch (e: any) {
      /verifica|puedes regresar|no está en el ticket/i.test(e.message)
        ? bien('   devolver más de lo vendido se rechaza')
        : mal('   el rechazo no se entiende', e.message);
    }

    /* ══════════ 2. CANCELAR DESPUÉS DE UN CAMBIO (el doble regreso) ══════════ */
    console.log('\n2. Cancelar un ticket que ya tuvo cambios: nada se devuelve dos veces');
    await pos.cancelSale(companyId, venta1.id, USUARIO);
    comp('   A quedó como al principio', await stock(warehouseId, A.id), inicial[A.id]);
    comp('   B quedó como al principio', await stock(warehouseId, B.id), inicial[B.id]);
    comp('   C quedó como al principio', await stock(warehouseId, C.id), inicial[C.id]);

    /* ══════════ 3. DEVOLUCIÓN CON NOTA DE CRÉDITO ══════════ */
    console.log('\n3. Venta ya facturada: nota de crédito y ticket nuevo ligado');

    const venta2 = await pos.createSale(companyId, {
      warehouseId, paymentForm: '01',
      items: [{ productId: C.id, quantity: 1, unitPrice: 232 }],
    }, USUARIO);
    creado.ventas.push(venta2.id);

    const cierre = await pos.closeDay(companyId, undefined, USUARIO);
    if (cierre.invoiceId) creado.facturas.push(cierre.invoiceId);
    cierre.invoiceId ? bien(`   cerró el día: factura ${cierre.folio} (timbrada=${cierre.stamped})`)
                     : mal('   el cierre no generó factura', cierre.message);

    const est2 = await cambios.estadoDeVenta(companyId, venta2.id);
    est2.via === 'NOTA_CREDITO' ? bien('   la vía cambió a NOTA_CREDITO')
                                : mal('   vía', est2.via);
    est2.puedeCambiar ? bien('   la pantalla lo deja proceder')
                      : mal('   no deja proceder', est2.aviso);

    /* El cambio directo ya no procede sobre una venta facturada. */
    try {
      await cambios.cambioDirecto(companyId, venta2.id, {
        devuelve: [{ productId: C.id, quantity: 1 }],
      }, USUARIO);
      mal('   el cambio directo sobre venta facturada se rechaza');
    } catch (e: any) {
      /nota de crédito/i.test(e.message)
        ? bien('   el cambio directo sobre venta facturada se rechaza')
        : mal('   el rechazo no se entiende', e.message);
    }

    /* Devuelve C (232) y se lleva D (150): nota de crédito + ticket nuevo. */
    const c3: any = await cambios.procesarCambio(companyId, venta2.id, {
      devuelve: [{ productId: C.id, quantity: 1 }],
      entrega:  [{ productId: D.id, quantity: 1, unitPrice: 150 }],
      motivo: 'prueba — devolución con nota',
    }, USUARIO);
    creado.returns.push(c3.id);
    if (c3.creditNote) creado.notas.push(c3.creditNote.id);
    if (c3.nuevaVenta) creado.ventas.push(c3.nuevaVenta.id);

    c3.via === 'NOTA_CREDITO' ? bien('   fue por nota de crédito') : mal('   vía', c3.via);
    c3.creditNote && c3.creditNote.uuid
      ? bien(`   la nota ${c3.creditNote.serie}-${c3.creditNote.folio} quedó timbrada`)
      : mal('   la nota no trae folio fiscal', JSON.stringify(c3.creditNote));
    comp('   la nota es por', c3.creditNote?.total, 232);
    c3.nuevaVenta ? bien(`   ticket nuevo #${c3.nuevaVenta.folio} por ${c3.nuevaVenta.total}`)
                  : mal('   no se creó el ticket del cambio');
    comp('   se le devuelven al cliente', c3.diferencia, -82);
    comp('   C regresó al almacén', await stock(warehouseId, C.id), inicial[C.id]);
    comp('   D salió 1', inicial[D.id] - await stock(warehouseId, D.id), 1);

    /* La liga: ticket viejo ↔ nota ↔ ticket nuevo, en una sola fila. */
    const liga = await query<any>(
      `SELECT r.folio, r.tipo, r.via, v.folio AS venta, nv.folio AS nueva,
              cn.serie || '-' || cn.folio AS nota, cn.uuid IS NOT NULL AS timbrada
         FROM pos_returns r
         JOIN pos_sales v ON v.id = r.pos_sale_id
         LEFT JOIN pos_sales nv ON nv.id = r.nueva_venta_id
         LEFT JOIN credit_notes cn ON cn.id = r.credit_note_id
        WHERE r.id = $1`,
      [c3.id]
    );
    const l = liga.rows[0];
    l && l.venta && l.nueva && l.nota && l.timbrada
      ? bien(`   liga completa: ticket #${l.venta} → nota ${l.nota} → ticket #${l.nueva}`)
      : mal('   la liga quedó incompleta', JSON.stringify(l));

    /* El movimiento aparece en la lista del día con sus dos renglones. */
    const lista = await cambios.listarMovimientos(companyId);
    const mio = lista.movimientos.find((m: any) => m.id === c3.id);
    mio && Array.isArray(mio.partidas) && mio.partidas.length === 2
      ? bien('   la lista del día lo muestra con lo que entró y lo que salió')
      : mal('   la lista del día', JSON.stringify(mio?.partidas));
    lista.resumen.conNota >= 1 ? bien('   el resumen cuenta el movimiento con nota')
                               : mal('   resumen', JSON.stringify(lista.resumen));

    /* Buscar la venta de días pasados, que es por donde empieza todo. */
    const recientes = await cambios.ventasRecientes(companyId, 7, String(venta2.folio));
    recientes.length === 1 && recientes[0].id === venta2.id
      ? bien('   se encuentra la venta por su folio')
      : mal('   búsqueda por folio', JSON.stringify(recientes.map((v: any) => v.folio)));

  } finally {
    /* ── Dejar la base como estaba ── */
    console.log('\nlimpiando…');
    /* Los movimientos se borran SIEMPRE por este camino: una entrada deja su
     * capa de costo colgada de `movement_id`, y borrar el movimiento sin la
     * capa deja la tabla de costos apuntando a nada. */
    const borrarMovimientos = async (referencias: string[], id: string) => {
      await query(
        `DELETE FROM stock_cost_layers WHERE movement_id IN (
            SELECT id FROM inventory_movements
             WHERE reference_type = ANY($1::text[]) AND reference_id = $2)`,
        [referencias, id]
      );
      await query(
        `DELETE FROM inventory_movements
          WHERE reference_type = ANY($1::text[]) AND reference_id = $2`,
        [referencias, id]
      );
    };

    for (const id of creado.returns) {
      await borrarMovimientos(['pos_return'], id);
      await query(`DELETE FROM pos_return_items WHERE pos_return_id = $1`, [id]);
      await query(`DELETE FROM pos_returns WHERE id = $1`, [id]);
    }
    for (const id of creado.ventas) {
      await borrarMovimientos(['pos_sale', 'pos_sale_cancel'], id);
      await query(`DELETE FROM pos_sale_items WHERE pos_sale_id = $1`, [id]);
      await query(`DELETE FROM pos_sales WHERE id = $1`, [id]);
    }
    /* El consumo de timbres de la prueba: `stamp_usage` apunta a la factura y a
     * la nota con ON DELETE NO ACTION, asi que va primero o nada se borra. */
    for (const id of creado.notas) {
      await query(`DELETE FROM stamp_usage WHERE credit_note_id = $1`, [id]);
      await borrarMovimientos(['credit_note'], id);
      await query(`DELETE FROM credit_notes WHERE id = $1`, [id]);
    }
    for (const id of creado.facturas) {
      await query(`DELETE FROM stamp_usage WHERE invoice_id = $1`, [id]);
      await borrarMovimientos(['invoice', 'invoice_item'], id);
      await query(`DELETE FROM invoice_items WHERE invoice_id = $1`, [id]);
      await query(`DELETE FROM invoices WHERE id = $1`, [id]);
    }

    for (const [productId, cantidad] of Object.entries(inicial)) {
      await query(
        `UPDATE warehouse_stock SET quantity = $1 WHERE warehouse_id = $2 AND product_id = $3`,
        [cantidad, warehouseId, productId]
      );
      await query(
        `UPDATE products p SET stock_quantity = COALESCE(
            (SELECT SUM(quantity) FROM warehouse_stock WHERE product_id = p.id), 0)
          WHERE p.id = $1`,
        [productId]
      );
    }
    console.log('listo: existencias restauradas y filas de prueba borradas');
  }

  console.log(`\n${ok} bien · ${ko} mal`);
  await pool.end();
  process.exit(ko ? 1 : 0);
}

main().catch(async (e) => {
  console.error('\nFALLO:', e.message);
  console.error(e.stack);
  try { await pool.end(); } catch { /* ya cerrado */ }
  process.exit(1);
});
