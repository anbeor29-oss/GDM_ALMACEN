-- ═══════════════════════════════════════════════════════════════════════════
-- ACREDITAMIENTO DEL IEPS DEL DIESEL (LIF 2026 y 2027, art. 20, apartado A)
--
-- Las compras de diesel salen de los XML recibidos (cfdi_recibidos); el monto
-- se calcula al leer, con la cuota disminuida APROBADA del acuerdo semanal
-- (fiscal_estimulo_combustible). Aqui solo se guardan las DECISIONES de la
-- empresa: a que se destina el diesel por omision, si es parte relacionada, y
-- la asignacion renglon por renglon (destino y unidad). Sin cifras fiscales.
--
-- REVERSION:
--   DROP TABLE IF EXISTS fiscal_diesel_asignacion;
--   DROP TABLE IF EXISTS fiscal_diesel_perfil;
--   DELETE FROM schema_migrations WHERE filename = '2026-12-30a_estimulo_diesel.sql';
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS fiscal_diesel_perfil (
  company_id          UUID PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  -- A que se destina el diesel si el renglon no dice otra cosa.
  destino_omision     VARCHAR(12) NOT NULL DEFAULT 'TRANSPORTE'
                        CHECK (destino_omision IN ('TRANSPORTE','MAQUINARIA','NO_APLICA')),
  -- LIF 20-A-I y IV: no aplica a partes relacionadas (art. 179 LISR). Lo declara la empresa.
  parte_relacionada   BOOLEAN NOT NULL DEFAULT false,
  updated_by          UUID,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fiscal_diesel_asignacion (
  company_id  UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  uuid        VARCHAR(36) NOT NULL,
  concepto    INT NOT NULL CHECK (concepto >= 0),        -- posicion del concepto en el XML
  destino     VARCHAR(12) NOT NULL CHECK (destino IN ('TRANSPORTE','MAQUINARIA','NO_APLICA')),
  unidad      VARCHAR(80),                                -- vehiculo o maquina (texto libre o alias)
  nota        VARCHAR(300),
  updated_by  UUID,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (company_id, uuid, concepto)
);
