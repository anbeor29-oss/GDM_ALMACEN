/**
 * FASE 7 — los asientos de produccion, sin base.
 */
import fs from 'fs';
import path from 'path';
import {
  centavos, pesos, asientoDeCierre, asientoCostoVentas, asientoSaldarPuente, exigirCuadre,
  rolesQueFaltan, totales, ROLES, FotoCosto, Renglon, Rol,
} from './contabilidad';

const foto = (x: Partial<FotoCosto> = {}): FotoCosto => ({
  material: '1200.00', mano_obra: '450.50', maquina: '300.00', energia: '49.50', costo_real: '2000.00',
  valor_subproductos: '100.00', valor_entregado_previo: '1500.00', costo_ultima_entrega: '350.00',
  variacion: '0.00', costo_merma_anormal: '50.00', ...x,
});
const saldo = (rs: Renglon[], rol: Rol) => rs.filter((r) => r.rol === rol)
  .reduce((s, r) => s + r.cargo - r.abono, BigInt(0));

describe('CENTAVOS', () => {
  it('lee pesos con 0, 1 o 2 decimales y negativos', () => {
    expect(centavos('12')).toBe(BigInt(1200));
    expect(centavos('12.5')).toBe(BigInt(1250));
    expect(centavos('-0.07')).toBe(BigInt(-7));
    expect(pesos(BigInt(-7))).toBe('-0.07');
    expect(pesos(BigInt(123456))).toBe('1234.56');
  });
  it('TRES decimales es un error, no se redondea a escondidas', () => {
    expect(() => centavos('1.005')).toThrow(/dos decimales/);
    expect(() => centavos('1,000.00')).toThrow();
  });
});

describe('LA POLIZA DEL CIERRE', () => {
  const rs = asientoDeCierre(foto(), 'OP-7');

  it('cuadra al centavo', () => {
    const t = totales(rs);
    expect(t.cargos).toBe(t.abonos);
    expect(pesos(t.cargos)).toBe('4000.00');
  });

  it('PRODUCCION EN PROCESO queda en cero: se carga y se descarga completa', () => {
    expect(saldo(rs, 'PROD_PEP')).toBe(BigInt(0));
  });

  it('el material sale de materias primas; mano de obra e indirectos, de sus puentes', () => {
    expect(saldo(rs, 'PROD_MP')).toBe(centavos('-1200.00'));
    expect(saldo(rs, 'PROD_MO_APL')).toBe(centavos('-450.50'));
    expect(saldo(rs, 'PROD_IND_APL')).toBe(centavos('-349.50'));
  });

  it('a terminados entra lo que entro al almacen: subproductos + parciales + ultima', () => {
    expect(saldo(rs, 'PROD_TERM')).toBe(centavos('1950.00'));
    expect(saldo(rs, 'PROD_MERMA')).toBe(centavos('50.00'));
  });

  it('sin variacion no hay renglon de variacion', () => {
    expect(rs.some((r) => r.rol === 'PROD_VARIACION')).toBe(false);
  });

  it('variacion positiva (faltaron) es cargo; negativa (sobraron) es abono', () => {
    const falt = asientoDeCierre(foto({ costo_ultima_entrega: '0.00', variacion: '350.00' }), 'OP-8');
    expect(saldo(falt, 'PROD_VARIACION')).toBe(centavos('350.00'));
    exigirCuadre(falt);
    const sob = asientoDeCierre(foto({ costo_real: '1500.00', material: '700.00', costo_ultima_entrega: '0.00',
      variacion: '-150.00' }), 'OP-9');
    expect(saldo(sob, 'PROD_VARIACION')).toBe(centavos('150.00') * BigInt(-1));
    exigirCuadre(sob);
  });

  it('una orden sin costo no tiene renglones', () => {
    const z = asientoDeCierre(foto({ material: '0', mano_obra: '0', maquina: '0', energia: '0', costo_real: '0',
      valor_subproductos: '0', valor_entregado_previo: '0', costo_ultima_entrega: '0', costo_merma_anormal: '0' }), 'OP-0');
    expect(z).toEqual([]);
  });

  it('UNA FOTO QUE NO CUADRA NO SE CONTABILIZA (componentes ≠ costo real)', () => {
    expect(() => asientoDeCierre(foto({ material: '1200.01' }), 'OP-X')).toThrow(/no cuadra.*material/);
  });

  it('UNA FOTO QUE NO CUADRA NO SE CONTABILIZA (destinos ≠ costo real)', () => {
    expect(() => asientoDeCierre(foto({ costo_merma_anormal: '49.99' }), 'OP-X')).toThrow(/no cuadra.*almacén/);
  });

  it('cada renglon lleva el folio de la orden', () => {
    expect(rs.every((r) => r.concepto.startsWith('OP-7 · '))).toBe(true);
  });
});

