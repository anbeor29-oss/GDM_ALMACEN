/**
 * Rendimientos e inversiones: qué renglón es qué y con qué cifras va la póliza.
 * Cifras inventadas.
 */
import {
  claseAutomatica, rendimientosDeclarados, armarRendimientos, armarCargosConIva, desgloseConIva,
  inversionNoSeparada,
} from './rendimientos';

const mov = (concepto: string, deposito = 0, retiro = 0, referencia = '') => ({ concepto, deposito, retiro, referencia });

describe('claseAutomatica', () => {
  it('reconoce los conceptos que deja el lector de Revolut', () => {
    expect(claseAutomatica(mov('Rendimiento neto del 01/12/2026', 3.09), 'INVERSION')).toBe('rendimiento');
    expect(claseAutomatica(mov('Aportación desde la cuenta en pesos', 800), 'INVERSION')).toBe('traspaso_inversion');
    expect(claseAutomatica(mov('Retiro a la cuenta en pesos', 0, 50), 'INVERSION')).toBe('traspaso_inversion');
    // «Rendimientos Diarios» en el nombre del traspaso NO lo vuelve rendimiento.
    expect(claseAutomatica(mov('Traspaso a la inversión Rendimientos Diarios', 0, 800), 'CHEQUES')).toBe('traspaso_inversion');
    expect(claseAutomatica(mov('Redondeo en Revpoints', 0, 4), 'CHEQUES')).toBe('cargo_con_iva');
  });

  it('reconoce el interés en bruto y el ISR en su renglón (otros bancos)', () => {
    expect(claseAutomatica(mov('PAGO DE INTERESES', 120), 'CHEQUES')).toBe('rendimiento');
    expect(claseAutomatica(mov('INTERESES A FAVOR', 120), 'CHEQUES')).toBe('rendimiento');
    expect(claseAutomatica(mov('ISR RETENIDO', 0, 1.2), 'CHEQUES')).toBe('isr_rendimiento');
    expect(claseAutomatica(mov('RETENCION DE ISR S/INTERESES', 0, 1.2), 'CHEQUES')).toBe('isr_rendimiento');
  });

  it('no confunde lo que el banco COBRA ni un pago de impuestos', () => {
    expect(claseAutomatica(mov('INTERESES MORATORIOS', 50), 'CHEQUES')).toBeNull();
    // Que el banco DEVUELVA intereses que cobró no es un rendimiento ganado.
    expect(claseAutomatica(mov('DEVOLUCION DE INTERESES PAGADOS', 80), 'CHEQUES')).toBeNull();
    expect(claseAutomatica(mov('RENDIMIENTO PRESTAMO PERSONAL', 80), 'CHEQUES')).toBeNull();
    // Un recuadro pegado a un movimiento no es un renglón de ISR.
    expect(claseAutomatica(mov('CORTE AL 31/07/2023= SALDO ACTUAL9,241.28COMISIONES COBRADAS50.00 DINERO CRECIENTE ' +
      'SANTANDER * GAT REAL-4.27% + DEPOSITOS0.00+ INTERESES BRUTOS DIAS DEL PERIODO31- I.S.R. RETENIDO(.15%)', 0, 50), 'CHEQUES')).toBeNull();
    expect(claseAutomatica(mov('PAGO REFERENCIADO SAT ISR', 0, 5000), 'CHEQUES')).toBeNull();
    expect(claseAutomatica(mov('INTERESES GANADOS', 0, 10), 'CHEQUES')).toBeNull();   // un retiro no es interés ganado
    // En una tarjeta de crédito un interés es gasto: nada automático.
    expect(claseAutomatica(mov('PAGO DE INTERESES', 120), 'TARJETA_CREDITO')).toBeNull();
  });

  it('lee el desglose «Comisión: $IVA$base»', () => {
    expect(desgloseConIva(mov('Redondeo en Revpoints', 0, 4, 'Comisión: $0.55$3.45'))).toEqual({ base: 3.45, iva: 0.55 });
    // Como lo guarda el lector de Revolut en la referencia del movimiento.
    expect(desgloseConIva(mov('Redondeo en Revpoints', 0, 4, 'IVA 0.55 · base 3.45'))).toEqual({ base: 3.45, iva: 0.55 });
  });
});

describe('rendimientosDeclarados', () => {
  it('lee el recuadro «Rendimiento» como lo imprime BBVA', () => {
    const t = ['Rendimiento', 'Saldo Promedio100,000.00', 'Días del Periodo30', 'Tasa Bruta Anual%1.500',
      'Saldo Promedio Gravable100,000.00', 'Intereses a Favor (+)125.00', 'ISR Retenido (-)7.50'].join('\n');
    expect(rendimientosDeclarados(t)).toEqual({ bruto: 125, isr: 7.5, tasa: 1.5, fuente: expect.stringMatching(/Rendimiento/) });
  });
  it('sin recuadro, nada', () => {
    expect(rendimientosDeclarados('Saldo inicial 100.00')).toBeNull();
  });
});

