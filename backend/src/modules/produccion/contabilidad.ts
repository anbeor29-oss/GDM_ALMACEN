/**
 * FASE 7 — LOS ASIENTOS DE PRODUCCION, sin base de datos.
 *
 * Aqui solo se arman los renglones y se revisa que cuadren. Que cuenta hace
 * cada papel lo decide la empresa en Contabilidad → Asignacion de cuentas →
 * Produccion: NINGUN numero de cuenta ni agrupador SAT esta escrito aqui.
 *
 * Decidido el 27/12/2026:
 *   - UNA POLIZA POR ORDEN, AL CERRARLA. Lleva todo lo de la orden: material,
 *     mano de obra, maquina y energia, lo que entro a terminados, la merma
 *     anormal y la variacion. Mientras la orden no se cierra, la contabilidad
 *     no la ve: el material sacado sigue en el almacen de materia prima.
 *   - COSTO DE VENTAS SOLO DE LO FABRICADO, una poliza por mes terminado.
 *   - LOS PUENTES SE SALDAN CADA MES contra la cuenta de gasto que elija la
 *     empresa. Lo que la produccion no absorbio se queda en el gasto, a la vista.
 *
 * Todo en CENTAVOS ENTEROS (bigint). La conexion convierte NUMERIC a float y
 * una suma de floats deja de cuadrar al centavo.
 */

export type Rol =
  | 'PROD_MP' | 'PROD_PEP' | 'PROD_TERM' | 'PROD_MO_APL' | 'PROD_IND_APL'
  | 'PROD_MERMA' | 'PROD_VARIACION' | 'PROD_COSTO_VENTA' | 'PROD_AJUSTE_TERM' | 'PROD_MO_GASTO' | 'PROD_IND_GASTO';

/** Los papeles, en el orden en que los ensena la pantalla de asignacion. */
export const ROLES: ReadonlyArray<{ rol: Rol; nombre: string; para: string; naturaleza: string }> = [
  { rol: 'PROD_MP', nombre: 'Almacén de materias primas', naturaleza: 'Activo',
    para: 'Se abona con el material que la orden sacó del almacén.' },
  { rol: 'PROD_PEP', nombre: 'Producción en proceso', naturaleza: 'Activo',
    para: 'Recibe el costo de la orden y lo entrega a terminados; al cerrar queda en cero.' },
  { rol: 'PROD_TERM', nombre: 'Almacén de producto terminado', naturaleza: 'Activo',
    para: 'Lo que entró al almacén: piezas buenas, subproductos y recuperables.' },
  { rol: 'PROD_MO_APL', nombre: 'Mano de obra aplicada (puente)', naturaleza: 'Puente',
    para: 'Se abona con las horas de gente cargadas a las órdenes; se salda cada mes.' },
  { rol: 'PROD_IND_APL', nombre: 'Indirectos aplicados (puente)', naturaleza: 'Puente',
    para: 'Se abona con la máquina y la energía cargadas a las órdenes; se salda cada mes.' },
  { rol: 'PROD_MERMA', nombre: 'Merma anormal', naturaleza: 'Resultado',
    para: 'Lo que se desperdició por encima de la tolerancia de la receta.' },
  { rol: 'PROD_VARIACION', nombre: 'Variación del periodo', naturaleza: 'Resultado',
    para: 'La diferencia que la última entrega no pudo absorber al cerrar.' },
  { rol: 'PROD_COSTO_VENTA', nombre: 'Costo de ventas de lo fabricado', naturaleza: 'Resultado',
    para: 'Lo que costó lo fabricado que se vendió en el mes.' },
  { rol: 'PROD_AJUSTE_TERM', nombre: 'Ajustes y mermas del almacén de terminados', naturaleza: 'Resultado',
    para: 'Lo fabricado que salió del almacén sin venderse (ajuste, merma, robo, dañado) menos lo que entró por ajuste.' },
  { rol: 'PROD_MO_GASTO', nombre: 'Gasto de sueldos contra el que se salda la mano de obra',
    naturaleza: 'Resultado', para: 'La nómina ya cargó el sueldo aquí; al saldar, se le resta lo que pasó al producto.' },
  { rol: 'PROD_IND_GASTO', nombre: 'Gasto de indirectos contra el que se salda la máquina y energía',
    naturaleza: 'Resultado', para: 'La depreciación y la luz ya están aquí; al saldar, se les resta lo que pasó al producto.' },
];

