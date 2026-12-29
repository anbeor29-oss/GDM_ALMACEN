/**
 * Cedula del ACREDITAMIENTO DEL IEPS DEL DIESEL, desde la boveda de XML.
 *
 * 1. Busca en cfdi_recibidos (recibidos, tipo I, no cancelados, del ejercicio) los
 *    conceptos con ClaveProdServ de diesel o biodiesel.
 * 2. Por renglon: litros, forma de pago (PUE: la del comprobante; PPD: la de sus
 *    complementos de pago en la boveda), destino y unidad asignados por la empresa.
 * 3. La cuota es la CUOTA DISMINUIDA del acuerdo semanal APROBADO que cubre la fecha
 *    del CFDI (Super Admin -> Estimulos a combustibles). Monto = litros x cuota.
 * 4. Las reglas viven en estimulo-diesel.ts (puras, probadas a mano).
 *
 * No escribe polizas ni declara nada: es papel de trabajo.
 */
import { query } from '../../config/database';
import { NotFoundError, ValidationError } from '../../middleware/errorHandler';
import {
  aplicaRegimen, comprobanteDe, conceptosDiesel, formasDeComplemento, evaluarRenglon,
  parametrosDe, sumar, aEntero, aTexto, Destino, Estado, NOMBRE_FORMA,
} from './estimulo-diesel';

/** c_ClaveProdServ (catalogo del SAT, verificado en sat_cp_clave_prod_serv). */
export const CLAVES_DIESEL: Record<string, { nombre: string; biodiesel: boolean }> = {
  '15101505': { nombre: 'Combustible diesel', biodiesel: false },
  '15101513': { nombre: 'Combustible diesel para uso fuera de carretera', biodiesel: false },
  '15101801': { nombre: 'Biodiesel', biodiesel: true },
  /* «Combustible marítimo» puede ser diésel marino o combustóleo, y el estímulo es
   * sólo del diésel o biodiésel. Se detecta para que no se pierda, pero sólo cuenta
   * como diésel si la descripción del concepto lo dice (ver esDieselMaritimo). */
  '15101509': { nombre: 'Combustible marítimo', biodiesel: false },
};
const DESTINOS: Destino[] = ['TRANSPORTE', 'MAQUINARIA', 'AGROPECUARIO', 'MARINO', 'NO_APLICA'];
export const CLAVE_MARITIMO = '15101509';
/** 15101509 sólo es diésel si la descripción del concepto dice diésel o biodiésel. */
export const esDieselMaritimo = (descripcion: string) => /di[eé]sel/i.test(String(descripcion || ''));

export interface RenglonDiesel {
  uuid: string; concepto: number; fecha: string; mes: number;
  rfcEmisor: string; nombreEmisor: string; clave: string; descripcion: string;
  litros: string; claveUnidad: string; importe: string; pedimento: string;
  metodoPago: string; formas: string[]; formasTexto: string;
  destino: Destino; destinoAsignado: boolean; unidad: string; nota: string;
  /** Sólo MARINO: embarcación a la que se cargó (regla 9.1.2-III). */
  embarcacionId: string | null; embarcacion: string;
  cuota: string | null; acuerdo: string | null;
  estado: Estado; motivo: string; monto: string;
}
export interface MesDiesel {
  mes: number; litros: string; monto: string; renglones: number;
  procede: number; revisar: number; noProcede: number; excluidos: number; acumulado: string;
}
export interface CedulaDiesel {
  anio: number;
  empresa: { nombre: string; rfc: string; regimen: string };
  aplica: { aplica: boolean; razon: string };
  parametros: { topeIngresosMaquinaria: string; fuente: string } | null;
  perfil: Perfil;
  ingresosEjercicio: string;
  renglones: RenglonDiesel[];
  meses: MesDiesel[];
  total: { litros: string; monto: string; procede: number; revisar: number; noProcede: number; excluidos: number };
  /** Embarcaciones vigentes en el ejercicio, para el selector del destino MARINO. */
  embarcaciones: Array<{ id: string; nombre: string; matricula: string }>;
  avisos: string[];
}

