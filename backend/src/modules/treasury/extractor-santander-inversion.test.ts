/**
 * Santander: la inversión «Dinero Creciente» viene en el mismo estado que la chequera
 * y cada cuenta de Tesorería lee SU sección. El acomodo copia el de un estado real
 * (fecha, folio y concepto pegados; importes pegados al final); las cifras, folios y
 * números de cuenta son INVENTADOS.
 */
import { extraerMovimientos } from './extractor-movimientos.service';
import { separarSantander } from './extractor-santander-inversion';
import { claseAutomatica } from './rendimientos';

const COLUMNAS = 'F E C H AFOLIODESCRIPCIONDEPOSITOSRETIROSSALDO';
/* La carátula: un recuadro por producto, como lo imprime Santander. */
const caratula = (inv: { ini: string; dep: string; fin: string }) => [
  'CUENTA DE CHEQUES',
  'SUPERCUENTA CHEQUES-PAGO FIJO 60-00000000-0',
  'SALDO PROMEDIO800.00SALDO INICIAL1,000.00+ INTERESES BRUTOS',
  'TASA BRUTA DE INTERES ANUAL0.0000%+ DEPOSITOS200.00- I.S.R. RETENIDO(.15%)',
  'DIAS DEL PERIODO31- RETIROS500.00= INTERESES NETOS',
  'CORTE AL 31/07/2023= SALDO ACTUAL700.00COMISIONES COBRADAS0.00',
  ' ',
  'DINERO CRECIENTE SANTANDER',
  ' ',
  'DINERO CRECIENTE SANTANDER 61-00000000-0',
  `SALDO PROMEDIO300.00SALDO INICIAL${inv.ini}* GAT NOMINAL0.00%`,
  '* GAT REAL0.00%',
  `+ DEPOSITOS${inv.dep}+ INTERESES BRUTOS`,
  'DIAS DEL PERIODO31- RETIROS0.00- I.S.R. RETENIDO(.15%)',
  `CORTE AL 31/07/2023= SALDO ACTUAL${inv.fin}= INTERESES NETOS`,
];
const armar = (inversion: string[], inv = { ini: '0.00', dep: '500.00', fin: '502.04' }) => [
  'BANCO SANTANDER MEXICO S.A., INSTITUCION DE BANCA MULTIPLE',
  'ESTADO DE CUENTA INTEGRAL',
  'PERIODO : 01 AL 31 DE JULIO DE 2023',
  ...caratula(inv),
  'DETALLE DE MOVIMIENTOS CUENTA DE CHEQUES',
  'SUPERCUENTA CHEQUES 60-00000000-0',
  COLUMNAS,
  '30-JUN-2023SALDO FINAL DEL PERIODO ANTERIOR1,000.00',
  '03-JUL-20230000001TRASPASO A DINERO CRECIENTE500.00500.00',
  '10-JUL-20230000005DEPOSITO SPEI CLIENTE INVENTADO200.00700.00',
  'TOTAL200.00500.00700.00',
  ...inversion,
  'INFORMACION FISCAL',
  'UUID DEL TIMBRADO',
  '00000000-0000-4000-8000-000000000002',
].join('\n');

const CON_MOVS = [
  'DETALLE DE MOVIMIENTOS DINERO CRECIENTE SANTANDER',
  'DINERO CRECIENTE SANTANDER 61-00000000-0',
  COLUMNAS,
  '30-JUN-2023SALDO FINAL DEL PERIODO ANTERIOR0.00',
  '03-JUL-20230000002DEPOSITO DE CUENTA DE CHEQUES500.00500.00',
  '31-JUL-20230000003INTERESES GANADOS2.10502.10',
  '31-JUL-20230000004ISR RETENIDO0.06502.04',
  'TOTAL502.100.06502.04',
];
const VACIA = [
  'DETALLE DE MOVIMIENTOS DINERO CRECIENTE SANTANDER',
  'DINERO CRECIENTE SANTANDER 61-00000000-0',
  COLUMNAS,
  '30-JUN-2023SALDO FINAL DEL PERIODO ANTERIOR0.00',
  'TOTAL0.000.000.00',
];

