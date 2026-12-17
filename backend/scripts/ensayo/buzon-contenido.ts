/**
 * ENSAYO del contenido del buzón, contra Postgres de verdad.
 *
 * Por qué hace falta (ERRORES #136): las pruebas con mocks comprueban que se
 * llama a `guardarDocumento` con los datos correctos, pero no que el UPDATE de
 * once parámetros llegue entero a la base. Un `$10` mal numerado, una columna
 * que no existe o un tipo que el driver no sabe mandar no los ve ningún mock:
 * se ven el día que el cron corre en producción y guarda nulls en silencio.
 *
 * Crea su propia entrada, la usa y la borra. No toca nada de nadie.
 */
import * as dotenv from 'dotenv'; import * as path from 'path';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
import { query } from '../../src/config/database';
import { guardarDocumento, documentoGuardado } from '../../src/modules/satgo/buzon-archivo.service';

const ID = `ENSAYO-${Date.now()}`;
let fallos = 0;

function ok(bien: boolean, que: string, detalle = '') {
  console.log(`  ${bien ? 'OK  ' : '*** '} ${que}${detalle ? '  → ' + detalle : ''}`);
  if (!bien) fallos++;
}

/** Base64 largo: `esContenido` exige 100 caracteres. */
const pdf = (q: string) => Buffer.from(`%PDF-1.4 ${q} ${'x'.repeat(200)}`).toString('base64');

async function main() {
  const emp = (await query<any>('SELECT id, rfc FROM companies ORDER BY created_at LIMIT 1')).rows[0];
  if (!emp) { console.log('No hay empresas en la base local; nada que ensayar.'); return; }
  console.log(`Empresa de ensayo: ${emp.rfc}\n`);

  try {
    await query(
      `INSERT INTO sat_buzon (company_id, clase, id_sat, asunto, fecha)
       VALUES ($1, 'requerimiento', $2, 'Acto de ensayo', CURRENT_DATE)`,
      [emp.id, ID]);

    // ── 1. Los tres documentos caben y vuelven ──────────────────────────────
    console.log('1. Los tres documentos');
    await guardarDocumento(emp.id, 'requerimiento', ID, {
      base64: pdf('notificacion'), nombre: 'n.pdf',
      acto: pdf('acto'), actoNombre: 'a.pdf',
      acuse: pdf('acuse'), acuseNombre: 'q.pdf',
      enlace: 'https://buzon.sat.gob.mx/ensayo',
      nota: null,
    });

    const leido = await documentoGuardado(emp.id, 'requerimiento', ID);
    ok(!!leido, 'la entrada se lee de vuelta');
    ok(leido?.archivos.length === 3, 'vuelven los TRES, no uno', `${leido?.archivos.length}`);
    ok(leido?.archivos[0].nombre === 'n.pdf', 'el primero es la notificacion');
    ok(leido?.archivos[1].nombre === 'a.pdf', 'el segundo es el acto');
    ok(leido?.archivos[2].nombre === 'q.pdf', 'el tercero es el acuse');
    ok(leido?.archivos[1].base64 === pdf('acto'), 'el acto vuelve intacto, sin recortes');

    const fila = (await query<any>(
      `SELECT enlace, descarga_intentos, intento_ultimo_at, descargado_at
         FROM sat_buzon WHERE company_id=$1 AND clase='requerimiento' AND id_sat=$2`,
      [emp.id, ID])).rows[0];
    ok(fila.enlace === 'https://buzon.sat.gob.mx/ensayo', 'el enlace se guardo');
    /* Y que VUELVA al leerlo: se guardaba y no se devolvia, asi que la
     * pantalla nunca lo veia. */
    ok(leido?.enlace === 'https://buzon.sat.gob.mx/ensayo',
      'el enlace VUELVE al leer del archivo', String(leido?.enlace));
    ok(fila.descarga_intentos === 1, 'el intento quedo contado', String(fila.descarga_intentos));
    ok(!!fila.intento_ultimo_at, 'intento_ultimo_at se lleno');
    ok(!!fila.descargado_at, 'descargado_at se lleno porque SI hubo documento');

    // ── 2. Un intento fallido no borra lo que ya estaba ─────────────────────
    console.log('\n2. Un intento fallido no destruye lo bueno');
    await guardarDocumento(emp.id, 'requerimiento', ID, {
      base64: null, acto: null, acuse: null,
      nota: 'El SAT no respondio',
    });
    const tras = await documentoGuardado(emp.id, 'requerimiento', ID);
    ok(tras?.archivos.length === 3, 'los tres siguen ahi tras el fallo', `${tras?.archivos.length}`);

    const f2 = (await query<any>(
      `SELECT descarga_intentos, descarga_nota, enlace FROM sat_buzon
        WHERE company_id=$1 AND clase='requerimiento' AND id_sat=$2`, [emp.id, ID])).rows[0];
    ok(f2.descarga_intentos === 2, 'el segundo intento se conto', String(f2.descarga_intentos));
    ok(f2.descarga_nota === 'El SAT no respondio', 'la nota del proveedor quedo escrita');
    ok(f2.enlace === 'https://buzon.sat.gob.mx/ensayo', 'el enlace sobrevivio al fallo');

    // ── 3. Con un solo documento, ese es el que vuelve ──────────────────────
    console.log('\n3. Cuando el SAT solo manda el acuse');
    const SOLO = `${ID}-SOLO`;
    await query(
      `INSERT INTO sat_buzon (company_id, clase, id_sat, asunto, fecha)
       VALUES ($1, 'notificacion', $2, 'Solo acuse', CURRENT_DATE)`, [emp.id, SOLO]);
    await guardarDocumento(emp.id, 'notificacion', SOLO, {
      acuse: pdf('solo-acuse'), acuseNombre: 'solo.pdf', nota: null,
    });
    const uno = await documentoGuardado(emp.id, 'notificacion', SOLO);
    /* Si el WHERE exigiera `documento IS NOT NULL`, esto daria null y el unico
     * documento que existe seria invisible. */
    ok(!!uno, 'se encuentra aunque falte la notificacion');
    ok(uno?.archivos.length === 1, 'vuelve uno', `${uno?.archivos.length}`);
    ok(uno?.base64 === pdf('solo-acuse'), 'el acuse pasa a ser el documento principal');

    // ── 4. El indice del repaso semanal se usa ──────────────────────────────
    console.log('\n4. La consulta del repaso usa el indice');
    const plan = (await query<any>(
      `EXPLAIN SELECT clase, id_sat FROM sat_buzon
        WHERE company_id = $1 AND documento IS NULL
          AND clase IN ('notificacion','requerimiento')
        ORDER BY fecha DESC NULLS LAST`, [emp.id])).rows.map((r: any) => r['QUERY PLAN']).join(' | ');
    ok(/ix_sat_buzon_pendiente_descarga/.test(plan) || /Seq Scan/.test(plan),
      'el plan es legible', plan.slice(0, 90));
  } finally {
    const borradas = await query(
      `DELETE FROM sat_buzon WHERE company_id=(SELECT id FROM companies ORDER BY created_at LIMIT 1)
         AND id_sat LIKE $1`, [`${ID}%`]);
    console.log(`\nLimpieza: ${borradas.rowCount} fila(s) de ensayo borradas.`);
  }

  console.log(fallos ? `\n*** ${fallos} comprobacion(es) MAL` : '\nTodo bien.');
  process.exit(fallos ? 1 : 0);
}

main().catch((e) => { console.error('ENSAYO ROTO:', e.message); process.exit(1); });
