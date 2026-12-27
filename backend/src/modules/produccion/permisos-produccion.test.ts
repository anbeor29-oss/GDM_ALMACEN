/**
 * QUIEN PUEDE QUE EN PRODUCCION.
 *
 * Sacar material baja existencias. Pedia `producto:manage`, que Ventas y Compras
 * traen de base, y ninguno de los dos puede hacer un ajuste de inventario: por
 * aqui si podian vaciar el almacen (ERRORES #182).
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
import { CAPABILITIES, GROUP_CAPABILITIES } from '../auth/capabilities';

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
/* La unica parte donde VER tambien pide capacidad: un reparto ensena a que hora
 * entro y salio cada trabajador y cuanto cuesta su hora; la lista de
 * trabajadores para ligar dice quien trabaja en la empresa. */
const VEN_ASISTENCIA = ['mano-obra GET /', 'mano-obra GET /capacidad', 'mano-obra GET /:id',
  'recursos GET /empleados'];
const MUEVEN_EL_ALMACEN = ['ordenes POST /:id/consumir', 'ordenes POST /:id/devolver'];
/** Son POST porque llevan datos, pero solo calculan: no escriben nada. */
const SOLO_CALCULAN = [
  'recetas POST /versiones/:versionId/simular',
  'recursos POST /energia/estimar', 'recursos POST /energia/repartir', 'recursos POST /herramienta',
  'unidades POST /revisar', 'unidades POST /producto/:id/convertir',
];

describe('LO QUE PIDE CADA RUTA', () => {
  it('se leyeron todas', () => {
    expect(TODAS.length).toBeGreaterThan(50);
    for (const r of [...MUEVEN_EL_ALMACEN, ...SOLO_CALCULAN]) {
      expect(TODAS.map(([ruta]) => ruta)).toContain(r);
    }
  });

  it('SACAR Y DEVOLVER MATERIAL PIDEN LO MISMO QUE UN AJUSTE', () => {
    expect(TODAS.filter(([r]) => MUEVEN_EL_ALMACEN.includes(r)).map(([, c]) => c))
      .toEqual(['inventory:adjust', 'inventory:adjust']);
  });

  it('todo lo demas que escribe pide producto:manage', () => {
    const sinPermiso = TODAS.filter(([r, c]) => !/ GET /.test(r) && c !== 'producto:manage'
      && !MUEVEN_EL_ALMACEN.includes(r) && !SOLO_CALCULAN.includes(r));
    expect(sinPermiso).toEqual([]);
  });

  it('LA ASISTENCIA DE LA GENTE NO LA VE CUALQUIERA: el reparto pide producto:manage tambien para ver', () => {
    expect(TODAS.filter(([r]) => VEN_ASISTENCIA.includes(r)).map(([, c]) => c))
      .toEqual(['producto:manage', 'producto:manage', 'producto:manage', 'producto:manage']);
  });

  it('y lo demas que solo se ve no pide capacidad: la puerta es el modulo Productos', () => {
    expect(TODAS.filter(([r, c]) => / GET /.test(r) && c && !VEN_ASISTENCIA.includes(r))).toEqual([]);
    const app = fs.readFileSync(path.join(__dirname, '../../app.ts'), 'utf8');
    const montajes = app.match(/app\.use\([^\n]*\/produccion\/[^\n]*/g) || [];
    expect(montajes).toHaveLength(5);
    for (const m of montajes) expect(m).toContain("...gated('products')");
  });
});

describe('A QUIEN LE TOCA', () => {
  it('ALMACEN PUEDE LAS DOS COSAS; Ventas y Compras mandan producir, pero no sacan', () => {
    const puede = (g: string, c: string) => GROUP_CAPABILITIES[g].includes(c);
    expect(['ALMACEN', 'VENTAS', 'COMPRAS'].map((g) =>
      [g, puede(g, 'producto:manage'), puede(g, 'inventory:adjust')])).toEqual([
      ['ALMACEN', true, true], ['VENTAS', true, false], ['COMPRAS', true, false]]);
  });
});

const COMPONENTE = path.join(__dirname, '../../../../frontend/src/components/SoloConsulta.tsx');
(fs.existsSync(COMPONENTE) ? describe : describe.skip)('EL AVISO DE LA PANTALLA', () => {
  it('nombra la capacidad como la llama la pantalla de Usuarios, para poder encontrarla', () => {
    const dichas = [...fs.readFileSync(COMPONENTE, 'utf8')
      .matchAll(/^ {2}'([\w:]+)': '([^']+)',$/gm)].map((m) => [m[1], m[2]]);
    expect(dichas).toHaveLength(2);
    for (const [cap, nombre] of dichas) expect(CAPABILITIES[cap]).toBe(nombre);
  });
});
