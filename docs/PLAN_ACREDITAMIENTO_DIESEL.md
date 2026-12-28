# Plan: acreditamiento del IEPS del diésel (transporte, maquinaria, agro y casetas)

**Fecha:** 27/12/2026. **Decisión del usuario:** camino B (acreditamiento real, no sólo informativo),
pensado para empresas de transporte. **No trae código.** Toda cifra lleva su fuente; lo que no se
ha leído en una fuente oficial dice **«Pendiente de verificar»** y no se programa hasta cotejarlo.

---

## 1. Fuente principal (leída)

**Ley de Ingresos de la Federación 2027**, DOF 13/11/2026, **Artículo 20, Apartado A**, fracciones I a V
y párrafos finales. Texto de la Cámara de Diputados:
`https://www.diputados.gob.mx/LeyesBiblio/pdf/LIF_2027.pdf`, páginas 23 a 27 del PDF.
(Hasta 2025 estaba en el art. 16; en 2026 y 2027 es el art. 20.)

| Fracción | Para quién | Cuánto | Contra qué |
|---|---|---|---|
| **I + II num. 1 — Maquinaria en general** (no vehículos; también vehículos marinos) | Actividades empresariales con **ingresos totales anuales < 60 millones** (sin venta de activo fijo); que puedan deducir el combustible. No partes relacionadas (art. 179 LISR). | **cuota IEPS** del art. 2o-I-D num. 1 subinc. c) o num. 2 LIEPS, **«con los ajustes que, en su caso, correspondan, vigente en el momento»** de la compra **× litros**. Sin devolución. | ISR causado del **mismo ejercicio**, con la forma oficial del SAT; si no se hace, se pierde. |
| **II num. 2 — Agropecuario o silvícola** (exclusivos, art. 74 párr. 6 LISR) | Quienes usen el diésel en esas actividades. | **precio del CFDI en estación de servicio, con IVA, × 0.355** (sin el IEPS del art. 2o-A incluido en el precio), en lugar del num. 1. | ISR del mismo ejercicio. |
| **III — Devolución agro** (personas morales del Cap. VIII) | Ingresos del año anterior ≤ 20 UMA anuales 2026 por socio, sin pasar de 200 UMA. | Lo de la fr. II, como **devolución**; tope **$1,495.39 mensuales por socio**, total **$14,947.81 mensuales**. Trimestral: abril, julio, octubre 2027 y enero 2028. Vigencia de un año. Registro mensual de consumo. | Devolución (no acreditamiento). |
| **IV — Transporte** público y privado de personas o carga, y turístico (uso automotriz, **exclusivamente**) | Sin tope de ingresos en la ley. No quien preste servicios preponderantemente a una parte relacionada. | **cuota IEPS «con los ajustes que correspondan» vigente a la fecha × litros** (mismo texto que la fr. II num. 1). | **Únicamente** ISR causado del mismo ejercicio, forma oficial; si no, se pierde. |
| **V — Casetas** (Red Nacional de Autopistas de Cuota) | **Exclusivamente** transporte terrestre de carga o pasaje y turístico, **ingresos < 250 millones**. No partes relacionadas. | **Hasta 50 %** del gasto en casetas; el SAT fija porcentajes máximos por tramo. | ISR del mismo ejercicio. |

Reglas comunes (párrafos finales del apartado A):
- Pago del diésel (fr. IV) **sólo** con monedero electrónico autorizado por el SAT, tarjeta de crédito,
  débito o servicios a nombre del contribuyente, cheque nominativo o transferencia. **Efectivo no.**
- Biodiésel: CFDI o pedimento con la cantidad de cada combustible y el número de pedimento.
- Las fr. I, II y III **no se aplican** a quien usa el diésel en autotransporte por carretera.
- I, II y III no se acumulan con otros estímulos; **IV y V sí se acumulan entre sí**, pero no con los demás.
- El estímulo es **ingreso acumulable** para ISR **cuando efectivamente se acredita**.
- Los controles y registros los fija el SAT por reglas generales.

## 2. Pendiente de verificar (no se programa sin esto)

