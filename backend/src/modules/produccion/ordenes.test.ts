/**
 * Pruebas de las reglas de las ordenes de produccion.
 *
 * Esta es la primera fase que mueve existencias de verdad, asi que las reglas
 * que se prueban aqui son las que mas caro salen si fallan:
 *
 *   · que una transicion de estado ilegal no pase
 *   · que lo disponible reste TODO lo apartado, incluida la tienda
 *   · que una orden no pueda sacar lo que aparto otra
 *   · que la clave de idempotencia se exija
 *   · que el cruce a applyMovement no pierda exactitud en silencio
 */

import {
  revisarTransicion, exigirTransicion, calcularDisponible, topeDeConsumo,
  normalizarClaveEvento, mismaCaptura, folioSiguiente, PATRON_FOLIO,
  avanceDeInsumo, sumarMovimientos, importeDe, costoDeDevolucion,
  aCantidadDeInventario, tieneReserva, sePuedeEditar, admiteConsumo, admiteDevolucion,
  ESTADOS, QUE_SIGNIFICA, EstadoOrden,
} from './ordenes';

// ===========================================================================
describe('LA MAQUINA DE ESTADOS', () => {
  it('el camino normal de una orden es legal de punta a punta', () => {
    const camino: EstadoOrden[] = [
      'BORRADOR', 'AUTORIZADA', 'LIBERADA', 'EN_PROCESO', 'TERMINADA', 'CERRADA',
    ];
    for (let i = 0; i < camino.length - 1; i++) {
      const t = revisarTransicion(camino[i], camino[i + 1]);
      expect(t.legal).toBe(true);
    }
  });

  it('NO SE PUEDE SALTAR LA AUTORIZACION', () => {
    const t = revisarTransicion('BORRADOR', 'LIBERADA');
    expect(t.legal).toBe(false);
    expect(t.motivo).toMatch(/AUTORIZADA/);
  });

  it('NO SE PUEDE CONSUMIR SIN LIBERAR', () => {
    expect(revisarTransicion('AUTORIZADA', 'EN_PROCESO').legal).toBe(false);
  });

  it('UNA ORDEN CERRADA YA NO SE MUEVE', () => {
    for (const a of ESTADOS) {
      if (a === 'CERRADA') continue;
      const t = revisarTransicion('CERRADA', a);
      expect(t.legal).toBe(false);
    }
  });

  it('y el motivo explica por que, no solo que no', () => {
    const t = revisarTransicion('CERRADA', 'EN_PROCESO');
    expect(t.motivo).toMatch(/Costeada: su costo quedó fijo/i);
  });

  it('UNA CANCELADA TAMPOCO REVIVE', () => {
    for (const a of ESTADOS) {
      if (a === 'CANCELADA') continue;
      expect(revisarTransicion('CANCELADA', a).legal).toBe(false);
    }
  });

  it('se puede cancelar desde cualquier estado anterior a CERRADA', () => {
    const cancelables: EstadoOrden[] = ['BORRADOR', 'AUTORIZADA', 'LIBERADA', 'EN_PROCESO'];
    for (const de of cancelables) {
      expect(revisarTransicion(de, 'CANCELADA').legal).toBe(true);
    }
  });

  it('pero no desde TERMINADA: ahi ya hay produccion que reportar', () => {
    /* Cancelar una orden que ya dio producto seria borrar el hecho de que se
     * fabrico. Lo que procede es cerrarla, y si hizo falta, reversarla. */
    expect(revisarTransicion('TERMINADA', 'CANCELADA').legal).toBe(false);
  });

  it('una orden no transiciona a si misma', () => {
    for (const e of ESTADOS) {
      const t = revisarTransicion(e, e);
      expect(t.legal).toBe(false);
      expect(t.motivo).toMatch(/ya está/i);
    }
  });

  it('un estado inventado no pasa, ni de origen ni de destino', () => {
    expect(revisarTransicion('VOLANDO' as any, 'LIBERADA').legal).toBe(false);
    expect(revisarTransicion('BORRADOR', 'VOLANDO' as any).legal).toBe(false);
  });

  it('se puede devolver a BORRADOR desde AUTORIZADA, avisando del costo', () => {
    const t = revisarTransicion('AUTORIZADA', 'BORRADOR');
    expect(t.legal).toBe(true);
    expect(t.efectos.join(' ')).toMatch(/pierde la autorización/i);
  });

  it('se puede reabrir una TERMINADA a EN_PROCESO, pero no una CERRADA', () => {
    expect(revisarTransicion('TERMINADA', 'EN_PROCESO').legal).toBe(true);
    expect(revisarTransicion('CERRADA', 'EN_PROCESO').legal).toBe(false);
  });

  describe('LOS EFECTOS QUE ARRASTRA', () => {
    it('liberar congela la receta y aparta material', () => {
      const t = revisarTransicion('LIBERADA' === 'LIBERADA' ? 'AUTORIZADA' : 'AUTORIZADA', 'LIBERADA');
      expect(t.efectos.join(' ')).toMatch(/congela/i);
      expect(t.efectos.join(' ')).toMatch(/aparta/i);
    });

    it('cancelar una LIBERADA suelta el material', () => {
      const t = revisarTransicion('LIBERADA', 'CANCELADA');
      expect(t.efectos.join(' ')).toMatch(/suelta/i);
    });

    it('cancelar un BORRADOR no suelta nada, porque no aparto nada', () => {
      const t = revisarTransicion('BORRADOR', 'CANCELADA');
      expect(t.efectos.join(' ')).not.toMatch(/suelta/i);
    });
  });

  describe('exigirTransicion revienta en vez de devolver', () => {
    it('deja pasar la legal', () => {
      expect(() => exigirTransicion('BORRADOR', 'AUTORIZADA')).not.toThrow();
    });

    it('y frena la ilegal con el mismo motivo', () => {
      expect(() => exigirTransicion('BORRADOR', 'LIBERADA')).toThrow(/AUTORIZADA/);
    });
  });

  describe('LOS PREDICADOS NO SE CONTRADICEN CON LA MAQUINA', () => {
    it('solo LIBERADA y EN_PROCESO tienen material apartado', () => {
      for (const e of ESTADOS) {
        expect(tieneReserva(e)).toBe(e === 'LIBERADA' || e === 'EN_PROCESO');
      }
    });

    it('solo se edita lo que no ha apartado nada', () => {
      for (const e of ESTADOS) {
        if (sePuedeEditar(e)) expect(tieneReserva(e)).toBe(false);
      }
    });

    it('solo admite consumo lo que ya aparto', () => {
      for (const e of ESTADOS) {
        expect(admiteConsumo(e)).toBe(tieneReserva(e));
      }
    });

    it('cada estado dice en palabras que significa', () => {
      for (const e of ESTADOS) {
        expect(QUE_SIGNIFICA[e]).toBeTruthy();
        expect(QUE_SIGNIFICA[e].length).toBeGreaterThan(15);
      }
    });
  });
});

