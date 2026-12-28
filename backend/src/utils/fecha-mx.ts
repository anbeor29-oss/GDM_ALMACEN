/**
 * Fecha en formato MEXICANO (DD/MM/AAAA) para TODOS los reportes que ve una
 * persona — CSV, Excel y PDF con encabezado de la casa— y cualquier salida
 * legible de NEXO. La base y el CFDI guardan y viajan en ISO (AAAA-MM-DD); la
 * conversión a DD/MM/AAAA ocurre aquí, en un solo lugar.
 *
 * OJO: NO usar en archivos de layout OFICIAL del SAT (DIOT .txt, Contabilidad
 * Electrónica XML, IDSE): esos exigen su propio formato y no se tocan.
 */

/** 'AAAA-MM-DD' | Date | ISO con hora → 'DD/MM/AAAA'. Vacío si no hay fecha. */
export function fechaMx(v: any): string {
  if (v === null || v === undefined || v === '') return '';
  const s = String(v);
  // Camino directo y sin zona horaria para 'AAAA-MM-DD…' (lo más común en reportes).
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  const d = new Date(v);
  if (isNaN(d.getTime())) return s;            // ya venía formateada u otra cosa: se respeta
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
}

/**
 * LO MISMO, DENTRO DEL SQL. La base de producción también corre en UTC: lo que se
 * hacía a las 19:00 salía escrito con fecha de mañana (ERRORES #183).
 *
 * `enMexico` es para columnas `timestamptz`. En un `timestamp` SIN zona hace la
 * cuenta al revés, y con un DATE no hace falta: ése no tiene hora que correr.
 */
export const enMexico = (columna: string) => `${columna} AT TIME ZONE 'America/Mexico_City'`;

/**
 * Y para las columnas `timestamp` SIN zona. Guardan el reloj de pared de la SESIÓN
 * que las escribió: primero se les devuelve esa zona y luego se pasan a México. Con
 * la base en UTC —Render— es exactamente
 * `col AT TIME ZONE 'UTC' AT TIME ZONE 'America/Mexico_City'`; no se escribe así
 * porque la base local ya corre en hora de México, y ahí le quitaría seis de más.
 *
 * SÓLO si la escribe `NOW()`. Una fecha que vino de un archivo o de un tercero —el
 * timbre que se importa de CONTPAQ— ya es la de México, y se iría al día anterior.
 */
export const enMexicoSinZona = (columna: string) =>
  `${columna}::timestamptz AT TIME ZONE 'America/Mexico_City'`;

/** El día de HOY en México. `CURRENT_DATE` es el de la base, que se adelanta a las 18:00. */
export const HOY_MX = `(NOW() AT TIME ZONE 'America/Mexico_City')::date`;

/**
 * El instante en que ese día EMPIEZA en México, para cortar por rango. Se compara
 * contra la columna a secas, tenga zona o no, y así el índice sigue sirviendo.
 *
 * `dia` es una expresión SQL: `'$3::date'`, `"$3::date + INTERVAL '1 month'"`. El
 * `::timestamp` no sobra: `date AT TIME ZONE …` hace la cuenta al revés.
 */
export const inicioEnMexico = (dia: string) =>
  `((${dia})::timestamp AT TIME ZONE 'America/Mexico_City')`;

/** La columna cae en ese día de México. `columna::date = dia` mira el de la base. */
export const enElDiaMx = (columna: string, dia: string) =>
  `(${columna} >= ${inicioEnMexico(dia)} AND ${columna} < ${inicioEnMexico(`${dia} + INTERVAL '1 day'`)})`;

/**
 * HOY en México, 'AAAA-MM-DD', cuando la cuenta se hace en JavaScript.
 * `new Date().toISOString().slice(0, 10)` es el día en UTC: el mismo error que
 * `CURRENT_DATE`, y ése se ve también en local.
 */
export function hoyMx(d: Date = new Date()): string {
  const [dia, mes, anio] = fechaHoraMx(d).slice(0, 10).split('/');
  return `${anio}-${mes}-${dia}`;
}

/**
 * Fecha y hora de generación del reporte, en mexicano: 'DD/MM/AAAA HH:MM'.
 *
 * EN HORA DE MÉXICO, no la del servidor. El servidor de producción corre en
 * UTC, así que `getHours()` sellaba los reportes seis horas adelante: un
 * estado financiero impreso a las 17:47 decía «Generado: 23:47». Una hora
 * equivocada en un papel que se archiva y se coteja no es un detalle.
 *
 * (Ciudad de México dejó el horario de verano en 2022: es UTC−6 todo el año.
 * Aun así la conversión la hace Intl, no una resta a mano, por si cambia.)
 */
export function fechaHoraMx(d: Date = new Date()): string {
  try {
    const partes = new Intl.DateTimeFormat('es-MX', {
      timeZone: 'America/Mexico_City',
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(d);
    const v = (tipo: string) => partes.find((x) => x.type === tipo)?.value ?? '';
    const fecha = `${v('day')}/${v('month')}/${v('year')} ${v('hour')}:${v('minute')}`;
    if (!/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/.test(fecha)) throw new Error('formato');
    return fecha;
  } catch {
    /* Sin zonas horarias (un Node sin ICU completo), más vale la del servidor
     * que un reporte sin fecha. */
    const p = (n: number) => String(n).padStart(2, '0');
    return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }
}
