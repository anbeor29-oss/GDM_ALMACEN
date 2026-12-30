/**
 * Ensayo del EJEMPLO DEL FRASCO (100,000 frascos de 250 ml) contra Postgres.
 *
 * Carga el ejemplo DOS veces en una empresa demo de ensayo (RFC propio) y comprueba:
 *   · la orden queda CERRADA y su póliza HECHA y cuadrada;
 *   · material = lo sacado − lo devuelto, a su costo; mano de obra = 64 h × costo por hora;
 *   · el costo por hora sale del salario mínimo 2027 y las cuotas IMSS 2027 de la base;
 *   · las existencias que quedan; los frascos entran a su costo unitario;
 *   · correrlo otra vez VACÍA y vuelve a cargar (no duplica) y conserva la contraseña;
 *   · el consumo de gas se cobra como kWh (ERRORES #226): 8,000 kWh/h ≈ 762 m³.
 * Borra todo al final, y la plantilla de cuentas si no existía antes.
 *
 * Correr:  TS_NODE_TRANSPILE_ONLY=true npx ts-node scripts/ensayo/demo-frasco.ts
 */
import * as path from 'path';
import * as dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

import { query, closePool } from '../../src/config/database';
import * as demo from '../../src/modules/produccion/demo-produccion.service';
import * as fr from '../../src/modules/produccion/demo-frasco.service';
import { estadoDelCierre } from '../../src/modules/produccion/cierre.service';
import { conversionDeOrden } from '../../src/modules/produccion/conversion.service';

const RFC = 'DPR991231EN1';                 // inventado, sólo para el ensayo
const EMAIL = 'ensayo-frasco@demo.com';
let ok = 0;
const fallos: string[] = [];
function check(n: string, c: boolean, d: any = '') {
  if (c) { ok++; console.log(`   OK  ${n}`); } else { fallos.push(`${n} ${d}`); console.log(`  MAL  ${n}  ${d}`); }
}
const cerca = (a: number, b: number, tol = 0.011) => Math.abs(a - b) <= tol;

