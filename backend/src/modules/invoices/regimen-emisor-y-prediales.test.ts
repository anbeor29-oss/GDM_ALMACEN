/**
 * Régimen del emisor por factura + lista de cuentas prediales de la empresa.
 *
 * Caso: persona física con actividad empresarial (612) y arrendamiento (606).
 * La renta se factura con 606; lo demás, con el principal.
 */
jest.mock('../../config/database', () => ({ query: jest.fn(), transaction: jest.fn(), transactionQuery: jest.fn() }));

import { query } from '../../config/database';
import { resolverRegimenEmisor } from './invoices.service';
import { guardar } from './cuentas-prediales.service';
import { normalizarRegimenesAdicionales } from '../companies/companies.service';

const q = query as unknown as jest.Mock;
const EMPRESA = { fiscal_regime: '612', regimenes_adicionales: ['606'] };

describe('resolverRegimenEmisor', () => {
  it('vacío o el principal → null (la factura usa el principal, como siempre)', () => {
    expect(resolverRegimenEmisor(EMPRESA, '')).toBeNull();
    expect(resolverRegimenEmisor(EMPRESA, undefined)).toBeNull();
    expect(resolverRegimenEmisor(EMPRESA, '612')).toBeNull();
  });
  it('un régimen adicional de la empresa se respeta', () => {
    expect(resolverRegimenEmisor(EMPRESA, '606')).toBe('606');
  });
  it('un régimen que la empresa no tiene se rechaza', () => {
    expect(() => resolverRegimenEmisor(EMPRESA, '626')).toThrow(/no está entre los de la empresa/);
    expect(() => resolverRegimenEmisor({ fiscal_regime: '612' }, '606')).toThrow();
  });
});

describe('normalizarRegimenesAdicionales', () => {
  it('tres dígitos, sin repetir, sin el principal y ordenados', () => {
    expect(normalizarRegimenesAdicionales(['606', '606', ' 625 ', '612', 'x', '60', null], '612')).toEqual(['606', '625']);
    expect(normalizarRegimenesAdicionales(undefined, '612')).toEqual([]);
  });
});

describe('cuentas prediales: guardar', () => {
  beforeEach(() => q.mockReset().mockResolvedValue({ rows: [{ id: 'x', numero: '010120345', descripcion: 'LOCAL 3' }] }));

  it('quita guiones y espacios, pasa la descripción a mayúsculas y hace upsert por empresa', async () => {
    await guardar('E1', { numero: '01-012-034 5', descripcion: ' local 3 ' });
    const [sql, params] = q.mock.calls[0];
    expect(params).toEqual(['E1', '010120345', 'LOCAL 3']);
    expect(sql).toMatch(/ON CONFLICT \(company_id, numero\)/);
  });
  it('sin número o con signos no válidos, no guarda', async () => {
    await expect(guardar('E1', { numero: '  ' })).rejects.toThrow(/número de cuenta predial/);
    await expect(guardar('E1', { numero: '01/02' })).rejects.toThrow(/sólo admite letras y números/);
    expect(q).not.toHaveBeenCalled();
  });
});
