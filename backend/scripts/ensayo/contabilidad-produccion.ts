/**
 * Ensayo de la fase 7 —la contabilizacion de produccion— contra Postgres.
 *
 * Lo que jest no puede ver:
 *
 *   · que cerrar una orden asiente SU poliza, y que sin cuentas la orden se
 *     cierre igual y la poliza espere (no se pierde: queda pendiente);
 *   · criterio 6: cerrar dos veces —y dos contabilizaciones A LA VEZ— hacen UNA;
 *   · criterio 7: el puente de mano de obra queda en cero al saldar el mes;
 *   · criterio 10: poliza, orden y kardex dicen lo mismo, y produccion en
 *     proceso queda en cero;
 *   · costo de ventas: solo lo fabricado, solo meses terminados, una vez;
 *   · un mes cerrado en contabilidad no recibe polizas;
 *   · borrar la poliza en el libro diario regresa la orden a pendiente.
 *
 * Las cuentas son INVENTADAS (codigos ENS-CP-…), no del SAT. Todo se borra al
 * final aunque el ensayo truene. Se niega a correr si la empresa ya tiene
 * polizas de produccion o papeles PROD_ asignados: no son suyos para borrarlos.
 *
 * Correr:  TS_NODE_TRANSPILE_ONLY=true npx ts-node scripts/ensayo/contabilidad-produccion.ts
 */
import * as path from 'path';
import * as dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
process.env.PGOPTIONS = '-c TimeZone=UTC';

import { query, closePool } from '../../src/config/database';
import { crearOrden, autorizarOrden, liberarOrden, consumir, devolver } from '../../src/modules/produccion/ordenes.service';
import { autorizarVersion, guardarToleranciaMerma } from '../../src/modules/produccion/recetas.service';
import { ligarEmpleado } from '../../src/modules/produccion/recursos.service';
import { proponerReparto, aplicarReparto } from '../../src/modules/produccion/conversion.service';
import { entregarParcial, terminarOrden, cerrarOrden } from '../../src/modules/produccion/cierre.service';
import { applyMovement } from '../../src/modules/inventory/inventory.service';
import { setCuentaFija } from '../../src/modules/accounting/polizas.service';
import {
  contabilizarOrden, ordenesSinPoliza, contabilizarPendientes, costoVentasDelMes, contabilizarCostoVentas,
  conciliacionDelMes, saldarPuente, cuadreDelMes, rolesConCuenta,
} from '../../src/modules/produccion/contabilidad.service';
import { ROLES } from '../../src/modules/produccion/contabilidad';

let ok = 0;
const fallos: string[] = [];
function check(nombre: string, cond: boolean, detalle: any = '') {
  if (cond) { ok++; console.log(`   OK  ${nombre}`); }
  else { fallos.push(`${nombre}${detalle !== '' ? ` — ${detalle}` : ''}`); console.log(`  MAL  ${nombre}  ${detalle}`); }
}
async function queDice(fn: () => Promise<any>): Promise<string> {
  try { await fn(); return ''; } catch (e: any) { return e.message || String(e); }
}

const RECETA   = 'e7c10000-0000-4000-8000-0000000000a1';
const VERSION  = 'e7c10000-0000-4000-8000-0000000000b1';
const L1       = 'e7c10000-0000-4000-8000-0000000000c1';
const M1       = 'e7c10000-0000-4000-8000-0000000000d1';
const P1       = 'e7c10000-0000-4000-8000-0000000000d2';
const EMPLEADO = 'e7c10000-0000-4000-8000-0000000000e1';
const D1 = '2026-12-07';

let periodoTocado: { anio: number; mes: number; estado: string } | null = null;

