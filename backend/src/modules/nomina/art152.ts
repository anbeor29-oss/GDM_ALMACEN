/**
 * art152 — ¿Se actualizan las tarifas del ISR de sueldos y salarios?
 *
 * LISR art. 152, último párrafo (texto vigente, última reforma DOF 13/11/2026), en
 * relación con el art. 96:
 *
 *   «Cuando la inflación observada acumulada desde el último mes que se utilizó en el
 *   cálculo de la última actualización de las cantidades establecidas en moneda
 *   nacional de las tarifas contenidas en este artículo y en el artículo 96 de esta
 *   Ley, exceda del 10%, dichas cantidades se actualizarán por el periodo comprendido
 *   desde el último mes que se utilizó en el cálculo de la última actualización y
 *   hasta el último mes del ejercicio en el que se exceda el porcentaje citado. […]
 *   Dicha actualización entrará en vigor a partir del 1 de enero del ejercicio
 *   siguiente en el que se haya presentado el mencionado incremento.»
 *
 * Mientras NO se exceda, las tarifas del año anterior se CONSERVAN tal cual: ni
 * límites, ni cuotas fijas, ni porcentajes se mueven, y no hay factor automático.
 *
 * ÚLTIMA ACTUALIZACIÓN: la que rige desde el 01/01/2026 (Anexo 8 de la RMF 2026,
 * DOF 28/12/2025). La tarifa mensual y la anual de 2026 son, renglón por renglón y
 * al centavo, las de 2023 × 1.1321 (64 cifras cotejadas el 29/12/2026), y 1.1321 =
 * INPC de noviembre de 2025 (142.645, DOF 10/12/2025) ÷ INPC de noviembre de 2022
 * (125.997, DOF 09/12/2022), los mismos índices que la RMF 2026 cita para sus
 * actualizaciones (p. ej. regla 2.13.17). Por eso el «último mes utilizado» es
 * NOVIEMBRE DE 2025.
 *
 * Todo exacto con BigInt: un 10.0001 % no es un 10 %.
 */

export interface MesInpc { anio: number; mes: number; valor: string }

export const ULTIMA_ACTUALIZACION = {
  /** Ejercicio desde el que rigen las tarifas actualizadas. */
  vigenteDesde: 2026,
  /** Último mes que se utilizó en el cálculo (base para medir el 10 %). */
  inpcBase: { anio: 2025, mes: 11, valor: '142.645' } as MesInpc,
  inpcAnterior: { anio: 2022, mes: 11, valor: '125.997' } as MesInpc,
  factor: '1.1321',
  fuente: 'Anexo 8 de la RMF 2026 (DOF 28/12/2025): tarifas 2023 × 1.1321; 1.1321 = INPC nov-2025 142.645 (DOF 10/12/2025) ÷ INPC nov-2022 125.997 (DOF 09/12/2022).',
};

export const FUNDAMENTO_152 = 'LISR art. 152, último párrafo, en relación con el art. 96 (texto vigente, última reforma DOF 13/11/2026).';

const ESC = 6n;
const F = 10n ** ESC;
function aEntero(v: string): bigint {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(String(v ?? '').trim());
  if (!m) throw new Error(`INPC inválido: «${v}»`);
  const fr = (m[2] || '').padEnd(Number(ESC), '0').slice(0, Number(ESC));
  return BigInt(m[1]) * F + BigInt(fr);
}

/** ¿actual excede en MÁS del 10 % a base? Estricto: «exceda del 10%». */
export function excede10(base: string, actual: string): boolean {
  return aEntero(actual) * 100n > aEntero(base) * 110n;
}

/** Inflación acumulada en %, a 4 decimales (redondeo a la mitad hacia arriba). */
export function inflacionAcumulada(base: string, actual: string): string {
  const b = aEntero(base), a = aEntero(actual);
  // (a/b − 1) × 100 con 4 decimales → entero en diezmilésimas de punto.
  const num = (a - b) * 100n * 10000n;
  const neg = num < 0n;
  const abs = neg ? -num : num;
  const q = (abs * 2n + b) / (2n * b);
  const s = `${q / 10000n}.${(q % 10000n).toString().padStart(4, '0')}`;
  return neg ? `-${s}` : s;
}

/** Factor hasta el diezmilésimo, TRUNCADO (forma en que la RMF lo publica, p. ej. 1.1321). */
export function factorActualizacion(base: string, reciente: string): string {
  const q = (aEntero(reciente) * 10000n) / aEntero(base);
  return `${q / 10000n}.${(q % 10000n).toString().padStart(4, '0')}`;
}

