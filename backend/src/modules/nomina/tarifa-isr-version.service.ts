/**
 * tarifa-isr-version — QUIÉN, CUÁNDO Y CON QUÉ FUNDAMENTO cambia la tarifa del ISR.
 *
 * La tarifa del Art. 96 sólo puede cambiar por cuatro motivos, y cada cambio deja
 * una versión (ejercicio, versión, origen, fecha de publicación, fundamento, INPC y
 * quién la autoriza) y su historial renglón por renglón (lo escribe el trigger
 * `nomina_tarifa_isr_guardia`, que además rechaza cualquier cambio sin motivo):
 *
 *  - PUBLICACION_OFICIAL: el Anexo 8 de la RMF del año (fecha del DOF obligatoria).
 *  - SIN_ACTUALIZAR_ART152: se conservan las del año anterior; las cifras tienen
 *    que ser IDÉNTICAS a las de ese año, y el art. 152 no debe mandar actualizar.
 *  - ACTUALIZACION_INFLACION: sólo si el INPC guardado demuestra que la inflación
 *    acumulada desde el último mes usado EXCEDIÓ del 10 % (LISR art. 152, último
 *    párrafo). Sin esa prueba, no pasa.
 *  - CORRECCION_CAPTURA: error de dedo contra la fuente (fundamento obligatorio).
 *
 * El subsidio, la UMA y el salario mínimo NO pasan por aquí: tienen sus propias
 * tablas y vigencias, y guardarlos no toca la tarifa.
 */
import { PoolClient } from 'pg';
import { query, transactionQuery } from '../../config/database';
import { ValidationError } from '../../middleware/errorHandler';
import { evaluarArt152, MesInpc, ResultadoArt152, ULTIMA_ACTUALIZACION, FUNDAMENTO_152 } from './art152';

export type OrigenTarifa = 'PUBLICACION_OFICIAL' | 'SIN_ACTUALIZAR_ART152' | 'ACTUALIZACION_INFLACION' | 'CORRECCION_CAPTURA';
export const ORIGENES: OrigenTarifa[] = ['PUBLICACION_OFICIAL', 'SIN_ACTUALIZAR_ART152', 'ACTUALIZACION_INFLACION', 'CORRECCION_CAPTURA'];

export interface RenglonTarifaIn { limite_inferior: any; limite_superior: any; cuota_fija: any; porcentaje: any }
export interface CambioTarifa { origen?: string; fundamento?: string; fechaPublicacion?: string }

const cent = (v: any) => (v === null || v === undefined || v === '' ? null : Math.round(Number(v) * 100));
const diezmil = (v: any) => Math.round(Number(v) * 10000);

