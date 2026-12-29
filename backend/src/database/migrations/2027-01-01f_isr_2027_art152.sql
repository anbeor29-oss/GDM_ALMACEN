-- ═══════════════════════════════════════════════════════════════════════════
-- TARIFAS DEL ISR 2027: SE CONSERVAN LAS DE 2026 (LISR art. 152, último párrafo)
--
-- FUNDAMENTO. LISR art. 152, último párrafo, en relación con el art. 96 (texto
-- vigente, última reforma DOF 13/11/2026): las cantidades de las tarifas sólo se
-- actualizan cuando la inflación acumulada desde el último mes que se utilizó en la
-- última actualización EXCEDE del 10 %, y la actualización entra el 1 de enero del
-- ejercicio siguiente a aquel en que se excedió.
--
-- ÚLTIMA ACTUALIZACIÓN: la de 2026 (Anexo 8 de la RMF 2026, DOF 28/12/2025). La
-- tarifa mensual y la anual de 2026 son las de 2023 × 1.1321 al centavo (64 cifras
-- cotejadas el 29/12/2026), y 1.1321 = INPC nov-2025 (142.645, DOF 10/12/2025) ÷
-- INPC nov-2022 (125.997, DOF 09/12/2022). Último mes utilizado: NOVIEMBRE DE 2025.
-- Para que 2027 tuviera tarifa nueva, el INPC tendría que haber pasado de 156.910
-- (142.645 × 1.10) en algún mes de diciembre de 2025 a diciembre de 2026.
--
-- QUÉ HACE ESTA MIGRACIÓN (no cambia ni una cifra):
--  1. nomina_tarifa_isr_version: ejercicio, versión, origen, fecha de publicación,
--     fundamento, INPC base y de referencia, inflación acumulada, factor y quién
--     autoriza. nomina_tarifa_isr_historial: cada alta, cambio o baja de un renglón.
--  2. Candado: ningún INSERT/UPDATE/DELETE en nomina_tarifa_isr pasa sin motivo
--     registrado (variable de sesión nexo.tarifa_isr_motivo), y todo queda en el
--     historial. La pantalla y las migraciones futuras lo ponen; un UPDATE suelto
--     desde psql, no.
--  3. 2027: comprueba que sus renglones son IDÉNTICOS a los de 2026 (si falta alguno
--     lo copia; si alguno difiere, se detiene), comprueba con fiscal_inpc que ningún
--     mes del periodo excede el 10 % (si alguno excede, se detiene), quita la marca
--     «presunta» y deja la fuente con el fundamento.
--  4. La evidencia de Indicadores pasa a CAPTURADO (no VALIDADO: la firma sigue
--     siendo del usuario al confirmar el ejercicio).
--
-- REVERSION:
--   DROP TRIGGER IF EXISTS trg_nomina_tarifa_isr_guardia ON nomina_tarifa_isr;
--   DROP FUNCTION IF EXISTS nomina_tarifa_isr_guardia();
--   UPDATE nomina_tarifa_isr SET presunta = true,
--          fuente = 'PRESUNTA: copia de la tarifa 2026 (Anexo 8 RMF 2026, DOF 28/12/2025).'
--    WHERE anio = 2027;
--   UPDATE fiscal_indicador_evidencia SET estado = 'PRESUNTO' WHERE anio = 2027 AND indicador = 'ISR';
--   DROP TABLE IF EXISTS nomina_tarifa_isr_historial;
--   DROP TABLE IF EXISTS nomina_tarifa_isr_version;
--   DELETE FROM schema_migrations WHERE filename = '2027-01-01f_isr_2027_art152.sql';
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS nomina_tarifa_isr_version (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  anio                 INT NOT NULL CHECK (anio BETWEEN 2000 AND 2100),
  version              INT NOT NULL CHECK (version >= 1),
  origen               VARCHAR(30) NOT NULL CHECK (origen IN (
                         'PUBLICACION_OFICIAL',      -- Anexo 8 de la RMF del año
                         'SIN_ACTUALIZAR_ART152',    -- se conservan las del año anterior
                         'ACTUALIZACION_INFLACION',  -- el INPC excedió el 10 % (art. 152)
                         'CORRECCION_CAPTURA')),     -- error de dedo contra la fuente
  anio_base            INT,                          -- de qué año son las cifras
  fecha_publicacion    DATE,
  fundamento           TEXT NOT NULL,
  inpc_base_anio       INT, inpc_base_mes INT, inpc_base NUMERIC(14,6),
  inpc_ref_anio        INT, inpc_ref_mes  INT, inpc_ref  NUMERIC(14,6),
  inflacion_acumulada  NUMERIC(10,4),
  factor               NUMERIC(10,4),
  nota                 TEXT,
  autorizado_por       UUID,
  autorizado_nombre    TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (anio, version)
);

