/**
 * NINGUNA RUTA CON NOMBRE QUEDA TAPADA POR UNA CON PARAMETRO.
 *
 * Express contesta con la primera ruta que embona. `/:id` embona con todo, asi
 * que declarada antes que `/faltantes` se la queda: la consulta sale a buscar un
 * registro cuyo id es la palabra «faltantes» y truena. Paso en Compras, y la
 * pantalla de Faltantes llevaba meses diciendo «no hay faltantes» sin haber
 * podido revisar nada (ERRORES #180).
 *
 * No se ve al leer un archivo -las dos rutas estan bien escritas-, solo se ve
 * mirando el ORDEN. Por eso se revisan todos los archivos de rutas de una vez.
 */
import fs from 'fs';
import path from 'path';

interface Ruta { metodo: string; ruta: string }

/** Las rutas de un archivo, en el orden en que se declaran. */
function rutasDe(codigo: string): Ruta[] {
  return [...codigo.matchAll(/router\.(get|post|put|patch|delete)\(\s*'([^']+)'/g)]
    .map((m) => ({ metodo: m[1], ruta: m[2] }));
}

/** Las que nunca se alcanzan, con la que se les atraviesa. */
function tapadas(rutas: Ruta[]): string[] {
  const partes = (r: string) => r.replace(/^\/|\/$/g, '').split('/');
  const malas: string[] = [];
  rutas.forEach((r, i) => {
    const suya = partes(r.ruta);
    const estorbo = rutas.slice(0, i).find((antes) => {
      const a = partes(antes.ruta);
      return antes.metodo === r.metodo && antes.ruta !== r.ruta
        && a.length === suya.length
        // Un parametro con su propia expresion -`/:id(\\d+)`- ya dice que acepta.
        && !antes.ruta.includes('(')
        && a.every((s, k) => s === suya[k] || s.startsWith(':'))
        && a.some((s, k) => s.startsWith(':') && !suya[k].startsWith(':'));
    });
    if (estorbo) malas.push(`${r.metodo.toUpperCase()} ${r.ruta} (tapada por ${estorbo.ruta})`);
  });
  return malas;
}

function archivosDeRutas(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return archivosDeRutas(p);
    return e.name.endsWith('.routes.ts') ? [p] : [];
  });
}

describe('El orden de las rutas', () => {
  // Sin este control, un detector roto diria «todo bien» para siempre.
  it('el detector si ve una tapada, y no confunde a las que estan bien', () => {
    expect(tapadas(rutasDe(`router.get(\n  '/:id', x); router.get('/faltantes', y);`)))
      .toEqual(['GET /faltantes (tapada por /:id)']);
    expect(tapadas(rutasDe(`router.get('/faltantes', y); router.get('/:id', x);`))).toEqual([]);
    expect(tapadas(rutasDe(`router.get('/:id', x); router.post('/faltantes', y);`))).toEqual([]);
    expect(tapadas(rutasDe(`router.get('/:id', x); router.get('/a/faltantes', y);`))).toEqual([]);
    expect(tapadas(rutasDe(`router.get('/:id/b', x); router.get('/a/b', y);`)))
      .toEqual(['GET /a/b (tapada por /:id/b)']);
  });

  const archivos = archivosDeRutas(path.join(__dirname, 'modules'));

  it('se revisaron los archivos de rutas de verdad', () => {
    expect(archivos.length).toBeGreaterThan(40);
    const total = archivos.reduce(
      (n, a) => n + rutasDe(fs.readFileSync(a, 'utf8')).length, 0);
    expect(total).toBeGreaterThan(400);
  });

  it('ninguna ruta con nombre queda detras de una con parametro', () => {
    const malas = archivos.flatMap((a) =>
      tapadas(rutasDe(fs.readFileSync(a, 'utf8')))
        .map((m) => `${path.relative(__dirname, a).replace(/\\/g, '/')}: ${m}`));
    expect(malas).toEqual([]);
  });
});
