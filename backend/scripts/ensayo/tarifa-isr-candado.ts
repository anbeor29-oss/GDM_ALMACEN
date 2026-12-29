/**
 * Ensayo del candado de la tarifa del ISR (LISR art. 152) contra Postgres.
 * Usa un ejercicio FALSO (2099) y lo borra al final aunque el ensayo truene.
 * Correr:  TS_NODE_TRANSPILE_ONLY=true npx ts-node scripts/ensayo/tarifa-isr-candado.ts
 */
import * as path from 'path';
import * as dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
import { query, closePool, transaction, transactionQuery } from '../../src/config/database';
import { guardar, detalle } from '../../src/modules/nomina/ejercicios.service';

let ok = 0; const fallos: string[] = [];
const check = (n: string, c: boolean, d: any = '') => { if (c) { ok++; console.log(`   OK  ${n}`); } else { fallos.push(n); console.log(`  MAL  ${n} ${JSON.stringify(d)}`); } };
const queDice = async (fn: () => Promise<any>) => { try { await fn(); return ''; } catch (e: any) { return e.message || String(e); } };
const A = 2099;
const base = { anio: A, uma_diaria: 117.31, uma_mensual: 3566.22, smg_general: 348.12, smg_frontera: 462.91 };
const T = (c: number) => [
  { limite_inferior: 0.01, limite_superior: 844.59, cuota_fija: 0, porcentaje: 1.92 },
  { limite_inferior: 844.60, limite_superior: null, cuota_fija: c, porcentaje: 6.4 },
];
async function limpiar() {
  await transaction(async (cl) => {
    await transactionQuery(cl, `SELECT set_config('nexo.tarifa_isr_motivo', 'ENSAYO: limpieza del ejercicio falso 2099', true)`);
    await transactionQuery(cl, `DELETE FROM nomina_ejercicios WHERE anio = $1`, [A]);
    await transactionQuery(cl, `DELETE FROM nomina_tarifa_isr_version WHERE anio = $1`, [A]);
    await transactionQuery(cl, `DELETE FROM nomina_tarifa_isr_historial WHERE anio = $1`, [A]);
  });
}
const versiones = async () => (await query<any>(`SELECT origen FROM nomina_tarifa_isr_version WHERE anio=$1 ORDER BY version`, [A])).rows.map((r: any) => r.origen);

async function main() {
  await limpiar();
  const user = (await query<any>(`SELECT id FROM users ORDER BY created_at LIMIT 1`)).rows[0].id;
  check('tarifa nueva sin motivo se rechaza', /no se cambia sin decir por qué/.test(await queDice(() => guardar({ ...base, tarifa: T(16.22) }, user))));
  check('y no dejó el ejercicio a medias (la transacción se revirtió)', (await query(`SELECT 1 FROM nomina_ejercicios WHERE anio=$1`, [A])).rowCount === 0);
  await guardar({ ...base, tarifa: T(16.22), cambioTarifa: { origen: 'PUBLICACION_OFICIAL', fundamento: 'ENSAYO: anexo inventado', fechaPublicacion: '2098-12-28' } }, user);
  check('con publicación oficial entra: versión 1', JSON.stringify(await versiones()) === '["PUBLICACION_OFICIAL"]');
  const h = (await query<any>(`SELECT accion, usuario_id FROM nomina_tarifa_isr_historial WHERE anio=$1`, [A])).rows;
  check('historial: 2 altas con el usuario', h.length === 2 && h.every((x: any) => x.accion === 'INSERT' && x.usuario_id === user), h);
  await guardar({ ...base, uma_diaria: 120, tarifa: T(16.22) }, user);
  check('guardar la UMA con la misma tarifa NO la reescribe (sin versión ni historial nuevos)',
    (await versiones()).length === 1 && (await query(`SELECT 1 FROM nomina_tarifa_isr_historial WHERE anio=$1`, [A])).rowCount === 2);
  const f = (await query<any>(`SELECT fuente, presunta FROM nomina_tarifa_isr WHERE anio=$1 LIMIT 1`, [A])).rows[0];
  check('y la fuente sigue ahí', f.fuente === 'ENSAYO: anexo inventado' && f.presunta === false, f);
  check('por inflación sin exceder el 10 % se rechaza', /No procede actualizar/.test(await queDice(() =>
    guardar({ ...base, tarifa: T(17), cambioTarifa: { origen: 'ACTUALIZACION_INFLACION' } }, user))));
  check('«se conservan» con cifras distintas se rechaza', /idénticas|No hay tarifa/.test(await queDice(() =>
    guardar({ ...base, tarifa: T(17), cambioTarifa: { origen: 'SIN_ACTUALIZAR_ART152' } }, user))));
  await guardar({ ...base, tarifa: T(16.25), cambioTarifa: { origen: 'CORRECCION_CAPTURA', fundamento: 'ENSAYO: renglón 2 mal tecleado contra el anexo' } }, user);
  check('corrección de captura: versión 2', JSON.stringify(await versiones()) === '["PUBLICACION_OFICIAL","CORRECCION_CAPTURA"]');
  check('UPDATE suelto sin motivo lo rechaza la base', /sin motivo registrado/.test(await queDice(() =>
    query(`UPDATE nomina_tarifa_isr SET cuota_fija = 1 WHERE anio = $1`, [A]))));
  const d = await detalle(2027);
  check('detalle de 2027 trae la versión del art. 152 y la cuenta', d.tarifaIsrInfo?.versiones?.[0]?.origen === 'SIN_ACTUALIZAR_ART152'
    && d.tarifaIsrInfo?.art152?.procede === false, d.tarifaIsrInfo);
  check('2027 ya no avisa de tarifa presunta', !d.avisos.some((a: string) => /PROBABILIDAD/.test(a)));
}
main().catch((e) => { fallos.push(`EXCEPCIÓN: ${e.message}`); console.error(e); })
  .finally(async () => { await limpiar().catch((e) => console.error('limpieza:', e.message));
    console.log(`\n${ok} OK, ${fallos.length} MAL`); await closePool(); process.exit(fallos.length ? 1 : 0); });
