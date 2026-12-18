/**
 * RESPONDER UNA SOLICITUD DE CANCELACIÓN.
 *
 * Hasta ahora NEXO sólo sabía ENSEÑAR las peticiones pendientes; decidir había
 * que ir a hacerlo al portal del SAT. Como el plazo son 72 horas y el silencio
 * vale por un sí, una factura ya deducida se cancelaba sola si nadie entraba
 * esa semana.
 *
 * Lo que se fija aquí no es «que llame al endpoint» —eso lo ve cualquiera leyendo
 * el código—, sino las tres cosas que el contrato exige y que, adivinadas,
 * fallarían en silencio o con un error que no se entiende:
 *
 *   1. «Aceptacion» va SIN ACENTO. En castellano uno escribe «Aceptación».
 *   2. El RFC del header es el del RECEPTOR, el que decide.
 *   3. Un error del portal NO se traduce a «ya quedó»: el plazo sigue corriendo.
 */
jest.mock('axios');
jest.mock('./satgo.service', () => ({ accessToken: jest.fn().mockResolvedValue('jwt-de-prueba') }));
jest.mock('../sat-descarga/descarga.service', () => ({
  credencialUsable: jest.fn(),
}));
jest.mock('../../config/database', () => ({ query: jest.fn() }));

import axios from 'axios';
import { responderCancelacion } from './satgo.consultas.service';
import { credencialUsable } from '../sat-descarga/descarga.service';
import { query } from '../../config/database';

const post = axios.post as unknown as jest.Mock;
const cred = credencialUsable as unknown as jest.Mock;
const q = query as unknown as jest.Mock;

const UUID = 'C5A76A62-2AEA-4E41-ABAF-D0A3A5E10607';

beforeEach(() => {
  jest.clearAllMocks();
  /* El RFC de la empresa sale de la base. */
  q.mockResolvedValue({ rows: [{ rfc: 'AAA010101AAA' }] });
  cred.mockResolvedValue({ rfc: 'AAA010101AAA', cer: Buffer.from('c'), key: Buffer.from('k'), password: 'p' });
  post.mockResolvedValue({ status: 200, data: { success: true, acuse: '<Acuse/>' }, headers: {} });
});

/** Los params con que se llamó al proveedor. */
const paramsEnviados = () => post.mock.calls[0][2]?.params;
const headersEnviados = () => post.mock.calls[0][2]?.headers;

describe('responder una cancelacion pendiente', () => {
  it('manda «Aceptacion» SIN ACENTO, tal como exige el contrato', async () => {
    await responderCancelacion('c1', UUID, 'Aceptacion');

    expect(paramsEnviados().respuesta).toBe('Aceptacion');
    /* La trampa: en castellano se escribe con acento y el SAT lo tiraria. */
    expect(paramsEnviados().respuesta).not.toMatch(/ó/);
  });

  it('tambien sabe rechazar', async () => {
    await responderCancelacion('c1', UUID, 'Rechazo');
    expect(paramsEnviados().respuesta).toBe('Rechazo');
  });

  it('NO deja pasar una respuesta inventada', async () => {
    await expect(responderCancelacion('c1', UUID, 'Aceptación' as any))
      .rejects.toThrow(/Aceptacion|Rechazo/);
    await expect(responderCancelacion('c1', UUID, 'si' as any)).rejects.toThrow();
    /* Y no llego a salir a la red con basura. */
    expect(post).not.toHaveBeenCalled();
  });

  it('pide el UUID y no manda una cadena vacia al SAT', async () => {
    await expect(responderCancelacion('c1', '', 'Rechazo')).rejects.toThrow(/folio fiscal|UUID/i);
    await expect(responderCancelacion('c1', 'ABC', 'Rechazo')).rejects.toThrow();
    expect(post).not.toHaveBeenCalled();
  });

  it('va al endpoint de procesar-respuesta con el RFC del receptor', async () => {
    await responderCancelacion('c1', UUID, 'Rechazo');

    expect(post.mock.calls[0][0]).toContain('/SatWebService/procesar-respuesta');
    expect(headersEnviados().RFC).toBe('AAA010101AAA');
    expect(paramsEnviados().uuid).toBe(UUID);
  });

  it('normaliza el UUID a mayusculas y sin espacios', async () => {
    await responderCancelacion('c1', `  ${UUID.toLowerCase()}  `, 'Rechazo');
    expect(paramsEnviados().uuid).toBe(UUID);
  });

  /* ------------------------------------------------------------------ *
   * UN ERROR DE PORTAL NUNCA SE TRADUCE A «YA QUEDO»
   *
   * Si se diera por buena una respuesta que no llego, las 72 horas seguirian
   * corriendo con todos convencidos de haber contestado. El silencio acepta
   * la cancelacion: un falso «listo» aqui cuesta la factura.
   * ------------------------------------------------------------------ */
  it('un HTTP de error NO se cuenta como respondida', async () => {
    post.mockResolvedValue({ status: 500, data: {}, headers: {} });
    const r = await responderCancelacion('c1', UUID, 'Rechazo');

    expect(r.ok).toBe(false);
    expect(r.motivo).toBeTruthy();
  });

  it('un 200 con success:false tampoco', async () => {
    post.mockResolvedValue({
      status: 200, data: { success: false, errorMessage: 'La peticion ya no existe' }, headers: {},
    });
    const r = await responderCancelacion('c1', UUID, 'Aceptacion');

    expect(r.ok).toBe(false);
    expect(r.motivo).toMatch(/ya no existe/);
  });

  it('cuando si quedo, lo dice y guarda el acuse', async () => {
    const r = await responderCancelacion('c1', UUID, 'Aceptacion');

    expect(r.ok).toBe(true);
    expect(r.motivo).toBeNull();
    expect(r.acuse).toBe('<Acuse/>');
    expect(r.uuid).toBe(UUID);
    expect(r.respuesta).toBe('Aceptacion');
  });

  /* ------------------------------------------------------------------ *
   * SIN E.FIRMA NO SE PUEDE, Y HAY QUE DECIR QUE EL PLAZO SIGUE CORRIENDO
   * ------------------------------------------------------------------ */
  it('sin e.firma avisa que hay que ir al portal, y que el plazo corre', async () => {
    cred.mockResolvedValue(null);

    await expect(responderCancelacion('c1', UUID, 'Rechazo'))
      .rejects.toThrow(/e\.firma/i);
    try {
      await responderCancelacion('c1', UUID, 'Rechazo');
    } catch (e: any) {
      expect(e.message).toMatch(/buz[oó]n tributario|portal/i);
      expect(e.message).toMatch(/72 horas|plazo/i);
    }
    expect(post).not.toHaveBeenCalled();
  });

  it('manda la e.firma, no el CSD, en el cuerpo', async () => {
    await responderCancelacion('c1', UUID, 'Rechazo');
    /* El cuerpo es un FormData con los tres campos que pide el contrato. */
    const cuerpo = post.mock.calls[0][1];
    expect(cuerpo).toBeInstanceOf(FormData);
    expect(cuerpo.get('Contrasena')).toBe('p');
    expect(cuerpo.get('Certificado')).toBeTruthy();
    expect(cuerpo.get('llavePrivada')).toBeTruthy();
  });
});