async function main() {
  const habiaPlantilla = !!(await query<any>(`SELECT 1 FROM plantillas_cuentas WHERE clave='PRODUCCION'`)).rows.length;
  try {
    console.log('\n=== ENSAYO: ejemplo del frasco ===\n');
    const r1 = await demo.vaciarYCargarFrasco({ rfc: RFC, email: EMAIL, passwordHash: 'HASH-ENSAYO-1' });
    const c = r1.companyId;
    const o = (await query<any>(`SELECT id, estado FROM ordenes_produccion WHERE company_id=$1`, [c])).rows;
    check('una sola orden, CERRADA', o.length === 1 && o[0].estado === 'CERRADA', JSON.stringify(o));
    check('la póliza quedó HECHA', r1.frasco.cierre?.poliza?.estado === 'HECHA', JSON.stringify(r1.frasco.cierre?.poliza));
    const pol = (await query<any>(
      `SELECT SUM(l.cargo)::numeric AS c, SUM(l.abono)::numeric AS a, COUNT(DISTINCT e.id)::int AS n
         FROM journal_entries e JOIN journal_lines l ON l.entry_id=e.id WHERE e.company_id=$1`, [c])).rows[0];
    check('una póliza y cuadra', pol.n === 1 && Number(pol.c) === Number(pol.a) && Number(pol.c) > 0, JSON.stringify(pol));

    const est: any = await estadoDelCierre(c, o[0].id);
    const precio: Record<string, number> = Object.fromEntries(fr.PRODUCTOS.map((p) => [p.sku, p.costo]));
    const dev: Record<string, number> = Object.fromEntries(fr.FABRICACION.devolver.map((x) => [x.sku, x.cantidad]));
    const material = fr.INSUMOS.reduce((s, x) => s + (x.cantidad - (dev[x.sku] || 0)) * precio[x.sku], 0);
    check('material = sacado − devuelto, a su costo', cerca(Number(est.costos.material), material), `${est.costos.material} vs ${material}`);

    const mo = await fr.costoHoraSalarioMinimo2027();
    const sm = Number((await query<any>(`SELECT smg_general FROM nomina_ejercicios WHERE anio=2027`)).rows[0].smg_general);
    check('el salario mínimo sale de la base (2027)', mo.salarioMinimo === sm, `${mo.salarioMinimo} vs ${sm}`);
    check('costo por hora = costo del año ÷ horas', cerca(mo.costoHora, mo.total / mo.horas, 0.0001));
    check('a quien gana el mínimo, el patrón le paga la cuota obrera (art. 36)', mo.obreraQuePagaPatron > 0);
    check('mano de obra = 8 personas × 8 h × costo por hora',
      cerca(Number(est.costos.manoObra), Math.round(64 * mo.costoHora * 100) / 100), `${est.costos.manoObra}`);

    const cv: any = await conversionDeOrden(c, o[0].id);
    const fusion = cv.maquina.renglones.find((x: any) => x.etapa === 'Fusión');
    const gas = fusion.energia.find((e: any) => /GAS/.test(e.fuente));
    const horas = Number(fusion.horas);
    check('el gas del horno se cobra como kWh: 8,000 kWh/h ÷ 10.5 × $8',
      cerca(Number(gas.importe), (8000 * horas / 10.5) * 8, 0.6), `${gas.importe} (horas ${horas})`);

    const buenas = fr.FABRICACION.entregaParcial + fr.FABRICACION.buenasAlCierre;
    const unit = (Number(est.costos.costoReal) - fr.FABRICACION.calcinInterno * fr.RECUPERABLE.valor) / buenas;
    check('costo unitario = (costo real − calcín) ÷ buenas', cerca(Number(est.costos.costoUnitario), unit, 0.000002), `${est.costos.costoUnitario} vs ${unit}`);
    check('merma 4 % dentro del 5 %: sin merma anormal', Number(est.costos.mermaAnormal) === 0);

    const st = Object.fromEntries((await query<any>(
      `SELECT p.sku, s.quantity::numeric AS q FROM warehouse_stock s JOIN products p ON p.id=s.product_id WHERE p.company_id=$1`, [c]))
      .rows.map((x: any) => [x.sku, Number(x.q)]));
    check('quedan 96,000 frascos y 800 kg de calcín', st['FRASCO-250'] === buenas && st['CALCIN-INT'] === 800, JSON.stringify(st));
    check('arena: 25,000 − 10,000 = 15,000', st['ARENA-SIL'] === 15000, st['ARENA-SIL']);
    check('cajas: 10,000 − 4,167 + 167 = 6,000', st['CAJA-24'] === 6000, st['CAJA-24']);

    /* Checadas de práctica (modo checadas): no a futuro, no duplica */
    let futuro = '';
    try { await fr.checadasDemo(c, '2099-01-01'); } catch (e: any) { futuro = e.message; }
    check('checadas: no se checa a futuro', /todavía no llega/.test(futuro), futuro);
    const ch1 = await fr.checadasDemo(c);
    const ch2 = await fr.checadasDemo(c);
    check('checadas: pone a los 8 y la segunda vez no duplica',
      ch1.puestas.length === 8 && ch2.puestas.length === 0 && ch2.saltadas.length === 8, JSON.stringify([ch1, ch2]));

    /* Otra vez: vacía y carga, sin duplicar, conservando la contraseña */
    const hash = await demo.hashDelUsuarioDemo(RFC, EMAIL);
    check('el hash de la contraseña se puede leer para conservarlo', hash === 'HASH-ENSAYO-1', hash);
    const r2 = await demo.vaciarYCargarFrasco({ rfc: RFC, email: EMAIL, passwordHash: hash! });
    const n = (await query<any>(`SELECT
        (SELECT COUNT(*) FROM companies WHERE rfc=$1)::int AS emp,
        (SELECT COUNT(*) FROM ordenes_produccion WHERE company_id=$2)::int AS ord,
        (SELECT COUNT(*) FROM products WHERE company_id=$2)::int AS prod`, [RFC, r2.companyId])).rows[0];
    check('la segunda vez no duplica: 1 empresa, 1 orden, 9 productos', n.emp === 1 && n.ord === 1 && n.prod === 9, JSON.stringify(n));
    const h2 = (await query<any>(`SELECT password_hash FROM users WHERE LOWER(email)=$1`, [EMAIL])).rows[0]?.password_hash;
    check('y conserva la contraseña', h2 === 'HASH-ENSAYO-1', h2);
    check('la empresa vieja ya no existe', !(await query<any>(`SELECT 1 FROM companies WHERE id=$1`, [c])).rows.length);
  } finally {
    const e = await demo.empresaDemo(RFC);
    if (e) await demo.borrarEmpresaCompleta(e.id, EMAIL);
    if (!habiaPlantilla) await query(`DELETE FROM plantillas_cuentas WHERE clave='PRODUCCION'`);
    const queda = (await query<any>(`SELECT (SELECT COUNT(*) FROM companies WHERE rfc=$1) + (SELECT COUNT(*) FROM users WHERE LOWER(email)=$2) AS n`, [RFC, EMAIL])).rows[0].n;
    check('no queda basura del ensayo', Number(queda) === 0, queda);
  }
  console.log('\n' + '='.repeat(60));
  if (fallos.length === 0) console.log(`Todo bien: ${ok} comprobaciones.`);
  else { console.log(`${ok} bien, ${fallos.length} MAL`); fallos.forEach((f) => console.log('  - ' + f)); process.exitCode = 1; }
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => closePool());
