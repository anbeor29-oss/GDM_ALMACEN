/**
 * isn — el Impuesto Sobre Nómina, en cuentas puras.
 *
 * QUIÉN LO PAGA
 * La EMPRESA, al estado donde se prestó el servicio. No se le descuenta al
 * trabajador, no va en el CFDI y no mueve el neto. Es un costo más de la nómina
 * y un pasivo hasta que se entera.
 *
 * DE DÓNDE SALE LA TASA
 * De lo que capturó la empresa en Nómina → Parámetros. Cada estado fija la suya
 * y decide qué conceptos no grava; NEXO no trae ninguna puesta. Un estado con
 * trabajadores y sin tasa NO se calcula con la de otro: se dice cuál falta.
 *
 * SOBRE QUÉ SE CALCULA
 *   lo pagado en el periodo (gravado + exento de ISR)
 *   − los conceptos que la empresa marcó como no gravados por su estado
 *   − las faltas y las incapacidades, que son días que la empresa no pagó
 *
 * El exento de ISR sí entra: la exención del Art. 93 de la LISR es del impuesto
 * del trabajador y no dice nada de este otro.
 *
 * Los importes se suman y se multiplican en centavos enteros, y el redondeo es
 * uno solo, por estado: redondear trabajador por trabajador y sumar deja una
 * cifra que no es la tasa por la base.
 */
import { ValidationError } from '../../middleware/errorHandler';
import { fechaMx } from '../../utils/fecha-mx';
import { PERCEPCIONES } from './motor';
import { ASIMILADO } from './claves-sat';

/** Las 32 entidades, con su clave del catálogo c_Estado del SAT. */
export const ESTADOS_MX: ReadonlyArray<{ clave: string; nombre: string }> = [
  { clave: 'AGU', nombre: 'Aguascalientes' },
  { clave: 'BCN', nombre: 'Baja California' },
  { clave: 'BCS', nombre: 'Baja California Sur' },
  { clave: 'CAM', nombre: 'Campeche' },
  { clave: 'CHP', nombre: 'Chiapas' },
  { clave: 'CHH', nombre: 'Chihuahua' },
  { clave: 'CMX', nombre: 'Ciudad de México' },
  { clave: 'COA', nombre: 'Coahuila' },
  { clave: 'COL', nombre: 'Colima' },
  { clave: 'DUR', nombre: 'Durango' },
  { clave: 'MEX', nombre: 'Estado de México' },
  { clave: 'GUA', nombre: 'Guanajuato' },
  { clave: 'GRO', nombre: 'Guerrero' },
  { clave: 'HID', nombre: 'Hidalgo' },
  { clave: 'JAL', nombre: 'Jalisco' },
  { clave: 'MIC', nombre: 'Michoacán' },
  { clave: 'MOR', nombre: 'Morelos' },
  { clave: 'NAY', nombre: 'Nayarit' },
  { clave: 'NLE', nombre: 'Nuevo León' },
  { clave: 'OAX', nombre: 'Oaxaca' },
  { clave: 'PUE', nombre: 'Puebla' },
  { clave: 'QUE', nombre: 'Querétaro' },
  { clave: 'ROO', nombre: 'Quintana Roo' },
  { clave: 'SLP', nombre: 'San Luis Potosí' },
  { clave: 'SIN', nombre: 'Sinaloa' },
  { clave: 'SON', nombre: 'Sonora' },
  { clave: 'TAB', nombre: 'Tabasco' },
  { clave: 'TAM', nombre: 'Tamaulipas' },
  { clave: 'TLA', nombre: 'Tlaxcala' },
  { clave: 'VER', nombre: 'Veracruz' },
  { clave: 'YUC', nombre: 'Yucatán' },
  { clave: 'ZAC', nombre: 'Zacatecas' },
];

const NOMBRE_ESTADO = new Map(ESTADOS_MX.map((e) => [e.clave, e.nombre]));

/** El nombre del estado, o su clave si no está en el catálogo. */
export function nombreEstado(clave: string): string {
  return NOMBRE_ESTADO.get(clave) || clave;
}

/**
 * Los pagos a asimilados a salarios llevan su propia marca dentro de la lista de lo
 * que el estado no grava. Se reconocen por la clave 046 del SAT o por el periodo: los
 * recibos anteriores al 28/12/2026 traen cualquier clave.
 */
export const ASIMILADOS = 'ASIMILADOS';

/**
 * Lo que se puede marcar como no gravado. El sueldo no está: es la base misma
 * del impuesto. Los viáticos sin comprobar (`050NC`) tampoco aparecen aparte,
 * porque en el recibo quedan con la clave 050.
 */
