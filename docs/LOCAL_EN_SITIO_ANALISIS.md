# Correr en una PC de escritorio: checador, factura y carta porte

> **DECIDIDO: no se hace** (sección 5). Lo que sí se hizo está en la sección 6.
>
> Análisis pedido el 2026-11-30. **La sección 4 es la buena**: el usuario agregó condiciones
> el mismo día y varias objeciones de las secciones 1 y 2 se caen. Se dejan porque explican
> POR QUÉ se caen.
>
> **No es un plan de trabajo todavía**: es qué hace falta,
> qué se gana y —sobre todo— qué se paga. Son **proyectos aparte** de la nube de NEXO: se
> reúsan las piezas ya probadas, no se copian (ver `[[productos-separados-reusar-nexo]]`).

---

## 0. Lo que hay que entender antes de decidir

Las dos propuestas suenan parecidas —«bajar un módulo a una PC»— y **no lo son**. La
diferencia está en una sola pregunta:

> **¿Lo que el usuario quiere de «local» se puede dar sin internet?**

- **Checador: SÍ.** Registrar una checada es escribir un renglón. No necesita a nadie más.
- **Factura: NO.** Timbrar es llamar al PAC, que llama al SAT. Los dos son servicios en
  línea. **Un instalador local NO da «facturar sin internet»**: da *capturar* sin internet
  y timbrar cuando vuelva la señal. Quien venda lo primero está vendiendo una cola de
  espera con otro nombre.

Eso solo ya separa las dos decisiones.

---

## 1. Checador en una PC de escritorio

### 1.1 De qué está hecho hoy (medido, no supuesto)

| Pieza | Qué es |
|---|---|
| Tablas propias | 8: `checador_config`, `checador_consentimiento`, `checador_empleado_horario`, `checador_evento`, `checador_kioscos`, `checador_rostro`, `checador_turnos`, `checador_asignacion` |
| Tablas AJENAS que necesita | 2: `companies` y **`nomina_empleados`** |
| Pantallas | 5 (kiosco, enrolamiento, campo, configuración, consentimiento) |
| Modelos faciales | **6.8 MB**, corren en el navegador (`frontend/public/models`) |
| El reconocimiento | Descriptor en el navegador → **el match 1:N se hace en el servidor**, por distancia euclidiana. Sin `pgvector`. |
| Backend | ~813 líneas en 2 archivos |

### 1.2 A favor

1. **Se acaba el problema de la cámara, que es el que duele hoy.** El kiosco falla cuando lo
   abren por `http://192.168.x.x`: `getUserMedia` sólo corre en **contexto seguro** y el
   navegador ni siquiera pregunta. En `localhost` el contexto es seguro **por definición**.
   Esto no es un beneficio teórico: es el pendiente abierto en `ERRORES_Y_SOLUCIONES.md` #12.
2. **Sigue checando sin internet.** Una nave con señal mala no para.
3. **El 1:N no cruza la red.** Con plantilla grande, la diferencia se nota.
4. **La biometría no sale del domicilio del cliente.** Es el argumento más fácil de defender
   frente a la LFPDPPP, y el más fácil de vender.
5. **Es vendible aparte** y no consume un usuario de NEXO (hoy el checador es gratis, así que
   no hay ingreso que proteger: hay ingreso que crear).

### 1.3 En contra

1. **EL CHECADOR NO ES UNA HOJA DEL ÁRBOL.** Es el punto más importante de todo el documento.
   La prenómina **lee sus tablas con SQL directo**, no por una API
   (`prenomina.service.ts:998` y `:1011`), y en la misma consulta hace **JOIN** entre
   `checador_empleado_horario`, `checador_turnos` y `nomina_empleados`. Partirlo no te deja
   «una app aparte»: te deja **una app aparte MÁS un protocolo de sincronización**, y lo
   difícil es el protocolo, no la app.
2. **La sincronización va en DOS sentidos.** Los empleados bajan (la plantilla vive en la
   nube) y las checadas suben. Dos sentidos es donde aparecen los conflictos.
