/**
 * La hora que se estampa en un reporte.
 *
 * El servidor de producción corre en UTC. Mientras el sello se armó con
 * `getHours()`, un papel generado a las 17:47 en México salía con «Generado:
 * 23:47» — seis horas adelante, en un documento que se archiva y se coteja.
 * Estas pruebas fijan la hora de México con instantes exactos, no con «ahora»:
 * una prueba que depende del reloj de la máquina sólo falla cuando se viaja.
 */
import { fechaHoraMx, fechaMx } from './fecha-mx';

describe('fechaHoraMx', () => {
  it('convierte la hora del servidor (UTC) a la de México', () => {
    // El caso que lo destapó: el reporte decía 23:47; eran las 17:47.
    expect(fechaHoraMx(new Date('2026-11-30T23:47:00Z'))).toBe('30/11/2026 17:47');
  });

  it('también en julio: México ya no tiene horario de verano', () => {
    // Desde 2022 es UTC−6 todo el año. Si alguien lo "arregla" restando seis
    // horas a mano, esta prueba lo deja pasar; si lo arregla con una tabla de
    // horario de verano vieja, aquí truena.
    expect(fechaHoraMx(new Date('2026-07-15T02:30:00Z'))).toBe('14/07/2026 20:30');
  });

  it('la medianoche es 00:00 y no 24:00', () => {
    expect(fechaHoraMx(new Date('2026-11-30T06:00:00Z'))).toBe('30/11/2026 00:00');
  });

  it('sale en DD/MM/AAAA HH:MM, sin «a. m.» ni nombres de mes', () => {
    expect(fechaHoraMx(new Date('2026-01-05T14:03:00Z'))).toMatch(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
  });
});

describe('fechaMx', () => {
  it('pasa una fecha ISO a mexicana sin tocar el día', () => {
    // Sin zona horaria de por medio: 'AAAA-MM-DD' se parte, no se interpreta.
    expect(fechaMx('2026-01-31')).toBe('31/01/2026');
    expect(fechaMx('2026-01-31T23:00:00.000Z')).toBe('31/01/2026');
  });

  it('respeta lo que no es fecha en vez de inventar una', () => {
    expect(fechaMx('')).toBe('');
    expect(fechaMx(null)).toBe('');
    expect(fechaMx('pendiente')).toBe('pendiente');
  });
});
