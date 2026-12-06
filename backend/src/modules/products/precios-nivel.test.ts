/**
 * NIVELES DE PRECIO — pruebas de la cuenta y de las reglas que no se ven.
 *
 * Lo que se prueba aquí no es que el código corra: es que el precio que el
 * mostrador va a cobrar sea el que alguien decidió. Las dos reglas que un
 * cambio futuro puede romper sin que nadie lo note:
 *
 *   1. El precio ESCRITO A MANO no se recalcula cuando sube el precio de lista.
 *      Si se recalculara, el precio negociado con un cliente desaparecería en
 *      silencio al actualizar la lista.
 *   2. `wholesale_price` SIEMPRE es el espejo del nivel elegido. Media
 *      aplicación lee esa columna; si deja de reflejar el nivel, la ficha dice
 *      una cosa y la caja cobra otra.
 */

import fs from 'fs';
import path from 'path';
import {
  NIVELES, PCT_ARRANQUE, normalizar, precioConPct, pctDePrecio,
  precioDeNivel, nivelesDeArranque,
} from './precios-nivel.service';

const leer = (p: string) => fs.readFileSync(path.join(__dirname, p), 'utf8');
/** El código sin sus comentarios: lo que la máquina va a ejecutar. */
const sinComentarios = (s: string) =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const SERVICIO = leer('precios-nivel.service.ts');
const VENTA_RAPIDA = leer('venta-rapida.service.ts');
const RUTAS = leer('products.routes.ts');
const PRODUCTOS = leer('products.service.ts');

describe('niveles de precio — la cuenta', () => {
  it('son cinco y arrancan en 5, 7, 10, 15 y 20 por ciento', () => {
    expect(NIVELES).toBe(5);
    expect(PCT_ARRANQUE).toEqual([5, 7, 10, 15, 20]);
    expect(nivelesDeArranque().map((x) => x.n)).toEqual([1, 2, 3, 4, 5]);
  });

  it('el por ciento baja el precio de lista', () => {
    expect(precioConPct(100, 5)).toBe(95);
    expect(precioConPct(100, 7)).toBe(93);
    expect(precioConPct(100, 20)).toBe(80);
    /* Y redondea a centavos: un precio con tres decimales no se puede cobrar. */
    expect(precioConPct(99.99, 7)).toBe(92.99);
  });

  it('el precio escrito a mano deduce su por ciento', () => {
    expect(pctDePrecio(100, 90)).toBe(10);
    expect(pctDePrecio(100, 93)).toBe(7);
    /* Sin precio de lista no hay por ciento que deducir, y dividir entre cero
     * daría Infinity: eso acabaría guardado en la base. */
    expect(pctDePrecio(0, 90)).toBe(0);
  });

  it('nunca pasa de 100% ni baja de 0%', () => {
    const n = normalizar(100, [{ n: 1, pct: 180 }, { n: 2, pct: -40 }]);
    expect(n[0].pct).toBe(100);
    expect(n[0].precio).toBe(0);
    expect(n[1].pct).toBe(0);
    expect(n[1].precio).toBe(100);
  });
});

describe('niveles de precio — lo que llega de la pantalla', () => {
  it('siempre devuelve cinco niveles, venga lo que venga', () => {
    expect(normalizar(100, null)).toHaveLength(5);
    expect(normalizar(100, [])).toHaveLength(5);
    expect(normalizar(100, [{ n: 3, pct: 11 }])).toHaveLength(5);
    expect(normalizar(100, 'basura' as any)).toHaveLength(5);
    expect(normalizar(100, [{ n: 99, pct: 1 }, { n: 0, pct: 2 }])).toHaveLength(5);
  });

  it('un nivel repetido se queda con el primero, no con el último', () => {
    const n = normalizar(100, [{ n: 2, pct: 7 }, { n: 2, pct: 33 }]);
    expect(n[1].pct).toBe(7);
  });

  it('rellena con los por cientos de la empresa lo que la pantalla no mandó', () => {
    const casa = [
      { n: 1, nombre: 'Socio', pct: 6, activo: true },
      { n: 2, nombre: 'Mayorista', pct: 9, activo: true },
    ];
    const n = normalizar(200, [{ n: 1, pct: 4, activo: true }], casa);
    expect(n[0].pct).toBe(4);            // lo que mandó la pantalla
    expect(n[1].pct).toBe(9);            // el de la casa
    expect(n[1].nombre).toBe('Mayorista');
    expect(n[2].pct).toBe(PCT_ARRANQUE[2]); // y los que la casa tampoco trae
  });

  it('un nivel nace prendido, pero se puede apagar', () => {
    expect(normalizar(100, [{ n: 1, pct: 5 }])[0].activo).toBe(true);
    expect(normalizar(100, [{ n: 1, pct: 5, activo: false }])[0].activo).toBe(false);
  });
});

