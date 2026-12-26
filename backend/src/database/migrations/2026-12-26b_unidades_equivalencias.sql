-- ============================================================================
-- FASE 1 DEL MOTOR DE PRODUCCION: unidades, presentaciones y equivalencias.
--
-- EL PROBLEMA QUE RESUELVE
--
--   Un tornillo entra por kilos de alambre y sale por piezas. Una bolsa entra
--   por kilos de pellet, pasa por metros cuadrados de pelicula y sale por
--   piezas. Hoy no hay forma de decirle al sistema cuantas piezas salen de un
--   kilo, porque ese dato NO ES UNIVERSAL: depende del producto. Un kilo de
--   tornillos del 6 no son las mismas piezas que un kilo del 12.
--
-- TRES TABLAS, TRES NATURALEZAS DISTINTAS
--
--   unidades_medida         GLOBAL y sin company_id. Un kilo pesa lo mismo en
--                           todas las empresas. Lo contrario -una tabla por
--                           empresa- invita a que alguien "corrija" un factor
--                           fisico y nadie se entere.
--
--   producto_presentaciones POR EMPRESA. El par, el millar, la caja. NO son
--                           magnitudes: son formas de agrupar piezas, y la
--                           caja de uno trae 100 y la de otro 144.
--
--   producto_equivalencias  POR EMPRESA Y POR PRODUCTO, con fuente y vigencia.
--                           Densidad, gramaje, peso lineal, peso unitario.
--                           Es el dato que mas cuesta conseguir y el que hay
--                           que poder defender dentro de dos anos.
--
-- LAS CLAVES DEL SAT ESTAN VERIFICADAS, NO SUPUESTAS
--
--   Cada clave_sat de la semilla se coteja contra sat_catalogs (c_ClaveUnidad,
--   119 claves). Las unidades que el catalogo del SAT NO trae -HP, kcal, BTU,
--   megajoule, gigajoule- quedan con clave_sat NULL: sirven igual para costear
--   por dentro, y al facturar se usa la que si existe. Ninguna clave se
--   invento.
--
-- Idempotente.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. UNIDADES DE MEDIDA (catalogo global)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS unidades_medida (
  codigo        VARCHAR(8)     PRIMARY KEY,
  nombre        TEXT           NOT NULL,
  magnitud      VARCHAR(12)    NOT NULL,
  factor_base   NUMERIC(24,12) NOT NULL,
  clave_sat     VARCHAR(40),
  es_base       BOOLEAN        NOT NULL DEFAULT FALSE,
  nota          TEXT,
  activa        BOOLEAN        NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
  CONSTRAINT unidades_magnitud_valida CHECK (
    magnitud IN ('MASA','VOLUMEN','LONGITUD','SUPERFICIE',
                 'PIEZA','TIEMPO','ENERGIA','POTENCIA')),
  CONSTRAINT unidades_factor_positivo CHECK (factor_base > 0)
);

COMMENT ON TABLE unidades_medida IS
  'Catalogo GLOBAL de unidades. No lleva company_id a proposito: un kilo pesa lo mismo en todas las empresas, y una tabla por empresa invitaria a que alguien corrija un factor fisico sin que nadie se entere.';

COMMENT ON COLUMN unidades_medida.factor_base IS
  'Cuantas unidades BASE de su magnitud vale una de estas. Un gramo son 0.001 kg, una tonelada son 1000. Para convertir dentro de una misma magnitud: cantidad x factor_base de origen / factor_base de destino.';

COMMENT ON COLUMN unidades_medida.clave_sat IS
  'Clave de c_ClaveUnidad, verificada contra sat_catalogs. NULL cuando el catalogo del SAT no trae esa unidad -HP, kcal, BTU, megajoule-: sirve para costear por dentro, y al facturar se usa otra. Nunca se invento una clave.';