// ===========================================================================
describe('LO DISPONIBLE (garantia G7)', () => {
  it('sin nada apartado, disponible es el fisico', () => {
    const d = calcularDisponible({ fisico: '500' });
    expect(Number(d.disponible)).toBe(500);
  });

  it('LO APARTADO POR OTRA ORDEN NO ESTA DISPONIBLE', () => {
    const d = calcularDisponible({ fisico: '500', reservadoProduccion: '400' });
    expect(Number(d.disponible)).toBe(100);
    expect(Number(d.fisico)).toBe(500);          // el fisico no cambia
  });

  it('LO APARTADO POR LA TIENDA TAMPOCO', () => {
    /* El e-commerce ya apartaba stock antes de que existiera este motor. Su
     * reserva es tan valida como la mia: ignorarla seria prometer dos veces el
     * mismo kilo. */
    const d = calcularDisponible({ fisico: '500', reservadoEcommerce: '120' });
    expect(Number(d.disponible)).toBe(380);
  });

  it('y las dos clases de reserva se restan juntas', () => {
    const d = calcularDisponible({
      fisico: '500', reservadoProduccion: '400', reservadoEcommerce: '120',
    });
    expect(Number(d.disponible)).toBe(-20);      // sobrecomprometido, y se ve
  });

  it('pedir mas de lo disponible avisa, con las tres cifras', () => {
    const d = calcularDisponible({
      fisico: '500', reservadoProduccion: '400', pedido: '150',
    });
    expect(d.aviso).toBeTruthy();
    expect(d.aviso).toMatch(/Faltan 50/);
    expect(d.aviso).toMatch(/500/);              // el fisico
    expect(d.aviso).toMatch(/400/);              // lo apartado
    expect(d.aviso).toMatch(/100/);              // lo disponible
  });

  it('el aviso DISTINGUE quien aparto: otra orden o la tienda', () => {
    const porOrden = calcularDisponible({
      fisico: '100', reservadoProduccion: '90', pedido: '50',
    });
    expect(porOrden.aviso).toMatch(/otras órdenes/i);
    expect(porOrden.aviso).not.toMatch(/tienda/i);

    const porTienda = calcularDisponible({
      fisico: '100', reservadoEcommerce: '90', pedido: '50',
    });
    expect(porTienda.aviso).toMatch(/tienda/i);
    expect(porTienda.aviso).not.toMatch(/otras órdenes/i);
  });

  it('pedir justo lo disponible NO avisa', () => {
    const d = calcularDisponible({
      fisico: '500', reservadoProduccion: '400', pedido: '100',
    });
    expect(d.aviso).toBeUndefined();
  });

  it('respeta los seis decimales del inventario', () => {
    const d = calcularDisponible({
      fisico: '103.092784', reservadoProduccion: '3.092784',
    });
    expect(Number(d.disponible)).toBeCloseTo(100, 6);
  });

  it('un almacen vacio da cero, no revienta', () => {
    const d = calcularDisponible({ fisico: 0, pedido: '10' });
    expect(Number(d.disponible)).toBe(0);
    expect(d.aviso).toMatch(/Faltan 10/);
  });
});

