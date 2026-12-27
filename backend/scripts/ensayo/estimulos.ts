/**
 * Ensayo del estimulo a combustibles (DOF) contra Postgres, SIN RED.
 *
 * Un cliente falso sirve las copias reales de __fixtures__. Lo que jest no ve:
 *   · que la corrida guarde publicacion + renglones PENDIENTES y que repetirla
 *     no duplique;
 *   · que la lectura solo devuelva lo APROBADO y lo vencido no salga vigente;
 *   · que el trigger impida aprobar dos periodos encimados;
 *   · que corregir lo aprobado cree una version y deje intacta la anterior;
 *   · que una caida de la fuente no toque lo que ya habia;
 *   · que "hoy" sea el dia de Mexico con la sesion en UTC (como Render).
 *
 * Todo se marca es_prueba = true (corridas: origen ENSAYO o las que abre) y se
 * borra al final aunque el ensayo truene.
 *
 * Correr:  npx ts-node scripts/ensayo/estimulos.ts
 */
import * as fs from 'fs';
import * as path from 'path';
import * as dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
process.env.PGOPTIONS = '-c TimeZone=UTC';

import { query, closePool } from '../../src/config/database';
import { HOY_MX } from '../../src/utils/fecha-mx';
import * as svc from '../../src/modules/fiscal-dof/estimulos.service';
import { ClienteDof, ErrorFuente, NotaIndice, leerIndiceDelDia, leerNota } from '../../src/modules/fiscal-dof/dof-cliente';

let ok = 0;
const fallos: string[] = [];
function check(nombre: string, cond: boolean, detalle: any = '') {
  if (cond) { ok++; console.log(`   OK  ${nombre}`); }
  else { fallos.push(`${nombre}${detalle !== '' ? ` — ${detalle}` : ''}`); console.log(`  MAL  ${nombre}  ${typeof detalle === 'string' ? detalle : JSON.stringify(detalle)}`); }
}
async function queDice(fn: () => Promise<any>): Promise<string> {
  try { await fn(); return ''; } catch (e: any) { return e.message || String(e); }
}

const F = path.resolve(__dirname, '../../src/modules/fiscal-dof/__fixtures__');
const fx = (f: string) => JSON.parse(fs.readFileSync(path.join(F, f), 'utf8'));
const NOTAS: Record<number, string> = {
  5808905: 'sidof-nota-5808905-semanal-194-2026.json',
  5791957: 'sidof-nota-5791957-semanal-98-2026.json',
  5777658: 'sidof-nota-5777658-semanal-184-2025.json',
  5786517: 'sidof-nota-5786517-semanal-62-2026.json',
  5808625: 'sidof-nota-5808625-cuotas-2027.json',
  5776844: 'sidof-nota-5776844-cuotas-2026.json',
};
const HACIENDA = 'SECRETARIA DE HACIENDA Y CREDITO PUBLICO';
const indice = (cod: number): NotaIndice => {
  const n = fx(NOTAS[cod]).Nota;
  return { codNota: cod, titulo: n.titulo, fecha: n.fecha, codOrgaDos: n.codOrgaDos, edicion: 'MAT' };
};

function clienteFalso(opts: { fallaEn?: number } = {}): ClienteDof & { pedidas: number[] } {
  const pedidas: number[] = [];
  return {
    pedidas,
    async notasDelDia(f) {
      if (f === '2026-12-24') return leerIndiceDelDia(fx('sidof-dia-24-12-2026.json'));
      if (f === '2026-12-22') return [indice(5808625)];
      return leerIndiceDelDia(fx('sidof-dia-27-12-2026.json'));
    },
    async nota(cod) {
      pedidas.push(cod);
      if (opts.fallaEn === cod) throw new ErrorFuente('El SIDOF no respondió (ETIMEDOUT).');
      if (NOTAS[cod]) return leerNota(fx(NOTAS[cod]), cod);
      // Los de frontera no se guardan en __fixtures__ (300 KB): se extraen? No: se guardan como NO_APLICA.
      return { codNota: cod, titulo: 'frontera', fecha: '24-12-2026', codOrgaDos: HACIENDA, edicion: 'MAT', html: '<p>' + 'x'.repeat(300) + '</p>', pagina: 1 };
    },
    async buscarPorTitulo(texto) {
      const cods = texto.includes('disminuidas') ? [5808905, 5791957, 5786517, 5777658] : [5808625, 5776844];
      return { total: cods.length, notas: cods.map(indice) };
    },
  };
}

