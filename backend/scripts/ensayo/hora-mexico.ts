/**
 * Ensayo de LA HORA DE MEXICO contra Postgres, con la base en UTC como en Render
 * (ERRORES #210 y #213).
 *
 * En la maquina de quien programa la base corre en hora de Mexico y nada de esto se
 * ve: el Kardex cortaba el mes en UTC, lo que vence hoy salia vencido despues de las
 * 18:00 y las bitacoras se escribian seis horas adelante.
 *
 * EL RELOJ ESTA PARADO en el 26/12/2026 a las 19:30, cuando en UTC ya es dia 27. En la
 * base, con un `now()` que esta conexion encuentra antes que el de Postgres; en
 * JavaScript, con una `Date` que no avanza. Da lo mismo a que hora se corra, y un
 * `CURRENT_DATE` que se cuele no obedece a ese reloj: se delata solo.
 *
 * Todo lo siembra en una empresa propia, que se borra al final con lo suyo.
 *
 * Correr:  npx ts-node scripts/ensayo/hora-mexico.ts
 *          npx ts-node scripts/ensayo/hora-mexico.ts America/Mexico_City   como en local
 */

import * as path from 'path';
import * as dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const ZONA = process.argv[2] || 'UTC';
const AHORA = '2026-12-27T01:30:00Z';

process.env.TZ = ZONA;                    // el servidor corre en la misma zona que su base
process.env.PGOPTIONS = `-c TimeZone=${ZONA} -c search_path=ensayo_reloj,pg_catalog,public`;

const DateReal = Date;
(globalThis as any).Date = class extends DateReal {
  constructor(...a: any[]) { super(...((a.length ? a : [AHORA]) as [any])); }
  static now() { return DateReal.parse(AHORA); }
  static [Symbol.hasInstance](x: any) { return x instanceof DateReal; }
};

import * as XLSX from 'xlsx';
import { query, transaction, transactionQuery, closePool } from '../../src/config/database';
import {
  enMexicoSinZona, inicioEnMexico, HOY_MX, fechaHoraMx, fechaMx,
} from '../../src/utils/fecha-mx';
import { kardexDeProducto } from '../../src/modules/inventory/kardex.service';
import { getReport, toExcel } from '../../src/modules/inventory/inventory-export.service';
import inventario from '../../src/modules/inventory/inventory.routes';
import { costoVentasDelMes, cuadreDelMes } from '../../src/modules/produccion/contabilidad.service';
import { papelDeTrabajoExcel } from '../../src/modules/produccion/papel-trabajo.service';
import * as tesoreria from '../../src/modules/treasury/treasury.service';
import { detalleRemesa } from '../../src/modules/treasury/remesas.service';
import { listarEntregas } from '../../src/modules/nomina/expediente.service';
import { historialFacturas } from '../../src/modules/reports/historial-facturas.service';
import * as cotizaciones from '../../src/modules/cotizaciones/cotizaciones.service';
import { setConsentimiento } from '../../src/modules/checador/checador.service';
import integracionIva from '../../src/modules/integracion/iva-integracion.routes';
import * as descargas from '../../src/modules/sat-descarga/programacion.service';
import * as buzon from '../../src/modules/satgo/buzon-archivo.service';
import * as satgo from '../../src/modules/satgo/satgo.consultas.service';
import * as codificacion from '../../src/modules/accounting/codificacion-rfc.service';
import { serieInpc } from '../../src/modules/accounting/indicadores.service';
import * as opinion from '../../src/modules/accounting/opinion-cumplimiento.service';
import { bitacora } from '../../src/modules/compliance/compliance.service';
import * as onboarding from '../../src/modules/onboarding/onboarding.service';
import { listaDeEnvio } from '../../src/modules/nomina/envio-recibos.service';
import * as idse from '../../src/modules/nomina/imss-idse.service';
import * as sua from '../../src/modules/nomina/sua-export.service';
import * as reportes from '../../src/modules/nomina/reportes.service';
import { finiquitosTimbrados } from '../../src/modules/nomina/nomina-poliza.service';
import { listarExpedientes } from '../../src/modules/pld/pld.service';
import mostrador from '../../src/modules/pos/pos.routes';
import { createSale, closeDay } from '../../src/modules/pos/pos.service';
import { estadoDeVenta, listarMovimientos, ventasRecientes } from '../../src/modules/pos/pos-cambios.service';
import * as pac from '../../src/modules/pac/pac.service';

let ok = 0;
const fallos: string[] = [];

/** Compara lo que dio contra lo que se espera; si no, ensena los dos. */
function es(nombre: string, dio: any, esperado: any) {
  const [a, b] = [JSON.stringify(dio), JSON.stringify(esperado)];
  if (a === b) { ok++; console.log(`   OK  ${nombre}`); return; }
  fallos.push(`${nombre} — dio ${a}, se esperaba ${b}`);
  console.log(`  MAL  ${nombre}\n         dio       ${a}\n         esperaba  ${b}`);
}

const uno = async (sql: string, p: any[] = []) => Object.values((await query<any>(sql, p)).rows[0] || {})[0];

