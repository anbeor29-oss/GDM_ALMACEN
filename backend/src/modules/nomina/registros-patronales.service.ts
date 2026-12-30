/**
 * Registros patronales de la empresa — cada uno con su clase y su prima de
 * riesgo de trabajo — y en cuál cotiza cada trabajador.
 *
 * LA REGLA CORTA
 *   · Con UN registro (lo normal), todo trabajador con patrón cotiza en él y
 *     toma su prima sin que nadie lo elija.
 *   · Con VARIOS, en el alta se elige; si no se elige, va al PRINCIPAL.
 *   · Los contratos sin relación de trabajo (09 asimilados, 10 jubilación, 99
 *     otro) no llevan registro: su CFDI no debe traerlo (NOM43).
 *
 * EL PRINCIPAL SE COPIA A `companies`
 * companies.registro_patronal y companies.prima_riesgo siguen existiendo y los
 * leen los encabezados de los reportes, la validación de Parámetros y lo que no
 * sabe de trabajadores. Aquí se mantienen iguales al principal, en la misma
 * transacción, para que nunca digan otra cosa.
 *
 * LA PRIMA ES DEL REGISTRO, NO DEL TRABAJADOR
 * El IMSS fija la prima por registro patronal (art. 74 LSS: la revisa cada año
 * con la siniestralidad de ESE registro). Por eso el trabajador no tiene una
 * prima propia que alguien pueda teclear distinta: tiene un registro, y la
 * prima sale de ahí.
 */
import { PoolClient } from 'pg';
import { query, transaction, transactionQuery } from '../../config/database';
import { ValidationError, NotFoundError, ConflictError } from '../../middleware/errorHandler';

/** Contratos sin relación de trabajo: no llevan registro patronal (NOM43). */
export const CONTRATOS_SIN_REGISTRO = ['09', '10', '99'];

export const conPatron = (tipoContrato: string | null | undefined): boolean =>
  !CONTRATOS_SIN_REGISTRO.includes(String(tipoContrato || '').trim());

/**
 * Prima media por clase (art. 73 LSS, texto vigente con reforma DOF 15/01/2026).
 * SÓLO aplica a la empresa que se inscribe por primera vez o cambia de
 * actividad; después la prima la determina la revisión anual (art. 74). Se
 * ofrece como sugerencia en pantalla, nunca se guarda sola.
 */
export const PRIMA_MEDIA_POR_CLASE: Record<string, number> = {
  '1': 0.54355,
  '2': 1.13065,
  '3': 2.5984,
  '4': 4.65325,
  '5': 7.58875,
};

export const ROMANO: Record<string, string> = { '1': 'I', '2': 'II', '3': 'III', '4': 'IV', '5': 'V' };

const RE_REGISTRO = /^[A-Z0-9]{11}$/;

export interface RegistroPatronal {
  id: string;
  registro: string;
  descripcion: string | null;
  clase_riesgo: string | null;
  prima_riesgo: number | null;
  es_principal: boolean;
  activo: boolean;
  trabajadores: number;
}

export interface DatosRegistro {
  registro?: string;
  descripcion?: string | null;
  clase_riesgo?: string | null;
  prima_riesgo?: number | string | null;
  activo?: boolean;
}

/* ───────────────────────── Validación (pura) ───────────────────────── */

export function normalizarRegistro(v: unknown): string {
  return String(v ?? '').toUpperCase().replace(/[\s-]/g, '').trim();
}

