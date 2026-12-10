/**
 * Las DECISIONES del adaptador del INFONAVIT.
 *
 * No se prueba la red —eso necesita la API key de SatGo y el portal del
 * Instituto—, se prueba lo que el adaptador decide con lo que le llega, que es
 * donde se hace daño de verdad:
 *
 *   · que diga CUÁL credencial falta, por su nombre, en vez de «faltan datos»;
 *   · que el bloqueo anti-robot del portal NO se reporte como error del
 *     usuario (sería mandarlo a cambiar una contraseña que está bien);
 *   · que un error del portal JAMÁS se convierta en un sentido fiscal;
 *   · que si el papel es de otro RFC, se avise en vez de guardarlo callado.
 */
import { InfonavitProvider } from './infonavit.provider';
import type { ComplianceRequest, CredContext } from '../types';

jest.mock('../../satgo/satgo.service', () => ({ constanciaInfonavit: jest.fn() }));
jest.mock('../../sat-descarga/descarga.service', () => ({ credencialUsable: jest.fn() }));
jest.mock('../texto-pdf', () => ({ textoDePdf: jest.fn() }));
jest.mock('../../../config/database', () => ({ query: jest.fn().mockResolvedValue({ rows: [] }) }));

const satgo = require('../../satgo/satgo.service');
const descarga = require('../../sat-descarga/descarga.service');
const txt = require('../texto-pdf');

const PDF_FALSO = Buffer.from('%PDF-1.4 lo que sea');

const CONSTANCIA = `
Ciudad de México, a 28 de Noviembre de 2026
Folio: 0001234567/2026
RFC: AAA010101AAA
…se detectó que Sí se encuentra al corriente … por lo que la constancia que se emite es sin adeudo.
…ese solicitante cuenta con 3 trabajador(es) activo(s) ante el Infonavit al 4to. Bimestre de 2026.
`;

const req = (rfc = 'AAA010101AAA'): ComplianceRequest =>
  ({ companyId: 'c-1', tipo: 'INFONAVIT', rfc, disparo: 'MANUAL' });

const cred = (p: Partial<CredContext> = {}): CredContext => ({
  metodo: 'API',
  usuario: 'patron@empresa.mx',
  credencial: 'clave-del-portal',
  extra: { registroPatronal: 'B9988776655' },
  ...p,
});

beforeEach(() => {
  jest.clearAllMocks();
  descarga.credencialUsable.mockResolvedValue({ cer: Buffer.from('c'), key: Buffer.from('k'), password: 'x' });
  satgo.constanciaInfonavit.mockResolvedValue({ pdf: PDF_FALSO, requestId: 'rq-1' });
  txt.textoDePdf.mockResolvedValue(CONSTANCIA);
});

describe('cuando falta algo, dice QUÉ falta', () => {
  it('sin registro patronal', async () => {
    const r = await new InfonavitProvider().ejecutar(req(), cred({ extra: {} }));
    expect(r.estado).toBe('REQUIRES_USER_ACTION');
    expect(r.mensaje).toContain('registro patronal');
    expect(satgo.constanciaInfonavit).not.toHaveBeenCalled();
  });

  it('sin correo del portal', async () => {
    const r = await new InfonavitProvider().ejecutar(req(), cred({ usuario: '' }));
    expect(r.mensaje).toContain('correo del portal');
  });

  it('sin contraseña del portal', async () => {
    const r = await new InfonavitProvider().ejecutar(req(), cred({ credencial: '' }));
    expect(r.mensaje).toContain('contraseña del portal');
  });

  it('sin e.firma lo dice, y manda a donde se carga', async () => {
    descarga.credencialUsable.mockResolvedValue(null);
    const r = await new InfonavitProvider().ejecutar(req(), cred());
    expect(r.estado).toBe('REQUIRES_USER_ACTION');
    expect(r.mensaje).toContain('e.firma');
  });
});

describe('las dos contraseñas llegan a su campo', () => {
  it('la del portal y la de la llave NO se cruzan', async () => {
    await new InfonavitProvider().ejecutar(req(), cred({ credencial: 'LA-DEL-PORTAL' }));
    const arg = satgo.constanciaInfonavit.mock.calls[0][0];
    expect(arg.passwordPortal).toBe('LA-DEL-PORTAL');
    expect(arg.efirma.password).toBe('x');          // la de la e.firma, intacta
    expect(arg.registroPatronal).toBe('B9988776655');
    expect(arg.correo).toBe('patron@empresa.mx');
  });
});

describe('los fallos no se vuelven una opinión fiscal', () => {
  it('el anti-robot del portal es BLOCKED, no ERROR, y lo dice sin culpar al usuario', async () => {
    satgo.constanciaInfonavit.mockRejectedValue(
      new Error('No se pudo obtener en línea: No se pudo iniciar sesion en el portal del Infonavit'));
    const r = await new InfonavitProvider().ejecutar(req(), cred());
    expect(r.estado).toBe('BLOCKED');
    expect(r.sentido).toBeUndefined();
    expect(r.mensaje).toMatch(/credenciales están bien/i);
  });

  it('una credencial mala SÍ es ERROR, con el mensaje del portal', async () => {
    satgo.constanciaInfonavit.mockRejectedValue(
      new Error('No se pudo obtener en línea: La contraseña del portal es incorrecta'));
    const r = await new InfonavitProvider().ejecutar(req(), cred());
    expect(r.estado).toBe('ERROR');
    expect(r.sentido).toBeUndefined();
    expect(r.mensaje).toContain('contraseña del portal es incorrecta');
  });

  it('si no contesta a tiempo es TIMEOUT', async () => {
    satgo.constanciaInfonavit.mockRejectedValue(new Error('timeout of 150000ms exceeded'));
    const r = await new InfonavitProvider().ejecutar(req(), cred());
    expect(r.estado).toBe('TIMEOUT');
  });
});

describe('cuando sí baja', () => {
  it('lee el sentido, el folio y la fecha del propio documento', async () => {
    const r = await new InfonavitProvider().ejecutar(req(), cred());
    expect(r.estado).toBe('SUCCESS');
    expect(r.sentido).toBe('SIN_ADEUDOS');
    expect(r.folio).toBe('0001234567/2026');
    expect(r.fechaOpinion).toBe('2026-11-28');       // la del papel, no la de hoy
    expect(r.observaciones).toContain('3 trabajadores activos');
    expect(r.pdfBase64).toMatch(/^data:application\/pdf;base64,/);
  });

  it('si el PDF no se deja leer, guarda el documento y NO inventa el sentido', async () => {
    txt.textoDePdf.mockRejectedValue(new Error('pdf ilegible'));
    const r = await new InfonavitProvider().ejecutar(req(), cred());
    expect(r.estado).toBe('SUCCESS');
    expect(r.sentido).toBe('OTRO');
    expect(r.pdfBase64).toBeTruthy();
  });

  it('una constancia de OTRO RFC se avisa, no se guarda callada', async () => {
    const r = await new InfonavitProvider().ejecutar(req('ZZZ990909ZZ9'), cred());
    expect(r.estado).toBe('SUCCESS');
    expect(r.mensaje).toContain('no es el de la empresa');
    expect(r.observaciones).toContain('AAA010101AAA');
  });

  it('reutiliza la sesión del portal de la vez pasada', async () => {
    await new InfonavitProvider().ejecutar(req(), cred({ extra: { registroPatronal: 'B1', requestId: 'rq-previo' } }));
    expect(satgo.constanciaInfonavit.mock.calls[0][0].requestId).toBe('rq-previo');
  });
});