3. **Hay que instalar Postgres.** De 193 migraciones, **87 usan cosas propias de Postgres**
   (triggers, `jsonb`, `uuid_generate_v4`, `ON CONFLICT`). SQLite **no es un cambio de
   cable**: o se empaqueta un Postgres embebido (~250 MB en el instalador) o se reescribe la
   capa de datos. Lo segundo no vale la pena para 8 tablas.
4. **El respaldo pasa a ser problema del cliente.** Hoy respalda Render. Una PC debajo de un
   escritorio no la respalda nadie —hasta que muere el disco—. Y lo que se pierde no es
   «datos»: son **las checadas, que son la prueba** en una junta de conciliación.
5. **Una versión por máquina.** Hoy se empuja y todos quedan iguales. Con instaladores
   aparece una matriz de soporte y un arreglo llega cuando el cliente quiera actualizar.
   Esto es lo que vuelve caro el producto, no programarlo.
6. **El reloj de la PC lo mueve quien tenga el teclado.** En la nube la hora es la del
   servidor. Para un registro que sirve de prueba, esto importa mucho más de lo que parece.
   Mitigable (sellar con hora del servidor al sincronizar, marcar las checadas hechas
   offline), pero hay que diseñarlo a propósito.
7. **La biometría queda en una máquina sin administrar**, probablemente sin cifrado de disco
   y con la contraseña de Windows compartida. La responsabilidad LFPDPPP no desaparece: se
   muda a donde hay menos control.

### 1.4 Si se hace, por dónde

Lo que vuelve **tratable** este caso: `checador_evento` es **append-only**. No se edita, no
se borra. Eso permite la sincronización más simple que existe:

- **Sólo sube, nunca baja** (salvo el catálogo de empleados y horarios, que sólo baja).
- **Idempotente** por `(kiosco, empleado, timestamp)`: reenviar mil veces deja un renglón.
- **La cola aguanta días.** Si no hay señal, se acumula; cuando vuelve, se vacía sola.
- La prenómina **deja de leer tablas** y pasa a leer lo que subió el checador. Ese cambio hay
  que hacerlo **en NEXO**, no en el producto nuevo.

Orden sugerido: (1) mover la frontera en NEXO —que la prenómina consuma eventos, no tablas—;
(2) recién entonces empaquetar el checador. Al revés se arma un producto que no se puede
conectar.

---

## 2. Factura y Carta Porte en una PC de escritorio

### 2.1 A favor

1. Capturar sin internet y timbrar después.
2. Los catálogos de Carta Porte en local responden al instante.
3. **Percepción de control** («mis datos en mi máquina»). No es técnico, pero es real y vende.

### 2.2 En contra

1. **Timbrar es ONLINE, siempre.** Ya dicho arriba, y es el techo de todo lo demás: el
   beneficio que la gente *cree* que compra es el único que el instalador **no puede dar**.
2. **El folio es un contador EN LA BASE** (`companies.next_invoice_folio`). Dos bases = dos
   contadores. Un cliente que factura desde la nube y desde el escritorio **repite folios**.
   El SAT no lo rechaza —él se guía por el UUID— pero la contabilidad y el control del propio
   cliente se rompen. Se arregla repartiendo **rangos de folio por sitio**, y eso es una
   decisión de diseño que hay que tomar antes de escribir una línea, no un ajuste.
3. **EL CSD VIVIRÍA EN EL ESCRITORIO.** Es el riesgo más grande de toda la propuesta. Ese
   archivo **es** la facultad de emitir comprobantes a nombre de la empresa. Hoy está cifrado
   en el servidor (AES-GCM, `csd_*_data`). En una PC de oficina, está a una laptop robada de
   que alguien facture como ellos. No hay arreglo técnico cómodo: o el CSD se queda en la
   nube (y entonces timbrar necesita red, otra vez) o se asume el riesgo por escrito.
4. **Cancelar, el complemento de pago y el estatus ante el SAT también son en línea.** Lo
   «local» cubre menos de la mitad del ciclo de vida de un CFDI.
