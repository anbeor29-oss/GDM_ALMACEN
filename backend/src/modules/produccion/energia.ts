/**
 * ENERGIA Y TARIFAS: la aritmetica. Sin base de datos.
 *
 * Aqui vive lo que hace falta para contestar cuatro preguntas que una empresa
 * pequena hoy no puede contestar:
 *
 *   1. ¿Cuanta energia trae un litro de gas? -se compra por litro y se consume
 *      como calor-.
 *   2. ¿Que sale mas barato, el gas o la luz? -no se puede comparar litros con
 *      kilowatts sin convertir-.
 *   3. ¿Cuanto de la factura le toca a este lote? -y el cargo por demanda NO
 *      va por consumo-.
 *   4. ¿Cuanto cuesta una hora de esta maquina? -y cuanto cuesta tenerla
 *      parada, que es distinto-.
 *
 * TODO CON LA MISMA ARITMETICA EXACTA DE LA FASE 1: enteros escalados a 18
 * decimales. Un kWh mal redondeado no se ve, pero multiplicado por 4,200 kWh
 * al mes y repartido entre lotes, si.
 *
 * LAS DOS REGLAS QUE NO SE NEGOCIAN
 *
 *  · El cargo por DEMANDA se reparte por capacidad instalada y horas normales,
 *    nunca por consumo (garantia G11). Es el costo de tener la maquina
 *    conectada, no de usarla: se comporta como fijo.
 *
 *  · La diferencia entre lo estimado y la factura NO se reparte sola (garantia
 *    G12). El motor la ensena, la nombra y pide decidir.
 */

import { ValidationError } from '../../middleware/errorHandler';
import { _interno } from './unidades';

const { aEntero, aTexto, mul, div } = _interno;

/** Un kWh son 3.6 MJ. Es una definicion, no un dato de proveedor. */
const MJ_POR_KWH = '3.6';

// ===========================================================================
// 1. CUANTA ENERGIA TRAE UN LITRO
// ===========================================================================

/**
 * Convierte una unidad de compra -un litro, un kilo, un costal- a kWh.
 *
 *     litros -> kg      con la densidad
 *     kg     -> MJ      con el poder calorifico
 *     MJ     -> kWh     entre 3.6
 *
 * Ejemplo del plan: el gas LP a 0.54 kg/L y 46.1 MJ/kg da
 *   1 L x 0.54 = 0.54 kg ; x 46.1 = 24.894 MJ ; / 3.6 = 6.915 kWh
 *
 * LOS NUMEROS SON DE REFERENCIA, NO DE LA EMPRESA. La mezcla del LP cambia con
 * la estacion y la humedad de la lena lo cambia todo. Por eso la fuente guarda
 * `fuente_dato`: quien dio estos valores.
 */
export function kwhPorUnidadCompra(
  densidadKgPorUnidad: string,
  poderCalorificoMjKg: string,
): string {
  const d = aEntero(densidadKgPorUnidad);
  const p = aEntero(poderCalorificoMjKg);
  if (d <= BigInt(0) || p <= BigInt(0)) {
    throw new ValidationError(
      'La densidad y el poder calorífico tienen que ser mayores que cero. '
      + 'Un combustible que no dice cuánta energía trae no sirve para comparar nada.',
    );
  }
  const mj = mul(d, p);
  return aTexto(div(mj, aEntero(MJ_POR_KWH)), 6);
}

/**
 * Lo que cuesta un kWh venido de esta fuente.
 *
 * ESTE ES EL NUMERO QUE NADIE TIENE A LA MANO, porque se compra en litros y se
 * paga en kilowatts. Con el se puede decidir si conviene el gas o la luz, que
 * es una decision de negocio, no de contabilidad.
 */
export function costoPorKwh(precioUnidad: string, kwhPorUnidad: string): string {
  const k = aEntero(kwhPorUnidad);
  if (k <= BigInt(0)) {
    throw new ValidationError('Sin saber cuántos kWh trae una unidad no se puede sacar el costo por kWh.');
  }
  return aTexto(div(aEntero(precioUnidad), k), 6);
}

export interface ComparacionFuente {
  codigo: string;
  nombre: string;
  precioUnidad: string;
  unidadCompra: string;
  kwhPorUnidad: string;
  costoPorKwh: string;
  /** Veces mas caro que la fuente mas barata. 1 = es la mas barata. */
  vecesLaMasBarata: string;
}

/**
 * Pone las fuentes una al lado de otra por lo que cuesta su kWh.
 * Ordena de la mas barata a la mas cara.
 */
