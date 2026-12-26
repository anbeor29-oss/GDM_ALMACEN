# Producción y costos en NEXO — plan de incorporación

> Reescrito el 26/12/2026 con el alcance acotado: **fabricación por lotes
> homogéneos**. Tornillos, bolsas plásticas, suelas y zapatos. Sin
> serialización, sin planeación industrial, sin red de almacenes.
>
> La auditoría del esquema se hizo contra `gdmnexo_dev` real. La aritmética de
> los cuatro casos está verificada, no estimada.

---

## 1. La distinción que define el alcance

No es «cuántos niveles». Un zapato lleva una suela que tú mismo fabricas: eso
ya son dos niveles y entra sin problema. Lo que queda fuera es otra cosa:

| Entra | Queda fuera |
|---|---|
| **Lote homogéneo**: 13,850 tornillos iguales | **Pieza identificada**: el motor nº 4471 va en el coche nº 889 |
| Trazabilidad **por lote**: este lote de suelas salió de aquel lote de hule | Trazabilidad **por unidad**, con número de serie |
| Dos o tres niveles de fabricación propia | Árboles de diez niveles con miles de partes compradas |
| Un almacén, o dos | Red de almacenes con transferencias en tránsito |

**Un zapato no necesita saber qué suela concreta lleva.** Necesita saber que el
lote de 264 pares consumió el lote de 270 suelas. Eso es todo, y eso cuesta
una fracción de lo otro.

Con ese recorte, el motor sirve igual para tornillos, bolsas, suelas, zapatos,
pan, embutidos, pintura, muebles y talleres de costura.

---

## 2. Qué hay ya construido en NEXO

Verificado tabla por tabla contra la base:

| Pieza | Estado | Dónde |
|---|---|---|
| Kardex con capas de costo PEPS | **Hecho** | `inventory_movements`, `stock_cost_layers` |
| Almacenes y existencias | **Hecho** | `warehouses`, `warehouse_stock` |
| Activos fijos ligados al CFDI de compra | **Hecho** | `activos_fijos.origen_uuid` |
| Depreciación mensual automática | **Hecho** | póliza `origen='DEPRECIACION'` |
| Motor de pólizas con cuadre | **Hecho** | `journal_entries` + `journal_lines` |
| Asignación de cuentas por empresa | **Hecho** | `accounting_cuentas_fijas` |
| Horas reales por empleado | **Hecho** | `checador_resumen_dia` |
| Lectura de facturas en PDF | **Hecho** | prefactura de proveedores extranjeros |
| Recetas, órdenes, conversiones | **Falta** | — |

### Dos hallazgos que abaratan el trabajo

**`inventory_movements` ya lleva `reference_type` + `reference_id`**, y hoy sólo
usa tres valores (`invoice`, `invoice_cancel`, `migration`). La puerta es
`applyMovement(input)`, que los recibe como parámetros. Una orden de producción
mueve el kardex llamando a esa función con `referenceType: 'production_order'`.
**No se toca el inventario ni se duplica la valuación.**

**`products.internal_unit` existe y está vacío en los 36 productos.** La columna
se pensó para esto y nunca se llenó. Las unidades que sí se usan son claves SAT
—`H87` pieza, `MTR` metro, `XBX` caja—, que es exactamente la base que necesita
la tabla de equivalencias.

### Lo que hay que ampliar

`journal_entries.origen` acepta siete valores:
`MANUAL · CFDI · NOMINA · DEPRECIACION · APERTURA · BANCO · CONTPAQI`.
Falta `PRODUCCION`. Una línea de migración.

---

## 3. Equivalencias: el corazón del motor

Aquí se juega todo. Un tornillo entra por kilos y sale por piezas; una bolsa
entra por kilos, pasa por metros cuadrados y sale por piezas. Si la conversión
falla, **todo lo demás da igual**.

### 3.1 Magnitudes y unidad base

Seis magnitudes. Dentro de cada una, el factor es universal y no se discute.

