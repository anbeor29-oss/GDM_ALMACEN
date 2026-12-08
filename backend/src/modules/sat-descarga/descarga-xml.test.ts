/**
 * Bajar el XML de un comprobante recibido.
 *
 * LO QUE SE VIGILA AQUÍ
 *   1. Que el archivo salga TAL CUAL entró. El XML es el comprobante; el sello
 *      del SAT cubre los bytes. Un recorte, un reacomodo o un `trim()` de más y
 *      el archivo ya no comprueba nada, pero se ve idéntico: nadie lo nota
 *      hasta que lo rechazan.
 *   2. Que el NOMBRE del archivo no lo pueda dictar el proveedor. Serie y folio
 *      vienen de su CFDI, y de ahí se van al header `Content-Disposition`.
 *   3. Que la empresa ajena no se cuele. La consulta lleva `company_id`.
 *   4. Que «no hay archivo» diga CUÁL de las dos cosas pasó.
 */
jest.mock('../../config/database', () => ({
  query: jest.fn(),
  transaction: jest.fn(),
  transactionQuery: jest.fn(),
}));

import { query } from '../../config/database';
import { nombreSeguroDeArchivo, xmlParaDescarga } from './descarga.service';

const consulta = query as unknown as jest.Mock;

const EMPRESA = 'c0000000-0000-0000-0000-000000000001';
const ID = 'f0000000-0000-0000-0000-00000000abcd';
const UUID = 'A1B2C3D4-0000-4000-8000-0123456789AB';

/** El XML tal como llega: con su declaración, sus saltos y su sangría. */
const XML = `<?xml version="1.0" encoding="UTF-8"?>\n<cfdi:Comprobante Total="13000.00">\n  <cfdi:Emisor Rfc="BEOA730829LJ0"/>\n</cfdi:Comprobante>`;

const devuelve = (fila: any | null) => {
  consulta.mockReset();
  consulta.mockResolvedValue({ rows: fila ? [fila] : [] });
};

describe('el archivo sale tal cual entró', () => {
  it('devuelve el XML byte por byte, sin tocarle nada', async () => {
    devuelve({ uuid: UUID, serie: 'F', folio: '151', xml: XML });
    const r = await xmlParaDescarga(EMPRESA, ID);
    expect(r.estado).toBe('ok');
    if (r.estado !== 'ok') return;
    /* Nada de trim, nada de reindentar: el sello del SAT cubre estos bytes. */
    expect(r.xml).toBe(XML);
  });

  it('el nombre lleva serie-folio y el UUID', async () => {
    devuelve({ uuid: UUID, serie: 'F', folio: '151', xml: XML });
    const r = await xmlParaDescarga(EMPRESA, ID);
    if (r.estado !== 'ok') throw new Error('debía haber archivo');
    expect(r.nombre).toBe(`F-151_${UUID}.xml`);
  });

  it('sin serie ni folio, el UUID hace de nombre', async () => {
    /* Hay recibidos sin folio. Un archivo llamado "_UUID.xml" se ve roto;
     * llamado con el UUID solo, se entiende. */
    devuelve({ uuid: UUID, serie: null, folio: null, xml: XML });
    const r = await xmlParaDescarga(EMPRESA, ID);
    if (r.estado !== 'ok') throw new Error('debía haber archivo');
    expect(r.nombre).toBe(`${UUID}_${UUID}.xml`);
  });

  it('el UUID va en el nombre porque el folio SE REPITE entre proveedores', async () => {
    /* Dos proveedores mandan su "F-151" el mismo mes. Si el nombre fuera sólo
     * el folio, el segundo pisaría al primero en la carpeta de descargas, en
     * silencio, y el usuario creería que bajó los dos. */
    devuelve({ uuid: 'AAAA1111-0000-4000-8000-000000000001', serie: 'F', folio: '151', xml: XML });
    const a = await xmlParaDescarga(EMPRESA, ID);
    devuelve({ uuid: 'BBBB2222-0000-4000-8000-000000000002', serie: 'F', folio: '151', xml: XML });
    const b = await xmlParaDescarga(EMPRESA, 'otro-id');
    if (a.estado !== 'ok' || b.estado !== 'ok') throw new Error('debía haber archivo');
    expect(a.nombre).not.toBe(b.nombre);
  });
});

