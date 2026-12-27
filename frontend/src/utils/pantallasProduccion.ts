/**
 * Las pantallas de PRODUCCIÓN y las de otros menús que producción toca.
 *
 * Están en un solo lugar porque las leen dos: el menú lateral (`Layout`) y la
 * barra de enlaces que lleva cada pantalla (`EnlacesRelacionados`). Con dos
 * listas, un día una ofrece un camino que la otra ya no tiene.
 *
 * `modulo` es el permiso de la RUTA, el mismo que pide `ModuleRoute`. Un enlace
 * a una pantalla que va a rebotar a quien le da clic es peor que no tenerlo.
 */
import type { ModuleKey } from './permissions';

export interface Pantalla {
  to: string;
  /** El emoji con el que el menú elige su ícono de línea (ver `NAV_ICON`). */
  icono: string;
  rotulo: string;
  modulo: ModuleKey;
  /** Para qué ir. Sale al pasar el ratón por el enlace. */
  para: string;
}

export type ClavePantalla =
  | 'ordenes' | 'manoObra' | 'contabilizacion' | 'recetas' | 'recursos' | 'energia' | 'unidades'
  | 'productos' | 'existencias' | 'kardex' | 'faltantes' | 'compras' | 'activoFijo';

export const PANTALLAS: Record<ClavePantalla, Pantalla> = {
  // --- Las propias ---------------------------------------------------------
  ordenes: {
    to: '/produccion/ordenes', icono: '📋', rotulo: 'Órdenes de producción', modulo: 'produccion',
    para: 'Lo que se va a fabricar: apartar, sacar y devolver material',
  },
  manoObra: {
    to: '/produccion/mano-obra', icono: '⏱️', rotulo: 'Mano de obra y capacidad', modulo: 'produccion',
    para: 'Las horas del checador repartidas a las órdenes, y lo que no se usó del mes',
  },
  contabilizacion: {
    to: '/produccion/contabilidad', icono: '🧾', rotulo: 'Contabilización', modulo: 'produccion',
    para: 'La póliza de cada orden cerrada, el costo de ventas y los puentes del mes',
  },
  recetas: {
    to: '/produccion/recetas', icono: '🍳', rotulo: 'Recetas y costo', modulo: 'produccion',
    para: 'Qué lleva cada producto y cuánto costaría un lote',
  },
  recursos: {
    to: '/produccion/recursos', icono: '🔧', rotulo: 'Centros de costo y recursos', modulo: 'produccion',
    para: 'Las máquinas y la gente, y lo que cuesta su hora',
  },
  energia: {
    to: '/produccion/energia', icono: '⚡', rotulo: 'Energía', modulo: 'produccion',
    para: 'Luz, gas y combustibles, llevados todos a kWh',
  },
  unidades: {
    to: '/produccion/unidades', icono: '⚖️', rotulo: 'Unidades y equivalencias', modulo: 'products',
    para: 'Cuántas piezas trae un kilo, cuánto pesa un metro cuadrado',
  },
  // --- Las de otros menús --------------------------------------------------
  productos: {
    to: '/products', icono: '📦', rotulo: 'Productos', modulo: 'products',
    para: 'El catálogo: código, unidad y precio',
  },
  existencias: {
    to: '/inventory', icono: '📊', rotulo: 'Existencias', modulo: 'inventory',
    para: 'Lo que hay en cada almacén y lo que ya está apartado',
  },
  kardex: {
    to: '/kardex', icono: '📒', rotulo: 'Kardex', modulo: 'inventory',
    para: 'Cada entrada y salida de un producto, con su documento',
  },
  faltantes: {
    to: '/faltantes', icono: '🚨', rotulo: 'Faltantes', modulo: 'purchasing',
    para: 'Lo agotado y lo que está por debajo de su mínimo',
  },
  compras: {
    to: '/purchase-orders', icono: '📝', rotulo: 'Órdenes de compra', modulo: 'purchasing',
    para: 'Pedirle material al proveedor',
  },
  activoFijo: {
    to: '/contabilidad/activo-fijo', icono: '🏗️', rotulo: 'Activo fijo · Depreciación', modulo: 'contabilidad',
    para: 'La máquina como activo: su valor y su depreciación',
  },
};

/** El menú «Producción», en este orden: primero lo de todos los días. */
export const MENU_PRODUCCION: ClavePantalla[] =
  ['ordenes', 'manoObra', 'contabilizacion', 'recetas', 'recursos', 'energia', 'unidades'];

/** Lo que producción toca y vive en otro menú. */
export const DE_OTROS_MENUS: ClavePantalla[] =
  ['productos', 'existencias', 'kardex', 'faltantes', 'compras', 'activoFijo'];

/** Una orden en particular. */
export const rutaOrden = (id: string) => `${PANTALLAS.ordenes.to}?orden=${encodeURIComponent(id)}`;

/** Las equivalencias de un producto en particular. */
export const rutaUnidades = (productoId: string) =>
  `${PANTALLAS.unidades.to}?producto=${encodeURIComponent(productoId)}`;

/** El kardex de un producto en particular. */
export const rutaKardex = (productoId: string) =>
  `${PANTALLAS.kardex.to}?producto=${encodeURIComponent(productoId)}`;
