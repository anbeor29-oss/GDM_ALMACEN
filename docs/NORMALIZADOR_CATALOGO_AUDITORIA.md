# Normalizador inteligente del catálogo — Etapa 1: auditoría técnica

> **LEE ESTO PRIMERO (14/12/2026).** Este documento es la auditoría *previa* a
> programar, y ya **no describe lo que existe**: construirlo cambió tres de sus
> suposiciones y destapó una cuarta que no está aquí (el SAT publica el código
> de la cuenta como `NumCta`). El estado real, y las decisiones que faltan, están
> en **`REACOMODO_CATALOGO_REPLANTEO.md`**. Esto se conserva como el análisis que
> fue, no como la referencia de lo que hay.

> Lo que pide el §17 del documento: **auditar la arquitectura existente y
> presentar un plan técnico antes de programar**. Esto es eso. No se modificó
> ningún dato, ni productivo ni local, para escribirlo.
>
> Fecha: 14/12/2026.

---

## Resumen en una página

**El riesgo que teme el documento es mucho menor de lo que parece, y una parte
grande del motor ya está construida.** Pero hay **un hueco real** en el corazón
de la propuesta y **una trampa concreta** que puede descuadrar una balanza sin
avisar.

| Lo que pide el documento | Estado |
|---|---|
| §4 Aprender la estructura y la máscara | **HUECO. Es lo único grande que falta.** |
| §5–§7 Numeración de terceros y familias | Existe — **con un defecto real, ya corregido: Hallazgo 5** |
| §8 Caso B · máscaras sin separadores | Existe (`normalizarAMascara`) |
| §8 Caso D · saltos de numeración | Existe (primer hueco libre, no el siguiente al mayor) |
| §8 Caso A · subcuenta mal clasificada | Falta la DETECCIÓN; la corrección ya se puede hacer |
| §8 Caso C · segmento de más | Falta |
| §9 Reasignación de movimientos | **Existe completo** (`cambio-cuenta.service`) |
| §10 Identidad permanente | **Ya la hay, y es más fuerte de lo que pide** |
| §10 Tabla de equivalencias de cambios | Falta (la que existe es para otra cosa) |
| §11 Reconstrucción de saldos | Existe (`alimentarDesdePolizas`) — **con una trampa, ver R-1** |
| §12 Pantalla, reporte previo, certeza | Falta |
| §3 Permisos separados y modos | Falta |

---

## Hallazgo 1 — Renumerar una cuenta NO mueve ningún movimiento

Es el hallazgo que cambia el plan entero.

```
journal_lines.account_id  →  accounting_accounts.id   (UUID, ON DELETE NO ACTION)
```

Las partidas **no guardan el código de la cuenta**: guardan su `id`, que es un
UUID inmutable. El código (`codigo`) es sólo una etiqueta visible.

Esto quiere decir que la operación que el documento describe como la más
delicada —`105-40-001` → `105-01-003`— es, en NEXO:

```sql
UPDATE accounting_accounts SET codigo = '105-01-003' WHERE id = ...;
```

**Cero partidas movidas. Cero UUID rotos. Cero saldos alterados.** Las pólizas,
sus fechas, sus importes, sus relaciones con CFDI y sus folios ni se enteran,
porque nunca apuntaron al código.

> **CORRECCIÓN (14/12/2026, al implementar la etapa 4).** Esta sección decía
> antes **«una fila»**, y eso era falso. Es cierto para la HISTORIA —las
> partidas apuntan por UUID y no se mueven— pero no para la CONFIGURACIÓN: hay
> **11 columnas en 10 tablas** que guardan el código como TEXTO, no como enlace
> (`accounting_cuentas_fijas`, las cuentas de nómina, las de bancos, las de
> activo fijo, las de productos…). Renumerar sin actualizarlas deja la
> configuración apuntando a un código que ya no existe: la póliza siguiente se
> arma contra una cuenta que no está, y el síntoma aparece días después y lejos
> de la causa.
>
> La lista vive en `renumerar-separador.service.REFERENCIAS` y se aplica **en la
> misma transacción** que el cambio del código. Está exportada a propósito, para
> que no haya dos listas que se desincronicen: cualquier corrección que renumere
> importa ésa en vez de escribir la suya.
>
> El error no fue el análisis del UUID —ése sigue siendo correcto y es lo que
> hace esta operación barata— sino dar por hecho que un enlace por UUID era el
> ÚNICO camino del código a los demás módulos. No lo era.

