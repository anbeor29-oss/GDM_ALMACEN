/**
 * El contador de timbres que ve la EMPRESA (no el súper admin).
 *
 * Lo que se cuida: que lo que dice la pantalla sea lo que se va a cobrar. Si
 * esta cuenta y la del corte del día 30 se separan, el cliente reclama con
 * razón — y reclama en el peor momento, cuando ya le llegó el cargo.
 */
jest.mock('../../config/database', () => ({ query: jest.fn() }));

import { miConsumoDeTimbres } from './facturacion-usuarios.service';

const { query } = require('../../config/database');

/** Encadena las respuestas que el servicio pide, en orden. */
function responder(opts: {
  cfg?: any; empresa?: any; usuarios?: number; usadosMes?: number; usadosTotal?: number;
}) {
  const cfg = {
    precio_usuario_mxn: 1000, timbres_incluidos: 1000, timbre_extra_mxn: 1.30,
    timbres_por_usuario: 250, timbre_extra_por_usuario: 0.20, ...(opts.cfg || {}),
  };
  const empresa = {
    id: 'c1', rfc: 'ABC010101AB1', exenta: false, prueba_inicio: null,
    stamp_package_code: null, despacho_id: null, ...(opts.empresa || {}),
  };
  query.mockReset();
  query
    .mockResolvedValueOnce({ rows: [cfg] })                                   // getConfig
    .mockResolvedValueOnce({ rows: [] })                                      // mapaPreciosDespacho
    .mockResolvedValueOnce({ rows: [empresa] })                               // la empresa
    .mockResolvedValueOnce({ rows: [{ n: opts.usuarios ?? 1 }] })             // usuariosFacturables
    .mockResolvedValueOnce({ rows: [{ n: opts.usadosMes ?? 0 }] })            // timbres del mes
    .mockResolvedValueOnce({ rows: [{ n: opts.usadosTotal ?? 0 }] });         // acumulado
}

describe('dentro de lo incluido', () => {
  it('no hay excedente y el cobro es sólo la renta', async () => {
    responder({ usuarios: 2, usadosMes: 900, usadosTotal: 15000 });
    const r = await miConsumoDeTimbres('c1');

    expect(r.incluidos).toBe(1250);        // 1000 base + 250 por el 2.º usuario
    expect(r.usados).toBe(900);
    expect(r.restantes).toBe(350);
    expect(r.excedente).toBe(0);
    expect(r.cargoExtra).toBe(0);
    expect(r.renta).toBe(2000);            // 2 × 1,000
    expect(r.totalMes).toBe(2000);
    expect(r.acumuladoHistorico).toBe(15000);
  });

  it('justo en el límite todavía no cobra extra', async () => {
    responder({ usuarios: 1, usadosMes: 1000 });
    const r = await miConsumoDeTimbres('c1');
    expect(r.restantes).toBe(0);
    expect(r.excedente).toBe(0);
    expect(r.totalMes).toBe(1000);
  });
});

describe('pasado el límite', () => {
  it('cobra sólo los de MÁS, al precio del nivel de la empresa', async () => {
    responder({ usuarios: 2, usadosMes: 1300 });
    const r = await miConsumoDeTimbres('c1');

    expect(r.excedente).toBe(50);          // 1300 - 1250
    expect(r.precioExtra).toBe(1.5);       // 1.30 + 0.20 por el 2.º usuario
    expect(r.cargoExtra).toBe(75);         // 50 × 1.50
    expect(r.totalMes).toBe(2075);         // 2,000 + 75
    expect(r.restantes).toBe(0);           // no se enseñan negativos
  });

  it('el precio del timbre extra SUBE con los usuarios, como en el cobro', async () => {
    responder({ usuarios: 5, usadosMes: 2001 });
    const r = await miConsumoDeTimbres('c1');
    expect(r.incluidos).toBe(2000);        // 1000 + 250×4
    expect(r.precioExtra).toBe(2.1);       // 1.30 + 0.20×4
    expect(r.excedente).toBe(1);
    expect(r.cargoExtra).toBe(2.1);
  });
});

describe('a quien no se le cobra, se le dice', () => {
  it('una empresa exenta no se cobra', async () => {
    responder({ empresa: { exenta: true } });
    expect((await miConsumoDeTimbres('c1')).seCobra).toBe(false);
  });

  it('una empresa en PKG_TRIAL no se cobra', async () => {
    responder({ empresa: { stamp_package_code: 'PKG_TRIAL' } });
    expect((await miConsumoDeTimbres('c1')).seCobra).toBe(false);
  });

  it('la cuenta de DEMOSTRACIÓN no se cobra', async () => {
    responder({ empresa: { rfc: 'XAXX010101000' } });
    expect((await miConsumoDeTimbres('c1')).seCobra).toBe(false);
  });

  it('un cliente normal SÍ se cobra', async () => {
    responder({});
    expect((await miConsumoDeTimbres('c1')).seCobra).toBe(true);
  });
});
