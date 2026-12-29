/**
 * DIÉSEL MARINO (LIF 2026/2027 art. 20-A fr. I, segundo párrafo; RMF 2026 regla 9.1.2).
 *
 * El MONTO sale de la cédula del diésel (destino MARINO = litros × cuota disminuida,
 * igual que la maquinaria). Aquí vive lo que la regla 9.1.2 pide de más:
 *  - el registro de embarcaciones con los datos del aviso (fr. II, incisos a) a e));
 *  - las millas náuticas recorridas por mes (fr. III, inciso b));
 *  - el informe trimestral por embarcación: litros del mes, millas del mes y los
 *    comprobantes de la compra (fr. III, incisos a) a c)).
 *
 * Papel de trabajo: NEXO no presenta el aviso ni el informe por buzón tributario.
 */
import { query } from '../../config/database';
import { NotFoundError, ValidationError } from '../../middleware/errorHandler';
import {
  aEntero, aTexto, faltantesEmbarcacion, millasPorLitro, plazoAvisoMarino, sumar, trimestreDe,
  estimulosPorRegimen, PlazoAviso,
} from './estimulo-diesel';
import { cedulaDiesel, RenglonDiesel } from './estimulo-diesel.service';

export interface Embarcacion {
  id: string; nombre: string; matricula: string; esloraM: string | null; tonelaje: string | null;
  capacidadCombustibleL: string | null; consumoMnPorLitro: string | null;
  fechaAdquisicion: string | null; fechaBaja: string | null; notas: string;
  faltantes: string[];
}

const UUID = /^[0-9a-fA-F-]{36}$/;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