5. **Los catálogos de Carta Porte son 2.7 MB comprimidos** (decenas sin comprimir) y **el SAT
   los cambia**. Un catálogo local viejo = timbrado rechazado con un mensaje que parece un
   error del programa.
6. **La factura tampoco es una hoja del árbol.** Alimenta pólizas, cobranza, DIOT y
   contabilidad electrónica. Una factura emitida en la PC que no suba deja un hueco en la
   contabilidad: exactamente el problema de «por clasificar» que ya está documentado en
   `RECUPERACION_ENLACES_RESPALDO.md`.
7. **Dos fuentes de verdad para el mismo RFC.** El problema más difícil de todo el documento,
   y no es técnico: **¿cuál de las dos es la contabilidad de la empresa?** Mientras no haya
   una respuesta de una sola frase, no conviene empezar.

### 2.3 La alternativa que da el mismo beneficio sin partir nada

Si lo que se busca es **aguantar sin señal**, hay un camino mucho más barato: **modo de
captura sin conexión dentro de la app que ya existe**. Una cola en el navegador que guarda la
factura capturada y la timbra cuando vuelve la red. Se gana lo mismo que con el instalador
—seguir trabajando sin internet— y no se paga **nada** de la lista 2.2: un solo contador de
folios, el CSD donde está, una sola contabilidad, una sola versión.

Si lo que se busca es **vender un producto de escritorio**, entonces es una decisión
comercial legítima y los costos de 2.2 son el precio. Pero conviene llamarlo por su nombre:
no se compra resiliencia, se compra un producto.

---

## 3. Recomendación

| | Recomendación |
|---|---|
| **Checador local** | **Sí**, es el buen candidato. Resuelve un problema que hoy existe (la cámara), tolera estar sin red por naturaleza y sus datos son append-only, que es lo que hace tratable la sincronización. **Pero primero hay que mover la frontera en NEXO**: que la prenómina consuma eventos y no haga JOIN contra las tablas del checador. |
| **Factura + Carta Porte local** | **No como instalador**, al menos no todavía. Lo que la gente quiere de «local» es justo lo que no puede dar, y el precio es el CSD en un escritorio, dos contadores de folio y la contabilidad partida en dos. Si el objetivo es aguantar sin señal, sale mucho más barato un **modo de captura sin conexión** en la app actual. |

### Lo que hace falta decidir antes de programar

1. **¿Cuál es la contabilidad de la empresa: la nube o la PC?** Una sola frase.
2. **¿Quién respalda la PC del cliente, y qué pasa si se pierde?** Para el checador la
   respuesta tiene consecuencias legales, no sólo técnicas.
3. **¿Cómo se actualiza una PC instalada?** (automático, aviso, o visita).
4. Para la factura, si se sigue adelante: **¿rangos de folio por sitio, o serie distinta?**
5. Para la factura: **¿el CSD baja a la PC, sí o no?** Si la respuesta es no, el instalador
   pierde su razón de ser y conviene el modo sin conexión.

---

# 4. REEVALUACIÓN con las condiciones del 2026-11-30

Condiciones que puso el usuario:

1. La máquina local **tiene internet alámbrico** y permanente.
2. **1 a 3 usuarios**, con **costo anual**.
3. Hay que **llevar el control de la reventa de los timbres**.
4. Se **conserva la ejecución en navegador** (servidor local + navegador, no app nativa).
5. **Todo vive en la máquina del cliente.**
6. El **timbrado sale en línea**, igual que hoy en nómina y facturas.

**Esto deja de ser «partir NEXO» y pasa a ser «NEXO edición en sitio».** Son dos proyectos
distintos y el segundo es mucho más tratable. Hay que rehacer las cuentas.

## 4.1 Objeciones de la sección 1 y 2 que SE CAEN

