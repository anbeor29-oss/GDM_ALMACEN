# Reacomodo del catálogo de cuentas — estado real y qué hay que replantear

> **Fecha: 14/12/2026, tarde.** Todo lo que se describe aquí está **desplegado**
> (`gdmalmacen/main` en `568c4ae`, ZIP del hosting subido).
>
> **Para qué sirve este documento.** La herramienta nació de
> `NORMALIZADOR_CATALOGO_AUDITORIA.md`, que es la auditoría *previa* a
> programar. Ese documento ya no describe lo que hay: construirlo cambió tres
> suposiciones importantes y destapó una cuarta que nadie había mirado. Esto es
> el **estado verificado** y, al final, **las decisiones que faltan** — con mi
> recomendación en cada una, para que replantear sea elegir y no reconstruir el
> contexto.

---

## 1. Qué hay hoy

| Pieza | Qué hace | Verificado con |
|---|---|---|
| `mascara-cuenta.ts` | El álgebra: anchos, separador, `cabeEnMascara`, `siguienteCodigoHijo`, `normalizarAMascara`. | `mascara-cuenta.test.ts` |
| `normalizador-catalogo.service.ts` | **Diagnóstico, sólo lectura.** `deducirMascara` (aprende la estructura del propio catálogo, con % de certeza), `revisarCodigo` (5 clases de hallazgo), `diagnosticar`, `barridoDeMascaras` (todas las empresas). | `normalizador-catalogo.test.ts` |
| `renumerar-separador.service.ts` | Cambiar el separador de todo el catálogo (`-` ↔ `.`). Exporta `REFERENCIAS`. | `renumerar-separador.test.ts` |
| `corregir-catalogo.service.ts` | **Etapa 4.** Dos correcciones, cada una simular → ejecutar: adoptar la máscara deducida, y normalizar los códigos de certeza ALTA. | `corregir-catalogo.test.ts` (16) + 6 sabotajes |
| `admin-normalizador.routes.ts` | 6 rutas, todas con confirmación explícita. | — |
| `AdminNormalizador.tsx` | Diagnóstico + tres paneles de corrección, cada uno con Simular antes de Ejecutar. | — |

**Las tres correcciones nunca se ejecutan a ciegas:** cada una exige haber visto
su simulación, y el botón de ejecutar aparece después.

---

## 2. Lo que la construcción cambió respecto del plan

### 2.1 El UUID abarata la operación — pero la CONFIGURACIÓN guarda texto

Correcto y confirmado: `journal_lines.account_id` es un UUID, así que renumerar
no mueve ni una partida. **Falso** lo que se dedujo de ahí: que fuera «una
fila». Hay **11 columnas en 10 tablas** que guardan el código como TEXTO
(`accounting_cuentas_fijas`, las de nómina, bancos, activo fijo, productos…).
Se actualizan en la misma transacción, desde la lista `REFERENCIAS`.

El error no fue el análisis del UUID, sino dar por hecho que un enlace por UUID
era el **único** camino del código a los demás módulos.

### 2.2 R-1 (periodo cerrado) NO aplica a renumerar — verificado

La auditoría marcó como riesgo más serio que reasignar partidas en un mes
cerrado deja la balanza guardada diciendo una cosa y las pólizas otra.

**Eso sigue siendo cierto para MOVER partidas, y no para RENUMERAR.** Lo
comprobé contra la base:

```
accounting_period_balances.account_id | uuid | not null
  FK → accounting_accounts(id) ON DELETE RESTRICT
  UNIQUE (periodo_id, account_id)
```

Los saldos guardados apuntan **por UUID**, igual que las partidas. Renumerar no
los toca, ni siquiera los de un periodo cerrado, y por eso las correcciones de
la etapa 4 **no comprueban periodos cerrados** y no reabren nada.

> Esto era una decisión implícita. Queda escrita aquí: **es deliberada y está
> verificada.** Si algún día el reacomodo llega a mover partidas (§9, fusionar
> cuentas), R-1 vuelve a aplicar entero y ahí sí hay que detenerse.

### 2.3 LO QUE NADIE HABÍA MIRADO: el código se le publica al SAT ⚠️

No está en la auditoría ni en el documento original, y es lo que más pesa:

```ts
// contabilidad-electronica.service.ts
`<catalogocuentas:Ctas CodAgrup="${c.codigo_agrupador}" NumCta="${c.codigo}" ...`
`<BCE:Ctas NumCta="${f.codigo}" SaldoIni="..." ...`
```

