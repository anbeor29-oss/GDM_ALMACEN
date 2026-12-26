/**
 * Ensayo de unidades y equivalencias contra Postgres de verdad.
 *
 *  Las pruebas de jest usan fixtures escritas a mano, asi que no prueban lo
 *  que el DRIVER devuelve. NUMERIC(24,12) llega como STRING en node-postgres,
 *  y si el codigo hace Number() sin querer, el factor pierde decimales y nadie
 *  se entera hasta que un costo no cuadra.
 *
 *  Correr:  npx ts-node scripts/ensayo/unidades.ts
 */

import * as path from 'path';
import * as dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

import { query, closePool } from '../../src/config/database';
import {
  catalogoUnidades, unidad, guardarEquivalencia, equivalenciasDe,
  guardarPresentacion, presentacionesDe, borrarPresentacion,
  convertirDeProducto, fichaUnidades,
} from '../../src/modules/produccion/unidades.service';
import { ConversionImposible,
         convertirMismaMagnitud as convertirUnidad }
  from '../../src/modules/produccion/unidades';

let ok = 0;
let fallos: string[] = [];

function check(nombre: string, condicion: boolean, detalle = '') {
  if (condicion) { ok++; console.log(`   OK  ${nombre}`); }
  else { fallos.push(`${nombre}${detalle ? ` — ${detalle}` : ''}`); console.log(`  MAL  ${nombre}  ${detalle}`); }
}

