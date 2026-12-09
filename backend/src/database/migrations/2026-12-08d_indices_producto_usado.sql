-- ============================================================================
-- DONDE SE USO ESTE PRODUCTO: dos indices que faltaban
-- ============================================================================
--
-- EL CASO QUE LO PIDE
-- La pantalla de venta rapida tiene que decir, por cada producto capturado en
-- el mostrador, si YA SALIO EN UNA FACTURA. Importa mucho: si el CFDI ya se
-- timbro con la clave generica 01010101, esa factura no se arregla cambiando el
-- producto -el renglon timbrado guarda su propia clave-, y lo unico que se
-- puede hacer es que la SIGUIENTE salga bien. Sin ese dato la pantalla no sabe
-- distinguir "falta ponerle clave" de "ya se facturo mal".
--
-- POR QUE UN INDICE Y NO UN SUBQUERY MAS LISTO
-- invoice_items y pos_sale_items solo tenian indice por su documento
-- (invoice_id, pos_sale_id). Preguntar "en que documentos aparecio el producto
-- X" obligaba a recorrer la tabla completa, y son las dos tablas que mas crecen
-- del sistema: un renglon por partida de cada factura y de cada ticket. En una
-- empresa con anos de operacion eso es un recorrido de cientos de miles de
-- renglones cada vez que alguien abre la pantalla.
--
-- Y NO ES SOLO PARA ESTA PANTALLA
-- "Donde se uso este producto" es la pregunta de siempre: antes de borrarlo,
-- antes de cambiarle la clave, antes de fusionar dos que se llaman igual, y
-- para el kardex. El indice le sirve a todas.
--
-- Fecha: 08/12/2026
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_invoice_items_product
  ON invoice_items (product_id);

CREATE INDEX IF NOT EXISTS idx_pos_sale_items_product
  ON pos_sale_items (product_id);
