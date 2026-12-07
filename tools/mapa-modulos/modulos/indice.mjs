/**
 * Los módulos que se agregaron después de los tres primeros.
 *
 * Cada archivo de esta carpeta exporta `modulo`, `flujo` y `tabla`; aquí se
 * juntan y en `datos.mjs` se pegan a los tres que nacieron con el documento.
 * El ORDEN de esta lista es el orden de las hojas del PDF.
 */
import * as contabilidad from './contabilidad.mjs';
import * as nomina from './nomina.mjs';
import * as xmlSat from './xml-sat.mjs';
import * as tesoreria from './tesoreria.mjs';
import * as pos from './punto-de-venta.mjs';
import * as cartaPorte from './carta-porte.mjs';
import * as checador from './checador.mjs';
import * as panelFiscal from './panel-fiscal.mjs';
import * as ecommerce from './ecommerce.mjs';
import * as plataforma from './plataforma.mjs';
import * as bases from './bases.mjs';

const TODOS = [
  contabilidad,
  nomina,
  xmlSat,
  tesoreria,
  pos,
  cartaPorte,
  checador,
  panelFiscal,
  ecommerce,
  plataforma,
  bases,
];

export const MODULOS_EXTRA = TODOS.map((m) => m.modulo);
export const FLUJOS_EXTRA = TODOS.map((m) => m.flujo);
export const TABLAS_EXTRA = TODOS.map((m) => m.tabla);
