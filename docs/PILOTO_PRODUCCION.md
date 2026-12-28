# Piloto de Producción (fase 8)

> «Una empresa, un producto, un mes, cuadrado a mano.» — `docs/PRODUCCION_Y_COSTOS.md`, §9.

Lo que NEXO ya trae para correr el piloto, cómo correrlo con una empresa real, y
qué prueba cubre cada criterio de aceptación del plan (§10).

**Estado al 27/12/2026:** el piloto está **ensayado** de punta a punta con datos
inventados en la base local (`scripts/ensayo/piloto.ts`, 29 comprobaciones). El
piloto con una **empresa real** no se ha corrido: necesita una empresa que
fabrique, su catálogo y un mes completo de operación. Eso lo decide y lo hace el
usuario; Claude no tiene acceso a la base de producción.

---

## 1. Qué hay para cuadrar a mano

**Producción → Contabilización → Papel de trabajo (Excel).** Un libro del mes con
nueve hojas. Junto a cada cifra que NEXO guardó hay una columna «a mano» que es una
**fórmula de Excel** sobre los datos de origen, y una «Diferencia» que debe dar cero.

| Hoja | Qué recalcula a mano |
|---|---|
| Léeme | Cómo usarlo y los seis cuadres sugeridos |
| Órdenes | costo real = material + mano de obra + máquina + energía; distribuible; unitario; real − entradas − merma anormal − variación = 0 |
| Material | cada insumo de cada orden contra el kardex |
| Mano de obra | horas × tarifa = importe, día por día |
| Entregas | cantidad × unitario = costo (± un centavo por entrada) |
| Pólizas | cargos = abonos, renglón por renglón |
| Puentes | real − aplicado = no absorbido; saldo al cierre |
| Kardex | ventas − devoluciones de lo fabricado = costo de ventas |
| Cuadre | póliza = orden = kardex por orden; producción en proceso en cero |

**Revisión de cierres (agentes A4 y A5).** Producción → Órdenes → «Revisión de
cierres» y, en cada orden cerrada, el panel «Revisión del cierre»: por qué se movió
el unitario contra el lote anterior de la receta (precio y consumo de cada insumo,
mano de obra, máquina, subproductos, merma anormal; los factores suman exacto el
cambio) y si la merma se salió de los últimos doce lotes. Es aritmética, sin modelo
de lenguaje: explica y avisa, no cambia nada.

## 2. Cómo correr el piloto con una empresa real

1. **Elegir** una empresa que fabrique, **un** producto con receta sencilla y **un**
   mes completo que todavía no se haya declarado.
2. **Super Admin → Empresas:** marcarle el módulo «Producción».
3. **Contabilidad → Asignación de cuentas → Producción:** sus once cuentas (de su
   catálogo; NEXO no trae ninguna).
4. Capturar en orden (ver `docs/MAPA_PRODUCCION.pdf`, «El orden para la primera
   vez»): productos, energía, centros y recursos con tarifas, la persona ligada a su
   trabajador, la receta autorizada con su merma normal.
5. Durante el mes: órdenes, consumos, checador, reparto de horas, entregas, cierre.
6. Con el mes terminado: Contabilización → Costo de ventas → Contabilizar; Puentes
   del mes → Saldar los dos; Cuadre.
7. **Bajar el papel de trabajo** y cuadrar a mano los seis puntos del Léeme. Llevar
   el mismo mes en una hoja propia (sin NEXO) y compararla contra el papel.
8. Anotar cada diferencia en `docs/ERRORES_Y_SOLUCIONES.md` con su orden, insumo o día.

El piloto se da por bueno cuando las «Diferencia» del papel dan cero, los seis
cuadres cierran, y la hoja propia del contador coincide con NEXO.

## 3. Los catorce criterios de aceptación y su prueba

| # | Criterio (§10 del plan) | Dónde se prueba |
|---|---|---|
| 1 | 50 kg a 0.0035 kg/pz = 14,285.71; 13,850 buenas con $1,977.80 → $0.142801 | `cierre.test.ts`, `costeo.test.ts` |
| 2 | 100 kg de pellet a 40 µ → 8.83 g por bolsa, 11,322 teóricas | `unidades.test.ts` |
| 3 | Un gramaje mil veces mayor se ve antes de guardar | `unidades.test.ts`, `unidades.service.test.ts`, ensayo `unidades.ts` |
| 4 | Sin factor MASA→PIEZA no se libera la orden | `unidades.service.test.ts`, `recetas.service.test.ts`, ensayo `ordenes.ts` |
| 5 | La suela entra al zapato a $21.2593 sin los kilos de hule | `costeo.test.ts` |
| 6 | Cerrar dos veces = una póliza | ensayo `contabilidad-produccion.ts` (también a la vez) |
| 7 | El puente de mano de obra queda en cero al conciliar | `contabilidad.test.ts`, ensayos `contabilidad-produccion.ts` y `piloto.ts` |
| 8 | Buenas × unitario = distribuible, al centavo | `cierre.test.ts` (1,000 combinaciones al azar) |
| 9 | Una empresa no ve órdenes de otra | `ordenes.service.test.ts`, `conversion.service.test.ts`, ensayos (sección Aislamiento) |
| 10 | Kardex, producción en proceso, terminados y balanza concilian | ensayos `contabilidad-produccion.ts` y `piloto.ts` (papel de trabajo evaluado) |
| 11 | Un litro de LP = 6.9150 kWh y se compara con el eléctrico | `energia.test.ts`, `recursos.service.test.ts`, ensayo `recursos.ts` |
| 12 | La demanda va por kW, no por kWh: $281.31 → $341.38; $3,417 ociosos | `energia.test.ts` |
| 13 | El factor 1.3548 se enseña y no se aplica hasta que alguien decide | `energia.test.ts`, ensayo `recursos.ts` |
| 14 | Una factura del 15 al 15 se prorratea por días | `energia.test.ts`, ensayo `recursos.ts` |

## 4. Los ensayos, todos juntos

Desde `backend/`, con la base local en UTC como el servidor:

```
PGOPTIONS="-c TimeZone=UTC" TS_NODE_TRANSPILE_ONLY=true npx ts-node scripts/ensayo/<nombre>.ts
```

`unidades`, `recetas`, `recursos`, `ordenes`, `conversion`, `cierre`,
`contabilidad-produccion`, `piloto`. Cada uno borra lo que crea.
