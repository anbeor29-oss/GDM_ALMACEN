/**
 * Costeo de un lote — aritmetica pura, sin base de datos.
 *
 *  Recibe la receta ya leida y los costos ya consultados, y hace la cuenta.
 *  Separado de la base por lo mismo que unidades.ts: la cuenta es lo que hay
 *  que probar, y probarla no deberia necesitar Postgres.
 *
 *  LO QUE RESUELVE, EN ORDEN:
 *
 *    1. Escalar la receta del lote base al lote que se va a producir.
 *    2. Aplicar la merma de cada insumo: para 100 kg netos con 3% de merma hay
 *       que surtir 100/0.97 = 103.0928, NO 103. La diferencia parece poca y se
 *       multiplica por todo lo que se fabrique.
 *    3. Convertir cada insumo a la unidad en que el inventario lo lleva, con
 *       el motor de equivalencias. Si falta un factor, SE DETIENE.
 *    4. Valuar con el costo de referencia segun la politica de la empresa.
 *    5. Restar lo recuperable y los subproductos ANTES de repartir: esos pesos
 *       no los pagaron las piezas buenas.
 *    6. Dividir entre la salida principal.
 *
 *  POR QUE EL ORDEN IMPORTA: convertir antes de aplicar la merma da otro
 *  numero cuando la conversion no es lineal respecto de la merma, y restar lo
 *  recuperable despues de dividir reparte un costo que no existe.
 */

import { ValidationError } from '../../middleware/errorHandler';
import {
  Unidad, Equivalencia, convertir, ConversionImposible, _interno,
} from './unidades';

const { aEntero, aTexto, mul, div } = _interno;

/** Como se valua un insumo. Es la politica de la empresa, no una opcion del
 *  simulador: si se pudiera elegir aqui, dos personas obtendrian dos costos
 *  distintos para el mismo lote. */
export type PoliticaCosto = 'PROMEDIO' | 'ULTIMO' | 'CAPAS';

export interface InsumoReceta {
  productId: string;
  sku: string;
  nombre: string;
  /** Cuanto lleva EL LOTE BASE, en la unidad de la receta. */
  cantidad: string;
  /** La unidad en que esta escrita la receta. */
  unidad: Unidad;
  /** Por ciento que se pierde en el proceso. '3' = 3%. */
  mermaPct: string;
  esOpcional: boolean;
  /** La unidad en que el inventario lo lleva. Puede ser otra, y puede no
   *  saberse cuanto es: entonces null, y nunca la de la receta. */
  unidadInventario: Unidad | null;
  /** La clave con que el producto la llama, se sepa o no cuanto es. */
  claveInventario?: string;
  /** Por que no se sabe, y que hay que capturar. Solo cuando
   *  `unidadInventario` es null. */
  motivoUnidad?: string;
  arregloUnidad?: string;
  /** Costo por unidad de inventario. null = no hay costo conocido. */
  costoUnitario: string | null;
  /** Las equivalencias de ESE insumo, para poder convertir. */
  equivalencias: Equivalencia[];
  /** Si el insumo se fabrica, su costo unitario ya simulado. Tiene
   *  preferencia sobre `costoUnitario`: un semiterminado entra a su costo de
   *  fabricacion, no al de sus componentes. */
  costoFabricado?: string | null;
}

export interface SalidaReceta {
  productId: string;
  sku: string;
  nombre: string;
  tipo: 'PRINCIPAL' | 'SUBPRODUCTO' | 'RECUPERABLE';
  /** Cuanto sale DEL LOTE BASE. */
  cantidad: string;
  unidad: Unidad;
  /** A cuanto se valua lo que sale. Solo para subproductos y recuperables. */
  valorUnitario: string | null;
}

export interface OperacionReceta {
  secuencia: number;
  nombre: string;
  /** Minutos para EL LOTE BASE. */
  minutosMaquina: string;
  minutosHombre: string;
  centroCostoId: string | null;
}

