/**
 * PRUEBA DE PUNTA A PUNTA: niveles de precio, venta rápida y descuento en %.
 *
 * Escribe en la base de DESARROLLO, comprueba lo que quedó guardado y lo borra.
 * Se niega a correr si la base no termina en `_dev`: una prueba que crea
 * productos y cotizaciones no tiene nada que hacer en producción.
 *
 *   cd backend
 *   npx ts-node --files -r dotenv/config scripts/probar-niveles-venta-rapida.ts
 *
 * Lo que de verdad se prueba aquí —y que ninguna prueba sin base puede ver—:
 *   · que `wholesale_price` quede igual al precio del nivel elegido;
 *   · que subir el precio de lista recalcule los niveles SIN pisar el precio
 *     escrito a mano;
 *   · que guardar la ficha del producto NO suelte el nivel elegido;
 *   · que la venta rápida reuse en lugar de reventar, y que se niegue a
 *     tocarle el precio a un producto del catálogo;
 *   · que el descuento en por ciento de la cotización se guarde ya convertido
 *     a pesos, que es de donde come la factura.
 */

import { query } from '../src/config/database';
import * as productsService from '../src/modules/products/products.service';
import * as niveles from '../src/modules/products/precios-nivel.service';
import * as ventaRapida from '../src/modules/products/venta-rapida.service';
import * as cotizaciones from '../src/modules/cotizaciones/cotizaciones.service';

const NOMBRE_PRUEBA = 'PRUEBA NIVELES CLAUDE 06/12';
const SKU_PRUEBA = 'ZZ-NIV-TEST';
const DESC_RAPIDA = 'TORNILLO DE PRUEBA CLAUDE 06/12';

let ok = 0;
let mal = 0;

function verificar(titulo: string, condicion: boolean, detalle?: any) {
  if (condicion) { ok++; console.log(`  OK  ${titulo}`); }
  else { mal++; console.log(`  MAL ${titulo}${detalle !== undefined ? ` → ${JSON.stringify(detalle)}` : ''}`); }
}

const cent = (v: any) => Math.round(Number(v || 0) * 100);