export const EXCLUIBLES: ReadonlyArray<{ clave: string; nombre: string }> = [
  { clave: ASIMILADOS, nombre: 'Pagos a asimilados a salarios' },
  ...PERCEPCIONES
    .filter((p) => p.clave !== '050NC')
    .map((p) => ({ clave: p.clave, nombre: p.clave === '050' ? 'Viáticos' : p.nombre }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
];

/** Deducciones que son días NO pagados, no un descuento de lo pagado. */
const DIAS_NO_PAGADOS = new Set(['020', '006']);   // faltas · incapacidad

/* ═════════════════════ LO QUE SE CAPTURA ═════════════════════ */

/**
 * La tasa, como texto con dos decimales: «3» y «3.0» quedan en «3.00».
 *
 * Se valida como TEXTO y no como número porque la forma es la regla: un entero y
 * hasta dos decimales. `Number('3,00')` es NaN y `Number('')` es 0, y ninguno de
 * los dos es lo que se quiso escribir.
 */
export function leerTasa(v: unknown): string {
  const s = String(v ?? '').trim().replace(/\s*%$/, '');
  if (!s) throw new ValidationError('Falta la tasa del impuesto sobre nómina.');
  if (!/^\d(\.\d{1,2})?$/.test(s)) {
    throw new ValidationError(
      `Revisa la tasa: «${s}» no se puede usar. Lleva un entero y dos decimales, ` +
      'con punto, de 0.00 a 9.99. Tres por ciento se escribe 3.00.'
    );
  }
  const [entero, decimales = ''] = s.split('.');
  return `${entero}.${decimales.padEnd(2, '0')}`;
}

export function leerEstado(v: unknown): string {
  const s = String(v ?? '').trim().toUpperCase();
  if (!s) throw new ValidationError('Elige el estado.');
  if (!NOMBRE_ESTADO.has(s)) {
    throw new ValidationError(`«${s}» no es un estado del catálogo del SAT. Elígelo de la lista.`);
  }
  return s;
}

/** Las claves que el estado no grava, sin repetir y en un orden fijo. */
export function leerExcluye(v: unknown): string[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new ValidationError('Los conceptos que no se gravan van en una lista.');
  const conocidas = new Set(EXCLUIBLES.map((e) => e.clave));
  const limpias = [...new Set(v.map((x) => String(x ?? '').trim().toUpperCase()).filter(Boolean))];
  const rara = limpias.find((c) => !conocidas.has(c));
  if (rara) {
    throw new ValidationError(
      rara === '001'
        ? 'El sueldo no se puede dejar fuera: es la base del impuesto. Si en tu estado no se causa, captura la tasa en 0.00.'
        : `«${rara}» no es un concepto de percepción de la nómina.`
    );
  }
  return limpias.sort();
}

/* ═════════════════════ LA CUENTA ═════════════════════ */

export interface TasaIsn {
  estado: string;
  /** Porcentaje con dos decimales, como texto: '3.00'. */
  tasa: string;
  desde: string;
  excluye: string[];
}

export interface ReciboParaIsn {
  /** Estado donde presta el servicio (c_Estado); null si el expediente no lo dice. */
  estado: string | null;
  percepciones: Array<{ clave: string; gravado?: unknown; exento?: unknown }>;
  deducciones: Array<{ clave: string; importe?: unknown }>;
  /** Es un pago de un periodo de asimilados a salarios. */
  asimilado?: boolean;
}

export interface RenglonIsn {
  estado: string;
  nombre: string;
  tasa: string;
  trabajadores: number;
  percepciones: number;
  noGravado: number;
  noPagado: number;
  base: number;
  impuesto: number;
}

export interface ResultadoIsn {
  renglones: RenglonIsn[];
  base: number;
  impuesto: number;
  /** Lo que quedó fuera de la cuenta y por qué, en palabras. */
  avisos: string[];
}

const centavos = (v: unknown): bigint => {
  const n = Number(v);
  return Number.isFinite(n) ? BigInt(Math.round(n * 100)) : 0n;
};
const pesosDe = (c: bigint): number => Number(c) / 100;

/** 3.00 % de una base en centavos, con el medio centavo hacia arriba. */
export function impuestoDe(baseEnCentavos: bigint, tasa: string): bigint {
  const centesimas = BigInt(leerTasa(tasa).replace('.', ''));   // '3.00' → 300
  if (baseEnCentavos <= 0n) return 0n;
  return (baseEnCentavos * centesimas + 5000n) / 10000n;
}

/** Cómo se llega de lo pagado a la base, para UN recibo. En centavos. */
export function baseDelRecibo(r: ReciboParaIsn, excluye: string[]) {
  const fuera = new Set(excluye);
  const sinAsimilados = fuera.has(ASIMILADOS);
  let percepciones = 0n;
  let noGravado = 0n;
  for (const p of r.percepciones || []) {
    const importe = centavos(p.gravado) + centavos(p.exento);
    if (importe <= 0n) continue;
    percepciones += importe;
    const esAsimilado = r.asimilado || p.clave === ASIMILADO.clave;
    if (fuera.has(p.clave) || (sinAsimilados && esAsimilado)) noGravado += importe;
  }
  let noPagado = 0n;
  for (const d of r.deducciones || []) {
    if (!DIAS_NO_PAGADOS.has(d.clave)) continue;
    const importe = centavos(d.importe);
    if (importe > 0n) noPagado += importe;
  }
  /* Los días no pagados bajan la base hasta cero, nunca más: con todo lo demás
   * excluido podrían pasar de lo que queda y devolver impuesto. */
  const queda = percepciones - noGravado;
  if (noPagado > queda) noPagado = queda;
  return { percepciones, noGravado, noPagado, base: queda - noPagado };
}

/**
 * El estado de quien no lo tiene en su expediente.
 *
 * Sólo se deduce cuando no hay de dónde equivocarse: la empresa capturó la tasa
 * de UN estado y ningún trabajador del periodo es de otro.
 */
function estadoPorDescarte(recibos: ReciboParaIsn[], tasas: TasaIsn[]): string | null {
  if (tasas.length !== 1) return null;
  const unico = tasas[0].estado;
  return recibos.some((r) => r.estado && r.estado !== unico) ? null : unico;
}

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

/**
 * El impuesto del periodo, por estado.
 *
 * @param tasas      la vigente de cada estado a la fecha de pago
 * @param capturadas cuántas tiene la empresa en total, vigentes o no: es lo que
 *                   distingue «no has capturado ninguna» de «empiezan después»
 */
export function calcularIsn(
  recibos: ReciboParaIsn[],
  tasas: TasaIsn[],
  ctx: { capturadas: number; fechaPago: string },
): ResultadoIsn {
  const conPago = recibos.filter((r) => (r.percepciones || []).length > 0);
  const vacio = { renglones: [], base: 0, impuesto: 0 };

  if (conPago.length === 0) return { ...vacio, avisos: [] };
  if (tasas.length === 0) {
    return {
      ...vacio,
      avisos: [
        ctx.capturadas > 0
          ? `Este periodo no lleva impuesto sobre nómina: las tasas capturadas empiezan después de su fecha de pago (${fechaMx(ctx.fechaPago)}).`
          : 'Este periodo no lleva impuesto sobre nómina: falta capturar la tasa de tu estado en Nómina → Parámetros.',
      ],
    };
  }

  const porEstado = new Map(tasas.map((t) => [t.estado, t]));
  const deducido = estadoPorDescarte(conPago, tasas);
  const suma = new Map<string, {
    trabajadores: number; percepciones: bigint; noGravado: bigint; noPagado: bigint; base: bigint;
  }>();
  const sinTasa = new Map<string, number>();
  let sinEstado = 0;

  for (const r of conPago) {
    const estado = r.estado || deducido;
    if (!estado) { sinEstado++; continue; }
    const t = porEstado.get(estado);
    if (!t) { sinTasa.set(estado, (sinTasa.get(estado) || 0) + 1); continue; }
    const b = baseDelRecibo(r, t.excluye);
    const s = suma.get(estado)
      || { trabajadores: 0, percepciones: 0n, noGravado: 0n, noPagado: 0n, base: 0n };
    s.trabajadores++;
    s.percepciones += b.percepciones;
    s.noGravado += b.noGravado;
    s.noPagado += b.noPagado;
    s.base += b.base;
    suma.set(estado, s);
  }

  let base = 0n;
  let impuesto = 0n;
  const renglones: RenglonIsn[] = [...suma.entries()]
    .map(([estado, s]) => {
      const tasa = leerTasa(porEstado.get(estado)!.tasa);
      const imp = impuestoDe(s.base, tasa);
      base += s.base;
      impuesto += imp;
      return {
        estado, nombre: nombreEstado(estado), tasa,
        trabajadores: s.trabajadores,
        percepciones: pesosDe(s.percepciones),
        noGravado: pesosDe(s.noGravado),
        noPagado: pesosDe(s.noPagado),
        base: pesosDe(s.base),
        impuesto: pesosDe(imp),
      };
    })
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

  const avisos: string[] = [];
  for (const [estado, n] of [...sinTasa.entries()].sort()) {
    avisos.push(
      `Falta la tasa del impuesto sobre nómina de ${nombreEstado(estado)} ` +
      `(${plural(n, 'trabajador', 'trabajadores')}): su impuesto no está incluido. Se captura en Nómina → Parámetros.`
    );
  }
  if (sinEstado > 0) {
    avisos.push(
      `${plural(sinEstado, 'trabajador no tiene', 'trabajadores no tienen')} entidad federativa en su expediente: ` +
      'no se sabe a qué estado le toca su impuesto sobre nómina y no está incluido.'
    );
  }

  return { renglones, base: pesosDe(base), impuesto: pesosDe(impuesto), avisos };
}

/** Cómo se lee la partida en la póliza: con la base y la tasa, para rehacer la cuenta. */
export function conceptoDePoliza(r: RenglonIsn): string {
  const base = r.base.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `Impuesto sobre nómina ${r.nombre} ${r.tasa} % sobre ${base}`;
}
