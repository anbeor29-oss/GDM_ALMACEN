/**
 * La llamada a SatGo para bajar la constancia del INFONAVIT.
 *
 * Tres comportamientos que vienen del cliente Java de referencia de SatGo y que
 * aquí faltaban. No se prueba la red: se prueba qué hace este módulo con lo que
 * SatGo le contesta.
 */
jest.mock('axios');
jest.mock('../../config/database', () => ({ query: jest.fn() }));
jest.mock('../sat-descarga/boveda', () => ({
  cifrar: (x: string) => x,
  descifrarTexto: (x: string) => x,
  bovedaLista: () => true,
}));

import axios from 'axios';
import * as satgo from './satgo.service';

const post = axios.post as jest.Mock;
const { query } = require('../../config/database');

const EFIRMA = { cer: Buffer.from('cer'), key: Buffer.from('key'), password: 'x' };
const DATOS = {
  registroPatronal: 'B9988776655',
  correo: 'patron@empresa.mx',
  passwordPortal: 'clave-del-portal',
  efirma: EFIRMA,
};

const PDF = Buffer.concat([Buffer.from('%PDF-1.4'), Buffer.alloc(2000, 0x20)]);

/** Respuesta del endpoint de token. */
const TOKEN_OK = { status: 200, data: { token: 'jwt-nuevo' }, headers: {} };

const respuesta = (status: number, data: any, headers: any = {}) => ({ status, data, headers });

beforeEach(() => {
  jest.clearAllMocks();
  satgo.resetTokenCache();
  // base URL + API key guardada
  query.mockResolvedValue({ rows: [{ base_url: 'https://api.sat-go.com', api_key: 'K' }] });
});

describe('un JWT vencido a medio camino no tumba la descarga', () => {
  it('ante un 401 tira el token, pide otro y reintenta UNA vez', async () => {
    post
      .mockResolvedValueOnce(TOKEN_OK)                                   // token inicial
      .mockResolvedValueOnce(respuesta(401, Buffer.from('unauthorized')))// la constancia
      .mockResolvedValueOnce(TOKEN_OK)                                   // token fresco
      .mockResolvedValueOnce(respuesta(200, PDF, { 'x-requestid': 'rq-9' }));

    const r = await satgo.constanciaInfonavit(DATOS);

    expect(r.pdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(r.requestId).toBe('rq-9');
    // dos tokens + dos intentos de constancia = 4 llamadas, ni una más
    expect(post).toHaveBeenCalledTimes(4);
  });

  it('si el segundo intento también da 401, se rinde (no hay bucle)', async () => {
    post
      .mockResolvedValueOnce(TOKEN_OK)
      .mockResolvedValueOnce(respuesta(401, Buffer.from('unauthorized')))
      .mockResolvedValueOnce(TOKEN_OK)
      .mockResolvedValueOnce(respuesta(401, Buffer.from('unauthorized')));

    await expect(satgo.constanciaInfonavit(DATOS)).rejects.toThrow();
    expect(post).toHaveBeenCalledTimes(4);
  });
});

describe('cada código dice su causa', () => {
  it('403 es el PLAN, no una credencial mala', async () => {
    post
      .mockResolvedValueOnce(TOKEN_OK)
      .mockResolvedValueOnce(respuesta(403, Buffer.from('Forbidden')));

    await expect(satgo.constanciaInfonavit(DATOS)).rejects.toThrow(/plan de SatGo no incluye/i);
  });

  it('el 400 del portal llega con su texto, que es lo único que dice qué falló', async () => {
    post
      .mockResolvedValueOnce(TOKEN_OK)
      .mockResolvedValueOnce(respuesta(400, Buffer.from('No se pudo iniciar sesion en el portal del Infonavit')));

    await expect(satgo.constanciaInfonavit(DATOS)).rejects.toThrow(/No se pudo iniciar sesion en el portal/i);
  });

  it('un 200 que no es PDF no se acepta como constancia', async () => {
    post
      .mockResolvedValueOnce(TOKEN_OK)
      .mockResolvedValueOnce(respuesta(200, Buffer.from('<html>Se agoto tu plan</html>')));

    await expect(satgo.constanciaInfonavit(DATOS)).rejects.toThrow(/no es un PDF/i);
  });
});

describe('el nombre del archivo', () => {
  const nombreCon = async (cd: string) => {
    post.mockResolvedValueOnce(TOKEN_OK)
        .mockResolvedValueOnce(respuesta(200, PDF, { 'content-disposition': cd }));
    return (await satgo.constanciaInfonavit(DATOS)).nombreArchivo;
  };

  it('toma filename simple', async () => {
    expect(await nombreCon('attachment; filename=ConstanciaInfonavit_0002337340_2026.pdf'))
      .toBe('ConstanciaInfonavit_0002337340_2026.pdf');
  });

  it('prefiere filename* (RFC 5987) y lo desescapa', async () => {
    expect(await nombreCon("attachment; filename=\"feo.pdf\"; filename*=UTF-8''Constancia%20Infonavit.pdf"))
      .toBe('Constancia Infonavit.pdf');
  });

  it('no deja pasar una ruta disfrazada de nombre', async () => {
    const n = await nombreCon("attachment; filename*=UTF-8''..%2F..%2Fetc%2Fpasswd");
    expect(n).toBe('passwd');
    expect(n).not.toMatch(/[\\/]/);
  });
});
