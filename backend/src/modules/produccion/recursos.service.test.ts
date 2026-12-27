/**
 * Pruebas del servicio de centros, recursos, tarifas y energia.
 *
 *  Lo que se prueba son las DECISIONES, no la cuenta -esa esta en
 *  energia.test.ts, con 119 pruebas-:
 *
 *   · que la jerarquia se quede en un nivel
 *   · que una maquina no pueda existir sin capacidad normal
 *   · que una tarifa en cero se rechace, y que avise cuando el numero miente
 *   · que la tarifa nueva CIERRE la anterior en vez de pisarla
 *   · que un centro de GASTO no entre al inventario
 *   · que no se borre un centro con recursos dentro
 *   · que el cargo por demanda exija los kW
 *   · que la conciliacion NO reparta sola
 *
 *  Ojo: el mock de la base no prueba los tipos del driver ni lo que los CHECK
 *  aceptan. Eso va en `scripts/ensayo/recursos.ts`, contra Postgres de verdad
 *  (ERRORES #136). Las dos cosas hacen falta: la tanda N de sabotajes corre el
 *  ensayo ademas de jest por esa razon.
 */

jest.mock('../../config/database', () => ({
  query: jest.fn(),
  transaction: jest.fn(),
}));
/* FASE 5: lo estimado ya no sale de las horas normales sino de las ordenes del
 * mes, y eso lo calcula otro servicio. Aqui se prueba lo que la conciliacion
 * hace con ese numero; la cuenta de las ordenes tiene su propia prueba. */
const kwhOrdenes = jest.fn();
jest.mock('./conversion.service', () => ({
  kwhDeOrdenesDelMes: (...a: any[]) => kwhOrdenes(...a),
}));

import { query, transaction } from '../../config/database';
import { HOY_MX } from '../../utils/fecha-mx';
import {
  guardarCentro, borrarCentro, guardarRecurso, guardarTarifa,
  guardarFuente, guardarConsumo, conciliacionDe, centrosDe,
  depreciacionSugerida, REFERENCIAS_FUENTE, ligarEmpleado,
} from './recursos.service';

const q = query as unknown as jest.Mock;
const tx = transaction as unknown as jest.Mock;

/* `guardarTarifa` escribe dentro de una transaccion: el cierre de la anterior y
 * el alta de la nueva tienen que ir juntos o no ir. El mock entrega un cliente
 * que apunta los SQL para poder comprobar el ORDEN. */
let sqlsTx: string[] = [];

const EMPRESA = '11111111-1111-1111-1111-111111111111';
const OTRA = '99999999-9999-9999-9999-999999999999';
const CENTRO = '22222222-2222-2222-2222-222222222222';
const RECURSO = '33333333-3333-3333-3333-333333333333';
const FUENTE = '44444444-4444-4444-4444-444444444444';
const USUARIO = '55555555-5555-5555-5555-555555555555';

beforeEach(() => {
  q.mockReset();
  tx.mockReset();
  sqlsTx = [];
  tx.mockImplementation(async (cb: any) => cb({
    query: jest.fn().mockImplementation(async (sql: string) => {
      sqlsTx.push(sql);
      return { rows: [{ id: 'nueva', fue_correccion: false }], rowCount: 1 };
    }),
  }));
});

/** La respuesta que da `query` cuando no encuentra nada. */
const vacio = { rows: [], rowCount: 0 };
const fila = (x: any) => ({ rows: [x], rowCount: 1 });

