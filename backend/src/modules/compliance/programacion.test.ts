/**
 * «Los domingos en la noche» es la noche de MEXICO. Con las 22:00 del servidor, que en
 * Render son las de UTC, la proxima corrida se anotaba a las 16:00 (ERRORES #210).
 */
jest.mock('../../config/database', () => ({ query: jest.fn() }));

import { proximoDomingoNoche, proximaFecha } from './programacion';

const DOMINGO_27 = '2026-12-28T04:00:00.000Z';        // 27/12/2026 22:00 en Mexico
const desde = (iso: string) => proximoDomingoNoche(new Date(iso)).toISOString();

describe('EL PROXIMO DOMINGO EN LA NOCHE', () => {
  it('un sabado a las 19:30, aunque en UTC ya sea domingo', () => {
    expect(desde('2026-12-27T01:30:00Z')).toBe(DOMINGO_27);
  });

  it('el mismo domingo, mientras no den las 22:00', () => {
    expect(desde('2026-12-27T18:00:00Z')).toBe(DOMINGO_27);
    expect(desde('2026-12-28T03:59:00Z')).toBe(DOMINGO_27);
  });

  it('y a las 22:00 en punto ya es el siguiente', () => {
    expect(desde(DOMINGO_27)).toBe('2027-01-04T04:00:00.000Z');
  });

  it('lo MANUAL no se programa', () => {
    expect(proximaFecha({ modo: 'MANUAL' }, 'SAT')).toBeNull();
    expect(proximaFecha({ modo: 'AUTOMATICO' }, 'SAT')).toBeInstanceOf(Date);
  });
});
