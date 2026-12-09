/**
 * El LOTE DE PRUEBA del SUA: que el botón entregue lo que el instructivo promete.
 *
 * El escenario vivía en un script de línea de comandos y ahora lo arma este
 * servicio, que es el que usan **los dos** caminos —el botón de la pantalla y
 * `npm run sua:lote`—. Lo que se prueba aquí no es el formato de los archivos
 * (eso son las 40 pruebas de `sua-export.test.ts`, medidas contra el export real
 * del propio SUA), sino el ESCENARIO:
 *
 *  · que estén los nueve archivos, con los cuatro casos que deben ser rechazados;
 *  · que los NSS inventados lleven dígito verificador válido —sin él el SUA
 *    rechaza al trabajador antes de mirar nada más—;
 *  · que los trabajadores se reconozcan de lejos (ZZPRUEBA), para que nadie los
 *    confunda con gente real en la liquidación;
 *  · que el LEEME diga cómo deshacer, porque esto escribe en la base del SUA;
 *  · y que no se arme nada con datos que el SUA va a rechazar de entrada.
 */
import { armarLotePrueba } from './sua-lote-prueba.service';
import { digitoVerificadorNss } from './sua-export';

const NRP = 'A1234567890';

const nombres = (l: any) => l.archivos.map((a: any) => a.nombre);
const archivo = (l: any, n: string) => l.archivos.find((a: any) => a.nombre === n);

describe('qué trae el lote', () => {
  it('los cuatro archivos buenos, en el orden en que se importan', () => {
    const l = armarLotePrueba({ nrp: NRP, mes: '2026-11' });
    expect(nombres(l).slice(0, 4)).toEqual(['01-Aseg.txt', '01-Afil.txt', '02-Movt.txt', '03-Cred.txt']);
  });

  it('y los cuatro que el SUA DEBE rechazar, cada uno aparte', () => {
    /* Cada uno en su archivo a propósito: el SUA rechaza el lote completo, así
     * que un renglón malo mezclado tiraría a los buenos. */
    const l = armarLotePrueba({ nrp: NRP, mes: '2026-11' });
    const malos = nombres(l).filter((n: string) => n.startsWith('9'));
    expect(malos).toEqual([
      '90-Movt-rechazo-salario-igual.txt',
      '91-Movt-rechazo-trabajador-desconocido.txt',
      '92-Cred-rechazo-reinicio-anterior.txt',
      '93-Cred-rechazo-duplicado.txt',
    ]);
  });

  it('las tres altas y sus tres afiliatorios', () => {
    const l = armarLotePrueba({ nrp: NRP, mes: '2026-11' });
    expect(archivo(l, '01-Aseg.txt').renglones).toBe(3);
    expect(archivo(l, '01-Afil.txt').renglones).toBe(3);
  });

  it('seis movimientos y cuatro créditos', () => {
    const l = armarLotePrueba({ nrp: NRP, mes: '2026-11' });
    expect(archivo(l, '02-Movt.txt').renglones).toBe(6);
    expect(archivo(l, '03-Cred.txt').renglones).toBe(4);
  });

  it('ningún archivo sale con errores de formato', () => {
    /* Si el propio validador se queja, el lote no sirve para probar nada: lo
     * que el SUA rechace tiene que ser por SU validación, no por la nuestra. */
    const l = armarLotePrueba({ nrp: NRP, mes: '2026-11' });
    const conError = l.archivos.filter((a) => a.aviso.startsWith('CON ERRORES'));
    expect(conError.map((a) => `${a.nombre}: ${a.aviso}`)).toEqual([]);
  });
});

describe('los NSS inventados', () => {
  it('llevan dígito verificador válido: sin él no pasan la puerta', () => {
    const l = armarLotePrueba({ nrp: NRP, mes: '2026-11' });
    for (const nss of l.nss) {
      expect(nss).toMatch(/^\d{11}$/);
      expect(nss[10]).toBe(digitoVerificadorNss(nss.slice(0, 10)));
    }
  });

  it('el NSS "desconocido" también es válido, para que el rechazo sea por lo que se quiere probar', () => {
    /* Ese archivo prueba que un movimiento de alguien no dado de alta se
     * rechaza. Si el NSS además viniera mal formado, el rechazo podría ser por
     * eso y la prueba no demostraría nada. */
    const l = armarLotePrueba({ nrp: NRP, mes: '2026-11' });
    expect(l.nssDesconocido[10]).toBe(digitoVerificadorNss(l.nssDesconocido.slice(0, 10)));
    expect(l.nss).not.toContain(l.nssDesconocido);
  });

  it('se pueden imponer tres NSS propios', () => {
    const mios = ['01234567890', '01234567891', '01234567892'];
    const l = armarLotePrueba({ nrp: NRP, mes: '2026-11', nss: mios });
    expect(l.nss).toEqual(mios);
  });
});

