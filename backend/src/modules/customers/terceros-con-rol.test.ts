/**
 * Ningún tercero puede nacer sin rol.
 *
 * Desde la migración `2026-08-20c_tercero_varios_roles` la tabla `customers`
 * lleva la restricción **`chk_tercero_con_rol`**: un tercero tiene que ser al
 * menos una cosa —cliente, proveedor, acreedor o deudor—. Las banderas nacen
 * en FALSE, así que un alta que no ponga ninguna NO se guarda.
 *
 * El alta de la facturación de servicios no ponía ninguna, y el error salía
 * hasta la pantalla del súper admin —con el nombre de la restricción en la
 * cara— justo al apretar «Timbrar CFDI». Esta prueba no revisa aquel renglón:
 * los revisa TODOS, porque el que se escriba mañana va a tener el mismo
 * descuido.
 *
 * No toca la base: lee el código. Una prueba que exige Postgres encendido no
 * se corre, y ésta tiene que correrse siempre.
 */
import * as fs from 'fs';
import * as path from 'path';

const RAIZ = path.join(__dirname, '..', '..');
/** Una bandera de rol, escrita o interpolada (`${columnaRol}`, `${rol}`…). */
const ROLES = /es_cliente|es_proveedor|es_acreedor|es_deudor|\$\{\s*\w*[Rr]ol\w*\s*\}/;

/** Todos los .ts de src, menos las pruebas. */
function fuentes(dir: string, acc: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) fuentes(p, acc);
    else if (e.name.endsWith('.ts') && !e.name.endsWith('.test.ts')) acc.push(p);
  }
  return acc;
}

/** El trozo de SQL que sigue a una posición, hasta donde deja de importar. */
function sentencia(texto: string, desde: number): string {
  const resto = texto.slice(desde, desde + 900);
  const fin = resto.search(/RETURNING|ON CONFLICT|`\s*,|`\s*\)/);
  return fin > 0 ? resto.slice(0, fin) : resto;
}

describe('customers: todo tercero nace con rol', () => {
  const archivos = fuentes(RAIZ);

  it('encuentra las fuentes (si no, la prueba no está probando nada)', () => {
    expect(archivos.length).toBeGreaterThan(50);
  });

  it('ningún INSERT INTO customers se olvida de la bandera de rol', () => {
    const culpables: string[] = [];
    for (const a of archivos) {
      const texto = fs.readFileSync(a, 'utf8');
      const re = /INSERT\s+INTO\s+customers/gi;
      let m: RegExpExecArray | null;
      while ((m = re.exec(texto)) !== null) {
        if (!ROLES.test(sentencia(texto, m.index))) {
          culpables.push(`${path.relative(RAIZ, a)}:${texto.slice(0, m.index).split('\n').length}`);
        }
      }
    }
    // El mensaje nombra el archivo y la línea: así se arregla sin buscar.
    expect(culpables.join(' · ')).toBe('');
  });

  it('el alta del cliente de la plataforma le asegura el rol EXISTA O NO', () => {
    /* Las dos ramas de `upsertPlatformCustomer`. La de crear es evidente; la de
     * actualizar no, y es la que puede volver a morder: `chk_tercero_con_rol`
     * es NOT VALID —los renglones viejos no se revisaron al crearla— pero cada
     * INSERT **y cada UPDATE** sí se revisan. Tocar un tercero sin rol para
     * refrescarle el correo truena igual que darlo de alta. */
    const texto = fs.readFileSync(
      path.join(RAIZ, 'modules', 'billing', 'issue-invoice.service.ts'), 'utf8');
    const fn = texto.slice(texto.indexOf('export async function upsertPlatformCustomer'));
    const cuerpo = fn.slice(0, fn.indexOf('\nexport '));

    expect(cuerpo).toMatch(/INSERT\s+INTO\s+customers/i);
    expect(cuerpo).toMatch(/UPDATE\s+customers/i);
    // Una bandera en cada sentencia, no una suelta en cualquier parte.
    const upd = cuerpo.slice(cuerpo.search(/UPDATE\s+customers/i));
    expect(ROLES.test(sentencia(cuerpo, cuerpo.search(/INSERT\s+INTO\s+customers/i)))).toBe(true);
    expect(ROLES.test(upd.slice(0, 400))).toBe(true);
  });
});
