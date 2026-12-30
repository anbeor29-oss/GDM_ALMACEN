# Fabricar frascos en NEXO, paso a paso

**Empresa:** DEMO PRODUCCIÓN GDM NEXO · **Usuario:** demoprod@demo.com · 29/12/2026

Esta guía tiene dos caminos:

- **Camino A — Otros 100,000 frascos de 250 ml.** La receta ya existe: sólo se hace la orden.
- **Camino B — 50,000 frascos de 500 ml.** Producto nuevo: se compra material, se hace la receta y luego la orden.

Haz primero el A y después el B, **en días distintos** (abajo se explica por qué).

> Los precios, pesos, minutos y tarifas de las máquinas son DE PRÁCTICA. El salario mínimo 2027 y las cuotas del IMSS 2027 son los que trae NEXO.

## Antes de empezar: dos cosas que conviene saber

**1. Cada lote toma dos días.** La mano de obra sale del checador: lo que la gente checó un día se reparte a las órdenes **al día siguiente**. NEXO no deja repartir el día de hoy, porque todavía no termina. Por eso cada camino se divide en **Día 1** (fabricar) y **Día 2** (repartir horas y cerrar).

**2. Los trabajadores de la demo no tienen rostro registrado**, así que no pueden checar en el kiosco. Para eso hay un comando que pone su asistencia del día, de 7:00 a 15:00. Se corre en el **Web Shell de Render (DESARROLLO)**:

```
node scripts/demo-produccion.js checadas
```

En una empresa real este paso no existe: cada trabajador checa en el kiosco o en el celular.

> Si en un mismo día trabajan dos órdenes en la misma área, NEXO reparte las horas de ese día entre las dos. Por eso conviene hacer el camino A y el B en días distintos: así tus números salen iguales a los de esta guía.

# CAMINO A — Otros 100,000 frascos de 250 ml

Con lo que quedó en el almacén alcanza: no hay que comprar nada.

## Día 1 — Fabricar

**Paso 1. Crear la orden**

- Entra a **Producción → Órdenes de producción** y abre la pestaña **Nueva orden**.
- Llena así:

| Campo | Qué escribes |
|---|---|
| Receta | Frasco de vidrio 250 ml |
| Cuánto se va a producir | 100000 |
| Material sale de | Almacén de materias primas y empaque |
| Terminado entra a | Almacén de producto terminado |
| Fecha planeada | hoy |

- Pulsa **Crear en borrador**. Te asigna el folio **OP-000002**.

**Paso 2. Autorizar**

- En la pestaña **Órdenes**, abre la OP-000002 y pulsa **Autorizar**.

**Paso 3. Liberar (apartar el material)**

- Pulsa **Liberar y apartar el material**.
- Antes de hacerlo te enseña «Lo que pasaría al liberar»: el material que se aparta y si alcanza.
- Con esto el material sigue en el almacén, pero ya queda apartado para esta orden.

**Paso 4. Sacar el material del almacén**

- En el recuadro **Mover material**, elige **Sacar del almacén**.
- En cada renglón pulsa **lo que falta**: se llena la cantidad de la receta.
- Pulsa **Sacar del almacén (7)** y confirma.
- Ya bajó del almacén. Esta es la fecha en que la orden «empezó».

**Paso 5. Poner la asistencia del día**

- En el Web Shell de Render corre:

```
node scripts/demo-produccion.js checadas
```

- Debe decir «Checadas del (hoy) (07:00 a 15:00)» con los 8 nombres. Si ya tenían checadas ese día, lo dice y no duplica.

**Paso 6. Entrega parcial (lo que ya salió a medio día)**

- En la orden, en **Lo producido**, escribe **Piezas buenas: 50000** y pulsa **Entregar al almacén**.
- Esos 50,000 frascos entran al almacén de terminados al costo **estándar** ($1.6820). El costo real se ajusta al cerrar.

Aquí termina el Día 1.

## Día 2 — Repartir las horas y cerrar

**Paso 7. Repartir la mano de obra de ayer**

