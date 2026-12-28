/**
 * Ensayo del DIESEL AGROPECUARIO (LIF art. 20-A fr. II num. 2 y fr. III) contra
 * Postgres. Empresas y CFDI INVENTADOS; se borra todo al final.
 *
 * Correr:  PGOPTIONS="-c TimeZone=UTC" TS_NODE_TRANSPILE_ONLY=true npx ts-node scripts/ensayo/agro.ts
 */
import * as path from 'path';
import * as dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
process.env.PGOPTIONS = '-c TimeZone=UTC';

import ExcelJS from 'exceljs';
import { query, closePool } from '../../src/config/database';
import { cedulaAgro } from '../../src/modules/accounting/estimulo-agro.service';
import { cedulaDiesel, asignar, setPerfil } from '../../src/modules/accounting/estimulo-diesel.service';
import { agroExcel, agroPdf } from '../../src/modules/accounting/estimulo-diesel-export';

let ok = 0;
const fallos: string[] = [];
function check(nombre: string, cond: boolean, detalle: any = '') {
  if (cond) { ok++; console.log(`   OK  ${nombre}`); }
  else { fallos.push(nombre); console.log(`  MAL  ${nombre}  ${typeof detalle === 'string' ? detalle : JSON.stringify(detalle)}`); }
}

const RFC_A = 'EAG010101AA1';   // inventados
const RFC_B = 'EAG010101BB2';
const U = (n: number) => `00000000-0000-4000-9100-${String(n).padStart(12, '0')}`;
const diesel = (litros: string, importe: string, iva: string, o: { desc?: string; ieps?: boolean } = {}) =>
  `<cfdi:Concepto ClaveProdServ="15101505" Cantidad="${litros}" ClaveUnidad="LTR" Descripcion="DIESEL ENSAYO" ValorUnitario="1" Importe="${importe}"${o.desc ? ` Descuento="${o.desc}"` : ''}>`
  + `<cfdi:Impuestos><cfdi:Traslados>${o.ieps ? `<cfdi:Traslado Base="${litros}" Impuesto="003" TipoFactor="Cuota" TasaOCuota="7.000000" Importe="1.00"/>` : ''}`
  + `<cfdi:Traslado Base="${importe}" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="${iva}"/></cfdi:Traslados></cfdi:Impuestos></cfdi:Concepto>`;

async function limpiar() {
  const ids = (await query<any>(`SELECT id FROM companies WHERE rfc = ANY($1)`, [[RFC_A, RFC_B]])).rows.map((r: any) => r.id);
  if (!ids.length) return;
  for (const t of ['fiscal_diesel_asignacion', 'fiscal_diesel_perfil', 'cfdi_recibidos']) await query(`DELETE FROM ${t} WHERE company_id = ANY($1)`, [ids]);
  await query(`DELETE FROM companies WHERE id = ANY($1)`, [ids]);
}
async function cfdi(company: string, rfc: string, n: number, o: {
  fecha: string; forma?: string; metodo?: string; conceptos: string; tipo?: string; dir?: string; estado?: string; subtotal?: string; extra?: string;
}) {
  const xml = o.tipo === 'P' ? o.conceptos
    : `<?xml version="1.0"?><cfdi:Comprobante Version="4.0" Fecha="${o.fecha}T08:00:00" FormaPago="${o.forma || ''}" MetodoPago="${o.metodo || ''}" Moneda="MXN"><cfdi:Conceptos>${o.conceptos}</cfdi:Conceptos>${o.extra || ''}</cfdi:Comprobante>`;
  await query(
    `INSERT INTO cfdi_recibidos (company_id, rfc_propietario, uuid, direccion, tipo_comprobante, fecha_emision, rfc_emisor, nombre_emisor,
        rfc_receptor, subtotal, total, moneda, forma_pago, metodo_pago, estado_sat, xml)
     VALUES ($1,$2,$3,$4,$5,$6::timestamp,'GAS010101XX1','GASOLINERA DE ENSAYO',$2,$7,$7,'MXN',$8,$9,$10,$11)`,
    [company, rfc, U(n), o.dir || 'recibidos', o.tipo || 'I', `${o.fecha} 08:00:00`, o.subtotal || '100',
      o.forma || null, o.metodo || null, o.estado || 'Vigente', xml]);
}