export interface RecetaParaCostear {
  recetaId: string;
  versionId: string;
  version: number;
  estado: string;
  nombre: string;
  /** El lote sobre el que estan escritos los insumos. */
  cantidadBase: string;
  unidadBase: Unidad;
  insumos: InsumoReceta[];
  salidas: SalidaReceta[];
  operaciones: OperacionReceta[];
}

// ---------------------------------------------------------------------------
// Lo que devuelve
// ---------------------------------------------------------------------------

export interface InsumoCosteado {
  productId: string;
  sku: string;
  nombre: string;
  /** Lo que pide la receta, ya escalado, en su unidad. */
  cantidadNeta: string;
  /** Lo que hay que sacar del almacen contando la merma. */
  cantidadASurtir: string;
  unidad: string;
  /** Lo mismo, en la unidad del inventario. */
  cantidadInventario: string;
  unidadInventario: string;
  /** Como se convirtio, en palabras. Vacio si no hizo falta convertir. */
  conversion: string;
  /** Cuantas unidades de inventario salen de UNA unidad de la receta. */
  factorConversion: string;
  /** La merma que se aplico, en porcentaje. */
  mermaPct: string;
  costoUnitario: string | null;
  costoTotal: string | null;
  /** De donde salio el costo: del inventario o de fabricarlo. */
  origenCosto: 'inventario' | 'fabricado' | 'sin costo';
  esOpcional: boolean;
  /** Lo que impide costear este renglon, si algo lo impide. */
  problema?: string;
  /** Que hay que hacer para que deje de impedirlo. */
  comoSeArregla?: string;
  /**
   * Que clase de problema es. Hace falta porque no impiden lo mismo: sin
   * conversion no se sabe CUANTO material sacar; sin costo si se sabe, y lo
   * que falta es saber a cuanto entra al lote.
   */
  tipoProblema?: 'MERMA' | 'UNIDAD' | 'CONVERSION' | 'SIN_COSTO';
}

export interface SalidaCosteada {
  productId: string;
  sku: string;
  nombre: string;
  tipo: string;
  cantidad: string;
  unidad: string;
  valorUnitario: string | null;
  valorTotal: string | null;
}

export interface Simulacion {
  recetaId: string;
  versionId: string;
  version: number;
  estado: string;
  /** El factor con que se escalo: lote pedido / lote base. */
  escala: string;
  cantidadProducir: string;
  unidadProducir: string;

  insumos: InsumoCosteado[];
  salidas: SalidaCosteada[];

  /** Suma de los insumos que SI tienen costo. */
  costoMateriales: string;
  /** Lo que se resta antes de repartir: recuperables y subproductos. */
  valorRecuperado: string;
  /** Materiales menos recuperado. */
  costoDistribuible: string;
  /** Costo por unidad de la salida principal. */
  costoUnitario: string | null;

  /** Minutos totales, ya escalados. No cuestan hasta que cada etapa diga en que
   *  recurso se hace (fase 5): sin eso no se sabe que tarifa por hora aplicar. */
  minutosMaquina: string;
  minutosHombre: string;

  /** TRUE solo si TODOS los insumos obligatorios tienen costo. */
  completa: boolean;
  /** Lo que el usuario tiene que saber antes de creerse el numero. */
  avisos: string[];
}

// ---------------------------------------------------------------------------
// La cuenta
// ---------------------------------------------------------------------------

/**
 * Cuanto hay que surtir para que QUEDEN `neto` despues de la merma.
 *
 *   neto / (1 - merma)   y no   neto * (1 + merma)
 *
 * Con 100 kg netos y 3% de merma: 103.0928, no 103. Sacar 103 deja 99.91
 * netos y el lote se queda corto. Es el error clasico y no se ve hasta que
 * falta material a media produccion.
 */