export interface Perfil {
  destinoOmision: Destino; parteRelacionada: boolean;
  /** fr. V: null = la empresa no lo ha dicho. */
  transporteExclusivo: boolean | null;
  /** fr. II num. 2: dedicada exclusivamente a actividades agropecuarias o silvícolas (art. 74 LISR). */
  agroExclusivo: boolean | null;
  /** fr. III: la persona moral del art. 74 puede pedir devolución en lugar de acreditar. */
  agroModalidad: 'ACREDITAMIENTO' | 'DEVOLUCION';
  agroSocios: number | null;
}
const triestado = (v: any): boolean | null => (v === true ? true : v === false ? false : null);

export async function perfilDe(companyId: string): Promise<Perfil> {
  const r = await query<any>(
    `SELECT destino_omision, parte_relacionada, transporte_exclusivo, agro_exclusivo, agro_modalidad, agro_socios
       FROM fiscal_diesel_perfil WHERE company_id=$1`, [companyId]);
  const x = r.rows[0] || {};
  return {
    destinoOmision: (x.destino_omision || 'TRANSPORTE') as Destino,
    parteRelacionada: x.parte_relacionada === true,
    transporteExclusivo: triestado(x.transporte_exclusivo),
    agroExclusivo: triestado(x.agro_exclusivo),
    agroModalidad: x.agro_modalidad === 'DEVOLUCION' ? 'DEVOLUCION' : 'ACREDITAMIENTO',
    agroSocios: Number.isInteger(x.agro_socios) ? x.agro_socios : null,
  };
}

export async function setPerfil(
  companyId: string, userId: string | null,
  p: {
    destinoOmision?: string; parteRelacionada?: boolean; transporteExclusivo?: boolean | null;
    agroExclusivo?: boolean | null; agroModalidad?: string; agroSocios?: number | null;
  },
) {
  const actual = await perfilDe(companyId);
  const d = String(p.destinoOmision || actual.destinoOmision);
  if (!DESTINOS.includes(d as Destino)) throw new ValidationError('Destino inválido.');
  if (p.parteRelacionada !== undefined && typeof p.parteRelacionada !== 'boolean') throw new ValidationError('«Parte relacionada» debe ser sí o no.');
  if (p.transporteExclusivo !== undefined && p.transporteExclusivo !== null && typeof p.transporteExclusivo !== 'boolean') {
    throw new ValidationError('«Transporte exclusivo» debe ser sí, no o sin indicar.');
  }
  if (p.agroExclusivo !== undefined && p.agroExclusivo !== null && typeof p.agroExclusivo !== 'boolean') {
    throw new ValidationError('«Agropecuario exclusivo» debe ser sí, no o sin indicar.');
  }
  if (p.agroModalidad !== undefined && !['ACREDITAMIENTO', 'DEVOLUCION'].includes(String(p.agroModalidad))) {
    throw new ValidationError('Modalidad inválida: acreditamiento o devolución.');
  }
  if (p.agroSocios !== undefined && p.agroSocios !== null && (!Number.isInteger(p.agroSocios) || p.agroSocios < 1 || p.agroSocios > 100000)) {
    throw new ValidationError('El número de socios debe ser un entero de 1 en adelante.');
  }
  const pr = p.parteRelacionada === undefined ? actual.parteRelacionada : p.parteRelacionada;
  const te = p.transporteExclusivo === undefined ? actual.transporteExclusivo : p.transporteExclusivo;
  const ae = p.agroExclusivo === undefined ? actual.agroExclusivo : p.agroExclusivo;
  const am = p.agroModalidad === undefined ? actual.agroModalidad : p.agroModalidad;
  const as = p.agroSocios === undefined ? actual.agroSocios : p.agroSocios;
  await query(
    `INSERT INTO fiscal_diesel_perfil (company_id, destino_omision, parte_relacionada, transporte_exclusivo,
            agro_exclusivo, agro_modalidad, agro_socios, updated_by, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW())
     ON CONFLICT (company_id) DO UPDATE SET destino_omision=EXCLUDED.destino_omision,
       parte_relacionada=EXCLUDED.parte_relacionada, transporte_exclusivo=EXCLUDED.transporte_exclusivo,
       agro_exclusivo=EXCLUDED.agro_exclusivo, agro_modalidad=EXCLUDED.agro_modalidad, agro_socios=EXCLUDED.agro_socios,
       updated_by=EXCLUDED.updated_by, updated_at=NOW()`,
    [companyId, d, pr, te, ae, am, as, userId]);
  return perfilDe(companyId);
}

