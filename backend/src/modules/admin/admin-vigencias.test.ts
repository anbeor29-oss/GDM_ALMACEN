/**
 * LA LISTA DE VIGENCIAS.
 *
 * Lo que vigila esta suite no es el SQL: es la aritmética de fechas, que es
 * donde está el daño. Un certificado que «vence en 0 días» y uno que «venció
 * hace 1» llevan a llamadas distintas, y el orden de la lista es lo único que
 * hace que la de arriba sea la que urge.
 */
jest.mock('../../config/database', () => ({ query: jest.fn() }));

import { query } from '../../config/database';
import { listarVigencias, diasHasta, resumen } from './admin-vigencias.service';

const q = query as unknown as jest.Mock;

/** 15/12/2026, la fecha desde la que se cuenta en todas las pruebas. */
const HOY = new Date(2026, 11, 15, 10, 30);

const emp = (
  nombre: string, efirma: string | null, sello: string | null, extra: any = {},
) => ({
  id: 'c-' + nombre, rfc: 'XXX010101XXX', business_name: nombre, is_active: true,
  efirma_hasta: efirma, csd_valid_to: sello, ...extra,
});

const conEmpresas = (filas: any[]) => {
  q.mockReset();
  q.mockImplementation(() => Promise.resolve({ rows: filas }));
};

/* ══════════════════════════════════════════════════════════════════════════
 * LOS DIAS
 * ════════════════════════════════════════════════════════════════════════ */
