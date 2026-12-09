/**
 * reportes-export — Excel y PDF de los reportes de Contabilidad, con el
 * encabezado de la casa (empresa · nombre del reporte · fecha), igual que el de
 * Nómina que pidió el usuario.
 *
 * El Excel reusa los helpers de `nomina/estilo-excel` (misma paleta, para que
 * todo salga parejo); el PDF reusa `utils/reporte-pdf`. Los DATOS salen del
 * mismo motor que ya alimenta la pantalla (`periodos.service`), así que el
 * archivo dice exactamente lo que se ve.
 */

import { query } from '../../config/database';
import { NotFoundError } from '../../middleware/errorHandler';
import { balanzaDelPeriodo, auxiliarDeCuenta, contextoDelPeriodo, nombreMes } from './periodos.service';
import { situacionFinanciera, resultadoIntegral, juegoCompleto,
  flujoEfectivo, cambiosCapital, razones } from './estados-financieros.service';
import {
  ExcelJS, C, titulo, dato, encabezado, celda, totales, anchos, aBuffer,
} from '../nomina/estilo-excel';
import { reporteTablaPdf, ColumnaPdf } from '../../utils/reporte-pdf';
import { fechaMx, fechaHoraMx } from '../../utils/fecha-mx';
import { listarCuentas } from './catalogo.service';
import { cedulaIva, cedulaIsrPF, cedulaResico, cedulaPM601, cedulaPlataformas,
  cedulaCapituloXAnual, type OrigenCedula } from './cedulas-fiscales.service';
import { cedulaRetenciones } from './retenciones.service';
import { CONCEPTOS_RETENCION } from './retenciones-xml';
import { FACTOR_ESCALON_78B, FACTOR_RECORTE_78B, FACTOR_PERDIDAS } from './lisr-2027';

/* El `id` viaja junto al nombre y el RFC porque los reportes lo necesitan para
 * traer el LOGOTIPO de la empresa al membrete. Sin él, las funciones que sólo
 * reciben `Empresa` —`estadoPdf`— tendrían que pedir el companyId aparte. */
interface Empresa { id: string; business_name: string; rfc: string; }

async function empresaDe(companyId: string): Promise<Empresa> {
  const r = await query<any>('SELECT business_name, rfc FROM companies WHERE id=$1', [companyId]);
  const e = r.rows[0] || {};
  return { id: companyId, business_name: e.business_name || '', rfc: e.rfc || '' };
}

const fechaGen = () => fechaHoraMx();

/* ── Balanza de comprobación ─────────────────────────────────────────────── */

export async function balanzaExcel(companyId: string, anio: number, mes: number): Promise<{ buffer: Buffer; nombre: string }> {
  const [emp, bal] = await Promise.all([empresaDe(companyId), balanzaDelPeriodo(companyId, anio, mes)]);
  if (!bal) throw new NotFoundError(`No hay balanza cargada para ${nombreMes(mes)} ${anio}.`);

  const cols = ['CÓDIGO', 'CUENTA', 'SALDO INICIAL', 'CARGOS', 'ABONOS', 'SALDO FINAL'];
  const wb = new ExcelJS.Workbook();
  wb.creator = 'GDM NEXO';
  const ws = wb.addWorksheet('Balanza', { views: [{ state: 'frozen', ySplit: 6 }] });

  titulo(ws, 'Balanza de comprobación', cols.length);
  dato(ws, 3, 1, `Empresa:   ${emp.business_name}`, true);
  dato(ws, 3, 4, `RFC:   ${emp.rfc}`);
  dato(ws, 4, 1, `Período:   ${nombreMes(mes)} ${anio}`);
  dato(ws, 4, 4, `Generado:   ${fechaGen()}`);
  encabezado(ws, 6, cols.map((t) => ({ texto: t, color: C.identidad })));

  let fila = 7;
  for (const f of bal.filas) {
    celda(ws, fila, 1, f.codigo, { centrado: false });
    celda(ws, fila, 2, f.nombre);
    celda(ws, fila, 3, Number(f.saldo_inicial));
    celda(ws, fila, 4, Number(f.cargos));
    celda(ws, fila, 5, Number(f.abonos));
    celda(ws, fila, 6, Number(f.saldo_final));
    fila++;
  }
  const sumIni = bal.filas.reduce((a: number, x: any) => a + Number(x.saldo_inicial), 0);
  const sumFin = bal.filas.reduce((a: number, x: any) => a + Number(x.saldo_final), 0);
  totales(ws, fila, [
    { valor: '' }, { valor: 'TOTALES', centrado: false },
    { valor: Math.round(sumIni * 100) / 100 }, { valor: bal.sumaCargos },
    { valor: bal.sumaAbonos }, { valor: Math.round(sumFin * 100) / 100 },
  ]);
  anchos(ws, [16, 44, 16, 16, 16, 16]);

  return { buffer: await aBuffer(wb, { empresaId: companyId }), nombre: `Balanza_${anio}-${String(mes).padStart(2, '0')}.xlsx` };
}

/* ═══════════════════════════════════════════════════════════════════════════
   REPORTES ANUALES — 12 columnas (ene…dic), una por mes. Para trabajar el año de
   corrido: balanza (saldo final por cuenta), estado de resultados y situación
   financiera (por rubro). Mismo encabezado (empresa · reporte · fecha/hora).
   ═══════════════════════════════════════════════════════════════════════════ */
const MES3 = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];

/** Junta los 12 meses de una extracción {clave, concepto, importe} en filas con 12
 *  valores, conservando el orden en que aparecen. */
async function matrizAnual(
  companyId: string, anio: number,
  extractor: (ctx: any) => Array<{ clave: string; concepto: string; importe: number }>,
): Promise<Array<{ concepto: string; valores: number[] }>> {
  const orden: string[] = [];
  const filas = new Map<string, { concepto: string; valores: number[] }>();
  for (let m = 1; m <= 12; m++) {
    const ctx = await contextoDelPeriodo(companyId, anio, m);
    if (!ctx) continue;
    for (const r of extractor(ctx)) {
      let f = filas.get(r.clave);
      if (!f) { f = { concepto: r.concepto, valores: new Array(12).fill(0) }; filas.set(r.clave, f); orden.push(r.clave); }
      f.valores[m - 1] = Number(r.importe) || 0;
    }
  }
  return orden.map((k) => filas.get(k)!);
}

/** Como matrizAnual, pero le pasa al extractor el mes ANTERIOR (para flujo y
 *  cambios en el capital, que se leen de variaciones). Enero compara contra
 *  diciembre del año previo. */
async function matrizAnualConAnterior(
  companyId: string, anio: number,
  extractor: (ctx: any, anterior: any) => Array<{ clave: string; concepto: string; importe: number }>,
): Promise<Array<{ concepto: string; valores: number[] }>> {
  const orden: string[] = [];
  const filas = new Map<string, { concepto: string; valores: number[] }>();
  let prev = await contextoDelPeriodo(companyId, anio - 1, 12);
  for (let m = 1; m <= 12; m++) {
    const ctx = await contextoDelPeriodo(companyId, anio, m);
    if (!ctx) continue;
    for (const r of extractor(ctx, prev)) {
      let f = filas.get(r.clave);
      if (!f) { f = { concepto: r.concepto, valores: new Array(12).fill(0) }; filas.set(r.clave, f); orden.push(r.clave); }
      f.valores[m - 1] = Number(r.importe) || 0;
    }
    prev = ctx;
  }
  return orden.map((k) => filas.get(k)!);
}

const rubrosFlujo = (ctx: any, ant: any) => {
  const f = flujoEfectivo(ctx, ant);
  if (!f.disponible) return [];
  return [
    { clave: 'OPER', concepto: 'Flujo de operación', importe: f.flujoOperacion },
    { clave: 'INV', concepto: 'Flujo de inversión', importe: f.flujoInversion },
    { clave: 'FIN', concepto: 'Flujo de financiamiento', importe: f.flujoFinanciamiento },
    { clave: 'INC', concepto: 'Incremento neto de efectivo', importe: f.incrementoNeto },
    { clave: 'EINI', concepto: 'Efectivo al inicio', importe: f.efectivoInicial },
    { clave: 'EFIN', concepto: 'Efectivo al final', importe: f.efectivoFinal },
  ];
};
const rubrosCapital = (ctx: any, ant: any) => {
  const cc = cambiosCapital(ctx, ant);
  if (!cc.disponible) return [];
  return cc.renglones.map((r: any) => ({ clave: r.concepto, concepto: r.concepto, importe: r.total }));
};
const rubrosRazones = (ctx: any) => {
  const rs = razones(situacionFinanciera(ctx), resultadoIntegral(ctx), ctx);
  return rs.map((r: any) => ({ clave: r.clave, concepto: `${r.nombre} (${r.unidad.toLowerCase()})`, importe: r.valor ?? 0 }));
};

