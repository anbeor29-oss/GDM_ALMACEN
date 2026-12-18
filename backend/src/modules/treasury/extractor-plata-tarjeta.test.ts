/**
 * Banco Plata — estado de TARJETA DE CRÉDITO.
 *
 * EL TEXTO DE AQUÍ IMITA EL QUE ENTREGA PDFIUM, no el de otras herramientas.
 * Importa: `pdftotext -layout` desalinea las descripciones de esta tabla y las
 * pega a la fila de arriba; PDFium las deja en su renglón. El parser se escribe
 * contra PDFium, que es el que corre en producción (`pdf-texto.service`).
 *
 * NOMBRES Y NÚMEROS INVENTADOS. El estado de cuenta de un cliente real no entra
 * al repositorio: la fixture reproduce el FORMATO, nunca los datos.
 */
import {
  extraerMovimientos,
  esEstadoDeTarjeta,
  detectarEmisorTarjeta,
  parsearTarjetaCredito,
} from './extractor-movimientos.service';

/** Carátula de un estado de Plata: es lo que lo marca como tarjeta. */
const CARATULA = `
Juan Perez Ramirez                        Tu pago requerido de periodo
AV SIEMPRE VIVA 100                       Periodo            12-nov-2026 al 20-nov-2026
AGUASCALIENTES, AGS., 20000               Fecha de corte                      20-nov-2026
Estado de cuenta MENSUAL
Tarjeta de Credito Clasica Internacional
Numero de Tarjeta 512345XXXXXX0000        Fecha limite de pago 1        lun, 21-dic-2026
RFC: XAXX010101000
Pago para no generar intereses 2                $1,000.00
Pago minimo 4                                     $300.00
Resumen de cargos y abonos del periodo
Adeudo del periodo anterior  $500.00
Saldo deudor total           $1,000.00
Limite de credito           $20,000.00
Credito disponible          $19,000.00
Numero de cuenta: 99999999999999
Banco Plata, S.A., Institucion de Banca Multiple
une@bancoplata.mx
`;

/** El desglose, tal y como lo entrega PDFium: el signo va SEPARADO del número. */
const DESGLOSE = `
Cargos, abonos y compras regulares (no a meses) Tarjeta titular [512345XXXXXX0000]
Fecha de
la operación
Fecha de
cargo
Descripción del movimiento Monto Moneda Tipo de
cambio
Monto
en MXN
12-nov-2026 12-nov-2026 Transferencia + 30.00 MXN 1.00 + $30.00
13-nov-2026 14-nov-2026 TIENDA DE ABARROTES SA + 470.00 MXN 1.00 + $470.00
15-nov-2026 15-nov-2026 SERVICIO EN LINEA + 10.00 USD 18.50 + $185.00
18-nov-2026 18-nov-2026 PAGO RECIBIDO GRACIAS − 185.00 MXN 1.00 − $185.00
Total cargos + $685.00
Total abonos − $185.00
`;

const ESTADO = CARATULA + DESGLOSE;

