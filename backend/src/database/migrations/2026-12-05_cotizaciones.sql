-- ============================================================================
-- COTIZACIONES
--
-- Una cotización es el documento ANTERIOR a la factura: se arma, se manda, el
-- cliente la aprueba —entera o en parte— y entonces se factura. No es un CFDI y
-- no se timbra; por eso vive aparte de `invoices` y no como un estado más de
-- ella. Convertirla sí crea una factura de verdad, en BORRADOR, para revisarla
-- antes de timbrar.
--
-- EL PAPEL MANDA. El formato de Prokinesport (COTIZACIÓN 2688.xlsx) trae tres
-- bloques: el encabezado con cliente y folio, los renglones, y un pie largo
-- —condiciones de venta, firma del director y datos de transferencia—. Ese pie
-- NO se escribe en el código: es el nombre, el RFC, la CLABE y la cuenta
-- bancaria de UNA empresa, y NEXO es multiempresa. Va en `cotizacion_config`,
-- una fila por empresa, editable.
--
-- Los tres combos del encabezado (vigencia, condiciones, vendedor) son
-- catálogos de la empresa, como los departamentos de nómina: se elige uno o se
-- agrega el que falte sin salir de la pantalla.
-- ============================================================================

CREATE TABLE IF NOT EXISTS cotizacion_catalogos (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  tipo       VARCHAR(20) NOT NULL CHECK (tipo IN ('VIGENCIA', 'CONDICIONES', 'VENDEDOR')),
  nombre     VARCHAR(120) NOT NULL,
  activo     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Sin esto nacen "Contado", "CONTADO" y "contado " como tres condiciones
-- distintas, y el combo se llena de lo mismo escrito de tres maneras.
CREATE UNIQUE INDEX IF NOT EXISTS cotizacion_catalogos_unq
  ON cotizacion_catalogos (company_id, tipo, UPPER(TRIM(nombre)));

CREATE TABLE IF NOT EXISTS cotizaciones (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,

  serie      VARCHAR(10)  NOT NULL DEFAULT 'PKS',
  folio      INTEGER      NOT NULL,
  fecha      DATE         NOT NULL DEFAULT CURRENT_DATE,

  -- El cliente puede NO existir todavía en el catálogo: se cotiza a quien
  -- pregunta, y el expediente fiscal se abre si la cosa prospera. Por eso el
  -- domicilio viaja desglosado aquí y `customer_id` admite nulo.
  customer_id      UUID REFERENCES customers(id),
  cliente_nombre   VARCHAR(255) NOT NULL,
  cliente_calle    VARCHAR(255),
  cliente_colonia  VARCHAR(255),
  cliente_cp       VARCHAR(10),
  cliente_ciudad   VARCHAR(255),

  vigencia     VARCHAR(120),
  condiciones  VARCHAR(120),
  vendedor     VARCHAR(120),

  moneda     VARCHAR(5)  NOT NULL DEFAULT 'MXN',
  iva_tasa   NUMERIC(5,4) NOT NULL DEFAULT 0.16,
  subtotal   NUMERIC(18,2) NOT NULL DEFAULT 0,
  iva        NUMERIC(18,2) NOT NULL DEFAULT 0,
  total      NUMERIC(18,2) NOT NULL DEFAULT 0,

  -- ABIERTA: viva, cuenta para el tope de 50.
  -- FACTURADA: ya se convirtió (total o parcialmente); deja de contar.
  -- CANCELADA: se desechó a mano; deja de contar.
  estado     VARCHAR(12) NOT NULL DEFAULT 'ABIERTA'
             CHECK (estado IN ('ABIERTA', 'FACTURADA', 'CANCELADA')),
  invoice_id UUID REFERENCES invoices(id),
  notas      TEXT,

  created_by UUID REFERENCES users(id),
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS cotizaciones_folio_unq
  ON cotizaciones (company_id, serie, folio) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS cotizaciones_empresa_idx
  ON cotizaciones (company_id, estado, fecha DESC);

CREATE TABLE IF NOT EXISTS cotizacion_lineas (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cotizacion_id UUID NOT NULL REFERENCES cotizaciones(id) ON DELETE CASCADE,
  linea         INTEGER NOT NULL,

  product_id    UUID REFERENCES products(id),
  clave         VARCHAR(60),           -- clave interna (products.sku)
  unidad_sat    VARCHAR(10),           -- ClaveUnidad del Anexo 20
  clave_sat     VARCHAR(20),           -- ClaveProdServ, para poder facturarla
  descripcion   TEXT NOT NULL,
  cantidad      NUMERIC(18,6) NOT NULL DEFAULT 1,
  precio        NUMERIC(18,6) NOT NULL DEFAULT 0,
  descuento     NUMERIC(18,2) NOT NULL DEFAULT 0,
  importe       NUMERIC(18,2) NOT NULL DEFAULT 0,

  -- Se marca al convertir: dice qué renglones se llevaron a la factura.
  facturada     BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE UNIQUE INDEX IF NOT EXISTS cotizacion_lineas_unq
  ON cotizacion_lineas (cotizacion_id, linea);

-- ── El pie del formato, por empresa ──────────────────────────────────────────
-- Condiciones de venta, firma y datos bancarios. Se siembra con lo que trae el
-- formato de la empresa y se edita desde la pantalla; nunca se escribe en el
-- código, porque es el dato bancario de UNA empresa.
CREATE TABLE IF NOT EXISTS cotizacion_config (
  company_id   UUID PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  serie        VARCHAR(10) NOT NULL DEFAULT 'PKS',
  condiciones  TEXT,          -- bloque "Condiciones de Venta" (filas 31-41)
  firma_nombre VARCHAR(255),  -- "Ing. César Alejandro González"
  firma_puesto VARCHAR(255),  -- "Director General ProkineSport S.A. de C.V."
  banco_texto  TEXT,          -- bloque "Datos de transferencia electrónica"
  updated_at   TIMESTAMP NOT NULL DEFAULT NOW()
);

-- ── Siembra del formato de Prokinesport ──────────────────────────────────────
-- Tomado de su propio COTIZACIÓN 2688.xlsx. Va acotado por RFC a propósito: es
-- SU política de venta, SU director y SU cuenta bancaria. Cualquier otra
-- empresa arranca con el pie vacío y lo captura desde la pantalla; imprimir una
-- cotización sin pie es correcto, imprimirla con el banco de otro no.
INSERT INTO cotizacion_config
  (company_id, serie, condiciones, firma_nombre, firma_puesto, banco_texto)
SELECT c.id, 'PKS',
'Tiempo de entrega: Inmediata o según existencia en almacén.
Lugar de entrega: De acuerdo a lo convenido con el vendedor.
Instalación y capacitación: Se cotiza por separado.
Tipo de Moneda: MX
Devoluciones de bienes: Los bienes que al momento de su recepción, presenten algún daño o deterioro, ya sea de
fabricación y/o embarque y/o falta de material, podrán ser devueltos dentro de un plazo máximo de 5 días hábiles
a partir de su entrega, para su reposición. En caso contrario se tomarán como aceptados de conformidad.
No aplica cuando los bienes sean dañados por mal uso y/o mal manejo y/o mala instalación por parte del cliente.
CANCELACIONES: Una vez confirmada y procesada la orden de compra correspondiente y ésta sea cancelada por
cuestiones atribuibles al cliente, se cobrará una pena convencional correspondiente al 15% del total de la orden.',
  'Ing. César Alejandro González',
  'Director General ProkineSport S.A. de C.V.',
'Nombre del Beneficiario y/o cuenta habiente: PROKINESPORT, S.A. DE C.V.
RFC: PRO1401108F6
No. de cuenta: (a once posiciones): 16361013992
Clabe: (a dieciocho posiciones): 0620 1016 3610 1399 22
Nombre del Banco: AFIRME
Correo: contacto@prokinesport.mx'
  FROM companies c
 WHERE c.rfc = 'PRO1401108F6'
ON CONFLICT (company_id) DO NOTHING;

-- Los tres combos arrancan con lo que trae el formato, para no empezar vacíos.
INSERT INTO cotizacion_catalogos (company_id, tipo, nombre)
SELECT c.id, v.tipo, v.nombre
  FROM companies c
 CROSS JOIN (VALUES
     ('VIGENCIA', '15 días'), ('VIGENCIA', '30 días'),
     ('CONDICIONES', 'Contado'), ('CONDICIONES', 'Crédito 30 días'),
     ('VENDEDOR', 'Cesar Gonzalez')
   ) AS v(tipo, nombre)
 WHERE c.rfc = 'PRO1401108F6'
ON CONFLICT DO NOTHING;
