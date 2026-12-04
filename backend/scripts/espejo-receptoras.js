/**
 * espejo-receptoras — contabiliza en la EMPRESA RECEPTORA los CFDI que ya se
 * timbraron (barrido de lo viejo).
 *
 * ── POR QUÉ EXISTE ──
 * Desde el 2026-12-04, al timbrar en NEXO se genera también la póliza del otro
 * lado cuando el receptor es otra empresa del ecosistema (`espejoEnReceptora`
 * en `pac.service`). Lo timbrado ANTES de ese cambio no tiene espejo: el XML
 * está en la bóveda del emisor, pero del lado de la receptora no hay nada hasta
 * que la descarga del SAT lo traiga y alguien lo contabilice a mano.
 *
 * Este barrido lo empareja: busca los emitidos cuyo RFC receptor es una empresa
 * activa del sistema, mete el XML a SU bóveda como `recibidos` y le genera su
 * póliza —compra/gasto con IVA acreditable y proveedor (tipo I) o pago
 * (complemento P)—, pasando por el motor de codificación por RFC de ESA empresa.
 *
 * ── ENSAYO POR OMISIÓN ──
 * Sin `--aplicar` NO escribe nada: sólo lista lo que haría. Esto crea pólizas en
 * la contabilidad de otra empresa, así que primero se mira y luego se aplica.
 *
 * Es idempotente: el indexado omite el UUID que ya está en la bóveda y el motor
 * no re-contabiliza un comprobante que ya tiene póliza. Correrlo dos veces no
 * duplica.
 *
 * USO (Web Shell de Render, desde ~/project/src/backend):
 *   node scripts/espejo-receptoras.js                      (ensayo, todas)
 *   node scripts/espejo-receptoras.js --aplicar            (genera)
 *   node scripts/espejo-receptoras.js GHC1707275Y0         (sólo lo que emitió ese RFC)
 *   node scripts/espejo-receptoras.js --desde 2026-01-01   (acota el periodo)
 */

const path = require('path');
const { Pool } = require('pg');

const dist = (...p) => path.join(__dirname, '..', 'dist', ...p);
let polizaDeCfdi, indexarCfdi, polizas;
try {
  ({ polizaDeCfdi } = require(dist('modules', 'accounting', 'cfdi-contabilizado')));
  ({ indexarCfdi } = require(dist('modules', 'sat-descarga', 'descarga.service')));
  polizas = require(dist('modules', 'accounting', 'polizas.service'));
} catch (e) {
  console.error('\nNo encontré dist/: compila primero (npm run build) y vuelve a correrlo.');
  console.error(`(${e.message})\n`);
  process.exit(1);
}

const args = process.argv.slice(2);
const APLICAR = args.includes('--aplicar');
const iDesde = args.indexOf('--desde');
const DESDE = iDesde >= 0 && args[iDesde + 1] ? args[iDesde + 1] : '2000-01-01';
// El RFC del emisor es el único argumento suelto: ni bandera ni valor de --desde.
const RFC = args.find((a, i) => !a.startsWith('--') && i !== iDesde + 1) || null;

let hechas = 0, pendientes = 0, errores = 0;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL && process.env.DATABASE_URL.includes('localhost')
    ? false
    : { rejectUnauthorized: false },
});