describe('Banco Plata — tarjeta de crédito', () => {
  it('lo reconoce como tarjeta y le pone emisor', () => {
    expect(esEstadoDeTarjeta(ESTADO)).toBe(true);
    expect(detectarEmisorTarjeta(ESTADO)).toBe('Plata');
  });

  it('NO lo confunde con una chequera aunque el texto hable de bancos', () => {
    const r = extraerMovimientos(ESTADO);
    expect(r.banco).toBe('Plata');
    expect(r.esTarjeta).toBe(true);
  });

  it('lee los cuatro renglones del desglose', () => {
    const rt = parsearTarjetaCredito(ESTADO)!;
    expect(rt).not.toBeNull();
    expect(rt.movimientos).toHaveLength(4);
  });

  /* EL FALLO QUE MOTIVÓ ESTA PRUEBA. El concepto llegaba a la conciliación como
   * «Transferencia + 30.00 MXN 1.00» porque el patrón de limpieza exigía el
   * signo PEGADO al número y PDFium lo entrega separado. */
  it('deja el concepto limpio: sin el monto de origen ni el tipo de cambio', () => {
    const rt = parsearTarjetaCredito(ESTADO)!;
    expect(rt.movimientos[0].concepto).toBe('Transferencia');
    expect(rt.movimientos[1].concepto).toBe('TIENDA DE ABARROTES SA');
    for (const m of rt.movimientos) {
      expect(m.concepto).not.toMatch(/MXN/);
      expect(m.concepto).not.toMatch(/\d+\.\d{2}\s*MXN/);
    }
  });

  /* Pero la moneda extranjera SÍ se conserva: una compra en dólares hay que
   * poder reconocerla al conciliar, y el importe en MXN ya lleva el cambio. */
  it('conserva la moneda de origen cuando NO es peso', () => {
    const rt = parsearTarjetaCredito(ESTADO)!;
    const usd = rt.movimientos[2];
    expect(usd.concepto).toBe('SERVICIO EN LINEA (10.00 USD @ 18.50)');
    expect(usd.importe).toBe(185);
  });

  it('el «−» es un PAGO (abono), no una compra', () => {
    const rt = parsearTarjetaCredito(ESTADO)!;
    const pago = rt.movimientos[3];
    expect(pago.tipo).toBe('ABONO');
    expect(pago.importe).toBe(185);
    expect(rt.movimientos.filter((m) => m.tipo === 'CARGO')).toHaveLength(3);
  });

  it('cuadra contra los totales que declara el estado', () => {
    const rt = parsearTarjetaCredito(ESTADO)!;
    expect(rt.adeudoAnterior).toBe(500);
    expect(rt.totalCargos).toBe(685);
    expect(rt.totalAbonos).toBe(185);
    expect(rt.sumaCargos).toBe(685);
    expect(rt.sumaAbonos).toBe(185);
    expect(rt.adeudoActual).toBe(1000);   // 500 + 685 − 185
    expect(rt.cuadra).toBe(true);
    expect(rt.avisos).toHaveLength(0);
  });

  /* La convención del pasivo: en el formato común, un CARGO (compra) sube el
   * adeudo y por eso viaja como `deposito`; un pago lo baja y viaja como
   * `retiro`. Si se invirtiera, la póliza saldría al revés. */
  it('traduce al formato común con la convención del pasivo', () => {
    const r = extraerMovimientos(ESTADO);
    expect(r.saldoInicial).toBe(500);
    expect(r.saldoFinal).toBe(1000);
    expect(r.totalDepositos).toBe(685);   // cargos
    expect(r.totalRetiros).toBe(185);     // pagos
    expect(r.cuadra).toBe(true);

    const compra = r.movimientos[0];
    expect(compra.deposito).toBe(30);
    expect(compra.retiro).toBe(0);

    const pago = r.movimientos[3];
    expect(pago.retiro).toBe(185);
    expect(pago.deposito).toBe(0);
    /* El arrastre reproduce «adeudo anterior + cargos − pagos». */
    expect(pago.saldoCalculado).toBe(1000);
  });

  it('toma el periodo de la carátula, que no cierra a fin de mes', () => {
    const r = extraerMovimientos(ESTADO);
    expect(r.periodo).toEqual({ inicio: '2026-11-12', fin: '2026-11-20' });
  });

  it('avisa cuando los renglones no suman lo que el estado declara', () => {
    /* Se borra un renglón del desglose SIN tocar los totales: el estado sigue
       diciendo 685 de cargos y ahora sólo hay 215. Tiene que notarse. */
    const mutilado = ESTADO.replace(
      '13-nov-2026 14-nov-2026 TIENDA DE ABARROTES SA + 470.00 MXN 1.00 + $470.00\n', '');
    const rt = parsearTarjetaCredito(mutilado)!;
    expect(rt.cuadra).toBe(false);
    expect(rt.avisos.join(' ')).toMatch(/cargos extra[íi]dos suman/i);
  });
});
