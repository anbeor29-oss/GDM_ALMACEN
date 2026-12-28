/**
 * Ensayo del acreditamiento del IEPS del diesel contra Postgres.
 *
 * Dos empresas FALSAS (RFC inventados), CFDI inventados y una cuota disminuida
 * INVENTADA marcada es_prueba. Revisa lo que jest no ve: que la deteccion lea la
 * boveda real (recibidos, no cancelados, del ejercicio, de ESA empresa), que el
 * PPD tome la forma de pago de su complemento, que la cuota salga del acuerdo
 * APROBADO que cubre la fecha y que las asignaciones cambien el resultado.
 * Todo se borra al final aunque el ensayo truene.
 *
 * Correr:  PGOPTIONS="-c TimeZone=UTC" TS_NODE_TRANSPILE_ONLY=true npx ts-node scripts/ensayo/diesel.ts
 */
import * as path from 'path';
import * as dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
process.env.PGOPTIONS = '-c TimeZone=UTC';

import { query, closePool } from '../../src/config/database';
import { cedulaDiesel, asignar, setPerfil } from '../../src/modules/accounting/estimulo-diesel.service';
import { dieselExcel, dieselPdf } from '../../src/modules/accounting/estimulo-diesel-export';

let ok = 0;
const fallos: string[] = [];
function check(nombre: string, cond: boolean, detalle: any = '') {
  if (cond) { ok++; console.log(`   OK  ${nombre}`); }
  else { fallos.push(nombre); console.log(`  MAL  ${nombre}  ${typeof detalle === 'string' ? detalle : JSON.stringify(detalle)}`); }
}
async function queDice(fn: () => Promise<any>): Promise<string> {
  try { await fn(); return ''; } catch (e: any) { return e.message || String(e); }
}

const RFC_A = 'EDI010101AA1';   // inventados
const RFC_B = 'EDI010101BB2';
const DOF = 999000777;
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function xml(o: { fecha: string; forma: string; metodo: string; conceptos: string; uuid: string }) {
  return `<?xml version="1.0" encoding="UTF-8"?><cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0" Fecha="${o.fecha}T09:00:00" FormaPago="${o.forma}" MetodoPago="${o.metodo}" TipoDeComprobante="I"><cfdi:Conceptos>${o.conceptos}</cfdi:Conceptos><cfdi:Complemento><tfd:TimbreFiscalDigital UUID="${o.uuid}"/></cfdi:Complemento></cfdi:Comprobante>`;
}
const diesel = (litros: string, clave = '15101505', unidad = 'LTR') =>
  `<cfdi:Concepto ClaveProdServ="${clave}" Cantidad="${litros}" ClaveUnidad="${unidad}" Descripcion="DIESEL ENSAYO" ValorUnitario="20.00" Importe="${(Number(litros) * 20).toFixed(2)}"/>`;
const otro = `<cfdi:Concepto ClaveProdServ="78111804" Cantidad="1" ClaveUnidad="E48" Descripcion="LAVADO" ValorUnitario="50" Importe="50"/>`;

let A = ''; let B = '';
async function limpiar() {
  await query(`DELETE FROM fiscal_estimulo_combustible WHERE publicacion_id IN (SELECT id FROM fiscal_dof_publicacion WHERE dof_codigo=$1)`, [DOF]);
  await query(`DELETE FROM fiscal_dof_publicacion WHERE dof_codigo=$1`, [DOF]);
  const ids = (await query<any>(`SELECT id FROM companies WHERE rfc = ANY($1)`, [[RFC_A, RFC_B]])).rows.map((r: any) => r.id);
  if (ids.length) {
    await query(`DELETE FROM fiscal_diesel_asignacion WHERE company_id = ANY($1)`, [ids]);
    await query(`DELETE FROM fiscal_diesel_perfil WHERE company_id = ANY($1)`, [ids]);
    await query(`DELETE FROM cfdi_recibidos WHERE company_id = ANY($1)`, [ids]);
    await query(`DELETE FROM companies WHERE id = ANY($1)`, [ids]);
  }
}

