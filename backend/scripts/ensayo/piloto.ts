/**
 * FASE 8 — EL PILOTO: una empresa, un producto, un mes, cuadrado a mano.
 *
 *  1. Monta el mes con el ensayo de la fase 7 (DEJAR_DATOS=1): noviembre de
 *     2026, el CLAVO, una orden cerrada (A), otra abierta (C), ventas,
 *     devoluciones, ajustes y los dos puentes saldados.
 *  2. Genera el PAPEL DE TRABAJO de noviembre tal como lo baja el usuario.
 *  3. Lo EVALUA como Excel (un evaluador chico de las formulas que usa la hoja:
 *     + − × ÷, ROUND, IF, SUM, SUMIF) y comprueba que cada «Diferencia» es cero.
 *  4. Cuadra a mano entre hojas: material, mano de obra, terminados, produccion
 *     en proceso, puentes y costo de ventas, contra las cifras hechas a mano.
 *  5. Borra todo (SOLO_LIMPIAR=1 del ensayo de la fase 7).
 *
 *  Las cifras a mano (las mismas del ensayo de la fase 7):
 *    orden A: material $360.00, mano de obra 8 h × $70 = $560.00, cortadora
 *    1 h × $40 = $40.00 → costo real $960.00. Entro: $346.50 al estandar +
 *    $610.50 el ultimo lote + $3.00 de recorte = $960.00.
 *    Costo de ventas: (100 − 10) × 0.979592 = 88.16328 → $88.16.
 *
 *  Correr:  TS_NODE_TRANSPILE_ONLY=true npx ts-node scripts/ensayo/piloto.ts
 */
import * as path from 'path';
import * as dotenv from 'dotenv';
import { execSync } from 'child_process';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

import { query, closePool } from '../../src/config/database';
import { papelDeTrabajoExcel } from '../../src/modules/produccion/papel-trabajo.service';
import { ExcelJS } from '../../src/modules/nomina/estilo-excel';
import { revisionDeCierre, revisionesDelMes } from '../../src/modules/produccion/revision.service';

let ok = 0;
const fallos: string[] = [];
function check(nombre: string, cond: boolean, detalle = '') {
  if (cond) { ok++; console.log(`   OK  ${nombre}`); }
  else { fallos.push(`${nombre}${detalle ? ` — ${detalle}` : ''}`); console.log(`  MAL  ${nombre}  ${detalle}`); }
}
const cerca = (a: number, b: number, tol = 0.0000005) => Math.abs(a - b) <= tol;

// ---------------------------------------------------------------------------
// Un evaluador chico de las formulas de la hoja
// ---------------------------------------------------------------------------
type Val = number | string | Val[];
function evaluador(ws: ExcelJS.Worksheet) {
  const cache = new Map<string, Val>();
  const valor = (ref: string): Val => {
    if (cache.has(ref)) return cache.get(ref)!;
    const c = ws.getCell(ref).value as any;
    let v: Val;
    if (c && typeof c === 'object' && 'formula' in c) v = evaluar(String(c.formula));
    else if (typeof c === 'number') v = c;
    else if (c == null || c === '') v = 0;
    else v = String(c);
    cache.set(ref, v);
    return v;
  };
  const rango = (a: string, b: string): Val[] => {
    const [, ca, fa] = /^([A-Z]+)(\d+)$/.exec(a)!; const [, cb, fb] = /^([A-Z]+)(\d+)$/.exec(b)!;
    const out: Val[] = [];
    for (let f = Number(fa); f <= Number(fb); f++) {
      for (let k = ca.charCodeAt(0); k <= cb.charCodeAt(0); k++) out.push(valor(`${String.fromCharCode(k)}${f}`));
    }
    return out;
  };
  const num = (v: Val) => (typeof v === 'number' ? v : Number(v) || 0);
  const redondea = (x: number, d: number) => { const p = 10 ** d; return Math.sign(x) * Math.round(Number((Math.abs(x) * p).toFixed(9))) / p; };

  function evaluar(f: string): Val {
    const t = f.match(/"[^"]*"|[A-Z]+\d+:[A-Z]+\d+|[A-Z]+\(|[A-Z]+\d+|\d+(?:\.\d+)?|<>|>=|<=|[-+*/(),<>=]/g) || [];
    let i = 0;
    const ver = () => t[i]; const toma = () => t[i++];
    const expr = (): Val => {
      const a = suma();
      const op = ver();
      if (op && ['>', '<', '<>', '=', '>=', '<='].includes(op)) {
        toma(); const b = suma(); const x = num(a); const y = num(b);
        return ({ '>': x > y, '<': x < y, '<>': x !== y, '=': x === y, '>=': x >= y, '<=': x <= y } as any)[op] ? 1 : 0;
      }
      return a;
    };
    const suma = (): Val => {
      let a: Val = prod();      // un texto solo («SALE_OUT») sigue siendo texto
      while (ver() === '+' || ver() === '-') { const op = toma(); const b = num(prod()); a = op === '+' ? num(a) + b : num(a) - b; }
      return a;
    };
    const prod = (): Val => {
      let a: Val = unario();
      while (ver() === '*' || ver() === '/') { const op = toma(); const b = num(unario()); a = op === '*' ? num(a) * b : num(a) / b; }
      return a;
    };
    const unario = (): Val => (ver() === '-' ? (toma(), -num(unario())) : prim());
    const args = (): Val[] => {
      const xs: Val[] = [];
      /* Un rango va tal cual (no se suma ni se vuelve numero). */
      const uno = () => (/^[A-Z]+\d+:[A-Z]+\d+$/.test(ver() || '') ? prim() : expr());
      if (ver() !== ')') { xs.push(uno()); while (ver() === ',') { toma(); xs.push(uno()); } }
      toma();   // ')'
      return xs;
    };
    const prim = (): Val => {
      const x = toma()!;
      if (x === '(') { const v = expr(); toma(); return v; }
      if (/^\d/.test(x)) return Number(x);
      if (x.startsWith('"')) return x.slice(1, -1);
      if (x.includes(':')) { const [a, b] = x.split(':'); return rango(a, b); }
      if (x.endsWith('(')) {
        const fn = x.slice(0, -1); const a = args();
        if (fn === 'ROUND') return redondea(num(a[0]), num(a[1]));
        if (fn === 'IF') return num(a[0]) ? a[1] : a[2];
        if (fn === 'SUM') return (a[0] as Val[]).reduce((s: number, v) => s + num(v), 0);
        if (fn === 'SUMIF') {
          const crit = a[0] as Val[]; const sum = a[2] as Val[];
          return crit.reduce((s: number, v, k) => s + (v === a[1] ? num(sum[k]) : 0), 0);
        }
        throw new Error(`Función ${fn} no soportada`);
      }
      return valor(x);
    };
    return expr();
  }
  return { valor: (ref: string) => num(valor(ref)), texto: (ref: string) => String(valor(ref)) };
}