(async () => {
  const base = (await query<any>('SELECT current_database() AS d')).rows[0].d;
  if (!/_dev$/.test(String(base))) {
    console.error(`La base es "${base}" y no termina en _dev. No se corre.`);
    process.exit(1);
  }
  console.log(`Base: ${base}\n`);

  const emp = await query<any>(
    `SELECT id, rfc FROM companies ORDER BY created_at LIMIT 1`
  );
  const companyId = emp.rows[0].id;
  console.log(`Empresa de prueba: ${emp.rows[0].rfc} (${companyId})\n`);

  let productId = '';
  let cotizacionId = '';
  const rapidasCreadas: string[] = [];

  try {
    /* ── 1. Un producto de prueba ───────────────────────────────────────── */
    console.log('1. El producto');
    await query(
      `DELETE FROM products WHERE company_id = $1 AND (sku = $2 OR name = $3)`,
      [companyId, SKU_PRUEBA, NOMBRE_PRUEBA]
    );
    const p = await productsService.createProduct(companyId, {
      sku: SKU_PRUEBA,
      name: NOMBRE_PRUEBA,
      claveSat: '01010101',
      unitCode: 'H87',
      basePrice: 100,
      taxPresetId: 'iva16',
    });
    productId = p.id;
    verificar('se dio de alta con precio de lista 100', cent(p.base_price) === 10000, p.base_price);

    /* ── 2. Los cinco niveles propuestos ───────────────────────────────── */
    console.log('\n2. Los cinco niveles, antes de configurar nada');
    const n0 = await niveles.leerNivelesProducto(companyId, productId);
    verificar('son cinco', n0.niveles.length === 5, n0.niveles.length);
    verificar('los por cientos son 5, 7, 10, 15 y 20',
      JSON.stringify(n0.niveles.map((x) => x.pct)) === JSON.stringify([5, 7, 10, 15, 20]),
      n0.niveles.map((x) => x.pct));
    verificar('los precios son 95, 93, 90, 85 y 80',
      JSON.stringify(n0.niveles.map((x) => x.precio)) === JSON.stringify([95, 93, 90, 85, 80]),
      n0.niveles.map((x) => x.precio));
    verificar('dice que NO está configurado', n0.configurado === false, n0.configurado);
    verificar('y no hay precio de mayoreo todavía', n0.wholesalePrice == null, n0.wholesalePrice);

    /* ── 3. Elegir el nivel 2 como mayoreo ─────────────────────────────── */
    console.log('\n3. El nivel 2 pasa a ser el mayoreo');
    await niveles.guardarNivelesProducto(companyId, productId, {
      niveles: n0.niveles, nivelMayoreo: 2,
    });
    let fila = (await query<any>(
      `SELECT wholesale_price::float AS w, nivel_mayoreo, precio_niveles FROM products WHERE id = $1`,
      [productId]
    )).rows[0];
    verificar('wholesale_price quedó en 93 (el precio del nivel 2)', cent(fila.w) === 9300, fila.w);
    verificar('nivel_mayoreo quedó en 2', Number(fila.nivel_mayoreo) === 2, fila.nivel_mayoreo);
    verificar('los cinco niveles quedaron guardados',
      Array.isArray(fila.precio_niveles) && fila.precio_niveles.length === 5,
      fila.precio_niveles?.length);

    /* ── 4. Un precio escrito a mano ───────────────────────────────────── */
    console.log('\n4. El nivel 3 con precio escrito a mano (88)');
    const conManual = n0.niveles.map((x) => x.n === 3
      ? { ...x, precio: 88, pct: 12, manual: true }
      : x);
    await niveles.guardarNivelesProducto(companyId, productId, {
      niveles: conManual, nivelMayoreo: 2,
    });
    const n1 = await niveles.leerNivelesProducto(companyId, productId);
    verificar('el nivel 3 vale 88', cent(n1.niveles[2].precio) === 8800, n1.niveles[2].precio);
    verificar('y quedó marcado como manual', n1.niveles[2].manual === true, n1.niveles[2]);

    /* ── 5. Sube el precio de lista a 200 ──────────────────────────────── */
    console.log('\n5. El precio de lista sube a 200');
    await productsService.updateProduct(companyId, productId, { base_price: 200 } as any);
    const n2 = await niveles.leerNivelesProducto(companyId, productId);
    verificar('el nivel 1 se recalculó a 190', cent(n2.niveles[0].precio) === 19000, n2.niveles[0].precio);
    verificar('el nivel 2 se recalculó a 186', cent(n2.niveles[1].precio) === 18600, n2.niveles[1].precio);
    verificar('el nivel 3 escrito a mano SIGUE en 88',
      cent(n2.niveles[2].precio) === 8800, n2.niveles[2].precio);
    verificar('el mayoreo siguió al nivel 2: 186',
      cent(n2.wholesalePrice) === 18600, n2.wholesalePrice);

    /* ── 6. Guardar la ficha sin tocar el mayoreo ──────────────────────── */
    console.log('\n6. Se guarda la ficha mandando el MISMO mayoreo (como hace la pantalla)');
    await productsService.updateProduct(companyId, productId, {
      name: NOMBRE_PRUEBA, wholesalePrice: 186,
    } as any);
    fila = (await query<any>(
      `SELECT nivel_mayoreo, wholesale_price::float AS w FROM products WHERE id = $1`, [productId]
    )).rows[0];
    verificar('el nivel elegido NO se soltó', Number(fila.nivel_mayoreo) === 2, fila.nivel_mayoreo);

    /* ── 7. Escribir otro mayoreo a mano suelta el nivel ───────────────── */
    console.log('\n7. Se escribe otro mayoreo a mano (150)');
    await productsService.updateProduct(companyId, productId, { wholesalePrice: 150 } as any);
    fila = (await query<any>(
      `SELECT nivel_mayoreo, wholesale_price::float AS w FROM products WHERE id = $1`, [productId]
    )).rows[0];
    verificar('wholesale_price es 150', cent(fila.w) === 15000, fila.w);
    verificar('y el nivel quedó suelto (NULL)', fila.nivel_mayoreo == null, fila.nivel_mayoreo);

    /* ── 8. Un nivel apagado no puede ser el mayoreo ───────────────────── */
    console.log('\n8. Intentar poner como mayoreo un nivel apagado');
    let rechazo = '';
    try {
      await niveles.guardarNivelesProducto(companyId, productId, {
        niveles: n2.niveles.map((x) => (x.n === 4 ? { ...x, activo: false } : x)),
        nivelMayoreo: 4,
      });
    } catch (e: any) { rechazo = e?.message || ''; }
    verificar('se rechaza y lo explica', /apagado/.test(rechazo), rechazo);

    /* ── 9. Venta rápida ───────────────────────────────────────────────── */
    console.log('\n9. Venta rápida');
    await query(`DELETE FROM products WHERE company_id = $1 AND name = $2`, [companyId, DESC_RAPIDA]);
    const vr1: any = await ventaRapida.crearVentaRapida(companyId, {
      descripcion: DESC_RAPIDA, precio: 50, costo: 30,
    }, { email: 'prueba@local' });
    rapidasCreadas.push(vr1.id);
    verificar('el SKU empieza con VR-', /^VR-\d+$/.test(vr1.sku), vr1.sku);
    verificar('quedó marcado como venta rápida', vr1.es_venta_rapida === true, vr1.es_venta_rapida);
    verificar('precio de venta 50', cent(vr1.base_price) === 5000, vr1.base_price);
    verificar('precio de compra 30', cent(vr1.last_cost) === 3000, vr1.last_cost);
    verificar('clave SAT genérica 01010101', vr1.clave_sat === '01010101', vr1.clave_sat);
    const stock = await query<any>(
      `SELECT count(*)::int AS n FROM warehouse_stock WHERE product_id = $1`, [vr1.id]
    );
    verificar('NO se le creó renglón de almacén (no mueve existencias)',
      stock.rows[0].n === 0, stock.rows[0].n);

    console.log('\n   El mismo artículo, otra vez y más caro');
    const vr2: any = await ventaRapida.crearVentaRapida(companyId, {
      descripcion: DESC_RAPIDA, precio: 65, costo: 40,
    });
    verificar('se reusó el mismo producto', vr2.id === vr1.id, { antes: vr1.id, ahora: vr2.id });
    verificar('lo dice en la respuesta', vr2.reusado === true, vr2.reusado);
    verificar('el precio quedó en 65', cent(vr2.base_price) === 6500, vr2.base_price);

    console.log('\n   Y con el nombre de un producto DEL CATÁLOGO');
    let rechazoCat = '';
    try {
      await ventaRapida.crearVentaRapida(companyId, { descripcion: NOMBRE_PRUEBA, precio: 1 });
    } catch (e: any) { rechazoCat = e?.message || ''; }
    verificar('se detiene y dice con qué SKU buscarlo',
      rechazoCat.includes(SKU_PRUEBA), rechazoCat);

    /* ── 10. Los tres combos de la cotización ──────────────────────────── */
    console.log('\n10. Los combos del encabezado de la cotización');
    const cat = await cotizaciones.listarCatalogos(companyId);
    verificar('Vigencia trae «8 días»',
      cat.vigencias.some((x: any) => x.nombre === '8 días'), cat.vigencias);
    verificar('Condiciones trae «15 días de crédito»',
      cat.condiciones.some((x: any) => x.nombre === '15 días de crédito'), cat.condiciones);
    verificar('Vendedor trae «mostrador»',
      cat.vendedores.some((x: any) => x.nombre === 'mostrador'), cat.vendedores);
    const otra = await cotizaciones.listarCatalogos(companyId);
    verificar('y una segunda lectura no los duplica',
      otra.vigencias.length === cat.vigencias.length, otra.vigencias.length);

    /* ── 11. El descuento en por ciento ────────────────────────────────── */
    console.log('\n11. Una cotización con 7% de descuento en el renglón');
    const guardada: any = await cotizaciones.guardar(companyId, {
      clienteNombre: 'CLIENTE DE PRUEBA CLAUDE',
      vigencia: '8 días', condiciones: '15 días de crédito', vendedor: 'mostrador',
      lineas: [{
        descripcion: 'COSA COTIZADA', cantidad: 10, precio: 100, descuentoPct: 7,
        unidadSat: 'H87', claveSat: '01010101',
      }],
    });
    cotizacionId = guardada.id;
    const ln = (await query<any>(
      `SELECT descuento::float AS d, descuento_pct::float AS pct, importe::float AS imp
         FROM cotizacion_lineas WHERE cotizacion_id = $1`, [cotizacionId]
    )).rows[0];
    verificar('el por ciento se guardó: 7', cent(ln.pct) === 700, ln.pct);
    verificar('el descuento en pesos se calculó: 70', cent(ln.d) === 7000, ln.d);
    verificar('el importe del renglón ya viene descontado: 930', cent(ln.imp) === 93000, ln.imp);
    verificar('el subtotal de la cotización es 930', cent(guardada.subtotal) === 93000, guardada.subtotal);
    verificar('el IVA es 148.80', cent(guardada.iva) === 14880, guardada.iva);
    verificar('el total es 1,078.80', cent(guardada.total) === 107880, guardada.total);

    console.log('\n   Y la cuenta que hace el papel es la misma');
    const t = cotizaciones.totalesDe(
      [{ cantidad: 10, precio: 100, descuentoPct: 7 }], 0.16
    );
    verificar('totalesDe da el mismo importe', cent(t.importes[0]) === 93000, t.importes[0]);
    verificar('y el mismo descuento', cent(t.descuentos[0]) === 7000, t.descuentos[0]);

    console.log('\n   Una cotización vieja, capturada en pesos, sigue cuadrando');
    const viejo = cotizaciones.totalesDe([{ cantidad: 10, precio: 100, descuento: 70 }], 0.16);
    verificar('el importe es el mismo: 930', cent(viejo.importes[0]) === 93000, viejo.importes[0]);
    verificar('y le deduce su 7%', cent(viejo.porcientos[0]) === 700, viejo.porcientos[0]);
  } finally {
    /* ── Limpieza, en orden de dependencia ─────────────────────────────── */
    console.log('\n── Limpieza ──');
    try {
      if (cotizacionId) {
        await query(`DELETE FROM cotizacion_lineas WHERE cotizacion_id = $1`, [cotizacionId]);
        await query(`DELETE FROM cotizaciones WHERE id = $1`, [cotizacionId]);
        console.log('  cotización de prueba borrada');
      }
    } catch (e: any) { console.log(`  (cotización) ${e.message}`); }
    try {
      await query(
        `DELETE FROM products WHERE company_id = $1 AND (sku = $2 OR name = $3 OR name = $4)`,
        [companyId, SKU_PRUEBA, NOMBRE_PRUEBA, DESC_RAPIDA]
      );
      console.log('  productos de prueba borrados');
    } catch (e: any) { console.log(`  (productos) ${e.message}`); }
    /* Los combos sembrados NO se borran: son el dato que el usuario pidió que
     * exista, no basura de la prueba. */
  }

  console.log(`\n${ok} comprobaciones bien, ${mal} mal.`);
  process.exit(mal ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
