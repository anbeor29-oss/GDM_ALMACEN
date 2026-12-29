/**
 * ejercicios.service — los parámetros fiscales de cada año.
 *
 * QUÉ CAMBIÓ RESPECTO AL SISTEMA ANTERIOR
 * Allá la tarifa del Art. 96, el subsidio, la UMA y los salarios mínimos eran
 * constantes dentro de nomina.html. Cambian cada año, y con ellas en el código
 * un cambio de tarifa era un despliegue — y si nadie lo hacía a tiempo, el
 * sistema seguía reteniendo con la tabla del año pasado sin que nada se viera
 * roto. Aquí viven versionadas por ejercicio.
 *
 * SON GLOBALES Y LAS EDITA SUPER_ADMIN
 * La UMA y la tarifa del ISR son del país, no de la empresa: si cada empresa
 * tuviera la suya, dos empresas de la misma plataforma calcularían distinto el
 * mismo impuesto. Quien opera la plataforma las mantiene; el resto las lee.
 *
 * NACEN SIN CONFIRMAR
 * La semilla de 2026 se copió del sistema anterior. Copiar no es verificar, y
 * estos números deciden cuánto se le retiene a cada persona: hasta que alguien
 * los coteje contra el DOF y los marque confirmados, la pantalla lo advierte en
 * todas partes.
 */

import { PoolClient } from 'pg';
import { query, transaction, transactionQuery } from '../../config/database';
import { ValidationError, NotFoundError } from '../../middleware/errorHandler';
import { Ejercicio, RenglonTarifa, RenglonSubsidio } from './motor';
import { mismaTarifa, reemplazarTarifaMensual, infoTarifa, CambioTarifa } from './tarifa-isr-version.service';

/**
 * Carga un ejercicio completo, listo para el motor.
 *
 * Si el año no existe NO cae al anterior: retener con la tarifa del año pasado
 * es un error silencioso que se descubre en la declaración anual.
 */
export async function cargar(anio: number, alDia?: string | null): Promise<Ejercicio> {
  const a = Number(anio);
  if (!Number.isInteger(a)) throw new ValidationError('El ejercicio debe ser un año');

  /* `alDia` es el último día del periodo que se está calculando. Importa para
   * el subsidio al empleo: desde 2026 el decreto trae un transitorio que manda
   * un porcentaje distinto en enero, porque la UMA se actualiza hasta febrero.
   * Sin fecha se toma el renglón sin vigencia, que es como estaban los años
   * anteriores. */
  const dia = alDia && /^\d{4}-\d{2}-\d{2}$/.test(alDia) ? alDia : null;

  const e = await query<any>(
    `SELECT anio, uma_diaria, uma_mensual, umi_diaria, smg_general, smg_frontera, confirmado
       FROM nomina_ejercicios WHERE anio = $1`,
    [a]
  );
  if (e.rows.length === 0) {
    throw new NotFoundError(
      `No hay parámetros fiscales cargados para ${a}. Captúralos en ` +
      'Nómina → Parámetros antes de calcular: el sistema no usa los del año ' +
      'anterior porque eso retendría de más o de menos a toda la plantilla.'
    );
  }
  const r = e.rows[0];

  const [tarifa, subsidio] = await Promise.all([
    query<any>(
      `SELECT limite_inferior, limite_superior, cuota_fija, porcentaje, presunta
         FROM nomina_tarifa_isr
        WHERE anio = $1 AND periodicidad = 'MENSUAL'
        ORDER BY renglon`,
      [a]
    ),
    query<any>(
      `SELECT limite_inferior, limite_superior, subsidio, porcentaje_uma, presunta,
              TO_CHAR(vigente_desde, 'YYYY-MM-DD') AS vigente_desde,
              TO_CHAR(vigente_hasta, 'YYYY-MM-DD') AS vigente_hasta
         FROM nomina_subsidio
        WHERE anio = $1 AND periodicidad = 'MENSUAL'
          AND ($2::date IS NULL
               OR (vigente_desde IS NULL AND vigente_hasta IS NULL)
               OR ($2::date >= COALESCE(vigente_desde, $2::date)
                   AND $2::date <= COALESCE(vigente_hasta, $2::date)))
        ORDER BY renglon`,
      [a, dia]
    ),
  ]);

  const num = (v: any) => (v === null || v === undefined ? null : Number(v));

  return {
    anio: r.anio,
    umaDiaria: Number(r.uma_diaria),
    umaMensual: Number(r.uma_mensual),
    umiDiaria: r.umi_diaria === null ? null : Number(r.umi_diaria),
    smgGeneral: Number(r.smg_general),
    smgFrontera: Number(r.smg_frontera),
    tarifaIsr: tarifa.rows.map((t): RenglonTarifa => ({
      limite_inferior: Number(t.limite_inferior),
      limite_superior: num(t.limite_superior),
      cuota_fija: Number(t.cuota_fija),
      porcentaje: Number(t.porcentaje),
    })),
    subsidio: subsidio.rows.map((s): RenglonSubsidio => ({
      limite_inferior: Number(s.limite_inferior),
      limite_superior: num(s.limite_superior),
      subsidio: Number(s.subsidio),
      porcentaje_uma: num(s.porcentaje_uma),
      vigente_desde: s.vigente_desde ?? null,
      vigente_hasta: s.vigente_hasta ?? null,
    })),
    /* Basta UN renglón presunto para que la tarifa entera lo sea: media tabla
     * cotejada y media inventada no es una tarifa fiable, es una peor. */
    tarifaPresunta: tarifa.rows.some((t: any) => t.presunta === true),
    subsidioPresunto: subsidio.rows.some((s: any) => s.presunta === true),
  };
}

