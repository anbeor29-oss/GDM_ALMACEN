/**
 * Ensayo de la fase 5 —mano de obra, maquina y energia— contra Postgres.
 *
 * Lo que jest no puede ver:
 *
 *   · que las checadas se agrupen por el dia DE MEXICO con la base en UTC, como
 *     en Render: un turno que empieza a las 22:00 es del dia en que empezo, y
 *     en UTC ya es el dia siguiente;
 *   · que el candado de persona-dia aguante dos repartos aplicados A LA VEZ
 *     (garantia G6) y que anular lo suelte;
 *   · que los NUMERIC vuelvan como texto y las cuentas cuadren al centavo;
 *   · que la conciliacion de energia tome las horas de las ordenes del mes.
 *
 * Todo lleva prefijo ENS- o los identificadores fijos de abajo, y se borra al
 * final aunque el ensayo truene. Las checadas son de un trabajador inventado.
 *
 * Correr:  npx ts-node scripts/ensayo/conversion.ts
 */
import * as path from 'path';
import * as dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
process.env.PGOPTIONS = '-c TimeZone=UTC';

import { query, closePool } from '../../src/config/database';
import { HOY_MX } from '../../src/utils/fecha-mx';
import {
  crearOrden, autorizarOrden, liberarOrden, consumir, cancelarOrden, ordenDe,
} from '../../src/modules/produccion/ordenes.service';
import { guardarOperacion, autorizarVersion } from '../../src/modules/produccion/recetas.service';
import { conciliacionDe, ligarEmpleado } from '../../src/modules/produccion/recursos.service';
import {
  proponerReparto, ajustarLinea, aplicarReparto, anularReparto, descartarReparto,
  repartoDe, repartosDe, conversionDeOrden, conversionDeLote, capacidadDelMes,
} from '../../src/modules/produccion/conversion.service';

let ok = 0;
const fallos: string[] = [];
function check(nombre: string, cond: boolean, detalle: any = '') {
  if (cond) { ok++; console.log(`   OK  ${nombre}`); }
  else { fallos.push(`${nombre}${detalle !== '' ? ` — ${detalle}` : ''}`); console.log(`  MAL  ${nombre}  ${detalle}`); }
}
async function queDice(fn: () => Promise<any>): Promise<string> {
  try { await fn(); return ''; } catch (e: any) { return e.message || String(e); }
}

// Identificadores fijos: `limpiar` encuentra lo de un ensayo que se corto.
const RECETA   = 'e5a80000-0000-4000-8000-0000000000a1';
const VERSION  = 'e5a80000-0000-4000-8000-0000000000b1';
const L1       = 'e5a80000-0000-4000-8000-0000000000c1';
const OFICINA  = 'e5a80000-0000-4000-8000-0000000000c2';
const M1       = 'e5a80000-0000-4000-8000-0000000000d1';
const P1       = 'e5a80000-0000-4000-8000-0000000000d2';
const P2       = 'e5a80000-0000-4000-8000-0000000000d3';
const EMPLEADO = 'e5a80000-0000-4000-8000-0000000000e1';
const LUZ      = 'e5a80000-0000-4000-8000-0000000000f1';

/* Dias fijos y pasados: el ensayo no depende de que hora sea. */
const D1 = '2026-12-07';
const D2 = '2026-12-08';
const D3 = '2026-12-09';
const D4 = '2026-12-10';
const D5 = '2026-12-11';

