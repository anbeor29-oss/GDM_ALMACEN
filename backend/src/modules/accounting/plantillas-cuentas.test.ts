import { decidir, CuentaLigera } from './plantillas-cuentas.service';

const c = (id: string, nombre: string, agr: string | null, mov = true, activa = true): CuentaLigera =>
  ({ id, codigo: id, nombre, codigo_agrupador: agr, permite_movimientos: mov, activa, parent_id: null });
const R = { rol: 'PROD_MP', nombre_cuenta: 'Materia prima y materiales', agrupador: '115', padre_nombre: 'Inventario', padre_agrupador: '115' };

describe('plantilla de cuentas: decidir un renglón', () => {
  it('ya asignada no se toca', () => {
    expect(decidir(R, [], c('a', 'x', null)).estado).toBe('ASIGNADA');
  });
  it('una cuenta de movimiento con el mismo nombre (sin acentos ni mayúsculas) se USA', () => {
    const d: any = decidir(R, [c('1', 'MATERIA PRIMA Y MATERIALES', '115.02'), c('P', 'Inventario', '115', false)], null);
    expect(d.estado).toBe('EXISTE'); expect(d.cuenta.id).toBe('1');
  });
  it('si no existe, se CREA bajo el padre equivalente (por agrupador) con el agrupador de la plantilla', () => {
    const d: any = decidir(R, [c('P', 'Inventarios', '115', false)], null);
    expect(d.estado).toBe('CREAR'); expect(d.padre.id).toBe('P'); expect(d.agrupador).toBe('115');
  });
  it('dos padres con el mismo agrupador: desempata el nombre', () => {
    const d: any = decidir(R, [c('P1', 'Inventario', '115', false), c('P2', 'Inventario en consignación', '115', false)], null);
    expect(d.estado).toBe('CREAR'); expect(d.padre.id).toBe('P1');
  });
  it('sin padre reconocible, o con dos cuentas del mismo nombre: que elija el usuario', () => {
    expect(decidir(R, [c('X', 'Otra cosa', '201')], null).estado).toBe('ELEGIR');
    const d: any = decidir(R, [c('1', 'Materia prima y materiales', null), c('2', 'Materia prima y materiales', null)], null);
    expect(d.estado).toBe('ELEGIR'); expect(d.varias).toBe(true);
  });
  it('una cuenta inactiva no cuenta, ni una acumulativa para USAR', () => {
    expect(decidir(R, [c('1', 'Materia prima y materiales', null, true, false)], null).estado).toBe('ELEGIR');
    const d: any = decidir(R, [c('1', 'Materia prima y materiales', null, false), c('P', 'Inventario', '115', false)], null);
    expect(d.estado).toBe('CREAR');
  });
});