// ===========================================================================
describe('LA CLAVE DE IDEMPOTENCIA (garantia G6)', () => {
  it('SIN CLAVE NO SE CONSUME', () => {
    expect(() => normalizarClaveEvento('')).toThrow(/clave del evento/i);
    expect(() => normalizarClaveEvento(undefined)).toThrow(/clave del evento/i);
    expect(() => normalizarClaveEvento('   ')).toThrow(/clave del evento/i);
  });

  it('y el mensaje explica PARA QUE sirve', () => {
    expect.hasAssertions();
    try {
      normalizarClaveEvento(null);
    } catch (e: any) {
      expect(e.message).toMatch(/reintentar|duplique/i);
    }
  });

  it('una clave normal se acepta y se limpia', () => {
    expect(normalizarClaveEvento('  consumo-lote-1  ')).toBe('consumo-lote-1');
  });

  it('una clave absurdamente larga se rechaza', () => {
    expect(() => normalizarClaveEvento('x'.repeat(121))).toThrow(/120/);
  });

  it('LA CLAVE NO SE GENERA DE LOS DATOS DEL CONSUMO', () => {
    /* Dos consumos legitimos pueden ser identicos: 10 kg por la manana y otros
     * 10 por la tarde. Derivar la clave de los datos los confundiria con un
     * duplicado y perderia uno de los dos hechos. Por eso la manda quien llama
     * y esta funcion solo la valida. */
    expect(normalizarClaveEvento('manana')).not.toBe(normalizarClaveEvento('tarde'));
  });
});