async function main() {
  console.log('\n=== ENSAYO: contabilizacion de produccion (fase 7) ===\n');
  const emp = await query<any>(`SELECT id FROM companies WHERE deleted_at IS NULL ORDER BY created_at LIMIT 1`);
  if (!emp.rows[0]) { console.log('(no hay empresas)'); return; }
  const companyId = emp.rows[0].id;
  const userId = (await query<any>(`SELECT id FROM users LIMIT 1`)).rows[0]?.id;
  const alm = await query<any>(
    `SELECT id FROM warehouses WHERE company_id = $1 AND deleted_at IS NULL AND is_active LIMIT 1`, [companyId]);
  if (!alm.rows[0]) { console.log('(no hay almacenes activos)'); return; }

  /* SOLO_LIMPIAR=1 borra lo que dejo un DEJAR_DATOS=1 (para ver las pantallas
   * con datos y luego quitarlos). */
  if (process.env.SOLO_LIMPIAR === '1') { await limpiar(companyId); console.log('Limpio.'); return; }
  const ajenas = await query<any>(
    `SELECT (SELECT COUNT(*) FROM produccion_polizas WHERE company_id = $1)
          + (SELECT COUNT(*) FROM accounting_cuentas_fijas WHERE company_id = $1 AND agrupador LIKE 'PROD\\_%') AS n`,
    [companyId]);
  if (Number(ajenas.rows[0].n) > 0) {
    console.log('La empresa ya tiene polizas de produccion o cuentas PROD_ asignadas: el ensayo no las toca.');
    process.exitCode = 1; return;
  }

  const dejar = process.env.DEJAR_DATOS === '1';
  try {
    await limpiar(companyId);
    await ensayar(companyId, userId, alm.rows[0].id);
  } finally {
    if (!dejar) await limpiar(companyId);
  }
  if (dejar) { console.log(`\nDATOS DEJADOS A PROPOSITO (${ok} bien, ${fallos.length} mal). Quitar con SOLO_LIMPIAR=1.`); return; }
  const quedo = await query<any>(
    `SELECT (SELECT COUNT(*) FROM products WHERE sku LIKE 'ENS-CP-%')
          + (SELECT COUNT(*) FROM accounting_accounts WHERE codigo LIKE 'ENS-CP-%')
          + (SELECT COUNT(*) FROM accounting_cuentas_fijas WHERE company_id = $1 AND agrupador LIKE 'PROD\\_%')
          + (SELECT COUNT(*) FROM produccion_polizas WHERE company_id = $1)
          + (SELECT COUNT(*) FROM journal_entries WHERE company_id = $1 AND origen = 'PRODUCCION')
          + (SELECT COUNT(*) FROM recetas WHERE id = $2) AS n`, [companyId, RECETA]);
  check('no queda basura del ensayo', Number(quedo.rows[0].n) === 0, quedo.rows[0].n);
  if (periodoTocado) {
    const p = (await query<any>(`SELECT estado FROM accounting_periods WHERE company_id = $1 AND anio = $2 AND mes = $3`,
      [companyId, periodoTocado.anio, periodoTocado.mes])).rows[0];
    check('el periodo que se cerro para probar quedo como estaba', p?.estado === periodoTocado.estado, p?.estado);
  }

  console.log('\n' + '='.repeat(60));
  if (fallos.length === 0) console.log(`Todo bien: ${ok} comprobaciones.`);
  else {
    console.log(`${ok} bien, ${fallos.length} MAL:`);
    for (const f of fallos) console.log(`  - ${f}`);
    process.exitCode = 1;
  }
}

/** Saldo cargo − abono de un papel en las polizas de produccion hasta una fecha. */
async function saldoRol(companyId: string, cuentaId: string, hasta = '2100-01-01') {
  return (await query<any>(
    `SELECT COALESCE(SUM(l.cargo - l.abono), 0)::text AS s FROM journal_lines l
       JOIN journal_entries e ON e.id = l.entry_id
      WHERE e.company_id = $1 AND l.account_id = $2 AND e.fecha <= $3::date`, [companyId, cuentaId, hasta])).rows[0].s;
}
const num = (s: any) => Number(s);