/** Lo que necesita la pantalla: el ejercicio, sus tablas y si está confirmado. */
export async function detalle(anio: number) {
  const ej = await cargar(anio);
  const meta = await query<any>(
    `SELECT e.fuente, e.confirmado, e.confirmado_at, e.updated_at,
            NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), '') AS confirmado_por
       FROM nomina_ejercicios e
       LEFT JOIN users u ON u.id = e.confirmado_por
      WHERE e.anio = $1`,
    [anio]
  );
  /* Versión de la tarifa del ISR, sus cambios y la cuenta del art. 152 LISR. */
  return { ...ej, ...meta.rows[0], avisos: revisar(ej), tarifaIsrInfo: await infoTarifa(anio) };
}

export async function listar() {
  const r = await query<any>(
    `SELECT e.anio, e.uma_diaria, e.uma_mensual, e.umi_diaria, e.smg_general, e.smg_frontera,
            e.confirmado, e.fuente,
            (SELECT COUNT(*) FROM nomina_tarifa_isr t WHERE t.anio = e.anio) AS renglones_isr,
            (SELECT COUNT(*) FROM nomina_subsidio  s WHERE s.anio = e.anio) AS renglones_subsidio
       FROM nomina_ejercicios e
      ORDER BY e.anio DESC`
  );
  return r.rows;
}

/**
 * Revisa la coherencia de las tablas y devuelve lo que se ve mal.
 *
 * No bloquea: avisa. Una tarifa con un hueco no truena el cálculo —simplemente
 * deja de subir de renglón— y por eso hay que verlo antes, no después.
 */
