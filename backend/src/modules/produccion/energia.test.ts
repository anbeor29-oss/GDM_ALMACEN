/**
 * Pruebas de la aritmetica de energia y tarifas.
 *
 * LAS CIFRAS DE AQUI ESTAN RECALCULADAS, no copiadas del plan. El borrador
 * dividia los kW instalados entre el PRECIO por kW en vez de entre los kW
 * facturados, y eso no da una proporcion (ERRORES #173). Donde una cifra de
 * este archivo difiere de la del documento, la de aqui es la buena y el
 * documento quedo corregido.
 */

import {
  kwhPorUnidadCompra, costoPorKwh, compararFuentes, estimarConsumo,
  repartirFactura, prorratearPorDias, conciliar, armarTarifa,
  depreciacionPorHora, absorcion, costoPorPiezaHerramienta,
} from './energia';

// ===========================================================================
describe('CUANTA ENERGIA TRAE UN LITRO', () => {
  /* El punto de toda esta parte: ninguna fuente se compra en la unidad en que
   * se consume. El LP se compra por litro y se quema como calor. */

  it('un litro de gas LP son 6.915 kWh termicos', () => {
    // 0.54 kg/L x 46.1 MJ/kg = 24.894 MJ ; / 3.6 = 6.915 kWh
    expect(kwhPorUnidadCompra('0.54', '46.1')).toBe('6.915');
  });

  it('un kilo de LP son 12.805556 kWh', () => {
    // densidad 1 porque ya se compra por kilo
    expect(kwhPorUnidadCompra('1', '46.1')).toBe('12.805556');
  });

  it('un litro de diesel son 10.515556 kWh', () => {
    /* 0.832 kg/L x 45.5 MJ/kg = 37.856 MJ ; / 3.6 = 10.515556 kWh.
     * Ojo: el plan cita 12.6389, que son los kWh por KILO (45.5/3.6), no por
     * litro. Un litro pesa 0.832 kg, asi que trae menos. Confundir las dos
     * cifras sobreestima el contenido energetico un 20%. */
    expect(kwhPorUnidadCompra('0.832', '45.5')).toBe('10.515556');
  });

  it('y por kilo son 12.638889, que es la cifra que dan los proveedores', () => {
    expect(kwhPorUnidadCompra('1', '45.5')).toBe('12.638889');
  });

  it('una densidad en cero se rechaza', () => {
    expect(() => kwhPorUnidadCompra('0', '46.1')).toThrow(/mayores que cero/i);
  });

  it('un poder calorifico negativo se rechaza', () => {
    expect(() => kwhPorUnidadCompra('0.54', '-1')).toThrow(/mayores que cero/i);
  });

  it('y el mensaje dice POR QUE hace falta', () => {
    expect.hasAssertions();
    try {
      kwhPorUnidadCompra('0.54', '0');
    } catch (e: any) {
      expect(e.message).toMatch(/no sirve para comparar/i);
    }
  });
});

// ===========================================================================
describe('QUE SALE MAS BARATO: EL GAS O LA LUZ', () => {
  /* Esta comparacion es una decision de negocio, y hoy ninguna empresa pequena
   * la tiene a la mano porque compra litros y paga kilowatts. */

  it('el LP a $14.50 el litro cuesta $2.096891 el kWh', () => {
    expect(costoPorKwh('14.50', '6.915')).toBe('2.096891');
  });

  it('la electricidad a $2.45 el kWh cuesta eso mismo', () => {
    expect(costoPorKwh('2.45', '1')).toBe('2.45');
  });

  it('sin kWh por unidad no se puede sacar el costo', () => {
    expect(() => costoPorKwh('14.50', '0')).toThrow(/no se puede sacar/i);
  });

  describe('la comparacion lado a lado', () => {
    const fuentes = [
      { codigo: 'CFE', nombre: 'Electricidad', precioUnidad: '2.45',
        unidadCompra: 'KWH', kwhPorUnidad: '1' },
      { codigo: 'LP', nombre: 'Gas LP', precioUnidad: '14.50',
        unidadCompra: 'LTR', kwhPorUnidad: '6.915' },
      { codigo: 'DSL', nombre: 'Diesel', precioUnidad: '25.00',
        unidadCompra: 'LTR', kwhPorUnidad: '10.509778' },
    ];

    it('ordena de la mas barata a la mas cara', () => {
      const r = compararFuentes(fuentes);
      expect(r.map((x) => x.codigo)).toEqual(['LP', 'DSL', 'CFE']);
    });

    it('el LP sale 1.1684 veces mas barato que la luz', () => {
      const r = compararFuentes(fuentes);
      const cfe = r.find((x) => x.codigo === 'CFE')!;
      expect(cfe.vecesLaMasBarata).toBe('1.1684');
    });

    it('la mas barata queda en 1', () => {
      const r = compararFuentes(fuentes);
      expect(r[0].vecesLaMasBarata).toBe('1');
    });

    it('sin fuentes devuelve una lista vacia, no revienta', () => {
      expect(compararFuentes([])).toEqual([]);
    });

    it('con una sola fuente, esa es la mas barata', () => {
      const r = compararFuentes([fuentes[0]]);
      expect(r).toHaveLength(1);
      expect(r[0].vecesLaMasBarata).toBe('1');
    });
  });
});