async function cfdi(company: string, rfc: string, n: number, o: { fecha: string; forma: string; metodo: string; conceptos: string; tipo?: string; dir?: string; estado?: string }) {
  await query(
    `INSERT INTO cfdi_recibidos (company_id, rfc_propietario, uuid, direccion, tipo_comprobante, fecha_emision, rfc_emisor, nombre_emisor,
        rfc_receptor, subtotal, total, moneda, forma_pago, metodo_pago, estado_sat, xml)
     VALUES ($1,$2,$3,$4,$5,$6::timestamp,'GAS010101XX1','GASOLINERA DE ENSAYO',$2,1000,1160,'MXN',$7,$8,$9,$10)`,
    [company, rfc, U(n), o.dir || 'recibidos', o.tipo || 'I', `${o.fecha} 09:00:00`, o.forma, o.metodo, o.estado || 'Vigente',
      o.tipo === 'P' ? o.conceptos : xml({ ...o, uuid: U(n) })]);
}

async function main() {
  await limpiar();
  A = (await query<any>(`INSERT INTO companies (rfc, business_name, fiscal_regime) VALUES ($1,'TRANSPORTES DE ENSAYO','601') RETURNING id`, [RFC_A])).rows[0].id;
  B = (await query<any>(`INSERT INTO companies (rfc, business_name, fiscal_regime) VALUES ($1,'OTRA DE ENSAYO','601') RETURNING id`, [RFC_B])).rows[0].id;

  // Cuota INVENTADA, semana 02/03/2026 – 08/03/2026, aprobada y de prueba.
  const pub = (await query<any>(
    `INSERT INTO fiscal_dof_publicacion (dof_codigo, fecha_dof, titulo, tipo, url_dof, url_sidof, es_prueba)
     VALUES ($1,'2026-02-27','ACUERDO DE ENSAYO','ESTIMULO_SEMANAL','https://www.dof.gob.mx/x','https://sidof.segob.gob.mx/x',true) RETURNING id`, [DOF])).rows[0].id;
  await query(
    `INSERT INTO fiscal_estimulo_combustible (publicacion_id, ejercicio, combustible, combustible_dof, fecha_inicio, fecha_fin,
        porcentaje_estimulo, estimulo_por_litro, cuota_disminuida, numero_acuerdo, fecha_publicacion, url_fuente, estado_validacion, es_prueba, aprobado_por, aprobado_at)
     VALUES ($1,2026,'DIESEL','Diésel','2026-03-02','2026-03-08',40,2.5000,3.8936,'ENSAYO 1/2026','2026-02-27','https://www.dof.gob.mx/x','APROBADO',true,
             (SELECT id FROM users ORDER BY created_at LIMIT 1), NOW())`, [pub]);

  await cfdi(A, RFC_A, 1, { fecha: '2026-03-03', forma: '04', metodo: 'PUE', conceptos: diesel('250') + otro });   // procede 973.40
  await cfdi(A, RFC_A, 2, { fecha: '2026-03-04', forma: '01', metodo: 'PUE', conceptos: diesel('100') });         // efectivo
  await cfdi(A, RFC_A, 3, { fecha: '2026-03-05', forma: '99', metodo: 'PPD', conceptos: diesel('200') });         // PPD con REP 03
  await cfdi(A, RFC_A, 4, { fecha: '2026-03-06', forma: '99', metodo: 'PPD', conceptos: diesel('50') });          // PPD sin REP
  await cfdi(A, RFC_A, 5, { fecha: '2026-03-07', forma: '04', metodo: 'PUE', conceptos: diesel('80', '15101801') }); // biodiesel
  await cfdi(A, RFC_A, 6, { fecha: '2026-05-10', forma: '04', metodo: 'PUE', conceptos: diesel('60') });          // sin acuerdo
  await cfdi(A, RFC_A, 7, { fecha: '2026-03-03', forma: '04', metodo: 'PUE', conceptos: diesel('999'), estado: 'Cancelado' });
  await cfdi(A, RFC_A, 8, { fecha: '2026-03-03', forma: '04', metodo: 'PUE', conceptos: diesel('999'), dir: 'emitidos' });
  await cfdi(A, RFC_A, 9, { fecha: '2027-01-05', forma: '04', metodo: 'PUE', conceptos: diesel('999') });
  await cfdi(A, RFC_A, 10, { fecha: '2026-03-03', forma: '04', metodo: 'PUE', conceptos: otro });                 // sin diesel
  await cfdi(A, RFC_A, 11, { fecha: '2026-03-04', forma: '04', metodo: 'PUE', conceptos: diesel('40', '15101505', 'H87') }); // unidad
  await cfdi(B, RFC_B, 12, { fecha: '2026-03-03', forma: '04', metodo: 'PUE', conceptos: diesel('999') });        // otra empresa
  await cfdi(A, RFC_A, 13, {
    fecha: '2026-04-02', forma: '', metodo: '', tipo: 'P',
    conceptos: `<cfdi:Comprobante TipoDeComprobante="P"><pago20:Pagos><pago20:Pago FormaDePagoP="03" Monto="4000"><pago20:DoctoRelacionado IdDocumento="${U(3).toLowerCase()}"/></pago20:Pago></pago20:Pagos></cfdi:Comprobante>`,
  });

  let d = await cedulaDiesel(A, 2026, true);
  const r = (n: number) => d.renglones.find((x) => x.uuid === U(n));
  check('régimen 601 aplica', d.aplica.aplica === true, d.aplica);
  check('detecta 7 renglones de diésel (ni cancelado, ni emitido, ni 2027, ni otra empresa, ni sin diésel)', d.renglones.length === 7,
    d.renglones.map((x) => x.uuid.slice(-2)));
  check('el concepto que no es diésel no entra', d.renglones.filter((x) => x.uuid === U(1)).length === 1);
  check('PUE tarjeta procede 250 × 3.8936 = 973.40', r(1)?.estado === 'PROCEDE' && r(1)?.monto === '973.40', r(1));
  check('cuota y acuerdo salen del registro aprobado', r(1)?.cuota === '3.893600' && r(1)?.acuerdo === 'ENSAYO 1/2026', r(1));
  check('efectivo no procede en transporte', r(2)?.estado === 'NO_PROCEDE', r(2));
  check('PPD toma la forma 03 de su complemento: 200 × 3.8936 = 778.72', r(3)?.estado === 'PROCEDE' && r(3)?.monto === '778.72' && r(3)?.formas.join() === '03', r(3));
  check('PPD sin complemento se revisa', r(4)?.estado === 'REVISAR', r(4));
  check('biodiésel se revisa', r(5)?.estado === 'REVISAR', r(5));
  check('fecha sin acuerdo aprobado se revisa', r(6)?.estado === 'REVISAR' && /APROBADO/.test(r(6)!.motivo), r(6));
  check('unidad que no es litro se revisa', r(11)?.estado === 'REVISAR', r(11));
  check('marzo = 973.40 + 778.72 = 1752.12', d.meses[2].monto === '1752.12', d.meses[2]);
  check('litros de marzo que proceden = 450.000', d.meses[2].litros === '450.000', d.meses[2]);
  check('acumulado de mayo = 1752.12', d.meses[4].acumulado === '1752.12', d.meses[4]);
  check('total anual = 1752.12', d.total.monto === '1752.12' && d.total.procede === 2, d.total);
  check('avisos citan 9.1.6 y el ISR del mismo ejercicio', d.avisos.some((a) => /9\.1\.6/.test(a)) && d.avisos.some((a) => /mismo ejercicio/i.test(a)), d.avisos);

  // Sin incluir prueba: el registro inventado no cuenta.
  const real = await cedulaDiesel(A, 2026, false);
  check('lo es_prueba no se usa en la cédula real', real.total.monto === '0.00' && real.renglones.every((x) => x.estado !== 'PROCEDE'), real.total);

  // Asignaciones.
  await asignar(A, null, [{ uuid: U(2), concepto: 0, destino: 'MAQUINARIA', unidad: 'Retro 1' }, { uuid: U(1), concepto: 0, destino: 'NO_APLICA' }]);
  d = await cedulaDiesel(A, 2026, true);
  check('efectivo en maquinaria procede: 100 × 3.8936 = 389.36', r(2)?.estado === 'PROCEDE' && r(2)?.monto === '389.36' && r(2)?.unidad === 'Retro 1', r(2));
  check('marcado «no aplica» queda excluido', r(1)?.estado === 'EXCLUIDO', r(1));
  check('total = 778.72 + 389.36 = 1168.08', d.total.monto === '1168.08', d.total);
  check('asignar un CFDI de otra empresa se rechaza', /no está en la bóveda/.test(await queDice(() => asignar(A, null, [{ uuid: U(12), concepto: 0, destino: 'TRANSPORTE' }]))));
  check('destino inválido se rechaza', /Destino/.test(await queDice(() => asignar(A, null, [{ uuid: U(3), concepto: 0, destino: 'X' }]))));

  await setPerfil(A, null, { destinoOmision: 'TRANSPORTE', parteRelacionada: true });
  d = await cedulaDiesel(A, 2026, true);
  check('parte relacionada: nada procede', d.total.procede === 0 && r(3)?.estado === 'NO_PROCEDE', d.total);
  await setPerfil(A, null, { destinoOmision: 'TRANSPORTE', parteRelacionada: false });

  await query(`UPDATE companies SET fiscal_regime='605' WHERE id=$1`, [A]);
  d = await cedulaDiesel(A, 2026, true);
  check('régimen 605 (sueldos) no aplica', !d.aplica.aplica && d.total.procede === 0 && r(3)?.estado === 'NO_PROCEDE', d.aplica);
  await query(`UPDATE companies SET fiscal_regime='626' WHERE id=$1`, [A]);
  d = await cedulaDiesel(A, 2026, true);
  check('RESICO persona moral (RFC de 12) aplica', d.aplica.aplica && d.total.monto === '1168.08', d.aplica);
  await query(`UPDATE companies SET fiscal_regime='601' WHERE id=$1`, [A]);

  const d27 = await cedulaDiesel(A, 2027, true);
  check('2027: detecta su CFDI y avisa que falta la RMF 2027', d27.renglones.length === 1 && d27.avisos.some((a) => /RMF 2027/.test(a)), d27.avisos);
  check('2027 cita LIF 2027', /LIF 2027/.test(d27.parametros?.fuente || ''));
  const d25 = await cedulaDiesel(A, 2025, true);
  check('2025 avisa que no hay parámetros verificados', d25.parametros === null && d25.avisos.some((a) => /parámetros verificados/.test(a)));

  // Archivos. La cédula real (sin prueba) es la que exportan; basta con que salgan bien formados.
  const xa = await dieselExcel(A, 2026); const xm = await dieselExcel(A, 2026, 3);
  const pa = await dieselPdf(A, 2026); const pm = await dieselPdf(A, 2026, 3);
  check('Excel anual y mensual son xlsx', xa.buffer.slice(0, 2).toString() === 'PK' && xm.buffer.slice(0, 2).toString() === 'PK' && xm.nombre === 'Diesel_IEPS_2026_03.xlsx');
  check('PDF anual y mensual son PDF', pa.buffer.slice(0, 4).toString() === '%PDF' && pm.buffer.slice(0, 4).toString() === '%PDF' && pa.nombre === 'Diesel_IEPS_2026.pdf');
  check('mes 13 se rechaza', /Mes/.test(await queDice(() => dieselPdf(A, 2026, 13))));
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
