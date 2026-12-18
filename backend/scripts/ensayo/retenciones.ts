/**
 * ENSAYO de las retenciones contra Postgres DE VERDAD.
 *
 * Las fixtures escritas a mano no prueban los tipos del driver (ERRORES #136).
 * Aquí hay tres cosas que sólo la base sabe:
 *
 *   · si `tipo_comprobante VARCHAR(2)` traga la 'R';
 *   · si `monto_retenido NUMERIC(18,2)` vuelve como número y no como texto
 *     —el driver de Postgres devuelve los NUMERIC como STRING por omisión, y
 *     un `reduce` que sume strings concatena en vez de sumar—;
 *   · si el ON CONFLICT no pisa un XML ya guardado.
 *
 * Corre con: npx ts-node scripts/ensayo/retenciones.ts
 */
import * as dotenv from 'dotenv'; import * as path from 'path';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
import { query } from '../../src/config/database';
import { guardarRetencion, retencionesGuardadas } from '../../src/modules/sat-descarga/retenciones-sat.service';
import { leerRetencion } from '../../src/modules/sat-descarga/retenciones-xml-sat';

let fallos = 0;
function ok(cond: boolean, que: string) {
  console.log(`  ${cond ? 'OK  ' : 'FALLA'} ${que}`);
  if (!cond) fallos++;
}

const UUID = 'EEEE1111-2222-3333-4444-ENSAYORETEN';
const RFC = 'AAA010101AAA';

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<retenciones:Retenciones xmlns:retenciones="http://www.sat.gob.mx/esquemas/retencionpago/2"
  Version="2.0" FolioInt="ENSAYO-1" FechaExp="2026-03-15T12:00:00" CveRetenc="14">
  <retenciones:Emisor RfcE="${RFC}" NomDenRazSocE="EMPRESA DE ENSAYO" RegimenFiscalE="601"/>
  <retenciones:Receptor NacionalidadR="Nacional">
    <retenciones:Nacional RfcR="BBB020202BBB" NomDenRazSocR="RETENIDO DE ENSAYO"/>
  </retenciones:Receptor>
  <retenciones:Periodo MesIni="1" MesFin="3" Ejerc="2026"/>
  <retenciones:Totales MontoTotOperacion="100000.00" MontoTotGrav="100000.00"
    MontoTotExent="0.00" MontoTotRet="10000.00">
    <retenciones:ImpRetenidos BaseRet="100000.00" ImpuestoRet="01" MontoRet="10000.00"/>
  </retenciones:Totales>
  <tfd:TimbreFiscalDigital xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital"
    UUID="${UUID}" FechaTimbrado="2026-03-15T12:05:00"/>
</retenciones:Retenciones>`;

async function main() {
  const emp = (await query<any>(
    'SELECT id, rfc FROM companies WHERE deleted_at IS NULL ORDER BY created_at LIMIT 1')).rows[0];
  if (!emp) { console.log('No hay empresas en la base local.'); process.exit(1); }
  console.log(`Empresa de ensayo: ${emp.rfc}\n`);

  try {
    // ── 1. La columna existe y traga lo que le mandamos ───────────────────
    console.log('1. La boveda acepta un comprobante de retenciones');
    const g = await guardarRetencion(emp.id, RFC, 'recibidos', XML);
    ok(g.guardada === true, 'se guarda');
    ok(g.uuid === UUID, 'devuelve el folio fiscal');

    const fila = (await query<any>(
      `SELECT tipo_comprobante, total, monto_retenido, rfc_emisor, fecha_emision
         FROM cfdi_recibidos WHERE company_id=$1 AND uuid=$2`, [emp.id, UUID])).rows[0];
    ok(!!fila, 'la fila esta en la base');
    ok(fila?.tipo_comprobante === 'R', "tipo_comprobante guardo la 'R' (VARCHAR(2) la traga)");
    ok(fila?.rfc_emisor === RFC, 'el emisor quedo bien');

    // ── 2. NUMERIC vuelve como STRING: la trampa del driver ───────────────
    //
    // node-postgres devuelve NUMERIC como string para no perder precisión. Un
    // `a + Number(x)` funciona; un `a + x` CONCATENA y el total sale como
    // "010000.00". Ningún mock enseña esto porque las fixtures traen números.
    console.log('\n2. El NUMERIC del driver no rompe las sumas');
    console.log(`     monto_retenido vuelve como: ${typeof fila?.monto_retenido} (${fila?.monto_retenido})`);
    ok(Number(fila?.monto_retenido) === 10000, 'el monto retenido vale 10000 al convertirlo');

    const r = await retencionesGuardadas(emp.id, { direccion: 'recibidos' });
    ok(typeof r.sumaRetenido === 'number', 'la suma es un NUMERO, no una cadena pegada');
    ok(r.sumaRetenido >= 10000, `la suma incluye la retencion (${r.sumaRetenido})`);
    ok(typeof r.sumaOperacion === 'number', 'la suma de operacion tambien es numero');

    // ── 3. El ON CONFLICT no pisa lo que ya estaba ────────────────────────
    console.log('\n3. Guardar dos veces no destruye el documento');
    const g2 = await guardarRetencion(emp.id, RFC, 'recibidos', XML);
    ok(g2.guardada === false, 'la segunda vez dice que ya estaba');
    const sigue = (await query<any>(
      'SELECT xml FROM cfdi_recibidos WHERE company_id=$1 AND uuid=$2', [emp.id, UUID])).rows[0];
    ok(!!sigue?.xml && sigue.xml.includes('MontoTotRet'), 'el XML sigue entero');

    // ── 4. El filtro por fechas incluye el ULTIMO dia completo ────────────
    //
    // `fecha_emision` lleva hora. Un `<= hasta` dejaría fuera lo timbrado por
    // la tarde del último día, y faltaría un comprobante sin explicación.
    console.log('\n4. El ultimo dia del rango entra entero');
    const mismoDia = await retencionesGuardadas(emp.id, {
      direccion: 'recibidos', desde: '2026-03-15', hasta: '2026-03-15',
    });
    ok(mismoDia.filas.some((x: any) => String(x.uuid) === UUID),
       'un comprobante de las 12:00 entra al pedir ese mismo dia');

    const antes = await retencionesGuardadas(emp.id, {
      direccion: 'recibidos', desde: '2026-01-01', hasta: '2026-03-14',
    });
    ok(!antes.filas.some((x: any) => String(x.uuid) === UUID),
       'y NO entra si el rango acaba el dia anterior');

    // ── 5. Un XML que no es retencion no entra ────────────────────────────
    console.log('\n5. Lo que no es una retencion no se guarda como tal');
    const noEs = await guardarRetencion(emp.id, RFC, 'recibidos',
      '<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Total="1"/>');
    ok(noEs.guardada === false, 'un CFDI ordinario se rechaza');
    ok(/no es un comprobante de retenciones/i.test(noEs.motivo || ''), 'y dice por que');

    ok(leerRetencion(XML)!.montoTotalRetenido === 10000, 'el lector y la base coinciden');
  } finally {
    const d = await query('DELETE FROM cfdi_recibidos WHERE uuid = $1', [UUID]);
    console.log(`\nLimpieza: ${d.rowCount} fila(s) borrada(s).`);
  }

  console.log(fallos ? `\n${fallos} COMPROBACIONES FALLARON` : '\nTodo bien.');
  process.exit(fallos ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
