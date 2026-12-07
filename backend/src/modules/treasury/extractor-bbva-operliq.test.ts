/**
 * BBVA CON COLUMNAS OPER / LIQ — EL LADO QUE EL PDF NO DICE.
 *
 * En esta plantilla CARGOS y ABONOS son dos columnas, pero al extraer el texto
 * los espacios se colapsan: llega UN importe y nada dice de qué columna salió.
 * Y los dos saldos (operación y liquidación) se imprimen sólo en algunos
 * renglones, no en todos.
 *
 * El lado sale de la aritmética que el banco mismo firma: la tanda que termina
 * en un renglón con saldo tiene que sumar, con signo, la diferencia de saldos.
 * Lo que se prueba aquí es que de ahí sale el lado correcto, que el concepto
 * sólo sirve de pista, y que cuando el saldo NO alcanza para decidir el
 * movimiento queda EN DUDA en vez de salir adivinado.
 *
 * Los fragmentos están armados con la forma real del documento (fechas pegadas,
 * importes pegados al texto, saldos sólo al cierre de cada tanda).
 */
import { extraerMovimientos } from './extractor-movimientos.service';

/** Carátula mínima para que el lector reconozca BBVA y su periodo. */
const CARATULA = [
  'BBVA MEXICO, S.A., INSTITUCION DE BANCA MULTIPLE, GRUPO FINANCIERO BBVA MEXICO',
  'R.F.C. BBA830831LJ2',
  'PeriodoDEL 01/02/2024 AL 29/02/2024',
  'MAESTRA PYME BBVA',
  'Detalle de Movimientos Realizados',
  'FECHASALDO',
  'OPERLIQDESCRIPCIÓNREFERENCIACARGOSABONOSOPERACIÓNLIQUIDACIÓN',
].join('\n');

const COMPORTAMIENTO = (anterior: string, final: string) => [
  'Comportamiento',
  `Saldo Anterior${anterior}`,
  `Saldo Final (+)${final}`,
].join('\n');

const leer = (cuerpo: string[], anterior: string, final: string) =>
  extraerMovimientos([CARATULA, ...cuerpo, COMPORTAMIENTO(anterior, final)].join('\n'), { anio: 2024, mes: 2 });

