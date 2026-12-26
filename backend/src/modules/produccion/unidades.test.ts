/**
 * Pruebas de la conversion de unidades.
 *
 * Lo que se prueba es la ARITMETICA y el SENTIDO DEL FACTOR, que es donde se
 * equivoca todo el mundo. Las cifras no son inventadas: son las de los cuatro
 * casos de docs/PRODUCCION_Y_COSTOS.md, calculadas aparte con decimal exacto.
 */

import {
  MAGNITUDES, esMagnitud, convertir, convertirMismaMagnitud,
  convertirConEquivalencia, revisarFactor, gramajeDeCalibre, energiaPorLitro,
  ConversionImposible, Unidad, Equivalencia, _interno,
} from './unidades';

// --- Unidades de la semilla, con los mismos factores que la migracion ------

const U = (codigo: string, nombre: string, magnitud: any, factorBase: string,
           claveSat: string | null = null, esBase = false): Unidad =>
  ({ codigo, nombre, magnitud, factorBase, claveSat, esBase });

const KGM = U('KGM', 'Kilogramo', 'MASA', '1', 'KGM', true);
const GRM = U('GRM', 'Gramo', 'MASA', '0.001', 'GRM');
const TNE = U('TNE', 'Tonelada', 'MASA', '1000', 'TNE');
const LBR = U('LBR', 'Libra', 'MASA', '0.45359237', 'LBR');
const LTR = U('LTR', 'Litro', 'VOLUMEN', '1', 'LTR', true);
const MLT = U('MLT', 'Mililitro', 'VOLUMEN', '0.001', 'MLT');
const MTR = U('MTR', 'Metro', 'LONGITUD', '1', 'MTR', true);
const CMT = U('CMT', 'Centimetro', 'LONGITUD', '0.01', 'CMT');
const MTK = U('MTK', 'Metro cuadrado', 'SUPERFICIE', '1', 'MTK', true);
const H87 = U('H87', 'Pieza', 'PIEZA', '1', 'H87', true);
const KWH = U('KWH', 'Kilowatt hora', 'ENERGIA', '1', 'KWH', true);
const JOU = U('JOU', 'Joule', 'ENERGIA', '0.000000277778', 'JOU');
const MJ  = U('MJ', 'Megajoule', 'ENERGIA', '0.277777777778', null);
const KWT = U('KWT', 'Kilowatt', 'POTENCIA', '1', 'KWT', true);
const HP  = U('HP', 'Caballo de fuerza', 'POTENCIA', '0.745699872', null);

// --- Equivalencias de los cuatro casos ------------------------------------

const PESO_TORNILLO: Equivalencia = {
  magnitudDe: 'MASA', magnitudA: 'PIEZA', factor: '0.0035',
  descripcion: 'peso de un tornillo 1/4 x 1"',
};
const GRAMAJE_PELICULA: Equivalencia = {
  magnitudDe: 'MASA', magnitudA: 'SUPERFICIE', factor: '0.0368',
  descripcion: 'pelicula de 40 micras',
};
const DENSIDAD_RESINA: Equivalencia = {
  magnitudDe: 'MASA', magnitudA: 'VOLUMEN', factor: '0.92',
  descripcion: 'densidad del PEBD',
};
const PESO_LINEAL: Equivalencia = {
  magnitudDe: 'MASA', magnitudA: 'LONGITUD', factor: '0.00617',
  descripcion: 'alambre calibre 12',
};

describe('magnitudes', () => {
  it('son ocho y no se configuran', () => {
    expect(MAGNITUDES).toHaveLength(8);
    expect(MAGNITUDES).toEqual(expect.arrayContaining(['MASA', 'ENERGIA', 'POTENCIA']));
  });

  it('esMagnitud rechaza lo que no lo es', () => {
    expect(esMagnitud('MASA')).toBe(true);
    expect(esMagnitud('masa')).toBe(false);      // sensible a mayusculas
    expect(esMagnitud('DINERO')).toBe(false);
    expect(esMagnitud(null)).toBe(false);
    expect(esMagnitud(42)).toBe(false);
  });
});

