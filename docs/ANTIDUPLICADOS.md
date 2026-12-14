# Motor antiduplicados de pólizas

> Para que una operación económica se contabilice **una sola vez**, venga del
> XML, de la captura a mano o de un respaldo importado. Hecho el 14/12/2026.

---

## El principio

**Una factura sí puede tener varias pólizas legítimas.** La venta, cada cobro,
su nota de crédito, su cancelación. Lo que no puede repetirse es el **mismo
asiento** sobre el **mismo documento**.

Por eso la llave del motor no es el UUID: es **evento + UUID**.

Esto no es un detalle de diseño, es *la* decisión. Un antiduplicados que compare
sólo el folio fiscal impediría contabilizar el pago de una PPD —porque su
factura «ya está»— y eso rompe la contabilidad de quien tiene razón. Sería peor
que el duplicado que pretende evitar.

---

## Los tres niveles

| Nivel | Qué empata | Qué hace |
|---|---|---|
| **1 · Exacto** | Mismo evento y mismo UUID, **o** el comprobante ya está contabilizado por cualquiera de las tres vías conocidas | **Bloquea** |
| **2 · Datos fiscales** | Sin UUID que empate: mismo tercero, mismo folio, misma fecha | Avisa |
| **3 · Económico** | Misma fecha, mismo importe, mismo tercero | Avisa |

### Por qué sólo el nivel 1 bloquea

Un **falso bloqueo** detiene la contabilidad de alguien que tiene razón. Un
**falso aviso** sólo pide una mirada. No son errores simétricos.

Dos pagos iguales al mismo proveedor el mismo día son una operación
perfectamente normal; un folio repetido por el proveedor también existe.
Bloquear esos casos sería impedir la contabilidad correcta para evitar una
incorrecta, y eso siempre sale peor.

**Regla de la casa: se bloquea sólo lo que es seguro.**

### Las tres vías del nivel 1

Un CFDI puede estar contabilizado sin que su UUID esté en `origen_uuid`:

1. `journal_entries.origen_uuid` — la que pone el motor de NEXO.
2. `journal_lines.uuid_cfdi` — pólizas manuales o importadas que etiquetan el
   renglón. Se excluyen las de banco (`origen='BANCO'`): un pago conciliado
   etiqueta el CFDI pero **no** asienta el documento.
3. `journal_entry_cfdi.uuid` — el ligado de los respaldos de Contalink, cuyo
   `origen_uuid` es `CTLK:<hash>` y **nunca** el UUID del CFDI.

Sin la vía 3, reimportar un respaldo duplicaría el ejercicio completo.

---

## Las llaves

```
VENTA / COMPRA      <UUID>                  (el UUID pelón)
COBRO               COBROPUE:<UUID>
PAGO                PAGOPUE:<UUID>
NOTA DE CRÉDITO     NC:<UUID>
```

**VENTA y COMPRA comparten llave a propósito.** Un comprobante o lo emite la
empresa o lo recibe: nunca las dos cosas. Darles llaves distintas no protegería
de nada y rompería la idempotencia de todo lo ya asentado, que usa el UUID
pelón.

### Lo que NO se llavea por UUID

```
DEPRECIACIÓN        DEPRE-AAAA-MM           (activos-fijos.service)
NÓMINA DEL PERIODO  NOMINA-PERIODO:<id>     (nomina-poliza.service)
```

Estos dos se identifican por **periodo**, no por comprobante, y cada uno trae ya
su propia guardia. Inventarles un prefijo en el motor haría que la llave nunca
empatara con la real: la revisión **parecería** mirar y estaría ciega. Se
reconocen al leer (`eventoDeLlave`), que es para lo que sirven aquí: explicar
una póliza que ya existe.

La nómina **timbrada** sí usa el UUID del recibo, y cae en el camino normal.

---

## Dónde vive

En **`crearPoliza`**, que es el embudo por el que pasan el motor del XML, la
captura manual y los importadores.

Un camino que se olvide de revisar no puede existir si la revisión está en el
único lugar por el que todos pasan.

La revisión corre **dentro de la transacción** que va a insertar, así que ve lo
que esa misma transacción ya escribió.

### Qué se revisa dónde

