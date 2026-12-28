/**
 * Revision del cierre (A4 y A5). Los numeros estan hechos a mano:
 *
 *  Lote anterior OP-1: 1,000 buenas, 30 de merma. Alambre 10 kg × $40 = $400;
 *  mano de obra $100; maquina $50; energia $10. Unitario (560) / 1000 = 0.56.
 *
 *  Lote de hoy OP-2: 1,000 buenas, 42 de merma. Alambre 10.5 kg × $42 = $441;
 *  mano de obra $120; maquina $50; energia $10. Unitario 621 / 1000 = 0.621.
 *
 *  Cambio +0.061 por pieza (+10.9%):
 *    precio del alambre  (42 − 40) × 10.5 / 1000 = +0.021
 *    consumo de alambre  40 × (10.5 − 10) / 1000 = +0.020
 *    mano de obra        (120 − 100) / 1000      = +0.020
 *                                               -------
 *                                                 0.061
 */
import { explicarDesviacion, vigilarMerma, mermaPct, LoteParaComparar } from './revision';
import { _interno } from './unidades';

const lote = (x: Partial<LoteParaComparar>): LoteParaComparar => ({
  folio: 'OP', cerrada: '01/11/2026', buenas: '1000', merma: '0', material: '0', manoObra: '0',
  maquina: '0', energia: '0', valorSubproductos: '0', costoMermaAnormal: '0',
  costoUnitario: null, costoEstandarUnitario: null, insumos: [], ...x,
});

const antes = lote({
  folio: 'OP-1', cerrada: '12/11/2026', merma: '30', material: '400', manoObra: '100', maquina: '50', energia: '10',
  insumos: [{ productId: 'A', nombre: 'ALAMBRE', cantidad: '10', costo: '400' }],
});
const hoy = lote({
  folio: 'OP-2', cerrada: '20/11/2026', merma: '42', material: '441', manoObra: '120', maquina: '50', energia: '10',
  costoEstandarUnitario: '0.58',
  insumos: [{ productId: 'A', nombre: 'ALAMBRE', cantidad: '10.5', costo: '441' }],
});