describe('conversion dentro de una magnitud (no pide nada del producto)', () => {
  it('kilos a gramos', () => {
    expect(convertirMismaMagnitud('1', KGM, GRM).cantidad).toBe('1000');
    expect(convertirMismaMagnitud('0.0035', KGM, GRM).cantidad).toBe('3.5');
  });

  it('gramos a kilos', () => {
    expect(convertirMismaMagnitud('8.832', GRM, KGM).cantidad).toBe('0.008832');
  });

  it('toneladas a kilos y de vuelta', () => {
    expect(convertirMismaMagnitud('1.5', TNE, KGM).cantidad).toBe('1500');
    expect(convertirMismaMagnitud('1500', KGM, TNE).cantidad).toBe('1.5');
  });

  it('libras: el factor exacto de la definicion internacional', () => {
    expect(convertirMismaMagnitud('1', LBR, KGM).cantidad).toBe('0.45359237');
    // 10 libras no son 4.5 kg redondos
    expect(convertirMismaMagnitud('10', LBR, KGM).cantidad).toBe('4.5359237');
  });

  it('la misma unidad devuelve la misma cantidad', () => {
    expect(convertirMismaMagnitud('13850', H87, H87).cantidad).toBe('13850');
  });

  it('un kWh son 3.6 millones de joules', () => {
    // El factor de la semilla esta truncado a 12 decimales, asi que la ida y
    // vuelta no es exacta. Lo que importa es que el orden sea el correcto.
    const r = convertirMismaMagnitud('1', KWH, JOU, 0);
    expect(Number(r.cantidad)).toBeGreaterThan(3599980);
    expect(Number(r.cantidad)).toBeLessThan(3600020);
  });

  it('megajoules a kWh', () => {
    expect(convertirMismaMagnitud('3.6', MJ, KWH, 6).cantidad).toBe('1');
  });

  it('un HP son 0.745699872 kW', () => {
    expect(convertirMismaMagnitud('1', HP, KWT).cantidad).toBe('0.745699872');
    // Una placa de 30 HP
    expect(convertirMismaMagnitud('30', HP, KWT, 2).cantidad).toBe('22.37');
  });

  it('NO convierte entre magnitudes distintas, y dice que falta', () => {
    expect(() => convertirMismaMagnitud('50', KGM, H87)).toThrow(ConversionImposible);
    try {
      convertirMismaMagnitud('50', KGM, H87);
      fail('deberia haber fallado');
    } catch (e: any) {
      expect(e.faltaEquivalencia).toEqual({ de: 'MASA', a: 'PIEZA' });
      expect(e.message).toContain('factor del producto');
    }
  });
});

describe('EL SENTIDO DEL FACTOR: de masa a pieza se DIVIDE', () => {
  it('50 kg de alambre a 0.0035 kg/pz dan 14285.71 piezas', () => {
    const r = convertir('50', KGM, H87, [PESO_TORNILLO], 2);
    expect(r.cantidad).toBe('14285.71');
    expect(r.usoEquivalencia).toBe(true);
  });

  it('y al reves se MULTIPLICA: 13850 piezas pesan 48.475 kg', () => {
    const r = convertir('13850', H87, KGM, [PESO_TORNILLO]);
    expect(r.cantidad).toBe('48.475');
  });

  it('ida y vuelta devuelve el punto de partida', () => {
    const ida = convertir('50', KGM, H87, [PESO_TORNILLO], 12);
    const vuelta = convertir(ida.cantidad, H87, KGM, [PESO_TORNILLO], 6);
    expect(vuelta.cantidad).toBe('50');
  });

  it('si el factor se usara al reves, el resultado seria absurdo', () => {
    // 50 / 0.0035 = 14285.71 piezas (correcto)
    // 50 x 0.0035 = 0.175 piezas (lo que saldria con el sentido invertido)
    const r = convertir('50', KGM, H87, [PESO_TORNILLO], 2);
    expect(r.cantidad).not.toBe('0.18');
    expect(Number(r.cantidad)).toBeGreaterThan(14000);
  });

  it('la explicacion dice que se dividio y por que numero', () => {
    const r = convertir('50', KGM, H87, [PESO_TORNILLO], 2);
    expect(r.explicacion).toContain('entre 0.0035');
    expect(r.explicacion).toContain('peso de un tornillo');
  });
});

