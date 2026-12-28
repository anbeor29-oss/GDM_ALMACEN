/*
 * UMA 2016–2026: la serie completa, cotejada contra el DOF, a la mano.
 *
 * DÓNDE QUEDA
 *   · Los valores: `nomina_ejercicios` (uma_diaria, uma_mensual). Se ven en
 *     Nómina → Parámetros y en Contabilidad → Indicadores. La anual no se guarda:
 *     es la mensual × 12 (así la calcula el INEGI).
 *   · La fuente de cada año: `fiscal_indicador_evidencia`, indicador 'UMA', con el
 *     código de la nota del DOF, su fecha y la vigencia.
 *
 * FUENTE (consultada el 28/12/2026)
 *   Tabla «Valor de la UMA» del INEGI (https://www.inegi.org.mx/temas/uma/) y,
 *   año por año, la nota del INEGI en el DOF (texto leído en SIDOF). Las dos dicen
 *   lo mismo:
 *
 *   Año   Diaria   Mensual    Anual       DOF (código)            Vigente desde
 *   2016   73.04   2,220.42   26,645.04   27/01/2016 (5423663)*   28/01/2016
 *   2017   75.49   2,294.90   27,538.80   10/01/2017 (5468844)    01/02/2017
 *   2018   80.60   2,450.24   29,402.88   10/01/2018 (5510380)    01/02/2018
 *   2019   84.49   2,568.50   30,822.00   10/01/2019 (5547867)    01/02/2019
 *   2020   86.88   2,641.15   31,693.80   10/01/2020 (5583733)    01/02/2020
 *   2021   89.62   2,724.45   32,693.40   08/01/2021 (5609633)    01/02/2021
 *   2022   96.22   2,925.09   35,101.08   10/01/2022 (5640427)    01/02/2022
 *   2023  103.74   3,153.70   37,844.40   10/01/2023 (5676670)    01/02/2023
 *   2024  108.57   3,300.53   39,606.36   10/01/2024 (5714085)    01/02/2024
 *   2025  113.14   3,439.46   41,273.52   10/01/2025 (5746930)    01/02/2025
 *   2026  117.31   3,566.22   42,794.64   09/01/2026 (5778072)    01/02/2026
 *
 *   * 2016 no tiene nota del INEGI: es el valor inicial del decreto de
 *     desindexación (DOF 27/01/2016, transitorios Primero y Segundo): igual al
 *     salario mínimo general vigente, $73.04, desde el día siguiente.
 *
 * 2016, 2017 Y 2018 NO EXISTÍAN en la tabla, que pide también el salario mínimo.
 * Va el de las resoluciones de la CONASAMI (una sola área geográfica, así que el de
 * frontera es el mismo):
 *   2016  $73.04  DOF 18/12/2015 (5420678); confirmado en la de 2017 (5466000).
 *   2017  $80.04  DOF 19/12/2016 (5466000), del 1 de enero al 30 de noviembre;
 *         desde el 1/12/2017, $88.36 (DOF 24/11/2017, 5505642).
 *   2018  $88.36  DOF 21/12/2017 (5508586).
 *   La UMI de esos años queda vacía: no se cotejó.
 *
 * Todo nace SIN CONFIRMAR (el renglón de 2026, ya confirmado, no se toca). De
 * 2019 a 2025 los salarios mínimos y la UMI siguen pendientes de cotejar: aquí sólo
 * se cotejó la UMA.
 *
 * REVERSIÓN
 *   DELETE FROM nomina_ejercicios WHERE anio IN (2016, 2017, 2018) AND confirmado = false;
 *   DELETE FROM fiscal_indicador_evidencia
 *    WHERE indicador = 'UMA' AND anio BETWEEN 2016 AND 2025 AND estado = 'CAPTURADO';
 *   (El texto añadido a `fuente` de 2019–2025 se puede dejar: sólo documenta.)
 */
DO $$
DECLARE
  r RECORD;
  cotejo CONSTANT TEXT := 'UMA cotejada el 28/12/2026 contra el INEGI y el DOF';