// ===========================================================================
describe('CENTROS DE COSTO', () => {
  it('un centro necesita codigo', async () => {
    await expect(guardarCentro(EMPRESA, USUARIO, { codigo: '  ', nombre: 'X' }))
      .rejects.toThrow(/necesita un código/i);
    expect(q).not.toHaveBeenCalled();
  });

  it('un centro necesita nombre', async () => {
    await expect(guardarCentro(EMPRESA, USUARIO, { codigo: 'L1', nombre: '' }))
      .rejects.toThrow(/necesita nombre/i);
  });

  it('el tipo tiene que ser uno de los tres, y el error los nombra', async () => {
    await expect(guardarCentro(EMPRESA, USUARIO,
      { codigo: 'L1', nombre: 'Linea', tipo: 'INVENTADO' }))
      .rejects.toThrow(/PRODUCTIVO.*SERVICIO.*GASTO/s);
  });

  it('el error del tipo explica QUE HACE cada uno, no solo los lista', async () => {
    expect.hasAssertions();
    try {
      await guardarCentro(EMPRESA, USUARIO,
        { codigo: 'L1', nombre: 'Linea', tipo: 'X' });
    } catch (e: any) {
      expect(e.message).toMatch(/GASTO no entra al inventario/i);
    }
  });

  it('un centro no cuelga de si mismo', async () => {
    await expect(guardarCentro(EMPRESA, USUARIO,
      { id: CENTRO, codigo: 'L1', nombre: 'Linea', padreId: CENTRO }))
      .rejects.toThrow(/de sí mismo/i);
  });

  it('EL PADRE SE BUSCA DENTRO DE LA MISMA EMPRESA', async () => {
    q.mockResolvedValueOnce(vacio);                       // no lo encuentra
    await expect(guardarCentro(EMPRESA, USUARIO,
      { codigo: 'L1', nombre: 'Linea', padreId: CENTRO }))
      .rejects.toThrow(/no existe en esta empresa/i);

    // la consulta del padre lleva company_id
    const [sql, params] = q.mock.calls[0];
    expect(sql).toMatch(/company_id\s*=\s*\$2/);
    expect(params).toEqual([CENTRO, EMPRESA]);
  });

  it('UN SOLO NIVEL: si el padre ya tiene padre, serian tres', async () => {
    q.mockResolvedValueOnce(fila({ id: CENTRO, padre_id: OTRA }));
    await expect(guardarCentro(EMPRESA, USUARIO,
      { codigo: 'MAQ', nombre: 'Prensa', padreId: CENTRO }))
      .rejects.toThrow(/Solo se admite un nivel/i);
  });

  it('pero DOS niveles si: una maquina dentro de una linea', async () => {
    q.mockResolvedValueOnce(fila({ id: CENTRO, padre_id: null }));  // el padre es raiz
    q.mockResolvedValueOnce(fila({ id: 'nuevo' }));
    const r = await guardarCentro(EMPRESA, USUARIO,
      { codigo: 'MAQ', nombre: 'Prensa', padreId: CENTRO });
    expect(r).toEqual({ id: 'nuevo', creado: true });
  });

  it('un codigo repetido da conflicto con el codigo en el mensaje', async () => {
    q.mockRejectedValueOnce({ code: '23505' });
    await expect(guardarCentro(EMPRESA, USUARIO, { codigo: 'L1', nombre: 'Linea' }))
      .rejects.toThrow(/"L1"/);
  });

  it('un error de base que NO es duplicado se deja pasar tal cual', async () => {
    q.mockRejectedValueOnce({ code: '08006', message: 'se cayo la conexion' });
    await expect(guardarCentro(EMPRESA, USUARIO, { codigo: 'L1', nombre: 'Linea' }))
      .rejects.toMatchObject({ code: '08006' });
  });

  it('NO SE BORRA UN CENTRO CON RECURSOS DENTRO', async () => {
    q.mockResolvedValueOnce(fila({ n: '3' }));
    await expect(borrarCentro(EMPRESA, CENTRO)).rejects.toThrow(/3/);
  });

  it('y el mensaje dice que hay que mover los recursos primero', async () => {
    q.mockResolvedValueOnce(fila({ n: '3' }));
    expect.hasAssertions();
    try {
      await borrarCentro(EMPRESA, CENTRO);
    } catch (e: any) {
      expect(e.message).toMatch(/recurso/i);
    }
  });

  it('UN CENTRO DE GASTO NO ENTRA AL INVENTARIO (garantia G13)', async () => {
    q.mockResolvedValueOnce({
      rows: [
        { id: '1', codigo: 'L1', nombre: 'Linea', tipo: 'PRODUCTIVO',
          padre_id: null, padre_nombre: null, recursos: '2', activo: true, notas: null },
        { id: '2', codigo: 'OFI', nombre: 'Oficina', tipo: 'GASTO',
          padre_id: null, padre_nombre: null, recursos: '1', activo: true, notas: null },
        { id: '3', codigo: 'MTO', nombre: 'Mantenimiento', tipo: 'SERVICIO',
          padre_id: null, padre_nombre: null, recursos: '1', activo: true, notas: null },
      ],
      rowCount: 3,
    });
    const r = await centrosDe(EMPRESA);
    const porTipo = (t: string) => r.find((x: any) => x.tipo === t)!;
    expect(porTipo('PRODUCTIVO').entraAlInventario).toBe(true);
    expect(porTipo('SERVICIO').entraAlInventario).toBe(true);
    expect(porTipo('GASTO').entraAlInventario).toBe(false);
  });

  it('y la consulta de centros filtra por empresa', async () => {
    q.mockResolvedValueOnce(vacio);
    await centrosDe(EMPRESA);
    const [sql, params] = q.mock.calls[0];
    expect(sql).toMatch(/c\.company_id\s*=\s*\$1/);
    expect(params).toEqual([EMPRESA]);
  });
});