describe('la cadena de la bolsa: kg -> m2 -> pieza', () => {
  it('100 kg de pellet a 0.0368 kg/m2 dan 2717.39 m2', () => {
    const r = convertir('100', KGM, MTK, [GRAMAJE_PELICULA], 2);
    expect(r.cantidad).toBe('2717.39');
  });

  it('el peso de una bolsa de 0.24 m2 es 8.832 g', () => {
    const r = convertir('0.24', MTK, KGM, [GRAMAJE_PELICULA]);
    expect(r.cantidad).toBe('0.008832');
    expect(convertirMismaMagnitud(r.cantidad, KGM, GRM).cantidad).toBe('8.832');
  });

  it('100 kg alcanzan para 11322 bolsas', () => {
    const m2 = convertir('100', KGM, MTK, [GRAMAJE_PELICULA], 12);
    // 2717.391304... m2 entre 0.24 m2 por bolsa
    const bolsas = Number(m2.cantidad) / 0.24;
    expect(Math.floor(bolsas)).toBe(11322);
  });
});

describe('densidad y peso lineal', () => {
  it('100 kg de resina a 0.92 kg/L son 108.695652 litros', () => {
    expect(convertir('100', KGM, LTR, [DENSIDAD_RESINA], 6).cantidad).toBe('108.695652');
  });

  it('un litro de resina pesa 0.92 kg', () => {
    expect(convertir('1', LTR, KGM, [DENSIDAD_RESINA]).cantidad).toBe('0.92');
  });

  it('mililitros tambien, cruzando dos conversiones', () => {
    // 500 ml -> 0.5 L -> 0.46 kg
    expect(convertir('500', MLT, KGM, [DENSIDAD_RESINA]).cantidad).toBe('0.46');
  });

  it('50 kg de alambre calibre 12 son 8103.73 metros', () => {
    expect(convertir('50', KGM, MTR, [PESO_LINEAL], 2).cantidad).toBe('8103.73');
  });

  it('y en centimetros, cien veces mas', () => {
    expect(convertir('50', KGM, CMT, [PESO_LINEAL], 0).cantidad).toBe('810373');
  });
});

describe('cuando falta el factor, el motor SE DETIENE', () => {
  it('sin equivalencias no convierte', () => {
    expect(() => convertir('50', KGM, H87, [])).toThrow(ConversionImposible);
  });

  it('dice exactamente que capturar', () => {
    try {
      convertir('50', KGM, H87, []);
      fail('deberia haber fallado');
    } catch (e: any) {
      expect(e.faltaEquivalencia).toEqual({ de: 'MASA', a: 'PIEZA' });
      expect(e.message).toContain('Pieza');
      expect(e.message).toContain('equivalencia');
    }
  });

  it('NO usa el factor de otra magnitud aunque haya uno a mano', () => {
    // Hay densidad, pero se pide masa -> pieza. No vale.
    expect(() => convertir('50', KGM, H87, [DENSIDAD_RESINA])).toThrow(ConversionImposible);
  });

  it('y el mensaje dice QUE CAPTURAR, no de que otro factor se quejo', () => {
    /* Nace del sabotaje S78: tomar `equivalencias[0]` sin mirar las magnitudes
     * seguia lanzando -la validacion de abajo lo frena-, pero el mensaje
     * hablaba de un factor que el usuario no pidio. La pantalla usa este texto
     * para ofrecer capturar lo que falta, asi que importa cual es. */
    try {
      convertir('50', KGM, H87, [DENSIDAD_RESINA, PESO_LINEAL]);
      fail('deberia haber fallado');
    } catch (e: any) {
      expect(e.message).toContain('Pieza');
      expect(e.message).toContain('Captura');
      // NO debe hablar de volumen ni de longitud, que es lo que habia a mano.
      expect(e.message).not.toMatch(/VOLUMEN|LONGITUD/);
    }
  });

  it('un factor que no corresponde al par de magnitudes se rechaza', () => {
    expect(() =>
      convertirConEquivalencia('50', KGM, H87, DENSIDAD_RESINA),
    ).toThrow(ConversionImposible);
  });

  it('factor cero no convierte', () => {
    const cero: Equivalencia = { magnitudDe: 'MASA', magnitudA: 'PIEZA', factor: '0' };
    expect(() => convertirConEquivalencia('50', KGM, H87, cero)).toThrow(ConversionImposible);
  });

  it('texto que no es numero se rechaza', () => {
    expect(() => convertirMismaMagnitud('mucho', KGM, GRM)).toThrow(ConversionImposible);
    expect(() => convertirMismaMagnitud('', KGM, GRM)).toThrow(ConversionImposible);
  });
});