// ===========================================================================
describe('EL FOLIO', () => {
  it('el primero de una empresa', () => {
    expect(folioSiguiente(null)).toBe('OP-000001');
  });

  it('sube de uno en uno conservando los ceros', () => {
    expect(folioSiguiente('OP-000001')).toBe('OP-000002');
    expect(folioSiguiente('OP-000099')).toBe('OP-000100');
  });

  it('respeta el prefijo que ya traia, aunque no sea el nuestro', () => {
    expect(folioSiguiente('LINEA1-0042')).toBe('LINEA1-0043');
    expect(folioSiguiente('2026-OP-7')).toBe('2026-OP-8');
  });

  it('cuando se acaban los ceros, crece en vez de dar la vuelta', () => {
    expect(folioSiguiente('OP-999999')).toBe('OP-1000000');
  });

  it('un folio sin numero al final LO DICE en vez de inventar', () => {
    expect(() => folioSiguiente('ORDEN-ESPECIAL')).toThrow(/no acaba en número/i);
  });
});

// ===========================================================================
describe('EL AVANCE DE CADA INSUMO', () => {
  it('nada consumido es 0%', () => {
    const a = avanceDeInsumo({ productId: 'p', requerido: '103.092784', consumido: '0' });
    expect(a.avancePct).toBe('0');
    expect(Number(a.pendiente)).toBeCloseTo(103.092784, 6);
  });

  it('la mitad es 50%', () => {
    const a = avanceDeInsumo({ productId: 'p', requerido: '100', consumido: '50' });
    expect(Number(a.avancePct)).toBe(50);
  });

  it('LO DEVUELTO SE RESTA DE LO CONSUMIDO', () => {
    const a = avanceDeInsumo({
      productId: 'p', requerido: '100', consumido: '80', devuelto: '30',
    });
    expect(Number(a.consumidoNeto)).toBe(50);
    expect(Number(a.pendiente)).toBe(50);
  });

  it('PASARSE SE MARCA, NO SE PROHIBE', () => {
    /* Consumir de mas pasa de verdad: se cayo material, la maquina se
     * descalibro. Prohibirlo obligaria a mentir en la captura. */
    const a = avanceDeInsumo({ productId: 'p', requerido: '100', consumido: '115' });
    expect(a.excedido).toBe(true);
    expect(Number(a.pendiente)).toBe(-15);
    expect(Number(a.avancePct)).toBe(115);
  });

  it('justo lo pedido no esta excedido', () => {
    const a = avanceDeInsumo({ productId: 'p', requerido: '100', consumido: '100' });
    expect(a.excedido).toBe(false);
    expect(Number(a.pendiente)).toBe(0);
  });

  it('un requerido de cero no divide entre cero', () => {
    const a = avanceDeInsumo({ productId: 'p', requerido: '0', consumido: '0' });
    expect(a.avancePct).toBe('0');
  });
});

