# El ABC del módulo de Producción — con un frasco de vidrio y una lata de aluminio

**Para qué sirve este documento.** Para entender Producción de NEXO de punta a punta y poder
probarlo: primero el **ABC** (qué es cada cosa), después **dos ejemplos completos**, paso 1 al paso
final (un frasco de vidrio y una lata de aluminio), y al final **el guion de pruebas** con lo que debe
salir en cada una.

> **Todas las cifras de los ejemplos (precios, pesos, minutos, tarifas) son de PRÁCTICA, inventadas
> para aprender.** No son cifras de ninguna empresa ni de ninguna planta real. Lo que sí viene de
> fuentes públicas es **cómo se fabrica** cada producto (las etapas) y el orden de magnitud de la
> energía del horno de vidrio; las fuentes están al final.

Se practica en la **empresa demo** (`docs/DEMO_PRODUCCION.md`): `node scripts/demo-produccion.js crear`
en el Web Shell de Render, servicio de desarrollo.

---

## Parte 1 — El ABC

### A. Las piezas (qué es cada cosa)

| Pieza | Qué es | En el frasco | En la lata |
|---|---|---|---|
| **Materia prima** | Lo que se compra y se consume | Arena sílica, carbonato de sodio, caliza, calcín | Bobina de aluminio, barnices, tinta |
| **Producto terminado** | Lo que se vende | Frasco de 250 ml | Lata de 355 ml, tapa |
| **Semiterminado** | Lo que se fabrica y luego se consume en otra orden (o se vende) | — | La tapa, si se arma un «juego» lata + tapa |
| **Receta** | Qué lleva un producto y qué sale, **para un lote base** | Para 12,000 frascos | Para 100,000 latas |
| **Versión** | Una receta autorizada **no se edita**: se saca otra versión | Si cambia la mezcla, versión 2 | Si cambia el calibre, versión 2 |
| **Lote base** | La cantidad sobre la que se escriben los materiales | 12,000 piezas | 100,000 piezas |
| **Etapa** | Un paso del proceso: en qué **centro**, con qué **recurso** y cuántos **minutos** | Fusión, formado, recocido… | Copa, formado, decorado… |
| **Centro de costo** | El área donde se hace la etapa | «Hornos», «Formado» | «Prensas», «Decorado» |
| **Recurso** | La máquina o la persona, con su **tarifa por hora** y su **consumo de energía** | Horno, máquina IS | Bodymaker, decoradora |
| **Energía** | Luz, gas y combustibles, **todo llevado a kWh** | Gas natural del horno | Gas de hornos de curado, luz de prensas |
| **Salidas** | Lo que sale además del producto: **subproducto** (se vende) o **recuperable** (rebaba, recorte; su valor resta del costo) | Calcín interno (frascos rechazados que vuelven al horno) | Retazo de aluminio (recorte y esqueleto) |
| **Merma normal** | El % de pérdida que se espera; encarece las piezas buenas. Lo que pase de ahí es **anormal** y sale al resultado | Rechazo en inspección | Latas rechazadas por cámara |
| **Orden de producción** | «Voy a fabricar N piezas con esta versión de receta» | 12,000 frascos | 100,000 latas |

### B. El camino de una orden

```
BORRADOR ──Autorizar──▶ AUTORIZADA ──Liberar y apartar el material──▶ LIBERADA
   ──Sacar del almacén──▶ EN PROCESO ──Entregar al almacén (buenas, merma, recuperable)──▶
   ──Terminar la orden──▶ TERMINADA ──Calcular el cierre / Cerrar y fijar el costo──▶ CERRADA
                                                                        └──▶ su PÓLIZA
```

- **Liberar** aparta el material: otra orden ya no lo puede usar (dos órdenes no consumen el mismo
  stock). «Lo que pasaría al liberar» enseña antes si falta algo.
- **Sacar del almacén** baja la existencia (se ve en Kardex). **Devolver al almacén** regresa lo que
  sobró.
- **Entregar al almacén** mete las piezas buenas al almacén de terminados, captura la merma y las
  salidas (recuperables, subproductos).
- **Calcular el cierre** enseña «Así quedaría el cierre» sin grabar nada; **Cerrar y fijar el costo**
  lo graba y hace **una póliza por orden**.

### C. Cómo se arma el costo

