/**
 * Las cuentas de la fase 5, sin base de datos.
 *
 *  Lo que se prueba es lo que decidio la empresa:
 *   · las horas salen de las checadas y NO SE INVENTAN: sin salida, cero;
 *   · el reparto suma exactamente lo checado (G9);
 *   · la maquina es estandar: minutos de la receta por la escala;
 *   · la energia se cuenta UNA vez.
 */
import {
  jornadasDe, repartirHoras, descuadres, escalaDeOrden, horasEstandar,
  costoDeMaquinas, importeHoras, sumaPesos, Checada, EtapaOrden, MaquinaEtapa,
  HORAS_MAXIMAS_TRAMO,
} from './conversion';
import { costearLote, RecetaParaCostear } from './costeo';
import { Unidad, ConversionImposible } from './unidades';

const PZA: Unidad = { codigo: 'H87', nombre: 'Pieza', magnitud: 'PIEZA', factorBase: '1', claveSat: 'H87', esBase: true };
const MIL: Unidad = { codigo: 'MIL', nombre: 'Millar', magnitud: 'PIEZA', factorBase: '1000', claveSat: 'MIL', esBase: false };
const KG: Unidad = { codigo: 'KGM', nombre: 'Kilogramo', magnitud: 'MASA', factorBase: '1', claveSat: 'KGM', esBase: true };
const GR: Unidad = { codigo: 'GRM', nombre: 'Gramo', magnitud: 'MASA', factorBase: '0.001', claveSat: 'GRM', esBase: false };

/** Una checada del dia `f` a la hora `h` (hora de Mexico, que en diciembre es UTC-6). */
const ch = (tipo: Checada['tipo'], f: string, h: string): Checada => {
  const ts = new Date(Date.parse(`${f}T${h}:00-06:00`)).toISOString();
  return { tipo, ts, fecha: f };
};

// ===========================================================================
describe('LAS HORAS DEL DIA SALEN DE LAS CHECADAS', () => {
  it('entrada y salida: las horas de en medio', () => {
    const j = jornadasDe([ch('ENTRADA', '2026-12-07', '08:00'), ch('SALIDA', '2026-12-07', '17:00')]);
    expect(j).toEqual([{ fecha: '2026-12-07', horas: '9', avisos: [] }]);
  });

  it('la comida se resta', () => {
    const j = jornadasDe([
      ch('ENTRADA', '2026-12-07', '08:00'), ch('COMIDA_INICIO', '2026-12-07', '13:00'),
      ch('COMIDA_FIN', '2026-12-07', '13:45'), ch('SALIDA', '2026-12-07', '17:00'),
    ]);
    expect(j[0].horas).toBe('8.25');
  });

  it('el orden en que llegan no importa: se ordenan por hora', () => {
    const j = jornadasDe([
      ch('SALIDA', '2026-12-07', '17:00'), ch('COMIDA_FIN', '2026-12-07', '14:00'),
      ch('ENTRADA', '2026-12-07', '08:00'), ch('COMIDA_INICIO', '2026-12-07', '13:00'),
    ]);
    expect(j[0].horas).toBe('8');
  });

  it('EL TURNO DE NOCHE ES DEL DIA EN QUE EMPEZO', () => {
    const j = jornadasDe([ch('ENTRADA', '2026-12-07', '22:00'), ch('SALIDA', '2026-12-08', '06:00')]);
    expect(j).toEqual([{ fecha: '2026-12-07', horas: '8', avisos: [] }]);
  });

  it('SIN SALIDA EL DIA VALE CERO, no ocho supuestas', () => {
    const j = jornadasDe([ch('ENTRADA', '2026-12-07', '08:00')]);
    expect(j[0].horas).toBe('0');
    expect(j[0].avisos.join(' ')).toMatch(/no tiene salida.*cero/i);
  });

  it(`un tramo de mas de ${HORAS_MAXIMAS_TRAMO} horas es una checada que falta: el dia no cuenta`, () => {
    const j = jornadasDe([ch('ENTRADA', '2026-12-07', '06:00'), ch('SALIDA', '2026-12-08', '06:00')]);
    expect(j[0].horas).toBe('0');
    expect(j[0].avisos.join(' ')).toMatch(/más de 16 horas/);
  });

  it('dos entradas seguidas: se toma la primera, y se avisa', () => {
    const j = jornadasDe([
      ch('ENTRADA', '2026-12-07', '08:00'), ch('ENTRADA', '2026-12-07', '08:05'),
      ch('SALIDA', '2026-12-07', '16:00'),
    ]);
    expect(j[0].horas).toBe('8');
    expect(j[0].avisos.join(' ')).toMatch(/dos entradas/);
  });

  it('OLVIDO CHECAR LA SALIDA AYER: ayer vale cero, pero HOY SI CUENTA', () => {
    const j = jornadasDe([
      ch('ENTRADA', '2026-12-09', '08:00'),
      ch('ENTRADA', '2026-12-10', '08:00'), ch('SALIDA', '2026-12-10', '16:00'),
    ]);
    expect(j.map((x) => [x.fecha, x.horas])).toEqual([['2026-12-09', '0'], ['2026-12-10', '8']]);
    expect(j[0].avisos.join(' ')).toMatch(/no tiene salida/);
  });

  it('una salida sin entrada no suma nada', () => {
    const j = jornadasDe([ch('SALIDA', '2026-12-07', '17:00')]);
    expect(j[0].horas).toBe('0');
    expect(j[0].avisos.join(' ')).toMatch(/salida sin entrada/);
  });

  it('el turno partido suma sus dos tramos', () => {
    const j = jornadasDe([
      ch('ENTRADA', '2026-12-07', '07:00'), ch('SALIDA', '2026-12-07', '11:00'),
      ch('ENTRADA', '2026-12-07', '16:00'), ch('SALIDA', '2026-12-07', '20:30'),
    ]);
    expect(j[0].horas).toBe('8.5');
  });

  it('salio a comer y no regreso: cuenta hasta la comida', () => {
    const j = jornadasDe([
      ch('ENTRADA', '2026-12-07', '08:00'), ch('COMIDA_INICIO', '2026-12-07', '13:00'),
      ch('SALIDA', '2026-12-07', '17:00'),
    ]);
    expect(j[0].horas).toBe('5');
    expect(j[0].avisos.join(' ')).toMatch(/no checó el regreso/);
  });

  it('cada dia por separado', () => {
    const j = jornadasDe([
      ch('ENTRADA', '2026-12-07', '08:00'), ch('SALIDA', '2026-12-07', '16:00'),
      ch('ENTRADA', '2026-12-08', '08:00'), ch('SALIDA', '2026-12-08', '12:20'),
    ]);
    expect(j.map((x) => [x.fecha, x.horas])).toEqual([['2026-12-07', '8'], ['2026-12-08', '4.3333']]);
  });
});