// ===========================================================================
describe('LA FRONTERA CON applyMovement', () => {
  /* El motor lleva cantidades como texto exacto; applyMovement recibe un
   * number. Ese cruce mueve existencias de verdad, asi que lo que se pierde
   * hay que medirlo, no suponerlo. */

  it('una cantidad de taller cruza sin perder nada', () => {
    expect(aCantidadDeInventario('103.092784')).toBe(103.092784);
    expect(aCantidadDeInventario('13850')).toBe(13850);
    expect(aCantidadDeInventario('0.003500')).toBe(0.0035);
  });

  it('LA CANTIDAD MAS FINA QUE EL INVENTARIO GUARDA TAMBIEN CRUZA', () => {
    expect(aCantidadDeInventario('0.000001')).toBe(0.000001);
  });

  it('y la mas grande que la columna admite', () => {
    // NUMERIC(15,6) = 9 enteros + 6 decimales
    expect(aCantidadDeInventario('999999999.999999')).toBeCloseTo(999999999.999999, 6);
  });

  it('PASARSE DE 9 CIFRAS SE FRENA AQUI, no en la base', () => {
    /* Sin este freno, Postgres contesta «numeric field overflow», que no dice
     * nada de lo que hay que arreglar. */
    expect(() => aCantidadDeInventario('1000000000')).toThrow(/9 cifras/);
  });

  it('y el mensaje apunta a lo que de verdad suele pasar', () => {
    expect.hasAssertions();
    try {
      aCantidadDeInventario('1500000000');
    } catch (e: any) {
      expect(e.message).toMatch(/gramos donde van kilos|unidad esta mal/i);
    }
  });

  it('cero y negativos no se mueven', () => {
    expect(() => aCantidadDeInventario('0')).toThrow(/mayor que cero/);
    expect(() => aCantidadDeInventario('-5')).toThrow(/mayor que cero/);
  });

  it('y el mensaje recuerda que el signo lo da el tipo', () => {
    expect.hasAssertions();
    try {
      aCantidadDeInventario('-5');
    } catch (e: any) {
      expect(e.message).toMatch(/el tipo, no el signo/i);
    }
  });

  it('lo que no es cantidad se rechaza', () => {
    expect(() => aCantidadDeInventario('mucho')).toThrow(/no es una cantidad/);
  });

  it('MAS DE 6 DECIMALES SE FRENA en vez de redondear a escondidas', () => {
    /* La columna guarda 6. Aceptar 7 y recortar el septimo dejaria el almacen
     * con una cantidad distinta de la que la orden dice que consumio, y la
     * diferencia aparece despues como un descuadre sin causa. */
    expect(() => aCantidadDeInventario('1.0000005')).toThrow(/exactitud|6 decimales/i);
  });

  it('y el mensaje dice en cuanto quedaria', () => {
    expect.hasAssertions();
    try {
      aCantidadDeInventario('1.0000005');
    } catch (e: any) {
      expect(e.message).toMatch(/1\.000001|1\.0000/);
    }
  });

  it('seis decimales exactos SI pasan', () => {
    expect(() => aCantidadDeInventario('1.000001')).not.toThrow();
    expect(() => aCantidadDeInventario('103.092784')).not.toThrow();
  });
});

// ===========================================================================
describe('QUE SE PUEDE HACER EN CADA ESTADO', () => {
  /* Escrito como tabla para que se lea entera: un estado que admite de mas es
   * material que sale sin que nadie lo haya apartado. */
  it.each<[EstadoOrden, string]>([
    ['BORRADOR', 'editar'],
    ['AUTORIZADA', 'editar'],
    ['LIBERADA', 'consumir, apartado'],
    ['EN_PROCESO', 'consumir, devolver, apartado'],
    ['TERMINADA', 'devolver'],
    ['CERRADA', ''],
    ['CANCELADA', 'devolver'],
  ])('%s: %s', (estado, puede) => {
    const si = [
      sePuedeEditar(estado) && 'editar',
      admiteConsumo(estado) && 'consumir',
      admiteDevolucion(estado) && 'devolver',
      tieneReserva(estado) && 'apartado',
    ].filter(Boolean).join(', ');
    expect(si).toBe(puede);
  });
});

