/**
 * Cedulas del acreditamiento del IEPS del diesel (fr. I y IV) y de casetas (fr. V) a Excel y PDF.
 *  - Sin mes: ANUAL (resumen de los 12 meses; el Excel lleva ademas el detalle).
 *  - Con mes: MENSUAL (cada CFDI de diesel del mes con su cuota y su estado).
 */
import { ValidationError } from '../../middleware/errorHandler';
import { ExcelJS, C, titulo, dato, encabezado, celda, anchos, aBuffer } from '../nomina/estilo-excel';
import { reporteTablaPdf } from '../../utils/reporte-pdf';
import { fechaHoraMx } from '../../utils/fecha-mx';
import { nombreMes } from './periodos.service';
import { cedulaDiesel, CedulaDiesel, RenglonDiesel } from './estimulo-diesel.service';
import { cedulaCasetas, CedulaCasetas, RenglonCaseta } from './estimulo-casetas.service';

const ddmm = (iso: string) => iso.split('-').reverse().join('/');
const num = (s: string | null) => (s === null || s === '' ? '' : Number(s));
const ESTADO: Record<string, string> = { PROCEDE: 'Procede', REVISAR: 'Revisar', NO_PROCEDE: 'No procede', EXCLUIDO: 'No aplica' };
const DESTINO: Record<string, string> = { TRANSPORTE: 'Transporte (fr. IV)', MAQUINARIA: 'Maquinaria (fr. I)', NO_APLICA: 'No aplica' };

function validarMes(mes?: number) {
  if (mes !== undefined && (!Number.isInteger(mes) || mes < 1 || mes > 12)) throw new ValidationError('Mes inválido.');
}

function hojaDetalle(ws: ExcelJS.Worksheet, d: CedulaDiesel, rs: RenglonDiesel[], fila: number) {
  const cols = ['Fecha', 'UUID', 'RFC emisor', 'Emisor', 'Clave', 'Descripción', 'Litros', 'Importe', 'Método',
    'Forma(s) de pago', 'Destino', 'Unidad', 'Acuerdo', 'Cuota disminuida', 'Acreditable', 'Estado', 'Motivo'];
  encabezado(ws, fila, cols.map((t) => ({ texto: t, color: C.identidad })));
  fila++;
  for (const r of rs) {
    const v: any[] = [ddmm(r.fecha), r.uuid, r.rfcEmisor, r.nombreEmisor, r.clave, r.descripcion, num(r.litros),
      num(r.importe), r.metodoPago, r.formasTexto, DESTINO[r.destino], r.unidad, r.acuerdo || '', num(r.cuota),
      num(r.monto), ESTADO[r.estado], r.motivo];
    v.forEach((x, i) => {
      const c = celda(ws, fila, i + 1, x, { tinta: r.estado === 'NO_PROCEDE' ? 'rojo' : r.estado === 'PROCEDE' ? 'base' : 'gris' });
      if (i === 6 && typeof x === 'number') c.numFmt = '#,##0.000';
      if (i === 13 && typeof x === 'number') c.numFmt = '#,##0.000000';
    });
    fila++;
  }
  anchos(ws, [11, 38, 15, 30, 10, 30, 11, 13, 8, 22, 18, 16, 22, 13, 14, 11, 60]);
  return fila;
}

function encabezadoExcel(ws: ExcelJS.Worksheet, d: CedulaDiesel, sub: string) {
  titulo(ws, `Acreditamiento del IEPS del diésel · ${sub}`, 8);
  dato(ws, 3, 1, `Empresa:   ${d.empresa.nombre}`, true);
  dato(ws, 3, 6, `RFC:   ${d.empresa.rfc}`);
  dato(ws, 4, 1, `Régimen:   ${d.empresa.regimen || '—'}  ·  ${d.aplica.aplica ? 'APLICA' : 'NO APLICA'}: ${d.aplica.razon}`);
  dato(ws, 5, 1, `Fuente:   ${d.parametros?.fuente || 'sin parámetros verificados para el ejercicio'}`);
  dato(ws, 5, 6, `Generado:   ${fechaHoraMx()}`);
}