async function main() {
  await limpiar();
  const A = (await query<any>(`INSERT INTO companies (rfc, business_name, fiscal_regime) VALUES ($1,'GRANJA DE ENSAYO','622') RETURNING id`, [RFC_A])).rows[0].id;
  const B = (await query<any>(`INSERT INTO companies (rfc, business_name, fiscal_regime) VALUES ($1,'OTRA DE ENSAYO','622') RETURNING id`, [RFC_B])).rows[0].id;

  const leyenda = '<cfdi:Addenda><x Leyenda="El monto total consignado en el presente comprobante no deberá considerarse para el cálculo del estímulo fiscal ... regla 9.1.3."/></cfdi:Addenda>';
  await cfdi(A, RFC_A, 1, { fecha: '2026-03-03', forma: '04', metodo: 'PUE', conceptos: diesel('100', '2155.17', '344.83') });          // 870.08
  await cfdi(A, RFC_A, 2, { fecha: '2026-03-04', forma: '01', metodo: 'PUE', conceptos: diesel('20', '431.03', '68.97') });             // efectivo
  await cfdi(A, RFC_A, 3, { fecha: '2026-03-05', forma: '99', metodo: 'PPD', conceptos: diesel('37.123', '1000', '144', { desc: '100' }) }); // 364.15 con REP
  await cfdi(A, RFC_A, 4, { fecha: '2026-03-06', forma: '04', metodo: 'PUE', conceptos: diesel('30', '646.55', '103.45'), extra: leyenda }); // tarjeta inteligente
  await cfdi(A, RFC_A, 5, { fecha: '2026-05-10', forma: '04', metodo: 'PUE', conceptos: diesel('10', '200', '32', { ieps: true }) });  // IEPS desglosado
  await cfdi(A, RFC_A, 6, { fecha: '2026-03-07', forma: '04', metodo: 'PUE', conceptos: diesel('50', '1077.59', '172.41') });          // será maquinaria
  await cfdi(A, RFC_A, 7, { fecha: '2026-07-01', forma: '28', metodo: 'PUE', conceptos: diesel('200', '100000', '16000') });            // 41,145.15
  await cfdi(A, RFC_A, 8, { fecha: '2026-03-03', forma: '04', metodo: 'PUE', conceptos: diesel('999', '9999', '1599.84'), estado: 'Cancelado' });
  await cfdi(B, RFC_B, 9, { fecha: '2026-03-03', forma: '04', metodo: 'PUE', conceptos: diesel('999', '9999', '1599.84') });
  await cfdi(A, RFC_A, 10, { fecha: '2026-04-02', tipo: 'P',
    conceptos: `<pago20:Pagos><pago20:Pago FormaDePagoP="03" Monto="1044"><pago20:DoctoRelacionado IdDocumento="${U(3).toLowerCase()}"/></pago20:Pago></pago20:Pagos>` });
  await cfdi(A, RFC_A, 11, { fecha: '2025-06-01', dir: 'emitidos', subtotal: '1000000', conceptos: '' });   // ingresos 2025

  let d = await cedulaAgro(A, 2026);
  check('sin destino agropecuario: cédula vacía con aviso', d.renglones.length === 0 && d.avisos.some((a) => /Ningún diésel/.test(a)), d.renglones.length);
  check('los litros no agropecuarios van al registro como «otros fines»', d.total.litrosOtros === '447.123', d.total);

  await setPerfil(A, null, { destinoOmision: 'AGROPECUARIO' });
  d = await cedulaAgro(A, 2026);
  const r = (n: number) => d.renglones.find((x) => x.uuid === U(n));
  check('por omisión agropecuario: 7 renglones (ni cancelado ni otra empresa)', d.renglones.length === 7, d.renglones.map((x) => x.uuid.slice(-2)));
  check('sin decir si es exclusivo: todo en Revisar y nada suma', d.total.procede === 0 && d.total.monto === '0.00' && r(1)?.estado === 'REVISAR', r(1));

  await setPerfil(A, null, { agroExclusivo: true });
  await asignar(A, null, [{ uuid: U(6), concepto: 0, destino: 'MAQUINARIA' }]);
  d = await cedulaAgro(A, 2026);
    const q = (n: number) => d.renglones.find((x) => x.uuid === U(n));
  check('control positivo: monto exacto del renglón 1', q(1)?.estado === 'PROCEDE' && q(1)?.monto === '870.08' && q(1)?.ieps2A === '49.08' && q(1)?.base === '2450.92', q(1));
  check('efectivo → Revisar (deducibilidad)', q(2)?.estado === 'REVISAR' && /27-III/.test(q(2)?.motivo || ''), q(2));
  check('PPD con complemento por transferencia: 364.15', q(3)?.estado === 'PROCEDE' && q(3)?.monto === '364.15', q(3));
  check('leyenda de la regla 9.1.3 → No procede', q(4)?.estado === 'NO_PROCEDE' && /9\.1\.3/.test(q(4)?.motivo || ''), q(4));
  check('IEPS desglosado → Revisar', q(5)?.estado === 'REVISAR' && /IEPS/.test(q(5)?.motivo || ''), q(5));
  check('el renglón marcado maquinaria sale de la cédula agropecuaria', !q(6), q(6));
  check('julio: 41,145.15', q(7)?.monto === '41145.15', q(7));
  check('marzo suma 1,234.23; julio 41,145.15; total 42,379.38',
    d.meses[2].monto === '1234.23' && d.meses[6].monto === '41145.15' && d.total.monto === '42379.38' && d.meses[11].acumulado === '42379.38',
    [d.meses[2].monto, d.meses[6].monto, d.total.monto]);
  check('registro de consumo de marzo: 187.123 agro y 50 otros', d.meses[2].litrosAgro === '187.123' && d.meses[2].litrosOtros === '50.000', d.meses[2]);

  const dz = await cedulaDiesel(A, 2026);
  const agroEnDiesel = dz.renglones.filter((x) => x.destino === 'AGROPECUARIO');
  check('en la cédula de diésel lo agropecuario (6, el 6º pasó a maquinaria) queda «No aplica» con motivo', agroEnDiesel.length === 6 && agroEnDiesel.every((x) => x.estado === 'EXCLUIDO' && /Agropecuario/.test(x.motivo)), agroEnDiesel.map((x) => x.estado));
  check('… y no suma en el diésel', dz.renglones.filter((x) => x.estado === 'PROCEDE' && x.destino === 'AGROPECUARIO').length === 0);

  check('acreditamiento por omisión: devolución en Revisar sin socios y en cero', d.perfil.agroModalidad === 'ACREDITAMIENTO' && d.devolucion.estado === 'REVISAR' && d.devolucion.total === '0.00', d.devolucion);
  await setPerfil(A, null, { agroModalidad: 'DEVOLUCION', agroSocios: 3 });
  d = await cedulaAgro(A, 2026);
  const uma25 = (await query<any>(`SELECT uma_mensual::text AS m FROM nomina_ejercicios WHERE anio=2025`)).rows[0]?.m;
  check('UMA 2025 de Indicadores × 12', !!uma25 && d.devolucion.umaAnual === (Math.round(Number(uma25) * 1200) / 100).toFixed(2), [uma25, d.devolucion.umaAnual]);
  check('3 socios: tope mensual 4,486.17', d.devolucion.topeMensual === '4486.17', d.devolucion);
  check('ingresos 2025 de 1,000,000 bajo el tope: puede pedirla', d.devolucion.estado === 'OK' && d.devolucion.ingresosAnterior === '1000000.00', d.devolucion);
  check('julio se topa en 4,486.17; marzo completo 1,234.23',
    d.devolucion.meses[6].devolucion === '4486.17' && d.devolucion.meses[2].devolucion === '1234.23', d.devolucion.meses);
  const t = d.devolucion.trimestres;
  check('trimestres: 1º en abril de 2026 vence 03/03/2027; 3º en octubre de 2026', t[0].devolucion === '1234.23' && t[0].solicitar === 'abril de 2026'
    && t[0].vence === '2027-03-03' && t[2].devolucion === '4486.17' && t[2].solicitar === 'octubre de 2026' && t[3].solicitar === 'enero de 2027' && t[1].vence === null, t);
  check('total de devolución 5,720.40', d.devolucion.total === '5720.40', d.devolucion.total);

  await cfdi(A, RFC_A, 12, { fecha: '2025-09-01', dir: 'emitidos', subtotal: '2000000', conceptos: '' });
  d = await cedulaAgro(A, 2026);
  check('ingresos 2025 de 3,000,000 pasan el tope de 3 socios: no puede y la devolución es cero', d.devolucion.estado === 'NO' && d.devolucion.total === '0.00', d.devolucion);
  await setPerfil(A, null, { agroSocios: 4 });
  d = await cedulaAgro(A, 2026);
  check('con 4 socios el tope sube y vuelve a poder', d.devolucion.estado === 'OK' && d.devolucion.topeMensual === '5981.56', d.devolucion);

  await setPerfil(A, null, { agroExclusivo: false });
  d = await cedulaAgro(A, 2026);
  check('no exclusivo: nada procede', d.total.procede === 0 && d.renglones.every((x) => x.estado !== 'PROCEDE'), d.total);
  await setPerfil(A, null, { agroExclusivo: true });

  let rech = 0;
  for (const malo of [{ agroSocios: 0 }, { agroModalidad: 'OTRA' }, { agroExclusivo: 'si' as any }]) {
    try { await setPerfil(A, null, malo as any); } catch { rech++; }
  }
  check('rechaza socios 0, modalidad inválida y exclusivo no booleano', rech === 3, rech);
  const pf = (await query<any>(`SELECT agro_socios, agro_modalidad, destino_omision FROM fiscal_diesel_perfil WHERE company_id=$1`, [A])).rows[0];
  check('el perfil guarda sólo lo que cambia (socios 4, devolución, agropecuario)', pf.agro_socios === 4 && pf.agro_modalidad === 'DEVOLUCION' && pf.destino_omision === 'AGROPECUARIO', pf);

  const xb = await agroExcel(A, 2026);
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(xb.buffer as any);
  check('Excel anual con 4 hojas', ['Resumen anual', 'Detalle', 'Registro de consumo', 'Devolución trimestral'].every((n) => !!wb.getWorksheet(n)), wb.worksheets.map((w) => w.name));
  const xm = await agroExcel(A, 2026, 3);
  const pm = await agroPdf(A, 2026, 3); const pa = await agroPdf(A, 2026);
  check('Excel mensual y PDF mensual/anual', xm.nombre === 'Diesel_agro_2026_03.xlsx' && pm.buffer.subarray(0, 4).toString() === '%PDF' && pa.buffer.subarray(0, 4).toString() === '%PDF');

  const d27 = await cedulaAgro(A, 2027);
  check('2027: cuota 2o.-A de 2027 y aviso de la RMF 2027', d27.parametros?.cuota2A === '0.509811' && d27.avisos.some((a) => /RMF 2027/.test(a)), d27.parametros);
  const dB = await cedulaAgro(B, 2026);
  check('la otra empresa no ve nada de A (su diésel va a transporte por omisión)', dB.renglones.length === 0, dB.renglones.length);

  await limpiar();
  console.log(`\n${ok} OK, ${fallos.length} MAL${fallos.length ? ': ' + fallos.join(' | ') : ''}`);
  await closePool();
  process.exit(fallos.length ? 1 : 0);
}
main().catch(async (e) => { console.error(e); try { await limpiar(); await closePool(); } catch { /* */ } process.exit(1); });