// ===========================================================================
describe('LOS DOS METODOS DE ESTIMAR, QUE NO DAN LO MISMO', () => {
  /* Casi ningun taller tiene medidor por maquina. Las dos formas de estimar
   * difieren un 85% en el ejemplo de la extrusora, y hay que saber cual se
   * esta usando. */

  it('por placa: 37.371 kW x 0.70 de carga x 6 h = 156.9582 kWh', () => {
    const r = estimarConsumo({
      metodo: 'PLACA', potenciaKw: '37.371', factorCarga: '0.70', horas: '6',
    });
    expect(r.kwh).toBe('156.9582');
    expect(r.metodo).toBe('PLACA');
  });

  it('por consumo especifico: 0.85 kWh/kg x 100 kg = 85 kWh', () => {
    const r = estimarConsumo({
      metodo: 'ESPECIFICO', consumoEspecifico: '0.85',
      cantidadProcesada: '100', unidadProcesada: 'kg',
    });
    expect(r.kwh).toBe('85');
  });

  it('DIFIEREN 71.9582 kWh: el 85%', () => {
    const placa = estimarConsumo({
      metodo: 'PLACA', potenciaKw: '37.371', factorCarga: '0.70', horas: '6' });
    const espec = estimarConsumo({
      metodo: 'ESPECIFICO', consumoEspecifico: '0.85', cantidadProcesada: '100' });
    const dif = Number(placa.kwh) - Number(espec.kwh);
    expect(dif).toBeCloseTo(71.9582, 4);
    expect(dif / Number(espec.kwh) * 100).toBeCloseTo(84.66, 1);
  });

  it('la placa avisa que es el MAXIMO, no lo que jala', () => {
    const r = estimarConsumo({
      metodo: 'PLACA', potenciaKw: '37.371', factorCarga: '0.70', horas: '6' });
    expect(r.aviso).toMatch(/máximo/i);
    expect(r.aviso).toMatch(/consumo específico/i);
  });

  it('el consumo especifico NO avisa: es el metodo bueno para continuos', () => {
    const r = estimarConsumo({
      metodo: 'ESPECIFICO', consumoEspecifico: '0.85', cantidadProcesada: '100' });
    expect(r.aviso).toBeUndefined();
  });

  it('la cuenta se explica en palabras, para poder revisarla', () => {
    const r = estimarConsumo({
      metodo: 'ESPECIFICO', consumoEspecifico: '0.85',
      cantidadProcesada: '100', unidadProcesada: 'kg' });
    expect(r.explicacion).toBe('0.85 kWh/kg x 100 kg');
  });

  describe('el error tipico: capturar el factor de carga como porcentaje', () => {
    it('un factor de 70 se rechaza', () => {
      expect(() => estimarConsumo({
        metodo: 'PLACA', potenciaKw: '37.371', factorCarga: '70', horas: '6',
      })).toThrow(/entre 0 y 1/i);
    });

    it('y el mensaje ensena como se captura', () => {
      expect.hasAssertions();
      try {
        estimarConsumo({ metodo: 'PLACA', potenciaKw: '37', factorCarga: '70', horas: '6' });
        } catch (e: any) {
        expect(e.message).toMatch(/0\.70, no como 70/);
      }
    });

    it('un factor de 1 pasa: la maquina a plena carga', () => {
      const r = estimarConsumo({
        metodo: 'PLACA', potenciaKw: '10', factorCarga: '1', horas: '2' });
      expect(r.kwh).toBe('20');
    });

    it('un factor de cero se rechaza', () => {
      expect(() => estimarConsumo({
        metodo: 'PLACA', potenciaKw: '10', factorCarga: '0', horas: '2',
      })).toThrow(/entre 0 y 1/i);
    });
  });

  it('por placa sin la placa se rechaza', () => {
    expect(() => estimarConsumo({ metodo: 'PLACA', factorCarga: '0.7', horas: '6' }))
      .toThrow(/hacen falta la potencia/i);
  });

  it('por especifico sin la cantidad se rechaza', () => {
    expect(() => estimarConsumo({ metodo: 'ESPECIFICO', consumoEspecifico: '0.85' }))
      .toThrow(/hacen falta los kWh por unidad/i);
  });
});

