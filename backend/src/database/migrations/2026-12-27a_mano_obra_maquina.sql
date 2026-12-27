-- ===========================================================================
-- FASE 5 DEL MOTOR DE PRODUCCION: MANO DE OBRA, MAQUINA Y ENERGIA POR ORDEN
--
-- Lo que decidio la empresa al arrancar la fase (27/12/2026):
--
--   · LA GENTE: las horas que dio el checador se REPARTEN entre las ordenes en
--     proceso del centro de cada persona, en proporcion al tiempo estandar de
--     la receta. El supervisor puede corregir el reparto antes de aplicarlo.
--     Nadie marca nada extra en el kiosco.
--
--   · LAS MAQUINAS: siempre el estandar. Minutos de la receta por la cantidad
--     de la orden. No se capturan horas reales de maquina.
--
-- Tres reglas que valen mas que las tablas:
--
--  1. NO SE INVENTAN HORAS. Lo que se reparte de una persona en un dia es
--     exactamente lo que dio el checador. El supervisor mueve horas entre
--     ordenes, no las crea: si el reparto de un dia no suma lo checado, no se
--     aplica.
--
--  2. UN DIA DE UNA PERSONA SE REPARTE UNA SOLA VEZ (garantia G6). El candado
--     es `reparto_dias_aplicados`: su llave primaria es persona + dia. Aplicar
--     dos repartos que se enciman revienta en el segundo, sin importar quien
--     llego primero.
--
--  3. LA TARIFA SE FOTOGRAFIA AL APLICAR. Subir la tarifa en marzo no cambia lo
--     que costo la mano de obra de enero.
--
-- Idempotente: se puede correr dos veces.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. Donde se hace cada etapa, y en que maquina
--
--    `centro_costo_id` ya existia desde la fase 2 pero ninguna pantalla lo
--    llenaba. La maquina es nueva. Las dos son opcionales: una etapa sin
--    maquina no cuesta maquina, y la pantalla lo dice.
-- ---------------------------------------------------------------------------
ALTER TABLE receta_operaciones
  ADD COLUMN IF NOT EXISTS recurso_id UUID REFERENCES recursos(id) ON DELETE SET NULL;

COMMENT ON COLUMN receta_operaciones.recurso_id IS
  'FASE 5. La maquina de la etapa. Sus minutos por la escala de la orden, entre 60, son las horas maquina estandar que se cobran a la tarifa vigente de la maquina.';

