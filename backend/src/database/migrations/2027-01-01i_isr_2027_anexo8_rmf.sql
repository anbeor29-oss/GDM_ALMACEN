-- ═══════════════════════════════════════════════════════════════════════════
-- TARIFAS DEL ISR 2027: COTEJO CONTRA EL ANEXO 8 DE LA RMF 2027 (DOF 29/12/2026)
--
-- El Anexo 8 de la Resolución Miscelánea Fiscal para 2027 (DOF 29/12/2026, nota
-- 5809324, firmado el 17/12/2026) publica las tarifas del art. 96 (diaria, 7, 10 y
-- 15 días, mensual), las doce acumuladas del art. 106 y la anual del art. 152 para
-- 2026 y 2027. Cotejo del 29/12/2026: las 19 tablas que NEXO usa son IDÉNTICAS a
-- las de 2026, renglón por renglón y al centavo. Confirma lo que ya se había
-- decidido por el art. 152 (migración 2027-01-01f).
--
-- QUÉ HACE (no cambia ninguna cifra):
--  1. Compara la tarifa 2027 guardada (semanal, quincenal y mensual) contra los 33
--     renglones del Anexo 8 escritos abajo, en las dos direcciones. Si UNO difiere,
--     se detiene: no se marca como publicada una tarifa que no coincide.
--  2. Registra la versión de 2027 con origen PUBLICACION_OFICIAL.
--  3. Pone esa fuente en los renglones de 2027 (con motivo, por el candado
--     trg_nomina_tarifa_isr_guardia) y en la evidencia de Indicadores. La evidencia
--     sigue CAPTURADO: la firma del ejercicio sigue siendo del usuario.
--
-- REVERSION:
--   SELECT set_config('nexo.tarifa_isr_motivo', 'Reversión de 2027-01-01i', false);
--   UPDATE nomina_tarifa_isr SET fuente = 'Se conservan las tarifas 2026 (Anexo 8 de la RMF 2026, DOF 28/12/2025). LISR art. 152, último párrafo.' WHERE anio = 2027;
--   DELETE FROM nomina_tarifa_isr_version WHERE anio = 2027 AND origen = 'PUBLICACION_OFICIAL' AND fecha_publicacion = DATE '2026-12-29';
--   UPDATE fiscal_indicador_evidencia SET fuente_nombre = 'LISR art. 152 último párrafo: se conservan las tarifas 2026 (Anexo 8 RMF 2026, DOF 28/12/2025)',
--          dof_codigo = NULL, fecha_publicacion = NULL, fuente_url = NULL WHERE anio = 2027 AND indicador = 'ISR';
--   DELETE FROM schema_migrations WHERE filename = '2027-01-01i_isr_2027_anexo8_rmf.sql';
-- ═══════════════════════════════════════════════════════════════════════════

DO $$
DECLARE
  v_difer INT;
  v_id    UUID;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM nomina_tarifa_isr WHERE anio = 2027) THEN
    RAISE NOTICE 'Sin tarifa 2027 guardada: nada que cotejar.';
    RETURN;
  END IF;

  CREATE TEMP TABLE _anexo8_2027 (periodicidad VARCHAR(12), renglon INT, limite_inferior NUMERIC(14,2),
                                  limite_superior NUMERIC(14,2), cuota_fija NUMERIC(14,2), porcentaje NUMERIC(8,4)) ON COMMIT DROP;
  INSERT INTO _anexo8_2027 VALUES
    ('SEMANAL', 1, 0.01, 194.46, 0.00, 1.92),
    ('SEMANAL', 2, 194.47, 1650.67, 3.71, 6.40),
    ('SEMANAL', 3, 1650.68, 2900.87, 96.95, 10.88),
    ('SEMANAL', 4, 2900.88, 3372.11, 232.96, 16.00),
    ('SEMANAL', 5, 3372.12, 4037.32, 308.35, 17.92),
    ('SEMANAL', 6, 4037.33, 8142.75, 427.56, 21.36),
    ('SEMANAL', 7, 8142.76, 12834.08, 1304.45, 23.52),
    ('SEMANAL', 8, 12834.09, 24502.45, 2407.86, 30.00),
    ('SEMANAL', 9, 24502.46, 32669.91, 5908.35, 32.00),
    ('SEMANAL', 10, 32669.92, 98009.66, 8521.94, 34.00),
    ('SEMANAL', 11, 98009.67, NULL::numeric, 30737.49, 35.00),
    ('QUINCENAL', 1, 0.01, 416.70, 0.00, 1.92),
    ('QUINCENAL', 2, 416.71, 3537.15, 7.95, 6.40),
    ('QUINCENAL', 3, 3537.16, 6216.15, 207.75, 10.88),
    ('QUINCENAL', 4, 6216.16, 7225.95, 499.20, 16.00),
    ('QUINCENAL', 5, 7225.96, 8651.40, 660.75, 17.92),
    ('QUINCENAL', 6, 8651.41, 17448.75, 916.20, 21.36),
    ('QUINCENAL', 7, 17448.76, 27501.60, 2795.25, 23.52),
    ('QUINCENAL', 8, 27501.61, 52505.25, 5159.70, 30.00),
    ('QUINCENAL', 9, 52505.26, 70006.95, 12660.75, 32.00),
    ('QUINCENAL', 10, 70006.96, 210020.70, 18261.30, 34.00),
    ('QUINCENAL', 11, 210020.71, NULL::numeric, 65866.05, 35.00),
    ('MENSUAL', 1, 0.01, 844.59, 0.00, 1.92),
    ('MENSUAL', 2, 844.60, 7168.51, 16.22, 6.40),
    ('MENSUAL', 3, 7168.52, 12598.02, 420.95, 10.88),
    ('MENSUAL', 4, 12598.03, 14644.64, 1011.68, 16.00),
    ('MENSUAL', 5, 14644.65, 17533.64, 1339.14, 17.92),
    ('MENSUAL', 6, 17533.65, 35362.83, 1856.84, 21.36),
    ('MENSUAL', 7, 35362.84, 55736.68, 5665.16, 23.52),
    ('MENSUAL', 8, 55736.69, 106410.50, 10457.09, 30.00),
    ('MENSUAL', 9, 106410.51, 141880.66, 25659.23, 32.00),
    ('MENSUAL', 10, 141880.67, 425641.99, 37009.69, 34.00),
    ('MENSUAL', 11, 425642.00, NULL::numeric, 133488.54, 35.00)
