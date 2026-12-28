/**
 * claves-nomina-afectadas — qué recibos TIMBRADOS salieron con una clave vieja.
 *
 * QUÉ PASÓ
 * Hasta el 28/12/2026 el motor de nómina mandaba al CFDI claves propias que en el
 * c_TipoPercepcion del SAT significan otra cosa (ERRORES #211): los vales de
 * despensa salían como «becas» (015), las comisiones como «asimilados» (046), el
 * crédito INFONAVIT como «otros» (004)… La migración 2026-12-31a tradujo todo lo
 * que todavía se podía tocar. Lo TIMBRADO no: el XML sellado es el que tiene el SAT.
 *
 * QUÉ HACE
 * Sólo LEE. Lista, por empresa y periodo, los recibos timbrados por NEXO que
 * traen alguna de esas claves, para decidir con el contador si alguno se cancela
 * y se vuelve a timbrar. No cambia nada.
 *
 * Una clave sola no dice si está mal: la 029 era «subsidio por incapacidad» y hoy es,
 * bien puesta, «vales de despensa». Por eso se busca la clave CON el nombre que llevaba.
 *
 * También lista las cuentas de la póliza que pudieron quedar en el concepto equivocado:
 * el botón que las asigna desde el respaldo siguió unas horas con las claves viejas
 * (ERRORES #215).
 *
 * Y empieza por decir cuánto tradujo aquella migración, que sí movió lo guardado. Un dato
 * lo perdió: los bonos y los «otros ingresos» eran dos conceptos y hoy son uno, la 038; a
 * quien tenía una cuenta para cada uno le quedó la de otros ingresos.
 *
 * Ojo al leer: la clave que se ve es la que quedó en el SAT, y el significado
 * que se pensó es el de la columna «se quiso decir».
 *
 * USO (shell de Render, que abre ya dentro de backend/):
 *   node scripts/claves-nomina-afectadas.js
 */

const path = require('path');
const { Pool } = require('pg');

/* Cómo se llamaba cada clave vieja y cuál le toca lo dice el código, que es quien las
 * traduce al leer: copiarlo aquí es como se desfasan. */
let NOMBRE_ANTES, REMAPEO;
try {
  ({ NOMBRE_ANTES_2026_12: NOMBRE_ANTES, REMAPEO_PERCEPCION_2026_12: REMAPEO } = require(
    path.join(__dirname, '..', 'dist', 'modules', 'nomina', 'claves-sat')));
} catch (e) {
  console.error('\nNo encontré dist/: compila primero (npm run build) y vuelve a correrlo.\n');
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: /render\.com|amazonaws|neon\.tech/.test(process.env.DATABASE_URL || '')
    ? { rejectUnauthorized: false } : undefined,
});

/* Las palabras con que el botón «desde el respaldo» encontraba cada cuenta, y la clave
 * en la que la dejaba, que ya era de otro concepto. */
const CUENTA_CRUZADA = [
  ['012', 'GRATIFICAC|BONO|INCENTIVO', 'bonos', '038', 'seguro de gastos médicos mayores'],
  ['015', 'DESPENSA|VALE', 'vales de despensa', '029', 'becas'],
  ['039', 'OTRAS PERCEP|OTROS INGRESOS GRAVAD', 'otros ingresos', '038', 'jubilaciones'],
  ['046', 'COMISION', 'comisiones', '028', 'asimilados a salarios'],
];