// ===========================================================================
describe('QUE PARTE DE LA FACTURA LE TOCA AL LOTE', () => {
  /* LA REGLA CENTRAL DE LA FASE: la energia va por consumo y la demanda NO.
   *
   * La parte del recurso en la demanda sale de sus kW instalados entre los kW
   * FACTURADOS. Dividir kW entre pesos-por-kW -lo que hacia el borrador del
   * plan- no da una proporcion (ERRORES #173). */

  const factura = {
    kwhDelLote: '85',
    kwhFacturados: '4200',
    importeEnergia: '10290',
    importeDemanda: '3610',
    demandaKwFacturada: '38',
    kwInstaladosDelRecurso: '37.371',
    horasDelLote: '6',
    horasNormalesMes: '160',
  };

  it('la energia va por consumo: 85/4200 de $10,290 = $208.25', () => {
    const r = repartirFactura(factura);
    expect(Number(r.porEnergia)).toBeCloseTo(208.25, 4);
  });

  it('la demanda va por kW instalados y horas normales: $133.13', () => {
    const r = repartirFactura(factura);
    // 3610 x (37.371/38) x (6/160)
    expect(Number(r.porDemanda)).toBeCloseTo(133.1342, 4);
  });

  it('el lote carga $341.38 en total', () => {
    const r = repartirFactura(factura);
    expect(Number(r.total)).toBeCloseTo(341.3842, 4);
  });

  it('repartir todo por kWh habria dado $281.31', () => {
    const r = repartirFactura(factura);
    expect(Number(r.siTodoPorKwh)).toBeCloseTo(281.3095, 4);
  });

  it('SEPARAR SUBE el costo del lote, no lo baja', () => {
    /* El plan decia que separar bajaba el costo 7.6%. Con la cuenta correcta lo
     * sube: esa maquina es casi toda la demanda contratada y produjo 6 de 160
     * horas. La prueba fija la direccion a proposito, porque es lo contrario de
     * lo que el borrador afirmaba. */
    const r = repartirFactura(factura);
    expect(Number(r.total)).toBeGreaterThan(Number(r.siTodoPorKwh));
    expect(Number(r.diferencia)).toBeLessThan(0);
    expect(Number(r.diferenciaPct)).toBeCloseTo(-17.60, 1);
  });

  it('lo que no le toco al lote es capacidad ociosa: $3,417', () => {
    const r = repartirFactura(factura);
    // 3610 x (37.371/38) x (154/160)
    expect(Number(r.demandaOciosa)).toBeCloseTo(3417.1, 1);
  });

  it('demanda del lote + ociosa = toda la demanda del recurso', () => {
    const r = repartirFactura(factura);
    const delRecurso = 3610 * (37.371 / 38);
    expect(Number(r.porDemanda) + Number(r.demandaOciosa)).toBeCloseTo(delRecurso, 4);
  });

  it('y la explicacion dice que la ociosa no va al producto', () => {
    const r = repartirFactura(factura);
    expect(r.explicacion.join(' ')).toMatch(/capacidad ociosa/i);
    expect(r.explicacion.join(' ')).toMatch(/no al costo del producto/i);
  });

  describe('SIN CARGO POR DEMANDA el reparto es simple', () => {
    const sinDemanda = { ...factura, importeDemanda: '0' };

    it('solo cuenta la energia', () => {
      const r = repartirFactura(sinDemanda);
      expect(r.porDemanda).toBe('0');
      expect(Number(r.total)).toBeCloseTo(208.25, 4);
    });

    it('no hay ociosa que separar', () => {
      expect(repartirFactura(sinDemanda).demandaOciosa).toBe('0');
    });

    it('y separar no cambia nada', () => {
      const r = repartirFactura(sinDemanda);
      expect(r.total).toBe(r.siTodoPorKwh);
      expect(Number(r.diferencia)).toBe(0);
    });
  });

  describe('LA DEMANDA NO SE REPARTE A LA BRAVA', () => {
    it('con cargo por demanda y sin los kW instalados, se detiene', () => {
      expect(() => repartirFactura({ ...factura, kwInstaladosDelRecurso: undefined }))
        .toThrow(/faltan los datos/i);
    });

    it('sin las horas normales, se detiene', () => {
      expect(() => repartirFactura({ ...factura, horasNormalesMes: undefined }))
        .toThrow(/faltan los datos/i);
    });

    it('y el mensaje dice por que NO se reparte por consumo', () => {
      expect.hasAssertions();
      try {
        repartirFactura({ ...factura, horasDelLote: undefined });
        } catch (e: any) {
        expect(e.message).toMatch(/no se reparte por consumo/i);
        expect(e.message).toMatch(/conectada, no de usarla/i);
      }
    });

    it('con los kW facturados en cero, se detiene', () => {
      expect(() => repartirFactura({ ...factura, demandaKwFacturada: '0' }))
        .toThrow(/mayores que cero/i);
    });
  });

  it('una factura sin kWh no se puede repartir', () => {
    expect(() => repartirFactura({ ...factura, kwhFacturados: '0' }))
      .toThrow(/no trae kWh/i);
  });

  it('un lote que consumio todo el mes carga toda la energia', () => {
    const r = repartirFactura({ ...factura, kwhDelLote: '4200', importeDemanda: '0' });
    expect(Number(r.porEnergia)).toBeCloseTo(10290, 2);
  });
});