async function main() {
  console.log('\n=== ENSAYO: mano de obra, maquina y energia (fase 5) ===\n');
  const emp = await query<any>(
    `SELECT id FROM companies WHERE deleted_at IS NULL ORDER BY created_at LIMIT 1`);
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
    `SELECT (SELECT COUNT(*) FROM recursos WHERE id = ANY($1::uuid[]))
          + (SELECT COUNT(*) FROM centros_costo WHERE id = ANY($2::uuid[]))
          + (SELECT COUNT(*) FROM nomina_empleados WHERE id = $3)
          + (SELECT COUNT(*) FROM checador_evento WHERE empleado_id = $3)
          + (SELECT COUNT(*) FROM repartos_mano_obra WHERE centro_costo_id = ANY($2::uuid[]))
          + (SELECT COUNT(*) FROM products WHERE sku LIKE 'ENS-CV-%')
          + (SELECT COUNT(*) FROM recetas WHERE id = $4)
          + (SELECT COUNT(*) FROM fuentes_energia WHERE id = $5) AS n`,
    [[M1, P1, P2], [L1, OFICINA], EMPLEADO, RECETA, LUZ]);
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
  // =======================================================================
  console.log('--- 1. El taller ---');
  const producto = async (sku: string, unidad: string) => (await query<any>(
    `INSERT INTO products (company_id, sku, name, clave_sat, unit_code, unit_name, base_price, avg_cost, last_cost)
     VALUES ($1,$2,$2,'01010101',$3,$3,0,0,0) RETURNING id`, [companyId, sku, unidad])).rows[0].id;
  const bolsa = await producto('ENS-CV-BOLSA', 'H87');
  const pellet = await producto('ENS-CV-PELLET', 'KGM');
  await query(
    `INSERT INTO warehouse_stock (warehouse_id, product_id, quantity, avg_cost) VALUES ($1,$2,500,40)`,
    [almacenId, pellet]);
  await query(`UPDATE products SET avg_cost = 40, last_cost = 40, stock_quantity = 500 WHERE id = $1`, [pellet]);

  await query(
    `INSERT INTO centros_costo (id, company_id, codigo, nombre, tipo) VALUES
       ($1,$3,'ENS-CV-L1','Línea ENSAYO','PRODUCTIVO'), ($2,$3,'ENS-CV-OF','Oficina ENSAYO','GASTO')`,
    [L1, OFICINA, companyId]);
  await query(
    `INSERT INTO nomina_empleados (id, company_id, num_empleado, nombre, apellido_pat, rfc, curp, fecha_ingreso)
     VALUES ($1,$2,'ENS-CV-01','Persona','ENSAYO','XAXX010101000','ENSA000101HDFXXX01','2020-01-01')`,
    [EMPLEADO, companyId]);
  await query(
    `INSERT INTO recursos (id, company_id, centro_costo_id, codigo, nombre, tipo, horas_normales_mes, empleado_id) VALUES
       ($1,$4,$5,'ENS-CV-M1','Extrusora ENSAYO','MAQUINA',100,NULL),
       ($2,$4,$5,'ENS-CV-P1','Operario ENSAYO','PERSONA',200,NULL),
       ($3,$4,$5,'ENS-CV-P2','Ayudante sin expediente ENSAYO','PERSONA',200,NULL)`,
    [M1, P1, P2, companyId, L1]);
  /* El enlace por la funcion de la pantalla, contra el indice unico de verdad. */
  await ligarEmpleado(companyId, P1, EMPLEADO);
  check('una maquina no se liga a un trabajador',
    /una máquina no checa/.test(await queDice(() => ligarEmpleado(companyId, M1, EMPLEADO))));
  check('UN TRABAJADOR, UNA PERSONA: no se liga a otra',
    /ya es la persona ENS-CV-P1/.test(await queDice(() => ligarEmpleado(companyId, P2, EMPLEADO))));
  const ligado = (await query<any>(`SELECT empleado_id FROM recursos WHERE id = $1`, [P1])).rows[0];
  check('el operario quedo ligado a su trabajador', ligado.empleado_id === EMPLEADO);
  /* Vigentes desde antes de los dias del ensayo. La de la maquina trae ADEMAS
   * $5/h de energia: como tambien tiene consumo declarado, esa se tiene que
   * quitar para no cobrar la luz dos veces. */
  await query(
    `INSERT INTO tarifas_recurso (company_id, recurso_id, costo_directo_hora, factor_prestaciones,
                                  depreciacion_hora, energia_hora, vigente_desde) VALUES
       ($1,$2,0,0,40,5,'2026-11-01'), ($1,$3,50,40,0,0,'2026-11-01')`, [companyId, M1, P1]);
  await query(
    `INSERT INTO fuentes_energia (id, company_id, codigo, nombre, tipo, unidad_compra)
     VALUES ($1,$2,'ENS-CV-LUZ','Luz ENSAYO','ELECTRICA','KWH')`, [LUZ, companyId]);
  await query(
    `INSERT INTO energia_tarifas (company_id, fuente_id, precio_unidad, vigente_desde)
     VALUES ($1,$2,3,'2026-11-01')`, [companyId, LUZ]);
  await query(
    `INSERT INTO recurso_consumo_energia (company_id, recurso_id, fuente_id, consumo, base)
     VALUES ($1,$2,$3,10,'HORA')`, [companyId, M1, LUZ]);

  // La receta: 250 bolsas llevan 1 kg y 30 min de extrusora y 45 min de gente.
  await query(
    `INSERT INTO recetas (id, company_id, product_id, nombre, cantidad_base, unidad_base)
     VALUES ($1,$2,$3,'ENS-CV Bolsa',250,'H87')`, [RECETA, companyId, bolsa]);
  await query(
    `INSERT INTO receta_versiones (id, company_id, receta_id, version, estado)
     VALUES ($1,$2,$3,1,'BORRADOR')`, [VERSION, companyId, RECETA]);
  await query(
    `INSERT INTO receta_insumos (company_id, version_id, product_id, cantidad, unidad, merma_pct, orden)
     VALUES ($1,$2,$3,1,'KGM',0,0)`, [companyId, VERSION, pellet]);
  await query(
    `INSERT INTO receta_salidas (company_id, version_id, product_id, tipo, cantidad, unidad)
     VALUES ($1,$2,$3,'PRINCIPAL',250,'H87')`, [companyId, VERSION, bolsa]);

  // =======================================================================
  console.log('\n--- 2. La etapa dice donde y en que maquina ---');
  check('una persona no es maquina de una etapa',
    /no es una máquina/.test(await queDice(() => guardarOperacion(companyId, VERSION,
      { secuencia: 10, nombre: 'Extrusión', minutosMaquina: '30', minutosHombre: '45', recursoId: P1 }))));
  check('en un centro de gasto no se fabrica',
    /no es un centro productivo/.test(await queDice(() => guardarOperacion(companyId, VERSION,
      { secuencia: 10, nombre: 'Extrusión', minutosMaquina: '30', minutosHombre: '45', centroCostoId: OFICINA }))));
  check('la maquina manda su centro: no se acepta otro',
    /está en Línea ENSAYO/.test(await queDice(() => guardarOperacion(companyId, VERSION,
      { secuencia: 10, nombre: 'Extrusión', minutosMaquina: '30', minutosHombre: '45', recursoId: M1, centroCostoId: OFICINA }))));
  /* Primero sin maquina y luego con ella, en la MISMA etapa: asi se ve que
   * cambiar la maquina de una etapa ya guardada si se guarda (sabotaje S22). */
  await guardarOperacion(companyId, VERSION,
    { secuencia: 10, nombre: 'Extrusión', minutosMaquina: '30', minutosHombre: '45', centroCostoId: L1 });
  await guardarOperacion(companyId, VERSION,
    { secuencia: 10, nombre: 'Extrusión', minutosMaquina: '30', minutosHombre: '45', recursoId: M1 });
  const op = (await query<any>(
    `SELECT centro_costo_id, recurso_id FROM receta_operaciones WHERE version_id = $1`, [VERSION])).rows[0];
  check('la etapa quedo con la maquina y SU centro', op.recurso_id === M1 && op.centro_costo_id === L1, JSON.stringify(op));
  await autorizarVersion(companyId, VERSION, userId);

  const lote = await conversionDeLote(companyId, VERSION, '1000', 'H87');
  check('el simulador: 1,000 bolsas son 2 h de extrusora a $40 (sin los $5 de luz de la tarifa)',
    lote.horasMaquina === '2' && lote.importeMaquina === '80.00', `${lote.horasMaquina} ${lote.importeMaquina}`);
  check('y 20 kWh a $3', lote.kwh === '20' && lote.importeEnergia === '60.00', `${lote.kwh} ${lote.importeEnergia}`);
  check('y avisa que quito la energia de la tarifa', lote.avisos.join(' ').includes('dos veces'));

  // =======================================================================
  console.log('\n--- 3. Dos ordenes en proceso ---');
  const enProceso = async (cantidad: string, inicio: string) => {
    const o = await crearOrden(companyId, userId, {
      versionId: VERSION, cantidad, almacenInsumosId: almacenId, almacenTerminadoId: almacenId,
    });
    await autorizarOrden(companyId, userId, o.id);
    await liberarOrden(companyId, userId, o.id);
    await consumir(companyId, userId, 'ensayo@ensayo', o.id, [{ productId: pellet, cantidad: '1' }], `ENS-CV-${o.id}`);
    /* El primer consumo pone HOY como inicio. Se recorre a un dia pasado para
     * poder repartir checadas de ese dia: es lo unico que el ensayo finge. */
    await query(`UPDATE ordenes_produccion SET fecha_inicio = $2 WHERE id = $1`, [o.id, inicio]);
    return o;
  };
  const A = await enProceso('1000', D1);   // escala 4: 3 h de gente, 2 h de maquina
  const B = await enProceso('250', D2);    // escala 1: 0.75 h de gente, 0.5 h de maquina
  check('las dos en proceso', (await ordenDe(companyId, A.id)).estado === 'EN_PROCESO');

  // =======================================================================
  console.log('\n--- 4. Las checadas ---');
  const checa = (tipo: string, fecha: string, hora: string) => query(
    `INSERT INTO checador_evento (company_id, empleado_id, tipo, ts)
     VALUES ($1,$2,$3,($4::date + $5::time)::timestamp AT TIME ZONE 'America/Mexico_City')`,
    [companyId, EMPLEADO, tipo, fecha, hora]);
  await checa('ENTRADA', D1, '08:00'); await checa('COMIDA_INICIO', D1, '13:00');
  await checa('COMIDA_FIN', D1, '14:00'); await checa('SALIDA', D1, '17:00');         // 8 h
  await checa('ENTRADA', D2, '08:00'); await checa('SALIDA', D2, '12:00');             // 4 h
  await checa('ENTRADA', D3, '08:00');                                                 // sin salida
  await checa('ENTRADA', D4, '22:00'); await checa('SALIDA', D5, '06:00');             // noche: 8 h del D4

  // =======================================================================
  console.log('\n--- 5. Proponer ---');
  check('un centro de gasto no se reparte',
    /centro de gasto/.test(await queDice(() => proponerReparto(companyId, userId, { centroId: OFICINA, desde: D1, hasta: D3 }))));
  const hoy = (await query<any>(`SELECT TO_CHAR(${HOY_MX}, 'YYYY-MM-DD') AS h,
                                       TO_CHAR(${HOY_MX} + 1, 'YYYY-MM-DD') AS m`)).rows[0];
  check('un dia que no ha pasado no se reparte',
    /no han pasado/.test(await queDice(() => proponerReparto(companyId, userId, { centroId: L1, desde: hoy.h, hasta: hoy.m }))));

  const r1 = await proponerReparto(companyId, userId, { centroId: L1, desde: D1, hasta: D3 });
  const de = (r: any, fecha: string, orden: string | null) =>
    r.lineas.find((l: any) => l.fecha === fecha && l.ordenId === orden)?.horas;
  check('el D1 solo estaba A: sus 8 h completas', de(r1, D1, A.id) === '8', de(r1, D1, A.id));
  check('el D2 estaban las dos: 4 h partidas 3 a 0.75 de estandar', de(r1, D2, A.id) === '3.2' && de(r1, D2, B.id) === '0.8',
    `${de(r1, D2, A.id)} ${de(r1, D2, B.id)}`);
  check('el D3 no tiene salida: no se reparte nada', !r1.lineas.some((l: any) => l.fecha === D3));
  check('y se avisa', r1.avisos.join(' ').includes('no tiene salida'));
  check('el ayudante sin trabajador ligado se avisa', r1.avisos.join(' ').includes('ENS-CV-P2'));
  check('nace PROPUESTO y cuadra', r1.estado === 'PROPUESTO' && r1.sePuedeAplicar, r1.estado);
  check('la fecha visible va DD/MM/AAAA', r1.desde === '07/12/2026' && r1.lineas[0].fechaTxt === '07/12/2026', r1.desde);
  check('un NUMERIC vuelve como texto, no como number', typeof r1.lineas[0].horas === 'string');

  const noche = await proponerReparto(companyId, userId, { centroId: L1, desde: D4, hasta: D4 });
  check('EL TURNO DE NOCHE ES DEL DIA EN QUE EMPEZO, con la base en UTC',
    noche.lineas.length === 2 && noche.horas === '8' && noche.lineas.every((l: any) => l.fecha === D4),
    JSON.stringify(noche.lineas.map((l: any) => [l.fecha, l.horas])));

  // =======================================================================
  console.log('\n--- 6. Corregir ---');
  await ajustarLinea(companyId, r1.id, { recursoId: P1, fecha: D2, ordenId: B.id, horas: '0' });
  let r = await repartoDe(companyId, r1.id);
  check('quitar horas descuadra el dia, y se ve', !r.sePuedeAplicar && r.descuadres[0]?.fecha === D2, JSON.stringify(r.descuadres));
  check('y no se aplica', /No cuadra: el 08\/12\/2026/.test(await queDice(() => aplicarReparto(companyId, userId, r1.id))));
  r = await ajustarLinea(companyId, r1.id, { recursoId: P1, fecha: D2, ordenId: null, horas: '0.8' });
  check('la hora que no fue a ninguna orden va a «sin orden», y cuadra',
    r.sePuedeAplicar && r.horasSinOrden === '0.8', `${r.sePuedeAplicar} ${r.horasSinOrden}`);
  /* El renglon propuesto no se borra al ponerlo en cero: queda a la vista que
   * el motor propuso 0.8 h y alguien decidio otra cosa. */
  const quitado = r.lineas.find((l: any) => l.ordenId === B.id);
  check('lo propuesto que se corrigio sigue a la vista, en cero',
    quitado?.horas === '0' && quitado?.horasPropuestas === '0.8', JSON.stringify(quitado));
  check('no se le cargan horas a una orden que no habia empezado',
    /no había empezado/.test(await queDice(() => ajustarLinea(companyId, r1.id, { recursoId: P1, fecha: D1, ordenId: B.id, horas: '1' }))));

  // =======================================================================
  console.log('\n--- 7. Aplicar ---');
  const ap = await aplicarReparto(companyId, userId, r1.id);
  check('se aplica: dos dias, una orden', ap.aplicado && ap.dias === 2 && ap.ordenes === 1, JSON.stringify(ap));
  r = await repartoDe(companyId, r1.id);
  const l1 = r.lineas.find((l: any) => l.fecha === D1)!;
  check('LA TARIFA SE FOTOGRAFIA: $50 + 40% = $70 la hora', l1.tarifaHora === '70' && l1.importe === '560.00',
    `${l1.tarifaHora} ${l1.importe}`);
  check('lo sin orden tambien lleva su costo', r.lineas.find((l: any) => !l.ordenId)?.importe === '56.00');
  check('APLICAR OTRA VEZ NO REPITE NADA', (await aplicarReparto(companyId, userId, r1.id)).yaEstaba === true);
  const candado = Number((await query<any>(
    `SELECT COUNT(*) AS n FROM reparto_dias_aplicados WHERE reparto_id = $1`, [r1.id])).rows[0].n);
  check('el candado tiene los dos dias', candado === 2, candado);
  const evs = (await ordenDe(companyId, A.id)).eventos.map((e: any) => e.detalle).join(' | ');
  check('la historia de la orden lo cuenta', evs.includes('11.20 h de mano de obra') || evs.includes('11.2 h de mano de obra'), evs);

  const otra = await queDice(() => proponerReparto(companyId, userId, { centroId: L1, desde: D1, hasta: D3 }));
  check('LO YA REPARTIDO NO SE VUELVE A PROPONER', /No hay horas que repartir/.test(otra) && /ya se repartió/.test(otra), otra);

  // --- Dos repartos del mismo dia, aplicados a la vez ----------------------
  const n2 = await proponerReparto(companyId, userId, { centroId: L1, desde: D4, hasta: D4 });
  const dicen = await Promise.all([noche.id, n2.id].map((id) => queDice(() => aplicarReparto(companyId, userId, id))));
  const ganaron = dicen.filter((d) => d === '').length;
  check('DOS REPARTOS DEL MISMO DIA A LA VEZ: entra uno, el otro choca con el candado',
    ganaron === 1 && dicen.some((d) => /ya se repartió en el reparto del 10\/12\/2026 al 10\/12\/2026/.test(d)),
    JSON.stringify(dicen));
  const perdedor = dicen[0] === '' ? n2.id : noche.id;
  check('el que perdio sigue PROPUESTO y sin tarifas', (await repartoDe(companyId, perdedor)).estado === 'PROPUESTO');
  await descartarReparto(companyId, perdedor);
  check('y se puede descartar', !(await repartosDe(companyId)).some((x: any) => x.id === perdedor));

  // =======================================================================
  console.log('\n--- 8. Lo que lleva la orden ---');
  const ca = await conversionDeOrden(companyId, A.id);
  check('material: 1 kg a $40', ca.material === '40.00', ca.material);
  /* La noche del D4 tambien se partio entre las dos: 6.4 a A y 1.6 a B. */
  check('gente: 8 + 3.2 + 6.4 (noche) = 17.6 h a $70', ca.manoObra.horasAplicadas === '17.6' && ca.manoObra.importe === '1232.00',
    `${ca.manoObra.horasAplicadas} ${ca.manoObra.importe}`);
  check('maquina estandar: 2 h a $40', ca.maquina.horas === '2' && ca.maquina.importe === '80.00', `${ca.maquina.horas} ${ca.maquina.importe}`);
  check('energia: 20 kWh a $3', ca.energia.kwh === '20' && ca.energia.importe === '60.00', JSON.stringify(ca.energia));
  check('total al centavo', ca.total === '1412.00', ca.total);
  check('con las tarifas del dia en que empezo', ca.fechaTarifas === '07/12/2026', ca.fechaTarifas);
  check('y dice que lleva mas gente de la estandar', ca.avisos.join(' ').includes('más de lo estándar'));

  // =======================================================================
  console.log('\n--- 9. Capacidad del mes y energia ---');
  const cap = await capacidadDelMes(companyId, 2026, 12);
  const m1 = cap.renglones.find((x: any) => x.recursoId === M1) as any;
  check('la extrusora: 2 + 0.5 h estandar de las ordenes que empezaron en diciembre', m1?.horasReales === '2.5', m1?.horasReales);
  /* A $40 y no a $45: su energia va por consumo, igual que en la orden. Si la
   * capacidad cobrara los $5 de la tarifa, lo ocioso costaria una luz que la
   * orden nunca cobro. */
  check('lo no usado de la extrusora va al resultado: 97.5 h x $40', m1?.noAbsorbido === '3900.00', m1?.noAbsorbido);
  const p1 = cap.renglones.find((x: any) => x.recursoId === P1) as any;
  check('el operario: 19.2 h a ordenes, 0.8 sin orden', p1?.horasReales === '19.2' && p1?.sinOrden === '0.8',
    `${p1?.horasReales} ${p1?.sinOrden}`);
  await cancelarOrden(companyId, userId, B.id, 'ENSAYO');
  const cap2 = await capacidadDelMes(companyId, 2026, 12);
  check('una orden cancelada deja de contar horas de maquina',
    (cap2.renglones.find((x: any) => x.recursoId === M1) as any)?.horasReales === '2');

  await query(
    `INSERT INTO energia_consumos (company_id, fuente_id, periodo_desde, periodo_hasta, cantidad, importe_energia)
     VALUES ($1,$2,'2026-12-01','2026-12-31',100,300)`, [companyId, LUZ]);
  const conc = await conciliacionDe(companyId, LUZ, 2026, 12);
  check('LA CONCILIACION ESTIMA CON LAS ORDENES DEL MES: 2 h x 10 kWh', Number(conc.estimado) === 20, conc.estimado);
  check('y lo demas de la factura queda por explicar', Number(conc.diferencia) === 80, conc.diferencia);

  // =======================================================================
  console.log('\n--- 10. Anular ---');
  check('anular pide motivo', /Di por qué/.test(await queDice(() => anularReparto(companyId, userId, r1.id, ''))));
  await anularReparto(companyId, userId, r1.id, 'ENSAYO: se cargó mal');
  const libres = Number((await query<any>(
    `SELECT COUNT(*) AS n FROM reparto_dias_aplicados WHERE reparto_id = $1`, [r1.id])).rows[0].n);
  check('anular suelta el candado', libres === 0, libres);
  const ca2 = await conversionDeOrden(companyId, A.id);
  check('y la orden deja de cargar esas horas: queda la noche', ca2.manoObra.horasAplicadas === '6.4', ca2.manoObra.horasAplicadas);
  const r3 = await proponerReparto(companyId, userId, { centroId: L1, desde: D1, hasta: D2 });
  check('esos dias se pueden volver a repartir', r3.horas === '12', r3.horas);
  check('lo anulado ya no se aplica', /anulado/.test(await queDice(() => aplicarReparto(companyId, userId, r1.id))));
}

