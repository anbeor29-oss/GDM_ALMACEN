-- ============================================================================
-- FASE 2 DEL MOTOR DE PRODUCCION: recetas versionadas.
--
-- QUE ES UNA RECETA AQUI
--
--   La lista de lo que lleva un producto y lo que sale de fabricarlo, para un
--   LOTE DE REFERENCIA: «para 1,000 tornillos hacen falta 3.5 kg de alambre».
--   Luego se escala a lo que se vaya a producir. Se define sobre un lote y no
--   sobre una pieza porque los insumos de una pieza salen con seis decimales y
--   nadie los puede leer ni revisar.
--
-- POR QUE VERSIONES Y NO UNA SOLA FICHA QUE SE EDITA
--
--   Una receta cambia -se repesa el material, cambia el proveedor, se ajusta
--   la merma- y los lotes que ya se fabricaron se costearon con la de
--   ENTONCES. Si la ficha se editara en sitio, el costo de un lote de marzo
--   cambiaria en silencio al tocar la receta en noviembre, y la contabilidad
--   dejaria de cuadrar con el inventario sin que nadie supiera por que.
--
--   Por eso: `recetas` es la cabecera estable y `receta_versiones` guarda cada
--   estado por el que paso, con su vigencia. Una sola vigente a la vez.
--
-- BORRADOR Y AUTORIZADA
--
--   Una version nace en BORRADOR: se puede simular con ella, pero no producir.
--   Autorizarla es un acto de alguien, con nombre y fecha. Una receta mal
--   puesta no se nota hasta tres meses despues, en el costo de ventas, asi que
--   tiene que haber un responsable.
--
-- LO QUE ESTA MIGRACION NO HACE
--
--   No toca inventarios ni contabilidad. `receta_operaciones` guarda los
--   tiempos pero su centro de costo queda NULL hasta la fase 3, cuando existan
--   los recursos y sus tarifas.
--
-- Idempotente.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. CABECERA
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS recetas (
  id             UUID          PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id     UUID          NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  product_id     UUID          NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  nombre         TEXT          NOT NULL,
  cantidad_base  NUMERIC(18,6) NOT NULL,
  unidad_base    VARCHAR(8)    NOT NULL REFERENCES unidades_medida(codigo),
  activa         BOOLEAN       NOT NULL DEFAULT TRUE,
  notas          TEXT,
  created_at     TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  created_by     UUID          REFERENCES users(id),
  deleted_at     TIMESTAMPTZ,
  CONSTRAINT receta_cantidad_base_positiva CHECK (cantidad_base > 0)
);

COMMENT ON TABLE recetas IS
  'Que lleva un producto y que sale de fabricarlo. La cabecera es estable; lo que cambia vive en receta_versiones.';

COMMENT ON COLUMN recetas.cantidad_base IS
  'El lote de referencia sobre el que se escriben los insumos: 1000 piezas, 100 kg, 50 pares. Se define sobre un lote y no sobre una pieza porque los insumos de una pieza salen con seis decimales y nadie los puede revisar.';

COMMENT ON COLUMN recetas.activa IS
  'FALSE deja de ofrecerla para producir sin borrarla: los lotes viejos siguen apuntando aqui.';

-- Un producto puede tener varias recetas -la receta de invierno y la de
-- verano, o dos presentaciones- pero no dos con el mismo nombre.
CREATE UNIQUE INDEX IF NOT EXISTS idx_receta_nombre_unico
  ON recetas (company_id, product_id, LOWER(nombre))
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_receta_producto
  ON recetas (company_id, product_id) WHERE deleted_at IS NULL AND activa;

