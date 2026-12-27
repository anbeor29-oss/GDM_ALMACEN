/**
 * ORDENES DE PRODUCCION: las reglas. Sin base de datos.
 *
 * Aqui vive lo que se puede decidir sin preguntarle nada a Postgres: que
 * transicion de estado es legal, cuanto hay disponible de verdad, y como se
 * arma la clave que impide que un reintento duplique un consumo.
 *
 * Esta separado porque son las reglas que mas caro salen si fallan -mover
 * existencias de un almacen real- y porque asi se pueden falsificar una por
 * una sin sembrar media base.
 */

import { ValidationError } from '../../middleware/errorHandler';
import { _interno } from './unidades';

const { aEntero, aTexto, mul, div } = _interno;

// ===========================================================================
// 1. LA MAQUINA DE ESTADOS
// ===========================================================================

export type EstadoOrden =
  | 'BORRADOR' | 'AUTORIZADA' | 'LIBERADA' | 'EN_PROCESO'
  | 'TERMINADA' | 'CERRADA' | 'CANCELADA';

export const ESTADOS: EstadoOrden[] = [
  'BORRADOR', 'AUTORIZADA', 'LIBERADA', 'EN_PROCESO',
  'TERMINADA', 'CERRADA', 'CANCELADA',
];

/**
 * A donde puede ir cada estado.
 *
 * Se escribe como un mapa y no como una tirada de `if` porque asi se puede
 * leer de un vistazo y probar entera. Un `if` suelto en medio de un servicio
 * de 900 lineas es donde se cuela la transicion que nadie quiso permitir.
 *
 * TERMINADA y CERRADA las mueve la fase 6, cuando haya costo que congelar.
 * Estan declaradas ya para que la maquina este completa desde el principio:
 * una maquina de estados a medias invita a parchearla.
 */
const SALIDAS_LEGALES: Record<EstadoOrden, EstadoOrden[]> = {
  BORRADOR:   ['AUTORIZADA', 'CANCELADA'],
  AUTORIZADA: ['LIBERADA', 'BORRADOR', 'CANCELADA'],
  LIBERADA:   ['EN_PROCESO', 'CANCELADA'],
  EN_PROCESO: ['TERMINADA', 'CANCELADA'],
  TERMINADA:  ['CERRADA', 'EN_PROCESO'],
  // Lo contabilizado no se borra: se reversa con poliza ligada (fase 7).
  CERRADA:    [],
  CANCELADA:  [],
};

/** Lo que cada estado significa, en palabras de taller. */
export const QUE_SIGNIFICA: Record<EstadoOrden, string> = {
  BORRADOR:   'Se esta capturando. No compromete nada.',
  AUTORIZADA: 'Alguien la reviso y dijo que va. Todavia no aparta material.',
  LIBERADA:   'Ya aparto el material y la receta quedo congelada.',
  EN_PROCESO: 'Ya se consumio algo. El almacen bajo.',
  TERMINADA:  'Se reporto lo que salio. Falta cerrarla y costearla.',
  CERRADA:    'Costeada y contabilizada. No se toca.',
  CANCELADA:  'No se hizo. El material apartado se solto.',
};

/** Los estados en que la orden ya aparto material. */
export function tieneReserva(estado: EstadoOrden): boolean {
  return estado === 'LIBERADA' || estado === 'EN_PROCESO';
}

/** Los estados desde los que todavia se puede editar que lleva la orden. */
export function sePuedeEditar(estado: EstadoOrden): boolean {
  return estado === 'BORRADOR' || estado === 'AUTORIZADA';
}

/** Los estados en que la orden admite consumos. */
export function admiteConsumo(estado: EstadoOrden): boolean {
  return estado === 'LIBERADA' || estado === 'EN_PROCESO';
}

export interface Transicion {
  de: EstadoOrden;
  a: EstadoOrden;
  legal: boolean;
  /** Por que no, cuando no. En palabras, no en codigos. */
  motivo?: string;
  /** Lo que hay que hacer ademas de cambiar el estado. */
  efectos: string[];
}

/**
 * Si una orden puede pasar de un estado a otro, y que arrastra si puede.
 *
 * Devuelve en vez de reventar porque la pantalla tambien la usa para saber que
 * botones ensenar. Quien escribe en la base llama a `exigirTransicion`.
 */