export function revisar(e: Ejercicio): string[] {
  const avisos: string[] = [];

  if (!e.tarifaIsr.length) avisos.push('No hay tarifa del Art. 96 cargada.');
  if (!e.subsidio.length) avisos.push('No hay tabla de subsidio al empleo cargada.');


  const revisarEscalones = (
    filas: Array<{ limite_inferior: number; limite_superior: number | null }>,
    nombre: string
  ) => {
    for (let i = 0; i < filas.length - 1; i++) {
      const a = filas[i];
      const b = filas[i + 1];
      if (a.limite_superior === null) {
        avisos.push(`${nombre}: el renglón ${i + 1} no tiene techo pero no es el último.`);
        continue;
      }
      /* El límite inferior del siguiente debe ser un centavo más que el techo
       * del anterior. Un hueco mayor deja bases sin renglón. */
      const salto = Math.round((b.limite_inferior - a.limite_superior) * 100) / 100;
      if (salto !== 0.01) {
        avisos.push(
          `${nombre}: entre el renglón ${i + 1} (hasta ${a.limite_superior}) y el ` +
          `${i + 2} (desde ${b.limite_inferior}) hay un salto de ${salto}, no de un centavo.`
        );
      }
    }
    const ultimo = filas[filas.length - 1];
    if (ultimo && ultimo.limite_superior !== null) {
      avisos.push(`${nombre}: el último renglón tiene techo; las bases mayores se quedarían fuera.`);
    }
  };

  revisarEscalones(e.tarifaIsr, 'Tarifa del ISR');

  /* El subsidio YA NO ES UNA ESCALERA.
   *
   * Hasta 2023 era una tabla de once renglones y revisarla con la misma regla
   * que la tarifa tenía sentido. Desde el decreto de 2024 es un solo importe
   * para quien gana hasta cierto tope: que el último renglón TENGA techo es lo
   * correcto —arriba del tope simplemente no hay subsidio—, y exigirle que
   * termine abierto levantaba un aviso falso.
   *
   * Además, desde 2026 un mismo ejercicio puede traer dos renglones con el
   * mismo rango de ingresos y distinta vigencia (el transitorio de enero). Leer
   * esos dos como escalones consecutivos daba un "salto" absurdo de -11,492.65.
   * Por eso se agrupan por vigencia y cada grupo se revisa por su cuenta. */
  const porVigencia = new Map<string, typeof e.subsidio>();
  for (const s of e.subsidio) {
    const k = `${s.vigente_desde || 'inicio'}..${s.vigente_hasta || 'fin'}`;
    if (!porVigencia.has(k)) porVigencia.set(k, []);
    porVigencia.get(k)!.push(s);
  }
  for (const [vigencia, filas] of porVigencia) {
    const cual = porVigencia.size > 1 ? `Subsidio al empleo (${vigencia})` : 'Subsidio al empleo';
    if (filas[0].limite_inferior !== 0.01) {
      avisos.push(`${cual}: no empieza en 0.01, sino en ${filas[0].limite_inferior}.`);
    }
    for (let i = 0; i < filas.length - 1; i++) {
      const a = filas[i], b = filas[i + 1];
      if (a.limite_superior === null) {
        avisos.push(`${cual}: el renglón ${i + 1} no tiene techo pero no es el último.`);
        continue;
      }
      const salto = Math.round((b.limite_inferior - a.limite_superior) * 100) / 100;
      if (salto !== 0.01) {
        avisos.push(
          `${cual}: entre el renglón ${i + 1} (hasta ${a.limite_superior}) y el ` +
          `${i + 2} (desde ${b.limite_inferior}) hay un salto de ${salto}, no de un centavo.`
        );
      }
    }
  }

  if (e.smgFrontera < e.smgGeneral) {
    avisos.push('El salario mínimo de frontera es menor que el general: revisa si están invertidos.');
  }
  /* LA TARIFA PRESUNTA VA AL PRINCIPIO, Y POR ESO SE AÑADE AL FINAL.
   *
   * Es el único aviso de esta lista que no habla de un hueco de un centavo
   * sino de que los números pueden no ser los del año: si se calcula la nómina
   * con una tarifa presunta y el DOF publica otra, hay que RECALCULAR lo ya
   * timbrado. Enterrado detrás de tres avisos de escalones se pierde, así que
   * se mete con `unshift` después de todos los demás — que es lo que garantiza
   * que quede delante aunque mañana se añadan más arriba. */
  if (e.tarifaPresunta) {
    avisos.unshift(
      `La tarifa del Art. 96 de ${e.anio} está SEMBRADA POR PROBABILIDAD (copiada del ` +
      'año anterior), no cotejada contra el DOF. Lo más probable es que sea la correcta ' +
      '—el Art. 152 LISR sólo manda actualizarla cuando la inflación acumulada pasa del ' +
      '10%—, pero mientras no se coteje contra el Anexo 8 de la RMF, lo que se retenga ' +
      'puede tener que recalcularse.'
    );
  }
  if (e.subsidioPresunto) {
    avisos.push(
      `El subsidio al empleo de ${e.anio} tiene un importe sembrado por probabilidad. ` +
      'Falta el decreto (fija el porcentaje de la UMA y el tope de ingresos) o la UMA del año, ' +
      'de la que sale el importe desde febrero: al capturar la UMA nueva se recalcula solo.'
    );
  }

  return avisos;
}

/* ═══════════════════ ESCRITURA ═══════════════════ */

export interface DatosEjercicio {
  anio: number;
  uma_diaria: number;
  uma_mensual: number;
  /** UMI del INFONAVIT. Opcional: si no viene, se CONSERVA la que ya estaba
   *  (no se borra). Hasta el 30/11/2026 ni siquiera se guardaba: se leia en
   *  el motor y en dos pantallas, pero no habia por donde capturarla, asi que
   *  el unico valor existente era el que sembro una migracion. */
  umi_diaria?: number | null;
  smg_general: number;
  smg_frontera: number;
  fuente?: string;
  tarifa?: Array<{ limite_inferior: number; limite_superior: number | null; cuota_fija: number; porcentaje: number }>;
  /** Obligatorio si la tarifa cambia: por qué (art. 152 / Anexo 8 / corrección). */
  cambioTarifa?: CambioTarifa;
  subsidio?: Array<{ limite_inferior: number; limite_superior: number | null; subsidio: number }>;
}

