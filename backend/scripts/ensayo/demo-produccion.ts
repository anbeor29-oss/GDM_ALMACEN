/**
 * Ensayo contra Postgres de la demo de Producción y de la plantilla de cuentas.
 *   1. crear la demo: empresa, usuario ADMIN, 11 cuentas, almacén y existencias
 *   2. una póliza en la demo (para que borrar tenga que pasar por el candado de cuadre)
 *   3. borrar: guarda la plantilla, borra empresa, usuario, kardex y pólizas
 *   4. aplicar la plantilla en OTRA empresa: propone, crea con SU máscara y asigna
 *   5. candados: no borra lo que no es demo, ni con otros usuarios; no acepta cuentas ajenas
 *   6. crear otra vez usa la plantilla
 * Todo inventado; se limpia al final.
 * Correr:  TS_NODE_TRANSPILE_ONLY=true npx ts-node scripts/ensayo/demo-produccion.ts
 */
import * as path from 'path';
import * as dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
process.env.PGOPTIONS = '-c TimeZone=UTC';
import { query, closePool } from '../../src/config/database';
import * as demo from '../../src/modules/produccion/demo-produccion.service';
import * as plantillas from '../../src/modules/accounting/plantillas-cuentas.service';
import { activarContabilidad } from '../../src/modules/accounting/catalogo.service';
import { crearPoliza } from '../../src/modules/accounting/polizas.service';
import { ROLES } from '../../src/modules/produccion/contabilidad';

let ok = 0; const fallos: string[] = [];
const check = (n: string, c: boolean, d: any = '') => { if (c) { ok++; console.log(`   OK  ${n}`); } else { fallos.push(n); console.log(`  MAL  ${n}  ${typeof d === 'string' ? d : JSON.stringify(d)}`); } };
const queDice = async (fn: () => Promise<any>) => { try { await fn(); return ''; } catch (e: any) { return e.message || String(e); } };
const RFC = 'DPE010101AA1', EMAIL = 'ensayo-demoprod@demo.test';    // inventados, distintos de la demo real
const RFC_OTRA = 'OTE010101BB2', RFC_AJENA = 'AJE010101CC3';

async function limpiar() {
  for (const r of [RFC, RFC_OTRA, RFC_AJENA]) {
    const e = (await query<any>(`SELECT id FROM companies WHERE rfc=$1`, [r])).rows[0];
    if (!e) continue;
    await demo.borrarEmpresaCompleta(e.id);
  }
  await query(`DELETE FROM users WHERE LOWER(email) IN ($1,'otro@demo.test')`, [EMAIL]);
  await query(`DELETE FROM plantillas_cuentas WHERE clave='PRODUCCION' AND origen_rfc=$1`, [RFC]);
}
const asignadas = async (cid: string) => (await query<any>(
  `SELECT f.agrupador, a.codigo, a.nombre, a.codigo_agrupador FROM accounting_cuentas_fijas f JOIN accounting_accounts a ON a.id=f.account_id
    WHERE f.company_id=$1 AND f.agrupador LIKE 'PROD\\_%' ORDER BY f.agrupador`, [cid])).rows;

