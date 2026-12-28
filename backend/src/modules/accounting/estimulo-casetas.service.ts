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
export interface VehiculoAviso {
  alias: string; configuracion: string; descripcionConfig: string; pesoBruto: string;
  modelo: number; placa: string; permisoSct: string; alta: string; activo: boolean; baja: string | null;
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

  const veh = await query<any>(
    `SELECT v.alias, v.config_vehicular, COALESCE(c.descripcion,'') AS dc, v.peso_bruto_vehicular::text AS peso,
            v.anio_modelo_vm, v.placa_vm, v.num_permiso_sct, to_char(v.created_at,'YYYY-MM-DD') AS alta, v.activo,
            CASE WHEN v.activo THEN NULL ELSE to_char(v.updated_at,'YYYY-MM-DD') END AS baja
       FROM cp_vehiculos v LEFT JOIN sat_cp_config_autotransporte c ON c.clave = v.config_vehicular
      WHERE v.company_id=$1 AND v.created_at < make_date($2+1,1,1)
        AND (v.activo OR v.updated_at >= make_date($2,1,1))
      ORDER BY v.alias`, [companyId, anio]);
  const inventario: VehiculoAviso[] = veh.rows.map((v: any) => ({
    alias: v.alias, configuracion: v.config_vehicular, descripcionConfig: v.dc, pesoBruto: v.peso,
    modelo: v.anio_modelo_vm, placa: v.placa_vm, permisoSct: v.num_permiso_sct, alta: v.alta, activo: v.activo, baja: v.baja,
  }));

  const avisos: string[] = [];
  if (!aplica.aplica) avisos.push(`No aplica: ${aplica.razon}`);
  if (!parametros) avisos.push(`No hay parámetros verificados para ${anio}: sólo 2026 y 2027.`);
  if (anio >= 2027) avisos.push('La RMF 2027 aún no estaba publicada al 27/12/2026: el factor 0.5 y los requisitos se tomaron de la regla 9.1.8 de la RMF 2026. Cotejar cuando salga.');
  if (perfil.transporteExclusivo === null) avisos.push('Indica si la empresa se dedica EXCLUSIVAMENTE al transporte terrestre: sin eso ninguna caseta procede.');
  if (renglones.length) {
    avisos.push(`Aviso por buzón tributario en MARZO de ${anio + 1}, con el inventario de vehículos usados en la red de cuota (regla 9.1.8-I). NEXO lo arma con los vehículos de Carta Porte (pestaña Casetas y Excel anual); el nombre comercial, la capacidad y el número de serie se completan a mano.`);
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
