/**
 * La nómina se manda a SW por la ruta que sella el XML, y se entiende lo que contesta.
 *
 * SW es aquí un servidor local que responde lo que dice su documentación. Así se revisa lo
 * que de verdad sale por la red, que es donde esto fallaba sin avisar.
 */
import * as http from 'http';
import { AddressInfo } from 'net';
import axios from 'axios';
import { SWSapienProvider } from './sw-sapien.provider';

interface Peticion { metodo?: string; ruta?: string; cabeceras: http.IncomingHttpHeaders; cuerpo: string }

let servidor: http.Server;
let llegaron: Peticion[] = [];
let bases: string[] = [];
let contestar: (res: http.ServerResponse) => void;

const con = (codigo: number, cuerpo: any) => {
  contestar = (res) => { res.writeHead(codigo, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(cuerpo)); };
};

beforeAll(async () => {
  servidor = http.createServer((req, res) => {
    const trozos: Buffer[] = [];
    req.on('data', (t) => trozos.push(t));
    req.on('end', () => {
      llegaron.push({ metodo: req.method, ruta: req.url, cabeceras: req.headers, cuerpo: Buffer.concat(trozos).toString('utf8') });
      contestar(res);
    });
  });
  await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', ok));
});
afterAll(() => new Promise<void>((ok) => { servidor.closeAllConnections(); servidor.close(() => ok()); }));

beforeEach(() => {
  llegaron = []; bases = [];
  process.env.SW_SAPIEN_TOKEN = 'token-de-pruebas';
  process.env.SW_SAPIEN_TOKEN_PROD = 'token-de-produccion';
  con(200, { status: 'success', data: TIMBRE });
  /* Todo sigue igual menos el destino: en vez de SW, el servidor local. */
  const crear = axios.create.bind(axios);
  jest.spyOn(axios, 'create').mockImplementation((c: any) => {
    bases.push(c.baseURL);
    return crear({ ...c, baseURL: `http://127.0.0.1:${(servidor.address() as AddressInfo).port}` });
  });
});
afterEach(() => jest.restoreAllMocks());

/** La respuesta v4 de la documentación de SW. */
const TIMBRE = {
  cadenaOriginalSAT: '||1.1|fd53505e|…||', noCertificadoSAT: '30001000000400002495',
  noCertificadoCFDI: '30001000000400002434', uuid: 'fd53505e-d737-43ab-815c-8090edec3655',
  selloSAT: 'EVlPWO7r', selloCFDI: 'NZaBl4Tm', fechaTimbrado: '2026-12-28T13:04:29', qrCode: 'iVBORw0K',
  cfdi: '<cfdi:Comprobante Sello="NZaBl4Tm"/>',
};
const XML = `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4"
                  Version="4.0" TipoDeComprobante="N" Total="5001.48">
  <cfdi:Emisor Rfc="EKU9003173C9" Nombre="ESCUELA KEMPER URGATE"/>
  <nomina12:Receptor Antigüedad="P154W" Puesto="Diseñador &amp; dibujante"/>
</cfdi:Comprobante>`;
const PRUEBAS = { provider: 'SW_SAPIEN', username: '', password: '', is_test_mode: true, env: 'sandbox' as const };
const REAL = { ...PRUEBAS, is_test_mode: false, env: 'production' as const };
const timbrar = (xml = XML, credenciales: any = PRUEBAS) => new SWSapienProvider().stampUnsealed(xml, credenciales);

/** Lo que llegó en el campo «xml» del formulario. */
function archivoRecibido(p: Peticion) {
  const [, limite] = /^multipart\/form-data; boundary=(.+)$/.exec(p.cabeceras['content-type'] || '') || [];
  if (!limite) throw new Error(`no llegó un formulario: ${p.cabeceras['content-type']} ${p.cuerpo.slice(0, 80)}`);
  const partes = p.cuerpo.split(`--${limite}`).slice(1, -1);
  expect(partes).toHaveLength(1);
  const [cabecera, ...resto] = partes[0].trim().split('\r\n\r\n');
  return { cabecera, xml: resto.join('\r\n\r\n') };
}

