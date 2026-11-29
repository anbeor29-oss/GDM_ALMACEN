-- ============================================================================
-- Papel de trabajo del Capítulo X y del Art. 28-XXXII (reforma DOF 13-11-2026).
--
-- QUÉ SE CAPTURA Y POR QUÉ NO SE DEDUCE SOLO
-- NEXO puede proponer los ingresos acumulables y las deducciones autorizadas
-- desde los CFDI, pero el resto del cálculo pide datos que no están en un
-- comprobante:
--
--   · los intereses DEVENGADOS a cargo y los acumulados a favor — devengado no
--     es flujo, y un pagaré bancario no siempre trae CFDI;
--   · la deducción del ejercicio por inversiones, que sale del papel de trabajo
--     de activo fijo y de los gastos y cargos diferidos;
--   · las pérdidas fiscales pendientes y las deducciones que no cupieron en
--     ejercicios anteriores, que vienen de la declaración del año pasado;
--   · si la empresa cae en alguna de las nueve excepciones del Art. 78-E, que
--     dependen de su régimen, de su antigüedad en el RFC o de qué estímulos
--     aplicó.
--
-- Inventar cualquiera de esos números sería peor que pedirlos: este papel de
-- trabajo decide cuánto ISR paga una empresa grande.
--
-- UNA FILA POR EMPRESA Y EJERCICIO
-- Es un cálculo anual. La llave es (empresa, año) y se sobreescribe al capturar,
-- igual que el coeficiente de utilidad que ya vive en cedula_pm_coeficiente.
-- ============================================================================

CREATE TABLE IF NOT EXISTS cedula_capitulo_x (
  company_id  UUID    NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  anio        INTEGER NOT NULL,

  /* Lo que viene de la declaración anterior */
  perdidas_pendientes      NUMERIC(18,2) NOT NULL DEFAULT 0,
  deducciones_arrastradas  NUMERIC(18,2) NOT NULL DEFAULT 0,
  intereses_arrastrados    NUMERIC(18,2) NOT NULL DEFAULT 0,

  /* Del ejercicio que se calcula */
  intereses_a_cargo        NUMERIC(18,2) NOT NULL DEFAULT 0,
  intereses_a_favor        NUMERIC(18,2) NOT NULL DEFAULT 0,
  deduccion_inversiones    NUMERIC(18,2) NOT NULL DEFAULT 0,
  ptu_pagada               NUMERIC(18,2) NOT NULL DEFAULT 0,

  /* Los 20 millones del 28-XXXII, si hay grupo y hay que repartirlos.
   * NULL = le tocan los 20 completos. */
  umbral_intereses         NUMERIC(18,2),

  /* Si el usuario prefiere capturar los dos grandes en vez de tomar lo que
   * NEXO propone desde los CFDI. NULL = usar lo propuesto. */
  ingresos_acumulables     NUMERIC(18,2),
  deducciones_autorizadas  NUMERIC(18,2),

  /* Claves del Art. 78-E que marcó quien captura (COORDINADOS, MAQUILA, …). */
  excepciones              TEXT[] NOT NULL DEFAULT '{}',

  /* De la última anual presentada, para el coeficiente del transitorio 2027. */
  ingresos_ultima_anual     NUMERIC(18,2) NOT NULL DEFAULT 0,
  deducciones_ultima_anual  NUMERIC(18,2) NOT NULL DEFAULT 0,

  notas       TEXT,
  updated_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at  TIMESTAMP NOT NULL DEFAULT NOW(),

  PRIMARY KEY (company_id, anio)
);

COMMENT ON TABLE cedula_capitulo_x IS
  'Datos capturados del papel de trabajo del Capítulo X (78-A a 78-F) y del Art. 28-XXXII, LISR 2027.';
COMMENT ON COLUMN cedula_capitulo_x.umbral_intereses IS
  'Parte de los $20,000,000 que le toca a esta empresa cuando el grupo los reparte. NULL = los 20 completos.';
COMMENT ON COLUMN cedula_capitulo_x.excepciones IS
  'Claves del Art. 78-E marcadas por el usuario; con cualquiera, el Capítulo X no aplica.';
