/**
 * NADIE LE PREGUNTA A LA BASE QUE HORA ES.
 *
 * La de Render corre en UTC: despues de las 18:00 su `CURRENT_DATE` ya es manana, y un
 * `TO_CHAR` a secas escribe seis horas adelante. En la maquina de quien programa las dos
 * cosas salen bien, asi que en local no hay forma de verlo (ERRORES #183 y #210). Por eso
 * se vigila aqui, en todo el backend.
 *
 * LO FISCAL NO SE CONVIERTE: la fecha de un CFDI ya es la de Mexico. Si un dia hace falta
 * escribirla con hora, su columna se apunta en FISCALES.
 */
import fs from 'fs';
import path from 'path';

const FISCALES: string[] = [];

function fuentes(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((x) => {
    const ruta = path.join(dir, x.name);
    if (x.isDirectory()) return fuentes(ruta);
    return x.name.endsWith('.ts') && !x.name.endsWith('.test.ts') ? [ruta] : [];
  });
}

/** Quien guarda la zona en una constante vale por lo que esa constante dice. */
function conZona(texto: string): string {
  const zona = /const ZONA = '([^']+)'/.exec(texto)?.[1];
  return zona ? texto.replace(/\$\{ZONA\}/g, zona) : texto;
}

const archivos = fuentes(__dirname)
  .filter((f) => !f.endsWith('fecha-mx.ts'))          // ahi viven los ayudantes
  .map((f) => ({ nombre: path.relative(__dirname, f), texto: conZona(fs.readFileSync(f, 'utf8')) }));

/** Cada `TO_CHAR(…, '…HH24:MI…')`, desde su parentesis hasta el formato. */
const conHora = archivos.flatMap(({ nombre, texto }) =>
  [...texto.matchAll(/HH24:MI/g)].map((m) => {
    const hasta = texto.slice(0, m.index);
    return { nombre, expresion: hasta.slice(hasta.toUpperCase().lastIndexOf('TO_CHAR(')) };
  }));

const EN_MEXICO = /enMexico(SinZona)?\(|TIMBRADO_MX|AT TIME ZONE 'America\/Mexico_City'/;

describe('EL DIA Y LA HORA SON LOS DE MEXICO', () => {
  it('se revisan de verdad: hay archivos y hay horas', () => {
    expect(archivos.length).toBeGreaterThan(300);
    expect(conHora.length).toBeGreaterThanOrEqual(30);
  });

  it('nadie usa el «hoy» de la base', () => {
    const culpables = archivos
      .filter(({ texto }) => /\bCURRENT_DATE\b|\bNOW\(\)\s*::\s*date\b/i.test(texto))
      .map(({ nombre }) => nombre);
    expect(culpables).toEqual([]);                    // va HOY_MX, o hoyMx() en JavaScript
  });

  it('ni escribe una hora sin pasarla a la de Mexico', () => {
    const culpables = conHora
      .filter(({ expresion }) => !EN_MEXICO.test(expresion))
      .filter(({ expresion }) => !FISCALES.some((c) => expresion.includes(c)))
      .map(({ nombre, expresion }) => `${nombre}: ${expresion}`);
    expect(culpables).toEqual([]);                    // enMexico si tiene zona, enMexicoSinZona si no
  });
});
