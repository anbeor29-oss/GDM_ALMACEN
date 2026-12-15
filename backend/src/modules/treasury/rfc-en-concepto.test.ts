/**
 * Leer el RFC que el banco ya escribió, sin inventar ninguno.
 *
 * La línea que estas pruebas defienden es la de la especificación §3.2: «nunca
 * inventarlo ni asignar el RFC de la empresa por defecto». Un RFC equivocado es
 * peor que ninguno, porque la regla de seguridad del cotejo lo trata como
 * prueba y descarta emparejamientos buenos (o acepta malos) creyendo que sabe.
 */
import { rfcContraparteDeConcepto, rfcsEnTexto } from './rfc-en-concepto';

const PROPIO = 'GHC1707275Y0';
const sacar = (txt: string) => rfcContraparteDeConcepto(txt, PROPIO);

describe('lo que SÍ es un RFC', () => {
  it('lo saca de un SPEI real', () => {
    expect(sacar('SPEI RECIBIDO BANORTE / PIN010101AA1 / PINTURAS DILAN SA DE CV / REF 4471'))
      .toBe('PIN010101AA1');
  });

  it('acepta el de una persona moral (3 letras)', () => {
    expect(sacar('TRASPASO A ABC950612TY8')).toBe('ABC950612TY8');
  });

  it('acepta el de una persona física (4 letras)', () => {
    expect(sacar('PAGO BEOA730829LJ0 ANTONIO BERNAL')).toBe('BEOA730829LJ0');
  });

  it('acepta Ñ y & en la razón social', () => {
    expect(sacar('DEP MUÑ970101AB2')).toBe('MUÑ970101AB2');
    expect(sacar('DEP A&M970101AB2')).toBe('A&M970101AB2');
  });

  it('da igual que venga en minúsculas', () => {
    expect(sacar('spei recibido pin010101aa1 pinturas')).toBe('PIN010101AA1');
  });
});

describe('lo que NO es un RFC, y por qué', () => {
  it('un número largo cualquiera no cuela', () => {
    expect(sacar('REFERENCIA 123456789012 PAGO')).toBeNull();
  });

  it('los seis dígitos tienen que ser una FECHA', () => {
    /* Es lo que separa un RFC de un folio con letras delante. */
    expect(sacar('FOLIO ABC991312AB1')).toBeNull();   // mes 13
    expect(sacar('FOLIO ABC990032AB1')).toBeNull();   // día 32
    expect(sacar('FOLIO ABC990230AB1')).toBeNull();   // 30 de febrero
    expect(sacar('FOLIO ABC990229AB1')).toBe('ABC990229AB1'); // 29 de febrero: pasa
  });

  it('no se queda con el RFC de la PROPIA empresa', () => {
    /* En un SPEI recibido el banco escribe los dos lados. Quedarse con el
     * nuestro convertiría la regla de seguridad en un generador de desempates
     * falsos: coincidiría con todo. */
    expect(sacar(`SPEI DE ${PROPIO} GRUPO HCGM`)).toBeNull();
  });

  it('con los dos lados, se queda con el de la contraparte', () => {
    expect(sacar(`SPEI ${PROPIO} RECIBE DE PIN010101AA1 PINTURAS`)).toBe('PIN010101AA1');
  });

  it('descarta los genéricos del SAT', () => {
    /* XAXX no identifica a nadie: usarlo para desempatar sería peor que nada. */
    expect(sacar('VENTA PUBLICO GENERAL XAXX010101000')).toBeNull();
    expect(sacar('PAGO EXTRANJERO XEXX010101000')).toBeNull();
  });

  it('con DOS contrapartes distintas, no elige: deja vacío', () => {
    /* No se puede saber cuál es la contraparte, y elegir una al azar es
     * exactamente lo que la especificación prohíbe. */
    expect(sacar('TRASPASO PIN010101AA1 A WAL970102AB3')).toBeNull();
  });

  it('el mismo RFC repetido sí cuenta como uno', () => {
    expect(sacar('PAGO PIN010101AA1 FACTURA DE PIN010101AA1')).toBe('PIN010101AA1');
  });

  it('un concepto vacío no revienta', () => {
    expect(sacar('')).toBeNull();
    expect(rfcContraparteDeConcepto(null, PROPIO)).toBeNull();
    expect(rfcContraparteDeConcepto(undefined, null)).toBeNull();
  });

  it('no parte un texto más largo por la mitad', () => {
    /* `ABCPIN010101AA1X` no contiene un RFC: contiene otra cosa. */
    expect(sacar('REFABCPIN010101AA1XYZ')).toBeNull();
  });
});

describe('rfcsEnTexto devuelve todos', () => {
  it('con su posición', () => {
    const r = rfcsEnTexto('DE PIN010101AA1 PARA WAL970102AB3');
    expect(r.map((x) => x.rfc)).toEqual(['PIN010101AA1', 'WAL970102AB3']);
    expect(r[0].desde).toBeLessThan(r[1].desde);
  });

  it('se puede llamar dos veces seguidas con el mismo resultado', () => {
    /* La expresión regular es global y lleva estado (`lastIndex`): si no se
     * reinicia, la segunda llamada empieza a mitad del texto y devuelve otra
     * cosa. Es un fallo que sólo aparece en la segunda factura. */
    const t = 'DE PIN010101AA1 PARA WAL970102AB3';
    expect(rfcsEnTexto(t)).toEqual(rfcsEnTexto(t));
  });
});
