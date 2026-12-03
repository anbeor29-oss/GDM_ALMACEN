/**
 * De qué cuenta puede colgar una subcuenta, y cómo se escribe su código.
 *
 * El alta de un proveedor nuevo proponía «2-10-05-153» bajo «21005000» —el
 * primer hueco libre, correcto— y la MISMA función lo rechazaba enseguida:
 * «no cuelga de 21005000». El padre guarda su código sin separadores, así que
 * la comprobación no tenía por dónde partirlo en segmentos y caía al prefijo
 * literal: «21005153» no empieza con «21005000», porque el padre trae «000» al
 * final y el hijo «153».
 *
 * Son dos reglas chicas y sueltas a propósito: generar el número y aceptarlo
 * vivían separadas, y por eso pudieron contradecirse sin que nada avisara.
 */
import { puedeColgar, comoElCatalogo } from './catalogo.service';
import { MASCARA_DEFAULT } from './mascara-cuenta';

const M = MASCARA_DEFAULT;   // '#-##-##-###'

describe('puedeColgar', () => {
  it('acepta al hijo aunque el catálogo guarde los códigos SIN separadores', () => {
    // El caso que reventaba en pantalla.
    expect(puedeColgar('2-10-05-153', '21005000', M)).toBe(true);
    expect(puedeColgar('21005153', '21005000', M)).toBe(true);
  });

  it('acepta al hijo con separadores de los dos lados', () => {
    expect(puedeColgar('1-10-25-001', '1-10-25-000', M)).toBe(true);
  });

  it('NO deja colgar de otro padre', () => {
    // Mismo nivel, distinto mayor: 1-10-26-001 no es hijo de 1-10-25-000.
    expect(puedeColgar('11026001', '11025000', M)).toBe(false);
    // Y menos cambiar de rubro: un pasivo colgando de un activo.
    expect(puedeColgar('21005153', '11025000', M)).toBe(false);
  });

  it('acepta al hermano cuando el catálogo NO cuadra con la máscara', () => {
    /* Catálogo de 9 dígitos con la máscara de la empresa en 8: la comparación
     * por máscara no aplica y la de segmentos no tiene separadores por donde
     * partir. Queda el prefijo SIGNIFICATIVO del padre —«11025», sin sus ceros
     * finales—, que es lo que de verdad comparten padre e hijo. */
    expect(puedeColgar('110252193', '110250000', M)).toBe(true);
    // Mismo largo, otra familia: sigue fuera.
    expect(puedeColgar('110262193', '110250000', M)).toBe(false);
    // Otro largo: no es hermano de éstas.
    expect(puedeColgar('11025219', '110250000', M)).toBe(false);
  });

  it('el mayor no cuelga de su propia subcuenta', () => {
    expect(puedeColgar('21005000', '21005153', M)).toBe(false);
  });

  it('acepta al hijo de un padre ABREVIADO (catálogo del SAT)', () => {
    const S = '###-##-###';
    expect(puedeColgar('201-01-001', '201-01', S)).toBe(true);
    expect(puedeColgar('201-01', '201', S)).toBe(true);
    expect(puedeColgar('201-01-001', '202-01', S)).toBe(false);   // otro mayor
  });

  /* Que un código IGUAL al del padre pase por aquí no es un hueco: lo detiene el
   * UNIQUE del catálogo, con un error que además dice lo que pasa («el código ya
   * existe»). Esta función decide de QUIÉN cuelga, no si ya está ocupado. */
});

describe('comoElCatalogo', () => {
  it('sin separadores en el catálogo, el hijo también va sin ellos', () => {
    // Un catálogo con «21005001» y «2-10-05-002» mezclados rompe las búsquedas
    // por código exacto, que es como el motor halla la cuenta de un CFDI.
    expect(comoElCatalogo('2-10-05-153', '21005000', M)).toBe('21005153');
  });

  it('con separadores en el catálogo, se respetan', () => {
    expect(comoElCatalogo('1-10-25-001', '1-10-25-000', M)).toBe('1-10-25-001');
  });

  it('manda el CATÁLOGO, no cómo venga escrito el código', () => {
    // Guardar «11025001» junto a sus hermanas «1-10-25-00X» es justo la mezcla que
    // esta regla existe para evitar: se escribe como ellas.
    expect(comoElCatalogo('11025001', '1-10-25-000', M)).toBe('1-10-25-001');
  });

  it('un catálogo ABREVIADO (el del SAT) se sigue escribiendo abreviado', () => {
    const S = '###-##-###';
    // El hermano «201.01» dice las dos cosas: punto, y sin los ceros del final.
    expect(comoElCatalogo('201-01-001', '201.01', S)).toBe('201.01.001');
    expect(comoElCatalogo('201-02-000', '201.01', S)).toBe('201.02');
    // Pero nunca se recorta por debajo de su propio último segmento significativo.
    expect(comoElCatalogo('201-02-003', '201.01', S)).toBe('201.02.003');
  });
});
