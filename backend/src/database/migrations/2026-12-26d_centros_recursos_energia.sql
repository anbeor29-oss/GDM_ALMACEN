-- ===========================================================================
-- FASE 3 DEL MOTOR DE PRODUCCION
-- Centros de costo, recursos con capacidad normal, tarifas y energia.
--
-- NO TOCA INVENTARIOS NI CONTABILIDAD. Todo lo de aqui es catalogo y calculo:
-- se captura lo que cuesta tener y usar cada maquina y cada persona, y lo que
-- cuesta la energia, para que el simulador pueda sumar al costo de materiales
-- lo que hasta ahora no contaba.
--
-- LAS DOS IDEAS QUE SOSTIENEN TODO
--
-- 1. CAPACIDAD NORMAL, NO REAL (garantia G3). Si una maquina puede dar 160
--    horas al mes y trabajo 40, dividir su costo entre 40 meteria el precio de
--    estar parada dentro del producto. Se divide entre las NORMALES, y lo que
--    no se absorbe va al resultado del periodo, visible y separado.
--
-- 2. EL CARGO POR DEMANDA NO SE REPARTE POR CONSUMO (garantia G11). La factura
--    electrica lleva dos cargos: la energia, que depende de cuanto produces, y
--    la demanda, que depende de cuanto prendes a la vez. Repartir los dos por
--    kWh desvia el costo del lote un 7.6% en el ejemplo del plan.
--
-- Idempotente: se puede correr dos veces.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- CENTROS DE COSTO
-- Donde ocurre el trabajo: una linea, un taller, una maquina. Admite un nivel
-- de jerarquia -maquina dentro de linea- porque mas niveles no hacen falta
-- para un taller y complican el reparto sin aportar.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS centros_costo (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id        UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  codigo            VARCHAR(30)  NOT NULL,
  nombre            VARCHAR(160) NOT NULL,
  padre_id          UUID REFERENCES centros_costo(id) ON DELETE SET NULL,
  tipo              VARCHAR(20)  NOT NULL DEFAULT 'PRODUCTIVO',
  -- PRODUCTIVO: fabrica. Su costo entra al producto.
  -- SERVICIO:   mantenimiento, calidad. Reparte a los productivos.
  -- GASTO:      oficina, ventas. NO entra al inventario (garantia G13).
  activo            BOOLEAN      NOT NULL DEFAULT TRUE,
  notas             TEXT,
  created_by        UUID REFERENCES users(id),
  created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  deleted_at        TIMESTAMPTZ,
  CONSTRAINT centro_tipo_valido
    CHECK (tipo IN ('PRODUCTIVO','SERVICIO','GASTO')),
  CONSTRAINT centro_no_es_su_propio_padre
    CHECK (padre_id IS NULL OR padre_id <> id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_centro_codigo_unico
  ON centros_costo (company_id, LOWER(codigo)) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_centro_padre
  ON centros_costo (company_id, padre_id) WHERE deleted_at IS NULL;

-- La llave foranea que la fase 2 dejo pendiente a proposito: entonces esta
-- tabla no existia.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.table_constraints
     WHERE constraint_name = 'receta_operaciones_centro_costo_id_fkey'
  ) THEN
    ALTER TABLE receta_operaciones
      ADD CONSTRAINT receta_operaciones_centro_costo_id_fkey
      FOREIGN KEY (centro_costo_id) REFERENCES centros_costo(id) ON DELETE SET NULL;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- RECURSOS
-- Lo que trabaja: una maquina o una persona. Lleva su capacidad normal, que es
-- la base de todo el reparto, y los datos fisicos que hacen falta para estimar
-- lo que consume.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS recursos (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id           UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  centro_costo_id      UUID NOT NULL REFERENCES centros_costo(id),
  codigo               VARCHAR(30)  NOT NULL,
  nombre               VARCHAR(160) NOT NULL,
  tipo                 VARCHAR(20)  NOT NULL,
  -- MAQUINA, PERSONA, HERRAMIENTA (moldes y troqueles, que se gastan por
  -- piezas y no por horas).

  -- CAPACIDAD NORMAL. Lo que se espera que de en un mes corriente, no lo que
  -- dio. Dividir entre lo real meteria el costo de estar parado dentro del
  -- producto.
  horas_normales_mes   NUMERIC(10,2),
  -- Para herramienta: cuantas piezas aguanta antes de reponerse. Un molde de
  -- suelas dura unas 50,000 inyecciones y su costo se reparte entre esas, no
  -- se carga al lote que lo estreno.
  vida_util_piezas     NUMERIC(14,0),

  -- DATOS FISICOS, para estimar el consumo de energia.
  potencia_kw          NUMERIC(10,3),   -- de la placa, ya convertida de HP
  factor_carga         NUMERIC(5,4),    -- cuanto de la placa usa de verdad
  consumo_especifico   NUMERIC(12,6),   -- kWh por unidad procesada
  consumo_especifico_unidad VARCHAR(10) REFERENCES unidades_medida(codigo),
  -- Metodo de estimacion: para procesos continuos -extrusion, inyeccion,
  -- horneado- manda el consumo especifico, que es como la industria lo mide.
  -- Para intermitentes -troquelado, costura- placa x carga x horas.
  metodo_energia       VARCHAR(20)  NOT NULL DEFAULT 'NINGUNO',

  -- LIGAS a lo que ya existe en NEXO, las dos opcionales.
  activo_fijo_id       UUID REFERENCES activos_fijos(id) ON DELETE SET NULL,
  empleado_id          UUID REFERENCES nomina_empleados(id) ON DELETE SET NULL,

  activo               BOOLEAN      NOT NULL DEFAULT TRUE,
  notas                TEXT,
  created_by           UUID REFERENCES users(id),
  created_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  deleted_at           TIMESTAMPTZ,

  CONSTRAINT recurso_tipo_valido
    CHECK (tipo IN ('MAQUINA','PERSONA','HERRAMIENTA')),
  CONSTRAINT recurso_metodo_energia_valido
    CHECK (metodo_energia IN ('NINGUNO','ESPECIFICO','PLACA')),
  CONSTRAINT recurso_horas_positivas
    CHECK (horas_normales_mes IS NULL OR horas_normales_mes > 0),
  CONSTRAINT recurso_vida_positiva
    CHECK (vida_util_piezas IS NULL OR vida_util_piezas > 0),
  CONSTRAINT recurso_factor_carga_rango
    CHECK (factor_carga IS NULL OR (factor_carga > 0 AND factor_carga <= 1)),
  -- Si se estima por placa hace falta la placa Y el factor de carga; si se
  -- estima por consumo especifico hace falta el consumo Y su unidad. Dejar la
  -- mitad capturada es peor que no capturar nada: el motor estimaria con un
  -- dato incompleto sin avisar.
  CONSTRAINT recurso_metodo_placa_completo
    CHECK (metodo_energia <> 'PLACA'
           OR (potencia_kw IS NOT NULL AND factor_carga IS NOT NULL)),
  CONSTRAINT recurso_metodo_especifico_completo
    CHECK (metodo_energia <> 'ESPECIFICO'
           OR (consumo_especifico IS NOT NULL
               AND consumo_especifico_unidad IS NOT NULL)),
  -- Una herramienta se gasta por piezas; una maquina y una persona por horas.
  CONSTRAINT recurso_herramienta_tiene_vida
    CHECK (tipo <> 'HERRAMIENTA' OR vida_util_piezas IS NOT NULL),
  CONSTRAINT recurso_maquina_persona_tiene_horas
    CHECK (tipo = 'HERRAMIENTA' OR horas_normales_mes IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_recurso_codigo_unico
  ON recursos (company_id, LOWER(codigo)) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_recurso_centro
  ON recursos (company_id, centro_costo_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_recurso_activo_fijo
  ON recursos (activo_fijo_id) WHERE activo_fijo_id IS NOT NULL AND deleted_at IS NULL;

-- ---------------------------------------------------------------------------
-- TARIFAS DE RECURSO
-- Lo que cuesta una hora. Versionada igual que las recetas y por la misma
-- razon: un lote de marzo se costeo con la tarifa de marzo, y subir el sueldo
-- en noviembre no puede cambiarlo.
--
-- LA TARIFA NO ES EL SALARIO. Lleva prestaciones y cargas patronales; por eso
-- se capturan aparte y se ve de que esta hecha.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tarifas_recurso (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id          UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  recurso_id          UUID NOT NULL REFERENCES recursos(id) ON DELETE CASCADE,

  -- Los componentes, cada uno por hora, para que la suma se pueda revisar.
  costo_directo_hora  NUMERIC(14,6) NOT NULL DEFAULT 0,  -- sueldo base
  factor_prestaciones NUMERIC(7,4)  NOT NULL DEFAULT 0,  -- % sobre el directo
  depreciacion_hora   NUMERIC(14,6) NOT NULL DEFAULT 0,
  mantenimiento_hora  NUMERIC(14,6) NOT NULL DEFAULT 0,
  energia_hora        NUMERIC(14,6) NOT NULL DEFAULT 0,
  otros_hora          NUMERIC(14,6) NOT NULL DEFAULT 0,

  vigente_desde       DATE NOT NULL DEFAULT CURRENT_DATE,
  vigente_hasta       DATE,
  origen              VARCHAR(20) NOT NULL DEFAULT 'CAPTURA',
  -- CAPTURA: la escribio una persona.
  -- CALCULADA: la saco el motor de la depreciacion y la factura.
  nota                TEXT,
  autorizada_por      UUID REFERENCES users(id),
  created_by          UUID REFERENCES users(id),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at          TIMESTAMPTZ,

  CONSTRAINT tarifa_origen_valido CHECK (origen IN ('CAPTURA','CALCULADA')),
  CONSTRAINT tarifa_vigencia_coherente
    CHECK (vigente_hasta IS NULL OR vigente_hasta >= vigente_desde),
  CONSTRAINT tarifa_factor_prestaciones_rango
    CHECK (factor_prestaciones >= 0 AND factor_prestaciones < 300),
  CONSTRAINT tarifa_componentes_no_negativos
    CHECK (costo_directo_hora >= 0 AND depreciacion_hora >= 0
           AND mantenimiento_hora >= 0 AND energia_hora >= 0 AND otros_hora >= 0)
);

-- Una sola tarifa abierta por recurso.
CREATE UNIQUE INDEX IF NOT EXISTS idx_tarifa_vigente_unica
  ON tarifas_recurso (recurso_id)
  WHERE deleted_at IS NULL AND vigente_hasta IS NULL;
CREATE INDEX IF NOT EXISTS idx_tarifa_recurso_fecha
  ON tarifas_recurso (company_id, recurso_id, vigente_desde DESC)
  WHERE deleted_at IS NULL;

-- ---------------------------------------------------------------------------
-- FUENTES DE ENERGIA
-- Lo que mueve el taller. El punto de toda esta parte: NINGUNA se compra en la
-- unidad en que se consume. El LP se compra por litro y se consume como calor;
-- hay que pasar por densidad y poder calorifico.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fuentes_energia (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id         UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  codigo             VARCHAR(30)  NOT NULL,
  nombre             VARCHAR(120) NOT NULL,
  tipo               VARCHAR(20)  NOT NULL,
  -- ELECTRICA, COMBUSTIBLE, GENERADA (vapor, aire comprimido), AGUA

  -- Como se COMPRA.
  unidad_compra      VARCHAR(10) NOT NULL REFERENCES unidades_medida(codigo),

  -- Como se convierte a energia. Los dos pueden ir en NULL para la
  -- electricidad, que ya se compra en kWh.
  densidad_kg_por_unidad   NUMERIC(14,6),   -- 0.54 kg/L el LP
  poder_calorifico_mj_kg   NUMERIC(14,6),   -- 46.1 MJ/kg el LP
  -- Lo anterior da el kWh por unidad de compra. Se puede capturar directo
  -- cuando el proveedor lo da asi.
  kwh_por_unidad           NUMERIC(14,6),

  -- La electricidad lleva un segundo cargo que NO depende del consumo.
  tiene_cargo_demanda BOOLEAN NOT NULL DEFAULT FALSE,

  fuente_dato        TEXT,    -- quien dio estos numeros; la mezcla del LP varia
  activa             BOOLEAN  NOT NULL DEFAULT TRUE,
  created_by         UUID REFERENCES users(id),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at         TIMESTAMPTZ,

  CONSTRAINT fuente_tipo_valido
    CHECK (tipo IN ('ELECTRICA','COMBUSTIBLE','GENERADA','AGUA')),
  CONSTRAINT fuente_valores_positivos
    CHECK ((densidad_kg_por_unidad IS NULL OR densidad_kg_por_unidad > 0)
       AND (poder_calorifico_mj_kg IS NULL OR poder_calorifico_mj_kg > 0)
       AND (kwh_por_unidad IS NULL OR kwh_por_unidad > 0)),
  -- Un combustible que no dice cuanta energia trae no sirve para comparar
  -- nada: o se capturan densidad y poder calorifico, o el kWh por unidad.
  CONSTRAINT fuente_combustible_convertible
    CHECK (tipo <> 'COMBUSTIBLE'
           OR kwh_por_unidad IS NOT NULL
           OR (densidad_kg_por_unidad IS NOT NULL
               AND poder_calorifico_mj_kg IS NOT NULL)),
  -- Solo la electricidad tiene cargo por demanda.
  CONSTRAINT fuente_demanda_solo_electrica
    CHECK (NOT tiene_cargo_demanda OR tipo = 'ELECTRICA')
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_fuente_codigo_unico
  ON fuentes_energia (company_id, LOWER(codigo)) WHERE deleted_at IS NULL;

-- ---------------------------------------------------------------------------
-- TARIFAS DE ENERGIA
-- El precio por unidad de compra, con su vigencia. Para la electricidad, ademas
-- el cargo por kW de demanda, que se reparte por OTRA base (garantia G11).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS energia_tarifas (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id          UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  fuente_id           UUID NOT NULL REFERENCES fuentes_energia(id) ON DELETE CASCADE,
  precio_unidad       NUMERIC(14,6) NOT NULL,
  cargo_demanda_kw    NUMERIC(14,6),
  vigente_desde       DATE NOT NULL DEFAULT CURRENT_DATE,
  vigente_hasta       DATE,
  provisional         BOOLEAN NOT NULL DEFAULT FALSE,
  -- Provisional = puesta para poder costear antes de que llegue el recibo. Se
  -- ajusta por diferencia cuando llega (garantia G8/G14).
  nota                TEXT,
  created_by          UUID REFERENCES users(id),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at          TIMESTAMPTZ,

  CONSTRAINT energia_tarifa_precio_positivo CHECK (precio_unidad > 0),
  CONSTRAINT energia_tarifa_demanda_no_negativa
    CHECK (cargo_demanda_kw IS NULL OR cargo_demanda_kw >= 0),
  CONSTRAINT energia_tarifa_vigencia_coherente
    CHECK (vigente_hasta IS NULL OR vigente_hasta >= vigente_desde)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_energia_tarifa_vigente_unica
  ON energia_tarifas (fuente_id)
  WHERE deleted_at IS NULL AND vigente_hasta IS NULL;

-- ---------------------------------------------------------------------------
-- CONSUMOS: LA FACTURA
-- Lo que de verdad llego del proveedor, con sus fechas REALES. CFE factura del
-- 15 al 15 y el costo de produccion es mensual: el desfase se prorratea por
-- dias (garantia G14), no se asigna al mes en que cayo el recibo.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS energia_consumos (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id         UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  fuente_id          UUID NOT NULL REFERENCES fuentes_energia(id),
  periodo_desde      DATE NOT NULL,
  periodo_hasta      DATE NOT NULL,
  cantidad           NUMERIC(18,6) NOT NULL,   -- en la unidad de compra
  importe_energia    NUMERIC(16,2) NOT NULL,
  demanda_kw         NUMERIC(12,3),
  importe_demanda    NUMERIC(16,2) NOT NULL DEFAULT 0,
  otros_cargos       NUMERIC(16,2) NOT NULL DEFAULT 0,
  -- Del CFDI del proveedor, cuando lo hay. Liga la factura al respaldo.
  cfdi_uuid          VARCHAR(40),
  folio              VARCHAR(60),
  nota               TEXT,
  created_by         UUID REFERENCES users(id),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at         TIMESTAMPTZ,

  CONSTRAINT consumo_periodo_coherente CHECK (periodo_hasta >= periodo_desde),
  CONSTRAINT consumo_cantidad_positiva CHECK (cantidad > 0),
  CONSTRAINT consumo_importes_no_negativos
    CHECK (importe_energia >= 0 AND importe_demanda >= 0 AND otros_cargos >= 0),
  -- Si se cobro demanda, tiene que decirse cuantos kW: sin eso no se puede
  -- repartir por capacidad instalada y acabaria yendose por consumo, que es
  -- justo lo que la garantia G11 prohibe.
  CONSTRAINT consumo_demanda_con_kw
    CHECK (importe_demanda = 0 OR demanda_kw IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_consumo_sin_duplicar
  ON energia_consumos (company_id, fuente_id, periodo_desde, periodo_hasta)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_consumo_periodo
  ON energia_consumos (company_id, periodo_desde, periodo_hasta)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_consumo_uuid
  ON energia_consumos (company_id, cfdi_uuid)
  WHERE cfdi_uuid IS NOT NULL AND deleted_at IS NULL;

-- ---------------------------------------------------------------------------
-- QUE FUENTE USA CADA RECURSO
-- Una extrusora puede llevar electricidad para el motor y gas para el horno.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS recurso_consumo_energia (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id         UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  recurso_id         UUID NOT NULL REFERENCES recursos(id) ON DELETE CASCADE,
  fuente_id          UUID NOT NULL REFERENCES fuentes_energia(id) ON DELETE CASCADE,
  -- Lo que consume de ESTA fuente, en kWh por hora de maquina o por unidad
  -- procesada segun el metodo del recurso.
  consumo            NUMERIC(14,6) NOT NULL,
  base               VARCHAR(20)   NOT NULL DEFAULT 'HORA',
  -- HORA: kWh por hora de maquina. UNIDAD: kWh por unidad procesada.
  nota               TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at         TIMESTAMPTZ,

  CONSTRAINT rce_consumo_positivo CHECK (consumo > 0),
  CONSTRAINT rce_base_valida CHECK (base IN ('HORA','UNIDAD'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_rce_una_por_fuente
  ON recurso_consumo_energia (recurso_id, fuente_id) WHERE deleted_at IS NULL;

-- ---------------------------------------------------------------------------
-- CONCILIACION
-- La suma de lo estimado NUNCA da la factura. La diferencia tiene nombre:
-- alumbrado, oficina, compresor en vacio, maquinas prendidas sin producir.
--
-- El motor la ENSEÑA y pide decidir como se parte (garantia G12). No la
-- reparte solo: un 26% repartido a ciegas infla el costo de todo lo que se
-- fabrico ese mes. Y lo que es de oficina y ventas va al GASTO, no al
-- inventario (garantia G13).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS energia_conciliacion (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id         UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  fuente_id          UUID NOT NULL REFERENCES fuentes_energia(id),
  anio               SMALLINT NOT NULL,
  mes                SMALLINT NOT NULL,

  estimado_kwh       NUMERIC(18,6) NOT NULL,
  facturado_kwh      NUMERIC(18,6) NOT NULL,
  -- facturado / estimado. Si da 1.3548, por cada kWh estimado llegaron 1.35.
  factor             NUMERIC(14,6),

  -- COMO SE PARTIO LA DIFERENCIA. Las tres tienen que sumar la diferencia.
  a_indirectos_kwh   NUMERIC(18,6) NOT NULL DEFAULT 0,  -- planta: alumbrado
  a_gasto_kwh        NUMERIC(18,6) NOT NULL DEFAULT 0,  -- oficina y ventas
  a_ociosa_kwh       NUMERIC(18,6) NOT NULL DEFAULT 0,  -- prendido sin producir

  decidida_por       UUID REFERENCES users(id),
  decidida_at        TIMESTAMPTZ,
  nota               TEXT,
  created_by         UUID REFERENCES users(id),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at         TIMESTAMPTZ,

  CONSTRAINT conciliacion_mes_valido CHECK (mes BETWEEN 1 AND 12),
  CONSTRAINT conciliacion_anio_valido CHECK (anio BETWEEN 2000 AND 2100),
  CONSTRAINT conciliacion_cantidades_no_negativas
    CHECK (estimado_kwh >= 0 AND facturado_kwh >= 0
           AND a_indirectos_kwh >= 0 AND a_gasto_kwh >= 0 AND a_ociosa_kwh >= 0),
  -- Una conciliacion decidida tiene que decir QUIEN decidio y CUANDO. Sin eso
  -- no se puede defender ante nadie por que el costo del mes es el que es.
  CONSTRAINT conciliacion_decidida_completa
    CHECK ((decidida_por IS NULL) = (decidida_at IS NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_conciliacion_unica
  ON energia_conciliacion (company_id, fuente_id, anio, mes)
  WHERE deleted_at IS NULL;

-- ===========================================================================
-- SEMILLA: nada.
--
-- A proposito. Los valores fisicos del plan -0.54 kg/L del LP, 46.1 MJ/kg- son
-- de REFERENCIA, y la mezcla del LP y la humedad de la lena cambian el poder
-- calorifico de verdad. Sembrarlos como si fueran de la empresa seria poner
-- numeros que nadie confirmo en un calculo que decide precios. La pantalla los
-- SUGIERE al dar de alta una fuente y la empresa los confirma con su
-- proveedor.
-- ===========================================================================

COMMENT ON TABLE centros_costo IS
  'Donde ocurre el trabajo. tipo GASTO no entra al inventario (G13).';
COMMENT ON COLUMN recursos.horas_normales_mes IS
  'Capacidad NORMAL, no real: dividir entre lo real mete el costo de estar parado en el producto (G3).';
COMMENT ON COLUMN energia_tarifas.cargo_demanda_kw IS
  'Se reparte por capacidad instalada y horas normales, NUNCA por consumo (G11).';
COMMENT ON TABLE energia_conciliacion IS
  'La diferencia entre lo estimado y la factura no se reparte a ciegas: se enseña y alguien decide (G12).';
