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

### 3.5 Energía: la magnitud que faltaba

La energía **no es un indirecto más**. En una extrusora de bolsas pesa más que
la mano de obra, se compra en unidades que no son las que se consumen, y su
factura no es proporcional a lo que produces. Necesita tratamiento propio.

#### Séptima magnitud

| Magnitud | Base | Unidades | Factor |
|---|---|---|---|
| ENERGÍA | kilowatt-hora `KWH` | MJ `MJ` · kcal `KCL` · BTU `BTU` · GJ `GJ` | 0.277778 · 0.001163 · 0.000293 · 277.778 |

Y una unidad de potencia aparte, porque las placas de las máquinas vienen en
caballos: **1 HP = 0.746 kW**.

#### Las fuentes, y cómo se compran contra cómo se consumen

Aquí está el punto: **ninguna se compra en la unidad en que se consume.**

| Fuente | Se compra por | Se consume como | Conversión necesaria |
|---|---|---|---|
| Electricidad | kWh **y kW de demanda** | kWh | directa, pero ver abajo |
| Gas LP | **litro** (o kg) | energía térmica | densidad **y** poder calorífico |
| Gas natural | m³ o GJ | energía térmica | poder calorífico |
| Diésel | litro | energía térmica | densidad y poder calorífico |
| Leña / carbón | kg o costal | energía térmica | poder calorífico (muy variable) |
| Vapor | se genera | kg de vapor | del combustible de la caldera |
| Aire comprimido | se genera | m³ | de los kWh del compresor |
| Agua de proceso | m³ | m³ o litros | directa |

Valores físicos de referencia —**la empresa confirma los suyos con su
proveedor**, porque la mezcla del LP y la humedad de la leña cambian el poder
calorífico—:

```
1 kWh = 3.6 MJ

Gas LP      0.54 kg/L   ·  46.1 MJ/kg  =  12.8056 kWh/kg
            1 litro de LP ≈ 6.9150 kWh térmicos
Diésel      0.832 kg/L  ·  45.5 MJ/kg  =  12.6389 kWh/kg
            1 litro de diésel ≈ 10.5156 kWh térmicos
```

Con eso se puede comparar lo que antes no se comparaba:

```
Gas LP a $14.50/L  →  $2.0969 por kWh térmico
Electricidad       →  $2.4500 por kWh

El LP sale 1.17 veces más barato por unidad de energía.
```

**Esa comparación es una decisión de negocio**, y hoy ninguna empresa pequeña la
tiene a la mano porque compra litros y paga kilowatts.

#### El problema de la factura eléctrica

La factura **no es proporcional al consumo**. Lleva dos cargos distintos:

```
Energía   4,200 kWh × $2.45  =  $10,290.00    ← depende de cuánto produces
Demanda      38 kW  × $95    =  $ 3,610.00    ← depende de cuánto prendes a la vez
                                 ───────────
                                 $13,900.00

La demanda es el 26% de la factura.
```

Repartir todo por kWh —lo fácil— distorsiona. Para un lote de 85 kWh que ocupó
6 de las 160 horas normales de una máquina de 37.3710 kW instalados:

```
(1) Todo por kWh:     85/4,200 × $13,900            =  $281.31
(2) Separado:
      energía         85/4,200 × $10,290            =  $208.25
      demanda   $3,610 × (37.3710/38) × (6/160)     =  $133.13
                                                       ────────
                                                       $341.38

Diferencia: $60.07 por lote — separar lo SUBE un 21%
```

**Separar no abarata el lote: lo encarece.** Esa máquina es casi toda la demanda
contratada —37.37 de 38 kW— y sólo produjo 6 de 160 horas. Lo que no le tocó al
lote tampoco desaparece: los $3,417 restantes de su demanda son **capacidad
ociosa** y van al resultado del periodo, no al inventario (G3).

