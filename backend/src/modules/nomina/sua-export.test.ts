/**
 * Pruebas del motor de archivos para el SUA.
 *
 * Los casos de abajo no son salidas copiadas del código: las longitudes y las
 * escalas se midieron contra la base del SUA 3.7.1 en producción y sus propios
 * .txt exportados (los créditos cuadraron 21 de 21). Los datos personales son
 * inventados; lo que se prueba es el formato.
 */
import {
  asegLinea, afilLinea, movtLinea, credLinea, nombreSua,
  sexoDesdeCurp, entidadDesdeCurp, valorDescuentoSua, validarArchivoSua,
  generarAltas, digitoVerificadorNss, nssValido, TrabajadorSua,
} from './sua-export';

const trabajador: TrabajadorSua = {
  registroPatronal: 'Z9999999999',
  nss: '01999999905',
  rfc: 'PEGJ850315HN1',
  curp: 'PEGJ850315HASRRN08',
  apellidoPaterno: 'PEREZ',
  apellidoMaterno: 'GARCIA',
  nombre: 'JUAN CARLOS',
  fechaAlta: '2026-01-16',
  sbc: 185.91,
  codigoPostal: '20310',
  fechaNacimiento: '1985-03-15',
};

describe('longitudes de renglón', () => {
  it('Aseg.txt mide 168, Afil.txt 80, Movt.txt 49 y Cred.txt 52', () => {
    expect(asegLinea(trabajador)).toHaveLength(168);
    expect(afilLinea(trabajador)).toHaveLength(80);
    expect(movtLinea({ registroPatronal: 'Z9999999999', nss: '01999999905', tipo: 'BAJA', fecha: '2026-02-28' }))
      .toHaveLength(49);
    expect(credLinea({
      registroPatronal: 'Z9999999999', nss: '01999999905', numCredito: '0122000615',
      tipo: 'INICIO', fecha: '2022-02-04', tipoDescuento: 'cuota_fija', valorDescuento: 1424.91,
    })).toHaveLength(52);
  });
});

describe('Aseg.txt', () => {
  const l = asegLinea(trabajador);

  it('pone registro patronal, NSS, RFC y CURP en su lugar', () => {
    expect(l.slice(0, 11)).toBe('Z9999999999');
    expect(l.slice(11, 22)).toBe('01999999905');
    expect(l.slice(22, 35)).toBe('PEGJ850315HN1');
    expect(l.slice(35, 53)).toBe('PEGJ850315HASRRN08');
  });

  it('escribe el nombre como PATERNO$MATERNO$NOMBRES', () => {
    expect(l.slice(53, 103).trimEnd()).toBe('PEREZ$GARCIA$JUAN CARLOS');
  });

  it('manda la fecha de alta en DDMMAAAA y el salario en centavos', () => {
    expect(l.slice(105, 113)).toBe('16012026');
    expect(l.slice(113, 120)).toBe('0018591');   // 185.91
  });

  it('deja el bloque del crédito en blanco cuando no hay crédito', () => {
    expect(l.slice(137, 147)).toBe(' '.repeat(10));  // número de crédito
    expect(l.slice(147, 164)).toBe('0'.repeat(17));  // fecha + tipo + valor
    expect(l.slice(164, 165)).toBe('0');             // pensionado
  });

  it('llena el bloque del crédito cuando lo trae el expediente', () => {
    const conCredito = asegLinea({
      ...trabajador,
      numCredito: '0107028664', tipoDescuento: 'vsm',
      valorDescuento: 8.51, fechaDescuento: '2020-01-01',
    });
    expect(conCredito.slice(137, 147)).toBe('0107028664');
    expect(conCredito.slice(147, 155)).toBe('01012020');
    expect(conCredito.slice(155, 156)).toBe('3');
    expect(conCredito.slice(156, 164)).toBe('00085100');
  });
});