export function compararFuentes(
  fuentes: Array<{ codigo: string; nombre: string; precioUnidad: string;
                   unidadCompra: string; kwhPorUnidad: string }>,
): ComparacionFuente[] {
  if (fuentes.length === 0) return [];

  const conCosto = fuentes.map((f) => ({
    ...f, costoPorKwh: costoPorKwh(f.precioUnidad, f.kwhPorUnidad),
  }));
  conCosto.sort((a, b) => (Number(a.costoPorKwh) < Number(b.costoPorKwh) ? -1 : 1));

  const barata = aEntero(conCosto[0].costoPorKwh);
  return conCosto.map((f) => ({
    ...f,
    vecesLaMasBarata: barata > BigInt(0)
      ? aTexto(div(aEntero(f.costoPorKwh), barata), 4)
      : '1',
  }));
}

// ===========================================================================
// 2. CUANTA ENERGIA GASTO ESTA MAQUINA
// ===========================================================================

export type MetodoEnergia = 'ESPECIFICO' | 'PLACA';

export interface EstimacionConsumo {
  metodo: MetodoEnergia;
  kwh: string;
  /** Como salio la cuenta, en palabras, para que se pueda revisar. */
  explicacion: string;
  aviso?: string;
}

/**
 * Estima los kWh que gasto una maquina, por uno de los dos caminos.
 *
 * NO DAN LO MISMO, y la diferencia es grande. Del ejemplo del plan:
 *
 *   (a) placa x carga x horas:  37.38 kW x 0.70 x 6 h = 157.00 kWh
 *   (b) especifico x cantidad:  0.85 kWh/kg x 100 kg  =  85.00 kWh
 *
 *   Difieren 72 kWh: el 85%.
 *
 * La placa es el MAXIMO. Una extrusora calienta fuerte al arrancar y despues
 * solo mantiene; aplicar el factor de carga a todas las horas sobreestima. Por
 * eso para procesos continuos -extrusion, inyeccion, horneado- manda el consumo
 * especifico, que es como la industria lo mide y como viene en la ficha de la
 * maquina. La placa queda para los intermitentes: troquelado, costura.
 */
export function estimarConsumo(args: {
  metodo: MetodoEnergia;
  horas?: string;
  potenciaKw?: string;
  factorCarga?: string;
  consumoEspecifico?: string;
  cantidadProcesada?: string;
  unidadProcesada?: string;
}): EstimacionConsumo {
  if (args.metodo === 'ESPECIFICO') {
    if (!args.consumoEspecifico || !args.cantidadProcesada) {
      throw new ValidationError(
        'Para estimar por consumo específico hacen falta los kWh por unidad y '
        + 'cuánto se procesó.',
      );
    }
    const kwh = mul(aEntero(args.consumoEspecifico), aEntero(args.cantidadProcesada));
    const u = args.unidadProcesada || 'unidad';
    return {
      metodo: 'ESPECIFICO',
      kwh: aTexto(kwh, 6),
      explicacion: `${args.consumoEspecifico} kWh/${u} x ${args.cantidadProcesada} ${u}`,
    };
  }

  if (!args.potenciaKw || !args.factorCarga || !args.horas) {
    throw new ValidationError(
      'Para estimar por placa hacen falta la potencia, el factor de carga y las horas.',
    );
  }
  const f = aEntero(args.factorCarga);
  const uno = aEntero('1');
  if (f <= BigInt(0) || f > uno) {
    throw new ValidationError(
      'El factor de carga va entre 0 y 1: es qué parte de la placa usa de verdad. '
      + 'Un 70% se captura como 0.70, no como 70.',
    );
  }
  const kwh = mul(mul(aEntero(args.potenciaKw), f), aEntero(args.horas));
  return {
    metodo: 'PLACA',
    kwh: aTexto(kwh, 6),
    explicacion: `${args.potenciaKw} kW x ${args.factorCarga} de carga x ${args.horas} h`,
    aviso: 'La placa es el máximo que la máquina puede jalar, no lo que jala. '
         + 'Para un proceso continuo -extrusión, inyección, horneado- el consumo '
         + 'específico en kWh por unidad procesada es más fiel.',
  };
}

// ===========================================================================
// 3. QUE PARTE DE LA FACTURA LE TOCA A ESTE LOTE
// ===========================================================================

export interface RepartoFactura {
  /** La parte que depende de cuanto se produjo. */
  porEnergia: string;
  /** La parte que depende de cuanto se tiene conectado. */
  porDemanda: string;
  /**
   * La demanda de este recurso que NO le toco al lote porque la maquina estuvo
   * conectada mas horas de las que produjo. Va al resultado del periodo, no al
   * inventario (garantia G3). Sin este numero, la demanda separada parece que
   * se evapora.
   */
  demandaOciosa: string;
  total: string;
  /** Lo que habria salido repartiendo TODO por kWh: el error que se evita. */
  siTodoPorKwh: string;
  diferencia: string;
  diferenciaPct: string;
  explicacion: string[];
}

