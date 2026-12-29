/**
 * Cedula del ACREDITAMIENTO DE CASETAS (LIF 2026/2027 art. 20-A fr. V; RMF 2026 regla 9.1.8).
 *
 * 1. Busca en cfdi_recibidos (recibidos, tipo I, no cancelados, del ejercicio) los
 *    conceptos con ClaveProdServ de peaje: 95111602 (carreteras y autopistas
 *    federales) y 95111603 (concesionadas). Fuente: catalogo c_ClaveProdServ del
 *    Anexo 20 4.0 (copias del catalogo; el PDF del SAT no respondio el 27/12/2026:
 *    cotejar). El catalogo de la base es el de Carta Porte y no trae el segmento 95.
 * 2. Forma de pago como en el diesel (PUE: comprobante; PPD: complementos).
 * 3. Monto = (Importe - Descuento del concepto, sin IVA) x 0.5.
 * 4. Inventario de vehiculos (cp_vehiculos) para el aviso de marzo (regla 9.1.8-I).
 *
 * Papel de trabajo: no escribe polizas ni presenta avisos.
 */
import { query } from '../../config/database';
import { NotFoundError, ValidationError } from '../../middleware/errorHandler';
import {
  aplicaRegimen, comprobanteDe, conceptosDiesel, formasDeComplemento, evaluarCaseta,
  parametrosCasetasDe, sumar, aEntero, Destino, Estado, NOMBRE_FORMA, ParametrosCasetas,
  faltantesVehiculoAviso, enInventarioDelAnio,
} from './estimulo-diesel';
import { perfilDe } from './estimulo-diesel.service';

export const CLAVES_PEAJE: Record<string, string> = {
  '95111602': 'Peaje en carreteras y autopistas federales',
  '95111603': 'Peaje en carreteras y autopistas concesionadas',
};

export interface RenglonCaseta {
  uuid: string; concepto: number; fecha: string; mes: number;
  rfcEmisor: string; nombreEmisor: string; clave: string; descripcion: string;
  importe: string; descuento: string; base: string; moneda: string;
  metodoPago: string; formas: string[]; formasTexto: string;
  destino: Destino; destinoAsignado: boolean; unidad: string;
  estado: Estado; motivo: string; monto: string;
}
export interface MesCaseta {
  mes: number; base: string; monto: string; renglones: number;
  procede: number; revisar: number; noProcede: number; excluidos: number; acumulado: string;
}
/** Un renglón del inventario del aviso de marzo (regla 9.1.8-I, incisos a) a d)). */
export interface VehiculoAviso {
  /** REGISTRO = capturado en Casetas; CARTA_PORTE = sólo existe en Carta Porte (faltan datos). */
  origen: 'REGISTRO' | 'CARTA_PORTE';
  id: string | null; cpVehiculoId: string | null;
  alias: string; nombreTecnico: string; nombreComercial: string;
  capacidad: string | null; capacidadUnidad: string | null; modelo: number | null;
  numInventario: string; numSerie: string; placa: string;
  alta: string | null; baja: string | null;
  /** Alta o baja dentro del año que se informa (inciso d)). */
  movimiento: string;
  faltantes: string[];
}
export interface CedulaCasetas {
  anio: number;
  empresa: { nombre: string; rfc: string; regimen: string };
  aplica: { aplica: boolean; razon: string };
  parametros: ParametrosCasetas | null;
  perfil: { destinoOmision: Destino; parteRelacionada: boolean; transporteExclusivo: boolean | null };
  ingresosEjercicio: string;
  renglones: RenglonCaseta[];
  meses: MesCaseta[];
  total: { base: string; monto: string; procede: number; revisar: number; noProcede: number; excluidos: number };
  inventario: VehiculoAviso[];
  avisos: string[];
}

