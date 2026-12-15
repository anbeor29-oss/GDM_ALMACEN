/**
 * ENSAYO DE LA RENUMERACION POR LISTA, con los 93 pares reales.
 *
 * Monta en la base LOCAL el trozo de catalogo que la hoja describe —los 93
 * codigos de origen, con sus nombres, sus agrupadores y sus polizas—, corre
 * simular -> aplicar, comprueba que la balanza no se movio y borra lo que creo.
 *
 * Los pares salen de un .json que se vuelca aparte: el catalogo real de un
 * cliente NO entra al repositorio. Si el .json no esta, el ensayo lo dice y
 * para; con PARES=<ruta> se le puede dar otro.
 *
 * No toca produccion.
 */
import * as dotenv from 'dotenv';
import * as path from 'path';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

import * as fs from 'fs';
import { query, pool } from '../../src/config/database';
import * as lista from '../../src/modules/accounting/renumerar-plan.service';

const RFC = 'BEOA730829LJ0';
const MASCARA = '#-##-##-###';
const RUTA = process.env.PARES || path.resolve(
  process.env.TEMP || '.', 'claude/869ab5b33141a468/6f338a20-0dca-49be-ba25-fffffa4402ee/scratchpad/pares93.json');

interface Fila { fila: number; de: string; a: string; nombre: string; agrup: string; mov: string }

async function uno(sql: string, ps: any[] = []) { return (await query<any>(sql, ps)).rows[0]; }
async function todos(sql: string, ps: any[] = []) { return (await query<any>(sql, ps)).rows; }

function tabla(filas: any[], cols: string[]) {
  if (!filas.length) { console.log('  (ninguna)'); return; }
  const an = cols.map((c) => Math.max(c.length, ...filas.map((f) => String(f[c] ?? '').length)));
  const l = (vs: string[]) => '  ' + vs.map((v, i) => v.padEnd(an[i])).join('  ');
  console.log(l(cols));
  console.log('  ' + an.map((a) => '-'.repeat(a)).join('  '));
  for (const f of filas) console.log(l(cols.map((c) => String(f[c] ?? ''))));
}

