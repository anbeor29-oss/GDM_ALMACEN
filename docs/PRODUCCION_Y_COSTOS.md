# Producción y costos en NEXO — análisis de viabilidad

> Escrito el 26/12/2026 a partir de `GDM_NEXO_Motor_Produccion_Nivel_2.md`
> (E:\Banco). Ese documento pide en su §17 «revisar tablas, servicios, API y
> pantallas actuales de NEXO para reutilizarlos». **Esto es esa revisión**,
> hecha contra la base `gdmnexo_dev` real, no desde la memoria.
>
> Propuesta. Nada de esto está implementado.

---

## Veredicto en una línea

**Es factible, y bastante más barato de lo que parece el documento**, porque
tres de las cuatro piezas caras ya están construidas y probadas en NEXO. Lo que
falta es la cuarta —la orden de producción— y, sobre todo, **los puentes**.

---

## 1. Qué hay ya, verificado contra la base

| Pieza | Estado | Dónde |
|---|---|---|
| Kardex con capas de costo | **Existe** | `inventory_movements`, `stock_cost_layers` |
| Valuación PEPS | **Existe** | `stock_cost_layers.quantity_remaining` + `received_at` |
| Almacenes y existencias | **Existe** | `warehouses`, `warehouse_stock` |
| Reservas | **Existe, pero sólo para e-commerce** | `ec_inventory_reservation` |
| Activos fijos | **Existe** | `activos_fijos` (con `moi`, `tasa_anual`, `valor_residual`) |
| Depreciación mensual automática | **Existe** | `activo_fijo_depreciacion` + póliza `origen='DEPRECIACION'` |
| Liga máquina ↔ CFDI de compra | **Existe** | `activos_fijos.origen_uuid` |
| Motor de pólizas con cuadre | **Existe** | `journal_entries` + `journal_lines` |
| Asignación de cuentas por empresa | **Existe** | `accounting_cuentas_fijas` (agrupador → cuenta) |
| Horas reales por empleado | **Existe** | `checador_resumen_dia` (entrada/salida/comida) |
| Productos con unidad y costo | **Existe** | `products.internal_unit`, `avg_cost`, `last_cost` |
| **Recetas / lista de materiales** | **No existe** | — |
| **Órdenes de producción** | **No existe** | — |
| **Centros de costo** | **No existe** | — |
| **Horas imputadas a una orden** | **No existe** | el checador sabe *cuánto*, no *en qué* |

### El hallazgo que abarata todo

`inventory_movements` ya lleva **`reference_type` + `reference_id`**, y hoy sólo
usa tres valores: `invoice`, `invoice_cancel`, `migration`. La puerta de
entrada es `applyMovement(input)`, que recibe `referenceType` y `referenceId`
como parámetros normales.

**Una orden de producción puede mover el kardex sin tocar una línea del
inventario**: basta llamar a `applyMovement` con
`referenceType: 'production_order'`. No hay que crear inventarios paralelos
—que es justo lo que el documento advierte en su encabezado— ni duplicar la
valuación PEPS.

### Lo que sí hay que ampliar, y es una línea

`journal_entries.origen` tiene un CHECK con siete valores:

```
MANUAL · CFDI · NOMINA · DEPRECIACION · APERTURA · BANCO · CONTPAQI
```

Falta `PRODUCCION`. Es una migración de una línea, igual que las demás.

---

## 2. El camino completo del dato, con el ejemplo de la máquina

Esto responde al ejemplo literal: *compro una máquina, se registra, se
deprecia, se dice cuánto consume, y así hasta el costo unitario*.

### Paso 0 — Compro la máquina (ya funciona hoy)

```
CFDI de compra ──► bóveda XML ──► alta en activos_fijos
                                   · moi = valor del CFDI
                                   · origen_uuid = UUID del CFDI
                                   · tasa_anual (LISR 34-35)
                                   · cuenta_activo / cuenta_dep_acum / cuenta_gasto
```

Póliza automática: cargo a activo fijo, abono a proveedores.
**Nada que programar.**

### Paso 1 — La máquina se deprecia (ya funciona hoy)

El cron mensual genera la póliza con `origen='DEPRECIACION'`:

```
Cargo   Gasto por depreciación      $X
  Abono   Depreciación acumulada      $X
```

**Nada que programar** — salvo una cosa, y es el primer puente nuevo:

> Hoy la depreciación va **toda** al gasto. Para costear producción, la parte
> de la maquinaria que fabrica tiene que ir a **producción en proceso**, no al
> gasto del periodo. Esto no es un detalle técnico: es la diferencia entre
> capitalizar el costo en el inventario o mandarlo al resultado. **Requiere
> decisión contable**, por empresa.