```
  Material (lo que salió del almacén, a su costo)
+ Mano de obra   (horas de la gente × su tarifa)           ← del Checador, repartidas en «Mano de obra»
+ Máquina        (minutos de la etapa × tarifa por hora)
+ Energía        (kWh de la máquina × precio del kWh)
− Recuperables y subproductos (a su valor)
= Costo de la orden  ÷ piezas buenas = COSTO UNITARIO
```

Reglas que el motor no rompe:

1. **Una conversión entre magnitudes nunca se inventa.** Si compras la bobina por kilo y la receta
   pide piezas, el factor lo pones tú en «Unidades y equivalencias»; sin él, el motor se detiene.
2. **La merma normal encarece; la anormal sale** al resultado, y cerrar pide el motivo.
3. **El costo de estar parado no entra al inventario**: la máquina cuesta por sus horas normales del
   mes; lo no usado se queda en el periodo.
4. **Un semiterminado no se cuenta dos veces**: entra a su costo de fabricación.
5. **Reintentar no duplica** movimientos ni pólizas.

### D. La contabilidad (las 11 cuentas)

Se asignan una vez en **Contabilidad → Asignación de cuentas → Producción** (o con «Aplicar plantilla»).

```
Sacar material       Cargo  Producción en proceso        Abono  Almacén de materias primas
Mano de obra         Cargo  Producción en proceso        Abono  Mano de obra aplicada (puente)
Máquina y energía    Cargo  Producción en proceso        Abono  Indirectos aplicados (puente)
Entregar / cerrar    Cargo  Almacén de terminados        Abono  Producción en proceso
Merma anormal        Cargo  Merma anormal (resultado)    Abono  Producción en proceso
Vender               Cargo  Costo de ventas              Abono  Almacén de terminados
Fin de mes           Los puentes se saldan contra el gasto real de sueldos e indirectos
```

### E. Quién hace qué (permisos)

| Persona | Plantilla de capacidades | Qué hace |
|---|---|---|
| Jefe de producción | Jefe de producción | Todo, con **autorizar** y **ver costos** |
| Supervisor | Grupo PRODUCCION | Recetas, órdenes, cierre; **sin** autorizar ni ver costos |
| Operador / surtidor | Operador de producción | Sólo **sacar y devolver** material |
| Almacenista | Grupo Almacén | Su almacén y surtir a las órdenes |
| Contador | Contabilidad | Asignar cuentas, revisar pólizas y puentes |

«Ver costos» (`produccion:costos`) no la hereda un gerente: ver costos es ver sueldos.

### F. El orden para la primera vez (en cualquier empresa)

1. **Super Admin:** marcar el módulo «Producción» a la empresa.
2. **Contabilidad → Asignación de cuentas → Producción:** las 11 cuentas (o «Aplicar plantilla»).
3. **Productos:** materias primas, terminados y recuperables, con su clave SAT y unidad.
4. **Almacén:** existencia inicial de las materias primas (con costo).
5. **Producción → Unidades y equivalencias:** los factores entre magnitudes que hagan falta.
6. **Producción → Energía:** cada fuente, cómo se compra y su precio; todo a kWh.
7. **Producción → Centros de costo y recursos:** centros, máquinas (tarifa, potencia, horas normales)
   y personas (ligadas a un trabajador de Nómina).
8. **Producción → Recetas y costo:** receta, materiales, etapas, salidas, merma normal → **Simular** →
   **Autorizar**.
9. **Producción → Órdenes de producción:** la orden completa (camino de la sección B).
10. **Producción → Mano de obra y capacidad**, y **Contabilización** al cierre del mes.

---

## Parte 2 — Ejemplo 1: frasco de vidrio de 250 ml

### Cómo se fabrica de verdad (resumen de las fuentes)

1. **Mezcla (batch):** arena sílica (la mayor parte, del orden de 60–75 %), carbonato de sodio
   y caliza, más **calcín** (vidrio reciclado), que funde a menor temperatura y ahorra energía.
2. **Fusión:** horno continuo de gas natural, del orden de 1,400–1,600 °C.
3. **Acondicionado y gota:** el alimentador lleva el vidrio a temperatura de trabajo y corta la
   **gota**.
