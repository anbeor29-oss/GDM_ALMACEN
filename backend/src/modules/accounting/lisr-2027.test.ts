/**
 * Pruebas del mecanismo de control del Capítulo X y del límite a los intereses
 * netos (Art. 28-XXXII), reforma del DOF 13/11/2026.
 *
 * Los números de abajo se calcularon a mano contra el texto de la ley, no se
 * copiaron de la salida del código. Donde la cuenta tiene truco —el umbral de
 * los 20 millones que se RESTA, la utilidad ajustada negativa, el orden entre el
 * 78-B y el 78-C— hay una prueba que lo fija.
 */
import {
  sujetoACapituloX, limiteDeducciones78B, limitePerdidas78C,
  interesesNoDeducibles28XXXII, coeficienteUtilidad2027, cedulaCapituloX,
  UMBRAL_CAPITULO_X, UMBRAL_INTERESES,
} from './lisr-2027';

describe('a quién le aplica el Capítulo X (78-A y 78-E)', () => {
  it('no aplica si no pasa de 50 millones', () => {
    const r = sujetoACapituloX({ ingresosAcumulables: UMBRAL_CAPITULO_X, utilidadFiscal: 10_000_000 });
    expect(r.aplica).toBe(false);
    expect(r.motivo).toMatch(/50,000,000/);
  });

  it('aplica al pasar de 50 millones con utilidad fiscal', () => {
    expect(sujetoACapituloX({ ingresosAcumulables: 50_000_001, utilidadFiscal: 1 }).aplica).toBe(true);
  });

  it('no aplica a quien tuvo pérdida, por más ingresos que tenga', () => {
    const r = sujetoACapituloX({ ingresosAcumulables: 900_000_000, utilidadFiscal: -5_000_000 });
    expect(r.aplica).toBe(false);
    expect(r.motivo).toMatch(/utilidad fiscal/);
  });

  it('respeta las excepciones del 78-E', () => {
    const r = sujetoACapituloX({
      ingresosAcumulables: 900_000_000, utilidadFiscal: 100_000_000, excepciones: ['MAQUILA'],
    });
    expect(r.aplica).toBe(false);
    expect(r.motivo).toMatch(/78-E/);
  });
});

describe('Art. 78-B — límite de deducciones', () => {
  it('fracción I: deducciones bajas, le recortan el 1 %', () => {
    // 100,000,000 × 0.9667 = 96,670,000. Deduce 80 millones, que caben.
    const r = limiteDeducciones78B(100_000_000, 80_000_000);
    expect(r.fraccion).toBe('I');
    expect(r.escalon).toBe(96_670_000);
    expect(r.limite).toBe(79_200_000);          // 80,000,000 × 0.99
    expect(r.noDisminuido).toBe(800_000);
  });

  it('fracción II: deducciones altas, le topan al 96.67 % de los ingresos', () => {
    const r = limiteDeducciones78B(100_000_000, 98_000_000);
    expect(r.fraccion).toBe('II');
    expect(r.limite).toBe(96_670_000);
    expect(r.noDisminuido).toBe(1_330_000);
  });

  it('justo en el escalón todavía es la fracción I', () => {
    const r = limiteDeducciones78B(100_000_000, 96_670_000);
    expect(r.fraccion).toBe('I');
    expect(r.limite).toBe(95_703_300);          // 96,670,000 × 0.99
  });

  it('las deducciones arrastradas se suman ANTES de aplicar el límite', () => {
    // 80 + 20 = 100 millones, que ya pasan el escalón de 96.67.
    const r = limiteDeducciones78B(100_000_000, 80_000_000, 20_000_000);
    expect(r.fraccion).toBe('II');
    expect(r.limite).toBe(96_670_000);
    expect(r.noDisminuido).toBe(3_330_000);
  });
});

