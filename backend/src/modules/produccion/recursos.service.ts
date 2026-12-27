/**
 * Centros de costo, recursos, tarifas y energia — la parte que habla con la base.
 *
 *  La aritmetica vive en energia.ts y no toca la base. Aqui solo se lee, se
 *  escribe y se arma lo que la pantalla necesita.
 *
 *  Reglas que se sostienen desde aqui:
 *   · Todo filtrado por company_id, siempre.
 *   · Una tarifa nueva CIERRA la anterior en vez de pisarla: la hora con la que
 *     se costeo un lote de marzo tiene que seguir ahi en noviembre.
 *   · La capacidad NORMAL manda sobre la real. Dividir entre lo que la maquina
 *     trabajo mete el costo de estar parada dentro del producto (G3).
 *   · La diferencia entre lo estimado y la factura se ENSENA; repartirla es una
 *     decision de una persona, con nombre y fecha (G12).
 */

import { query, transaction } from '../../config/database';
import { enMexico, HOY_MX } from '../../utils/fecha-mx';
import { ValidationError, NotFoundError, ConflictError } from '../../middleware/errorHandler';
import { exigirCantidad, numeroOpcional } from './captura';
import {
  kwhPorUnidadCompra, costoPorKwh, compararFuentes, estimarConsumo,
  repartirFactura, prorratearPorDias, conciliar, armarTarifa,
  depreciacionPorHora, absorcion, costoPorPiezaHerramienta,
  ComparacionFuente, Conciliacion, TarifaCalculada, Absorcion,
  MetodoEnergia,
} from './energia';
import { kwhDeOrdenesDelMes } from './conversion.service';

const TIPOS_CENTRO = ['PRODUCTIVO', 'SERVICIO', 'GASTO'] as const;
const TIPOS_RECURSO = ['MAQUINA', 'PERSONA', 'HERRAMIENTA'] as const;
const TIPOS_FUENTE = ['ELECTRICA', 'COMBUSTIBLE', 'GENERADA', 'AGUA'] as const;
const METODOS = ['NINGUNO', 'ESPECIFICO', 'PLACA'] as const;

// ===========================================================================
// CENTROS DE COSTO
// ===========================================================================

export async function centrosDe(companyId: string) {
  const r = await query<any>(
    `SELECT c.id, c.codigo, c.nombre, c.tipo, c.activo, c.notas,
            c.padre_id, p.nombre AS padre_nombre,
            (SELECT COUNT(*) FROM recursos x
              WHERE x.centro_costo_id = c.id AND x.deleted_at IS NULL) AS recursos
       FROM centros_costo c
       LEFT JOIN centros_costo p ON p.id = c.padre_id AND p.deleted_at IS NULL
      WHERE c.company_id = $1 AND c.deleted_at IS NULL
      ORDER BY c.codigo`,
    [companyId]);

  return r.rows.map((x) => ({
    id: x.id, codigo: x.codigo, nombre: x.nombre, tipo: x.tipo,
    activo: x.activo, notas: x.notas,
    padreId: x.padre_id, padreNombre: x.padre_nombre,
    recursos: Number(x.recursos),
    /* Lo que la pantalla necesita decir sin que el usuario tenga que saberlo:
     * un centro de GASTO no entra al inventario (garantia G13). */
    entraAlInventario: x.tipo !== 'GASTO',
  }));
}

