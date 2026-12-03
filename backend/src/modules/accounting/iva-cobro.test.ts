/**
 * El sentido del IVA cuando se COBRA una venta.
 *
 * Es una línea de código y un renglón de la declaración. Al cobrar, el IVA se
 * MUDA de «trasladado no cobrado» (209) a «trasladado cobrado» (208), que es el
 * saldo que se entera al SAT:
 *
 *   Cargo   209.01   (cancela lo pendiente)
 *   Abono   208.01   (ya se debe)
 *
 * Invertirlo no desbalancea la póliza —sigue cuadrando— así que no lo caza
 * ningún candado: simplemente saca de 208 el IVA que sí se cobró y la
 * declaración sale corta. Por eso la dirección está fijada aquí con nombres,
 * y no sólo en un comentario.
 *
 * Los nombres son los del catálogo del SAT: 208 = trasladado COBRADO,
 * 209 = trasladado NO cobrado. Toda la confusión viene de llamarles «IVA por
 * pagar» y «IVA pagado», que suenan al revés de lo que son.
 */
import { lineasIvaCobro, reclasificacionIva } from './polizas.service';

const C209 = { id: 'cuenta-209' };
const C208 = { id: 'cuenta-208' };

describe('lineasIvaCobro', () => {
  it('CARGA el 209 (no cobrado) y ABONA el 208 (cobrado)', () => {
    const l = lineasIvaCobro(C209, C208, 592, 'UUID-1');
    expect(l).toEqual([
      { account_id: 'cuenta-209', cargo: 592, concepto: 'IVA trasladado no cobrado', uuid_cfdi: 'UUID-1' },
      { account_id: 'cuenta-208', abono: 592, concepto: 'IVA trasladado cobrado', uuid_cfdi: 'UUID-1' },
    ]);
  });

  it('NUNCA al revés: el 208 no se carga al cobrar', () => {
    // El defecto que esto evita: cargo a 208 y abono a 209 deja el IVA ya
    // cobrado marcado como pendiente.
    const l: any[] = lineasIvaCobro(C209, C208, 592);
    const del208 = l.find((x) => x.account_id === 'cuenta-208');
    const del209 = l.find((x) => x.account_id === 'cuenta-209');
    expect(del208.cargo).toBeUndefined();
    expect(del209.abono).toBeUndefined();
  });

  it('las dos líneas cuadran entre ellas', () => {
    const l: any[] = lineasIvaCobro(C209, C208, 1234.56);
    const cargos = l.reduce((a, x) => a + (x.cargo || 0), 0);
    const abonos = l.reduce((a, x) => a + (x.abono || 0), 0);
    expect(cargos).toBe(abonos);
    expect(cargos).toBe(1234.56);
  });

  it('sin IVA no inventa líneas', () => {
    // Una venta exenta o a tasa 0 % no tiene nada que reclasificar.
    expect(lineasIvaCobro(C209, C208, 0)).toEqual([]);
    expect(lineasIvaCobro(C209, C208, -5 as any)).toEqual([]);
  });
});

/**
 * CUÁNDO se reclasifica, que es la otra mitad del mismo asunto.
 *
 * El caso que lo destapó: la factura EWNZYE-I-14 (PUE) entró por un respaldo y el
 * sistema anterior le abonó el IVA a 209 —no a 208, que es donde lo habría puesto
 * NEXO por ser PUE—. El cobro miraba el MÉTODO DE PAGO, vio PUE, dio por hecho que
 * el IVA ya estaba en 208 y no tocó nada. Resultado: 1,780.66 clavados en 209 para
 * siempre, con la póliza cuadrada y la declaración corta.
 *
 * La regla deja de adivinar: LEE la póliza del devengo. El método de pago sólo
 * sobrevive para cuando no hay devengo que leer.
 */
describe('reclasificacionIva', () => {
  const CTA = 'cuenta-209-01';

  it('venta MIGRADA PUE con el IVA en 209: sí se reclasifica', () => {
    // El caso del usuario. Con el método de pago (PUE) la respuesta era «no».
    const r = reclasificacionIva(
      { hayPoliza: true, accountId: CTA, saldo: 1780.66 }, 1780.66, false);
    expect(r).toEqual({ monto: 1780.66, accountId: CTA });
  });

  it('venta PUE de NEXO, con el IVA ya en 208: NO se toca', () => {
    // Nada pendiente en 209: moverlo lo sacaría del saldo que se declara.
    expect(reclasificacionIva({ hayPoliza: true, accountId: null, saldo: 0 }, 1780.66, false))
      .toEqual({ monto: 0, accountId: null });
  });

  it('usa LA CUENTA que usó la venta, no la del agrupador', () => {
    // Un catálogo migrado puede tener varias cuentas de 209; cargar otra deja la
    // del devengo con saldo y la otra en negativo.
    const r = reclasificacionIva({ hayPoliza: true, accountId: 'otra-209', saldo: 500 }, 500, false);
    expect(r.accountId).toBe('otra-209');
  });

  it('nunca mueve MÁS de lo que quedó pendiente', () => {
    // Factura de 1,600 de IVA con sólo 600 pendientes (ya hubo un cobro parcial).
    expect(reclasificacionIva({ hayPoliza: true, accountId: CTA, saldo: 600 }, 1600, false).monto)
      .toBe(600);
    // Y al revés: el IVA del CFDI manda si es menor que el saldo de la cuenta.
    expect(reclasificacionIva({ hayPoliza: true, accountId: CTA, saldo: 5000 }, 320, false).monto)
      .toBe(320);
  });

  it('si ya se reclasificó, no lo repite', () => {
    // El saldo se lee NETO (abonos − cargos) incluyendo el propio cobro: 0 → nada.
    expect(reclasificacionIva({ hayPoliza: true, accountId: CTA, saldo: 0 }, 1780.66, false).monto).toBe(0);
    // Y un 209 en negativo (ya se movió de más) tampoco se empeora.
    expect(reclasificacionIva({ hayPoliza: true, accountId: CTA, saldo: -50 }, 1780.66, false).monto).toBe(0);
  });

  it('sin póliza del devengo, queda el pronóstico de quien llama', () => {
    // Ventas: sólo PPD. Compras: siempre (su devengo siempre nace en 119).
    expect(reclasificacionIva({ hayPoliza: false, accountId: null, saldo: 0 }, 1780.66, true))
      .toEqual({ monto: 1780.66, accountId: null });
    expect(reclasificacionIva({ hayPoliza: false, accountId: null, saldo: 0 }, 1780.66, false))
      .toEqual({ monto: 0, accountId: null });
  });

  it('sin IVA no hay nada que reclasificar', () => {
    expect(reclasificacionIva({ hayPoliza: true, accountId: CTA, saldo: 900 }, 0, true).monto).toBe(0);
  });
});