export const nombreRol = (r: Rol) => ROLES.find((x) => x.rol === r)?.nombre ?? r;

export interface Renglon { rol: Rol; cargo: bigint; abono: bigint; concepto: string }

const CERO = BigInt(0);
const CIEN = BigInt(100);

/** '1234.5' | '-0.07' | '12' → centavos. Mas de dos decimales es un error, no se redondea. */
export function centavos(v: string | null | undefined): bigint {
  const s = String(v ?? '0').trim();
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) throw new Error(`«${s}» no es un importe en pesos con dos decimales.`);
  const n = BigInt(m[2]) * CIEN + BigInt((m[3] || '').padEnd(2, '0') || '0');
  return m[1] ? -n : n;
}

/** Centavos → '1234.50'. */
export function pesos(c: bigint): string {
  const neg = c < CERO;
  const a = neg ? -c : c;
  return `${neg ? '-' : ''}${a / CIEN}.${String(a % CIEN).padStart(2, '0')}`;
}

/** Un renglon con el importe del lado que le toca; negativo, se va al otro. */
function lado(rol: Rol, importe: bigint, deCargo: boolean, concepto: string): Renglon | null {
  if (importe === CERO) return null;
  const cargoPositivo = deCargo ? importe > CERO : importe < CERO;
  const a = importe < CERO ? -importe : importe;
  return { rol, cargo: cargoPositivo ? a : CERO, abono: cargoPositivo ? CERO : a, concepto };
}

const sinNulos = (xs: Array<Renglon | null>) => xs.filter((x): x is Renglon => x !== null);

/** Suma de cargos y de abonos. */
export function totales(rs: Renglon[]) {
  return rs.reduce((t, r) => ({ cargos: t.cargos + r.cargo, abonos: t.abonos + r.abono }),
    { cargos: CERO, abonos: CERO });
}

/** Lanza si no cuadra. Una poliza descuadrada no se asienta nunca. */
export function exigirCuadre(rs: Renglon[]) {
  const t = totales(rs);
  if (t.cargos !== t.abonos) {
    throw new Error(`La póliza no cuadra: cargos ${pesos(t.cargos)} contra abonos ${pesos(t.abonos)}.`);
  }
}

/** Los papeles que la poliza usa y la empresa no ha asignado. */
export function rolesQueFaltan(rs: Renglon[], asignados: Partial<Record<Rol, unknown>>): Rol[] {
  return [...new Set(rs.map((r) => r.rol))].filter((r) => !asignados[r]);
}

// ===========================================================================
// 1. EL CIERRE DE UNA ORDEN
// ===========================================================================

/** Lo que guardo `orden_costos` al cerrar, leido como texto. */
export interface FotoCosto {
  material: string; mano_obra: string; maquina: string; energia: string; costo_real: string;
  valor_subproductos: string; valor_entregado_previo: string; costo_ultima_entrega: string;
  variacion: string; costo_merma_anormal: string;
}