| Magnitud | Base | Unidades | Factor |
|---|---|---|---|
| MASA | kilogramo `KGM` | gramo `GRM` · tonelada `TNE` · libra `LBR` | 0.001 · 1000 · 0.453592 |
| VOLUMEN | litro `LTR` | mililitro `MLT` · m³ `MTQ` · galón `GLL` | 0.001 · 1000 · 3.785412 |
| LONGITUD | metro `MTR` | cm `CMT` · mm `MMT` · pulgada `INH` | 0.01 · 0.001 · 0.0254 |
| SUPERFICIE | m² `MTK` | cm² `CMK` · pie² `FTK` | 0.0001 · 0.092903 |
| PIEZA | pieza `H87` | — | 1 |
| TIEMPO | hora `HUR` | minuto `MIN` | 0.016667 |

```sql
CREATE TABLE unidades (
  codigo        VARCHAR(8) PRIMARY KEY,   -- clave SAT: KGM, LTR, MTR, H87…
  nombre        TEXT        NOT NULL,
  magnitud      VARCHAR(12) NOT NULL,     -- MASA, VOLUMEN, LONGITUD…
  factor_base   NUMERIC(20,10) NOT NULL,  -- cuántas unidades base vale una
  CHECK (factor_base > 0)
);
```

Es catálogo global, no por empresa: un kilo pesa lo mismo en todas.

### 3.2 Presentaciones: la caja, el millar, el par

Un **par** de zapatos y un **millar** de bolsas no son magnitudes: son formas de
agrupar piezas. Van aparte, y por producto, porque la caja de uno trae 100 y la
de otro 144.

```sql
CREATE TABLE producto_presentaciones (
  id            UUID PRIMARY KEY,
  company_id    UUID NOT NULL,
  product_id    UUID NOT NULL,
  nombre        TEXT NOT NULL,            -- 'Par', 'Millar', 'Caja de 144'
  piezas        NUMERIC(18,6) NOT NULL,   -- 2, 1000, 144
  es_venta      BOOLEAN DEFAULT TRUE,
  CHECK (piezas > 0)
);
```

### 3.3 Conversión entre magnitudes: lo que es propio de cada producto

**De kilos a piezas no se puede convertir en general.** Depende de qué sea.
Un kilo de tornillos del 6 no son las mismas piezas que un kilo del 12. Por eso
el factor vive **en el producto**, con su fuente y su vigencia:

```sql
CREATE TABLE producto_equivalencias (
  id             UUID PRIMARY KEY,
  company_id     UUID NOT NULL,
  product_id     UUID NOT NULL,
  magnitud_de    VARCHAR(12) NOT NULL,     -- MASA
  magnitud_a     VARCHAR(12) NOT NULL,     -- PIEZA
  factor         NUMERIC(20,10) NOT NULL,  -- 0.0035  (kg por pieza)
  descripcion    TEXT,                     -- 'peso de un tornillo 1/4 x 1"'
  fuente         TEXT,                     -- 'pesado en báscula 12/2026, n=50'
  vigente_desde  DATE NOT NULL,
  vigente_hasta  DATE,
  autorizado_por UUID,
  CHECK (factor > 0),
  CHECK (magnitud_de <> magnitud_a)
);
```

Los cuatro tipos que necesitan tus productos:

| Conversión | Se llama | Ejemplo real |
|---|---|---|
| MASA ↔ VOLUMEN | **densidad** | resina 0.92 kg/L |
| MASA ↔ LONGITUD | **peso lineal** | alambre cal. 12 → 0.00617 kg/m |
| MASA ↔ SUPERFICIE | **gramaje** | película 40 µ → 0.0368 kg/m² |
| MASA ↔ PIEZA | **peso unitario** | tornillo → 0.0035 kg/pz |

### 3.4 Tres reglas del motor, no negociables

Son aritmética, no cautela:

1. **Dentro de una magnitud, convierte solo.** kg→g no pregunta nada.
2. **Entre magnitudes, exige el factor del producto.** Si no está, el motor
   **se detiene y lo pide**. No toma el de otro producto ni uno «típico»: dos
   plásticos distintos tienen densidades distintas y el costo saldría mal sin
   que nadie lo note.