/** Asigna destino/unidad a renglones (en bloque). Sólo a CFDI de diesel de la empresa. */
export async function asignar(
  companyId: string, userId: string | null,
  filas: Array<{ uuid: string; concepto: number; destino: string; unidad?: string | null; nota?: string | null; embarcacionId?: string | null }>,
) {
  if (!Array.isArray(filas) || !filas.length || filas.length > 500) throw new ValidationError('Manda de 1 a 500 renglones.');
  for (const f of filas) {
    if (!/^[0-9a-fA-F-]{36}$/.test(String(f.uuid || ''))) throw new ValidationError('UUID inválido.');
    if (!Number.isInteger(f.concepto) || f.concepto < 0) throw new ValidationError('Concepto inválido.');
    if (!DESTINOS.includes(f.destino as Destino)) throw new ValidationError('Destino inválido.');
  }
  const uuids = [...new Set(filas.map((f) => f.uuid.toUpperCase()))];
  const ok = await query<any>(
    `SELECT upper(uuid) AS u FROM cfdi_recibidos
      WHERE company_id=$1 AND direccion='recibidos' AND upper(uuid) = ANY($2::text[])`, [companyId, uuids]);
  const propios = new Set(ok.rows.map((x: any) => x.u));
  const ajeno = uuids.find((u) => !propios.has(u));
  if (ajeno) throw new NotFoundError(`El CFDI ${ajeno} no está en la bóveda de esta empresa.`);
  // La embarcación tiene que ser de ESTA empresa y sólo se guarda con destino MARINO.
  const embs = [...new Set(filas.filter((f) => f.destino === 'MARINO' && f.embarcacionId).map((f) => String(f.embarcacionId)))];
  for (const id of embs) if (!/^[0-9a-fA-F-]{36}$/.test(id)) throw new ValidationError('Embarcación inválida.');
  if (embs.length) {
    const ok2 = await query<any>(
      `SELECT id FROM fiscal_embarcaciones WHERE company_id=$1 AND deleted_at IS NULL AND id = ANY($2::uuid[])`, [companyId, embs]);
    if (ok2.rows.length !== embs.length) throw new NotFoundError('La embarcación no es de esta empresa.');
  }
  for (const f of filas) {
    await query(
      `INSERT INTO fiscal_diesel_asignacion (company_id, uuid, concepto, destino, unidad, nota, embarcacion_id, updated_by, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW())
       ON CONFLICT (company_id, uuid, concepto) DO UPDATE SET destino=EXCLUDED.destino, unidad=EXCLUDED.unidad,
         nota=EXCLUDED.nota, embarcacion_id=EXCLUDED.embarcacion_id, updated_by=EXCLUDED.updated_by, updated_at=NOW()`,
      [companyId, f.uuid.toUpperCase(), f.concepto, f.destino,
        f.unidad ? String(f.unidad).trim().slice(0, 80) || null : null,
        f.nota ? String(f.nota).trim().slice(0, 300) || null : null,
        f.destino === 'MARINO' && f.embarcacionId ? String(f.embarcacionId) : null, userId]);
  }
  return { asignados: filas.length };
}