> **Corrección.** Un borrador de este documento dividía los kW instalados entre
> el **precio** por kW (`37.38/95`) en vez de entre los **kW facturados**
> (`37.3710/38`). Dividir kilowatts entre pesos-por-kilowatt no da una
> proporción. Las cifras de arriba son las recalculadas; está documentado en
> `docs/ERRORES_Y_SOLUCIONES.md` #173 y fijado en `energia.test.ts`.
>
> Los 30 HP de la extrusora son **22.3710 kW** con el factor del catálogo
> (0.745699872), no 22.38, que sale de redondear a 0.746.

La demanda se reparte por **capacidad instalada y horas normales**, no por
consumo: es el costo de tener la máquina conectada, no de usarla. Por eso se
comporta como un costo fijo y entra en la misma regla de capacidad normal que
la depreciación.

#### Medir sin submedidores

Casi ningún taller tiene medidor por máquina. Dos formas de estimar, y **no dan
lo mismo**:

```
(a) Placa × factor de carga × horas
    30 HP = 22.3710 kW + 15 kW de resistencias = 37.3710 kW
    × 0.70 de carga × 6 h  =  156.9582 kWh

(b) Consumo específico × cantidad procesada
    0.85 kWh/kg × 100 kg   =   85.0000 kWh

Difieren 71.96 kWh — el 85%.
```

La placa es el máximo: una extrusora calienta fuerte al arrancar y luego sólo
mantiene. Aplicar el factor de carga a todo sobreestima.

**Regla:** para procesos continuos —extrusión, inyección, horneado— se usa el
**consumo específico** (kWh por kg procesado), que es como la industria lo mide
y como viene en la ficha de la máquina. Para procesos intermitentes
—troquelado, costura— se usa placa × factor de carga × horas.

#### Conciliación: lo que cierra el círculo

La suma de lo estimado nunca da la factura, y la diferencia tiene nombre:

```
Suma estimada de las máquinas     3,100 kWh
Factura del mes                   4,200 kWh
                                  ──────────
Diferencia                        1,100 kWh
     = alumbrado, oficina, aire acondicionado,
       compresor en vacío, máquinas encendidas sin producir

     35.48% más de lo estimado   (1,100 / 3,100)
     26.19% de la factura        (1,100 / 4,200)
```

**Los dos porcentajes son ciertos y contestan preguntas distintas.** Quien mira
el recibo piensa en el 26%; quien revisa si las estimaciones sirven necesita el
35%. El motor devuelve los dos con nombre, porque llamar «la diferencia» a uno
solo invita a leer el que no es.

Esa diferencia **no se reparte toda a los productos**. Se separa:

- Lo que es de planta —alumbrado de nave, compresor— entra a los indirectos.
- Lo que es de oficina y ventas **va al gasto**, no al inventario.
- Lo que es máquina encendida sin producir es **capacidad ociosa**, y va al
  resultado del periodo como el resto del costo no absorbido.

El motor enseña el factor de ajuste (aquí 1.3548) y **pide decidir cómo se
parte** la diferencia. No la reparte solo: un 26% repartido a ciegas infla el
costo de todo lo que se fabricó ese mes.

#### El desfase de fechas

El periodo de la factura casi nunca coincide con el mes contable: CFE factura
del 15 al 15, o en fechas que se mueven. El costo de producción es mensual.

El motor **prorratea por días** entre los meses que toca la factura, y guarda
una tarifa provisional para poder costear órdenes antes de que llegue el
recibo. Cuando llega, se ajusta por diferencia —igual que una compra que llega
tarde (garantía G8)—.

#### Insumos de proceso que no van en el producto

Se consumen al fabricar y no forman parte de lo que sale:

| Insumo | Ejemplo | Tratamiento |
|---|---|---|
| Agua de proceso | enfriar la extrusora | medible → directo |
| Desmoldante | inyección de suelas | medible por lote → directo |
| Lubricante, refrigerante | troqueladora | por mantenimiento → indirecto |
| Solvente de limpieza | cambio de color | por evento → indirecto |
| Consumibles | guantes, trapos, lijas | indirecto |
| Herramienta de desgaste | brocas, cuchillas, moldes | por vida útil en piezas → indirecto |

**La regla es la misma que para todo:** si se puede medir por lote sin
inventarse nada, es directo. Si no, es indirecto con una base documentada.

