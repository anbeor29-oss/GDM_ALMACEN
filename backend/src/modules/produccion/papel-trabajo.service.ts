/**
 * PAPEL DE TRABAJO DEL PILOTO (fase 8) — «una empresa, un producto, un mes,
 * cuadrado a mano».
 *
 *  Un Excel del mes con TODO lo que NEXO uso para costear y contabilizar, y al
 *  lado de cada cifra de NEXO una columna «a mano» que es una FORMULA de Excel
 *  sobre los datos de origen, y una columna «Diferencia». El contador no tiene
 *  que creerle a NEXO: recalcula en la hoja. Si una diferencia no es cero, ahi
 *  esta el error (y su orden, su insumo o su dia).
 *
 *  No escribe nada. Lee lo mismo que las pantallas: la foto del cierre, los
 *  consumos, las horas aplicadas, las entregas, el kardex y las polizas.
 */
import { query } from '../../config/database';
import { ValidationError } from '../../middleware/errorHandler';
import { enMexico, enMexicoSinZona, inicioEnMexico, fechaHoraMx } from '../../utils/fecha-mx';
import { ExcelJS, C, titulo, dato, encabezado, celda, anchos, aBuffer } from '../nomina/estilo-excel';
import { conciliacionDelMes, cuadreDelMes, costoVentasDelMes } from './contabilidad.service';

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
  'septiembre', 'octubre', 'noviembre', 'diciembre'];
const n = (v: any) => (v == null || v === '' ? 0 : Number(v));
const FILA0 = 7;   // primer renglon de datos (1 titulo, 3-4 encabezado, 6 columnas)

type Ws = ExcelJS.Worksheet;

function formula(ws: Ws, fila: number, col: number, f: string, fmt = '#,##0.00', tinta?: 'rojo') {
  const c = celda(ws, fila, col, 0, { tinta });
  c.value = { formula: f } as any;
  c.numFmt = fmt;
  return c;
}
const L = (col: number) => String.fromCharCode(64 + col);      // 1 → A (hasta Z alcanza)

function hoja(wb: ExcelJS.Workbook, nombre: string, tituloTxt: string, emp: any, periodo: string,
              cols: Array<[string, number]>, color = C.identidad) {
  const ws = wb.addWorksheet(nombre, { views: [{ state: 'frozen', ySplit: 6 }] });
  titulo(ws, tituloTxt, cols.length);
  dato(ws, 3, 1, `Empresa:   ${emp.business_name}`, true);
  dato(ws, 3, Math.min(6, cols.length), `RFC:   ${emp.rfc}`);
  dato(ws, 4, 1, `Periodo:   ${periodo} · generado ${fechaHoraMx()}`);
  encabezado(ws, 6, cols.map(([t]) => ({ texto: t, color })));
  anchos(ws, cols.map(([, w]) => w));
  return ws;
}

/** Renglon de totales: SUM de las columnas pedidas. */
function sumas(ws: Ws, fila: number, desde: number, hasta: number, cols: number[], fmt = '#,##0.00') {
  celda(ws, fila, 1, 'TOTALES', { negrita: true, fondo: C.tituloFondo });
  for (const col of cols) {
    const c = formula(ws, fila, col, hasta >= desde ? `SUM(${L(col)}${desde}:${L(col)}${hasta})` : '0', fmt);
    c.font = { ...(c.font || {}), bold: true };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: C.tituloFondo } };
  }
}