describe('validador de orden de magnitud', () => {
  it('un gramaje correcto pasa', () => {
    const a = revisarFactor('MASA', 'SUPERFICIE', '0.0368');
    expect(a.nivel).toBe('bien');
  });

  it('un gramaje MIL VECES mayor se señala', () => {
    const a = revisarFactor('MASA', 'SUPERFICIE', '36.8');
    expect(a.nivel).toBe('bien');   // 36.8 kg/m2 es una placa: legitimo
    const b = revisarFactor('MASA', 'SUPERFICIE', '36800');
    expect(b.nivel).toBe('revisar');
    expect(b.mensaje).toContain('gramaje');
    expect(b.mensaje).toContain('alto');
  });

  it('un gramaje mil veces MENOR se señala', () => {
    const a = revisarFactor('MASA', 'SUPERFICIE', '0.0000368');
    expect(a.nivel).toBe('revisar');
    expect(a.mensaje).toContain('bajo');
  });

  it('dice por cuanto esta desviado', () => {
    const a = revisarFactor('MASA', 'SUPERFICIE', '36800');
    expect(a.mensaje).toContain('368 veces');
  });

  it('deja guardar igual: avisa, no impide', () => {
    const a = revisarFactor('MASA', 'SUPERFICIE', '36800');
    expect(a.mensaje).toContain('Puedes guardarlo igual');
  });

  it('una densidad normal pasa y una imposible se señala', () => {
    expect(revisarFactor('MASA', 'VOLUMEN', '0.92').nivel).toBe('bien');
    expect(revisarFactor('MASA', 'VOLUMEN', '1').nivel).toBe('bien');     // agua
    expect(revisarFactor('MASA', 'VOLUMEN', '13.5').nivel).toBe('bien');  // mercurio
    expect(revisarFactor('MASA', 'VOLUMEN', '920').nivel).toBe('revisar'); // g/L en vez de kg/L
  });

  it('el peso de un tornillo pasa', () => {
    expect(revisarFactor('MASA', 'PIEZA', '0.0035').nivel).toBe('bien');
  });

  it('factor cero o negativo se rechaza', () => {
    expect(revisarFactor('MASA', 'PIEZA', '0').nivel).toBe('revisar');
    expect(revisarFactor('MASA', 'PIEZA', '-1').nivel).toBe('revisar');
  });

  it('texto basura se rechaza sin reventar', () => {
    const a = revisarFactor('MASA', 'PIEZA', 'cero coma algo');
    expect(a.nivel).toBe('revisar');
  });

  it('LA COMPROBACION UTIL: dice cuanto pesaria la pieza', () => {
    const a = revisarFactor('MASA', 'SUPERFICIE', '0.0368',
      { cantidad: '0.24', unidad: 'm2', nombre: 'bolsa' });
    expect(a.comprobacion).toContain('bolsa');
    expect(a.comprobacion).toContain('0.008832');
    expect(a.comprobacion).toContain('8.83');     // los gramos, que es lo legible
  });

  it('con el factor equivocado, la comprobacion lo canta', () => {
    const malo = revisarFactor('MASA', 'SUPERFICIE', '36.8',
      { cantidad: '0.24', unidad: 'm2', nombre: 'bolsa' });
    // 8.83 kg por bolsa: nadie firma eso
    expect(malo.comprobacion).toContain('8.832 kg');
  });

  it('un par de magnitudes sin rango definido no estorba', () => {
    const a = revisarFactor('ENERGIA', 'PIEZA', '0.5');
    expect(a.nivel).toBe('bien');
  });

  it('PERO el cero se rechaza aunque no haya rango que lo cace', () => {
    /* Nace del sabotaje S81: con `f < 0` en vez de `f <= 0`, el cero pasaba el
     * primer filtro. Para MASA->PIEZA lo frenaba el rango de cordura, asi que
     * la prueba no se enteraba. En un par SIN rango no hay nada debajo: el
     * cero entraba y dividir entre cero revienta al costear. */
    expect(revisarFactor('ENERGIA', 'PIEZA', '0').nivel).toBe('revisar');
    expect(revisarFactor('ENERGIA', 'PIEZA', '0.0').nivel).toBe('revisar');
    expect(revisarFactor('TIEMPO', 'ENERGIA', '0').nivel).toBe('revisar');
    // Y uno valido en el mismo par sigue pasando.
    expect(revisarFactor('ENERGIA', 'PIEZA', '0.000001').nivel).toBe('bien');
  });
});

