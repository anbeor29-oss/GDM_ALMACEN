-- ═══════════════════════════════════════════════════════════════════════════
-- CASETAS (LIF 2026 y 2027, art. 20, apartado A, fraccion V; RMF 2026 regla 9.1.8)
--
-- La fr. V es solo para quien se dedica EXCLUSIVAMENTE al transporte terrestre
-- de carga o pasaje (o turistico). Lo declara la empresa: NULL = no lo ha dicho
-- (la cedula queda en «Revisar»), false = no aplica, true = si.
-- Los renglones de peaje reusan fiscal_diesel_asignacion (destino y unidad).
--
-- REVERSION:
--   ALTER TABLE fiscal_diesel_perfil DROP COLUMN IF EXISTS transporte_exclusivo;
--   DELETE FROM schema_migrations WHERE filename = '2026-12-30b_estimulo_casetas.sql';
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE fiscal_diesel_perfil ADD COLUMN IF NOT EXISTS transporte_exclusivo BOOLEAN;