describe('armarRendimientos', () => {
  it('interés NETO por día: el ISR sale del resumen y el bruto cuadra con lo que entró', () => {
    const movs = [
      { ...mov('Rendimiento neto del 01/12/2026', 3.09), fecha: '2026-12-01', clase: 'rendimiento' as const },
      { ...mov('Rendimiento neto del 02/12/2026', 3.33), fecha: '2026-12-02', clase: 'rendimiento' as const },
      { ...mov('Aportación desde la cuenta en pesos', 800), fecha: '2026-12-01', clase: 'traspaso_inversion' as const },
    ];
    const c = armarRendimientos(movs, { bruto: 7.0, isr: 0.6, tasa: 12, fuente: 'x' })!;
    expect(c.neto).toBe(6.42);
    expect(c.isr).toBe(0.6);
    expect(c.bruto).toBe(7.02);           // 6.42 + 0.60: la póliza cuadra con el banco
    expect(c.dias).toBe(2);
    expect(c.avisos.join(' ')).toMatch(/declara un interés bruto de 7\.00/);
  });

  it('interés BRUTO con el ISR en su renglón: al banco va la diferencia', () => {
    const movs = [
      { ...mov('PAGO DE INTERESES', 125), fecha: '2026-12-31', clase: 'rendimiento' as const },
      { ...mov('ISR RETENIDO', 0, 7.5), fecha: '2026-12-31', clase: 'isr_rendimiento' as const },
    ];
    const c = armarRendimientos(movs, { bruto: 125, isr: 7.5, tasa: 1.5, fuente: 'x' })!;
    expect(c).toMatchObject({ bruto: 125, isr: 7.5, neto: 117.5 });
    expect(c.avisos).toEqual([]);
  });

  it('si el banco no dice el ISR, se avisa que el ingreso puede quedar corto', () => {
    const c = armarRendimientos([{ ...mov('RENDIMIENTOS', 10), fecha: '2026-12-31', clase: 'rendimiento' as const }], null)!;
    expect(c).toMatchObject({ bruto: 10, isr: 0, neto: 10 });
    expect(c.avisos.join(' ')).toMatch(/no dice cuánto ISR/);
  });

  it('el estado declara intereses pero ningún renglón se reconoce: se dice', () => {
    const c = armarRendimientos([], { bruto: 50, isr: 3, tasa: null, fuente: 'x' })!;
    expect(c.bruto).toBe(0);
    expect(c.avisos.join(' ')).toMatch(/ningún renglón/);
  });
});

describe('armarCargosConIva', () => {
  const cargos = [
    { ...mov('Redondeo en Revpoints', 0, 4, 'Comisión: $0.55$3.45'), clase: 'cargo_con_iva' as const },
    { ...mov('Redondeo en Revpoints', 0, 6, 'Comisión: $0.83$5.17'), clase: 'cargo_con_iva' as const },
  ];
  it('CFDI a nombre de la empresa: comisión deducible + IVA acreditable', () => {
    const c = armarCargosConIva(cargos, { uuid: 'U-1', rfcReceptor: 'aaa010101aaa' }, 'AAA010101AAA')!;
    expect(c).toMatchObject({ total: 10, base: 8.62, iva: 1.38, veces: 2, deducible: true });
  });
  it('CFDI a público en general: no deducible, el IVA no se acredita', () => {
    const c = armarCargosConIva(cargos, { uuid: 'U-1', rfcReceptor: 'XAXX010101000' }, 'AAA010101AAA')!;
    expect(c.deducible).toBe(false);
    expect(c.motivo).toMatch(/CFF 29-A-IV/);
  });
  it('un RFC genérico nunca es deducible, aunque sea el que tiene capturado la empresa', () => {
    expect(armarCargosConIva(cargos, { uuid: 'U', rfcReceptor: 'XAXX010101000' }, 'XAXX010101000')!.deducible).toBe(false);
  });
  it('sin CFDI: no deducible', () => {
    expect(armarCargosConIva(cargos, null, 'AAA010101AAA')!.deducible).toBe(false);
  });
  it('sin desglose legible no se inventa IVA', () => {
    const c = armarCargosConIva([{ ...mov('Redondeo en Revpoints', 0, 4), clase: 'cargo_con_iva' as const }], null, 'X')!;
    expect(c).toMatchObject({ base: 4, iva: 0 });
  });
});

describe('inversionNoSeparada (tabla de BBVA)', () => {
  const ENC = ['Otros productos incluidos en el estado de cuenta  (Inversiones)', 'ContratoProductoTasa de',
    'Interes', 'anual', 'GAT', 'Nominal', 'GAT', 'Real', 'Total de', 'comisiones', 'Antes de Impuestos'];
  it('vacía (N/A en cada columna): nada que avisar', () => {
    expect(inversionNoSeparada([...ENC, 'N/AN/AN/AN/AN/AN/A', 'Rendimiento'].join('\n'))).toBeNull();
  });
  it('con un contrato: se avisa que no se separó', () => {
    expect(inversionNoSeparada([...ENC, '0012345678PAGARE LIQ7.2507.4503.100.00', 'Rendimiento'].join('\n')))
      .toMatch(/no separa ese producto/);
  });
  it('un estado sin esa tabla: nada', () => {
    expect(inversionNoSeparada('Saldo inicial 1,000.00')).toBeNull();
  });
});
