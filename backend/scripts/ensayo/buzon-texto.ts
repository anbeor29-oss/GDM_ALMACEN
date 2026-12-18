/**
 * ENSAYO del buzón en TEXTO y de la alerta de requerimientos, contra Postgres
 * de verdad.
 *
 * Por qué hace falta (ERRORES #136): las pruebas con fixtures comprueban la
 * lógica, no el SQL. Columnas que no existen, un `$13` mal numerado o un
 * `c.name` que en esta base se llama `business_name` no los ve ningún mock: se
 * ven el día que el cron corre en producción y escribe nulls en silencio. Este
 * ensayo ya encontró uno de esos.
 *
 * Crea sus propias filas, las usa y las borra. No toca nada de nadie.
 */
import * as dotenv from 'dotenv'; import * as path from 'path';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
import * as fs from 'fs';
import { query } from '../../src/config/database';
import {
  guardarDocumento, documentoGuardado, fichaDeEntrada,
  requerimientosSinLeer, marcarLeido, purgarAntiguos, RETENCION_MESES,
} from '../../src/modules/satgo/buzon-archivo.service';
import { textoDeEncabezado } from '../../src/modules/satgo/buzon-texto.service';
import { comunicadosSinDocumento } from '../../src/modules/satgo/buzon-sync.service';

const ID = `ENSAYO-TXT-${Date.now()}`;
let fallos = 0;

function ok(bien: boolean, que: string, detalle = '') {
  console.log(`  ${bien ? 'OK  ' : '*** '} ${que}${detalle ? '  → ' + detalle : ''}`);
  if (!bien) fallos++;
}

/** El PDF inventado de las pruebas: el único con texto de verdad que hay aquí. */
const PDF_REAL = fs.readFileSync(
  path.resolve(__dirname, '../../src/modules/satgo/__fixtures__/requerimiento-ejemplo.pdf'),
).toString('base64');
const GUARDADO = `data:application/pdf;base64,${PDF_REAL}`;