describe('Afil.txt', () => {
  const l = afilLinea(trabajador);

  it('saca el CP y la fecha de nacimiento del expediente', () => {
    expect(l.slice(22, 27)).toBe('20310');
    expect(l.slice(27, 35)).toBe('15031985');
  });

  it('deduce la entidad de nacimiento del CURP', () => {
    expect(l.slice(35, 60)).toBe('AGUASCALIENTES'.padEnd(25, ' '));
    expect(l.slice(60, 62)).toBe('01');
  });

  it('deduce el sexo del CURP y respeta los valores por omisión', () => {
    expect(l.slice(62, 65)).toBe('000');  // UMF
    expect(l.slice(77, 78)).toBe('M');    // sexo
    expect(l.slice(78, 79)).toBe('0');    // tipo de salario: fijo
  });
});

describe('Movt.txt', () => {
  it('la baja va con tipo 02 y salario en ceros', () => {
    const l = movtLinea({
      registroPatronal: 'Z9999999999', nss: '01999999905',
      tipo: 'BAJA', fecha: '2026-04-29', sbc: 185.91,
    });
    expect(l.slice(22, 24)).toBe('02');
    expect(l.slice(24, 32)).toBe('29042026');
    expect(l.slice(32, 40)).toBe(' '.repeat(8));
    expect(l.slice(40, 49)).toBe('0'.repeat(9));
  });

  it('la modificación de salario va con tipo 07 y el salario en centavos', () => {
    const l = movtLinea({
      registroPatronal: 'Z9999999999', nss: '01999999905',
      tipo: 'MODIFICACION', fecha: '2026-01-01', sbc: 217.67,
    });
    expect(l.slice(22, 24)).toBe('07');
    expect(l.slice(40, 49)).toBe('000021767');
  });

  it('la falta va con tipo 11, sus días y sin salario', () => {
    // Verificado contra la base del SUA: los días van en 41-42 y el salario en 43-49.
    const l = movtLinea({
      registroPatronal: 'Z9999999999', nss: '01999999905',
      tipo: 'FALTA', fecha: '2026-04-20', dias: 5, sbc: 185.91,
    });
    expect(l).toHaveLength(49);
    expect(l.slice(22, 24)).toBe('11');
    expect(l.slice(32, 40)).toBe(' '.repeat(8));   // la falta no lleva folio
    expect(l.slice(40, 42)).toBe('05');            // días
    expect(l.slice(42, 49)).toBe('0'.repeat(7));   // y no lleva salario
  });

  it('la incapacidad va con tipo 12, folio y días', () => {
    // Caso real de la base: 14 días, folio OT814072, se escribe 140000000.
    const l = movtLinea({
      registroPatronal: 'Z9999999999', nss: '02169463128',
      tipo: 'INCAPACIDAD', fecha: '2025-02-12', dias: 14, folioIncapacidad: 'OT814072',
    });
    expect(l.slice(22, 24)).toBe('12');
    expect(l.slice(24, 32)).toBe('12022025');
    expect(l.slice(32, 40)).toBe('OT814072');
    expect(l.slice(40, 49)).toBe('140000000');
  });

  it('los días de la modificación van en cero, que es como el SUA los escribe', () => {
    const l = movtLinea({
      registroPatronal: 'Z9999999999', nss: '01999999905',
      tipo: 'MODIFICACION', fecha: '2026-01-01', sbc: 185.91,
    });
    expect(l.slice(40, 42)).toBe('00');
    expect(l.slice(42, 49)).toBe('0018591');
  });

  it('no deja pasar más de 99 días en el campo de dos posiciones', () => {
    const l = movtLinea({
      registroPatronal: 'Z9999999999', nss: '01999999905',
      tipo: 'INCAPACIDAD', fecha: '2026-01-01', dias: 140, folioIncapacidad: 'OT900001',
    });
    expect(l).toHaveLength(49);
    expect(l.slice(40, 42)).toBe('99');
  });

  it('el reingreso va con tipo 08', () => {
    const l = movtLinea({
      registroPatronal: 'Z9999999999', nss: '01999999905',
      tipo: 'REINGRESO', fecha: '2026-03-01', sbc: 292.54,
    });
    expect(l.slice(22, 24)).toBe('08');
    expect(l.slice(40, 49)).toBe('000029254');
  });
});

