/**
 * iva-atorado — encuentra el IVA que se quedó donde no debe por una póliza
 * MIGRADA, y dice qué meses hay que rehacer.
 *
 * ── POR QUÉ EXISTE ──
 * El cobro de una venta decidía si reclasificar el IVA (209 → 208) mirando el
 * MÉTODO DE PAGO del comprobante: PPD sí, PUE no. Ese razonamiento sólo vale si
 * la venta la asentó NEXO. Una venta traída de un respaldo la asentó el sistema
 * anterior, y los hay que abonan el IVA a 209 aunque la factura sea PUE: ahí el
 * cobro no tocaba nada y el IVA se quedaba en «trasladado NO cobrado» para
 * siempre. La póliza CUADRA IGUAL, así que no hay candado que lo cace; se nota
 * sólo en la declaración, corta. (ERRORES_Y_SOLUCIONES #52.)
 *
 * El mismo descuido, al revés, del lado compras: el pago reclasificaba 119 → 118
 * SIEMPRE, así que una compra migrada que ya venía cargada a 118 lo duplicaba y
 * dejaba el 119 en negativo.
 *
 * El arreglo evita que vuelva a pasar. NO corrige lo ya contabilizado: para eso
 * hay que descontabilizar y volver a contabilizar esos cobros/pagos, y este
 * script dice exactamente cuáles y de qué meses.
 *
 * ── NO TOCA NADA ──
 * Sólo lee y lista. Qué hacer con cada caso es decisión fiscal, no técnica.
 *
 * USO (Web Shell de Render, desde ~/project/src/backend):
 *   node scripts/iva-atorado.js                    (todas las empresas)
 *   node scripts/iva-atorado.js LOGJ9010071V0      (una)
 */

const path = require('path');
const { Pool } = require('pg');

/* «¿Qué pólizas son de este CFDI?» se define UNA vez, en el motor. Copiarla aquí
 * fue justo lo que hizo fallar la primera versión de este script. */
let polizaDeCfdi;
try {
  ({ polizaDeCfdi } = require(
    path.join(__dirname, '..', 'dist', 'modules', 'accounting', 'cfdi-contabilizado')));
} catch (e) {
  console.error('\nNo encontré dist/: compila primero (npm run build) y vuelve a correrlo.\n');
  process.exit(1);
}

const RFC = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : null;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL && process.env.DATABASE_URL.includes('localhost')
    ? false
    : { rejectUnauthorized: false },
});

const mx = (n) => Number(n).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * El saldo que las pólizas de CADA CFDI dejaron en las cuentas de un rubro de IVA.
 *
 * Las pólizas del CFDI las decide `polizaDeCfdi`, la MISMA regla del motor —uuid
 * en `origen_uuid`, renglón etiquetado con `uuid_cfdi`, o el enlace
 * `journal_entry_cfdi` de los respaldos—, más la del cobro/pago (`COBROPUE:uuid`),
 * que lleva su propio origen.
 *
 * La cuenta se reconoce por el AGRUPADOR del Anexo 24 y, como red, por el código:
 * hay catálogos migrados a los que el respaldo no les trajo agrupador.
 */
const SQL = `
  SELECT TO_CHAR(c.fecha_emision,'YYYY-MM')              AS mes,
         COALESCE(NULLIF(CONCAT_WS('-', c.serie, c.folio), ''), LEFT(c.uuid, 8)) AS factura,
         c.uuid,
         COALESCE(c.metodo_pago, '')                     AS metodo,
         SUM(l.abono - l.cargo)::float                   AS saldo
    FROM cfdi_recibidos c
    JOIN journal_entries e
      ON e.company_id = c.company_id
     AND (${polizaDeCfdi('e', '= c.uuid')} OR e.origen_uuid = $4::text || c.uuid)
    JOIN journal_lines l       ON l.entry_id   = e.id
    JOIN accounting_accounts a ON a.id         = l.account_id
   WHERE c.company_id = $1
     AND c.direccion  = $2
     AND (COALESCE(a.codigo_agrupador,'') LIKE $3 OR a.codigo LIKE $3)
     AND EXISTS (SELECT 1 FROM journal_entries x
                  WHERE x.company_id = c.company_id AND x.origen_uuid = $4::text || c.uuid)
   GROUP BY 1, 2, 3, 4
   ORDER BY 1, 2`;

async function rubro(companyId, direccion, prefijo, marca, signo) {
  const r = await pool.query(SQL, [companyId, direccion, prefijo + '%', marca + ':']);
  return r.rows.filter((x) => signo * x.saldo > 0.02);
}

function tabla(filas, titulo, explicacion) {
  if (!filas.length) return 0;
  console.log(`\n  ${titulo}`);
  console.log(`  ${explicacion}`);
  console.log('  ' + 'mes'.padEnd(9) + 'factura'.padEnd(18) + 'método'.padEnd(9) + 'importe'.padStart(14));
  console.log('  ' + '─'.repeat(50));
  let total = 0;
  for (const f of filas) {
    total += Math.abs(f.saldo);
    console.log('  ' + String(f.mes).padEnd(9) + String(f.factura).padEnd(18)
      + String(f.metodo).padEnd(9) + mx(Math.abs(f.saldo)).padStart(14));
  }
  const meses = [...new Set(filas.map((f) => f.mes))].sort();
  console.log('  ' + '─'.repeat(50));
  console.log(`  ${filas.length} comprobante(s), $${mx(total)} en total.`);
  console.log(`  Meses a rehacer: ${meses.join(', ')}`);
  return filas.length;
}

(async () => {
  try {
    const emp = await pool.query(
      `SELECT id, rfc, business_name FROM companies
        WHERE ($1::text IS NULL OR rfc = $1) ORDER BY rfc`, [RFC]);
    if (!emp.rows.length) {
      console.error(`\nNo hay empresa${RFC ? ` con RFC ${RFC}` : 's'}.\n`);
      process.exit(1);
    }

    let hallazgos = 0;
    for (const e of emp.rows) {
      // VENTAS: el cobro ya se hizo y el IVA sigue ACREEDOR en 209.
      const ventas = await rubro(e.id, 'emitidos', '209', 'COBROPUE', +1);
      // COMPRAS: el pago movió 119 → 118 un IVA que la compra ya tenía en 118,
      // así que el 119 quedó DEUDOR (en negativo).
      const compras = await rubro(e.id, 'recibidos', '119', 'PAGOPUE', -1);
      if (!ventas.length && !compras.length) continue;

      console.log(`\n${e.rfc} — ${e.business_name || ''}`);
      hallazgos += tabla(ventas,
        'VENTAS — IVA ya cobrado que sigue en 209 (trasladado NO cobrado)',
        'El cobro no lo pasó a 208: la declaración sale corta por este importe.');
      hallazgos += tabla(compras,
        'COMPRAS — 119 en negativo (IVA por acreditar movido de más)',
        'El pago reclasificó un IVA que la compra ya había cargado a 118.');
    }

    if (!hallazgos) {
      console.log('\nNada atorado: todos los cobros y pagos dejaron el IVA donde va.\n');
    } else {
      console.log('\nQUÉ HACER: en Contabilidad → Pólizas, DESCONTABILIZA y vuelve a');
      console.log('contabilizar los COBROS (y pagos) de esos meses. Con el arreglo ya');
      console.log('desplegado, al re-generarse sí mueven el IVA. Este script no cambia nada.\n');
    }
  } catch (err) {
    console.error('\nFalló la consulta:', err.message, '\n');
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
})();