/** Los renglones de datos de una hoja (desde el 7 hasta antes de TOTALES). */
function renglones(ws: ExcelJS.Worksheet) {
  const xs: number[] = [];
  for (let f = 7; f <= ws.rowCount; f++) {
    const a = ws.getCell(`A${f}`).value;
    if (a === 'TOTALES' || a == null || a === '') break;
    xs.push(f);
  }
  return xs;
}

const ensayo7 = (env: Record<string, string>) => execSync(
  'npx ts-node scripts/ensayo/contabilidad-produccion.ts',
  { cwd: path.resolve(__dirname, '../..'), env: { ...process.env, TS_NODE_TRANSPILE_ONLY: 'true', ...env }, encoding: 'utf8' });

async function main() {
  console.log('\n=== FASE 8: EL PILOTO (un producto, un mes, cuadrado a mano) ===\n');
  console.log('--- 1. Se monta noviembre de 2026 con el ensayo de la fase 7 ---');
  const salida = ensayo7({ DEJAR_DATOS: '1' });
  const m = /DATOS DEJADOS A PROPOSITO \((\d+) bien, (\d+) mal\)/.exec(salida);
  check('el mes quedo montado y el ensayo de la fase 7 paso completo', !!m && m[2] === '0', m ? m[0] : salida.slice(-300));
  if (!m) return;

  const companyId = (await query<any>(
    `SELECT company_id FROM products WHERE sku = 'ENS-CP-CLAVO' LIMIT 1`)).rows[0].company_id;
  const cod = Object.fromEntries((await query<any>(
    `SELECT f.agrupador, a.codigo FROM accounting_cuentas_fijas f JOIN accounting_accounts a ON a.id = f.account_id
      WHERE f.company_id = $1 AND f.agrupador LIKE 'PROD\\_%'`, [companyId])).rows.map((x) => [x.agrupador, x.codigo]));

  console.log('\n--- 2. El papel de trabajo de noviembre ---');
  const { buffer, nombre } = await papelDeTrabajoExcel(companyId, 2026, 11);
  check('sale el Excel con su nombre', nombre === 'papel-trabajo-produccion-2026-11.xlsx' && buffer.length > 5000, `${nombre} ${buffer.length}`);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as any);
  const hojas = wb.worksheets.map((w) => w.name);
  check('trae las nueve hojas', JSON.stringify(hojas) === JSON.stringify(
    ['Léeme', 'Órdenes', 'Material', 'Mano de obra', 'Entregas', 'Pólizas', 'Puentes', 'Kardex', 'Cuadre']), hojas.join(', '));

  console.log('\n--- 3. Cada «Diferencia» da cero, evaluada como Excel ---');
  const O = wb.getWorksheet('Órdenes')!; const eo = evaluador(O); const ro = renglones(O);
  check('un producto, una orden cerrada en el mes', ro.length === 1 && /ENS-CP-CLAVO/.test(eo.texto(`B${ro[0]}`)), String(ro.length));
  const f0 = ro[0];
  check('LAS CIFRAS A MANO: material 360, mano de obra 560, cortadora 40',
    eo.valor(`F${f0}`) === 360 && eo.valor(`G${f0}`) === 560 && eo.valor(`H${f0}`) + eo.valor(`I${f0}`) === 40,
    `${eo.valor(`F${f0}`)} ${eo.valor(`G${f0}`)} ${eo.valor(`H${f0}`)} ${eo.valor(`I${f0}`)}`);
  check('costo real (formula) = $960.00', eo.valor(`J${f0}`) === 960, String(eo.valor(`J${f0}`)));
  check('entro 346.50 + 610.50 + 3.00 de recorte', eo.valor(`Q${f0}`) === 346.5 && eo.valor(`R${f0}`) === 610.5 && eo.valor(`K${f0}`) === 3);
  check('el unitario a mano = el de NEXO', eo.valor(`P${f0}`) === 0 && cerca(eo.valor(`N${f0}`), eo.valor(`O${f0}`)),
    `${eo.valor(`N${f0}`)} vs ${eo.valor(`O${f0}`)}`);
  check('el cierre cuadra a mano: real − entradas − anormal − variacion = 0', eo.valor(`T${f0}`) === 0, String(eo.valor(`T${f0}`)));

  const Mt = wb.getWorksheet('Material')!; const em = evaluador(Mt); const rm = renglones(Mt);
  check('material: cada insumo cuadra contra el kardex', rm.length > 0 && rm.every((f) => em.valor(`G${f}`) === 0),
    rm.map((f) => em.valor(`G${f}`)).join(','));
  const totMat = rm.reduce((s, f) => s + em.valor(`D${f}`), 0);

  const H = wb.getWorksheet('Mano de obra')!; const eh = evaluador(H); const rh = renglones(H);
  check('mano de obra: horas × tarifa = importe, dia por dia', rh.length > 0 && rh.every((f) => eh.valor(`H${f}`) === 0),
    rh.map((f) => eh.valor(`H${f}`)).join(','));
  const totMo = rh.reduce((s, f) => s + eh.valor(`F${f}`), 0);

  const E = wb.getWorksheet('Entregas')!; const ee = evaluador(E); const re = renglones(E);
  check('entregas: cantidad × unitario, a un centavo por entrada', re.length > 0 && re.every((f) => Math.abs(ee.valor(`H${f}`)) <= 0.01),
    re.map((f) => ee.valor(`H${f}`)).join(','));
  const totEnt = re.filter((f) => ee.texto(`C${f}`) !== 'MERMA').reduce((s, f) => s + ee.valor(`F${f}`), 0);

  const P = wb.getWorksheet('Pólizas')!; const ep = evaluador(P); const rp = renglones(P);
  const fT = 7 + rp.length;
  check('polizas: cargos − abonos = 0 (formula)', ep.valor(`F${fT + 1}`) === 0, String(ep.valor(`F${fT + 1}`)));
  const de = (codigo: string, col: 'F' | 'G', concepto?: RegExp) => rp
    .filter((f) => ep.texto(`D${f}`) === codigo && (!concepto || concepto.test(ep.texto(`C${f}`))))
    .reduce((s, f) => s + ep.valor(`${col}${f}`), 0);
  const delCierre = /orden/i;

  console.log('\n--- 4. El cuadre a mano entre hojas ---');
  check('1. MATERIAL: hoja Material = Ordenes = abono a materias primas',
    cerca(totMat, 360, 0.005) && cerca(de(cod.PROD_MP, 'G', delCierre), 360, 0.005), `${totMat} ${de(cod.PROD_MP, 'G', delCierre)}`);
  check('2. MANO DE OBRA: hoja Mano de obra = Ordenes = abono al puente', cerca(totMo, 560, 0.005)
    && cerca(de(cod.PROD_MO_APL, 'G', delCierre), 560, 0.005), `${totMo} ${de(cod.PROD_MO_APL, 'G', delCierre)}`);
  check('3. TERMINADOS: entregas = Q + R + K = cargo a terminados en la poliza de la orden',
    cerca(totEnt, 960, 0.005) && cerca(de(cod.PROD_TERM, 'F', delCierre), 960, 0.005), `${totEnt} ${de(cod.PROD_TERM, 'F', delCierre)}`);
  check('4. PRODUCCION EN PROCESO: cargos = abonos', cerca(de(cod.PROD_PEP, 'F'), de(cod.PROD_PEP, 'G'), 0.005),
    `${de(cod.PROD_PEP, 'F')} ${de(cod.PROD_PEP, 'G')}`);

  const Pu = wb.getWorksheet('Puentes')!; const epu = evaluador(Pu);
  check('5. PUENTES: los dos saldados, saldo al cierre $0.00', epu.valor('E7') === 0 && epu.valor('E8') === 0
    && epu.texto('F7') !== 'sin saldar' && epu.texto('F8') !== 'sin saldar', `${epu.valor('E7')} ${epu.valor('E8')}`);

  const K = wb.getWorksheet('Kardex')!; const ek = evaluador(K);
  let fk = 7; while (ek.texto(`B${fk}`) !== 'Costo de ventas (a mano): ventas − devoluciones' && fk < 200) fk++;
  check('6. COSTO DE VENTAS a mano (SUMIF del kardex) = $88.16, igual que NEXO',
    ek.valor(`F${fk}`) === 88.16 && ek.valor(`F${fk + 2}`) === 0, `${ek.valor(`F${fk}`)} dif ${ek.valor(`F${fk + 2}`)}`);
  check('y la poliza del mes lo carga al costo de ventas', cerca(de(cod.PROD_COSTO_VENTA, 'F'), 88.16, 0.005), String(de(cod.PROD_COSTO_VENTA, 'F')));

  const Cu = wb.getWorksheet('Cuadre')!; const ec = evaluador(Cu); const rc = renglones(Cu);
  check('la hoja Cuadre dice Si en cada orden', rc.length === 1 && rc.every((f) => ec.texto(`I${f}`) === 'Sí'));
  let fp = 7; while (!/Producción en proceso al cierre/.test(ec.texto(`A${fp}`)) && fp < 100) fp++;
  check('produccion en proceso al cierre: $0.00', ec.valor(`F${fp}`) === 0, String(ec.valor(`F${fp}`)));
  /* La orden C saco su material HOY (diciembre): en noviembre no existia. */
  check('el material de la orden abierta (C), sacado en diciembre, no cuenta en noviembre', ec.valor(`F${fp + 1}`) === 0,
    String(ec.valor(`F${fp + 1}`)));

  console.log('\n--- 5. La revision del cierre (A4 y A5) contra la base ---');
  const mesRev = await revisionesDelMes(companyId, 2026, 11);
  check('la revision de noviembre trae la orden A', mesRev.ordenes.length === 1 && mesRev.ordenes[0].folio === eo.texto(`A${f0}`),
    JSON.stringify(mesRev.ordenes.map((o: any) => o.folio)));
  const rev: any = await revisionDeCierre(companyId, mesRev.ordenes[0].ordenId);
  const folioB = (await query<any>(
    `SELECT o.folio FROM ordenes_produccion o JOIN products p ON p.id = o.product_id
      WHERE p.sku = 'ENS-CP-CLAVO' AND o.estado = 'CERRADA' AND o.cerrada_at < '2026-11-01'`)).rows[0]?.folio;
  check('A4: A se compara con B, la de octubre, de la misma receta', rev.desviacion.hayAnterior && rev.desviacion.anterior.folio === folioB,
    `${rev.desviacion.anterior?.folio} vs ${folioB}`);
  check('A4: los factores suman exacto el cambio del unitario', rev.desviacion.sumaFactores === rev.desviacion.cambioPorPieza,
    `${rev.desviacion.sumaFactores} vs ${rev.desviacion.cambioPorPieza}`);
  check('A4: el unitario de la revision es el de la foto del cierre', cerca(Number(rev.desviacion.unitario), eo.valor(`O${f0}`), 0.0000015),
    `${rev.desviacion.unitario} vs ${eo.valor(`O${f0}`)}`);
  check('A4: lo dice en palabras', new RegExp(`contra ${folioB} \\(cerrada el 15/10/2026\\)`).test(rev.desviacion.frase), rev.desviacion.frase);
  check('A5: con un solo lote antes todavia no hay patron de merma', rev.merma.suficiente === false && /se necesitan 3/.test(rev.merma.frase),
    rev.merma.frase);
}

main()
  .catch((e) => { console.error('\nEl piloto reviento:', e); fallos.push(`reventó: ${e.message}`); })
  .finally(async () => {
    try { ensayo7({ SOLO_LIMPIAR: '1' }); console.log('\n(datos del ensayo borrados)'); }
    catch (e: any) { console.error('No se pudo limpiar:', e.message); process.exitCode = 1; }
    console.log('\n' + '='.repeat(60));
    if (fallos.length === 0) console.log(`Todo bien: ${ok} comprobaciones.`);
    else { console.log(`${ok} bien, ${fallos.length} MAL:`); fallos.forEach((f) => console.log(`  - ${f}`)); process.exitCode = 1; }
    await closePool();
  });