// ===========================================================================
describe('EL DESFASE DE FECHAS: la factura del 15 al 15', () => {
  /* CFE factura del 15 al 15 y el costo de produccion es mensual. Asignar toda
   * la factura al mes en que cayo el recibo mete en marzo energia que se gasto
   * en febrero (garantia G14). */

  it('del 15/02 al 15/03 parte en dos meses', () => {
    const t = prorratearPorDias('2026-02-15', '2026-03-15', '4200', '13900');
    expect(t).toHaveLength(2);
    expect(t[0]).toMatchObject({ anio: 2026, mes: 2 });
    expect(t[1]).toMatchObject({ anio: 2026, mes: 3 });
  });

  it('cuenta los dias de cada mes, con el dia final incluido', () => {
    const t = prorratearPorDias('2026-02-15', '2026-03-15', '4200', '13900');
    // del 15 al 28 de febrero son 14 dias; del 1 al 15 de marzo son 15
    expect(t[0].dias).toBe(14);
    expect(t[1].dias).toBe(15);
    expect(t[0].dias + t[1].dias).toBe(29);
  });

  it('reparte la cantidad por dias', () => {
    const t = prorratearPorDias('2026-02-15', '2026-03-15', '4200', '13900');
    expect(Number(t[0].cantidad)).toBeCloseTo(4200 * 14 / 29, 4);
    expect(Number(t[1].cantidad)).toBeCloseTo(4200 * 15 / 29, 4);
  });

  it('Y LOS CENTAVOS CUADRAN: la suma da la factura exacta', () => {
    const t = prorratearPorDias('2026-02-15', '2026-03-15', '4200', '13900');
    const suma = t.reduce((s, x) => s + Number(x.importe), 0);
    expect(suma).toBeCloseTo(13900, 2);
  });

  /* Las de abajo nacen del sabotaje S110: quitar el ajuste del centavo suelto
   * no rompia ninguna prueba.
   *
   * La razon es que el importe se REDONDEA a dos decimales, no se trunca, y el
   * redondeo cuadra solo casi siempre: con dos trozos, uno sube y el otro baja.
   * Hace falta un periodo de TRES meses para que los tres redondeen hacia el
   * mismo lado y el centavo quede suelto. Del 01/01 al 10/03 por $1,000 los
   * tres suman $1,000.01 sin el ajuste. */
  describe('EL CENTAVO SUELTO (garantia G9)', () => {
    it('la suma da la factura EXACTA, no aproximada', () => {
      const t = prorratearPorDias('2026-01-01', '2026-03-10', '69', '1000');
      expect(t).toHaveLength(3);
      const suma = t.reduce((s, x) => s + Number(x.importe), 0);
      expect(suma.toFixed(2)).toBe('1000.00');
    });

    it('el centavo se le quita al mes MAS LARGO, no al primero', () => {
      const t = prorratearPorDias('2026-01-01', '2026-03-10', '69', '1000');
      // dias: 31 / 28 / 10 ; sin ajuste: 449.28 + 405.80 + 144.93 = 1000.01
      expect(t.map((x) => x.dias)).toEqual([31, 28, 10]);
      expect(Number(t[0].importe)).toBe(449.27);   // enero, el mas largo, lo absorbe
      expect(Number(t[1].importe)).toBe(405.80);
      expect(Number(t[2].importe)).toBe(144.93);
    });

    it('y tambien cuando el redondeo deja el centavo de MENOS', () => {
      // del 01/01 al 10/03 por $2,450 el redondeo deja 2,449.99
      const t = prorratearPorDias('2026-01-01', '2026-03-10', '69', '2450');
      const suma = t.reduce((s, x) => s + Number(x.importe), 0);
      expect(suma.toFixed(2)).toBe('2450.00');
      expect(Number(t[0].importe)).toBe(1100.73);  // enero recibe el centavo
    });

    it('OJO AL FORMATO: no trae ceros de relleno', () => {
      /* $405.80 vuelve como '405.8', igual que lo hace el driver de Postgres
       * (ERRORES #170). Quien compare texto en vez de cifra se va a equivocar,
       * y quien lo muestre tal cual vera "405.8" en una columna de pesos: la
       * pantalla tiene que formatearlo. */
      const t = prorratearPorDias('2026-01-01', '2026-03-10', '69', '1000');
      expect(t[1].importe).toBe('405.8');
      expect(Number(t[1].importe)).toBe(405.80);
    });

    it('con dos trozos el redondeo cuadra solo, y aun asi se comprueba', () => {
      const t = prorratearPorDias('2026-02-15', '2026-03-15', '29', '100');
      const suma = t.reduce((s, x) => s + Number(x.importe), 0);
      expect(suma.toFixed(2)).toBe('100.00');
    });
  });

  it('una factura dentro de un solo mes no se parte', () => {
    const t = prorratearPorDias('2026-03-01', '2026-03-31', '1000', '2450');
    expect(t).toHaveLength(1);
    expect(t[0].dias).toBe(31);
    expect(t[0].cantidad).toBe('1000');
    expect(Number(t[0].importe)).toBeCloseTo(2450, 2);
  });

  it('un solo dia es un dia, no cero', () => {
    const t = prorratearPorDias('2026-03-10', '2026-03-10', '50', '122.50');
    expect(t).toHaveLength(1);
    expect(t[0].dias).toBe(1);
  });

  it('una factura que cruza el ano parte bien', () => {
    const t = prorratearPorDias('2026-12-20', '2027-01-20', '1000', '2450');
    expect(t).toHaveLength(2);
    expect(t[0]).toMatchObject({ anio: 2026, mes: 12, dias: 12 });
    expect(t[1]).toMatchObject({ anio: 2027, mes: 1, dias: 20 });
  });

  it('cubre tres meses si hace falta', () => {
    const t = prorratearPorDias('2026-01-20', '2026-03-10', '1000', '2450');
    expect(t).toHaveLength(3);
    expect(t.map((x) => x.mes)).toEqual([1, 2, 3]);
  });

  it('un ano bisiesto cuenta el 29 de febrero', () => {
    const t = prorratearPorDias('2028-02-01', '2028-02-29', '100', '100');
    expect(t[0].dias).toBe(29);
  });

  it('un periodo al reves se rechaza', () => {
    expect(() => prorratearPorDias('2026-03-15', '2026-02-15', '1', '1'))
      .toThrow(/acaba antes de empezar/i);
  });

  it('una fecha mal escrita se rechaza', () => {
    expect(() => prorratearPorDias('15/02/2026', '2026-03-15', '1', '1'))
      .toThrow(/AAAA-MM-DD/);
  });

  /* LAS FECHAS SON FECHAS. Un prorrateo que se corriera un dia por la zona
   * horaria movería energia de un mes a otro, y eso cambia el costo de los dos
   * meses. Por eso se usa Date.UTC y nunca toISOString sobre una fecha local. */
  it('el primer dia del mes no se cuenta en el mes anterior', () => {
    const t = prorratearPorDias('2026-03-01', '2026-03-05', '5', '5');
    expect(t).toHaveLength(1);
    expect(t[0].mes).toBe(3);
    expect(t[0].dias).toBe(5);
  });

  it('el ultimo dia del mes no se cuenta en el siguiente', () => {
    const t = prorratearPorDias('2026-03-28', '2026-03-31', '4', '4');
    expect(t).toHaveLength(1);
    expect(t[0].mes).toBe(3);
  });
});

