/**
 * ENSAYO de la pausa de empresas, contra Postgres DE VERDAD.
 *
 * Lo que sólo la base sabe (ERRORES #136):
 *   · si las columnas nuevas existen y la FK a `users` aguanta;
 *   · si el cálculo de meses con AGE() da lo que se espera en los bordes —23
 *     meses no cumple, 24 sí—, que es lo que decide si una empresa aparece
 *     como candidata a borrarse;
 *   · si el filtro OPERATIVA de verdad saca a la pausada de un barrido.
 *
 * Corre con: npx ts-node scripts/ensayo/empresa-pausa.ts
 */
import * as dotenv from 'dotenv'; import * as path from 'path';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
import { query } from '../../src/config/database';
import {
  OPERATIVA, pausarEmpresa, reanudarEmpresa, empresasPausadas, candidatasABaja,
} from '../../src/modules/admin/empresa-pausa.service';

let fallos = 0;
function ok(cond: boolean, que: string) {
  console.log(`  ${cond ? 'OK  ' : 'FALLA'} ${que}`);
  if (!cond) fallos++;
}

async function main() {
  const emp = (await query<any>(
    `SELECT id, rfc FROM companies WHERE deleted_at IS NULL AND pausada_at IS NULL
      ORDER BY created_at DESC LIMIT 1`)).rows[0];
  if (!emp) { console.log('No hay empresas sin pausar en la base local.'); process.exit(1); }

  const usr = (await query<any>('SELECT id FROM users LIMIT 1')).rows[0];
  console.log(`Empresa de ensayo: ${emp.rfc}\n`);

  try {
    // ── 1. Las columnas existen y la FK aguanta ───────────────────────────
    console.log('1. Pausar deja las tres marcas');
    const r = await pausarEmpresa(emp.id, 'Ensayo automatico', usr?.id || null);
    ok(r.ok === true, 'se pausa');
    ok(!!r.pausadaDesde && /^\d{2}\/\d{2}\/\d{4}$/.test(r.pausadaDesde), `fecha en DD/MM/AAAA (${r.pausadaDesde})`);

    const f = (await query<any>(
      'SELECT pausada_at, pausada_motivo, pausada_por FROM companies WHERE id=$1', [emp.id])).rows[0];
    ok(!!f?.pausada_at, 'quedo la fecha');
    ok(f?.pausada_motivo === 'Ensayo automatico', 'quedo el motivo');
    if (usr) ok(String(f?.pausada_por) === String(usr.id), 'quedo quien (FK a users)');

    // ── 2. El filtro la saca de los barridos ──────────────────────────────
    //
    // Esto es LO QUE PIDIO EL USUARIO: que los crones se detengan con ella.
    console.log('\n2. El filtro OPERATIVA la saca de los barridos');
    const dentro = await query<any>(
      `SELECT 1 FROM companies c WHERE c.id = $1 AND ${OPERATIVA('c')}`, [emp.id]);
    ok(dentro.rowCount === 0, 'una empresa pausada NO entra en un barrido');

    const sinAlias = await query<any>(
      `SELECT 1 FROM companies WHERE id = $1 AND ${OPERATIVA('')}`, [emp.id]);
    ok(sinAlias.rowCount === 0, 'y tampoco con la forma sin alias');

    // ── 3. Pausar dos veces no pisa la fecha original ─────────────────────
    //
    // Si la pisara, el plazo de dos anos se reiniciaria cada vez que alguien
    // pulsa el boton por equivocacion, y la empresa no venceria nunca.
    console.log('\n3. Pausar dos veces NO reinicia el plazo');
    const antes = f.pausada_at;
    const r2 = await pausarEmpresa(emp.id, 'Otra vez', usr?.id || null);
    ok(r2.ok === false, 'la segunda vez avisa de que ya estaba');
    const f2 = (await query<any>('SELECT pausada_at FROM companies WHERE id=$1', [emp.id])).rows[0];
    ok(String(f2.pausada_at) === String(antes), 'la fecha original se conserva');

    // ── 4. El calculo de meses, en los bordes ─────────────────────────────
    //
    // 23 meses NO cumple y 24 SI. Es la cuenta que decide si una empresa
    // aparece en la lista de candidatas a borrarse: fallar aqui por un mes
    // significa ofrecer borrar contabilidad que todavia hay que guardar.
    console.log('\n4. El plazo se cuenta bien en los bordes');
    for (const [meses, debe] of [[23, false], [24, true], [25, true]] as Array<[number, boolean]>) {
      await query(
        `UPDATE companies SET pausada_at = NOW() - ($2 || ' months')::interval WHERE id = $1`,
        [emp.id, String(meses)]);
      const lista = await empresasPausadas();
      const yo = lista.find((e: any) => e.id === emp.id);
      ok(yo?.cumplida === debe, `a los ${meses} meses cumplida=${yo?.cumplida} (meses leidos: ${yo?.meses})`);
    }

    // ── 5. Las candidatas se avisan, no se borran ─────────────────────────
    console.log('\n5. Las candidatas se avisan y la empresa sigue ahi');
    const cand = await candidatasABaja();
    ok(cand.empresas.some((e: any) => e.id === emp.id), 'aparece como candidata a los 25 meses');
    const viva = await query<any>('SELECT deleted_at FROM companies WHERE id=$1', [emp.id]);
    ok(viva.rows[0] && !viva.rows[0].deleted_at, 'y NO se le puso deleted_at');

    // ── 6. Reanudar la devuelve a los barridos ────────────────────────────
    console.log('\n6. Reanudar la devuelve al trabajo');
    const r3 = await reanudarEmpresa(emp.id);
    ok(r3.ok === true, 'se reanuda');
    const vuelve = await query<any>(
      `SELECT 1 FROM companies c WHERE c.id = $1 AND ${OPERATIVA('c')}`, [emp.id]);
    ok(vuelve.rowCount === 1, 'vuelve a entrar en los barridos');
    const limpio = (await query<any>(
      'SELECT pausada_at, pausada_motivo, pausada_por FROM companies WHERE id=$1', [emp.id])).rows[0];
    ok(!limpio.pausada_at && !limpio.pausada_motivo && !limpio.pausada_por,
       'no queda rastro falso de la pausa');
  } finally {
    await query(
      `UPDATE companies SET pausada_at = NULL, pausada_motivo = NULL, pausada_por = NULL
        WHERE id = $1`, [emp.id]);
    console.log('\nLimpieza: la empresa de ensayo queda sin pausa.');
  }

  console.log(fallos ? `\n${fallos} COMPROBACIONES FALLARON` : '\nTodo bien.');
  process.exit(fallos ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