La herramienta de desgaste merece mención aparte: un molde de suelas dura unas
50,000 inyecciones. Su costo se reparte entre esas piezas, no se carga al lote
que lo estrenó. Eso lo trata `recursos` con vida útil en piezas en vez de horas.

#### Lo que esto añade al modelo

```sql
fuentes_energia        electricidad, LP, gas natural, diésel, leña, vapor…
energia_tarifas        $/unidad, cargo por demanda, vigencia, por empresa
energia_consumos       factura del periodo: cantidad, importe, fechas reales
recurso_consumo_energia  por recurso: específico (kWh/kg) o placa + factor
energia_conciliacion   estimado vs factura, factor, y cómo se partió
```

Y dos campos en `recursos`: `potencia_kw` y `vida_util_piezas`.

#### Lo que la energía cambia en los casos

```
BOLSAS (lo que más pesa)
  85 kWh × $2.80 = $238.00 por lote de 100 kg
  → $0.022140 por bolsa  ·  $22.14 el millar
  Es el 6% del costo, y más que la mitad de todos los indirectos.

SUELAS
  Inyección de hule: calentamiento con resistencias o LP.
  Si es LP, el costo cambia con el precio del gas, no con el de la luz.

TORNILLOS
  Troquelado: proceso intermitente, poca energía.
  Aquí pesa más la herramienta de desgaste —los dados— que la luz.

ZAPATOS
  Pegado y costura: energía casi irrelevante.
  El horno de activación de pegamento es la excepción.
```

**Conclusión de diseño:** la energía entra como **recurso costeable**, igual que
una máquina o un operario — no como una línea más del cajón de indirectos.
Cada receta declara qué energía consume y en qué unidad, y el motor la convierte,
la valúa y la concilia con la factura.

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

Dos caminos. **Decidido el 27/12/2026: por reparto.**

