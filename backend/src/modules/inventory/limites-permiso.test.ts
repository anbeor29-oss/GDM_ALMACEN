/**
 * Quién puede fijar el mínimo y el máximo de un producto.
 *
 * EL PROBLEMA QUE ESTO CIERRA
 * Fijar el mínimo pedía `inventory:adjust`, la misma llave que autoriza MOVER
 * existencias. No es lo mismo: escribir un mínimo no mueve una sola pieza, es
 * decir cuánto conviene tener. Atarlos tenía dos costos, y los dos se vieron:
 *
 *   · A un USER corriente —que es como nace casi todo mundo— la columna de
 *     acciones de Existencias le salía VACÍA. Ni botón, ni explicación. Eso no
 *     se lee como «te falta un permiso», se lee como «el sistema no sirve».
 *   · Para que pudiera capturar un número había que darle, de paso, el poder
 *     de hacer entradas y salidas de almacén.
 *
 * Ahora pasa con CUALQUIERA de las dos: `inventory:adjust` (el encargado de
 * almacén) o `producto:manage` (quien mantiene el catálogo). Lo que NO cambió
 * es quién mueve existencias.
 *
 * Es estructural —lee los archivos— porque la suite no toca base de datos.
 * Vale igual: lo que se vigila es dónde está puesta la puerta.
 */
import * as fs from 'fs';
import * as path from 'path';
import { CAPABILITIES, GROUP_CAPABILITIES } from '../auth/capabilities';

/* Se normaliza el fin de línea. El repositorio tiene archivos en CRLF y otros
 * en LF —Windows de por medio—, y una aserción que busca "...,\n};" pasa o
 * falla según en qué máquina se clonó. Eso no es lo que se está probando. */
const leer = (...p: string[]) =>
  fs.readFileSync(path.join(__dirname, ...p), 'utf8').replace(/\r\n/g, '\n');

const RUTAS = leer('inventory.routes.ts');
const MIDDLEWARE = leer('..', '..', 'middleware', 'authentication.ts');
const PANTALLA = leer(
  '..', '..', '..', '..', 'frontend', 'src', 'pages', 'Inventory.tsx',
);

/** El cuerpo de una ruta, desde su `router.<verbo>('<ruta>'` hasta el siguiente. */
function bloqueDeRuta(fuente: string, firma: string): string {
  const i = fuente.indexOf(firma);
  if (i < 0) throw new Error(`No encontré la ruta ${firma}`);
  const j = fuente.indexOf('asyncHandler', i);
  return fuente.slice(i, j < 0 ? i + 400 : j);
}

describe('fijar mínimo y máximo: la puerta', () => {
  it('el endpoint acepta las DOS capacidades, no sólo la de ajustes', () => {
    const bloque = bloqueDeRuta(RUTAS, "router.put(\n  '/stock-limits'");
    expect(bloque).toContain('requireAnyCapability');
    expect(bloque).toContain('inventory:adjust');
    expect(bloque).toContain('producto:manage');
    /* Y que no se haya quedado la llave sola de antes. */
    expect(bloque).not.toContain("requireCapability('inventory:adjust')");
  });

  it('MOVER existencias sigue pidiendo sólo autorizar ajustes', () => {
    /* Lo que se abrió fue capturar un número, no hacer entradas y salidas.
     * Si alguien algún día afloja ésta por copiar la de arriba, se ve aquí. */
    const bloque = bloqueDeRuta(RUTAS, "router.post(\n  '/adjust'");
    expect(bloque).toContain("requireCapability('inventory:adjust')");
    expect(bloque).not.toContain('producto:manage');
  });

  it('requireAnyCapability existe y está exportado', () => {
    expect(MIDDLEWARE).toContain('export const requireAnyCapability');
    /* En el export por omisión también: si falta, quien lo importe de ahí
     * recibe undefined y la ruta se monta sin guardia. */
    expect(MIDDLEWARE).toContain('  requireAnyCapability,\n};');
  });

  it('resuelve con el conjunto EFECTIVO, no capacidad por capacidad', () => {
    /* Un viaje a la base por cada capacidad de la lista, en cada petición
     * protegida, es el tipo de costo que nadie vuelve a mirar. */
    const i = MIDDLEWARE.indexOf('export const requireAnyCapability');
    const bloque = MIDDLEWARE.slice(i, i + 1200);
    expect(bloque).toContain('getEffectiveCapabilities');
  });
});

describe('a quién le abre la puerta de verdad', () => {
  it('producto:manage es una capacidad del catálogo', () => {
    /* Si no estuviera, no habría casilla en Usuarios → Permisos y la puerta
     * quedaría cerrada para todos los que no ajustan. */
    expect(Object.keys(CAPABILITIES)).toContain('producto:manage');
  });

  it('la traen los grupos que mantienen el catálogo', () => {
    for (const grupo of ['VENTAS', 'ALMACEN', 'COMPRAS']) {
      expect(GROUP_CAPABILITIES[grupo]).toContain('producto:manage');
    }
  });

  it('NO la trae un USER por el solo hecho de serlo', () => {
    /* El punto de abrirla era que la tuviera quien mantiene el catálogo, no
     * que cualquiera con sesión pueda mover el mínimo de todo el inventario.
     * USER_BASELINE no se exporta: se lee del archivo. */
    const CAPS = leer('..', 'auth', 'capabilities.ts');
    const i = CAPS.indexOf('const USER_BASELINE');
    const linea = CAPS.slice(i, CAPS.indexOf(';', i));
    expect(linea).toContain('inventory:view');
    expect(linea).not.toContain('producto:manage');
    expect(linea).not.toContain('inventory:adjust');
  });
});

describe('la pantalla no ofrece lo que el servidor va a negar', () => {
  it('el botón Mín/Máx depende de su propio permiso', () => {
    expect(PANTALLA).toContain('const puedeLimites = puedeAjustar || puede(CAP.producto);');
    expect(PANTALLA).toContain('{puedeLimites && (');
  });

  it('ya no cuelga del permiso de traspasos, que no tiene nada que ver', () => {
    expect(PANTALLA).not.toContain('{(puedeAjustar || puedeTraspasar) && (');
  });

  it('cuando no hay ningún botón, la columna lo dice en vez de quedarse muda', () => {
    /* Una celda vacía se lee como una falla del sistema. Este guión con su
     * explicación es la diferencia entre «no sirve» y «te falta un permiso». */
    expect(PANTALLA).toContain('{!hayAcciones && (');
    expect(PANTALLA).toContain('Usuarios → Permisos');
  });
});