describe('no se entrega lo que no existe', () => {
  it('si el comprobante no es de esta empresa (o no existe), lo dice', async () => {
    devuelve(null);
    const r = await xmlParaDescarga(EMPRESA, ID);
    expect(r.estado).toBe('falta');
    if (r.estado !== 'falta') return;
    expect(r.motivo).toMatch(/No se encontró/i);
  });

  it('si sólo hay metadatos, NO inventa un XML: explica que no está', async () => {
    /* De muchos recibidos el SAT entrega nada más la ficha. Armar un XML con
     * esos datos sería entregar un documento que no existe, y quien lo
     * recibiera no tendría forma de saberlo. */
    devuelve({ uuid: UUID, serie: 'F', folio: '590', xml: null });
    const r = await xmlParaDescarga(EMPRESA, ID);
    expect(r.estado).toBe('falta');
    if (r.estado !== 'falta') return;
    expect(r.motivo).toMatch(/metadatos/i);
    expect(r.motivo).toMatch(/bóveda/i);
  });

  it('los dos motivos son DISTINTOS, porque se arreglan distinto', async () => {
    /* «No se encontró» se revisa en la pantalla; «sólo metadatos» se arregla
     * pidiéndole el XML al proveedor. Un mismo mensaje para los dos manda a la
     * gente a buscar donde no es. */
    devuelve(null);
    const a = await xmlParaDescarga(EMPRESA, ID);
    devuelve({ uuid: UUID, serie: null, folio: null, xml: null });
    const b = await xmlParaDescarga(EMPRESA, ID);
    if (a.estado !== 'falta' || b.estado !== 'falta') throw new Error('debían faltar');
    expect(a.motivo).not.toBe(b.motivo);
  });

  it('una cadena vacía en xml cuenta como que NO hay archivo', async () => {
    devuelve({ uuid: UUID, serie: 'F', folio: '151', xml: '' });
    const r = await xmlParaDescarga(EMPRESA, ID);
    expect(r.estado).toBe('falta');
  });
});

describe('no se cruza con otra empresa', () => {
  it('la consulta filtra por company_id, no sólo por id', async () => {
    /* El id es un UUID y adivinarlo es difícil, pero «difícil de adivinar» no
     * es un control de acceso. La empresa va en el WHERE. */
    devuelve({ uuid: UUID, serie: 'F', folio: '151', xml: XML });
    await xmlParaDescarga(EMPRESA, ID);
    const [sql, params] = consulta.mock.calls[0];
    expect(String(sql)).toMatch(/company_id\s*=\s*\$2/);
    expect(params).toEqual([ID, EMPRESA]);
  });
});

