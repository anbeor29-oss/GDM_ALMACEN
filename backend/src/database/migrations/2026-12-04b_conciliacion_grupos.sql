-- ============================================================================
-- CONCILIACIÓN BANCARIA — grupos N ↔ M
--
-- Hasta hoy un movimiento del banco apuntaba a UNA línea de la 102
-- (`conciliado_line_id`), y por eso sólo se podía conciliar «varios del banco
-- contra una del auxiliar». La realidad del mostrador es otra: tres
-- liberaciones de dinero contra dos pólizas de ventas del mes, por ejemplo. Eso
-- no cabe en una columna.
--
-- Se agrega un GRUPO: los movimientos del banco lo llevan en
-- `conciliado_grupo_id` y las líneas del auxiliar se apuntan en esta tabla. Así
-- el cotejo se deshace completo —no a medias— y una línea no puede quedar
-- amarrada a dos grupos (UNIQUE por línea).
--
-- `conciliado_line_id` se conserva: sigue apuntando a la primera línea del
-- grupo, para que todo lo que ya lee esa columna siga funcionando.
-- ============================================================================

ALTER TABLE bancos_movimientos
  ADD COLUMN IF NOT EXISTS conciliado_grupo_id UUID;

CREATE TABLE IF NOT EXISTS bancos_conciliacion_lineas (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL,
  grupo_id   UUID NOT NULL,
  line_id    UUID NOT NULL,
  entry_id   UUID NOT NULL,
  creado_en  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT bancos_concil_lineas_unica UNIQUE (company_id, line_id)
);

CREATE INDEX IF NOT EXISTS idx_bancos_concil_lineas_grupo ON bancos_conciliacion_lineas (grupo_id);
CREATE INDEX IF NOT EXISTS idx_bancos_movs_concil_grupo   ON bancos_movimientos (conciliado_grupo_id);

COMMENT ON TABLE bancos_conciliacion_lineas IS
  'Líneas de la 102 que entraron a un cotejo manual N↔M. El grupo liga estas líneas con los movimientos del banco que lo llevan en conciliado_grupo_id.';