describe('Cred.txt', () => {
  const base = {
    registroPatronal: 'Z9999999999', nss: '01999999905', numCredito: '0122000615',
    fecha: '2022-02-04',
  } as const;

  it('la cuota fija lleva 3 decimales implícitos', () => {
    // Verificado contra la base: 1,424.91 se escribe 01424910.
    const l = credLinea({ ...base, tipo: 'INICIO', tipoDescuento: 'cuota_fija', valorDescuento: 1424.91 });
    expect(l.slice(22, 32)).toBe('0122000615');
    expect(l.slice(32, 34)).toBe('15');
    expect(l.slice(34, 42)).toBe('04022022');
    expect(l.slice(42, 43)).toBe('2');
    expect(l.slice(43, 51)).toBe('01424910');
    expect(l.slice(51, 52)).toBe('N');
  });

  it('el factor VSM lleva 4 decimales implícitos', () => {
    // Verificado contra la base: 8.51 se escribe 00085100.
    const l = credLinea({ ...base, tipo: 'SUSPENSION', tipoDescuento: 'vsm', valorDescuento: 8.51 });
    expect(l.slice(32, 34)).toBe('16');
    expect(l.slice(42, 43)).toBe('3');
    expect(l.slice(43, 51)).toBe('00085100');
  });

  it('distingue reinicio de modificación del valor', () => {
    const r = credLinea({ ...base, tipo: 'REINICIO', tipoDescuento: 'vsm', valorDescuento: 19.21 });
    const m = credLinea({ ...base, tipo: 'MODIFICACION_VALOR', tipoDescuento: 'cuota_fija', valorDescuento: 2050.7 });
    expect(r.slice(32, 34)).toBe('17');
    expect(r.slice(43, 51)).toBe('00192100');
    expect(m.slice(32, 34)).toBe('19');
    expect(m.slice(43, 51)).toBe('02050700');
  });
});

describe('derivaciones del CURP', () => {
  it('la M del CURP es Mujer y en el SUA se escribe F', () => {
    expect(sexoDesdeCurp('PEGJ850315MASRRN08')).toBe('F');
    expect(sexoDesdeCurp('PEGJ850315HASRRN08')).toBe('M');
    expect(sexoDesdeCurp('')).toBe(' ');
  });

  it('traduce la entidad del CURP a la clave del IMSS', () => {
    expect(entidadDesdeCurp('PEGJ850315HASRRN08')).toEqual({ clave: '01', nombre: 'AGUASCALIENTES' });
    expect(entidadDesdeCurp('PEGJ850315HNLRRN08')).toEqual({ clave: '19', nombre: 'NUEVO LEON' });
    expect(entidadDesdeCurp('PEGJ850315HDFRRN08')).toEqual({ clave: '09', nombre: 'DISTRITO FEDERAL' });
    // Un CURP que no trae entidad conocida no inventa una.
    expect(entidadDesdeCurp('PEGJ850315HXXRRN08')).toEqual({ clave: '', nombre: '' });
  });
});

describe('nombre y valores', () => {
  it('no deja que un $ del nombre rompa el campo', () => {
    expect(nombreSua('O$BRIEN', '', 'ANA')).toBe('O BRIEN$$ANA');
  });

  it('el valor del descuento redondea a la escala de su tipo', () => {
    // La cuota fija llega al milésimo; lo que sobra se redondea, no se trunca.
    expect(valorDescuentoSua('cuota_fija', 1424.91)).toBe('01424910');
    expect(valorDescuentoSua('cuota_fija', 1424.9148)).toBe('01424915');
    // El factor llega al diezmilésimo.
    expect(valorDescuentoSua('vsm', 8.5104)).toBe('00085104');
    expect(valorDescuentoSua('vsm', 8.51048)).toBe('00085105');
    expect(valorDescuentoSua('cuota_fija', 0)).toBe('00000000');
  });
});