const mx = (n) => Number(n || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Los emitidos que le faltan a su receptora.
 *
 * «Ya tiene póliza» se pregunta con `polizaDeCfdi`, la MISMA regla del motor,
 * pero acotada a la empresa RECEPTORA (`e.company_id = cr.id`): el CFDI sí tiene
 * póliza del lado del emisor, y ésa no cuenta aquí.
 *
 * Se omiten el público en general (XAXX), el extranjero (XEXX) y la empresa que
 * se factura a sí misma.
 */
const SQL = `
  SELECT c.uuid,
         c.tipo_comprobante                                  AS tipo,
         TO_CHAR(c.fecha_emision, 'YYYY-MM-DD')              AS fecha,
         c.total::float                                      AS total,
         COALESCE(NULLIF(CONCAT_WS('-', c.serie, c.folio), ''), LEFT(c.uuid, 8)) AS factura,
         ce.rfc           AS emisor_rfc,
         ce.business_name AS emisor_nombre,
         cr.id            AS receptora_id,
         cr.rfc           AS receptora_rfc,
         cr.business_name AS receptora_nombre
    FROM cfdi_recibidos c
    JOIN companies ce ON ce.id = c.company_id
    JOIN companies cr ON UPPER(cr.rfc) = UPPER(c.rfc_receptor)
                     AND cr.is_active = true AND cr.deleted_at IS NULL
   WHERE c.direccion = 'emitidos'
     AND c.xml IS NOT NULL
     AND c.tipo_comprobante IN ('I', 'P')
     AND (c.estado_sat IS NULL OR c.estado_sat <> 'Cancelado')
     AND cr.id <> c.company_id
     AND UPPER(c.rfc_receptor) NOT IN ('XAXX010101000', 'XEXX010101000')
     AND c.fecha_emision::date >= $1
     AND ($2::text IS NULL OR UPPER(ce.rfc) = UPPER($2))
     AND NOT EXISTS (SELECT 1 FROM journal_entries e
                      WHERE e.company_id = cr.id
                        AND ${polizaDeCfdi('e', '= c.uuid')})
   -- Dentro del mismo día, primero la FACTURA y luego el complemento: el pago
   -- necesita que su factura ya esté contabilizada del lado de la receptora.
   ORDER BY ce.rfc, c.fecha_emision, (c.tipo_comprobante = 'P'), c.uuid`;

(async () => {
  try {
    const r = await pool.query(SQL, [DESDE, RFC]);
    const filas = r.rows;

    console.log(`\nESPEJO EN LA RECEPTORA — ${APLICAR ? 'APLICANDO' : 'ensayo (no escribe nada)'}`);
    console.log(`Desde ${DESDE}${RFC ? ` · emisor ${RFC}` : ''}`);

    if (!filas.length) {
      console.log('\nNo hay nada que emparejar: todo lo emitido a empresas de la casa ya está contabilizado de los dos lados.\n');
      return;
    }

    let emisorActual = '';
    for (const f of filas) {
      if (f.emisor_rfc !== emisorActual) {
        emisorActual = f.emisor_rfc;
        console.log(`\n${f.emisor_rfc} — ${f.emisor_nombre || ''}`);
      }
      const etiqueta = `  ${f.fecha}  ${String(f.factura).padEnd(16)} ${String(f.tipo).padEnd(2)}` +
        ` ${mx(f.total).padStart(14)}  →  ${f.receptora_rfc} ${(f.receptora_nombre || '').slice(0, 28)}`;

      if (!APLICAR) { console.log(etiqueta); continue; }

      try {
        // 1) Bóveda de la receptora. Se mira si ya tiene el XML, no sólo si conoce
        //    el UUID: la descarga del SAT pudo dejarlo como METADATO (sin XML, y sin
        //    conceptos no hay nada que contabilizar). En ese caso se rellena sobre ESA
        //    fila reusando su rfc_propietario, para que el ON CONFLICT le pegue.
        const ya = await pool.query(
          `SELECT rfc_propietario, (xml IS NOT NULL) AS tiene_xml
             FROM cfdi_recibidos WHERE company_id=$1 AND UPPER(uuid)=UPPER($2)
            ORDER BY (xml IS NOT NULL) DESC LIMIT 1`,
          [f.receptora_id, f.uuid]);
        const fila = ya.rows[0];
        if (!fila || !fila.tiene_xml) {
          const x = await pool.query(
            `SELECT xml FROM cfdi_recibidos WHERE UPPER(uuid)=UPPER($1) AND xml IS NOT NULL LIMIT 1`,
            [f.uuid]);
          if (!x.rowCount) { console.log(`${etiqueta}  · SIN XML, se omite`); continue; }
          await indexarCfdi(f.receptora_id, (fila && fila.rfc_propietario) || f.receptora_rfc,
            'recibidos', x.rows[0].xml);
        }

        // 2) Su póliza, SÓLO de este comprobante (no barre el mes de la otra empresa).
        const [anio, mes] = f.fecha.split('-').map(Number);
        const res = f.tipo === 'I'
          ? await polizas.generarComprasDelMes(f.receptora_id, anio, mes, undefined, f.uuid)
          : await polizas.generarCobrosPagosDelMes(f.receptora_id, anio, mes, undefined, f.uuid, 'pagos');

        if (res && res.creadas) { console.log(`${etiqueta}  · póliza creada`); hechas++; }
        else {
          const motivo = (res && res.omitidas && res.omitidas[0] && res.omitidas[0].motivo) || 'sin póliza';
          console.log(`${etiqueta}  · PENDIENTE: ${motivo}`);
          pendientes++;
        }
      } catch (e) {
        console.log(`${etiqueta}  · ERROR: ${e.message}`);
        errores++;
      }
    }

    if (!APLICAR) {
      console.log(`\n${filas.length} comprobante(s) por emparejar.`);
      console.log('Esto NO escribió nada. Para generarlas: node scripts/espejo-receptoras.js --aplicar\n');
    } else {
      console.log(`\nListo: ${hechas} póliza(s) creada(s), ${pendientes} pendiente(s), ${errores} con error.`);
      console.log('Las pendientes suelen ser por falta de cuenta asignada en la receptora:');
      console.log('quedan en su bandeja de Asignación de cuentas → Compras.\n');
    }
  } catch (err) {
    console.error('\nFalló el barrido:', err.message, '\n');
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
})();
