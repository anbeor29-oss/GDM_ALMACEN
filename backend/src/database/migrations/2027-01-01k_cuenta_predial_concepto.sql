-- ============================================================================
-- CUENTA PREDIAL EN EL CONCEPTO DE LA FACTURA (CFDI 4.0, Anexo 20)
--
-- POR QUÉ
-- Quien cobra la renta de una casa o de un local tiene que poner en la factura
-- el número de cuenta predial del inmueble. El Anexo 20 lo pide en el nodo
-- Concepto/CuentaPredial, atributo Numero: «el número de la cuenta predial del
-- inmueble cubierto por el presente concepto» (cfdv40.xsd). NEXO no tenía
-- dónde capturarlo.
--
-- CÓMO QUEDA
--   · invoice_items.cuenta_predial: el número del inmueble de ESE renglón.
--     Cada renglón lleva el suyo: una factura puede cobrar dos locales.
--   · Vacío (NULL) en todo lo demás: el nodo es opcional y sólo aplica a
--     inmuebles.
--   · El SAT sólo admite letras y números, de 1 a 150 ([0-9a-zA-Z]{1,150}).
--     Guiones y espacios se quitan al guardar (lo hace el servicio); la
--     restricción de abajo es la última defensa.
--
-- LO QUE HACE CON LO QUE YA EXISTE
-- Nada: la columna nace vacía en todas las facturas.
--
-- REVERSIÓN
--   ALTER TABLE invoice_items DROP CONSTRAINT IF EXISTS invoice_items_cuenta_predial_chk;
--   ALTER TABLE invoice_items DROP COLUMN IF EXISTS cuenta_predial;
-- ============================================================================

ALTER TABLE invoice_items ADD COLUMN IF NOT EXISTS cuenta_predial VARCHAR(150);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'invoice_items_cuenta_predial_chk'
  ) THEN
    ALTER TABLE invoice_items
      ADD CONSTRAINT invoice_items_cuenta_predial_chk
      CHECK (cuenta_predial IS NULL OR cuenta_predial ~ '^[0-9a-zA-Z]{1,150}$');
  END IF;
END $$;

COMMENT ON COLUMN invoice_items.cuenta_predial IS
  'Concepto/CuentaPredial/@Numero del CFDI 4.0: cuenta predial del inmueble que cubre el renglón (sólo letras y números).';