export async function cedulaDiesel(companyId: string, anio: number, incluirPrueba = false): Promise<CedulaDiesel> {
  if (!Number.isInteger(anio) || anio < 2000 || anio > 2100) throw new ValidationError('Año inválido.');
  const emp = await query<any>(`SELECT business_name, rfc, fiscal_regime FROM companies WHERE id=$1`, [companyId]);
  if (!emp.rows.length) throw new NotFoundError('Empresa no encontrada');
  const e = emp.rows[0];
  const regimen = String(e.fiscal_regime || '');
  const aplica = aplicaRegimen(regimen, e.rfc || '');
  const parametros = parametrosDe(anio);
  const perfil = await perfilDe(companyId);

  const claves = Object.keys(CLAVES_DIESEL);
  const cfdis = await query<any>(
    `SELECT upper(uuid) AS uuid, to_char(fecha_emision,'YYYY-MM-DD') AS fecha, rfc_emisor, nombre_emisor,
            metodo_pago, forma_pago, xml
       FROM cfdi_recibidos
      WHERE company_id=$1 AND direccion='recibidos' AND tipo_comprobante='I'
        AND (estado_sat IS NULL OR estado_sat <> 'Cancelado')
        AND fecha_emision >= make_date($2,1,1) AND fecha_emision < make_date($2+1,1,1)
        AND xml IS NOT NULL AND xml ~ $3
      ORDER BY fecha_emision, uuid`,
    [companyId, anio, `ClaveProdServ="(${claves.join('|')})"`]);

  // Complementos de pago de los PPD (pueden ser del año siguiente).
  const ppd = cfdis.rows.filter((c: any) => (c.metodo_pago || comprobanteDe(c.xml).metodoPago) === 'PPD').map((c: any) => c.uuid);
  const reps = ppd.length ? (await query<any>(
    `SELECT xml FROM cfdi_recibidos
      WHERE company_id=$1 AND direccion='recibidos' AND tipo_comprobante='P'
        AND (estado_sat IS NULL OR estado_sat <> 'Cancelado') AND xml IS NOT NULL
        AND upper(xml) LIKE ANY($2::text[])`,
    [companyId, ppd.map((u: string) => `%${u}%`)])).rows.map((r: any) => String(r.xml)) : [];

  const asig = await query<any>(
    `SELECT a.uuid, a.concepto, a.destino, a.unidad, a.nota, a.embarcacion_id,
            CASE WHEN e.id IS NULL THEN '' ELSE e.nombre || ' (' || e.matricula || ')' END AS embarcacion
       FROM fiscal_diesel_asignacion a
       LEFT JOIN fiscal_embarcaciones e ON e.id = a.embarcacion_id AND e.deleted_at IS NULL
      WHERE a.company_id=$1`, [companyId]);
  const embarcaciones = (await query<any>(
    `SELECT id, nombre, matricula FROM fiscal_embarcaciones
      WHERE company_id=$1 AND deleted_at IS NULL
        AND (fecha_adquisicion IS NULL OR fecha_adquisicion < make_date($2+1,1,1))
        AND (fecha_baja IS NULL OR fecha_baja >= make_date($2,1,1))
      ORDER BY nombre`, [companyId, anio])).rows.map((x: any) => ({ id: x.id, nombre: x.nombre, matricula: x.matricula }));
  const asigDe = new Map<string, any>(asig.rows.map((a: any) => [`${a.uuid}#${a.concepto}`, a]));

  // Cuotas disminuidas aprobadas de diesel del ejercicio (y de diciembre previo por si acaso).
  const cuotas = (await query<any>(
    `SELECT to_char(fecha_inicio,'YYYY-MM-DD') AS ini, to_char(fecha_fin,'YYYY-MM-DD') AS fin,
            cuota_disminuida::text AS cuota, numero_acuerdo
       FROM fiscal_estimulo_combustible
      WHERE combustible='DIESEL' AND estado_validacion='APROBADO' AND es_prueba=$2
        AND fecha_fin >= make_date($1,1,1) AND fecha_inicio < make_date($1+1,1,1)`,
    [anio, incluirPrueba])).rows;

  // Ingresos del ejercicio para el tope de maquinaria (fr. I): CFDI emitidos tipo I en pesos.
  const ing = await query<any>(
    `SELECT COALESCE(SUM(ROUND((COALESCE(subtotal,0) - COALESCE(descuento,0)) * COALESCE(NULLIF(tipo_cambio,0),1), 2)),0)::text AS t
       FROM cfdi_recibidos
      WHERE company_id=$1 AND direccion='emitidos' AND tipo_comprobante='I'
        AND (estado_sat IS NULL OR estado_sat <> 'Cancelado')
        AND fecha_emision >= make_date($2,1,1) AND fecha_emision < make_date($2+1,1,1)`, [companyId, anio]);
  const ingresosEjercicio = String(ing.rows[0].t);
  const sobreTope = !!parametros && aEntero(ingresosEjercicio) >= aEntero(parametros.topeIngresosMaquinaria);

  const renglones: RenglonDiesel[] = [];
  for (const c of cfdis.rows) {
    const xml = String(c.xml);
    const comp = comprobanteDe(xml);
    const metodo = c.metodo_pago || comp.metodoPago;
    const formas = metodo === 'PPD'
      ? reps.flatMap((r) => formasDeComplemento(r, c.uuid))
      : [c.forma_pago || comp.formaPago].filter(Boolean);
    for (const k of conceptosDiesel(xml)) {
      const def = CLAVES_DIESEL[k.clave];
      if (!def) continue;
      const a = asigDe.get(`${c.uuid}#${k.indice}`);
      const destino = (a?.destino || perfil.destinoOmision) as Destino;
      const vigentes = cuotas.filter((q: any) => c.fecha >= q.ini && c.fecha <= q.fin);
      let r = evaluarRenglon({
        esBiodiesel: def.biodiesel, claveUnidad: k.claveUnidad, cantidad: k.cantidad, destino, formas,
        cuotaDisminuida: vigentes.length === 1 ? vigentes[0].cuota : null, acuerdosEnFecha: vigentes.length,
        parteRelacionada: perfil.parteRelacionada, regimenAplica: aplica.aplica, maquinariaSobreTope: sobreTope,
        embarcacionAsignada: !!a?.embarcacion_id && !!a?.embarcacion,
      });
      // «Combustible marítimo» que no dice diésel: puede ser combustóleo, que no tiene estímulo.
      if (k.clave === CLAVE_MARITIMO && !esDieselMaritimo(k.descripcion) && r.estado === 'PROCEDE') {
        r = { ...r, estado: 'REVISAR', monto: '0.00',
          motivo: 'Clave 15101509 «Combustible marítimo» sin la palabra diésel en la descripción: puede ser combustóleo, que no tiene estímulo. Pide al proveedor que lo facture como diésel (15101505) si lo es.' };
      }
      renglones.push({
        uuid: c.uuid, concepto: k.indice, fecha: c.fecha, mes: Number(c.fecha.slice(5, 7)),
        rfcEmisor: c.rfc_emisor || '', nombreEmisor: c.nombre_emisor || '', clave: k.clave,
        descripcion: k.descripcion, litros: k.cantidad, claveUnidad: k.claveUnidad, importe: k.importe,
        pedimento: k.pedimento, metodoPago: metodo || '', formas,
        formasTexto: formas.length ? [...new Set(formas)].map((f) => `${f} ${NOMBRE_FORMA[f] || ''}`.trim()).join(', ') : '—',
        destino, destinoAsignado: !!a, unidad: a?.unidad || '', nota: a?.nota || '',
        embarcacionId: destino === 'MARINO' && a?.embarcacion ? a.embarcacion_id : null,
        embarcacion: destino === 'MARINO' ? (a?.embarcacion || '') : '',
        cuota: vigentes.length === 1 ? vigentes[0].cuota : null,
        acuerdo: vigentes.length === 1 ? vigentes[0].numero_acuerdo : null,
        estado: r.estado, motivo: r.motivo, monto: r.monto,
      });
    }
  }

  const litrosDe = (rs: RenglonDiesel[]) => {
    let t = 0n;
    for (const x of rs) { try { t += aEntero(x.litros); } catch { /* cantidad inválida ya va en REVISAR */ } }
    return aTexto(t, 3);
  };
  const cuenta = (rs: RenglonDiesel[], s: Estado) => rs.filter((x) => x.estado === s).length;
  const meses: MesDiesel[] = [];
  let acumulado = '0.00';
  for (let m = 1; m <= 12; m++) {
    const rs = renglones.filter((x) => x.mes === m);
    const pro = rs.filter((x) => x.estado === 'PROCEDE');
    const monto = sumar(pro.map((x) => x.monto));
    acumulado = sumar([acumulado, monto]);
    meses.push({
      mes: m, litros: litrosDe(pro), monto, renglones: rs.length, procede: pro.length,
      revisar: cuenta(rs, 'REVISAR'), noProcede: cuenta(rs, 'NO_PROCEDE'), excluidos: cuenta(rs, 'EXCLUIDO'), acumulado,
    });
  }
  const pro = renglones.filter((x) => x.estado === 'PROCEDE');

  const avisos: string[] = [];
  if (!aplica.aplica) avisos.push(`No aplica: ${aplica.razon}`);
  if (!parametros) avisos.push(`No hay parámetros verificados para ${anio}: sólo 2026 y 2027 (LIF de cada año).`);
  if (anio >= 2027) avisos.push('La RMF 2027 aún no estaba publicada al 27/12/2026: los requisitos de comprobación se tomaron de la RMF 2026 (Título 9). Cotejar cuando salga.');
  if (!cuotas.length) avisos.push('No hay acuerdos semanales de diésel APROBADOS para este ejercicio: apruébalos en Super Admin → Estímulos a combustibles.');
  const nc = await query<any>(
    `SELECT count(*)::int AS n FROM cfdi_recibidos
      WHERE company_id=$1 AND direccion='recibidos' AND tipo_comprobante='E'
        AND (estado_sat IS NULL OR estado_sat <> 'Cancelado')
        AND fecha_emision >= make_date($2,1,1) AND fecha_emision < make_date($2+1,1,1) AND xml ~ $3`,
    [companyId, anio, `ClaveProdServ="(${claves.join('|')})"`]);
  if (nc.rows[0].n > 0) avisos.push(`Hay ${nc.rows[0].n} nota(s) de crédito recibida(s) con diésel: si devolvieron litros, márcalos «no aplica» en la factura original.`);
  if (pro.length) {
    avisos.push('Se acredita sólo contra el ISR causado del MISMO ejercicio, en la forma oficial del SAT; lo que no se acredite se pierde (LIF art. 20-A, fr. I y IV).');
    avisos.push('El estímulo es ingreso acumulable para ISR en el momento en que se acredita (LIF art. 20-A, párrafo final).');
    avisos.push('Aviso al SAT dentro de los 15 días siguientes a la primera declaración en que se aplique: ficha 2/LIF (transporte) o 3/LIF (maquinaria) (RMF 2026, regla 9.1.6).');
  }
  if (renglones.some((x) => x.destino === 'MARINO')) {
    avisos.push(`Vehículos marinos (regla 9.1.2): opinión de cumplimiento positiva (CFF 32-D), aviso de embarcaciones a más tardar el 31/03/${anio} y un informe trimestral por embarcación. Se arman en la sub-pestaña «Marino».`);
  }

  return {
    anio, empresa: { nombre: e.business_name || '', rfc: e.rfc || '', regimen },
    aplica, parametros, perfil, ingresosEjercicio, renglones, meses,
    total: {
      litros: litrosDe(pro), monto: sumar(pro.map((x) => x.monto)), procede: pro.length,
      revisar: cuenta(renglones, 'REVISAR'), noProcede: cuenta(renglones, 'NO_PROCEDE'), excluidos: cuenta(renglones, 'EXCLUIDO'),
    },
    embarcaciones,
    avisos,
  };
}