export async function dieselExcel(companyId: string, anio: number, mes?: number): Promise<{ buffer: Buffer; nombre: string }> {
  validarMes(mes);
  const d = await cedulaDiesel(companyId, anio);
  const wb = new ExcelJS.Workbook();

  if (mes) {
    const ws = wb.addWorksheet(`${nombreMes(mes)} ${anio}`.slice(0, 31));
    encabezadoExcel(ws, d, `${nombreMes(mes)} ${anio}`);
    let f = hojaDetalle(ws, d, d.renglones.filter((r) => r.mes === mes), 7);
    const m = d.meses[mes - 1];
    celda(ws, f + 1, 6, 'Acreditable del mes', { negrita: true });
    celda(ws, f + 1, 15, Number(m.monto), { negrita: true });
    celda(ws, f + 2, 6, 'Acumulado del ejercicio', { negrita: true });
    celda(ws, f + 2, 15, Number(m.acumulado), { negrita: true });
    f += 4;
    for (const a of d.avisos) { celda(ws, f++, 1, `⚠ ${a}`); }
    return { buffer: await aBuffer(wb, { empresaId: companyId }), nombre: `Diesel_IEPS_${anio}_${String(mes).padStart(2, '0')}.xlsx` };
  }

  const ws = wb.addWorksheet('Resumen anual');
  encabezadoExcel(ws, d, `Ejercicio ${anio}`);
  const cols = ['Mes', 'Litros que proceden', 'Acreditable', 'Acumulado', 'CFDI renglones', 'Proceden', 'Revisar', 'No proceden', 'No aplica'];
  encabezado(ws, 7, cols.map((t) => ({ texto: t, color: C.identidad })));
  let f = 8;
  for (const m of d.meses) {
    [nombreMes(m.mes), Number(m.litros), Number(m.monto), Number(m.acumulado), m.renglones, m.procede, m.revisar, m.noProcede, m.excluidos]
      .forEach((x, i) => { const c = celda(ws, f, i + 1, x, { pesos: i >= 1 && i <= 3 }); if (i === 1) c.numFmt = '#,##0.000'; });
    f++;
  }
  const t = d.total;
  ['TOTAL', Number(t.litros), Number(t.monto), '', d.renglones.length, t.procede, t.revisar, t.noProcede, t.excluidos]
    .forEach((x, i) => { const c = celda(ws, f, i + 1, x, { negrita: true, fondo: C.tituloFondo, pesos: i >= 1 && i <= 3 }); if (i === 1) c.numFmt = '#,##0.000'; });
  f += 2;
  for (const a of d.avisos) { celda(ws, f++, 1, `⚠ ${a}`); }
  anchos(ws, [14, 18, 16, 16, 14, 11, 11, 12, 11]);

  const wd = wb.addWorksheet('Detalle');
  encabezadoExcel(wd, d, `Detalle ${anio}`);
  hojaDetalle(wd, d, d.renglones, 7);
  return { buffer: await aBuffer(wb, { empresaId: companyId }), nombre: `Diesel_IEPS_${anio}.xlsx` };
}

