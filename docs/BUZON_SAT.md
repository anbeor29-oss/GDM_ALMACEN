# El buzón tributario, guardado

> Escrito el 15/12/2026, cuando el buzón dejó de consultarse en vivo y empezó a
> guardarse. Antes de tocar esto, lee «Por qué se guarda»: el resto del
> documento no tiene sentido sin eso.

---

## Por qué se guarda

El SAT retira del buzón lo que pasa de unos meses. Un requerimiento que llegó en
marzo y que nadie abrió **puede no estar en noviembre**: sigue existiendo para el
SAT —y el plazo corrió— pero ya no se puede volver a ver en el portal.

Mientras esto se consultaba en vivo, para perder un acto bastaba con no entrar a
esa empresa a tiempo. Y a las empresas sin movimiento **no entra nadie**: son
justo las que más riesgo tienen de que se les pase un requerimiento, porque nadie
abre su Panel fiscal en meses.

A eso se sumaban dos molestias menores pero diarias: cada visita a la pantalla
eran tres llamadas con e.firma al portal, lentas, para volver a traer lo mismo; y
no había forma de saber qué había ayer, que es exactamente lo que se pregunta
cuando aparece un crédito fiscal.

---

## Cómo funciona

**La pantalla lee del archivo. El portal se consulta cuando se pide.**

| Qué | Quién lo hace | Cuándo |
|---|---|---|
| Enseñar el buzón | `buzonDesdeArchivo` | cada vez que se abre la pantalla (instantáneo) |
| Preguntar al SAT y guardar | `sincronizar` | botón «Actualizar», y el repaso semanal |
| Bajar un PDF | `documentoDeEntrada` | al abrir un acto, si no estaba ya guardado |
| Borrar lo de más de 2 años | `purgarAntiguos` | después de cada sincronización |

Si el SAT se cae o la e.firma vence, la pantalla **sigue enseñando lo que había**.
Lo que no se puede hacer es traer lo nuevo, y eso se dice con todas las letras en
lugar de dejar la pantalla vacía.

### Se pide todo, no seis meses

`sincronizar` pide **24 meses**, que es el tope del proveedor. No es por
exhaustividad: **lo que se descarta hoy por «viejo» no vuelve a estar disponible
mañana**. El selector de «últimos N meses» de la pantalla filtra lo YA guardado;
no limita lo que se trae.

### El repaso semanal

Lunes **06:00 CDMX**, media hora después del barrido de cumplimiento, para no
pedirle dos cosas a la vez al proveedor con la misma e.firma. Recorre las
empresas activas con e.firma vigente —a las demás la llamada les fallaría de
todas formas— y un error con una no para el repaso de las otras.

**Nace apagado.** Se enciende con `ENABLE_BUZON_CRON=true` en Render, porque usa
las credenciales guardadas. Al arrancar, el registro dice cuál de las dos cosas
está pasando.

---

## Las dos reglas que no se pueden romper

Tienen prueba y sabotaje porque si se rompen **no dan error**: se pierde
información en silencio, y se nota meses después.

### 1. Lo leído no se desmarca

La bolsa de «pendientes» del SAT trae **todo** como no leído. Si cada
sincronización pisara el campo, un requerimiento ya atendido volvería a aparecer
como nuevo cada lunes. Por eso el UPDATE es:

```sql
leido = sat_buzon.leido OR EXCLUDED.leido
```

Una vez leído, leído. Lo mismo con `por_omision`.

### 2. Un documento bajado no se borra con un null

`guardarDocumento` se llama **también para apuntar un intento fallido**. Si no
protegiera el campo, un reintento que falla borraría el PDF bueno que costó bajar:

```sql
documento = COALESCE($4, documento)
descargado_at = CASE WHEN $4 IS NOT NULL THEN NOW() ELSE descargado_at END
```

Y por lo mismo, ningún campo que llegue vacío pisa el que ya había
(`COALESCE(EXCLUDED.campo, sat_buzon.campo)`): el listado del SAT viene con menos
datos que el detalle.

---

## La purga a dos años

Se mide por **la fecha del acto**, no por cuándo se guardó. Si midiera por
`visto_primera`, un requerimiento de hace tres años que se sincronizó ayer se
quedaría otros dos. Lo que no trae fecha se mide por cuándo se vio por primera
vez, que es lo más parecido que hay:

```sql
COALESCE(fecha, (visto_primera AT TIME ZONE 'America/Mexico_City')::date)
  < ((NOW() AT TIME ZONE 'America/Mexico_City')::date - '24 months'::interval)
```

