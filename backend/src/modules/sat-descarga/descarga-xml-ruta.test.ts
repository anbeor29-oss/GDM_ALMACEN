/**
 * La RUTA de descarga, montada de verdad y pedida por HTTP.
 *
 * POR QUÉ ADEMÁS DE `descarga-xml.test.ts`
 * Aquélla prueba la lógica (qué XML, con qué nombre). Ésta prueba lo que la
 * lógica no puede ver y es justo donde se rompen las descargas:
 *
 *   · que la ruta esté REGISTRADA en esa dirección —un `/comprobantes/:id` que
 *     se coma `/comprobantes/:id/xml` devuelve 200 con un JSON, y el navegador
 *     baja un archivo .xml que por dentro es basura;
 *   · que el `Content-Disposition` salga con `attachment` y el nombre —sin él
 *     el XML se abre EN la pestaña y la gente pierde la pantalla donde estaba;
 *   · que el cuerpo lleguen los bytes del XML, no un objeto serializado.
 *
 * Se levanta un Express real en un puerto libre y se pide con fetch. Sin
 * dependencias nuevas: express ya está, y fetch es de Node.
 */
jest.mock('../../config/database', () => ({
  query: jest.fn(),
  transaction: jest.fn(),
  transactionQuery: jest.fn(),
}));

/* La sesión no es lo que se prueba aquí: el guardia se sustituye por uno que
 * pone un usuario fijo. `authorize` se deja pasar por lo mismo. */
jest.mock('../../middleware/authentication', () => ({
  authenticateToken: (req: any, _res: any, next: any) => {
    req.user = { userId: 'u-1', role: 'ADMIN', email: 'quien@sea.local', companyId: EMPRESA };
    next();
  },
  authorize: () => (_req: any, _res: any, next: any) => next(),
}));

const EMPRESA = 'c0000000-0000-0000-0000-000000000001';

import express from 'express';
import type { Server } from 'http';
import { query } from '../../config/database';
import rutas from './descarga.routes';

const consulta = query as unknown as jest.Mock;

const UUID = 'A1B2C3D4-0000-4000-8000-0123456789AB';
const XML = `<?xml version="1.0" encoding="UTF-8"?>\n<cfdi:Comprobante Total="13000.00">\n  <cfdi:Emisor Rfc="BEOA730829LJ0"/>\n</cfdi:Comprobante>`;

let servidor: Server;
let base = '';

beforeAll(async () => {
  const app = express();
  app.use('/sat-descarga', rutas);
  await new Promise<void>((listo) => {
    servidor = app.listen(0, '127.0.0.1', () => listo());
  });
  const dir = servidor.address() as any;
  base = `http://127.0.0.1:${dir.port}`;
});

afterAll(() => new Promise<void>((listo) => servidor.close(() => listo())));

const devuelve = (fila: any | null) => {
  consulta.mockReset();
  consulta.mockResolvedValue({ rows: fila ? [fila] : [] });
};