-- ---------------------------------------------------------------------------
-- 2. VERSIONES
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS receta_versiones (
  id             UUID          PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id     UUID          NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  receta_id      UUID          NOT NULL REFERENCES recetas(id) ON DELETE CASCADE,
  version        INTEGER       NOT NULL,
  estado         VARCHAR(12)   NOT NULL DEFAULT 'BORRADOR',
  vigente_desde  DATE,
  vigente_hasta  DATE,
  autorizada_at  TIMESTAMPTZ,
  autorizada_por UUID          REFERENCES users(id),
  notas          TEXT,
  created_at     TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  created_by     UUID          REFERENCES users(id),
  deleted_at     TIMESTAMPTZ,
  CONSTRAINT version_estado_valido CHECK (estado IN ('BORRADOR','AUTORIZADA','CERRADA')),
  CONSTRAINT version_numero_positivo CHECK (version > 0),
  CONSTRAINT version_vigencia_coherente CHECK (
    vigente_hasta IS NULL OR vigente_desde IS NULL OR vigente_hasta >= vigente_desde),
  -- Una version AUTORIZADA tiene que decir desde cuando y a nombre de quien.
  -- Sin eso no se puede defender el costo de un lote.
  CONSTRAINT version_autorizada_completa CHECK (
    estado <> 'AUTORIZADA'
    OR (vigente_desde IS NOT NULL AND autorizada_at IS NOT NULL))
);

COMMENT ON TABLE receta_versiones IS
  'Cada estado por el que paso una receta. Se versiona porque los lotes ya fabricados se costearon con la de ENTONCES: editar en sitio cambiaria en silencio el costo de un lote de marzo al tocar la receta en noviembre.';

COMMENT ON COLUMN receta_versiones.estado IS
  'BORRADOR: se puede simular, no producir. AUTORIZADA: la vigente, con responsable. CERRADA: la reemplazo otra y queda de historia.';

CREATE UNIQUE INDEX IF NOT EXISTS idx_version_numero
  ON receta_versiones (receta_id, version) WHERE deleted_at IS NULL;

-- Una sola AUTORIZADA por receta. Con dos, cual gana depende del orden del
-- SELECT y el costo saldria distinto en cada consulta.
CREATE UNIQUE INDEX IF NOT EXISTS idx_version_una_autorizada
  ON receta_versiones (receta_id)
  WHERE deleted_at IS NULL AND estado = 'AUTORIZADA';

CREATE INDEX IF NOT EXISTS idx_version_receta
  ON receta_versiones (company_id, receta_id) WHERE deleted_at IS NULL;

-- ---------------------------------------------------------------------------
-- 3. INSUMOS — que lleva
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS receta_insumos (
  id           UUID          PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id   UUID          NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  version_id   UUID          NOT NULL REFERENCES receta_versiones(id) ON DELETE CASCADE,
  product_id   UUID          NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  cantidad     NUMERIC(18,6) NOT NULL,
  unidad       VARCHAR(8)    NOT NULL REFERENCES unidades_medida(codigo),
  merma_pct    NUMERIC(7,4)  NOT NULL DEFAULT 0,
  es_opcional  BOOLEAN       NOT NULL DEFAULT FALSE,
  orden        INTEGER       NOT NULL DEFAULT 0,
  notas        TEXT,
  CONSTRAINT insumo_cantidad_positiva CHECK (cantidad > 0),
  -- Una merma del 100% significa que todo el material se pierde: no queda nada
  -- que meter al producto. Por encima de 95 casi siempre es que alguien
  -- capturo el RENDIMIENTO en la casilla de la merma.
  CONSTRAINT insumo_merma_razonable CHECK (merma_pct >= 0 AND merma_pct < 95)
);

COMMENT ON TABLE receta_insumos IS
  'Lo que lleva la receta, en la unidad en que se quiera escribir: si el inventario lleva el alambre en kilos y la receta lo pide en metros, el motor de equivalencias lo convierte -y se detiene si falta el peso por metro-.';

COMMENT ON COLUMN receta_insumos.merma_pct IS
  'Cuanto de este material se pierde en el proceso, en por ciento. Para surtir 100 kg netos con 3% de merma hay que sacar 103.09 del almacen (100/0.97), no 103.';

COMMENT ON COLUMN receta_insumos.es_opcional IS
  'TRUE cuando el insumo puede faltar sin que la receta deje de ser esa: un colorante, un aditivo. El simulador avisa si no esta, pero no se detiene.';

CREATE INDEX IF NOT EXISTS idx_insumo_version
  ON receta_insumos (version_id, orden);

CREATE INDEX IF NOT EXISTS idx_insumo_producto
  ON receta_insumos (company_id, product_id);