export function revisarTransicion(de: EstadoOrden, a: EstadoOrden): Transicion {
  if (!ESTADOS.includes(de)) {
    return { de, a, legal: false, motivo: `No conozco el estado "${de}".`, efectos: [] };
  }
  if (!ESTADOS.includes(a)) {
    return { de, a, legal: false, motivo: `No conozco el estado "${a}".`, efectos: [] };
  }

  if (de === a) {
    return {
      de, a, legal: false,
      motivo: `La orden ya esta ${de}. No hay nada que cambiar.`,
      efectos: [],
    };
  }

  if (!SALIDAS_LEGALES[de].includes(a)) {
    const posibles = SALIDAS_LEGALES[de];
    const motivo = posibles.length === 0
      ? `Una orden ${de} ya no se mueve. ${QUE_SIGNIFICA[de]}`
      : `De ${de} solo se puede pasar a ${posibles.join(' o ')}. `
        + `${QUE_SIGNIFICA[de]}`;
    return { de, a, legal: false, motivo, efectos: [] };
  }

  const efectos: string[] = [];
  if (a === 'LIBERADA') {
    efectos.push('Se congela la receta: la orden deja de seguir a la version.');
    efectos.push('Se aparta el material en el almacen de insumos.');
  }
  if (a === 'CANCELADA' && tieneReserva(de)) {
    efectos.push('Se suelta el material apartado.');
  }
  if (a === 'BORRADOR' && de === 'AUTORIZADA') {
    efectos.push('Se pierde la autorizacion: habra que volver a autorizarla.');
  }

  return { de, a, legal: true, efectos };
}

/** Igual que `revisarTransicion`, pero revienta. Para quien va a escribir. */
export function exigirTransicion(de: EstadoOrden, a: EstadoOrden): Transicion {
  const t = revisarTransicion(de, a);
  if (!t.legal) throw new ValidationError(t.motivo!);
  return t;
}

// ===========================================================================
// 2. LO DISPONIBLE — garantia G7
// ===========================================================================

export interface Disponible {
  /** Lo que dice warehouse_stock. */
  fisico: string;
  /** Apartado por ordenes de produccion. */
  reservadoProduccion: string;
  /** Apartado por pedidos del e-commerce, que ya existia antes de esta fase. */
  reservadoEcommerce: string;
  /** Fisico menos todo lo apartado. Puede ser negativo. */
  disponible: string;
  /** Lo que hay que saber si se pide mas de lo que hay. */
  aviso?: string;
}

/**
 * Cuanto se puede comprometer de verdad.
 *
 * El fisico no es lo disponible. Si hay 500 kg y otra orden ya aparto 400,
 * quedan 100: prometer los 500 es prometer dos veces el mismo material, y el
 * segundo en llegar al almacen se encuentra el hueco.
 *
 * SE RESTAN TAMBIEN LAS RESERVAS DEL E-COMMERCE. La tienda ya apartaba stock
 * antes de que existiera este motor, y su reserva es tan valida como la mia.
 * Ignorarla seria vender dos veces el mismo kilo.
 *
 * Lo que NO hace, y hay que saberlo: el e-commerce no ve las reservas de
 * produccion. Mi lado esta cubierto; el suyo no. Anotado en PENDIENTES.
 */
export function calcularDisponible(args: {
  fisico: string | number;
  reservadoProduccion?: string | number;
  reservadoEcommerce?: string | number;
  /** Cuanto se quiere comprometer, si se quiere comprobar de paso. */
  pedido?: string | number;
}): Disponible {
  const fisico = aEntero(String(args.fisico ?? 0));
  const resProd = aEntero(String(args.reservadoProduccion ?? 0));
  const resEc = aEntero(String(args.reservadoEcommerce ?? 0));

  const disp = fisico - resProd - resEc;
  const r: Disponible = {
    fisico: aTexto(fisico, 6),
    reservadoProduccion: aTexto(resProd, 6),
    reservadoEcommerce: aTexto(resEc, 6),
    disponible: aTexto(disp, 6),
  };

  if (args.pedido != null) {
    const pedido = aEntero(String(args.pedido));
    if (pedido > disp) {
      const falta = aTexto(pedido - disp, 6);
      const partes: string[] = [`Faltan ${falta}.`];
      partes.push(`Hay ${r.fisico} en el almacen`);
      if (resProd > BigInt(0)) partes.push(`${r.reservadoProduccion} apartado por otras ordenes`);
      if (resEc > BigInt(0)) partes.push(`${r.reservadoEcommerce} apartado por la tienda`);
      r.aviso = partes.join(', ') + `, asi que disponible quedan ${r.disponible}.`;
    }
  }

  return r;
}

