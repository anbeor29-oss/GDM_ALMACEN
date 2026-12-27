/**
 * Costo de conversion — aritmetica pura, sin base de datos.
 *
 *  Conversion es lo que cuesta TRANSFORMAR el material: la gente, la maquina y
 *  la energia. La fase 4 ya cobraba el material; esto es la fase 5.
 *
 *  Lo que decidio la empresa (27/12/2026), y que este archivo hace cumplir:
 *
 *    · LA GENTE se reparte. Las horas que dio el checador se dividen entre las
 *      ordenes en proceso del centro de la persona, en proporcion al tiempo
 *      estandar que la receta le pide a cada una. El supervisor corrige antes
 *      de aplicar, pero NO INVENTA HORAS: lo repartido de un dia tiene que
 *      sumar lo checado.
 *
 *    · LA MAQUINA es estandar. Minutos de la receta por la escala de la orden.
 *
 *  Separado de la base por lo mismo que costeo.ts: la cuenta es lo que hay que
 *  probar, y probarla no deberia necesitar Postgres.
 */

import { ValidationError } from '../../middleware/errorHandler';
import { Unidad, convertirMismaMagnitud, ConversionImposible, _interno } from './unidades';
import { armarTarifa, ComponentesTarifa } from './energia';

const { aEntero, aTexto, mul, div } = _interno;
const CERO = BigInt(0);
const SESENTA = aEntero('60');

/** Lo mas que se acepta como un tramo seguido de trabajo. Mas que esto es una
 *  salida que no se checo, no una jornada. */
export const HORAS_MAXIMAS_TRAMO = 16;

/** Cuanto puede no cuadrar un dia por redondeo: una diezmilesima de hora, menos
 *  de medio segundo. Un error de captura es de horas, no de esto. */
export const TOLERANCIA_HORAS = '0.0001';

// ===========================================================================
// 1. DE LAS CHECADAS A LAS HORAS DEL DIA
// ===========================================================================

export type TipoChecada = 'ENTRADA' | 'SALIDA' | 'COMIDA_INICIO' | 'COMIDA_FIN';

export interface Checada {
  tipo: TipoChecada;
  /** El instante, como lo da la base (timestamptz en ISO). */
  ts: string;
  /** El dia de esa checada EN MEXICO, AAAA-MM-DD. Lo calcula la consulta. */
  fecha: string;
}

export interface Jornada {
  /** El dia de la ENTRADA. Un turno de noche es del dia en que empezo. */
  fecha: string;
  horas: string;
  avisos: string[];
}

const fechaMx = (iso: string) => {
  const [a, m, d] = iso.split('-');
  return `${d}/${m}/${a}`;
};

/**
 * Las horas trabajadas de cada dia, a partir de las checadas de UNA persona.
 *
 * Se recorren en orden: ENTRADA abre, COMIDA_INICIO pausa, COMIDA_FIN reanuda,
 * SALIDA cierra. Un dia cuenta solo si cerro: una entrada sin salida no da 8
 * horas supuestas, da CERO y un aviso. Inventar la salida seria cobrarle a una
 * orden horas que nadie sabe si se trabajaron.
 *
 * El dia es el de la ENTRADA: quien entra el lunes a las 22:00 y sale el
 * martes a las 06:00 trabajo 8 horas del lunes.
 */
