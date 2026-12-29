/**
 * Ensayo del diésel marino (regla 9.1.2) y del inventario del aviso de casetas
 * (regla 9.1.8-I) contra Postgres.
 *
 * Dos empresas FALSAS (RFC inventados), CFDI inventados y una cuota disminuida
 * INVENTADA marcada es_prueba. Revisa lo que jest no ve: la embarcación ligada al
 * renglón por la base, el aislamiento por empresa, las millas por mes, los litros
 * del informe trimestral, la clave 15101509, el inventario desde el registro y
 * desde Carta Porte, y que los PDF/Excel se generen.
 * Todo se borra al final aunque el ensayo truene.
 *
 * Correr:  TS_NODE_TRANSPILE_ONLY=true npx ts-node scripts/ensayo/marino-casetas.ts
 */
import * as path from 'path';
import * as dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
process.env.PGOPTIONS = '-c TimeZone=UTC';

import { query, closePool } from '../../src/config/database';
import { asignar, setPerfil, cedulaDiesel } from '../../src/modules/accounting/estimulo-diesel.service';
import {
  crearEmbarcacion, editarEmbarcacion, archivarEmbarcacion, guardarMillas, cedulaMarino, listarEmbarcaciones,
} from '../../src/modules/accounting/estimulo-marino.service';
import {
  crearVehiculoAviso, editarVehiculoAviso, importarDeCartaPorte, inventarioAviso, archivarVehiculoAviso,
} from '../../src/modules/accounting/estimulo-casetas.service';
import { avisoMarino, informeTrimestralMarino, avisoCasetas, casetasExcel } from '../../src/modules/accounting/estimulo-diesel-export';

let ok = 0;
const fallos: string[] = [];
function check(nombre: string, cond: boolean, detalle: any = '') {
  if (cond) { ok++; console.log(`   OK  ${nombre}`); }
  else { fallos.push(nombre); console.log(`  MAL  ${nombre}  ${typeof detalle === 'string' ? detalle : JSON.stringify(detalle)}`); }
}
async function queDice(fn: () => Promise<any>): Promise<string> {
  try { await fn(); return ''; } catch (e: any) { return e.message || String(e); }
}