const E = 'e5a71e00-0000-4000-8000-000000000001';
const RFC = 'ENS010101AA1';
const ALMACEN = 'e5a71e00-0000-4000-8000-000000000002';
const PRODUCTO = 'e5a71e00-0000-4000-8000-000000000003';
const PROVEEDOR = 'e5a71e00-0000-4000-8000-000000000004';
const REMESA = 'e5a71e00-0000-4000-8000-000000000005';
const ANA = 'e5a71e00-0000-4000-8000-000000000006';
const BETO = 'e5a71e00-0000-4000-8000-000000000007';
const RECETA = 'e5a71e00-0000-4000-8000-000000000008';
const VERSION = 'e5a71e00-0000-4000-8000-000000000009';
const ORDEN = 'e5a71e00-0000-4000-8000-00000000000a';

/** Lo que escribiria `NOW()` en este momento, y como se tiene que leer. */
const MOMENTO = `TIMESTAMPTZ '${AHORA}'`;
const SE_LEE = '2026-12-26 19:30';

/** Llama a una ruta sin levantar el servidor, con la sesion que ya habria puesto el middleware. */
function ruta(router: any, metodo: string, camino: string, req: any): Promise<any> {
  const capa = router.stack.find((l: any) => l.route?.path === camino && l.route.methods[metodo]);
  return new Promise((listo, falla) => {
    const res: any = { status: () => res, json: (x: any) => listo(x.data) };
    capa.route.stack[capa.route.stack.length - 1].handle(
      { query: {}, body: {}, user: { companyId: E }, ...req }, res, falla);
  });
}

async function limpiar() {
  for (const antes of ['pos_returns', 'pos_sales', 'invoices']) {          // no dejan borrar el producto
    await query(`DELETE FROM ${antes} WHERE company_id = $1`, [E]);
  }
  await query(`DELETE FROM nomina_periodos WHERE company_id = $1`, [E]);   // arrastra los recibos
  await query(`DELETE FROM companies WHERE id = $1`, [E]);                 // y esta, lo demas
  await query(`DROP SCHEMA IF EXISTS ensayo_reloj CASCADE`);
}

async function preparar() {
  await query(`CREATE SCHEMA ensayo_reloj`);
  await query(`CREATE FUNCTION ensayo_reloj.now() RETURNS timestamptz LANGUAGE sql STABLE
               AS $$ SELECT ${MOMENTO} $$`);
  await query(`INSERT INTO companies (id, rfc, business_name) VALUES ($1, $2, 'ENSAYO DE LA HORA')`, [E, RFC]);
  await query(`INSERT INTO customers (id, company_id, rfc, business_name, es_proveedor)
               VALUES ($1, $2, 'ENS020202BB2', 'PROVEEDOR DEL ENSAYO', true)`, [PROVEEDOR, E]);
  for (const [id, num, nombre, rfc, curp] of [
    [ANA, 'ENS-1', 'ANA', 'ENSA800101AA1', 'ENSA800101MDFNSA01'],
    [BETO, 'ENS-2', 'BETO', 'ENSB800101BB2', 'ENSB800101HDFNSB02'],
  ]) {
    await query(
      `INSERT INTO nomina_empleados
         (id, company_id, num_empleado, nombre, apellido_pat, rfc, curp, fecha_ingreso)
       VALUES ($1, $2, $3, $4, 'ENSAYO', $5, $6, '2026-12-01')`, [id, E, num, nombre, rfc, curp]);
  }
}

/* ── 1. Las piezas de SQL, antes que nada ─────────────────────────────────── */
async function piezas() {
  console.log('\n--- 1. El reloj y las piezas de SQL ---');
  es(`la base esta en ${ZONA}`, await uno('SHOW TimeZone'), ZONA);
  es('y su reloj, parado', (await uno('SELECT NOW()') as any)?.toISOString(), new Date().toISOString());
  es('hoy es 26, no 27', await uno(`SELECT TO_CHAR(${HOY_MX}, 'YYYY-MM-DD')`), '2026-12-26');

  if (ZONA === 'UTC') {
    es('sin zona: da lo mismo que restar de UTC a Mexico, en ocho anios de instantes', await uno(
      `SELECT COUNT(*)::int FROM generate_series(TIMESTAMP '2020-01-01', '2027-12-31', '37 minutes') g(t)
        WHERE ${enMexicoSinZona('t')} <> t AT TIME ZONE 'UTC' AT TIME ZONE 'America/Mexico_City'`), 0);
  }
  await transaction(async (c) => {
    await transactionQuery(c, `SET LOCAL TimeZone = 'America/Mexico_City'`);
    const r = await transactionQuery<any>(c,
      `SELECT TO_CHAR(${enMexicoSinZona(`TIMESTAMP '${SE_LEE}'`)}, 'YYYY-MM-DD HH24:MI') AS lee`);
    es('y con la sesion en Mexico no le quita seis horas de mas', r.rows[0].lee, SE_LEE);
  });
  es('el dia empieza a las 06:00 de UTC',
    (await uno(`SELECT ${inicioEnMexico(`DATE '2026-12-01'`)}`) as any).toISOString(), '2026-12-01T06:00:00.000Z');
}