- Entra a **Producción → Mano de obra y capacidad** y abre la pestaña **Reparto de horas**.
- En **Proponer un reparto** elige:
  - **Centro productivo:** Mezcla y dosificación
  - **Desde** y **Hasta:** la fecha de AYER (el día del Paso 5)
- Pulsa **Proponer**. Revisa la propuesta y pulsa **Aplicar a las órdenes**.
- **Repite** lo mismo con las otras 4 áreas: Fusión, Formado, Recocido e Inspección y empaque.

Cada persona checó 8 horas: son 64 horas en total. Cada hora cuesta $72.66 con prestaciones y cuotas (salario mínimo 2027).

**Paso 8. Terminar la orden**

- Regresa a la OP-000002 y pulsa **Terminar la orden**. Ya no se puede sacar más material; sí se puede devolver.

**Paso 9. Devolver lo que sobró**

- En **Mover material**, elige **Devolver al almacén**.
- Escribe **CAJA-24: 167** y **TARIMA: 3**.
- Pulsa **Devolver al almacén**.

¿Por qué sobra? Con 96,000 frascos buenos sólo se usan 4,000 cajas de 24.

**Paso 10. Capturar lo que falta y revisar**

- En **Lo producido** escribe:

| Campo | Cantidad |
|---|---|
| Piezas buenas | 46000 |
| Merma | 4000 |
| Recuperable: Calcín interno | 800 |

- Pulsa **Calcular el cierre**. Te enseña cómo quedaría todo **sin grabar nada**.

**Paso 11. Cerrar**

- Si todo cuadra, pulsa **Cerrar y fijar el costo**. La orden queda **CERRADA** y hace su póliza sola.

## Lo que debes ver al final del camino A

| Concepto | Importe |
|---|---|
| Material | $98,625.00 |
| Mano de obra (64 h × $72.66) | $4,650.20 |
| Máquinas | $24,283.33 |
| Energía (luz, gas, diésel, agua) | $42,189.03 |
| **Costo real del lote** | **$169,747.56** |
| Menos calcín recuperado (800 kg × $3) | −$2,400.00 |
| **Costo por frasco (96,000 buenos)** | **$1.7432** |

- La merma fue de 4 %, dentro del 5 % normal: no hay merma anormal.

**Paso 12. Revisar la póliza y el almacén**

- **Producción → Contabilización:** la orden no aparece como pendiente.
- **Contabilidad → Pólizas → Todas las pólizas:** «Producción · cierre de la orden OP-000002», y cuadra.
- **Almacén → Existencias:**
  - Materias primas: arena 5,000 kg · carbonato 2,000 · caliza 1,000 · calcín 1,000 · cajas 2,000 · tarimas 66 · película 30 kg
  - Terminados: **192,000 frascos de 250 ml** y 1,600 kg de calcín interno

# CAMINO B — 50,000 frascos de 500 ml

Un frasco de 500 ml pesa más (unos 300 g de vidrio contra 220 g), así que lleva más material por pieza. Además la máquina va más despacio: 120 frascos por minuto en lugar de 200.

## Preparación (se hace una sola vez)

**Paso 1. Comprar el material que falta**

Después del camino A no alcanza. En la vida real se compra en **Compras → Órdenes de compra**. Para practicar, se mete directo al almacén:

- Entra a **Almacén → Existencias**.
- En el renglón del material, pulsa el ícono **Ajuste manual** y elige **Entrada (+)**.
- Llena **Cantidad**, **Costo unitario** y **Motivo** («Compra de práctica»), y pulsa **Aplicar ajuste**.

| Material | Cantidad | Costo unitario |
|---|---|---|
| ARENA-SIL — Arena sílica | 10000 | 1.20 |
| CARB-SOD — Carbonato de sodio | 3000 | 9.00 |
| CALIZA — Caliza | 2000 | 1.50 |
| CALCIN-EXT — Calcín comprado | 5000 | 3.00 |
| CAJA-24 — Caja de cartón | 2000 | 6.00 |

