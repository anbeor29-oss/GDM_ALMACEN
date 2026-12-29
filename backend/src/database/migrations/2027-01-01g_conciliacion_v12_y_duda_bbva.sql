-- ═══════════════════════════════════════════════════════════════════════════
-- CONCILIACIÓN BANCARIA V1.2 (§5, §6, §8) y el «lado dudoso» de BBVA
--
-- §5 Comisiones: patrones configurables por empresa (sólo SUGIEREN) y la marca de
--    documentación pendiente cuando la comisión se registra sin CFDI.
-- §8 Auditoría: cada conciliación (y cada reversión) deja un renglón con método,
--    VERSIÓN DEL ALGORITMO, criterios, fechas, importes y RFC de los dos lados,
--    usuario y hora. Deshacer no borra el historial: agrega la reversión que
--    apunta a la conciliación que deshizo.
-- BBVA: el lector marca `duda` cuando el PDF no imprime si es cargo o abono y el
--    saldo no alcanza a decidirlo. Se perdía al guardar; ahora se guarda, y quien
--    lo revisa lo confirma o lo voltea (con el recálculo del saldo).
--
-- Todo es aditivo.
--
-- REVERSION:
--   DROP TABLE IF EXISTS bancos_conciliacion_historial;
--   ALTER TABLE bancos_movimientos DROP COLUMN IF EXISTS doc_pendiente,
--     DROP COLUMN IF EXISTS concil_metodo, DROP COLUMN IF EXISTS concil_algoritmo,
--     DROP COLUMN IF EXISTS duda, DROP COLUMN IF EXISTS duda_resuelta_por,
--     DROP COLUMN IF EXISTS duda_resuelta_at, DROP COLUMN IF EXISTS duda_volteado;
--   ALTER TABLE bancos_config DROP COLUMN IF EXISTS patrones_comision;
--   DELETE FROM schema_migrations WHERE filename = '2027-01-01g_conciliacion_v12_y_duda_bbva.sql';
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE bancos_config
  ADD COLUMN IF NOT EXISTS patrones_comision TEXT[];
COMMENT ON COLUMN bancos_config.patrones_comision IS
  'Textos que, si aparecen en el concepto del banco, SUGIEREN que es comisión. NULL = los de fábrica. Nunca registran solos una póliza.';

ALTER TABLE bancos_movimientos
  ADD COLUMN IF NOT EXISTS doc_pendiente     BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS concil_metodo     VARCHAR(24),
  ADD COLUMN IF NOT EXISTS concil_algoritmo  VARCHAR(40),
  ADD COLUMN IF NOT EXISTS duda              BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS duda_volteado     BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS duda_resuelta_por UUID,
  ADD COLUMN IF NOT EXISTS duda_resuelta_at  TIMESTAMPTZ;

COMMENT ON COLUMN bancos_movimientos.doc_pendiente IS
  'Registrado sin CFDI de soporte (comisión del banco sin XML localizado): la documentación queda pendiente.';
COMMENT ON COLUMN bancos_movimientos.duda IS
  'El PDF no dijo si es cargo o abono y el saldo no alcanzó a decidirlo (lector BBVA OPER/LIQ). Se quita al confirmarlo o voltearlo.';

CREATE INDEX IF NOT EXISTS ix_bancos_mov_duda
  ON bancos_movimientos (company_id, estado_id) WHERE duda;

CREATE TABLE IF NOT EXISTS bancos_conciliacion_historial (
  id               BIGSERIAL PRIMARY KEY,
  company_id       UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  cuenta_id        UUID,
  movimiento_id    UUID,                       -- sin FK: el historial sobrevive al borrado del estado
  accion           VARCHAR(16) NOT NULL CHECK (accion IN ('CONCILIAR','DESHACER','REGISTRAR','DESREGISTRAR','VOLTEAR_LADO','CONFIRMAR_LADO')),
  metodo           VARCHAR(24),                -- AUTO_EXACTO · AUTO_TOLERANCIA · MANUAL · REGISTRO_ASISTIDO
  algoritmo        VARCHAR(40),
  criterios        JSONB,
  grupo_id         UUID,
  line_id          UUID,
  entry_id         UUID,
  banco_fecha      DATE,
  banco_importe    NUMERIC(16,2),
  libro_fecha      DATE,
  libro_importe    NUMERIC(16,2),
  rfc_banco        VARCHAR(13),
  rfc_libro        VARCHAR(13),
  revierte_id      BIGINT REFERENCES bancos_conciliacion_historial(id),
  usuario_id       UUID,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_bancos_concil_hist_mov
  ON bancos_conciliacion_historial (company_id, movimiento_id, created_at DESC);
COMMENT ON TABLE bancos_conciliacion_historial IS
  'Auditoría de la conciliación (espec. V1.2 §8): nunca se borra; deshacer agrega un renglón DESHACER con revierte_id.';
