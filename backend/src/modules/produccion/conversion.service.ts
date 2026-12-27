/**
 * Fase 5 — mano de obra, maquina y energia de las ordenes.
 *
 *  La aritmetica esta en conversion.ts. Aqui se lee la base y se escribe el
 *  reparto. Lo que cambia algo es UNA sola cosa: aplicar un reparto, que fija
 *  cuantas horas de cada persona fueron a cada orden y a que tarifa.
 *
 *  La maquina y la energia no se escriben: son estandar y se calculan cada vez
 *  desde la receta congelada de la orden -una version autorizada no se edita-.
 *  La foto definitiva la toma la fase 6 al cerrar la orden.
 */
import { PoolClient } from 'pg';
import { query, transaction, transactionQuery } from '../../config/database';
import { ValidationError, NotFoundError, ConflictError } from '../../middleware/errorHandler';
import { enMexico, HOY_MX } from '../../utils/fecha-mx';
import { unidad as leerUnidad } from './unidades.service';
import { Unidad, convertirMismaMagnitud, _interno } from './unidades';
import {
  armarTarifa, costoPorKwh, kwhPorUnidadCompra, absorcion, ComponentesTarifa,
} from './energia';
import {
  jornadasDe, repartirHoras, descuadres, escalaDeOrden, horasEstandar,
  costoDeMaquinas, importeHoras, sumaPesos, EtapaOrden, MaquinaEtapa, EnergiaMaquina,
  Checada,
} from './conversion';
import { numeroOpcional } from './captura';

const { aEntero, aTexto, mul } = _interno;
const CERO = BigInt(0);

/** Las ordenes a las que se les puede cargar mano de obra. */
const ESTADOS_CON_MANO_DE_OBRA = ['EN_PROCESO', 'TERMINADA'];

// ===========================================================================
// AUXILIARES
// ===========================================================================

const aMx = (iso: string) => { const [a, m, d] = iso.split('-'); return `${d}/${m}/${a}`; };

/** Siempre con dos decimales: «3.00 h», «$1,600.00» se lee mejor que «3 h» junto a «2.50 h». */
const dos = (s: string) => { const [e, d = ''] = s.split('.'); return `${e}.${d.padEnd(2, '0')}`; };

/** Una fecha capturada: AAAA-MM-DD y que exista en el calendario. */
export function exigirFecha(v: unknown, que: string): string {
  const s = String(v ?? '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const ok = m && (() => {
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1
      && d.getUTCDate() === Number(m[3]);
  })();
  if (!ok) throw new ValidationError(`Revisa ${que}: no es una fecha válida.`);
  return s;
}

const diasEntre = (desde: string, hasta: string) =>
  Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86400000);

const sumarDias = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

async function unidadOFallo(codigo: string, que: string): Promise<Unidad> {
  const u = await leerUnidad(codigo);
  if (!u) throw new ValidationError(`${que}: no conozco la unidad "${codigo}".`);
  return u;
}

const componentes = (t: any): ComponentesTarifa | null => (t && t.costo_directo_hora != null ? {
  costoDirectoHora: String(t.costo_directo_hora),
  factorPrestaciones: String(t.factor_prestaciones),
  depreciacionHora: String(t.depreciacion_hora),
  mantenimientoHora: String(t.mantenimiento_hora),
  energiaHora: String(t.energia_hora),
  otrosHora: String(t.otros_hora),
} : null);

/** La tarifa vigente de un recurso en un dia: la que empezo antes o ese dia y
 *  no habia cerrado. La mas reciente si por error hubiera dos. */
const SQL_TARIFA_EN = (recurso: string, fecha: string) =>
  `LEFT JOIN LATERAL (
     SELECT t.id AS tarifa_id, t.costo_directo_hora, t.factor_prestaciones, t.depreciacion_hora,
            t.mantenimiento_hora, t.energia_hora, t.otros_hora
       FROM tarifas_recurso t
      WHERE t.recurso_id = ${recurso} AND t.deleted_at IS NULL
        AND t.vigente_desde <= ${fecha}
        AND (t.vigente_hasta IS NULL OR t.vigente_hasta >= ${fecha})
      ORDER BY t.vigente_desde DESC, t.created_at DESC
      LIMIT 1) t ON TRUE`;

/** La escala de cada version: una sola consulta por version, aunque la pidan
 *  muchas ordenes. */
async function escalador(companyId: string) {
  const cache = new Map<string, { cantidad: string; unidad: Unidad } | null>();
  return async (versionId: string, cantidad: string, unidadOrden: string): Promise<string> => {
    if (!cache.has(versionId)) {
      const s = await query<any>(
        `SELECT s.cantidad, s.unidad FROM receta_salidas s
          WHERE s.version_id = $1 AND s.company_id = $2 AND s.tipo = 'PRINCIPAL'
          ORDER BY s.orden LIMIT 1`, [versionId, companyId]);
      cache.set(versionId, s.rows[0]
        ? { cantidad: String(s.rows[0].cantidad), unidad: await unidadOFallo(s.rows[0].unidad, 'La receta') }
        : null);
    }
    const base = cache.get(versionId);
    if (!base) {
      throw new ValidationError('La receta de la orden no dice qué produce: sin salida principal no hay escala.');
    }
    return escalaDeOrden(cantidad, await unidadOFallo(unidadOrden, 'La orden'), base.cantidad, base.unidad);
  };
}

/** Lo que consume de energia cada maquina, con lo que costaba el kWh ese dia. */
async function energiaDe(
  companyId: string, recursoIds: string[], fecha: string,
): Promise<Map<string, EnergiaMaquina[]>> {
  const porRecurso = new Map<string, EnergiaMaquina[]>();
  if (recursoIds.length === 0) return porRecurso;
  const r = await query<any>(
    `SELECT rce.recurso_id, rce.consumo, rce.base, f.id AS fuente_id, f.codigo, f.nombre,
            f.kwh_por_unidad, f.densidad_kg_por_unidad, f.poder_calorifico_mj_kg,
            et.precio_unidad
       FROM recurso_consumo_energia rce
       JOIN fuentes_energia f ON f.id = rce.fuente_id AND f.deleted_at IS NULL
       LEFT JOIN LATERAL (
         SELECT e.precio_unidad FROM energia_tarifas e
          WHERE e.fuente_id = f.id AND e.deleted_at IS NULL
            AND e.vigente_desde <= $3::date
            AND (e.vigente_hasta IS NULL OR e.vigente_hasta >= $3::date)
          ORDER BY e.vigente_desde DESC, e.created_at DESC LIMIT 1) et ON TRUE
      WHERE rce.company_id = $1 AND rce.recurso_id = ANY($2::uuid[]) AND rce.deleted_at IS NULL
      ORDER BY f.codigo`,
    [companyId, recursoIds, fecha]);
  for (const x of r.rows) {
    /* Igual que la conciliacion: sin kWh por unidad ni datos para sacarlos, la
     * unidad de compra YA es el kWh (la luz). */
    let kwhUnidad = x.kwh_por_unidad == null ? null : String(x.kwh_por_unidad);
    if (!kwhUnidad && x.densidad_kg_por_unidad && x.poder_calorifico_mj_kg) {
      kwhUnidad = kwhPorUnidadCompra(String(x.densidad_kg_por_unidad), String(x.poder_calorifico_mj_kg));
    }
    const lista = porRecurso.get(x.recurso_id) || [];
    lista.push({
      fuente: `${x.codigo} — ${x.nombre}`,
      fuenteId: x.fuente_id,
      consumo: String(x.consumo),
      base: x.base,
      costoKwh: x.precio_unidad == null ? null : costoPorKwh(String(x.precio_unidad), kwhUnidad || '1'),
    });
    porRecurso.set(x.recurso_id, lista);
  }
  return porRecurso;
}