3. **Valida el orden de magnitud.** Al capturar un gramaje, el motor calcula el
   peso resultante y lo enseña: *«con este factor, una bolsa de 30×40 pesaría
   8.83 g»*. Un factor equivocado por mil se ve al instante; en una hoja de
   cálculo, no. (Escribiendo este documento me equivoqué justo por mil en el
   gramaje; lo cazó recalcular en voz alta. El motor hace eso siempre.)

---

## 4. Los cuatro casos, con números verificados

### 4.1 Tornillos — masa a pieza en un salto

```
Insumo:  alambre de acero, se compra por KG a $28.00
Factor:  0.0035 kg por tornillo        [MASA → PIEZA]

50 kg ÷ 0.0035 kg/pz        =  14,285.71 piezas teóricas
Producción buena                13,850 piezas
Rebaba recuperable              1.525 kg  (vuelve al almacén a $8/kg)

Materiales   50 kg × $28.00          $1,400.00
Mano de obra  4 h × $85.00           $  340.00
Indirectos    4 h-máq × $62.50       $  250.00
                                     ──────────
Costo acumulado                      $1,990.00
menos recuperable 1.525 kg × $8      $   12.20
                                     ──────────
Costo distribuible                   $1,977.80
÷ 13,850 piezas

COSTO UNITARIO                       $0.142801
```

Comprobación: 0.142801 × 13,850 = $1,977.80. Cuadra al centavo.

> Con seis decimales. Redondear a dos en cada paso desviaría el lote en pesos.

### 4.2 Bolsas plásticas — dos saltos de magnitud

El caso más exigente, y el que justifica la tabla de equivalencias:

```
Insumo:  polietileno en pellet, por KG a $32.00
Factor:  densidad 0.92 g/cm³, calibre 40 micras

1 m² × 0.04 mm = 40 cm³ × 0.92 g/cm³ = 36.8 g   →  GRAMAJE 0.0368 kg/m²
Bolsa 30 × 40 cm, dos caras            =  0.24 m²
Peso por bolsa  0.24 × 0.0368          =  0.008832 kg  (8.83 g)

100 kg ÷ 0.008832           =  11,322 bolsas teóricas
Producción buena (merma de arranque ~5%)  10,750

Materiales  100 kg × $32.00          $3,200.00
Mano de obra  6 h × $85.00           $  510.00
Indirectos    6 h-máq × $95.00       $  570.00
                                     ──────────
Costo distribuible                   $4,280.00
÷ 10,750 bolsas

COSTO UNITARIO                       $0.398140
POR MILLAR                           $398.14
```

La cadena es `KGM → MTK → H87`: masa a superficie por gramaje, superficie a
pieza por el área de la bolsa. **Dos factores, los dos del producto.**

### 4.3 Suelas — el semiterminado

```
Insumo:  hule, por KG a $45.00
Factor:  0.36 kg por par

100 kg ÷ 0.36          =  277.8 pares teóricos
Producción buena          270 pares

Materiales  100 × $45.00             $4,500.00
Mano de obra  8 h × $85.00           $  680.00
Indirectos    8 h-máq × $70.00       $  560.00
                                     ──────────
                                     $5,740.00
÷ 270 pares

COSTO UNITARIO                       $21.2593 por par
```

Las suelas **entran al almacén como producto**. Se pueden vender a otro taller
o consumirse en la siguiente orden. Son las dos cosas a la vez, y el motor no
tiene que elegir.

### 4.4 Zapatos — dos niveles, sin serializar

```
Insumos del par:
  1 par de suela (del lote anterior, a su costo real)  $21.2593
  0.14 m² de piel × $320/m²                            $44.80
  0.035 L de pegamento × $180/L                        $ 6.30

Orden de 270 pares:
  Suelas     270 × $21.2593          $ 5,740.00
  Piel       37.8 m² × $320          $12,096.00
  Pegamento  9.45 L × $180           $ 1,701.00
  Mano de obra  36 h × $95.00        $ 3,420.00
  Indirectos    36 h × $55.00        $ 1,980.00
                                     ───────────
                                     $24,937.00
÷ 264 pares buenos

COSTO UNITARIO                       $94.4583 por par
```