- ~~**Directo:** el operario marca la orden en el kiosco.~~ No se hizo; el kiosco no cambia.
- **Por reparto (el elegido):** las horas de cada persona, sacadas de las checadas
  crudas (`checador_evento`; `checador_resumen_dia` no lo llena nadie, ERRORES #191),
  se reparten entre las órdenes EN PROCESO de su centro, en proporción a los minutos
  de gente que su receta pide en ese centro. El supervisor corrige y aplica; al
  aplicar se fotografía la tarifa de cada día. Un día de una persona se reparte una
  sola vez (candado `reparto_dias_aplicados`); para cambiarlo se anula.

**Las horas de máquina son sólo estándar** (decidido el mismo día): minutos de la
receta × escala de la orden, con la tarifa vigente el día en que la orden empezó.
La energía de la máquina sale de su consumo declarado; si además la tarifa trae
energía por hora, ésa se quita para no cobrarla dos veces.

**La tarifa no es el salario**: lleva prestaciones y cargas patronales. Y la
nómina ya generó su póliza con el sueldo, así que producción carga contra una
**cuenta puente** que se concilia cada mes. La pantalla de esa conciliación
llega con la póliza, en la fase 7 —si la puente no queda en cero, se verá ahí—.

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

### A6 · Agente de energía
**Dónde:** al conciliar la factura del mes.
**Qué hace:** compara lo estimado contra lo facturado, propone cómo partir la
diferencia —planta, oficina, ociosa— con su razonamiento, y avisa cuando el
consumo específico de una máquina se desvía de su patrón: *«la extrusora pasó
de 0.85 a 1.12 kWh/kg; suele ser resistencia degradada o material húmedo»*.
También convierte entre fuentes: *«a los precios de este mes, el LP sale 17%
más barato por kWh que la electricidad»*.
**Qué no:** no reparte la diferencia ni cambia una tarifa.

### A7 · Agente de precio y margen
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
  recursos                      operario / máquina, con capacidad normal,
                                potencia_kw y vida_util_piezas
  tarifas_recurso               $/hora, vigencia, autorización
  fuentes_energia               electricidad, LP, gas natural, diésel, leña…
  energia_tarifas               $/unidad y cargo por demanda, vigencia
  energia_consumos              la factura: cantidad, importe, fechas reales
  recurso_consumo_energia       específico (kWh/kg) o placa + factor de carga
  energia_conciliacion          estimado vs factura, factor y cómo se partió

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
| G11 | El cargo por **demanda** no se reparte por consumo | Va por capacidad instalada y horas normales |
| G12 | La diferencia entre lo estimado y la factura **no se reparte a ciegas** | El motor la enseña y pide cómo partirla |
| G13 | La energía de **oficina y ventas** no entra al inventario | Se separa en la conciliación; va al gasto |
| G14 | Una factura que cubre dos meses **se prorratea por días** | Tarifa provisional y ajuste al llegar el recibo |

---

## 9. Fases

| # | Fase | Entrega | Toca inventarios | Toca contabilidad | Estado |
|---|---|---|---|---|---|
| 1 | **Unidades y equivalencias** | Catálogo, presentaciones, factores por producto, validador de orden de magnitud. Agente A2 | No | No | Hecha |
| 2 | **Recetas y simulador** | Fichas versionadas; costo teórico de un lote | No | No | Hecha |
| 3 | **Centros de costo, recursos y energía** | Recursos con potencia y vida útil, capacidad normal, tarifas, fuentes de energía y su conciliación. Agente A6 | No | No | Hecha |
| 4 | **Órdenes y consumos** | Orden, reserva, consumo, devolución, vía `applyMovement` | **Sí** | No | Hecha: la orden llega hasta EN PROCESO |
| 5 | **Mano de obra, energía e indirectos** | Puente checador → orden; consumo de energía por orden; reparto; costo no absorbido | Sí | No | Hecha: reparto del checador, máquina y energía estándar, capacidad del mes |
| 6 | **Costeo y cierre** | Costo unitario, subproductos, mermas, parciales. Agentes A4 y A5 | Sí | No | Hecha: entregas parciales al estándar, ajuste al cierre, merma con tolerancia, foto del costo. A4 y A5 hechos en la fase 8 (sin modelo de lenguaje) |
| 7 | **Contabilización** | `origen='PRODUCCION'`, conciliación de puentes | Sí | **Sí** | Hecha: una póliza por orden al cerrar, costo de ventas de lo fabricado, puentes saldados cada mes, cuadre |
| 8 | **Piloto** | Una empresa, un producto, un mes, cuadrado a mano | — | — | Lista y ensayada: papel de trabajo con fórmulas, revisión de cierres (A4/A5), ensayo `piloto.ts`. **Falta correrlo con una empresa real** (`docs/PILOTO_PRODUCCION.md`) |

### 9.1 Lo que se decidió en la fase 6 (27/12/2026)

- **Producción es un módulo contratable aparte** (`produccion`), con ocho
  capacidades finas: catálogos, recetas, autorizar, órdenes, consumir, mano de
  obra, cerrar y **costos**. No todos los clientes fabrican: quien no lo tiene no
  ve el menú ni llama a las rutas. **Unidades y equivalencias se quedó en
  Productos**, porque vender por kilo o por caja no es fabricar.
- **Ver costos es una habilidad aparte** (`produccion:costos`), y no la hereda un
  MANAGER. Sin ella, el servidor **quita** los importes de la respuesta
  (cabecera `X-Costos-Ocultos: 1`) y la pantalla enseña «—», nunca $0.00.
- **Entregas parciales al costo estándar** (materiales del simulador + mano de
  obra estándar del centro + máquina y energía − lo que se recupera). El estándar
  se fija en la orden con la primera entrega.
- **Ajuste al cierre.** El real se calcula al cerrar: material neto + mano de obra
  aplicada + máquina + energía − subproductos − merma anormal = distribuible. El
  último lote absorbe la diferencia contra lo que ya entró; si no la puede
  absorber, entra en cero y el resto queda como **variación del periodo**.
- **La merma normal es una tolerancia de la receta** (`merma_normal_pct`, % de lo
  procesado). Lo que pase de ahí es merma anormal: va al resultado, no al
  producto, y **exige motivo** para cerrar.
- Estados nuevos: EN PROCESO → **TERMINADA** (libera lo apartado; aún se puede
  devolver material o reanudar) → **CERRADA** (costo fijo, foto en
  `orden_costos`, ya no se mueve). Cerrar dos veces devuelve la misma foto.
- No se cierra con un reparto de mano de obra PROPUESTO que toque la orden, ni
  con la conversión incompleta.

### 9.2 Lo que se decidió en la fase 7 (27/12/2026)

- **Una póliza por orden, al cerrarla** (`origen='PRODUCCION'`, `origen_uuid`
  `PROD-OP:<orden>`). Lleva todo lo de la orden y producción en proceso queda en
  cero. Consecuencia: mientras la orden no se cierra, la contabilidad no ve el
  material sacado; el kardex sí. La pestaña Cuadre enseña esa diferencia esperada.
- La póliza va **después** de la transacción del cierre y no lo puede tumbar: sin
  cuentas, o con el mes cerrado, la orden se cierra y la póliza espera.
- **Costo de ventas sólo de lo fabricado** (lo que sale de una receta o de una
  orden), una póliza por **mes terminado** (`PROD-CV-AAAA-MM`): el kardex de un
  mes pasado ya no cambia, así que no hay que reversar.
- **Los puentes se saldan cada mes** (`PROD-CONC-MO|IND-AAAA-MM`) contra la cuenta
  de gasto que elija la empresa. Se salda el saldo ACUMULADO al cierre del mes,
  así que lo contabilizado tarde en un mes ya saldado lo recoge el siguiente. Lo
  no absorbido se queda en el gasto. No hay asiento aparte de capacidad ociosa.
- Diez papeles (once desde la fase 8) en `accounting_cuentas_fijas` (`PROD_MP`, `PROD_PEP`, `PROD_TERM`,
  `PROD_MO_APL`, `PROD_IND_APL`, `PROD_MERMA`, `PROD_VARIACION`,
  `PROD_COSTO_VENTA`, `PROD_MO_GASTO`, `PROD_IND_GASTO`). La depreciación de las
  máquinas productivas se sigue cargando a gasto; al saldar el puente de
  indirectos se le resta lo que pasó al producto.

### 9.3 Lo que se hizo en la fase 8 (27/12/2026)

- **Papel de trabajo del piloto** (Producción → Contabilización → «Papel de
  trabajo»): Excel del mes con cada cifra de NEXO junto a su fórmula a mano y una
  «Diferencia» que debe dar cero. Guía y matriz de criterios en
  `docs/PILOTO_PRODUCCION.md`.
- **A4 y A5 sin modelo de lenguaje.** NEXO no tiene uno configurado y no hace falta:
  la desviación se parte por sustitución en cadena (precio y consumo de cada
  insumo, mano de obra, máquina y energía, subproductos, merma anormal), y los
  factores suman exacto el cambio del unitario. La merma se compara contra los
  últimos doce lotes; con menos de tres no hay patrón. Ninguno escribe nada.
- **Salidas de terminados que no son venta** (ajuste, merma de almacén, robo,
  dañado) y entradas por ajuste: van en la póliza mensual del costo de ventas,
  contra un papel nuevo, `PROD_AJUSTE_TERM`.
- Pestaña **Producción** en el hub de Pólizas (sólo si la empresa tiene el módulo).
- El piloto **con una empresa real** queda para el usuario.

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
11. Un litro de gas LP vale 6.9150 kWh térmicos, y el motor lo compara con el
    kWh eléctrico del mes.
12. El cargo por demanda de la factura **no** se reparte por kWh, sino por kW
    instalados entre kW **facturados** y horas normales: separar los dos cargos
    sube el costo del lote de $281.31 a $341.38 —un 21%— y deja $3,417 de
    demanda como capacidad ociosa, fuera del inventario.
13. La suma de consumos estimados contra la factura enseña el factor (1.3548 en
    el ejemplo) y **no se aplica hasta que alguien decide** cómo partir la
    diferencia.
14. Una factura que cubre del 15 al 15 se prorratea por días entre los dos
    meses.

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