Y ya está implementado: `catalogo.service.actualizarCuenta` acepta cambiar el
código y además **espeja el nuevo código en el expediente del tercero** si la
cuenta es de un cliente o proveedor.

### Lo que esto implica para el documento

- **§9 (motor de reasignación de movimientos) no hace falta para renumerar.**
  Hace falta sólo para el caso distinto de *mover partidas de una cuenta a otra*
  (fusionar dos cuentas, o sustituir una temporal). Eso ya existe.
- **§10 (identidad permanente) ya está resuelto**, y mejor de lo que pide: la
  identidad no es «una relación de equivalencia auditable», es la llave primaria.
  Una cuenta puede cambiar de código mil veces sin perder su historia.
- La tabla de equivalencias de §10 sigue siendo útil, pero **para auditoría, no
  para integridad**: el sistema no la necesita para no romperse.

---

## Hallazgo 2 — Media especificación ya está escrita

### §9 · Reasignación de movimientos → `cambio-cuenta.service.ts`

Tiene dos operaciones, ambas transaccionales:

- `reasignarMovimientos` — mueve las partidas de una cuenta a otra, con rango de
  fechas opcional.
- `fusionarCuenta` — unifica dos cuentas, reengancha hijos y borra la origen.

Después de cualquiera de las dos recalcula la balanza de los años afectados. Los
puntos 1–10 del §9 (conservar fechas, ejercicios, conceptos, UUID, importes) se
cumplen **por construcción**: la partida no se reescribe, sólo cambia su
`account_id`.

### §8 Caso B · máscaras sin separadores → `mascara-cuenta.ts`

`normalizarAMascara('11025001')` ya devuelve `1-10-25-001` contra la máscara
`#-##-##-###`, y `cabeEnMascara` dice si un código es interpretable. También
resuelve la abreviatura: `201-01` bajo `###-##-###` es `201-01-000`, porque los
segmentos que no se escriben no pueden valer otra cosa.

### §8 Caso D · saltos → ya es la regla, no una excepción

El catálogo **ya ocupa el primer número libre**, no el siguiente al mayor. Está
escrito en `mascara-cuenta.ts` y en `catalogo-terceros.service.ts`, y era
petición previa tuya. O sea que el §8-D no describe algo por construir: describe
el comportamiento actual.

### §14 · El detector de cuentas duplicadas → `cuentas-duplicadas.service.ts`

Ya existe y hace más de lo que el documento supone: detecta cuentas que son la
misma con el código escrito distinto (`31080000` vs `3-10-80-000`), elige la
canónica (más hijos → más movimientos → más antigua) y reapunta **todo** lo que
colgaba de las copias, incluidas las FK que descubre por `information_schema`.

### §11 · Reconstrucción de saldos → `accounting_period_balances`

Los saldos **no son la fuente de verdad**: son una tabla derivada que se
reconstruye desde las pólizas con `periodos.alimentarDesdePolizas`. Reconstruir
no es un algoritmo nuevo, es volver a correr eso.

---

## Hallazgo 3 — El hueco real: NEXO no APRENDE la máscara, la lee de un campo

Es el centro del documento (§4) y es lo que de verdad falta.

```ts
// catalogo.service.ts
async function mascaraDeEmpresa(companyId) {
  const r = await query('SELECT mascara_cuenta FROM companies WHERE id=$1', [companyId]);
  return r.rows[0]?.mascara_cuenta || MASCARA_DEFAULT;   // '#-##-##-###'
}
```

La máscara **se configura**; no se deduce del catálogo. Si una empresa nunca la
puso —y un respaldo importado no la trae— NEXO usa `#-##-##-###` para todo.

Esto choca de frente con el §4:

> «No debe aplicar una máscara genérica si el respaldo contiene una estructura
> definida.»

**Hoy hace exactamente eso.** Y es peor de lo que parece, porque no falla
ruidosamente: numera cuentas nuevas con una estructura que puede no ser la del
contribuyente, y nadie se entera hasta que el catálogo está mezclado.

**Aquí es donde va el motor de aprendizaje**, y es la pieza que justifica el
proyecto entero. Lo demás son accesorios de ésta.

---

## Hallazgo 4 — Riesgos concretos

### R-1 · Un periodo CERRADO se salta el recálculo EN SILENCIO ⚠️

El riesgo más serio que encontré.

```ts
// cambio-cuenta.service.ts
try { await alimentarDesdePolizas(companyId, anio, mes, { userId }); }
catch { /* cerrado/vacío */ }
```

