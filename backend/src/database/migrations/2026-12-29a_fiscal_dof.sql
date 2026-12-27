-- ═══════════════════════════════════════════════════════════════════════════
-- PUBLICACIONES DEL DOF: estimulo fiscal a combustibles y cuotas IEPS anuales
--
-- Plan: docs/PLAN_INDICADORES_DIESEL.md. Decidido con el usuario el 28/12/2026
-- (las seis recomendaciones del plan):
--   P1 historico 2026 por importacion manual, todo entra PENDIENTE
--   P2 consulta diaria 08:30 hora de Mexico, editable en Super Admin
--   P3 v1 = los tres combustibles del acuerdo semanal nacional + cuotas anuales;
--      los acuerdos de region fronteriza se guardan pero NO se extraen
--   P4 consulta con el modulo de contabilidad; aprobar es solo SUPER_ADMIN
--   P5 la UMA no cambia de vigencia en el motor de nomina
--   P6 traslapes por trigger (no btree_gist)
--
-- NADA SE PUBLICA SOLO. El robot detecta, extrae y deja PENDIENTE; una persona
-- aprueba. Un error del portal nunca se convierte en un dato.
--
-- Todo es aditivo. REVERSION (a mano, solo si hace falta):
--   DROP TRIGGER IF EXISTS trg_estimulo_traslape ON fiscal_estimulo_combustible;
--   DROP TRIGGER IF EXISTS trg_cuota_traslape ON fiscal_ieps_cuota_combustible;
--   DROP FUNCTION IF EXISTS fiscal_estimulo_sin_traslape();
--   DROP FUNCTION IF EXISTS fiscal_cuota_sin_traslape();
--   DROP TABLE IF EXISTS fiscal_dof_auditoria, fiscal_estimulo_combustible,
--     fiscal_ieps_cuota_combustible, fiscal_dof_publicacion, fiscal_dof_corrida,
--     fiscal_dof_config;
--   DELETE FROM schema_migrations WHERE filename = '2026-12-29a_fiscal_dof.sql';
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS fiscal_dof_config (
  id          INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  activo      BOOLEAN NOT NULL DEFAULT true,
  hora        TEXT NOT NULL DEFAULT '08:30' CHECK (hora ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  dias_atras  INT NOT NULL DEFAULT 7 CHECK (dias_atras BETWEEN 0 AND 31),
  updated_by  UUID,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO fiscal_dof_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS fiscal_dof_corrida (
  id                        UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  origen                    VARCHAR(10) NOT NULL CHECK (origen IN ('CRON','MANUAL','HISTORICO','ENSAYO')),
  usuario_id                UUID,
  iniciada_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  terminada_at              TIMESTAMPTZ,
  desde                     DATE,
  hasta                     DATE,
  resultado                 VARCHAR(20) NOT NULL DEFAULT 'EN_CURSO'
                              CHECK (resultado IN ('EN_CURSO','OK','SIN_NOVEDAD','ERROR_FUENTE','ERROR_EXTRACCION','PARCIAL')),
  publicaciones_detectadas  INT NOT NULL DEFAULT 0,
  registros_nuevos          INT NOT NULL DEFAULT 0,
  duplicados                INT NOT NULL DEFAULT 0,
  detalle                   TEXT
);
CREATE INDEX IF NOT EXISTS idx_dof_corrida_fecha ON fiscal_dof_corrida (iniciada_at DESC);

CREATE TABLE IF NOT EXISTS fiscal_dof_publicacion (
  id                 UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  dof_codigo         BIGINT NOT NULL UNIQUE,
  fecha_dof          DATE NOT NULL,
  edicion            VARCHAR(5),
  titulo             TEXT NOT NULL,
  organismo          TEXT,
  tipo               VARCHAR(20) NOT NULL
                       CHECK (tipo IN ('ESTIMULO_SEMANAL','CUOTAS_IEPS_ANUAL','FRONTERA_NORTE','FRONTERA_SUR','OTRO')),
  url_dof            TEXT NOT NULL,
  url_sidof          TEXT NOT NULL,
  contenido_html     TEXT,
  contenido_sha256   CHAR(64),
  estado_extraccion  VARCHAR(12) NOT NULL DEFAULT 'PENDIENTE'
                       CHECK (estado_extraccion IN ('PENDIENTE','EXTRAIDO','ERROR','NO_APLICA')),
  error              TEXT,
  avisos             JSONB NOT NULL DEFAULT '[]'::jsonb,
  es_prueba          BOOLEAN NOT NULL DEFAULT false,
  corrida_id         UUID REFERENCES fiscal_dof_corrida(id) ON DELETE SET NULL,
  detectado_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_dof_pub_fecha ON fiscal_dof_publicacion (fecha_dof DESC);

-- El acuerdo semanal: un renglon por combustible y por publicacion.
-- Porcentaje en ESCALA 0-100, como lo publica el DOF. La cuota IEPS anual NO
-- se copia aqui: se lee de fiscal_ieps_cuota_combustible (aprobada) al consultar.
CREATE TABLE IF NOT EXISTS fiscal_estimulo_combustible (
  id                       UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  publicacion_id           UUID NOT NULL REFERENCES fiscal_dof_publicacion(id) ON DELETE RESTRICT,
  ejercicio                INT NOT NULL,
  combustible              VARCHAR(30) NOT NULL
                             CHECK (combustible IN ('DIESEL','GASOLINA_MENOR_91','GASOLINA_MAYOR_IGUAL_91')),
  combustible_dof          TEXT NOT NULL,
  fecha_inicio             DATE NOT NULL,
  fecha_fin                DATE NOT NULL,
  porcentaje_estimulo      NUMERIC(9,4)  NOT NULL CHECK (porcentaje_estimulo BETWEEN 0 AND 100),
  estimulo_por_litro       NUMERIC(14,6) NOT NULL CHECK (estimulo_por_litro >= 0),
  cuota_disminuida         NUMERIC(14,6) NOT NULL CHECK (cuota_disminuida >= 0),
  estimulo_complementario  NUMERIC(14,6) NOT NULL DEFAULT 0 CHECK (estimulo_complementario >= 0),
  numero_acuerdo           VARCHAR(100) NOT NULL,
  fecha_publicacion        DATE NOT NULL,
  url_fuente               TEXT NOT NULL,
  estado_validacion        VARCHAR(12) NOT NULL DEFAULT 'PENDIENTE'
                             CHECK (estado_validacion IN ('PENDIENTE','APROBADO','RECHAZADO','SUSTITUIDO')),
  version                  INT NOT NULL DEFAULT 1 CHECK (version >= 1),
  sustituye_a              UUID REFERENCES fiscal_estimulo_combustible(id) ON DELETE RESTRICT,
  avisos_validacion        JSONB NOT NULL DEFAULT '[]'::jsonb,
  es_prueba                BOOLEAN NOT NULL DEFAULT false,
  aprobado_por             UUID,
  aprobado_at              TIMESTAMPTZ,
  created_by               UUID,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (fecha_fin >= fecha_inicio),
  CHECK (estado_validacion <> 'APROBADO' OR (aprobado_por IS NOT NULL AND aprobado_at IS NOT NULL)),
  UNIQUE (numero_acuerdo, combustible, fecha_inicio, fecha_fin, version)
);
CREATE INDEX IF NOT EXISTS idx_estimulo_vigencia
  ON fiscal_estimulo_combustible (combustible, fecha_inicio, fecha_fin)
  WHERE estado_validacion = 'APROBADO';
CREATE INDEX IF NOT EXISTS idx_estimulo_estado ON fiscal_estimulo_combustible (estado_validacion, fecha_inicio DESC);
CREATE INDEX IF NOT EXISTS idx_estimulo_publicacion ON fiscal_estimulo_combustible (publicacion_id);

-- Cuotas IEPS de combustibles automotrices (Art. 2o., fr. I, inciso D LIEPS),
-- del acuerdo anual. Mismo flujo: se detecta, se extrae, queda PENDIENTE.
CREATE TABLE IF NOT EXISTS fiscal_ieps_cuota_combustible (
  id                 UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  publicacion_id     UUID NOT NULL REFERENCES fiscal_dof_publicacion(id) ON DELETE RESTRICT,
  anio               INT NOT NULL,
  combustible        VARCHAR(30) NOT NULL
                       CHECK (combustible IN ('DIESEL','GASOLINA_MENOR_91','GASOLINA_MAYOR_IGUAL_91','NO_FOSILES')),
  combustible_dof    TEXT NOT NULL,
  cuota              NUMERIC(14,6) NOT NULL CHECK (cuota >= 0),
  unidad             TEXT NOT NULL DEFAULT 'MXN/L',
  vigente_desde      DATE NOT NULL,
  numero_acuerdo     TEXT NOT NULL,
  fecha_publicacion  DATE NOT NULL,
  url_fuente         TEXT NOT NULL,
  estado_validacion  VARCHAR(12) NOT NULL DEFAULT 'PENDIENTE'
                       CHECK (estado_validacion IN ('PENDIENTE','APROBADO','RECHAZADO','SUSTITUIDO')),
  version            INT NOT NULL DEFAULT 1,
  sustituye_a        UUID REFERENCES fiscal_ieps_cuota_combustible(id) ON DELETE RESTRICT,
  avisos_validacion  JSONB NOT NULL DEFAULT '[]'::jsonb,
  es_prueba          BOOLEAN NOT NULL DEFAULT false,
  aprobado_por       UUID,
  aprobado_at        TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (estado_validacion <> 'APROBADO' OR (aprobado_por IS NOT NULL AND aprobado_at IS NOT NULL)),
  UNIQUE (anio, combustible, vigente_desde, version)
);
CREATE INDEX IF NOT EXISTS idx_cuota_vigente
  ON fiscal_ieps_cuota_combustible (combustible, vigente_desde DESC)
  WHERE estado_validacion = 'APROBADO';

-- Bitacora de cada cambio de estado o de valor. Una correccion, un rechazo o
-- una sustitucion sin justificacion no entra.
CREATE TABLE IF NOT EXISTS fiscal_dof_auditoria (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tabla           VARCHAR(10) NOT NULL CHECK (tabla IN ('ESTIMULO','CUOTA')),
  registro_id     UUID NOT NULL,
  accion          VARCHAR(12) NOT NULL
                    CHECK (accion IN ('CREADO','CORREGIDO','APROBADO','RECHAZADO','SUSTITUIDO')),
  campo           TEXT,
  valor_anterior  TEXT,
  valor_nuevo     TEXT,
  justificacion   TEXT,
  usuario_id      UUID,
  at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (accion NOT IN ('CORREGIDO','RECHAZADO','SUSTITUIDO') OR length(trim(coalesce(justificacion,''))) > 0)
);
CREATE INDEX IF NOT EXISTS idx_dof_auditoria_registro ON fiscal_dof_auditoria (registro_id, at);

-- Traslapes: dos registros APROBADOS del mismo combustible no pueden cubrir el
-- mismo dia. Trigger y no EXCLUDE USING gist: no pide la extension btree_gist.
-- Se toma un candado por combustible para que dos aprobaciones simultaneas no
-- pasen las dos.
CREATE OR REPLACE FUNCTION fiscal_estimulo_sin_traslape() RETURNS trigger AS $$
DECLARE choque RECORD;
BEGIN
  IF NEW.estado_validacion <> 'APROBADO' THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('fiscal_estimulo:' || NEW.combustible));
  SELECT id, numero_acuerdo, fecha_inicio, fecha_fin INTO choque
    FROM fiscal_estimulo_combustible
   WHERE combustible = NEW.combustible
     AND estado_validacion = 'APROBADO'
     AND id <> NEW.id
     AND es_prueba = NEW.es_prueba
     AND fecha_inicio <= NEW.fecha_fin AND fecha_fin >= NEW.fecha_inicio
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'TRASLAPE: el acuerdo % ya cubre del % al % para %',
      choque.numero_acuerdo, to_char(choque.fecha_inicio,'DD/MM/YYYY'),
      to_char(choque.fecha_fin,'DD/MM/YYYY'), NEW.combustible
      USING ERRCODE = 'exclusion_violation';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_estimulo_traslape ON fiscal_estimulo_combustible;
CREATE TRIGGER trg_estimulo_traslape
  BEFORE INSERT OR UPDATE OF estado_validacion, fecha_inicio, fecha_fin, combustible
  ON fiscal_estimulo_combustible
  FOR EACH ROW EXECUTE FUNCTION fiscal_estimulo_sin_traslape();

-- Cuotas anuales: una sola aprobada por combustible y fecha de inicio.
CREATE OR REPLACE FUNCTION fiscal_cuota_sin_traslape() RETURNS trigger AS $$
BEGIN
  IF NEW.estado_validacion <> 'APROBADO' THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('fiscal_cuota:' || NEW.combustible));
  IF EXISTS (SELECT 1 FROM fiscal_ieps_cuota_combustible
              WHERE combustible = NEW.combustible AND vigente_desde = NEW.vigente_desde
                AND estado_validacion = 'APROBADO' AND id <> NEW.id AND es_prueba = NEW.es_prueba) THEN
    RAISE EXCEPTION 'TRASLAPE: ya hay una cuota aprobada de % desde %', NEW.combustible,
      to_char(NEW.vigente_desde,'DD/MM/YYYY') USING ERRCODE = 'exclusion_violation';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_cuota_traslape ON fiscal_ieps_cuota_combustible;
CREATE TRIGGER trg_cuota_traslape
  BEFORE INSERT OR UPDATE OF estado_validacion, vigente_desde, combustible
  ON fiscal_ieps_cuota_combustible
  FOR EACH ROW EXECUTE FUNCTION fiscal_cuota_sin_traslape();
