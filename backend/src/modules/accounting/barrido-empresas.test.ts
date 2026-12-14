/**
 * La lista de empresas del normalizador.
 *
 * Lo que importa aquí no es el orden por el orden: es que la lista NO ESCONDA
 * empresas. Una lista que deja fuera a las que «no aplican» obliga a adivinar
 * si la empresa que falta está bien o es que nadie la miró.
 */
import { inicialDe } from './normalizador-catalogo.service';

describe('la letra bajo la que cae cada empresa', () => {
  it('es la primera letra del nombre', () => {
    expect(inicialDe('GRUPO HCGM')).toBe('G');
  });

  it('quita el acento: DEMOSTRACIÓN va en la D', () => {
    expect(inicialDe('ÁLVAREZ Y ASOCIADOS')).toBe('A');
    expect(inicialDe('Óscar Pérez')).toBe('O');
  });

  it('la Ñ tiene su propia letra, no se vuelve N', () => {
    /* En español la Ñ es una letra, no una N con algo encima. */
    expect(inicialDe('ÑANDÚ SA DE CV')).toBe('Ñ');
  });

  it('ignora los espacios de adelante', () => {
    expect(inicialDe('   ZAPATERIA')).toBe('Z');
  });

  it('lo que no es letra cae en «#»', () => {
    /* Si no, cada símbolo inventaría su propia sección en el abecedario. */
    expect(inicialDe('3M MEXICO')).toBe('#');
    expect(inicialDe('@RROBA')).toBe('#');
    expect(inicialDe('')).toBe('#');
  });

  it('minúsculas y mayúsculas caen en la misma letra', () => {
    expect(inicialDe('grupo hcgm')).toBe(inicialDe('GRUPO HCGM'));
  });
});

describe('el orden alfabético del español', () => {
  const ordenar = (xs: string[]) =>
    [...xs].sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base', numeric: true }));

  it('pone los acentos donde van, no al final', () => {
    expect(ordenar(['ZETA', 'ÁLVAREZ', 'BERNAL'])).toEqual(['ÁLVAREZ', 'BERNAL', 'ZETA']);
  });

  it('la Ñ va entre la N y la O', () => {
    expect(ordenar(['OLMOS', 'ÑANDU', 'NAVA'])).toEqual(['NAVA', 'ÑANDU', 'OLMOS']);
  });

  it('cuenta los números como números', () => {
    /* Sin `numeric`, «EMPRESA 10» se cuela antes de «EMPRESA 9». */
    expect(ordenar(['EMPRESA 10', 'EMPRESA 9'])).toEqual(['EMPRESA 9', 'EMPRESA 10']);
  });
});
