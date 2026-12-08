/**
 * Una chequera de Banorte NO es una tarjeta de crédito.
 *
 * EL ERROR QUE ESTO CIERRA
 * «¿Es tarjeta?» se contestaba reconociendo al EMISOR, y las marcas de Banorte
 * eran `BNO951005`, `MERCANTIL DEL NORTE` y `une@banorte.com`: su RFC, su razón
 * social y su correo de atención. Eso no es una tarjeta, es el MEMBRETE, y sale
 * en todas las hojas que imprime el banco. Resultado: cualquier chequera de
 * Banorte entraba al parser de tarjetas, salía con CERO movimientos y, de
 * remate, con el aviso de «puede que esté escaneado, este servidor no tiene
 * OCR» — mandando al usuario a pelearse con un PDF que traía su texto completo
 * y perfecto. Se vio con una Enlace Negocios PFAE de 210 movimientos.
 *
 * Ahora decide `esEstadoDeTarjeta`, que mira marcas de PRODUCTO (pago mínimo,
 * adeudo, límite de crédito), no de banco.
 *
 * Los datos de abajo son INVENTADOS. La forma es la real —membrete, importes
 * pegados al saldo, año de dos dígitos, GAT en el pie—, pero ningún estado de
 * cuenta de un cliente entra al repositorio.
 */
import {
  extraerMovimientos, esEstadoDeTarjeta, detectarEmisorTarjeta,
} from './extractor-movimientos.service';

/* Chequera. El importe viene PEGADO al saldo ("560.001,822.58"), que es como
 * sale del PDF cuando se le quitan las columnas. Cuadra a mano:
 *   1,262.58 +560 −11.93 −1.91 +2,825 −49.45 +27,700 −1,432.50 = 30,851.79 */
const CHEQUERA = `
BANCO MERCANTIL DEL NORTE, S.A., INSTITUCION DE BANCA MULTIPLE,
GRUPO FINANCIERO BANORTE    une@banorte.com
JUANA PEREZ LOPEZ
SUCURSAL: 0873 RINCON DE ROMOS
INFORMACION DEL PERIODO
PeriodoDel 01/Noviembre/2026 al 30/Noviembre/2026
Fecha de corte30/Noviembre/2026
MonedaPESOS
RESUMEN INTEGRAL
ProductoNo. de CuentaCLABESaldo anteriorSaldo al corte
ENLACE NEGOCIOS PFAE 1100000000 072 016 01100000000 0$1,262.58$30,851.79
DETALLE DE MOVIMIENTOS (PESOS)
Enlace Negocios Pfae
FECHADESCRIPCION / ESTABLECIMIENTOMONTO DEL DEPOSITOMONTO DEL RETIROSALDO
31-OCT-26SALDO ANTERIOR1,262.58
03-NOV-26LA TIENDA DE LA ESQUINA 09219118C560.001,822.58
03-NOV-26COMISION 09219118C APLICACION DE TASAS DE DESCUENTO11.931,810.65
03-NOV-26IVA COMISION 09219118C1.911,808.74
04-NOV-26LA TIENDA DE LA ESQUINA 09219118D2,825.004,633.74
04-NOV-26COMISION 09219118D APLICACION DE TASAS DE DESCUENTO49.454,584.29
05-NOV-26DEP.EFECTIVO27,700.0032,284.29
06-NOV-26CARGO COBRANZA DOMICILIADA SEGUROS DE EJEMPLO SA DE CV1,432.5030,851.79
SALDO FINAL$30,851.79
Ganancia Anual Total (GAT)
GAT NOMINAL 0.37 %  GAT REAL -3.38 %
`;

/* Tarjeta del MISMO banco: cambia el producto, no el membrete. */
const TARJETA = `
BANCO MERCANTIL DEL NORTE, S.A.    une@banorte.com
TARJETA DE CREDITO    PUNTOS BANORTE
Pago minimo $1,200.00
Pago para no generar intereses $18,450.00
Adeudo del periodo anterior $12,300.00
Limite de credito $50,000.00
Fecha limite de pago 20/Dic/2026
`;