/**
 * Reparte la factura electrica entre un lote. LA REGLA CENTRAL DE ESTA FASE.
 *
 * La factura lleva dos cargos que no se comportan igual:
 *
 *   Energia   4,200 kWh x $2.45  =  $10,290.00  <- depende de cuanto produces
 *   Demanda      38 kW  x $95    =  $ 3,610.00  <- depende de cuanto prendes
 *                                   ───────────
 *                                   $13,900.00    la demanda es el 26%
 *
 * ATENCION AL DATO QUE SE DIVIDE. La parte del recurso en la demanda sale de
 * sus kW instalados entre los kW FACTURADOS (37.3710 / 38), no entre el precio
 * por kW. Dividir kW entre pesos-por-kW no da una proporcion: no significa
 * nada. El borrador del plan tenia ese error y las cifras de aqui son las
 * recalculadas (ERRORES #173).
 *
 * Para un lote de 85 kWh que ocupo 6 de las 160 horas normales de una maquina
 * de 37.3710 kW instalados:
 *
 *   todo por kWh:  85/4200 x $13,900          = $281.31
 *   separado:      energia 85/4200 x $10,290  = $208.25
 *                  demanda $3,610 x (37.3710/38) x (6/160) = $133.13
 *                                                            ───────
 *                                                            $341.38
 *
 * Separar SUBE el costo del lote un 21%, no lo baja: esa maquina es casi toda
 * la demanda contratada y solo produjo 6 de 160 horas. Los $3,417 restantes de
 * su demanda son capacidad ociosa y salen del inventario, que es justo lo que
 * la garantia G3 manda.
 *
 * LA DEMANDA VA POR CAPACIDAD INSTALADA Y HORAS NORMALES. Es el costo de tener
 * la maquina conectada, no de usarla: se comporta como un costo fijo y entra en
 * la misma regla de capacidad normal que la depreciacion. Repartirla por
 * consumo haria que un mes flojo encareciera cada pieza, que es exactamente lo
 * que la garantia G3 impide.
 *
 * Por eso se devuelve TAMBIEN lo que habria salido del modo facil: para que la
 * pantalla pueda ensenar la diferencia en vez de afirmarla.
 */
export function repartirFactura(args: {
  /** kWh que consumio el lote. */
  kwhDelLote: string;
  /** kWh de toda la factura. */
  kwhFacturados: string;
  importeEnergia: string;
  /** El cargo por demanda del mes, en pesos. */
  importeDemanda: string;
  /** kW de demanda que cobro el proveedor. */
  demandaKwFacturada?: string;
  /** kW instalados del recurso que hizo el lote. */
  kwInstaladosDelRecurso?: string;
  /** Horas que el recurso dedico al lote. */
  horasDelLote?: string;
  /** Horas NORMALES del recurso en el mes. */
  horasNormalesMes?: string;
}): RepartoFactura {
  const explicacion: string[] = [];
  const kwhLote = aEntero(args.kwhDelLote);
  const kwhTotal = aEntero(args.kwhFacturados);

  if (kwhTotal <= BigInt(0)) {
    throw new ValidationError('La factura no trae kWh: sin eso no hay nada que repartir.');
  }

  // --- La energia: proporcional al consumo, que es lo correcto para ella ----
  const proporcion = div(kwhLote, kwhTotal);
  const porEnergia = mul(aEntero(args.importeEnergia), proporcion);
  explicacion.push(
    `Energía: ${args.kwhDelLote} de ${args.kwhFacturados} kWh `
    + `(${aTexto(mul(proporcion, aEntero('100')), 2)}%) sobre $${args.importeEnergia}`,
  );

  // --- La demanda: por capacidad instalada y horas normales ----------------
  let porDemanda = BigInt(0);
  let demandaOciosa = BigInt(0);
  const impDemanda = aEntero(args.importeDemanda);

  if (impDemanda > BigInt(0)) {
    const faltan = !args.demandaKwFacturada || !args.kwInstaladosDelRecurso
                || !args.horasDelLote || !args.horasNormalesMes;
    if (faltan) {
      throw new ValidationError(
        'Hay cargo por demanda, pero faltan los datos para repartirlo por capacidad '
        + 'instalada y horas normales. No se reparte por consumo: la demanda es el '
        + 'costo de tener la máquina conectada, no de usarla.',
      );
    }
    const dKw = aEntero(args.demandaKwFacturada!);
    const hNorm = aEntero(args.horasNormalesMes!);
    if (dKw <= BigInt(0) || hNorm <= BigInt(0)) {
      throw new ValidationError('Los kW de demanda y las horas normales tienen que ser mayores que cero.');
    }
    // parte del recurso en la demanda  x  parte del lote en sus horas normales
    const parteKw = div(aEntero(args.kwInstaladosDelRecurso!), dKw);
    const parteHoras = div(aEntero(args.horasDelLote!), hNorm);
    const demandaDelRecurso = mul(impDemanda, parteKw);
    porDemanda = mul(demandaDelRecurso, parteHoras);
    /* Lo que sobra de la demanda de ESTE recurso no desaparece: es el precio de
     * haberlo tenido conectado sin producir. Se devuelve aparte para que la
     * pantalla pueda ensenarlo, porque es la mitad de la historia que la cuenta
     * de "cuanto le toca al lote" se deja fuera. */
    demandaOciosa = demandaDelRecurso - porDemanda;

    explicacion.push(
      `Demanda: $${args.importeDemanda} x `
      + `(${args.kwInstaladosDelRecurso}/${args.demandaKwFacturada} kW instalados) x `
      + `(${args.horasDelLote}/${args.horasNormalesMes} h normales)`,
    );
    explicacion.push(
      'La demanda NO se reparte por consumo: es el costo de tener la máquina '
      + 'conectada. Por eso va por capacidad instalada y horas normales.',
    );
    if (demandaOciosa > BigInt(0)) {
      explicacion.push(
        `De la demanda de este recurso, $${aTexto(demandaOciosa, 2)} son de horas `
        + 'en que estuvo conectado sin producir. Eso es capacidad ociosa: va al '
        + 'resultado del periodo, no al costo del producto.',
      );
    }
  }

  const total = porEnergia + porDemanda;

  // --- Lo que habria salido del modo facil, para poder ensenar la diferencia
  const todo = aEntero(args.importeEnergia) + impDemanda;
  const siTodoPorKwh = mul(todo, proporcion);
  const diferencia = siTodoPorKwh - total;
  const diferenciaPct = total > BigInt(0)
    ? aTexto(div(mul(diferencia, aEntero('100')), total), 2)
    : '0';

  return {
    porEnergia: aTexto(porEnergia, 6),
    porDemanda: aTexto(porDemanda, 6),
    demandaOciosa: aTexto(demandaOciosa, 6),
    total: aTexto(total, 6),
    siTodoPorKwh: aTexto(siTodoPorKwh, 6),
    diferencia: aTexto(diferencia, 6),
    diferenciaPct,
    explicacion,
  };
}