export function jornadasDe(checadas: Checada[]): Jornada[] {
  const orden = [...checadas].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  const porDia = new Map<string, { ms: number; avisos: string[]; cerrada: boolean; anulada: boolean }>();

  let abierta: { fecha: string; desde: number } | null = null;
  let enComida = false;
  let acumulado = 0;

  const dia = (f: string) => {
    if (!porDia.has(f)) porDia.set(f, { ms: 0, avisos: [], cerrada: false, anulada: false });
    return porDia.get(f)!;
  };

  const tramo = (desde: number, hasta: number, f: string): boolean => {
    const ms = hasta - desde;
    if (ms > HORAS_MAXIMAS_TRAMO * 3600000) {
      const d = dia(f);
      d.anulada = true;
      d.avisos.push(
        `El ${fechaMx(f)} hay un tramo de más de ${HORAS_MAXIMAS_TRAMO} horas seguidas: `
        + 'falta una checada (probablemente la salida). Ese día no se reparte hasta que '
        + 'se corrija en el checador.');
      return false;
    }
    acumulado += ms;
    return true;
  };

  for (const c of orden) {
    const t = Date.parse(c.ts);
    if (Number.isNaN(t)) continue;

    if (c.tipo === 'ENTRADA') {
      /* Una entrada con la jornada abierta puede ser dos cosas. Minutos despues:
       * checo dos veces, y vale la primera. Al dia siguiente: AYER NO CHECO LA
       * SALIDA. Tratarla como repetida dejaba tirado el dia de hoy junto con el
       * de ayer (lo encontro el ensayo). */
      if (abierta && t - abierta.desde > HORAS_MAXIMAS_TRAMO * 3600000) {
        dia(abierta.fecha).avisos.push(
          `El ${fechaMx(abierta.fecha)} tiene entrada y no tiene salida: ese día cuenta cero `
          + 'horas hasta que se cheque o se corrija.');
        abierta = null;
      }
      if (abierta) {
        dia(abierta.fecha).avisos.push(
          `El ${fechaMx(abierta.fecha)} hay dos entradas sin salida entre ellas: se tomó la primera.`);
        continue;
      }
      abierta = { fecha: c.fecha, desde: t };
      enComida = false;
      acumulado = 0;
    } else if (c.tipo === 'COMIDA_INICIO') {
      if (!abierta || enComida) continue;
      tramo(abierta.desde, t, abierta.fecha);
      enComida = true;
    } else if (c.tipo === 'COMIDA_FIN') {
      if (!abierta || !enComida) continue;
      abierta.desde = t;
      enComida = false;
    } else if (c.tipo === 'SALIDA') {
      if (!abierta) {
        dia(c.fecha).avisos.push(
          `El ${fechaMx(c.fecha)} hay una salida sin entrada: no se tomó en cuenta.`);
        continue;
      }
      if (!enComida) tramo(abierta.desde, t, abierta.fecha);
      else {
        dia(abierta.fecha).avisos.push(
          `El ${fechaMx(abierta.fecha)} salió a comer y no checó el regreso: se contó hasta la comida.`);
      }
      const d = dia(abierta.fecha);
      d.ms += acumulado;
      d.cerrada = true;
      abierta = null;
      enComida = false;
      acumulado = 0;
    }
  }

  if (abierta) {
    dia(abierta.fecha).avisos.push(
      `El ${fechaMx(abierta.fecha)} tiene entrada y no tiene salida: ese día cuenta cero `
      + 'horas hasta que se cheque o se corrija.');
  }

  return [...porDia.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([fecha, d]) => ({
      fecha,
      horas: d.anulada || !d.cerrada ? '0' : aTexto(div(aEntero(String(d.ms)), aEntero('3600000')), 4),
      avisos: d.avisos,
    }));
}

// ===========================================================================
// 2. EL REPARTO DE UN DIA
// ===========================================================================

export interface Peso {
  clave: string;
  /** Lo que pesa: los minutos estandar de gente que la orden pide en ese centro. */
  peso: string;
}

/**
 * Reparte `horas` en proporcion a los pesos, a cuatro decimales.
 *
 * Garantia G9: lo repartido SUMA lo que habia. El residuo del redondeo va a la
 * de mayor peso -la primera, si empatan-, no se pierde ni se duplica.
 *
 * Sin pesos, o con todos en cero, no reparte nada: el dia va completo a «sin
 * orden», y eso lo decide quien llama, no esta funcion.
 */