// ===========================================================================
// 3. LA CLAVE DE IDEMPOTENCIA — garantia G6
// ===========================================================================

/**
 * La clave que identifica UN consumo, para que reintentarlo no lo duplique.
 *
 * Por que hace falta: en un taller la pantalla se reenvia, la red se cae a
 * medias y el operario le da dos veces al boton porque la primera «no hizo
 * nada». Sin clave, el almacen acaba con el doble de consumo y nadie sabe cual
 * sobra, porque los dos renglones son identicos y los dos son ciertos.
 *
 * La clave la manda QUIEN LLAMA, no se genera aqui. Generarla a partir de los
 * datos del consumo seria confundir dos consumos legitimos e identicos -sacar
 * 10 kg por la manana y otros 10 por la tarde- con un duplicado. Esos dos son
 * hechos distintos y los dos tienen que quedar.
 *
 * Lo que esta funcion hace es normalizarla y rechazar las que no sirven.
 */
export function normalizarClaveEvento(clave: string | undefined | null): string {
  const c = (clave || '').trim();
  if (!c) {
    throw new ValidationError(
      'Falta la clave del evento. Es lo que impide que reintentar el consumo lo '
      + 'duplique: si la pantalla reenvia, la segunda vez tiene que traer la misma '
      + 'clave para que el motor reconozca que ya lo hizo.',
    );
  }
  if (c.length > 120) {
    throw new ValidationError('La clave del evento no puede pasar de 120 caracteres.');
  }
  return c;
}

// ===========================================================================
// 4. EL FOLIO
// ===========================================================================

/**
 * El folio siguiente a partir del ultimo.
 *
 * Es texto y no un entero porque la empresa puede querer prefijos por linea o
 * por ano. Lo que el motor garantiza es que el numero sube; el prefijo lo
 * respeta tal como venga.
 */
/**
 * El prefijo de la serie automatica de folios.
 *
 * Vive aqui y no suelto en el servicio porque la consulta que busca el
 * ultimo folio tiene que filtrar POR ESTA MISMA SERIE: si busca el ultimo
 * folio sin mas, un folio capturado a mano con otro prefijo se vuelve la base
 * de la numeracion automatica y la serie de la empresa se parte en dos.
 */
export const PREFIJO_FOLIO = 'OP';

export function folioSiguiente(ultimo: string | null, prefijo = PREFIJO_FOLIO): string {
  if (!ultimo) return `${prefijo}-000001`;

  const m = ultimo.match(/^(.*?)(\d+)$/);
  if (!m) {
    /* Un folio sin numero al final no se puede incrementar. En vez de inventar
     * uno que podria chocar, se dice. */
    throw new ValidationError(
      `El ultimo folio "${ultimo}" no acaba en numero, asi que no se cual sigue. `
      + 'Captura el folio a mano.',
    );
  }
  const [, base, num] = m;
  const siguiente = String(Number(num) + 1).padStart(num.length, '0');
  return `${base}${siguiente}`;
}

// ===========================================================================
// 5. LO QUE FALTA POR CONSUMIR
// ===========================================================================

export interface AvanceInsumo {
  productId: string;
  /** Lo que la orden congelo que hacia falta. */
  requerido: string;
  /** Lo que ya salio del almacen, menos lo devuelto. */
  consumidoNeto: string;
  /** Requerido menos consumido. Negativo si se paso. */
  pendiente: string;
  /** Que parte del requerido ya salio. */
  avancePct: string;
  /** Se paso de lo que la receta pedia. */
  excedido: boolean;
}

