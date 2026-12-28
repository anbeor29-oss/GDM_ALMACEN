/**
 * La UMA vigente en una fecha.
 *
 * Cada año el INEGI publica la UMA en el DOF en los primeros diez días de enero, y
 * rige **desde el 1 de febrero** (Ley para Determinar el Valor de la UMA, art. 5).
 * Lo dice cada nota del DOF de 2017 a 2026. La primera, la de 2016, rigió desde el
 * 28/01/2016, el día siguiente al decreto de desindexación (DOF 27/01/2016).
 *
 * Por eso el 15 de enero de 2027 la UMA que manda es la de 2026, aunque el renglón
 * de 2027 ya exista en `nomina_ejercicios`. Tomar el año más reciente de la tabla
 * daba la de un año que todavía no empieza.
 *
 * Los valores viven en `nomina_ejercicios` (Nómina → Parámetros y Contabilidad →
 * Indicadores) y su fuente en `fiscal_indicador_evidencia` (indicador 'UMA').
 */
import { query } from '../config/database';
import { hoyMx } from './fecha-mx';

/** La primera UMA (2016) empezó a regir el 28/01/2016. */
export const PRIMER_DIA_UMA = '2016-01-28';

/** Año de la UMA que rige en `fecha` (AAAA-MM-DD). Fecha fiscal: sin zona. */
export function anioUmaVigente(fecha: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(fecha || ''));
  if (!m) throw new Error(`Fecha inválida para buscar la UMA: «${fecha}».`);
  const f = `${m[1]}-${m[2]}-${m[3]}`;
  if (f < PRIMER_DIA_UMA) {
    throw new Error('Antes del 28/01/2016 no existía la UMA: lo que regía era el salario mínimo.');
  }
  const anio = Number(m[1]);
  if (anio === 2016) return 2016;
  return f >= `${m[1]}-02-01` ? anio : anio - 1;
}

/** UMA diaria vigente en `fecha` (hoy en México si no se da). Truena si falta el año. */
export async function umaDiariaVigente(fecha: string = hoyMx()): Promise<{ anio: number; diaria: number }> {
  const anio = anioUmaVigente(fecha);
  const r = await query<any>('SELECT uma_diaria::float AS uma FROM nomina_ejercicios WHERE anio = $1', [anio]);
  const diaria = Number(r.rows[0]?.uma);
  if (!Number.isFinite(diaria) || diaria <= 0) {
    throw new Error(
      `No está capturada la UMA de ${anio}, que es la que rige el ${fecha.split('-').reverse().join('/')}. ` +
      'Captúrala en Contabilidad → Indicadores.'
    );
  }
  return { anio, diaria };
}
