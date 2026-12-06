/**
 * El catálogo web es la ÚNICA pantalla de NEXO que cualquiera puede abrir sin
 * cuenta. Eso cambia qué hay que vigilar: no que la cuenta cuadre, sino que un
 * desconocido no pueda hacer de más.
 *
 * Estas pruebas fijan las cuatro decisiones que no se ven leyendo un archivo
 * solo, y que si alguien deshace sin darse cuenta no rompen nada visible:
 *
 *   1. El PRECIO lo pone el servidor, no el navegador.
 *   2. Un catálogo apagado no contesta.
 *   3. El router público NO lleva auth de router (mataría media API).
 *   4. La cotización se crea con el MISMO motor que la de la pantalla, para
 *      que el folio, el tope y el PDF le sirvan igual.
 *
 * Parte es estructural —lee el código— porque la suite no toca base de datos.
 * Vale igual: lo que se vigila son decisiones de forma, no de cálculo.
 */
import * as fs from 'fs';
import * as path from 'path';
import { slugificar, enlaceDe } from './catalogo-web.service';

const AQUI = __dirname;
const SERVICIO = fs.readFileSync(path.join(AQUI, 'catalogo-web.service.ts'), 'utf8');
const RUTAS = fs.readFileSync(path.join(AQUI, 'catalogo-web.routes.ts'), 'utf8');
const APP = fs.readFileSync(path.join(AQUI, '..', '..', 'app.ts'), 'utf8');
const MIGRACION = fs.readFileSync(
  path.join(AQUI, '..', '..', 'database', 'migrations', '2026-12-05b_catalogo_web.sql'), 'utf8');

/** El código sin comentarios: aquí se CITA lo que no se hace, y un detector
 *  que lea comentarios acusaría a quien documentó la decisión. */
const sinComentarios = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

describe('la dirección del catálogo', () => {
  it('quita acentos, porque un enlace con tilde se dicta mal', () => {
    expect(slugificar('Construcciones Peña')).toBe('construcciones-pena');
    expect(slugificar('Órganos Médicos')).toBe('organos-medicos');
  });

  it('baja a minúsculas y junta los espacios en un guion', () => {
    expect(slugificar('PROKINESPORT, S.A. DE C.V.')).toBe('prokinesport-s-a-de-c-v');
    expect(slugificar('  Mi   Tienda  ')).toBe('mi-tienda');
  });

  it('no deja guiones colgando en las puntas', () => {
    expect(slugificar('--Hola--')).toBe('hola');
    expect(slugificar('¡¿Qué?!')).toBe('que');
  });

  it('no pasa de 60 caracteres', () => {
    expect(slugificar('a'.repeat(200)).length).toBe(60);
  });

  it('arma el enlace con /c/ y la dirección', () => {
    expect(enlaceDe('prokinesport')).toMatch(/\/c\/prokinesport$/);
  });
});

describe('el precio lo pone el servidor', () => {
  it('el carrito se resuelve leyendo products, no el cuerpo de la petición', () => {
    /* La consulta que resuelve el carrito tiene que traer el precio de la base. */
    expect(SERVICIO).toMatch(/FROM products[\s\S]*?id = ANY\(\$2::uuid\[\]\)/);
    expect(SERVICIO).toMatch(/base_price::float AS precio/);
  });

  it('nunca lee `precio` de lo que manda el navegador', () => {
    const codigo = sinComentarios(SERVICIO);
    /* Lo que llega del visitante es `s.lineas` con productId y cantidad. Si
     * alguien añadiera `l.precio` o `s.precio`, el carrito sería editable. */
    expect(codigo).not.toMatch(/l\?\.precio|l\.precio|s\.precio/);
  });

  it('sólo acepta productos activos y con precio de ESA empresa', () => {
    expect(SERVICIO).toMatch(/WHERE company_id = \$1 AND id = ANY/);
    expect(SERVICIO).toMatch(/COALESCE\(is_active, TRUE\) AND deleted_at IS NULL/);
    expect(SERVICIO).toMatch(/COALESCE\(base_price, 0\) > 0/);
  });
});

describe('un catálogo apagado no contesta', () => {
  it('porSlug rechaza cuando activo es falso', () => {
    expect(sinComentarios(SERVICIO)).toMatch(/if \(!f \|\| !f\.activo\) throw new NotFoundError/);
  });

  it('nace apagado en la migración', () => {
    expect(MIGRACION).toMatch(/activo\s+BOOLEAN\s+NOT NULL DEFAULT FALSE/);
  });

  it('y la fila que crea el servicio también nace apagada', () => {
    /* La fila se crea sola la primera vez que alguien abre la pantalla: si ahí
     * naciera prendida, el catálogo se publicaría por mirarlo. */
    expect(SERVICIO).toMatch(/INSERT INTO catalogo_web \(company_id, slug, activo\) VALUES \(\$1,\$2,FALSE\)/);
  });
});