export function repartirHoras(horas: string, pesos: Peso[]): Array<{ clave: string; horas: string }> {
  const total = aEntero(horas);
  if (total < CERO) throw new ValidationError('No se pueden repartir horas negativas.');
  const validos = pesos.filter((p) => aEntero(p.peso) > CERO);
  if (validos.length === 0 || total === CERO) return [];

  const suma = validos.reduce((s, p) => s + aEntero(p.peso), CERO);
  const partes = validos.map((p) => ({
    clave: p.clave,
    horas: aEntero(aTexto(div(mul(total, aEntero(p.peso)), suma), 4)),
  }));
  const residuo = total - partes.reduce((s, p) => s + p.horas, CERO);
  if (residuo !== CERO) {
    let mayor = 0;
    for (let i = 1; i < validos.length; i++) {
      if (aEntero(validos[i].peso) > aEntero(validos[mayor].peso)) mayor = i;
    }
    partes[mayor].horas += residuo;
  }
  return partes.map((p) => ({ clave: p.clave, horas: aTexto(p.horas, 4) }));
}

/**
 * Los dias que no cuadran: lo repartido de una persona en un dia contra lo que
 * dio el checador. Vacio = se puede aplicar.
 */
export function descuadres(
  lineas: Array<{ recursoId: string; fecha: string; horasChecador: string; horas: string }>,
): Array<{ recursoId: string; fecha: string; checador: string; repartido: string }> {
  const porDia = new Map<string, { recursoId: string; fecha: string; checador: bigint; repartido: bigint }>();
  for (const l of lineas) {
    const k = `${l.recursoId}|${l.fecha}`;
    const d = porDia.get(k) || {
      recursoId: l.recursoId, fecha: l.fecha, checador: aEntero(l.horasChecador), repartido: CERO,
    };
    d.repartido += aEntero(l.horas);
    porDia.set(k, d);
  }
  const tol = aEntero(TOLERANCIA_HORAS);
  return [...porDia.values()]
    .filter((d) => (d.repartido - d.checador > tol) || (d.checador - d.repartido > tol))
    .map((d) => ({
      recursoId: d.recursoId, fecha: d.fecha,
      checador: aTexto(d.checador, 4), repartido: aTexto(d.repartido, 4),
    }));
}

// ===========================================================================
// 3. LA ESCALA DE UNA ORDEN
// ===========================================================================

/**
 * Cuantas veces el lote base es la orden. La misma cuenta que hace
 * `costearLote` al simular, para que los minutos se escalen igual que los
 * materiales: 1,000 piezas de una receta de 250 son escala 4.
 */
export function escalaDeOrden(
  cantidad: string, unidadOrden: Unidad, cantidadBase: string, unidadBase: Unidad,
): string {
  let pedido = cantidad;
  if (unidadOrden.codigo !== unidadBase.codigo) {
    if (unidadOrden.magnitud !== unidadBase.magnitud) {
      throw new ConversionImposible(
        `La receta produce ${unidadBase.nombre} y la orden pide ${unidadOrden.nombre}. `
        + 'No se puede comparar una magnitud con otra.',
        { de: unidadOrden.magnitud, a: unidadBase.magnitud },
      );
    }
    pedido = convertirMismaMagnitud(cantidad, unidadOrden, unidadBase, 12).cantidad;
  }
  if (aEntero(cantidadBase) <= CERO) {
    throw new ValidationError('El lote base de la receta tiene que ser mayor que cero.');
  }
  return aTexto(div(aEntero(pedido), aEntero(cantidadBase)), 12);
}

/** Minutos del lote base -> horas de la orden. */
export function horasEstandar(minutosLoteBase: string, escala: string): string {
  return aTexto(div(mul(aEntero(minutosLoteBase), aEntero(escala)), SESENTA), 6);
}

// ===========================================================================
// 4. MAQUINA Y ENERGIA DE UNA ORDEN (estandar)
// ===========================================================================

export interface EnergiaMaquina {
  fuente: string;
  fuenteId: string;
  /** kWh por hora de maquina (HORA) o por unidad procesada (UNIDAD). */
  consumo: string;
  base: 'HORA' | 'UNIDAD';
  /** Lo que cuesta un kWh de esa fuente en la fecha. null = no hay tarifa. */
  costoKwh: string | null;
}