Usa los mismos precios: si cambian, el costo promedio cambia y tus números ya no saldrán iguales a los de la guía.

**Paso 2. Crear la receta y el producto nuevo**

- Entra a **Producción → Recetas y costo** y pulsa **Nueva receta**.
- En **Qué se fabrica**, escribe «Frasco de vidrio 500 ml». Como no existe, pulsa **¿Todavía no está en el catálogo? Darlo de alta aquí**:

| Campo | Qué pones |
|---|---|
| Nombre | Frasco de vidrio 500 ml |
| Código | FRASCO-500 |
| Clave del SAT | busca «frasco» (la misma que el de 250 ml) |
| Unidad | H87 Pieza |

- Pulsa **Crear producto y usarlo**.
- Completa la receta:
  - **Nombre de la receta:** Frasco de vidrio 500 ml
  - **Lote base:** 50000
  - **Unidad:** pieza
- Pulsa **Crear**. Queda la **versión 1 en borrador**.

**Paso 3. Materiales (pestaña Materiales → Agregar material)**

Agrega uno por uno, para el lote de 50,000:

| Material | Cantidad | Unidad |
|---|---|---|
| Arena sílica | 6800 | kilo |
| Carbonato de sodio | 2050 | kilo |
| Caliza molida | 1350 | kilo |
| Calcín comprado (vidrio reciclado) | 4800 | kilo |
| Caja de cartón para 24 frascos | 2084 | pieza |
| Tarima de madera | 35 | pieza |
| Película estirable para tarima | 18 | kilo |

Son 15,000 kg de vidrio, unos 300 g por frasco. Se usan cajas de 24 para no dar de alta otra caja; en la vida real el de 500 ml suele ir en cajas de 12.

**Paso 4. Lo que sale además del frasco (pestaña Qué sale → Agregar una salida)**

- **Producto:** Calcín interno (rechazo triturado) · **Tipo:** Recuperable · **Cuánto:** 700 kilos · **Valor por unidad:** 3.00
- Es el vidrio que se rompe en la línea y vuelve al horno.

**Paso 5. Merma normal**

- En **Merma normal**, escribe **5** (% de lo procesado) y pulsa **Guardar**.

**Paso 6. Las etapas (pestaña Operaciones → Agregar una etapa)**

Elige siempre el **Centro (dónde se hace)** y la **Máquina**:

| Orden | Etapa | Min. máquina | Min. gente | Centro | Máquina |
|---|---|---|---|---|---|
| 1 | Mezcla | 165 | 330 | Mezcla y dosificación | Mezcladora de lote |
| 2 | Fusión | 200 | 330 | Fusión | Horno de fusión |
| 3 | Formado | 417 | 834 | Formado | Máquina IS (formadora) |
| 4 | Recocido | 417 | 417 | Recocido | Archa de recocido |
| 5 | Inspección | 417 | 834 | Inspección y empaque | Inspectora automática (cámara) |
| 6 | Empaque y estiba | 120 | 240 | Inspección y empaque | Montacargas |

- Si no eliges el centro, las horas de la gente no llegan a la orden.

**Paso 7. Simular**

- Abre la pestaña **Simular**, escribe **50000** y pulsa **Simular**.
- Debe dar unos **$1.19 de material por frasco**. Simular no mueve nada.
- Simular sólo cuenta el **material**. La mano de obra, las máquinas y la energía se suman al cerrar la orden.

**Paso 8. Autorizar la receta**

- Pulsa **Autorizar**. La versión 1 deja de ser borrador y ya se puede producir con ella.
- Si después hay que cambiar algo, se hace en una versión nueva: lo ya fabricado no se mueve.

## Día 1 — Fabricar

**Paso 9. Crear la orden**

- **Órdenes de producción → Nueva orden**:
  - **Receta:** Frasco de vidrio 500 ml
  - **Cuánto se va a producir:** 50000
  - Los mismos almacenes que en el camino A
- Pulsa **Crear en borrador** (folio **OP-000003**).

**Paso 10. Autorizar y liberar**