export function asientoDeCierre(f: FotoCosto, folio: string): Renglon[] {
  const material = centavos(f.material);
  const manoObra = centavos(f.mano_obra);
  const indirectos = centavos(f.maquina) + centavos(f.energia);
  const real = centavos(f.costo_real);
  const terminados = centavos(f.valor_subproductos) + centavos(f.valor_entregado_previo)
    + centavos(f.costo_ultima_entrega);
  const merma = centavos(f.costo_merma_anormal);
  const variacion = centavos(f.variacion);

  /* Las dos igualdades de la foto. Si alguna no se cumple la foto esta mal y
   * contabilizarla pasaria el error al libro: se detiene aqui. */
  if (material + manoObra + indirectos !== real) {
    throw new Error(`La foto del costo de ${folio} no cuadra: material + mano de obra + máquina y energía `
      + `= ${pesos(material + manoObra + indirectos)}, y el costo real dice ${pesos(real)}.`);
  }
  if (terminados + merma + variacion !== real) {
    throw new Error(`La foto del costo de ${folio} no cuadra: lo que entró al almacén + merma anormal + `
      + `variación = ${pesos(terminados + merma + variacion)}, y el costo real dice ${pesos(real)}.`);
  }

  return sinNulos([
    lado('PROD_PEP', material, true, `${folio} · material consumido`),
    lado('PROD_MP', material, false, `${folio} · material consumido`),
    lado('PROD_PEP', manoObra, true, `${folio} · mano de obra aplicada`),
    lado('PROD_MO_APL', manoObra, false, `${folio} · mano de obra aplicada`),
    lado('PROD_PEP', indirectos, true, `${folio} · máquina y energía aplicadas`),
    lado('PROD_IND_APL', indirectos, false, `${folio} · máquina y energía aplicadas`),
    lado('PROD_TERM', terminados, true, `${folio} · entradas al almacén`),
    lado('PROD_MERMA', merma, true, `${folio} · merma anormal`),
    lado('PROD_VARIACION', variacion, true, `${folio} · variación al cerrar`),
    lado('PROD_PEP', real, false, `${folio} · costo de la orden a terminados`),
  ]);
}

// ===========================================================================
// 2. EL COSTO DE VENTAS DEL MES (solo lo fabricado)
// ===========================================================================

/** Positivo: se vendio mas de lo que regreso. Negativo: las devoluciones ganaron. */
/**
 * El mes del almacen de terminados: lo vendido (menos devoluciones) va al costo
 * de ventas; lo que salio sin venderse (ajuste, merma, robo, danado) menos lo que
 * entro por ajuste va a la cuenta de ajustes. Terminados se abona con todo.
 */
export function asientoCostoVentas(
  importe: string, periodo: string,
  ajustes: { salidas: string; entradas: string } = { salidas: '0', entradas: '0' },
): Renglon[] {
  const c = centavos(importe);
  const aj = centavos(ajustes.salidas) - centavos(ajustes.entradas);
  return sinNulos([
    lado('PROD_COSTO_VENTA', c, true, `Costo de ventas de lo fabricado · ${periodo}`),
    lado('PROD_AJUSTE_TERM', aj, true, `Ajustes y mermas de lo fabricado en almacén · ${periodo}`),
    lado('PROD_TERM', c + aj, false, `Salidas de lo fabricado que no regresan · ${periodo}`),
  ]);
}

// ===========================================================================
// 3. SALDAR UN PUENTE
// ===========================================================================

export type Puente = 'MO' | 'IND';
export const ROLES_PUENTE: Record<Puente, { puente: Rol; gasto: Rol; nombre: string }> = {
  MO: { puente: 'PROD_MO_APL', gasto: 'PROD_MO_GASTO', nombre: 'mano de obra' },
  IND: { puente: 'PROD_IND_APL', gasto: 'PROD_IND_GASTO', nombre: 'máquina y energía' },
};

/**
 * `saldoAcreedor` es lo que el puente debe al cierre del mes (abonos − cargos).
 * Normalmente es acreedor: la produccion lo abono. Se carga al puente y se abona
 * al gasto, y el puente queda en cero. Si salio deudor, todo al reves.
 */
export function asientoSaldarPuente(p: Puente, saldoAcreedor: string, periodo: string): Renglon[] {
  const c = centavos(saldoAcreedor);
  const r = ROLES_PUENTE[p];
  return sinNulos([
    lado(r.puente, c, true, `Se salda el puente de ${r.nombre} · ${periodo}`),
    lado(r.gasto, c, false, `${r.nombre[0].toUpperCase()}${r.nombre.slice(1)} que pasó al producto · ${periodo}`),
  ]);
}
