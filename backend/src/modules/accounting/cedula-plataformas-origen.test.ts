/**
 * Cédula de Plataformas Digitales (625): el ingreso ya no se teclea.
 *
 * Nació como cédula de pura captura porque los CFDI de retención de la
 * plataforma no entran a la bóveda como tipo I. Pero el ingreso sí está en el
 * sistema —en los CFDI cobrados o en las pólizas—, así que la cédula lo PROPONE
 * desde el origen elegido, igual que las demás.
 *
 * Lo que se prueba es lo que costaría dinero si se hiciera mal:
 *   · que los dos orígenes NUNCA se sumen;
 *   · que lo capturado mande siempre sobre lo propuesto;
 *   · que la suma de las tres actividades no pase del ingreso del mes, porque
 *     cada una retiene a su tasa y duplicar el ingreso infla la retención.
 */
jest.mock('../../config/database', () => ({ query: jest.fn() }));

import { query } from '../../config/database';
import { cedulaPlataformas } from './cedulas-fiscales.service';

const consulta = query as unknown as jest.Mock;

const EMPRESA = '22222222-2222-2222-2222-222222222222';
const PASAJE = 'PASAJE_ENTREGA';       // 2.1 %
const HOSPEDAJE = 'HOSPEDAJE';         // 4 %
const ENAJENACION = 'ENAJENACION';     // 1 %

type Captura = { mes: number; actividad: string; ingreso: number };

/** Responde por la FORMA del SQL: la bóveda de CFDI se queda vacía a propósito,
 *  así los ingresos de origen «cfdi» entran por las facturas propias. */
function montar(datos: {
  capturado?: Captura[];
  contabilidad?: Array<{ mes: number; base: number; iva?: number }>;
  facturas?: Array<{ mes: number; subtotal: number; iva?: number }>;
}) {
  consulta.mockImplementation(async (sql: string) => {
    const s = String(sql);
    if (/FROM cedula_plataformas/.test(s)) {
      const r = datos.capturado || [];
      return { rows: r, rowCount: r.length };
    }
    if (/FROM journal_lines l/.test(s)) {
      const r = (datos.contabilidad || []).map((c) => ({ mes: c.mes, base: c.base, iva: c.iva ?? 0 }));
      return { rows: r, rowCount: r.length };
    }
    if (/FROM invoices i/.test(s)) {
      const r = (datos.facturas || []).map((f) => ({
        mes: f.mes, xml: null, subtotal: f.subtotal, descuento: 0, iva: f.iva ?? 0, isr_ret: 0,
      }));
      return { rows: r, rowCount: r.length };
    }
    return { rows: [], rowCount: 0 };
  });
}

const actividad = (d: any, clave: string) => d.actividades.find((a: any) => a.clave === clave);
const mes = (d: any, clave: string, m: number) => actividad(d, clave).filas[m - 1];
/** Lo que las tres actividades reconocen en un mes: nunca puede pasar del origen. */
const sumaDelMes = (d: any, m: number) =>
  Math.round(d.actividades.reduce((a: number, x: any) => a + x.filas[m - 1].ingreso, 0) * 100) / 100;

beforeEach(() => jest.clearAllMocks());

describe('el ingreso llega del origen elegido', () => {
  it('con la cedula vacia, la contabilidad llena los meses de la actividad principal', async () => {
    montar({ contabilidad: [{ mes: 1, base: 10000, iva: 1600 }, { mes: 2, base: 20000, iva: 3200 }] });
    const d: any = await cedulaPlataformas(EMPRESA, 2026, 'contabilidad');

    expect(d.origen).toBe('contabilidad');
    expect(d.fuente.total).toBe(30000);
    expect(mes(d, PASAJE, 1)).toMatchObject({ ingreso: 10000, propuesto: true, capturado: 0 });
    expect(mes(d, PASAJE, 2)).toMatchObject({ ingreso: 20000, propuesto: true });
    // Las otras dos no reciben nada: repartir sin saber sería inventar.
    expect(mes(d, HOSPEDAJE, 1).ingreso).toBe(0);
    expect(mes(d, ENAJENACION, 1).ingreso).toBe(0);
    expect(d.propuestas).toBe(2);
  });

  it('con origen cfdi sale de los comprobantes cobrados, y NO se suma la contabilidad', async () => {
    montar({
      facturas: [{ mes: 1, subtotal: 10000, iva: 1600 }],
      contabilidad: [{ mes: 1, base: 99999, iva: 15999.84 }],
    });
    const d: any = await cedulaPlataformas(EMPRESA, 2026, 'cfdi');
    expect(mes(d, PASAJE, 1).ingreso).toBe(10000);
    expect(d.fuente.total).toBe(10000);
  });

  it('sin decir origen manda el CFDI, como en las demas cedulas', async () => {
    montar({ facturas: [{ mes: 3, subtotal: 5000, iva: 800 }], contabilidad: [{ mes: 3, base: 7777 }] });
    const d: any = await cedulaPlataformas(EMPRESA, 2026);
    expect(d.origen).toBe('cfdi');
    expect(mes(d, PASAJE, 3).ingreso).toBe(5000);
  });

  it('un mes sin ingreso en el origen no propone nada', async () => {
    montar({ contabilidad: [{ mes: 1, base: 10000, iva: 1600 }] });
    const d: any = await cedulaPlataformas(EMPRESA, 2026, 'contabilidad');
    expect(d.propuestas).toBe(1);
    expect(mes(d, PASAJE, 7)).toMatchObject({ ingreso: 0, propuesto: false, disponible: 0 });
  });
});