describe('los dias que faltan se cuentan por FECHA, no por horas', () => {
  it('el que vence HOY da 0, aunque ya sea media manana', () => {
    /* Contando milisegundos daria -0.44 dias y se redondearia a 0 por suerte;
     * a las 23:00 daria -0.95 y se iria a -1, diciendo «vencio ayer» de algo
     * que todavia vale. La vigencia del SAT es una fecha, no un instante. */
    expect(diasHasta('2026-12-15', HOY)).toBe(0);
    expect(diasHasta('2026-12-15', new Date(2026, 11, 15, 23, 59))).toBe(0);
    expect(diasHasta('2026-12-15', new Date(2026, 11, 15, 0, 1))).toBe(0);
  });

  it('manana es 1 y ayer es -1', () => {
    expect(diasHasta('2026-12-16', HOY)).toBe(1);
    expect(diasHasta('2026-12-14', HOY)).toBe(-1);
  });

  it('cruza el cambio de ano sin perder un dia', () => {
    expect(diasHasta('2027-01-15', HOY)).toBe(31);
  });

  it('una fecha con hora (timestamp del SAT) cuenta igual que sin ella', () => {
    expect(diasHasta('2027-03-01T23:59:59.000Z', HOY)).toBe(diasHasta('2027-03-01', HOY));
  });

  it('sin fecha devuelve null, no cero', () => {
    /* Cero significaria «vence hoy» y encabezaria la lista. Una empresa sin
     * certificado cargado es otro problema, no una urgencia de manana. */
    expect(diasHasta(null, HOY)).toBeNull();
    expect(diasHasta('', HOY)).toBeNull();
    expect(diasHasta('no es una fecha', HOY)).toBeNull();
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * EL ORDEN, QUE ES LO QUE HACE UTIL LA LISTA
 * ════════════════════════════════════════════════════════════════════════ */
describe('la lista se ordena por lo que caduca antes', () => {
  it('primero la mas urgente, da igual cual de los dos certificados sea', async () => {
    conEmpresas([
      emp('TRANQUILA', '2028-01-01', '2028-06-01'),
      emp('URGE EL SELLO', '2028-01-01', '2026-12-20'),       // 5 dias
      emp('URGE LA FIRMA', '2026-12-18', '2028-01-01'),       // 3 dias
      emp('YA VENCIO', '2026-12-10', '2028-01-01'),           // -5
    ]);
    const r = await listarVigencias({ hoy: HOY });

    expect(r.map((x) => x.nombre)).toEqual([
      'YA VENCIO', 'URGE LA FIRMA', 'URGE EL SELLO', 'TRANQUILA',
    ]);
  });

  /* Con DOS elementos esta prueba no servia: el comparador trata el nulo en
   * dos ramas —«a es null» y «b es null»— y, segun por que lado llame el sort,
   * una tapa a la otra. Con varias, y con las sin fecha repartidas por la
   * entrada, las dos ramas tienen que funcionar. (ERRORES #135.) */
  it('las que no tienen ninguna fecha van al final, no al principio', async () => {
    conEmpresas([
      emp('SIN NADA 1', null, null),
      emp('PRONTO', '2026-12-18', null),
      emp('SIN NADA 2', null, null),
      emp('TARDE', '2028-06-01', '2028-06-01'),
      emp('SIN NADA 3', null, null),
    ]);
    const r = await listarVigencias({ hoy: HOY });

    expect(r.map((x) => x.nombre)).toEqual([
      'PRONTO', 'TARDE', 'SIN NADA 1', 'SIN NADA 2', 'SIN NADA 3',
    ]);
    expect(r.slice(2).every((x) => x.diasMinimo === null)).toBe(true);
  });

  it('a igualdad de dias, por nombre: el orden no baila entre recargas', async () => {
    conEmpresas([
      emp('ZETA', '2026-12-20', null),
      emp('ALFA', '2026-12-20', null),
    ]);
    const r = await listarVigencias({ hoy: HOY });

    expect(r.map((x) => x.nombre)).toEqual(['ALFA', 'ZETA']);
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * QUE URGE Y EN QUE ESTADO ESTA
 * ════════════════════════════════════════════════════════════════════════ */
describe('cual de los dos certificados urge', () => {
  it('dice si es la e.firma, el sello, o los dos', async () => {
    conEmpresas([
      emp('FIRMA', '2026-12-18', '2027-12-18'),
      emp('SELLO', '2027-12-18', '2026-12-18'),
      emp('AMBOS', '2026-12-18', '2026-12-18'),
    ]);
    const r = await listarVigencias({ hoy: HOY });
    const por = Object.fromEntries(r.map((x) => [x.nombre, x.queUrge]));

    expect(por.FIRMA).toBe('e.firma');
    expect(por.SELLO).toBe('sello');
    expect(por.AMBOS).toBe('ambos');
  });

  it('con un solo certificado cargado, el minimo es ese y no null', async () => {
    /* Si el nulo contara, una empresa con la e.firma venciendo en 2 dias y sin
     * CSD se ordenaria como si no urgiera. */
    conEmpresas([emp('SOLO FIRMA', '2026-12-17', null)]);
    const r = await listarVigencias({ hoy: HOY });

    expect(r[0].diasMinimo).toBe(2);
    expect(r[0].queUrge).toBe('e.firma');
    expect(r[0].selloEstado).toBe('SIN_CARGAR');
  });
});

describe('los estados usan los mismos cortes que los avisos de cada empresa', () => {
  it('vencida / critica (<=5) / proxima (<=30) / vigente', async () => {
    conEmpresas([
      emp('A', '2026-12-14', null),   // -1  vencida
      emp('B', '2026-12-15', null),   //  0  critica
      emp('C', '2026-12-20', null),   //  5  critica (el corte entra)
      emp('D', '2026-12-21', null),   //  6  proxima
      emp('E', '2027-01-14', null),   // 30  proxima (el corte entra)
      emp('F', '2027-01-15', null),   // 31  vigente
    ]);
    const r = await listarVigencias({ hoy: HOY });
    const por = Object.fromEntries(r.map((x) => [x.nombre, x.efirmaEstado]));

    expect(por.A).toBe('VENCIDA');
    expect(por.B).toBe('CRITICA');
    expect(por.C).toBe('CRITICA');
    expect(por.D).toBe('PROXIMA');
    expect(por.E).toBe('PROXIMA');
    expect(por.F).toBe('VIGENTE');
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * LA CONSULTA
 * ════════════════════════════════════════════════════════════════════════ */
describe('de donde sale cada fecha', () => {
  it('de la e.firma se toma la que MAS TARDE vence, y no la borrada', async () => {
    /* Si alguien sube la nueva antes de que caduque la vieja, lo que vale es
     * la nueva: mostrar la vieja haria saltar una alarma falsa. Eso lo
     * resuelve el SQL, asi que lo que se comprueba es el SQL. */
    conEmpresas([emp('X', '2028-01-01', null)]);
    await listarVigencias({ hoy: HOY });

    const sql = String(q.mock.calls[0][0]);
    expect(sql).toMatch(/max\(s\.vigencia_hasta\)/);
    expect(sql).toMatch(/estado <> 'BORRADA'/);
  });

  it('el sello sale de companies.csd_valid_to', async () => {
    conEmpresas([emp('X', null, '2028-01-01')]);
    const r = await listarVigencias({ hoy: HOY });

    expect(String(q.mock.calls[0][0])).toMatch(/c\.csd_valid_to/);
    expect(r[0].selloHasta).toBe('2028-01-01');
  });

  it('la fecha sale en ISO, sin que la zona horaria le reste un dia', async () => {
    /* Clasico: una fecha a medianoche pasada por toISOString() en una zona al
     * oeste se convierte en el dia anterior. La pantalla la pinta DD/MM/AAAA
     * desde esta cadena, asi que si aqui se pierde un dia, ahi se ve. */
    conEmpresas([emp('X', new Date(Date.UTC(2027, 2, 1)) as any, null)]);
    const r = await listarVigencias({ hoy: HOY });

    expect(r[0].efirmaHasta).toBe('2027-03-01');
  });

  it('con soloActivas, el filtro va en el SQL y no despues', async () => {
    conEmpresas([]);
    await listarVigencias({ soloActivas: true, hoy: HOY });

    expect(String(q.mock.calls[0][0])).toMatch(/WHERE c\.is_active/);
  });
});

describe('el resumen de arriba', () => {
  it('cuenta empresas, no certificados', async () => {
    conEmpresas([
      emp('DOS VENCIDOS', '2026-12-01', '2026-12-02'),
      emp('UNA CRITICA', '2026-12-17', '2028-01-01'),
      emp('TRANQUILA', '2028-01-01', '2028-01-01'),
    ]);
    const r = resumen(await listarVigencias({ hoy: HOY }));

    expect(r.total).toBe(3);
    expect(r.vencidas).toBe(1);        // una EMPRESA, aunque tenga los dos vencidos
    expect(r.criticas).toBe(1);
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * DE DÓNDE SALE LA VIGENCIA DEL SELLO
 *
 * El bloqueo de cada empresa PARSEA el .cer. Si esta lista leyera sólo la
 * columna, las dos pantallas podrían decir cosas distintas del mismo
 * certificado — y la columna es la que puede quedarse atrás.
 * ════════════════════════════════════════════════════════════════════════ */
describe('el sello sale del certificado, no de la columna', () => {
  it('se pide el .cer en la consulta, no solo la columna', async () => {
    /* La regla depende de que la consulta PIDA la columna del certificado:
     * sin ella no hay nada que parsear y se caería siempre al respaldo,
     * en silencio. (ERRORES #134.) */
    conEmpresas([]);
    await listarVigencias({ hoy: HOY });

    const sql = String(q.mock.calls[0][0]);
    expect(sql).toMatch(/c\.csd_cer_data/);
  });

  it('lo que dice el certificado MANDA sobre la columna', async () => {
    /* Un .cer de verdad, generado al vuelo, con vigencia conocida. */
    const { cer, hasta } = certDePrueba(40);
    conEmpresas([emp('X', null, '2030-01-01', { csd_cer_data: cer })]);
    const r = await listarVigencias({ hoy: HOY });

    expect(r[0].selloHasta).toBe(hasta);         // el del certificado
    expect(r[0].selloHasta).not.toBe('2030-01-01');
  });

  /* UN CERTIFICADO QUE VENCE A LAS 00:30 UTC.
   *
   * Leido en UTC es el 01/03/2027; leido en la zona de Mexico (UTC-6) seria el
   * 28/02/2027. Un dia de diferencia, y en el lado que importa: un certificado
   * que parece vencer un dia antes dispara el bloqueo un dia antes.
   *
   * Hace falta un .cer con esta hora concreta porque uno generado al vuelo
   * vence a la hora en que se genero, y a media manana las dos lecturas
   * coinciden — una prueba que nunca falla aunque el codigo este mal. */
  it('la vigencia del .cer se lee en UTC: una hora temprana no resta un dia', async () => {
    const CERT_0030_UTC =
  'MIIC2DCCAcCgAwIBAgIUY099/3Vr+z90Iyy7nZ93Gkz2WkkwDQYJKoZIhvcNAQELBQAwDDEKMAgG' +
  'A1UEAwwBdDAeFw0yNjAxMDEwMDAwMDBaFw0yNzAzMDEwMDMwMDBaMAwxCjAIBgNVBAMMAXQwggEi' +
  'MA0GCSqGSIb3DQEBAQUAA4IBDwAwggEKAoIBAQDWzhTvmoRNQaFQ5KoNmmqoGKcQgtAQSpulwpNL' +
  'f9vt1wW591U3lw4y0s77GnQxloLBePQ2FlHboPxa6/EX2m0f7y6BmOebsgK+cLiscqxVNJPR24oD' +
  'H7pbTYxR+I9qfwE2kWaUQYMo3/3FA5rLPMSuNLEDKZdDQIx+8hcttnwl++QNLU3olqdRJcDo3+/4' +
  'idOFpHRAECr6xO/IColvUoC1NUlClU10onaFPbOTk9c+fd7wK6e0qoPGLqKid6lzkNzJ9X0ToXcw' +
  '4JNq6FS0bPvqM/2zC1axA6fhNSFfrzYVyMlsRS9Lrjk5kmABnKr5XE+q2aPfasJLmYJMvDN1SITv' +
  'AgMBAAGjMjAwMB0GA1UdDgQWBBQmPp/BG2nrgKrlLAtsUx92wl6TxjAPBgNVHRMBAf8EBTADAQH/' +
  'MA0GCSqGSIb3DQEBCwUAA4IBAQB6x3ZrWnjCKYzzxVBrG2jD8KNNq5sSSyjyGk5dOcctaLZQ+/HG' +
  'bscQ7b/ekF8MM03V4TjYovftyvoOqyf7+BpNgJkvk+NONwFR6M54IjeeTp3XRAKndKShFopjirSx' +
  'Ij4hdrq+Eu7jIBlSTKkPkR8Gs99qJ7x9K9yDh0jveZKJEPeomOeuk4QY6bHpSYWOPrllzU+6BlWD' +
  '+BZIBxgcqoNdOsvjtjCBFyc+yewY4JosBpqtmSwodIxBsHCf7amujEvc/Vg+GT7I14chdqf3d3Cs' +
  'jXvztGVkZGa2GJNwxKxftqSCxOJl+y11E5qOPVFa8ccEPogXYh3rztHQascfG2Lq';
    conEmpresas([emp('X', null, null, { csd_cer_data: CERT_0030_UTC })]);
    const r = await listarVigencias({ hoy: HOY });

    expect(r[0].selloHasta).toBe('2027-03-01');
    expect(r[0].selloHasta).not.toBe('2027-02-28');
  });

  it('sin .cer se cae a la columna: mejor una fecha de respaldo que ninguna', async () => {
    conEmpresas([emp('X', null, '2027-03-01', { csd_cer_data: null })]);
    const r = await listarVigencias({ hoy: HOY });

    expect(r[0].selloHasta).toBe('2027-03-01');
  });

  it('un .cer ilegible no rompe la lista, se cae a la columna', async () => {
    conEmpresas([emp('X', null, '2027-03-01', { csd_cer_data: 'esto no es un certificado' })]);
    const r = await listarVigencias({ hoy: HOY });

    expect(r[0].selloHasta).toBe('2027-03-01');
  });

  it('sin .cer y sin columna queda «sin cargar», no una fecha inventada', async () => {
    conEmpresas([emp('X', '2027-01-01', null, { csd_cer_data: null })]);
    const r = await listarVigencias({ hoy: HOY });

    expect(r[0].selloHasta).toBeNull();
    expect(r[0].selloEstado).toBe('SIN_CARGAR');
  });
});

/** Un certificado autofirmado de verdad, que vence dentro de `dias`. */
function certDePrueba(dias: number): { cer: string; hasta: string } {
  const { execFileSync } = require('child_process');
  const os = require('os'), fs = require('fs'), path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cer-'));
  const pem = path.join(dir, 'c.pem'), key = path.join(dir, 'k.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-keyout', key, '-out', pem, '-days', String(dias), '-subj', '/CN=prueba'],
    { stdio: 'ignore' });
  const cer = fs.readFileSync(pem, 'utf8')
    .replace(/-----[A-Z ]+-----/g, '').replace(/\s/g, '');
  const crypto = require('crypto');
  const d = new Date(new crypto.X509Certificate(Buffer.from(cer, 'base64')).validTo);
  const p = (n: number) => String(n).padStart(2, '0');
  const hasta = `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
  fs.rmSync(dir, { recursive: true, force: true });
  return { cer, hasta };
}