// ===========================================================================
// 4. EL DESFASE DE FECHAS
// ===========================================================================

export interface TrozoMes {
  anio: number;
  mes: number;
  dias: number;
  /** Lo que le toca a este mes, prorrateado por dias. */
  cantidad: string;
  importe: string;
}

/**
 * Parte una factura entre los meses que toca, por dias.
 *
 * CFE factura del 15 al 15 y el costo de produccion es mensual. Asignar toda la
 * factura al mes en que cayo el recibo mete en marzo energia que se gasto en
 * febrero (garantia G14).
 *
 * Las fechas se tratan como FECHAS, sin hora ni zona: una factura del 15/02 al
 * 15/03 son 29 dias y ninguna conversion de zona puede moverlos un dia.
 */
export function prorratearPorDias(
  desde: string,   // AAAA-MM-DD
  hasta: string,   // AAAA-MM-DD
  cantidad: string,
  importe: string,
): TrozoMes[] {
  const [a1, m1, d1] = desde.split('-').map(Number);
  const [a2, m2, d2] = hasta.split('-').map(Number);
  if (!a1 || !m1 || !d1 || !a2 || !m2 || !d2) {
    throw new ValidationError('Las fechas van en AAAA-MM-DD.');
  }

  const ini = Date.UTC(a1, m1 - 1, d1);
  const fin = Date.UTC(a2, m2 - 1, d2);
  if (fin < ini) {
    throw new ValidationError('El periodo acaba antes de empezar.');
  }

  // Cuantos dias cae en cada mes. Se cuenta el dia final: una factura del 15/02
  // al 15/03 cubre los dos dias 15.
  const porMes = new Map<string, { anio: number; mes: number; dias: number }>();
  let dias = 0;
  for (let t = ini; t <= fin; t += 86400000) {
    const f = new Date(t);
    const a = f.getUTCFullYear();
    const m = f.getUTCMonth() + 1;
    const k = `${a}-${m}`;
    const ya = porMes.get(k);
    if (ya) ya.dias++;
    else porMes.set(k, { anio: a, mes: m, dias: 1 });
    dias++;
  }

  const total = aEntero(String(dias));
  const cant = aEntero(cantidad);
  const imp = aEntero(importe);

  const trozos = [...porMes.values()]
    .sort((x, y) => (x.anio - y.anio) || (x.mes - y.mes))
    .map((t) => {
      const parte = div(aEntero(String(t.dias)), total);
      return {
        anio: t.anio, mes: t.mes, dias: t.dias,
        cantidad: aTexto(mul(cant, parte), 6),
        importe: aTexto(mul(imp, parte), 2),
      };
    });

  /* El redondeo a dos decimales puede dejar un centavo suelto. Se le carga al
   * trozo mas grande, que es donde menos se nota, en vez de dejar que la suma
   * no de la factura (garantia G9).
   *
   * CON DOS TROZOS CASI NUNCA HACE FALTA -uno redondea hacia arriba y el otro
   * hacia abajo- y por eso es facil creer que esto sobra. Con TRES o mas puede
   * que todos redondeen hacia el mismo lado: del 01/01 al 10/03 por $1,000 los
   * tres trozos suman $1,000.01. */
  const sumaImp = trozos.reduce((s, t) => s + aEntero(t.importe), BigInt(0));
  const sobra = imp - sumaImp;
  if (sobra !== BigInt(0) && trozos.length > 0) {
    const mayor = trozos.reduce((a, b) => (b.dias > a.dias ? b : a));
    mayor.importe = aTexto(aEntero(mayor.importe) + sobra, 2);
  }

  return trozos;
}