COMMENT ON COLUMN unidades_medida.es_base IS
  'TRUE en la unidad base de cada magnitud. Hay exactamente una por magnitud y su factor_base es 1.';

CREATE INDEX IF NOT EXISTS idx_unidades_magnitud
  ON unidades_medida (magnitud) WHERE activa;

-- La unidad base de cada magnitud es unica. Sin esto, dos unidades podrian
-- declararse base y las conversiones darian resultados distintos segun cual
-- leyera primero la consulta.
CREATE UNIQUE INDEX IF NOT EXISTS idx_unidades_una_base_por_magnitud
  ON unidades_medida (magnitud) WHERE es_base;

-- ---------------------------------------------------------------------------
-- 2. PRESENTACIONES POR PRODUCTO
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS producto_presentaciones (
  id            UUID           PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id    UUID           NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  product_id    UUID           NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  nombre        TEXT           NOT NULL,
  piezas        NUMERIC(18,6)  NOT NULL,
  clave_sat     VARCHAR(40),
  es_venta      BOOLEAN        NOT NULL DEFAULT TRUE,
  es_compra     BOOLEAN        NOT NULL DEFAULT FALSE,
  created_at    TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
  created_by    UUID           REFERENCES users(id),
  deleted_at    TIMESTAMPTZ,
  CONSTRAINT presentacion_piezas_positivas CHECK (piezas > 0)
);

COMMENT ON TABLE producto_presentaciones IS
  'El par, el millar, la caja. NO son magnitudes -no hay una fisica del par-: son formas de agrupar piezas, y por eso van por producto. La caja de uno trae 100 y la de otro 144.';

COMMENT ON COLUMN producto_presentaciones.piezas IS
  'Cuantas piezas trae. Par = 2, millar = 1000, caja de gruesa = 144. Con decimales porque hay presentaciones fraccionarias -medio millar-.';

COMMENT ON COLUMN producto_presentaciones.clave_sat IS
  'Clave de c_ClaveUnidad para facturar en esta presentacion, cuando existe: el par es PR y los millares son H85. Si no existe, se factura por pieza.';

CREATE UNIQUE INDEX IF NOT EXISTS idx_presentacion_unica
  ON producto_presentaciones (company_id, product_id, LOWER(nombre))
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_presentacion_producto
  ON producto_presentaciones (company_id, product_id)
  WHERE deleted_at IS NULL;

-- ---------------------------------------------------------------------------
-- 3. EQUIVALENCIAS ENTRE MAGNITUDES (lo propio de cada producto)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS producto_equivalencias (
  id             UUID           PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id     UUID           NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  product_id     UUID           NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  magnitud_de    VARCHAR(12)    NOT NULL,
  magnitud_a     VARCHAR(12)    NOT NULL,
  factor         NUMERIC(24,12) NOT NULL,
  descripcion    TEXT,
  fuente         TEXT,
  vigente_desde  DATE           NOT NULL DEFAULT CURRENT_DATE,
  vigente_hasta  DATE,
  autorizado_por UUID           REFERENCES users(id),
  created_at     TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
  deleted_at     TIMESTAMPTZ,
  CONSTRAINT equivalencia_factor_positivo CHECK (factor > 0),
  CONSTRAINT equivalencia_magnitudes_distintas CHECK (magnitud_de <> magnitud_a),
  CONSTRAINT equivalencia_magnitud_de_valida CHECK (
    magnitud_de IN ('MASA','VOLUMEN','LONGITUD','SUPERFICIE',
                    'PIEZA','TIEMPO','ENERGIA','POTENCIA')),
  CONSTRAINT equivalencia_magnitud_a_valida CHECK (
    magnitud_a IN ('MASA','VOLUMEN','LONGITUD','SUPERFICIE',
                   'PIEZA','TIEMPO','ENERGIA','POTENCIA')),
  CONSTRAINT equivalencia_vigencia_coherente CHECK (
    vigente_hasta IS NULL OR vigente_hasta >= vigente_desde)
);