function rubrosSituacion(ctx: any): Array<{ clave: string; concepto: string; importe: number }> {
  const sf: any = situacionFinanciera(ctx);
  const secs = [sf.activoCirculante, sf.activoNoCirculante, sf.pasivoCorto, sf.pasivoLargo, sf.capital];
  const out: Array<{ clave: string; concepto: string; importe: number }> = [];
  for (const sec of secs) {
    if (!sec) continue;
    for (const r of sec.rubros || []) out.push({ clave: r.clave, concepto: `${sec.nombre} · ${r.nombre}`, importe: Number(r.importe) || 0 });
  }
  return out;
}

async function armarExcelAnual(
  emp: any, anio: number, tituloRep: string, nombreBase: string, colsPre: string[],
  filas: Array<{ pre: (string | number)[]; valores: number[] }>, anchosPre: number[],
): Promise<{ buffer: Buffer; nombre: string }> {
  const cols = [...colsPre, ...MES3];
  const wb = new ExcelJS.Workbook();
  wb.creator = 'GDM NEXO';
  const ws = wb.addWorksheet('Anual', { views: [{ state: 'frozen', xSplit: colsPre.length, ySplit: 6 }] });
  titulo(ws, tituloRep, cols.length);
  dato(ws, 3, 1, `Empresa:   ${emp.business_name}`, true);
  dato(ws, 3, 4, `RFC:   ${emp.rfc}`);
  dato(ws, 4, 1, `Ejercicio:   ${anio} (enero a diciembre)`);
  dato(ws, 4, 4, `Generado:   ${fechaGen()}`);
  encabezado(ws, 6, cols.map((t) => ({ texto: t, color: C.identidad })));
  let fila = 7;
  for (const f of filas) {
    let col = 1;
    for (const p of f.pre) { celda(ws, fila, col, p, { centrado: false }); col++; }
    for (const v of f.valores) { celda(ws, fila, col, v); col++; }
    fila++;
  }
  // Sumas por columna (una por mes) al pie, para verificar de un vistazo.
  const sumas = new Array(12).fill(0);
  for (const f of filas) f.valores.forEach((v, j) => { sumas[j] += Number(v) || 0; });
  const preTot = colsPre.map((_, i) => ({ valor: i === 0 ? 'TOTALES' : '', centrado: false }));
  totales(ws, fila, [...preTot, ...sumas.map((s) => ({ valor: Math.round(s * 100) / 100 }))]);
  anchos(ws, [...anchosPre, ...new Array(12).fill(14)]);
  return { buffer: await aBuffer(wb, { empresaId: emp.id }), nombre: `${nombreBase}_anual_${anio}.xlsx` };
}

export async function reporteAnualExcel(
  companyId: string, anio: number,
  tipo: 'balanza' | 'situacion' | 'resultados' | 'flujo' | 'capital' | 'razones',
): Promise<{ buffer: Buffer; nombre: string }> {
  const emp = await empresaDe(companyId);

  // Estados que se leen de VARIACIONES (necesitan el mes anterior) o de razones.
  if (tipo === 'flujo' || tipo === 'capital' || tipo === 'razones') {
    const filas = tipo === 'flujo'
      ? await matrizAnualConAnterior(companyId, anio, rubrosFlujo)
      : tipo === 'capital'
        ? await matrizAnualConAnterior(companyId, anio, rubrosCapital)
        : await matrizAnualConAnterior(companyId, anio, (ctx) => rubrosRazones(ctx));
    if (filas.length === 0) throw new NotFoundError(`No hay datos suficientes en ${anio} para el reporte anual.`);
    const tit = tipo === 'flujo' ? 'Flujo de efectivo — anual (por mes)'
      : tipo === 'capital' ? 'Cambios en el capital contable — anual (por mes)'
        : 'Razones financieras — anual (por mes)';
    const base = tipo === 'flujo' ? 'Flujo_de_efectivo'
      : tipo === 'capital' ? 'Cambios_en_el_capital' : 'Razones_financieras';
    return armarExcelAnual(emp, anio, tit, base, ['CONCEPTO'],
      filas.map((f) => ({ pre: [f.concepto], valores: f.valores })), [50]);
  }

  if (tipo === 'balanza') {
    const cuentas = new Map<string, { codigo: string; nombre: string; valores: number[]; presente: boolean[] }>();
    for (let m = 1; m <= 12; m++) {
      const bal = await balanzaDelPeriodo(companyId, anio, m);
      if (!bal) continue;
      for (const f of bal.filas) {
        let c = cuentas.get(f.codigo);
        if (!c) { c = { codigo: f.codigo, nombre: f.nombre, valores: new Array(12).fill(0), presente: new Array(12).fill(false) }; cuentas.set(f.codigo, c); }
        c.valores[m - 1] = Number(f.saldo_final);
        c.presente[m - 1] = true;
      }
    }
    if (cuentas.size === 0) throw new NotFoundError(`No hay balanza cargada en ${anio}.`);
    // Arrastre: una vez que la cuenta aparece, los meses sin movimiento conservan el
    // saldo del mes anterior, para que TODAS las cuentas estén en todas las columnas.
    for (const c of cuentas.values()) {
      for (let i = 1; i < 12; i++) {
        if (!c.presente[i] && c.presente.slice(0, i).some(Boolean)) c.valores[i] = c.valores[i - 1];
      }
    }
    const arr = [...cuentas.values()].sort((a, b) => String(a.codigo).localeCompare(String(b.codigo)));
    return armarExcelAnual(emp, anio, 'Balanza de comprobación — anual (saldo final por mes)', 'Balanza',
      ['CÓDIGO', 'CUENTA'], arr.map((c) => ({ pre: [c.codigo, c.nombre], valores: c.valores })), [16, 40]);
  }

  const filas = tipo === 'resultados'
    ? await matrizAnual(companyId, anio, (ctx) =>
        (resultadoIntegral(ctx) as any).renglones.map((r: any) => ({ clave: r.clave, concepto: r.nombre, importe: Number(r.importe) || 0 })))
    : await matrizAnual(companyId, anio, rubrosSituacion);
  if (filas.length === 0) throw new NotFoundError(`No hay datos cargados en ${anio}.`);
  const tit = tipo === 'resultados'
    ? 'Estado de resultados — anual (acumulado por mes)'
    : 'Estado de situación financiera — anual (saldo por mes)';
  const base = tipo === 'resultados' ? 'Estado_de_resultados' : 'Situacion_financiera';
  return armarExcelAnual(emp, anio, tit, base, ['CONCEPTO'],
    filas.map((f) => ({ pre: [f.concepto], valores: f.valores })), [50]);
}

export async function balanzaPdf(companyId: string, anio: number, mes: number): Promise<{ buffer: Buffer; nombre: string }> {
  const [emp, bal] = await Promise.all([empresaDe(companyId), balanzaDelPeriodo(companyId, anio, mes)]);
  if (!bal) throw new NotFoundError(`No hay balanza cargada para ${nombreMes(mes)} ${anio}.`);

  const columnas: ColumnaPdf[] = [
    { titulo: 'Código', clave: 'codigo', ancho: 12 },
    { titulo: 'Cuenta', clave: 'nombre', ancho: 34 },
    { titulo: 'Saldo inicial', clave: 'saldo_inicial', ancho: 14, pesos: true },
    { titulo: 'Cargos', clave: 'cargos', ancho: 13, pesos: true },
    { titulo: 'Abonos', clave: 'abonos', ancho: 13, pesos: true },
    { titulo: 'Saldo final', clave: 'saldo_final', ancho: 14, pesos: true },
  ];
  const sumIni = bal.filas.reduce((a: number, x: any) => a + Number(x.saldo_inicial), 0);
  const sumFin = bal.filas.reduce((a: number, x: any) => a + Number(x.saldo_final), 0);

  const buffer = await reporteTablaPdf({
    titulo: 'Balanza de comprobación',
    empresa: emp.business_name, rfc: emp.rfc,
    empresaId: companyId,
    subtitulos: [`Período: ${nombreMes(mes)} ${anio}`],
    columnas, filas: bal.filas,
    totales: {
      codigo: '', nombre: 'TOTALES',
      saldo_inicial: Math.round(sumIni * 100) / 100, cargos: bal.sumaCargos,
      abonos: bal.sumaAbonos, saldo_final: Math.round(sumFin * 100) / 100,
    },
    nota: bal.cuadra ? 'La balanza cuadra (cargos = abonos).' : `NO cuadra: diferencia ${bal.diferencia.toFixed(2)}.`,
  });
  return { buffer, nombre: `Balanza_${anio}-${String(mes).padStart(2, '0')}.pdf` };
}

/* ── Auxiliar de una cuenta ──────────────────────────────────────────────── */