// ===========================================================================
// 5. LA CONCILIACION: lo que no se reparte solo
// ===========================================================================

export interface Conciliacion {
  estimado: string;
  facturado: string;
  diferencia: string;
  /** La factura trae ESTE % mas de lo estimado. 1,100 sobre 3,100 = 35.48%. */
  diferenciaPctSobreEstimado: string;
  /** La diferencia es ESTA PARTE de la factura. 1,100 de 4,200 = 26.19%. */
  diferenciaPctSobreFactura: string;
  /** facturado / estimado. 1.3548 = por cada kWh estimado llegaron 1.35. */
  factor: string | null;
  /** Lo que la diferencia PUEDE ser, para que alguien elija. */
  candidatos: string[];
  /** Verdadero sólo cuando alguien ya dijo como se parte. */
  decidida: boolean;
  aviso: string;
}

/**
 * Compara lo estimado con la factura y ENSENA la diferencia. NO LA REPARTE.
 *
 * Del ejemplo del plan:
 *   estimado de las maquinas  3,100 kWh
 *   factura del mes           4,200 kWh
 *   diferencia                1,100 kWh (26%)  -> factor 1.3548
 *
 * Esos 1,100 kWh son alumbrado de nave, oficina, aire acondicionado, compresor
 * en vacio y maquinas prendidas sin producir. Repartirlos todos a los productos
 * infla el costo de todo lo que se fabrico ese mes en un 26%.
 *
 * Y hay una parte que NO puede entrar al inventario por mas que se quiera: la
 * de oficina y ventas es gasto del periodo (garantia G13).
 *
 * Por eso esta funcion devuelve el factor y los nombres de lo que la diferencia
 * puede ser, y marca `decidida: false`. Quien decide es una persona.
 */