export async function cedulaCasetas(companyId: string, anio: number): Promise<CedulaCasetas> {
  if (!Number.isInteger(anio) || anio < 2000 || anio > 2100) throw new ValidationError('Año inválido.');
  const emp = await query<any>(`SELECT business_name, rfc, fiscal_regime FROM companies WHERE id=$1`, [companyId]);
  if (!emp.rows.length) throw new NotFoundError('Empresa no encontrada');
  const e = emp.rows[0];
  const regimen = String(e.fiscal_regime || '');
  const aplica = aplicaRegimen(regimen, e.rfc || '');
  const parametros = parametrosCasetasDe(anio);
  const perfil = await perfilDe(companyId);
  const claves = Object.keys(CLAVES_PEAJE);
  const patron = `ClaveProdServ="(${claves.join('|')})"`;

  const cfdis = await query<any>(
    `SELECT upper(uuid) AS uuid, to_char(fecha_emision,'YYYY-MM-DD') AS fecha, rfc_emisor, nombre_emisor,
            metodo_pago, forma_pago, COALESCE(moneda,'MXN') AS moneda, xml
       FROM cfdi_recibidos
      WHERE company_id=$1 AND direccion='recibidos' AND tipo_comprobante='I'
        AND (estado_sat IS NULL OR estado_sat <> 'Cancelado')
        AND fecha_emision >= make_date($2,1,1) AND fecha_emision < make_date($2+1,1,1)
        AND xml IS NOT NULL AND xml ~ $3
      ORDER BY fecha_emision, uuid`,
    [companyId, anio, patron]);

  const ppd = cfdis.rows.filter((c: any) => (c.metodo_pago || comprobanteDe(c.xml).metodoPago) === 'PPD').map((c: any) => c.uuid);
  const reps = ppd.length ? (await query<any>(
    `SELECT xml FROM cfdi_recibidos
      WHERE company_id=$1 AND direccion='recibidos' AND tipo_comprobante='P'
        AND (estado_sat IS NULL OR estado_sat <> 'Cancelado') AND xml IS NOT NULL
        AND upper(xml) LIKE ANY($2::text[])`,
    [companyId, ppd.map((u: string) => `%${u}%`)])).rows.map((r: any) => String(r.xml)) : [];

  const asig = await query<any>(`SELECT uuid, concepto, destino, unidad FROM fiscal_diesel_asignacion WHERE company_id=$1`, [companyId]);
  const asigDe = new Map<string, any>(asig.rows.map((a: any) => [`${a.uuid}#${a.concepto}`, a]));

  // Ingresos del ejercicio desde los emitidos (la ley excluye la venta de activo fijo: sólo avisa).
  const ing = await query<any>(
    `SELECT COALESCE(SUM(ROUND((COALESCE(subtotal,0) - COALESCE(descuento,0)) * COALESCE(NULLIF(tipo_cambio,0),1), 2)),0)::text AS t
       FROM cfdi_recibidos
      WHERE company_id=$1 AND direccion='emitidos' AND tipo_comprobante='I'
        AND (estado_sat IS NULL OR estado_sat <> 'Cancelado')
        AND fecha_emision >= make_date($2,1,1) AND fecha_emision < make_date($2+1,1,1)`, [companyId, anio]);
  const ingresosEjercicio = String(ing.rows[0].t);
  const sobreTope = !!parametros && aEntero(ingresosEjercicio) >= aEntero(parametros.topeIngresos);

  const renglones: RenglonCaseta[] = [];
  for (const c of cfdis.rows) {
    const xml = String(c.xml);
    const metodo = c.metodo_pago || comprobanteDe(xml).metodoPago;
    const formas = metodo === 'PPD'
      ? reps.flatMap((r) => formasDeComplemento(r, c.uuid))
      : [c.forma_pago || comprobanteDe(xml).formaPago].filter(Boolean);
    for (const k of conceptosDiesel(xml)) {
      if (!CLAVES_PEAJE[k.clave]) continue;
      const a = asigDe.get(`${c.uuid}#${k.indice}`);
      // El destino por omisión de la empresa puede ser MAQUINARIA (diésel); la caseta
      // es de transporte salvo que se marque «no aplica» a mano.
      const destino = (a?.destino || 'TRANSPORTE') as Destino;
      const r = evaluarCaseta({
        destino, moneda: c.moneda, importe: k.importe, descuento: k.descuento, formas,
        regimenAplica: aplica.aplica, parteRelacionada: perfil.parteRelacionada,
        transporteExclusivo: perfil.transporteExclusivo, sobreTope, factor: parametros?.factor || null,
      });
      renglones.push({
        uuid: c.uuid, concepto: k.indice, fecha: c.fecha, mes: Number(c.fecha.slice(5, 7)),
        rfcEmisor: c.rfc_emisor || '', nombreEmisor: c.nombre_emisor || '', clave: k.clave,
        descripcion: k.descripcion, importe: k.importe, descuento: k.descuento || '0', base: r.base,
        moneda: c.moneda, metodoPago: metodo || '', formas,
        formasTexto: formas.length ? [...new Set(formas)].map((f) => `${f} ${NOMBRE_FORMA[f] || ''}`.trim()).join(', ') : '—',
        destino, destinoAsignado: !!a, unidad: a?.unidad || '',
        estado: r.estado, motivo: r.motivo, monto: r.monto,
      });
    }
  }

  const cuenta = (rs: RenglonCaseta[], s: Estado) => rs.filter((x) => x.estado === s).length;
  const meses: MesCaseta[] = [];
  let acumulado = '0.00';
  for (let m = 1; m <= 12; m++) {
    const rs = renglones.filter((x) => x.mes === m);
    const pro = rs.filter((x) => x.estado === 'PROCEDE');
    const monto = sumar(pro.map((x) => x.monto));
    acumulado = sumar([acumulado, monto]);
    meses.push({
      mes: m, base: sumar(pro.map((x) => x.base)), monto, renglones: rs.length, procede: pro.length,
      revisar: cuenta(rs, 'REVISAR'), noProcede: cuenta(rs, 'NO_PROCEDE'), excluidos: cuenta(rs, 'EXCLUIDO'), acumulado,
    });
  }
  const pro = renglones.filter((x) => x.estado === 'PROCEDE');

  const inventario = await inventarioAviso(companyId, anio);

  const avisos: string[] = [];
  if (!aplica.aplica) avisos.push(`No aplica: ${aplica.razon}`);
  if (!parametros) avisos.push(`No hay parámetros verificados para ${anio}: sólo 2026 y 2027.`);
  if (anio >= 2027) avisos.push('La RMF 2027 aún no estaba publicada al 27/12/2026: el factor 0.5 y los requisitos se tomaron de la regla 9.1.8 de la RMF 2026. Cotejar cuando salga.');
  if (perfil.transporteExclusivo === null) avisos.push('Indica si la empresa se dedica EXCLUSIVAMENTE al transporte terrestre: sin eso ninguna caseta procede.');
  if (renglones.length) {
    avisos.push(`Aviso por buzón tributario en MARZO de ${anio + 1}, con el inventario de vehículos usados en la red de cuota (regla 9.1.8-I). Captúralo en «Vehículos del aviso» (o tráelos de Carta Porte y complétalos).`);
    const incompletos = inventario.filter((v) => v.faltantes.length).length;
    if (incompletos) avisos.push(`${incompletos} vehículo(s) del inventario con datos incompletos para el aviso.`);
    if (!inventario.length) avisos.push('No hay vehículos en el inventario del aviso.');
    avisos.push('Bitácora de viaje (origen, destino y ruta) que cuadre con el estado de cuenta del TAG o del medio electrónico; conserva esos estados de cuenta (regla 9.1.8-II y III).');
    avisos.push('Se acredita sólo contra el ISR causado del MISMO ejercicio, en la forma oficial del SAT; lo que no se acredite se pierde. Es acumulable con el del diésel de transporte (fr. IV) y con ningún otro (LIF art. 20-A).');
    avisos.push('El estímulo es ingreso acumulable para ISR en el momento en que se acredita (LIF art. 20-A, párrafo final).');
  }
  avisos.push('Claves de peaje 95111602 y 95111603 tomadas del catálogo c_ClaveProdServ (Anexo 20 4.0); si tu proveedor de TAG factura con otra clave, avísanos.');

  return {
    anio, empresa: { nombre: e.business_name || '', rfc: e.rfc || '', regimen },
    aplica, parametros, perfil, ingresosEjercicio, renglones, meses,
    total: {
      base: sumar(pro.map((x) => x.base)), monto: sumar(pro.map((x) => x.monto)), procede: pro.length,
      revisar: cuenta(renglones, 'REVISAR'), noProcede: cuenta(renglones, 'NO_PROCEDE'), excluidos: cuenta(renglones, 'EXCLUIDO'),
    },
    inventario, avisos,
  };
}