const positivo = (v: any, campo: string): number => {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) throw new ValidationError(`${campo} debe ser un número mayor que cero`);
  return n;
};

/**
 * Da de alta o reemplaza un ejercicio completo.
 *
 * Las tablas se reemplazan enteras y no renglón por renglón: una tarifa a
 * medio actualizar —cinco renglones nuevos y seis viejos— calcularía mal y se
 * vería normal. O entra completa, o no entra.
 *
 * Guardar SIEMPRE deja el ejercicio como NO confirmado: quien cambió un número
 * es justamente quien no puede dar fe de que ya está revisado.
 */
export async function guardar(d: DatosEjercicio, userId?: string) {
  const anio = Number(d.anio);
  if (!Number.isInteger(anio) || anio < 2000 || anio > 2100) {
    throw new ValidationError('El año del ejercicio no es válido');
  }

  const uma_diaria  = positivo(d.uma_diaria, 'La UMA diaria');
  const uma_mensual = positivo(d.uma_mensual, 'La UMA mensual');
  const smg_general = positivo(d.smg_general, 'El salario mínimo general');
  const smg_frontera = positivo(d.smg_frontera, 'El salario mínimo de frontera');
  /* La UMI puede venir vacia: hay ejercicios viejos que no la tienen y el motor
   * ya lo tolera (sin UMI, el credito en UMI no se descuenta y se avisa). */
  const umi_diaria = d.umi_diaria === undefined || d.umi_diaria === null || d.umi_diaria === ('' as any)
    ? null
    : positivo(d.umi_diaria, 'La UMI diaria');

  if (smg_frontera < smg_general) {
    throw new ValidationError(
      'El salario mínimo de la frontera norte no puede ser menor que el general. ' +
      'Revisa si los dos valores están invertidos.'
    );
  }

  return transaction(async (client: PoolClient) => {
    await transactionQuery(
      client,
      `INSERT INTO nomina_ejercicios
         (anio, uma_diaria, uma_mensual, umi_diaria, smg_general, smg_frontera, fuente, confirmado)
       VALUES ($1,$2,$3,$4,$5,$6,$7,false)
       ON CONFLICT (anio) DO UPDATE SET
         uma_diaria = EXCLUDED.uma_diaria,
         uma_mensual = EXCLUDED.uma_mensual,
         -- COALESCE, no asignacion directa: quien guarda sin tocar la UMI la
         -- conserva. Borrarla por omision dejaria sin descuento los creditos
         -- del INFONAVIT en UMI, y eso no se nota hasta la raya.
         umi_diaria = COALESCE(EXCLUDED.umi_diaria, nomina_ejercicios.umi_diaria),
         smg_general = EXCLUDED.smg_general,
         smg_frontera = EXCLUDED.smg_frontera,
         fuente = COALESCE(EXCLUDED.fuente, nomina_ejercicios.fuente),
         confirmado = false,
         confirmado_por = NULL,
         confirmado_at = NULL,
         updated_at = NOW()`,
      [anio, uma_diaria, uma_mensual, umi_diaria, smg_general, smg_frontera, d.fuente || null]
    );

    /* LA TARIFA SÓLO SE TOCA SI CAMBIA, Y SÓLO CON MOTIVO.
     * Guardar la UMA o el salario mínimo con la tarifa de siempre no la reescribe
     * (antes la borraba y la volvía a meter, y con eso se perdían la marca y la
     * fuente). Si de verdad cambia, tarifa-isr-version exige el motivo, comprueba
     * el art. 152 LISR cuando el motivo es la inflación y deja versión e historial. */
    if (d.tarifa) {
      if (d.tarifa.length === 0) throw new ValidationError('La tarifa no puede quedar vacía');
      d.tarifa.forEach((t, i) => {
        const pct = Number(t.porcentaje);
        if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
          throw new ValidationError(`El porcentaje del renglón ${i + 1} de la tarifa no es válido`);
        }
      });
      const actual = await transactionQuery(client,
        `SELECT limite_inferior, limite_superior, cuota_fija, porcentaje FROM nomina_tarifa_isr
          WHERE anio = $1 AND periodicidad = 'MENSUAL' ORDER BY renglon`, [anio]);
      if (!mismaTarifa(actual.rows, d.tarifa)) {
        await reemplazarTarifaMensual(client, anio, d.tarifa, d.cambioTarifa, userId);
      }
    }

    if (d.subsidio) {
      await transactionQuery(client, `DELETE FROM nomina_subsidio WHERE anio = $1 AND periodicidad = 'MENSUAL'`, [anio]);
      let n = 0;
      for (const s of d.subsidio) {
        n++;
        await transactionQuery(
          client,
          `INSERT INTO nomina_subsidio
             (anio, periodicidad, renglon, limite_inferior, limite_superior, subsidio)
           VALUES ($1,'MENSUAL',$2,$3,$4,$5)`,
          [anio, n, Number(s.limite_inferior), s.limite_superior === null ? null : Number(s.limite_superior),
           Number(s.subsidio)]
        );
      }
    }

    await recalcularSubsidioConUma(client, anio, uma_diaria, uma_mensual);

    return { anio, userId: userId || null };
  });
}