describe('el membrete del banco no decide el producto', () => {
  it('una chequera de Banorte NO se lee como tarjeta', () => {
    expect(esEstadoDeTarjeta(CHEQUERA)).toBe(false);
    const r: any = extraerMovimientos(CHEQUERA, { anio: 2026, mes: 11 });
    expect(r.esTarjeta).toBeFalsy();
    expect(r.banco).toBe('Banorte');
  });

  it('y el emisor SÍ se sigue reconociendo: son dos preguntas distintas', () => {
    /* `detectarEmisorTarjeta` contesta «¿de quién?», no «¿es tarjeta?».
     * Que siga diciendo Banorte es correcto; el error era usarlo para lo otro. */
    expect(detectarEmisorTarjeta(CHEQUERA)).toBe('Banorte');
  });

  it('una tarjeta DE VERDAD del mismo banco sí se reconoce', () => {
    /* Si el arreglo hubiera sido «quitarle Banorte a la lista de emisores»,
     * esto se rompería y las tarjetas Banorte dejarían de leerse. */
    expect(esEstadoDeTarjeta(TARJETA)).toBe(true);
  });
});

describe('la chequera se lee completa y cuadra', () => {
  const r: any = extraerMovimientos(CHEQUERA, { anio: 2026, mes: 11 });

  it('saca los saldos del estado, no los inventa', () => {
    expect(r.saldoInicial).toBe(1262.58);
    expect(r.saldoFinal).toBe(30851.79);
  });

  it('lee los siete movimientos', () => {
    expect(r.movimientos.length).toBe(7);
  });

  it('cuadra: inicial + depósitos − retiros = final', () => {
    expect(r.totalDepositos).toBeCloseTo(31085.00, 2);
    expect(r.totalRetiros).toBeCloseTo(1495.79, 2);
    expect(r.saldoInicial + r.totalDepositos - r.totalRetiros).toBeCloseTo(r.saldoFinal, 2);
    expect(r.cuadra).toBe(true);
  });

  it('no culpa al PDF de estar escaneado cuando trae texto', () => {
    /* El aviso viejo mandaba a buscar un problema de OCR que no existía. */
    const todos = (r.avisos || []).join(' ');
    expect(todos).not.toMatch(/OCR|escaneado/i);
  });
});

describe('las trampas que tiene este formato', () => {
  it('«pago tarjeta de credito» DENTRO de un movimiento no la vuelve tarjeta', () => {
    /* Caso real: una chequera trae un SPEI cuyo concepto es el pago de una
     * tarjeta. Por eso las marcas de tarjeta sólo se buscan en el ENCABEZADO. */
    const conSpei = CHEQUERA.replace(
      '05-NOV-26DEP.EFECTIVO27,700.0032,284.29',
      '05-NOV-26DEP.EFECTIVO27,700.0032,284.29\n'
      + '05-NOV-26COMPRA ORDEN DE PAGO SPEI BENEF:NO INGRESADO, Pago tarjeta de credito,\n'
      + 'adeudo del periodo, pago minimo CVE RASTREO: 38432P0120261103',
    );
    expect(esEstadoDeTarjeta(conSpei)).toBe(false);
  });

  it('el GAT manda: donde hay Ganancia Anual Total no hay tarjeta', () => {
    /* No es un truco: la regulación obliga a publicar GAT donde el dinero es
     * del cliente y GANA rendimiento. Una tarjeta publica CAT, que es lo
     * contrario. Aunque alguien meta las palabras de tarjeta en el encabezado,
     * el GAT desempata. */
    const confuso = 'Pago minimo $100.00 Adeudo actual $200.00\n'
      + 'Ganancia Anual Total (GAT) NOMINAL 0.37 %';
    expect(esEstadoDeTarjeta(confuso)).toBe(false);
  });

  it('sin marcas de producto, nada es tarjeta', () => {
    expect(esEstadoDeTarjeta('BANCO MERCANTIL DEL NORTE, S.A. une@banorte.com')).toBe(false);
    expect(esEstadoDeTarjeta('')).toBe(false);
  });
});
