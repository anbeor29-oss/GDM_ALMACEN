/**
 * Ensayo del acreditamiento de CASETAS (LIF art. 20-A fr. V; RMF 2026 regla 9.1.8)
 * contra Postgres. Empresas, CFDI y vehiculos INVENTADOS; se borra todo al final.
 *
 * Correr:  PGOPTIONS="-c TimeZone=UTC" TS_NODE_TRANSPILE_ONLY=true npx ts-node scripts/ensayo/casetas.ts
 */
import * as path from 'path';
import * as dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
process.env.PGOPTIONS = '-c TimeZone=UTC';

import ExcelJS from 'exceljs';
import { query, closePool } from '../../src/config/database';
import { cedulaCasetas } from '../../src/modules/accounting/estimulo-casetas.service';
import { cedulaDiesel, asignar, setPerfil, perfilDe } from '../../src/modules/accounting/estimulo-diesel.service';
import { casetasExcel, casetasPdf } from '../../src/modules/accounting/estimulo-diesel-export';

let ok = 0;
const fallos: string[] = [];
function check(nombre: string, cond: boolean, detalle: any = '') {
  if (cond) { ok++; console.log(`   OK  ${nombre}`); }
  else { fallos.push(nombre); console.log(`  MAL  ${nombre}  ${typeof detalle === 'string' ? detalle : JSON.stringify(detalle)}`); }
}

const RFC_A = 'ECA010101AA1';   // inventados
const RFC_B = 'ECA010101BB2';
const U = (n: number) => `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`;
const peaje = (importe: string, clave = '95111602', desc = '') =>
  `<cfdi:Concepto ClaveProdServ="${clave}" Cantidad="1" ClaveUnidad="E48" Descripcion="PEAJE ENSAYO" ValorUnitario="${importe}" Importe="${importe}"${desc ? ` Descuento="${desc}"` : ''}/>`;
const diesel = `<cfdi:Concepto ClaveProdServ="15101505" Cantidad="10" ClaveUnidad="LTR" Descripcion="DIESEL" ValorUnitario="20" Importe="200"/>`;
const otro = `<cfdi:Concepto ClaveProdServ="90101501" Cantidad="1" ClaveUnidad="E48" Descripcion="COMIDA" ValorUnitario="80" Importe="80"/>`;

let A = ''; let B = '';
async function limpiar() {
  const ids = (await query<any>(`SELECT id FROM companies WHERE rfc = ANY($1)`, [[RFC_A, RFC_B]])).rows.map((r: any) => r.id);
  if (!ids.length) return;
  for (const t of ['fiscal_diesel_asignacion', 'fiscal_diesel_perfil', 'cfdi_recibidos', 'cp_vehiculos']) {
    await query(`DELETE FROM ${t} WHERE company_id = ANY($1)`, [ids]);
  }
  await query(`DELETE FROM companies WHERE id = ANY($1)`, [ids]);
}
async function cfdi(company: string, rfc: string, n: number, o: {
  fecha: string; forma?: string; metodo?: string; conceptos: string; tipo?: string; dir?: string; estado?: string; moneda?: string; subtotal?: string;
}) {
  const xml = o.tipo === 'P' ? o.conceptos
    : `<?xml version="1.0"?><cfdi:Comprobante Version="4.0" Fecha="${o.fecha}T08:00:00" FormaPago="${o.forma || ''}" MetodoPago="${o.metodo || ''}" Moneda="${o.moneda || 'MXN'}"><cfdi:Conceptos>${o.conceptos}</cfdi:Conceptos></cfdi:Comprobante>`;
  await query(
    `INSERT INTO cfdi_recibidos (company_id, rfc_propietario, uuid, direccion, tipo_comprobante, fecha_emision, rfc_emisor, nombre_emisor,
        rfc_receptor, subtotal, total, moneda, forma_pago, metodo_pago, estado_sat, xml)
     VALUES ($1,$2,$3,$4,$5,$6::timestamp,'TAG010101XX1','TELEPEAJE DE ENSAYO',$2,$7,$7,$8,$9,$10,$11,$12)`,
    [company, rfc, U(n), o.dir || 'recibidos', o.tipo || 'I', `${o.fecha} 08:00:00`, o.subtotal || '100', o.moneda || 'MXN',
      o.forma || null, o.metodo || null, o.estado || 'Vigente', xml]);
}

