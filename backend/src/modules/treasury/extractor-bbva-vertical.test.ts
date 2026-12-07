/**
 * BBVA EN VERTICAL — LA MISMA PLANTILLA, PARTIDA EN TRES RENGLONES.
 *
 * El contrato de persona física («TARJETA BASICA BBVA») imprime las mismas
 * columnas OPER/LIQ que el de empresa, pero el extractor de PDF reparte cada
 * movimiento en tres renglones de texto:
 *
 *     27/DIC29/DIC                 <- las dos fechas, solas
 *     RECARGAS Y PAQUETES BMOV     <- la descripción
 *     300.008,204.146,890.86       <- importe + saldo operación + saldo liquidación
 *        27/DIC 13:51 AUT:087735…  <- la referencia, sangrada
 *
 * El método para deducir el lado no cambia —lo sigue diciendo el saldo—; lo
 * único distinto es DÓNDE EMPIEZA Y TERMINA UNA FILA. Por eso no hay lector
 * nuevo: se arma la fila y se le entrega al que ya existe.
 *
 * Los fragmentos son recortes reales de dos estados de enero y febrero de 2026,
 * con sus cifras: cada tanda cierra en el saldo que el banco imprime.
 */
import { extraerMovimientos } from './extractor-movimientos.service';

/** Carátula de esta plantilla. Ojo: el saldo final va SIN "(+)". */
const CARATULA = [
  'BBVA MEXICO, S.A., INSTITUCION DE BANCA MULTIPLE, GRUPO FINANCIERO BBVA MEXICO',
  'R.F.C. BBA830831LJ2',
  'PeriodoDEL 27/12/2025 AL 26/01/2026',
  'TARJETA BASICA BBVA',
  'Detalle de Movimientos Realizados',
  'FECHASALDO',
  'OPERLIQDESCRIPCIONREFERENCIACARGOS   ABONOS  OPERACIONLIQUIDACION',
].join('\n');

const COMPORTAMIENTO = (anterior: string, final: string) => [
  'Comportamiento',
  `Saldo Anterior${anterior}`,
  `Saldo Final${final}`,
].join('\n');

const leer = (cuerpo: string[], anterior: string, final: string) =>
  extraerMovimientos([CARATULA, ...cuerpo, COMPORTAMIENTO(anterior, final)].join('\n'), { anio: 2026, mes: 1 });

describe('BBVA en vertical: primero la fila, luego las columnas', () => {
  it('arma el movimiento repartido en tres renglones', () => {
    /* 7,782.86 + 721.28 − 300.00 = 8,204.14, el saldo que cierra la tanda. */
    const r = leer([
      '27/DIC29/DIC',
      'SPEI RECIBIDOCITI MEXICO',
      '721.28',
      '   0044904UBER BV Referencia 0180270453 124',
      '27/DIC29/DIC',
      'RECARGAS Y PAQUETES BMOV',
      '300.008,204.146,890.86',
      '   27/DIC 13:51 AUT:087735 Referencia ******8796',
    ], '7,782.86', '8,204.14');

    expect(r.banco).toBe('BBVA');
    expect(r.movimientos).toHaveLength(2);
    expect(r.movimientos[0].concepto).toBe('SPEI RECIBIDO');
    expect(r.movimientos[0].deposito).toBe(721.28);
    expect(r.movimientos[1].concepto).toBe('RECARGAS Y PAQUETES BMOV');
    expect(r.movimientos[1].retiro).toBe(300);
    expect(r.cuadra).toBe(true);
    expect(r.movimientos.some((m) => m.duda)).toBe(false);
  });

  it('de los tres números, el primero es el importe y el segundo el saldo de OPERACIÓN', () => {
    const r = leer([
      '27/DIC29/DIC',
      'RECARGAS Y PAQUETES BMOV',
      '300.008,204.146,890.86',
    ], '8,504.14', '8,204.14');

    expect(r.movimientos[0].retiro).toBe(300);
    expect(r.movimientos[0].saldo).toBe(8204.14);   // operación, no liquidación
  });

  it('el saldo sólo se guarda donde el banco lo imprime', () => {
    const r = leer([
      '30/DIC30/DIC',
      'PAGO DE PRESTAMO',
      '2,358.21',
      '30/DIC30/DIC',
      'SPEI ENVIADO ARCUS FI',
      '100.00',
      '30/DIC30/DIC',
      'GM FINANCIAL DE MEXI00373',
      '3,845.191,008.74786.49',
    ], '7,312.14', '1,008.74');

    expect(r.movimientos.map((m) => m.saldo)).toEqual([null, null, 1008.74]);
    expect(r.movimientos.map((m) => m.retiro)).toEqual([2358.21, 100, 3845.19]);
    expect(r.cuadra).toBe(true);
  });

  it('lee el "Saldo Final" aunque esta plantilla lo escriba sin "(+)"', () => {
    const r = leer([
      '27/DIC29/DIC',
      'SPEI RECIBIDOCITI MEXICO',
      '721.288,504.148,504.14',
    ], '7,782.86', '8,504.14');

    expect(r.saldoInicial).toBe(7782.86);
    expect(r.saldoFinal).toBe(8504.14);
    expect(r.cuadra).toBe(true);
  });
});