async function main() {
  const emp = (await query<any>(
    'SELECT id, rfc, business_name FROM companies WHERE deleted_at IS NULL ORDER BY created_at LIMIT 1')).rows[0];
  if (!emp) { console.log('No hay empresas en la base local; nada que ensayar.'); return; }
  console.log(`Empresa de ensayo: ${emp.rfc}\n`);

  try {
    await query(
      `INSERT INTO sat_buzon (company_id, clase, id_sat, asunto, fecha, autoridad, folio, datos)
       VALUES ($1, 'requerimiento', $2, 'Requerimiento de ensayo', CURRENT_DATE,
               'ADMIN DESCONCENTRADA', 'RQ-ENSAYO', $3::jsonb)`,
      [emp.id, ID, JSON.stringify({ estatus: 'Notificado', fechaNotificacion: '2026-12-16' })]);

    // ── 1. El texto se saca del PDF y se guarda ────────────────────────────
    console.log('1. El texto del documento');
    const g = await guardarDocumento(emp.id, 'requerimiento', ID, {
      base64: GUARDADO, nombre: 'requerimiento.pdf',
    });
    ok(!!g.texto, 'guardarDocumento devuelve el texto que extrajo');
    ok(g.origen === 'pdf', 'el origen es «pdf»', String(g.origen));
    ok(!!g.texto && g.texto.includes('RQ-0001-2026'),
      'el texto trae el contenido del documento');

    const fila = (await query<any>(
      `SELECT texto, texto_origen, texto_at FROM sat_buzon
        WHERE company_id=$1 AND clase='requerimiento' AND id_sat=$2`, [emp.id, ID])).rows[0];
    ok(!!fila.texto, 'el texto quedó escrito en la base');
    ok(fila.texto_origen === 'pdf', 'texto_origen en la base es «pdf»', String(fila.texto_origen));
    ok(!!fila.texto_at, 'texto_at se llenó');

    // ── 2. Y vuelve al leerlo ──────────────────────────────────────────────
    console.log('\n2. Vuelve al leer del archivo');
    const leido = await documentoGuardado(emp.id, 'requerimiento', ID);
    ok(!!leido, 'la entrada se encuentra');
    ok(!!leido?.texto && leido.texto.includes('SERVICIO DE ADMINISTRACION'),
      'documentoGuardado devuelve el texto');
    ok(leido?.textoOrigen === 'pdf', 'y su origen');

    // ── 3. Un intento FALLIDO no borra el texto que ya se tenía ────────────
    console.log('\n3. Un reintento fallido no borra lo conseguido');
    await guardarDocumento(emp.id, 'requerimiento', ID, {
      base64: null, nota: 'El proveedor no pudo bajar el documento.',
    });
    const tras = await documentoGuardado(emp.id, 'requerimiento', ID);
    ok(!!tras?.texto && tras.texto.includes('RQ-0001-2026'),
      'el texto sigue ahí después del fallo');
    const cont = (await query<any>(
      `SELECT descarga_intentos, descarga_nota FROM sat_buzon
        WHERE company_id=$1 AND id_sat=$2`, [emp.id, ID])).rows[0];
    ok(cont.descarga_intentos === 2, 'el contador de intentos subió a 2', String(cont.descarga_intentos));
    ok(/no pudo bajar/.test(cont.descarga_nota || ''), 'la nota del proveedor quedó escrita');

    // ── 4. La ficha, para cuando no hay documento ──────────────────────────
    console.log('\n4. La ficha del encabezado');
    const ficha = await fichaDeEntrada(emp.id, 'requerimiento', ID);
    ok(!!ficha, 'fichaDeEntrada encuentra la entrada');
    ok(ficha?.asunto === 'Requerimiento de ensayo', 'trae el asunto');
    ok(!!ficha?.fecha && /^\d{4}-\d{2}-\d{2}$/.test(ficha.fecha),
      'la fecha sale en ISO, sin hora', String(ficha?.fecha));
    const txt = textoDeEncabezado(ficha!);
    ok(txt.includes('Estatus: Notificado'), 'el jsonb `datos` llega entero y se lee');
    ok(txt.includes('16/12/2026'), 'y las fechas salen en DD/MM/AAAA');

    // ── 5. LA ALERTA: el requerimiento aparece, con su empresa ─────────────
    console.log('\n5. La alerta de requerimientos');
    const alerta = await requerimientosSinLeer([emp.id]);
    const mio = alerta.find((x) => x.idSat === ID);
    ok(!!mio, 'el requerimiento sin leer aparece en la alerta');
    /* Esto es lo que el mock no veía: la columna se llama `business_name`. */
    ok(!!mio?.empresa, 'la alerta trae el NOMBRE de la empresa', String(mio?.empresa));
    ok(mio?.rfc === emp.rfc, 'y su RFC', String(mio?.rfc));
    ok(mio?.autoridad === 'ADMIN DESCONCENTRADA', 'y la autoridad');
    ok(mio?.folio === 'RQ-ENSAYO', 'y el folio');
    ok(!(mio as any)?.texto && !(mio as any)?.documento,
      'la alerta NO arrastra el documento ni el texto (es un aviso)');

    console.log('\n6. Al marcarlo leído sale de la alerta');
    await marcarLeido(emp.id, 'requerimiento', ID);
    const despues = await requerimientosSinLeer([emp.id]);
    ok(!despues.find((x) => x.idSat === ID), 'ya no aparece');

    console.log('\n7. Sin empresas no pregunta nada');
    ok((await requerimientosSinLeer([])).length === 0, 'devuelve vacío sin consultar');

    // ── 8. El plan usa el índice ───────────────────────────────────────────
    console.log('\n8. El plan de la alerta');
    const plan = (await query<any>(
      `EXPLAIN SELECT b.company_id FROM sat_buzon b
         JOIN companies c ON c.id = b.company_id
        WHERE b.company_id = ANY($1) AND b.clase='requerimiento'
          AND NOT b.leido AND c.deleted_at IS NULL`, [[emp.id]])).rows
      .map((r: any) => r['QUERY PLAN']).join('\n');
    console.log(plan.split('\n').map((l: string) => '      ' + l).join('\n'));

    // ── 9. Los COMUNICADOS entran en el repaso semanal ────────────────────
    //
    // Esto NO se puede probar con un mock, y se supo por un sabotaje que no
    // tumbo nada: la prueba de jest mira el TEXTO del SQL, asi que colarle un
    // «AND false» en el WHERE la deja pasar mientras devuelve cero filas
    // siempre. Aqui corre contra Postgres de verdad, que es el unico que sabe
    // si la consulta DEVUELVE el comunicado.
    //
    // La regla importa: mientras el repaso pidio
    // `clase IN ('notificacion','requerimiento')`, los comunicados nunca
    // bajaron su contenido, en silencio y durante semanas.
    console.log('\n9. El repaso semanal SI ve los comunicados');
    const IDC = ID + '-COM';
    await query(
      `INSERT INTO sat_buzon (company_id, clase, id_sat, asunto, fecha, leido, datos)
       VALUES ($1,'comunicado',$2,'Invitacion de ensayo', CURRENT_DATE, false, '{}'::jsonb)
       ON CONFLICT (company_id, clase, id_sat) DO NOTHING`, [emp.id, IDC]);

    const pend = await comunicadosSinDocumento(emp.id);
    ok(pend.includes(IDC), 'un comunicado sin documento SALE como pendiente');

    await guardarDocumento(emp.id, 'comunicado', IDC, {
      base64: GUARDADO, nombre: 'Comunicado.pdf', enlace: null, nota: null,
    });
    const pend2 = await comunicadosSinDocumento(emp.id);
    ok(!pend2.includes(IDC), 'y deja de salir en cuanto tiene documento');

    await query('DELETE FROM sat_buzon WHERE id_sat = $1', [IDC]);

    // -- 10. UN MENSAJE DE 2016 SOBREVIVE A LA PURGA ----------------------
    //
    // El caso exacto del usuario: el 17/12/2026 comparo su buzon del SAT
    // contra esta pantalla y le faltaban mensajes de 2016 y 2022. No era un
    // fallo: la purga los borraba a los dos anos, por decision nuestra.
    //
    // Esto NO lo puede probar un mock. La purga es una resta de fechas que
    // hace POSTGRES -`CURRENT_DATE - ($1 || ' months')::interval`-, con el
    // plazo viajando como TEXTO. Un mock comprueba que se le pasa '240'; solo
    // la base sabe si 240 meses alcanzan de verdad hasta 2016.
    console.log('\n10. Un mensaje de 2016 sobrevive a la purga');
    const IDV = ID + '-2016';
    await query(
      `INSERT INTO sat_buzon (company_id, clase, id_sat, asunto, fecha, leido, datos)
       VALUES ($1,'comunicado',$2,'Medios de contacto', DATE '2016-06-10', true, '{}'::jsonb)
       ON CONFLICT (company_id, clase, id_sat) DO NOTHING`, [emp.id, IDV]);

    await purgarAntiguos({ companyId: emp.id });
    const vivo2016 = await query(
      'SELECT 1 FROM sat_buzon WHERE company_id=$1 AND id_sat=$2', [emp.id, IDV]);
    ok(vivo2016.rowCount === 1,
       `un mensaje del 10/06/2016 sigue ahi tras purgar con ${RETENCION_MESES} meses`);

    // Y el reves: con el plazo viejo de dos anos, ese mismo mensaje DESAPARECE.
    // Si esta comprobacion dejara de fallar, la purga no estaria purgando nada
    // y la de arriba seria un falso verde.
    await purgarAntiguos({ companyId: emp.id, meses: 24 });
    const tras24 = await query(
      'SELECT 1 FROM sat_buzon WHERE company_id=$1 AND id_sat=$2', [emp.id, IDV]);
    ok(tras24.rowCount === 0,
       'y con el plazo viejo de 24 meses se habria borrado, como pasaba antes');

    await query('DELETE FROM sat_buzon WHERE id_sat = $1', [IDV]);
  } finally {
    const r = await query('DELETE FROM sat_buzon WHERE id_sat = $1', [ID]);
    console.log(`\nLimpieza: ${r.rowCount} fila(s) borrada(s).`);
  }

  console.log(fallos ? `\n${fallos} COMPROBACIONES FALLARON` : '\nTodo bien.');
  process.exit(fallos ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