// ===========================================================================
describe('CUANTO PUEDE SACAR UNA ORDEN (garantia G7, al consumir)', () => {
  const tope = (x: any = {}) => topeDeConsumo({
    fisico: '500', propia: '0', anteriores: '0', posteriores: '0', ecommerce: '0',
    pide: '1', ...x });

  it.each([
    ['todo lo que hay, si nadie lo ha apartado', {}, 500],
    ['lo suyo mas lo que quede libre', { propia: '100' }, 500],
    ['LO QUE APARTO OTRA ORDEN ANTES NO SE TOCA', { anteriores: '400' }, 100],
    ['ni lo que otra aparto despues', { posteriores: '400' }, 100],
    ['ni lo que ya vendio la tienda', { ecommerce: '400' }, 100],
    ['todo eso a la vez', { propia: '100', anteriores: '200', posteriores: '50', ecommerce: '30' }, 220],
    ['LO SUYO ES SUYO aunque despues se haya apartado de mas', { propia: '300', posteriores: '400' }, 300],
    ['y aunque la tienda haya vendido de mas', { propia: '300', ecommerce: '400' }, 300],
    ['SI APARTO EN FALSO no se come a la que llego antes', { propia: '300', anteriores: '400' }, 100],
    ['si no queda nada para ella, nada: no un numero negativo', { propia: '300', anteriores: '900' }, 0],
    ['un almacen vacio da cero', { fisico: '0', propia: '300' }, 0],
  ])('puede sacar %s', (_que, situacion, esperado) => {
    expect(Number(tope(situacion).tope)).toBe(esperado);
  });

  it('justo el tope alcanza; una millonesima mas, ya no', () => {
    expect(tope({ anteriores: '400', pide: '100' }).alcanza).toBe(true);
    expect(tope({ anteriores: '400', pide: '100.000001' }).alcanza).toBe(false);
  });

  it('cuando no alcanza, el motivo da las cifras y dice de quien es', () => {
    const t = tope({ anteriores: '300', posteriores: '100', ecommerce: '20', pide: '200' });
    expect(t.motivo).toBe(
      'Se piden 200 y esta orden solo puede sacar 80. Hay 500 en el almacén, '
      + '400 apartado por otras órdenes, 20 apartado por la tienda.');
  });

  it('y no culpa a quien no aparto nada', () => {
    expect(tope({ pide: '600' }).motivo).toBe(
      'Se piden 600 y esta orden solo puede sacar 500. Hay 500 en el almacén.');
  });

  it('cuenta exacto: tres veces 0.1 cabe en 0.3', () => {
    expect(tope({ fisico: '0.3', anteriores: '0.1', posteriores: '0.1', pide: '0.1' }).alcanza)
      .toBe(true);
  });
});

// ===========================================================================
describe('SI UNA CAPTURA REPETIDA ES LA MISMA (garantia G6)', () => {
  const queda = (x: any = {}) => ({ productId: 'a', cantidad: '20.000000', tipo: 'CONSUMO', ...x });

  it('la misma cantidad escrita de otro modo es la misma', () => {
    expect(mismaCaptura('CONSUMO', [{ productId: 'a', cantidad: 20 }], [queda()])).toBe(true);
  });

  it('y en otro orden de renglones tambien', () => {
    expect(mismaCaptura('CONSUMO',
      [{ productId: 'b', cantidad: '3' }, { productId: 'a', cantidad: '20' }],
      [queda(), queda({ productId: 'b', cantidad: '3.000000' })])).toBe(true);
  });

  it.each([
    ['otra cantidad', 'CONSUMO', [{ productId: 'a', cantidad: '20.000001' }]],
    ['otro producto', 'CONSUMO', [{ productId: 'b', cantidad: '20' }]],
    ['un renglon de mas', 'CONSUMO', [{ productId: 'a', cantidad: '20' }, { productId: 'b', cantidad: '1' }]],
    ['un renglon de menos', 'CONSUMO', []],
    ['UNA DEVOLUCION CON LA CLAVE DE UN CONSUMO', 'DEVOLUCION', [{ productId: 'a', cantidad: '20' }]],
  ] as const)('%s no es la misma', (_que, tipo, lineas) => {
    expect(mismaCaptura(tipo, [...lineas], [queda()])).toBe(false);
  });
});

// ===========================================================================
describe('QUE FOLIOS SON DE LA SERIE AUTOMATICA', () => {
  const esDeLaSerie = (f: string) => new RegExp(PATRON_FOLIO).test(f);

  it('los que da el sistema', () => {
    expect(esDeLaSerie(folioSiguiente(null))).toBe(true);
    expect(esDeLaSerie(folioSiguiente('OP-000123'))).toBe(true);
  });

  it.each(['OP-ESPECIAL', 'OP-9', 'OP-2027-0001', 'LINEA1-000001', 'OP-0000010', 'XOP-000001', 'op-000001'])(
    'uno capturado a mano como %s NO: descomponia la numeracion', (folio) => {
      expect(esDeLaSerie(folio)).toBe(false);
    });

  it('dentro de la serie, ordenar por letra es ordenar por numero', () => {
    /* La consulta toma el ultimo con ORDER BY folio DESC. Con ancho variable,
     * OP-9 iba despues de OP-10. */
    const serie = [1, 9, 10, 99, 100, 123456].map((n) => folioSiguiente(`OP-${String(n - 1).padStart(6, '0')}`));
    expect([...serie].sort()).toEqual(serie);
    expect(serie.every(esDeLaSerie)).toBe(true);
  });
});

