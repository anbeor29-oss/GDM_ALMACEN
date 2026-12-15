/**
 * ENSAYO DEL BUZÓN CONTRA POSTGRES.
 *
 * Las pruebas usan fixtures escritas a mano y ésas no prueban los tipos del
 * driver (ERRORES #136: una comparación de fechas sobrevivió a 24 pruebas y 12
 * sabotajes, y se cayó la primera vez que vio un `Date` real de Postgres).
 *
 * Esto mete entradas de verdad, las lee, prueba la purga con fechas de hace tres
 * años, y limpia. No toca el portal del SAT: sólo el archivo.
 */
import * as dotenv from 'dotenv'; import * as path from 'path';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
import { query, pool } from '../../src/config/database';
import {
  guardarEntradas, guardarDocumento, documentoGuardado, listarGuardado,
  resumenGuardado, purgarAntiguos, marcarLeido,
} from '../../src/modules/satgo/buzon-archivo.service';
import { buzonDesdeArchivo } from '../../src/modules/satgo/buzon-sync.service';

const ok = (b: boolean, t: string) => console.log(`  ${b ? 'OK  ' : '*** '} ${t}`);

(async () => {
  const emp = (await query<any>("SELECT id, rfc FROM companies WHERE rfc='BEOA730829LJ0'")).rows[0];
  if (!emp) { console.log('No esta BEOA730829LJ0 en local.'); await pool.end(); return; }
  const C = emp.id;

  console.log('\n--- limpio lo del ensayo anterior, si lo hubiera ---');
  await query("DELETE FROM sat_buzon WHERE company_id=$1 AND id_sat LIKE 'ENSAYO-%'", [C]);

  console.log('\n--- 1. guardar ---');
  let r = await guardarEntradas(C, [
    { clase: 'comunicado', idSat: 'ENSAYO-C1', asunto: 'Te invitamos a cumplir con la presentacion de tus declaraciones',
      fecha: '11/12/2026', porOmision: true, leido: false, datos: { descargaExitosa: 'false', fuente: 'ensayo' } },
    { clase: 'requerimiento', idSat: 'ENSAYO-R1', asunto: 'Requerimiento de obligaciones omitidas',
      fecha: '2026-11-20', folio: 'ENSAYO-F1', autoridad: 'ADMIN DESCONCENTRADA', leido: false },
    { clase: 'notificacion', idSat: 'ENSAYO-N1', asunto: 'Acto administrativo',
      fecha: '2026-10-05', leido: true },
    // Tres anos atras: lo tiene que barrer la purga.
    { clase: 'comunicado', idSat: 'ENSAYO-VIEJO', asunto: 'De hace tres anos', fecha: '2023-10-01' },
  ]);
  ok(r.nuevos === 4, `4 nuevos (dio ${r.nuevos})`);

  console.log('\n--- 2. volver a guardar NO duplica ni desmarca lo leido ---');
  await marcarLeido(C, 'requerimiento', 'ENSAYO-R1');
  r = await guardarEntradas(C, [
    // Llega otra vez de la bolsa de «pendientes», donde TODO viene sin leer.
    { clase: 'requerimiento', idSat: 'ENSAYO-R1', asunto: null as any, leido: false },
  ]);
  const req = (await query<any>(
    "SELECT leido, asunto FROM sat_buzon WHERE company_id=$1 AND id_sat='ENSAYO-R1'", [C])).rows[0];
  ok(r.nuevos === 0 && r.actualizados === 1, 'no duplico');
  ok(req.leido === true, 'sigue LEIDO aunque el SAT lo mando sin leer');
  ok(req.asunto === 'Requerimiento de obligaciones omitidas', 'el asunto no se borro con el null');

  console.log('\n--- 3. la fecha DD/MM/AAAA se guardo como fecha ---');
  const f = (await query<any>(
    "SELECT fecha::text FROM sat_buzon WHERE company_id=$1 AND id_sat='ENSAYO-C1'", [C])).rows[0];
  ok(f.fecha === '2026-12-11', `11/12/2026 -> ${f.fecha}`);

  console.log('\n--- 4. el documento ---');
  const pdf = 'data:application/pdf;base64,' + 'A'.repeat(200);
  await guardarDocumento(C, 'comunicado', 'ENSAYO-C1', { base64: null, nota: 'El proveedor no pudo bajarlo' });
  let d = await documentoGuardado(C, 'comunicado', 'ENSAYO-C1');
  ok(d === null, 'un fallo no inventa documento');
  await guardarDocumento(C, 'comunicado', 'ENSAYO-C1', { base64: pdf, nombre: 'Comunicado' });
  d = await documentoGuardado(C, 'comunicado', 'ENSAYO-C1');
  ok(d?.base64 === pdf, 'se guardo el PDF');
  await guardarDocumento(C, 'comunicado', 'ENSAYO-C1', { base64: null, nota: 'reintento fallido' });
  d = await documentoGuardado(C, 'comunicado', 'ENSAYO-C1');
  ok(d?.base64 === pdf, 'un reintento fallido NO borro el PDF bueno');
  const int = (await query<any>(
    "SELECT descarga_intentos FROM sat_buzon WHERE company_id=$1 AND id_sat='ENSAYO-C1'", [C])).rows[0];
  ok(Number(int.descarga_intentos) === 3, `3 intentos contados (dio ${int.descarga_intentos})`);

  console.log('\n--- 5. como lo lee la pantalla (tipos del driver) ---');
  const vista: any = await buzonDesdeArchivo(C);
  const c1 = vista.comunicados.find((x: any) => x.id === 'ENSAYO-C1');
  ok(c1?.fecha === '11/12/2026', `fecha en DD/MM/AAAA: ${c1?.fecha}`);
  ok(c1?.fechaOrden === '2026-12-11', `fechaOrden ISO: ${c1?.fechaOrden}`);
  ok(c1?.tieneDocumento === true, 'dice que tiene documento sin traerlo');
  ok(typeof c1?.vistoDesde === 'string' && c1.vistoDesde.length === 10, `vistoDesde: ${c1?.vistoDesde}`);
  ok(vista.requerimientos.length === 1, 'un requerimiento, en su pestana');
  ok(vista.avisos.length === 2, 'avisos = requerimientos + notificaciones');
  ok(vista.conectado === true, 'conectado (el archivo responde siempre)');

  console.log('\n--- 6. el listado NO trae el documento ---');
  const filas = await listarGuardado(C);
  const sinPdf = filas.every((x: any) => x.documento === undefined);
  ok(sinPdf, 'ningun renglon trae el base64');

  console.log('\n--- 7. el resumen ---');
  const res = await resumenGuardado(C);
  ok(res.comunicado.total === 2, `2 comunicados (dio ${res.comunicado.total})`);
  ok(res.requerimiento.sinLeer === 0, 'el requerimiento ya leido no cuenta como sin leer');
  ok(res.comunicado.conDocumento === 1, '1 con documento');

  console.log('\n--- 8. la purga de dos anos ---');
  const antes = (await query<any>("SELECT count(*)::int n FROM sat_buzon WHERE company_id=$1 AND id_sat LIKE 'ENSAYO-%'", [C])).rows[0].n;
  const borrados = await purgarAntiguos({ companyId: C, meses: 24 });
  const quedan = (await query<any>("SELECT id_sat FROM sat_buzon WHERE company_id=$1 AND id_sat LIKE 'ENSAYO-%' ORDER BY id_sat", [C])).rows;
  ok(borrados === 1, `borro 1 de ${antes} (dio ${borrados})`);
  ok(!quedan.some((x: any) => x.id_sat === 'ENSAYO-VIEJO'), 'se fue el de hace tres anos');
  ok(quedan.length === 3, `quedan los 3 recientes (dio ${quedan.length})`);

  console.log('\n--- limpio ---');
  await query("DELETE FROM sat_buzon WHERE company_id=$1 AND id_sat LIKE 'ENSAYO-%'", [C]);
  const n = (await query<any>("SELECT count(*)::int n FROM sat_buzon WHERE id_sat LIKE 'ENSAYO-%'")).rows[0].n;
  console.log(`  quedan ${n} renglones del ensayo  ${n === 0 ? '- limpio' : '*** REVISAR'}\n`);
})().then(() => pool.end()).catch(async (e) => { console.error('FALLO:', e.message); await pool.end(); process.exit(1); });