/** Lo capturado, ya validado. Sólo trae las llaves que vinieron. */
export function normalizarDatos(d: DatosRegistro, parcial: boolean): Record<string, any> {
  const r: Record<string, any> = {};

  if (d.registro !== undefined || !parcial) {
    const v = normalizarRegistro(d.registro);
    if (!RE_REGISTRO.test(v)) {
      throw new ValidationError(
        'El registro patronal son 11 posiciones (letras y números), como aparece ' +
        'en la tarjeta de identificación patronal del IMSS.'
      );
    }
    r.registro = v;
  }

  if (d.descripcion !== undefined) {
    const v = String(d.descripcion ?? '').trim();
    r.descripcion = v ? v.slice(0, 120) : null;
  }

  if (d.clase_riesgo !== undefined) {
    const v = String(d.clase_riesgo ?? '').trim();
    if (v && !ROMANO[v]) throw new ValidationError('La clase de riesgo va del 1 (clase I) al 5 (clase V).');
    r.clase_riesgo = v || null;
  }

  if (d.prima_riesgo !== undefined) {
    if (d.prima_riesgo === null || d.prima_riesgo === '') {
      r.prima_riesgo = null;
    } else {
      const n = Number(d.prima_riesgo);
      if (!Number.isFinite(n)) throw new ValidationError('La prima de riesgo debe ser un número');
      if (n < 0.5 || n > 15) {
        throw new ValidationError(
          `La prima de riesgo ${n} está fuera del rango legal (0.5 % a 15 %, art. 74 LSS). ` +
          'Se captura como porcentaje: 0.54355, no 0.0054355.'
        );
      }
      r.prima_riesgo = n;
    }
  }

  if (d.activo !== undefined) r.activo = !!d.activo;
  return r;
}

/**
 * En qué registro queda un trabajador. Pura: recibe los registros ACTIVOS de la
 * empresa.
 *   · contrato sin patrón → ninguno
 *   · si se eligió uno → ése, y tiene que ser de la empresa y estar activo
 *   · si no → el único que haya, o el principal
 */
export function elegirRegistro(
  registros: Array<{ id: string; es_principal: boolean }>,
  tipoContrato: string | null | undefined,
  elegido: string | null | undefined,
): string | null {
  if (!conPatron(tipoContrato)) return null;
  if (elegido) {
    if (!registros.some((r) => r.id === elegido)) {
      throw new ValidationError('Ese registro patronal no es de esta empresa o está dado de baja.');
    }
    return elegido;
  }
  if (registros.length === 1) return registros[0].id;
  return registros.find((r) => r.es_principal)?.id ?? null;
}

/* ───────────────────────── Consultas ───────────────────────── */

export async function listar(companyId: string): Promise<RegistroPatronal[]> {
  const r = await query<any>(
    `SELECT r.id, r.registro, r.descripcion, r.clase_riesgo, r.prima_riesgo, r.es_principal, r.activo,
            (SELECT COUNT(*) FROM nomina_empleados e
              WHERE e.registro_patronal_id = r.id AND e.deleted_at IS NULL AND e.activo)::int AS trabajadores
       FROM nomina_registros_patronales r
      WHERE r.company_id = $1
      ORDER BY r.es_principal DESC, r.activo DESC, r.registro`,
    [companyId]
  );
  return r.rows.map((x: any) => ({
    ...x,
    prima_riesgo: x.prima_riesgo === null ? null : Number(x.prima_riesgo),
  }));
}

async function activos(companyId: string, client?: PoolClient) {
  const sql =
    `SELECT id, es_principal FROM nomina_registros_patronales
      WHERE company_id = $1 AND activo ORDER BY es_principal DESC, registro`;
  const r = client
    ? await transactionQuery<any>(client, sql, [companyId])
    : await query<any>(sql, [companyId]);
  return r.rows as Array<{ id: string; es_principal: boolean }>;
}

/** El registro que le toca a un trabajador en su alta o al cambiarle el contrato. */
export async function resolverParaEmpleado(
  companyId: string, tipoContrato: string | null | undefined, elegido: string | null | undefined,
  client?: PoolClient,
): Promise<string | null> {
  return elegirRegistro(await activos(companyId, client), tipoContrato, elegido);
}

/**
 * El único registro patronal de un grupo de trabajadores, para los archivos del
 * IDSE y del SUA: el IMSS los recibe por registro, así que un archivo con
 * trabajadores de dos registros no se genera. El que no tiene registro propio
 * (expedientes de antes de esta versión) toma el principal.
 */
