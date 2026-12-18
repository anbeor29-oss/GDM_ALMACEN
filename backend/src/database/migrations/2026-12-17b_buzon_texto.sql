-- ===========================================================================
-- EL BUZÓN, EN TEXTO.
--
-- POR QUÉ. Hasta ahora leer una notificación o un comunicado dependía de que
-- el PDF bajara: la pantalla enseñaba un botón rojo y, si el proveedor no lo
-- había conseguido, un aviso amarillo y nada más. Pero el PDF falla seguido
-- —el SAT no siempre lo entrega y SatGo no dice por qué— y en los comunicados
-- muchas veces NO EXISTE: son un mensaje del portal, no un documento.
--
-- El contenido, en cambio, casi siempre se puede tener:
--   · si el PDF llegó, su texto se saca con PDFium (el mismo motor que lee los
--     estados de cuenta) y se guarda aquí;
--   · si no llegó, se arma un texto legible con lo que el SAT sí mandó
--     (asunto, autoridad, folio, fechas, estatus…), que es más de lo que la
--     pantalla enseñaba.
--
-- Así el buzón se LEE en pantalla, sin descargar nada, y lo que se guarda pesa
-- kilobytes en vez de megabytes. El PDF se sigue guardando cuando llega: es el
-- respaldo, y un texto extraído no sustituye al documento ante el SAT.
-- ===========================================================================

ALTER TABLE sat_buzon ADD COLUMN IF NOT EXISTS texto TEXT;

-- De dónde salió el texto. Importa para la pantalla: un texto sacado del PDF
-- es el contenido del acto; uno armado del encabezado es sólo la ficha, y hay
-- que decirlo en vez de aparentar que ése es el documento.
ALTER TABLE sat_buzon ADD COLUMN IF NOT EXISTS texto_origen VARCHAR(16)
  CHECK (texto_origen IS NULL OR texto_origen IN ('pdf', 'encabezado'));

ALTER TABLE sat_buzon ADD COLUMN IF NOT EXISTS texto_at TIMESTAMPTZ;

COMMENT ON COLUMN sat_buzon.texto IS
  'El contenido legible: el texto del PDF cuando lo hay, o la ficha armada con '
  'lo que mando el SAT cuando no. Es lo que se lee en pantalla.';
COMMENT ON COLUMN sat_buzon.texto_origen IS
  'pdf = extraido del documento. encabezado = armado con los campos del SAT.';

-- ---------------------------------------------------------------------------
-- LA ALERTA DE REQUERIMIENTOS.
--
-- Un requerimiento obliga y corre plazo; los demas avisos no. La alerta los
-- busca SIN LEER de varias empresas a la vez (un despacho lleva muchas), asi
-- que el indice va por clase y lectura, con la fecha ya ordenada para no
-- reordenar despues.
-- ---------------------------------------------------------------------------
DROP INDEX IF EXISTS ix_sat_buzon_requerimientos;
CREATE INDEX IF NOT EXISTS ix_sat_buzon_requerimientos
  ON sat_buzon (company_id, fecha DESC NULLS LAST)
  WHERE clase = 'requerimiento' AND NOT leido;