Y del otro lado:

```ts
// periodos.service.ts
if (p.estado === 'CERRADO') throw new Error(`${mes} ${anio} está cerrado. Reábrelo...`);
```

Es decir: **si se reasignan partidas que caen en un mes cerrado, las partidas se
mueven pero el saldo guardado de ese mes NO se reconstruye, y el error se
descarta sin avisar.** La balanza de ese mes queda diciendo una cosa y las
pólizas otra.

Hoy el daño está acotado porque esa función se usa poco y a mano. Un normalizador
que corrija cuentas en lote **multiplicaría ese caso**, que es justo lo que el
§11 pide evitar («que la balanza conserve su equilibrio»).

**Qué hacer, antes de cualquier normalización en lote:** el motor debe
**detectar** qué periodos cerrados toca y **detenerse**, pidiendo que se reabran
explícitamente o excluyendo esos movimientos. Nunca descartar el error.

### R-2 · La tabla de equivalencias que existe es para otra cosa

`accounting_account_equivalences` guarda `(catalogo, codigo_externo)` — es el
puente con los códigos de CONTPAQi y Contalink al importar. **No** es el registro
de cambios de código que pide el §10.

Reutilizarla metiendo un `catalogo='NORMALIZACION'` sería barato pero mezclaría
dos cosas distintas en la misma tabla, y el importador que la lee empezaría a
ver filas que no son suyas. **Mejor una tabla propia.**

### R-3 · `cta_unica (company_id, codigo)` es la red, y hay que contar con ella

Renumerar a un código ocupado revienta con violación de unicidad. Es correcto
—protege—, pero el simulador tiene que **detectar la colisión antes** y
presentarla como conflicto, no dejar que la base la descubra a mitad del lote.

### R-4 · El orden de los cambios importa

Si el lote propone `105-01-003 → 105-01-004` y `105-40-001 → 105-01-003`, el
orden decide si choca o no. **Hay que ordenar los cambios** (o usar códigos
temporales) dentro de la transacción.

### R-5 · Hay cuentas que no son sólo cuentas

`bancos_cuentas`, `bancos_config` y `accounting_cuentas_fijas` apuntan a cuentas
por `id`, así que renumerar no las rompe. Pero algunas pantallas **buscan por
código**; hay que barrerlas antes de ejecutar en lote. (No las audité una por
una: queda como tarea de la Etapa 2.)

---

## El plan

### Etapa 2 — Diagnóstico (sólo lectura) ← la siguiente

Una herramienta en Super Admin que **no modifica nada**:

1. **Deducir la máscara del catálogo real** (lo del Hallazgo 3), con un **nivel
   de certeza** y la regla del §4: *si no se puede determinar con suficiente
   certeza, detenerse y pedir revisión*. Se deduce de la longitud en dígitos de
   los códigos, los separadores usados y la jerarquía `parent_id` observada.
2. **Comparar el catálogo contra la máscara deducida** y clasificar cada cuenta:
   conforme · sin separadores (Caso B) · segmento de más (Caso C) · nivel que no
   cuadra con su padre.
3. **Detectar subcuentas sospechosas** (Caso A): una subcuenta con pocos hijos
   conviviendo con otra hermana muy poblada bajo la misma concentradora.
   **Sospecha, no veredicto**: el §8-A obliga a comprobar que no sea una
   clasificación deliberada.
4. **Mapa de huecos** por serie: qué números están libres.
5. **Reporte de impacto** por cada hallazgo: cuántas pólizas, cuántos
   movimientos, importe de cargos y abonos, **y si toca periodos cerrados** (R-1).
6. **Comparar contra la máscara CONFIGURADA**: si la deducida y la configurada no
   coinciden, eso solo ya es un hallazgo de primera.

Sin permisos de escritura. Sin propuestas de cambio todavía: primero hay que ver
qué tan bien deduce la máscara con catálogos reales.

### Etapa 3 — Simulación

Propone códigos destino, resuelve el orden (R-4), detecta colisiones (R-3) y
calcula los saldos esperados **sin guardar**. Reporte previo del §12 completo,
con nivel de certeza por caso. Los casos ambiguos se marcan como no ejecutables.

### Etapa 4 — Ejecución autorizada

Transacción única. Respaldo previo obligatorio. Bitácora con quién inició, quién
autorizó y quién ejecutó. Tabla propia de equivalencias (R-2). **Bloqueo duro si
toca un periodo cerrado** salvo reapertura explícita.