export function conciliar(
  estimadoKwh: string,
  facturadoKwh: string,
  reparto?: { aIndirectos: string; aGasto: string; aOciosa: string },
): Conciliacion {
  const est = aEntero(estimadoKwh);
  const fac = aEntero(facturadoKwh);
  const dif = fac - est;

  const factor = est > BigInt(0) ? aTexto(div(fac, est), 6) : null;

  /* DOS PORCENTAJES, no uno, y los dos son ciertos:
   *
   *   1,100 / 3,100 = 35.48%  la factura trae esto MAS de lo estimado
   *   1,100 / 4,200 = 26.19%  la diferencia es esta PARTE de la factura
   *
   * Quien mira el recibo piensa en el segundo; quien revisa las estimaciones
   * necesita el primero. Dar solo uno y llamarlo "la diferencia" invita a leer
   * el que no es. */
  const pctSobreEst = est > BigInt(0)
    ? aTexto(div(mul(dif, aEntero('100')), est), 2) : null;
  const pctSobreFac = fac > BigInt(0)
    ? aTexto(div(mul(dif, aEntero('100')), fac), 2) : '0';

  const base: Conciliacion = {
    estimado: aTexto(est, 6),
    facturado: aTexto(fac, 6),
    diferencia: aTexto(dif, 6),
    diferenciaPctSobreEstimado: pctSobreEst ?? '0',
    diferenciaPctSobreFactura: pctSobreFac,
    factor,
    candidatos: [
      'Alumbrado de nave y servicios de planta (va a indirectos)',
      'Oficina, ventas y administración (va al GASTO, no al inventario)',
      'Compresor en vacío y máquinas prendidas sin producir (capacidad ociosa)',
    ],
    decidida: false,
    aviso: '',
  };

  if (!reparto) {
    if (!factor) {
      base.aviso = 'No hay consumo estimado con que comparar la factura. Captura el '
                 + 'método de estimación de cada máquina.';
    } else if (dif < BigInt(0)) {
      /* LO ESTIMADO PASA A LA FACTURA, y eso casi nunca significa que las
       * maquinas gasten de menos. Lo que suele faltar es una factura: el
       * estimado cubre el mes completo y la factura que llega del 15 al 15 solo
       * aporta su parte prorrateada. Decir "sobran kWh" sin decir esto manda a
       * revisar las estimaciones, que es el sitio equivocado. */
      base.aviso = `Lo estimado pasa a lo facturado en ${aTexto(-dif, 2)} kWh `
        + `(factor ${factor}). Antes de tocar las estimaciones, revisa si falta `
        + 'capturar alguna factura del mes: el estimado cubre el mes completo y '
        + 'una factura del 15 al 15 solo aporta los días que caen dentro. Si ya '
        + 'están todas, entonces sí: las máquinas están estimadas de más, o no '
        + 'trabajaron las horas normales que tienen capturadas.';
      base.candidatos = [
        'Falta capturar una factura del mes (lo más común)',
        'Las máquinas no trabajaron las horas normales capturadas',
        'El consumo por hora o el consumo específico está alto',
      ];
    } else {
      base.aviso = `La factura trae ${pctSobreEst}% más de lo estimado -el `
        + `${pctSobreFac}% de la factura- (factor ${factor}). Esta diferencia NO `
        + 'se reparte sola: hay que decir qué parte es de planta, qué parte es de '
        + 'oficina -que va al gasto- y qué parte es de máquinas prendidas sin '
        + 'producir.';
    }
    return base;
  }

  // --- Ya hay reparto: comprobar que se PUEDE repartir y que cuadra -------

  /* UN DEFICIT NO SE REPARTE. Si lo estimado pasa a la factura, no hay kWh de
   * mas que colocar en indirectos, gasto u ociosa: hay un dato mal. Repartir
   * cantidades negativas entre tres bolsas no arregla nada y mete numeros que
   * la base rechaza de todos modos. */
  if (dif < BigInt(0)) {
    throw new ValidationError(
      `Lo estimado pasa a lo facturado en ${aTexto(-dif, 2)} kWh: no hay diferencia `
      + 'que repartir. Revisa si falta capturar alguna factura del mes o si las '
      + 'estimaciones están altas, y vuelve a conciliar.',
    );
  }

  const partes: Array<[string, string]> = [
    ['indirectos de planta', reparto.aIndirectos],
    ['gasto del periodo', reparto.aGasto],
    ['capacidad ociosa', reparto.aOciosa],
  ];
  for (const [nombre, v] of partes) {
    if (aEntero(v) < BigInt(0)) {
      throw new ValidationError(
        `El reparto a ${nombre} es negativo (${v} kWh). Las tres partes son `
        + 'cantidades de energía: ninguna puede ser menor que cero.',
      );
    }
  }

  const sumaReparto = aEntero(reparto.aIndirectos)
                    + aEntero(reparto.aGasto)
                    + aEntero(reparto.aOciosa);
  const sobra = dif - sumaReparto;

  /* TOLERANCIA DE REDONDEO, no de captura.
   *
   * Cualquier reparto por porcentaje deja residuo: el 50/30/20 de 927.586207
   * suma 927.586206. Exigir cuadre al micro-kWh haria imposible repartir sin
   * calculadora, y nadie captura seis decimales a mano.
   *
   * Por eso se admite hasta UN MICRO-kWh de diferencia -0.000001- y ahi se
   * acaba. Un error de captura de verdad es de kilowatts enteros, no de
   * millonesimas: ese sigue frenando. */
  const TOLERANCIA = aEntero('0.000001');
  const abs = sobra < BigInt(0) ? -sobra : sobra;

  if (abs > TOLERANCIA) {
    throw new ValidationError(
      `El reparto suma ${aTexto(sumaReparto, 6)} kWh y la diferencia es `
      + `${aTexto(dif, 6)} kWh: sobran ${aTexto(sobra, 6)}. Tienen que cuadrar: si `
      + 'no, quedan kilowatts sin explicar o explicados dos veces.',
    );
  }

  base.decidida = true;
  base.aviso = `Repartida: ${reparto.aIndirectos} kWh a indirectos de planta, `
             + `${reparto.aGasto} kWh al gasto del periodo y `
             + `${reparto.aOciosa} kWh a capacidad ociosa.`;
  return base;
}

// ===========================================================================
// 6. CUANTO CUESTA UNA HORA, Y CUANTO CUESTA ESTAR PARADO
// ===========================================================================

export interface ComponentesTarifa {
  costoDirectoHora: string;
  factorPrestaciones: string;
  depreciacionHora: string;
  mantenimientoHora: string;
  energiaHora: string;
  otrosHora: string;
}

