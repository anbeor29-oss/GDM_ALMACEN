# Renumerar según una lista — la herramienta de la hoja de cálculo

> **ESTE ES EL PROCEDIMIENTO ESTÁNDAR PARA CORREGIR UN CATÁLOGO DE CUENTAS.**
> Decidido el 15/12/2026, después de aplicarlo en producción sobre el catálogo
> de BEOA730829LJ0: 91 cuentas renumeradas, balanza idéntica. De aquí en
> adelante, cuando un cliente tenga el catálogo desordenado, el camino es éste —
> exportar a Excel, revisar a mano, subir — y no una corrección automática.
>
> **Por qué a mano y no por regla.** Cada cliente tiene su catálogo, del SAT o
> propio, y se analiza empresa por empresa. Qué cuenta va con cuál lo sabe quien
> lleva la contabilidad; lo que un programa puede hacer es aplicar esa decisión
> sin romper nada y sin que se le escape una referencia.

---

## La plantilla

**El Excel que exporta NEXO es la plantilla.** No hay otro formato ni hay que
preparar nada: Contabilidad → exportar el catálogo, y sale con las cabeceras en
la fila 7 y el código en la columna A. Se le añade **una columna a la derecha**
con el código que debe quedar en cada renglón, y se sube.

Lo que conviene saber de esa hoja:

- **La columna del destino puede ir en cualquier sitio** a la derecha de los
  datos. La herramienta busca la que más códigos tenga; no da por sentada la I.
- **Los renglones que no se tocan se dejan en blanco.** Sólo bajan los que
  tienen destino.
- **El resaltado en amarillo es para la persona**, no para el programa: la
  herramienta no mira colores. Marca lo que quieras revisar; lo que decide es la
  columna.
- **Un renglón donde origen y destino son iguales se ignora** sin llamarlo error.


---

## Lo primero, porque cambia lo que hay que hacer

La petición decía tres pasos: *«cambia la numeración»* y *«cambia los cargos y
abonos de la cuenta que está mal a las cuentas nuevas, para no descuadrar»*.

**El tercer paso casi nunca hace falta, y en los 93 renglones de esta hoja no
hace falta en ninguno.** No es un detalle técnico: es lo que decide si la
operación es inofensiva o irreversible.

Cuando una cuenta cambia de código, **sigue siendo la misma fila de la tabla**.
Las pólizas no guardan el código: guardan el identificador interno de la cuenta.
Así que los cargos y los abonos **ya están donde tienen que estar** — en una
cuenta que ahora se llama distinto. No hay nada que mover, y la balanza no se
entera. Ensayado: cargos 418,611.83 y abonos 418,611.83 antes y después de
renumerar las 91.

Mover importes sólo hace falta cuando el código nuevo **ya lo usa otra cuenta que
no se mueve**. Entonces son dos cuentas de verdad y una va a desaparecer: eso no
es renumerar, es **fusionar**. La herramienta lo distingue sola y lo trata
aparte, porque fusionar no se deshace.

---

## Los dos casos, y por qué se separan

| | Qué pasa | Importes |
|---|---|---|
| **Renombrar** | El destino está libre, o lo deja libre otra cuenta de la misma lista | **No se tocan.** Misma fila, otra etiqueta |
| **Fusionar** | El destino ya existe y **no** se mueve | **Se trasladan** a la que queda; la otra se desactiva |

El caso intermedio es el que más confunde y la hoja lo tiene: **`2-10-05-001`
existe hoy** (JESUS ENRIQUE TEJADA MARTINEZ) y la hoja manda a HDI SEGUROS a ese
mismo código. No es un choque: TEJADA se va al `2-10-05-053` en el renglón 60, de
modo que el `001` queda libre. Es una **cadena**, y por eso el motor aplica el
catálogo en **dos pasadas** —todas las cuentas salen a un código temporal y
después aterrizan—: a una sola pasada el índice único revienta a media lista
contra un código que iba a quedar libre dos renglones después.

---

## Cómo se usa

1. **Contabilidad → exportar el catálogo a Excel.** Sale con las cabeceras en la
   fila 7 y el código en la columna A.
2. **Añade una columna con el código que debe quedar.** Puede ir en cualquier
   sitio a la derecha: la herramienta busca la columna que más códigos tenga, no
   da por sentada la I.
