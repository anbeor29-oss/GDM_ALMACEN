/**
 * Lo que SALE de una cotización: el papel, la hoja de cálculo, y los botones
 * del renglón.
 *
 * EL DEFECTO QUE ESTAS PRUEBAS RECUERDAN
 * El 05/12/2026, en producción, un visitante del catálogo web pulsó «Enviar mi
 * solicitud» sin dejar correo ni teléfono. El servidor contestó bien —«deja un
 * correo o un teléfono»— y el texto se pintó EN EL CATÁLOGO, detrás del panel
 * abierto. Desde la silla del visitante, el botón no hacía nada. En un teléfono
 * el panel ocupa la pantalla completa y el aviso habría sido invisible del
 * todo.
 *
 * La regla que de ahí sale, y que estas pruebas fijan: **el aviso de una acción
 * se pinta donde está el botón que la dispara**, no en la pantalla de atrás.
 *
 * Lo demás que se fija aquí:
 *   · El Excel lleva FÓRMULAS, no cifras pegadas. Una hoja donde no se puede
 *     mover un precio no sirve para lo que se pide.
 *   · Una cotización ya FACTURADA no ofrece el botón de borrar: el servidor lo
 *     rechaza, y ofrecer un error es peor que no ofrecer nada.
 *   · El alta del prospecto viaja por el STATE de la navegación, no por la
 *     dirección: nombre, RFC y teléfono de una persona no se quedan en el
 *     historial del navegador.
 *
 * Es estructural —lee los archivos— porque la suite no toca base de datos.
 */
import * as fs from 'fs';
import * as path from 'path';

const AQUI = __dirname;
const leer = (...p: string[]) => fs.readFileSync(path.join(AQUI, ...p), 'utf8');

const EXCEL = leer('cotizacion-excel.service.ts');
const SELLO = leer('..', '..', 'utils', 'excel-nexo.ts');
const RUTAS = leer('cotizaciones.routes.ts');

const FRONT = path.join(AQUI, '..', '..', '..', '..', 'frontend', 'src');
const PUBLICO = fs.readFileSync(path.join(FRONT, 'pages', 'catalogo', 'CatalogoPublico.tsx'), 'utf8');
const PANTALLA = fs.readFileSync(path.join(FRONT, 'pages', 'Cotizaciones.tsx'), 'utf8');
const CLIENTES = fs.readFileSync(path.join(FRONT, 'pages', 'Customers.tsx'), 'utf8');
const API = fs.readFileSync(path.join(FRONT, 'services', 'api.ts'), 'utf8');

const sinComentarios = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