/* ── 2. El Kardex, por sus tres puertas ───────────────────────────────────── */
async function kardex() {
  console.log('\n--- 2. Kardex ---');
  await query(`INSERT INTO warehouses (id, company_id, code, name) VALUES ($1, $2, 'ENS-ALM', 'Almacen del ensayo')`, [ALMACEN, E]);
  await query(`INSERT INTO products (id, company_id, sku, name, clave_sat, unit_code)
               VALUES ($1, $2, 'ENS-KDX', 'Producto del ensayo', '01010101', 'H87')`, [PRODUCTO, E]);
  for (const [cuando, tipo, cantidad] of [
    ['2026-12-01T01:00:00Z', 'PURCHASE_IN', 100],      // 30/11 19:00 en Mexico
    ['2026-12-15T16:00:00Z', 'SALE_OUT', 10],          // 15/12 10:00
    ['2027-01-01T01:00:00Z', 'SALE_OUT', 5],           // 31/12 19:00
    ['2027-01-01T06:30:00Z', 'PURCHASE_IN', 7],        // 01/01 00:30
  ] as Array<[string, string, number]>) {
    const almacen = tipo === 'SALE_OUT' ? 'warehouse_from_id' : 'warehouse_to_id';
    await query(
      `INSERT INTO inventory_movements (company_id, product_id, movement_type, quantity, ${almacen}, created_at)
       VALUES ($1, $2, $3, $4, $5, $6::timestamptz)`, [E, PRODUCTO, tipo, cantidad, ALMACEN, cuando]);
  }

  const mes = async (anio: number, m: number, warehouseId?: string) => {
    const k = await kardexDeProducto({ companyId: E, productId: PRODUCTO, anio, mes: m, warehouseId });
    return [k.saldoInicial, k.movimientos.map((x) => x.fecha), k.resumen.existenciaFinal];
  };
  es('lo del 30 a las 19:00 es de noviembre', await mes(2026, 11), [0, ['2026-11-30 19:00'], 100]);
  const diciembre = [100, ['2026-12-15 10:00', '2026-12-31 19:00'], 85];
  es('lo del 31 a las 19:00 cierra diciembre, que abre con lo de noviembre', await mes(2026, 12), diciembre);
  es('y por almacen, igual', await mes(2026, 12, ALMACEN), diciembre);
  es('enero abre donde cerro diciembre', await mes(2027, 1), [85, ['2027-01-01 00:30'], 92]);

  const pestana = async (q: any) => {
    const d = await ruta(inventario, 'get', '/kardex', { query: { productId: PRODUCTO, ...q } });
    return [d.total, d.movements.map((m: any) => m.created_at)];
  };
  es('la pestana de Inventario: el 31 es el 31', await pestana({ from: '2026-12-31', to: '2026-12-31' }),
    [1, ['2026-12-31 19:00']]);
  es('y sin fechas salen todos, con su hora', await pestana({}),
    [4, ['2027-01-01 00:30', '2026-12-31 19:00', '2026-12-15 10:00', '2026-11-30 19:00']]);

  const libro = XLSX.read(await toExcel('kardex', E, { from: '2026-12-01', to: '2026-12-31' }));
  const hoja = XLSX.utils.sheet_to_json<any[]>(libro.Sheets[libro.SheetNames[0]], { header: 1 });
  es('el Excel del kardex de diciembre', hoja.slice(-2).map((f) => f[0]), ['31/12/2026', '15/12/2026']);
}

/** Lo que Produccion saca del kardex corta en el mismo punto, o no cuadran entre si. */
async function produccion() {
  console.log('\n--- 2b. Costo de ventas y papel de trabajo ---');
  await query(`INSERT INTO recetas (id, company_id, product_id, nombre, cantidad_base, unidad_base)
               VALUES ($1, $2, $3, 'Receta del ensayo', 1, 'H87')`, [RECETA, E, PRODUCTO]);
  await query(`INSERT INTO receta_versiones (id, company_id, receta_id, version) VALUES ($1, $2, $3, 1)`, [VERSION, E, RECETA]);
  await query(
    `INSERT INTO ordenes_produccion (id, company_id, folio, receta_id, version_id, product_id,
                                     cantidad, unidad, almacen_insumos_id, almacen_terminado_id)
     VALUES ($1, $2, 'ENS-1', $3, $4, $5, 1, 'H87', $6, $6)`, [ORDEN, E, RECETA, VERSION, PRODUCTO, ALMACEN]);
  for (const [cuando, costo] of [['2027-01-01T01:00:00Z', 30], ['2027-01-01T06:30:00Z', 4]]) {
    await query(
      `INSERT INTO orden_consumos (company_id, orden_id, product_id, warehouse_id, cantidad,
                                   unidad_almacen, costo_total, clave_evento, created_at)
       VALUES ($1, $2, $3, $4, 1, 'H87', $5, $6::text, $6::text::timestamptz)`, [E, ORDEN, PRODUCTO, ALMACEN, costo, cuando]);
  }

  const vendido = async (anio: number, m: number) =>
    (await costoVentasDelMes(E, anio, m)).productos.map((p: any) => Number(p.vendido));
  es('lo vendido el 31 a las 19:00 es costo de diciembre, no de enero',
    [await vendido(2026, 12), await vendido(2027, 1)], [[15], []]);
  const libro = XLSX.read((await papelDeTrabajoExcel(E, 2026, 12)).buffer);
  const dias = XLSX.utils.sheet_to_json<any[]>(libro.Sheets['Kardex'], { header: 1 })
    .map((f) => f[0]).filter((x) => /^\d\d\/\d\d\/\d{4}$/.test(x));
  es('y asi lo lista el papel de trabajo', dias, ['15/12/2026', '31/12/2026']);
  es('lo sacado esa noche cuenta como material en ordenes abiertas al cierre',
    (await cuadreDelMes(E, 2026, 12)).materialEnOrdenesAbiertas.total, '30.00');
}

