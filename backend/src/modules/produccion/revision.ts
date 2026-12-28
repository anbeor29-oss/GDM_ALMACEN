/**
 * REVISION DEL CIERRE — los agentes A4 (desviacion) y A5 (merma) del plan.
 *
 *  «El agente propone, el motor calcula, la persona autoriza.» Aqui no hay
 *  modelo de lenguaje: NEXO no tiene uno configurado y para esto no hace falta.
 *  Es aritmetica sobre la foto del cierre (orden_costos), que ya no cambia, asi
 *  que la revision de una orden cerrada da hoy lo mismo que dentro de un año.
 *  Ninguna de las dos escribe nada: explican y avisan.
 *
 *  A4 · POR QUE SE MOVIO EL COSTO. Compara el unitario de la orden contra el de
 *  la orden anterior de la misma receta y lo parte en factores que SUMAN EXACTO
 *  la diferencia (sustitucion en cadena, por pieza buena):
 *
 *    precio de cada insumo     (p_hoy − p_antes) × q_hoy / buenas_hoy
 *    consumo de cada insumo    p_antes × (q_hoy/buenas_hoy − q_antes/buenas_antes)
 *    mano de obra, maquina y energia, subproductos, merma anormal: por pieza
 *    lo que la foto trae y el desglose de insumos no explica: «sin desglose»
 *
 *  El rendimiento (la merma) no es un factor aparte: ya esta dentro del consumo
 *  por pieza buena. Se dice en palabras: «la merma paso de 3.0% a 4.2%».
 *
 *  A5 · LA MERMA FUERA DE PATRON. Merma ÷ (buenas + merma) de esta orden contra
 *  los ultimos doce lotes cerrados de la receta. Con menos de tres no hay patron.
 */
import { _interno } from './unidades';

const { aEntero, aTexto, mul, div } = _interno;
const CERO = BigInt(0);
const CIEN = aEntero('100');
/** Lo que se considera cero por pieza: menos de una millonesima de peso. */
const MINIMO = aEntero('0.000001');

export const MOTOR_REVISION = 'revision_cierre_v1';

export interface InsumoLote { productId: string; nombre: string; cantidad: string; costo: string }
export interface LoteParaComparar {
  folio: string;
  cerrada: string;               // DD/MM/AAAA
  buenas: string;
  merma: string;
  material: string;
  manoObra: string;
  maquina: string;
  energia: string;
  valorSubproductos: string;
  costoMermaAnormal: string;
  costoUnitario: string | null;  // el de la foto (6 decimales)
  costoEstandarUnitario: string | null;
  insumos: InsumoLote[];
}

export interface Factor { clave: string; nombre: string; porPieza: string; detalle?: string }

const abs = (n: bigint) => (n < CERO ? -n : n);
/** Con los decimales completos: «0.5600», «9.00». */
const fijo = (n: bigint, dec: number) => {
  const [e, d = ''] = aTexto(n, dec).split('.');
  return `${e}.${d.padEnd(dec, '0')}`;
};
const pct = (parte: bigint, todo: bigint) => (todo === CERO ? null : div(mul(parte, CIEN), todo));
const conSigno = (n: bigint, dec: number) => `${n >= CERO ? '+' : '−'}$${fijo(abs(n), dec)}`;
const pctTxt = (n: bigint | null, dec = 1) => (n === null ? '—' : `${fijo(n, dec)}%`);

/** Merma ÷ (buenas + merma), en por ciento. */
export function mermaPct(buenas: string, merma: string): bigint | null {
  const b = aEntero(buenas); const m = aEntero(merma);
  return pct(m, b + m);
}

/**
 * Unitario armado desde los componentes de la foto: (real − subproductos −
 * anormal) ÷ buenas. Cada componente se divide por separado, igual que en los
 * factores, para que la suma de los factores sea EXACTAMENTE el cambio.
 */
function unitario(l: LoteParaComparar): bigint {
  const b = aEntero(l.buenas);
  if (b === CERO) throw new Error(`${l.folio} no tiene piezas buenas: no hay unitario que comparar.`);
  return div(aEntero(l.material), b) + div(aEntero(l.manoObra), b)
    + div(aEntero(l.maquina) + aEntero(l.energia), b)
    - div(aEntero(l.valorSubproductos), b) - div(aEntero(l.costoMermaAnormal), b);
}

function insumosPorProducto(l: LoteParaComparar) {
  const m = new Map<string, { nombre: string; q: bigint; c: bigint }>();
  for (const i of l.insumos) {
    const x = m.get(i.productId) || { nombre: i.nombre, q: CERO, c: CERO };
    x.q += aEntero(i.cantidad); x.c += aEntero(i.costo);
    m.set(i.productId, x);
  }
  return m;
}