describe('el router público', () => {
  it('no exige token: es una página que se abre con un enlace', () => {
    expect(/router\.use\(\s*authenticateToken\s*\)/.test(sinComentarios(RUTAS))).toBe(false);
  });

  it('declara /mini y /img ANTES de /:slug, o una foto sería un catálogo', () => {
    const mini = RUTAS.indexOf("router.get('/mini/:mediaId'");
    const img = RUTAS.indexOf("router.get('/img/:mediaId'");
    const slug = RUTAS.indexOf("router.get('/:slug'");
    expect(mini).toBeGreaterThan(-1);
    expect(img).toBeGreaterThan(-1);
    expect(slug).toBeGreaterThan(-1);
    expect(mini).toBeLessThan(slug);
    expect(img).toBeLessThan(slug);
  });

  it('se monta en app.ts SIN gated: quien lo abre no tiene empresa', () => {
    const linea = APP.split('\n').find((l) => l.includes('/catalogo-web`,'));
    expect(linea).toBeDefined();
    expect(linea).not.toMatch(/gated\(/);
    expect(linea).toMatch(/catalogoWebRoutes/);
  });

  it('esconde los precios en el servidor cuando el catálogo no los muestra', () => {
    /* Si se escondieran sólo en la pantalla, viajarían al navegador de quien
     * no debe verlos y bastaría abrir la consola. */
    expect(RUTAS).toMatch(/if \(!c\.mostrarPrecios\)/);
  });
});

describe('las fotos se suben desde Productos', () => {
  const FOTOS = fs.readFileSync(
    path.join(AQUI, '..', 'products', 'products-fotos.routes.ts'), 'utf8');

  it('reusa el servicio de fotos del e-commerce, no otra tabla', () => {
    expect(FOTOS).toMatch(/from '\.\.\/ecommerce\/ecommerce-media\.service'/);
  });

  it('se monta ANTES de productsRoutes, o /:id se comería /:id/fotos', () => {
    const fotos = APP.indexOf('productsFotosRoutes);');
    const prods = APP.indexOf('productsRoutes);');
    expect(fotos).toBeGreaterThan(-1);
    expect(prods).toBeGreaterThan(-1);
    expect(fotos).toBeLessThan(prods);
  });
});

describe('la cotización del catálogo es una cotización normal', () => {
  it('se crea con cotizaciones.guardar (mismo folio, mismo tope)', () => {
    expect(SERVICIO).toMatch(/import \* as cot from '\.\/cotizaciones\.service'/);
    expect(SERVICIO).toMatch(/await cot\.guardar\(cat\.companyId/);
  });

  it('queda marcada como WEB', () => {
    expect(SERVICIO).toMatch(/SET origen = 'WEB'/);
  });

  it('marca cliente_nuevo cuando quien pide no está en el catálogo de clientes', () => {
    expect(sinComentarios(SERVICIO)).toMatch(/const nuevo = !cliente/);
    expect(SERVICIO).toMatch(/cliente_nuevo = \$6/);
  });

  it('NO da de alta al visitante como cliente', () => {
    /* Un alta automática con datos que nadie verificó llena el catálogo de
     * clientes de basura, y encima se factura a nombre de eso. */
    expect(sinComentarios(SERVICIO)).not.toMatch(/INSERT INTO customers/);
  });

  it('tiene freno por hora, para que un script no llene la tabla', () => {
    expect(SERVICIO).toMatch(/TOPE_POR_HORA/);
    expect(SERVICIO).toMatch(/origen = 'WEB' AND created_at > NOW\(\) - INTERVAL '1 hour'/);
  });

  it('pide correo o teléfono: sin eso no hay a quién contestarle', () => {
    expect(SERVICIO).toMatch(/if \(!email && !telefono\)/);
  });
});

describe('la pantalla pública', () => {
  const PAGINA = fs.readFileSync(
    path.join(AQUI, '..', '..', '..', '..', 'frontend', 'src', 'pages', 'catalogo', 'CatalogoPublico.tsx'), 'utf8');

  it('pide la MINIATURA en la rejilla y la grande sólo al hacer clic', () => {
    expect(PAGINA).toMatch(/\$\{BASE\}\/mini\/\$\{id\}/);
    expect(PAGINA).toMatch(/\$\{BASE\}\/img\/\$\{foto\.id\}/);
  });

  it('la miniatura es de ~2.5 cm, no de medio centímetro', () => {
    /* Medio centímetro son 19 px a 96 ppp: no se distingue el producto, que es
     * para lo que está la foto. */
    const m = PAGINA.match(/const MINI = (\d+);/);
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBeGreaterThanOrEqual(64);
  });

  it('la ventana del folio no se cierra sola', () => {
    /* El folio es lo único que se lleva el visitante. */
    expect(PAGINA).toMatch(/paso === 'listo' && acuse/);
    expect(PAGINA).toMatch(/Cerrar/);
    expect(PAGINA).not.toMatch(/setTimeout\([^)]*setPaso/);
  });
});