/* ══ INVENTARIO DEL AVISO DE MARZO (regla 9.1.8-I) ════════════════════════ */

const UUID = /^[0-9a-fA-F-]{36}$/;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const ddmm = (iso: string) => iso.split('-').reverse().join('/');

/**
 * Inventario del año: lo capturado en «Vehículos del aviso» y, además, los vehículos
 * de Carta Porte que todavía no se han pasado al registro (con lo que falta marcado),
 * para que ninguno se quede fuera del aviso por no haberlo capturado dos veces.
 */
export async function inventarioAviso(companyId: string, anio: number): Promise<VehiculoAviso[]> {
  const reg = await query<any>(
    `SELECT f.id, f.cp_vehiculo_id, COALESCE(v.alias,'') AS alias, f.nombre_tecnico, COALESCE(f.nombre_comercial,'') AS nc,
            f.capacidad::text AS capacidad, f.capacidad_unidad, f.modelo, COALESCE(f.num_inventario,'') AS inv,
            COALESCE(f.num_serie,'') AS serie, COALESCE(f.placa,'') AS placa,
            to_char(f.fecha_alta,'YYYY-MM-DD') AS alta, to_char(f.fecha_baja,'YYYY-MM-DD') AS baja
       FROM fiscal_vehiculos_casetas f LEFT JOIN cp_vehiculos v ON v.id = f.cp_vehiculo_id
      WHERE f.company_id=$1 AND f.deleted_at IS NULL
      ORDER BY f.nombre_tecnico, f.placa`, [companyId]);
  const ligados = new Set(reg.rows.map((x: any) => x.cp_vehiculo_id).filter(Boolean));
  const out: VehiculoAviso[] = [];
  const mov = (alta: string | null, baja: string | null) => [
    alta && alta.startsWith(String(anio)) ? `Alta ${ddmm(alta)}` : '',
    baja && baja.startsWith(String(anio)) ? `Baja ${ddmm(baja)}` : '',
  ].filter(Boolean).join(' · ');
  for (const x of reg.rows) {
    if (!enInventarioDelAnio(anio, x.alta, x.baja)) continue;
    const v = {
      nombreTecnico: x.nombre_tecnico, nombreComercial: x.nc, capacidad: x.capacidad, capacidadUnidad: x.capacidad_unidad,
      modelo: x.modelo, numInventario: x.inv, numSerie: x.serie, placa: x.placa,
    };
    out.push({ origen: 'REGISTRO', id: x.id, cpVehiculoId: x.cp_vehiculo_id, alias: x.alias, ...v,
      alta: x.alta, baja: x.baja, movimiento: mov(x.alta, x.baja), faltantes: faltantesVehiculoAviso(v) });
  }
  const cp = await query<any>(
    `SELECT v.id, v.alias, v.config_vehicular, COALESCE(c.descripcion,'') AS dc, v.anio_modelo_vm, v.placa_vm
       FROM cp_vehiculos v LEFT JOIN sat_cp_config_autotransporte c ON c.clave = v.config_vehicular
      WHERE v.company_id=$1 AND v.activo AND v.created_at < make_date($2+1,1,1)
      ORDER BY v.alias`, [companyId, anio]);
  for (const x of cp.rows) {
    if (ligados.has(x.id)) continue;
    const v = {
      nombreTecnico: `${x.config_vehicular} ${x.dc}`.trim(), nombreComercial: '', capacidad: null, capacidadUnidad: null,
      modelo: x.anio_modelo_vm, numInventario: '', numSerie: '', placa: x.placa_vm,
    };
    out.push({ origen: 'CARTA_PORTE', id: null, cpVehiculoId: x.id, alias: x.alias, ...v,
      alta: null, baja: null, movimiento: '', faltantes: faltantesVehiculoAviso(v) });
  }
  return out;
}

