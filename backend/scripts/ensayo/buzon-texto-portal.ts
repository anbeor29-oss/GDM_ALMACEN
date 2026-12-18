/**
 * ENSAYO del texto pegado del portal, contra Postgres DE VERDAD.
 *
 * Aquí hay tres cosas que sólo la base sabe y que ningún mock enseña
 * (ERRORES #136):
 *
 *   · si el CHECK de `texto_origen` acepta de verdad el valor 'portal' —la
 *     migración lo amplía, y si no se corriera, el INSERT reventaría en
 *     producción con un error de restricción que nadie vio en pruebas;
 *   · si `texto_por` respeta la llave foránea a `users`;
 *   · si el texto vuelve ENTERO, con sus acentos, saltos de línea y tablas.
 *     Un comunicado del SAT trae «$15,310.00» y «Diferencia», y una base con
 *     la codificación mal puesta los devuelve rotos.
 *
 * Corre con: npx ts-node scripts/ensayo/buzon-texto-portal.ts
 */
import * as dotenv from 'dotenv'; import * as path from 'path';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
import { query } from '../../src/config/database';
import { guardarTextoDePortal } from '../../src/modules/satgo/buzon-archivo.service';

let fallos = 0;
function ok(cond: boolean, que: string) {
  console.log(`  ${cond ? 'OK  ' : 'FALLA'} ${que}`);
  if (!cond) fallos++;
}

const ID_SAT = 'ENSAYO-PORTAL-0001';

/* Un comunicado como los de verdad: acentos, comillas españolas, saltos de
   línea y una tabla con importes. Si algo de esto se rompe al ir y volver, el
   documento guardado no sirve como respaldo. */
const TEXTO = `Te invitamos a cumplir con la presentación de tus declaraciones

Estimado contribuyente:

De la información que obra en poder de esta autoridad se detectaron
diferencias en el Impuesto al Valor Agregado:

Periodo        Declarado      Determinado     Diferencia
Abril 2026     $ 12,450.00    $ 27,760.00     $ 15,310.00
Julio 2026     $  8,900.00    $ 82,069.00     $ 73,169.00

Total de diferencias: $ 88,479.00

Lo anterior con fundamento en los artículos 33, fracción I, inciso a) y
63 del Código Fiscal de la Federación.`;

async function main() {
  const emp = (await query<any>(
    'SELECT id, rfc FROM companies WHERE deleted_at IS NULL ORDER BY created_at LIMIT 1')).rows[0];
  if (!emp) { console.log('No hay empresas en la base local.'); process.exit(1); }

  const usr = (await query<any>(
    'SELECT id FROM users WHERE company_id = $1 LIMIT 1', [emp.id])).rows[0];
  console.log(`Empresa: ${emp.rfc} | usuario de prueba: ${usr ? 'si' : 'no hay'}\n`);

  try {
    await query(
      `INSERT INTO sat_buzon (company_id, clase, id_sat, asunto, fecha,
                              visto_primera, visto_ultima)
       VALUES ($1,'comunicado',$2,'Comunicado de ensayo', CURRENT_DATE, NOW(), NOW())
       ON CONFLICT DO NOTHING`, [emp.id, ID_SAT]);

    // ── 1. El CHECK ampliado acepta 'portal' ──────────────────────────────
    console.log("1. El CHECK de texto_origen acepta 'portal'");
    const g = await guardarTextoDePortal(emp.id, 'comunicado', ID_SAT, TEXTO, usr?.id || null);
    ok(g.guardado === true, `se guarda (${g.motivo || 'sin motivo de fallo'})`);
    ok(g.caracteres === TEXTO.trim().length, `cuenta los caracteres (${g.caracteres})`);

    const f = (await query<any>(
      `SELECT texto, texto_origen, texto_at, texto_por FROM sat_buzon
        WHERE company_id=$1 AND clase='comunicado' AND id_sat=$2`, [emp.id, ID_SAT])).rows[0];
    ok(f?.texto_origen === 'portal', "texto_origen quedo en 'portal' (la migracion corrio)");
    ok(!!f?.texto_at, 'se anoto CUANDO se pego');
    if (usr) ok(String(f?.texto_por) === String(usr.id), 'se anoto QUIEN lo pego (FK a users)');

    // ── 2. El texto vuelve ENTERO ─────────────────────────────────────────
    console.log('\n2. El comunicado vuelve intacto');
    ok(f?.texto === TEXTO.trim(), 'el texto es identico al que se pego');
    ok(String(f?.texto).includes('presentación'), 'los acentos sobreviven');
    ok(String(f?.texto).includes('$ 73,169.00'), 'los importes de la tabla sobreviven');
    ok(String(f?.texto).split('\n').length > 10, 'los saltos de linea sobreviven');

    // ── 3. Un texto vacio NO se guarda ────────────────────────────────────
    //
    // Guardarlo dejaria el registro afirmando que hay cuerpo -con fecha y firma
    // de quien lo puso- cuando no hay nada. Peor que el hueco honesto.
    console.log('\n3. Un texto vacio no deja una firma en falso');
    const v = await guardarTextoDePortal(emp.id, 'comunicado', ID_SAT, '   \n  ', usr?.id);
    ok(v.guardado === false, 'no se guarda');
    const sigue = (await query<any>(
      `SELECT texto FROM sat_buzon WHERE company_id=$1 AND id_sat=$2`, [emp.id, ID_SAT])).rows[0];
    ok(sigue?.texto === TEXTO.trim(), 'y NO pisa lo que ya estaba guardado');

    // ── 4. Un mensaje que no existe se dice, no se traga ──────────────────
    console.log('\n4. Un mensaje inexistente avisa en vez de callar');
    const no = await guardarTextoDePortal(emp.id, 'comunicado', 'NO-EXISTE-XYZ', 'hola');
    ok(no.guardado === false, 'no dice que guardo');
    ok(/no está en el archivo/i.test(no.motivo || ''), `y explica por que: «${no.motivo}»`);

    // ── 5. Se puede corregir un pegado incompleto ─────────────────────────
    console.log('\n5. Un pegado corto se puede corregir volviendo a pegar');
    const r2 = await guardarTextoDePortal(emp.id, 'comunicado', ID_SAT, TEXTO + '\n\nAtentamente.', usr?.id);
    ok(r2.guardado === true, 'el segundo pegado entra');
    const f2 = (await query<any>(
      `SELECT texto FROM sat_buzon WHERE company_id=$1 AND id_sat=$2`, [emp.id, ID_SAT])).rows[0];
    ok(String(f2?.texto).endsWith('Atentamente.'), 'y reemplaza al anterior');
  } finally {
    const d = await query('DELETE FROM sat_buzon WHERE id_sat = $1', [ID_SAT]);
    console.log(`\nLimpieza: ${d.rowCount} fila(s) borrada(s).`);
  }

  console.log(fallos ? `\n${fallos} COMPROBACIONES FALLARON` : '\nTodo bien.');
  process.exit(fallos ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