describe('BBVA OPER/LIQ: el lado sale del saldo, no del texto', () => {
  it('reparte una tanda de tres abonos contra el saldo que cierra la tanda', () => {
    /* 31,981.30 + 11,513.26 + 1,740.00 + 883.00 = 46,117.56, el saldo que el
     * banco imprime en el último renglón. Los dos primeros no traen saldo. */
    const r = leer([
      '01/FEB01/FEBSPEI RECIBIDOSANTANDER11,513.26',
      '01/FEB01/FEBSPEI RECIBIDOBANAMEX1,740.00',
      '01/FEB01/FEBSPEI RECIBIDOHSBC883.0046,117.5646,023.06',
    ], '31,981.30', '46,117.56');

    expect(r.banco).toBe('BBVA');
    expect(r.movimientos).toHaveLength(3);
    expect(r.movimientos.map((m) => m.deposito)).toEqual([11513.26, 1740, 883]);
    expect(r.movimientos.every((m) => m.retiro === 0)).toBe(true);
    expect(r.cuadra).toBe(true);
    expect(r.movimientos.some((m) => m.duda)).toBe(false);
  });

  it('distingue el cargo del abono dentro de la MISMA tanda', () => {
    /* 46,117.56 + 4,056.23 − 42,000.00 − 94.50 = 8,079.29. Nada en el texto
     * dice que el SPEI enviado y la compra son cargos: lo dice el saldo. */
    const r = leer([
      '02/FEB02/FEBSPEI RECIBIDOSANTANDER4,056.23',
      '02/FEB02/FEBSPEI ENVIADO BANORTE42,000.00',
      '02/FEB01/FEBLA RECETA DEL BUEN SAM94.508,079.298,079.29',
    ], '46,117.56', '8,079.29');

    expect(r.movimientos.map((m) => [m.retiro, m.deposito])).toEqual([
      [0, 4056.23], [42000, 0], [94.5, 0],
    ]);
    expect(r.cuadra).toBe(true);
  });

  it('«PAGO CUENTA DE TERCERO» puede ser abono: el saldo manda sobre la palabra', () => {
    /* Suena a pago que sale, y aquí ENTRA (un tercero depositó desde su propia
     * cuenta BBVA): 12,159.44 + 200.00 = 12,359.44. */
    const r = leer([
      '05/FEB06/FEBPAGO CUENTA DE TERCERO200.0012,359.448,763.73',
    ], '12,159.44', '12,359.44');

    expect(r.movimientos[0].deposito).toBe(200);
    expect(r.movimientos[0].retiro).toBe(0);
    expect(r.movimientos[0].duda).toBe(false);
  });

  it('un SPEI DEVUELTO entra y un CHEQUE DEVUELTO sale: «devuelto» voltea lo que devuelve', () => {
    /* 1,000.00 + 500.00 (SPEI devuelto, regresa lo enviado) − 300.00 (cheque
     * depositado que rebotó) = 1,200.00. Ninguna palabra lo dice; el saldo sí. */
    const r = leer([
      '10/FEB10/FEBSPEI DEVUELTOHSBC500.00',
      '10/FEB10/FEBCHEQUE DEVUELTO300.001,200.001,200.00',
    ], '1,000.00', '1,200.00');

    expect(r.movimientos[0].deposito).toBe(500);
    expect(r.movimientos[1].retiro).toBe(300);
    expect(r.cuadra).toBe(true);
  });

  it('aprende del propio estado: lo que el diccionario no conoce se resuelve una vez y vale para todas', () => {
    /* «VENTAS DEBITO» de una terminal es abono y su comisión es cargo. La
     * primera tanda lo resuelve con el saldo; la segunda —que trae el mismo
     * concepto— ya nace resuelta. */
    const r = leer([
      '01/FEB01/FEBVENTAS DEBITO1,000.00',
      '01/FEB01/FEBCOMISION VENTAS DEBITO17.501,982.501,982.50',
      '02/FEB02/FEBVENTAS DEBITO2,000.00',
      '02/FEB02/FEBCOMISION VENTAS DEBITO35.003,947.503,947.50',
    ], '1,000.00', '3,947.50');

    expect(r.movimientos.map((m) => [m.retiro, m.deposito])).toEqual([
      [0, 1000], [17.5, 0], [0, 2000], [35, 0],
    ]);
    expect(r.cuadra).toBe(true);
  });

  it('el saldo fija dónde acaba la descripción y empieza el importe', () => {
    /* «FARM GUAD 125967.00» se puede leer como 125 + 967.00 o como 1259 +
     * 67.00: las dos son importes válidos. El saldo dice que es la segunda
     * (10,000.00 − 2,121.71 − 67.00 = 7,811.29) y así queda la descripción. */
    const r = leer([
      '29/FEB27/FEBHEB AGUASCALIENTES2,121.71',
      '29/FEB28/FEBFARM GUAD 125967.007,811.297,811.29',
    ], '10,000.00', '7,811.29');

    expect(r.movimientos[1].concepto).toBe('FARM GUAD 1259');
    expect(r.movimientos[1].retiro).toBe(67);
    expect(r.cuadra).toBe(true);
  });

  it('NO adivina: si el saldo no decide, el movimiento queda en duda y se avisa', () => {
    /* Tres movimientos de un concepto que de veras va de los dos lados y un
     * saldo que no se movió: los cargos tienen que sumar 300.00, y eso se
     * logra con el de 300.00 O con los de 100.00 y 200.00. Dos lecturas que
     * cuadran igual: el saldo no decide y no se inventa cuál es. */
    const r = leer([
      '15/FEB15/FEBPAGO CUENTA DE TERCERO100.00',
      '15/FEB15/FEBPAGO CUENTA DE TERCERO200.00',
      '15/FEB15/FEBPAGO CUENTA DE TERCERO300.001,000.001,000.00',
    ], '1,000.00', '1,000.00');

    expect(r.movimientos).toHaveLength(3);
    expect(r.movimientos.every((m) => m.duda)).toBe(true);
    expect(r.avisos.join(' ')).toMatch(/EN DUDA/);
    expect(r.movimientos[0].advertencia).toMatch(/cargo o abono/);
  });

  it('cuando el reparto es claro pero no CUÁL renglón, marca sólo los empatados', () => {
    /* Dos movimientos de 100.00 y un saldo que no se movió: uno es cargo y el
     * otro abono, de eso no hay duda. Cuál es cuál no lo dice el saldo, y en
     * la referencia no va lo mismo: esos dos quedan marcados. */
    const r = leer([
      '15/FEB15/FEBPAGO CUENTA DE TERCERO100.00',
      '15/FEB15/FEBPAGO CUENTA DE TERCERO100.001,000.001,000.00',
    ], '1,000.00', '1,000.00');

    expect(r.totalRetiros).toBe(100);
    expect(r.totalDepositos).toBe(100);
    expect(r.cuadra).toBe(true);
    expect(r.movimientos.every((m) => m.duda)).toBe(true);
    expect(r.movimientos[0].advertencia).toMatch(/mismo importe/);
  });
});