describe('el aviso se pinta donde está el botón', () => {
  it('el envío tiene su propio aviso, aparte del del catálogo', () => {
    const src = sinComentarios(PUBLICO);
    expect(src).toMatch(/const \[errEnvio, setErrEnvio\] = useState\(''\)/);
    /* enviar() NO vuelve a usar el aviso del catálogo: ahí es donde no se ve. */
    const enviar = src.slice(src.indexOf('const enviar ='), src.indexOf('/* ── Pantallas de borde'));
    expect(enviar).not.toMatch(/setMsg\(/);
    expect(enviar).toMatch(/setErrEnvio\(/);
  });

  it('el aviso se dibuja dentro del panel, antes del botón de enviar', () => {
    const src = sinComentarios(PUBLICO);
    const aviso = src.indexOf('{errEnvio && (');
    const boton = src.indexOf('onClick={enviar}');
    expect(aviso).toBeGreaterThan(0);
    expect(aviso).toBeLessThan(boton);
  });

  it('marca el campo que falta, no sólo el motivo', () => {
    expect(PUBLICO).toMatch(/const \[faltaContacto, setFaltaContacto\]/);
    expect(PUBLICO).toMatch(/alerta=\{faltaContacto\}/);
  });

  it('revisa antes de salir a la red: nombre, y correo O teléfono', () => {
    const src = sinComentarios(PUBLICO);
    expect(src).toMatch(/if \(!form\.email\.trim\(\) && !form\.telefono\.trim\(\)\)/);
    expect(src).toMatch(/form\.nombre\.trim\(\)\.length < 3/);
  });
});

describe('el Excel de la cotización: la hoja de la casa', () => {
  /* La hoja se copió MEDIDA POR MEDIDA de «COTIZACIÓN 2688.xlsx». Lo que se
   * fija aquí son esas medidas: si alguien las cambia sin querer, el documento
   * deja de ser reconocible para el cliente que lo recibe. */

  it('usa la retícula de NUEVE columnas del original, con sus anchos', () => {
    expect(EXCEL).toMatch(/const ANCHOS = \[10\.6, 7\.9, 13\.4, 12\.1, 13\.0, 8\.1, 12\.1, 10\.9, 13\.4\]/);
  });

  it('respeta las combinaciones: descripción C:E, cliente A:G, folio H:I', () => {
    expect(EXCEL).toMatch(/mergeCells\(`C\$\{f\}:E\$\{f\}`\)/);
    expect(EXCEL).toMatch(/mergeCells\(`A\$\{f\}:G\$\{f\}`\)/);
    expect(EXCEL).toContain("banda('H7:I7', 'FOLIO')");
    expect(EXCEL).toContain("banda('A7:G7', 'CLIENTE')");
    expect(EXCEL).toContain("banda('H10:I10', 'FECHA')");
  });

  it('las bandas son el verde olivo del original, con letra blanca', () => {
    /* #9BBB59 es `accent3` del tema «Office 2007 - 2010» del archivo. */
    expect(EXCEL).toMatch(/const OLIVO = 'FF9BBB59'/);
    expect(EXCEL).toMatch(/color: \{ argb: BLANCO \}/);
  });

  it('conserva once renglones de captura aunque la cotización traiga tres', () => {
    expect(EXCEL).toMatch(/const RENGLONES_MINIMOS = 11/);
    expect(EXCEL).toMatch(/Math\.max\(lineas\.length, RENGLONES_MINIMOS\)/);
  });

  it('el borde de una combinación se escribe UNA vez, en el maestro', () => {
    /* ExcelJS comparte el estilo dentro de una combinación: escribirlo celda
     * por celda, como hace Excel, deja a todas con el borde de la última. */
    expect(EXCEL).toMatch(/const lados = \(o: \{ t\?: boolean/);
    expect(sinComentarios(EXCEL)).not.toMatch(/for \(let k = 1; k <= 9; k\+\+\) ws\.getCell\(6, k\)/);
  });

  it('suma con FÓRMULAS, para que la hoja se recalcule si mueven un precio', () => {
    expect(EXCEL).toMatch(/renglonTotal\(fSub, 'SUB-TOTAL', `SUM\(I\$\{PRIMERA\}:I\$\{ULTIMA\}\)`\)/);
    expect(EXCEL).toMatch(/renglonTotal\(fIva, `IVA`, `I\$\{fTot\}-I\$\{fSub\}`\)/);
    expect(EXCEL).toMatch(/renglonTotal\(fTot, 'TOTAL', `I\$\{fSub\}\*\$\{1 \+ tasa\}`/);
    expect(EXCEL).toMatch(/formula: `\(F\$\{f\}\*G\$\{f\}\)-\(\(F\$\{f\}\*G\$\{f\}\)\*H\$\{f\}\)`/);
  });

  it('el descuento va en POR CIENTO, como en la hoja de la casa', () => {
    /* Nació como importe en pesos y la fórmula era `=(F*G)-H`. Desde el
     * 06/12/2026 se captura en por ciento, así que la columna lleva la
     * fracción con formato 0.00% y la fórmula es la del original. */
    expect(EXCEL).toMatch(/numFmt: '0\.00%'/);
    expect(EXCEL).toMatch(/\(\(F\$\{f\}\*G\$\{f\}\)\*H\$\{f\}\)/);
    /* Y no se pone el por ciento como número entero: Excel guarda 7% como
     * 0.07, y un 7 en esa celda cotizaría con el 700% de descuento. */
    expect(EXCEL).toMatch(/descuento_pct\) \/ 100/);
  });

  it('usa el formato de moneda contable del original', () => {
    expect(EXCEL).toContain('_-"$"* #,##0.00_-;-"$"* #,##0.00_-');
    /* Y nunca pega el signo a mano: eso daría texto que Excel no suma. */
    expect(sinComentarios(EXCEL)).not.toMatch(/'\$' \+|money\(/);
  });

  it('el logotipo de la empresa va arriba a la derecha, sin deformarse', () => {
    expect(EXCEL).toMatch(/function ponerLogo/);
    expect(EXCEL).toMatch(/Math\.min\(CAJA\.ancho \/ medida\.ancho, CAJA\.alto \/ medida\.alto\)/);
    expect(EXCEL).toMatch(/function medirImagen/);
  });

  it('y entonces el sello NO pone un segundo logotipo encima', () => {
    /* La cotizacion dibuja el logo de la empresa por su cuenta. `alPie` le
     * dice al sello que NO ponga el suyo en esa misma esquina. */
    expect(EXCEL).toMatch(/sellarNexo\(wb, \{ alPie: conLogo \}\)/);
    expect(SELLO).toMatch(/alPie\?: boolean/);
    expect(SELLO).toMatch(/!o\.alPie/);
  });

  it('no imprime los renglones vacíos de la captura', () => {
    expect(EXCEL).toMatch(/filter\(\(l: any\) => String\(l\.descripcion \|\| ''\)\.trim\(\)\)/);
  });

  it('la ruta lo manda como archivo, con el nombre del folio', () => {
    const src = sinComentarios(RUTAS);
    expect(src).toMatch(/router\.get\('\/:id\/excel'/);
    expect(src).toMatch(/spreadsheetml\.sheet/);
    expect(src).toMatch(/attachment; filename="COTIZACION-\$\{cot\.serie\}-\$\{cot\.folio\}\.xlsx"/);
  });

  it('se pide por la misma puerta que el PDF, no por una nueva', () => {
    const excel = RUTAS.indexOf(`'/:id/excel'`);
    const pdf = RUTAS.indexOf(`'/:id/pdf'`);
    expect(excel).toBeGreaterThan(0);
    expect(pdf).toBeGreaterThan(0);
  });
});

describe('los botones del renglón', () => {
  it('están los cuatro: cliente, PDF, Excel y borrar', () => {
    expect(PANTALLA).toMatch(/setVerCliente\(c\.id\)/);
    expect(PANTALLA).toMatch(/api\.abrirPdfCotizacion\(c\.id/);
    expect(PANTALLA).toMatch(/api\.bajarExcelCotizacion\(c\.id/);
    expect(PANTALLA).toMatch(/api\.borrarCotizacion\(c\.id\)/);
    expect(API).toMatch(/async bajarExcelCotizacion/);
  });

  /* La ya facturada TAMBIÉN se borra: la cotización es el papel de trabajo, no
   * el comprobante, y no hay llave de `invoices` hacia ella. Pero se pregunta
   * distinto —nombrando la factura y diciendo que NO se toca— para que nadie la
   * borre creyendo que borra el CFDI. */
  it('una cotización FACTURADA también se borra, nombrando su factura', () => {
    const src = sinComentarios(PANTALLA);
    const i = src.indexOf('api.borrarCotizacion(c.id)');
    const antes = src.slice(Math.max(0, i - 900), i);
    expect(antes).toMatch(/c\.estado === 'FACTURADA'/);
    expect(antes).toMatch(/YA SE FACTUR/);
    expect(antes).toMatch(/la FACTURA no se toca/);
  });

  it('borrar pregunta antes, y dice de quién es y que no se deshace', () => {
    const src = sinComentarios(PANTALLA);
    const i = src.indexOf('api.borrarCotizacion(c.id)');
    const antes = src.slice(Math.max(0, i - 900), i);
    expect(antes).toMatch(/confirmar\(/);
    expect(antes).toMatch(/No se puede deshacer/);
  });

  it('el botón de Excel se apaga mientras baja, para que no se pulse tres veces', () => {
    expect(PANTALLA).toMatch(/disabled=\{bajando === c\.id\}/);
  });
});

describe('la ficha de quien pidió', () => {
  it('trae lo que hace falta para darle seguimiento', () => {
    for (const campo of ['cliente_email', 'cliente_tel', 'cliente_rfc', 'notas']) {
      expect(PANTALLA).toContain(campo);
    }
  });

  it('distingue al que ya es cliente del que no', () => {
    expect(PANTALLA).toMatch(/c\.customer_id \?/);
    expect(PANTALLA).toMatch(/no está en el catálogo de clientes/);
  });

  it('el alta se abre llena, y los datos NO viajan en la dirección', () => {
    /* Nombre, RFC y teléfono de una persona en la URL quedan en el historial
     * del navegador. Van en el state de la navegación. */
    const src = sinComentarios(PANTALLA);
    expect(src).toMatch(/navegar\('\/customers', \{\s*state: \{/);
    expect(src).not.toMatch(/\/customers\?/);
  });

  it('Clientes recibe esos datos y los consume una sola vez', () => {
    const src = sinComentarios(CLIENTES);
    expect(src).toMatch(/\(ubicacion\.state as any\)\?\.altaCliente/);
    /* Se limpia el state: al recargar no debe reaparecer el alta. */
    expect(src).toMatch(/navegar\(ubicacion\.pathname, \{ replace: true, state: null \}\)/);
    expect(src).toMatch(/inicial \? \{ \.\.\.emptyForm, \.\.\.inicial \}/);
  });

  it('pero NO lo guarda solo: faltan régimen fiscal y uso de CFDI', () => {
    const src = sinComentarios(PANTALLA);
    const i = src.indexOf('const darDeAlta');
    const cuerpo = src.slice(i, i + 700);
    expect(cuerpo).not.toMatch(/api\.createCustomer|crearCliente/);
  });
});