export async function registroUnicoDe(companyId: string, empleadoIds: string[], para: string): Promise<string> {
  const r = await query<any>(
    `SELECT COALESCE(rp.registro, c.registro_patronal) AS registro,
            TRIM(e.nombre || ' ' || e.apellido_pat) AS nombre
       FROM nomina_empleados e
       JOIN companies c ON c.id = e.company_id
       LEFT JOIN nomina_registros_patronales rp ON rp.id = e.registro_patronal_id
      WHERE e.company_id = $1 AND e.id::text = ANY($2::text[])`,
    [companyId, empleadoIds]
  );
  let registros = [...new Set(r.rows.map((x: any) => (x.registro || '').trim()).filter(Boolean))];
  if (registros.length === 0) {
    /* Nadie trae registro (o la lista vino vacía): el de la empresa, si hay. */
    const c = await query<any>('SELECT registro_patronal FROM companies WHERE id = $1', [companyId]);
    registros = [String(c.rows[0]?.registro_patronal || '').trim()].filter(Boolean);
  }
  if (registros.length === 0) {
    throw new ValidationError(
      'La empresa no tiene registro patronal ante el IMSS. Captúralo en ' +
      `Nómina → Parámetros antes de generar ${para}.`
    );
  }
  if (registros.length > 1) {
    const detalle = registros.map((rp) =>
      `${rp}: ${r.rows.filter((x: any) => x.registro === rp).map((x: any) => x.nombre).join(', ')}`
    ).join(' · ');
    throw new ValidationError(
      `Los trabajadores marcados cotizan en ${registros.length} registros patronales distintos ` +
      `(${detalle}). El IMSS recibe ${para} por registro: genera uno para cada registro.`
    );
  }
  return registros[0];
}

/* ───────────────────────── Escritura ───────────────────────── */

/** Copia el principal a companies; si ya no hay registros, lo deja como estaba. */
async function copiarPrincipalAEmpresa(client: PoolClient, companyId: string) {
  await transactionQuery(
    client,
    `UPDATE companies c
        SET registro_patronal = r.registro, prima_riesgo = r.prima_riesgo, updated_at = NOW()
       FROM nomina_registros_patronales r
      WHERE r.company_id = c.id AND r.es_principal AND c.id = $1`,
    [companyId]
  );
}

function duplicado(e: any): never {
  if (e?.code === '23505') {
    throw new ConflictError('Ese registro patronal ya está capturado en esta empresa.');
  }
  throw e;
}