describe('GET /sat-descarga/comprobantes/:id/xml', () => {
  it('entrega el XML con los bytes intactos', async () => {
    devuelve({ uuid: UUID, serie: 'F', folio: '151', xml: XML });
    const r = await fetch(`${base}/sat-descarga/comprobantes/abc-123/xml`);
    expect(r.status).toBe(200);
    expect(await r.text()).toBe(XML);
  });

  it('lo manda como ARCHIVO, no para abrirlo en la pestaña', async () => {
    /* Sin `attachment` el navegador pinta el XML encima de la pantalla donde
     * estaba el usuario, y lo saca de la tabla que venía revisando. */
    devuelve({ uuid: UUID, serie: 'F', folio: '151', xml: XML });
    const r = await fetch(`${base}/sat-descarga/comprobantes/abc-123/xml`);
    const cd = r.headers.get('content-disposition') || '';
    expect(cd).toContain('attachment');
    expect(cd).toContain(`filename="F-151_${UUID}.xml"`);
    expect(r.headers.get('content-type')).toMatch(/application\/xml/);
  });

  it('la ruta existe: NO se la come /comprobantes/:id', async () => {
    /* Si Express resolviera con la ruta de detalle, esto vendría 200 con un
     * JSON y el archivo bajado sería ilegible. Se distingue por el tipo. */
    devuelve({ uuid: UUID, serie: 'F', folio: '151', xml: XML });
    const r = await fetch(`${base}/sat-descarga/comprobantes/abc-123/xml`);
    expect(r.headers.get('content-type')).not.toMatch(/application\/json/);
  });

  it('sólo metadatos → 404 con el motivo en JSON', async () => {
    devuelve({ uuid: UUID, serie: 'F', folio: '590', xml: null });
    const r = await fetch(`${base}/sat-descarga/comprobantes/abc-123/xml`);
    expect(r.status).toBe(404);
    const cuerpo: any = await r.json();
    expect(cuerpo.success).toBe(false);
    expect(cuerpo.message).toMatch(/metadatos/i);
  });

  it('comprobante ajeno o inexistente → 404', async () => {
    devuelve(null);
    const r = await fetch(`${base}/sat-descarga/comprobantes/abc-123/xml`);
    expect(r.status).toBe(404);
  });

  it('un folio con comillas no rompe el header', async () => {
    /* El folio lo escribe el proveedor. Si se colara tal cual, la comilla
     * cerraría el `filename=` y el resto se leería como otro parámetro. */
    devuelve({ uuid: UUID, serie: 'F', folio: '1"; attachment; filename="x', xml: XML });
    const r = await fetch(`${base}/sat-descarga/comprobantes/abc-123/xml`);
    expect(r.status).toBe(200);
    const cd = r.headers.get('content-disposition') || '';
    /* Una sola pareja de comillas: la de nuestro propio filename. */
    expect((cd.match(/"/g) || []).length).toBe(2);
  });
});

/* ── El PDF: misma ruta hermana, mismo cuidado ─────────────────────────────── */
describe('GET /sat-descarga/comprobantes/:id/pdf', () => {
  const XML_TIMBRADO = `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Serie="F" Folio="151" Fecha="2026-12-02T10:00:00"
  SubTotal="13000" Total="13000.00" Moneda="MXN" TipoDeComprobante="I">
  <cfdi:Emisor Rfc="EKU9003173C9" Nombre="EMISOR" RegimenFiscal="612"/>
  <cfdi:Receptor Rfc="XAXX010101000" Nombre="RECEPTOR" UsoCFDI="G03"/>
  <cfdi:Conceptos><cfdi:Concepto ClaveProdServ="01010101" Cantidad="1" ClaveUnidad="E48" Descripcion="X" ValorUnitario="13000" Importe="13000"/></cfdi:Conceptos>
</cfdi:Comprobante>`;

  it('entrega un PDF como archivo, con el nombre de su XML', async () => {
    devuelve({ uuid: UUID, serie: 'F', folio: '151', xml: XML_TIMBRADO });
    const r = await fetch(`${base}/sat-descarga/comprobantes/abc-123/pdf`);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toMatch(/application\/pdf/);
    const cd = r.headers.get('content-disposition') || '';
    expect(cd).toContain('attachment');
    expect(cd).toContain(`filename="F-151_${UUID}.pdf"`);
    const b = Buffer.from(await r.arrayBuffer());
    expect(b.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('sólo metadatos → 404 con el motivo, no un PDF en blanco', async () => {
    devuelve({ uuid: UUID, serie: 'F', folio: '590', xml: null });
    const r = await fetch(`${base}/sat-descarga/comprobantes/abc-123/pdf`);
    expect(r.status).toBe(404);
    expect(((await r.json()) as any).message).toMatch(/metadatos/i);
  });
});

/* ── El ZIP del periodo ───────────────────────────────────────────────────────
 * El motor ya existía (lo usaba la pantalla de respaldos). Ahora tiene botón en
 * la pantalla de CONSULTA, que es donde se entra a diario, así que importa que
 * el periodo se recorte en el ÍNDICE y no leyendo todo el histórico. */
describe('GET /sat-descarga/respaldo.zip — el periodo entra por rango', () => {
  /** Los parámetros con los que se consultó, tras pedir el ZIP. */
  const pedir = async (qs: string) => {
    devuelve({ uuid: UUID, serie: 'F', folio: '151', direccion: 'recibidos', xml: XML });
    await fetch(`${base}/sat-descarga/respaldo.zip?${qs}`);
    const [sql, params] = consulta.mock.calls[0];
    return { sql: String(sql), params: params as any[] };
  };

  it('no usa EXTRACT para el año: con EXTRACT el índice no sirve para la fecha', async () => {
    const { sql } = await pedir('anio=2026&mes=12&direccion=recibidos');
    expect(sql).not.toMatch(/EXTRACT\(YEAR/);
    expect(sql).toMatch(/fecha_emision >= \$/);
    expect(sql).toMatch(/fecha_emision < \$/);
  });

  it('diciembre cierra en enero del AÑO SIGUIENTE', async () => {
    /* El borde donde se rompen todos los rangos de mes escritos de prisa:
     * `${anio}-${mes + 1}-01` daría "2026-13-01", que no existe. */
    const { params } = await pedir('anio=2026&mes=12&direccion=recibidos');
    expect(params).toContain('2026-12-01');
    expect(params).toContain('2027-01-01');
  });

  it('enero empieza en enero y cierra en febrero, con el cero adelante', async () => {
    const { params } = await pedir('anio=2026&mes=1&direccion=recibidos');
    expect(params).toContain('2026-01-01');
    expect(params).toContain('2026-02-01');
  });

  it('sin mes, el rango es el año completo', async () => {
    const { params } = await pedir('anio=2026&direccion=recibidos');
    expect(params).toContain('2026-01-01');
    expect(params).toContain('2027-01-01');
  });

  it('un mes SIN año sigue siendo EXTRACT: «todos los diciembres» no es un rango', async () => {
    /* Caso raro pero válido del endpoint viejo; no se le cambia el significado
     * por hacerlo rápido. */
    const { sql, params } = await pedir('mes=3');
    expect(sql).toMatch(/EXTRACT\(MONTH/);
    expect(params).toContain(3);
  });

  it('el ZIP no se lleva lo que sólo tiene metadatos', async () => {
    /* No hay archivo que meter; un .zip con entradas vacías es peor que uno
     * más chico. */
    const { sql } = await pedir('anio=2026&mes=12&direccion=recibidos');
    expect(sql).toMatch(/xml IS NOT NULL/);
  });
});

describe('el ZIP y el XML por renglón se encienden juntos', () => {
  const fs = require('fs') as typeof import('fs');
  const path = require('path') as typeof import('path');
  const TABLA = fs.readFileSync(
    path.join(__dirname, '..', '..', '..', '..', 'frontend', 'src', 'components',
      'TablaComprobantesSat.tsx'), 'utf8').replace(/\r\n/g, '\n');

  it('el botón de ZIP cuelga del mismo interruptor que la columna', () => {
    expect(TABLA).toContain('{conDescargaXml && (');
    expect(TABLA).toContain('const bajarZip = async () =>');
  });

  it('el botón dice «del periodo», no «de lo que veo»', () => {
    /* El respaldo va por periodo y dirección: NO respeta la pestaña de tipo,
     * ni los chips de fuente, ni el buscador, e incluye los complementos de
     * pago, que esta tabla ni lista. Prometer los 4 de la pantalla y entregar
     * 7 archivos es peor que no tener botón. */
    expect(TABLA).toMatch(/no respeta la pestaña, los filtros ni el buscador/);
  });
});