Hace Seq Scan —el índice de `fecha` no sirve con el `COALESCE`— y está bien: la
purga corre una vez por sincronización sobre una tabla que no es grande.

**Por qué dos años y no para siempre.** Es una copia de trabajo, no un archivo
histórico. Un buzón de diez años por empresa acabaría pesando más que la
contabilidad, y nadie mira tan atrás. El respaldo de los XML, que sí es la fuente
de verdad, es otra cosa y no se purga.

---

## Los nombres de los campos salen del contrato, no de adivinar

**Esto es lo primero que hay que saber antes de tocar la integración.**

Durante meses el PDF de los comunicados no se bajó nunca, y el sistema decía
«sin documento adjunto» tan tranquilo. La causa no era el proveedor: el código
buscaba el documento en `archivo`, `contenido`, `pdf`, `documento`, `base64`…
—diez nombres plausibles, todos inventados— y el de verdad se llama
**`fileContent`**.

Adivinar nombres falla en el peor modo: **sin error**, devolviendo un `null`
que parece una respuesta legítima.

Los nombres viven en un solo sitio, `satgo-campos.ts`, copiados del esquema
publicado en `https://api.sat-go.com/swagger/v2/swagger.json` (leído el
15/12/2026):

| Objeto | El documento | El nombre | El motivo del fallo |
|---|---|---|---|
| `ComunicadoFile` | `fileContent` | `fileName` | `errorDescarga` |
| `NotificacionRow` | `pdfContent` | `pdfFileName` | `errorDescargaPdf` |
| `ActoADministrativoRow` | `pdfContent` | `pdfFileName` | — |
| `AcuseRow` | `pdfContent` | `pdfFileName` | — |

**Una notificación trae TRES documentos**, y los tres importan: la notificación,
**el acto** (que dice qué te requieren y de cuánto) y el acuse (que prueba desde
cuándo corre el plazo). Quedarse con el primero dejaba los otros dos fuera, y un
requerimiento sin su acto no se puede atender.

Hay una prueba que comprueba que un objeto con los nombres viejos **no** produce
documento: si alguien vuelve a adivinar, se entera.

### `comunicadosfiel` no sabe filtrar por id

El esquema sólo admite `descargar`. El `id` que se le mandaba se ignoraba en
silencio, y cada apertura bajaba el lote entero para tirar todo menos uno. Ahora
se aprovecha: al abrir uno, se guardan todos los que vinieron con PDF.

---

## Solicitudes de cancelación

`GET /api/v2/SatWebService/peticiones-pendientes` (por RFC receptor, **sin
e.firma**). Devuelve sólo los UUID, así que se cruzan con la bóveda para decir
de quién es la factura y de cuánto — un UUID suelto no le dice nada a nadie.

**Van arriba del buzón y en rojo** aunque no sean requerimientos: son lo único de
esta pantalla con un reloj de 72 horas. Si nadie contesta, la factura **se
cancela sola** por silencio, y si ya dedujiste su IVA eso te deja sin el
comprobante.

Aceptar o rechazar se hace en el portal del SAT. Aquí se avisa, que es lo que
faltaba — no se decide por nadie.

---

## «Descarga Exitosa: false»

Lo que se veía antes, al pie de un comunicado, en gris claro:

> Sin documento adjunto: el SAT mandó los datos pero no el PDF de este comunicado.

Y tres renglones más arriba, en la tabla de campos, el propio proveedor decía
`Descarga Exitosa: false`.

El campo llegaba y **nadie lo miraba**: entraba en los datos crudos, se pintaba
como un campo más, y el código que escribía el mensaje de al lado no lo
consultaba. Así que la pantalla deducía de un `null` algo que el `null` no dice.

Y la deducción era la equivocada. Cuando ese campo viene en `false`, **el que no
pudo bajar el documento es el proveedor**, no el SAT el que no lo mandó. Eso
cambia qué hacer: reintentar suele funcionar.

Ahora `notaDeDescarga()` lo lee —en camelCase, PascalCase y con guion bajo;
aceptando `false`, `'false'` y `0`— y el modal pinta la nota en ámbar con un
botón **«Reintentar la descarga»** que pide de nuevo con `?forzar=true`.

Ver ERRORES #140.

---

## El buzón se LEE, ya no se descarga

El reintento ayuda, pero no siempre. El PDF falla seguido —el SAT no siempre lo
entrega y el proveedor muchas veces no dice por qué— y en los **comunicados a
menudo no existe**: son un mensaje del portal, no un documento notificado. La
pantalla quedaba enseñando un aviso ámbar y nada que leer.

