/**
 * timbrarXml es el camino de la nómina: XML sin sellar, por la ruta en que el PAC lo sella.
 */
jest.mock('../../config/database', () => ({ query: jest.fn(), transaction: jest.fn(), transactionQuery: jest.fn() }));
jest.mock('../onboarding/onboarding.service', () => ({ assertPuedeTimbrar: jest.fn() }));
jest.mock('./csd-loader', () => ({ obtenerCsdConAviso: jest.fn() }));
/* pac.service los importa para las facturas; aquí no se usan. */
jest.mock('../invoices/invoices.service', () => ({}));
jest.mock('../cfdi/cfdi.service', () => ({}));
jest.mock('../cfdi/build-cfdi-json.service', () => ({}));
jest.mock('../billing/billing.service', () => ({}));
jest.mock('../inventory/inventory.service', () => ({}));

const EMPRESA = '11111111-1111-4111-8111-111111111111';
const BIEN = { success: true, uuid: 'U-1', errors: [] };
const SIN_CSD = { success: false, errors: [
  'No fue posible obtener el Certificado para el Rfc: EKU9003173C9. Es probable que no se haya cargado correctamente y/o este vencido.'] };
const CSD = { b64Cer: 'cer', b64Key: 'key', password: 'clave' };
const xmlDe = (rfc: string) => `<cfdi:Comprobante Version="4.0"><cfdi:Emisor Rfc="${rfc}" Nombre="X"/>` +
  '<cfdi:Receptor Rfc="CACX7605101P8"/></cfdi:Comprobante>';
const DE_PRUEBA = xmlDe('EKU9003173C9');

/** El servicio elige el PAC al cargarse, así que cada caso lo carga con el suyo. */
function cargar(pac: 'SW_SAPIEN' | 'MOCK', ambiente = 'PRUEBAS') {
  jest.resetModules();
  process.env.PAC_PROVIDER = pac;
  process.env.SW_SAPIEN_TOKEN = 'token-postizo';
  require('../../config/database').query.mockResolvedValue({ rows: [{ timbrado_ambiente: ambiente }], rowCount: 1 });
  const csd = require('./csd-loader').obtenerCsdConAviso as jest.Mock;
  csd.mockResolvedValue({ csd: CSD, motivo: 'CSD leído de la base de datos', desdeDisco: false });
  const SW = require('./providers/sw-sapien.provider').SWSapienProvider.prototype;
  const Mock = require('./providers/mock.provider').MockPACProvider.prototype;
  return {
    pac: require('./pac.service') as typeof import('./pac.service'),
    csd,
    puede: require('../onboarding/onboarding.service').assertPuedeTimbrar as jest.Mock,
    sella: jest.spyOn(SW, 'stampUnsealed').mockResolvedValue(BIEN) as jest.Mock,
    pideSellado: jest.spyOn(SW, 'stamp').mockResolvedValue(BIEN) as jest.Mock,
    json: jest.spyOn(SW, 'stampFromJson').mockResolvedValue(BIEN) as jest.Mock,
    registrar: jest.spyOn(SW, 'registrarCsd').mockResolvedValue({ ok: true }) as jest.Mock,
    simula: jest.spyOn(Mock, 'stamp').mockResolvedValue(BIEN) as jest.Mock,
  };
}
afterEach(() => { jest.restoreAllMocks(); delete process.env.PAC_PROVIDER; });

