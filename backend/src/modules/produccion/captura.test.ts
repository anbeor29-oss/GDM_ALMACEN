/**
 * Pruebas del lector de numeros capturados.
 *
 * Lo que hay que impedir es que algo que NO es un numero llegue a la base:
 * `Number('1,250')` da NaN, `NaN <= 0` es falso, y Postgres guarda NaN en una
 * columna NUMERIC sin protestar. Pasaba los tres filtros.
 */

import * as fs from 'fs';
import * as path from 'path';
import { exigirCantidad, numeroOpcional } from './captura';

const RAROS: Array<[string, unknown]> = [
  ['una coma de miles', '1,250'],
  ['una coma decimal', '12,5'],
  ['NaN, que se cuela por todas las comparaciones', NaN],
  ['la palabra NaN', 'NaN'],
  ['infinito', Infinity],
  ['notacion cientifica', '1e5'],
  ['un flotante que se escribe con exponente', 2.5e-7],
  ['un importe con signo de pesos', '$100'],
  ['una unidad pegada', '10 kg'],
  ['un espacio en medio', '1 250'],
  ['dos puntos', '1.2.3'],
  ['un punto solo', '.'],
  ['hexadecimal', '0x10'],
  ['un objeto', { valor: 5 }],
  ['un si o no', true],
];

describe('LO QUE NO ES UN NUMERO NO PASA', () => {
  it.each(RAROS)('%s', (_que, valor) => {
    for (const leer of [exigirCantidad, numeroOpcional]) {
      expect.hasAssertions();
      try {
        leer(valor, 'la cantidad');
        throw new Error(`"${String(valor)}" se acepto`);
      } catch (e: any) {
        // 400 y no 500: es un error de quien captura, no del sistema
        expect({ codigo: e.statusCode, mensaje: e.message }).toEqual(
          { codigo: 400, mensaje: expect.stringMatching(/Revisa la cantidad.*no se puede leer/) });
      }
    }
  });

  it('y se dice como se escribe', () => {
    expect(() => exigirCantidad('1,250', 'la cantidad')).toThrow(/sin comas ni letras: 1250 o 12\.5/);
  });
});

describe('LO QUE SI ES UN NUMERO REGRESA TAL CUAL, COMO TEXTO', () => {
  it.each([
    ['1250', '1250'], ['12.5', '12.5'], [' 7 ', '7'], ['.5', '.5'], [10, '10'], [0.25, '0.25'],
    ['123456789.123456', '123456789.123456'],
    ['0.000001', '0.000001'],
  ])('%p', (entra, sale) => {
    expect(exigirCantidad(entra, 'x')).toBe(sale);
    expect(numeroOpcional(entra, 'x')).toBe(sale);
  });
});

describe('un dato obligatorio', () => {
  it.each([undefined, null, '', '   '])('vacio (%p): se dice que falta, no que es cero', (v) => {
    expect(() => exigirCantidad(v, 'el lote base')).toThrow('Falta el lote base.');
  });

  it.each([0, '0', '0.000', '-5'])('%p no es mayor que cero', (v) => {
    expect(() => exigirCantidad(v, 'el lote base')).toThrow(/Revisa el lote base: tiene que ser mayor que cero/);
  });

  it('explica que es ese dato, si hace falta', () => {
    expect(() => exigirCantidad('', 'el lote base', 'Es sobre lo que se escriben los insumos.'))
      .toThrow('Falta el lote base. Es sobre lo que se escriben los insumos.');
  });
});

describe('un dato que se puede dejar vacio', () => {
  it('VACIO ES NULO, NO CERO: «no se capturo» no es «no cuesta nada»', () => {
    expect(numeroOpcional('', 'x')).toBeNull();
    expect(numeroOpcional(null, 'x')).toBeNull();
    expect(numeroOpcional('0', 'x')).toBe('0');
  });

  it('el cero no vale donde no tiene sentido: una densidad', () => {
    expect(() => numeroOpcional('0', 'la densidad', 'no vale')).toThrow(/mayor que cero.*se deja vacío/);
    expect(numeroOpcional('', 'la densidad', 'no vale')).toBeNull();
  });

  it('negativo, nunca', () => {
    expect(() => numeroOpcional('-1', 'la merma')).toThrow(/no puede ser menor que cero/);
  });
});

describe('TODO EL MODULO LEE POR AQUI', () => {
  /* La regla no sirve si un servicio nuevo vuelve a escribir `Number(d.algo)`.
   * Se busca eso: convertir directamente algo que trae la peticion. El año y el
   * mes no cuentan: son del calendario, y la ruta los acota. */
  const AQUI = __dirname;
  const archivos = fs.readdirSync(AQUI)
    .filter((f) => /\.(service|routes)\.ts$/.test(f) && !f.endsWith('.test.ts'));

  it('hay archivos que revisar', () => {
    expect(archivos.length).toBeGreaterThanOrEqual(8);
  });

  it.each(archivos)('%s no convierte por su cuenta lo que trae la peticion', (f) => {
    const src = fs.readFileSync(path.join(AQUI, f), 'utf8');
    const sueltos = src.match(
      /(Number|parseFloat|parseInt)\(\s*(d|datos|l|linea|req\.(body|query|params))\??\.(?!anio|mes)/g) || [];
    expect(sueltos).toEqual([]);
  });
});
