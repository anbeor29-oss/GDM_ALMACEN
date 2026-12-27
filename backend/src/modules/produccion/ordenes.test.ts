/**
 * Pruebas de las reglas de las ordenes de produccion.
 *
 * Esta es la primera fase que mueve existencias de verdad, asi que las reglas
 * que se prueban aqui son las que mas caro salen si fallan:
 *
 *   · que una transicion de estado ilegal no pase
 *   · que lo disponible reste TODO lo apartado, incluida la tienda
 *   · que la clave de idempotencia se exija
 *   · que el cruce a applyMovement no pierda exactitud en silencio
 */

import {
  revisarTransicion, exigirTransicion, calcularDisponible,
  normalizarClaveEvento, folioSiguiente, avanceDeInsumo,
  aCantidadDeInventario, tieneReserva, sePuedeEditar, admiteConsumo,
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
    expect(t.motivo).toMatch(/Costeada y contabilizada/i);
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
      expect(t.motivo).toMatch(/ya esta/i);
    }
  });

  it('un estado inventado no pasa, ni de origen ni de destino', () => {
    expect(revisarTransicion('VOLANDO' as any, 'LIBERADA').legal).toBe(false);
    expect(revisarTransicion('BORRADOR', 'VOLANDO' as any).legal).toBe(false);
  });

  it('se puede devolver a BORRADOR desde AUTORIZADA, avisando del costo', () => {
    const t = revisarTransicion('AUTORIZADA', 'BORRADOR');
    expect(t.legal).toBe(true);
    expect(t.efectos.join(' ')).toMatch(/pierde la autorizacion/i);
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
    expect(porOrden.aviso).toMatch(/otras ordenes/i);
    expect(porOrden.aviso).not.toMatch(/tienda/i);

    const porTienda = calcularDisponible({
      fisico: '100', reservadoEcommerce: '90', pedido: '50',
    });
    expect(porTienda.aviso).toMatch(/tienda/i);
    expect(porTienda.aviso).not.toMatch(/otras ordenes/i);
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
    expect(() => folioSiguiente('ORDEN-ESPECIAL')).toThrow(/no acaba en numero/i);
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