| Objeción anterior | Por qué se cae |
|---|---|
| «Timbrar es en línea, siempre» | Ya no es objeción: es la condición 6. Se acepta de entrada, no se pelea. |
| «No sirve sin internet» | Dejó de ser el objetivo. La máquina tiene enlace alámbrico. |
| «El folio se repite entre nube y PC» | Se cae **si y sólo si** el cliente está en la nube **o** en sitio, nunca en las dos. Con una sola instalación por RFC hay un solo contador. **Hay que escribirlo como regla**, no dejarlo al uso. |
| «Dos fuentes de verdad para el mismo RFC» | Igual: una instalación por RFC y el problema no existe. |
| **«El checador no es una hoja del árbol»** | **Se cae completo.** Esa objeción existía porque se iba a PARTIR el checador de la nómina. Si todo el ERP se muda junto, la prenómina y el checador quedan **en la misma base** y el JOIN sigue funcionando igual que hoy. No hay frontera que mover ni protocolo que inventar. |
| «Hay que reescribir el frontend» | Nunca hizo falta y ahora menos: se conserva el navegador, el build sale tal cual. |

## 4.2 El hallazgo que resuelve DOS problemas con una sola decisión

**El CSD no tiene que bajar a la máquina del cliente.** Verificado en el proveedor del PAC
(`sw-sapien.provider.ts:217`): *«no manejamos CSD/.key en nuestro backend, sólo en el vault
SW»*. NEXO manda el CFDI en JSON **sin sello** y SW lo sella con el certificado que ya tiene
cargado en su bóveda para ese RFC.

Es decir: **para timbrar no hace falta la llave privada en ningún lado del lado del cliente.**
El riesgo más grande de la sección 2.2 desaparece por construcción.

Y de ahí sale lo demás:

> Si el timbrado sale **a través de NEXO** en vez de ir directo al PAC, NEXO **cuenta cada
> timbre**. El control de la reventa de timbres —condición 3— **no hay que construirlo
> aparte: es consecuencia de dónde se pone el token.**

El corolario, y es una regla de diseño, no un detalle:

> **La instalación local NUNCA lleva el token del PAC.** Si lo llevara, el cliente timbraría
> sin que nadie cuente, y no habría ni control de timbres ni forma de cobrar los extras.

Esa misma tubería sirve para lo que falta: **la licencia** (sin licencia vigente, no hay
timbres — que es la única forma de licenciamiento que de verdad muerde en una máquina ajena),
**el respaldo**, **la actualización** y **el diagnóstico**. Cinco cosas por un solo cable.

**Matiz que hay que tener presente:** *cancelar* sí puede pedir el CSD (`b64Cer`, `b64Key`,
`password` — `sw-sapien.provider.ts:360-367`). Hay que verificar con SW si la cancelación
también se resuelve con el certificado del vault; si no, ése es el único punto donde la llave
tendría que viajar, y conviene que viaje **de la nube al PAC**, nunca al escritorio.

## 4.3 La arquitectura que sale de las condiciones

```
   MÁQUINA DEL CLIENTE                         NUBE (NEXO)
   ┌──────────────────────────┐                ┌────────────────────────┐
   │ Navegador  ──►  Node     │                │  Pasarela              │
   │                  │       │   ─ enlace ─►  │   · timbrado (cuenta   │
   │              Postgres    │   alámbrico    │     cada timbre)       │
   │           (TODOS los     │                │   · licencia 1-3 usr   │
   │            datos aquí)   │  ◄─────────    │   · respaldo cifrado   │
   └──────────────────────────┘                │   · actualización      │
                                               │   · diagnóstico        │
                                               └────────────────────────┘
```

Lo que se empaqueta en el instalador: Node + Postgres embebido + el build del frontend + los
catálogos del SAT. Del orden de **250–400 MB**. Es trabajo de empaquetado, no de rediseño.

## 4.4 Lo que SIGUE en contra (ya con las condiciones nuevas)

