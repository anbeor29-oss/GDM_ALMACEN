-- ============================================================================
-- RÉGIMEN ADICIONAL DEL EMISOR + CUENTAS PREDIALES GUARDADAS
--
-- POR QUÉ
-- 1) Una persona física puede tributar en más de un régimen a la vez: el caso
--    común es actividad empresarial (612) y, además, arrendamiento (606). Cada
--    factura lleva UNO en Emisor/RegimenFiscal: la renta se factura con el de
--    arrendamiento y la venta con el de actividad empresarial. NEXO sólo
--    guardaba un régimen por empresa.
-- 2) Quien renta factura el MISMO inmueble cada mes. Teclear la cuenta predial
--    cada vez es donde nace el error de un dígito; se guarda una vez y se elige.
--
-- CÓMO QUEDA
--   · companies.regimenes_adicionales: claves c_RegimenFiscal además de
--     fiscal_regime (el principal, que no cambia). Vacío en todas hoy.
--     Deben estar en la Constancia de Situación Fiscal: el SAT revisa al
--     timbrar que el régimen del emisor sea uno de los suyos.
--   · invoices.emisor_regimen: el régimen con el que se emite ESA factura.
--     NULL = el principal de la empresa (todo lo anterior queda igual).
--   · cuentas_prediales: los inmuebles de la empresa (número + descripción).
--     El número sigue el patrón del SAT [0-9a-zA-Z]{1,150}.
--
-- REVERSIÓN
--   DROP TABLE IF EXISTS cuentas_prediales;
--   ALTER TABLE invoices  DROP COLUMN IF EXISTS emisor_regimen;
--   ALTER TABLE companies DROP COLUMN IF EXISTS regimenes_adicionales;
-- ============================================================================

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS regimenes_adicionales VARCHAR(3)[] NOT NULL DEFAULT '{}';

COMMENT ON COLUMN companies.regimenes_adicionales IS
  'Regímenes c_RegimenFiscal adicionales al principal (fiscal_regime), p. ej. 606 junto a 612. Cada factura elige uno.';

ALTER TABLE invoices ADD COLUMN IF NOT EXISTS emisor_regimen VARCHAR(3);

COMMENT ON COLUMN invoices.emisor_regimen IS
  'Emisor/RegimenFiscal de esta factura. NULL = companies.fiscal_regime.';

CREATE TABLE IF NOT EXISTS cuentas_prediales (
  id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id   UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  numero       VARCHAR(150) NOT NULL CHECK (numero ~ '^[0-9a-zA-Z]{1,150}$'),
  descripcion  VARCHAR(200),
  activo       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, numero)
);

COMMENT ON TABLE cuentas_prediales IS
  'Inmuebles de la empresa con su cuenta predial, para elegirlos al facturar una renta (Concepto/CuentaPredial).';

-- Lo que ya se facturó con predial entra a la lista, para no volver a teclearlo.
INSERT INTO cuentas_prediales (company_id, numero)
SELECT DISTINCT i.company_id, it.cuenta_predial
  FROM invoice_items it
  JOIN invoices i ON i.id = it.invoice_id
 WHERE it.cuenta_predial IS NOT NULL
ON CONFLICT (company_id, numero) DO NOTHING;
