-- ============================================================================
-- El folio del certificado de incapacidad en la bitácora del SUA.
--
-- Las faltas (11) y las incapacidades (12) también viajan en Movt.txt, y la
-- incapacidad lleva el FOLIO del certificado que expide el IMSS. La bitácora
-- guarda la foto de lo que se mandó, así que necesita su propia columna: meterlo
-- en `num_credito` habría funcionado y habría mentido, que es peor.
--
-- Los días de la ausencia sí reusan `importe`: es el número que se mandó en ese
-- renglón, y la columna ya dice justamente eso según el tipo.
-- ============================================================================

ALTER TABLE nomina_sua_lote_renglones
  ADD COLUMN IF NOT EXISTS folio VARCHAR(10);

COMMENT ON COLUMN nomina_sua_lote_renglones.folio IS
  'Folio del certificado de incapacidad del IMSS (movimientos tipo 12).';
COMMENT ON COLUMN nomina_sua_lote_renglones.importe IS
  'Salario del movimiento; en faltas e incapacidades, los DÍAS de la ausencia.';