El **Anexo 24** publica el código de la cuenta como `NumCta`, en el catálogo y
en cada renglón de la balanza. Es decir:

- Renumerar **después** de haber enviado el catálogo obliga a **reenviar el
  catálogo** con los códigos nuevos.
- Las balanzas ya enviadas quedan con códigos que el catálogo nuevo ya no tiene.
  Los importes y el `CodAgrup` no cambian —el agrupador no se toca nunca— pero
  el `NumCta` sí.

**El sistema hoy no avisa de esto ni lleva la cuenta de qué se envió.** Es la
decisión D-2 de más abajo, y en mi opinión es la que debe resolverse primero,
porque condiciona cuándo se puede reacomodar un catálogo (no sólo cómo).

### 2.4 Una máscara más corta que el catálogo rompe las cuentas nuevas

`digitosEnMascara` devuelve `null` cuando **sobran** dígitos. Si la configurada
es más corta que la que el catálogo usa de verdad, el motor no sabe numerar las
hijas de las cuentas que no caben. De ahí las guardias `noCabenAhora` /
`noCabenDespues`: una corrección que aumente ese número **se niega a ejecutarse**.

---

## 3. Lo que la herramienta NO hace

No es una lista de defectos: son límites elegidos, y cada uno es replanteable.

1. **No reestructura.** Cambia cómo se *escribe* un código, nunca **dónde
   cuelga**. Mover una cuenta de rubro, partir un nivel o cambiar la profundidad
   del catálogo no entra. Eso es reclasificar, y cambia los estados financieros.
2. **No decide los casos de certeza MEDIA.** Van a una lista de «a mano». Sin
   lectura inequívoca no propone, porque elegir una entre varias lecturas es
   inventarle la clasificación contable a esa cuenta.
3. **No fusiona duplicadas** — eso es `cuentas-duplicadas.service.ts`, otra
   pantalla, y sí mueve partidas.
4. **No toca `codigo_agrupador`** nunca. El código del SAT es del SAT.
5. **No reenvía nada al SAT** ni sabe qué se envió (ver 2.3).
6. **No ha corrido nunca contra un catálogo real con referencias.** En
   `gdmnexo_dev` las 11 columnas de texto estaban **vacías**, así que ese camino
   está probado con mocks y sabotaje, **no con datos**. En producción no estará
   vacío.

---

## 4. El caso real que disparó esto

De las capturas de producción, **BEOA730829LJ0 (ANTONIO BERNAL ORNELAS)**:

- 179 cuentas activas.
- El catálogo usa `#.#.##.##.###`; la configurada dice `#.##.##.###`. Certeza 99%.
- **Las cuentas nuevas se están numerando con la configurada**, o sea: cada alta
  ensancha el problema.
- 8 periodos cerrados con pólizas.
- 1 cuenta fuera: `2.10.05.001` JESUS ENRIQUE TEJADA MARTINEZ — «el segmento 2
  tiene 2 dígitos y el catálogo usa 1».

**Qué haría hoy la herramienta, en orden:**

1. *Adoptar la máscara* → `companies.mascara_cuenta` pasa a `#.#.##.##.###`. Las
   altas nuevas dejan de torcerse. Una fila, reversible, y se niega si empeora.
2. *Normalizar códigos* → los de certeza ALTA se reescriben con sus referencias
   en la misma transacción.
3. `2.10.05.001` **se queda a mano**, y correctamente: bajo `#.#.##.##.###` le
   falta un segmento, y repartir sus dígitos admite más de una lectura
   (`2.1.00.05.001`? `2.1.0.05.001`?). Elegir una es decidir de qué rubro cuelga
   ese tercero.

**Qué NO resuelve:** el punto 3 — que es justamente el que el usuario marcó como
«hay que decidirlo a mano». Hoy la pantalla lo *lista*; no ofrece ningún camino
para resolverlo. Ver D-4.

> **Nota.** En `gdmnexo_dev` esta empresa aparece **sin catálogo (0 cuentas)**:
> local y producción no tienen los mismos datos. Todo lo de arriba es lectura de
> las capturas, no una simulación ejecutada contra ese catálogo.

---

## 5. Las decisiones que hay que tomar

### D-1 · ¿El código es identidad o etiqueta?

Hoy la respuesta implícita es **etiqueta**: la identidad es el UUID, el código
se puede reescribir. Eso es lo que hace la operación barata.

**Mi recomendación: mantenerla, y escribirla.** Pero con una excepción
reconocida: para el SAT el código **sí** es identidad (2.3). O sea: etiqueta
puertas adentro, identidad puertas afuera.

