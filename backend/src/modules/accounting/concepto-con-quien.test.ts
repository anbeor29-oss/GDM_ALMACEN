/**
 * El concepto del renglón dice CON QUIÉN fue el movimiento.
 *
 * Esto existe para la conciliación: el auxiliar del banco se cruza a mano
 * contra el estado de cuenta, y «Banco (pago)» repetido cuarenta veces obliga a
 * abrir cada póliza. Lo que de verdad hay que probar es que el RFC NO se pierda
 * por recortar el nombre, porque el RFC es la parte que no se puede adivinar.
 */
import { conQuienDeRenglon as conQuien } from './polizas.service';

describe('el concepto de un renglón', () => {
  it('lleva el RFC y el nombre de la contraparte', () => {
    expect(conQuien('Banco (pago)', 'NWM9709244W4', 'NUEVA WAL MART DE MEXICO'))
      .toBe('Banco (pago) · NWM9709244W4 NUEVA WAL MART DE MEXICO');
  });

  it('NO pierde el RFC cuando el nombre es larguísimo', () => {
    /* La razón social puede tener cien caracteres. Si el recorte se comiera el
     * RFC, el renglón quedaría sin la única parte que identifica sin ambigüedad
     * a la contraparte, que es justo lo contrario de lo que se busca. */
    const largo = 'COMERCIALIZADORA Y DISTRIBUIDORA DE PRODUCTOS METALICOS DEL BAJIO';
    const r = conQuien('Banco (cobro)', 'CDP180101AB1', largo);
    expect(r).toContain('CDP180101AB1');
    expect(r.length).toBeLessThan(60);
    expect(r).toMatch(/…$/);                 // se ve que está recortado
  });

  it('se queda en el papel a secas cuando no hay contraparte', () => {
    /* Un «Banco (pago) · » colgando sería peor que el texto de siempre. */
    expect(conQuien('Banco (pago)', null, null)).toBe('Banco (pago)');
    expect(conQuien('Banco (pago)', '', '   ')).toBe('Banco (pago)');
  });

  it('aguanta un nombre sin RFC y un RFC sin nombre', () => {
    expect(conQuien('Clientes', null, 'PUBLICO EN GENERAL')).toBe('Clientes · PUBLICO EN GENERAL');
    expect(conQuien('Clientes', 'XAXX010101000', null)).toBe('Clientes · XAXX010101000');
  });

  it('normaliza el RFC y aplasta los espacios del nombre', () => {
    expect(conQuien('Proveedores', ' abc010101aa1 ', 'PINTURAS   DILAN'))
      .toBe('Proveedores · ABC010101AA1 PINTURAS DILAN');
  });
});