describe('BBVA en vertical: el concepto propone, el saldo dispone', () => {
  it('una DISPOSICIÓN DE EFECTIVO que ENTRA: lo dice el saldo, no la palabra', () => {
    /* Caso real del 11/01/2026. "DISPOS.EFECTIVO" suena a retiro, y es una
     * disposición de la tarjeta de crédito que CAE en la cuenta; el pago de la
     * tarjeta, que viene enseguida, sí es cargo. El saldo lo zanja:
     *   1,770.58 + 30,000.00 − 21,000.00 − 2,365.89 = 8,404.69 */
    const r = leer([
      '11/ENE12/ENE',
      '7136886727DISPOS.EFECTIVO',
      '30,000.00',
      '   BMOV N22',
      '11/ENE12/ENE',
      'PAGO TARJETA DE CREDITO',
      '21,000.00',
      '   CUENTA: BMOV Referencia 7136950199',
      '11/ENE11/ENE',
      'PAGO DE PRESTAMO',
      '2,365.898,404.69-2,300.23',
      '   TOTAL DE RECIBO Referencia 9612264834',
    ], '1,770.58', '8,404.69');

    expect(r.movimientos).toHaveLength(3);
    expect(r.movimientos[0].deposito).toBe(30000);
    expect(r.movimientos[0].retiro).toBe(0);
    expect(r.movimientos[1].retiro).toBe(21000);
    expect(r.movimientos[2].retiro).toBe(2365.89);
    expect(r.cuadra).toBe(true);
    expect(r.movimientos.some((m) => m.duda)).toBe(false);
  });

  it('un saldo de liquidación NEGATIVO no estorba: el que manda es el de operación', () => {
    const r = leer([
      '11/ENE11/ENE',
      'PAGO DE PRESTAMO',
      '2,365.898,404.69-2,300.23',
    ], '10,770.58', '8,404.69');

    expect(r.movimientos[0].retiro).toBe(2365.89);
    expect(r.movimientos[0].saldo).toBe(8404.69);
    expect(r.cuadra).toBe(true);
  });

  it('un SPEI devuelto ENTRA, contra el enviado que reversa', () => {
    /* Caso real del 02/02/2026:
     *   4,371.60 + 2,995.47 − 1,500.00 + 1,500.00 = 7,367.07 */
    const r = leer([
      '02/FEB02/FEB',
      'SPEI RECIBIDOCITI MEXICO',
      '2,995.47',
      '02/FEB03/FEB',
      'SPEI ENVIADO NAFIN',
      '1,500.00',
      '02/FEB03/FEB',
      'SPEI DEVUELTO NAFIN',
      '1,500.007,367.077,367.07',
    ], '4,371.60', '7,367.07');

    expect(r.movimientos.map((m) => m.deposito)).toEqual([2995.47, 0, 1500]);
    expect(r.movimientos[1].retiro).toBe(1500);
    expect(r.cuadra).toBe(true);
  });
});

