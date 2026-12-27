/**
 * Ensayo de la fase 6 —entregar, terminar y cerrar— contra Postgres.
 *
 * Lo que jest no puede ver:
 *
 *   · que las entradas al kardex queden al estandar y la ultima absorba la
 *     diferencia, con el valor del inventario cuadrando al centavo (G9);
 *   · que las restricciones de la base (orden_costos cuadra, MERMA sin almacen)
 *     acepten lo que el motor escribe;
 *   · que dos entregas A LA VEZ usen el mismo estandar y no se pisen;
 *   · que reintentar no duplique y que una orden CERRADA ya no se mueva;
 *   · que un reparto sin aplicar detenga el cierre.
 *
 * Todo lleva prefijo ENS-CR- o los identificadores fijos de abajo, y se borra
 * al final aunque el ensayo truene. El trabajador es inventado.
 *
 * Correr:  npx ts-node scripts/ensayo/cierre.ts
 */
import * as path from 'path';
import * as dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
process.env.PGOPTIONS = '-c TimeZone=UTC';

import { query, closePool } from '../../src/config/database';
import {
  crearOrden, autorizarOrden, liberarOrden, consumir, devolver, ordenDe,
} from '../../src/modules/produccion/ordenes.service';
import { autorizarVersion, guardarToleranciaMerma, contenidoDeVersion } from '../../src/modules/produccion/recetas.service';
import { ligarEmpleado } from '../../src/modules/produccion/recursos.service';
import { proponerReparto, aplicarReparto, anularReparto } from '../../src/modules/produccion/conversion.service';
import {
  costoEstandarDeOrden, estadoDelCierre, entregarParcial, terminarOrden, reanudarOrden, cerrarOrden,
} from '../../src/modules/produccion/cierre.service';

let ok = 0;
const fallos: string[] = [];
function check(nombre: string, cond: boolean, detalle: any = '') {
  if (cond) { ok++; console.log(`   OK  ${nombre}`); }
  else { fallos.push(`${nombre}${detalle !== '' ? ` — ${detalle}` : ''}`); console.log(`  MAL  ${nombre}  ${detalle}`); }
}
async function queDice(fn: () => Promise<any>): Promise<string> {
  try { await fn(); return ''; } catch (e: any) { return e.message || String(e); }
}

const RECETA   = 'e6c10000-0000-4000-8000-0000000000a1';
const VERSION  = 'e6c10000-0000-4000-8000-0000000000b1';
const L1       = 'e6c10000-0000-4000-8000-0000000000c1';
const M1       = 'e6c10000-0000-4000-8000-0000000000d1';
const P1       = 'e6c10000-0000-4000-8000-0000000000d2';
const EMPLEADO = 'e6c10000-0000-4000-8000-0000000000e1';
const D1 = '2026-12-07';
const D2 = '2026-12-08';

async function main() {
  console.log('\n=== ENSAYO: entregar, terminar y cerrar (fase 6) ===\n');
  const emp = await query<any>(`SELECT id FROM companies WHERE deleted_at IS NULL ORDER BY created_at LIMIT 1`);
  if (!emp.rows[0]) { console.log('(no hay empresas)'); return; }
  const companyId = emp.rows[0].id;
  const userId = (await query<any>(`SELECT id FROM users LIMIT 1`)).rows[0]?.id;
  const alm = await query<any>(
    `SELECT id FROM warehouses WHERE company_id = $1 AND deleted_at IS NULL AND is_active LIMIT 1`, [companyId]);
  if (!alm.rows[0]) { console.log('(no hay almacenes activos)'); return; }
  const tz = (await query<any>(`SHOW TimeZone`)).rows[0].TimeZone;
  check('la sesion de la base esta en UTC, como en Render', tz === 'UTC', tz);

  try {
    await limpiar(companyId);
    await ensayar(companyId, userId, alm.rows[0].id);
  } finally {
    await limpiar(companyId);
  }
  const quedo = await query<any>(
    `SELECT (SELECT COUNT(*) FROM products WHERE sku LIKE 'ENS-CR-%')
          + (SELECT COUNT(*) FROM recetas WHERE id = $1)
          + (SELECT COUNT(*) FROM recursos WHERE id = ANY($2::uuid[]))
          + (SELECT COUNT(*) FROM nomina_empleados WHERE id = $3) AS n`, [RECETA, [M1, P1], EMPLEADO]);
  check('no queda basura del ensayo', Number(quedo.rows[0].n) === 0, quedo.rows[0].n);

  console.log('\n' + '='.repeat(60));
  if (fallos.length === 0) console.log(`Todo bien: ${ok} comprobaciones.`);
  else {
    console.log(`${ok} bien, ${fallos.length} MAL:`);
    for (const f of fallos) console.log(`  - ${f}`);
    process.exitCode = 1;
  }
}