export async function dieselPdf(companyId: string, anio: number, mes?: number): Promise<{ buffer: Buffer; nombre: string }> {
  validarMes(mes);
  const d = await cedulaDiesel(companyId, anio);
  const sub = [
    `Régimen ${d.empresa.regimen || '—'}: ${d.aplica.aplica ? 'APLICA' : 'NO APLICA'}`,
    d.parametros?.fuente || 'Sin parámetros verificados para el ejercicio',
  ];
  const nota = [...d.avisos, 'Papel de trabajo interno: no sustituye la declaración.'].join(' · ');

  if (mes) {
    const rs = d.renglones.filter((r) => r.mes === mes);
    const m = d.meses[mes - 1];
    // Los motivos completos van numerados al pie: en la tabla no caben y cortados no se entienden.
    const motivos = [...new Set(rs.map((r) => r.motivo).filter(Boolean))];
    const notaMes = [...motivos.map((t, i) => `(${i + 1}) ${t}`), nota].join(' · ');
    const buffer = await reporteTablaPdf({
      titulo: `Acreditamiento IEPS diésel · ${nombreMes(mes)} ${anio}`,
      empresa: d.empresa.nombre, rfc: d.empresa.rfc, empresaId: companyId,
      subtitulos: [...sub, `Acumulado del ejercicio al cierre del mes: $${Number(m.acumulado).toLocaleString('es-MX', { minimumFractionDigits: 2 })}`],
      columnas: [
        { titulo: 'FECHA', clave: 'fecha', ancho: 1 },
        { titulo: 'RFC EMISOR', clave: 'rfc', ancho: 1.4 },
        { titulo: 'LITROS', clave: 'litros', ancho: 1, align: 'right' },
        { titulo: 'PAGO', clave: 'pago', ancho: 1 },
        { titulo: 'DESTINO', clave: 'destino', ancho: 2 },
        { titulo: 'CUOTA', clave: 'cuota', ancho: 0.9, align: 'right' },
        { titulo: 'ACREDITABLE', clave: 'monto', ancho: 1.3, pesos: true },
        { titulo: 'ESTADO', clave: 'estado', ancho: 1.3 },
        { titulo: 'MOTIVO', clave: 'nm', ancho: 0.7, align: 'center' },
      ],
      filas: rs.map((r) => ({
        fecha: ddmm(r.fecha), rfc: r.rfcEmisor, litros: r.litros,
        pago: `${r.metodoPago} ${[...new Set(r.formas)].join(',') || '—'}`,
        destino: DESTINO[r.destino] + (r.unidad ? ` · ${r.unidad}` : ''),
        cuota: r.cuota ? Number(r.cuota).toFixed(4) : '—', monto: r.monto, estado: ESTADO[r.estado],
        nm: r.motivo ? `(${motivos.indexOf(r.motivo) + 1})` : '',
      })),
      totales: { fecha: 'TOTAL', litros: m.litros, monto: m.monto },
      orientacion: 'landscape', nota: notaMes,
    });
    return { buffer, nombre: `Diesel_IEPS_${anio}_${String(mes).padStart(2, '0')}.pdf` };
  }

  const buffer = await reporteTablaPdf({
    titulo: `Acreditamiento IEPS diésel · Ejercicio ${anio}`,
    empresa: d.empresa.nombre, rfc: d.empresa.rfc, empresaId: companyId,
    subtitulos: sub,
    columnas: [
      { titulo: 'MES', clave: 'mes', ancho: 1.4 },
      { titulo: 'LITROS QUE PROCEDEN', clave: 'litros', ancho: 1.5, align: 'right' },
      { titulo: 'ACREDITABLE', clave: 'monto', ancho: 1.4, pesos: true },
      { titulo: 'ACUMULADO', clave: 'acum', ancho: 1.4, pesos: true },
      { titulo: 'PROCEDEN', clave: 'pro', ancho: 0.9, align: 'right' },
      { titulo: 'REVISAR', clave: 'rev', ancho: 0.9, align: 'right' },
      { titulo: 'NO PROCEDEN', clave: 'no', ancho: 1, align: 'right' },
      { titulo: 'NO APLICA', clave: 'exc', ancho: 0.9, align: 'right' },
    ],
    filas: d.meses.map((m) => ({
      mes: nombreMes(m.mes), litros: m.litros, monto: m.monto, acum: m.acumulado,
      pro: m.procede, rev: m.revisar, no: m.noProcede, exc: m.excluidos,
    })),
    totales: { mes: 'TOTAL', litros: d.total.litros, monto: d.total.monto, pro: d.total.procede, rev: d.total.revisar, no: d.total.noProcede, exc: d.total.excluidos },
    orientacion: 'landscape', nota,
  });
  return { buffer, nombre: `Diesel_IEPS_${anio}.pdf` };
}

