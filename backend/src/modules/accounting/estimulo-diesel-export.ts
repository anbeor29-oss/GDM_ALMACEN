/**
 * Cedulas del acreditamiento del IEPS del diesel (fr. I y IV) y de casetas (fr. V) a Excel y PDF.
 *  - Sin mes: ANUAL (resumen de los 12 meses; el Excel lleva ademas el detalle).
 *  - Con mes: MENSUAL (cada CFDI de diesel del mes con su cuota y su estado).
 */
import { ValidationError } from '../../middleware/errorHandler';
import { ExcelJS, C, titulo, dato, encabezado, celda, anchos, aBuffer } from '../nomina/estilo-excel';
import { reporteTablaPdf, ColumnaPdf } from '../../utils/reporte-pdf';
import { fechaHoraMx } from '../../utils/fecha-mx';
import { nombreMes } from './periodos.service';
import { cedulaDiesel, CedulaDiesel, RenglonDiesel } from './estimulo-diesel.service';
import { cedulaCasetas, CedulaCasetas, RenglonCaseta } from './estimulo-casetas.service';
import { cedulaAgro, CedulaAgro, RenglonAgro } from './estimulo-agro.service';
import { cedulaMarino, comprobantesTrimestre } from './estimulo-marino.service';

const ddmm = (iso: string) => iso.split('-').reverse().join('/');
const num = (s: string | null) => (s === null || s === '' ? '' : Number(s));
const ESTADO: Record<string, string> = { PROCEDE: 'Procede', REVISAR: 'Revisar', NO_PROCEDE: 'No procede', EXCLUIDO: 'No aplica' };
const DESTINO: Record<string, string> = { TRANSPORTE: 'Transporte (fr. IV)', MAQUINARIA: 'Maquinaria (fr. I)', AGROPECUARIO: 'Agropecuario (fr. II-2)', MARINO: 'Vehículos marinos (fr. I)', NO_APLICA: 'No aplica' };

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
      num(r.importe), r.metodoPago, r.formasTexto, DESTINO[r.destino], r.embarcacion || r.unidad, r.acuerdo || '', num(r.cuota),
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

/* ══ CASETAS (fr. V; RMF 2026 y 2027, regla 9.1.8) ═══════════════════════════════ */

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
  hojaInventario(wb.addWorksheet('Inventario aviso marzo'), d, anio);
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

/* ══ DIESEL AGROPECUARIO (fr. II num. 2 y fr. III) ═══════════════════════ */