const clave = (m: { anio: number; mes: number }) => m.anio * 12 + (m.mes - 1);

export interface ResultadoArt152 {
  ejercicio: number;
  /** true = el art. 152 manda actualizar las tarifas para este ejercicio. */
  procede: boolean;
  /** Se tiene el INPC de TODOS los meses que importan (base+1 … diciembre del año anterior). */
  completo: boolean;
  base: MesInpc;
  /** Último INPC disponible del periodo y la inflación acumulada hasta él. */
  ultimo: MesInpc | null;
  inflacionUltimo: string | null;
  /** Primer mes en que se excedió el 10 % (si se excedió). */
  primerExceso: MesInpc | null;
  /** Si procede: factor = INPC de noviembre del año anterior ÷ INPC base. */
  factor: string | null;
  explicacion: string;
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const nombre = (m: MesInpc) => `${MESES[m.mes - 1]} de ${m.anio}`;

/**
 * ¿Procede actualizar las tarifas que regirán en `ejercicio`?
 *
 * Mira el INPC desde el mes siguiente a la base hasta diciembre de `ejercicio − 1`:
 * si algún mes excede del 10 % sobre la base, la actualización entra el 1 de enero
 * de `ejercicio` y el factor es el INPC de noviembre de `ejercicio − 1` (el «mes
 * inmediato anterior al más reciente del periodo») entre el de la base. Si el
 * exceso se dio ANTES de `ejercicio − 1`, la actualización ya debió entrar un año
 * antes: también se reporta como procedente (la tabla está atrasada).
 */
export function evaluarArt152(ejercicio: number, serie: MesInpc[], base: MesInpc = ULTIMA_ACTUALIZACION.inpcBase): ResultadoArt152 {
  const desde = clave(base) + 1;
  const hasta = clave({ anio: ejercicio - 1, mes: 12 });
  const periodo = serie
    .filter((m) => clave(m) >= desde && clave(m) <= hasta)
    .sort((x, y) => clave(x) - clave(y));
  const completo = hasta < desde || periodo.length === hasta - desde + 1;
  const ultimo = periodo.length ? periodo[periodo.length - 1] : null;
  const primerExceso = periodo.find((m) => excede10(base.valor, m.valor)) || null;
  const nov = serie.find((m) => m.anio === ejercicio - 1 && m.mes === 11) || null;
  const procede = !!primerExceso;
  const inflacionUltimo = ultimo ? inflacionAcumulada(base.valor, ultimo.valor) : null;
  let explicacion: string;
  if (ejercicio <= ULTIMA_ACTUALIZACION.vigenteDesde) {
    explicacion = `Las tarifas de ${ejercicio} son las publicadas para ese año (la última actualización rige desde ${ULTIMA_ACTUALIZACION.vigenteDesde}).`;
  } else if (procede) {
    explicacion = `La inflación acumulada desde ${nombre(base)} excedió el 10 % en ${nombre(primerExceso!)} `
      + `(${inflacionAcumulada(base.valor, primerExceso!.valor)} %): el art. 152 manda actualizar las tarifas para ${ejercicio}`
      + (nov ? ` con el factor ${factorActualizacion(base.valor, nov.valor)} (INPC de noviembre de ${ejercicio - 1} ÷ INPC base).` : '.');
  } else if (!ultimo) {
    explicacion = `No hay INPC posterior a ${nombre(base)} en la base: no se puede medir la inflación acumulada.`;
  } else {
    explicacion = `La inflación acumulada desde ${nombre(base)} hasta ${nombre(ultimo)} es de ${inflacionUltimo} %, `
      + `no excede del 10 %: las tarifas de ${ejercicio} son las mismas que las de ${ejercicio - 1}`
      + (completo ? '.' : ` (faltan en la base los INPC posteriores a ${nombre(ultimo)}; para pasar del 10 % el índice tendría que superar ${umbral(base.valor)}).`);
  }
  return {
    ejercicio, procede, completo, base, ultimo, inflacionUltimo, primerExceso,
    factor: procede && nov ? factorActualizacion(base.valor, nov.valor) : null,
    explicacion,
  };
}

/** INPC que habría que rebasar para exceder el 10 % (base × 1.10, a 3 decimales). */
export function umbral(base: string): string {
  const u = aEntero(base) * 110n / 100n;          // escala F
  const milesimas = (u + 500n) / 1000n;           // a 3 decimales
  return `${milesimas / 1000n}.${(milesimas % 1000n).toString().padStart(3, '0')}`;
}
