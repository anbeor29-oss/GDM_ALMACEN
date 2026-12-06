/**
 * Las dos casillas nuevas: `producto:manage` y `catalogo_web:manage`.
 *
 * POR QUÉ ESTO SE PRUEBA
 * Hasta antes de este cambio, el catálogo de productos se escribía con sólo
 * tener sesión: cualquiera con cuenta en la empresa daba de alta, editaba y
 * borraba productos. Al catálogo web le pasaba lo mismo, y encima prenderlo
 * publica la lista de precios de la casa a quien tenga la dirección.
 *
 * Son cuatro cosas que, si alguien las deshace sin darse cuenta, no rompen
 * ninguna pantalla —y por eso no se notarían—:
 *
 *   1. Las dos llaves están en el catálogo CAPABILITIES. De ahí sale la
 *      casilla de Usuarios → Permisos; si no están, no hay forma de otorgarlas
 *      y el candado deja fuera a todo mundo.
 *   2. TODA ruta que ESCRIBE productos las pide, incluidos los dos
 *      importadores (plantilla y XML). Un candado que se brinca subiendo un
 *      archivo no es un candado.
 *   3. LEER no cambia. El que antes consultaba el catálogo lo sigue
 *      consultando: este cambio no le quita nada a nadie.
 *   4. El router PÚBLICO del catálogo no pide capacidad. El visitante no tiene
 *      sesión; pedírsela apagaría el catálogo para todos.
 *
 * Es estructural —lee los archivos— porque la suite no toca base de datos.
 * Vale igual: lo que se vigila es dónde está puesta la puerta, no un cálculo.
 */
import * as fs from 'fs';
import * as path from 'path';
import { CAPABILITIES, GROUP_CAPABILITIES, NO_HEREDA_MANAGER } from '../auth/capabilities';

const AQUI = __dirname;
const leer = (...p: string[]) => fs.readFileSync(path.join(AQUI, ...p), 'utf8');

const PRODUCTOS = leer('products.routes.ts');
const IMPORT_XML = leer('products-import.routes.ts');
const FOTOS = leer('products-fotos.routes.ts');
const CAT_CONFIG = leer('products-catalogo-web.routes.ts');
const COTIZACIONES = leer('..', 'cotizaciones', 'cotizaciones.routes.ts');
const CAT_PUBLICO = leer('..', 'cotizaciones', 'catalogo-web.routes.ts');
const APP = leer('..', '..', 'app.ts');

const FRONT = path.join(AQUI, '..', '..', '..', '..', 'frontend', 'src');
const CAP_FRONT = fs.readFileSync(path.join(FRONT, 'utils', 'capacidades.ts'), 'utf8');
const PANTALLA_PRODUCTOS = fs.readFileSync(path.join(FRONT, 'pages', 'Products.tsx'), 'utf8');
const PANTALLA_CATALOGO = fs.readFileSync(
  path.join(FRONT, 'pages', 'catalogo', 'CatalogoWebAdmin.tsx'), 'utf8');

/** El código sin comentarios: aquí se CITA lo que no se hace, y un detector
 *  que lea comentarios acusaría a quien documentó la decisión. */
const sinComentarios = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

describe('las dos llaves existen y se pueden otorgar', () => {
  it('están en el catálogo, que es de donde sale la casilla', () => {
    expect(Object.keys(CAPABILITIES)).toContain('producto:manage');
    expect(Object.keys(CAPABILITIES)).toContain('catalogo_web:manage');
  });

  it('traen etiqueta en español: el ADMIN que las otorga lee eso, no la clave', () => {
    for (const k of ['producto:manage', 'catalogo_web:manage']) {
      expect(CAPABILITIES[k].length).toBeGreaterThan(12);
      expect(CAPABILITIES[k]).not.toMatch(/[:_]/);   // no es la clave repetida
    }
  });

  it('el gerente las hereda: el cambio no le quita nada a quien ya trabajaba', () => {
    expect(NO_HEREDA_MANAGER).not.toContain('producto:manage');
    expect(NO_HEREDA_MANAGER).not.toContain('catalogo_web:manage');
  });

  it('ventas trae las dos, porque reparte el catálogo y descubre lo que falta', () => {
    expect(GROUP_CAPABILITIES.VENTAS).toContain('producto:manage');
    expect(GROUP_CAPABILITIES.VENTAS).toContain('catalogo_web:manage');
  });

  it('almacén y compras dan de alta productos, pero no publican precios', () => {
    expect(GROUP_CAPABILITIES.ALMACEN).toContain('producto:manage');
    expect(GROUP_CAPABILITIES.COMPRAS).toContain('producto:manage');
    expect(GROUP_CAPABILITIES.ALMACEN).not.toContain('catalogo_web:manage');
    expect(GROUP_CAPABILITIES.COMPRAS).not.toContain('catalogo_web:manage');
  });
});