describe('EL COSTO DE VENTAS DE LO FABRICADO', () => {
  it('cargo costo de ventas, abono terminados', () => {
    const rs = asientoCostoVentas('812.40', 'noviembre 2026');
    expect(saldo(rs, 'PROD_COSTO_VENTA')).toBe(centavos('812.40'));
    expect(saldo(rs, 'PROD_TERM')).toBe(centavos('-812.40'));
  });
  it('si regreso mas de lo vendido, al reves', () => {
    const rs = asientoCostoVentas('-20.00', 'noviembre 2026');
    expect(saldo(rs, 'PROD_TERM')).toBe(centavos('20.00'));
    exigirCuadre(rs);
  });
  it('cero no hace poliza', () => expect(asientoCostoVentas('0.00', 'x')).toEqual([]));

  it('las salidas que no son venta van a ajustes y las entradas por ajuste las restan', () => {
    const rs = asientoCostoVentas('812.40', 'noviembre 2026', { salidas: '50.25', entradas: '10.00' });
    const de = (rol: string) => rs.find((x) => x.rol === rol)!;
    expect(pesos(de('PROD_COSTO_VENTA').cargo)).toBe('812.40');
    expect(pesos(de('PROD_AJUSTE_TERM').cargo)).toBe('40.25');
    expect(pesos(de('PROD_TERM').abono)).toBe('852.65');
    expect(() => exigirCuadre(rs)).not.toThrow();
  });

  it('si entro mas por ajuste de lo que salio, ajustes se abona y terminados se carga', () => {
    const rs = asientoCostoVentas('0', 'x', { salidas: '0', entradas: '30.00' });
    expect(rs.map((x) => [x.rol, pesos(x.cargo), pesos(x.abono)])).toEqual([
      ['PROD_AJUSTE_TERM', '0.00', '30.00'], ['PROD_TERM', '30.00', '0.00']]);
  });
});

describe('SALDAR UN PUENTE (criterio 7)', () => {
  it('lo aplicado en el mes + la poliza de saldar = cero', () => {
    const cierre = asientoDeCierre(foto(), 'OP-7');
    const saldar = asientoSaldarPuente('MO', '450.50', 'noviembre 2026');
    expect(saldo([...cierre, ...saldar], 'PROD_MO_APL')).toBe(BigInt(0));
    expect(saldo(saldar, 'PROD_MO_GASTO')).toBe(centavos('-450.50'));
  });
  it('un puente deudor se salda al reves', () => {
    const rs = asientoSaldarPuente('IND', '-12.00', 'x');
    expect(saldo(rs, 'PROD_IND_APL')).toBe(centavos('-12.00'));
    expect(saldo(rs, 'PROD_IND_GASTO')).toBe(centavos('12.00'));
  });
  it('en cero no hay nada que saldar', () => expect(asientoSaldarPuente('MO', '0', 'x')).toEqual([]));
});

describe('LAS CUENTAS', () => {
  it('dice que papel falta, sin repetirlo', () => {
    const rs = asientoDeCierre(foto(), 'OP-7');
    expect(rolesQueFaltan(rs, { PROD_PEP: 1, PROD_MP: 1, PROD_TERM: 1 }).sort())
      .toEqual(['PROD_IND_APL', 'PROD_MERMA', 'PROD_MO_APL']);
  });
  it('los once papeles caben en accounting_cuentas_fijas.agrupador (VARCHAR 40)', () => {
    expect(ROLES).toHaveLength(11);
    expect(ROLES.every((r) => r.rol.length <= 40 && r.rol.startsWith('PROD_'))).toBe(true);
  });
  it('NINGUN NUMERO DE CUENTA NI AGRUPADOR SAT ESTA ESCRITO EN EL CODIGO', () => {
    for (const f of ['contabilidad.ts', 'contabilidad.service.ts', 'contabilidad.routes.ts']) {
      const src = fs.readFileSync(path.join(__dirname, f), 'utf8');
      // 115.01, 501, 1-10-25… : nada que parezca un codigo de cuenta entre comillas.
      expect(src.match(/'(\d{3}(\.\d{2})?|\d+-\d+-\d+[\d-]*)'/g)).toBeNull();
    }
  });
});
