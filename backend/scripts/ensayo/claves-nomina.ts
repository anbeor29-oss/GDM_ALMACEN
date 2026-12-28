/**
 * Ensayo de las claves de nomina y del subsidio contra Postgres de verdad.
 *
 *  Lleva una quincena y un pago a asimilados desde la captura hasta la poliza y el SBC,
 *  comprobando lo que jest no ve porque ahi la base es de mentira:
 *
 *    · el subsidio baja el ISR y no aparece en el neto, ni al cerrar ni en el reporte
 *    · el credito INFONAVIT se timbra en 009 y su seguro en 004, y se asientan juntos
 *    · un recibo cerrado con las claves viejas se timbra con las nuevas sin tocar lo guardado
 *    · uno ya timbrado se queda como lo tiene el SAT, y se asienta por lo que quiso decir
 *    · lo que el SAT va a rechazar no se manda
 *    · el SBC avisa de lo que nadie clasifico, y cada empresa clasifica lo suyo
 *
 *  NO TIMBRA: el PAC esta sustituido por uno de mentira que solo guarda lo que recibe.
 *
 *  Correr:   npx ts-node scripts/ensayo/claves-nomina.ts           monta, comprueba y limpia
 *            npx ts-node scripts/ensayo/claves-nomina.ts montar    lo deja para verlo en pantalla
 *            npx ts-node scripts/ensayo/claves-nomina.ts viejos    ademas, con recibos como los de antes
 *            npx ts-node scripts/ensayo/claves-nomina.ts limpiar   lo quita
 */

import * as path from 'path';
import * as dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

import * as XLSX from 'xlsx';
import { query, closePool } from '../../src/config/database';
import { textoDePdf } from '../../src/modules/compliance/texto-pdf';
import * as pac from '../../src/modules/pac/pac.service';
import { calcular, guardarCaptura } from '../../src/modules/nomina/prenomina.service';
import { cerrarPeriodo, timbrarRecibo, xmlDelRecibo } from '../../src/modules/nomina/cierre.service';
import { asignarCuentaConcepto } from '../../src/modules/nomina/conceptos-cuenta.service';
import { generarExcel } from '../../src/modules/nomina/prenomina-excel.service';
import { generarListaDeRaya } from '../../src/modules/nomina/lista-de-raya.service';
import { generarReciboPDF } from '../../src/modules/nomina/pdf-recibo.service';
import { proponerDesdeXml } from '../../src/modules/nomina/importar-xml.service';
import { armarPolizaPeriodo } from '../../src/modules/nomina/nomina-poliza.service';
import * as reportes from '../../src/modules/nomina/reportes.service';
import * as sbc from '../../src/modules/nomina/sbc-bimestral.service';

const enviados: string[] = [];
(pac as any).timbrarXml = async (_empresa: string, xml: string) => {
  enviados.push(xml);
  return { success: true, uuid: `ENSAYO-CLAVES-${enviados.length}`, xml_stamped: `${xml}<!-- sellado -->` };
};

let ok = 0;
const fallos: string[] = [];
function check(nombre: string, cond: boolean, detalle: any = '') {
  if (cond) { ok++; console.log(`   OK  ${nombre}`); }
  else {
    const d = typeof detalle === 'string' ? detalle : JSON.stringify(detalle);
    fallos.push(`${nombre}${d ? ` — ${d}` : ''}`); console.log(`  MAL  ${nombre}  ${d}`);
  }
}
async function rechaza(nombre: string, f: () => Promise<any>, patron: RegExp) {
  try { await f(); check(nombre, false, 'no lo rechazo'); }
  catch (e: any) { check(nombre, patron.test(e.message), e.message); }
}
const cent = (n: any) => Math.round(Number(n) * 100);