// ===========================================================================
describe('LA CONCILIACION: lo que NO se reparte solo', () => {
  /* La suma de lo estimado nunca da la factura. Repartir esa diferencia a
   * ciegas infla el costo de todo lo que se fabrico ese mes (garantia G12). Y
   * hay una parte que no puede entrar al inventario por mas que se quiera: la
   * de oficina y ventas (garantia G13). */

  it('el factor es 1.354839: por cada kWh estimado llegaron 1.35', () => {
    const c = conciliar('3100', '4200');
    expect(c.factor).toBe('1.354839');
  });

  it('la diferencia son 1,100 kWh', () => {
    expect(conciliar('3100', '4200').diferencia).toBe('1100');
  });

  describe('DOS PORCENTAJES, los dos ciertos', () => {
    /* Confundirlos es facil y cambia la conversacion. Por eso van los dos con
     * nombre, en vez de uno llamado "la diferencia". */
    it('la factura trae 35.48% mas de lo estimado', () => {
      expect(conciliar('3100', '4200').diferenciaPctSobreEstimado).toBe('35.48');
    });

    it('y la diferencia es el 26.19% de la factura', () => {
      expect(conciliar('3100', '4200').diferenciaPctSobreFactura).toBe('26.19');
    });

    it('el aviso dice los dos, para que nadie lea el que no es', () => {
      const c = conciliar('3100', '4200');
      expect(c.aviso).toContain('35.48');
      expect(c.aviso).toContain('26.19');
    });
  });

  it('NACE SIN DECIDIR: el motor ensena, no reparte', () => {
    const c = conciliar('3100', '4200');
    expect(c.decidida).toBe(false);
  });

  it('y dice que puede ser esa diferencia', () => {
    const c = conciliar('3100', '4200');
    expect(c.candidatos).toHaveLength(3);
    expect(c.candidatos.join(' ')).toMatch(/alumbrado/i);
    expect(c.candidatos.join(' ')).toMatch(/oficina/i);
    expect(c.candidatos.join(' ')).toMatch(/sin producir/i);
  });

  it('EL GASTO DE OFICINA NO ENTRA AL INVENTARIO, y se dice', () => {
    const c = conciliar('3100', '4200');
    const oficina = c.candidatos.find((x) => /oficina/i.test(x))!;
    expect(oficina).toMatch(/GASTO/);
    expect(oficina).toMatch(/no al inventario/i);
  });

  it('el aviso pide decidir, no informa y ya', () => {
    const c = conciliar('3100', '4200');
    expect(c.aviso).toMatch(/NO se reparte sola/i);
    expect(c.aviso).toMatch(/hay que decir/i);
  });

  describe('cuando ya se decidio', () => {
    it('un reparto que cuadra se acepta', () => {
      const c = conciliar('3100', '4200',
        { aIndirectos: '600', aGasto: '300', aOciosa: '200' });
      expect(c.decidida).toBe(true);
    });

    it('y el aviso dice como quedo', () => {
      const c = conciliar('3100', '4200',
        { aIndirectos: '600', aGasto: '300', aOciosa: '200' });
      expect(c.aviso).toContain('600');
      expect(c.aviso).toContain('indirectos');
      expect(c.aviso).toMatch(/gasto del periodo/i);
    });

    it('UN REPARTO QUE NO CUADRA SE RECHAZA', () => {
      expect(() => conciliar('3100', '4200',
        { aIndirectos: '600', aGasto: '300', aOciosa: '100' }))
        .toThrow(/Tienen que cuadrar/i);
    });

    /* Las cuatro de abajo nacen del sabotaje S112: aflojar la tolerancia a un
     * kWh entero no rompia nada, porque los repartos que probaba o cuadraban
     * exacto o fallaban por cientos. La frontera hay que fijarla. */
    describe('LA TOLERANCIA ES DE REDONDEO, NO DE CAPTURA', () => {
      it('un micro-kWh de residuo pasa: es lo que deja repartir por porcentaje', () => {
        const c = conciliar('3100', '4200',
          { aIndirectos: '550', aGasto: '330', aOciosa: '219.999999' });
        expect(c.decidida).toBe(true);
      });

      it('una DECIMA de kWh ya no pasa', () => {
        expect(() => conciliar('3100', '4200',
          { aIndirectos: '550', aGasto: '330', aOciosa: '219.9' }))
          .toThrow(/Tienen que cuadrar/i);
      });

      it('MEDIO kWh tampoco: eso es captura, no redondeo', () => {
        expect(() => conciliar('3100', '4200',
          { aIndirectos: '550', aGasto: '330', aOciosa: '219.5' }))
          .toThrow(/Tienen que cuadrar/i);
      });

      it('y el mensaje dice cuanto sobra, para poder corregirlo', () => {
        expect.hasAssertions();
        try {
          conciliar('3100', '4200',
            { aIndirectos: '550', aGasto: '330', aOciosa: '200' });
            } catch (e: any) {
          expect(e.message).toMatch(/sobran 20/);
        }
      });
    });

    /* Las de abajo nacen de S113 y S114: la aritmetica dejaba pasar un deficit
     * y partes negativas, y solo las frenaba el CHECK de la base. Un CHECK dice
     * "viola la restriccion"; esto dice que esta mal y donde mirar. */
    describe('UN DEFICIT NO SE REPARTE', () => {
      it('si lo estimado pasa a la factura, no hay nada que repartir', () => {
        expect(() => conciliar('5000', '4200',
          { aIndirectos: '0', aGasto: '0', aOciosa: '-800' }))
          .toThrow(/no hay diferencia que repartir/i);
      });

      it('ni aunque el reparto cuadre con el deficit', () => {
        expect(() => conciliar('5000', '4200',
          { aIndirectos: '-400', aGasto: '-400', aOciosa: '0' }))
          .toThrow(/no hay diferencia que repartir/i);
      });

      it('y el mensaje manda a buscar la factura que falta', () => {
        expect.hasAssertions();
        try {
          conciliar('5000', '4200', { aIndirectos: '0', aGasto: '0', aOciosa: '-800' });
            } catch (e: any) {
          expect(e.message).toMatch(/falta capturar alguna factura/i);
          expect(e.message).toMatch(/800/);
        }
      });
    });

    describe('NINGUNA PARTE PUEDE SER NEGATIVA', () => {
      it('aunque la suma cuadre', () => {
        // 1200 - 100 = 1100, la suma cuadra, pero una parte es negativa
        expect(() => conciliar('3100', '4200',
          { aIndirectos: '1200', aGasto: '-100', aOciosa: '0' }))
          .toThrow(/ninguna puede ser menor que cero/i);
      });

      it('y el mensaje dice CUAL parte', () => {
        expect.hasAssertions();
        try {
          conciliar('3100', '4200',
            { aIndirectos: '1200', aGasto: '-100', aOciosa: '0' });
            } catch (e: any) {
          expect(e.message).toMatch(/gasto del periodo/i);
          expect(e.message).toMatch(/-100/);
        }
      });

      it('se revisan las tres, no solo la primera', () => {
        expect(() => conciliar('3100', '4200',
          { aIndirectos: '1150', aGasto: '0', aOciosa: '-50' }))
          .toThrow(/capacidad ociosa/i);
      });

      it('cero si es valido: una bolsa puede quedar vacia', () => {
        const c = conciliar('3100', '4200',
          { aIndirectos: '1100', aGasto: '0', aOciosa: '0' });
        expect(c.decidida).toBe(true);
      });
    });

    it('y el mensaje dice que pasa si no cuadra', () => {
      expect.hasAssertions();
      try {
        conciliar('3100', '4200', { aIndirectos: '1', aGasto: '1', aOciosa: '1' });
        } catch (e: any) {
        expect(e.message).toMatch(/sin explicar o explicados dos veces/i);
      }
    });

    it('repartir de mas tampoco pasa', () => {
      expect(() => conciliar('3100', '4200',
        { aIndirectos: '600', aGasto: '300', aOciosa: '500' }))
        .toThrow(/Tienen que cuadrar/i);
    });

    it('todo a una sola bolsa cuadra si suma', () => {
      const c = conciliar('3100', '4200',
        { aIndirectos: '1100', aGasto: '0', aOciosa: '0' });
      expect(c.decidida).toBe(true);
    });
  });

  describe('casos de borde', () => {
    it('sin estimado no hay factor y lo dice', () => {
      const c = conciliar('0', '4200');
      expect(c.factor).toBeNull();
      expect(c.aviso).toMatch(/captura el método de estimación/i);
    });

    it('si lo estimado pasa a la factura, la diferencia es negativa', () => {
      const c = conciliar('5000', '4200');
      expect(Number(c.diferencia)).toBeLessThan(0);
      expect(Number(c.factor)).toBeLessThan(1);
    });

    it('cuadrar exacto deja la diferencia en cero', () => {
      const c = conciliar('4200', '4200');
      expect(c.diferencia).toBe('0');
      expect(c.factor).toBe('1');
    });
  });
});

