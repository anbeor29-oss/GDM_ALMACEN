-- ═══════════════════════════════════════════════════════════════════════════
-- EJERCICIO 2027: tarifa del ISR = 2026 por el art. 152 LISR; salarios mínimos oficiales
--
-- REEMPLAZA a `2026-12-15_tarifas_2027_presuntas.sql` (eliminada el 29/12/2026 a
-- petición del usuario). Aquélla sembraba la tarifa 2027 marcada «presunta»; ya no
-- es presunta: el art. 152, último párrafo, de la LISR sólo manda actualizar las
-- tarifas cuando la inflación acumulada desde el último mes usado en la última
-- actualización (noviembre de 2025) excede del 10 %, y no ocurrió. La comprobación
-- con el INPC, la versión y el historial los hace `2027-01-01f_isr_2027_art152.sql`.
--
-- Va con NOMBRE NUEVO, así que en una base donde la anterior ya corrió, ésta corre
-- otra vez: por eso todo es idempotente y no toca renglones que ya están bien (un
-- UPDATE sin cambios dispararía el candado de la tarifa y llenaría el historial).
--
-- Lo que hace:
--  1. Columnas `presunta` y `fuente` en tarifa y subsidio (las usa el subsidio de
--     febrero de 2027 y cualquier tabla futura sembrada antes de su publicación).
--  2. Fuente de 2026 donde falte.
--  3. Tarifa 2027 = 2026, NO presunta, si todavía no existe.
--  4. Fuente del ejercicio 2027 sin la leyenda de tarifa presunta.
--
-- El subsidio de 2027 NO se siembra aquí: lo pone el decreto (2027-01-01c).
--
-- REVERSION (sólo si hiciera falta volver atrás):
--   DELETE FROM schema_migrations WHERE filename = '2026-12-15_ejercicio_2027_art152.sql';
--   (las columnas y las tarifas se quedan: otras migraciones dependen de ellas)
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE nomina_tarifa_isr
  ADD COLUMN IF NOT EXISTS presunta BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS fuente   TEXT;
ALTER TABLE nomina_subsidio
  ADD COLUMN IF NOT EXISTS presunta BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS fuente   TEXT;

COMMENT ON COLUMN nomina_tarifa_isr.presunta IS
  'true = sembrada antes de su publicación, SIN cotejar contra el DOF. El sistema avisa '
  'mientras siga en true. Ninguna tarifa vigente lo está.';

DO $$
BEGIN
  -- Si el candado de la tarifa ya existe (base donde corrió 2027-01-01f), el motivo
  -- va registrado; si no existe todavía, la variable no estorba.
  PERFORM set_config('nexo.tarifa_isr_motivo',
    'SIN_ACTUALIZAR_ART152: migración 2026-12-15_ejercicio_2027_art152 (reemplaza la de tarifas presuntas)', true);

  UPDATE nomina_tarifa_isr
     SET presunta = false,
         fuente = COALESCE(fuente, 'Anexo 8 de la RMF 2026, DOF 28/12/2025, apartado B.')
   WHERE anio = 2026 AND (presunta OR fuente IS NULL);

  UPDATE nomina_subsidio
     SET presunta = false,
         fuente = COALESCE(fuente, 'DECRETO del subsidio para el empleo, DOF 31/12/2025.')
   WHERE anio = 2026 AND (presunta OR fuente IS NULL);

  IF EXISTS (SELECT 1 FROM nomina_ejercicios WHERE anio = 2027) THEN
    INSERT INTO nomina_tarifa_isr
      (anio, periodicidad, renglon, limite_inferior, limite_superior, cuota_fija, porcentaje, presunta, fuente)
    SELECT 2027, t.periodicidad, t.renglon, t.limite_inferior, t.limite_superior, t.cuota_fija, t.porcentaje, false,
           'Se conservan las tarifas 2026 (Anexo 8 de la RMF 2026, DOF 28/12/2025). LISR art. 152, último párrafo, '
           'y art. 96: sólo se actualizan si la inflación acumulada desde noviembre de 2025 excede del 10 %.'
      FROM nomina_tarifa_isr t
     WHERE t.anio = 2026
       AND NOT EXISTS (SELECT 1 FROM nomina_tarifa_isr x
                        WHERE x.anio = 2027 AND x.periodicidad = t.periodicidad AND x.renglon = t.renglon);

    -- Quita la leyenda vieja de «tarifa presunta» del ejercicio (si la tenía) y deja la buena.
    UPDATE nomina_ejercicios
       SET fuente = 'Salarios mínimos 2027: cotejados el 15/12/2026 contra el documento de la CONASAMI '
                 || '(general $348.12 = MIR $11.83 + fijación 6.5 %, +10.5 %; Zona Libre de la Frontera Norte $462.91, +5.0 %). '
                 || 'Tarifa del Art. 96: se conservan las de 2026 por el art. 152 LISR (inflación desde nov-2025 menor al 10 %). '
                 || 'Subsidio al empleo 2027: DECRETO DOF 28/12/2026 — 17.13 % de la UMA mensual, tope $12,699.39; '
                 || 'enero 17.82 % de la UMA 2026. '
                 || 'UMA: la de 2027 la publica el INEGI en enero y rige desde el 01/02; en enero rige la de 2026. '
                 || 'La UMI sigue en el valor congelado desde 2024.',
           updated_at = NOW()
     WHERE anio = 2027
       AND (fuente IS NULL OR fuente ILIKE '%PRESUNTA%' OR fuente ILIKE '%PROBABILIDAD%');
  END IF;
END
$$;