;

  SELECT count(*) INTO v_difer FROM (
    (SELECT periodicidad, renglon, limite_inferior, limite_superior, cuota_fija, porcentaje FROM _anexo8_2027
     EXCEPT
     SELECT periodicidad, renglon, limite_inferior, limite_superior, cuota_fija, porcentaje FROM nomina_tarifa_isr WHERE anio = 2027)
    UNION ALL
    (SELECT periodicidad, renglon, limite_inferior, limite_superior, cuota_fija, porcentaje FROM nomina_tarifa_isr WHERE anio = 2027
     EXCEPT
     SELECT periodicidad, renglon, limite_inferior, limite_superior, cuota_fija, porcentaje FROM _anexo8_2027)
  ) d;
  IF v_difer > 0 THEN
    RAISE EXCEPTION 'La tarifa 2027 guardada difiere del Anexo 8 de la RMF 2027 en % renglón(es): revisar antes de marcarla como publicada (y las nóminas calculadas con ella).', v_difer;
  END IF;

  SELECT id INTO v_id FROM nomina_tarifa_isr_version
   WHERE anio = 2027 AND origen = 'PUBLICACION_OFICIAL' AND fecha_publicacion = DATE '2026-12-29';
  IF v_id IS NULL THEN
    INSERT INTO nomina_tarifa_isr_version (anio, version, origen, anio_base, fecha_publicacion, fundamento, nota, autorizado_nombre)
    VALUES (2027, COALESCE((SELECT max(version) FROM nomina_tarifa_isr_version WHERE anio = 2027), 0) + 1,
            'PUBLICACION_OFICIAL', 2026, DATE '2026-12-29',
            'Anexo 8 de la RMF 2027, DOF 29/12/2026: apartado B (tarifas del art. 96 LISR para 2027) y apartado C, fr. II (tarifa anual del art. 152 para 2027). Son las mismas cifras de 2026, como lo anticipaba el art. 152, último párrafo.',
            'Cotejo del 29/12/2026: 19 tablas (diaria, 7, 10 y 15 días, mensual, las 12 acumuladas y la anual 2026 y 2027), 0 diferencias. Sin cambio de cifras.',
            'Migración 2027-01-01i (cotejo contra la publicación oficial)')
    RETURNING id INTO v_id;
  END IF;

  PERFORM set_config('nexo.tarifa_isr_motivo', 'PUBLICACION_OFICIAL: Anexo 8 RMF 2027 (DOF 29/12/2026); cotejo sin cambio de cifras (migración 2027-01-01i)', true);
  PERFORM set_config('nexo.tarifa_isr_version', v_id::text, true);
  UPDATE nomina_tarifa_isr
     SET fuente = 'Anexo 8 de la RMF 2027, DOF 29/12/2026, apartado B: mismas cifras que 2026 (LISR art. 152, último párrafo). Cotejado el 29/12/2026.'
   WHERE anio = 2027
     AND fuente IS DISTINCT FROM 'Anexo 8 de la RMF 2027, DOF 29/12/2026, apartado B: mismas cifras que 2026 (LISR art. 152, último párrafo). Cotejado el 29/12/2026.';

  UPDATE fiscal_indicador_evidencia
     SET fuente_nombre = 'Anexo 8 de la RMF 2027 (DOF 29/12/2026): mismas tarifas que 2026',
         fuente_url = 'https://dof.gob.mx/nota_detalle.php?codigo=5809324&fecha=29/12/2026',
         dof_codigo = '5809324',
         fecha_publicacion = DATE '2026-12-29',
         nota = 'Cotejo del 29/12/2026: 19 tablas, 0 diferencias. Se firma al confirmar el ejercicio.',
         updated_at = NOW()
   WHERE anio = 2027 AND indicador = 'ISR' AND estado <> 'VALIDADO';
END
$$;