// ===========================================================================
describe('CUANTO CUESTA UNA HORA', () => {
  /* LA TARIFA NO ES EL SALARIO. Un operario de $60 la hora cuesta mas que $60:
   * lleva aguinaldo, vacaciones, prima, IMSS e INFONAVIT. */

  const vacio = {
    costoDirectoHora: '0', factorPrestaciones: '0', depreciacionHora: '0',
    mantenimientoHora: '0', energiaHora: '0', otrosHora: '0',
  };

  it('un sueldo de $60 con 35% de cargas cuesta $81 la hora', () => {
    const t = armarTarifa({ ...vacio, costoDirectoHora: '60', factorPrestaciones: '35' });
    expect(t.directo).toBe('60');
    expect(t.prestaciones).toBe('21');
    expect(t.manoObra).toBe('81');
    expect(t.total).toBe('81');
  });

  it('las prestaciones se ven aparte, no escondidas en el total', () => {
    const t = armarTarifa({ ...vacio, costoDirectoHora: '60', factorPrestaciones: '35' });
    expect(t.desglose.join(' ')).toMatch(/Prestaciones y cargas \(35%\)/);
  });

  it('SIN factor de prestaciones, avisa que el numero miente', () => {
    const t = armarTarifa({ ...vacio, costoDirectoHora: '60' });
    expect(t.prestaciones).toBe('0');
    expect(t.desglose.join(' ')).toMatch(/aguinaldo, vacaciones, prima, IMSS e INFONAVIT/);
    expect(t.desglose.join(' ')).toMatch(/cuesta menos en el papel/i);
  });

  it('una maquina suma depreciacion, mantenimiento y energia', () => {
    const t = armarTarifa({
      ...vacio, depreciacionHora: '12.50', mantenimientoHora: '4', energiaHora: '91.56' });
    expect(t.manoObra).toBe('0');
    expect(t.indirecto).toBe('108.06');
    expect(t.total).toBe('108.06');
  });

  it('un recurso mixto suma las dos partes', () => {
    const t = armarTarifa({
      ...vacio, costoDirectoHora: '60', factorPrestaciones: '35',
      depreciacionHora: '12.50', otrosHora: '2.50' });
    expect(t.manoObra).toBe('81');
    expect(t.indirecto).toBe('15');
    expect(t.total).toBe('96');
  });

  it('un factor negativo se rechaza', () => {
    expect(() => armarTarifa({ ...vacio, costoDirectoHora: '60', factorPrestaciones: '-5' }))
      .toThrow(/no puede ser negativo/i);
  });

  it('una tarifa en ceros da cero y no revienta', () => {
    expect(armarTarifa(vacio).total).toBe('0');
  });

  it('un factor de 100% duplica el sueldo', () => {
    const t = armarTarifa({ ...vacio, costoDirectoHora: '50', factorPrestaciones: '100' });
    expect(t.manoObra).toBe('100');
  });
});