/* ── 3. Lo que vence HOY todavia no esta vencido ──────────────────────────── */
async function vencimientos() {
  console.log('\n--- 3. Tesoreria ---');
  await query(`INSERT INTO payment_runs (id, company_id, folio, payment_date) VALUES ($1, $2, 1, '2026-12-28')`, [REMESA, E]);
  for (const [cual, vence, monto] of [
    ['ayer', '2026-12-25', 1], ['hoy', '2026-12-26', 10], ['manana', '2026-12-27', 100],
    ['en 7', '2027-01-02', 1000], ['en 8', '2027-01-03', 10000],
  ]) {
    await query(
      `INSERT INTO supplier_payments_schedule
         (company_id, supplier_id, payment_run_id, invoice_number, due_date, amount)
       VALUES ($1, $2, $3, $4, $5, $6)`, [E, PROVEEDOR, REMESA, cual, vence, monto]);
  }

  const pagos = await tesoreria.listPayments(E);
  es('pagos: vencido solo lo de ayer', pagos.map((p: any) => `${p.invoice_number}: ${p.bucket}`),
    ['ayer: OVERDUE', 'hoy: THIS_WEEK', 'manana: THIS_WEEK', 'en 7: THIS_WEEK', 'en 8: UPCOMING']);
  es('y los dias que faltan', pagos.map((p: any) => p.days_to_due), [-1, 0, 1, 7, 8]);

  const r = await tesoreria.getSummary(E);
  es('resumen: un peso vencido, y tres por pagar en la semana',
    [r.overdue_amount, r.overdue_count, r.week_amount, r.week_count].map(Number), [1, 1, 1110, 3]);

  const { renglones } = await detalleRemesa(E, REMESA);
  es('la remesa marca vencida solo la de ayer',
    renglones.filter((x: any) => x.vencida).map((x: any) => x.invoice_number), ['ayer']);

  const reporte = await getReport('payments-week').fetch(E, {});
  es('el reporte de pagos programados dice lo mismo', reporte.map((x: any) => x.bucket),
    ['VENCIDO', 'ESTA SEMANA', 'ESTA SEMANA', 'ESTA SEMANA', 'PROXIMO']);

  await tesoreria.cancelPayment(E, pagos[4].id, 'ensayo');
  es('una cancelacion se fecha hoy',
    await uno(`SELECT TRIM(notes, E'\\n ') FROM supplier_payments_schedule WHERE id = $1`, [pagos[4].id]),
    '[Cancelado 2026-12-26] — ensayo');
}

/* ── 4. Lo demas que pregunta que dia es hoy ──────────────────────────────── */
async function hoy() {
  console.log('\n--- 4. Los otros «hoy» ---');
  for (const [articulo, toca] of [['toca hoy', '2026-12-26'], ['toca manana', '2026-12-27']]) {
    await query(
      `INSERT INTO nomina_entregas (company_id, empleado_id, tipo, articulo, fecha_entrega, fecha_reposicion)
       VALUES ($1, $2, 'EPP', $3, '2026-01-10', $4)`, [E, ANA, articulo, toca]);
  }
  es('el equipo se repone el dia que toca, no la vispera',
    (await listarEntregas(E, ANA)).filter((x: any) => x.vencido).map((x: any) => x.articulo), ['toca hoy']);

  /* 03:00 de Mexico, que es como la guarda el CFDI: si alguien la «convirtiera»,
   * seria del 19 y tendria siete dias. */
  await query(
    `INSERT INTO invoices (company_id, customer_id, folio, date_issued, total, payment_method, is_stamped)
     VALUES ($1, $2, 1, TIMESTAMP '2026-12-20 03:00', 100, 'PPD', true)`, [E, PROVEEDOR]);
  const { filas } = await historialFacturas(E);
  es('una factura del 20 tiene seis dias, y su fecha fiscal no se toca',
    filas.map((f) => [f.fecha, f.dias]), [['2026-12-20', 6]]);

  const cot = await cotizaciones.guardar(E, {
    clienteNombre: 'ENSAYO', lineas: [{ descripcion: 'algo', cantidad: 1, precio: 1 }] });
  es('una cotizacion sin fecha es de hoy',
    await uno(`SELECT TO_CHAR(fecha, 'YYYY-MM-DD') FROM cotizaciones WHERE id = $1`, [cot.id]), '2026-12-26');

  const firmado = () => uno(
    `SELECT TO_CHAR(fecha, 'YYYY-MM-DD') FROM checador_consentimiento WHERE empleado_id = $1`, [ANA]);
  await setConsentimiento(E, ANA, { documento: 'data:image/png;base64,AAAA' });
  es('el consentimiento del checador, al subir la foto', await firmado(), '2026-12-26');
  await query(`UPDATE checador_consentimiento SET fecha = NULL WHERE empleado_id = $1`, [ANA]);
  await setConsentimiento(E, ANA, { aceptado: true });
  es('y al aceptarlo', await firmado(), '2026-12-26');

  await ruta(integracionIva, 'post', '/cliente', { body: { rfc: RFC, vigenciaFin: '2027-12-31' } });
  es('la vigencia que manda el portal de IVA',
    await uno(`SELECT TO_CHAR(iva_pagado_desde, 'YYYY-MM-DD') FROM companies WHERE id = $1`, [E]), '2026-12-26');
}

