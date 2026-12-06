-- ============================================================================
-- NIVELES DE PRECIO, DESCUENTO EN POR CIENTO Y VENTA RAPIDA
-- 06/12/2026
--
-- 1) NIVELES DE PRECIO (1 a 5) POR PRODUCTO
--    Hasta hoy el producto tenia UN precio de mayoreo (products.wholesale_price)
--    y nada mas. El usuario vende con escalones: 5%, 7%, 10%, 15% y 20% de
--    descuento sobre el precio de lista, y cada producto usa los que le tocan.
--
--    products.precio_niveles  JSONB: [{"n":1,"nombre":"Nivel 1","pct":5,
--                             "precio":95.00,"activo":true}, ... ] hasta 5.
--    products.nivel_mayoreo   que nivel alimenta wholesale_price (1..5), o NULL
--                             cuando el mayoreo se escribio a mano.
--
--    POR QUE SE CONSERVA wholesale_price
--    El punto de venta, la plantilla de Excel y la factura ya leen esa columna.
--    Cambiarlos todos para que entiendan un JSON seria tocar media aplicacion
--    por una pantalla. En su lugar wholesale_price queda como ESPEJO del nivel
--    elegido: el que lee un precio de mayoreo sigue leyendo lo mismo.
--
--    companies.precio_niveles_default: los por cientos de la casa, para que un
--    producto nuevo nazca con los escalones de la empresa y no con los mios.
--
-- 2) EL DESCUENTO DE LA COTIZACION, EN POR CIENTO
--    Nacio como importe en pesos. La hoja de la casa lo trae en por ciento
--    (formato 0.00%) y es asi como se negocia: "te doy el 7%". Se agrega la
--    columna del por ciento y se CONSERVA la de pesos como importe calculado,
--    porque de ahi come la conversion a factura (que baja el precio unitario
--    para no timbrar un IVA sobre base sin descontar).
--
-- 3) VENTA RAPIDA
--    products.es_venta_rapida marca el producto que se dio de alta en el
--    mostrador para vender algo que no esta en el catalogo. Nace SIN renglon en
--    warehouse_stock, y por eso el punto de venta no le mueve existencias
--    (pos.service pregunta justo eso para decidir si descuenta).
--
-- 4) LOS TRES COMBOS DE LA COTIZACION, CON UN DATO CADA UNO
--    Vigencia, Condiciones y Vendedor ya tenian su combo con alta, pero el
--    catalogo nacia vacio: la lista se veia como un campo muerto. Se siembra un
--    dato por empresa para que haya de donde escoger desde el primer dia.
-- ============================================================================

-- ── 1. Niveles de precio ─────────────────────────────────────────────────────
ALTER TABLE products ADD COLUMN IF NOT EXISTS precio_niveles JSONB;
ALTER TABLE products ADD COLUMN IF NOT EXISTS nivel_mayoreo SMALLINT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS es_venta_rapida BOOLEAN NOT NULL DEFAULT FALSE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'products_nivel_mayoreo_chk'
  ) THEN
    ALTER TABLE products ADD CONSTRAINT products_nivel_mayoreo_chk
      CHECK (nivel_mayoreo IS NULL OR (nivel_mayoreo >= 1 AND nivel_mayoreo <= 5));
  END IF;
END $$;

ALTER TABLE companies ADD COLUMN IF NOT EXISTS precio_niveles_default JSONB;

-- Los por cientos de arranque. Editables por empresa desde la pantalla.
UPDATE companies
   SET precio_niveles_default = '[
         {"n":1,"nombre":"Nivel 1","pct":5,"activo":true},
         {"n":2,"nombre":"Nivel 2","pct":7,"activo":true},
         {"n":3,"nombre":"Nivel 3","pct":10,"activo":true},
         {"n":4,"nombre":"Nivel 4","pct":15,"activo":true},
         {"n":5,"nombre":"Nivel 5","pct":20,"activo":true}
       ]'::jsonb
 WHERE precio_niveles_default IS NULL;

-- Quien ya tenia un precio de mayoreo escrito a mano se queda con el suyo:
-- nivel_mayoreo NULL dice "este importe lo puso una persona, no un por ciento".
--
-- Y A PROPOSITO NO SE RELLENA EL RESTO.
-- Seria facil poner wholesale_price = base_price * 0.95 a todo el catalogo para
-- que la columna Mayoreo se vea llena desde el primer dia. No se hace: el punto
-- de venta cobra ese precio SOLO cuando la cantidad llega al umbral de la
-- empresa (companies.pos_mayoreo_min_qty, 4 por omision). Rellenarlo cambiaria
-- de madrugada lo que se cobra en el mostrador en cada producto que hoy no
-- maneja mayoreo, sin que nadie lo haya pedido. La pantalla SUGIERE el nivel 1
-- en gris; el precio se aplica cuando una persona lo elige.

-- ── 2. El descuento de la cotizacion, en por ciento ──────────────────────────
ALTER TABLE cotizacion_lineas
  ADD COLUMN IF NOT EXISTS descuento_pct NUMERIC(7,4) NOT NULL DEFAULT 0;

-- Las cotizaciones que ya existen traen pesos: se deduce el por ciento de lo
-- que ya esta guardado, para que la pantalla muestre lo mismo que el papel.
UPDATE cotizacion_lineas
   SET descuento_pct = LEAST(100, GREATEST(0,
         ROUND((descuento / (cantidad * precio)) * 100, 4)))
 WHERE descuento > 0
   AND descuento_pct = 0
   AND cantidad * precio > 0;

-- ── 3. Venta rapida: un indice para encontrarlas ─────────────────────────────
CREATE INDEX IF NOT EXISTS products_venta_rapida_idx
  ON products (company_id) WHERE es_venta_rapida;

-- ── 4. Los tres combos de la cotizacion ──────────────────────────────────────
-- El dato sembrado ("8 dias", "15 dias de credito", "mostrador") NO se inserta
-- aqui: lleva acentos, y un .sql que viaja entre maquinas no es lugar para
-- apostarle a la codificacion. Lo siembra `asegurarCatalogos()` en
-- cotizaciones.service.ts la primera vez que se abre la pantalla, que ademas
-- cubre a las empresas que se den de alta despues de esta migracion.