/** ¿Dos tarifas son la misma al centavo (y el porcentaje a 4 decimales)? */
export function mismaTarifa(a: RenglonTarifaIn[], b: RenglonTarifaIn[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((x, i) => cent(x.limite_inferior) === cent(b[i].limite_inferior)
    && cent(x.limite_superior) === cent(b[i].limite_superior)
    && cent(x.cuota_fija) === cent(b[i].cuota_fija)
    && diezmil(x.porcentaje) === diezmil(b[i].porcentaje));
}

/**
 * Valida el motivo de un cambio de tarifa. PURA: recibe la tarifa del año anterior y
 * la evaluación del art. 152 ya hechas, para poder probarla con números a mano.
 */
export function validarCambio(
  anio: number, nueva: RenglonTarifaIn[], cambio: CambioTarifa | undefined,
  anterior: RenglonTarifaIn[], art152: ResultadoArt152,
): { origen: OrigenTarifa; fundamento: string; fechaPublicacion: string | null } {
  const origen = String(cambio?.origen || '') as OrigenTarifa;
  if (!ORIGENES.includes(origen)) {
    throw new ValidationError(
      `La tarifa del ISR de ${anio} no se cambia sin decir por qué: publicación oficial (Anexo 8 de la RMF), ` +
      'se conservan las del año anterior (art. 152), actualización por inflación (art. 152) o corrección de captura.');
  }
  const fundamento = String(cambio?.fundamento || '').trim();
  const fecha = String(cambio?.fechaPublicacion || '').trim();
  switch (origen) {
    case 'PUBLICACION_OFICIAL':
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new ValidationError('Publicación oficial: falta la fecha del DOF.');
      if (fundamento.length < 10) throw new ValidationError('Publicación oficial: escribe la fuente (p. ej. «Anexo 8 de la RMF 2028, DOF dd/mm/aaaa»).');
      return { origen, fundamento, fechaPublicacion: fecha };
    case 'SIN_ACTUALIZAR_ART152':
      if (!anterior.length) throw new ValidationError(`No hay tarifa de ${anio - 1} que conservar.`);
      if (!mismaTarifa(nueva, anterior)) {
        throw new ValidationError(`«Se conservan las del año anterior» exige cifras idénticas a las de ${anio - 1}: no se suben límites, cuotas ni porcentajes.`);
      }
      if (art152.procede) throw new ValidationError(`No se pueden conservar: ${art152.explicacion}`);
      return { origen, fundamento: fundamento || `${FUNDAMENTO_152} ${art152.explicacion}`, fechaPublicacion: null };
    case 'ACTUALIZACION_INFLACION':
      if (!art152.procede) {
        throw new ValidationError(`No procede actualizar la tarifa por inflación (LISR art. 152, último párrafo): ${art152.explicacion}`);
      }
      return { origen, fundamento: fundamento || `${FUNDAMENTO_152} ${art152.explicacion}`, fechaPublicacion: fecha || null };
    case 'CORRECCION_CAPTURA':
    default:
      if (fundamento.length < 10) throw new ValidationError('Corrección de captura: di contra qué fuente se corrige.');
      return { origen: 'CORRECCION_CAPTURA', fundamento, fechaPublicacion: fecha || null };
  }
}

/** Base del 10 %: el INPC del último mes usado en la última actualización ANTERIOR a `anio`. */
export async function baseInpc(anio: number): Promise<MesInpc> {
  const r = await query<any>(
    `SELECT inpc_ref_anio AS anio, inpc_ref_mes AS mes, inpc_ref::text AS valor
       FROM nomina_tarifa_isr_version
      WHERE anio < $1 AND origen IN ('PUBLICACION_OFICIAL','ACTUALIZACION_INFLACION')
        AND factor IS NOT NULL AND inpc_ref IS NOT NULL
      ORDER BY anio DESC, version DESC LIMIT 1`, [anio]).catch(() => ({ rows: [] as any[] }));
  const x = r.rows[0];
  return x ? { anio: Number(x.anio), mes: Number(x.mes), valor: String(Number(x.valor)) } : ULTIMA_ACTUALIZACION.inpcBase;
}

export async function serieInpc(): Promise<MesInpc[]> {
  const r = await query<any>(`SELECT anio, mes, valor::text AS valor FROM fiscal_inpc ORDER BY anio, mes`);
  return r.rows.map((x: any) => ({ anio: Number(x.anio), mes: Number(x.mes), valor: String(Number(x.valor)) }));
}

export async function evaluar(anio: number): Promise<ResultadoArt152> {
  return evaluarArt152(anio, await serieInpc(), await baseInpc(anio));
}

/**
 * Reemplaza la tarifa MENSUAL de `anio` dentro de la transacción de guardar(),
 * dejando versión e historial. Sólo se llama si la tarifa nueva es DISTINTA.
 */
export async function reemplazarTarifaMensual(
  client: PoolClient, anio: number, nueva: RenglonTarifaIn[], cambio: CambioTarifa | undefined, userId?: string,
) {
  const ant = await transactionQuery(client,
    `SELECT limite_inferior, limite_superior, cuota_fija, porcentaje FROM nomina_tarifa_isr
      WHERE anio = $1 AND periodicidad = 'MENSUAL' ORDER BY renglon`, [anio - 1]);
  const art152 = await evaluar(anio);
  const v = validarCambio(anio, nueva, cambio, ant.rows, art152);
  const ver = await transactionQuery(client,
    `INSERT INTO nomina_tarifa_isr_version (anio, version, origen, anio_base, fecha_publicacion, fundamento,
            inpc_base_anio, inpc_base_mes, inpc_base, inpc_ref_anio, inpc_ref_mes, inpc_ref, inflacion_acumulada, factor,
            autorizado_por, autorizado_nombre)
     SELECT $1, COALESCE((SELECT max(version) FROM nomina_tarifa_isr_version WHERE anio = $1), 0) + 1,
            $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
            (SELECT NULLIF(TRIM(COALESCE(first_name,'') || ' ' || COALESCE(last_name,'')), '') FROM users WHERE id = $14)
     RETURNING id`,
    [anio, v.origen, v.origen === 'SIN_ACTUALIZAR_ART152' ? anio - 1 : anio, v.fechaPublicacion, v.fundamento,
      art152.base.anio, art152.base.mes, art152.base.valor,
      v.origen === 'ACTUALIZACION_INFLACION' ? anio - 1 : art152.ultimo?.anio ?? null,
      v.origen === 'ACTUALIZACION_INFLACION' ? 11 : art152.ultimo?.mes ?? null,
      v.origen === 'ACTUALIZACION_INFLACION' ? null : art152.ultimo?.valor ?? null,
      art152.inflacionUltimo, v.origen === 'ACTUALIZACION_INFLACION' ? art152.factor : null, userId || null]);
  if (v.origen === 'ACTUALIZACION_INFLACION') {
    // La referencia de la actualización es noviembre del año anterior (el mes del factor).
    await transactionQuery(client,
      `UPDATE nomina_tarifa_isr_version v SET inpc_ref = i.valor
         FROM fiscal_inpc i WHERE v.id = $1 AND i.anio = $2 AND i.mes = 11`, [ver.rows[0].id, anio - 1]);
  }
  await transactionQuery(client, `SELECT set_config('nexo.tarifa_isr_motivo', $1, true),
                                         set_config('nexo.usuario', $2, true),
                                         set_config('nexo.tarifa_isr_version', $3, true)`,
    [`${v.origen}: ${v.fundamento}`.slice(0, 1000), userId || '', ver.rows[0].id]);
  await transactionQuery(client, `DELETE FROM nomina_tarifa_isr WHERE anio = $1 AND periodicidad = 'MENSUAL'`, [anio]);
  let n = 0;
  for (const t of nueva) {
    n++;
    await transactionQuery(client,
      `INSERT INTO nomina_tarifa_isr (anio, periodicidad, renglon, limite_inferior, limite_superior, cuota_fija, porcentaje, presunta, fuente)
       VALUES ($1,'MENSUAL',$2,$3,$4,$5,$6,false,$7)`,
      [anio, n, Number(t.limite_inferior), t.limite_superior === null ? null : Number(t.limite_superior),
        Number(t.cuota_fija), Number(t.porcentaje), v.fundamento]);
  }
  return { version: ver.rows[0].id, origen: v.origen };
}

/** Lo que la pantalla enseña: versión vigente, cambios y la cuenta del art. 152. */
export async function infoTarifa(anio: number) {
  try {
    const ver = await query<any>(
      `SELECT version, origen, anio_base, to_char(fecha_publicacion,'YYYY-MM-DD') AS fecha_publicacion, fundamento,
              inflacion_acumulada::text AS inflacion, factor::text AS factor, autorizado_nombre,
              to_char(created_at AT TIME ZONE 'America/Mexico_City','YYYY-MM-DD HH24:MI') AS registrada
         FROM nomina_tarifa_isr_version WHERE anio = $1 ORDER BY version DESC`, [anio]);
    const hist = await query<any>(
      `SELECT to_char(created_at AT TIME ZONE 'America/Mexico_City','YYYY-MM-DD HH24:MI') AS cuando, motivo,
              count(*)::int AS renglones, string_agg(DISTINCT accion, ',') AS acciones
         FROM nomina_tarifa_isr_historial WHERE anio = $1
        GROUP BY 1, 2 ORDER BY 1 DESC LIMIT 20`, [anio]);
    return { versiones: ver.rows, historial: hist.rows, art152: await evaluar(anio) };
  } catch {
    return null;   // migración pendiente: la pantalla sigue funcionando sin el bloque
  }
}
