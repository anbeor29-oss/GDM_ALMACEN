/**
 * Plantillas de cuentas — la configuración de un módulo que «se queda para todos».
 *
 * Se GUARDA desde una empresa (la demo de Producción) y se APLICA en otra con
 * confirmación. Viaja por NOMBRE y agrupador SAT, nunca por número de cuenta:
 * cada empresa tiene su máscara y su catálogo. Ver la migración 2027-01-01h.
 *
 *   guardarPlantilla   toma las cuentas asignadas a los papeles de la clave.
 *   propuestaPlantilla qué haría NEXO en esta empresa, renglón por renglón.
 *   aplicarPlantilla   hace lo que el usuario confirmó (usar / crear y asignar).
 */
import { query } from '../../config/database';
import { NotFoundError, ValidationError } from '../../middleware/errorHandler';
import { ROLES as ROLES_PRODUCCION } from '../produccion/contabilidad';
import { crearCuenta } from './catalogo.service';
import { setCuentaFija } from './polizas.service';
import { normalizar } from './mapeador-sat.service';

/** Las claves que existen y sus papeles, en orden. */
export const CLAVES: Record<string, { nombre: string; roles: ReadonlyArray<{ rol: string; nombre: string }> }> = {
  PRODUCCION: { nombre: 'Cuentas de Producción (11 papeles)', roles: ROLES_PRODUCCION },
};

function clave(c: string) {
  const k = String(c || '').toUpperCase();
  if (!CLAVES[k]) throw new ValidationError(`No hay plantilla «${c}».`);
  return k;
}

/* ─────────────────────────── GUARDAR ─────────────────────────── */

