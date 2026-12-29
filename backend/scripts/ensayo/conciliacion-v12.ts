/**
 * Ensayo contra Postgres de la conciliación bancaria V1.2, la duda de BBVA y la
 * carga masiva de mínimos y máximos. Empresas, cuentas y CFDI INVENTADOS; todo se
 * borra al final aunque el ensayo truene.
 * Correr:  TS_NODE_TRANSPILE_ONLY=true npx ts-node scripts/ensayo/conciliacion-v12.ts
 */
import * as path from 'path';
import * as dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
process.env.PGOPTIONS = '-c TimeZone=UTC';
import ExcelJS from 'exceljs';
import { query, closePool } from '../../src/config/database';
import * as v12 from '../../src/modules/treasury/conciliacion-v12.service';
import { setCuentasComisiones, cotejarConLibro, descontabilizar } from '../../src/modules/treasury/conciliacion-contable.service';
import { historialDeMovimiento } from '../../src/modules/treasury/conciliacion-historial';
import { crearPoliza } from '../../src/modules/accounting/polizas.service';
import { plantillaMinMax, cargarMinMax } from '../../src/modules/inventory/minmax-excel.service';

let ok = 0; const fallos: string[] = [];
const check = (n: string, c: boolean, d: any = '') => { if (c) { ok++; console.log(`   OK  ${n}`); } else { fallos.push(n); console.log(`  MAL  ${n}  ${typeof d === 'string' ? d : JSON.stringify(d)}`); } };
const queDice = async (fn: () => Promise<any>) => { try { await fn(); return ''; } catch (e: any) { return e.message || String(e); } };
const RFC_A = 'ECV010101AA1', RFC_B = 'ECV010101BB2';   // inventados
const UUID1 = '00000000-0000-4000-8000-000000000c01';

