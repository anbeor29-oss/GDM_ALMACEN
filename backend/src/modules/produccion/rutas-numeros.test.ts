/**
 * Lo que llega en la direccion, o suelto en el cuerpo, tambien se revisa.
 *
 * `captura.test.ts` vigila que los servicios no conviertan numeros por su cuenta,
 * pero exenta el año y el mes porque «la ruta los acota». Aqui se comprueba que de
 * verdad los acote. Se llama a la ruta real, sin servidor: el ultimo de sus pasos
 * es el que contesta.
 */
const query = jest.fn();
jest.mock('../../config/database', () => ({
  query: (...a: any[]) => query(...a), transaction: jest.fn(), transactionQuery: jest.fn(),
}));
jest.mock('../../middleware/authentication', () => ({
  authenticateToken: jest.fn(),
  requireCapability: () => jest.fn(),
}));

import recursos from './recursos.routes';
import unidades from './unidades.routes';

async function pide(router: any, metodo: string, ruta: string, req: any) {
  const capa = router.stack.find((l: any) => l.route?.path === ruta && l.route.methods[metodo]);
  if (!capa) throw new Error(`No existe ${metodo} ${ruta}`);
  const r: any = { status: 200 };
  const res: any = {
    status: (n: number) => { r.status = n; return res; },
    json: (x: any) => { r.cuerpo = x; return res; },
  };
  await capa.route.stack.at(-1).handle(
    { user: { companyId: 'empresa', userId: 'yo' }, query: {}, params: {}, body: {}, ...req },
    res, (e: any) => { r.status = e.statusCode; r.mensaje = e.message; });
  return r;
}

beforeEach(() => { query.mockReset(); query.mockResolvedValue({ rows: [] }); });

describe('EL AÑO DE LAS FACTURAS DE ENERGIA', () => {
  const consumos = (q: any) => pide(recursos, 'get', '/energia/consumos', { query: q });

  it.each(['abc', '1e9', '20.5', '26', '-2026'])('?anio=%s se rechaza sin llegar a la base', async (anio) => {
    expect(await consumos({ anio })).toMatchObject({ status: 400, mensaje: 'Hace falta el año.' });
    expect(query).not.toHaveBeenCalled();
  });

  it('uno bueno llega como numero', async () => {
    expect((await consumos({ anio: '2026' })).status).toBe(200);
    expect(query.mock.calls[0][1]).toContain(2026);
  });

  it('y sin año vienen todas', async () => {
    expect((await consumos({})).status).toBe(200);
    expect(query).toHaveBeenCalled();
  });
});

describe('LOS DECIMALES DE UNA CONVERSION', () => {
  const convierte = (decimales: any) => pide(unidades, 'post', '/producto/:id/convertir', {
    params: { id: 'p' }, body: { cantidad: '1', desde: 'KGM', hasta: 'GRM', decimales } });

  it.each([-1, 2.5, 99, 'abc'])('%s se rechaza: antes contestaba un error interno', async (d) => {
    expect(await convierte(d)).toMatchObject({ status: 400, mensaje: 'Los decimales van de 0 a 12.' });
    expect(query).not.toHaveBeenCalled();
  });

  it.each([undefined, 0, 12, '4'])('%s vale', async (d) => {
    await convierte(d);
    expect(query).toHaveBeenCalled();
  });
});
