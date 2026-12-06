-- ============================================================================
-- PUNTO DE VENTA: CAMBIOS Y DEVOLUCIONES
--
-- En mostrador el cliente regresa mercancia todo el tiempo: se llevo la talla
-- equivocada, el color no era, o de plano quiere su dinero. Lo que decide COMO
-- se arregla no es el motivo, es si ya existe un COMPROBANTE FISCAL de esa
-- venta:
--
--   1. El MISMO DIA, antes del cierre, el ticket todavia no esta en ningun
--      CFDI (la factura global del dia se emite al cerrar, 23:55). No hay nada
--      que corregir ante el SAT: se cambia la mercancia, se corrige el ticket
--      y punto. `via = 'DIRECTO'`.
--
--   2. DIAS DESPUES el ticket ya quedo dentro de la factura global (o de su
--      propia factura si el cliente la pidio). Ahi SI hay un CFDI que dice que
--      se vendio eso, y la unica forma de deshacerlo es una NOTA DE CREDITO
--      tipo 03 "devolucion de mercancia". `via = 'NOTA_CREDITO'`.
--
-- Y una vez emitida la nota, el cliente escoge: se lleva el dinero, o se lleva
-- otro producto. Si se lleva otro producto se cobra un ticket NUEVO (entra a
-- la global de HOY) y queda LIGADO a la nota de credito en estas dos tablas,
-- que es justo lo que no se podia hacer antes: el ticket viejo, la nota y el
-- ticket nuevo eran tres cosas sueltas.
--
-- No se inventa un almacen de devoluciones: la mercancia regresa al MISMO
-- almacen de donde salio, como ya lo hace la cancelacion de una venta.
-- ============================================================================

-- ── El encabezado del movimiento ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS pos_returns (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id        UUID NOT NULL REFERENCES companies(id)  ON DELETE CASCADE,
  folio             INT  NOT NULL,

  -- CAMBIO = regresa algo y se lleva otra cosa.
  -- DEVOLUCION = regresa algo y se lleva su dinero.
  tipo              VARCHAR(12) NOT NULL CHECK (tipo IN ('CAMBIO', 'DEVOLUCION')),

  -- DIRECTO = el ticket no esta en ningun CFDI todavia (mismo dia).
  -- NOTA_CREDITO = el ticket ya esta facturado y se acredito con una NC.
  via               VARCHAR(14) NOT NULL CHECK (via IN ('DIRECTO', 'NOTA_CREDITO')),

  -- El ticket de donde viene la mercancia. RESTRICT: un ticket con
  -- devoluciones no se borra por accidente y deja el rastro colgando.
  pos_sale_id       UUID NOT NULL REFERENCES pos_sales(id) ON DELETE RESTRICT,

  -- La nota de credito que acredito el importe devuelto (solo en NOTA_CREDITO).
  credit_note_id    UUID REFERENCES credit_notes(id) ON DELETE SET NULL,

  -- El ticket NUEVO del producto que se llevo a cambio, cuando el cambio no se
  -- pudo hacer sobre el ticket viejo porque ese ya estaba facturado.
  nueva_venta_id    UUID REFERENCES pos_sales(id) ON DELETE SET NULL,

  warehouse_id      UUID NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,

  importe_devuelto  NUMERIC(15,2) NOT NULL DEFAULT 0,   -- lo que regreso (IVA incluido)
  importe_entregado NUMERIC(15,2) NOT NULL DEFAULT 0,   -- lo que se llevo    (IVA incluido)
  -- entregado - devuelto. Positivo: el cliente PAGA la diferencia.
  -- Negativo: la casa le DEVUELVE dinero. Cero: cambio parejo, no toca la caja.
  diferencia        NUMERIC(15,2) NOT NULL DEFAULT 0,

  motivo            TEXT,
  user_id           UUID REFERENCES users(id) ON DELETE SET NULL,
  user_email        VARCHAR(255),
  created_at        TIMESTAMP NOT NULL DEFAULT NOW(),

  UNIQUE (company_id, folio)
);

-- ── Que regreso y que se llevo ──────────────────────────────────────────────
-- Una sola tabla con direccion en lugar de dos tablas gemelas: el renglon es
-- el mismo (producto, cantidad, precio) y lo unico que cambia es para donde va
-- la mercancia. Con dos tablas, cualquier consulta del cambio completo seria
-- un UNION.
CREATE TABLE IF NOT EXISTS pos_return_items (
  id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  pos_return_id  UUID NOT NULL REFERENCES pos_returns(id) ON DELETE CASCADE,

  -- ENTRA = la mercancia vuelve al almacen (lo que devolvio el cliente).
  -- SALE  = la mercancia se va con el cliente (el producto del cambio).
  direccion      VARCHAR(6) NOT NULL CHECK (direccion IN ('ENTRA', 'SALE')),

  product_id     UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  quantity       NUMERIC(15,6) NOT NULL CHECK (quantity > 0),
  -- El precio AL QUE SE COBRO en el ticket, no el de lista de hoy: si el
  -- producto subio de precio, la devolucion vale lo que el cliente pago.
  unit_price     NUMERIC(15,2) NOT NULL DEFAULT 0,
  line_total     NUMERIC(15,2) NOT NULL DEFAULT 0,
  created_at     TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS ix_pos_return_items_ret  ON pos_return_items (pos_return_id);
CREATE INDEX IF NOT EXISTS ix_pos_returns_sale      ON pos_returns (pos_sale_id);
CREATE INDEX IF NOT EXISTS ix_pos_returns_dia       ON pos_returns (company_id, created_at DESC);

-- ============================================================================
-- DE PASO: `pos_sale_items` no tenia la columna que el codigo escribe.
--
-- La tabla nacio dos veces (GDM_FAC y Almacen) y la fusion de julio la dejo
-- con `total`, mientras pos.service.ts sigue insertando `line_total`. En las
-- bases donde la tabla se creo con la forma vieja la columna existe y nadie lo
-- noto; en una base NUEVA el POS reventaba en la primera venta con
-- "column line_total does not exist".
--
-- Se agrega la columna que el codigo usa y se rellena de `total` si estaba:
-- renombrar `total` seria mas limpio, pero el renombre rompe cualquier consulta
-- que ya la lea y no hay forma de saberlo desde aqui. Las dos conviven: ambas
-- traen DEFAULT 0, asi que un INSERT que solo nombre una no falla.
-- ============================================================================
DO $$
BEGIN
  IF to_regclass('pos_sale_items') IS NULL THEN
    RAISE NOTICE '[pos-cambios] pos_sale_items no existe todavia';
  ELSIF NOT EXISTS (SELECT 1 FROM information_schema.columns
                     WHERE table_name = 'pos_sale_items' AND column_name = 'line_total') THEN
    ALTER TABLE pos_sale_items ADD COLUMN line_total NUMERIC(15,2) NOT NULL DEFAULT 0;
    IF EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_name = 'pos_sale_items' AND column_name = 'total') THEN
      UPDATE pos_sale_items SET line_total = total WHERE line_total = 0 AND total <> 0;
      RAISE NOTICE '[pos-cambios] line_total agregada y rellenada desde total';
    ELSE
      RAISE NOTICE '[pos-cambios] line_total agregada';
    END IF;
  END IF;
END $$;
