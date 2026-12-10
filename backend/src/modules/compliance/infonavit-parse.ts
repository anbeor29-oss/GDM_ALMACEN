/**
 * infonavit-parse — funciones PURAS para leer la Constancia de Situación Fiscal
 * del INFONAVIT (la del Art. 32-D en materia de vivienda).
 *
 * POR QUÉ NO SE REUSA `mapearSentido`
 * El intérprete del SAT busca «positiva/negativa/sin adeud/vigente». Con la
 * constancia del Infonavit acertaría de chiripa en el caso bueno —el documento
 * dice «sin adeudo»— y **fallaría en el malo**: un patrón CON adeudo no dice
 * ninguna de esas palabras, así que saldría `OTRO`, en gris, como si no se
 * hubiera podido leer. Justo al revés de para lo que sirve esto.
 *
 * LA REDACCIÓN REAL (constancia de GRUPO HCGM del 28/11/2026, folio
 * 0002251889/2026, la que se usó para calibrar):
 *
 *   «…se detectó que Sí se encuentra al corriente en las obligaciones
 *    patronales relativas a realizar la aportación del cinco por ciento …
 *    por lo que la constancia que se emite es sin adeudo.»
 *
 * La frase que DECIDE es «la constancia que se emite es sin adeudo» / «con
 * adeudo»; «(no) se encuentra al corriente» se usa como respaldo. El orden
 * importa: «no se encuentra al corriente» contiene «se encuentra al corriente»,
 * así que lo negativo se pregunta PRIMERO o se contesta al revés.
 *
 * Todo lo que se extrae sale del documento. Nada se deduce ni se completa:
 * si una pieza no está, se devuelve undefined y el motor lo deja en blanco.
 */
import type { Sentido } from './types';

/** Quita acentos y baja a minúsculas, para comparar sin sorpresas. */
function normalizar(s: string): string {
  return (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/**
 * El SENTIDO fiscal de la constancia del Infonavit.
 * `undefined` si el texto no lo dice con claridad: vale más dejarlo en blanco
 * que afirmar que un patrón está al corriente cuando no se entendió el papel.
 */
export function mapearSentidoInfonavit(texto: string): Sentido | undefined {
  const t = normalizar(texto);

  // 1) La frase que decide, tal como la escribe el Instituto.
  if (/constancia\s+que\s+se\s+emite\s+es\s+con\s+adeudo/.test(t)) return 'NEGATIVA';
  if (/constancia\s+que\s+se\s+emite\s+es\s+sin\s+adeudo/.test(t)) return 'SIN_ADEUDOS';

  // 2) Variantes más sueltas de lo mismo.
  if (/\bes\s+con\s+adeudo/.test(t)) return 'NEGATIVA';
  if (/\bes\s+sin\s+adeudo/.test(t)) return 'SIN_ADEUDOS';

  // 3) Respaldo: «(no) se encuentra al corriente». LO NEGATIVO PRIMERO, porque
  //    la frase negativa contiene a la positiva.
  if (/\bno\s+se\s+encuentra\s+al\s+corriente/.test(t)) return 'NEGATIVA';
  if (/\bse\s+encuentra\s+al\s+corriente/.test(t)) return 'SIN_ADEUDOS';

  return undefined;
}

/** El folio del Instituto, p. ej. «0002251889/2026». */
export function folioInfonavit(texto: string): string | undefined {
  const m = /folio:\s*(\d{4,}\s*\/\s*\d{4})/i.exec(texto || '');
  return m ? m[1].replace(/\s+/g, '') : undefined;
}

/** El RFC que trae la constancia, para cotejarlo contra el de la empresa. */
export function rfcInfonavit(texto: string): string | undefined {
  const m = /\brfc:\s*([A-Za-z&Ññ]{3,4}\d{6}[A-Za-z\d]{3})\b/i.exec(texto || '');
  return m ? m[1].toUpperCase() : undefined;
}

const MESES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

/**
 * La fecha de expedición en AAAA-MM-DD, desde «a 28 de Noviembre de 2026».
 *
 * Se arma como TEXTO, sin pasar por `new Date(...)`: es una fecha FISCAL y
 * convertirla a la zona del servidor la correría un día. (Render corre en UTC;
 * México es UTC-6.)
 */
export function fechaInfonavit(texto: string): string | undefined {
  const t = normalizar(texto);
  const m = /\b(\d{1,2})\s+de\s+([a-z]+)\s+de\s+(\d{4})\b/.exec(t);
  if (!m) return undefined;
  const mes = MESES.indexOf(m[2]);
  if (mes < 0) return undefined;
  const dia = Number(m[1]);
  if (!(dia >= 1 && dia <= 31)) return undefined;
  return `${m[3]}-${String(mes + 1).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

/**
 * Hasta cuándo vale, en AAAA-MM-DD. El propio documento lo dice:
 * «tiene una vigencia de 30 días a partir de la fecha de su expedición».
 *
 * Se cuenta en UTC a propósito: así «+30 días» son 30 días de calendario y no
 * 29 o 31 según el horario del servidor.
 */
export function vigenciaInfonavit(fechaExpedicion?: string): string | undefined {
  if (!fechaExpedicion || !/^\d{4}-\d{2}-\d{2}$/.test(fechaExpedicion)) return undefined;
  const [a, m, d] = fechaExpedicion.split('-').map(Number);
  const t = Date.UTC(a, m - 1, d) + 30 * 24 * 60 * 60 * 1000;
  return new Date(t).toISOString().slice(0, 10);
}

/** Cuántos trabajadores activos reporta, y de qué bimestre. */
export function trabajadoresInfonavit(texto: string): { activos?: number; bimestre?: string } {
  const t = normalizar(texto);
  const n = /cuenta\s+con\s+(\d+)\s+trabajador/.exec(t);
  const b = /al\s+(\d+)(?:to|do|ro|er|vo|mo)?\.?\s*bimestre\s+de\s+(\d{4})/.exec(t);
  return {
    activos: n ? Number(n[1]) : undefined,
    bimestre: b ? `${b[1]}° bimestre de ${b[2]}` : undefined,
  };
}

/**
 * ¿El 400 es el ANTI-BOT del portal, y no una credencial equivocada?
 *
 * El Infonavit tiene Akamai delante. Cuando bloquea la IP de salida del
 * proveedor, la respuesta es un 400 que dice que no se pudo iniciar sesión —
 * con las credenciales correctas—. Mandar al usuario a revisar una contraseña
 * que está bien es la peor manera de gastarle la tarde: esto va a BLOCKED
 * («vuelve a intentar más tarde»), no a ERROR.
 */
export function esBloqueoDelPortal(mensaje: string): boolean {
  const t = normalizar(mensaje);
  return /no\s+se\s+pudo\s+iniciar\s+sesion\s+en\s+el\s+portal/.test(t)
      || /\bakamai\b/.test(t)
      || /access\s+denied/.test(t);
}

/** Resumen legible para la bitácora. Sin secretos, nunca. */
export function observacionesInfonavit(texto: string): string {
  const { activos, bimestre } = trabajadoresInfonavit(texto);
  const partes: string[] = [];
  const f = fechaInfonavit(texto);
  const v = vigenciaInfonavit(f);
  if (v) partes.push(`Vigente hasta ${v.split('-').reverse().join('/')} (30 días)`);
  if (activos != null) {
    partes.push(`${activos} trabajador${activos === 1 ? '' : 'es'} activo${activos === 1 ? '' : 's'}`
      + (bimestre ? ` al ${bimestre}` : ''));
  }
  return partes.join(' · ');
}
