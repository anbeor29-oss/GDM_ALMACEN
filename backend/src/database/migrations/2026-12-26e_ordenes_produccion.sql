-- ===========================================================================
-- FASE 4 DEL MOTOR DE PRODUCCION: ORDENES, RESERVAS Y CONSUMOS
--
-- ESTA ES LA PRIMERA FASE QUE TOCA INVENTARIOS. Las tres anteriores eran
-- catalogos y simulaciones: se podian borrar sin consecuencias. A partir de
-- aqui una orden descuenta existencias de verdad.
--
-- De ahi tres decisiones que valen mas que las tablas:
--
--  1. NADA ESCRIBE warehouse_stock MAS QUE applyMovement. Es la regla de oro
--     #4 del modulo de almacen y no se rompe aqui. Produccion llama a
--     applyMovementTx dentro de su propia transaccion, igual que ventas y
--     compras. Por eso esta migracion AMPLIA el CHECK de movement_type en vez
--     de inventar una tabla de movimientos propia: un consumo de produccion
--     tiene que salir en el kardex junto a todo lo demas, o el kardex miente.
--
--  2. LA RECETA SE CONGELA AL LIBERAR. `orden_insumos` guarda la explosion
--     como estaba el dia que se libero. Si manana alguien autoriza una version
--     nueva de la receta, la orden que ya corre no cambia. Sin esto, el costo
--     de un lote dependeria de cuando se mire.
--
--  3. LA RESERVA COMPROMETE SIN DESCONTAR. El stock sigue ahi: lo que cambia
--     es lo DISPONIBLE. Dos ordenes no pueden comprometer el mismo kilo
--     (garantia G7), y el calculo de disponible resta tambien las reservas del
--     e-commerce, que ya existian (`ec_inventory_reservation`).
--
-- Idempotente: se puede correr dos veces.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 0. El CHECK de movement_type: tres tipos nuevos
--
--    El CHECK de `inventory_movements` es una lista cerrada. Sin ampliarlo,
--    cualquier INSERT de produccion revienta con 23514, y el error no dice que
--    falta el tipo: dice que se violo una restriccion.
--
--    PRODUCTION_OUT     consumo de materia prima a una orden
--    PRODUCTION_RETURN  lo que sobro y vuelve al almacen
--    PRODUCTION_IN      el producto terminado que entra (lo usa la fase 6)
--
--    PRODUCTION_IN se crea aqui a proposito aunque la fase 4 no lo llame: el
--    CHECK de una tabla viva se toca lo menos posible, y volver en la fase 6 a
--    rehacerlo seria un segundo ALTER sobre la misma tabla sin ganar nada.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'inventory_movements'::regclass
       AND conname  = 'inventory_movements_movement_type_check'
       AND pg_get_constraintdef(oid) NOT LIKE '%PRODUCTION_OUT%'
  ) THEN
    ALTER TABLE inventory_movements
      DROP CONSTRAINT inventory_movements_movement_type_check;

    ALTER TABLE inventory_movements
      ADD CONSTRAINT inventory_movements_movement_type_check
      CHECK (movement_type IN (
        'PURCHASE_IN', 'SALE_OUT', 'CUSTOMER_RETURN', 'SUPPLIER_RETURN',
        'TRANSFER_OUT', 'TRANSFER_IN', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT',
        'SHRINKAGE', 'THEFT', 'DAMAGED', 'INITIAL',
        'PRODUCTION_OUT', 'PRODUCTION_RETURN', 'PRODUCTION_IN'
      ));
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 1. LA ORDEN
--
--    Estados: BORRADOR -> AUTORIZADA -> LIBERADA -> EN_PROCESO -> TERMINADA
--             -> CERRADA. Y CANCELADA desde cualquiera antes de CERRADA.
--
--    La fase 4 llega hasta EN_PROCESO. TERMINADA y CERRADA las mueve la fase
--    6, cuando haya costo unitario que congelar. Los estados se declaran
--    completos desde ahora para no migrar el CHECK otra vez.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ordenes_produccion (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,

  folio           VARCHAR(30) NOT NULL,

  -- Que se produce. La VERSION, no la receta: si manana hay otra version, esta
  -- orden sigue apuntando a la que se autorizo cuando nacio.
  receta_id       UUID NOT NULL REFERENCES recetas(id),
  version_id      UUID NOT NULL REFERENCES receta_versiones(id),
  product_id      UUID NOT NULL REFERENCES products(id),

  cantidad        NUMERIC(18,6) NOT NULL CHECK (cantidad > 0),
  unidad          VARCHAR(10) NOT NULL REFERENCES unidades_medida(codigo),

  -- De donde sale la materia prima y a donde va el terminado. Pueden ser el
  -- mismo almacen en un taller chico.
  almacen_insumos_id    UUID NOT NULL REFERENCES warehouses(id),
  almacen_terminado_id  UUID NOT NULL REFERENCES warehouses(id),

  centro_costo_id UUID REFERENCES centros_costo(id) ON DELETE SET NULL,

  estado          VARCHAR(15) NOT NULL DEFAULT 'BORRADOR'
                  CHECK (estado IN ('BORRADOR','AUTORIZADA','LIBERADA',
                                    'EN_PROCESO','TERMINADA','CERRADA',
                                    'CANCELADA')),

  fecha_plan      DATE,
  fecha_inicio    DATE,
  fecha_fin       DATE,

  autorizada_por  UUID REFERENCES users(id),
  autorizada_at   TIMESTAMPTZ,
  liberada_por    UUID REFERENCES users(id),
  liberada_at     TIMESTAMPTZ,
  cancelada_por   UUID REFERENCES users(id),
  cancelada_at    TIMESTAMPTZ,
  motivo_cancela  TEXT,

  notas           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by      UUID REFERENCES users(id),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at      TIMESTAMPTZ,

  -- Una orden liberada tiene que decir quien y cuando. Sin esto, "liberada por
  -- alguien, en algun momento" es lo mismo que no saberlo.
  CONSTRAINT orden_liberada_completa CHECK (
    estado NOT IN ('LIBERADA','EN_PROCESO','TERMINADA','CERRADA')
    OR (liberada_por IS NOT NULL AND liberada_at IS NOT NULL)
  ),
  CONSTRAINT orden_cancelada_completa CHECK (
    estado <> 'CANCELADA'
    OR (cancelada_por IS NOT NULL AND cancelada_at IS NOT NULL
        AND motivo_cancela IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_orden_folio_unico
  ON ordenes_produccion (company_id, folio) WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_orden_estado
  ON ordenes_produccion (company_id, estado) WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_orden_producto
  ON ordenes_produccion (company_id, product_id) WHERE deleted_at IS NULL;

-- ---------------------------------------------------------------------------
-- 2. LA RECETA CONGELADA
--
--    La explosion tal como quedo al liberar: que insumo, cuanto hace falta, en
--    que unidad lo pide la receta y en que unidad lo lleva el almacen, con el
--    factor que se uso para pasar de una a otra.
--
--    Guardar el FACTOR, y no solo la cantidad convertida, es lo que permite
--    explicar seis meses despues de donde salio el numero. Una cantidad sin su
--    factor es un dato que hay que creerse.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS orden_insumos (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  orden_id        UUID NOT NULL REFERENCES ordenes_produccion(id) ON DELETE CASCADE,
  product_id      UUID NOT NULL REFERENCES products(id),

  -- Lo que pide la receta, en SU unidad, ya escalado y con la merma aplicada.
  cantidad_receta NUMERIC(18,6) NOT NULL CHECK (cantidad_receta > 0),
  unidad_receta   VARCHAR(10) NOT NULL REFERENCES unidades_medida(codigo),
  merma_pct       NUMERIC(6,4) NOT NULL DEFAULT 0,

  -- Lo mismo, en la unidad en que el almacen lleva ese producto. Es lo que se
  -- va a descontar.
  cantidad_almacen NUMERIC(18,6) NOT NULL CHECK (cantidad_almacen > 0),
  unidad_almacen   VARCHAR(10) NOT NULL,

  -- Como se paso de una a otra. 1 cuando no hizo falta convertir.
  factor_usado    NUMERIC(24,12) NOT NULL DEFAULT 1,
  factor_origen   TEXT,

  es_opcional     BOOLEAN NOT NULL DEFAULT FALSE,
  orden           INTEGER NOT NULL DEFAULT 0,
  notas           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Un producto una sola vez por orden: si la receta lo lleva dos veces, la
-- explosion ya lo sumo.
CREATE UNIQUE INDEX IF NOT EXISTS idx_orden_insumo_unico
  ON orden_insumos (orden_id, product_id);

CREATE INDEX IF NOT EXISTS idx_orden_insumo_orden
  ON orden_insumos (company_id, orden_id);

-- ---------------------------------------------------------------------------
-- 3. LA RESERVA — garantia G7
--
--    Compromete sin descontar: el kilo sigue en el almacen, pero ya tiene
--    dueno. Lo DISPONIBLE es existencia menos reservas activas.
--
--    `cantidad` es lo que FALTA por sacar, no lo que se aparto al principio:
--    baja con cada consumo y sube con cada devolucion. Si se quedara completa
--    hasta el final, lo ya sacado se restaria dos veces, una como existencia y
--    otra como apartado. Al terminar queda CONSUMIDA y guarda el total.
--
--    `created_at` decide quien aparto primero, y por eso no se reescribe.
--
--    Sin fecha de expiracion a proposito: una orden de produccion no es un
--    carrito de compra que se abandona. La reserva muere cuando la orden se
--    consume, se cancela o alguien la suelta a mano.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS orden_reservas (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  orden_id        UUID NOT NULL REFERENCES ordenes_produccion(id) ON DELETE CASCADE,
  product_id      UUID NOT NULL REFERENCES products(id),
  warehouse_id    UUID NOT NULL REFERENCES warehouses(id),

  cantidad        NUMERIC(18,6) NOT NULL CHECK (cantidad > 0),
  unidad_almacen  VARCHAR(10) NOT NULL,

  estado          VARCHAR(12) NOT NULL DEFAULT 'ACTIVA'
                  CHECK (estado IN ('ACTIVA','CONSUMIDA','SOLTADA')),

  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by      UUID REFERENCES users(id),
  cerrada_at      TIMESTAMPTZ,
  deleted_at      TIMESTAMPTZ
);

-- Una reserva activa por producto y almacen dentro de una orden.
CREATE UNIQUE INDEX IF NOT EXISTS idx_reserva_activa_unica
  ON orden_reservas (orden_id, product_id, warehouse_id)
  WHERE estado = 'ACTIVA' AND deleted_at IS NULL;

-- El indice que sostiene el calculo de lo disponible: se consulta en cada
-- liberacion y en cada consumo.
CREATE INDEX IF NOT EXISTS idx_reserva_disponible
  ON orden_reservas (warehouse_id, product_id)
  WHERE estado = 'ACTIVA' AND deleted_at IS NULL;

-- Los dos de arriba solo tienen las ACTIVAS. Al abrir una orden y al regresarle
-- material se leen tambien las ya consumidas, y sin este se recorria la tabla
-- entera: lo encontro el EXPLAIN de lo que corre el ensayo.
CREATE INDEX IF NOT EXISTS idx_reserva_orden
  ON orden_reservas (orden_id) WHERE deleted_at IS NULL;

-- ---------------------------------------------------------------------------
-- 4. EL CONSUMO — garantia G6
--
--    Cada renglon es UN movimiento de inventario ya aplicado. `movement_id`
--    apunta al kardex: si esta puesto, el stock ya se movio.
--
--    IDEMPOTENCIA: `clave_evento` es lo que impide que reintentar duplique.
--    No es un adorno — en un taller la pantalla se reenvia, la red se cae y el
--    operario le da dos veces al boton. Sin esta clave el almacen acabaria con
--    el doble de consumo y nadie sabria cual sobra.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS orden_consumos (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  orden_id        UUID NOT NULL REFERENCES ordenes_produccion(id) ON DELETE CASCADE,
  product_id      UUID NOT NULL REFERENCES products(id),
  warehouse_id    UUID NOT NULL REFERENCES warehouses(id),

  -- Positiva siempre; el sentido lo da `tipo`.
  cantidad        NUMERIC(18,6) NOT NULL CHECK (cantidad > 0),
  unidad_almacen  VARCHAR(10) NOT NULL,

  tipo            VARCHAR(12) NOT NULL DEFAULT 'CONSUMO'
                  CHECK (tipo IN ('CONSUMO','DEVOLUCION')),

  -- El costo que applyMovement dijo que tenia esa salida. En CAPAS es el FIFO
  -- real, no un promedio: por eso se guarda lo que el motor devolvio y no se
  -- recalcula aqui.
  costo_unitario  NUMERIC(18,6),
  costo_total     NUMERIC(18,2),

  movement_id     UUID REFERENCES inventory_movements(id),
  clave_evento    TEXT NOT NULL,

  nota            TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by      UUID REFERENCES users(id),
  deleted_at      TIMESTAMPTZ
);

-- La clave de la idempotencia. La clave es de la CAPTURA y una captura trae
-- varios insumos, asi que el producto entra en el indice: sin el, sacar dos
-- materiales de una vez reventaba siempre en el segundo renglon.
--
-- Sin WHERE sobre deleted_at a proposito: un consumo borrado no libera su
-- clave, porque reusarla volveria a abrir la puerta al duplicado que esto
-- previene.
CREATE UNIQUE INDEX IF NOT EXISTS idx_consumo_clave_producto
  ON orden_consumos (orden_id, clave_evento, product_id);

CREATE INDEX IF NOT EXISTS idx_consumo_orden
  ON orden_consumos (company_id, orden_id) WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_consumo_movimiento
  ON orden_consumos (movement_id) WHERE movement_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 5. LA BITACORA DE LA ORDEN
--
--    Quien la movio, de que estado a cual y cuando. No es auditoria general
--    -esa ya existe-: es lo que la pantalla de la orden ensena para que el
--    encargado pueda contar que paso sin abrir la base.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS orden_eventos (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  orden_id        UUID NOT NULL REFERENCES ordenes_produccion(id) ON DELETE CASCADE,

  estado_antes    VARCHAR(15),
  estado_despues  VARCHAR(15) NOT NULL,
  detalle         TEXT,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by      UUID REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_orden_evento
  ON orden_eventos (company_id, orden_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 6. SEMILLA: ninguna, a proposito.
--
--    Una orden de produccion es un hecho de la empresa, no un catalogo. No hay
--    nada razonable que sembrar.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- Indice para la lista por fecha.
--
-- Anadido despues del EXPLAIN: la pantalla abre con
--   WHERE company_id = ... AND estado = ... ORDER BY created_at DESC LIMIT 100
-- y con 20,000 ordenes eso era un Seq Scan + Sort. idx_orden_estado no sirve
-- porque no lleva created_at, asi que Postgres tenia que ordenar igual.
--
-- El folio ya no necesita indice nuevo: se busca con ORDER BY folio sobre
-- idx_orden_folio_unico, que es (company_id, folio) y resuelve el
-- "ultimo de la serie" con un Index Only Scan Backward.
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_orden_fecha
  ON ordenes_produccion (company_id, created_at DESC)
  WHERE deleted_at IS NULL;