export async function auxiliarExcel(companyId: string, codigo: string, anio: number, mes: number): Promise<{ buffer: Buffer; nombre: string }> {
  const [emp, aux] = await Promise.all([empresaDe(companyId), auxiliarDeCuenta(companyId, codigo, anio, mes)]);
  if (!aux) throw new NotFoundError(`No existe la cuenta ${codigo}.`);

  const cols = ['FECHA', 'FOLIO', 'CONCEPTO', 'CARGO', 'ABONO', 'SALDO'];
  const wb = new ExcelJS.Workbook();
  wb.creator = 'GDM NEXO';
  const ws = wb.addWorksheet('Auxiliar', { views: [{ state: 'frozen', ySplit: 7 }] });

  titulo(ws, 'Auxiliar de cuenta', cols.length);
  dato(ws, 3, 1, `Empresa:   ${emp.business_name}`, true);
  dato(ws, 3, 4, `RFC:   ${emp.rfc}`);
  dato(ws, 4, 1, `Cuenta:   ${aux.cuenta.codigo} · ${aux.cuenta.nombre}`);
  dato(ws, 4, 4, `Generado:   ${fechaGen()}`);
  dato(ws, 5, 1, `Período:   ${nombreMes(mes)} ${anio}   ·   Saldo inicial: ${(Number(aux.saldoInicial) || 0).toFixed(2)}`);
  encabezado(ws, 7, cols.map((t) => ({ texto: t, color: C.identidad })));

  let fila = 8;
  for (const m of aux.movimientos) {
    celda(ws, fila, 1, fechaMx(m.fecha), { centrado: true });
    celda(ws, fila, 2, m.folio, { centrado: true });
    celda(ws, fila, 3, m.linea_concepto || m.poliza_concepto || '');
    celda(ws, fila, 4, Number(m.cargo));
    celda(ws, fila, 5, Number(m.abono));
    celda(ws, fila, 6, Number(m.saldo));
    fila++;
  }
  const sumC = aux.movimientos.reduce((a: number, x: any) => a + Number(x.cargo), 0);
  const sumA = aux.movimientos.reduce((a: number, x: any) => a + Number(x.abono), 0);
  totales(ws, fila, [
    { valor: '' }, { valor: '' }, { valor: 'TOTALES', centrado: false },
    { valor: Math.round(sumC * 100) / 100 }, { valor: Math.round(sumA * 100) / 100 }, { valor: '' },
  ]);
  anchos(ws, [12, 8, 50, 15, 15, 15]);

  return { buffer: await aBuffer(wb, { empresaId: companyId }), nombre: `Auxiliar_${aux.cuenta.codigo}_${anio}-${String(mes).padStart(2, '0')}.xlsx` };
}

/**
 * El CATÁLOGO de cuentas completo a Excel, en orden de código. Sirve para revisar
 * y corregir los agrupadores en Excel y volver a subirlo (importarCatalogoExcel).
 * La columna CÓDIGO es la llave del re-import: NOMBRE y AGRUPADOR SAT se pueden
 * editar; NATURALEZA y TIPO se muestran para analizar pero no se importan (los
 * hereda del padre y cambiarlos descuadraría la balanza).
 */
export async function catalogoExcel(companyId: string): Promise<{ buffer: Buffer; nombre: string }> {
  const [emp, cuentas] = await Promise.all([empresaDe(companyId), listarCuentas(companyId, { soloActivas: false })]);

  const cols = ['CÓDIGO', 'NOMBRE', 'AGRUPADOR SAT', 'NOMBRE DEL AGRUPADOR', 'NATURALEZA', 'TIPO', 'NIVEL', 'MOVIMIENTOS'];
  const wb = new ExcelJS.Workbook();
  wb.creator = 'GDM NEXO';
  const ws = wb.addWorksheet('Catálogo', { views: [{ state: 'frozen', ySplit: 7 }] });

  titulo(ws, 'Catálogo de cuentas', cols.length);
  dato(ws, 3, 1, `Empresa:   ${emp.business_name}`, true);
  dato(ws, 3, 5, `RFC:   ${emp.rfc}`);
  dato(ws, 4, 1, `Cuentas:   ${cuentas.length}`);
  dato(ws, 4, 5, `Generado:   ${fechaGen()}`);
  dato(ws, 5, 1, 'Para reimportar conserva la columna CÓDIGO (es la llave); puedes editar NOMBRE y AGRUPADOR SAT.');
  encabezado(ws, 7, cols.map((t) => ({ texto: t, color: C.identidad })));

  let fila = 8;
  for (const c of cuentas) {
    celda(ws, fila, 1, String(c.codigo));
    celda(ws, fila, 2, c.nombre || '');
    celda(ws, fila, 3, c.codigo_agrupador || '');
    celda(ws, fila, 4, c.agrupador_nombre || '');
    celda(ws, fila, 5, c.naturaleza === 'DEUDORA' ? 'D' : 'A', { centrado: true });
    celda(ws, fila, 6, c.tipo || '', { centrado: true });
    celda(ws, fila, 7, String(c.nivel ?? ''), { centrado: true });
    celda(ws, fila, 8, c.permite_movimientos ? 'Sí' : 'No', { centrado: true });
    fila++;
  }
  anchos(ws, [16, 44, 14, 32, 11, 10, 7, 12]);

  return { buffer: await aBuffer(wb, { empresaId: companyId }), nombre: `Catalogo_${emp.rfc || 'cuentas'}.xlsx` };
}

/**
 * PLANTILLA en blanco del catálogo — para armar un catálogo desde cero en Excel y
 * luego importarlo. Trae los encabezados, unas filas de ejemplo y la nota de cómo
 * llenarlo. El CÓDIGO es la llave; el agrupador puede ir vacío y asignarse después.
 */
export async function catalogoPlantillaExcel(): Promise<{ buffer: Buffer; nombre: string }> {
  const cols = ['CÓDIGO', 'NOMBRE', 'AGRUPADOR SAT', 'NATURALEZA (D/A)', 'TIPO'];
  const wb = new ExcelJS.Workbook(); wb.creator = 'GDM NEXO';
  const ws = wb.addWorksheet('Catálogo (plantilla)', { views: [{ state: 'frozen', ySplit: 6 }] });
  titulo(ws, 'Plantilla de catálogo de cuentas', cols.length);
  dato(ws, 3, 1, 'Llena una fila por cuenta. El CÓDIGO es la llave (dígitos, sin guiones).', true);
  dato(ws, 4, 1, 'El AGRUPADOR SAT puede ir vacío: se asigna después con «Proponer agrupador (SAT)».');
  encabezado(ws, 6, cols.map((t) => ({ texto: t, color: C.identidad })));
  const ejemplos = [
    ['10100000', 'CAJA', '101.01', 'D', 'ACTIVO'],
    ['10200001', 'BANCOS NACIONALES', '102.01', 'D', 'ACTIVO'],
    ['20100001', 'PROVEEDORES NACIONALES', '201.01', 'A', 'PASIVO'],
    ['40100000', 'VENTAS', '401.01', 'A', 'INGRESO'],
  ];
  let fila = 7;
  for (const e of ejemplos) { e.forEach((v, i) => celda(ws, fila, i + 1, v)); fila++; }
  anchos(ws, [16, 44, 16, 16, 12]);
  return { buffer: await aBuffer(wb), nombre: 'Plantilla_catalogo_cuentas.xlsx' };
}

export async function auxiliarPdf(companyId: string, codigo: string, anio: number, mes: number): Promise<{ buffer: Buffer; nombre: string }> {
  const [emp, aux] = await Promise.all([empresaDe(companyId), auxiliarDeCuenta(companyId, codigo, anio, mes)]);
  if (!aux) throw new NotFoundError(`No existe la cuenta ${codigo}.`);

  const columnas: ColumnaPdf[] = [
    { titulo: 'Fecha', clave: 'fecha', ancho: 12, align: 'center' },
    { titulo: 'Folio', clave: 'folio', ancho: 8, align: 'center' },
    { titulo: 'Concepto', clave: 'concepto', ancho: 42 },
    { titulo: 'Cargo', clave: 'cargo', ancho: 13, pesos: true },
    { titulo: 'Abono', clave: 'abono', ancho: 13, pesos: true },
    { titulo: 'Saldo', clave: 'saldo', ancho: 13, pesos: true },
  ];
  const filas = aux.movimientos.map((m: any) => ({
    fecha: fechaMx(m.fecha), folio: m.folio, concepto: m.linea_concepto || m.poliza_concepto || '',
    cargo: m.cargo, abono: m.abono, saldo: m.saldo,
  }));
  const sumC = aux.movimientos.reduce((a: number, x: any) => a + Number(x.cargo), 0);
  const sumA = aux.movimientos.reduce((a: number, x: any) => a + Number(x.abono), 0);

  const buffer = await reporteTablaPdf({
    titulo: 'Auxiliar de cuenta',
    empresa: emp.business_name, rfc: emp.rfc,
    empresaId: companyId,
    subtitulos: [
      `Cuenta: ${aux.cuenta.codigo} · ${aux.cuenta.nombre}`,
      `Período: ${nombreMes(mes)} ${anio}   ·   Saldo inicial: ${(Number(aux.saldoInicial) || 0).toFixed(2)}`,
    ],
    columnas, filas,
    totales: { fecha: '', folio: '', concepto: 'TOTALES', cargo: Math.round(sumC * 100) / 100, abono: Math.round(sumA * 100) / 100, saldo: '' },
  });
  return { buffer, nombre: `Auxiliar_${aux.cuenta.codigo}_${anio}-${String(mes).padStart(2, '0')}.pdf` };
}