- **En `crearPoliza`**: sólo el nivel 1, que es el único concluyente y el único
  que bloquea. Correr los niveles 2 y 3 ahí costaría dos consultas más por
  póliza para producir avisos que nadie va a leer en un proceso automático.
- **En las pantallas de captura e importación**: los tres, vía
  `POST /accounting/antiduplicados/revisar`, antes de guardar.

---

## Qué garantiza qué

**La garantía dura contra el duplicado es el índice único de la base**, no este
motor:

```sql
ux_journal_origen_uuid  UNIQUE (company_id, origen_uuid) WHERE origen_uuid IS NOT NULL
```

Es el que aguanta dos usuarios guardando a la vez. El motor hace dos cosas que
el índice no puede:

1. Avisar **antes** de intentar, con una explicación en lugar de un error de
   Postgres.
2. Ver los niveles 2 y 3, que el índice no alcanza.

Ninguno sustituye al otro, y el orden importa: primero se revisa, después se
intenta, y si la base rechaza igual —porque alguien se adelantó por
milisegundos— ese rechazo también se traduce a un mensaje entendible.

---

## La bitácora

Tabla `poliza_duplicados_log`: qué se intentó, cuándo, desde dónde y quién.
Guarda el nivel, si se bloqueó o sólo se avisó, y contra qué póliza empató.

**Nunca revienta hacia afuera.** Si la bitácora falla, la contabilidad sigue
funcionando: un log que tumba la operación que vigila es peor que no tener log.

---

## Lo que NO hace

- **No borra, no fusiona, no cancela.** Un duplicado ya asentado se corrige con
  su **póliza de reversa**, y eso lo decide el contador. Un barrido automático
  que borre o fusione asientos haría más daño que el duplicado.
- **No toca pólizas históricas.** La contabilidad no se reescribe hacia atrás.
- **No decide con IA.** El bloqueo es determinista: reglas sobre el UUID y el
  evento. Si algún día hay sugerencias aprendidas, van como aviso, nunca
  sustituyendo estas reglas ni modificando pólizas.

---

## La pantalla

**Contabilidad → Antiduplicados**, tres pestañas:

- **Intentos** — la bitácora. Qué se frenó, qué se avisó, quién y desde dónde.
- **Ya asentados** — duplicados que sí quedaron registrados, casi siempre de
  antes de que existiera el motor. Sólo se reportan. *Ojo: una factura y su nota
  de crédito pueden aparecer aquí y ser legítimas.*
- **¿Dónde quedó?** — busca un UUID o un RFC y dice en qué póliza quedó.
  Contesta «¿y esta factura dónde está?» sin saberse las tres vías de memoria.

---

## La API

```
POST /accounting/antiduplicados/revisar      ¿esto ya está contabilizado?
GET  /accounting/antiduplicados/registro     qué quedó en qué póliza
GET  /accounting/antiduplicados/bitacora     los intentos
GET  /accounting/antiduplicados/historicos   duplicados ya asentados
```

`revisar` recibe `{ evento, uuid, fecha, total, rfcEmisor, rfcReceptor, serie,
folio, origen }` y devuelve `{ duplicado, bloquea, hallazgos[] }`. Cada hallazgo
trae el nivel, si bloquea, el motivo en lenguaje normal, cómo empató y la póliza
contra la que empató (id, tipo, folio, fecha, evento).

---

## Cómo se probó

29 pruebas del motor, más el SQL ejercitado contra la base local dentro de un
`ROLLBACK`: los tres niveles encuentran lo que deben, la llave de COBRO **no**
encuentra la póliza de la venta, y el índice único rechaza el repetido.

El motor se **falsificó dos veces**:

| Sabotaje | Pruebas que fallaron |
|---|---|
| Quitar la separación por evento (la llave vuelve a ser el UUID pelón) | 3 |
| Aplicar el nivel 1b a todos los eventos (bloquearía los cobros) | 2 |

El segundo sabotaje destapó una prueba que **no probaba nada** —los mocks
devolvían vacío, así que el caso nunca se daba— y quedó reforzada. Está contado
en `ERRORES_Y_SOLUCIONES.md` #131.

---

Ver también: `BITACORA.md` (14/12/2026) y `backend/src/modules/accounting/antiduplicados.service.ts`,
que lleva el razonamiento completo en comentarios.