const corridas: string[] = [];

async function limpiar() {
  await query(`DELETE FROM fiscal_dof_auditoria WHERE registro_id IN (
      SELECT id FROM fiscal_estimulo_combustible WHERE es_prueba UNION SELECT id FROM fiscal_ieps_cuota_combustible WHERE es_prueba)`);
  await query(`UPDATE fiscal_estimulo_combustible SET sustituye_a = NULL WHERE es_prueba`);
  await query(`DELETE FROM fiscal_estimulo_combustible WHERE es_prueba`);
  await query(`UPDATE fiscal_ieps_cuota_combustible SET sustituye_a = NULL WHERE es_prueba`);
  await query(`DELETE FROM fiscal_ieps_cuota_combustible WHERE es_prueba`);
  await query(`DELETE FROM fiscal_dof_publicacion WHERE es_prueba`);
  await query(`DELETE FROM fiscal_dof_corrida WHERE id = ANY($1::uuid[]) OR origen = 'ENSAYO'`, [corridas]);
}

async function main() {
  console.log('\n=== ENSAYO: estimulo a combustibles (DOF) ===\n');
  const choque = await query(`SELECT dof_codigo FROM fiscal_dof_publicacion WHERE dof_codigo = ANY($1::bigint[]) AND NOT es_prueba`,
    [[...Object.keys(NOTAS), '5808906', '5808907'].map(Number)]);
  if (choque.rowCount) { console.log('Esta base ya tiene esas publicaciones de verdad; no ensayo encima.'); return; }
  await limpiar();
  const userId = (await query<any>(`SELECT id FROM users WHERE role = 'SUPER_ADMIN' LIMIT 1`)).rows[0]?.id
    || (await query<any>(`SELECT id FROM users LIMIT 1`)).rows[0].id;

  // 0. "Hoy" con la sesion en UTC es el dia de Mexico.
  const hoy = (await query<any>(`SELECT ${HOY_MX}::text AS h`)).rows[0].h;
  const hoyMx = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date());
  check('HOY_MX con la sesión en UTC es el día de México', hoy === hoyMx, `${hoy} vs ${hoyMx}`);
  const viernes19 = (await query<any>(`SELECT (TIMESTAMPTZ '2026-12-26 01:00:00+00' AT TIME ZONE 'America/Mexico_City')::date::text AS d`)).rows[0].d;
  check('viernes 19:00 en México (ya sábado en UTC) sigue siendo viernes', viernes19 === '2026-12-25', viernes19);

  // 1. Corrida del 22 al 27/12/2026.
  const c1 = await svc.correr({ origen: 'ENSAYO', desde: '2026-12-22', hasta: '2026-12-27', cliente: clienteFalso(), esPrueba: true });
  corridas.push(c1.corridaId);
  check('corrida OK con 7 renglones nuevos (3 semanal + 4 cuotas)', c1.resultado === 'OK' && c1.nuevos === 7, c1);
  check('detectó 4 publicaciones (semanal, cuotas, dos de frontera)', c1.detectadas === 4, c1.detectadas);
  const pubs = await query<any>(`SELECT dof_codigo::int AS c, tipo, estado_extraccion AS e, length(contenido_sha256) AS sha, url_dof
      FROM fiscal_dof_publicacion WHERE es_prueba ORDER BY dof_codigo`);
  const pub = Object.fromEntries(pubs.rows.map((r: any) => [r.c, r]));
  check('el semanal quedó EXTRAIDO con su huella sha256', pub[5808905]?.e === 'EXTRAIDO' && pub[5808905]?.sha === 64);
  check('las cuotas 2027 quedaron EXTRAIDO', pub[5808625]?.e === 'EXTRAIDO');
  check('los de frontera se guardan pero NO se extraen', pub[5808906]?.e === 'NO_APLICA' && pub[5808907]?.e === 'NO_APLICA');
  check('el enlace para personas va a dof.gob.mx con la fecha', /^https:\/\/dof\.gob\.mx\/nota_detalle\.php\?codigo=5808905&fecha=24\/12\/2026$/.test(pub[5808905]?.url_dof), pub[5808905]?.url_dof);
  const pend = await svc.registros({ estado: 'PENDIENTE', incluirPrueba: true });
  check('todo entra PENDIENTE: 3 estímulos y 4 cuotas', pend.estimulos.length === 3 && pend.cuotas.length === 4);
  const d194 = pend.estimulos.find((e: any) => e.combustible === 'DIESEL');
  check('diésel 194/2026 con sus cifras exactas en texto', d194?.porcentaje === '47.1200' && d194?.estimulo === '3.469800' && d194?.cuotaDisminuida === '3.893600', d194);
  check('sin cuota anual 2026 aprobada, el semanal trae el aviso', (d194?.avisos || []).some((a: string) => a.includes('sin cuota IEPS anual')), d194?.avisos);
  // Control positivo: el aviso de OTRO combustible menciona «Gasolina» en
  // cualquier parte; buscarlo sólo al inicio no lo veía (pasó con defecto).
  check('el aviso de un combustible no se pega a otro', (d194?.avisos || []).length === 1
    && (d194?.avisos || []).every((a: string) => !/gasolina/i.test(a)), d194?.avisos);

  // 2. Repetir no duplica.
  const c2 = await svc.correr({ origen: 'ENSAYO', desde: '2026-12-22', hasta: '2026-12-27', cliente: clienteFalso(), esPrueba: true });
  corridas.push(c2.corridaId);
  check('repetir la corrida: SIN_NOVEDAD, 0 nuevos, 4 repetidos', c2.resultado === 'SIN_NOVEDAD' && c2.nuevos === 0 && c2.duplicados === 4, c2);

  // 3. Historico 2026 (busqueda por titulo).
  const h = await svc.importarHistorico(2026, userId, { cliente: clienteFalso(), esperar: true, esPrueba: true });
  corridas.push(h.corridaId);
  const ch = await svc.corrida(h.corridaId);
  check('histórico 2026: entran 98, 62 y 184/2025 + cuotas 2026; las de 2027 no', ch.resultado === 'OK' && ch.nuevos === 13, ch);
  const cuotas2027 = await query(`SELECT 1 FROM fiscal_ieps_cuota_combustible WHERE es_prueba AND anio = 2027`);
  check('las cuotas 2027 no se duplicaron', cuotas2027.rowCount === 4, cuotas2027.rowCount);

  // 4. Antes de aprobar, la lectura no ve nada.
  const v0 = await svc.vigente('DIESEL', { fecha: '2026-12-28', incluirPrueba: true });
  check('sin aprobar: no hay vigente ni último', v0.vigente === null && v0.ultimo === null, v0);
  const calc0 = await svc.calcular({ fecha: '2026-12-28', litros: '100', combustible: 'DIESEL', incluirPrueba: true });
  check('sin aprobar: la calculadora no calcula', calc0.calculado === false, calc0);

  // 5. Aprobar cuotas 2026 y luego los semanales.
  const todo = await svc.registros({ incluirPrueba: true });
  const ids = (f: (e: any) => boolean, t: 'estimulos' | 'cuotas' = 'estimulos') => todo[t].filter(f).map((e: any) => e.id);
  const apq = await svc.aprobar('CUOTA', ids((q) => q.anio === 2026, 'cuotas'), userId);
  const tras = (await svc.registros({ estado: 'PENDIENTE', ejercicio: 2026, incluirPrueba: true })).estimulos;
  check('aprobar las cuotas 2026 recoteja los semanales pendientes', apq.recotejados > 0
    && tras.every((e: any) => !(e.avisos || []).some((a: string) => a.includes('sin cuota'))), { recotejados: apq.recotejados, avisos: tras.map((e: any) => e.avisos) });
  const d184 = tras.find((e: any) => e.numeroAcuerdo === '184/2025' && e.combustible === 'DIESEL');
  check('el recotejo deja los avisos generales (periodo de 9 días)', (d184?.avisos || []).some((a: string) => /9 días/.test(a)), d184?.avisos);
  await svc.aprobar('ESTIMULO', ids(() => true), userId);
  const v1 = await svc.vigente('DIESEL', { fecha: '2026-12-28', incluirPrueba: true });
  check('aprobado: el 28/12/2026 rige 194/2026 para diésel', v1.vigente?.numeroAcuerdo === '194/2026', v1.vigente);
  check('la tarjeta trae la cuota IEPS anual aprobada (7.3634)', v1.vigente?.cuotaIeps === '7.363400', v1.vigente?.cuotaIeps);
  const vVencido = await svc.vigente('DIESEL', { fecha: '2027-01-05', incluirPrueba: true });
  check('el 05/01/2027 no hay vigente; el último aprobado se da aparte', vVencido.vigente === null && vVencido.ultimo?.numeroAcuerdo === '194/2026', vVencido);
  const v31 = await svc.vigente('DIESEL', { fecha: '2026-12-31', incluirPrueba: true });
  const v26 = await svc.vigente('DIESEL', { fecha: '2026-12-26', incluirPrueba: true });
  check('el primer y el último día del periodo están dentro', v31.vigente?.numeroAcuerdo === '194/2026' && v26.vigente?.numeroAcuerdo === '194/2026');

  // 6. Traslape: el trigger no deja.
  const d98 = (await svc.registros({ ejercicio: 2026, combustible: 'DIESEL', incluirPrueba: true })).estimulos.find((e: any) => e.numeroAcuerdo === '98/2026');
  const d194a = (await svc.registros({ ejercicio: 2026, combustible: 'DIESEL', incluirPrueba: true })).estimulos.find((e: any) => e.numeroAcuerdo === '194/2026');
  const msgTr = await queDice(() => svc.corregir('ESTIMULO', d194a.id, { fechaInicio: '2026-07-01' }, 'prueba de traslape', userId));
  check('corregir para encimarse con 98/2026: lo rechaza el trigger', /No se puede aprobar: el acuerdo 98\/2026/.test(msgTr), msgTr);
  const intacto = (await query<any>(`SELECT estado_validacion AS e, fecha_inicio::text AS fi FROM fiscal_estimulo_combustible WHERE id = $1`, [d194a.id])).rows[0];
  check('y el registro aprobado quedó intacto', intacto.e === 'APROBADO' && intacto.fi === '2026-12-26', intacto);
  const directo = await queDice(() => query(`INSERT INTO fiscal_estimulo_combustible (publicacion_id, ejercicio, combustible, combustible_dof,
      fecha_inicio, fecha_fin, porcentaje_estimulo, estimulo_por_litro, cuota_disminuida, numero_acuerdo, fecha_publicacion, url_fuente,
      estado_validacion, aprobado_por, aprobado_at, es_prueba)
    SELECT publicacion_id, 2026, 'DIESEL', 'x', '2026-07-02', '2026-07-08', 1, 1, 1, '999/2026', '2026-07-01', 'https://dof.gob.mx/',
      'APROBADO', $2, NOW(), true FROM fiscal_estimulo_combustible WHERE id = $1`, [d98.id, userId]));
  check('ni con un INSERT directo se encima un aprobado', /TRASLAPE/.test(directo), directo);

  // 7. Corregir lo aprobado: version nueva, la vieja intacta.
  const sinJ = await queDice(() => svc.corregir('ESTIMULO', d194a.id, { estimulo: '3.4699' }, '  ', userId));
  check('corregir sin justificación: no', /justificación/.test(sinJ), sinJ);
  const igual = await queDice(() => svc.corregir('ESTIMULO', d194a.id, { estimulo: '3.4698' }, 'nada', userId));
  check('corregir con el mismo valor: no', /mismos/.test(igual), igual);
  const corr = await svc.corregir('ESTIMULO', d194a.id, { estimulo: '3.4699' }, 'Prueba de corrección', userId);
  const vieja = (await query<any>(`SELECT estado_validacion AS e, estimulo_por_litro::text AS m FROM fiscal_estimulo_combustible WHERE id = $1`, [d194a.id])).rows[0];
  const nueva = (await query<any>(`SELECT estado_validacion AS e, estimulo_por_litro::text AS m, version, sustituye_a FROM fiscal_estimulo_combustible WHERE id = $1`, [corr.id])).rows[0];
  check('la corregida es la versión 2, APROBADA, y apunta a la vieja', !corr.enSuLugar && nueva.e === 'APROBADO' && nueva.version === 2 && nueva.sustituye_a === d194a.id, nueva);
  check('la vieja queda SUSTITUIDA con su valor original', vieja.e === 'SUSTITUIDO' && vieja.m === '3.469800', vieja);
  const hist = await svc.historial(corr.id);
  check('la bitácora de la nueva dice qué cambió y por qué', hist.some((x: any) => x.accion === 'CORREGIDO' && x.antes === '3.469800' && x.despues === '3.4699' && x.justificacion === 'Prueba de corrección'), hist);
  const v2 = await svc.vigente('DIESEL', { fecha: '2026-12-28', incluirPrueba: true });
  check('la vigente ahora es la versión 2', v2.vigente?.id === corr.id && v2.vigente?.estimulo === '3.469900', v2.vigente);

  // 8. Pendientes: corregir en su lugar, rechazar, lote todo-o-nada.
  const c27 = (await svc.registros({ ejercicio: 2027, estado: 'PENDIENTE', incluirPrueba: true })).cuotas;
  const dsl27 = c27.find((q: any) => q.combustible === 'DIESEL'); const g27 = c27.find((q: any) => q.combustible === 'GASOLINA_MENOR_91');
  const enLugar = await svc.corregir('CUOTA', dsl27.id, { cuota: '7.6484' }, 'prueba en su lugar', userId);
  const tras27 = (await query<any>(`SELECT cuota::text AS q, estado_validacion AS e FROM fiscal_ieps_cuota_combustible WHERE id = $1`, [dsl27.id])).rows[0];
  check('un pendiente se corrige en su lugar', enLugar.enSuLugar && tras27.q === '7.648400' && tras27.e === 'PENDIENTE', tras27);
  check('rechazar sin justificación: no', /por qué/.test(await queDice(() => svc.rechazar('CUOTA', g27.id, '', userId))));
  await svc.rechazar('CUOTA', g27.id, 'prueba de rechazo', userId);
  const lote = await queDice(() => svc.aprobar('CUOTA', [dsl27.id, g27.id], userId));
  const dslSigue = (await query<any>(`SELECT estado_validacion AS e FROM fiscal_ieps_cuota_combustible WHERE id = $1`, [dsl27.id])).rows[0].e;
  check('un lote con un rechazado no aprueba ninguno', /Solo se aprueba lo pendiente/.test(lote) && dslSigue === 'PENDIENTE', lote);

  // 9. La lectura solo ve lo aprobado.
  const hi = await svc.historico({ ejercicio: 2026, incluirPrueba: true });
  check('el histórico sólo trae APROBADOS', hi.filas.length > 0 && hi.filas.every((f: any) => f.estado === 'APROBADO'), hi.filas.map((f: any) => f.estado));
  const jul = await svc.historico({ ejercicio: 2026, mes: 7, combustible: 'DIESEL', incluirPrueba: true });
  const jun = await svc.historico({ ejercicio: 2026, mes: 6, combustible: 'DIESEL', incluirPrueba: true });
  check('el periodo 27/06–03/07 sale en junio y en julio', jul.filas.some((f: any) => f.numeroAcuerdo === '98/2026') && jun.filas.some((f: any) => f.numeroAcuerdo === '98/2026'));
  const real = await svc.vigente('DIESEL', { fecha: '2026-12-28' });
  check('sin incluirPrueba, los datos de ensayo no salen', real.vigente === null || real.vigente.esPrueba === false);

  // 10. Calculadora.
  const calc = await svc.calcular({ fecha: '2026-12-28', litros: '1234.567', precioLitro: '25.50', combustible: 'DIESEL', incluirPrueba: true });
  check('1,234.567 L × $3.4699 = $4,283.82 (exacto en NUMERIC)', calc.calculado && calc.importeEstimulo === '4283.82' && String(calc.estimuloExacto).startsWith('4283.8240333'), calc);
  check('trae la leyenda de estimación', /No es el acreditamiento/.test(calc.leyenda || ''));
  const calcF = await svc.calcular({ fecha: '2026-12-20', litros: '10', combustible: 'DIESEL', incluirPrueba: true });
  check('fecha sin estímulo aprobado: no calcula y dice por qué', calcF.calculado === false && /20\/12\/2026/.test(calcF.motivo), calcF);
  check('litros no válidos: error', /litros/.test(await queDice(() => svc.calcular({ fecha: '2026-12-28', litros: '-3', combustible: 'DIESEL' }))));
  check('UUID mal formado: error', /UUID/.test(await queDice(() => svc.calcular({ fecha: '2026-12-28', litros: '3', combustible: 'DIESEL', uuidCfdi: 'abc' }))));

  // 11. La fuente se cae a media corrida: lo de antes no cambia.
  const antes = (await query<any>(`SELECT count(*)::int n, string_agg(estimulo_por_litro::text || estado_validacion, ',' ORDER BY id) h FROM fiscal_estimulo_combustible WHERE es_prueba`)).rows[0];
  const caida = clienteFalso({ fallaEn: 5808906 });
  await query(`DELETE FROM fiscal_dof_publicacion WHERE es_prueba AND dof_codigo IN (5808906, 5808907)`);
  const c3 = await svc.correr({ origen: 'ENSAYO', desde: '2026-12-24', hasta: '2026-12-24', cliente: caida, esPrueba: true });
  corridas.push(c3.corridaId);
  const despues = (await query<any>(`SELECT count(*)::int n, string_agg(estimulo_por_litro::text || estado_validacion, ',' ORDER BY id) h FROM fiscal_estimulo_combustible WHERE es_prueba`)).rows[0];
  check('la fuente se cae: ERROR_FUENTE con el motivo', c3.resultado === 'ERROR_FUENTE' && /ETIMEDOUT/.test(c3.detalle || ''), c3);
  check('y ningún registro anterior cambió', antes.n === despues.n && antes.h === despues.h);

  // 12. Evidencia de indicadores (sin cifras).
  const ev = await query<any>(`SELECT estado FROM fiscal_indicador_evidencia WHERE anio = 2027 AND indicador = 'UMA'`);
  check('UMA 2027: pendiente de publicación', ev.rows[0]?.estado === 'PENDIENTE_PUBLICACION', ev.rows[0]);
}

main()
  .catch((e) => { fallos.push(`TRONÓ: ${e?.stack || e}`); console.error(e); })
  .finally(async () => {
    await limpiar().catch((e) => console.error('limpieza:', e.message));
    const quedan = (await query<any>(`SELECT (SELECT count(*) FROM fiscal_estimulo_combustible WHERE es_prueba)
        + (SELECT count(*) FROM fiscal_dof_publicacion WHERE es_prueba) AS n`)).rows[0].n;
    console.log(`\n${ok} OK, ${fallos.length} MAL${Number(quedan) ? ` — QUEDARON ${quedan} renglones de prueba` : ' — limpio'}`);
    if (fallos.length) { console.log(fallos.map((f) => ' - ' + f).join('\n')); process.exitCode = 1; }
    await closePool();
  });
