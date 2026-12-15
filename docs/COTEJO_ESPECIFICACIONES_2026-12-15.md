# Cotejo de las dos especificaciones contra lo que NEXO ya tiene

> **15/12/2026.** Las dos especificaciones entran al repositorio tal cual se
> recibieron:
> - `CONCILIACION_BANCARIA_ESPEC_V1_2.md` (V1.2, 14/12/2026)
> - `PILOTO_NORMALIZACION_PROVEEDORES.md` (piloto del RFC)
>
> Las dos ordenan lo mismo antes de programar: **revisar la arquitectura y las
> funciones existentes, reutilizar y no duplicar.** Esto es ese cotejo, y lo que
> se implementó a partir de él.

---

## 0. DOS COSAS QUE HAY QUE SABER ANTES DE SEGUIR

### 0.1 El RFC del piloto está mal escrito en el documento ⚠️

El documento dice **`BEAO730829LJ0`** en el título, en el §1, en el §11 y en el
§15. El RFC real de esa empresa es **`BEOA730829LJ0`**:

```
rfc           | business_name
BEOA730829LJ0 | ANTONIO BERNAL ORNELAS
```

Es coherente con cómo se arma un RFC de persona física: **BE**(rnal)
**O**(rnelas) **A**(ntonio). El documento tiene las dos letras de en medio
invertidas.

**Por qué importa:** un piloto apuntado a `BEAO730829LJ0` no encuentra ninguna
empresa, y la herramienta respondería «no existe esa empresa» sin que nada
apunte a una errata de dos letras. Aquí se usa **BEOA730829LJ0** en todo.

### 0.2 El catálogo de esa empresa usa PUNTOS, y el documento exige GUIONES

El §2 del piloto es tajante: «Nunca utilizar `.` como separador de la máscara
del código interno. Utilizar `-` entre los segmentos».

Pero el catálogo real de esa empresa **usa puntos**: el diagnóstico de
producción dedujo `#.#.##.##.###`, y la cuenta que marcó para revisar a mano es
`2.10.05.001`.

**No es una contradicción, es el trabajo:** el documento describe el estado
objetivo (`2-10-05-001`) y el catálogo está en el estado de partida
(`2.10.05.001`). La herramienta ya tiene la pieza que los une —el renumerador de
separador `.` → `-`, con sus 11 columnas de referencias— y **ésa es la primera
corrección que hay que correr en ese catálogo**, antes que ninguna otra. Hoy no
está dicho en ningún sitio; queda dicho aquí.

---

## 1. Piloto de normalización — qué pedía y qué había

| Lo que pide el documento | Estado |
|---|---|
| §13 Etapa 1 Auditoría | **Hecho** — `NORMALIZADOR_CATALOGO_AUDITORIA.md` |
| §13 Etapa 2 Diagnóstico | **Hecho** — `normalizador-catalogo.service.ts` |
| §13 Etapa 3 Simulación | **Hecho** — `simularMascara` / `simularCodigos` |
| §13 Etapa 4 Ejecución controlada | **Hecho** — `ejecutarMascara` / `ejecutarCodigos`, en transacción |
| §2 Separar código interno del agrupador SAT | **Hecho** — el agrupador no se toca nunca |
| §2 Guion como separador interno | **Hecho** — `renumerar-separador` (`.` → `-`) |
| §7 Identidad permanente independiente del código | **Ya existía** — es el UUID; es lo que abarata todo |
| §10 Sólo en Super Admin, modo por omisión «sólo diagnóstico» | **Hecho** — las correcciones exigen simulación previa |
| §Instrucción adicional · botón «Simular» | **Hecho** |
| §Instrucción adicional · «Aplicar permanentemente» aparte | **Hecho** |
| **§Instrucción adicional · invalidar la simulación si los datos cambiaron** | **FALTABA — implementado hoy** |
| §8 Señalar duplicados sin fusionarlos | **Ya existía**, separado (`cuentas-duplicadas.service`) |
| §4 La secuencia `2-10-05-001`, `002`, `003`… | **Falta** (ver 3) |
| §6 Reasignar movimientos | **No aplica** a renumerar: las partidas apuntan por UUID |
| §9 Reconstruir saldos | **No aplica** por lo mismo: los saldos guardados también apuntan por UUID |

