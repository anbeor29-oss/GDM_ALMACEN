/**
 * Ensayo del impuesto sobre nomina contra Postgres de verdad.
 *
 *  Monta una quincena con cinco personas en dos estados y la lleva hasta la
 *  poliza, comprobando lo que jest no ve porque ahi la base es de mentira:
 *
 *    · la tasa vuelve de NUMERIC(3,2) como texto con dos decimales
 *    · el impuesto no mueve el neto de nadie ni entra al CFDI
 *    · el recibo congela el estado, y la poliza usa ese y no el de hoy
 *    · el gasto y el pasivo quedan asentados por el mismo importe
 *    · la base rechaza lo que la pantalla no deberia dejar pasar
 *
 *  Correr:   npx ts-node scripts/ensayo/isn.ts           monta, comprueba y limpia
 *            npx ts-node scripts/ensayo/isn.ts montar    lo deja para verlo en pantalla
 *            npx ts-node scripts/ensayo/isn.ts limpiar   lo quita
 */

import * as path from 'path';
import * as dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

import * as XLSX from 'xlsx';
import { query, closePool } from '../../src/config/database';
import * as isn from '../../src/modules/nomina/isn.service';
import { ESTADOS_MX } from '../../src/modules/nomina/isn';
import { calcular } from '../../src/modules/nomina/prenomina.service';
import { cerrarPeriodo } from '../../src/modules/nomina/cierre.service';
import { asignarCuentaConcepto } from '../../src/modules/nomina/conceptos-cuenta.service';
import { generarExcel } from '../../src/modules/nomina/prenomina-excel.service';
import { generarListaDeRaya } from '../../src/modules/nomina/lista-de-raya.service';
import { armarPolizaPeriodo, generarPolizaPeriodo } from '../../src/modules/nomina/nomina-poliza.service';

let ok = 0;
const fallos: string[] = [];
function check(nombre: string, cond: boolean, detalle: any = '') {
  if (cond) { ok++; console.log(`   OK  ${nombre}`); }
  else {
    const d = typeof detalle === 'string' ? detalle : JSON.stringify(detalle);
    fallos.push(`${nombre}${d ? ` — ${d}` : ''}`); console.log(`  MAL  ${nombre}  ${d}`);
  }
}
async function rechaza(nombre: string, f: () => Promise<any>, patron: RegExp) {
  try { await f(); check(nombre, false, 'no lo rechazo'); }
  catch (e: any) { check(nombre, patron.test(e.message), e.message); }
}
const cent = (n: any) => Math.round(Number(n) * 100);

/* Gente inventada: ni los nombres ni las claves son de nadie. */
const GENTE = [
  { num: 'ENS-1', nombre: 'UNO',    estado: 'JAL', sd: 600 },
  { num: 'ENS-2', nombre: 'DOS',    estado: 'JAL', sd: 455.55 },
  { num: 'ENS-3', nombre: 'TRES',   estado: 'NLE', sd: 700 },
  { num: 'ENS-4', nombre: 'CUATRO', estado: 'NLE', sd: 512.37 },
  { num: 'ENS-5', nombre: 'CINCO',  estado: null,  sd: 500 },
];
const PERIODO = { anio: 2026, numero: 24, ini: '2026-12-16', fin: '2026-12-31', pago: '2026-12-30' };
const CUENTAS: Array<[string, string, string]> = [
  ['PERCEPCION', '001', '601.01'], ['PERCEPCION', 'SUBSIDIO', '110.01'],
  ['DEDUCCION', '001', '216.01'], ['DEDUCCION', '002', '216.02'], ['DEDUCCION', '020', '601.01'],
  ['NETO', 'NETO', '210.01'], ['PROVISION', 'ISN_G', '601.29'], ['PROVISION', 'ISN_P', '212.01'],
];

async function empresa() {
  const r = await query<any>(
    `SELECT c.id, c.business_name, (SELECT u.id FROM users u WHERE u.company_id = c.id LIMIT 1) AS usuario
       FROM companies c WHERE c.deleted_at IS NULL ORDER BY c.created_at LIMIT 1`);
  if (!r.rows[0]) throw new Error('no hay empresas');
  return r.rows[0] as { id: string; business_name: string; usuario: string };
}