(async () => {
  const { rows } = await pool.query(
    `SELECT c.business_name AS empresa, c.rfc,
            p.tipo || ' ' || p.anio || '-' || p.numero || COALESCE(' ' || p.concepto, '') AS periodo,
            TO_CHAR(r.timbrado_at, 'DD/MM/YYYY') AS timbrado,
            r.num_empleado, r.nombre, r.uuid, e->>'clave' AS clave, e->>'concepto' AS concepto,
            (e->>'importe')::numeric AS importe
       FROM nomina_recibos r
       JOIN companies c ON c.id = r.company_id
       LEFT JOIN nomina_periodos p ON p.id = r.periodo_id
      CROSS JOIN LATERAL jsonb_array_elements(r.percepciones) e
      WHERE r.origen = 'NEXO' AND r.uuid IS NOT NULL
        AND TRIM(e->>'concepto') = $1::jsonb ->> (e->>'clave')
      ORDER BY c.business_name, r.timbrado_at, r.num_empleado`,
    [JSON.stringify(NOMBRE_ANTES)]
  );
  const infonavit = await pool.query(
    `SELECT c.business_name AS empresa, COUNT(DISTINCT r.id) AS recibos
       FROM nomina_recibos r
       JOIN companies c ON c.id = r.company_id
      CROSS JOIN LATERAL jsonb_array_elements(r.deducciones) e
      WHERE r.origen = 'NEXO' AND r.uuid IS NOT NULL
        AND e->>'clave' = '004' AND e->>'concepto' = 'Crédito INFONAVIT'
      GROUP BY c.business_name ORDER BY 1`
  );
  const cuentas = [];
  for (const [clave, palabras, era, debe, hoyEs] of CUENTA_CRUZADA) {
    const r = await pool.query(
      `SELECT c.business_name AS empresa, a.codigo, a.nombre
         FROM nomina_concepto_cuenta n
         JOIN companies c ON c.id = n.company_id
         JOIN accounting_accounts a ON a.company_id = n.company_id AND a.codigo = n.cuenta_codigo
        WHERE n.grupo = 'PERCEPCION' AND n.clave = $1 AND UPPER(a.nombre) ~ $2
        ORDER BY 1`, [clave, palabras]);
    for (const x of r.rows) cuentas.push({ ...x, clave, era, debe, hoyEs });
  }

  const juntas = await pool.query(
    `SELECT c.business_name AS empresa,
            'su cuenta es la ' || n.cuenta_codigo || COALESCE(' «' || a.nombre || '»', '') AS que
       FROM nomina_concepto_cuenta n
       JOIN companies c ON c.id = n.company_id
       LEFT JOIN accounting_accounts a ON a.company_id = n.company_id AND a.codigo = n.cuenta_codigo
      WHERE n.grupo = 'PERCEPCION' AND n.clave = '038'
      UNION ALL
     SELECT c.business_name, 'no paga impuesto sobre nómina en ' || t.estado
       FROM nomina_isn_tasas t
       JOIN companies c ON c.id = t.company_id
      WHERE '038' = ANY(t.excluye)
      ORDER BY 1, 2`);
  const { rows: [movida] } = await pool.query(
    `SELECT TO_CHAR(aplicado_at AT TIME ZONE 'America/Mexico_City', 'DD/MM/YYYY HH24:MI') AS cuando, nota
       FROM nomina_remapeos WHERE nombre = 'claves_sat_2026_12'`);

  if (movida) {
    const n = Object.fromEntries((movida.nota || '').split(' ').map((x) => x.split('=')));
    console.log(`LO GUARDADO se tradujo el ${movida.cuando}: ${n.captura} capturas sin cerrar, ` +
      `${n.cuentas} cuentas de concepto, ${n.isn} exclusiones del impuesto sobre nómina y ` +
      `${n.recibos_pendientes} recibos sin timbrar.\n`);
  }
  if (rows.length === 0 && infonavit.rows.length === 0) {
    console.log('Ningún recibo timbrado por NEXO trae una clave vieja.');
  }

  if (rows.length) {
    console.log(`PERCEPCIONES timbradas con clave vieja: ${rows.length} renglones\n`);
    console.log(['EMPRESA', 'RFC', 'PERIODO', 'TIMBRADO', 'EMPLEADO', 'UUID',
      'CLAVE EN EL SAT', 'SE QUISO DECIR', 'CLAVE CORRECTA', 'IMPORTE'].join(' | '));
    for (const x of rows) {
      console.log([x.empresa, x.rfc, x.periodo || '', x.timbrado || '', `${x.num_empleado} ${x.nombre}`,
        x.uuid, x.clave, x.concepto, REMAPEO[x.clave], Number(x.importe).toFixed(2)].join(' | '));
    }
  }
  if (infonavit.rows.length) {
    console.log('\nCRÉDITO INFONAVIT timbrado como 004 «Otros» (lo correcto es 009):');
    for (const x of infonavit.rows) console.log(`  ${x.empresa}: ${x.recibos} recibos`);
  }
  if (cuentas.length) {
    console.log('\nCUENTAS que quizá quedaron en otro concepto (Contabilidad → Asignación de cuentas → Nómina):');
    for (const x of cuentas) {
      console.log(`  ${x.empresa}: la ${x.codigo} «${x.nombre}» está en ${x.clave} (${x.hoyEs}); ` +
        `si es la de ${x.era}, va en ${x.debe}`);
    }
  }
  if (juntas.rows.length) {
    console.log('\nBONOS Y OTROS INGRESOS hoy son un solo concepto, la 038. Si eran distintos, revisa:');
    for (const x of juntas.rows) console.log(`  ${x.empresa}: ${x.que}`);
  }
  console.log('\nNada se cambió. Cancelar y volver a timbrar es decisión del contador.');
  await pool.end();
})().catch(async (e) => {
  console.error('No se pudo revisar:', e.message);
  await pool.end().catch(() => {});
  process.exit(1);
});
