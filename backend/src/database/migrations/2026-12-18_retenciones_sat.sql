-- ---------------------------------------------------------------------------
-- CFDI DE RETENCIONES: el monto retenido necesita su propia columna.
--
-- Los comprobantes de retenciones e informacion de pagos entran a la boveda
-- como un CFDI mas, con `tipo_comprobante = 'R'`. Reusan casi todas las
-- columnas, pero traen un dato que no existe en una factura normal y que es,
-- de hecho, LA RAZON DE SER del documento: el monto total retenido.
--
-- No se mete en `descuento` ni en `subtotal` aunque "quepan". Un reporte que
-- sume descuentos acabaria sumando retenciones, y nadie entenderia por que el
-- total no cuadra. Una columna propia cuesta nada y evita esa clase de bicho.
--
-- `MontoTotOperacion` va en `total`, que es su equivalente exacto.
-- ---------------------------------------------------------------------------

ALTER TABLE cfdi_recibidos
  ADD COLUMN IF NOT EXISTS monto_retenido NUMERIC(18,2);

COMMENT ON COLUMN cfdi_recibidos.monto_retenido IS
  'Solo en CFDI de retenciones (tipo_comprobante = R): MontoTotRet del XML, '
  'lo que se retuvo y hay que enterar al SAT. NULL en los demas comprobantes.';

-- Las retenciones se consultan por periodo y por lado (recibidas/emitidas), no
-- por folio. Sin este indice, cada pantalla de retenciones barre la bveda
-- entera de la empresa.
CREATE INDEX IF NOT EXISTS idx_cfdi_retenciones
  ON cfdi_recibidos (company_id, direccion, fecha_emision DESC)
  WHERE tipo_comprobante = 'R';
