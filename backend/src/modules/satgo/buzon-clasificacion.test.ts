/**
 * El buzón, en tres: comunicado, notificación y requerimiento.
 *
 * Importa separarlos porque NO obligan lo mismo. Un requerimiento corre plazo y
 * acaba en multa; un comunicado dice de sí mismo que «no establece obligaciones
 * ni crea derechos». Verlos revueltos es como se pierde uno.
 *
 * Los textos de aquí son los que usa el SAT en el campo `acto` (y los títulos
 * de sus comunicados), no inventados para que pasen.
 */
import { esRequerimiento, avisaOmision } from './satgo.consultas.service';

describe('qué es un REQUERIMIENTO', () => {
  const si = [
    'REQUERIMIENTO DE OBLIGACIONES OMITIDAS',
    'REQUERIMIENTO DE PAGO',
    'Requerimiento de declaraciones omitidas',
    'MANDAMIENTO DE EJECUCION',
    'REQ O COMUNICADO POR OMISIONES',
    'Procedimiento administrativo de ejecución - EMBARGO',
    'MULTA Y APREMIO POR NO ATENDER',
  ];
  for (const acto of si) {
    it(`sí: «${acto}»`, () => expect(esRequerimiento(acto)).toBe(true));
  }
});

describe('qué NO lo es', () => {
  /* Ante la duda se queda en Notificaciones. Meter de más en requerimientos
   * llena la pestaña de ruido y deja de mirarse, que es justo lo que se
   * quiere evitar. */
  const no = [
    'CARTA INVITACION',
    'NOTIFICACION DE RESOLUCION FAVORABLE',
    'ACUSE DE RECIBO DE DECLARACION',
    'AVISO DE COMPENSACION',
    'DEVOLUCION AUTORIZADA',
    'ORDEN DE VISITA DOMICILIARIA',
  ];
  for (const acto of no) {
    it(`no: «${acto}»`, () => expect(esRequerimiento(acto)).toBe(false));
  }

  it('no revienta con el acto vacío', () => {
    expect(esRequerimiento(undefined)).toBe(false);
    expect(esRequerimiento('', '')).toBe(false);
  });

  it('mira también el asunto, no sólo el acto', () => {
    expect(esRequerimiento('', 'REQUERIMIENTO DE OBLIGACIONES')).toBe(true);
  });
});

describe('el comunicado que avisa de una omisión', () => {
  /* El del ejemplo real: un comunicado que lista periodos sin declaración
   * presentada. NO obliga —lo dice él mismo— pero es el que llega ANTES del
   * requerimiento, así que se marca para atenderlo a tiempo. */
  it('reconoce el comunicado por obligaciones omitidas', () => {
    expect(avisaOmision('Comunicado por obligaciones omitidas')).toBe(true);
    expect(avisaOmision('Periodos en los que no identificamos declaración presentada')).toBe(true);
  });

  it('pero NO lo asciende a requerimiento: un comunicado no obliga', () => {
    expect(esRequerimiento('', 'Periodos en los que no identificamos declaración presentada')).toBe(false);
  });

  it('un comunicado cualquiera no se marca', () => {
    expect(avisaOmision('Beneficios del Regimen Simplificado de Confianza')).toBe(false);
  });
});