async function ensayar(companyId: string, userId: string, almacenId: string) {
  console.log('--- 1. El taller (el mismo del ensayo del cierre) ---');
  const producto = async (sku: string, unidad: string) => (await query<any>(
    `INSERT INTO products (company_id, sku, name, clave_sat, unit_code, unit_name, base_price, avg_cost, last_cost)
     VALUES ($1,$2,$2,'01010101',$3,$3,0,0,0) RETURNING id`, [companyId, sku, unidad])).rows[0].id;
  const clavo = await producto('ENS-CP-CLAVO', 'H87');
  const alambre = await producto('ENS-CP-ALAMBRE', 'KGM');
  const recorte = await producto('ENS-CP-RECORTE', 'KGM');
  const ajeno = await producto('ENS-CP-REVENTA', 'H87');
  await query(`INSERT INTO warehouse_stock (warehouse_id, product_id, quantity, avg_cost) VALUES ($1,$2,500,40), ($1,$3,50,7)`,
    [almacenId, alambre, ajeno]);
  await query(`UPDATE products SET avg_cost = 40, last_cost = 40, stock_quantity = 500 WHERE id = $1`, [alambre]);
  await query(`INSERT INTO centros_costo (id, company_id, codigo, nombre, tipo)
               VALUES ($1,$2,'ENS-CP-L1','Línea ENSAYO','PRODUCTIVO')`, [L1, companyId]);
  await query(
    `INSERT INTO nomina_empleados (id, company_id, num_empleado, nombre, apellido_pat, rfc, curp, fecha_ingreso)
     VALUES ($1,$2,'ENS-CP-01','Persona','ENSAYO','XAXX010101000','ENSA000101HDFXXX03','2020-01-01')`,
    [EMPLEADO, companyId]);
  await query(
    `INSERT INTO recursos (id, company_id, centro_costo_id, codigo, nombre, tipo, horas_normales_mes) VALUES
       ($1,$3,$4,'ENS-CP-M1','Cortadora ENSAYO','MAQUINA',100),
       ($2,$3,$4,'ENS-CP-P1','Operario ENSAYO','PERSONA',200)`, [M1, P1, companyId, L1]);
  await ligarEmpleado(companyId, P1, EMPLEADO);
  await query(
    `INSERT INTO tarifas_recurso (company_id, recurso_id, costo_directo_hora, factor_prestaciones,
                                  depreciacion_hora, vigente_desde) VALUES
       ($1,$2,0,0,40,'2026-11-01'), ($1,$3,50,40,0,'2026-11-01')`, [companyId, M1, P1]);
  await query(`INSERT INTO recetas (id, company_id, product_id, nombre, cantidad_base, unidad_base)
               VALUES ($1,$2,$3,'ENS-CP Clavo',1000,'H87')`, [RECETA, companyId, clavo]);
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
  await guardarToleranciaMerma(companyId, VERSION, '5');
  await autorizarVersion(companyId, VERSION, userId);

  const enProceso = async (clave: string) => {
    const o = await crearOrden(companyId, userId, {
      versionId: VERSION, cantidad: '1000', almacenInsumosId: almacenId, almacenTerminadoId: almacenId,
    });
    await autorizarOrden(companyId, userId, o.id);
    await liberarOrden(companyId, userId, o.id);
    await consumir(companyId, userId, 'e@e', o.id, [{ productId: alambre, cantidad: '10' }], clave);
    await query(`UPDATE ordenes_produccion SET fecha_inicio = $2 WHERE id = $1`, [o.id, D1]);
    return o;
  };

  console.log('\n--- 2. Cerrar SIN cuentas: la orden se cierra y la poliza espera ---');
  const A = await enProceso('ENS-CP-A-1');
  await entregarParcial(companyId, userId, 'e@e', A.id, { buenas: '600', merma: '20', claveEvento: 'ENS-CP-A-K1' });
  await terminarOrden(companyId, userId, A.id);
  await devolver(companyId, userId, 'e@e', A.id, [{ productId: alambre, cantidad: '1' }], 'ENS-CP-A-DEV');
  const checa = (tipo: string, hora: string) => query(
    `INSERT INTO checador_evento (company_id, empleado_id, tipo, ts)
     VALUES ($1,$2,$3,($4::date + $5::time)::timestamp AT TIME ZONE 'America/Mexico_City')`,
    [companyId, EMPLEADO, tipo, D1, hora]);
  await checa('ENTRADA', '08:00'); await checa('SALIDA', '16:00');
  const rep = await proponerReparto(companyId, userId, { centroId: L1, desde: D1, hasta: D1 });
  await aplicarReparto(companyId, userId, rep.id);
  const ca: any = await cerrarOrden(companyId, userId, 'e@e', A.id,
    { buenas: '380', merma: '20', subproductos: [{ productId: recorte, cantidad: '0.6' }], claveEvento: 'ENS-CP-A-C' });
  check('la orden quedo CERRADA aunque no haya cuentas', (await query<any>(
    `SELECT estado FROM ordenes_produccion WHERE id = $1`, [A.id])).rows[0].estado === 'CERRADA');
  check('y la poliza dice PENDIENTE y que papeles faltan', ca.poliza?.estado === 'PENDIENTE'
    && ca.poliza.faltan?.includes('PROD_PEP') && ca.poliza.faltan?.includes('PROD_MO_APL'), JSON.stringify(ca.poliza));
  check('no se escribio NINGUNA poliza a medias', Number((await query<any>(
    `SELECT COUNT(*) FROM journal_entries WHERE company_id = $1 AND origen = 'PRODUCCION'`, [companyId])).rows[0].count) === 0);
  const sp = await ordenesSinPoliza(companyId);
  const spA = sp.find((x: any) => x.id === A.id);
  check('la pantalla de pendientes la ensena con su motivo', spA && !spA.lista && /Falta asignar/.test(spA.motivo), JSON.stringify(spA));

  console.log('\n--- 3. Las cuentas (inventadas) ---');
  const cuentas: Record<string, string> = {};
  for (const [i, r] of ROLES.entries()) {
    const tipo = r.naturaleza === 'Resultado' ? 'COSTO' : r.naturaleza === 'Puente' ? 'COSTO' : 'ACTIVO';
    cuentas[r.rol] = (await query<any>(
      `INSERT INTO accounting_accounts (company_id, codigo, nombre, tipo, naturaleza, nivel, permite_movimientos)
       VALUES ($1,$2,$3,$4,$5,3,true) RETURNING id`,
      [companyId, `ENS-CP-${String(i + 1).padStart(2, '0')}`, `ENSAYO ${r.nombre}`, tipo,
       r.naturaleza === 'Puente' ? 'ACREEDORA' : 'DEUDORA'])).rows[0].id;
    await setCuentaFija(companyId, r.rol, cuentas[r.rol]);
  }
  const rc = await rolesConCuenta(companyId);
  check('SE GUARDAN LOS PAPELES LARGOS (antes el VARCHAR(10) los rechazaba)', rc.every((r: any) => r.cuenta), rc.filter((r: any) => !r.cuenta).map((r: any) => r.rol));
  check('y «Una sola cuenta» de ventas tambien cabe ya (ERRORES #207)',
    (await queDice(() => setCuentaFija(companyId, 'VENTA_CUENTA_UNICA', cuentas.PROD_TERM))) === '');
  await setCuentaFija(companyId, 'VENTA_CUENTA_UNICA', null);

  console.log('\n--- 4. Un mes cerrado no recibe polizas ---');
  /* La orden A se cerro en noviembre (se mueve la fecha para poder saldar el mes). */
  await query(`UPDATE ordenes_produccion SET cerrada_at = '2026-11-20 18:00:00+00' WHERE id = $1`, [A.id]);
  const per = (await query<any>(`SELECT estado FROM accounting_periods WHERE company_id = $1 AND anio = 2026 AND mes = 11`,
    [companyId])).rows[0];
  if (per) {
    periodoTocado = { anio: 2026, mes: 11, estado: per.estado };
    await query(`UPDATE accounting_periods SET estado = 'CERRADO' WHERE company_id = $1 AND anio = 2026 AND mes = 11`, [companyId]);
    const r = await contabilizarOrden(companyId, A.id, userId);
    check('NOVIEMBRE CERRADO: la poliza espera y dice por que', r.estado === 'PENDIENTE' && /cerrado/.test((r as any).motivo), JSON.stringify(r));
    await query(`UPDATE accounting_periods SET estado = $2 WHERE company_id = $1 AND anio = 2026 AND mes = 11`, [companyId, per.estado]);
  } else {
    console.log('   (sin periodo de noviembre 2026 en esta empresa: se salta esta prueba)');
  }

  console.log('\n--- 5. Contabilizar las pendientes ---');
  const cp = await contabilizarPendientes(companyId, userId);
  const folioA = (await query<any>(`SELECT folio FROM ordenes_produccion WHERE id = $1`, [A.id])).rows[0].folio;
  check('la orden A ya tiene poliza', cp.hechas.some((h: any) => h.folio === folioA) && cp.pendientes.length === 0, JSON.stringify(cp));
  const pa = (await query<any>(
    `SELECT e.id, e.folio, TO_CHAR(e.fecha,'YYYY-MM-DD') AS fecha, e.origen, e.estado,
            SUM(l.cargo)::text AS c, SUM(l.abono)::text AS a
       FROM produccion_polizas p JOIN journal_entries e ON e.id = p.entry_id JOIN journal_lines l ON l.entry_id = e.id
      WHERE p.orden_id = $1 GROUP BY e.id`, [A.id])).rows[0];
  check('origen PRODUCCION, asentada, con la fecha del cierre en Mexico (20/11)', pa && pa.origen === 'PRODUCCION'
    && pa.estado === 'ASENTADA' && pa.fecha === '2026-11-20', JSON.stringify(pa));
  check('CUADRA: cargos = abonos', pa && pa.c === pa.a, `${pa?.c} ${pa?.a}`);
  check('material $360 sale de materias primas', num(await saldoRol(companyId, cuentas.PROD_MP)) === -360);
  check('mano de obra $560 al puente; cortadora $40 al de indirectos',
    num(await saldoRol(companyId, cuentas.PROD_MO_APL)) === -560 && num(await saldoRol(companyId, cuentas.PROD_IND_APL)) === -40);
  check('a terminados entra $960: 346.50 + 610.50 + 3.00 de recorte', num(await saldoRol(companyId, cuentas.PROD_TERM)) === 960);
  check('PRODUCCION EN PROCESO QUEDA EN CERO', num(await saldoRol(companyId, cuentas.PROD_PEP)) === 0);

  console.log('\n--- 6. Criterio 6: una sola poliza ---');
  const otra = await contabilizarOrden(companyId, A.id, userId);
  check('contabilizar otra vez contesta la que ya estaba', otra.estado === 'YA_ESTABA' && (otra as any).folio === pa.folio, JSON.stringify(otra));
  const recierre: any = await cerrarOrden(companyId, userId, 'e@e', A.id, { buenas: '380', claveEvento: 'ENS-CP-A-C' });
  check('CERRAR DOS VECES genera UNA poliza', recierre.poliza?.estado === 'YA_ESTABA' && Number((await query<any>(
    `SELECT COUNT(*) FROM journal_entries WHERE company_id = $1 AND origen_uuid = $2`, [companyId, `PROD-OP:${A.id}`])).rows[0].count) === 1,
    JSON.stringify(recierre.poliza));

  console.log('\n--- 7. Cerrar CON cuentas: la poliza sale sola, con merma anormal y variacion ---');
  const B = await enProceso('ENS-CP-B-1');
  await entregarParcial(companyId, userId, 'e@e', B.id, { buenas: '900', claveEvento: 'ENS-CP-B-K1' });
  await terminarOrden(companyId, userId, B.id);
  const cb: any = await cerrarOrden(companyId, userId, 'e@e', B.id, { merma: '100', motivo: 'Se trabó', claveEvento: 'ENS-CP-B-C' });
  check('la poliza se hizo al cerrar', cb.poliza?.estado === 'HECHA', JSON.stringify(cb.poliza));
  const lb = (await query<any>(
    `SELECT l.account_id, l.cargo::text AS c, l.abono::text AS a FROM produccion_polizas p
       JOIN journal_lines l ON l.entry_id = p.entry_id WHERE p.orden_id = $1`, [B.id])).rows;
  const de = (rol: string) => lb.filter((l: any) => l.account_id === cuentas[rol]);
  check('merma anormal $22.00 al resultado', de('PROD_MERMA').length === 1 && num(de('PROD_MERMA')[0].c) === 22);
  check('VARIACION -$101.75 (el estandar fue alto) va como ABONO', de('PROD_VARIACION').length === 1
    && num(de('PROD_VARIACION')[0].a) === 101.75 && num(de('PROD_VARIACION')[0].c) === 0, JSON.stringify(de('PROD_VARIACION')));

  console.log('\n--- 8. Dos contabilizaciones a la vez: una poliza ---');
  await query(`DELETE FROM journal_entries WHERE id = (SELECT entry_id FROM produccion_polizas WHERE orden_id = $1)`, [B.id]);
  check('BORRAR LA POLIZA EN EL LIBRO DIARIO regresa la orden a pendientes',
    (await ordenesSinPoliza(companyId)).some((x: any) => x.id === B.id && x.lista));
  /* B se contabiliza en OCTUBRE, mes que nadie salda: su resto lo debe recoger
   * la conciliacion de noviembre (el saldo es acumulado). */
  await query(`UPDATE ordenes_produccion SET cerrada_at = '2026-10-15 18:00:00+00' WHERE id = $1`, [B.id]);
  const [x1, x2] = await Promise.all([contabilizarOrden(companyId, B.id, userId), contabilizarOrden(companyId, B.id, userId)]);
  const nB = Number((await query<any>(`SELECT COUNT(*) FROM produccion_polizas WHERE orden_id = $1`, [B.id])).rows[0].count);
  check('A LA VEZ no hacen dos', nB === 1 && [x1.estado, x2.estado].sort().join() === 'HECHA,YA_ESTABA', `${nB} ${x1.estado} ${x2.estado}`);

  console.log('\n--- 9. Criterio 10: poliza = orden = kardex ---');
  const C = await enProceso('ENS-CP-C-1');
  const cuNov = await cuadreDelMes(companyId, 2026, 11);
  const oa = cuNov.ordenes.find((o: any) => o.id === A.id);
  check('noviembre: A cuadra en material (360) y en terminados (960)', oa?.material.cuadra && oa?.terminados.cuadra
    && oa.material.kardex === '360.00' && oa.terminados.kardex === '960.00', JSON.stringify(oa));
  const cuOct = await cuadreDelMes(companyId, 2026, 10);
  const ob = cuOct.ordenes.find((o: any) => o.id === B.id);
  check('octubre: B cuadra', ob?.material.cuadra && ob?.terminados.cuadra, JSON.stringify(ob));
  check('produccion en proceso en CERO en los dos meses', cuNov.saldoProduccionEnProceso === '0.00' && cuOct.saldoProduccionEnProceso === '0.00',
    `${cuNov.saldoProduccionEnProceso} ${cuOct.saldoProduccionEnProceso}`);
  const cuDic = await cuadreDelMes(companyId, 2026, 12);
  const folC = (await query<any>(`SELECT folio FROM ordenes_produccion WHERE id = $1`, [C.id])).rows[0].folio;
  check('el material de la orden ABIERTA se ensena aparte: el kardex ya lo saco, la contabilidad aun no',
    cuDic.materialEnOrdenesAbiertas.ordenes.some((o: any) => o.folio === folC && o.material === '400.00'), JSON.stringify(cuDic.materialEnOrdenesAbiertas));
  /* Sabotaje en vivo: si la orden y el kardex dijeran cifras distintas, el
   * cuadre lo ve. (El kardex es inmutable; se mueve el renglon de la orden.) */
  const cons = (await query<any>(`SELECT id FROM orden_consumos WHERE orden_id = $1 AND tipo = 'CONSUMO' LIMIT 1`, [A.id])).rows[0].id;
  await query(`UPDATE orden_consumos SET costo_total = costo_total + 1 WHERE id = $1`, [cons]);
  const roto = (await cuadreDelMes(companyId, 2026, 11)).ordenes.find((o: any) => o.id === A.id);
  check('UNA ORDEN QUE NO DICE LO MISMO QUE EL KARDEX SE VE', roto && !roto.material.cuadra, JSON.stringify(roto?.material));
  await query(`UPDATE orden_consumos SET costo_total = costo_total - 1 WHERE id = $1`, [cons]);

  console.log('\n--- 10. Criterio 7: saldar los puentes de noviembre ---');
  const cn = await conciliacionDelMes(companyId, 2026, 11);
  const mo = cn.puentes.find((p: any) => p.puente === 'MO')!;
  check('noviembre ya termino y el puente de mano de obra debe $560', cn.mesTerminado && mo.aplicadoMes === '560.00' && mo.saldoAlCierre === '560.00',
    JSON.stringify(mo));
  check('sin nomina cerrada del trabajador ligado, lo real es $0 y se avisa la sobreabsorcion', mo.real === '0.00' && mo.noAbsorbido === '-560.00');
  const s1 = await saldarPuente(companyId, 2026, 11, 'MO', userId);
  check('se salda', s1.estado === 'HECHA', JSON.stringify(s1));
  const cn2 = await conciliacionDelMes(companyId, 2026, 11);
  check('EL PUENTE DE MANO DE OBRA QUEDA EN CERO', cn2.puentes.find((p: any) => p.puente === 'MO')!.saldoAlCierre === '0.00');
  check('y contra el gasto de sueldos que eligio la empresa', num(await saldoRol(companyId, cuentas.PROD_MO_GASTO)) === -560);
  check('saldar otra vez no hace otra', (await saldarPuente(companyId, 2026, 11, 'MO', userId)).estado === 'YA_ESTABA');
  const ind = cn.puentes.find((p: any) => p.puente === 'IND')!;
  check('EL DE INDIRECTOS ARRASTRA OCTUBRE: aplicado en noviembre $40, debe $80', ind.aplicadoMes === '40.00' && ind.saldoAlCierre === '80.00',
    JSON.stringify(ind));
  await saldarPuente(companyId, 2026, 11, 'IND', userId);
  check('el de indirectos tambien queda en cero', (await conciliacionDelMes(companyId, 2026, 11)).puentes.find((p: any) => p.puente === 'IND')!.saldoAlCierre === '0.00');
  const dic = await queDice(() => saldarPuente(companyId, 2026, 12, 'MO', userId));
  check('UN MES QUE NO HA TERMINADO no se salda', /no ha terminado/.test(dic), dic);

  console.log('\n--- 11. Costo de ventas: solo lo fabricado ---');
  /* El kardex es inmutable: los movimientos de noviembre se escriben ya con
   * su fecha, al costo con que el motor los habria sacado. */
  const enNov = async (productId: string, tipo: string, cantidad: number, costo: string, deAlmacen: boolean) => ({
    movementId: (await query<any>(
      `INSERT INTO inventory_movements (company_id, product_id, movement_type, quantity, unit_cost,
                                        warehouse_from_id, warehouse_to_id, reference_type, reason, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'ensayo','ENS-CP','2026-11-15 18:00:00') RETURNING id`,
      [companyId, productId, tipo, cantidad, costo, deAlmacen ? almacenId : null, deAlmacen ? null : almacenId])).rows[0].id });
  const venta = await enNov(clavo, 'SALE_OUT', 100, '0.979592', true);
  const dev = await enNov(clavo, 'CUSTOMER_RETURN', 10, '0.979592', false);
  const reventa = await enNov(ajeno, 'SALE_OUT', 5, '7', true);
  /* Lo fabricado que sale sin venderse (merma de almacen 3, danado 2) y lo que
   * entra por ajuste (1): va a la cuenta de ajustes, no al costo de ventas.
   * 5 x 0.979592 = 4.89796 → 4.90; 1 x 0.979592 → 0.98; neto 3.92. */
  await enNov(clavo, 'SHRINKAGE', 3, '0.979592', true);
  await enNov(clavo, 'DAMAGED', 2, '0.979592', true);
  await enNov(clavo, 'ADJUSTMENT_IN', 1, '0.979592', false);
  await enNov(ajeno, 'SHRINKAGE', 1, '7', true);
  void applyMovement;
  const esperado = (await query<any>(
    `SELECT ROUND(SUM(CASE WHEN movement_type='SALE_OUT' THEN 1 ELSE -1 END * quantity * unit_cost), 2)::text AS v
       FROM inventory_movements WHERE id = ANY($1::uuid[])`, [[venta.movementId, dev.movementId]])).rows[0].v;
  const cv = await costoVentasDelMes(companyId, 2026, 11);
  const linea = cv.productos.find((p: any) => p.productId === clavo);
  check('el clavo vendido 100 y devuelto 10, a su costo del kardex', linea && num(linea.vendido) === 100 && num(linea.devuelto) === 10
    && linea.costo === esperado, `${JSON.stringify(linea)} esperado ${esperado}`);
  check('LO DE REVENTA NO ENTRA', !cv.productos.some((p: any) => p.productId === ajeno));
  check('SALIDAS QUE NO SON VENTA: merma y danado $4.90, entrada por ajuste $0.98',
    linea && linea.ajusteSalidas === '4.90' && linea.ajusteEntradas === '0.98', JSON.stringify(linea));
  check('y no se mezclan con el costo de ventas', linea && linea.costo === esperado);
  const solo = cv.productos.length === 1;
  const hc = await contabilizarCostoVentas(companyId, 2026, 11, userId);
  check('se contabiliza noviembre', hc.estado === 'HECHA', JSON.stringify(hc));
  if (solo) check('cargo costo de ventas por lo mismo que dice el kardex', num(await saldoRol(companyId, cuentas.PROD_COSTO_VENTA)) === num(esperado));
  check('LOS AJUSTES VAN A SU CUENTA: neto $3.92', num(await saldoRol(companyId, cuentas.PROD_AJUSTE_TERM)) === 3.92,
    String(await saldoRol(companyId, cuentas.PROD_AJUSTE_TERM)));
  check('una vez', (await contabilizarCostoVentas(companyId, 2026, 11, userId)).estado === 'YA_ESTABA');
  const cvd = await queDice(() => contabilizarCostoVentas(companyId, 2026, 12, userId));
  check('DICIEMBRE NO HA TERMINADO: todavia no', /no ha terminado/.test(cvd), cvd);

  console.log('\n--- 12. La balanza de produccion cuadra ---');
  const bal = (await query<any>(
    `SELECT SUM(l.cargo)::text AS c, SUM(l.abono)::text AS a FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
      WHERE e.company_id = $1 AND e.origen = 'PRODUCCION'`, [companyId])).rows[0];
  check('todas las polizas de produccion juntas: cargos = abonos', bal.c === bal.a, `${bal.c} ${bal.a}`);
  const term = num(await saldoRol(companyId, cuentas.PROD_TERM));
  const kardexTerm = num((await query<any>(
    `SELECT ROUND(SUM(e.costo_total), 2)::text AS v FROM orden_entregas e WHERE e.orden_id = ANY($1::uuid[]) AND e.tipo <> 'MERMA'`,
    [[A.id, B.id]])).rows[0].v) - num(esperado) - 3.92;
  if (solo) check('terminados en la balanza = entradas de las ordenes − costo de lo vendido − ajustes', Math.abs(term - kardexTerm) < 0.005, `${term} ${kardexTerm}`);
}