4. **Formado:** la **máquina IS** (secciones individuales) forma el frasco por **soplo-soplo** o
   **prensa-soplo** (los frascos de boca ancha suelen ir por prensa-soplo).
5. **Recocido:** el **archa** (horno túnel) recalienta y enfría despacio para quitar tensiones.
6. **Inspección:** se rechazan los defectuosos; **se trituran y regresan al horno como calcín**.
7. **Empaque:** cajas o tarimas.

La energía del horno, según el IPCC, va de **4 a 10 GJ por tonelada** de vidrio para envase
(promedio supuesto de 7 GJ/t), según el tamaño del horno y cuánto calcín lleve.

### Paso 1 — Productos (Productos)

| Código | Nombre | Unidad | Papel | Costo de práctica |
|---|---|---|---|---|
| ARENA-SIL | Arena sílica | KGM | Materia prima | $1.20/kg |
| CARB-SOD | Carbonato de sodio | KGM | Materia prima | $9.00/kg |
| CALIZA | Caliza | KGM | Materia prima | $1.50/kg |
| CALCIN-EXT | Calcín comprado | KGM | Materia prima | $3.00/kg |
| CAJA-24 | Caja de cartón para 24 frascos | H87 | Material de empaque | $6.00 |
| CALCIN-INT | Calcín interno (rechazo triturado) | KGM | **Recuperable** | $3.00/kg |
| FRASCO-250 | Frasco de vidrio 250 ml | H87 | Terminado | — (lo calcula la orden) |

La clave SAT de cada uno la buscas por palabra en el alta (en «Nueva receta» ya puedes dar de alta
el terminado sin salir de la pantalla).

### Paso 2 — Existencia inicial (Almacén)

Entrada inicial en el almacén de planta: arena 3,000 kg, carbonato 1,000 kg, caliza 600 kg, calcín
comprado 2,000 kg, cajas 1,000. Con costo.

### Paso 3 — Energía

| Fuente | Tipo | Se compra por | Conversión a kWh | Precio de práctica |
|---|---|---|---|---|
| Gas natural | Combustible | m³ | **kWh por unidad: el de la ficha o factura de tu proveedor** (para practicar, 10 kWh/m³) | $8.00/m³ |
| Luz | Eléctrica | kWh | 1 | $3.00/kWh |

### Paso 4 — Centros y recursos

| Centro | Recurso | Tipo | Tarifa/hora (práctica) | Energía | Horas normales/mes |
|---|---|---|---|---|---|
| Mezcla | Mezcladora | Máquina | $150 | Luz, 30 kW | 400 |
| Hornos | Horno de fusión | Máquina | $2,500 | Gas, 8,000 kWh por hora* | 720 (continuo) |
| Formado | Máquina IS | Máquina | $1,800 | Luz, 150 kW | 720 |
| Recocido | Archa | Máquina | $400 | Gas, 600 kWh por hora | 720 |
| Inspección y empaque | Operador de línea | Persona | $85 | — | — |

\* Cómo salió el 8,000 de práctica: 2.4 t de vidrio × 7 GJ/t (promedio IPCC) = 16.8 GJ = 4,667 kWh;
si el horno funde esas 2.4 t en unos 35 minutos, son ≈ 8,000 kWh por hora. Con datos de tu planta,
usa los tuyos.

### Paso 5 — Receta «Frasco 250 ml», lote base **12,000 piezas**

Frasco de práctica de 200 g → 12,000 × 0.200 = **2,400 kg de vidrio**.

**Materiales** (la mezcla pesa más que el vidrio que sale porque al fundir el carbonato y la caliza
sueltan CO₂):

| Material | Cantidad | Costo de práctica |
|---|---|---|
| Arena sílica | 1,200 kg | $1,440 |
| Carbonato de sodio | 360 kg | $3,240 |
| Caliza | 240 kg | $360 |
| Calcín comprado | 840 kg | $2,520 |
| Caja de 24 | 500 pzas | $3,000 |
| **Material teórico** | | **$10,560 → $0.88 por frasco** |

**Etapas:**

| # | Etapa | Centro | Recurso | Minutos por lote |
|---|---|---|---|---|
| 1 | Mezcla | Mezcla | Mezcladora | 40 |
| 2 | Fusión | Hornos | Horno de fusión | 35 |
| 3 | Formado | Formado | Máquina IS | 120 |
| 4 | Recocido | Recocido | Archa | 120 |
| 5 | Inspección y empaque | Inspección y empaque | Operador de línea | 240 |