La suela aporta **$21.74 del costo del zapato, el 23%**. Y aquí está la razón
de ser del multinivel ligero: la suela entra **a su costo de fabricación real**,
no al de sus componentes. Sus kilos de hule ya se contaron una vez; volver a
sumarlos sería contar el mismo hule dos veces.

---

## 5. El camino hasta la póliza

### 5.1 La máquina, de la compra al costo unitario

```
① CFDI de compra ──► bóveda XML ──► alta en activos_fijos      [YA FUNCIONA]
                                      moi, tasa_anual, origen_uuid
                                      Póliza: cargo activo / abono proveedor

② Cron mensual ──► depreciación                                 [YA FUNCIONA]
                     Hoy: cargo a GASTO
                     Nuevo: la parte productiva va a PRODUCCIÓN EN PROCESO

③ Tasa por hora-máquina                                               [NUEVO]
     (depreciación + energía + mantenimiento) ÷ horas-máquina NORMALES

④ La orden usa 4 h-máquina ──► 4 × tasa ──► indirecto aplicado        [NUEVO]
```

**Capacidad normal, no real.** Si la máquina puede dar 160 horas al mes y
trabajó 40, dividir entre 40 metería el costo de estar parado dentro del
producto. El costo no absorbido va al resultado del periodo, separado y
visible. El motor lo calcula; la capacidad normal la captura la empresa una vez
por máquina.

### 5.2 La mano de obra

El checador ya sabe que Juan trabajó 8 horas. Falta el eslabón de **en qué**:

```
checador_resumen_dia  ──►  imputación  ──►  resource_usage  ──►  costo
    (8 horas)              (6 h orden A)      (horas × tarifa autorizada)
                           (2 h orden B)
```

Dos caminos; se elige uno al empezar la fase 4:

- **Directo:** el operario marca la orden en el kiosco. Exacto.
- **Por reparto:** las horas del día se reparten entre las órdenes abiertas de
  su área. Más simple, suficiente para un taller con una o dos líneas.

**La tarifa no es el salario**: lleva prestaciones y cargas patronales. Y la
nómina ya generó su póliza con el sueldo, así que producción carga contra una
**cuenta puente** que se concilia cada mes. Hay una pantalla para esa
conciliación desde la fase 6 —si la puente no queda en cero, se ve ahí—.

### 5.3 Los asientos

```
Consumo de material     Cargo  Producción en proceso
                          Abono  Almacén de materias primas

Mano de obra            Cargo  Producción en proceso
                          Abono  Mano de obra aplicada (puente)

Indirectos              Cargo  Producción en proceso
                          Abono  Indirectos aplicados (puente)

Terminación             Cargo  Almacén de terminados
                        Cargo  Almacén de recuperables
                          Abono  Producción en proceso

Capacidad ociosa        Cargo  Costo no absorbido (resultado)
                          Abono  Indirectos aplicados (puente)

Venta                   Cargo  Costo de ventas
                          Abono  Almacén de terminados
```

Las cuentas salen de `accounting_cuentas_fijas`, la pantalla de asignación que
ya usa el resto de NEXO. **Ningún número de cuenta ni agrupador SAT va escrito
en el código**: los pone cada empresa.

---

## 6. Agentes de inteligencia artificial

Seis lugares donde un agente aporta, con una regla común:

> **El agente propone, el motor calcula, la persona autoriza.**
> Ningún agente escribe un costo, una cantidad ni una póliza.

### A1 · Agente de receta
**Dónde:** al crear una ficha técnica.
**Qué hace:** de *«bolsa de 30×40, calibre 40, polietileno»* arma el borrador:
insumos, unidades, área, gramaje estimado, etapas y tiempos típicos.
**Qué no:** no fija precios ni rendimientos. Deja marcado lo que inventó para
que se confirme.
**Reutiliza:** nada nuevo; es una llamada con el catálogo de productos.