// ===========================================================================
describe('LA DEPRECIACION POR HORA', () => {
  /* LA TASA VA COMO FRACCION: 0.10 para el 10%, igual que la columna
   * activos_fijos.tasa_anual, que tiene un CHECK de 0 a 1. Y la base es el MOI
   * completo, no (MOI - residual), para cuadrar con la poliza mensual que arma
   * calcularDepreciacion (ERRORES #174). */

  it('una maquina de $400,000 al 10% con 160 horas da $20.833333/h', () => {
    // 400000 x 0.10 = 40000 al ano ; / 12 = 3333.33 al mes ; / 160 horas
    expect(depreciacionPorHora('400000', '0.10', '160')).toBe('20.833333');
  });

  it('LA TASA ES FRACCION: un 10 se rechaza, no se interpreta como 10%', () => {
    /* Sin este freno, pasar 10 daria 2,083 pesos la hora -cien veces mas- y
     * nada avisaria: la cifra es plausible para una maquina grande. */
    expect(() => depreciacionPorHora('400000', '10', '160'))
      .toThrow(/va como fracción/i);
  });

  it('y el mensaje dice que pasaria si se aceptara', () => {
    expect.hasAssertions();
    try {
      depreciacionPorHora('400000', '10', '160');
    } catch (e: any) {
      expect(e.message).toMatch(/0\.10 para el 10%, no 10/);
      expect(e.message).toMatch(/varias veces en un año/i);
    }
  });

  it('una tasa de 1 -depreciar todo en un ano- se acepta', () => {
    // El limite del CHECK de la base es 1, asi que 1 tiene que pasar.
    expect(depreciacionPorHora('120000', '1', '100')).toBe('100');
  });

  it('SIN HORAS NORMALES se detiene y explica por que', () => {
    expect.hasAssertions();
    try {
      depreciacionPorHora('400000', '0.10', '0');
    } catch (e: any) {
      expect(e.message).toMatch(/no se usan las horas reales/i);
      expect(e.message).toMatch(/estar parada dentro del producto/i);
    }
  });

  it('una tasa de cero -terreno, no se deprecia- da cero', () => {
    expect(depreciacionPorHora('400000', '0', '160')).toBe('0');
  });

  it('un MOI en cero da cero', () => {
    expect(depreciacionPorHora('0', '0.10', '160')).toBe('0');
  });

  it('mas horas normales abaratan la hora', () => {
    const uno = Number(depreciacionPorHora('400000', '0.10', '160'));
    const dos = Number(depreciacionPorHora('400000', '0.10', '320'));
    expect(dos).toBeCloseTo(uno / 2, 5);   // 6 decimales truncados: el ultimo baila
  });

  it('coincide con la poliza mensual AL CENTAVO', () => {
    /* La comprobacion que importa: si estas dos cifras se separan, la tarifa
     * por hora y la poliza de depreciacion cuentan historias distintas de la
     * misma maquina y el cierre no cuadra.
     *
     * Cuadra al centavo, no al micropeso: la tarifa se guarda con 6 decimales
     * y 20.833333 x 160 da 3,333.33328 contra los 3,333.33333 de la poliza.
     * Son 5 cienmilesimas de peso, siempre hacia abajo porque se trunca. La
     * garantia G9 es que los centavos cuadran, y cuadran. */
    const porHora = Number(depreciacionPorHora('400000', '0.10', '160'));
    const mensualDeLaPoliza = 400000 * 0.10 / 12;
    expect(porHora * 160).toBeCloseTo(mensualDeLaPoliza, 2);
  });

  it('y el residuo del truncado va SIEMPRE hacia abajo, nunca hacia arriba', () => {
    /* Importa saber la direccion: un sesgo hacia arriba aplicaria mas
     * depreciacion de la que la poliza reconoce, y eso infla el inventario. */
    const porHora = Number(depreciacionPorHora('400000', '0.10', '160'));
    expect(porHora * 160).toBeLessThanOrEqual(400000 * 0.10 / 12);
  });
});