-- EL SENTIDO DEL FACTOR. Aqui es donde se equivoca todo el mundo, asi que
-- queda escrito en la base y no solo en el codigo:
--
--   factor = cuantas unidades BASE de magnitud_de equivalen a UNA unidad base
--            de magnitud_a.
--
--   MASA -> PIEZA  factor 0.0035   una pieza son 0.0035 kg
--   MASA -> VOLUMEN factor 0.92    un litro son 0.92 kg   (densidad)
--   MASA -> SUPERFICIE factor 0.0368  un m2 son 0.0368 kg (gramaje)
--   MASA -> LONGITUD factor 0.00617   un metro son 0.00617 kg (peso lineal)
--
-- Para ir DE magnitud_de A magnitud_a se DIVIDE: 50 kg / 0.0035 = 14285.71 pz.
-- Para ir al reves se MULTIPLICA: 14285.71 pz x 0.0035 = 50 kg.
COMMENT ON COLUMN producto_equivalencias.factor IS
  'Cuantas unidades base de magnitud_de equivalen a UNA unidad base de magnitud_a. Densidad 0.92 = un litro son 0.92 kg. Para ir de magnitud_de a magnitud_a se DIVIDE; al reves se multiplica.';

COMMENT ON TABLE producto_equivalencias IS
  'La conversion entre magnitudes NO es universal: depende del producto. Un kilo de tornillos del 6 no son las mismas piezas que un kilo del 12. Por eso el factor vive aqui, con su fuente y su vigencia, y no en el catalogo global.';

COMMENT ON COLUMN producto_equivalencias.fuente IS
  'De donde salio el numero: pesado en bascula, ficha del proveedor, calculado del gramaje. Dentro de dos anos, cuando se cuestione un costo, esto es lo unico que lo defiende.';

COMMENT ON COLUMN producto_equivalencias.autorizado_por IS
  'Quien lo capturo o confirmo. Un agente de IA puede proponer el factor, pero lo guarda una persona y queda a su nombre.';

-- Un producto no puede tener dos factores vigentes para el mismo par de
-- magnitudes: cual ganaria depende del orden del SELECT, y el costo saldria
-- distinto en cada consulta.
CREATE UNIQUE INDEX IF NOT EXISTS idx_equivalencia_vigente_unica
  ON producto_equivalencias (company_id, product_id, magnitud_de, magnitud_a)
  WHERE deleted_at IS NULL AND vigente_hasta IS NULL;

CREATE INDEX IF NOT EXISTS idx_equivalencia_producto
  ON producto_equivalencias (company_id, product_id)
  WHERE deleted_at IS NULL;

-- ---------------------------------------------------------------------------
-- 4. SEMILLA DEL CATALOGO GLOBAL
--
--    clave_sat verificada contra sat_catalogs (c_ClaveUnidad) el 26/12/2026.
--    Las de clave NULL no estan en ese catalogo.
-- ---------------------------------------------------------------------------