async function ensayar(companyId: string, userId: string, almacenId: string) {
  console.log('--- 1. El taller ---');
  const producto = async (sku: string, unidad: string) => (await query<any>(
    `INSERT INTO products (company_id, sku, name, clave_sat, unit_code, unit_name, base_price, avg_cost, last_cost)
     VALUES ($1,$2,$2,'01010101',$3,$3,0,0,0) RETURNING id`, [companyId, sku, unidad])).rows[0].id;
  const clavo = await producto('ENS-CR-CLAVO', 'H87');
  const alambre = await producto('ENS-CR-ALAMBRE', 'KGM');
  const recorte = await producto('ENS-CR-RECORTE', 'KGM');
  const ajeno = await producto('ENS-CR-AJENO', 'H87');
  await query(`INSERT INTO warehouse_stock (warehouse_id, product_id, quantity, avg_cost) VALUES ($1,$2,500,40)`,
    [almacenId, alambre]);
  await query(`UPDATE products SET avg_cost = 40, last_cost = 40, stock_quantity = 500 WHERE id = $1`, [alambre]);

  await query(`INSERT INTO centros_costo (id, company_id, codigo, nombre, tipo)
               VALUES ($1,$2,'ENS-CR-L1','Línea ENSAYO','PRODUCTIVO')`, [L1, companyId]);
  await query(
    `INSERT INTO nomina_empleados (id, company_id, num_empleado, nombre, apellido_pat, rfc, curp, fecha_ingreso)
     VALUES ($1,$2,'ENS-CR-01','Persona','ENSAYO','XAXX010101000','ENSA000101HDFXXX02','2020-01-01')`,
    [EMPLEADO, companyId]);
  await query(
    `INSERT INTO recursos (id, company_id, centro_costo_id, codigo, nombre, tipo, horas_normales_mes) VALUES
       ($1,$3,$4,'ENS-CR-M1','Cortadora ENSAYO','MAQUINA',100),
       ($2,$3,$4,'ENS-CR-P1','Operario ENSAYO','PERSONA',200)`, [M1, P1, companyId, L1]);
  await ligarEmpleado(companyId, P1, EMPLEADO);
  // Maquina $40/h; persona $50/h + 40% = $70/h.
  await query(
    `INSERT INTO tarifas_recurso (company_id, recurso_id, costo_directo_hora, factor_prestaciones,
                                  depreciacion_hora, vigente_desde) VALUES
       ($1,$2,0,0,40,'2026-11-01'), ($1,$3,50,40,0,'2026-11-01')`, [companyId, M1, P1]);

  // 1,000 clavos: 10 kg de alambre, 60 min de cortadora, 120 min de gente; sale 0.5 kg de recorte a $5.
  await query(`INSERT INTO recetas (id, company_id, product_id, nombre, cantidad_base, unidad_base)
               VALUES ($1,$2,$3,'ENS-CR Clavo',1000,'H87')`, [RECETA, companyId, clavo]);
  await query(`INSERT INTO receta_versiones (id, company_id, receta_id, version, estado)
               VALUES ($1,$2,$3,1,'BORRADOR')`, [VERSION, companyId, RECETA]);
  await query(`INSERT INTO receta_insumos (company_id, version_id, product_id, cantidad, unidad, merma_pct, orden)
               VALUES ($1,$2,$3,10,'KGM',0,0)`, [companyId, VERSION, alambre]);
  await query(`INSERT INTO receta_salidas (company_id, version_id, product_id, tipo, cantidad, unidad, valor_unitario, orden) VALUES
                 ($1,$2,$3,'PRINCIPAL',1000,'H87',NULL,0), ($1,$2,$4,'SUBPRODUCTO',0.5,'KGM',5,1)`,
    [companyId, VERSION, clavo, recorte]);
  await query(`INSERT INTO receta_operaciones (company_id, version_id, secuencia, nombre, minutos_maquina, minutos_hombre,
                                               centro_costo_id, recurso_id)
               VALUES ($1,$2,10,'Corte',60,120,$3,$4)`, [companyId, VERSION, L1, M1]);

  console.log('\n--- 2. La merma normal va en la receta ---');
  check('100% no es una merma normal', /de 0 a menos de 100/.test(await queDice(() => guardarToleranciaMerma(companyId, VERSION, '100'))));
  await guardarToleranciaMerma(companyId, VERSION, '5');
  check('se guarda en el borrador', (await contenidoDeVersion(companyId, VERSION)).mermaNormalPct === '5');
  await autorizarVersion(companyId, VERSION, userId);
  check('AUTORIZADA YA NO SE CAMBIA: cerraria distinto lo ya cerrado',
    /ya está autorizada/.test(await queDice(() => guardarToleranciaMerma(companyId, VERSION, '8'))));

  console.log('\n--- 3. El estandar ---');
  const enProceso = async (inicio: string, clave: string) => {
    const o = await crearOrden(companyId, userId, {
      versionId: VERSION, cantidad: '1000', almacenInsumosId: almacenId, almacenTerminadoId: almacenId,
    });
    await autorizarOrden(companyId, userId, o.id);
    await liberarOrden(companyId, userId, o.id);
    await consumir(companyId, userId, 'ensayo@ensayo', o.id, [{ productId: alambre, cantidad: '10' }], clave);
    await query(`UPDATE ordenes_produccion SET fecha_inicio = $2 WHERE id = $1`, [o.id, inicio]);
    return o;
  };
  const A = await enProceso(D1, 'ENS-CR-A-1');
  const est = await costoEstandarDeOrden(companyId, A.id);
  check('400 de alambre + 140 de gente + 40 de cortadora - 2.50 de recorte = $577.50',
    est.total === '577.50' && est.unitario === '0.5775', `${est.total} ${est.unitario} ${JSON.stringify(est.desglose)}`);
  check('la gente del estandar sale de la tarifa promedio del centro: 2 h a $70',
    est.desglose.gente === '140.00' && est.desglose.horasGente === '2', JSON.stringify(est.desglose));

  console.log('\n--- 4. Entregas parciales ---');
  check('sin nada que entregar no se entrega',
    /No hay nada que entregar/.test(await queDice(() => entregarParcial(companyId, userId, 'e@e', A.id, { claveEvento: 'ENS-CR-K0' }))));
  check('un producto que la receta no saca no entra',
    /no es una salida de esta receta/.test(await queDice(() => entregarParcial(companyId, userId, 'e@e', A.id,
      { subproductos: [{ productId: ajeno, cantidad: '1' }], claveEvento: 'ENS-CR-K0' }))));
  const e1 = await entregarParcial(companyId, userId, 'e@e', A.id, { buenas: '400', claveEvento: 'ENS-CR-K1' });
  check('la primera entrega fija el estandar, como texto exacto', e1.estandarUnitario === '0.577500', e1.estandarUnitario);
  const stock = async (p: string) => (await query<any>(
    `SELECT quantity::text AS q, avg_cost::text AS c FROM warehouse_stock WHERE warehouse_id = $1 AND product_id = $2`,
    [almacenId, p])).rows[0] || { q: '0', c: '0' };
  let s = await stock(clavo);
  check('400 clavos entraron al almacen a $0.5775', Number(s.q) === 400 && Number(s.c) === 0.5775, `${s.q} ${s.c}`);
  const r1 = await entregarParcial(companyId, userId, 'e@e', A.id, { buenas: '400', claveEvento: 'ENS-CR-K1' });
  check('REINTENTAR NO DUPLICA', r1.yaEstaba === true && Number((await stock(clavo)).q) === 400);
  check('la misma clave con otra cantidad no se aplica',
    /otras cantidades/.test(await queDice(() => entregarParcial(companyId, userId, 'e@e', A.id, { buenas: '401', claveEvento: 'ENS-CR-K1' }))));

  /* Dos a la vez: la orden bloqueada las forma en fila. */
  await Promise.all([
    entregarParcial(companyId, userId, 'e@e', A.id, { buenas: '100', claveEvento: 'ENS-CR-K2' }),
    entregarParcial(companyId, userId, 'e@e', A.id, { buenas: '100', merma: '20', claveEvento: 'ENS-CR-K3' }),
  ]);
  s = await stock(clavo);
  check('DOS ENTREGAS A LA VEZ no se pisan: 600 y al mismo estandar', Number(s.q) === 600 && Number(s.c) === 0.5775, `${s.q} ${s.c}`);
  const merma = (await query<any>(
    `SELECT warehouse_id, movement_id, cantidad::text AS c FROM orden_entregas WHERE orden_id = $1 AND tipo = 'MERMA'`, [A.id])).rows;
  check('la merma se anota sin tocar el almacen', merma.length === 1 && !merma[0].warehouse_id && !merma[0].movement_id && Number(merma[0].c) === 20);

  console.log('\n--- 5. Terminar ---');
  const ter = await terminarOrden(companyId, userId, A.id);
  const viva = (await query<any>(`SELECT COUNT(*)::int AS n FROM orden_reservas WHERE orden_id = $1 AND estado = 'ACTIVA'`, [A.id])).rows[0].n;
  check('terminar suelta lo apartado', ter.estado === 'TERMINADA' && viva === 0, viva);
  const fin = (await query<any>(`SELECT TO_CHAR(fecha_fin,'YYYY-MM-DD') AS f, TO_CHAR((NOW() AT TIME ZONE 'America/Mexico_City')::date,'YYYY-MM-DD') AS h
                                   FROM ordenes_produccion WHERE id = $1`, [A.id])).rows[0];
  check('y su dia de fin es HOY EN MEXICO, con la base en UTC', fin.f === fin.h, `${fin.f} ${fin.h}`);
  check('TERMINADA ya no saca material',
    /.+/.test(await queDice(() => consumir(companyId, userId, 'e@e', A.id, [{ productId: alambre, cantidad: '1' }], 'ENS-CR-A-2'))));
  check('ni recibe entregas parciales: lo que falta va en el cierre',
    /se captura al cerrarla/.test(await queDice(() => entregarParcial(companyId, userId, 'e@e', A.id, { buenas: '1', claveEvento: 'ENS-CR-K9' }))));
  await devolver(companyId, userId, 'e@e', A.id, [{ productId: alambre, cantidad: '1' }], 'ENS-CR-A-DEV');
  check('PERO SI DEVUELVE lo que sobro', Number((await stock(alambre)).q) === 491, (await stock(alambre)).q);

  console.log('\n--- 6. Las horas ---');
  const checa = (tipo: string, hora: string) => query(
    `INSERT INTO checador_evento (company_id, empleado_id, tipo, ts)
     VALUES ($1,$2,$3,($4::date + $5::time)::timestamp AT TIME ZONE 'America/Mexico_City')`,
    [companyId, EMPLEADO, tipo, D1, hora]);
  await checa('ENTRADA', '08:00'); await checa('SALIDA', '16:00');
  const rep = await proponerReparto(companyId, userId, { centroId: L1, desde: D1, hasta: D1 });
  check('las 8 h del dia van a la orden', rep.horas === '8', rep.horas);
  const cerrarSin = await queDice(() => cerrarOrden(companyId, userId, 'e@e', A.id, { buenas: '380', claveEvento: 'ENS-CR-C1' }));
  check('UN REPARTO SIN APLICAR DETIENE EL CIERRE', /reparto de horas sin aplicar/.test(cerrarSin), cerrarSin);
  await aplicarReparto(companyId, userId, rep.id);

  console.log('\n--- 7. Cerrar ---');
  const vista: any = await cerrarOrden(companyId, userId, 'e@e', A.id,
    { buenas: '380', merma: '20', subproductos: [{ productId: recorte, cantidad: '0.6' }], vistaPrevia: true });
  const r = vista.resultado;
  check('real: 360 de alambre + 560 de gente + 40 de cortadora = $960.00', r.costoReal === '960.00', `${r.costoReal} ${JSON.stringify(vista.desglose)}`);
  check('se resta el recorte (0.6 kg a $5)', r.valorSubproductos === '3.00' && r.distribuible === '957.00', `${r.valorSubproductos} ${r.distribuible}`);
  check('40 de merma en 1,020 cabe en el 5%: no hay anormal', r.mermaAnormal === '0' && !r.exigeMotivo, r.mermaAnormal);
  check('lo ya entregado valia $346.50 y la ultima absorbe $610.50', r.valorEntregadoPrevio === '346.50' && r.costoUltimaEntrega === '610.50',
    `${r.valorEntregadoPrevio} ${r.costoUltimaEntrega}`);
  check('LA VISTA PREVIA NO ESCRIBE NADA', (await ordenDe(companyId, A.id)).estado === 'TERMINADA'
    && Number((await stock(clavo)).q) === 600);

  await cerrarOrden(companyId, userId, 'e@e', A.id,
    { buenas: '380', merma: '20', subproductos: [{ productId: recorte, cantidad: '0.6' }], claveEvento: 'ENS-CR-C1' });
  s = await stock(clavo);
  check('980 clavos en el almacen', Number(s.q) === 980, s.q);
  const valor = (await query<any>(
    `SELECT ROUND(SUM(quantity * unit_cost), 2)::text AS v FROM inventory_movements
      WHERE reference_id = $1 AND movement_type = 'PRODUCTION_IN' AND product_id = $2`, [A.id, clavo])).rows[0].v;
  check('G9: EL KARDEX VALE LO QUE COSTO, $957.00', valor === '957.00', valor);
  check('y el recorte entro a $5', Number((await stock(recorte)).q) === 0.6 && Number((await stock(recorte)).c) === 5);
  const foto = (await query<any>(
    `SELECT costo_buenas::text AS costo_buenas, costo_estandar_unitario::text AS costo_estandar_unitario
       FROM orden_costos WHERE orden_id = $1`, [A.id])).rows[0];
  check('la foto del costo quedo, con su estandar', foto && String(foto.costo_buenas) === '957.00'
    && foto.costo_estandar_unitario === '0.577500', foto && `${foto.costo_buenas} ${foto.costo_estandar_unitario}`);
  const o = (await query<any>(`SELECT estado, cerrada_por, cerrada_at FROM ordenes_produccion WHERE id = $1`, [A.id])).rows[0];
  check('CERRADA y firmada', o.estado === 'CERRADA' && o.cerrada_at && o.cerrada_por === userId);
  const otra: any = await cerrarOrden(companyId, userId, 'e@e', A.id, { buenas: '380', claveEvento: 'ENS-CR-C1' });
  check('cerrar otra vez contesta la misma foto y no mueve nada', otra.yaEstaba && otra.costos.costoBuenas === '957.00'
    && Number((await stock(clavo)).q) === 980);

  console.log('\n--- 8. Cerrada no se mueve ---');
  check('no devuelve', /.+/.test(await queDice(() => devolver(companyId, userId, 'e@e', A.id, [{ productId: alambre, cantidad: '1' }], 'ENS-CR-A-D2'))));
  check('no se reanuda', /.+/.test(await queDice(() => reanudarOrden(companyId, userId, A.id))));
  check('su reparto ya no se anula', /ya está cerrada/.test(await queDice(() => anularReparto(companyId, userId, rep.id, 'x'))));
  const pantalla = await estadoDelCierre(companyId, A.id);
  check('la pantalla la ve cerrada con su foto', pantalla.costos?.costoUnitario != null && !pantalla.puede.cerrar && pantalla.entregas.length >= 5,
    pantalla.entregas.length);

  console.log('\n--- 9. Merma anormal y estandar alto ---');
  const B = await enProceso(D2, 'ENS-CR-B-1');
  await entregarParcial(companyId, userId, 'e@e', B.id, { buenas: '900', claveEvento: 'ENS-CR-B-K1' });
  await terminarOrden(companyId, userId, B.id);
  check('se puede reanudar una terminada', (await reanudarOrden(companyId, userId, B.id)).estado === 'EN_PROCESO');
  await terminarOrden(companyId, userId, B.id);
  const sinMotivo = await queDice(() => cerrarOrden(companyId, userId, 'e@e', B.id, { merma: '100', claveEvento: 'ENS-CR-B-C' }));
  check('CON MERMA ANORMAL HAY QUE DECIR POR QUE', /escribe el motivo/.test(sinMotivo), sinMotivo);
  const cb: any = await cerrarOrden(companyId, userId, 'e@e', B.id, { merma: '100', motivo: 'Se trabó la cortadora', claveEvento: 'ENS-CR-B-C' });
  const rb = cb.resultado;
  check('50 de las 100 malas son anormales y salen a $22.00', rb.mermaAnormal === '50' && rb.costoMermaAnormal === '22.00', `${rb.mermaAnormal} ${rb.costoMermaAnormal}`);
  check('EL ESTANDAR FUE ALTO: entro $519.75 y costo $418.00; la variacion es -$101.75', rb.variacion === '-101.75', rb.variacion);
  const fb = (await query<any>(`SELECT o.motivo_merma, c.variacion::text AS v FROM ordenes_produccion o JOIN orden_costos c ON c.orden_id = o.id WHERE o.id = $1`, [B.id])).rows[0];
  check('y quedan el motivo y la variacion', fb.motivo_merma === 'Se trabó la cortadora' && fb.v === '-101.75', JSON.stringify(fb));
}