// ===========================================================================
describe('EL REPARTO DE UN DIA', () => {
  /** En diezmilesimas de hora, enteras: sumar decimales en `number` no prueba nada. */
  const suma = (r: Array<{ horas: string }>) =>
    r.reduce((s, x) => s + BigInt(Math.round(Number(x.horas) * 10000)), BigInt(0));

  it('en proporcion al tiempo estandar de cada orden', () => {
    expect(repartirHoras('8', [{ clave: 'A', peso: '30' }, { clave: 'B', peso: '10' }]))
      .toEqual([{ clave: 'A', horas: '6' }, { clave: 'B', horas: '2' }]);
  });

  it('SUMA EXACTAMENTE LO CHECADO: el residuo del redondeo va a la de mayor peso (G9)', () => {
    const r = repartirHoras('8', [{ clave: 'A', peso: '1' }, { clave: 'B', peso: '1' }, { clave: 'C', peso: '1' }]);
    /* Cada tercio redondea a 2.6667 y los tres suman 8.0001: la diezmilesima que
     * sobra se le quita a la de mayor peso (empatan: la primera). */
    expect(r.map((x) => x.horas)).toEqual(['2.6666', '2.6667', '2.6667']);
    expect(suma(r)).toBe(BigInt(80000));
  });

  it('el residuo NO va siempre a la primera: va a la que mas pesa', () => {
    const r = repartirHoras('1', [{ clave: 'A', peso: '1' }, { clave: 'B', peso: '1' }, { clave: 'C', peso: '5' }]);
    // 0.1429 + 0.1429 + 0.7143 = 1.0001: la que sobra sale de C, no de A.
    expect(r.map((x) => x.horas)).toEqual(['0.1429', '0.1429', '0.7142']);
    expect(suma(r)).toBe(BigInt(10000));
  });

  it('una orden con peso cero no recibe nada', () => {
    expect(repartirHoras('8', [{ clave: 'A', peso: '0' }, { clave: 'B', peso: '4' }]))
      .toEqual([{ clave: 'B', horas: '8' }]);
  });

  it('sin ordenes no reparte: eso queda «sin orden», lo decide quien llama', () => {
    expect(repartirHoras('8', [])).toEqual([]);
    expect(repartirHoras('8', [{ clave: 'A', peso: '0' }])).toEqual([]);
  });

  it('cuadrar: un dia que suma lo checado no sale; uno que no, si', () => {
    const l = [
      { recursoId: 'p', fecha: '2026-12-07', horasChecador: '8', horas: '6' },
      { recursoId: 'p', fecha: '2026-12-07', horasChecador: '8', horas: '2' },
      { recursoId: 'p', fecha: '2026-12-08', horasChecador: '8', horas: '7' },
    ];
    expect(descuadres(l)).toEqual([{ recursoId: 'p', fecha: '2026-12-08', checador: '8', repartido: '7' }]);
  });

  it('pasarse tambien es descuadre: las horas no se inventan', () => {
    expect(descuadres([{ recursoId: 'p', fecha: 'd', horasChecador: '8', horas: '9' }])).toHaveLength(1);
  });

  it('una diezmilesima de diferencia es redondeo, no descuadre', () => {
    expect(descuadres([{ recursoId: 'p', fecha: 'd', horasChecador: '8', horas: '7.9999' }])).toEqual([]);
    expect(descuadres([{ recursoId: 'p', fecha: 'd', horasChecador: '8', horas: '7.9998' }])).toHaveLength(1);
  });
});