- Abre la orden y pulsa **Autorizar**.
- Pulsa **Liberar y apartar el material**.

**Paso 11. Sacar del almacén**

- En cada renglón pulsa **lo que falta** y luego **Sacar del almacén (7)**.

**Paso 12. Asistencia del día**

- En el Web Shell de Render: `node scripts/demo-produccion.js checadas`

**Paso 13. Entrega parcial**

- **Piezas buenas: 25000** → **Entregar al almacén**. Entran al estándar de $2.2391 cada uno.

## Día 2 — Repartir y cerrar

**Paso 14. Repartir la mano de obra de ayer**

- Igual que en el Paso 7 del camino A: las 5 áreas, Desde y Hasta = ayer, **Proponer** → **Aplicar a las órdenes**.

**Paso 15. Terminar la orden**

- Pulsa **Terminar la orden**.

**Paso 16. Devolver lo que sobró**

- **Devolver al almacén:** **CAJA-24: 100** y **TARIMA: 2**.
- Con 47,600 buenos se usan 1,984 cajas.

**Paso 17. Cierre**

- Captura **Piezas buenas 22600**, **Merma 2400** y **Recuperable: Calcín interno 600**.
- Pulsa **Calcular el cierre** y después **Cerrar y fijar el costo**.

## Lo que debes ver al final del camino B

| Concepto | Importe |
|---|---|
| Material | $60,699.00 |
| Mano de obra (64 h × $72.66) | $4,650.20 |
| Máquinas | $18,594.17 |
| Energía | $30,245.61 |
| **Costo real del lote** | **$114,188.98** |
| Menos calcín recuperado (600 kg × $3) | −$1,800.00 |
| **Costo por frasco (47,600 buenos)** | **$2.3611** |

- **Merma:** 2,400 de 50,000 = 4.8 %, dentro del 5 %.
- **Aviso esperado:** «La receta pide 49.75 h de gente y se le han aplicado 64.00 h». Es normal: los 8 trabajadores checaron el día completo y todo su tiempo fue a esta orden. En una planta real ese aviso sirve para ver tiempo de más o gente ociosa.
- **Existencias:**
  - **47,600 frascos de 500 ml** y 2,200 kg de calcín interno
  - Materias primas: arena 8,200 · carbonato 2,950 · caliza 1,650 · calcín 1,200 · cajas 2,016 · tarimas 33 · película 12 kg

# Para seguir practicando

- **Merma anormal:** haz una orden de 10,000 de 250 ml y cierra con 9,000 buenos y 1,000 de merma (10 %). Al cerrar te pide el motivo, y lo que pasa del 5 % se va a «Merma anormal» en el resultado, no al costo del frasco.
- **Una orden sin checadas:** si no corres el comando de checadas, la orden cierra con la mano de obra en cero. Sirve para ver cuánto pesa la gente en el costo.
- **Cambiar un precio:** en **Producción → Energía** sube el gas a $9.00 y haz otro lote. El costo por frasco sube por la fusión.
- **Si no alcanza el material** al liberar, NEXO te lo dice y ofrece **Liberar aunque falte material**: lo que falta queda en negativo, a la vista, hasta que llegue.

# Si algo no sale

| Lo que ves | Qué hacer |
|---|---|
| No aparece la receta en Nueva orden | La versión sigue en borrador: autorízala (Paso 8). |
| «No alcanza el material» al liberar | Mete la compra (camino B, Paso 1) o libera de todos modos. |
| El reparto dice «Ninguna orden en proceso…» | Esa orden no había empezado ese día: el material se sacó DESPUÉS de las checadas. |
| El reparto no deja elegir hoy | Es normal: el día tiene que haber terminado. Repártelo mañana. |
| «Hay horas propuestas sin aplicar» en la orden | Ve a Mano de obra y pulsa Aplicar a las órdenes (o Descartar) antes de cerrar. |
| Mano de obra en $0 al cerrar | No hubo checadas, o el reparto no se aplicó, o la etapa no tiene centro. |
