-- ═══════════════════════════════════════════════════════════════════════════
-- DIESEL AGROPECUARIO (LIF 2026 y 2027, art. 20, apartado A, fr. II num. 2 y fr. III)
--
-- El diesel que se usa en actividades agropecuarias o silvicolas se acredita con
-- el FACTOR 0.355 sobre el precio con IVA (sin el IEPS del art. 2o.-A), o bien la
-- persona moral del art. 74 LISR puede pedir su DEVOLUCION trimestral (fr. III).
--  - Nuevo destino AGROPECUARIO en el perfil y en la asignacion por renglon.
--  - Perfil: si se dedica exclusivamente a esas actividades (art. 74 LISR, parrafo
--    sexto), si acredita o pide devolucion, y cuantos socios tiene (topes de la fr. III).
-- Sin cifras fiscales: el factor y los topes viven en el codigo con su fuente.
--
-- REVERSION:
--   UPDATE fiscal_diesel_asignacion SET destino='MAQUINARIA' WHERE destino='AGROPECUARIO';
--   UPDATE fiscal_diesel_perfil SET destino_omision='MAQUINARIA' WHERE destino_omision='AGROPECUARIO';
--   ALTER TABLE fiscal_diesel_asignacion DROP CONSTRAINT IF EXISTS fiscal_diesel_asignacion_destino_check;
--   ALTER TABLE fiscal_diesel_asignacion ADD CONSTRAINT fiscal_diesel_asignacion_destino_check
--     CHECK (destino IN ('TRANSPORTE','MAQUINARIA','NO_APLICA'));
--   ALTER TABLE fiscal_diesel_perfil DROP CONSTRAINT IF EXISTS fiscal_diesel_perfil_destino_omision_check;
--   ALTER TABLE fiscal_diesel_perfil ADD CONSTRAINT fiscal_diesel_perfil_destino_omision_check
--     CHECK (destino_omision IN ('TRANSPORTE','MAQUINARIA','NO_APLICA'));
--   ALTER TABLE fiscal_diesel_perfil DROP COLUMN IF EXISTS agro_exclusivo,
--     DROP COLUMN IF EXISTS agro_modalidad, DROP COLUMN IF EXISTS agro_socios;
--   DELETE FROM schema_migrations WHERE filename = '2026-12-30c_estimulo_agro.sql';
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE fiscal_diesel_perfil DROP CONSTRAINT IF EXISTS fiscal_diesel_perfil_destino_omision_check;
ALTER TABLE fiscal_diesel_perfil ADD CONSTRAINT fiscal_diesel_perfil_destino_omision_check
  CHECK (destino_omision IN ('TRANSPORTE','MAQUINARIA','AGROPECUARIO','NO_APLICA'));

ALTER TABLE fiscal_diesel_asignacion DROP CONSTRAINT IF EXISTS fiscal_diesel_asignacion_destino_check;
ALTER TABLE fiscal_diesel_asignacion ADD CONSTRAINT fiscal_diesel_asignacion_destino_check
  CHECK (destino IN ('TRANSPORTE','MAQUINARIA','AGROPECUARIO','NO_APLICA'));

-- NULL = la empresa no lo ha dicho.
ALTER TABLE fiscal_diesel_perfil ADD COLUMN IF NOT EXISTS agro_exclusivo BOOLEAN;
ALTER TABLE fiscal_diesel_perfil ADD COLUMN IF NOT EXISTS agro_modalidad VARCHAR(14) NOT NULL DEFAULT 'ACREDITAMIENTO';
ALTER TABLE fiscal_diesel_perfil DROP CONSTRAINT IF EXISTS fiscal_diesel_perfil_agro_modalidad_check;
ALTER TABLE fiscal_diesel_perfil ADD CONSTRAINT fiscal_diesel_perfil_agro_modalidad_check
  CHECK (agro_modalidad IN ('ACREDITAMIENTO','DEVOLUCION'));
ALTER TABLE fiscal_diesel_perfil ADD COLUMN IF NOT EXISTS agro_socios INT;
ALTER TABLE fiscal_diesel_perfil DROP CONSTRAINT IF EXISTS fiscal_diesel_perfil_agro_socios_check;
ALTER TABLE fiscal_diesel_perfil ADD CONSTRAINT fiscal_diesel_perfil_agro_socios_check
  CHECK (agro_socios IS NULL OR agro_socios BETWEEN 1 AND 100000);
