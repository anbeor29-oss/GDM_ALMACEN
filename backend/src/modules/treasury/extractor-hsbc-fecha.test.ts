/**
 * HSBC: que ningún movimiento salga sin fecha.
 *
 * El 14/12/2026 un estado de HSBC reventó la carga entera con
 * «invalid input syntax for type date: ""»: el renglón cuyo día no se alcanza a
 * leer salía con `fecha: ''`, y la columna de la base es `date NOT NULL`.
 *
 * Los datos de aquí son INVENTADOS. Reproducen la FORMA del documento —el
 * cifrado de la fuente, el bloque de resumen, el detalle y, sobre todo, el
 * renglón de continuación que no repite el día— y nada más.
 */
import { extraerMovimientos } from './extractor-movimientos.service';

/* El inverso de deGarbleHSBC: convierte texto legible al cifrado que suelta
 * pdf-parse con la fuente de HSBC, que es lo que recibe el extractor. Escribir
 * así la fixture la deja LEGIBLE en el archivo. */
const PUNT: Record<string, string> = { ' ': '@', '-': '`', ':': 'z', ',': 'k', '.': 'K', '$': '[', '/': 'a' };
function cifrarHSBC(s: string): string {
  let o = '';
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (ch >= 'A' && ch <= 'J') o += String.fromCharCode(0xC1 + (c - 65));
    else if (ch >= 'K' && ch <= 'R') o += String.fromCharCode(0xD2 + (c - 75));
    else if (ch >= 'S' && ch <= 'Z') o += String.fromCharCode(0xE2 + (c - 83));
    else if (ch >= '0' && ch <= '9') o += String.fromCharCode(0xF0 + (c - 48));
    else o += PUNT[ch] ?? ch;
  }
  return o;
}

/* Un estado con DOS movimientos. El segundo es el del bug: su descripción
 * ocupa cuatro renglones y los importes caen solos al final, de modo que el
 * día («05») queda fuera del alcance de la búsqueda hacia atrás. */
const ESTADO = [
  'HSBC MEXICO',
  'ESTADO DE CUENTA',
  'PERIODO DEL 01/11/2026 AL 30/11/2026',
  'RESUMEN DE CUENTAS',
  'SALDO ANTERIOR $ 23,500.00',
  'SALDO AL CORTE $ 19,800.00',
  'DETALLE MOVIMIENTOS',
  'FECHA CONCEPTO IMPORTE SALDO',
  '05 TRANSFERENCIA SPEI ENVIADA 1234567 $ 3,500.00 $ 20,000.00',
  'PAGO DE SERVICIOS AGUA Y DRENAJE',
  'MUNICIPIO DE EJEMPLO',
  'FOLIO DE OPERACION',
  'REFERENCIA INTERNA',
  '$ 200.00 $ 19,800.00',
].join('\n');

describe('HSBC: el renglón sin día', () => {
  const r = extraerMovimientos(cifrarHSBC(ESTADO), { anio: 2026, mes: 11 });

  it('reconoce el documento como HSBC', () => {
    expect(r.banco).toBe('HSBC');
  });

  it('lee los dos movimientos', () => {
    expect(r.movimientos).toHaveLength(2);
  });

  it('NINGUNO sale sin fecha — esto es lo que tumbaba la carga', () => {
    for (const m of r.movimientos) {
      expect(m.fecha).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('el renglón de continuación HEREDA el día del anterior', () => {
    expect(r.movimientos[0].fecha).toBe('2026-11-05');
    expect(r.movimientos[1].fecha).toBe('2026-11-05');
  });

  it('el periodo se lee del texto aunque diga «AL» entre las dos fechas', () => {
    /* Sin leerlo, el mes saldría del selector de la pantalla. Se comprueba
     * pidiendo OTRO mes: debe ganar el del documento. */
    const otro = extraerMovimientos(cifrarHSBC(ESTADO), { anio: 2020, mes: 3 });
    expect(otro.movimientos[0].fecha).toBe('2026-11-05');
  });

  it('cuadra: los saldos encadenan con lo que declara el banco', () => {
    expect(r.saldoInicial).toBe(23500);
    expect(r.cuadra).toBe(true);
  });
});

describe('HSBC: cuando el PRIMER movimiento tampoco trae día', () => {
  const SIN_DIA = ESTADO.replace('05 TRANSFERENCIA SPEI ENVIADA 1234567', 'TRANSFERENCIA SPEI ENVIADA');
  const r = extraerMovimientos(cifrarHSBC(SIN_DIA), { anio: 2026, mes: 11 });

  it('usa el inicio del periodo en vez de dejar la fecha vacía', () => {
    expect(r.movimientos[0].fecha).toBe('2026-11-01');
  });

  it('y lo AVISA, para que quien revise sepa que esa fecha la puso el sistema', () => {
    expect(r.movimientos[0].advertencia).toMatch(/no traía día/i);
  });
});