1. **CANIBALIZACIÓN — hoy es el riesgo más grande de todo el proyecto.** Con el precio
   vigente (08/12/2026: **$1,000 por usuario**, 250 timbres por usuario adicional), un
   cliente de nube con 3 usuarios paga **$36,000 al año** y trae 1,500 timbres mensuales. Si
   la licencia en sitio de 1 a 3 usuarios cuesta, digamos, $10,000 anuales, **todo cliente
   chico tiene un motivo para bajarse** — y los clientes chicos son justamente los más
   baratos de atender en la nube y los más caros de atender en sitio. El alza de diciembre
   agranda la brecha: entre más cara la nube, más atractiva la licencia. No es un problema
   técnico y no lo puedo resolver yo: **el precio anual tiene que salir de comparar contra
   los $36,000, no de lo que parezca razonable en abstracto.**
2. **NEXO se vuelve dependencia dura de la operación del cliente.** Antes la nube caída
   afectaba a quien estuviera trabajando; ahora, si la pasarela no responde, **ninguna
   instalación del parque puede timbrar**. Se cambió «no sirve sin internet» por «no sirve
   sin NEXO». Es mejor negocio, pero es más responsabilidad: esa pasarela necesita otro nivel
   de disponibilidad que el resto.
3. **Soporte a ciegas.** Hoy se mira la base en la nube para diagnosticar. En sitio, no. Cada
   llamada se vuelve pedir capturas de pantalla. *El costo de esto no es teórico: todo este
   proyecto se ha desarrollado sin poder ver las pantallas detrás del login, y se nota.*
   Mitigable con el canal de diagnóstico, pero hay que construirlo **desde el día uno**, no
   después de la primera instalación.
4. **El respaldo deja de ser las checadas y pasa a ser toda la contabilidad del cliente.** Un
   disco muerto se lleva pólizas, CFDI emitidos y expedientes. Con enlace permanente esto
   **se puede voltear a favor**: respaldo cifrado automático a la nube, incluido en la
   anualidad. Deja de ser un riesgo y se vuelve argumento de venta — pero si no se construye,
   es el riesgo más caro de la lista.
5. **Postgres en el instalador.** Sin cambio: 87 de 193 migraciones usan cosas propias de
   Postgres. Se empaqueta embebido.
6. **Actualización automática o matriz de versiones.** Con enlace permanente la automática es
   realista, y hay que hacerla **desde el principio** con su camino de regreso: una
   actualización que deje a un cliente sin facturar y sin forma de volver atrás es peor que
   no actualizar.
7. **La licencia de 1 a 3 usuarios es copiable.** La carpeta se copia y listo. La única
   defensa que muerde es la pasarela: sin licencia vigente, no hay timbres. Conviene que el
   conteo de usuarios lo valide **la nube**, no el binario local.
8. **El alta de un cliente se vuelve una visita** (o un asistente muy bueno): instalar,
   cargar el CSD en el vault de SW, sembrar catálogos, migrar lo que traiga de la nube.

## 4.5 Recomendación revisada

| | Antes | Ahora |
|---|---|---|
| **Checador en sitio** | Sí, pero moviendo antes la frontera en NEXO | **Ya no es un proyecto aparte**: es un módulo más de la edición en sitio. La objeción que lo complicaba desapareció. |
| **Factura + Carta Porte en sitio** | No como instalador | **Sí, viable** — porque el timbrado en línea se acepta de entrada y el CSD se queda en el vault del PAC. Deja de ser una apuesta técnica y pasa a ser una decisión de precio. |

**El orden que propongo**, y el primer paso no es programar:

1. **Fijar el precio anual contra los $27,000** de un cliente de nube de 3 usuarios. Si no
   sale la cuenta, lo demás no importa.
2. **La pasarela primero**, en la nube: timbrado contado + licencia. Es lo que vuelve el
   producto cobrable y es lo único que no se puede agregar después sin rehacer el resto.
3. **El instalador después**: Node + Postgres + build + catálogos.
4. **Respaldo y diagnóstico en la misma entrega que la primera instalación**, no en la
   segunda.
5. Confirmar con SW **si cancelar se resuelve con el certificado del vault**. Si no, hay que
   decidir cómo se cancela sin que la llave baje al escritorio.

---

