/**
 * Revolut: la cuenta en pesos y la inversión «Rendimientos Diarios» vienen en el mismo
 * PDF y se leen por separado.
 *
 * La muestra es INVENTADA (titular, contrapartes, cifras): copia el acomodo que deja
 * pdf-parse —fecha, concepto, importe y saldo pegados; el detalle en renglones aparte;
 * los encabezados de cada hoja en medio— y sus cifras cuadran entre sí. Ningún estado
 * de cuenta real entra al repositorio.
 */
import { extraerMovimientos } from './extractor-movimientos.service';
import { esRevolut } from './extractor-revolut';

const HOJA = [
  'Estado de cuenta en MXN',
  'Desde 1 de diciembre de 2026 hasta 4 de diciembre de 2026',
  '© 2026 Revolut Bank, S.A., Institución de Banca Múltiple',
  'Reportar tarjeta como perdida o robada',
  'Obtener ayuda en la app',
  'Revolut Bank, S.A., Institución de Banca Múltiple. Dirección: Calle Inventada 1, Ciudad de México.',
];

const RESUMEN = [
  ...HOJA,
  'Página  de 14',
  'TITULAR DE PRUEBA',
  'Resumen del saldoDesde 1 de diciembre de 2026 hasta 4 de diciembre de 2026',
  'ProductoSaldo inicialDinero salienteDinero entranteSaldo final',
  'Cuenta en pesos mexicanos$500.00$1,000.00$1,000.00$500.00',
  'Rendimientos Diarios$10,000.00$1.05$814.14$10,813.10',
  'Total$10,500.00$1,001.05$1,814.14$11,313.10',
  'Comisiones totales$0.00',
  '',
  ...HOJA,
  'Página  de 24',
  'Resumen de ganancias',
  'ProductoTasa anual bruta (%)Interés obtenidoRetención fiscalGAT nominal*GAT real*',
  'Cuenta en pesos mexicanos0.00$0.00$0.000.000.00',
  'Rendimientos Diarios12.00$14.14$1.0512.738.10',
  'Total0.00$0.00$0.000.000.00',
];

const CUENTA = [
  'Transacciones de la cuenta desde el 1 de diciembre de 2026 al 4 de diciembre de 2026',
  'FechaDescripciónDinero salienteDinero entranteSaldo',
  '1 dic 2026Transferencia SPEI recibida de BANCO EJEMPLO$1,000.00$1,500.00',
  'De CLIENTE INVENTADO, 000000000000000000, BANCO EJEMPLO',
  'Concepto: prueba',
  '1 dic 2026A MXN Rendimientos Diarios$800.00$700.00',
  '2 dic 2026Tienda Inventada$116.00$584.00',
  'A Tienda Inventada, Ciudad Ficticia',
  'Tarjeta: 000000******0000',
  '2 dic 2026Redondeo en Revpoints$4.00$580.00',
  'Comisión: $0.55$3.45',
  '3 dic 2026Transferencia SPEI enviada a BANCO EJEMPLO$80.00$500.00',
  'A Persona Ficticia, 00000000-0000-0000-0000-000000000000',
  'Concepto: Enviada desde Revolut',
];

const INVERSION = [
  'Transacciones de Rendimientos Diarios del 1 de diciembre de 2026 al 4 de diciembre de ',
  '2026',
  'FechaDescripciónDinero salienteDinero entranteSaldo',
  '1 dic 2026Interés neto pagado a Rendimientos Diarios del 1 dic ',
  '2026',
  '$3.09$10,003.09',
  '1 dic 2026A MXN Rendimientos Diarios$800.00$10,803.09',
  '2 dic 2026Interés neto pagado a Rendimientos Diarios del 2 dic $3.33$10,806.42',
  '',
  ...HOJA,
  'Página  de 34',
  'FechaDescripciónDinero salienteDinero entranteSaldo',
  '2026',
  '3 dic 2026Interés neto pagado a Rendimientos Diarios del 3 dic ',
  '2026',
  '$3.34$10,809.76',
  '4 dic 2026Interés neto pagado a Rendimientos Diarios del 4 dic ',
  '2026',
  '$3.34$10,813.10',
];

const CFDI = [
  'REVOLUT BANK, SOCIEDAD ANONIMA,',
  'FOLIO FISCAL: 00000000-0000-4000-8000-000000000001',
  'R.F.C.: XAXX010101000',
  'USO DE CFDI:  S01 - Sin efectos fiscales.',
  'TOTAL EN LETRA: ',
  'SUBTOTAL3.45',
  'IMPUESTOS FEDERALES TRASLADADOS0.55',
  'TOTAL4.00',
];