export function surtirConMerma(neto: string, mermaPct: string): string {
  const m = aEntero(mermaPct);
  if (m === BigInt(0)) return aTexto(aEntero(neto), 6);

  const cien = aEntero('100');
  const resto = cien - m;
  if (resto <= BigInt(0)) {
    throw new ValidationError('Una merma del 100% no deja material que meter al producto.');
  }
  return aTexto(div(mul(aEntero(neto), cien), resto), 6);
}

export function costearLote(
  receta: RecetaParaCostear,
  cantidadProducir: string,
  unidadProducir: Unidad,
  politica: PoliticaCosto,
): Simulacion {
  const avisos: string[] = [];

  const principal = receta.salidas.find((s) => s.tipo === 'PRINCIPAL');
  if (!principal) {
    throw new ValidationError(
      'Esta versión no dice qué produce. Sin salida principal no hay entre qué '
      + 'dividir el costo.',
    );
  }

  // --- Escala -------------------------------------------------------------
  // Lo pedido frente a lo que sale del lote base, en la MISMA unidad.
  let pedidoEnUnidadPrincipal = cantidadProducir;
  let notaEscala = '';
  if (unidadProducir.codigo !== principal.unidad.codigo) {
    if (unidadProducir.magnitud !== principal.unidad.magnitud) {
      throw new ConversionImposible(
        `La receta produce ${principal.unidad.nombre} y se pidió en `
        + `${unidadProducir.nombre}. No se puede comparar una magnitud con otra.`,
        { de: unidadProducir.magnitud, a: principal.unidad.magnitud },
      );
    }
    const c = convertir(cantidadProducir, unidadProducir, principal.unidad, [], 12);
    pedidoEnUnidadPrincipal = c.cantidad;
    notaEscala = ` (${c.explicacion})`;
  }

  const escalaBig = div(aEntero(pedidoEnUnidadPrincipal), aEntero(principal.cantidad));
  const escala = aTexto(escalaBig, 8);
  if (notaEscala) avisos.push(`Se convirtió lo pedido${notaEscala}.`);

  // --- Insumos ------------------------------------------------------------
  const insumos: InsumoCosteado[] = [];
  let materiales = BigInt(0);
  let faltaAlguno = false;

  for (const ins of receta.insumos) {
    // 1. Escalar
    const neta = mul(aEntero(ins.cantidad), escalaBig);
    // 2. Merma — DESPUES de escalar y ANTES de convertir
    let aSurtir: bigint;
    let problema: string | undefined;
    let tipoProblema: InsumoCosteado['tipoProblema'];
    let comoSeArregla: string | undefined;
    try {
      aSurtir = aEntero(surtirConMerma(aTexto(neta, 12), ins.mermaPct));
    } catch (e: any) {
      aSurtir = neta;
      problema = e.message;
      tipoProblema = 'MERMA';
      comoSeArregla = 'Corrige la merma de ese insumo en la receta.';
    }

    // 3. Convertir a la unidad del inventario
    let cantInv = aSurtir;
    let conversion = '';
    let factorConversion = '1';
    const uInv = ins.unidadInventario;
    if (!uInv) {
      problema = ins.motivoUnidad
        || 'No se sabe en qué unidad lleva el almacén este material.';
      tipoProblema = 'UNIDAD';
      comoSeArregla = ins.arregloUnidad;
    } else if (ins.unidad.codigo !== uInv.codigo) {
      try {
        const c = convertir(
          aTexto(aSurtir, 12), ins.unidad, uInv, ins.equivalencias, 12,
        );
        cantInv = aEntero(c.cantidad);
        conversion = c.explicacion;
        /* El factor sale de convertir UNA unidad, no de dividir las dos
         * cantidades: esas ya vienen redondeadas y el cociente arrastraria el
         * redondeo. 1 kg entre 0.0008 es 1250 exacto. */
        factorConversion = convertir(
          '1', ins.unidad, uInv, ins.equivalencias, 12,
        ).cantidad;
      } catch (e: any) {
        problema = e instanceof ConversionImposible
          ? e.motivo
          : `No se pudo convertir: ${e.message}`;
        tipoProblema = 'CONVERSION';
        comoSeArregla = 'Captura la equivalencia del producto en Producción → Unidades y '
          + 'equivalencias, y vuelve a intentar.';
      }
    }

    // 4. Valuar. El costo de fabricacion manda sobre el del inventario: un
    //    semiterminado entra a lo que costo hacerlo, no a lo que valen sus
    //    componentes -eso ya se conto una vez-.
    const costoRef = ins.costoFabricado != null && ins.costoFabricado !== ''
      ? ins.costoFabricado
      : ins.costoUnitario;
    const origen: InsumoCosteado['origenCosto'] =
      ins.costoFabricado != null && ins.costoFabricado !== '' ? 'fabricado'
      : costoRef != null ? 'inventario'
      : 'sin costo';

    let costoTotal: string | null = null;
    if (!problema && costoRef != null) {
      const t = mul(cantInv, aEntero(costoRef));
      costoTotal = aTexto(t, 6);
      materiales += t;
    } else if (!problema && costoRef == null) {
      tipoProblema = 'SIN_COSTO';
      problema = ins.esOpcional
        ? 'Sin costo conocido. Como es opcional, no detiene el cálculo.'
        : 'Este material no tiene costo en el sistema: nunca ha entrado al almacén. '
          + 'En cuanto entre una compra suya, o un ajuste con su costo, se podrá costear.';
    }

    if (problema && !ins.esOpcional) faltaAlguno = true;

    insumos.push({
      productId: ins.productId,
      sku: ins.sku,
      nombre: ins.nombre,
      cantidadNeta: aTexto(neta, 6),
      cantidadASurtir: aTexto(aSurtir, 6),
      unidad: ins.unidad.codigo,
      cantidadInventario: aTexto(cantInv, 6),
      unidadInventario: uInv?.codigo ?? ins.claveInventario ?? '',
      conversion,
      factorConversion,
      mermaPct: ins.mermaPct,
      costoUnitario: costoRef,
      costoTotal,
      origenCosto: origen,
      esOpcional: ins.esOpcional,
      problema,
      comoSeArregla,
      tipoProblema,
    });
  }

  // --- Salidas ------------------------------------------------------------
  const salidas: SalidaCosteada[] = [];
  let recuperado = BigInt(0);

  for (const s of receta.salidas) {
    const cant = mul(aEntero(s.cantidad), escalaBig);
    let valorTotal: string | null = null;

    if (s.tipo !== 'PRINCIPAL') {
      if (s.valorUnitario != null && s.valorUnitario !== '') {
        const v = mul(cant, aEntero(s.valorUnitario));
        valorTotal = aTexto(v, 6);
        recuperado += v;
      } else {
        avisos.push(
          `"${s.nombre}" sale del proceso y no tiene valor capturado, así que se `
          + 'valua en cero. Eso deja todo el costo sobre el producto principal.',
        );
      }
    }

    salidas.push({
      productId: s.productId,
      sku: s.sku,
      nombre: s.nombre,
      tipo: s.tipo,
      cantidad: aTexto(cant, 6),
      unidad: s.unidad.codigo,
      valorUnitario: s.valorUnitario,
      valorTotal,
    });
  }

  // --- El reparto ---------------------------------------------------------
  // Lo recuperable se resta ANTES de dividir: esos pesos no los pagaron las
  // piezas buenas. Restarlo despues repartiria un costo que no existe.
  const distribuible = materiales - recuperado;
  const cantidadPrincipal = mul(aEntero(principal.cantidad), escalaBig);

  let costoUnitario: string | null = null;
  if (!faltaAlguno && cantidadPrincipal > BigInt(0)) {
    // Seis decimales: redondear a dos en cada paso desviaria el lote en pesos.
    costoUnitario = aTexto(div(distribuible, cantidadPrincipal), 6);
  }

  if (distribuible < BigInt(0)) {
    avisos.push(
      'Lo que se recupera vale más que los materiales. Revisa los valores de los '
      + 'subproductos: el costo del producto principal sale negativo.',
    );
  }

  // --- Minutos ------------------------------------------------------------
  let minMaq = BigInt(0);
  let minHom = BigInt(0);
  for (const op of receta.operaciones) {
    minMaq += mul(aEntero(op.minutosMaquina), escalaBig);
    minHom += mul(aEntero(op.minutosHombre), escalaBig);
  }

  if (receta.operaciones.length > 0) {
    avisos.push(
      `La receta declara ${aTexto(minHom, 2)} minutos de gente y ${aTexto(minMaq, 2)} `
      + 'de máquina. El costo unitario de arriba es sólo de materiales: la máquina y la '
      + 'energía van aparte, y la gente se cobra en la orden, repartiendo las horas del '
      + 'checador.',
    );
  } else {
    avisos.push('Solo se están contando materiales: esta receta no declara operaciones.');
  }

  if (receta.estado === 'BORRADOR') {
    avisos.push('Esta versión es un borrador. Se puede simular, pero no producir con ella.');
  }

  if (faltaAlguno) {
    avisos.push('Hay al menos un material obligatorio que no se puede costear, así que no hay '
      + 'costo unitario.');
  }

  return {
    recetaId: receta.recetaId,
    versionId: receta.versionId,
    version: receta.version,
    estado: receta.estado,
    escala,
    cantidadProducir: aTexto(cantidadPrincipal, 6),
    unidadProducir: principal.unidad.codigo,
    insumos,
    salidas,
    costoMateriales: aTexto(materiales, 6),
    valorRecuperado: aTexto(recuperado, 6),
    costoDistribuible: aTexto(distribuible, 6),
    costoUnitario,
    minutosMaquina: aTexto(minMaq, 4),
    minutosHombre: aTexto(minHom, 4),
    completa: !faltaAlguno,
    avisos,
  };
}