CREATE TABLE IF NOT EXISTS nomina_tarifa_isr_historial (
  id            BIGSERIAL PRIMARY KEY,
  anio          INT NOT NULL,
  periodicidad  VARCHAR(12),
  renglon       INT,
  accion        VARCHAR(6) NOT NULL CHECK (accion IN ('INSERT','UPDATE','DELETE')),
  antes         JSONB,
  despues       JSONB,
  motivo        TEXT NOT NULL,
  version_id    UUID,
  usuario_id    UUID,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_tarifa_isr_hist_anio ON nomina_tarifa_isr_historial (anio, created_at DESC);

CREATE OR REPLACE FUNCTION nomina_tarifa_isr_guardia() RETURNS trigger AS $$
DECLARE
  v_motivo  TEXT := NULLIF(current_setting('nexo.tarifa_isr_motivo', true), '');
  v_usuario TEXT := NULLIF(current_setting('nexo.usuario', true), '');
  v_version TEXT := NULLIF(current_setting('nexo.tarifa_isr_version', true), '');
BEGIN
  IF v_motivo IS NULL THEN
    RAISE EXCEPTION 'Las tarifas del ISR (LISR arts. 96 y 152) no se cambian sin motivo registrado: usa Nómina → Parámetros, o en una migración fija nexo.tarifa_isr_motivo.'
      USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'DELETE' THEN
    INSERT INTO nomina_tarifa_isr_historial (anio, periodicidad, renglon, accion, antes, despues, motivo, version_id, usuario_id)
    VALUES (OLD.anio, OLD.periodicidad, OLD.renglon, TG_OP, to_jsonb(OLD), NULL, v_motivo, v_version::uuid, v_usuario::uuid);
    RETURN OLD;
  ELSIF TG_OP = 'UPDATE' THEN
    INSERT INTO nomina_tarifa_isr_historial (anio, periodicidad, renglon, accion, antes, despues, motivo, version_id, usuario_id)
    VALUES (NEW.anio, NEW.periodicidad, NEW.renglon, TG_OP, to_jsonb(OLD), to_jsonb(NEW), v_motivo, v_version::uuid, v_usuario::uuid);
    RETURN NEW;
  ELSE
    INSERT INTO nomina_tarifa_isr_historial (anio, periodicidad, renglon, accion, antes, despues, motivo, version_id, usuario_id)
    VALUES (NEW.anio, NEW.periodicidad, NEW.renglon, TG_OP, NULL, to_jsonb(NEW), v_motivo, v_version::uuid, v_usuario::uuid);
    RETURN NEW;
  END IF;
END
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_nomina_tarifa_isr_guardia ON nomina_tarifa_isr;
CREATE TRIGGER trg_nomina_tarifa_isr_guardia
  BEFORE INSERT OR UPDATE OR DELETE ON nomina_tarifa_isr
  FOR EACH ROW EXECUTE FUNCTION nomina_tarifa_isr_guardia();

-- ── Versión de 2026 (la última actualización) ────────────────────────────────
INSERT INTO nomina_tarifa_isr_version (anio, version, origen, anio_base, fecha_publicacion, fundamento,
       inpc_base_anio, inpc_base_mes, inpc_base, inpc_ref_anio, inpc_ref_mes, inpc_ref, inflacion_acumulada, factor,
       nota, autorizado_nombre)
SELECT 2026, 1, 'PUBLICACION_OFICIAL', 2026, DATE '2025-12-28',
       'Anexo 8 de la RMF 2026, DOF 28/12/2025, apartado B (tarifas del art. 96 LISR). Actualización por el art. 152, último párrafo: la inflación acumulada desde noviembre de 2022 excedió el 10 % en febrero de 2025.',
       2022, 11, 125.997, 2025, 11, 142.645, 13.2130, 1.1321,
       'Tarifa mensual y anual = 2023 × 1.1321 al centavo (64 cifras cotejadas el 29/12/2026).',
       'Migración 2027-01-01f (registro histórico)'
 WHERE EXISTS (SELECT 1 FROM nomina_tarifa_isr WHERE anio = 2026)
   AND NOT EXISTS (SELECT 1 FROM nomina_tarifa_isr_version WHERE anio = 2026);

-- ── 2027: se conservan las de 2026 ───────────────────────────────────────────
DO $$
DECLARE
  v_difer   INT;
  v_excede  INT;
  u_anio    INT;
  u_mes     INT;
  u_valor   NUMERIC;
  v_infl    NUMERIC;
  v_meses   TEXT[] := ARRAY['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
  v_hasta   TEXT;
  v_id      UUID;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM nomina_ejercicios WHERE anio = 2027)
     OR NOT EXISTS (SELECT 1 FROM nomina_tarifa_isr WHERE anio = 2026) THEN
    RAISE NOTICE 'Sin ejercicio 2027 o sin tarifa 2026: no hay nada que conservar.';
    RETURN;
  END IF;

  -- ¿Algún mes después de noviembre de 2025 y hasta diciembre de 2026 excede el 10 %?
  SELECT count(*) INTO v_excede FROM fiscal_inpc
   WHERE anio * 12 + mes > 2025 * 12 + 11 AND anio * 12 + mes <= 2026 * 12 + 12
     AND valor * 100 > 142.645 * 110;
  IF v_excede > 0 THEN
    RAISE EXCEPTION 'El INPC guardado excede el 10 %% sobre noviembre de 2025 en % mes(es): el art. 152 LISR mandaría actualizar las tarifas para 2027. No se conservan las de 2026; revisar contra el Anexo 8 de la RMF 2027.', v_excede;
  END IF;
  SELECT anio, mes, valor INTO u_anio, u_mes, u_valor FROM fiscal_inpc
   WHERE anio * 12 + mes > 2025 * 12 + 11 AND anio * 12 + mes <= 2026 * 12 + 12
   ORDER BY anio DESC, mes DESC LIMIT 1;
  v_infl := CASE WHEN u_valor IS NULL THEN NULL ELSE round((u_valor / 142.645 - 1) * 100, 4) END;
  v_hasta := CASE WHEN u_valor IS NULL THEN 'sin INPC posterior en la base'
                  ELSE 'hasta ' || v_meses[u_mes] || ' de ' || u_anio || ': ' || to_char(v_infl, 'FM990.0000') || ' %' END;

  INSERT INTO nomina_tarifa_isr_version (anio, version, origen, anio_base, fecha_publicacion, fundamento,
         inpc_base_anio, inpc_base_mes, inpc_base, inpc_ref_anio, inpc_ref_mes, inpc_ref, inflacion_acumulada,
         nota, autorizado_nombre)
  SELECT 2027, COALESCE((SELECT max(version) FROM nomina_tarifa_isr_version WHERE anio = 2027), 0) + 1,
         'SIN_ACTUALIZAR_ART152', 2026, NULL,
         'LISR art. 152, último párrafo, en relación con el art. 96: la inflación acumulada desde noviembre de 2025 (INPC 142.645, último mes usado en la actualización de 2026) no excede del 10 %; se conservan íntegras las tarifas 2026.',
         2025, 11, 142.645, u_anio, u_mes, u_valor, v_infl,
         'Sin factor de inflación ni incrementos. El Anexo 8 de la RMF 2027, cuando se publique, sólo se coteja.',
         'Migración 2027-01-01f (decisión del 29/12/2026: corrección del motor ISR, ejercicio 2027)'
  WHERE NOT EXISTS (SELECT 1 FROM nomina_tarifa_isr_version WHERE anio = 2027 AND origen = 'SIN_ACTUALIZAR_ART152')
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    SELECT id INTO v_id FROM nomina_tarifa_isr_version WHERE anio = 2027 AND origen = 'SIN_ACTUALIZAR_ART152' ORDER BY version DESC LIMIT 1;
  END IF;

  PERFORM set_config('nexo.tarifa_isr_motivo', 'SIN_ACTUALIZAR_ART152: migración 2027-01-01f (LISR art. 152, último párrafo)', true);
  PERFORM set_config('nexo.tarifa_isr_version', v_id::text, true);

  -- Si falta algún renglón de 2027, se copia del de 2026 (mismo año fiscal identificado).
  INSERT INTO nomina_tarifa_isr (anio, periodicidad, renglon, limite_inferior, limite_superior, cuota_fija, porcentaje, presunta, fuente)
  SELECT 2027, t.periodicidad, t.renglon, t.limite_inferior, t.limite_superior, t.cuota_fija, t.porcentaje, false, NULL
    FROM nomina_tarifa_isr t
   WHERE t.anio = 2026
     AND NOT EXISTS (SELECT 1 FROM nomina_tarifa_isr x
                      WHERE x.anio = 2027 AND x.periodicidad = t.periodicidad AND x.renglon = t.renglon);

  -- Idénticos al centavo, en las dos direcciones.
  SELECT count(*) INTO v_difer FROM (
    (SELECT periodicidad, renglon, limite_inferior, limite_superior, cuota_fija, porcentaje FROM nomina_tarifa_isr WHERE anio = 2026
     EXCEPT
     SELECT periodicidad, renglon, limite_inferior, limite_superior, cuota_fija, porcentaje FROM nomina_tarifa_isr WHERE anio = 2027)
    UNION ALL
    (SELECT periodicidad, renglon, limite_inferior, limite_superior, cuota_fija, porcentaje FROM nomina_tarifa_isr WHERE anio = 2027
     EXCEPT
     SELECT periodicidad, renglon, limite_inferior, limite_superior, cuota_fija, porcentaje FROM nomina_tarifa_isr WHERE anio = 2026)
  ) d;
  IF v_difer > 0 THEN
    RAISE EXCEPTION 'La tarifa 2027 guardada difiere de la 2026 en % renglón(es): no se marca como conservada a ciegas. Revisar qué la cambió (y qué nóminas se calcularon con ella).', v_difer;
  END IF;

  UPDATE nomina_tarifa_isr
     SET presunta = false,
         fuente = 'Se conservan las tarifas 2026 (Anexo 8 de la RMF 2026, DOF 28/12/2025). LISR art. 152, último párrafo, '
               || 'y art. 96: la inflación acumulada desde noviembre de 2025 (INPC 142.645) no excede del 10 % ('
               || v_hasta || '). Registrado el 29/12/2026.'
   WHERE anio = 2027;

  UPDATE fiscal_indicador_evidencia
     SET estado = 'CAPTURADO',
         fuente_nombre = 'LISR art. 152 último párrafo: se conservan las tarifas 2026 (Anexo 8 RMF 2026, DOF 28/12/2025)',
         nota = 'Inflación acumulada desde nov-2025 ' || v_hasta || '; no excede del 10 %. Se firma al confirmar el ejercicio.',
         updated_at = NOW()
   WHERE anio = 2027 AND indicador = 'ISR' AND estado <> 'VALIDADO';
END
$$;