const armar = (o: { cuenta?: string[]; inversion?: string[]; caja?: string[] } = {}) =>
  [...RESUMEN, ...(o.cuenta ?? CUENTA), ...(o.inversion ?? INVERSION), ...(o.caja ?? []), ...CFDI].join('\n');

describe('Revolut: cuenta en pesos e inversión diaria', () => {
  it('reconoce a Revolut por su razón social, no por aparecer como contraparte', () => {
    expect(esRevolut(armar())).toBe(true);
    expect(esRevolut('BBVA\n3 nov 2026 Transferencia SPEI recibida de REVOLUT BANK 50.00')).toBe(false);
  });

  it('una cuenta de cheques carga la cuenta en pesos, con el lado sacado del saldo', () => {
    const r = extraerMovimientos(armar(), { anio: 2026, mes: 12 });
    expect(r.banco).toBe('Revolut');
    expect(r.producto).toBe('cuenta');
    expect(r.saldoInicial).toBe(500);
    expect(r.saldoFinal).toBe(500);
    expect(r.cuadra).toBe(true);
    expect(r.periodo).toEqual({ inicio: '2026-12-01', fin: '2026-12-04' });
    expect(r.movimientos.map((m) => [m.fecha, m.retiro, m.deposito])).toEqual([
      ['2026-12-01', 0, 1000],
      ['2026-12-01', 800, 0],
      ['2026-12-02', 116, 0],
      ['2026-12-02', 4, 0],
      ['2026-12-03', 80, 0],
    ]);
    expect(r.movimientos[1].concepto).toBe('Traspaso a la inversión Rendimientos Diarios');
    expect(r.movimientos[0].referencia).toMatch(/CLIENTE INVENTADO/);
    expect(r.movimientos.some((m) => m.duda)).toBe(false);
    // No se cuela el aviso genérico de importes pegados.
    expect(r.avisos.join(' ')).not.toMatch(/importes venían pegados/);
    // Avisa que la inversión existe y no se cargó.
    expect(r.avisos.join(' ')).toMatch(/trae también la inversión «Rendimientos Diarios»/);
  });

  it('los redondeos en Revpoints se cotejan contra el CFDI adjunto', () => {
    const r = extraerMovimientos(armar(), { anio: 2026, mes: 12 });
    expect(r.cargosConIva).toMatchObject({ veces: 1, total: 4, base: 3.45, iva: 0.55 });
    expect(r.cargosConIva?.cfdi).toMatchObject({ total: 4, iva: 0.55, rfcReceptor: 'XAXX010101000', cuadra: true });
    expect(r.avisos.join(' ')).toMatch(/PÚBLICO EN GENERAL/);
  });

  it('una cuenta de inversión carga los rendimientos diarios y las aportaciones', () => {
    const r = extraerMovimientos(armar(), { anio: 2026, mes: 12, producto: 'inversion' });
    expect(r.producto).toBe('inversion');
    expect(r.saldoInicial).toBe(10000);
    expect(r.saldoFinal).toBe(10813.1);
    expect(r.cuadra).toBe(true);
    expect(r.movimientos).toHaveLength(5);
    expect(r.movimientos.every((m) => m.retiro === 0)).toBe(true);
    expect(r.movimientos[0].concepto).toBe('Rendimiento neto del 01/12/2026');
    // El del 2 trae el año en otro renglón: la fecha sale igual, en DD/MM/AAAA.
    expect(r.movimientos[2].concepto).toBe('Rendimiento neto del 02/12/2026');
    expect(r.movimientos[1].concepto).toBe('Aportación desde la cuenta en pesos');
    // Los avisos de los redondeos son de la cuenta, no de la inversión.
    expect(r.cargosConIva).toBeUndefined();
    expect(r.avisos.join(' ')).not.toMatch(/Revpoints/);
  });

  it('verifica la inversión contra el resumen de ganancias', () => {
    const inv = extraerMovimientos(armar(), { anio: 2026, mes: 12, producto: 'inversion' }).inversion!;
    expect(inv.rendimientosNetos).toBe(13.1);
    expect(inv.aportaciones).toBe(800);
    expect(inv.interesBruto).toBe(14.14);
    expect(inv.retencion).toBe(1.05);
    expect(inv.tasaAnualBruta).toBe(12);
    expect(inv.gatNominal).toBe(12.73);
    expect(inv.brutoRecalculado).toBe(14.14);
    expect(inv.baseDias).toBe(360);
    expect(inv.diasConRendimiento).toBe(4);
    expect(inv.verificaciones.filter((v) => !v.ok)).toEqual([]);
    expect(inv.verificaciones.length).toBeGreaterThanOrEqual(8);
    expect(inv.cuadra).toBe(true);
  });

  it('un rendimiento alterado se detecta', () => {
    const inversion = INVERSION.map((l) => (l === '$3.33$10,806.42' ? l : l.replace('del 2 dic $3.33', 'del 2 dic $3.93')));
    const r = extraerMovimientos(armar({ inversion }), { anio: 2026, mes: 12, producto: 'inversion' });
    expect(r.inversion!.cuadra).toBe(false);
    expect(r.cuadra).toBe(false);
    const malas = r.inversion!.verificaciones.filter((v) => !v.ok).map((v) => v.prueba);
    expect(malas).toContain('Cada renglón cuadra con el saldo del anterior');
    expect(malas).toContain('Suma de rendimientos netos diarios = interés obtenido − retención');
  });

  it('un día sin rendimiento se dice con su fecha', () => {
    const quitar = INVERSION.indexOf('3 dic 2026Interés neto pagado a Rendimientos Diarios del 3 dic ');
    const inversion = [...INVERSION.slice(0, quitar), ...INVERSION.slice(quitar + 3)];
    const inv = extraerMovimientos(armar({ inversion }), { anio: 2026, mes: 12, producto: 'inversion' }).inversion!;
    expect(inv.diasSinRendimiento).toEqual(['2026-12-03']);
    expect(inv.cuadra).toBe(false);
  });

  it('un traspaso que no casa con la inversión se detecta', () => {
    const cuenta = CUENTA.map((l) => l.replace('1 dic 2026A MXN', '2 dic 2026A MXN'));
    const inv = extraerMovimientos(armar({ cuenta }), { anio: 2026, mes: 12 }).inversion!;
    const traspasos = inv.verificaciones.find((v) => /traspasos/.test(v.prueba))!;
    expect(traspasos.ok).toBe(false);
    expect(traspasos.detalle).toMatch(/2026-12-01/);
  });

  it('un RETIRO de la inversión a la cuenta se reconoce por el saldo, diga lo que diga', () => {
    /* El regreso del dinero no se ha visto en un estado real: aquí se prueba con un
     * texto distinto al de la ida («De MXN …») y la inversión lo imprime sin nombrarse. */
    const resumen = RESUMEN.map((l) => l
      .replace('Cuenta en pesos mexicanos$500.00$1,000.00$1,000.00$500.00', 'Cuenta en pesos mexicanos$500.00$1,000.00$1,050.00$550.00')
      .replace('Rendimientos Diarios$10,000.00$1.05$814.14$10,813.10', 'Rendimientos Diarios$10,000.00$51.05$814.14$10,763.10'));
    const cuenta = [...CUENTA, '4 dic 2026De MXN Rendimientos Diarios$50.00$550.00'];
    const inversion = [...INVERSION, '4 dic 2026A MXN Cuenta en pesos mexicanos$50.00$10,763.10'];
    const texto = [...resumen, ...cuenta, ...inversion, ...CFDI].join('\n');

    const c = extraerMovimientos(texto, { anio: 2026, mes: 12, producto: 'cuenta' });
    const regreso = c.movimientos[c.movimientos.length - 1];
    expect(regreso.concepto).toBe('Traspaso desde la inversión Rendimientos Diarios');
    expect(regreso.deposito).toBe(50);
    expect(c.cuadra).toBe(true);

    const i = extraerMovimientos(texto, { anio: 2026, mes: 12, producto: 'inversion' });
    const salida = i.movimientos[i.movimientos.length - 1];
    expect(salida.concepto).toBe('Retiro a la cuenta en pesos');
    expect(salida.retiro).toBe(50);
    expect(i.inversion!.retiros).toBe(50);
    expect(i.inversion!.verificaciones.filter((v) => !v.ok)).toEqual([]);
  });

  it('avisa cuando el recuadro final del banco no cuadra consigo mismo', () => {
    const caja = [
      'Resumen de los saldos y movimientos durante el periodo seleccionado',
      'Saldo inicial$10,500.00',
      'Depósitos$14.14',
      'Retiros de efectivo$0.00',
      'Comisiones$0.00',
      'Otros cargos-$999.00',
      'Saldo final$11,313.10',
    ];
    const r = extraerMovimientos(armar({ caja }), { anio: 2026, mes: 12 });
    expect(r.avisos.join(' ')).toMatch(/no cuadra consigo mismo/);
    // La cuenta sigue cuadrando: se guía por el resumen de cada producto.
    expect(r.cuadra).toBe(true);
  });
});