// ===========================================================================
describe('LAS SUMAS SON EXACTAS', () => {
  it('0.1 + 0.2 ES 0.3: una orden surtida completa no aparece «pasada»', () => {
    const r = sumarMovimientos([{ tipo: 'CONSUMO', cantidad: '0.1' }, { tipo: 'CONSUMO', cantidad: '0.2' }]);
    expect(r).toEqual({ consumido: '0.3', devuelto: '0', neto: '0.3' });
  });

  it('LO DEVUELTO RESTA, y puede dejarla en cero', () => {
    const r = sumarMovimientos([
      { tipo: 'CONSUMO', cantidad: '7.5' }, { tipo: 'DEVOLUCION', cantidad: '2.5' },
      { tipo: 'DEVOLUCION', cantidad: '5' }]);
    expect(r).toEqual({ consumido: '7.5', devuelto: '7.5', neto: '0' });
  });

  it('sin movimientos, cero', () => {
    expect(sumarMovimientos([])).toEqual({ consumido: '0', devuelto: '0', neto: '0' });
  });
});

// ===========================================================================
describe('EL IMPORTE DE UN MOVIMIENTO (garantia G9)', () => {
  it('cantidad por costo, a centavos', () => {
    expect(importeDe('20', '38')).toEqual({ unitario: '38', total: '760' });
    expect(importeDe('3', '41.123457')).toEqual({ unitario: '41.123457', total: '123.37' });
  });

  it('EL COSTO SE LLEVA PRIMERO A SEIS DECIMALES, que es lo que guarda el kardex', () => {
    /* 1,000,000 x 0.0345678 son 34,567.80. El kardex guarda 0.034568, que por un
     * millon son 34,568.00: la orden tiene que decir lo mismo que el kardex. */
    expect(importeDe('1000000', '0.0345678')).toEqual({ unitario: '0.034568', total: '34568' });
  });

  it('medio centavo sube, tambien donde un flotante lo baja', () => {
    // 1.005 en flotante es 1.00499999999999989...
    expect(importeDe('1', '1.005').total).toBe('1.01');
  });
});

// ===========================================================================
describe('A QUE COSTO REGRESA LO QUE SE DEVUELVE', () => {
  const costo = (x: any = {}) => costoDeDevolucion({
    metodo: 'PROMEDIO', neto: '20', cargado: '760', promedioAlmacen: '50', ...x });

  it.each(['PROMEDIO', 'CAPAS'])('con %s, al que la orden carga', (metodo) => {
    expect(costo({ metodo })).toBe('38');
  });

  it('CON ULTIMO, AL DE HOY: el costo de una entrada revalua toda la existencia', () => {
    expect(costo({ metodo: 'ULTIMO' })).toBe('50');
  });

  it('DEVOLVERLO TODO DEJA LA ORDEN EN CERO, aunque la division no sea exacta', () => {
    const unitario = costo({ neto: '3', cargado: '100' });
    expect(unitario).toBe('33.333333');
    expect(importeDe('3', unitario).total).toBe('100');
  });

  it('material que entro gratis regresa gratis', () => {
    expect(costo({ cargado: '0' })).toBe('0');
  });

  it('sin un costo propio que devolver, al del almacen', () => {
    expect(costo({ neto: '0', cargado: '0' })).toBe('50');
    expect(costo({ cargado: '-5' })).toBe('50');
  });
});
