/**
 * Los nodos del complemento de nómina contra la matriz de errores del SAT
 * (revisión E). Cada caso cita la regla que prueba.
 */
import {
  armarNodosNomina, antiguedadSat, aniosServicioSat, DatosNodos, CONCEPTO_SUBSIDIO_2024,
} from './nodos-nomina-xml';

const base = (o: Partial<DatosNodos> = {}): DatosNodos => ({
  percepciones: [
    { clave: '001', concepto: 'Sueldos', gravado: 3500, exento: 0, importe: 3500 },
  ],
  deducciones: [
    { clave: '002', concepto: 'ISR', importe: 250 },
    { clave: '001', concepto: 'IMSS', importe: 90 },
  ],
  tipoRegimen: '02',
  subsidioCausado: 0,
  numDiasPagados: 7,
  fechaFinalPago: '2026-12-27',
  fechaIngreso: '2020-03-15',
  salarioDiario: 500,
  ...o,
});

/** Saca el valor de un atributo del primer nodo que lo traiga. */
const attr = (xml: string, nombre: string) => {
  const m = new RegExp(`${nombre}="([^"]*)"`).exec(xml);
  return m ? m[1] : null;
};

describe('totales (NOM20-22, NOM37, NOM70-72)', () => {
  it('TotalPercepciones suma sueldos + separación + jubilación', () => {
    const r = armarNodosNomina(base({
      percepciones: [
        { clave: '001', concepto: 'Sueldos', gravado: 1000, exento: 0, importe: 1000 },
        { clave: '025', concepto: 'Indemnización', gravado: 20000, exento: 10000, importe: 30000 },
        { clave: '022', concepto: 'Prima de antigüedad', gravado: 0, exento: 5000, importe: 5000 },
      ],
    }));
    expect(r.totalPercepciones).toBe(36000);
    expect(attr(r.xmlPercepciones, 'TotalSueldos')).toBe('1000.00');
    expect(attr(r.xmlPercepciones, 'TotalSeparacionIndemnizacion')).toBe('35000.00');
    expect(r.xmlPercepciones).not.toContain('TotalJubilacionPensionRetiro');
    // NOM69: sueldos + separación + jubilación = gravado + exento
    expect(attr(r.xmlPercepciones, 'TotalGravado')).toBe('21000.00');
    expect(attr(r.xmlPercepciones, 'TotalExento')).toBe('15000.00');
  });

  it('SubTotal = TotalPercepciones + TotalOtrosPagos; Descuento = TotalDeducciones', () => {
    const r = armarNodosNomina(base());
    expect(r.subTotal).toBe(3500);
    expect(r.descuento).toBe(340);
    expect(r.total).toBe(3160);
  });

  it('sin sueldos no va TotalSueldos (NOM77 sólo lo exige con esas claves)', () => {
    const r = armarNodosNomina(base({
      percepciones: [{ clave: '025', concepto: 'Indemnización', gravado: 1, exento: 0, importe: 1 }],
    }));
    expect(r.xmlPercepciones).not.toContain('TotalSueldos');
  });
});

describe('deducciones (NOM38, NOM39, NOM91, NOM92)', () => {
  it('sin deducciones no hay nodo ni TotalDeducciones', () => {
    const r = armarNodosNomina(base({ deducciones: [] }));
    expect(r.xmlDeducciones).toBe('');
    expect(r.totalDeducciones).toBeNull();
    expect(r.descuento).toBe(0);
  });

  it('sin ISR no va TotalImpuestosRetenidos', () => {
    const r = armarNodosNomina(base({ deducciones: [{ clave: '001', concepto: 'IMSS', importe: 90 }] }));
    expect(r.xmlDeducciones).not.toContain('TotalImpuestosRetenidos');
    expect(attr(r.xmlDeducciones, 'TotalOtrasDeducciones')).toBe('90.00');
  });

  it('sólo ISR: no va TotalOtrasDeducciones', () => {
    const r = armarNodosNomina(base({ deducciones: [{ clave: '002', concepto: 'ISR', importe: 10 }] }));
    expect(r.xmlDeducciones).not.toContain('TotalOtrasDeducciones');
    expect(r.totalDeducciones).toBe(10);
  });
});