describe('Art. 78-C — límite de pérdidas', () => {
  it('tope a la mitad de la utilidad ya topada', () => {
    const r = limitePerdidas78C(20_000_000, 30_000_000);
    expect(r.limite).toBe(10_000_000);
    expect(r.aplicables).toBe(10_000_000);
    expect(r.pendientes).toBe(20_000_000);
  });

  it('si las pérdidas son menores que el tope, sólo se toman ésas', () => {
    const r = limitePerdidas78C(20_000_000, 4_000_000);
    expect(r.aplicables).toBe(4_000_000);
    expect(r.pendientes).toBe(0);
  });

  it('sin utilidad no hay nada que amortizar', () => {
    expect(limitePerdidas78C(0, 9_000_000).aplicables).toBe(0);
  });
});

describe('Art. 28-XXXII — intereses netos', () => {
  const base = {
    interesesACargo: 50_000_000, interesesAFavor: 5_000_000,
    utilidadFiscal: 100_000_000, deduccionInversiones: 30_000_000,
  };

  it('no aplica si los intereses a cargo no pasan de 20 millones', () => {
    const r = interesesNoDeducibles28XXXII({ ...base, interesesACargo: UMBRAL_INTERESES });
    expect(r.aplica).toBe(false);
    expect(r.noDeducibles).toBe(0);
  });

  it('no aplica si los intereses a favor igualan o superan a los de cargo', () => {
    const r = interesesNoDeducibles28XXXII({ ...base, interesesAFavor: 50_000_000 });
    expect(r.aplica).toBe(false);
  });

  it('el umbral se RESTA de los intereses netos, no sólo filtra', () => {
    const r = interesesNoDeducibles28XXXII(base);
    // 50 − 5 − 20 = 25 millones de intereses netos.
    expect(r.interesesNetos).toBe(25_000_000);
    // UFA = 100 + 50 + 30 = 180 millones. Límite = 20 % = 36 millones.
    expect(r.utilidadFiscalAjustada).toBe(180_000_000);
    expect(r.limite).toBe(36_000_000);
    expect(r.noDeducibles).toBe(0);              // 25 < 36: se deducen todos
  });

  it('con el 20 % de 2027 sí rechaza lo que con el 30 % pasaba', () => {
    const d = { ...base, interesesACargo: 120_000_000, deduccionInversiones: 10_000_000 };
    // netos = 120 − 5 − 20 = 95 · UFA = 100 + 120 + 10 = 230
    const dosMil27 = interesesNoDeducibles28XXXII(d);                       // 20 % → 46
    const antes = interesesNoDeducibles28XXXII({ ...d, porcentaje: 0.30 }); // 30 % → 69
    expect(dosMil27.limite).toBe(46_000_000);
    expect(dosMil27.noDeducibles).toBe(49_000_000);
    expect(antes.limite).toBe(69_000_000);
    expect(antes.noDeducibles).toBe(26_000_000);
    // La reforma le rechaza 23 millones más de intereses.
    expect(dosMil27.noDeducibles - antes.noDeducibles).toBe(23_000_000);
  });

  it('con utilidad fiscal ajustada en cero o negativa no se deduce nada', () => {
    const r = interesesNoDeducibles28XXXII({
      interesesACargo: 30_000_000, interesesAFavor: 0,
      utilidadFiscal: 0, perdidaFiscal: 80_000_000,
      deduccionInversiones: 10_000_000,
    });
    // UFA = 0 − 80 + 30 + 10 = −40
    expect(r.utilidadFiscalAjustada).toBe(-40_000_000);
    expect(r.limite).toBe(0);
    expect(r.noDeducibles).toBe(r.interesesNetos);
  });

  it('el arrastre de ejercicios anteriores se suma a los netos del ejercicio', () => {
    const r = interesesNoDeducibles28XXXII({ ...base, arrastreAnterior: 20_000_000 });
    expect(r.interesesNetos).toBe(45_000_000);   // 25 del ejercicio + 20 arrastrados
    expect(r.noDeducibles).toBe(9_000_000);      // 45 − 36 de límite
  });

  it('el umbral se puede repartir entre partes relacionadas', () => {
    const r = interesesNoDeducibles28XXXII({ ...base, umbralAsignado: 5_000_000 });
    expect(r.interesesNetos).toBe(40_000_000);   // 50 − 5 − 5
  });
});

