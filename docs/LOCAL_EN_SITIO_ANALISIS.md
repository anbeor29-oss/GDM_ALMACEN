# Correr en una PC de escritorio: checador, factura y carta porte

> Análisis pedido el 2026-11-30. **No es un plan de trabajo todavía**: es qué hace falta,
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
