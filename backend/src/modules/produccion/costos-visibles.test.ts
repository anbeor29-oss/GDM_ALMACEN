/**
 * Ver costos es una habilidad aparte (28/12/2026). Lo que se prueba aqui es que
 * a quien no la tiene NO LE LLEGA ninguna cifra en pesos, y que las cantidades
 * (piezas, horas, kWh, gramos) si le llegan.
 *
 * Las pruebas recorren respuestas REALES (la del cierre sale de calcularCierre,
 * la foto del costo de fotoLegible): si alguien agrega un importe con un nombre
 * nuevo, la lista de llaves que sobreviven cambia y esto truena.
 */
jest.mock('../../config/database', () => ({ query: jest.fn(), transaction: jest.fn(), transactionQuery: jest.fn() }));
const mockPuede = jest.fn();
jest.mock('../auth/capabilities', () => ({ userHasCapability: (...a: any[]) => mockPuede(...a) }));

import { quitarImportes, ocultarCostosSinPermiso } from './costos-visibles';
import { calcularCierre } from './cierre';
import { fotoLegible } from './cierre.service';

const llaves = (o: any) => Object.keys(o).sort();

describe('LO QUE SOBREVIVE DE CADA RESPUESTA', () => {
  it('el calculo del cierre: solo cantidades, porcentajes y avisos sin cifras', () => {
    const r = calcularCierre({
      costoReal: '1412.00', subproductos: [{ nombre: 'Recorte', cantidad: '10', valorUnitario: null }],
      buenasPrevias: '400', valorEntregadoPrevio: '1600.00', buenasFinales: '600', merma: '100',
      toleranciaPct: '5', unidad: 'pz',
    });
    const limpio = quitarImportes(r);
    expect(llaves(limpio)).toEqual([
      'avisos', 'buenas', 'exigeMotivo', 'merma', 'mermaAnormal', 'mermaNormalPermitida',
      'mermaPct', 'procesadas', 'toleranciaPct',
    ]);
    expect(limpio.buenas).toBe('1000');
    expect(limpio.mermaAnormal).toBe('45');
    // Los avisos con pesos se van; los que solo hablan de cantidades se quedan.
    expect(r.avisos.some((a) => /\$/.test(a))).toBe(true);
    expect(limpio.avisos.length).toBeGreaterThan(0);
    expect(limpio.avisos.join(' ')).not.toMatch(/\$/);
  });

  it('la foto del costo cerrado', () => {
    const limpio = quitarImportes(fotoLegible({
      material: '900.00', mano_obra: '300.00', maquina: '150.00', energia: '62.00', costo_real: '1412.00',
      valor_subproductos: '0.00', distribuible: '1412.00', buenas: '1000', merma: '100', tolerancia_pct: '5',
      merma_normal_permitida: '55', merma_anormal: '45', costo_merma_anormal: '57.76', costo_buenas: '1354.24',
      costo_unitario: '1.354240', costo_estandar_unitario: '4.000000', valor_entregado_previo: '1600.00',
      costo_ultima_entrega: '0.00', variacion: '-245.76', desglose: { avisos: ['Ojo: $245.76 que sobraron', 'Sin tolerancia'] },
    }));
    expect(llaves(limpio)).toEqual(['avisos', 'buenas', 'merma', 'mermaAnormal', 'mermaNormalPermitida', 'toleranciaPct']);
    expect(limpio.avisos).toEqual(['Sin tolerancia']);
  });

  it('la conversion de una orden: se queda con las horas y los kWh, no con los importes', () => {
    const limpio = quitarImportes({
      folio: 'OP-000001', material: '900.00',
      manoObra: { horasEstandar: '12', horasAplicadas: '11.5', importe: '300.00',
        porPersona: [{ codigo: 'P01', nombre: 'Juan', horas: '6', tarifa: '70.00', importe: '420.00' }] },
      maquina: { horas: '4', importe: '150.00', renglones: [{ codigo: 'M1', horas: '4', costoTotal: '150.00' }] },
      energia: { kwh: '40', importe: '62.00' },
      total: '1412.00', completo: true,
    });
    expect(limpio).toEqual({
      folio: 'OP-000001',
      manoObra: { horasEstandar: '12', horasAplicadas: '11.5', porPersona: [{ codigo: 'P01', nombre: 'Juan', horas: '6' }] },
      maquina: { horas: '4', renglones: [{ codigo: 'M1', horas: '4' }] },
      energia: { kwh: '40' },
      completo: true,
    });
  });

  it('NO SE LLEVA LOS GRAMOS: «peso» de una equivalencia no es dinero', () => {
    expect(quitarImportes({ peso: '25', pesa: '1000', unidad: 'g', totalPiezas: 3 }))
      .toEqual({ peso: '25', pesa: '1000', unidad: 'g', totalPiezas: 3 });
  });
});

describe('EL CANDADO ES EL SERVIDOR', () => {
  const corre = async (puede: boolean) => {
    mockPuede.mockResolvedValue(puede);
    const cabeceras: Record<string, string> = {};
    let enviado: any;
    const res: any = { setHeader: (k: string, v: string) => { cabeceras[k] = v; }, json: (b: any) => { enviado = b; return res; } };
    const next = jest.fn();
    await ocultarCostosSinPermiso()({ user: { userId: 'u1', role: 'USER' } } as any, res, next);
    expect(next).toHaveBeenCalledWith();
    res.json({ success: true, data: { buenas: '10', costoUnitario: '1.20' } });
    return { cabeceras, enviado };
  };

  it('sin la habilidad: se quitan los importes y se avisa que se ocultaron', async () => {
    const { cabeceras, enviado } = await corre(false);
    expect(mockPuede).toHaveBeenCalledWith('u1', 'USER', 'produccion:costos');
    expect(enviado).toEqual({ success: true, data: { buenas: '10' } });
    expect(cabeceras['X-Costos-Ocultos']).toBe('1');
  });

  it('con la habilidad: no se toca nada', async () => {
    const { cabeceras, enviado } = await corre(true);
    expect(enviado.data.costoUnitario).toBe('1.20');
    expect(cabeceras['X-Costos-Ocultos']).toBeUndefined();
  });
});