/** Las etapas de una version, con su maquina y lo que costaba en `fecha`. */
async function etapasDe(companyId: string, versionId: string, fecha: string): Promise<EtapaOrden[]> {
  const r = await query<any>(
    `SELECT op.secuencia, op.nombre, op.minutos_maquina, op.minutos_hombre, op.recurso_id,
            rc.codigo, rc.nombre AS recurso, rc.consumo_especifico_unidad,
            t.tarifa_id, t.costo_directo_hora, t.factor_prestaciones, t.depreciacion_hora,
            t.mantenimiento_hora, t.energia_hora, t.otros_hora
       FROM receta_operaciones op
       LEFT JOIN recursos rc ON rc.id = op.recurso_id AND rc.deleted_at IS NULL
       ${SQL_TARIFA_EN('rc.id', '$3::date')}
      WHERE op.version_id = $1 AND op.company_id = $2
      ORDER BY op.secuencia`,
    [versionId, companyId, fecha]);

  const maquinas = [...new Set(r.rows.filter((x) => x.codigo).map((x) => x.recurso_id as string))];
  const energia = await energiaDe(companyId, maquinas, fecha);

  const etapas: EtapaOrden[] = [];
  for (const x of r.rows) {
    let maquina: MaquinaEtapa | null = null;
    if (x.codigo) {
      maquina = {
        recursoId: x.recurso_id, codigo: x.codigo, nombre: x.recurso,
        tarifa: componentes(x),
        energia: energia.get(x.recurso_id) || [],
        unidadEspecifica: x.consumo_especifico_unidad
          ? await leerUnidad(x.consumo_especifico_unidad) : null,
      };
    }
    etapas.push({
      secuencia: x.secuencia, nombre: x.nombre,
      minutosMaquina: String(x.minutos_maquina), minutosHombre: String(x.minutos_hombre),
      maquina,
    });
  }
  return etapas;
}

// ===========================================================================
// 1. EL COSTO DE CONVERSION DE UNA ORDEN
// ===========================================================================

export async function conversionDeOrden(companyId: string, ordenId: string) {
  const o = await query<any>(
    `SELECT o.id, o.folio, o.estado, o.cantidad, o.unidad, o.version_id,
            o.fecha_inicio IS NOT NULL AS empezo,
            TO_CHAR(COALESCE(o.fecha_inicio, ${HOY_MX}), 'YYYY-MM-DD') AS fecha_ref
       FROM ordenes_produccion o
      WHERE o.id = $1 AND o.company_id = $2 AND o.deleted_at IS NULL`,
    [ordenId, companyId]);
  const x = o.rows[0];
  if (!x) throw new NotFoundError('Esa orden no existe en esta empresa.');

  const avisos: string[] = [];
  const escala = await (await escalador(companyId))(x.version_id, String(x.cantidad), x.unidad);
  const etapas = await etapasDe(companyId, x.version_id, x.fecha_ref);
  const maq = costoDeMaquinas({
    etapas, escala,
    procesado: { cantidad: String(x.cantidad), unidad: await unidadOFallo(x.unidad, 'La orden') },
    fechaTarifa: aMx(x.fecha_ref),
  });

  const [mo, mat] = await Promise.all([
    query<any>(
      `SELECT l.recurso_id, rc.codigo, rc.nombre, SUM(l.horas) AS horas,
              SUM(l.importe) AS importe, COUNT(DISTINCT l.fecha) AS dias
         FROM reparto_lineas l
         JOIN repartos_mano_obra rp ON rp.id = l.reparto_id AND rp.estado = 'APLICADO'
         JOIN recursos rc ON rc.id = l.recurso_id
        WHERE l.orden_id = $1 AND l.company_id = $2
        GROUP BY l.recurso_id, rc.codigo, rc.nombre
        ORDER BY rc.codigo`, [ordenId, companyId]),
    query<any>(
      `SELECT tipo, COALESCE(SUM(costo_total), 0) AS total
         FROM orden_consumos
        WHERE orden_id = $1 AND company_id = $2 AND deleted_at IS NULL
        GROUP BY tipo`, [ordenId, companyId]),
  ]);

  const porPersona = mo.rows.map((p) => ({
    recursoId: p.recurso_id, persona: `${p.codigo} — ${p.nombre}`,
    horas: aTexto(aEntero(String(p.horas)), 4), dias: Number(p.dias),
    importe: sumaPesos([String(p.importe)]),
  }));
  const horasAplicadas = aTexto(mo.rows.reduce((s, p) => s + aEntero(String(p.horas)), CERO), 4);
  const importeManoObra = sumaPesos(mo.rows.map((p) => String(p.importe)));

  const totalTipo = (t: string) => mat.rows.find((m) => m.tipo === t)?.total ?? '0';
  const material = sumaPesos([String(totalTipo('CONSUMO')), `-${aTexto(aEntero(String(totalTipo('DEVOLUCION'))), 6)}`]);

  if (!x.empezo) {
    avisos.push('La orden todavía no empieza: la máquina se costeó con las tarifas de hoy. '
      + 'Cuando saque su primer material se usan las de ese día.');
  }
  if (ESTADOS_CON_MANO_DE_OBRA.includes(x.estado) && mo.rows.length === 0) {
    avisos.push('Todavía no se le aplica mano de obra. Las horas del checador se reparten en '
      + 'Producción → Mano de obra y capacidad.');
  }
  if (mo.rows.length > 0 && aEntero(maq.horasHombreEstandar) > CERO) {
    const dif = aEntero(horasAplicadas) - aEntero(maq.horasHombreEstandar);
    if (dif !== CERO) {
      avisos.push(`La receta pide ${dos(aTexto(aEntero(maq.horasHombreEstandar), 2))} h de gente y se le `
        + `han aplicado ${dos(aTexto(aEntero(horasAplicadas), 2))} h `
        + `(${dif > CERO ? 'más' : 'menos'} de lo estándar).`);
    }
  }

  return {
    ordenId: x.id, folio: x.folio, estado: x.estado,
    fechaTarifas: aMx(x.fecha_ref),
    escala,
    material,
    manoObra: {
      horasEstandar: maq.horasHombreEstandar,
      horasAplicadas,
      importe: importeManoObra,
      porPersona,
    },
    maquina: {
      horas: maq.horasMaquina,
      importe: maq.importeMaquina,
      renglones: maq.renglones,
    },
    energia: { kwh: maq.kwh, importe: maq.importeEnergia },
    total: sumaPesos([material, importeManoObra, maq.importeMaquina, maq.importeEnergia]),
    completo: maq.completo,
    avisos: [...maq.avisos, ...avisos],
  };
}