Ahora hay texto casi siempre, y sale de tres sitios:

| De dónde | Cuándo | Qué es |
|---|---|---|
| `texto_origen = 'pdf'` | El documento llegó | El contenido del acto, sacado con **PDFium** (el mismo motor que lee los estados de cuenta en Tesorería) |
| `texto_origen = 'encabezado'` | No llegó | La **ficha** de lo que el SAT sí mandó: asunto, autoridad, folio, fechas, estatus |
| `texto_origen = 'portal'` | Lo pegó el contribuyente | El **cuerpo completo** del comunicado, copiado del portal del SAT |

### Por qué el cuerpo de un comunicado hay que pegarlo

El contrato de SatGo tiene **un solo endpoint** de comunicados y su
`ComunicadoFile` tiene exactamente diez campos:

```
id  titulo  fechaComunicado  enlace  fileContent  fileName
fechaDescarga  descargaExitosa  errorDescarga  esLeido
```

Ninguno lleva el cuerpo. **El SAT lo publica como HTML dentro de su portal**,
desplegable con el signo «+» del renglón, con tablas de periodos, importes y
diferencias. No es un adjunto, y el proveedor entrega adjuntos. Por eso
`descargaExitosa:false` con `errorDescarga` vacío no es una avería: es la
descripción exacta de la situación. Se comprobó tres veces —swagger,
repositorio del proveedor y colección Postman— y las tres dan lo mismo.

Así que el botón «Reintentar la descarga» **ya no sale en los comunicados**: no
podía funcionar nunca. En su lugar está **«Pegar aquí el texto del
comunicado»**.

Guardarlo aporta lo que el portal no da: **permanencia**. El buzón del SAT no
conserva los comunicados para siempre; NEXO guarda veinte años. El día que el
SAT lo quite, esa copia será la única que haya.

Se anota **quién** lo pegó (`texto_por`) y **cuándo** (`texto_at`). No es
burocracia: ese texto no viene del SAT, lo transcribió una persona, y dentro de
tres años hay que poder distinguir lo que certificó el SAT de lo que copió
alguien.

Dos reglas, las dos con prueba y sabotaje: **un texto en blanco no se guarda**
—dejaría el registro afirmando que hay cuerpo, con fecha y firma, cuando no hay
nada— y **si el `UPDATE` no toca ninguna fila se dice**, en vez de contestar
«guardado» y perder el texto en silencio.

La ficha encabeza diciendo *«El SAT no entregó el documento del requerimiento.
Esto es lo que sí mandó:»*. Es deliberado: un requerimiento siempre dice más que
su ficha, y enseñarla sin distinguir haría creer que eso es todo.

Tres decisiones que conviene no deshacer:

- **El texto se extrae en `guardarDocumento`**, el único sitio por el que pasa
  todo documento que se guarda. Repartirlo entre los llamadores —el repaso
  semanal, abrir una entrada, el reintento— era garantizar que alguno se
  quedara sin él.
