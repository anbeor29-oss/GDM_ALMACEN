/**
 * El SBC bimestral: qué conceptos integran, según quién lo dijo, y que lo que nadie ha
 * dicho no se quede fuera en silencio.
 */
jest.mock('../../config/database', () => ({ query: jest.fn() }));
jest.mock('./ejercicios.service', () => ({ cargar: jest.fn() }));

import { query } from '../../config/database';
import * as ejercicios from './ejercicios.service';
import { calcular, guardarIntegracion, listarIntegracion } from './sbc-bimestral.service';

const q = query as unknown as jest.Mock;
const EMPRESA = '11111111-1111-4111-8111-111111111111';
const plano = (s: string) => s.replace(/\s+/g, ' ');

const xml = (percepciones: Array<[string, string, number]>) =>
  '<cfdi:Comprobante><cfdi:Receptor Rfc="XAXX010101000"/><nomina12:Nomina NumDiasPagados="10">' +
  percepciones.map(([t, c, i]) =>
    `<nomina12:Percepcion TipoPercepcion="${t}" Concepto="${c}" ImporteGravado="${i}" ImporteExento="0"/>`).join('') +
  '</nomina12:Nomina></cfdi:Comprobante>';

const CRITERIO = [
  { clave: '028', integra: true, nota: 'Integra.' }, { clave: '029', integra: false, nota: 'Excluido.' },
];
function base(cfdis: Array<{ xml: string; de_nexo?: boolean }>, criterio: any[] = CRITERIO) {
  q.mockImplementation(async (sql: string) => {
    if (/nomina_sbc_integracion/.test(sql)) return { rows: criterio };
    if (/FROM cfdi_recibidos/.test(sql)) return { rows: cfdis };
    if (/FROM nomina_empleados/.test(sql)) {
      return { rows: [{ rfc: 'XAXX010101000', nss: '1', salario_diario_integrado: '500', nombre: 'PERSONA DE ENSAYO' }] };
    }
    if (/INSERT INTO nomina_sbc_clasificacion/.test(sql)) return { rows: [], rowCount: 1 };
    throw new Error(`Consulta sin contestar: ${sql}`);
  });
}
beforeEach(() => {
  q.mockReset();
  (ejercicios.cargar as jest.Mock).mockResolvedValue({ umaDiaria: 113.14 });
});

describe('calcular', () => {
  test('lo que integra sube el SBC; el sueldo es el fijo y no se avisa de él', async () => {
    base([{ xml: xml([['001', 'Sueldo', 5000], ['028', 'Comisiones', 1000], ['029', 'Vales de despensa', 400]]) }]);
    const r = await calcular(EMPRESA, 2026, 6);
    expect(r.filas).toMatchObject([{ variableIntegrable: 1000, promedioVariable: 100, sbcPropuesto: 600, conceptos: ['028'] }]);
    expect(r.aviso).toBe('');
  });

  test('lo que nadie ha clasificado no entra, y se dice qué es y cuánto', async () => {
    base([
      { xml: xml([['054', 'Descanso', 700], ['015', 'Beca', 1200.5]]) },
      { xml: xml([['054', 'Descanso trabajado', 300], ['023', 'Separación', 0]]) },
    ]);
    const r = await calcular(EMPRESA, 2026, 6);
    expect(r.filas).toEqual([]);
    expect(r.aviso).toContain('015 Becas para trabajadores y/o hijos ($1,200.50), 054 Días de descanso laborados ($1,000.00)');
    expect(r.aviso).toMatch(/clasificación de conceptos y vuelve a calcular/);
    expect(r.aviso).not.toContain('023');   // en ceros no hay nada que preguntar
  });

  test('un asimilado no cotiza: ni integra ni se pregunta', async () => {
    base([{ xml: xml([['046', 'Honorarios asimilados', 9000]]) }]);
    expect(await calcular(EMPRESA, 2026, 6)).toMatchObject({ filas: [], aviso: '' });
  });

  test('en los que timbró NEXO la clave vieja se lee por su nombre; en los demás, no', async () => {
    const viejo = xml([['046', 'Comisiones', 1000], ['015', 'Vales de despensa', 400]]);
    base([{ xml: viejo, de_nexo: true }]);
    let r = await calcular(EMPRESA, 2026, 6);
    expect(r.filas).toMatchObject([{ variableIntegrable: 1000, conceptos: ['028'] }]);
    expect(r.aviso).toBe('');
    base([{ xml: viejo, de_nexo: false }]);
    r = await calcular(EMPRESA, 2026, 6);
    expect(r.filas).toEqual([]);
    expect(r.aviso).toContain('015 Becas');
  });

  test('si además falta la UMA, se dicen las dos cosas', async () => {
    (ejercicios.cargar as jest.Mock).mockRejectedValue(new Error('sin ejercicio'));
    base([{ xml: xml([['054', 'Descanso', 700]]) }]);
    expect((await calcular(EMPRESA, 2026, 6)).aviso).toMatch(/054 Días de descanso laborados.*No hay parámetros de nómina/);
  });
});

describe('la clasificación', () => {
  test('manda lo que dijo la empresa sobre el criterio general, y sólo lo de esa empresa', async () => {
    base([]);
    await listarIntegracion(EMPRESA);
    const [sql, args] = q.mock.calls[0];
    expect(plano(sql)).toContain('COALESCE(e.integra, g.integra) AS integra');
    expect(plano(sql)).toContain('FROM nomina_sbc_clasificacion WHERE company_id = $1');
    expect(args).toEqual([EMPRESA]);
  });

  test('salen todos los conceptos del SAT menos el sueldo y los asimilados; lo no dicho, en null', async () => {
    base([]);
    const l = await listarIntegracion(EMPRESA);
    expect(l).toHaveLength(46);
    expect(l.some((c) => ['001', '046'].includes(c.clave))).toBe(false);
    expect(l.find((c) => c.clave === '028')).toEqual({ clave: '028', nombre: 'Comisiones', integra: true, nota: 'Integra.' });
    expect(l.find((c) => c.clave === '029')?.integra).toBe(false);
    expect(l.find((c) => c.clave === '055')).toEqual(
      { clave: '055', nombre: 'Días de descanso obligatorios laborados', integra: null, nota: null });
  });

  test('se guarda para la empresa, no en el criterio general', async () => {
    base([]);
    await guardarIntegracion(EMPRESA, '054', true, 'usuario');
    const [sql, args] = q.mock.calls[0];
    expect(plano(sql)).toContain('INSERT INTO nomina_sbc_clasificacion (company_id, clave, integra, updated_by)');
    expect(plano(sql)).toContain('ON CONFLICT (company_id, clave) DO UPDATE SET integra = EXCLUDED.integra');
    expect(args).toEqual([EMPRESA, '054', true, 'usuario']);
  });

  test.each([
    ['una clave que no existe', '999', true, /no se clasifica/], ['el sueldo', '001', true, /no se clasifica/],
    ['los asimilados', '046', false, /no se clasifica/], ['una propiedad de los objetos', 'constructor', true, /no se clasifica/],
    ['sin decir si integra', '054', undefined, /integra o no/], ['con un texto', '054', 'false', /integra o no/],
  ])('no se acepta %s', async (_que, clave, integra, motivo) => {
    base([]);
    await expect(guardarIntegracion(EMPRESA, clave, integra)).rejects.toThrow(motivo);
    expect(q).not.toHaveBeenCalled();
  });
});
