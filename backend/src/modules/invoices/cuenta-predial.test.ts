/**
 * Cuenta predial: lo que el SAT admite es [0-9a-zA-Z]{1,150} (cfdv40.xsd).
 * Guiones, puntos y espacios de la boleta se quitan; lo demás se rechaza.
 */
jest.mock('../../config/database', () => ({ query: jest.fn(), transaction: jest.fn(), transactionQuery: jest.fn() }));

import { normalizarCuentaPredial } from './invoices.service';

describe('normalizarCuentaPredial', () => {
  it('vacío o nada → null (el nodo es opcional)', () => {
    expect(normalizarCuentaPredial('')).toBeNull();
    expect(normalizarCuentaPredial('   ')).toBeNull();
    expect(normalizarCuentaPredial(null)).toBeNull();
    expect(normalizarCuentaPredial(undefined)).toBeNull();
    expect(normalizarCuentaPredial(' - . ')).toBeNull();
  });

  it('quita guiones, puntos y espacios de la boleta y pasa a mayúsculas', () => {
    expect(normalizarCuentaPredial('01-012-034-5')).toBe('010120345');
    expect(normalizarCuentaPredial(' 12.345 678 ')).toBe('12345678');
    expect(normalizarCuentaPredial('ab12c')).toBe('AB12C');
  });

  it('rechaza lo que el SAT no admite, sin adivinar', () => {
    expect(() => normalizarCuentaPredial('0101/2034')).toThrow(/sólo admite letras y números/);
    expect(() => normalizarCuentaPredial('MÉRIDA01')).toThrow(/no es válida/);
    expect(() => normalizarCuentaPredial('#123')).toThrow();
  });

  it('acepta hasta 150 y rechaza 151', () => {
    expect(normalizarCuentaPredial('9'.repeat(150))).toHaveLength(150);
    expect(() => normalizarCuentaPredial('9'.repeat(151))).toThrow();
  });
});

import { TAX_PRESETS } from './invoices.service';
import { textoCuentaPredial } from '../cfdi/pdf-impuestos';

describe('renta de casa habitación (presets)', () => {
  it('PF 606 → PM: IVA exento (LIVA 20-II), sin retención de IVA, ISR 10 % (LISR 116)', () => {
    expect(TAX_PRESETS.arr_casa_pf_pm).toMatchObject({ rateIva: 0, retIva: 0, retIsr: 0.10, isExempt: true });
  });
  it('RESICO PF 626 → PM: IVA exento, sin retención de IVA, ISR 1.25 % (LISR 113-J)', () => {
    expect(TAX_PRESETS.resico_casa_pf_pm).toMatchObject({ rateIva: 0, retIva: 0, retIsr: 0.0125, isExempt: true });
  });
  it('los presets que ya existían no cambian', () => {
    expect(TAX_PRESETS.arr_pf_pm).toMatchObject({ rateIva: 0.16, retIva: 0.106667, retIsr: 0.10, isExempt: false });
    expect(TAX_PRESETS.resico_pf_pm).toMatchObject({ rateIva: 0.16, retIva: 0.106667, retIsr: 0.0125, isExempt: false });
  });
});

describe('textoCuentaPredial (PDF de la factura)', () => {
  it('con predial agrega un renglón; sin él, nada', () => {
    expect(textoCuentaPredial({ cuenta_predial: '010120345' })).toBe('\nCuenta predial: 010120345');
    expect(textoCuentaPredial({ cuenta_predial: null })).toBe('');
    expect(textoCuentaPredial({})).toBe('');
  });
});

describe('lo que el servidor tiene escrito', () => {
  it('los dos INSERT de invoice_items (alta y edición) guardan cuenta_predial', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const fs = require('fs');
    const src: string = fs.readFileSync(require.resolve('./invoices.service.ts'), 'utf8');
    expect(src.match(/discount_nivel, cuenta_predial\)/g) || []).toHaveLength(2);
    expect(src.match(/\$21, \$22, \$23, \$24\)/g) || []).toHaveLength(2);
  });
});
