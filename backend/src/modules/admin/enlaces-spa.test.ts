/**
 * NINGÚN ENLACE INTERNO DE LA SPA PUEDE SER UN `<a href>`.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * POR QUÉ ESTA PRUEBA VIVE EN EL BACKEND
 *
 * Porque el frontend no tiene corredor de pruebas, y una regla que no se
 * comprueba nunca no es una regla. El backend corre `jest` en cada vuelta, así
 * que es el único sitio desde donde esto se verifica solo. Lee archivos del
 * frontend y no importa nada de él: no hay acoplamiento, sólo lectura.
 * ──────────────────────────────────────────────────────────────────────────
 *
 * EL DEFECTO QUE FIJA. Un `<a href="/contabilidad/balanza">` dentro de esta
 * SPA está roto de dos maneras a la vez:
 *
 *   1. Recarga el navegador entero en vez de navegar. Se pierde el estado, la
 *      sesión se vuelve a montar y el usuario ve un parpadeo largo.
 *   2. IGNORA EL `basename` DEL ROUTER. La app se monta con
 *      `<Router basename={import.meta.env.BASE_URL}>`, así que si vive en un
 *      subdirectorio, un href absoluto apunta a la raíz del dominio. Y aunque
 *      no viva en uno, un hosting estático sin fallback a index.html contesta
 *      404 a cualquier ruta profunda pedida al servidor.
 *
 * El resultado es un enlace que parece bueno, está subrayado, y no lleva a
 * ningún sitio. Se encontraron cinco a la vez el 26/12/2026; el usuario había
 * señalado uno.
 */
import * as fs from 'fs';
import * as path from 'path';

const FRONT = path.resolve(__dirname, '../../../../frontend/src');

/** Todos los .tsx del frontend, recorriendo carpetas. */
function tsx(dir: string, salida: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) tsx(p, salida);
    else if (e.name.endsWith('.tsx')) salida.push(p);
  }
  return salida;
}

/* `<a href="/...">` donde la ruta NO empieza por `//` (que sería un enlace a
 * otro dominio sin esquema). Las direcciones externas, los `mailto:` y los
 * `blob:` no entran: ésos sí deben ser `<a>`. */
const RX = /<a\s[^>]*href=["']\/(?!\/)/g;

describe('ningun enlace interno de la SPA usa <a href>', () => {
  /* Si el frontend no está donde se espera, la prueba se salta en vez de
   * fallar: puede correrse el backend solo, y un rojo ahí no diría nada sobre
   * el código del backend. */
  const hay = fs.existsSync(FRONT);

  (hay ? it : it.skip)('ningun .tsx navega con <a href="/...">', () => {
    const malos: string[] = [];

    for (const f of tsx(FRONT)) {
      const txt = fs.readFileSync(f, 'utf8');
      for (const m of txt.matchAll(RX)) {
        const linea = txt.slice(0, m.index).split('\n').length;
        malos.push(`${path.relative(FRONT, f).replace(/\\/g, '/')}:${linea}`);
      }
    }

    /* El mensaje dice QUÉ hacer, no sólo que algo está mal: quien se tropiece
     * con esto dentro de un año no tiene por qué saber lo del basename. */
    expect(malos).toEqual([]);
  });

  (hay ? it : it.skip)('el Router sigue montado con basename, que es lo que lo hace necesario', () => {
    const app = fs.readFileSync(path.join(FRONT, 'App.tsx'), 'utf8');
    /* Si algún día se quita el basename, la mitad del motivo desaparece —pero
     * sólo la mitad: la recarga completa y el 404 del hosting siguen—. Esta
     * prueba está para que ese cambio se vea, no para impedirlo. */
    expect(app).toMatch(/<Router\s+basename=/);
  });
});
