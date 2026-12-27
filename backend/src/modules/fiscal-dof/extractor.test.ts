import fs from 'fs';
import path from 'path';
import {
  extraerEstimuloSemanal, extraerCuotasAnuales, clasificar, periodosDelTexto, plano, textoDeHtml, fechaSidof, diasInclusive,
} from './extractor';
import { validarSemanal, validarCuotas } from './validador';
import { leerIndiceDelDia, leerNota, reglasRobots, permitido, ErrorFuente, crearClienteSidof, ACCEPT } from './dof-cliente';
import { aMicro, deMicro, mul } from './decimal';

const F = path.join(__dirname, '__fixtures__');
const json = (f: string) => JSON.parse(fs.readFileSync(path.join(F, f), 'utf8'));
const html = (f: string) => json(f).Nota.cadenaContenido as string;
const fila = (r: any, c: string) => r.filas.find((x: any) => x.combustible === c);

const S194 = 'sidof-nota-5808905-semanal-194-2026.json';
const S98 = 'sidof-nota-5791957-semanal-98-2026.json';
const S184 = 'sidof-nota-5777658-semanal-184-2025.json';
const S62 = 'sidof-nota-5786517-semanal-62-2026.json';
const C2026 = 'sidof-nota-5776844-cuotas-2026.json';
const C2027 = 'sidof-nota-5808625-cuotas-2027.json';

describe('extractor: acuerdo semanal', () => {
  test('194/2026: periodo corto de fin de año y los cuatro artículos', () => {
    const r = extraerEstimuloSemanal(html(S194));
    expect(r.errores).toEqual([]);
    expect(r.numeroAcuerdo).toBe('194/2026');
    expect([r.fechaInicio, r.fechaFin]).toEqual(['2026-12-26', '2026-12-31']);
    expect(fila(r, 'DIESEL')).toMatchObject({ porcentaje: '47.12', estimulo: '3.4698', cuotaDisminuida: '3.8936', complementario: '0.0000' });
    expect(fila(r, 'GASOLINA_MENOR_91')).toMatchObject({ porcentaje: '2.40', estimulo: '0.1609', cuotaDisminuida: '6.5392' });
    expect(fila(r, 'GASOLINA_MAYOR_IGUAL_91')).toMatchObject({ porcentaje: '0.00', estimulo: '0.0000', cuotaDisminuida: '5.6579' });
    expect(fila(r, 'GASOLINA_MAYOR_IGUAL_91').combustibleDof).toMatch(/no fósiles/);
  });

  test('98/2026: periodo que cruza de mes', () => {
    const r = extraerEstimuloSemanal(html(S98));
    expect(r.errores).toEqual([]);
    expect([r.fechaInicio, r.fechaFin]).toEqual(['2026-06-27', '2026-07-03']);
    expect(fila(r, 'DIESEL')).toMatchObject({ porcentaje: '14.63', estimulo: '1.0776', cuotaDisminuida: '6.2858' });
  });

  test('184/2025: publicado en 2025 para enero de 2026', () => {
    const r = extraerEstimuloSemanal(html(S184));
    expect(r.errores).toEqual([]);
    expect(r.numeroAcuerdo).toBe('184/2025');
    expect([r.fechaInicio, r.fechaFin]).toEqual(['2026-01-01', '2026-01-09']);
  });

  test('62/2026 (jueves) trae los tres combustibles', () => {
    const r = extraerEstimuloSemanal(html(S62));
    expect(r.filas).toHaveLength(3);
    expect(fila(r, 'DIESEL')).toMatchObject({ porcentaje: '60.76', estimulo: '4.4741', cuotaDisminuida: '2.8893' });
  });

  test('los importes salen como texto, nunca como número', () => {
    const r = extraerEstimuloSemanal(html(S194));
    for (const f of r.filas) for (const k of ['porcentaje', 'estimulo', 'cuotaDisminuida', 'complementario']) {
      expect(typeof (f as any)[k]).toBe('string');
    }
  });

  test('un HTML sin tablas es ERROR, no un renglón en cero', () => {
    const r = extraerEstimuloSemanal('<p>ACUERDO 1/2026 ... periodo comprendido del 1 al 7 de enero de 2026</p>');
    expect(r.filas).toHaveLength(0);
    expect(r.errores.length).toBeGreaterThan(0);
  });

  test('un renglón con dos valores distintos no se adivina', () => {
    const h = html(S194).replace('$3.4698', '$3.4698 Diésel $9.9999');
    const r = extraerEstimuloSemanal(h);
    expect(fila(r, 'DIESEL')).toBeUndefined();
    expect(r.errores.join(' ')).toMatch(/valores distintos/);
  });

  test('periodos: mismo mes, cruce de mes y cruce de año', () => {
    expect(periodosDelTexto('periodo comprendido del 26 al 31 de diciembre de 2026')[0]).toMatchObject({ inicio: '2026-12-26', fin: '2026-12-31' });
    expect(periodosDelTexto('periodo comprendido del 27 de junio al 03 de julio de 2026')[0]).toMatchObject({ inicio: '2026-06-27', fin: '2026-07-03' });
    expect(periodosDelTexto('periodo comprendido del 31 de diciembre al 06 de enero de 2027')[0]).toMatchObject({ inicio: '2026-12-31', fin: '2027-01-06' });
    expect(periodosDelTexto('periodo comprendido del 30 al 31 de febrero de 2026')[0].fin).toBeNull();
  });
});