const pesosTxt = (s: string | null) => (s ? `$${Number(s).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—');
const TRIM = ['enero a marzo', 'abril a junio', 'julio a septiembre', 'octubre a diciembre'];
const perfilAgroTexto = (d: CedulaAgro) =>
  `Agropecuario exclusivo: ${d.perfil.agroExclusivo === null ? 'sin indicar' : d.perfil.agroExclusivo ? 'sí' : 'no'} · ${d.perfil.agroModalidad === 'DEVOLUCION' ? `pide DEVOLUCIÓN (fr. III), socios: ${d.perfil.agroSocios ?? 'sin capturar'}` : 'ACREDITA contra ISR (fr. II num. 2)'}`;
const fuenteAgro = (d: CedulaAgro) => d.parametros
  ? `Factor ${d.parametros.factor} (${d.parametros.fuenteFactor}); IEPS art. 2o.-A ${d.parametros.cuota2A} $/l (${d.parametros.fuenteCuota2A})`
  : 'Sin parámetros verificados para el ejercicio';

function encabezadoAgro(ws: ExcelJS.Worksheet, d: CedulaAgro, sub: string) {
  titulo(ws, `Diésel agropecuario (LIF art. 20-A fr. II num. 2 y III) · ${sub}`, 8);
  dato(ws, 3, 1, `Empresa:   ${d.empresa.nombre}`, true);
  dato(ws, 3, 6, `RFC:   ${d.empresa.rfc}`);
  dato(ws, 4, 1, `Régimen:   ${d.empresa.regimen || '—'}  ·  ${d.aplica.aplica ? 'APLICA' : 'NO APLICA'}  ·  ${perfilAgroTexto(d)}`);
  dato(ws, 5, 1, `Fuente:   ${fuenteAgro(d)}`);
  dato(ws, 5, 6, `Generado:   ${fechaHoraMx()}`);
}

function detalleAgro(ws: ExcelJS.Worksheet, rs: RenglonAgro[], fila: number) {
  const cols = ['Fecha', 'UUID', 'RFC emisor', 'Emisor', 'Clave', 'Litros', 'Importe', 'Descuento', 'IVA', 'Precio con IVA',
    'IEPS 2o.-A', 'Base', 'Método', 'Forma(s) de pago', 'Unidad', 'Acreditable (× 0.355)', 'Estado', 'Motivo'];
  encabezado(ws, fila, cols.map((t) => ({ texto: t, color: C.identidad })));
  fila++;
  for (const r of rs) {
    [ddmm(r.fecha), r.uuid, r.rfcEmisor, r.nombreEmisor, r.clave, num(r.litros), num(r.importe), num(r.descuento), num(r.iva),
      num(r.bruto), num(r.ieps2A), num(r.base), r.metodoPago, r.formasTexto, r.unidad, num(r.monto), ESTADO[r.estado], r.motivo]
      .forEach((x, i) => celda(ws, fila, i + 1, x, { tinta: r.estado === 'NO_PROCEDE' ? 'rojo' : r.estado === 'PROCEDE' ? 'base' : 'gris' }));
    fila++;
  }
  anchos(ws, [11, 38, 15, 30, 10, 11, 12, 11, 11, 13, 12, 13, 8, 22, 16, 15, 11, 60]);
  return fila;
}

export async function agroExcel(companyId: string, anio: number, mes?: number): Promise<{ buffer: Buffer; nombre: string }> {
  validarMes(mes);
  const d = await cedulaAgro(companyId, anio);
  const wb = new ExcelJS.Workbook();
  if (mes) {
    const ws = wb.addWorksheet(`${nombreMes(mes)} ${anio}`.slice(0, 31));
    encabezadoAgro(ws, d, `${nombreMes(mes)} ${anio}`);
    let f = detalleAgro(ws, d.renglones.filter((r) => r.mes === mes), 7);
    const m = d.meses[mes - 1];
    celda(ws, f + 1, 4, 'Acreditable del mes (lo que procede)', { negrita: true }); celda(ws, f + 1, 16, Number(m.monto), { negrita: true });
    celda(ws, f + 2, 4, 'Acumulado del ejercicio', { negrita: true }); celda(ws, f + 2, 16, Number(m.acumulado), { negrita: true });
    if (d.perfil.agroModalidad === 'DEVOLUCION') {
      celda(ws, f + 3, 4, 'Devolución del mes (con el tope de la fr. III)', { negrita: true });
      celda(ws, f + 3, 16, Number(d.devolucion.meses[mes - 1].devolucion), { negrita: true });
    }
    f += 5;
    for (const a of d.avisos) celda(ws, f++, 1, `⚠ ${a}`);
    return { buffer: await aBuffer(wb, { empresaId: companyId }), nombre: `Diesel_agro_${anio}_${String(mes).padStart(2, '0')}.xlsx` };
  }
  const ws = wb.addWorksheet('Resumen anual');
  encabezadoAgro(ws, d, `Ejercicio ${anio}`);
  encabezado(ws, 7, ['Mes', 'Base que procede', 'Acreditable (× 0.355)', 'Acumulado', 'Devolución (fr. III)', 'Renglones', 'Proceden', 'Revisar', 'No proceden']
    .map((t) => ({ texto: t, color: C.identidad })));
  let f = 8;
  for (const m of d.meses) {
    [nombreMes(m.mes), Number(m.base), Number(m.monto), Number(m.acumulado), Number(d.devolucion.meses[m.mes - 1].devolucion),
      m.renglones, m.procede, m.revisar, m.noProcede]
      .forEach((x, i) => celda(ws, f, i + 1, x, { pesos: i >= 1 && i <= 4 }));
    f++;
  }
  ['TOTAL', Number(d.total.base), Number(d.total.monto), '', Number(d.devolucion.total), d.renglones.length, d.total.procede, d.total.revisar, d.total.noProcede]
    .forEach((x, i) => celda(ws, f, i + 1, x, { negrita: true, fondo: C.tituloFondo, pesos: i >= 1 && i <= 4 }));
  f += 2;
  for (const a of d.avisos) celda(ws, f++, 1, `⚠ ${a}`);
  anchos(ws, [14, 18, 20, 16, 18, 11, 11, 11, 12]);

  const wd = wb.addWorksheet('Detalle');
  encabezadoAgro(wd, d, `Detalle ${anio}`);
  detalleAgro(wd, d.renglones, 7);

  // Registro de control de consumo (fr. III, párrafo cuarto).
  const wr = wb.addWorksheet('Registro de consumo');
  encabezadoAgro(wr, d, `Registro de control de consumo ${anio}`);
  encabezado(wr, 7, ['Mes', 'Litros en actividades agropecuarias o silvícolas', 'Litros para otros fines', 'Total de litros']
    .map((t) => ({ texto: t, color: C.identidad })));
  f = 8;
  const lt = (s: string) => Number(s);
  for (const m of d.meses) {
    [nombreMes(m.mes), lt(m.litrosAgro), lt(m.litrosOtros), lt(m.litrosAgro) + lt(m.litrosOtros)]
      .forEach((x, i) => { const c = celda(wr, f, i + 1, x); if (i) c.numFmt = '#,##0.000'; });
    f++;
  }
  ['TOTAL', lt(d.total.litrosAgro), lt(d.total.litrosOtros), lt(d.total.litrosAgro) + lt(d.total.litrosOtros)]
    .forEach((x, i) => { const c = celda(wr, f, i + 1, x, { negrita: true, fondo: C.tituloFondo }); if (i) c.numFmt = '#,##0.000'; });
  celda(wr, f + 2, 1, 'Sale de las facturas de diésel de la bóveda según el destino que les diste. Es la base del registro mensual que pide la fr. III; si cargaste diésel que no está facturado o lo usaste distinto de como lo marcaste, corrígelo antes de anexarlo a la solicitud.');
  anchos(wr, [14, 30, 22, 16]);

  // Devolución trimestral (fr. III).
  const wt = wb.addWorksheet('Devolución trimestral');
  encabezadoAgro(wt, d, `Devolución trimestral ${anio}`);
  dato(wt, 6, 1, `Estado: ${d.devolucion.estado === 'OK' ? 'puede pedirla' : d.devolucion.estado === 'NO' ? 'NO puede pedirla' : 'por revisar'}${d.devolucion.motivo ? ` — ${d.devolucion.motivo}` : ''}  ·  Tope mensual: ${pesosTxt(d.devolucion.topeMensual)}  ·  Tope de ingresos ${anio - 1}: ${pesosTxt(d.devolucion.topeIngresos)} (ingresos según CFDI: ${d.devolucion.ingresosAnterior ? pesosTxt(d.devolucion.ingresosAnterior) : 'sin datos'})`);
  encabezado(wt, 8, ['Trimestre', 'Calculado con el factor', 'Devolución con el tope', 'Se solicita en', 'Vence (compra más antigua + 1 año)']
    .map((t) => ({ texto: t, color: C.identidad })));
  f = 9;
  for (const t of d.devolucion.trimestres) {
    [TRIM[t.trimestre - 1], Number(t.calculado), Number(t.devolucion), t.solicitar, t.vence ? ddmm(t.vence) : '—']
      .forEach((x, i) => celda(wt, f, i + 1, x, { pesos: i === 1 || i === 2 }));
    f++;
  }
  ['TOTAL', Number(sumarTxt(d.devolucion.trimestres.map((t) => t.calculado))), Number(d.devolucion.total), '', '']
    .forEach((x, i) => celda(wt, f, i + 1, x, { negrita: true, fondo: C.tituloFondo, pesos: i === 1 || i === 2 }));
  anchos(wt, [22, 20, 20, 18, 30]);
  return { buffer: await aBuffer(wb, { empresaId: companyId }), nombre: `Diesel_agro_${anio}.xlsx` };
}
const sumarTxt = (xs: string[]) => (xs.reduce((a, x) => a + Math.round(Number(x) * 100), 0) / 100).toFixed(2);

export async function agroPdf(companyId: string, anio: number, mes?: number): Promise<{ buffer: Buffer; nombre: string }> {
  validarMes(mes);
  const d = await cedulaAgro(companyId, anio);
  const dev = d.perfil.agroModalidad === 'DEVOLUCION';
  // Cada subtítulo cabe en un renglón: la fuente va partida en dos.
  const sub = [
    `Régimen ${d.empresa.regimen || '—'}: ${d.aplica.aplica ? 'APLICA' : 'NO APLICA'} · ${perfilAgroTexto(d)}`,
    ...(d.parametros
      ? [`Factor ${d.parametros.factor}: ${d.parametros.fuenteFactor}`,
        `IEPS del art. 2o.-A: ${d.parametros.cuota2A} pesos por litro, ${d.parametros.fuenteCuota2A.split(':')[0]}`]
      : ['Sin parámetros verificados para el ejercicio']),
  ];
  const nota = [...d.avisos, 'Base = precio con IVA − litros × IEPS del art. 2o.-A; acreditable = base × 0.355, redondeado una vez por renglón.',
    'Papel de trabajo interno: no sustituye la declaración ni la solicitud de devolución.'].join(' · ');
  if (mes) {
    const rs = d.renglones.filter((r) => r.mes === mes);
    const m = d.meses[mes - 1];
    const motivos = [...new Set(rs.map((r) => r.motivo).filter(Boolean))];
    const buffer = await reporteTablaPdf({
      titulo: `Diésel agropecuario · ${nombreMes(mes)} ${anio}`,
      empresa: d.empresa.nombre, rfc: d.empresa.rfc, empresaId: companyId,
      subtitulos: [...sub, `Acumulado del ejercicio al cierre del mes: $${Number(m.acumulado).toLocaleString('es-MX', { minimumFractionDigits: 2 })}`
        + (dev ? ` · devolución del mes con el tope: $${Number(d.devolucion.meses[mes - 1].devolucion).toLocaleString('es-MX', { minimumFractionDigits: 2 })}` : '')],
      columnas: [
        { titulo: 'FECHA', clave: 'fecha', ancho: 0.9 },
        { titulo: 'RFC EMISOR', clave: 'rfc', ancho: 1.3 },
        { titulo: 'LITROS', clave: 'litros', ancho: 0.8, align: 'right' },
        { titulo: 'PAGO', clave: 'pago', ancho: 0.9 },
        { titulo: 'CON IVA', clave: 'bruto', ancho: 1.1, pesos: true },
        { titulo: 'IEPS 2o.-A', clave: 'ieps', ancho: 1, pesos: true },
        { titulo: 'BASE', clave: 'base', ancho: 1.1, pesos: true },
        { titulo: 'ACREDITABLE', clave: 'monto', ancho: 1.1, pesos: true },
        { titulo: 'ESTADO', clave: 'estado', ancho: 1 },
        { titulo: 'MOTIVO', clave: 'nm', ancho: 0.6, align: 'center' },
      ],
      filas: rs.map((r) => ({
        fecha: ddmm(r.fecha), rfc: r.rfcEmisor, litros: r.litros,
        pago: `${r.metodoPago} ${[...new Set(r.formas)].join(',') || '—'}`,
        bruto: r.bruto, ieps: r.ieps2A, base: r.base, monto: r.monto, estado: ESTADO[r.estado],
        nm: r.motivo ? `(${motivos.indexOf(r.motivo) + 1})` : '',
      })),
      totales: { fecha: 'TOTAL', rfc: 'QUE PROCEDE', base: m.base, monto: m.monto },
      orientacion: 'landscape', nota: [...motivos.map((t, i) => `(${i + 1}) ${t}`), nota].join(' · '),
    });
    return { buffer, nombre: `Diesel_agro_${anio}_${String(mes).padStart(2, '0')}.pdf` };
  }
  const columnas: ColumnaPdf[] = [
      { titulo: 'MES', clave: 'mes', ancho: 1.1 },
      { titulo: 'LITROS AGRO', clave: 'la', ancho: 1.1, align: 'right' },
      { titulo: 'LITROS OTROS', clave: 'lo', ancho: 1.1, align: 'right' },
      { titulo: 'BASE', clave: 'base', ancho: 1.3, pesos: true },
      { titulo: 'ACREDITABLE', clave: 'monto', ancho: 1.3, pesos: true },
      { titulo: 'ACUMULADO', clave: 'acum', ancho: 1.3, pesos: true },
      ...(dev ? [{ titulo: 'DEVOLUCIÓN', clave: 'dev', ancho: 1.3, pesos: true } as ColumnaPdf] : []),
      { titulo: 'PROCEDEN', clave: 'pro', ancho: 0.9, align: 'right' },
      { titulo: 'REVISAR', clave: 'rev', ancho: 0.9, align: 'right' },
      { titulo: 'NO PROCEDEN', clave: 'no', ancho: 1.25, align: 'right' },
  ];
  const buffer = await reporteTablaPdf({
    titulo: `Diésel agropecuario · Ejercicio ${anio}`,
    empresa: d.empresa.nombre, rfc: d.empresa.rfc, empresaId: companyId, subtitulos: sub, columnas,
    filas: d.meses.map((m) => ({ mes: nombreMes(m.mes), la: m.litrosAgro, lo: m.litrosOtros, base: m.base, monto: m.monto,
      acum: m.acumulado, dev: d.devolucion.meses[m.mes - 1].devolucion, pro: m.procede, rev: m.revisar, no: m.noProcede })),
    totales: { mes: 'TOTAL', la: d.total.litrosAgro, lo: d.total.litrosOtros, base: d.total.base, monto: d.total.monto,
      dev: d.devolucion.total, pro: d.total.procede, rev: d.total.revisar, no: d.total.noProcede },
    orientacion: 'landscape',
    nota: [...(dev ? d.devolucion.trimestres.map((t) => `Trimestre ${TRIM[t.trimestre - 1]}: devolución $${Number(t.devolucion).toLocaleString('es-MX', { minimumFractionDigits: 2 })}, se solicita en ${t.solicitar}${t.vence ? `, vence ${ddmm(t.vence)}` : ''}`) : []), nota].join(' · '),
  });
  return { buffer, nombre: `Diesel_agro_${anio}.pdf` };
}

/* ══ AVISO DE MARZO DE CASETAS (regla 9.1.8-I) ═══════════════════════════ */

const CAP = (v: { capacidad: string | null; capacidadUnidad: string | null }) =>
  v.capacidad ? `${Number(v.capacidad).toLocaleString('es-MX')} ${v.capacidadUnidad === 'PASAJEROS' ? 'pasajeros' : 't'}` : '';
const IDENT = (v: { numInventario: string; numSerie: string; placa: string }) =>
  v.numInventario ? `Inv. ${v.numInventario}${v.placa ? ` · placa ${v.placa}` : ''}`
    : [v.numSerie ? `Serie ${v.numSerie}` : '', v.placa ? `placa ${v.placa}` : ''].filter(Boolean).join(' · ');

function hojaInventario(wi: ExcelJS.Worksheet, d: CedulaCasetas, anio: number) {
  encabezadoCasetas(wi, d, `Inventario de vehículos ${anio} (aviso de marzo ${anio + 1})`);
  encabezado(wi, 7, ['Denominación técnica', 'Nombre comercial', 'Capacidad de carga o pasajeros', 'Modelo',
    'Núm. de control de inventario', 'Núm. de serie', 'Placa', 'Alta / baja en el año', 'Origen', 'Le falta']
    .map((t) => ({ texto: t, color: C.identidad })));
  let f = 8;
  for (const v of d.inventario) {
    [v.nombreTecnico, v.nombreComercial, CAP(v), v.modelo ?? '', v.numInventario, v.numSerie, v.placa, v.movimiento,
      v.origen === 'REGISTRO' ? 'Capturado' : 'Sólo en Carta Porte', v.faltantes.join(', ')]
      .forEach((x, i) => celda(wi, f, i + 1, x, { tinta: i === 9 && v.faltantes.length ? 'rojo' : 'base' }));
    f++;
  }
  celda(wi, f + 1, 1, 'Regla 9.1.8-I (RMF 2026 y 2027): denominación técnica y comercial, capacidad, modelo, número de control de inventario o, en su defecto, número de serie y placa; fecha de alta o baja si cambió en el año. Se presenta por buzón tributario durante marzo del año siguiente.');
  anchos(wi, [40, 22, 20, 9, 20, 22, 11, 22, 18, 40]);
}

export async function avisoCasetas(companyId: string, anio: number, formato: 'excel' | 'pdf'): Promise<{ buffer: Buffer; nombre: string }> {
  const d = await cedulaCasetas(companyId, anio);
  const nombre = `Aviso_casetas_${anio + 1}_inventario_${anio}`;
  if (formato === 'excel') {
    const wb = new ExcelJS.Workbook();
    hojaInventario(wb.addWorksheet('Inventario aviso marzo'), d, anio);
    return { buffer: await aBuffer(wb, { empresaId: companyId }), nombre: `${nombre}.xlsx` };
  }
  const incompletos = d.inventario.filter((v) => v.faltantes.length).length;
  const buffer = await reporteTablaPdf({
    titulo: `Aviso de casetas · inventario de vehículos ${anio}`,
    empresa: d.empresa.nombre, rfc: d.empresa.rfc, empresaId: companyId,
    subtitulos: [
      `Se presenta por buzón tributario durante marzo de ${anio + 1} (RMF 2026 y 2027, regla 9.1.8-I).`,
      incompletos ? `${incompletos} vehículo(s) con datos incompletos (columna «Le falta»).` : 'Todos los vehículos traen los datos del aviso.',
    ],
    columnas: [
      { titulo: 'DENOMINACIÓN TÉCNICA', clave: 'tec', ancho: 2.4 },
      { titulo: 'NOMBRE COMERCIAL', clave: 'com', ancho: 1.5 },
      { titulo: 'CAPACIDAD', clave: 'cap', ancho: 1.1 },
      { titulo: 'MODELO', clave: 'mod', ancho: 0.7, align: 'center' },
      { titulo: 'INVENTARIO / SERIE Y PLACA', clave: 'id', ancho: 2 },
      { titulo: 'ALTA / BAJA', clave: 'mov', ancho: 1.3 },
      { titulo: 'LE FALTA', clave: 'falta', ancho: 1.8 },
    ],
    filas: d.inventario.map((v) => ({ tec: v.nombreTecnico, com: v.nombreComercial || '—', cap: CAP(v) || '—',
      mod: v.modelo ?? '—', id: IDENT(v) || '—', mov: v.movimiento || '—', falta: v.faltantes.join(', ') || '—' })),
    orientacion: 'landscape',
    nota: 'Papel de trabajo para preparar el aviso: NEXO no lo presenta. Los vehículos «sólo en Carta Porte» se listan para que ninguno se quede fuera; complétalos en Cédulas fiscales → Casetas → Vehículos del aviso.',
  });
  return { buffer, nombre: `${nombre}.pdf` };
}

/* ══ DIÉSEL MARINO (regla 9.1.2) ══════════════════════════════════════════ */

const n4 = (s: string | null) => (s === null ? '—' : Number(s).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 4 }));
const lts = (s: string) => Number(s).toLocaleString('es-MX', { minimumFractionDigits: 3, maximumFractionDigits: 3 });

export async function avisoMarino(companyId: string, anio: number, formato: 'excel' | 'pdf'): Promise<{ buffer: Buffer; nombre: string }> {
  const c = await cedulaMarino(companyId, anio);
  const nombre = `Aviso_embarcaciones_${anio}`;
  const filas = c.embarcaciones.map((e) => ({
    nom: e.nombre, mat: e.matricula, esl: e.esloraM ? `${n4(e.esloraM)} m` : '—', ton: e.tonelaje ? n4(e.tonelaje) : '—',
    cap: e.capacidadCombustibleL ? `${n4(e.capacidadCombustibleL)} L` : '—', con: e.consumoMnPorLitro ? `${n4(e.consumoMnPorLitro)} mn/L` : '—',
    plazo: ddmm(e.plazoAviso.fecha), falta: e.faltantes.join(', ') || '—',
  }));
  if (formato === 'excel') {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Aviso embarcaciones');
    titulo(ws, `Aviso de embarcaciones · ejercicio ${anio}`, 8);
    dato(ws, 3, 1, `Empresa:   ${c.empresa.nombre}`, true); dato(ws, 3, 6, `RFC:   ${c.empresa.rfc}`);
    dato(ws, 4, 1, 'RMF 2026 y 2027, regla 9.1.2-II: por buzón tributario a más tardar el 31 de marzo; las adquiridas en el año, dentro de los 30 días siguientes.');
    dato(ws, 5, 6, `Generado:   ${fechaHoraMx()}`);
    encabezado(ws, 7, ['a) Nombre', 'b) Matrícula', 'c) Eslora (m)', 'c) Tonelaje', 'd) Capacidad de combustible (L)',
      'e) Consumo promedio (millas náuticas por litro)', 'Vence el aviso', 'Le falta'].map((t) => ({ texto: t, color: C.identidad })));
    let f = 8;
    for (const e of c.embarcaciones) {
      [e.nombre, e.matricula, num(e.esloraM), num(e.tonelaje), num(e.capacidadCombustibleL), num(e.consumoMnPorLitro),
        ddmm(e.plazoAviso.fecha), e.faltantes.join(', ')]
        .forEach((x, i) => celda(ws, f, i + 1, x, { tinta: i === 7 && e.faltantes.length ? 'rojo' : 'base' }));
      f++;
    }
    f++;
    for (const a of c.avisos) celda(ws, f++, 1, `⚠ ${a}`);
    anchos(ws, [26, 18, 12, 12, 18, 22, 14, 40]);
    return { buffer: await aBuffer(wb, { empresaId: companyId }), nombre: `${nombre}.xlsx` };
  }
  const buffer = await reporteTablaPdf({
    titulo: `Aviso de embarcaciones · ejercicio ${anio}`,
    empresa: c.empresa.nombre, rfc: c.empresa.rfc, empresaId: companyId,
    subtitulos: [
      'Diésel para vehículos marinos (LIF art. 20-A fr. I, segundo párrafo; RMF 2026 y 2027, regla 9.1.2-II).',
      `A más tardar el 31/03/${anio} por buzón tributario; las embarcaciones adquiridas en el año, dentro de los 30 días siguientes.`,
    ],
    columnas: [
      { titulo: 'NOMBRE', clave: 'nom', ancho: 1.8 },
      { titulo: 'MATRÍCULA', clave: 'mat', ancho: 1.3 },
      { titulo: 'ESLORA', clave: 'esl', ancho: 0.9, align: 'right' },
      { titulo: 'TONELAJE', clave: 'ton', ancho: 0.9, align: 'right' },
      { titulo: 'CAP. COMBUSTIBLE', clave: 'cap', ancho: 1.2, align: 'right' },
      { titulo: 'CONSUMO PROMEDIO', clave: 'con', ancho: 1.2, align: 'right' },
      { titulo: 'VENCE', clave: 'plazo', ancho: 0.9, align: 'center' },
      { titulo: 'LE FALTA', clave: 'falta', ancho: 1.8 },
    ],
    filas, orientacion: 'landscape',
    nota: [...c.avisos, 'Papel de trabajo para preparar el aviso: NEXO no lo presenta.'].join(' · '),
  });
  return { buffer, nombre: `${nombre}.pdf` };
}

const TRIM_MESES = (t: number) => [3 * t - 2, 3 * t - 1, 3 * t];

export async function informeTrimestralMarino(companyId: string, anio: number, t: number, formato: 'excel' | 'pdf'): Promise<{ buffer: Buffer; nombre: string }> {
  if (!Number.isInteger(t) || t < 1 || t > 4) throw new ValidationError('Trimestre inválido (1 a 4).');
  const c = await cedulaMarino(companyId, anio);
  const meses = TRIM_MESES(t);
  const nombre = `Informe_embarcaciones_${anio}_T${t}`;
  if (formato === 'excel') {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(`T${t} ${anio}`);
    titulo(ws, `Informe trimestral de embarcaciones · ${TRIM[t - 1]} de ${anio}`, 8);
    dato(ws, 3, 1, `Empresa:   ${c.empresa.nombre}`, true); dato(ws, 3, 6, `RFC:   ${c.empresa.rfc}`);
    dato(ws, 4, 1, 'RMF 2026 y 2027, regla 9.1.2-III: por embarcación, litros consumidos por mes, millas náuticas recorridas en el mes y copia de los comprobantes.');
    dato(ws, 5, 6, `Generado:   ${fechaHoraMx()}`);
    encabezado(ws, 7, ['Embarcación', 'Matrícula', 'Mes', 'Litros (a)', 'Millas náuticas (b)', 'Millas por litro', 'Comprobantes', 'Acreditable']
      .map((x) => ({ texto: x, color: C.identidad })));
    let f = 8;
    for (const e of c.embarcaciones) {
      for (const m of meses) {
        const x = e.meses[m - 1];
        [e.nombre, e.matricula, nombreMes(m), Number(x.litros), x.millas === null ? '' : Number(x.millas),
          x.millasPorLitro === null ? '' : Number(x.millasPorLitro), x.comprobantes, Number(x.monto)]
          .forEach((v, i) => { const cc = celda(ws, f, i + 1, v, { pesos: i === 7 }); if (i === 3) cc.numFmt = '#,##0.000'; });
        f++;
      }
    }
    const wc = wb.addWorksheet('Comprobantes (c)');
    titulo(wc, `Comprobantes de la adquisición · ${TRIM[t - 1]} de ${anio}`, 8);
    encabezado(wc, 3, ['Embarcación', 'Fecha', 'UUID', 'RFC emisor', 'Emisor', 'Clave', 'Litros', 'Importe', 'Estado']
      .map((x) => ({ texto: x, color: C.identidad })));
    let g = 4;
    for (const e of c.embarcaciones) {
      for (const r of comprobantesTrimestre(c, e.id, t)) {
        [e.nombre, ddmm(r.fecha), r.uuid, r.rfcEmisor, r.nombreEmisor, r.clave, Number(r.litros), Number(r.importe), ESTADO[r.estado]]
          .forEach((v, i) => { const cc = celda(wc, g, i + 1, v, { pesos: i === 7 }); if (i === 6) cc.numFmt = '#,##0.000'; });
        g++;
      }
    }
    anchos(ws, [26, 16, 12, 13, 16, 14, 13, 14]);
    anchos(wc, [24, 11, 38, 15, 30, 10, 12, 13, 11]);
    return { buffer: await aBuffer(wb, { empresaId: companyId }), nombre: `${nombre}.xlsx` };
  }
  const filas: any[] = [];
  for (const e of c.embarcaciones) {
    for (const m of meses) {
      const x = e.meses[m - 1];
      filas.push({ emb: `${e.nombre} (${e.matricula})`, mes: nombreMes(m), lit: lts(x.litros), mi: x.millas === null ? '—' : n4(x.millas),
        mpl: n4(x.millasPorLitro), comp: x.comprobantes, monto: x.monto });
    }
  }
  const uuids = c.embarcaciones.flatMap((e) => comprobantesTrimestre(c, e.id, t).map((r) => `${e.nombre}: ${ddmm(r.fecha)} ${r.uuid} (${lts(r.litros)} L)`));
  const buffer = await reporteTablaPdf({
    titulo: `Informe trimestral de embarcaciones · ${TRIM[t - 1]} de ${anio}`,
    empresa: c.empresa.nombre, rfc: c.empresa.rfc, empresaId: companyId,
    subtitulos: ['RMF 2026 y 2027, regla 9.1.2-III: por embarcación, litros del mes, millas náuticas del mes y los comprobantes de la compra.'],
    columnas: [
      { titulo: 'EMBARCACIÓN', clave: 'emb', ancho: 2.2 },
      { titulo: 'MES', clave: 'mes', ancho: 1 },
      { titulo: 'LITROS', clave: 'lit', ancho: 1.1, align: 'right' },
      { titulo: 'MILLAS NÁUTICAS', clave: 'mi', ancho: 1.1, align: 'right' },
      { titulo: 'MILLAS / LITRO', clave: 'mpl', ancho: 1, align: 'right' },
      { titulo: 'COMPROBANTES', clave: 'comp', ancho: 0.9, align: 'right' },
      { titulo: 'ACREDITABLE', clave: 'monto', ancho: 1.2, pesos: true },
    ],
    filas, orientacion: 'landscape',
    nota: [`Comprobantes (inciso c): ${uuids.length ? uuids.join('; ') : 'ninguno en el trimestre'}`, ...c.avisos,
      'Papel de trabajo para preparar el informe: NEXO no lo presenta.'].join(' · '),
  });
  return { buffer, nombre: `${nombre}.pdf` };
}