describe('el nombre del archivo no lo dicta el proveedor', () => {
  /* Serie y folio salen del CFDI que mandó ALGUIEN MÁS y acaban en el header
   * `Content-Disposition`. Todo lo que no sea letra, número, punto, guión o
   * guión bajo se sustituye. */

  it('las comillas no pueden cerrar el nombre del header', () => {
    const sucio = nombreSeguroDeArchivo('F"; filename="otra-cosa');
    expect(sucio).not.toContain('"');
    expect(sucio).not.toContain(';');
  });

  it('un salto de línea no puede partir el header en dos', () => {
    /* `A\r\nSet-Cookie: x=y` dentro de un header es inyección de encabezados. */
    const sucio = nombreSeguroDeArchivo('F-1\r\nSet-Cookie: a=b');
    expect(sucio).not.toMatch(/[\r\n]/);
  });

  it('un ../ no puede escapar de la carpeta al descomprimir el respaldo', () => {
    /* El mismo saneador nombra las entradas del .zip, y ahí un `../../` escribe
     * FUERA de la carpeta destino en varios descompresores.
     *
     * Lo que corta el ataque es que no sobreviva NINGÚN separador: sin `/` ni
     * `\`, los puntos que queden son parte del nombre y no suben de carpeta.
     * Por eso lo que queda —".._.._etc_passwd"— es feo pero inofensivo: es un
     * archivo, no una ruta. */
    const sucio = nombreSeguroDeArchivo('../../etc/passwd');
    expect(sucio).not.toMatch(/[/\\]/);
    expect(nombreSeguroDeArchivo('..\\..\\Windows\\System32')).not.toMatch(/[/\\]/);
    expect(nombreSeguroDeArchivo('C:/Users/quien/.ssh/id_rsa')).not.toMatch(/[/\\:]/);
  });

  it('se corta a 80: hay rutas con tope de longitud', () => {
    expect(nombreSeguroDeArchivo('A'.repeat(500))).toHaveLength(80);
  });

  it('un folio normal pasa intacto', () => {
    /* Si el saneador estropeara los folios de verdad, nadie reconocería sus
     * archivos. Éstos son de la pantalla real. */
    expect(nombreSeguroDeArchivo('F-151')).toBe('F-151');
    expect(nombreSeguroDeArchivo('SH-2441')).toBe('SH-2441');
    expect(nombreSeguroDeArchivo('590')).toBe('590');
  });

  it('nulo o vacío no revienta ni produce "null"', () => {
    expect(nombreSeguroDeArchivo(null)).toBe('');
    expect(nombreSeguroDeArchivo(undefined)).toBe('');
  });
});

/* ── Dónde aparece el botón ───────────────────────────────────────────────────
 * `TablaComprobantesSat` se reusa en varias pantallas, y la columna se pidió
 * para UNA sola. Esto es estructural —lee los archivos— porque la suite no monta
 * React; aun así vale: lo que se vigila es que la columna no se desparrame. */
describe('la columna de descarga vive en una sola pantalla', () => {
  const fs = require('fs') as typeof import('fs');
  const path = require('path') as typeof import('path');
  /* Fin de línea normalizado: el repositorio mezcla CRLF y LF (Windows de por
   * medio) y una aserción con "\n" pasaría o fallaría según dónde se clonó. */
  const leer = (...p: string[]) =>
    fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'frontend', 'src', ...p), 'utf8')
      .replace(/\r\n/g, '\n');

  const TABLA = leer('components', 'TablaComprobantesSat.tsx');

  it('nace APAGADA: quien no la pida no la ve', () => {
    expect(TABLA).toContain('conDescargaXml = false');
  });

  it('«CFDI (XML del SAT)» la enciende en recibidos y NO en emitidos', () => {
    const p = leer('pages', 'contabilidad', 'CfdiContabilidad.tsx');
    expect(p).toContain('direccion="recibidos" conDescargaXml');
    expect(p).toContain('<TablaComprobantesSat direccion="emitidos" />');
  });

  it('en Pólizas NO sale: ahí la tabla es lista de trabajo, no consulta', () => {
    /* Un botón de más en cada renglón estorba lo que sí se va a hacer ahí,
     * que es escoger qué contabilizar. */
    expect(leer('pages', 'contabilidad', 'PolizasLista.tsx')).not.toContain('conDescargaXml');
  });

  it('en el módulo «XML del SAT» tampoco: se pidió sólo en Contabilidad', () => {
    expect(leer('pages', 'XmlDelSat.tsx')).not.toContain('conDescargaXml');
  });

  it('cuando el comprobante no trae XML, la celda lo EXPLICA', () => {
    /* Una celda muda se lee como «el sistema está fallando» y manda a reportar
     * un error que no existe. Es la lección de la columna Acciones vacía. */
    expect(TABLA).toContain('if (!tieneXml)');
    expect(TABLA).toMatch(/sólo entregó los metadatos/);
  });

  it('el renglón de «Cargando…» abarca TODAS las columnas', () => {
    /* Con la columna encendida son 8. Escrito a mano se queda corto y el
     * mensaje deja de salir centrado. */
    expect(TABLA).toContain('const columnas = conDescargaXml ? 8 : 7;');
    expect(TABLA).not.toContain('colSpan={7}');
  });
});
