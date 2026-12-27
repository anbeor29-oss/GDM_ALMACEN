/**
 * Ensayo de recetas y simulador contra Postgres de verdad.
 *
 *  Monta el caso del TORNILLO completo -producto, equivalencia, receta,
 *  insumo, salidas- y comprueba que el costo sale al centavo. Luego monta el
 *  ZAPATO con su SUELA para probar el multinivel ligero: la suela tiene que
 *  entrar a su costo de FABRICACION, no al de inventario.
 *
 *  Correr:  npx ts-node scripts/ensayo/recetas.ts
 */

import * as path from 'path';
import * as dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

import { query, closePool } from '../../src/config/database';
import {
  crearReceta, agregarInsumo, agregarSalida, guardarOperacion,
  autorizarVersion, nuevaVersionDesde, contenidoDeVersion, simular,
  recetasDe, versionesDe, quitarSalida,
} from '../../src/modules/produccion/recetas.service';
import { guardarEquivalencia } from '../../src/modules/produccion/unidades.service';

let ok = 0;
const fallos: string[] = [];

function check(nombre: string, cond: boolean, detalle = '') {
  if (cond) { ok++; console.log(`   OK  ${nombre}`); }
  else { fallos.push(`${nombre}${detalle ? ` — ${detalle}` : ''}`); console.log(`  MAL  ${nombre}  ${detalle}`); }
}

/** Un producto de ensayo, creado y borrado aqui mismo.
 *
 *  Sin ON CONFLICT porque `products` NO tiene indice unico sobre
 *  (company_id, sku): el SKU se puede repetir dentro de una empresa. Se busca
 *  primero y se actualiza o se inserta. */
async function producto(companyId: string, sku: string, nombre: string,
                        unidad: string, avgCost: number | null) {
  const ya = await query<any>(
    `SELECT id FROM products
      WHERE company_id = $1 AND sku = $2 AND deleted_at IS NULL LIMIT 1`,
    [companyId, sku]);

  if (ya.rows[0]) {
    await query(
      `UPDATE products SET name = $2, unit_code = $3, unit_name = $3,
                           avg_cost = $4, last_cost = $4
        WHERE id = $1`,
      [ya.rows[0].id, nombre, unidad, avgCost]);
    return ya.rows[0].id as string;
  }

  const r = await query<any>(
    `INSERT INTO products (company_id, sku, name, clave_sat, unit_code, unit_name,
                           base_price, avg_cost, last_cost)
     VALUES ($1,$2,$3,'01010101',$4,$4,0,$5,$5) RETURNING id`,
    [companyId, sku, nombre, unidad, avgCost]);
  return r.rows[0].id as string;
}