**Salida recuperable:** Calcín interno, 120 kg (≈ 600 frascos rechazados × 0.2 kg).
**Merma normal de la versión:** 5 %.

→ **Simular** con 12,000: debe dar el material de la tabla más máquina y energía de cada etapa,
menos el calcín interno (120 × $3 = $360). → **Autorizar**.

### Paso 6 — Orden

1. Nueva orden: 12,000 frascos, receta «Frasco 250 ml» v1 → **Autorizar**.
2. **Liberar y apartar el material**: aparta las cantidades de la receta. En Existencias se ve
   «apartado».
3. **Sacar del almacén**: el operador saca la mezcla y las cajas. En Kardex bajan.
4. **Entregar al almacén**: piezas buenas **11,500**, merma **500** (4.2 %, dentro del 5 %),
   recuperable calcín interno **100 kg**.
5. **Devolver al almacén** las cajas que sobraron (12,000 frascos ÷ 24 = 500 cajas, pero sólo
   salieron 11,500 buenos → sobran ~20 cajas).
6. **Terminar la orden** → **Calcular el cierre** (revisar «Así quedaría el cierre») →
   **Cerrar y fijar el costo**.

### Paso 7 — Contabilidad

En **Producción → Contabilización** aparece la póliza de la orden: Producción en proceso contra
materias primas y puentes; terminados contra Producción en proceso; el calcín interno a materias
primas. Al vender frascos (Punto de venta o factura), el **Costo de ventas** del mes; al terminar el
mes, los **Puentes del mes**.

---

## Parte 3 — Ejemplo 2: lata de aluminio de 355 ml

### Cómo se fabrica de verdad (resumen de las fuentes)

**El cuerpo** (aleación **3004**, fácil de embutir):

1. **Desbobinado y lubricación** de la lámina.
2. **Copa (cupper):** corta discos y los embute en copas.
3. **Formado (bodymaker):** un punzón empuja la copa por anillos que **reembuten y planchan** la
   pared (adelgaza y alarga).
4. **Recorte (trimmer):** iguala la altura; **el recorte se recicla**.
5. **Lavado y secado.**
6. **Decorado:** se imprime el diseño por fuera; **horno** de curado de tintas.
7. **Barniz interior** en spray (protege del ácido de la bebida); **horno** de curado.
8. **Cuello y pestaña (necker / flanger):** angosta la boca y forma la ceja donde se cerrará la tapa.
9. **Inspección por cámara** y **paletizado**.

**La tapa** se hace aparte, con aleación **5182** (más dura), y **la cierra el envasador** con doble
engargolado **después de llenar**. Por eso la fábrica de latas vende **cuerpos y tapas por separado**.

Peso de referencia: una lata de 330 ml pesa del orden de **13 g** (International Aluminium Institute).

### Paso 1 — Productos

| Código | Nombre | Unidad | Papel | Costo de práctica |
|---|---|---|---|---|
| AL-3004 | Bobina de aluminio 3004 (cuerpo) | KGM | Materia prima | $70/kg |
| AL-5182 | Bobina de aluminio 5182 (tapa) | KGM | Materia prima | $80/kg |
| BARNIZ-INT | Barniz interior | LTR | Materia prima | $120/L |
| BARNIZ-EXT | Barniz exterior | LTR | Materia prima | $90/L |
| TINTA | Tinta de decorado | KGM | Materia prima | $400/kg |
| SELLADOR | Compuesto sellador de tapa | KGM | Materia prima | $150/kg |
| RETAZO-AL | Retazo de aluminio (recorte y esqueleto) | KGM | **Recuperable** | $35/kg |
| TAPA-202 | Tapa abre-fácil | H87 | Terminado (y semiterminado si se arma juego) | — |
| LATA-355 | Lata de aluminio 355 ml (cuerpo) | H87 | Terminado | — |

### Paso 2 — Existencia inicial

AL-3004 3,000 kg; AL-5182 1,000 kg; barniz interior 200 L; barniz exterior 100 L; tinta 50 kg;
sellador 50 kg.

### Paso 3 — Energía

