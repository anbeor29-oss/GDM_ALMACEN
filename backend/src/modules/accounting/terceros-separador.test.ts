/**
 * El código de un tercero nuevo sigue la estructura que YA tiene el catálogo.
 *
 * REGLA DE ORO del documento del normalizador: NEXO no inventa cuentas; aprende
 * el catálogo y CONTINÚA su estructura. El separador es parte de esa estructura.
 *
 * El caso que lo destapó: el catálogo del SAT se escribe con PUNTOS —101,
 * 105.01, 105.02— y el cliente nuevo salía `105-01-001`, con guion, entre 684
 * cuentas con punto. La jerarquía quedaba bien y el catálogo revuelto. Pasaba
 * incluso con la máscara de puntos bien configurada, porque ese camino nunca la
 * miraba.
 */
import { codigoSiguienteTercero } from './catalogo-terceros.service';

const sig = (codigo: string, mascara: string | null, usados: string[] = []) =>
  codigoSiguienteTercero({ codigo }, mascara, new Set(usados));

describe('el separador sale del catálogo, no se inventa', () => {
  it('catálogo del SAT con PUNTOS: el hijo de 105.01 es 105.01.001', () => {
    /* Es el caso real: 684 cuentas con punto y ninguna con guion. */
    expect(sig('105.01', '#-##-##-###')).toBe('105.01.001');
  });

  it('y con la máscara de puntos configurada, igual', () => {
    expect(sig('105.01', '###.##.###')).toBe('105.01.001');
  });

  it('catálogo con GUIONES: el hijo de 1-10-25-000 es 1-10-25-001', () => {
    expect(sig('1-10-25-000', '#-##-##-###')).toBe('1-10-25-001');
  });

  it('catálogo en DÍGITOS PELADOS: el hijo también va pelado', () => {
    /* Cada catálogo consistente consigo mismo. Meterle un separador a uno que
     * nunca lo tuvo sería el mismo error al revés. */
    expect(sig('11025000', '#-##-##-###')).toBe('11025001');
  });
});

describe('lo que NO cambió', () => {
  it('sigue rellenando el primer hueco libre, no el siguiente al mayor', () => {
    expect(sig('105.01', '###.##.###', ['105.01.001', '105.01.003'])).toBe('105.01.002');
  });

  it('un control mal formado sigue dando el prefijo correcto', () => {
    /* `11025001-076` es el formato viejo con un segmento de más. El prefijo
     * que importa son los 5 primeros dígitos. */
    expect(sig('11025001-076', '#-##-##-###')).toBe('1-10-25-001');
  });

  it('nunca pone un segmento de más', () => {
    expect(sig('105.01', '###.##.###')).not.toMatch(/\.\d+\.\d+\.\d+/);
  });
});