describe('subsidio al empleo (pregunta frecuente 830, NOM99-108)', () => {
  it('régimen 02: OtroPago 002 con importe 0 y el causado', () => {
    const r = armarNodosNomina(base({ subsidioCausado: 123.45 }));
    expect(r.totalOtrosPagos).toBe(0);
    expect(r.xmlOtrosPagos).toContain('TipoOtroPago="002"');
    expect(r.xmlOtrosPagos).toContain('Importe="0.00"');
    expect(r.xmlOtrosPagos).toContain('SubsidioCausado="123.45"');
    expect(r.xmlOtrosPagos).toContain(`Concepto="${CONCEPTO_SUBSIDIO_2024}"`);
    expect(r.subTotal).toBe(3500);   // el subsidio no suma
  });

  it('régimen 02 va SIEMPRE, aunque el causado sea cero (NOM105)', () => {
    const r = armarNodosNomina(base({ subsidioCausado: 0 }));
    expect(r.xmlOtrosPagos).toContain('SubsidioCausado="0.00"');
  });

  it('otro régimen (asimilados) no lleva 002 (NOM106)', () => {
    const r = armarNodosNomina(base({ tipoRegimen: '09', subsidioCausado: 50 }));
    expect(r.xmlOtrosPagos).toBe('');
    expect(r.totalOtrosPagos).toBeNull();
  });

  it('causado arriba de 628 en un periodo de hasta 31 días es problema (NOM101)', () => {
    const r = armarNodosNomina(base({ subsidioCausado: 628.01, numDiasPagados: 31 }));
    expect(r.problemas.join(' ')).toMatch(/rebasa el tope/);
    expect(armarNodosNomina(base({ subsidioCausado: 628, numDiasPagados: 31 })).problemas).toEqual([]);
  });

  it('más de 31 días: tope de 20.66 por día (NOM108)', () => {
    expect(armarNodosNomina(base({ subsidioCausado: 20.66 * 40, numDiasPagados: 40 })).problemas).toEqual([]);
    expect(armarNodosNomina(base({ subsidioCausado: 20.66 * 40 + 0.01, numDiasPagados: 40 })).problemas)
      .not.toEqual([]);
  });
});

describe('horas extra (NOM84, NOM85, NOM88)', () => {
  const he = (detalle?: any, importe = 600) => base({
    percepciones: [
      { clave: '001', concepto: 'Sueldos', gravado: 3500, exento: 0, importe: 3500 },
      { clave: '019', concepto: 'Horas extra', gravado: 300, exento: 300, importe, detalle },
    ],
  });

  it('019 con su desglose', () => {
    const r = armarNodosNomina(he({ horasExtra: [
      { dias: 2, tipoHoras: '01', horas: 4.4, importe: 500 },
      { dias: 1, tipoHoras: '02', horas: 1, importe: 100 },
    ] }));
    expect(r.problemas).toEqual([]);
    expect(r.xmlPercepciones).toContain('<nomina12:HorasExtra Dias="2" TipoHoras="01" HorasExtra="4" ImportePagado="500.00"/>');
    expect(r.xmlPercepciones).toContain('TipoHoras="02"');
    expect(r.xmlPercepciones).toContain('</nomina12:Percepcion>');
  });

  it('019 sin desglose no se puede timbrar', () => {
    expect(armarNodosNomina(he()).problemas.join(' ')).toMatch(/Horas extra \(019\) sin el desglose/);
  });

  it('el desglose debe sumar lo pagado', () => {
    const r = armarNodosNomina(he({ horasExtra: [{ dias: 2, tipoHoras: '01', horas: 4, importe: 500 }] }));
    expect(r.problemas.join(' ')).toMatch(/suma 500.00 y la percepción es de 600.00/);
  });

  it('tipo fuera de catálogo', () => {
    const r = armarNodosNomina(he({ horasExtra: [{ dias: 1, tipoHoras: '07', horas: 1, importe: 600 }] }));
    expect(r.problemas.join(' ')).toMatch(/c_TipoHoras/);
  });

  it('otra clave no lleva HorasExtra aunque traiga detalle', () => {
    const r = armarNodosNomina(base({
      percepciones: [{ clave: '010', concepto: 'Premio', gravado: 1, exento: 0, importe: 1,
        detalle: { horasExtra: [{ dias: 1, tipoHoras: '01', horas: 1, importe: 1 }] } }],
    }));
    expect(r.xmlPercepciones).not.toContain('HorasExtra');
  });
});