describe('niveles de precio — el precio escrito a mano', () => {
  it('se conserva cuando cambia el precio de lista', () => {
    const guardado = [
      { n: 1, pct: 5, precio: 95, activo: true },
      { n: 2, pct: 7, precio: 90, activo: true, manual: true },
    ];
    /* El precio de lista subió de 100 a 120: el nivel 1 se recalcula del por
     * ciento, el nivel 2 —escrito a mano— se queda donde estaba. */
    const n = normalizar(120, guardado, undefined, true);
    expect(n[0].precio).toBe(114);   // 120 - 5%
    expect(n[1].precio).toBe(90);    // intocable
    expect(n[1].manual).toBe(true);
  });

  it('al mover el por ciento, el precio deja de ser manual', () => {
    /* Es la regla de la pantalla: tocar el por ciento es decir "calcúlalo tú".
     * Se prueba aquí porque el servidor recibe ya ese `manual: false`. */
    const n = normalizar(100, [{ n: 1, pct: 12, precio: 0, manual: false }]);
    expect(n[0].precio).toBe(88);
  });
});

describe('el mayoreo del punto de venta', () => {
  it('el precio de un nivel apagado no se puede usar', () => {
    const n = normalizar(100, [{ n: 1, pct: 5, activo: false }]);
    expect(precioDeNivel(n, 1)).toBeNull();
  });

  it('sin nivel elegido no hay precio de nivel', () => {
    const n = normalizar(100, null);
    expect(precioDeNivel(n, null)).toBeNull();
    expect(precioDeNivel(n, undefined)).toBeNull();
  });

  it('wholesale_price se escribe junto con el nivel, no por separado', () => {
    /* Si un día alguien guarda los niveles sin tocar wholesale_price, la ficha
     * y la caja se separan. El UPDATE tiene que llevar las tres columnas. */
    const upd = SERVICIO.slice(SERVICIO.indexOf('export async function guardarNivelesProducto'));
    expect(upd).toMatch(/precio_niveles = \$3::jsonb/);
    expect(upd).toMatch(/nivel_mayoreo\s+= \$4/);
    expect(upd).toMatch(/wholesale_price = \$5/);
  });

  it('un nivel apagado o sin precio se rechaza como mayoreo', () => {
    expect(SERVICIO).toMatch(/esta apagado en este producto/);
    expect(SERVICIO).toMatch(/no tiene precio/);
  });

  it('el mayoreo escrito a mano suelta el nivel SÓLO si cambió', () => {
    /* La ficha del producto manda `wholesalePrice` siempre, aunque se haya
     * abierto para corregir una letra del nombre. Desligar el nivel en cada
     * guardado apagaría el escalón elegido sin que nadie lo tocara. */
    const bloque = PRODUCTOS.slice(
      PRODUCTOS.indexOf('EL MAYOREO ESCRITO A MANO GANA'),
      PRODUCTOS.indexOf('stock_quantity !== undefined')
    );
    expect(bloque).toMatch(/enCentavos\(nuevo\) !== enCentavos\(antes\)/);
    expect(bloque).toMatch(/fields\.push\('nivel_mayoreo = NULL'\)/);
  });

  it('al cambiar el precio de lista se recalculan los niveles', () => {
    expect(PRODUCTOS).toMatch(/if \(data\.base_price !== undefined\)/);
    expect(PRODUCTOS).toMatch(/recalcularTrasCambioDePrecio\(companyId, productId\)/);
  });

  it('no se le inventan escalones a un producto que nunca se configuró', () => {
    const f = SERVICIO.slice(SERVICIO.indexOf('export async function recalcularTrasCambioDePrecio'));
    expect(f).toMatch(/if \(!Array\.isArray\(p\.precio_niveles\) \|\| p\.precio_niveles\.length === 0\) return null;/);
  });
});