async function periodoDeEnsayo(companyId: string): Promise<string | null> {
  const r = await query<any>(
    `SELECT id FROM nomina_periodos
      WHERE company_id = $1 AND anio = $2 AND tipo = 'QUINCENAL' AND numero = $3 AND concepto = 'ENSAYO ISN'`,
    [companyId, PERIODO.anio, PERIODO.numero]);
  return r.rows[0]?.id || null;
}

async function limpiar(companyId: string) {
  const per = await periodoDeEnsayo(companyId);
  if (per) {
    const pol = await query<any>(
      `SELECT id FROM journal_entries WHERE company_id = $1 AND origen_uuid = $2`,
      [companyId, `NOMINA-PERIODO:${per}`]);
    for (const p of pol.rows) {
      await query(`DELETE FROM journal_lines WHERE entry_id = $1`, [p.id]);
      await query(`DELETE FROM journal_entries WHERE id = $1`, [p.id]);
    }
    await query(`DELETE FROM nomina_periodos WHERE id = $1`, [per]);   // arrastra sus recibos
  }
  await query(`DELETE FROM nomina_empleados WHERE company_id = $1 AND num_empleado LIKE 'ENS-%'`, [companyId]);
  await query(`DELETE FROM nomina_isn_tasas WHERE company_id = $1`, [companyId]);
  await query(`DELETE FROM nomina_concepto_cuenta WHERE company_id = $1`, [companyId]);
}

/** Sólo sobre una empresa sin nomina: el ensayo borra tasas y cuentas de concepto. */
async function exigirVacia(companyId: string) {
  const r = await query<any>(
    `SELECT (SELECT COUNT(*) FROM nomina_empleados WHERE company_id = $1 AND num_empleado NOT LIKE 'ENS-%')::int AS gente,
            (SELECT COUNT(*) FROM nomina_isn_tasas WHERE company_id = $1)::int AS tasas,
            (SELECT COUNT(*) FROM nomina_concepto_cuenta WHERE company_id = $1)::int AS cuentas,
            (SELECT COUNT(*) FROM nomina_empleados WHERE company_id = $1 AND num_empleado LIKE 'ENS-%')::int AS ensayo`,
    [companyId]);
  const x = r.rows[0];
  if (x.gente > 0 || (x.ensayo === 0 && (x.tasas > 0 || x.cuentas > 0))) {
    throw new Error(`la empresa tiene nomina de verdad (${JSON.stringify(x)}): el ensayo no la toca`);
  }
}

async function montar(companyId: string): Promise<string> {
  for (const [i, g] of GENTE.entries()) {
    await query(
      `INSERT INTO nomina_empleados
         (company_id, num_empleado, nombre, apellido_pat, rfc, curp, nss, codigo_postal, tipo_jornada, puesto,
          fecha_ingreso, periodicidad_pago, entidad_federativa, salario_diario, salario_diario_integrado)
       VALUES ($1,$2,$3,'ENSAYO',$4,$5,$6,'44100','01','Operador','2024-01-15','04',$7,$8,$9)`,
      [companyId, g.num, g.nombre, `XEXA80010${i + 1}AA1`, `XEXA80010${i + 1}HJCXXX0${i + 1}`, `1234567890${i}`,
       g.estado, g.sd, Math.round(g.sd * 1.0493 * 100) / 100]);
  }
  const p = await query<any>(
    `INSERT INTO nomina_periodos (company_id, anio, tipo, numero, fecha_inicio, fecha_fin, fecha_pago, dias, concepto)
     VALUES ($1,$2,'QUINCENAL',$3,$4,$5,$6,15,'ENSAYO ISN') RETURNING id`,
    [companyId, PERIODO.anio, PERIODO.numero, PERIODO.ini, PERIODO.fin, PERIODO.pago]);
  /* Por el mismo camino que la pantalla: si un concepto no se puede asignar ahi, aqui truena. */
  for (const [grupo, clave, cuenta] of CUENTAS) {
    if (!await asignarCuentaConcepto(companyId, grupo, clave, cuenta)) {
      throw new Error(`la pantalla no deja ponerle cuenta a ${grupo} ${clave}`);
    }
  }
  return p.rows[0].id;
}