describe('que no se confundan con gente real', () => {
  it('los tres trabajadores se apellidan ZZPRUEBA', () => {
    const l = armarLotePrueba({ nrp: NRP, mes: '2026-11' });
    const aseg = archivo(l, '01-Aseg.txt').contenido;
    expect(aseg.match(/ZZPRUEBA/g)).toHaveLength(3);
  });

  it('el registro patronal que se pidió va en todos los renglones', () => {
    const l = armarLotePrueba({ nrp: NRP, mes: '2026-11' });
    for (const a of l.archivos) {
      for (const renglon of a.contenido.split(/\r?\n/).filter(Boolean)) {
        expect(renglon.startsWith(NRP)).toBe(true);
      }
    }
  });
});

describe('el instructivo', () => {
  it('dice las DOS maneras de deshacerlo, porque esto escribe en el SUA', () => {
    const l = armarLotePrueba({ nrp: NRP, mes: '2026-11' });
    expect(l.leeme).toMatch(/Ruta A/);
    expect(l.leeme).toMatch(/Ruta B/);
    expect(l.leeme).toMatch(/Respaldar Informacion/);
    expect(l.leeme).toMatch(/ESTO ESCRIBE EN LA BASE DEL SUA/);
  });

  it('nombra el registro patronal y los NSS que se usaron', () => {
    const l = armarLotePrueba({ nrp: NRP, mes: '2026-11' });
    expect(l.leeme).toContain(NRP);
    for (const nss of l.nss) expect(l.leeme).toContain(nss);
  });

  it('dice dónde deja el SUA los rechazos, que es lo que nadie encuentra', () => {
    const l = armarLotePrueba({ nrp: NRP, mes: '2026-11' });
    expect(l.leeme).toMatch(/ErrImpMv\.txt/);
    expect(l.leeme).toMatch(/ErrImpCr\.txt/);
  });

  it('lista los archivos con sus renglones, para cotejar antes de importar', () => {
    const l = armarLotePrueba({ nrp: NRP, mes: '2026-11' });
    expect(l.leeme).toMatch(/ARCHIVOS GENERADOS/);
    for (const a of l.archivos) expect(l.leeme).toContain(a.nombre);
  });
});

describe('lo que no deja pasar', () => {
  it('un registro patronal que no es de once', () => {
    expect(() => armarLotePrueba({ nrp: 'CORTO' })).toThrow(/11 caracteres/);
  });

  it('un mes mal escrito', () => {
    expect(() => armarLotePrueba({ nrp: NRP, mes: 'noviembre' })).toThrow(/AAAA-MM/);
  });

  it('menos de tres NSS', () => {
    expect(() => armarLotePrueba({ nrp: NRP, nss: ['01234567890'] })).toThrow(/tres NSS/);
  });

  it('un NSS que no es de once dígitos', () => {
    expect(() => armarLotePrueba({ nrp: NRP, nss: ['123', '01234567891', '01234567892'] }))
      .toThrow(/once dígitos/);
  });
});

describe('el escenario cae en el mes que se pidió', () => {
  it('las fechas de los movimientos son del mes elegido', () => {
    const l = armarLotePrueba({ nrp: NRP, mes: '2026-11' });
    /* Las fechas van DDMMAAAA dentro del renglón; basta con que el mes y el año
     * aparezcan juntos en todos los movimientos. */
    const movt = archivo(l, '02-Movt.txt').contenido.split(/\r?\n/).filter(Boolean);
    expect(movt).toHaveLength(6);
    for (const r of movt) expect(r).toMatch(/112026/);
  });

  it('cambiar el mes mueve el escenario completo', () => {
    const l = armarLotePrueba({ nrp: NRP, mes: '2027-03' });
    for (const r of archivo(l, '02-Movt.txt').contenido.split(/\r?\n/).filter(Boolean)) {
      expect(r).toMatch(/032027/);
    }
  });
});
