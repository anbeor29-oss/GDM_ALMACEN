import * as dotenv from 'dotenv';
import * as path from 'path';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

/**
 * ENSAYO DEL PILOTO BEOA730829LJ0, contra Postgres de verdad.
 *
 * Monta en la base LOCAL un catalogo que reproduce el caso real —proveedores
 * dispersos entre 2-10-00-100 y 2-10-09-900—, con polizas y con referencias de
 * texto, corre simular -> aplicar, comprueba que los saldos no se movieron, y
 * borra lo que creo. La empresa local esta vacia (0 ctas, 0 polizas), asi que
 * el estado final tiene que ser exactamente ese otra vez.
 *
 * No toca produccion. No se commitea como parte del producto.
 */
import { query, pool } from '../../src/config/database';
import * as serie from '../../src/modules/accounting/renumerar-serie.service';

const RFC = 'BEOA730829LJ0';
const MASCARA = '#-##-##-###';

/* Los proveedores del caso: repartidos a saltos enormes, como en el real. */
const PROVEEDORES: Array<[string, string]> = [
  ['2-10-00-100', 'ACEROS DEL BAJIO SA DE CV'],
  ['2-10-00-300', 'COMBUSTIBLES Y LUBRICANTES DEL CENTRO'],
  ['2-10-01-200', 'DISTRIBUIDORA FERRETERA LA PIEDAD'],
  ['2-10-02-100', 'EMPAQUES INDUSTRIALES DEL NORTE'],
  ['2-10-03-400', 'FLETES Y MANIOBRAS GUANAJUATO'],
  ['2-10-05-700', 'HERRAMIENTAS Y EQUIPO IRAPUATO'],
  ['2-10-07-200', 'PAPELERIA Y CONSUMIBLES MORELIA'],
  ['2-10-09-900', 'TRANSPORTES UNIDOS DEL CENTRO'],
];

const hoy = new Date().toISOString().slice(0, 10);

async function uno(sql: string, ps: any[] = []) { return (await query<any>(sql, ps)).rows[0]; }
async function todos(sql: string, ps: any[] = []) { return (await query<any>(sql, ps)).rows; }

function tabla(filas: any[], cols: string[]) {
  const anchos = cols.map((c) => Math.max(c.length, ...filas.map((f) => String(f[c] ?? '').length)));
  const linea = (vs: string[]) => '  ' + vs.map((v, i) => v.padEnd(anchos[i])).join('  ');
  console.log(linea(cols));
  console.log('  ' + anchos.map((a) => '-'.repeat(a)).join('  '));
  for (const f of filas) console.log(linea(cols.map((c) => String(f[c] ?? ''))));
}