/** A4. `anterior` null: primera orden cerrada de la receta. */
export function explicarDesviacion(actual: LoteParaComparar, anterior: LoteParaComparar | null) {
  const uHoy = unitario(actual);
  const estandar = actual.costoEstandarUnitario == null ? null : aEntero(actual.costoEstandarUnitario);
  const contraEstandar = estandar === null || estandar === CERO ? null : {
    estandar: aTexto(estandar, 6), real: aTexto(uHoy, 6), cambioPct: pctTxt(pct(uHoy - estandar, estandar)),
  };
  const mermaHoy = mermaPct(actual.buenas, actual.merma);

  if (!anterior) {
    return {
      hayAnterior: false as const, unitario: aTexto(uHoy, 6), contraEstandar, factores: [] as Factor[],
      frase: `Es la primera orden cerrada de esta receta: no hay lote anterior con qué compararla.`
        + (contraEstandar ? ` Contra el estándar: $${fijo(estandar!, 4)} → $${fijo(uHoy, 4)} (${contraEstandar.cambioPct}).` : ''),
    };
  }

  const uAntes = unitario(anterior);
  const bHoy = aEntero(actual.buenas); const bAntes = aEntero(anterior.buenas);
  const porPieza = (x: string, b: bigint) => div(aEntero(x), b);
  const factores: Factor[] = [];
  let sumaRaw = CERO;
  const poner = (clave: string, nombre: string, n: bigint, detalle?: string) => {
    sumaRaw += n;
    if (abs(n) >= MINIMO) factores.push({ clave, nombre, porPieza: aTexto(n, 6), detalle });
  };

  /* Insumos: precio y consumo, cada uno por pieza buena. */
  const hoy = insumosPorProducto(actual); const antes = insumosPorProducto(anterior);
  let efPrecio = CERO; let efConsumo = CERO; let explicado = CERO;
  const porInsumo: Array<{ nombre: string; precio: bigint; consumo: bigint; precioPct: bigint | null }> = [];
  for (const id of new Set([...hoy.keys(), ...antes.keys()])) {
    const h = hoy.get(id); const a = antes.get(id);
    const qh = h?.q ?? CERO; const qa = a?.q ?? CERO;
    const ph = h && h.q !== CERO ? div(h.c, h.q) : null;
    const pa = a && a.q !== CERO ? div(a.c, a.q) : null;
    // Insumo nuevo: todo es consumo, al precio de hoy. Insumo que ya no va: todo es consumo.
    const pBase = pa ?? ph ?? CERO;
    const precio = ph !== null && pa !== null ? div(mul(ph - pa, qh), bHoy) : CERO;
    const consumo = mul(pBase, div(qh, bHoy) - div(qa, bAntes));
    efPrecio += precio; efConsumo += consumo;
    explicado += div(h?.c ?? CERO, bHoy) - div(a?.c ?? CERO, bAntes);
    porInsumo.push({ nombre: (h ?? a)!.nombre, precio, consumo,
                     precioPct: ph !== null && pa !== null ? pct(ph - pa, pa) : null });
  }
  /* Redondeo de p×q contra el costo del renglon: se le suma al consumo para que
   * cuadre exacto lo que se explica por insumos. */
  efConsumo += explicado - efPrecio - efConsumo;
  const mayorPrecio = [...porInsumo].sort((x, y) => (abs(y.precio) > abs(x.precio) ? 1 : -1))[0];
  poner('precio', 'Precio de los materiales', efPrecio,
    mayorPrecio && abs(mayorPrecio.precio) >= MINIMO && mayorPrecio.precioPct !== null
      ? `${mayorPrecio.nombre} ${mayorPrecio.precioPct >= CERO ? 'subió' : 'bajó'} ${pctTxt(abs(mayorPrecio.precioPct))} de precio` : undefined);
  const mermaAntes = mermaPct(anterior.buenas, anterior.merma);
  poner('consumo', 'Consumo de material por pieza buena', efConsumo,
    mermaHoy !== null && mermaAntes !== null && abs(mermaHoy - mermaAntes) >= aEntero('0.05')
      ? `la merma pasó de ${pctTxt(mermaAntes)} a ${pctTxt(mermaHoy)}` : undefined);
  const sinDesglose = (porPieza(actual.material, bHoy) - porPieza(anterior.material, bAntes)) - explicado;
  poner('material_otro', 'Material sin desglose por insumo', sinDesglose);
  poner('mano_obra', 'Mano de obra por pieza', porPieza(actual.manoObra, bHoy) - porPieza(anterior.manoObra, bAntes));
  poner('maquina', 'Máquina y energía por pieza',
    div(aEntero(actual.maquina) + aEntero(actual.energia), bHoy)
      - div(aEntero(anterior.maquina) + aEntero(anterior.energia), bAntes));
  poner('subproductos', 'Lo que se recuperó en subproductos',
    -(porPieza(actual.valorSubproductos, bHoy) - porPieza(anterior.valorSubproductos, bAntes)));
  poner('anormal', 'Merma anormal que salió al resultado',
    -(porPieza(actual.costoMermaAnormal, bHoy) - porPieza(anterior.costoMermaAnormal, bAntes)));

  const cambio = uHoy - uAntes;
  const cambioPct = pct(cambio, uAntes);
  const orden = [...factores].sort((x, y) => (abs(aEntero(y.porPieza)) > abs(aEntero(x.porPieza)) ? 1 : -1));
  const principales = orden.slice(0, 3).map((f) =>
    `${f.nombre.toLowerCase()} ${conSigno(aEntero(f.porPieza), 4)}${f.detalle ? ` (${f.detalle})` : ''}`);
  const verbo = abs(cambio) < MINIMO ? 'quedó igual' : cambio > CERO ? 'subió' : 'bajó';
  const frase = `El unitario ${verbo}${abs(cambio) < MINIMO ? '' : ` ${pctTxt(cambioPct === null ? null : abs(cambioPct))}`} contra `
    + `${anterior.folio} (cerrada el ${anterior.cerrada}): $${fijo(uAntes, 4)} → $${fijo(uHoy, 4)}.`
    + (principales.length ? ` Lo explica: ${principales.join('; ')}.` : '');

  return {
    hayAnterior: true as const,
    anterior: { folio: anterior.folio, cerrada: anterior.cerrada, unitario: aTexto(uAntes, 6) },
    unitario: aTexto(uHoy, 6),
    cambioPorPieza: aTexto(cambio, 6),
    cambioPct: pctTxt(cambioPct),
    contraEstandar,
    factores: orden,
    /** Lo que suman los factores: tiene que ser exactamente el cambio. */
    sumaFactores: aTexto(sumaRaw, 6),
    frase,
  };
}