3. Super Admin → Normalizador del catálogo → busca la empresa → **Diagnosticar**.
4. Panel **«Renumerar según una lista»** → elige el archivo → **Simular**.
5. Lee el plan. **Aplicar.**

Dos casillas, las dos apagadas de salida:

- **«Mover también las cuentas que agrupan a otras»** — ver abajo.
- **«Permitir fusionar cuando el código nuevo ya lo usa otra cuenta»** — ver abajo.

---

## Lo que dio (15/12/2026)

**Se aplicó en producción y funcionó.** Las cifras de abajo son las del **ensayo
contra Postgres** con los mismos 93 pares, que es la corrida de la que se guardó
la salida completa; la de producción se confirmó en pantalla.

```
93 pares leídos de la hoja

renumeran: 91 · fusionan: 0 · agrupan a otras: 2 · no están: 0 · ilegibles: 0

2-0-00-00-001 -> 2-10-05-001   HDI SEGUROS
2-0-00-00-002 -> 2-10-05-002   GRUPO HCGM
2-0-00-00-003 -> 2-10-05-003   JESUS ENRIQUE TEJADA MARTINEZ
...
2-1-00-99     -> 2-10-05-093   DEREMATE.COM DE MEXICO

la cadena: 2-10-05-001 -> 2-10-05-053
y el 001 se lo queda: 2-0-00-00-001 HDI SEGUROS

LA BALANZA   antes 418,611.83 / 418,611.83   después 418,611.83 / 418,611.83
             IDÉNTICA — no se movió ni un centavo
             (importes del ensayo; en producción son los reales de la empresa)

la serie: 91 cuentas, de 2-10-05-001 a 2-10-05-093
huecos: 5 y 52 (los reservan las dos apartadas)
rastro: 91 apuntes
```

---

## Las tres decisiones de este caso, y cómo se resolvieron

> Se dejan escritas porque **vuelven a salir en cada cliente**: son las tres
> preguntas que hay que contestar antes de subir cualquier hoja.

### 1. `2-1-00-00 PROVEEDORES` → `2-10-05-005`

Esta cuenta **no admite movimientos**: es la que agrupa a las otras sesenta de la
serie `2-1-00-XX`. La hoja la manda al `2-10-05-005`, como un proveedor más.

Casi seguro es un arrastre de haber marcado toda la columna: una concentradora
no es un renglón de detalle. Lo que probablemente debería pasar es que fuera
`2-10-05` —la concentradora destino, que ya existe— o que se quede donde está.

**La herramienta la aparta y lo dice.** Moverla como un detalle más dejaría a sus
hijas colgando de un código que ya no existe, y *eso* sí descuadra el balance —
que es justo lo que se quiere evitar. Si de verdad tiene que moverse, hay que
marcar la casilla a propósito.

### 2. `2-1-00-50 FARMACIAS DE SIMILARES` → `2-10-05-052`

Parece un proveedor normal, pero está marcada como que **no admite
movimientos**. Si eso es un error de captura, lo que hay que arreglar primero es
esa marca, no el código. La herramienta la aparta por el mismo motivo que la
anterior.

Mientras las dos queden fuera, la serie tiene **dos huecos: el 005 y el 052**. No
es un fallo: son los números que la hoja les reserva.

### 3. Los proveedores duplicados → se quedan con dos cuentas

TEJADA MARTINEZ y ESTACION CUSTODIA tienen dos cuentas cada uno. **Decisión
tomada: no se fusionan ahora**; se renumeran por separado y se unifican después,
con la pestaña «Por nombre» del normalizador, que suma las aperturas.

Por eso se aplicó con la casilla de fusiones **apagada**. Conviene saber el
coste: cada duplicado gasta dos números de la serie en vez de uno. Si en el
próximo cliente se prefiere al revés, fusionar **antes** de renumerar deja la
serie más corta.

---

## Lo que el archivo destapó de paso

**Hay proveedores duplicados.** Dos pares de cuentas distintas con el mismo
nombre:

| Nombre | Cuenta 1 | Cuenta 2 |
|---|---|---|
| JESUS ENRIQUE TEJADA MARTINEZ | `2-0-00-00-003` → `003` | `2-10-05-001` → `053` |
| ESTACION CUSTODIA | `2-0-00-00-004` → `004` | `2-1-00-08` → `011` |