// ===========================================================================
describe('RECURSOS', () => {
  const centroOk = () => q.mockResolvedValueOnce(fila({ id: CENTRO, tipo: 'PRODUCTIVO' }));

  it('un recurso tiene que estar en un centro de esta empresa', async () => {
    q.mockResolvedValueOnce(vacio);
    await expect(guardarRecurso(EMPRESA, USUARIO, {
      codigo: 'EXT1', nombre: 'Extrusora', tipo: 'MAQUINA',
      centroCostoId: CENTRO, horasNormalesMes: '160',
    })).rejects.toThrow(/centro/i);
  });

  it('UNA MAQUINA NO EXISTE SIN CAPACIDAD NORMAL', async () => {
    centroOk();
    await expect(guardarRecurso(EMPRESA, USUARIO, {
      codigo: 'EXT1', nombre: 'Extrusora', tipo: 'MAQUINA', centroCostoId: CENTRO,
    })).rejects.toThrow(/horas normales/i);
  });

  it('y el mensaje explica POR QUE, no solo que falta', async () => {
    centroOk();
    expect.hasAssertions();
    try {
      await guardarRecurso(EMPRESA, USUARIO, {
        codigo: 'EXT1', nombre: 'Extrusora', tipo: 'MAQUINA', centroCostoId: CENTRO,
      });
    } catch (e: any) {
      // tiene que hablar de que dividir entre lo real distorsiona el costo
      expect(e.message).toMatch(/real|parad|ociosa/i);
    }
  });

  it('cero horas tampoco vale', async () => {
    centroOk();
    await expect(guardarRecurso(EMPRESA, USUARIO, {
      codigo: 'EXT1', nombre: 'Extrusora', tipo: 'MAQUINA',
      centroCostoId: CENTRO, horasNormalesMes: '0',
    })).rejects.toThrow(/horas normales/i);
  });

  it('UNA HERRAMIENTA NO EXISTE SIN VIDA UTIL EN PIEZAS', async () => {
    centroOk();
    await expect(guardarRecurso(EMPRESA, USUARIO, {
      codigo: 'MOL1', nombre: 'Molde', tipo: 'HERRAMIENTA', centroCostoId: CENTRO,
    })).rejects.toThrow(/vida util|piezas/i);
  });

  it('una herramienta NO necesita horas normales: reparte por piezas', async () => {
    centroOk();
    q.mockResolvedValueOnce(fila({ id: 'nuevo' }));
    const r = await guardarRecurso(EMPRESA, USUARIO, {
      codigo: 'MOL1', nombre: 'Molde', tipo: 'HERRAMIENTA',
      centroCostoId: CENTRO, vidaUtilPiezas: '50000',
    });
    expect(r.creado).toBe(true);
  });

  it('EL METODO PLACA EXIGE LA PLACA Y EL FACTOR', async () => {
    centroOk();
    await expect(guardarRecurso(EMPRESA, USUARIO, {
      codigo: 'EXT1', nombre: 'Extrusora', tipo: 'MAQUINA', centroCostoId: CENTRO,
      horasNormalesMes: '160', metodoEnergia: 'PLACA', potenciaKw: '37.371',
    })).rejects.toThrow(/factor de carga/i);
  });

  it('y el factor de carga va entre 0 y 1, no en porcentaje', async () => {
    centroOk();
    await expect(guardarRecurso(EMPRESA, USUARIO, {
      codigo: 'EXT1', nombre: 'Extrusora', tipo: 'MAQUINA', centroCostoId: CENTRO,
      horasNormalesMes: '160', metodoEnergia: 'PLACA',
      potenciaKw: '37.371', factorCarga: '70',
    })).rejects.toThrow(/0 y 1|fraccion|0\.70/i);
  });

  it('EL METODO ESPECIFICO EXIGE EL CONSUMO Y SU UNIDAD', async () => {
    centroOk();
    await expect(guardarRecurso(EMPRESA, USUARIO, {
      codigo: 'EXT1', nombre: 'Extrusora', tipo: 'MAQUINA', centroCostoId: CENTRO,
      horasNormalesMes: '160', metodoEnergia: 'ESPECIFICO',
    })).rejects.toThrow(/consumo específico/i);
  });
});