### A2 · Agente de equivalencias
**Dónde:** cuando falta un factor de conversión.
**Qué hace:** propone el factor con su razonamiento visible —*«PEBD, densidad
típica 0.91–0.93; a 40 µ el gramaje sale 0.0368 kg/m²»*— y el peso resultante
de una pieza, para que se vea si tiene sentido.
**Qué no:** no lo guarda. Lo captura una persona, que queda como autorizante.
**Este es el de mayor rendimiento:** es el dato que más cuesta conseguir y el
que más tarda en capturarse bien.

### A3 · Agente de lectura de facturas
**Dónde:** al recibir material.
**Qué hace:** del PDF o del XML saca insumo, cantidad, unidad y precio, y los
empareja con el catálogo. Avisa si el proveedor factura en una unidad distinta
de la del inventario —kg contra rollos— y propone la conversión.
**Reutiliza:** el lector de prefacturas que ya existe en NEXO.

### A4 · Agente de desviación
**Dónde:** al cerrar una orden.
**Qué hace:** explica en palabras por qué el costo se movió: *«el unitario subió
8% contra el lote anterior: el alambre subió 5% y la merma pasó de 3% a 4.2%»*.
Separa precio, cantidad, tiempo y rendimiento.
**Qué no:** no corrige nada.

### A5 · Agente de merma
**Dónde:** vigilando los cierres.
**Qué hace:** aprende el patrón de merma de cada receta y avisa cuando un lote
se sale: *«esta orden declaró 9% de merma; los últimos doce lotes estuvieron
entre 2.8% y 4.1%»*. Es la señal temprana de material que se está yendo por
otro lado.

### A6 · Agente de precio y margen
**Dónde:** al cotizar.
**Qué hace:** con el costo real calcula el precio para un margen objetivo,
distingue margen sobre venta de recargo sobre costo, y avisa si el precio de
lista quedó por debajo del costo.
**Qué no:** **no cambia precios.** Sugiere.

### Lo que registra cada agente
Toda propuesta guarda modelo, versión, fecha, qué se propuso, qué aceptó la
persona y qué cambió. Dentro de un año, cuando un costo se cuestione, se podrá
ver si el factor lo puso un agente o una báscula.

---

## 7. Modelo de datos

```
CATÁLOGO
  unidades                      global, claves SAT
  producto_presentaciones       par, millar, caja
  producto_equivalencias        densidad, gramaje, peso lineal, peso unitario
  centros_costo                 línea, taller, máquina
  recursos                      operario / máquina, con capacidad normal
  tarifas_recurso               $/hora, vigencia, autorización

RECETA
  recetas                       cabecera: producto, lote estándar
  receta_versiones              vigencia, autor, autorización
  receta_insumos                qué lleva y cuánto, en su unidad
  receta_salidas                principal, subproductos, recuperables
  receta_operaciones            etapas, tiempos, recursos

ORDEN
  ordenes_produccion            folio, receta/versión, cantidad, estado
  orden_reservas                compromete sin descontar
  orden_consumos                salidas reales      → applyMovement
  orden_recursos                horas de gente y máquina
  orden_salidas                 buenas, subproductos, recuperables, merma
  orden_costos                  foto del costo al cerrar

ENLACE
  produccion_polizas            orden ↔ journal_entry, idempotente
```

Todas con `company_id`, usuario, fechas y estado. Cantidades e importes con
decimal de precisión suficiente.

**Estados de la orden:** borrador → autorizada → liberada → en proceso →
terminada (parcial o total) → cerrada. Y cancelada desde cualquiera antes de
cerrada. Lo contabilizado **no se borra**: se reversa con póliza ligada.

---

## 8. Garantías del motor

Lo que el motor asegura por diseño, cada una con su prueba:

