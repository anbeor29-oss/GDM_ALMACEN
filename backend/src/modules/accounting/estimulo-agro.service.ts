/**
 * Cedula del DIESEL AGROPECUARIO (LIF 2026/2027 art. 20-A fr. II num. 2 y fr. III).
 *
 * 1. Mismos XML que el diesel (cfdi_recibidos, claves de diesel/biodiesel); entran
 *    los renglones con destino AGROPECUARIO (asignado o por omision).
 * 2. Monto = [(Importe − Descuento + IVA del concepto) − litros × cuota del art.
 *    2o.-A] × 0.355, redondeado una vez (reglas en estimulo-diesel.ts).
 * 3. Devolucion (fr. III, persona moral del art. 74): tope mensual por socio,
 *    tope de ingresos del año anterior en UMA, solicitud trimestral.
 * 4. Registro de control de consumo (fr. III, parrafo cuarto): litros por mes,
 *    agropecuario contra otros fines, con TODO el diesel de la boveda.
 *
 * Papel de trabajo: no escribe polizas, no presenta la solicitud ni la declaracion.
 */
import { query } from '../../config/database';
import { NotFoundError, ValidationError } from '../../middleware/errorHandler';
import {
  aplicaRegimen, comprobanteDe, conceptosDiesel, formasDeComplemento, evaluarAgro, evaluarDevolucion,
  parametrosAgroDe, sumar, aEntero, aTexto, umaAnual, devolucionDelMes, solicitudTrimestre, traeLeyendaTarjeta,
  Destino, Estado, NOMBRE_FORMA, ParametrosAgro,
} from './estimulo-diesel';
import { CLAVES_DIESEL, CLAVE_MARITIMO, esDieselMaritimo, perfilDe, Perfil } from './estimulo-diesel.service';

export interface RenglonAgro {
  uuid: string; concepto: number; fecha: string; mes: number;
  rfcEmisor: string; nombreEmisor: string; clave: string; descripcion: string;
  litros: string; claveUnidad: string; importe: string; descuento: string; iva: string; moneda: string;
  bruto: string; ieps2A: string; base: string;
  metodoPago: string; formas: string[]; formasTexto: string;
  destino: Destino; destinoAsignado: boolean; unidad: string;
  estado: Estado; motivo: string; monto: string;
}
export interface MesAgro {
  mes: number; base: string; monto: string; acumulado: string; renglones: number;
  procede: number; revisar: number; noProcede: number; excluidos: number;
  litrosAgro: string; litrosOtros: string;   // registro de control de consumo
}
export interface TrimestreDevolucion {
  trimestre: number; calculado: string; devolucion: string; solicitar: string; vence: string | null;
}
export interface CedulaAgro {
  anio: number;
  empresa: { nombre: string; rfc: string; regimen: string };
  aplica: { aplica: boolean; razon: string };
  parametros: ParametrosAgro | null;
  perfil: Perfil;
  ingresosEjercicio: string;
  renglones: RenglonAgro[];
  meses: MesAgro[];
  total: { base: string; monto: string; procede: number; revisar: number; noProcede: number; excluidos: number; litrosAgro: string; litrosOtros: string };
  devolucion: {
    estado: 'OK' | 'NO' | 'REVISAR'; motivo: string; socios: number | null;
    umaAnio: number | null; umaAnual: string | null; umaConfirmada: boolean;
    ingresosAnterior: string | null; topeIngresos: string | null; topeMensual: string | null;
    meses: Array<{ mes: number; calculado: string; devolucion: string }>;
    trimestres: TrimestreDevolucion[]; total: string;
  };
  avisos: string[];
}

const ingresosDe = async (companyId: string, anio: number) => (await query<any>(
  `SELECT count(*)::int AS n,
          COALESCE(SUM(ROUND((COALESCE(subtotal,0) - COALESCE(descuento,0)) * COALESCE(NULLIF(tipo_cambio,0),1), 2)),0)::text AS t
     FROM cfdi_recibidos
    WHERE company_id=$1 AND direccion='emitidos' AND tipo_comprobante='I'
      AND (estado_sat IS NULL OR estado_sat <> 'Cancelado')
      AND fecha_emision >= make_date($2,1,1) AND fecha_emision < make_date($2+1,1,1)`, [companyId, anio])).rows[0];

