/**
 * La cuenta del cierre (fase 6). Cifras inventadas salvo el criterio 1 del plan.
 */
import { calcularCierre, valorAlEstandar, valorDeSubproducto, DatosCierre } from './cierre';

const base = (x: Partial<DatosCierre> = {}): DatosCierre => ({
  costoReal: '1000.00', subproductos: [], buenasPrevias: '0', valorEntregadoPrevio: '0',
  buenasFinales: '900', merma: '100', toleranciaPct: '5', unidad: 'pz', ...x,
});
const c = (n: string) => Math.round(Number(n) * 100);

/** G9 al centavo, en las dos igualdades que la base vuelve a exigir. */
function cuadra(r: ReturnType<typeof calcularCierre>) {
  expect(c(r.costoReal)).toBe(c(r.valorSubproductos) + c(r.costoBuenas) + c(r.costoMermaAnormal));
  expect(c(r.costoBuenas)).toBe(c(r.valorEntregadoPrevio) + c(r.costoUltimaEntrega) + c(r.variacion));
}

describe('CRITERIO 1 DEL PLAN: el alambre', () => {
  it('13,850 buenas con $1,977.80 distribuibles dan $0.142801 la pieza', () => {
    const r = calcularCierre(base({
      costoReal: '1977.80', buenasFinales: '13850', merma: '435.71', toleranciaPct: '5',
    }));
    expect(r.mermaAnormal).toBe('0');
    expect(r.costoUnitario).toBe('0.142801');
    expect(r.costoUltimaEntrega).toBe('1977.80');
    expect(r.exigeMotivo).toBe(false);
    cuadra(r);
  });
});

describe('LA MERMA NORMAL ENCARECE; LA ANORMAL SALE (G4)', () => {
  it('con 5% de tolerancia, 100 malas de 1,000 dejan 50 anormales que salen al resultado', () => {
    const r = calcularCierre(base());
    expect(r.mermaNormalPermitida).toBe('50');
    expect(r.mermaAnormal).toBe('50');
    expect(r.costoPorProcesada).toBe('1');
    expect(r.costoMermaAnormal).toBe('50.00');
    expect(r.costoBuenas).toBe('950.00');
    expect(r.costoUnitario).toBe('1.055556');
    expect(r.exigeMotivo).toBe(true);
    expect(r.avisos.join(' ')).toMatch(/merma anormal/);
    cuadra(r);
  });

  it('dentro de la tolerancia todo encarece a las buenas y no pide motivo', () => {
    const r = calcularCierre(base({ toleranciaPct: '10' }));
    expect(r.mermaAnormal).toBe('0');
    expect(r.costoBuenas).toBe('1000.00');
    expect(r.costoUnitario).toBe('1.111111');
    expect(r.exigeMotivo).toBe(false);
  });

  it('SIN TOLERANCIA CAPTURADA toda la merma es anormal, y se dice', () => {
    const r = calcularCierre(base({ toleranciaPct: null }));
    expect(r.mermaAnormal).toBe('100');
    expect(r.costoMermaAnormal).toBe('100.00');
    expect(r.costoBuenas).toBe('900.00');
    expect(r.avisos.join(' ')).toMatch(/no dice qué merma es normal/);
    cuadra(r);
  });

  it('sin ninguna buena, todo el costo es perdida y pide motivo', () => {
    const r = calcularCierre(base({ buenasFinales: '0', merma: '50' }));
    expect(r.costoBuenas).toBe('0.00');
    expect(r.costoMermaAnormal).toBe('1000.00');
    expect(r.costoUnitario).toBeNull();
    expect(r.exigeMotivo).toBe(true);
    cuadra(r);
  });

  it('sin buenas ni merma no hay entre que repartir', () => {
    expect(() => calcularCierre(base({ buenasFinales: '0', merma: '0' }))).toThrow(/No se reportó nada/);
  });
});