async function limpiar() {
  const ids = (await query<any>(`SELECT id FROM companies WHERE rfc = ANY($1)`, [[RFC_A, RFC_B]])).rows.map((r: any) => r.id);
  if (!ids.length) return;
  await query(`DELETE FROM bancos_conciliacion_historial WHERE company_id = ANY($1)`, [ids]);
  await query(`DELETE FROM bancos_movimientos WHERE company_id = ANY($1)`, [ids]);
  await query(`DELETE FROM bancos_estados_cuenta WHERE company_id = ANY($1)`, [ids]);
  await query(`DELETE FROM bancos_cuentas WHERE company_id = ANY($1)`, [ids]);
  await query(`DELETE FROM bancos_config WHERE company_id = ANY($1)`, [ids]);
  await query(`DELETE FROM journal_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE company_id = ANY($1))`, [ids]);
  await query(`DELETE FROM journal_entries WHERE company_id = ANY($1)`, [ids]);
  await query(`DELETE FROM cfdi_recibidos WHERE company_id = ANY($1)`, [ids]);
  await query(`DELETE FROM warehouse_stock WHERE warehouse_id IN (SELECT id FROM warehouses WHERE company_id = ANY($1))`, [ids]);
  await query(`DELETE FROM warehouses WHERE company_id = ANY($1)`, [ids]);
  await query(`DELETE FROM products WHERE company_id = ANY($1)`, [ids]);
  await query(`UPDATE accounting_accounts SET parent_id = NULL WHERE company_id = ANY($1)`, [ids]);
  await query(`DELETE FROM accounting_accounts WHERE company_id = ANY($1)`, [ids]);
  await query(`DELETE FROM companies WHERE id = ANY($1)`, [ids]);
}
async function cta(c: string, codigo: string, nombre: string, tipo: string, nat: string, agr: string | null, parent: string | null = null, nivel = 1) {
  return (await query<any>(
    `INSERT INTO accounting_accounts (company_id, parent_id, codigo, nombre, codigo_agrupador, tipo, naturaleza, nivel)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [c, parent, codigo, nombre, agr, tipo, nat, nivel])).rows[0].id;
}

async function main() {
  await limpiar();
  const A = (await query<any>(`INSERT INTO companies (rfc, business_name, fiscal_regime) VALUES ($1,'BANCOS DE ENSAYO','601') RETURNING id`, [RFC_A])).rows[0].id;
  const B = (await query<any>(`INSERT INTO companies (rfc, business_name, fiscal_regime) VALUES ($1,'OTRA DE ENSAYO','601') RETURNING id`, [RFC_B])).rows[0].id;
  const padre = await cta(A, '102', 'Bancos', 'ACTIVO', 'DEUDORA', '102');
  const banco1 = await cta(A, '102-01', 'Banco ensayo', 'ACTIVO', 'DEUDORA', '102.01', padre, 2);
  await cta(A, '102-02', 'Banco ensayo 2', 'ACTIVO', 'DEUDORA', '102.01', padre, 2);
  const gasto = await cta(A, '601-84', 'Comisiones bancarias', 'GASTO', 'DEUDORA', '601.84');
  const ivaC = await cta(A, '118-01', 'IVA acreditable pagado', 'ACTIVO', 'DEUDORA', '118.01');
  const pasivo = await cta(A, '205-01', 'Tarjeta', 'PASIVO', 'ACREEDORA', null);
  await setCuentasComisiones(A, gasto, ivaC);
  const user = (await query<any>(`SELECT id FROM users ORDER BY created_at LIMIT 1`)).rows[0].id;

  console.log('— §6 Alta de cuenta bancaria');
  check('cuenta contable incompatible (pasivo para cheques) se rechaza', /ACTIVO/.test(await queDice(() =>
    v12.altaCuentaBancaria(A, { bancoClave: '012', bancoNombre: 'BBVA', alias: 'Mala', tipo: 'CHEQUES', cuentaContableId: pasivo }))));
  check('una acumulativa (con hijas) se rechaza', /acumulativa/.test(await queDice(() =>
    v12.altaCuentaBancaria(A, { bancoClave: '012', bancoNombre: 'BBVA', alias: 'Mala', cuentaContableId: padre }))));
  check('una cuenta contable de OTRA empresa se rechaza', /no es de esta empresa/.test(await queDice(() =>
    v12.altaCuentaBancaria(B, { bancoClave: '012', bancoNombre: 'BBVA', alias: 'Mala', cuentaContableId: banco1 }))));
  const alta1: any = await v12.altaCuentaBancaria(A, { bancoClave: '012', bancoNombre: 'BBVA', alias: 'Principal', clabe: '012180001234567891', cuentaContableId: banco1 });
  check('alta con cuenta existente', alta1.ok && alta1.cuenta.id);
  const dup: any = await v12.altaCuentaBancaria(A, { bancoClave: '002', bancoNombre: 'BANAMEX', alias: 'Segunda', cuentaContableId: banco1 });
  check('si la cuenta contable ya la usa otra, pide confirmar (no da de alta)', dup.requiereConfirmar === true && /Principal/.test(dup.advertencia),
    dup);
  check('y no se creó', (await query(`SELECT 1 FROM bancos_cuentas WHERE company_id=$1 AND alias='Segunda'`, [A])).rowCount === 0);
  const sug = await v12.sugerenciaAgrupador(A, padre);
  check('agrupador sugerido = el del padre (102)', sug.codigo === '102', sug);
  const alta2: any = await v12.altaCuentaBancaria(A, { bancoClave: '014', bancoNombre: 'SANTANDER', alias: 'Nueva', tipo: 'CHEQUES',
    nueva: { parentId: padre, nombre: 'Santander ensayo', codigoAgrupador: '102.01' } });
  const nueva = (await query<any>(`SELECT a.codigo, a.codigo_agrupador, a.parent_id FROM bancos_cuentas b JOIN accounting_accounts a ON a.id=b.cuenta_contable_id WHERE b.id=$1`, [alta2.cuenta?.id])).rows[0];
  check('alta con subcuenta nueva: cuelga del padre con el agrupador confirmado', nueva?.parent_id === padre && nueva?.codigo_agrupador === '102.01', nueva);
  check('CLABE que no es del banco elegido se rechaza (y no deja cuenta contable huérfana)',
    /CLABE/.test(await queDice(() => v12.altaCuentaBancaria(A, { bancoClave: '014', bancoNombre: 'SANTANDER', alias: 'X', clabe: '012180001234567891',
      nueva: { parentId: padre, nombre: 'Huérfana' } }))) &&
    (await query(`SELECT 1 FROM accounting_accounts WHERE company_id=$1 AND nombre='Huérfana'`, [A])).rowCount === 0);

  console.log('— §5 Comisión asistida');
  const cuentaId = alta1.cuenta.id;
  const est = (await query<any>(`INSERT INTO bancos_estados_cuenta (company_id, cuenta_id, anio, mes, periodo_inicio, periodo_fin, saldo_inicial, saldo_final, origen)
     VALUES ($1,$2,2026,12,'2026-12-01','2026-12-31',1000,1184,'TEXTO') RETURNING id`, [A, cuentaId])).rows[0].id;
  const mov = async (orden: number, fecha: string, concepto: string, retiro: number, deposito: number, duda = false) =>
    (await query<any>(`INSERT INTO bancos_movimientos (company_id, cuenta_id, estado_id, fecha, concepto, retiro, deposito, saldo_calculado, inferido, orden, duda)
       VALUES ($1,$2,$3,$4,$5,$6,$7,0,false,$8,$9) RETURNING id`, [A, cuentaId, est, fecha, concepto, retiro, deposito, orden, duda])).rows[0].id;
  const m1 = await mov(1, '2026-12-05', 'COMISION MANEJO DE CUENTA', 116, 0);
  const m2 = await mov(2, '2026-12-06', 'COMISION SPEI', 3.48, 0);
  const m3 = await mov(3, '2026-12-07', 'CUOTA MENSUAL', 50, 0);
  const m4 = await mov(4, '2026-12-08', 'DEPOSITO EN EFECTIVO', 0, 500, true);
  const m5 = await mov(5, '2026-12-09', 'PAGO PROVEEDOR', 150, 0);
  await query(`INSERT INTO cfdi_recibidos (company_id, rfc_propietario, uuid, direccion, tipo_comprobante, fecha_emision, rfc_emisor, nombre_emisor,
      rfc_receptor, subtotal, total, moneda, estado_sat, xml)
     VALUES ($1,$2,$3,'recibidos','I','2026-12-05 10:00','BAN010101XX1','BANCO DE ENSAYO',$2,100,116,'MXN','Vigente',$4)`,
    [A, RFC_A, UUID1, `<cfdi:Comprobante Total="116.00"><cfdi:Impuestos TotalImpuestosTrasladados="16.00"><cfdi:Traslados><cfdi:Traslado Base="100.00" Impuesto="002" Importe="16.00"/></cfdi:Traslados></cfdi:Impuestos></cfdi:Comprobante>`]);
  const dc: any = await v12.datosComision(A, m1);
  check('la ventana trae el CFDI candidato con su IVA leído del XML', dc.candidatos.length === 1 && dc.candidatos[0].iva === 16, dc.candidatos);
  check('y el patrón que lo sugirió', dc.movimiento.patron === 'COMISION');
  const pv: any = await v12.previaComision(A, m1, { fuente: 'CFDI', uuid: UUID1 });
  check('vista previa: gasto 100, IVA 16, banco 116', pv.base === 100 && pv.iva === 16 && pv.lineas.length === 3 && pv.lineas[2].abono === 116, pv);
  check('la vista previa NO guarda nada', (await query<any>(`SELECT poliza_id FROM bancos_movimientos WHERE id=$1`, [m1])).rows[0].poliza_id === null);
  const rg: any = await v12.registrarComision(A, m1, { fuente: 'CFDI', uuid: UUID1 }, user);
  const r1 = (await query<any>(`SELECT clasificacion, cfdi_uuid, doc_pendiente, concil_metodo, concil_algoritmo, poliza_id FROM bancos_movimientos WHERE id=$1`, [m1])).rows[0];
  check('registrada con CFDI: póliza, sin documentación pendiente, método y algoritmo', rg.folio && r1.poliza_id && !r1.doc_pendiente
    && r1.concil_metodo === 'REGISTRO_ASISTIDO' && r1.concil_algoritmo === v12.ALGORITMO_COMISION && r1.cfdi_uuid === UUID1, r1);
  const lin = (await query<any>(`SELECT a.codigo, l.cargo::float c, l.abono::float ab FROM journal_lines l JOIN accounting_accounts a ON a.id=l.account_id WHERE l.entry_id=$1 ORDER BY a.codigo`, [r1.poliza_id])).rows;
  check('póliza real: 102-01 abono 116, 118-01 cargo 16, 601-84 cargo 100', JSON.stringify(lin) === JSON.stringify([
    { codigo: '102-01', c: 0, ab: 116 }, { codigo: '118-01', c: 16, ab: 0 }, { codigo: '601-84', c: 100, ab: 0 }]), lin);
  check('registrar dos veces no se puede', /ya está contabilizado/.test(await queDice(() => v12.registrarComision(A, m1, { fuente: 'SIN_DESGLOSE' }))));
  check('un CFDI que no ampara el importe se rechaza', /no ampara/.test(await queDice(() => v12.previaComision(A, m2, { fuente: 'CFDI', uuid: UUID1 }))));
  check('«según documento» sin decir qué documento se rechaza', /qué documento/.test(await queDice(() => v12.previaComision(A, m2, { fuente: 'DOCUMENTO', iva: 0.48 }))));
  const rd: any = await v12.registrarComision(A, m2, { fuente: 'DOCUMENTO', iva: 0.48, ivaNota: 'estado de cuenta pág. 2' }, user);
  check('según documento: base 3.00 + IVA 0.48, documentación pendiente (no hay CFDI)', rd.base === 3 && rd.iva === 0.48 && rd.docPendiente === true, rd);
  const rs: any = await v12.registrarComision(A, m3, { fuente: 'SIN_DESGLOSE' }, user);
  check('sin desglose: todo al gasto, IVA 0, documentación pendiente', rs.base === 50 && rs.iva === 0 && rs.docPendiente, rs);
  const h1 = await historialDeMovimiento(A, m1);
  check('historial: REGISTRAR con método, algoritmo y usuario', h1.length === 1 && h1[0].accion === 'REGISTRAR' && h1[0].algoritmo === v12.ALGORITMO_COMISION && !!h1[0].usuario, h1);
  await descontabilizar(A, m1, user);
  const h1b = await historialDeMovimiento(A, m1);
  check('deshacer NO borra el historial: agrega DESREGISTRAR que revierte al REGISTRAR', h1b.length === 2 && h1b[0].accion === 'DESREGISTRAR' && h1b[0].revierte_id === h1[0].id, h1b);
  check('y el CFDI queda libre otra vez', (await query<any>(`SELECT pagado_mov_id FROM cfdi_recibidos WHERE company_id=$1 AND uuid=$2`, [A, UUID1])).rows[0].pagado_mov_id === null);
  const pat = await v12.setPatrones(A, ['CHEQUERA']);
  check('patrones propios de la empresa', !pat.deFabrica && pat.patrones[0] === 'CHEQUERA');
  check('…y no tocan a otra empresa', (await v12.getPatrones(B)).deFabrica);
  await v12.setPatrones(A, null);

  console.log('— §8 Versión del algoritmo en el cotejo automático');
  const pol = await crearPoliza(A, { tipo: 'EGRESO', fecha: '2026-12-09', concepto: 'Pago proveedor ensayo', origen: 'MANUAL',
    lineas: [{ account_id: gasto, cargo: 150, concepto: 'x' }, { account_id: banco1, abono: 150, concepto: 'x' }] } as any, user);
  const cj: any = await cotejarConLibro(A, est, user);
  const r5 = (await query<any>(`SELECT concil_estado, concil_metodo, concil_algoritmo FROM bancos_movimientos WHERE id=$1`, [m5])).rows[0];
  check('cotejo automático: conciliado con método AUTO_EXACTO y algoritmo «cotejo-libro 1.2»', cj.conciliados >= 1 && r5.concil_estado === 'conciliado'
    && r5.concil_metodo === 'AUTO_EXACTO' && r5.concil_algoritmo === 'cotejo-libro 1.2', { cj, r5 });
  const h5 = await historialDeMovimiento(A, m5);
  check('historial del cotejo con criterios, importes de los dos lados y la póliza', h5[0]?.accion === 'CONCILIAR' && h5[0].criterios?.ventanaDias === 45
    && h5[0].banco_importe === 150 && h5[0].libro_importe === 150, h5[0]);
  void pol;

  console.log('— BBVA: lado dudoso');
  const dudas = await v12.enDuda(A, est);
  check('el movimiento en duda aparece', dudas.length === 1 && dudas[0].id === m4);
  await query(`UPDATE bancos_movimientos SET retiro=500, deposito=0 WHERE id=$1`, [m4]);   // el lector lo dejó como cargo
  const vol: any = await v12.resolverDuda(A, m4, true, user);
  const r4 = (await query<any>(`SELECT retiro::float r, deposito::float d, duda, duda_volteado FROM bancos_movimientos WHERE id=$1`, [m4])).rows[0];
  check('voltear: pasa a abono y deja de estar en duda', r4.r === 0 && r4.d === 500 && !r4.duda && r4.duda_volteado, r4);
  // saldo: 1000 −116 −3.48 −50 +500 −150 = 1180.52 ≠ 1184 declarado → no cuadra, diferencia 3.48
  check('recalcula y dice si cuadra (aquí no: diferencia 3.48)', vol.cuadra === false && Math.abs(vol.diferencia - 3.48) < 0.001, vol);
  check('voltear uno contabilizado se rechaza', /deshazlo/.test(await queDice(() => v12.resolverDuda(A, m2, true, user))));
  check('el historial guarda el volteo', (await historialDeMovimiento(A, m4))[0]?.accion === 'VOLTEAR_LADO');

  console.log('— Mínimos y máximos por Excel');
  const w = (await query<any>(`INSERT INTO warehouses (company_id, code, name) VALUES ($1,'ALM1','Central ensayo') RETURNING id`, [A])).rows[0].id;
  const p1 = (await query<any>(`INSERT INTO products (company_id, sku, name, base_price, clave_sat, unit_code) VALUES ($1,'ENS-1','Tornillo ensayo',1,'01010101','H87') RETURNING id`, [A])).rows[0].id;
  await query(`INSERT INTO products (company_id, sku, name, base_price, clave_sat, unit_code) VALUES ($1,'ENS-2','Tuerca ensayo',1,'01010101','H87')`, [A]);
  await query(`INSERT INTO products (company_id, sku, name, base_price, clave_sat, unit_code) VALUES ($1,'AJENO','De otra',1,'01010101','H87')`, [B]);
  const pl = await plantillaMinMax(A);
  check('plantilla llena: 2 productos × 1 almacén (sin los de otra empresa)', pl.renglones === 2 && pl.buffer.slice(0, 2).toString() === 'PK', pl.renglones);
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(pl.buffer as any);
  const ws = wb.getWorksheet('Minimos y maximos')!;
  ws.getRow(2).getCell(7).value = 10; ws.getRow(2).getCell(8).value = 40;
  ws.getRow(3).getCell(7).value = 30; ws.getRow(3).getCell(8).value = 5;          // error: máx < mín
  const conError = Buffer.from(await wb.xlsx.writeBuffer());
  const pr: any = await cargarMinMax(A, conError, false);
  check('revisar: 1 cambio y 1 error con su fila', pr.cambios === 1 && pr.totalErrores === 1 && pr.errores[0].fila === 3, pr);
  check('aplicar con errores no guarda NADA', /No se guardó nada/.test(await queDice(() => cargarMinMax(A, conError, true)))
    && (await query(`SELECT 1 FROM warehouse_stock WHERE warehouse_id=$1`, [w])).rowCount === 0);
  ws.getRow(3).getCell(8).value = 60;
  const bien = Buffer.from(await wb.xlsx.writeBuffer());
  const ap: any = await cargarMinMax(A, bien, true);
  const s1 = (await query<any>(`SELECT stock_minimum::float mn, stock_maximum::float mx FROM warehouse_stock WHERE warehouse_id=$1 AND product_id=$2`, [w, p1])).rows[0];
  check('aplicar: 2 cambios guardados', ap.aplicado && ap.cambios === 2 && s1?.mn === 10 && s1?.mx === 40, { ap, s1 });
  const otra: any = await cargarMinMax(B, bien, false);
  check('el Excel de A subido en B: los SKU no existen ahí (aislamiento)', otra.totalErrores === 2 && otra.cambios === 0, otra);
}

main().catch((e) => { fallos.push(`EXCEPCIÓN: ${e.message}`); console.error(e); })
  .finally(async () => {
    await limpiar().catch((e) => console.error('limpieza:', e.message));
    console.log(`\n${ok} OK, ${fallos.length} MAL${fallos.length ? ':\n - ' + fallos.join('\n - ') : ''}`);
    await closePool(); process.exit(fallos.length ? 1 : 0);
  });