describe('lo que se le manda a SW', () => {
  test('un solo envío, a la ruta que sella y con el token', async () => {
    await timbrar();
    expect(llegaron).toHaveLength(1);
    expect(llegaron[0].metodo).toBe('POST');
    expect(llegaron[0].ruta).toBe('/cfdi33/issue/v4');
    expect(llegaron[0].cabeceras.authorization).toBe('Bearer token-de-pruebas');
  });

  test('el XML va como archivo en el campo «xml»', async () => {
    await timbrar();
    expect(archivoRecibido(llegaron[0]).cabecera).toMatch(/form-data; name="xml"; filename="[^"]+\.xml"/);
  });

  test('llega tal cual, con sus acentos, más los tres atributos del sello vacíos', async () => {
    await timbrar();
    const { xml } = archivoRecibido(llegaron[0]);
    expect(xml).toMatch(/<cfdi:Comprobante Sello="" NoCertificado="" Certificado="" xmlns:cfdi=/);
    expect(xml.replace(' Sello="" NoCertificado="" Certificado=""', '')).toBe(XML);
  });

  test('si ya vienen vacíos no se repiten: un atributo repetido no es XML', async () => {
    await timbrar(XML.replace('Version="4.0"', 'Version="4.0" Sello="" NoCertificado=""'));
    const { xml } = archivoRecibido(llegaron[0]);
    for (const a of ['Sello', 'NoCertificado', 'Certificado']) {
      expect(xml.match(new RegExp(`\\s${a}=""`, 'g'))).toHaveLength(1);
    }
  });

  test('PRUEBAS y PRODUCCIÓN van cada una a su servidor, con su token', async () => {
    await timbrar(XML, PRUEBAS);
    await timbrar(XML, REAL);
    expect(bases).toEqual(['https://services.test.sw.com.mx', 'https://services.sw.com.mx']);
    expect(llegaron.map((p) => p.cabeceras.authorization)).toEqual(['Bearer token-de-pruebas', 'Bearer token-de-produccion']);
  });

  test('sin el token de producción no usa el de pruebas: no manda nada y dice cuál falta', async () => {
    delete process.env.SW_SAPIEN_TOKEN_PROD;
    const r = await timbrar(XML, REAL);
    expect(r.success).toBe(false);
    expect(r.errors.join()).toMatch(/SW_SAPIEN_TOKEN_PROD/);
    expect(llegaron).toHaveLength(0);
  });
});

describe('lo que contesta SW', () => {
  test('timbrado: folio, XML sellado y sellos', async () => {
    const r = await timbrar();
    expect(r).toEqual({
      success: true, uuid: TIMBRE.uuid, xml_stamped: TIMBRE.cfdi, sello_sat: 'EVlPWO7r', sello_cfd: 'NZaBl4Tm',
      no_certificado_sat: '30001000000400002495', fecha_timbrado: '2026-12-28T13:04:29',
      cadena_original_sat: TIMBRE.cadenaOriginalSAT, qr_code: 'iVBORw0K', errors: [],
    });
  });

  test('307: ya estaba timbrado, y se toma aquel timbre', async () => {
    con(400, { status: 'error', message: '307. El comprobante contiene un timbre previo.', messageDetail: null, data: TIMBRE });
    const r = await timbrar();
    expect(r.success).toBe(true);
    expect(r.already_stamped).toBe(true);
    expect([r.uuid, r.xml_stamped]).toEqual([TIMBRE.uuid, TIMBRE.cfdi]);
  });

  test('un 307 sin el timbre no se da por bueno', async () => {
    con(400, { status: 'error', message: '307. El comprobante contiene un timbre previo.', messageDetail: null, data: null });
    const r = await timbrar();
    expect(r.success).toBe(false);
    expect(r.errors).toEqual(['307. El comprobante contiene un timbre previo.']);
  });

  test('ningún otro rechazo se da por timbrado, aunque traiga datos', async () => {
    con(400, { status: 'error', message: 'CFDI3307. Timbre duplicado. El customId proporcionado está duplicado.', data: { uuid: TIMBRE.uuid } });
    expect((await timbrar()).success).toBe(false);
  });

  test('un rechazo del SAT se dice completo: el código y los importes', async () => {
    con(400, { status: 'error', data: null, message: 'CFDI40119 - El campo Total no corresponde.',
      messageDetail: '. ValorEsperado: 4016.22 ValorReportado: 4016.24' });
    expect((await timbrar()).errors)
      .toEqual(['CFDI40119 - El campo Total no corresponde. ValorEsperado: 4016.22 ValorReportado: 4016.24']);
  });

  test('una respuesta que no es de SW no se da por buena, y dice de qué ruta vino', async () => {
    contestar = (res) => { res.writeHead(404, { 'Content-Type': 'text/html' }); res.end('<html>Not Found</html>'); };
    const r = await timbrar();
    expect(r.success).toBe(false);
    expect(r.errors.join()).toMatch(/HTTP 404 en \/cfdi33\/issue\/v4/);
  });

  test('si se corta la conexión, no lo da por rechazado: pide volver a intentarlo', async () => {
    contestar = (res) => { res.destroy(); };
    const r = await timbrar();
    expect(r.success).toBe(false);
    expect(r.errors.join()).toMatch(/SW no contestó.*Vuelve a intentarlo/);
    expect(llegaron).toHaveLength(1);
  });
});