export async function guardarPlantilla(companyId: string, claveP: string, userId?: string | null) {
  const k = clave(claveP);
  const roles = CLAVES[k].roles;
  const r = await query<any>(
    `SELECT f.agrupador AS rol, a.nombre, a.tipo, a.naturaleza, a.codigo_agrupador, a.created_at,
            p.nombre AS padre_nombre, p.codigo_agrupador AS padre_agrupador,
            EXISTS (SELECT 1 FROM sat_codigos_agrupadores s WHERE s.codigo = a.codigo AND s.nombre = a.nombre) AS del_sat
       FROM accounting_cuentas_fijas f
       JOIN accounting_accounts a ON a.id = f.account_id AND a.company_id = f.company_id
       LEFT JOIN accounting_accounts p ON p.id = a.parent_id
      WHERE f.company_id = $1 AND f.agrupador = ANY($2)`,
    [companyId, roles.map((x) => x.rol)]);
  if (!r.rows.length) throw new ValidationError('Esta empresa no tiene asignada ninguna de esas cuentas: no hay nada que guardar.');
  const emp = (await query<any>(`SELECT rfc FROM companies WHERE id = $1`, [companyId])).rows[0];
  const p = (await query<any>(
    `INSERT INTO plantillas_cuentas (clave, nombre, origen_rfc, guardada_por, guardada_at)
     VALUES ($1,$2,$3,$4,NOW())
     ON CONFLICT (clave) DO UPDATE SET nombre=EXCLUDED.nombre, origen_rfc=EXCLUDED.origen_rfc,
       guardada_por=EXCLUDED.guardada_por, guardada_at=NOW()
     RETURNING id`, [k, CLAVES[k].nombre, emp?.rfc || null, userId || null])).rows[0];
  await query(`DELETE FROM plantillas_cuentas_renglones WHERE plantilla_id = $1`, [p.id]);
  const porRol = new Map(r.rows.map((x: any) => [x.rol, x]));
  let n = 0;
  for (const [i, rol] of roles.entries()) {
    const x: any = porRol.get(rol.rol);
    if (!x) continue;
    await query(
      `INSERT INTO plantillas_cuentas_renglones
         (plantilla_id, rol, orden, nombre_cuenta, tipo, naturaleza, agrupador, padre_nombre, padre_agrupador, era_subcuenta_nueva)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [p.id, rol.rol, i, x.nombre, x.tipo, x.naturaleza, x.codigo_agrupador, x.padre_nombre, x.padre_agrupador, !x.del_sat]);
    n++;
  }
  return { clave: k, renglones: n, faltan: roles.filter((x) => !porRol.has(x.rol)).map((x) => x.nombre) };
}

export async function obtenerPlantilla(claveP: string) {
  const k = clave(claveP);
  const p = (await query<any>(
    `SELECT p.id, p.clave, p.nombre, p.origen_rfc, TO_CHAR(p.guardada_at,'YYYY-MM-DD') AS guardada,
            TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')) AS por
       FROM plantillas_cuentas p LEFT JOIN users u ON u.id = p.guardada_por WHERE p.clave = $1`, [k])).rows[0];
  if (!p) return null;
  const renglones = (await query<any>(
    `SELECT rol, nombre_cuenta, tipo, naturaleza, agrupador, padre_nombre, padre_agrupador, era_subcuenta_nueva
       FROM plantillas_cuentas_renglones WHERE plantilla_id = $1 ORDER BY orden`, [p.id])).rows;
  return { ...p, renglones };
}

/* ─────────────────────────── PROPONER ─────────────────────────── */

export type Estado = 'ASIGNADA' | 'EXISTE' | 'CREAR' | 'ELEGIR';
export interface CuentaLigera { id: string; codigo: string; nombre: string; codigo_agrupador: string | null; permite_movimientos: boolean; activa: boolean; parent_id: string | null }
export interface RenglonPlantilla { rol: string; nombre_cuenta: string; agrupador: string | null; padre_nombre: string | null; padre_agrupador: string | null }

/**
 * La decisión de un renglón, pura (sin base): con el catálogo de la empresa y
 * lo que ya tiene asignado. Orden de preferencia:
 *   1. ya asignada → no se toca;
 *   2. una cuenta de movimiento con el MISMO nombre (sin acentos ni mayúsculas) → usarla;
 *   3. el padre: por agrupador SAT del padre de la plantilla; si hay varios o ninguno,
 *      por nombre del padre → crear la subcuenta ahí;
 *   4. nada → que el usuario elija.
 */
export function decidir(r: RenglonPlantilla, cuentas: CuentaLigera[], asignada: CuentaLigera | null) {
  if (asignada) return { estado: 'ASIGNADA' as Estado, cuenta: asignada };
  const vivas = cuentas.filter((c) => c.activa);
  const mismoNombre = vivas.filter((c) => c.permite_movimientos && normalizar(c.nombre) === normalizar(r.nombre_cuenta));
  if (mismoNombre.length === 1) return { estado: 'EXISTE' as Estado, cuenta: mismoNombre[0] };
  let padres = r.padre_agrupador ? vivas.filter((c) => c.codigo_agrupador === r.padre_agrupador) : [];
  if (padres.length !== 1 && r.padre_nombre) {
    const porNombre = vivas.filter((c) => normalizar(c.nombre) === normalizar(r.padre_nombre!));
    if (porNombre.length === 1) padres = porNombre;
    else if (padres.length > 1) padres = padres.filter((c) => porNombre.some((p) => p.id === c.id));
  }
  if (padres.length === 1) {
    return { estado: 'CREAR' as Estado, padre: padres[0], nombre: r.nombre_cuenta, agrupador: r.agrupador || padres[0].codigo_agrupador || null };
  }
  return { estado: 'ELEGIR' as Estado, varias: mismoNombre.length > 1 };
}

export async function propuestaPlantilla(companyId: string, claveP: string) {
  const pl = await obtenerPlantilla(claveP);
  if (!pl) throw new NotFoundError('Todavía no hay plantilla guardada para estas cuentas.');
  const cuentas = (await query<CuentaLigera>(
    `SELECT id, codigo, nombre, codigo_agrupador, permite_movimientos, activa, parent_id
       FROM accounting_accounts WHERE company_id = $1`, [companyId])).rows;
  const fijas = (await query<any>(
    `SELECT agrupador AS rol, account_id FROM accounting_cuentas_fijas WHERE company_id = $1 AND agrupador = ANY($2)`,
    [companyId, pl.renglones.map((r: any) => r.rol)])).rows;
  const porId = new Map(cuentas.map((c) => [c.id, c]));
  const nombres = new Map(CLAVES[pl.clave].roles.map((x) => [x.rol, x.nombre]));
  return {
    plantilla: { clave: pl.clave, nombre: pl.nombre, guardada: pl.guardada, por: pl.por, origenRfc: pl.origen_rfc },
    renglones: pl.renglones.map((r: any) => {
      const asig = fijas.find((f: any) => f.rol === r.rol);
      const d: any = decidir(r, cuentas, asig ? porId.get(asig.account_id) || null : null);
      return {
        rol: r.rol, papel: nombres.get(r.rol) || r.rol, plantilla: r, estado: d.estado,
        cuenta: d.cuenta ? { id: d.cuenta.id, codigo: d.cuenta.codigo, nombre: d.cuenta.nombre } : null,
        padre: d.padre ? { id: d.padre.id, codigo: d.padre.codigo, nombre: d.padre.nombre } : null,
        nombre: d.nombre ?? r.nombre_cuenta, agrupador: d.agrupador ?? r.agrupador ?? null,
      };
    }),
  };
}

/* ─────────────────────────── APLICAR ─────────────────────────── */

export interface Decision {
  rol: string;
  accion: 'USAR' | 'CREAR' | 'OMITIR';
  accountId?: string;
  parentId?: string;
  nombre?: string;
  codigoAgrupador?: string | null;
}

export async function aplicarPlantilla(companyId: string, claveP: string, decisiones: Decision[]) {
  const k = clave(claveP);
  const validos = new Set(CLAVES[k].roles.map((x) => x.rol));
  if (!Array.isArray(decisiones) || !decisiones.length) throw new ValidationError('No hay nada que aplicar.');
  for (const d of decisiones) {
    if (!validos.has(d.rol)) throw new ValidationError(`«${d.rol}» no es un papel de esta plantilla.`);
    if (d.accion === 'USAR' && !d.accountId) throw new ValidationError(`Elige la cuenta para ${d.rol}.`);
    if (d.accion === 'CREAR' && (!d.parentId || !String(d.nombre || '').trim())) {
      throw new ValidationError(`Para crear la cuenta de ${d.rol} hace falta de qué cuenta cuelga y su nombre.`);
    }
  }
  /* Los padres y las cuentas a usar tienen que ser de ESTA empresa antes de tocar nada. */
  const ids = decisiones.flatMap((d) => [d.accountId, d.parentId]).filter(Boolean) as string[];
  if (ids.length) {
    const r = await query<any>(`SELECT id FROM accounting_accounts WHERE company_id = $1 AND id = ANY($2)`, [companyId, ids]);
    const deAqui = new Set(r.rows.map((x: any) => x.id));
    const ajena = ids.find((i) => !deAqui.has(i));
    if (ajena) throw new ValidationError('Una de las cuentas elegidas no es de esta empresa.');
  }
  const resultado: Array<{ rol: string; ok: boolean; codigo?: string; nombre?: string; error?: string }> = [];
  for (const d of decisiones) {
    if (d.accion === 'OMITIR') continue;
    try {
      let accountId = d.accountId!;
      let cuenta: any;
      if (d.accion === 'CREAR') {
        cuenta = await crearCuenta(companyId, {
          codigo: '', nombre: String(d.nombre).trim(), parentId: d.parentId, codigoAgrupador: d.codigoAgrupador || null,
        } as any);
        accountId = cuenta.id;
      } else {
        cuenta = (await query<any>(`SELECT codigo, nombre FROM accounting_accounts WHERE id = $1`, [accountId])).rows[0];
      }
      await setCuentaFija(companyId, d.rol, accountId);
      resultado.push({ rol: d.rol, ok: true, codigo: cuenta?.codigo, nombre: cuenta?.nombre });
    } catch (e: any) {
      resultado.push({ rol: d.rol, ok: false, error: e?.message || String(e) });
    }
  }
  return { aplicados: resultado.filter((x) => x.ok).length, errores: resultado.filter((x) => !x.ok), resultado };
}