async function main() {
  if (!fs.existsSync(RUTA)) {
    throw new Error(
      `No esta el archivo de pares: ${RUTA}\n` +
      '    Vuelcalo desde la hoja del catalogo, o pasa PARES=<ruta>.');
  }
  const filas: Fila[] = JSON.parse(fs.readFileSync(RUTA, 'utf8'));
  console.log(`\n=== ${filas.length} pares leidos de la hoja`);

  const emp = await uno('SELECT id, rfc, business_name, mascara_cuenta FROM companies WHERE rfc=$1', [RFC]);
  if (!emp) throw new Error(`No existe la empresa ${RFC} en esta base.`);
  const cid = emp.id;

  /* Limpieza previa: SOLO lo que este ensayo marca. */
  const NOMBRES = Array.from(new Set(filas.map((f) => f.nombre)));
  const limpiar = async () => {
    await query(`DELETE FROM journal_lines WHERE entry_id IN (
                   SELECT id FROM journal_entries WHERE company_id=$1 AND concepto LIKE 'Ensayo lista%')`, [cid]);
    await query(`DELETE FROM journal_entries WHERE company_id=$1 AND concepto LIKE 'Ensayo lista%'`, [cid]);
    await query(`DELETE FROM accounting_renumeraciones WHERE company_id=$1`, [cid]);
    await query(`DELETE FROM accounting_accounts WHERE company_id=$1 AND (nombre = ANY($2::text[]) OR nombre='BANCO DE ENSAYO')`,
      [cid, NOMBRES]);
  };
  await limpiar();

  if (process.env.LIMPIAR === '1') {
    await query(`DELETE FROM accounting_accounts WHERE company_id=$1`, [cid]);
    await query(`UPDATE companies SET mascara_cuenta='' WHERE id=$1`, [cid]);
    console.log('=== LIMPIADO\n');
    return;
  }

  const ctas0 = Number((await uno('SELECT count(*) n FROM accounting_accounts WHERE company_id=$1', [cid])).n);
  if (ctas0) throw new Error(`La empresa tiene ${ctas0} cuenta(s) que no son del ensayo. Abortando.`);
  console.log(`=== EMPRESA: ${emp.business_name} (${emp.rfc}) — vacia, se puede montar el ensayo`);

  /* ─── 1. MONTAR ────────────────────────────────────────────────────────── */
  await query('UPDATE companies SET mascara_cuenta=$2 WHERE id=$1', [cid, MASCARA]);
  const ids: Record<string, string> = {};
  for (const f of filas) {
    ids[f.de] = (await uno(
      `INSERT INTO accounting_accounts
         (company_id, codigo, nombre, tipo, naturaleza, nivel, permite_movimientos,
          codigo_agrupador, created_at)
       VALUES ($1,$2,$3,'PASIVO','ACREEDORA',$4,$5,$6, NOW() - ($7 || ' days')::interval)
       RETURNING id`,
      [cid, f.de, f.nombre, f.de.split('-').length, f.mov === 'Sí', f.agrup || null,
        String(400 - f.fila)],
    )).id;
  }
  const banco = (await uno(
    `INSERT INTO accounting_accounts (company_id, codigo, nombre, tipo, naturaleza, nivel, permite_movimientos)
     VALUES ($1,'1-10-01-001','BANCO DE ENSAYO','ACTIVO','DEUDORA',4,true) RETURNING id`, [cid])).id;
  console.log(`=== 1. MONTADO: ${filas.length} cuentas de la hoja + 1 de banco`);

  /* Una poliza por cuenta de movimiento, con importes distintos. */
  const hoy = new Date().toISOString().slice(0, 10);
  let partidas = 0, folio = 1;
  for (const f of filas) {
    if (f.mov !== 'Sí') continue;
    const imp = 100 * folio + 0.13;
    const e = await uno(
      `INSERT INTO journal_entries (company_id, tipo, folio, fecha, concepto, estado, origen)
       VALUES ($1,'DIARIO',$2,$3,$4,'ASENTADA','MANUAL') RETURNING id`,
      [cid, 5000 + folio, hoy, `Ensayo lista ${f.de}`]);
    await query(
      `INSERT INTO journal_lines (entry_id, orden, account_id, cargo, abono, concepto)
       VALUES ($1,1,$2,0,$3,'abono'), ($1,2,$4,$3,0,'cargo')`,
      [e.id, ids[f.de], imp, banco]);
    partidas += 2; folio++;
  }
  console.log(`    ${folio - 1} polizas, ${partidas} partidas`);

  /* Para probar OTRO ejecutor contra este mismo catalogo —el script de la
   * consola de produccion, por ejemplo— hace falta dejarlo montado y SIN
   * renumerar. */
  if (process.env.SOLO_MONTAR === '1') {
    console.log('\n=== MONTADO Y SIN RENUMERAR (SOLO_MONTAR=1). Limpia con LIMPIAR=1.\n');
    return;
  }

  /* ─── 2. EL ANTES ──────────────────────────────────────────────────────── */
  const totales = async () => (await uno(
    `SELECT COALESCE(SUM(l.cargo),0)::numeric(16,2) AS cargos,
            COALESCE(SUM(l.abono),0)::numeric(16,2) AS abonos,
            count(DISTINCT l.account_id)::int AS cuentas
       FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id
      WHERE e.company_id=$1`, [cid]));
  const antes = await totales();
  console.log(`\n=== 2. ANTES: cargos ${antes.cargos} · abonos ${antes.abonos} · ${antes.cuentas} cuentas con movimiento`);

  /* ─── 3. SIMULAR ───────────────────────────────────────────────────────── */
  const pares = filas.map((f) => ({ de: f.de, a: f.a, fila: f.fila }));
  console.log('\n=== 3. SIMULACION (tal cual, sin permisos extra)');
  let plan = await lista.simularLista(cid, { pares });
  console.log(`    renumeran: ${plan.cambios.length} · fusionan: ${plan.fusiones.length}` +
    ` · agrupan a otras: ${plan.concentradoras.length}` +
    ` · no estan: ${plan.noEncontradas.length} · ilegibles: ${plan.rechazados.length}`);
  console.log(`    ejecutable: ${plan.ejecutable}`);
  for (const a of plan.avisos) console.log(`    aviso: ${a}`);
  if (plan.concentradoras.length) {
    console.log('\n    las que agrupan a otras (fuera por omision):');
    tabla(plan.concentradoras, ['de', 'a', 'nombre']);
  }
  if (plan.rechazados.length) { console.log('\n    ilegibles:'); tabla(plan.rechazados, ['fila', 'de', 'a', 'motivo']); }

  console.log('\n    primeros y ultimos del plan:');
  tabla([...plan.cambios.slice(0, 4), ...plan.cambios.slice(-3)], ['de', 'a', 'nombre', 'movimientos']);

  /* El caso que exige las dos pasadas. */
  const cadena = plan.cambios.find((c) => c.de === '2-10-05-001');
  console.log(`\n    la cadena: 2-10-05-001 -> ${cadena?.a || '(no esta)'}`);
  const tomaEl001 = plan.cambios.find((c) => c.a === '2-10-05-001');
  console.log(`    y el 001 se lo queda: ${tomaEl001?.de} ${tomaEl001?.nombre}`);

  /* ─── 4. APLICAR ───────────────────────────────────────────────────────── */
  console.log('\n=== 4. APLICANDO');
  const r = await lista.ejecutarLista(cid, { pares }, { email: 'ensayo@local', huella: plan.huella });
  console.log(`    renumeradas: ${r.renumeradas} · fusionadas: ${r.fusionadas}` +
    ` · partidas movidas: ${r.partidasMovidas} · referencias: ${r.referencias}`);

  /* ─── 5. COMPROBAR ─────────────────────────────────────────────────────── */
  const despues = await totales();
  const cuadra = antes.cargos === despues.cargos && antes.abonos === despues.abonos
    && antes.cuentas === despues.cuentas;
  console.log(`\n=== 5. LA BALANZA`);
  console.log(`    antes:   cargos ${antes.cargos} · abonos ${antes.abonos} · ${antes.cuentas} cuentas`);
  console.log(`    despues: cargos ${despues.cargos} · abonos ${despues.abonos} · ${despues.cuentas} cuentas`);
  console.log(`    ${cuadra ? 'IDENTICA — no se movio ni un centavo' : '*** CAMBIO ***'}`);

  const fuera = await todos(
    `SELECT codigo, nombre FROM accounting_accounts
      WHERE company_id=$1 AND codigo NOT LIKE '2-10-05-%' AND codigo <> '1-10-01-001'
      ORDER BY codigo`, [cid]);
  console.log(`\n=== 6. CUENTAS QUE NO QUEDARON EN LA SERIE: ${fuera.length}`);
  tabla(fuera.slice(0, 6), ['codigo', 'nombre']);

  const rango = await uno(
    `SELECT min(codigo) AS mn, max(codigo) AS mx, count(*)::int AS n
       FROM accounting_accounts WHERE company_id=$1 AND codigo LIKE '2-10-05-%'`, [cid]);
  console.log(`\n=== 7. LA SERIE: ${rango.n} cuentas, de ${rango.mn} a ${rango.mx}`);

  /* ¿Hay huecos? Una serie con saltos es justo lo que se venia a arreglar. */
  const codigos = (await todos(
    `SELECT codigo FROM accounting_accounts WHERE company_id=$1 AND codigo LIKE '2-10-05-%' ORDER BY codigo`,
    [cid])).map((x: any) => Number(String(x.codigo).split('-')[3]));
  const huecos: number[] = [];
  for (let i = 1; i <= Math.max(...codigos); i++) if (!codigos.includes(i)) huecos.push(i);
  /* Un hueco que corresponde a una cuenta APARTADA a proposito no es un fallo:
   * es la decision del motor, y la hoja sigue reservandole su numero. */
  const reservados = plan.concentradoras.map((c) => Number(c.a.split('-')[3]));
  const inesperados = huecos.filter((h) => !reservados.includes(h));
  console.log(`    huecos: ${huecos.length ? huecos.join(', ') : 'ninguno'}` +
    (reservados.length ? `  (${reservados.join(', ')} los reservan las apartadas)` : ''));
  if (inesperados.length) console.log(`    *** huecos SIN explicacion: ${inesperados.join(', ')}`);

  const rastro = Number((await uno(
    `SELECT count(*) n FROM accounting_renumeraciones WHERE company_id=$1 AND motivo='LISTA'`, [cid])).n);
  console.log(`\n=== 8. EL RASTRO: ${rastro} apunte(s) con motivo LISTA`);

  const bien = cuadra && inesperados.length === 0 && rastro === r.renumeradas
    && plan.noEncontradas.length === 0 && plan.rechazados.length === 0;
  console.log(`\n${bien ? '>>> ENSAYO CORRECTO' : '>>> REVISAR'}\n`);

  /* ─── 8-bis. LA OTRA LECTURA: incluyendo las que agrupan a otras ─────────
   * No se aplica: solo se enseña, porque es la decision que queda pendiente. */
  if (plan.concentradoras.length) {
    const plan2 = await lista.simularLista(cid, { pares, incluirConcentradoras: true });
    console.log(`\n=== 8-bis. SI SE INCLUYERAN LAS 2 QUE AGRUPAN A OTRAS: ` +
      `${plan2.cambios.length} cambios (en vez de ${r.renumeradas})`);
    console.log('    (ya no se puede aplicar: el catalogo acaba de cambiar, y la huella lo sabe)');
  }

  /* ─── 9. LIMPIAR ───────────────────────────────────────────────────────── */
  if (process.env.DEJAR === '1') { console.log('=== 9. DEJO LOS DATOS (DEJAR=1)\n'); return; }
  await limpiar();
  await query(`DELETE FROM accounting_accounts WHERE company_id=$1`, [cid]);
  await query(`UPDATE companies SET mascara_cuenta=$2 WHERE id=$1`, [cid, emp.mascara_cuenta || '']);
  const q1 = Number((await uno('SELECT count(*) n FROM accounting_accounts WHERE company_id=$1', [cid])).n);
  console.log(`=== 9. LIMPIO: quedan ${q1} cuenta(s)  ${q1 === 0 ? '— como estaba' : '*** NO QUEDO IGUAL ***'}\n`);
}

main().then(() => pool.end()).catch(async (e) => {
  console.error('\n*** FALLO:', e.message, '\n');
  await pool.end(); process.exit(1);
});
