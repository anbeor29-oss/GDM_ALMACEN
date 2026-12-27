-- ═══════════════════════════════════════════════════════════════════════════
-- FASE 6 — COSTEO Y CIERRE DE LAS ORDENES DE PRODUCCION
--
-- Decidido con el usuario el 28/12/2026:
--
--   · ENTREGAS PARCIALES AL ESTANDAR, AJUSTE AL CIERRE. Lo que se entrega antes
--     de cerrar entra al almacen al costo estandar de la orden (se fija en la
--     primera entrega y ya no cambia). Al cerrar, la ultima entrega absorbe la
--     diferencia contra el costo real, para que el total cuadre al centavo. El
--     kardex no revalua existencias que ya entraron: por eso la diferencia viaja
--     en la ultima entrada. Si no cabe (no hay ultima entrega, o dejaria un
--     costo negativo), va a una variacion del periodo, visible en la orden.
--
--   · MERMA: TOLERANCIA EN LA RECETA. Cada version dice que porcentaje de merma
--     es normal. La normal encarece las piezas buenas; la anormal sale al
--     resultado del periodo y cerrar con ella pide motivo. Sin tolerancia
--     capturada (NULL), toda la merma cuenta como anormal: que alguien la mire.
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE receta_versiones
  ADD COLUMN IF NOT EXISTS merma_normal_pct NUMERIC(9,4)
    CHECK (merma_normal_pct IS NULL OR (merma_normal_pct >= 0 AND merma_normal_pct < 100));

ALTER TABLE ordenes_produccion
  ADD COLUMN IF NOT EXISTS costo_estandar_unitario NUMERIC(20,6),
  ADD COLUMN IF NOT EXISTS costo_estandar_at       TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS terminada_por           UUID,
  ADD COLUMN IF NOT EXISTS terminada_at            TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cerrada_por             UUID,
  ADD COLUMN IF NOT EXISTS cerrada_at              TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS motivo_merma            TEXT;

ALTER TABLE ordenes_produccion DROP CONSTRAINT IF EXISTS chk_orden_cerrada_firmada;
ALTER TABLE ordenes_produccion ADD CONSTRAINT chk_orden_cerrada_firmada
  CHECK (estado <> 'CERRADA' OR (cerrada_por IS NOT NULL AND cerrada_at IS NOT NULL));

-- Lo que salio de cada orden. Una captura (clave_evento) puede traer varios
-- renglones: la salida principal, cada subproducto y la merma. La merma no
-- mueve almacen (no hay warehouse ni movimiento): se cuenta para el costo.
CREATE TABLE IF NOT EXISTS orden_entregas (
  id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id       UUID NOT NULL REFERENCES companies(id),
  orden_id         UUID NOT NULL REFERENCES ordenes_produccion(id),
  product_id       UUID NOT NULL REFERENCES products(id),
  tipo             VARCHAR(12) NOT NULL
                   CHECK (tipo IN ('PRINCIPAL','SUBPRODUCTO','RECUPERABLE','MERMA')),
  cantidad         NUMERIC(20,6) NOT NULL CHECK (cantidad > 0),
  unidad           VARCHAR(10) NOT NULL,
  cantidad_almacen NUMERIC(20,6),
  unidad_almacen   VARCHAR(10),
  warehouse_id     UUID REFERENCES warehouses(id),
  costo_unitario   NUMERIC(20,6),
  costo_total      NUMERIC(20,2),
  movement_id      UUID,
  es_cierre        BOOLEAN NOT NULL DEFAULT FALSE,
  clave_evento     TEXT NOT NULL,
  nota             TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by       UUID,
  CHECK ((tipo = 'MERMA') = (warehouse_id IS NULL)),
  CHECK (tipo = 'MERMA' OR (cantidad_almacen IS NOT NULL AND unidad_almacen IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_entrega_clave
  ON orden_entregas (orden_id, clave_evento, tipo, product_id);
CREATE INDEX IF NOT EXISTS idx_entrega_orden ON orden_entregas (orden_id);

-- La foto del costo al cerrar. Una por orden: cerrar dos veces no hace dos.
CREATE TABLE IF NOT EXISTS orden_costos (
  id                     UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id             UUID NOT NULL REFERENCES companies(id),
  orden_id               UUID NOT NULL UNIQUE REFERENCES ordenes_produccion(id),
  material               NUMERIC(20,2) NOT NULL,
  mano_obra              NUMERIC(20,2) NOT NULL,
  maquina                NUMERIC(20,2) NOT NULL,
  energia                NUMERIC(20,2) NOT NULL,
  costo_real             NUMERIC(20,2) NOT NULL,
  valor_subproductos     NUMERIC(20,2) NOT NULL,
  distribuible           NUMERIC(20,2) NOT NULL,
  buenas                 NUMERIC(20,6) NOT NULL,
  merma                  NUMERIC(20,6) NOT NULL,
  tolerancia_pct         NUMERIC(9,4),
  merma_normal_permitida NUMERIC(20,6) NOT NULL,
  merma_anormal          NUMERIC(20,6) NOT NULL,
  costo_merma_anormal    NUMERIC(20,2) NOT NULL,
  costo_buenas           NUMERIC(20,2) NOT NULL,
  costo_unitario         NUMERIC(20,6),
  costo_estandar_unitario NUMERIC(20,6),
  valor_entregado_previo NUMERIC(20,2) NOT NULL,
  costo_ultima_entrega   NUMERIC(20,2) NOT NULL,
  variacion              NUMERIC(20,2) NOT NULL,
  desglose               JSONB NOT NULL,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by             UUID,
  -- G9: los centavos cuadran. Lo que costo = subproductos + buenas + merma anormal.
  CHECK (costo_real = valor_subproductos + costo_buenas + costo_merma_anormal),
  -- Y lo de las buenas se reparte entre lo entregado y la variacion.
  CHECK (costo_buenas = valor_entregado_previo + costo_ultima_entrega + variacion)
);