async function comprobar(companyId: string, usuario: string, periodoId: string) {
  console.log('\n1. Sin tasa capturada');
  const antes = await calcular(companyId, periodoId);
  check('calcula la nomina de los cinco', antes.renglones.length === 5, antes.renglones.length);
  check('no hay impuesto y dice donde se captura',
        antes.isn.impuesto === 0 && /falta capturar la tasa/.test(antes.isn.avisos.join()), antes.isn);
  check('el aviso NO va con los del periodo, que se imprimen en la lista de raya',
        !antes.avisos.join().includes('impuesto sobre nómina'), antes.avisos);

  console.log('\n2. Las tasas');
  await isn.guardar(companyId, { estado: 'JAL', tasa: '3', desde: '2026-01-01', excluye: [] }, usuario);
  let cfg = await isn.guardar(companyId, { estado: 'JAL', tasa: '4.00', desde: '2027-01-01', excluye: [] }, usuario);
  check('vuelve como texto con dos decimales', cfg.tasas.map((t: any) => t.tasa).sort().join() === '3.00,4.00', cfg.tasas);
  check('rige hoy la de 2026 y no la que empieza en 2027',
        cfg.tasas.filter((t: any) => t.vigente).map((t: any) => t.desde).join() === '2026-01-01', cfg.tasas);
  check('cuenta a la gente del estado', cfg.tasas.find((t: any) => t.vigente)?.trabajadores === 2, cfg.tasas);
  check('dice en que estado hay gente y falta la tasa',
        cfg.sinTasa.map((s: any) => `${s.estado}${s.trabajadores}`).join() === 'NLE2', cfg.sinTasa);
  check('y cuantos no tienen estado', cfg.sinEstado === 1, cfg.sinEstado);
  check('las cuentas de la poliza', cfg.cuentas.gasto === '601.29' && cfg.cuentas.pasivo === '212.01', cfg.cuentas);
  const sat = await query<any>(`SELECT catalog_key AS k FROM sat_catalogs WHERE catalog_name = 'c_Estado' ORDER BY 1`);
  if (sat.rows.length > 0) {
    check('los 32 estados son los del catalogo del SAT cargado en la base',
          sat.rows.map((x: any) => x.k).join() === ESTADOS_MX.map((e) => e.clave).sort().join());
  }

  await rechaza('la base no acepta 15.00', () => query(
    `INSERT INTO nomina_isn_tasas (company_id, estado, tasa, desde) VALUES ($1,'COL',15,'2026-01-01')`, [companyId]), /.+/);
  await rechaza('ni NaN', () => query(
    `INSERT INTO nomina_isn_tasas (company_id, estado, tasa, desde) VALUES ($1,'COL','NaN','2026-01-01')`, [companyId]), /.+/);

  console.log('\n3. La nomina, con un estado sin tasa');
  const parcial = await calcular(companyId, periodoId);
  const jal = parcial.isn.renglones.find((r) => r.estado === 'JAL')!;
  const pagadoJal = parcial.renglones.filter((r) => r.entidad === 'JAL').reduce((a, r) => a + cent(r.totalPercepciones), 0);
  check('Jalisco: 3 % de lo pagado ahi',
        cent(jal.base) === pagadoJal && cent(jal.impuesto) === Math.floor((pagadoJal * 300 + 5000) / 10000), jal);
  check('Nuevo Leon no se calcula con la tasa de Jalisco, y se avisa',
        parcial.isn.renglones.length === 1 && /Nuevo León \(2 trabajadores\)/.test(parcial.isn.avisos.join()), parcial.isn.avisos);
  check('quien no tiene estado no se adivina',
        /1 trabajador no tiene entidad federativa/.test(parcial.isn.avisos.join()), parcial.isn.avisos);

  await isn.guardar(companyId, { estado: 'NLE', tasa: '2.50', desde: '2026-01-01', excluye: [] }, usuario);
  await query(`UPDATE nomina_empleados SET entidad_federativa = 'NLE' WHERE company_id = $1 AND num_empleado = 'ENS-5'`, [companyId]);

  /* Dos faltas a quien gana 600: bajan la base, porque esos dias no se pagaron. */
  const uno = parcial.renglones.find((r) => r.num_empleado === 'ENS-1')!;
  const captura = [{ empleadoId: uno.empleado_id, otrosIngresos: [], otrasDeducciones: [{ clave: '020', dias: 2 }] as any }];
  const pre = await calcular(companyId, periodoId, { captura });
  const falta = pre.renglones.find((r) => r.num_empleado === 'ENS-1')!.deducciones.find((d) => d.clave === '020')!;
  const j2 = pre.isn.renglones.find((r) => r.estado === 'JAL')!;
  check('las faltas salen de la base', cent(j2.noPagado) === cent(falta.importe) && cent(j2.base) === pagadoJal - cent(falta.importe), j2);
  check('ya no queda nada que avisar', pre.isn.avisos.length === 0, pre.isn.avisos);
  check('el impuesto no movio el neto, ni las deducciones, ni el ISR de nadie',
        pre.renglones.filter((r) => r.num_empleado !== 'ENS-1').every((r) => {
          const a = antes.renglones.find((x) => x.empleado_id === r.empleado_id)!;
          return a.neto === r.neto && a.isr === r.isr && a.totalDeducciones === r.totalDeducciones;
        }));

  console.log('\n4. Los archivos');
  const xls = await generarExcel(companyId, periodoId, captura);
  const hoja = XLSX.read(xls.buffer).Sheets['Impuesto sobre nómina'];
  const texto = hoja ? XLSX.utils.sheet_to_csv(hoja) : '';
  check('el Excel trae la hoja del impuesto con su total',
        /Jalisco/.test(texto) && /Nuevo León/.test(texto) && texto.includes(`TOTAL`) && texto.includes(String(pre.isn.impuesto)), texto);
  const raya = await generarListaDeRaya(companyId, periodoId, captura);
  const rayaTxt = XLSX.read(raya.buffer).SheetNames
    .map((n) => XLSX.utils.sheet_to_csv(XLSX.read(raya.buffer).Sheets[n])).join('\n');
  check('la lista de raya, que firma la gente, no habla de un impuesto de la empresa',
        rayaTxt.length > 0 && !/impuesto sobre nómina/i.test(rayaTxt));

  console.log('\n5. El cierre');
  await cerrarPeriodo(companyId, periodoId, captura, usuario);
  const rec = await query<any>(
    `SELECT num_empleado, entidad_federativa, xml_pretimbre, neto, deducciones
       FROM nomina_recibos WHERE periodo_id = $1 ORDER BY num_empleado`, [periodoId]);
  check('cada recibo guarda su estado',
        rec.rows.map((r: any) => r.entidad_federativa).join() === 'JAL,JAL,NLE,NLE,NLE', rec.rows.map((r: any) => r.entidad_federativa));
  check('el mismo que va en su CFDI',
        rec.rows.every((r: any) => r.xml_pretimbre.includes(`ClaveEntFed="${r.entidad_federativa}"`)));
  check('el CFDI no menciona el impuesto', rec.rows.every((r: any) => !/sobre n[oó]mina/i.test(r.xml_pretimbre)));

  console.log('\n6. La poliza');
  await query(`UPDATE nomina_empleados SET entidad_federativa = 'CMX' WHERE company_id = $1 AND num_empleado = 'ENS-2'`, [companyId]);
  const pol = await armarPolizaPeriodo(companyId, periodoId);
  check('mudarse despues del cierre no mueve el impuesto de lugar',
        pol.isn.impuesto === pre.isn.impuesto && pol.isn.renglones.length === 2 && pol.avisos.length === 0, pol.isn);
  const lado = (cod: string, k: 'cargo' | 'abono') =>
    pol.lineas.filter((l) => l.codigo === cod).reduce((a, l) => a + cent(l[k] || 0), 0);
  check('gasto en 601.29 y pasivo en 212.01 por el mismo importe',
        lado('601.29', 'cargo') === cent(pre.isn.impuesto) && lado('212.01', 'abono') === cent(pre.isn.impuesto),
        pol.lineas.map((l) => [l.codigo, l.cargo, l.abono]));
  check('cuadra y no le falta ninguna cuenta', pol.cuadra && pol.faltantes.length === 0, pol.faltantes);
  const g: any = await generarPolizaPeriodo(companyId, periodoId, usuario);
  check('se genera', g.creada === true, g);
  const asi = await query<any>(
    `SELECT a.codigo, l.cargo, l.abono, l.concepto, TO_CHAR(e.fecha,'YYYY-MM-DD') AS fecha
       FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id JOIN accounting_accounts a ON a.id = l.account_id
      WHERE e.company_id = $1 AND e.origen_uuid = $2`, [companyId, `NOMINA-PERIODO:${periodoId}`]);
  const suma = (k: string) => asi.rows.reduce((a: number, l: any) => a + cent(l[k]), 0);
  check('asentada: cargos = abonos en la base', suma('cargo') === suma('abono') && suma('cargo') > 0, [suma('cargo'), suma('abono')]);
  check('el pasivo quedo en el libro',
        asi.rows.filter((l: any) => l.codigo === '212.01').reduce((a: number, l: any) => a + cent(l.abono), 0) === cent(pre.isn.impuesto));
  check('con la base y la tasa en el concepto',
        asi.rows.some((l: any) => /^Impuesto sobre nómina Jalisco 3\.00 % sobre [\d,]+\.\d{2}$/.test(l.concepto)), asi.rows.map((l: any) => l.concepto));
  check('con fecha del dia de pago', asi.rows.every((l: any) => l.fecha === PERIODO.pago), asi.rows[0]);

  console.log('\n7. Con la poliza ya hecha');
  let otra: any = await generarPolizaPeriodo(companyId, periodoId, usuario);
  check('no se duplica, y no hay nada que avisar', otra.creada === false && otra.avisos.length === 0, otra);
  cfg = await isn.guardar(companyId, { estado: 'JAL', tasa: '3.50', desde: '2026-01-01', excluye: [] }, usuario);
  otra = await armarPolizaPeriodo(companyId, periodoId);
  check('si se corrige la tasa, dice que la poliza trae otro importe', /Esta póliza trae \$/.test(otra.avisos.join()), otra.avisos);
  const id = cfg.tasas.find((t: any) => t.estado === 'JAL' && t.vigente)!.id;
  await rechaza('nadie quita la tasa de otra empresa',
    () => isn.quitar('00000000-0000-4000-8000-000000000000', id), /ya no existe/);
  await isn.quitar(companyId, id);
  otra = await armarPolizaPeriodo(companyId, periodoId);
  check('sin tasa no se inventa una vieja', /Falta la tasa.*Jalisco/.test((await calcular(companyId, periodoId)).isn.avisos.join()));
}

async function main() {
  const que = process.argv[2] || 'todo';
  const e = await empresa();
  console.log(`\n=== ENSAYO: impuesto sobre nomina (${que}) · ${e.business_name} ===`);
  await exigirVacia(e.id);
  if (que === 'limpiar') { await limpiar(e.id); console.log('limpio'); return; }
  await limpiar(e.id);
  if (que === 'montar') { console.log('periodo', await montar(e.id)); return; }
  try {
    await comprobar(e.id, e.usuario, await montar(e.id));
  } finally {
    await limpiar(e.id);
  }
  console.log(`\n${ok} de ${ok + fallos.length} comprobaciones bien`);
  if (fallos.length) { console.log('\nFALLOS:'); fallos.forEach((f) => console.log(' ·', f)); process.exitCode = 1; }
}

main().catch((e) => { console.error('ERROR', e.message); process.exitCode = 1; }).finally(() => closePool());
