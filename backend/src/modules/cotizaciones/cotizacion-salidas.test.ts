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

describe('el Excel de la cotización', () => {
  it('suma con FÓRMULAS, para que la hoja se recalcule si mueven un precio', () => {
    expect(EXCEL).toMatch(/formula: sumaImportes/);
    expect(EXCEL).toMatch(/formula: `ROUND\(G\$\{fSub\.number\}\*\$\{tasa\},2\)`/);
    expect(EXCEL).toMatch(/formula: `G\$\{fSub\.number\}\+G\$\{fIva\.number\}`/);
  });

  it('las cifras van como NÚMEROS con formato, no como texto', () => {
    /* `money()` del PDF devuelve "$1,234.00": pegado en una celda, Excel no lo
     * suma. Aquí se escribe el número y se le pone numFmt. */
    expect(EXCEL).toMatch(/const DINERO = '#,##0\.00'/);
    expect(sinComentarios(EXCEL)).not.toMatch(/'\$' \+|money\(/);
  });

  it('lleva el sello de la casa, como todo Excel del sistema', () => {
    expect(EXCEL).toMatch(/import \{ sellarNexo \}/);
    expect(EXCEL).toMatch(/sellarNexo\(wb\)/);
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
    /* Las dos salidas cuelgan del router de cotizaciones, que ya está cerrado
     * con el módulo `invoices`: nadie que no pueda ver la cotización puede
     * bajarla en Excel. */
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

  it('una cotización FACTURADA no ofrece borrar: el servidor lo rechaza', () => {
    expect(PANTALLA).toMatch(/\{c\.estado !== 'FACTURADA' && \(/);
  });

  it('borrar pregunta antes, y dice de quién es y que no se deshace', () => {
    const src = sinComentarios(PANTALLA);
    const i = src.indexOf('api.borrarCotizacion(c.id)');
    const antes = src.slice(Math.max(0, i - 400), i);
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