async function limpiar(companyId: string) {
  const prods = (await query<any>(
    `SELECT id FROM products WHERE company_id = $1 AND sku LIKE 'ENS-CV-%'`, [companyId])).rows.map((p) => p.id);
  const ords = (await query<any>(
    `SELECT id FROM ordenes_produccion WHERE receta_id = $1`, [RECETA])).rows.map((o) => o.id);
  await query(`DELETE FROM repartos_mano_obra WHERE centro_costo_id = ANY($1::uuid[])`, [[L1, OFICINA]]);
  for (const t of ['orden_eventos', 'orden_consumos', 'orden_reservas', 'orden_insumos']) {
    await query(`DELETE FROM ${t} WHERE orden_id = ANY($1::uuid[])`, [ords]);
  }
  await query(`DELETE FROM ordenes_produccion WHERE id = ANY($1::uuid[])`, [ords]);
  for (const t of ['receta_insumos', 'receta_salidas', 'receta_operaciones']) {
    await query(`DELETE FROM ${t} WHERE version_id = $1`, [VERSION]);
  }
  await query(`DELETE FROM receta_versiones WHERE id = $1`, [VERSION]);
  await query(`DELETE FROM recetas WHERE id = $1`, [RECETA]);
  await query(`DELETE FROM energia_consumos WHERE fuente_id = $1`, [LUZ]);
  await query(`DELETE FROM energia_conciliacion WHERE fuente_id = $1`, [LUZ]);
  await query(`DELETE FROM fuentes_energia WHERE id = $1`, [LUZ]);       // tarifas y consumos por recurso: en cascada
  await query(`DELETE FROM tarifas_recurso WHERE recurso_id = ANY($1::uuid[])`, [[M1, P1, P2]]);
  await query(`DELETE FROM recursos WHERE id = ANY($1::uuid[])`, [[M1, P1, P2]]);
  await query(`DELETE FROM checador_evento WHERE empleado_id = $1`, [EMPLEADO]);
  await query(`DELETE FROM nomina_empleados WHERE id = $1`, [EMPLEADO]);
  await query(`DELETE FROM centros_costo WHERE id = ANY($1::uuid[])`, [[L1, OFICINA]]);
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