describe('incapacidades (NOM86, NOM87, NOM94, NOM95, NOM104)', () => {
  it('deducción 006: Importe = ImporteMonetario, con sus días', () => {
    const r = armarNodosNomina(base({
      deducciones: [{ clave: '006', concepto: 'Incapacidad', importe: 1000, dias: 2,
        detalle: { incapacidad: { tipoIncapacidad: '02' } } }],
    }));
    expect(r.problemas).toEqual([]);
    expect(r.xmlIncapacidades).toContain('DiasIncapacidad="2" TipoIncapacidad="02" ImporteMonetario="1000.00"');
  });

  it('percepción 014: ImporteMonetario = gravado + exento', () => {
    const r = armarNodosNomina(base({
      percepciones: [{ clave: '014', concepto: 'Subsidio por incapacidad', gravado: 0, exento: 800, importe: 800,
        detalle: { incapacidad: { dias: 3, tipoIncapacidad: '01' } } }],
    }));
    expect(r.problemas).toEqual([]);
    expect(r.xmlIncapacidades).toContain('ImporteMonetario="800.00"');
  });

  it('sin tipo de incapacidad no se timbra', () => {
    const r = armarNodosNomina(base({
      deducciones: [{ clave: '006', concepto: 'Incapacidad', importe: 1000, dias: 2 }],
    }));
    expect(r.problemas.join(' ')).toMatch(/Incapacidad sin tipo/);
  });

  it('014 y 006 por importes distintos no cuadran en un mismo nodo', () => {
    const r = armarNodosNomina(base({
      percepciones: [{ clave: '014', concepto: 'x', gravado: 0, exento: 800, importe: 800,
        detalle: { incapacidad: { dias: 3, tipoIncapacidad: '01' } } }],
      deducciones: [{ clave: '006', concepto: 'y', importe: 1000, dias: 2,
        detalle: { incapacidad: { tipoIncapacidad: '01' } } }],
    }));
    expect(r.problemas.join(' ')).toMatch(/importes distintos/);
  });
});

describe('jubilación (NOM72, NOM79-81, NOM89-90)', () => {
  it('039 una exhibición: sin MontoDiario ni TotalParcialidad', () => {
    const r = armarNodosNomina(base({
      percepciones: [{ clave: '039', concepto: 'Jubilación', gravado: 15000, exento: 5000, importe: 20000 }],
    }));
    expect(r.xmlPercepciones).toContain('TotalUnaExhibicion="20000.00"');
    expect(r.xmlPercepciones).not.toContain('MontoDiario');
    expect(r.xmlPercepciones).not.toContain('TotalParcialidad');
    expect(attr(r.xmlPercepciones, 'TotalJubilacionPensionRetiro')).toBe('20000.00');
    expect(r.xmlPercepciones).toContain('IngresoAcumulable="15000.00" IngresoNoAcumulable="0.00"');
    expect(r.totalPercepciones).toBe(20000);
  });

  it('044 parcialidades: MontoDiario y TotalParcialidad, sin TotalUnaExhibicion', () => {
    const r = armarNodosNomina(base({
      numDiasPagados: 15,
      percepciones: [{ clave: '044', concepto: 'Pensión', gravado: 0, exento: 3000, importe: 3000 }],
    }));
    expect(r.xmlPercepciones).toContain('TotalParcialidad="3000.00" MontoDiario="200.00"');
    expect(r.xmlPercepciones).not.toContain('TotalUnaExhibicion');
  });

  it('039 y 044 juntas: problema', () => {
    const r = armarNodosNomina(base({
      percepciones: [
        { clave: '039', concepto: 'a', gravado: 1, exento: 0, importe: 1 },
        { clave: '044', concepto: 'b', gravado: 1, exento: 0, importe: 1 },
      ],
    }));
    expect(r.problemas.join(' ')).toMatch(/039.*044/);
  });

  it('sin jubilación no va el nodo', () => {
    expect(armarNodosNomina(base()).xmlPercepciones).not.toContain('JubilacionPensionRetiro');
  });
});