/* ══ CASETAS (fr. V; RMF 2026 regla 9.1.8) ═══════════════════════════════ */

function encabezadoCasetas(ws: ExcelJS.Worksheet, d: CedulaCasetas, sub: string) {
  titulo(ws, `Acreditamiento de casetas (LIF art. 20-A fr. V) · ${sub}`, 8);
  dato(ws, 3, 1, `Empresa:   ${d.empresa.nombre}`, true);
  dato(ws, 3, 6, `RFC:   ${d.empresa.rfc}`);
  dato(ws, 4, 1, `Régimen:   ${d.empresa.regimen || '—'}  ·  ${d.aplica.aplica ? 'APLICA' : 'NO APLICA'}: ${d.aplica.razon}`);
  dato(ws, 5, 1, `Fuente:   ${d.parametros ? `${d.parametros.fuenteTope}; factor ${d.parametros.factor} (${d.parametros.fuenteFactor})` : 'sin parámetros verificados para el ejercicio'}`);
  dato(ws, 5, 6, `Generado:   ${fechaHoraMx()}`);
}

function detalleCasetas(ws: ExcelJS.Worksheet, rs: RenglonCaseta[], fila: number) {
  const cols = ['Fecha', 'UUID', 'RFC emisor', 'Emisor', 'Clave', 'Descripción', 'Importe', 'Descuento', 'Base sin IVA',
    'Método', 'Forma(s) de pago', 'Destino', 'Unidad', 'Acreditable (50 %)', 'Estado', 'Motivo'];
  encabezado(ws, fila, cols.map((t) => ({ texto: t, color: C.identidad })));
  fila++;
  for (const r of rs) {
    [ddmm(r.fecha), r.uuid, r.rfcEmisor, r.nombreEmisor, r.clave, r.descripcion, num(r.importe), num(r.descuento),
      num(r.base), r.metodoPago, r.formasTexto, DESTINO[r.destino], r.unidad, num(r.monto), ESTADO[r.estado], r.motivo]
      .forEach((x, i) => celda(ws, fila, i + 1, x, { tinta: r.estado === 'NO_PROCEDE' ? 'rojo' : r.estado === 'PROCEDE' ? 'base' : 'gris' }));
    fila++;
  }
  anchos(ws, [11, 38, 15, 30, 10, 34, 12, 11, 13, 8, 22, 18, 16, 15, 11, 60]);
  return fila;
}