// ===========================================================================
describe('LA ESCALA Y LAS HORAS ESTANDAR', () => {
  it('1,000 piezas de una receta de 250 es escala 4', () => {
    expect(escalaDeOrden('1000', PZA, '250', PZA)).toBe('4');
  });

  it('se convierte dentro de la misma magnitud: 2 millares de una receta de 500 piezas', () => {
    expect(escalaDeOrden('2', MIL, '500', PZA)).toBe('4');
  });

  it('entre magnitudes distintas no se adivina', () => {
    expect(() => escalaDeOrden('10', KG, '500', PZA)).toThrow(ConversionImposible);
  });

  it('ES LA MISMA ESCALA QUE USA EL SIMULADOR, para que los minutos crezcan igual que el material', () => {
    const receta: RecetaParaCostear = {
      recetaId: 'r', versionId: 'v', version: 1, estado: 'AUTORIZADA', nombre: 'Bolsa',
      cantidadBase: '250', unidadBase: PZA, insumos: [],
      salidas: [{ productId: 'p', sku: 'B', nombre: 'Bolsa', tipo: 'PRINCIPAL', cantidad: '250', unidad: PZA, valorUnitario: null }],
      operaciones: [],
    };
    for (const [cant, u] of [['1000', PZA], ['3', MIL], ['77', PZA]] as Array<[string, Unidad]>) {
      const sim = costearLote(receta, cant, u, 'PROMEDIO');
      expect(Number(escalaDeOrden(cant, u, '250', PZA))).toBeCloseTo(Number(sim.escala), 8);
    }
  });

  it('minutos del lote base por la escala, entre 60', () => {
    expect(horasEstandar('90', '4')).toBe('6');
    expect(horasEstandar('10', '1')).toBe('0.166667');
  });
});

