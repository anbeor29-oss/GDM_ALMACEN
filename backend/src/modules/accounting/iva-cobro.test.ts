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
import { lineasIvaCobro } from './polizas.service';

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
