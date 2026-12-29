jest.mock('../../config/database', () => ({ query: jest.fn(), transaction: jest.fn(), transactionQuery: jest.fn() }));
import ExcelJS from 'exceljs';
import { validarCarga, leerExcel, Actual } from './minmax-excel.service';

const act = new Map<string, Actual>([
  ['alm1|sku-1', { warehouseId: 'w1', productId: 'p1', producto: 'Tornillo', min: 0, max: 0 }],
  ['alm1|sku-2', { warehouseId: 'w1', productId: 'p2', producto: 'Tuerca', min: 5, max: 20 }],
]);
const l = (fila: number, almacen: string, sku: string, min: string, max: string) => ({ fila, almacen, sku, min, max });

describe('validar la carga de mínimos y máximos', () => {
  it('detecta cambios, iguales y vacíos', () => {
    const v = validarCarga([l(2, 'ALM1', 'SKU-1', '10', '50'), l(3, 'alm1', 'sku-2', '5', '20'), l(4, 'ALM1', 'SKU-2', '', '')].slice(0, 2), act);
    expect(v.cambios).toHaveLength(1);
    expect(v.cambios[0]).toMatchObject({ productId: 'p1', minNuevo: 10, maxNuevo: 50 });
    expect(v.sinCambio).toBe(1);
  });
  it('vacíos = se deja como está; uno vacío conserva el actual', () => {
    const v = validarCarga([l(2, 'ALM1', 'SKU-2', '', ''), l(3, 'ALM1', 'SKU-1', '3', '')], act);
    expect(v.vacios).toBe(1);
    expect(v.errores).toHaveLength(0);           // máx vacío conserva el 0 actual = «sin máximo», válido
    expect(v.cambios[0]).toMatchObject({ productId: 'p1', minNuevo: 3, maxNuevo: 0 });
  });
  it('errores con su fila', () => {
    const v = validarCarga([
      l(2, 'ALM1', 'NOEXISTE', '1', '2'), l(3, 'ALM1', 'SKU-1', '-1', '2'),
      l(4, 'ALM1', 'SKU-2', '30', '10'), l(5, 'ALM1', 'SKU-2', '1', '2'), l(6, '', 'SKU-1', '1', '1'), l(7, 'ALM1', 'SKU-1', 'abc', '1'),
    ], act);
    // 2 no existe · 3 negativo · 4 máx < mín · 5 repetido (SKU-2 ya venía en la 4) · 6 sin almacén · 7 no numérico
    expect(v.errores.map((e) => e.fila)).toEqual([2, 3, 4, 5, 6, 7]);
    expect(v.errores[3].motivo).toMatch(/repetido/);
    expect(v.cambios).toHaveLength(0);
  });
});

describe('leer el Excel de la plantilla', () => {
  it('encuentra encabezados y columnas por nombre', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Minimos y maximos');
    ws.addRow(['Almacén (código)', 'Almacén', 'SKU', 'Producto', 'Unidad', 'Existencia', 'Mínimo', 'Máximo']);
    ws.addRow(['ALM1', 'Central', 'SKU-1', 'Tornillo', 'PZA', 4, 10, 50]);
    ws.addRow([]);
    ws.addRow(['ALM1', 'Central', 'SKU-2', 'Tuerca', 'PZA', 4, '1,000', null]);
    const r = await leerExcel(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(r).toEqual([
      { fila: 2, almacen: 'ALM1', sku: 'SKU-1', min: '10', max: '50' },
      { fila: 4, almacen: 'ALM1', sku: 'SKU-2', min: '1000', max: '' },
    ]);
  });
  it('sin encabezados conocidos: error claro', async () => {
    const wb = new ExcelJS.Workbook(); wb.addWorksheet('x').addRow(['a', 'b']);
    await expect(leerExcel(Buffer.from(await wb.xlsx.writeBuffer()))).rejects.toThrow(/SKU/);
  });
});