describe('timbrarXml', () => {
  test('va por la ruta que sella, no por la que pide el XML sellado', async () => {
    const t = cargar('SW_SAPIEN');
    expect(await t.pac.timbrarXml(EMPRESA, DE_PRUEBA)).toBe(BIEN);
    expect(t.sella).toHaveBeenCalledTimes(1);
    expect(t.sella).toHaveBeenCalledWith(DE_PRUEBA, expect.objectContaining({ env: 'sandbox' }));
    expect(t.pideSellado).not.toHaveBeenCalled();
    expect(t.json).not.toHaveBeenCalled();
  });

  test('en PRUEBAS una empresa real no sale: ni su recibo ni su certificado', async () => {
    const t = cargar('SW_SAPIEN');
    t.sella.mockResolvedValue(SIN_CSD);
    await expect(t.pac.timbrarXml(EMPRESA, xmlDe('P&amp;G010101AA1'))).rejects.toThrow(/EKU9003173C9.*emite con P&G010101AA1/);
    expect(t.sella).not.toHaveBeenCalled();
    expect(t.registrar).not.toHaveBeenCalled();
  });

  test('en PRODUCCIÓN sale con su RFC', async () => {
    const t = cargar('SW_SAPIEN', 'PRODUCCION');
    await t.pac.timbrarXml(EMPRESA, xmlDe('AAA010101AAA'));
    expect(t.sella).toHaveBeenCalledWith(xmlDe('AAA010101AAA'), expect.objectContaining({ env: 'production' }));
  });

  test('en modo prueba de 72 horas no se manda nada', async () => {
    const t = cargar('SW_SAPIEN');
    t.puede.mockRejectedValue(new Error('En modo prueba no se puede timbrar.'));
    await expect(t.pac.timbrarXml(EMPRESA, DE_PRUEBA)).rejects.toThrow(/modo prueba/);
    expect(t.puede).toHaveBeenCalledWith(EMPRESA);
    expect(t.sella).not.toHaveBeenCalled();
  });

  test('en simulación no hay bóveda que selle: se simula desde el XML', async () => {
    const t = cargar('MOCK');
    await t.pac.timbrarXml(EMPRESA, xmlDe('AAA010101AAA'));
    expect(t.simula).toHaveBeenCalledWith(xmlDe('AAA010101AAA'), expect.anything());
    expect(t.sella).not.toHaveBeenCalled();
  });
});

describe('si el PAC no tiene el certificado', () => {
  test('se sube el que NEXO guarda y se reintenta una sola vez, con el mismo XML', async () => {
    const t = cargar('SW_SAPIEN');
    t.sella.mockResolvedValueOnce(SIN_CSD).mockResolvedValueOnce(BIEN);
    expect(await t.pac.timbrarXml(EMPRESA, DE_PRUEBA)).toBe(BIEN);
    expect(t.registrar).toHaveBeenCalledWith(CSD, expect.objectContaining({ env: 'sandbox' }));
    expect(t.sella.mock.calls.map((c) => c[0])).toEqual([DE_PRUEBA, DE_PRUEBA]);
  });

  test('si aun así falla, no se queda intentando', async () => {
    const t = cargar('SW_SAPIEN');
    t.sella.mockResolvedValue(SIN_CSD);
    expect((await t.pac.timbrarXml(EMPRESA, DE_PRUEBA)).success).toBe(false);
    expect(t.sella).toHaveBeenCalledTimes(2);
  });

  test('si NEXO tampoco lo tiene, lo dice y no reintenta', async () => {
    const t = cargar('SW_SAPIEN');
    t.sella.mockResolvedValue(SIN_CSD);
    t.csd.mockResolvedValue({ csd: null, motivo: 'la empresa no tiene CSD cargado', desdeDisco: false });
    const r = await t.pac.timbrarXml(EMPRESA, DE_PRUEBA);
    expect(r.success).toBe(false);
    expect(r.errors.join(' ')).toMatch(/la empresa no tiene CSD cargado/);
    expect(t.sella).toHaveBeenCalledTimes(1);
  });

  test('cualquier otro rechazo se devuelve tal cual, sin subir nada', async () => {
    const t = cargar('SW_SAPIEN');
    const rechazo = { success: false, errors: ['NOM42 - Falta el registro patronal.'] };
    t.sella.mockResolvedValue(rechazo);
    expect(await t.pac.timbrarXml(EMPRESA, DE_PRUEBA)).toBe(rechazo);
    expect(t.registrar).not.toHaveBeenCalled();
    expect(t.sella).toHaveBeenCalledTimes(1);
  });

  test('los pagos y notas de crédito, por JSON, siguen igual', async () => {
    const t = cargar('SW_SAPIEN');
    const pago = { TipoDeComprobante: 'P', Emisor: { Rfc: 'EKU9003173C9' } };
    t.json.mockResolvedValueOnce(SIN_CSD).mockResolvedValueOnce(BIEN);
    expect((await t.pac.timbrarJson(EMPRESA, pago, '<x/>')).success).toBe(true);
    expect(t.registrar).toHaveBeenCalledTimes(1);
    expect(t.json.mock.calls.map((c) => c[0])).toEqual([pago, pago]);
    expect(t.sella).not.toHaveBeenCalled();
  });
});