1. **Qué cuota es la de «con los ajustes que correspondan».** Fuentes secundarias (IDC 2018; Grupo
   Cervel, 02/01/2026) dicen que es la **cuota disminuida** que la SHCP publica cada semana en el DOF
   — la que NEXO **ya baja y aprueba** en Super Admin. No se encontró la regla de la RMF que lo diga.
   Hay que leerla en la RMF vigente.
2. **Si el CFDI de la gasolinera debe traer el IEPS desglosado.** Las fuentes secundarias se
   contradicen (IDC 2018 cita el art. 19-II LIEPS: no se desglosa; Cervel 2026 dice que sí).
3. **La forma oficial** con que se acredita y su liga con la declaración anual.
4. **Controles del SAT** para transporte (bitácora, registros por vehículo, aviso «2/LIF», regla 9.1.6
   según Cervel) y para casetas (regla 9.1.8 según Cervel: TAG, inventario en marzo, factor 0.5 sin IVA).
5. **RMF 2027:** suele publicarse a fin de diciembre. Hasta tenerla, las reglas de 2026.
6. **LIF 2026, art. 20:** la declaración anual de **2026** (que se presenta en 2027) usa la LIF 2026.
   Hay que leerla también: el sistema guarda los parámetros **por ejercicio**.

## 3. Lo que NEXO ya tiene y se reutiliza

- `fiscal_estimulo_combustible` aprobado: la cuota disminuida de cada semana, por combustible.
- `cfdi_recibidos.xml`: el XML de cada compra, por empresa (fecha, conceptos, forma de pago).
- El lector de conceptos de Activo fijo (clave de producto del SAT).
- `cp_vehiculos` (Carta Porte): unidades con placa por empresa.

## 4. Diseño propuesto

1. **Perfil del estímulo por empresa:** qué fracciones aplica (transporte, casetas, maquinaria, agro),
   si es exclusivamente transportista, si es parte relacionada (lo marca el usuario) y los ingresos
   del ejercicio contra los topes de la ley (aviso, no bloqueo).
2. **Parámetros por ejercicio** (tabla nueva, con fuente y «confirmado»): topes de ingresos, factor agro,
   topes de devolución. Para 2027 salen de la LIF 2027 citada arriba.
3. **Detección de compras de diésel** en `cfdi_recibidos`: renglones con clave de producto de diésel
   o biodiésel (claves tomadas del catálogo del SAT en la base, no escritas a mano), litros,
   precio, fecha y **forma de pago**. Efectivo → «no procede» para transporte. PPD → buscar el
   complemento de pago.
4. **Asignación de cada compra:** destino (transporte, maquinaria, agro, no aplica) y vehículo o máquina.
   Registro de maquinaria nuevo (las máquinas no están en `cp_vehiculos`).
5. **Cálculo por renglón:** transporte y maquinaria = litros × cuota que diga la regla verificada
   (punto 2.1), tomada del acuerdo **aprobado** vigente a la fecha del CFDI; agro = precio con IVA × factor.
   Se guarda con el acuerdo usado; idempotente por UUID + renglón.
6. **Casetas:** CFDI de peaje (TAG) → hasta 50 % según la regla verificada.
7. **Papel de trabajo mensual** (Excel con fórmulas) y **acumulado anual**: litros, monto acreditable,
   compras rechazadas y por qué.
8. **Liga a la declaración:** el monto acreditable del ejercicio contra el ISR causado, el ingreso
   acumulable en el mes en que se acredita (póliza **propuesta**, no automática) y el aviso de que
   lo que no se acredite en la anual se pierde. NEXO **no presenta** la declaración.
9. **Devolución agro (fr. III):** reporte trimestral con los topes.

## 5. Fases

| Fase | Contenido | Días |
|---|---|---|
| 0 | Verificar los puntos de la §2 (RMF, LIF 2026) y escribir las fuentes aquí | 0.5 |
| 1 | Migración: perfil, parámetros por ejercicio, registro de maquinaria, cálculos | 0.5 |
| 2 | Detección en `cfdi_recibidos` + pantalla «Diésel del mes» con asignación | 1.5 |
| 3 | Cálculo transporte/maquinaria/agro + papel de trabajo + acumulado anual | 1 |
| 4 | Casetas | 0.5 |
| 5 | Liga a la declaración, póliza propuesta, ensayos, PDF | 1 |

**Orden recomendado:** transporte (fr. IV) y casetas (fr. V) primero, por el cliente transportista.
