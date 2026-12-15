/*
 * EJERCICIO 2027: salarios mínimos OFICIALES, tarifas del ISR PRESUNTAS.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * LO QUE ES OFICIAL
 *
 * Los salarios mínimos de 2027 están publicados y cotejados contra el
 * documento de la CONASAMI «SALARIOS MÍNIMOS vigentes a partir del 1º de enero
 * de 2027»:
 *
 *     Zona del Salario Mínimo General   $315.04 → $348.12   (+10.5%)
 *         Monto Independiente de Recuperación (MIR) $11.83, fijación 6.5%
 *     Zona Libre de la Frontera Norte   $440.87 → $462.91   (+5.0%)
 *         MIR $0.00, fijación 5.0%
 *
 * Ya estaban capturados desde el 08/12/2026 y COINCIDEN peso por peso con el
 * documento. Esta migración sólo deja constancia del cotejo.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * LO QUE ES PRESUNTO, Y POR QUÉ SE SIEMBRA IGUAL
 *
 * Las tarifas del Art. 96 LISR para 2027 se siembran **iguales a las de 2026**.
 * No porque estén publicadas: **porque todavía no lo están.**
 *
 * El Art. 152 último párrafo de la LISR manda actualizar las tarifas cuando la
 * inflación acumulada desde la última actualización pasa del 10%. Mientras no
 * se pase, se repiten tal cual — ya ocurrió en 2023, 2024 y 2025, que
 * comparten tabla. Por eso lo más probable es que 2027 repita 2026.
 *
 * **Pero probable no es publicado.** El Anexo 8 de la RMF 2027 sale a finales
 * de diciembre, y si trae otros números, retener con éstos sería retener de
 * más o de menos a toda la plantilla durante el año — y en silencio, porque
 * nadie vuelve a mirar una tabla que «ya estaba».
 *
 * De ahí la alternativa: o no sembrar nada —y entonces el 1 de enero no se
 * puede calcular ninguna nómina hasta que salga el DOF— o sembrar lo probable
 * **marcado como presunto, para que el sistema lo diga en voz alta hasta que
 * alguien lo coteje**. Se elige lo segundo, y por eso existen las columnas
 * `presunta` y `fuente`: una tabla presunta que no se puede distinguir de una
 * cotejada es peor que no tenerla.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * LO QUE NO SE SIEMBRA
 *
 *   · **La UMA de 2027.** La publica el INEGI en enero y entra en vigor el 1 de
 *     febrero. En ENERO de 2027 rige todavía la de 2026 ($117.31 / $3,566.22),
 *     que es justo lo que ya está guardado. No hay nada que adivinar.
 *   · **El subsidio al empleo de 2027.** Es un PORCENTAJE de la UMA mensual
 *     (15.02% en 2026) y el tope de ingresos lo fija el decreto. Sin decreto no
 *     se conoce el tope, y un subsidio con tope inventado se lo aplica a quien
 *     no le toca. Se siembra SÓLO el renglón de enero, que es derivable sin
 *     inventar nada: en enero rige la UMA de 2026, así que 15.02% × $3,566.22 =
 *     $535.65, el mismo importe que ya está vigente — y se marca presunto
 *     igual, porque el decreto puede mover el porcentaje.
 */

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. PODER DISTINGUIR LO COTEJADO DE LO PRESUNTO
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE nomina_tarifa_isr
  ADD COLUMN IF NOT EXISTS presunta BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS fuente   TEXT;

ALTER TABLE nomina_subsidio
  ADD COLUMN IF NOT EXISTS presunta BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS fuente   TEXT;

COMMENT ON COLUMN nomina_tarifa_isr.presunta IS
  'true = sembrada por probabilidad, SIN cotejar contra el DOF. El sistema avisa '
  'mientras siga en true. Se apaga al cotejar contra el Anexo 8 de la RMF.';

-- Lo que ya estaba cotejado se marca como tal, para que el default no lo
-- convierta en «sin fuente» y el aviso nuevo salte en años ya revisados.
UPDATE nomina_tarifa_isr SET presunta = false,
  fuente = COALESCE(fuente, 'Anexo 8 de la RMF 2026, DOF 28/12/2025, apartado B.')
 WHERE anio = 2026;

UPDATE nomina_subsidio SET presunta = false,
  fuente = COALESCE(fuente, 'DECRETO del subsidio para el empleo, DOF 31/12/2025.')
 WHERE anio = 2026;

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. LAS TARIFAS DE 2027 — COPIA EXACTA DE 2026, MARCADA COMO PRESUNTA
-- ═══════════════════════════════════════════════════════════════════════════