async function main() {
  const emp = await uno('SELECT id, rfc, business_name, mascara_cuenta FROM companies WHERE rfc=$1', [RFC]);
  if (!emp) throw new Error(`No existe la empresa ${RFC} en esta base.`);
  const cid = emp.id;

  /* Limpieza previa: SOLO lo que este ensayo marca con su nombre. Si un intento
   * anterior murio a medias, los restos estorban; y borrar a ciegas la tabla de
   * una empresa que SI tuviera datos seria el peor error posible. */
  const NOMBRES = [...PROVEEDORES.map(([, n]) => n),
    'PASIVO', 'PROVEEDORES', 'PROVEEDORES NACIONALES', 'BANCO DE ENSAYO'];
  const limpiar = async () => {
    await query(`DELETE FROM journal_lines WHERE entry_id IN (
                   SELECT id FROM journal_entries WHERE company_id=$1 AND concepto LIKE 'Ensayo piloto%')`, [cid]);
    await query(`DELETE FROM journal_entries WHERE company_id=$1 AND concepto LIKE 'Ensayo piloto%'`, [cid]);
    await query(`DELETE FROM cfdi_concepto_cuenta WHERE company_id=$1 AND uuid LIKE 'ENSAYO%'`, [cid]);
    await query(`DELETE FROM accounting_renumeraciones WHERE company_id=$1`, [cid]);
    await query(`DELETE FROM accounting_accounts WHERE company_id=$1 AND nombre = ANY($2::text[])`, [cid, NOMBRES]);
  };
  await limpiar();

  const ctas0 = Number((await uno('SELECT count(*) n FROM accounting_accounts WHERE company_id=$1', [cid])).n);
  const pol0 = Number((await uno('SELECT count(*) n FROM journal_entries WHERE company_id=$1', [cid])).n);
  console.log(`\n=== ESTADO INICIAL: ${emp.business_name} (${emp.rfc})`);
  console.log(`    ${ctas0} cuenta(s), ${pol0} poliza(s), mascara "${emp.mascara_cuenta || '(vacia)'}"`);
  if (ctas0 || pol0) throw new Error('La empresa NO esta vacia. Abortando para no tocar datos que ya estaban.');

  /* ─── 1. MONTAR EL CASO ───────────────────────────────────────────────── */
  console.log('\n=== 1. MONTANDO EL CATALOGO DE ENSAYO');
  await query('UPDATE companies SET mascara_cuenta=$2 WHERE id=$1', [cid, MASCARA]);

  const nueva = async (codigo: string, nombre: string, nivel: number, mov: boolean, agrup?: string) =>
    (await uno(
      `INSERT INTO accounting_accounts
         (company_id, codigo, nombre, tipo, naturaleza, nivel, permite_movimientos, codigo_agrupador, created_at)
       VALUES ($1,$2,$3,'PASIVO','ACREEDORA',$4,$5,$6, NOW() - ($7 || ' days')::interval)
       RETURNING id`,
      [cid, codigo, nombre, nivel, mov, agrup || null, String(400 - nivel * 10)],
    )).id;

  await nueva('2', 'PASIVO', 1, false);
  await nueva('2-10', 'PROVEEDORES', 2, false, '201');
  await nueva('2-10-05', 'PROVEEDORES NACIONALES', 3, false, '201.01');

  /* Alta en el MISMO orden en que aparecen arriba, un dia de diferencia cada
   * una: asi el criterio "fecha de alta" tiene algo que ordenar y se puede
   * comprobar que el 001 cae donde debe. */
  const ids: Record<string, string> = {};
  for (let i = 0; i < PROVEEDORES.length; i++) {
    const [cod, nom] = PROVEEDORES[i];
    ids[cod] = (await uno(
      `INSERT INTO accounting_accounts
         (company_id, codigo, nombre, tipo, naturaleza, nivel, permite_movimientos, requiere_tercero, created_at)
       VALUES ($1,$2,$3,'PASIVO','ACREEDORA',4,true,true, NOW() - ($4 || ' days')::interval)
       RETURNING id`,
      [cid, cod, nom, String(300 - i * 10)],
    )).id;
  }
  console.log(`    ${PROVEEDORES.length} proveedores + 3 cuentas de estructura`);

  /* Polizas con partidas sobre esos proveedores: lo que NO se debe mover. */
  const banco = await nueva('1-10-01-001', 'BANCO DE ENSAYO', 4, true);
  let partidas = 0;
  for (let i = 0; i < PROVEEDORES.length; i++) {
    const [cod] = PROVEEDORES[i];
    const imp = 1000 * (i + 1) + 0.37;
    const e = await uno(
      `INSERT INTO journal_entries (company_id, tipo, folio, fecha, concepto, estado, origen)
       VALUES ($1,'DIARIO',$2,$3,$4,'ASENTADA','MANUAL') RETURNING id`,
      [cid, 900 + i, hoy, `Ensayo piloto ${cod}`],
    );
    await query(
      `INSERT INTO journal_lines (entry_id, orden, account_id, cargo, abono, concepto, party_rfc)
       VALUES ($1,1,$2,0,$3,'abono al proveedor','RFC' || $4), ($1,2,$5,$3,0,'cargo al banco',NULL)`,
      [e.id, ids[cod], imp, String(i), banco],
    );
    partidas += 2;
  }
  console.log(`    ${PROVEEDORES.length} polizas, ${partidas} partidas`);

  /* Referencias de TEXTO: lo que hay que arrastrar o la configuracion queda
   * apuntando a codigos que ya no existen. */
  await query(
    `INSERT INTO cfdi_concepto_cuenta (company_id, uuid, idx, clave, descripcion, cuenta_codigo)
     VALUES ($1,'ENSAYO-0000-0000-0000-000000000001',1,'ENS-A','ensayo A',$2),
            ($1,'ENSAYO-0000-0000-0000-000000000002',1,'ENS-B','ensayo B',$3)`,
    [cid, '2-10-00-100', '2-10-09-900'],
  );
  const refs0 = await todos(
    `SELECT clave AS concepto_clave, cuenta_codigo FROM cfdi_concepto_cuenta
      WHERE company_id=$1 AND uuid LIKE 'ENSAYO%' ORDER BY 1`, [cid]);
  console.log(`    ${refs0.length} referencia(s) de texto en cfdi_concepto_cuenta`);

  /* ─── 2. EL ANTES ─────────────────────────────────────────────────────── */
  const saldos = async () => todos(
    `SELECT a.nombre, SUM(l.cargo)::numeric(14,2) AS cargo, SUM(l.abono)::numeric(14,2) AS abono
       FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id
       JOIN accounting_accounts a ON a.id=l.account_id
      WHERE e.company_id=$1 GROUP BY a.nombre ORDER BY a.nombre`, [cid]);
  const antes = await saldos();
  const totalAntes = antes.reduce((s, r) => s + Number(r.abono), 0);
  console.log(`\n=== 2. ANTES: ${antes.length} cuenta(s) con movimiento, suma de abonos ${totalAntes.toFixed(2)}`);

  /* ─── 3. SIMULAR ──────────────────────────────────────────────────────── */
  console.log('\n=== 3. SIMULACION  (prefijo 2-10 -> base 2-10-05, desde 1, agrupador 201.01)');
  const op = { prefijo: '2-10', base: '2-10-05', desde: 1, agrupador: '201.01' };
  const plan = await serie.simularSerie(cid, op);
  console.log(`    mascara: ${plan.mascara}`);
  console.log(`    criterio: ${plan.criterio}`);
  console.log(`    cambios: ${plan.cambios.length} · intactas: ${plan.intactas.length} · choques: ${plan.choques.length}`);
  console.log(`    referencias que se arrastran: ${plan.referencias.reduce((a: number, r: any) => a + r.filas, 0)}` +
    ` en ${plan.referencias.length} tabla(s)`);
  console.log(`    ejecutable: ${plan.ejecutable}`);
  if (plan.avisos.length) plan.avisos.forEach((a: string) => console.log(`    aviso: ${a}`));
  console.log('');
  tabla(plan.cambios, ['de', 'a', 'nombre', 'movimientos']);
  if (plan.intactas.length) {
    console.log('\n    se quedan como estan:');
    tabla(plan.intactas, ['codigo', 'nombre', 'motivo']);
  }

  /* ─── 4. APLICAR ──────────────────────────────────────────────────────── */
  console.log('\n=== 4. APLICANDO');
  const r = await serie.ejecutarSerie(cid, op, { email: 'ensayo@local', huella: plan.huella });
  console.log(`    renumeradas: ${r.renumeradas} · agrupador puesto: ${r.agrupadorPuesto} · referencias: ${r.referencias}`);

  /* ─── 5. COMPROBAR ────────────────────────────────────────────────────── */
  console.log('\n=== 5. COMO QUEDO EL CATALOGO');
  tabla(await todos(
    `SELECT codigo, nombre, COALESCE(codigo_agrupador,'—') AS agrupador
       FROM accounting_accounts WHERE company_id=$1 AND codigo LIKE '2-10%'
      ORDER BY codigo`, [cid]), ['codigo', 'nombre', 'agrupador']);

  const despues = await saldos();
  const totalDespues = despues.reduce((s, rr) => s + Number(rr.abono), 0);
  const igual = JSON.stringify(antes) === JSON.stringify(despues);
  console.log(`\n=== 6. LOS SALDOS`);
  console.log(`    antes:   ${antes.length} cuenta(s), abonos ${totalAntes.toFixed(2)}`);
  console.log(`    despues: ${despues.length} cuenta(s), abonos ${totalDespues.toFixed(2)}`);
  console.log(`    ${igual ? 'IDENTICOS — no se movio ni un centavo' : '*** CAMBIARON ***'}`);

  const refs1 = await todos(
    `SELECT clave AS concepto_clave, cuenta_codigo FROM cfdi_concepto_cuenta
      WHERE company_id=$1 AND uuid LIKE 'ENSAYO%' ORDER BY 1`, [cid]);
  console.log(`\n=== 7. LAS REFERENCIAS DE TEXTO`);
  for (let i = 0; i < refs0.length; i++) {
    console.log(`    ${refs0[i].concepto_clave}: ${refs0[i].cuenta_codigo} -> ${refs1[i].cuenta_codigo}`);
  }

  const rastro = await todos(
    `SELECT codigo_anterior, codigo_nuevo, motivo FROM accounting_renumeraciones
      WHERE company_id=$1 AND motivo='SERIE' ORDER BY codigo_nuevo`, [cid]);
  console.log(`\n=== 8. EL RASTRO: ${rastro.length} apunte(s) con motivo SERIE`);
  if (rastro.length) tabla(rastro.slice(0, 3), ['codigo_anterior', 'codigo_nuevo', 'motivo']);

  /* EL ORDEN. Las cuentas se dieron de alta en el orden de PROVEEDORES, la
   * primera la mas antigua, asi que el 001 le toca a la primera de la lista. */
  const esperado = PROVEEDORES.map(([, n]) => n);
  const salio = [...plan.cambios].sort((a: any, b: any) => (a.a < b.a ? -1 : 1)).map((c: any) => c.nombre);
  const ordenOk = JSON.stringify(esperado) === JSON.stringify(salio);
  console.log(`\n=== 8-bis. EL ORDEN  ${ordenOk ? 'correcto: por fecha de alta' : '*** NO es por fecha de alta ***'}`);
  if (!ordenOk) {
    console.log(`    esperado: ${esperado.slice(0, 3).join(' | ')} ...`);
    console.log(`    salio:    ${salio.slice(0, 3).join(' | ')} ...`);
  }

  const sinArreglo = igual && ordenOk && rastro.length === plan.cambios.length
    && r.renumeradas > 0 && plan.choques.length === 0;
  console.log(`\n${sinArreglo ? '>>> ENSAYO CORRECTO' : '>>> REVISAR'}\n`);

  /* ─── 9. LIMPIAR ──────────────────────────────────────────────────────── */
  if (process.env.DEJAR === '1') { console.log('=== 9. DEJO LOS DATOS (DEJAR=1)\n'); return; }
  console.log('=== 9. LIMPIANDO');
  await limpiar();
  await query(`UPDATE companies SET mascara_cuenta=$2 WHERE id=$1`, [cid, emp.mascara_cuenta || '']);
  const ctas1 = Number((await uno('SELECT count(*) n FROM accounting_accounts WHERE company_id=$1', [cid])).n);
  const pol1 = Number((await uno('SELECT count(*) n FROM journal_entries WHERE company_id=$1', [cid])).n);
  console.log(`    queda: ${ctas1} cuenta(s), ${pol1} poliza(s)  ${ctas1 === ctas0 && pol1 === pol0 ? '— como estaba' : '*** NO QUEDO IGUAL ***'}\n`);
}

main().then(() => pool.end()).catch(async (e) => {
  console.error('\n*** FALLO:', e.message, '\n');
  await pool.end(); process.exit(1);
});
