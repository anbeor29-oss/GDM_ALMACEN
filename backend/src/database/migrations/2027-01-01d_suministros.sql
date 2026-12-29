-- ============================================================================
-- COMPRAS: SUMINISTROS DEL CENTRO DE TRABAJO (lo que NO vive en un almacén).
--
-- Café, azúcar, vasos, hojas, plumas, cloro, papel de baño, el botiquín. Se
-- compran todas las semanas y se acaban todas las semanas, pero no son
-- mercancía: no se venden, no se producen y no pasan por un almacén con
-- kardex. Meterlos como productos ensucia el inventario (aparecen en la
-- valuación, en el conteo físico y en el Anexo 24) y dejarlos fuera hace que
-- nadie lleve la cuenta de cuándo comprar.
--
-- Por eso van en su propio catálogo, con lo justo:
--   · cuánto hay (se CUENTA a mano, no se descuenta por consumo: nadie da de
--     baja cada sobre de azúcar),
--   · su mínimo y su máximo,
--   · su proveedor habitual y el último precio,
--   · y un pedido sencillo: PENDIENTE → PEDIDO → RECIBIDO (o CANCELADO).
--
-- NO GENERA PÓLIZA. El gasto entra a la contabilidad por la factura del
-- proveedor, como cualquier gasto. El pedido sólo organiza qué comprar.
--
-- Idempotente.
--
-- REVERSIÓN (borra los suministros y sus pedidos):
--   DROP TABLE IF EXISTS suministro_pedido_items;
--   DROP TABLE IF EXISTS suministro_pedidos;
--   DROP TABLE IF EXISTS suministros;
-- ============================================================================

CREATE TABLE IF NOT EXISTS suministros (
  id             UUID           PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id     UUID           NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  nombre         TEXT           NOT NULL,
  categoria      VARCHAR(12)    NOT NULL DEFAULT 'OTRO',
  unidad         VARCHAR(30)    NOT NULL DEFAULT 'pieza',
  area           TEXT,
  existencia     NUMERIC(14,3)  NOT NULL DEFAULT 0,
  minimo         NUMERIC(14,3)  NOT NULL DEFAULT 0,
  maximo         NUMERIC(14,3)  NOT NULL DEFAULT 0,
  proveedor_id   UUID           REFERENCES customers(id) ON DELETE SET NULL,
  ultimo_precio  NUMERIC(14,2),
  notas          TEXT,
  contado_at     TIMESTAMPTZ,
  created_at     TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
  deleted_at     TIMESTAMPTZ,
  CONSTRAINT suministros_categoria_ck CHECK (
    categoria IN ('CAFETERIA','PAPELERIA','LIMPIEZA','HIGIENE','BOTIQUIN','OTRO')),
  CONSTRAINT suministros_no_negativos_ck CHECK (
    existencia >= 0 AND minimo >= 0 AND maximo >= 0),
  CONSTRAINT suministros_maximo_ck CHECK (maximo = 0 OR maximo >= minimo)
);

COMMENT ON TABLE suministros IS
  'Consumibles del centro de trabajo (cafetería, papelería, limpieza, higiene, botiquín). No son inventario: no tienen kardex ni valuación; la existencia se cuenta a mano.';
COMMENT ON COLUMN suministros.existencia IS
  'Lo que hay según el ÚLTIMO CONTEO (contado_at). Sube sola al recibir un pedido; no baja con el consumo.';

-- Un mismo nombre no se repite en la empresa: dos «Café molido» terminan con
-- la mitad de la existencia cada uno y ninguno llega al mínimo a tiempo.
CREATE UNIQUE INDEX IF NOT EXISTS idx_suministros_nombre_unico
  ON suministros (company_id, lower(nombre)) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_suministros_empresa
  ON suministros (company_id) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS suministro_pedidos (
  id              UUID           PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id      UUID           NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  folio           INTEGER        NOT NULL,
  proveedor_id    UUID           REFERENCES customers(id) ON DELETE SET NULL,
  estado          VARCHAR(10)    NOT NULL DEFAULT 'PENDIENTE',
  notas           TEXT,
  creado_por      TEXT,
  created_at      TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
  pedido_at       TIMESTAMPTZ,
  recibido_at     TIMESTAMPTZ,
  cancelado_at    TIMESTAMPTZ,
  CONSTRAINT suministro_pedidos_estado_ck CHECK (
    estado IN ('PENDIENTE','PEDIDO','RECIBIDO','CANCELADO')),
  CONSTRAINT suministro_pedidos_folio_unico UNIQUE (company_id, folio)
);

CREATE INDEX IF NOT EXISTS idx_suministro_pedidos_empresa
  ON suministro_pedidos (company_id, created_at DESC);

CREATE TABLE IF NOT EXISTS suministro_pedido_items (
  id             UUID           PRIMARY KEY DEFAULT uuid_generate_v4(),
  pedido_id      UUID           NOT NULL REFERENCES suministro_pedidos(id) ON DELETE CASCADE,
  suministro_id  UUID           NOT NULL REFERENCES suministros(id),
  cantidad       NUMERIC(14,3)  NOT NULL,
  precio         NUMERIC(14,2),
  CONSTRAINT suministro_items_cantidad_ck CHECK (cantidad > 0)
);

CREATE INDEX IF NOT EXISTS idx_suministro_items_pedido
  ON suministro_pedido_items (pedido_id);
CREATE INDEX IF NOT EXISTS idx_suministro_items_suministro
  ON suministro_pedido_items (suministro_id);