describe('BBVA OPER/LIQ: la fecha, el periodo y la referencia', () => {
  it('la fecha del movimiento es la de OPERACIÓN, y la de liquidación va en la referencia', () => {
    const r = leer([
      '04/FEB06/FEBSPEI RECIBIDOBANORTE1,006.1512,159.4410,843.49',
    ], '11,153.29', '12,159.44');

    expect(r.movimientos[0].fecha).toBe('2024-02-04');
    expect(r.movimientos[0].referencia).toMatch(/liquida 06\/FEB/);
  });

  it('no repite la liquidación cuando es el mismo día', () => {
    const r = leer([
      '04/FEB04/FEBSPEI RECIBIDOBANORTE1,006.1512,159.4412,159.44',
    ], '11,153.29', '12,159.44');

    expect(r.movimientos[0].referencia).not.toMatch(/liquida/);
  });

  it('el banco de la contraparte sale del concepto y se va a la referencia', () => {
    /* «SPEI RECIBIDOBANORTE» no es un concepto: es el concepto con el banco
     * pegado. Separarlos hace que TODOS los SPEI recibidos sean un concepto,
     * que es lo que permite aprender su lado una sola vez. */
    const r = leer([
      '04/FEB04/FEBSPEI RECIBIDOBANORTE1,006.1512,159.4412,159.44',
    ], '11,153.29', '12,159.44');

    expect(r.movimientos[0].concepto).toBe('SPEI RECIBIDO');
    expect(r.movimientos[0].referencia).toMatch(/BANORTE/);
  });

  it('el COD. de operación se separa y se guarda en la referencia', () => {
    const r = leer([
      '01/FEB01/FEB T20 SPEI RECIBIDOHSBC450.001,450.001,450.00',
    ], '1,000.00', '1,450.00');

    expect(r.movimientos[0].concepto).toBe('SPEI RECIBIDO');
    expect(r.movimientos[0].referencia).toMatch(/COD T20/);
  });

  it('«IVA COM…» no se confunde con un COD.: un código trae dígito', () => {
    const r = leer([
      '07/FEB07/FEBSERV BANCA INTERNET20.00',
      '07/FEB07/FEBIVA COM SERV BCA INTERNET3.20976.80976.80',
    ], '1,000.00', '976.80');

    expect(r.movimientos[1].concepto).toMatch(/^IVA COM/);
    expect(r.movimientos[1].referencia).not.toMatch(/COD/);
    expect(r.movimientos[1].retiro).toBe(3.2);
  });

  it('el saldo que se guarda es el de OPERACIÓN, y sólo donde el banco lo imprime', () => {
    const r = leer([
      '01/FEB01/FEBSPEI RECIBIDOSANTANDER500.00',
      '01/FEB01/FEBSPEI RECIBIDOHSBC500.002,000.001,900.00',
    ], '1,000.00', '2,000.00');

    expect(r.movimientos[0].saldo).toBeNull();
    expect(r.movimientos[1].saldo).toBe(2000);
  });

  it('lee el periodo de la carátula, aunque venga con la etiqueta pegada', () => {
    const r = leer([
      '01/FEB01/FEBSPEI RECIBIDOHSBC500.001,500.001,500.00',
    ], '1,000.00', '1,500.00');

    expect(r.periodo).toEqual({ inicio: '2024-02-01', fin: '2024-02-29' });
  });
});

describe('BBVA OPER/LIQ: cuando el documento no cuadra, lo dice', () => {
  it('avisa cuando el saldo final declarado no coincide con el arrastre', () => {
    const r = leer([
      '01/FEB01/FEBSPEI RECIBIDOHSBC500.001,500.001,500.00',
    ], '1,000.00', '9,999.99');

    expect(r.cuadra).toBe(false);
    expect(r.avisos.join(' ')).toMatch(/NO CUADRA/);
  });

  it('avisa cuando los totales del resumen no coinciden con lo leído', () => {
    const texto = [
      CARATULA,
      '01/FEB01/FEBSPEI RECIBIDOHSBC500.001,500.001,500.00',
      'Comportamiento',
      'Saldo Anterior1,000.00',
      'Depósitos / Abonos (+)17,777.77',
      'Saldo Final (+)1,500.00',
    ].join('\n');
    const r = extraerMovimientos(texto, { anio: 2024, mes: 2 });

    expect(r.avisos.join(' ')).toMatch(/abonos suman/);
  });

  it('no confunde el conteo pegado al total con otra cifra', () => {
    /* «(+)1500.00» es un conteo de 1 y un importe de 500.00: el corte es
     * ambiguo, así que el total no se parsea, se VERIFICA contra lo leído. */
    const texto = [
      CARATULA,
      '01/FEB01/FEBSPEI RECIBIDOHSBC500.001,500.001,500.00',
      'Comportamiento',
      'Saldo Anterior1,000.00',
      'Depósitos / Abonos (+)1500.00',
      'Saldo Final (+)1,500.00',
    ].join('\n');
    const r = extraerMovimientos(texto, { anio: 2024, mes: 2 });

    expect(r.avisos.join(' ')).not.toMatch(/abonos suman/);
  });
});