### Paso 2 — Cuánto consume la máquina (nuevo)

Tres datos que hoy no existen en ningún sitio:

| Dato | Para qué | Dónde viviría |
|---|---|---|
| Horas-máquina disponibles al mes | La base de reparto | `cost_rates` |
| Consumo eléctrico por hora | Indirecto variable | `cost_rates` |
| Mantenimiento esperado | Indirecto fijo | `cost_rates` |

De ahí sale la **tasa por hora-máquina**:

```
tasa = (depreciación del mes + energía + mantenimiento) / horas-máquina normales
```

> **Capacidad normal, no capacidad real.** Si la máquina puede trabajar 160
> horas y sólo trabajó 40, dividir entre 40 mete en el inventario el costo de
> estar parado. Eso infla el valor del producto y la NIF no lo permite: el
> costo no absorbido va al resultado del periodo. Esta regla hay que
> configurarla por empresa y **la aprueba el contador, no el programa**.

### Paso 3 — La mano de obra (nuevo, con media pieza hecha)

El checador ya sabe que Juan trabajó 8 horas el martes (`checador_resumen_dia`).
**No sabe en qué las trabajó.** Falta el eslabón:

```
checador_resumen_dia ──► ¿en qué orden? ──► resource_usage ──► costo
     (8 horas)           ESTO FALTA         (6h orden A        (tarifa
                                             2h orden B)        autorizada)
```

Dos caminos, y conviene decidirlo antes de programar:

- **Imputación directa:** el operario marca en qué orden trabaja. Exacto, pero
  cambia cómo usa el checador.
- **Reparto por orden:** las horas del día se reparten entre las órdenes
  abiertas de su centro de costo. Más fácil, menos exacto.

> **La tarifa no es el salario.** Incluye prestaciones y cargas patronales. Y
> hay una trampa: la nómina ya generó su póliza con el sueldo. Si producción
> vuelve a cargar ese costo, **el gasto queda duplicado**. Por eso el documento
> pide cuentas puente, y tiene razón: se carga a producción en proceso contra
> una cuenta puente que se concilia con la nómina ya registrada.

### Paso 4 — La orden de producción (nuevo, el grueso)

```
RECETA (qué lleva)                    ORDEN (qué pasó de verdad)
├ 2 kg de alambre                     ├ consumió 2.1 kg      → salida kardex
├ 2 h de operario                     ├ 1.8 h de operario    → resource_usage
├ 2 h de máquina                      ├ 2.3 h de máquina     → resource_usage
└ rinde 1,000 clips                   └ salieron 980 buenos  → entrada kardex
                                         + 15 recortes recuperables
                                         + 5 de merma
```

### Paso 5 — El costo unitario

```
Materiales (del kardex, a costo PEPS real)     $220.00
Mano de obra (1.8 h × tarifa autorizada)        $ 90.00
Indirectos (2.3 h-máquina × tasa)               $ 90.00
                                                ────────
Costo acumulado de la orden                     $400.00
menos recuperables (15 recortes a VNR)          $(10.00)
                                                ────────
Costo distribuible                              $390.00
÷ 980 piezas buenas
                                                ────────
COSTO UNITARIO                                  $0.397959
```

> La merma **normal** no se resta: se queda dentro, encarece las buenas. Eso es
> correcto — fabricar 1,000 para obtener 980 cuesta lo que cuesta. La merma
> **anormal** sí sale del inventario y va al resultado, con causa y
> autorización. Confundirlas es meter una pérdida en el valor del inventario.

> Y hay que conservar seis decimales internos. Con clips a $0.39 pesos,
> redondear a dos en cada paso desvía el costo del lote en cientos de pesos.

### Paso 6 — El asiento, automático

```
Al consumir      Cargo  Producción en proceso        $220
                   Abono  Almacén de materias primas   $220

Mano de obra     Cargo  Producción en proceso        $ 90
                   Abono  Mano de obra aplicada (puente) $90

Indirectos       Cargo  Producción en proceso        $ 90
                   Abono  Indirectos aplicados (puente)  $90

Al terminar      Cargo  Almacén de terminados        $390
                 Cargo  Almacén de recuperables      $ 10
                   Abono  Producción en proceso        $400

Al vender        Cargo  Costo de ventas              $ ...
                   Abono  Almacén de terminados        $ ...
```

Las cuentas **no se codifican**: salen de `accounting_cuentas_fijas`, que ya es
la pantalla de asignación centralizada que usa el resto de NEXO. Cada empresa
pone las suyas.

> **No voy a proponer números de cuenta ni agrupadores SAT.** Los pones tú en la
> pantalla de asignación, como con el resto de los motores.

---