export interface MaquinaEtapa {
  recursoId: string;
  codigo: string;
  nombre: string;
  /** Componentes de la tarifa vigente en la fecha. null = no tiene. */
  tarifa: ComponentesTarifa | null;
  energia: EnergiaMaquina[];
  /** En que unidad mide su consumo por unidad, si lo hace. */
  unidadEspecifica: Unidad | null;
}

export interface EtapaOrden {
  secuencia: number;
  nombre: string;
  minutosMaquina: string;
  minutosHombre: string;
  maquina: MaquinaEtapa | null;
}

export interface RenglonMaquina {
  secuencia: number;
  etapa: string;
  recursoId: string | null;
  maquina: string | null;
  horas: string;
  tarifaHora: string | null;
  importe: string | null;
  kwh: string;
  importeEnergia: string | null;
  energia: Array<{ fuente: string; fuenteId: string; kwh: string; importe: string | null }>;
}

export interface CostoMaquinas {
  renglones: RenglonMaquina[];
  horasMaquina: string;
  horasHombreEstandar: string;
  importeMaquina: string;
  importeEnergia: string;
  kwh: string;
  /** TRUE si todo lo que tiene minutos de maquina se pudo costear. */
  completo: boolean;
  avisos: string[];
}

/** Pesos siempre con dos decimales: «80.00», no «80». */
const pesos2 = (n: bigint) => {
  const [e, d = ''] = aTexto(n, 2).split('.');
  return `${e}.${d.padEnd(2, '0')}`;
};

/**
 * Lo que cuestan las maquinas y su energia en una orden, con tiempos estandar.
 *
 * DOS REGLAS QUE SE ROMPEN SIN QUE NADIE LO NOTE:
 *
 * 1. Una etapa con minutos de maquina y sin maquina NO cuesta cero en
 *    silencio: no se costea, y se dice. Cero haria parecer barata la orden.
 *
 * 2. LA ENERGIA SE CUENTA UNA SOLA VEZ. La tarifa de la maquina puede traer
 *    «energia por hora» y la maquina puede tener su consumo declarado. Si
 *    tiene las dos, manda el consumo -es la medicion- y la energia de la
 *    tarifa se quita de la cuenta, con aviso. Sumar las dos cobraria la luz
 *    dos veces.
 */