/**
 * EL SUBSIDIO SE MUEVE CON LA UMA.
 *
 * Desde el decreto de 2024 el subsidio es «el valor mensual de la UMA por X%».
 * La UMA de un año entra el 1 de febrero, así que el renglón que rige DESDE
 * FEBRERO no se puede calcular hasta que se captura: se siembra presunto y se
 * recalcula aquí, al guardar la UMA nueva.
 *
 * Sólo se toca ese renglón (vigente desde el 1/feb, con porcentaje) y sólo si la
 * UMA guardada ya no es la del año anterior: en enero el ejercicio lleva la UMA
 * vieja a propósito, y recalcular con ella daría un subsidio de menos.
 */
async function recalcularSubsidioConUma(
  client: PoolClient, anio: number, umaDiaria: number, umaMensual: number,
) {
  const previa = await transactionQuery(client,
    `SELECT uma_diaria FROM nomina_ejercicios WHERE anio = $1`, [anio - 1]);
  const umaPrevia = previa.rows[0] ? Number(previa.rows[0].uma_diaria) : null;
  if (umaPrevia === null || Math.abs(umaPrevia - umaDiaria) < 0.005) return;

  await transactionQuery(client,
    `UPDATE nomina_subsidio
        SET subsidio = ROUND($2::numeric * porcentaje_uma / 100, 2),
            fuente = CASE WHEN presunta
                          THEN COALESCE(fuente, '') || ' Recalculado con la UMA mensual ' || $2::text || '.'
                          ELSE fuente END,
            presunta = false
      WHERE anio = $1 AND periodicidad = 'MENSUAL'
        AND porcentaje_uma IS NOT NULL
        AND vigente_desde >= make_date($1, 2, 1)
        AND (presunta OR subsidio <> ROUND($2::numeric * porcentaje_uma / 100, 2))`,
    [anio, umaMensual]);
}

/**
 * Marca el ejercicio como cotejado contra la publicación oficial.
 *
 * Queda escrito QUIÉN y CUÁNDO. Es la firma de que alguien revisó los números
 * con los que se le retiene a la gente — si después salen mal, se sabe a quién
 * preguntarle, y esa es justamente la razón de que exista el campo.
 */
export async function confirmar(anio: number, userId: string) {
  const ej = await cargar(anio);
  const avisos = revisar(ej);
  if (avisos.length > 0) {
    throw new ValidationError(
      `No se puede confirmar ${anio} con las tablas así: ${avisos.join(' ')}`
    );
  }
  const r = await query(
    `UPDATE nomina_ejercicios
        SET confirmado = true, confirmado_por = $2, confirmado_at = NOW(), updated_at = NOW()
      WHERE anio = $1`,
    [anio, userId]
  );
  if (r.rowCount === 0) throw new NotFoundError(`No existe el ejercicio ${anio}`);
  // Una sola firma, dos reflejos: la evidencia de Indicadores pasa a VALIDADO
  // para lo que esta firma cubre (los valores del ejercicio; la tarifa y el
  // subsidio solo si ya no son presuntos).
  await query(
    `UPDATE fiscal_indicador_evidencia SET estado = 'VALIDADO', validado_por = $2, validado_at = NOW(), updated_at = NOW()
      WHERE anio = $1 AND (indicador IN ('UMA','SMG','SMG_ZLFN','UMI')
         OR (indicador = 'ISR' AND NOT EXISTS (SELECT 1 FROM nomina_tarifa_isr WHERE anio = $1 AND presunta))
         OR (indicador = 'SUBSIDIO' AND NOT EXISTS (SELECT 1 FROM nomina_subsidio WHERE anio = $1 AND presunta)))`,
    [anio, userId]
  ).catch(() => undefined);   // sin la tabla (migracion pendiente) la firma de nomina no se pierde
  return detalle(anio);
}