/* ── 5. La descarga del SAT ───────────────────────────────────────────────── */
async function descargaSat() {
  console.log('\n--- 5. Descarga del SAT ---');
  await descargas.consumir(E, { solicitudes: 2, xml: 30 });
  const p = await descargas.presupuestoDeHoy(E);
  es('lo gastado cuenta para hoy', [p.fecha, p.solicitudes, p.xml], ['2026-12-26', 2, 30]);
  es('y se apunta en el 26',
    await uno(`SELECT STRING_AGG(TO_CHAR(fecha, 'YYYY-MM-DD'), ',') FROM sat_consumo_diario WHERE company_id = $1`, [E]),
    '2026-12-26');

  const trabajo = (direccion: string, tipo: string, origen: string, estado: string, creado: string) => query(
    `INSERT INTO sat_trabajos
       (company_id, rfc, fecha_desde, fecha_hasta, direccion, tipo, origen, estado, created_at)
     VALUES ($1, $2, '2026-12-01', '2026-12-26', $3, $4, $5, $6, $7::timestamptz)`,
    [E, RFC, direccion, tipo, origen, estado, creado]);

  /* Con trabajos vivos en el rango no pide nada, pero dice cual iba a pedir. El
   * de las 23:00 de ayer ya era del 26 en UTC: no debe contar como el de hoy. */
  for (const d of ['recibidos', 'emitidos']) {
    for (const t of ['CFDI', 'Metadata']) await trabajo(d, t, 'MANUAL', 'CREADO', '2026-12-10T18:00:00Z');
  }
  await trabajo('recibidos', 'CFDI', 'DIARIO', 'TERMINADO', '2026-12-26T05:00:00Z');
  const dijo = (await descargas.crearTrabajoDiario(E)).omitidos;
  es('el trabajo del dia pide hasta hoy, y el de anoche no es el de hoy',
    [...new Set(dijo.map((m) => m.replace(/^.*sobre /, '')))], ['2026-12-23 → 2026-12-26.']);

  await trabajo('recibidos', 'CFDI', 'DIARIO', 'TERMINADO', '2026-12-26T09:00:00Z');   // 03:00
  es('el de las tres de la manana si', (await descargas.crearTrabajoDiario(E)).omitidos,
    ['El trabajo de hoy ya se creó.']);
  es('y asi se ve en la pantalla', (await descargas.estadoAutomatizacion(E)).ultimoDiario.cuando, '2026-12-26 03:00');

  const c = await descargas.coberturaDelAnio(E, 2026, 'recibidos');
  es('el calendario termina hoy', [c.hoy, c.dias[c.dias.length - 1].dia], ['2026-12-26', '2026-12-26']);
}

/* ── 6. El buzon ──────────────────────────────────────────────────────────── */
async function buzonSat() {
  console.log('\n--- 6. Buzon ---');
  const acto = (id: string, clase: string, fecha: string | null, visto = AHORA) => query(
    `INSERT INTO sat_buzon (company_id, clase, id_sat, asunto, fecha, visto_primera)
     VALUES ($1, $2, $3::text, $3::text, $4, $5::timestamptz)`, [E, clase, id, fecha, visto]);
  const ids = (x: any[]) => x.map((r) => r.id_sat ?? r.idSat).sort();

  await acto('mes exacto', 'comunicado', '2026-11-26');
  await acto('mes y un dia', 'comunicado', '2026-11-25');
  es('el ultimo mes empieza el 26', ids(await buzon.listarGuardado(E, { clase: 'comunicado', meses: 1 })), ['mes exacto']);

  await acto('hace 3 dias', 'requerimiento', '2026-12-23');
  await acto('hace 4 dias', 'requerimiento', '2026-12-22');
  await acto('visto el 22 a las 23:00', 'requerimiento', null, '2026-12-23T05:00:00Z');
  es('los requerimientos de los ultimos 3 dias', ids(await buzon.requerimientosSinLeer([E], { dias: 3 })), ['hace 3 dias']);

  await acto('dos anios exactos', 'notificacion', '2024-12-26');
  await acto('dos anios y un dia', 'notificacion', '2024-12-25');
  await acto('visto el 25/12/2024 a las 21:00', 'notificacion', null, '2024-12-26T03:00:00Z');
  await acto('visto el 26/12/2024 a la 01:00', 'notificacion', null, '2024-12-26T07:00:00Z');
  await buzon.purgarAntiguos({ companyId: E, meses: 24 });
  es('la purga no se come el dia exacto', ids(await buzon.listarGuardado(E, { clase: 'notificacion' })),
    ['dos anios exactos', 'visto el 26/12/2024 a la 01:00']);
}