async function main() {
  console.log('\n=== ENSAYO: recetas y simulador ===\n');

  const emp = await query<any>(
    `SELECT id, business_name, inventory_costing_method FROM companies
      WHERE deleted_at IS NULL ORDER BY created_at LIMIT 1`);
  if (!emp.rows[0]) { console.log('(no hay empresas)'); return; }
  const companyId = emp.rows[0].id;
  console.log(`Empresa: ${emp.rows[0].business_name} `
            + `(costeo: ${emp.rows[0].inventory_costing_method || 'PROMEDIO'})\n`);

  // Limpieza de lo que un ensayo anterior dejara.
  const SKUS = ['ENS-ALAMBRE', 'ENS-TORNILLO', 'ENS-REBABA',
                'ENS-HULE', 'ENS-SUELA', 'ENS-ZAPATO', 'ENS-PIEL'];
  await query(
    `DELETE FROM recetas WHERE company_id = $1 AND product_id IN
       (SELECT id FROM products WHERE company_id = $1 AND sku = ANY($2))`,
    [companyId, SKUS]);
  await query(
    `DELETE FROM producto_equivalencias WHERE company_id = $1 AND product_id IN
       (SELECT id FROM products WHERE company_id = $1 AND sku = ANY($2))`,
    [companyId, SKUS]);
  await query(`DELETE FROM products WHERE company_id = $1 AND sku = ANY($2)`,
              [companyId, SKUS]);

  // =====================================================================
  console.log('1. El tornillo: montar el caso');
  const idAlambre  = await producto(companyId, 'ENS-ALAMBRE', 'Alambre cal. 12', 'KGM', 28);
  const idTornillo = await producto(companyId, 'ENS-TORNILLO', 'Tornillo 1/4 x 1"', 'H87', null);
  const idRebaba   = await producto(companyId, 'ENS-REBABA', 'Rebaba de acero', 'KGM', 8);
  check('tres productos creados', !!idAlambre && !!idTornillo && !!idRebaba);

  const receta1 = await crearReceta(companyId, {
    productId: idTornillo, nombre: 'Tornillo 1/4 estandar',
    cantidadBase: 13850, unidadBase: 'H87',
  });
  check('receta creada con su version 1', receta1.version === 1);

  const cont0 = await contenidoDeVersion(companyId, receta1.versionId);
  check('nace con la salida PRINCIPAL ya puesta',
        cont0.salidas.length === 1 && cont0.salidas[0].tipo === 'PRINCIPAL',
        `tiene ${cont0.salidas.length}`);
  check('y es editable por ser borrador', cont0.editable === true);

  await agregarInsumo(companyId, receta1.versionId,
    { productId: idAlambre, cantidad: 50, unidad: 'KGM' });
  await agregarSalida(companyId, receta1.versionId,
    { productId: idRebaba, tipo: 'RECUPERABLE', cantidad: 1.525, unidad: 'KGM', valorUnitario: 8 });
  await guardarOperacion(companyId, receta1.versionId,
    { secuencia: 1, nombre: 'Troquelado', minutosMaquina: 240, minutosHombre: 240 });
  check('insumo, recuperable y operacion capturados', true);

  // =====================================================================
  console.log('\n2. La simulacion, al centavo');
  const s1 = await simular(companyId, receta1.versionId, 13850);
  check('materiales = 1400', s1.costoMateriales === '1400', s1.costoMateriales);
  check('recuperado = 12.2', s1.valorRecuperado === '12.2', s1.valorRecuperado);
  check('distribuible = 1387.8', s1.costoDistribuible === '1387.8', s1.costoDistribuible);
  check('UNITARIO = 0.100202', s1.costoUnitario === '0.100202', String(s1.costoUnitario));
  check('la simulacion esta completa', s1.completa === true);
  check('escala 1', s1.escala === '1', s1.escala);

  /* Desde la fase 5 los minutos SI cuestan, pero no aqui: la gente y la maquina
   * las pone conversionDeLote. El simulador de materiales solo los lee. */
  check('los minutos se leen; su costo va aparte (fase 5)', s1.minutosHombre === '240', `${s1.minutosHombre} min`);
  check('avisa que es borrador', s1.avisos.join(' ').toLowerCase().includes('borrador'));

  const mitad = await simular(companyId, receta1.versionId, 6925);
  check('a la mitad del lote, el unitario NO cambia',
        mitad.costoUnitario === '0.100202' && mitad.costoMateriales === '700',
        `${mitad.costoUnitario} / ${mitad.costoMateriales}`);

  // =====================================================================
  console.log('\n3. La conversion dentro del costeo');
  // La receta pide el alambre en METROS y el inventario lo lleva en kilos.
  const r2 = await nuevaVersionDesde(companyId, receta1.versionId).catch(() => null);
  check('no deja dos borradores a la vez', r2 === null);

  await autorizarVersion(companyId, receta1.versionId);
  const v2 = await nuevaVersionDesde(companyId, receta1.versionId);
  check('ya autorizada, SI deja sacar la version 2', v2.version === 2);

  // En la version 2 el alambre se pide en metros.
  const cont2 = await contenidoDeVersion(companyId, v2.versionId);
  const insAlambre = cont2.insumos.find((i: any) => i.productId === idAlambre)!;
  await query(`DELETE FROM receta_insumos WHERE id = $1`, [insAlambre.id]);
  await agregarInsumo(companyId, v2.versionId,
    { productId: idAlambre, cantidad: 8103.73, unidad: 'MTR' });

  let frenó = false;
  try {
    await simular(companyId, v2.versionId, 13850);
  } catch { frenó = true; }
  const sSinFactor = frenó ? null : await simular(companyId, v2.versionId, 13850);
  check('sin el peso por metro, el renglon queda con problema',
        frenó || sSinFactor?.insumos[0]?.problema != null,
        sSinFactor?.insumos[0]?.problema || '(sin problema)');
  if (sSinFactor) {
    check('y no hay costo unitario', sSinFactor.costoUnitario === null,
          String(sSinFactor.costoUnitario));
  }

  await guardarEquivalencia(companyId, idAlambre, {
    magnitudDe: 'MASA', magnitudA: 'LONGITUD', factor: '0.00617',
    descripcion: 'alambre calibre 12', fuente: 'ensayo',
  });

  const sConFactor = await simular(companyId, v2.versionId, 13850);
  check('con el peso por metro ya convierte', sConFactor.insumos[0].problema == null,
        sConFactor.insumos[0].problema || '');
  check('8103.73 m dan ~50 kg',
        Math.abs(Number(sConFactor.insumos[0].cantidadInventario) - 50) < 0.01,
        sConFactor.insumos[0].cantidadInventario);
  check('y el costo vuelve a ~1400',
        Math.abs(Number(sConFactor.costoMateriales) - 1400) < 1,
        sConFactor.costoMateriales);
  check('la conversion se explica en palabras',
        sConFactor.insumos[0].conversion.includes('0.00617'),
        sConFactor.insumos[0].conversion);

  // =====================================================================
  console.log('\n4. La merma: se divide, no se suma');
  const vMerma = await nuevaVersionDesde(companyId, v2.versionId).catch(async () => {
    await autorizarVersion(companyId, v2.versionId);
    return nuevaVersionDesde(companyId, v2.versionId);
  });
  const contM = await contenidoDeVersion(companyId, vMerma.versionId);
  for (const i of contM.insumos) await query(`DELETE FROM receta_insumos WHERE id = $1`, [i.id]);
  await agregarInsumo(companyId, vMerma.versionId,
    { productId: idAlambre, cantidad: 100, unidad: 'KGM', mermaPct: 3 });

  const sM = await simular(companyId, vMerma.versionId, 13850);
  check('100 kg netos con 3% piden surtir 103.092784',
        sM.insumos[0].cantidadASurtir === '103.092784', sM.insumos[0].cantidadASurtir);
  check('y NO 103, que dejaria el lote corto',
        sM.insumos[0].cantidadASurtir !== '103');
  check('la cantidad neta sigue siendo 100',
        sM.insumos[0].cantidadNeta === '100', sM.insumos[0].cantidadNeta);

  let mermaMala = false;
  try {
    await agregarInsumo(companyId, vMerma.versionId,
      { productId: idRebaba, cantidad: 1, unidad: 'KGM', mermaPct: 97 });
  } catch (e: any) { mermaMala = /RENDIMIENTO|0 a 95/i.test(e.message); }
  check('una merma de 97 se rechaza y explica el error tipico', mermaMala);

  // =====================================================================
  console.log('\n5. El zapato: el semiterminado entra a su costo de fabricacion');
  const idHule   = await producto(companyId, 'ENS-HULE', 'Hule para suela', 'KGM', 45);
  const idSuela  = await producto(companyId, 'ENS-SUELA', 'Suela del 26', 'H87', 14);
  const idPiel   = await producto(companyId, 'ENS-PIEL', 'Piel', 'MTK', 320);
  const idZapato = await producto(companyId, 'ENS-ZAPATO', 'Zapato caballero', 'H87', null);

  // Receta de la suela: 100 kg de hule -> 270 pares
  const rSuela = await crearReceta(companyId, {
    productId: idSuela, nombre: 'Suela del 26', cantidadBase: 270, unidadBase: 'H87',
  });
  await agregarInsumo(companyId, rSuela.versionId,
    { productId: idHule, cantidad: 100, unidad: 'KGM' });
  await autorizarVersion(companyId, rSuela.versionId);

  const sSuela = await simular(companyId, rSuela.versionId, 270);
  // 100 kg x 45 = 4500 ; / 270 = 16.666667
  check('la suela cuesta 16.666667 de material', sSuela.costoUnitario === '16.666667',
        String(sSuela.costoUnitario));

  // Receta del zapato: lleva SUELAS, no hule
  const rZap = await crearReceta(companyId, {
    productId: idZapato, nombre: 'Zapato caballero', cantidadBase: 264, unidadBase: 'H87',
  });
  await agregarInsumo(companyId, rZap.versionId,
    { productId: idSuela, cantidad: 270, unidad: 'H87' });
  await agregarInsumo(companyId, rZap.versionId,
    { productId: idPiel, cantidad: 37.8, unidad: 'MTK' });

  const sZap = await simular(companyId, rZap.versionId, 264);
  const renSuela = sZap.insumos.find((i: any) => i.sku === 'ENS-SUELA')!;

  check('la suela entra a su COSTO DE FABRICACION, no al de inventario',
        renSuela.origenCosto === 'fabricado', renSuela.origenCosto);
  check('que es 16.666667 y no los 14 del inventario',
        renSuela.costoUnitario === '16.666667', String(renSuela.costoUnitario));
  check('y la nota lo dice',
        sZap.notasCosto.some((n: string) => n.includes('ENS-SUELA') && n.includes('fabrica')),
        sZap.notasCosto.join(' | '));
  check('el hule NO aparece en el desglose del zapato',
        !sZap.insumos.some((i: any) => i.sku === 'ENS-HULE'),
        sZap.insumos.map((i: any) => i.sku).join(', '));
  // 270 x 16.666667 = 4500.00009 ; + 37.8 x 320 = 12096 -> 16596.00009
  check('los materiales del zapato suman bien',
        Math.abs(Number(sZap.costoMateriales) - 16596) < 0.01, sZap.costoMateriales);

  // =====================================================================
  console.log('\n6. Ciclos: lo que impide colgarse');
  let cicloDirecto = false;
  try {
    await nuevaVersionDesde(companyId, rZap.versionId).catch(() => null);
    await agregarInsumo(companyId, rZap.versionId,
      { productId: idZapato, cantidad: 1, unidad: 'H87' });
  } catch (e: any) { cicloDirecto = /círculo|sí mismo/i.test(e.message); }
  check('un producto no puede ser insumo de su propia receta', cicloDirecto);

  let cicloIndirecto = false;
  try {
    // La suela llevaria zapatos: zapato -> suela -> zapato
    const vS = await nuevaVersionDesde(companyId, rSuela.versionId);
    await agregarInsumo(companyId, vS.versionId,
      { productId: idZapato, cantidad: 1, unidad: 'H87' });
  } catch (e: any) { cicloIndirecto = /círculo/i.test(e.message); }
  check('NI DANDO UN RODEO: zapato lleva suela, suela no puede llevar zapato',
        cicloIndirecto);

  // =====================================================================
  console.log('\n7. Versiones: lo autorizado no se edita');
  let noEditable = false;
  try {
    await agregarInsumo(companyId, rSuela.versionId,
      { productId: idPiel, cantidad: 1, unidad: 'MTK' });
  } catch (e: any) { noEditable = /autorizada y no se edita/i.test(e.message); }
  check('una version AUTORIZADA se niega a cambiar', noEditable);

  const vers = await versionesDe(companyId, rSuela.recetaId);
  check('las versiones se listan de la nueva a la vieja',
        vers.length >= 2 && vers[0].version > vers[1].version,
        vers.map((v: any) => `v${v.version}:${v.estado}`).join(' '));
  check('solo una esta AUTORIZADA',
        vers.filter((v: any) => v.estado === 'AUTORIZADA').length === 1,
        vers.map((v: any) => v.estado).join(', '));

  let sinInsumos = false;
  try {
    const vacia = await crearReceta(companyId, {
      productId: idPiel, nombre: 'Receta vacia', cantidadBase: 1, unidadBase: 'MTK' });
    await autorizarVersion(companyId, vacia.versionId);
  } catch (e: any) { sinInsumos = /ningún material/i.test(e.message); }
  check('no se autoriza una receta sin materiales', sinInsumos);

  let principalProtegida = false;
  try {
    const cz = await contenidoDeVersion(companyId, rZap.versionId);
    const pri = cz.salidas.find((s: any) => s.tipo === 'PRINCIPAL')!;
    await quitarSalida(companyId, rZap.versionId, pri.id);
  } catch (e: any) { principalProtegida = /no se quita/i.test(e.message); }
  check('la salida principal no se puede quitar', principalProtegida);

  // =====================================================================
  console.log('\n8. Sin costo no se inventa cero');
  /* Nunca comprado: costo en 0 y sin existencia, que es como nace un producto.
   * Aqui se ponia NULL, que la base no produce nunca, y por eso el ensayo pasaba
   * mientras en la vida real salia un costo de cero. */
  await producto(companyId, 'ENS-PIEL', 'Piel', 'MTK', 0);

  const sSin = await simular(companyId, rZap.versionId, 264);
  const renPiel = sSin.insumos.find((i: any) => i.sku === 'ENS-PIEL')!;
  check('un material sin costo deja la simulacion incompleta', sSin.completa === false);
  check('sin costo unitario', sSin.costoUnitario === null, String(sSin.costoUnitario));
  check('y el renglon dice por que', /no tiene costo/i.test(renPiel.problema || ''),
        renPiel.problema || '');
  check('el costo del renglon es null, NO cero', renPiel.costoTotal === null,
        String(renPiel.costoTotal));

  await query(`UPDATE products SET last_cost = 320 WHERE sku = 'ENS-PIEL' AND company_id = $1`,
    [companyId]);
  const sUlt = await simular(companyId, rZap.versionId, 264);
  check('AGOTADO pero comprado antes: se usa la ultima compra, y se dice',
        sUlt.completa === true
        && sUlt.notasCosto.some((n: string) => /ENS-PIEL: .*última compra/.test(n)),
        sUlt.notasCosto.join(' | '));

  // =====================================================================
  console.log('\n9. Con costeo por CAPAS, el promedio es PONDERADO');
  const alm = await query<any>(
    `SELECT id FROM warehouses WHERE company_id = $1 AND deleted_at IS NULL LIMIT 1`, [companyId]);
  if (!alm.rows[0]) check('hay un almacen con que probar las capas', false);
  else {
    /* 100 m2 a $30 y 300 a $40: lo que se consumiria cuesta 37.50, no 35. */
    try {
      await query(`UPDATE companies SET inventory_costing_method = 'CAPAS' WHERE id = $1`, [companyId]);
      for (const [cuanto, costo] of [[100, 30], [300, 40]]) {
        await query(
          `INSERT INTO stock_cost_layers (company_id, warehouse_id, product_id, quantity_remaining, unit_cost)
           VALUES ($1,$2,$3,$4,$5)`, [companyId, alm.rows[0].id, idPiel, cuanto, costo]);
      }
      const sCap = await simular(companyId, rZap.versionId, 264);
      const piel = sCap.insumos.find((i: any) => i.sku === 'ENS-PIEL')!;
      check('100 a $30 y 300 a $40 son $37.50 el metro',
            Number(piel.costoTotal) / Number(piel.cantidadInventario) === 37.5,
            `${piel.costoTotal} / ${piel.cantidadInventario}`);
      check('y avisa que las capas estan dispersas',
            sCap.notasCosto.some((n: string) => /van de 30\.0000 a 40\.0000/.test(n)),
            sCap.notasCosto.join(' | '));
    } finally {
      await query(`UPDATE companies SET inventory_costing_method = $2 WHERE id = $1`,
        [companyId, emp.rows[0].inventory_costing_method]);
      await query(`DELETE FROM stock_cost_layers WHERE product_id = $1`, [idPiel]);
    }
  }

  // =====================================================================
  console.log('\n10. Aislamiento');
  const otra = await query<any>(
    `SELECT id FROM companies WHERE id <> $1 AND deleted_at IS NULL LIMIT 1`, [companyId]);
  if (otra.rows[0]) {
    const ajenas = await recetasDe(otra.rows[0].id);
    check('otra empresa no ve estas recetas',
          !ajenas.some((r: any) => r.sku?.startsWith('ENS-')),
          ajenas.map((r: any) => r.sku).join(', '));
    let negó = false;
    try { await contenidoDeVersion(otra.rows[0].id, rZap.versionId); }
    catch (e: any) { negó = /no existe en esta empresa/i.test(e.message); }
    check('ni puede abrir una version ajena', negó);
  } else {
    console.log('   (solo hay una empresa)');
  }

  // --- Limpieza -----------------------------------------------------------
  await query(
    `DELETE FROM recetas WHERE company_id = $1 AND product_id IN
       (SELECT id FROM products WHERE company_id = $1 AND sku = ANY($2))`,
    [companyId, SKUS]);
  await query(
    `DELETE FROM producto_equivalencias WHERE company_id = $1 AND product_id IN
       (SELECT id FROM products WHERE company_id = $1 AND sku = ANY($2))`,
    [companyId, SKUS]);
  await query(`DELETE FROM products WHERE company_id = $1 AND sku = ANY($2)`,
              [companyId, SKUS]);

  console.log('\n' + '='.repeat(60));
  if (fallos.length === 0) console.log(`Todo bien: ${ok} comprobaciones.`);
  else {
    console.log(`${ok} bien, ${fallos.length} MAL:`);
    fallos.forEach((f) => console.log(`  - ${f}`));
    process.exitCode = 1;
  }
}

main()
  .catch((e) => { console.error('\nEl ensayo reviento:', e); process.exitCode = 1; })
  .finally(() => closePool());
