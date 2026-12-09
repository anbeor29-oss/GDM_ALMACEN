-- ============================================================================
-- DESCUENTO POR RENGLON EN LA FACTURA
-- 09/12/2026
--
-- EL PROBLEMA
-- La factura no sabia de descuentos. Cuando una cotizacion traia uno, al
-- convertirla se le BAJABA EL PRECIO UNITARIO al concepto, porque
-- invoice_items no tenia donde guardarlo. Eso miente dos veces: el cliente ve
-- un precio que no es el de lista, y se pierde el rastro de cuanto se
-- descontó. Y el descuento de invoices.discount restaba del total SIN bajar la
-- base gravable, asi que el IVA salia sobre el precio sin descontar: CFDI mal
-- hecho.
--
-- LA FORMA
-- El Anexo 20 ya tiene el campo: Concepto.Descuento, y el comprobante lleva su
-- suma en Comprobante.Descuento. La cuenta que exige el SAT es
--
--     Base del impuesto = Importe - Descuento
--     Importe           = Cantidad x ValorUnitario      (NO lleva el descuento)
--
-- Por eso invoice_items.subtotal SE QUEDA BRUTO —es el Importe del XML, y el
-- timbrado revisa justo que sea Cantidad x ValorUnitario— y el descuento vive
-- en sus propias columnas. Quien quiera la base gravable resta.
--
--   invoice_items.discount        importe descontado del renglon, en pesos
--   invoice_items.discount_pct    el por ciento que se aplico (0 a 100)
--   invoice_items.discount_nivel  de que escalon de la casa salio (1..5), o
--                                 NULL si el por ciento se escribio a mano
--
-- DE DONDE SALEN LOS POR CIENTOS
-- De companies.precio_niveles_default, los cinco escalones de la empresa
-- (N1..N5, de arranque 5, 7, 10, 15 y 20). Esa columna ya existia desde el
-- 06/12; lo que cambia es que ahora se edita en SU PROPIA PANTALLA
-- (Almacen -> Descuentos N1-N5) y es la UNICA escalera: el producto ya no
-- define por cientos propios.
--
-- LO QUE NO SE TOCA
-- products.wholesale_price y products.nivel_mayoreo se quedan como estan, con
-- sus datos: el mostrador sigue cobrando el mayoreo al pasar la cantidad de
-- companies.pos_mayoreo_min_qty, igual que ayer. Lo unico que desaparece es el
-- editor de cinco escalones DENTRO del producto.
-- ============================================================================

ALTER TABLE invoice_items ADD COLUMN IF NOT EXISTS discount       NUMERIC(15,2) NOT NULL DEFAULT 0;
ALTER TABLE invoice_items ADD COLUMN IF NOT EXISTS discount_pct   NUMERIC(5,2)  NOT NULL DEFAULT 0;
ALTER TABLE invoice_items ADD COLUMN IF NOT EXISTS discount_nivel SMALLINT;

-- El por ciento vive entre 0 y 100; el nivel, entre 1 y 5 (o nada).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'invoice_items_discount_pct_chk'
  ) THEN
    ALTER TABLE invoice_items ADD CONSTRAINT invoice_items_discount_pct_chk
      CHECK (discount_pct >= 0 AND discount_pct <= 100);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'invoice_items_discount_nivel_chk'
  ) THEN
    ALTER TABLE invoice_items ADD CONSTRAINT invoice_items_discount_nivel_chk
      CHECK (discount_nivel IS NULL OR (discount_nivel >= 1 AND discount_nivel <= 5));
  END IF;
  -- Un descuento no puede ser mayor que el renglon que descuenta.
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'invoice_items_discount_chk'
  ) THEN
    ALTER TABLE invoice_items ADD CONSTRAINT invoice_items_discount_chk
      CHECK (discount >= 0 AND discount <= subtotal + 0.01);
  END IF;
END $$;

COMMENT ON COLUMN invoice_items.discount IS
  'Descuento del renglon en pesos. Es el Concepto.Descuento del Anexo 20: la base gravable es subtotal - discount, y subtotal se queda bruto porque es el Importe (Cantidad x ValorUnitario).';
COMMENT ON COLUMN invoice_items.discount_pct IS
  'El por ciento con el que se calculo el descuento (0 a 100). Se guarda para poder reimprimir el renglon tal como se capturo.';
COMMENT ON COLUMN invoice_items.discount_nivel IS
  'De que escalon de companies.precio_niveles_default salio el por ciento (1..5). NULL = se escribio a mano.';

-- Las facturas que ya existen nacen sin descuento: el DEFAULT 0 las deja
-- exactamente como estaban y la suma de la factura no cambia ni un centavo.
