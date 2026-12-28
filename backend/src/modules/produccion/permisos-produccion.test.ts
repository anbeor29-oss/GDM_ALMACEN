/**
 * QUIEN PUEDE QUE EN PRODUCCION.
 *
 * Sacar material baja existencias. Pedia `producto:manage`, que Ventas y Compras
 * traen de base, y ninguno de los dos puede hacer un ajuste de inventario: por
 * aqui si podian vaciar el almacen (ERRORES #182).
 *
 * Desde el 28/12/2026 Produccion es modulo aparte con ocho habilidades finas
 * `produccion:*`, y ver costos es una de ellas.
 *
 * Se lee la capacidad que cada ruta exige DE VERDAD, no el texto del archivo.
 */
import fs from 'fs';
import path from 'path';

jest.mock('../../config/database', () => ({
  query: jest.fn(), transaction: jest.fn(), transactionQuery: jest.fn(),
}));
jest.mock('../../middleware/authentication', () => ({
  authenticateToken: jest.fn(),
  requireCapability: (cap: string) => Object.assign(jest.fn(), { cap }),
}));

import ordenes from './ordenes.routes';
import recetas from './recetas.routes';
import recursos from './recursos.routes';
import unidades from './unidades.routes';
import manoObra from './conversion.routes';
import contabilidad from './contabilidad.routes';
import { CAPABILITIES, GROUP_CAPABILITIES, NO_HEREDA_MANAGER } from '../auth/capabilities';
import { ALL_MODULES, GROUP_MODULES } from '../../middleware/permissions';

/** [«POST /:id/consumir», capacidad que pide o undefined] de cada ruta. */
const rutasDe = (router: any): Array<[string, string | undefined]> =>
  router.stack.filter((l: any) => l.route).map((l: any) => [
    `${Object.keys(l.route.methods)[0].toUpperCase()} ${l.route.path}`,
    l.route.stack.map((p: any) => p.handle.cap).find(Boolean),
  ]);

const TODAS = [
  ...rutasDe(ordenes).map(([r, c]) => [`ordenes ${r}`, c] as const),
  ...rutasDe(recetas).map(([r, c]) => [`recetas ${r}`, c] as const),
  ...rutasDe(recursos).map(([r, c]) => [`recursos ${r}`, c] as const),
  ...rutasDe(unidades).map(([r, c]) => [`unidades ${r}`, c] as const),
  ...rutasDe(manoObra).map(([r, c]) => [`mano-obra ${r}`, c] as const),
];
/* La fase 7 va aparte: todo lo suyo es dinero. */
const CONTABILIDAD = rutasDe(contabilidad);
/* Donde VER tambien pide capacidad: un reparto ensena a que hora entro y salio
 * cada trabajador; la lista de trabajadores dice quien trabaja en la empresa; y
 * lo que es puro dinero (tarifas, facturas de energia) es de quien ve costos. */
const VEN_ASISTENCIA = ['mano-obra GET /', 'mano-obra GET /capacidad', 'mano-obra GET /:id'];
const VEN_PESOS = ['recursos GET /:id/depreciacion', 'recursos GET /:id/tarifas', 'recursos GET /:id/absorcion',
  'recursos GET /energia/comparar', 'recursos GET /energia/consumos',
  'recursos GET /energia/fuentes/:id/conciliacion'];
const VEN_PERSONAL = ['recursos GET /empleados'];
const MUEVEN_EL_ALMACEN = ['ordenes POST /:id/consumir', 'ordenes POST /:id/devolver'];
const AUTORIZAN = ['recetas POST /versiones/:versionId/autorizar', 'ordenes POST /:id/autorizar',
  'ordenes POST /:id/regresar-borrador'];
const CIERRAN = [
  'ordenes POST /:id/entregar', 'ordenes POST /:id/terminar', 'ordenes POST /:id/reanudar',
  'ordenes POST /:id/cerrar', 'ordenes GET /:id/cierre',
];
const ESCRIBEN_PESOS = ['recursos POST /:id/tarifas', 'recursos POST /energia/fuentes/:id/tarifa',
  'recursos POST /energia/consumos', 'recursos DELETE /energia/consumos/:id',
  'recursos POST /energia/fuentes/:id/conciliacion'];