BEGIN
  CREATE TEMP TABLE _uma (
    anio int PRIMARY KEY, diaria numeric(10,2), mensual numeric(10,2),
    dof_codigo bigint, publicada date, desde date, hasta date
  );
  INSERT INTO _uma VALUES
    (2016,  73.04, 2220.42, 5423663, '2016-01-27', '2016-01-28', '2017-01-31'),
    (2017,  75.49, 2294.90, 5468844, '2017-01-10', '2017-02-01', '2018-01-31'),
    (2018,  80.60, 2450.24, 5510380, '2018-01-10', '2018-02-01', '2019-01-31'),
    (2019,  84.49, 2568.50, 5547867, '2019-01-10', '2019-02-01', '2020-01-31'),
    (2020,  86.88, 2641.15, 5583733, '2020-01-10', '2020-02-01', '2021-01-31'),
    (2021,  89.62, 2724.45, 5609633, '2021-01-08', '2021-02-01', '2022-01-31'),
    (2022,  96.22, 2925.09, 5640427, '2022-01-10', '2022-02-01', '2023-01-31'),
    (2023, 103.74, 3153.70, 5676670, '2023-01-10', '2023-02-01', '2024-01-31'),
    (2024, 108.57, 3300.53, 5714085, '2024-01-10', '2024-02-01', '2025-01-31'),
    (2025, 113.14, 3439.46, 5746930, '2025-01-10', '2025-02-01', '2026-01-31'),
    (2026, 117.31, 3566.22, 5778072, '2026-01-09', '2026-02-01', '2027-01-31');

  /* La mensual es la diaria × 30.4, redondeada: si no cuadra, hay un dedazo aquí. */
  IF EXISTS (SELECT 1 FROM _uma WHERE mensual <> ROUND(diaria * 30.4, 2)) THEN
    RAISE EXCEPTION 'UMA: una mensual no es la diaria × 30.4; revisar la tabla de la migración';
  END IF;

  /* 2016–2018: renglones nuevos. */
  INSERT INTO nomina_ejercicios (anio, uma_diaria, uma_mensual, umi_diaria, smg_general, smg_frontera, fuente, confirmado)
  VALUES
    (2016, 73.04, 2220.42, NULL, 73.04, 73.04,
     cotejo || ' (valor inicial, decreto DOF 27/01/2016, nota 5423663; rige desde el 28/01/2016). '
     || 'SM general $73.04, área única: CONASAMI, DOF 18/12/2015 (5420678). UMI sin capturar.', false),
    (2017, 75.49, 2294.90, NULL, 80.04, 80.04,
     cotejo || ' (DOF 10/01/2017, nota 5468844; rige desde el 01/02/2017). '
     || 'SM general $80.04 del 01/01 al 30/11/2017, área única: CONASAMI, DOF 19/12/2016 (5466000); '
     || 'desde el 01/12/2017 fue $88.36 (DOF 24/11/2017, 5505642). UMI sin capturar.', false),
    (2018, 80.60, 2450.24, NULL, 88.36, 88.36,
     cotejo || ' (DOF 10/01/2018, nota 5510380; rige desde el 01/02/2018). '
     || 'SM general $88.36, área única: CONASAMI, DOF 21/12/2017 (5508586). UMI sin capturar.', false)
  ON CONFLICT (anio) DO NOTHING;

  /* 2019–2025: corregir la UMA si difiere (hoy coincide) y dejar dicho que se cotejó.
   * Un año ya CONFIRMADO no se toca: si no coincide, que lo vea una persona. */
  FOR r IN SELECT u.*, e.uma_diaria AS d0, e.uma_mensual AS m0, e.confirmado
             FROM _uma u JOIN nomina_ejercicios e ON e.anio = u.anio LOOP
    IF r.confirmado THEN
      IF r.d0 <> r.diaria OR r.m0 <> r.mensual THEN
        RAISE WARNING 'La UMA % confirmada (% / %) no coincide con el DOF (% / %). No se cambió.',
          r.anio, r.d0, r.m0, r.diaria, r.mensual;
      END IF;
      CONTINUE;
    END IF;
    UPDATE nomina_ejercicios
       SET uma_diaria = r.diaria, uma_mensual = r.mensual,
           fuente = CASE WHEN COALESCE(fuente, '') LIKE '%' || cotejo || '%' THEN fuente
                         ELSE CONCAT_WS(' | ', NULLIF(fuente, ''),
                              cotejo || ' (DOF ' || TO_CHAR(r.publicada, 'DD/MM/YYYY') || ', nota ' || r.dof_codigo
                              || '; rige desde el ' || TO_CHAR(r.desde, 'DD/MM/YYYY') || ').') END,
           updated_at = NOW()
     WHERE anio = r.anio;
  END LOOP;

  /* La fuente de cada año. Lo ya VALIDADO conserva su estado; sólo se le llenan los huecos. */
  INSERT INTO fiscal_indicador_evidencia
    (anio, indicador, estado, vigente_desde, vigente_hasta, fuente_nombre, fuente_url, dof_codigo, fecha_publicacion, nota)
  SELECT u.anio, 'UMA', 'CAPTURADO', u.desde, u.hasta,
         CASE WHEN u.anio = 2016
              THEN 'DOF: decreto de desindexación del salario mínimo (valor inicial de la UMA)'
              ELSE 'DOF: INEGI, Unidad de medida y actualización' END,
         'https://www.dof.gob.mx/nota_detalle.php?codigo=' || u.dof_codigo || '&fecha=' || TO_CHAR(u.publicada, 'DD/MM/YYYY'),
         u.dof_codigo, u.publicada,
         'Diaria ' || u.diaria || ', mensual ' || u.mensual || ', anual ' || (u.mensual * 12)
         || '. Coincide con la tabla del INEGI (https://www.inegi.org.mx/temas/uma/), consultada el 28/12/2026.'
    FROM _uma u
  ON CONFLICT (anio, indicador) DO UPDATE SET
    vigente_desde     = COALESCE(fiscal_indicador_evidencia.vigente_desde, EXCLUDED.vigente_desde),
    vigente_hasta     = COALESCE(fiscal_indicador_evidencia.vigente_hasta, EXCLUDED.vigente_hasta),
    fuente_nombre     = COALESCE(fiscal_indicador_evidencia.fuente_nombre, EXCLUDED.fuente_nombre),
    fuente_url        = COALESCE(fiscal_indicador_evidencia.fuente_url, EXCLUDED.fuente_url),
    dof_codigo        = COALESCE(fiscal_indicador_evidencia.dof_codigo, EXCLUDED.dof_codigo),
    fecha_publicacion = COALESCE(fiscal_indicador_evidencia.fecha_publicacion, EXCLUDED.fecha_publicacion),
    nota              = COALESCE(fiscal_indicador_evidencia.nota, EXCLUDED.nota),
    updated_at        = NOW();

  DROP TABLE _uma;
END $$;