async function main() {
  console.log('\n=== ENSAYO: unidades y equivalencias ===\n');

  // --- 1. Catalogo global --------------------------------------------------
  console.log('1. Catalogo global');
  const cat = await catalogoUnidades();
  check('las ocho magnitudes estan', cat.magnitudes.length === 8,
        `hay ${cat.magnitudes.length}`);
  check('31 unidades sembradas', cat.total === 31, `hay ${cat.total}`);

  const masa = cat.magnitudes.find((m) => m.magnitud === 'MASA');
  check('la base de MASA es KGM', masa?.base === 'KGM', masa?.base);
  check('MASA sale primero la base', masa?.unidades[0]?.codigo === 'KGM');

  // --- 2. EL TIPO DEL DRIVER: lo que jest no puede ver --------------------
  console.log('\n2. Tipos que devuelve el driver');
  const lbr = await unidad('LBR');
  check('factorBase llega como string', typeof lbr?.factorBase === 'string',
        `llego ${typeof lbr?.factorBase}`);
  /* Se compara la CIFRA, no el texto: el driver quita los ceros de relleno, asi
   * que llega '0.45359237' y no '0.453592370000'. Comparar el texto haria
   * fallar una prueba de algo que esta bien. */
  check('y conserva el valor exacto', Number(lbr?.factorBase) === 0.45359237,
        lbr?.factorBase);

  const hp = await unidad('HP');
  check('HP conserva sus nueve decimales', Number(hp?.factorBase) === 0.745699872,
        hp?.factorBase);
  check('HP no tiene clave del SAT, y es correcto', hp?.claveSat === null);

  /* ESTE ES EL HALLAZGO DEL ENSAYO: para numeros muy chicos el driver
   * devuelve NOTACION CIENTIFICA ('2.77778e-7'). Si la aritmetica no la
   * aceptara, reventaria aqui y en ninguna prueba con fixtures escritas a
   * mano. Por eso aEntero() la digiere. */
  const jou = await unidad('JOU');
  check('un factor muy chico no se pierde', Number(jou?.factorBase) === 2.77778e-7,
        jou?.factorBase);
  check('la aritmetica digiere la notacion cientifica del driver',
        (() => {
          try {
            // 3.6 millones de joules tienen que dar ~1 kWh
            const r = convertirUnidad('3600000', jou!, { ...jou!, codigo: 'KWH', factorBase: '1' });
            return Math.abs(Number(r.cantidad) - 1) < 0.0001;
          } catch { return false; }
        })(),
        `factorBase crudo: ${jou?.factorBase}`);

  check('unidad desconocida devuelve null', (await unidad('XYZ')) === null);
  check('minusculas tambien encuentran', (await unidad('kgm'))?.codigo === 'KGM');

  // --- 3. Empresa y producto de prueba ------------------------------------
  console.log('\n3. Producto de ensayo');
  const emp = await query<any>(
    `SELECT id, business_name FROM companies WHERE deleted_at IS NULL ORDER BY created_at LIMIT 1`);
  if (!emp.rows[0]) { console.log('   (no hay empresas; se omite el resto)'); return; }
  const companyId = emp.rows[0].id;

  const prod = await query<any>(
    `SELECT id, sku, name FROM products WHERE company_id = $1 AND deleted_at IS NULL LIMIT 1`,
    [companyId]);
  if (!prod.rows[0]) { console.log('   (no hay productos; se omite el resto)'); return; }
  const productId = prod.rows[0].id;
  console.log(`   empresa ${emp.rows[0].business_name} / producto ${prod.rows[0].sku}`);

  // Limpiar lo que un ensayo anterior haya dejado.
  await query(`DELETE FROM producto_equivalencias WHERE company_id=$1 AND product_id=$2`,
              [companyId, productId]);
  await query(`DELETE FROM producto_presentaciones WHERE company_id=$1 AND product_id=$2`,
              [companyId, productId]);

  // --- 4. El aviso frena antes de guardar ---------------------------------
  console.log('\n4. El validador de orden de magnitud');
  const malo = await guardarEquivalencia(companyId, productId, {
    magnitudDe: 'MASA', magnitudA: 'SUPERFICIE', factor: '36800',
    ejemplo: { cantidad: '0.24', unidad: 'm2', nombre: 'bolsa' },
  });
  check('un gramaje absurdo NO se guarda solo', malo.guardada === false);
  check('y dice que revisar', malo.aviso.nivel === 'revisar');
  check('con la comprobacion en gramos', !!malo.aviso.comprobacion,
        malo.aviso.comprobacion || '(vacia)');

  const sinGuardar = await equivalenciasDe(companyId, productId);
  check('de verdad no entro a la base', sinGuardar.length === 0,
        `hay ${sinGuardar.length}`);

  // --- 5. Guardar de verdad ------------------------------------------------
  console.log('\n5. Guardar la equivalencia');
  const bueno = await guardarEquivalencia(companyId, productId, {
    magnitudDe: 'MASA', magnitudA: 'PIEZA', factor: '0.0035',
    descripcion: 'peso de un tornillo 1/4 x 1"',
    fuente: 'ensayo automatizado',
  });
  check('un factor normal se guarda', bueno.guardada === true);
  check('no cerro nada porque no habia', bueno.cerroAnterior === false);

  const eqs = await equivalenciasDe(companyId, productId);
  check('se lee de vuelta', eqs.length === 1, `hay ${eqs.length}`);
  check('EL FACTOR CONSERVA SU VALOR', Number(eqs[0]?.factor) === 0.0035,
        eqs[0]?.factor);
  check('la fecha viene en DD/MM/AAAA',
        /^\d{2}\/\d{2}\/\d{4}$/.test(eqs[0]?.vigenteDesde || ''),
        eqs[0]?.vigenteDesde);
  check('vigenteHasta es null mientras este vigente', eqs[0]?.vigenteHasta === null);

  // --- 6. La conversion, ya con la base de por medio ----------------------
  console.log('\n6. Conversion leyendo de la base');
  const r1 = await convertirDeProducto(companyId, productId, '50', 'KGM', 'H87', 2);
  check('50 kg dan 14285.71 piezas', r1.cantidad === '14285.71', r1.cantidad);
  check('y dice que uso una equivalencia', r1.usoEquivalencia === true);

  const r2 = await convertirDeProducto(companyId, productId, '1', 'KGM', 'GRM');
  check('dentro de la magnitud no pide nada', r2.cantidad === '1000' && !r2.usoEquivalencia,
        r2.cantidad);

  let frenó = false;
  try {
    await convertirDeProducto(companyId, productId, '50', 'KGM', 'LTR');
  } catch (e: any) {
    frenó = e instanceof ConversionImposible;
    check('sin densidad, SE DETIENE', frenó);
    check('y dice que magnitudes faltan',
          e.faltaEquivalencia?.de === 'MASA' && e.faltaEquivalencia?.a === 'VOLUMEN',
          JSON.stringify(e.faltaEquivalencia));
  }
  if (!frenó) check('sin densidad, SE DETIENE', false, 'convirtio sin tener el factor');

  // --- 7. Los DOS casos de reemplazo, que no son el mismo ------------------
  //
  // (a) CORRECCION del mismo dia: el factor se capturo hoy y se vuelve a
  //     capturar hoy. No hubo dos factores vigentes, hubo un error de
  //     captura. Cerrarlo «ayer» dejaria vigente_hasta antes de
  //     vigente_desde, que el CHECK rechaza -asi reventaba este ensayo la
  //     primera vez-.
  //
  // (b) CAMBIO HISTORICO: el factor llevaba dias en uso. Se cierra con fecha
  //     y queda en el historial, porque hay lotes costeados con el.
  console.log('\n7a. Correccion el mismo dia');
  const correccion = await guardarEquivalencia(companyId, productId, {
    magnitudDe: 'MASA', magnitudA: 'PIEZA', factor: '0.0036',
    fuente: 'repesado el mismo dia',
  });
  check('se guarda el nuevo', correccion.guardada === true);
  check('toco el anterior', correccion.cerroAnterior === true);
  check('y sabe que fue CORRECCION, no cambio', correccion.fueCorreccion === true);

  const vigentes = await equivalenciasDe(companyId, productId);
  check('solo queda uno vigente', vigentes.length === 1, `hay ${vigentes.length}`);
  check('y es el nuevo', Number(vigentes[0]?.factor) === 0.0036, vigentes[0]?.factor);

  const trasCorreccion = await equivalenciasDe(companyId, productId, { historial: true });
  check('la correccion NO finge haber estado vigente un dia',
        trasCorreccion.length === 1, `el historial muestra ${trasCorreccion.length}`);

  console.log('\n7b. Cambio de un factor que ya llevaba dias');
  // Se envejece el vigente para que el caso sea el otro.
  await query(
    `UPDATE producto_equivalencias SET vigente_desde = CURRENT_DATE - 30
      WHERE company_id=$1 AND product_id=$2 AND vigente_hasta IS NULL AND deleted_at IS NULL`,
    [companyId, productId]);

  const cambio = await guardarEquivalencia(companyId, productId, {
    magnitudDe: 'MASA', magnitudA: 'PIEZA', factor: '0.0038',
    fuente: 'cambio de proveedor',
  });
  check('se guarda', cambio.guardada === true);
  check('cerro el anterior', cambio.cerroAnterior === true);
  check('y NO es correccion: es un cambio real', cambio.fueCorreccion === false);

  const todas = await equivalenciasDe(companyId, productId, { historial: true });
  check('ahora SI hay dos en el historial', todas.length === 2, `hay ${todas.length}`);
  const cerrada = todas.find((e) => e.vigenteHasta !== null);
  check('el viejo quedo con fecha de cierre', !!cerrada?.vigenteHasta,
        cerrada?.vigenteHasta || '(sin fecha)');
  check('en DD/MM/AAAA', /^\d{2}\/\d{2}\/\d{4}$/.test(cerrada?.vigenteHasta || ''),
        cerrada?.vigenteHasta || '');
  check('y conserva su factor original', Number(cerrada?.factor) === 0.0036,
        cerrada?.factor);
  check('el vigente es el nuevo',
        Number(todas.find((e) => e.vigenteHasta === null)?.factor) === 0.0038);

  // --- 8. El indice unico de verdad impide dos vigentes -------------------
  console.log('\n8. El indice unico (no solo el codigo)');
  let bloqueó = false;
  try {
    await query(
      `INSERT INTO producto_equivalencias (company_id, product_id, magnitud_de, magnitud_a, factor)
       VALUES ($1,$2,'MASA','PIEZA','0.009')`, [companyId, productId]);
  } catch (e: any) {
    bloqueó = e.code === '23505';
  }
  check('la BASE rechaza un segundo factor vigente', bloqueó,
        bloqueó ? '' : 'entro un duplicado');

  // --- 9. Presentaciones ---------------------------------------------------
  console.log('\n9. Presentaciones');
  const par = await guardarPresentacion(companyId, productId,
    { nombre: 'Par', piezas: 2, claveSat: 'PR' });
  check('el par se guarda con su clave del SAT', !!par.id);

  const millar = await guardarPresentacion(companyId, productId,
    { nombre: 'Millar', piezas: 1000, claveSat: 'H85' });
  check('y el millar tambien', !!millar.id);

  let claveMala = false;
  try {
    await guardarPresentacion(companyId, productId,
      { nombre: 'Inventada', piezas: 10, claveSat: 'ZZZ' });
  } catch (e: any) {
    claveMala = /no esta en el catalogo/i.test(e.message);
  }
  check('una clave que el SAT no tiene se rechaza', claveMala);

  let dup = false;
  try {
    await guardarPresentacion(companyId, productId, { nombre: 'par', piezas: 2 });
  } catch (e: any) {
    dup = /ya tiene una presentacion/i.test(e.message);
  }
  check('no deja dos con el mismo nombre (ni cambiando mayusculas)', dup);

  const pres = await presentacionesDe(companyId, productId);
  check('se leen ordenadas por piezas', pres.length === 2 && pres[0].nombre === 'Par',
        pres.map((p) => p.nombre).join(', '));
  check('piezas llega como string', typeof pres[0].piezas === 'string' && Number(pres[0].piezas) === 2,
        pres[0].piezas);

  check('borrar es logico, no fisico',
        (await borrarPresentacion(companyId, par.id)).borrada === true);
  check('y desaparece de la lista', (await presentacionesDe(companyId, productId)).length === 1);

  // --- 10. La ficha del producto ------------------------------------------
  console.log('\n10. Ficha del producto');
  const ficha = await fichaUnidades(companyId, productId);
  check('trae el producto', ficha.producto.id === productId);
  check('dice si la unidad del producto es reconocida',
        typeof ficha.unidad.reconocida === 'boolean');
  check('trae equivalencias y presentaciones',
        Array.isArray(ficha.equivalencias) && Array.isArray(ficha.presentaciones));

  // --- 11. Aislamiento entre empresas -------------------------------------
  console.log('\n11. Aislamiento');
  const otra = await query<any>(
    `SELECT id FROM companies WHERE id <> $1 AND deleted_at IS NULL LIMIT 1`, [companyId]);
  if (otra.rows[0]) {
    const ajenas = await equivalenciasDe(otra.rows[0].id, productId);
    check('otra empresa no ve estas equivalencias', ajenas.length === 0,
          `vio ${ajenas.length}`);
    let negó = false;
    try {
      await guardarEquivalencia(otra.rows[0].id, productId,
        { magnitudDe: 'MASA', magnitudA: 'PIEZA', factor: '0.5' });
    } catch (e: any) { negó = /no existe en esta empresa/i.test(e.message); }
    check('y no puede escribir sobre un producto ajeno', negó);
  } else {
    console.log('   (solo hay una empresa; no se puede probar el aislamiento)');
  }

  // --- Limpieza ------------------------------------------------------------
  await query(`DELETE FROM producto_equivalencias WHERE company_id=$1 AND product_id=$2`,
              [companyId, productId]);
  await query(`DELETE FROM producto_presentaciones WHERE company_id=$1 AND product_id=$2`,
              [companyId, productId]);

  console.log('\n' + '='.repeat(60));
  if (fallos.length === 0) {
    console.log(`Todo bien: ${ok} comprobaciones.`);
  } else {
    console.log(`${ok} bien, ${fallos.length} MAL:`);
    fallos.forEach((f) => console.log(`  - ${f}`));
    process.exitCode = 1;
  }
}

main()
  .catch((e) => { console.error('\nEl ensayo reviento:', e); process.exitCode = 1; })
  .finally(() => closePool());