// ===========================================================================
describe('LA PERSONA Y SU TRABAJADOR DE NOMINA (fase 5)', () => {
  const EMPLEADO = '77777777-7777-7777-7777-777777777777';
  const persona = { codigo: 'OP1', nombre: 'Operario', tipo: 'PERSONA', centroCostoId: CENTRO, horasNormalesMes: '192' };
  const juan = fila({ num_empleado: '007', nombre: 'Juan', apellido_pat: 'Pérez' });

  it('SIN ESTE ENLACE EL REPARTO NO LEE SUS CHECADAS: el alta lo guarda', async () => {
    q.mockResolvedValueOnce(fila({ id: CENTRO })).mockResolvedValueOnce(juan)
      .mockResolvedValueOnce(vacio).mockResolvedValueOnce(fila({ id: RECURSO }));
    await guardarRecurso(EMPRESA, USUARIO, { ...persona, empleadoId: EMPLEADO });
    const [sql, p] = q.mock.calls[3];
    expect(sql).toMatch(/INSERT INTO recursos/);
    expect(p[13]).toBe(EMPLEADO);
  });

  it('el trabajador tiene que ser de ESTA empresa', async () => {
    q.mockResolvedValueOnce(fila({ id: CENTRO })).mockResolvedValueOnce(vacio);
    await expect(guardarRecurso(EMPRESA, USUARIO, { ...persona, empleadoId: EMPLEADO }))
      .rejects.toThrow(/no existe en esta empresa/);
    expect(q.mock.calls[1][1]).toEqual([EMPLEADO, EMPRESA]);
  });

  it('UN TRABAJADOR, UNA PERSONA: ligado a dos, sus horas se repartirian dos veces', async () => {
    q.mockResolvedValueOnce(fila({ id: CENTRO })).mockResolvedValueOnce(juan)
      .mockResolvedValueOnce(fila({ codigo: 'OP9', nombre: 'Otro' }));
    await expect(guardarRecurso(EMPRESA, USUARIO, { ...persona, empleadoId: EMPLEADO }))
      .rejects.toThrow(/007 — Juan Pérez ya es la persona OP9/);
  });

  it('una maquina no se liga a un trabajador', async () => {
    q.mockResolvedValueOnce(fila({ id: CENTRO }));
    await expect(guardarRecurso(EMPRESA, USUARIO, { ...persona, tipo: 'MAQUINA', empleadoId: EMPLEADO }))
      .rejects.toThrow(/una máquina no checa/);
  });

  it('ligar despues: la persona ya existente, sin contarse a si misma como repetida', async () => {
    q.mockResolvedValueOnce(fila({ tipo: 'PERSONA' })).mockResolvedValueOnce(juan)
      .mockResolvedValueOnce(vacio).mockResolvedValueOnce(fila({}));
    expect(await ligarEmpleado(EMPRESA, RECURSO, EMPLEADO)).toEqual({ id: RECURSO, empleadoId: EMPLEADO });
    expect(q.mock.calls[2][1]).toEqual([EMPRESA, EMPLEADO, RECURSO]);
    expect(q.mock.calls[3][0]).toMatch(/UPDATE recursos SET empleado_id = \$3/);
    expect(q.mock.calls[3][1]).toEqual([RECURSO, EMPRESA, EMPLEADO]);
  });

  it('y desligar no valida nada: deja de leer sus checadas', async () => {
    q.mockResolvedValueOnce(fila({ tipo: 'PERSONA' })).mockResolvedValueOnce(fila({}));
    await ligarEmpleado(EMPRESA, RECURSO, null);
    expect(q.mock.calls[1][1]).toEqual([RECURSO, EMPRESA, null]);
  });

  it('el recurso de otra empresa no existe', async () => {
    q.mockResolvedValueOnce(vacio);
    await expect(ligarEmpleado(OTRA, RECURSO, EMPLEADO)).rejects.toThrow(/no existe en esta empresa/);
  });
});