# 5. DECISIÓN (2026-11-30): NO se hace la edición en sitio

**La decidió el usuario, y la razón es el SOPORTE.**

Aun con las condiciones de la sección 4 —que resolvían casi todo lo técnico: el CSD se queda
en el vault del PAC, el control de timbres sale de poner el token en la nube, el checador deja
de ser un problema de fronteras— **lo que no se resuelve es atender el parque instalado**.

Lo que pesó:

1. **Soporte a ciegas, cliente por cliente.** Hoy se mira una base y se diagnostica. Con
   instalaciones en sitio, cada llamada empieza pidiendo capturas de pantalla. Eso no escala
   con el tamaño del equipo.
2. **Es un costo que no para.** El instalador se hace una vez; el soporte se paga todos los
   meses de todos los años que el cliente tenga el producto instalado.
3. **Canibalización** (sección 4.4): el precio anual tendría que competir contra los $27,000
   de un cliente de nube de 3 usuarios, y los clientes que se bajarían son justo los más
   baratos de atender en la nube y los más caros de atender en sitio. Ingreso menor con costo
   mayor.

**No se descarta para siempre**, pero no entra al plan. Si alguna vez se retoma, el documento
ya trae el camino: pasarela primero (timbrado contado + licencia), instalador después,
respaldo y diagnóstico en la misma entrega que la primera instalación.

**Lo que SÍ salió de este análisis y sí se hizo:** la pregunta «¿de dónde actualizamos los
números?» se contestó y se programó. Ver la sección 6.

---

# 6. Lo que sí se hizo: traer los números de la fuente

En vez de mudar el programa a casa del cliente, se trajo **el dato** desde donde se publica.

## 6.1 Lo que se probó (y lo que NO existe)

| Qué se probó | Resultado |
|---|---|
| `datos.gob.mx` API CKAN (3 rutas) | **403 Forbidden** a un cliente servidor. No es intermitente. |
| `www.gob.mx/conasami/api/v1/levels` | **No es una API**: devuelve HTML. |
| Página de tablas de CONASAMI | **HTTP 200**, lista un PDF por año desde 1992. |
| PDF de CONASAMI 2026 | **HTTP 200**, 193 KB, **texto limpio y legible**. |
| Anexo 8 del SAT por URL armada | **404**. La ruta lleva la fecha del DOF (`Anexo-8-RMF-2026_DOF-28122025.pdf`) y no se puede adivinar. |

**Conclusión: no hay API oficial de ninguno de los dos.** Lo que hay es un PDF en un dominio
del gobierno, por HTTPS. Eso es lo que se usa.

## 6.2 Lo que quedó programado

- **Salarios mínimos: se bajan solos.** `bajarSalariosConasami(año)` abre la página estable de
  CONASAMI, busca el enlace del año, baja el PDF **sólo si es de gob.mx y por HTTPS**, y lee
  los dos montos vigentes. Probado contra el sitio real: **2026 → $315.04 y $440.87**;
  **2025 → $278.80 y $419.88** (los mismos que ya estaban capturados a mano).
- **Tarifa del Art. 96: se sube el PDF.** La ruta del Anexo 8 no se puede adivinar, así que se
  lee del archivo que suba el usuario — el mismo patrón de la CIF/CSF y la opinión del 32-D.

## 6.3 Las dos reglas que gobiernan esto

1. **PROPONE, NO APLICA.** Devuelve lo que leyó con su evidencia —de qué URL, qué renglón del
   PDF, qué año declara el propio documento— y alguien lo confirma. Un número fiscal
   equivocado que entró solo es peor que un campo vacío: **el vacío se ve, el número no**.
2. **Antes que leer mal, no leer.** El lector del Anexo 8 exige una tabla completa y coherente
   —renglones consecutivos, límites y porcentajes que suben— o no devuelve nada. El de
   CONASAMI se niega si la frontera sale menor que el general. *Ese guardia no es decorativo:
   atrapó un error real al escribir el parser, que leía el salario de la frontera como si
   fuera el general.*
