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
COALESCE(fecha, visto_primera::date) < (CURRENT_DATE - '24 months'::interval)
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