/* ── 7. Las horas que se ensenan ──────────────────────────────────────────── */
async function horas() {
  console.log(`\n--- 7. Las horas: las 01:30 del 27 en UTC se leen ${SE_LEE} ---`);
  const nuestro = (x: any[]) => x.find((r) => r.rfc === RFC);

  // Contabilidad
  await query(`INSERT INTO cod_reglas (company_id, cuenta_codigo, aprobado_at, created_at) VALUES ($1, '601', ${MOMENTO}, ${MOMENTO})`, [E]);
  await query(`INSERT INTO cod_patrones (company_id, nivel, created_at) VALUES ($1, 'RFC', ${MOMENTO})`, [E]);
  await query(`INSERT INTO cod_auditoria (company_id, accion, created_at) VALUES ($1, 'ENSAYO', ${MOMENTO})`, [E]);
  const [regla] = await codificacion.listarReglas(E);
  es('reglas de codificacion: aprobada y creada', [regla.aprobado_at, regla.creada], [SE_LEE, SE_LEE]);
  const memoria = await codificacion.resumen(E);
  es('lo aprendido y su bitacora', [memoria.ultimoAprendizaje, memoria.auditoria[0].fecha], [SE_LEE, SE_LEE]);

  /* El INPC es de todas las empresas: no se siembra, se compara con lo que ya hay. */
  const crudo = (await query<any>(
    `SELECT updated_at FROM fiscal_inpc ORDER BY anio DESC, mes DESC LIMIT 3`)).rows;
  es(`INPC (${crudo.length} renglones)`,
    (await serieInpc(3)).map((x: any) => `${fechaMx(x.actualizado)} ${x.actualizado.slice(11)}`),
    crudo.map((x) => fechaHoraMx(x.updated_at)));

  // Cumplimiento
  await query(`INSERT INTO opinion_cumplimiento (company_id, tipo, fecha_opinion, created_at) VALUES ($1, 'SAT', '2026-12-26', ${MOMENTO})`, [E]);
  await query(`INSERT INTO cumplimiento_config (company_id, tipo, ultima_ejecucion, proxima_ejecucion) VALUES ($1, 'SAT', ${MOMENTO}, ${MOMENTO})`, [E]);
  await query(`INSERT INTO compliance_execution (company_id, tipo, iniciado_at) VALUES ($1, 'SAT', ${MOMENTO})`, [E]);
  const cfg = await opinion.getConfig(E, 'SAT');
  es('opinion de cumplimiento: registrada, ultima y proxima',
    [(await opinion.historial(E))[0].registrado, cfg.ultima_ejecucion, cfg.proxima_ejecucion], [SE_LEE, SE_LEE, SE_LEE]);
  es('bitacora del motor', (await bitacora(E))[0].iniciado, `${SE_LEE}:00`);
  await opinion.setConfig(E, 'SAT', { modo: 'AUTOMATICO' });
  es('la proxima corrida es el domingo a las diez de la noche, tambien en el instante guardado',
    [(await opinion.getConfig(E, 'SAT')).proxima_ejecucion,
      await uno(`SELECT proxima_ejecucion FROM cumplimiento_config WHERE company_id = $1`, [E])],
    ['2026-12-27 22:00', '2026-12-28T04:00:00.000Z']);

  // Altas, PLD y declaraciones
  await query(`INSERT INTO demo_requests (company_id, rfc, created_at) VALUES ($1, $2, ${MOMENTO})`, [E, RFC]);
  await query(`INSERT INTO onboarding_firmas (company_id, rfc, business_name, signed_at) VALUES ($1, $2, 'ENSAYO', ${MOMENTO})`, [E, RFC]);
  es('solicitudes de demo', nuestro(await onboarding.listarDemos())?.creado, SE_LEE);
  es('contratos firmados', nuestro(await onboarding.listarFirmas())?.firmado, SE_LEE);
  await query(`INSERT INTO pld_expediente (company_id, rfc, actualizado_at) VALUES ($1, $2, ${MOMENTO})`, [E, RFC]);
  es('expediente PLD', (await listarExpedientes(E))[0].actualizado, SE_LEE);
  await query(`INSERT INTO satgo_declaraciones_zip (company_id, ejercicio, rfc, zip, descargado_at)
               VALUES ($1, 2025, $2, $3, ${MOMENTO})`, [E, RFC, Buffer.from('%PDF-1.4 declaracion del ensayo')]);
  es('declaraciones guardadas: en la cuadricula y al abrirlas',
    [(await satgo.declaracionesResumen(E)).anios[0].descargadoAt, (await satgo.declaracionesContenido(E, 2025)).descargadoAt],
    [SE_LEE, SE_LEE]);

  // IDSE y SUA: las bitacoras, no los archivos
  await query(`INSERT INTO nomina_idse_lotes (company_id, created_at, acuse_subido_at) VALUES ($1, ${MOMENTO}, ${MOMENTO})`, [E]);
  await query(`INSERT INTO nomina_idse_pendientes (company_id, empleado_id, tipo, fecha, estado, generado_at)
               VALUES ($1, $2, 'ALTA', '2026-12-26', 'ENVIADO', ${MOMENTO})`, [E, ANA]);
  const [lote] = await idse.listarLotes(E);
  es('lotes del IDSE: generado, acuse y enviado',
    [lote.created_at, lote.acuse_subido, (await idse.listarEnviados(E))[0].enviado],
    ['2026-12-26T19:30:00', '2026-12-26', '2026-12-26']);
  await query(
    `WITH l AS (INSERT INTO nomina_sua_lotes (company_id, paso, created_at, resultado_at)
                VALUES ($1, 'ALTAS', ${MOMENTO}, ${MOMENTO}) RETURNING id)
     INSERT INTO nomina_sua_lote_renglones (lote_id, empleado_id, tipo, fecha) SELECT id, $2, 'ALTA', '2026-12-01' FROM l`, [E, ANA]);
  const [loteSua] = await sua.listarLotes(E);
  const alta = (await sua.candidatos(E, '2026-12-01', '2026-12-31')).find((c) => c.empleado_id === ANA);
  es('lotes del SUA: generado, resultado y cuando se mando',
    [loteSua.created_at, loteSua.resultado_at, alta?.enviado_en],
    ['2026-12-26T19:30:00', '2026-12-26T19:30:00', '2026-12-26']);

  /* Recibos: el de Ana lo timbro NEXO; el de Beto vino de CONTPAQ, que trae la
   * fecha sin hora y ya es la de Mexico. */
  const recibos = async (tipo: string, numero: number, empleado: string, origen: string, timbrado: string) => {
    const per = await uno(
      `INSERT INTO nomina_periodos (company_id, anio, tipo, numero, fecha_inicio, fecha_fin, dias, empleado_id, finiquito_tipo)
       VALUES ($1, 2026, $2::varchar, $3, '2026-12-21', '2026-12-27', 7,
               CASE WHEN $2::varchar = 'ESPECIAL' THEN $4::uuid END, CASE WHEN $2::varchar = 'ESPECIAL' THEN 'FINIQUITO' END)
       ON CONFLICT DO NOTHING RETURNING id`, [E, tipo, numero, empleado])
      || await uno(`SELECT id FROM nomina_periodos WHERE company_id = $1 AND tipo = $2 AND numero = $3`, [E, tipo, numero]);
    await query(
      `INSERT INTO nomina_recibos
         (company_id, periodo_id, empleado_id, num_empleado, nombre, rfc, dias, total_percepciones,
          total_deducciones, neto, estatus, uuid, origen, timbrado_at, enviado_at)
       SELECT $1, $2, id, num_empleado, nombre, rfc, 7, 1, 0, 1, 'TIMBRADO', gen_random_uuid(), $4, ${timbrado}, ${MOMENTO}
         FROM nomina_empleados WHERE id = $3`, [E, per, empleado, origen]);
  };
  await recibos('SEMANAL', 52, ANA, 'NEXO', MOMENTO);
  await recibos('SEMANAL', 52, BETO, 'CONTPAQ', `DATE '2026-12-26'`);
  await recibos('ESPECIAL', 1, ANA, 'NEXO', MOMENTO);
  await recibos('ESPECIAL', 2, BETO, 'CONTPAQ', `DATE '2026-12-26'`);
  const cfdi = await reportes.cfdi(E, { anio: 2026, tipo: 'SEMANAL', desde: 52, hasta: 52 });
  es('reporte de CFDI de nomina: el importado conserva su dia', cfdi.renglones.map((x: any) => x.timbrado_at),
    ['26/12/2026 19:30', '26/12/2026 00:00']);
  es('y el envio por correo', cfdi.renglones.map((x: any) => x.enviado_at), ['26/12/2026 19:30', '26/12/2026 19:30']);
  es('la lista de envio', [...new Set((await listaDeEnvio(E)).map((x) => x.enviado_at))], [SE_LEE]);
  es('finiquitos timbrados', (await finiquitosTimbrados(E)).map((x: any) => `${x.nombre} ${x.timbrado_at}`),
    [`ANA ${SE_LEE}`, 'BETO 2026-12-26 00:00']);
}