describe('TARIFAS', () => {
  const recursoMaquina = () =>
    q.mockResolvedValueOnce(fila({ id: RECURSO, nombre: 'Extrusora', tipo: 'MAQUINA' }));
  const recursoPersona = () =>
    q.mockResolvedValueOnce(fila({ id: RECURSO, nombre: 'Operario', tipo: 'PERSONA' }));

  it('la tarifa es de un recurso de esta empresa', async () => {
    q.mockResolvedValueOnce(vacio);
    await expect(guardarTarifa(EMPRESA, USUARIO, RECURSO, { costoDirectoHora: '60' }))
      .rejects.toThrow(/no existe en esta empresa/i);
  });

  it('UNA TARIFA EN CERO SE RECHAZA', async () => {
    recursoMaquina();
    await expect(guardarTarifa(EMPRESA, USUARIO, RECURSO, {}))
      .rejects.toThrow(/cero/i);
  });

  it('y el mensaje dice que deja el costo de conversion fuera del producto', async () => {
    recursoMaquina();
    expect.hasAssertions();
    try {
      await guardarTarifa(EMPRESA, USUARIO, RECURSO, {});
    } catch (e: any) {
      expect(e.message).toMatch(/fuera del producto/i);
    }
  });

  it('LA TARIFA NUEVA CIERRA LA ANTERIOR, no la pisa', async () => {
    recursoPersona();
    await guardarTarifa(EMPRESA, USUARIO, RECURSO,
      { costoDirectoHora: '60', factorPrestaciones: '35' });

    const cierre = sqlsTx.findIndex((x) => /UPDATE tarifas_recurso/.test(x));
    const alta = sqlsTx.findIndex((x) => /INSERT INTO tarifas_recurso/.test(x));
    expect(cierre).toBeGreaterThanOrEqual(0);
    expect(alta).toBeGreaterThan(cierre);       // el alta va DESPUES del cierre
  });

  it('y las dos van en UNA transaccion, para que no quede medio hecho', async () => {
    recursoPersona();
    await guardarTarifa(EMPRESA, USUARIO, RECURSO, { costoDirectoHora: '60' });
    expect(tx).toHaveBeenCalledTimes(1);
  });

  it('EL CIERRE DISTINGUE CORREGIR DE CAMBIAR (ERRORES #169)', async () => {
    /* Si la tarifa anterior nacio HOY, cerrarla ayer la dejaria
     * con vigente_hasta anterior a vigente_desde, y el CHECK la rechaza. Una
     * tarifa capturada hoy y corregida hoy es una CORRECCION: se borra, no se
     * cierra. La decision tiene que estar en el SQL, no fuera. */
    recursoPersona();
    await guardarTarifa(EMPRESA, USUARIO, RECURSO, { costoDirectoHora: '60' });

    const cierre = sqlsTx.find((x) => /UPDATE tarifas_recurso/.test(x))!;
    // el CASE tiene que estar: sin el, revienta la que nacio hoy
    expect(cierre).toContain(`CASE WHEN vigente_desde < ${HOY_MX}`);
    expect(cierre).toContain(`CASE WHEN vigente_desde >= ${HOY_MX}`);
    expect(cierre).toMatch(/deleted_at/);
  });

  it('UNA PERSONA SIN PRESTACIONES NO SE BLOQUEA, PERO AVISA', async () => {
    recursoPersona();
    const r = await guardarTarifa(EMPRESA, USUARIO, RECURSO,
      { costoDirectoHora: '60' });

    expect(r.avisos.length).toBeGreaterThan(0);
    expect(r.avisos.join(' ')).toMatch(/prestaciones/i);
  });

  it('el aviso nombra lo que falta: aguinaldo, IMSS, INFONAVIT', async () => {
    recursoPersona();
    const r = await guardarTarifa(EMPRESA, USUARIO, RECURSO,
      { costoDirectoHora: '60' });
    expect(r.avisos.join(' ')).toMatch(/IMSS|INFONAVIT|aguinaldo/i);
  });

  it('CON prestaciones ya no avisa de eso', async () => {
    recursoPersona();
    const r = await guardarTarifa(EMPRESA, USUARIO, RECURSO,
      { costoDirectoHora: '60', factorPrestaciones: '35' });
    expect(r.avisos.join(' ')).not.toMatch(/no lleva factor de prestaciones/i);
  });

  it('UNA MAQUINA SIN DEPRECIACION TAMBIEN AVISA', async () => {
    recursoMaquina();
    const r = await guardarTarifa(EMPRESA, USUARIO, RECURSO,
      { mantenimientoHora: '20' });
    expect(r.avisos.join(' ')).toMatch(/depreciación/i);
  });

  it('la tarifa calculada viene desglosada, no solo el total', async () => {
    recursoPersona();
    const r = await guardarTarifa(EMPRESA, USUARIO, RECURSO,
      { costoDirectoHora: '60', factorPrestaciones: '35', mantenimientoHora: '5' });
    expect(Number(r.calculada.manoObra)).toBe(81);      // 60 + 35%
    expect(Number(r.calculada.indirecto)).toBe(5);
    expect(Number(r.calculada.total)).toBe(86);
    expect(r.calculada.desglose.length).toBeGreaterThan(0);
  });
});

// ===========================================================================
describe('DEPRECIACION SUGERIDA', () => {
  it('si el recurso no tiene activo ligado, lo dice y no inventa', async () => {
    q.mockResolvedValueOnce(fila({
      horas_normales_mes: '160', activo_id: null,
    }));
    const r = await depreciacionSugerida(EMPRESA, RECURSO);
    expect(r.hay).toBe(false);
    expect(r.motivo).toBeTruthy();
    expect((r as any).depreciacionHora).toBeUndefined();
  });

  it('LA TASA SE USA COMO FRACCION Y LA BASE ES EL MOI (ERRORES #174)', async () => {
    q.mockResolvedValueOnce(fila({
      horas_normales_mes: '160', activo_id: 'af1', descripcion: 'Extrusora',
      moi: '400000', tasa_anual: '0.10', valor_residual: '40000', estado: 'ACTIVO',
    }));
    const r = await depreciacionSugerida(EMPRESA, RECURSO);
    // 400,000 x 0.10 / 12 / 160 = 20.833333
    // NO (400,000 - 40,000) x 0.10 / 12 / 160 = 18.75
    // NI 400,000 x 0.10/100 / 12 / 160 = 0.208333
    expect(Number(r.depreciacionHora)).toBeCloseTo(20.833333, 5);
  });

  it('y avisa de que el residual NO entra en la base', async () => {
    q.mockResolvedValueOnce(fila({
      horas_normales_mes: '160', activo_id: 'af1', descripcion: 'Extrusora',
      moi: '400000', tasa_anual: '0.10', valor_residual: '40000', estado: 'ACTIVO',
    }));
    const r = await depreciacionSugerida(EMPRESA, RECURSO);
    expect(r.nota).toMatch(/residual/i);
  });

  it('sin valor residual no hay nota que dar', async () => {
    q.mockResolvedValueOnce(fila({
      horas_normales_mes: '160', activo_id: 'af1', descripcion: 'Extrusora',
      moi: '400000', tasa_anual: '0.10', valor_residual: '0', estado: 'ACTIVO',
    }));
    const r = await depreciacionSugerida(EMPRESA, RECURSO);
    expect(r.nota).toBeUndefined();
  });

  it('UN ACTIVO YA DADO DE BAJA NO APORTA DEPRECIACION', async () => {
    q.mockResolvedValueOnce(fila({
      horas_normales_mes: '160', activo_id: 'af1', descripcion: 'Extrusora',
      moi: '400000', tasa_anual: '0.10', valor_residual: '0', estado: 'BAJA',
    }));
    const r = await depreciacionSugerida(EMPRESA, RECURSO);
    expect(r.hay).toBe(false);
    expect(r.motivo).toMatch(/BAJA/);
  });

  it('sin horas normales no hay entre que dividir', async () => {
    q.mockResolvedValueOnce(fila({
      horas_normales_mes: null, activo_id: 'af1', descripcion: 'Molde',
      moi: '400000', tasa_anual: '0.10', valor_residual: '0', estado: 'ACTIVO',
    }));
    const r = await depreciacionSugerida(EMPRESA, RECURSO);
    expect(r.hay).toBe(false);
    expect(r.motivo).toMatch(/horas normales/i);
  });
});

