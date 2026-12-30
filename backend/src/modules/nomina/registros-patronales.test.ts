/**
 * Registros patronales: la prima va con el registro, el trabajador con un
 * registro, y con uno solo no hay nada que elegir.
 */
jest.mock('../../config/database', () => ({ query: jest.fn(), transaction: jest.fn(), transactionQuery: jest.fn() }));
jest.mock('../pac/pac.service', () => ({ timbrarXml: jest.fn() }));

import { query } from '../../config/database';
import {
  normalizarDatos, elegirRegistro, conPatron, PRIMA_MEDIA_POR_CLASE, registroUnicoDe,
} from './registros-patronales.service';
import { faltantesParaTimbrar } from './empleados.service';
import { construirXmlPretimbre } from './cierre.service';

const q = query as unknown as jest.Mock;

describe('elegirRegistro: en cuál cotiza el trabajador', () => {
  const uno = [{ id: 'A', es_principal: true }];
  const dos = [{ id: 'A', es_principal: true }, { id: 'B', es_principal: false }];

  test('paso 1: con un solo registro, ése, sin elegir', () => {
    expect(elegirRegistro(uno, '01', null)).toBe('A');
  });
  test('con varios y sin elegir, el principal', () => {
    expect(elegirRegistro([dos[1], dos[0]], '01', undefined)).toBe('A');
  });
  test('con varios, el que se eligió', () => {
    expect(elegirRegistro(dos, '01', 'B')).toBe('B');
  });
  test('uno de otra empresa (o dado de baja) no pasa', () => {
    expect(() => elegirRegistro(dos, '01', 'Z')).toThrow(/no es de esta empresa/);
  });
  test('asimilados, jubilación y «otro contrato» no llevan registro (NOM43)', () => {
    for (const c of ['09', '10', '99']) expect(elegirRegistro(dos, c, 'B')).toBeNull();
    expect(conPatron('02')).toBe(true);
    expect(conPatron(null)).toBe(true);
  });
  test('sin registros capturados, ninguno', () => {
    expect(elegirRegistro([], '01', null)).toBeNull();
  });
});

describe('normalizarDatos: lo que se captura del registro', () => {
  test('el registro se limpia y se valida en 11 posiciones', () => {
    expect(normalizarDatos({ registro: 'y55-1234 5108' }, false).registro).toBe('Y5512345108');
    expect(() => normalizarDatos({ registro: 'Y55' }, false)).toThrow(/11 posiciones/);
  });
  test('la prima va de 0.5 a 15 % (art. 74 LSS) y en porcentaje', () => {
    expect(normalizarDatos({ prima_riesgo: '2.5984' }, true).prima_riesgo).toBe(2.5984);
    expect(() => normalizarDatos({ prima_riesgo: 0.0054355 }, true)).toThrow(/0.54355, no 0.0054355/);
    expect(() => normalizarDatos({ prima_riesgo: 15.1 }, true)).toThrow(/rango legal/);
    expect(normalizarDatos({ prima_riesgo: '' }, true).prima_riesgo).toBeNull();
  });
  test('la clase va de I a V', () => {
    expect(normalizarDatos({ clase_riesgo: '3' }, true).clase_riesgo).toBe('3');
    expect(() => normalizarDatos({ clase_riesgo: '6' }, true)).toThrow(/clase/);
  });
});

test('primas medias: las del art. 73 LSS', () => {
  expect(PRIMA_MEDIA_POR_CLASE).toEqual({ '1': 0.54355, '2': 1.13065, '3': 2.5984, '4': 4.65325, '5': 7.58875 });
});

describe('registroUnicoDe: un archivo del IDSE/SUA es de un solo registro', () => {
  beforeEach(() => q.mockReset());
  test('todos del mismo registro: ése', async () => {
    q.mockResolvedValueOnce({ rows: [{ registro: 'B1111111111', nombre: 'ANA' }, { registro: 'B1111111111', nombre: 'LUIS' }] });
    await expect(registroUnicoDe('c', ['1', '2'], 'X')).resolves.toBe('B1111111111');
  });
  test('de dos registros: no se mezcla y dice quién va en cuál', async () => {
    q.mockResolvedValueOnce({ rows: [{ registro: 'A1111111111', nombre: 'ANA' }, { registro: 'B2222222222', nombre: 'LUIS' }] });
    await expect(registroUnicoDe('c', ['1', '2'], 'el archivo'))
      .rejects.toThrow(/2 registros patronales distintos \(A1111111111: ANA · B2222222222: LUIS\)/);
  });
  test('sin registro en ningún lado: lo pide', async () => {
    q.mockResolvedValueOnce({ rows: [{ registro: null, nombre: 'ANA' }] })
      .mockResolvedValueOnce({ rows: [{ registro_patronal: null }] });
    await expect(registroUnicoDe('c', ['1'], 'el archivo')).rejects.toThrow(/no tiene registro patronal/);
  });
});

describe('faltantesParaTimbrar: registro y clase de riesgo', () => {
  const base = {
    rfc: 'X', curp: 'X', nss: '1', codigo_postal: '44100', entidad_federativa: 'JAL', tipo_jornada: '01',
    salario_diario: 300, salario_diario_integrado: 315, tipo_contrato: '01',
  };
  test('con registro y clase del registro no falta nada', () => {
    expect(faltantesParaTimbrar({ ...base, registro_patronal_id: 'A', clase_riesgo_registro: '1' })).toEqual([]);
  });
  test('sin registro lo pide; sin clase en puesto ni registro, también', () => {
    const f = faltantesParaTimbrar({ ...base });
    expect(f).toContain('registro patronal (se capturan en Nómina → Parámetros)');
    expect(f).toContain('clase de riesgo (del puesto o del registro patronal)');
  });
  test('a un asimilado no se le pide', () => {
    const f = faltantesParaTimbrar({ ...base, tipo_contrato: '09' });
    expect(f.some((x) => /registro patronal|clase de riesgo/.test(x))).toBe(false);
  });
});

describe('el CFDI lleva el registro del trabajador', () => {
  const xml = (empleado: any) => construirXmlPretimbre({
    empresa: { rfc: 'AAA010101AAA', business_name: 'E', fiscal_regime: '601', postal_code: '44100',
      registro_patronal: 'Y0000000000' },
    periodo: { tipo: 'QUINCENAL', fecha_inicio: '2026-12-16', fecha_fin: '2026-12-31', fecha_pago: '2026-12-30' },
    recibo: { num_empleado: '7', nombre: 'P', rfc: 'XAXX010101000', nss: '00000000000', dias: 15,
      percepciones: [{ clave: '001', concepto: 'Sueldo', gravado: 1000, exento: 0, importe: 1000 }],
      deducciones: [], total_percepciones: 1000, total_deducciones: 0, neto: 1000 },
    empleado: { fecha_ingreso: '2024-01-15', riesgo_puesto: '3', ...empleado },
    tipoNomina: 'O',
  } as any);

  test('el de su registro, no el principal de la empresa', () => {
    expect(xml({ registro_patronal_emp: 'B2222222222' })).toContain('<nomina12:Emisor RegistroPatronal="B2222222222"/>');
  });
  test('sin registro propio (expediente anterior), el de la empresa', () => {
    expect(xml({})).toContain('<nomina12:Emisor RegistroPatronal="Y0000000000"/>');
  });
});
