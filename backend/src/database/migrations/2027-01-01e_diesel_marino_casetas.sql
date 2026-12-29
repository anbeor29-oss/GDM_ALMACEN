-- ═══════════════════════════════════════════════════════════════════════════
-- DIESEL MARINO Y DATOS DEL AVISO DE CASETAS
--
-- 1. Diesel marino (LIF 2026 y 2027, art. 20, apartado A, fr. I, segundo parrafo;
--    RMF 2026, regla 9.1.2):
--    - Nuevo destino MARINO en el perfil y en la asignacion por renglon.
--    - fiscal_embarcaciones: los datos que pide el aviso de la fr. II de la regla
--      (nombre, matricula, eslora y tonelaje, capacidad de carga de combustible y
--      consumo promedio en millas nauticas por litro).
--    - fiscal_embarcacion_millas: millas nauticas recorridas en el mes, para el
--      informe trimestral de la fr. III.
--    - fiscal_diesel_asignacion.embarcacion_id: a que embarcacion se cargo el diesel.
-- 2. Casetas (fr. V; RMF 2026, regla 9.1.8-I): fiscal_vehiculos_casetas guarda el
--    inventario del aviso de marzo (denominacion tecnica y comercial, capacidad,
--    modelo, numero de control o serie y placa, altas y bajas). Puede ligarse a un
--    vehiculo de Carta Porte, pero no lo exige: el transporte de pasajeros no
--    timbra Carta Porte.
-- Sin cifras fiscales: los datos los captura cada empresa.
--
-- REVERSION:
--   UPDATE fiscal_diesel_asignacion SET destino='MAQUINARIA' WHERE destino='MARINO';
--   UPDATE fiscal_diesel_perfil SET destino_omision='MAQUINARIA' WHERE destino_omision='MARINO';
--   ALTER TABLE fiscal_diesel_asignacion DROP COLUMN IF EXISTS embarcacion_id;
--   ALTER TABLE fiscal_diesel_asignacion DROP CONSTRAINT IF EXISTS fiscal_diesel_asignacion_destino_check;
--   ALTER TABLE fiscal_diesel_asignacion ADD CONSTRAINT fiscal_diesel_asignacion_destino_check
--     CHECK (destino IN ('TRANSPORTE','MAQUINARIA','AGROPECUARIO','NO_APLICA'));
--   ALTER TABLE fiscal_diesel_perfil DROP CONSTRAINT IF EXISTS fiscal_diesel_perfil_destino_omision_check;
--   ALTER TABLE fiscal_diesel_perfil ADD CONSTRAINT fiscal_diesel_perfil_destino_omision_check
--     CHECK (destino_omision IN ('TRANSPORTE','MAQUINARIA','AGROPECUARIO','NO_APLICA'));
--   DROP TABLE IF EXISTS fiscal_embarcacion_millas;
--   DROP TABLE IF EXISTS fiscal_embarcaciones;
--   DROP TABLE IF EXISTS fiscal_vehiculos_casetas;
--   DELETE FROM schema_migrations WHERE filename = '2027-01-01e_diesel_marino_casetas.sql';
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE fiscal_diesel_perfil DROP CONSTRAINT IF EXISTS fiscal_diesel_perfil_destino_omision_check;
ALTER TABLE fiscal_diesel_perfil ADD CONSTRAINT fiscal_diesel_perfil_destino_omision_check
  CHECK (destino_omision IN ('TRANSPORTE','MAQUINARIA','AGROPECUARIO','MARINO','NO_APLICA'));

ALTER TABLE fiscal_diesel_asignacion DROP CONSTRAINT IF EXISTS fiscal_diesel_asignacion_destino_check;
ALTER TABLE fiscal_diesel_asignacion ADD CONSTRAINT fiscal_diesel_asignacion_destino_check
  CHECK (destino IN ('TRANSPORTE','MAQUINARIA','AGROPECUARIO','MARINO','NO_APLICA'));