describe('extractor: cuotas IEPS anuales', () => {
  test('2027', () => {
    const r = extraerCuotasAnuales(html(C2027));
    expect(r.errores).toEqual([]);
    expect(r.anio).toBe(2027);
    expect(r.vigenteDesde).toBe('2027-01-01');
    expect(fila(r, 'DIESEL').cuota).toBe('7.6483');
    expect(fila(r, 'GASOLINA_MENOR_91').cuota).toBe('6.9593');
    expect(fila(r, 'GASOLINA_MAYOR_IGUAL_91').cuota).toBe('5.8768');
    expect(fila(r, 'NO_FOSILES').cuota).toBe('5.8768');
  });

  test('2026, con una palabra partida en el HTML («Gasoli na»)', () => {
    expect(plano(textoDeHtml(html(C2026)))).toContain('gasoli na mayor');
    const r = extraerCuotasAnuales(html(C2026));
    expect(r.errores).toEqual([]);
    expect(fila(r, 'GASOLINA_MAYOR_IGUAL_91').cuota).toBe('5.6579');
    expect(fila(r, 'DIESEL').cuota).toBe('7.3634');
  });

  test('no toma las cuotas en centavos del Art. 2o.-A (otro artículo)', () => {
    const r = extraerCuotasAnuales(html(C2027));
    expect(r.filas.map((f) => f.cuota)).not.toContain('50.9811');
  });
});

describe('clasificar', () => {
  test('el índice del 24/12/2026: semanal, dos de frontera y nada más', () => {
    const notas = leerIndiceDelDia(json('sidof-dia-24-12-2026.json'));
    const tipos = Object.fromEntries(notas.map((n) => [n.codNota, clasificar(n.titulo, n.codOrgaDos)]).filter(([, t]) => t));
    expect(tipos).toEqual({ 5808905: 'ESTIMULO_SEMANAL', 5808906: 'FRONTERA_NORTE', 5808907: 'FRONTERA_SUR' });
  });

  test('un día sin notas no da nada', () => {
    expect(leerIndiceDelDia(json('sidof-dia-27-12-2026.json'))).toEqual([]);
  });

  test('de otra dependencia no cuenta; lo parecido de Hacienda va a revisión', () => {
    const t = 'Acuerdo por el que se dan a conocer los porcentajes, los montos del estímulo fiscal y las cuotas disminuidas del impuesto especial sobre producción y servicios';
    expect(clasificar(t, 'SECRETARIA DE ECONOMIA')).toBeNull();
    expect(clasificar('Nota aclaratoria al acuerdo de cuotas disminuidas', 'SECRETARIA DE HACIENDA Y CREDITO PUBLICO')).toBe('OTRO');
    expect(clasificar('Código de Conducta', 'SECRETARIA DE HACIENDA Y CREDITO PUBLICO')).toBeNull();
    expect(clasificar(json(C2027).Nota.titulo, 'SECRETARIA DE HACIENDA Y CREDITO PUBLICO')).toBe('CUOTAS_IEPS_ANUAL');
  });
});