describe('BBVA en vertical: lo que NO se puede confundir con mobiliario', () => {
  it('«DEPOSITO EFECTIVO PRACTIC» es un concepto, no el encabezado de columnas', () => {
    /* La lista de ruido lleva "DEPOSITOS?" para tumbar el encabezado repetido
     * entre hojas. Aplicada al pliegue se comía esta descripción y el
     * movimiento salía sin concepto. */
    const r = leer([
      '02/FEB03/FEB',
      'DEPOSITO EFECTIVO PRACTIC',
      '2,500.004,371.604,371.60',
      '   FEB02 11:30 PRAC D267 FOLIO:5521 Referencia ******8966',
    ], '1,871.60', '4,371.60');

    expect(r.movimientos).toHaveLength(1);
    expect(r.movimientos[0].concepto).toBe('DEPOSITO EFECTIVO PRACTIC');
    expect(r.movimientos[0].deposito).toBe(2500);
    expect(r.cuadra).toBe(true);
  });

  it('el corte de hoja no parte el movimiento en dos', () => {
    const r = leer([
      '19/ENE18/ENE',
      'NATGAS OJO CALIENTE',
      'No. de Cuenta',
      '1580558966',
      'No. de Cliente',
      'K6350599',
      'Estado de Cuenta',
      'PAGINA  3 / 8',
      'TARJETA BASICA BBVA',
      'BBVA MEXICO, S.A., INSTITUCION DE BANCA MULTIPLE, GRUPO FINANCIERO BBVA MEXICO',
      '153.679,982.959,982.95',
    ], '10,136.62', '9,982.95');

    expect(r.movimientos).toHaveLength(1);
    expect(r.movimientos[0].concepto).toBe('NATGAS OJO CALIENTE');
    expect(r.movimientos[0].retiro).toBe(153.67);
    expect(r.cuadra).toBe(true);
  });

  it('sin renglón de importes no se arma nada: no se adivina', () => {
    const r = leer([
      '27/DIC29/DIC',
      'SPEI RECIBIDOCITI MEXICO',
      '   0044904UBER BV Referencia 0180270453 124',
      '   00124180701410625206',
    ], '7,782.86', '7,782.86');

    expect(r.movimientos).toHaveLength(0);
    expect(r.avisos.join(' ')).toMatch(/no se reconoci/i);
  });
});

describe('BBVA en vertical: la plantilla de empresa no se toca', () => {
  it('el movimiento que ya venía en UN renglón se sigue leyendo igual', () => {
    /* Si el pliegue se metiera aquí, rompería los estados de empresa: en esa
     * plantilla el renglón de fechas NUNCA viene solo, y sin eso no se pliega. */
    const r = extraerMovimientos([
      'BBVA MEXICO, S.A., INSTITUCION DE BANCA MULTIPLE, GRUPO FINANCIERO BBVA MEXICO',
      'R.F.C. BBA830831LJ2',
      'PeriodoDEL 01/02/2024 AL 29/02/2024',
      'MAESTRA PYME BBVA',
      'Detalle de Movimientos Realizados',
      'FECHASALDO',
      'OPERLIQDESCRIPCIÓNREFERENCIACARGOSABONOSOPERACIÓNLIQUIDACIÓN',
      '01/FEB01/FEBSPEI RECIBIDOSANTANDER11,513.26',
      '01/FEB01/FEBSPEI RECIBIDOBANAMEX1,740.00',
      '01/FEB01/FEBSPEI RECIBIDOHSBC883.0046,117.5646,023.06',
      'Comportamiento',
      'Saldo Anterior31,981.30',
      'Saldo Final (+)46,117.56',
    ].join('\n'), { anio: 2024, mes: 2 });

    expect(r.movimientos).toHaveLength(3);
    expect(r.movimientos.map((m) => m.deposito)).toEqual([11513.26, 1740, 883]);
    expect(r.cuadra).toBe(true);
  });
});
