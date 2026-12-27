/**
 * EL MENU «PRODUCCION», SUS ENLACES Y LO QUE LAS PANTALLAS LE PIDEN AL SERVIDOR.
 *
 * El frontend no tiene corredor de pruebas, y estas son las tres costuras que se
 * rompen sin que nadie se entere: TypeScript no sabe si una ruta existe, y una
 * direccion mal escrita compila igual.
 *
 *   1. que cada pantalla del menu exista, con el permiso que el menu le supone;
 *   2. que las direcciones viejas sigan llegando a donde deben;
 *   3. que cada peticion a /produccion tenga una ruta que la conteste.
 *
 * Si el frontend no esta -se puede correr el backend solo- se saltan.
 */
import fs from 'fs';
import path from 'path';

const FRONT = path.join(__dirname, '../../../../frontend/src');
const hay = fs.existsSync(FRONT);
const lee = (...p: string[]) => fs.readFileSync(path.join(...p), 'utf8');

(hay ? describe : describe.skip)('EL MENU DE PRODUCCION', () => {
  const fuente = hay ? lee(FRONT, 'utils/pantallasProduccion.ts') : '';
  const rutas = hay ? lee(FRONT, 'ErpPrivado.tsx') : '';

  /** clave -> { to, modulo }, leido del archivo que usan el menu y los enlaces. */
  const pantallas = Object.fromEntries(
    [...fuente.matchAll(/^ {2}(\w+): \{\s+to: '([^']+)'[^}]*?modulo: '(\w+)'/gm)]
      .map((m) => [m[1], { to: m[2], modulo: m[3] }]));

  /** ruta -> modulo que la protege. */
  const conPermiso = Object.fromEntries(
    [...rutas.matchAll(/<Route path="([^"]+)"\s+element=\{<ModuleRoute module="(\w+)">/g)]
      .map((m) => [`/${m[1]}`, m[2]]));

  const lista = (nombre: string) =>
    [...fuente.match(new RegExp(`${nombre}: ClavePantalla\\[\\] =\\s*\\[([^\\]]+)\\]`))![1]
      .matchAll(/'(\w+)'/g)].map((m) => m[1]);

  it('se leyeron de verdad las pantallas y las rutas', () => {
    expect(Object.keys(pantallas)).toHaveLength(13);
    expect(Object.keys(conPermiso).length).toBeGreaterThan(40);
  });

  it('CADA PANTALLA EXISTE, Y PIDE EL PERMISO QUE EL MENU LE SUPONE', () => {
    /* Con otro permiso, el menu ofreceria un enlace que rebota a quien le da clic. */
    for (const [clave, p] of Object.entries(pantallas)) {
      expect({ clave, ruta: p.to, modulo: conPermiso[p.to] })
        .toEqual({ clave, ruta: p.to, modulo: p.modulo });
    }
  });

  it('el menu lleva las seis propias, y lo demas va en «Relacionado»', () => {
    const propias = Object.keys(pantallas).filter((k) => pantallas[k].to.startsWith('/produccion/'));
    expect(lista('MENU_PRODUCCION').sort()).toEqual(propias.sort());
    expect([...lista('MENU_PRODUCCION'), ...lista('DE_OTROS_MENUS')].sort())
      .toEqual(Object.keys(pantallas).sort());
  });

  it('LAS DIRECCIONES VIEJAS SIGUEN SIRVIENDO: estaban en Almacen', () => {
    for (const p of ['ordenes', 'recetas', 'recursos', 'energia', 'unidades']) {
      expect(rutas).toMatch(new RegExp(
        `path="products/${p}"\\s+element=\\{<Navigate to="/produccion/${p}" replace />\\}`));
    }
  });

  it('pero ninguna pantalla las usa ya', () => {
    const tsx = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true })
      .flatMap((e) => (e.isDirectory() ? tsx(path.join(dir, e.name))
        : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));
    const malas = tsx(FRONT).filter((f) =>
      /['"`]\/products\/(ordenes|recetas|recursos|energia|unidades)\b/.test(lee(f)));
    expect(malas.map((f) => path.relative(FRONT, f))).toEqual([]);
  });

  it('LAS FECHAS SE CAPTURAN CON CampoFecha: en una maquina en ingles, el del navegador lee 03/07 como 7 de marzo', () => {
    const tsx = ['productos/OrdenesProduccion', 'productos/Recetas', 'productos/CentrosYRecursos',
      'productos/Energia', 'productos/UnidadesEquivalencias', 'nomina/ImpuestoSobreNomina',
      'productos/ManoObraCapacidad'];
    const conNativo = tsx.filter((p) => /<input\s[^>]*type="date"/.test(lee(FRONT, `pages/${p}.tsx`)));
    expect(conNativo).toEqual([]);
    expect(tsx.map((p) => lee(FRONT, `pages/${p}.tsx`)).join('').match(/<CampoFecha /g)!.length)
      .toBeGreaterThanOrEqual(7);
  });

  it('LAS PANTALLAS QUE PRODUCCION TOCA EN OTROS MENUS TIENEN CAMINO DE IDA Y VUELTA', () => {
    const archivo: Record<string, string> = {
      ordenes: 'pages/productos/OrdenesProduccion.tsx', recetas: 'pages/productos/Recetas.tsx',
      manoObra: 'pages/productos/ManoObraCapacidad.tsx',
      contabilizacion: 'pages/productos/ContabilidadProduccion.tsx',
      recursos: 'pages/productos/CentrosYRecursos.tsx', energia: 'pages/productos/Energia.tsx',
      unidades: 'pages/productos/UnidadesEquivalencias.tsx',
      productos: 'pages/Products.tsx', existencias: 'pages/Inventory.tsx', kardex: 'pages/Kardex.tsx',
      faltantes: 'pages/Faltantes.tsx', compras: 'pages/PurchaseOrders.tsx',
      activoFijo: 'pages/contabilidad/ActivoFijo.tsx',
    };
    expect(Object.keys(archivo).sort()).toEqual(Object.keys(pantallas).sort());

    const propias = lista('MENU_PRODUCCION');
    for (const [clave, f] of Object.entries(archivo)) {
      const barra = lee(FRONT, f).match(/<EnlacesRelacionados a=\{\[([^\]]+)\]\}/);
      const a = [...(barra?.[1] || '').matchAll(/'(\w+)'/g)].map((m) => m[1]);
      expect({ clave, enlaza: a.length > 0 }).toEqual({ clave, enlaza: true });
      // todas a una pantalla que existe, ninguna a si misma
      expect(a.filter((k) => !pantallas[k] || k === clave)).toEqual([]);
      // y las de otros menus regresan a produccion
      if (!propias.includes(clave)) {
        expect({ clave, regresa: a.some((k) => propias.includes(k)) }).toEqual({ clave, regresa: true });
      }
    }
  });
});