/** Lo que una version costaria en maquina y energia, para el simulador. */
export async function conversionDeLote(
  companyId: string, versionId: string, cantidad: string, unidadCodigo: string,
) {
  const hoy = (await query<any>(`SELECT TO_CHAR(${HOY_MX}, 'YYYY-MM-DD') AS hoy`)).rows[0].hoy;
  const escala = await (await escalador(companyId))(versionId, cantidad, unidadCodigo);
  const etapas = await etapasDe(companyId, versionId, hoy);
  return costoDeMaquinas({
    etapas, escala,
    procesado: { cantidad, unidad: await unidadOFallo(unidadCodigo, 'Lo que se simula') },
    fechaTarifa: aMx(hoy),
  });
}

/**
 * FASE 6. Lo que la receta diria que cuesta la GENTE de una orden: minutos de
 * gente de cada etapa x escala, a la tarifa PROMEDIO de las personas de su
 * centro con tarifa vigente ese dia.
 *
 * Solo sirve para el costo ESTANDAR de las entregas parciales. La mano de obra
 * que de verdad se carga es la del reparto del checador; el cierre corrige la
 * diferencia. Por eso aqui un centro sin personas con tarifa no detiene nada:
 * se dice, y esa parte del estandar queda en cero.
 */
export async function manoObraEstandarDeLote(
  companyId: string, versionId: string, cantidad: string, unidadCodigo: string,
  centroOrden: string | null, fecha: string,
): Promise<{ horas: string; importe: string; avisos: string[] }> {
  const escala = aEntero(await (await escalador(companyId))(versionId, cantidad, unidadCodigo));
  const r = await query<any>(
    `SELECT COALESCE(op.centro_costo_id, $3::uuid) AS centro, cc.codigo, cc.nombre,
            SUM(op.minutos_hombre) AS minutos
       FROM receta_operaciones op
       LEFT JOIN centros_costo cc ON cc.id = COALESCE(op.centro_costo_id, $3::uuid)
      WHERE op.version_id = $1 AND op.company_id = $2 AND op.minutos_hombre > 0
      GROUP BY 1, cc.codigo, cc.nombre`,
    [versionId, companyId, centroOrden]);

  const avisos: string[] = [];
  let horas = CERO;
  let importe = CERO;
  for (const x of r.rows) {
    const h = mul(aEntero(String(x.minutos)), escala) / BigInt(60);
    horas += h;
    if (!x.centro) {
      avisos.push('Una etapa con minutos de gente no dice en qué centro se hace: esa gente no entra al estándar.');
      continue;
    }
    const p = await query<any>(
      `SELECT t.tarifa_id, t.costo_directo_hora, t.factor_prestaciones, t.depreciacion_hora,
              t.mantenimiento_hora, t.energia_hora, t.otros_hora
         FROM recursos rc
         ${SQL_TARIFA_EN('rc.id', '$3::date')}
        WHERE rc.company_id = $1 AND rc.centro_costo_id = $2 AND rc.tipo = 'PERSONA'
          AND rc.deleted_at IS NULL AND t.tarifa_id IS NOT NULL`,
      [companyId, x.centro, fecha]);
    if (p.rows.length === 0) {
      avisos.push(`En ${x.codigo} — ${x.nombre} no hay personas con tarifa vigente: su gente no entra al estándar.`);
      continue;
    }
    const suma = p.rows.reduce((s, y) => s + aEntero(armarTarifa(componentes(y)!).total), CERO);
    const promedio = suma / BigInt(p.rows.length);
    importe += mul(h, promedio);
  }
  return { horas: aTexto(horas, 4), importe: sumaPesos([aTexto(importe, 6)]), avisos };
}

// ===========================================================================
// 2. EL REPARTO DE LA MANO DE OBRA
// ===========================================================================

/**
 * Propone como repartir las horas de la gente de un centro en un periodo.
 *
 * NO MUEVE NADA: guarda una propuesta que el supervisor revisa. Lo que cuenta
 * es aplicarla.
 */
