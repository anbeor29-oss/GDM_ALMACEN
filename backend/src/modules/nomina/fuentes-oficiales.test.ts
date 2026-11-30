/**
 * Lectura de las fuentes oficiales: CONASAMI y el Anexo 8 de la RMF.
 *
 * El texto de CONASAMI de estas pruebas es el **real**, sacado del PDF de 2026
 * que publica gob.mx. No es un ejemplo inventado: si el formato cambia, estas
 * pruebas se caen, que es justo lo que se quiere.
 *
 * Lo que más importa aquí no es que lea bien, sino que **se niegue a leer mal**.
 * Una cifra fiscal equivocada que entró sola es peor que un campo vacío: el
 * vacío se ve, el número no.
 */
import { leerTablaConasami, leerTarifaArt96, enlaceDelAnio } from './fuentes-oficiales.service';

/* Tal como lo entrega pdf-parse sobre el PDF oficial de 2026. */
const CONASAMI_2026 = `
Vigentes a partir del 1º de enero de 2026


Área geográfica
Pesos diarios Porcentaje Pesos diarios Porcentaje
Monto vigente
2025
Monto Independiente de
Recuperación (MIR)
Aumento por fijación
Monto vigente
2026
Incremento total
Zona del Salario Mínimo General
$278.80 $17.01 6.5% $315.04 13.0%
Zona Libre de la Frontera Norte
$419.88 $0.00 5.0% $440.87 5.0%

No. Profesiones, oficios y trabajos especiales ZLFN* ZSMG**
1 Albañilería, oficial de $440.87 $363.44
2 Boticas, farmacias y droguería, dependiente(a) de mostrador en
$440.87
$321.26
`;

describe('CONASAMI — los dos salarios del año', () => {
  it('lee los montos VIGENTES, no los del año anterior', () => {
    const r = leerTablaConasami(CONASAMI_2026);
    expect(r.general).toBe(315.04);
    expect(r.frontera).toBe(440.87);
  });

  it('NO confunde el renglón de la zona con el de abajo', () => {
    // Fue el error real al escribirlo: mirar «los 200 caracteres que siguen»
    // se comía el renglón de la frontera y leía 440.87 como salario general.
    const r = leerTablaConasami(CONASAMI_2026);
    expect(r.general).not.toBe(440.87);
  });

  it('NO se mete a la tabla de profesiones', () => {
    // El otro lado del mismo error: la frontera terminaba leyendo el salario
    // de un albañil (363.44).
    const r = leerTablaConasami(CONASAMI_2026);
    expect(r.frontera).not.toBe(363.44);
  });

  it('saca el año que declara el PROPIO documento', () => {
    expect(leerTablaConasami(CONASAMI_2026).anioDeclarado).toBe(2026);
  });

  it('guarda la evidencia de dónde salió cada cifra', () => {
    const r = leerTablaConasami(CONASAMI_2026);
    expect(r.evidencia).toContain('315.04');
    expect(r.evidencia).toContain('440.87');
  });

  it('si la frontera saliera menor que el general, NO propone nada', () => {
    const volteado = CONASAMI_2026
      .replace('$315.04 13.0%', '$515.04 13.0%');   // general por encima de la frontera
    expect(() => leerTablaConasami(volteado)).toThrow(/voltead/i);
  });

  it('con un PDF que no es el de CONASAMI, lo dice', () => {
    expect(() => leerTablaConasami('Cualquier otro documento sin las zonas.'))
      .toThrow(/No encontré/i);
  });

  it('con la etiqueta pero sin importe, avisa que cambió el formato', () => {
    expect(() => leerTablaConasami('Zona del Salario Mínimo General\nsin cifras aquí'))
      .toThrow(/formato del PDF cambió/i);
  });
});

describe('CONASAMI — el enlace del año en la página', () => {
  const html = `
    <a href="/cms/uploads/attachment/file/960832/Tabla_de_Salarios_M_nimos_2025.pdf">2025</a>
    <a href="/cms/uploads/attachment/file/1041076/Tabla_de_Salarios_M_nimos_2026.pdf">2026</a>`;

  it('encuentra el del año pedido y lo vuelve absoluto', () => {
    expect(enlaceDelAnio(html, 2026)).toBe(
      'https://www.gob.mx/cms/uploads/attachment/file/1041076/Tabla_de_Salarios_M_nimos_2026.pdf');
  });

  it('distingue un año de otro', () => {
    expect(enlaceDelAnio(html, 2025)).toContain('2025.pdf');
  });

  it('si el año no está publicado, devuelve null (no el más parecido)', () => {
    expect(enlaceDelAnio(html, 2027)).toBeNull();
  });
});

/* La tarifa mensual vigente en 2026 (Anexo 8 de la RMF), tal como la trae el
 * sistema ya cotejada contra el DOF. Sirve de molde del formato del PDF. */
const ANEXO8 = `
Tarifa aplicable durante 2026, para el cálculo de los pagos provisionales mensuales.
Límite inferior Límite superior Cuota fija Por ciento
0.01 844.59 0.00 1.92
844.60 7,168.51 16.22 6.40
7,168.52 12,598.02 420.95 10.88
12,598.03 14,644.64 1,011.68 16.00
14,644.65 17,533.64 1,339.14 17.92
17,533.65 35,362.83 1,856.84 21.36
35,362.84 55,736.68 5,665.16 23.52
55,736.69 106,410.50 10,457.09 30.00
106,410.51 141,880.66 25,659.23 32.00
141,880.67 425,641.99 37,009.69 34.00
425,642.00 En adelante 133,488.54 35.00
`;

describe('Anexo 8 — la tarifa del Art. 96', () => {
  it('lee los once renglones', () => {
    expect(leerTarifaArt96(ANEXO8)).toHaveLength(11);
  });

  it('el primero arranca en 0.01 y el último queda abierto', () => {
    const t = leerTarifaArt96(ANEXO8);
    expect(t[0]).toEqual({ limite_inferior: 0.01, limite_superior: 844.59, cuota_fija: 0, porcentaje: 1.92 });
    expect(t[10].limite_superior).toBeNull();
    expect(t[10].porcentaje).toBe(35);
    expect(t[10].cuota_fija).toBe(133488.54);
  });

  it('quita las comas de los miles', () => {
    const t = leerTarifaArt96(ANEXO8);
    expect(t[1].limite_superior).toBe(7168.51);
    expect(t[9].limite_superior).toBe(425641.99);
  });

  it('RECHAZA una tarifa a medias en vez de entregarla incompleta', () => {
    // Sin el último renglón, la tarifa no cierra: el ISR de los sueldos altos
    // saldria mal y nadie lo notaria.
    const truncada = ANEXO8.split('\n').slice(0, -2).join('\n');
    expect(() => leerTarifaArt96(truncada)).toThrow(/tarifa completa y coherente/i);
  });

  it('RECHAZA renglones desordenados', () => {
    const revuelta = ANEXO8.replace('844.60 7,168.51 16.22 6.40', '100.00 200.00 999.00 90.00');
    expect(() => leerTarifaArt96(revuelta)).toThrow(/tarifa completa y coherente/i);
  });

  it('con un PDF escaneado (sin texto), lo dice en vez de devolver vacío', () => {
    expect(() => leerTarifaArt96('')).toThrow(/foto escaneada/i);
  });
});
