-- ============================================================================
-- CATALOGO WEB -> COTIZACION
--
-- Un enlace que la empresa reparte a quien se lo pida. El visitante ve las
-- fotos de los productos, arma un carrito y pide una cotizacion; del otro lado
-- cae una cotizacion ABIERTA, con folio, que la empresa sigue y acaba
-- facturando. No es la tienda de e-commerce: ahi se COMPRA y se paga; aqui se
-- PIDE PRECIO y no hay dinero de por medio.
--
-- Se apoya en lo que ya existe y no lo copia:
--   · las fotos son `ec_product_media` (las mismas del e-commerce),
--   · los productos son `products` (el catalogo real, no un espejo),
--   · el documento es `cotizaciones` (mismo folio, mismo tope, mismo PDF).
--
-- NACE APAGADO. `activo = FALSE` hasta que alguien de la empresa lo prenda a
-- proposito: una pagina publica con los precios de la casa no se enciende por
-- una migracion.
-- ============================================================================

CREATE TABLE IF NOT EXISTS catalogo_web (
  company_id      UUID PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,

  -- La direccion publica: /c/<slug>. Se propone del nombre de la empresa y se
  -- puede cambiar; es lo que la gente va a teclear o recibir por WhatsApp.
  slug            VARCHAR(60)  NOT NULL,
  activo          BOOLEAN      NOT NULL DEFAULT FALSE,

  titulo          VARCHAR(160),          -- NULL = el nombre de la empresa
  mensaje         TEXT,                  -- lo que se lee arriba del catalogo
  mostrar_precios BOOLEAN      NOT NULL DEFAULT TRUE,

  updated_at      TIMESTAMP    NOT NULL DEFAULT NOW()
);

-- Dos empresas con el mismo slug harian que un enlace apuntara a dos
-- catalogos distintos, y el que resolviera primero se quedaria con el nombre.
CREATE UNIQUE INDEX IF NOT EXISTS catalogo_web_slug_unq
  ON catalogo_web (LOWER(slug));

-- ── De donde vino la cotizacion y con que datos ──────────────────────────────
-- El visitante no es todavia un cliente del catalogo: puede no tener RFC a la
-- mano, y su correo y telefono son lo unico con que se le puede volver a
-- hablar. Por eso viajan en la cotizacion y no en `customers`: dar de alta un
-- cliente fiscal con datos sin verificar llena el catalogo de basura.
ALTER TABLE cotizaciones ADD COLUMN IF NOT EXISTS origen VARCHAR(10) NOT NULL DEFAULT 'INTERNA'
  CHECK (origen IN ('INTERNA', 'WEB'));
ALTER TABLE cotizaciones ADD COLUMN IF NOT EXISTS cliente_rfc     VARCHAR(13);
ALTER TABLE cotizaciones ADD COLUMN IF NOT EXISTS cliente_email   VARCHAR(160);
ALTER TABLE cotizaciones ADD COLUMN IF NOT EXISTS cliente_tel     VARCHAR(40);
ALTER TABLE cotizaciones ADD COLUMN IF NOT EXISTS cliente_persona VARCHAR(10)
  CHECK (cliente_persona IS NULL OR cliente_persona IN ('FISICA', 'MORAL'));

-- TRUE = quien pidio no estaba en el catalogo de clientes. No se da de alta
-- solo: se marca para que alguien lo abra con sus datos fiscales de verdad.
ALTER TABLE cotizaciones ADD COLUMN IF NOT EXISTS cliente_nuevo BOOLEAN NOT NULL DEFAULT FALSE;

-- Para el freno por hora del catalogo publico y para poder listar "lo que
-- entro por la web" sin recorrer toda la tabla.
CREATE INDEX IF NOT EXISTS cotizaciones_origen_idx
  ON cotizaciones (company_id, origen, created_at DESC);

-- ── Miniatura de la foto ─────────────────────────────────────────────────────
-- La rejilla del catalogo muestra decenas de productos a la vez. Servir ahi la
-- foto buena (900 px, ~80 KB) significa bajar varios megas para pintar cuadros
-- de 95 px: en un telefono con datos eso es la diferencia entre ver el catalogo
-- y cerrarlo. Se guarda una miniatura aparte, se genera al subir la foto y, en
-- las que ya estaban, la primera vez que alguien las pide. La grande sigue
-- siendo la que se abre al hacer clic.
ALTER TABLE ec_product_media ADD COLUMN IF NOT EXISTS mini BYTEA;