describe('coeficiente de utilidad para los pagos provisionales de 2027', () => {
  it('no se ajusta si en la última anual no pasó de 50 millones', () => {
    const r = coeficienteUtilidad2027(0.1200, 40_000_000, 30_000_000);
    expect(r.aplicaAjuste).toBe(false);
    expect(r.coeficiente).toBe(0.1200);
  });

  it('deducciones bajas: por 1.0658', () => {
    const r = coeficienteUtilidad2027(0.1000, 100_000_000, 80_000_000);
    expect(r.factor).toBe(1.0658);
    expect(r.coeficiente).toBe(0.1066);          // 0.10 × 1.0658 a cuatro decimales
  });

  it('deducciones altas: por 2.6162', () => {
    const r = coeficienteUtilidad2027(0.0300, 100_000_000, 98_000_000);
    expect(r.factor).toBe(2.6162);
    expect(r.coeficiente).toBe(0.0785);          // 0.03 × 2.6162
  });

  it('a los exceptuados del 78-E no se les ajusta', () => {
    const r = coeficienteUtilidad2027(0.0300, 900_000_000, 890_000_000, ['AGAPES']);
    expect(r.aplicaAjuste).toBe(false);
    expect(r.coeficiente).toBe(0.0300);
  });
});

describe('la cédula completa', () => {
  const datos = {
    anio: 2027,
    ingresosAcumulables: 200_000_000,
    deduccionesAutorizadas: 180_000_000,
    perdidasPendientes: 30_000_000,
    ptuPagada: 2_000_000,
  };

  it('aplica el 78-B y luego el 78-C, en ese orden', () => {
    const c = cedulaCapituloX(datos);
    expect(c.sujeto.aplica).toBe(true);
    // Escalón: 200 × 0.9667 = 193.34. Deduce 180, cabe → fracción I, 180 × 0.99.
    expect(c.deducciones.fraccion).toBe('I');
    expect(c.deducciones.limite).toBe(178_200_000);
    expect(c.deducciones.noDisminuido).toBe(1_800_000);
    // Utilidad = 200 − 178.2 − 2 de PTU = 19.8
    expect(c.utilidadFiscal).toBe(19_800_000);
    // Pérdidas topadas a la mitad: 9.9 de los 30 pendientes
    expect(c.perdidas.aplicables).toBe(9_900_000);
    expect(c.perdidas.pendientes).toBe(20_100_000);
    expect(c.resultadoFiscal).toBe(9_900_000);
    expect(c.isr).toBe(2_970_000);
  });

  it('el mecanismo le cuesta más ISR que el cálculo libre', () => {
    const c = cedulaCapituloX(datos);
    // Sin topes: 200 − 180 − 2 = 18 de utilidad, menos 18 de pérdida = 0 de ISR.
    expect(c.efecto.isrSinLimites).toBe(0);
    expect(c.efecto.diferencia).toBe(2_970_000);
  });

  it('la renta gravable de la PTU se determina SIN los límites (78-A)', () => {
    const c = cedulaCapituloX(datos);
    expect(c.rentaGravablePtu).toBe(20_000_000);   // 200 − 180, sin el recorte
  });

  it('a quien no le aplica, el papel de trabajo sale sin topes', () => {
    const c = cedulaCapituloX({ ...datos, ingresosAcumulables: 40_000_000, deduccionesAutorizadas: 30_000_000 });
    expect(c.sujeto.aplica).toBe(false);
    expect(c.deducciones.limite).toBe(30_000_000);     // lo que de verdad dedujo
    expect(c.deducciones.noDisminuido).toBe(0);
    expect(c.efecto.diferencia).toBe(0);
  });
});