describe('ayudas de calculo de los casos reales', () => {
  it('gramaje de calibre 40 micras y densidad 0.92', () => {
    // 1 m2 a 0.04 mm = 40 cm3 ; x 0.92 = 36.8 g = 0.0368 kg/m2
    expect(gramajeDeCalibre('0.04', '0.92')).toBe('0.0368');
  });

  it('el calibre en micras mal puesto da un numero mil veces mayor', () => {
    // Si alguien captura 40 en vez de 0.04
    expect(gramajeDeCalibre('40', '0.92')).toBe('36.8');
  });

  it('un litro de gas LP son 6.915024 kWh termicos', () => {
    // 0.54 kg/L x (46.1 MJ/kg / 3.6) = 6.915
    const r = energiaPorLitro('0.54', '46.1');
    expect(Number(r)).toBeCloseTo(6.915, 3);
  });

  it('el diesel rinde mas por litro que el LP', () => {
    const lp = Number(energiaPorLitro('0.54', '46.1'));
    const diesel = Number(energiaPorLitro('0.832', '45.5'));
    expect(diesel).toBeGreaterThan(lp);
  });
});

describe('aritmetica decimal: por que no se usa number', () => {
  const { aEntero, aTexto, mul, div } = _interno;

  it('0.1 + 0.2 en decimal exacto da 0.3', () => {
    expect(aTexto(aEntero('0.1') + aEntero('0.2'))).toBe('0.3');
    expect(0.1 + 0.2).not.toBe(0.3);      // por contraste
  });

  it('acepta notacion cientifica', () => {
    expect(aTexto(aEntero('2.5e-7'), 12)).toBe('0.00000025');
    expect(aTexto(aEntero('1e3'))).toBe('1000');
  });

  it('redondea medio hacia arriba', () => {
    expect(aTexto(aEntero('0.125'), 2)).toBe('0.13');
    expect(aTexto(aEntero('0.124'), 2)).toBe('0.12');
  });

  it('el redondeo que arrastra el entero', () => {
    expect(aTexto(aEntero('0.999'), 2)).toBe('1');
    expect(aTexto(aEntero('9.996'), 2)).toBe('10');
  });

  it('division entre cero se rechaza', () => {
    expect(() => div(aEntero('1'), aEntero('0'))).toThrow(ConversionImposible);
  });

  it('multiplicar y dividir por lo mismo devuelve el original', () => {
    const q = aEntero('13850');
    expect(aTexto(div(mul(q, aEntero('0.0035')), aEntero('0.0035')), 4)).toBe('13850');
  });
});