-- ── Embarcaciones (regla 9.1.2, fr. II, incisos a) a e)) ────────────────────
CREATE TABLE IF NOT EXISTS fiscal_embarcaciones (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id               UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  nombre                   VARCHAR(120) NOT NULL,
  matricula                VARCHAR(40)  NOT NULL,
  eslora_m                 NUMERIC(8,2)  CHECK (eslora_m IS NULL OR eslora_m > 0),
  tonelaje                 NUMERIC(12,2) CHECK (tonelaje IS NULL OR tonelaje > 0),
  capacidad_combustible_l  NUMERIC(12,2) CHECK (capacidad_combustible_l IS NULL OR capacidad_combustible_l > 0),
  consumo_mn_por_litro     NUMERIC(10,4) CHECK (consumo_mn_por_litro IS NULL OR consumo_mn_por_litro > 0),
  -- Adquirida durante el ejercicio: el aviso va dentro de los 30 dias siguientes (regla 9.1.2-II).
  fecha_adquisicion        DATE,
  fecha_baja               DATE,
  notas                    VARCHAR(300),
  created_by               UUID,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at               TIMESTAMPTZ,
  CHECK (fecha_baja IS NULL OR fecha_adquisicion IS NULL OR fecha_baja >= fecha_adquisicion)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_fiscal_embarcacion_matricula
  ON fiscal_embarcaciones (company_id, upper(matricula)) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_fiscal_embarcaciones_company ON fiscal_embarcaciones (company_id) WHERE deleted_at IS NULL;

-- ── Millas nauticas del mes (regla 9.1.2, fr. III, inciso b)) ───────────────
CREATE TABLE IF NOT EXISTS fiscal_embarcacion_millas (
  company_id      UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  embarcacion_id  UUID NOT NULL REFERENCES fiscal_embarcaciones(id) ON DELETE CASCADE,
  anio            INT  NOT NULL CHECK (anio BETWEEN 2000 AND 2100),
  mes             INT  NOT NULL CHECK (mes BETWEEN 1 AND 12),
  millas          NUMERIC(12,2) NOT NULL CHECK (millas >= 0),
  updated_by      UUID,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (embarcacion_id, anio, mes)
);
CREATE INDEX IF NOT EXISTS ix_fiscal_emb_millas_company ON fiscal_embarcacion_millas (company_id, anio);

ALTER TABLE fiscal_diesel_asignacion
  ADD COLUMN IF NOT EXISTS embarcacion_id UUID REFERENCES fiscal_embarcaciones(id) ON DELETE SET NULL;

-- ── Inventario del aviso de casetas (regla 9.1.8, fr. I, incisos a) a d)) ───
CREATE TABLE IF NOT EXISTS fiscal_vehiculos_casetas (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id        UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  cp_vehiculo_id    UUID REFERENCES cp_vehiculos(id) ON DELETE SET NULL,
  nombre_tecnico    VARCHAR(120) NOT NULL,
  nombre_comercial  VARCHAR(120),
  capacidad         NUMERIC(12,2) CHECK (capacidad IS NULL OR capacidad > 0),
  capacidad_unidad  VARCHAR(10) CHECK (capacidad_unidad IS NULL OR capacidad_unidad IN ('TONELADAS','PASAJEROS')),
  modelo            INT CHECK (modelo IS NULL OR modelo BETWEEN 1950 AND 2100),
  num_inventario    VARCHAR(40),
  num_serie         VARCHAR(40),
  placa             VARCHAR(15),
  fecha_alta        DATE,
  fecha_baja        DATE,
  notas             VARCHAR(300),
  created_by        UUID,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at        TIMESTAMPTZ,
  CHECK (fecha_baja IS NULL OR fecha_alta IS NULL OR fecha_baja >= fecha_alta)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_fiscal_veh_casetas_cp
  ON fiscal_vehiculos_casetas (company_id, cp_vehiculo_id) WHERE cp_vehiculo_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_fiscal_veh_casetas_company ON fiscal_vehiculos_casetas (company_id) WHERE deleted_at IS NULL;