Luz ($3.00/kWh) para prensas y gas natural (como en el frasco) para los hornos de lavado y curado.

### Paso 4 — Centros y recursos

| Centro | Recurso | Tarifa/hora (práctica) | Energía | Horas normales/mes |
|---|---|---|---|---|
| Prensas | Cupper | $900 | Luz, 120 kW | 600 |
| Prensas | Bodymaker | $1,200 | Luz, 150 kW | 600 |
| Acabado | Trimmer | $300 | Luz, 20 kW | 600 |
| Acabado | Lavadora y horno | $500 | Gas, 900 kWh por hora | 600 |
| Decorado | Decoradora y horno | $1,500 | Gas, 700 kWh por hora | 600 |
| Decorado | Barniz interior y horno | $800 | Gas, 500 kWh por hora | 600 |
| Acabado | Necker / flanger | $700 | Luz, 90 kW | 600 |
| Calidad | Inspector / paletizador | $85 (persona) | — | — |
| Tapas | Prensa de tapas | $1,000 | Luz, 100 kW | 600 |

### Paso 5a — Receta «Tapa 202», lote base **100,000 piezas**

| Material | Cantidad | Costo de práctica |
|---|---|---|
| Bobina 5182 | 330 kg | $26,400 |
| Sellador | 10 kg | $1,500 |

Etapas: Prensa de tapas 180 min; Inspección 60 min. **Recuperable:** retazo 80 kg (el esqueleto
que queda al cortar los discos). Merma normal 1 %.
Material neto teórico: $27,900 − (80 × $35 = $2,800) = **$25,100 → $0.251 por tapa**.

### Paso 5b — Receta «Lata 355 ml», lote base **100,000 piezas**

Cuerpo de práctica de 11 g → 1,100 kg de aluminio se quedan en las latas.

| Material | Cantidad | Costo de práctica |
|---|---|---|
| Bobina 3004 | 1,300 kg | $91,000 |
| Barniz interior | 60 L | $7,200 |
| Barniz exterior | 30 L | $2,700 |
| Tinta | 15 kg | $6,000 |

| # | Etapa | Recurso | Minutos por lote |
|---|---|---|---|
| 1 | Copa | Cupper | 60 |
| 2 | Formado | Bodymaker | 240 |
| 3 | Recorte | Trimmer | 240 |
| 4 | Lavado y secado | Lavadora y horno | 240 |
| 5 | Decorado | Decoradora y horno | 240 |
| 6 | Barniz interior | Barniz interior y horno | 240 |
| 7 | Cuello y pestaña | Necker / flanger | 240 |
| 8 | Inspección y paletizado | Inspector / paletizador | 240 |

**Recuperable:** retazo 200 kg (recorte del trimmer + esqueleto del cupper). Merma normal 1 %.
Material neto teórico: $106,900 − (200 × $35 = $7,000) = **$99,900 → $0.999 por lata**.

### Paso 5c (opcional, para practicar dos niveles) — «Juego para envasador»

Si quieres ver un **semiterminado**, crea el terminado «JUEGO-355: 1 lata + 1 tapa» con receta de
lote base 10,000: 10,000 LATA-355 + 10,000 TAPA-202, etapa «Empaque» 120 min. Primero se fabrican las
tapas (orden de TAPA-202), entran al almacén a **su** costo, y después la orden del juego las consume.
Así se ve la regla 4: la tapa no se cuenta dos veces. (En la vida real, cuerpos y tapas se venden por
separado; esto es sólo para practicar.)

### Paso 6 — Órdenes

1. Orden de **100,000 tapas** → Autorizar → Liberar → Sacar → Entregar 99,200 buenas, merma 800,
   retazo 80 kg → Terminar → Calcular el cierre → Cerrar.
2. Orden de **100,000 latas** → igual: Entregar 99,000 buenas, merma 1,000 (1 %), retazo 200 kg.
3. (Opcional) Orden del juego.

### Paso 7 — Contabilidad

Igual que el frasco: una póliza por orden; el retazo entra a materias primas por su valor y resta al
costo; costo de ventas y puentes al cierre del mes.

---

## Parte 4 — Guion de pruebas (qué hacer y qué debe salir)

Hazlo en la empresa demo. Marca cada renglón.