export interface TarifaCalculada {
  /** El sueldo base por hora, sin cargas. */
  directo: string;
  /** Lo que las prestaciones y cargas patronales anaden. */
  prestaciones: string;
  /** directo + prestaciones. */
  manoObra: string;
  /** depreciacion + mantenimiento + energia + otros. */
  indirecto: string;
  /** El total por hora. */
  total: string;
  desglose: string[];
}

/**
 * Arma la tarifa por hora a partir de sus componentes.
 *
 * LA TARIFA NO ES EL SALARIO. Un operario que gana $60 la hora cuesta mas que
 * $60: lleva aguinaldo, vacaciones, prima, IMSS, INFONAVIT. Ese factor se
 * captura aparte -no se adivina- y se ve de que esta hecha la cifra.
 *
 * Y la nomina YA genero su poliza con el sueldo. Produccion carga contra una
 * cuenta PUENTE que se concilia cada mes, para que el gasto no se cuente dos
 * veces (garantia G2). Eso es de la fase 7; aqui solo se calcula.
 */
export function armarTarifa(c: ComponentesTarifa): TarifaCalculada {
  /* Para leer: siempre dos decimales, y mas solo si los trae. */
  const pesos = (n: bigint) => {
    const [entero, decimal = ''] = aTexto(n, 6).split('.');
    return `$${entero}.${decimal.padEnd(2, '0')}/h`;
  };
  const directo = aEntero(c.costoDirectoHora);
  const factor = aEntero(c.factorPrestaciones);
  const cien = aEntero('100');

  if (factor < BigInt(0)) {
    throw new ValidationError('El factor de prestaciones no puede ser negativo.');
  }

  const prestaciones = div(mul(directo, factor), cien);
  const manoObra = directo + prestaciones;
  const indirecto = aEntero(c.depreciacionHora) + aEntero(c.mantenimientoHora)
                  + aEntero(c.energiaHora) + aEntero(c.otrosHora);

  const desglose: string[] = [];
  if (directo > BigInt(0)) {
    desglose.push(`Directo: ${pesos(directo)}`);
    if (factor > BigInt(0)) {
      desglose.push(
        `Prestaciones y cargas (${c.factorPrestaciones}%): ${pesos(prestaciones)}`,
      );
    } else {
      desglose.push(
        'Sin factor de prestaciones. Un sueldo sin aguinaldo, vacaciones, prima, '
        + 'IMSS e INFONAVIT cuesta menos en el papel de lo que cuesta de verdad.',
      );
    }
  }
  if (aEntero(c.depreciacionHora) > BigInt(0)) {
    desglose.push(`Depreciación: ${pesos(aEntero(c.depreciacionHora))}`);
  }
  if (aEntero(c.mantenimientoHora) > BigInt(0)) {
    desglose.push(`Mantenimiento: ${pesos(aEntero(c.mantenimientoHora))}`);
  }
  if (aEntero(c.energiaHora) > BigInt(0)) {
    desglose.push(`Energía: ${pesos(aEntero(c.energiaHora))}`);
  }
  if (aEntero(c.otrosHora) > BigInt(0)) {
    desglose.push(`Otros: ${pesos(aEntero(c.otrosHora))}`);
  }

  return {
    directo: aTexto(directo, 6),
    prestaciones: aTexto(prestaciones, 6),
    manoObra: aTexto(manoObra, 6),
    indirecto: aTexto(indirecto, 6),
    total: aTexto(manoObra + indirecto, 6),
    desglose,
  };
}

/**
 * La depreciacion por hora de una maquina.
 *
 *     MOI x tasa anual / 12 / horas NORMALES del mes
 *
 * DOS COSAS QUE SE LEEN MAL Y DESCUADRAN EL CIERRE (ERRORES #174):
 *
 * 1. LA TASA ES UNA FRACCION, NO UN PORCENTAJE. En `activos_fijos.tasa_anual`
 *    el 10% se guarda como 0.10, y hay un CHECK que lo obliga: la columna solo
 *    admite de 0 a 1. Dividir entre 100 aqui daria una depreciacion por hora
 *    cien veces menor, y la tarifa quedaria practicamente sin el costo de la
 *    maquina sin que nada avisara.
 *
 * 2. LA BASE ES EL MOI COMPLETO, no (MOI - residual). Asi lo hace
 *    `calcularDepreciacion` en accounting/activos-fijos.service.ts, que es lo
 *    que genera la poliza mensual. El valor residual decide CUANDO se deja de
 *    depreciar -cuando lo acumulado llega a MOI menos residual-, no cuanto se
 *    deprecia cada mes. Si esta funcion restara el residual, la tarifa por hora
 *    y la poliza de depreciacion dirian cifras distintas para la misma maquina.
 *
 * Linea recta, como el resto de NEXO (LISR 33-35). Entre horas NORMALES, no
 * reales: si no, un mes flojo encarece cada pieza.
 */