describe('el reparto entre actividades no se inventa', () => {
  it('lo capturado en otra actividad se respeta y solo se propone el resto', async () => {
    montar({
      contabilidad: [{ mes: 1, base: 10000, iva: 1600 }],
      // Pasaje es la principal (9999 en el año); hospedaje ya trae 4,000 en enero.
      capturado: [{ mes: 2, actividad: PASAJE, ingreso: 9999 },
                  { mes: 1, actividad: HOSPEDAJE, ingreso: 4000 }],
    });
    const d: any = await cedulaPlataformas(EMPRESA, 2026, 'contabilidad');

    expect(d.principal).toBe(PASAJE);
    expect(mes(d, PASAJE, 1)).toMatchObject({ ingreso: 6000, disponible: 6000, propuesto: true });
    expect(mes(d, HOSPEDAJE, 1).ingreso).toBe(4000);
    // Lo que de verdad importa: el mes no reconoce mas ingreso del que hubo.
    expect(sumaDelMes(d, 1)).toBe(10000);
  });

  it('la principal es la que mas tiene capturado en el año, no la primera de la lista', async () => {
    montar({
      contabilidad: [{ mes: 2, base: 8000, iva: 1280 }],
      capturado: [{ mes: 1, actividad: HOSPEDAJE, ingreso: 5000 }],
    });
    const d: any = await cedulaPlataformas(EMPRESA, 2026, 'contabilidad');

    expect(d.principal).toBe(HOSPEDAJE);
    expect(actividad(d, HOSPEDAJE).principal).toBe(true);
    expect(mes(d, HOSPEDAJE, 2)).toMatchObject({ ingreso: 8000, propuesto: true });
    expect(mes(d, PASAJE, 2).ingreso).toBe(0);
  });

  it('lo capturado manda sobre la propuesta aunque no coincida con el origen', async () => {
    montar({
      contabilidad: [{ mes: 1, base: 10000, iva: 1600 }],
      capturado: [{ mes: 1, actividad: PASAJE, ingreso: 7000 }],
    });
    const d: any = await cedulaPlataformas(EMPRESA, 2026, 'contabilidad');
    expect(mes(d, PASAJE, 1)).toMatchObject({ ingreso: 7000, capturado: 7000, propuesto: false });
    expect(d.propuestas).toBe(0);
  });

  it('disponible va en TODAS las actividades, para poder pasarle la propuesta a otra', async () => {
    montar({ contabilidad: [{ mes: 1, base: 10000, iva: 1600 }] });
    const d: any = await cedulaPlataformas(EMPRESA, 2026, 'contabilidad');

    expect(mes(d, HOSPEDAJE, 1).disponible).toBe(10000);
    expect(mes(d, ENAJENACION, 1).disponible).toBe(10000);
    // Disponible es la oferta del boton; sugerido es lo que se pone solo.
    expect(mes(d, HOSPEDAJE, 1).sugerido).toBe(0);
    expect(mes(d, PASAJE, 1).sugerido).toBe(10000);
  });

  it('si lo capturado ya se paso del ingreso del mes, lo disponible no se va a negativo', async () => {
    montar({
      contabilidad: [{ mes: 1, base: 1000, iva: 160 }],
      capturado: [{ mes: 1, actividad: HOSPEDAJE, ingreso: 5000 }],
    });
    const d: any = await cedulaPlataformas(EMPRESA, 2026, 'contabilidad');
    expect(mes(d, PASAJE, 1)).toMatchObject({ disponible: 0, sugerido: 0, ingreso: 0, propuesto: false });
  });
});

describe('lo que la cedula calcula sobre el ingreso propuesto', () => {
  it('ISR a la tasa de la actividad (Art. 113-A) e IVA 16 % causado / 8 % retenido', async () => {
    montar({ contabilidad: [{ mes: 1, base: 10000, iva: 1600 }] });
    const d: any = await cedulaPlataformas(EMPRESA, 2026, 'contabilidad');
    expect(mes(d, PASAJE, 1)).toMatchObject({ isrRetenido: 210, ivaCausado: 1600, ivaRetenido: 800 });
  });

  it('la tasa es la de la actividad que recibe el ingreso, no siempre el 2.1 %', async () => {
    montar({
      contabilidad: [{ mes: 2, base: 10000, iva: 1600 }],
      capturado: [{ mes: 1, actividad: HOSPEDAJE, ingreso: 1 }],
    });
    const d: any = await cedulaPlataformas(EMPRESA, 2026, 'contabilidad');
    expect(d.principal).toBe(HOSPEDAJE);
    expect(mes(d, HOSPEDAJE, 2).isrRetenido).toBe(400);   // 10,000 x 4 %
  });
});
