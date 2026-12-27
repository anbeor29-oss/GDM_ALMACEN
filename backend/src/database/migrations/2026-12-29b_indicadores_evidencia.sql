-- ═══════════════════════════════════════════════════════════════════════════
-- FUENTE, VIGENCIA Y ESTADO DE CADA INDICADOR ANUAL (sin tocar sus valores)
--
-- Las cifras siguen viviendo donde viven (nomina_ejercicios, nomina_tarifa_isr,
-- nomina_subsidio, nomina_cuotas_imss, fiscal_inpc, fiscal_tasa_recargos). Esta
-- tabla solo dice, por anio e indicador: de donde sale, desde cuando rige,
-- cuando se publico y si esta validado, capturado sin validar, presunto o
-- pendiente de publicacion.
--
-- La siembra NO trae cifras: solo estados que se deducen de banderas que ya
-- estan en la base (confirmado / presunta). Nadie pasa a VALIDADO aqui salvo lo
-- que ya estaba confirmado.
--
-- REVERSION: DROP TABLE IF EXISTS fiscal_indicador_evidencia;
--   DELETE FROM schema_migrations WHERE filename = '2026-12-29b_indicadores_evidencia.sql';
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS fiscal_indicador_evidencia (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  anio              INT NOT NULL CHECK (anio BETWEEN 2000 AND 2100),
  indicador         VARCHAR(20) NOT NULL CHECK (indicador IN (
                      'UMA','SMG','SMG_ZLFN','UMI','INPC','ISR','SUBSIDIO',
                      'CUOTAS_IMSS','RECARGOS')),
  estado            VARCHAR(25) NOT NULL CHECK (estado IN (
                      'PENDIENTE_PUBLICACION','PRESUNTO','CAPTURADO','VALIDADO')),
  vigente_desde     DATE,
  vigente_hasta     DATE,
  fuente_nombre     TEXT,
  fuente_url        TEXT CHECK (fuente_url IS NULL OR fuente_url ~ '^https://'),
  dof_codigo        BIGINT,
  fecha_publicacion DATE,
  nota              TEXT,
  validado_por      UUID,
  validado_at       TIMESTAMPTZ,
  updated_by        UUID,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (anio, indicador)
);

-- ── Siembra de estados ──────────────────────────────────────────────────────
-- UMA, salarios minimos y UMI: el ejercicio confirmado -> VALIDADO.
INSERT INTO fiscal_indicador_evidencia (anio, indicador, estado, vigente_desde, fuente_nombre, nota)
SELECT e.anio, i.ind,
       CASE WHEN e.confirmado THEN 'VALIDADO' ELSE 'CAPTURADO' END,
       CASE WHEN i.ind = 'UMA' THEN make_date(e.anio, 2, 1) ELSE make_date(e.anio, 1, 1) END,
       i.fuente, NULL
  FROM nomina_ejercicios e
 CROSS JOIN (VALUES ('UMA','INEGI'),('SMG','CONASAMI'),('SMG_ZLFN','CONASAMI'),('UMI','INFONAVIT')) AS i(ind, fuente)
 WHERE e.anio >= 2026
ON CONFLICT (anio, indicador) DO NOTHING;

-- 2027: la UMA aun no se publica (INEGI en enero, rige el 01/02). Lo sembrado
-- en nomina_ejercicios es la de 2026, que es la que rige en enero.
UPDATE fiscal_indicador_evidencia
   SET estado = 'PENDIENTE_PUBLICACION',
       nota = 'El INEGI la publica en enero y rige desde el 01/02/2027. En enero de 2027 rige la UMA de 2026.'
 WHERE anio = 2027 AND indicador = 'UMA' AND estado <> 'VALIDADO';

-- Tarifa del Art. 96 y subsidio: presunta -> PRESUNTO; si no, VALIDADO solo si
-- el ejercicio esta confirmado.
INSERT INTO fiscal_indicador_evidencia (anio, indicador, estado, vigente_desde, fuente_nombre)
SELECT t.anio, 'ISR',
       CASE WHEN bool_or(t.presunta) THEN 'PRESUNTO'
            WHEN bool_and(coalesce(e.confirmado, false)) THEN 'VALIDADO' ELSE 'CAPTURADO' END,
       make_date(t.anio, 1, 1), 'SAT — Anexo 8 de la RMF'
  FROM nomina_tarifa_isr t LEFT JOIN nomina_ejercicios e ON e.anio = t.anio
 WHERE t.anio >= 2026
 GROUP BY t.anio
ON CONFLICT (anio, indicador) DO NOTHING;

INSERT INTO fiscal_indicador_evidencia (anio, indicador, estado, vigente_desde, fuente_nombre)
SELECT s.anio, 'SUBSIDIO',
       CASE WHEN bool_or(s.presunta) THEN 'PRESUNTO'
            WHEN bool_and(coalesce(e.confirmado, false)) THEN 'VALIDADO' ELSE 'CAPTURADO' END,
       min(s.vigente_desde), 'Decreto del subsidio para el empleo (DOF)'
  FROM nomina_subsidio s LEFT JOIN nomina_ejercicios e ON e.anio = s.anio
 WHERE s.anio >= 2026
 GROUP BY s.anio
ON CONFLICT (anio, indicador) DO NOTHING;

-- Cuotas IMSS: si existe el renglon del anio, su bandera; si no, pendiente.
INSERT INTO fiscal_indicador_evidencia (anio, indicador, estado, vigente_desde, fuente_nombre)
SELECT a.anio, 'CUOTAS_IMSS',
       CASE WHEN c.anio IS NULL THEN 'PENDIENTE_PUBLICACION'
            WHEN c.confirmado THEN 'VALIDADO' ELSE 'CAPTURADO' END,
       make_date(a.anio, 1, 1), 'LSS y transitorios de la reforma de 2020'
  FROM (VALUES (2026), (2027)) AS a(anio)
  LEFT JOIN nomina_cuotas_imss c ON c.anio = a.anio
ON CONFLICT (anio, indicador) DO NOTHING;

-- Recargos e INPC: no traen bandera de validacion -> CAPTURADO.
INSERT INTO fiscal_indicador_evidencia (anio, indicador, estado, vigente_desde, fuente_nombre)
SELECT anio, 'RECARGOS', 'CAPTURADO', make_date(anio, 1, 1), coalesce(fuente, 'Ley de Ingresos de la Federacion')
  FROM fiscal_tasa_recargos WHERE anio >= 2026
ON CONFLICT (anio, indicador) DO NOTHING;

INSERT INTO fiscal_indicador_evidencia (anio, indicador, estado, fuente_nombre, fuente_url)
SELECT DISTINCT anio, 'INPC', 'CAPTURADO', 'INEGI (BIE)', 'https://www.inegi.org.mx/temas/inpc/'
  FROM fiscal_inpc WHERE anio >= 2026
ON CONFLICT (anio, indicador) DO NOTHING;