## 3. Lo que hay que decidir antes de escribir código

Estas no son decisiones técnicas. Si se eligen mal, el costo sale mal y los
estados financieros con él.

1. **¿Qué parte de la depreciación va a producción y cuál al gasto?**
2. **¿Capacidad normal de cada máquina?** Sin esto no se puede separar el costo
   de estar parado.
3. **¿Las horas se imputan a la orden, o se reparten?** Decide si cambia el
   checador.
4. **¿La tarifa laboral lleva prestaciones y cargas?** Y cómo concilia con la
   nómina ya registrada, para no duplicar el gasto.
5. **¿Los subproductos reducen el costo conjunto, o entran a su propio valor?**
6. **¿Empresa piloto?** El documento propone pollos asados, clips, mueble y
   automóvil. Conviene **uno solo** para la primera vuelta.

---

## 4. Pasos propuestos

Cada fase deja algo que funciona y no rompe lo anterior.

| # | Fase | Qué entrega | Riesgo |
|---|---|---|---|
| 1 | **Catálogos y recetas** | Fichas técnicas versionadas y un **simulador** que calcula el costo teórico. **No toca inventarios.** | Bajo. Nada que deshacer si se cambia de idea |
| 2 | **Centros de costo y tarifas** | `cost_centers`, `cost_rates`, capacidad normal por máquina | Bajo |
| 3 | **Órdenes y consumos** | Orden, reserva, consumo real, devolución. Mueve el kardex vía `applyMovement`. **Sin contabilizar todavía** | Medio: toca existencias |
| 4 | **Mano de obra e indirectos** | Puente checador → orden; reparto de indirectos | Medio |
| 5 | **Costeo y cierre** | Costo unitario, subproductos, mermas, producción parcial | Alto: aquí nacen las cifras |
| 6 | **Contabilización** | `origen='PRODUCCION'`, pólizas desde `accounting_cuentas_fijas` | Alto: toca estados financieros |
| 7 | **Piloto** | Una empresa, un producto, un mes, conciliado a mano contra el sistema | — |

**La fase 1 se puede hacer ya**, sin decidir nada de lo del punto 3: un
simulador de recetas no toca inventarios ni contabilidad. Y sirve para
descubrir, con datos reales, si las recetas son como se imaginan.

---

## 5. Lo que recomiendo NO hacer en la primera vuelta

- **Multinivel (el automóvil).** Órdenes hijas, explosión de niveles y detección
  de ciclos. Es donde nace el doble conteo. Que espere a que lo sencillo cuadre.
- **Costo estándar y variaciones.** Primero hay que tener costo real; comparar
  contra un estándar que nadie ha calibrado da desviaciones que no significan
  nada.
- **Planeación de capacidad y secuenciación.** El propio documento lo deja
  fuera. De acuerdo.
- **El asistente de IA que arma recetas.** Último, y validado siempre por una
  persona. Una receta mal puesta no se nota: se nota tres meses después, en el
  costo de ventas.

---

## 6. Lo que me preocupa del documento

Tres cosas, por orden de gravedad:

1. **Duplicar el gasto de nómina.** El documento lo menciona («sin duplicar
   nómina ya registrada»), pero es el error más fácil de cometer y el más
   difícil de detectar: los estados financieros cuadran, y el costo está
   inflado. Las cuentas puente tienen que conciliarse **cada mes**, con una
   pantalla que lo enseñe.

2. **Retroactividad.** Una factura de compra que llega tarde cambia el costo de
   capas ya consumidas en órdenes ya cerradas. El documento lo nombra de
   pasada. Hay que definir si se recalcula, si se ajusta por diferencia, o si
   se deja y se documenta. **Es una decisión contable, y conviene tomarla
   antes.**

3. **Las unidades.** Convertir kg a litros necesita la densidad del producto
   concreto. El documento lo dice bien, pero en la práctica alguien capturará
   un factor genérico y el costo saldrá mal sin que nadie lo vea. La conversión
   masa↔volumen debería exigir un factor **por producto**, y negarse si falta.

---

## 7. Lo que ya se puede aprovechar tal cual

Para que quede claro cuánto trabajo ahorra lo que ya está hecho:

- **La valuación no se toca.** PEPS por capas, ya probado contra Postgres.
- **La depreciación no se reescribe.** Se le añade un destino.
- **El cuadre de pólizas no se reescribe.** Producción emite como los demás.
- **El aislamiento por empresa no se reescribe.** Toda tabla nueva lleva
  `company_id` y entra en las reglas que ya existen.
- **El cierre de periodo no se reescribe.** Las pólizas de producción respetan
  los periodos bloqueados como las demás.

Eso es la mitad del documento resuelta antes de empezar.