const RFC_A = 'EMA010101AA1';   // inventados
const RFC_B = 'EMA010101BB2';
const DOF = 999000778;
const U = (n: number) => `00000000-0000-4000-8000-${String(900 + n).padStart(12, '0')}`;
const xml = (fecha: string, uuid: string, conceptos: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0" Fecha="${fecha}T09:00:00" FormaPago="03" MetodoPago="PUE" TipoDeComprobante="I"><cfdi:Conceptos>${conceptos}</cfdi:Conceptos><cfdi:Complemento><tfd:TimbreFiscalDigital UUID="${uuid}"/></cfdi:Complemento></cfdi:Comprobante>`;
const concepto = (litros: string, clave: string, desc: string) =>
  `<cfdi:Concepto ClaveProdServ="${clave}" Cantidad="${litros}" ClaveUnidad="LTR" Descripcion="${desc}" ValorUnitario="20.00" Importe="${(Number(litros) * 20).toFixed(2)}"/>`;

async function limpiar() {
  await query(`DELETE FROM fiscal_estimulo_combustible WHERE publicacion_id IN (SELECT id FROM fiscal_dof_publicacion WHERE dof_codigo=$1)`, [DOF]);
  await query(`DELETE FROM fiscal_dof_publicacion WHERE dof_codigo=$1`, [DOF]);
  const ids = (await query<any>(`SELECT id FROM companies WHERE rfc = ANY($1)`, [[RFC_A, RFC_B]])).rows.map((r: any) => r.id);
  if (ids.length) {
    await query(`DELETE FROM fiscal_diesel_asignacion WHERE company_id = ANY($1)`, [ids]);
    await query(`DELETE FROM fiscal_diesel_perfil WHERE company_id = ANY($1)`, [ids]);
    await query(`DELETE FROM fiscal_embarcacion_millas WHERE company_id = ANY($1)`, [ids]);
    await query(`DELETE FROM fiscal_embarcaciones WHERE company_id = ANY($1)`, [ids]);
    await query(`DELETE FROM fiscal_vehiculos_casetas WHERE company_id = ANY($1)`, [ids]);
    await query(`DELETE FROM cp_vehiculos WHERE company_id = ANY($1)`, [ids]);
    await query(`DELETE FROM cfdi_recibidos WHERE company_id = ANY($1)`, [ids]);
    await query(`DELETE FROM companies WHERE id = ANY($1)`, [ids]);
  }
}
async function cfdi(company: string, rfc: string, n: number, fecha: string, conceptos: string) {
  await query(
    `INSERT INTO cfdi_recibidos (company_id, rfc_propietario, uuid, direccion, tipo_comprobante, fecha_emision, rfc_emisor, nombre_emisor,
        rfc_receptor, subtotal, total, moneda, forma_pago, metodo_pago, estado_sat, xml)
     VALUES ($1,$2,$3,'recibidos','I',$4::timestamp,'GAS010101XX1','MARINA DE ENSAYO',$2,1000,1160,'MXN','03','PUE','Vigente',$5)`,
    [company, rfc, U(n), `${fecha} 09:00:00`, xml(fecha, U(n), conceptos)]);
}

async function main() {
  await limpiar();
  const A = (await query<any>(`INSERT INTO companies (rfc, business_name, fiscal_regime) VALUES ($1,'PESQUERA DE ENSAYO','622') RETURNING id`, [RFC_A])).rows[0].id;
  const B = (await query<any>(`INSERT INTO companies (rfc, business_name, fiscal_regime) VALUES ($1,'OTRA DE ENSAYO','601') RETURNING id`, [RFC_B])).rows[0].id;
  const pub = (await query<any>(
    `INSERT INTO fiscal_dof_publicacion (dof_codigo, fecha_dof, titulo, tipo, url_dof, url_sidof, es_prueba)
     VALUES ($1,'2026-02-27','ACUERDO DE ENSAYO','ESTIMULO_SEMANAL','https://www.dof.gob.mx/x','https://sidof.segob.gob.mx/x',true) RETURNING id`, [DOF])).rows[0].id;
  await query(
    `INSERT INTO fiscal_estimulo_combustible (publicacion_id, ejercicio, combustible, combustible_dof, fecha_inicio, fecha_fin,
        porcentaje_estimulo, estimulo_por_litro, cuota_disminuida, numero_acuerdo, fecha_publicacion, url_fuente, estado_validacion, es_prueba, aprobado_por, aprobado_at)
     VALUES ($1,2026,'DIESEL','Diésel','2026-01-01','2026-12-31',40,2.5000,3.8936,'ENSAYO M/2026','2026-02-27','https://www.dof.gob.mx/x','APROBADO',true,
             (SELECT id FROM users ORDER BY created_at LIMIT 1), NOW())`, [pub]);

  // Diésel: febrero 100 L, marzo 50 L (15101505) y abril 200 L de «combustible marítimo»
  // (uno dice diésel, otro no).
  await cfdi(A, RFC_A, 1, '2026-02-10', concepto('100', '15101505', 'DIESEL'));
  await cfdi(A, RFC_A, 2, '2026-03-12', concepto('50', '15101505', 'DIESEL'));
  await cfdi(A, RFC_A, 3, '2026-04-05', concepto('200', '15101509', 'DIESEL MARINO') + concepto('300', '15101509', 'COMBUSTOLEO'));
  await setPerfil(A, null, { destinoOmision: 'MARINO' });

  console.log('— Embarcaciones');
  const e1 = await crearEmbarcacion(A, null, { nombre: 'Lucero', matricula: 'ens-001', esloraM: '12.5', tonelaje: '8', capacidadCombustibleL: '900', consumoMnPorLitro: '0.8' });
  check('alta: matrícula en mayúsculas, sin faltantes', e1.matricula === 'ENS-001' && e1.faltantes.length === 0, e1);
  const e2 = await crearEmbarcacion(A, null, { nombre: 'Estrella', matricula: 'ENS-002', fechaAdquisicion: '2026-07-15' });
  check('alta incompleta dice qué le falta', e2.faltantes.includes('eslora') && e2.faltantes.length === 4, e2.faltantes);
  check('matrícula duplicada se rechaza (aunque cambie mayúsculas)', /Ya hay una embarcación/.test(await queDice(() => crearEmbarcacion(A, null, { nombre: 'Otra', matricula: 'Ens-001' }))));
  check('otra empresa puede usar la misma matrícula', !(await queDice(async () => { await crearEmbarcacion(B, null, { nombre: 'Ajena', matricula: 'ENS-001' }); })));
  check('baja anterior a la adquisición se rechaza', /anterior/.test(await queDice(() => editarEmbarcacion(A, e2.id, { nombre: 'Estrella', matricula: 'ENS-002', fechaAdquisicion: '2026-07-15', fechaBaja: '2026-07-01' }))));
  check('número inválido se rechaza', /número/.test(await queDice(() => crearEmbarcacion(A, null, { nombre: 'X', matricula: 'X9', esloraM: '-3' }))));
  const embB = (await listarEmbarcaciones(B))[0];

  console.log('— Renglones marinos');
  let d = await cedulaDiesel(A, 2026, true);
  const r1 = d.renglones.find((r) => r.uuid === U(1).toUpperCase())!;
  check('destino por omisión MARINO sin embarcación → Revisar', r1.destino === 'MARINO' && r1.estado === 'REVISAR' && /9\.1\.2-III/.test(r1.motivo), r1);
  check('combustóleo con 15101509 queda en Revisar', d.renglones.some((r) => r.clave === '15101509' && r.litros === '300' && r.estado === 'REVISAR'));
  check('la cédula trae las embarcaciones del año (sin la de otra empresa)', d.embarcaciones.length === 2 && !d.embarcaciones.some((x) => x.id === embB.id));
  check('embarcación de OTRA empresa se rechaza', /no es de esta empresa/.test(await queDice(() =>
    asignar(A, null, [{ uuid: U(1), concepto: 0, destino: 'MARINO', embarcacionId: embB.id }]))));
  await asignar(A, null, [
    { uuid: U(1), concepto: 0, destino: 'MARINO', embarcacionId: e1.id },
    { uuid: U(2), concepto: 0, destino: 'MARINO', embarcacionId: e1.id },
    { uuid: U(3), concepto: 0, destino: 'MARINO', embarcacionId: e1.id },
    { uuid: U(3), concepto: 1, destino: 'MARINO', embarcacionId: e1.id },
  ]);
  d = await cedulaDiesel(A, 2026, true);
  const p1 = d.renglones.find((r) => r.uuid === U(1).toUpperCase())!;
  check('con embarcación procede: 100 × 3.8936 = 389.36', p1.estado === 'PROCEDE' && p1.monto === '389.36' && p1.embarcacion.includes('Lucero'), p1);
  check('diésel marino (15101509 que dice diésel) procede: 200 × 3.8936 = 778.72',
    d.renglones.some((r) => r.clave === '15101509' && r.litros === '200' && r.monto === '778.72'));
  check('aviso de la regla 9.1.2 en la cédula del diésel', d.avisos.some((a) => /9\.1\.2/.test(a)));
  await asignar(A, null, [{ uuid: U(2), concepto: 0, destino: 'MAQUINARIA', embarcacionId: e1.id }]);
  const asg = await query<any>(`SELECT embarcacion_id FROM fiscal_diesel_asignacion WHERE company_id=$1 AND uuid=$2`, [A, U(2).toUpperCase()]);
  check('fuera de MARINO no se guarda embarcación', asg.rows[0].embarcacion_id === null);
  await asignar(A, null, [{ uuid: U(2), concepto: 0, destino: 'MARINO', embarcacionId: e1.id }]);

  console.log('— Millas y cédula marina');
  await guardarMillas(A, null, { embarcacionId: e1.id, anio: 2026, mes: 2, millas: '80' });
  await guardarMillas(A, null, { embarcacionId: e1.id, anio: 2026, mes: 3, millas: '45.5' });
  check('millas con 3 decimales se rechazan', /2 decimales/.test(await queDice(() => guardarMillas(A, null, { embarcacionId: e1.id, anio: 2026, mes: 4, millas: '1.234' }))));
  check('millas de embarcación ajena se rechazan', /no encontrada/.test(await queDice(() => guardarMillas(A, null, { embarcacionId: embB.id, anio: 2026, mes: 4, millas: '10' }))));
  let c = await cedulaMarino(A, 2026, true);
  const L = c.embarcaciones.find((x) => x.id === e1.id)!;
  check('febrero: 100 L, 80 mn, 0.8000 mn/L, 389.36', L.meses[1].litros === '100.000' && L.meses[1].millas === '80.00'
    && L.meses[1].millasPorLitro === '0.8000' && L.meses[1].monto === '389.36', L.meses[1]);
  check('abril: el combustóleo en Revisar SÍ cuenta litros del informe (500 L), sólo 200 acreditan', L.meses[3].litros === '500.000' && L.meses[3].monto === '778.72', L.meses[3]);
  check('abril con diésel y sin millas: aviso', c.avisos.some((a) => /Lucero: hay diésel sin millas/.test(a) && /4/.test(a)));
  check('total de la embarcación: 650 L y 125.50 mn', L.litros === '650.000' && L.millas === '125.50', { l: L.litros, m: L.millas });
  const E = c.embarcaciones.find((x) => x.id === e2.id)!;
  check('adquirida el 15/07: aviso vence el 14/08', E.plazoAviso.fecha === '2026-08-14');
  check('aviso de opinión 32-D', c.avisos.some((a) => /32-D/.test(a)));
  check('el 622 puede ver la sub-pestaña marina', c.aplica.aplica === true);
  await guardarMillas(A, null, { embarcacionId: e1.id, anio: 2026, mes: 3, millas: '' });
  c = await cedulaMarino(A, 2026, true);
  check('millas vacías borran el dato', c.embarcaciones.find((x) => x.id === e1.id)!.meses[2].millas === null);

  console.log('— Archivos');
  const av = await avisoMarino(A, 2026, 'pdf');
  check('PDF del aviso de embarcaciones', av.buffer.slice(0, 4).toString() === '%PDF' && av.nombre === 'Aviso_embarcaciones_2026.pdf');
  const ax = await avisoMarino(A, 2026, 'excel');
  check('Excel del aviso', ax.buffer.slice(0, 2).toString() === 'PK');
  const t1 = await informeTrimestralMarino(A, 2026, 1, 'pdf');
  check('PDF del informe del 1er trimestre', t1.buffer.slice(0, 4).toString() === '%PDF');
  const t2 = await informeTrimestralMarino(A, 2026, 2, 'excel');
  check('Excel del informe del 2o trimestre', t2.buffer.slice(0, 2).toString() === 'PK');
  check('trimestre 5 se rechaza', /Trimestre/.test(await queDice(() => informeTrimestralMarino(A, 2026, 5, 'pdf'))));

  console.log('— Archivar embarcación');
  await archivarEmbarcacion(A, e2.id);
  c = await cedulaMarino(A, 2026, true);
  check('la archivada sale de la cédula', !c.embarcaciones.some((x) => x.id === e2.id));
  check('archivar una ajena no se puede', /no encontrada/.test(await queDice(() => archivarEmbarcacion(A, embB.id))));

  console.log('— Inventario del aviso de casetas');
  const cpId = (await query<any>(
    `INSERT INTO cp_vehiculos (company_id, alias, perm_sct, num_permiso_sct, config_vehicular, peso_bruto_vehicular, placa_vm, anio_modelo_vm)
     VALUES ($1,'T-01','TPAF01','ENSAYO1','T3S2',30,'ENS01A',2021) RETURNING id`, [B])).rows[0].id;
  let inv = await inventarioAviso(B, 2026);
  check('sin registro, el de Carta Porte aparece marcado y con faltantes', inv.length === 1 && inv[0].origen === 'CARTA_PORTE'
    && inv[0].faltantes.includes('nombre comercial'), inv);
  check('el de B no aparece en A', (await inventarioAviso(A, 2026)).length === 0);
  const im = await importarDeCartaPorte(B, null);
  const im2 = await importarDeCartaPorte(B, null);
  check('importar de Carta Porte: 1 y luego 0 (idempotente)', im.importados === 1 && im2.importados === 0, { im, im2 });
  inv = await inventarioAviso(B, 2026);
  check('ya no se duplica: 1 renglón, del registro', inv.length === 1 && inv[0].origen === 'REGISTRO' && inv[0].placa === 'ENS01A', inv);
  /* Con B ya en el REGISTRO (no sólo en Carta Porte): A sigue sin verlo. Antes esta
   * comprobación iba sólo arriba, cuando B no tenía registro, y un sabotaje que
   * quitaba el filtro de empresa del registro no la tumbaba. */
  check('el registro de B tampoco aparece en A', (await inventarioAviso(A, 2026)).length === 0);
  await editarVehiculoAviso(B, inv[0].id!, { nombreTecnico: inv[0].nombreTecnico, nombreComercial: 'Marca Ensayo', capacidad: '30',
    capacidadUnidad: 'TONELADAS', modelo: 2021, numSerie: 'VINENSAYO1', placa: 'ENS01A', fechaAlta: '2026-03-01' });
  inv = await inventarioAviso(B, 2026);
  check('completo: sin faltantes y con el alta del año', inv[0].faltantes.length === 0 && inv[0].movimiento === 'Alta 01/03/2026', inv[0]);
  check('capacidad sin unidad se rechaza', /toneladas o en pasajeros/.test(await queDice(() =>
    crearVehiculoAviso(B, null, { nombreTecnico: 'Autobús', capacidad: '40' }))));
  await crearVehiculoAviso(B, null, { nombreTecnico: 'Autobús foráneo', capacidad: '44', capacidadUnidad: 'PASAJEROS', fechaAlta: '2024-01-01', fechaBaja: '2025-06-30' });
  inv = await inventarioAviso(B, 2026);
  check('un vehículo dado de baja en 2025 no sale en el inventario 2026', inv.length === 1);
  check('ligar un vehículo de Carta Porte ajeno se rechaza', /no es de esta empresa/.test(await queDice(() =>
    crearVehiculoAviso(A, null, { nombreTecnico: 'X', cpVehiculoId: cpId }))));
  check('archivar uno ajeno no se puede', /no encontrado/.test(await queDice(() => archivarVehiculoAviso(A, inv[0].id!))));
  const pa = await avisoCasetas(B, 2026, 'pdf');
  check('PDF del aviso de casetas', pa.buffer.slice(0, 4).toString() === '%PDF' && pa.nombre === 'Aviso_casetas_2027_inventario_2026.pdf');
  const xa = await casetasExcel(B, 2026);
  check('Excel anual de casetas con la hoja del inventario', xa.buffer.slice(0, 2).toString() === 'PK');
}

main()
  .catch((e) => { fallos.push(`EXCEPCIÓN: ${e.message}`); console.error(e); })
  .finally(async () => {
    await limpiar().catch((e) => console.error('limpieza:', e.message));
    console.log(`\n${ok} OK, ${fallos.length} MAL${fallos.length ? ':\n - ' + fallos.join('\n - ') : ''}`);
    await closePool();
    process.exit(fallos.length ? 1 : 0);
  });