function decimalOpcional(v: any, campo: string, max: number): string | null {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const s = String(v).trim().replace(/,/g, '');
  if (!/^\d+(\.\d+)?$/.test(s)) throw new ValidationError(`${campo}: escribe un número (sin signos).`);
  const n = Number(s);
  if (!(n > 0) || n > max) throw new ValidationError(`${campo}: debe ser mayor que cero.`);
  return s;
}
function fechaOpcional(v: any, campo: string): string | null {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const s = String(v).trim();
  if (!FECHA.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`))) throw new ValidationError(`${campo}: fecha inválida.`);
  return s;
}

const SELECT_EMB = `SELECT id, nombre, matricula, eslora_m::text AS eslora, tonelaje::text AS tonelaje,
       capacidad_combustible_l::text AS capacidad, consumo_mn_por_litro::text AS consumo,
       to_char(fecha_adquisicion,'YYYY-MM-DD') AS adq, to_char(fecha_baja,'YYYY-MM-DD') AS baja, COALESCE(notas,'') AS notas
  FROM fiscal_embarcaciones`;
const aEmbarcacion = (x: any): Embarcacion => {
  const e = {
    id: x.id, nombre: x.nombre, matricula: x.matricula, esloraM: x.eslora, tonelaje: x.tonelaje,
    capacidadCombustibleL: x.capacidad, consumoMnPorLitro: x.consumo,
    fechaAdquisicion: x.adq, fechaBaja: x.baja, notas: x.notas,
  };
  return { ...e, faltantes: faltantesEmbarcacion(e) };
};

export async function listarEmbarcaciones(companyId: string): Promise<Embarcacion[]> {
  const r = await query<any>(`${SELECT_EMB} WHERE company_id=$1 AND deleted_at IS NULL ORDER BY nombre`, [companyId]);
  return r.rows.map(aEmbarcacion);
}

function validarEmbarcacion(d: any) {
  const nombre = String(d?.nombre || '').trim();
  const matricula = String(d?.matricula || '').trim().toUpperCase();
  if (!nombre) throw new ValidationError('Escribe el nombre de la embarcación.');
  if (nombre.length > 120) throw new ValidationError('El nombre es demasiado largo (120 caracteres).');
  if (!matricula) throw new ValidationError('Escribe la matrícula de la embarcación.');
  if (matricula.length > 40) throw new ValidationError('La matrícula es demasiado larga (40 caracteres).');
  const adq = fechaOpcional(d?.fechaAdquisicion, 'Fecha de adquisición');
  const baja = fechaOpcional(d?.fechaBaja, 'Fecha de baja');
  if (adq && baja && baja < adq) throw new ValidationError('La baja no puede ser anterior a la adquisición.');
  return {
    nombre, matricula,
    eslora: decimalOpcional(d?.esloraM, 'Eslora', 1e5),
    tonelaje: decimalOpcional(d?.tonelaje, 'Tonelaje', 1e9),
    capacidad: decimalOpcional(d?.capacidadCombustibleL, 'Capacidad de combustible', 1e9),
    consumo: decimalOpcional(d?.consumoMnPorLitro, 'Consumo en millas náuticas por litro', 1e5),
    adq, baja, notas: String(d?.notas || '').trim().slice(0, 300) || null,
  };
}
const duplicada = (e: any) => {
  if (e?.code === '23505') throw new ValidationError('Ya hay una embarcación con esa matrícula.');
  throw e;
};

export async function crearEmbarcacion(companyId: string, userId: string | null, d: any): Promise<Embarcacion> {
  const v = validarEmbarcacion(d);
  const r = await query<any>(
    `INSERT INTO fiscal_embarcaciones (company_id, nombre, matricula, eslora_m, tonelaje, capacidad_combustible_l,
            consumo_mn_por_litro, fecha_adquisicion, fecha_baja, notas, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [companyId, v.nombre, v.matricula, v.eslora, v.tonelaje, v.capacidad, v.consumo, v.adq, v.baja, v.notas, userId]).catch(duplicada);
  const x = await query<any>(`${SELECT_EMB} WHERE id=$1`, [r.rows[0].id]);
  return aEmbarcacion(x.rows[0]);
}

export async function editarEmbarcacion(companyId: string, id: string, d: any): Promise<Embarcacion> {
  if (!UUID.test(id)) throw new ValidationError('Embarcación inválida.');
  const v = validarEmbarcacion(d);
  const r = await query<any>(
    `UPDATE fiscal_embarcaciones SET nombre=$3, matricula=$4, eslora_m=$5, tonelaje=$6, capacidad_combustible_l=$7,
            consumo_mn_por_litro=$8, fecha_adquisicion=$9, fecha_baja=$10, notas=$11, updated_at=NOW()
      WHERE company_id=$1 AND id=$2 AND deleted_at IS NULL RETURNING id`,
    [companyId, id, v.nombre, v.matricula, v.eslora, v.tonelaje, v.capacidad, v.consumo, v.adq, v.baja, v.notas]).catch(duplicada);
  if (!r.rows.length) throw new NotFoundError('Embarcación no encontrada.');
  const x = await query<any>(`${SELECT_EMB} WHERE id=$1`, [id]);
  return aEmbarcacion(x.rows[0]);
}

/** Se archiva (no se borra): el informe de un trimestre ya presentado la sigue nombrando. */
export async function archivarEmbarcacion(companyId: string, id: string) {
  if (!UUID.test(id)) throw new ValidationError('Embarcación inválida.');
  const r = await query(`UPDATE fiscal_embarcaciones SET deleted_at=NOW(), updated_at=NOW()
                          WHERE company_id=$1 AND id=$2 AND deleted_at IS NULL`, [companyId, id]);
  if (!r.rowCount) throw new NotFoundError('Embarcación no encontrada.');
  return { archivada: true };
}

/** Millas náuticas de un mes. Vacío = se borra el dato (no es lo mismo que cero millas). */
export async function guardarMillas(companyId: string, userId: string | null,
  d: { embarcacionId: string; anio: number; mes: number; millas: any }) {
  if (!UUID.test(String(d?.embarcacionId || ''))) throw new ValidationError('Embarcación inválida.');
  if (!Number.isInteger(d.anio) || d.anio < 2000 || d.anio > 2100) throw new ValidationError('Año inválido.');
  if (!Number.isInteger(d.mes) || d.mes < 1 || d.mes > 12) throw new ValidationError('Mes inválido.');
  const own = await query<any>(`SELECT 1 FROM fiscal_embarcaciones WHERE company_id=$1 AND id=$2 AND deleted_at IS NULL`,
    [companyId, d.embarcacionId]);
  if (!own.rows.length) throw new NotFoundError('Embarcación no encontrada.');
  if (d.millas === null || d.millas === undefined || String(d.millas).trim() === '') {
    await query(`DELETE FROM fiscal_embarcacion_millas WHERE company_id=$1 AND embarcacion_id=$2 AND anio=$3 AND mes=$4`,
      [companyId, d.embarcacionId, d.anio, d.mes]);
    return { borrado: true };
  }
  const s = String(d.millas).trim().replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new ValidationError('Millas: escribe un número con hasta 2 decimales.');
  await query(
    `INSERT INTO fiscal_embarcacion_millas (company_id, embarcacion_id, anio, mes, millas, updated_by, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,NOW())
     ON CONFLICT (embarcacion_id, anio, mes) DO UPDATE SET millas=EXCLUDED.millas, updated_by=EXCLUDED.updated_by, updated_at=NOW()`,
    [companyId, d.embarcacionId, d.anio, d.mes, s, userId]);
  return { guardado: true };
}

/* ── Cédula ─────────────────────────────────────────────────────────────── */

export interface MesEmbarcacion {
  mes: number; litros: string; millas: string | null; millasPorLitro: string | null;
  monto: string; comprobantes: number;
}
export interface EmbarcacionCedula extends Embarcacion {
  plazoAviso: PlazoAviso;
  meses: MesEmbarcacion[];
  litros: string; millas: string; monto: string;
}
export interface CedulaMarino {
  anio: number;
  empresa: { nombre: string; rfc: string; regimen: string };
  aplica: { aplica: boolean; razon: string };
  embarcaciones: EmbarcacionCedula[];
  /** Renglones MARINO (con y sin embarcación). */
  renglones: RenglonDiesel[];
  sinEmbarcacion: number;
  total: { litros: string; monto: string };
  avisos: string[];
}

const litrosSuma = (rs: RenglonDiesel[]) => {
  let t = 0n;
  for (const x of rs) { try { t += aEntero(x.litros); } catch { /* ya va en Revisar */ } }
  return aTexto(t, 3);
};

export async function cedulaMarino(companyId: string, anio: number, incluirPrueba = false): Promise<CedulaMarino> {
  const d = await cedulaDiesel(companyId, anio, incluirPrueba);
  const sub = estimulosPorRegimen(d.empresa.regimen, d.empresa.rfc).marino;
  const todas = await listarEmbarcaciones(companyId);
  const vigentes = todas.filter((e) =>
    (!e.fechaAdquisicion || e.fechaAdquisicion <= `${anio}-12-31`) && (!e.fechaBaja || e.fechaBaja >= `${anio}-01-01`));
  const millas = await query<any>(
    `SELECT embarcacion_id, mes, millas::text AS millas FROM fiscal_embarcacion_millas WHERE company_id=$1 AND anio=$2`,
    [companyId, anio]);
  const millasDe = new Map<string, string>(millas.rows.map((m: any) => [`${m.embarcacion_id}#${m.mes}`, m.millas]));

  // Litros del informe: todo lo cargado a la embarcación salvo lo que NO procede o se
  // excluyó (lo que está en «Revisar» sí se consumió y sí va al informe).
  const marinos = d.renglones.filter((r) => r.destino === 'MARINO');
  const embarcaciones: EmbarcacionCedula[] = vigentes.map((e) => {
    const suyos = marinos.filter((r) => r.embarcacionId === e.id && r.estado !== 'NO_PROCEDE' && r.estado !== 'EXCLUIDO');
    const meses: MesEmbarcacion[] = [];
    for (let m = 1; m <= 12; m++) {
      const rs = suyos.filter((r) => r.mes === m);
      const litros = litrosSuma(rs);
      const mi = millasDe.get(`${e.id}#${m}`) ?? null;
      meses.push({
        mes: m, litros, millas: mi, millasPorLitro: millasPorLitro(mi, rs.length ? litros : null),
        monto: sumar(rs.filter((r) => r.estado === 'PROCEDE').map((r) => r.monto)), comprobantes: rs.length,
      });
    }
    const totMillas = sumar(meses.map((m) => m.millas || '0'));
    return {
      ...e, plazoAviso: plazoAvisoMarino(anio, e.fechaAdquisicion), meses,
      litros: litrosSuma(suyos), millas: totMillas, monto: sumar(meses.map((m) => m.monto)),
    };
  });
  const sinEmbarcacion = marinos.filter((r) => !r.embarcacionId).length;

  const avisos: string[] = [];
  if (!sub.aplica) avisos.push(`No aplica: ${sub.razon}`);
  if (anio !== 2026) avisos.push(`La RMF ${anio} aún no estaba publicada al 29/12/2026: los requisitos y el plazo del 31 de marzo se tomaron de la regla 9.1.2 de la RMF 2026. Cotejar cuando salga.`);
  avisos.push('Requisito previo: opinión de cumplimiento POSITIVA (CFF art. 32-D, quinto párrafo; regla 9.1.2-I). Revísala en el Panel fiscal.');
  if (!vigentes.length) avisos.push('No hay embarcaciones registradas para este ejercicio: el aviso de la fr. II no se puede armar.');
  for (const e of embarcaciones) {
    if (e.faltantes.length) avisos.push(`${e.nombre} (${e.matricula}): al aviso le falta ${e.faltantes.join(', ')}.`);
    if (e.plazoAviso.fecha !== `${anio}-03-31`) avisos.push(`${e.nombre}: adquirida en el ejercicio, su aviso vence el ${e.plazoAviso.fecha.split('-').reverse().join('/')}.`);
    const sinMillas = e.meses.filter((m) => m.comprobantes > 0 && m.millas === null).map((m) => m.mes);
    if (sinMillas.length) avisos.push(`${e.nombre}: hay diésel sin millas capturadas en ${sinMillas.length === 1 ? 'el mes' : 'los meses'} ${sinMillas.join(', ')} (el informe trimestral las pide).`);
  }
  if (sinEmbarcacion) avisos.push(`${sinEmbarcacion} renglón(es) de diésel marino sin embarcación: quedan en «Revisar» y fuera del informe trimestral.`);
  avisos.push('El informe es trimestral (regla 9.1.2-III) y la regla no fija el día de presentación: confírmalo con tu contador. Los litros salen de las compras cargadas a cada embarcación.');

  return {
    anio, empresa: d.empresa, aplica: sub, embarcaciones, renglones: marinos, sinEmbarcacion,
    total: { litros: litrosSuma(marinos.filter((r) => r.estado !== 'NO_PROCEDE' && r.estado !== 'EXCLUIDO')),
      monto: sumar(marinos.filter((r) => r.estado === 'PROCEDE').map((r) => r.monto)) },
    avisos,
  };
}

/** Renglones de un trimestre de una embarcación (los comprobantes del inciso c)). */
export function comprobantesTrimestre(c: CedulaMarino, embarcacionId: string, t: number): RenglonDiesel[] {
  return c.renglones.filter((r) => r.embarcacionId === embarcacionId && trimestreDe(r.mes) === t
    && r.estado !== 'NO_PROCEDE' && r.estado !== 'EXCLUIDO');
}