/* ── Estados financieros (Situación financiera y Estado de resultados) ─────── */

/** Una fila de un estado a dos columnas: concepto e importe. */
interface FilaEstado { concepto: string; importe: number | ''; bold?: boolean; sombra?: boolean; }

async function ctxDe(companyId: string, anio: number, mes: number) {
  const ctx = await contextoDelPeriodo(companyId, anio, mes);
  if (!ctx) throw new NotFoundError(`${nombreMes(mes)} ${anio} todavía no tiene saldos cargados.`);
  return ctx;
}

async function estadoExcel(emp: Empresa, tituloReporte: string, subtitulo: string, filas: FilaEstado[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'GDM NEXO';
  const ws = wb.addWorksheet(tituloReporte.slice(0, 28), { views: [{ state: 'frozen', ySplit: 6 }] });
  titulo(ws, tituloReporte, 2);
  dato(ws, 3, 1, `Empresa:   ${emp.business_name}`, true);
  dato(ws, 4, 1, `RFC:   ${emp.rfc}`);
  dato(ws, 4, 2, `Generado:   ${fechaGen()}`);
  dato(ws, 5, 1, subtitulo);
  encabezado(ws, 6, [{ texto: 'CONCEPTO', color: C.identidad }, { texto: 'IMPORTE', color: C.identidad }]);
  let fila = 7;
  for (const f of filas) {
    const fondo = f.sombra ? C.totalAzul : undefined;
    celda(ws, fila, 1, f.concepto, { negrita: f.bold, fondo });
    celda(ws, fila, 2, f.importe === '' ? '' : Number(f.importe), { negrita: f.bold, fondo });
    fila++;
  }
  anchos(ws, [58, 20]);
  return aBuffer(wb, { empresaId: emp.id });
}

function estadoPdf(emp: Empresa, tituloReporte: string, subtitulo: string, filas: FilaEstado[]): Promise<Buffer> {
  return reporteTablaPdf({
    titulo: tituloReporte, empresa: emp.business_name, rfc: emp.rfc, empresaId: emp.id, subtitulos: [subtitulo],
    orientacion: 'portrait',
    columnas: [
      { titulo: 'Concepto', clave: 'concepto', ancho: 62 },
      { titulo: 'Importe', clave: 'importe', ancho: 22, pesos: true },
    ],
    filas: filas.map((f) => ({
      concepto: f.concepto, importe: f.importe, _bold: f.bold, _fondo: f.sombra ? '#DCE6F5' : undefined,
    })),
  });
}

function filasSituacion(sf: any): FilaEstado[] {
  const filas: FilaEstado[] = [];
  const seccion = (sec: any) => {
    filas.push({ concepto: String(sec.nombre).toUpperCase(), importe: sec.total, bold: true });
    for (const r of sec.rubros) if (Math.abs(r.importe) >= 1) filas.push({ concepto: `    ${r.nombre}`, importe: r.importe });
  };
  seccion(sf.activoCirculante);
  seccion(sf.activoNoCirculante);
  filas.push({ concepto: 'ACTIVO TOTAL', importe: sf.activoTotal, bold: true, sombra: true });
  seccion(sf.pasivoCorto);
  seccion(sf.pasivoLargo);
  filas.push({ concepto: 'PASIVO TOTAL', importe: sf.pasivoTotal, bold: true, sombra: true });
  seccion(sf.capital);
  filas.push({ concepto: 'CAPITAL CONTABLE', importe: sf.capitalTotal, bold: true, sombra: true });
  filas.push({ concepto: 'PASIVO + CAPITAL', importe: Math.round((sf.pasivoTotal + sf.capitalTotal) * 100) / 100, bold: true, sombra: true });
  return filas;
}

function filasResultados(ri: any): FilaEstado[] {
  return ri.renglones
    .filter((r: any) => Math.abs(r.importe) >= 1 || !r.codigos) // subtotales siempre; rubros con cifra
    .map((r: any) => ({
      concepto: r.codigos ? `    ${r.nombre}` : String(r.nombre).toUpperCase(),
      importe: r.importe,
      bold: !r.codigos,
      sombra: r.clave === 'UTILIDAD_NETA',
    }));
}

export async function situacionExcel(companyId: string, anio: number, mes: number): Promise<{ buffer: Buffer; nombre: string }> {
  const [emp, ctx] = await Promise.all([empresaDe(companyId), ctxDe(companyId, anio, mes)]);
  const sf = situacionFinanciera(ctx);
  const buffer = await estadoExcel(emp, 'Estado de situación financiera', `Al cierre de ${nombreMes(mes)} ${anio}`, filasSituacion(sf));
  return { buffer, nombre: `Situacion_${anio}-${String(mes).padStart(2, '0')}.xlsx` };
}

export async function situacionPdf(companyId: string, anio: number, mes: number): Promise<{ buffer: Buffer; nombre: string }> {
  const [emp, ctx] = await Promise.all([empresaDe(companyId), ctxDe(companyId, anio, mes)]);
  const sf = situacionFinanciera(ctx);
  const buffer = await estadoPdf(emp, 'Estado de situación financiera', `Al cierre de ${nombreMes(mes)} ${anio}`, filasSituacion(sf));
  return { buffer, nombre: `Situacion_${anio}-${String(mes).padStart(2, '0')}.pdf` };
}

export async function resultadosExcel(companyId: string, anio: number, mes: number): Promise<{ buffer: Buffer; nombre: string }> {
  const [emp, ctx] = await Promise.all([empresaDe(companyId), ctxDe(companyId, anio, mes)]);
  const ri = resultadoIntegral(ctx);
  const buffer = await estadoExcel(emp, 'Estado de resultados', `Del período de ${nombreMes(mes)} ${anio}`, filasResultados(ri));
  return { buffer, nombre: `Resultados_${anio}-${String(mes).padStart(2, '0')}.xlsx` };
}

export async function resultadosPdf(companyId: string, anio: number, mes: number): Promise<{ buffer: Buffer; nombre: string }> {
  const [emp, ctx] = await Promise.all([empresaDe(companyId), ctxDe(companyId, anio, mes)]);
  const ri = resultadoIntegral(ctx);
  const buffer = await estadoPdf(emp, 'Estado de resultados', `Del período de ${nombreMes(mes)} ${anio}`, filasResultados(ri));
  return { buffer, nombre: `Resultados_${anio}-${String(mes).padStart(2, '0')}.pdf` };
}

/* ── Estados analíticos (Flujo, Cambios en capital, Razones) ───────────────── */

const mm = (mes: number) => String(mes).padStart(2, '0');

/** El juego completo del mes (como la pantalla): trae flujo, cambios y razones. */
async function juegoDe(companyId: string, anio: number, mes: number) {
  const ctx = await ctxDe(companyId, anio, mes);
  const mesAnt = mes === 1 ? 12 : mes - 1;
  const anioAnt = mes === 1 ? anio - 1 : anio;
  const ctxAnt = (await contextoDelPeriodo(companyId, anioAnt, mesAnt)) ?? undefined;
  const p = await balanzaDelPeriodo(companyId, anio, mes);
  const dias = p
    ? Math.round((new Date(p.fechaFin).getTime() - new Date(p.fechaInicio).getTime()) / 86400000) + 1
    : 30;
  return juegoCompleto(ctx, ctxAnt, dias);
}

/* Flujo de efectivo — dos columnas, por actividad. */
function filasFlujo(fe: any): FilaEstado[] {
  const filas: FilaEstado[] = [];
  const bloque = (nombre: string, rubros: any[], subtotal: number) => {
    filas.push({ concepto: nombre.toUpperCase(), importe: '', bold: true });
    for (const r of rubros) filas.push({ concepto: `    ${r.nombre}`, importe: r.importe });
    filas.push({ concepto: `    Flujo neto de ${nombre.toLowerCase()}`, importe: subtotal, bold: true });
  };
  bloque('Actividades de operación', fe.operacion, fe.flujoOperacion);
  bloque('Actividades de inversión', fe.inversion, fe.flujoInversion);
  bloque('Actividades de financiamiento', fe.financiamiento, fe.flujoFinanciamiento);
  filas.push({ concepto: 'INCREMENTO (DISMINUCIÓN) NETO DE EFECTIVO', importe: fe.incrementoNeto, bold: true, sombra: true });
  filas.push({ concepto: 'Efectivo al inicio del período', importe: fe.efectivoInicial });
  filas.push({ concepto: 'Efectivo al final del período', importe: fe.efectivoFinal, bold: true });
  return filas;
}

function flujoOFalla(fe: any) {
  if (!fe.disponible) throw new NotFoundError(fe.motivo || 'El flujo de efectivo necesita el mes anterior cargado.');
}

export async function flujoExcel(companyId: string, anio: number, mes: number): Promise<{ buffer: Buffer; nombre: string }> {
  const [emp, juego] = await Promise.all([empresaDe(companyId), juegoDe(companyId, anio, mes)]);
  flujoOFalla(juego.flujoEfectivo);
  const buffer = await estadoExcel(emp, 'Estado de flujo de efectivo', `Del período de ${nombreMes(mes)} ${anio} (método indirecto)`, filasFlujo(juego.flujoEfectivo));
  return { buffer, nombre: `Flujo_${anio}-${mm(mes)}.xlsx` };
}

export async function flujoPdf(companyId: string, anio: number, mes: number): Promise<{ buffer: Buffer; nombre: string }> {
  const [emp, juego] = await Promise.all([empresaDe(companyId), juegoDe(companyId, anio, mes)]);
  flujoOFalla(juego.flujoEfectivo);
  const buffer = await estadoPdf(emp, 'Estado de flujo de efectivo', `Del período de ${nombreMes(mes)} ${anio} (método indirecto)`, filasFlujo(juego.flujoEfectivo));
  return { buffer, nombre: `Flujo_${anio}-${mm(mes)}.pdf` };
}

/* Cambios en el capital contable — matriz (columnas dinámicas del capital). */
function cambiosOFalla(cc: any) {
  if (!cc.disponible) throw new NotFoundError(cc.motivo || 'Cambios en el capital necesita el mes anterior cargado.');
}

export async function cambiosExcel(companyId: string, anio: number, mes: number): Promise<{ buffer: Buffer; nombre: string }> {
  const [emp, juego] = await Promise.all([empresaDe(companyId), juegoDe(companyId, anio, mes)]);
  const cc = juego.cambiosCapital; cambiosOFalla(cc);
  const cols = ['CONCEPTO', ...cc.columnas.map((c: string) => c.toUpperCase()), 'TOTAL'];
  const wb = new ExcelJS.Workbook(); wb.creator = 'GDM NEXO';
  const ws = wb.addWorksheet('Cambios en capital', { views: [{ state: 'frozen', ySplit: 6 }] });
  titulo(ws, 'Estado de cambios en el capital contable', cols.length);
  dato(ws, 3, 1, `Empresa:   ${emp.business_name}`, true);
  dato(ws, 4, 1, `RFC:   ${emp.rfc}`);
  dato(ws, 5, 1, `Del período de ${nombreMes(mes)} ${anio}   ·   Generado: ${fechaGen()}`);
  encabezado(ws, 6, cols.map((t) => ({ texto: t, color: C.identidad })));
  let fila = 7;
  for (const r of cc.renglones) {
    const fondo = r.esSaldo ? C.totalAzul : undefined;
    celda(ws, fila, 1, r.concepto, { negrita: r.esSaldo, fondo });
    r.valores.forEach((v: number, i: number) => celda(ws, fila, 2 + i, Number(v), { negrita: r.esSaldo, fondo }));
    celda(ws, fila, 2 + r.valores.length, Number(r.total), { negrita: true, fondo });
    fila++;
  }
  anchos(ws, [30, ...cc.columnas.map(() => 16), 16]);
  return { buffer: await aBuffer(wb, { empresaId: companyId }), nombre: `CambiosCapital_${anio}-${mm(mes)}.xlsx` };
}

export async function cambiosPdf(companyId: string, anio: number, mes: number): Promise<{ buffer: Buffer; nombre: string }> {
  const [emp, juego] = await Promise.all([empresaDe(companyId), juegoDe(companyId, anio, mes)]);
  const cc = juego.cambiosCapital; cambiosOFalla(cc);
  const columnas: ColumnaPdf[] = [
    { titulo: 'Concepto', clave: 'concepto', ancho: 26 },
    ...cc.columnas.map((c: string, i: number) => ({ titulo: c, clave: `c${i}`, ancho: 14, pesos: true })),
    { titulo: 'Total', clave: 'total', ancho: 14, pesos: true },
  ];
  const filas = cc.renglones.map((r: any) => {
    const row: Record<string, any> = { concepto: r.concepto, total: r.total, _bold: r.esSaldo, _fondo: r.esSaldo ? '#DCE6F5' : undefined };
    r.valores.forEach((v: number, i: number) => { row[`c${i}`] = v; });
    return row;
  });
  const buffer = await reporteTablaPdf({
    titulo: 'Estado de cambios en el capital contable', empresa: emp.business_name, rfc: emp.rfc,
    empresaId: companyId,
    subtitulos: [`Del período de ${nombreMes(mes)} ${anio}`], orientacion: 'landscape', columnas, filas,
  });
  return { buffer, nombre: `CambiosCapital_${anio}-${mm(mes)}.pdf` };
}

/* Razones financieras — tabla ancha (razón, fórmula, valor, referencia, estado, interpretación). */
function valorRazon(r: any): string {
  if (r.valor === null || r.valor === undefined) return '—';
  const v = Number(r.valor);
  switch (r.unidad) {
    case 'VECES': return `${v.toFixed(2)}x`;
    case 'PORCENTAJE': return `${v.toFixed(2)}%`;
    case 'DIAS': return `${Math.round(v)} días`;
    case 'PESOS': return new Intl.NumberFormat('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
    default: return String(v);
  }
}
const SEMAFORO_TXT: Record<string, string> = { VERDE: 'Bien', AMBAR: 'Atención', ROJO: 'Riesgo', SIN_DATO: 'Sin dato' };

export async function razonesExcel(companyId: string, anio: number, mes: number): Promise<{ buffer: Buffer; nombre: string }> {
  const [emp, juego] = await Promise.all([empresaDe(companyId), juegoDe(companyId, anio, mes)]);
  const rz: any[] = juego.razones;
  const cols = ['RAZÓN', 'FÓRMULA', 'VALOR', 'REFERENCIA', 'ESTADO', 'INTERPRETACIÓN'];
  const wb = new ExcelJS.Workbook(); wb.creator = 'GDM NEXO';
  const ws = wb.addWorksheet('Razones', { views: [{ state: 'frozen', ySplit: 6 }] });
  titulo(ws, 'Razones financieras', cols.length);
  dato(ws, 3, 1, `Empresa:   ${emp.business_name}`, true);
  dato(ws, 3, 4, `RFC:   ${emp.rfc}`);
  dato(ws, 4, 1, `Del período de ${nombreMes(mes)} ${anio}`);
  dato(ws, 4, 4, `Generado:   ${fechaGen()}`);
  encabezado(ws, 6, cols.map((t) => ({ texto: t, color: C.identidad })));
  let fila = 7;
  for (const r of rz) {
    celda(ws, fila, 1, r.nombre, { negrita: true });
    celda(ws, fila, 2, r.formula);
    celda(ws, fila, 3, valorRazon(r), { centrado: true });
    celda(ws, fila, 4, r.referencia || '', { centrado: true });
    celda(ws, fila, 5, SEMAFORO_TXT[r.semaforo] || r.semaforo,
      { centrado: true, tinta: r.semaforo === 'ROJO' ? 'rojo' : r.semaforo === 'VERDE' ? 'verde' : 'base' });
    celda(ws, fila, 6, r.interpretacion);
    fila++;
  }
  anchos(ws, [26, 26, 12, 12, 12, 64]);
  return { buffer: await aBuffer(wb, { empresaId: companyId }), nombre: `Razones_${anio}-${mm(mes)}.xlsx` };
}

export async function razonesPdf(companyId: string, anio: number, mes: number): Promise<{ buffer: Buffer; nombre: string }> {
  const [emp, juego] = await Promise.all([empresaDe(companyId), juegoDe(companyId, anio, mes)]);
  const rz: any[] = juego.razones;
  const columnas: ColumnaPdf[] = [
    { titulo: 'Razón', clave: 'nombre', ancho: 20 },
    { titulo: 'Fórmula', clave: 'formula', ancho: 22 },
    { titulo: 'Valor', clave: 'valor', ancho: 10, align: 'center' },
    { titulo: 'Ref.', clave: 'referencia', ancho: 9, align: 'center' },
    { titulo: 'Estado', clave: 'estado', ancho: 9, align: 'center' },
    { titulo: 'Interpretación', clave: 'interpretacion', ancho: 40 },
  ];
  const filas = rz.map((r) => ({
    nombre: r.nombre, formula: r.formula, valor: valorRazon(r),
    referencia: r.referencia || '', estado: SEMAFORO_TXT[r.semaforo] || r.semaforo, interpretacion: r.interpretacion,
  }));
  const buffer = await reporteTablaPdf({
    titulo: 'Razones financieras', empresa: emp.business_name, rfc: emp.rfc,
    empresaId: companyId,
    subtitulos: [`Del período de ${nombreMes(mes)} ${anio}`], orientacion: 'landscape', columnas, filas,
  });
  return { buffer, nombre: `Razones_${anio}-${mm(mes)}.pdf` };
}

/* ── Cédula de IVA (papel de trabajo anual, 12 meses) ─────────────────────────
   Conceptos en filas, meses en columnas (mismas filas que la pantalla). Resalta en
   AMARILLO la fila "(=) IVA A CARGO" y la columna del MES VIGENTE (hora de México),
   para ver de un vistazo el IVA a pagar. Para cifras de control. */
const FILAS_IVA_XLS: Array<{ label: string; key: string; negrita?: boolean; aCargo?: boolean }> = [
  { label: 'Ingresos gravados 16%',    key: 'base16Ing' },
  { label: 'Ingresos gravados 8%',     key: 'base8Ing' },
  { label: 'Ingresos 0%',              key: 'base0Ing' },
  { label: 'Exentos',                  key: 'exentoIng' },
  { label: 'IVA trasladado 16%',       key: 'trasladado16' },
  { label: 'IVA trasladado 8%',        key: 'trasladado8' },
  { label: '(−) IVA retenido',         key: 'ivaRetenido' },
  { label: '(=) Total IVA trasladado', key: 'trasladado', negrita: true },
  { label: 'Base acreditable',         key: 'baseAcred' },
  { label: '(=) IVA acreditable',      key: 'acreditable', negrita: true },
  { label: 'IVA a cargo del periodo',  key: 'aCargoPeriodo' },
  { label: 'IVA a favor del periodo',  key: 'aFavorPeriodo' },
  { label: 'Saldo a favor (arrastre)', key: 'saldoFavorArrastre' },
  { label: '(=) IVA A CARGO',          key: 'aCargo', negrita: true, aCargo: true },
];

export async function cedulaIvaExcel(companyId: string, anio: number, origen: OrigenCedula = 'cfdi'): Promise<{ buffer: Buffer; nombre: string }> {
  const [emp, ced] = await Promise.all([empresaDe(companyId), cedulaIva(companyId, anio, origen)]);
  // Mes "vigente" (hora de México); sólo se resalta la columna si se ve el AÑO en curso.
  const mx = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Mexico_City' }));
  const mesActual = (anio === mx.getFullYear()) ? (mx.getMonth() + 1) : 0;
  const AMARILLO = 'FFFFF176';       // resaltado de celdas
  const AMARILLO_HDR = 'FFF9A825';   // encabezado de la columna vigente (texto blanco)

  const cols = ['CONCEPTO', ...MES3];
  const wb = new ExcelJS.Workbook();
  wb.creator = 'GDM NEXO';
  const ws = wb.addWorksheet('Cédula IVA', { views: [{ state: 'frozen', xSplit: 1, ySplit: 6 }] });

  titulo(ws, 'Cédula de IVA (papel de trabajo)', cols.length);
  dato(ws, 3, 1, `Empresa:   ${emp.business_name}`, true);
  dato(ws, 3, 8, `RFC:   ${emp.rfc}`);
  dato(ws, 4, 1, `Ejercicio:   ${anio}`);
  dato(ws, 4, 8, `Generado:   ${fechaGen()}`);
  encabezado(ws, 6, cols.map((t, i) => ({ texto: t, color: (mesActual && i === mesActual) ? AMARILLO_HDR : C.identidad })));

  let fila = 7;
  for (const r of FILAS_IVA_XLS) {
    const filaACargo = !!r.aCargo;
    celda(ws, fila, 1, r.label, { negrita: filaACargo || !!r.negrita, centrado: false, fondo: filaACargo ? AMARILLO : undefined });
    for (let m = 0; m < 12; m++) {
      const val = Number((ced.filas[m] as any)?.[r.key] ?? 0);
      const resaltar = filaACargo || (!!mesActual && (m + 1) === mesActual);
      celda(ws, fila, m + 2, val, { negrita: filaACargo, fondo: resaltar ? AMARILLO : undefined });
    }
    fila++;
  }
  anchos(ws, [26, ...new Array(12).fill(12)]);
  return { buffer: await aBuffer(wb, { empresaId: companyId }), nombre: `Cedula_IVA_${anio}.xlsx` };
}

/* ═══════════════ CÉDULAS FISCALES · Excel y PDF ═══════════════
 *
 * Las cinco cédulas se ven en pantalla como una matriz: los conceptos en los
 * renglones y los doce meses en las columnas. Por eso exportan con UNA sola
 * descripción de renglones por cédula, en vez de cinco exportadores que harían
 * lo mismo cinco veces.
 *
 * El mes en curso se resalta —igual que ya lo hacía la cédula de IVA—, pero sólo
 * cuando se está viendo el AÑO en curso: en un ejercicio cerrado no hay un mes
 * "vigente" que señalar.
 */

type ClaveCedula = 'isr-pf' | 'iva' | 'resico' | 'pm-601' | 'plataformas' | 'retenciones';

interface RenglonCedula {
  label: string; key: string; negrita?: boolean; aCargo?: boolean; pct?: boolean;
  /** Renglón de título dentro de la cédula: lleva texto y NINGÚN importe. */
  seccion?: boolean;
  /** Etiqueta corta para el PDF, que tiene el ancho contado. Excel usa `label`. */
  labelCorto?: string;
}

/* Las cédulas de ISR, que sí son una matriz de conceptos por mes con un título y
 * una nota fijos. IVA, plataformas y retenciones arman sus renglones aparte. */
const CEDULAS: Record<Exclude<ClaveCedula, 'plataformas' | 'iva' | 'retenciones'>,
  { titulo: string; nota: string; filas: RenglonCedula[] }> = {
  'isr-pf': {
    titulo: 'Cédula de ISR — Persona física (612)',
    nota: 'Pagos provisionales acumulados, tarifa del Art. 96 LISR.',
    filas: [
      { label: 'Ingresos del mes', key: 'ingresoMes' },
      { label: 'Ingresos acumulados', key: 'ingresoAcum', negrita: true },
      { label: 'Deducciones del mes', key: 'deduccionMes' },
      { label: 'Deducciones acumuladas', key: 'deduccionAcum', negrita: true },
      { label: '(=) Base gravable', key: 'base', negrita: true },
      { label: 'Límite inferior', key: 'limiteInferior' },
      { label: 'Excedente', key: 'excedente' },
      { label: '% sobre excedente', key: 'pct', pct: true },
      { label: 'Impuesto marginal', key: 'marginal' },
      { label: '(+) Cuota fija', key: 'cuotaFija' },
      { label: '(=) ISR determinado', key: 'determinado', negrita: true },
      { label: '(−) Pagos provisionales previos', key: 'pagosProvPrevios' },
      { label: '(−) ISR retenido acumulado', key: 'isrRetenidoAcum' },
      { label: '(=) ISR POR PAGAR', key: 'isrPorPagar', negrita: true, aCargo: true },
    ],
  },
  resico: {
    titulo: 'Cédula de ISR — RESICO persona física (626)',
    nota: 'Tasa sobre ingresos efectivamente cobrados, Art. 113-E LISR.',
    filas: [
      { label: 'Ingresos cobrados', key: 'ingreso', negrita: true },
      { label: 'Tasa aplicable', key: 'tasa', pct: true },
      { label: '(=) ISR determinado', key: 'isrDeterminado', negrita: true },
      { label: '(−) ISR retenido', key: 'isrRetenido' },
      { label: '(=) ISR POR PAGAR', key: 'isrPorPagar', negrita: true, aCargo: true },
    ],
  },
  'pm-601': {
    titulo: 'Cédula de ISR — Persona moral (601)',
    nota: 'Pagos provisionales sobre ingresos nominales y coeficiente de utilidad.',
    filas: [
      { label: 'Ingresos del mes', key: 'ingresoMes' },
      { label: 'Ingresos nominales acumulados', key: 'ingresoAcum', negrita: true },
      { label: 'Coeficiente de utilidad', key: 'coeficiente' },
      { label: '(=) Utilidad estimada', key: 'utilidad', negrita: true },
      { label: 'Tasa', key: 'tasa', pct: true },
      { label: '(=) ISR determinado', key: 'isrDeterminado', negrita: true },
      { label: '(−) Pagos provisionales previos', key: 'pagosProvPrevios' },
      { label: '(−) ISR retenido acumulado', key: 'isrRetenidoAcum' },
      { label: '(=) ISR POR PAGAR', key: 'isrPorPagar', negrita: true, aCargo: true },
    ],
  },
};

const PLATAFORMAS_FILAS: RenglonCedula[] = [
  { label: 'Ingresos', key: 'ingreso', negrita: true },
  { label: 'ISR retenido por la plataforma', key: 'isrRetenido' },
  { label: 'IVA causado', key: 'ivaCausado' },
  { label: 'IVA retenido por la plataforma', key: 'ivaRetenido' },
];

/* Los renglones de la cédula de RETENCIONES salen del catálogo de conceptos, no
 * de una lista escrita a mano: el nombre que se ve en pantalla y el que sale en
 * el Excel son el mismo texto, y agregar un concepto no obliga a tocar tres
 * archivos para que no se contradigan. */
const nombreRet = (clave: string) =>
  CONCEPTOS_RETENCION.find((c) => c.clave === clave)?.nombre || clave;
const renglonRet = (clave: string): RenglonCedula => {
  const c = CONCEPTOS_RETENCION.find((x) => x.clave === clave);
  return { label: c?.nombre || clave, key: clave, labelCorto: c?.corto };
};

const RETENCIONES_FILAS: RenglonCedula[] = [
  { label: 'RETENCIONES A PROVEEDORES — ISR', key: '_s1', seccion: true },
  ...['ISR_RESICO', 'ISR_HONORARIOS', 'ISR_ARRENDAMIENTO', 'ISR_DIEZ', 'ISR_OTRAS'].map(renglonRet),
  { label: '(=) Total de ISR retenido a proveedores', key: 'totalIsrProveedores', negrita: true },

  { label: 'RETENCIONES A PROVEEDORES — IVA', key: '_s2', seccion: true },
  ...['IVA_DOS_TERCIOS', 'IVA_FLETES', 'IVA_SERVICIOS_PERSONAL', 'IVA_TOTAL', 'IVA_OTRAS'].map(renglonRet),
  { label: '(=) Total de IVA retenido a proveedores', key: 'totalIvaProveedores', negrita: true },

  { label: 'RETENCIONES A PROVEEDORES — IEPS', key: '_s3', seccion: true },
  renglonRet('IEPS_RET'),

  { label: 'RETENCIONES DE NÓMINA', key: '_s4', seccion: true },
  ...['NOM_SUELDOS', 'NOM_ASIMILADOS', 'NOM_JUBILACION'].map(renglonRet),
  { label: '(=) Total de ISR retenido de nómina', key: 'totalNominaIsr', negrita: true },
  renglonRet('NOM_SUBSIDIO'),
  { label: '(=) ISR de nómina a enterar', key: 'nominaAEnterar', negrita: true },

  { label: '(=) TOTAL DE RETENCIONES A ENTERAR', key: 'total', negrita: true, aCargo: true },
];

/** El mes que hay que resaltar: sólo si se está viendo el año en curso. */
function mesVigente(anio: number): number {
  const mx = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Mexico_City' }));
  return anio === mx.getFullYear() ? mx.getMonth() + 1 : 0;
}

/** Trae la cédula que toque, ya calculada por su propio motor. */
async function datosCedula(companyId: string, cedula: ClaveCedula, anio: number, origen: OrigenCedula = 'cfdi'): Promise<any> {
  if (cedula === 'isr-pf') return cedulaIsrPF(companyId, anio, origen);
  if (cedula === 'iva') return cedulaIva(companyId, anio, origen);
  if (cedula === 'resico') return cedulaResico(companyId, anio, origen);
  if (cedula === 'pm-601') return cedulaPM601(companyId, anio, origen);
  if (cedula === 'retenciones') return cedulaRetenciones(companyId, anio);
  return cedulaPlataformas(companyId, anio, origen);
}

/** Los bloques de la cédula: uno por actividad en plataformas, uno solo en las demás. */
function bloquesDe(cedula: ClaveCedula, d: any): Array<{ nombre?: string; filas: RenglonCedula[]; meses: any[] }> {
  if (cedula === 'plataformas') {
    return (d.actividades || []).map((a: any) => ({
      nombre: `${a.nombre} (ISR ${(Number(a.tasaIsr) * 100).toFixed(2)}%)`,
      filas: PLATAFORMAS_FILAS, meses: a.filas,
    }));
  }
  if (cedula === 'iva') return [{ filas: FILAS_IVA_XLS, meses: d.filas }];
  if (cedula === 'retenciones') return [{ filas: RETENCIONES_FILAS, meses: d.filas }];
  return [{ filas: CEDULAS[cedula as keyof typeof CEDULAS].filas, meses: d.filas }];
}

function tituloDe(cedula: ClaveCedula): string {
  if (cedula === 'iva') return 'Cédula de IVA (papel de trabajo)';
  if (cedula === 'plataformas') return 'Cédula de plataformas digitales (625)';
  if (cedula === 'retenciones') return 'Cédula de retenciones (la empresa como retenedor)';
  return CEDULAS[cedula as keyof typeof CEDULAS].titulo;
}

const valorCelda = (r: RenglonCedula, mes: any) => {
  const v = Number(mes?.[r.key] ?? 0);
  return r.pct ? v * 100 : v;
};

/** Cualquier cédula a Excel: conceptos en renglones, meses en columnas. */
export async function cedulaExcel(
  companyId: string, cedula: ClaveCedula, anio: number, origen: OrigenCedula = 'cfdi',
): Promise<{ buffer: Buffer; nombre: string }> {
  /* La de IVA ya tenía su exportador con su resaltado; se respeta. */
  if (cedula === 'iva') return cedulaIvaExcel(companyId, anio, origen);

  const [emp, d] = await Promise.all([empresaDe(companyId), datosCedula(companyId, cedula, anio, origen)]);
  const mesActual = mesVigente(anio);
  const AMARILLO = 'FFFFF176';
  const AMARILLO_HDR = 'FFF9A825';
  const cols = ['CONCEPTO', ...MES3];

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Cédula', { views: [{ state: 'frozen', xSplit: 1, ySplit: 6 }] });

  titulo(ws, tituloDe(cedula), cols.length);
  dato(ws, 3, 1, `Empresa:   ${emp.business_name}`, true);
  dato(ws, 3, 8, `RFC:   ${emp.rfc}`);
  dato(ws, 4, 1, `Ejercicio:   ${anio}`);
  dato(ws, 4, 8, `Generado:   ${fechaGen()}`);

  let fila = 6;
  for (const b of bloquesDe(cedula, d)) {
    if (b.nombre) {
      celda(ws, fila, 1, b.nombre, { negrita: true, centrado: false, fondo: C.tituloFondo });
      fila += 1;
    }
    encabezado(ws, fila, cols.map((t, i) => ({
      texto: t, color: (mesActual && i === mesActual) ? AMARILLO_HDR : C.identidad,
    })));
    fila += 1;
    for (const r of b.filas) {
      if (r.seccion) {
        celda(ws, fila, 1, r.label, { negrita: true, centrado: false, fondo: C.tituloFondo });
        fila += 1;
        continue;
      }
      const marcada = !!r.aCargo;
      celda(ws, fila, 1, r.label, {
        negrita: marcada || !!r.negrita, centrado: false,
        fondo: marcada ? AMARILLO : undefined,
      });
      for (let m = 0; m < 12; m++) {
        const resaltar = marcada || (!!mesActual && m + 1 === mesActual);
        celda(ws, fila, m + 2, valorCelda(r, b.meses[m]), {
          negrita: marcada, fondo: resaltar ? AMARILLO : undefined,
        });
      }
      fila += 1;
    }
    fila += 1;   // aire entre bloques
  }

  // En Excel no hay recorte: la columna se ensancha y cabe el nombre completo.
  anchos(ws, [cedula === 'retenciones' ? 46 : 30, ...new Array(12).fill(12)]);
  return { buffer: await aBuffer(wb, { empresaId: companyId }), nombre: `Cedula_${cedula}_${anio}.xlsx` };
}

/** La misma cédula a PDF, apaisada para que quepan los doce meses. */
export async function cedulaPdf(
  companyId: string, cedula: ClaveCedula, anio: number, origen: OrigenCedula = 'cfdi',
): Promise<{ buffer: Buffer; nombre: string }> {
  const [emp, d] = await Promise.all([empresaDe(companyId), datosCedula(companyId, cedula, anio, origen)]);
  const mesActual = mesVigente(anio);

  const columnas: ColumnaPdf[] = [
    { titulo: 'CONCEPTO', clave: 'concepto', ancho: cedula === 'retenciones' ? 4 : 3, align: 'left' },
    ...MES3.map((m, i) => ({
      titulo: mesActual && i + 1 === mesActual ? `${m} ‹` : m,
      clave: `m${i}`, ancho: 1.1, align: 'right' as const, pesos: true,
    })),
  ];

  const filas: Array<Record<string, any>> = [];
  for (const b of bloquesDe(cedula, d)) {
    if (b.nombre) filas.push({ concepto: b.nombre.toUpperCase() });
    for (const r of b.filas) {
      if (r.seccion) { filas.push({ concepto: r.label, _bold: true, _fondo: '#EEF2F7' }); continue; }
      const f: Record<string, any> = { concepto: r.labelCorto || r.label, _bold: !!r.negrita };
      for (let m = 0; m < 12; m++) f[`m${m}`] = valorCelda(r, b.meses[m]);
      filas.push(f);
    }
    filas.push({ concepto: '' });
  }

  const nota = cedula === 'iva'
    ? 'Papel de trabajo. Los importes salen de los CFDI; valídalos antes de declarar.'
    : cedula === 'plataformas'
      ? 'Ingresos capturados por actividad. Las retenciones son las de la plataforma.'
      : cedula === 'retenciones'
        ? 'Lo que la empresa RETIENE a proveedores y trabajadores y debe enterar (no es el '
          + 'IVA que le retienen a ella). El concepto se deduce de la tasa del CFDI y del '
          + 'régimen del emisor; lo que no empata queda en «otras».'
        : CEDULAS[cedula as keyof typeof CEDULAS].nota;

  const buffer = await reporteTablaPdf({
    titulo: tituloDe(cedula),
    empresa: emp.business_name,
    empresaId: companyId,
    rfc: emp.rfc,
    subtitulos: [`Ejercicio ${anio}`],
    columnas, filas,
    orientacion: 'landscape',
    nota: `${nota} Papel de trabajo interno: no sustituye la declaración.`,
  });
  return { buffer, nombre: `Cedula_${cedula}_${anio}.pdf` };
}

/* ═══════════════ Capítulo X + Art. 28-XXXII · Excel y PDF ═══════════════
 *
 * Éste NO es una matriz de doce meses como las otras cédulas: es un papel de
 * trabajo vertical, anual, que se lee de arriba abajo siguiendo el orden en que
 * la ley manda hacer el cálculo. Por eso tiene su propio armado en vez de
 * forzarlo al exportador de las demás.
 */

interface RenglonPapel { concepto: string; importe?: number | string; negrita?: boolean; titulo?: boolean; nota?: string }

function renglonesCapituloX(d: any): RenglonPapel[] {
  const f = (n: any) => Number(n) || 0;
  const pct = (n: any) => `${(Number(n) * 100).toFixed(2)} %`;
  const r: RenglonPapel[] = [];

  r.push({ concepto: `¿Le aplica el Capítulo X?  ${d.sujeto.aplica ? 'SÍ' : 'NO'}`, titulo: true });
  r.push({ concepto: d.sujeto.motivo });

  r.push({ concepto: 'DETERMINACIÓN DE LA UTILIDAD FISCAL', titulo: true });
  r.push({ concepto: 'Ingresos acumulables', importe: f(d.ingresosAcumulables), negrita: true });
  r.push({ concepto: '(−) Deducciones autorizadas del ejercicio', importe: f(d.deduccionesAutorizadas) });
  if (f(d.deduccionesArrastradas)) {
    r.push({ concepto: '(+) Deducciones no disminuidas de ejercicios anteriores', importe: f(d.deduccionesArrastradas) });
  }

  r.push({ concepto: 'LÍMITE DE LAS DEDUCCIONES (Art. 78-B)', titulo: true });
  r.push({ concepto: `Escalón: ingresos × ${FACTOR_ESCALON_78B}`, importe: f(d.deducciones.escalon) });
  r.push({
    concepto: `Fracción aplicable del Apartado A: ${d.deducciones.fraccion}`,
    nota: d.deducciones.fraccion === 'I'
      ? `Las deducciones caben en el escalón: el límite es deducciones × ${FACTOR_RECORTE_78B}.`
      : 'Las deducciones pasan el escalón: el límite es el escalón mismo.',
  });
  r.push({ concepto: '(=) Deducciones que SÍ se disminuyen', importe: f(d.deducciones.limite), negrita: true });
  r.push({ concepto: 'Deducciones que no se disminuyeron (se arrastran hasta 20 ejercicios)', importe: f(d.deducciones.noDisminuido) });
  r.push({ concepto: '(−) PTU pagada en el ejercicio', importe: f(d.ptuPagada) });
  r.push({ concepto: '(=) UTILIDAD FISCAL', importe: f(d.utilidadFiscal), negrita: true });

  r.push({ concepto: 'LÍMITE DE LAS PÉRDIDAS (Art. 78-C)', titulo: true });
  r.push({ concepto: `Tope: utilidad fiscal × ${FACTOR_PERDIDAS}`, importe: f(d.perdidas.limite) });
  r.push({ concepto: '(−) Pérdidas de ejercicios anteriores amortizadas', importe: f(d.perdidas.aplicables), negrita: true });
  r.push({ concepto: 'Pérdidas que quedan pendientes', importe: f(d.perdidas.pendientes) });

  r.push({ concepto: 'RESULTADO', titulo: true });
  r.push({ concepto: '(=) Resultado fiscal', importe: f(d.resultadoFiscal), negrita: true });
  r.push({ concepto: `Tasa ${pct(d.tasa)}`, importe: f(d.isr), negrita: true });
  r.push({ concepto: 'ISR sin los límites del Capítulo X', importe: f(d.efecto.isrSinLimites) });
  r.push({ concepto: 'Diferencia que cuesta el mecanismo', importe: f(d.efecto.diferencia), negrita: true });
  r.push({
    concepto: 'Renta gravable para la PTU (se determina SIN los límites)',
    importe: f(d.rentaGravablePtu),
    nota: 'Art. 78-A, segundo párrafo: el tope de deducciones no le sube la base del reparto a los trabajadores.',
  });

  r.push({ concepto: `INTERESES NETOS (Art. 28-XXXII, ${pct(d.intereses.porcentaje)})`, titulo: true });
  r.push({ concepto: d.intereses.motivo });
  if (d.intereses.aplica) {
    r.push({ concepto: 'Intereses netos del ejercicio', importe: f(d.intereses.interesesNetos) });
    r.push({ concepto: 'Utilidad fiscal ajustada', importe: f(d.intereses.utilidadFiscalAjustada) });
    r.push({ concepto: `Límite: utilidad fiscal ajustada × ${pct(d.intereses.porcentaje)}`, importe: f(d.intereses.limite) });
    r.push({ concepto: '(=) INTERESES NO DEDUCIBLES', importe: f(d.intereses.noDeducibles), negrita: true });
    r.push({ concepto: 'Se arrastran hasta diez ejercicios', importe: f(d.intereses.arrastre) });
  }
  return r;
}

export async function capituloXExcel(
  companyId: string, anio: number, origen: OrigenCedula = 'cfdi',
): Promise<{ buffer: Buffer; nombre: string }> {
  const [emp, d] = await Promise.all([empresaDe(companyId), cedulaCapituloXAnual(companyId, anio, origen)]);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Capítulo X');

  titulo(ws, 'Mecanismo de control de deducciones y pérdidas (Capítulo X, LISR 2027)', 3);
  dato(ws, 3, 1, `Empresa:   ${emp.business_name}`, true);
  dato(ws, 3, 3, `RFC:   ${emp.rfc}`);
  dato(ws, 4, 1, `Ejercicio:   ${anio}`);
  dato(ws, 4, 3, `Generado:   ${fechaGen()}`);

  let fila = 6;
  for (const x of renglonesCapituloX(d)) {
    if (x.titulo) {
      celda(ws, fila, 1, x.concepto, { negrita: true, centrado: false, fondo: C.tituloFondo });
      celda(ws, fila, 2, '', { fondo: C.tituloFondo });
      fila += 1; continue;
    }
    celda(ws, fila, 1, x.concepto, { negrita: !!x.negrita, centrado: false });
    if (x.importe !== undefined) celda(ws, fila, 2, x.importe as any, { negrita: !!x.negrita });
    if (x.nota) celda(ws, fila, 3, x.nota, { centrado: false });
    fila += 1;
  }

  fila += 1;
  for (const a of d.avisos || []) {
    celda(ws, fila, 1, `⚠ ${a}`, { centrado: false });
    fila += 1;
  }

  anchos(ws, [62, 20, 70]);
  return { buffer: await aBuffer(wb, { empresaId: companyId }), nombre: `Capitulo_X_${anio}.xlsx` };
}

export async function capituloXPdf(
  companyId: string, anio: number, origen: OrigenCedula = 'cfdi',
): Promise<{ buffer: Buffer; nombre: string }> {
  const [emp, d] = await Promise.all([empresaDe(companyId), cedulaCapituloXAnual(companyId, anio, origen)]);

  const filas = renglonesCapituloX(d).map((x) => ({
    concepto: x.titulo ? x.concepto.toUpperCase() : x.concepto,
    importe: x.importe === undefined ? '' : x.importe,
  }));

  const buffer = await reporteTablaPdf({
    titulo: 'Mecanismo de control de deducciones y pérdidas (Capítulo X)',
    empresa: emp.business_name,
    empresaId: companyId,
    rfc: emp.rfc,
    subtitulos: [
      `Ejercicio ${anio}`,
      `Arts. 78-A a 78-F y 28-XXXII LISR · reforma DOF 13/11/2026`,
      d.sujeto.aplica ? 'SUJETA al Capítulo X' : 'NO sujeta al Capítulo X',
    ],
    columnas: [
      { titulo: 'CONCEPTO', clave: 'concepto', ancho: 5, align: 'left' },
      { titulo: 'IMPORTE', clave: 'importe', ancho: 1.6, align: 'right', pesos: true },
    ],
    filas,
    orientacion: 'portrait',
    nota: (d.avisos || []).join(' · ') ||
      'Papel de trabajo interno: no sustituye la declaración anual.',
  });
  return { buffer, nombre: `Capitulo_X_${anio}.pdf` };
}