// ---------------------------------------------------------------------------
// Ciclos: lo que impide que el simulador se cuelgue
// ---------------------------------------------------------------------------

/**
 * Busca un ciclo en el arbol de recetas.
 *
 * Si el zapato lleva suela y la suela llevara zapato, explotar la receta seria
 * infinito. Tambien lo seria un ciclo mas largo -A lleva B, B lleva C, C lleva
 * A-, que es el que nadie ve al capturarlo.
 *
 * `hijosDe` da los productos que lleva la receta de un producto.
 * Devuelve el camino del ciclo, o null si no hay.
 */
export function buscarCiclo(
  raiz: string,
  hijosDe: (productId: string) => string[],
  profundidadMax = 10,
): string[] | null {
  const enCamino: string[] = [];
  const enCaminoSet = new Set<string>();
  const visitados = new Set<string>();

  function bajar(nodo: string, nivel: number): string[] | null {
    if (enCaminoSet.has(nodo)) {
      // Se volvio a un nodo que esta en el camino actual: eso es el ciclo.
      return [...enCamino.slice(enCamino.indexOf(nodo)), nodo];
    }
    if (visitados.has(nodo)) return null;      // ya se exploro y estaba limpio
    if (nivel > profundidadMax) {
      return [...enCamino, nodo, `(más de ${profundidadMax} niveles)`];
    }

    enCamino.push(nodo);
    enCaminoSet.add(nodo);

    for (const hijo of hijosDe(nodo)) {
      const ciclo = bajar(hijo, nivel + 1);
      if (ciclo) return ciclo;
    }

    enCamino.pop();
    enCaminoSet.delete(nodo);
    visitados.add(nodo);
    return null;
  }

  return bajar(raiz, 0);
}
