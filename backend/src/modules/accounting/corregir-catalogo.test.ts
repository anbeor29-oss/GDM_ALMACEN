/**
 * Las correcciones del normalizador.
 *
 * Lo que de verdad hay que probar no es el UPDATE —eso es una línea— sino las
 * negativas, que son las que impiden que esto estropee un catálogo:
 *
 *   1. que se escriba una máscara deducida con poca certeza,
 *   2. que se reescriba un código cuya lectura no es única (inventar la
 *      clasificación contable de una cuenta),
 *   3. que dos cuentas acaben con el mismo código y una se pierda,
 *   4. que se renumere el catálogo y se dejen las referencias por texto
 *      apuntando a la nada.
 *
 * Las cuatro fallan EN SILENCIO si nadie las mira: el sistema sigue arrancando.
 */
import * as corr from './corregir-catalogo.service';

jest.mock('../../config/database', () => ({
  query: jest.fn(),
  transaction: jest.fn(),
}));
const db = require('../../config/database');

interface Cta { id: string; codigo: string; nombre: string }

/**
 * Un catálogo limpio de 30 cuentas en «###.##». Hace falta que sea grande: con
 * cuatro cuentas, una sola anómala tumbaría la certeza por debajo del umbral y
 * la prueba mediría otra cosa de la que cree.
 */
function catalogoLimpio(): Cta[] {
  const c: Cta[] = [];
  for (const r of ['101', '102', '103', '104', '105', '201', '202', '301', '401', '501']) {
    c.push({ id: `m${r}`, codigo: r, nombre: `Mayor ${r}` });
  }
  for (const r of ['105', '201', '401', '601']) {
    for (let i = 1; i <= 5; i++) {
      c.push({ id: `${r}-${i}`, codigo: `${r}.0${i}`, nombre: `Subcuenta ${r}.0${i}` });
    }
  }
  return c;
}

/**
 * Un catálogo que MEZCLA dos estructuras: diez cuentas «##.##» y diez «###.###».
 * La deducción saca «##.##» con 50% de certeza, muy por debajo del umbral.
 *
 * LAS CUENTAS SON CORTAS A PROPÓSITO, y vale la pena decir por qué: la primera
 * versión de esta prueba usaba códigos largos y la empresa traía la máscara
 * genérica. Así, la negativa llegaba por la OTRA guardia —la que impide que la
 * propuesta deje fuera a más cuentas que la configurada— y quitar la guardia de
 * la certeza no tumbaba la prueba. Medía lo que no creía. Con la empresa en
 * «#.#» no cabe nada hoy, así que esa segunda guardia no se activa y la única
 * razón posible de la negativa es la certeza.
 */
function catalogoMezclado(): Cta[] {
  const c: Cta[] = [];
  for (let i = 0; i < 10; i++) c.push({ id: `a${i}`, codigo: `1${i}.2${i}`, nombre: 'Corta' });
  for (let i = 0; i < 10; i++) c.push({ id: `b${i}`, codigo: `10${i}.20${i}`, nombre: 'Larga' });
  return c;
}

/** Responde según LO QUE PIDE el SQL, no según el orden: así añadir una
 *  consulta al servicio no descoloca en silencio todas las respuestas. */
function conBase(opts: {
  cuentas: Cta[]; mascara?: string | null; ocupados?: Array<{ codigo: string; nombre: string }>;
  referencias?: number;
}) {
  db.query.mockReset();
  db.query.mockImplementation((sql: string) => {
    if (sql.includes('FROM companies')) {
      return Promise.resolve({ rows: [{
        id: 'c1', rfc: 'AAA010101AAA', business_name: 'Prueba',
        mascara_cuenta: opts.mascara === undefined ? '#-##-##-###' : opts.mascara,
      }] });
    }
    if (sql.includes('FROM accounting_accounts') && sql.includes('codigo = ANY')) {
      return Promise.resolve({ rows: opts.ocupados || [] });
    }
    if (sql.includes('FROM accounting_accounts')) {
      return Promise.resolve({ rows: opts.cuentas });
    }
    if (sql.includes('count(*)')) {
      return Promise.resolve({ rows: [{ n: opts.referencias ?? 0 }] });
    }
    return Promise.resolve({ rows: [] });
  });
}

/** Captura TODO lo que se escribe dentro de la transacción. */
function capturarEscrituras() {
  const escrituras: Array<{ sql: string; params: any[] }> = [];
  db.transaction.mockReset();
  db.transaction.mockImplementation((fn: any) => fn({
    query: (sql: string, params: any[] = []) => {
      escrituras.push({ sql, params });
      return Promise.resolve({ rowCount: 1, rows: [] });
    },
  }));
  return escrituras;
}