INSERT INTO unidades_medida (codigo, nombre, magnitud, factor_base, clave_sat, es_base, nota) VALUES
  -- MASA (base: kilogramo)
  ('KGM', 'Kilogramo',        'MASA',       1,                'KGM', TRUE,  NULL),
  ('GRM', 'Gramo',            'MASA',       0.001,            'GRM', FALSE, NULL),
  ('MGM', 'Miligramo',        'MASA',       0.000001,         'MGM', FALSE, NULL),
  ('TNE', 'Tonelada',         'MASA',       1000,             'TNE', FALSE, NULL),
  ('LBR', 'Libra',            'MASA',       0.45359237,       'LBR', FALSE, 'Factor exacto por definicion internacional.'),
  -- VOLUMEN (base: litro)
  ('LTR', 'Litro',            'VOLUMEN',    1,                'LTR', TRUE,  NULL),
  ('MLT', 'Mililitro',        'VOLUMEN',    0.001,            'MLT', FALSE, NULL),
  ('MTQ', 'Metro cubico',     'VOLUMEN',    1000,             'MTQ', FALSE, NULL),
  ('GLL', 'Galon US',         'VOLUMEN',    3.785411784,      'GLL', FALSE, 'Galon estadounidense. El imperial es otro.'),
  -- LONGITUD (base: metro)
  ('MTR', 'Metro',            'LONGITUD',   1,                'MTR', TRUE,  NULL),
  ('DMT', 'Decimetro',        'LONGITUD',   0.1,              'DMT', FALSE, NULL),
  ('CMT', 'Centimetro',       'LONGITUD',   0.01,             'CMT', FALSE, NULL),
  ('MMT', 'Milimetro',        'LONGITUD',   0.001,            'MMT', FALSE, NULL),
  ('INH', 'Pulgada',          'LONGITUD',   0.0254,           'INH', FALSE, 'Factor exacto por definicion.'),
  -- SUPERFICIE (base: metro cuadrado)
  ('MTK', 'Metro cuadrado',   'SUPERFICIE', 1,                'MTK', TRUE,  NULL),
  ('CMK', 'Centimetro cuadrado','SUPERFICIE', 0.0001,         'CMK', FALSE, NULL),
  ('FTK', 'Pie cuadrado',     'SUPERFICIE', 0.09290304,       'FTK', FALSE, 'Exacto: 0.3048 al cuadrado.'),
  -- PIEZA
  ('H87', 'Pieza',            'PIEZA',      1,                'H87', TRUE,  NULL),
  -- TIEMPO (base: hora)
  ('HUR', 'Hora',             'TIEMPO',     1,                'HUR', TRUE,  NULL),
  ('MIN', 'Minuto',           'TIEMPO',     0.016666666667,   'MIN', FALSE, NULL),
  ('DAY', 'Dia',              'TIEMPO',     24,               'DAY', FALSE, 'Dia de 24 horas, no jornada laboral.'),
  -- ENERGIA (base: kilowatt hora)
  ('KWH', 'Kilowatt hora',    'ENERGIA',    1,                'KWH', TRUE,  NULL),
  ('MWH', 'Megawatt hora',    'ENERGIA',    1000,             'MWH', FALSE, NULL),
  ('JOU', 'Joule',            'ENERGIA',    0.000000277778,   'JOU', FALSE, '1 kWh son 3.6 millones de joules.'),
  ('MJ',  'Megajoule',        'ENERGIA',    0.277777777778,   NULL,  FALSE, 'No esta en c_ClaveUnidad. Se usa para poder calorifico de combustibles.'),
  ('GJ',  'Gigajoule',        'ENERGIA',    277.777777777778, NULL,  FALSE, 'No esta en c_ClaveUnidad. Asi factura el gas natural.'),
  ('KCL', 'Kilocaloria',      'ENERGIA',    0.001162222222,   NULL,  FALSE, 'No esta en c_ClaveUnidad. Kilocaloria termoquimica: 4184 joules exactos.'),
  ('BTU', 'BTU',              'ENERGIA',    0.000293071077,   NULL,  FALSE, 'No esta en c_ClaveUnidad. BTU internacional (IT). Asi vienen las fichas de hornos y calderas.'),
  -- POTENCIA (base: kilowatt) -- hace falta porque las placas vienen en HP
  ('KWT', 'Kilowatt',         'POTENCIA',   1,                'KWT', TRUE,  NULL),
  ('WTT', 'Watt',             'POTENCIA',   0.001,            'WTT', FALSE, NULL),
  ('HP',  'Caballo de fuerza','POTENCIA',   0.745699872,      NULL,  FALSE, 'No esta en c_ClaveUnidad. HP mecanico. Es como viene la placa de casi toda maquina.')
ON CONFLICT (codigo) DO NOTHING;