export async function crear(companyId: string, datos: DatosRegistro) {
  const d = normalizarDatos(datos, false);
  return transaction(async (client) => {
    const hay = await transactionQuery<any>(
      client, 'SELECT COUNT(*)::int AS n FROM nomina_registros_patronales WHERE company_id = $1', [companyId]);
    /* El primero que se captura es el principal: no hay otro. */
    const principal = Number(hay.rows[0]?.n || 0) === 0;
    let id: string;
    try {
      const r = await transactionQuery<{ id: string }>(
        client,
        `INSERT INTO nomina_registros_patronales
           (company_id, registro, descripcion, clase_riesgo, prima_riesgo, es_principal)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [companyId, d.registro, d.descripcion ?? null, d.clase_riesgo ?? null, d.prima_riesgo ?? null, principal]
      );
      id = r.rows[0].id;
    } catch (e) { duplicado(e); }
    if (principal) {
      await copiarPrincipalAEmpresa(client, companyId);
      /* Con un solo registro, los trabajadores con patrón que no tenían ninguno
       * quedan en él: es el paso 1 (no hay nada que elegir). */
      await transactionQuery(
        client,
        `UPDATE nomina_empleados SET registro_patronal_id = $2, updated_at = NOW()
          WHERE company_id = $1 AND registro_patronal_id IS NULL AND deleted_at IS NULL
            AND COALESCE(tipo_contrato, '01') <> ALL($3::text[])`,
        [companyId, id!, CONTRATOS_SIN_REGISTRO]
      );
    }
    return id!;
  }).then(() => listar(companyId));
}

export async function actualizar(companyId: string, id: string, datos: DatosRegistro) {
  const d = normalizarDatos(datos, true);
  if (Object.keys(d).length === 0) throw new ValidationError('No hay nada que actualizar');
  await transaction(async (client) => {
    const actual = await transactionQuery<any>(
      client,
      'SELECT es_principal FROM nomina_registros_patronales WHERE id = $1 AND company_id = $2 FOR UPDATE',
      [id, companyId]
    );
    if (actual.rows.length === 0) throw new NotFoundError('Ese registro patronal no es de esta empresa');
    if (d.activo === false) {
      if (actual.rows[0].es_principal) {
        throw new ValidationError('El registro principal no se da de baja: primero haz principal a otro.');
      }
      const usados = await transactionQuery<any>(
        client,
        `SELECT COUNT(*)::int AS n FROM nomina_empleados
          WHERE registro_patronal_id = $1 AND deleted_at IS NULL AND activo`, [id]);
      if (Number(usados.rows[0]?.n) > 0) {
        throw new ValidationError(
          `Ese registro tiene ${usados.rows[0].n} trabajador(es) activo(s). Cámbialos a otro registro ` +
          'en su expediente antes de darlo de baja.'
        );
      }
    }
    const cols = Object.keys(d);
    try {
      await transactionQuery(
        client,
        `UPDATE nomina_registros_patronales
            SET ${cols.map((c, i) => `${c} = $${i + 3}`).join(', ')}, updated_at = NOW()
          WHERE id = $1 AND company_id = $2`,
        [id, companyId, ...cols.map((c) => d[c])]
      );
    } catch (e) { duplicado(e); }
    if (actual.rows[0].es_principal) await copiarPrincipalAEmpresa(client, companyId);
  });
  return listar(companyId);
}

export async function hacerPrincipal(companyId: string, id: string) {
  await transaction(async (client) => {
    const r = await transactionQuery<any>(
      client,
      'SELECT activo FROM nomina_registros_patronales WHERE id = $1 AND company_id = $2 FOR UPDATE',
      [id, companyId]
    );
    if (r.rows.length === 0) throw new NotFoundError('Ese registro patronal no es de esta empresa');
    if (!r.rows[0].activo) throw new ValidationError('Un registro dado de baja no puede ser el principal.');
    await transactionQuery(client,
      'UPDATE nomina_registros_patronales SET es_principal = FALSE, updated_at = NOW() WHERE company_id = $1 AND es_principal',
      [companyId]);
    await transactionQuery(client,
      'UPDATE nomina_registros_patronales SET es_principal = TRUE, updated_at = NOW() WHERE id = $1',
      [id]);
    await copiarPrincipalAEmpresa(client, companyId);
  });
  return listar(companyId);
}

/**
 * Parámetros todavía guarda el registro y la prima en `companies` (la API
 * vieja). Cuando lo hace, el principal se actualiza igual — o se crea si la
 * empresa no tenía ninguno —, para que las dos cosas no se separen.
 */
export async function sincronizarDesdeEmpresa(companyId: string) {
  const c = await query<any>(
    'SELECT registro_patronal, prima_riesgo FROM companies WHERE id = $1', [companyId]);
  const rp = normalizarRegistro(c.rows[0]?.registro_patronal);
  if (!RE_REGISTRO.test(rp)) return;
  const prima = c.rows[0]?.prima_riesgo === null ? null : Number(c.rows[0]?.prima_riesgo);
  const principal = await query<any>(
    'SELECT id FROM nomina_registros_patronales WHERE company_id = $1 AND es_principal', [companyId]);
  if (principal.rows.length === 0) {
    await crear(companyId, { registro: rp, prima_riesgo: prima });
  } else {
    await actualizar(companyId, principal.rows[0].id, { registro: rp, prima_riesgo: prima });
  }
}