/**
 * Cuanto le falta a cada insumo.
 *
 * Consumir MAS de lo que la receta pedia no se prohibe: pasa de verdad -se
 * cayo material, la maquina se descalibro- y prohibirlo obligaria a mentir en
 * la captura, que es peor. Lo que el motor hace es MARCARLO, para que al
 * costear se vea por que ese lote salio caro.
 */
export function avanceDeInsumo(args: {
  productId: string;
  requerido: string | number;
  consumido: string | number;
  devuelto?: string | number;
}): AvanceInsumo {
  const req = aEntero(String(args.requerido));
  const cons = aEntero(String(args.consumido ?? 0));
  const dev = aEntero(String(args.devuelto ?? 0));
  const neto = cons - dev;
  const pend = req - neto;

  const pct = req > BigInt(0)
    ? aTexto(div(mul(neto, aEntero('100')), req), 2)
    : '0';

  return {
    productId: args.productId,
    requerido: aTexto(req, 6),
    consumidoNeto: aTexto(neto, 6),
    pendiente: aTexto(pend, 6),
    avancePct: pct,
    excedido: neto > req,
  };
}

// ===========================================================================
// 6. LA FRONTERA CON applyMovement
// ===========================================================================

/**
 * Pasa una cantidad exacta a lo que `applyMovement` acepta.
 *
 * POR QUE ESTO EXISTE: el motor de produccion lleva las cantidades como texto
 * exacto -enteros escalados a 18 decimales- y `applyMovement` recibe un
 * `number` de JavaScript. En el cruce se pierde exactitud, y ese cruce mueve
 * existencias de verdad.
 *
 * Que se pierde, medido y no supuesto: un `double` guarda ~15 a 17 cifras
 * significativas. La columna de la base es NUMERIC(15,6), o sea 9 enteros y 6
 * decimales: 15 cifras. Para cantidades de taller -miles de piezas, cientos de
 * kilos con 6 decimales- el double las representa sin perder nada.
 *
 * Donde SI se perderia es pasando de 9 cifras enteras, y eso la columna
 * tampoco lo admite. Por eso la funcion frena ahi, con un mensaje que explica
 * el limite en vez de dejar que la base conteste «numeric field overflow».
 */
export function aCantidadDeInventario(cantidad: string): number {
  const n = Number(cantidad);

  if (!Number.isFinite(n)) {
    throw new ValidationError(`"${cantidad}" no es una cantidad que se pueda mover.`);
  }
  if (n <= 0) {
    throw new ValidationError(
      `La cantidad a mover tiene que ser mayor que cero, y vino ${cantidad}. `
      + 'El sentido del movimiento lo da el tipo, no el signo.',
    );
  }
  if (n >= 1e9) {
    throw new ValidationError(
      `${cantidad} no cabe en el inventario: la columna admite hasta 9 cifras `
      + 'enteras. Si de verdad son tantas unidades, revisa si la unidad esta mal '
      + '-gramos donde van kilos, por ejemplo-, que es lo que suele pasar.',
    );
  }

  /* La columna guarda 6 decimales. Si vienen mas, hay que FRENAR, no recortar:
   * recortar dejaria el almacen con una cantidad distinta de la que la orden
   * dice que consumio, y esa diferencia reaparece despues como un descuadre
   * sin causa aparente.
   *
   * Se cuentan los decimales del TEXTO, no se comparan dos redondeos. Comparar
   * `aTexto(aEntero(cantidad), 6)` contra `aTexto(aEntero(n.toFixed(6)), 6)`
   * no detecta nada, porque los dos redondean igual: ese fue mi primer intento
   * y pasaba 1.0000005 tan contento. */
  const punto = cantidad.indexOf('.');
  const decimales = punto < 0 ? 0 : cantidad.trim().length - punto - 1;
  if (decimales > 6) {
    const quedaria = aTexto(aEntero(cantidad), 6);
    throw new ValidationError(
      `La cantidad ${cantidad} trae ${decimales} decimales y el inventario guarda 6: `
      + `moverla perderia exactitud (quedaria ${quedaria}). Redondeala antes de `
      + 'consumir, para que lo que diga la orden y lo que baje del almacen sean '
      + 'la misma cifra.',
    );
  }

  return Number(n.toFixed(6));
}