### 1.1 Lo que se implementó: la huella de la simulación

Era el único hueco real del flujo, y era **silencioso**. `ejecutar*` ya volvía a
simular por dentro —bien— pero aplicaba lo que saliera **entonces**, que no tiene
por qué ser lo que la persona revisó. Alguien da de alta tres cuentas mientras el
administrador lee la simulación, y se aplica un plan que nadie vio. No hay
síntoma: el reporte final cuadra consigo mismo.

Ahora:

- Cada plan trae una **huella** del estado analizado (`huellaDeEstado`): la
  máscara configurada más el **id y el código** de cada cuenta.
- La pantalla la devuelve al aplicar.
- `ejecutar*` **se niega** si falta (`hay que simular antes de aplicar`) o si no
  coincide con el estado de ahora (`el catálogo cambió desde que simulaste`).

El id entra en la huella a propósito: si sólo mirara los códigos, intercambiar
dos cuentas daría la misma huella —«el catálogo no cambió»— cuando en realidad
cada partida histórica quedó colgando de otra cuenta.

---

## 2. Conciliación bancaria V1.2 — qué pedía y qué había

Mucho más de lo que el documento supone. El cotejo, por secciones:

| Sección | Estado |
|---|---|
| §2 Pantalla 50/50 banco ↔ auxiliar | **Ya existía** — `ConciliacionContable.tsx` |
| §3.1 Carga del estado de cuenta | **Ya existía, y más allá**: PDF de banco (BBVA, Banorte, HSBC, Stripe…), OCR, y PDF con contraseña |
| §3.2 Auxiliar desde las pólizas | **Ya existía** — se arma de `journal_lines` de la cuenta 102 |
| **§3.2 El RFC en el auxiliar** | **A MEDIAS — completado hoy** (ver 2.1) |
| §3.3 El XML no genera movimiento bancario por sí solo | **Ya se cumplía** |
| §4.1 Criterios: importe, fecha, ventana | **Ya existía** — ±10¢ y ventana de 45 días |
| **§4.2 regla 6 y «regla de seguridad del RFC»** | **FALTABA — implementado hoy** (ver 2.2) |
| §4.2 Relación única, no emparejar dos veces | **Ya existía** — el conjunto `usados` |
| §4.3 Conciliados fuera de pendientes, sin borrar | **Ya existía** — `concil_estado` |
| §4.4 / §4.5 Aplicar a varias facturas, parciales | **Ya existía** — `contabilizarFacturasLote` |
| §4.4 El remanente no se pierde | **Ya existía, y mejorado ayer**: por omisión se queda en la última factura elegida en vez de ir a una cuenta de saldos |
| §5 Comisiones bancarias e IVA | **Parcial** — la clasificación existe; falta el filtro y la ventana asistida |
| §6 Alta de cuenta bancaria desde la pantalla | **Falta** — hoy se da de alta en Tesorería |
| §8 Auditoría de cada conciliación | **Parcial** — queda la pareja y el grupo; no la versión del algoritmo |

### 2.1 El RFC en el auxiliar, como DATO

El documento insiste: «**El RFC debe incorporarse expresamente al auxiliar de
cuentas bancarias.** No omitirlo por no ser un campo habitual».

Lo que había: `journal_lines.party_rfc` existe y se llena en 14 sitios… **pero no
en los renglones del banco**. El renglón de la cuenta 102 llevaba el RFC sólo
dentro del texto del concepto (`Banco (cobro) · PIN010101AA1 PINTURAS…`, puesto
ayer). Para leerlo sirve; para que un motor lo compare, no.