/* ═══════════════════ 1. La máscara ═══════════════════ */

/**
 * Aplicar COMO LO HACE LA PANTALLA: simular, quedarse con la huella de ese plan
 * y mandarla al ejecutar. Sin la huella el servicio se niega, asi que llamar a
 * `ejecutar*` a pelo probaria la guardia de la huella en vez de lo que cada
 * prueba dice estar probando.
 */
const aplicarMascara = async (opts: any = {}) => {
  const plan = await corr.simularMascara('c1');
  return corr.ejecutarMascara('c1', { ...opts, huella: plan.huella });
};
const aplicarCodigos = async (opts: any = {}) => {
  const plan = await corr.simularCodigos('c1');
  return corr.ejecutarCodigos('c1', { ...opts, huella: plan.huella });
};

describe('adoptar la máscara del catálogo', () => {
  it('propone la que de verdad usa el catálogo, no la configurada', async () => {
    conBase({ cuentas: catalogoLimpio() });
    const p = await corr.simularMascara('c1');
    expect(p.actual).toBe('#-##-##-###');
    expect(p.propuesta).toBe('###.##');
    expect(p.confiable).toBe(true);
    expect(p.ejecutable).toBe(true);
  });

  it('NO cambia nada si la configurada ya es la del catálogo', async () => {
    conBase({ cuentas: catalogoLimpio(), mascara: '###.##' });
    const p = await corr.simularMascara('c1');
    expect(p.ejecutable).toBe(false);
    await expect(aplicarMascara()).rejects.toThrow();
  });

  it('SE NIEGA cuando la deducción no llega al umbral de certeza', async () => {
    /* La regla de la incertidumbre. Escribir una máscara deducida de un catálogo
     * que mezcla dos estructuras es peor que no tener máscara: a partir de ahí
     * las cuentas nuevas nacen con la estructura equivocada Y con sello oficial. */
    conBase({ cuentas: catalogoMezclado(), mascara: '#.#' });
    const p = await corr.simularMascara('c1');
    expect(p.confiable).toBe(false);
    /* La certeza tiene que ser la ÚNICA razón: si la otra guardia también
     * saltara, quitar ésta no rompería nada y la prueba no valdría. */
    expect(p.noCabenDespues).toBeLessThanOrEqual(p.noCabenAhora);
    expect(p.ejecutable).toBe(false);
    await expect(aplicarMascara()).rejects.toThrow();
  });

  it('SE NIEGA si la propuesta dejara fuera a MÁS cuentas que la configurada', async () => {
    /* Una corrección que empeora no es una corrección. Con «###.##» (5 dígitos)
     * una cuenta de 7 dígitos se queda sin número automático para sus hijas,
     * cosa que no pasaba con «#-##-##-###» (8). */
    conBase({ cuentas: [...catalogoLimpio(), { id: 'x', codigo: '1234567', nombre: 'Larga' }] });
    const p = await corr.simularMascara('c1');
    expect(p.confiable).toBe(true);                 // la deducción es buena…
    expect(p.noCabenAhora).toBe(0);
    expect(p.noCabenDespues).toBe(1);
    expect(p.ejecutable).toBe(false);               // …y aun así no se ejecuta
  });

  it('NO toca ninguna cuenta: sólo el campo de la empresa', async () => {
    conBase({ cuentas: catalogoLimpio() });
    const esc = capturarEscrituras();
    await aplicarMascara({ userId: 'u1', email: 'a@b.c' });

    const updates = esc.filter((e) => /UPDATE/i.test(e.sql));
    expect(updates).toHaveLength(1);
    expect(updates[0].sql).toMatch(/UPDATE companies/);
    expect(esc.some((e) => /accounting_accounts/i.test(e.sql))).toBe(false);
  });

  it('deja rastro de la máscara anterior, sin cuenta', async () => {
    conBase({ cuentas: catalogoLimpio() });
    const esc = capturarEscrituras();
    await aplicarMascara();

    const rastro = esc.find((e) => /accounting_renumeraciones/.test(e.sql));
    expect(rastro).toBeDefined();
    expect(rastro!.sql).toMatch(/'MASCARA'/);
    expect(rastro!.params).toContain('#-##-##-###');  // de dónde venía
    expect(rastro!.params).toContain('###.##');       // a dónde fue
  });
});