async function main() {
  await limpiar();
  const habia = await plantillas.obtenerPlantilla('PRODUCCION');
  if (habia) {
    /* Una plantilla guardada de verdad no se pisa con la de un ensayo. */
    console.log(`Ya hay una plantilla de Producción (de ${habia.origen_rfc}, ${habia.guardada}): el ensayo no corre para no pisarla.`);
    process.exitCode = 1; return;
  }

  console.log('— 1. Crear la demo');
  const r1 = await demo.crearDemo({ rfc: RFC, email: EMAIL, passwordHash: 'x'.repeat(60) });
  const cid = r1.companyId;
  const a1 = await asignadas(cid);
  check('las 11 cuentas de Producción quedan asignadas', a1.length === 11, { a1, avisos: r1.avisos });
  check('sin avisos', r1.avisos.length === 0, r1.avisos);
  check('las subcuentas nuevas heredan el agrupador del padre', a1.every((x: any) => !!x.codigo_agrupador), a1);
  const u = (await query<any>(`SELECT role, work_group, company_id FROM users WHERE LOWER(email)=$1`, [EMAIL])).rows[0];
  check('usuario ADMIN de la demo (todas las capacidades, también produccion:costos)', u?.role === 'ADMIN' && u.company_id === cid, u);
  const emp = (await query<any>(`SELECT modulos_habilitados, timbrado_ambiente FROM companies WHERE id=$1`, [cid])).rows[0];
  check('módulos con Producción y ambiente PRUEBAS', emp.modulos_habilitados.includes('produccion') && emp.timbrado_ambiente === 'PRUEBAS', emp);
  const st = (await query<any>(`SELECT p.sku, ws.quantity::float q FROM warehouse_stock ws JOIN products p ON p.id=ws.product_id WHERE p.company_id=$1 ORDER BY 1`, [cid])).rows;
  check('existencias de la harina y el azúcar', JSON.stringify(st) === JSON.stringify([{ sku: 'DEMO-AZUCAR', q: 100 }, { sku: 'DEMO-HARINA', q: 200 }]), st);
  const r1b = await demo.crearDemo({ rfc: RFC, email: EMAIL, passwordHash: 'y'.repeat(60) });
  const st2 = (await query<any>(`SELECT SUM(ws.quantity)::float q FROM warehouse_stock ws JOIN products p ON p.id=ws.product_id WHERE p.company_id=$1`, [cid])).rows[0];
  check('correrlo dos veces no duplica cuentas ni existencias', r1b.companyId === cid && (await asignadas(cid)).length === 11 && st2.q === 300, st2);

  console.log('— 2. Una póliza en la demo');
  const mp = a1.find((x: any) => x.agrupador === 'PROD_MP');
  const pep = a1.find((x: any) => x.agrupador === 'PROD_PEP');
  const ids = (await query<any>(`SELECT id, codigo FROM accounting_accounts WHERE company_id=$1 AND codigo = ANY($2)`, [cid, [mp.codigo, pep.codigo]])).rows;
  const idDe = (c: string) => ids.find((x: any) => x.codigo === c).id;
  await crearPoliza(cid, { tipo: 'DIARIO', fecha: '2026-12-29', concepto: 'Ensayo demo', origen: 'MANUAL',
    lineas: [{ account_id: idDe(pep.codigo), cargo: 50, concepto: 'x' }, { account_id: idDe(mp.codigo), abono: 50, concepto: 'x' }] } as any);

  /* Lo que el usuario hará en la demo: receta, orden con consumo y una venta en caja.
   * Son las tablas con llave SIN cascada hacia productos y almacenes. */
  const prod = async (sku: string) => (await query<any>(`SELECT id FROM products WHERE company_id=$1 AND sku=$2`, [cid, sku])).rows[0].id;
  const alm = (await query<any>(`SELECT id FROM warehouses WHERE company_id=$1`, [cid])).rows[0].id;
  const gal = await prod('DEMO-GALLETA'), har = await prod('DEMO-HARINA');
  const rec = (await query<any>(`INSERT INTO recetas (company_id, product_id, nombre, cantidad_base, unidad_base) VALUES ($1,$2,'Galleta ensayo',1,'H87') RETURNING id`, [cid, gal])).rows[0].id;
  const ver = (await query<any>(`INSERT INTO receta_versiones (company_id, receta_id, version) VALUES ($1,$2,1) RETURNING id`, [cid, rec])).rows[0].id;
  const ord = (await query<any>(`INSERT INTO ordenes_produccion (company_id, folio, receta_id, version_id, product_id, cantidad, unidad, almacen_insumos_id, almacen_terminado_id)
     VALUES ($1,'OP-ENS-1',$2,$3,$4,10,'H87',$5,$5) RETURNING id`, [cid, rec, ver, gal, alm])).rows[0].id;
  await query(`INSERT INTO orden_consumos (company_id, orden_id, product_id, warehouse_id, cantidad, unidad_almacen, clave_evento) VALUES ($1,$2,$3,$4,2,'KGM','ens-1')`, [cid, ord, har, alm]);
  const venta = (await query<any>(`INSERT INTO pos_sales (company_id, warehouse_id, folio) VALUES ($1,$2,1) RETURNING id`, [cid, alm])).rows[0].id;
  await query(`INSERT INTO pos_sale_items (pos_sale_id, product_id, quantity, unit_price) VALUES ($1,$2,1,30)`, [venta, gal]);

  console.log('— 5a. Candados de borrar');
  await query(`INSERT INTO users (email, password_hash, first_name, last_name, role, company_id) VALUES ('otro@demo.test','x','Otro','Usuario','USER',$1)`, [cid]);
  check('no borra si la demo tiene otro usuario', /otros usuarios/.test(await queDice(() => demo.borrarDemo({ rfc: RFC, email: EMAIL }))));
  await query(`DELETE FROM users WHERE email='otro@demo.test'`);
  const ajena = (await query<any>(`INSERT INTO companies (rfc, business_name) VALUES ($1,'EMPRESA REAL DE ENSAYO') RETURNING id`, [RFC_AJENA])).rows[0].id;
  check('no borra una empresa que no se llama como la demo', /no es la demo/.test(await queDice(() => demo.borrarDemo({ rfc: RFC_AJENA }))));
  check('ni la usa para crear la demo encima', /no es la demo/.test(await queDice(() => demo.crearDemo({ rfc: RFC_AJENA, email: 'z@demo.test', passwordHash: 'x' }))));

  console.log('— 3. Borrar la demo (guarda la plantilla)');
  const b = await demo.borrarDemo({ rfc: RFC, email: EMAIL });
  check('plantilla guardada con las 11', /11 cuenta/.test(b.lineas.join(' ')) && b.avisos.length === 0, b);
  check('la empresa, sus pólizas, kardex y cuentas ya no existen',
    !(await demo.empresaDemo(RFC)) && (await query(`SELECT 1 FROM journal_entries WHERE company_id=$1`, [cid])).rowCount === 0
    && (await query(`SELECT 1 FROM inventory_movements WHERE company_id=$1`, [cid])).rowCount === 0
    && (await query(`SELECT 1 FROM accounting_accounts WHERE company_id=$1`, [cid])).rowCount === 0);
  check('el usuario tampoco', (await query(`SELECT 1 FROM users WHERE LOWER(email)=$1`, [EMAIL])).rowCount === 0);
  check('se llevó también la receta, la orden, su consumo y la venta en caja',
    (await query(`SELECT 1 FROM ordenes_produccion WHERE company_id=$1 UNION ALL SELECT 1 FROM orden_consumos WHERE company_id=$1
                  UNION ALL SELECT 1 FROM recetas WHERE company_id=$1 UNION ALL SELECT 1 FROM pos_sales WHERE company_id=$1`, [cid])).rowCount === 0
    && (await query(`SELECT 1 FROM pos_sale_items WHERE pos_sale_id=$1`, [venta])).rowCount === 0, b.lineas);
  const pl = await plantillas.obtenerPlantilla('PRODUCCION');
  check('la plantilla viaja por nombre y agrupador, sin números de cuenta',
    pl.renglones.length === 11 && pl.renglones.every((r: any) => r.nombre_cuenta && r.padre_nombre && !('codigo' in r)), pl.renglones[0]);
  check('y en el orden de los papeles', pl.renglones.map((r: any) => r.rol).join() === ROLES.map((r) => r.rol).join());

  console.log('— 4. Aplicar la plantilla en OTRA empresa');
  const otra = (await query<any>(`INSERT INTO companies (rfc, business_name) VALUES ($1,'OTRA DE ENSAYO') RETURNING id`, [RFC_OTRA])).rows[0].id;
  await activarContabilidad(otra, { anio: 2026, sembrarCatalogo: true, hastaNivel: 2 });
  const prop = await plantillas.propuestaPlantilla(otra, 'PRODUCCION');
  const estados = prop.renglones.map((r: any) => r.estado);
  check('propone CREAR cada subcuenta bajo el padre equivalente', estados.every((e: string) => e === 'CREAR'), estados);
  check('la propuesta NO crea nada', (await asignadas(otra)).length === 0);
  await activarContabilidad(ajena, { anio: 2026, sembrarCatalogo: true, hastaNivel: 2 });
  const padreAjeno = (await query<any>(`SELECT id FROM accounting_accounts WHERE company_id=$1 LIMIT 1`, [ajena])).rows[0].id;
  check('una cuenta de otra empresa se rechaza (y no aplica nada)',
    /no es de esta empresa/.test(await queDice(() => plantillas.aplicarPlantilla(otra, 'PRODUCCION', [{ rol: 'PROD_MP', accion: 'CREAR', parentId: padreAjeno, nombre: 'x' }])))
    && (await asignadas(otra)).length === 0);
  check('un papel que no es de la plantilla se rechaza', /no es un papel/.test(await queDice(() =>
    plantillas.aplicarPlantilla(otra, 'PRODUCCION', [{ rol: 'IVA_TRASLADADO', accion: 'USAR', accountId: padreAjeno }]))));
  const dec = prop.renglones.map((r: any) => ({ rol: r.rol, accion: 'CREAR' as const, parentId: r.padre.id, nombre: r.nombre, codigoAgrupador: r.agrupador }));
  const ap = await plantillas.aplicarPlantilla(otra, 'PRODUCCION', dec);
  const a2 = await asignadas(otra);
  check('aplicada: 11 asignadas, sin errores', ap.aplicados === 11 && ap.errores.length === 0 && a2.length === 11, ap.errores);
  check('mismos nombres que dejó la demo', a2.map((x: any) => x.nombre).sort().join() === a1.map((x: any) => x.nombre).sort().join());
  const prop2 = await plantillas.propuestaPlantilla(otra, 'PRODUCCION');
  check('aplicarla otra vez no propone nada nuevo (todo ASIGNADA)', prop2.renglones.every((r: any) => r.estado === 'ASIGNADA'));
  // Una empresa que ya tiene una cuenta con ese nombre: se USA, no se duplica
  await query(`DELETE FROM accounting_cuentas_fijas WHERE company_id=$1 AND agrupador='PROD_MP'`, [otra]);
  const prop3 = await plantillas.propuestaPlantilla(otra, 'PRODUCCION');
  check('si ya existe una cuenta con ese nombre, propone USARLA', prop3.renglones.find((r: any) => r.rol === 'PROD_MP')?.estado === 'EXISTE');

  console.log('— 6. Crear otra vez la demo: usa la plantilla');
  const r6 = await demo.crearDemo({ rfc: RFC, email: EMAIL, passwordHash: 'x'.repeat(60) });
  check('la demo nueva sale de la plantilla con las 11', /PLANTILLA/.test(r6.lineas.join(' ')) && (await asignadas(r6.companyId)).length === 11, r6);
}

main().catch((e) => { fallos.push(`EXCEPCIÓN: ${e.message}`); console.error(e); })
  .finally(async () => {
    await limpiar().catch((e) => console.error('limpieza:', e.message));
    await query(`DELETE FROM plantillas_cuentas WHERE clave='PRODUCCION' AND origen_rfc=$1`, [RFC]).catch(() => undefined);
    console.log(`\n${ok} OK, ${fallos.length} MAL${fallos.length ? ':\n - ' + fallos.join('\n - ') : ''}`);
    await closePool(); process.exit(fallos.length ? 1 : 0);
  });