// ===========================================================================
describe('FUENTES DE ENERGIA', () => {
  /* `guardarFuente` comprueba primero que la unidad de compra exista en el
   * catalogo de la fase 1: una fuente que se compra en una unidad inventada no
   * se puede convertir a kWh. */
  const unidadOk = (codigo: string) =>
    q.mockResolvedValueOnce(fila({ codigo, nombre: codigo, magnitud: 'VOLUMEN' }));

  it('LAS REFERENCIAS SE SUGIEREN, NO SE SIEMBRAN', () => {
    /* La mezcla del LP cambia con la estacion. Sembrar estos numeros como si
     * fueran de la empresa seria meter en un calculo que decide precios datos
     * que nadie confirmo. */
    expect(REFERENCIAS_FUENTE.length).toBeGreaterThan(0);
    for (const r of REFERENCIAS_FUENTE) {
      expect(r.nota).toBeTruthy();                  // cada una dice de donde sale
    }
  });

  it('UNA UNIDAD QUE NO ESTA EN EL CATALOGO SE RECHAZA', async () => {
    q.mockResolvedValueOnce(vacio);
    await expect(guardarFuente(EMPRESA, USUARIO, {
      codigo: 'LP', nombre: 'Gas LP', tipo: 'COMBUSTIBLE', unidadCompra: 'INVENTADA',
      kwhPorUnidad: '6.915',
    })).rejects.toThrow(/catálogo/i);
  });

  it('UN COMBUSTIBLE SIN PODER CALORIFICO NO SE PUEDE COMPARAR', async () => {
    unidadOk('LTR');
    await expect(guardarFuente(EMPRESA, USUARIO, {
      codigo: 'LP', nombre: 'Gas LP', tipo: 'COMBUSTIBLE', unidadCompra: 'LTR',
    })).rejects.toThrow(/energia|calorifico|kWh/i);
  });

  it('con densidad y poder calorifico si pasa', async () => {
    unidadOk('LTR');
    q.mockResolvedValueOnce(fila({ id: 'nueva' }));
    const r = await guardarFuente(EMPRESA, USUARIO, {
      codigo: 'LP', nombre: 'Gas LP', tipo: 'COMBUSTIBLE', unidadCompra: 'LTR',
      densidadKgPorUnidad: '0.54', poderCalorificoMjKg: '46.1',
    });
    expect(r.creado).toBe(true);
  });

  it('o con los kWh por unidad directos', async () => {
    unidadOk('LTR');
    q.mockResolvedValueOnce(fila({ id: 'nueva' }));
    const r = await guardarFuente(EMPRESA, USUARIO, {
      codigo: 'LP', nombre: 'Gas LP', tipo: 'COMBUSTIBLE', unidadCompra: 'LTR',
      kwhPorUnidad: '6.915',
    });
    expect(r.creado).toBe(true);
  });

  it('SOLO LA ELECTRICIDAD LLEVA CARGO POR DEMANDA', async () => {
    unidadOk('LTR');
    await expect(guardarFuente(EMPRESA, USUARIO, {
      codigo: 'LP', nombre: 'Gas LP', tipo: 'COMBUSTIBLE', unidadCompra: 'LTR',
      kwhPorUnidad: '6.915', tieneCargoDemanda: true,
    })).rejects.toThrow(/demanda/i);
  });

  it('la electrica no necesita poder calorifico: ya viene en kWh', async () => {
    unidadOk('KWH');
    q.mockResolvedValueOnce(fila({ id: 'nueva' }));
    const r = await guardarFuente(EMPRESA, USUARIO, {
      codigo: 'CFE', nombre: 'CFE', tipo: 'ELECTRICA', unidadCompra: 'KWH',
      tieneCargoDemanda: true,
    });
    expect(r.creado).toBe(true);
  });
});