// ===========================================================================
describe('EL COSTO DE ESTAR PARADO (garantia G3)', () => {
  /* De las reglas que mas dinero mueven. Si una maquina puede dar 160 horas y
   * trabajo 40, dividir entre 40 cuadruplica el costo de cada pieza y mete en
   * el inventario el precio de estar parada. Al venderlas, el margen miente. */

  it('con 40 de 160 horas, tres cuartas partes no se absorben', () => {
    const a = absorcion('160', '40', '100');
    expect(a.absorbido).toBe('4000');
    expect(a.noAbsorbido).toBe('12000');
    expect(a.ocupacionPct).toBe('25');
  });

  it('EL NO ABSORBIDO VA AL RESULTADO, y el aviso lo dice', () => {
    const a = absorcion('160', '40', '100');
    expect(a.aviso).toMatch(/resultado del periodo/i);
    expect(a.aviso).toMatch(/NO al costo del producto/);
    // Se lee como dinero: «$12,000.00», no «$12000» (se vio en la pantalla de capacidad).
    expect(a.aviso).toContain('Los $12,000.00 de capacidad no usada');
  });

  it('a plena capacidad no sobra nada', () => {
    const a = absorcion('160', '160', '100');
    expect(a.noAbsorbido).toBe('0');
    expect(a.ocupacionPct).toBe('100');
    expect(a.aviso).toBeUndefined();
  });

  it('pasarse de la capacidad normal avisa que hay que revisarla', () => {
    const a = absorcion('160', '200', '100');
    expect(Number(a.noAbsorbido)).toBeLessThan(0);
    expect(a.aviso).toMatch(/tiempo extra|capacidad normal esta/i);
  });

  it('una maquina parada del todo no absorbe nada', () => {
    const a = absorcion('160', '0', '100');
    expect(a.absorbido).toBe('0');
    expect(a.noAbsorbido).toBe('16000');
    expect(a.ocupacionPct).toBe('0');
  });

  it('absorbido + no absorbido = el costo de la capacidad', () => {
    const a = absorcion('160', '37', '123.456789');
    expect(Number(a.absorbido) + Number(a.noAbsorbido))
      .toBeCloseTo(160 * 123.456789, 2);
  });

  it('sin horas normales se detiene', () => {
    expect(() => absorcion('0', '40', '100')).toThrow(/mayores que cero/i);
  });
});

// ===========================================================================
describe('LA HERRAMIENTA QUE SE GASTA POR USO', () => {
  /* Un molde de suelas dura unas 50,000 inyecciones. Su costo se reparte entre
   * esas, NO se carga al lote que lo estreno. */

  it('un molde de $85,000 para 50,000 inyecciones cuesta $1.70 la pieza', () => {
    expect(costoPorPiezaHerramienta('85000', '50000')).toBe('1.7');
  });

  it('SIN VIDA UTIL se detiene y dice que pasaria', () => {
    expect.hasAssertions();
    try {
      costoPorPiezaHerramienta('85000', '0');
    } catch (e: any) {
      expect(e.message).toMatch(/encarece ese lote y abarata los demás/i);
    }
  });

  it('una vida util negativa se rechaza', () => {
    expect(() => costoPorPiezaHerramienta('85000', '-1')).toThrow(/vida útil/i);
  });

  it('el reparto completo devuelve el costo del molde', () => {
    const porPieza = costoPorPiezaHerramienta('85000', '50000');
    expect(Number(porPieza) * 50000).toBeCloseTo(85000, 2);
  });
});