export function costoDeMaquinas(args: {
  etapas: EtapaOrden[];
  escala: string;
  /** Lo que la orden procesa, para el consumo por unidad. */
  procesado: { cantidad: string; unidad: Unidad };
  /** Para los avisos: la fecha cuya tarifa se uso, DD/MM/AAAA. */
  fechaTarifa: string;
}): CostoMaquinas {
  const avisos: string[] = [];
  const renglones: RenglonMaquina[] = [];
  let hMaq = CERO;
  let hHom = CERO;
  let impMaq = CERO;
  let impEne = CERO;
  let kwhTot = CERO;
  let completo = true;

  for (const e of args.etapas) {
    hHom += aEntero(horasEstandar(e.minutosHombre, args.escala));
    if (aEntero(e.minutosMaquina) <= CERO) continue;

    const horas = aEntero(horasEstandar(e.minutosMaquina, args.escala));
    hMaq += horas;

    if (!e.maquina) {
      completo = false;
      avisos.push(
        `La etapa ${e.secuencia} (${e.nombre}) lleva ${aTexto(horas, 2)} h de máquina y no dice `
        + 'en qué máquina: esas horas no se costean. Se elige en la receta, en Operaciones.');
      renglones.push({
        secuencia: e.secuencia, etapa: e.nombre, recursoId: null, maquina: null,
        horas: aTexto(horas, 4), tarifaHora: null, importe: null,
        kwh: '0', importeEnergia: null, energia: [],
      });
      continue;
    }

    const m = e.maquina;
    const nombre = `${m.codigo} — ${m.nombre}`;
    let tarifaHora: bigint | null = null;

    if (!m.tarifa) {
      completo = false;
      avisos.push(
        `${nombre} no tiene tarifa vigente el ${args.fechaTarifa}: sus ${aTexto(horas, 2)} h `
        + 'no se costean. Se captura en Centros de costo y recursos.');
    } else {
      const tieneConsumo = m.energia.length > 0;
      const energiaTarifa = aEntero(m.tarifa.energiaHora);
      const componentes = tieneConsumo && energiaTarifa > CERO
        ? { ...m.tarifa, energiaHora: '0' } : m.tarifa;
      if (tieneConsumo && energiaTarifa > CERO) {
        avisos.push(
          `${nombre}: su tarifa trae $${aTexto(energiaTarifa, 2)}/h de energía y además tiene su `
          + 'consumo declarado. Se usó el consumo y se quitó la energía de la tarifa, para no '
          + 'cobrar la luz dos veces.');
      }
      tarifaHora = aEntero(armarTarifa(componentes).total);
      impMaq += mul(horas, tarifaHora);
    }

    const energia: RenglonMaquina['energia'] = [];
    let kwhEtapa = CERO;
    let impEtapa = CERO;
    let energiaCompleta = true;
    for (const f of m.energia) {
      let kwh: bigint;
      if (f.base === 'HORA') {
        kwh = mul(aEntero(f.consumo), horas);
      } else {
        if (!m.unidadEspecifica) {
          energiaCompleta = false;
          avisos.push(`${nombre} mide su consumo de ${f.fuente} por unidad, pero no dice por cuál.`);
          continue;
        }
        try {
          const procesado = args.procesado.unidad.codigo === m.unidadEspecifica.codigo
            ? args.procesado.cantidad
            : convertirMismaMagnitud(args.procesado.cantidad, args.procesado.unidad,
              m.unidadEspecifica, 12).cantidad;
          kwh = mul(aEntero(f.consumo), aEntero(procesado));
        } catch {
          energiaCompleta = false;
          avisos.push(
            `${nombre} mide su consumo de ${f.fuente} por ${m.unidadEspecifica.nombre} y la orden `
            + `va en ${args.procesado.unidad.nombre}: no se puede saber cuánto procesó.`);
          continue;
        }
      }
      kwhEtapa += kwh;
      let importe: string | null = null;
      if (f.costoKwh == null) {
        energiaCompleta = false;
        avisos.push(
          `${f.fuente} no tiene tarifa vigente el ${args.fechaTarifa}: los kWh de ${nombre} `
          + 'se cuentan, pero no se costean.');
      } else {
        const imp = mul(kwh, aEntero(f.costoKwh));
        impEtapa += imp;
        importe = pesos2(imp);
      }
      energia.push({ fuente: f.fuente, fuenteId: f.fuenteId, kwh: aTexto(kwh, 4), importe });
    }
    if (!energiaCompleta) completo = false;
    kwhTot += kwhEtapa;
    impEne += impEtapa;

    renglones.push({
      secuencia: e.secuencia, etapa: e.nombre, recursoId: m.recursoId, maquina: nombre,
      horas: aTexto(horas, 4),
      tarifaHora: tarifaHora == null ? null : aTexto(tarifaHora, 6),
      importe: tarifaHora == null ? null : pesos2(mul(horas, tarifaHora)),
      kwh: aTexto(kwhEtapa, 4),
      importeEnergia: m.energia.length ? pesos2(impEtapa) : null,
      energia,
    });
  }

  return {
    renglones,
    horasMaquina: aTexto(hMaq, 4),
    horasHombreEstandar: aTexto(hHom, 4),
    importeMaquina: pesos2(impMaq),
    importeEnergia: pesos2(impEne),
    kwh: aTexto(kwhTot, 4),
    completo,
    avisos,
  };
}

/** Horas por tarifa, a seis decimales: el importe de un renglon de mano de obra. */
export function importeHoras(horas: string, tarifaHora: string): string {
  return aTexto(mul(aEntero(horas), aEntero(tarifaHora)), 6);
}

/** Suma exacta de importes en texto, redondeada a centavos al final. */
export function sumaPesos(importes: Array<string | null | undefined>): string {
  return pesos2(importes.reduce((s: bigint, x) => s + (x == null ? CERO : aEntero(String(x))), CERO));
}