export async function guardarCentro(
  companyId: string,
  userId: string | undefined,
  datos: { id?: string; codigo: string; nombre: string; tipo?: string;
           padreId?: string | null; notas?: string; activo?: boolean },
) {
  const codigo = (datos.codigo || '').trim();
  const nombre = (datos.nombre || '').trim();
  const tipo = datos.tipo || 'PRODUCTIVO';

  if (!codigo) throw new ValidationError('El centro de costo necesita un código.');
  if (!nombre) throw new ValidationError('El centro de costo necesita nombre.');
  if (!TIPOS_CENTRO.includes(tipo as any)) {
    throw new ValidationError(
      `El tipo va entre ${TIPOS_CENTRO.join(', ')}. PRODUCTIVO fabrica, SERVICIO `
      + 'reparte a los productivos y GASTO no entra al inventario.',
    );
  }

  // Un centro no puede colgar de si mismo ni de uno de otra empresa.
  if (datos.padreId) {
    if (datos.padreId === datos.id) {
      throw new ValidationError('Un centro de costo no puede colgar de sí mismo.');
    }
    const p = await query<any>(
      `SELECT id, padre_id FROM centros_costo
        WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
      [datos.padreId, companyId]);
    if (!p.rows[0]) {
      throw new NotFoundError('El centro padre no existe en esta empresa.');
    }
    /* Un solo nivel de jerarquia: si el padre ya tiene padre, serian tres. Mas
     * niveles complican el reparto sin aportar nada a un taller. */
    if (p.rows[0].padre_id) {
      throw new ValidationError(
        'Solo se admite un nivel: una máquina dentro de una línea. El centro que '
        + 'elegiste ya cuelga de otro.',
      );
    }
  }

  if (datos.id) {
    const r = await query<any>(
      `UPDATE centros_costo
          SET codigo = $3, nombre = $4, tipo = $5, padre_id = $6,
              notas = $7, activo = COALESCE($8, activo), updated_at = NOW()
        WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL
        RETURNING id`,
      [datos.id, companyId, codigo, nombre, tipo, datos.padreId || null,
       datos.notas || null, datos.activo ?? null]);
    if (!r.rows[0]) throw new NotFoundError('Ese centro de costo no existe en esta empresa.');
    return { id: r.rows[0].id, creado: false };
  }

  try {
    const r = await query<any>(
      `INSERT INTO centros_costo (company_id, codigo, nombre, tipo, padre_id, notas, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [companyId, codigo, nombre, tipo, datos.padreId || null, datos.notas || null,
       userId || null]);
    return { id: r.rows[0].id, creado: true };
  } catch (e: any) {
    if (e.code === '23505') {
      throw new ConflictError(`Ya hay un centro de costo con el código "${codigo}".`);
    }
    throw e;
  }
}

export async function borrarCentro(companyId: string, id: string) {
  const conRecursos = await query<any>(
    `SELECT COUNT(*) AS n FROM recursos
      WHERE centro_costo_id = $1 AND company_id = $2 AND deleted_at IS NULL`,
    [id, companyId]);
  if (Number(conRecursos.rows[0].n) > 0) {
    throw new ConflictError(
      `Ese centro tiene ${conRecursos.rows[0].n} recurso(s). Muévelos o dalos de `
      + 'baja antes, para que no queden sin centro y se caigan del reparto.',
    );
  }
  const r = await query(
    `UPDATE centros_costo SET deleted_at = NOW()
      WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
    [id, companyId]);
  if (r.rowCount === 0) throw new NotFoundError('Ese centro de costo no existe en esta empresa.');
  return { borrado: true };
}

// ===========================================================================
// RECURSOS
// ===========================================================================

function aRecurso(x: any) {
  return {
    id: x.id, codigo: x.codigo, nombre: x.nombre, tipo: x.tipo,
    centroCostoId: x.centro_costo_id, centro: x.centro,
    centroTipo: x.centro_tipo,
    horasNormalesMes: x.horas_normales_mes == null ? null : String(x.horas_normales_mes),
    vidaUtilPiezas: x.vida_util_piezas == null ? null : String(x.vida_util_piezas),
    potenciaKw: x.potencia_kw == null ? null : String(x.potencia_kw),
    factorCarga: x.factor_carga == null ? null : String(x.factor_carga),
    consumoEspecifico: x.consumo_especifico == null ? null : String(x.consumo_especifico),
    consumoEspecificoUnidad: x.consumo_especifico_unidad,
    metodoEnergia: x.metodo_energia,
    activoFijoId: x.activo_fijo_id,
    activoFijo: x.activo_fijo,
    empleadoId: x.empleado_id,
    empleado: x.empleado,
    activo: x.activo, notas: x.notas,
  };
}

export async function recursosDe(companyId: string, centroId?: string) {
  const r = await query<any>(
    `SELECT r.*, c.nombre AS centro, c.tipo AS centro_tipo,
            a.descripcion AS activo_fijo, e.nombre AS empleado
       FROM recursos r
       JOIN centros_costo c ON c.id = r.centro_costo_id
       LEFT JOIN activos_fijos a ON a.id = r.activo_fijo_id
       LEFT JOIN nomina_empleados e ON e.id = r.empleado_id
      WHERE r.company_id = $1 AND r.deleted_at IS NULL
        AND ($2::uuid IS NULL OR r.centro_costo_id = $2)
      ORDER BY c.codigo, r.codigo`,
    [companyId, centroId || null]);
  return r.rows.map(aRecurso);
}

export async function guardarRecurso(
  companyId: string,
  userId: string | undefined,
  d: any,
) {
  const codigo = (d.codigo || '').trim();
  const nombre = (d.nombre || '').trim();
  const tipo = d.tipo || 'MAQUINA';
  const metodo = d.metodoEnergia || 'NINGUNO';

  if (!codigo) throw new ValidationError('El recurso necesita un código.');
  if (!nombre) throw new ValidationError('El recurso necesita nombre.');
  if (!TIPOS_RECURSO.includes(tipo as any)) {
    throw new ValidationError(`El tipo va entre ${TIPOS_RECURSO.join(', ')}.`);
  }
  if (!METODOS.includes(metodo as any)) {
    throw new ValidationError(`El método de energía va entre ${METODOS.join(', ')}.`);
  }
  if (!d.centroCostoId) {
    throw new ValidationError('Hay que decir en qué centro de costo está el recurso.');
  }

  const c = await query<any>(
    `SELECT id FROM centros_costo
      WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
    [d.centroCostoId, companyId]);
  if (!c.rows[0]) throw new NotFoundError('Ese centro de costo no existe en esta empresa.');

  /* Las mismas reglas que los CHECK de la base, pero con el mensaje que explica
   * la consecuencia. Un CHECK dice "viola la restriccion"; esto dice por que el
   * dato hace falta. */
  let vida = numeroOpcional(d.vidaUtilPiezas, 'la vida útil en piezas', 'no vale');
  let horas = numeroOpcional(d.horasNormalesMes, 'las horas normales al mes', 'no vale');
  if (tipo === 'HERRAMIENTA') {
    vida = exigirCantidad(d.vidaUtilPiezas, 'la vida útil en piezas',
      'Un molde que dura 50,000 '
      + 'inyecciones reparte su costo entre esas, no se carga al lote que lo estrenó.');
  } else {
    horas = exigirCantidad(d.horasNormalesMes, 'la capacidad en horas NORMALES al mes',
      'Es lo que se espera que dé en un mes corriente, no lo que dio: dividir entre '
      + 'lo real mete el costo de estar parado dentro del producto.');
  }

  const potencia = numeroOpcional(d.potenciaKw, 'la potencia en kW');
  const carga = numeroOpcional(d.factorCarga, 'el factor de carga');
  const especifico = numeroOpcional(d.consumoEspecifico, 'el consumo específico');
  if (metodo === 'PLACA') {
    if (!potencia || !carga) {
      throw new ValidationError(
        'Para estimar por placa hacen falta la potencia en kW y el factor de carga.',
      );
    }
    const f = Number(carga);
    if (!(f > 0 && f <= 1)) {
      throw new ValidationError(
        'El factor de carga va entre 0 y 1: es qué parte de la placa usa de verdad. '
        + 'Un 70% se captura como 0.70, no como 70.',
      );
    }
  }
  if (metodo === 'ESPECIFICO') {
    if (!especifico || !d.consumoEspecificoUnidad) {
      throw new ValidationError(
        'Para estimar por consumo específico hacen falta los kWh por unidad y en '
        + 'qué unidad se mide lo procesado.',
      );
    }
  }

  if (d.empleadoId) await validarEmpleado(companyId, String(d.empleadoId), tipo, d.id || null);

  const campos = [
    companyId, d.centroCostoId, codigo, nombre, tipo,
    horas, vida, potencia, carga,
    especifico, d.consumoEspecificoUnidad || null,
    metodo, d.activoFijoId || null, d.empleadoId || null, d.notas || null,
  ];

  try {
    if (d.id) {
      const r = await query<any>(
        `UPDATE recursos
            SET centro_costo_id = $2, codigo = $3, nombre = $4, tipo = $5,
                horas_normales_mes = $6, vida_util_piezas = $7,
                potencia_kw = $8, factor_carga = $9,
                consumo_especifico = $10, consumo_especifico_unidad = $11,
                metodo_energia = $12, activo_fijo_id = $13, empleado_id = $14,
                notas = $15, activo = COALESCE($17, activo), updated_at = NOW()
          WHERE id = $16 AND company_id = $1 AND deleted_at IS NULL
          RETURNING id`,
        [...campos, d.id, d.activo ?? null]);
      if (!r.rows[0]) throw new NotFoundError('Ese recurso no existe en esta empresa.');
      return { id: r.rows[0].id, creado: false };
    }

    const r = await query<any>(
      `INSERT INTO recursos
         (company_id, centro_costo_id, codigo, nombre, tipo,
          horas_normales_mes, vida_util_piezas, potencia_kw, factor_carga,
          consumo_especifico, consumo_especifico_unidad, metodo_energia,
          activo_fijo_id, empleado_id, notas, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       RETURNING id`,
      [...campos, userId || null]);
    return { id: r.rows[0].id, creado: true };
  } catch (e: any) {
    if (e.code === '23505') {
      throw new ConflictError(`Ya hay un recurso con el código "${codigo}".`);
    }
    throw e;
  }
}

/**
 * El trabajador de nomina de una PERSONA de produccion. Sin este enlace el
 * reparto de mano de obra no puede leer sus checadas (fase 5).
 *
 * Tres reglas: solo una persona lleva trabajador; el trabajador es de ESTA
 * empresa; y es de una sola persona -ligado a dos, sus horas se repartirian
 * dos veces-. La base lo respalda con idx_recurso_empleado_unico.
 */
async function validarEmpleado(
  companyId: string, empleadoId: string, tipo: string, recursoId: string | null,
) {
  if (tipo !== 'PERSONA') {
    throw new ValidationError('Sólo una persona se liga a un trabajador de nómina: una máquina no checa.');
  }
  const e = await query<any>(
    `SELECT num_empleado, nombre, apellido_pat FROM nomina_empleados
      WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`, [empleadoId, companyId]);
  if (!e.rows[0]) throw new NotFoundError('Ese trabajador no existe en esta empresa.');
  const otro = await query<any>(
    `SELECT codigo, nombre FROM recursos
      WHERE company_id = $1 AND empleado_id = $2 AND deleted_at IS NULL
        AND ($3::uuid IS NULL OR id <> $3::uuid)`, [companyId, empleadoId, recursoId]);
  if (otro.rows[0]) {
    const x = e.rows[0];
    throw new ConflictError(
      `${x.num_empleado} — ${x.nombre} ${x.apellido_pat} ya es la persona ${otro.rows[0].codigo} — `
      + `${otro.rows[0].nombre}. Ligado a dos, sus horas se repartirían dos veces.`);
  }
}

/** Liga (o desliga, con null) una persona de produccion a su trabajador de nomina. */
export async function ligarEmpleado(companyId: string, recursoId: string, empleadoId: string | null) {
  const r = await query<any>(
    `SELECT tipo FROM recursos WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
    [recursoId, companyId]);
  if (!r.rows[0]) throw new NotFoundError('Ese recurso no existe en esta empresa.');
  if (empleadoId) await validarEmpleado(companyId, empleadoId, r.rows[0].tipo, recursoId);
  try {
    await query(
      `UPDATE recursos SET empleado_id = $3, updated_at = NOW() WHERE id = $1 AND company_id = $2`,
      [recursoId, companyId, empleadoId || null]);
  } catch (e: any) {
    if (e.code === '23505') {
      throw new ConflictError('Ese trabajador ya está ligado a otra persona: sus horas se repartirían dos veces.');
    }
    throw e;
  }
  return { id: recursoId, empleadoId: empleadoId || null };
}

/** Los trabajadores que se pueden ligar: solo numero y nombre, nada de su expediente. */
export async function empleadosParaLigar(companyId: string) {
  const r = await query<any>(
    `SELECT e.id, e.num_empleado, e.nombre, e.apellido_pat, e.apellido_mat,
            rc.codigo AS recurso
       FROM nomina_empleados e
       LEFT JOIN recursos rc ON rc.empleado_id = e.id AND rc.deleted_at IS NULL
      WHERE e.company_id = $1 AND e.deleted_at IS NULL AND e.activo
      ORDER BY e.num_empleado`, [companyId]);
  return r.rows.map((x) => ({
    id: x.id,
    nombre: `${x.num_empleado} — ${[x.nombre, x.apellido_pat, x.apellido_mat].filter(Boolean).join(' ')}`,
    ligadoA: x.recurso,
  }));
}

export async function borrarRecurso(companyId: string, id: string) {
  const r = await query(
    `UPDATE recursos SET deleted_at = NOW()
      WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
    [id, companyId]);
  if (r.rowCount === 0) throw new NotFoundError('Ese recurso no existe en esta empresa.');
  return { borrado: true };
}

/**
 * Lo que la depreciacion del activo ligado aporta por hora.
 *
 * Se SUGIERE, no se impone: el motor la calcula de `activos_fijos` y la
 * pantalla la ofrece para que alguien la confirme al capturar la tarifa.
 */
export async function depreciacionSugerida(companyId: string, recursoId: string) {
  const r = await query<any>(
    `SELECT r.horas_normales_mes, a.id AS activo_id, a.descripcion,
            a.moi, a.valor_residual, a.tasa_anual, a.estado
       FROM recursos r
       LEFT JOIN activos_fijos a ON a.id = r.activo_fijo_id
      WHERE r.id = $1 AND r.company_id = $2 AND r.deleted_at IS NULL`,
    [recursoId, companyId]);

  const x = r.rows[0];
  if (!x) throw new NotFoundError('Ese recurso no existe en esta empresa.');

  if (!x.activo_id) {
    return {
      hay: false,
      motivo: 'Este recurso no está ligado a ningún activo fijo. Lígalo y el motor '
            + 'saca la depreciación por hora del MOI y la tasa que ya tiene capturados.',
    };
  }
  if (!x.horas_normales_mes) {
    return { hay: false, motivo: 'Al recurso le faltan las horas normales al mes.' };
  }
  if (x.estado && x.estado !== 'ACTIVO') {
    return {
      hay: false,
      motivo: `El activo está en estado ${x.estado}: ya no se deprecia.`,
    };
  }

  /* tasa_anual viene como FRACCION -0.10 para el 10%-, con un CHECK en la base
   * que solo admite de 0 a 1. Y la base es el MOI completo, no (MOI - residual):
   * asi lo hace calcularDepreciacion, que es quien arma la poliza mensual. Si
   * aqui se hiciera distinto, la tarifa por hora y la poliza dirian cifras
   * diferentes para la misma maquina (ERRORES #174). */
  const porHora = depreciacionPorHora(
    String(x.moi), String(x.tasa_anual), String(x.horas_normales_mes),
  );
  const tasaPct = (Number(x.tasa_anual) * 100).toFixed(2).replace(/\.00$/, '');

  return {
    hay: true,
    activo: x.descripcion,
    moi: String(x.moi),
    valorResidual: String(x.valor_residual || 0),
    tasaAnual: String(x.tasa_anual),
    tasaAnualPct: tasaPct,
    horasNormalesMes: String(x.horas_normales_mes),
    depreciacionHora: porHora,
    explicacion: `$${x.moi} x ${tasaPct}% / 12 meses `
               + `/ ${x.horas_normales_mes} horas normales`,
    nota: Number(x.valor_residual) > 0
      ? `El valor residual de $${x.valor_residual} no baja la depreciación mensual: `
        + 'decide cuándo se deja de depreciar, no cuánto. Es la misma regla que usa '
        + 'la póliza mensual.'
      : undefined,
  };
}

// ===========================================================================
// TARIFAS DE RECURSO
// ===========================================================================

export async function tarifasDe(companyId: string, recursoId: string) {
  const r = await query<any>(
    `SELECT t.*, TO_CHAR(t.vigente_desde, 'DD/MM/YYYY') AS desde_txt,
            TO_CHAR(t.vigente_hasta, 'DD/MM/YYYY') AS hasta_txt,
            NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), '') AS autorizada_nombre
       FROM tarifas_recurso t
       LEFT JOIN users u ON u.id = t.autorizada_por
      WHERE t.company_id = $1 AND t.recurso_id = $2 AND t.deleted_at IS NULL
      ORDER BY t.vigente_desde DESC, t.created_at DESC`,
    [companyId, recursoId]);

  return r.rows.map((x) => {
    const calc = armarTarifa({
      costoDirectoHora: String(x.costo_directo_hora),
      factorPrestaciones: String(x.factor_prestaciones),
      depreciacionHora: String(x.depreciacion_hora),
      mantenimientoHora: String(x.mantenimiento_hora),
      energiaHora: String(x.energia_hora),
      otrosHora: String(x.otros_hora),
    });
    return {
      id: x.id,
      componentes: {
        costoDirectoHora: String(x.costo_directo_hora),
        factorPrestaciones: String(x.factor_prestaciones),
        depreciacionHora: String(x.depreciacion_hora),
        mantenimientoHora: String(x.mantenimiento_hora),
        energiaHora: String(x.energia_hora),
        otrosHora: String(x.otros_hora),
      },
      calculada: calc,
      vigenteDesde: x.desde_txt,
      vigenteHasta: x.hasta_txt,
      vigente: x.vigente_hasta == null,
      origen: x.origen,
      nota: x.nota,
      autorizadaPor: x.autorizada_nombre,
    };
  });
}

/**
 * Guarda una tarifa nueva y CIERRA la anterior.
 *
 * Igual que las equivalencias de la fase 1, y por lo mismo: el costo de un lote
 * de marzo se calculo con la tarifa de marzo. Si al subir el sueldo en
 * noviembre se pisara el renglon, ese lote cambiaria de costo en silencio.
 *
 * Y la misma distincion: si la anterior se capturo HOY es una CORRECCION -se
 * marca como borrada-; si viene de dias atras es un CAMBIO y se le pone fecha
 * de cierre ayer. Restar un dia a una vigencia que nacio hoy la dejaria con
 * vigente_hasta antes de vigente_desde (ERRORES #169).
 */
export async function guardarTarifa(
  companyId: string,
  userId: string | undefined,
  recursoId: string,
  d: {
    costoDirectoHora?: string; factorPrestaciones?: string;
    depreciacionHora?: string; mantenimientoHora?: string;
    energiaHora?: string; otrosHora?: string;
    origen?: string; nota?: string;
  },
) {
  const rec = await query<any>(
    `SELECT id, nombre, tipo FROM recursos
      WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
    [recursoId, companyId]);
  if (!rec.rows[0]) throw new NotFoundError('Ese recurso no existe en esta empresa.');

  const comp = {
    costoDirectoHora: numeroOpcional(d.costoDirectoHora, 'el costo directo por hora') ?? '0',
    factorPrestaciones:
      numeroOpcional(d.factorPrestaciones, 'el factor de prestaciones') ?? '0',
    depreciacionHora: numeroOpcional(d.depreciacionHora, 'la depreciación por hora') ?? '0',
    mantenimientoHora: numeroOpcional(d.mantenimientoHora, 'el mantenimiento por hora') ?? '0',
    energiaHora: numeroOpcional(d.energiaHora, 'la energía por hora') ?? '0',
    otrosHora: numeroOpcional(d.otrosHora, 'los otros costos por hora') ?? '0',
  };

  // Que la aritmetica valide antes de tocar la base.
  const calc = armarTarifa(comp);

  if (Number(calc.total) <= 0) {
    throw new ValidationError(
      'La tarifa quedó en cero. Una hora que no cuesta nada deja el costo de '
      + 'conversión fuera del producto: captura al menos un componente.',
    );
  }

  /* Un recurso PERSONA sin factor de prestaciones es el error mas caro de esta
   * pantalla, porque el numero parece bueno. No se bloquea -puede que la empresa
   * ya lo lleve dentro del directo- pero se avisa. */
  const avisos: string[] = [];
  if (rec.rows[0].tipo === 'PERSONA' && Number(comp.factorPrestaciones) === 0) {
    avisos.push(
      'Es una persona y no lleva factor de prestaciones. El sueldo por hora no es '
      + 'lo que cuesta la hora: faltan aguinaldo, vacaciones, prima, IMSS e '
      + 'INFONAVIT. Si ya van dentro del costo directo, ignora este aviso.',
    );
  }
  if (rec.rows[0].tipo === 'MAQUINA' && Number(comp.depreciacionHora) === 0) {
    avisos.push(
      'Es una máquina y no lleva depreciación. Si está ligada a un activo fijo, '
      + 'el motor la puede calcular del MOI y la tasa.',
    );
  }

  return transaction(async (c) => {
    const cerrada = await c.query(
      `UPDATE tarifas_recurso
          SET vigente_hasta = CASE WHEN vigente_desde < ${HOY_MX}
                                   THEN ${HOY_MX} - 1 ELSE vigente_hasta END,
              deleted_at    = CASE WHEN vigente_desde >= ${HOY_MX}
                                   THEN NOW() ELSE deleted_at END
        WHERE company_id = $1 AND recurso_id = $2
          AND vigente_hasta IS NULL AND deleted_at IS NULL
        RETURNING (deleted_at IS NOT NULL) AS fue_correccion`,
      [companyId, recursoId]);

    const nueva = await c.query(
      `INSERT INTO tarifas_recurso
         (company_id, recurso_id, costo_directo_hora, factor_prestaciones,
          depreciacion_hora, mantenimiento_hora, energia_hora, otros_hora,
          origen, nota, autorizada_por, created_by, vigente_desde)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11,${HOY_MX}) RETURNING id`,
      [companyId, recursoId, comp.costoDirectoHora, comp.factorPrestaciones,
       comp.depreciacionHora, comp.mantenimientoHora, comp.energiaHora,
       comp.otrosHora, d.origen === 'CALCULADA' ? 'CALCULADA' : 'CAPTURA',
       d.nota || null, userId || null]);

    return {
      id: nueva.rows[0].id,
      calculada: calc,
      reemplazo: (cerrada.rowCount || 0) > 0,
      fueCorreccion: cerrada.rows[0]?.fue_correccion === true,
      avisos,
    };
  });
}

/** Lo que absorbio y lo que se quedo sin absorber un recurso en un mes. */
export async function absorcionDe(
  companyId: string, recursoId: string, horasReales: string,
): Promise<Absorcion & { recurso: string; sinTarifa?: string }> {
  const r = await query<any>(
    `SELECT r.nombre, r.horas_normales_mes,
            t.costo_directo_hora, t.factor_prestaciones, t.depreciacion_hora,
            t.mantenimiento_hora, t.energia_hora, t.otros_hora
       FROM recursos r
       LEFT JOIN tarifas_recurso t
         ON t.recurso_id = r.id AND t.deleted_at IS NULL AND t.vigente_hasta IS NULL
      WHERE r.id = $1 AND r.company_id = $2 AND r.deleted_at IS NULL`,
    [recursoId, companyId]);

  const x = r.rows[0];
  if (!x) throw new NotFoundError('Ese recurso no existe en esta empresa.');
  if (!x.horas_normales_mes) {
    throw new ValidationError('Al recurso le faltan las horas normales al mes.');
  }
  if (x.costo_directo_hora == null) {
    /* Sin tarifa no se inventa cero: se dice que falta. Un costo de cero haria
     * parecer que la capacidad ociosa no cuesta nada. */
    return {
      recurso: x.nombre,
      horasNormales: String(x.horas_normales_mes),
      horasReales: String(horasReales),
      tarifaHora: '0', absorbido: '0', noAbsorbido: '0', ocupacionPct: '0',
      sinTarifa: 'Este recurso no tiene tarifa vigente. Sin ella no se puede saber '
               + 'cuánto costó la capacidad usada ni la ociosa.',
    };
  }

  const calc = armarTarifa({
    costoDirectoHora: String(x.costo_directo_hora),
    factorPrestaciones: String(x.factor_prestaciones),
    depreciacionHora: String(x.depreciacion_hora),
    mantenimientoHora: String(x.mantenimiento_hora),
    energiaHora: String(x.energia_hora),
    otrosHora: String(x.otros_hora),
  });

  return {
    recurso: x.nombre,
    ...absorcion(String(x.horas_normales_mes), String(horasReales), calc.total),
  };
}

// ===========================================================================
// FUENTES DE ENERGIA
// ===========================================================================

/**
 * Valores fisicos de REFERENCIA para dar de alta una fuente.
 *
 * SE SUGIEREN, NO SE SIEMBRAN. La mezcla del LP cambia con la estacion y la
 * humedad de la lena lo cambia todo; poner estos numeros como si fueran de la
 * empresa seria meter en un calculo que decide precios datos que nadie
 * confirmo. La pantalla los ofrece y la empresa los coteja con su proveedor.
 */
export const REFERENCIAS_FUENTE = [
  { codigo: 'CFE', nombre: 'Electricidad', tipo: 'ELECTRICA', unidadCompra: 'KWH',
    kwhPorUnidad: '1', tieneCargoDemanda: true,
    nota: 'Se compra en kWh y además por kW de demanda. El cargo por demanda no '
        + 'se reparte por consumo.' },
  { codigo: 'LP', nombre: 'Gas LP', tipo: 'COMBUSTIBLE', unidadCompra: 'LTR',
    densidadKgPorUnidad: '0.54', poderCalorificoMjKg: '46.1',
    nota: 'La mezcla propano/butano cambia con la estación: confirma la densidad '
        + 'y el poder calorífico con tu proveedor.' },
  { codigo: 'GN', nombre: 'Gas natural', tipo: 'COMBUSTIBLE', unidadCompra: 'MTQ',
    poderCalorificoMjKg: '38.0', densidadKgPorUnidad: '0.717',
    nota: 'Valor típico por metro cúbico; varía con la presión y la composición.' },
  { codigo: 'DSL', nombre: 'Diesel', tipo: 'COMBUSTIBLE', unidadCompra: 'LTR',
    densidadKgPorUnidad: '0.832', poderCalorificoMjKg: '45.5',
    nota: 'Un litro trae 10.5156 kWh térmicos; por kilo son 12.6389.' },
  { codigo: 'H2O', nombre: 'Agua de proceso', tipo: 'AGUA', unidadCompra: 'MTQ',
    nota: 'No es energía: se mide por metro cúbico y se cuenta como insumo de '
        + 'proceso cuando se puede medir por lote.' },
];

export async function fuentesDe(companyId: string) {
  const r = await query<any>(
    `SELECT f.*, u.nombre AS unidad_nombre,
            t.id AS tarifa_id, t.precio_unidad, t.cargo_demanda_kw, t.provisional,
            TO_CHAR(t.vigente_desde, 'DD/MM/YYYY') AS tarifa_desde
       FROM fuentes_energia f
       JOIN unidades_medida u ON u.codigo = f.unidad_compra
       LEFT JOIN energia_tarifas t
         ON t.fuente_id = f.id AND t.deleted_at IS NULL AND t.vigente_hasta IS NULL
      WHERE f.company_id = $1 AND f.deleted_at IS NULL
      ORDER BY f.codigo`,
    [companyId]);

  return r.rows.map((x) => {
    // El kWh por unidad: el capturado manda; si no, se calcula.
    let kwh: string | null = x.kwh_por_unidad == null ? null : String(x.kwh_por_unidad);
    let comoSeSaca: string | null = kwh ? 'capturado' : null;
    if (!kwh && x.densidad_kg_por_unidad && x.poder_calorifico_mj_kg) {
      kwh = kwhPorUnidadCompra(
        String(x.densidad_kg_por_unidad), String(x.poder_calorifico_mj_kg));
      comoSeSaca = `${x.densidad_kg_por_unidad} kg/${x.unidad_compra} x `
                 + `${x.poder_calorifico_mj_kg} MJ/kg / 3.6`;
    }

    return {
      id: x.id, codigo: x.codigo, nombre: x.nombre, tipo: x.tipo,
      unidadCompra: x.unidad_compra, unidadNombre: x.unidad_nombre,
      densidadKgPorUnidad: x.densidad_kg_por_unidad == null ? null
        : String(x.densidad_kg_por_unidad),
      poderCalorificoMjKg: x.poder_calorifico_mj_kg == null ? null
        : String(x.poder_calorifico_mj_kg),
      kwhPorUnidad: kwh,
      comoSeSaca,
      tieneCargoDemanda: x.tiene_cargo_demanda,
      fuenteDato: x.fuente_dato,
      activa: x.activa,
      tarifa: x.tarifa_id ? {
        id: x.tarifa_id,
        precioUnidad: String(x.precio_unidad),
        cargoDemandaKw: x.cargo_demanda_kw == null ? null : String(x.cargo_demanda_kw),
        provisional: x.provisional,
        desde: x.tarifa_desde,
        costoPorKwh: kwh ? costoPorKwh(String(x.precio_unidad), kwh) : null,
      } : null,
    };
  });
}

export async function guardarFuente(
  companyId: string, userId: string | undefined, d: any,
) {
  const codigo = (d.codigo || '').trim();
  const nombre = (d.nombre || '').trim();
  const tipo = d.tipo || 'COMBUSTIBLE';

  if (!codigo) throw new ValidationError('La fuente necesita un código.');
  if (!nombre) throw new ValidationError('La fuente necesita nombre.');
  if (!TIPOS_FUENTE.includes(tipo as any)) {
    throw new ValidationError(`El tipo va entre ${TIPOS_FUENTE.join(', ')}.`);
  }
  if (!d.unidadCompra) {
    throw new ValidationError('Hay que decir en qué unidad se compra.');
  }

  const u = await query<any>(
    `SELECT codigo FROM unidades_medida WHERE codigo = $1 AND activa`,
    [d.unidadCompra]);
  if (!u.rows[0]) {
    throw new ValidationError(`La unidad "${d.unidadCompra}" no está en el catálogo.`);
  }

  const densidad = numeroOpcional(d.densidadKgPorUnidad, 'la densidad', 'no vale');
  const poder = numeroOpcional(d.poderCalorificoMjKg, 'el poder calorífico', 'no vale');
  const directo = numeroOpcional(d.kwhPorUnidad, 'los kWh por unidad', 'no vale');

  // Un combustible que no dice cuanta energia trae no sirve para comparar nada.
  if (tipo === 'COMBUSTIBLE') {
    if (!directo && !(densidad && poder)) {
      throw new ValidationError(
        'Un combustible necesita saber cuánta energía trae: o los kWh por unidad, '
        + 'o la densidad y el poder calorífico. Sin eso no se puede comparar con '
        + 'la electricidad ni costear lo que se quema.',
      );
    }
  }

  if (d.tieneCargoDemanda && tipo !== 'ELECTRICA') {
    throw new ValidationError(
      'Solo la electricidad lleva cargo por demanda: es lo que el proveedor cobra '
      + 'por tener capacidad reservada.',
    );
  }

  const campos = [
    companyId, codigo, nombre, tipo, d.unidadCompra,
    densidad, poder, directo, d.tieneCargoDemanda === true,
    d.fuenteDato || null,
  ];

  try {
    if (d.id) {
      const r = await query<any>(
        `UPDATE fuentes_energia
            SET codigo = $2, nombre = $3, tipo = $4, unidad_compra = $5,
                densidad_kg_por_unidad = $6, poder_calorifico_mj_kg = $7,
                kwh_por_unidad = $8, tiene_cargo_demanda = $9, fuente_dato = $10,
                activa = COALESCE($12, activa), updated_at = NOW()
          WHERE id = $11 AND company_id = $1 AND deleted_at IS NULL
          RETURNING id`,
        [...campos, d.id, d.activa ?? null]);
      if (!r.rows[0]) throw new NotFoundError('Esa fuente no existe en esta empresa.');
      return { id: r.rows[0].id, creado: false };
    }

    const r = await query<any>(
      `INSERT INTO fuentes_energia
         (company_id, codigo, nombre, tipo, unidad_compra,
          densidad_kg_por_unidad, poder_calorifico_mj_kg, kwh_por_unidad,
          tiene_cargo_demanda, fuente_dato, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [...campos, userId || null]);
    return { id: r.rows[0].id, creado: true };
  } catch (e: any) {
    if (e.code === '23505') {
      throw new ConflictError(`Ya hay una fuente con el código "${codigo}".`);
    }
    throw e;
  }
}