describe('escribir productos pide la llave', () => {
  it('el alta, la edición y el borrado la piden', () => {
    const src = sinComentarios(PRODUCTOS);
    expect(src).toMatch(/const puedeEscribirProductos = requireCapability\('producto:manage'\)/);
    /* Las tres rutas que escriben, cada una con el guardia en su lista. */
    expect(src).toMatch(/router\.post\(\s*'\/',\s*puedeEscribirProductos/);
    expect(src).toMatch(/router\.put\(\s*'\/:id',\s*puedeEscribirProductos/);
    expect(src).toMatch(/router\.delete\(\s*'\/:id',\s*puedeEscribirProductos/);
  });

  it('los DOS importadores también: con uno abierto, la casilla no sirve', () => {
    expect(sinComentarios(PRODUCTOS))
      .toMatch(/router\.post\('\/importar-plantilla', puedeEscribirProductos/);
    expect(sinComentarios(IMPORT_XML))
      .toMatch(/router\.post\(\s*'\/import-xml',\s*requireCapability\('producto:manage'\)/);
  });

  it('subir y quitar fotos la piden: la foto es parte del producto', () => {
    const src = sinComentarios(FOTOS);
    expect(src).toMatch(/router\.post\('\/:id\/fotos', puedeEscribirProductos/);
    expect(src).toMatch(/router\.delete\('\/fotos\/:mediaId', puedeEscribirProductos/);
  });

  it('LEER no cambia: ninguna ruta GET de productos pide capacidad', () => {
    for (const src of [PRODUCTOS, FOTOS, CAT_CONFIG]) {
      const gets = sinComentarios(src).match(/router\.get\([^;]*?asyncHandler/g) || [];
      for (const g of gets) {
        expect(g).not.toMatch(/requireCapability|puedeEscribirProductos/);
      }
    }
  });
});

describe('la configuración del catálogo web', () => {
  it('cambiarla pide su propia llave, no la de productos', () => {
    expect(sinComentarios(CAT_CONFIG))
      .toMatch(/router\.put\('\/catalogo-web', requireCapability\('catalogo_web:manage'\)/);
  });

  it('verla sólo pide sesión: el enlace se reparte, esconderlo no protege nada', () => {
    const src = sinComentarios(CAT_CONFIG);
    expect(src).toMatch(/router\.use\(authenticateToken\)/);
    expect(src).toMatch(/router\.get\('\/catalogo-web', asyncHandler/);
  });

  it('ya NO cuelga de cotizaciones, que está cerrado con el módulo invoices', () => {
    /* Era un 403 real: la opción vive en el menú de Productos, y una empresa
     * con Productos y sin Facturas no podía ni ver su propio enlace. */
    expect(sinComentarios(COTIZACIONES)).not.toMatch(/catalogo-web/);
  });

  it('se monta antes que productsRoutes, para que /products/:id no se la coma', () => {
    const conf = APP.indexOf('productsCatalogoWebRoutes);');
    const prods = APP.indexOf('productsRoutes);');
    expect(conf).toBeGreaterThan(0);
    expect(conf).toBeLessThan(prods);
  });

  it('se monta SIN módulo, igual que productsRoutes', () => {
    const linea = APP.split('\n').find((l) => l.includes('productsCatalogoWebRoutes)')) || '';
    expect(linea).not.toMatch(/gated\(/);
  });
});

describe('el catálogo público sigue siendo público', () => {
  it('su router no pide capacidad: el visitante no tiene sesión', () => {
    const src = sinComentarios(CAT_PUBLICO);
    expect(src).not.toMatch(/requireCapability/);
    expect(src).not.toMatch(/authenticateToken/);
  });
});

describe('las pantallas no ofrecen lo que va a ser negado', () => {
  it('el frente conoce las dos llaves con la misma cadena que el servidor', () => {
    expect(CAP_FRONT).toMatch(/producto:\s*'producto:manage'/);
    expect(CAP_FRONT).toMatch(/catalogoWeb:\s*'catalogo_web:manage'/);
  });

  it('Productos esconde alta, importadores y borrado sin la llave', () => {
    expect(PANTALLA_PRODUCTOS).toMatch(/const puedeEditar = puede\(CAP\.producto\)/);
    expect(PANTALLA_PRODUCTOS).toMatch(/\{puedeEditar && <ImportXMLButton/);
    expect(PANTALLA_PRODUCTOS).toMatch(/puedeEditar \?/);
  });

  it('Catálogo web deja ver y copiar el enlace, pero no cambiarlo', () => {
    expect(PANTALLA_CATALOGO).toMatch(/const puedeCatalogo = puede\(CAP\.catalogoWeb\)/);
    expect(PANTALLA_CATALOGO).toMatch(/disabled=\{guardando \|\| !puedeCatalogo\}/);
    /* Copiar el enlace NO se bloquea: es lo único que esa pantalla sirve para
     * el que sólo mira. */
    expect(sinComentarios(PANTALLA_CATALOGO)).toMatch(/onClick=\{copiar\}/);
  });

  it('y avisa cuando la empresa no tiene Facturas, donde caen las solicitudes', () => {
    expect(PANTALLA_CATALOGO).toMatch(/cfg\.verEnFacturas === false/);
  });
});