/* Se copian de la base en vez de teclearlas otra vez: dos listas de once
 * renglones escritas a mano acaban difiriendo en un centavo, y ese centavo no
 * lo encuentra nadie. Si 2026 cambia, esto no se desincroniza solo — pero al
 * ser presunta, está condenada a revisarse de todas formas. */
DELETE FROM nomina_tarifa_isr WHERE anio = 2027 AND presunta;

INSERT INTO nomina_tarifa_isr
  (anio, periodicidad, renglon, limite_inferior, limite_superior, cuota_fija, porcentaje,
   presunta, fuente)
SELECT 2027, periodicidad, renglon, limite_inferior, limite_superior, cuota_fija, porcentaje,
       true,
       'PRESUNTA: copia de la tarifa 2026 (Anexo 8 RMF 2026, DOF 28/12/2025). '
       'El Art. 152 LISR solo manda actualizar cuando la inflacion acumulada pasa del 10%, '
       'y 2023-2024-2025 ya compartieron tabla. PENDIENTE de cotejar contra el Anexo 8 de '
       'la RMF 2027 cuando se publique en el DOF.'
  FROM nomina_tarifa_isr
 WHERE anio = 2026
   AND NOT EXISTS (SELECT 1 FROM nomina_tarifa_isr x WHERE x.anio = 2027);

-- ═══════════════════════════════════════════════════════════════════════════
-- 3. EL SUBSIDIO DE ENERO DE 2027
-- ═══════════════════════════════════════════════════════════════════════════

/* Sólo enero, y sólo porque no hay nada que inventar: en enero rige la UMA de
 * 2026 —la nueva entra el 1 de febrero— así que el importe es el mismo que ya
 * está vigente. A partir de febrero hace falta el decreto Y la UMA nueva, y
 * ninguno de los dos existe todavía. */
DELETE FROM nomina_subsidio WHERE anio = 2027 AND presunta;

INSERT INTO nomina_subsidio
  (anio, periodicidad, renglon, limite_inferior, limite_superior, subsidio,
   vigente_desde, vigente_hasta, porcentaje_uma, presunta, fuente)
SELECT 2027, 'MENSUAL', 1, limite_inferior, limite_superior, subsidio,
       DATE '2027-01-01', DATE '2027-01-31', porcentaje_uma, true,
       'PRESUNTO: en enero de 2027 rige la UMA de 2026 (la nueva entra el 01/02), '
       'asi que el importe es el mismo que el vigente. PENDIENTE del decreto del '
       'subsidio para el empleo 2027, que puede mover el porcentaje y el tope.'
  FROM nomina_subsidio
 WHERE anio = 2026 AND periodicidad = 'MENSUAL' AND vigente_desde = DATE '2026-02-01'
   AND NOT EXISTS (SELECT 1 FROM nomina_subsidio x WHERE x.anio = 2027);

-- ═══════════════════════════════════════════════════════════════════════════
-- 4. DEJAR CONSTANCIA DEL COTEJO DE LOS SALARIOS MÍNIMOS
-- ═══════════════════════════════════════════════════════════════════════════

/* El ejercicio SIGUE sin confirmar, y debe seguir así: confirmarlo diría que
 * todo el ejercicio está cotejado, y las tarifas no lo están. Lo que cambia es
 * que ahora consta de dónde salieron los salarios mínimos. */
UPDATE nomina_ejercicios
   SET fuente =
       'Salarios minimos 2027: COTEJADOS el 15/12/2026 contra el documento de la CONASAMI '
       '"SALARIOS MINIMOS vigentes a partir del 1o de enero de 2027" — general $348.12 '
       '(MIR $11.83 + fijacion 6.5% = +10.5%, venia de $315.04) y Zona Libre de la Frontera '
       'Norte $462.91 (MIR $0.00 + fijacion 5.0%, venia de $440.87). '
       'UMA: la de 2027 la publica el INEGI en enero y entra en vigor el 01/02; aqui esta la '
       'de 2026, que es la que rige en ENERO de 2027. '
       'Tarifa del Art. 96: PRESUNTA, copiada de 2026 — pendiente del Anexo 8 de la RMF 2027. '
       'Subsidio: PRESUNTO y solo para enero — pendiente del decreto 2027. '
       'La UMI sigue en el valor congelado desde 2024. '
       'POR ESO EL EJERCICIO NO ESTA CONFIRMADO.',
       updated_at = NOW()
 WHERE anio = 2027;
