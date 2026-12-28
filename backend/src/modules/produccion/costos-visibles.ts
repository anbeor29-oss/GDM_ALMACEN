/**
 * VER COSTOS ES UNA HABILIDAD APARTE (decidido el 28/12/2026).
 *
 * La gente de planta trabaja con cantidades, horas y ordenes. Los pesos —la
 * tarifa de cada persona, el costo de la orden, el simulador en pesos— son de
 * quien tiene `produccion:costos`. La tarifa de una persona es su sueldo con
 * prestaciones: enseñarla es enseñar sueldos.
 *
 * EL CANDADO ES EL SERVIDOR. Esconder la columna en la pantalla no basta: el
 * importe viajaria igual en la respuesta y cualquiera lo ve en el navegador.
 * Este filtro lo quita ANTES de responder.
 *
 * POR QUE UNA LISTA Y NO UNA EXPRESION. «peso» y «pesa» son gramos en las
 * equivalencias; «total» en el catalogo de unidades es un conteo. Una regla
 * por patron se llevaria esos datos o dejaria pasar un importe con nombre
 * raro. La lista se revisa con una prueba que recorre las respuestas reales.
 *
 * Los textos que traen un importe ("Los $12,000.00 de capacidad no usada…")
 * tambien se quitan: un aviso es otra forma de decir la cifra.
 */
import { Request, Response, NextFunction } from 'express';

export const CAMPOS_DE_PESOS = new Set<string>([
  'absorbido', 'noAbsorbido',
  'avg_cost', 'avgCost', 'last_cost', 'lastCost', 'unitCost', 'unit_cost',
  'costo', 'costoDirectoHora', 'costoDistribuible', 'costoFabricado', 'costoKwh',
  'costoMaterial', 'costoMateriales', 'costoPorKwh', 'costoTotal', 'costoUnitario',
  'costo_unitario', 'costo_total', 'costoEstandar', 'costoReal', 'costoProvisional',
  'costoEntregado', 'costoAjuste', 'costoMermaAnormal', 'costoNormal',
  'depreciacionHora', 'mantenimientoHora', 'energiaHora', 'otrosHora', 'factorPrestaciones',
  'importe', 'importes', 'importeDelMes', 'importeDemanda', 'importeEnergia',
  'importeMaquina', 'importeTotal', 'importeManoObra', 'importeMaterial',
  'otrosCargos', 'pesos', 'precio', 'precioUnidad', 'siTodoPorKwh',
  'tarifa', 'tarifaHora', 'tarifa_hora', 'total', 'unitario',
  'valor', 'valorRecuperado', 'valorResidual', 'valorTotal', 'valorUnitario', 'valor_unitario',
  'variacion', 'ajusteAlCierre', 'calculada',
  // Fase 6: el cierre.
  'valorSubproductos', 'distribuible', 'costoBuenas', 'costoPorProcesada', 'costoEstandarUnitario',
  'valorEntregado', 'valorEntregadoPrevio', 'costoUltimaEntrega', 'unitarioUltimaEntrega',
  'costoCierre',
  // Fase 8: la revision del cierre (A4).
  'porPieza', 'cambioPorPieza', 'sumaFactores', 'unitarioEstandar', 'unitarioReal',
]);

/**
 * Nombres que a veces son un importe y a veces un grupo con horas o kWh:
 * `maquina: '120.00'` en la foto del cierre, `maquina: {horas, importe}` en la
 * conversion. Se quitan solo cuando son cifra; si son objeto se entra a
 * limpiarlos (y ahi `importe` ya sale por la lista de arriba).
 */
export const CAMPOS_DE_PESOS_SI_SON_CIFRA = new Set<string>([
  'material', 'materiales', 'manoObra', 'maquina', 'energia', 'gente', 'subproductos',
]);

/** Un texto que trae una cantidad de dinero: «$1,412.00», «$ 70», «-$3». */
const TRAE_PESOS = /\$\s?-?\d/;

export function quitarImportes<T>(valor: T): T {
  const limpia = (v: any): any => {
    if (Array.isArray(v)) {
      return v.filter((x) => !(typeof x === 'string' && TRAE_PESOS.test(x))).map(limpia);
    }
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      const fuera: any = {};
      for (const [k, x] of Object.entries(v)) {
        if (CAMPOS_DE_PESOS.has(k)) continue;
        if (CAMPOS_DE_PESOS_SI_SON_CIFRA.has(k) && (typeof x === 'string' || typeof x === 'number')) continue;
        if (typeof x === 'string' && TRAE_PESOS.test(x)) continue;
        fuera[k] = limpia(x);
      }
      return fuera;
    }
    return v;
  };
  return limpia(valor);
}

export const CAP_COSTOS = 'produccion:costos';

/**
 * Se monta en cada router de produccion que devuelve pesos. A quien tiene la
 * capacidad no le cambia nada; a quien no, le quita los importes y avisa con
 * la cabecera `X-Costos-Ocultos`, para que la pantalla no confunda «oculto»
 * con «sin costo».
 */
export function ocultarCostosSinPermiso() {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.user) return next();
      const { userHasCapability } = await import('../auth/capabilities');
      if (await userHasCapability(req.user.userId, req.user.role, CAP_COSTOS)) return next();
      const json = res.json.bind(res);
      res.setHeader('X-Costos-Ocultos', '1');
      res.json = ((cuerpo: any) => json(quitarImportes(cuerpo))) as any;
      return next();
    } catch (e) {
      return next(e);
    }
  };
}
