/**
 * Un cobro que ya ocurrió no puede desaparecer de la lista.
 *
 * El cargo mensual guarda su COPIA de lo cobrado, y esa copia la escribían sólo
 * los botones de la pantalla de súper admin. Cuando el cobro se capturaba en
 * Tesorería —o el complemento se timbraba desde Facturas, que es lo natural
 * cuando ya se está ahí— el renglón seguía diciendo «Sin cobrar» una factura
 * pagada y amparada ante el SAT. Y lo que sigue a «sin cobrar» es cobrar otra
 * vez a quien ya pagó.
 *
 * De ahí la regla que fijan estas pruebas: entre la copia y los pagos, se
 * queda el MAYOR. Cada fuente sabe algo que la otra no, y ninguna de las dos
 * miente por exceso.
 */
import { cobroDelCargo, cargoPagado } from './facturacion-usuarios.service';

/* Un renglón como el que arma la consulta: `cobrado_mxn` y `pago_fecha` son la
 * copia del cargo; `pagos_monto` y `pagos_fecha`, lo leído de los pagos. */
const renglon = (x: Partial<Record<string, any>> = {}) => ({
  cargo_status: 'FACTURADO', cobrado_mxn: 0, pagos_monto: 0,
  pago_fecha: null, pagos_fecha: null, factura_total: 4292, ...x,
});

describe('cobroDelCargo', () => {
  it('ve el cobro capturado FUERA de la pantalla de súper admin', () => {
    // El caso real: factura F-000001 de 4,292, pagada y con complemento
    // timbrado desde Facturas. La copia del cargo nunca se enteró.
    const e = renglon({ cobrado_mxn: 0, pagos_monto: 4292, pagos_fecha: '2026-12-01' });
    expect(cobroDelCargo(e)).toEqual({ cobrado: 4292, fecha: '2026-12-01' });
    expect(cargoPagado(e)).toBe(true);
  });

  it('conserva el cobro marcado a mano aunque no haya pago registrado', () => {
    // Al revés: alguien marcó «ya pagó» sin registrar el pago. Ese dato es el
    // único que existe; preferir los pagos lo borraría.
    const e = renglon({ cobrado_mxn: 4292, pago_fecha: '2026-11-30', pagos_monto: 0 });
    expect(cobroDelCargo(e)).toEqual({ cobrado: 4292, fecha: '2026-11-30' });
    expect(cargoPagado(e)).toBe(true);
  });

  it('con las dos fuentes, se queda con la mayor', () => {
    expect(cobroDelCargo(renglon({ cobrado_mxn: 1000, pagos_monto: 4292 })).cobrado).toBe(4292);
    expect(cobroDelCargo(renglon({ cobrado_mxn: 4292, pagos_monto: 1000 })).cobrado).toBe(4292);
  });

  it('un abono parcial NO da por pagado el cargo', () => {
    const e = renglon({ pagos_monto: 1000 });
    expect(cobroDelCargo(e).cobrado).toBe(1000);
    expect(cargoPagado(e)).toBe(false);
  });

  it('tolera un centavo de redondeo del CFDI', () => {
    expect(cargoPagado(renglon({ pagos_monto: 4291.99 }))).toBe(true);
    expect(cargoPagado(renglon({ pagos_monto: 4291.50 }))).toBe(false);
  });

  it('sin cobro por ningún lado, no inventa ninguno', () => {
    expect(cobroDelCargo(renglon())).toEqual({ cobrado: 0, fecha: null });
    expect(cargoPagado(renglon())).toBe(false);
  });

  it('sin factura no hay total contra qué comparar: manda el cargo', () => {
    // Un cargo sin CFDI emitido. Sólo su propio estatus puede decir si se cobró.
    expect(cargoPagado(renglon({ factura_total: null, pagos_monto: 0 }))).toBe(false);
    expect(cargoPagado(renglon({ factura_total: null, cargo_status: 'PAGADO' }))).toBe(true);
  });

  it('el cargo ya marcado PAGADO se respeta', () => {
    expect(cargoPagado(renglon({ cargo_status: 'PAGADO', pagos_monto: 0, cobrado_mxn: 0 }))).toBe(true);
  });
});