/* Gente inventada: ni los nombres ni las claves son de nadie. */
const GENTE = [
  { num: 'ENS-1', nombre: 'UNO',    sd: 600, infonavit: true },
  { num: 'ENS-2', nombre: 'DOS',    sd: 350, infonavit: false },
  { num: 'ENS-3', nombre: 'TRES',   sd: 500, infonavit: false },
  { num: 'ENS-4', nombre: 'CUATRO', sd: 700, infonavit: false },
];
const ANIO = 2026, BIMESTRE = 2;
const CUENTAS: Array<[string, string, string]> = [
  ['PERCEPCION', '001', '601.01'], ['PERCEPCION', '005', '601.19'], ['PERCEPCION', '028', '601.10'],
  ['PERCEPCION', '029', '601.14'], ['PERCEPCION', '039', '601.25'], ['PERCEPCION', '054', '601.09'],
  /* Cuentas de pasivo que tienen todos los catalogos: aqui importa que sean distintas, no cuales. */
  ['DEDUCCION', '001', '211.01'], ['DEDUCCION', '002', '215.01'], ['DEDUCCION', '004', '215.02'],
  ['DEDUCCION', 'INFONAVIT', '211.03'], ['NETO', 'NETO', '215.03'],
];

/** La primera empresa sin nomina que tenga esas cuentas, y otra cualquiera para comparar. */
async function empresas() {
  const r = await query<any>(
    `SELECT c.id, c.rfc, c.business_name, (SELECT u.id FROM users u WHERE u.company_id = c.id LIMIT 1) AS usuario,
            NOT EXISTS (SELECT 1 FROM nomina_empleados e WHERE e.company_id = c.id AND e.num_empleado NOT LIKE 'ENS-%')
            AND (SELECT COUNT(DISTINCT a.codigo) FROM accounting_accounts a
                  WHERE a.company_id = c.id AND a.permite_movimientos AND a.codigo = ANY($1::text[])) = $2 AS sirve
       FROM companies c WHERE c.deleted_at IS NULL ORDER BY c.created_at`,
    [[...CUENTAS.map((c) => c[2]), '601.31'], new Set([...CUENTAS.map((c) => c[2]), '601.31']).size]);
  const e = r.rows.find((x: any) => x.sirve), otra = r.rows.find((x: any) => x !== e);
  if (!e || !otra) throw new Error('hace falta una empresa sin nomina, con su catalogo de cuentas, y otra mas');
  return [e, otra] as Array<{ id: string; rfc: string; business_name: string; usuario: string }>;
}

async function limpiar(companyId: string, otra: string) {
  await query(`DELETE FROM cfdi_recibidos WHERE company_id = $1 AND uuid ILIKE 'ENSAYO-CLAVES-%'`, [companyId]);
  await query(`DELETE FROM nomina_periodos WHERE company_id = $1 AND concepto LIKE 'ENSAYO CLAVES%'`, [companyId]);
  await query(`DELETE FROM nomina_empleados WHERE company_id = $1 AND num_empleado LIKE 'ENS-%'`, [companyId]);
  await query(`DELETE FROM nomina_puestos WHERE company_id = $1 AND nombre = 'ENSAYO CLAVES OPERADOR'`, [companyId]);
  await query(`DELETE FROM nomina_concepto_cuenta WHERE company_id = $1`, [companyId]);
  await query(`DELETE FROM nomina_sbc_clasificacion WHERE company_id = ANY($1::uuid[])`, [[companyId, otra]]);
}

