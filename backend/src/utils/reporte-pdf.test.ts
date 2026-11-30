/**
 * Los signos que Helvetica NO sabe escribir.
 *
 * Los PDF de los reportes se dibujan con la Helvetica de serie de PDFKit, que
 * sólo cubre la tabla WinAnsi. Un carácter fuera de esa tabla **no da error**:
 * sale otro glifo. Así es como «(−) Subsidio» se imprimía como «(") Subsidio»
 * durante meses sin que nadie lo notara —en pantalla y en Excel se veía bien—.
 *
 * Estas pruebas fijan el remedio: cambiar el signo por su equivalente de
 * máquina de escribir ANTES de dibujar. Un reporte feo se arregla; un reporte
 * que dice otra cosa, no se ve.
 */
import { textoImprimible } from './reporte-pdf';

describe('textoImprimible', () => {
  it('cambia el MENOS matemático por el guion de toda la vida', () => {
    // Éste es el que destapó el problema: U+2212, no el guion del teclado.
    expect(textoImprimible('(−) Subsidio')).toBe('(-) Subsidio');
    expect(textoImprimible('(−) Pagos provisionales previos'))
      .toBe('(-) Pagos provisionales previos');
  });

  it('cambia los comparadores y las flechas', () => {
    expect(textoImprimible('≤ 100')).toBe('<= 100');
    expect(textoImprimible('≥ 10')).toBe('>= 10');
    expect(textoImprimible('≠ 0')).toBe('<> 0');
    expect(textoImprimible('A → B')).toBe('A -> B');
  });

  it('NO toca lo que Helvetica sí sabe escribir', () => {
    // Acentos, eñes, «comillas españolas», el punto medio y los guiones largos
    // SÍ están en WinAnsi: cambiarlos empeoraría el reporte.
    const bueno = 'Límite · Año · «Nómina» – Ejercicio — 2026 · ñÑáéíóúÁÉÍÓÚ';
    expect(textoImprimible(bueno)).toBe(bueno);
  });

  it('un valor vacío no revienta ni escribe «null»', () => {
    expect(textoImprimible(null)).toBe('');
    expect(textoImprimible(undefined)).toBe('');
    expect(textoImprimible(0)).toBe('0');
  });
});
