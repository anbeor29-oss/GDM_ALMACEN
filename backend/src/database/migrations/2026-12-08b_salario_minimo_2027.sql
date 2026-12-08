/*
 * Salarios mínimos 2027 — CONASAMI, vigentes desde el 1 de enero de 2027.
 *
 * DE DÓNDE SALEN LOS NÚMEROS
 * Boletín 09/2026 de la CONASAMI, del 07/12/2026. El H. Consejo de
 * Representantes acordó POR UNANIMIDAD subir el mínimo general 10.5 % y el de
 * la Zona Libre de la Frontera Norte 5 %, con vigencia desde el 01/01/2027.
 *
 *   Zona                                  2026      2027      alza
 *   Zona del Salario Mínimo General     315.04    348.12    +10.5 %
 *   Zona Libre de la Frontera Norte     440.87    462.91     +5.0 %
 *
 * El mismo boletín publica los mensuales —$10,588.65 (ZSMG) y $14,080.18
 * (ZLFN)—, que son el diario × 365/12. NO se guardan: la tabla trabaja con el
 * diario y tener el derivado al lado es tener dos versiones del mismo dato,
 * que tarde o temprano se contradicen.
 *
 * DÓNDE PEGA ESTE NÚMERO, PARA QUE SE ENTIENDA EL RIESGO
 *   · Exención del aguinaldo, la prima vacacional y la PTU — Art. 93 LISR, que
 *     mide en UMA, pero el salario mínimo decide quién está exento.
 *   · Cuota obrera del IMSS — Art. 36 LSS: a quien gana el mínimo la paga
 *     completa el patrón. Si el mínimo se queda corto, a alguien se le
 *     descuenta de más.
 *   · Tope de los descuentos y del embargo de salario (Art. 97 y 110 LFT).
 *   · Finiquitos y liquidaciones con salario mínimo de base.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * LO QUE ESTA MIGRACIÓN **NO** TRAE, Y POR ESO 2027 NACE SIN CONFIRMAR
 *
 * 1. LA UMA DE 2027 NO EXISTE TODAVÍA. La publica el INEGI en enero y entra en
 *    vigor el 1 de FEBRERO. Lo que se siembra aquí es la UMA de 2026 ($117.31
 *    diaria, $3,566.22 mensual), que es exactamente la que rige durante ENERO
 *    de 2027 — en eso el dato es correcto. De febrero en adelante estará mal
 *    hasta que alguien capture la nueva en Nómina → Parámetros.
 *
 * 2. LA TARIFA DEL ART. 96 DE 2027 TAMPOCO. Sale del Anexo 8 de la RMF 2027,
 *    que el SAT publica a fin de diciembre. Esta migración NO la inventa. El
 *    motor ya se defiende solo: `calcularIsr` lanza error si el ejercicio no
 *    trae tarifa, en vez de retener con la del año pasado, que es el error que
 *    nadie nota hasta la declaración anual.
 *
 * 3. EL SUBSIDIO AL EMPLEO DE 2027 TAMPOCO. Depende del decreto anual y de la
 *    UMA de febrero.
 *
 * O sea: con esta migración ya NO se puede calcular una nómina de 2027 por
 * accidente con los números de 2026 —el cálculo se detiene—, pero el salario
 * mínimo que mandan las exenciones y la cuota obrera ya es el correcto.
 *
 * 4. LA UMI (créditos INFONAVIT en VSM) se siembra en $100.81, que es el valor
 *    congelado desde 2024. Si el INFONAVIT la mueve para 2027, hay que
 *    corregirla; NO es el salario mínimo y no sube con él.
 */

INSERT INTO nomina_ejercicios
  (anio, uma_diaria, uma_mensual, umi_diaria, smg_general, smg_frontera, fuente, confirmado)
VALUES
  (2027, 117.31, 3566.22, 100.81, 348.12, 462.91,
   'Salarios mínimos: CONASAMI, boletín 09/2026 del 07/12/2026, vigentes desde el '
   '01/01/2027 — general $348.12 (+10.5%, venía de $315.04) y Zona Libre de la '
   'Frontera Norte $462.91 (+5.0%, venía de $440.87); mensuales publicados '
   '$10,588.65 y $14,080.18. FALTA: la UMA de 2027 (la publica el INEGI en enero, '
   'entra en vigor el 01/02; aquí está la de 2026, que es la que rige en ENERO de '
   '2027), la tarifa del Art. 96 (Anexo 8 de la RMF 2027) y el subsidio al empleo '
   '2027. La UMI está en el valor congelado desde 2024. Por eso el ejercicio NO '
   'está confirmado.',
   false)
ON CONFLICT (anio) DO UPDATE
   SET smg_general  = EXCLUDED.smg_general,
       smg_frontera = EXCLUDED.smg_frontera,
       /* Si ya trae este origen pegado, no se repite: la migracion corre una
        * sola vez por el runner, pero a mano se puede correr dos. */
       fuente       = CASE
                        WHEN POSITION('09/2026' IN COALESCE(nomina_ejercicios.fuente, '')) > 0
                          THEN nomina_ejercicios.fuente
                        ELSE COALESCE(nomina_ejercicios.fuente || ' ', '') || EXCLUDED.fuente
                      END,
       updated_at   = NOW()
 /* Si alguien ya capturó 2027 a mano Y lo marcó confirmado, no se le pisa:
  * confirmar es una firma. Se corrige sólo lo que nadie ha cotejado. */
 WHERE nomina_ejercicios.confirmado = false;