### Etapa 5 — Pruebas

Las del §15, más las que salen de esta auditoría: catálogo sin máscara
configurada, catálogo con máscara distinta a la configurada, lote con colisión
de orden, y **lote que toca un periodo cerrado** (debe detenerse, no saltárselo).

---

## Lo que NO se va a hacer, y por qué

- **No se integra a la carga inicial** (§1, §17). Correcto, y además ahora hay
  razón técnica: hasta no ver qué tan bien deduce la máscara con catálogos
  reales, aplicarla automáticamente al importar sería propagar el error del
  Hallazgo 3 en vez de arreglarlo.
- **No se fusionan los motores** (§14, §17). El antiduplicados de pólizas quedó
  hecho el 14/12/2026 (ver `ANTIDUPLICADOS.md`) y el detector de cuentas
  duplicadas ya existía. Son responsabilidades distintas y conviene que sigan
  separadas.
- **No se renumeran cuentas válidas para cerrar huecos** (§8-D). Ya es la regla
  de la casa.
- **No decide la IA.** El documento lo pide en §13 y coincide con la doctrina del
  antiduplicados: las reglas deterministas mandan, y nada automático borra,
  fusiona ni cancela.

---

## Hallazgo 5 — El problema NO era teórico, y ya quedó arreglado ✅

Al terminar la auditoría miré los catálogos reales para saber si el Hallazgo 3
tenía efecto práctico. Lo tenía.

**Lo que hay en la base local:**

| Empresa | Máscara configurada | Cuentas | Con punto | Con guión |
|---|---|---|---|---|
| GHC1707275Y0 | *(ninguna)* | 684 | 548 | **0** |
| XAXX010101000 | *(ninguna)* | 679 | 543 | **0** |

Ninguna de las dos tiene máscara configurada, así que NEXO usaba el default
`#-##-##-###`. Y sus catálogos —que son el del SAT— se escriben con **punto**:
`101`, `105.01`, `105.02`. **Ni una sola cuenta con guión, de 684.**

**Lo que pasaba al dar de alta un cliente**, ejecutando la función real:

```
control 105.01  +  máscara #-##-##-###   →  105-01-001   ← guión
control 105.01  +  máscara ###.##.###    →  105-01-001   ← guión IGUAL
control 1-10-25-000 + #-##-##-###        →  11025001     ← sin separador
```

Dos cosas, las dos malas:

1. En un catálogo de puntos, el cliente nuevo salía con **guión**. La jerarquía
   correcta, el catálogo revuelto.
2. **Configurar la máscara no servía de nada**: ese camino del código nunca la
   miraba, porque `105.01` tiene 5 dígitos y la máscara espera 8, así que caía
   siempre al atajo que forzaba el guión (`code.replace(/\./g, '-')`).

En estas dos empresas **todavía no hay ninguna cuenta de tercero creada**, así
que el daño no se materializó: la primera factura a un cliente lo habría
provocado.

### El arreglo

El separador **sale del control, no se inventa**: el hijo de `105.01` es
`105.01.001`; el de `1-10-25-000` es `1-10-25-001`; y el de `11025000` sigue
siendo `11025001`, sin separador, porque ese catálogo nunca lo tuvo. Cada
catálogo queda consistente consigo mismo, que es la REGLA DE ORO del documento
aplicada al detalle más pequeño.

**No renumera nada existente.** Sólo cambia cómo se numeran las cuentas nuevas.

7 pruebas, falsificadas por separado en los dos caminos (3 y 2 fallos), con el
sabotaje comprobado en disco —el primer intento fue un no-op y pasó inadvertido;
ver `ERRORES_Y_SOLUCIONES.md` #131—.

### Lo que esto le dice al plan

Que la Etapa 2 tiene una pregunta más urgente de lo que parecía: **para cada
empresa con catálogo, deducir su máscara real y compararla con la configurada.**
Aquí fueron dos empresas y las dos estaban sin configurar. En producción hay que
mirarlo empresa por empresa antes que cualquier otra cosa del motor.

---

Ver también: `ANTIDUPLICADOS.md`, y los archivos auditados —
`backend/src/modules/accounting/`: `mascara-cuenta.ts`, `catalogo.service.ts`,
`catalogo-terceros.service.ts`, `cambio-cuenta.service.ts`,
`cuentas-duplicadas.service.ts`, `periodos.service.ts`.
