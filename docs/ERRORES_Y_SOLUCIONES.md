# Errores y soluciones — GDM NEXO

> Registro **curado** de errores que ya nos costaron tiempo, con su causa REAL, la
> solución que quedó y —muy importante— los intentos que **NO** funcionaron, para no
> volver a diagnosticar desde cero ni repetir un arreglo que ya resultó contraproducente.
>
> Es distinto de `BITACORA.md` (diario cronológico): aquí cada entrada es un
> **síntoma → cómo diagnosticarlo → causa → solución → qué NO hacer → límite conocido**.

---

## 1. «Network Error» al importar (Contalink u otro proceso largo)

**Síntoma.** La pantalla de import (p. ej. Contalink → «Subir pólizas») muestra un
recuadro rojo **«Network Error»**. A veces, al mismo tiempo, otras acciones fallan igual
(p. ej. **«No se pudo cambiar de empresa — Network Error»**).

**Cómo DIAGNOSTICAR (no suponer).**
1. `Network Error` de axios = **no llegó NINGUNA respuesta HTTP** (conexión cerrada/reset),
   no es un 4xx/5xx. No es timeout del cliente: el axios de este proyecto no pone `timeout`
   (default infinito).
2. Si **también** fallan acciones no relacionadas (cambiar de empresa), el **backend
   entero está caído**, no sólo el import.
3. Confirmarlo con el health del backend desplegado:
   ```bash
   curl -s https://gdm-almacen-backend.onrender.com/health
   ```
   Si `commit` es el esperado pero `uptime` se **reinicia** entre llamadas (y a ratos
   responde **502**), el proceso está en **crash-loop**: algo lo está matando.

**Causa raíz (la que nos mordió, 2026-11-16).** El import corre miles de pólizas en UNA
petición (decenas de miles de consultas → minutos). Mantener viva esa conexión con un
«latido» que escribe al socket en un `setInterval` **TUMBA el proceso**: cuando la conexión
ya está cerrada, `res.write` provoca un evento **`'error'` ASÍNCRONO del stream SIN
listener** → Node lo eleva a `uncaughtException` → el handler global de
`backend/src/index.ts` hace **`process.exit(1)`** → se cae **TODO** el backend (por eso
moría también «cambiar de empresa»).

**❌ Lo que NO hay que volver a hacer.**
- **NO** mantener abierta una petición HTTP larga para un proceso de minutos.
- **NO** escribir a `res` desde un `setInterval`/`setTimeout` (el «latido»
  `responderConLatido`, ya **eliminado**). Un error de socket sin manejar = `process.exit`.
- Recordar que `backend/src/index.ts` hace `process.exit(1)` en `uncaughtException`:
  **cualquier** excepción no atrapada (no sólo la del import) tira el servidor.

**✅ Solución que quedó (commit `eaa3dba`).** Patrón **trabajo en segundo plano + sondeo**:
- `backend/src/modules/accounting/import-jobs.ts`: registro en memoria.
  `correrImportEnFondo` difiere con `setImmediate` (para que el `res.json(jobId)` salga
  antes del parseo síncrono) y envuelve el trabajo en `.then/.catch` → **un error NUNCA
  escapa**, se guarda en el job, no puede tumbar el proceso.
- El POST (`/contalink/polizas`, `/contalink/catalogo`) **responde al instante con
  `{ jobId }`**; `GET /contalink/importar/:jobId` (aislado por empresa) da estado/avance.
- El front sube (0-40 %), obtiene `jobId` y **sondea** (40-99 %) hasta `listo`/`error`;
  **tolera reinicios** (reintenta) y un **404** = el job se perdió → «vuelve a subir, no se
  duplica» (el import es idempotente por hash `CTLK:*`).

**Regla general.** Todo proceso de más de ~15-20 s sobre HTTP va con **jobId + sondeo**,
nunca manteniendo la petición abierta ni escribiendo al socket para «ganar tiempo».

**El patrón en segundo plano resolvió el crash del latido** (ya no se cae por `uncaughtException`
del socket): CORS, ruta de avance y bundle en vivo verificados OK; con el backend ocioso el
`uptime` crecía sin reiniciarse.

**PERO el archivo GIGANTE SÍ revienta la RAM (OOM) — corregido 2026-11-17.** (El supuesto previo
de «no es OOM» era FALSO: salía de medir sólo la memoria RETENIDA tras el parseo, no el PICO
transitorio.) Al subir de verdad un libro de **todos los años (~8 MB)**, el parseo síncrono del
`.xls` **pasa de los 512 MB del plan starter** → el OS mata el proceso → crash-loop (`/health`:
`uptime` de ~113 s y luego **502**). Como el parseo corre en segundo plano (`setImmediate`), el POST
ya devolvió el `jobId`; el sondeo entonces falla y el front muestra **«Se perdió la conexión…»** (y
un POST durante el reinicio = **«Network Error»**). Eso cuadra con las dos capturas.

**✅ Arreglo (memoria del parseo, bajo riesgo, sin tocar la máquina de estados):**
- `XLSX.read(..., { cellFormula:false, cellHTML:false })` → mucha menos RAM por celda.
- `sheet_to_json(..., { blankrows:false })` → NO materializa las filas VACÍAS (son no-ops); en un
  libro con miles de blancos entre bloques eso ahorra el grueso del arreglo.
- `delete wb.Sheets[nombre]` tras procesar cada hoja → no quedan TODAS las hojas en RAM a la vez.
- **Medido:** la memoria del parseo bajó **de 14.6 MB a 7.7 MB (~mitad)** en el archivo de prueba, con
  **salida idéntica** (598 pólizas, 3 412 movs, 223 CFDI, 0 descuadres) → el pico del libro grande baja
  en proporción y debe caber en 512 MB.
- **Si aun así un libro fuera demasiado grande:** exportarlo **por AÑO** (idempotente, aditivo) o
  **subir la RAM** de Render (plan Standard) — eso lo resuelve para cualquier tamaño.

**Verificado (parser), idéntico antes y después del arreglo:** 598 pólizas, 3 412 movs, 223 CFDI,
0 descuadres.

---

## 2. CSD / timbrado — «No se pudo cargar la llave privada» (bad decrypt)

`bad decrypt` = la **contraseña NO abre la `.key`** (no es vigencia). Detalle y guía en
`docs/CSD_TIMBRADO.md` y la memoria [[csd-timbrado-llave]].

---

## 3. Codificar pólizas «Todo el año» → `date/time field value out of range: "2026-00-01"`

**Síntoma.** Al codificar las pólizas pendientes con **«Todo el año»** seleccionado, Postgres truena con
`date/time field value out of range: "2026-00-01"` y no se contabiliza nada.

**Causa raíz.** Con «Todo el año» el front mandaba `mes = 0`; en `polizas.service.ts` el helper
`iniDeMes(anio, 0)` armaba literalmente `${anio}-00-01` → mes 0 no existe → fecha inválida.

**❌ Lo que NO hay que hacer.** Parchear sólo el front (seguiría roto si cualquier otra pantalla manda
mes = 0). El arreglo va en el **helper**, que es el origen único.

**✅ Solución (commit `f7bd659`).**
- `iniDeMes`/`finDeMes`: **mes 1–12** = ese mes; **mes 0 o fuera de rango** = **AÑO COMPLETO**
  (`${anio}-01-01` … `${anio}-12-31`). Un solo lugar, cubre todas las pantallas.
- `DocsContabilizar.tsx` pasa `todoElAnio = (mes === 0)` a `generarVentas/generarCompras` (las rutas
  `…DelAnio` ya existían en el backend).

**Verificado.** `tsc` backend + frontend verde.

---

## 4. Libro diario (respaldo NEXO): «las pólizas de enero a septiembre 2026 no se suben» (RFC saj10120859a)

**Síntoma.** Al importar el `libro-diario.xls` de saj10120859a, las pólizas de **ene–sep 2026** no aparecen.

**Cómo diagnosticar.** Réplica FIEL del parser (`raw:true`, misma máquina de estados) corrida sobre el
archivo real, contando pólizas y omisiones **por mes**.

**Hallazgo (el archivo NO es el problema).** El `.xls` (OLE2/BIFF8 real) parsea al **100 %**:
**240 pólizas**, Dic-2025 → Nov-2026, **ene–sep completas (183)**, en **orden cronológico** (0 saltos),
con **1 sola duplicada real** (2026-01-20, «iva de comisiones bancarias»). Ni el parser ni `crearPoliza`
descartan por mes; el `UNIQUE (company_id, origen_uuid)` es **por empresa** (no colisiona entre empresas).

**Causa raíz (BD / visibilidad, no el archivo).** El faltante de ene–sep es de **estado de la base**, no del
parseo: (a) el import no completó contra esa empresa, o (b) las pólizas entraron pero **falta reconstruir la
balanza** (los estados leen los **saldos de los periodos**, no las pólizas directas). Oct-Nov 2026
probablemente ya existían «en vivo» (operación reciente), por eso sí se ven.

**Qué hacer.** Importar respaldo → en la **pantalla verde de resultados**, botón **«Reconstruir todos los
ejercicios»** (o Balanza de comprobación → **«Reconstruir año»** 2026). Para confirmar qué hay realmente,
contar pólizas por mes en la BD (consulta en `docs/DIAGNOSTICO_POLIZAS_SAJ.sql`).

**✅ Mejora defensiva (commit `9911e40`).** `fechaDeCelda()` en `contalink-import.service.ts` acepta la
cabecera «Fecha» como **serial de Excel, Date o texto** (ISO / DD-MM-AAAA). ANTES sólo se aceptaba número:
si un export la escribía como Date o texto, **TODAS** las pólizas se caían como «sin fecha válida» y no
entraba nada. (En este archivo venía numérica, así que no era la causa aquí, pero blinda el caso.)

**Límite conocido.** Si Oct-Nov ya existían en vivo, re-importar el respaldo los **duplicaría** (la
idempotencia CTLK sólo coteja contra imports CTLK previos, no contra pólizas en vivo). Revisar duplicados
por mes tras el import si aplica.

---

## 5. «Ene–sep 2026 no cargan» (AABA020418BW2): pólizas FANTASMA (encabezado sin renglones)

**Síntoma.** La balanza anual 2026 de ALEJANDRO AYALA BARBA muestra **ENE–SEP en 0** y solo
OCT–NOV–DIC con saldo. Al re-importar el libro diario dice **«0 creadas · 183 ya estaban»** y la
reconstrucción integral solo toca **«3 meses»**. (Antes se pensó —entrada #4— que era solo falta de
reconstruir; el dato real lo dio la combinación «ya estaban» + «3 meses» + balanza 0.)

**Causa raíz.** Las 183 pólizas de ene–sep **existen como ENCABEZADO (`journal_entries`) pero SIN
renglones (`journal_lines`)** — una importación previa a medias creó la cabecera y no las partidas.
Entonces:
- El candado de idempotencia contaba por `origen_uuid` (sin mirar renglones) → **«ya estaban»** →
  nunca se re-creaban.
- La balanza/`reconstruirIntegral` se derivan de `journal_lines` (`alimentarAnioDesdePolizas` hace
  `JOIN journal_lines`) → esas pólizas **no existen** para la balanza → ene–sep en 0 y solo 3 meses
  reconstruidos (Dic-2025, Oct, Nov, que sí tienen renglones).

**❌ Lo que NO sirve.** Solo «Reconstruir año» (no hay renglones que sumar). Re-importar el archivo
completo (decía «ya estaban» y no sanaba; además duplicaría oct-nov si ya existen en vivo).

**✅ Solución (commit de esta fecha).** El importador **SANA** las fantasma:
- La idempotencia ahora solo cuenta pólizas CTLK **que tienen renglones**
  (`AND EXISTS (journal_lines)`), así una fantasma NO se considera «ya importada».
- Antes de re-crear cada póliza, un `DELETE … WHERE NOT EXISTS (journal_lines)` **borra la fantasma**
  (nunca toca una con renglones) para evitar chocar con el índice único `(company_id, origen_uuid)`.
- El reporte añade «N sanada(s)». Tras re-importar → **«Reconstruir todos los ejercicios»**.
- Para no duplicar oct-nov (que ya estaban en vivo), se entregó un **archivo filtrado solo ene–sep**
  (`libro-diario-AABA-ene-sep-2026.xlsx`, generado del respaldo; verificado: 183 pólizas, 0 omitidas).

**Diagnóstico BD.** `docs/DIAGNOSTICO_POLIZAS_SAJ.sql` (parametrizable por RFC) — y para ver fantasmas:
`SELECT count(*) FROM journal_entries je WHERE je.company_id=… AND je.origen_uuid LIKE 'CTLK:%' AND NOT EXISTS (SELECT 1 FROM journal_lines jl WHERE jl.entry_id=je.id);`

**✅ CONFIRMADO funcionando (2026-11-18).** La pantalla «Periodos contables» del cliente mostró **«0 cerrados»** y
ene-sep en **«Sin saldos»** → NO era periodos cerrados, eran **fantasmas** (encabezado sin renglones). Lo que lo
resolvió, SIN desplegar: en el Web Shell de Render, `DELETE FROM journal_entries … AND NOT EXISTS (journal_lines)`
(borra los 183 encabezados vacíos) → re-importar `libro-diario-AABA-ene-sep-2026.xlsx` (ahora dice «183 creadas», ya
no «ya estaban») → **«Reconstruir todos los ejercicios»** → ene-sep con saldos. El auto-saneo del importador (commit
`62288e6`) hace lo mismo al re-importar, una vez desplegado.

**Límite conocido.** No se halló POR QUÉ la 1.ª importación dejó cabeceras sin renglones (crearPoliza es
transaccional); el saneo es idempotente y cubre el caso venga de donde venga.

---

## 6. «Al timbrar sale un error y se BORRA la pantalla» (pantalla en blanco)

**Síntoma.** El usuario da Timbrar, aparece un error y la **pantalla queda en BLANCO** (no se puede leer el error).

**Causa raíz.** DOS cosas encadenadas: (1) la app **no tenía ErrorBoundary**, así que un error durante el RENDER
desmontaba TODO el árbol de React y dejaba la página vacía; (2) el crash concreto era el **modal recordatorio de Uso
CFDI** (`TimbrarRecordatorio`, commit `7f9778d`): leía el catálogo SAT como `.data` y llamaba `.find()` →
`TypeError: o.find is not a function`. El catálogo de `api.getCatalog('usoCfdi')` viene en **`.data.entries`** (cada
entrada: `catalog_key` + `description`), NO en `.data`.

**Cómo diagnosticar.** Con el ErrorBoundary puesto, el error se LEE (ya no es blanco): `o.find is not a function` en
`tH` (ErpPrivado). DevTools → Console también lo muestra.

**✅ Solución (commits `d3c566e` + `aaf8c3c`).**
- **ErrorBoundary** (`components/ErrorBoundary.tsx`) envuelve el Router en `App.tsx`: ante cualquier crash de render
  muestra el error + detalle + botones (Copiar/Reintentar/Recargar) en vez de blanco. **Red de seguridad general.**
- Fix del modal: `const usos = Array.isArray((usosResp)?.data?.entries) ? … : []` y `u.catalog_key === uso`.
  El `Array.isArray` evita que vuelva a tronar aunque cambie la forma.
- `handleStamp` escribe el error COMPLETO (status+data) en la consola; blindado el acceso a `result.data`.

**❌ Lo que NO hay que hacer.** Dejar `.find()` directo sobre `response.data` de un catálogo sin verificar que es
arreglo (la forma es `{ success, data: { entries: [...] } }`, no un arreglo plano). Y no tener ErrorBoundary: un
error de render = pantalla en blanco imposible de diagnosticar.

**Límite conocido.** El ErrorBoundary SÓLO atrapa errores de RENDER; los de promesas (fetch/timbrado) van por try/catch.

---

## 7. Facturas PUE salían «Pendientes» e INFLABAN la cobranza

**Síntoma.** En el reporte de facturas (Excel/Historial) y en el menú de Facturas, folios PUE (p. ej. 295 y 300)
aparecían en rojo como «Pendiente» con saldo = total, aunque ya estaban pagadas. La cobranza se veía inflada.

**Causa raíz.** El saldo se calculaba `total − pagos − notas de crédito` para TODA factura. Una **PUE** (Pago en Una
Exhibición) se liquida con su forma de pago real **al timbrar** y **no lleva complemento de pago**, así que nunca
registra un `payment` → su saldo quedaba en el total completo. Sólo la **PPD** (Parcialidades/Diferido) lleva
complemento por cada pago y sí es cuenta por cobrar. Ver [[pue-ppd-cobranza-regla]].

**Cómo diagnosticar.** Una factura con `payment_method LIKE 'PUE%'`, timbrada y no cancelada, mostrando saldo > 0.
Los reportes de cobranza (`reports.service`) ya excluían PUE; el desajuste estaba en el **listado de facturas**
(`getInvoices`) y en el **historial** (`historial-facturas.service`).

**❌ Lo que NO hay que hacer.** Calcular el saldo de una PUE como `total − pagos`: nunca habrá pagos registrados, así
que siempre dará el total. No mezclar PUE con PPD en los controles de cobranza.

**✅ Solución (commit `7145a8e`).**
- `getInvoices` (invoices.service): el saldo y el pagado ahora llevan `CASE WHEN payment_method LIKE 'PUE%'` →
  `balance = 0`, `paid_total = i.total`, y se expone la bandera `es_pue`.
- `Invoices.tsx`: el badge de Estado muestra **«Pagada»** cuando la factura es PUE + timbrada + no cancelada
  (el saldo ya llega en 0 desde el backend).
- `historial-facturas.service`: en el mapeo, una PUE no cancelada se marca `PAGADA` (verde) con saldo 0.
- `reports.service` ya excluía PUE (sin cambios).

**Límite conocido.** La regla se basa en `payment_method`. Si una factura PUE se capturó con método vacío/incorrecto,
no se detecta como PUE; el método debe venir correcto del alta/timbrado.

---

## 8. Pólizas → Nómina (emitida): corridas de un mes no aparecían (se filtraban por día de PAGO)

**Síntoma.** En **Contabilidad → Pólizas → Nómina → Nómina emitida**, al elegir un mes concreto (p. ej. **julio 2026**)
la tabla salía vacía («Sin corridas de nómina») y el botón **«Bajar pendientes»** quedaba deshabilitado, aunque la
nómina de todo el año ya estaba generada/timbrada. En **«Todo el año»** sí aparecían.

**Causa raíz.** El filtro de mes del frontend tomaba el mes de **`fecha_pago`** (y si no, de `fecha_fin`). La
provisión de nómina es **devengo**: pertenece al mes que **cubre** la corrida, no al día en que se paga. Si a una
corrida de julio se le fijó `fecha_pago` en los primeros días de agosto (pago el 5 de agosto), caía en **agosto** y
julio quedaba vacío. Mezclaba fecha de **caja** con mes **contable**.

**Cómo diagnosticar.** Cambiar el selector de mes a **«Todo el año»**: si ahí aparecen las corridas pero en el mes
concreto no, el problema es el criterio de mes, no los datos ni el aislamiento de empresa. El endpoint
`/nomina/poliza-periodos` no filtra por fecha (devuelve todo); el filtro vivía sólo en `PolizasHub.tsx`.

**❌ Lo que NO hay que hacer.** Clasificar el mes contable de una provisión de nómina por `fecha_pago`. La fecha de
pago es caja; el devengo lo marca el periodo (`fecha_inicio`/`fecha_fin`, o el `numero` del mes para MENSUAL).

**✅ Solución (commit `1950b14`).**
- `PolizasHub.tsx` (NominaEmitida): nuevo `mesPeriodo(p)` → para **MENSUAL** usa `numero` (1–12); para lo demás, el
  mes de **`fecha_fin`** (cierre del periodo), con respaldo `fecha_inicio`/`fecha_pago`. El filtro `enPeriodo` ahora
  empareja `anio` + `mesPeriodo`, sin usar `fecha_pago`.
- La columna «Fecha» de la fila muestra `fecha_fin` (devengado) en vez del día de pago, para que concuerde con el mes.
- «Nómina recibida» no cambia: filtra en el backend por su propia fecha de CFDI (otra semántica).

**Límite conocido.** Una corrida SEMANAL que cierra el primer día del mes siguiente (p. ej. semana que termina el 1
de agosto) se archiva en ese mes de cierre. Es una convención consistente (el periodo cierra en agosto); si se
quisiera por inicio, se cambiaría a `fecha_inicio`.

---

## 9. Pólizas → Nómina (emitida) seguía vacía: la nómina se timbró FUERA del módulo de Nómina

**Síntoma.** Tras el arreglo #8, **Nómina emitida** seguía en «Sin corridas de nómina» y «Bajar pendientes»
deshabilitado, aunque la nómina de todo 2026 estaba timbrada. La **Nómina recibida** sí aparecía.

**Causa raíz.** La pestaña sólo leía las corridas del **módulo de Nómina** (`nomina_periodos` + `nomina_recibos`).
Esta empresa timbra su nómina en **otro sistema**: no hay corridas en el módulo; sus recibos sólo existen en la
**bóveda de XML** (`cfdi_recibidos`, `direccion='emitidos'`, `tipo_comprobante='N'`), que llena la descarga del SAT.
La recibida sí salía porque ésa siempre leyó la bóveda. Además, `/nomina/*` exige el módulo de Nómina
(`requireModule('nomina')`) y si falla, la tabla mostraba «Sin corridas» **sin enseñar el error**.

**❌ Intento que NO resolvió (registrado).** El #8 (mes por periodo devengado, no por `fecha_pago`) es correcto y se
queda, pero sólo arregla empresas que SÍ usan el módulo. Aquí no había corridas que filtrar.

**❌ Lo que NO hay que hacer.**
- Reconstruir las corridas DENTRO del módulo (crear periodos/recibos/trabajadores desde el XML): crear un trabajador
  exige confirmación explícita (importar-xml.service) y alteraría acumulados de ISR, PTU, aguinaldo y la revisión anual.
- Contabilizar la bóveda sin candados: los recibos que timbró el propio módulo TAMBIÉN están en la bóveda (su póliza
  de corrida no lleva los UUID) y los respaldos CPQ/CTLK pueden traer ya la provisión → se duplicaría el gasto.
- Poner las rutas bajo `/nomina`: quien timbra fuera puede no tener el módulo.

**✅ Solución (commit `da30148`).**
- Backend `sat-descarga/nomina-emitida-xml.ts` (puro, con pruebas Jest) + `nomina-emitida-xml.service.ts`: lee los
  emitidos tipo N de la bóveda cuyo **FechaFinalPago** cae en el periodo (mismo criterio devengado que el #8), los
  agrupa en **corridas** (tipo de nómina + periodo + fecha de pago) y arma la MISMA póliza de provisión que la corrida
  del módulo, con las cuentas de Asignación de cuentas → Nómina (percepciones 601 / subsidio 110 / deducciones
  216-205-213 / neto 210). El concepto se reconoce por su **clave SAT** (el catálogo de NEXO está indexado así); 011 →
  FONACOT, 009 → INFONAVIT; lo que no tiene concepto propio cae al «cajón» (039 / 004), rotulado y avisado.
- Rutas `GET /sat-descarga/nomina-emitida/corridas` y `POST /sat-descarga/nomina-emitida/contabilizar` (ADMIN).
- `crearPoliza` acepta `cfdis` opcional: liga los UUID en `journal_entry_cfdi` en la MISMA transacción.
- Candados: excluye los UUID de `nomina_recibos`; «ya contabilizado» = `cfdiYaContabilizado` (3 vías); `origen_uuid`
  = `NOMXML:<md5 de los UUID>` (doble clic choca); dedupe por UUID; sólo emisor = RFC de la empresa; el neto del
  detalle debe ser el Total del CFDI; red «posible duplicado» (otra póliza en las fechas con el mismo neto abonado
  fuera de caja/bancos o el mismo total de percepciones) → sale del bloque, se fuerza una por una confirmando.
- Frontend `PolizasHub.tsx`: «Bajar pendientes» SIEMPRE activo (baja corridas del módulo y luego busca y baja la
  bóveda); tabla «Nómina emitida en la bóveda de XML» con faltantes, posible duplicado, conceptos sin concepto propio
  y vista previa de la póliza (ojo); avisos de recibos sin XML, que no cuadran o de otro RFC.

**Límite conocido.** La póliza lleva la **fecha de pago** (igual que la corrida del módulo): una nómina de julio
pagada en agosto se lista en julio pero su póliza queda en agosto. Todos los «otros pagos» van a la cuenta del
subsidio (como en el módulo). La red de duplicado empata importes exactos: un respaldo que agrupó la nómina por mes
no se detecta (revisar antes de bajar esos meses).

---

## 10. Subcuentas de cliente/proveedor nacían con el agrupador del MAYOR (105 / 201)

**Síntoma.** En la **balanza (Reportes NIF)** aparecían terceros creados por el motor de pólizas con el agrupador
del rubro: `11025001 LUIS AMADOR TORALES DURON` con **105** y `21005001 PEDRO MARTINEZ HERNANDEZ` con **201**,
en vez de `105.01` y `201.01`.

**Causa raíz.** En `resolverOCrearSubcuentaTercero` (catalogo-terceros.service) el INSERT de la subcuenta copiaba
`control.codigo_agrupador`. Y `cuentaControl` busca el control por el agrupador **específico Y por su padre**
(`IN ('105.01','105')`) justamente porque *el mayor del respaldo suele traer el agrupador padre* — así que el
tercero heredaba **105 / 201**. La regla del propio proyecto es la contraria y está declarada en el mapeador:
`{ /CLIENTES/, agrupador: '105', hijos: '105.01' }` y `{ /PROVEEDORES/, agrupador: '201', hijos: '201.01' }` —
el **mayor** lleva el rubro, los **hijos** el específico.

**Por qué importa (no es cosmético).** Media app filtra por el agrupador ESPECÍFICO, así que esos terceros quedaban
invisibles: `listarSubcuentasTercero` (pantalla de subcuentas), **`saldosPorCliente` → cuentas por cobrar desde la
contabilidad**, `capturarTercerosEnCatalogo`, el enlace `customers.cuenta_contable` y hasta `reorganizarTerceros`
(filtra `['105.01','105.02','201.01','201.02']`, o sea *la herramienta de reparación tampoco los veía*). Además
el `ya`-existe de la propia función busca por `codigo_agrupador = ANY(['105.01','105.02'])`, de modo que si el
control elegido cambiaba, el tercero no se encontraba y se **duplicaba**. En la balanza sí salían porque los
estados financieros suman por PREFIJO (`suma('105')`), por eso se veía ahí y en ningún otro lado.

**Cómo diagnosticar.** En la balanza, una subcuenta de tercero (con nombre de persona/empresa) cuyo agrupador sea
`105` o `201` pelón. En SQL: `tercero_rfc IS NOT NULL AND codigo_agrupador IN ('105','201')`.

**❌ Lo que NO hay que hacer.**
- «Promover» a 105.01/201.01 toda cuenta con agrupador 105/201: el **mayor** (1-10-25-000) debe conservar el de
  rubro. Por eso la corrección exige `tercero_rfc IS NOT NULL` — un control nunca lo tiene.
- Pisar un agrupador específico ya puesto (p. ej. `105.02` capturado a mano): puede ser deliberado.

**✅ Solución (commit `6cd7ead`).**
- `resolverOCrearSubcuentaTercero`: el INSERT usa el agrupador **específico** (`agrup`, que sale del tipo + RFC:
  `XEXX…` → extranjero), no el del control. Al **ligar** una cuenta del respaldo, sólo se le pone el específico si
  venía vacío o con el del rubro; uno específico ya puesto no se pisa.
- Nueva `normalizarAgrupadorTerceros(companyId)`: corrige las que ya nacieron mal
  (`tercero_rfc IS NOT NULL AND codigo_agrupador IN ('105','201')` → `.01`/`.02` según el RFC).
- Se engancha donde el usuario puede ejecutarla: en el botón **«Asignar agrupador»** del Catálogo de cuentas
  (`POST /accounting/cuentas/asignar-agrupador`), que corre justo después de la herencia del padre —que es la que
  deja el 105—; también al inicio de `reorganizarTerceros` y dentro de `generarSubcuentasDeComprobantes`.

**Límite conocido.** Sólo corrige terceros con `tercero_rfc`. Las hojas del respaldo sin RFC que quedaron con
`105`/`201` no se tocan (no se puede distinguirlas del mayor sin adivinar): ésas se ligan al pasar el motor, o se
capturan a mano. **«Reorganizar terceros» sigue OCULTO** en el Catálogo (`false &&`, decisión del 2026-11-11), así
que la vía real es «Asignar agrupador».

---

## 11. Alta de cuentas: el código no respetaba la MÁSCARA ni rellenaba huecos

**Síntoma.** Al dar de alta una subcuenta, la pantalla prellenaba el código con
**`<código del padre>` + punto** (`1-10-25-000.`), que no es un código válido de ninguna máscara. El usuario pidió
la regla explícita: *«no nada más pongas el número, acuérdate que tienen un formato… pero primero revisa si puedes
rellenar los huecos de la serie de clientes o proveedores»*.

**Causa raíz.** La regla de numeración sólo existía para TERCEROS (`codigoSiguienteTercero`, que sí usa máscara y sí
rellena huecos). El alta general (`crearCuenta` + `ModalNuevaCuenta`) no tenía ninguna: validaba que el código
colgara del padre y que no se duplicara, pero aceptaba cualquier formato y no proponía nada.

**La regla (mascara-cuenta.ts).** Un catálogo mexicano numera con una máscara de segmentos de ancho fijo
(`#-##-##-###` → `1-10-25-001`), y el PRIMER segmento es el RUBRO: 1 activo · 2 pasivo · 3 capital · 4 ingresos ·
5/6 costos y gastos. De ahí las dos reglas:
1. **Formato** — el hijo de `1-10-25-000` es `1-10-25-001`, nunca `1-10-25-000.1` ni `1-10-25-000-001` (un segmento
   de más). El hijo conserva los segmentos del padre y sólo numera el suyo, así que el rubro queda garantizado por
   construcción: un pasivo NO puede colgar de un activo.
2. **Huecos** — se ocupa el PRIMER número libre (001, 002, 003…), no el siguiente al mayor: un alta nueva rellena el
   hueco que dejó una cuenta dada de baja y la serie sólo crece cuando ya no hay huecos.

**❌ Lo que NO hay que hacer.** Imponer la máscara a un catálogo HEREDADO con numeración propia: se rompería el alta
de quien importó su catálogo. La regla sólo se aplica cuando el PADRE ya está en la máscara.

**✅ Solución (commit `97a667e`).**
- `mascara-cuenta.ts`: módulo PURO con la regla (`siguienteCodigoHijo` rellena huecos, `normalizarAMascara`,
  `conMascara`, `cuelgaDeEnMascara`, `rubroDe`) + 16 pruebas Jest.
- `crearCuenta`: con el padre en la máscara, **genera** el código si no se escribió ninguno y **normaliza** el que
  se escriba (da igual `11025001`, `1-10-25-001` o `1.10.25.001`), para que el catálogo no acabe con tres formatos
  del mismo número. Sin máscara utilizable se respeta lo capturado (comportamiento anterior).
- `GET /accounting/cuentas/siguiente-codigo?parentId=` + `sugerirCodigoHijo()`.
- `ModalNuevaCuenta`: propone el código correcto al abrir y explica de dónde salió; ya no prellena «padre + punto».
- Clientes/proveedores ya cumplían la regla (`codigoSiguienteTercero`): se verificó, no se tocó.

**Límite conocido.** Escribir sólo el último segmento (`001`) se interpreta como `0-01-00-000` y falla el candado de
«cuelga del padre» — es ambiguo a propósito; el formulario ya propone el código completo. Queda duplicado el helper
`anchosDeMascaraCat` en catalogo.service (ruta de importación), pendiente de unificar con el módulo nuevo.

---

## 12. Checador: «Permission denied» en la cámara y pestañas atoradas en «Cargando…»

**Síntoma.** (a) Enrolar rostro, Abrir kiosco y Campo mostraban un cuadro negro con **«Permission denied»** en inglés;
(b) las pestañas Configuración, Kioscos y Registro se quedaban en **«Cargando…»** para siempre; (c) el kiosco y el
modo campo ocupaban toda la pantalla **sin ningún control para volver**.

**Causa raíz.**
- (a) Las tres pantallas hacían `catch (e) { setError(e.message) }` y pintaban el mensaje CRUDO del navegador. Ese
  texto es para el programador: no dice la causa (son 5 distintas con salidas distintas) ni ofrece reintentar. La
  causa que más se esconde: `getUserMedia` sólo funciona en **contexto seguro** (https:// o localhost); abierta por
  http:// o por IP de la red local el navegador **ni siquiera pregunta**, y el error igual sale como «permiso
  denegado», que es mentira.
- (b) `if (!f) return <p>Cargando…</p>` sin rama de error: si la petición fallaba, el estado nunca se llenaba.
- (c) Sólo había un engrane gris de 20 px arriba a la derecha, sin etiqueta: nadie lo encontraba.

**❌ Lo que NO hay que hacer.** Mostrar `e.message` de una API del navegador a quien está parado frente a la tableta;
y dejar una pantalla completa sin salida (heurística #3 de Nielsen: control y libertad del usuario).

**✅ Solución (commit `233f7b3`).**
- `components/CamaraAviso.tsx`: `revisarEntornoCamara()` comprueba contexto seguro y disponibilidad de la API ANTES
  de pedir la cámara; `diagnosticarCamara(e)` mapea `NotAllowedError` / `NotFoundError` / `OverconstrainedError` /
  `NotReadableError` a causa + pasos concretos en español; `<CamaraAviso>` los pinta con `role="alert"`, botón
  Reintentar de 44 px y un `<details>` con el detalle técnico para soporte. Tonos claro y oscuro, ambos AA.
- `components/BotonSalirPantalla.tsx`: salida fija arriba-izquierda, 44×44 px, foco visible. En el KIOSCO va con
  confirmación (equipo compartido: no debe salirse del modo registro por un roce); en campo, directa.
- Las tres pantallas de cámara reintentan de verdad (el efecto depende de `intento`, ya no hay que recargar).
- `TabConfig`: rama `q.isError` con la causa y botón Reintentar.
- Barra del Checador: pestañas y accesos de cámara **separados en dos grupos** (unas cambian el contenido, los otros
  abren pantalla completa), con `role="tablist"`/`aria-selected`, foco visible y microinteracción. Mismo esquema de
  color (`claseOpcion`), como pide [[opciones-menu-colores]].

**Límite conocido.** No se pudo verificar en ejecución: las pantallas están detrás del login y no se usan las
credenciales del usuario. Compila y empaqueta; **falta probar en la tableta real**. Si el «Permission denied» venía
de http://, el aviso ahora lo dirá — pero la solución de fondo es servir el checador por https.

---

## 13. Checador: el consentimiento biométrico se otorgaba con una PALOMITA (sin prueba de la firma)

**Síntoma.** Para liberar el enrolamiento facial bastaba marcar una casilla («El trabajador firmó el
consentimiento»). Nada obligaba a imprimir el convenio, ni a que el trabajador lo firmara, ni quedaba constancia de
nada. Además el engrane de «Administración» de las pantallas de cámara iba al MISMO lugar que el botón Salir —dos
controles para lo mismo, y uno de ellos prometiendo configuración que no daba—.

**Causa raíz.** El rostro es un dato personal **SENSIBLE** (art. 3 fr. VI LFPDPPP) y la ley pide consentimiento
**expreso y por escrito**. Una palomita en pantalla no prueba nada el día de una queja ante el INAI: no identifica
quién la marcó, ni que el trabajador haya leído o firmado algo. El orden real es físico (imprimir → firmar en papel
→ archivar la prueba) y el sistema no lo imponía.

**Cómo diagnosticar.** `SELECT aceptado, documento IS NOT NULL FROM checador_consentimiento` — si hay `aceptado =
true` con `documento` nulo, ese enrolamiento no tiene prueba de la firma detrás.

**❌ Lo que NO hay que hacer.** Dejar que una casilla de la UI sea la única evidencia de un consentimiento de dato
sensible. Y confiar en «¿se imprimió?» como prueba: que el navegador abra el diálogo de impresión no significa que
alguien haya firmado.

**✅ Solución (commit `fa3c821`).** El candado del enrolamiento pasa a ser la **evidencia**:
1. **Imprimir** el convenio (el texto ya existía en `ConsentimientoBiometrico.tsx`) → `impreso_at`.
2. **Firma autógrafa** en papel, por duplicado — fuera del sistema.
3. **Foto del convenio firmado** → `checador_consentimiento.documento` (data-URL, mismo patrón que la foto del
   trabajador y la de entregas de equipo). **Esa foto, y sólo esa, libera el rostro.**
- `enrolarRostros` rechaza si no hay foto («Falta la FOTO del convenio FIRMADO…») y si el consentimiento fue
  revocado, con mensajes que dicen qué hacer.
- `setConsentimiento` se volvió una actualización **por partes** (`impreso` / `documento` / `aceptado` / `notas`):
  antes era un upsert que pisaba `metodo` y `notas` en cada llamada, así que marcar «impreso» borraba lo demás —y
  un PUT sin `aceptado` lo ponía en `false` (`!!undefined`)—. Otorgar sin foto se rechaza; **revocar siempre se
  puede** (es derecho del trabajador) y al revocar se bloquea el enrolamiento, conservando el convenio como
  constancia de lo que se firmó.
- `pages/nomina/ConsentimientoFirmado.tsx`: los 3 pasos numerados con su palomita, en la pantalla de Enrolar y en
  Checador → Empleados. Dos formas de tomar la foto: con la cámara ya abierta (laptop, sosteniendo la hoja) y con
  `capture="environment"`, que en celular/tableta abre la cámara **trasera** —la buena para un papel—. La imagen se
  reduce a 1600 px y ~1.4 MB en el navegador; el backend rechaza arriba de ~2 MB.
- El botón de captura apagado ahora **dice por qué** lo está (heurística #1 de Nielsen).
- `components/AvisoCarga.tsx`: un solo componente para «no se pudo cargar X» + Reintentar, usado en Configuración,
  Kioscos y Registro (del día e historial). Las tablas enseñaban «Aún no hay kioscos» / «Sin registros» cuando lo
  que pasaba era que el servidor no contestaba: **afirmar que no hay datos cuando no se sabe**. El error va antes
  del vacío.
- Las 3 opciones de cámara pasan a **verde fuerte relleno** (`claseOpcionCamara`, green-700) para distinguirlas de
  las pestañas de configuración; con eso el rótulo «Abrir cámara:» salió sobrando. Se quitó el engrane redundante
  de Kiosco, Campo, Enrolar y Registro (todos iban al mismo `/checador` que Salir/Regresar).
- **Configuración salió de la fila de pastillas** (commit `a39dea2`): no es trabajo del día a día —se ajusta una
  vez y se olvida—, así que no debe competir con las pestañas que sí se usan a diario. Va como **engrane sin
  apariencia de botón** (ni relleno ni borde; el fondo sólo asoma al pasar el cursor) a la **derecha** de la barra,
  que es donde se busca un engrane. Sigue siendo `role="tab"`, así que su estado activo se ve con azul **+
  subrayado + fondo tenue**: color solo no basta (WCAG 1.4.1).
- Contrastes medidos, no supuestos: green-600 con texto blanco de 14 px da **3.3:1** y NO pasa AA; green-700 da
  5.0:1. Igual emerald-600 (3.8:1) → emerald-700 (5.5:1) en los botones, y emerald-500 → emerald-600 en la
  palomita de cada paso (3:1 para objetos gráficos).

**Límite conocido.** Sin verificar en ejecución (login) y el frontend no tiene corredor de pruebas: sólo `tsc` de
backend y frontend + build de producción. **Falta probarlo en la tableta real.** Consecuencia a tener presente: a
quien ya tenía `aceptado = true` por la palomita vieja **no se le podrá re-enrolar** hasta subir la foto de su
convenio firmado; los rostros YA enrolados siguen checando normal (la identificación no se tocó). El despliegue va
**primero backend y luego frontend**: con el backend viejo, un PUT sin `aceptado` apagaría el consentimiento.

---

## 14. Estado de cuenta de Stripe: cifras invisibles y comisión sin IVA desglosado

**Síntoma.** Al cargar el estado de cuenta de Stripe (cobrador de pagos) no salía ningún movimiento y el
documento parecía ilegible, aunque abierto en un visor se ve perfecto. Y la **comisión** —que Stripe cobra
con IVA incluido y descuenta del depósito— no aparecía en ninguna parte: se quedaba dentro del neto, así
que ni el gasto ni el IVA acreditable existían para la contabilidad.

**Cómo diagnosticar.** Volcar el texto del PDF e imprimir los **códigos de carácter**, no el texto:
`[...linea].map(c => c.charCodeAt(0))`. Si salen valores de **57344 a 63743** (U+E000–U+F8FF), el PDF
escribe con una fuente cuyo subconjunto de glifos no trae mapa a Unicode.

**Causa raíz.** DOS cosas distintas:
- El PDF de Stripe escribe la tabla con una fuente **sin `ToUnicode`**: cada cifra llega como un carácter
  del **área de uso privado**. La fecha «2026-10-01» llegaba como `2026·10·01` con los guiones en U+E088
  (506 glifos en el estado de octubre), y las cifras de los importes llegaban enteras en esa área — por eso
  sólo se veían los «$» sueltos. El renglón no empataba con ningún patrón y **el detalle se perdía en
  silencio**: nada avisaba. Los **saldos y los totales** sí se leen, porque van en la fuente normal.
- Stripe no es un banco y no se había modelado: no tenía lector propio, así que caía en el genérico.

**❌ Lo que NO hay que hacer.** Deducir qué dígito es cada glifo de uso privado: el orden del subconjunto
depende de cómo se generó el PDF, y **una cifra adivinada en contabilidad es peor que una cifra ausente**.
Tampoco meter movimientos en cero para «no dejarlo vacío»: eso ensucia la cuenta y descuadra el arrastre.

**✅ Solución (commit `679ea08`).**
- `limpiarPua()` quita los caracteres U+E000–U+F8FF y los **cuenta**. Con eso la fecha vuelve a ser legible
  («20261001») y el concepto y el tipo también; las cifras no se recuperan y **se avisa cuántos renglones
  se perdieron y qué hacer** (pegar el texto, o subir el CSV de «balance transactions» del portal).
- `extraerStripe()`, lector propio, con la regla que dio el usuario: lo que hay que **controlar** son el
  **saldo inicial y el final** y la **comisión con su IVA**; la cobranza se cuadra por el lado del CFDI en
  la conciliación bancaria. Los payouts vienen en **negativo** (salen a otro banco) y los cobros en
  positivo; cuando el signo está manda el signo, cuando no manda el TIPO.
- Un **cobro entra al saldo por su NETO**, no por el bruto: la comisión nunca llegó a la cuenta. Así cuadra
  el arrastre *y* la comisión queda como gasto aparte.
- **IVA de la comisión**: base = `total / 1.16`, IVA = la diferencia. Se guarda por mes en
  `bancos_estados_cuenta.comision_{total,base,iva}` (migración `2026-11-23b`) y se muestra al cargar. El
  desglose es **papel de trabajo**: para acreditar el IVA hace falta el CFDI que emite el cobrador.
- **Dos cuadres**: con movimientos legibles se valida el arrastre; sin ellos, la identidad del resumen
  (`inicial + actividad neta − pagos a banco = final`), que es justo lo que se pidió controlar.
- La detección exige **dos marcas** («Estado de Cuenta Stripe», o «Stripe» + comisiones/payout): la palabra
  «Stripe» sola aparece como contraparte de un SPEI en cualquier estado bancario.

**Probado.** 17 pruebas (`extractor-stripe.test.ts`), incluidas las de los glifos de uso privado, y una
corrida de punta a punta contra el PDF real de octubre 2026: detecta Stripe, saca 62,241.30 → 15,215.86,
desglosa 2,913.15 = 2,511.34 + 401.81 y cuadra.

**Límite conocido.** Del PDF con la fuente rota **no se recupera el detalle**: quedan saldos y comisión (y
los 27 renglones contados en el aviso). Para el movimiento por movimiento hace falta el CSV de Stripe, el
texto pegado, o el OCR —que desde el 08/12/2026 se pide con el boton «Leerlo con OCR» del propio aviso, sin
tocar Render; ver #109—.

---

## 15. Documentos que se abrían en una pestaña y no quedaban en «Descargas»

**Síntoma.** Varios documentos que genera NEXO se veían pero no se guardaban: la opinión de cumplimiento,
el documento legal de la baja, los acuses y declaraciones del SAT, la remesa y el complemento de pago se
abrían en una pestaña y, al cerrarla, había que volver a generarlos para archivarlos. Otros «descargaban»
pero el archivo a veces no aparecía.

**Causa raíz.** Dos patrones:
- `window.open(URL.createObjectURL(blob))`: eso **muestra** el documento, no lo guarda. Y si el navegador
  bloquea las ventanas emergentes, el botón parece no hacer nada.
- Descargas hechas a mano: `a.click()` **sin meter el enlace al documento** y con
  `URL.revokeObjectURL()` inmediatamente después. Firefox exige que el `<a>` esté en el DOM —si no, no
  descarga nada— y liberar el blob en el mismo instante puede abortar el archivo a medias. Ya existía
  `api.downloadFile`, que hace las dos cosas bien, pero diez sitios no lo usaban.

**✅ Solución (commit `679ea08`).** `api.verYDescargar(blob, nombre, ver)`: **siempre descarga** y además
abre la pestaña cuando la acción es «ver», así el archivo existe aunque la ventana se bloquee. Se barrieron
los sitios que abrían documentos (opinión, documento de baja, acuse IDSE, remesa, complemento de pago,
declaraciones y notificaciones del SAT) y los que descargaban a mano (notas de crédito PDF/XML, XML del
complemento, DIOT, nómina PF, diferencia cambiaria, asistencia, manifiesto, documentos legales, ZIP de
declaraciones, registro de asistencia) para que todos pasen por `downloadFile`.

**Lo que NO se tocó.** Las ventanas de **impresión** (ticket del POS, remesa en hoja, pólizas, convenio
biométrico): ahí abrir una ventana es el objetivo, no hay archivo que guardar.

**Límite conocido.** La **carpeta** la decide el navegador: ningún sitio web puede elegirla. Es «Descargas»
salvo que el usuario la haya cambiado o tenga activado «Preguntar dónde guardar cada archivo» — eso se
configura en cada equipo, no desde NEXO.

---

## 16. Cada pantalla tenía su propio estilo de pestañas

**Síntoma.** Las opciones (pestañas) se veían distintas según la pantalla: unas como pastillas verde
claro con la activa en azul —el esquema acordado—, otras subrayadas en azul, otras como bandeja gris con
la activa en blanco, otras en pastillas azul marino o violeta. El ERP se sentía como varios programas
pegados, y en algunas la opción activa casi no se distinguía.

**Causa raíz.** El helper `claseOpcion` (`utils/coloresOpciones.ts`) existía y lo usaban 28 pantallas,
pero siete se habían escrito antes o a mano. Una incluso repetía las clases literales del helper —mismo
color, escrito aparte—, que es la forma segura de desincronizarse el día que el esquema cambie.

**✅ Solución (commit `3c1b4a9`).** Barrido: todas las barras de opciones pasan por `claseOpcion` —
`Reports`, `Inventory` (bandeja gris), `AdminEmisores` (pastillas azul cielo), `ReportesFiscales` y
`ReportesEspeciales` (bandeja gris/violeta), `CuentasDuplicadas` (pastillas `primary`) y
`CodificacionRfc` (clases literales)—. Todas ganan además `role="tablist"`/`aria-selected`, anillo de
foco visible y la microinteracción del resto. **Configuración** ya sólo existe como opción en el
Checador y ahí quedó como engrane sin apariencia de botón (entrada 13).

**Lo que NO se tocó, a propósito.** Los **conmutadores y filtros** no son opciones de menú y no deben
verse como tales: Mensual/Anual del balance y del estado de resultados, «Ver: factura por factura / por
producto», las pastillas de filtro con contador de pólizas y codificación, Acumulado/Por periodo de
nómina y el orden del reporte de rotación. Pintarlos de verde los haría leer como navegación.

**Límite conocido.** Sin verificar en ejecución (login): `tsc` y build de producción. Si alguna pantalla
nueva vuelve a escribir su propia barra, el barrido se deshace — la regla es usar `claseOpcion` siempre.

---

## 17. Stripe: el acomodo del detalle (positivos por día, negativos uno por uno)

**Síntoma.** El lector de Stripe suponía tres columnas de dinero por renglón (importe · comisión · neto) y
metía el **neto** como depósito. El estado real trae **dos**: `amount` (con signo) y `fee`.

**Causa raíz.** Se dedujo el formato del encabezado del PDF en vez de preguntarlo. Con el formato real, el
depósito salía mal y el detalle no se podía cuadrar contra lo facturado.

**✅ Solución (commit `fca6747`), la regla que fijó el usuario.**
- **DEPÓSITOS**: los importes **positivos se SUMAN por DÍA** — un solo depósito por fecha, que es como
  entra la cobranza del día — y por su **importe**, no por el neto.
- **RETIROS**: los importes **negativos van UNO POR UNO** con su fecha (cada payout, cada cargo).
- **COMISIÓN**: la columna `fee` no es un importe aparte, se **retiene** del cobro. Sale del saldo como
  **un renglón por día** («Comisión Stripe retenida») y se totaliza con su IVA. No es un movimiento
  inventado: la cifra está en el documento, en su columna — y sin ese renglón el arrastre **no llegaría**
  al saldo final, porque es dinero que salió aunque el estado no lo imprima como movimiento.
- Se acepta también la fecha con **guiones** (`2026-10-03`), que es como la trae el CSV del portal; antes
  sólo se reconocía la pegada del PDF (`20261003`).
- **Regresión encontrada y tapada en el camino:** al aceptar fechas sueltas, el renglón del **resumen**
  («Resumen: Saldo inicial $62,241.30 **30 sep**) …») entraba como un movimiento de 62,241.30 y
  descuadraba todo. Dos candados: la fecha se busca sólo en la **cabeza** del renglón (un movimiento
  empieza por su fecha) y los renglones de totales se descartan por rótulo (`RX_RESUMEN_STRIPE`).

**Probado.** 19 pruebas en `extractor-stripe.test.ts` (dos cobros del mismo día que se suman en un
depósito, la comisión del día en su renglón, los negativos por separado, el arrastre al saldo final, la
fecha con guiones) y la corrida contra el PDF real, que sigue dando 62,241.30 → 15,215.86 y cuadra.

---

## 18. Las notificaciones del SAT llegaban sin contenido (se pedían como si fueran comunicados)

**Síntoma.** Al abrir un aviso del buzón («RESOLUCIÓN DE LA SOLICITUD DE DEVOLUCIÓN») sólo salían el
título, la fecha y «SERVICIO DE ADMINISTRACIÓN TRIBUTARIA». Ni el documento, ni el acuse, ni los datos del
trámite.

**Causa raíz.** Dos cosas:
- La pantalla llamaba **siempre** a `getComunicadoContenido`, también para los avisos. Un aviso **no está**
  en `comunicadosfiel`: la consulta devolvía el primer comunicado de la lista o nada, así que el modal se
  quedaba con el encabezado que ya traía del listado. **No había** función de contenido para notificaciones.
- El listado se pedía con `descargarNotificaciones:false` (correcto: bajar seis meses de PDF tardaría una
  eternidad) y `mapNotif` se quedaba con **cuatro campos** — acto, autoridad, folio, fecha — y tiraba el
  resto: medio y fecha de notificación, estatus, vencimiento, número de documento. Justo lo que hace falta
  para atender una notificación a tiempo.

**✅ Solución (commit `fca6747`).**
- `notificacionContenido(companyId, id)`: vuelve a preguntar con `descargarNotificaciones:true` a las **dos**
  bolsas (pendientes y notificadas, porque el id puede estar en cualquiera) y entrega **documento
  notificado**, **acuse** y **constancia** como archivos con su etiqueta — probando los varios nombres que
  usa el proveedor en vez de apostar a uno — más todos los campos del trámite.
- `datosPlanos()` conserva **todo** lo que mandó el SAT (menos los binarios) en `datos`, tanto en el listado
  como en el detalle. La pantalla los enseña como lista de rótulo→valor, con nombres legibles, sin tener que
  adivinar cómo se llama cada campo en el proveedor.
- El modal elige el endpoint por el **tipo** del renglón (`aviso` o `comunicado`), que ahora viaja desde el
  backend, y los documentos se abren con `abrirDoc` → quedan en **Descargas** (entrada 15).

**Límite conocido.** Sin probar contra el buzón real: hace falta e.firma vigente y plan de SatGo. Si el
proveedor nombra el documento de otra forma, el aviso saldrá **con todos sus datos pero sin PDF** — la
pantalla lo dice en esas palabras en vez de verse vacía, y agregar el alias es una línea.

---

## 19. La póliza de depreciación se generaba pero no se veía

**Síntoma.** Pólizas → Depreciaciones decía «Depreciación generada.» y nada más. Para ver **qué** se asentó
había que irse al Libro diario y buscarla.

**Causa raíz.** La pestaña sólo disparaba el generador; nunca listó nada. El control mensual se lleva ahí,
así que ahí faltaba la póliza.

**✅ Solución (commit `fca6747`).** La pestaña lista ahora **la póliza del mes** (folio, fecha, concepto,
estado e importe) y, al hacer clic en el renglón, **sus partidas** (cuenta, nombre, concepto, cargo, abono).
Se refresca sola al generar. Sin backend nuevo: reusa `GET /accounting/polizas?anio&mes` filtrando
`origen='DEPRECIACION'`. Cuando no hay, lo dice con su razón («si el mes no tiene activos depreciables, no
se genera ninguna») en vez de quedarse en blanco.

---

## 20. El bloque de depósito salía en todos los correos (y no había dónde escribir nada más)

**Síntoma.** Todo correo de cobro —y la prueba de SMTP— llevaba pegado el bloque «Datos para tu pago
(transferencia o depósito)» con el banco, la CLABE y la nota. A un cliente nuevo le sirve; a uno de años se
lo repetía cada mes. Y no había forma de añadir un párrafo propio: el cuerpo del correo era el texto fijo
del sistema y lo que se escribiera en ese envío, nada más.

**Causa raíz.** El bloque era incondicional: `sendInvoiceMail` lo armaba siempre que el caller mandara
`reference`, y `sendTestMail` lo enseñaba siempre. No existía ninguna bandera que dijera «este cliente ya
sabe dónde depositar», ni campo para un texto de la casa.

**✅ Solución (commit `80ebed6`).** Dos columnas en `companies` y dos controles donde se administran:
- `mail_incluir_deposito` — nace **APAGADA**, así que el bloque deja de salir. Se enciende por empresa
  (Datos de mi empresa → Texto de los correos, y Súper Admin → Emisor de facturas) y también **por envío**,
  en el modal de «Enviar por correo» de la factura: es dato para un cliente nuevo, no para repetírselo.
- `mail_texto_adicional` — el párrafo de la casa. La factura y el recibo de nómina conservan su cuerpo por
  omisión; esto se antepone a la firma y se escribe una sola vez. En cada envío se puede cambiar sin tocar
  la configuración.

La prueba de SMTP pasó a ser un **espejo** de lo que sale de verdad: enseña el párrafo y el bloque sólo si
están encendidos, y cuando no, lo dice con todas sus letras en vez de mostrar algo que el cliente no va a
recibir.

**Consecuencia que hay que saber.** El correo automático del cargo mensual (`issue-invoice`,
`cobro-prepago`) ya **no** lleva los datos bancarios hasta que se enciendan en la emisora.

---

## 21. El recibo de nómina se marcaba para correo y el correo nunca salía

**Síntoma.** En Nómina → CFDI se marcaba «enviar por correo» a los trabajadores y la columna «enviado»
jamás se prendía.

**Cómo diagnosticar.** `grep -rn "enviado_at" backend/src` — `nomina_recibos.enviado_at` se **leía** en tres
lados (listados, Excel, PDF) y **no lo escribía nadie**. No había ninguna ruta de envío.

**Causa raíz.** Sólo existía la mitad del flujo: `marcarEnvioPorCorreo` guardaba la decisión. El envío
«ocurre después», decía el comentario, pero ese después nunca se escribió.

**✅ Solución (commit `80ebed6`).** `envio-recibos.service` manda el recibo **TIMBRADO** con su PDF y su
XML, un correo por trabajador:
- Sólo lo timbrado. Un pre-timbre no ampara ningún pago y mandarlo invita al trabajador a guardarlo como si
  sí lo amparara.
- Un fallo **no detiene a los demás**: cada trabajador es un correo aparte y que el buzón de uno rebote no
  es razón para dejar sin recibo al resto. Lo que falló queda escrito en `enviado_error` y se ve en su
  renglón; sin eso el siguiente intento repite el error a ciegas.
- A quien ya se le mandó se **omite**, salvo que se pida reenviar.
- El **correo del trabajador** se resuelve `recibo.correo` → `empleado.email` (el recibo guarda una foto del
  correo al cierre; si el expediente se completó después, esa foto está vacía) y se puede **capturar en la
  misma pantalla**, que es donde se descubre que falta. Se escribe en los dos lados para no volver a
  capturarlo el mes que entra.
- El resultado se enseña renglón por renglón: «3 enviados» no dice a quién hay que capturarle el correo.

---

## 22. El check «ya cobré» se perdía al recargar, y no había cómo cobrar ni timbrar el complemento

**Síntoma.** En Súper Admin → Facturación, el check que habilita «Generar factura» se borraba al recargar la
pantalla. «Marcar pagado» era una palomita que no decía cuánto entró ni cuándo. Y no había ninguna forma de
emitir el complemento de pago.

**Causa raíz.** Tres cosas encadenadas:
- El check vivía en un `useState` del navegador: ni sobrevivía a un refresco ni distinguía un mes de otro.
- `marcarPagado` sólo ponía `status='PAGADO'`. Sin importe, fecha ni forma de pago no se puede emitir un
  CFDI tipo P — y esas facturas se emiten **PPD**, porque al facturar el cliente todavía no ha pagado. El
  SAT exige el complemento para toda PPD: sin él la operación sigue abierta aunque la lista diga «pagado».
- El cargo guardaba `factura_id` pero no el **consecutivo**: la lista decía «Facturado» y para saber cuál
  factura era había que irse a otra pantalla.

**✅ Solución (commit `80ebed6`).** Todo cuelga del cargo del periodo (`facturacion_mensual`):
- `listo_para_facturar` por (empresa, periodo). Se conserva dentro del mes y queda **limpio solo al cambiar
  de mes**, porque el mes nuevo es otro renglón: no hay nada que vaciar a mano ni un día en que alguien
  tenga que acordarse.
- `factura_folio`, `factura_uuid` y `emisora_id` al emitir. La lista enseña el consecutivo, el importe real
  del CFDI (con IVA y con los conceptos que se editaron), lo cobrado y el complemento.
- `cobrado_mxn`, `pago_fecha`, `pago_forma`, `pago_nota` — la pantalla de cobro captura importe, fecha y
  forma del Anexo 20; por omisión el total del CFDI con IVA, que es lo que el cliente deposita.
- `emitirComplementoPago()` timbra el CFDI tipo P **desde la misma emisora que timbró la factura** (se lee
  de la factura, no se vuelve a elegir: elegir otra produce un comprobante que el SAT rechaza), reusando
  `payments.service`. Se puede hacer en el mismo acto del cobro o después, desde el renglón.
- Arriba, el **acumulado del mes**: facturado, cobrado, por cobrar y cuántos cobros siguen **sin
  complemento** — que es la deuda con el SAT que antes no se veía.

**Límite conocido.** Sin probar contra el PAC real: el flujo de timbrado es el mismo de `payments.service`,
que ya se usa en producción, pero este camino concreto (súper admin → complemento del cargo) sólo se ha
ejercitado con `tsc` y las 191 pruebas.

---

## 23. «501 &lt;f&gt;: sender address must contain a domain» — el remitente guardado era una sola letra

**Síntoma.** Al mandar la factura F-000062 por correo, el servidor contestó
`Mail command failed: 501 <f>: sender address must contain a domain`. El remitente que salía era **`f`**: una
letra, sin arroba ni dominio.

**Cómo diagnosticar.** `grep -n "mail_from" frontend/src/components/IssuerModal.tsx`. El campo «Usuario /
correo» llevaba este `onChange`:

```tsx
onChange={e => setForm({ ...form, mail_user: e.target.value, mail_from: form.mail_from || e.target.value })}
```

**Causa raíz.** Esa línea copia el usuario al remitente **sólo mientras el remitente esté vacío**. Al teclear
la **primera letra** de `facturas@hcgm.com.mx`, `form.mail_from` todavía era `''` (falso) → `mail_from = 'f'`.
A partir del **segundo** carácter `form.mail_from` ya valía `'f'` (verdadero) y **dejaba de copiar**. El
remitente quedaba congelado en la primera letra tecleada, y así se guardó en la base.

Dos cosas lo volvieron invisible hasta que rebotó delante del cliente:
- `SMTPConfig` **nunca leía** la configuración guardada: el formulario arrancaba en blanco aunque la empresa
  ya tuviera su buzón, así que nadie podía ver que ahí decía `f`.
- No había validación: ni al guardar (se aceptó `f`) ni al enviar (se armaba el From y se mandaba al
  servidor). El único que se quejó fue el SMTP, semanas después y con un mensaje sobre `<f>`.

**✅ Solución (commit `1294246`), en las cuatro capas donde pudo detenerse.**
- **El formulario** copia el usuario al remitente mientras nadie escriba el remitente a mano (bandera
  `fromPropio`), ya **carga lo guardado** (host, puerto, SSL, usuario y remitente — la contraseña no: vive
  cifrada y no tiene por qué bajar al navegador) y enseña en vivo **desde qué dirección van a salir** los
  correos, en rojo si no es una dirección completa.
- **Al guardar**, backend y frontend rechazan un remitente sin dominio, nombrando el campo que hay que
  corregir. `PATCH /companies/:id/smtp` y `PUT /admin/emisores/:id/smtp`.
- **Al enviar**, `direccionDe()` filtra lo que no sea una dirección usable y cae al siguiente candidato
  (`mail_from` → `mail_user` → `contact_email` → `MAIL_FROM`). Acepta `Nombre <dir@dom>` y extrae la
  dirección: meterla entera produciría `"Empresa" <Nombre <dir@dom>>`, que tampoco es válido. **Con esto, el
  buzón roto vuelve a funcionar sin que nadie lo re-guarde**, porque el usuario autenticado sí es una
  dirección.
- **La prueba de SMTP** dice ahora **desde qué buzón salió** («enviado a X desde facturas@hcgm.com.mx»), que
  es la pregunta real de quien prueba: ¿está tomando mi configuración o la del despacho? Y
  `explicarErrorSmtp` traduce el 501 a «captura el remitente completo» en vez de repetir el `<f>`.

**Lección.** Un `a || b` dentro de un `onChange` que se dispara **por cada tecla** no es «usa b si a está
vacío»: es «usa b sólo en el primer carácter». Para espejear un campo hace falta una bandera de «el usuario
ya lo tocó», no la vacuidad del destino.

---

## 24. Un clic podía mandar años de recibos de nómina de golpe

**Síntoma.** (Encontrado al revisar el envío recién hecho, antes de que pasara.) Nómina → CFDI lista **todos**
los recibos de la empresa, de **todos los periodos**. «Marcar todos» + «Enviar» le habría mandado a cada
trabajador su historia completa.

**Causa raíz.** La pantalla sólo filtraba por estatus (sin timbrar / timbrados / todos). Mientras únicamente
se *marcaba*, el alcance no importaba; con el envío real, sí.

**✅ Solución (commit `1294246`).** Un **selector de periodo** (derivado de los recibos cargados, con
`periodo_id` agregado al listado) que arranca en el **más reciente** —el que se acaba de cerrar y el que se
va a mandar—. Marcar, desmarcar y enviar operan sobre lo que está en pantalla, y la confirmación **nombra el
periodo**; «Todos los periodos» existe, pero hay que elegirlo y el aviso lo dice con todas sus letras.

---

## 25. El service worker nunca se instaló en hcgm.com.mx/erp (registro desde la raíz)

**Síntoma.** Al abrir https://hcgm.com.mx/erp/ la consola traía
`A bad HTTP response code (404) was received when fetching the script`. La página cargaba bien y todos los
assets respondían 200, así que no parecía nada.

**Cómo diagnosticar.** El 404 no salía en la lista de peticiones —el registro de un service worker no es una
petición de la página— así que se buscó el registro en el HTML servido:

```
curl -s https://hcgm.com.mx/erp/ | sed -n '/<script>/,/<\/script>/p' | grep -i register
    navigator.serviceWorker.register('/sw.js').catch(function () {});
```

Y la comprobación directa:

```
/sw.js      → 404
/erp/sw.js  → 200
```

**Causa raíz.** `frontend/index.html` registraba el worker con una **ruta absoluta al dominio**: `/sw.js`. En
desarrollo funciona, porque la app vive en `/`. El build del hosting la publica bajo **`/erp/`**, donde el
archivo está en `/erp/sw.js`. El registro pedía un archivo que no existe.

Y el `.catch(function () {})` **se tragaba el error sin decir nada**: por eso siguió roto sin que nadie lo
notara. La única huella era ese mensaje de consola, que no dice qué script.

**Consecuencia.** En el sitio publicado el service worker **nunca llegó a instalarse**, y con él se perdió
justo lo que existe para evitar: *servir bundles viejos después de un despliegue*. Es el mismo síntoma —«no
veo los cambios»— que ya había costado días y que motivó poner el commit en `/health`.

**✅ Solución (commit `d2f647c`).** El registro se mudó a `main.tsx`, que es el único lugar donde se conoce
la base real de la app: `` `${import.meta.env.BASE_URL}sw.js` `` → `/sw.js` en desarrollo y `/erp/sw.js` en el
hosting. Una ruta **relativa** no habría servido: desde una ruta profunda de la SPA (`/erp/facturas`)
resolvería contra ella. El `catch` ahora deja un `console.warn` con la URL: callar el error es lo que lo
mantuvo roto.

Comprobado en el bundle construido: `const t="/erp/sw.js"`.

**Nota de diagnóstico para el futuro.** En este hosting, un `200` **no prueba que el archivo exista**: el
`.htaccess` de la SPA devuelve `index.html` para cualquier ruta desconocida. `/erp/service-worker.js` también
contestaba 200 — con `Content-Type: text/html`. Para saber si un archivo está de verdad, hay que mirar el
**Content-Type** o las primeras líneas, no el código de estado.

---

## 26. El storefront público entero contestaba «No token provided»

**Síntoma.** Abrir la imagen de un producto de la tienda —la URL que va dentro de un `<img src>`—
devolvía JSON en vez de la foto:

```
GET /api/v1/storefront/img/18dd44a2-…  →  {"success":false,"message":"No token provided"}
```

No era sólo la imagen: **toda** la tienda del comprador estaba muerta.

```
/api/v1/storefront/img/<uuid>   → 401
/api/v1/storefront/<slug>       → 401
/api/v1/no-existe-xyz-123       → 401   ← una ruta inventada
/api/v1/public/companies/x/logo → 500   ← ésta SÍ llegaba a su handler
```

**Cómo diagnosticar.** El router del storefront estaba bien: se monta **sin** `authenticateToken` y su
primera línea de comentario dice «API PÚBLICA … SIN login». El `<img>` tampoco tenía culpa: un navegador
no manda `Authorization` al pedir una imagen. La pista fue la **ruta inventada**: si algo que no existe
contesta 401 en vez de 404, el 401 no sale de ninguna ruta — sale de **antes**.

La comparación lo cerró: `/public/companies/x/logo` (montado en la línea 198) llegaba a su handler,
`/storefront/*` (línea 263) no. Lo que cambia entre una y otra es lo que hay **en medio**.

**Causa raíz.** En Express, un router montado en la **raíz** de la API recibe *todo* lo que entra a
`/api/v1`, no sólo sus propias rutas. Dos lo están —`mailerRoutes` (línea 214) y `cartaPorteRoutes`
(línea 242)— porque sus rutas cuelgan de `/invoices/:id/…` y no deben chocar con el módulo de invoices.
Y los dos abrían con:

```ts
const router = Router();
router.use(authenticateToken);   // ← corre para TODA la API, no sólo para este router
```

Así que cada petición a la API pasaba por ese `authenticateToken` **antes** de que la cadena llegara a
los routers montados después. Sin `Bearer`, 401 y se acabó: el storefront nunca fue llamado.

Lo más caro es que **ya estaba advertido en el propio `app.ts`**, cuatro líneas más arriba, para el
router de documentos legales:

> «DEBE ir ANTES de mailerRoutes, que se monta en /api/v1 (wildcard) con authenticateToken y bloquearía
> cualquier request posterior al no encontrar Bearer token.»

La advertencia se cumplió moviendo *ese* router. El storefront nació después, debajo, y volvió a caer en
lo mismo. Un comentario no protege nada: sólo avisa a quien lo lee.

**❌ Lo que NO hay que hacer.** Subir el montaje del storefront por encima de la línea 214. Funciona, y
deja la trampa armada para la siguiente ruta pública que alguien añada abajo.

**✅ Solución (commit `d488701`).** El auth de esos dos routers pasó a ir **ruta por ruta**
(`router.post('/invoices/:id/send-email', authenticateToken, …)`), que son 7 rutas en total. Un router
montado en la raíz ya no decide por los demás: lo que no casa con sus rutas **sigue su camino**.

Dos efectos de regalo: el storefront público funciona esté montado donde esté, y una ruta inexistente
vuelve a dar **404** en vez de 401 — que no es cosmético, es lo que permite distinguir «no está
desplegado» de «está protegido» cuando se diagnostica desde fuera.

**Prueba que lo sostiene.** `backend/src/app-montaje.test.ts` lee `app.ts`, saca los routers montados en
la raíz y falla si alguno trae `router.use(authenticateToken)`. Es **estructural** —no levanta servidor,
no toca base de datos— porque la regla es de montaje, no de ejecución. Comprobado que detecta la
regresión: reintroducido el `router.use` a propósito, la prueba falla.

**Nota.** El detector ignora los comentarios. La primera versión no, y acusaba a los dos archivos… por
las notas que explican precisamente por qué no se usa `router.use(authenticateToken)`.

---

## 27. La tienda sí tenía políticas: nunca hubo dónde verlas

**Síntoma.** La tienda pública se veía pelona: encabezado, rejilla de productos, botón «Agregar». Nada
más. «¿El mismo diseño de página no tiene más opciones?»

**Lo que se encontró.** La tienda **sí** tenía las cuatro políticas capturadas —se escriben en
Comercio Electrónico → Tiendas— y el API **ya las mandaba**:

```
GET /api/v1/storefront/tenis-don-chuy
  "politicas":{"envio":"En la compra de 10 te regalo el envio",
               "devolucion":"No hay devouciones)si no es por defecto)",
               "privacidad":"…","terminos":"…"}
```

En `Storefront.tsx`, `grep -n "politica|terminos|footer"` devolvía **cero**. La pantalla recibía esos
textos y los tiraba a la basura. Peor: la migración que creó la tabla lo daba por hecho desde el
principio —`-- Políticas (texto por ahora; el storefront las muestra)`—. El comentario describía una
intención, no el código.

**Causa raíz.** El storefront se construyó de arriba hacia abajo (encabezado → catálogo → carrito →
checkout → cuenta) y el **pie nunca se escribió**. Como el carrito sí funcionaba, nadie notó el hueco:
la tienda *vendía*, sólo que no decía quién vendía, cuánto costaba el envío ni qué pasaba con una
devolución. Eso es justo lo que un comprador que no te conoce busca antes de soltar su dinero.

**✅ Solución (commit `78215e5`).** Dos bloques, los dos alimentados de datos **reales**; si la tienda
no los tiene capturados, el bloque no sale —un apartado vacío es peor que no tenerlo—:

- **Barra de confianza** bajo el encabezado: quién vende, desde cuánto es el envío, si hay políticas.
- **Pie**: «Vendido y facturado por» con la razón social, el RFC, el estado y los contactos de la
  empresa dueña de la tienda; los métodos de envío con su costo; y las cuatro políticas, cada una en un
  modal que se lee sin salir de la tienda.

El vendedor es un dato **nuevo** en el API (`vendedorDeTienda`): sale de `companies`, que es el **mismo
emisor que irá en el CFDI**, así que la tienda no promete nada que el sistema no vaya a cumplir.

**Comprobado contra la tienda real** (servidor de desarrollo apuntado al backend vivo): el pie sale en
escritorio y en teléfono, el modal abre con el texto que el merchant escribió hace semanas y la consola
no tira un solo error.

**De paso, dos cosas que se vieron al comprobar.**
- `Tiendas` enseñaba la liga como `tienda.hcgm.com.mx/<slug>`, un subdominio **que no existe**. El
  merchant la copiaba a WhatsApp y no abría. Ahora enseña la que de verdad funciona, armada con
  `import.meta.env.BASE_URL` igual que el enlace del botón (ver entrada 25).
- El logo de la tienda de prueba apunta a un **artículo de revista**, no a una imagen: por eso el
  encabezado sale con el ícono roto. Es dato capturado, no código.

---

## 28. «Pagar y facturar» dejaba un borrador y el porqué sólo vivía en el log

**Síntoma.** Se hizo el ejercicio completo —pedido web → «Pagar y facturar»— y salió una **factura
borrador**. ¿Dónde quedó, y por qué no se timbró?

**Dónde quedó.** En el renglón del pedido: `ec_order.invoice_id` apunta a la factura y la pantalla
mostraba `FAC-000001 (borrador)`. La factura existe, con sus renglones y su cliente PÚBLICO EN GENERAL;
lo único que le falta es el UUID del SAT.

**Causa raíz.** `facturarPedido` crea el CFDI y lo manda timbrar. Si el PAC no responde —empresa en
PRUEBAS, CSD sin cargar, contraseña que no abre la `.key` (ver entrada de `CSD_TIMBRADO`)— se atrapa la
excepción, se deja la factura en DRAFT y **el motivo se va al log del servidor**:

```ts
} catch (e: any) {
  logger.warn(`[ec-fulfillment] … creada pero no timbró: ${e.message}`);
}
```

El merchant veía la etiqueta «(borrador)» y ningún porqué. Y el inquilino de **sólo-ecommerce** no puede
abrir la pantalla de Facturas —su sidebar es únicamente la tienda—, así que no tenía forma de
averiguarlo ni de rematar el timbrado.

**✅ Solución (commit `78215e5`).** El motivo se **guarda** (`ec_order.factura_error`, migración
`2026-11-24b_ecommerce_pedido_factura.sql`) y se enseña bajo el folio, en el mismo renglón. Junto a él,
un botón **«Timbrar»** que reintenta sólo el timbrado (`POST /ecommerce/pedidos/:id/timbrar`) sin
recapturar nada; si vuelve a fallar, actualiza el motivo. Al timbrar bien, el motivo se borra.

El borrador casi nunca es culpa del pedido: es el CSD o el ambiente. Lo que faltaba era **decirlo** y
dar dónde rematar.

---

## 29. «El inquilino de sólo-ecommerce no factura con CSD»: sí factura, y no tenía dónde cargarlo

**Síntoma.** La tienda genera CFDI por cada pedido, pero el usuario de la tienda no tiene pantalla para
sus datos fiscales ni para dar de alta a quien le compra con RFC. Su factura de prueba se quedó en
borrador (entrada 28) y no había manera de arreglarlo desde su sesión.

**Causa raíz.** Una suposición escrita en el código, en `Layout.tsx`:

```tsx
{/* Emisor (datos de la empresa que factura). El inquilino de sólo-ecommerce
    no factura con CSD: no se le ofrece este bloque. */}
{!soloEcommerce && ( … )}
```

Era cierto cuando el módulo sólo tenía tiendas y catálogo. Dejó de serlo al llegar la rebanada de
fulfillment: `facturarPedido` crea el CFDI del pedido y llama a `stampInvoice` **con el CSD de la
empresa**. El inquilino factura igual que cualquiera; lo que no tiene es por dónde.

Lo mismo con los clientes: `/customers` existe, lee el **CIF en PDF**, lee un XML de factura y captura a
mano en una ventana — pero su sidebar es únicamente la tienda, así que nunca llegaba.

**❌ Lo que NO hay que hacer.** Escribir una pantalla de emisor y un catálogo de clientes *para
e-commerce*. Serían dos copias de algo que ya existe, y el día que cambie el CFDI habría que acordarse
de las dos.

**✅ Solución (commit `20e8a93`).** Dos rutas nuevas dentro del módulo que **reusan** las pantallas de
siempre:

- `/ecommerce/emisor` → `IssuerModal`, la misma «Datos de mi empresa»: identificación fiscal, domicilio
  (lugar de expedición), contacto, logo, formato del PDF, **CSD**, manifiesto del PAC y correo, con
  lectura de CIF para autollenar.
- `/ecommerce/clientes` → `CustomersPage`, el mismo catálogo de receptores (CFF Art. 29-A), con CIF en
  PDF, XML de factura y captura a mano.

Las dos entradas salen en el submenú **sólo cuando `soloEcommerce`**: el usuario de NEXO completo ya
tiene Clientes bajo Facturas y el Emisor al pie del sidebar, y repetirlos sería menú duplicado.

`CustomersPage` acepta `contable={false}`, que esconde la columna de cuenta contable, los dos botones
que la generan y el campo del modal. No es cosmético: esas llamadas pegan a `/accounting`, que está
gateado por `requireModule('contabilidad')` — a este inquilino le contestarían **403**.

**Y en el hub**, la revisión de la vitrina gana el renglón que de verdad explica el borrador: *«Sello
digital (CSD) para facturar»*, leído de `/vigencias` (cargado y días de vigencia), con su liga a
`/ecommerce/emisor`.

**Nota de permisos.** Esto funciona porque `PUT /companies/:id` **no exige ADMIN**: el controlador deja
pasar a cualquiera cuyo `companyId` sea el de la empresa, y el usuario de la tienda es `role='USER'`.
Es comportamiento previo, no de este cambio, pero ahora se depende de él: cualquier usuario de cualquier
empresa puede cambiar los datos del emisor y subir un CSD. Si se decide restringirlo a ADMIN, el usuario
de la tienda tendrá que ser ADMIN de su empresa.

---

## 30. El checador no se podía contratar: faltaba en cuatro listas escritas a mano

**Síntoma.** En Checador → Turnos, al dar «Agregar turno»:

> Esta empresa no tiene habilitado este módulo (servicios contratados).

Y en Súper Admin no había dónde habilitarlo.

**Cómo diagnosticar.** El mensaje sale de un solo lugar, `requireModule` en
`backend/src/middleware/permissions.ts`:

```ts
const empMods = req.user.empresaModulos as ModuleKey[] | undefined;
if (empMods && empMods.length && !SIEMPRE.includes(String(mod)) && !empMods.includes(mod)) { … 403 }
```

Es decir: la empresa **restringe** sus módulos y `checador` no está en la lista. La pregunta deja de ser
«¿por qué falla?» y pasa a ser **«¿dónde se agrega?»**. Ahí apareció el problema real: en ningún lado.

**Causa raíz.** `checador` es un `ModuleKey` legítimo del backend —con gate propio y con grupo
`RECURSOS_HUMANOS`/`CHECADOR`— pero faltaba en **cuatro listas copiadas a mano**, en dos compilaciones
distintas:

| # | Lista | Dónde | Qué provocaba |
|---|---|---|---|
| 1 | `MODULOS_VALIDOS` | `admin-companies.routes.ts` | **la decisiva**: filtraba la clave AL GUARDAR |
| 2 | `MODS_TOGGLE` | `AdminCompanies.tsx` | sin casilla en la columna de módulos |
| 3 | `MODULE_LABELS` | `permissions.ts` (front) | sin casilla en el modal «Editar empresa» |
| 4 | `ModuleKey` / `ALL_MODULES` | `permissions.ts` (front) | la clave no existía en el vocabulario |

La número 1 es la que hacía el caso imposible de resolver por cualquier camino: aunque alguien mandara
`checador` por API, `modulosHabilitados.filter(m => MODULOS_VALIDOS.includes(m))` lo tiraba **y el
guardado contestaba éxito**. Un borrado silencioso disfrazado de validación.

**Dos agravantes que encontró el mismo repaso.**

- **La tabla borraba lo que no conocía.** Guardar los módulos reconstruía el arreglo con
  `MODS_TOGGLE_KEYS.filter(...)`, así que cualquier clave guardada que no estuviera en esa lista se
  **borraba al tocar cualquier casilla**. Si alguien hubiera metido `checador` por SQL, el primer clic
  del Súper Admin lo quitaba.
- **El menú ofrecía una pantalla condenada.** La entrada «Checador · Asistencia» colgaba del grupo
  **Nómina** sin consultar `show('checador')`. Una empresa con nómina y sin checador veía la pantalla,
  llenaba el formulario completo y el backend lo rechazaba al guardar. Eso es exactamente lo que se
  reportó.

**✅ Solución (commit `4a244de`).**

- `ALL_MODULES` se **exporta** desde `middleware/permissions.ts` y `MODULOS_VALIDOS` pasa a ser
  `['dashboard', ...ALL_MODULES]`. Copiar la lista era el error; ahora no hay copia.
- `checador` entra en las tres listas del frontend (`ModuleKey`, `ALL_MODULES`, `MODULE_LABELS`) y en
  `MODS_TOGGLE`; `RECURSOS_HUMANOS` del front se alinea con el backend.
- La tabla **conserva** las claves que no conoce al guardar (`ajenos`), en vez de borrarlas.
- La entrada del menú respeta `show('checador')`: si no está contratado, no se ofrece.

**Prueba que lo sostiene.** `backend/src/modulos-contratables.test.ts` recorre cada `ModuleKey` que el
gate puede bloquear —todos menos `dashboard` y `xml_reader`, que nunca se restringen— y falla si falta
en el `ALL_MODULES`, el `MODULE_LABELS` o el `MODS_TOGGLE` del frontend. Es estructural: lee los
archivos del otro repo, no levanta nada. Comprobado que detecta la regresión: quitada la casilla a
propósito, falla.

**Dónde se habilita, ya con el arreglo.**
- **Empresa (servicios contratados):** Súper Admin → **Empresas** → columna de módulos (o Editar
  empresa → Módulos habilitados) → **Checador · Asistencia**.
- **Usuario (permiso fino):** Súper Admin → **Usuarios** → editar → módulos extra.
- El acceso real es la **intersección** de los dos. La pantalla de Usuarios ya lo advertía y mandaba a
  «Empresas → Editar empresa → Módulos» — que hasta hoy era un callejón sin salida.

---

## 31. Un recibo de nómina a un dominio que no existe: el 550 no decía qué arreglar

**Síntoma.** Al mandar los recibos: *0 enviados, 1 con error, 1 omitido*. El renglón del error traía el
servidor SMTP en crudo:

> Can't send mail - all recipients were rejected: 550-The mail server could not deliver mail to
> anbeor@hotmail.ocm. The account 550-or domain may not exist, they may be blacklisted, or missing the
> proper dns 550 entries.

**Causa raíz.** `hotmail.**ocm**`. Son las letras de `.com` cambiadas de lugar. El dominio no existe, así
que no hay servidor al que entregar.

Lo delicado es que **pasa cualquier validación de sintaxis**: tiene `@`, tiene punto, tiene letras
después. `CORREO_OK` (`/^[^\s@]+@[^\s@]+\.[^\s@]+$/`) lo aprueba, y es correcto que lo apruebe — ningún
patrón puede saber qué dominios existen. Sólo el DNS lo sabe.

**Tres cosas malas en una.** El envío se gastó. El buzón de la empresa se comió un rebote —y los rebotes
le cuestan **reputación al remitente**, que es lo que decide si los DEMÁS correos caen en bandeja o en
spam. Y el mensaje que vio el usuario no decía lo único que importaba: *le faltó una letra al dominio*.

**✅ Solución (commit `7be11d1`).** `modules/mailer/direccion-correo.ts` revisa la dirección **antes**
de gastar el envío:

- **El DNS decide si se bloquea.** Un dominio sin MX y sin A no puede recibir nada: eso es un hecho.
  Sólo con esa certeza se detiene el envío.
- **Ante la duda, pasa.** Si el DNS no contesta (red caída, tiempo agotado) el correo sale igual. Un
  correo que quizá rebota es mejor que un recibo que no sale por un tropiezo de red.
- **La tabla de dedazos sólo SUGIERE, nunca bloquea.** Distancia de edición **con transposición**
  (Damerau), que es la que hace falta: `ocm`→`com` cuesta 1, no 2, y así no se confunde con un dominio
  ajeno. El día que alguien tenga un dominio parecido a `gmail.com` de verdad, su correo sale.

El caso exacto, comprobado contra DNS real:

> El dominio «hotmail.ocm» no existe, así que nadie puede recibir ahí. ¿Será «anbeor@hotmail.com»?

Se revisa en tres puntos: al **capturar** el correo del trabajador (que es cuando la persona lo tiene
enfrente y puede corregirlo), **antes de cada envío** de nómina, y en `sendInvoiceMail`, que es por donde
sale todo correo de NEXO. Y el 550 que llegue por otra causa ya sale **traducido** (`explicarErrorSmtp`),
no en inglés y en cuatro renglones.

**Agravante que salió en el mismo repaso.** La cajita de captura **se cerraba aunque el correo fuera
rechazado**: `onSave` se tragaba el error y `setAbierto(false)` corría igual, así que parecía guardado.
Ahora sólo cierra si de verdad guardó, y el motivo se lee ahí mismo.

16 pruebas en `direccion-correo.test.ts` (la parte pura; el DNS no se prueba porque esta suite corre sin
red).

---

## 32. La pestaña de la tienda decía «GDM NEXO», y los reportes caían donde el navegador quisiera

Dos cosas distintas, el mismo lote.

**La pestaña.** `index.html` fija `<title>GDM NEXO</title>` y el ícono del ERP para toda la aplicación, y
**nadie tocaba `document.title`**. En la tienda pública eso está mal: quien la abre es un **comprador**
que no sabe —ni tiene por qué saber— con qué sistema está hecha. En la pestaña tiene que leerse el
nombre del comercio.

✅ `Storefront.tsx` pone el nombre de la tienda y su logo, y los **devuelve** al salir (el storefront vive
dentro de la misma SPA que el ERP: sin restaurar, el título se quedaría pegado al navegar de regreso).

El logo se **prueba antes de ponerlo**: `ec_store.logo_url` es una URL que el merchant escribe a mano y
bien puede apuntar a una página en vez de a una imagen. En la tienda de prueba apunta a un **artículo de
revista** —comprobado: carga como imagen *FALLA*—, así que el ícono no se cambia en vez de dejar la
pestaña rota. El título sí cambia, y se verificó contra la tienda real: la pestaña dice **«Tenis Don
Chuy2»**.

**Los reportes.** Petición: que los Excel y PDF caigan siempre en la misma carpeta.

**Lo que una página web NO puede hacer:** cambiar la carpeta de descargas del navegador. Es una
preferencia del navegador en cada máquina y ningún sitio la puede tocar — y está bien que así sea.

**Lo que sí se puede** (`utils/carpeta-descargas.ts`): la File System Access API. La persona escoge una
carpeta **una vez**, el navegador guarda el permiso, y de ahí en adelante NEXO escribe ahí directo sin
pasar por Descargas. Detalles que importan:

- El «asa» (handle) **no cabe en localStorage** (no sobrevive a `JSON.stringify`): va en IndexedDB.
- **Nunca pisa un archivo existente**: le agrega «(2)», como hace el navegador.
- **Sólo navegadores Chromium** (Chrome, Edge, Vivaldi, Brave, Opera). En Firefox y Safari el control ni
  se ofrece —no se promete lo que no se va a cumplir— y la descarga sale como siempre.
- Si el permiso se revocó, la carpeta se borró o el disco está lleno, **baja normal**. Nadie se queda sin
  su archivo por culpa de esto.

Para que valiera para **todo**, las tres descargas que armaban su propio `<a download>` (`downloadReport`,
`exportarLibroDiarioExcel`, `descargarReporteVentasEc`) pasaron por el helper `downloadFile`, por donde ya
iban las otras 52. Las vistas previas (`Invoices`, `CreditNotes`, expediente) **no** se tocaron: ésas
abren un visor, no descargan.

El control vive en el sidebar, bajo «Datos de mi empresa»: es ajuste **de esta máquina y este navegador**,
no de la empresa ni del usuario.

---

## 33. «filter is not a function» al activar la Revisión integral de nómina

**Síntoma.** Al palomear «Revisión integral» la pantalla se cae:

```
TypeError: ((intermediate value)(intermediate value)(intermediate value) || []).filter is not a function
```

**Cómo leer ese error.** Está minificado, pero dice lo esencial: el `|| []` **no sirvió de nada**. Ese
operador sólo entra cuando lo de la izquierda es *falsy*; si revienta el `.filter`, es porque lo de la
izquierda era **truthy pero no un arreglo**. Casi siempre: un objeto.

**Causa raíz.** `RevisionNomina.tsx` leía los trabajos del SAT así:

```ts
const trabajosAnio: any[] = ((trabajosQ.data as any)?.data || []).filter(…)
```

y el endpoint contesta **envuelto**:

```ts
res.json({ success: true, data: { trabajos } });   // GET /sat-descarga/trabajos
```

Así que `?.data` era `{ trabajos: [...] }` —un objeto, truthy— el `|| []` nunca entraba y `.filter`
tronaba. `XmlRecibidos.tsx` lee el MISMO endpoint bien (`?.data?.trabajos || []`): aquí se copió el
patrón a medias.

**Por qué nadie lo había visto.** La consulta tiene `enabled: integral`: **sólo corre cuando se
palomea la casilla**. Un bug detrás de una casilla que casi nadie prende puede vivir meses sin que
aparezca. Ésa es la clase de lectura que hay que mirar con lupa, no las de la pantalla principal —ésas
truenan el primer día.

**✅ Solución (commit `e4f97de`).** Se lee `?.data?.trabajos`, y se envuelve en `Array.isArray`. El
guardia **no sobra y tampoco es de aplicación general**: esto alimenta el *indicador de avance* de la
descarga del SAT, donde «vacío» es una respuesta honesta —si la forma vuelve a cambiar, que se quede sin
barra de progreso y no que se caiga la revisión entera—. **En una cifra contable NO valdría**: ahí un
arreglo vacío se leería como «no hay nada», que es peor que el error.

**Barrido.** Se revisó si el mismo error estaba en otra parte, cruzando cada lectura del frontend del
tipo `…?.data || []` contra la forma que devuelve su ruta del backend. Un solo candidato más
(`AdminAccesos.tsx`, `/admin/users`, que contesta `data: { users }`) y al abrirlo está **bien**: intenta
`?.data?.users` primero y el `?.data` es sólo respaldo. No hay más casos.

**Lo que sí funcionó.** El error no cerró la sesión ni dejó la pantalla en blanco: la frontera de error
lo atrapó, lo mostró y dejó copiarlo. Por eso llegó el stack completo y el diagnóstico fue directo.

---
## 34. El PAC rechazaba las facturas con precio de 6 decimales: la columna sólo guardaba 2

**Síntoma.** Una factura de 400 piezas a **32.219827** —precio calculado a propósito para que el total
cierre en **$14,950.00** exactos— no se podía timbrar. En pantalla todo cuadraba: subtotal 12,887.93,
IVA 2,062.07, total 14,950.00.

**Causa raíz.** `invoice_items.unit_price` era **`DECIMAL(15,2)`**. Postgres **redondea al guardar**, sin
avisar y sin fallar: `32.219827` se escribía como `32.22`. El subtotal sí se guardaba bien (12,887.93,
porque el servicio lo calcula con el precio completo *antes* de insertar), así que la factura quedaba con
dos cifras que ya no se correspondían.

Al timbrar, el XML declaraba:

```
Cantidad="400.000000"  ValorUnitario="32.220000"  Importe="12887.930000"
```

El SAT valida que **Importe = Cantidad × ValorUnitario**, con una tolerancia de **una unidad en la última
posición decimal declarada**. Aquí `400 × 32.22 = 12,888.00` contra un importe de `12,887.93`: **siete
centavos de diferencia contra una tolerancia de uno**. Rechazo.

La pantalla llevaba **meses pidiendo los 6 decimales** —`fmtPrecio` con `maximumFractionDigits: 6`, y
hasta un comentario explicando que «el total cierra a 2 al timbrar»—. Lo único que faltaba era que la
columna los aguantara. Es el peor tipo de error: cada capa por separado parece correcta.

**Agravante.** `Importe` se declaraba con **6 decimales** (`money(base, 6)` → `"12887.930000"`). Eso
**encoge la tolerancia a una millonésima**: aunque el precio se hubiera guardado completo, cualquier
arrastre del redondeo tumbaba el timbre. Los importes van con los decimales de la **moneda** (2 en pesos);
los 6 decimales son del **precio unitario**, que es justo lo que permite cerrar un total redondo.

**✅ Solución (commit `df5d118`).** Cuatro piezas:

1. **Migración `2026-11-25_precio_unitario_6_decimales.sql`**: `invoice_items.unit_price` →
   `NUMERIC(15,6)`. También en `schema.sql` para instalaciones nuevas. Esto arregla de paso la
   **importación de CFDI ajenos** (`cfdi-parser`), que guardaba el `ValorUnitario` del XML recibido por la
   misma columna y lo truncaba igual.

2. **`modules/cfdi/decimales.ts`** — una sola regla de redondeo para todo el sistema. `money`/`qty` del
   constructor del CFDI y el `r2` de `invoices.service` **delegan ahí**. Si cada uno redondeara por su
   cuenta, el importe guardado y el declarado se separarían un centavo en los casos de borde y el PAC
   rechazaría. De paso corrige el clásico: `Math.round(1.005 * 100) / 100` da **1.00**, no 1.01, porque en
   binario 1.005 es 1.00499999999999989. Ahora se limpia el ruido antes de redondear.

3. **Guardias que hablan claro.** Antes de mandar nada al PAC se revisa, sobre **los mismos textos que se
   van a enviar**: que cada concepto cumpla `Importe = Cantidad × ValorUnitario`, que `SubTotal` sea la
   suma de los conceptos y que `Total` cuadre con sus impuestos. Si no, se detiene **aquí** con el nombre
   del concepto, las dos cifras y qué hacer — en vez de dejar que el PAC conteste un código que no dice
   ni qué línea era.

4. **El PDF imprime el precio completo** (`fmtPrecio`, hasta 6 decimales) en los tres formatos. No es
   cosmética: si el XML dice `32.219827` y el papel dice `32.22`, el cliente multiplica `400 × 32.22`,
   le da 12,888.00 y ve un importe de 12,887.93 — parece un error de la factura.

**⚠️ Lo que NO se puede arreglar.** Los decimales que ya se perdieron **no se recuperan**: no quedó
rastro de ellos en ninguna parte. Una factura capturada antes de esta fecha hay que **abrirla y volver a
teclear el precio unitario** (volver a guardarla sin retocar el precio no sirve: recargaría el 32.22 ya
truncado y cambiaría el total). El guardia del punto 3 lo detecta y lo dice con esas palabras.

9 pruebas que corren el constructor completo con las cifras reales de esa factura (sin base: se le ponen
a `query` las filas que devolvería) + 16 del módulo de decimales.

---

## 35. La pantalla de factura decía «PAC MOCK» aunque el timbrado fuera real

**Síntoma.** Al pie del botón de crear factura: *«Después puedes timbrarla (modo simulación con PAC
MOCK)»*. Texto **fijo en el código**, puesto cuando el único proveedor era el simulado.

**Por qué importa en los dos sentidos.** Dicho en una empresa que ya timbra de verdad, es falso y quita
confianza. Pero borrarlo a secas sería peor: una empresa **en PRUEBAS** se quedaría sin nada en pantalla
que lo advirtiera, y un timbre de pruebas **no existe ante el SAT**.

**El dato no es global.** Hacen falta **dos** cosas para que un timbre sea real: un PAC real
(`PAC_PROVIDER=SW_SAPIEN` + token, que es configuración del servidor) **y** la empresa en
`companies.timbrado_ambiente = 'PRODUCCION'` (que es por empresa). El navegador no puede saber ninguna de
las dos.

**✅ Solución (commit `df5d118`).** `GET /pac/providers` ahora contesta también el ambiente de **esa**
empresa y un `timbrado_real` que ya combina las dos condiciones. La pantalla muestra lo que de verdad
pasa:

- timbrado real → *«Se guardará en estado DRAFT. Después la timbras ante el SAT.»*
- PAC real pero empresa en PRUEBAS, o PAC simulado → aviso **ámbar**: *«Timbrado en PRUEBAS: el timbre no
  tiene validez fiscal.»*

El ambiente se cambia donde siempre: Súper Admin → Empresas. Esto sólo lo **reporta**.

---
## 36. Todos los reportes salían con el doble de hojas: la mitad en blanco

**Síntoma.** Una balanza de dos páginas se imprimía en **cuatro**: dos con datos y dos en blanco. Y el
número de página («1/2», «2/2») aparecía **en las hojas vacías**, no en las de contenido.

**Cómo se encontró.** No se buscaba. Al montar el pie de GDM NEXO en `utils/reporte-pdf` el reporte de
prueba salió con cuatro hojas, así que lo primero fue comprobar si el pie las traía: se generó el mismo
reporte **con y sin** el pie. Cuatro hojas en los dos casos. El pie no tenía nada que ver; el defecto
llevaba ahí desde que existe el archivo.

**Causa raíz.** PDFKit con `bufferPages: true` tiene un defecto conocido: `switchToPage()` **no
reinicia** el control del margen inferior de la página. Cualquier `text()` por debajo de ese margen
—aunque lleve Y explícito y `lineBreak: false`— dispara `addPage()` **antes** de escribir. El numerador
de páginas escribía en `height - 26`, con margen de 36: siempre por debajo. Resultado: por cada página de
contenido nacía una página nueva, y el número se estampaba en ella.

Es un defecto que se esconde solo: la hoja de más está **vacía**, así que no se ve nada raro en pantalla
—sólo al imprimir—, y el número de página, que es lo que delataría el problema, es justo lo que se va a
la hoja fantasma.

**✅ Solución (commit `5257dd1`).** Anular los márgenes de la página **mientras** se escribe el pie, y
restaurarlos después. No es un truco nuevo en este repositorio: `drawPageNumbers`, en
`modules/cfdi/pdf-helpers`, ya lo hacía —con el comentario que explica el defecto— desde que se armó el
PDF de la factura. Lo que faltaba era que `reporte-pdf` hiciera lo mismo. Una balanza de dos páginas sale
ahora en dos, con su «1/2» y «2/2» donde tienen que estar.

**Alcance.** `utils/reporte-pdf` es la base de los reportes de Contabilidad, Nómina, Tesorería,
e-commerce y checador: diez módulos. Todos salían así.

**Lo que deja de regalo.** `scripts/muestra-reporte.ts` genera un reporte de ejemplo —40 renglones, para
que corte en dos páginas— sin tocar la base. Sin eso, comprobar esto exigía armar una balanza real.

---
## 37. Dos formatos de PDF imprimían la tasa de IVA escrita a mano

**Síntoma.** Ninguno: por eso duró tanto. El PDF salía bien **siempre que la factura fuera al 16 %**.

**Causa raíz.** La tasa estaba escrita como literal en el código, no leída de la factura:

```ts
// pdf-gncys: el bloque TRASLADOS entero
['Base', …], ['Impuesto', 'IVA'], ['Tipo factor', 'Tasa'], ['Tasa o cuota', '16.0000'], …
// pdf-gncys y pdf-farsystems: el renglón de totales
['IVA 16%', Number(invoice.tax_transferred || 0), false]
```

El **importe** sí salía de la factura; lo inventado era la **tasa** y el **tipo de factor**. Así que una
factura de **zona fronteriza al 8 %** imprimía `Tasa o cuota: 16.0000` junto a un importe calculado al 8 %:
el papel no cuadraba consigo mismo. Una **exenta** imprimía `Tasa` y `16.0000` donde el Anexo 20 no lleva
tasa ni importe. Una con **IEPS** no lo mostraba. Una con **retenciones** tampoco.

Y el XML decía lo correcto, así que el error vivía **sólo en el papel que recibe el cliente** —el único
sitio donde nadie lo valida—.

**Por qué es la clase de defecto que no se encuentra mirando.** Un literal `'16.0000'` se lee como un dato
de formato, no como un cálculo. Sólo salta cuando alguien pone enfrente una factura que no es al 16 %, y
en el día a día no hay ninguna.

**✅ Solución (commit `f95cc60`).** Las tasas salen de `modules/cfdi/pdf-impuestos` —el módulo que ya
alimentaba a los formatos Lineal y Bandas—, que las deriva de cada línea y las agrupa **igual que el
XML** (impuesto + tipo factor + tasa):

- El bloque **TRASLADOS** de GNcys pasa de un renglón fijo a **uno por grupo**, con la tasa real, y
  aparece un bloque **RETENCIONES** que antes no existía. La exenta imprime `Exento` y `—` donde iban la
  tasa y el importe: **exento no es tasa cero**, y poner `0.00` también sería inventar.
- Los **totales** de los dos formatos pasan de `IVA 16%` fijo a un renglón por tasa real: `IVA 16%`,
  `IVA 8%`, `Ret. IVA 10.6667%`, `Ret. ISR 10%`.
- `etiquetaImpuesto` y `porcentaje` viven en el módulo compartido, para que ningún formato vuelva a
  escribir una tasa a mano.

**La muestra ahora sirve de prueba.** `scripts/muestra-formatos.ts` traía tres líneas, todas al 16 %:
contra eso, un formato que escribe `16.0000` a mano **parece correcto**. Ahora trae cuatro: precio de 6
decimales, **8 % de frontera**, 16 % con retención de IVA e ISR, y una **exenta**. 18 pruebas nuevas en
`pdf-impuestos.test.ts`, incluida la que falla si el 8 % vuelve a imprimirse como 16.

**Tres defectos más, que esa muestra destapó.** Con una sola tasa y tres conceptos no se veían:

1. **GNcys: el nombre del emisor se encimaba con su domicilio.** El «CFDI 4.0» de la esquina se dibuja
   después del nombre y deja `doc.y` en SU renglón; el domicilio arrancaba de ahí. Con una razón social
   que ocupe dos líneas, se montaban. Se guarda la Y antes.
2. **GNcys: la cantidad se partía en dos renglones** («400.00000» y debajo un «0» suelto). Iba con seis
   decimales forzados en una columna de 42 pt. Ahora usa `fmtCantidad` (2 a 6 decimales, los que haga
   falta), la columna es más ancha y las celdas de códigos y cifras van a un solo renglón.
3. **La leyenda del pie creaba una página fantasma.** «Este documento es una representación impresa de un
   CFDI» se escribía sin anular los márgenes: en cuanto la factura tenía conceptos suficientes para
   empujarla por debajo del margen inferior, PDFKit creaba una hoja más. Es el **mismo defecto de la
   entrada #36**, en otro archivo. Ahora pasa por `lineaAlPie`, que hace el mismo cuidado que `marcaNexo`.

**Comprobado.** Los seis formatos, con la misma factura de cuatro líneas y cuatro tasas distintas, salen
**en una sola hoja** y con sus tasas correctas. 315 pruebas verdes.


## 39. No se puede leer la base del SUA (.MDB con contraseña) desde este equipo
**Síntoma.** Hay que mapear `C:\Cobranza\SUA\SUA.MDB` y no abre: no existe `mdb-tools`, y el driver ODBC
«Microsoft Access Driver (*.mdb)» que nombran los `.dsn` del SUA **sólo está instalado en 32 bits**, así que
un proceso de 64 bits no lo ve.

**Cómo diagnosticar.** `Get-OdbcDriver | Select Name,Platform` muestra el de `.mdb` como 32-bit;
`(New-Object System.Data.OleDb.OleDbEnumerator).GetElements()` sí lista `Microsoft.ACE.OLEDB.16.0`.

**❌ Lo que NO hay que hacer.** Abrir el archivo vivo: `SUA.exe` lo toma en exclusiva y el proveedor crea un
`.ldb` junto a él. Tampoco hace falta `accesspv.exe` ni `BorraPswSUA.exe` para quitarle la contraseña.

**✅ Solución.** Copiar el `.MDB` y abrir la copia con ACE OLEDB pasando la clave en la cadena de conexión:
`Provider=Microsoft.ACE.OLEDB.16.0;Data Source=<copia>;Jet OLEDB:Database Password=<clave>;`.

**Límite conocido.** Jet casi no declara llaves foráneas (tres en 78 tablas): las relaciones del SUA son por
convención sobre registro patronal + NSS, no están en el esquema.

## 40. El valor del descuento del crédito INFONAVIT salía con la escala equivocada
**Síntoma.** Al armar `Cred.txt` para el SUA, una cuota fija de 1,424.91 y un factor VSM de 8.51 no se pueden
escribir con la misma regla: con 2 decimales el SUA lee 14,249.10 y 0.0851.

**Causa raíz.** El campo mide 8 posiciones pero **los decimales implícitos dependen del tipo de descuento**:
3 decimales para la cuota fija (`01424910` = 1,424.91) y 4 para el factor (`00085100` = 8.5100).

**❌ Lo que NO hay que hacer.** Suponer «2 decimales como todo lo demás» porque el salario sí los lleva.

**✅ Solución.** `valorDescuentoSua()` escala según el tipo. Verificado contra los 21 movimientos de crédito de
la base real del SUA: cuadraron los 21.

**Límite conocido.** El descuento **por porcentaje** no aparece ni una vez en esa base. Se escribe con 4
decimales por analogía con el factor y el generador avisa; hay que cotejarlo la primera vez que se use.

## 41. El signo MENOS salía como una comilla en TODOS los PDF de reportes

**Síntoma.** En el PDF de cualquier cédula o reporte, el renglón «(−) Subsidio para el
empleo» se imprimía como **«(") Subsidio para el empleo»**. En pantalla y en el Excel el
mismo renglón se veía perfecto. Venía así desde que existen los reportes.

**Cómo DIAGNOSTICAR.** Si el texto se ve bien en pantalla y mal SÓLO en el PDF, no es el
dato: es la fuente. Hay que mirar QUÉ carácter es, no cómo se llama: el de las etiquetas
no era el guion del teclado (`-`, U+002D) sino el **MENOS matemático** (`−`, U+2212), que
es el que se copia de un documento fiscal.

**Causa raíz.** Los reportes se dibujan con la **Helvetica de serie de PDFKit**, que sólo
cubre la tabla **WinAnsi**. Un carácter fuera de esa tabla **no provoca ningún error**:
PDFKit escribe el byte que le toque y sale otro glifo. Por eso llevaba meses sin que nadie
lo notara — un error silencioso en el papel que recibe el cliente. Caían igual `≤`, `≥`,
`≈`, `≠` y las flechas.

**Cómo se encontró.** Mirando el PNG de una muestra del PDF, no leyendo el código. Las
pruebas pasaban: el texto que ENTRA es correcto, el que SALE no.

**❌ Lo que NO hay que hacer.** Quitar el signo bonito de las etiquetas: en pantalla y en
Excel se ve bien y es el que usa la autoridad. Tampoco incrustar una fuente TrueType sólo
por cuatro signos (pesa el PDF y cambia la tipografía de todos los reportes).

**✅ Solución.** `textoImprimible()` en `backend/src/utils/reporte-pdf.ts` cambia los
signos que WinAnsi no cubre por su equivalente de máquina de escribir (`−`→`-`, `≤`→`<=`,
`→`→`->`…) **justo antes de dibujar**, en los siete puntos donde ese renderizador escribe
texto. Las etiquetas no se tocan: la corrección vive en la salida impresa. Arregla de una
vez TODOS los reportes del sistema.

**Límite conocido.** Sólo cubre el renderizador común de reportes. Los PDF de CFDI y los
recibos de nómina tienen sus propios dibujantes (`pdf-gncys`, `pdf-farsystems`,
`pdf-recibo-detallado`…): si alguna vez se les mete un signo raro, hay que llevarles el
mismo filtro.

---

## 42. «Generado: 23:47» en un reporte impreso a las 17:47

**Síntoma.** El encabezado de un Excel bajado de producción decía
`Generado:   30/11/2026 23:47`, pero en México eran las 17:47. Seis horas exactas de
adelanto, en todos los reportes y en el pie «Elaborado:» de los PDF.

**Cómo diagnosticar.** Seis horas clavadas no es un reloj descompuesto: es un huso.
Render corre en **UTC**; México es UTC−6. El mismo reporte generado en la máquina del
contador salía bien, que es por lo que podía pasar desapercibido.

**Causa raíz.** `fechaHoraMx()` en `backend/src/utils/fecha-mx.ts` armaba la hora con
`d.getHours()`, que es la hora **del servidor**, no la de México. El nombre de la función
decía «Mx» y la fecha salía en DD/MM/AAAA, así que parecía resuelto.

**❌ Lo que NO hay que hacer.** Restarle seis horas a mano. Es una resta correcta hoy y
una mentira el día que la zona cambie —México quitó el horario de verano en 2022, pero
eso fue una decisión, no una ley de la naturaleza—. Tampoco ponerle `TZ` al servicio en
Render: arregla el reporte y mueve de lugar todo lo demás que use la hora del proceso.

**✅ Solución (commit `f99d729`).** La hora se arma con
`Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mexico_City', hourCycle: 'h23' })`, que
sabe de husos. Si el Node no trae ICU completo, se cae al comportamiento anterior: más vale
la hora del servidor que un reporte sin fecha. `fecha-mx.test.ts` fija instantes exactos
—no «ahora»— incluyendo uno de julio, para que nadie lo «arregle» con una tabla de horario
de verano vieja, y la medianoche, que debe salir `00:00` y no `24:00`.

**No era un solo lugar.** `fechaHoraMx()` era el caso visible, pero otros **ocho** reportes
armaban su propio sello con `new Date().toLocaleString('es-MX', …)` **sin zona horaria**:
balance general, estado de resultados contable, los reportes de nómina, revisión anual,
tiempo extra, historial de facturas y los PDF de ventas y cobranza. Todos pasaron a
`fechaHoraMx()`. Buscar el síntoma (`new Date().toLocaleString`) en todo el backend costó
un minuto y encontró ocho repeticiones del mismo error.

**Límite conocido.** Sólo el sello de generación. Las fechas que vienen de la base ya se
guardan y se muestran como fecha sin hora, y los layouts oficiales del SAT no se tocan.
Las fechas de los CFDI (`pdf-helpers`, `pdf.service`) se dejan como están: ésas son la hora
de emisión que el comprobante declara, no la del servidor.

---

## 43. El nombre de la empresa se encimaba con el título en los PDF de reportes

**Síntoma.** Con una razón social larga, el encabezado del PDF salía con el nombre partido
en dos renglones y el segundo **escrito encima** del nombre del reporte. Ilegibles los dos.

**Cómo diagnosticar.** Se ve sólo con nombres largos, así que no aparece en las muestras
de siempre: salió al generar un PDF de prueba con una razón social inventada a propósito
de 75 caracteres.

**Causa raíz.** El encabezado pedía `{ width, ellipsis: true }` sin `height`. **PDFKit
sólo recorta con «…» cuando además se le da la altura**; sin ella parte el texto en varios
renglones. Y como el encabezado avanza una altura FIJA (`y += 19`), el segundo renglón cae
justo donde se va a escribir el título.

**❌ Lo que NO hay que hacer.** Cortar la cadena a N caracteres antes de dibujarla: el
ancho de la Helvetica no es fijo, así que el corte queda largo en unos nombres y corto en
otros. Tampoco medir y bajar el título: el encabezado dejaría de ser igual en todos.

**✅ Solución (commit `9b35a95`).** `height` junto a `width` en las dos líneas de arriba
del encabezado de `reporte-pdf.ts`, que es el mismo cuidado que ya tenían las celdas de la
tabla —y que está comentado ahí desde que se montaron—. El nombre largo ahora se recorta
con «…» y el título se queda en su renglón.

**Límite conocido.** Es el renderizador común de reportes. Los PDF que arman su propio
encabezado (ventas, cobranza, inventario, remesa) no pasan por aquí.

---

## 44. «violates check constraint "chk_tercero_con_rol"» al timbrar una factura de servicios

**Síntoma.** En Súper admin → Facturación mensual → **Generar factura de servicios**, al
apretar «Timbrar CFDI» salía en rojo, dentro del modal:
`new row for relation "customers" violates check constraint "chk_tercero_con_rol"`.
No se timbraba nada. Pasaba sólo con clientes **nuevos** para la emisora.

**Cómo diagnosticar.** El mensaje trae el nombre de la restricción, que es la mitad del
trabajo: `chk_tercero_con_rol` vive en la migración `2026-08-20c_tercero_varios_roles` y
dice `CHECK (es_cliente OR es_proveedor OR es_acreedor OR es_deudor)`. La otra mitad es
buscar **qué INSERT a `customers`** no pone ninguna bandera.

**Causa raíz.** `upsertPlatformCustomer` —el alta del cliente dentro del catálogo de la
emisora, en `billing/issue-invoice.service.ts`— daba de alta al tercero **sin rol**. Las
cuatro banderas nacen en `FALSE`, así que el renglón no pasaba el CHECK. El alta es de
antes de aquella migración y nadie la revisó al agregar la restricción; se notó hasta que
alguien facturó a un cliente que todavía no estaba en el catálogo de esa emisora.

**OJO con `NOT VALID`.** La restricción se creó así para no tumbar el despliegue con los
renglones viejos, y eso confunde: `NOT VALID` sólo quiere decir que **lo que ya estaba no
se revisó**. Cada `INSERT` **y cada `UPDATE`** sí se revisan. Por eso el arreglo también
toca la rama de «ya existe»: refrescarle el correo a un tercero sin rol tronaría igual.

**❌ Lo que NO hay que hacer.** Quitar la restricción, o ponerla `es_cliente DEFAULT TRUE`.
Un proveedor que nace marcado como cliente se cuela en la lista de clientes y nadie lo
nota — es el dato inventado que la propia migración se negó a escribir.

**✅ Solución (commit `c0cfa9f`).** `es_cliente = TRUE` en el alta (la empresa que paga
el servicio **es** un cliente de la emisora) y, en la rama de «ya existe», un `UPDATE` que
se lo asegura sin quitarle los otros roles — las banderas son independientes justamente
para que un tercero pueda ser cliente y proveedor a la vez.
`modules/customers/terceros-con-rol.test.ts` recorre TODAS las fuentes y falla si algún
`INSERT INTO customers` se olvida de la bandera: se comprobó que la prueba truena si se
vuelve a poner el defecto.

**Límite conocido.** Quedan renglones viejos **sin ningún rol** (los que la migración contó
y dejó pasar). Cualquier `UPDATE` que los toque —consumir línea de crédito, cambiarles los
días— va a dar este mismo error. No se arreglan adivinando: hay que decidir uno por uno.
Ver `docs/PENDIENTES.md`.

---

## 45. La factura de servicios estaba pagada y la lista decía «Sin cobrar»

**Síntoma.** En Súper admin → Facturación mensual, un renglón con su CFDI emitido
(`F-000001 · $4,292.00`) seguía marcando **«Sin cobrar»** aunque el cliente ya había pagado
y el **complemento de pago estaba timbrado**. Tampoco aparecía la línea «Complemento …».

**Cómo diagnosticar.** La pregunta es de dónde saca la pantalla ese dato. Sale de
`facturacion_mensual.cobrado_mxn` — una **copia** del cobro que vive en el cargo mensual. Si
la copia está en cero, la pantalla dice «Sin cobrar» aunque la factura tenga pagos.

**Causa raíz.** Esa copia la escribían **únicamente los botones de esa pantalla**
(«Registrar cobro» y «Timbrar complemento»). El cobro se había capturado por el camino
natural —Tesorería / Facturas de la emisora—, que escribe en `payments` y marca la factura
`PAID`, pero no sabe nada del cargo mensual. Dos lugares para un mismo hecho, y sólo uno se
actualizaba.

**❌ Lo que NO hay que hacer.** Pedirle al súper admin que vuelva a «registrar el cobro» en
su pantalla: eso duplica el dato, y el día que alguien lo haga con un importe distinto no
habrá forma de saber cuál era el bueno.

**✅ Solución (commit `ac9bed9`).** Dos mitades:
1. **La lista LEE los pagos.** `cobrosDelPeriodo()` suma los pagos vigentes de cada factura
   —por `payment_invoices`, con caída a `payment_amount` para los pagos anteriores a ese
   desglose— y trae el último complemento timbrado. Entre la copia y los pagos se queda el
   **mayor**: cada fuente sabe algo que la otra no, y así nunca se esconde un cobro que ya
   ocurrió. Va en **su propia consulta**, no pegada a la grande, para que un error ahí no
   tumbe la pantalla entera.
2. **El cobro avisa al cargo.** `conciliarCobroDeServicios()` corre después de crear un
   pago: si esa factura es de un cargo de servicios, le pone lo cobrado, la fecha, el
   complemento, lo marca `PAGADO` si quedó cubierto y **levanta la suspensión** del cliente.
   Vive en su propio archivo —sólo base y bitácora— para que `payments` pueda llamarlo sin
   cerrar un ciclo de imports con facturación.

**Una trampa que casi se cuela.** La fusión del cobro con el renglón se hace con
`Object.assign`, y la consulta devolvía también el `id` del cargo: habría **pisado el `id`
de la empresa** y con él todo el renglón. El mapa guarda sólo los campos del cobro.

**Límite conocido.** Si se **cancela** un complemento, lo cobrado no baja: la copia del
cargo se queda como estaba y la regla del mayor la respeta. Es el comportamiento que ya
había; corregirlo pide decidir qué hacer con el cargo cancelado, no sólo restar.

---

## 46. El IVA del cobro de ventas iba al revés (208 ↔ 209)

**Síntoma.** Ninguno visible. La póliza del cobro **cuadra** —cargos = abonos— así que
ningún candado la detiene. Lo que pasa está más adelante: el IVA que sí se cobró queda
registrado como **no cobrado**, y la declaración de IVA sale corta.

**Cómo diagnosticar.** Los nombres del catálogo del SAT dicen qué es cada cuenta:
**208 = IVA trasladado COBRADO**, **209 = IVA trasladado NO cobrado**. El IVA de una venta
a crédito nace en 209 y al cobrarse **muda a 208**, que es el saldo que se entera. Entonces,
al cobrar: **cargo al 209** (cancela lo pendiente) y **abono al 208** (ya se debe).

**Causa raíz.** Dos de los tres caminos que generan el cobro lo hacían al revés —cargo al
208 y abono al 209—: `generarCobroPue` (el de la pestaña «Pagos de ventas») y el auto-cobro
de las ventas PUE dentro de `generarVentasDelMes`. El tercero, el de los complementos de
pago, siempre estuvo bien. El encabezado de `generarCobroPue` **ya describía la regla
correcta**; el código hacía lo contrario, con un comentario que decía «antes iba invertido».

**De dónde salió la confusión.** De llamarles «IVA por pagar» y «IVA pagado». Suenan al
revés de lo que son: el 208 —«cobrado»— es el que **se va a pagar** al SAT, y el 209 es el
que **aún no**. Con esos apodos, el sentido correcto parece el equivocado. El lado de
compras nunca se equivocó porque ahí los nombres sí ayudan: 118 acreditable **pagado**
(cargo) / 119 **por acreditar** (abono).

**❌ Lo que NO hay que hacer.** Poner las dos líneas de IVA en TODO cobro. Una venta **PUE**
nace cobrada: su IVA ya quedó en 208 en la póliza de la venta, y reclasificarlo otra vez lo
saca de donde debe estar. La reclasificación 209→208 es de las **PPD**, cuando llega su
complemento.

**✅ Solución (commit `b430141`).** La regla vive en **una** pieza, `lineasIvaCobro()`, que
los tres caminos usan: cargo 209, abono 208, con los nombres del catálogo
(«IVA trasladado no cobrado» / «IVA trasladado cobrado»). `generarCobroPue` sólo la aplica
cuando el CFDI es **PPD**; el auto-cobro de las PUE ya no toca el IVA.
`iva-cobro.test.ts` fija el sentido con nombres, porque invertirlo **no desbalancea nada**
y por eso no lo caza ninguna otra prueba.

**Límite conocido.** Las pólizas que YA se generaron con el sentido invertido se quedan como
están: una póliza asentada se reversa, no se edita. Para encontrarlas, en el Web Shell de
Render:

```sql
SELECT e.folio, e.fecha, e.concepto
  FROM journal_entries e
  JOIN journal_lines l ON l.entry_id = e.id
  JOIN accounting_accounts a ON a.id = l.account_id
 WHERE e.regla = 'cobro_pue_v1' AND a.codigo_agrupador = '208.01' AND l.cargo > 0
 ORDER BY e.fecha;
```

---

## 47. El ojo de «Cobro de ventas» enseñaba la póliza de la VENTA

**Síntoma.** En la pestaña de cobros, el ojo de una factura abría el mismo asiento que ya se
veía en la pestaña de Ventas —`Venta F-1 · …`, regla `ventas_cfdi_v2`—. La póliza del cobro,
que en el Libro diario estaba bien hecha, no aparecía por ningún lado. Parecía que la
codificación se repetía.

**Cómo diagnosticar.** Mirar la regla del asiento que sale en el modal. Si dice `ventas_*`,
no es el cobro: es la venta.

**Causa raíz.** Dos cosas que se suman:
1. El modal pedía **todas** las pólizas del CFDI y las pintaba en orden. La primera es
   siempre la venta.
2. Un **complemento de pago se contabiliza con SU propio UUID**, no con el de la factura
   que liquida. El enlace entre los dos vive únicamente dentro del XML del complemento, en
   los `DoctoRelacionado@IdDocumento`. Buscando por el UUID de la factura, la póliza del
   cobro **no aparecía nunca**. El cobro de una PUE sí salía (sus renglones llevan el UUID
   de la factura), lo que hacía el síntoma aún más confuso: a veces estaba y a veces no.

**❌ Lo que NO hay que hacer.** Suponer que la primera póliza del CFDI es la que toca y
enseñarla sin más. Y tampoco ordenar las pólizas para que el cobro quede primero: el cobro
seguiría sin existir para la consulta cuando viene de un complemento.

**✅ Solución (commit `88e5039`).** Dos mitades:
1. `asientoPorUuid` resuelve primero **los complementos que amparan esa factura**
   (`repsQueAmparan`, que acota con `ILIKE` y confirma leyendo los `DoctoRelacionado`) y
   busca las pólizas de la factura **y** de sus complementos. Funciona hacia atrás, sin
   volver a contabilizar nada.
2. El modal acepta `filtro` (`'cobro'` | `'pago'`) y cada pestaña pide **la suya**. Si no
   hay, lo dice con todas sus letras en vez de enseñar otra.

De paso: la pestaña se llama **«Cobro de ventas»** —eso es: el dinero que entra; el pago es
el de compras— y el botón ya no dice «(complementos)», porque también contabiliza el cobro
directo de las PUE, que no llevan complemento.

**Límite conocido.** `repsQueAmparan` lee los XML de los complementos que mencionan ese
UUID. Si un complemento no está en la bóveda —no se ha descargado—, su póliza no se puede
ligar a la factura.

---

## 48. «Crear la cuenta que falta» proponía un segmento de más (2-10-05-000-001)

**Síntoma.** Al dar de alta un proveedor nuevo y crear su cuenta desde el modal, el número
automático salía `2-10-05-000-001`: la cuenta de mayor **completa** más otros tres dígitos
pegados con guion. Lo que toca es `2-10-05-001` — el último segmento de la máscara es
justamente el hueco del tercero.

**Cómo diagnosticar.** Contar los segmentos contra la máscara de la empresa (`#-##-##-###`,
cuatro). Si salen cinco, el número no se armó con la máscara: se armó pegando.

**Causa raíz.** Una **segunda copia de la regla**. El servidor ya numeraba bien
—`siguienteCodigoHijo` en `mascara-cuenta.ts`, con su endpoint
`GET /accounting/cuentas/siguiente-codigo` y hasta sus pruebas, que incluyen este mismo caso—
y la pantalla de Catálogo de cuentas ya lo usaba. Pero `ModalCrearSubcuenta` calculaba el
número **por su cuenta**, con el formato viejo `<mayor>-NNN`, y nadie lo actualizó cuando la
regla cambió. Dos copias de una regla divergen siempre; la que no se toca se queda atrás.

**❌ Lo que NO hay que hacer.** Arreglar la cuenta de la copia del front. Quedarían dos
reglas iguales hoy y distintas en la siguiente vuelta.

**✅ Solución (commit `2e4576a`).** El modal **pregunta el número al servidor**
(`api.getSiguienteCodigoCuenta`) y borra su cálculo. Con eso hereda lo que el servidor ya
sabía hacer: rellena el último segmento de la máscara y ocupa el **primer hueco libre** —el
que dejó un tercero dado de baja— en vez de crecer siempre al final. Si no hay número, el
botón se apaga y se enseña el **motivo** que manda el servidor (el padre no está en la
máscara, o la serie se llenó), en vez de un botón muerto sin explicación. Vale igual para
clientes y para proveedores: la regla es del mayor del que cuelga, no del tipo de tercero.

**Límite conocido.** No renumera lo que ya se creó con el formato viejo.

---

## 49. «El código "2-10-05-153" no cuelga de "21005000"» — el alta rechazaba su propio número

**Síntoma.** Al crear la cuenta de un proveedor nuevo, el modal proponía
`2-10-05-153` —el primer hueco libre, correcto— y al apretar «Crear y asignar» salía en
rojo: *El código "2-10-05-153" no cuelga de "21005000". Una subcuenta tiene que empezar con
el código de su cuenta padre…*

**Cómo diagnosticar.** El mensaje trae los dos códigos y en formatos distintos: el hijo con
separadores y el padre sin ellos. Eso es la pista. La comprobación está en `crearCuenta`, y
es LA MISMA función que acababa de generar ese número.

**Causa raíz.** `cuelgaDe` compara por segmentos —ignorando los ceros finales del padre— pero
**sólo si el código del padre trae separadores**; si no, no tiene por dónde partirlo y cae al
prefijo literal. Este catálogo guarda los códigos en puro dígito (`21005000`), así que el
hijo legítimo `21005153` se comparaba con `startsWith('21005000')` → falso. El padre termina
en `000` y el hijo en `153`: por prefijo literal no coinciden nunca.

La contradicción estaba servida desde que la numeración pasó a la máscara: **generar el
número y aceptarlo vivían en reglas separadas**, y una se actualizó sin la otra.

**❌ Lo que NO hay que hacer.** Quitar la validación. Es la que impide colgar un pasivo de un
activo. Tampoco reescribir los códigos del catálogo a la forma con separadores: son códigos
que ya viajan en pólizas y en los CFDI asignados.

**✅ Solución (commit `a918799`).** La comprobación pasa a `puedeColgar()`, que acepta por
cualquiera de las dos vías: por segmentos escritos (`cuelgaDe`) **o** por la máscara de la
empresa (`cuelgaDeEnMascara`), que sí sabe dónde termina cada segmento aunque el código venga
sin separadores.

Y una segunda regla, `comoElPadre()`: **el hijo se escribe como su padre**. Si el catálogo
guarda `21005000`, el hijo nace `21005153` y no `2-10-05-153`. Un catálogo con los dos
formatos del mismo número rompe las búsquedas por código exacto, que es como el motor
encuentra la cuenta asignada a un CFDI. Por lo mismo, el modal asigna al tercero **el código
que el servidor creó**, no el que propuso.

`colgar-cuenta.test.ts` fija las dos reglas con el caso real.

**Límite conocido.** No renumera ni reescribe lo ya creado.

---

## 50. «1-10-25-0000 no está en la máscara»: el catálogo tiene 9 dígitos y la máscara 8

**Síntoma.** Al crear la cuenta de un CLIENTE nuevo, el número automático salía vacío y el
aviso decía: *«1-10-25-0000» no está en la máscara #-##-##-###; captura el código a mano* —
en una pantalla que **no tenía dónde capturarlo**.

**Cómo diagnosticar.** Contar los dígitos de lo que se ve. `1-10-25-0000` son **nueve**
(1+2+2+4) y la máscara `#-##-##-###` es de **ocho**. `formatCuenta` reparte los dígitos que
caben y **pega al final los que sobran**: por eso el mayor `110250000` se ve como
`1-10-25-0000` en vez de `1-10-25-000`. Ese cero de más al final es la pista.

**Causa raíz.** La **máscara de la empresa no coincide con sus propias cuentas**. El catálogo
de clientes está numerado `1-10-25-####` (nueve dígitos; en pantalla se ven terceros como
`1-10-25-2192`) y la empresa no tiene máscara fijada, así que NEXO usa la de omisión, de
ocho. Sin máscara que cuadre:
- no hay número automático —`sugerirCodigoHijo` no sabe qué segmento numerar—, y
- la comprobación de «cuelga de su padre» tampoco tenía por dónde: los códigos se guardan
  sin separadores, y por prefijo literal `110252193` no empieza con `110250000`.

Callejón sin salida por los dos lados.

**❌ Lo que NO hay que hacer.** Renumerar el catálogo para que quepa en la máscara de
omisión. Son códigos que ya viajan en pólizas, en la balanza y en los CFDI asignados.

**✅ Solución (commit `95baf76`), en tres partes:**
1. **El aviso dice qué pasa y dónde se arregla**: «tiene 9 dígitos y la máscara de la empresa
   (#-##-##-###) es de 8. Ajústala en Catálogo de cuentas…». El anterior mandaba a hacer algo
   que la pantalla no permitía y callaba lo único que importaba.
2. **El modal deja escribir el código** cuando no hay número automático. Es la válvula, no la
   recomendación.
3. **`cuelgaDe` acepta al hermano legítimo**: sin separadores compara los dígitos ignorando
   los **ceros finales** del padre («11025»), exigiendo el mismo largo. Sin eso, el código
   escrito a mano se rechazaba igual y la válvula no servía de nada.

**El arreglo de fondo es la máscara.** Con `#-##-##-####` puesta en Catálogo de cuentas,
vuelve a haber número automático, el primer hueco libre y la validación por segmentos.

**Para saber qué máscara toca**, en el Web Shell de Render:

```sql
SELECT c.rfc, c.mascara_cuenta,
       LENGTH(regexp_replace(a.codigo,'\D','','g')) AS digitos, COUNT(*) AS cuentas
  FROM accounting_accounts a JOIN companies c ON c.id = a.company_id
 GROUP BY 1,2,3 ORDER BY 1,3;
```

**Límite conocido.** Si un segmento del padre TERMINA en cero («1-10-20-000»), el recorte de
ceros finales se come ese cero y la validación acepta de más («1-10-21-001»). Con la máscara
puesta no pasa, porque ahí sí se sabe dónde corta cada segmento.

---

## 51. El catálogo del SAT se veía «200---01» y no tenía número automático

**Síntoma.** En una empresa con el catálogo numerado como el agrupador del SAT, al
fijar la máscara `###-##-###` la cuenta de mayor salía escrita **`200---01`** (tres
guiones) y el alta de subcuentas no proponía número: *«200-01» tiene 5 dígitos y la
máscara de la empresa (###-##-###) es de 8*. Lo que toca ver es `200-01-000`, y lo
que toca proponer, `200-01-001`.

**Causa raíz.** Un catálogo con la numeración del SAT se escribe **abreviado**:
«201-01 Proveedores nacionales», no `201-01-000`. Los segmentos que no se escriben
son **ceros**, no segmentos que falten. El motor no conocía esa abreviatura y exigía
el largo exacto de la máscara, así que trataba un código legítimo como roto, en los
dos lados:

- **Despliegue.** `formatCuenta` tiene una regla para las subcuentas de tercero
  (`11002074-001` = base + sufijo). `200-01` encaja en ese patrón, así que formateaba
  el «200» solo —soltando los separadores de la máscara sin dígitos entre ellos,
  `200--`— y le pegaba el «-01»: **`200---01`**.
- **Numeración.** `siguienteCodigoHijo` pedía `digitos.length === total`, así que no
  sabía qué segmento le tocaba al hijo y devolvía null. Lo mismo `nivelDeSegmento` y
  `cuelgaDeEnMascara`.

Ojo con la diferencia con la **[#50](#50-1-10-25-0000-no-está-en-la-máscara-el-catálogo-tiene-9-dígitos-y-la-máscara-8)**:
allá **sobraban** dígitos (9 en una máscara de 8) y eso sí es una máscara mal puesta.
Aquí **faltan**, y eso tiene una sola lectura posible.

**✅ Solución (commit `cb53a0a`).** Una regla, `digitosEnMascara`, en
`mascara-cuenta.ts`: *un código más corto que la máscara es el mismo código con ceros
a la derecha*. La usan `normalizarAMascara`, `nivelDeSegmento`, `siguienteCodigoHijo`
—también para los códigos YA ocupados, porque «201.01» ocupa el `20101000`— y
`cuelgaDeEnMascara`. Lo que **sobra** sigue siendo null: eso no se adivina.

Y tres consecuencias:

1. `esFormatoMascara` (largo exacto) deja de ser la pregunta en el alta; la pregunta
   es `cabeEnMascara` (exacto **o** abreviado).
2. `comoElPadre` pasa a **`comoElCatalogo(codigo, ejemplo, mascara)`**: el hijo se
   escribe como escribe este catálogo —mismo separador y, si el catálogo abrevia,
   también abreviado—. El `ejemplo` es un **hermano** si ya hay, y si no el padre.
   Sin esto, bajo «201.01» nacía «201-01-001» y el catálogo quedaba con dos formatos
   del mismo número, que es justo lo que rompe las búsquedas por código exacto.
3. `formatCuenta` (frontend) sólo aplica la regla del tercero cuando la base **ya
   llena** la máscara, y rellena con ceros a la derecha lo que venga corto. El modal
   de alta rápida adivina el mayor comparando **dígitos** y no texto, porque el mismo
   número se escribe «201.01», «201-01» o «20101000» según el catálogo.

**Pruebas.** `mascara-cuenta.test.ts` y `colgar-cuenta.test.ts` fijan el catálogo
abreviado con los casos reales. `formatCuenta` vive en el frontend, que no tiene
runner de pruebas: se comprobó transpilando la función tal cual y corriendo los 12
casos (incluido el `200---01` del usuario), no por inspección.

---

## 52. El cobro no cancelaba el IVA de una venta MIGRADA (y la balanza no se movía)

Dos cosas distintas en la misma pantalla. La primera es un error de verdad; la
segunda, una foto que no decía que era vieja.

### A) El IVA se quedaba clavado en 209

**Síntoma.** Factura `EWNZYE-I-14` (PUE, $12,909.76). La venta —regla
`ventas_migrado`— abonó el IVA de $1,780.66 a **209-01 IVA trasladado NO
cobrado**. El cobro, `cobro_pue_v1`, sólo hizo *cargo banco / abono cliente*: el
IVA se quedó en 209 **para siempre**.

**Causa raíz.** `generarCobroPue` decidía si reclasificar **por el MÉTODO DE
PAGO** del comprobante:

- PPD → la venta lo dejó en 209, al cobrar pasa a 208.
- PUE → la venta ya lo puso en 208, no se toca.

Ese razonamiento vale **sólo si la venta la asentó NEXO**. Una venta traída de un
respaldo la asentó el sistema anterior, y los hay que abonan a 209 aunque la
factura sea PUE. Ahí la deducción falla, el cobro no toca el IVA y **la póliza
cuadra igual**: no hay candado que lo cace. Sólo se ve en la declaración, corta.

Es el mismo error del #43 (el IVA invertido) por la otra puerta: deducir dónde
está el IVA en vez de mirarlo.

**✅ Solución (commit `fcfb072`).** Se deja de deducir: se **LEE la póliza del
devengo**.

- `ivaPendienteDelCfdi(companyId, uuid, '209' | '119')` busca las pólizas del
  CFDI por las mismas tres vías que `asientoPorUuid` —`origen_uuid`, renglón con
  `uuid_cfdi`, y el enlace `journal_entry_cfdi` de los respaldos— y devuelve
  **en qué cuenta** quedó el IVA pendiente y **cuánto**. El saldo es NETO
  (abonos − cargos) e incluye el propio cobro, así que una factura ya
  reclasificada da 0 y no se vuelve a mover.
- `reclasificacionIva(devengo, iva, reclasificarSinPoliza)` es la decisión, pura
  y probada: nunca mueve más de lo pendiente, y si no hay devengo que leer
  conserva el pronóstico de quien llama (ventas: sólo PPD; compras: siempre).
- Se carga **la cuenta 209 que usó la venta**, no la del agrupador: un catálogo
  migrado puede tener varias y cargar otra dejaría una con saldo y la otra en
  negativo.
- Mismo criterio del lado **compras** (`generarPagoPueDirecto`, 119 → 118), que
  reclasificaba **siempre**: una compra migrada cargada directo a 118 se volvía a
  mover y dejaba 118 duplicado y 119 en negativo.

**Lo ya contabilizado no se arregla solo.** Los cobros que se generaron sin las
líneas de IVA siguen así: hay que **descontabilizar y volver a contabilizar** esos
cobros. Para saber a quiénes les pasa, en el **Web Shell de Render**:

```
node scripts/iva-atorado.js LOGJ9010071V0
```

Lista, por empresa y por mes, las facturas ya cobradas cuyo IVA sigue acreedor en
209, y —del lado compras— las que dejaron el 119 en negativo. No toca nada: sólo
lista y dice qué meses rehacer.

> **Ojo con dónde se pega.** El Web Shell de Render es **bash**, no un cliente de
> base de datos: pegar un `SELECT` ahí da `syntax error near unexpected token '('`.
> Por eso el diagnóstico es un script de node y no un SQL suelto —además de que
> así queda guardado y se puede volver a correr—.

### B) La balanza no mostraba los ingresos recién contabilizados

**No era un error del motor.** `accounting_period_balances` es una **FOTO**, no una
vista: contabilizar una póliza **no la mueve**. Se re-deriva con «Actualizar desde
pólizas» (`alimentarDesdePolizas`), que también corren los hubs de NIF/Estados al
entrar, el importador de CPQ y «Reconstruir año» —pero **no** la pantalla de
Balanza, que conserva su botón manual—.

Eso es deliberado: re-derivar **REEMPLAZA** una balanza externa cargada, así que
hacerlo solo al entrar borraría la apertura de un respaldo en los meses con
pólizas incompletas. Lo que faltaba no era automatismo: era **decirlo**.

**✅ Solución.** `balanzaDesactualizada()` compara **totales, no fechas**: lo que la
última corrida de «Actualizar desde pólizas» dejó anotado en
`accounting_period_sources` contra lo que las pólizas del mes suman hoy. Así se
nota igual una póliza nueva, una corregida y una descontabilizada —tres cosas que
una marca de tiempo no distingue—. No avisa en meses sin pólizas (una apertura de
respaldo no está «desactualizada»: es de otra fuente). Viaja sólo en la ruta de la
pantalla, no en los bucles de 12 meses de los reportes. La Balanza muestra un
aviso ámbar con el botón a la mano.

---

## 53. `journal_lines.company_id` no existe, y filtrar por él no siempre falla

**Síntoma.** El script de diagnóstico del IVA atorado reventó en el shell de Render:

```
Falló la consulta: column reference "company_id" is ambiguous
```

**Causa raíz.** `journal_lines` **no tiene** `company_id`. Sus columnas son `id`,
`entry_id`, `orden`, `account_id`, `cargo`, `abono`, `concepto`, `uuid_cfdi` y
`party_rfc`: la empresa se hereda de la póliza (`journal_entries.company_id`).

Varias consultas filtraban igual por `journal_lines.company_id`, y eso es **peor
que un error de escritura**:

- Un nombre sin calificar que no existe en la tabla de adentro **no falla**: se
  **escapa al ámbito de afuera**. Si allá hay UNA sola tabla con `company_id`
  —el caso de `asientoPorUuid`— resuelve a ésa y la condición queda **siempre
  cierta**: la consulta corre, se ve correcta y no filtra nada. Llevaba meses así.
- Si afuera hay **DOS** —`journal_entries e` y `accounting_accounts a`, el caso de
  `ivaPendienteDelCfdi`— Postgres tira *ambiguous* y la consulta revienta.

Lo segundo es lo que vio el usuario. Y era más grave de lo que parecía: esa
consulta la llaman `generarCobroPue` y `generarPagoPueDirecto`, así que **todo
cobro o pago habría fallado** en cuanto se intentara (ERRORES #52, mismo día).

El origen es el de siempre: las tres vías por las que una póliza se liga a un CFDI
ya estaban escritas UNA vez, bien, en `cfdiYaContabilizado` —que une
`journal_lines jl JOIN journal_entries je` y filtra `je.company_id`—. Pero esa
función contesta «¿este CFDI tiene póliza?» y aquí hacía falta «¿qué pólizas son
de este CFDI?». Al no existir esa segunda forma, cada consulta se copió la regla
—y la copia salió mal—.

**✅ Solución (commit `5568ecb`).**

1. **`polizaDeCfdi(alias, comparacion)`**, junto a `cfdiYaContabilizado`: la misma
   regla mirada desde la póliza. **No lleva company_id** —la póliza ya viene
   acotada por el WHERE de afuera y `jl.entry_id = e.id` hereda ese acotamiento—.
   El parámetro `comparacion` (`= $2`, `= ANY($2::text[])`) la hace servir igual
   con un uuid que con una lista.
2. La usan `ivaPendienteDelCfdi`, `asientoPorUuid` y el script `iva-atorado.js`
   (que la carga de `dist/`). Tres copias menos.
3. `poliza-del-cfdi.test.ts` fija que la regla **no menciona `company_id`** y que
   acota por `entry_id`.

**Cómo se verificó.** Con `EXPLAIN` contra el esquema real (la base de desarrollo
local): EXPLAIN obliga al planificador a resolver todos los nombres sin ejecutar
nada. Las cinco consultas tocadas pasan; la versión anterior de
`ivaPendienteDelCfdi`, pasada por el mismo EXPLAIN, devuelve *la referencia a la
columna «company_id» es ambigua*. El script de verificación vive en el
scratchpad de la sesión; lo que queda en el repo es la prueba unitaria.

**La lección operativa.** Revisar SQL leyendo no basta —esto se me escapó dos
veces seguidas—. Hay una base local (`localhost/gdmnexo_dev`) con el mismo
esquema: pasarle `EXPLAIN` a cualquier consulta nueva cuesta segundos y resuelve
tablas y columnas de verdad.

---

## 54. El ingreso estaba en la balanza y no se acumulaba en ningún estado financiero

**Síntoma.** Arreglado ya el IVA del cobro (#52), la póliza de la venta se veía
completa —`401-01 Ventas y/o servicios gravados a la tasa general` por
$11,129.10— y ese ingreso **no se acumulaba**.

**Causa raíz.** Dos cosas distintas, y las dos invisibles en pantalla:

1. **Los estados financieros suman por AGRUPADOR SAT, no por cuenta.**
   `contextoDelPeriodo` filtra `s.agrupador && …`: una cuenta **sin** agrupador es
   invisible para el balance, el estado de resultados y los NIF, aunque la balanza
   de comprobación la muestre perfecta. La balanza ya traía la columna «SAT» con un
   «—» en gris de 10 px; nadie lee eso como *«este ingreso no llega a ninguna
   parte»*.

2. **El catálogo importado no trae agrupador.** Los tres importadores
   (CPQ, CPQ TXT, Contalink) sólo lo ponen *si el respaldo lo traía*; si no, queda
   en null y lo cuentan en `rep.sinAgrupador`. Un catálogo migrado normalmente no
   tiene ninguno.

Y el motor que debía rellenarlos **no miraba el dato más firme que hay**:
`proponerMapeo` resolvía por NOMBRE (sumarias contra el Anexo 24, hojas heredando
del padre) y usaba el código sólo como veto de tipo (su primer dígito). Pero este
catálogo **está numerado como el Anexo 24**: la cuenta `401-01` **ES** la `401.01`
del SAT. Peor aún, por el atajo `hijos` del padre, las cinco hojas de `401`
—tasa general, crédito, tasa 0, exentos, exportación— caían **todas** en `401.01`:
cuatro al renglón equivocado del Anexo 24 y de la DIOT, sin una sola queja.

**✅ Solución (commit `a6ed90c`).**

1. **`agrupadorPorCodigoPropio(codigo, validos)`** en el mapeador: si el código de
   la cuenta ya es un agrupador del Anexo 24, ése es el agrupador. Como **pasada 0**
   de `proponerMapeo`, le gana al nombre y a la herencia porque es exacto, y va
   **después** del aviso de conflicto (si el nombre contradice al código, eso lo ve
   una persona primero). Lo aprovechan las cuatro entradas que ya usaban el
   mapeador: «Proponer agrupador (SAT)» del catálogo y los tres importadores.
2. **La numeración del SAT NO se adivina.** El Anexo 24 tiene exactamente dos
   formas —`###` (136 mayores) y `###.##` (543 subcuentas)— y el candidato se
   confirma contra `sat_codigos_agrupadores`. Un catálogo con otra numeración no
   saca nada: `1-10-25-001` no da nada (el primer segmento no tiene 3 dígitos) y
   `21005000` tampoco (sin separadores, partirlo sería adivinar).
3. **La balanza lo dice.** Aviso ámbar con las cuentas que tienen saldo y no llegan
   a ningún rubro, con botón al catálogo; y la columna «SAT» pone **«falta»** en
   ámbar en vez del guion gris.

**Cómo se verificó.** 13 pruebas nuevas, incluida una que fija que el mapeo por
nombre y herencia **sigue igual** en un catálogo que no es del SAT. Y la regla
corrida contra la **tabla real** de 679 códigos de la base local:

```
401-01  -> 401.01  Ventas y/o servicios gravados a la tasa general de contado
401-03  -> 401.03  Ventas y/o servicios gravados al 0% de contado
401-05  -> 401.05  Ventas y/o servicios exentos de contado
201-01  -> 201.01  Proveedores nacionales
105-01-005 -> 105.01  Clientes nacionales
1-10-25-001 / 21005000 -> (nada)
```

**Lo que sigue siendo del usuario.** La propuesta **sólo propone**: cada agrupador
se confirma antes de aplicarse. Nada se escribe a ciegas.

---

## 55. Toda fecha fiscal se veía UN DÍA ANTES (servidor en UTC, navegador en México)

**Síntoma.** La misma factura con dos fechas distintas según la pantalla:

| Pantalla | Mostraba | De verdad era |
|---|---|---|
| Previsualización del XML | 3 nov 2026, 1:02 a.m. | 3 nov 2026, 1:02 a.m. ✔ |
| Póliza del cobro | 02/11/2026 | 03/11/2026 |
| Póliza de la venta | 30/10/2026 | 31/10/2026 |

**Causa raíz.** El servidor corre en **UTC** (Render) y la base guarda las fechas
fiscales **sin zona**: `journal_entries.fecha` es `date` y
`cfdi_recibidos.fecha_emision` es `timestamp without time zone`. Son **hora de
pared** de México, no instantes. Al salir por JSON, el driver les pega una «Z»
que no significa nada:

```
date       2026-11-03         ->  "2026-11-03T00:00:00.000Z"
timestamp  2026-11-03 01:02   ->  "2026-11-03T01:02:00.000Z"
```

Y en pantalla eso pasaba por `new Date(s).toLocaleDateString('es-MX')`, que
**convierte a la zona del navegador**. En México —seis horas atrás— retrocede un
día:

```
poliza del 31/10  -> se veía 30/10
poliza del 03/11  -> se veía 02/11
CFDI 03/11 01:02  -> se veía 2 nov, 7:02 p.m.
```

La previsualización del XML no fallaba porque lee el atributo `Fecha` **tal cual**
—una cadena sin zona, que al parsearse y formatearse como local se cancela sola—.
De ahí las dos fechas para la misma factura.

**Por qué importa más de lo que parece.** Al cruzar fin de mes, el día de menos
cambia el **MES**: un CFDI timbrado a la 1 a.m. del día 1 se ve del último día del
mes anterior. La declaración y la contabilidad dejan de cuadrar, y nadie sospecha
de la pantalla.

Había **once** copias privadas de la misma función mal escrita, cada una en su
archivo, mientras `utils/fecha.ts` —que parte la cadena ISO a mano y es inmune—
llevaba ahí desde el principio.

**✅ Solución (commit `2b35a21`).**

1. **`fechaHoraMx` lee los dígitos** en vez de convertir, igual que ya hacía
   `fechaMx`. Hora de pared: lo que la base mandó es lo que el SAT registró.
2. **`momentoMx`** para lo que SÍ es un instante (`timestamp with time zone`:
   `created_at`, un mensaje, un checado): convierte a `America/Mexico_City`
   **explícitamente**, no a la del navegador —una laptop con el reloj en otro
   huso no debe cambiar la hora de un registro fiscal—.
3. **`horaMx`** para el ticket del punto de venta (`pos_sales.sold_at` también es
   `timestamp` sin zona: una venta de las 10:00 se veía a las 4:00).
4. Las **once copias privadas** se borraron; las pantallas importan el helper
   compartido: `TablaComprobantesSat`, `PolizasCobroPago`, `AsignacionCuenta`,
   `DocsContabilizar`, `PagosContabilizar`, `PolizasCompra`, `PolizasVenta`,
   `ProgramacionSat` (4 fechas), `piezas`, `ImportarContpaqi` y `PointOfSale`.
5. El **porqué quedó escrito en `utils/fecha.ts`**, que es donde se va a buscar:
   convertir una fecha fiscal es el error, no la solución.

**Cómo se verificó.** Ejecutando los helpers de verdad (esbuild → node) con
`TZ=America/Mexico_City` y los valores que un servidor en UTC manda. La columna
«antes» reproduce el reporte del usuario dígito por dígito:

```
poliza de venta (31/10)      antes: 30/10/2026            ahora: 31/10/2026
poliza de cobro (03/11)      antes: 02/11/2026            ahora: 03/11/2026
CFDI emitido 03/11 01:02     antes: 2 nov 2026, 7:02 p.m. ahora: 03/11/2026 01:02
created_at (instante real)   antes: 2 nov 2026, 7:02 p.m. ahora: 02/11/2026 19:02
```

**Lo que NO era.** El `Fecha` que NEXO pone al timbrar está bien: `fmtFechaSAT`
convierte a `America/Mexico_City` a propósito (si no, el PAC rechaza por fecha
fuera de rango). Esto era sólo de pantalla — ningún dato guardado estaba mal.

**Queda aparte, y es contable, no técnico:** esa venta está devengada el 31/10 y su
CFDI es del 03/11 (factura global de octubre, timbrada en noviembre). La póliza
vino del respaldo del sistema anterior (`ventas_migrado`), y NEXO respeta su
fecha. Decidir si el ingreso va en octubre o en noviembre es del usuario.

---

## 56. Los combos de cuenta sólo se podían elegir con el ratón

**Síntoma.** Al asignar una cuenta (Asignación de cuentas → Compras 115/601, y
las demás pantallas con combo) se escribía «601.» y los dígitos, pero las
flechas ↑ ↓ no servían para recorrer la lista: había que terminar con el ratón.

**Causa raíz.** Dos cosas distintas:

1. `SelectorCuenta` sí movía el resaltado con las flechas, pero **nunca
   deslizaba el renglón resaltado a la vista**: pasada la cuarta o quinta
   cuenta, el resaltado seguía bajando fuera del panel visible y parecía que las
   teclas no hacían nada.
2. Varias pantallas no usaban ese combo, sino un `<datalist>` nativo
   (`<input list="…">`), donde el manejo del teclado lo decide el navegador y no
   deja elegir con Enter de forma pareja: Asignación de cuenta (XML del SAT),
   Documentos por contabilizar, el agrupador SAT del Catálogo de cuentas y
   municipio/colonia del alta de empresas.

**✅ Solución.** Un solo motor de teclado, `components/ComboBuscable.tsx`:
↑ ↓ (con `scrollIntoView` del renglón resaltado), RePág/AvPág, Inicio/Fin,
Enter o **Tab** para elegir, Esc para cerrar, panel en portal para que no lo
recorte la tabla. `SelectorCuenta` pasó a ser una capa delgada sobre él (mismo
dibujo y misma alta rápida «＋ Crear cuenta»), se creó `ComboAgrupadorSat` para
el Anexo 24, y los `<datalist>` de esas cuatro pantallas se cambiaron por el
combo. No quedan `<datalist>` de cuentas en la aplicación.

**Ojo.** En los combos de texto libre (agrupador SAT, municipio, colonia) lo
escrito sólo se guarda al salir **si de verdad se tecleó**: abrir el combo y
salirse sin escribir no borra lo que ya estaba.

---

<!-- Plantilla para una entrada nueva:
## N. <síntoma corto>
**Síntoma.** …
**Cómo diagnosticar.** …
**Causa raíz.** …
**❌ Lo que NO hay que hacer.** …
**✅ Solución (commit `xxxxxxx`).** …
**Límite conocido.** …
-->

---

## 57. El encargado de almacén no veía «Nuevo conteo» en Inventario físico

**Síntoma.** Una empresa con facturación, punto de venta, almacenes y compras
habilitados. El usuario encargado del almacén entra a *Inventario físico* y la
pantalla se abre completa —título, leyenda y tabla— pero sin el botón **Nuevo
conteo**: no hay forma de levantar un conteo. Lo mismo en *Inventario*
(la columna de acciones salía vacía, sin ajuste ni traspaso) y en *Órdenes de
compra* (sin «Analizar inventario» ni los botones del ciclo).

**Causa.** Las tres pantallas decidían con el ROL:

```tsx
const canManage = ['ADMIN', 'MANAGER', 'SUPER_ADMIN'].includes(user?.role || '');
```

El servidor nunca pidió el rol: pide la CAPACIDAD (`physical:count`,
`physical:authorize`, `inventory:adjust`, `warehouse:transfer`,
`purchasing:capture`, `purchasing:approve`). Un encargado de almacén es rol
USER con esas capacidades por su grupo de trabajo o por otorgamiento
individual, así que el servidor lo habría dejado pasar — pero la pantalla ya le
había escondido el botón. Es justo el «esconder de más» que documenta
`frontend/src/utils/capacidades.ts`: no parece un problema de permisos, parece
que el módulo no sirve, y por eso nadie lo reporta como lo que es.

**Solución.** Las tres pantallas preguntan al servidor con `useCapacidades()`,
y cada botón pide la capacidad que de verdad exige su endpoint:

| Pantalla | Botón | Capacidad |
|---|---|---|
| Inventario físico | Nuevo conteo | `physical:count` |
| Inventario físico | Cerrar y ajustar · Cancelar conteo | `physical:authorize` |
| Inventario físico | Guardar captura | ninguna (el endpoint sólo pide estar en la empresa) |
| Inventario | Ajuste manual | `inventory:adjust` |
| Inventario | Traspasar | `warehouse:transfer` |
| Órdenes de compra | Analizar · proveedor · recibir · facturar | `purchasing:capture` |
| Órdenes de compra | Aprobar · cotizada · comprada · cancelar | `purchasing:approve` |

«Congelar mes» de los reportes de inventario se quedó por rol a propósito: ese
endpoint sí usa `authorize('ADMIN','MANAGER','SUPER_ADMIN')`.

**Ojo: el código no otorga la capacidad.** Con esto el botón ya aparece a quien
la tiene; a quien no, hay que dársela en **Súper Admin → Usuarios → Permisos →
Capacidades** (plantilla «Encargado de almacén», más `purchasing:capture` si
además captura compras). Sólo aplica a usuarios rol USER: ADMIN y MANAGER ya
las traen.

---

## 58. No había forma de QUITARLE un módulo a un usuario (sólo de agregarlo)

**Síntoma.** Un encargado de almacén necesita Tesorería para ver lo que se le
debe a los proveedores, pero no debe ver los saldos de las cuentas bancarias de
la empresa. Y trae «XML del SAT» por su grupo sin que haga falta. No se podía:
`extra_modules` sólo SUMA. Las únicas salidas eran cambiarlo de grupo —y
perder lo demás— o inventar un grupo de trabajo nuevo por cada caso.

**Causa.** El modelo tenía dos capas y las dos eran aditivas:

```
módulos = (los del work_group)  ∪  (extra_modules)     ∩  (módulos de la empresa)
```

**Solución.** Una tercera capa que RESTA, `users.denied_modules`, que gana sobre
las otras dos:

```
módulos = ((los del work_group) ∪ (extra_modules) − (denied_modules))  ∩  (módulos de la empresa)
```

Y una clave de módulo nueva, **`treasury_banks`**, para la pestaña de Bancos
dentro de Tesorería: es lo que había que poder recortar sin partir la pantalla
en dos. Cuelga de `treasury` (`MODULO_PADRE`), así que se alcanza por el padre
—a quien recibió Tesorería como extra no hay que otorgarle los bancos aparte— y
frente a los módulos contratados por la empresa se mide con el padre.

En el **Súper Admin → Usuarios → Permisos**, las casillas de «Módulos
adicionales» ya no salen bloqueadas cuando el módulo viene del grupo: la casilla
dice lo que el usuario **ve**, y desmarcarla lo quita (sale «· quitado»).

**Dónde queda el candado.** `requireModule` niega el módulo quitado, y todas las
rutas de bancos (`/treasury/bancos/*`) quedaron detrás de
`requireModule('treasury_banks')`: tampoco se llega escribiendo la URL.

**Lo que surte efecto cuándo.** La restricción viaja en el token. Para que una
sesión abierta no siga viendo lo que se le acaba de quitar, `authenticateToken`
relee `denied_modules` de la base mientras el token no traiga el campo (los
emitidos antes de este cambio), y el refresco de token lo lee siempre de la base
en vez de arrastrar el valor anterior.

---

## 59. La conciliación bancaria sólo casaba «varios del banco contra UNO del auxiliar»

**Síntoma.** Un estado de Mercado Pago con 228 movimientos y 183 sin match. La
realidad del mostrador son varias liberaciones de dinero del banco contra varias
pólizas de ventas del mes, y eso no se podía amarrar: el cotejo manual aceptaba
N movimientos del banco pero **una sola** línea de la 102. Tampoco había forma
de empezar de cero cuando el cotejo salía mal — deshacer 228 renglones de uno
en uno no es una opción.

**Causa.** `bancos_movimientos.conciliado_line_id` es una columna: un movimiento
apunta a una línea. Varios movimientos pueden apuntar a la misma, pero un
movimiento no puede apuntar a varias.

**Solución.** Un **grupo** que amarra los dos lados
(`2026-12-04b_conciliacion_grupos.sql`):

- `bancos_movimientos.conciliado_grupo_id` en el lado del banco.
- tabla `bancos_conciliacion_lineas (grupo_id, line_id, entry_id)` en el lado
  del auxiliar, con `UNIQUE (company_id, line_id)` para que una línea no quede
  amarrada a dos grupos y se cuente doble.
- `conciliado_line_id` se conserva apuntando a la primera línea del grupo, así
  que todo lo que ya leía esa columna sigue igual.

Deshacer suelta el **grupo entero**: media conciliación viva sería un descuadre
sin origen visible. `empatado_con` del auxiliar ahora también mira el grupo —sin
eso, las líneas de un cotejo N↔M seguirían saliendo «en tránsito»— y el cotejo
automático ya no reusa líneas que están en un grupo.

**La diferencia no se rechaza.** Cuando los movimientos del auxiliar se acaban,
los del banco que sobran se concilian igual: esa diferencia es justo lo que
después sale en el reporte de saldos ajustados. Lo que no puede pasar es que
alguien la amarre sin enterarse, así que hay una **vista previa** con los
renglones de los dos lados, la suma de cada uno y la diferencia, antes de
aceptar.

**Y un botón para empezar de cero.** «Borrar conciliación» deshace el estado
completo: lo cotejado se desliga (esas pólizas son de la contabilidad y no las
creó la conciliación), lo contabilizado desde aquí se borra con su póliza, y las
facturas y recibos marcados como pagados vuelven a quedar por pagar. El estado
de cuenta y sus movimientos se conservan.

---

## 60. El remanente del estado de cuenta: 176 pólizas que nadie quiere ver

**Fecha.** 2026-12-04 · Conciliación bancaria

**El caso.** Terminado el cotejo de un corte de mostrador sobraron **176
depósitos** que suman **$14,023.23**: liberaciones chicas de Mercado Pago, de
$24.94, $38.38, $119.92. Contabilizarlos con el botón de siempre son 176
pólizas de ochenta pesos en el libro diario, y elegir 176 veces la misma
contracuenta no es trabajo que nadie vaya a hacer.

**Solución.** Un botón más en la barra de selección —**«Póliza del remanente»**—
que los manda a **UNA** póliza:

- el lado del **banco no se edita**: lo fija la suma de lo seleccionado (los
  depósitos cargan la 102, los retiros la abonan; en tarjeta de crédito se
  invierte, por ser pasivo). Ese importe es el único dato que no está a
  discusión: el dinero ya pasó por la cuenta.
- el **primer renglón de la contrapartida nace con el neto completo** del lado
  contrario, que es el caso de siempre —muchos depósitos contra una cuenta de
  ingresos—, así que basta elegir la cuenta. Quien lo quiera partir baja el
  importe y agrega renglones.
- abajo, el **cuadre con su cifra** («Faltan $X por cuadrar») y el botón
  apagado hasta que la diferencia sea cero. La base tiene un trigger que
  rechaza una póliza descuadrada, y ese rechazo llega como un error de Postgres
  que no le dice nada a nadie: más vale enseñar la diferencia antes.
- al crearla, los 176 movimientos quedan con esa `poliza_id` y en
  `contabilizado`, así que ya no reaparecen en el remanente.

**Dos candados.** No se mezclan dos cuentas bancarias en una póliza (el cargo
iría a una 102 y el abono a otra, y el estado de cuenta dejaría de cuadrar con
las dos), y los que ya traían póliza se ignoran en vez de duplicarse.

---

## 61. Cédulas fiscales en ceros aunque las pólizas salgan bien

**Fecha.** 2026-12-04 · Contabilidad → Reportes → Cédulas fiscales

**El caso.** Una PF en RESICO (626) con facturación corriente en NEXO: las
pólizas de venta se generan bien, y la cédula de ISR RESICO sale con los doce
meses en **$0.00**.

**La causa.** La cédula leía **sólo la bóveda** (`cfdi_recibidos`), que se llena
con la **descarga masiva del SAT** —un proceso aparte, que puede ir con semanas
de atraso o estar apagado (`ENABLE_SAT_DESCARGA_CRON`)—. Quien factura **desde
NEXO** tiene sus ingresos en `invoices` desde el minuto en que timbra: de ahí
sale la póliza, por eso ésa sí cuadraba, y la cédula no veía nada.

**Solución.** `porMesFlujo` y `porMesDevengado` leen **también** lo timbrado en
NEXO:

- `invoices` timbradas, no canceladas, no borrador (en flujo, sólo las **PUE**;
  en devengado, todas las tipo I).
- `payments` con `document_status='STAMPED'` — los **complementos de pago**, que
  en flujo son el momento en que el PPD se reconoce.
- con `NOT EXISTS` sobre el UUID de la bóveda, para **no contar dos veces** lo
  mismo cuando la descarga del SAT por fin llegue.
- si la fila trae su XML timbrado se usa ése (el desglose por tasa es el del
  comprobante); si no, se cae a las columnas de la factura.

**Y el aviso amarillo se veía desarmado.** El `<p>` del banner llevaba
`flex items-start gap-1.5` para alinear el icono, y eso convierte **cada `<b>` y
cada trozo de texto en una columna del flex**: el párrafo salía en tiras
verticales. Todo el texto va ahora dentro de un `<span>`, así el flex tiene dos
hijos —icono y texto— y no veinte.

---

## 62. Y si la cédula sigue en ceros: que ella misma diga por qué

**Fecha.** 2026-12-04 · Contabilidad → Reportes → Cédulas fiscales

**El caso.** Después del arreglo 61 la cédula seguía en ceros. El problema de
fondo es de diagnóstico: **un cero puede ser tres cosas muy distintas** y en
pantalla las tres se ven idénticas:

1. no hubo ingresos en el año,
2. los comprobantes existen pero **no han llegado los XML** (la bóveda del SAT
   va con atraso, o está sólo el metadato sin el comprobante),
3. todo es **PPD sin complemento de pago**: en base de flujo el ingreso se
   reconoce al cobrarse, así que el cero es **correcto** hasta que se timbre el
   REP,
4. o las facturas están **capturadas pero sin timbrar**, que no son ingreso
   fiscal.

Adivinar cuál es desde fuera cuesta un viaje de ida y vuelta por cada hipótesis.

**Solución.** `fuenteCedulas()` + `GET /accounting/cedulas/fuente/:anio` cuentan
lo que hay en cada fuente, y la pantalla lo enseña en un panel bajo el aviso,
**abierto por omisión cuando no hay nada que sumar**:

- bóveda del SAT: ingresos tipo I con XML, cuántos de ellos PUE, complementos,
  los que están **sólo como metadato** (sin XML no se pueden sumar: el desglose
  de impuestos vive en el comprobante) y los recibidos;
- timbrado en NEXO: facturas timbradas, cuántas PUE, complementos, y las
  **capturadas sin timbrar**;
- cuántos entran de verdad a la cédula en base de flujo.

Arriba, el diagnóstico en una frase, elegido por el caso que aplique. Esto **no
entra en el cálculo**: es para que el cero deje de ser mudo.

---

## 63. La cédula desde la contabilidad (no todos facturan lo que cobran)

**Fecha.** 2026-12-04 · Contabilidad → Reportes → Cédulas fiscales

**El dato que faltaba.** El panel del 62 lo dijo de una: **0 comprobantes
emitidos** en el año y **284 recibidos**. La empresa no factura sus ingresos.

**Y eso no es un error del sistema.** El Anexo 24 habla de CFDI, y la cédula
nació leyendo CFDI, pero una buena parte de los contribuyentes **no factura todo
lo que cobra** —por desconocimiento o por no tener con qué— y al despacho le
toca contabilizar **lo que entró al banco**. Para ésos la bóveda está vacía del
lado de los ingresos y la cédula también, aunque la contabilidad esté completa y
cuadrada.

**Solución: la cédula se puede alimentar de las PÓLIZAS.** Un selector de
**Origen** en la barra —*CFDI* o *Contabilidad*— que llega a las cuatro cédulas
(ISR PF, RESICO, PM 601, IVA) y también a sus Excel y PDF.

- Ingresos por las cuentas de resultados, con **la misma regla que el estado de
  resultados**: por `tipo` **o** por agrupador SAT (4 = ingresos, 5/6/7 = costos
  y gastos) —hay catálogos importados con el `tipo` mal puesto— y **fuera** las
  pólizas de cierre (`regla LIKE 'cierre%'`), que ponen las nominales en cero:
  sin eso, diciembre se comería el año.
- IVA trasladado del agrupador **208** y acreditable **pagado** del **118**; el
  pendiente (209/119) todavía no es del mes.
- La tasa se deduce del IVA contra la base (16 / 8 / cero), igual que ya se hacía
  con las pólizas manuales.

**Por qué no se duplica nada.** Porque los dos orígenes **no se mezclan**: o se
leen CFDI, o se leen pólizas. Un CFDI contabilizado **ya es** una póliza; sumar
los dos sería contar el mismo ingreso dos veces. La pantalla elige uno, lo dice
en el panel, y manda ese mismo origen al Excel y al PDF.

**Y arranca sola donde debe.** Si no hay un solo CFDI emitido pero las pólizas
sí traen ingresos, la cédula abre ya en «Contabilidad»: pedirle al usuario que
además adivine el botón sería dejarle el cero en la cara otra vez.

---

## 64. «Insufficient permissions» al dar de alta un almacén

**Fecha.** 2026-12-05 · Almacenes → Nuevo almacén

**Síntoma.** El usuario de PROKINESPORT captura el almacén **PK01** (nombre
PROKINESPORT, AV. INDEPENDENCIA 1113, CP 20137 El Plateado), le da Guardar y la
pantalla contesta **«Insufficient permissions»**. Los datos estaban bien: el
rechazo era del permiso, no de la captura.

**Causa.** `POST /warehouses` y `PUT /warehouses/:id` estaban cerrados con
`authorize('ADMIN', 'SUPER_ADMIN')`, es decir **por ROL**. No había forma de
darle esa sola tarea a un encargado de almacén: o se le subía a administrador de
toda la empresa, o no podía crear almacenes. Las casillas de «Permisos» no
tenían nada que ofrecer porque la ruta no miraba capacidades.

**Solución.** Las dos rutas piden ahora la capacidad **`warehouse:manage`**
(«Dar de alta y editar almacenes»). Como el catálogo de capacidades se le sirve
a la pantalla de usuarios, **la casilla aparece sola** en Súper Admin →
Usuarios → Permisos; también va incluida en el grupo **ALMACEN** y en la
plantilla **ALMACENISTA**.

**Lo que NO se movió.** `DELETE /warehouses/:id` sigue siendo de ADMIN o
SUPER_ADMIN: borrar un almacén se lleva sus existencias, y eso no es tarea de
captura.

**Cómo habilitarlo.** Súper Admin → Usuarios → el usuario → **Permisos** →
marcar «Dar de alta y editar almacenes». Alternativa: moverlo al grupo de
trabajo **ALMACEN**, que ya la trae.

**Commit.** `86303fe`.

---

## 65. Una prueba en rojo que no tenía nada roto

**Fecha.** 2026-12-05 · `backend/src/modulos-contratables.test.ts`

**Síntoma.** `npx jest` fallaba en **«treasury_banks» tiene casilla en la tabla
de empresas**, sin que nadie hubiera tocado tesorería.

**Causa.** La prueba del **#30** vigila que todo módulo con `requireModule` se
pueda **contratar** desde la tabla de empresas, y daba por contratable a
`treasury_banks`. Pero esa clave **no es un bloque del menú**: es la **pestaña
de bancos dentro de Tesorería**, y el propio código lo dice en `MODULO_PADRE`.
La empresa contrata Tesorería y se lleva la pestaña; lo que se recorta ahí es
**por usuario** —quien ve cuentas por pagar sin ver los saldos del banco—, no
por empresa. Nunca iba a tener casilla.

**Solución.** Las exclusiones de la prueba se **derivan de `MODULO_PADRE`** en
vez de escribirse a mano. Así el siguiente submódulo no vuelve a pintarla de
rojo sin que nada esté mal.

**Lo que se aprende.** Una prueba estructural que lee archivos es barata y
atrapa el olvido de verdad (lo del #30), pero tiene que conocer las excepciones
del modelo que vigila **leyéndolas del código**, no copiándolas.

**Commit.** `9e6d590`.

---

## 66. El ingreso se declara en un mes y se asienta en otro, y nadie lo veía

**Fecha.** 2026-12-05 · Contabilidad → Cierre del ejercicio · Periodos

**El caso.** La **factura global de octubre** de LOGJ9010071V0 (`EWNZYE-I-14`,
UUID `CD75A389-14D5-5BA9-81E0-F2290D43F88C`) está **devengada el 31/10/2026** y
su **CFDI es del 03/11/2026**. Las dos fechas están bien: se vendió en octubre y
se facturó en noviembre.

**El problema.** El ingreso y su IVA se **declaran por la fecha del comprobante**
(noviembre) y quedan **asentados por la de la póliza** (octubre). Ese mes la
contabilidad y la declaración **no cuadran entre sí**, y no había nada que lo
dijera: cada pantalla por separado se ve perfecta, y el descuadre aparece meses
después, cuando el SAT pregunta o cuando el contador compara.

**Solución: el cierre lo avisa.** `determinarResultado` devuelve ahora
`cfdiOtroMes` y el aviso sale en tres lugares, que son los tres momentos en que
alguien cierra:

1. El **panel** de Cierre del ejercicio (mes y anual), con la lista: póliza,
   fecha de la póliza, fecha del CFDI, comprobante, tercero e importe.
2. **Arriba del cuadro de confirmación**, antes de «Qué voy a hacer»: si fuera
   al final, se confirma sin leerlo.
3. En **Periodos**, al congelar el mes, porque el mes también se cierra desde
   ahí. Si la consulta falla, el cierre no se detiene por eso.

**Es un AVISO, no una corrección.** Cuál de las dos fechas vale es decisión
contable de quien cierra —¿el ingreso de la global de octubre va en octubre,
cuando se vendió, o en noviembre, cuando se facturó?— y mover la fecha de un
asiento ya asentado no lo decide un programa. El cierre se hace igual.

**Lo que NO se avisa, para que sea señal y no ruido.**

- Sólo comprobantes **I y E**: ahí vive el IVA, que es lo que descuadra la
  declaración. La **nómina (N)** se timbra al pagar y cruza de mes por diseño.
- **Fuera los cobros y los pagos** (`cobro%`, `pago%`): esa póliza va con la
  fecha del dinero y su CFDI es de otro mes **a propósito** —se cobra en
  diciembre una factura de octubre—. Avisarlo sería ruido cada mes, y **el ruido
  se aprende a ignorar**: entonces tampoco se ve lo de verdad. Lo que se vigila
  es el **devengo**: ventas, compras, notas de crédito y las pólizas manuales
  con UUID.
- El periodo se mira por **los dos lados**: entra el par si la póliza **o** el
  CFDI caen en el mes que se cierra. Así el caso de arriba sale al cerrar
  **octubre** (por la póliza) y otra vez al cerrar **noviembre** (por el CFDI,
  que es cuando se declara) — que es justo cuando hace falta verlo.
- El **tercero** sale de comparar contra el RFC de la empresa, no de adivinar
  por la regla, para que también salga bien en una póliza manual.
- Un CFDI **cancelado** no se esconde: viene marcado.

**Cómo se comprobó.** Fixture en la base local dentro de `BEGIN`/`ROLLBACK` con
cinco casos: el real avisa en octubre **y** en noviembre; la venta del mismo mes
no avisa; el cobro de una factura de octubre pagada en noviembre no avisa; la
nómina tampoco; y una compra con la situación espejo (póliza 20/11, CFDI 28/10)
sí avisa. Ocho pruebas fijan esas decisiones: la regla vive en una **consulta**,
no en una función, así que lo que se vigila es la consulta.

**Commit.** `2a8a990` (código), `638b436` (esta nota).

---

## 67. Un combo buscable que sólo devuelve texto elige al tercero equivocado

**Fecha.** 2026-12-05 · `frontend/src/components/ComboBuscable.tsx` ·
`ComboCatalogo.tsx`

**El punto de partida.** Un `<select>` con 400 clientes se recorre con el ratón.
En una pantalla de captura —factura, cotización— ése es el cuello de botella,
y lo mismo con el producto y con el proveedor. El motor para arreglarlo **ya
existía**: `ComboBuscable`, el de las cuentas del catálogo (teclado completo y
panel flotante que no recorta la tabla). Reusarlo era la decisión obvia.

**Primera trampa: el texto no identifica al registro.** `ComboBuscable` avisaba
el **valor** elegido, y la pantalla tenía que volver a buscar el registro por él
para autollenar RFC, domicilio o precio. Con dos clientes que se llaman igual
—«GRUPO CONSTRUCTOR DEL NORTE» y «GRUPO CONSTRUCTOR DEL NORTE SA DE CV», o el
mismo nombre en dos empresas— eso **llena el cuadro con los datos del otro**, y
sin error: la factura sale bien formada y dirigida a quien no era. No es un
problema de rendimiento; es de identidad.

**Solución.** `OpcionCombo` lleva ahora `dato` (el registro completo) y el combo
avisa con `onElegirOpcion`. Quien elige recibe **el renglón**, no su etiqueta:

    const elegir = (o: OpcionCombo) => {
      onChange(o.valor); cerrar(); onElegirOpcion?.(o); onBlurGuardar?.(o.valor);
    };

Encima van tres envolturas (`ComboCliente`, `ComboProveedor`, `ComboProducto`,
más `ComboProductoId` para filtros que guardan el id) con un solo `onElegir`
que entrega el registro.

**Segunda trampa: el filtro ya no se podía vaciar.** Un `<select>` de filtro
trae su `<option value="">Todos</option>`; un combo buscable, no. Al cambiarlos
—Cobranza detallada, Órdenes de compra, Punto de venta— quedaba un filtro que
se podía poner pero **no quitar**: había que recargar la pantalla. Se resolvió
con `vacio`, que mete adelante un renglón con valor vacío y la etiqueta que
corresponda («Todos», «— Sin asignar —», «Público general (sin factura)»).

**Lo que se aprende.** Al sustituir un control nativo por uno propio, lo que se
rompe no es lo que el control hacía de bonito, sino **lo que hacía gratis**: el
`<option>` vacío, el poder deseleccionar, el nombre que ya venía amarrado a un
id. Y el autollenado de la cotización quedó **editable a propósito**: una
cotización se le manda a quien **todavía no es cliente**, y el domicilio del
catálogo puede no ser el de la entrega.

**Commit.** `4f1b16c` (código), `ccbefaf` (bitácora).

---

## 68. Un commit que no compilaba, por arrastrar un archivo renombrado de otro cambio

**Fecha.** 2026-12-05 · historia de `erp-unificado`

**Síntoma.** El commit del arreglo de la prueba (#65) se llevó, además, un
archivo **movido de carpeta** que pertenecía al cambio siguiente. Resultado: ese
punto de la historia **no compila** —el modal de empleados seguía importando la
ruta vieja— aunque el antes y el después estén bien.

**Causa.** El movimiento ya estaba en el índice de git de un rato antes, y el
`commit` tomó lo que había en el índice en vez de sólo los archivos del arreglo.

**Solución.** `git reset HEAD~2` y volver a hacer cada commit **nombrando sus
archivos**, uno por cambio. Se corrigió antes de empujar, así que la historia
publicada está limpia.

**Lo que se aprende.** Un commit que no compila no molesta hoy: molesta el día
que alguien hace `git bisect` buscando otra cosa y la compilación revienta en un
punto que nada tiene que ver. Si un cambio incluye un **renombrado o un
movimiento**, va solo en su commit: es el que más fácil se cuela, porque git lo
tiene que registrar en el índice para detectarlo.

---

## 69. Lo que se rompe al abrir una pantalla al público (catálogo web)

**Fecha.** 2026-12-05 · `modules/cotizaciones/catalogo-web.*` ·
`pages/catalogo/CatalogoPublico.tsx`

**El cambio de reglas.** El catálogo web es, con la tienda, la única pantalla de
NEXO que cualquiera puede abrir sin cuenta. Lo que hay que vigilar deja de ser
que la cuenta cuadre y pasa a ser que un desconocido no pueda hacer de más.
Cuatro cosas se vieron al armarlo, y ninguna se nota leyendo el código después:

**1. El precio del navegador.** Lo natural es mandar el carrito completo
—producto, cantidad, precio, importe— y guardarlo. Entonces basta abrir la
consola, editar el JSON y cotizarse un tractor en un peso; y la cotización sale
bien formada, con folio, y nadie se entera hasta que alguien la factura. Del
visitante se cree **sólo qué producto y cuántas piezas**: el precio y la
descripción se vuelven a leer de `products` al crear la cotización. Comprobado
mandando `precio: 1`: lo que queda grabado es el del catálogo.

**2. «No existe» y «está apagado» tienen que sonar igual.** Un 404 distinto para
cada caso convierte el enlace en una forma de averiguar qué empresas son
clientes de NEXO: se prueban direcciones y las que contestan «apagado» existen.
Las dos contestan *Este catálogo no está disponible*.

**3. Dar de alta al visitante como cliente.** Es la tentación obvia —ya escribió
nombre, RFC y domicilio—, y es basura en el catálogo de clientes: datos que
nadie verificó, con los que después se factura. Sus datos viajan **en la
cotización**, se marca `cliente_nuevo`, y abrir el expediente fiscal sigue
siendo un acto de alguien de la casa. Si **ya** es cliente, se liga por RFC (y
si no lo dio, por correo) y se completa lo que no escribió.

**4. El tope de 50 abiertas, que era una ayuda, se vuelve una puerta.** Con el
catálogo público, un script deja cientos de cotizaciones en una noche, el tope
se llena y entonces **el vendedor ya no puede capturar la suya**. Se le puso
freno aparte: 30 solicitudes web por empresa y por hora.

**Y una de peso, no de seguridad: la foto.** Las que había son de 900 px (~80
KB). Una rejilla de 60 productos son casi 5 MB para pintar cuadros de 95 px: en
un teléfono con datos eso es la diferencia entre ver el catálogo y cerrarlo. Se
guarda una **miniatura** en `ec_product_media.mini`, generada al subir y, en las
viejas, la primera vez que alguien las pide (y se guarda, así sólo pasa una
vez). La grande se reserva para el clic.

**Lo que se aprende.** Al abrir una pantalla al público no basta con quitarle el
login: hay que volver a preguntarse, dato por dato, **cuál de los que llegan es
del visitante y cuál es de la casa**. Todo lo que sea de la casa —precio,
descripción, a qué empresa pertenece el producto, si el cliente existe— se lee
de la base, nunca de la petición.

**Commit.** `5596121` (código), `1a0de58` (esta nota).

---

## 70. Una pantalla del menú de Productos, cerrada con el módulo de Facturas

**Cuándo.** 05/12/2026, al extender el catálogo web a todas las empresas.

**El síntoma que habría llegado.** «Entro a Productos → Catálogo web y me dice
que no tengo permiso», de una empresa que **sí** tiene el módulo de Productos.
No pasó en GRUPO HCGM porque tiene todos los módulos; se habría visto hasta el
primer cliente con Productos y sin Facturas.

**La causa.** La configuración del catálogo nació del lado que la usa al final
—la cotización— y quedó colgada de `/cotizaciones`, que se monta con
`gated('invoices')`. La opción del menú, en cambio, vive bajo Productos, que no
pide ese módulo. Así que la pantalla **se ofrecía** y al abrirse contestaba 403.

**La regla que faltaba, y que vale para cualquier pantalla nueva:** *la puerta
de un endpoint tiene que pedir el mismo módulo que el menú donde está la
opción.* No el módulo del dato que produce — el catálogo devuelve cotizaciones,
pero eso es su salida, no su puerta.

**La solución.** La configuración se movió a su propio router,
`products-catalogo-web.routes.ts`, montado sobre `/products` (sin módulo, igual
que el resto de Productos) y **antes** de `productsRoutes`, para que `/:id` no
se coma `/catalogo-web`. La pantalla además **avisa** —no bloquea— cuando la
empresa no tiene Facturas: las solicitudes caen en Facturas → Cotizaciones, y
prender el catálogo sin ese módulo sería recibir pedidos que nadie puede abrir.

**De paso, un hueco más viejo.** El catálogo de productos se escribía con sólo
tener sesión: cualquier usuario de la empresa daba de alta, editaba y borraba, y
los **dos importadores** (plantilla Excel y XMLs de CFDI) también. Ahora piden
`producto:manage`; prender el catálogo público y cambiar su dirección o sus
precios pide `catalogo_web:manage`, que es una decisión comercial. **Leer no
cambió** para nadie, y ADMIN, SUPER_ADMIN y MANAGER las heredan, así que no se
le quitó nada a quien ya trabajaba.

**Lo que se aprende.** Un candado que se brinca subiendo un archivo no es un
candado: al cerrar una pantalla hay que listar *todas* las rutas que escriben
ese dato, importadores incluidos, no sólo el botón visible.

**Commit.** `df29d80` (código), `f53b973` (esta nota).

---

## 71. El botón que «no hacía nada»: un aviso pintado detrás del panel

**Cuándo.** 05/12/2026, con el catálogo web ya en vivo en `hcgm.com.mx/erp`.

**El síntoma.** Un visitante eligió dos productos, escribió su nombre y pulsó
**«Enviar mi solicitud»**. No pasó nada: ni folio, ni error, ni nada. La
conclusión natural —y la que llegó— fue que el catálogo no mandaba la
cotización a NEXO.

**Lo que de verdad pasaba.** El servidor contestaba **bien**: faltaba el correo
o el teléfono, y lo decía con esas palabras. El aviso se pintaba con el estado
`msg`, que vive **en el catálogo**, y el panel de datos estaba abierto encima.
El texto salía arriba a la izquierda, fuera de donde el visitante tenía los
ojos. En un teléfono, donde el panel ocupa la pantalla completa, habría sido
**invisible del todo**.

Se comprobó en el sitio en vivo: con el mismo carrito y un correo escrito, la
solicitud entró a la primera y devolvió **COT-1**. El motor nunca estuvo roto;
lo que estaba roto era dónde se pintaba la respuesta.

**La regla.** *El aviso de una acción se pinta donde está el botón que la
dispara.* No en la pantalla de atrás, no arriba del todo, no en una franja que
hay que ir a buscar. Si el botón está dentro de un panel, el aviso va dentro del
panel.

**La solución.** Un estado aparte (`errEnvio`) que se dibuja **pegado al botón**,
en rojo; los campos Correo y Teléfono se pintan de rojo cuando son los que
faltan (`faltaContacto`), y la pantalla revisa nombre y contacto **antes** de
salir a la red, para contestar sin ir y volver. El servidor sigue revisando lo
mismo: esto es cortesía, no candado.

**Dónde más puede estar el mismo defecto.** En cualquier pantalla con un panel,
un cajón o un modal cuyo aviso viva en el estado de la página de atrás. Al
revisar una pantalla nueva conviene abrir el panel y provocar el error a
propósito: si el aviso no se ve sin cerrar nada, está mal puesto.

**Commit.** `981108c` (código), `ec2b405` (esta nota).

---

## 72. En Excel, el borde de una celda combinada no se pinta celda por celda

**Cuándo.** 05/12/2026, copiando el formato de cotización de la casa a Excel.

**El síntoma.** El recuadro del cliente salía con **línea a la derecha de cada
columna** —como si la combinación no existiera— y **sin la orilla izquierda**.

**La causa.** Así se hace en Excel a mano, y así está en el archivo original:
cada celda de `A7:G7` guarda su propio borde (la primera lleva el izquierdo, la
última el derecho, todas el de arriba y el de abajo). Pero **ExcelJS hace que
las celdas de un rango combinado COMPARTAN el estilo del maestro**: al
escribirles el borde una por una, cada escritura pisa a la anterior y todas
acaban con el de la última —derecha sí, izquierda no—.

**La solución.** En una combinación, el borde se escribe **una sola vez, en la
celda maestra**, con los lados que toquen. Para un recuadro de varios
renglones, cada renglón es su propia combinación (`A8:G8`, `A9:G9`…) y se le
dan los lados que le corresponden: el primero con tapa, el último con suelo,
todos con los dos costados. Un ayudante `lados({t,l,b,r})` lo deja legible.

**Cómo se detectó.** Leyendo el archivo generado con ExcelJS y comparando
`cell.border` contra el del original, celda por celda. A ojo no se veía: en la
pantalla de Excel las **líneas de cuadrícula** tapan el defecto, y sólo aparece
al imprimir o al quitar la cuadrícula. Por eso la comprobación visual se hizo
exportando la hoja a imagen **con la cuadrícula apagada**.

**Commit.** `a891eee`.

---

## 73. La columna que el punto de venta escribía y la tabla no tenía

**Cuándo.** 05/12/2026, empezando los cambios y devoluciones de mostrador.

**El síntoma.** Ninguno en producción: ahí el POS vende. Pero en la base local
—y en cualquier base NUEVA— la primera venta reventaría con
`column "line_total" of relation "pos_sale_items" does not exist`.

**La causa.** `pos_sale_items` nació **dos veces**: GDM_FAC y GDM Almacén
hicieron su propio punto de venta sobre el mismo nombre de tabla, y la fusión
de julio (`2026-07-28_fusion_pos_unificado.sql`) resolvió el choque con un
`IF`: si la tabla ya tenía la forma de Almacén, la deja como está —y ahí la
columna se llama `line_total`—; si no, la **reemplaza** por un esquema nuevo en
el que la columna se llama `total`. `pos.service.ts` siempre insertó
`line_total`. Entonces el POS funciona en las bases que ya existían y falla en
las que se crean desde cero. Un defecto que *no se ve* en la base donde se
trabaja todos los días.

**La solución.** La migración `2026-12-05c_pos_cambios.sql` agrega
`line_total` si falta y la rellena de `total` cuando esa existe. **No se
renombra `total`**: el renombre rompería cualquier consulta que ya la lea y
desde la migración no hay forma de saber cuáles son. Las dos columnas conviven
sin estorbarse porque ambas traen `DEFAULT 0`.

**Cómo se detectó.** Leyendo el catálogo real de la base (`information_schema`)
antes de escribir código nuevo sobre esa tabla, en lugar de confiar en el
`CREATE TABLE` de la migración más vieja.

**La lección.** Una migración con `IF` que crea **dos formas distintas** de la
misma tabla deja el esquema dependiendo de la historia de cada base. El código
que escribe en ella tiene que coincidir con **todas** las formas, o la
migración tiene que normalizarlas a una.

**Commit.** `bcceef2` (migración `2026-12-05c_pos_cambios.sql`).

---

## 74. Devolver dos veces la misma pieza al cancelar una venta con cambios

**Cuándo.** 05/12/2026, al conectar los cambios de mostrador con la
cancelación de ventas que ya existía.

**El síntoma.** No alcanzó a aparecer en pantalla: salió al contar existencias
en la prueba de punta a punta (`scripts/probar-pos-cambios.ts`). Después de un
cambio —el cliente regresa la pieza roja y se lleva la azul—, **cancelar** esa
venta dejaba la roja con **una pieza de más** en el almacén.

**La causa.** `cancelSale` devuelve lo que el ticket descontó sumando sus
`SALE_OUT`. Y el `SALE_OUT` de la pieza roja **sigue ahí**: la venta sí salió.
Lo que la cancelación no sabía es que esa pieza **ya había vuelto** al almacén
con el `CUSTOMER_RETURN` del cambio.

**La solución.** La cancelación ahora devuelve el **neto**: los `SALE_OUT` del
ticket menos los `CUSTOMER_RETURN` de los cambios de ese mismo ticket
(`reference_type = 'pos_return'`), y descarta los renglones que quedan en cero
o menos. La pieza del cambio —la azul— sí se devuelve, y es correcto: su
`SALE_OUT` también está apuntado al ticket porque se la llevó el cliente.

**Cómo se detectó.** Contando el inventario antes y después en una prueba que
corre contra la base de desarrollo y la deja como estaba. Una prueba
estructural no lo habría visto: el código «se lee bien» en los dos casos.

**La lección.** Cuando un documento se puede corregir después de nacido, toda
operación que lo *deshaga* tiene que mirar las correcciones, no sólo el
documento original.

**Commit.** `bcceef2`.

---

## 75. Un tope que restaba dos veces lo mismo, y dejaba el cambio en cero

**Cuándo.** 05/12/2026, primera corrida de la prueba de cambios.

**El síntoma.** Ticket con **dos** piezas del mismo producto. Se cambia una, y
al intentar cambiar la segunda: *«el ticket trae 1 y ya se devolvieron 1:
puedes regresar hasta 0»*. El cajero se quedaba sin poder hacer el segundo
cambio.

**La causa.** El tope se calculaba como *lo que trae el ticket* menos *lo ya
devuelto*. Pero el cambio **directo reescribe el ticket** —le quita el renglón
que regresó, porque ese ticket es lo que entra a la factura global del día—,
así que la resta ya estaba hecha en la primera cifra. Restarla otra vez la
contaba dos veces.

**La solución.** Sólo lo devuelto **con nota de crédito** baja el tope: esos
cambios dejan el ticket intacto a propósito, porque ya está dentro de un CFDI y
ahí sigue diciendo lo que decía. Las dos cifras viajan **separadas** a la
pantalla (`devuelta` y `devueltaDirecta`) en lugar de sumadas, para que el
cajero vea las dos cosas: lo que aún se puede regresar y lo que ya se cambió.

**La lección.** Si una operación corrige el documento, el saldo sale del
documento. Si la operación lo deja intacto a propósito, el saldo sale del
registro aparte. Mezclar los dos orígenes en una resta siempre cuenta algo dos
veces.

**Commit.** `bcceef2`.

---

## 76. Lo que falló al copiar el formato de la casa a Excel (y cómo se vio)

**Cuándo.** 05/12/2026, llevando la cotización de NEXO al formato de la hoja de
PROKINESPORT. Complementa la #72, que fue sólo el borde de las combinadas.

**Los síntomas, en orden de aparición.** Cuatro, y ninguno se veía leyendo el
código:

1. **Un renglón vacío entre las partidas y el SUB-TOTAL.** Los totales se
   colocaban en `ÚLTIMA + 2` en lugar de `ÚLTIMA + 1`: un fuera-de-uno de los
   de siempre, invisible hasta abrir el archivo.
2. **El logo flotando a medio pliego.** ExcelJS ancla las imágenes por columna
   y desplazamiento en EMU, no en píxeles ni en centímetros: puesto «en la
   columna I» quedaba donde la columna I *empieza*, no pegado al margen
   derecho.
3. **El logo estirado.** Se le daba un alto y un ancho fijos sin mirar la
   proporción real del archivo.
4. **Las descripciones largas, cortadas.** Las celdas combinadas **no ajustan
   el alto solas**: `wrapText` parte el texto y Excel no crece el renglón.

**Las soluciones.** El renglón vacío, corrigiendo el índice. El logo, pasando
los anchos de columna a píxeles (`ancho * 7 + 5`) para saber dónde termina la
hoja y restando el ancho de la imagen, con `nativeColOff` en EMU
(1 px = 9525). La proporción, **midiendo el archivo**: `medirImagen()` lee el
IHDR del PNG y recorre los marcadores SOF del JPEG, y la imagen se escala
dentro de una caja de 300 × 72 sin deformarse. El alto del renglón, calculado
del largo del texto (`15 * ceil(largo / 40)`, con tope de tres líneas) y todas
las celdas centradas en vertical, para que la cantidad y el precio queden a la
altura de una descripción de dos líneas.

**Lo que no compiló.** `paperSize: 1` para Carta: en ExcelJS el tamaño Carta se
expresa **omitiendo** la propiedad, y el literal `1` no está en su tipo. Se
quitó.

**Cómo se vio — esto es lo que vale de la nota.** A ojo en la pantalla de Excel
no se notaba casi nada: las **líneas de cuadrícula** tapan los defectos de
borde y de alineación. La comprobación que sí los encontró fue **exportar la
hoja a imagen con la cuadrícula apagada** (`DisplayGridlines = $false`) por COM
y mirar el PNG. Dos trampas de la herramienta en esta máquina:

- Con `Visible = $false`, Excel devuelve archivos **de 1 KB, vacíos**. Hay que
  abrirlo visible y darle un `Start-Sleep -Milliseconds 800` antes de exportar.
- `pdftoppm` y `unzip` **no están instalados**; para abrir el `.xlsx` se usó
  `Expand-Archive`, y el panel del navegador no toma captura de archivos
  locales.

**La lección.** Un formato no se da por copiado hasta **verlo impreso o
exportado sin cuadrícula**. Y al comparar contra un archivo de muestra, los
números (anchos, combinaciones, formatos, fórmulas) se **miden** leyendo el
archivo, no se estiman a ojo.

**Commit.** `a891eee` (código), `d4aba3e` (notas).

---

## 77. Una prueba que escribe en la base y no alcanza a limpiar

**Cuándo.** 05/12/2026, primera corrida de `scripts/probar-pos-cambios.ts`.

**El síntoma.** Las 32 comprobaciones del movimiento pasaron, y la prueba
reventó **al limpiar**:

    update o delete en «invoices» viola la llave foránea
    «stamp_usage_invoice_id_fkey» en la tabla «stamp_usage»

Y como la excepción salió desde el `finally`, **el resto de la limpieza no
corrió**: quedaron la factura global de prueba y una pieza de menos en la
existencia de un producto.

**La causa.** Dos llaves foráneas que no se habían mirado:

- `stamp_usage.invoice_id` y `stamp_usage.credit_note_id` son `ON DELETE NO
  ACTION`: el consumo de timbres **sobrevive** a propósito a la factura, para
  que nadie borre el registro de lo que ya se timbró.
- `stock_cost_layers.movement_id` cuelga de cada movimiento de **entrada**:
  borrar el movimiento sin su capa de costo deja la tabla de costos apuntando
  a nada.

**La solución.** La limpieza borra en orden de dependencia y el orden se leyó
del catálogo, no se supuso: primero `stamp_usage`, luego las capas de costo por
`movement_id`, luego los movimientos, luego las partidas y al final el
documento. Y la restauración de existencias va **después pero por su cuenta**,
de modo que un fallo en un borrado no se lleve lo demás.

**Cómo se detectó.** Corriendo la prueba. El rastro del fallo se cerró
consultando `information_schema` por todas las FK que apuntan a `invoices`,
`credit_notes` y `pos_sales` con su `delete_rule`, en lugar de ir arreglando
un error a la vez.

**La lección.** Una prueba que escribe en una base real no está terminada
cuando pasa: está terminada cuando **deja la base como estaba**, incluso si
falla a medias. Y antes de escribir su limpieza conviene pedirle a la base su
mapa de llaves foráneas.

**Commit.** `bcceef2`.

---

## 78. Un parche que «no hacía nada»: el script con acentos por la entrada estándar

**Cuándo.** 05/12/2026, editando archivos del repo con scripts de un solo uso.

**El síntoma.** Un script de Python que busca un texto con acentos y lo
reemplaza **no encontraba nada** (`AssertionError`), aunque el texto estaba ahí
tal cual. Peor: en una de las veces el aviso se perdió entre la salida de la
prueba que corría después, y se probó el archivo **sin el parche aplicado**.

**La causa.** El script iba por la **entrada estándar**
(`python - <<'EOF' … EOF`). Python lee ese código con la **página de códigos
del sistema** —cp1252 en esta máquina—, no en UTF-8, así que las cadenas con
acentos y comillas españolas quedaban con otros bytes y no casaban con el
archivo. El mismo script, idéntico, funciona guardado en disco.

**La solución.** Los parches se escriben a un archivo `.py` —con
`# -*- coding: utf-8 -*-` y leyendo/escribiendo con `io.open(..., encoding='utf-8')`—
y se corre `python ese-archivo.py`. Y cada parche termina imprimiendo lo que
hizo, para que su silencio no se confunda con éxito.

**La lección.** Una herramienta que falla **callada** es peor que una que
falla: el `assert` estaba bien puesto y aun así se trabajó un rato sobre un
archivo sin cambiar. Si un paso puede no hacer nada, tiene que **decirlo**, y
hay que leer su línea antes de seguir.

**Commit.** No aplica: es una trampa de la herramienta de trabajo, no del
producto.

---

## 79. El `$2` que Postgres no supo de qué tipo era

**Cuándo.** 06/12/2026, sembrando el dato inicial de los tres combos de la
cotización (Vigencia, Condiciones, Vendedor).

**El síntoma.** Esta consulta —que a la vista no tiene nada raro— **no corre**:

```sql
INSERT INTO cotizacion_catalogos (company_id, tipo, nombre)
SELECT $1, $2, $3
 WHERE NOT EXISTS (
       SELECT 1 FROM cotizacion_catalogos
        WHERE company_id = $1 AND tipo = $2
     )
```

    para el parámetro $2 se dedujeron tipos de dato inconsistentes

**La causa.** `$2` aparece **dos veces y en dos contextos**: en la lista del
`SELECT`, donde no hay nada de qué deducir el tipo, y en el `WHERE`, donde se
compara contra una columna `varchar`. Postgres resuelve los tipos de los
parámetros **una sola vez para toda la consulta** y se niega a elegir por su
cuenta entre `unknown` y `varchar`.

**La solución.** Castear en los dos lugares:
`SELECT $1::uuid, $2::varchar, $3::varchar` y `WHERE company_id = $1::uuid AND
tipo = $2::varchar`.

**Cómo se detectó — esto es lo que vale de la nota.** Con un **EXPLAIN** de
todas las consultas nuevas antes de entregar nada. La siembra corre una vez por
empresa, al abrir la pantalla de cotizaciones: sin el EXPLAIN, el error habría
aparecido en la pantalla del usuario, y además en una ruta de **lectura**, donde
nadie lo estaría esperando. Fue 1 de 14 consultas; las otras 13 pasaron.

**La lección.** Un parámetro repetido en dos contextos distintos es un tipo sin
resolver. Y la regla de la casa —EXPLAIN antes de entregar SQL— se acaba de
pagar sola otra vez.

**Commit.** `f9534cc`.

---

## 80. El campo que la pantalla manda SIEMPRE

**Cuándo.** 06/12/2026, al ligar el precio de mayoreo a uno de los cinco niveles
de precio.

**El síntoma —que nunca llegó a pasar, y por eso vale la nota—.** La regla nueva
era: «si alguien escribe el precio de mayoreo a mano, el nivel elegido se
suelta» (`nivel_mayoreo = NULL`), porque de otro modo el siguiente cambio del
precio de lista recalcularía el nivel y pisaría el importe que una persona puso
a propósito. Escrito así:

```ts
if (data.wholesalePrice !== undefined) {
  fields.push('wholesale_price = $n');
  fields.push('nivel_mayoreo = NULL');   // ← aquí está el daño
}
```

La ficha del producto manda **todos** sus campos en cada guardado, aunque se
haya abierto para corregir una letra del nombre. Con ese código, **cada vez que
alguien guardara un producto se apagaría el escalón elegido**, sin tocarlo y sin
avisar: la ficha seguiría mostrando el mismo precio de mayoreo, pero al subir el
precio de lista dejaría de seguirlo.

**La solución.** Soltar el nivel **sólo si el importe cambió de verdad**,
comparando en centavos contra el valor que ya tenía el producto:

```ts
const enCentavos = (v: number | null) => (v == null ? null : Math.round(v * 100));
if (enCentavos(nuevo) !== enCentavos(antes)) fields.push('nivel_mayoreo = NULL');
```

Y una comprobación en la prueba de punta a punta que guarda la ficha mandando el
**mismo** mayoreo y exige que `nivel_mayoreo` siga ahí.

**La lección.** `!== undefined` contesta «¿vino el campo?», no «¿cambió?». En un
formulario que manda todo, son dos preguntas muy distintas, y la segunda es casi
siempre la que se quería preguntar. Antes de colgar un efecto secundario de la
presencia de un campo, hay que mirar quién lo manda y cuándo.

**Commit.** `f9534cc`.

---

## 81. Dos atajos que `tsc` cobró en el acto

**Cuándo.** 06/12/2026, escribiendo el servicio de venta rápida.

**Los síntomas.** Dos, en el mismo archivo:

1. `Cannot find module '../../utils/logger'`. El logger de este proyecto vive en
   `middleware/logger`, no en `utils/`. Se escribió de memoria.
2. `Argument of type 'number | undefined' is not assignable to parameter of type
   'number'` en `r2(d?.costo)`: el precio de compra es **opcional** —una venta
   rápida puede capturarse sin costo— y el ayudante de redondeo estaba tipado
   como `(n: number)`.

**Las soluciones.** La ruta real del logger, leída del archivo de al lado en vez
de supuesta; y `r2 = (n: any)`, que es lo que ya era en los otros módulos: el
ayudante existe justamente para recibir lo que venga de una pantalla.

**La lección.** Ninguno de los dos se veía leyendo el código, y los dos
aparecieron en el primer `tsc --noEmit`, en segundos. Correrlo **antes** de
pedirle a nadie que pruebe es más rápido que explicar por qué no arrancó.

**Commit.** `f9534cc`.

---

## 82. Una prueba estructural que se cayó por un comentario

**Cuándo.** 06/12/2026, probando que la venta rápida NO mueve existencias.

**El síntoma.** La comprobación

```ts
expect(VENTA_RAPIDA).not.toMatch(/warehouse_stock/);
```

falló, con el archivo correcto. La venta rápida no toca esa tabla en ninguna
línea de código: la palabra estaba en el **comentario** que explica por qué no
la toca («nace sin renglón en `warehouse_stock`, y por eso el punto de venta no
le descuenta inventario»).

**La solución.** Afirmar sobre el código sin comentarios:

```ts
const sinComentarios = (s: string) =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
expect(sinComentarios(VENTA_RAPIDA)).not.toMatch(/warehouse_stock/);
```

y dejar aparte una comprobación de que **el comentario sí está**, para que el
siguiente que pase no «arregle» la falta creyendo que es un olvido.

**La lección.** Una prueba que lee el código fuente lee también lo que está
escrito para humanos. En las afirmaciones **negativas** —«esto no debe
aparecer»— hay que quitar los comentarios primero; en las positivas, muchas
veces el comentario es justo lo que se quiere exigir.

**Commit.** `f9534cc`.

---

## 83. `NODE_PATH` no sirve para un módulo ESM

**Cuándo.** 06/12/2026, al generar el PDF del mapa de módulos con el Playwright
que ya está instalado en `tools/imss-opinion`.

**El síntoma.**

```
Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'playwright'
Did you mean to import "playwright/index.js"?
```

a pesar de correr el script con `NODE_PATH=.../tools/imss-opinion/node_modules`.

**Lo que no era.** No faltaba la instalación: el paquete estaba ahí y la ruta
era la correcta.

**La causa.** `NODE_PATH` lo lee el resolvedor de **CommonJS** (`require`). Un
archivo `.mjs` resuelve por el algoritmo de ESM, que **no mira `NODE_PATH`**:
sólo sube por `node_modules` desde la carpeta del archivo.

**La solución.** Importar por ruta, y construir la URL con `pathToFileURL` en
lugar de pegar `'file:///'` a mano (en Windows la ruta trae `\` y hay que
escaparlas, que es justo donde se rompe el siguiente):

```js
import { pathToFileURL } from 'url';
const RUTA_PW = process.env.RUTA_PLAYWRIGHT
  || path.join(AQUI, '..', 'imss-opinion', 'node_modules', 'playwright', 'index.js');
const pw = await import(pathToFileURL(RUTA_PW).href);
const chromium = pw.chromium || (pw.default && pw.default.chromium);
```

La última línea es la segunda mitad del mismo tropiezo: `playwright` es
CommonJS, así que al importarlo desde ESM **todo cuelga de `.default`** y
`const { chromium } = await import(...)` deja `chromium` en `undefined`; el
error no sale en el `import`, sale después, en `chromium.launch()`.

**La lección.** Compartir `node_modules` entre carpetas funciona con `require`
y no con `import`. Si el script es `.mjs`, la ruta va en el código.

**Commit.** `ad50eca`.

## 84. El `$$` que se convirtió en `$` solo

**Cuándo.** 06/12/2026, parchando el generador del PDF con un script de Node.

**El síntoma.** Después de aplicar un parche que no tocaba esa línea, el script
imprimió `páginas: undefined` y dejó de escribir las capturas, sin error. La
línea había pasado de

```js
const secciones = await pagina.$$('.pagina');   // todos los elementos
```

a

```js
const secciones = await pagina.$('.pagina');    // uno solo
```

**La causa.** El parche usaba `String.prototype.replace(a, b)` con el reemplazo
**como cadena**, y ahí `$$` es una secuencia de escape que significa «un `$`
literal». El texto nuevo contenía `pagina.$$(...)`, así que se insertó con un
solo `$`. Lo mismo pasa con `$&`, `` $` ``, `$'` y `$1`.

**La solución.** Pasar el reemplazo **como función**, que no interpreta nada:

```js
s = s.replace(a, () => b);
```

**La lección.** Un `replace` con texto que trae `$` cambia el texto en silencio.
En parches sobre código —que viven llenos de `$$`, `$1`, `${}`— el reemplazo va
siempre como función. Y conviene que el script avise de lo que hizo: aquí el
`console.log` decía que el parche se había aplicado, y era cierto; lo que no
era cierto es que hubiera quedado lo que se escribió.

**Commit.** `ad50eca`.

## 85. El PDF de once hojas que salió de veintidós

**Cuándo.** 06/12/2026, al imprimir el mapa de módulos con Chromium.

**El síntoma.** El HTML tenía once secciones, el script decía `páginas: 11`,
pero el PDF traía **22**: cada hoja de diseño salía seguida de una hoja casi
vacía con una tira de dos centímetros.

**La causa.** La sección medía `745px` de alto y la impresión pedía
`height: '745px'` **más** márgenes de `14px` arriba y `12px` abajo. El área
imprimible quedaba en `719px`, así que los `745px` no cabían y los `26px`
sobrantes se iban a la hoja siguiente.

**La solución.** Que la caja de la página mida **exactamente** la hoja, con
margen de impresión cero, y que el aire vaya dentro:

```css
.pagina { width:1056px; height:816px; padding:16px 18px 14px; }  /* 11 x 8.5 in */
```

```js
await pagina.pdf({ width: '11in', height: '8.5in', printBackground: true,
                   margin: { top: '0', right: '0', bottom: '0', left: '0' } });
```

Y, ya que `.pagina` lleva `overflow:hidden` —que recortaría en silencio un
renglón de más—, el script revisa y avisa antes de imprimir:

```js
const desbordadas = await pagina.evaluate(() => [...document.querySelectorAll('.pagina')]
  .map((p, i) => ({ n: i + 1, sobra: Math.round(p.scrollHeight - p.clientHeight) }))
  .filter((x) => x.sobra > 1));
```

**La lección.** En impresión, el alto de la caja y el de la hoja se suman con
los márgenes: o margen cero y el aire adentro, o caja = hoja − márgenes. Y
contar las hojas del PDF (`grep -ao "/Type */Page" archivo.pdf | wc -l`) no es
lo mismo que contar las secciones del HTML.

**Commit.** `ad50eca`.

---

## 86. La librería de PDF rebotaba facturas que abren bien

**Cuándo.** 06/12/2026, leyendo cinco facturas reales de proveedores
extranjeros para el módulo de prefactura.

**El síntoma.** De cinco documentos, **dos** no se dejaron leer con la librería
que ya trae el backend (`pdf-parse`, la misma que usa `leerPdf` del módulo de
cumplimiento):

```
invoice-2081fd78-...pdf  →  bad XRef entry
Invoice-7BAGRA1J-0004.pdf →  Illegal character: 41
```

**Lo que no era.** No estaban dañados: los dos abren sin una queja en cualquier
lector, tienen `%PDF-1.4`, su `trailer`, su `startxref`, su `%%EOF` y no están
cifrados. Tampoco era el tamaño ni el idioma.

**La causa.** `pdf-parse` lleva **pdf.js empaquetado adentro**, y la versión que
usa por omisión es de 2018. En `node_modules/pdf-parse/lib/pdf.js/` están
`v1.9.426`, `v1.10.88`, `v1.10.100` (la de omisión) y `v2.0.550`. Pasándole
`{ version: 'v2.0.550' }` uno de los dos empezó a leerse; el otro siguió
atorado. Con **`pdfjs-dist` 6.5** —el pdf.js de hoy— se leyeron **los cinco**.

**La solución.** Para leer PDF de terceros, `pdfjs-dist` moderno:

```js
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const doc = await pdfjs.getDocument({ data: bytes, useSystemFonts: true }).promise;
const contenido = await (await doc.getPage(n)).getTextContent();
```

**La lección.** Una librería que empaqueta a otra adentro envejece con ella. Si
el documento lo escribió un tercero —y una factura de proveedor **siempre** la
escribió un tercero— el analizador tiene que ser el nuevo, no el que venía de
regalo. Y conviene probar con archivos de verdad: con tres de cinco funcionando
parecía que todo estaba bien.

**Commit.** `9deba2b`.

## 87. La tabla que se leía por columnas: la hoja venía girada

**Cuándo.** 06/12/2026, leyendo un estado de cuenta de Interactive Brokers de
diez hojas.

**El síntoma.** El texto salía, pero sin sentido: un renglón con once fechas
seguidas, otro con veintiséis cantidades, otro con todos los precios. Las
**columnas** de la tabla, una por renglón.

**Lo que no era.** No era el orden de las piezas ni la tolerancia del agrupado.
Subir o bajar la tolerancia sólo cambiaba cuántas columnas se pegaban entre sí.

**La causa.** La hoja está impresa **de lado**: `page.rotate === 90`, y las
matrices de todas las piezas eran `0,7,-7,0`, es decir, texto girado. Al
agrupar por la coordenada Y —que es lo correcto en una hoja derecha— se agrupa
lo que visualmente es una **columna**.

**La solución.** Mirar la rotación y cambiar de eje:

```js
const girada = rotacion === 90 || rotacion === 270;
const eje   = (it) => (girada ? it.transform[4] : it.transform[5]);  // no cambia en un renglon
const orden = (it) => (girada ? it.transform[5] : it.transform[4]);  // ordena de izq. a der.
const abajo = girada ? 1 : -1;                                        // hacia donde avanza la hoja
```

Con eso, el mismo archivo pasó de sopa de números a la tabla de operaciones
renglón por renglón, con símbolo, fecha, cantidad, precio, importe y comisión
cada uno en su lugar.

**La lección.** En un PDF no hay renglones: hay piezas de texto con coordenadas,
y el renglón se reconstruye. Antes de reconstruirlo hay que preguntarle a la
hoja **cómo está puesta**. Los estados de cuenta —de banco o de casa de bolsa—
vienen girados con frecuencia, justo los documentos con las tablas más anchas.

**Commit.** `9deba2b`.

## 88. El heredoc que se come una diagonal invertida

**Cuándo.** 06/12/2026, dos veces el mismo día: al parchar el generador del
mapa de módulos y al escribir el extractor de respaldo de PDF.

**El síntoma.** Un script escrito con `cat > archivo <<'EOF'` quedaba con una
diagonal invertida de menos en las expresiones regulares:

```js
.replace(/\\([nrtbf])/g, ' ')   // lo que se escribio
.replace(/\([nrtbf])/g, ' ')    // lo que quedo en el archivo
```

y Node lo rechazaba: `SyntaxError: Invalid regular expression: Unmatched ')'`.
La otra vez quedó peor, porque **no** tronó: `RUTA_PW.replace(/\\/g, '/')`
quedó como `/\/g` y el archivo corrió con un comportamiento distinto.

**Lo que no era.** No era la comilla del delimitador: con `<<'EOF'` el intérprete
no toca nada. El que se come el nivel de escape es el puente por el que viaja el
comando hasta la consola.

**La solución.** Los archivos con expresiones regulares, rutas de Windows o
cualquier diagonal invertida se escriben con la herramienta de escritura, no por
heredoc. Y cuando no se puede, se arma la expresión sin escribir la diagonal:

```js
const BARRA = String.fromCharCode(92);
const reCadena = new RegExp('\\((?:' + BARRA + BARRA + '.|[^' + BARRA + BARRA + '()])*\\)', 'g');
```

**La lección.** Pariente del #78 —el parche con acentos por la entrada
estándar—: el heredoc es cómodo para texto y traicionero para código. Si lo que
se escribe tiene diagonales invertidas, hay que **releer el archivo escrito**
antes de correrlo; la mitad de las veces el error no avisa, sólo cambia lo que
hace el programa.

**Commit.** `9deba2b`.

**PRECISIÓN (06/12/2026).** Volvió a morder y ya se sabe la regla exacta: el heredoc
—incluso con el delimitador entre comillas, `<<'JS'`— **colapsa `\\` en `\`**.
Una diagonal escrita UNA vez sobrevive (`/^\d{11}$/` sale bien); escrita DOS veces llega
sola, que es justo lo que rompe una cadena de JavaScript: `'\\d'` queda como `'\d'` y JS lo
lee como la letra `d`. El síntoma fue un `includes` que no encontraba una línea idéntica,
y el `\d` del archivo generado convertido en `d`.

La salida sigue siendo la misma —escribir esos archivos con la herramienta Write— y, si
se usa heredoc, escribir la diagonal **una sola vez**. Para texto que HABLA de diagonales
invertidas, armarlas con `String.fromCharCode(92)` y no escribirlas.

**Commit de la precisión.** `1949317`.

---

## 89. El tipo de cambio que «no se actualiza»: un reloj que se salta solo y no vuelve a avisar

**Síntoma.** La sospecha de que las monedas no se están refrescando: «que todos
los usuarios tengan el tipo de cambio actualizado».

**Lo primero que hay que descartar.** El reloj existe desde julio
(`jobs/exchange-rate-cron.ts`, diario 05:30 America/Mexico_City) y el tipo de
cambio es **global** — `exchange_rates`, `exchange_rate_log` y
`exchange_rate_sources` no tienen `company_id` —, así que no hay nada que
repartir por usuario ni por empresa: una corrida sirve para todos. Si se ve
viejo, es que la corrida no ocurrió.

**Por qué no ocurría y nadie lo veía.** El registro del cron arranca con

    if (!process.env.BANXICO_TOKEN) { logger.warn(...); return; }

Faltando la variable, el aviso sale **una vez, al levantar el servicio**, y
después no vuelve a aparecer nunca. En Render, donde el log se va hacia arriba y
el servicio se reinicia solo, ese aviso es invisible: el sistema se comporta como
si el reloj estuviera corriendo.

**Lo que se intentó primero y por qué no va ahí.** Lo pedido era colgar la
actualización del **cron de descarga** del SAT. Tres razones para no hacerlo:
corre **cada 15 minutos** (una tarea diaria colgada de ese reloj se dispara 96
veces al día), depende de `ENABLE_SAT_DESCARGA_CRON` —bandera que se puede
apagar por motivos que nada tienen que ver con las monedas— y es el motor que
**firma con la e.firma**, el que menos conviene cargar de tareas ajenas. Se
colgó del cron de **limpieza**: diario, 06:30, encendido por omisión y sin
firmar nada.

**Solución.** `asegurarTiposDeCambioDelDia()` en
`modules/exchange-rates/exchange-rate.service.ts`, llamado al final del
mantenimiento de las 06:30:

- **Mira la base antes de salir a la red** (`MAX(fecha)` por moneda) y sólo
  consulta Banxico si no hay valor que rija hoy. Así el paso extra no multiplica
  las consultas: en un día normal el 05:30 ya dejó el dato y el 06:30 no hace
  nada. En fin de semana se cumple solo, porque el FIX del último día hábil ya
  quedó guardado rigiendo el día siguiente.
- **Cuando falta el token, escribe el motivo en `exchange_rate_log`** en cada
  corrida, no sólo al arrancar. Esa bitácora es la que se ve en la pantalla
  **Facturas → Tipos de cambio**, así que el apagado dejó de ser silencioso: si
  ahí sale un renglón `OMITIDO` diario, falta la variable en Render.

**La lección.** Un cron que se salta solo tiene que dejar rastro **cada vez que
le tocaba correr**, no nada más al arrancar; si no, «no se actualiza» se
diagnostica a ciegas. Y una tarea diaria se cuelga de un reloj diario que venga
encendido, no del que esté más a mano.

**Commit.** `b9b1bcb`.

---

## 90. El PDF de diez hojas que salió de treinta: el pie de página agrega hojas en blanco

**El síntoma.** La guía de flujos se generó bien —el texto completo, los
acentos, los colores— pero el documento traía **30 páginas** en lugar de las
diez que ocupa el contenido. Las de sobra estaban vacías.

**Lo que se pensó primero (y estaba mal).** Que el salto de página propio
(`salto()`, el que mide el bloque antes de dibujarlo) se estaba disparando de
más. No era: el acomodo del contenido era correcto, y se comprobó imprimiendo
en qué hoja caía cada bloque y qué franja ocupaba.

**La causa.** El pie va **debajo del margen inferior**, que es justo donde
pdfkit decide que ya no cabe nada: cada `doc.text()` en esa franja dispara un
`addPage()` automático. El pie se escribe en dos pedazos (la leyenda y el
número de hoja) por cada página, así que diez hojas de contenido se volvieron
diez hojas más veinte en blanco.

**La solución.** Apagar el margen de abajo mientras se pinta esa franja, y
devolverlo:

```js
doc.switchToPage(n);
const abajo = doc.page.margins.bottom;
doc.page.margins.bottom = 0;        // aqui ya no hay salto automatico
doc.text(pie, M, HOJA - M + 6, { width: W / 2, lineBreak: false });
doc.page.margins.bottom = abajo;
```

`margins` es **de la página**, no del documento: hay que apagarlo después del
`switchToPage` de cada hoja, no una vez al principio.

**De paso.** En esta máquina no hay nada que convierta un PDF a imagen (ni
poppler/`pdftoppm`, ni Ghostscript, ni ImageMagick: el `convert` del PATH es el
de Windows, que no es ése), y el panel del navegador no deja tomar captura de
un archivo local. Revisar un PDF «a ojo» no es una opción aquí: por eso el
generador trae `GUIA_REVISAR=1`, que imprime hoja y franja vertical de cada
bloque y marca el que se sale o el que encima al anterior. Con eso se vio que
el contenido estaba bien y el problema era el pie.

**La lección.** Cuando un PDF trae hojas de sobra, el sospechoso no es el
contenido: es lo que se pinta en los márgenes.

---

## 91. La flecha que salió impresa como `!”`: pdfkit no escribe más que WinAnsi

**El síntoma.** En la portada de la guía de la conciliación, el renglón del
índice decía:

```
El cotejo manual: banco !” auxiliar
```

En el código fuente ese renglón está bien escrito, con su flecha de doble
punta. El PDF no.

**La causa.** Con las fuentes estándar (Helvetica y compañía) pdfkit escribe
**WinAnsiEncoding**, o sea lo que cabe en CP1252. Los acentos, las comillas
«», la raya —, el punto volado ·, los puntos suspensivos … y el ± sí están
ahí; las flechas (↔ ↓ →), la sigma, el visto bueno y los recuadros de dibujo
**no**. Lo que no está no truena: se imprime el byte que cae en su lugar, y
salen dos letras cualesquiera. Nadie se entera hasta que el PDF ya se entregó.

**La solución, en dos partes.**

1. Las flechas se cambiaron por palabras: «banco **contra** auxiliar», y el
   botón de la plantilla se nombra por su texto («Plantilla Excel») en lugar
   de copiar la flechita que trae en la pantalla.
2. Para que no vuelva a pasar, `lib/guia-pdf.mjs` trae un **guardia**: cada
   texto que se va a dibujar pasa por `vigilar()`, y al terminar `cerrar()`
   reclama lo que no se pudo escribir, con el carácter y la frase donde
   apareció:

```
LETRAS QUE NO SE PUDIERON ESCRIBIR (2):
  ↔   en: Banco ↔ auxiliar
  Σ   en: Y aqui una suma: Σ total.
```

El guardia se probó al revés —metiéndole una flecha a propósito— para
comprobar que reclama de verdad, no que se quedó callado por suerte.

**La lección.** Un PDF no se revisa leyendo el código que lo genera: se
revisa **extrayendo su texto** (`pdf-parse`). Ahí fue donde apareció el `!”`.
Si la guía hubiera necesitado flechas de verdad, el camino es cargar una
fuente TrueType con `doc.registerFont()`, que sí usa Unicode.

---

## 92. La portada que se desbordó: el revisor de acomodo no ve lo que debería caber

**El síntoma.** La misma guía salió con 13 hojas y la segunda traía un solo
renglón: *«OJO. Lo que no se puede deshacer, o lo que hoy el programa no hace
solo.»* Era el último renglón de la leyenda de la portada, solo en una hoja.

**La causa.** La portada lleva el índice y la leyenda. Con cuatro renglones de
índice (la guía de flujos) cabe; con **seis** (ésta), y dos de ellos de dos
líneas, el último renglón de la leyenda se pasa por quince puntos y el salto
de página se lo lleva a la hoja siguiente.

**Por qué `GUIA_REVISAR=1` no lo marcó.** El revisor mide cada bloque y avisa
si se sale del área útil o si encima al anterior. Aquí **nada estaba mal
puesto**: el renglón se fue a la hoja 2 y ahí estaba perfectamente acomodado.
El revisor no sabe que la portada debería ser UNA hoja; eso es intención, no
geometría. La forma de verlo es preguntar en qué hoja empieza el primer flujo:
si dice `hoja 3`, la portada se desbordó.

**La solución.** Dos cosas, y ninguna fue quitar contenido:

- Las descripciones del índice se acortaron a una línea cada una (el ancho da
  para unos 95 caracteres a 8.8 puntos).
- Se apretó el relleno de cada tarjeta del índice (de 10/3 a 9/2 puntos) y un
  punto la separación entre renglones. Son 24 puntos que no se notan a la
  vista y alcanzan de sobra.

De paso, el índice y la leyenda ahora también pasan por `marcar()`, así que
`GUIA_REVISAR=1` enseña renglón por renglón en qué hoja cayó la portada.

**La lección.** Un revisor automático contesta la pregunta que le hicieron.
«¿Está bien acomodado?» y «¿cabe donde debe caber?» son dos preguntas, y la
segunda hay que hacerla a mano: contar las hojas y ver dónde empieza cada
cosa.

---

## 93. El rescate que armó un periodo de once meses

**Síntoma.** Una prueba del lector de periodos esperaba `null` y recibió un
periodo: el texto `DEL 26 DE NOVIEMBRE AL 5 DE NOVIEMBRE DE 2026` —que no es un
periodo: o se leyó mal, o era otra cosa— salía convertido en
`2025-11-26 → 2026-11-05`. Once meses y diez días.

**Causa.** El lector tenía una regla legítima para el **cruce de año**: cuando el
estado va «del 27 de diciembre al 26 de enero de 2027», el año impreso es el del
cierre, así que el inicio pertenece al año anterior. Esa regla estaba escrita como
«si el inicio queda después del fin, retrocede el año del inicio», y así aplicaba
a cualquier rango invertido, no sólo al cruce de diciembre. El rango absurdo no se
descartaba: se **rescataba**.

**Intentos fallidos.** El primero fue exigir que el fin fuera posterior al inicio
*después* del rescate. No sirve: el rescate ya había hecho el rango válido, así
que la condición se cumplía siempre.

**Solución.** Dos candados, no uno:

1. El año del inicio retrocede **sólo si el periodo cruza diciembre de verdad**,
   es decir si el mes del inicio es mayor que el del fin
   (`Number(inicio.slice(5,7)) > Number(fin.slice(5,7))`). Dentro del mismo mes
   nunca hay cruce de año que rescatar.
2. Después de todo, un periodo de **más de 185 días** se descarta. Ningún estado
   de cuenta mensual mide medio año; si salió eso, se leyó mal.

**La lección.** Una regla de rescate y una regla de validación no pueden compartir
la misma condición. Si el rescate corrige lo que la validación iba a rechazar, la
validación ya no valida nada. El rescate tiene que ser **más estrecho** que el
caso que lo motivó: no «si el rango está invertido», sino «si cruza diciembre».

---

## 94. El heredoc que se come la diagonal, otra vez — y por qué las regex salieron mudas

**Síntoma.** Un script de parche escrito con `cat > archivo <<'EOF'` generó un
diccionario de expresiones regulares en el que **todas las diagonales habían
desaparecido**: `/CUENTA\s*DE\s*TERCERO/` quedó como `/CUENTAs*DEs*TERCERO/`.
La regex sigue siendo válida —compila, no truena— pero no acierta nunca. El
efecto fue un lector que de pronto dejó de reconocer conceptos que antes sí
reconocía, sin un solo error en pantalla.

**Causa.** La misma de ERRORES #88: el heredoc de esta herramienta se come un
nivel de diagonales invertidas aunque el delimitador vaya entre comillas. Como
el contenido era *código que genera código*, el daño pasó por dos capas antes de
verse, y lo que se vio no fue un error de sintaxis sino un parser que acertaba
menos.

**Intentos fallidos.** Buscar el error en la lógica del parser —la vuelta de
aprendizaje, el orden de las pistas, el contador de soluciones—. Ninguno tenía
nada. Se perdieron dos iteraciones ahí.

**Solución.** Para cualquier archivo que contenga regex, rutas de Windows o
cualquier otra diagonal invertida: **escribirlo con la herramienta de escritura,
no con un heredoc**. El argumento viaja como JSON y no lo toca ningún shell.

**La lección.** Una regex mal escrita no se queja: devuelve `false`. Si un
cambio de texto en un diccionario de patrones empeora los resultados sin lanzar
errores, lo primero que hay que mirar no es la lógica, es **el archivo generado**.

---

## 95. «Devuelto» no tiene lado: voltea el de lo que devuelve

**Síntoma.** Al enseñarle al lector de BBVA la palabra `DEVUELT` como abono —para
resolver un `SPEI DEVUELTO` de 102,934.87 que traía un grupo entero en duda— se
arreglaron 31 movimientos y **se rompieron 48**. Un estado que cuadraba al
centavo pasó a descuadrar por 64,989.06.

**Causa.** El grupo roto traía, con el mismo importe de 1,219.00:

```
DEP.CHEQUES DE OTRO BANCO   1,219.00
CHEQUE DEVUELTO             1,219.00
```

Un cheque que se depositó y rebotó: el banco **quita** el dinero que había
abonado. Es un CARGO. Pero la regla nueva decía «todo lo que diga DEVUELTO es
abono», y lo metió del lado contrario.

Un movimiento de reverso **no tiene lado propio**: toma el contrario de lo que
reversa. Un SPEI devuelto reversa un envío (que era cargo), así que entra. Un
cheque devuelto reversa un depósito (que era abono), así que sale. Y un cheque
devuelto también puede ser uno que YO expedí y el banco no pagó —y entonces es
lo contrario otra vez—.

**Solución.** Dos cosas:

1. Nombrar lo que se reversa, no el reverso: `SPEI DEVUELT…` → abono,
   `CHEQUE DEVUELT…` → cargo. Se quitó la regla ciega de `DEVUELT`.
2. Marcar esas reglas como **no firmes**. El diccionario distingue ahora entre
   una pista que se da por buena (IVA es cargo, un depósito es abono) y una
   corazonada que el saldo puede voltear **sin pagar penalización**. Los
   reversos entran en la segunda.

**La lección.** Un diccionario de conceptos no es una lista de palabras con
signo: hay conceptos cuyo signo depende del que tienen al lado. Para ésos, la
respuesta correcta no es elegir un lado, es **declarar que no se sabe** y dejar
que la aritmética decida. Lo que delató el error no fue una prueba: fueron los
totales que el propio estado de cuenta declara.

---

## 96. El buscador de repartos que contaba la misma respuesta dos veces

**Síntoma.** Al deducir de qué lado va cada importe de un grupo, un grupo con dos
movimientos de 900.00 se reportaba como **ambiguo** —«hay más de un reparto que
cuadra, no se puede decidir»— cuando en realidad había uno solo.

**Causa.** El buscador contaba los subconjuntos por **índice de renglón**:
«el renglón 3» y «el renglón 7» son dos subconjuntos distintos aunque los dos
valgan 900.00 y den exactamente el mismo reparto. Con un estado donde la mitad
de los movimientos son pagos redondos, casi cualquier grupo salía ambiguo.

**Solución.** Contar por **importe**, no por renglón: el buscador agrupa los
valores iguales y resuelve *cuántos* de cada importe van del lado del cargo. Así
dos renglones de 900.00 son una sola respuesta.

Queda una duda legítima y se trata aparte: si de un mismo importe van **unos de
cargo y otros de abono**, el saldo dice cuántos pero no CUÁLES, y en la
referencia no va lo mismo. Esos renglones —y sólo ésos— se marcan con su
advertencia; el resto del grupo queda resuelto con certeza.

**La lección.** Cuando un algoritmo cuenta soluciones para decidir si hay
ambigüedad, tiene que contar en la unidad de la **respuesta**, no en la de los
datos. Contar de más no es conservador: es renunciar a resolver lo que sí se
podía.

---

## 97. Los dos centavos del IVA: redondear por renglón o redondear al final

**Síntoma.** Facturas que no timbran, con un aviso que acusa a la propia factura:

```
No se pudo timbrar.
El total de la factura (1400.02) no cuadra: subtotal 1206.90 +
impuestos 193.10 - retenciones 0.00 da 1400.00.
Vuelve a abrir la factura y guardala para recalcularla.
```

Y al corregir la captura para que el total saliera redondo, el mismo error por
el otro lado: *«El total de la factura (1400.00) no cuadra: subtotal 1206.88 +
impuestos 193.10 … da 1399.98»*.

**Causa.** El IVA se calculaba de DOS maneras distintas en el mismo sistema:

| Quién | Cómo | Da |
|---|---|---|
| `invoices.service` (lo que se guarda) | suma el IVA de cada renglón **ya redondeado** | 4 × 48.28 = **193.12** |
| `pdf-impuestos` (lo que se imprime) | igual, por renglón | **193.12** |
| `autofactura.service` (el otro armador de CFDI) | igual, por renglón | **193.12** |
| `build-cfdi-json` (lo que se declara al PAC) | suma **sin redondear** y redondea al final | 1,206.88 × 0.16 = 193.1008 → **193.10** |

Cuatro renglones de 301.72 al 16%: cada uno da 48.2752, que redondeado es
48.28. Sumados, 193.12 — y la factura cierra en 1,400.00 exactos. Pero el
armador del XML sumaba primero los 193.1008 sin redondear y recortaba al final:
193.10, total 1,399.98. Dos centavos. La guardia de totales tolera uno.

Y había un segundo daño, más callado, que no se veía porque el timbrado se
frenaba antes: el `Importe` de cada concepto **sí** se escribía redondeado en el
XML, así que el total de impuestos del comprobante **no era la suma de los
impuestos de sus propios conceptos**. Eso es justo lo que valida el SAT. Con
retenciones salía sin pasar por la guardia: honorarios de 3 × 333.33 declaraban
IVA 160.00 y retenido 206.66, cuando sus renglones dicen 159.99 y 206.67.

**Solución.** Redondear **donde se declara** —en el renglón— y acumular lo
redondeado. Es la regla que ya seguían las otras tres piezas; la única fuera de
paso era el armador del XML. En `build-cfdi-json.service.ts`:

```ts
const imp = redondea(base * rateIva, dec);   // antes: base * rateIva
totalTraslado += imp;
cur.Importe   += imp;
```

Lo mismo en IEPS, retención de IVA y retención de ISR. De paso, los importes de
impuestos pasaron de `money(x, 2)` a `money(x, dec)`: hoy `dec` es 2 en las
cuatro monedas del catálogo, pero la regla queda escrita una sola vez.

La pantalla de captura iba igual de desacompasada —sumaba sin redondear y
mostraba un total que no era el que se guardaba—. Se alineó con
`frontend/src/utils/dinero.ts`, el espejo de `decimales.ts`, en `NewInvoice.tsx`
y en `Autofacturacion.tsx`.

**Lo que NO era.** El aviso decía «vuelve a abrir la factura y guárdala para
recalcularla», y en este caso eso no servía de nada: volver a guardar recalcula
con la misma regla y produce exactamente los mismos números. La factura nunca
estuvo mal. El consejo sólo aplica cuando los totales guardados quedaron viejos,
que es la otra causa que esa misma guardia atrapa.

**La lección.** Un redondeo no es un detalle de presentación: es una **decisión
de dónde**. Si el número se escribe redondeado en el renglón, el total tiene que
ser la suma de esos redondeos, no el redondeo de la suma. Y cuando cuatro
módulos hacen la misma cuenta, el que está solo contra los otros tres es el que
está mal — aquí el error se veía desde la propia factura: el PDF imprimía 193.12
y el XML declaraba 193.10.

Pruebas: `backend/src/modules/cfdi/build-cfdi-redondeo.test.ts`, con los dos
casos reales del 07/12/2026 (1,400.02 y 1,400.00) y uno con retenciones.

---

## 98. El estado de cuenta que daba CERO movimientos: la fila venía partida en tres

**Síntoma.** Dos estados de BBVA de un cliente (persona física, enero y febrero
de 2026) se cargaban y no salía **ni un solo movimiento**. Ningún error, ninguna
advertencia útil: una lista vacía.

**Causa.** Es la misma plantilla OPER/LIQ que ya se leía —las mismas columnas,
el mismo encabezado—, pero el contrato de persona física («TARJETA BASICA
BBVA») la imprime de otra forma y `pdf-parse` la entrega **partida en tres
renglones**:

```
27/DIC29/DIC                 <- las dos fechas, SOLAS
RECARGAS Y PAQUETES BMOV     <- la descripción
300.008,204.146,890.86       <- importe + saldo operación + saldo liquidación
   27/DIC 13:51 AUT:087735…  <- la referencia, sangrada
```

El lector ancla el movimiento en un renglón que trae las dos fechas **y** el
resto. Aquí el renglón de fechas viene solo, así que no había de dónde sacar
importe ni descripción y el movimiento se descartaba entero.

**Solución.** No un lector nuevo: **primero la fila**. Un pliegue previo
(`plegarRenglonesBbva`) junta los tres renglones en uno con la forma que el
lector ya entiende, y de ahí en adelante todo el motor —los grupos que cierran
en un saldo, el diccionario de conceptos, los volteos, lo aprendido— funciona
sin tocarse. El pliegue es **inerte** en la plantilla de empresa: allí el
renglón de fechas nunca viene solo.

**Dos trampas, las dos reales:**

1. **El despachador ya había separado los importes.** `separarImportesPegados`
   corre antes que cualquier lector, así que `300.008,204.146,890.86` llegaba
   como `300.00 8,204.14 6,890.86`. La prueba de «renglón de puros importes»
   exigía que vinieran pegados, y dejaba fuera **justo los renglones que traen
   saldo** —los que sostienen todo el cuadre—. Resultado: se leían 22 de 39
   movimientos, ninguno con saldo, y nada cuadraba.

2. **`RX_RUIDO` se comía la descripción.** Esa lista lleva `DEPOSITOS?` y
   `CARGOS?` para tumbar el encabezado de columnas cuando se cuela entre hojas.
   Aplicada al pliegue, se tragó `DEPOSITO EFECTIVO PRACTIC`, que es un concepto
   de verdad, y ese movimiento salió sin nombre. Dentro del pliegue se nombra
   sólo lo que es mobiliario de la hoja, y el renglón de importes se reconoce
   **antes** que el mobiliario (si no, un importe de seis cifras se confundiría
   con un número de cuenta).

También se relajó el saldo final: esta plantilla escribe `Saldo Final10,198.56`
sin el `(+)` que pone la de empresa, y sin ese número no hay contra qué cuadrar.

**El regalo del método.** En enero hay un `7136886727DISPOS.EFECTIVO` de
30,000.00. Suena a retiro y cualquier diccionario lo pondría de cargo: es una
disposición de la tarjeta de crédito que **cae** en la cuenta, y el pago de la
tarjeta que viene enseguida sí es cargo. Lo zanjó el saldo, no la palabra:
`1,770.58 + 30,000.00 − 21,000.00 − 2,365.89 = 8,404.69`.

**Resultado.** Enero: 39 movimientos, **28 cargos + 11 abonos**, exactamente los
que declara el banco; cargos 38,806.18 y abonos 41,221.88, al centavo contra el
resumen del propio estado. Febrero: 34 movimientos, **23 + 11**, igual. Cero en
duda en los dos. Los seis estados de la tanda anterior siguen dando cifra por
cifra lo mismo.

**La lección.** Cuando un documento «no se lee», la pregunta no es siempre qué
columna se interpretó mal: a veces es **dónde empieza y dónde acaba una fila**.
Si el renglón está bien armado, el resto del motor ya sabía qué hacer.

Pruebas: `backend/src/modules/treasury/extractor-bbva-vertical.test.ts`.

---

## 99. Deshacer una poliza de grupo dejaba huerfanos a los demas movimientos

**Sintoma (latente, nadie lo habia reportado).** Una poliza de la conciliacion
puede amparar VARIOS movimientos del estado de cuenta: ya lo hacia la «Poliza del
remanente», y ahora tambien «Facturas (pago)». Al deshacerla desde cualquiera de
ellos, el movimiento que se toco quedaba libre y los demas se quedaban **con cara
de contabilizados y sin asiento**: no volvian a aparecer como pendientes nunca
mas, y su dinero desaparecia de la conciliacion sin estar en ninguna poliza.

**Por que.** `descontabilizar` borraba la poliza y despues soltaba **un solo**
movimiento:

```sql
UPDATE bancos_movimientos SET poliza_id=NULL, concil_estado='confirmado' WHERE id=$1
```

A los hermanos el `ON DELETE SET NULL` de la llave foranea les ponia
`poliza_id` en NULL —eso si funcionaba— pero `concil_estado` se quedaba en
`'contabilizado'`. Para la pantalla eso significa «ya esta hecho», asi que los
filtraba de los pendientes. El movimiento quedaba invisible por los dos lados.

Lo mismo pasaba con las facturas: el lote las marca pagadas contra el PRIMER
movimiento del grupo, y deshacer desde un hermano no las liberaba.

**La solucion.** El grupo son todos los movimientos que comparten la poliza, y
hay que leerlos **antes** de borrarla, que es justo lo que los une:

```ts
let grupo = [movId];
if (m.poliza_id) {
  const hermanos = (await query<any>(
    `SELECT id FROM bancos_movimientos WHERE company_id=$1 AND poliza_id=$2`,
    [companyId, m.poliza_id])).rows.map((r: any) => String(r.id));
  if (hermanos.length) grupo = hermanos;
  await query(`DELETE FROM journal_lines WHERE entry_id=$1`, [m.poliza_id]);
  await query(`DELETE FROM journal_entries WHERE id=$1 AND company_id=$2`, [m.poliza_id, companyId]);
}
```

Y los tres UPDATE que siguen (nomina, CFDI y movimientos) van por `ANY($1::uuid[])`
sobre el grupo, no por un id. El cotejo con el libro no se toco: ahi la poliza es
de la contabilidad y solo se desliga.

**La leccion.** Un `ON DELETE SET NULL` limpia la columna que apunta, no el
estado que alguien derivo de ella. Si dos columnas cuentan la misma historia
—`poliza_id` y `concil_estado`—, la cascada arregla una y deja la otra mintiendo.

Pruebas: `backend/src/modules/treasury/conciliacion-facturas-lote.test.ts`
(«deshacer una poliza de grupo»), incluida la que exige leer los hermanos antes
del DELETE.

---

## 100. La cedula que no se llenaba: un boton manual dentro de una pantalla que ya tenia selector

**El sintoma.** «No me llena los espacios de ingresos cobrados desde la
contabilidad.» La cedula de Plataformas (625) salia en blanco aunque el ano
estuviera contabilizado y aunque la pantalla tuviera, arriba, un selector
**Origen: CFDI | Contabilidad** que las otras cuatro cedulas si obedecen.

**Por que.** `cedulaPlataformas(companyId, anio)` ni siquiera recibia el
`origen`: leia `cedula_plataformas` y nada mas. Lo que se habia entregado el dia
antes era un boton **Traer de contabilidad** por actividad, con su propio
endpoint. Apretarlo funciona, pero:

* hay que descubrirlo, y vive con `ml-auto` en la orilla derecha de un panel con
  `overflow-x-auto` y una tabla de trece columnas: en una pantalla normal queda
  fuera de lo que se ve sin desplazarse;
* trae solo de contabilidad, asi que mover el selector a CFDI no hacia nada;
* duplica la decision: el usuario ya dijo arriba de donde quiere los numeros.

**La solucion.** El dato se propone en el backend; no se pide con un boton:

```ts
const [r, mesesFuente] = await Promise.all([
  query<any>(`SELECT mes, actividad, ingreso FROM cedula_plataformas WHERE company_id=$1 AND anio=$2`,
    [companyId, anio]),
  mesesDe(companyId, anio, 'ingresos', origen),
]);
```

`mesesDe` es el mismo repartidor que usan las demas cedulas, asi que las cifras
coinciden por construccion y los dos origenes no se suman.

**El cuidado que si costaba dinero.** El origen da UN ingreso por mes para toda
la empresa; la cedula lo necesita por actividad y cada una retiene a su tasa
(2.1 %, 4 %, 1 %). Ponerle el total del mes a las tres triplicaria la retencion.
Por eso se descuenta lo capturado en las demas y solo se propone el resto, a una:

```ts
const otras = ACTIVIDADES_PLATAFORMA.reduce(
  (a, o) => (o.clave === act.clave ? a : a + capturado(m, o.clave)), 0);
const disponible = Math.max(0, r2(fuente.filas[m - 1].importe - otras));
const sugerido = act.clave === principal ? disponible : 0;
```

`disponible` se devuelve en las tres actividades —es lo que el boton ofrece— y
`sugerido` solo en la principal, que es lo que se pone solo.

**La leccion.** Si una pantalla ya tiene un selector global, un panel que lo
ignora no se arregla dandole un boton propio: se arregla obedeciendo el selector.
Un boton de mas es una decision de mas, y encima hay que encontrarlo.

Pruebas: `backend/src/modules/accounting/cedula-plataformas-origen.test.ts`
(«lo capturado en otra actividad se respeta y solo se propone el resto» y «si lo
capturado ya se paso del ingreso del mes, lo disponible no se va a negativo»).

---

## 101. El boton que si estaba en el codigo y no estaba en la pantalla

**El sintoma.** «Revisa el commit, ya esta arriba, ya esta actualizado el
frontend web, pero no lo hace. Me dices que ya lo hace; no es que dude, pero
cuando selecciono todo en el check box y trato de que aparezca la suma en el
auxiliar, no aparece.»

El boton **Facturas (pago)** —el que arma UNA poliza con varios retiros y varias
facturas— no salia en la barra de seleccion de la conciliacion.

**Los dos intentos fallidos, que fueron mios.** Las dos primeras veces conteste
que ya funcionaba **sin comprobarlo**: lei mi propio codigo, vi la condicion
correcta y la di por buena. Eso no es verificar, es acordarse. Lo que si sirvio
fue dejar de afirmar y mirar:

1. `git fetch` + `git show gdmalmacen/main:<archivo>` → el codigo SI estaba en el
   remoto;
2. `curl` al bundle vivo de Render → la guarda compilada
   `!z && Ce && e.jsxs("button", …, "Facturas (pago)")` aparecia exactamente
   entre «Poliza del remanente» y «IVA de comision».

O sea: desplegado y correcto. El error estaba en otra parte, y eran **dos**.

**Causa 1 — cabia en el codigo pero no en la caja.** La barra de seleccion era
`className="ml-auto flex items-center gap-2"`, **sin `flex-wrap`**, dentro de una
tarjeta con `overflow-hidden`. La fila ya llenaba el panel al centimetro: un
boton mas no bajaba de renglon, se **recortaba**.

**Causa 2 — la guarda fallaba en silencio.** `unLadoSel` decidia si la seleccion
era toda de depositos o toda de retiros **comparando sumas contra cero**. Con un
importe negativo —o con uno que llega como cadena— la suma no cae del lado que
uno espera y la condicion sale falsa sin avisar. Se cambio a **contar renglones**:

```tsx
const selConDep = movsSelPend.filter((m) => Number(m.deposito) > 0).length;
const selConRet = movsSelPend.filter((m) => Number(m.retiro) > 0).length;
const unLadoSel = movsSelPend.length > 0 && (selConDep === 0) !== (selConRet === 0);
```

**La solucion.** `flex-wrap justify-end` en las dos barras de seleccion, la
guarda por conteo, y —lo que mas importa— el boton **ya no se esconde**: cuando
la seleccion mezcla depositos y retiros sale **deshabilitado**, con el `title`
diciendo por que.

**La leccion, dos.** Un boton que desaparece no se puede buscar; deshabilitado y
con su motivo, el usuario sabe que existe y que le falta. Y cuando alguien dice
«no lo hace», la respuesta no es repetir que si lo hace: es ir a ver el bundle
que su navegador esta corriendo.

---

## 102. EXPLAIN contra la base local: psql no esta en el PATH y la URL trae un retorno de carro

**El sintoma.** Verificar una consulta con `EXPLAIN` contra `gdmnexo_dev` —que es
la regla antes de entregar SQL— fallo dos veces seguidas y por motivos distintos:

1. `psql: command not found`;
2. ya con la ruta buena, el servidor contestaba que el host o la base no existen,
   con el nombre aparentemente bien escrito.

**Por que.** Dos cosas que parecen la misma:

* **psql no esta en el PATH** de este equipo. Vive en
  `/c/Program Files/PostgreSQL/16/bin/psql.exe`, con espacios en la ruta: hay que
  entrecomillarla.
* **El `.env` esta en CRLF.** Al sacar la linea con `grep | cut`, el valor se
  lleva pegado el **`\r`** final, justo detras del nombre de la base. Se manda
  tal cual y el servidor rechaza una cadena que en pantalla se ve impecable: el
  caracter no se imprime.

**La solucion.** Leer la URL del `.env`, quitarle el retorno de carro y pasarla
como **un solo argumento** a `-d`:

```bash
PGURL=$(grep -m1 '^DATABASE_URL=' .env | cut -d= -f2- | tr -d '\r')
"/c/Program Files/PostgreSQL/16/bin/psql.exe" -d "$PGURL" -At -c "EXPLAIN ..."
```

`-At` deja la salida sin adornos, lista para leer de un vistazo. La contrasena
**nunca** se teclea ni se imprime: viaja dentro de `$PGURL` y ahi se queda.

**La leccion.** En Windows, un valor sacado de un archivo de texto trae `\r`
hasta que se demuestre lo contrario, y el sintoma no dice «sobra un retorno de
carro»: dice que el host o la base no existen. Es el mismo mordisco del error
 #94, por el otro lado: alla el backslash se perdia, aqui aparece uno de mas.

---

## 103. El logo fiel que se volvia una mancha a 24 px

**El sintoma.** Se redibujo el logo en vectorial midiendo el arte original pixel
por pixel: el encimado del trazo nuevo sobre el PNG coincide casi al milimetro.
A 128 px se ve identico. A 24 px no se ve nada: una mancha azul con forma de
casa.

**Por que.** La marca es mas alta que ancha (1000 x 1384), asi que a 24 px de
**alto** mide 17 px de **ancho**. Los huecos blancos que separan las piernas del
arco de los tableros interiores miden 65 milesimas del ancho -6.5 %-, o sea
**1.1 px** a ese tamano. Un hueco de poco mas de un pixel no sobrevive al
antialias: se rellena de gris y las tres piezas se funden en una sola. El trazo
no estaba mal; estaba **dibujado para verse grande**.

**Lo que no funciono.**

* *Confiar en que el navegador lo resolveria.* En una pantalla a 150 % o 200 %
  se ve mejor, si -24 px logicos son 36 o 48 fisicos-, pero a 100 % sigue siendo
  una mancha, y a 100 % trabaja mucha gente.
* *Quitarle los tableros interiores a tamano chico.* Limpio, legible... y deja
  de ser el logo: queda un arco con un galon, que es la mitad de la marca.
* *Abrir los huecos "a ojo", en un solo paso.* El primer intento abrio los tres
  huecos de arriba y, sin querer, **cerro** el de abajo -entre la pierna del arco
  y el galon- de 81 a 57 milesimas. El dibujo quedo mas legible arriba y peor
  abajo. Los huecos hay que calcularlos todos contra la misma referencia, no
  mover vertices de uno en uno.

**La solucion.** Dos dibujos de la **misma silueta** en el mismo componente:

* el **fiel**, de 32 px para arriba, que es el que se midio del original;
* el **compacto**, por debajo de 32 px, con los cinco huecos abiertos a ~110
  milesimas y la banda del arco mas gruesa para compensar el espacio que se le
  quito a los tableros.

El corte esta en 32 px porque ahi se probo que el fiel deja de leerse. El
favicon -`frontend/public/gdm-logo.svg`- lleva el compacto, porque un favicon
nunca se ve grande.

Se comprobo rasterizando los dos a 40, 32, 28, 24 y 16 px y mirandolos
ampliados sin suavizado, no deduciendolo.

**La leccion.** Un logo vectorial no es "un archivo para todos los tamanos": es
un dibujo que hay que **probar al tamano al que se va a ver**. Fidelidad al arte
original y legibilidad a 24 px son dos objetivos distintos, y cuando chocan gana
la legibilidad, porque el logo esta ahi para que lo reconozcan.

---

## 104. El barrido de precios que se salto el JSON-LD

**El sintoma.** El 08/12 por la manana se hizo un barrido completo del precio
nuevo -$1,000 por usuario- "en todo el sistema": base de datos, motor de cobro,
pantalla de registro, los dos PDF comerciales y dos documentos de `docs/`. Por
la tarde, abriendo `frontend/index.html` por otra razon, aparecio esto:

```json
"offers": [
  { "name": "Esencial",    "price": "399"  },
  { "name": "Pyme",        "price": "699"  },
  { "name": "Empresarial", "price": "1399" },
  { "name": "Uso libre",   "price": "4.99", "description": "Pay-per-stamp" }
]
```

Cuatro planes que **ya no existen**, con precios de un modelo de cobro
abandonado hace meses.

**Por que.** El barrido se hizo buscando las cifras viejas -`750`, `500`- y los
nombres de las columnas. Ninguna de las dos cosas aparece en ese bloque: los
numeros son otros -399, 699, 1399, 4.99- y viven dentro de un `<script
type="application/ld+json">`, que no es ni codigo de la aplicacion ni texto
visible. No sale en una busqueda de "lo que cambio" porque **no cambio nunca**:
quedo congelado cuando se abandono el modelo de planes.

Y no es decoracion. Ese bloque es datos estructurados de Schema.org: es
**literalmente lo que Google lee** para mostrar el precio en el resultado de
busqueda.

**La solucion.** Un solo `Offer` con la tarifa real -$1,000 MXN por usuario al
mes, con los timbres incluidos en la descripcion-, y una comprobacion de que el
bloque sigue siendo JSON valido despues de tocarlo: si se rompe, Google descarta
el documento **entero**, no solo el renglon malo.

**La leccion.** Buscar el precio VIEJO encuentra lo que se actualizo alguna vez.
Para encontrar lo que nadie ha tocado hay que buscar por **concepto** -precio,
plan, tarifa, `price`, `MXN`, `Offer`- y revisar tambien lo que no se ve:
metadatos, datos estructurados, PDF generados y plantillas de correo. Un precio
equivocado en el JSON-LD es peor que en la pantalla: en la pantalla lo ve quien
ya entro; en el JSON-LD lo ve quien todavia esta decidiendo si entra.

---

## 105. «No me aparece el dato»: el minimo existia, el boton estaba escondido

**El sintoma.** El usuario entra a Almacen -> Existencias, ve la columna
**Min / Max** diciendo `0 / 0`, abre la ficha del producto y tampoco encuentra
donde capturarlos. Conclusion razonable desde su silla: *el campo no existe*.

**Por que.** El campo existia y el boton tambien. Lo que pasaba es que la
columna **Acciones** le salia **vacia**: su usuario es rol USER, y un USER trae
de base solo `inventory:view`, `reports:view` y `pos:sell`. El boton de limites
pedia `inventory:adjust`, y toda la celda estaba envuelta en
`{(puedeAjustar || puedeTraspasar) && ...}`: sin ninguna de las dos, no se
dibuja nada. Ni boton, ni guion, ni explicacion.

Es el fallo que el propio `capacidades.ts` ya tenia descrito —*«esconder de
mas... no parece un problema de permisos, parece que el sistema no sirve, y por
eso nadie lo reporta como lo que es»*— repetido en otra pantalla. Describir un
error no lo previene.

**Y debajo habia un error de diseno.** `inventory:adjust` se llama «Autorizar
ajustes de inventario»: es la llave de **mover existencias**. Fijar un minimo
**no mueve una sola pieza**: dice cuanto conviene tener. Atarlos obligaba a
elegir entre dejar al usuario sin capturar un numero, o darle de paso el poder
de hacer entradas y salidas de almacen. Las dos salidas son malas.

**Lo que no funciono.**

* *Otorgarle `inventory:adjust` al usuario y seguir.* Resuelve el sintoma de
  hoy y deja el problema: cada persona que solo deba planear compras acaba
  pudiendo ajustar inventario. Un permiso que se otorga «para que funcione» es
  como se construye un sistema donde todos son administradores.
* *Dejarlo colgado de `warehouse:transfer`.* Era lo que estaba —la celda se
  dibujaba con ajustes **o** traspasos—, y ademas estaba **mal de los dos
  lados**: quien solo tenia traspasos VEIA el boton, lo oprimia y el servidor
  lo rechazaba con 403, porque el endpoint pedia `inventory:adjust`. Ofrecer lo
  que va a ser negado es el otro error de la pareja.

**La solucion.** Tres piezas:

1. **`requireAnyCapability([...])`** en el middleware: pasa con CUALQUIERA de
   las capacidades de la lista, resolviendo con **una sola consulta** (pide el
   conjunto efectivo y lo cruza, no una consulta por llave).
2. El endpoint `PUT /inventory/stock-limits` acepta **`inventory:adjust` o
   `producto:manage`**. El encargado de almacen, porque conoce el consumo;
   quien mantiene el catalogo, porque el minimo es parte de la ficha del
   producto. Lo que **no** cambio: `POST /inventory/adjust` —mover existencias—
   sigue pidiendo solo `inventory:adjust`.
3. La pantalla pregunta **lo mismo** que el servidor, y **cuando no hay ningun
   boton dibuja un guion** con el motivo en el titulo, en vez de dejar la celda
   muda.

Se probo de las dos formas: estructural —donde esta puesta la puerta— y de
comportamiento —que ABRA con una sola llave y CIERRE con ninguna, con 403 y no
500—. Falsificada cambiando `.some()` por `.every()`: cayeron dos aserciones.

**La leccion.** Cuando alguien dice «no me aparece el dato», la pregunta no es
«donde esta el campo» sino **«que ve el usuario con SU rol»**. Y al poner un
candado, el nombre de la capacidad tiene que describir lo que la accion HACE:
si la accion es «escribir un numero de planeacion» y la llave se llama
«autorizar movimientos de inventario», el candado esta en la puerta equivocada
y tarde o temprano alguien lo abre de mas para poder trabajar.

---

## 106. La chequera que el sistema juraba que era tarjeta de credito

**El sintoma.** Un cliente sube su estado de cuenta de Banorte —una Enlace
Negocios PFAE, cuenta de cheques, 210 movimientos— y la pantalla responde:

> Es un estado de TARJETA DE CREDITO pero no se pudo leer el desglose de
> movimientos. Si el PDF esta escaneado (sin texto), este servidor no tiene
> OCR: sube el PDF con texto o el detalle que exporte la app del banco.

Cero movimientos, cero saldos, emisor «Tarjeta Banorte». El PDF traia
**41,765 caracteres de texto perfecto** en 11 paginas.

**La causa.** La pregunta «¿es una tarjeta?» se contestaba reconociendo al
**emisor**:

    const pareceTarjeta =
      (/PAGO\s*M[IÍ]NIMO/.test(cab) && /ADEUDO.../.test(cab))
      || !!detectarEmisorTarjeta(texto);

y las marcas de Banorte en `detectarEmisorTarjeta` eran `BNO951005`,
`MERCANTIL DEL NORTE` y `une@banorte.com`: **el RFC del banco, su razon social
y su correo de atencion**. Eso no identifica una tarjeta, identifica el
**membrete**, y sale en todas las hojas que el banco imprime —en este estado,
doce veces—. El `||` remataba: aunque la primera mitad de la condicion
—la correcta— diera falso, reconocer al banco bastaba para mandar el
documento al parser de tarjetas.

Del lado de la tarjeta de verdad, el documento no tenia **ni una** marca:
cero «pago minimo», cero «adeudo del periodo», cero «no generar intereses»,
cero «puntos Banorte». Y del lado de la chequera las tenia todas: SALDO
INICIAL, SALDO FINAL, SALDO PROMEDIO, DEPOSITOS, RETIROS, CLABE y **GAT**.

**Lo que lo hizo dificil de ver.** Una prueba ya existente cubria exactamente
este texto —membrete de Banorte, saldo anterior, un SPEI, saldo final— y
**pasaba en verde**:

    expect(extraerMovimientos(bancario).banco).not.toBe('Stripe');

En efecto no era Stripe: era «Tarjeta Banorte». Una asercion **negativa sola
acepta cualquier respuesta equivocada que no sea la que se nombro**. El bug
vivia bajo una prueba que lo tocaba todos los dias.

**Lo que NO era la solucion.**

* *Quitar Banorte de la lista de emisores.* Arregla la chequera y rompe las
  tarjetas Banorte, que si existen y si hay que leer. El emisor estaba bien
  detectado; lo que estaba mal era **para que** se usaba.
* *Pedir que el usuario marque el tipo de cuenta al subir.* Trasladar al
  usuario una pregunta que el documento contesta solo, cuatro veces, en su
  propio encabezado.

**La solucion.** Separar **dos preguntas distintas** que estaban en una sola
funcion:

1. `esEstadoDeTarjeta(texto)` — «¿ES una tarjeta?». Mira marcas de
   **PRODUCTO**: pago minimo, adeudo, limite de credito, credito disponible,
   fecha limite de pago. Solo en los **primeros 4,000 caracteres**, porque en
   el CUERPO de una chequera esas palabras aparecen como descripcion de un
   movimiento —este estado trae un SPEI que dice literalmente «Pago tarjeta de
   credito plata»—.
2. `detectarEmisorTarjeta(texto)` — «¿DE QUIEN es?». Se queda igual, y se
   pregunta **despues**, cuando ya se sabe que es tarjeta.

Y un desempate con fundamento: donde aparece **GAT** (Ganancia Anual Total) no
hay tarjeta. No es un truco —la regulacion obliga a publicar GAT en los
productos donde el dinero es del cliente y GANA rendimiento; una tarjeta
publica **CAT**, que es lo contrario—.

**El resultado**, sobre el mismo PDF: banco Banorte, **210 movimientos**, saldo
inicial 1,262.58, saldo final 176,652.86, **cuadra**, cero advertencias y cero
inferidos. Los totales tambien reconcilian con los impresos: el banco parte las
salidas en cuatro renglones —retiros 527,833.78 + comisiones 874.89 + IVA 995.96
+ intereses 8,958.09 = 538,662.72— y el extractor las suma todas en «retiros».

De paso se **apreto la prueba floja**: ahora dice que tiene que ser (`Banorte`,
no tarjeta, un movimiento), no solo que no es Stripe.

**La leccion.** Dos: una asercion negativa sola no prueba casi nada —di que
**tiene** que salir, no solo que no—. Y cuando una funcion contesta «¿de quien
es?», no la uses para contestar «¿que es?»: el membrete identifica al banco,
nunca al producto, y todo banco que vende tarjetas vende tambien chequeras.

## 107. El interruptor que solo podia tocar quien no estaba mirando

**Sintoma.** En Facturas -> Tipos de cambio, la Bitacora llenaba un renglon
diario que decia «OMITIDO: BANXICO_TOKEN no configurado». El tipo de cambio
nunca se actualizaba solo y habia que capturarlo a mano todos los dias.

**Por que no se arreglaba.** No era un error de codigo: faltaba poner una
variable de entorno en Render. Pero ponerla exigia entrar al panel de
infraestructura, escribirla y esperar el reinicio del servicio. La persona que
VE el problema —el que trabaja en esa pantalla— no es la que tiene esa llave.
El token del SIE de Banxico, ademas, es gratuito: lo saca cualquiera del portal
en dos minutos. Lo que faltaba no era la credencial, era un lugar donde pegarla.

**Lo que se hizo.** El token se guarda cifrado en la base (`banxico_config`,
una sola fila) y se captura en la misma pantalla donde se descubre que falta.
Se prueba contra Banxico antes de escribirlo; si lo rechaza, no se guarda nada.
La variable de entorno sigue funcionando como respaldo (base primero, entorno
despues), asi que un despliegue que ya la tenia no se entera del cambio.

**Lo que casi lo deja inservible (y es lo que vale la pena recordar).**

1. **El cron se salia si no habia token.** `registerExchangeRateCron()` hacia
   `if (!process.env.BANXICO_TOKEN) return;`. Con eso, capturar el token en la
   pantalla no habria servido de NADA: no quedaba ningun reloj programado que
   fuera a usarlo, y la unica manera de encenderlo seguia siendo reiniciar el
   servicio —que es justo lo que se queria quitar—. Un cron cuya credencial
   puede llegar en caliente tiene que registrarse SIEMPRE.

2. **Tres lugares mas seguian leyendo la variable a secas**, y se encontraron
   grepeando, no probando: el repaso de las 06:30 (`asegurarTiposDeCambioDelDia`),
   el tablero de conectores del super admin y el mensaje de error del INPC. Los
   tres habrian dicho «falta el token» con el token ya capturado. Hay ahora una
   prueba que recorre los `.ts` de produccion y falla si alguien vuelve a
   escribir `process.env.BANXICO_TOKEN` fuera del unico archivo que debe leerla.

3. **Banxico contesta 400, no 401, a un token inventado.** Comprobado contra el
   servicio real. El mensaje decia «Banxico respondio HTTP 400», que manda al
   usuario a buscar un problema de red inexistente. Como la URL y la serie van
   fijas en el codigo, lo unico que puede estar mal es el token: 400 se traduce
   igual que 401 y 403.

**Intentos descartados.** (a) Pedir acceso a Render: resuelve una vez, no el
problema. (b) Una fuente sin token: el DOF no publica una API estable y el valor
que pide el SAT es el FIX de Banxico. (c) Un endpoint de «solo probar» separado
del de guardar: no sirve de nada —el token guardado no se devuelve, asi que lo
unico que se puede probar es uno recien pegado, y ese se quiere guardar—.

**La leccion.** Un interruptor hay que ponerlo donde se ve que esta apagado. Si
el aviso del problema y el remedio viven en pantallas distintas —peor aun, en
sistemas distintos y con permisos distintos—, el remedio no existe. Y al mover
una credencial de lugar, lo primero que hay que buscar no es donde se USA, sino
donde se PREGUNTA SI EXISTE: esas son las que se quedan atras y mienten.


---

## 108. «Solo puedo cancelar un movimiento aunque esten todos seleccionados»

**El sintoma, dicho por el usuario.** En Conciliacion bancaria marca con los
checkboxes nueve comisiones del estado de cuenta, se va al panel derecho, y ahi
solo puede contabilizar **una**. Su conclusion desde su silla: la pantalla no
sabe hacerlo en bloque.

**Por que tenia razon a medias, que es lo peor.** El panel derecho contabiliza
UN movimiento a proposito: su trabajo es ensenar el match del XML de ESE
renglon. Y lo de varios **ya existia** —«Facturas (pago)», que abre el mismo
panel de facturas con la suma de lo marcado, con su IVA acreditable— pero vivia
**dentro de la cabecera del panel izquierdo** y **solo se dibujaba despues de
marcar casillas**.

Ahi esta el circulo cerrado: *el boton que ensena que puedes marcar varias solo
aparece cuando ya marcaste varias*. Quien no sabia que la seleccion multiple
servia para algo no tenia como enterarse; se iba al panel derecho, que si esta
siempre a la vista, y cancelaba de una en una.

Es pariente del **#105** —el usuario reporta «no existe» cuando lo que pasa es
«no se ve»— pero por otra puerta: ahi lo escondia un permiso, aqui lo esconde
el propio estado de la pantalla.

**Y habia un segundo escondite: el nombre.** El boton se llamaba «Facturas
(pago)». El usuario a eso le dice **cancelar proveedores**. Un boton que hace
exactamente lo que necesitas y se llama de otra manera es, para efectos
practicos, un boton que no esta.

**Lo que no funciono.**

* *Repetir los botones en el panel derecho, como pedia la peticion al pie de la
  letra.* El panel derecho es «asi se contabiliza EL movimiento que estas
  viendo»; meterle ahi acciones que operan sobre la seleccion de la izquierda
  pone dos sujetos distintos en la misma caja. Al segundo uso nadie sabe si el
  boton actua sobre el renglon abierto o sobre lo marcado.
* *Dejar los botones donde estaban y solo renombrarlos.* Resuelve el escondite
  del vocabulario y no el de la aparicion condicionada: siguen sin existir
  hasta que marcas algo.
* *Hacer una sola poliza con todos los movimientos.* Es lo que parece mas
  limpio y es justo lo que rompe el mes siguiente: el auxiliar de la 102
  necesita **un renglon por movimiento** para empatar contra el banco. (La
  unica excepcion deliberada es «Poliza del remanente», que para eso se llama
  asi.)

**La solucion.** Tres piezas, todas en `ConciliacionContable.tsx`; **el backend
no se toco**:

1. **La barra de bloque sube al renglon de «Cuenta contable del banco
   (102-xx)»**, arriba de los dos paneles —el lugar que el usuario senalo— y
   con ancho de sobra para los seis botones.
2. **Se ve siempre**, apagada, con el texto «Marca movimientos a la izquierda y
   contabilizalos en bloque:». Un boton apagado con su explicacion ensena que
   la funcion existe; un boton ausente no ensena nada.
3. **Se llaman como el usuario los llama**: «Cancelar proveedores» y «Cobrar a
   clientes». Y lo unico de verdad nuevo, **«Cuenta directa» en bloque**: N
   movimientos, UNA cuenta, **N polizas** —una por movimiento—, forzando
   `clasificacion:'otro'` al marcar, porque si no, el que el sugeridor etiqueto
   «comision» se iria por la regla de comisiones en vez de a la cuenta elegida.

**La trampa que si se cuido.** «Seleccionar todos» arrastra tambien los
movimientos que el sugeridor ya caso con un CFDI. Mandarlos a una cuenta
generica tira el enlace del UUID y la subcuenta del tercero, callando. Salen
**apartados** —en ambar, con etiqueta «XML casado»—, fuera de la cuenta por
omision, con una casilla para incluirlos a proposito; el titulo y el boton
dicen cuantos van de verdad.

Probado en el navegador contra la base local con datos desechables: seis
movimientos quedaron en **seis polizas cuadradas** (cargo 602.74 / abono
102.01), el auxiliar mostro 6 de 6 empatados, y con dos marcados con UUID el
modal dijo «4 movimiento(s)» y $4.44, que al palomear la casilla volvio a 6 y
$10.44.

**La leccion.** Cuando alguien reporta que una funcion «no existe», hay que
preguntar **que ve antes de hacer nada**: una accion que solo aparece despues
del gesto que nadie sabe que puede hacer es inalcanzable por definicion. Y el
nombre es parte de la funcion: un boton rotulado con el vocabulario del
programador y no con el del contador esta escondido aunque este a la vista.

---

## 109. «Activa el OCR en el servidor»: el mismo interruptor inalcanzable, con tres trampas adentro

**Sintoma.** Al subir un estado de cuenta de Banorte en Tesoreria, la pantalla
contestaba: «El PDF no trae texto: esta escaneado. Activa el OCR en el servidor
(ENABLE_OCR) o sube el PDF digital del portal / CSV». El PDF era una foto del
estado, no habia version digital a la mano, y el mensaje mandaba a un lugar
donde la persona que tiene el problema no entra.

**Por que no se arreglaba.** Es el **#107 otra vez**. El OCR estaba escrito y
funcionaba; lo que faltaba era un interruptor al alcance de quien mira la
pantalla. La contadora con el PDF en la mano no entra al tablero de Render, y
quien entra no esta viendo ese aviso.

**Lo que NO se hizo, y por que.**

- *Prenderlo por omision.* El OCR corre DENTRO de la peticion: tarda segundos
  por pagina y come memoria. En una instancia `starter` prenderlo para todos se
  paga en cuelgues de los demas usuarios, por un caso que es la excepcion.
- *Guardarlo en la base como el token de Banxico (#107).* Ahi tenia sentido
  porque el token es un dato que se captura una vez. Aqui no hay dato que
  guardar: hay una decision por archivo. Una fila en la base para un si/no que
  cambia con cada PDF es mas maquinaria de la que el problema pide.

**Lo que se hizo.** El permiso se da **por carga**. El aviso trae un boton
«Leerlo con OCR» que corre el reconocimiento en ESA subida (`ocr=true` en el
multipart, con el timeout del cliente subido a 10 minutos). `ENABLE_OCR` sigue
sirviendo como respaldo para quien lo quiera siempre encendido.

**Las tres trampas que aparecieron al probarlo de verdad** —con un PDF
escaneado armado a proposito, con datos inventados— y que valen mas que el
arreglo:

1. **tesseract escribia sus diccionarios en el directorio de trabajo.**
   Aparecieron `eng.traineddata` y `spa.traineddata`, 8 MB sueltos dentro de
   `backend/`, a un `git add .` de entrar al repositorio. Las librerias
   escriben donde se les antoja si no se les dice: ahora van a `os.tmpdir()`
   (`OCR_CACHE_DIR` para cambiarlo) y `*.traineddata` esta en los dos
   `.gitignore`.
2. **El tope de paginas recortaba EN SILENCIO.** `Math.min(paginas, TOPE)`
   dejaba fuera el resto sin decir nada: el aviso hablaba de «8 paginas
   reconocidas» y nadie se enteraba de que el estado tenia 15. Un recorte
   callado es un error de correccion, no de comodidad: lo unico que lo habria
   descubierto es que el saldo no cuadrara, mucho despues. Ahora se cuentan las
   paginas reconocidas Y las totales, y el aviso dice cuantas faltan.
3. **Un `catch` vacio disfrazaba una falla de otra.** Si el OCR se quedaba sin
   memoria, el mensaje era identico al de «OCR apagado». Dos causas distintas
   con la misma cara mandan a la persona a buscar donde no es. Ahora el error
   real se enseña: «El OCR fallo: WASM memory allocation failed».

**Y una trampa de React que no llego a produccion de milagro.** El boton estaba
escrito `onClick={procesar}`, con `procesar(conOcr = false)`. React pasa el
evento del clic como primer argumento, y un evento es **truthy**: el boton de
subir normal habria corrido OCR en TODAS las cargas. Quedo
`onClick={() => procesar()}` con el comentario de por que.

**La leccion.** Cuando el mensaje de error nombra una variable de entorno, el
mensaje esta mal dirigido: le habla al que opera el servidor, no al que tiene
el problema enfrente. Y una operacion cara no se resuelve con un interruptor
global —ni encendido ni apagado—: se pide permiso cada vez que se va a pagar el
precio.

Commit `1e04f75`.

---

## 110. El traspaso entre bancos que se podia contabilizar dos veces

**Sintoma.** Nadie lo reporto como error; se pidio como funcion («si deja que
podamos hacer traspaso entre bancos»). El error estaba escondido en la manera
de hacerlo a mano.

**Que pasaba.** Un traspaso entre cuentas propias aparece **dos veces**: como
retiro en el banco que entrega y como deposito en el que recibe, cada uno en su
estado de cuenta. No hay CFDI, porque nadie se factura a si mismo. Se resolvia
con «Cuenta directa» contra la 102 del otro banco en UNA punta, confiando en
que la otra se cotejara sola.

**Por que era peligroso.** El candado anti-duplicado del motor contable es por
`cfdi_uuid`: dos polizas del mismo comprobante no pueden existir. Un traspaso
**no tiene UUID**, asi que ese candado no lo cubria. Si la persona contabilizaba
las dos puntas —que es lo natural cuando se suben los dos estados de cuenta—
quedaban dos polizas iguales y los dos bancos movidos el doble, sin un solo
aviso.

**Lo que se hizo.** Un modo «Traspaso entre mis bancos» que hace **una poliza
para las dos puntas** y despues va a buscar la punta espejo (misma cantidad,
lado contrario, ±5 dias). Si la encuentra libre, la deja **conciliada contra la
linea que esa misma poliza dejo en la 102 destino** y aparta esa linea: ya no se
puede volver a asentar. Si la espejo ya esta contabilizada, **se niega**
nombrando la poliza con la que chocaria. Y si todavia no se sube ese estado de
cuenta, la poliza se hace igual pero se avisa con un «NO la contabilices otra
vez» por delante.

**La leccion.** Un candado anti-duplicado que se apoya en un identificador
externo (aqui el UUID del CFDI) deja fuera justo a los movimientos que no lo
tienen —traspasos, comisiones, intereses—, que son los que mas se repiten a
mano. Donde no hay identificador, el duplicado se evita **marcando las dos
puntas desde la operacion que las conoce**, no esperando que el motor lo note.

Commit `4375a9c`.

---

## 111. Cambiar la clave del SAT podia crear un gemelo y partir las existencias

**Sintoma.** Tampoco se reporto: salio al construir la pantalla que le pone la
clave del SAT a los productos de venta rapida.

**Que pasaba.** `createProduct` tiene un candado anti-duplicados: no deja dos
productos con la **misma clave SAT y el mismo nombre normalizado**, porque un
gemelo parte las existencias en dos y el kardex deja de cuadrar sin que nadie
entienda por que falta mercancia que si esta en el anaquel. `updateProduct`
**no tiene ese candado**: valida la clave contra el catalogo del SAT, pero no
revisa si el producto queda igual a otro.

Con la venta rapida eso deja de ser teorico. Un producto nace en el mostrador
con la clave generica `01010101` y un nombre escrito de prisa; el dia que se le
pone la clave de verdad, puede volverse exactamente el gemelo del que ya estaba
en el catalogo. El alta se habria negado; la edicion lo dejaba pasar.

**Lo que se hizo.** El mismo candado, antes de actualizar, buscando con el
**nombre nuevo** (no el viejo: si se renombra y se pone clave de un golpe, el
choque es contra el nombre que va a quedar) y excluyendo el propio id. Si hay
gemelo se para y se dice **con que SKU** esta y que hacer. No fusiona: fusionar
mueve existencias, costos e historial de ventas, y eso no se hace de pasada en
una pantalla de claves.

**La leccion.** Una regla que solo vive en el alta no es una regla del sistema,
es una regla de una pantalla. Cualquier camino que modifique los mismos campos
—una edicion, una importacion, un script— puede llegar al estado que el alta
prohibe. Cuando una invariante importa (aqui: un articulo, un renglon), tiene
que estar en todos los caminos que la pueden romper, o en la base.

Commit `049c39a`.

---

## 112. El PDF del banco traia contrasena, y el atajo para quitarsela borraba el texto

**Sintoma.** Un estado de cuenta de Banorte Enlace Negocios no se podia cargar.
La pantalla contestaba que el PDF estaba escaneado y ofrecia el OCR; el OCR
tardaba veinte segundos y el resultado **no cuadraba** por 931.25.

**Que pasaba.** Dos cosas encadenadas, y la primera es la que importa.

Banorte manda el estado **protegido con contrasena**. NEXO lee los PDF con
`pdf-parse`, que arrastra un pdf.js de 2018 (v1.10.100) incapaz de descifrar:
truena con «Illegal character» y ni siquiera usa la clave si se le pasa. Como el
archivo no abria, se volvio costumbre quitarle la proteccion **reimprimiendolo**
con «Microsoft Print to PDF». Eso no desprotege nada: **convierte el documento
en fotos**. El archivo que llego lo confesaba en su propia ficha:

```
Producer : Microsoft: Print To PDF
pdf-parse: 5 paginas, 0 caracteres de texto
```

Las cifras exactas que el banco habia escrito se tiraban a la basura, y despues
se pagaba un OCR lento para adivinarlas. El rodeo costaba precision y tiempo
para resolver un problema que era, literalmente, un campo de contrasena.

**Lo que se hizo.** Tres capas, de mas fiel a mas cara:

1. `pdf-parse`, contra quien estan afinados los extractores de cada banco. No se
   toco: cambiarlo de golpe movia el piso de todos.
2. **PDFium** (`pdf-texto.service.ts`), que ya estaba en el proyecto porque el
   OCR lo usa para dibujar las paginas. Abre el PDF **con su clave** y entrega la
   capa de texto intacta. Entra solo donde `pdf-parse` no dejo nada, asi que no
   cambia ningun camino que hoy funcione — y de paso rescata los PDF modernos
   que ese pdf.js viejo rechaza con «bad XRef entry», que hasta ahora se
   reportaban como escaneados y se mandaban al OCR a adivinar un texto que
   estaba ahi.
3. El OCR, igual que antes, como ultimo recurso.

Cuando el PDF esta cifrado, la respuesta trae `requiereClave: true` y la pantalla
pide la contrasena en el momento, con el aviso de que **no la guarda** y de que
no conviene reimprimir el archivo. La clave viaja en un campo llamado `clavePdf`
y no `clave`: la lista de tachado de `activity-log` compara por **subcadena**, y
un `clave` a secas habria tachado `clave_sat`, `claveUnidad` y `claveProdServ` en
toda la bitacora de facturacion.

**La leccion.** Cuando una herramienta no acepta un archivo, la gente no deja de
trabajar: inventa un rodeo. Vale la pena mirar que destruye ese rodeo. Aqui la
«impresora digital» se veia inofensiva —el PDF se abria, se veia igual— y estaba
tirando la unica fuente exacta que existia. El sintoma («esta escaneado») quedaba
a dos pasos de la causa («no sabemos pedir una contrasena»), y por eso nadie los
relaciono en meses.

Commit `afda0b1`.

---

## 113. El mes que el OCR leyo con un cero, y los dos movimientos que se perdieron

**Sintoma.** Con el OCR corriendo, el estado de Banorte daba **NO CUADRA: el
saldo final declarado es 2161.09 y los movimientos extraidos dan 3092.34**. La
diferencia, 931.25, era exactamente un cargo. Ninguna pista de por que.

**Que pasaba.** Tesseract leyo la **O de NOV como un cero** en algunos renglones
y no en otros, segun el grano de la imagen:

```
03-N0V-26  B85131315020773 SPEI RECIBIDO ...  30,000.00  33,579.42   <- se perdio
03-NOV-26  COMPRA ORDEN DE PAGO SPEI ...       3,579.42  30,000.00   <- si entro
17-N0V-26  CARGO COBRANZA DOMICILIADA ...        931.25   2,161.09   <- se perdio
```

El dano no es cosmetico. `fechaDeLinea` busca el mes con `[A-Za-z]{3,10}`, asi
que «N0V» **no es una fecha**; el renglon deja de ser el principio de un
movimiento y se pega como descripcion del anterior. Se perdieron un deposito de
30,000.00 y un cargo de 931.25, y el saldo quedo arriba por la diferencia.

**Lo que se hizo.** `repararFechasOcr`, deliberadamente estrecha: solo el bloque
del mes de algo que **ya tiene forma de fecha** (dia-mes-anio), y solo si al
deshacer la confusion (0→O, 1→I, 5→S, 8→B, 6→G, 2→Z, 4→A) resulta un mes **real**.
«03-N0V-26» se arregla; «03-X9Z-26» se queda igual. Un 0 dentro de un importe, de
una referencia o de una CLABE **no se toca**. El aviso dice cuantas fechas se
corrigieron, para que quede en el expediente.

Con eso, el mismo PDF pasa de 5 movimientos y «NO CUADRA» a **7 movimientos y
saldo final 2,161.09**, que es el que declara el documento.

**Intento descartado.** Hacer tolerante a `aFechaIso` en general. Se descarto: el
dia que un banco use un codigo de tres caracteres con digitos en una columna de
fechas, esa tolerancia inventaria un movimiento donde no lo hay. La reparacion
vive en el camino del OCR, que es de donde viene la confusion.

**La leccion.** El cuadre de saldos hizo su trabajo —delato que faltaba algo—,
pero delatar no es diagnosticar. Un aviso que dice «faltan 931.25» y no dice
donde deja a la persona revisando cinco hojas a mano. Cuando una red de seguridad
detecta algo, conviene preguntarse si puede tambien senalar el renglon.

Commit `afda0b1`.

---

## 114. Las paginas que PDFium nunca soltaba, y el 502 sin explicacion

**Sintoma.** No se reporto como tal: aparecio revisando por que en produccion el
OCR podia contestar «No se pudo procesar» a secas, sin mensaje y sin el boton
para reintentar.

**Que pasaba.** Dos defectos que se sumaban.

El primero, en el servidor: el bucle del OCR hacia `doc.getPage(i)` y **nunca
cerraba la pagina**. PDFium las deja cargadas hasta que alguien las cierra, asi
que un estado de doce hojas conservaba las doce en memoria —cada una con su mapa
de bits a escala 2— mientras el reconocimiento avanzaba. En una instancia chica
eso termina con el proceso muerto a media carga.

El segundo, en la pantalla: cuando el proceso muere, la respuesta **no es
nuestro JSON** sino un 502 del proxy. El codigo hacia `setError(d?.message || 'No
se pudo procesar')` y `setEscaneado(d?.escaneado === true)`; con `d` indefinido,
el mensaje quedaba en el generico **y el panel ambar del OCR desaparecia**. La
persona se quedaba con cuatro palabras y sin boton para volver a intentar.

**Lo que se hizo.** `page.close()` en un `finally` por pagina. Y en la pantalla,
una rama aparte para cuando no hay JSON: el ofrecimiento del OCR **se queda en
pie** y el mensaje dice lo que de verdad paso —se corto la conexion o el servidor
se quedo sin memoria— con que hacer en seguida.

**La leccion.** Un `a?.b || 'generico'` es comodo hasta que `a` es indefinido por
una razon que importa. El caso «no hubo respuesta» no es el caso «el servidor
dijo que no», y mezclarlos borro justamente el control que servia para salir del
problema. Es pariente de #109: el fallo real se disfrazaba de otra cosa.

Commit `afda0b1`.

---

## 115. El logo del cliente que en Render nunca aparecia

**Sintoma.** Los reportes de **ventas, cobranza e inventario** salian SIN el
logotipo de la empresa, aunque la empresa lo tuviera cargado y se viera bien en
la pantalla de «Datos de mi empresa». En la maquina de desarrollo si aparecia.
Ni un error en la bitacora: el reporte se generaba completo, nada mas sin logo.

**Causa.** Esos tres pedian el logo asi:

    getOptimizedLogo((company as any).logo_path)

`logo_path` es la ruta en DISCO donde se guardo el archivo al subirlo. **En
Render el filesystem no es persistente**: en cada despliegue el disco se
rehace, el archivo desaparece y la ruta queda apuntando a la nada. La funcion
hace `fs.existsSync(...)` y, si no esta, devuelve `null` **sin quejarse** --
porque un logo es opcional y no debe tumbar un reporte--. Asi que en produccion
devolvia `null` SIEMPRE, de forma perfectamente silenciosa.

La fuente buena ya existia y estaba documentada en el propio `logo-cache.ts`:
la columna **`companies.logo_data`**, que es la que lee `getCompanyLogo(companyId)`
y la que usan las facturas --por eso las facturas si traian el logo y los
reportes no, lo que hacia el sintoma todavia mas confuso--.

**Remedio.** Los tres piden el logo por **ID de empresa**. Y se **borro**
`getOptimizedLogo`, que ya no tenia un solo llamador: dejarla ahi era dejar
puesta la trampa para el siguiente. En su lugar quedo un comentario que dice
por que no esta.

**La leccion.** Un `catch` que devuelve `null` «porque esto es opcional» apaga
la alarma de un fallo real. Lo opcional era el LOGO, no la RUTA: que la ruta no
resuelva nunca es un defecto, y nadie se entero en meses.

## 116. El membrete que aterrizo encima del titulo

**Sintoma.** Al poner el logotipo de la empresa arriba a la derecha de todos
los reportes, en la primera hoja impresa el logo salia **a media hoja por la
izquierda, montado sobre el titulo**: «GRUPO HCGM» se leia «GRUPO HCG» y
«Cobertura de lectura de estados de cuenta» aparecia partido por la imagen.

**Lo que NO lo detecto.** Todo lo demas estaba bien y todo lo demas pasaba:

* el PDF llevaba su JPEG incrustado (se verifico buscando los bytes);
* el pie salia en las dos paginas (se verifico leyendo el texto con PDFium);
* el texto del encabezado estaba completo en el PDF --la imagen lo TAPA, no lo
  borra, asi que un lector de texto no ve nada raro--;
* `tsc` limpio y 999 pruebas en verde.

Se vio **mirando la hoja**: renderizando la primera pagina a PNG y abriendola.

**Causa.** `logoEmpresaPdf` recibia un solo `ancho` que hacia dos trabajos:

    logoEmpresaPdf(doc, { x: M, ancho: ANCHO_MEMBRETE, ... })
    // dentro:  const x = o.x + o.ancho - ancho;

`ancho` es el **area contra cuya orilla derecha se pega** el logo. Pasandole el
HUECO (120 pt) en vez del ancho util de la hoja (740 pt), el logo se pegaba a
la orilla derecha *del hueco*, o sea a 120 pt del margen izquierdo: justo
encima del titulo.

**Remedio.** Dos parametros con dos nombres: `ancho` (el area donde se alinea)
y **`anchoMax`** (lo mas que puede medir el logo, que es el hueco). Y una
prueba que mide **donde cae** la imagen en coordenadas de la hoja --espia
`PDFDocument.prototype.image` durante la generacion-- y exige que caiga en la
mitad derecha y dentro del margen. Sabotear el arreglo la tumba.

**La leccion.** Un documento que se IMPRIME hay que **verlo**. Las pruebas de
texto confirman que el contenido esta; ninguna te dice que esta tapado.

---

## 117. El segundo escritor de XML que no sabia del descuento

**Sintoma.** Con el descuento por renglon ya funcionando --la factura guardaba
bien, el PDF lo imprimia y las 25 pruebas nuevas en verde--, el XML que
descarga el usuario declaraba:

    <cfdi:Concepto ... Importe="1000.00" ObjetoImp="02">   <- sin Descuento
      <cfdi:Traslado Base="1000.00" ... Importe="144.00"/>

Base 1,000 al 16% son 160, no 144. Ningun PAC acepta eso.

**Lo que NO lo detecto.** Todas las pruebas de `build-cfdi-json.service.ts`
pasaban, porque ese archivo **estaba bien**. El `tsc` tambien. Se vio
descargando el XML de una factura de prueba y **leyendolo**.

**Causa.** Hay DOS armadores de XML. `build-cfdi-json.service.ts` es el que se
timbra; `cfdi.service.ts` tiene su propio `generateConceptos`, que es el que
responde `GET /cfdi/:invoiceId/xml` y guarda `invoices.xml_content`. El segundo
leia `invoice_items.subtotal` y lo usaba a la vez como Importe y como Base
--cuando no habia descuento daban lo mismo, asi que nadie lo noto en años--.

**Remedio.** En `cfdi.service.ts`, separar las dos cosas en los dos lugares
donde se usan: `generateConceptos` (el renglon) y `generateImpuestosNode` (el
agregado). El concepto emite `Importe` bruto y, si hay, su atributo
`Descuento`; la base del traslado es `importe - descuento`.

**Detalle que cuesta tiempo.** `GET /cfdi/:id/xml` NO regenera: devuelve el
`xml_content` guardado. Despues de tocar el armador hay que volver a llamar
`POST /cfdi/:id/generate` o se sigue leyendo el XML viejo. Pasa lo mismo con el
servidor de desarrollo: si no recargo, se renderiza con el codigo anterior y
parece que el cambio no sirvio.

---

## 118. El menos que Helvetica imprime como comilla doble (otra vez)

**Sintoma.** El renglon de totales del PDF de la factura salia asi:

    Descuento        " $ 112.50

Una comilla doble en lugar del signo de menos.

**Causa.** Exactamente la de `utils/reporte-pdf.ts`: Helvetica solo sabe
escribir la tabla WinAnsi y el menos matematico «U+2212» no esta ahi; PDFKit no
avisa, pinta otro glifo. El codigo decia:

    line('Descuento', `−$ ${fmtMoney(invoice.discount)}`);

**Lo humillante.** Dos renglones mas abajo, en el MISMO archivo, estaba el
comentario que lo advertia para las retenciones: «el signo Unicode U+2212 se
renderiza mal en algunas fuentes PDF; usamos "-" ASCII». El renglon del
descuento se escribio antes y nadie lo corrigio porque `invoice.discount`
siempre valia cero: el defecto estaba ahi, pero nunca tenia que imprimirse.

**Remedio.** Menos ASCII, y una prueba que ya no depende de que alguien mire el
papel: `pdf-glifos.test.ts` lee los seis formatos de factura, les quita los
comentarios y exige que el texto que se imprime no lleve ninguno de los signos
que Helvetica no tiene (U+2212, las flechas, las palomitas, los <= y >=).

**Leccion.** Un defecto que solo aparece cuando un valor deja de ser cero no se
encuentra con pruebas del valor cero. Al encender un campo que llevaba años
apagado, hay que mirar TODO lo que lo imprime.

---
## #119 - pdf-parse truena UNA DE CADA TRES veces con el MISMO archivo

**Sintoma.** Al leer la constancia del INFONAVIT para sacarle el sentido,
`pdf-parse` lanzaba `UnknownErrorException: bad XRef entry`... a veces. El mismo
archivo, el mismo buffer, el mismo proceso: tres corridas seguidas dieron
OK / TRUENA / OK.

**Por que importa mas de lo que parece.** En `satgo.provider.ts` la lectura
estaba envuelta en `catch { /* se queda OTRO */ }`. O sea: cuando pdf-parse
fallaba, la opinion del SAT o del IMSS se guardaba con sentido OTRO, en gris,
sin un solo renglon de bitacora. Llevaba asi desde que se puso. Nadie lo noto
porque el PDF SI se guardaba y el sentido en gris parece "el SAT no dijo".

**Intentos fallidos.**
1. Pensar que era la forma del import (`await import('pdf-parse')` contra
   `require`). Se comprobo que `m.default === require('pdf-parse')` es `true`:
   es el mismo objeto, no era eso.
2. Pensar que el buffer se estaba reusando ya consumido. Se corrio leyendo el
   archivo de disco otra vez en cada intento, en procesos separados. Igual.

**Solucion.** `modules/compliance/texto-pdf.ts`: un solo `textoDePdf(buf)`
montado sobre PDFium (`@hyzyla/pdfium`), que es el motor de Chrome. Cinco
corridas seguidas, cinco resultados identicos. Lo usan el adaptador del
INFONAVIT y, desde hoy, tambien el del SAT.

**Leccion.** Un `catch` que se queda con el valor neutro y no avisa convierte un
error intermitente en datos malos silenciosos. Si el catch no puede avisar, el
valor neutro tiene que doler a la vista.

---
## #120 - dos horarios distintos para el mismo cron

**Sintoma.** El Panel fiscal prometia "Automatica - lunes 05:30" y la ventana de
Configurar, a dos clics de distancia, decia "los lunes 01:50". El encabezado del
propio `compliance-cron.ts` tambien decia 01:50.

**Que era.** El codigo es `cron.schedule('30 5 * * 1', ...)`: lunes 05:30. Los
tres textos se escribieron cuando el barrido corria a la 01:50 y se movio la
hora sin mover las etiquetas.

**Solucion.** Los tres textos dicen 05:30, que es lo que hace el codigo.

**Leccion.** Un horario escrito a mano en la pantalla es una copia del cron que
nadie vuelve a revisar. Si vuelve a pasar, conviene que el backend DIGA su
horario y la pantalla lo pinte, en vez de repetirlo.

---
## #121 - una rama de error inalcanzable, puesta debajo del comodin que se la come

**Sintoma.** Se agrego un mensaje propio para el HTTP 403 de SatGo ("tu plan no
incluye esta consulta"). Leyendo el codigo se veia bien. En la practica nunca
salia: el usuario seguia viendo "No se pudo obtener en linea: Forbidden".

**Que era.** `mensajeErrorSatgo` tiene, en orden: (1) rama JSON, (2) rama de
TEXTO PLANO que muestra el cuerpo tal cual si es legible, (3) mensaje generico.
El bloque del 403 se escribio **entre (2) y (3)**. Como el cuerpo de un 403 es
`Forbidden` -- texto legible -- la rama (2) contestaba primero y el bloque del
403 no se alcanzaba JAMAS. Codigo muerto que parecia vivo.

**Como se encontro.** No leyendolo: la prueba `403 es el PLAN, no una credencial
mala` fallo con `Received: "No se pudo obtener en linea: Forbidden"`. Habia
pasado la revision visual dos veces.

**Solucion.** El 403 se evalua ANTES de la rama de texto plano. Si en el futuro
se agregan mas codigos con mensaje propio, van todos arriba de ella.

**Leccion.** Una cadena de `if` que termina en un comodin generoso (aqui "si hay
texto legible, enselo") convierte en inalcanzable todo lo que se ponga despues.
Al agregar un caso nuevo a una cadena asi, el lugar importa tanto como el
contenido, y leerlo no basta para notarlo: hay que ejercitarlo.

---

## 122. El CHECK de la base paro una exencion de cobro que yo mismo escribi

**Sintoma.** El script que crea la cuenta de demostracion revento al correrlo:
`new row for relation "companies" violates check constraint
"chk_billing_exempt_solo_hcgm"`.

**Causa.** Para que la demo no causara cobro le puse `billing_exempt = TRUE`.
Esa bandera esta reservada por regla de negocio a DOS RFC (GHC1707275Y0 y
SAJ10120859A) y la regla no vive en TypeScript: vive en un CHECK de la tabla.
La base rechazo lo que el codigo habria dejado pasar.

**Solucion.** El RFC generico de la demo (XAXX010101000) se agrego a la lista
`RFCS_SIN_COBRO` de `facturacion-usuarios.service.ts`, que es el lugar previsto
para ambientes de prueba y cuentas de demostracion. El efecto para el cliente es
el mismo —no se le cobra— sin tocar una bandera que es de otros.

**Lo que no se intento.** Relajar el CHECK. Habria sido un renglon de SQL y es
justo lo que la restriccion existe para impedir.

**Leccion.** Cuando una regla comercial esta en un CHECK, la base es la ultima
palabra y hace bien en serlo. Si una restriccion estorba, casi siempre es que la
solucion esta mal elegida, no la restriccion.

---

## 123. La cuenta de demostracion entraba, pero no veia ni un modulo

**Sintoma.** La demo se creaba bien y el login respondia OK, pero al entrar solo
aparecia la tarjeta "Activa tu empresa" y el menu vacio.

**Causa.** No era un permiso: era el gateo de alta. NEXO bloquea a toda empresa
NUEVA hasta que firma el contrato de servicio. "Nueva" se mide por `has_operation`,
que es TRUE si la empresa tiene facturas o catalogo contable; una empresa recien
creada no tiene ninguno de los dos.

Y la demo no puede salir por la puerta prevista: firmar exige la **e.firma del
propio RFC**, y XAXX010101000 no tiene e.firma. El camino normal estaba cerrado
por definicion.

**Solucion.** El script le siembra el **catalogo de cuentas del SAT** (nivel 2),
que es el alta normal de cualquier empresa, le da algo real que ensenar y de paso
satisface `has_operation`. No se le inventan facturas: eso si seria simular
operacion.

**Intento fallido.** Llamar a `activarContabilidad` desde `dist/` para no duplicar
la logica de siembra. Requerir ese modulo arrastra el arranque de la app (config,
JWT, pools) y el script se queda colgado indefinidamente. Se reescribio la siembra
dentro del script, con un comentario que apunta a `sembrarCatalogoSat` como fuente
de verdad.

**Leccion.** Un script de operacion no puede `require` un servicio de la app sin
heredar su arranque. O se expone un entrypoint pensado para scripts, o el script
habla SQL.

---

## 124. El ambiente de timbrado se escribe en MAYUSCULAS

**Sintoma.** `new row for relation "companies" violates check constraint
"companies_timbrado_ambiente_check"` al crear la empresa demo con
`timbrado_ambiente = 'pruebas'`.

**Causa.** El CHECK acepta exactamente `'PRUEBAS'` o `'PRODUCCION'`. Minusculas
no.

**Solucion.** `'PRUEBAS'`.

**Leccion.** Antes de escribir un valor de un dominio cerrado, leer el CHECK:
`SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='tabla'::regclass`.
Adivinar la caja cuesta un viaje.

---

## 125. El producto que NO se dejaba asignar: la descripcion no cabia y nadie lo decia

**Sintoma.** En Contabilidad -> Asignacion de cuentas, un producto (ClaveProdServ
43211503, «IMPRESORA MULTIFUNCIONAL A COLOR MARCA EPSON, ...») no se podia
asignar de ninguna forma: ni con el combo, ni con el enlace «sugerido: 401-01 ·
usar», ni con el boton «Aplicar sugerencia a 1 que falta(n)». Ningun boton hacia
NADA. Sin mensaje, sin cambio en pantalla. Los demas productos de la misma tabla
si se asignaban.

**Causa.** Dos defectos encadenados.

1. `venta_producto_cuenta.descripcion` es `VARCHAR(300)`, y el campo
   `Descripcion` de un concepto del CFDI admite hasta **1,000** caracteres. Esta
   factura traia 358 (equipo con numero de serie, modelo, garantia y numero de
   contrato). Postgres rechazaba el renglon entero:
   `value too long for type character varying(300)`. Nota que la CUENTA si se
   recortaba (`.slice(0, 40)`); la descripcion no.

2. El frontend se tragaba el error. `guardar` y `aplicarSugerencias` llamaban a
   la API **sin `try`**, y el llamador las invocaba sin esperar la promesa: el
   rechazo moria en el vacio. Por eso el boton parecia muerto en vez de decir
   que algo habia fallado.

El segundo es el grave. El primero afecta a un producto; el segundo hace que
CUALQUIER fallo de esa pantalla —403 por falta de la capacidad del catalogo,
500, la red caida— se vea exactamente igual: como si el boton no sirviera.

**Solucion.**
- `recorteDescripcion()` en `ventas-cuentas.service.ts`, usada por ventas y por
  compras (la tabla espejo tiene el mismo tope). Recortar es correcto: esa
  columna es una ETIQUETA para reconocer la clave en pantalla; lo que manda para
  contabilizar es la ClaveProdServ, y el texto completo sigue en el XML.
- Las dos pantallas (`PolizasVenta.tsx`, `PolizasCompra.tsx`) atrapan el error y
  lo ENSENAN. El boton masivo ya no se detiene en el primero que falla: guarda
  los que puede y despues nombra los que no.
- Pruebas: `asignar-cuenta-descripcion.test.ts` (7).

**Como se encontro.** Reproduciendolo en local: se sembro un CFDI inventado con
una descripcion de 358 caracteres y se intento asignar la cuenta desde la
pantalla. Salio el mensaje de Postgres, que es justo el que el usuario nunca
llego a ver.

**Leccion.** Un boton que no hace nada no es «un boton que no funciona»: casi
siempre es un error que nadie esta mostrando. Y cuando una columna recibe texto
de un XML del SAT, el tope lo pone el Anexo 20, no lo que parezca razonable.

---

## 126. Una comercializadora no compra activos fijos: compra inventario

**Sintoma.** Reportado por el usuario: «no puede ser activo, es una
comercializadora». El detector de activos fijos proponia como activo fijo las
impresoras que la empresa compra PARA REVENDER.

**Causa.** `clasificarAgrupadorPorConcepto` acierta: «IMPRESORA» y
«MULTIFUNCIONAL» son equipo de computo (agrupador 156), y la ClaveProdServ
4321·· tambien. El problema es que esa clasificacion se aplicaba **aunque la
empresa ya hubiera mapeado esa ClaveProdServ a una cuenta que no es de activo**:

    let cod = mapaProd.get(cn.clave);
    if (!cod || !reglaDeCuentaActivo(cod)) { ...clasificar por texto... }

Con la clave mapeada a 115 (inventario), `reglaDeCuentaActivo` da falso y se
caia igual al clasificador. La asignacion del usuario no servia de nada.

Lo que una impresora ES depende de a que se dedica quien la compra. El texto no
lo sabe; la asignacion de cuentas si.

**Solucion.** Si hay mapeo y no es cuenta de activo, el concepto se salta: el
usuario ya dijo que es. El texto solo decide cuando NO hay asignacion.

    if (cod) continue;

**Lo que NO se toco.** La red por MONTO (> $300,000 se propone aunque no se
clasifique) sigue igual para los conceptos sin asignar: es una regla que pidio
el usuario y no es lo que estaba fallando.

**Pruebas.** `activos-mapeo-manda.test.ts` (4): mapeada a 115 y a 601 no se
propone; sin mapear si (deteccion 'concepto'); mapeada a 156 se propone por la
cuenta.

---

## 127. `toISOString()` sobre una fecha LOCAL corre el dia en medio mundo

**Sintoma.** Ninguno todavia: se detecto leyendo el codigo recien escrito, antes
de que mordiera. Se deja aqui porque es una trampa que vuelve.

**El caso.** El fin de mes para el filtro «hasta» de la conciliacion:

    new Date(a, mm, 0).toISOString().slice(0, 10)

`new Date(2026, 11, 0)` construye el 30 de noviembre a medianoche EN HORA LOCAL.
`toISOString()` lo pasa a UTC. En Mexico (UTC-6) esa medianoche son las 06:00
UTC del MISMO dia y sale «2026-11-30», correcto. En un huso POSITIVO —Madrid,
Tokio— la medianoche local es el dia ANTERIOR en UTC y sale «2026-11-29»: el
filtro se comeria todas las facturas del ultimo dia del mes.

Que funcione en la maquina de uno no dice nada: depende del reloj del navegador
de quien lo use.

**Solucion.** Armar la cadena a mano, sin pasar por UTC:

    const dias = new Date(a, mm, 0).getDate();
    return `${a}-${String(mm).padStart(2,'0')}-${String(dias).padStart(2,'0')}`;

`getDate()` si es seguro: devuelve un ENTERO (cuantos dias tiene el mes) en hora
local, no un instante que haya que convertir.

**Leccion.** `toISOString()` no es «formatear una fecha»: es «convertir este
INSTANTE a UTC». Para una fecha fiscal —que no es un instante, es un dia del
calendario— nunca sirve. Regla de la casa: las fechas fiscales no se convierten
de zona. Si en el codigo aparece `toISOString()` junto a algo que acabara en un
XML, una poliza o un filtro de periodo, hay que mirarlo dos veces.

---

## 128. En el Web Shell de Render ya estas DENTRO de backend/

**Sintoma.**

    render@srv-...:~/project/src/backend$ node backend/scripts/crear-usuario-demo.js
    Error: Cannot find module '/opt/render/project/src/backend/backend/scripts/crear-usuario-demo.js'

**Causa.** El servicio de Render tiene su raiz en `backend/`, asi que el shell
abre en `~/project/src/backend`. La ruta que se da desde la raiz del repositorio
(`backend/scripts/...`) ahi sobra el prefijo y queda duplicada.

**Solucion.**

    node scripts/crear-usuario-demo.js

**Leccion.** Al dar un comando para el Web Shell hay que escribirlo desde
`backend/`, no desde la raiz del repositorio, que es donde se trabaja en local.
Son dos directorios de trabajo distintos para el mismo codigo. Si hay duda,
`pwd` primero.

---

## 129. El script de Python que edita archivos y pierde lo que ya habia hecho

**Sintoma.** Se aplican seis cambios a un archivo, el septimo no encuentra su
texto, el script revienta con `AssertionError`… y al mirar el archivo NO esta
ninguno de los seis. El mensaje de exito de los primeros era mentira.

**Causa.** El patron que se venia usando lee el archivo a memoria, aplica todos
los reemplazos sobre la cadena y **escribe al final**:

    s = io.open(P).read()
    rep(a, b, 'uno')      # imprime "-> uno"
    rep(c, d, 'dos')      # revienta aqui
    io.open(P, 'w').write(s)   # NUNCA se llega

Los `print` de cada paso dan la impresion de progreso guardado, pero el disco no
se toca hasta la ultima linea. Si algo falla antes, se pierde todo en silencio.

Mordio DOS veces el 10/12/2026: una en el script de la cuenta demo (se creyo
quitado un `billing_exempt` que seguia ahi) y otra en la conciliacion (se
creyeron puestos unos ayudantes que no existian; lo delato `tsc` con «Cannot
find name 'mesesConFacturas'»).

**Solucion.** Dos reglas:
1. **No confiar en el `print`**: lo que vale es volver a LEER el archivo (o que
   `tsc`/las pruebas pasen). Un «listo» del script no es evidencia.
2. Para cambios cortos, usar la herramienta de edicion directa, que escribe cada
   cambio por separado: si el tercero falla, los dos primeros ya estan en disco
   y se ve exactamente donde se quedo.

**Leccion.** Un lote que escribe al final es todo-o-nada, y eso esta bien
siempre que uno lo SEPA. El peligro no es que falle: es que informe exito paso a
paso de algo que todavia no ha guardado.

---

## 130. El estado de HSBC que moria con «invalid input syntax for type date»

**Sintoma.** Al subir un estado de cuenta de HSBC, la pantalla devolvia

    invalid input syntax for type date: ""

y no se guardaba nada. El mensaje no decia que banco, que renglon ni que hacer.

**Causa.** HSBC imprime el dia UNA vez y los renglones que siguen lo heredan
—asi se lee un estado de cuenta en papel—. Cuando la descripcion de un
movimiento ocupa varias lineas y los importes caen solos al final, el extractor
buscaba el dia hacia atras tres renglones; si no lo encontraba, armaba el
movimiento con la fecha en blanco:

    fecha: dia && mes && anio ? `${anio}-${mes}-${dia}` : '',

`bancos_movimientos.fecha` es `date NOT NULL`, asi que Postgres rechazaba ESE
renglon y, con el, la carga entera. Un solo movimiento mal leido tumbaba las
otras doscientas.

**Lo que se probo y no era.** La primera sospecha fue la caratula: que el
periodo no se reconociera y mes/anio salieran vacios. No era —el selector de la
pantalla siempre los manda— pero al mirarlo se encontro un defecto REAL de
paso: el reconocimiento del periodo exigia que las dos fechas fueran seguidas
(`\s+`), asi que «DEL 01/11/2026 AL 30/11/2026» no se reconocia por culpa de la
palabra «AL». Eso se arreglo tambien, aunque no era la causa.

**Solucion.** Tres cosas:
1. **El dia se arrastra.** El renglon sin dia hereda el del anterior, que es lo
   que hace cualquiera que lea el documento a mano y es correcto porque el
   detalle va en orden cronologico.
2. Si el PRIMER movimiento tampoco trae dia, se usa el inicio del periodo y se
   pone `advertencia` en ese movimiento, para que quien revise sepa que esa
   fecha la puso el sistema y no el banco.
3. **Una red en el guardado**, en `bancos.service`: antes de insertar se
   comprueba que TODOS los movimientos traigan fecha con forma `AAAA-MM-DD`. Si
   alguno no, se rechaza la carga con un mensaje que NOMBRA los renglones con
   problema y dice que hacer (subir el original, o mandarlo para ajustar el
   lector). No se guarda a medias: cargar la mitad de un estado de cuenta es
   peor que no cargarlo.

**Leccion.** Un extractor puede fallar en UN renglon de doscientos, y eso no
debe costar la carga entera sin explicacion. Donde un dato del parser entra a
una columna `NOT NULL`, hace falta una red que traduzca el fallo a lenguaje
humano ANTES de que la base lo rechace. Es la misma leccion de #125 vista desde
el otro lado: el error crudo de Postgres nunca es una respuesta para el usuario.

---

## 131. Una prueba que pasaba sin probar nada (y como se descubrio)

**Sintoma.** Ninguno. La prueba estaba en verde y decia exactamente lo que se
queria comprobar:

    it('el COBRO no se bloquea porque la factura este contabilizada', ...)

**Causa.** El mock devolvia vacio para TODAS las consultas:

    q.mockReset().mockResolvedValue({ rows: [] });

O sea: la base no tenia la factura contabilizada. La prueba comprobaba que no
se bloquea un cobro cuando no hay nada con que empatar, que es trivial. El caso
que de verdad importa —la factura SI esta contabilizada y aun asi el cobro debe
pasar— nunca se ejecutaba.

**Como se descubrio.** Por SABOTAJE. Se rompio a proposito la linea que limita
la busqueda por UUID a los eventos del documento:

    const esDocumento = c.evento === 'VENTA' || ...;   →   const esDocumento = true;

Con ese sabotaje el motor bloquearia todos los cobros de facturas
contabilizadas, que es el peor error posible en este motor. **La suite siguio
en verde.** Si la prueba hubiera valido, ese sabotaje tenia que tumbarla.

**Solucion.** Montar el estado que la prueba dice estar probando: primera
consulta vacia (ese cobro es nuevo), las siguientes devolviendo la poliza de la
venta. Y se agrego la pareja: con la MISMA base, una VENTA repetida SI se
bloquea. Dos casos, mismo estado, distinta decision: eso prueba que lo que
separa los casos es el evento. Con eso, el sabotaje tumba 2 pruebas.

**Leccion.** Una prueba en verde no dice que el codigo sirva; dice que la
prueba no fallo. La unica forma barata de saber si una prueba vale es ROMPER a
proposito lo que dice vigilar y ver si se entera. Si no se entera, la prueba es
decoracion —y peor que ninguna, porque da confianza.

Regla para este repositorio: toda prueba de una regla de negocio importante se
falsifica al menos una vez, y en la bitacora se anota cuantas fallaron. Si el
sabotaje no tumba nada, la prueba esta mal.

---

## 132. Escapes \uXXXX dentro del JSX: la flecha salia literal

**Sintoma.** En la lista del Normalizador del catalogo, la columna del medio
mostraba `#.##.##.### \u2192 #.#.##.##.###` con la secuencia a la vista en vez
de la flecha.

**Causa.** El archivo tenia los acentos y simbolos escritos como escapes de
JavaScript (`\u00e1`, `\u2192`, `\u2026`) tambien en sitios donde **JSX no los
interpreta**: el texto suelto entre etiquetas y los valores de atributo. Un
`\uXXXX` solo se traduce dentro de un string o un template literal de JS.

    <span>\u2192</span>                        -> sale "\u2192"
    <span>{'\u2192'}</span>                    -> sale la flecha
    placeholder="Buscar\u2026"                 -> sale "Buscar\u2026"
    placeholder={'Buscar\u2026'}               -> sale "Buscar..."

Lo traicionero es que en el MISMO archivo convivian los dos casos: los escapes
dentro de `'...'` (el abecedario, los textos de los ternarios) funcionaban bien,
asi que mirando el codigo parecia que todos funcionaban.

**Solucion.** Escribir los caracteres de verdad. El repositorio es UTF-8 y el
resto del codigo lleva acentos directamente; no hay ninguna razon para escapar.

**Como no repetirlo.** Si un texto se ve raro en pantalla pero bien en el
editor, buscar `\u` en el .tsx antes que nada. Y al generar codigo con un
script, no dejar que el escape del script se cuele en el archivo final.

---

## 133. Un sabotaje que no compila no prueba nada

**Sintoma.** Al falsificar una guardia para comprobar que su prueba la cazaba,
jest devolvio `Tests: 0 total` en vez de un fallo.

**Causa.** El sabotaje era `if (round2(f.total - difer) <= 0) {` ->
`if (false) {`. Con eso la variable `f` se quedaba sin usar dentro del bloque y
TypeScript rechazaba el archivo: la suite no llego a correr.

**Por que importa.** Un `Tests: 0 total` se parece lo bastante a un fallo como
para darlo por bueno de un vistazo, y no lo es: no demuestra que la PRUEBA cace
la regla, solo que el compilador caza un codigo muerto. El dia que la guardia se
quite de una forma que si compile, nadie se entera.

**Solucion.** Sabotear con una condicion que siga usando lo mismo y siga
compilando: `<= 0` -> `<= -99999`. Con eso cayo 1 prueba, que era el punto.
Lo mismo paso con un `if (!s) {` -> se arreglo cambiandolo por
`sug[rfc] || Object.values(sug)[0]`, que es ademas el error real que se teme
(arrastrar la cuenta de otro proveedor).

**Regla.** Un sabotaje valido COMPILA y cambia el comportamiento. Si la salida
dice `0 total` o "NO COMPILO", el sabotaje no vale: hay que rehacerlo.

---

## 134. El mock devuelve la columna aunque el SELECT deje de pedirla

**Sintoma.** Al falsificar la regla del RFC en el cotejo bancario, se quito
`l.party_rfc` del SELECT del auxiliar. **Las siete pruebas siguieron en verde.**

**Causa.** Las pruebas van contra un mock de `query()` que responde por la FORMA
del SQL y devuelve filas armadas a mano:

    if (/FROM journal_lines/.test(s)) return { rows: lines };

Esas filas traen `party_rfc` haga lo que haga el SELECT. O sea: el mock no sabe
leer SQL, asi que **ninguna prueba sobre datos puede cazar que una consulta deje
de pedir una columna**. En produccion el campo llegaria `undefined` y la regla
del RFC se apagaria sola, en silencio y sin que nada fallara.

**Solucion.** Una prueba que mire el TEXTO del SQL que salio:

    const aux = q.mock.calls.map(c => String(c[0])).find(x => /FROM journal_lines/.test(x));
    expect(aux).toMatch(/l\.party_rfc/);

Con eso, los dos sabotajes (quitar la columna del auxiliar y la del banco)
tumbaron 1 prueba cada uno.

**Regla que deja.** Cuando una regla de negocio depende de que una consulta PIDA
cierta columna, hace falta una prueba sobre el texto del SQL. Es la misma clase
de prueba que la del orden de las rutas de Express (#133 y su vecina): no hay
ninguna firma de funcion que lo exprese, asi que el unico sitio donde se puede
comprobar es el texto.

**Y el corolario:** cuando un sabotaje no tumba nada, antes de dar la prueba por
buena hay que preguntarse si el mock se lo esta comiendo.

---

## 135. Una guardia duplicada necesita un sabotaje duplicado

**Sintoma.** Dos sabotajes de la huella de simulacion no se aplicaron: el script
aborto con «aparece 2 veces: NO se aplico».

**Causa.** La guardia es identica en `ejecutarMascara` y en `ejecutarCodigos`, y
el script exigia que el texto apareciera UNA sola vez antes de tocarlo (esa
comprobacion existe justamente para no sabotear algo distinto de lo que se cree).

**Por que no es un detalle.** Si se sabotea solo una de las dos, la suite se
pone roja igual y uno da el sabotaje por bueno **sin haber probado la otra
guardia**. La copia sin probar es la que se rompe el dia que alguien la toque.

**Solucion.** Declarar cuantas ocurrencias se esperan y reemplazarlas TODAS:

    ('S6 ...', FICHERO, PRUEBA, viejo, nuevo, 2)   # <- las dos

Con las dos saboteadas cayeron 2 pruebas (una por cada correccion), que es lo
que tenia que pasar.

---

---

## 136. Ordenar fechas como texto: `String(new Date())` ordena por dia de la semana

**Sintoma.** El renumerador de series dice que ordena «por fecha de alta de la
cuenta», y con 24 pruebas en verde parecia cierto. Corrido contra Postgres de
verdad, los ocho proveedores de ensayo salieron asi:

```
2-10-02-100 -> 2-10-05-001   EMPAQUES INDUSTRIALES DEL NORTE   (alta: la 4a)
2-10-03-400 -> 2-10-05-002   FLETES Y MANIOBRAS GUANAJUATO     (alta: la 5a)
2-10-00-300 -> 2-10-05-003   COMBUSTIBLES Y LUBRICANTES        (alta: la 2a)
...
2-10-00-100 -> 2-10-05-008   ACEROS DEL BAJIO SA DE CV         (alta: la 1a)
```

Ni por fecha, ni por codigo. **Arbitrario.** Y la cuenta mas antigua —la que por
el criterio declarado tenia que llevarse el `001`— acabo en el ultimo numero.

**Causa.** La comparacion era por texto:

```ts
const fa = String(a.created_at || ''), fb = String(b.created_at || '');
if (fa !== fb) return fa < fb ? -1 : 1;
```

`created_at` es `timestamp with time zone`, y el driver de Postgres la entrega
como objeto **Date**. `String(new Date())` no da una cadena ISO: da

```
Thu Feb 19 2026 09:52:35 GMT-0600 (hora estándar central)
```

Ordenado alfabeticamente eso agrupa por **dia de la semana**: `Fri` < `Mon` <
`Sat` < `Sun` < `Thu` < `Tue` < `Wed`. El año ni se mira, porque va en la cuarta
posicion de la cadena.

**Por que las pruebas no lo vieron.** Las fixtures escriben la fecha a mano:

```ts
cta('p1', '2-10-00-100', 'PINTURAS DILAN', { created_at: '2021-03-01', ... })
```

Una cadena ISO **si** ordena igual alfabetica que cronologicamente —para eso se
diseño el formato—, asi que el comparador roto daba el resultado correcto con
todas las fixtures. El fallo solo aparece cuando hay una base de verdad detras,
devolviendo el tipo de verdad.

**Lo que no funciono.** Nada previo: el bug sobrevivio a `tsc`, a 24 pruebas
unitarias y a doce sabotajes, incluido uno (S2) que cambiaba justamente el
criterio de ordenacion de fecha a codigo y tumbaba dos pruebas. Un sabotaje
comprueba que la prueba vigila la regla; no comprueba que la regla este bien
escrita para los datos reales.

**Solucion.** Comparar milisegundos, y aceptar los dos tipos:

```ts
function alMomento(v: any): number {
  if (v instanceof Date) return v.getTime();
  const ms = Date.parse(String(v ?? ''));
  return Number.isFinite(ms) ? ms : Number.POSITIVE_INFINITY;  // sin fecha, al final
}
```

Mas dos pruebas con **Date de verdad**, no cadenas, elegidos para que el texto
mienta: 07/01/2021 (jueves), 10/01/2022 (lunes), 06/01/2023 (viernes). Por texto
el orden seria viernes-lunes-jueves, o sea al reves. Sabotaje S12 (volver a
`String()`): **dos pruebas caidas**.

**La leccion, que es la que importa.** Una suite de pruebas con fixtures escritas
a mano **no prueba los tipos que devuelve el driver**. Donde una regla de negocio
dependa del tipo de una columna —fechas, numeros con decimales, booleanos,
`numeric` que llega como string— hace falta **un ensayo contra la base real**, o
al menos una fixture con el tipo que el driver entrega. Esto es hermano del
ERROR #134: alli el mock devolvia una columna que el SELECT ya no pedia; aqui la
fixture devolvia un tipo que la base no usa.

---

## 137. El agrupador del SAT tiene llave foranea, y el error llegaba tarde

**Sintoma.** Montando el catalogo de ensayo, el primer INSERT murio con:

```
inserción o actualización en la tabla «accounting_accounts» viola la llave
foránea «accounting_accounts_codigo_agrupador_fkey»
```

**Causa.** `accounting_accounts.codigo_agrupador` tiene FK contra
`sat_codigos_agrupadores`. El ensayo intentaba poner `200` a la cuenta madre, y
`200` no esta en el catalogo del SAT (si estan `201` Proveedores, `201.01`
nacionales, `201.02` extranjeros, `205` acreedores diversos).

**Lo valioso no fue el fallo del ensayo, sino lo que destapo.** El renumerador de
series acepta el agrupador como parametro de texto y lo validaba solo contra lo
que ya tenian las cuentas —si una tenia otro distinto, avisaba y no lo cambiaba—
pero **nunca comprobaba que el agrupador pedido existiera**. Teclear `201.1` en
vez de `201.01` es un dedazo de un caracter: la simulacion habria dicho
«ejecutable», y el error habria llegado a mitad de la transaccion, en el idioma
de Postgres, sin decir cual de los cuatro campos del formulario esta mal.

**Solucion.** La simulacion consulta `sat_codigos_agrupadores` y, si no esta,
marca `agrupadorDesconocido`, lo pone en los avisos **con los codigos buenos a la
vista** («201 Proveedores, 201.01 nacionales, 201.02 extranjeros») y deja
`ejecutable: false`. `ejecutarSerie` repite el motivo por su nombre en vez de
caer en `plan.avisos[0]`, que podia ser un aviso de otra cosa.

Cuatro pruebas; sabotaje S11 (ignorar `agrupadorDesconocido` al calcular
`ejecutable`): **dos caidas**.

**De paso, lo que el catalogo confirma.** `201.01` es «Proveedores nacionales» y
`201.02` «Proveedores extranjeros». O sea: el parametro que pedia el piloto es el
correcto, y la separacion nacionales/extranjeros que el documento exigia **tiene
su propio agrupador**, asi que son dos pasadas del renumerador con bases y
agrupadores distintos, no una.

---

## 138. Un sabotaje que no tumba nada: la puerta estaba cerrada, pero solo en el caso facil

**Sintoma.** El renumerador por lista separa dos operaciones: renombrar (no mueve
importes) y FUSIONAR (si los mueve, e es irreversible). La fusion solo debe pasar
si alguien la pide. Habia tres pruebas vigilandolo y las 24 en verde.

Sabotaje S4 —quitar el filtro, o sea fusionar sin que nadie lo pida—:

```
Tests: 24 passed, 24 total
```

**Nada cayo.** Por ERRORES #131, eso significa que las pruebas estaban mal.

**Causa.** Las tres pruebas miraban un plan que **solo** tiene fusiones. En ese
caso `ejecutable` queda en `false` —no hay nada aplicable— y `ejecutarLista` se
niega antes de escribir una sola linea. La puerta parecia cerrada, pero lo que la
cerraba no era el filtro: era que nunca se llegaba a ella.

Un plan de verdad trae **las dos cosas**: en la hoja real son 91 renombrados y 2
apartadas, y con otra distribucion serian 91 renombrados y 2 fusiones.
`ejecutable` es `true` por los renombrados, la ejecucion llega hasta el final, y
ahi el filtro es lo unico que impide mover partidas que nadie autorizo.

**Solucion.** Una prueba del plan MIXTO: una cuenta que se renombra limpio y otra
que cae sobre una que se queda, sin `permitirFusiones`. Comprueba que

- no se ejecuta **ni un** `UPDATE journal_lines SET account_id`,
- ninguna cuenta se desactiva,
- `fusionadas` y `partidasMovidas` vuelven en cero,
- y el renombrado **si** se hizo.

Con ella, S4-bis tumba una.

**La leccion.** Cuando una regla es «esto solo pasa si se pide», no basta con
probar el caso donde lo pedido es lo UNICO que hay: ahi suele haber otra guardia
tapando el agujero. Hay que probarlo **mezclado con trabajo que si esta
autorizado**, que es como llegan los casos reales.

---

## 139. 92 renglones «no encajan en la mascara»: era la hoja de vuelta atras

**Sintoma.** Primera vez que se usa el panel de renumerar por lista en
produccion, el resultado fue:

```
0 se renumeran · 1 no estan en el catalogo · 92 no se pueden leer

No estan en el catalogo: 2-10-05-053.
Fila 8: «2-0-00-00-001» no encaja en la mascara «#-##-##-###» de esta empresa.
Fila 9: «2-0-00-00-002» no encaja en la mascara «#-##-##-###» de esta empresa.
...y 87 mas
```

**Causa.** Se subio `Catalogo_vuelta_atras.xlsx` en vez de
`Catalogo_de_cuentas.xlsx`. La hoja de vuelta atras es la misma con las dos
columnas invertidas —el codigo NUEVO en la A y el viejo en la anadida— y solo
sirve DESPUES de haber renumerado. Leida antes:

- los destinos son los codigos viejos, de cinco segmentos, que no encajan en la
  mascara de cuatro: 92 rechazados;
- y el unico origen que ya existe hoy, `2-10-05-001`, apunta a `2-10-05-053`,
  que todavia no existe: 1 no encontrado.

**El motor no se equivoco.** Rechazo todo, no escribio nada, y cada mensaje era
literalmente cierto. El problema es que noventa y dos veces «no encaja en la
mascara» no dice lo unico que hacia falta saber: **el archivo esta al reves**.

**Solucion.** Cuando mas de la mitad de los renglones no aplican, el motor deja
de mirar los renglones y mira el archivo. Prueba a leerlo del otro lado: si asi
encajarian muchos mas, lo dice por su nombre, como PRIMER aviso:

> Esta hoja parece estar AL REVÉS: leída del otro lado encajarían 91 renglones,
> y tal como viene sólo 0. Lo más probable es que sea la hoja de vuelta atrás,
> que sólo sirve DESPUÉS de haber renumerado.

Y si no es una inversion, el aviso es el otro: la hoja es de otra empresa, esta
desfasada, o **ya se aplico** —que es el mismo sintoma, porque despues de
renumerar los codigos de la columna CODIGO ya no existen—.

Cuatro pruebas, incluida una que comprueba que **unas pocas erratas NO disparan
el aviso**: es para «el archivo esta mal», no para «hay dos renglones sueltos
mal escritos». Sabotajes S8 (dejar de detectar la inversion) y S9 (avisar
siempre): una caida cada uno.

**La leccion.** Un mensaje de error cierto y preciso puede seguir siendo
inutil. Cuando los errores se cuentan por decenas, casi nunca hay decenas de
problemas: hay uno, y esta un nivel mas arriba. Merece la pena gastar una
comprobacion extra en nombrarlo.

---

## 140. «Descarga Exitosa: false» y la pantalla decia «el SAT no mando el PDF»

**Sintoma.** Al abrir un comunicado del buzon —«Te invitamos a cumplir con la
presentacion de tus declaraciones», 11/12/2026— el modal mostraba todos los
campos del SAT y, al pie, en gris claro:

> Sin documento adjunto: el SAT mando los datos pero no el PDF de este comunicado.

Pero en la tabla de campos, tres renglones mas arriba, el propio SAT decia:

> Descarga Exitosa: false

**Lo que estaba pasando.** `comunicadoContenido` pedia el contenido con
`descargar: true`, buscaba el PDF en los nombres de campo usuales, no lo
encontraba, y devolvia `base64: null`. La pantalla, al ver un null, concluia por
su cuenta que el SAT no habia mandado el documento.

Esa conclusion era la equivocada. **`descargaExitosa` llegaba en la respuesta y
nadie lo miraba**: entraba en `datosPlanos(c)`, se pintaba en la tabla de abajo
como un campo mas, y el codigo no lo leia nunca. Cuando viene en `false`, el que
no pudo bajar el documento del SAT es **el proveedor**, no el SAT el que no lo
mando. Y eso cambia lo que hay que hacer: reintentar suele funcionar.

Dicho de otra forma: el dato que explicaba el problema estaba en la pantalla,
visible, y el codigo que escribia el mensaje de al lado no lo consultaba.

**Intentos fallidos.** Ninguno: no se habia intentado arreglar porque no se veia
como un fallo. El mensaje era suave («sin documento adjunto»), estaba en gris
claro, y sonaba razonable. Un error que suena razonable no se reporta.

**La solucion.**

1. `notaDeDescarga()` lee `descargaExitosa` —en sus tres grafias: camelCase,
   PascalCase y con guion bajo, y aceptando `false`, `'false'` y `0`— y dice lo
   que de verdad paso, repitiendo el mensaje del proveedor si lo mando.
2. El modal pinta esa nota en ambar, con un boton **«Reintentar la descarga»**
   que vuelve a pedirlo con `?forzar=true`.
3. De paso, a `comunicadoContenido` le faltaba el **filtro de longitud** que
   `notificacionContenido` ya tenia: una cadena corta en `c.archivo` es el
   nombre del archivo, no el documento, y aceptarla producia un PDF de nueve
   bytes que el visor abria en blanco.

**La leccion.** Cuando el sistema explica por que algo falto, la explicacion
tiene que salir de un dato, no de una deduccion sobre un null. Un null dice
«no hay», nunca dice «por que no hay», y la diferencia entre «el SAT no lo
mando» y «el proveedor no pudo bajarlo» es la diferencia entre resignarse y
volver a intentarlo.

---

## 141. El comparador con dos ramas simetricas que se tapaban entre si

**Sintoma.** Al sabotear el orden de la lista de vigencias —cambiar
`if (a.diasMinimo === null) return 1;` por `return -1;`, que es exactamente
«pon al principio lo que no tiene fecha»— **las 16 pruebas seguian pasando**.
La prueba que vigilaba justo eso (`'las que no tienen ninguna fecha van al
final'`) daba verde con el comparador roto.

**Lo que estaba pasando.** El comparador tenia cuatro ramas:

```ts
if (a.diasMinimo === null && b.diasMinimo === null) return a.nombre.localeCompare(b.nombre);
if (a.diasMinimo === null) return 1;
if (b.diasMinimo === null) return -1;
```

Las dos del medio son **la misma regla escrita dos veces**, una por cada lado de
la comparacion. `Array.prototype.sort` no garantiza con que orden pasa los
elementos al comparador: segun el tamano del array y el algoritmo (V8 usa
TimSort, con insercion binaria para tramos cortos), puede llamar `compare(a, b)`
o `compare(b, a)` para el mismo par. Si la rama saboteada no es la que el sort
elige, **la otra tapa el fallo**.

Con dos elementos era peor todavia: una sola comparacion, una sola rama
ejecutada, y la otra nunca se tocaba.

**Intentos fallidos.**

1. *Reforzar la prueba con cinco elementos y los nulos repartidos por la
   entrada.* Mejoro: el sabotaje de la segunda rama empezo a tumbarla. Pero
   el de la **primera** seguia pasando — con esos datos, V8 nunca ejecutaba esa
   rama.
2. *Sabotear las dos ramas a la vez.* Habria dado verde en rojo, pero es hacer
   trampa: un sabotaje que hay que duplicar para que duela significa que el
   codigo tiene una guardia duplicada, y eso es el problema de verdad
   (ERRORES #135 dice justo esto).

**La solucion.** Quitar las ramas. Una sola clave de orden:

```ts
const clave = (f: FilaVigencia) =>
  f.diasMinimo === null ? Number.POSITIVE_INFINITY : f.diasMinimo;
out.sort((a, b) => clave(a) - clave(b) || a.nombre.localeCompare(b.nombre));
```

«Sin fecha = infinito» pone esas filas al final sin caso especial y sin
asimetria. Con eso, el mismo sabotaje (cambiar a `NEGATIVE_INFINITY`) tumba la
prueba a la primera.

**La leccion.** Si un sabotaje valido no tumba nada, lo primero que hay que
mirar no es la prueba: es si el codigo dice la misma cosa dos veces. Una regla
escrita por duplicado no se puede falsificar por mitades, y arreglar la prueba
para que cubra las dos mitades deja el duplicado en pie. **Mejor borrar la
mitad que anadir la prueba.**

---

## 142. El PDF del buzon no bajaba NUNCA: los nombres de los campos eran inventados

**Sintoma.** Un comunicado del buzon se abria, mostraba todos los campos del
SAT, y al pie decia que no habia documento. Se arreglo el mensaje (#140) para
que dijera que el fallo era del proveedor y se anadio un boton «Reintentar». El
usuario reintento. **Siguio sin bajar.** Con razon dijo: «ponte las pilas
porque nomas no funciona».

**Lo que estaba pasando.** El mensaje era mejor, pero el diagnostico seguia
siendo el equivocado. El problema no era del proveedor.

El codigo buscaba el PDF asi:

```ts
const candidatos = [c.archivo, c.contenido, c.pdf, c.documento, c.base64,
  c.Archivo, c.Contenido, c.documentoComunicado, res.archivo, res.contenido];
```

Diez nombres. **Ninguno existe.** Segun el esquema publicado del proveedor
(`api.sat-go.com/swagger/v2/swagger.json`), el campo se llama **`fileContent`**:

```
ComunicadoFile   id, titulo, fechaComunicado, enlace, fileContent, fileName,
                 fechaDescarga, descargaExitosa, errorDescarga, esLeido
```

Lo mismo en las notificaciones: se buscaba en `documento`, `acuse`,
`constancia`… y los de verdad son `pdfContent`, `actoAdministrativoRow.
pdfContent` y `acuseRow.pdfContent`. **Tres documentos, y los tres importan**:
la notificacion, el ACTO —que dice que te requieren y de cuanto— y el acuse
—que prueba desde cuando corre el plazo—. Se perdian los tres.

Y habia un tercero: `errorDescarga` / `errorDescargaPdf` traen el motivo real
del fallo, y tampoco se leian.

Nadie habia leido el contrato. Se habian **adivinado los nombres**, y adivinar
nombres falla en el peor modo posible: sin error, devolviendo un `null` que
parece una respuesta legitima. Por eso sobrevivio tanto: no habia nada roto que
mirar.

De paso se descubrio que `comunicadosfiel` **no acepta filtrar por id** —el
esquema solo admite `descargar`—, asi que el `id` que se le mandaba se ignoraba
en silencio y cada apertura bajaba el lote entero para tirar todo menos uno.

**Intentos fallidos.**

1. *Anadir mas alias a la lista* (#140 anadio `c.Contenido` y
   `c.documentoComunicado`). Mas nombres inventados sobre una lista de nombres
   inventados. No podia funcionar.
2. *Mejorar el mensaje y anadir «Reintentar».* Util —el mensaje seguia siendo
   falso— pero no toca la causa: reintentar una lectura que mira el campo
   equivocado da el mismo resultado, mas despacio.

**La solucion.** Un modulo, `satgo-campos.ts`, con los nombres **copiados del
esquema publicado** y un comentario que dice de donde salen y cuando se leyo.
Una prueba comprueba que un objeto con los nombres viejos (`archivo`,
`documento`, `contenido`) **no** produce documento: si alguien vuelve a
adivinar, se entera.

Y el enlace al portal (`enlace`, que tambien venia y no se usaba) se pinta como
salida: reintentar a veces funciona, el enlace del SAT siempre lleva al
documento.

**La leccion.** Cuando se integra una API ajena, los nombres de los campos no
se deducen: se leen del contrato, y se deja escrito **donde esta ese contrato y
cuando se leyo**. Una lista de alias plausibles es la senal de que nadie lo
leyo — y lo que produce no es un fallo, es un silencio.

Corolario incomodo: el error #140 arreglo lo que se VEIA (un mensaje que
mentia) y dejo intacto lo que estaba ROTO. Que la explicacion mejore no quiere
decir que el problema se haya tocado.

---

## 143. Siete sabotajes, cero caidas: la suite nunca llego a compilar

**Sintoma.** Al falsificar las reglas del ejercicio 2027, los siete sabotajes
pasaron: `npx jest isr-2027` seguia diciendo **«Tests: 26 passed»** con el
codigo roto a proposito.

**Lo que estaba pasando.** La suite nueva, `isr-2027.test.ts`, **no compilaba**.
Habia asumido la firma de `calcularIsr(base, ejercicio)` cuando la real es
`calcularIsr(base, periodicidad, ejercicio, opts?)` y devuelve un objeto
`{ isr, subsidio, baseMensual, renglon }`, no un numero.

Y `npx jest isr-2027` **tambien casaba con otra suite**: `lisr-2027.test.ts`, de
contabilidad, que tiene 26 pruebas y pasa. Jest informaba
`Test Suites: 1 failed, 1 passed` y `Tests: 26 passed`, pero yo solo miraba el
renglon de `Tests:` — que contaba las de la OTRA suite.

Dos coincidencias desafortunadas a la vez: un patron de nombre demasiado
laxo, y un contador que sumaba lo que no era. El resultado es el peor posible:
**una suite que no existe informando que todo esta bien**.

`npx tsc --noEmit` no lo atrapo porque el tsconfig del backend no compila los
archivos de prueba.

**Intentos fallidos.**

1. *Repetir los sabotajes con mas cuidado.* Mismo resultado, claro.
2. *Comprobar que el sabotaje llego al disco* (ERRORES #131). Habia llegado:
   `grep` lo confirmaba. La comprobacion era correcta y no bastaba, porque el
   problema no estaba del lado del sabotaje sino del lado de la prueba.

Lo que destapo el fallo fue mirar la salida **completa** de jest en vez del
renglon de `Tests:`: ahi estaba el `1 failed` y el error de TypeScript.

**La solucion.**

1. Corregir la firma.
2. **Correr los sabotajes contra la RUTA EXACTA**, `npx jest
   src/modules/nomina/isr-2027.test.ts`, no contra un patron.
3. Y antes de empezar a sabotear, comprobar que la suite dice
   `Test Suites: 1 passed, 1 total` — **una**, no dos.

Despues de eso, de siete sabotajes cayeron cinco. Los dos que no:

   · **S2** (`unshift` → `push`) no era un sabotaje valido: el bloque estaba
     antes que todos los demas avisos, asi que las dos formas dejaban el aviso
     primero. Se movio el bloque al final, que es donde el `unshift` significa
     algo, y entonces el sabotaje tumba.
   · **S4** (perder la marca en `cargar()`) no lo cubria nada: las pruebas
     construyen el `Ejercicio` a mano y nunca pasan por `cargar()`. Se anadio un
     ensayo contra Postgres, y ahi si cae (ERRORES #136 otra vez).

**La leccion.** `Tests: N passed` no dice que **tus** pruebas pasaron: dice que
pasaron N pruebas de las suites que casaron con el patron. Antes de confiar en
una suite nueva hay que verla fallar al menos una vez — y confirmar que lo que
corre es una sola suite, la tuya. Un sabotaje que no tumba nada tiene tres
explicaciones, y «la prueba esta mal» es solo la segunda: la primera es **«la
prueba no se ejecuto»**.

---

## 144. El kiosco facial: «the highest priority backend 'wasm' has not yet been initialized»

**Sintoma.** Al dar de alta un usuario nuevo de kiosco, el checador facial
reventaba con:

> The highest priority backend 'wasm' has not yet been initialized. Make sure to
> await tf.ready() or await tf.setBackend() before calling other methods

**Por que pasaba.** `frontend/src/utils/faceApi.ts` cargaba la libreria y los
modelos y se ponia a detectar caras **sin esperar a que TensorFlow.js arrancara
ningun backend**. El bundle de @vladmandic/face-api trae TF.js 4.22 con TRES
backends registrados: `cpu`, `webgl` y `wasm`.

El detalle que lo explica todo: **`webgl` y `wasm` tienen LA MISMA prioridad
(2)**. `webgl` gana el desempate solo mientras exista. En un equipo sin WebGL
—tablet vieja, aceleracion por hardware apagada, driver vetado por Chrome— gana
`wasm`, que arranca de forma ASINCRONA porque tiene que bajar y compilar un
binario. Tocar TF antes de que termine es exactamente lo que dice el mensaje.

Por eso **no se habia visto antes**: en los equipos con WebGL el backend queda
listo enseguida y el fallo no aparece. Solo se da en los equipos mas modestos,
que son justo los que se usan de kiosco.

**Lo que ademas estaba roto y no se veia.** Sin binarios locales, TF pedia el
`.wasm` a `/vendor/tfjs-backend-wasm-simd.wasm`, donde no esta. El SPA responde
el index.html con **status 200**, asi que no hay 404 que delate nada: TF intenta
instanciar HTML como WebAssembly (`expected magic word 00 61 73 6d, found 3c 21
64 6f` — o sea `<!do`), falla, y **cae a CPU en silencio**. Medido en este
proyecto: CPU tarda **~455 ms por cuadro contra ~33 ms de WebGL, 18 veces mas**,
y eso en un equipo de escritorio. En una tablet seria un kiosco aparentemente
colgado.

**Intentos fallidos.**

1. *Poner `[LOCAL, CDN]` como lista de rutas y probar una tras otra.* Parecia lo
   coherente con el self-host ya existente. **No funciona**: TF descarta el
   backend en cuanto su inicializacion falla una vez («Initialization of backend
   wasm failed»), asi que el segundo `setBackend('wasm')` devuelve false sin
   volver a intentar. Se verifico en el navegador: acababa en CPU igualmente.
   Solucion: **decidir la ruta ANTES de gastar el unico intento** mirando si el
   archivo local esta de verdad.

**La solucion.** `prepararBackend()` elige el backend a proposito y espera:

   1. **WebGL** — no hay nada que bajar, ya viene en el navegador.
   2. **WASM** con los binarios del mismo origen, y el CDN de respaldo con la
      version EXACTA que pide el bundle (`tf.version_wasm`): un binario de otra
      version no casa con el JS que lo carga. Medido: **26-32 ms por cuadro, a
      la par de WebGL**.
   3. **CPU** como ultimo recurso, con un `console.warn` que lo dice — un kiosco
      lento es mejor que uno que no abre, pero hay que poder diagnosticarlo.

Y siempre `await tf.ready()` antes de tocar nada.

Para distinguir el 404 disfrazado se mira el **content-type**: un `text/html`
donde se esperaba un `.wasm` es que no esta. Si ni se puede preguntar (red
caida, proxy que rechaza el HEAD) se intenta igual: mejor un intento de mas que
descartar el camino rapido por las buenas.

**La herramienta que quedo.** `frontend/public/diagnostico-checador.html`, que se
abre EN EL KIOSCO y dice en treinta segundos que acelerador usa, cuantos ms
tarda por cara, si los archivos estan servidos y QUE HACER si va lento. No
necesita iniciar sesion, no toca la camara y funciona aunque el kiosco no cargue
—el reconocimiento corre en el equipo, asi que desde Render no se puede ver
nada—.

**La leccion.** Cuando una libreria elige algo «automaticamente», conviene
preguntarle QUE eligio y por que. Dos backends con la misma prioridad son un
empate que se rompe segun el equipo: en el del programador gana uno y en el del
cliente gana otro, y el codigo parece correcto en las dos lecturas. Lo mismo
vale para el `catch` que degrada en silencio: aqui TF hacia lo razonable —seguir
en CPU antes que morir— y por eso nadie se entero de que el kiosco iba 18 veces
mas lento de lo que podia.

---

## 145. El service worker guardaba el index.html bajo la URL de un binario

**Sintoma.** Tras subir los `.wasm` a `public/vendor/` y comprobar con `HEAD`
que el servidor los daba bien (`200 application/wasm`), el checador **seguia
cayendo a CPU**. La consola decia lo de siempre:

> expected magic word 00 61 73 6d, found 3c 21 64 6f

`3c 21 64 6f` es `<!do`: seguia recibiendo el index.html.

**La pista que lo resolvio.** La misma URL daba cosas distintas segun como se
pidiera:

| peticion | respuesta |
|---|---|
| `fetch(u)` | 4,450 bytes de `text/html` |
| `fetch(u, {cache:'reload'})` | 4,450 bytes de `text/html` |
| `fetch(u + '?v=' + Date.now())` | **424,594 bytes de `application/wasm`** |

Que `cache: 'reload'` no cambiara nada descarta la cache del navegador: eso
fuerza a revalidar contra el servidor. Pero una query distinta si funcionaba. Lo
unico que distingue dos URL asi y se salta el `reload` es un **service worker**.

**La causa.** `public/sw.js` guardaba toda respuesta con `r.ok`:

```js
if (r.ok) { const c = r.clone(); caches.open(CACHE).then((k) => k.put(req, c)); }
```

Y **`r.ok` es true para el index.html**, porque el SPA responde 200 a cualquier
ruta que no exista. Asi que pedir un archivo que todavia no estaba subido
—exactamente lo que pasaba con `/vendor/tfjs-backend-wasm-simd.wasm`— guardaba
el index.html BAJO ESA URL.

Y esa rama es **cache-first**: el equipo sirve lo guardado y no vuelve a
preguntar. **El veneno es permanente.** No se cura recargando, ni con Ctrl+F5,
ni subiendo el archivo de verdad.

Es el mismo «404 disfrazado de 200» de ERRORES #144, pero convertido en
persistente. El de #144 se arreglaba solo al recargar; este no.

**Lo que lo hacia grave.** Los kioscos en produccion YA estaban envenenados: con
el codigo viejo, TensorFlow pedia el `.wasm` por omision, recibia el index.html
y el service worker lo guardaba. Desplegar los binarios **no habria arreglado
nada en esos equipos**.

**La solucion, en dos mitades —hacen falta las dos—.**

1. **No guardar lo que no es.** Se mira el content-type antes de guardar: un
   `text/html` donde se pidio un binario se devuelve (para no cambiar lo que ve
   quien lo pidio) pero no se queda. Ante la duda se guarda: un falso negativo
   solo cuesta volver a bajar el archivo, un falso positivo deja el equipo
   envenenado.

2. **Subir `CACHE` a `gdm-nexo-v3`.** Es lo UNICO que limpia los equipos que ya
   tienen el index.html guardado como si fuera un binario. Sin esto, el arreglo
   no llega a los kioscos que mas lo necesitan: el codigo nuevo seria correcto y
   el equipo seguiria sirviendo veneno de su cache.

**Verificado en el navegador**, partiendo de un kiosco envenenado de verdad:

   · cache `gdm-nexo-v2` con 4,450 bytes de `text/html` bajo la URL del `.wasm`;
   · tras `registration.update()` la cache envenenada **desaparece**;
   · recarga limpia → backend **wasm**, 27-29 ms por cara, **cero peticiones al
     CDN**, y el service worker guarda 424,594 bytes de `application/wasm`;
   · y la guardia falsificada: pedir `/vendor/archivo-que-no-existe.wasm`
     devuelve el index.html y **no se guarda**, mientras el binario legitimo si.

**La leccion.** Un `if (r.ok)` antes de escribir en una cache permanente es una
decision mas seria de lo que parece: `ok` solo dice que el servidor contesto
algo, no que contestara LO QUE SE PIDIO. En un SPA, donde cualquier ruta
desconocida devuelve 200 con el index.html, esa distincion es justo la que
importa. Y cuando se envenena una cache cache-first, el fallo deja de estar en
el servidor y pasa a estar dentro de cada equipo, uno por uno.

---

## 146. El kiosco no se podia cerrar: la auto-entrada no tenia interruptor

**Sintoma.** «Quiero cerrar el aplicativo pero no deja.»

**Por que pasaba.** El checador tiene una AUTO-ENTRADA opcional —la casilla
«entrar solo en este equipo» del login— que guarda la credencial en
`localStorage` para que la tableta del kiosco abra sola. `App.tsx` la lee al
arrancar y entra sin preguntar.

El problema es que **no habia forma de apagarla**. `borrarKiosco()` se llamaba
en tres sitios y ninguno alcanzable:

  · `App.tsx`, sólo si la credencial deja de servir;
  · `Login.tsx`, sólo al entrar desmarcando la casilla.

Y para llegar al login hay que cerrar sesion... pero al recargar, la
auto-entrada se adelanta y vuelve a entrar. **`logout()` tampoco la tocaba**:
limpia `user/token/refreshToken` y `clearSession()`, que sólo borra
sessionStorage. La credencial del kiosco vive en localStorage y sobrevive.

Resultado: un callejon sin salida. Cerrar la aplicacion no servia, cerrar sesion
no servia, y la unica forma de reconfigurar la tableta era borrar los datos del
navegador.

El boton «Salir» que ya existia (ERRORES anteriores, heuristica #3 de Nielsen)
sólo navegaba a otra pantalla: resolvia quedarse atrapado DENTRO de la pantalla,
no quedarse atrapado dentro del equipo.

**La solucion.** Cuando el equipo tiene auto-entrada, la confirmacion de salida
ofrece ademas **«Salir y desconectar este equipo»**: borra la credencial
guardada, olvida que kiosco es y cierra sesion. Deja el equipo como recien
instalado.

Va dentro de la confirmacion y con su consecuencia escrita —«Olvida la
contraseña guardada y qué kiosco es. Habrá que volver a entrar a mano»— porque
en un kiosco que funciona bien no se pulsa por gusto. Y **sólo aparece si este
equipo entra solo**: donde «salir» ya es salir de verdad, ofrecerlo seria ruido.

**Verificado en el navegador**, montando el componente aislado: con
auto-entrada salen las tres opciones y pulsar desconectar deja `checador-auto` y
`checador-kiosco-sel` en null; sin auto-entrada, el dialogo sólo trae «Sí,
salir» y «Seguir aquí».

**La leccion.** Toda comodidad que se activa con una casilla necesita un
interruptor para apagarla, y ese interruptor tiene que vivir DONDE la comodidad
actua. Aqui el de encender estaba en el login y el de apagar tambien — pero la
propia comodidad impedia volver al login. Una puerta que sólo abre desde fuera.

---

## 147. «El segundo kiosco marca el nombre del primero»

**Sintoma.** El usuario dio de alta un segundo kiosco con usuario y contraseña
distintos, y el aparato 2 seguia mostrando «Kiosko 1».

**Por que pasaba.** No era un fallo: eran dos cosas distintas que se parecen.

  · **El kiosco** es un centro de trabajo del catalogo (`checador_kioscos`), con
    nombre y ubicacion. Se da de alta en Checador → pestaña «Kioscos».
  · **Que kiosco es ESTE aparato** se elige en el propio aparato y se guarda en
    su `localStorage` (`checador-kiosco-sel`).
  · **El usuario y la contraseña** son con que cuenta entra el equipo. **No
    deciden nada sobre que kiosco es.**

Crear un usuario nuevo para el segundo equipo no crea un kiosco nuevo ni cambia
el que el aparato tiene elegido. Es una suposicion razonable —en casi todo lo
demas del sistema la cuenta define el contexto— y nada en pantalla la desmentia.

**La solucion, que es de redaccion.** El indicador decia sólo «Kiosko 1 ·
cambiar» en gris pequeño; ahora dice **«Este equipo: Kiosko 1 · cambiar»**, con
44 px de alto (objetivo tactil WCAG 2.2 AA) y «cambiar» en azul subrayado, que
es como se ve algo que se puede tocar. Esas dos palabras, «este equipo», son
todo el arreglo.

Y el selector añade la frase que faltaba: «Lo elige cada equipo por separado, no
la cuenta con la que entras. ¿No está el de este sitio? Se da de alta en
Checador → Kioscos.» Dice las dos cosas que hacen falta: que no depende del
usuario, y donde se arregla si falta.

**La leccion.** Cuando alguien reporta que algo «no funciona» y el codigo esta
bien, lo que fallo fue lo que la pantalla deja suponer. Aqui el sistema hacia
exactamente lo que debia y la queja era legitima igual: un texto que no desmiente
una suposicion razonable es un defecto, y se arregla escribiendo, no depurando.

## 148. Del buzon del SAT solo se leia la PRIMERA pagina

**Sintoma.** Ninguno visible, que es lo peor del caso: la pantalla del buzon
mostraba una lista que parecia completa. No habia error, ni aviso, ni hueco.

**Por que pasaba.** `notificacionesfiel` responde paginado —el contrato publica
`totalPaginas`, `paginaActual` y `registrosPorPagina`— y el codigo hacia una
sola llamada y se quedaba con lo que viniera. Con un buzon que cabia en una
pagina nadie lo notaba; con uno que no, las notificaciones de la pagina 2 en
adelante no existian para el sistema. **Una notificacion que no se ve es un
plazo que corre sin que nadie lo sepa.**

**La parte incomoda.** El contrato **no publica como pedir la pagina 2**. Lo
unico que ofrece es `requestId`, descrito como «ID de sesion con el SAT, si no
va, se iniciara una nueva sesion». O sea: repetir la llamada con el mismo
`requestId` continua donde se quedo.

**Solucion.** `notificacionesTodas()` recorre las paginas repitiendo la llamada
con el `requestId` que devolvio la anterior. Y como eso es una deduccion y no
un dato publicado, **no se da por hecho**: hay tres guardias.

  · Si `paginaActual` no avanza entre vueltas, para y devuelve un aviso. Sin
    esto, un proveedor que ignorara `requestId` devolveria la pagina 1 para
    siempre: bucle infinito y los mismos registros guardados N veces.
  · Si una pagina intermedia viene vacia, para y avisa.
  · Tope duro de paginas, y lo que no entre queda para el repaso siguiente.

Devolver un aviso en vez de lanzar es deliberado: media lista es mejor que
ninguna, **pero la pantalla tiene que poder decir que esta incompleta** en vez
de aparentar que eso es todo lo que hay.

**Intento fallido.** El primer sabotaje de la guardia no se pudo ni aplicar:
las cadenas que buscaba llevaban tilde en el archivo real (`no avanzó`,
`la última`) y las escribi sin ella. Tres sabotajes salieron «NO SE PUDO
APLICAR» y los tome por un problema del codigo antes de mirar mi propio script.

**Sin verificar contra el SAT real.** Que `requestId` haga avanzar la pagina
esta probado contra un proveedor simulado, no contra el portal. Si resulta que
no avanza, la guardia lo detecta y lo dice en el log del cron; no se corrompe
nada. Queda apuntado en PENDIENTES.

## 149. «Test Suites: 1 passed» con un lector de salida roto

**Sintoma.** La tanda de sabotajes informo «TUMBA» en los 7 que si se aplicaron.
Parecia una victoria.

**Por que estaba mal.** El lector capturaba la salida de jest con la
codificacion por omision de Windows (cp1252) y reventaba con el primer acento:
`UnicodeDecodeError`. Mi parser no encontraba la linea «Test Suites», devolvia
`'??? '`, y como esa cadena **no contiene** `1 passed, 1 total`, la daba por
caida. **Todos los «TUMBA» eran ciegos**: habrian dicho lo mismo si el sabotaje
no hubiera cambiado nada.

**Solucion.** `encoding='utf-8', errors='replace'` al capturar, y una rama
explicita: si la salida no se puede leer, se dice `NO SE PUDO LEER` y cuenta
como fallo, nunca como exito. Un resultado ilegible no es un resultado bueno.

**La leccion, que es la de #131 un paso mas atras.** No basta con que el
sabotaje tumbe la prueba: hay que comprobar que **el que mira sabe mirar**. Una
tanda de sabotajes es codigo, y como todo codigo puede estar rota de un modo
que siempre contesta que si.

## 150. Un PDF se corrompia al hacer checkout, y la comprobacion no lo vio

**Sintoma.** Ninguno al commitear. Solo una advertencia de git que parecia
rutina: «LF will be replaced by CRLF the next time Git touches it», sobre
`docs/Guia_Registro_Jornada_2027.pdf`.

**La comprobacion que NO valia.** Se comparo el blob guardado contra el archivo
en disco con `git cat-file -p HEAD:... | cmp`. Salieron identicos, 13,538 bytes
los dos, y se dio la advertencia por infundada.

Era insuficiente, y de un modo que da para aprender: **el archivo entra bien y
sale mal**. `cat-file` lee el blob crudo, sin aplicar los filtros de salida. La
conversion no ocurre al guardar, ocurre al materializar el archivo. Comparar el
blob con el disco responde «¿se guardo bien?», que no era la pregunta.

**Lo que si lo demostro.** Borrar el archivo y dejar que git lo rehiciera:

    rm docs/Guia_Registro_Jornada_2027.pdf
    git checkout -- docs/Guia_Registro_Jornada_2027.pdf

Paso de 13,538 a **13,675 bytes**: exactamente 137 bytes de mas, que son sus
137 LF convertidos en CRLF. `pdftotext` sobre el resultado daba «Illegal
character <4c> in hex string» y extraia 9,679 caracteres en vez de 12,080.
Roto de verdad, no en teoria.

**Por que ese PDF y no los otros ocho del repositorio.** Git decide si un
archivo es binario buscando un byte NUL en los primeros 8,000. Los PDF de otras
herramientas tienen NUL ahi; el que genero reportlab tenia **cero**, asi que
git lo clasifico como texto. Con `core.autocrlf=true` —lo que hay en este
equipo— eso basta para destruirlo en el siguiente checkout.

**Solucion.** Un `.gitattributes` en la raiz que marca `binary` por extension:
pdf, docx, xlsx, png, wasm, gz, fuentes, comprimidos, certificados y demas.
`*.svg` se deja fuera a proposito —es XML, o sea texto, y conviene que tenga
diff—. Tambien `*.sh text eol=lf`, para el dia que haya scripts que corran en
el Web Shell de Render.

**Comprobado despues.** La misma secuencia que lo rompio ahora devuelve 13,538
bytes y 0 CR, y `pdftotext` no da ni un error de sintaxis. Los 23 binarios
versionados se compararon uno a uno contra su blob: los 23 intactos. Y
`text=auto` no provoca una renormalizacion masiva porque no habia **ningun**
archivo con CRLF en el indice (se comprobo antes de añadirlo, que es el orden
correcto: primero medir el alcance, despues escribir la regla).

**La leccion.** Una advertencia de una herramienta no se descarta con una
comprobacion que responde otra pregunta. Si git avisa de que va a tocar un
archivo, la forma de saberlo es **dejar que lo toque** y mirar el resultado.

---

## 151. El concepto de las tarjetas Plata llegaba sucio a la conciliacion

**Sintoma.** Los movimientos de un estado de Banco Plata se leian bien —cuadraban
los totales, el saldo y el periodo—, pero el concepto salia asi:

    Transferencia + 30.00 MXN 1.00
    PAY PAL*ABASTEO + 14,225.00 MXN 1.00

**Causa.** Plata mete `±montoOrigen MONEDA tipoDeCambio` ENTRE la descripcion y
el importe en MXN. El parser tenia una limpieza para quitarlo, pero su patron
exigia el signo **pegado** al numero:

    /[+\-−–][\d,]+\.\d{2}\s*MXN\s*[\d.]+\s*$/

y PDFium —el motor que de verdad lee el PDF en produccion— entrega
`Transferencia + 30.00 MXN 1.00`, con espacio. El patron no casaba **nunca**, asi
que la limpieza no limpiaba nada y nadie lo noto: el importe salia bien y el
cuadre tambien. Solo el texto estaba mal, y el texto es con lo que se busca el
RFC y se empareja el CFDI.

Ademas solo contemplaba `MXN`: una compra en dolares tampoco se limpiaba.

**Arreglo.** Espacio opcional tras el signo y cualquier codigo de moneda de tres
letras. Y la moneda de origen **no se tira** cuando dice algo: si no fue en pesos
o el tipo de cambio no es 1, se deja legible al final —`SERVICIO EN LINEA (10.00
USD @ 18.50)`—, porque una compra en dolares hay que poder reconocerla.

**La leccion, que es la de siempre con otra cara.** La limpieza se escribio
contra el texto de una herramienta y el sistema corre con otra. `pdftotext
-layout` y PDFium no entregan el mismo texto del mismo PDF: en esta misma tabla,
`pdftotext` ademas **desalinea las descripciones** y las pega a la fila de
arriba, lo que habria hecho intercambiar los dos conceptos. La fixture de la
prueba (`extractor-plata-tarjeta.test.ts`) imita a PDFium a proposito, y lo dice
en su cabecera.

---

## 152. Un mock que contestaba `undefined` donde el servicio devuelve un objeto

**Sintoma.** Al hacer que `guardarDocumento` devolviera el texto que acababa de
guardar —para que el llamador no volviera a preguntarlo a la base—, siete
pruebas de `buzon-sync.test.ts` reventaron con:

    TypeError: Cannot read properties of undefined (reading 'texto')

**Causa.** El mock del modulo era `guardarDocumento: jest.fn()`, que resuelve a
`undefined`. Mientras la funcion de verdad devolvia `void` daba igual; en cuanto
devolvio un objeto, el mock dejo de parecerse a lo que imita.

**La tentacion que se rechazo.** Blindar el codigo:

    const guardado = await guardarDocumento(...) || { texto: null, origen: null };

Eso habria puesto las pruebas en verde escondiendo el contrato: el `|| {...}`
existiria solo para que un mock mal hecho no reviente, y el dia que la funcion
de verdad devolviera `undefined` nadie se enteraria.

**Arreglo.** Ajustar el mock a la firma real, con el valor por omision en el
`beforeEach` (donde se hace `mockReset()`). Habia ademas una linea posterior,
`m.guardarDoc.mockResolvedValue(undefined)`, que pisaba el valor nuevo: se quito.

**Leccion.** Cuando una funcion cambia de firma, el mock es parte de la firma.
Un mock que no se parece al original no prueba el codigo: lo hace fallar —o
pasar— por razones que en produccion no existen.

---

## 153. La tanda de sabotajes decia «NO COMPILA» de todos, por `Snapshots: 0 total`

**Sintoma.** La tanda de sabotajes del buzon marco los seis primeros como
**NO COMPILA** —es decir, «este sabotaje no prueba nada»— aunque la salida de
jest que ella misma imprimia decia `Tests: 1 failed, 10 passed, 11 total`, que
es exactamente lo que se buscaba.

**Causa.** El detector buscaba `"0 total"` para distinguir una suite que no
llego a correr. Pero jest imprime **siempre**:

    Snapshots:   0 total

asi que la condicion era cierta en todas las corridas. La comprobacion se habia
escrito `if "0 total" in det or "0 total" in sal`, y ese `or ... in sal` miraba
la salida entera en vez de la linea de `Tests:`.

**Arreglo.** Mirar solo la linea de `Tests:`. Y de paso: un ensayo que revienta
con codigo de salida distinto de cero TAMBIEN es deteccion —el sabotaje se noto—,
asi que cuenta como TUMBA y no como ilegible.

**Y volvio a pasar, con otra cara.** Al añadir tres sabotajes mas, la tanda
marco otra vez NO COMPILA en todos. El arreglo de arriba era correcto y seguia
puesto; lo que fallaba era otra subcadena:

    Tests:  1 failed, 19 passed, 20 total
                                 ^^^^^^^^
                                 «20 total» CONTIENE «0 total»

La prueba que antes decia `11 total` ahora decia `20 total`, y basto eso. El
arreglo definitivo es exigir el numero completo con una expresion regular
—`Tests:\s+0 total`— en vez de buscar una subcadena.

**Leccion de las dos veces juntas.** Buscar subcadenas dentro de texto con
numeros es una trampa: `"0 total"` aparece en `Snapshots: 0 total`, en
`10 total`, en `20 total` y en `100 total`. Cuando lo que se compara es una
cifra, se compara la cifra, no un trozo de la linea donde sale.

**Leccion (hermana de la #149).** Es la segunda vez que el lector de una tanda de
sabotajes esta roto. La diferencia con la #149 es el sentido del error: alli
decia «tumba» de todo —y habria dejado pasar una prueba inutil—; aqui decia «no
vale» de todo, que es ruidoso pero inofensivo. Las dos veces el fallo estuvo en
**el que mira**, no en lo mirado, y las dos veces se encontro leyendo con calma
la salida cruda en vez de creerle al resumen.

---

## 154. Lo que la prueba no cubria: el acto administrativo

**Sintoma.** Ninguno visible. Lo encontro un sabotaje: cambiar

    { titulo: 'ACTO ADMINISTRATIVO', base64: doc.acto },

por `base64: null` —es decir, dejar de leer el documento que dice QUE te
requieren y de cuanto— **no tumbaba ninguna prueba**.

**Por que importa.** Una notificacion del SAT puede traer tres documentos: la
notificacion, el acto y el acuse. El codigo ya los leia los tres y el comentario
explicaba por que, pero no habia nada que lo sostuviera: cualquier refactor que
se quedara con el primero habria pasado en verde.

**Arreglo.** `textoDeLosDocumentos` se exporto y tiene cuatro pruebas: que lee
los tres, que lee el acto aunque el SAT no mande la notificacion, que con uno
solo no pone separadores, y que sin ninguno no inventa texto.

**Leccion.** Esto es ERRORES #131 cobrandose una pieza: si el sabotaje no tumba
nada, no es que el codigo este mal —estaba bien— es que **la regla no estaba
probada**, y una regla sin prueba es una regla que el proximo cambio puede
romper sin que nadie se entere.

---

## 155. «Leido: false» se leia como «no se puede leer»

**Sintoma.** Lo reporto quien usa la pantalla, señalando el renglon con un
resaltador: la ficha de un comunicado decia

    Leido: false
    Fecha de descarga: 17/12/2026
    El proveedor pudo bajar el documento: false

y la pregunta fue «dice que no lo puedes leer, ¿que necesitas para leerlo?».

**Causa.** `esLeido` es el estado de la bandeja —si YA LO ABRISTE, como un
correo sin abrir—, no si el documento se puede leer. Pero puesto ahi, entre
campos de contenido y con un `false` al lado, no dice eso: dice otra cosa. Y
las otras dos lineas eran telemetria de NUESTRA descarga repetida en jerga, que
el aviso ambar de abajo ya explicaba en castellano.

El fallo no fue del campo. Fue de **mezclar dos cosas distintas en el mismo
sitio**: lo que el SAT dijo DEL ACTO, y como nos fue a nosotros intentando
bajarlo. Juntas, la segunda contamina a la primera.

**Arreglo.**

- `ES_TELEMETRIA` saca de la ficha `esLeido`, `descargaExitosa`,
  `fechaDescarga`, `errorDescarga` y companeros. La ficha es lo que mando el
  SAT; lo demas ya tiene su sitio.
- Los booleanos se dicen en castellano: «Si»/«No», nunca `true`/`false`.
- Los rotulos generados bajan las mayusculas de en medio —«Requiere acuse», no
  «Requiere Acuse»—, con las siglas (RFC, SAT, CFDI…) a salvo.
- Y la ficha termina diciendo DONDE si esta el texto: el buzon tributario. En
  un comunicado añade que muchas invitaciones no llevan documento y que el
  asunto ES el aviso, porque eso es lo que de verdad resuelve la duda.

De seis renglones, tres eran ruido. Quedan tres y una salida.

**Leccion.** Un volcado de campos no es una pantalla. Cuando se enseña «todo lo
que vino» sin separar que es contenido y que es diagnostico, el lector tiene que
adivinar cual es cual —y a veces adivina mal, en la direccion mas cara: creer
que el sistema no puede hacer algo que si hace.

---

## 156. Codigo muerto que fingia una via que no existe

**Sintoma.** Preguntado por que no se lee el contenido de un comunicado, revise
el contrato de SatGo entero en vez de seguir deduciendo. Aparecio esto en
`satgo.consultas.service.ts`:

    /* Los nombres salen del esquema del proveedor, no de adivinar: ver
     * `satgo-campos.ts`. El PDF de un comunicado es `fileContent`. */
    const archivos = documentosDeComunicado(c);
    const base64 = archivos.length ? archivos[0].base64 : null;
    const texto = c.texto || c.cuerpo || c.mensaje || c.descripcion || c.Texto || null;

Tres lineas debajo de un comentario que dice «no de adivinar», cinco nombres
adivinados. **Ninguno de los cinco existe.**

**Lo que dice el contrato** (42 rutas, todos los esquemas, 17/12/2026):

- `ComunicadoFile` tiene diez campos: id, titulo, fechaComunicado, enlace,
  fileContent, fileName, fechaDescarga, descargaExitosa, errorDescarga, esLeido.
- `NotificacionRow` tiene trece, y tampoco hay cuerpo de texto.
- En TODO el contrato, los unicos campos llamados texto/cuerpo/mensaje/
  descripcion pertenecen a OcQr, PeticionesPendientes y Repse. Nada del buzon.

El contenido del buzon viaja SOLO como PDF. Si el PDF no viene, por este
proveedor no hay contenido que pedir.

**Lo que el codigo muerto causaba.**

- `notaDeDescarga` podia decir «El SAT mando el texto del comunicado, sin PDF
  adjunto» — un mensaje inalcanzable, que insinuaba una via inexistente.
- En notificaciones, la cadena `r.descripcion || r.mensaje || r.texto ||
  r.autoridad` acababa SIEMPRE en el cuarto: la autoridad, etiquetada como si
  fuera el cuerpo del acto.
- Y una prueba verde encima: pasaba `texto: 'Texto del comunicado'` y
  comprobaba el mensaje inalcanzable. Verde, cubriendo una fantasia.

**Arreglo.** Las dos cadenas a `null` con el contrato citado y fechado al lado,
la rama inalcanzable fuera, y la prueba reescrita sobre un caso que si ocurre:
descarga BIEN y aun asi sin PDF, que no debe culpar al proveedor ni ofrecer un
reintento inutil.

**Leccion.** Adivinar nombres de campo (#142) no solo falla al leer: **miente al
leerse**. Una cadena de `||` con cinco candidatos parece cobertura defensiva y
es lo contrario — tapa el hueco a la vista, sobrevive a las revisiones porque
«no hace daño», y manda a quien lee el codigo la señal de que ese dato a veces
llega. Si un campo no esta en el contrato, no se pone «por si acaso»: se pone
`null` y se escribe al lado por que.

---

## 157. El cron NUNCA bajo el contenido de los comunicados

**Sintoma.** Un comunicado del buzon no se podia leer. La pantalla decia «El
proveedor no pudo bajar el documento del SAT y no dijo por que», y yo llegue a
explicar al usuario que el SAT no tenia ese documento. **No era cierto.**

Lo destapo el usuario mandando una captura de la documentacion publica del
proveedor, despues de que yo diera dos explicaciones equivocadas.

**Causa, en dos piezas.**

1. **El repaso semanal excluia los comunicados a proposito:**

       AND clase IN ('notificacion','requerimiento')

   Con un comentario que lo justificaba: «COMUNICADOS: no. Son los mas
   numerosos y casi siempre informativos... bajar su PDF seria la mayor parte
   del peso a cambio de lo que menos importa». Razonable sobre el papel, y
   contrario a lo que el usuario habia pedido DOS VECES, con esas palabras:
   «el contenido total de los comunicados» y «lo mismo el contenido de los
   comunicados». El contenido nunca se bajaba, en silencio.

2. **El listado pide `descargar:false`**, que segun la documentacion del
   proveedor «solo devuelve el titulo». Su respuesta trae entonces
   `descargaExitosa:false` —claro: no se pidio descargar nada— y eso quedaba
   guardado en `datos` y se enseñaba en pantalla. Un «false» que solo significa
   «no se pidio» se leia como «fallo» o como «el SAT no lo tiene».

**Por que no salto ninguna alarma.** Las dos piezas se tapaban entre si: la
primera hacia que no hubiera documento, la segunda daba una explicacion
plausible de por que no lo habia. Ninguna prueba cubria «los comunicados
tambien se bajan», porque la decision de excluirlos estaba tomada y
documentada.

**Arreglo.**

- `bajarComunicadosPendientes`: los comunicados entran en el repaso, con su
  propia via. `comunicadosfiel` con `descargar:true` trae el lote ENTERO con
  sus PDF en UNA llamada, asi que el coste es una peticion, no cuarenta.
- La telemetria de la descarga (`esLeido`, `descargaExitosa`, `fechaDescarga`)
  sale de la ficha y de la tabla de la pantalla. Ver #155.
- Un fallo bajando comunicados no tumba la corrida: las notificaciones son lo
  que corre plazo.

**Tres cosas que aprendi al probarlo**, todas de sabotajes que NO tumbaron:

- **Una prueba sobre el TEXTO del SQL no prueba la consulta.** Colar un
  `AND false` en el WHERE deja el texto intacto y devuelve cero filas siempre.
  La regla se movio al ensayo contra Postgres, que es quien ejecuta (#136).
- **Dos copias del mismo try/catch son dos caminos**, y una prueba que recorre
  uno deja el otro sin cubrir. El sabotaje que quitaba la proteccion de errores
  paso inadvertido por eso. Se refactorizo a un solo sitio.
- **Un mock que no distingue lo que la base distingue no esta imitando a la
  base.** El de `buzon-descarga.test.ts` devolvia las mismas filas a la
  consulta de notificaciones y a la de comunicados, y un requerimiento
  pendiente contaba ademas como comunicado pendiente.

**Leccion.** Una optimizacion razonable —«esto pesa mucho y vale poco»— puede
borrar en silencio justo lo que se pidio. Cuando se decide NO hacer algo que el
usuario nombro, no basta con comentar por que: hay que decirselo. El comentario
lo lee quien toca el codigo; el usuario se queda esperando una funcion que cree
que tiene.

---

## 158. El requestId viaja en DOS sitios y solo mirabamos uno

**Sintoma.** El aviso «No se pudo pasar de la pagina 1 de N» salia en las
pruebas y en el log, y se tomaba como un capricho del proveedor. Y los
comunicados volvian con `descargaExitosa:false` sin motivo.

Lo destapo la coleccion Postman oficial que mando el usuario, donde la
descripcion del parametro dice, con todas sus letras:

    requestId: "Valor del response header X-RequestId de la primer llamada"

Y en el texto de ayuda, otra vez: «la podras obtener de los **encabezados de la
respuesta**».

**Causa.** Se leia del CUERPO:

    if (res?.requestId) requestId = String(res.requestId);

Y peor: `postFiel` devolvia unicamente `r.data`, asi que el encabezado **ni
siquiera llegaba** a quien lo buscaba. `res.requestId` era `undefined` siempre.

**Por que importa tanto.** El `requestId` ES la sesion con el portal del SAT.
El propio contrato lo dice: «si no va, se iniciara una nueva sesion con el
SAT». Sin el:

1. **La paginacion no avanza.** El portal no acepta «dame la pagina N»: se
   avanza repitiendo la llamada con el mismo `requestId`. Sin el vuelve
   siempre la pagina 1, y el guardia paraba —bien— avisando de que no se pudo
   pasar. El aviso llevaba semanas diciendo exactamente lo que pasaba.
2. **El SAT puede bloquear.** El proveedor advierte que reabrir sesion una y
   otra vez puede hacer que «el SAT te bloquee temporalmente». Un portal que
   bloquea es un proveedor que devuelve `descargaExitosa:false` sin decir por
   que: el sintoma por el que empezo todo esto.

**Y la prueba daba la razon al error.** `buzon-paginas.test.ts` construia la
respuesta poniendo `requestId` en `data`, que es donde el codigo lo buscaba.
Las dos mitades del error se confirmaban entre si: verde aqui, pagina 1 para
siempre en produccion. Es la #142 otra vez, con un agravante: no basta con
acertar el NOMBRE del campo, hay que acertar DONDE viaja.

**Arreglo.**

- `postFielConMeta` devuelve datos y `requestId`, leyendo `x-requestid` del
  encabezado y aceptando el cuerpo como respaldo.
- La paginacion usa ese valor.
- La fixture de la prueba pone el id en el ENCABEZADO, como el proveedor.
- De paso: el guardia del cursor corria DESPUES de acumular, asi que la pagina
  repetida entraba en la lista antes de pararse. Ahora corre antes. Lo tapaba
  que mas adelante las filas se indexan por `rowKey` y el duplicado se pisaba
  solo.

**CORRECCION, el mismo dia.** Lo de arriba se escribio con la documentacion en
la mano y era demasiado tajante. Horas despues, el cliente de REFERENCIA que
publica el propio proveedor
(github.com/hebertpena88/sat-go-cliente) mostro que el requestId viaja en
sitios distintos **segun el endpoint**:

| Servicio del proveedor | De donde lo saca | Que devuelve ese endpoint |
|---|---|---|
| `DeclaracionService.cs` | encabezado `X-RequestId` | un ZIP binario |
| `FacturaService.cs` | cuerpo, `data.requestId` | JSON |

La regla parece ser: **binario → encabezado; JSON → cuerpo**. Y
`notificacionesfiel` devuelve JSON, asi que lo mas probable es que SI viniera
en el cuerpo y que esa parte no estuviera rota.

El arreglo sigue siendo bueno —mirar los dos sitios cuesta una linea y cierra
la duda— pero **no esta demostrado que fuera la causa del fallo**. Queda por
ver el lunes. Hasta entonces, lo seguro es lo otro: el guardia que corria tarde
y los comunicados que nunca se pedian (#157).

**Leccion doble.**

1. Un aviso que el sistema repite sin que nadie lo investigue es una pista
   desperdiciada. «No se pudo pasar de la pagina 1 de N» lo escribimos
   nosotros, para nosotros, y nadie lo leyo.
2. Encontrar UNA explicacion que encaja no es encontrar LA causa. Esta encajaba
   con todos los sintomas y aun asi probablemente no era. Cuando una hipotesis
   explica demasiado bien, conviene buscar con que mas se puede comprobar
   —aqui, el codigo del proveedor— antes de darla por cerrada.

**TERCERA VUELTA, y esta zanja el caso.** El usuario mando la coleccion entera
en texto. Su carpeta **«Obtener Notificaciones»** —la de `notificacionesfiel`,
que es el endpoint del que hablamos— dice, sobre `requestId`:

> «despues de tu primer llamada la podras obtener de **los encabezados de la
> respuesta**»

Asi que para ESTE endpoint la documentacion del proveedor dice encabezados, sin
ambiguedad. La correccion de la segunda vuelta fue demasiado lejos: generalizo
desde `FacturaService.cs` —otro endpoint— a este.

El codigo no cambia, porque mira los dos sitios desde el principio y eso sigue
siendo lo correcto. Lo que cambia es lo que se afirma, otra vez.

**Leccion final de las tres vueltas.** Tres correcciones sobre el mismo punto,
cada una segura de si misma. Lo que fallaba no era el analisis sino el habito
de cerrar: con el contrato decia A, con el codigo de ejemplo decia B, con la
documentacion de la carpeta correcta decia A otra vez. La fuente mas especifica
—la carpeta del endpoint que de verdad usas— vale mas que la general, y
conviene buscarla ANTES de escribir la conclusion.

---

## 159. El contenido del comunicado SI existe: es HTML en la pagina, no un PDF

**Como se supo.** Le pedi al usuario la unica comprobacion que zanjaba la duda:
abrir el mismo comunicado en el portal del SAT. Lo hizo, y el resultado tumba
lo que yo habia concluido dos veces.

**Mi conclusion era FALSA.** Dije que las cartas invitacion «no llevan
documento adjunto: el asunto es el aviso». El portal muestra que ese mismo
comunicado trae:

- encabezado con nombre, RFC, folio y remitente;
- texto completo del aviso;
- **una tabla con periodos, importes y diferencias**;
- la fecha de corte de la informacion.

En el caso que se reviso, la tabla declaraba diferencias de IVA de decenas de
miles de pesos entre lo declarado y lo que suman los CFDI. Eso NO es «el
asunto es el aviso». Es informacion fiscal accionable, y nuestra pantalla
decia que no existia.

**Que pasa en realidad.** El contenido vive como **HTML dentro de la pagina del
buzon**, desplegable con el `+` de cada renglon. No hay adjunto, no hay boton
de descarga, no hay PDF. Por eso:

- `fileContent` viene vacio — no hay archivo que mandar;
- `descargaExitosa:false` es literal y cierto — no se descargo ningun archivo,
  porque no hay ninguno;
- y `errorDescarga` viene vacio — no hubo error: no habia nada que bajar.

Los tres campos decian la verdad. Lo que fallaba era la pregunta: buscabamos un
ARCHIVO donde lo que hay es un CUERPO.

**Y el proveedor no lo expone.** `ComunicadoFile` tiene diez campos
—comprobado contra el contrato (#156)— y ninguno es el cuerpo del mensaje.
SatGo lee el titulo y el adjunto; el HTML del comunicado no lo extrae.

**Esto no se arregla desde aqui.** Mientras el proveedor no devuelva ese
cuerpo, NEXO no puede enseñarlo: no hay de donde sacarlo. Lo accionable es
pedirselo, y ahora hay con que: el contenido es visible en el portal, con
fecha y folio, y su API no lo entrega.

**Leccion.** Tres veces di por cerrado un diagnostico sin la comprobacion que
lo zanjaba, y las tres me equivoque en la misma direccion: concluir que algo NO
EXISTE porque nuestro camino no lo encontraba. «El proveedor no lo manda» no
autoriza a decir «no hay». Cuando la conclusion es que algo no existe, hace
falta mirar en la fuente —aqui, el portal— antes de escribirla en una pantalla
que alguien va a creer.

---

## 160. El buzon se guardaba dos anos, y el usuario queria verlo entero

**Como se supo.** El usuario puso su buzon del SAT al lado de la pantalla de
NEXO: el portal le enseñaba once mensajes, algunos de 2016 y 2022, y NEXO dos.

**No era un fallo: era una decision nuestra, en tres sitios distintos.**

| Donde | Constante | Valor | Que hacia |
|---|---|---|---|
| `buzon-sync.service` | `MESES_MAXIMO` | 24 | lo que el repaso le pide a SatGo |
| `satgo.consultas.service` | tope de `buzonNotificaciones` | 24 | recortaba la peticion otra vez |
| `buzon-archivo.service` | `RETENCION_MESES` | 24 | borraba lo mas viejo de dos anos |

Tres numeros iguales en tres archivos que no se conocen entre si. El de
consultas era el peor: **recortaba en silencio**. Quien pidiera diez anos
recibia dos sin que nada se lo dijera.

**La justificacion estaba escrita y era falsa.** La cabecera del archivo decia:
«no es un archivo historico: es una copia de trabajo; un buzon de diez anos
acabaria pesando mas que la contabilidad y nadie mira tan atras». Las dos
mitades resultaron falsas. Si mira tan atras —lo hizo—, y no pesa: once
mensajes en diez anos son unas lineas de texto.

**El arreglo.** Los tres a 240 meses (veinte anos). No infinito a proposito: un
plazo sin tope deja para siempre las filas con fecha corrupta, y el buzon
tributario existe desde 2014, asi que 240 ya lo cubre entero.

**Lo que costo de verdad: SEIS pruebas clavaban el 24 a mano** y se cayeron
todas. Ninguna media mal la regla; median EL NUMERO en vez de la regla. Una
prueba que repite la constante del codigo es una copia que envejece sola.
Reescritas contra la constante, sobreviven al proximo cambio.

**Y el mock era una de esas copias.** `buzon-sync.test.ts` declaraba
`RETENCION_MESES: 24` en el factory de `jest.mock`. Al subir el plazo real, ese
24 se quedo, y las pruebas del archivo siguieron midiendo contra un numero que
ya no existia en ningun sitio —sin fallar, que es lo grave—. Ahora el mock lo
trae con `jest.requireActual`, asi que no puede volver a envejecer.

**Tres guardias nuevos**, porque son tres constantes que tienen que ir del
brazo y nadie las ataba:

- la retencion no puede ser menor que lo que se pide (si no, cada lunes se baja
  lo que se borro el lunes anterior: trabajo infinito y trafico contra el SAT,
  que es justo lo que puede hacer que te bloquee);
- el tope de consulta tampoco (recortaria en silencio);
- y las tres leen el valor REAL, no el del mock.

**Probado contra Postgres**, no solo con mocks: la purga es una resta de fechas
que hace la base (`CURRENT_DATE - ($1 || ' months')::interval`) con el plazo
viajando como texto. Un mock solo comprueba que se le pasa '240'. El ensayo
mete un mensaje del 10/06/2016, purga, y comprueba que sigue ahi; **y luego
purga con el plazo viejo de 24 y comprueba que desaparece**, que es lo que
impide un falso verde si algun dia la purga dejara de purgar.

**Leccion.** Un limite repetido en tres archivos no es un limite: son tres, y
tarde o temprano dejan de coincidir. Si no se pueden unificar —aqui no, sin
crear un ciclo de imports— hay que atarlos con una prueba que falle cuando se
separen.

---

## 161. Una tanda de sabotajes interrumpida deja el sabotaje PUESTO

**Que paso.** El usuario interrumpio el turno mientras corria una tanda de
sabotajes. La tanda edita el codigo, corre las pruebas y lo restaura en un
`finally`; una interrupcion que mata el proceso puede caer entre el write y el
restore.

Cayo ahi. El sabotaje S27 -invertir `if (!TELEMETRIA.has(k))` a
`if (TELEMETRIA.has(k))`, que hace que el filtro sirva EXACTAMENTE lo que
deberia esconder- se quedo en el archivo.

**Lo grave no es eso: es como lo comprobe.** Lo primero que hice al volver fue
verificar que no hubiera quedado nada, y lo hice con un grep de alternancia:

```
grep -n "if (!TELEMETRIA.has(k))\|datos: sinTelemetria\|'esLeido', 'leido'"
```

Devolvio tres lineas. Las mire, vi que tenian buena pinta y segui. Pero
**`grep` con alternancia no dice QUE patron fallo**: de los tres que busque,
el del `if` no aparecio en la salida, y eso era justo el sabotaje. Tres
coincidencias de dos patrones se leen igual que tres coincidencias de tres.

Resultado: segui trabajando una hora larga sobre un arbol saboteado, y lo
destapo la suite completa al final, no mi comprobacion.

**La regla.** Despues de una interrupcion, de un crash o de cualquier proceso
que edite archivos y restaure, **la comprobacion es correr las pruebas**, o
`git diff`. No mirar patrones. Un grep contesta «esto existe»; la pregunta era
«¿esta el arbol como lo deje?», que es otra.

Es ERRORES #150 otra vez, en su forma mas pura: una advertencia -«el proceso
se corto a mitad»- descartada con una comprobacion que responde otra pregunta.

**Lo que se hizo.** Se restauro el `!`, se corrio la suite entera (97 suites /
1600 pruebas) y se termino la tanda E, que dio 9/9. La tanda F no queda
invalidada: sabotea otro archivo y corre otra suite, y su linea base fue verde.

**Pendiente de mejora.** La tanda deberia dejar una marca en disco al empezar y
borrarla al terminar, para que al volver se sepa de un vistazo si quedo algo a
medias en vez de tener que acordarse.

**HECHO el 18/12/2026.** Las tandas G, H e I escriben un archivo
`TANDA-X-EN-CURSO.txt` al empezar y lo borran con `atexit` al terminar. Si el
proceso muere a mitad, el archivo sigue ahi y dice que archivo puede tener un
sabotaje puesto y que hay que comprobarlo con la suite entera, no con grep.

---

## 162. Un boton que no puede funcionar nunca es peor que no tener boton

**Fecha:** 18/12/2026
**Sintoma:** La ventana de un comunicado mostraba un aviso ambar -«El proveedor
no pudo bajar el documento del SAT y no dijo por que. Se puede reintentar»- con
un boton «Reintentar la descarga». El usuario lo pulso varias veces a lo largo
de dias. Nunca trajo nada, y no podia traerlo.

**Causa:** El contrato de SatGo tiene UN endpoint de comunicados
(`Consultar/comunicadosfiel`) y su `ComunicadoFile` tiene exactamente diez
campos: `id`, `titulo`, `fechaComunicado`, `enlace`, `fileContent`, `fileName`,
`fechaDescarga`, `descargaExitosa`, `errorDescarga`, `esLeido`. **Ninguno lleva
el cuerpo.** El SAT publica el texto del comunicado como HTML dentro de su
portal, desplegable con el signo «+» del renglon. No es un adjunto, asi que el
proveedor -que entrega adjuntos- no lo tiene.

`descargaExitosa:false` con `errorDescarga` vacio no era una averia pasajera:
era la descripcion exacta de la situacion. No hay archivo que bajar.

**El error de diseño:** la pantalla trataba ese estado como un fallo temporal
-color de alerta, boton de reintentar- cuando es el funcionamiento normal de
TODOS los comunicados. Un boton que no puede funcionar nunca no es un boton
inutil: es una mentira que hace perder el tiempo a quien confia en el.

**Solucion:**
1. El reintento solo aparece en notificaciones y requerimientos, donde SI hay
   un PDF de verdad y volver a pedirlo a veces lo trae.
2. En su lugar, en los comunicados: **«Pegar aqui el texto del comunicado»**.
   NEXO no puede traer ese HTML, pero si guardarlo. Y eso aporta algo que el
   portal no da: **permanencia**. El buzon del SAT no conserva los comunicados
   para siempre; NEXO guarda veinte años. El dia que el SAT lo quite, esa copia
   sera la unica que haya.
3. `texto_origen` gana el valor `'portal'` -junto a `'pdf'` y `'encabezado'`- y
   se anota QUIEN lo pego (`texto_por`) y cuando. No es burocracia: ese texto
   **no viene del SAT, lo transcribio una persona**, y dentro de tres años hay
   que poder distinguir lo que certifico el SAT de lo que copio alguien.

**Intentos fallidos:** tres vueltas buscando el campo del cuerpo -primero en el
swagger, luego en el repositorio del proveedor, luego en la coleccion Postman
que mando el usuario-. Las tres dieron el mismo resultado: no existe. Lo que
cambio no fue encontrarlo, sino dejar de buscarlo y resolver el problema de
otra manera.

**Regla:** cuando una accion de la pantalla no puede funcionar en un caso
concreto, se quita EN ESE CASO. Dejarla «por si acaso» convierte una limitacion
conocida en una averia aparente, y el usuario paga la diferencia en intentos.

---

## 163. `COMMENT ON` no acepta expresiones, solo un literal

**Fecha:** 18/12/2026
**Sintoma:** `ERROR: error de sintaxis en o cerca de «||»` al correr una
migracion. Las dos primeras sentencias si se aplicaron.

**Causa:** `COMMENT ON COLUMN ... IS 'a' || 'b';` es invalido. `COMMENT ON`
exige un literal de cadena, no una expresion -aunque sea constante-. Es comodo
partir un comentario largo con `||` como se hace en cualquier otro sitio de SQL,
y ahi no se puede.

**Solucion:** una sola cadena, por larga que sea.

**Efecto secundario que importa:** la migracion fallo **a la mitad**, con dos
`ALTER TABLE` ya aplicados. Por eso toda migracion se escribe idempotente
(`IF NOT EXISTS`, `DROP CONSTRAINT IF EXISTS` antes de `ADD CONSTRAINT`): volver
a correrla tras corregir el error no debe chocar con lo que ya entro.

---

## 164. El nombre de una columna se lee del esquema, no se deduce del concepto

**Fecha:** 18/12/2026
**Sintoma:** `ERROR: no existe la columna «titulo» en la relacion «sat_buzon»`
en un ensayo recien escrito.

**Causa:** la columna se llama `asunto`, no `titulo`. El contrato de SatGo le
dice `titulo` al campo y la tabla le dice `asunto`; escribi el INSERT con el
nombre del proveedor en la cabeza. Tampoco habia puesto `visto_ultima`, que es
`NOT NULL`.

**Solucion:** `SELECT column_name, data_type, is_nullable FROM
information_schema.columns WHERE table_name='...' ORDER BY ordinal_position`
antes de escribir el INSERT. Veinte segundos.

**Regla:** es el mismo error que ERRORES #142 -los nombres de campo de una API
ajena se leen del contrato- aplicado a la propia base. Un nombre que suena
obvio es exactamente el que no se comprueba.

---

## 165. Una validacion estricta de más tira dato bueno sin decir nada

**Fecha:** 18/12/2026
**Sintoma:** El programador del proveedor comento que «se puede obtener una URL
de los comunicados y notificaciones». En NEXO esa URL no aparecia nunca.

**Lo que resulto ser verdad, y lo que no:**

| | ¿Hay campo de URL en el contrato? |
|---|---|
| Comunicados (`ComunicadoFile`) | **SI**: `enlace` |
| Notificaciones (`NotificacionRow`) | **NO**. Trece campos y ninguno es una direccion |

Para notificaciones no hace falta: traen `pdfContent`, `actoAdministrativoRow.
pdfContent` y `acuseRow.pdfContent`, o sea el documento entero en base64. El
hueco de contenido era solo de comunicados.

**Causa del sintoma:** `enlaceDelSat` exigia `/^https?:\/\//`. Cualquier otra
forma legitima de mandar una direccion -`//host/x`, `www.host/x`,
`host.gob.mx/x`- se descartaba **en silencio** y la pantalla decia que no habia
enlace. Y `enlace` es el UNICO campo del contrato que puede llevar al texto de
un comunicado, porque el cuerpo no viaja en ningun otro.

**Solucion:**
1. Se aceptan las tres formas sin esquema y se les antepone `https`.
2. Un `http://` que mando el SAT **se respeta**: reescribirlo a `https` es
   decidir por el, y si su portal no sirve https en esa ruta el enlace deja de
   abrir.
3. Una **ruta relativa NO se completa** inventando el host. El buzon del SAT
   vive en varios dominios y acertar por deduccion llevaria al usuario a una
   pagina equivocada, que es peor que no llevarlo a ninguna.
4. Para eso esta `enlaceCrudo`: lo que vino y no se pudo abrir **se enseña tal
   cual** en la pantalla. Hoy creemos que el campo viene siempre vacio; esto es
   lo unico que lo desmentiria. Si algun dia sale ahi una ruta relativa, se
   sabra que preguntarle al proveedor.

**Lo que NO demostro la coleccion Postman:** cero menciones de `enlace`, cero
ejemplos de respuesta guardados, cero apariciones de `sat.gob.mx`. Una
coleccion de Postman documenta como SE PIDE, no que DEVUELVE. Para lo segundo
esta el swagger, que es el contrato.

**Regla:** una validacion mas estricta que el contrato no es prudencia, es
perdida de datos. Y cuando se descarta un valor por su forma, hay que dejarlo
VISIBLE en algun sitio: si no, la creencia de que «ese campo viene vacio» se
vuelve incomprobable.

---

## 166. Una prueba que busca el nombre de una columna no prueba que se use

**Fecha:** 26/12/2026
**Sintoma:** El sabotaje S75 -que desactivaba el bloqueo de login de las
empresas pausadas cambiando su `if` por `if (false)`- **no tumbaba ninguna
prueba**. El bloqueo quedaba muerto y la suite seguia verde.

**Causa:** la prueba hacia `txt.indexOf('pausada_at')`. Esa cadena aparece
tambien en el `SELECT servicio_suspendido, pausada_at FROM companies`, asi que
seguia encontrandola aunque el `if` estuviera desactivado. Media que el codigo
MENCIONA la columna, no que DECIDE con ella.

**Solucion:** buscar el `if` que decide, literal:
`txt.indexOf('if (cr.rows[0]?.pausada_at)')`.

**Lo que lo destapo:** la tanda de sabotajes, no la suite. Es exactamente
ERRORES #131 -si el sabotaje no tumba nada, la prueba esta mal- y la razon de
que la tanda exista: una prueba verde no dice que la regla este viva.

**Regla:** cuando una prueba lee el TEXTO del codigo (ERRORES #134), el patron
tiene que ser la DECISION -el `if`, el `WHERE`, la llamada-, nunca un
identificador suelto. Un nombre de columna aparece en el SELECT, en un
comentario y en el tipo; la decision aparece una vez.

---

## 167. Treinta consultas con el mismo filtro escrito treinta veces

**Fecha:** 26/12/2026
**Contexto:** se pidio poder pausar una empresa que deja de ser cliente, «y que
todos los crones se detengan con ellos».

**El problema real:** mas de treinta consultas de este backend recorren
`companies`, y cada una filtraba a su manera: unas por `is_active`, otras por
`deleted_at`, el cobro por los dos, y **la auditoria por nada**. Parchearlas
una a una funciona hoy y se deshace solo: basta que dentro de seis meses
alguien añada la trigesimo primera sin acordarse, y una empresa pausada vuelve
a recibir consultas al SAT y correos.

**Solucion en dos piezas, y la segunda es la que protege:**

1. El criterio escrito UNA vez: `OPERATIVA(alias)` en
   `modules/admin/empresa-pausa.service.ts`, que devuelve el fragmento de WHERE.
2. **Una prueba-guardian** que lee los archivos de barrido y falla si alguno no
   importa Y usa `OPERATIVA`. Sin ella, el punto 1 es solo una buena intencion.

**Lo que NO se hizo, a proposito:** una tarea programada que borre las empresas
al cumplir los dos años. Una tarea que borre empresas enteras es lo mas
peligroso que se puede poner en un sistema contable: una fecha mal puesta, un
reloj corrido o una pausa hecha por equivocacion pierde años de contabilidad de
un cliente que quiza solo estaba de baja temporal. Y el SAT puede pedir esa
informacion hasta cinco años despues (CFF 30), mientras que aqui se esperan
dos. Asi que `candidatasABaja` **avisa**, y la baja la ejecuta una persona que
lo mira. «Proceder a darlos de baja» significa que se procede, no que sucede
solo.

**Por que no se reuso `servicio_suspendido`:** ese es el de IMPAGO y lo maneja
el cobrador solo -`conciliar-cobro.service` lo quita al entrar un pago-. Usarlo
para un cliente que se fue significaria que una conciliacion automatica se lo
reactiva solo, y que se le sigue facturando. Son dos situaciones distintas y el
mensaje de login tiene que decir la verdad: a quien se dio de baja no se le
puede pedir que pague para reactivarse, porque no debe nada.

---

## 168. Un `<a href>` dentro de una SPA es un enlace que no lleva a ningun sitio

**Fecha:** 26/12/2026
**Sintoma:** El usuario señalo que el enlace «Nomina > Parametros» de la
pantalla de Indicadores no hacia nada. Estaba subrayado en azul, parecia un
enlace normal.

**Causa, doble:**

1. Era `<a href="/nomina/parametros">`. En una SPA eso **recarga el navegador
   entero** en vez de navegar: se pierde el estado y la sesion se vuelve a
   montar.
2. Y lo que lo rompia del todo: **ignora el `basename` del Router**. La app se
   monta con `<Router basename={import.meta.env.BASE_URL}>` y en el hosting
   vive en `/erp/` -lo dice el propio script de build: «sube la carpeta interna
   erp/»-. Asi que el href apuntaba a `hcgm.com.mx/nomina/parametros` en vez de
   `hcgm.com.mx/erp/nomina/parametros`.

El `.htaccess` que hace el fallback a `index.html` lleva `RewriteBase /erp/`,
o sea que **solo aplica dentro de esa carpeta**. El enlace salia fuera, donde
no hay regla, y el servidor contestaba 404.

**Eran CINCO, no uno.** El usuario señalo el de Indicadores; un `grep` por
`<a href="/` encontro otros cuatro: Balanza (dos veces), Importar respaldo y
periodos. Arreglar solo el señalado habria dejado cuatro enlaces muertos.

**Solucion:** `<Link to="...">` de react-router, que navega dentro de la SPA y
respeta el basename. Las cuatro rutas de destino se comprobaron una a una en
`ErpPrivado.tsx` antes de tocar nada.

**La prueba-guardian vive en el BACKEND** (`modules/admin/enlaces-spa.test.ts`)
porque el frontend no tiene corredor de pruebas, y una regla que no se
comprueba nunca no es una regla. Lee los `.tsx` y no importa nada de ellos.
Falsificada devolviendo el `<a href>`: falla y señala archivo y linea.

**Regla:** cuando el usuario señala un sintoma en una pantalla, hay que buscar
el patron en todo el codigo antes de arreglar ese caso. Un defecto que se puede
escribir una vez se puede escribir cinco.

## 169. Cerrar una vigencia «ayer» revienta si se capturo HOY

**Sintoma:** al guardar por segunda vez el mismo dia una equivalencia de un
producto, el guardado reventaba con

```
viola la restriccion «check» «equivalencia_vigencia_coherente»
```

**Causa:** una equivalencia nueva CIERRA la anterior poniendole
`vigente_hasta = CURRENT_DATE - 1`, para que no haya dos factores validos la
misma fecha. Pero si la anterior se habia capturado hoy, su `vigente_desde` es
HOY, y cerrarla ayer deja `vigente_hasta < vigente_desde`, que el CHECK
rechaza. El caso es de lo mas comun: capturas un factor, ves en la pantalla que
el peso resultante es absurdo, y lo vuelves a capturar.

**Lo que estaba mal era mezclar dos casos distintos:**

| Caso | Que paso de verdad | Que hay que hacer |
|---|---|---|
| `vigente_desde < hoy` | El factor llevaba dias en uso y hay lotes costeados con el | Cerrarlo ayer y dejarlo en el historial |
| `vigente_desde = hoy` | No hubo dos factores: hubo un error de captura | Marcarlo borrado, para que no finja haber estado vigente un dia que no lo estuvo |

**Solucion:** un `CASE` en el mismo UPDATE que distingue los dos, y un
`RETURNING (deleted_at IS NOT NULL) AS fue_correccion` para que la pantalla
pueda decirlo distinto: «corregido» no es lo mismo que «cambiado desde hoy».

**Lo cazo el ensayo contra Postgres, no las pruebas.** Jest no lo veia porque
el mock de `transaction` responde lo que se le diga, y el CHECK que reventaba
vive en la base. ERRORES #136 otra vez: las fixtures escritas a mano no prueban
lo que la base acepta.

**Regla:** cuando una fecha de cierre se calcula restando dias, hay que
preguntarse que pasa si el registro nacio hoy. `CURRENT_DATE - 1` es anterior a
`vigente_desde` en todos los registros del dia.

## 170. El driver devuelve notacion cientifica y los ceros de relleno no vuelven

**Sintoma:** el ensayo marcaba MAL tres comprobaciones de un codigo que estaba
bien:

```
MAL  y conserva TODOS los decimales  0.45359237
MAL  un factor muy chico no se pierde  2.77778e-7
```

**Causa:** las comprobaciones comparaban TEXTO. Una columna `NUMERIC(24,12)`
guarda `0.453592370000`, pero `node-postgres` la devuelve como
**`'0.45359237'`**, sin los ceros de relleno. Y para valores muy pequeños la
devuelve en **notacion cientifica**: `'2.77778e-7'`, no `'0.000000277778'`.

**Dos lecciones distintas, y la segunda es la importante:**

1. Comparar la CIFRA y no el texto (ERRORES #153 otra vez). Las tres
   comprobaciones estaban mal escritas, no el codigo.
2. **La notacion cientifica tiene que digerirse.** Si la aritmetica no la
   aceptara, el factor de un joule reventaria en produccion y en NINGUNA prueba
   con fixtures escritas a mano, porque nadie escribe `2.77778e-7` a mano en
   una fixture: se escribe `0.000000277778`. Aqui funciono porque `aEntero()`
   la contempla, pero eso fue precaucion, no conocimiento.

**Solucion:** las comprobaciones comparan `Number(...)`, y se añadio una que
hace una conversion completa con el factor **crudo tal como lo devuelve el
driver**, para que el dia que alguien reescriba la aritmetica sin contemplar la
notacion cientifica, falle aqui.

**Regla:** un ensayo contra la base no solo comprueba que el dato vuelve:
comprueba en QUE FORMA vuelve. El tipo del driver es parte del contrato.

---

## #171 — Explotar una receta "por una pieza" pierde precision en el sexto decimal

**Fecha:** 26/12/2026
**Donde:** `backend/src/modules/produccion/recetas.service.ts`, la explosion de
semiterminados del simulador.

**Sintoma:** el ensayo marco UNA comprobacion de 45:

```
MAL  que es 16.666667 y no los 14 del inventario   16.66665
```

La suela costaba `16.66665` en vez de `16.666667`. Diferencia: 0.0000167 por
par. Nadie la ve en una pantalla, y en un lote de 50,000 pares son 83 centavos
que no cuadran contra nada.

**Causa:** cuando un material lleva su propia receta, el simulador la costea
para saber cuanto vale fabricarlo. Lo estaba haciendo **por una unidad**:

```ts
const s = await simular(companyId, sub, '1', ...);   // MAL
```

La receta de la suela es «100 kg de hule dan 270 pares». Pedir 1 par obliga a
calcular una escala de `1 / 270 = 0.003703703703703703…`, periodica, que se
trunca a 18 decimales. Ese truncado se multiplica despues por los 100 kg y por
los $45 del hule, y el error sube hasta el sexto decimal.

**Solucion:** la explosion simula **el lote base**, no una unidad:

```ts
const s = await simular(companyId, sub, null, ...);  // null = lote base
```

Con el lote base la escala es exactamente 1 y no se divide nada. El costo
unitario es el mismo -es proporcional- pero sin pasar por una division
periodica. `simular(..., cantidad: null, ...)` quedo como parte del contrato.

**Lo que hay que ver aqui:** la aritmetica con BigInt a 18 decimales es exacta
para sumar, restar y multiplicar, pero **una division periodica trunca igual**.
Que el motor sea exacto no quita que haya que evitar dividir cuando se puede.

**Lo que NO lo cazaba:** jest. Las pruebas del servicio mockean la base, asi que
la explosion del arbol no se ejercita; y las de `costeo.ts` reciben el costo del
semiterminado ya calculado. Solo salio con el ensayo contra Postgres. Por eso la
tanda M corre **tambien el ensayo** para los sabotajes del servicio: sin eso, el
sabotaje que vuelve a poner `'1'` sobrevivia sin que nada lo notara.

**Regla:** cuando un calculo se puede plantear como «escala 1», plantearlo asi.
Dividir para despues multiplicar por lo mismo introduce error y no gana nada.

---

## #172 — `products` no tiene indice unico sobre (company_id, sku)

**Fecha:** 26/12/2026
**Donde:** salio al escribir `backend/scripts/ensayo/recetas.ts`.

**Sintoma:** un `INSERT ... ON CONFLICT (company_id, sku)` normal y corriente
reventaba:

```
error: no hay restriccion unica o de exclusion que coincida con la
especificacion ON CONFLICT   (42P10)
```

**Causa:** la tabla `products` **no tiene** ese indice. El unico indice unico es
la llave primaria sobre `id`:

```sql
SELECT indexdef FROM pg_indexes WHERE tablename='products' AND indexdef ~ 'UNIQUE';
--  CREATE UNIQUE INDEX products_pkey ON public.products USING btree (id)
```

Es decir: **hoy se puede dar de alta dos veces el mismo SKU en la misma
empresa.** No lo rompe nada todavia porque la pantalla de productos no lo
permite, pero la base no lo impide y cualquier importador o script si puede.

**Solucion en el ensayo:** buscar primero y actualizar o insertar, sin
`ON CONFLICT`.

**Lo que queda pendiente, y no se hizo aqui:** decidir si el SKU debe ser unico
por empresa y, si lo es, poner el indice. No se toco en esta fase porque
anadirlo puede fallar en una base que ya tenga duplicados, y eso se revisa
contra produccion antes, no a ciegas. Anotado en `docs/PENDIENTES.md`.

**Regla:** `ON CONFLICT` no inventa el indice: lo exige. Antes de escribir uno,
mirar `pg_indexes`. Y si el indice que uno daba por hecho no esta, la pregunta
de verdad no es como esquivarlo — es si la regla que uno creia que existia se
esta cumpliendo o no.

---

## #173 — Dividir kW entre pesos-por-kW no da una proporcion

**Fecha:** 26/12/2026
**Donde:** `docs/PRODUCCION_Y_COSTOS.md`, el ejemplo del reparto del cargo por
demanda, escrito al planear la fase 3. El codigo todavia no existia.

**Sintoma:** ninguno. Las cifras estaban en el plan, se leian bien y nadie las
habria cuestionado. Salieron al recalcularlas con `Decimal` antes de escribir
`energia.ts`.

**Lo que decia el plan:**

```
El recurso tiene 37.38 kW instalados de los 95 facturados.
Le toca 37.38/95 = 39.3% del cargo por demanda.
```

**La causa:** 95 no eran kW. Eran **pesos por kW** — el precio. Los kW
facturados eran 38. La division mezclaba dos magnitudes distintas:

```
37.38 kW / 95 $/kW   ->  kW2/$ , que no significa nada
37.38 kW / 38 kW     ->  0.9836 , una proporcion de verdad
```

**Lo que cambiaba:** no era un detalle de redondeo.

| | el plan decia | la cuenta correcta |
|---|---|---|
| demanda al lote | $53.27 | **$133.13** |
| costo del lote | $261.52 | **$341.38** |
| conclusion | separar **baja** el costo 7.6% | separar lo **sube** 21% |

Es decir, el plan afirmaba justo lo contrario de lo que pasa. Y la conclusion
invertida era la que sostenia el argumento de por que vale la pena separar el
cargo por demanda: el argumento sigue siendo bueno —el costo que sale es el
verdadero— pero no porque baje.

**Intento fallido:** al principio creí que el 95 era un dato viejo de otra
version del ejemplo y bastaba cambiarlo por 38. No bastaba: con 38 el resultado
cambia de signo respecto a lo que el texto concluia tres parrafos mas abajo, asi
que hubo que reescribir el apartado entero, no la cifra.

**Solucion:** las cuatro cifras recalculadas con `Decimal`, el apartado
reescrito, y un bloque de Correccion en el plan que deja dicho que la version
anterior estaba mal, para que nadie la recupere de un commit viejo creyendo que
era la buena. La prueba S104 de la tanda N sabotea justo esto.

**Regla:** antes de publicar una division, comprobar que las unidades del
numerador y el denominador se cancelan. Si el resultado tiene que ser una
proporcion, arriba y abajo tiene que haber **la misma magnitud**. Un numero que
sale de dividir kW entre $/kW se ve igual de respetable que uno correcto, y por
eso es peligroso: nada en la pantalla avisa.

---

## #174 — Una tasa puede ser fraccion o porcentaje, y el esquema lo dice

**Fecha:** 26/12/2026
**Donde:** `backend/src/modules/produccion/energia.ts`, funcion
`depreciacionPorHora`, al escribir la fase 3.

**Sintoma:** ninguno todavia. Lo cazo la auditoria de la base antes de conectar
la funcion a datos reales.

**Lo que hice mal, dos cosas a la vez:**

1. Escribi la funcion esperando la tasa **en porcentaje**: `(moi * tasa) / 100`.
2. Y deprecie sobre **(MOI − valor residual)**, que es como lo enseñan los
   libros.

**Lo que dice la base:**

```sql
SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
 WHERE conrelid = 'activos_fijos'::regclass AND contype = 'c';
--  activos_fijos_tasa_anual_check | CHECK (tasa_anual >= 0 AND tasa_anual <= 1)
```

La columna guarda una **fraccion**: el 10% es `0.10`. Y el codigo que ya existe,
`calcularDepreciacion` en `accounting/activos-fijos.service.ts:137`, calcula
sobre el **MOI completo**:

```ts
const depAnual = moiN * tasa;     // no (moiN - residual) * tasa
```

El residual alli solo decide **cuantos meses** se deprecia, no la base.

**Lo que habria pasado:** la cifra por hora habria salido **100 veces menor** por
el `/100`, y ademas **no habria cuadrado** con la poliza mensual de depreciacion
que el modulo de activo fijo ya genera. Dos numeros distintos para la misma
maquina en el mismo mes, uno en el costo del producto y otro en la contabilidad,
sin que nada avisara de la diferencia. Eso es peor que estar mal: es estar mal
de un modo que no se nota hasta que alguien concilia a mano.

**Intento fallido:** mi primera reaccion fue dejar la funcion como estaba y
convertir en el servicio (`tasa_anual * 100` antes de llamarla). Funciona, pero
deja una funcion cuya firma miente sobre lo que recibe, y el proximo que la use
desde otro sitio volvera a equivocarse. La conversion se quito.

**Solucion:** firma cambiada a `(moi, tasaAnualFraccion, horasNormalesMes)`, la
base es el MOI completo, y un freno explicito que explica el error en vez de
calcular:

```ts
if (tasa > aEntero('1')) {
  throw new Error(
    `La tasa anual va como fraccion: 0.10 para el 10%, no 10. Recibi ${tasaAnualFraccion}, `
    + 'que seria depreciar el activo entero varias veces en un ano.');
}
```

Mas una nota en `depreciacionSugerida` que avisa de que el residual no entra en
la base, para que quien vea la cifra sepa por que no coincide con la cuenta que
traia en la cabeza. Los sabotajes S119, S120, S121 y S136 de la tanda N cubren
los cuatro modos de romperlo.

**Regla:** antes de usar una columna en un calculo, leer **su CHECK** y **como
la usa el codigo que ya existe**. Una tasa, un factor, un porcentaje y una
fraccion se escriben igual en TypeScript —`number`— y el tipo no distingue. Lo
unico que lo dice es el esquema. Y cuando ya hay codigo que calcula lo mismo,
ese codigo manda: dos formulas distintas para la misma cifra es un descuadre
esperando su turno, no una diferencia de criterio.

---

## 175. Los tipos de movimiento de inventario viven en CUATRO sitios, y olvidar uno hace que el saldo salga mal EN SILENCIO

**Sintoma:** ninguno. Ese es el problema.

Al anadir los tres tipos de movimiento de produccion (`PRODUCTION_OUT`,
`PRODUCTION_RETURN`, `PRODUCTION_IN`) se toco el union `MovementType` de
`inventory.service.ts` y se dio por hecho que con eso bastaba, porque
TypeScript compilaba y `applyMovement` aceptaba el tipo nuevo.

No bastaba. La lista de tipos esta repartida en cuatro sitios:

1. El CHECK `inventory_movements_movement_type_check` en la base, que es una
   lista cerrada: sin ampliarlo, el INSERT revienta.
2. El union `MovementType` y los arreglos `IN_TYPES` / `OUT_TYPES` de
   `inventory.service.ts`, que deciden el signo del movimiento.
3. Los arreglos `ENTRADAS` / `SALIDAS` y el mapa `NOMBRE` de
   `kardex.service.ts`, que deciden si el movimiento **se cuenta** en el saldo.
4. El mapa `MOVEMENT_LABEL` de `Inventory.tsx`, que decide como se ve.

El tercero es el que muerde. El propio `kardex.service.ts` lo avisa en su
comentario: *«Un tipo que se olvide no rompe nada: simplemente dejaria de
contarse, y el saldo saldria mal sin avisar»*. Sin `PRODUCTION_OUT` en
`SALIDAS`, el kardex habria registrado el movimiento pero no lo habria restado:
el almacen con menos material del que dice el kardex, sin un solo error en
ningun lado. Eso rompe el criterio de aceptacion #10 (kardex, produccion en
proceso, terminados y balanza concilian) de la forma mas cara posible, porque
el descuadre aparece semanas despues y no apunta a su causa.

**Lo que se hizo:** los tres sitios de codigo actualizados y un archivo de
prueba nuevo, `tipos-movimiento.test.ts`, que **no comprueba que esten los
tipos nuevos** —eso solo protege de este olvido, no del siguiente— sino que
`IN_TYPES ∪ OUT_TYPES` sea exactamente igual a `ENTRADAS ∪ SALIDAS`, que
ninguno este en las dos listas, y que todos tengan nombre legible. Verificado
quitando `PRODUCTION_OUT` del kardex: dos pruebas se ponen rojas.

**La leccion:** cuando una lista de constantes esta repetida en varios
archivos, la prueba que hace falta no es «estan los que acabo de anadir» sino
«las listas coinciden entre si». La primera caza el error de hoy; la segunda
caza el de dentro de seis meses. Y antes de anadir un valor a un enum que
circula por varios modulos, hay que buscar el valor viejo en TODO el codigo,
no solo donde se declara.

---

## 176. Una bateria de CHECKs que inserta cero filas no prueba nada, y lo dice todo en verde

**Sintoma:** la bateria de pruebas de las restricciones de `ordenes_produccion`
dio «MAL PASO» en los cinco casos, es decir, parecia que ningun CHECK
funcionaba.

**La causa (en tres capas, cada una tapando la siguiente):**

1. Los `INSERT ... SELECT` sembraban desde `recetas`, y en la base local hay
   **cero recetas**. Un `INSERT ... SELECT` sin filas inserta cero filas, y un
   INSERT de cero filas **no evalua ningun CHECK**: no falla, pero tampoco
   prueba. Los cinco casos «pasaban» porque no pasaba nada.
2. Al anadir un **control positivo** —un caso valido que TIENE que entrar, sin
   el cual la bateria no prueba nada— salto el error real: `no existe la
   columna «numero» en la relacion «receta_versiones»`. La columna es
   `version`. Los cuatro «OK rechaza» estaban contaminados: fallaban todos por
   la misma razon, que no era el CHECK que decian estar probando (ERRORES #149).
3. Corregido el nombre, fallo de nuevo, ahora contra un CHECK **de la fase 2**:
   `version_autorizada_completa` exige `vigente_desde` y `autorizada_at` cuando
   el estado es AUTORIZADA. La semilla pasaba a BORRADOR.

**Resultado final:** 8 restricciones verificadas, cada una nombrando la suya,
mas dos controles positivos que aceptan.

**La leccion:** toda bateria que comprueba rechazos necesita un control
positivo. Sin el, «nada entro» y «todo se rechazo correctamente» son
indistinguibles, y es facil que lo primero se lea como lo segundo. Y el nombre
de una columna se lee del esquema, siempre (ERRORES #164).

---

## 177. Una comprobacion de decimales que compara dos redondeos no detecta nada

**Sintoma:** `aCantidadDeInventario('1.0000005')` no lanzaba, aunque la funcion
existe justamente para frenar las cantidades que el inventario no puede
guardar: la columna es `NUMERIC(15,6)`.

**La causa:** la comprobacion decia, en esencia:

```ts
if (aTexto(aEntero(cantidad), 6) !== aTexto(aEntero(n.toFixed(6)), 6)) { ... }
```

Los dos lados redondean a 6 decimales. `1.0000005` redondeado a 6 da
`1.000001` por los dos caminos, asi que la comparacion siempre era igual y la
guarda nunca disparaba. La funcion parecia estar haciendo su trabajo y no
hacia ninguno.

**Lo que se hizo:** contar los decimales **del texto de entrada**, que es el
dato que de verdad dice si se va a perder exactitud:

```ts
const punto = cantidad.indexOf('.');
const decimales = punto < 0 ? 0 : cantidad.trim().length - punto - 1;
if (decimales > 6) { ... }
```

Y el mensaje dice en que quedaria la cifra, para que quien captura entienda
que no es un capricho: *«La cantidad 1.0000005 trae 7 decimales y el inventario
guarda 6: moverla perderia exactitud (quedaria 1.000001)»*.

**La leccion:** una comprobacion que pasa el dato y el patron por la misma
transformacion antes de compararlos no comprueba nada. Es la version numerica
de ERRORES #153: hay que comparar contra lo que entro, no contra otra copia de
lo que salio.

---

## 178. Un SQL armado con plantilla que pasa siempre los mismos parametros revienta cuando una rama no usa alguno

**Sintoma:** ninguno todavia. Se encontro leyendo el propio codigo antes de
entregarlo, y habria reventado en la primera cancelacion desde la pantalla.

`cambiarEstado` armaba una sola plantilla de `UPDATE` y le pasaba siempre
cuatro parametros, aunque la rama de `BORRADOR` solo usa tres. **Postgres
rechaza una consulta que recibe un parametro de mas**, asi que esa rama habria
fallado siempre. Encima, el intento de arreglarlo con un `.replace('$3','$3')`
no hacia nada: sustituia el texto por si mismo.

**Lo que se hizo:** cada rama escribe su propio SQL con sus propios parametros.
Mas largo y sin trucos.

**La leccion, y es la que importa:** **jest no lo habria visto.** El mock de la
base se traga cualquier consulta con cualquier numero de parametros y contesta
lo que se le diga. Esto solo aparece contra Postgres de verdad, o leyendo el
codigo. Por eso cada fase que toca la base lleva un `scripts/ensayo/*.ts`
ademas de las pruebas con mock: no son lo mismo ni prueban lo mismo
(ERRORES #136).

---

## 179. Buscar «el ultimo folio» por fecha de alta parte la numeracion en dos

**Sintoma:** ninguno en las pruebas. Salio del `EXPLAIN`.

La consulta que calcula el folio siguiente de una orden decia:

```sql
SELECT folio FROM ordenes_produccion
 WHERE company_id = $1 AND deleted_at IS NULL
 ORDER BY created_at DESC LIMIT 1
```

Dos problemas, y el de fondo no es el rendimiento:

**El de fondo.** Tomaba de base el ultimo folio **creado**, fuera de la serie
que fuera. El sistema permite capturar un folio a mano a proposito —para que
una linea o una planta lleve su propia numeracion—, asi que si alguien daba de
alta `LINEA1-0001`, la siguiente orden automatica salia `LINEA1-0002` en vez de
`OP-000002`. La serie de la empresa se partia en dos y nadie se enteraba hasta
que los folios dejaban de tener sentido.

**El de forma.** `created_at` no tenia indice, asi que era un **Seq Scan de la
tabla entera** y corria con el renglon de la empresa **bloqueado** (`SELECT ...
FROM companies FOR UPDATE`), que es lo que impide que dos altas simultaneas
saquen el mismo numero. Medido con 20,000 ordenes sembradas:

| Consulta | Plan | Tiempo |
|---|---|---|
| `ORDER BY created_at DESC` | Seq Scan de 20,002 filas | **6.26 ms** |
| `folio LIKE 'OP-%' ORDER BY folio DESC` | Index Only Scan Backward sobre `idx_orden_folio_unico` | **0.11 ms** |

Y el Seq Scan crece con la tabla; el otro no. Seis milisegundos de bloqueo por
alta no se notan con una empresa pequena, pero el plan es el que es.

**Lo que se hizo:** filtrar por el prefijo de la serie y ordenar **por folio**,
que es lo que el indice unico `(company_id, folio)` ya resuelve sin indice
nuevo. El prefijo se saco a una constante, `PREFIJO_FOLIO`, en el archivo de
reglas puras, precisamente para que la consulta y `folioSiguiente` no puedan
quedar hablando de series distintas. Mas el indice `idx_orden_fecha` para la
lista de la pantalla, que si ordena por fecha.

**La leccion:** «el ultimo» de una serie se busca **por el criterio de la
serie**, no por la hora a la que se creo. Y cuando una consulta corre dentro de
un lock, su plan deja de ser una cuestion de velocidad y pasa a ser una de
concurrencia: mientras recorre la tabla, nadie mas puede dar de alta.

**Correccion, el mismo dia.** Ese arreglo tenia su propio hueco: por prefijo
tampoco basta. `LIKE 'OP-%'` tambien encuentra lo que alguien capturo a mano y se
le parece: `OP-ESPECIAL` ordena despues de `OP-000123` y no acaba en numero, asi que
ninguna orden automatica se podia volver a crear; con `OP-9` el siguiente salia
`OP-10`, y el siguiente `OP-10` otra vez, chocando para siempre. Hoy se busca por el
**formato completo**, `^OP-[0-9]{6}$`, donde el orden alfabetico y el numerico son
el mismo. Y el candado paso de `FOR UPDATE` a `FOR NO KEY UPDATE`: el primero choca
con cualquier alta que apunte a la empresa, o sea que crear una orden dejaba
esperando a las ventas y a las facturas.

---

## 180. «No hay faltantes» lo decia siempre: la ruta estaba tapada

**Sintoma:** Compras -> Faltantes contestaba «No hay faltantes. Todo esta por encima
del minimo» hubiera lo que hubiera. Se encontro al enlazarla con Produccion.

Dos defectos, y cada uno escondia al otro:

1. En `purchasing.routes.ts`, `GET /:id` estaba declarada **antes** que `/faltantes`
   y `/proveedores-a-medias`. Express contesta con la primera ruta que embona, y
   `/:id` embona con todo: salia a buscar la orden de compra cuyo id es la palabra
   «faltantes» y la base contestaba 500.
2. La pantalla no miraba el error. Una lista que no llego y una lista vacia se veian
   igual, y la vacia es una buena noticia.

**Lo que se hizo:** `/:id` al final; la pantalla dice que no se pudo consultar; y
`rutas-tapadas.test.ts` revisa el orden en **todos** los archivos de rutas, no solo
en el de compras. Al abrir por fin, listaba servicios como «Agotado»: quedan fuera
salvo que tengan un minimo capturado.

**La leccion:** «no hay nada» y «no pude revisar» tienen que verse distinto. Y el
orden de las rutas no se ve leyendo una ruta: hay que mirarlas todas juntas.

---

## 181. Un ensayo de «dos a la vez» que nunca las hizo chocar

**Sintoma:** ninguno; el ensayo pasaba. Se vio al sabotearlo: se quito el
`FOR UPDATE` de las existencias -lo unico que impide que dos ordenes aparten el
mismo kilo- y el ensayo de dos liberaciones simultaneas siguio en verde.

**Por que no chocaban:** se lanzaban con `Promise.all`, pero la segunda estrenaba
conexion a la base, y abrir una toma unos 40 ms. Cuando llegaba, la primera ya habia
terminado. Era una despues de la otra con nombre de simultaneas.

**Intentos fallidos:** (1) una liberacion y luego la otra; (2) `Promise.all`, que es
salir a la vez, no llegar a la vez.

**Lo que se hizo:** una barrera (`chocando`, en `scripts/ensayo/ordenes.ts`). Toma el
candado de las ordenes, lanza las acciones, **espera a ver con `pg_blocking_pids` que
todas estan formadas**, y las suelta juntas. Si no llegaron a formarse, el ensayo
falla en vez de pasar.

El candado del codigo estaba bien; lo que no habia era prueba de ello. Los otros dos
usos de `Promise.all` (cinco altas, cuatro envios repetidos) si chocan: caen al
sabotearlos.

**La leccion:** una prueba de concurrencia tiene que demostrar primero que hubo
concurrencia.

---

## 182. Con permiso para dar de alta productos se podia vaciar el almacen

**Sintoma:** ninguno. Salio de preguntarse que perfil podia llamar cada ruta.

Sacar material de una orden pedia `producto:manage`, que Ventas y Compras traen **de
base**. El ajuste manual de existencias pide `inventory:adjust`, que no traen. La
puerta de atras del almacen pedia menos que la de enfrente. Ademas el modulo solo lo
exigia la pantalla: por la API, un cajero podia consultar cuanto cuesta la hora de
cada persona.

Lo de las ordenes nunca se desplego. Lo de consultar recetas, recursos y unidades sin
tener el modulo **si estaba desplegado** desde las fases 1 a 3.

**Lo que se hizo:**

- Ver: el modulo Productos, exigido al montar las cuatro rutas en `app.ts`.
- Crear, autorizar, liberar y cancelar: `producto:manage`.
- **Sacar y devolver material: `inventory:adjust`**, la misma que un ajuste.
- La pantalla no ensena botones que van a rebotar. Dice que capacidad falta, con el
  nombre exacto que tiene en Usuarios -> Permisos.

Comprobado contra el servidor con cuatro perfiles (punto de venta, ventas, almacen, y
tesoreria con el ajuste otorgado) y en pantalla con tres.

**La leccion:** el permiso va con **lo que la accion hace**, no con el modulo donde
vive. Si baja existencias, pide lo mismo que bajar existencias.

---

## 183. La hora salia seis horas adelante, y en local se veia bien

**Sintoma:** en la maquina de desarrollo, ninguno. En Render, lo hecho a las 23:35
del 26/12/2026 se habria leido «27/12/2026 05:35».

`TO_CHAR(created_at, 'DD/MM/YYYY HH24:MI')` sobre un `timestamptz` escribe en la zona
de la **sesion de la base**. La local esta en `America/Mexico_City`; la de Render, en
UTC. Y `CURRENT_DATE` es el dia de la base: despues de las 18:00 ya es manana. Una
receta autorizada a las 19:00 regia desde el dia siguiente, y las tarifas y
equivalencias nacian con la fecha corrida porque la tabla trae `DEFAULT CURRENT_DATE`.

Ninguna prueba podia verlo: donde corren, las dos zonas son la misma.

**Lo que se hizo:**

- `enMexico(columna)` y `HOY_MX`, en `utils/fecha-mx.ts`, usados en los cuatro
  servicios de produccion y en el del impuesto sobre nomina.
- Toda vigencia nueva dice desde que dia; no se le deja al valor de la tabla.
- El ensayo de ordenes corre con la base **en UTC** (`PGOPTIONS='-c TimeZone=UTC'`),
  como produccion, y comprueba «hoy» con un instante fijo: si mirara el reloj, solo
  morderia de noche.
- `hora-mexico.test.ts` no deja entrar otra marca de tiempo sin convertir.

`enMexico` es SOLO para `timestamptz`. En un `timestamp` sin zona hace la cuenta al
reves; por eso el Kardex, que usa ese tipo, **no se arreglo aqui**: va en el #210.

**La leccion:** lo que depende de la zona del servidor no se puede probar en una
maquina que esta en la misma zona. El ensayo corre como corre produccion.

---

## 184. La primera version de la fase 4 pasaba 478 pruebas y no se podia usar

**Sintoma:** ninguno en las pruebas. El commit `efa1008` **nunca se empujo**: se
reviso entero, leyendolo y usandolo, antes de darlo por bueno. Lo que traia:

| Lo que hacia | Lo que habria pasado |
|---|---|
| La pantalla mandaba `clave`; el servidor leia `claveEvento` | **Ningun consumo se podia capturar** desde la pantalla |
| Indice unico por `(orden, clave_evento)` | Una captura con dos insumos reventaba en el segundo |
| Lo disponible se leia fuera de la transaccion que aparta | Dos ordenes apartaban el mismo material |
| El consumo no miraba lo apartado por otros | Una orden se comia el material de otra |
| Un consumo parcial no bajaba la reserva | Lo consumido se restaba dos veces de lo disponible |
| Devolver sin tope | Se devolvia mas de lo que salio y el almacen se inflaba |
| La devolucion se guardaba sin costo | La orden seguia cargando material que ya regreso |
| Cancelar mandaba a capturar la devolucion, y una cancelada no la admitia | Lo reusable no tenia por donde volver |
| `centro_costo_id = $5` siempre, al editar | Cambiar la fecha borraba el centro de costo |
| Los opcionales no se congelaban | La orden no los ensenaba |
| La merma y el factor no se guardaban | Decia «merma 0» y «factor 1» de todo insumo |
| Almacen y centro sin comprobar de quien son | Una orden podia apuntar a los de otra empresa |
| Misma clave con otro contenido: «ya estaba» | La segunda captura se perdia y se anunciaba como hecha |
| Totales con `float` | Centavos que no cuadran |
| Faltaba `orden_reservas(orden_id)` | Recorrido completo en cada consulta de una orden |
| Soltar, editar y el centro solo existian en el servidor | No habia boton |

**Por que las pruebas no lo vieron.** El mock contestaba lo que el codigo esperaba, y
el frontend no tiene corredor: nadie juntaba los dos lados. El indice que faltaba lo
encontro el `EXPLAIN` de **todas** las consultas, no el de la que se sospechaba.

**Lo que se hizo:** se corrigio todo, y `pantallas-produccion.test.ts` compara lo que
la pantalla manda con lo que el servidor lee, y cada peticion con una ruta que la
conteste.

**La leccion:** una cifra grande de pruebas en verde no dice que se pueda usar. Lo
primero que se hace con una pantalla nueva es **usarla**.

---

## 185. Dos pantallas entregadas que reventaban al abrirse

**Sintoma:** Unidades y equivalencias (fase 1) y Recetas (fase 2) no abrian. Las dos
**estaban desplegadas**.

Las dos armaban su lista de productos con `(productos?.data || []).map(...)`, pero la
API contesta `{ data: { products: [...] } }`. `data` es un objeto, no una lista, y un
objeto no tiene `.map`. El `|| []` no protege de nada: solo sirve si falta el dato, no
si viene en otra forma.

**Lo que se hizo:** usar `useProductos()`, que ya sabe leer esa respuesta y es el que
usan los demas buscadores. Se abrieron y se usaron las dos.

Y `getProducts` y `getWarehouses` ya dicen que forma tiene su respuesta: con eso, las
pantallas como estaban **no compilan**.

**La leccion:** compilar no es abrir, y menos si lo que llega es `any`. Un `any` en el
cliente de la API apaga al compilador en todas las pantallas que lo usan.

---

## 186. «1,250» se volvia NaN, y NaN pasa casi todas las comprobaciones

`Number('1,250')` es `NaN`, y `NaN` atraviesa lo que deberia frenarlo:

- En JavaScript `NaN <= 0` es **falso**: «si es cero o menos, rechaza» lo deja pasar.
- En Postgres `'NaN'::numeric > 0` es **verdadero**: el CHECK de la tabla tampoco.

**Donde salio:** la merma y las cantidades de recetas y ordenes; el factor de una
equivalencia, que con coma contestaba 500 y con `NaN` se habria podido guardar «de
todos modos»; un consumo de energia que ensenaba «= NaN kWh»; `?anio=abc` y los
decimales de «Convertir» (`-1`, `2.5`), que contestaban 500. Y `ConversionImposible`
junto con unos veinte `Error` sin tipo llegaban como «error interno», con el mensaje
util perdido en la bitacora.

**Lo que se hizo:** un solo lector para todo numero capturado (`captura.ts`, y su par
en la pantalla). Contesta el numero **como texto**, nunca como `float`; la coma se
rechaza diciendo como se escribe, porque «1,250» puede ser mil doscientos cincuenta o
uno y cuarto. Los errores llevan su tipo: 400 lo mal escrito, 422 lo que no se puede
convertir. Y un tope superior en el CHECK (`tasa <= 9.99`) rechaza `NaN` de paso,
porque en `NUMERIC` es mayor que cualquier numero.

**La leccion:** una comprobacion de rango se escribe diciendo lo que SI se acepta. La
que enumera lo que se rechaza deja pasar lo que no se compara con nada.

---

## 187. Un costo que no se sabe no es cero, y una unidad desconocida no es la misma

**Sintoma:** el simulador daba un costo mas bajo, sin decir por que.

- `products.avg_cost` nace en **0**, nunca en nulo. El aviso de «sin costo» preguntaba
  por nulo, asi que **no podia salir nunca**: lo que jamas se compro entraba gratis.
- Con «ultimo costo» se leia `last_cost`, que guarda **dos** decimales: una arandela de
  $0.0345 salia a $0.03. `avg_cost` guarda seis y, con esa politica, ES el ultimo.
- Si la unidad del almacen no se reconocia, se suponia igual a la de la receta: 5 kg
  acababan siendo 5 cajas.
- Los avisos de una sub-receta no subian: arriba se veia un costo completo.

**Lo que se hizo:** hay costo -> ese. Existencia a costo cero -> cero, y se dice. Sin
existencia -> la ultima compra, y se dice. Nunca comprado -> **no se sabe**, y la
receta sale incompleta. Una unidad desconocida se dice; no se supone.

**La leccion:** antes de escribir «si no hay dato», mirar en el esquema como se ve
«no hay dato». Los ensayos usaban un costo nulo que esa columna nunca produce, y por
eso pasaban.

---

## 188. Una nomina con faltas o prestamos no podia generar su poliza

**Sintoma:** la poliza se detenia pidiendo la cuenta de un concepto que **no salia en
la pantalla donde se asignan**. No habia forma de resolverlo.

Faltaban en `CONCEPTOS_NOMINA`, entre otros: faltas (020), prestamos (012), cuotas
sindicales (019), articulos de la empresa (017) y fondo de ahorro del trabajador (018).
FONACOT si estaba, pero con ese nombre, y en el recibo viaja como `011`.

Y varias cuentas sugeridas eran de otra cosa:

| Concepto | Proponia | Es |
|---|---|---|
| 003 PTU | 601.13 (Indemnizaciones) | 601.21 |
| 015 Vales de despensa | 601.10 (Gratificaciones) | 601.15 |
| 022 Prima por antiguedad | 601.16 | 601.11 |
| 023 y 025 Separacion e indemnizacion | 601.17 | 601.13 |
| 050 Viaticos | 601.11 | 601.49 |
| Deduccion 006 | «Caja / fondo de ahorro» | Descuento por incapacidad |
| Percepcion 049 | «Ingresos asimilados» | Premios de asistencia |

**Lo que se hizo:** toda clave que un recibo pueda traer tiene donde ponerle cuenta, y
una desconocida cae en «otros». Las que no todos usan no cuentan como pendientes
mientras no aparezcan. Donde el repositorio no tiene el detalle oficial no se propone
cuenta: la elige el usuario. **No se cambio ninguna asignacion ya guardada.**

**La leccion:** cuando un proceso se detiene pidiendo un dato, hay que comprobar que
exista una pantalla donde ponerlo.

---

## 189. Siete comprobaciones que no decian lo que parecia

Salieron al falsificar la fase 4 entera (149 sabotajes). Todas estaban en verde.

1. **La tanda O decia «42 de 42» y no era fiable:** contaba como detectado cualquier
   fallo, incluido el del sabotaje que ni compilaba. Se rehizo con copias aparte y
   tres respuestas posibles: CAE, SOBREVIVE e INVALIDO.
2. **Una comprobacion en negativo** buscaba que NO saliera un aviso, con el texto sin
   acento. El aviso lo llevaba, asi que nunca lo iba a encontrar. Ahora el mismo
   patron tiene que encontrarlo primero donde si va.
3. **Un sabotaje que caia por otra razon:** quitar el filtro de empresa con `$1 = $1`
   rompia los tipos («uuid = text») y tronaba todo. Hay que leer CON QUE cae, no solo
   que caiga.
4. **Un mock que contestaba por turno:** la primera consulta recibia la primera
   respuesta, fuera cual fuera. Si el codigo preguntaba otra cosa, no se enteraba.
5. **Un sabotaje corrido contra la prueba equivocada** sobrevivio y parecia un hueco.
6. **`jest --json` con `BigInt`** reventaba al escribir el informe y todo salia
   INVALIDO.
7. La de concurrencia (#181).

**Lo que se hizo:** 149 sabotajes, 148 caen y uno sobrevive a proposito (quita un
filtro que otras dos consultas repiten).

**La leccion:** ademas de #131 y #133, leer el **motivo** de cada caida. Una tanda que
siempre dice que si vale lo mismo que ninguna.

---

## 190. Lo que solo se ve abriendo la pantalla

Ninguna de estas la vio una prueba. Todas salieron de usarla:

- Mensajes que mandaban a un menu que no existe, o con un nombre que ya no tiene.
- Un mensaje que culpaba al costo cuando lo que faltaba era la conversion.
- El Kardex decia «PRODUCCION» en vez del folio: el renglon no llevaba a ningun lado.
- «Dashboard» de Nomina, encendido siempre: a un `NavLink` cuya direccion es el
  principio de otras le falta `end`.
- Recetas se desbordaba por debajo de 1280 px.
- Un parrafo partido en tres columnas: dentro de un `flex`, cada trozo de texto entre
  etiquetas es una columna. Va todo en un solo `<span>`.
- Fechas AAAA-MM-DD en la tabla del subsidio, y el campo de fecha del navegador en
  Energia y Ordenes, que en una maquina en ingles lee 03/07 como 7 de marzo.
- Una etapa nueva de la receta reemplazaba en silencio a la primera.
- Unas 220 lineas visibles sin acentos.

Al poner los acentos se cayeron 15 comprobaciones de los ensayos. Estaba bien que se
cayeran: **el texto que ve el usuario es parte del contrato.**

**La leccion:** cada pantalla se abre, se usa entera y se mira a dos anchos antes de
entregarla.

---

## 191. `checador_resumen_dia` no lo llena nadie

**Sintoma:** el plan (seccion 5.2) dibujaba la mano de obra saliendo de
`checador_resumen_dia`. La tabla existe, con sus columnas de horas... y no hay
una sola linea de codigo que escriba en ella. Solo aparece en un comentario.

**Lo que se hizo:** las horas se calculan de `checador_evento` -las checadas
crudas: ENTRADA, COMIDA_INICIO, COMIDA_FIN, SALIDA- en una funcion pura
(`jornadasDe`, en `produccion/conversion.ts`). La jornada es del dia en que
EMPEZO, en hora de Mexico: un turno de 22:00 a 06:00 es del primer dia.

**Reglas que salieron al escribirla:** sin salida, el dia vale cero y se avisa
(nunca se inventa la hora); un tramo de mas de 16 h es una checada que falta;
salio a comer y no regreso: cuenta hasta la comida.

**La leccion:** antes de construir sobre una tabla, buscar QUIEN LA ESCRIBE. Que
exista no dice que tenga datos (#164).

---

## 192. Olvidar la salida de ayer tiraba tambien el dia de hoy

**Sintoma (lo encontro el ensayo contra la base, no jest):** el 09/12 el operario
checo entrada y no salida; el 10/12 checo entrada a las 22:00 y salida al otro
dia. El 10/12 salio en CERO.

**Causa:** la entrada del 10 encontraba la jornada del 9 todavia abierta y la
trataba como «dos entradas seguidas: vale la primera». Se descartaba la buena y
la del 9 se cerraba con la salida del 11: 46 horas, de mas de 16, cero.

**Arreglo:** si la jornada abierta lleva mas de 16 h, la entrada nueva NO es una
repetida: es que ayer no se checo la salida. El dia anterior queda en cero con
su aviso y el de hoy cuenta. Prueba nueva: «OLVIDO CHECAR LA SALIDA AYER».

**La leccion:** las fixtures de jest se escriben pensando en un dia a la vez. El
ensayo con varios dias seguidos es el que encuentra lo que pasa entre dias (#136).

---

## 193. La etapa de una receta no podia decir donde se hace

**Sintoma:** `receta_operaciones.centro_costo_id` tenia su llave desde la fase 3,
pero ninguna pantalla ni servicio lo capturaba: siempre NULL. Sin el, no hay
forma de saber que ordenes reparten las horas de que centro.

**Arreglo:** la etapa lleva centro y maquina (`recurso_id`, columna nueva). La
maquina manda su centro: si se elige una maquina, la etapa queda en el centro de
esa maquina y se rechaza otro. Un centro de GASTO no se acepta. La version nueva
de una receta copia las dos columnas (si no, dejaba de costear maquina sin
avisar; hay prueba).

**Intento que no bastaba:** solo la prueba de jest del `ON CONFLICT ... DO UPDATE`
-cambiar la maquina de una etapa ya guardada- dejaba vivo el sabotaje S22. Lo
mata el ensayo, que guarda la etapa sin maquina y luego con ella.

---

## 194. La conciliacion de energia estimaba con la capacidad, no con lo trabajado

**Sintoma:** la fase 3 estimaba los kWh de un mes con las HORAS NORMALES de cada
maquina: un mes parado estimaba lo mismo que uno a tope. Estaba anotado como
pendiente hasta que hubiera ordenes.

**Arreglo:** `conciliacionDe` toma ahora los kWh de las horas ESTANDAR de las
ordenes que empezaron en el mes (`kwhDeOrdenesDelMes`). Lo que la factura trae de
mas queda como diferencia por explicar, como siempre (G12).

**Ojo, y esta en PENDIENTES:** una orden cuenta completa en el mes en que empezo,
aunque termine el siguiente.

---

## 195. La capacidad ociosa cobraba una luz que ninguna orden cobro

**Sintoma (lo encontro el ensayo):** la extrusora tiene $5/h de energia en su
tarifa y ADEMAS su consumo declarado. En la orden, la energia de la tarifa se
quita para no cobrar la luz dos veces. En la capacidad del mes, no: lo no
absorbido salia a $45 la hora en vez de $40.

**Arreglo:** la capacidad usa la misma tarifa que la orden. Sabotaje S12 lo vigila.

**La leccion:** cuando dos calculos deben dar lo mismo, el ensayo tiene que pasar
por los dos con el mismo recurso.

---

## 196. Cuatro sabotajes que sobrevivieron, y lo que decian

De 32 sabotajes de la fase 5 (tanda S), sobrevivieron cuatro en la primera
vuelta. Ninguno era un acierto del codigo; eran huecos de las pruebas:

- **S18, peso por numero de etapas en vez de por minutos.** En el ensayo las dos
  ordenes usaban la misma receta: cualquier peso proporcional a la escala daba el
  mismo reparto. Prueba nueva en jest que exige `SUM(op.minutos_hombre)`.
- **S22, cambiar la maquina de una etapa no se guardaba.** Ver #193.
- **Dos sabotajes no se podian correr**: el laboratorio no mezcla jest y ensayo
  en una misma prueba. Se partieron en dos.

Tambien se vio en la pantalla, y ninguna prueba lo veia: el aviso de absorcion
decia «Los $12768»; ahora «Los $12,768.00» y hay prueba.

Con eso: 31 de 31 sabotajes de reglas caen, y el de control sobrevive.

---

## 197. Ninguna pantalla ligaba una persona a su trabajador de nomina

**Sintoma (salio al escribir el guion de prueba del mapa de produccion, despues
del commit de la fase 5):** el reparto de mano de obra lee las checadas del
trabajador ligado a cada persona (`recursos.empleado_id`). El servidor guardaba
el campo... y la pantalla de Recursos nunca lo mandaba. El ensayo lo llenaba con
un INSERT directo, asi que todo salia verde. En la vida real, ninguna persona
entraba nunca al reparto.

**Arreglo:** el alta de una persona pide su trabajador, y cada renglon de persona
trae un selector para ligarlo despues (`PUT /produccion/recursos/:id/empleado`).
La lista de trabajadores sale de produccion (`GET /produccion/recursos/empleados`,
solo numero y nombre, pide `producto:manage`), porque la de nomina pide ese modulo.
Reglas nuevas, con prueba y sabotaje (tanda S2, 6 de 6): solo una PERSONA lleva
trabajador; el trabajador es de la misma empresa (antes no se validaba); y un
trabajador es de una sola persona -ligado a dos, sus horas se repartirian dos
veces-, respaldado por `idx_recurso_empleado_unico`. El ensayo ahora liga por la
funcion de la pantalla, contra el indice real.

**La leccion:** un ensayo que siembra con INSERT lo que en la vida real captura
una pantalla prueba el motor, no el camino. Para cada dato que el motor necesita,
preguntar: ¿que pantalla lo captura? Si ninguna, no esta hecho.

**Y el mismo hueco una vez mas:** el consumo declarado de energia de cada
maquina (`recurso_consumo_energia`), con el que la orden cobra los kWh, tenia
servicio y ruta desde la fase 3 y ninguna pantalla. Ahora cada maquina trae un
boton «Consumo» en Centros de costo y recursos.

---

## 198. La foto del cierre guardaba 957 en vez de 957.00

**Sintoma (ensayo de la fase 6):** la foto del costo al cerrar una orden salia
con `957` y `0.4623333333` en lugar de `957.00` y `0.462333`. El ensayo comparaba
textos al centavo y fallaba.

**Causa:** `config/database.ts` registra un parser global que convierte NUMERIC
en `float` de JavaScript. Las consultas del cierre leian las columnas tal cual,
la aritmetica exacta (`_interno`) recibia un float y perdia la escala.

**Arreglo:** en `cierre.service.ts` toda cantidad y todo importe se leen con
`::text` (orden, entregas, secundarias y la foto). El ensayo lee igual.

**La leccion:** en NEXO, un NUMERIC leido sin `::text` ya no es un numero exacto.
Cualquier consulta que alimente aritmetica de centavos lo lleva.

---

## 199. El ensayo de recetas fallaba antes de tocar nada

**Sintoma:** al correr `scripts/ensayo/recetas.ts` en la fase 6 fallaba un chequeo.
Con `git stash` fallaba igual: no era de esta fase.

**Causa:** el chequeo decia que los minutos de la receta «todavia no cuestan». Eso
era verdad en la fase 2; desde la fase 5 la orden los cobra (mano de obra por
reparto, maquina al estandar). Nadie corrio ese ensayo despues de la fase 5.

**Arreglo:** el chequeo ahora afirma lo que el sistema hace hoy.

**La leccion:** al cerrar una fase, correr los ensayos de TODAS las anteriores,
no solo el de la fase.

---

## 200. Unidades y equivalencias no es de Produccion

**Decision (fase 6):** al separar Produccion como modulo contratable, la primera
version movio tambien Unidades y equivalencias. Se regreso a Productos
(`gated('products')`, escribe con `producto:manage`).

**Por que:** hay clientes que venden por kilo, por caja o por metro sin fabricar
nada. Si las equivalencias quedaban detras de `produccion`, esos clientes
perdian la conversion de unidades en ventas y compras.

**Respaldo:** `permisos-produccion.test.ts` exige que unidades se monte con
`gated('products')` y el resto con `gated('produccion')`.

---

## 201. Error de llave foranea al probar en el navegador (no era de la app)

**Sintoma:** al consumir material desde la pantalla, el servidor contesto
`inventory_movements_user_id_fkey`.

**Causa:** el usuario de prueba se volvio a sembrar (borrar y crear) mientras el
navegador seguia con el token viejo. El token traia el id del usuario borrado.
La transaccion se revirtio completa; no quedo nada a medias.

**Arreglo:** cerrar sesion y volver a entrar. No hay cambio de codigo.

**La leccion:** antes de culpar a la app por una llave foranea en pruebas, revisar
si el usuario o la empresa del token siguen existiendo.

---

## 202. `migrate-up.js` dice «DATABASE_URL no está definido» en local

**Sintoma:** `node scripts/migrate-up.js` en `backend/` truena antes de aplicar nada.

**Causa:** el script no carga `.env` por su cuenta; en Render la variable viene del
entorno y en local no.

**Arreglo:** en local se corre `node -r dotenv/config scripts/migrate-up.js`. No se
toca el script (en Render funciona como está).

---

## 203. El SIDOF contesta 406 a un `Accept: application/json` estricto

**Sintoma:** la primera consulta REAL al DOF desde Super Admin terminó en
`ERROR_FUENTE — El SIDOF contestó HTTP 406`. Las pruebas pasaban porque usan
copias guardadas (no hay red).

**Causa:** el servidor del SIDOF responde `application/json;charset=UTF-8`, pero
rechaza (406) una petición cuyo `Accept` es exactamente `application/json`. Con
`application/json, text/plain, */*` (lo que manda axios por omisión) contesta 200.
Probado con curl y con axios el 27/12/2026.

**Intento fallido:** después de corregir el cliente, la consulta siguió dando 406.
No era el arreglo: el servidor de desarrollo (`npm run dev`) no recarga solo; hubo
que reiniciarlo.

**Arreglo:** `dof-cliente.ts` manda `ACCEPT = 'application/json, text/plain, */*'`
y sigue comprobando que la respuesta sea JSON. Prueba nueva con un http falso que
fija la cabecera, y otra que exige ErrorFuente ante 406/500/HTML/caída. El error
se manejó como debía: corrida ERROR_FUENTE, nada guardado.

**La leccion:** un cliente de una fuente oficial se prueba al menos una vez contra
la fuente viva antes de entregarlo; las copias guardadas no ven las cabeceras.

---

## 204. Los avisos de un combustible se pegaban a los tres

**Sintoma:** en «Por revisar», cada renglón del acuerdo 194/2026 traía los tres
avisos «sin cuota IEPS anual … para cotejar Diésel / Gasolina …».

**Causa:** el servicio repartía los avisos por el PREFIJO del texto («Diésel: …»);
el aviso de cuota faltante no empezaba con el nombre, así que contaba como general
y se copiaba a todos. El ensayo lo dejó pasar: buscaba «Gasolina» sólo al inicio
del mensaje, y el mensaje nunca empezaba así (comprobación débil, cf. #176).

**Arreglo:** `validarSemanal` devuelve los avisos YA separados (`generales` y
`porCombustible`); nadie adivina por el texto. La prueba exige que el diésel tenga
exactamente su aviso, y el ensayo que el renglón traiga uno y ninguno mencione
«gasolina». El sabotaje «aviso de un combustible a todos» lo detecta jest.

---

## 205. El cotejo contra la cuota anual se quedaba viejo

**Sintoma:** con el histórico real de 2026 importado, los 159 renglones decían
«no se cotejó» aunque después se aprobaron las cuotas 2026, como pide la pantalla.

**Causa:** el cotejo (cuota − estímulo = cuota disminuida; % × cuota = estímulo) se
hacía sólo al leer del DOF. El histórico trae acuerdos y cuotas en la misma corrida,
antes de que nadie apruebe nada.

**Arreglo:** `recotejarPendientes` vuelve a cotejar los semanales PENDIENTES al
aprobar o corregir una cuota (y al corregir un semanal pendiente). Reemplaza sólo
los avisos del cotejo de SU combustible; los generales se quedan. En la
publicación sólo se guardan los generales. Con eso, 156 de 156 renglones de 2026
cuadraron contra la cuota sin un aviso.

---

## 206. Una URL «del SAT» inventada en las fuentes de indicadores

**Sintoma:** al agregar la fuente de la tarifa del ISR se escribió una ruta del
portal del SAT que nadie verificó.

**Arreglo:** se cambió por `https://dof.gob.mx/` (la tarifa se publica en el DOF,
Anexo 8 de la RMF). Regla de siempre: nunca adivinar rutas del SAT.

---

## 207. «Una sola cuenta» de ventas y compras nunca se guardaba

**Sintoma:** en Asignación de cuentas → Ventas (o Compras), elegir «una sola
cuenta» no hacía nada: al recargar, la empresa seguía separando por producto.

**Causa:** `accounting_cuentas_fijas.agrupador` era `VARCHAR(10)` (pensado para
«208.01») y los roles `VENTA_CUENTA_UNICA` / `COMPRA_CUENTA_UNICA` miden 18 y 19.
Postgres contestaba «value too long» y la pantalla no enseñaba el error (la
mutación no tenía `onError`). Salió al meter los papeles de producción (`PROD_*`),
que tampoco cabían.

**Arreglo:** migración `2026-12-29c` agranda la columna a `VARCHAR(40)` (no toca
ningún dato). El ensayo de la fase 7 guarda `VENTA_CUENTA_UNICA` y lo comprueba.
La pestaña nueva de Producción sí enseña el error si no se puede guardar.

---

## 208. El ensayo de recursos (fase 3) quedó viejo desde la fase 5

**Sintoma:** al correr los ensayos de TODAS las fases para cerrar la 7,
`scripts/ensayo/recursos.ts` da 71 bien y 5 MAL, todos en la conciliación de
energía de marzo de 2026: «el estimado sale de los recursos — 0».

**Causa:** la fase 5 cambió a propósito el estimado de energía: ya no son las
horas NORMALES de cada máquina sino lo que pidieron las órdenes que empezaron en
el mes (`kwhDeOrdenesDelMes`). El ensayo de la fase 3 sigue esperando
19.375 kWh/h × 160 h y no crea ninguna orden en marzo, así que el estimado da cero.
El motor hace lo que la fase 5 decidió; el que está viejo es el ensayo. No lo
causó la fase 7 (no toca energía ni recursos).

**Arreglo (27/12/2026, fase 8):** la sección 7 del ensayo crea una orden que
empieza el 10/03/2026 y pide **120 h** de extrusora —a propósito no las 160 horas
normales, para que el ensayo distinga de dónde sale el estimado— y espera
19.375 × 120 = 2,325 kWh, todavía en déficit contra lo facturado. El ensayo vuelve
a dar 76 bien.

**Lección:** la regla #199 (correr los ensayos de todas las fases al cerrar una)
no se cumplió al cerrar la fase 5 o la 6; si se hubiera corrido, esto salía ahí.

## 209. La leyenda de la tarjeta inteligente no se veía si el XML trae «&#237;»

**Sintoma:** al probar `traeLeyendaTarjeta` (diésel agropecuario, RMF 2026 regla
9.1.3) con el texto de la leyenda tal como sale en un XML, «no deberá considerarse
para el cálculo del estímulo», con las vocales escritas como entidades
(`deber&#225;`, `c&#225;lculo`, `est&#237;mulo`), la función decía que no traía la leyenda.

**Causa:** la primera versión sólo convertía `&#225;` (á) a letra. La «í» de
«estímulo» (`&#237;`) se quedaba como entidad y el patrón no casaba. Un CFDI pagado
con tarjeta inteligente de un apoyo habría entrado al estímulo, y la regla 9.1.3
dice que ese monto no cuenta.

**Arreglo (27/12/2026):** antes de buscar la leyenda se convierten TODAS las
entidades numéricas (decimales y hexadecimales, con tope en U+10FFFF para no tronar)
y además `&aacute;` e `&iacute;`. Lo detectó la prueba unitaria antes del commit.

**Lección:** cuando se busca texto con acentos dentro de un XML, decodificar las
entidades en general, no sólo las que trae el ejemplo que uno tiene a la mano.

---

## 210. El Kardex, lo vencido y las bitacoras: la hora de UTC en el resto del sistema

**Sintoma:** en local, ninguno. En Render:

- Un movimiento del 31 a las 19:00 salia en el Kardex del mes siguiente, con fecha del dia
  1, y faltaba en el saldo con que cierra el suyo.
- Desde las 18:00, lo que vence hoy ya salia «vencido» en Tesoreria, en la remesa y en el
  reporte de pagos programados.
- Las bitacoras de contabilidad, nomina, SUA, IDSE, PLD, altas y SatGo se leian seis horas
  adelante, a cualquier hora.

Es el #183 fuera de Produccion: 22 `CURRENT_DATE` en diez archivos y otras 22 horas
escritas con `TO_CHAR`.

**Lo que se hizo,** con tres ayudantes mas en `utils/fecha-mx.ts`:

- `enMexicoSinZona(columna)`, para el `timestamp` sin zona que llena `NOW()`. Con la base en
  UTC es lo mismo que `AT TIME ZONE 'UTC' AT TIME ZONE 'America/Mexico_City'`. Se escribe
  pasando por la zona de la sesion porque en local la columna ya guarda la hora de Mexico, y
  la otra forma le quitaria seis horas.
- `inicioEnMexico(dia)`, el instante en que empieza un dia. El corte se compara con la
  columna a secas y asi el indice sigue sirviendo. Su `::timestamp` no sobra: con un `date`
  la cuenta sale al reves.
- `hoyMx()`, el `HOY_MX` de JavaScript.

El Kardex tiene **tres puertas** (su pantalla, la pestana de Inventario y el Excel o PDF) y
cada una cortaba el mes por su cuenta. Ahora cortan igual, y las fechas se ven DD/MM/AAAA.
Con el se movio lo que Produccion saca del kardex y tiene que cuadrar con el: el costo de
ventas del mes, el material en ordenes abiertas y la hoja Kardex del papel de trabajo.

**Dos columnas que enganan:**

- `nomina_recibos.timbrado_at` **la escriben dos.** El cierre de NEXO le pone `NOW()`, no la
  hora que contesta el PAC, asi que se convierte. La importacion de CONTPAQ le pone la fecha
  del CFDI, sin hora: esa ya es la de Mexico, y convertida se iria al dia anterior. Las
  distingue `origen` (`nomina/timbrado-mx.ts`).
- `cumplimiento_config.proxima_ejecucion` **se veia bien y estaba mal.** Se anotaban las
  22:00 de UTC y se leian en UTC: dos errores iguales se tapan. Al corregir la lectura hubo
  que corregir tambien a quien la escribe.

**Lo que cambia de horario:** el trabajo diario de descarga del SAT se crea al empezar el dia
en Mexico. Antes se creaba a las 18:00 de la vispera y pedia hasta manana.

**No se tocaron** las fechas de los CFDI, los periodos ni los archivos del IDSE y del SUA.

**Como se probo:** `scripts/ensayo/hora-mexico.ts` corre los servicios de verdad con la base
en UTC y el reloj parado en el 26/12/2026 a las 19:30, con un `now()` propio que esa conexion
encuentra antes que el de Postgres. `CURRENT_DATE` no obedece a ese reloj, asi que uno que se
cuele se delata solo. Da 54 de 54; con el codigo de antes fallan 47, y las siete que pasan son
las de los ayudantes y la limpieza.

**La leccion:** la guardia del #183 solo miraba Produccion, y el mismo error seguia en 26
archivos mas. Cuando algo falla por la zona del servidor, falla en todos lados: se busca en
todo el codigo y la guardia lo vigila completo (`src/hora-mexico.test.ts`).

---

## 211. Las claves de percepción de nómina no eran las del SAT

**Síntoma:** el motor mandaba al CFDI de nómina claves propias que en el catálogo
`c_TipoPercepcion` del SAT significan otra cosa. Los vales de despensa salían con la
015, que para el SAT es «Becas»; las comisiones con la 046, «Ingresos asimilados a
salarios»; los bonos con la 012, «Seguro de gastos médicos mayores»; las jubilaciones
con la 040, que **no existe**. Trece claves en total. El crédito INFONAVIT salía como
deducción 004 «Otros», y la columna INFONAVIT de la lista de raya sumaba la 012, que son
los préstamos de la empresa. Ninguna prueba lo detectaba porque las pruebas usaban las
mismas claves que el código.

**Causa:** la lista de percepciones se escribió de memoria y nunca se cotejó contra el
Excel oficial. El catálogo de cuentas de la póliza copió las mismas claves. Los recibos
importados (CONTPAQ, bóveda de XML) sí traen la clave del SAT, así que una misma clave
quería decir dos cosas según de dónde viniera el recibo.

**Arreglo (28/12/2026):**
- `claves-sat.ts` guarda el catálogo oficial (`cat_Nomina.xls` del SAT, c_TipoPercepcion
  versión 2 rev. 4 del 12/06/2026, 48 claves). `motor.ts` y `nomina-conceptos.data.ts`
  usan las claves del SAT. INFONAVIT = 009, como lo indica el SAT en sus preguntas
  frecuentes del complemento de nómina. La lista de raya lee el INFONAVIT de la 009.
- `claves-sat.test.ts` revisa que cada concepto del motor exista en el catálogo **y**
  que sea el mismo concepto, comparando una palabra del nombre. No basta con que la
  clave exista: la 015 vieja existía, y era «becas».
- La migración `2026-12-31a_claves_nomina_sat.sql` traduce lo guardado: captura, cuenta
  de cada concepto, integración al SBC, exclusiones del ISN y los recibos de NEXO
  cerrados sin timbrar (JSON y XML). Es una permutación (la 015 va a 029 y la 029 va a
  014), así que se aplica de una vez por renglón, nunca una sustitución tras otra. Una
  prueba cuida que la tabla de la migración sea la misma que la del código. Ensayada con
  datos inventados: la despensa quedó en 029 sin encadenarse a 014.
- Lo **timbrado** no se toca: ese XML es el que tiene el SAT. Para ver cuáles se fueron
  con una clave vieja: `node scripts/claves-nomina-afectadas.js` (sólo lee).

**Lección:** una clave de catálogo del SAT se coteja contra el archivo del SAT, no
contra otra lista hecha a mano. La prueba tiene que comparar contra la fuente: si
compara contra el mismo código, sólo confirma que el código hace lo que hace.

---

## 212. Cesantía y vejez: un SBC entre dos renglones pagaba la tasa más alta

**Síntoma:** la escala patronal de cesantía y vejez escribe los renglones como
«2.51 a 3.00 UMA», «3.01 a 3.50 UMA»… con huecos de una centésima. Un SBC de 3.005 UMA
no caía en ningún renglón, y `porcentajeCv` le aplicaba la tasa MÁS ALTA de la tabla
(7.513 % en 2026, 11.875 % en 2030) en vez de 6.361 %. Sólo afecta la provisión
patronal estimada; el IMSS liquida con su propio cálculo.

**Causa:** la búsqueda pedía `desde ≤ SBC ≤ hasta`, leyendo los límites al pie de la
letra.

**Arreglo (28/12/2026):** los renglones se leen como tramos continuos («más de 3.00 y
hasta 3.50»): gana el primero cuyo tope alcanza al salario. Prueba en
`imss-patronal.test.ts`; con la regla vieja falla (sabotaje hecho).

**De paso:** la escala estaba sólo para 2026. La migración
`2026-12-31b_cuotas_imss_2023_2030.sql` siembra de 2023 a 2030 la tabla del transitorio
Segundo del decreto (DOF 16/12/2020), tomada de la reproducción que pasó el usuario.
Se cotejó contra el DOF: la columna 2030 es igual a la tabla definitiva del art. 168, y
la 2026 a la ya validada. La fuente de 2026 citaba un transitorio «Décimo Noveno» que no
es el que corresponde.

**Lección:** una tabla con límites de dos decimales casi nunca quiere dejar huecos.
Se prueba justo en la orilla y entre dos renglones, no sólo en medio de cada uno.

---

## 213. El punto de venta facturaba la noche con el dia siguiente

**Sintoma:** en Render, no en local. Lo que se vendia despues de las 18:00 no salia en las
ventas de hoy ni entraba en la factura global de ese dia: caia en la de manana. Lo del 31 en
la noche se facturaba el 1, con el mes siguiente en el nodo de la factura global. Las horas de
la lista, del buscador y de los cambios salian seis horas adelante.

Y en cualquier zona, el aviso antes de un cambio decia «Venta del 27/ec/Sun» y nunca
reconocia una venta de hoy.

**La causa:** la misma del #210. `sold_at` y `pos_returns.created_at` son `timestamp` sin
zona y las llena `NOW()`; `sold_at::date` es el dia de la base. Lo del aviso es aparte: `pg`
entrega esa columna como `Date`, y `String()` de un `Date` no da AAAA-MM-DD.

**La solucion:** las ventas de hoy, el cierre y las devoluciones cortan con
`enElDiaMx(columna, dia)`, de medianoche a medianoche de Mexico. La hora sale de la base ya
escrita con `TO_CHAR`, y con eso el aviso tambien lee bien.

**El hueco que tapaba el error.** Con el dia bien cortado, lo que se cobra entre las 23:55 y
la medianoche ya no alcanza el cierre de su dia, y el del siguiente no lo ve. Lo mismo le
pasaria a lo vendido la noche anterior a desplegar esto. Por eso el cierre de las 23:55 cierra
primero lo que quedo abierto de ayer, en su propia factura global y con la fecha de ayer, y
luego hoy. Mas atras no va: un dia que nunca se cerro sigue abierto, y se cierra con
`POST /pos/close-day` y su fecha.

**Lo ya facturado no cambia.** Las globales que salieron con el dia o el mes siguiente se
quedan como estan.

**Como se probo:** once casos mas en `scripts/ensayo/hora-mexico.ts` (65 de 65), que con el
codigo de antes fallan los once: lo del 31 a las 19:00 salia como 01/2027. El cierre corre de
verdad, pero sin timbrar.

**La leccion:** dos errores se pueden tapar entre si. Antes de corregir un corte hay que ver
que recogia por accidente el equivocado.

---

## 214. El subsidio al empleo se le sumaba al neto del trabajador

**Síntoma:** a quien le tocaba subsidio al empleo, el neto le salía más alto de lo debido. El
motor lo restaba del ISR, que es lo correcto, y además lo sumaba al neto como «otros pagos».
Son hasta $535.65 al mes por persona en 2026, para quien gana hasta $11,492.66 al mes. El
recibo tampoco se podía timbrar: su `Total` no era percepciones menos deducciones.

**Causa:** se mezclaron dos reglas. Con el decreto anterior (DOF 11/12/2013), lo que sobraba del
subsidio se le entregaba al trabajador. Con el vigente (DOF 01/05/2024, artículo segundo, segundo
párrafo), el subsidio sólo baja el ISR y lo que sobre no se entrega. El motor lo restaba del ISR
con la regla nueva y lo pagaba con la vieja.

**Arreglo (28/12/2026):**
- `motor.ts`: neto = percepciones − deducciones. El subsidio queda como dato informativo.
- Al cerrar, `total_otros_pagos` va en 0 y lo aplicado se guarda en
  `nomina_recibos.subsidio_aplicado` (migración `2026-12-31d`), de donde lo lee el reporte de ISR.
- La cuenta 110.01 del subsidio ya sólo la piden los recibos viejos o importados.
- **Lo ya cerrado no se toca** (decisión del usuario). Un recibo cerrado con el subsidio sumado no
  se manda al PAC: NEXO lo dice, con el neto correcto. Un periodo cerrado no se puede reabrir, así
  que corregirlo es un paso aparte.
- `node scripts/subsidio-de-mas.js` dice por empresa y periodo cuánto fue de más; con `detalle`,
  por trabajador. Sólo lee.

**Cómo se probó:** el neto de cada recibo contra percepciones menos deducciones, en el motor y
contra Postgres (`scripts/ensayo/claves-nomina.ts`, 40 de 40). Devolver el subsidio al neto o a
otros pagos hace caer las pruebas.

**Lección:** el neto del recibo y el `Total` del XML son la misma cifra calculada por dos caminos, y
nadie los comparaba. Donde haya dos caminos, la prueba es que lleguen al mismo número.

---

## 215. Claves de nómina, segunda vuelta: lo que el #211 dejó a medias

**Síntoma:** al revisar el #211 concepto por concepto contra la guía de llenado del SAT salieron más
casos:

- **Lo timbrado con clave vieja se leía mal por dentro.** La póliza, el impuesto sobre nómina y el SBC
  tomaban la clave tal cual: una despensa timbrada con 015 se iba a la cuenta de becas.
- **Dos conceptos juntaban claves distintas:** «Caja / fondo de ahorro» (006 y 005) y «Seguro de
  retiro / vida» (024 y 011). Lo dental iba con los anteojos y es de la 004.
- **Faltaban la 054 y la 055,** días de descanso laborados, vigentes desde el 01/01/2026.
- **Los asimilados** salían con sus conceptos sueltos y con la 001 en ceros. La guía pide todo en 046
  (nota 8, p. 83), y el SAT rechaza una percepción en ceros (validaciones NOM75 y NOM110).
- **El seguro de daños del INFONAVIT** se había ido a la 009 junto con el crédito. El SAT no lo menciona,
  y la guía manda a la 004 lo que no está en el catálogo (p. 67).
- **Las jubilaciones (039 y 044)** se mandaban al PAC sin el nodo que el SAT exige con ellas (NOM79).
- **«Asignar desde respaldo»** seguía buscando con las claves viejas: ponía la cuenta de los bonos en
  la 012, que ya es seguro de gastos médicos mayores.
- **La clasificación de conceptos para el SBC nunca se guardaba** (mandaba un nulo a una columna que no
  lo acepta). De haberse guardado, un administrador le habría cambiado el criterio a todas las
  empresas. Y lo que nadie había clasificado se quedaba fuera del cálculo sin decirlo.
- **Al importar un recibo,** cualquier 004 «Otros» se anunciaba como INFONAVIT, y la 009 no.
- **La póliza de la quincena** ponía a un renglón que junta varios conceptos el nombre del primero.

**Causa:** el #211 corrigió la tabla del motor. Las demás piezas que usan una clave tenían su propia copia
o su propio supuesto de qué significa.

**Arreglo (28/12/2026):**
- NEXO traduce **al leer y al armar el XML**, no en la base. `claveDeHoy()` reconoce lo viejo por la
  clave **y** el nombre, y sólo en recibos hechos por NEXO: en uno importado, la 015 sí es becas.
- Un recibo cerrado y sin timbrar rearma sus bloques de percepciones y deducciones al verlo, al
  imprimirlo y al timbrarlo. No se guarda nada y el resto del XML queda como se cerró.
- El crédito del INFONAVIT va en 009 y su seguro en 004. En la póliza, la lista de raya y la rejilla
  siguen juntos: se le deben a la misma institución.
- Una jubilación se detiene antes del PAC, con su motivo, y la prenómina lo avisa desde la captura.
- La clasificación del SBC es por empresa (`nomina_sbc_clasificacion`, migración `2026-12-31e`) y manda
  sobre el criterio general. Lo que falte por clasificar se avisa con su nombre y su importe.
- `node scripts/claves-nomina-afectadas.js` ahora busca la clave con su nombre, y lista las cuentas que
  quizá quedaron en el concepto equivocado.

**Lo que NO se movió, porque cambia el ISR y lo decide el usuario:** NEXO exenta el 10 % de puntualidad
(010) y asistencia (049), y todas las cuotas sindicales que paga el patrón (013); el SAT las trata como
gravadas. Y topa el aguinaldo y la prima vacacional en salarios mínimos, no en UMA.

**Cómo se probó:** seis recibos normales dan el mismo XML, byte por byte, que antes del cambio. Se
rompieron 72 reglas a propósito, 60 contra las pruebas y 12 contra la base, y las 72 caen. El ensayo
nuevo usa un PAC de mentira: no se timbró nada, ni en pruebas.

**Lección:** cuando una clave cambia de significado, la clave sola ya no alcanza para leer el pasado.
Hace falta saber también cómo se llamaba y quién la escribió.

## 216. El antilavado tomaba la UMA de un año que todavía no empezaba

**Síntoma:** los umbrales de PLD (Art. 17 LFPIORPI, en veces la UMA) se calculaban con el renglón
más reciente de `nomina_ejercicios`. En cuanto alguien capturaba la UMA del año siguiente —en
diciembre ya existe el renglón de 2027— una operación del 15 de enero se medía con una UMA que rige
hasta el 1 de febrero. Y no había renglón para 2016, 2017 ni 2018: una operación vieja no tenía
contra qué medirse.

**Causa:** «la UMA vigente» se leía como «el último año de la tabla». La UMA no cambia el 1 de enero:
el INEGI la publica en el DOF en los primeros días de enero y rige **desde el 1 de febrero** (Ley para
Determinar el Valor de la UMA, art. 5). La de 2016 rigió desde el 28/01/2016, el día siguiente al
decreto de desindexación.

**Arreglo (28/12/2026):**
- `backend/src/utils/uma.ts`: `anioUmaVigente(fecha)` y `umaDiariaVigente(fecha)`. Fecha fiscal, sin
  zona. Antes del 28/01/2016 truena con su motivo (lo que regía era el salario mínimo). Si falta el
  año, truena; no inventa.
- `pld.service.ts` y `pld-aviso.service.ts` miden cada operación con la UMA del día de la operación.
- Migración `2026-12-31c_uma_2016_2026.sql`: la serie 2016–2026 cotejada contra la tabla del INEGI y
  la nota del DOF de cada año (código, fecha y vigencia en `fiscal_indicador_evidencia`). Crea 2016,
  2017 y 2018 con su salario mínimo de la CONASAMI. Todo nace **sin confirmar**; el 2026 ya
  confirmado no se toca.

**Cómo se probó:** `uma.test.ts` (31/01 da el año anterior, 01/02 el nuevo, 2016 desde el 28/01,
antes de eso truena, año faltante truena). La pantalla Contabilidad → Indicadores enseña 2016–2018.

**Lección:** «vigente» es una fecha, no un renglón. Cada indicador anual tiene su propio día de
arranque: la UMA el 1 de febrero, el salario mínimo y la UMI el 1 de enero.

## 217. Al XML de la nómina le faltaban los nodos que el SAT exige, y los totales no cuadraban

**Síntoma:** revisando el complemento de nómina 1.2 contra la guía de llenado (rev. 16/01/2026) y la
matriz de errores (rev. E):

- **Faltaban nodos:** HorasExtra con la 019 (NOM84), Incapacidades con la 014 y la 006 (NOM86/94),
  JubilacionPensionRetiro con la 039/044 (NOM79) y SeparacionIndemnizacion con la 022/023/025 (NOM78).
  Por eso el #215 había tenido que detener las jubilaciones antes del PAC.
- **TotalPercepciones dejaba fuera la indemnización:** debe ser sueldos + separación + jubilación
  (NOM37), y TotalSueldos debe excluir esas claves (NOM69).
- **OtrosPagos no salía:** el subsidio al empleo (002) debe ir siempre en el régimen 02, con Importe 0
  y SubsidioCausado (FAQ 830 del SAT, NOM105).
- Atributos en ceros o vacíos que el SAT rechaza: TotalDeducciones sin deducciones (NOM38/39),
  RegistroPatronal vacío, y sin Antigüedad ni RiesgoPuesto cuando sí hay registro patronal (NOM44).
- **La Fecha del comprobante iba en UTC:** de noche salía con el día siguiente.

**Causa:** el XML se armaba con un esqueleto fijo y sólo se le metían percepciones y deducciones. Los
totales se sumaban por su lado, sin las reglas de la matriz.

**Arreglo (28/12/2026):**
- Módulo puro `nomina/nodos-nomina-xml.ts` (`armarNodosNomina`): arma Percepciones con sus nodos
  hijos, Deducciones, OtrosPagos e Incapacidades, calcula los totales con las reglas NOM20–NOM109 y
  regresa la lista de problemas en vez de mandar un XML que el SAT rechace.
- `cierre.service.ts`: `ponerNodos()` reemplaza el cuerpo del complemento y fija los totales del
  Comprobante, del Concepto y de la Nómina. Es idempotente. La prenómina avisa los mismos problemas
  desde la captura, y timbrar se detiene con el motivo.
- Captura (`CapturaDeConceptos.tsx`): campos del CFDI por clave. Desglose de horas extra (019), tipo y
  días de incapacidad (014/006), monto diario de la pensión (044), y años de servicio y último sueldo
  (022/023/025). Tiempo extra ya manda su desglose solo.
- RiesgoPuesto sale del catálogo de puestos. Fecha en hora de México.
- **Decisión del usuario:** se agrega la 044 (jubilación en parcialidades, exenta 15 UMA diarias) y la
  039 queda manual (quien captura dice cuánto grava).

**Lo que es interpretación y espera al contador** (PENDIENTES): IngresoAcumulable = lo gravado e
IngresoNoAcumulable = 0; último sueldo = salario diario × 30 cuando no se captura; SubsidioCausado =
el subsidio completo que «le correspondió» (decreto, art. Tercero), no el topado al ISR.

**Cómo se probó:** 35 pruebas del módulo de nodos y 21 de `xml-por-timbrar`; seis sabotajes, todos
detectados. El complemento armado pasó la validación del XSD de nómina 1.2 con 0 errores (y el control
positivo, con el orden roto, sí marcó error). Ensayo `claves-nomina.ts` 41 de 41. `probar-captura-y-
timbre.ts` pasó un recibo con horas extra e incapacidad por **el simulador de NEXO, no por el PAC**
(corregido el 28/12/2026, ver #218). 3,078 pruebas del backend.

**Lección:** el complemento de nómina no es una lista de conceptos: cada clave arrastra un nodo y una
regla de totales. Validar contra la matriz del SAT antes de mandar, y decir el problema en NEXO, no
esperar al rechazo del PAC.

## 218. La nómina se mandaba a SW por la ruta que pide un XML ya sellado

**Síntoma:** no se podía timbrar de verdad ningún recibo de nómina. `timbrarRecibo` llama a `timbrarXml`,
que mandaba el XML por `stamp()` a `/cfdi33/stamp/v4`. Esa ruta timbra un CFDI «previamente sellado», y el de
la nómina sale sin sello. Las pruebas no lo notaban porque en local contesta el simulador (`MOCK`), que acepta
lo que sea e inventa el folio. Se vio leyendo el código contra la documentación de SW, no por un rechazo.

**Causa:** SW tiene dos servicios que reciben XML y se llaman casi igual:
- [Timbrado](https://developers.sw.com.mx/knowledge-base/servicio-de-timbrado/), `/cfdi33/stamp/v4`: el XML va ya
  sellado.
- [Emisión Timbrado](https://developers.sw.com.mx/knowledge-base/emision-timbrado-cfdi/), `/cfdi33/issue/v4`: va
  sin sellar y lo sella SW con el certificado de su bóveda.

Es el mismo tropiezo de pagos y notas de crédito, que se resolvió mandándolos en JSON.

**Arreglo (28/12/2026):**
- `stampUnsealed()` en `sw-sapien.provider.ts`: un solo envío a `/cfdi33/issue/v4`, como lo pide su
  documentación (multipart; `Sello`, `NoCertificado` y `Certificado` vacíos). Facturas, pagos y notas de crédito
  siguen por donde iban.
- **Si se pierde la respuesta,** el recibo queda pendiente y al reintentar se manda el mismo XML. Según
  [sus códigos de error](https://developers.sw.com.mx/knowledge-base/listado-de-codigos-de-errores/), SW contesta 307
  («contiene un timbre previo») con aquel timbre en `data`; NEXO toma ése y no nace otro CFDI. Sólo funciona si el
  XML es idéntico entre un intento y otro.
- Si a SW le falta el certificado de la empresa, NEXO lo sube y reintenta, igual que en las facturas.
- Una empresa en PRUEBAS sólo timbra con el RFC de prueba EKU9003173C9. A una real se le dice antes de mandar
  nada, ni siquiera su certificado.
- El rechazo se enseña completo: código, explicación e importes.
- `FormaPago="99"` ya no va en el XML: «Este campo no debe existir» (guía de llenado de nómina del SAT, rev.
  16/01/2026, pág. 7; la matriz de errores no lo revisa). A los recibos cerrados y sin timbrar se les quita al
  timbrarlos. Lo timbrado no se toca.

**Lo que se descartó:**
- **Mandar la nómina en JSON,** como las facturas: había que reescribir el complemento en otro formato, y lo que
  se timbra dejaría de ser lo que se ve en pantalla.
- **El cliente de axios que ya había:** fija la cabecera `application/jsontoxml` y con ella axios convierte el
  formulario en JSON; el archivo no llega.
- **El encabezado [customid](https://developers.sw.com.mx/knowledge-base/timbradov4-customid/):** con él, un reenvío
  regresa sólo el folio; por el sello regresa el timbre completo.

**Cómo se probó:** 24 pruebas nuevas y 37 sabotajes, todos detectados. Ensayo `scripts/ensayo/nomina-pac.ts`
contra Postgres, con un SW de mentira: 18 de 18, y 13 sabotajes, todos detectados. Un recibo validado contra los
esquemas del SAT (`cfdv40.xsd` y `nomina12.xsd`). 3,102 pruebas del backend.

**Lo que NO se probó: nada con SW.** En este equipo no hay token. Para preguntarle, en el Web Shell de Render:
`node scripts/probar-nomina-sw.js`. Manda una nómina inventada al ambiente de PRUEBAS, nunca al real.

**Lección:** en local «timbrado» quiere decir simulado. El #217, la BITÁCORA y el ARRANQUE decían que un recibo se
había timbrado en el ambiente de pruebas del PAC y fue el simulador; se corrigieron, y también el mensaje de
`probar-captura-y-timbre.ts` que lo hacía creer. Antes de escribir «timbrado», ver qué PAC contestó.

---

## 219. Santander: los movimientos caían en 2020 y el recuadro de la carátula entraba como cargo

**Síntoma:** un estado de Santander de julio de 2023 cuadraba (254 movimientos) pero cada movimiento salía con año
**2020**. Había además un «cargo» de 50.00 el día 31 que era el recuadro de la carátula
(«CORTE AL 31/07/2023= SALDO ACTUAL… COMISIONES COBRADAS 50.00»), y el cargo real de la comisión salía en ceros.

**Causa:**
1. Santander pega la fecha de año completo al folio de 7 dígitos: «03-JUL-20231234567COMISION…». La regla de
   Banorte (`DD-MMM-YY` + 3 o más dígitos → se corta tras el año corto) veía «03-JUL-20» + «231234567».
2. El concepto «…CUOTA SIMPLIFICADA JUN 2023» viene pegado al importe: «202350.00» no es un importe creíble y el
   cargo se quedaba sin cifra.
3. El recuadro trae fecha `dd/mm/aaaa` y un importe, así que pasaba por renglón.
El total cuadraba **de casualidad**: el 50 del recuadro tapaba al 50 que se perdía.

**Solución** (`separarImportesPegados`, sólo cuando el membrete es de Santander): se separan año completo y folio
antes de la regla de Banorte; se separa «MES AAAA» del importe que le sigue; y «CORTE AL dd/mm/aaaa=» se escribe
con puntos para que nadie lo tome por renglón. Prueba en `extractor-santander-inversion.test.ts`; tres sabotajes
detectados.

**Qué NO hacer:** cambiar la regla de Banorte para todos. En Banorte «01-JUL-201498061…» sí es año 20 + referencia.

**Lección:** «cuadra» no basta. Hay que ver también el año de las fechas y que cada cargo esté en su día.

---

## 220. Un recuadro pegado a un movimiento se reconocía como «ISR retenido»

**Síntoma:** al barrer 46 estados reales con el clasificador de las pólizas automáticas de inversiones, un solo
renglón (de 3,425) salió como `isr_rendimiento`: era el recuadro de Santander del #219, que trae
«I.S.R. RETENIDO(.15%)» dentro de un concepto de cientos de caracteres.

**Solución:** `claseAutomatica` (treasury/rendimientos.ts) no clasifica un concepto de más de 120 caracteres. Un
renglón de interés o de retención es corto. Además se arregló la causa (#219). El barrido quedó en 0 de 3,424.

**Lección:** antes de dar por buena una regla que asienta pólizas solas, pasarla por TODOS los estados reales que
haya en el equipo y revisar cada renglón que marque.

## 221. La prueba de aislamiento del inventario de casetas no veía el registro

**29/12/2026.** Sabotaje de la regla #131: se quitó el filtro `company_id` de la consulta del registro de
vehículos (`inventarioAviso`, `fiscal_vehiculos_casetas`) y el ensayo `scripts/ensayo/marino-casetas.ts`
siguió en **42 OK, 0 MAL**.

**Causa.** La única comprobación «el de B no aparece en A» corría cuando B sólo tenía el vehículo en Carta
Porte (`cp_vehiculos`), antes de importarlo al registro. Probaba el filtro de la otra consulta, no el de esta.

**Solución.** Se agregó «el registro de B tampoco aparece en A» después de importar. Con el sabotaje: 42 OK,
**1 MAL**; restaurado: 43 OK, 0 MAL.

**Lección.** Una prueba de aislamiento vale sólo si la otra empresa YA tiene datos en la tabla que se filtra.
Ponerla después de sembrar, no antes.

## 222. El ensayo del ISR 2027 seguía esperando el subsidio presunto

**29/12/2026.** Al quitar la marca «presunta» de la tarifa 2027 (art. 152), `scripts/ensayo/isr-2027.ts` dio
3 MAL que no eran de la tarifa: `subsidioPresunto` esperaba `true`, el aviso del subsidio presunto y «se
retiene lo mismo»: 93.52 en 2027 contra 193.37 en 2026.

**Causa.** El ensayo estaba atrasado desde el decreto del subsidio (DOF 28/12/2026): el subsidio 2027 ya es
oficial, y en enero es de 635.50 contra 535.65. 193.37 − 93.52 = **99.85** = 635.50 − 535.65 exacto.

**Solución.** El ensayo compara ahora el ISR **de tarifa** (neto + subsidio aplicado), que sí debe ser igual;
el neto cambia y debe cambiar. El subsidio 2027 se espera no presunto.


## 223. Casetas truena («reading 'length'») y marino da «Not Found»: frontend nuevo contra backend viejo

**29/12/2026.** Tras subir el ZIP del 29/12 (4), la pestaña de casetas mostró «Algo falló en la pantalla…
Cannot read properties of undefined (reading 'length')» y la de marino «Not Found -
/api/v1/accounting/cedulas/marino/2026».

**Causa.** El comando de empuje que se le dio al usuario estaba mal: `git push gdmalmacen erp-unificado`
sube a la rama remota `erp-unificado`, y Render despliega desde `main` (dev) o `produccion`. El commit
quedó en `gdmalmacen/erp-unificado` y `main` siguió en el commit anterior. El frontend nuevo (en
hcgm.com.mx) le pedía al backend viejo una ruta que no existía (marino → 404) y un inventario de casetas
sin el campo `faltantes` (→ `undefined.length`). El orden de rutas estaba bien; no era un bug de rutas.

**Solución.** (1) El comando correcto es `git push gdmalmacen erp-unificado:main` (dev) o
`erp-unificado:produccion`. (2) La pantalla de casetas normaliza lo que llega (`faltantes` = [] si no
viene) y avisa «falta desplegar el backend»; marino traduce el 404 al mismo aviso en vez de «Not Found».

**Regla.** Siempre dar el empuje con el destino explícito `rama-local:rama-remota`. Una pantalla nunca
debe tronar por un campo que el servidor no mandó: se normaliza al recibir.

## 224. El historial de conciliación guardaba «Wed Dec 09» como fecha (y tumbaba el cotejo)

**29/12/2026.** El ensayo `scripts/ensayo/conciliacion-v12.ts` dio EXCEPCIÓN en «Cotejar con el libro»:
`la sintaxis de entrada no es válida para tipo date: «Wed Dec 09»`.

**Causa.** pg entrega una columna DATE como `Date` de JS; `String(m.fecha).slice(0, 10)` da «Wed Dec 09».
Es la misma trampa que ya documenta el comentario de `conciliacion-contable.service.ts` (~línea 437), pero el
código nuevo del historial la repitió. Las pruebas unitarias no la veían porque los mocks mandan texto.

**Solución.** `aFechaYmd()` en `conciliacion-historial.ts` convierte Date (partes locales, como lo creó pg) o
texto a `AAAA-MM-DD`; todas las llamadas pasan la fecha tal cual y el historial la normaliza. Prueba en
`conciliacion-v12.test.ts`.

**Regla.** Una fecha que viene de pg se lee con `TO_CHAR(...,'YYYY-MM-DD')` en el SELECT o se normaliza en
un solo lugar; nunca `String(fecha).slice(0,10)`.

## 226. Producción: el consumo de gas se capturaba en m³ y el motor lo cobraba como kWh (10 veces menos)

**29/12/2026.** Al cargar el ejemplo del frasco (`demo-frasco.service.ts`), la fusión de 100,000 frascos costó
$2,825 de gas cuando debía costar ≈ $29,700: el horno consume 762 m³ de gas por hora y salió cobrado como si
fueran 762 kWh. (El número #225 lo tomó otra sesión en la rama `nomina-enero`, sin juntar todavía.)

**Causa.** `recurso_consumo_energia.consumo` es **kWh** por hora (o por unidad) para el motor: `conversion.ts`
hace `kWh = consumo × horas` y `importe = kWh × costo del kWh`, y el costo del kWh sale de dividir el precio de
la fuente entre sus kWh por unidad. Pero la ventana «Consumo de energía» de Centros de costo y recursos rotulaba
el campo con la **unidad de compra** de la fuente («Consumo (MTQ)») y la lista lo mostraba como «762 MTQ». Quien
capturara el gas en m³ —lo natural con ese rótulo— se quedaba corto por el factor de 10.5 kWh/m³.

**Solución.** La pantalla rotula en **kWh** toda fuente que tiene kWh por unidad (luz, gas, diésel) y en su
unidad de compra la que no (agua); debajo del campo enseña la equivalencia («= 761.9 m³ a 10.5 kWh por m³»).
El motor no cambió. El ejemplo del frasco captura 8,000 kWh/h de gas en el horno. Ensayo:
`scripts/ensayo/demo-frasco.ts` («el gas del horno se cobra como kWh»).

**Ojo con lo ya capturado.** Si alguna empresa capturó consumos de gas o diésel en m³ o litros, sus órdenes
quedaron cortas de energía: hay que volver a capturar ese consumo en kWh (m³ × kWh por m³). A la fecha no hay
piloto real de Producción.

**Regla.** Una cifra que el motor lee en una unidad se rotula en ESA unidad en la pantalla; si el usuario piensa
en otra, se le enseña la conversión, no se le cambia el rótulo.

## 227. La ventana «Cancelar factura» enseñaba una regla de cancelación que no existe

**29/12/2026.** Al revisar la RMF 2027 contra NEXO apareció que la nota de la ventana de cancelación decía:
«en el mismo mes la cancelación no requiere aceptación del receptor; en meses posteriores, el receptor tiene 24 h».
Ninguna de las dos cosas está en la regla.

**Causa.** El texto se escribió de memoria, sin citar la regla. Lo que dicen las reglas 2.7.1.33 y 2.7.1.34 de la
RMF 2027: el receptor tiene **3 días** para aceptar o rechazar y, si
no contesta, se da por aceptada; **no** se requiere aceptación hasta $1,000 (salvo CFDI con complemento de pagos y
combustibles), en nómina, egresos, traslados, retenciones, público en general, extranjeros, o si se cancela **a más
tardar el día hábil siguiente** a la emisión. Lo que no existe es el criterio de «el mismo mes».

**Daño.** Sólo de orientación: NEXO no decide si hace falta la aceptación, la pide al SAT
(`sat-status.service.ts`: «Cancelable sin/con aceptación») y la muestra tal cual. Pero alguien pudo esperar que una
factura de semanas atrás se cancelara sola «porque es el mismo mes».

**Solución.** La nota de `Invoices.tsx` cita las dos reglas y enumera los casos sin aceptación.

**Regla.** Un texto de pantalla que explica una regla fiscal cita el número de la regla y el año de la RMF; si no
se puede citar, no se escribe.

## 228. Se canceló el complemento de pago y la factura siguió «pagada»

**31/12/2026.** Reporte del usuario (RFC RAHJ9010072V9): la factura F-000321 tenía el complemento P-000012; el
complemento se canceló y la factura seguía apareciendo como pagada.

**Causa.** Desde que un pago puede liquidar varias facturas (migración 2026-08-04b), el desglose vive en
`payment_invoices` y `payments.invoice_id` apunta sólo a la PRIMERA factura «por compatibilidad». El módulo de pagos
nunca adoptó esa regla:
- `cancelPayment` recalculaba sólo `payments.invoice_id`: las demás facturas del pago se quedaban en PAID.
- `sumPaidForInvoice` / `contarPagosPrevios` sumaban por `payments.invoice_id`: la primera factura se llevaba el
  importe COMPLETO del pago y las demás no lo veían (saldo, NumParcialidad y validación de «excede su saldo»).
- Lo mismo en las notas de crédito (alta y cancelación), en la lista de facturas (pagado/saldo) y en la ventana de
  saldo de la factura.
El saldo del cliente (`customers.service`, SALDO_SQL) y el cobro de servicios ya usaban la regla buena; los pagos no.

**Intento descartado.** La primera versión de la consulta usaba `pi.id IS NOT NULL OR p.invoice_id = …`: el EXPLAIN
mostró un recorrido completo de `payments` por cada factura de la lista. Se reescribió como dos sumas, cada una con
su índice.

**Solución.** `payments/pagado-de-factura.ts` (`sqlPagadoDeFactura`, `sqlPagosDeFactura`): una sola definición de
«lo pagado a una factura», usada por pagos, notas de crédito, lista de facturas y la ventana de saldo. La cancelación
recalcula TODAS las facturas del pago (`facturasDelPago` + `estatusSegunPagos`) y pone al día el saldo del cliente.
Para lo ya dañado: `scripts/estatus-por-pagos.js <RFC> [--aplicar]` (también avisa de complementos cancelados en el
SAT que en NEXO siguen vigentes, o sea cancelados fuera de NEXO).

**Pendiente.** Reportes (`reports.service.ts`, `historial-facturas.service.ts`) y `facturacion-usuarios.service.ts:802`
siguen sumando por `payments.invoice_id`: en pagos de varias facturas muestran lo pagado en la primera.

**Regla.** «Lo pagado a una factura» se pide a `sqlPagadoDeFactura`; no se vuelve a escribir a mano.