### D-2 · ¿Qué se hace con lo ya enviado al SAT? ⚠️ *la que decide todo*

**Hecho verificado, y es el que ordena esta decisión: NEXO no sabe —ni puede
saber— qué se envió.** `contabilidad-electronica.service.ts` **genera** los XML;
el envío lo hace el usuario por el Buzón Tributario, con su e.firma, fuera del
sistema. No hay tabla de envíos ni la había: no es un olvido, es que NEXO nunca
estuvo en ese lado. En la base no existe ninguna tabla de envíos
(`%electronic%`, `%anexo%`, `%envio%`: cero).

Así que el sistema **no puede avisar solo**. Los caminos reales son:

| | Qué implica |
|---|---|
| **(a) Preguntar en el momento** | Antes de normalizar: «¿ya enviaste el catálogo de esta empresa al SAT?». Una pregunta, sin tabla. Barato y honesto: NEXO dice lo que no sabe en vez de callarlo. |
| **(b) Que el usuario lo marque** | Una casilla por periodo en la pantalla de contabilidad electrónica: «catálogo enviado». Con eso el diagnóstico ya avisa solo y se puede ofrecer el reenvío. |
| **(c) Bloquear si está marcado** | Rígido, y encima apoyado en un dato que lo pone el usuario a mano: si se le olvida marcar, el bloqueo no protege de nada. |

**Mi recomendación: (a) ya, (b) después, (c) nunca.** La advertencia tiene que
decir lo que de verdad pasa: *renumerar no cambia ningún importe ni ningún
`CodAgrup`; cambia el `NumCta` con el que se publicó el catálogo. Si ya lo
enviaste, habrá que reenviarlo con los códigos nuevos.*

### D-3 · Periodos cerrados: ¿avisar o bloquear?

Verificado que renumerar no los afecta (2.2). **Mi recomendación: seguir sin
bloquear, y decirlo en pantalla** («renumerar no altera saldos ni partidas: las
pólizas apuntan a la cuenta por su identificador interno, no por el código»).
Hoy el diagnóstico los lista sin explicar por qué no importan, que es peor que
no listarlos: parece una advertencia sin consecuencia.

### D-4 · Los casos de certeza MEDIA: ¿lista o asistente?

Hoy: una lista. **Mi recomendación: un asistente mínimo.** Para cada caso,
ofrecer las lecturas posibles con su cuenta padre y qué cuelga de cada una, y
que el usuario elija. No es adivinar — es enseñar las opciones y que decida
quien sabe. Es lo que falta para cerrar el caso de la captura.

### D-5 · ¿La reestructuración entra?

Mover una cuenta de rubro **sí** mueve partidas y **sí** cambia los estados
financieros. **Mi recomendación: fuera de esta herramienta.** Es `§9` /
`cambio-cuenta.service`, con R-1 entero encima. Mezclarlas haría que un botón
llamado «normalizar» pudiera cambiar un balance.

### D-6 · ¿Un botón o tres?

Hoy son tres correcciones independientes. **Mi recomendación: mantenerlas
separadas** —cada una falla por su cuenta y se entiende sola— y añadir arriba un
orden sugerido, porque adoptar la máscara antes de normalizar códigos cambia lo
que la segunda propone.

---

## 6. Por dónde empezaría

1. **El aviso del `NumCta`** (D-2, opción a). Es media pantalla de texto y es lo
   único que hoy puede salir caro de verdad: un catálogo ya enviado al SAT que
   se renumera sin que nadie lo sepa.
2. **Correr el diagnóstico en PRODUCCIÓN** para BEOA730829LJ0 y leer la
   simulación con referencias reales. En local eran cero; allá no.
3. **Adoptar la máscara** de esa empresa — una fila, reversible, y para la
   hemorragia de altas torcidas.
4. Después, con calma: el asistente de los casos MEDIA (D-4).

---

## 7. Antes de tocar un catálogo de producción

- [ ] Simular **allá**, no aquí. Las referencias locales eran cero.
- [ ] Leer la simulación entera: cuántas cuentas, cuántas referencias, qué va a mano.
- [ ] Respaldo de la base del día.
- [ ] Comprobar si esa empresa ya envió catálogo al SAT (D-2).
- [ ] Empezar por la máscara. Es una fila y se deshace.
- [ ] Después de normalizar códigos: abrir balanza y balance y cotejar que los
      totales son los mismos de antes. No deberían cambiar; verlo es barato.