| # | Garantía | Cómo |
|---|---|---|
| G1 | Una conversión entre magnitudes **nunca se inventa** | Sin factor del producto, el motor se detiene y lo pide |
| G2 | El gasto de nómina **no se duplica** | Cuentas puente + pantalla de conciliación mensual |
| G3 | El costo de estar parado **no entra al inventario** | Capacidad normal; el no absorbido va al resultado |
| G4 | La merma normal encarece; la anormal **sale** | Dos tratamientos distintos, con autorización |
| G5 | Un semiterminado **no se cuenta dos veces** | Entra a su costo de fabricación, no al de sus insumos |
| G6 | Reintentar **no duplica** movimientos ni pólizas | Idempotencia por evento en `produccion_polizas` |
| G7 | Dos órdenes **no consumen el mismo stock** | Reserva + bloqueo, como ya hace el kardex |
| G8 | Una factura que llega tarde **no cambia un cierre a escondidas** | Se avisa, se ajusta por diferencia y queda documentado |
| G9 | Los centavos **cuadran** | Seis decimales internos; el redondeo final se reparte |
| G10 | Una empresa **no ve** datos de otra | `company_id` en todas las tablas |

---

## 9. Fases

| # | Fase | Entrega | Toca inventarios | Toca contabilidad |
|---|---|---|---|---|
| 1 | **Unidades y equivalencias** | Catálogo, presentaciones, factores por producto, validador de orden de magnitud. Agente A2 | No | No |
| 2 | **Recetas y simulador** | Fichas versionadas; costo teórico de un lote | No | No |
| 3 | **Centros de costo y tarifas** | Recursos, capacidad normal, tarifas vigentes | No | No |
| 4 | **Órdenes y consumos** | Orden, reserva, consumo, devolución, vía `applyMovement` | **Sí** | No |
| 5 | **Mano de obra e indirectos** | Puente checador → orden; reparto; costo no absorbido | Sí | No |
| 6 | **Costeo y cierre** | Costo unitario, subproductos, mermas, parciales. Agentes A4 y A5 | Sí | No |
| 7 | **Contabilización** | `origen='PRODUCCION'`, conciliación de puentes | Sí | **Sí** |
| 8 | **Piloto** | Una empresa, un producto, un mes, cuadrado a mano | — | — |

**Las fases 1 a 3 no tocan nada vivo.** Se pueden hacer enseguida y ya dan
valor: un simulador que dice cuánto costaría un lote antes de fabricarlo.

El orden tiene una razón: **las equivalencias van primero** porque todo lo demás
las usa. Una receta sin conversiones fiables es una receta que no se puede
costear.

---

## 10. Criterios de aceptación

Medibles, para el piloto:

1. 50 kg de alambre a 0.0035 kg/pz dan 14,285.71 piezas teóricas, y el unitario
   de 13,850 buenas con $1,977.80 distribuibles es $0.142801.
2. 100 kg de pellet a 40 µ dan 8.83 g por bolsa de 30×40 y 11,322 teóricas.
3. Capturar un gramaje mil veces mayor **se ve antes de guardar**, porque el
   motor enseña el peso resultante.
4. Un producto sin factor MASA→PIEZA **no deja liberar** una orden que lo exige.
5. La suela entra al zapato a $21.2593, y los kilos de hule **no aparecen** en
   el desglose del zapato.
6. Cerrar una orden dos veces genera **una** póliza.
7. La cuenta puente de mano de obra queda en **cero** tras conciliar el mes.
8. Las unidades buenas × costo unitario = costo distribuible, **al centavo**.
9. Un usuario de una empresa no ve órdenes de otra.
10. Kardex, producción en proceso, terminados y balanza **concilian**.

---

## 11. Fuera de alcance, a propósito

- Serialización por pieza y número de serie.
- Planeación de capacidad, secuenciación y MRP.
- Costo estándar con variaciones —primero costo real, calibrado con lotes de
  verdad—.
- Árboles de más de tres niveles.
- Mantenimiento predictivo.

Nada de esto se cierra para siempre: el modelo lo admite después. Pero meterlo
en la primera vuelta retrasaría lo que de verdad hace falta, que es saber cuánto
cuesta un tornillo.

---

**Resultado esperado:** que una empresa capture *«voy a producir 13,850
tornillos»*, el sistema le pida lo que forma ese tornillo, lo descuente del
almacén, le sume las horas de su gente y de sus máquinas, y le entregue un costo
unitario defendible y su póliza — sin capturar nada dos veces.