/* ── 8. El mostrador ──────────────────────────────────────────────────────── */
async function puntoDeVenta() {
  console.log('\n--- 8. Punto de venta ---');
  const venta: Record<number, string> = {};
  for (const [folio, total, cuando] of [
    [1, 116, '2026-12-24T01:00:00Z'],      // 23/12 19:00, un dia que nunca se cerro
    [2, 232, '2026-12-26T05:57:00Z'],      // 25/12 23:57, cuando el cierre ya habia pasado
    [3, 348, '2026-12-26T06:30:00Z'],      // 26/12 00:30
    [4, 464, '2026-12-27T00:30:00Z'],      // 26/12 18:30
    [5, 580, '2027-01-01T01:00:00Z'],      // 31/12 19:00
  ] as Array<[number, number, string]>) {
    venta[folio] = await uno(
      `INSERT INTO pos_sales (company_id, warehouse_id, folio, total, sold_at)
       VALUES ($1, $2, $3, $4, $5::timestamptz) RETURNING id`, [E, ALMACEN, folio, total, cuando]) as string;
  }
  for (const [folio, cuando] of [[1, '2026-12-26T01:00:00Z'], [2, '2026-12-27T01:10:00Z']]) {   // 25/12 19:00 y 26/12 19:10
    await query(
      `INSERT INTO pos_returns (company_id, folio, tipo, via, pos_sale_id, warehouse_id, created_at)
       VALUES ($1, $2, 'DEVOLUCION', 'DIRECTO', $3, $4, $5::timestamptz)`, [E, folio, venta[1], ALMACEN, cuando]);
  }

  const { sales, summary } = await ruta(mostrador, 'get', '/sales', {});
  es('las ventas de hoy, con su hora', sales.map((s: any) => `${s.folio}: ${s.sold_at}`),
    ['4: 2026-12-26 18:30', '3: 2026-12-26 00:30']);
  es('y lo que suman', [summary.date, summary.open, summary.total], ['2026-12-26', 2, 812]);
  es('las devoluciones de hoy', (await listarMovimientos(E)).movimientos.map((m: any) => [m.folio, m.created_at, m.venta_fecha]),
    [[2, '2026-12-26 19:10', '2026-12-23 19:00']]);
  es('la busqueda del ticket', (await ventasRecientes(E, 7)).map((s: any) => s.sold_at),
    ['2026-12-31 19:00', '2026-12-26 18:30', '2026-12-26 00:30', '2026-12-25 23:57', '2026-12-23 19:00']);

  const leeElCajero = async (folio: number) => {
    const r = await estadoDeVenta(E, venta[folio]);
    return [r.esDeHoy, r.venta.soldAt, r.aviso.split(':')[0]];
  };
  es('al cajero, la de hoy se le dice de hoy', await leeElCajero(4), [true, '2026-12-26 18:30', 'Venta de hoy sin facturar']);
  es('y la de otro dia, con su fecha', await leeElCajero(1),
    [false, '2026-12-23 19:00', 'Venta del 23/12/2026 cuyo día no se ha cerrado']);

  /* Aqui no se timbra: el cierre deja la factura en borrador y sigue. */
  (pac as any).stampInvoice = async () => { throw new Error('en el ensayo no se timbra'); };
  const cierra = async (dia?: string) => {
    const r = await closeDay(E, dia);
    const f = (await query<any>(`SELECT global_meses, global_anio FROM invoices WHERE id = $1`, [r.invoiceId])).rows[0];
    return [r.salesIncluded, r.totalInvoiced, f ? `${f.global_meses}/${f.global_anio}` : null];
  };
  es('lo cobrado ayer a las 23:57 tiene su factura global', await cierra('2026-12-25'), [1, 232, '12/2026']);
  es('la de hoy lleva lo de las 00:30 y lo de las 18:30', await cierra(), [2, 812, '12/2026']);
  es('lo del 31 a las 19:00 se factura en diciembre', await cierra('2026-12-31'), [1, 580, '12/2026']);
  es('y a enero no le toca nada', await cierra('2027-01-01'), [0, 0, null]);

  /* Esta si lleva la hora de verdad: `sold_at` la llena la base con su propio reloj. */
  const ahora = () => uno(`SELECT TO_CHAR(clock_timestamp() AT TIME ZONE 'America/Mexico_City', 'YYYY-MM-DD HH24:MI')`) as Promise<string>;
  const antes = await ahora();
  const { sold_at } = await createSale(E, { warehouseId: ALMACEN, items: [{ productId: PRODUCTO, quantity: 1, unitPrice: 10 }] }, {});
  es('y al cobrar, la caja contesta con la hora de Mexico', antes <= sold_at && sold_at <= await ahora(), true);
}

async function main() {
  console.log(`\n=== ENSAYO: la hora de Mexico, con la base en ${ZONA} ===`);
  try {
    await limpiar();
    await preparar();
    for (const parte of [piezas, kardex, produccion, vencimientos, hoy, descargaSat, buzonSat, horas, puntoDeVenta]) await parte();
  } finally {
    await limpiar();
  }
  es('no queda nada del ensayo',
    await uno(`SELECT (SELECT COUNT(*) FROM companies WHERE rfc = $1)::int
                    + (SELECT COUNT(*) FROM pg_namespace WHERE nspname = 'ensayo_reloj')::int`, [RFC]), 0);

  console.log(`\n${ok} de ${ok + fallos.length} comprobaciones bien`);
  if (fallos.length) { console.log('\nFALLOS:'); fallos.forEach((f) => console.log(' ·', f)); process.exitCode = 1; }
}

main()
  .catch((e) => { console.error('ERROR', e.message); process.exitCode = 1; })
  .finally(() => closePool());