-- ---------------------------------------------------------------------------
-- 2. EL REPARTO: un centro y un periodo
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS repartos_mano_obra (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  centro_costo_id  UUID NOT NULL REFERENCES centros_costo(id),
  desde            DATE NOT NULL,
  hasta            DATE NOT NULL,
  estado           VARCHAR(10) NOT NULL DEFAULT 'PROPUESTO'
                   CHECK (estado IN ('PROPUESTO','APLICADO','ANULADO')),
  -- Lo que el motor tuvo que avisar al proponer: checadas sin salida, personas
  -- sin trabajador ligado. Se guarda para que quien aplica lo vea igual.
  avisos           JSONB NOT NULL DEFAULT '[]'::jsonb,
  notas            TEXT,
  created_by       UUID REFERENCES users(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  aplicado_por     UUID REFERENCES users(id),
  aplicado_at      TIMESTAMPTZ,
  anulado_por      UUID REFERENCES users(id),
  anulado_at       TIMESTAMPTZ,
  motivo_anula     TEXT,
  CONSTRAINT reparto_periodo_coherente CHECK (hasta >= desde),
  -- Un mes y un dia como tope: un reparto de un trimestre no lo revisa nadie.
  CONSTRAINT reparto_periodo_corto CHECK (hasta - desde <= 31),
  -- Solo se anula lo aplicado: una propuesta que no sirve se descarta y ya.
  CONSTRAINT reparto_aplicado_completo CHECK (
    estado = 'PROPUESTO' OR (aplicado_por IS NOT NULL AND aplicado_at IS NOT NULL)),
  CONSTRAINT reparto_anulado_completo CHECK (
    estado <> 'ANULADO'
    OR (anulado_por IS NOT NULL AND anulado_at IS NOT NULL AND motivo_anula IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_reparto_empresa
  ON repartos_mano_obra (company_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 3. LOS RENGLONES: persona, dia, orden, horas
--
--    `orden_id` NULL es la parte del dia que no fue a ninguna orden: horas
--    pagadas que el producto no absorbe. Se ven aparte, no se esconden.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS reparto_lineas (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  reparto_id       UUID NOT NULL REFERENCES repartos_mano_obra(id) ON DELETE CASCADE,
  recurso_id       UUID NOT NULL REFERENCES recursos(id),
  fecha            DATE NOT NULL,
  -- Lo que dio el checador ese dia. Igual en todos los renglones de la misma
  -- persona y dia: es contra lo que se cuadra.
  horas_checador   NUMERIC(10,4) NOT NULL CHECK (horas_checador > 0),
  orden_id         UUID REFERENCES ordenes_produccion(id),
  horas_propuestas NUMERIC(10,4) NOT NULL DEFAULT 0 CHECK (horas_propuestas >= 0),
  horas            NUMERIC(10,4) NOT NULL CHECK (horas >= 0),
  -- La foto al aplicar.
  tarifa_id        UUID REFERENCES tarifas_recurso(id),
  tarifa_hora      NUMERIC(14,6),
  importe          NUMERIC(18,6),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Un renglon por persona, dia y orden dentro de un reparto. El de "sin orden"
-- tambien es uno solo: por eso el COALESCE.
CREATE UNIQUE INDEX IF NOT EXISTS idx_reparto_linea_unica
  ON reparto_lineas (reparto_id, recurso_id, fecha,
                     COALESCE(orden_id, '00000000-0000-0000-0000-000000000000'::uuid));
-- Lo que lee la orden para saber cuanta mano de obra lleva.
CREATE INDEX IF NOT EXISTS idx_reparto_linea_orden
  ON reparto_lineas (orden_id) WHERE orden_id IS NOT NULL;
-- Lo que lee la capacidad del mes.
CREATE INDEX IF NOT EXISTS idx_reparto_linea_recurso_fecha
  ON reparto_lineas (company_id, recurso_id, fecha);

-- ---------------------------------------------------------------------------
-- 4. EL CANDADO — garantia G6
--
--    Existe mientras el reparto este APLICADO. Anular el reparto borra sus
--    renglones de aqui y el dia se puede volver a repartir.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS reparto_dias_aplicados (
  recurso_id       UUID NOT NULL REFERENCES recursos(id),
  fecha            DATE NOT NULL,
  company_id       UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  reparto_id       UUID NOT NULL REFERENCES repartos_mano_obra(id) ON DELETE CASCADE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (recurso_id, fecha)
);
CREATE INDEX IF NOT EXISTS idx_reparto_dias_reparto
  ON reparto_dias_aplicados (reparto_id);

-- ---------------------------------------------------------------------------
-- 5. Las ordenes que empezaron en un mes: lo lee la capacidad del mes y la
--    conciliacion de energia, que cuentan las horas maquina de esas ordenes.
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_orden_fecha_inicio
  ON ordenes_produccion (company_id, fecha_inicio)
  WHERE deleted_at IS NULL AND fecha_inicio IS NOT NULL;

-- Un trabajador de nomina es UNA persona de produccion. Ligado a dos, el reparto
-- leeria sus checadas dos veces y le cobraria a las ordenes el doble de horas.
-- Hasta hoy ninguna pantalla capturaba el enlace, asi que no deberia haber
-- repetidos; si los hubiera, el indice no se crea y lo dice (no rompe el arranque).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM recursos
              WHERE empleado_id IS NOT NULL AND deleted_at IS NULL
              GROUP BY empleado_id HAVING COUNT(*) > 1) THEN
    RAISE NOTICE 'Hay trabajadores ligados a dos recursos: idx_recurso_empleado_unico no se creo.';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS idx_recurso_empleado_unico
      ON recursos (empleado_id)
      WHERE empleado_id IS NOT NULL AND deleted_at IS NULL;
  END IF;
END $$;

-- SEMILLA: ninguna. Un reparto es un hecho de la empresa.
