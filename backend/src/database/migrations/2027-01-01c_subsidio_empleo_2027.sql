/*
 * SUBSIDIO PARA EL EMPLEO 2027 — DECRETO DOF 28/12/2026 (edición vespertina).
 *
 * «Decreto por el que se modifica el diverso que otorga el subsidio para el
 * empleo», reforma el Artículo Segundo (párrafos 1o, 3o, 4o y 5o) del decreto
 * del 01/05/2024. Copia en el raw de la wiki fiscal:
 * E:\Obsidian\ANBEOR\raw\leyes\DOF_281226_subsidio_empleo_2027.pdf
 *
 *   · Tope de ingresos mensuales: $11,492.66 → **$12,699.39** (Art. Segundo, 1er párrafo).
 *   · Importe mensual: valor MENSUAL de la UMA × **17.13%** (antes 15.02%).
 *   · ENERO de 2027: **17.82% de la UMA vigente en 2026**, porque la UMA de 2027
 *     entra en vigor el 01/02/2027 (Ley para Determinar el Valor de la UMA,
 *     art. 5). Así lo dice el considerando; la copia HTML del DOF no trae el
 *     texto de los transitorios. Cotejar contra la edición en PDF si hace falta.
 *   · Periodos menores a un mes: (UMA mensual × 17.13%) / 30.4 × días, sin pasar
 *     del mensual (párrafos 3o y 4o). Es lo que el motor ya hacía.
 *
 * ENERO:   17.82% × $3,566.22 (UMA mensual 2026) = $635.50.  Cotejado.
 * FEBRERO EN ADELANTE: 17.13% × UMA mensual 2027. La UMA 2027 todavía no se
 *   publica (INEGI, enero). El considerando dice que 17.13% «representa un monto
 *   de $635.38»: ese es el importe que se siembra, MARCADO PRESUNTO, y se
 *   recalcula solo con la UMA en cuanto se captura la de 2027
 *   (`ejercicios.service.ts → guardar`).
 *
 * Reemplaza el renglón presunto de enero que sembraba la migración (ya eliminada) 2026-12-15_tarifas_2027_presuntas.sql.
 */

DELETE FROM nomina_subsidio WHERE anio = 2027 AND periodicidad = 'MENSUAL';

INSERT INTO nomina_subsidio
  (anio, periodicidad, renglon, limite_inferior, limite_superior, subsidio,
   vigente_desde, vigente_hasta, porcentaje_uma, presunta, fuente)
VALUES
  (2027, 'MENSUAL', 1, 0.01, 12699.39, 635.50,
   DATE '2027-01-01', DATE '2027-01-31', 17.8200, false,
   'DECRETO que modifica el del subsidio para el empleo, DOF 28/12/2026 (vespertina): '
   'tope $12,699.39; en enero 17.82% de la UMA mensual 2026 (3,566.22) = 635.50.'),
  (2027, 'MENSUAL', 2, 0.01, 12699.39, 635.38,
   DATE '2027-02-01', NULL, 17.1300, true,
   'PRESUNTO EL IMPORTE: DECRETO DOF 28/12/2026 fija 17.13% de la UMA mensual y tope $12,699.39 '
   '(oficiales). 635.38 es el monto que da el considerando; se recalcula solo al capturar la UMA 2027.');

UPDATE nomina_ejercicios
   SET fuente = COALESCE(fuente || ' ', '') ||
       'Subsidio al empleo 2027: DECRETO DOF 28/12/2026 — 17.13% de la UMA mensual, tope $12,699.39; '
       'enero 17.82% de la UMA 2026.'
 WHERE anio = 2027
   AND COALESCE(fuente, '') NOT LIKE '%DECRETO DOF 28/12/2026%';

/*
 * REVERSIÓN (a mano, sólo si hiciera falta):
 *
 *   DELETE FROM nomina_subsidio WHERE anio = 2027 AND periodicidad = 'MENSUAL';
 *   INSERT INTO nomina_subsidio (anio, periodicidad, renglon, limite_inferior, limite_superior,
 *     subsidio, vigente_desde, vigente_hasta, porcentaje_uma, presunta, fuente)
 *   VALUES (2027,'MENSUAL',1,0.01,11492.66,535.65,'2027-01-01','2027-01-31',15.02,true,
 *     'PRESUNTO: en enero de 2027 rige la UMA de 2026.');
 */