/** Guarda el precio y cierra el anterior, igual que las tarifas de recurso. */
export async function guardarTarifaEnergia(
  companyId: string, userId: string | undefined, fuenteId: string,
  d: { precioUnidad: string; cargoDemandaKw?: string;
       provisional?: boolean; nota?: string },
) {
  const f = await query<any>(
    `SELECT id, tipo, tiene_cargo_demanda FROM fuentes_energia
      WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
    [fuenteId, companyId]);
  if (!f.rows[0]) throw new NotFoundError('Esa fuente no existe en esta empresa.');

  const precio = exigirCantidad(d.precioUnidad, 'el precio por unidad');
  const demanda = numeroOpcional(d.cargoDemandaKw, 'el cargo por demanda');
  if (demanda && !f.rows[0].tiene_cargo_demanda) {
    throw new ValidationError(
      'Esta fuente no está marcada con cargo por demanda. Márcala primero, para '
      + 'que el motor sepa que hay dos cargos que se reparten por bases distintas.',
    );
  }

  return transaction(async (c) => {
    const cerrada = await c.query(
      `UPDATE energia_tarifas
          SET vigente_hasta = CASE WHEN vigente_desde < ${HOY_MX}
                                   THEN ${HOY_MX} - 1 ELSE vigente_hasta END,
              deleted_at    = CASE WHEN vigente_desde >= ${HOY_MX}
                                   THEN NOW() ELSE deleted_at END
        WHERE fuente_id = $1 AND vigente_hasta IS NULL AND deleted_at IS NULL
        RETURNING (deleted_at IS NOT NULL) AS fue_correccion`,
      [fuenteId]);

    const nueva = await c.query(
      `INSERT INTO energia_tarifas
         (company_id, fuente_id, precio_unidad, cargo_demanda_kw, provisional,
          nota, created_by, vigente_desde)
       VALUES ($1,$2,$3,$4,$5,$6,$7,${HOY_MX}) RETURNING id`,
      [companyId, fuenteId, precio, demanda,
       d.provisional === true, d.nota || null, userId || null]);

    return {
      id: nueva.rows[0].id,
      reemplazo: (cerrada.rowCount || 0) > 0,
      fueCorreccion: cerrada.rows[0]?.fue_correccion === true,
    };
  });
}

/** Las fuentes de la empresa, comparadas por lo que cuesta su kWh. */
export async function compararFuentesDe(companyId: string): Promise<{
  comparacion: ComparacionFuente[]; sinPrecio: string[]; sinEnergia: string[];
}> {
  const fuentes = await fuentesDe(companyId);

  const listas: any[] = [];
  const sinPrecio: string[] = [];
  const sinEnergia: string[] = [];

  for (const f of fuentes) {
    if (!f.activa) continue;
    if (f.tipo === 'AGUA') continue;   // no es energia
    if (!f.kwhPorUnidad) { sinEnergia.push(`${f.codigo} — ${f.nombre}`); continue; }
    if (!f.tarifa) { sinPrecio.push(`${f.codigo} — ${f.nombre}`); continue; }
    listas.push({
      codigo: f.codigo, nombre: f.nombre,
      precioUnidad: f.tarifa.precioUnidad,
      unidadCompra: f.unidadCompra,
      kwhPorUnidad: f.kwhPorUnidad,
    });
  }

  return { comparacion: compararFuentes(listas), sinPrecio, sinEnergia };
}

// ===========================================================================
// FACTURAS Y CONCILIACION
// ===========================================================================

export async function consumosDe(
  companyId: string, fuenteId?: string, anio?: number,
) {
  const r = await query<any>(
    `SELECT c.*, f.codigo AS fuente_codigo, f.nombre AS fuente, f.unidad_compra,
            TO_CHAR(c.periodo_desde, 'DD/MM/YYYY') AS desde_txt,
            TO_CHAR(c.periodo_hasta, 'DD/MM/YYYY') AS hasta_txt,
            TO_CHAR(c.periodo_desde, 'YYYY-MM-DD') AS desde_iso,
            TO_CHAR(c.periodo_hasta, 'YYYY-MM-DD') AS hasta_iso
       FROM energia_consumos c
       JOIN fuentes_energia f ON f.id = c.fuente_id
      WHERE c.company_id = $1 AND c.deleted_at IS NULL
        AND ($2::uuid IS NULL OR c.fuente_id = $2)
        AND ($3::int IS NULL OR EXTRACT(YEAR FROM c.periodo_hasta) = $3)
      ORDER BY c.periodo_desde DESC`,
    [companyId, fuenteId || null, anio || null]);

  return r.rows.map((x) => {
    const total = Number(x.importe_energia) + Number(x.importe_demanda)
                + Number(x.otros_cargos);
    /* El prorrateo por dias: una factura del 15 al 15 toca dos meses, y
     * asignarla entera al mes del recibo mete en marzo energia de febrero. */
    const trozos = prorratearPorDias(
      x.desde_iso, x.hasta_iso, String(x.cantidad), String(total));

    return {
      id: x.id,
      fuenteId: x.fuente_id, fuenteCodigo: x.fuente_codigo, fuente: x.fuente,
      unidadCompra: x.unidad_compra,
      periodoDesde: x.desde_txt, periodoHasta: x.hasta_txt,
      cantidad: String(x.cantidad),
      importeEnergia: String(x.importe_energia),
      demandaKw: x.demanda_kw == null ? null : String(x.demanda_kw),
      importeDemanda: String(x.importe_demanda),
      otrosCargos: String(x.otros_cargos),
      importeTotal: total.toFixed(2),
      /* Que parte de la factura es demanda. Cuando pasa del 20% separar los dos
       * cargos deja de ser un detalle. */
      demandaPct: total > 0
        ? (Number(x.importe_demanda) / total * 100).toFixed(1) : '0',
      cfdiUuid: x.cfdi_uuid, folio: x.folio, nota: x.nota,
      meses: trozos,
      cruzaMeses: trozos.length > 1,
    };
  });
}

export async function guardarConsumo(
  companyId: string, userId: string | undefined, d: any,
) {
  const f = await query<any>(
    `SELECT id, tiene_cargo_demanda FROM fuentes_energia
      WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
    [d.fuenteId, companyId]);
  if (!f.rows[0]) throw new NotFoundError('Esa fuente no existe en esta empresa.');

  if (!d.periodoDesde || !d.periodoHasta) {
    throw new ValidationError(
      'Hacen falta las fechas REALES del periodo que cubre la factura, no el mes '
      + 'en que llegó: CFE factura del 15 al 15 y el costo de producción es mensual.',
    );
  }
  const cantidad = exigirCantidad(d.cantidad, 'la cantidad facturada');
  if (new Date(d.periodoHasta) < new Date(d.periodoDesde)) {
    throw new ValidationError('El periodo acaba antes de empezar.');
  }

  const impEnergia = numeroOpcional(d.importeEnergia, 'el importe de la energía') ?? '0';
  const impDemanda = numeroOpcional(d.importeDemanda, 'el importe de la demanda') ?? '0';
  const demandaKw = numeroOpcional(d.demandaKw, 'los kW de demanda');
  const otros = numeroOpcional(d.otrosCargos, 'los otros cargos') ?? '0';
  if (Number(impDemanda) > 0 && !demandaKw) {
    throw new ValidationError(
      'Hay cargo por demanda pero no se dice cuántos kW. Sin eso no se puede '
      + 'repartir por capacidad instalada, y acabaría yéndose por consumo, que es '
      + 'lo que distorsiona el costo del lote.',
    );
  }

  try {
    const r = await query<any>(
      `INSERT INTO energia_consumos
         (company_id, fuente_id, periodo_desde, periodo_hasta, cantidad,
          importe_energia, demanda_kw, importe_demanda, otros_cargos,
          cfdi_uuid, folio, nota, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [companyId, d.fuenteId, d.periodoDesde, d.periodoHasta, cantidad,
       impEnergia, demandaKw, impDemanda,
       otros, d.cfdiUuid || null, d.folio || null,
       d.nota || null, userId || null]);
    return { id: r.rows[0].id };
  } catch (e: any) {
    if (e.code === '23505') {
      throw new ConflictError(
        'Ya hay una factura de esta fuente para ese mismo periodo. Si es una '
        + 'corrección, borra la anterior primero.',
      );
    }
    throw e;
  }
}

export async function borrarConsumo(companyId: string, id: string) {
  const r = await query(
    `UPDATE energia_consumos SET deleted_at = NOW()
      WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
    [id, companyId]);
  if (r.rowCount === 0) throw new NotFoundError('Esa factura no existe en esta empresa.');
  return { borrado: true };
}

/**
 * Compara lo estimado con lo facturado en un mes y ENSENA la diferencia.
 *
 * El estimado sale de los recursos que tienen metodo de estimacion capturado.
 * Como en la fase 3 todavia no hay ordenes -eso es la fase 4-, se estima sobre
 * las HORAS NORMALES de cada recurso, que es lo unico que se sabe. Cuando haya
 * ordenes, el estimado saldra de las horas reales de cada una.
 *
 * NO REPARTE NADA (garantia G12). Devuelve el factor, los nombres de lo que la
 * diferencia puede ser, y deja `decidida` en falso.
 */
export async function conciliacionDe(
  companyId: string, fuenteId: string, anio: number, mes: number,
): Promise<Conciliacion & {
  fuente: string; estimadoPorRecurso: any[]; facturas: any[]; guardada: any | null;
}> {
  const f = await query<any>(
    `SELECT id, codigo, nombre, unidad_compra, kwh_por_unidad,
            densidad_kg_por_unidad, poder_calorifico_mj_kg
       FROM fuentes_energia
      WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
    [fuenteId, companyId]);
  if (!f.rows[0]) throw new NotFoundError('Esa fuente no existe en esta empresa.');
  const fu = f.rows[0];

  // --- Lo facturado, prorrateado al mes que se pide -----------------------
  const cons = await query<any>(
    `SELECT c.cantidad, c.importe_energia, c.importe_demanda, c.otros_cargos,
            TO_CHAR(c.periodo_desde, 'YYYY-MM-DD') AS desde_iso,
            TO_CHAR(c.periodo_hasta, 'YYYY-MM-DD') AS hasta_iso,
            TO_CHAR(c.periodo_desde, 'DD/MM/YYYY') AS desde_txt,
            TO_CHAR(c.periodo_hasta, 'DD/MM/YYYY') AS hasta_txt
       FROM energia_consumos c
      WHERE c.company_id = $1 AND c.fuente_id = $2 AND c.deleted_at IS NULL
        AND c.periodo_hasta >= make_date($3, $4, 1)
        AND c.periodo_desde <= (make_date($3, $4, 1) + INTERVAL '1 month - 1 day')::date`,
    [companyId, fuenteId, anio, mes]);

  let facturadoUnidades = 0;
  const facturas: any[] = [];
  for (const c of cons.rows) {
    const total = Number(c.importe_energia) + Number(c.importe_demanda)
                + Number(c.otros_cargos);
    const trozos = prorratearPorDias(
      c.desde_iso, c.hasta_iso, String(c.cantidad), String(total));
    const delMes = trozos.find((t) => t.anio === anio && t.mes === mes);
    if (delMes) facturadoUnidades += Number(delMes.cantidad);
    facturas.push({
      periodo: `${c.desde_txt} al ${c.hasta_txt}`,
      cantidadTotal: String(c.cantidad),
      cantidadDelMes: delMes ? delMes.cantidad : '0',
      importeDelMes: delMes ? delMes.importe : '0',
      diasEnElMes: delMes ? delMes.dias : 0,
      prorrateada: trozos.length > 1,
    });
  }

  // Pasar las unidades de compra a kWh para poder comparar con lo estimado.
  let kwhPorUnidad = fu.kwh_por_unidad == null ? null : String(fu.kwh_por_unidad);
  if (!kwhPorUnidad && fu.densidad_kg_por_unidad && fu.poder_calorifico_mj_kg) {
    kwhPorUnidad = kwhPorUnidadCompra(
      String(fu.densidad_kg_por_unidad), String(fu.poder_calorifico_mj_kg));
  }
  const facturadoKwh = kwhPorUnidad
    ? facturadoUnidades * Number(kwhPorUnidad) : facturadoUnidades;

  // --- Lo estimado: lo que pidieron las ordenes del mes --------------------
  /* FASE 5. Antes se estimaba con las horas NORMALES de cada maquina, porque
   * no habia ordenes. Eso suponia que la maquina trabajo su mes completo: la
   * diferencia contra la factura salia chica y escondia el tiempo que estuvo
   * prendida sin producir. Ahora es lo que las ordenes que empezaron en el mes
   * pidieron de cada maquina, con sus tiempos estandar. */
  const est = await kwhDeOrdenesDelMes(companyId, fuenteId, anio, mes);
  const estimadoKwh = Number(est.kwh);
  const estimadoPorRecurso: any[] = est.porRecurso;

  // --- Lo que ya se decidio, si se decidio --------------------------------
  const g = await query<any>(
    `SELECT c.*, TO_CHAR(${enMexico('c.decidida_at')}, 'DD/MM/YYYY') AS decidida_txt,
            NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), '') AS decidida_nombre
       FROM energia_conciliacion c
       LEFT JOIN users u ON u.id = c.decidida_por
      WHERE c.company_id = $1 AND c.fuente_id = $2 AND c.anio = $3 AND c.mes = $4
        AND c.deleted_at IS NULL`,
    [companyId, fuenteId, anio, mes]);

  const guardada = g.rows[0] ? {
    id: g.rows[0].id,
    aIndirectosKwh: String(g.rows[0].a_indirectos_kwh),
    aGastoKwh: String(g.rows[0].a_gasto_kwh),
    aOciosaKwh: String(g.rows[0].a_ociosa_kwh),
    decididaPor: g.rows[0].decidida_nombre,
    decididaAt: g.rows[0].decidida_txt,
    nota: g.rows[0].nota,
  } : null;

  const reparto = guardada && guardada.decididaAt ? {
    aIndirectos: guardada.aIndirectosKwh,
    aGasto: guardada.aGastoKwh,
    aOciosa: guardada.aOciosaKwh,
  } : undefined;

  let base: Conciliacion;
  try {
    base = conciliar(estimadoKwh.toFixed(6), facturadoKwh.toFixed(6), reparto);
  } catch {
    /* El reparto guardado ya no cuadra con la diferencia: alguien cambio una
     * factura despues de decidir. Se ensena sin reparto para que se vuelva a
     * decidir, en vez de dar por buena una suma que ya no es. */
    base = conciliar(estimadoKwh.toFixed(6), facturadoKwh.toFixed(6));
    base.aviso = 'El reparto que se guardó ya no cuadra con la diferencia: cambió '
               + 'alguna factura o alguna estimación después de decidirlo. Hay que '
               + 'volver a repartir. ' + base.aviso;
  }

  return {
    ...base,
    fuente: `${fu.codigo} — ${fu.nombre}`,
    estimadoPorRecurso,
    facturas,
    guardada,
  };
}

/** Guarda COMO se parte la diferencia. Con nombre y fecha (garantia G12). */
export async function decidirConciliacion(
  companyId: string, userId: string | undefined,
  fuenteId: string, anio: number, mes: number,
  d: { aIndirectos: string; aGasto: string; aOciosa: string; nota?: string },
) {
  const actual = await conciliacionDe(companyId, fuenteId, anio, mes);

  const partes = {
    aIndirectos: numeroOpcional(d.aIndirectos, 'lo que va a indirectos de planta') ?? '0',
    aGasto: numeroOpcional(d.aGasto, 'lo que va al gasto del periodo') ?? '0',
    aOciosa: numeroOpcional(d.aOciosa, 'lo que va a capacidad ociosa') ?? '0',
  };

  // Que la aritmetica valide el cuadre ANTES de escribir.
  conciliar(actual.estimado, actual.facturado, partes);

  const r = await query<any>(
    `INSERT INTO energia_conciliacion
       (company_id, fuente_id, anio, mes, estimado_kwh, facturado_kwh, factor,
        a_indirectos_kwh, a_gasto_kwh, a_ociosa_kwh,
        decidida_por, decidida_at, nota, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW(),$12,$11)
     ON CONFLICT (company_id, fuente_id, anio, mes) WHERE deleted_at IS NULL
       DO UPDATE SET estimado_kwh = EXCLUDED.estimado_kwh,
                     facturado_kwh = EXCLUDED.facturado_kwh,
                     factor = EXCLUDED.factor,
                     a_indirectos_kwh = EXCLUDED.a_indirectos_kwh,
                     a_gasto_kwh = EXCLUDED.a_gasto_kwh,
                     a_ociosa_kwh = EXCLUDED.a_ociosa_kwh,
                     decidida_por = EXCLUDED.decidida_por,
                     decidida_at = NOW(),
                     nota = EXCLUDED.nota,
                     updated_at = NOW()
     RETURNING id`,
    [companyId, fuenteId, anio, mes, actual.estimado, actual.facturado,
     actual.factor, partes.aIndirectos, partes.aGasto, partes.aOciosa,
     userId || null, d.nota || null]);

  return { id: r.rows[0].id, decidida: true };
}

// ===========================================================================
// QUE FUENTE USA CADA RECURSO
// ===========================================================================

export async function consumoEnergiaDe(companyId: string, recursoId: string) {
  const r = await query<any>(
    `SELECT rce.id, rce.fuente_id, rce.consumo, rce.base, rce.nota,
            f.codigo, f.nombre, f.unidad_compra
       FROM recurso_consumo_energia rce
       JOIN fuentes_energia f ON f.id = rce.fuente_id
      WHERE rce.company_id = $1 AND rce.recurso_id = $2 AND rce.deleted_at IS NULL
      ORDER BY f.codigo`,
    [companyId, recursoId]);

  return r.rows.map((x) => ({
    id: x.id, fuenteId: x.fuente_id, codigo: x.codigo, nombre: x.nombre,
    unidadCompra: x.unidad_compra,
    consumo: String(x.consumo), base: x.base, nota: x.nota,
  }));
}

export async function guardarConsumoEnergia(
  companyId: string, recursoId: string,
  d: { fuenteId: string; consumo: string; base?: string; nota?: string },
) {
  const rec = await query<any>(
    `SELECT id FROM recursos
      WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
    [recursoId, companyId]);
  if (!rec.rows[0]) throw new NotFoundError('Ese recurso no existe en esta empresa.');

  const f = await query<any>(
    `SELECT id FROM fuentes_energia
      WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
    [d.fuenteId, companyId]);
  if (!f.rows[0]) throw new NotFoundError('Esa fuente no existe en esta empresa.');

  const consumo = exigirCantidad(d.consumo, 'el consumo');
  const base = d.base || 'HORA';
  if (base !== 'HORA' && base !== 'UNIDAD') {
    throw new ValidationError('La base va en HORA o UNIDAD.');
  }

  const r = await query<any>(
    `INSERT INTO recurso_consumo_energia
       (company_id, recurso_id, fuente_id, consumo, base, nota)
     VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (recurso_id, fuente_id) WHERE deleted_at IS NULL
       DO UPDATE SET consumo = EXCLUDED.consumo, base = EXCLUDED.base,
                     nota = EXCLUDED.nota
     RETURNING id`,
    [companyId, recursoId, d.fuenteId, consumo, base, d.nota || null]);
  return { id: r.rows[0].id };
}

export async function borrarConsumoEnergia(companyId: string, id: string) {
  const r = await query(
    `UPDATE recurso_consumo_energia SET deleted_at = NOW()
      WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
    [id, companyId]);
  if (r.rowCount === 0) throw new NotFoundError('Ese renglón no existe en esta empresa.');
  return { borrado: true };
}

// ===========================================================================
// LA ESTIMACION SUELTA: para probar antes de capturar
// ===========================================================================

export function estimar(d: {
  metodo: MetodoEnergia; horas?: string; potenciaKw?: string; factorCarga?: string;
  consumoEspecifico?: string; cantidadProcesada?: string; unidadProcesada?: string;
}) {
  return estimarConsumo(d);
}

export function repartir(d: Parameters<typeof repartirFactura>[0]) {
  return repartirFactura(d);
}

export function costoHerramienta(costo: string, vidaUtilPiezas: string) {
  return costoPorPiezaHerramienta(costo, vidaUtilPiezas);
}