describe('Santander: chequera y «Dinero Creciente» por separado', () => {
  it('la cuenta de cheques no ve la sección de la inversión', () => {
    const r = extraerMovimientos(armar(CON_MOVS), { anio: 2023, mes: 7, producto: 'cuenta' });
    expect(r.producto).toBe('cuenta');
    expect(r.movimientos.map((m) => m.concepto).join(' ')).not.toMatch(/INTERESES|ISR/);
    expect(r.saldoInicial).toBe(1000);
    expect(r.saldoFinal).toBe(700);
    expect(r.cuadra).toBe(true);
    expect(r.avisos.join(' ')).toMatch(/trae también la inversión «DINERO CRECIENTE SANTANDER»/);
  });

  it('la cuenta de inversión carga sólo su sección, con interés e ISR en renglones', () => {
    const r = extraerMovimientos(armar(CON_MOVS), { anio: 2023, mes: 7, producto: 'inversion' });
    expect(r.producto).toBe('inversion');
    expect(r.movimientos).toHaveLength(3);
    expect(r.saldoInicial).toBe(0);
    expect(r.saldoFinal).toBe(502.04);
    expect(r.cuadra).toBe(true);
    const clases = r.movimientos.map((m) => claseAutomatica(m, 'INVERSION'));
    expect(clases).toEqual([null, 'rendimiento', 'isr_rendimiento']);
    expect(r.movimientos[2].retiro).toBe(0.06);
  });

  it('una sección en ceros no se confunde con un PDF escaneado', () => {
    const r = extraerMovimientos(armar(VACIA, { ini: '0.00', dep: '0.00', fin: '0.00' }), { anio: 2023, mes: 7, producto: 'inversion' });
    expect(r.movimientos).toHaveLength(0);
    expect(r.avisos.join(' ')).not.toMatch(/escaneado/);
    expect(r.avisos.join(' ')).toMatch(/no tuvo movimientos/);
    // y la chequera no pide dar de alta una inversión vacía
    expect(extraerMovimientos(armar(VACIA, { ini: '0.00', dep: '0.00', fin: '0.00' }), { anio: 2023, mes: 7, producto: 'cuenta' }).avisos.join(' '))
      .not.toMatch(/trae también la inversión/);
  });

  it('Santander conserva el año completo y el recuadro de la carátula no es un movimiento', () => {
    /* Dos fallas que tenía el lector (28/12/2026): «03-JUL-2023» + folio pegado se
     * leía como año 2020, y «CORTE AL …= SALDO ACTUAL… COMISIONES COBRADAS 50.00»
     * entraba como un cargo de 50 que tapaba el cargo real perdido. */
    const t = [
      'BANCO SANTANDER MEXICO S.A., INSTITUCION DE BANCA MULTIPLE',
      'CUENTA DE CHEQUES', 'SUPERCUENTA CHEQUES-PAGO FIJO 60-00000000-0',
      'SALDO PROMEDIO1,000.00SALDO INICIAL1,000.00+ INTERESES BRUTOS',
      'CORTE AL 31/07/2023= SALDO ACTUAL950.00COMISIONES COBRADAS50.00',
      'DETALLE DE MOVIMIENTOS CUENTA DE CHEQUES', COLUMNAS,
      '30-JUN-2023SALDO FINAL DEL PERIODO ANTERIOR1,000.00',
      '03-JUL-20230000001COMISION CUOTA SIMPLIFICADA JUN 202350.00950.00',
      'TOTAL0.0050.00950.00',
    ].join('\n');
    const r = extraerMovimientos(t, { anio: 2023, mes: 7 });
    expect(r.movimientos).toHaveLength(1);
    expect(r.movimientos[0]).toMatchObject({ fecha: '2023-07-03', retiro: 50 });
    expect(r.cuadra).toBe(true);
  });

  it('otro banco, o Santander sin inversión, no se toca', () => {
    expect(separarSantander('BANORTE\nDETALLE DE MOVIMIENTOS DINERO CRECIENTE', 'cuenta')).toBeNull();
    expect(separarSantander(armar([]), 'cuenta')).toBeNull();
  });
});