async function limpiar(companyId: string) {
  const prods = (await query<any>(`SELECT id FROM products WHERE company_id = $1 AND sku LIKE 'ENS-CR-%'`, [companyId])).rows.map((p) => p.id);
  const ords = (await query<any>(`SELECT id FROM ordenes_produccion WHERE receta_id = $1`, [RECETA])).rows.map((o) => o.id);
  // Fase 7: si la empresa ya tiene cuentas de produccion, cerrar asienta poliza; se va con la orden.
  await query(`DELETE FROM journal_entries WHERE id IN (SELECT entry_id FROM produccion_polizas WHERE orden_id = ANY($1::uuid[]))`, [ords]);
  await query(`DELETE FROM repartos_mano_obra WHERE centro_costo_id = $1`, [L1]);
  for (const t of ['orden_costos', 'orden_entregas', 'orden_eventos', 'orden_consumos', 'orden_reservas', 'orden_insumos']) {
    await query(`DELETE FROM ${t} WHERE orden_id = ANY($1::uuid[])`, [ords]);
  }
  await query(`DELETE FROM ordenes_produccion WHERE id = ANY($1::uuid[])`, [ords]);
  for (const t of ['receta_insumos', 'receta_salidas', 'receta_operaciones']) {
    await query(`DELETE FROM ${t} WHERE version_id = $1`, [VERSION]);
  }
  await query(`DELETE FROM receta_versiones WHERE receta_id = $1`, [RECETA]);
  await query(`DELETE FROM recetas WHERE id = $1`, [RECETA]);
  await query(`DELETE FROM tarifas_recurso WHERE recurso_id = ANY($1::uuid[])`, [[M1, P1]]);
  await query(`DELETE FROM recursos WHERE id = ANY($1::uuid[])`, [[M1, P1]]);
  await query(`DELETE FROM checador_evento WHERE empleado_id = $1`, [EMPLEADO]);
  await query(`DELETE FROM nomina_empleados WHERE id = $1`, [EMPLEADO]);
  await query(`DELETE FROM centros_costo WHERE id = $1`, [L1]);
  if (prods.length > 0) {
    for (const t of ['inventory_movements', 'stock_cost_layers', 'warehouse_stock']) {
      await query(`DELETE FROM ${t} WHERE product_id = ANY($1::uuid[])`, [prods]);
    }
    await query(`DELETE FROM products WHERE id = ANY($1::uuid[])`, [prods]);
  }
}

main()
  .catch((e) => { console.error('\nEl ensayo reviento:', e.message, e.stack); process.exitCode = 1; })
  .finally(() => closePool());