/* ═══════════════════ 2. Los códigos ═══════════════════ */

describe('corregir los códigos irregulares', () => {
  it('corrige los dígitos pegados cuando la lectura es única', async () => {
    conBase({ cuentas: [...catalogoLimpio(), { id: 'p', codigo: '20104', nombre: 'Pegada' }] });
    const p = await corr.simularCodigos('c1');
    expect(p.cambios.map((c) => `${c.de}->${c.a}`)).toEqual(['20104->201.04']);
    expect(p.ejecutable).toBe(true);
  });

  it('NO TOCA una cuenta cuyo código admite más de una lectura', async () => {
    /* LA REGLA DE ORO. «1234567» contra «###.##» puede partirse de varias
     * formas; elegir una sería inventar la clasificación contable de la cuenta. */
    conBase({ cuentas: [...catalogoLimpio(), { id: 'x', codigo: '1234567', nombre: 'Ambigua' }] });
    const p = await corr.simularCodigos('c1');
    expect(p.cambios).toHaveLength(0);
    expect(p.aMano.map((h) => h.codigo)).toContain('1234567');
    expect(p.ejecutable).toBe(false);
  });

  it('SE NIEGA en bloque si dos cuentas caerían en el mismo código', async () => {
    /* Fundirlas perdería una. Y no basta con saltarse esas dos: aplicar la mitad
     * del lote deja el catálogo a medio camino, que es peor que no tocarlo. */
    conBase({ cuentas: [
      ...catalogoLimpio(),
      { id: 'p1', codigo: '20104', nombre: 'Pegada' },
      { id: 'p2', codigo: '201-04', nombre: 'Con guion' },
    ] });
    const p = await corr.simularCodigos('c1');
    expect(p.choques.length).toBeGreaterThan(0);
    expect(p.ejecutable).toBe(false);
    await expect(aplicarCodigos()).rejects.toThrow(/ocupados/i);
  });

  it('SE NIEGA si el destino ya lo usa una cuenta que no cambia', async () => {
    conBase({
      cuentas: [...catalogoLimpio(), { id: 'p', codigo: '20104', nombre: 'Pegada' }],
      ocupados: [{ codigo: '201.04', nombre: 'Una que ya estaba' }],
    });
    const p = await corr.simularCodigos('c1');
    expect(p.choques[0].ocupadoPor).toBe('Una que ya estaba');
    expect(p.ejecutable).toBe(false);
  });

  it('SE NIEGA a reescribir códigos si la deducción no es confiable', async () => {
    /* Medir contra una estructura dudosa produce cientos de falsos hallazgos.
     * Diagnosticar con ellos sólo llena la pantalla; ESCRIBIRLOS destroza el
     * catálogo, que es la peor versión del mismo problema.
     *
     * LA CUENTA PEGADA ES LO QUE HACE QUE ESTO MIDA ALGO. Sin ella, el catálogo
     * mezclado sólo produce hallazgos sin propuesta, que de todas formas no se
     * tocan: quitar la guardia de la certeza no cambiaría el resultado y la
     * prueba pasaría por la razón equivocada. «3344» sí vestiría limpiamente
     * bajo la máscara dudosa «##.##» —daría «33.44»—, así que es exactamente el
     * código que el motor reescribiría si nadie lo frenara. */
    conBase({ cuentas: [...catalogoMezclado(), { id: 'p', codigo: '3344', nombre: 'Pegada' }] });
    const p = await corr.simularCodigos('c1');
    expect(p.cambios).toHaveLength(0);
    expect(p.ejecutable).toBe(false);
    await expect(aplicarCodigos()).rejects.toThrow();
  });

  it('REESCRIBE las referencias por texto en la misma transacción', async () => {
    /* Si no, la asignación de cuentas sigue diciendo «20104», el motor de
     * pólizas contesta «la cuenta no existe» y nadie lo relaciona con esto. */
    conBase({
      cuentas: [...catalogoLimpio(), { id: 'p', codigo: '20104', nombre: 'Pegada' }],
      referencias: 2,
    });
    const esc = capturarEscrituras();
    const r = await aplicarCodigos();

    const refs = esc.filter((e) => /SET\s+\w+\s*=\s*m\.nuevo/.test(e.sql));
    expect(refs.length).toBeGreaterThan(0);
    expect(r.referencias).toBeGreaterThan(0);
  });

  it('empareja cada referencia con SU código nuevo, no con un replace a ciegas', async () => {
    conBase({
      cuentas: [...catalogoLimpio(), { id: 'p', codigo: '20104', nombre: 'Pegada' }],
      referencias: 1,
    });
    const esc = capturarEscrituras();
    await aplicarCodigos();

    const ref = esc.find((e) => /SET\s+\w+\s*=\s*m\.nuevo/.test(e.sql));
    expect(ref).toBeDefined();
    expect(ref!.sql).toMatch(/=\s*m\.viejo/);        // se empareja por valor exacto
    expect(ref!.params[1]).toEqual(['20104']);
    expect(ref!.params[2]).toEqual(['201.04']);
  });

  it('NUNCA escribe sobre codigo_agrupador', async () => {
    /* Es el código del SAT y su formato lo fija el Anexo 24. Tocarlo rompería la
     * contabilidad electrónica, que es lo contrario de lo que esto busca. */
    conBase({ cuentas: [...catalogoLimpio(), { id: 'p', codigo: '20104', nombre: 'Pegada' }] });
    const esc = capturarEscrituras();
    await aplicarCodigos();
    expect(esc.some((e) => /codigo_agrupador/.test(e.sql))).toBe(false);
  });

  it('NUNCA toca las equivalencias con catálogos externos', async () => {
    conBase({ cuentas: [...catalogoLimpio(), { id: 'p', codigo: '20104', nombre: 'Pegada' }] });
    const esc = capturarEscrituras();
    await aplicarCodigos();
    expect(esc.some((e) => /accounting_account_equivalences/.test(e.sql))).toBe(false);
  });

  it('deja rastro del código anterior de cada cuenta', async () => {
    conBase({ cuentas: [...catalogoLimpio(), { id: 'p', codigo: '20104', nombre: 'Pegada' }] });
    const esc = capturarEscrituras();
    await aplicarCodigos();

    const rastro = esc.find((e) => /accounting_renumeraciones/.test(e.sql));
    expect(rastro).toBeDefined();
    expect(rastro!.sql).toMatch(/'CODIGO'/);
    expect(rastro!.params[2]).toEqual(['20104']);
  });
});

