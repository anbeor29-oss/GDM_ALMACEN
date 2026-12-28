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
 * Ojo al leer: la clave que se ve es la que quedó en el SAT, y el significado
 * que se pensó es el de la columna «se quiso decir».
 *
 * USO (shell de Render, que abre ya dentro de backend/):
 *   node scripts/claves-nomina-afectadas.js
 */

const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: /render\.com|amazonaws|neon\.tech/.test(process.env.DATABASE_URL || '')
    ? { rejectUnauthorized: false } : undefined,
});

/* Lo que la clave VIEJA quería decir en NEXO, y su clave correcta en el SAT. */
const VIEJAS = {
  '012': ['Gratificaciones / bonos', '038'],
  '014': ['Cuotas sindicales pagadas por el patrón', '013'],
  '015': ['Vales de despensa', '029'],
  '028': ['Seguro de gastos médicos mayores', '012'],
  '029': ['Subsidio por incapacidad', '014'],
  '030': ['Becas', '015'],
  '035': ['Ayuda para artículos escolares', '034'],
  '036': ['Ayuda para anteojos', '035'],
  '037': ['Ayuda para transporte', '036'],
  '038': ['Ayuda para gastos de funeral', '037'],
  '039': ['Otros ingresos gravados', '038'],
  '040': ['Jubilaciones y pensiones', '039'],
  '046': ['Comisiones', '028'],
};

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
        AND e->>'clave' = ANY($1::text[])
      ORDER BY c.business_name, r.timbrado_at, r.num_empleado`,
    [Object.keys(VIEJAS)]
  );
  const infonavit = await pool.query(
    `SELECT c.business_name AS empresa, COUNT(DISTINCT r.id) AS recibos
       FROM nomina_recibos r
       JOIN companies c ON c.id = r.company_id
      CROSS JOIN LATERAL jsonb_array_elements(r.deducciones) e
      WHERE r.origen = 'NEXO' AND r.uuid IS NOT NULL
        AND e->>'clave' = '004' AND e->>'concepto' ILIKE '%INFONAVIT%'
      GROUP BY c.business_name ORDER BY 1`
  );

  if (rows.length === 0 && infonavit.rows.length === 0) {
    console.log('Ningún recibo timbrado por NEXO trae una clave vieja. No hay nada que revisar.');
    await pool.end();
    return;
  }

  if (rows.length) {
    console.log(`PERCEPCIONES timbradas con clave vieja: ${rows.length} renglones\n`);
    console.log(['EMPRESA', 'RFC', 'PERIODO', 'TIMBRADO', 'EMPLEADO', 'UUID',
      'CLAVE EN EL SAT', 'SE QUISO DECIR', 'CLAVE CORRECTA', 'IMPORTE'].join(' | '));
    for (const x of rows) {
      const [quiso, correcta] = VIEJAS[x.clave];
      console.log([x.empresa, x.rfc, x.periodo || '', x.timbrado || '', `${x.num_empleado} ${x.nombre}`,
        x.uuid, x.clave, quiso, correcta, Number(x.importe).toFixed(2)].join(' | '));
    }
  }
  if (infonavit.rows.length) {
    console.log('\nCRÉDITO INFONAVIT timbrado como 004 «Otros» (lo correcto es 009):');
    for (const x of infonavit.rows) console.log(`  ${x.empresa}: ${x.recibos} recibos`);
  }
  console.log('\nNada se cambió. Cancelar y volver a timbrar es decisión del contador.');
  await pool.end();
})().catch(async (e) => {
  console.error('No se pudo revisar:', e.message);
  await pool.end().catch(() => {});
  process.exit(1);
});