describe('SUBPRODUCTOS: se restan ANTES de repartir', () => {
  it('10 kg de recorte a $5 bajan $50 del costo de las buenas', () => {
    const r = calcularCierre(base({
      costoReal: '1412.00', merma: '0', buenasFinales: '1000',
      subproductos: [{ nombre: 'Recorte', cantidad: '10', valorUnitario: '5' }],
    }));
    expect(r.valorSubproductos).toBe('50.00');
    expect(r.distribuible).toBe('1362.00');
    expect(r.costoUnitario).toBe('1.362');
    cuadra(r);
  });

  it('un subproducto sin valor no resta nada, y se avisa', () => {
    const r = calcularCierre(base({
      merma: '0', subproductos: [{ nombre: 'Recorte', cantidad: '10', valorUnitario: null }],
    }));
    expect(r.valorSubproductos).toBe('0.00');
    expect(r.avisos.join(' ')).toMatch(/Recorte entró sin valor/);
  });

  it('si valen mas que la orden entera, no deja cerrar', () => {
    expect(() => calcularCierre(base({
      subproductos: [{ nombre: 'Recorte', cantidad: '100', valorUnitario: '20' }],
    }))).toThrow(/costo negativo/);
  });
});

describe('PARCIALES AL ESTANDAR, AJUSTE EN LA ULTIMA ENTREGA', () => {
  it('400 entregadas a $1.20 y 600 al cerrar: la ultima absorbe la diferencia', () => {
    const r = calcularCierre(base({
      costoReal: '1412.00', merma: '0', buenasPrevias: '400', valorEntregadoPrevio: '480.00',
      buenasFinales: '600',
    }));
    expect(r.costoUnitario).toBe('1.412');
    expect(r.costoUltimaEntrega).toBe('932.00');
    expect(r.unitarioUltimaEntrega).toBe('1.553333');
    expect(r.variacion).toBe('0.00');
    cuadra(r);
  });

  it('SI EL ESTANDAR FUE ALTO, la ultima entra en cero y el sobrante es variacion', () => {
    const r = calcularCierre(base({
      costoReal: '1412.00', merma: '0', buenasPrevias: '400', valorEntregadoPrevio: '1600.00',
      buenasFinales: '600',
    }));
    expect(r.costoUltimaEntrega).toBe('0.00');
    expect(r.unitarioUltimaEntrega).toBe('0');
    expect(r.variacion).toBe('-188.00');
    expect(r.avisos.join(' ')).toMatch(/188\.00 que sobraron/);
    cuadra(r);
  });

  it('si todo entro en parciales, la diferencia entera es variacion', () => {
    const r = calcularCierre(base({
      costoReal: '1412.00', merma: '0', buenasPrevias: '1000', valorEntregadoPrevio: '1200.00',
      buenasFinales: '0',
    }));
    expect(r.costoUltimaEntrega).toBe('0.00');
    expect(r.unitarioUltimaEntrega).toBeNull();
    expect(r.variacion).toBe('212.00');
    expect(r.avisos.join(' ')).toMatch(/212\.00 que faltaron/);
    cuadra(r);
  });
});

describe('LOS CENTAVOS CUADRAN CON CUALQUIER CIFRA (G9)', () => {
  it('mil combinaciones feas', () => {
    let semilla = 7;
    const azar = () => { semilla = (semilla * 48271) % 2147483647; return semilla / 2147483647; };
    for (let i = 0; i < 1000; i++) {
      const buenas = (1 + Math.floor(azar() * 5000)).toString();
      const previas = Math.floor(azar() * Number(buenas));
      const r = calcularCierre(base({
        costoReal: (azar() * 99999).toFixed(2),
        buenasPrevias: String(previas),
        valorEntregadoPrevio: (previas * azar() * 3).toFixed(2),
        buenasFinales: String(Number(buenas) - previas),
        merma: (azar() * 300).toFixed(3),
        toleranciaPct: azar() < 0.2 ? null : (azar() * 10).toFixed(2),
        subproductos: azar() < 0.5 ? [] : [{ nombre: 's', cantidad: (azar() * 5).toFixed(2), valorUnitario: (azar() * 3).toFixed(4) }],
      }));
      cuadra(r);
    }
  });
});

describe('las entradas sueltas', () => {
  it('una parcial vale cantidad x estandar a centavos; un subproducto, lo que dice la receta', () => {
    expect(valorAlEstandar('333', '1.234567')).toBe('411.11');
    expect(valorDeSubproducto('2.5', '3.333333')).toBe('8.33');
    expect(valorDeSubproducto('2.5', null)).toBe('0.00');
  });
});