describe('validador', () => {
  const cuotas2026 = { DIESEL: '7.3634', GASOLINA_MENOR_91: '6.7001', GASOLINA_MAYOR_IGUAL_91: '5.6579' };

  test('los acuerdos reales cuadran contra la cuota anual 2026: sin avisos', () => {
    for (const [f, pub] of [[S194, '2026-12-24'], [S98, '2026-06-26'], [S62, '2026-04-30']] as const) {
      const r = validarSemanal(extraerEstimuloSemanal(html(f)), pub, cuotas2026);
      expect({ f, errores: r.errores, avisos: r.avisos }).toEqual({ f, errores: [], avisos: [] });
    }
  });

  test('un periodo de 9 días se avisa, no se bloquea', () => {
    const r = validarSemanal(extraerEstimuloSemanal(html(S184)), '2025-12-31', cuotas2026);
    expect(r.errores).toEqual([]);
    expect(r.avisos.join(' ')).toMatch(/dura 9 días/);
    expect(r.generales.join(' ')).toMatch(/dura 9 días/);
  });

  test('sin cuota anual aprobada se avisa que no se cotejó', () => {
    const r = validarSemanal(extraerEstimuloSemanal(html(S194)), '2026-12-24', {});
    expect(r.errores).toEqual([]);
    expect(r.avisos.filter((a) => a.includes('sin cuota IEPS anual'))).toHaveLength(3);
    // Cada renglón recibe sólo el suyo (no los de los otros combustibles).
    expect(r.generales).toEqual([]);
    expect(r.porCombustible.DIESEL).toEqual(['Diésel: sin cuota IEPS anual aprobada de 2026; no se cotejó.']);
    expect(r.porCombustible.GASOLINA_MENOR_91).toHaveLength(1);
  });

  test('una cifra que no cuadra se avisa (y no se corrige)', () => {
    const ext = extraerEstimuloSemanal(html(S194));
    fila(ext, 'DIESEL').cuotaDisminuida = '3.9936';
    const r = validarSemanal(ext, '2026-12-24', cuotas2026);
    expect(r.errores).toEqual([]);
    expect(r.porCombustible.DIESEL?.join(' ')).toMatch(/Diésel: cuota 7.3634/);
    expect(r.porCombustible.GASOLINA_MENOR_91).toBeUndefined();
    expect(fila(ext, 'DIESEL').cuotaDisminuida).toBe('3.9936');
  });

  test('porcentaje fuera de 0–100 y negativos son error', () => {
    const ext = extraerEstimuloSemanal(html(S194));
    fila(ext, 'DIESEL').porcentaje = '147.12';
    fila(ext, 'GASOLINA_MENOR_91').estimulo = '-0.1609';
    const r = validarSemanal(ext, '2026-12-24', cuotas2026);
    expect(r.errores.join(' ')).toMatch(/fuera de 0–100/);
    expect(r.errores.join(' ')).toMatch(/negativo/);
  });

  test('periodo que empieza el día de la publicación: aviso', () => {
    const r = validarSemanal(extraerEstimuloSemanal(html(S194)), '2026-12-26', cuotas2026);
    expect(r.avisos.join(' ')).toMatch(/entra en vigor al día siguiente/);
  });

  test('cuotas: publicadas fuera de diciembre del año anterior se avisa', () => {
    const ext = extraerCuotasAnuales(html(C2027));
    expect(validarCuotas(ext, '2026-12-22')).toEqual({ errores: [], avisos: [] });
    expect(validarCuotas(ext, '2027-01-03').avisos).toHaveLength(1);
  });
});