- **Se leen los TRES documentos**, no el primero: la notificación dice que te
  notificaron, el **acto** dice qué te piden y de cuánto, y el **acuse** desde
  cuándo corre el plazo. Hay pruebas que lo sostienen (ERRORES #154).
- **El PDF se sigue guardando.** Un texto extraído no es el respaldo ante el
  SAT; es para leer. Y un reintento fallido no borra ni el PDF ni el texto que
  ya se había conseguido.

La ficha **no se guarda**: se deriva de `datos`, que ya está en la fila. Una
copia envejecería sola el día que el SAT mande un campo más.

---

## La alerta de requerimientos

Un requerimiento obliga y corre plazo; un comunicado no. El resto del buzón es
por empresa, pero quien lleva varias no puede ir abriendo el panel de cada una
—y cuando se entera, el plazo ya corrió—.

`GET /satgo/consultas/buzon/requerimientos` mira **todas las empresas del
usuario** de una vez y devuelve lo único que hace falta para reaccionar: qué
llegó, **de qué empresa**, autoridad y folio. Se pinta arriba del Panel fiscal,
antes del título, y si no hay ninguno no ocupa sitio.

Es un **aviso, no una lectura**: no trae el documento ni el texto, y el botón
lleva al portal del SAT. Los requerimientos se atienden allí, no aquí, y fingir
lo contrario haría perder el tiempo justo cuando menos hay.

---

## Siempre hay una salida al portal

Cuando el documento no baja, el enlace directo al acto sólo existe si el
proveedor lo manda —y **muchas veces no lo manda**: se comprobó con un comunicado
real en el que SatGo devolvió el encabezado y nada más, sin PDF, sin nombre de
archivo, sin motivo del error y sin enlace—.

Por eso el modal cae siempre al buzón tributario, que está en la misma dirección
de siempre:

    https://www.sat.gob.mx/portal/public/tramites/buzon-tributario

(`buzontributario.sat.gob.mx` no responde; no se use.) Dejar sólo el botón de
reintentar era dejar sin camino a quien ya lo había pulsado tres veces.

---

## Lo que se niega a hacer

- **No borra nada que el SAT siga publicando.** La purga mira la fecha del acto,
  no si sigue o no en el portal.
- **No marca leído lo que no se pudo abrir.** Sólo cuando vino el documento.
- **No vacía la pantalla cuando el portal falla.** Lo guardado se enseña igual.
- **No baja PDFs en el listado.** Son cientos de kilobytes por renglón; se bajan
  al abrir cada acto, y una vez bajados no se vuelven a pedir.
- **No decide qué es un requerimiento.** Esa regla vive en `satgo.consultas`
  (`esRequerimiento`) y aquí sólo se guarda su resultado. Dos reglas acabarían
  discrepando.

---

## Antes de tocarlo

```powershell
cd E:\Obsidian\GDM_NEXO\backend; npx jest buzon satgo-campos
```

93 pruebas entre `satgo-campos`, `buzon-archivo`, `buzon-sync` y `buzon-clasificacion`. Y el
ensayo contra Postgres, que es el que prueba los tipos del driver —las fixtures
escritas a mano no lo hacen (ERRORES #136):

```powershell
cd E:\Obsidian\GDM_NEXO\backend; npx ts-node --transpile-only scripts/ensayo/buzon.ts
```

Monta entradas de verdad, comprueba las dos reglas de arriba contra la base,
prueba la purga con una entrada de hace tres años, y limpia lo que metió.

Y el del texto y la alerta, que es el que encontró que la columna del nombre de
la empresa se llama `business_name` y no `name` —un mock nunca lo habría visto—:

```powershell
cd E:\Obsidian\GDM_NEXO\backend; npx ts-node scripts/ensayo/buzon-texto.ts
```

---

## Por que a veces NO hay contenido que leer (contrato, 17/12/2026)

Esto esta comprobado contra el contrato completo de SatGo —42 rutas, todos los
esquemas— y no es una suposicion. Conviene no volver a buscarlo:

**El contenido del buzon viaja SOLO como PDF.** No hay ningun campo de cuerpo de
texto:

| Esquema | Campos |
|---|---|
| `ComunicadoFile` | id, titulo, fechaComunicado, enlace, **fileContent**, fileName, fechaDescarga, descargaExitosa, errorDescarga, esLeido |
| `NotificacionRow` | rowIndex, rowKey, folio, autoridad, acto, fecha, esSeleccionado, pdfDescargado, **pdfContent**, pdfFileName, errorDescargaPdf, **actoAdministrativoRow**, **acuseRow** |

En todo el contrato, los unicos campos llamados `texto`, `cuerpo`, `mensaje` o
`descripcion` son de OcQr, PeticionesPendientes y Repse: nada que ver con el
buzon.

**El endpoint tiene un solo parametro util.** `comunicadosfiel` acepta
`descargar` (booleano, por omision `true`) y nada mas. Ya lo mandamos en `true`.
Su propia descripcion dice que lo que baja es «el acuse (PDF)».

**El modulo `Descargas` NO sirve para el buzon.** Tiene cosas que suenan utiles
—`items/{itemId}/reintentar`, `items/{itemId}/archivo`— pero es para
constancias (CSF / OC), no para comunicados ni notificaciones.

### El repaso semanal baja TAMBIEN los comunicados (desde 17/12/2026)

Hasta esa fecha NO lo hacia: la consulta de pendientes pedia
`clase IN ('notificacion','requerimiento')`. Los comunicados quedaban con su
titulo y sin contenido, para siempre y sin aviso.

Van por una via propia porque se bajan distinto:

| | Notificaciones y requerimientos | Comunicados |
|---|---|---|
| Endpoint | `notificacionesfiel` | `comunicadosfiel` |
| Paginas | hay que recorrerlas | no, viene el lote entero |
| Coste | una llamada por pagina | **UNA llamada para todos** |
| Tope | en intentos | en escrituras |

El tope se respeta aunque la red ya este pagada: lo que cuesta a partir de ahi
es ESCRIBIR, y un buzon con años de atraso meteria miles de PDF en una corrida.
Lo que no entra hoy entra el lunes siguiente, de mas reciente a mas viejo.

Si la rama de comunicados falla, la corrida NO se cae: las notificaciones son
lo que corre plazo y ya estan guardadas. El fallo sale en `avisos`.

### Dispararlo A MANO, sin esperar al lunes

    npx ts-node scripts/buzon-repaso.ts                  # todas las empresas
    npx ts-node scripts/buzon-repaso.ts XAXX010101000    # solo ese RFC

Hace lo MISMO que el cron de los lunes y en el mismo orden: primero los
titulos, despues el contenido. Existe porque la pantalla solo sabe disparar el
primer paso: para saber si el contenido baja bien habia que esperar al lunes y,
si algo fallaba, esperar otra semana. Un ciclo de prueba de siete dias no es un
ciclo de prueba.

No escribe nada que el cron no fuera a escribir, y correrlo dos veces no
duplica: lo que ya tiene documento se salta.

### Consecuencia practica

Cuando llega `descargaExitosa: false` con `fileContent` vacio, NO queda nada que
pedirle al proveedor. Las dos salidas son:

1. **El enlace**, si viene. Lleva al acto en el portal del SAT. En los casos
   vistos hasta ahora llega vacio.
2. **El portal**, siempre. Por eso la pantalla pinta la salida al buzon
   tributario aunque no haya enlace.

### Lo que si se le puede reclamar a SatGo

`errorDescarga` esta en SU contrato y lo mandan vacio. Mientras no digan por que
fallo, no se puede distinguir «el SAT no tiene documento para este acto» de «no
pudimos bajarlo». Son cosas distintas: la primera no tiene arreglo y la segunda
si. Esta en PENDIENTES.

## Cuanto se guarda

**Todo el historial que el portal de.** El plazo son 240 meses (veinte anos),
que cubre entero el buzon tributario: existe desde 2014.

Hasta el 17/12/2026 eran **dos anos**, y se notaba: un contribuyente con
mensajes de 2016 veia once en su portal y dos en NEXO. Ver ERRORES #160.

El plazo vive en tres constantes que **tienen que ir del brazo**, y hay pruebas
que fallan si alguien separa una:

| Archivo | Constante | Para que |
|---|---|---|
| `buzon-sync.service.ts` | `MESES_MAXIMO` | cuanto le pide el repaso a SatGo |
| `satgo.consultas.service.ts` | `MESES_TOPE` | tope de la consulta; recorta si se queda corto |
| `buzon-archivo.service.ts` | `RETENCION_MESES` | cuando borra la purga |

La regla: **la retencion nunca por debajo de lo que se pide**. Si se baja, cada
lunes se vuelve a bajar lo que la purga borro el lunes anterior — trabajo
infinito y trafico de sobra contra el SAT, que es justo lo que puede hacer que
bloquee temporalmente.

En la pantalla, el selector «Ultimos» llega hasta **«Todo el buzon»**. No es el
valor de inicio porque el portal del SAT se vuelve lento con periodos largos.

**Ojo:** que NEXO pida veinte anos no obliga al portal a darlos. Si SatGo
devuelve solo lo reciente, lo viejo seguira sin aparecer — pero ya no sera por
nuestro recorte.

## Responder una cancelacion desde NEXO

Desde el 18/12/2026, las solicitudes de cancelacion se **aceptan o rechazan sin
salir de NEXO**. Antes la tarjeta roja terminaba diciendo «aceptar o rechazar
se hace en el buzon tributario del SAT», y mientras tanto el plazo corria.

- Endpoint: `POST /api/v2/SatWebService/procesar-respuesta?uuid=…&respuesta=…`
- **`respuesta` va SIN ACENTO**: `Aceptacion` o `Rechazo`. Con acento, el SAT lo
  tira y no dice por que. Hay prueba y sabotaje que lo fijan.
- El header `RFC` es el del **receptor** —quien decide—, no el del emisor.
- Requiere la **e.firma** del receptor. Sin ella la pantalla avisa de que hay
  que ir al portal, y de que el plazo sigue corriendo.

En la tarjeta, **«Rechazar» va primero**: es la opcion segura, porque conserva
la factura. Aceptar es irreversible y si ya dedujiste esa factura te quedas sin
el comprobante del gasto, asi que el boton peligroso no esta donde cae el dedo
por inercia. Las dos piden confirmacion nombrando emisor e importe.

Si el proveedor falla, **NO se enseña como respondida**: se dice que no se pudo
y que el plazo sigue corriendo. Un falso «listo» aqui cuesta la factura.