/** A5. `historia`: los lotes cerrados ANTERIORES de la receta, el mas reciente primero. */
export function vigilarMerma(actual: { buenas: string; merma: string },
                             historia: Array<{ folio: string; buenas: string; merma: string }>) {
  const hoy = mermaPct(actual.buenas, actual.merma);
  const lotes = historia.slice(0, 12)
    .map((h) => ({ folio: h.folio, pct: mermaPct(h.buenas, h.merma) }))
    .filter((h): h is { folio: string; pct: bigint } => h.pct !== null);
  const base = { pct: pctTxt(hoy, 2), lotes: lotes.length, motor: MOTOR_REVISION };
  if (hoy === null) return { ...base, suficiente: false, fuera: false, frase: 'La orden no declaró piezas: no hay merma que vigilar.' };
  if (lotes.length < 3) {
    return { ...base, suficiente: false, fuera: false,
      frase: `Esta orden declaró ${pctTxt(hoy, 2)} de merma. Con ${lotes.length} lote(s) cerrado(s) antes todavía no hay patrón: se necesitan 3.` };
  }
  const xs = lotes.map((l) => l.pct);
  const min = xs.reduce((a, b) => (b < a ? b : a)); const max = xs.reduce((a, b) => (b > a ? b : a));
  const prom = div(xs.reduce((a, b) => a + b, CERO), aEntero(String(xs.length)));
  const lado = hoy > max ? 'ARRIBA' : hoy < min ? 'ABAJO' : null;
  const frase = `Esta orden declaró ${pctTxt(hoy, 2)} de merma; los últimos ${lotes.length} lotes estuvieron entre `
    + `${pctTxt(min, 2)} y ${pctTxt(max, 2)} (promedio ${pctTxt(prom, 2)}).`
    + (lado === 'ARRIBA' ? ' Se sale del patrón por arriba: revisa si el material se está yendo por otro lado.'
      : lado === 'ABAJO' ? ' Está por debajo de lo de siempre: revisa que la merma se haya capturado completa.' : '');
  return { ...base, suficiente: true, fuera: lado !== null, lado,
           minimo: pctTxt(min, 2), maximo: pctTxt(max, 2), promedio: pctTxt(prom, 2),
           historia: lotes.map((l) => ({ folio: l.folio, pct: pctTxt(l.pct, 2) })), frase };
}