describe('A4 · por que se movio el costo', () => {
  const r: any = explicarDesviacion(hoy, antes);
  const f = (clave: string) => r.factores.find((x: any) => x.clave === clave)?.porPieza;

  it('el unitario y el cambio', () => {
    expect(r.unitario).toBe('0.621');
    expect(r.anterior.unitario).toBe('0.56');
    expect(r.cambioPorPieza).toBe('0.061');
    expect(r.cambioPct).toBe('10.9%');
  });

  it('precio, consumo y mano de obra, hechos a mano', () => {
    expect(f('precio')).toBe('0.021');
    expect(f('consumo')).toBe('0.02');
    expect(f('mano_obra')).toBe('0.02');
    expect(f('maquina')).toBeUndefined();          // no cambio: no se enseña
  });

  it('LOS FACTORES SUMAN EXACTO EL CAMBIO', () => expect(r.sumaFactores).toBe(r.cambioPorPieza));

  it('la frase dice que subio, el insumo y la merma', () => {
    expect(r.frase).toMatch(/subió 10.9% contra OP-1 \(cerrada el 12\/11\/2026\): \$0.5600 → \$0.6210/);
    expect(r.frase).toMatch(/ALAMBRE subió 5.0% de precio/);
    expect(r.frase).toMatch(/la merma pasó de 2.9% a 4.0%/);
  });

  it('contra el estandar', () => expect(r.contraEstandar).toEqual({ estandar: '0.58', real: '0.621', cambioPct: '7.1%' }));

  it('un insumo nuevo es todo consumo y uno que ya no va tambien', () => {
    const otro = lote({ ...hoy, material: '461',
      insumos: [{ productId: 'B', nombre: 'GALVANIZADO', cantidad: '10', costo: '461' }] });
    const x: any = explicarDesviacion(otro, antes);
    expect(x.factores.find((y: any) => y.clave === 'precio')).toBeUndefined();
    expect(x.factores.find((y: any) => y.clave === 'consumo').porPieza).toBe('0.061');
    expect(x.sumaFactores).toBe(x.cambioPorPieza);
  });

  it('lo que la foto trae y los insumos no explican sale aparte, y aun asi cuadra', () => {
    const x: any = explicarDesviacion(lote({ ...hoy, material: '450' }), antes);
    expect(x.factores.find((y: any) => y.clave === 'material_otro').porPieza).toBe('0.009');
    expect(x.sumaFactores).toBe(x.cambioPorPieza);
  });

  it('subproductos y merma anormal BAJAN el unitario', () => {
    const x: any = explicarDesviacion(lote({ ...antes, folio: 'OP-3', valorSubproductos: '5', costoMermaAnormal: '15' }), antes);
    expect(x.factores.map((y: any) => [y.clave, y.porPieza])).toEqual([['anormal', '-0.015'], ['subproductos', '-0.005']]);
    expect(x.frase).toMatch(/bajó 3.6%/);
  });

  it('cuadra en 500 combinaciones al azar', () => {
    const { aEntero } = _interno;
    let semilla = 7;
    const azar = (n: number) => { semilla = (semilla * 48271) % 2147483647; return (semilla % n) + 1; };
    for (let i = 0; i < 500; i++) {
      const mk = (folio: string) => lote({
        folio, buenas: String(azar(5000)), merma: String(azar(300)), material: (azar(900000) / 100).toFixed(2),
        manoObra: (azar(50000) / 100).toFixed(2), maquina: (azar(20000) / 100).toFixed(2), energia: (azar(9000) / 100).toFixed(2),
        valorSubproductos: (azar(500) / 100).toFixed(2), costoMermaAnormal: (azar(900) / 100).toFixed(2),
        insumos: [{ productId: 'A', nombre: 'A', cantidad: String(azar(90) / 3), costo: (azar(400000) / 100).toFixed(2) },
                  { productId: azar(2) === 1 ? 'B' : 'C', nombre: 'B', cantidad: String(azar(40)), costo: (azar(300000) / 100).toFixed(2) }],
      });
      const x: any = explicarDesviacion(mk('H'), mk('A'));
      expect(aEntero(x.sumaFactores)).toBe(aEntero(x.cambioPorPieza));
    }
  });

  it('primera orden de la receta: lo dice y compara contra el estandar', () => {
    const x: any = explicarDesviacion(hoy, null);
    expect(x.hayAnterior).toBe(false);
    expect(x.frase).toMatch(/primera orden cerrada/);
    expect(x.frase).toMatch(/\$0.5800 → \$0.6210 \(7.1%\)/);
  });
});

describe('A5 · merma fuera de patron', () => {
  const h = (pcts: number[]) => pcts.map((p, i) => ({ folio: `OP-${i}`, buenas: String(100 - p), merma: String(p) }));

  it('merma ÷ (buenas + merma)', () => expect(_interno.aTexto(mermaPct('900', '100')!, 2)).toBe('10'));

  it('con menos de tres lotes no hay patron', () => {
    const r = vigilarMerma({ buenas: '91', merma: '9' }, h([3, 4]));
    expect(r.suficiente).toBe(false);
    expect(r.frase).toMatch(/se necesitan 3/);
  });

  it('el ejemplo del plan: 9% contra lotes entre 2.8% y 4.1%', () => {
    const r: any = vigilarMerma({ buenas: '91', merma: '9' }, h([2.8, 3.5, 4.1, 3.0]));
    expect(r.fuera).toBe(true);
    expect(r.lado).toBe('ARRIBA');
    expect(r.frase).toMatch(/9.00% de merma; los últimos 4 lotes estuvieron entre 2.80% y 4.10% \(promedio 3.35%\)/);
    expect(r.frase).toMatch(/por otro lado/);
  });

  it('dentro del rango no avisa', () => {
    const r: any = vigilarMerma({ buenas: '96.5', merma: '3.5' }, h([2.8, 3.5, 4.1]));
    expect(r.fuera).toBe(false);
    expect(r.frase).not.toMatch(/Se sale|por debajo/);
  });

  it('muy por debajo tambien avisa: puede ser merma sin capturar', () => {
    const r: any = vigilarMerma({ buenas: '100', merma: '0' }, h([2.8, 3.5, 4.1]));
    expect(r.lado).toBe('ABAJO');
    expect(r.frase).toMatch(/capturado completa/);
  });

  it('solo mira los ultimos doce', () => {
    const r: any = vigilarMerma({ buenas: '97', merma: '3' }, h([3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 50]));
    expect(r.lotes).toBe(12);
    expect(r.fuera).toBe(false);
  });
});