// ===========================================================================
describe('FACTURAS DE ENERGIA', () => {
  const fuenteOk = () => q.mockResolvedValueOnce(fila({
    id: FUENTE, nombre: 'CFE', unidad_compra: 'KWH', tiene_cargo_demanda: true,
  }));

  it('el periodo no puede ir al reves', async () => {
    fuenteOk();
    await expect(guardarConsumo(EMPRESA, USUARIO, {
      fuenteId: FUENTE, periodoDesde: '2026-03-15', periodoHasta: '2026-02-15',
      cantidad: '4200', importeEnergia: '10290',
    })).rejects.toThrow(/fecha|periodo/i);
  });

  it('UN CARGO POR DEMANDA SIN LOS kW SE RECHAZA', async () => {
    fuenteOk();
    await expect(guardarConsumo(EMPRESA, USUARIO, {
      fuenteId: FUENTE, periodoDesde: '2026-02-15', periodoHasta: '2026-03-15',
      cantidad: '4200', importeEnergia: '10290', importeDemanda: '3610',
    })).rejects.toThrow(/kW/);
  });

  it('y el mensaje dice por que hacen falta', async () => {
    fuenteOk();
    expect.hasAssertions();
    try {
      await guardarConsumo(EMPRESA, USUARIO, {
        fuenteId: FUENTE, periodoDesde: '2026-02-15', periodoHasta: '2026-03-15',
        cantidad: '4200', importeEnergia: '10290', importeDemanda: '3610',
      });
    } catch (e: any) {
      expect(e.message).toMatch(/capacidad instalada|por consumo/i);
    }
  });

  it('con los kW si pasa', async () => {
    fuenteOk();
    q.mockResolvedValueOnce(fila({ id: 'nueva' }));
    const r = await guardarConsumo(EMPRESA, USUARIO, {
      fuenteId: FUENTE, periodoDesde: '2026-02-15', periodoHasta: '2026-03-15',
      cantidad: '4200', importeEnergia: '10290',
      demandaKw: '38', importeDemanda: '3610',
    });
    expect(r.id).toBe('nueva');
  });
});