describe('archivos y revisión', () => {
  it('las altas generan Aseg y Afil, con CRLF', () => {
    const archivos = generarAltas([trabajador, { ...trabajador, nss: '51058205082' }]);
    expect(archivos.map((a) => a.nombre)).toEqual(['Aseg.txt', 'Afil.txt']);
    expect(archivos[0].renglones).toBe(2);
    expect(archivos[0].contenido.endsWith('\r\n')).toBe(true);
    expect(archivos[0].contenido.split('\r\n').filter(Boolean)).toHaveLength(2);
  });

  it('puede dejar fuera los datos afiliatorios', () => {
    expect(generarAltas([trabajador], {}, false).map((a) => a.nombre)).toEqual(['Aseg.txt']);
  });

  it('no genera un archivo vacío', () => {
    expect(() => generarAltas([])).toThrow(/No hay altas/);
  });

  it('la revisión caza longitudes y NSS malos', () => {
    const bueno = generarAltas([trabajador], {}, false)[0].contenido;
    expect(validarArchivoSua('Aseg', bueno).ok).toBe(true);

    const malo = 'Z9999999999ABCDEFGHIJK' + ' '.repeat(50);
    const r = validarArchivoSua('Aseg', malo);
    expect(r.ok).toBe(false);
    expect(r.problemas.some((p) => /NSS inválido/.test(p.texto))).toBe(true);
    expect(r.problemas.some((p) => /Longitud/.test(p.texto))).toBe(true);
  });

  it('la revisión caza una ausencia sin días y una incapacidad sin folio', () => {
    const sinDias = 'Z9999999999' + '01999999905' + '11' + '20042026' + ' '.repeat(8) + '0'.repeat(9);
    expect(validarArchivoSua('Movt', sinDias).problemas.some((p) => /0 días/.test(p.texto))).toBe(true);

    const sinFolio = 'Z9999999999' + '01999999905' + '12' + '20042026' + ' '.repeat(8) + '05' + '0'.repeat(7);
    expect(validarArchivoSua('Movt', sinFolio).problemas.some((p) => /sin folio/.test(p.texto))).toBe(true);
  });

  it('la revisión rechaza un tipo de movimiento que el SUA no espera en Movt.txt', () => {
    const linea = 'Z9999999999' + '01999999905' + '01' + '16012026' + ' '.repeat(8) + '0'.repeat(9);
    const r = validarArchivoSua('Movt', linea);
    expect(r.ok).toBe(false);
    expect(r.problemas[0].texto).toMatch(/Tipo de movimiento "01"/);
  });
});

/* ───────────────────────────────────────────────────────────────────────────
 * Forma medida contra el EXPORT REAL del SUA (06/12/2026)
 *
 * El SUA exporta sus propios datos con Utilerías > Exportar Datos a TXT's. Esos
 * archivos (Aseg 168, Afil 80, Movt 49, Cred 52 e Incap 57) son la vara: si
 * NEXO escribe un campo distinto de como lo escribe el SUA, el import se
 * rechaza sin decir por qué. Lo de abajo son las formas que se midieron ahí,
 * renglón por renglón, no una copia de lo que hace el código.
 * ─────────────────────────────────────────────────────────────────────────── */