/**
 * LA SIMULACION QUE SE REVISO, Y NO OTRA (especificacion del piloto).
 *
 * «Verificar que el estado de los datos siga siendo el mismo que se simulo» y
 * «si cambio el catalogo, invalidar la simulacion y exigir una nueva».
 */
describe('la huella guarda la puerta', () => {
  it('sin huella NO aplica, aunque el plan sea perfecto', async () => {
    conBase({ cuentas: catalogoLimpio(), mascara: null });
    capturarEscrituras();
    /* Llamada a pelo, como la haria un script o una version vieja de la
     * pantalla: el plan es ejecutable y aun asi se niega. */
    await expect(corr.ejecutarMascara('c1')).rejects.toThrow(/simular antes/i);
  });

  it('con una huella que NO es la del estado de ahora, se niega', async () => {
    conBase({ cuentas: catalogoLimpio(), mascara: null });
    capturarEscrituras();
    await expect(corr.ejecutarMascara('c1', { huella: 'cafecafecafecafe' }))
      .rejects.toThrow(/cambi/i);
  });

  it('si el catalogo CRECIO entre simular y aplicar, se niega', async () => {
    /* El caso real: alguien da de alta una cuenta mientras se revisa el plan. */
    conBase({ cuentas: catalogoLimpio(), mascara: null });
    const plan = await corr.simularMascara('c1');

    const masGrande = catalogoLimpio();
    masGrande.push({ id: 'nueva', codigo: '999.99', nombre: 'Alta de mientras' });
    conBase({ cuentas: masGrande, mascara: null });
    capturarEscrituras();

    await expect(corr.ejecutarMascara('c1', { huella: plan.huella })).rejects.toThrow(/cambi/i);
  });

  it('lo mismo en los codigos', async () => {
    conBase({ cuentas: catalogoMezclado(), mascara: '#.#' });
    capturarEscrituras();
    await expect(corr.ejecutarCodigos('c1', { huella: 'noesla' })).rejects.toThrow();
  });

  it('cuando NO cambio nada, aplica', async () => {
    /* La contraparte: la guardia no puede ser tan estricta que no deje pasar el
     * caso bueno, que es el 99% de las veces. */
    conBase({ cuentas: catalogoLimpio(), mascara: null });
    capturarEscrituras();
    const r = await aplicarMascara();
    expect(r.despues).toBeTruthy();
  });
});