// ===========================================================================
describe('LA MAQUINA Y SU ENERGIA, ESTANDAR', () => {
  const tarifa = {
    costoDirectoHora: '0', factorPrestaciones: '0', depreciacionHora: '30',
    mantenimientoHora: '10', energiaHora: '0', otrosHora: '0',
  };
  const maquina = (m: Partial<MaquinaEtapa> = {}): MaquinaEtapa => ({
    recursoId: 'm1', codigo: 'EXT', nombre: 'Extrusora', tarifa, energia: [], unidadEspecifica: null, ...m,
  });
  const etapa = (e: Partial<EtapaOrden> = {}): EtapaOrden => ({
    secuencia: 10, nombre: 'Extrusión', minutosMaquina: '30', minutosHombre: '60', maquina: maquina(), ...e,
  });
  const costo = (etapas: EtapaOrden[], escala = '4', procesado = { cantidad: '1000', unidad: PZA }) =>
    costoDeMaquinas({ etapas, escala, procesado, fechaTarifa: '07/12/2026' });

  it('horas estandar por la tarifa de la maquina', () => {
    const c = costo([etapa()]);
    expect(c.horasMaquina).toBe('2');
    expect(c.importeMaquina).toBe('80.00');          // 2 h x $40
    expect(c.horasHombreEstandar).toBe('4');
    expect(c.completo).toBe(true);
  });

  it('UNA ETAPA CON MINUTOS DE MAQUINA Y SIN MAQUINA NO CUESTA CERO EN SILENCIO', () => {
    const c = costo([etapa({ maquina: null })]);
    expect(c.completo).toBe(false);
    expect(c.importeMaquina).toBe('0.00');
    expect(c.avisos.join(' ')).toMatch(/no dice en qué máquina/);
    expect(c.renglones[0].importe).toBeNull();
  });

  it('sin tarifa vigente: no se costea, y dice de que fecha', () => {
    const c = costo([etapa({ maquina: maquina({ tarifa: null }) })]);
    expect(c.completo).toBe(false);
    expect(c.avisos.join(' ')).toMatch(/no tiene tarifa vigente el 07\/12\/2026/);
  });

  it('una etapa sin minutos de maquina no aparece como maquina, pero su gente si cuenta', () => {
    const c = costo([etapa({ minutosMaquina: '0', maquina: null })]);
    expect(c.renglones).toEqual([]);
    expect(c.completo).toBe(true);
    expect(c.horasHombreEstandar).toBe('4');
  });

  it('energia por hora: kWh por hora por las horas estandar', () => {
    const c = costo([etapa({ maquina: maquina({
      energia: [{ fuente: 'CFE', fuenteId: 'f', consumo: '15', base: 'HORA', costoKwh: '2.5' }],
    }) })]);
    expect(c.kwh).toBe('30');
    expect(c.importeEnergia).toBe('75.00');
  });

  it('energia por unidad: por lo que procesa la orden, convertido a la unidad de la maquina', () => {
    const c = costo([etapa({ maquina: maquina({
      unidadEspecifica: KG,
      energia: [{ fuente: 'CFE', fuenteId: 'f', consumo: '0.5', base: 'UNIDAD', costoKwh: '2' }],
    }) })], '4', { cantidad: '20000', unidad: GR });
    expect(c.kwh).toBe('10');                        // 20 kg x 0.5
    expect(c.importeEnergia).toBe('20.00');
  });

  it('por unidad y la orden en otra magnitud: no se adivina cuanto proceso', () => {
    const c = costo([etapa({ maquina: maquina({
      unidadEspecifica: KG,
      energia: [{ fuente: 'CFE', fuenteId: 'f', consumo: '0.5', base: 'UNIDAD', costoKwh: '2' }],
    }) })]);
    expect(c.completo).toBe(false);
    expect(c.avisos.join(' ')).toMatch(/no se puede saber cuánto procesó/);
  });

  it('LA ENERGIA SE COBRA UNA SOLA VEZ: con consumo declarado, se quita la de la tarifa', () => {
    const c = costo([etapa({ maquina: maquina({
      tarifa: { ...tarifa, energiaHora: '20' },
      energia: [{ fuente: 'CFE', fuenteId: 'f', consumo: '15', base: 'HORA', costoKwh: '2.5' }],
    }) })]);
    expect(c.importeMaquina).toBe('80.00');          // $40/h, no $60/h
    expect(c.importeEnergia).toBe('75.00');
    expect(c.avisos.join(' ')).toMatch(/dos veces/);
  });

  it('sin consumo declarado, la energia de la tarifa SI cuenta', () => {
    const c = costo([etapa({ maquina: maquina({ tarifa: { ...tarifa, energiaHora: '20' } }) })]);
    expect(c.importeMaquina).toBe('120.00');
  });

  it('kWh sin tarifa de energia: se cuentan, no se costean', () => {
    const c = costo([etapa({ maquina: maquina({
      energia: [{ fuente: 'LP', fuenteId: 'f', consumo: '15', base: 'HORA', costoKwh: null }],
    }) })]);
    expect(c.kwh).toBe('30');
    expect(c.importeEnergia).toBe('0.00');
    expect(c.completo).toBe(false);
  });

  it('las prestaciones de la tarifa entran: la hora cuesta el total, no el sueldo', () => {
    const c = costo([etapa({ maquina: maquina({
      tarifa: { ...tarifa, costoDirectoHora: '50', factorPrestaciones: '40', depreciacionHora: '0', mantenimientoHora: '0' },
    }) })]);
    expect(c.importeMaquina).toBe('140.00');         // 2 h x (50 + 40%)
  });
});

describe('LOS PESOS', () => {
  it('horas por tarifa, exacto', () => {
    expect(importeHoras('2.6667', '75.5')).toBe('201.33585');
  });
  it('se suma exacto y se redondea al final', () => {
    expect(sumaPesos(['0.004', '0.004', null, '0.004'])).toBe('0.01');
    expect(sumaPesos(['10', '-2.5'])).toBe('7.50');
  });
});