| # | Prueba | Qué haces | Qué debe pasar |
|---|---|---|---|
| 1 | Permisos | Entra con un usuario «Operador de producción» | Sólo ve sacar/devolver material; no ve costos ni puede autorizar |
| 2 | Alta desde la receta | Nueva receta → «＋ Dar de alta» el frasco | El producto se crea y queda elegido |
| 3 | Equivalencia que falta | Pide en la receta 0.2 kg de una materia prima que compras por pieza, sin factor | El motor se detiene y pide el factor; no adivina |
| 4 | Simular | Simula la receta del frasco con 12,000 | Material ≈ $10,560 + máquina + energía − $360 de calcín |
| 5 | Versión | Autoriza y luego intenta editar | No deja: hay que sacar versión 2 |
| 6 | Liberar sin material | Orden de 50,000 frascos | «Lo que pasaría al liberar» avisa lo que falta |
| 7 | Dos órdenes, mismo material | Libera una orden que aparte casi toda la arena; libera otra | La segunda no puede apartar lo ya apartado |
| 8 | Sacar y kardex | Sacar del almacén | Existencias y Kardex bajan exactamente lo de la receta |
| 9 | Devolver | Devuelve las cajas sobrantes | Regresan al almacén y no cuestan a la orden |
| 10 | Merma normal | Entrega 11,500 buenas / 500 merma (4.2 %) | Todo es normal: encarece las buenas; cierre sin motivo |
| 11 | Merma anormal | Otra orden: 11,000 buenas / 1,000 merma (8.3 %) | El exceso sobre 5 % sale a «Merma anormal»; **cerrar pide el motivo** |
| 12 | Recuperable | Entrega calcín / retazo | Entra a su almacén y **resta** al costo |
| 13 | Calcular sin grabar | Calcular el cierre y salir | No cambia nada hasta «Cerrar y fijar el costo» |
| 14 | Póliza | Cierra la orden | Una póliza, cuadrada, con las cuentas de la sección D |
| 15 | Reintento | Vuelve a pulsar cerrar / regenerar póliza | No se duplica |
| 16 | Semiterminado | Tapas → juego | El juego toma la tapa a su costo de fabricación |
| 17 | Venta y costo de ventas | Vende frascos en Punto de venta | En Contabilización, costo de ventas del mes |
| 18 | Puentes del mes | Contabilización → Puentes del mes | Mano de obra e indirectos aplicados se saldan |
| 19 | Capacidad ociosa | Mano de obra y capacidad: horas usadas < normales | Lo no absorbido va al periodo, no al inventario |
| 20 | Borrar la demo | `CONFIRMAR=BORRAR node scripts/demo-produccion.js borrar` | Guarda la plantilla de cuentas y borra todo lo de la demo |

**Si algo no sale como dice la columna derecha, es un error del sistema o de este documento: anótalo
con la pantalla y los números.**

---

## Fuentes (sólo para el proceso de fabricación; las cifras de los ejemplos son de práctica)

- O.Berk, «Glass containers manufacturing process» y «Sand to Soda Bottle»:
  https://www.oberk.com/packaging-crash-course/packaging-resource-guide/glass-containers-manufacturing-process ·
  https://www.oberk.com/packaging-crash-course/sand-to-soda-bottle
- Ardagh Glass Packaging, «Look into glass»: https://www.ardaghgroup.com/wp-content/uploads/2025/03/AGP_LookIntoGlass.pdf
- IPCC AR4, WG3, 7.4.5.3 (energía de hornos de vidrio para envase, 4–10 GJ/t):
  https://archive.ipcc.ch/publications_and_data/ar4/wg3/en/ch7s7-4-5-3.html
- Crown, «How cans are made»: https://crowncork.com/beverage-packaging/essentials/how-cans-are-made
- Ardagh Metal Packaging, diagrama de planta:
  https://ardaghmetalpackaging.com/wp-content/uploads/2024/02/Facility-Diagrams-Inside-Facility.pdf
- Penn State, «How are aluminum cans made?»: https://courses.ems.psu.edu/matse81/book/export/html/2216
- Wikipedia, «Aluminum can» (aleaciones 3004 y 5182): https://en.wikipedia.org/wiki/Aluminum_can
- International Aluminium Institute, latas ligeras (≈13 g una de 330 ml):
  https://alustory.international-aluminium.org/packaging/lightweight/