export async function casetasExcel(companyId: string, anio: number, mes?: number): Promise<{ buffer: Buffer; nombre: string }> {
  validarMes(mes);
  const d = await cedulaCasetas(companyId, anio);
  const wb = new ExcelJS.Workbook();
  if (mes) {
    const ws = wb.addWorksheet(`${nombreMes(mes)} ${anio}`.slice(0, 31));
    encabezadoCasetas(ws, d, `${nombreMes(mes)} ${anio}`);
    let f = detalleCasetas(ws, d.renglones.filter((r) => r.mes === mes), 7);
    const m = d.meses[mes - 1];
    celda(ws, f + 1, 6, 'Acreditable del mes', { negrita: true }); celda(ws, f + 1, 14, Number(m.monto), { negrita: true });
    celda(ws, f + 2, 6, 'Acumulado del ejercicio', { negrita: true }); celda(ws, f + 2, 14, Number(m.acumulado), { negrita: true });
    f += 4;
    for (const a of d.avisos) celda(ws, f++, 1, `⚠ ${a}`);
    return { buffer: await aBuffer(wb, { empresaId: companyId }), nombre: `Casetas_${anio}_${String(mes).padStart(2, '0')}.xlsx` };
  }
  const ws = wb.addWorksheet('Resumen anual');
  encabezadoCasetas(ws, d, `Ejercicio ${anio}`);
  encabezado(ws, 7, ['Mes', 'Base sin IVA que procede', 'Acreditable (50 %)', 'Acumulado', 'Renglones', 'Proceden', 'Revisar', 'No proceden', 'No aplica']
    .map((t) => ({ texto: t, color: C.identidad })));
  let f = 8;
  for (const m of d.meses) {
    [nombreMes(m.mes), Number(m.base), Number(m.monto), Number(m.acumulado), m.renglones, m.procede, m.revisar, m.noProcede, m.excluidos]
      .forEach((x, i) => celda(ws, f, i + 1, x, { pesos: i >= 1 && i <= 3 }));
    f++;
  }
  ['TOTAL', Number(d.total.base), Number(d.total.monto), '', d.renglones.length, d.total.procede, d.total.revisar, d.total.noProcede, d.total.excluidos]
    .forEach((x, i) => celda(ws, f, i + 1, x, { negrita: true, fondo: C.tituloFondo, pesos: i >= 1 && i <= 3 }));
  f += 2;
  for (const a of d.avisos) celda(ws, f++, 1, `⚠ ${a}`);
  anchos(ws, [14, 20, 18, 16, 11, 11, 11, 12, 11]);

  const wd = wb.addWorksheet('Detalle');
  encabezadoCasetas(wd, d, `Detalle ${anio}`);
  detalleCasetas(wd, d.renglones, 7);

  // Inventario para el aviso de marzo (regla 9.1.8-I, incisos a) a d)).
  const wi = wb.addWorksheet('Inventario aviso marzo');
  encabezadoCasetas(wi, d, `Inventario de vehículos ${anio} (aviso de marzo ${anio + 1})`);
  encabezado(wi, 7, ['Unidad (alias)', 'Nombre técnico (configuración SAT)', 'Nombre comercial', 'Capacidad de carga o pasajeros',
    'Peso bruto vehicular (t)', 'Modelo', 'Placa', 'Núm. de serie / control', 'Alta en NEXO', 'Baja']
    .map((t) => ({ texto: t, color: C.identidad })));
  f = 8;
  for (const v of d.inventario) {
    [v.alias, `${v.configuracion} ${v.descripcionConfig}`.trim(), '', '', Number(v.pesoBruto), v.modelo, v.placa, '',
      ddmm(v.alta), v.baja ? ddmm(v.baja) : '']
      .forEach((x, i) => { const c = celda(wi, f, i + 1, x, { pesos: false }); if (i === 4) c.numFmt = '#,##0.000'; });
    f++;
  }
  celda(wi, f + 1, 1, 'Nombre comercial, capacidad y número de serie no están en Carta Porte: complétalos antes de presentar el aviso. La fecha de alta es la de captura en NEXO, no necesariamente la de incorporación al inventario.');
  anchos(wi, [16, 48, 20, 22, 14, 9, 11, 22, 12, 12]);
  return { buffer: await aBuffer(wb, { empresaId: companyId }), nombre: `Casetas_${anio}.xlsx` };
}

