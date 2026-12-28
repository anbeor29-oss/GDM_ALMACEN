-- ═══════════════════════════════════════════════════════════════════════════
-- CUOTAS IMSS 2023–2030: la escala de Cesantía y Vejez del patrón, año por año
--
-- FUENTE de la escala:
--   Decreto que reforma la Ley del Seguro Social, DOF 16/12/2020 (SIDOF nota
--   5607729), transitorio SEGUNDO: la cuota patronal del art. 168 fr. II inciso a)
--   «será aplicable de manera gradual, a partir del 1 de enero de 2023» según su
--   tabla. En el DOF esa tabla es una imagen; los valores se tomaron de la
--   reproducción que pasó el usuario el 28/12/2026
--   (conocimiento.blob.core.windows.net/…/CP_CalculoIMSS/marco_legal_print.html)
--   y se cotejaron así:
--     · la columna 2030 es idéntica, renglón por renglón, a la tabla DEFINITIVA
--       del art. 168 fr. II a), que el DOF sí trae en texto;
--     · la columna 2026 es idéntica a la que NEXO ya tenía validada.
--
-- LAS DEMÁS TASAS (enfermedad y maternidad, invalidez y vida, guarderías,
-- retiro, cesantía y vejez del trabajador, INFONAVIT) se copian del renglón 2026
-- ya validado: el decreto de 2020 sólo reformó el 168 entre los artículos que
-- fijan cuotas (su Artículo Primero no toca los arts. 25, 106, 107, 147 ni 211).
--
-- Los años nuevos entran como NO confirmados y su evidencia como CAPTURADO:
-- validarlos es de una persona, en Contabilidad → Indicadores.
-- También se corrige la fuente de 2026, que citaba un transitorio «Décimo
-- Noveno» que no es: la escala gradual es el transitorio Segundo.
--
-- REVERSIÓN:
--   DELETE FROM nomina_cuotas_imss WHERE anio IN (2023,2024,2025,2027,2028,2029,2030)
--     AND confirmado = false;          -- arrastra su escala (ON DELETE CASCADE)
--   DELETE FROM fiscal_indicador_evidencia WHERE indicador = 'CUOTAS_IMSS'
--     AND anio IN (2023,2024,2025,2028,2029,2030);
--   UPDATE fiscal_indicador_evidencia SET estado = 'PENDIENTE_PUBLICACION'
--    WHERE indicador = 'CUOTAS_IMSS' AND anio = 2027 AND validado_at IS NULL;
--   DELETE FROM schema_migrations WHERE filename = '2026-12-31b_cuotas_imss_2023_2030.sql';
-- ═══════════════════════════════════════════════════════════════════════════

DO $$
DECLARE
  fuente_anio TEXT := 'Ley del Seguro Social: Art. 106 Fr. I y II, 107, 25, 147, 211 y 168 Fr. I y II. '
    || 'INFONAVIT: Art. 29 Fr. II de su Ley. Escala de Cesantía y Vejez del patrón: transitorio '
    || 'Segundo del Decreto que reforma la LSS (DOF 16/12/2020), aplicación gradual de 2023 a 2030; '
    || 'desde 2030 rige la tabla definitiva del art. 168 Fr. II a). Las demás tasas, iguales a 2026: '
    || 'el decreto sólo reformó el art. 168.';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM nomina_cuotas_imss WHERE anio = 2026) THEN
    RAISE EXCEPTION 'Falta el renglón 2026 de nomina_cuotas_imss: de él salen las tasas fijas.';
  END IF;

  INSERT INTO nomina_cuotas_imss (
      anio, em_cuota_fija_pct, em_excedente_patron_pct, em_excedente_obrero_pct,
      em_dinero_patron_pct, em_dinero_obrero_pct, em_pensionados_patron_pct,
      em_pensionados_obrero_pct, iv_patron_pct, iv_obrero_pct, guarderias_pct,
      retiro_pct, cv_obrero_pct, infonavit_pct, fuente, confirmado)
  SELECT a.anio, c.em_cuota_fija_pct, c.em_excedente_patron_pct, c.em_excedente_obrero_pct,
         c.em_dinero_patron_pct, c.em_dinero_obrero_pct, c.em_pensionados_patron_pct,
         c.em_pensionados_obrero_pct, c.iv_patron_pct, c.iv_obrero_pct, c.guarderias_pct,
         c.retiro_pct, c.cv_obrero_pct, c.infonavit_pct, fuente_anio, false
    FROM nomina_cuotas_imss c
   CROSS JOIN (VALUES (2023), (2024), (2025), (2027), (2028), (2029), (2030)) AS a(anio)
   WHERE c.anio = 2026
  ON CONFLICT (anio) DO NOTHING;

  UPDATE nomina_cuotas_imss SET fuente = fuente_anio, updated_at = NOW()
   WHERE anio = 2026 AND fuente LIKE '%Décimo Noveno%';
END $$;