export async function proponerReparto(
  companyId: string, userId: string | undefined,
  d: { centroId?: string; desde?: string; hasta?: string; notas?: string },
) {
  const desde = exigirFecha(d.desde, 'desde qué día');
  const hasta = exigirFecha(d.hasta, 'hasta qué día');
  if (hasta < desde) throw new ValidationError('El periodo termina antes de empezar.');
  if (diasEntre(desde, hasta) > 31) {
    throw new ValidationError('Se reparte a lo más un mes a la vez: un periodo más largo no lo revisa nadie.');
  }
  const hoy = (await query<any>(`SELECT TO_CHAR(${HOY_MX}, 'YYYY-MM-DD') AS hoy`)).rows[0].hoy;
  if (hasta > hoy) {
    throw new ValidationError(`No se pueden repartir días que no han pasado: hoy es ${aMx(hoy)}.`);
  }

  const c = await query<any>(
    `SELECT id, codigo, nombre, tipo FROM centros_costo
      WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
    [d.centroId || null, companyId]);
  const centro = c.rows[0];
  if (!centro) throw new ValidationError('Elige el centro de costo cuya gente se va a repartir.');
  if (centro.tipo !== 'PRODUCTIVO') {
    throw new ValidationError(
      `${centro.nombre} es un centro de ${centro.tipo === 'GASTO' ? 'gasto' : 'servicio'}: su gente `
      + 'no trabaja directo en las órdenes, y su costo no entra al producto por esta vía.');
  }

  const avisos: string[] = [];

  // --- La gente del centro ------------------------------------------------
  const per = await query<any>(
    `SELECT id, codigo, nombre, empleado_id FROM recursos
      WHERE company_id = $1 AND centro_costo_id = $2 AND tipo = 'PERSONA'
        AND deleted_at IS NULL AND activo
      ORDER BY codigo`, [companyId, centro.id]);
  if (per.rows.length === 0) {
    throw new ValidationError(
      `${centro.nombre} no tiene personas dadas de alta como recurso. Se agregan en `
      + 'Centros de costo y recursos, ligadas a su trabajador de nómina.');
  }
  for (const p of per.rows.filter((x) => !x.empleado_id)) {
    avisos.push(`${p.codigo} — ${p.nombre} no está ligada a un trabajador de nómina: no se pueden `
      + 'leer sus checadas. Se liga en Producción → Centros de costo y recursos, en su renglón.');
  }
  const conEmpleado = per.rows.filter((x) => x.empleado_id);

  // --- Sus checadas, con un dia de margen a cada lado ------------------------
  /* El de antes, para que la salida del turno de noche que empezo el dia
   * anterior no parezca «salida sin entrada». El de despues, para encontrar la
   * salida del turno que empieza el ultimo dia. */
  const ev = await query<any>(
    `SELECT e.empleado_id, e.tipo, e.ts,
            TO_CHAR(${enMexico('e.ts')}, 'YYYY-MM-DD') AS fecha
       FROM checador_evento e
      WHERE e.company_id = $1 AND e.empleado_id = ANY($2::uuid[])
        AND e.ts >= (($3::date - 1)::timestamp AT TIME ZONE 'America/Mexico_City')
        AND e.ts <  (($4::date + 2)::timestamp AT TIME ZONE 'America/Mexico_City')
      ORDER BY e.empleado_id, e.ts`,
    [companyId, conEmpleado.map((p) => p.empleado_id), desde, hasta]);

  // --- Lo que ya se repartio ----------------------------------------------
  const ya = await query<any>(
    `SELECT d.recurso_id, TO_CHAR(d.fecha, 'YYYY-MM-DD') AS fecha,
            TO_CHAR(rp.desde, 'DD/MM/YYYY') AS r_desde, TO_CHAR(rp.hasta, 'DD/MM/YYYY') AS r_hasta
       FROM reparto_dias_aplicados d
       JOIN repartos_mano_obra rp ON rp.id = d.reparto_id
      WHERE d.company_id = $1 AND d.recurso_id = ANY($2::uuid[])
        AND d.fecha BETWEEN $3::date AND $4::date`,
    [companyId, conEmpleado.map((p) => p.id), desde, hasta]);
  const yaRepartido = new Map(ya.rows.map((y) => [`${y.recurso_id}|${y.fecha}`, y]));

  // --- Las ordenes que trabajaron ese centro en el periodo -----------------
  const ord = await query<any>(
    `SELECT o.id, o.folio, o.cantidad, o.unidad, o.version_id,
            TO_CHAR(o.fecha_inicio, 'YYYY-MM-DD') AS inicio,
            TO_CHAR(o.fecha_fin, 'YYYY-MM-DD') AS fin,
            SUM(op.minutos_hombre) AS minutos
       FROM ordenes_produccion o
       JOIN receta_operaciones op ON op.version_id = o.version_id
      WHERE o.company_id = $1 AND o.deleted_at IS NULL
        AND o.estado = ANY($5::text[])
        AND o.fecha_inicio IS NOT NULL AND o.fecha_inicio <= $4::date
        AND (o.fecha_fin IS NULL OR o.fecha_fin >= $3::date)
        AND COALESCE(op.centro_costo_id, o.centro_costo_id) = $2
        AND op.minutos_hombre > 0
      GROUP BY o.id
      ORDER BY o.folio`,
    [companyId, centro.id, desde, hasta, ESTADOS_CON_MANO_DE_OBRA]);

  const escalar = await escalador(companyId);
  const ordenes: Array<{ id: string; folio: string; inicio: string; fin: string | null; peso: string }> = [];
  for (const x of ord.rows) {
    try {
      const escala = await escalar(x.version_id, String(x.cantidad), x.unidad);
      ordenes.push({
        id: x.id, folio: x.folio, inicio: x.inicio, fin: x.fin,
        peso: horasEstandar(String(x.minutos), escala),
      });
    } catch (e: any) {
      avisos.push(`${x.folio} no entra al reparto: ${e.message}`);
    }
  }
  if (ordenes.length === 0) {
    avisos.push(`Ninguna orden en proceso pide tiempo de gente en ${centro.nombre} en esos días: `
      + 'todo lo checado queda «sin orden». El tiempo de gente se captura en la receta, en '
      + 'Operaciones, con el centro donde se hace.');
  }

  // --- El reparto, persona por persona y dia por dia -----------------------
  const lineas: Array<{ recursoId: string; fecha: string; checador: string; ordenId: string | null; horas: string }> = [];
  for (const p of conEmpleado) {
    const suyas: Checada[] = ev.rows.filter((e) => e.empleado_id === p.empleado_id)
      .map((e) => ({ tipo: e.tipo, ts: new Date(e.ts).toISOString(), fecha: e.fecha }));
    for (const j of jornadasDe(suyas)) {
      if (j.fecha < desde || j.fecha > hasta) continue;
      for (const a of j.avisos) avisos.push(`${p.codigo} — ${p.nombre}: ${a}`);
      if (aEntero(j.horas) <= CERO) continue;
      const previo = yaRepartido.get(`${p.id}|${j.fecha}`);
      if (previo) {
        avisos.push(`${p.codigo} — ${p.nombre}: el ${aMx(j.fecha)} ya se repartió (reparto del `
          + `${previo.r_desde} al ${previo.r_hasta}). No se vuelve a proponer.`);
        continue;
      }
      const delDia = ordenes.filter((o) => o.inicio <= j.fecha && (!o.fin || o.fin >= j.fecha));
      const partes = repartirHoras(j.horas, delDia.map((o) => ({ clave: o.id, peso: o.peso })));
      if (partes.length === 0) {
        lineas.push({ recursoId: p.id, fecha: j.fecha, checador: j.horas, ordenId: null, horas: j.horas });
      } else {
        for (const pt of partes) {
          lineas.push({ recursoId: p.id, fecha: j.fecha, checador: j.horas, ordenId: pt.clave, horas: pt.horas });
        }
      }
    }
  }

  if (lineas.length === 0) {
    throw new ValidationError(
      `No hay horas que repartir de ${centro.nombre} del ${aMx(desde)} al ${aMx(hasta)}. `
      + (avisos.length ? avisos.slice(0, 3).join(' ') : 'Nadie de ese centro checó entrada y salida en esos días.'));
  }

  const id = await transaction(async (cx) => {
    const r = await transactionQuery<any>(cx,
      `INSERT INTO repartos_mano_obra (company_id, centro_costo_id, desde, hasta, avisos, notas, created_by)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7) RETURNING id`,
      [companyId, centro.id, desde, hasta, JSON.stringify(avisos), d.notas || null, userId || null]);
    const rid = r.rows[0].id;
    await transactionQuery(cx,
      `INSERT INTO reparto_lineas
         (company_id, reparto_id, recurso_id, fecha, horas_checador, orden_id, horas_propuestas, horas)
       SELECT $1, $2, x.recurso, x.fecha, x.checador, x.orden, x.horas, x.horas
         FROM unnest($3::uuid[], $4::date[], $5::numeric[], $6::uuid[], $7::numeric[])
              AS x(recurso, fecha, checador, orden, horas)`,
      [companyId, rid, lineas.map((l) => l.recursoId), lineas.map((l) => l.fecha),
       lineas.map((l) => l.checador), lineas.map((l) => l.ordenId), lineas.map((l) => l.horas)]);
    return rid as string;
  });

  return repartoDe(companyId, id);
}

export async function repartosDe(companyId: string) {
  const r = await query<any>(
    `SELECT rp.id, rp.estado, c.codigo AS centro_codigo, c.nombre AS centro,
            TO_CHAR(rp.desde, 'DD/MM/YYYY') AS desde, TO_CHAR(rp.hasta, 'DD/MM/YYYY') AS hasta,
            TO_CHAR(${enMexico('rp.created_at')}, 'DD/MM/YYYY HH24:MI') AS creado,
            TO_CHAR(${enMexico('rp.aplicado_at')}, 'DD/MM/YYYY HH24:MI') AS aplicado,
            (SELECT COALESCE(SUM(l.horas), 0) FROM reparto_lineas l WHERE l.reparto_id = rp.id) AS horas,
            (SELECT COALESCE(SUM(l.horas), 0) FROM reparto_lineas l
              WHERE l.reparto_id = rp.id AND l.orden_id IS NULL) AS sin_orden,
            (SELECT COALESCE(SUM(l.importe), 0) FROM reparto_lineas l WHERE l.reparto_id = rp.id) AS importe
       FROM repartos_mano_obra rp
       JOIN centros_costo c ON c.id = rp.centro_costo_id
      WHERE rp.company_id = $1
      ORDER BY rp.created_at DESC
      LIMIT 100`, [companyId]);
  return r.rows.map((x) => ({
    id: x.id, estado: x.estado, centro: `${x.centro_codigo} — ${x.centro}`,
    desde: x.desde, hasta: x.hasta, creado: x.creado, aplicado: x.aplicado,
    horas: aTexto(aEntero(String(x.horas)), 2),
    sinOrden: aTexto(aEntero(String(x.sin_orden)), 2),
    importe: sumaPesos([String(x.importe)]),
  }));
}

export async function repartoDe(companyId: string, id: string) {
  const h = await query<any>(
    `SELECT rp.*, c.codigo AS centro_codigo, c.nombre AS centro,
            TO_CHAR(rp.desde, 'DD/MM/YYYY') AS desde_txt, TO_CHAR(rp.hasta, 'DD/MM/YYYY') AS hasta_txt,
            TO_CHAR(rp.desde, 'YYYY-MM-DD') AS desde_iso, TO_CHAR(rp.hasta, 'YYYY-MM-DD') AS hasta_iso,
            TO_CHAR(${enMexico('rp.aplicado_at')}, 'DD/MM/YYYY HH24:MI') AS aplicado_txt,
            TO_CHAR(${enMexico('rp.anulado_at')}, 'DD/MM/YYYY HH24:MI') AS anulado_txt,
            NULLIF(TRIM(COALESCE(ua.first_name,'') || ' ' || COALESCE(ua.last_name,'')), '') AS aplicado_quien
       FROM repartos_mano_obra rp
       JOIN centros_costo c ON c.id = rp.centro_costo_id
       LEFT JOIN users ua ON ua.id = rp.aplicado_por
      WHERE rp.id = $1 AND rp.company_id = $2`, [id, companyId]);
  const x = h.rows[0];
  if (!x) throw new NotFoundError('Ese reparto no existe en esta empresa.');

  const l = await query<any>(
    `SELECT l.id, l.recurso_id, rc.codigo, rc.nombre, TO_CHAR(l.fecha, 'YYYY-MM-DD') AS fecha,
            l.horas_checador, l.orden_id, o.folio, p.name AS producto,
            l.horas_propuestas, l.horas, l.tarifa_hora, l.importe
       FROM reparto_lineas l
       JOIN recursos rc ON rc.id = l.recurso_id
       LEFT JOIN ordenes_produccion o ON o.id = l.orden_id
       LEFT JOIN products p ON p.id = o.product_id
      WHERE l.reparto_id = $1 AND l.company_id = $2
      ORDER BY rc.codigo, l.fecha, o.folio NULLS LAST`, [id, companyId]);

  const lineas = l.rows.map((y) => ({
    id: y.id, recursoId: y.recurso_id, persona: `${y.codigo} — ${y.nombre}`,
    fecha: y.fecha, fechaTxt: aMx(y.fecha),
    horasChecador: aTexto(aEntero(String(y.horas_checador)), 4),
    ordenId: y.orden_id, folio: y.folio, producto: y.producto,
    horasPropuestas: aTexto(aEntero(String(y.horas_propuestas)), 4),
    horas: aTexto(aEntero(String(y.horas)), 4),
    tarifaHora: y.tarifa_hora == null ? null : aTexto(aEntero(String(y.tarifa_hora)), 6),
    importe: y.importe == null ? null : sumaPesos([String(y.importe)]),
  }));

  const malos = descuadres(lineas);
  const total = lineas.reduce((s, y) => s + aEntero(y.horas), CERO);
  const sinOrden = lineas.filter((y) => !y.ordenId).reduce((s, y) => s + aEntero(y.horas), CERO);

  return {
    id: x.id, estado: x.estado, centroId: x.centro_costo_id,
    centro: `${x.centro_codigo} — ${x.centro}`,
    desde: x.desde_txt, hasta: x.hasta_txt, desdeIso: x.desde_iso, hastaIso: x.hasta_iso,
    aplicado: x.aplicado_txt, aplicadoPor: x.aplicado_quien,
    anulado: x.anulado_txt, motivoAnula: x.motivo_anula,
    notas: x.notas,
    avisos: Array.isArray(x.avisos) ? x.avisos : [],
    lineas,
    horas: aTexto(total, 4),
    horasSinOrden: aTexto(sinOrden, 4),
    importe: sumaPesos(lineas.map((y) => y.importe)),
    descuadres: malos.map((m) => ({
      ...m, fechaTxt: aMx(m.fecha),
      persona: lineas.find((y) => y.recursoId === m.recursoId)?.persona ?? '',
    })),
    sePuedeAplicar: x.estado === 'PROPUESTO' && malos.length === 0,
  };
}

async function repartoBloqueado(cx: PoolClient, companyId: string, id: string) {
  const r = await transactionQuery<any>(cx,
    `SELECT id, estado FROM repartos_mano_obra WHERE id = $1 AND company_id = $2 FOR UPDATE`,
    [id, companyId]);
  if (!r.rows[0]) throw new NotFoundError('Ese reparto no existe en esta empresa.');
  return r.rows[0];
}

/**
 * El supervisor corrige un renglon: cuantas horas de ESA persona, ESE dia, van
 * a ESA orden. Con `ordenId` vacio son las horas «sin orden».
 *
 * No exige que cuadre al guardar -corregir un dia se hace en dos pasos, quitar
 * de una orden y poner en otra-. Lo exige al aplicar.
 */
export async function ajustarLinea(
  companyId: string, repartoId: string,
  d: { recursoId?: string; fecha?: string; ordenId?: string | null; horas?: unknown },
) {
  const fecha = exigirFecha(d.fecha, 'el día');
  const horas = numeroOpcional(d.horas, 'las horas');
  if (horas == null) throw new ValidationError('Faltan las horas. Para quitar un renglón, ponle 0.');
  const ordenId = d.ordenId ? String(d.ordenId) : null;

  await transaction(async (cx) => {
    const rp = await repartoBloqueado(cx, companyId, repartoId);
    if (rp.estado !== 'PROPUESTO') {
      throw new ConflictError('Este reparto ya se aplicó o se anuló: ya no se corrige. Para cambiarlo se '
        + 'anula y se propone otra vez.');
    }
    const dia = await transactionQuery<any>(cx,
      `SELECT horas_checador FROM reparto_lineas
        WHERE reparto_id = $1 AND recurso_id = $2 AND fecha = $3::date LIMIT 1`,
      [repartoId, d.recursoId || null, fecha]);
    if (!dia.rows[0]) {
      throw new ValidationError('Esa persona no tiene horas checadas ese día en este reparto: no hay '
        + 'nada que repartir.');
    }
    if (ordenId) {
      const o = await transactionQuery<any>(cx,
        `SELECT folio, estado, fecha_inicio <= $3::date AS ya_empezo
           FROM ordenes_produccion
          WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`, [ordenId, companyId, fecha]);
      const ord = o.rows[0];
      if (!ord) throw new ValidationError('Esa orden no existe en esta empresa.');
      if (!ESTADOS_CON_MANO_DE_OBRA.includes(ord.estado)) {
        throw new ValidationError(`${ord.folio} no está en proceso: no se le puede cargar mano de obra.`);
      }
      if (!ord.ya_empezo) {
        throw new ValidationError(`${ord.folio} no había empezado el ${aMx(fecha)}: ese día no se trabajó en ella.`);
      }
    }
    const u = await transactionQuery(cx,
      `UPDATE reparto_lineas SET horas = $5, updated_at = NOW()
        WHERE reparto_id = $1 AND recurso_id = $2 AND fecha = $3::date
          AND orden_id IS NOT DISTINCT FROM $4::uuid`,
      [repartoId, d.recursoId, fecha, ordenId, horas]);
    if ((u.rowCount || 0) === 0 && Number(horas) > 0) {
      await transactionQuery(cx,
        `INSERT INTO reparto_lineas
           (company_id, reparto_id, recurso_id, fecha, horas_checador, orden_id, horas_propuestas, horas)
         VALUES ($1,$2,$3,$4::date,$5,$6,0,$7)`,
        [companyId, repartoId, d.recursoId, fecha, dia.rows[0].horas_checador, ordenId, horas]);
    }
    // Un renglon que nadie propuso y que quedo en cero no aporta nada.
    await transactionQuery(cx,
      `DELETE FROM reparto_lineas
        WHERE reparto_id = $1 AND recurso_id = $2 AND fecha = $3::date
          AND horas = 0 AND horas_propuestas = 0`,
      [repartoId, d.recursoId, fecha]);
  });
  return repartoDe(companyId, repartoId);
}

/**
 * Aplica el reparto: desde aqui las horas son costo de las ordenes.
 *
 *   · Todo o nada. Un dia que no cuadra, una persona sin tarifa o una orden que
 *     ya no esta en proceso detienen el reparto entero.
 *   · Aplicar dos veces el mismo reparto contesta lo mismo y no repite nada.
 *   · Dos repartos que se enciman: el segundo revienta en el candado.
 */
export async function aplicarReparto(companyId: string, userId: string | undefined, id: string) {
  return transaction(async (cx) => {
    const rp = await repartoBloqueado(cx, companyId, id);
    if (rp.estado === 'APLICADO') return { id, aplicado: true, yaEstaba: true };
    if (rp.estado !== 'PROPUESTO') throw new ConflictError('Este reparto está anulado: ya no se aplica.');

    const l = await transactionQuery<any>(cx,
      `SELECT l.id, l.recurso_id, rc.codigo, rc.nombre, TO_CHAR(l.fecha, 'YYYY-MM-DD') AS fecha,
              l.horas_checador, l.horas, l.orden_id, o.folio, o.estado AS estado_orden,
              t.tarifa_id, t.costo_directo_hora, t.factor_prestaciones, t.depreciacion_hora,
              t.mantenimiento_hora, t.energia_hora, t.otros_hora
         FROM reparto_lineas l
         JOIN recursos rc ON rc.id = l.recurso_id
         LEFT JOIN ordenes_produccion o ON o.id = l.orden_id
         ${SQL_TARIFA_EN('l.recurso_id', 'l.fecha')}
        WHERE l.reparto_id = $1 AND l.company_id = $2
        ORDER BY rc.codigo, l.fecha`, [id, companyId]);

    const lineas = l.rows.map((y) => ({
      ...y, recursoId: y.recurso_id,
      horasChecador: String(y.horas_checador), horas: String(y.horas),
    }));
    const malos = descuadres(lineas);
    if (malos.length > 0) {
      const m = malos[0];
      const quien = lineas.find((y) => y.recursoId === m.recursoId);
      throw new ValidationError(
        `No cuadra: el ${aMx(m.fecha)}, ${quien?.codigo} — ${quien?.nombre} checó ${aTexto(aEntero(m.checador), 2)} h `
        + `y el reparto suma ${aTexto(aEntero(m.repartido), 2)} h. Lo checado no se inventa ni se pierde: `
        + 'lo que no fue a ninguna orden va en «sin orden».'
        + (malos.length > 1 ? ` Y hay ${malos.length - 1} día(s) más igual.` : ''));
    }
    const conHoras = lineas.filter((y) => aEntero(y.horas) > CERO);
    /* FASE 6: el estado de cada orden se lee BLOQUEADO. Cerrar una orden la
     * bloquea, calcula su costo y la marca CERRADA; si aqui se leyera sin
     * bloqueo, un reparto aplicado en ese mismo instante cargaria horas a una
     * orden cuyo costo ya se fijo sin ellas. Con FOR SHARE, el que llega
     * segundo espera y ve el estado final. */
    const ids = [...new Set(conHoras.map((y) => y.orden_id).filter(Boolean))];
    if (ids.length > 0) {
      const lk = await transactionQuery<any>(cx,
        `SELECT id, estado FROM ordenes_produccion WHERE id = ANY($1::uuid[]) ORDER BY id FOR SHARE`, [ids]);
      const estadoDe = new Map(lk.rows.map((o) => [o.id, o.estado]));
      for (const y of conHoras) if (y.orden_id) y.estado_orden = estadoDe.get(y.orden_id);
    }
    const cerrada = conHoras.find((y) => y.orden_id && !ESTADOS_CON_MANO_DE_OBRA.includes(y.estado_orden));
    if (cerrada) {
      throw new ConflictError(`${cerrada.folio} ya no está en proceso (está ${String(cerrada.estado_orden).toLowerCase()}): `
        + 'quita sus horas o pásalas a otra orden antes de aplicar.');
    }
    const sinTarifa = conHoras.find((y) => !y.tarifa_id);
    if (sinTarifa) {
      throw new ValidationError(
        `${sinTarifa.codigo} — ${sinTarifa.nombre} no tiene tarifa vigente el ${aMx(sinTarifa.fecha)}. Sin ella `
        + 'sus horas no tienen costo: se captura en Centros de costo y recursos, con vigencia desde ese día o antes.');
    }

    // --- El candado: cada persona-dia, una sola vez -------------------------
    const dias = [...new Map(lineas.map((y) => [`${y.recursoId}|${y.fecha}`, y])).values()];
    const ins = await transactionQuery<any>(cx,
      `INSERT INTO reparto_dias_aplicados (recurso_id, fecha, company_id, reparto_id)
       SELECT x.recurso, x.fecha, $1, $2
         FROM unnest($3::uuid[], $4::date[]) AS x(recurso, fecha)
       ON CONFLICT (recurso_id, fecha) DO NOTHING
       RETURNING recurso_id`,
      [companyId, id, dias.map((y) => y.recursoId), dias.map((y) => y.fecha)]);
    if (ins.rows.length !== dias.length) {
      const choque = await transactionQuery<any>(cx,
        `SELECT TO_CHAR(d.fecha, 'DD/MM/YYYY') AS fecha, rc.codigo, rc.nombre,
                TO_CHAR(rp.desde, 'DD/MM/YYYY') AS r_desde, TO_CHAR(rp.hasta, 'DD/MM/YYYY') AS r_hasta
           FROM reparto_dias_aplicados d
           JOIN recursos rc ON rc.id = d.recurso_id
           JOIN repartos_mano_obra rp ON rp.id = d.reparto_id
          WHERE d.reparto_id <> $1 AND (d.recurso_id, d.fecha) IN (
                SELECT * FROM unnest($2::uuid[], $3::date[]))
          LIMIT 1`, [id, dias.map((y) => y.recursoId), dias.map((y) => y.fecha)]);
      const c = choque.rows[0];
      throw new ConflictError(c
        ? `${c.codigo} — ${c.nombre}: el ${c.fecha} ya se repartió en el reparto del ${c.r_desde} al `
          + `${c.r_hasta}. Un día de una persona se reparte una sola vez; si hay que cambiarlo, se anula aquel.`
        : 'Alguno de estos días ya se repartió en otro reparto.');
    }

    // --- La foto de la tarifa ----------------------------------------------
    for (const y of lineas) {
      const c = componentes(y);
      const tarifa = c ? armarTarifa(c).total : null;
      await transactionQuery(cx,
        `UPDATE reparto_lineas SET tarifa_id = $2, tarifa_hora = $3, importe = $4, updated_at = NOW()
          WHERE id = $1`,
        [y.id, y.tarifa_id || null, tarifa, tarifa ? importeHoras(y.horas, tarifa) : null]);
    }

    await transactionQuery(cx,
      `UPDATE repartos_mano_obra SET estado = 'APLICADO', aplicado_por = $3, aplicado_at = NOW()
        WHERE id = $1 AND company_id = $2`, [id, companyId, userId || null]);

    // --- En la historia de cada orden ---------------------------------------
    const porOrden = new Map<string, { estado: string; horas: bigint }>();
    for (const y of conHoras.filter((z) => z.orden_id)) {
      const p = porOrden.get(y.orden_id) || { estado: y.estado_orden, horas: CERO };
      p.horas += aEntero(y.horas);
      porOrden.set(y.orden_id, p);
    }
    for (const [ordenId, p] of porOrden) {
      await transactionQuery(cx,
        `INSERT INTO orden_eventos (company_id, orden_id, estado_antes, estado_despues, detalle, created_by)
         VALUES ($1,$2,$3,$3,$4,$5)`,
        [companyId, ordenId, p.estado,
         `Se le aplicaron ${aTexto(p.horas, 2)} h de mano de obra (reparto)`, userId || null]);
    }

    return { id, aplicado: true, yaEstaba: false, dias: dias.length, ordenes: porOrden.size };
  });
}

/** Deshace un reparto aplicado. Sus dias se pueden volver a repartir. */
export async function anularReparto(
  companyId: string, userId: string | undefined, id: string, motivo?: string,
) {
  const porque = String(motivo || '').trim();
  if (!porque) throw new ValidationError('Di por qué se anula: queda en la historia de cada orden.');
  return transaction(async (cx) => {
    const rp = await repartoBloqueado(cx, companyId, id);
    if (rp.estado !== 'APLICADO') {
      throw new ConflictError(rp.estado === 'ANULADO'
        ? 'Este reparto ya estaba anulado.'
        : 'Este reparto no se ha aplicado: no hay nada que anular. Si no sirve, se descarta.');
    }
    const ords = await transactionQuery<any>(cx,
      `SELECT o.id, o.folio, o.estado, SUM(l.horas) AS horas
         FROM reparto_lineas l JOIN ordenes_produccion o ON o.id = l.orden_id
        WHERE l.reparto_id = $1 AND l.horas > 0
        GROUP BY o.id`, [id]);
    /* Bloqueadas, por lo mismo que al aplicar: anular mientras se cierra
     * dejaria un costo cerrado con horas que ya no existen. */
    if (ords.rows.length > 0) {
      const lk = await transactionQuery<any>(cx,
        `SELECT id, estado FROM ordenes_produccion WHERE id = ANY($1::uuid[]) ORDER BY id FOR SHARE`,
        [ords.rows.map((o) => o.id)]);
      const estadoDe = new Map(lk.rows.map((o) => [o.id, o.estado]));
      for (const o of ords.rows) o.estado = estadoDe.get(o.id);
    }
    const cerrada = ords.rows.find((o) => o.estado === 'CERRADA');
    if (cerrada) {
      throw new ConflictError(`${cerrada.folio} ya está cerrada: su costo ya se fijó y este reparto ya no se anula.`);
    }
    await transactionQuery(cx, 'DELETE FROM reparto_dias_aplicados WHERE reparto_id = $1', [id]);
    await transactionQuery(cx,
      `UPDATE repartos_mano_obra
          SET estado = 'ANULADO', anulado_por = $3, anulado_at = NOW(), motivo_anula = $4
        WHERE id = $1 AND company_id = $2`, [id, companyId, userId || null, porque]);
    for (const o of ords.rows) {
      await transactionQuery(cx,
        `INSERT INTO orden_eventos (company_id, orden_id, estado_antes, estado_despues, detalle, created_by)
         VALUES ($1,$2,$3,$3,$4,$5)`,
        [companyId, o.id, o.estado,
         `Se le quitaron ${aTexto(aEntero(String(o.horas)), 2)} h de mano de obra: se anuló el reparto (${porque})`,
         userId || null]);
    }
    return { id, anulado: true };
  });
}

/** Tira una propuesta que no sirve. Lo aplicado no se tira: se anula. */
export async function descartarReparto(companyId: string, id: string) {
  const r = await query(
    `DELETE FROM repartos_mano_obra WHERE id = $1 AND company_id = $2 AND estado = 'PROPUESTO'`,
    [id, companyId]);
  if ((r.rowCount || 0) === 0) {
    throw new ConflictError('Sólo se descarta una propuesta. Un reparto aplicado se anula, con su motivo.');
  }
  return { id, descartado: true };
}

// ===========================================================================
// 3. LA CAPACIDAD DEL MES — garantia G3
// ===========================================================================

/**
 * Las horas maquina ESTANDAR de las ordenes que empezaron en el mes, por
 * maquina. Una orden cuenta en el mes de su primer consumo, completa: es una
 * aproximacion -una orden que cruza el fin de mes carga todo al primero- que
 * la fase 6 puede afinar al cerrar. Las canceladas no cuentan.
 */
export async function horasMaquinaDelMes(companyId: string, anio: number, mes: number) {
  const r = await query<any>(
    `SELECT o.id, o.folio, o.cantidad, o.unidad, o.version_id, op.recurso_id,
            SUM(op.minutos_maquina) AS minutos
       FROM ordenes_produccion o
       JOIN receta_operaciones op
         ON op.version_id = o.version_id AND op.recurso_id IS NOT NULL AND op.minutos_maquina > 0
      WHERE o.company_id = $1 AND o.deleted_at IS NULL AND o.estado <> 'CANCELADA'
        AND o.fecha_inicio >= make_date($2, $3, 1)
        AND o.fecha_inicio < (make_date($2, $3, 1) + INTERVAL '1 month')
      GROUP BY o.id, op.recurso_id
      ORDER BY o.folio`, [companyId, anio, mes]);

  const escalar = await escalador(companyId);
  const porMaquina = new Map<string, {
    horas: bigint; ordenes: Array<{ folio: string; horas: string; cantidad: string; unidad: string }>;
  }>();
  const avisos: string[] = [];
  for (const x of r.rows) {
    let escala: string;
    try {
      escala = await escalar(x.version_id, String(x.cantidad), x.unidad);
    } catch (e: any) {
      avisos.push(`${x.folio} no se cuenta: ${e.message}`);
      continue;
    }
    const h = horasEstandar(String(x.minutos), escala);
    const m = porMaquina.get(x.recurso_id) || { horas: CERO, ordenes: [] };
    m.horas += aEntero(h);
    m.ordenes.push({ folio: x.folio, horas: aTexto(aEntero(h), 4), cantidad: String(x.cantidad), unidad: x.unidad });
    porMaquina.set(x.recurso_id, m);
  }
  return { porMaquina, avisos };
}

export async function capacidadDelMes(companyId: string, anio: number, mes: number) {
  const fin = (await query<any>(
    `SELECT TO_CHAR((make_date($1, $2, 1) + INTERVAL '1 month - 1 day')::date, 'YYYY-MM-DD') AS fin`,
    [anio, mes])).rows[0].fin;

  const [rec, per, maq] = await Promise.all([
    query<any>(
      `SELECT r.id, r.codigo, r.nombre, r.tipo, r.horas_normales_mes, c.codigo AS centro_codigo,
              c.nombre AS centro, t.tarifa_id, t.costo_directo_hora, t.factor_prestaciones,
              t.depreciacion_hora, t.mantenimiento_hora, t.energia_hora, t.otros_hora,
              EXISTS (SELECT 1 FROM recurso_consumo_energia rce
                       WHERE rce.recurso_id = r.id AND rce.deleted_at IS NULL) AS tiene_consumo
         FROM recursos r
         JOIN centros_costo c ON c.id = r.centro_costo_id
         ${SQL_TARIFA_EN('r.id', '$2::date')}
        WHERE r.company_id = $1 AND r.deleted_at IS NULL AND r.activo
          AND r.tipo IN ('PERSONA','MAQUINA')
        ORDER BY r.tipo DESC, c.codigo, r.codigo`, [companyId, fin]),
    query<any>(
      `SELECT l.recurso_id,
              COALESCE(SUM(l.horas) FILTER (WHERE l.orden_id IS NOT NULL), 0) AS a_ordenes,
              COALESCE(SUM(l.horas) FILTER (WHERE l.orden_id IS NULL), 0) AS sin_orden
         FROM reparto_lineas l
         JOIN repartos_mano_obra rp ON rp.id = l.reparto_id AND rp.estado = 'APLICADO'
        WHERE l.company_id = $1
          AND l.fecha >= make_date($2, $3, 1)
          AND l.fecha < (make_date($2, $3, 1) + INTERVAL '1 month')
        GROUP BY l.recurso_id`, [companyId, anio, mes]),
    horasMaquinaDelMes(companyId, anio, mes),
  ]);

  const deGente = new Map(per.rows.map((p) => [p.recurso_id, p]));
  let absorbido = CERO;
  let noAbsorbido = CERO;
  const renglones = rec.rows.map((x) => {
    const reales = x.tipo === 'PERSONA'
      ? aTexto(aEntero(String(deGente.get(x.id)?.a_ordenes ?? '0')), 4)
      : aTexto(maq.porMaquina.get(x.id)?.horas ?? CERO, 4);
    const base = {
      recursoId: x.id, tipo: x.tipo, recurso: `${x.codigo} — ${x.nombre}`,
      centro: `${x.centro_codigo} — ${x.centro}`,
      horasNormales: x.horas_normales_mes == null ? null : String(x.horas_normales_mes),
      horasReales: reales,
      sinOrden: x.tipo === 'PERSONA'
        ? aTexto(aEntero(String(deGente.get(x.id)?.sin_orden ?? '0')), 4) : null,
      ordenes: x.tipo === 'MAQUINA' ? (maq.porMaquina.get(x.id)?.ordenes ?? []) : [],
    };
    const c = componentes(x);
    if (!x.horas_normales_mes || !c) {
      return {
        ...base, tarifaHora: null, absorbido: null, noAbsorbido: null, ocupacionPct: null,
        aviso: !x.horas_normales_mes
          ? 'Sin horas normales al mes no se puede medir qué parte se usó.'
          : `Sin tarifa vigente el ${aMx(fin)}: no se sabe cuánto costó la capacidad usada ni la ociosa.`,
      };
    }
    /* La misma tarifa con que se cobro en la orden: si la maquina tiene su
     * consumo declarado, la energia de la tarifa no cuenta (ver costoDeMaquinas).
     * Si no, lo ocioso costaria una luz que ninguna orden cobro. */
    const tarifa = x.tiene_consumo ? { ...c, energiaHora: '0' } : c;
    const a = absorcion(String(x.horas_normales_mes), reales, armarTarifa(tarifa).total);
    absorbido += aEntero(a.absorbido);
    noAbsorbido += aEntero(a.noAbsorbido);
    return { ...base, ...a, absorbido: dos(a.absorbido), noAbsorbido: dos(a.noAbsorbido) };
  });

  return {
    anio, mes, alDia: aMx(fin),
    renglones,
    absorbido: dos(aTexto(absorbido, 2)),
    noAbsorbido: dos(aTexto(noAbsorbido, 2)),
    avisos: [
      ...maq.avisos,
      'Las horas de máquina son las estándar de las órdenes que empezaron este mes; las de la gente, '
      + 'las de los repartos aplicados. Lo no absorbido va al resultado del periodo, no al producto.',
    ],
  };
}

/** Lo que las ordenes del mes estiman de una fuente, por maquina. Lo usa la
 *  conciliacion de energia en vez de las horas normales. */
export async function kwhDeOrdenesDelMes(
  companyId: string, fuenteId: string, anio: number, mes: number,
) {
  const [{ porMaquina, avisos }, rce] = await Promise.all([
    horasMaquinaDelMes(companyId, anio, mes),
    query<any>(
      `SELECT r.id, r.codigo, r.nombre, r.consumo_especifico_unidad, rce.consumo, rce.base
         FROM recursos r
         JOIN recurso_consumo_energia rce
           ON rce.recurso_id = r.id AND rce.fuente_id = $2 AND rce.deleted_at IS NULL
        WHERE r.company_id = $1 AND r.deleted_at IS NULL AND r.activo
        ORDER BY r.codigo`, [companyId, fuenteId]),
  ]);

  let total = CERO;
  const porRecurso: Array<{ recurso: string; kwh: string | null; base: string; aviso?: string }> = [];
  for (const x of rce.rows) {
    const nombre = `${x.codigo} — ${x.nombre}`;
    const m = porMaquina.get(x.id);
    if (x.base === 'HORA') {
      const horas = m?.horas ?? CERO;
      const kwh = mul(aEntero(String(x.consumo)), horas);
      total += kwh;
      porRecurso.push({
        recurso: nombre, kwh: aTexto(kwh, 6),
        base: `${x.consumo} kWh/h × ${aTexto(horas, 2)} h estándar de las órdenes del mes`,
      });
      continue;
    }
    const uEsp = x.consumo_especifico_unidad ? await leerUnidad(x.consumo_especifico_unidad) : null;
    let unidades = CERO;
    let aviso: string | undefined;
    for (const o of m?.ordenes ?? []) {
      const uo = await leerUnidad(o.unidad);
      try {
        if (!uEsp || !uo) throw new Error('sin unidad');
        const c = uo.codigo === uEsp.codigo ? o.cantidad
          : convertirMismaMagnitud(o.cantidad, uo, uEsp, 12).cantidad;
        unidades += aEntero(c);
      } catch {
        aviso = `${o.folio} va en ${o.unidad} y la máquina mide por ${uEsp?.codigo ?? 'una unidad que no dice'}: no se contó.`;
      }
    }
    const kwh = mul(aEntero(String(x.consumo)), unidades);
    total += kwh;
    porRecurso.push({
      recurso: nombre, kwh: aTexto(kwh, 6),
      base: `${x.consumo} kWh por ${uEsp?.codigo ?? 'unidad'} × ${aTexto(unidades, 2)} procesadas este mes`,
      ...(aviso ? { aviso } : {}),
    });
  }
  return { kwh: aTexto(total, 6), porRecurso, avisos };
}

