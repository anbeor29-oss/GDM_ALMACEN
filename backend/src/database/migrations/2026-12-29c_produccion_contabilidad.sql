-- ============================================================================
-- FASE 7 DE PRODUCCION — la contabilizacion.
--
--   1. accounting_cuentas_fijas.agrupador crece de 10 a 40 caracteres.
--      Los roles VENTA_CUENTA_UNICA / COMPRA_CUENTA_UNICA (18 y 19) ya no
--      cabian: «Una sola cuenta» reventaba con «value too long» y nunca se
--      guardo (ERRORES #207). Los roles de produccion (PROD_...) tampoco cabian.
--      Agrandar un VARCHAR no toca ningun dato.
--   2. journal_entries admite origen 'PRODUCCION'.
--   3. produccion_polizas: que poliza salio de que evento. Una por evento
--      (garantia G6): cerrar dos veces no hace dos polizas; un mes no tiene dos
--      costos de venta ni dos conciliaciones del mismo puente.
--
-- Las cuentas NO van aqui: cada empresa las elige en Contabilidad →
-- Asignacion de cuentas → Produccion. Ningun numero de cuenta ni agrupador SAT
-- esta escrito en esta migracion ni en el codigo.
-- ============================================================================

ALTER TABLE accounting_cuentas_fijas ALTER COLUMN agrupador TYPE VARCHAR(40);

DO $$
DECLARE cname text;
BEGIN
  SELECT conname INTO cname
    FROM pg_constraint
   WHERE conrelid = 'journal_entries'::regclass
     AND contype = 'c'
     AND pg_get_constraintdef(oid) ILIKE '%origen%';
  IF cname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE journal_entries DROP CONSTRAINT %I', cname);
  END IF;
  ALTER TABLE journal_entries
    ADD CONSTRAINT journal_entries_origen_check
    CHECK (origen IN ('MANUAL','CFDI','NOMINA','DEPRECIACION','APERTURA','BANCO','CONTPAQI','PRODUCCION'));
END $$;

CREATE TABLE IF NOT EXISTS produccion_polizas (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id  UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  evento      VARCHAR(16) NOT NULL
              CHECK (evento IN ('CIERRE_ORDEN','COSTO_VENTA','CONCILIA_MO','CONCILIA_IND')),
  -- La orden, solo en CIERRE_ORDEN. Los otros tres son del mes.
  orden_id    UUID REFERENCES ordenes_produccion(id),
  anio        SMALLINT NOT NULL,
  mes         SMALLINT NOT NULL CHECK (mes BETWEEN 1 AND 12),
  -- Si alguien borra la poliza en el libro diario, el renglon se va con ella y
  -- el evento se puede volver a contabilizar.
  entry_id    UUID NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
  importe     NUMERIC(18,2) NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  CHECK ((evento = 'CIERRE_ORDEN') = (orden_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_prod_poliza_orden
  ON produccion_polizas (orden_id, evento) WHERE orden_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_prod_poliza_mes
  ON produccion_polizas (company_id, evento, anio, mes) WHERE orden_id IS NULL;
CREATE INDEX IF NOT EXISTS ix_prod_poliza_empresa
  ON produccion_polizas (company_id, anio, mes);

-- ============================================================================
-- REVERSION (a mano, en este orden; no se corre sola):
--   DROP TABLE IF EXISTS produccion_polizas;
--   -- Antes de quitar 'PRODUCCION' del CHECK hay que reversar o borrar las
--   -- polizas con ese origen, o el ALTER falla:
--   ALTER TABLE journal_entries DROP CONSTRAINT journal_entries_origen_check;
--   ALTER TABLE journal_entries ADD CONSTRAINT journal_entries_origen_check
--     CHECK (origen IN ('MANUAL','CFDI','NOMINA','DEPRECIACION','APERTURA','BANCO','CONTPAQI'));
--   -- El VARCHAR(40) se puede dejar: regresarlo a 10 falla si ya hay roles largos.
-- ============================================================================