/** Solo sobre una empresa sin nomina: el ensayo borra las cuentas de concepto y la clasificacion. */
async function exigirVacia(companyId: string, otra: string) {
  const r = await query<any>(
    `SELECT (SELECT COUNT(*) FROM nomina_empleados WHERE company_id = $1 AND num_empleado NOT LIKE 'ENS-%')::int AS gente,
            (SELECT COUNT(*) FROM nomina_empleados WHERE company_id = $1 AND num_empleado LIKE 'ENS-%')::int AS ensayo,
            (SELECT COUNT(*) FROM nomina_concepto_cuenta WHERE company_id = $1)::int AS cuentas,
            (SELECT COUNT(*) FROM nomina_sbc_clasificacion WHERE company_id = ANY($2::uuid[]))::int AS sbc,
            (SELECT COUNT(*) FROM cfdi_recibidos WHERE company_id = $1 AND tipo_comprobante = 'N' AND direccion = 'emitidos'
                AND uuid NOT ILIKE 'ENSAYO-CLAVES-%' AND fecha_emision::date BETWEEN '2026-03-01' AND '2026-04-30')::int AS cfdi`,
    [companyId, [companyId, otra]]);
  const x = r.rows[0];
  if (x.gente > 0 || x.cfdi > 0 || (x.ensayo === 0 && (x.cuentas > 0 || x.sbc > 0))) {
    throw new Error(`la empresa tiene nomina de verdad (${JSON.stringify(x)}): el ensayo no la toca`);
  }
}