async function main() {
  await limpiar();
  A = (await query<any>(`INSERT INTO companies (rfc, business_name, fiscal_regime) VALUES ($1,'FLETES DE ENSAYO','601') RETURNING id`, [RFC_A])).rows[0].id;
  B = (await query<any>(`INSERT INTO companies (rfc, business_name, fiscal_regime) VALUES ($1,'OTRA DE ENSAYO','601') RETURNING id`, [RFC_B])).rows[0].id;

  await cfdi(A, RFC_A, 1, { fecha: '2026-04-03', forma: '04', metodo: 'PUE', conceptos: peaje('431.03') + otro });  // 215.52
  await cfdi(A, RFC_A, 2, { fecha: '2026-04-04', forma: '01', metodo: 'PUE', conceptos: peaje('100.00') });          // efectivo
  await cfdi(A, RFC_A, 3, { fecha: '2026-04-05', forma: '99', metodo: 'PPD', conceptos: peaje('500.00', '95111603', '100.00') }); // 200.00 con REP
  await cfdi(A, RFC_A, 4, { fecha: '2026-04-06', forma: '99', metodo: 'PPD', conceptos: peaje('80.00') });           // sin REP
  await cfdi(A, RFC_A, 5, { fecha: '2026-04-07', forma: '04', metodo: 'PUE', conceptos: peaje('50.00'), moneda: 'USD' });
  await cfdi(A, RFC_A, 6, { fecha: '2026-04-03', forma: '04', metodo: 'PUE', conceptos: peaje('999'), estado: 'Cancelado' });
  await cfdi(A, RFC_A, 7, { fecha: '2026-04-03', forma: '04', metodo: 'PUE', conceptos: peaje('999'), dir: 'emitidos', subtotal: '0' });
  await cfdi(A, RFC_A, 8, { fecha: '2027-02-01', forma: '04', metodo: 'PUE', conceptos: peaje('300.00') });
  await cfdi(A, RFC_A, 9, { fecha: '2026-04-03', forma: '04', metodo: 'PUE', conceptos: diesel });                    // diésel, no caseta
  await cfdi(B, RFC_B, 10, { fecha: '2026-04-03', forma: '04', metodo: 'PUE', conceptos: peaje('999') });
  await cfdi(A, RFC_A, 11, { fecha: '2026-05-02', tipo: 'P',
    conceptos: `<pago20:Pagos><pago20:Pago FormaDePagoP="03" Monto="464"><pago20:DoctoRelacionado IdDocumento="${U(3).toLowerCase()}"/></pago20:Pago></pago20:Pagos>` });
  await query(`INSERT INTO cp_vehiculos (company_id, alias, perm_sct, num_permiso_sct, config_vehicular, peso_bruto_vehicular, placa_vm, anio_modelo_vm, activo)
     VALUES ($1,'T-01','TPAF01','PERM-ENSAYO-1','C2',14.5,'ENS0001',2022,true), ($1,'T-02','TPAF01','PERM-ENSAYO-2','C3',22,'ENS0002',2020,false)`, [A]);

  let d = await cedulaCasetas(A, 2026);
  const r = (n: number) => d.renglones.find((x) => x.uuid === U(n));
  check('detecta 5 renglones de peaje (ni cancelado, ni emitido, ni 2027, ni diésel, ni otra empresa, ni la comida)', d.renglones.length === 5, d.renglones.map((x) => x.uuid.slice(-2)));
  check('sin decir si es transporte exclusivo: todo en Revisar y aviso', d.total.procede === 0 && r(1)?.estado === 'REVISAR' && d.avisos.some((a) => /EXCLUSIVAMENTE/.test(a)), r(1));

  await setPerfil(A, null, { transporteExclusivo: true });
  d = await cedulaCasetas(A, 2026);
  check('PUE tarjeta: 431.03 × 0.5 = 215.52', r(1)?.estado === 'PROCEDE' && r(1)?.base === '431.03' && r(1)?.monto === '215.52', r(1));
  check('efectivo no procede (regla 9.1.8-III)', r(2)?.estado === 'NO_PROCEDE', r(2));
  check('PPD con complemento 03 y descuento: (500 − 100) × 0.5 = 200.00', r(3)?.estado === 'PROCEDE' && r(3)?.base === '400.00' && r(3)?.monto === '200.00', r(3));
  check('PPD sin complemento se revisa', r(4)?.estado === 'REVISAR', r(4));
  check('moneda extranjera se revisa', r(5)?.estado === 'REVISAR', r(5));
  check('abril = 215.52 + 200.00 = 415.52, base 831.03', d.meses[3].monto === '415.52' && d.meses[3].base === '831.03', d.meses[3]);
  check('acumulado de diciembre = 415.52', d.meses[11].acumulado === '415.52');
  check('fuente: LIF 2026 tope 300 M y regla 9.1.8', d.parametros?.topeIngresos === '300000000' && /9\.1\.8/.test(d.parametros.fuenteFactor));
  check('avisos: marzo, bitácora, acumulable con fr. IV', d.avisos.some((a) => /MARZO de 2027/.test(a)) && d.avisos.some((a) => /Bitácora/.test(a)) && d.avisos.some((a) => /fr\. IV/.test(a)));

  const pf = await setPerfil(A, null, { parteRelacionada: true });
  check('cambiar sólo «parte relacionada» conserva «transporte exclusivo»', pf.transporteExclusivo === true && pf.parteRelacionada === true, pf);
  d = await cedulaCasetas(A, 2026);
  check('parte relacionada: nada procede', d.total.procede === 0 && r(1)?.estado === 'NO_PROCEDE');
  await setPerfil(A, null, { parteRelacionada: false, transporteExclusivo: false });
  d = await cedulaCasetas(A, 2026);
  check('no es transporte exclusivo: no procede', r(1)?.estado === 'NO_PROCEDE' && d.total.monto === '0.00');
  await setPerfil(A, null, { transporteExclusivo: true });
  check('el perfil queda en sí', (await perfilDe(A)).transporteExclusivo === true);

  // Tope de ingresos: 2026 < 300 M; con 300 M exactos ya no.
  await cfdi(A, RFC_A, 20, { fecha: '2026-06-01', forma: '03', metodo: 'PUE', conceptos: otro, dir: 'emitidos', subtotal: '299999999.99' });
  d = await cedulaCasetas(A, 2026);
  check('ingresos 299,999,999.99 < 300 M: procede', r(1)?.estado === 'PROCEDE', d.ingresosEjercicio);
  await cfdi(A, RFC_A, 21, { fecha: '2026-06-02', forma: '03', metodo: 'PUE', conceptos: otro, dir: 'emitidos', subtotal: '0.01' });
  d = await cedulaCasetas(A, 2026);
  check('ingresos = 300 M: se revisa (la ley dice «menores a»)', r(1)?.estado === 'REVISAR' && /tope/.test(r(1)!.motivo), d.ingresosEjercicio);
  await cfdi(A, RFC_A, 22, { fecha: '2027-03-01', forma: '03', metodo: 'PUE', conceptos: otro, dir: 'emitidos', subtotal: '260000000' });
  const d27 = await cedulaCasetas(A, 2027);
  check('2027: tope 250 M, con 260 M se revisa; avisa RMF 2027', d27.parametros?.topeIngresos === '250000000' && d27.renglones[0]?.estado === 'REVISAR' && d27.avisos.some((a) => /RMF 2027/.test(a)), d27.renglones[0]);
  await query(`DELETE FROM cfdi_recibidos WHERE company_id=$1 AND uuid = ANY($2)`, [A, [U(20), U(21), U(22)]]);

  await asignar(A, null, [{ uuid: U(1), concepto: 0, destino: 'NO_APLICA' }, { uuid: U(3), concepto: 0, destino: 'TRANSPORTE', unidad: 'T-01' }]);
  d = await cedulaCasetas(A, 2026);
  check('marcado «no aplica» queda excluido', r(1)?.estado === 'EXCLUIDO');
  check('la unidad asignada se ve', r(3)?.unidad === 'T-01' && r(3)?.estado === 'PROCEDE');
  check('total = 200.00', d.total.monto === '200.00', d.total);
  await asignar(A, null, [{ uuid: U(1), concepto: 0, destino: 'MAQUINARIA' }]);
  d = await cedulaCasetas(A, 2026);
  check('una caseta marcada «maquinaria» no cuenta', r(1)?.estado === 'EXCLUIDO');

  const dd = await cedulaDiesel(A, 2026);
  check('la cédula de diésel no ve las casetas (sólo el CFDI de diésel)', dd.renglones.length === 1 && dd.renglones[0].uuid === U(9), dd.renglones.map((x) => x.uuid));

  check('inventario: 2 vehículos, el inactivo con baja', d.inventario.length === 2 && d.inventario.some((v) => v.alias === 'T-02' && !v.activo && !!v.baja), d.inventario);
  check('inventario trae la configuración del catálogo SAT', d.inventario.find((v) => v.alias === 'T-01')?.descripcionConfig.startsWith('Camión Unitario') === true, d.inventario[0]);
  check('un vehículo dado de alta en 2026 no está en el inventario de 2025', (await cedulaCasetas(A, 2025)).inventario.length === 0);

  const xa = await casetasExcel(A, 2026);
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(xa.buffer as any);
  check('Excel anual con resumen, detalle e inventario', wb.worksheets.map((w) => w.name).join('|') === 'Resumen anual|Detalle|Inventario aviso marzo', wb.worksheets.map((w) => w.name));
  const xm = await casetasExcel(A, 2026, 4); const pa = await casetasPdf(A, 2026); const pm = await casetasPdf(A, 2026, 4);
  check('Excel mensual y PDF anual/mensual bien formados', xm.buffer.slice(0, 2).toString() === 'PK' && pa.buffer.slice(0, 4).toString() === '%PDF'
    && pm.buffer.slice(0, 4).toString() === '%PDF' && pm.nombre === 'Casetas_2026_04.pdf');
}

main()
  .catch((e) => { fallos.push(`excepción: ${e.message}`); console.error(e); })
  .finally(async () => {
    try { await limpiar(); } catch (e: any) { fallos.push(`limpieza: ${e.message}`); }
    console.log(`\n${ok} OK, ${fallos.length} MAL`);
    if (fallos.length) console.log(fallos.map((f) => ` - ${f}`).join('\n'));
    await closePool();
    process.exit(fallos.length ? 1 : 0);
  });