/** Son POST porque llevan datos, pero solo calculan: no escriben nada. */
const SOLO_CALCULAN = [
  'recetas POST /versiones/:versionId/simular',
  'recursos POST /energia/estimar', 'recursos POST /energia/repartir', 'recursos POST /herramienta',
  'unidades POST /revisar', 'unidades POST /producto/:id/convertir',
];
const capDe = (r: string) => TODAS.find(([x]) => x === r)?.[1];

describe('LO QUE PIDE CADA RUTA', () => {
  it('se leyeron todas', () => {
    expect(TODAS.length).toBeGreaterThan(50);
    for (const r of [...MUEVEN_EL_ALMACEN, ...SOLO_CALCULAN, ...AUTORIZAN, ...CIERRAN, ...ESCRIBEN_PESOS]) {
      expect(TODAS.map(([ruta]) => ruta)).toContain(r);
    }
  });

  it('NINGUNA RUTA DE PRODUCCION PIDE YA LOS PERMISOS DE PRODUCTOS O DE INVENTARIO: todo es produccion:*', () => {
    expect(TODAS.filter(([r, c]) => c && !r.startsWith('unidades ') && !c.startsWith('produccion:'))).toEqual([]);
  });

  it('SALVO UNIDADES, que es de Productos: vender por kilo y por caja no es fabricar', () => {
    const escriben = TODAS.filter(([r]) => r.startsWith('unidades ') && !/ GET /.test(r) && !SOLO_CALCULAN.includes(r));
    expect(escriben.length).toBeGreaterThan(0);
    expect(escriben.map(([, c]) => c)).toEqual(Array(escriben.length).fill('producto:manage'));
  });

  it('SACAR Y DEVOLVER MATERIAL PIDEN produccion:consumir', () => {
    expect(MUEVEN_EL_ALMACEN.map(capDe)).toEqual(['produccion:consumir', 'produccion:consumir']);
  });

  it('AUTORIZAR ES OTRA FIRMA: recetas y ordenes piden produccion:autorizar, no la de capturar', () => {
    expect(AUTORIZAN.map(capDe)).toEqual(Array(AUTORIZAN.length).fill('produccion:autorizar'));
  });

  it('TERMINAR Y CERRAR PIDEN produccion:cerrar', () => {
    expect(CIERRAN.map(capDe)).toEqual(Array(CIERRAN.length).fill('produccion:cerrar'));
  });

  it('LAS TARIFAS Y LAS FACTURAS SON PESOS: leerlas y escribirlas pide produccion:costos', () => {
    expect([...VEN_PESOS, ...ESCRIBEN_PESOS].map(capDe))
      .toEqual(Array(VEN_PESOS.length + ESCRIBEN_PESOS.length).fill('produccion:costos'));
  });

  it('cada archivo escribe con SU capacidad', () => {
    const esperada = (r: string) => {
      if (r.startsWith('mano-obra')) return 'produccion:mano_obra';
      if (r.startsWith('recetas')) return 'produccion:recetas';
      if (r.startsWith('ordenes')) return 'produccion:ordenes';
      return 'produccion:catalogos';
    };
    const otras = [...MUEVEN_EL_ALMACEN, ...AUTORIZAN, ...CIERRAN, ...ESCRIBEN_PESOS, ...SOLO_CALCULAN];
    const mal = TODAS.filter(([r, c]) => !/ GET /.test(r) && !r.startsWith('unidades ') && !otras.includes(r) && c !== esperada(r));
    expect(mal).toEqual([]);
  });

  it('LA ASISTENCIA DE LA GENTE NO LA VE CUALQUIERA: el reparto pide produccion:mano_obra tambien para ver', () => {
    expect(VEN_ASISTENCIA.map(capDe)).toEqual(Array(3).fill('produccion:mano_obra'));
    expect(VEN_PERSONAL.map(capDe)).toEqual(['produccion:catalogos']);
  });

  it('y lo demas que solo se ve no pide capacidad: la puerta es el modulo Produccion', () => {
    const conPermiso = [...VEN_ASISTENCIA, ...VEN_PESOS, ...VEN_PERSONAL, ...CIERRAN];
    expect(TODAS.filter(([r, c]) => / GET /.test(r) && c && !conPermiso.includes(r))).toEqual([]);
    const app = fs.readFileSync(path.join(__dirname, '../../app.ts'), 'utf8');
    const montajes = app.match(/app\.use\([^\n]*\/produccion\/[^\n]*/g) || [];
    expect(montajes).toHaveLength(6);
    for (const m of montajes) {
      expect(m).toContain(m.includes('/produccion/unidades') ? "...gated('products')" : "...gated('produccion')");
    }
    /* Los importes se quitan en todos los que devuelven pesos; unidades no lleva
     * el filtro porque su «peso» son gramos. */
    expect(montajes.filter((m) => m.includes('costosVisibles')).map((m) => m.match(/produccion\/([\w-]+)/)![1]))
      .toEqual(['recetas', 'recursos', 'ordenes', 'mano-obra', 'contabilidad']);
  });
});

describe('FASE 7: LA CONTABILIZACION', () => {
  it('se leyeron sus rutas (10 de la fase 7 + el papel de trabajo de la 8)', () => expect(CONTABILIDAD.length).toBe(11));
  it('TODO ES DINERO: cada ruta pide produccion:costos, menos la lista de papeles y cuentas', () => {
    expect(CONTABILIDAD.filter(([r, c]) => r !== 'GET /cuentas' && c !== 'produccion:costos')).toEqual([]);
    expect(CONTABILIDAD.find(([r]) => r === 'GET /cuentas')?.[1]).toBeUndefined();
  });
});

describe('FASE 8: LA REVISION DEL CIERRE (A4 y A5)', () => {
  it('solo lee: no pide capacidad, la puerta es el modulo y los importes los quita el filtro', () => {
    const rev = TODAS.filter(([r]) => /revision/.test(r));
    expect(rev.map(([r]) => r).sort()).toEqual(['ordenes GET /:id/revision', 'ordenes GET /revision-cierres']);
    expect(rev.every(([, c]) => !c)).toBe(true);
  });
  it('la lista del mes va ANTES de /:id, o Express la tomaria por una orden', () => {
    const rutas = TODAS.map(([r]) => r);
    expect(rutas.indexOf('ordenes GET /revision-cierres')).toBeLessThan(rutas.indexOf('ordenes GET /:id'));
  });
});

describe('A QUIEN LE TOCA', () => {
  const puede = (g: string, c: string) => GROUP_CAPABILITIES[g].includes(c);
  const DE_PRODUCCION = Object.keys(CAPABILITIES).filter((c) => c.startsWith('produccion:'));

  it('son ocho habilidades finas, cada una con su nombre en la pantalla de Usuarios', () => {
    expect(DE_PRODUCCION).toHaveLength(8);
    for (const c of DE_PRODUCCION) expect(CAPABILITIES[c]).toMatch(/^Producción: /);
  });

  it('LA PLANTA HACE TODO MENOS LAS DOS FIRMAS AJENAS: no autoriza ni ve costos', () => {
    expect(DE_PRODUCCION.filter((c) => !puede('PRODUCCION', c)).sort())
      .toEqual(['produccion:autorizar', 'produccion:costos']);
  });

  it('ALMACEN SOLO SURTE; Ventas y Compras ya no tocan produccion', () => {
    expect(DE_PRODUCCION.filter((c) => puede('ALMACEN', c))).toEqual(['produccion:consumir']);
    expect(DE_PRODUCCION.filter((c) => puede('VENTAS', c) || puede('COMPRAS', c))).toEqual([]);
  });

  it('VER COSTOS NO SE HEREDA POR SER GERENTE: la tarifa de una persona es su sueldo', () => {
    expect(NO_HEREDA_MANAGER).toContain('produccion:costos');
  });

  it('PRODUCCION ES SU PROPIO MODULO: se contrata aparte y lo ven planta, almacen y administracion', () => {
    expect(ALL_MODULES).toContain('produccion');
    const ven = Object.entries(GROUP_MODULES).filter(([, m]) => m.includes('produccion')).map(([g]) => g).sort();
    expect(ven).toEqual(['ADMIN_ALL', 'ALMACEN', 'PRODUCCION']);
  });
});

const COMPONENTE = path.join(__dirname, '../../../../frontend/src/components/SoloConsulta.tsx');
(fs.existsSync(COMPONENTE) ? describe : describe.skip)('EL AVISO DE LA PANTALLA', () => {
  it('nombra la capacidad como la llama la pantalla de Usuarios, para poder encontrarla', () => {
    const dichas = [...fs.readFileSync(COMPONENTE, 'utf8')
      .matchAll(/^ {2}'([\w:]+)': '([^']+)',$/gm)].map((m) => [m[1], m[2]]);
    expect(dichas).toHaveLength(10);
    for (const [cap, nombre] of dichas) expect(CAPABILITIES[cap]).toBe(nombre);
  });
});
