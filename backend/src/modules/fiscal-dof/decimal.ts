/**
 * Aritmetica exacta minima para los importes del DOF (4 decimales, porcentajes
 * con 2). Escala fija de 6 decimales sobre BigInt: nunca pasa por float.
 *
 * Es local a este modulo a proposito: la de Produccion (unidades.ts) vive en un
 * modulo opcional y Contabilidad no debe depender de el.
 */
export const ESCALA = 6;
const F = 10n ** BigInt(ESCALA);

/** "3.4698" | "1,234.5" | "47.12" -> BigInt a escala 6. Lanza si no es numero. */
export function aMicro(v: string | number): bigint {
  const s = String(v).trim().replace(/,/g, '');
  const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) throw new Error(`No es un numero: «${v}»`);
  const frac = (m[3] || '').padEnd(ESCALA + 1, '0');
  let n = BigInt(m[2]) * F + BigInt(frac.slice(0, ESCALA));
  if (Number(frac[ESCALA]) >= 5) n += 1n;          // redondeo al 6o decimal
  return m[1] ? -n : n;
}

/** BigInt a escala 6 -> texto con `dec` decimales (redondeo mitad arriba). */
export function deMicro(n: bigint, dec = ESCALA): string {
  const neg = n < 0n; let a = neg ? -n : n;
  if (dec < ESCALA) {
    const d = 10n ** BigInt(ESCALA - dec);
    a = (a + d / 2n) / d;
    const f = 10n ** BigInt(dec);
    const ent = a / f; const fr = (a % f).toString().padStart(dec, '0');
    return `${neg && a !== 0n ? '-' : ''}${ent}${dec ? '.' + fr : ''}`;
  }
  const ent = a / F; const fr = (a % F).toString().padStart(ESCALA, '0');
  return `${neg ? '-' : ''}${ent}.${fr}`;
}

/** a × b, los dos a escala 6. */
export const mul = (a: bigint, b: bigint): bigint => {
  const p = a * b; const r = p % F;
  return p / F + (r * 2n >= F ? 1n : (r * 2n <= -F ? -1n : 0n));
};

export const abs = (a: bigint): bigint => (a < 0n ? -a : a);

/** ¿Es un decimal valido con a lo mas `maxDec` decimales y no negativo? */
export function esDecimal(v: unknown, maxDec = 6): boolean {
  return typeof v === 'string' || typeof v === 'number'
    ? new RegExp(`^\\d+(\\.\\d{1,${maxDec}})?$`).test(String(v).trim())
    : false;
}