describe('forma medida contra el export del propio SUA', () => {
  it('sin crédito, el bloque 138-164 va con 10 blancos, 00000000, 0 y 00000000', () => {
    /* El SUA NO deja el tipo de descuento en blanco: escribe 0. */
    const l = asegLinea(trabajador);
    expect(l.slice(137, 147)).toBe(' '.repeat(10));
    expect(l.slice(147, 155)).toBe('00000000');
    expect(l.slice(155, 156)).toBe('0');
    expect(l.slice(156, 164)).toBe('00000000');
  });

  it('la clave de ubicación son 17 blancos cuando no se configura', () => {
    expect(asegLinea(trabajador).slice(120, 137)).toBe(' '.repeat(17));
  });

  it('el factor VSM 8.51 se escribe 00085100, como el renglón real del SUA', () => {
    const conCredito = {
      ...trabajador, numCredito: '0107028664', tipoDescuento: 'vsm' as const,
      valorDescuento: 8.51, fechaDescuento: '2020-01-01',
    };
    const l = asegLinea(conCredito);
    expect(l.slice(137, 164)).toBe('0107028664' + '01012020' + '3' + '00085100');
  });

  it('la baja cierra con 8 blancos, 00 días y el salario en ceros', () => {
    const l = movtLinea({ registroPatronal: 'Z9999999999', nss: '01999999905', tipo: 'BAJA', fecha: '2024-01-01' });
    expect(l.slice(32)).toBe(' '.repeat(8) + '00' + '0'.repeat(7));
  });

  it('la modificación de salario cierra con 8 blancos, 00 días y el salario', () => {
    const l = movtLinea({ registroPatronal: 'Z9999999999', nss: '01999999905', tipo: 'MODIFICACION', fecha: '2024-01-01', sbc: 185.91 });
    expect(l.slice(32)).toBe(' '.repeat(8) + '00' + '0018591');
  });

  it('la incapacidad cierra con el folio de 8, los días y el salario en ceros', () => {
    const l = movtLinea({
      registroPatronal: 'Z9999999999', nss: '01999999905', tipo: 'INCAPACIDAD',
      fecha: '2025-02-12', dias: 14, folioIncapacidad: 'OT814072',
    });
    expect(l.slice(32)).toBe('OT814072' + '14' + '0'.repeat(7));
  });

  it('el crédito cierra con tipo de descuento, valor de 8 y la tabla en N', () => {
    const l = credLinea({
      registroPatronal: 'Z9999999999', nss: '01999999905', numCredito: '0122000615',
      tipo: 'INICIO', fecha: '2022-02-04', tipoDescuento: 'cuota_fija', valorDescuento: 1424.91,
    });
    expect(l.slice(42)).toBe('2' + '01424910' + 'N');
  });

  it('Afil deja la UMF en 000, la ocupación en blanco y la jornada en blanco', () => {
    const l = afilLinea(trabajador);
    expect(l.slice(62, 65)).toBe('000');
    expect(l.slice(65, 77)).toBe(' '.repeat(12));
    expect(l.slice(79, 80)).toBe(' ');
  });

  it('cuando el CURP no dice la entidad, Afil escribe 00 y no blancos', () => {
    /* Así lo escribe el SUA en los renglones sin lugar de nacimiento. */
    const sinEntidad = { ...trabajador, curp: 'PEGJ850315HXXRRN08' };
    const l = afilLinea(sinEntidad);
    expect(l.slice(35, 60)).toBe(' '.repeat(25));
    expect(l.slice(60, 62)).toBe('00');
  });
});

describe('dígito verificador del NSS', () => {
  it('sale de duplicar las posiciones pares de los primeros diez', () => {
    /* Medido contra los 25 NSS del export real: 25 de 25. */
    expect(digitoVerificadorNss('0199999990')).toBe('5');
    expect(nssValido('01999999905')).toBe(true);
    expect(nssValido('01999999900')).toBe(false);
    expect(nssValido('123')).toBe(false);
  });

  it('la revisión AVISA, no falla, cuando el dígito no cuadra', () => {
    const linea = 'Z9999999999' + '01999999900' + '02' + '25122026' + ' '.repeat(8) + '0'.repeat(9);
    const r = validarArchivoSua('Movt', linea);
    expect(r.ok).toBe(true);
    expect(r.problemas.some((p) => p.nivel === 'aviso' && p.texto.includes('dígito verificador'))).toBe(true);
  });
});