Ahora los renglones de banco de cobro y de pago llevan también `party_rfc`. Dos
líneas, y es lo que hace posible lo siguiente.

### 2.2 La regla de seguridad del RFC en el cotejo automático

Lo que hacía el cotejo: emparejar por **importe (±10¢) y fecha más cercana**.
Nada más. Dos proveedores que cobran lo mismo el mismo día se emparejaban al
azar, el movimiento quedaba en verde y salía de pendientes, así que nadie lo
volvía a mirar.

Ahora: **cuando los dos lados traen RFC y no es el mismo, el candidato se
descarta.**

**Lo que NO se implementó, y es deliberado.** El §4.2 pide además mandar a
revisión manual cuando sólo uno de los dos tiene RFC. Eso **apagaría la
conciliación automática entera**: hoy prácticamente ningún estado de cuenta
mexicano trae RFC, así que casi todos los pares tendrían RFC de un solo lado. El
propio §4.2 deja la puerta abierta («salvo que el usuario habilite expresamente
una regla específica y auditable para esa cuenta»), así que queda como una
decisión del usuario y no como una omisión. Hay dos pruebas que fijan ese
comportamiento: el día que se cambie, se caen y obligan a leer el porqué.

La columna `bancos_movimientos.rfc_contraparte` (migración
`2026-12-16_rfc_conciliacion.sql`) es nueva, nace NULL y **nunca se infiere** —
el §3.2 lo prohíbe expresamente, y un RFC inventado haría que esta misma regla
emparejara cosas distintas creyendo que coinciden.

---

## 3. Lo que queda, en el orden en que lo haría

**Del piloto:**

1. **Correr el diagnóstico en producción** para `BEOA730829LJ0`. En local esa
   empresa no tiene catálogo (0 cuentas) y las 11 columnas de referencias están
   vacías; allá no.
2. **Renumerar el separador** `.` → `-` (§2). Es el paso que pone el catálogo en
   el formato que el documento exige, y el que condiciona todo lo demás.
3. **Adoptar la máscara** deducida.
4. **La secuencia de proveedores** `2-10-05-001`, `002`, `003`… (§4, §5). Esto
   **no existe** y es trabajo nuevo: hoy la herramienta corrige cómo se *escribe*
   un código, no lo *reasigna* dentro de una serie. Y antes exige confirmar en el
   catálogo real que `2-10-05` es la subcuenta correcta y que `201.01` le
   corresponde, que es lo que el propio §4 llama «validación previa
   indispensable».
5. El aviso del `NumCta` al SAT (ver `REACOMODO_CATALOGO_REPLANTEO.md`, D-2).

**De la conciliación:**

6. El filtro **«Comisiones bancarias»** y su ventana de registro asistido (§5).
   Es lo más cercano a terminado de lo que falta.
7. El **alta de cuenta bancaria** desde la propia pantalla (§6).
8. La **versión del algoritmo** en el registro de cada conciliación (§8), para
   que una conciliación vieja se pueda explicar con las reglas de su momento.

---

## 4. Lo que se verificó hoy

- `tsc` limpio en backend y frontend.
- **Suite: 83 suites, 1295 pruebas, verde.**
- 16 pruebas nuevas (8 de la huella, 8 del RFC en el cotejo).
- **Ocho sabotajes, ocho caídas.** Dos no cayeron a la primera: quitar la columna
  del SELECT no tumbaba nada porque el mock devuelve el campo igual, así que se
  añadió una prueba que mira el texto del SQL; y la guardia de la huella está
  duplicada en las dos correcciones, así que había que sabotear las dos a la vez.
- Migración aplicada en `gdmnexo_dev` y comprobada:
  `rfc_contraparte | character varying | nulo:YES`.
- Las 16 pruebas que ya existían del normalizador se adaptaron para pasar por la
  huella: llamar a `ejecutar*` a pelo ahora falla por falta de huella, y habrían
  pasado «en verde» probando otra cosa de la que dicen.