// ===========================================================================
(hay ? describe : describe.skip)('LO QUE LAS PANTALLAS LE PIDEN AL SERVIDOR', () => {
  const api = hay ? lee(FRONT, 'services/api.ts') : '';
  const app = lee(__dirname, '../../app.ts');

  /** Donde esta montado cada archivo de rutas de produccion. */
  const montajes = [...app.matchAll(/app\.use\([^,]*?\/produccion\/([\w-]+)[`'"],\s*(?:\.\.\.gated\('\w+'\),\s*)?(?:costosVisibles,\s*)?(\w+)\)/g)]
    .map((m) => {
      const imp = app.match(new RegExp(`import ${m[2]} from '\\./modules/produccion/([\\w.]+)'`))!;
      return { base: `/produccion/${m[1]}`, archivo: `${imp[1]}.ts` };
    });

  /** «GET /produccion/ordenes/:x», para comparar sin que importe el nombre. */
  const forma = (metodo: string, ruta: string) =>
    `${metodo.toUpperCase()} ${ruta.replace(/\$\{[^}]+\}/g, ':x').replace(/:\w+/g, ':x')
      .replace(/\/$/, '')}`;

  const contesta = new Set(montajes.flatMap(({ base, archivo }) =>
    [...lee(__dirname, archivo).matchAll(/router\.(get|post|put|delete)\(\s*'([^']+)'/g)]
      .map((m) => forma(m[1], base + m[2]))));

  const pide = [...new Set(
    [...api.matchAll(/client\.(get|post|put|delete)(?:<[^(]*>)?\(\s*['`](\/produccion\/[^'`?]+)/g)]
      .map((m) => forma(m[1], m[2])))];

  it('se leyeron de verdad los dos lados', () => {
    expect(montajes.map((m) => m.base).sort())
      .toEqual(expect.arrayContaining(['/produccion/ordenes', '/produccion/recetas', '/produccion/unidades',
        '/produccion/mano-obra']));
    expect(contesta.size).toBeGreaterThan(40);
    expect(pide.length).toBeGreaterThan(40);
  });

  it('CADA PETICION TIENE UNA RUTA QUE LA CONTESTA', () => {
    expect(pide.filter((p) => !contesta.has(p))).toEqual([]);
  });

  it('LA CLAVE DEL EVENTO SE LLAMA IGUAL EN LOS DOS LADOS', () => {
    /* La pantalla la mandaba como `clave` y el servidor leia `claveEvento`:
     * ningun consumo entraba, y el error decia que faltaba algo que si iba. */
    const rutasOrden = lee(__dirname, 'ordenes.routes.ts');
    for (const verbo of ['consumir', 'devolver']) {
      expect(api).toMatch(new RegExp(`/${verbo}\`, \\{ lineas, claveEvento \\}`));
      expect(rutasOrden).toMatch(new RegExp(
        `'/:id/${verbo}'[\\s\\S]*?${verbo}\\([\\s\\S]*?req\\.body\\?\\.lineas, req\\.body\\?\\.claveEvento\\)`));
    }
  });
});
