-- Rastro de las renumeraciones del catálogo: qué código tenía cada cuenta antes.
--
-- TABLA PROPIA, no `accounting_account_equivalences`. Esa guarda el puente con
-- los códigos de CONTPAQi y Contalink, y `listarCatalogosExternos` agrupa por
-- `catalogo` para decir de qué sistemas vino el catálogo. Meter aquí una fila
-- con catalogo='RENUMERACION' haría que la pantalla de catálogos externos
-- anunciara un sistema que no existe, con 548 cuentas.
--
-- Sirve para contestar la única pregunta que se hace después: «esta cuenta
-- antes se llamaba de otra forma, ¿cuál?». Por eso guarda el código viejo y el
-- nuevo, y no un diff.
CREATE TABLE IF NOT EXISTS accounting_renumeraciones (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  account_id      UUID NOT NULL REFERENCES accounting_accounts(id) ON DELETE CASCADE,
  codigo_anterior VARCHAR(50) NOT NULL,
  codigo_nuevo    VARCHAR(50) NOT NULL,
  motivo          VARCHAR(40) NOT NULL,   -- 'SEPARADOR', y lo que venga después
  detalle         TEXT,
  user_id         UUID,
  user_email      VARCHAR(160),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Para la consulta de siempre: qué se renumeró en esta empresa, lo último arriba.
CREATE INDEX IF NOT EXISTS ix_renum_empresa_fecha
  ON accounting_renumeraciones (company_id, created_at DESC);

-- Y para la otra: de dónde viene ESTA cuenta.
CREATE INDEX IF NOT EXISTS ix_renum_cuenta
  ON accounting_renumeraciones (account_id);

-- Buscar por el código viejo, que es como la gente lo recuerda.
CREATE INDEX IF NOT EXISTS ix_renum_anterior
  ON accounting_renumeraciones (company_id, codigo_anterior);