describe('separación (NOM78) y años de servicio', () => {
  it('nodo completo, con años y último sueldo calculados', () => {
    const r = armarNodosNomina(base({
      percepciones: [{ clave: '025', concepto: 'Indemnización', gravado: 20000, exento: 10000, importe: 30000 }],
    }));
    // 15/03/2020 → 27/12/2026: 6 años y 9 meses → 7
    expect(r.xmlPercepciones).toContain(
      'TotalPagado="30000.00" NumAñosServicio="7" UltimoSueldoMensOrd="15000.00" ' +
      'IngresoAcumulable="20000.00" IngresoNoAcumulable="0.00"'
    );
  });

  it('lo capturado manda sobre lo calculado', () => {
    const r = armarNodosNomina(base({
      percepciones: [{ clave: '022', concepto: 'Prima', gravado: 0, exento: 5000, importe: 5000,
        detalle: { aniosServicio: 3, ultimoSueldoMensual: 12500 } }],
    }));
    expect(r.xmlPercepciones).toContain('NumAñosServicio="3" UltimoSueldoMensOrd="12500.00"');
  });

  it('regla de los 6 meses de la guía', () => {
    expect(aniosServicioSat('2016-06-23', '2026-12-27')).toBe(11);   // 10 a 6 m 4 d → 11
    expect(aniosServicioSat('2016-06-27', '2026-12-27')).toBe(10);   // 10 a 6 m exactos → 10
    expect(aniosServicioSat('2026-07-01', '2026-12-27')).toBe(0);    // menos de 6 meses → 0
    expect(aniosServicioSat('2026-12-28', '2026-12-27')).toBeNull();
  });

  it('sin fecha de ingreso ni captura: problema', () => {
    const r = armarNodosNomina(base({
      fechaIngreso: null,
      percepciones: [{ clave: '025', concepto: 'x', gravado: 1, exento: 0, importe: 1 }],
    }));
    expect(r.problemas.join(' ')).toMatch(/años de servicio/);
  });
});

describe('antigüedad del receptor (NOM54)', () => {
  it('semanas truncadas de (días + 1) / 7', () => {
    expect(antiguedadSat('2026-01-01', '2026-01-14')).toBe('P2W');   // 14 días
    expect(antiguedadSat('2026-01-01', '2026-01-13')).toBe('P1W');   // 13 días
  });
  it('menos de una semana: en días', () => {
    expect(antiguedadSat('2026-12-25', '2026-12-27')).toBe('P3D');
  });
  it('ingreso posterior al fin del periodo: no hay antigüedad', () => {
    expect(antiguedadSat('2026-12-28', '2026-12-27')).toBeNull();
  });
});

describe('otros', () => {
  it('038 con exento no se timbra (NOM109)', () => {
    const r = armarNodosNomina(base({
      percepciones: [{ clave: '038', concepto: 'Otros', gravado: 10, exento: 5, importe: 15 }],
    }));
    expect(r.problemas.join(' ')).toMatch(/NOM109/);
  });

  it('percepciones en cero se omiten (NOM75 / NOM110)', () => {
    const r = armarNodosNomina(base({
      percepciones: [
        { clave: '001', concepto: 'Sueldos', gravado: 100, exento: 0, importe: 100 },
        { clave: '010', concepto: 'Premio', gravado: 0, exento: 0, importe: 0 },
      ],
    }));
    expect(r.xmlPercepciones).not.toContain('TipoPercepcion="010"');
  });

  it('sin percepciones ni otros pagos: problema (NOM31)', () => {
    const r = armarNodosNomina(base({ percepciones: [], tipoRegimen: '09' }));
    expect(r.totalPercepciones).toBeNull();
    expect(r.problemas.join(' ')).toMatch(/NOM31/);
  });

  it('escapa el texto de los conceptos', () => {
    const r = armarNodosNomina(base({
      percepciones: [{ clave: '001', concepto: 'Sueldo "A" & <B>', gravado: 1, exento: 0, importe: 1 }],
    }));
    expect(r.xmlPercepciones).toContain('Concepto="Sueldo &quot;A&quot; &amp; &lt;B&gt;"');
  });
});
