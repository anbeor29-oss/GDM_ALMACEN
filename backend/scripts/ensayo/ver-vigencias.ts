import * as dotenv from 'dotenv'; import * as path from 'path';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
import { query, pool } from '../../src/config/database';
import { listarVigencias, resumen } from '../../src/modules/admin/admin-vigencias.service';

(async () => {
  const ids = (await query<any>('SELECT id, business_name FROM companies ORDER BY business_name')).rows;
  console.log('\n--- pongo vigencias de PRUEBA en las 3 empresas locales ---');
  const prueba = [
    ['2026-12-12', '2027-08-01'],   // e.firma VENCIDA hace 3
    ['2026-12-18', '2026-12-19'],   // las dos CRITICAS
    [null,         '2027-01-10'],   // sin e.firma, sello PROXIMO
  ];
  for (let i = 0; i < ids.length && i < 3; i++) {
    const [ef, cs] = prueba[i];
    await query('UPDATE companies SET csd_valid_to=$2 WHERE id=$1', [ids[i].id, cs]);
    await query('DELETE FROM sat_credenciales WHERE company_id=$1 AND rfc=$2', [ids[i].id, 'PRUEBA']);
    if (ef) {
      await query(
        `INSERT INTO sat_credenciales (company_id, rfc, numero_serie, vigencia_desde, vigencia_hasta,
            cer_cifrado, key_cifrado, password_cifrado, estado)
         VALUES ($1,'PRUEBA','0000',NOW(),$2,'x','x','x','ACTIVA')`, [ids[i].id, ef]);
    }
  }

  const filas = await listarVigencias({ soloActivas: false });
  console.log('\n--- LA LISTA, como la va a pintar la pantalla ---');
  console.log('  ' + 'CLIENTE'.padEnd(24) + 'E.FIRMA'.padEnd(13) + 'DIAS'.padEnd(22)
    + 'SELLO'.padEnd(13) + 'DIAS'.padEnd(22) + 'URGE');
  console.log('  ' + '-'.repeat(104));
  const mx = (s: string | null) => s ? s.slice(8,10) + '/' + s.slice(5,7) + '/' + s.slice(0,4) : '—';
  const d = (n: number | null, e: string) => e === 'SIN_CARGAR' ? 'sin cargar'
    : n === null ? '—' : n < 0 ? `vencida hace ${-n} dias` : n === 0 ? 'vence HOY' : `${n} dias`;
  for (const f of filas) {
    console.log('  ' + f.nombre.slice(0,22).padEnd(24)
      + mx(f.efirmaHasta).padEnd(13) + d(f.efirmaDias, f.efirmaEstado).padEnd(22)
      + mx(f.selloHasta).padEnd(13) + d(f.selloDias, f.selloEstado).padEnd(22)
      + (f.queUrge || '—'));
  }
  console.log('\n  resumen:', JSON.stringify(resumen(filas)));

  console.log('\n--- limpio lo de prueba ---');
  for (const x of ids) {
    await query('UPDATE companies SET csd_valid_to=NULL WHERE id=$1', [x.id]);
    await query("DELETE FROM sat_credenciales WHERE company_id=$1 AND rfc='PRUEBA'", [x.id]);
  }
  const q = (await query<any>("SELECT count(*) n FROM sat_credenciales WHERE rfc='PRUEBA'")).rows[0].n;
  const c = (await query<any>('SELECT count(*) n FROM companies WHERE csd_valid_to IS NOT NULL')).rows[0].n;
  console.log(`  quedan ${q} credenciales de prueba y ${c} sellos puestos  ${q==='0'&&c==='0'?'— limpio':'*** REVISAR'}\n`);
})().then(() => pool.end()).catch(async (e) => { console.error('FALLO:', e.message); await pool.end(); process.exit(1); });
