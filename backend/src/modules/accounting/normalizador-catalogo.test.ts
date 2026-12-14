/**
 * NORMALIZADOR — Etapa 2: la deducción de la máscara.
 *
 * Lo que se prueba es que NEXO aprenda la estructura del catálogo en vez de
 * imponerle una. Los casos salen del documento (§8) y del catálogo REAL de la
 * base local: 684 cuentas del SAT escritas con punto, ninguna con guion.
 */
import { deducirMascara, revisarCodigo } from './normalizador-catalogo.service';

/** El catálogo del SAT como viene de verdad: niveles 1 y 2, con punto. */
const SAT = [
  '101', '101.01', '102', '102.01', '102.02', '103', '103.01', '103.02',
  '104', '104.01', '105', '105.01', '105.02', '107', '107.01',
  '201', '201.01', '201.02', '209', '209.01', '301', '301.01',
  '401', '401.01', '601', '601.01', '601.02',
];

describe('deducir la máscara del catálogo del SAT (puntos)', () => {
  const m = deducirMascara(SAT);

  it('ve el punto, no el guion', () => {
    expect(m.separador).toBe('.');
  });

  it('deduce ###.##', () => {
    expect(m.mascara).toBe('###.##');
  });

  it('con certeza total: todas las cuentas encajan', () => {
    expect(m.certeza).toBe(1);
    expect(m.confiable).toBe(true);
  });

  it('las de nivel 1 (101) NO son irregulares: son la abreviatura', () => {
    /* Es el error más fácil de cometer: marcar 684 cuentas como «sin
     * separador» porque `101` no lleva punto. */
    expect(revisarCodigo({ id: 'x', codigo: '101', nombre: 'Caja' }, m)).toBeNull();
  });
});

describe('deducir con auxiliares de tercer nivel', () => {
  const m = deducirMascara([...SAT, '105.01.001', '105.01.002', '105.01.003', '201.01.001']);

  it('ve el tercer segmento aunque sea minoría', () => {
    /* 4 auxiliares contra 27 cuentas: si se contara la moda sobre TODO el
     * catálogo, el tercer segmento desaparecería. */
    expect(m.mascara).toBe('###.##.###');
  });
});

describe('deducir la máscara con guiones', () => {
  const m = deducirMascara([
    '1', '1-10', '1-10-25', '1-10-25-000', '1-10-25-001', '1-10-25-002',
    '2', '2-01', '2-01-01', '2-01-01-000', '4-01-01-000', '6-01-01-000',
  ]);

  it('deduce #-##-##-###', () => {
    expect(m.mascara).toBe('#-##-##-###');
    expect(m.separador).toBe('-');
  });
});

describe('la regla de la incertidumbre', () => {
  it('con muy pocas cuentas NO deduce nada', () => {
    const m = deducirMascara(['101', '102']);
    expect(m.mascara).toBeNull();
    expect(m.confiable).toBe(false);
  });

  it('un catálogo que mezcla dos estructuras NO es confiable', () => {
    /* Mitad con punto de 3+2, mitad con guion de 1+2+2+3. Deduzca lo que
     * deduzca, no puede explicar el catálogo, y entonces no debe diagnosticar:
     * señalaría como irregular la mitad legítima. */
    const m = deducirMascara([
      '101', '101.01', '102.01', '103.01', '104.01', '105.01',
      '1-10-25-001', '1-10-25-002', '2-01-01-003', '2-01-01-004', '4-01-01-005', '6-01-01-006',
    ]);
    expect(m.confiable).toBe(false);
    expect(m.certeza).toBeLessThan(0.9);
  });
});

describe('§8 Caso B · dígitos pegados', () => {
  const m = deducirMascara(SAT);

  it('detecta 10501 en un catálogo de puntos y propone 105.01', () => {
    const h = revisarCodigo({ id: 'x', codigo: '10501', nombre: 'Clientes' }, m)!;
    expect(h.clase).toBe('SIN_SEPARADOR');
    expect(h.propuesta).toBe('105.01');
    expect(h.certeza).toBe('ALTA');
  });

  it('NO propone nada cuando un segmento quedaria A MEDIAS', () => {
    /* `1050` contra ###.##: el primer segmento sale entero (105) y el segundo
     * se queda con un digito. Completarlo seria inventar el otro, y truncar
     * seria perder una cuenta: las dos cosas cambian a QUE cuenta apunta el
     * codigo. Mejor decir que no se sabe. */
    const h = revisarCodigo({ id: 'x', codigo: '1050', nombre: '?' }, m)!;
    expect(h.clase).toBe('SIN_SEPARADOR');
    expect(h.propuesta).toBeNull();
    expect(h.certeza).toBe('MEDIA');
  });

  it('NO propone nada cuando el largo admite varias lecturas', () => {
    /* 7 dígitos contra ###.## (5) y ###.##.### (si existiera, 8): ninguna
     * lectura completa cuadra. Elegir una partiría la cuenta a ciegas. */
    const h = revisarCodigo({ id: 'x', codigo: '1050123', nombre: '?' }, m)!;
    expect(h.propuesta).toBeNull();
    expect(h.certeza).toBe('MEDIA');
    expect(h.explicacion).toMatch(/a ciegas|no cuadra/i);
  });
});

describe('separador mezclado', () => {
  const m = deducirMascara(SAT);

  it('detecta un guion metido en un catálogo de puntos', () => {
    /* El defecto real que tenía la numeración de terceros. */
    const h = revisarCodigo({ id: 'x', codigo: '105-01', nombre: 'Clientes' }, m)!;
    expect(h.clase).toBe('SEPARADOR_DISTINTO');
    expect(h.propuesta).toBe('105.01');
  });
});

describe('§8 Caso C · segmento de más', () => {
  const m = deducirMascara(SAT);

  it('lo detecta pero NO propone quitarlo', () => {
    /* Puede ser un nivel de detalle que el contribuyente usa a propósito. */
    const h = revisarCodigo({ id: 'x', codigo: '105.01.001', nombre: 'Un cliente' }, m)!;
    expect(h.clase).toBe('SEGMENTO_DE_MAS');
    expect(h.propuesta).toBeNull();
  });
});

describe('ancho que no cuadra', () => {
  const m = deducirMascara(SAT);

  it('detecta un segmento con dígitos de más', () => {
    const h = revisarCodigo({ id: 'x', codigo: '105.0001', nombre: '?' }, m)!;
    expect(h.clase).toBe('ANCHO_DISTINTO');
  });
});

describe('lo que NO se marca', () => {
  const m = deducirMascara(SAT);

  it('una cuenta correcta no produce hallazgo', () => {
    expect(revisarCodigo({ id: 'x', codigo: '105.01', nombre: 'Clientes' }, m)).toBeNull();
  });

  it('tampoco una cuenta nueva bien numerada', () => {
    expect(revisarCodigo({ id: 'x', codigo: '601.99', nombre: 'Otros' }, m)).toBeNull();
  });
});