export async function papelDeTrabajoExcel(companyId: string, anio: number, mes: number) {
  if (!Number.isInteger(anio) || anio < 2000 || anio > 2100 || !Number.isInteger(mes) || mes < 1 || mes > 12) {
    throw new ValidationError('Periodo inválido.');
  }
  const emp = (await query<any>('SELECT business_name, rfc FROM companies WHERE id = $1', [companyId])).rows[0] || {};
  const periodo = `${MESES[mes - 1]} de ${anio}`;
  const delMes = `(${enMexico('o.cerrada_at')})::date >= make_date($2, $3, 1)
                  AND (${enMexico('o.cerrada_at')})::date < (make_date($2, $3, 1) + INTERVAL '1 month')`;
  const p = [companyId, anio, mes];

  const [ords, mat, mo, ent, pols, kdx, conc, cuadre, cv] = await Promise.all([
    query<any>(
      `SELECT o.folio, p.sku || ' — ' || p.name AS producto,
              TO_CHAR((${enMexico('o.cerrada_at')})::date, 'DD/MM/YYYY') AS cerrada,
              c.buenas::text, c.merma::text, c.material::text, c.mano_obra::text, c.maquina::text, c.energia::text,
              c.valor_subproductos::text, c.costo_merma_anormal::text, c.costo_unitario::text,
              c.valor_entregado_previo::text, c.costo_ultima_entrega::text, c.variacion::text
         FROM ordenes_produccion o JOIN orden_costos c ON c.orden_id = o.id JOIN products p ON p.id = o.product_id
        WHERE o.company_id = $1 AND o.deleted_at IS NULL AND o.estado = 'CERRADA' AND ${delMes}
        ORDER BY o.cerrada_at`, p),
    query<any>(
      `SELECT o.folio, pr.sku || ' — ' || pr.name AS insumo,
              SUM(CASE c.tipo WHEN 'CONSUMO' THEN c.cantidad ELSE -c.cantidad END)::text AS cantidad,
              SUM(CASE c.tipo WHEN 'CONSUMO' THEN 1 ELSE -1 END * COALESCE(c.costo_total, 0))::text AS costo,
              COALESCE(ROUND(SUM(CASE WHEN m.movement_type = 'PRODUCTION_OUT' THEN 1 ELSE -1 END
                                 * m.quantity * COALESCE(m.unit_cost, 0)), 2), 0)::text AS kardex
         FROM ordenes_produccion o
         JOIN orden_consumos c ON c.orden_id = o.id AND c.deleted_at IS NULL
         JOIN products pr ON pr.id = c.product_id
         LEFT JOIN inventory_movements m ON m.id = c.movement_id
        WHERE o.company_id = $1 AND o.deleted_at IS NULL AND o.estado = 'CERRADA' AND ${delMes}
        GROUP BY o.folio, o.cerrada_at, pr.sku, pr.name ORDER BY o.cerrada_at, pr.sku`, p),
    query<any>(
      `SELECT o.folio, rc.codigo || ' — ' || rc.nombre AS persona, TO_CHAR(l.fecha, 'DD/MM/YYYY') AS fecha,
              l.horas::text, l.tarifa_hora::text, l.importe::text
         FROM ordenes_produccion o
         JOIN reparto_lineas l ON l.orden_id = o.id
         JOIN repartos_mano_obra rp ON rp.id = l.reparto_id AND rp.estado = 'APLICADO'
         JOIN recursos rc ON rc.id = l.recurso_id
        WHERE o.company_id = $1 AND o.deleted_at IS NULL AND o.estado = 'CERRADA' AND ${delMes}
        ORDER BY o.cerrada_at, l.fecha, rc.codigo`, p),
    query<any>(
      `SELECT o.folio, pr.sku || ' — ' || pr.name AS producto, e.tipo, e.cantidad_almacen::text AS cantidad,
              e.costo_unitario::text, e.costo_total::text, e.es_cierre,
              COALESCE(ROUND(m.quantity * COALESCE(m.unit_cost, 0), 2), 0)::text AS kardex
         FROM ordenes_produccion o
         JOIN orden_entregas e ON e.orden_id = o.id
         JOIN products pr ON pr.id = e.product_id
         LEFT JOIN inventory_movements m ON m.id = e.movement_id
        WHERE o.company_id = $1 AND o.deleted_at IS NULL AND o.estado = 'CERRADA' AND ${delMes}
        ORDER BY o.cerrada_at, e.created_at`, p),
    query<any>(
      `SELECT e.folio, TO_CHAR(e.fecha, 'DD/MM/YYYY') AS fecha, e.concepto, a.codigo, a.nombre,
              l.cargo::text, l.abono::text
         FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id
         JOIN accounting_accounts a ON a.id = l.account_id
        WHERE e.company_id = $1 AND e.origen = 'PRODUCCION' AND e.estado <> 'BORRADOR'
          AND e.fecha >= make_date($2, $3, 1) AND e.fecha < (make_date($2, $3, 1) + INTERVAL '1 month')
        ORDER BY e.fecha, e.folio, l.cargo DESC`, p),
    query<any>(
      /* El dia y el corte del mes son los de Mexico, igual que en el kardex y en
       * el costo de ventas: asi ningun renglon de esta hoja dice un dia de otro
       * mes. Si el kardex cambia de corte, cambiar aqui tambien (ERRORES #210). */
      `SELECT TO_CHAR(${enMexicoSinZona('m.created_at')}, 'DD/MM/YYYY') AS fecha, pr.sku || ' — ' || pr.name AS producto,
              m.movement_type, m.quantity::text, COALESCE(m.unit_cost, 0)::text AS unit_cost
         FROM inventory_movements m JOIN products pr ON pr.id = m.product_id
        WHERE m.company_id = $1
          AND m.created_at >= ${inicioEnMexico('make_date($2, $3, 1)')}
          AND m.created_at < ${inicioEnMexico("make_date($2, $3, 1) + INTERVAL '1 month'")}
          AND m.product_id IN (SELECT r.product_id FROM recetas r WHERE r.company_id = $1
                               UNION SELECT s.product_id FROM receta_salidas s WHERE s.company_id = $1)
        ORDER BY m.created_at, pr.sku`, p),
    conciliacionDelMes(companyId, anio, mes),
    cuadreDelMes(companyId, anio, mes),
    costoVentasDelMes(companyId, anio, mes),
  ]);

  const wb = new ExcelJS.Workbook();

  /* --- Léeme ------------------------------------------------------------ */
  const lee = wb.addWorksheet('Léeme');
  titulo(lee, `Papel de trabajo de producción · ${periodo}`, 8);
  const lineas = [
    `Empresa: ${emp.business_name || ''}   RFC: ${emp.rfc || ''}`,
    '',
    'Para qué sirve: cuadrar A MANO el costeo y la contabilidad de producción del mes (fase 8, el piloto).',
    'En cada hoja, las columnas «a mano» son FÓRMULAS de Excel sobre los datos de origen; no las calculó NEXO.',
    'La columna «Diferencia» compara la fórmula contra lo que NEXO guardó. Debe dar cero.',
    'Excepción conocida: en Entregas, cantidad × unitario puede bailar un centavo por entrada (el unitario se guarda con 6 decimales).',
    '',
    'Hojas:',
    '  Órdenes — cada orden cerrada en el mes: costo real, distribuible, unitario y el cuadre del cierre.',
    '  Material — lo que cada orden sacó, insumo por insumo, contra el kardex.',
    '  Mano de obra — las horas aplicadas a cada orden por día, × su tarifa.',
    '  Entregas — lo que entró al almacén, contra el kardex.',
    '  Pólizas — las pólizas de producción del mes, renglón por renglón; cargos = abonos.',
    '  Puentes — mano de obra e indirectos: aplicado contra real y el saldo al cierre.',
    '  Kardex — los movimientos del mes de lo fabricado (ventas, devoluciones, ajustes).',
    '  Cuadre — póliza = orden = kardex, como lo revisa NEXO.',
    '',
    'Cuadre a mano sugerido (una empresa, un producto, un mes):',
    '  1. Material: suma de la hoja Material = columna Material de Órdenes = abono a materias primas en Pólizas.',
    '  2. Mano de obra: suma de la hoja Mano de obra = columna Mano de obra de Órdenes = abono al puente de mano de obra.',
    '  3. Terminados: Entregado + Última entrega + Subproductos de Órdenes = cargo a terminados en Pólizas.',
    '  4. Producción en proceso: cargos − abonos de esa cuenta en Pólizas = 0.',
    '  5. Puentes: el saldo al cierre queda en cero después de saldarlos.',
    '  6. Kardex: ventas − devoluciones al costo del kardex = costo de ventas de lo fabricado.',
  ];
  lineas.forEach((t, i) => dato(lee, 3 + i, 1, t, i === 0));
  lee.getColumn(1).width = 120;

  /* --- Órdenes ---------------------------------------------------------- */
  const o = hoja(wb, 'Órdenes', `Órdenes cerradas · ${periodo}`, emp, periodo, [
    ['Orden', 14], ['Producto', 30], ['Cerrada', 11], ['Buenas', 11], ['Merma', 10], ['Material', 13],
    ['Mano de obra', 13], ['Máquina', 12], ['Energía', 12], ['Costo real (a mano)', 14], ['Subproductos', 12],
    ['Merma anormal', 12], ['Distribuible (a mano)', 14], ['Unitario (a mano)', 13], ['Unitario NEXO', 13],
    ['Diferencia', 12], ['Entregado al estándar', 14], ['Última entrega', 13], ['Variación', 12],
    ['Cuadre del cierre (a mano)', 14],
  ]);
  let f = FILA0;
  for (const x of ords.rows) {
    [x.folio, x.producto, x.cerrada].forEach((v, i) => celda(o, f, i + 1, v));
    celda(o, f, 4, n(x.buenas), { pesos: false }); celda(o, f, 5, n(x.merma), { pesos: false });
    [x.material, x.mano_obra, x.maquina, x.energia].forEach((v, i) => celda(o, f, 6 + i, n(v)));
    formula(o, f, 10, `F${f}+G${f}+H${f}+I${f}`);
    celda(o, f, 11, n(x.valor_subproductos)); celda(o, f, 12, n(x.costo_merma_anormal));
    formula(o, f, 13, `J${f}-K${f}-L${f}`);
    formula(o, f, 14, `IF(D${f}>0,M${f}/D${f},0)`, '0.000000');
    const u = celda(o, f, 15, n(x.costo_unitario)); u.numFmt = '0.000000';
    formula(o, f, 16, `ROUND(N${f}-O${f},6)`, '0.000000', 'rojo');
    celda(o, f, 17, n(x.valor_entregado_previo)); celda(o, f, 18, n(x.costo_ultima_entrega)); celda(o, f, 19, n(x.variacion));
    formula(o, f, 20, `ROUND(J${f}-Q${f}-R${f}-K${f}-L${f}-S${f},2)`, '#,##0.00', 'rojo');
    f++;
  }
  if (!ords.rows.length) celda(o, f++, 1, `No se cerró ninguna orden en ${periodo}.`);
  sumas(o, f, FILA0, f - 1, [6, 7, 8, 9, 10, 11, 12, 13, 17, 18, 19, 20]);

  /* --- Material --------------------------------------------------------- */
  const m = hoja(wb, 'Material', `Material por orden e insumo · ${periodo}`, emp, periodo, [
    ['Orden', 14], ['Insumo', 34], ['Cantidad neta', 13], ['Costo neto (orden)', 14], ['Precio promedio (a mano)', 14],
    ['Kardex', 13], ['Diferencia', 12],
  ]);
  f = FILA0;
  for (const x of mat.rows) {
    celda(m, f, 1, x.folio); celda(m, f, 2, x.insumo);
    const q = celda(m, f, 3, n(x.cantidad)); q.numFmt = '#,##0.######';
    celda(m, f, 4, n(x.costo));
    formula(m, f, 5, `IF(C${f}<>0,D${f}/C${f},0)`, '0.000000');
    celda(m, f, 6, n(x.kardex));
    formula(m, f, 7, `ROUND(D${f}-F${f},2)`, '#,##0.00', 'rojo');
    f++;
  }
  sumas(m, f, FILA0, f - 1, [4, 6, 7]);

  /* --- Mano de obra ----------------------------------------------------- */
  const h = hoja(wb, 'Mano de obra', `Horas aplicadas a las órdenes · ${periodo}`, emp, periodo, [
    ['Orden', 14], ['Persona', 30], ['Día', 11], ['Horas', 10], ['Tarifa por hora', 13], ['Importe NEXO', 13],
    ['Importe (a mano)', 13], ['Diferencia', 12],
  ]);
  f = FILA0;
  for (const x of mo.rows) {
    [x.folio, x.persona, x.fecha].forEach((v, i) => celda(h, f, i + 1, v));
    const hh = celda(h, f, 4, n(x.horas)); hh.numFmt = '0.0000';
    const t = celda(h, f, 5, n(x.tarifa_hora)); t.numFmt = '#,##0.0000';
    celda(h, f, 6, n(x.importe));
    formula(h, f, 7, `ROUND(D${f}*E${f},2)`);
    formula(h, f, 8, `ROUND(F${f}-G${f},2)`, '#,##0.00', 'rojo');
    f++;
  }
  sumas(h, f, FILA0, f - 1, [4, 6, 7, 8]);

  /* --- Entregas --------------------------------------------------------- */
  const e = hoja(wb, 'Entregas', `Lo que entró al almacén · ${periodo}`, emp, periodo, [
    ['Orden', 14], ['Producto', 30], ['Tipo', 12], ['Cantidad', 12], ['Costo unitario', 13], ['Costo NEXO', 13],
    ['Costo (a mano)', 13], ['Diferencia', 12], ['Kardex', 13], ['¿Cierre?', 9],
  ]);
  f = FILA0;
  for (const x of ent.rows) {
    [x.folio, x.producto, x.tipo].forEach((v, i) => celda(e, f, i + 1, v));
    const q = celda(e, f, 4, n(x.cantidad)); q.numFmt = '#,##0.######';
    const u = celda(e, f, 5, n(x.costo_unitario)); u.numFmt = '0.000000';
    celda(e, f, 6, n(x.costo_total));
    formula(e, f, 7, `ROUND(D${f}*E${f},2)`);
    formula(e, f, 8, `ROUND(F${f}-G${f},2)`, '#,##0.00', 'rojo');
    celda(e, f, 9, n(x.kardex)); celda(e, f, 10, x.es_cierre ? 'Sí' : '', { centrado: true });
    f++;
  }
  sumas(e, f, FILA0, f - 1, [6, 7, 8, 9]);

  /* --- Pólizas ---------------------------------------------------------- */
  const pz = hoja(wb, 'Pólizas', `Pólizas de producción · ${periodo}`, emp, periodo, [
    ['Póliza', 9], ['Fecha', 11], ['Concepto', 46], ['Cuenta', 14], ['Nombre', 34], ['Cargo', 13], ['Abono', 13],
  ]);
  f = FILA0;
  for (const x of pols.rows) {
    [x.folio, x.fecha, x.concepto, x.codigo, x.nombre].forEach((v, i) => celda(pz, f, i + 1, v));
    celda(pz, f, 6, n(x.cargo)); celda(pz, f, 7, n(x.abono));
    f++;
  }
  sumas(pz, f, FILA0, f - 1, [6, 7]);
  celda(pz, f + 1, 5, 'Cargos − abonos (debe ser 0)', { negrita: true });
  formula(pz, f + 1, 6, `ROUND(F${f}-G${f},2)`, '#,##0.00', 'rojo');

  /* --- Puentes ---------------------------------------------------------- */
  const pu = hoja(wb, 'Puentes', `Cuentas puente · ${periodo}`, emp, periodo, [
    ['Puente', 26], ['Aplicado en el mes', 15], ['Real del mes', 14], ['No absorbido (a mano)', 15],
    ['Saldo al cierre', 14], ['Saldado con la póliza', 16], ['De dónde sale lo real', 50],
  ]);
  f = FILA0;
  for (const x of conc.puentes as any[]) {
    celda(pu, f, 1, x.nombre);
    celda(pu, f, 2, n(x.aplicadoMes)); celda(pu, f, 3, n(x.real));
    formula(pu, f, 4, `C${f}-B${f}`);
    celda(pu, f, 5, n(x.saldoAlCierre)); celda(pu, f, 6, x.poliza ? String(x.poliza.folio) : 'sin saldar');
    celda(pu, f, 7, x.puente === 'MO'
      ? `Nómina cerrada de ${x.detalleReal.personas} persona(s) ligada(s): ${x.detalleReal.nomina}`
      : `Depreciación de las máquinas ${x.detalleReal.depreciacion} + energía del mes ${x.detalleReal.energia}`);
    f++;
  }

  /* --- Kardex de lo fabricado ------------------------------------------- */
  const k = hoja(wb, 'Kardex', `Kardex de lo fabricado · ${periodo}`, emp, periodo, [
    ['Fecha', 11], ['Producto', 30], ['Movimiento', 18], ['Cantidad', 12], ['Costo unitario', 13], ['Importe (a mano)', 14],
  ]);
  f = FILA0;
  for (const x of kdx.rows) {
    [x.fecha, x.producto, x.movement_type].forEach((v, i) => celda(k, f, i + 1, v));
    const q = celda(k, f, 4, n(x.quantity)); q.numFmt = '#,##0.######';
    const u = celda(k, f, 5, n(x.unit_cost)); u.numFmt = '0.000000';
    formula(k, f, 6, `D${f}*E${f}`);
    f++;
  }
  const fin = f - 1;
  f++;
  celda(k, f, 2, 'Costo de ventas (a mano): ventas − devoluciones', { negrita: true });
  formula(k, f, 6, fin >= FILA0
    ? `ROUND(SUMIF(C${FILA0}:C${fin},"SALE_OUT",F${FILA0}:F${fin})-SUMIF(C${FILA0}:C${fin},"CUSTOMER_RETURN",F${FILA0}:F${fin}),2)` : '0');
  celda(k, f + 1, 2, 'Costo de ventas según NEXO', { negrita: true });
  celda(k, f + 1, 6, n(cv.total));
  celda(k, f + 2, 2, 'Diferencia', { negrita: true });
  formula(k, f + 2, 6, `ROUND(F${f}-F${f + 1},2)`, '#,##0.00', 'rojo');

  /* --- Cuadre ----------------------------------------------------------- */
  const cu = hoja(wb, 'Cuadre', `Póliza = orden = kardex · ${periodo}`, emp, periodo, [
    ['Orden', 14], ['Póliza', 9], ['Material póliza', 13], ['Material orden', 13], ['Material kardex', 13],
    ['Terminados póliza', 14], ['Terminados orden', 14], ['Terminados kardex', 14], ['¿Cuadra?', 10],
  ]);
  f = FILA0;
  for (const x of cuadre.ordenes as any[]) {
    celda(cu, f, 1, x.folio); celda(cu, f, 2, x.poliza ? String(x.poliza) : 'pendiente');
    [x.material.poliza, x.material.orden, x.material.kardex, x.terminados.poliza, x.terminados.orden, x.terminados.kardex]
      .forEach((v, i) => celda(cu, f, 3 + i, n(v)));
    celda(cu, f, 9, x.material.cuadra && x.terminados.cuadra ? 'Sí' : 'NO', { centrado: true, tinta: x.material.cuadra && x.terminados.cuadra ? 'verde' : 'rojo' });
    f++;
  }
  f++;
  celda(cu, f, 1, 'Producción en proceso al cierre del mes (debe ser 0):', { negrita: true });
  celda(cu, f, 6, cuadre.saldoProduccionEnProceso == null ? 'sin cuenta asignada' : n(cuadre.saldoProduccionEnProceso));
  celda(cu, f + 1, 1, 'Material de órdenes todavía abiertas (el kardex ya lo sacó, la contabilidad aún no):', { negrita: true });
  celda(cu, f + 1, 6, n(cuadre.materialEnOrdenesAbiertas.total));

  const buffer = await aBuffer(wb, { empresaId: companyId });
  return { buffer, nombre: `papel-trabajo-produccion-${anio}-${String(mes).padStart(2, '0')}.xlsx` };
}