-- La escala: (año, renglón, desde UMA, hasta UMA, ¿es el renglón del salario
-- mínimo?, % patronal). El renglón 1 es «1.00 SM»: se compara contra el salario
-- mínimo, no contra la UMA.
INSERT INTO nomina_cuotas_cv_patron (anio, renglon, desde_uma, hasta_uma, es_minimo, patron_pct)
SELECT v.anio, v.renglon, v.desde, v.hasta, v.minimo, v.pct
  FROM (VALUES
    (2023,1,0.00,NULL::numeric,true,3.150), (2023,2,1.01,1.50,false,3.281), (2023,3,1.51,2.00,false,3.575),
    (2023,4,2.01,2.50,false,3.751), (2023,5,2.51,3.00,false,3.869), (2023,6,3.01,3.50,false,3.953),
    (2023,7,3.51,4.00,false,4.016), (2023,8,4.01,NULL,false,4.241),

    (2024,1,0.00,NULL,true,3.150), (2024,2,1.01,1.50,false,3.413), (2024,3,1.51,2.00,false,4.000),
    (2024,4,2.01,2.50,false,4.353), (2024,5,2.51,3.00,false,4.588), (2024,6,3.01,3.50,false,4.756),
    (2024,7,3.51,4.00,false,4.882), (2024,8,4.01,NULL,false,5.331),

    (2025,1,0.00,NULL,true,3.150), (2025,2,1.01,1.50,false,3.544), (2025,3,1.51,2.00,false,4.426),
    (2025,4,2.01,2.50,false,4.954), (2025,5,2.51,3.00,false,5.307), (2025,6,3.01,3.50,false,5.559),
    (2025,7,3.51,4.00,false,5.747), (2025,8,4.01,NULL,false,6.422),

    (2026,1,0.00,NULL,true,3.150), (2026,2,1.01,1.50,false,3.676), (2026,3,1.51,2.00,false,4.851),
    (2026,4,2.01,2.50,false,5.556), (2026,5,2.51,3.00,false,6.026), (2026,6,3.01,3.50,false,6.361),
    (2026,7,3.51,4.00,false,6.613), (2026,8,4.01,NULL,false,7.513),

    (2027,1,0.00,NULL,true,3.150), (2027,2,1.01,1.50,false,3.807), (2027,3,1.51,2.00,false,5.276),
    (2027,4,2.01,2.50,false,6.157), (2027,5,2.51,3.00,false,6.745), (2027,6,3.01,3.50,false,7.164),
    (2027,7,3.51,4.00,false,7.479), (2027,8,4.01,NULL,false,8.603),

    (2028,1,0.00,NULL,true,3.150), (2028,2,1.01,1.50,false,3.939), (2028,3,1.51,2.00,false,5.701),
    (2028,4,2.01,2.50,false,6.759), (2028,5,2.51,3.00,false,7.464), (2028,6,3.01,3.50,false,7.967),
    (2028,7,3.51,4.00,false,8.345), (2028,8,4.01,NULL,false,9.694),

    (2029,1,0.00,NULL,true,3.150), (2029,2,1.01,1.50,false,4.070), (2029,3,1.51,2.00,false,6.126),
    (2029,4,2.01,2.50,false,7.360), (2029,5,2.51,3.00,false,8.183), (2029,6,3.01,3.50,false,8.770),
    (2029,7,3.51,4.00,false,9.211), (2029,8,4.01,NULL,false,10.784),

    (2030,1,0.00,NULL,true,3.150), (2030,2,1.01,1.50,false,4.202), (2030,3,1.51,2.00,false,6.552),
    (2030,4,2.01,2.50,false,7.962), (2030,5,2.51,3.00,false,8.902), (2030,6,3.01,3.50,false,9.573),
    (2030,7,3.51,4.00,false,10.077), (2030,8,4.01,NULL,false,11.875)
  ) AS v(anio, renglon, desde, hasta, minimo, pct)
 WHERE EXISTS (SELECT 1 FROM nomina_cuotas_imss c WHERE c.anio = v.anio)
ON CONFLICT (anio, renglon) DO UPDATE
   SET desde_uma = EXCLUDED.desde_uma, hasta_uma = EXCLUDED.hasta_uma,
       es_minimo = EXCLUDED.es_minimo, patron_pct = EXCLUDED.patron_pct
 WHERE (nomina_cuotas_cv_patron.desde_uma, nomina_cuotas_cv_patron.hasta_uma,
        nomina_cuotas_cv_patron.es_minimo, nomina_cuotas_cv_patron.patron_pct)
       IS DISTINCT FROM
       (EXCLUDED.desde_uma, EXCLUDED.hasta_uma, EXCLUDED.es_minimo, EXCLUDED.patron_pct);

-- Evidencia por año: de dónde sale. CAPTURADO, nunca VALIDADO desde aquí.
INSERT INTO fiscal_indicador_evidencia
  (anio, indicador, estado, vigente_desde, vigente_hasta, fuente_nombre, fuente_url,
   dof_codigo, fecha_publicacion, nota)
SELECT a.anio, 'CUOTAS_IMSS', 'CAPTURADO', make_date(a.anio, 1, 1), make_date(a.anio, 12, 31),
       'Decreto que reforma la Ley del Seguro Social, transitorio Segundo (DOF 16/12/2020)',
       'https://www.dof.gob.mx/nota_detalle.php?codigo=5607729&fecha=16/12/2020',
       5607729, DATE '2020-12-16',
       'Escala de Cesantía y Vejez del patrón del año. Cotejada: columna 2030 = tabla del art. 168 '
       || 'Fr. II a) del DOF; columna 2026 = la ya validada. Falta que una persona la valide.'
  FROM (VALUES (2023), (2024), (2025), (2027), (2028), (2029), (2030)) AS a(anio)
ON CONFLICT (anio, indicador) DO UPDATE
   SET estado = 'CAPTURADO', vigente_desde = EXCLUDED.vigente_desde,
       vigente_hasta = EXCLUDED.vigente_hasta, fuente_nombre = EXCLUDED.fuente_nombre,
       fuente_url = EXCLUDED.fuente_url, dof_codigo = EXCLUDED.dof_codigo,
       fecha_publicacion = EXCLUDED.fecha_publicacion, nota = EXCLUDED.nota, updated_at = NOW()
 WHERE fiscal_indicador_evidencia.estado = 'PENDIENTE_PUBLICACION';