// ===========================================================================
describe('LA CONCILIACION NO REPARTE SOLA (garantia G12)', () => {
  const fuente = {
    id: FUENTE, codigo: 'CFE', nombre: 'CFE', unidad_compra: 'KWH',
    kwh_por_unidad: '1', densidad_kg_por_unidad: null, poder_calorifico_mj_kg: null,
  };

  function escenario(opciones: { facturado: number; estimado: number;
                                 guardada?: any } ) {
    q.mockResolvedValueOnce(fila(fuente));
    // una sola factura, dentro del mes, sin prorrateo
    q.mockResolvedValueOnce(fila({
      cantidad: String(opciones.facturado), importe_energia: '10000',
      importe_demanda: '0', otros_cargos: '0',
      desde_iso: '2026-03-01', hasta_iso: '2026-03-31',
      desde_txt: '01/03/2026', hasta_txt: '31/03/2026',
    }));
    // lo que pidieron las ordenes del mes a un recurso que consume por hora
    kwhOrdenes.mockResolvedValueOnce({
      kwh: String(opciones.estimado),
      porRecurso: [{ recurso: 'EXT1 — Extrusora', kwh: String(opciones.estimado),
                     base: `${opciones.estimado / 100} kWh/h × 100.00 h estándar de las órdenes del mes` }],
      avisos: [],
    });
    q.mockResolvedValueOnce(opciones.guardada ? fila(opciones.guardada) : vacio);
  }

  it('devuelve lo estimado, lo facturado y la diferencia SIN repartir', async () => {
    escenario({ facturado: 4200, estimado: 3100 });
    const c = await conciliacionDe(EMPRESA, FUENTE, 2026, 3);
    expect(Number(c.estimado)).toBeCloseTo(3100, 2);
    expect(Number(c.facturado)).toBeCloseTo(4200, 2);
    expect(Number(c.diferencia)).toBeCloseTo(1100, 2);
    expect(c.decidida).toBe(false);
  });

  it('DA LOS DOS PORCENTAJES, porque los dos son ciertos (ERRORES #173)', async () => {
    escenario({ facturado: 4200, estimado: 3100 });
    const c = await conciliacionDe(EMPRESA, FUENTE, 2026, 3);
    // 1100/3100 = 35.48% sobre lo estimado ; 1100/4200 = 26.19% de la factura
    expect(Number(c.diferenciaPctSobreEstimado)).toBeCloseTo(35.48, 1);
    expect(Number(c.diferenciaPctSobreFactura)).toBeCloseTo(26.19, 1);
  });

  it('los candidatos nombran las tres bolsas, sin elegir', async () => {
    escenario({ facturado: 4200, estimado: 3100 });
    const c = await conciliacionDe(EMPRESA, FUENTE, 2026, 3);
    expect(c.candidatos.length).toBe(3);
    expect(c.candidatos.join(' ')).toMatch(/indirecto/i);
    expect(c.candidatos.join(' ')).toMatch(/gasto/i);
    expect(c.candidatos.join(' ')).toMatch(/ociosa/i);
  });

  it('el estimado viene desglosado por recurso, para poder revisarlo', async () => {
    escenario({ facturado: 4200, estimado: 3100 });
    const c = await conciliacionDe(EMPRESA, FUENTE, 2026, 3);
    expect(c.estimadoPorRecurso).toHaveLength(1);
    expect(c.estimadoPorRecurso[0].recurso).toMatch(/EXT1/);
    expect(c.estimadoPorRecurso[0].base).toBeTruthy();
  });

  it('SI LO ESTIMADO PASA A LA FACTURA, el aviso manda a buscar la que falta', async () => {
    escenario({ facturado: 3000, estimado: 5000 });
    const c = await conciliacionDe(EMPRESA, FUENTE, 2026, 3);
    expect(Number(c.diferencia)).toBeLessThan(0);
    expect(c.aviso).toMatch(/falta capturar|factura/i);
    expect(c.decidida).toBe(false);
  });

  it('un reparto guardado se reconoce, con quien y cuando', async () => {
    escenario({
      facturado: 4200, estimado: 3100,
      guardada: {
        a_indirectos_kwh: '550', a_gasto_kwh: '330', a_ociosa_kwh: '220',
        nota: 'La nave tiene 40 lamparas', decidida_por: USUARIO,
        decidida_txt: '26/12/2026', quien: 'Ana Lopez',
      },
    });
    const c = await conciliacionDe(EMPRESA, FUENTE, 2026, 3);
    expect(c.decidida).toBe(true);
    expect((c as any).guardada.decididaAt).toBe('26/12/2026');
  });

  it('SI LA FACTURA CAMBIO Y EL REPARTO YA NO CUADRA, lo dice', async () => {
    /* Esto es lo que separa un motor serio de uno que miente: si alguien
     * corrige la factura despues de repartir, el reparto viejo ya no suma la
     * diferencia nueva. Darlo por bueno dejaria kWh sin colocar en silencio. */
    escenario({
      facturado: 5000, estimado: 3100,           // ahora la diferencia es 1900
      guardada: {
        a_indirectos_kwh: '550', a_gasto_kwh: '330', a_ociosa_kwh: '220',  // suman 1100
        nota: null, decidida_por: USUARIO, decidida_txt: '26/12/2026', quien: null,
      },
    });
    const c = await conciliacionDe(EMPRESA, FUENTE, 2026, 3);
    expect(c.decidida).toBe(false);
    expect(c.aviso).toMatch(/cambi|ya no cuadra|volver a repartir/i);
  });

  it('LA CONSULTA DE FACTURAS PIDE LAS QUE TOCAN EL MES, no las que empiezan en el', async () => {
    /* Una factura del 15/02 al 15/03 tiene que aparecer al conciliar marzo.
     * Filtrar por el mes de periodo_desde la dejaria fuera. */
    escenario({ facturado: 4200, estimado: 3100 });
    await conciliacionDe(EMPRESA, FUENTE, 2026, 3);
    const sql = String(q.mock.calls[1][0]);
    expect(sql).toMatch(/periodo_hasta\s*>=/);
    expect(sql).toMatch(/periodo_desde\s*<=/);
  });

  it('y filtra por empresa y por fuente', async () => {
    escenario({ facturado: 4200, estimado: 3100 });
    await conciliacionDe(EMPRESA, FUENTE, 2026, 3);
    const [sql, params] = q.mock.calls[1];
    expect(String(sql)).toMatch(/c\.company_id\s*=\s*\$1/);
    expect(String(sql)).toMatch(/c\.fuente_id\s*=\s*\$2/);
    expect(params.slice(0, 2)).toEqual([EMPRESA, FUENTE]);
  });

  it('LO ESTIMADO ES DE LAS ORDENES DEL MES QUE SE CONCILIA, de esa fuente y esa empresa', async () => {
    escenario({ facturado: 4200, estimado: 3100 });
    await conciliacionDe(EMPRESA, FUENTE, 2026, 3);
    expect(kwhOrdenes).toHaveBeenLastCalledWith(EMPRESA, FUENTE, 2026, 3);
  });

  it('una fuente de otra empresa no se concilia', async () => {
    q.mockResolvedValueOnce(vacio);
    await expect(conciliacionDe(OTRA, FUENTE, 2026, 3))
      .rejects.toThrow(/no existe en esta empresa/i);
  });
});