async function limpiar(companyId: string) {
  // Las polizas primero: su lazo apunta a las ordenes.
  await query(`DELETE FROM journal_entries WHERE id IN (SELECT entry_id FROM produccion_polizas WHERE company_id = $1)`, [companyId]);
  await query(`DELETE FROM accounting_cuentas_fijas WHERE company_id = $1 AND agrupador LIKE 'PROD\\_%'`, [companyId]);
  await query(`DELETE FROM accounting_accounts WHERE company_id = $1 AND codigo LIKE 'ENS-CP-%'`, [companyId]);
  const prods = (await query<any>(`SELECT id FROM products WHERE company_id = $1 AND sku LIKE 'ENS-CP-%'`, [companyId])).rows.map((p) => p.id);
  const ords = (await query<any>(`SELECT id FROM ordenes_produccion WHERE receta_id = $1`, [RECETA])).rows.map((o) => o.id);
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
  if (periodoTocado) {
    await query(`UPDATE accounting_periods SET estado = $4 WHERE company_id = $1 AND anio = $2 AND mes = $3`,
      [companyId, periodoTocado.anio, periodoTocado.mes, periodoTocado.estado]);
  }
}

main()
  .catch((e) => { console.error('\nEl ensayo reviento:', e.message, e.stack); process.exitCode = 1; })
  .finally(() => closePool());
