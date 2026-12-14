-- ============================================================================
-- MOTOR ANTIDUPLICADOS DE PÓLIZAS — bitácora de intentos
-- 14/12/2026
--
-- EL PROBLEMA
-- Una misma operación económica se puede contabilizar dos veces, y cada vez
-- por un camino distinto: el motor desde el XML, una póliza manual, un
-- respaldo de CONTPAQi, uno de Contalink, la reconstrucción de un ejercicio
-- viejo. Cada camino miraba (o no) sus propias defensas.
--
-- Lo que YA existía y sigue siendo la garantía dura:
--   · ux_journal_origen_uuid — UNIQUE (company_id, origen_uuid). Es la red que
--     de verdad impide el renglón repetido, incluso con dos usuarios a la vez.
--   · cfdiYaContabilizado()  — las tres vías por las que un CFDI puede tener
--     póliza (origen_uuid, journal_lines.uuid_cfdi, journal_entry_cfdi).
--
-- Lo que FALTABA, y es lo que agrega esta migración: dejar CONSTANCIA. Cuando
-- el sistema frena un duplicado no queda rastro de que pasó, así que nadie
-- puede revisar después qué se intentó meter dos veces, desde dónde ni quién.
-- Sin esa bitácora, un respaldo que se importa tres veces se ve igual que uno
-- que se importó bien.
--
-- LO QUE NO HACE
-- No borra, no fusiona y no corrige pólizas históricas. Un duplicado que ya
-- está asentado se revisa y se cancela a mano, con su póliza de reversa: la
-- contabilidad no se reescribe hacia atrás.
-- ============================================================================

CREATE TABLE IF NOT EXISTS poliza_duplicados_log (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,

  -- QUÉ SE INTENTÓ CONTABILIZAR
  evento          VARCHAR(20)  NOT NULL,   -- VENTA, COMPRA, COBRO, PAGO, NOTA_CREDITO…
  uuid_cfdi       VARCHAR(40),             -- el UUID fiscal, cuando lo hay
  origen_uuid     VARCHAR(80),             -- la llave de idempotencia (evento + uuid)
  fecha           DATE,
  total           NUMERIC(18,2),
  rfc_emisor      VARCHAR(13),
  rfc_receptor    VARCHAR(13),
  serie           VARCHAR(25),
  folio           VARCHAR(40),

  -- CÓMO SE DETECTÓ
  nivel           SMALLINT NOT NULL,       -- 1 exacto · 2 datos fiscales · 3 económico
  bloqueado       BOOLEAN  NOT NULL,       -- ¿se impidió, o sólo se avisó?
  motivo          TEXT     NOT NULL,

  -- CONTRA QUÉ EMPATÓ
  poliza_id       UUID REFERENCES journal_entries(id) ON DELETE SET NULL,
  poliza_folio    INTEGER,
  poliza_tipo     VARCHAR(20),
  poliza_fecha    DATE,

  -- DE DÓNDE VINO EL INTENTO
  origen          VARCHAR(30),             -- CFDI, MANUAL, CONTPAQI, CTLK, BANCO…
  user_id         UUID REFERENCES users(id) ON DELETE SET NULL,
  user_email      VARCHAR(160),
  created_at      TIMESTAMP NOT NULL DEFAULT NOW()
);

-- La consulta normal es «qué intentos hubo en esta empresa, lo más reciente
-- arriba». El índice la cubre entera.
CREATE INDEX IF NOT EXISTS ix_dup_log_empresa_fecha
  ON poliza_duplicados_log (company_id, created_at DESC);

-- Y la otra: «¿qué pasó con ESTE comprobante?».
CREATE INDEX IF NOT EXISTS ix_dup_log_uuid
  ON poliza_duplicados_log (company_id, uuid_cfdi)
  WHERE uuid_cfdi IS NOT NULL;

COMMENT ON TABLE poliza_duplicados_log IS
  'Intentos de contabilizar dos veces la misma operación. Sólo registro: no altera pólizas.';
COMMENT ON COLUMN poliza_duplicados_log.nivel IS
  '1 = mismo evento y mismo UUID (se bloquea). 2 = mismos datos fiscales sin UUID (se avisa). 3 = coincidencia económica (se avisa).';
COMMENT ON COLUMN poliza_duplicados_log.bloqueado IS
  'TRUE = no se creó la póliza. FALSE = se avisó y la decisión quedó en manos de quien captura.';