La hoja las renumera por separado, que es lo que pide, así que el duplicado
sobrevive con dos números nuevos. **Fusionarlas es otra operación** y está en la
pestaña «Por nombre» del normalizador, que suma las aperturas. Si lo que se
quiere es que queden como una sola, hay que hacerlo **antes** de renumerar: así
se gasta un número en vez de dos y la serie queda más corta.

**El agrupador no es uniforme.** De los 93, **33 llevan `201`** (Proveedores, el
genérico) y **60 llevan `201.01`** (Proveedores nacionales). Esta herramienta
**no toca el agrupador** — sólo el código. Si han de quedar todos en `201.01`,
eso se hace con el panel de la serie, que sí lo pone, y sólo a las que no tienen
ninguno.

**Hay bancos y dependencias entre los «proveedores»**: BBVA, HSBC, Santander,
Banorte, CFE, el IMPI, la Secretaría de Finanzas, el Municipio de
Aguascalientes. Contablemente varios de ésos no son proveedores
(`201`): un banco suele ir a acreedores diversos (`205`) o a préstamos, y un
impuesto a su propia cuenta de pasivo. **Eso no lo decide un programa**, pero
conviene mirarlo antes de dejar los 93 colgando de «Proveedores nacionales»,
porque el agrupador es lo que se le declara al SAT.

---

## Lo que la herramienta se niega a hacer

- **Trabajar con máscara de punto.** Manda corregir el separador primero.
- **Aceptar un destino que no encaja en la máscara** de la empresa. Se rechaza
  el renglón, con su número de fila.
- **Dejar que dos cuentas se queden con el mismo código.** Se rechaza la
  segunda, diciendo cuál.
- **Inventar una cuenta que no está en el catálogo.** Se lista aparte.
- **Mover una concentradora** sin que se marque a propósito.
- **Fusionar** sin que se marque a propósito. Y al fusionar, **suma los saldos ya
  calculados de cada periodo**: si no se sumaran, la balanza de los periodos
  cerrados se quedaría corta justo por el importe de la cuenta que desaparece.
- **Borrar la cuenta que se vacía.** Se desactiva. Borrarla dejaría el rastro
  apuntando a una fila que ya no está, y es el rastro lo único que contesta «esta
  cuenta antes se llamaba de otra forma, ¿cuál?».
- **Aplicar una simulación que ya no corresponde.** La huella cubre el catálogo
  **y la lista**: revisar un plan y aplicar otro distinto se rechaza.

---

## La receta, para el próximo cliente

1. **Exporta el catálogo a Excel** desde Contabilidad.
2. **Revisa y añade la columna** con el código que debe quedar. Deja en blanco
   lo que no se toca.
3. **Guarda una copia del Excel sin tocar**: es la foto de cómo estaba, y sirve
   para armar la hoja de vuelta atrás (la misma con las columnas invertidas).
4. **Simular** en el panel. No escribe nada. Mira cuatro números:
   - `se renumeran` — los que esperabas;
   - `SE FUSIONAN` — **debe ser 0** salvo que lo hayas decidido a propósito;
   - `no están` — debe ser 0; si no, la hoja no es de esa empresa o ya se aplicó;
   - `agrupan a otras` — las concentradoras que quedan fuera, repásalas.
5. **Aplicar.** Comprueba la balanza del mismo periodo antes y después: tiene que
   dar lo mismo al centavo.

Si la hoja está equivocada, la herramienta lo dice por su nombre — incluido el
caso de haber subido la de vuelta atrás, que detecta y nombra.

---

## Antes de correrlo en producción

- **Respaldo.** Son 91 cuentas de un contribuyente real.
- **El `NumCta` del Anexo 24.** Si el catálogo de esta empresa ya se envió por el
  Buzón, renumerar obliga a reenviarlo. NEXO no sabe qué se envió — sólo genera
  el XML — así que esa comprobación es tuya. Ver
  `REACOMODO_CATALOGO_REPLANTEO.md`, decisión D-2.
- **Decide antes lo de las dos cuentas apartadas** y lo de los duplicados: salen
  más baratos antes que después.