function opcional(v: any, max: number): string | null {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, max) : null;
}
function validarVehiculo(d: any) {
  const nombreTecnico = String(d?.nombreTecnico || '').trim();
  if (!nombreTecnico) throw new ValidationError('Escribe la denominación técnica del vehículo (p. ej. «Tractocamión de 3 ejes»).');
  if (nombreTecnico.length > 120) throw new ValidationError('La denominación técnica es demasiado larga (120 caracteres).');
  let capacidad: string | null = null;
  if (d?.capacidad !== null && d?.capacidad !== undefined && String(d.capacidad).trim() !== '') {
    const c = String(d.capacidad).trim().replace(/,/g, '');
    if (!/^\d+(\.\d{1,2})?$/.test(c) || !(Number(c) > 0)) throw new ValidationError('Capacidad: escribe un número mayor que cero.');
    capacidad = c;
  }
  const unidad = d?.capacidadUnidad ? String(d.capacidadUnidad) : null;
  if (unidad && !['TONELADAS', 'PASAJEROS'].includes(unidad)) throw new ValidationError('La capacidad va en toneladas o en pasajeros.');
  if (capacidad && !unidad) throw new ValidationError('Indica si la capacidad es en toneladas o en pasajeros.');
  let modelo: number | null = null;
  if (d?.modelo !== null && d?.modelo !== undefined && String(d.modelo).trim() !== '') {
    modelo = Number(d.modelo);
    if (!Number.isInteger(modelo) || modelo < 1950 || modelo > 2100) throw new ValidationError('El modelo es un año (p. ej. 2022).');
  }
  const fecha = (v: any, campo: string) => {
    const s = String(v ?? '').trim();
    if (!s) return null;
    if (!FECHA.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`))) throw new ValidationError(`${campo}: fecha inválida.`);
    return s;
  };
  const alta = fecha(d?.fechaAlta, 'Fecha de alta');
  const baja = fecha(d?.fechaBaja, 'Fecha de baja');
  if (alta && baja && baja < alta) throw new ValidationError('La baja no puede ser anterior al alta.');
  return {
    nombreTecnico, nombreComercial: opcional(d?.nombreComercial, 120), capacidad, unidad: capacidad ? unidad : null, modelo,
    numInventario: opcional(d?.numInventario, 40), numSerie: opcional(d?.numSerie, 40),
    placa: opcional(d?.placa, 15)?.toUpperCase() || null, alta, baja, notas: opcional(d?.notas, 300),
  };
}

async function cpPropio(companyId: string, cpId: any): Promise<string | null> {
  if (!cpId) return null;
  if (!UUID.test(String(cpId))) throw new ValidationError('Vehículo de Carta Porte inválido.');
  const r = await query<any>(`SELECT id FROM cp_vehiculos WHERE company_id=$1 AND id=$2`, [companyId, cpId]);
  if (!r.rows.length) throw new NotFoundError('El vehículo de Carta Porte no es de esta empresa.');
  return String(cpId);
}
const yaLigado = (e: any) => {
  if (e?.code === '23505') throw new ValidationError('Ese vehículo de Carta Porte ya está en el inventario.');
  throw e;
};

export async function crearVehiculoAviso(companyId: string, userId: string | null, d: any) {
  const v = validarVehiculo(d);
  const cp = await cpPropio(companyId, d?.cpVehiculoId);
  const r = await query<any>(
    `INSERT INTO fiscal_vehiculos_casetas (company_id, cp_vehiculo_id, nombre_tecnico, nombre_comercial, capacidad,
            capacidad_unidad, modelo, num_inventario, num_serie, placa, fecha_alta, fecha_baja, notas, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [companyId, cp, v.nombreTecnico, v.nombreComercial, v.capacidad, v.unidad, v.modelo, v.numInventario, v.numSerie,
      v.placa, v.alta, v.baja, v.notas, userId]).catch(yaLigado);
  return { id: r.rows[0].id };
}

export async function editarVehiculoAviso(companyId: string, id: string, d: any) {
  if (!UUID.test(id)) throw new ValidationError('Vehículo inválido.');
  const v = validarVehiculo(d);
  const r = await query(
    `UPDATE fiscal_vehiculos_casetas SET nombre_tecnico=$3, nombre_comercial=$4, capacidad=$5, capacidad_unidad=$6,
            modelo=$7, num_inventario=$8, num_serie=$9, placa=$10, fecha_alta=$11, fecha_baja=$12, notas=$13, updated_at=NOW()
      WHERE company_id=$1 AND id=$2 AND deleted_at IS NULL`,
    [companyId, id, v.nombreTecnico, v.nombreComercial, v.capacidad, v.unidad, v.modelo, v.numInventario, v.numSerie,
      v.placa, v.alta, v.baja, v.notas]);
  if (!r.rowCount) throw new NotFoundError('Vehículo no encontrado.');
  return { id };
}

export async function archivarVehiculoAviso(companyId: string, id: string) {
  if (!UUID.test(id)) throw new ValidationError('Vehículo inválido.');
  const r = await query(`UPDATE fiscal_vehiculos_casetas SET deleted_at=NOW(), updated_at=NOW()
                          WHERE company_id=$1 AND id=$2 AND deleted_at IS NULL`, [companyId, id]);
  if (!r.rowCount) throw new NotFoundError('Vehículo no encontrado.');
  return { archivado: true };
}

/**
 * Pasa al registro los vehículos ACTIVOS de Carta Porte que aún no están, con lo que
 * Carta Porte sabe (configuración, modelo, placa). Lo demás se completa a mano.
 * Idempotente: el índice único por vehículo de Carta Porte impide duplicar.
 */
export async function importarDeCartaPorte(companyId: string, userId: string | null) {
  const r = await query<any>(
    `INSERT INTO fiscal_vehiculos_casetas (company_id, cp_vehiculo_id, nombre_tecnico, modelo, placa, created_by)
     SELECT v.company_id, v.id, left(trim(v.config_vehicular || ' ' || COALESCE(c.descripcion,'')), 120),
            v.anio_modelo_vm, v.placa_vm, $2
       FROM cp_vehiculos v LEFT JOIN sat_cp_config_autotransporte c ON c.clave = v.config_vehicular
      WHERE v.company_id=$1 AND v.activo
        AND NOT EXISTS (SELECT 1 FROM fiscal_vehiculos_casetas f
                         WHERE f.company_id=v.company_id AND f.cp_vehiculo_id=v.id AND f.deleted_at IS NULL)
     ON CONFLICT DO NOTHING
     RETURNING id`, [companyId, userId]);
  return { importados: r.rows.length };
}