async function montar(companyId: string) {
  const id: Record<string, string> = {};
  /* Con registro patronal el SAT pide la clase de riesgo del puesto (NOM44). */
  const puesto = (await query<any>(
    `INSERT INTO nomina_puestos (company_id, nombre, riesgo_puesto) VALUES ($1, 'ENSAYO CLAVES OPERADOR', '1') RETURNING id`,
    [companyId])).rows[0].id as string;
  for (const [i, g] of GENTE.entries()) {
    const r = await query<any>(
      `INSERT INTO nomina_empleados
         (company_id, num_empleado, nombre, apellido_pat, rfc, curp, nss, codigo_postal, tipo_jornada, puesto,
          fecha_ingreso, periodicidad_pago, entidad_federativa, salario_diario, salario_diario_integrado,
          tiene_infonavit, infonavit_tipo_descuento, infonavit_descuento, infonavit_seguro_danos, puesto_id)
       VALUES ($1,$2,$3,'ENSAYO',$4,$5,$6,'44100','01','Operador','2024-01-15','04','JAL',$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [companyId, g.num, g.nombre, `XEXA80010${i + 1}AA1`, `XEXA80010${i + 1}HJCXXX0${i + 1}`, `1234567890${i}`,
       g.sd, Math.round(g.sd * 1.0493 * 100) / 100, g.infonavit,
       g.infonavit ? 'cuota_fija' : null, g.infonavit ? 1000 : null, g.infonavit ? 1 : 0, puesto]);
    id[g.num] = r.rows[0].id;
  }
  const periodo = async (tipo: string, numero: number, asimilados: boolean) => (await query<any>(
    `INSERT INTO nomina_periodos (company_id, anio, tipo, numero, fecha_inicio, fecha_fin, fecha_pago, dias, concepto, es_asimilados)
     VALUES ($1,$2,$3,$4,'2026-12-16','2026-12-31','2026-12-30',15,$5,$6) RETURNING id`,
    [companyId, ANIO, tipo, numero, `ENSAYO CLAVES ${asimilados ? 'ASIMILADOS' : 'QUINCENA'}`, asimilados])).rows[0].id as string;
  const quincena = await periodo('QUINCENAL', 24, false);
  const especial = await periodo('ESPECIAL', 98, true);
  await query(`INSERT INTO nomina_periodo_empleados (periodo_id, empleado_id) VALUES ($1,$2)`, [especial, id['ENS-4']]);
  /* Por el mismo camino que la pantalla: si un concepto no se puede asignar ahi, aqui truena. */
  for (const [grupo, clave, cuenta] of CUENTAS) {
    if (!await asignarCuentaConcepto(companyId, grupo, clave, cuenta)) {
      throw new Error(`la pantalla no deja ponerle cuenta a ${grupo} ${clave}`);
    }
  }
  return { id, quincena, especial };
}
type Montado = Awaited<ReturnType<typeof montar>>;

const captura = (m: Montado): any[] => [
  { empleadoId: m.id['ENS-1'], otrosIngresos: [
    { clave: '029', importe: 800 }, { clave: '054', importe: 1200, gravadoManual: 600 }, { clave: '005', importe: 500, gravadoManual: 0 }],
    otrasDeducciones: [{ clave: '004', concepto: 'Botas', importe: 285 }] },
  { empleadoId: m.id['ENS-3'], otrosIngresos: [{ clave: '039', importe: 4000 }], otrasDeducciones: [] },
];
const capturaAsimilado = (m: Montado): any[] => [
  { empleadoId: m.id['ENS-4'], otrosIngresos: [{ clave: '028', importe: 7000 }, { clave: '050', importe: 1000 }], otrasDeducciones: [] },
];

/** Deja el recibo como lo guardaba NEXO antes del 28/12/2026: claves viejas en el desglose y en el XML. */
async function envejecer(reciboId: string) {
  const { rows: [r] } = await query<any>(`SELECT percepciones, deducciones, xml_pretimbre FROM nomina_recibos WHERE id = $1`, [reciboId]);
  const perc = r.percepciones.map((p: any) => (p.clave === '029' ? { ...p, clave: '015' } : p));
  const ded = r.deducciones.map((d: any) => (d.clave === '009' ? { ...d, clave: '004' } : d));
  const xml = r.xml_pretimbre.replace('TipoPercepcion="029" Clave="P029"', 'TipoPercepcion="015" Clave="P015"')
    .replace('TipoDeduccion="009" Clave="D009"', 'TipoDeduccion="004" Clave="D004"');
  await query(`UPDATE nomina_recibos SET percepciones = $2::jsonb, deducciones = $3::jsonb, xml_pretimbre = $4 WHERE id = $1`,
    [reciboId, JSON.stringify(perc), JSON.stringify(ded), xml]);
}
const claves = (xml: string) => [...xml.matchAll(/Tipo(Percepcion|Deduccion)="(\w+)"[^>]*Concepto="([^"]*)"/g)].map((m) => `${m[1][0]}${m[2]} ${m[3]}`);
const huella = async (id: string) => JSON.stringify((await query<any>(
  `SELECT percepciones, deducciones, xml_pretimbre, neto FROM nomina_recibos WHERE id = $1`, [id])).rows[0]);

async function comprobar(e: { id: string; rfc: string; usuario: string }, otra: string, m: Montado) {
  console.log('\n1. La prenomina');
  const pre = await calcular(e.id, m.quincena, { captura: captura(m) });
  const de = (num: string) => pre.renglones.find((r) => r.num_empleado === num)!;
  const uno = de('ENS-1'), dos = de('ENS-2'), tres = de('ENS-3');
  check('el neto de cada quien es percepciones menos deducciones',
    pre.renglones.every((r) => cent(r.neto) === cent(r.totalPercepciones) - cent(r.totalDeducciones)));
  check('quien gana 350 al dia tiene subsidio, y no se le suma', dos.subsidio > 0 && cent(dos.neto) === cent(dos.ingresos) - cent(dos.egresos), dos.subsidio);
  check('INFONAVIT: credito en 009 y seguro en 004',
    ['009 Crédito INFONAVIT', '004 Seguro de daños INFONAVIT'].every((k) => uno.deducciones.some((d) => `${d.clave} ${d.concepto}` === k)), uno.deducciones);
  check('el descanso laborado respeta lo gravado que se capturo',
    uno.percepciones.some((p) => p.clave === '054' && p.gravado === 600 && p.exento === 600), uno.percepciones);
  /* Desde el 28/12/2026 la 039 lleva su nodo JubilacionPensionRetiro: ya no impide timbrar. */
  check('la jubilacion ya no impide timbrar', tres.faltantes.length === 0 && uno.faltantes.length === 0, [tres.faltantes, tres.avisos, uno.faltantes]);

  console.log('\n2. Los archivos');
  const excel = await generarExcel(e.id, m.quincena, captura(m));
  const textoDe = (b: Buffer) => { const w = XLSX.read(b); return w.SheetNames.map((n) => XLSX.utils.sheet_to_csv(w.Sheets[n])).join('\n'); };
  check('el Excel ya no la marca como pendiente', !textoDe(excel.buffer).includes('jubilación'));
  const raya = await generarListaDeRaya(e.id, m.quincena, captura(m));
  const hoja = XLSX.read(raya.buffer).Sheets['Lista de Raya'];
  const filas = XLSX.utils.sheet_to_json<any[]>(hoja, { header: 1, raw: true });
  const cols = (filas.find((f) => f[0] === '#') || []).map((c: any) => String(c).replace(/\s+/g, ' '));
  const filaUno = filas.find((f) => String(f[1] || '').startsWith('UNO')) || [];
  const infonavit = uno.deducciones.filter((d) => /INFONAVIT/.test(d.concepto)).reduce((a, d) => a + d.importe, 0);
  check('la columna INFONAVIT de la lista de raya junta el credito y el seguro',
    cent(filaUno[cols.indexOf('INFONAVIT')]) === cent(infonavit) && infonavit > 500, [cols, filaUno]);
  const otras = cols.findIndex((c: string) => /OTROS DESC/i.test(c));
  check('y la 004 trae solo las botas', otras > 0 && cent(filaUno[otras]) === 28500, [cols, filaUno]);

  console.log('\n3. El cierre');
  await cerrarPeriodo(e.id, m.quincena, captura(m), e.usuario);
  await cerrarPeriodo(e.id, m.especial, capturaAsimilado(m), e.usuario);
  const { rows: rec } = await query<any>(
    `SELECT id, num_empleado, percepciones, deducciones, total_otros_pagos, subsidio_aplicado, neto, xml_pretimbre
       FROM nomina_recibos WHERE periodo_id = ANY($1::uuid[]) ORDER BY num_empleado, total_percepciones`, [[m.quincena, m.especial]]);
  const r1 = rec.find((r: any) => r.num_empleado === 'ENS-1'), r2 = rec.find((r: any) => r.num_empleado === 'ENS-2');
  const r3 = rec.find((r: any) => r.num_empleado === 'ENS-3');
  const asim = rec.find((r: any) => r.percepciones[0]?.clave === '046');
  check('otros pagos en cero y el subsidio guardado aparte',
    rec.every((r: any) => Number(r.total_otros_pagos) === 0) && cent(r2.subsidio_aplicado) === cent(dos.subsidio), rec.map((r: any) => [r.total_otros_pagos, r.subsidio_aplicado]));
  check('Total del XML = SubTotal menos Descuento', rec.every((r: any) => {
    const a = (k: string) => cent((new RegExp(` ${k}="([\\d.]+)"`).exec(r.xml_pretimbre) || [])[1]);
    return a('Total') === a('SubTotal') - a('Descuento');
  }));
  check('el asimilado sale en un renglon, 046, todo gravado',
    asim && claves(asim.xml_pretimbre).filter((c) => c[0] === 'P').join() === 'P046 Ingresos asimilados a salarios' && asim.percepciones[0].gravado === 8000, asim?.percepciones);
  for (const r of rec) if (cent(r.neto) && (await xmlDelRecibo(e.id, r.id)).xml !== r.xml_pretimbre) check(`el XML de ${r.num_empleado} se movio sin motivo`, false);
  const subsidioDelReporte = async () =>
    cent((await reportes.isr(e.id, { anio: ANIO, tipo: 'QUINCENAL', desde: 24, hasta: 24 })).totales.subsidio);
  const subsidio = pre.renglones.reduce((a, r) => a + cent(r.subsidio), 0);
  check('el reporte de ISR sigue diciendo cuanto subsidio hubo', subsidio > 0 && await subsidioDelReporte() === subsidio, [subsidio, await subsidioDelReporte()]);

  console.log('\n4. Un recibo cerrado antes del cambio');
  await envejecer(r1.id);
  const antes = await huella(r1.id);
  const visto = await xmlDelRecibo(e.id, r1.id);
  check('se ve con las claves de hoy', ['P029 Vales de despensa', 'D009 Crédito INFONAVIT', 'D004 Seguro de daños INFONAVIT', 'D004 Botas']
    .every((k) => claves(visto.xml).includes(k)) && !/TipoPercepcion="015"/.test(visto.xml), claves(visto.xml));
  const pdf = await textoDePdf((await generarReciboPDF(e.id, r1.id)).buffer);
  check('el PDF tambien', /029\s+Vales de despensa/.test(pdf) && !/015\s+Vales/.test(pdf), pdf.slice(0, 900));
  check('y lo guardado no se toco', await huella(r1.id) === antes);
  /* Antes un asimilado salia con sus conceptos sueltos, y con la clave vieja de las comisiones. */
  await query(`UPDATE nomina_recibos SET percepciones = $2::jsonb WHERE id = $1`, [asim.id, JSON.stringify([
    { clave: '046', concepto: 'Comisiones', importe: 7000, gravado: 7000, exento: 0 },
    { clave: '050', concepto: 'Viáticos', importe: 1000, gravado: 1000, exento: 0 }])]);
  const vistoAsim = await xmlDelRecibo(e.id, asim.id);
  check('el de asimilados sale como lo pide la guia: todo junto en 046', vistoAsim.xml === asim.xml_pretimbre, claves(vistoAsim.xml));
  const pdfAsim = await textoDePdf((await generarReciboPDF(e.id, asim.id)).buffer);
  check('y su PDF igual', /046\s+Ingresos asimilados a salarios/.test(pdfAsim) && !/Comisiones|Viáticos/.test(pdfAsim), pdfAsim.slice(0, 900));

  console.log('\n5. El timbrado (con un PAC de mentira)');
  check('la jubilacion sale con su nodo de una exhibicion',
    /<nomina12:JubilacionPensionRetiro TotalUnaExhibicion="4000.00"/.test((await xmlDelRecibo(e.id, r3.id)).xml));
  /* Lo que el SAT rechazaria se detiene antes del PAC: unas horas extra sin su desglose. */
  const perc3 = (await query<any>(`SELECT percepciones FROM nomina_recibos WHERE id = $1`, [r3.id])).rows[0].percepciones;
  await query(`UPDATE nomina_recibos SET percepciones = $2::jsonb WHERE id = $1`, [r3.id, JSON.stringify([
    ...perc3, { clave: '019', concepto: 'Horas extras', importe: 300, gravado: 150, exento: 150 }])]);
  await rechaza('las horas extra sin desglose no se mandan', () => timbrarRecibo(e.id, r3.id), /Horas extra \(019\) sin el desglose/);
  await query(`UPDATE nomina_recibos SET percepciones = $2::jsonb WHERE id = $1`, [r3.id, JSON.stringify(perc3)]);
  await query(`UPDATE nomina_recibos SET total_otros_pagos = 100, subsidio_aplicado = NULL, neto = neto + 100 WHERE id = $1`, [r2.id]);
  await rechaza('el que se cerro con el subsidio sumado tampoco', () => timbrarRecibo(e.id, r2.id), /\$100\.00 de subsidio/);
  check('el PAC no recibio nada', enviados.length === 0, enviados.length);
  check('el reporte de ISR cuenta tambien el subsidio de los recibos de antes',
    await subsidioDelReporte() === subsidio - cent(r2.subsidio_aplicado) + 10000, await subsidioDelReporte());
  await timbrarRecibo(e.id, r1.id);
  check('el viejo se manda con las claves de hoy', enviados.length === 1 && enviados[0] === visto.xml);
  const t = (await query<any>(`SELECT estatus, uuid, xml_timbrado, percepciones, xml_pretimbre FROM nomina_recibos WHERE id = $1`, [r1.id])).rows[0];
  check('se guarda el sellado, y el desglose y el pretimbre quedan como estaban',
    t.uuid === 'ENSAYO-CLAVES-1' && t.xml_timbrado === `${visto.xml}<!-- sellado -->` &&
    t.percepciones.some((p: any) => p.clave === '015') && /TipoPercepcion="015"/.test(t.xml_pretimbre), t.estatus);
  await timbrarRecibo(e.id, asim.id);
  check('el de asimilados se manda igual que como se ve', enviados[1] === asim.xml_pretimbre);

  console.log('\n6. La poliza');
  let pol = await armarPolizaPeriodo(e.id, m.quincena);
  const lado = (cod: string, k: 'cargo' | 'abono') => pol.lineas.filter((l) => l.codigo === cod).reduce((a, l) => a + cent(l[k] || 0), 0);
  check('la despensa del recibo viejo va a su cuenta', lado('601.14', 'cargo') === 80000, pol.lineas);
  check('el credito y el seguro, juntos en 211.03; las botas, aparte',
    lado('211.03', 'abono') === cent(infonavit) && lado('215.02', 'abono') === 28500 && pol.lineas.filter((l) => l.codigo === '211.03').length === 1, pol.lineas);
  check('solo falta la cuenta del subsidio, por el recibo que lo trae sumado',
    pol.faltantes.map((f: any) => f.clave).join() === 'SUBSIDIO', pol.faltantes);
  await query(`UPDATE nomina_recibos SET total_otros_pagos = 0, neto = neto - 100 WHERE id = $1`, [r2.id]);
  pol = await armarPolizaPeriodo(e.id, m.quincena);
  check('sin subsidio pagado cuadra y no pide esa cuenta', pol.cuadra && pol.faltantes.length === 0, pol.faltantes);
  pol = await armarPolizaPeriodo(e.id, m.especial);
  check('a un pago de asimilados de antes se le respeta la cuenta de cada concepto',
    pol.faltantes.map((f: any) => f.clave).join() === '050' && lado('601.10', 'cargo') === 700000, pol.lineas);
  await query(`UPDATE nomina_recibos SET percepciones = $2::jsonb WHERE id = $1`, [asim.id, JSON.stringify(asim.percepciones)]);
  pol = await armarPolizaPeriodo(e.id, m.especial);
  check('a los de ahora les pide la cuenta de la 046', pol.faltantes.map((f: any) => f.clave).join() === '046', pol.faltantes);
  await asignarCuentaConcepto(e.id, 'PERCEPCION', '046', '601.31');
  pol = await armarPolizaPeriodo(e.id, m.especial);
  check('y con ella cuadra', pol.cuadra && lado('601.31', 'cargo') === 800000, pol.lineas);

  console.log('\n7. El SBC del bimestre');
  const cfdi = (uuid: string, xml: string) => query(
    `INSERT INTO cfdi_recibidos (company_id, rfc_propietario, uuid, direccion, tipo_comprobante, estado_sat, fecha_emision, xml)
     VALUES ($1,$2,$3,'emitidos','N','Vigente','2026-03-30',$4)`, [e.id, e.rfc, uuid, xml]);
  /* El que quedo timbrado con la clave vieja en el SAT, y uno de otro sistema con la misma clave. */
  await cfdi('ensayo-claves-1', t.xml_pretimbre);
  let s = await sbc.calcular(e.id, ANIO, BIMESTRE);
  check('avisa del descanso laborado, que nadie ha clasificado, y de nada mas',
    /054 Días de descanso laborados \(\$1,200\.00\)/.test(s.aviso) && !/015|029|005/.test(s.aviso) && s.filas.length === 0, s.aviso);
  await cfdi('ENSAYO-CLAVES-AJENO', t.xml_pretimbre);
  s = await sbc.calcular(e.id, ANIO, BIMESTRE);
  check('en el de otro sistema la 015 si es becas', /015 Becas para trabajadores y\/o hijos \(\$800\.00\)/.test(s.aviso), s.aviso);
  const lista = await sbc.guardarIntegracion(e.id, '054', true, e.usuario);
  check('la clasificacion se guarda', lista.find((c) => c.clave === '054')?.integra === true);
  s = await sbc.calcular(e.id, ANIO, BIMESTRE);
  check('y entra al calculo', s.filas.length === 1 && s.filas[0].variableIntegrable === 2400 && !s.aviso.includes('054'), s);
  await sbc.guardarIntegracion(e.id, '029', true, e.usuario);
  const mia = await sbc.listarIntegracion(e.id), suya = await sbc.listarIntegracion(otra);
  const en = (l: any[], c: string) => l.find((x) => x.clave === c)?.integra;
  check('lo que dice una empresa manda sobre el criterio general', en(mia, '029') === true);
  check('y no le cambia nada a la otra', en(suya, '029') === false && en(suya, '054') === null, [en(suya, '029'), en(suya, '054')]);
  check('el fondo de ahorro y el seguro de vida conservan el criterio que tenian juntos', en(suya, '005') === false && en(suya, '011') === false);

  console.log('\n8. Importar un recibo');
  const det = (deducciones: any[]) => ({ type: 'CFDI_NOMINA', emisor: { rfc: e.rfc }, receptor: { rfc: 'XEXA800109AA1' },
    nomina: { trabajador: { nombre: 'NUEVO ENSAYO' }, percepciones: [], deducciones } });
  const avisos = async (d: any[]) => (await proponerDesdeXml(e.id, det(d))).avisos.join(' ');
  check('avisa del credito INFONAVIT que viene en 009', /INFONAVIT o de vivienda \(Crédito \$700\.00\)/.test(await avisos([{ tipo: '009', concepto: 'Crédito', importe: 700 }])));
  check('y no toma por INFONAVIT cualquier «Otros»', !/vivienda/.test(await avisos([{ tipo: '004', concepto: 'Botas', importe: 285 }])));
}

async function main() {
  const que = process.argv[2] || 'todo';
  const [e, otra] = await empresas();
  console.log(`\n=== ENSAYO: claves de nomina y subsidio (${que}) · ${e.business_name} ===`);
  await exigirVacia(e.id, otra.id);
  await limpiar(e.id, otra.id);
  if (que === 'limpiar') { console.log('limpio'); return; }
  if (que === 'montar' || que === 'viejos') {
    const m = await montar(e.id);
    await guardarCaptura(e.id, m.quincena, captura(m), e.usuario);
    await guardarCaptura(e.id, m.especial, capturaAsimilado(m), e.usuario);
    if (que === 'viejos') {
      await cerrarPeriodo(e.id, m.quincena, captura(m), e.usuario);
      const { rows } = await query<any>(`SELECT id, num_empleado FROM nomina_recibos WHERE periodo_id = $1`, [m.quincena]);
      const id = (n: string) => rows.find((r: any) => r.num_empleado === n).id;
      await envejecer(id('ENS-1'));
      await query(`UPDATE nomina_recibos SET uuid = 'ENSAYO-CLAVES-1', estatus = 'TIMBRADO', timbrado_at = NOW(), xml_timbrado = xml_pretimbre WHERE id = $1`, [id('ENS-1')]);
      await query(`UPDATE nomina_recibos SET total_otros_pagos = subsidio_aplicado, neto = neto + subsidio_aplicado, subsidio_aplicado = NULL WHERE id = $1`, [id('ENS-2')]);
      await asignarCuentaConcepto(e.id, 'PERCEPCION', '012', '601.10');
    }
    console.log('quincena', m.quincena, '· asimilados', m.especial);
    return;
  }
  try {
    await comprobar(e, otra.id, await montar(e.id));
  } finally {
    await limpiar(e.id, otra.id);
  }
  console.log(`\n${ok} de ${ok + fallos.length} comprobaciones bien`);
  if (fallos.length) { console.log('\nFALLOS:'); fallos.forEach((f) => console.log(' ·', f)); process.exitCode = 1; }
}

main().catch((e) => { console.error('ERROR', e.message); process.exitCode = 1; }).finally(() => closePool());