const litrosValidos = (xs: string[]) => {
  let t = 0n;
  for (const x of xs) { try { t += aEntero(x); } catch { /* cantidad inválida: ya va en REVISAR */ } }
  return aTexto(t, 3);
};
/** Un año después de la fecha ISO (29/02 → 28/02). */
const unAnioDespues = (iso: string) => {
  const [y, m, d] = iso.split('-');
  return `${Number(y) + 1}-${m}-${m === '02' && d === '29' ? '28' : d}`;
};

export async function cedulaAgro(companyId: string, anio: number): Promise<CedulaAgro> {
  if (!Number.isInteger(anio) || anio < 2000 || anio > 2100) throw new ValidationError('Año inválido.');
  const emp = await query<any>(`SELECT business_name, rfc, fiscal_regime FROM companies WHERE id=$1`, [companyId]);
  if (!emp.rows.length) throw new NotFoundError('Empresa no encontrada');
  const e = emp.rows[0];
  const regimen = String(e.fiscal_regime || '');
  const aplica = aplicaRegimen(regimen, e.rfc || '');
  const parametros = parametrosAgroDe(anio);
  const perfil = await perfilDe(companyId);
  const claves = Object.keys(CLAVES_DIESEL);

  const cfdis = await query<any>(
    `SELECT upper(uuid) AS uuid, to_char(fecha_emision,'YYYY-MM-DD') AS fecha, rfc_emisor, nombre_emisor,
            metodo_pago, forma_pago, COALESCE(moneda,'MXN') AS moneda, xml
       FROM cfdi_recibidos
      WHERE company_id=$1 AND direccion='recibidos' AND tipo_comprobante='I'
        AND (estado_sat IS NULL OR estado_sat <> 'Cancelado')
        AND fecha_emision >= make_date($2,1,1) AND fecha_emision < make_date($2+1,1,1)
        AND xml IS NOT NULL AND xml ~ $3
      ORDER BY fecha_emision, uuid`,
    [companyId, anio, `ClaveProdServ="(${claves.join('|')})"`]);

  const ppd = cfdis.rows.filter((c: any) => (c.metodo_pago || comprobanteDe(c.xml).metodoPago) === 'PPD').map((c: any) => c.uuid);
  const reps = ppd.length ? (await query<any>(
    `SELECT xml FROM cfdi_recibidos
      WHERE company_id=$1 AND direccion='recibidos' AND tipo_comprobante='P'
        AND (estado_sat IS NULL OR estado_sat <> 'Cancelado') AND xml IS NOT NULL
        AND upper(xml) LIKE ANY($2::text[])`,
    [companyId, ppd.map((u: string) => `%${u}%`)])).rows.map((r: any) => String(r.xml)) : [];

  const asig = await query<any>(`SELECT uuid, concepto, destino, unidad FROM fiscal_diesel_asignacion WHERE company_id=$1`, [companyId]);
  const asigDe = new Map<string, any>(asig.rows.map((a: any) => [`${a.uuid}#${a.concepto}`, a]));

  const ing = await ingresosDe(companyId, anio);
  const ingresosEjercicio = String(ing.t);
  const sobreTope = !!parametros && aEntero(ingresosEjercicio) >= aEntero(parametros.topeIngresos);

  const renglones: RenglonAgro[] = [];
  const otros: Array<{ mes: number; litros: string }> = [];   // diésel con otro destino (registro de consumo)
  for (const c of cfdis.rows) {
    const xml = String(c.xml);
    const comp = comprobanteDe(xml);
    const metodo = c.metodo_pago || comp.metodoPago;
    const formas = metodo === 'PPD'
      ? reps.flatMap((r) => formasDeComplemento(r, c.uuid))
      : [c.forma_pago || comp.formaPago].filter(Boolean);
    const leyenda = traeLeyendaTarjeta(xml);
    const mes = Number(c.fecha.slice(5, 7));
    for (const k of conceptosDiesel(xml)) {
      const def = CLAVES_DIESEL[k.clave];
      if (!def) continue;
      // «Combustible marítimo» que no dice diésel puede ser combustóleo: ni factor ni registro de consumo.
      if (k.clave === CLAVE_MARITIMO && !esDieselMaritimo(k.descripcion)) continue;
      const a = asigDe.get(`${c.uuid}#${k.indice}`);
      const destino = (a?.destino || perfil.destinoOmision) as Destino;
      if (destino !== 'AGROPECUARIO') {
        if (k.claveUnidad.toUpperCase() === 'LTR') otros.push({ mes, litros: k.cantidad });
        continue;
      }
      const r = evaluarAgro({
        destino, esBiodiesel: def.biodiesel, claveUnidad: k.claveUnidad, cantidad: k.cantidad, moneda: c.moneda,
        importe: k.importe, descuento: k.descuento, iva: k.iva, iepsDesglosado: k.iepsDesglosado, leyendaTarjeta: leyenda,
        formas, regimenAplica: aplica.aplica, parteRelacionada: perfil.parteRelacionada, agroExclusivo: perfil.agroExclusivo,
        sobreTope, parametros,
      });
      renglones.push({
        uuid: c.uuid, concepto: k.indice, fecha: c.fecha, mes,
        rfcEmisor: c.rfc_emisor || '', nombreEmisor: c.nombre_emisor || '', clave: k.clave, descripcion: k.descripcion,
        litros: k.cantidad, claveUnidad: k.claveUnidad, importe: k.importe, descuento: k.descuento || '0',
        iva: k.iva ? aTexto(aEntero(k.iva), 2) : '', moneda: c.moneda,
        bruto: r.bruto, ieps2A: r.ieps2A, base: r.base,
        metodoPago: metodo || '', formas,
        formasTexto: formas.length ? [...new Set(formas)].map((f) => `${f} ${NOMBRE_FORMA[f] || ''}`.trim()).join(', ') : '—',
        destino, destinoAsignado: !!a, unidad: a?.unidad || '',
        estado: r.estado, motivo: r.motivo, monto: r.monto,
      });
    }
  }

  const cuenta = (rs: RenglonAgro[], s: Estado) => rs.filter((x) => x.estado === s).length;
  const litrosAgroDe = (rs: RenglonAgro[]) => litrosValidos(rs.filter((x) => x.claveUnidad.toUpperCase() === 'LTR' && x.estado !== 'EXCLUIDO').map((x) => x.litros));
  const meses: MesAgro[] = [];
  let acumulado = '0.00';
  for (let m = 1; m <= 12; m++) {
    const rs = renglones.filter((x) => x.mes === m);
    const pro = rs.filter((x) => x.estado === 'PROCEDE');
    const monto = sumar(pro.map((x) => x.monto));
    acumulado = sumar([acumulado, monto]);
    meses.push({
      mes: m, base: sumar(pro.map((x) => x.base)), monto, acumulado, renglones: rs.length, procede: pro.length,
      revisar: cuenta(rs, 'REVISAR'), noProcede: cuenta(rs, 'NO_PROCEDE'), excluidos: cuenta(rs, 'EXCLUIDO'),
      litrosAgro: litrosAgroDe(rs), litrosOtros: litrosValidos(otros.filter((o) => o.mes === m).map((o) => o.litros)),
    });
  }
  const pro = renglones.filter((x) => x.estado === 'PROCEDE');

  // ── Devolución (fr. III) ──
  let umaA: string | null = null; let umaConfirmada = false;
  if (parametros) {
    const u = await query<any>(`SELECT uma_mensual::text AS m, confirmado FROM nomina_ejercicios WHERE anio=$1`, [parametros.umaAnio]);
    if (u.rows[0]?.m) { umaA = umaAnual(String(u.rows[0].m)); umaConfirmada = u.rows[0].confirmado === true; }
  }
  const ingAnt = await ingresosDe(companyId, anio - 1);
  const ingresosAnterior = ingAnt.n > 0 ? String(ingAnt.t) : null;
  const ev = evaluarDevolucion({
    rfc: e.rfc || '', regimen, agroExclusivo: perfil.agroExclusivo, socios: perfil.agroSocios,
    ingresosAnterior, umaAnual: umaA, parametros,
  });
  const devMeses = meses.map((m) => ({
    mes: m.mes, calculado: m.monto,
    devolucion: ev.estado === 'OK' && ev.topeMensual ? devolucionDelMes(m.monto, ev.topeMensual) : '0.00',
  }));
  const trimestres: TrimestreDevolucion[] = [1, 2, 3, 4].map((t) => {
    const ms = [3 * t - 2, 3 * t - 1, 3 * t];
    const primera = pro.filter((x) => ms.includes(x.mes)).map((x) => x.fecha).sort()[0];
    return {
      trimestre: t,
      calculado: sumar(devMeses.filter((d) => ms.includes(d.mes)).map((d) => d.calculado)),
      devolucion: sumar(devMeses.filter((d) => ms.includes(d.mes)).map((d) => d.devolucion)),
      solicitar: solicitudTrimestre(anio, t),
      vence: primera ? unAnioDespues(primera) : null,
    };
  });

  const avisos: string[] = [];
  if (!aplica.aplica) avisos.push(`No aplica: ${aplica.razon}`);
  if (!parametros) avisos.push(`No hay parámetros verificados para ${anio}: sólo 2026 y 2027.`);
  if (anio >= 2027) avisos.push('La RMF 2027 aún no estaba publicada al 27/12/2026: los requisitos se tomaron de las reglas 9.1.3 a 9.1.5 de la RMF 2026. Cotejar cuando salga.');
  if (perfil.agroExclusivo === null) avisos.push('Indica si la empresa se dedica EXCLUSIVAMENTE a actividades agropecuarias o silvícolas (ingresos por esas actividades de al menos 90 % de los totales, art. 74 LISR párrafo sexto): sin eso nada procede.');
  if (!renglones.length) avisos.push('Ningún diésel está marcado como «Agropecuario». Márcalo en la sub-pestaña «Diésel (fr. I y IV)», renglón por renglón o como destino por omisión.');
  if (renglones.length) {
    avisos.push('El factor va sobre el precio de la factura de la ESTACIÓN DE SERVICIO con IVA (fr. II num. 2). Si lo compraste a un distribuidor o lo importaste, revísalo.');
    avisos.push('No aplica al diésel que se usa en vehículos de autotransporte por carreteras (fr. III, último párrafo): ese va en Transporte (fr. IV) si procede.');
  }
  if (perfil.agroModalidad === 'DEVOLUCION') {
    if (ev.estado !== 'OK') avisos.push(`Devolución: ${ev.motivo}`);
    avisos.push(`Devolución por FED en el Portal del SAT, trimestral (abril, julio y octubre de ${anio} y enero de ${anio + 1}), con el registro de control de consumo y la documentación de la regla 9.1.5; el derecho vence al año de cada compra.`);
    if (umaA && !umaConfirmada) avisos.push(`La UMA de ${parametros?.umaAnio} no está marcada como confirmada en Indicadores fiscales: confírmala antes de usar el tope de ingresos.`);
  } else if (pro.length) {
    avisos.push('Se acredita sólo contra el ISR causado del MISMO ejercicio, en la declaración anual, con el concepto «Crédito IEPS Diésel para actividades agropecuarias o silvícolas por aplicación de factor» (RMF 2026, regla 9.1.4); lo que no se acredite se pierde.');
  }
  if (pro.length) avisos.push('El estímulo es ingreso acumulable para ISR en el momento en que se acredita (LIF art. 20-A, párrafo final).');

  return {
    anio, empresa: { nombre: e.business_name || '', rfc: e.rfc || '', regimen },
    aplica, parametros, perfil, ingresosEjercicio, renglones, meses,
    total: {
      base: sumar(pro.map((x) => x.base)), monto: sumar(pro.map((x) => x.monto)), procede: pro.length,
      revisar: cuenta(renglones, 'REVISAR'), noProcede: cuenta(renglones, 'NO_PROCEDE'), excluidos: cuenta(renglones, 'EXCLUIDO'),
      litrosAgro: litrosAgroDe(renglones), litrosOtros: litrosValidos(otros.map((o) => o.litros)),
    },
    devolucion: {
      estado: ev.estado, motivo: ev.motivo, socios: perfil.agroSocios,
      umaAnio: parametros?.umaAnio ?? null, umaAnual: umaA, umaConfirmada,
      ingresosAnterior, topeIngresos: ev.topeIngresos, topeMensual: ev.topeMensual,
      meses: devMeses, trimestres, total: sumar(trimestres.map((t) => t.devolucion)),
    },
    avisos,
  };
}