export function depreciacionPorHora(
  moi: string,
  /** FRACCION: 0.10 para el 10%, igual que activos_fijos.tasa_anual. */
  tasaAnualFraccion: string,
  horasNormalesMes: string,
): string {
  const base = aEntero(moi);
  const tasa = aEntero(tasaAnualFraccion);
  const horas = aEntero(horasNormalesMes);

  if (horas <= BigInt(0)) {
    throw new ValidationError(
      'Sin horas normales no se puede sacar la depreciación por hora. '
      + 'Y no se usan las horas reales: dividir entre lo que la máquina '
      + 'trabajo mete el costo de estar parada dentro del producto.',
    );
  }
  if (tasa > aEntero('1')) {
    throw new ValidationError(
      `La tasa anual va como fracción: 0.10 para el 10%, no 10. Recibí ${tasaAnualFraccion}, `
      + 'que sería depreciar el activo entero varias veces en un año.',
    );
  }
  if (base <= BigInt(0) || tasa <= BigInt(0)) return '0';

  const anual = mul(base, tasa);
  const mensual = div(anual, aEntero('12'));
  return aTexto(div(mensual, horas), 6);
}

export interface Absorcion {
  horasNormales: string;
  horasReales: string;
  tarifaHora: string;
  /** Lo que de verdad se aplico a los productos. */
  absorbido: string;
  /** Lo que costo tener el recurso disponible y no se uso. */
  noAbsorbido: string;
  /** Que parte de la capacidad se uso. */
  ocupacionPct: string;
  aviso?: string;
}

/**
 * Separa lo que absorbieron los productos de lo que costo estar parado.
 *
 * GARANTIA G3, y es de las que mas dinero mueven. Si una maquina puede dar 160
 * horas al mes y trabajo 40:
 *
 *   · Dividir su costo entre 40 cuadruplica el costo de cada pieza y mete en el
 *     inventario el precio de estar parada. Al venderlas, el margen miente.
 *   · Dividir entre 160 y mandar las 120 restantes al resultado del periodo
 *     deja el producto a su costo y pone el costo de la capacidad ociosa donde
 *     se ve: en el estado de resultados del mes.
 *
 * Lo segundo es lo correcto y es lo que hace esta funcion.
 */
/** «12768» → «12,768.00»: un importe en un aviso se lee como dinero. */
function pesosLegibles(s: string): string {
  const [entero, dec = ''] = s.split('.');
  return `${entero.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${dec.padEnd(2, '0').slice(0, 2)}`;
}

export function absorcion(
  horasNormales: string, horasReales: string, tarifaHora: string,
): Absorcion {
  const hNorm = aEntero(horasNormales);
  const hReal = aEntero(horasReales);
  const tar = aEntero(tarifaHora);

  if (hNorm <= BigInt(0)) {
    throw new ValidationError('Las horas normales tienen que ser mayores que cero.');
  }

  const absorbido = mul(hReal, tar);
  const capacidad = mul(hNorm, tar);
  const noAbsorbido = capacidad - absorbido;
  const ocupacion = div(mul(hReal, aEntero('100')), hNorm);

  const r: Absorcion = {
    horasNormales: aTexto(hNorm, 2),
    horasReales: aTexto(hReal, 2),
    tarifaHora: aTexto(tar, 6),
    absorbido: aTexto(absorbido, 2),
    noAbsorbido: aTexto(noAbsorbido, 2),
    ocupacionPct: aTexto(ocupacion, 2),
  };

  if (noAbsorbido > BigInt(0)) {
    r.aviso = `Se usaron ${r.horasReales} de ${r.horasNormales} horas `
            + `(${r.ocupacionPct}%). Los $${pesosLegibles(r.noAbsorbido)} de capacidad no usada `
            + 'van al resultado del periodo, NO al costo del producto.';
  } else if (noAbsorbido < BigInt(0)) {
    r.aviso = `Se trabajaron ${r.horasReales} horas sobre una capacidad normal de `
            + `${r.horasNormales}. Se aplicó de más: o la capacidad normal está `
            + 'baja, o hubo tiempo extra. Conviene revisarla.';
  }

  return r;
}

/**
 * Lo que cuesta una pieza de herramienta que se gasta por uso.
 *
 * Un molde de suelas dura unas 50,000 inyecciones. Su costo se reparte entre
 * esas, NO se carga al lote que lo estreno.
 */
export function costoPorPiezaHerramienta(costo: string, vidaUtilPiezas: string): string {
  const v = aEntero(vidaUtilPiezas);
  if (v <= BigInt(0)) {
    throw new ValidationError(
      'Sin vida útil en piezas no se puede repartir el costo de una herramienta. '
      + 'Cargarlo entero al lote que la estrenó encarece ese lote y abarata los demás.',
    );
  }
  return aTexto(div(aEntero(costo), v), 6);
}