export async function casetasPdf(companyId: string, anio: number, mes?: number): Promise<{ buffer: Buffer; nombre: string }> {
  validarMes(mes);
  const d = await cedulaCasetas(companyId, anio);
  const sub = [
    `Régimen ${d.empresa.regimen || '—'}: ${d.aplica.aplica ? 'APLICA' : 'NO APLICA'} · Transporte exclusivo: ${d.perfil.transporteExclusivo === null ? 'sin indicar' : d.perfil.transporteExclusivo ? 'sí' : 'no'}`,
    d.parametros ? `${d.parametros.fuenteTope} · factor ${d.parametros.factor} (${d.parametros.fuenteFactor})` : 'Sin parámetros verificados para el ejercicio',
  ];
  const nota = [...d.avisos, 'Papel de trabajo interno: no sustituye la declaración ni el aviso.'].join(' · ');
  if (mes) {
    const rs = d.renglones.filter((r) => r.mes === mes);
    const m = d.meses[mes - 1];
    const motivos = [...new Set(rs.map((r) => r.motivo).filter(Boolean))];
    const buffer = await reporteTablaPdf({
      titulo: `Acreditamiento de casetas · ${nombreMes(mes)} ${anio}`,
      empresa: d.empresa.nombre, rfc: d.empresa.rfc, empresaId: companyId,
      subtitulos: [...sub, `Acumulado del ejercicio al cierre del mes: $${Number(m.acumulado).toLocaleString('es-MX', { minimumFractionDigits: 2 })}`],
      columnas: [
        { titulo: 'FECHA', clave: 'fecha', ancho: 1 },
        { titulo: 'RFC EMISOR', clave: 'rfc', ancho: 1.4 },
        { titulo: 'CLAVE', clave: 'clave', ancho: 1 },
        { titulo: 'PAGO', clave: 'pago', ancho: 1 },
        { titulo: 'UNIDAD', clave: 'unidad', ancho: 1.4 },
        { titulo: 'BASE SIN IVA', clave: 'base', ancho: 1.3, pesos: true },
        { titulo: 'ACREDITABLE', clave: 'monto', ancho: 1.3, pesos: true },
        { titulo: 'ESTADO', clave: 'estado', ancho: 1.2 },
        { titulo: 'MOTIVO', clave: 'nm', ancho: 0.7, align: 'center' },
      ],
      filas: rs.map((r) => ({
        fecha: ddmm(r.fecha), rfc: r.rfcEmisor, clave: r.clave,
        pago: `${r.metodoPago} ${[...new Set(r.formas)].join(',') || '—'}`, unidad: r.unidad || '—',
        base: r.base, monto: r.monto, estado: ESTADO[r.estado],
        nm: r.motivo ? `(${motivos.indexOf(r.motivo) + 1})` : '',
      })),
      totales: { fecha: 'TOTAL QUE PROCEDE', base: m.base, monto: m.monto },
      orientacion: 'landscape', nota: [...motivos.map((t, i) => `(${i + 1}) ${t}`), nota].join(' · '),
    });
    return { buffer, nombre: `Casetas_${anio}_${String(mes).padStart(2, '0')}.pdf` };
  }
  const buffer = await reporteTablaPdf({
    titulo: `Acreditamiento de casetas · Ejercicio ${anio}`,
    empresa: d.empresa.nombre, rfc: d.empresa.rfc, empresaId: companyId, subtitulos: sub,
    columnas: [
      { titulo: 'MES', clave: 'mes', ancho: 1.4 },
      { titulo: 'BASE SIN IVA', clave: 'base', ancho: 1.5, pesos: true },
      { titulo: 'ACREDITABLE', clave: 'monto', ancho: 1.4, pesos: true },
      { titulo: 'ACUMULADO', clave: 'acum', ancho: 1.4, pesos: true },
      { titulo: 'PROCEDEN', clave: 'pro', ancho: 0.9, align: 'right' },
      { titulo: 'REVISAR', clave: 'rev', ancho: 0.9, align: 'right' },
      { titulo: 'NO PROCEDEN', clave: 'no', ancho: 1, align: 'right' },
      { titulo: 'NO APLICA', clave: 'exc', ancho: 0.9, align: 'right' },
    ],
    filas: d.meses.map((m) => ({ mes: nombreMes(m.mes), base: m.base, monto: m.monto, acum: m.acumulado,
      pro: m.procede, rev: m.revisar, no: m.noProcede, exc: m.excluidos })),
    totales: { mes: 'TOTAL', base: d.total.base, monto: d.total.monto, pro: d.total.procede, rev: d.total.revisar, no: d.total.noProcede, exc: d.total.excluidos },
    orientacion: 'landscape', nota,
  });
  return { buffer, nombre: `Casetas_${anio}.pdf` };
}