describe('venta rápida', () => {
  it('nace sin existencias, que es lo que evita el kardex falso', () => {
    /* `pos.service` decide si descuenta inventario preguntando si el producto
     * tiene renglón en warehouse_stock. La venta rápida no lo crea. */
    expect(sinComentarios(VENTA_RAPIDA)).not.toMatch(/warehouse_stock/);
    expect(sinComentarios(VENTA_RAPIDA)).not.toMatch(/applyMovement/);
    expect(sinComentarios(VENTA_RAPIDA)).not.toMatch(/inventory_movements/);
    /* Y la razón queda escrita, para que el próximo no "arregle" la falta. */
    expect(VENTA_RAPIDA).toMatch(/POR QUE NO MUEVE EXISTENCIAS/);
  });

  it('reusa el producto que ya existe en lugar de reventar', () => {
    /* `createProduct` rechaza dos productos con la misma clave SAT y nombre.
     * Ese error no puede acabar en la cara del cajero. */
    expect(VENTA_RAPIDA).toMatch(/es_venta_rapida/);
    expect(VENTA_RAPIDA).toMatch(/reusado: true/);
  });

  it('NO le cambia el precio a un producto del catálogo', () => {
    /* Mover la lista de precios de la casa desde el mostrador sería un daño
     * silencioso: se detiene y se dice con qué SKU buscarlo. */
    expect(VENTA_RAPIDA).toMatch(/ya esta en el catalogo con el SKU/);
  });

  it('usa el MISMO createProduct, con sus validaciones del Anexo 20', () => {
    expect(VENTA_RAPIDA).toMatch(/productsService\.createProduct\(/);
    expect(VENTA_RAPIDA).not.toMatch(/INSERT INTO products/);
  });

  it('propone la clave genérica 01010101 y la unidad H87', () => {
    expect(VENTA_RAPIDA).toMatch(/CLAVE_SAT_GENERICA = '01010101'/);
    expect(VENTA_RAPIDA).toMatch(/UNIDAD_GENERICA = 'H87'/);
  });

  it('tiene dos puertas con permisos distintos', () => {
    /* El cajero vende con 'pos:sell' y no administra el catálogo; quien
     * factura entra por la de productos con 'producto:manage'. */
    expect(RUTAS).toMatch(/router\.post\('\/venta-rapida', puedeEscribirProductos/);
  });
});

describe('las rutas nuevas', () => {
  it('las de ruta fija van ANTES de /:id', () => {
    /* Express toma la primera que casa: '/niveles-precio' también casa con
     * '/:id', y puesta después contestaría 404. */
    const iNiveles = RUTAS.indexOf("router.get('/niveles-precio'");
    const iVenta = RUTAS.indexOf("router.post('/venta-rapida'");
    const iId = RUTAS.indexOf("  '/:id',");
    expect(iNiveles).toBeGreaterThan(0);
    expect(iVenta).toBeGreaterThan(0);
    expect(iId).toBeGreaterThan(iNiveles);
    expect(iId).toBeGreaterThan(iVenta);
  });

  it('escribir pide capacidad; leer no', () => {
    expect(RUTAS).toMatch(/router\.put\('\/niveles-precio', puedeEscribirProductos/);
    expect(RUTAS).toMatch(/router\.put\('\/:id\/niveles', puedeEscribirProductos/);
    expect(RUTAS).toMatch(/router\.get\('\/:id\/niveles', asyncHandler/);
  });
});