describe('cliente del SIDOF (sin red)', () => {
  test('una respuesta que no es OK es ErrorFuente, nunca un dato', () => {
    expect(() => leerIndiceDelDia({ messageCode: 500 })).toThrow(ErrorFuente);
    expect(() => leerIndiceDelDia({ messageCode: 200, NotasMatutinas: [] })).toThrow(/cambió la forma/);
    expect(() => leerNota({ messageCode: 200, Nota: { codNota: 1, cadenaContenido: 'x'.repeat(300) } }, 2)).toThrow(/devolvió la 1/);
    expect(() => leerNota({ messageCode: 200, Nota: { codNota: 2, cadenaContenido: '' } }, 2)).toThrow(/sin contenido/);
  });

  function httpFalso(respuestas: Record<string, { status: number; data: any }>) {
    const pedidas: Array<{ url: string; headers: any }> = [];
    const http: any = {
      get: async (url: string, cfg: any) => {
        pedidas.push({ url, headers: cfg.headers });
        const r = respuestas[new URL(url).pathname];
        if (!r) throw Object.assign(new Error('timeout'), { code: 'ECONNABORTED' });
        return r;
      },
    };
    return { http, pedidas };
  }
  const ROBOTS = { status: 200, data: 'User-agent: *\nDisallow: /nota_detalle.php?\n' };

  test('el cliente manda un Accept amplio (el SIDOF da 406 con application/json a secas)', async () => {
    const { http, pedidas } = httpFalso({ '/robots.txt': ROBOTS, '/dof/sidof/notas/24-12-2026': { status: 200, data: json('sidof-dia-24-12-2026.json') } });
    const notas = await crearClienteSidof({ http, pausaMs: 0 }).notasDelDia('2026-12-24');
    expect(notas.length).toBeGreaterThan(3);
    expect(pedidas[1].headers.Accept).toBe(ACCEPT);
    expect(ACCEPT).toContain('*/*');
    expect(pedidas[1].headers['User-Agent']).toMatch(/^GDM-NEXO/);
  });

  test('406, 500, HTML o caída de red: ErrorFuente', async () => {
    const casos: Array<[any, RegExp]> = [
      [{ status: 406, data: '' }, /HTTP 406/],
      [{ status: 500, data: '' }, /HTTP 500/],
      [{ status: 200, data: '<html>mantenimiento</html>' }, /no devolvió JSON/],
      [undefined, /no respondió/],
    ];
    for (const [resp, msg] of casos) {
      const { http } = httpFalso({ '/robots.txt': ROBOTS, ...(resp ? { '/dof/sidof/notas/24-12-2026': resp } : {}) });
      await expect(crearClienteSidof({ http, pausaMs: 0 }).notasDelDia('2026-12-24')).rejects.toThrow(msg);
    }
  });

  test('no abre nada fuera del SIDOF ni lo que prohíbe robots', async () => {
    const { http, pedidas } = httpFalso({ '/robots.txt': { status: 200, data: 'User-agent: *\nDisallow: /dof/sidof/notas/nota/\n' } });
    await expect(crearClienteSidof({ http, pausaMs: 0 }).nota(5808905)).rejects.toThrow(/robots/);
    expect(pedidas.map((p) => new URL(p.url).pathname)).toEqual(['/robots.txt']);
  });

  test('robots.txt: respeta Disallow de User-agent *', () => {
    const r = reglasRobots('User-agent: otro\nDisallow: /\n\nUser-agent: *\nDisallow: /nota_detalle.php?\nDisallow: /CopiasCert?\n');
    expect(r).toEqual(['/nota_detalle.php?', '/CopiasCert?']);
    expect(permitido('/nota_detalle.php?codigo=1', r)).toBe(false);
    expect(permitido('/dof/sidof/notas/24-12-2026', r)).toBe(true);
  });
});

describe('fechas y decimales', () => {
  test('fechaSidof y días inclusive', () => {
    expect(fechaSidof('24-12-2026')).toBe('2026-12-24');
    expect(fechaSidof('31-02-2026')).toBeNull();
    expect(diasInclusive('2026-12-26', '2026-12-31')).toBe(6);
  });

  test('aritmética exacta: 1,234.567 L × 3.4698 = 4,283.7005766 sin float', () => {
    const r = mul(aMicro('1234.567'), aMicro('3.4698'));
    expect(deMicro(r, 6)).toBe('4283.700577');
    expect(deMicro(r, 2)).toBe('4283.70');
    expect(deMicro(mul(aMicro('0.1'), aMicro('0.2')), 2)).toBe('0.02');
  });
});