-- Un insumo no se repite dentro de la misma version: si lleva dos veces el
-- mismo material, es una sola linea con la suma. Si no, al convertir y costear
-- se cuenta dos veces sin que se vea.
CREATE UNIQUE INDEX IF NOT EXISTS idx_insumo_unico
  ON receta_insumos (version_id, product_id);

-- ---------------------------------------------------------------------------
-- 4. SALIDAS — que sale
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS receta_salidas (
  id              UUID          PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id      UUID          NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  version_id      UUID          NOT NULL REFERENCES receta_versiones(id) ON DELETE CASCADE,
  product_id      UUID          NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  tipo            VARCHAR(12)   NOT NULL,
  cantidad        NUMERIC(18,6) NOT NULL,
  unidad          VARCHAR(8)    NOT NULL REFERENCES unidades_medida(codigo),
  valor_unitario  NUMERIC(18,6),
  orden           INTEGER       NOT NULL DEFAULT 0,
  notas           TEXT,
  CONSTRAINT salida_tipo_valido CHECK (tipo IN ('PRINCIPAL','SUBPRODUCTO','RECUPERABLE')),
  CONSTRAINT salida_cantidad_positiva CHECK (cantidad > 0),
  CONSTRAINT salida_valor_no_negativo CHECK (valor_unitario IS NULL OR valor_unitario >= 0)
);

COMMENT ON TABLE receta_salidas IS
  'Lo que sale de fabricar. PRINCIPAL es el producto; SUBPRODUCTO es algo vendible que sale de paso; RECUPERABLE es material que vuelve al almacen -la rebaba del tornillo, el recorte de la pelicula-.';

COMMENT ON COLUMN receta_salidas.valor_unitario IS
  'Solo para RECUPERABLE y SUBPRODUCTO: a cuanto se valua lo que sale. Ese importe se RESTA del costo antes de repartirlo entre las piezas buenas, porque no lo pagaron ellas. En NULL se valua en cero y el aviso lo dice.';

CREATE INDEX IF NOT EXISTS idx_salida_version
  ON receta_salidas (version_id, orden);

-- Exactamente una salida PRINCIPAL por version. Sin ella no hay entre que
-- dividir el costo; con dos, el unitario depende de cual lea la consulta.
CREATE UNIQUE INDEX IF NOT EXISTS idx_salida_una_principal
  ON receta_salidas (version_id) WHERE tipo = 'PRINCIPAL';

-- ---------------------------------------------------------------------------
-- 5. OPERACIONES — por donde pasa
--
--    Los tiempos se capturan desde ya porque se saben al escribir la receta.
--    El centro de costo y la tarifa llegan en la fase 3; hasta entonces estas
--    filas no cuestan nada y el simulador lo dice.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS receta_operaciones (
  id               UUID          PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id       UUID          NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  version_id       UUID          NOT NULL REFERENCES receta_versiones(id) ON DELETE CASCADE,
  secuencia        INTEGER       NOT NULL,
  nombre           TEXT          NOT NULL,
  minutos_maquina  NUMERIC(12,4) NOT NULL DEFAULT 0,
  minutos_hombre   NUMERIC(12,4) NOT NULL DEFAULT 0,
  centro_costo_id  UUID,
  notas            TEXT,
  CONSTRAINT operacion_minutos_no_negativos CHECK (
    minutos_maquina >= 0 AND minutos_hombre >= 0)
);

COMMENT ON TABLE receta_operaciones IS
  'Las etapas y sus tiempos, para el lote base. El centro de costo queda NULL hasta la fase 3: hasta que existan los recursos y sus tarifas, estos minutos no cuestan nada y el simulador lo advierte.';

COMMENT ON COLUMN receta_operaciones.minutos_maquina IS
  'Minutos de maquina para EL LOTE BASE, no por pieza. Se escala igual que los insumos.';

COMMENT ON COLUMN receta_operaciones.centro_costo_id IS
  'FASE 3. Sin FK todavia porque la tabla centros_costo no existe: se añadira la restriccion cuando llegue, para no dejar aqui una referencia a una tabla fantasma.';

CREATE UNIQUE INDEX IF NOT EXISTS idx_operacion_secuencia
  ON receta_operaciones (version_id, secuencia);
