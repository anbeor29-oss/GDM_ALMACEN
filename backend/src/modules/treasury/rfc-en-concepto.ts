/**
 * EL RFC QUE EL BANCO YA ESCRIBIÓ EN EL CONCEPTO.
 *
 * Muchos SPEI traen el RFC del ordenante o del beneficiario dentro del texto
 * del movimiento:
 *
 *   «SPEI RECIBIDO BANORTE / PIN010101AA1 / PINTURAS DILAN SA DE CV / REF 4471»
 *
 * Hasta ahora ese dato se tiraba al leer el archivo, y sin él la regla de
 * seguridad del RFC (especificación V1.2, §4.2) no puede actuar nunca: compara
 * el RFC del banco contra el del libro, y el del banco no existía.
 *
 * ── ESTO NO ES ADIVINAR, Y LA DIFERENCIA IMPORTA ──────────────────────────
 * La especificación prohíbe inventar un RFC (§3.2): «si no existe RFC, dejarlo
 * vacío; nunca inventarlo ni asignar el RFC de la empresa por defecto».
 *
 * Aquí no se infiere nada: se LEE un RFC que está escrito, con su formato
 * oficial completo, y si no está escrito se devuelve null. Un RFC tiene una
 * forma muy concreta —3 o 4 letras, seis dígitos que son una FECHA, y tres
 * caracteres de homoclave— y eso es lo que se exige. No vale «parecido».
 *
 * ── LO QUE SE DESCARTA A PROPÓSITO ────────────────────────────────────────
 * · El RFC de la propia empresa. En un SPEI recibido el banco suele escribir
 *   los dos lados; quedarse con el nuestro convertiría la regla de seguridad en
 *   un generador de falsos desempates.
 * · Los RFC genéricos del SAT (XAXX / XEXX). No identifican a nadie.
 * · Más de un RFC distinto en el mismo concepto: no se puede saber cuál es la
 *   contraparte, así que se deja vacío y lo decide una persona.
 */

import { query } from '../../config/database';

/* 3 letras (moral) o 4 (física), AAMMDD, y 3 de homoclave. El `&` y la `Ñ` son
 * válidos en la parte alfabética de una razón social. */
const RX_RFC = /\b([A-ZÑ&]{3,4})(\d{6})([A-Z0-9]{3})\b/g;

/** Los que el SAT usa para «público en general» y extranjeros: no son nadie. */
const GENERICOS = new Set(['XAXX010101000', 'XEXX010101000']);

/** ¿Los seis dígitos son una fecha de verdad? Es lo que separa un RFC de un folio. */
function fechaPlausible(aammdd: string): boolean {
  const mm = Number(aammdd.slice(2, 4));
  const dd = Number(aammdd.slice(4, 6));
  if (mm < 1 || mm > 12) return false;
  if (dd < 1 || dd > 31) return false;
  /* Sin año no se puede saber si febrero tuvo 29, y no hace falta: lo que se
   * quiere es descartar «123456789012», no validar un acta de nacimiento. */
  const diasDelMes = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mm - 1];
  return dd <= diasDelMes;
}

export interface RfcHallado {
  rfc: string;
  /** Dónde empezaba, por si alguna vez hace falta resaltarlo en pantalla. */
  desde: number;
}

/** Todos los RFC bien formados que aparecen escritos en un texto. */
export function rfcsEnTexto(texto?: string | null): RfcHallado[] {
  const t = String(texto || '').toUpperCase();
  if (!t) return [];
  const fuera: RfcHallado[] = [];
  RX_RFC.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = RX_RFC.exec(t)) !== null) {
    if (!fechaPlausible(m[2])) continue;
    fuera.push({ rfc: m[1] + m[2] + m[3], desde: m.index });
  }
  return fuera;
}

/**
 * El RFC de la CONTRAPARTE de un movimiento bancario, o null.
 *
 * @param concepto   El texto del movimiento, tal como lo mandó el banco.
 * @param rfcPropio  El de la empresa dueña de la cuenta, para no quedárselo.
 */
export function rfcContraparteDeConcepto(
  concepto?: string | null, rfcPropio?: string | null,
): string | null {
  const propio = String(rfcPropio || '').trim().toUpperCase();
  const candidatos = Array.from(new Set(
    rfcsEnTexto(concepto).map((h) => h.rfc)
      .filter((r) => r !== propio && !GENERICOS.has(r)),
  ));
  /* Cero: el banco no lo mandó. Dos o más: no se sabe cuál es la contraparte.
   * En los dos casos, vacío — que es exactamente lo que pide la especificación
   * cuando no hay certeza. */
  return candidatos.length === 1 ? candidatos[0] : null;
}

/* ── Lo que sigue toca la base: releer conceptos ya cargados y capturar a mano ── */

export interface ResultadoDeteccion {
  revisados: number;
  encontrados: number;
  /** Los que ya tenían RFC y no se tocan. */
  yaTenian: number;
}

/**
 * Relee los conceptos de un estado YA CARGADO y llena los RFC que falten.
 *
 * Hace falta porque la lectura al cargar sólo sirve para los estados nuevos, y
 * los que ya están en la base se quedarían sin RFC para siempre: la regla de
 * seguridad del cotejo no tendría con qué trabajar justo en los meses que ya se
 * usan.
 *
 * SÓLO LLENA LOS VACÍOS. Un RFC capturado a mano es una decisión de alguien y
 * no se pisa con el resultado de una expresión regular.
 */
export async function detectarRfcDeEstado(
  companyId: string, estadoId: string,
): Promise<ResultadoDeteccion> {
  const rfcPropio = (await query<any>(
    'SELECT rfc FROM companies WHERE id=$1', [companyId])).rows[0]?.rfc || null;

  const movs = (await query<any>(
    `SELECT id, concepto, rfc_contraparte FROM bancos_movimientos
      WHERE company_id=$1 AND estado_id=$2`, [companyId, estadoId])).rows;

  let encontrados = 0, yaTenian = 0;
  for (const m of movs) {
    if (m.rfc_contraparte) { yaTenian++; continue; }
    const rfc = rfcContraparteDeConcepto(m.concepto, rfcPropio);
    if (!rfc) continue;
    await query(
      `UPDATE bancos_movimientos SET rfc_contraparte=$3
        WHERE id=$1 AND company_id=$2 AND rfc_contraparte IS NULL`,
      [m.id, companyId, rfc]);
    encontrados++;
  }
  return { revisados: movs.length, encontrados, yaTenian };
}

/**
 * Captura o borra a mano el RFC de un movimiento.
 *
 * Para los bancos que no lo mandan, que hoy son casi todos. Se valida el
 * formato: guardar «PROVEEDOR X» en una columna de RFC haría que el cotejo la
 * comparara como si fuera uno.
 */
export async function ponerRfcManual(
  companyId: string, movimientoId: string, rfc: string | null,
): Promise<string | null> {
  const limpio = String(rfc || '').trim().toUpperCase();
  if (limpio) {
    const hallados = rfcsEnTexto(limpio);
    if (hallados.length !== 1 || hallados[0].rfc !== limpio) {
      throw new Error(`«${limpio}» no tiene forma de RFC.`);
    }
  }
  const r = await query(
    `UPDATE bancos_movimientos SET rfc_contraparte=$3 WHERE id=$1 AND company_id=$2`,
    [movimientoId, companyId, limpio || null]);
  if (!r.rowCount) throw new Error('No se encontró ese movimiento.');
  return limpio || null;
}
