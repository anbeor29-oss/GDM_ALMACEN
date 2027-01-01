# BITÁCORA — GDM NEXO

Histórico cronológico de cambios funcionales, decisiones técnicas y deploys.
Formato: cada entrada tiene fecha, contexto, decisión y consecuencia.

> **Sobre el nombre.** Este repositorio es **GDM NEXO**. Las entradas más
> antiguas dicen "GDM_FAC" porque este código nació de ahí, cuando era sólo
> facturación. **Son dos productos distintos** de GRUPO HCGM: GDM Facturación
> sigue existiendo por su cuenta y factura de verdad en `gdmfac-*`. Lo que se
> documenta aquí, de la fase de ERP unificado en adelante, es NEXO.

---

## 01/01/2027 (17) — Cuentas prediales guardadas + régimen fiscal adicional del emisor

**Pedido del usuario:** (1) que las cuentas prediales ya capturadas queden en memoria y se elijan, y si no está,
agregarla con el «+» verde; (2) habilitarlo para quien factura rentas en RESICO, y en Datos de la empresa un régimen
fiscal adicional, porque hay personas físicas con actividad empresarial y, además, rentas.
**Hecho:**
- Migración `2027-01-01l_regimenes_y_cuentas_prediales.sql`: `companies.regimenes_adicionales` (arreglo, vacío),
  `invoices.emisor_regimen` (NULL = el principal) y tabla `cuentas_prediales` (número con el patrón del SAT +
  descripción del inmueble; única por empresa). Los prediales ya facturados entran a la lista.
- `cuentas-prediales.service.ts` + `GET/POST /invoices/cuentas-prediales`. Al guardar una factura, los prediales que
  no estaban entran solos a la lista (`recordarPrediales`).
- Nueva factura: `ComboCuentaPredial` (lista «número — inmueble» + «+» verde para dar de alta número y descripción).
  Se muestra de entrada si el régimen con que se factura es 606 o 626 (RESICO PF incluye rentas: LISR 113-E/113-J),
  si la clave SAT es 8013… o si el renglón ya trae predial; los demás conservan «+ Cuenta predial».
- Datos del emisor: «Régimen fiscal adicional» (agregar/quitar). Nueva factura: si hay adicionales, el bloque Emisor
  deja elegir el régimen de ESA factura; el CFDI (`Emisor/RegimenFiscal`) y los 4 PDF usan ése. El servidor sólo
  acepta el principal o uno de los adicionales.
**Verificado:** 8 pruebas nuevas (régimen por factura, normalización de regímenes, alta de predial, CFDI con 606 y
sin él). Sabotajes: CFDI con el régimen de la empresa / aceptar cualquier régimen → 2 fallan. En la base local
(transacción deshecha): alta con descripción, recordar sin duplicar, lista por índice, la restricción rechaza
«01-02», arreglo de regímenes. jest 160 / 3,310; tsc back y front; ZIP 9,077 KB.
**No verificado:** pantallas en el navegador; timbrado con régimen 606 (el SAT revisa que el régimen esté en la
Constancia). El complemento de pago y la nota de crédito de una factura emitida con el régimen adicional siguen
saliendo con el régimen principal.

## 31/12/2026 (16) — Cancelar un complemento de pago dejaba facturas «pagadas»

**Reporte del usuario:** RFC RAHJ9010072V9, factura F-000321 con complemento P-000012; se canceló el complemento y
la factura seguía pagada.
**Causa y arreglo:** ERRORES_Y_SOLUCIONES #228. La cancelación sólo recalculaba la primera factura del pago y lo
pagado se sumaba por `payments.invoice_id`. Ahora hay una sola regla (`payments/pagado-de-factura.ts`, desglose de
`payment_invoices`), usada por pagos, notas de crédito, lista de facturas y ventana de saldo; la cancelación
recalcula todas las facturas del pago y el saldo del cliente. Script `scripts/estatus-por-pagos.js` para reparar.
**Verificado:** 4 pruebas nuevas (cancelar pago de dos facturas → las dos a timbrada; con otro pago vigente → pago
parcial; la regla del SQL). Sabotajes: volver a recalcular sólo la primera → 2 fallan; sumar el pago completo → 1
falla. En la base local, dentro de una transacción deshecha: pago de dos facturas → regla vieja daba el total a la
primera y 0 a la segunda; la nueva da a cada una su parte y al cancelar las dos quedan timbradas. Script probado con
un caso armado en la base local (lista → --aplicar → vuelve a correr limpio) y el caso se borró. EXPLAIN: todo por
índice. jest 159 / 3,303; tsc.
**No verificado:** la F-000321 real (está en Render; no tengo acceso a esa base). Si el P-000012 se canceló fuera de
NEXO (portal del SAT o panel de SW), en NEXO sigue vigente y el script lo avisa: se cancela con «Cancelar sólo en el
sistema». Reportes con la regla vieja, pendientes (#228).

## 31/12/2026 (15) — Factura de renta (casa o local) con número de cuenta predial

**Pedido del usuario:** emitir factura de renta de casa habitación o local comercial, de persona física o moral
del RESICO, con el número del predial, «te ayudas del anexo 20».
**Hecho:**
- Migración `2027-01-01k_cuenta_predial_concepto.sql`: `invoice_items.cuenta_predial` (VARCHAR 150, vacía en todo
  lo anterior) con restricción `[0-9a-zA-Z]{1,150}`, el patrón del atributo `Numero` en `cfdv40.xsd`.
- `invoices.service.ts`: `normalizarCuentaPredial` quita guiones, puntos y espacios de la boleta y pasa a
  mayúsculas; cualquier otro signo (diagonal, acento) se rechaza con mensaje, no se adivina. Se guarda en el alta y
  en la edición.
- `build-cfdi-json.service.ts`: el concepto lleva `CuentaPredial: { Numero }` después de `Impuestos` (orden del
  XSD). Va como objeto porque así lo modela SW en su clase del CFDI 4.0 (`sw-tools-dotnet`); un nodo por renglón
  es válido aunque el XSD admita varios.
- **Corrección en el mismo archivo:** el IVA **exento** no se resumía en el comprobante. En CFDI 4.0 el Traslado del
  comprobante lleva `Base` obligatoria y deja `TasaOCuota`/`Importe` como condicionales; ahora el exento sale ahí
  con su Base y sin tasa ni importe, y `TotalImpuestosTrasladados` sólo se escribe si hay algo trasladado con tasa.
  Antes, una renta de casa (exenta) con retención de ISR salía con Retenciones y sin Traslados en el comprobante.
- Dos impuestos nuevos para la línea y el producto: **Renta casa PF→PM** (IVA exento, LIVA 20-II + ret. ISR 10 %,
  LISR 116) y **Renta casa RESICO PF→PM** (IVA exento + ret. ISR 1.25 %, LISR 113-J). Los que ya existían no
  cambian (local comercial: `arr_pf_pm` y `resico_pf_pm`, con IVA 16 % y 2/3 de IVA retenido).
- Nueva factura: bajo la descripción de cada renglón, «+ Cuenta predial» (se abre solo si la clave SAT empieza en
  8013 o el renglón ya trae una).
- PDF: «Cuenta predial: …» bajo la descripción en los 4 formatos de factura y en el PDF armado desde el XML de la
  bóveda (lee todos los nodos `CuentaPredial` del concepto).
**Fuentes:** `cfdv40.xsd` (SAT); LISR 2026 arts. 113-J y 116 y LIVA art. 20-II, del vault (`raw/leyes`).
**Verificado:** 15 pruebas nuevas (normalización, presets, armado del CFDI con exento + retención, mezcla exento y
16 %, local con retenciones, orden del nodo, PDF de la bóveda, los dos INSERT). Sabotajes: quitar el nodo y el
resumen del exento → 5 fallan; no leer el predial del XML / no imprimirlo → 2 fallan. La restricción de la base
rechaza «01-012» y acepta «010120345». PDF de práctica revisado a ojo. jest 158 / 3,299; tsc back y front;
ZIP regenerado (9,073 KB).
**No verificado:** ninguna factura de renta timbrada con SW (ni en pruebas): la forma JSON de `CuentaPredial` y el
resumen del exento se confirman al timbrar la primera en el ambiente de pruebas. No se vio la pantalla en el
navegador. Los 4 formatos de PDF de factura no se imprimieron con un renglón real (la función que agrega el texto
sí está probada).

## 31/12/2026 (14) — CFDI (XML del SAT): descarga del PDF junto al XML

**Pedido del usuario:** en Contabilidad → CFDI (XML del SAT), además del XML, bajar el PDF (la representación que
abre el folio verde); «algunas personas ya comenzaron a pedirlo».
**Hecho:**
- `sat-descarga/pdf-comprobante.service.ts`: arma el PDF en el servidor (pdfkit) **sólo con el XML**: encabezado
  con título por tipo (factura, nota de crédito, complemento de pago, nómina, traslado), emisor, caja de folio,
  fecha, forma, método, moneda y UUID; receptor; CFDI relacionados; datos del pago y documentos relacionados (P);
  conceptos con salto de página que repite el encabezado; totales e importe con letra; timbre con QR de
  verificación, sellos y cadena original del TFD. Fechas tal como las trae el CFDI (sin zona). Al pie dice que es
  la representación de NEXO y que el documento válido es el XML. No lleva logo de nadie.
- Ruta `GET /sat-descarga/comprobantes/:id/pdf` (mismo nombre que el XML, con .pdf; 404 con el motivo si sólo hay
  metadatos).
- La columna «XML» de la tabla ahora es «Descargar», con dos botones: **XML** y **PDF**.
**Verificado:** 11 pruebas nuevas (lectura de factura, nota, pago 2.0; fecha sin zona; cadena del timbre; 80
conceptos en 2–3 hojas; ruta registrada, attachment y nombre). Sabotaje: quitar el salto de página de la tabla y
pasar la fecha por zona horaria → fallan. PDF revisado a ojo desde XML de la base local (factura, nota de crédito,
nómina) y de las pruebas (complemento de pago, hoja 2 de la factura larga). jest 156 / 3,284; tsc back y front; ZIP
regenerado (9,071 KB).
**No verificado:** el botón en el navegador; no corrió en Render. El recibo de nómina sale con el concepto y el
descuento del comprobante, sin el desglose de percepciones y deducciones del complemento.

---

## 30/12/2026 (13) — Registros patronales: la prima de riesgo de cada trabajador

**Pedido del usuario:** «Paso 1, si solo existe un registro patronal, toma el valor de la prima para cada
trabajador. Segundo amplía para que la empresa tenga otro registro patronal con otro riesgo, y cuando des de alta
un trabajador podamos elegir entre los distintos registros patronales.» (Pedido explícito aunque la nómina se
retomaba después del 04/01/2027.)
**Hecho:**
- Migración `2027-01-01j_registros_patronales.sql`: tabla `nomina_registros_patronales` (registro, descripción,
  clase I–V, prima 0.5–15 %, principal, activo) y `nomina_empleados.registro_patronal_id`. El registro que ya tenía
  cada empresa pasa a ser su PRINCIPAL y sus trabajadores con patrón quedan ligados. El principal se sigue copiando
  a `companies.registro_patronal/prima_riesgo`, así que lo que ya los leía no cambia.
- **Paso 1 en la base:** trigger `trg_nomina_empleado_registro_patronal`. Toda alta (pantalla, CONTPAQ, XML,
  scripts) sin registro elegido queda en el único de la empresa o en el principal; los contratos 09, 10 y 99 quedan
  sin registro (NOM43); uno de otra empresa se rechaza. Al capturar el primer registro, los trabajadores que no
  tenían quedan en él.
- **Paso 2:** Nómina → Parámetros muestra la tabla de registros (agregar, editar, hacer principal, dar de baja,
  cuántos trabajadores tiene cada uno; botón opcional con la prima media de la clase, art. 73 LSS). En el
  expediente: con un registro sólo se muestra; con varios, un selector (por omisión el principal).
- **Quién lo usa:** el CFDI del recibo lleva el registro del trabajador (`Emisor/@RegistroPatronal`). La cuota
  patronal del reporte IMSS usa la prima de su registro. IDSE y SUA arman un archivo por registro y se niegan a
  mezclar (dicen quién va en cuál). El importador de XML acepta cualquier registro de la empresa y liga al
  trabajador al del recibo. `RiesgoPuesto`: si el puesto no trae la clase, se toma la del registro.
  `faltantesParaTimbrar` ya pide registro y clase de riesgo (PENDIENTES § nodos, punto 8).
**Verificado:** 18 pruebas nuevas (sabotaje: quitar «con uno solo, ése» y el registro del trabajador en el CFDI →
2 fallan). Trigger en la base local dentro de una transacción deshecha: un registro → se asigna solo; asimilado →
sin registro; con dos → el elegido o el principal; dos principales → no; registro de otra empresa → no. Segunda
corrida de la migración no duplica. EXPLAIN de las consultas nuevas. jest 155 / 3,273; tsc back y front limpios; ZIP
regenerado (9,070 KB) con los textos nuevos.
**No verificado:** las dos pantallas en el navegador; no corrió en Render. Choque esperado con la rama
`nomina-enero` en `empleados.service.ts` (`faltantesParaTimbrar`), `cierre.service.ts` y `importar-xml.service.ts`.

---

## 29/12/2026 (12) — Miscelánea Fiscal 2027: cotejo y actualización

**Pedido del usuario:** «aquí está la miscelánea fiscal 2027, actualiza todo lo de NEXO que tengas que actualizar»
(DOF 29/12/2026, 811 páginas, anexos 3, 4, 5, 6, 7, 8, 15 y 25).
**Hecho** (detalle en `docs/RMF_2027.md`):
- **Anexo 8:** las 19 tablas que usa NEXO (diaria, 7/10/15 días, mensual, 12 acumuladas, anual 2026 y 2027) son
  idénticas a las de 2026, al centavo. Migración `2027-01-01i_isr_2027_anexo8_rmf.sql`: compara contra los 33
  renglones del Anexo 8 escritos en ella (se detiene si uno difiere), versión `PUBLICACION_OFICIAL`, fuente y
  evidencia (DOF 5809324). Sin cambio de cifras; el ejercicio sigue sin firmar.
- **Título 9:** reglas 9.1.2, 9.1.3, 9.1.4, 9.1.5, 9.1.6 y 9.1.8 iguales a 2026. `RMF_TITULO9` +
  `avisoRmfPendiente`: se quitó el aviso «RMF 2027 no publicada» de las cuatro cédulas; sólo avisa para 2028 en
  adelante. Anexo 5 C (20 y 200 UMA anuales: $855,892.80 / $8,558,928.00) = lo que ya calculaba NEXO.
- **Cancelación de CFDI:** el texto de la ventana decía una regla que no existe; ahora cita las 2.7.1.33 y 2.7.1.34
  (ERRORES #227).
- **Factura global:** nota de la regla 2.7.1.21 (24 h, IVA e IEPS separados) y aviso si se elige quincenal o bimestral.
- Nómina (2.7.5.1 plazo por número de trabajadores; 2.7.5.6 corrección de 2026 hasta el 28/02/2027) y Plan México
  quedan en PENDIENTES. PDF y resumen en el vault (`raw/leyes/RMF_2027_DOF_291226.pdf`, `rmf-2027-referencia.md`).
**Verificado:** migración local (aplica; sabotaje de un centavo → se detiene; segunda corrida no duplica); prueba
nueva de las RMF registradas (sabotaje: quitar 2027 → 3 fallan); jest 154 / 3,255; tsc back y front limpios; ZIP
regenerado (9,063 KB) con los textos nuevos.
**No verificado:** pantallas en el navegador; no corrió en Render.

---

## 29/12/2026 (11) — Guía PDF para fabricar otro lote y el frasco de 500 ml + asistencia de práctica

**Pedido del usuario:** el ejemplo del frasco ya corrió en Render y funciona; quiere un PDF con paso 1, paso 2…
para hacer otros 100,000 frascos o 50,000 de otra medida.
**Hecho.**
- `docs/GUIA_FRASCOS_PASO_A_PASO.md/.pdf`: camino A (otros 100,000 de 250 ml) y camino B (50,000 de 500 ml:
  compra de práctica, producto y receta nuevos, etapas, simular, autorizar, orden). Cada lote en Día 1 / Día 2
  porque el reparto no admite el día en curso. Con los nombres reales de botones y los resultados esperados.
- Modo `node scripts/demo-produccion.js checadas [AAAA-MM-DD]` (`checadasDemo`): asistencia 07–15 de los 8
  trabajadores de la demo (no tienen rostro para el kiosco). Sólo empresa demo, no a futuro, no duplica.
- `md_a_pdf.py` acepta el texto del pie como tercer argumento (antes decía siempre «ABC…»).
**Verificado:** ensayo local de los dos caminos con los mismos pasos — A: $1.743204 por frasco (igual al ejemplo);
B: $2.361113, aviso de 64 h contra 49.75 h estándar (esperado). El ensayo encontró que las cajas no alcanzaban
para B: la guía ya incluye comprarlas. demo-frasco 21 OK; jest 154 / 3,252; tsc limpio.
**No verificado:** los pasos no se recorrieron en el navegador (sólo por servicios); no corrió en Render.

---

## 29/12/2026 (10) — Ejemplo completo del frasco en la demo (100,000 frascos) + Excel de pasos

**Pedido del usuario:** vaciar la demo de Producción y cargar el ejemplo del frasco con almacenes de nombre
lógico, máquinas con luz, gas y lo necesario, materia prima, mano de obra con salario mínimo 2027 y cuotas
obrero-patronales, un lote de 100,000 frascos de 250 ml, y los pasos uno a uno en un Excel nuevo.
**Hecho.**
- `produccion/demo-frasco.service.ts` + modo `CONFIRMAR=VACIAR node scripts/demo-produccion.js frasco`: vacía la
  demo (plantilla → borrar → crear con el mismo usuario y contraseña) y carga todo; la orden OP-000001 queda
  CERRADA con su póliza (96,000 buenos, 4,000 de merma, 800 kg de calcín; $1.7432 por frasco).
- Mano de obra: SM 2027 $348.12 y tasas IMSS 2027 leídas de la base; SDI con prestaciones mínimas LFT; cuota
  obrera que absorbe el patrón (art. 36 LSS); prima de riesgo de PRÁCTICA 0.54355 (clase I, art. 73); 294 días
  trabajados en 2027 → **$72.6593 por hora**.
- `docs/PASOS_FRASCO_100MIL.xlsx`: 24 pasos con el menú exacto, datos, cálculo de la hora con fórmulas, costo
  del lote con fórmulas (cuadra con NEXO), póliza y práctica.
- **Error encontrado (ERRORES #226):** la ventana de consumo de energía rotulaba el gas en m³ y el motor lo cobra
  en kWh; ahora rotula kWh y enseña la equivalencia.
- Borrar la empresa demo chocaba con el kardex inmutable (SET NULL de user_id): se borran antes sus movimientos.
**Verificado:** ensayo demo-frasco 19 OK (sabotaje del art. 36 detectado); demo-produccion 25 OK; jest 154 / 3,252;
tsc limpios; ZIP regenerado. **No verificado:** las pantallas no se vieron en el navegador; no corrió en Render.

---

## 29/12/2026 (9) — El ABC de Producción con un frasco de vidrio y una lata de aluminio

**Pedido del usuario:** del paso 1 al final, fabricar un frasco de vidrio y una lata de aluminio,
investigando en la web; los pasos para probar el módulo y «el ABC» por escrito. Además decidió que
**todos los cambios de nómina se retoman después del 4 de enero de 2027**.
**Hecho:** `docs/ABC_PRODUCCION.md` y `.pdf` (8 páginas, generado con `docs/md_a_pdf.py`): el ABC
(piezas, camino de la orden con los nombres reales de los botones, cómo se arma el costo, las 11
cuentas, permisos, orden para la primera vez); el frasco (mezcla, fusión, IS, archa, calcín interno
recuperable; energía del horno con 7 GJ/t del IPCC) y la lata (cupper, bodymaker, trimmer, lavado,
decorado, barniz interior, necker; tapa 5182 aparte; retazo recuperable; juego opcional para ver un
semiterminado); guion de 20 pruebas con el resultado esperado. **Las cifras de los ejemplos son de
práctica**, lo dice el documento; las etapas citan sus fuentes.
**No verificado:** el guion no se corrió en la demo; las columnas «qué debe pasar» salen del diseño
(garantías G1–G14) y de las pantallas, no de una corrida.

---

## 29/12/2026 (8) — Nueva receta: dar de alta el producto ahí mismo

**Pedido del usuario:** no podía crear una receta (panadería, clavos, bolsas…): «Qué se fabrica» sólo
ofrece productos que ya existen en el catálogo, y lo que se va a fabricar muchas veces todavía no está.
**Hecho:** `pages/productos/Recetas.tsx` — el combo trae al final «＋ Dar de alta "lo escrito"» y un enlace
«¿Todavía no está en el catálogo?»; abre un alta mínima (nombre, código opcional, clave SAT y unidad con el
buscador del SAT, que es lo que exige `POST /products`), crea el producto con precio 0, lo deja elegido y
propone el nombre y la unidad de la receta. Aviso si la empresa no tiene ningún producto.
**No verificado:** no se vio en el navegador.

---

## 29/12/2026 (7) — Cotización: acciones y totales arriba

**Pedido del usuario:** en la cotización que llega por WhatsApp, subir «Convertir en factura», PDF,
Cancelar, Borrar, Cerrar, Guardar y los totales a la parte superior, para no recorrer hasta el final.
**Hecho:** `pages/Cotizaciones.tsx` — la barra de acciones pasa al encabezado fijo, con Subtotal, IVA y
TOTAL a la derecha; la barra de abajo se quitó (los totales del pie de la tabla siguen). Sin cambios de
lógica. **No verificado:** no se vio en el navegador.

---

## 29/12/2026 (6) — Demo de Producción con su usuario, y plantilla de cuentas para todas las empresas

**Pedido del usuario:** un usuario para probar Producción, con sus permisos y las cuentas contables que
hacen falta, para que al terminar se borre el ejemplo y «se queden las configuraciones para todos»;
revisar que los commits estén arriba y el ZIP completo. **Decidió:** empresa demo nueva, servicio de
desarrollo, usuario con todo Producción + costos, y la configuración como PLANTILLA aplicable a
cualquier empresa.

**Hecho.**
- `scripts/demo-produccion.js crear | plantilla | borrar` (Web Shell de Render, usa `dist/`): empresa
  «DEMO PRODUCCIÓN GDM NEXO» (RFC inventado DPR261229AB1, PRUEBAS, en `RFCS_SIN_COBRO`), catálogo SAT +
  ejercicio (y el siguiente si es diciembre), usuario `demoprod@demo.com` ADMIN de la demo, las 11
  cuentas de Producción, almacén, harina/azúcar con existencia y la galleta. Lógica en
  `produccion/demo-produccion.service.ts`.
- `borrar` guarda la plantilla y borra la empresa con TODO: cuando una llave sin cascada la detiene
  (journal_lines → cuentas, orden_consumos / pos_sale_items → productos…), borra primero esos renglones de
  la empresa y reintenta, en una sola transacción. Se niega si no es la demo, si hay otros usuarios o CFDI
  timbrados, y sin `CONFIRMAR=BORRAR`.
- **Plantillas de cuentas** (migración `2027-01-01h`, `accounting/plantillas-cuentas.service.ts`): viaja por
  nombre, padre y agrupador, nunca por número. Asignación de cuentas → Producción: «Aplicar plantilla» (propone
  usar / crear / elegir; nada sin «Aplicar») y, para el súper admin, «Guardar como plantilla».
- Guía `docs/DEMO_PRODUCCION.md`.

**Revisado:** `main` y `produccion` ya tenían `6c713da`; el ZIP anterior estaba al día.

**Verificado:** tsc limpios; jest 154 suites / 3,249; ensayo `scripts/ensayo/demo-produccion.ts` 25 OK
(con receta, orden, consumo, venta POS y póliza); el script de punta a punta contra `dist/`; sabotaje de
dos candados detectado. **No verificado:** las pantallas no se vieron en el navegador; no corrió en Render.

---

## 29/12/2026 (5) — Errores de casetas/marino; fuera la tabla presunta 2027; conciliación V1.2; duda BBVA; mínimos y máximos por Excel

**Pedido del usuario:** corregir los errores de casetas y diésel marino; eliminar «tarifas_2027_presuntas.sql»;
conciliación bancaria V1.2 (comisiones con ventana asistida, alta de cuenta desde la pantalla, versión del
algoritmo); BBVA: guardar el «lado dudoso» con su pantalla; plantilla de carga masiva de mínimos y máximos.

**Hecho.**
- **Casetas/marino:** no era código: el empuje se dio a la rama equivocada (ERRORES #223). Las dos pantallas
  ya no truenan si el backend va atrás; avisan que falta desplegar.
- **Tabla presunta:** `git rm` de `2026-12-15_tarifas_2027_presuntas.sql`; la reemplaza
  `2026-12-15_ejercicio_2027_art152.sql` (idempotente; corre otra vez en producción con nombre nuevo y no
  duplica). 2027 = 2026 por art. 152, `presunta = false`. El aviso genérico de «presunta» sigue vivo para
  lo que sí lo sea.
- **Conciliación V1.2** (migración `2027-01-01g`): §5 filtro «Comisiones bancarias» con patrones por empresa
  y ventana asistida (IVA del CFDI, «según documento» con nota, o «sin desglose» con documentación
  pendiente; vista previa antes de confirmar; nunca calcula IVA por su cuenta); §6 «Agregar cuenta
  bancaria» con cuenta contable existente o subcuenta nueva, agrupador sugerido desde el propio catálogo,
  valida naturaleza, acumulativas, CLABE y cuenta ya ligada; §8 `concil_metodo` + `concil_algoritmo`
  («cotejo-libro 1.2», «comisión-asistida 1.0») y tabla `bancos_conciliacion_historial` (deshacer agrega,
  no borra).
- **BBVA duda:** columna `duda` + recuadro en Conciliación con «Está bien» / «Voltear» (recalcula y dice si
  cuadra).
- **Mínimos y máximos:** plantilla Excel llena con lo actual + vista previa + aplicar todo o nada.

**Verificado:** tsc back/front limpios; jest 153 suites / 3,240 pruebas; ensayo Postgres
`scripts/ensayo/conciliacion-v12.ts` 37 OK; sabotaje de dos candados detectado; EXPLAIN con índice. El
ensayo encontró un error real (ERRORES #224), corregido. **No verificado:** las pantallas no se vieron en el
navegador.

---

## 29/12/2026 (4) — Diésel marino y aviso de casetas; estímulos por régimen; ISR 2027 por el art. 152

**Pedido del usuario:** (1) arrancar el diésel marino y las casetas y mostrarlas según el régimen fiscal
(con el check «Ver todas»); (2) «Corrección del motor ISR – ejercicio 2027»: conservar las tarifas 2026 por
el art. 152 LISR, sin factor automático, con una validación que impida actualizar por inflación sin
comprobarlo, y registro de versión, fundamento, quién autoriza e historial.

**1. Diésel marino (LIF 20-A fr. I 2º párr.; RMF 2026 regla 9.1.2).** Migración `2027-01-01e`:
`fiscal_embarcaciones`, `fiscal_embarcacion_millas`, destino MARINO y `embarcacion_id` en la asignación.
MARINO sin embarcación → Revisar (9.1.2-III exige el informe por embarcación). La clave 15101509
(«Combustible marítimo») entra al diésel sólo si la descripción dice «diésel»; el combustóleo se queda en
Revisar y el agro lo ignora. `PanelMarino`: embarcaciones con faltantes, plazo del aviso (31/03 o 30 días tras
la adquisición), millas por mes y millas por litro, aviso e informe trimestral en Excel y PDF.

**2. Casetas: inventario del aviso de marzo (regla 9.1.8-I).** Registro propio `fiscal_vehiculos_casetas`
(o «Traer de Carta Porte», idempotente), con faltantes por vehículo y Excel/PDF del aviso.

**3. Estímulos por régimen.** `estimulosPorRegimen`: casetas no para 622, agropecuario sólo 622, marino no para
624; si el régimen base no aplica, ninguno. Las sub-pestañas que no tocan se ocultan; «Ver todas» las enseña
atenuadas con la razón.

**4. ISR 2027 (art. 152).** Cotejado: la tarifa 2026 = 2023 × 1.1321 al centavo (64/64) y 1.1321 = INPC
nov-2025 ÷ nov-2022, así que la base del 10 % es nov-2025 (142.645); la inflación hasta ago-2026 es 1.97 %.
`art152.ts` (cuenta exacta), `nomina_tarifa_isr_version` + `nomina_tarifa_isr_historial` + trigger que
rechaza cualquier cambio de la tarifa sin motivo; `guardar()` ya no reescribe una tarifa igual y, si cambia,
exige motivo (la inflación sólo pasa con > 10 % demostrado). La migración `2027-01-01f` apaga «presunta» de
2027 tras comprobar que es idéntica a 2026 (si no, se detiene). La pantalla de Parámetros enseña la versión.
El motor, el redondeo, el subsidio, la UMA y el historial de nóminas no se tocaron.

**Pruebas.** Jest completo 3214/3214; ensayos contra Postgres: marino-casetas 43/0, tarifa-isr-candado 12/0,
isr-2027 todo bien. Sabotajes: 10 de 11 tumbaron una prueba al primer intento; el del filtro de empresa del
registro de casetas no, y se corrigió la prueba (ERRORES #221). **No se vieron las pantallas en el navegador.**

---

## 29/12/2026 (3) — Días de descanso obligatorio en nómina; Faltantes rediseñado; suministros de oficina

**Pedido del usuario:** (1) agregar los días festivos a la nómina 2027; (2) rediseñar Compras → Faltantes, más
gráfica y entendible, con una parte para revisar mínimos y máximos y ordenar las compras; (3) compras que no
están en los almacenes: cafetería, papelería, limpieza, todo lo complementario de un centro de trabajo.

**1. Días de descanso obligatorio (LFT art. 74).** `nomina/dias-descanso.ts` los CALCULA por año desde la
regla de la ley (primer lunes de febrero, tercer lunes de marzo y noviembre, 1o. de octubre cada seis años
desde la reforma DOF 30-09-2024; antes 1o. de diciembre). La jornada electoral (fr. IX) NO se calcula: va en
una lista con fuente — 2027: domingo 06/06/2027 según el INE (Proceso Electoral Federal 2026-2027). Las
elecciones locales no están. 2027: 01/01 vie, 01/02 lun, 15/03 lun, 01/05 sáb, 06/06 dom, 16/09 jue, 15/11 lun,
25/12 sáb. `GET /nomina/periodos` trae `dias_descanso` por periodo y la prenómina AVISA (no paga): quien lo
trabajó lleva la 055 (art. 75, salario doble). En Nómina → Cálculo hay un desplegable con los días del año.
`GET /nomina/dias-descanso?anio=`.

**2. Faltantes en cuatro pestañas** (`?vista=`): Resumen (tarjetas por situación, compra sugerida en pesos,
barra de salud del inventario, por almacén, lo más urgente y los cuatro pasos), Ordenar compras (filtro por
situación, barra de nivel por renglón, importe y estimado), Mínimos y máximos (todos los límites en una tabla
editable, filtros «sin mínimo» / «bajo» / «sin máximo», guarda en bloque con `PUT /inventory/stock-limits`) y
Suministros. Componente `pages/compras/BarraNivel.tsx`: existencia contra raya roja (mínimo) y verde (máximo).

**3. Suministros del centro de trabajo.** Migración `2027-01-01d_suministros.sql` (tablas `suministros`,
`suministro_pedidos`, `suministro_pedido_items`), servicio y rutas `/suministros` (módulo compras; escribir
pide `purchasing:capture`). Categorías Cafetería, Papelería, Limpieza, Higiene, Botiquín, Otros. NO son
inventario: sin kardex ni valuación; la existencia se CUENTA a mano y sube sola al recibir un pedido. Un pedido
por proveedor, PENDIENTE → PEDIDO → RECIBIDO o CANCELADO. **No genera póliza**: el gasto entra por la factura.
Botón opcional «lista de los más comunes» (sólo nombres, sin cantidades).

**Verificado:** 29 pruebas nuevas, 3,174 en total; tsc y `vite build` limpios; ensayo en base local (alta,
duplicado rechazado, pedidos por proveedor, en camino, recibir suma, recibido no se cancela, otra empresa no
ve nada; limpiado). Sabotajes detectados: tercer lunes → segundo; fr. VII cada 3 años; listado sin
`company_id`; «bajo» con `<`. **No se abrieron las pantallas en el navegador** (el modo automático bloqueó
la sesión de prueba): queda revisarlas a ojo.

---

## 29/12/2026 (2) — Subsidio para el empleo 2027 y días inhábiles 2027

**Pedido del usuario:** archivar en el raw de Obsidian los dos documentos del DOF del 28/12/2026, aplicarlos al
cálculo de nómina y quitarlos de los pendientes.

- **Raw:** `E:\Obsidian\ANBEOR\raw\leyes\DOF_281226_subsidio_empleo_2027.pdf` y
  `DOF_281226_dias_inhabiles_casa_moneda_2027.pdf`, cada uno con su nota `.md`; inventario y log de la wiki.
- **Subsidio 2027** (migración `2027-01-01c`): tope $12,699.39; enero 17.82% de la UMA 2026 = $635.50
  (cotejado); desde febrero 17.13% de la UMA mensual: $635.38 del considerando, presunto. `guardar` del
  ejercicio lo recalcula solo cuando se captura la UMA 2027 (no con la UMA vieja de enero).
- **Días inhábiles:** el acuerdo es de la Casa de Moneda (LFTSE/LFPA), no del art. 74 LFT; no cambia el
  cálculo. La nota del raw trae el cotejo contra el art. 74 (1/mayo cae en sábado y la LFT no lo recorre).
- **Verificado:** base local: enero 635.50, quincena de salario mínimo con 313.57 de subsidio
  (635.50 / 30.4 × 15), un centavo arriba del tope sin subsidio, recálculo con UMA de ensayo 635.37 y sin
  recálculo con la UMA vieja. 2 pruebas nuevas, 4 sabotajes detectados.

---

## 29/12/2026 — Las empresas en pausa ya no salen en «Empresas que administras»

**Pedido del usuario:** una empresa pausada en Super Admin no debe aparecer entre las vigentes del tablero.

- `empresasDelUsuario` (tablero y selector de empresa), el resumen del despacho y el botón «Avanzar descargas
  del SAT» usan ahora el criterio único `OPERATIVA` (sin borradas ni pausadas).
- Cambiar a una empresa pausada se rechaza con «está en pausa… se reactiva en Super Admin», no con «no tienes
  acceso».
- El panel de Super Admin sigue mostrándolas: desde ahí se reactivan.
- **Verificado:** en la base local, una segunda empresa pausada desaparece de la lista del usuario, el cambio se
  rechaza y al reactivarla vuelve. 3 pruebas nuevas, 2 sabotajes detectados, 3,143 pruebas del backend.

---

## 28/12/2026 (tarde) — Pólizas automáticas de inversiones y los pendientes de Revolut

**Pedido del usuario:** arrancar las pólizas de inversiones en automático y resolver los cuatro pendientes del
lector de Revolut (póliza de intereses, Revpoints, otros bancos con inversión, retiros de la inversión).

- **Póliza de rendimientos automática** (`treasury/polizas-inversion.service.ts`), al cargar el estado: cargo al
  banco por lo que entró, cargo al ISR retenido, abono a intereses ganados por el bruto. Sirve a cualquier banco:
  interés neto por día (Revolut) o bruto con el ISR en su renglón. Llave por cuenta + periodo: reintentar o volver
  a subir el estado no duplica (las automáticas se sueltan y se rearman; las de periodo cerrado se quedan).
- **Traspasos con la inversión** (aportaciones y retiros) automáticos con la póliza de traspaso entre cuentas
  propias; si la otra punta ya tiene póliza, el renglón se concilia contra ella.
- **Revpoints:** póliza automática con el criterio de la fuente: CFDI al RFC de la empresa → comisión + IVA
  acreditable; si no (público en general o sin CFDI) → gasto no deducible por el total (CFF 29-A-IV, LISR 27-III,
  LIVA 5-III). Un RFC genérico nunca hace deducible el cargo.
- **Cuentas:** tres nuevas en Conciliación bancaria → «Cuentas de comisiones» (intereses ganados, ISR retenido,
  no deducibles; migración `2027-01-01b`). Al guardarlas se arman las pólizas que esperaban.
- **Otros bancos:** clasificador genérico (`rendimientos.ts`) + lector del recuadro «Rendimiento» de BBVA.
  **Santander «Dinero Creciente»** se separa como Revolut (`extractor-santander-inversion.ts`). BBVA: si su tabla
  «Otros productos (Inversiones)» trae un contrato, se avisa que no se separó.
- **Retiros de la inversión:** cualquier renglón de la cuenta que nombre a la inversión es traspaso; el lado lo da
  el saldo, no el texto.
- **Hallazgos:** Santander fechaba todo en 2020 y metía el recuadro de la carátula como cargo (ERRORES #219); un
  recuadro pegado se clasificaba como ISR (ERRORES #220).
- **Verificado:** estado real de Revolut en la base local (bruto 119.52, ISR 7.09, al banco 112.43; Revpoints 32.30 =
  27.83 + 4.47 a no deducible; 9 traspasos amarrados; recargar no duplica; todo borrado al final). Barrido de 46
  estados reales: 0 falsos positivos. Pantallas vistas en local. 3,140 pruebas; 11 sabotajes detectados.
- **No hecho:** Nu y Mercado Pago no tienen muestra con rendimientos en el equipo; Santander e inversión de BBVA
  sólo con sección vacía real (PENDIENTES).

---

## 28/12/2026 — Revolut: la cuenta en pesos y la inversión diaria, por separado

**Pedido del usuario:** estudiar un estado de cuenta nuevo (Revolut), separar los movimientos de la banca
digital de los de la inversión, que los movimientos integren los rendimientos diarios y verificarlos contra los
datos de la inversión, y agregar el banco a la cobertura.

- **Lector propio** `treasury/extractor-revolut.ts`. Un PDF de Revolut trae dos productos con su propio saldo:
  «Cuenta en pesos mexicanos» y la inversión «Rendimientos Diarios». El lado de cada renglón sale de la diferencia
  de saldos (el texto no dice en qué columna iba el importe).
- **Tipo de cuenta «Inversión»** en Tesorería (migración `2027-01-01a`). Una cuenta de cheques carga la cuenta en
  pesos; una de inversión carga los rendimientos netos de cada día y las aportaciones.
- **Verificación de la inversión** con lo que el propio estado declara: suma de netos diarios = interés obtenido
  − retención; entrante = aportaciones + interés bruto; saliente = retención; interés recalculado (saldo de cada
  día × tasa ÷ 360, la base que cuadra); un rendimiento por día; los traspasos de la cuenta casan día por día.
- **Redondeos en Revpoints:** son cargos con IVA; se cotejan contra el CFDI que Revolut adjunta al PDF y se avisa
  si va a público en general (sin IVA acreditable).
- **Cobertura:** Revolut (170, de la CLABE del propio estado) en la lista de la app, en el catálogo de bancos y en
  `docs/COBERTURA_BANCOS.pdf`.
- **Verificado:** contra el estado real de noviembre (38 movimientos de la cuenta y 39 de la inversión; las ocho
  verificaciones en verde; el CFDI de los redondeos casa al centavo). El estado real **no** entró al repositorio: las 9 pruebas
  usan una muestra inventada; 4 sabotajes detectados. Pantalla vista en local: alta de cuenta de inversión y carga.
- **Hallazgo:** el recuadro final del banco («Resumen de los saldos y movimientos») no cuadra consigo mismo; NEXO
  avisa y se guía por el resumen de cada producto.
- **No hecho:** la póliza de los intereses (bruto e ISR retenido) no se genera sola; otros bancos con inversión
  no se separan (PENDIENTES § «Revolut»).

---

## 28/12/2026 — La nómina va a SW por la ruta que sella el XML

**Decisión del usuario:** «Arreglo por dónde se manda la nómina a SW, sin timbrar de verdad».

- **Ruta (ERRORES #218):** de `/cfdi33/stamp/v4`, que pide el XML ya sellado, a `/cfdi33/issue/v4`, donde lo sella
  SW. Facturas, pagos y notas de crédito no cambian.
- **Respuesta perdida:** al reintentar se manda el mismo XML y se toma el timbre que ya existía (307), sin hacer
  otro CFDI.
- **Certificado y candado:** los mismos que las facturas. Una empresa en PRUEBAS sólo timbra con EKU9003173C9.
- **`FormaPago`** sale del XML de nómina: la guía del SAT dice que no debe existir.
- **Verificado:** 3,102 pruebas del backend y tipos; ensayo `scripts/ensayo/nomina-pac.ts` contra Postgres con un SW
  de mentira, 18 de 18; 50 sabotajes, todos detectados; un recibo validado contra los esquemas del SAT.
- **No hecho: SW no ha visto ninguna nómina,** ni en su ambiente de pruebas; aquí no hay token. Para probarlo en
  Render: `node scripts/probar-nomina-sw.js`. Lo que todavía sería rechazado, en PENDIENTES § «Timbrar nómina con SW».

## 28/12/2026 — Nodos del XML de nómina y la UMA 2016–2026

**Pedido del usuario:** «arranca los nodos que le faltan al xml de nomina, actualiza el valor de la uma
del 2016 al 2026, y colocalas donde deban de ir para tenerlo a la mano».

- **Nodos (ERRORES #217):** módulo `nomina/nodos-nomina-xml.ts`. Arma HorasExtra, Incapacidades,
  JubilacionPensionRetiro, SeparacionIndemnizacion y OtrosPagos (subsidio con Importe 0 y
  SubsidioCausado), con los totales de la matriz del SAT. Antigüedad, RiesgoPuesto (del catálogo de
  puestos) y Fecha en hora de México. Se quita el candado de jubilaciones del #215.
- **Decisión del usuario:** «Agregar 044, 039 manual». La 044 exenta 15 UMA diarias; la 039 la grava
  quien captura.
- **Captura:** campos del CFDI por clave en el diálogo de otros ingresos. Tiempo extra manda su
  desglose solo.
- **UMA (ERRORES #216):** migración `2026-12-31c` con la serie cotejada contra el INEGI y el DOF y su
  evidencia por año; crea 2016–2018. `utils/uma.ts` da la UMA vigente en una fecha (rige desde el 1
  de febrero) y el antilavado ya la usa.
- **Verificado:** 3,078 pruebas del backend y tipos de backend y frontend; XSD de nómina 1.2 con 0
  errores; ensayo de claves 41 de 41; un recibo con horas extra e incapacidad pasado por el simulador de
  NEXO (aquí decía «en el ambiente de pruebas del PAC»: no fue así, ERRORES #218). El diálogo de captura y Contabilidad → Indicadores vistos en el navegador, en
  local.
- **No hecho:** nada en producción. La fecha del CFDI no se refresca al timbrar (72 h). Cuatro
  interpretaciones para el contador (PENDIENTES § «Nodos del XML de nómina»).

## 28/12/2026 — Subsidio al empleo en el neto, y las claves de nómina separadas de las del SAT

**Decisión del usuario:** «Corrijo el neto y separo las claves; lo ya guardado no se toca».

- **Subsidio (ERRORES #214):** el neto ya no lo suma. Desde el decreto del 01/05/2024 sólo baja el ISR.
  El recibo guarda lo aplicado en `subsidio_aplicado` (migración `2026-12-31d`), que es lo que lee el
  reporte de ISR.
- **Claves (ERRORES #215):** NEXO traduce al leer y al armar el XML, sin migrar lo guardado. Se separan
  005/006 y 011/024, entran 054 y 055, el asimilado sale todo en 046 y el seguro de daños del INFONAVIT
  regresa a la 004. Jubilaciones no se dejan timbrar mientras falte su nodo.
- **SBC bimestral:** la clasificación de conceptos ya se guarda, es por empresa (migración
  `2026-12-31e`) y avisa de lo que nadie ha clasificado.
- **Para revisar producción,** dos scripts que sólo leen: `scripts/claves-nomina-afectadas.js` y
  `scripts/subsidio-de-mas.js` (con `detalle`, por trabajador).
- **Verificado:** 3,070 pruebas y tipos de backend y frontend; ensayo `scripts/ensayo/claves-nomina.ts`
  contra Postgres, 40 de 40, y el del ISN, 35 de 35; 72 sabotajes, todos detectados; la rejilla, la
  clasificación del SBC y la asignación de cuentas vistas en el navegador, en local.
- **No hecho:** nada se probó contra el PAC ni en producción. Los recibos ya cerrados conservan su neto.
  Quedan tres decisiones del usuario que mueven el ISR (PENDIENTES § «Nomina: claves de percepcion»).

---

## 28/12/2026 — Claves de percepción del SAT y cuotas IMSS 2023–2030

- **Claves (ERRORES #211):** se bajó el `cat_Nomina.xls` del SAT (c_TipoPercepcion v2 rev. 4,
  12/06/2026) y se cotejó. Trece percepciones mandaban la clave de otro concepto (despensa 015
  «becas», comisiones 046 «asimilados», bonos 012 «gastos médicos mayores», jubilaciones 040
  inexistente…). Nuevo `nomina/claves-sat.ts` con el catálogo; `motor.ts`,
  `nomina-conceptos.data.ts` y la lista de raya con las claves oficiales; INFONAVIT 004→009.
  Migración `2026-12-31a_claves_nomina_sat.sql`: traduce captura, cuentas, SBC, ISN y recibos de
  NEXO sin timbrar, en una sola pasada (es una permutación), con candado para no repetirse.
  Lo timbrado no se toca: `scripts/claves-nomina-afectadas.js` lo lista.
- **Cuotas IMSS (ERRORES #212):** `2026-12-31b_cuotas_imss_2023_2030.sql` siembra la escala de
  cesantía y vejez 2023–2030 (transitorio Segundo, DOF 16/12/2020; tabla de la liga del
  usuario), **sin confirmar**. Cotejo: 2030 = art. 168 fr. II a) del DOF; 2026 = la validada.
  `porcentajeCv` lee los renglones como tramos continuos: un SBC de 3.005 UMA pagaba 7.513 %.
- Verificado: migración ensayada con datos inventados en una transacción revertida (permutación
  sin encadenar, choque 012/039, timbrado y CONTPAQ intactos, segunda corrida sin efecto);
  aplicada en local; 2,934 pruebas en verde; sabotaje de la regla de la escala.
- **No hecho:** los nodos del XML que faltan (HorasExtra, Incapacidades, Jubilación,
  Separación, OtrosPagos). Anotado en PENDIENTES.

---

## 27/12/2026 (cierre) — PDF del diésel agropecuario y documento de arranque

- `docs/ESTIMULO_DIESEL_AGROPECUARIO.pdf` (generador `docs/estimulo_agro_pdf.py`): cómo funciona el
  estímulo agropecuario en NEXO y en qué se distingue del diésel marino (LIF art. 20-A fr. I segundo
  párrafo; RMF 2026 regla 9.1.2). El marino se calcula como maquinaria; su aviso de embarcaciones y su
  informe trimestral quedaron como pendiente.
- `docs/ARRANQUE_2026-12-28.md`: estado de cada pendiente (funciona / a medias / sin empezar / del
  usuario / en espera) y orden sugerido para el 28/12. `PENDIENTES.md` apunta ahí; se marcaron como
  hechos el reloj del DOF en Render y los commits sin empujar del 15/12.
- ZIP del hosting regenerado el 27/12 a las 22:31 con las pantallas de diésel, casetas y agropecuario
  (sin subir).

## 27/12/2026 — Diésel agropecuario (LIF art. 20-A fr. II num. 2 y fr. III) en Cédulas fiscales

**Contexto.** El usuario pidió arrancar el estímulo del diésel agropecuario.

**Fuentes.** LIF 2026 y 2027 fr. I, II num. 2 y III; RMF 2026 reglas 9.1.3 a 9.1.5; LISR arts. 74 (90 %)
y 27-III; cuotas del IEPS art. 2o.-A del diésel de los acuerdos del DOF 22/12/2025 (49.0817 ¢/l) y
22/12/2026 (50.9811 ¢/l). Detalle en `docs/PLAN_ACREDITAMIENTO_DIESEL.md` §8.

**Decisión.** «Agropecuario» es un destino más del diésel: la compra sale de la cédula del diésel y entra a
la nueva sub-pestaña con el factor 0.355 sobre el precio con IVA menos el IEPS del 2o.-A. La empresa
declara si es exclusiva y si acredita o pide devolución; con devolución captura los socios y la cédula
aplica los topes de la fr. III (UMA de Indicadores fiscales), arma los cuatro trimestres con el mes de
solicitud y la fecha de vencimiento, y el Excel anual trae el registro de control de consumo.

**Consecuencia.** Jest 14 nuevas (44 en el archivo), ensayo `scripts/ensayo/agro.ts` 31 contra Postgres;
sabotaje (quitar el IVA de la base y cambiar «no exceder» por «menor que») lo detectan 3 pruebas y 7 checks
del ensayo. Suite completa 2824, ensayos de diésel 31, casetas 28 y estímulos 46. Pantalla probada en
el navegador con datos inventados (montos a mano, devolución con 3 socios, 6 descargas en 200). Error #209
(entidades del XML en la leyenda de la regla 9.1.3).

## 27/12/2026 — Estímulo de casetas (LIF art. 20-A fr. V) en Cédulas fiscales

**Contexto.** El usuario pidió arrancar las casetas del estímulo, con base en las leyes aplicables.

**Fuentes.** LIF 2026 y 2027 fr. V (tope 300 M en 2026, 250 M en 2027; sólo transportista exclusivo; no
partes relacionadas); RMF 2026 regla 9.1.8 (aviso en marzo con inventario, bitácora, pago con TAG o
medio electrónico, importe sin IVA × 0.5). Claves de peaje 95111602 y 95111603 del c_ClaveProdServ:
tomadas de copias del catálogo porque el PDF del SAT no respondió y el catálogo de la base es el de Carta
Porte (sin segmento 95); quedan por cotejar.

**Decisión.** Mismo patrón que el diésel: se detecta en los XML recibidos, la forma de pago sale del
comprobante o de sus complementos, base = Importe − Descuento del concepto. La empresa declara si es
transportista exclusiva (sin indicar = nada procede). La pestaña pasa a «Estímulos diésel y casetas» con
dos sub-pestañas y muestra el total acumulable fr. IV + fr. V. El Excel anual trae el inventario de
vehículos (Carta Porte) para el aviso de marzo.

**Consecuencia.** Jest 30 en las reglas, ensayo de casetas 28 contra Postgres (sabotaje del «menores a»
del tope: falla como debe), jest completo 2810/2810, revisión en navegador (perfil, parte relacionada
compartida con el diésel, cuatro descargas en 200, PDF revisado a ojo; se aclaró el total «que procede»).
Fuera: bitácora de viaje y cotejo contra el estado de cuenta del TAG.

## 27/12/2026 — Acreditamiento del IEPS del diésel: fase 0 y v1 en Cédulas fiscales

**Contexto.** El usuario eligió el camino B (acreditamiento real, para transportistas) y pidió arrancar
la fase 0 para 2026 y 2027, sólo si el régimen lo permite, con la detección desde el XML y la hoja de
trabajo en Contabilidad → Reportes → Cédulas fiscales, mensual y anual, en PDF y Excel.

**Fase 0 (fuentes oficiales).** LIF 2026 y 2027, art. 20-A: texto igual salvo el tope de casetas
(300 vs 250 millones). Decreto 27/12/2016, art. Primero: el estímulo baja la cuota → la cuota «con los
ajustes» es la **cuota disminuida** semanal. RMF 2026, regla 9.1.6: aviso 2/LIF o 3/LIF. LISR art. 113-I:
RESICO persona física no puede aplicar estímulos. Las claves 15101505, 15101513 y 15101801 se tomaron del
catálogo del SAT en la base. Detalle en `docs/PLAN_ACREDITAMIENTO_DIESEL.md` §2.

**Decisión.** Papel de trabajo, no póliza: litros × cuota disminuida aprobada vigente en la fecha del
CFDI. Efectivo no procede en transporte (fr. IV) pero sí en maquinaria. El PPD toma la forma de pago de
su complemento; sin complemento queda en «Revisar». Biodiésel queda en «Revisar» (exige proporción y
pedimento). La empresa asigna destino y unidad por renglón, o en bloque.

**Consecuencia.** Pestaña nueva visible sólo si el régimen aplica (o con «Ver todas»). Pruebas: jest 24,
ensayo contra Postgres 31 (sabotaje de la regla del efectivo: falla como debe), revisión en navegador
(cambio de destino, bloque, cuatro descargas en 200, PDF revisado a ojo; se reacomodó el mensual porque
cortaba el motivo). Fuera: casetas, agro, maquinaria registrada, póliza del ingreso acumulable.

## 27/12/2026 — Producción, fase 8: el piloto, y se cierran las fases

**Contexto.** El usuario pidió arrancar la fase 8 y terminar todas las fases de
producción.

**Qué se hizo.**
- **Papel de trabajo del piloto**: Excel del mes (nueve hojas) con cada cifra de
  NEXO junto a su fórmula a mano y su «Diferencia». Botón en Producción →
  Contabilización. Guía y matriz de los 14 criterios en `docs/PILOTO_PRODUCCION.md`.
- **Agentes A4 y A5** (pendientes desde la fase 6), sin modelo de lenguaje: por qué
  se movió el unitario contra el lote anterior (los factores suman exacto el
  cambio) y la merma contra los últimos doce lotes. Pestaña «Revisión de cierres»
  en Órdenes, panel en cada orden cerrada, y el aviso del cierre dice si la merma
  se salió del patrón.
- **Ajustes de terminados** (ajuste, merma de almacén, robo, dañado, entrada por
  ajuste) en la póliza mensual, contra el papel nuevo `PROD_AJUSTE_TERM`.
- Pestaña **Producción** en el hub de Pólizas.
- **Ensayo de recursos** arreglado (ERRORES #208).

**Comprobación.** 16 pruebas de A4/A5 (500 combinaciones al azar que cuadran
exacto), 2 de ajustes; ensayo `piloto.ts` (29 OK): monta noviembre, baja el papel
de trabajo, lo evalúa como Excel y cuadra a mano material, mano de obra,
terminados, producción en proceso, puentes y costo de ventas. 3 sabotajes al papel
y 1 a los ajustes, todos detectados. Ensayos de las ocho fases en verde.

**No se hizo:** el piloto con una empresa real (lo corre el usuario); costo de
ventas de la reventa. Ver PENDIENTES.

---

**Además, dos guías en PDF del estímulo a combustibles (DOF):** `docs/ESTIMULO_DIESEL_INDICADORES.pdf` (lo que ve el usuario en Indicadores: tarjeta de vigencia, histórico, calculadora) y `docs/ESTIMULO_DIESEL_SUPERADMIN.pdf` (pestañas, cotejo, candados y cómo encenderlo en producción). Generador `docs/estimulo_combustibles_pdf.py`. Los ejemplos usan cifras inventadas, marcadas como tales.

## 27/12/2026 — Producción, fase 7: la contabilización

**Contexto.** El usuario pidió la fase 7. Decidió: **una póliza por orden, al
cerrarla**; **costo de ventas sólo de lo fabricado**; y que los **puentes se salden
cada mes** contra la cuenta de gasto que elija la empresa.

**Qué se hizo.**
- Migración 29c: `produccion_polizas` (qué póliza salió de qué evento, una por
  evento), origen `PRODUCCION` en `journal_entries`, y `agrupador` de las cuentas
  fijas a 40 caracteres (arregla «Una sola cuenta», ERRORES #207).
- Diez papeles `PROD_*` que la empresa asigna en Asignación de cuentas →
  Producción. Ningún número de cuenta ni agrupador SAT en el código, y sin
  respaldo por agrupador: si falta la cuenta, la póliza espera.
- Al cerrar una orden sale su póliza: material (abono materias primas), mano de
  obra (abono puente), máquina y energía (abono puente), terminados, merma
  anormal y variación (cargo o abono); producción en proceso se carga y se
  descarga completa. Si falta una cuenta o el mes está cerrado, la orden se cierra
  igual y la póliza queda pendiente con su motivo.
- Pantalla Producción → **Contabilización**: órdenes por contabilizar (con la
  póliza a la vista), costo de ventas del mes, puentes del mes (aplicado contra
  nómina real de la gente ligada y depreciación + energía de las máquinas; saldar
  deja el puente en cero y recoge restos de meses anteriores) y cuadre orden por
  orden (póliza = orden = kardex, producción en proceso en cero, material de
  órdenes abiertas aparte).
- El aviso de cierre de la orden dice qué pasó con su póliza.

**Comprobación.** 21 pruebas puras; ensayo contra Postgres en UTC (45 OK):
criterios 6, 7 y 10 del plan, dos contabilizaciones a la vez, mes cerrado,
borrar la póliza en el libro diario y costo de ventas sin reventa; 10 sabotajes
detectados con control positivo. Ensayos de las otras fases: todos bien menos el
de recursos, viejo desde la fase 5 (ERRORES #208). Pantallas abiertas en el
navegador con datos del ensayo.

**No se hizo:** salidas de terminados que no son venta, costo de ventas de la
reventa, pestaña en el hub de Pólizas. Ver PENDIENTES.

---

## 27/12/2026 — Indicadores 2026/2027 y estímulo fiscal al diésel (DOF)

**Contexto.** El usuario subió una especificación para separar los indicadores por
ejercicio y traer del DOF el estímulo semanal a combustibles, sin publicar nada
sin aprobación. Con «Continúa» aprobó las seis recomendaciones del plan.

**Qué se hizo.**
- Migraciones 29a (DOF: configuración, corridas, publicaciones, estímulo, cuotas
  IEPS anuales, bitácora con justificación; triggers que impiden aprobar dos
  periodos encimados) y 29b (evidencia por ejercicio: estado, vigencia y fuente de
  UMA, salarios, UMI, INPC, ISR, subsidio, IMSS y recargos; sin cifras).
- Módulo `fiscal-dof`: cliente del SIDOF (sólo lectura, respeta robots.txt, una
  petición por segundo), extractor del acuerdo semanal y de las cuotas anuales,
  validador con cotejo exacto (BigInt / NUMERIC, nunca float) y servicio.
- Todo entra PENDIENTE. Super Admin aprueba en lote (todo o nada), rechaza o
  corrige con justificación; corregir lo aprobado crea una versión nueva y deja la
  anterior SUSTITUIDA. Aprobar una cuota recoteja los semanales pendientes.
- Reloj diario (`ENABLE_DOF_ESTIMULOS_CRON`, hora en Super Admin, 08:30 por
  omisión) e «Importar histórico».
- Pantallas: Super Admin → «Estímulos a combustibles (DOF)» (cinco pestañas) y, en
  Contabilidad → Indicadores, «Fuente y estado por ejercicio» y, al final,
  «Estímulo fiscal al diésel» (vigente, histórico y calculadora con leyenda).

**Comprobación.** 28 pruebas nuevas con copias reales del SIDOF; ensayo contra
Postgres en UTC (46 OK); 8 sabotajes detectados con control positivo; jest
2727/2727. Contra el DOF vivo (base local): el histórico 2026 trajo 53 acuerdos y
las cuotas, sin errores de extracción, con 2026 cubierto día por día sin huecos ni
encimes. Se encontraron y arreglaron el 406 del SIDOF (ERRORES #203), los avisos
cruzados (#204) y el cotejo viejo (#205).

**No se hizo:** fase 7 (ligar a CFDI, tesorería y vehículos), extracción de región
fronteriza y UMA con vigencia por fecha dentro de la nómina.

---

## 27/12/2026 — Producción, fase 6: cierre de órdenes y módulo aparte

**Contexto.** El usuario pidió la fase 6 (costeo y cierre) y que Producción fuera
un módulo aparte con habilidades finas, porque no todos los clientes fabrican.
Decidió: parciales al estándar con ajuste al cierre, merma como tolerancia en la
receta, y ver costos como habilidad aparte.

**Qué se hizo.**
- Módulo contratable `produccion` y grupo de trabajo PRODUCCION; ocho
  capacidades `produccion:*` y plantillas JEFE_PRODUCCION / OPERADOR_PRODUCCION.
  Las empresas con datos de producción lo reciben solas (migración 28a).
  Unidades y equivalencias se queda en Productos (ERRORES #200).
- `produccion:costos` no la hereda un MANAGER; sin ella el servidor quita los
  importes (`costos-visibles.ts`) y las pantallas enseñan «—».
- Orden: EN PROCESO → TERMINADA → CERRADA. Entregas parciales al costo estándar
  (`orden_entregas`, idempotentes por clave); al cerrar, el último lote absorbe la
  diferencia o queda variación del periodo; merma anormal sobre la tolerancia de
  la receta, con motivo obligatorio; foto en `orden_costos` (migración 28b).
- Pantalla «Lo producido» en la orden y campo de merma normal en la receta.

**Pruebas.** Jest completo 2699/2699; ensayos cierre 42/42, órdenes 96/96,
conversión 57/57, recetas 48/48; sabotaje tanda T 17/17 caen; criterio 1 del plan
($1,977.80 / 13,850 = $0.142801) en prueba. Pantallas abiertas como jefe y como
operador sin costos.

**Sin hacer (dicho).** Agentes A4 y A5; póliza (fase 7).

---








## 16/12/2026 (noche) — El kiosco 2 y la puerta que solo abria desde fuera

El checador ya funciona. Quedaban dos cosas del segundo kiosco.

**1. «Quiero cerrar el aplicativo pero no deja» (ERRORES #146).** Un callejon
sin salida de verdad: la AUTO-ENTRADA guarda la credencial en localStorage y
`App.tsx` entra sola al abrir. Para apagarla habia que ir al login y desmarcar
la casilla — pero al login no se llega, porque la auto-entrada se adelanta.
`logout()` tampoco la tocaba: limpia sessionStorage, y la credencial del kiosco
vive en localStorage. Cerrar la app no servia, cerrar sesion no servia: la unica
salida era borrar los datos del navegador.

El boton «Salir» que ya existia resolvia quedarse atrapado DENTRO de la
pantalla, no dentro del equipo.

Ahora, si el equipo entra solo, la confirmacion ofrece **«Salir y desconectar
este equipo»**: olvida la credencial, olvida que kiosco es, cierra sesion. Con
la consecuencia escrita, y solo donde hace falta.

**2. «El aparato 2 me marca kiosko1» (ERRORES #147).** No era un fallo: son tres
cosas distintas que se parecen. El KIOSCO es un centro del catalogo (Checador →
Kioscos); QUE kiosco es cada aparato se elige en el aparato; y el USUARIO con
que entra no decide ninguna de las dos. Crear un usuario nuevo para el segundo
equipo no crea un kiosco nuevo.

Es una suposicion razonable —en casi todo lo demas la cuenta define el
contexto— y nada en pantalla la desmentia. Arreglo de redaccion: el indicador
pasa de «Kiosko 1 · cambiar» en gris a **«Este equipo: Kiosko 1 · cambiar»**, 44
px y el enlace en azul; y el selector añade «Lo elige cada equipo por separado,
no la cuenta con la que entras. ¿No está el de este sitio? Se da de alta en
Checador → Kioscos».

**Verificado montando los componentes aislados** (con un montador temporal que
se borro despues): el dialogo con y sin auto-entrada, que desconectar deja las
dos claves en null, el indicador nuevo a 44 px, el selector con sus dos
opciones, y el ciclo entero de elegir Kiosko 2 → se guarda → «cambiar» vuelve a
preguntar.

ZIP 8,704 KB.

---
## 16/12/2026 (tarde) — Los .wasm, y el service worker que los saboteaba

El usuario autorizo bajar los binarios del acelerador. Se bajaron de jsdelivr
(version 4.22.0, la que pide el propio bundle), se comprobo que los tres son
WebAssembly legitimo —magic `0061736d`, ningun HTML colado— y se pusieron en
`public/vendor/`.

**Correccion de un dato que le di al usuario:** dije 303 KB y son **1.17 MB**.
Aquello era el tamano COMPRIMIDO que reporta el CDN en el content-length; sin
comprimir pesan 304 + 415 + 425 KB. Sigue siendo poco al lado de los ~7 MB de
modelos que ya se sirven, pero el dato estaba mal.

**Y entonces no funciono.** Con los binarios servidos y comprobados por HEAD
(`200 application/wasm`), el checador seguia cayendo a CPU.

La pista: `fetch(url)` daba HTML, `fetch(url, {cache:'reload'})` daba HTML, pero
`fetch(url + '?v=' + Date.now())` daba el WASM bueno. Que el `reload` no
cambiara nada descarta la cache del navegador. Era el **service worker**.

`public/sw.js` guardaba toda respuesta con `r.ok` — y **`r.ok` es true para el
index.html**, que es lo que el SPA responde a cualquier ruta que no exista. Asi
que cuando el `.wasm` todavia no estaba subido, el service worker guardo el
index.html BAJO LA URL DEL BINARIO. Y esa rama es cache-first: el equipo sirve
lo guardado y no vuelve a preguntar nunca.

**Lo que lo hacia grave:** los kioscos en produccion YA estaban envenenados —el
codigo viejo pedia el .wasm por omision y recibia el index.html—, asi que subir
los binarios no habria arreglado nada en esos equipos. El fallo deja de estar en
el servidor y pasa a estar dentro de cada tableta, una por una.

**Arreglo en dos mitades, y hacen falta las dos** (ERRORES #145): mirar el
content-type antes de guardar, y subir `CACHE` a `gdm-nexo-v3`, que es lo unico
que limpia los equipos ya envenenados.

**Verificado partiendo de un kiosco envenenado de verdad:** la cache v2 tenia
4,450 bytes de text/html bajo la URL del .wasm; tras actualizar el SW
desaparece; recarga limpia -> backend **wasm, 27-29 ms por cara, cero peticiones
al CDN**, y el SW guarda 424,594 bytes de application/wasm. La guardia
falsificada: un archivo inexistente devuelve el index.html y NO se guarda,
mientras el binario legitimo si.

ZIP de 8,315 a 8,702 KB, con los tres binarios dentro.

---
## 16/12/2026 — El kiosco facial reventaba en los equipos modestos

**Sintoma.** Al dar de alta un usuario nuevo de kiosco: «The highest priority
backend 'wasm' has not yet been initialized».

**Causa.** `faceApi.ts` cargaba modelos y detectaba caras sin esperar a que
TensorFlow arrancara ningun backend. El bundle trae TF.js 4.22 con tres —`cpu`,
`webgl`, `wasm`— y **`webgl` y `wasm` empatan en prioridad (2)**. En un equipo
con WebGL gana `webgl`, que queda listo enseguida y tapa el fallo. En uno SIN
WebGL gana `wasm`, que arranca de forma asincrona. De ahi que solo reventara en
los equipos modestos: los que se usan de kiosco.

**Lo que ademas estaba roto y nadie veia.** Los `.wasm` no estan servidos, y el
SPA responde el index.html con status **200** a lo que no existe. TF intentaba
instanciar HTML como WebAssembly, fallaba y **caia a CPU en silencio**: medido,
**455 ms por cuadro contra 33 ms, 18 veces mas lento**, en un equipo de
escritorio. En una tablet, un kiosco aparentemente colgado.

**Arreglo.** El backend se elige a proposito —WebGL, luego WASM con los binarios
del mismo origen y el CDN de respaldo en la version exacta que pide el bundle,
luego CPU— y siempre con `await tf.ready()`. El 404 disfrazado se detecta por el
content-type.

**El intento que no funciono** (ERRORES #144): probar `[LOCAL, CDN]` uno tras
otro. TF descarta el backend en cuanto falla una vez, asi que el respaldo nunca
llegaba a usarse y acababa en CPU igual. Se vio verificando en el navegador, no
leyendo el codigo. La ruta se decide ANTES de gastar el unico intento.

**Verificado en vivo**, con el modulo real transpilado por Vite y los tres
escenarios: equipo normal (WebGL, 33 ms), equipo del kiosco sin WebGL (**WASM,
26 ms** — antes el error) y el peor caso sin WebGL ni internet (CPU, 575 ms, con
el aviso saliendo).

**Lo que quedo de herramienta:** `public/diagnostico-checador.html`. Se abre EN
EL KIOSCO —sin iniciar sesion, sin tocar la camara, funciona aunque el kiosco no
cargue— y dice que acelerador usa, cuantos ms tarda por cara, si los archivos
estan servidos y QUE HACER si va lento. El reconocimiento corre en el equipo,
asi que esto desde Render no se puede ver.

**Pendiente:** subir los 3 binarios `.wasm` (303 KB) a `public/vendor/` para
completar el self-host. Sin ellos funciona, pero los equipos sin WebGL dependen
del CDN —y esa dependencia ya dio problemas en 2026-09-28 con datos moviles—.

---
## 15/12/2026 (cierre) — ENABLE_BUZON_CRON puesto, y una prueba que lo protege

El usuario capturo la variable en Render con el valor **`TRUE`**, en mayusculas.
Funciona: `banderaEncendida` normaliza con `.trim().toLowerCase()`.

Pero al comprobarlo salto algo: **`src/utils/env-flag.ts` no tenia ni una
prueba**. Y ese helper existe precisamente porque ya fallo —su propio comentario
lo cuenta: el barrido de cumplimiento y la descarga del SAT estaban en `TRUE`
con una comparacion `=== 'true'` exacta, y los relojes no sonaban—. El porque
estaba documentado en un comentario, y un comentario no tumba una suite.

Es el peor tipo de fallo posible: no hay excepcion, no hay nada rojo, solo un
`info` que nadie lee. El sintoma llega semanas despues y disfrazado de «no me
baja nada».

Suite nueva: 35 pruebas sobre las dos funciones. Siete sabotajes, siete caidas.
El que importa es **S3** —quitar el `toLowerCase`— porque tumba 5 pruebas: es
exactamente el `TRUE` que esta escrito en Render en este momento. Y **S6**
—hacer que una variable sin definir APAGUE— protege lo contrario: las banderas
encendidas de fabrica, como la limpieza del SAT, solo se apagan diciendolo.

92 suites, 1517 pruebas verdes (eran 91/1482). Quitado el pendiente de la
variable en docs/PENDIENTES.md.

---
## 15/12/2026 (noche) — Ejercicio 2027: minimos oficiales, ISR presunto

**Contexto.** El usuario trajo el documento de la CONASAMI con los salarios
minimos de 2027 y dijo: «todo parece indicar que las tablas de ISR seran las
mismas para 2026 y 2027, asi que actualizalas».

**Los salarios minimos ya estaban** —capturados el 08/12/2026— y el documento
los CONFIRMA peso por peso: general $348.12 (MIR $11.83 + fijacion 6.5% =
+10.5%) y Zona Libre de la Frontera Norte $462.91 (+5.0%). Lo que falta de
verdad, y lo dice la propia nota del ejercicio, es la tarifa del Art. 96.

**Decision.** Sembrar las tarifas de 2027 iguales a las de 2026, **marcadas como
PRESUNTAS**.

La presuncion es razonable: el Art. 152 ultimo parrafo de la LISR solo manda
actualizar cuando la inflacion acumulada pasa del 10%, y 2023, 2024 y 2025 ya
compartieron tabla por eso. Pero **probable no es publicado**: el Anexo 8 de la
RMF 2027 sale a finales de diciembre.

Las dos alternativas eran malas —no sembrar nada deja sin calcular ninguna
nomina el 1 de enero; sembrar sin marcar retiene de mas o de menos a toda la
plantilla todo el ano y en silencio, porque nadie vuelve a mirar una tabla que
«ya estaba»—. Se siembra, y el sistema lo dice en voz alta: columnas `presunta`
y `fuente` en `nomina_tarifa_isr` y `nomina_subsidio`, y un aviso que sale **el
primero** de la lista y dice que **lo retenido puede tener que recalcularse**.
La marca no cambia el calculo: si lo cambiara, nadie se atreveria a sembrar.

**Lo que NO se invento.** La UMA de 2027 (la publica el INEGI en enero; en
ENERO rige la de 2026, que es la que ya esta) y el subsidio a partir de febrero
(sin decreto no se conoce el tope, y un subsidio con tope inventado se lo
aplica a quien no le toca). Solo se sembro el subsidio de enero, que es
derivable sin adivinar. El ejercicio SIGUE sin confirmar, y debe seguir asi.

**Consecuencia.** 91 suites, 1482 pruebas verdes (eran 90/1461). 10 sabotajes,
10 caidas —tras arreglar la suite, ver abajo—. Ensayo contra Postgres: 33 filas
identicas a 2026 al centavo, la marca llega a quien la lee, el aviso sale
primero, y con las mismas tarifas se retiene lo mismo en los dos anos.

**ERRORES #143, el tropiezo del dia:** los primeros siete sabotajes pasaron
todos. La suite nueva no compilaba —asumi la firma de `calcularIsr`— y
`npx jest isr-2027` casaba tambien con `lisr-2027.test.ts`, de contabilidad. El
renglon «Tests: 26 passed» contaba las de la OTRA suite. Una suite que no existe
informando que todo esta bien. Desde ahora los sabotajes van contra la ruta
exacta, y antes de sabotear se comprueba «Test Suites: 1 passed, 1 total».

**Pendiente, en docs/ISR_2027.md:** cuando salga el DOF, cotejar y apagar la
marca —o corregir Y revisar que nominas se calcularon con la tarifa vieja—.

---
## 15/12/2026 (tarde) — El PDF del buzon no bajaba: los nombres eran inventados

**Contexto.** Por la manana se arreglo el MENSAJE del buzon: donde decia «el SAT
mando los datos pero no el PDF» pasaba a decir que habia fallado el proveedor, y
se anadio un boton «Reintentar». El usuario reintento. Siguio sin bajar.

**Lo que pasaba.** El mensaje era mejor y el diagnostico seguia equivocado. El
codigo buscaba el PDF en `archivo`, `contenido`, `pdf`, `documento`, `base64`…
—diez nombres plausibles— y **ninguno existe**. El campo se llama
`fileContent`. Nadie habia leido el contrato del proveedor: se habian adivinado
los nombres, y adivinar nombres falla sin error, devolviendo un `null` que
parece una respuesta.

Lo mismo en las notificaciones: los de verdad son `pdfContent`,
`actoAdministrativoRow.pdfContent` y `acuseRow.pdfContent`. **Tres documentos, y
los tres importan**: la notificacion, el ACTO —que dice que te requieren y de
cuanto— y el acuse —que prueba desde cuando corre el plazo—. Se perdian los
tres. Y `errorDescarga`, que trae el motivo real, tampoco se leia.

**Decision.** Los nombres viven ahora en `satgo-campos.ts`, **copiados del
esquema publicado** (`api.sat-go.com/swagger/v2/swagger.json`), con la fecha en
que se leyo. Una prueba comprueba que los nombres viejos NO producen documento:
si alguien vuelve a adivinar, se entera. Y el `enlace` al portal —que tambien
venia y no se usaba— se pinta como salida: reintentar a veces funciona, el
enlace del SAT siempre lleva al documento.

De paso se vio que `comunicadosfiel` **no sabe filtrar por id**: el `id` que se
le mandaba se ignoraba y cada apertura bajaba el lote entero para tirar todo
menos uno. Ahora se aprovecha.

**SOLICITUDES DE CANCELACION.** Preguntado por el usuario y confirmado: SatGo si
las expone, en `SatWebService/peticiones-pendientes` (por RFC receptor, sin
e.firma). Van **arriba del buzon y en rojo** aunque no sean requerimientos: son
lo unico de esa pantalla con un reloj de **72 horas**, y si nadie contesta la
factura se cancela sola por silencio —con el IVA ya deducido—. El proveedor da
solo los UUID, asi que se cruzan con la boveda para decir de quien es y de
cuanto. Aceptar o rechazar sigue siendo del portal del SAT: aqui se avisa.

**Consecuencia.** 90 suites, 1461 pruebas verdes (eran 89/1438). 10 sabotajes
nuevos, 10 caidas —el primero reproduce el fallo original (buscar el PDF en
`archivo`) y lo tumban 4 pruebas—. Endpoints comprobados contra la API real:
`peticiones-pendientes` da 401 (existe), `comunicadosfiel` 405 (existe, es
POST), y una ruta inventada 404, que es el contraste.

**La leccion, en ERRORES #142:** el error de la manana arreglo lo que se VEIA y
dejo intacto lo que estaba ROTO. Que la explicacion mejore no quiere decir que
el problema se haya tocado.

---
## 15/12/2026 — El buzon del SAT se guarda, y las vigencias en una sola lista

**Contexto.** Dos cosas que no se avisaban solas.

La primera: el Panel fiscal consultaba el buzon tributario EN VIVO cada vez que
alguien abria la pantalla. Tres llamadas con e.firma, lentas, para volver a
traer lo mismo. Y lo que el SAT retira del portal —pasados unos meses— se
perdia: un requerimiento que llego en marzo y que nadie abrio podia no estar en
noviembre. Para perder un acto bastaba con no entrar a esa empresa a tiempo, y a
las empresas sin movimiento no entra nadie.

La segunda: la e.firma y el sello de cada cliente caducan, y cuando caducan no
se rompe una pantalla — ese cliente deja de facturar, o se queda sin descargas
del SAT. Dentro de cada empresa ya se avisaba a 30 y 15 dias y se bloqueaba a 5,
pero eso solo lo ve quien entra a ESA empresa, que normalmente es el cliente, y
se entera el dia que ya no timbra.

**Decision.**

*El buzon se guarda.* Tabla `sat_buzon` con las tres clases (comunicado,
notificacion, requerimiento), lo que mando el SAT sin recortar en `datos`
(JSONB), y el documento cuando se consigue. **Se conserva dos anos y despues se
borra solo** — es una copia de trabajo, no un archivo historico; un buzon de
diez anos acabaria pesando mas que la contabilidad.

La pantalla lee del ARCHIVO, no del portal: abre al instante y sigue ensenando
lo que habia aunque el SAT este caido. «Actualizar» es lo que pregunta, y pide
**todo lo que el proveedor da (24 meses, su tope)**, no seis: lo que se descarte
hoy por viejo no vuelve a estar disponible manana. Un repaso semanal —lunes
06:00 CDMX, media hora despues del barrido de cumplimiento para no pedirle dos
cosas a la vez con la misma e.firma— lo mantiene al dia sin que nadie abra nada.

Dos reglas que no se pueden romper, y por eso tienen prueba y sabotaje: **lo
leido no se desmarca** (la bolsa de «pendientes» del SAT trae todo como no
leido; pisarlo resucitaria cada manana lo ya atendido) y **un documento bajado
no se borra con un null** (el listado viene sin PDF a proposito).

*Las vigencias, en una lista.* `/admin/vigencias`, solo super admin: cliente,
e.firma, sello, dias que faltan, **el que caduca antes arriba**. Mismos cortes
que los avisos de cada empresa —30 avisa, 5 bloquea— para que arriba y abajo no
digan cosas distintas del mismo certificado. De la e.firma se toma la que mas
tarde vence de las no borradas: si alguien subio la nueva antes de que caducara
la vieja, ensenar la vieja seria una alarma falsa.

**Consecuencia.** 5 rutas nuevas (verificadas: 401 con sesion ausente, y 404 una
inventada, que es el contraste que prueba que estan montadas). 89 suites y 1432
pruebas verdes (eran 86/1364). Ensayo contra Postgres real: guardar, no
duplicar, no desmarcar lo leido, no borrar el PDF con un reintento fallido,
contar los intentos, leer los tipos del driver sin perder un dia, y la purga
llevandose lo de hace tres anos y dejando los tres recientes.

Falta: **ENABLE_BUZON_CRON=true en Render** para que el repaso semanal corra. Sin
esa variable el archivo solo crece cuando alguien abre la pantalla o pulsa
«Actualizar», que es justo lo que no pasa en las empresas sin movimiento.

**De paso se arreglo el «Descarga Exitosa: false»** que se veia sin explicacion
(ERRORES #140): el campo llegaba del proveedor y nadie lo miraba, asi que la
pantalla deducia «el SAT no mando el PDF» cuando lo cierto era «el proveedor no
pudo bajarlo» — que es una situacion con arreglo: reintentar. Ahora lo dice y
hay boton.

---
## 2026-12-15 (contabilidad) — APLICADO EN PRODUCCION, y queda como el procedimiento

**Se corrio el renumerado del catalogo de BEOA730829LJ0 en produccion y
funciono.** 91 cuentas renumeradas, de `2-10-05-001` a `2-10-05-093`. Los
proveedores duplicados —TEJADA MARTINEZ y ESTACION CUSTODIA— se quedan con dos
cuentas cada uno, como se pidio; se unifican despues con la pestana «Por
nombre». Las dos que agrupan a otras (`2-1-00-00 PROVEEDORES` y `2-1-00-50
FARMACIAS DE SIMILARES`) quedaron fuera, y por eso la serie tiene los huecos
`005` y `052`.

**DECISION: este es el procedimiento estandar para corregir un catalogo.** No
una correccion automatica. Cada cliente tiene su catalogo —del SAT o propio— y
se analiza empresa por empresa; que cuenta va con cual lo sabe quien lleva la
contabilidad. Lo que puede hacer el programa es aplicar esa decision sin romper
nada y sin que se le escape una referencia.

**Y EL EXCEL QUE EXPORTA NEXO ES LA PLANTILLA.** No hay otro formato ni hay nada
que preparar: se exporta el catalogo, se anade UNA columna con el codigo que
debe quedar, y se sube. La columna puede ir en cualquier sitio a la derecha —la
herramienta busca la que mas codigos tenga—, los renglones que no se tocan se
dejan en blanco, y el amarillo es para la persona: el programa no mira colores.
La receta completa, con los cuatro numeros que hay que mirar antes de aplicar,
esta en `docs/RENUMERAR_POR_LISTA.md`.

**EL TROPIEZO DEL PRIMER INTENTO, que ya esta corregido.** La primera vez se
subio la hoja de VUELTA ATRAS —la misma con las columnas invertidas, que solo
sirve DESPUES de renumerar— y salieron noventa y dos «no encaja en la mascara».
El motor no se equivoco: rechazo todo y no escribio nada. Pero noventa y dos
mensajes ciertos no decian lo unico que hacia falta saber. Ahora, cuando mas de
la mitad de los renglones no aplican, el motor deja de mirar los renglones y
mira el archivo: prueba a leerlo del otro lado y, si asi encajarian muchos mas,
lo dice por su nombre (ERRORES 139).

**Tambien se vio** que el panel no aparecia porque faltaba subir el ZIP al
hosting: el backend ya tenia el codigo —la ruta respondia 401, no 404— pero el
navegador servia el frontend anterior. Merece recordarlo: **un cambio de
pantalla necesita el ZIP, no solo el push**.

---

## 2026-12-15 (contabilidad) — La herramienta que aplica la hoja de calculo

**De donde viene.** El usuario mando el catalogo real de BEOA730829LJ0 en Excel:
93 proveedores en amarillo, y en una columna anadida a mano el codigo que debe
quedar. Pidio tres cosas: cambiar la numeracion, y mover los cargos y abonos
«para no descuadrar».

**LO PRIMERO, porque cambia lo que hay que hacer.** El tercer paso casi nunca
hace falta, y en los 93 renglones de esa hoja no hace falta en ninguno. Cuando
una cuenta cambia de codigo sigue siendo la MISMA fila: las polizas guardan el
identificador interno, no el codigo. Los importes ya estan donde tienen que
estar. Medido en el ensayo: cargos 418,611.83 y abonos 418,611.83 antes y
despues de renumerar las 91.

Mover importes solo hace falta cuando el codigo nuevo YA lo usa otra cuenta que
no se mueve. Eso no es renumerar: es FUSIONAR, y no se deshace. La herramienta
distingue los dos casos sola.

**EL CASO INTERMEDIO, que es el que confunde y la hoja tiene.** `2-10-05-001`
existe hoy (TEJADA MARTINEZ) y la hoja manda ahi a HDI SEGUROS. No es un choque:
TEJADA se va al `053` en el renglon 60, asi que el `001` queda libre. Es una
CADENA, y por eso el catalogo se aplica en DOS PASADAS. A una sola, el indice
unico revienta a media lista contra un codigo que iba a quedar libre dos
renglones despues.

**LA HERRAMIENTA** (`renumerar-plan.service.ts`): sube la hoja, saca los pares
buscando la columna que mas codigos tenga —no da por sentada la I—, y dice
renglon por renglon que pasaria. Se niega a: mascara de punto, destino fuera de
mascara, dos cuentas con el mismo destino, inventar una cuenta que no esta,
mover una concentradora sin pedirlo, fusionar sin pedirlo, borrar la cuenta que
se vacia (la desactiva), y aplicar una simulacion que ya no corresponde —la
huella cubre el catalogo Y la lista—. Al fusionar SUMA los saldos ya calculados
de cada periodo: si no, la balanza de los cerrados se queda corta justo por el
importe de la cuenta que desaparece.

**ENSAYO CON LOS 93 PARES REALES, contra Postgres.** 91 renumeradas, 2 apartadas,
0 fusiones, 0 ilegibles, 0 que no esten. Balanza identica. Serie de
2-10-05-001 a 2-10-05-093 con dos huecos (5 y 52) que son los numeros que la
hoja reserva a las apartadas. 91 apuntes de rastro. La base quedo como estaba.

**DOS DECISIONES QUE QUEDAN Y SON DEL USUARIO.** `2-1-00-00 PROVEEDORES` es la
concentradora de las otras sesenta y la hoja la manda al `2-10-05-005` como un
proveedor mas: casi seguro es arrastre de haber marcado la columna entera.
`2-1-00-50 FARMACIAS DE SIMILARES` esta marcada como que no admite movimientos,
lo que parece un error de captura. Las dos se apartan y se dice por que.

**DE PASO, lo que el archivo destapo:** dos proveedores duplicados (TEJADA y
ESTACION CUSTODIA, con dos cuentas cada uno), el agrupador repartido entre 201
(33 cuentas) y 201.01 (60), y bancos y dependencias —BBVA, HSBC, Santander,
Banorte, CFE, IMPI, Secretaria de Finanzas— colgando de «Proveedores», donde
contablemente varios no van. Nada de eso lo decide un programa; esta escrito en
`docs/RENUMERAR_POR_LISTA.md`.

**Verificado.** 25 pruebas nuevas. **Siete sabotajes, siete caidas** — pero uno
no tumbo nada a la primera y destapo una prueba mal planteada (ERROR 138: la
fusion solo se probaba en el plan que SOLO tiene fusiones, donde otra guardia
tapaba el agujero; hacia falta el plan MIXTO). Suite: 86 suites, 1360 pruebas.

---

## 2026-12-15 (contabilidad / tesoreria) — El RFC ya sirve de algo, y las series se ordenan

**De donde viene.** El usuario pregunto, con razon, «realmente que hacen?, ya que
no veo cambios». La respuesta honesta era que casi nada: la regla de seguridad
del RFC estaba INERTE —nadie llenaba `bancos_movimientos.rfc_contraparte`, asi
que la condicion «si ambos lados traen RFC» no se cumplia nunca— y la huella de
simulacion solo se nota en un caso raro. Cerradura puesta, llave no.

**1. EL RFC, DE PRINCIPIO A FIN (los tres puntos).**

- **Se lee del concepto.** Muchos SPEI traen el RFC escrito en el texto del
  movimiento. `rfc-en-concepto.ts` lo saca con su formato oficial completo: 3 o
  4 letras, seis digitos que tienen que ser una FECHA de verdad, y tres de
  homoclave. No infiere nada; si no esta escrito, se queda vacio. Descarta el
  RFC de la propia empresa (en un SPEI el banco escribe los dos lados), los
  genericos XAXX/XEXX, y los casos con dos contrapartes distintas, donde no se
  puede saber cual es.
- **Se ve y se captura.** Debajo del concepto de cada movimiento, en azul si lo
  hay y como «+ RFC» si no. Un clic y se escribe. Casi ningun banco mexicano lo
  manda, asi que lo que se lee del texto es un regalo, no la norma.
- **Boton «Detectar RFC»** para los estados YA cargados: los nuevos lo guardan
  al importarse, pero los meses que ya estaban en la base se habrian quedado sin
  el justo donde mas se usa.

Con eso la regla del §4.2 empieza a actuar de verdad: dos proveedores cobrando
lo mismo el mismo dia dejan de emparejarse al azar.

**2. RENUMERAR UNA SERIE (`renumerar-serie.service.ts`).** Es lo que pedia el
piloto y no existia. Las correcciones anteriores arreglan como se ESCRIBE un
codigo; esta lo REASIGNA: toma las cuentas de movimiento que cuelgan de un
prefijo y las deja consecutivas bajo una subcuenta. El caso real: proveedores
repartidos entre `2-10-00-100` y `2-10-09-900` que deben quedar en
`2-10-05-001`, `002`, `003` con agrupador `201.01`.

Dos decisiones de diseno que valen la pena:

- **El orden se DECLARA.** Quien se queda con el `001` sale de la fecha de alta,
  y a igualdad de fecha del codigo actual. La pantalla lo dice con todas sus
  letras para que se apruebe o se rechace, en vez de que salga un orden del que
  nadie se hace responsable.
- **Dos pasadas sobre el catalogo.** Una serie se renumera sobre si misma: la
  que esta en el `003` puede tener que irse al `001` mientras otra llega al
  `003`. A una sola pasada el indice unico revienta a media lista contra un
  codigo que iba a quedar libre dos renglones despues. Primero todas salen a un
  temporal, despues aterrizan, y las dos pasadas van en la misma transaccion.

Se niega a: trabajar con mascara de punto, inventar capacidad cuando no caben,
pisar un destino ocupado, tocar concentradoras o la madre, pisar un agrupador
que ya tiene valor, y aplicar una simulacion que ya no corresponde.

**3. LA PANTALLA DE CONCILIACION, con la identidad del diseno.** Encabezados
azul marino con su icono, totales al pie de cada panel y un panel **Resultado de
la Conciliacion** con las tres cifras que se miran al final —conciliados, por
conciliar, en transito— y la **diferencia neta**, que hasta ahora no estaba en
ningun sitio: habia que sumarlo a mano o bajar al PDF.

**UN AVISO SOBRE EL PILOTO QUE HAY QUE LEER.** El diagnostico dice que el
catalogo usa `#-#-##-##-###` (5 segmentos) y la configurada es `#-##-##-###`
(4). Pero `2-10-05-001` tiene CUATRO segmentos: encaja en la **configurada**. O
sea, la configurada es la buena y es la DEDUCCION la que esta contaminada por
las cuentas mal numeradas. **No hay que usar «Usar la mascara deducida» en esta
empresa**: propondria justo lo contrario de lo que se busca. Es un limite real
del diagnostico: cuando mas de medio catalogo esta mal, lo que el catalogo «usa»
no es lo que «deberia usar», y el motor deduce lo primero. Queda escrito en
`docs/PILOTO_BEOA_COMO_CORRERLO.md`, con el paso a paso de la ejecucion.

**Verificado.** 34 pruebas nuevas (16 del RFC, 18 de la serie). **Diez
sabotajes, diez caidas.** tsc limpio y build de Vite completo. Suite: 85 suites,
1329 pruebas.

---

## 2026-12-15 (contabilidad / tesoreria) — Dos especificaciones nuevas: lo que ya estaba y los dos huecos que no

**Lo que llego.** Dos documentos: la especificacion de **conciliacion bancaria
V1.2** y el **piloto de normalizacion de proveedores**. Los dos ordenan lo mismo
antes de programar: revisar lo que ya existe, reutilizar y no duplicar. Ese
cotejo es `docs/COTEJO_ESPECIFICACIONES_2026-12-15.md`; las dos
especificaciones entran al repositorio tal cual llegaron.

**El resultado del cotejo: casi todo estaba.** De la conciliacion, la pantalla
50/50, la carga de estados de cuenta (PDF de varios bancos, OCR, PDF con clave),
el auxiliar desde las polizas, el cotejo por importe y fecha, la relacion unica,
los conciliados fuera de pendientes, las aplicaciones parciales y multiples. Del
piloto, las etapas 1 a 4 completas, la separacion del agrupador SAT, el guion
como separador y la identidad permanente, que resulto ser el UUID de siempre.

**Dos huecos reales, los dos silenciosos.**

**1. El RFC no era un dato en el auxiliar del banco.** `party_rfc` existe y se
llena en catorce sitios, pero NO en los renglones de la cuenta 102: ahi el RFC
vivia solo dentro del texto del concepto. Para leerlo servia; para que un motor
lo compare, no. Ahora los renglones de banco (cobro y pago) lo llevan como campo.

Con eso se pudo poner **la regla de seguridad del RFC** (§4.2): cuando los dos
lados traen RFC y no es el mismo, el candidato se descarta. Antes el cotejo
emparejaba solo por importe (±10 centavos) y fecha mas cercana, asi que dos
proveedores cobrando lo mismo el mismo dia se emparejaban al azar, el movimiento
quedaba en verde y salia de pendientes: nadie lo volvia a mirar.

Lo que NO se implemento, a proposito: mandar a revision manual cuando solo UNO de
los dos tiene RFC. Eso apagaria la conciliacion automatica entera, porque hoy casi
ningun estado de cuenta mexicano trae RFC. El propio §4.2 lo deja abierto; queda
como decision del usuario, con dos pruebas que fijan el comportamiento para que
cambiarlo sea deliberado.

**2. La simulacion no estaba amarrada a lo que se aplicaba.** `ejecutar*` volvia
a simular por dentro —bien— pero aplicaba lo que saliera ENTONCES. Si alguien
daba de alta tres cuentas mientras el administrador leia la simulacion, se
aplicaba un plan que nadie habia visto, y el reporte final cuadraba consigo
mismo. Es justo lo que el piloto prohibe: «verificar que el estado de los datos
siga siendo el mismo que se simulo».

Ahora cada plan trae una **huella** del estado analizado —la mascara configurada
mas el id y el codigo de cada cuenta— y aplicar sin ella, o con una que ya no
corresponde, se niega. El id entra a proposito: si solo mirara los codigos,
intercambiar dos cuentas daria la misma huella cuando en realidad cada partida
historica quedo colgando de otra cuenta.

**Dos cosas que hay que saber del piloto.**

- **El RFC del documento esta mal escrito.** Dice `BEAO730829LJ0` cuatro veces;
  el real es **`BEOA730829LJ0`** (BE-rnal O-rnelas A-ntonio). Apuntado a BEAO, la
  herramienta responderia «no existe esa empresa» sin que nada apunte a una
  errata de dos letras.
- **El catalogo de esa empresa usa PUNTOS y el documento exige GUIONES.** No es
  contradiccion: es el trabajo. El documento describe el destino (`2-10-05-001`)
  y el catalogo esta en el origen (`2.10.05.001`). La pieza que los une ya existe
  —el renumerador de separador, con sus once columnas de referencias— y es la
  primera correccion que hay que correr alla.

**Lo que falta, y es trabajo nuevo de verdad:** la secuencia de proveedores
`2-10-05-001`, `002`, `003`… La herramienta corrige como se ESCRIBE un codigo, no
lo REASIGNA dentro de una serie. Y antes exige confirmar en el catalogo real que
`2-10-05` es la subcuenta correcta y que `201.01` le corresponde, que es lo que el
propio documento llama «validacion previa indispensable».

**Verificado.** 16 pruebas nuevas; ocho sabotajes, ocho caidas. Dos no cayeron a
la primera y dejaron los errores #134 (el mock devuelve la columna aunque el
SELECT deje de pedirla) y #135 (una guardia duplicada necesita un sabotaje
duplicado). Las 16 pruebas viejas del normalizador se adaptaron para pasar por la
huella: llamar a `ejecutar*` a pelo ahora falla, y habrian seguido «en verde»
probando otra cosa de la que dicen. Suite: 83 suites, 1295 pruebas.

Migracion `2026-12-16_rfc_conciliacion.sql` (`bancos_movimientos.rfc_contraparte`,
nace NULL y nunca se infiere). **Al desplegar: backend primero.**

---

## 2026-12-14 (contabilidad) — Replanteo del reacomodo del catalogo: lo que se descubrio construyendolo

**Por que.** Lo de hoy quedo desplegado (`568c4ae`, ZIP subido), y el usuario
pidio documentarlo todo «para replantear lo de la herramienta del reacomodo de
los catalogos de cuenta». El documento que habia —la auditoria del §17— es el
analisis PREVIO a programar, y ya no describe lo que existe: construirlo cambio
tres de sus suposiciones y destapo una cuarta que no estaba.

**Lo que se escribio.** `docs/REACOMODO_CATALOGO_REPLANTEO.md`: inventario de
las piezas, lo que la construccion corrigio del plan, lo que la herramienta NO
hace (con el porque), el caso real de la captura paso a paso, y **seis
decisiones** con una recomendacion en cada una. La auditoria vieja lleva ahora un
aviso arriba que apunta aqui y se conserva como el analisis que fue.

**Los dos hallazgos que de verdad cambian el planteamiento.**

**1. El SAT publica el codigo de la cuenta, y nadie lo habia mirado.** El Anexo
24 escribe `NumCta="<codigo>"` en el catalogo y en cada renglon de la balanza.
Renumerar despues de haber enviado el catalogo obliga a **reenviarlo**: los
importes y el `CodAgrup` no cambian, el `NumCta` si. Y peor: **NEXO no sabe que
se envio** —solo genera el XML; el buzon lo opera el usuario con su e.firma— asi
que no puede avisar solo. En la base no hay ninguna tabla de envios, y no es un
olvido: NEXO nunca estuvo en ese lado. Queda como el primer trabajo del
replanteo, y es barato: una advertencia honesta antes de normalizar.

**2. Los periodos cerrados eran un falso riesgo, y conviene decirlo.** La
auditoria marco R-1 como el riesgo mas serio. Verificado contra la base:
`accounting_period_balances.account_id` es **UUID con FK**, igual que
`journal_lines.account_id`. Los saldos guardados no apuntan por codigo, asi que
renumerar no los toca **ni siquiera en un mes cerrado**. Por eso las correcciones
no comprueban periodos cerrados: era una decision implicita, ahora esta escrita y
verificada. R-1 sigue valiendo entero para MOVER partidas (fusionar cuentas,
§9), que es otra cosa.

Hoy el diagnostico lista los periodos cerrados sin explicar que no importan, que
es peor que no listarlos: parece una advertencia sin consecuencia.

**Lo que NO se toco.** Ni una linea de codigo del reacomodo. El replanteo es
elegir entre caminos, y esas seis decisiones son del usuario, no mias.

Commit `(este)`.

---

## 2026-12-14 (contabilidad) — Compras: la cuenta de gasto se propone sola

**Lo que se pidio.** «En las cuentas de gasto o costo, sugiere una cuenta solo
para aceptar o cambiar, ya que tenemos muchos datos; se predictivo, pon una
recomendacion y aprendes de ella». Y antes: «cuando no hay cuenta, no arrastres
una del primer espacio de proveedor; solo danos la opcion de confirmar o
agregar».

**Lo que se hizo.** En «Documentos por contabilizar» cada factura necesita DOS
cuentas: la del proveedor y la del gasto. Ahora cada renglon vacio ofrece la
suya de un clic, debajo del combo: `usar 6-10-10-004 (7x)`.

De donde sale: de lo que esta empresa ya decidio. Para cada RFC se mira que
cuenta de gasto se le puso en sus facturas anteriores y se propone la MAS USADA;
a igualdad de veces, la MAS RECIENTE, porque un cambio de criterio es mas nuevo
que el criterio viejo. Eso es todo el aprendizaje, y es a proposito que no sea
mas: cada asignacion alimenta la siguiente factura de ese proveedor, sin modelo
que entrenar ni nada que se desincronice.

**Lo que NO hace, que es la parte que importa.**

- **No arrastra la cuenta del renglon de arriba.** Es la tentacion obvia cuando
  una factura no tiene historia, y es justo lo que mete el gasto de un proveedor
  en la cuenta de otro sin dejar rastro de que fue un descuido. Sin historia no
  hay propuesta, y se dice: «captura la primera a mano y la siguiente ya vendra
  propuesta».
- **No pisa una cuenta puesta a mano.** Doble candado: el SELECT solo trae las
  vacias y el UPDATE lo vuelve a exigir. El caso en que una persona se aparta
  del historico es justamente el que hay que respetar.
- **No asigna sola.** Propone con su evidencia —cuantas veces, desde cuando— y
  quien mira decide. Una cuenta de gasto puesta en silencio acaba en la
  declaracion: el dia que el proveedor cambia de giro, la sugerencia sigue
  siendo la de antes y nadie se entera. Si al proveedor se le han puesto cuentas
  distintas, lo avisa: la propuesta es la mas usada, no una unanimidad.
- **No propone una cuenta borrada del catalogo**; la cuenta aparte, porque el
  clic de «usar» guardaria un codigo muerto.

**Un detalle de Express que casi cuesta caro.** La ruta GET de las sugerencias
tenia que ir ANTES de `/comprobantes/:id`: Express casa la primera que encaje, y
para esa ruta la direccion `sugerencias-cuenta-gasto` es un `id` que se llama
asi. Puesta despues, nunca se alcanzaria y la pantalla recibiria «no se encontro
el comprobante» sin que nada apuntara al porque. Hay una prueba que lo comprueba
sobre el TEXTO del archivo, porque no hay ninguna firma que lo exprese.

**Verificado.** 10 pruebas nuevas. Seis sabotajes, seis caidas (uno no compilaba
y se rehizo: ver ERRORES #133). SQL con EXPLAIN contra `gdmnexo_dev`: Index Scan
acotado por `company_id` en las dos tablas. Suite: 81 suites, 1274 pruebas.

Commit `d39519e`.

---

## 2026-12-14 (contabilidad / tesoreria) — El IVA ya se sabe, y el saldo se queda en la factura

**Lo que se pidio.** Cuatro cosas, de cuatro capturas de la conciliacion.

**1. Las cuentas de IVA ya no se preguntan dos veces.** Al conciliar un pago o
un cobro, la pantalla pedia confirmar las cuentas de IVA que YA estan en
Contabilidad → Asignacion de cuentas. Ahora se rellenan solas desde ahi, con una
etiqueta que dice de donde salieron. La regla del frontend (`useCuentasFijas`)
replica la del backend: primero la asignacion manual, luego el agrupador del
SAT. Se pueden cambiar: rellenar no es decidir.

**2. El remanente se queda en la ultima factura, no en una cuenta de saldos.**
Al pagar varias facturas de golpe, la diferencia iba a una cuenta de remanente,
que es un cajon donde el descuadre se esconde en vez de resolverse. Ahora, por
omision, se aplica a la ULTIMA factura elegida: queda pagada parcialmente, con
su IVA en proporcion —LIVA Art. 5-III: el IVA es acreditable cuando
efectivamente se paga—, y la cuenta de remanente solo aparece si se desmarca.
Con una guardia: no se puede si la diferencia se comiera la factura entera.

**3. El orden de la pantalla es el orden que manda.** El backend ya no reordena
las facturas: respeta el orden en que llegaron, porque «la ultima que elegiste»
solo significa algo si las dos partes cuentan igual.

**4. Las leyendas del auxiliar dicen con quien.** Como el auxiliar del banco se
arma del XML, cada renglon ahora lleva `Banco (cobro) · RFC NOMBRE`: el RFC y
los primeros 30 caracteres del nombre. Conciliar contra el estado de cuenta deja
de exigir abrir la poliza para saber de quien era el movimiento. En seis sitios:
ventas, compras, cobro (banco y cliente) y pago (banco y proveedor).

**Verificado.** 13 pruebas nuevas. Dos tandas de sabotaje: concepto 2 reglas / 2
caidas; pago parcial 6 reglas / 6 caidas. Suite: 80 suites, 1264 pruebas.

Commit `1c3c6db`.

---

## 2026-12-14 (contabilidad) — El normalizador ahora corrige, no solo diagnostica

**Lo que se pidio.** «Hace bien la simulacion, ahora corre las correcciones, con
el mismo boton que aparece despues de la simulacion».

**Lo que se hizo.** La etapa 4: dos correcciones, cada una con su simular →
ejecutar, y ninguna se ejecuta sin que antes se haya visto la simulacion.

- **Adoptar la mascara deducida.** El caso de la captura: 179 cuentas que usan
  `#.#.##.##.###` y una configuracion que dice `#.##.##.###`, asi que las
  cuentas nuevas nacen con una numeracion que no es la del catalogo. Se adopta
  la deducida. Cuatro guardias: no sin mascara deducida, no si la certeza es
  baja, no si ya coinciden, y **no si el cambio empeora** —si con la mascara
  nueva dejan de caber mas cuentas de las que ya no caben, no se toca.
- **Normalizar los codigos sueltos.** Solo los hallazgos con certeza ALTA; el
  resto va a una lista de «a mano», que es donde debe estar la cuenta
  `2.10.05.001` de la captura. Detecta tres tipos de choque antes de escribir:
  dos cuentas al mismo destino, destino ocupado por una que no se mueve, y
  cadenas destino=origen.

**Lo que se corrigio de camino.** La captura mostraba `#.##.##.### \u2192 ...`
con la secuencia literal a la vista: los escapes `\uXXXX` no se interpretan en
el texto suelto del JSX. Ver ERRORES #132. La pantalla se reescribio entera con
los caracteres de verdad.

**El hallazgo de la auditoria que estaba incompleto.** El documento decia que
renumerar es «una fila, cero partidas movidas»: cierto para la HISTORIA
—`journal_lines` apunta por UUID— pero **falso para la CONFIGURACION**, que
guarda el codigo como TEXTO en 11 columnas de 10 tablas. Esas se actualizan en
la misma transaccion (la lista `REFERENCIAS`, ahora exportada para que no haya
dos listas desincronizadas).

**Verificado contra la base, no solo con mocks.** Simulacion de las tres
empresas de `gdmnexo_dev` (solo lectura) y una ejecucion real **con su
deshacer**: se adopto `###.##`, se comprobo el rastro, se verifico que repetirlo
se niega, y al revertir la base quedo identica a como estaba. 16 pruebas nuevas;
seis sabotajes, seis caidas —dos de ellas solo despues de descubrir que las
pruebas estaban mal medidas y arreglarlas—. Suite: 79 suites, 1251 pruebas.

Migracion `2026-12-15_normalizador_mascara.sql` (el rastro de una mascara no
tiene `account_id`). **Al desplegar: backend primero.**

Commit `a892fa2`.

---

## 2026-12-14 (contabilidad) — Auditoria del normalizador, y el guion que no era

**Lo que se pidio.** El §17 del documento del normalizador del catalogo dice
auditar la arquitectura y presentar un plan **antes de programar**. Eso es
`docs/NORMALIZADOR_CATALOGO_AUDITORIA.md`. No se toco ningun dato para
escribirla.

**Lo mas util que encontro.** El riesgo que teme el documento es MENOR de lo
que parece: `journal_lines` apunta a la cuenta por **UUID**, no por codigo. Asi
que renumerar `105-40-001` → `105-01-003` es un UPDATE de UNA fila: cero
partidas movidas, cero UUID rotos, cero saldos alterados. La «identidad
permanente» que pide el §10 ya existe, y es la llave primaria.

Media especificacion ya estaba escrita: el §9 (reasignar movimientos) es
`cambio-cuenta.service`, el §11 (reconstruir saldos) es `alimentarDesdePolizas`,
el §8-B (normalizar mascaras sin separador) es `normalizarAMascara`, y el §8-D
(primer hueco libre) ya es la regla de la casa.

**El hueco real es el §4:** NEXO no DEDUCE la mascara del catalogo, la lee de
`companies.mascara_cuenta`, un campo que casi nadie llena. Ahi va el motor.

**Un riesgo concreto (R-1).** Si se reasignan partidas que caen en un mes
CERRADO, las partidas se mueven pero el saldo guardado de ese mes NO se
reconstruye: `alimentarDesdePolizas` lanza error y `cambio-cuenta` lo descarta
con un `catch` vacio. Hoy esta acotado porque se usa poco y a mano; un
normalizador en lote lo multiplicaria.

---

**Y un defecto REAL que salio de mirar los catalogos de verdad.**

Las dos empresas locales tienen 684 y 679 cuentas, **ninguna con guion**: el
catalogo del SAT se escribe con punto (`101`, `105.01`). Ninguna tiene mascara
configurada. Al dar de alta un cliente salia:

    105.01  +  #-##-##-###   ->  105-01-001    <- guion
    105.01  +  ###.##.###    ->  105-01-001    <- guion IGUAL

O sea: el cliente nuevo entraba con guion entre 684 cuentas con punto, **y
configurar la mascara no servia de nada**, porque ese camino nunca la miraba
(`105.01` tiene 5 digitos y la mascara espera 8, asi que caia siempre al atajo
que forzaba el guion). El camino de la mascara tenia el defecto al reves:
devolvia digitos pelados en un catalogo escrito con guiones.

**Arreglado:** el separador sale del CONTROL, no se inventa.

    105.01       ->  105.01.001
    1-10-25-000  ->  1-10-25-001
    11025000     ->  11025001      (sin separador: nunca lo tuvo)

Cada catalogo consistente consigo mismo. Es la REGLA DE ORO del documento
aplicada al detalle mas pequeno. **No renumera nada existente.**

En esas dos empresas todavia no hay ninguna cuenta de tercero, asi que el dano
no se materializo: la primera factura a un cliente lo habria provocado.

7 pruebas contra la funcion REAL (se exporto a proposito: una prueba que copia
la implementacion no prueba nada), falsificadas por separado en los dos caminos
— 3 y 2 fallos. El primer sabotaje fue un no-op y paso inadvertido; de ahi sale
la regla de comprobar el sabotaje en disco (ERRORES #131).

---

## 2026-12-14 (contabilidad) — Motor antiduplicados: una operacion, una poliza

**El principio, que es lo que mas facil se hace mal.** Una factura SI tiene
varios asientos legitimos: la venta, cada cobro, su nota de credito, su
cancelacion. Lo que no se repite es el MISMO EVENTO sobre el mismo documento.
Por eso la llave del motor no es el UUID: es **EVENTO + UUID**. Un
antiduplicados que compare solo el folio fiscal impediria contabilizar el pago
de una PPD —porque su factura «ya esta»— y eso rompe la contabilidad de quien
tiene razon, que es peor que el duplicado que pretendia evitar.

**Tres niveles, y solo uno bloquea.**

| Nivel | Que empata | Que hace |
|---|---|---|
| 1 · Exacto | Mismo evento y mismo UUID, o el comprobante ya esta contabilizado por cualquiera de las tres vias | **Bloquea** |
| 2 · Datos fiscales | Sin UUID: tercero, folio y fecha | Avisa |
| 3 · Economico | Misma fecha, importe y tercero | Avisa |

La regla: **se bloquea solo lo seguro**. Un falso bloqueo detiene a alguien que
tiene razon; un falso aviso solo pide una mirada. Dos pagos iguales al mismo
proveedor el mismo dia son normales, asi que el nivel 3 nunca bloquea.

**Donde vive.** En `crearPoliza`, que es el EMBUDO por el que pasan el motor
del XML, la captura manual y los importadores. Un camino que se olvide de
revisar no puede existir si la revision esta en el unico lugar por el que todos
pasan. Corre DENTRO de la transaccion, asi que ve lo que esa misma transaccion
ya escribio.

**La garantia dura no cambia.** Sigue siendo el indice unico
`ux_journal_origen_uuid`. Si dos usuarios se cruzan por milisegundos, lo impide
la base; lo que se gano es que su error («duplicate key value violates unique
constraint») ahora se traduce a algo que se entiende.

**Lo que NO se llavea por UUID.** La depreciacion (`DEPRE-AAAA-MM`) y la nomina
del periodo (`NOMINA-PERIODO:<id>`) se identifican por PERIODO y cada una trae
su propia guardia. Inventarles un prefijo en el motor habria hecho que la llave
nunca empatara con la real: la revision pareceria mirar y estaria ciega. Se
reconocen al LEER, para explicar una poliza que ya existe.

**La bitacora.** Tabla `poliza_duplicados_log`: que se intento, cuando, desde
donde y quien. Nunca revienta hacia afuera —un log que tumba la operacion que
vigila es peor que no tener log—.

**La pantalla.** Contabilidad → Antiduplicados, tres pestanas: los intentos,
los duplicados YA asentados y «donde quedo esta factura». **Ninguna modifica la
contabilidad**: un duplicado asentado se corrige con su poliza de reversa, y eso
lo decide el contador. Un barrido automatico que borre o fusione asientos haria
mas dano que el duplicado.

**Lo tecnico.**

    POST /accounting/antiduplicados/revisar      antes de guardar
    GET  /accounting/antiduplicados/registro     que quedo en que poliza
    GET  /accounting/antiduplicados/bitacora     los intentos
    GET  /accounting/antiduplicados/historicos   duplicados ya asentados

**Pruebas.** 29 del motor. Se falsifico DOS veces: quitando la separacion por
evento (3 fallos) y aplicando el nivel 1b a todos los eventos (2 fallos). El
segundo sabotaje destapo una prueba que no probaba nada —los mocks devolvian
vacio, asi que el caso nunca se daba— y quedo reforzada. El SQL se ejercito
contra la base local dentro de un ROLLBACK: los tres niveles encuentran lo que
deben, la llave de COBRO NO encuentra la poliza de la venta, y el indice unico
rechaza el repetido.

---

## 2026-12-14 (cumplimiento) — El buzon del SAT, separado por lo que OBLIGA

Antes eran dos columnas, «Comunicados» y «Avisos», y en la segunda caia todo
lo notificado junto. Un **requerimiento** —que corre plazo y acaba en multa si
se deja pasar— se veia igual que un aviso informativo, perdido entre veinte
renglones.

Ahora son tres: **Requerimientos**, **Notificaciones** y **Comunicados**. El
proveedor no marca cual es cual, asi que el clasificador mira el ACTO, que es
texto del propio SAT. **Ante la duda se queda en Notificaciones**, nunca al
reves: meter de mas en requerimientos convierte la pestana en ruido y deja de
mirarse, que es justo lo que se queria evitar.

El comunicado que avisa de una omision se **marca** sin ascenderlo a
requerimiento: no obliga —lo dice el mismo— pero es el que llega ANTES del
requerimiento.

**El modal paso de 512 px a 56rem.** Un comunicado del SAT es una carta entera
—pasos para aclarar, fundamento legal, telefonos— y en esa anchura salia en una
columna intransitable. Y el buzon acepta `?meses=` para mirar mas atras (6 por
omision, tope 24, porque el portal se vuelve lento con periodos largos).

18 pruebas con los textos que usa el SAT de verdad, no inventados para que
pasen.

---

## 2026-12-14 (tesoreria / comercial) — HSBC sin fecha, y el inventario de timbres

**El estado de HSBC que no se dejaba subir.** Moria con «invalid input syntax
for type date: ""». El renglon de continuacion —el que no repite el dia porque
la descripcion ocupa varias lineas— salia con la fecha vacia, y la columna es
`date NOT NULL`: se caia la carga ENTERA sin decir cual renglon.

El dia ahora se **arrastra**, que es como se lee un estado de cuenta en papel:
el banco lo imprime una vez y los renglones que siguen lo heredan. Si el primero
tampoco lo trae, se usa el inicio del periodo y se AVISA en el movimiento, para
que quien revise sepa que esa fecha la puso el sistema.

De paso, el periodo se reconoce aunque diga «DEL 01/11/2026 AL 30/11/2026»:
antes se exigia que las dos fechas fueran seguidas, asi que la palabra «AL» en
medio bastaba para no verlo.

Y una red en el guardado: **ningun movimiento sin fecha llega a la base**. Si un
extractor falla, se dice que renglon y que hacer, en vez de soltar el error
crudo de Postgres. No se guarda a medias.

**Timbres (super admin).** Pantalla nueva: cuanto queda, cuanto se consume y
cuando hay que comprarle mas al PAC. Si se acaban, NINGUNA empresa puede
timbrar. La cifra que manda es **LIBRES = lo que queda en el PAC menos lo
comprometido** (prepago que los clientes ya pagaron y no han usado: es deuda,
no stock).

Tres decisiones que importan:
- Lo consumido se cuenta de **dos** lados: `pac_stamps` (facturas y notas) y
  `nomina_recibos` timbrados, que van por el camino del XML y no dejan renglon
  en `pac_stamps`. Contar solo el primero subestima el gasto de cualquier
  empresa con nomina, y subestimar aqui es quedarse sin timbres antes de lo
  previsto.
- El ritmo promedia los meses **completos**: el mes en curso va a medias y
  bajaria el promedio justo cuando mas importa acertar.
- Si el PAC no contesta **no se inventa** un saldo ni una fecha de compra. Un
  cero falso dispararia una compra que no hace falta; un numero viejo
  tranquilizaria sin razon.

Pruebas: 8 de HSBC (fixture inventada que reproduce el cifrado de la fuente y el
renglon sin dia; falsificada: 5 fallos) y 15 del inventario.

---

## 2026-12-10 (nomina / tesoreria) — Envio en bloque de recibos recuperados, y los filtros de factura por MES

**Marcar y mandar, como en la nomina del periodo.** La pestana Recuperados
gana una columna de casillas, una marca-todos en el encabezado y un boton de
envio en bloque. Manda el PDF y el XML al correo del expediente de cada quien,
con los parametros de correo que ya tiene configurados la empresa —no hay
ajuste nuevo que tocar— y ensena el MISMO resultado detallado que el envio de
la nomina del periodo.

Tres decisiones:

- **El envio lo hace el SERVIDOR, no un bucle del navegador.** Treinta
  peticiones sueltas desde la pantalla se quedan a medias si el usuario cambia
  de pestana, y no hay forma de decirle que si salio. En serie, ademas: un
  servidor de correo que recibe treinta conexiones de golpe suele cortar.
- **Uno que falla no detiene a los demas**, y quien se queda fuera sale
  NOMBRADO con el motivo. Se distingue OMITIDO (le falta el correo en el
  expediente —dato que el usuario arregla—) de FALLO (algo se rompio).
- **Lo marcado sobrevive al filtro**, y despues del envio solo se desmarca lo
  que SI salio. Quien arma un envio de medio ano va mes por mes marcando, y
  perder la seleccion al mover una fecha seria empezar de cero; los que fallan
  se quedan marcados para reintentar sin volver a buscarlos.

Tope de 200 por tanda, con aviso que dice que filtre por periodo.

La ruta es `POST /nomina/cfdi-recuperados/enviar-varios` con `{ uuids: [] }`;
devuelve `{ enviados, fallidos, omitidos, detalle[] }`, la misma forma que ya
consume el modal `ResultadoEnvio` de la nomina del periodo, que se reusa tal
cual.

**Los filtros de factura de la conciliacion, por MES.** En los paneles de
«Proveedor (cancelar pasivo)» y «Cliente (cobrar)», las dos fechas sueltas se
volvieron combos de mes cerrado —«Noviembre/26», «Octubre/26»—. Lo pidio el
usuario: hay empresas que pagan facturas de hasta un ano atras, y con dos
campos de fecha dar con el periodo es teclear cuatro veces y equivocarse una.

La lista de meses sale de las PROPIAS facturas pendientes, no de un calendario
fijo: llega tan atras como haga falta y no ofrece meses vacios. El «hasta»
incluye el mes completo —elegir Noviembre y perder las facturas del 30 seria
una trampa—.

De paso, el fin de mes se arma a mano en vez de con `toISOString()`: ese metodo
pasa por UTC y en un navegador con huso positivo la medianoche local del 30 es
el 29 en UTC. Las fechas fiscales no se convierten de zona.

**Pruebas.** 70 suites, 1,116 en verde (+6 del envio en bloque). El envio se
probo en pantalla con 24 recibos: todos salieron OMITIDO con el nombre del
trabajador y el motivo, que es lo correcto —son trabajadores inventados y sin
correo en el expediente—, y la seleccion se conservo para reintentar.

---

## 2026-12-10 (contabilidad) — El producto que no se dejaba asignar, y la impresora que no era activo fijo

Dos cosas que reporto el usuario sobre **Asignacion de cuentas**, y que resultaron
ser una falla y un error de criterio.

**1. Un producto que ningun boton asignaba.** La ClaveProdServ 43211503
(«IMPRESORA MULTIFUNCIONAL A COLOR MARCA EPSON, ...») no se dejaba asignar ni con
el combo, ni con el enlace «sugerido · usar», ni con el boton masivo. Ninguno
hacia nada, sin mensaje.

Eran dos defectos encadenados (ERRORES #125). La columna `descripcion` es
VARCHAR(300) y el `Descripcion` de un concepto del CFDI admite 1,000: esa factura
traia 358 y Postgres rechazaba el renglon entero. Y el frontend se tragaba el
error —las llamadas no tenian `try` y nadie esperaba la promesa—, asi que el
fallo se veia como un boton muerto.

Lo grave es lo segundo: CUALQUIER fallo de esa pantalla (403 por falta de la
capacidad del catalogo, 500, la red caida) se veia exactamente igual. Ahora la
descripcion se recorta al guardar —en ventas y en compras, que comparten el
tope— y las dos pantallas ENSENAN el error; el boton masivo guarda los que puede
y despues nombra los que no.

**2. Una comercializadora no compra activos fijos: compra inventario.** El
detector de activos proponia como activo fijo las impresoras que la empresa
compra para REVENDER. El clasificador acierta —«impresora» es equipo de computo,
agrupador 156, y su clave del SAT tambien—, pero se aplicaba **aunque la empresa
ya hubiera mapeado esa clave a 115 inventario o a 601 gasto**: la asignacion del
usuario no servia de nada.

Lo que una impresora ES depende de a que se dedica quien la compra. El texto no
lo sabe; la asignacion de cuentas si. Ahora, si hay mapeo y no es cuenta de
activo, el concepto se salta. La red por MONTO (> $300,000) no se toco: es una
regla que pidio el usuario y no era lo que fallaba. (ERRORES #126.)

**Como se encontro el primero.** Reproduciendolo: un CFDI inventado con una
descripcion de 358 caracteres, y asignar la cuenta desde la pantalla. Salio el
mensaje de Postgres —justo el que el usuario nunca llego a ver— y despues del
arreglo el renglon quedo asignado y el contador bajo de «Faltan 2» a «Falta 1».

**Pruebas.** 70 suites, 1,110 en verde. Nuevas: `asignar-cuenta-descripcion.test.ts`
(7) y `activos-mapeo-manda.test.ts` (4), las dos falsificadas con sabotaje.

---

## 2026-12-10 (nomina / comercial) — Recibos recuperados con visor, filtros y envio; y el contador de timbres que ve la empresa

Cuatro cosas, todas en la misma pantalla o alrededor de ella.

**Los recuperados dejaron de ser una lista muerta.** La pestana Recuperados de
Nomina → CFDI junta los recibos que se timbraron ANTES de usar NEXO y entraron
por el respaldo o por la descarga del SAT. Hasta ahora solo se podia bajar el
XML. Ahora:

- **Visor en pantalla.** El PDF se arma con el formato DETALLADO y se abre dentro
  de la pantalla. Quien revisa un historico abre veinte recibos y no quiere
  veinte archivos en Descargas.
- **PDF y XML con el MISMO nombre: el UUID.** El par no se separa en el
  escritorio de nadie. Antes el XML salia como `nomina_RFC_8chars.xml`.
- **Envio por correo** de los dos archivos juntos. Si el expediente no trae
  correo, se pide en el momento y se usa solo para ese envio; si no hay
  trabajador, el error lo NOMBRA en vez de soltar un id.
- **Cuatro filtros que se combinan**, resueltos EN EL SERVIDOR: trabajador o RFC,
  rango de fechas (ambas incluidas), folio fiscal por prefijo y ejercicio. Antes
  el nombre se filtraba en el navegador sobre lo ya traido: con anos de historico
  eso es bajar miles de renglones para ensenar tres.

El PDF de un recuperado no tiene renglon en `nomina_recibos`, asi que el periodo
salia vacio ("Periodo: — - —"). Se toma del complemento del propio XML
(`FechaInicialPago` / `FechaFinalPago`), que es donde siempre estuvo.

**El contador de timbres, al pie de donde se gasta.** El consumo solo lo veia el
super admin: la empresa timbraba a ciegas y se enteraba del excedente cuando le
llegaba el cobro del dia 30. Ahora, al pie de Nomina → CFDI: incluidos al mes,
usados, los que quedan, el excedente con su precio y el cargo extra, y la cuenta
completa del mes (renta + extra = total). La barra pasa a ambar al 80 % y a rojo
al rebasar.

Lo importante no es la tarjeta: es que **la cuenta no se reimplemento**. El
endpoint reusa `getConfig`, `mapaPreciosDespacho`, `configDeEmpresa` y
`usuariosFacturables` —las mismas funciones del corte del dia 30—, de modo que lo
que ve el cliente es, por construccion, lo que se le va a cobrar. A quien no se le
cobra (exenta, PKG_TRIAL, ambiente de prueba) no se le ensenan pesos: se le dice
que esta en ambiente de prueba.

**Cuenta de demostracion.** `backend/scripts/crear-usuario-demo.js` clona los
permisos de una cuenta modelo sobre `demofac@demo.com`, crea la empresa con RFC
generico XAXX010101000 en ambiente PRUEBAS y imprime una clave provisional UNA
vez, en la consola de quien lo corre. Es idempotente. La guia completa quedo en
`docs/CUENTA_DEMOSTRACION.md`. Dos cosas que costaron
(errores #122 y #123): la exencion de cobro NO se hace con `billing_exempt`
—esa bandera esta reservada a dos RFC por un CHECK de la base— sino agregando el
RFC a `RFCS_SIN_COBRO`; y la cuenta no veia NINGUN modulo hasta sembrarle el
catalogo de cuentas, porque el gateo de alta bloquea a las empresas nuevas y la
demo no puede firmar el contrato (firmar exige la e.firma del propio RFC).

Con XAXX010101000 **no se puede timbrar**: no hay CSD para ese RFC y el PAC lo
rechaza aun en pruebas. Sirve para ensenar el sistema, no para emitir.

**Manual y mapa al dia.** El manual de usuario gana la seccion de recuperados,
la tabla del contador de timbres y la descarga automatica de la constancia del
INFONAVIT (21 paginas). El mapa del sistema gana el descuento por renglon en el
bloque Emitir (48 paginas).

**Lo tecnico.** Rutas nuevas, todas bajo `/nomina`:

    GET  /cfdi-recuperados            + filtros anio, desde, hasta, nombre, uuid
    GET  /cfdi-recuperados/:uuid/pdf  ?inline para el visor
    POST /cfdi-recuperados/:uuid/enviar
    GET  /mis-timbres

`generarReciboPDF` se partio: la parte que arma el papel es ahora
`construirReciboPDF`, que acepta el formato y el nombre del archivo, y la vieja
quedo como envoltorio. El mailer gana dos clases de adjunto,
`nomina_recuperado_pdf` y `nomina_recuperado_xml`, donde el `id` es el UUID
fiscal. El contador vive en `miConsumoDeTimbres` (modulo billing).

**Pruebas.** 68 suites, 1 099 pruebas en verde. Nuevas: `nomina-recuperados.test.ts`
(12, incluye los cinco casos de filtro y el par de adjuntos nombrado por UUID) y
`mis-timbres.test.ts` (8, la aritmetica del cobro y a quien no se le cobra).

---

## 2026-08-25 (contabilidad) — Arranca el motor de pólizas: journal, ventas, compras, nómina y subcuentas por tercero

Con los XML ya bajando, empezó la contabilización. Todo se apoya en el `journal`
(pólizas), del que se derivará la balanza; no se guardan saldos.

**Journal (el ledger).** `journal_entries` + `journal_lines`, con dos defensas en
la BASE, no en TypeScript: un **trigger `CONSTRAINT … DEFERRABLE`** que exige
`Σ cargo = Σ abono` al cierre de cada transacción, y un **UNIQUE por `origen_uuid`**
(un CFDI = una póliza; volver a generar no duplica). Una póliza asentada se
reversa, no se edita.

**Subcuentas por tercero (máscara `000-00-000`).** Bajo la cuenta de control
(105.01/105.02 clientes, 201.01/201.02 proveedores) nace una subcuenta por cada
tercero: `105-01-001`, `105-01-002`… El `tercero_rfc` la amarra (no se duplica) y
al nacer la primera, el control deja de recibir movimientos. Nacional/extranjero
por el RFC. Automático y consecutivo, con opción a **capturar/override** el código
(para respaldos que ya traen su numeración).

**Regla de VENTAS (v2, por producto).** De cada factura emitida, la póliza:
`cargo` a la subcuenta del cliente por el total; `abono` a **ventas 401** partido
**por producto** (cada ClaveProdServ del XML a su 401, mapeado en la pantalla); y
`abono` al **IVA trasladado 208** (PUE) o **209** (PPD). Una póliza por factura.

**Regla de COMPRAS.** De cada factura recibida: `cargo` a **115 inventario / 601
gasto** partido por producto, más `cargo` al **IVA acreditable 119.01** (siempre
esa, una sola cuenta); `abono` a la subcuenta del proveedor por el total.

**COBROS y PAGOS (traslado del IVA).** En **Tesorería → Cobros y pagos**, de cada
complemento de pago (tipo P) con XML: en cobros, `102 banco` + `209 no cobrado`
(cargo) → `105 cliente` + `208 cobrado` (abono); en pagos, `201 proveedor` +
`118 pagado` (cargo) → `102 banco` + `119 por pagar` (abono). El monto y el IVA
salen del propio complemento (respetan el de la factura original). Una póliza por
complemento.

**Pantallas.** Menú **XML del SAT → Asignación de cuenta** (puente CFDI→balanza) y
**Auditoría** pasó a colgar de Contabilidad, después de Reportes. En **Facturas →
Pólizas de venta** (3 pestañas: ingresos por producto / clientes / pólizas) y en
**Proveedores → Pólizas de compra** (cargos por producto / proveedores / pólizas).
En **Nómina → Reportes → Conceptos y cuentas**, las dos pestañas (percepciones a
601 / deducciones y provisiones IMSS-INFONAVIT-RCV-FONACOT a 210-211-216) que
serán la póliza de pasivo de nómina.

**Lados (para que cuadre):** clientes/compras al **cargo**; ventas, IVA y
proveedores al **abono** según el caso. Lo que no cuadra —producto sin cuenta,
descuento, retenciones— se **OMITE con su motivo**, nunca se inventa.

**Pendientes (documentados):**
- **Recibidos sin XML.** El SAT los da como metadato; la póliza de compra sólo
  alcanza a los que tengan XML. Por eso el cron diario ahora pide recibidos
  también como CFDI (un día casi nunca trae cancelados).
- **Balanza derivada** de `journal_lines`, **póliza de apertura** con la balanza
  del sistema anterior (falta el archivo) y **generación de la póliza de nómina**.

Migraciones `2026-08-25b…f` (journal, tercero_rfc, nomina_concepto_cuenta,
venta/compra_producto_cuenta). Commits `28f4cc1`, `791418b`, `568c7fe`,
`91d17b9`, `870d402`, `9350584`, `3f1693b`.

---

## 2026-08-25 (xml-sat) — Previsualización de los 3 formatos, cancelaciones y tabs por tipo

Agregados a la vista de XML del SAT:

- **Previsualización en pantalla** (se ve, se revisa, se cierra; datos del XML):
  el folio abre la **factura** (formato azul, tipo I), la **nota de crédito**
  (rojo, tipo E) o —al clic de la cartera— el **complemento de pago** (verde) con
  sus documentos relacionados. Parser de CFDI sin depender del prefijo de
  namespace e importe con letra propios. Reproduce los formatos del sistema, no es
  el PDF descargable.
- **Cancelaciones de emitidos.** Como bajan por CFDI (sin estatus en el XML), al
  pedir emitidos se lanza CFDI **+ Metadata**; con el metadato, un emitido
  cancelado se marca con `Ban`. La cartera de "pagado" quedó restringida a
  facturas (tipo I).
- **Tabs por tipo** en Emitidos y Recibidos —Facturas / Notas de crédito / Nómina
  / Otros—, con el tipo de un recibido tomado del `EfectoComprobante` del
  metadato. **Filtro por mes y año.** Iconos del sidebar y consola de descarga
  separada de las tablas.

Commits `4c44165`, `100b95e`, `49b21a1`.

---

## 2026-08-25 (xml-sat) — Menú XML en tres pantallas y la vista del Anexo 20 (Emitidos / Recibidos)

Ya que la descarga baja los XML, faltaba mirarlos como contabilidad los pide. El
menú **XML** queda con tres hijos:

- **XML del SAT** — la pantalla principal de descarga (estado, cupo, pedir al SAT,
  trabajos). Es la que alimenta a las otras dos.
- **Emitidos** — sólo la tabla, con la representación del comprobante.
- **Recibidos** — sólo la tabla (aparece con sus títulos aunque esté vacía).

**La tabla (columnas del Anexo 20).** Fecha (de menor a mayor), folio, la
CONTRAPARTE ya resuelta (cliente en emitidos = receptor; proveedor en recibidos =
emisor), RFC, total, ESTATUS y **CC** (cuenta contable). La contraparte y el flag
de pagado se calculan en el backend (`listarComprobantesVista`) para que el
frontend no dependa de la dirección.

**Folio, según haya XML o no.** De EMITIDOS tenemos el XML: el folio va en verde y
al hacer clic se abre la **representación** del CFDI —emisor, receptor, conceptos,
impuestos, totales y timbre— parseada del propio XML sin depender del prefijo de
namespace. De RECIBIDOS el SAT sólo entrega metadatos: su folio lleva un **punto
rojo** y el clic abre la **ficha** con lo que sí hay.

**Estatus con los iconos estándar (lucide).** `Wallet` verde = **pagado** → clic:
el timbre de pago que la liquida; `Ban` rojo = **cancelado** → clic: la
cancelación (fecha y datos); y un círculo hueco para lo vigente-no-pagado. La
columna deja aire a propósito: van a entrar más estatus.

**"Pagado" = PUE, o PPD con su complemento.** Se agregó `cfdi_pago_relacion`, que
mapea el `DoctoRelacionado` de los complementos de pago (tipo P) a las facturas
que liquidan. Se llena al indexar un P, y `reconstruirRelacionPagos` rellena los
que ya estaban bajados —así las facturas traídas antes de esta versión muestran su
cartera sin volver a descargar—. Los complementos P no salen como renglón: se ven
al clic de la cartera de su factura.

**CC** es la columna nueva `cuenta_contable`, editable en su celda. Por ahora es
captura manual; enlazarla a un catálogo de cuentas (o regla) va con la
contabilidad.

**Límites que se documentan (no son bug, es el dato):**
- Recibidos nunca muestran "pagado": sin XML no hay complemento que cruzar. Sólo
  punto rojo → ficha, y `Ban` si el metadato dice cancelado.
- **Emitidos cancelados — PENDIENTE.** Como los emitidos bajan por CFDI (no por
  metadato), el `estado_sat` no viene en el XML, así que un emitido cancelado no
  se marca con `Ban` todavía. Queda por revisar: la vía es traer también el
  metadato de emitidos (que sí trae el estatus) para saber sus cancelaciones.

Migración `2026-08-25a_xml_sat_vista.sql` (columnas `cuenta_contable` y
`fecha_cancelacion`, tabla `cfdi_pago_relacion`). Commits `c6cfa40`, `49b21a1`.

---

## 2026-08-25 (sat-descarga) — La descarga de XML por fin baja: dos bugs del sello/estados y la restricción de recibidos

Quedó **funcionando de punta a punta** el motor de descarga masiva del SAT
(e.firma → autenticar → solicitar → verificar → **descargar** → indexar). La
prueba: se pidió agosto 2026 y bajaron **6 CFDI emitidos**, ya indexados y
visibles en "Comprobantes del periodo" (facturas de $9,916, $1,624 y $928 más
sus complementos de pago). Llevaba varias sesiones sin bajar un solo XML; ahora
sí. Se llegó ahí cerrando **dos bugs** y entendiendo **una restricción del SAT**.

**Bug 1 — el sello de la verificación (y la descarga) estaba mal armado.** El
XML-DSig de `solicitar` firma el elemento **interno** (`<des:solicitud>`), pero
`verificar` y `descargar` firmaban el **wrapper** de la operación. El SAT
contestaba "Sello Mal Formado" al verificar, así que **ninguna** solicitud
pasaba de "en proceso" y nada se descargaba. Se corrigió para firmar el elemento
interno (`<des:solicitud>` / `<des:peticionDescarga>`) con los atributos
ordenados alfabéticamente, igual que la solicitud que sí servía.

**Bug 2 — el mapa de EstadoSolicitud estaba corrido.** Los códigos oficiales son
`1 Aceptada · 2 EnProceso · 3 Terminada · 4 Error · 5 Rechazada · 6 Vencida`,
pero el `ESTADO_SOLICITUD` tenía el `3` como "EN_PROCESO". Resultado: una
solicitud **Terminada** (con su paquete y sus CFDI listos en el SAT) se leía como
"en proceso", así que el motor **nunca creaba el paquete** ni lo bajaba. Éste era
el motivo de fondo de que —incluso con el sello ya bueno— no bajara nada. Se puso
el mapa en los valores oficiales.

**La restricción de recibidos (no es un bug, es del SAT).** El SAT contesta
**301 "no se permite la descarga de xml cancelados"** al pedir el **XML de
recibidos** cuando hay cancelados en el rango, y lo hace **con cualquier filtro**:
se probaron `EstadoComprobante="1"` y `"0"`, ambos 301. Los **metadatos** de
recibidos sí los entrega. Decisión: si el usuario no fuerza el tipo, **recibidos
se pide como Metadata** (UUID, emisor, fecha, monto y estatus vigente/cancelado —
la base de cuentas por pagar) y **emitidos como CFDI** (el XML propio, que sí
baja). En la pantalla las opciones dicen "Recibidos (datos)" / "Emitidos (XML)" y
una nota ámbar explica el 301. Los metadatos entran a `cfdi_recibidos` por
`indexarMetadata` y salen en la misma lista de comprobantes. Si algún día se
necesita el XML de un recibido concreto, la vía es pedirlo **por UUID**.

Herramienta que destrabó todo: el botón **"Diagnóstico"** (read-only) —autentica,
reverifica las solicitudes en vuelo y manda pruebas de recibidos con distinto
EstadoComprobante—, que fue lo que dejó ver el "Sello Mal Formado" y confirmó los
dos 301. Commits: sello `4794e13`, mapa de estados `62efb1a`, recibidos→metadata
`9d39690`.

---

## 2026-08-24 (tesorería) — Conciliación bancaria: todas las cuentas en una vista, con Excel

Pestaña nueva después de Bancos. No duplica el parseo —ese ya vive en "Bancos",
que convierte el PDF/CSV del estado de cuenta en movimientos—: aquí se **consulta**
consolidado. Se elige la cuenta y el año, se ve la rejilla de doce meses (los
cargados se abren), y del mes elegido sale la rejilla con **saldo inicial, fecha,
depósitos, retiros y saldo final**. Habrá tantos estados como cuentas de banco.

Lo nuevo de verdad es el **Excel**: `excelDeEstado` (ExcelJS) baja el estado de
cuenta como .xlsx —lo que antes sólo estaba en CSV—. Ruta
`GET /bancos/estados/:id/excel`.

---

## 2026-08-24 (nómina) — Expediente: pestañas de Vacaciones y ModifSal

Dos pestañas nuevas en el expediente del trabajador.

**Vacaciones.** El control de días: GANADAS por antigüedad (Art. 76, cuota
completa por año cumplido más proporcional del año en curso —igual que el
finiquito—) menos DISFRUTADAS menos PAGADAS = REMANENTE. Se capturan los tramos
que tomó o que se le pagaron. La **prima vacacional** de los días que caen en un
periodo de nómina pasa sola a esa nómina; las pagadas además cobran el importe de
los días. Verificado el cálculo de ganadas: 12 a un año, 26 a dos, proporcional
en medio.

**ModifSal.** El calendario de cambios de salario: fecha efectiva, salario nuevo
(el SDI se calcula solo) y motivo. Al guardar, el expediente toma el salario
nuevo —de ahí lo lee la siguiente nómina— y se encola el movimiento 07 en
IMSS · IDSE para avisar al instituto.

Tablas `nomina_vacaciones` y `nomina_modificaciones_salario`. La prima de
vacaciones se inyecta en `prenomina.calcular` sólo para nómina ordinaria (ni
especiales ni asimilados), y un fallo ahí no tumba el cálculo.

---

## 2026-08-24 (nómina) — IDSE: un solo archivo con movimientos mezclados, y la lista de enviados

La cola de movimientos afiliatorios se vuelve el centro del módulo. Pestaña nueva
**Movimientos del IDSE**: las altas, bajas y modificaciones —vengan de una baja,
un reingreso o un cambio de salario— caen en una lista con su tipo en rojo y el
nombre. Se marcan los que van y se genera **UN solo archivo** con todos, aunque
sean de tipos distintos (`generarArchivoMixto`: cada renglón lleva su código
132-133 y al final una sola cifra de control). Antes había que hacer un archivo
por tipo.

Al confirmar que un movimiento **ya pasó en el IDSE**, se mueve a una segunda
lista —nombre, tipo y fecha—; de ahí se puede **regresar** a pendientes si se
subió por error. Estados de la cola: PENDIENTE → ENVIADO, reversible.

En Tesorería, de paso: "Remesas de pago" ahora se llama **Pagos programados**.

**Actualización — un solo constructor.** Se fundieron las dos pestañas ("Generar
movimientos" y "Movimientos del IDSE") en una sola. Ahora hay UNA lista con el
tipo por renglón (dropdown ALTA 08 / BAJA 02 / MODIF 07), una **casilla por
movimiento** que dice si entra al archivo, y **un solo botón** "Generar archivo
IDSE (N)". La lista se llena sola con lo de la cola (bajas, reingresos, cambios
de salario, altas) y se puede agregar a alguien del padrón eligiendo con qué tipo
entra. `generarMixto` (nuevo, `POST /imss/idse/mixto`) arma el archivo con lo
marcado, cada renglón con su tipo. "Ya pasó" manda cada uno a enviados;
"regresar" lo devuelve.

---

## 2026-08-24 (nómina) — Periodo especial de Asimilados a salarios

Cuarta plantilla del periodo especial, junto a Aguinaldo, PTU y Finiquito. Los
asimilados a salarios (consejeros, honorarios asimilados, etc.) retienen ISR como
un trabajador, pero **sin la relación laboral**: al ingreso total se le aplica la
tarifa **mensual** del Art. 96 y se retiene, **sin subsidio al empleo bajo ninguna
circunstancia** y **sin cuotas del IMSS**.

**Cómo se logra sin duplicar el motor.** Un periodo asimilado lleva su bandera
(`es_asimilados`). En la prenómina, a esas personas se les pone salario diario y
SDI en cero: así el sueldo por días, el IMSS y el INFONAVIT se hacen cero solos.
El ingreso se captura como percepción y —en modo asimilado— es **totalmente
gravable** (sin la exención del Art. 93, que es de la relación laboral). El ISR se
calcula con la periodicidad del especial, que ya es MENSUAL, y con la opción
`sinSubsidio` que apaga el subsidio. Nada de esto toca el cálculo de la nómina
ordinaria: el camino no-asimilado quedó igual.

Queda para después el **timbrado**: el CFDI de un asimilado usa TipoRégimen 09-12
y la percepción 046, distinto del régimen 02 de sueldos. El cálculo ya es correcto;
la categoría fiscal del CFDI es la siguiente capa.

---

## 2026-08-24 (nómina) — Finiquito: vacaciones bien, indemnización negociable, y la baja va al IDSE

Tres correcciones sobre la baja del trabajador.

**Vacaciones que sí se pagan.** El cálculo pagaba sólo lo proporcional del periodo
en curso desde el último aniversario, así que quien se iba justo al cumplir un año
recibía **$0.00** (12 días × 0 días corridos ÷ 365) —el error que se veía—. Ahora
se pagan las vacaciones **ganadas** de ingreso a baja: cada año cumplido aporta su
cuota completa (al cerrar el año se gana entero, Art. 76) más lo proporcional del
año en curso, menos las disfrutadas. A un año exacto, sin disfrutar: 12 días.

**Indemnización negociable.** La constitucional del Art. 48 son 90 días, pero un
arreglo para no litigar se cierra en menos. El número de días es ahora un
parámetro (30/60/90 o un punto entre 30 y 90, topado a 90) con presets y
deslizador en el modal; recalcula la columna de liquidación y se guarda en el
periodo especial.

**La baja se manda al menú IDSE.** Antes había que volver a capturar a la persona
en Nómina → IMSS · IDSE para generar su baja. Ahora, al dar de baja (cualquiera de
los tres botones), el movimiento se **encola** (`nomina_idse_pendientes`) y aparece
solo en esa pantalla, con su fecha ya puesta, listo para elegir la causa y generar
el TXT. El reingreso encola un alta (mov. 08) igual. Al generar el archivo, el
pendiente se marca como enviado; mientras, se puede descartar a mano. La cola no
sustituye al generador ni guarda el archivo: es sólo el pendiente.

---

## 2026-08-24 (identidad) — Motor RFC de personas físicas: control de consistencia

Un RFC mal capturado no se ve hasta que el PAC rechaza el timbrado. El motor del
documento (`GDM_NEXO_MOTOR_RFC_PERSONA_FISICA.md`) calcula el RFC ESPERADO desde
el nombre y la fecha y lo compara con el capturado, para avisar antes.

**La idea es avisar, no sustituir.** El RFC oficial lo asigna el SAT y su
homoclave no se puede reproducir con certeza, así que la homoclave NO se compara.
Se revisan las cuatro cosas que sí son deterministas: la estructura (patrón del
SAT), las 4 letras del nombre, la fecha (posiciones 5-10 contra la de nacimiento)
y el dígito verificador. Ante una diferencia se avisa; nunca se corrige ni se
impide guardar.

**Sólo en captura manual.** Un RFC que viene de un XML timbrado o de la CSF ya es
oficial —si no estuviera registrado no se habría timbrado—, así que ahí no se
cuestiona: en empleados se salta si el RFC vino de la CIF, en clientes si vino de
la CSF (y se revalida en cuanto se edita a mano).

`utils/rfc.ts` es el motor central —reutilizable para proveedores, socios y CFDI
en su momento—. El cálculo de las 4 letras cubre los casos de la guía (sin
materno, sin paterno, apellido corto, partículas "DE LA", nombres "JOSÉ/MARÍA",
palabras altisonantes). Verificado contra un ejemplo real del SAT: **GODE561231GR8**
(las 4 letras y el dígito verificador cuadran). De paso se detectó que el ejemplo
"CRLE" del documento estaba mal: lo correcto es "CULE" —la segunda letra es la
primera vocal interna del paterno (U de CRUCES), no la consonante—.

---

## 2026-08-24 (sat-descarga) — El "301" no era el sello: era el filtro de cancelados

Semanas persiguiendo un "Sello Mal Formado" que nunca fue el sello. La pantalla
de detalle por solicitud —que se agregó justo para dejar de adivinar— sacó el
mensaje TEXTUAL del SAT:

> **[301] XML Mal Formado. No se permite la descarga de xml que se encuentren cancelados.**

No es la firma: es una **regla del servicio**. El XML de un comprobante
**cancelado no se puede descargar** —sólo su metadato—, y si se pide el CFDI de
un rango que incluye aunque sea uno cancelado, el SAT rechaza el lote completo
con 301. Por eso fallaban los **recibidos** (un proveedor cancela y reexpide, es
lo normal) y no los **emitidos** (en esos rangos no había cancelados). El sello
llevaba bien todo el tiempo: la autenticación, la solicitud y la verificación se
firman igual, y ésas pasaban.

**El arreglo.** Al pedir `TipoSolicitud=CFDI` se acota a `EstadoComprobante="1"`
(vigentes) salvo que se pida otro estado. En metadatos no se fuerza. Va en
`soap.ts`, donde vive el conocimiento del SAT, y por ser un atributo más entra
tanto en el digest como en el sobre: no toca la firma.

**Y una recuperación sin borrar todo.** Las cinco solicitudes ya estaban
FALLIDA (agotaron reintentos). Botón **"Reintentar las atoradas"**: re-arma sólo
lo rechazado o fallido a PENDIENTE, sin tocar lo que va en vuelo ni gastar de más
el cupo del día. Antes la única salida era "Reiniciar monitor", que borraba todo.

**Los cancelados, por metadatos.** Lo que el 301 prohíbe —bajar el XML de un
cancelado— tiene su vuelta: el SAT sí entrega su **metadato**. Casilla **"También
los cancelados"**: junto al pedido normal lanza otro de tipo `Metadata` acotado a
cancelados (`EstadoComprobante=0`), que no topa con el 301 porque no pide XML. El
paquete es un CSV separado por `~`; se lee y se guarda el UUID, las partes, el
monto y el estatus en la misma tabla (sin XML, `estado_sat='Cancelado'`), y en la
lista salen con su etiqueta. Si un comprobante que ya teníamos vigente aparece
cancelado, se actualiza su estado.

---

## 2026-08-24 (nómina) — Motor IMSS · IDSE: altas, bajas y modificaciones

### 1 · El archivo se arma, no se teclea
El IDSE del IMSS pide un TXT de **posición fija, 168 caracteres por renglón**.
Tecleado a mano es un rechazo asegurado: un espacio de más en el nombre corre
la fecha, y la fecha corrida es un aviso con fecha equivocada.

Ahora se elige el **tipo de movimiento** (alta/reingreso, baja o modificación de
salario) y los trabajadores, y el servidor arma el archivo con el NSS, el
nombre, el CURP y el salario base que **ya viven en el expediente**. La pantalla
sólo pide lo que el sistema no puede saber: la fecha del acto, la clínica en un
alta, la causa en una baja.

### 2 · Reconstruido desde la guía, no desde el macro
El motor se rehízo desde las **posiciones de la guía del IMSS**, no de la
concatenación del VBA heredado —que incrustaba constantes donde la guía define
campos variables (número de guía, clave del trabajador, CURP, causa de baja)—.
Esas constantes ambiguas quedaron como **parámetros**, no como texto mágico: la
guía por defecto es `01400`, el tipo de salario `2` (variable), pero se cambian
sin tocar código.

### 3 · No genera a medias
El IMSS rechaza el **lote completo** por un solo renglón malo. Por eso, si a
alguien le falta el NSS, o a una baja le falta la causa, el archivo **no se
produce** y la pantalla enumera a todos los que hay que corregir. Enterarse aquí
—no en el portal, con 40 movimientos rebotados— es la razón de ser del módulo.
Cada registro se valida a 168 exactos antes de entrar al archivo.

### 4 · Y un validador que lee lo que el generador escribe
La pantalla tiene dos pestañas: **Generar** y **Validar archivo**. La segunda
revisa un TXT del IDSE —el que hizo este módulo o uno de otro sistema— contra
las MISMAS posiciones con las que se genera (no una copia de las reglas, que se
despegaría). Devuelve todos los problemas de una vez, con el número de línea: un
NSS en blanco, un código de movimiento que no es 08/02/07, una fecha imposible,
una cifra de control cuyo total no cuadra con los movimientos. Es la red que
atrapa el rechazo del IMSS antes de subir, no después.

**Consecuencia.** Nómina → **IMSS · IDSE** en el menú (pestañas Generar y
Validar). Rutas `POST /nomina/imss/idse` y `POST /nomina/imss/idse/validar`, con
la misma llave que el resto de lo sensible de nómina (`nomina:manage`). El SUA
queda para la siguiente fase. Ref: `GDM_NEXO_MOTOR_IMSS_IDSE_SUA.md` §5–§8, §25.

---

## 2026-08-20 (bancos II) — El catálogo del SAT y la rejilla de doce meses

### 1 · El banco se elige, no se teclea
El campo era libre. Tecleado a mano nacen "Bancrea", "BANCREA" y "Banco
Bancrea" como tres bancos distintos — y la **clave**, que es lo que de verdad
importa, no se captura nunca.

Ahora es un combo con los **75 bancos del catálogo SPEI/ABM**, el mismo que ya
usaba nómina. Se expuso también desde tesorería porque el grupo TESORERIA no
alcanza el módulo de nómina, y sin eso el combo habría llegado vacío.

**Y con la clave aparece una comprobación que no existía:** los tres primeros
dígitos de la CLABE **son** la clave del banco. Si no cuadran, uno de los dos
está mal capturado — y el que se entera es el dinero: la transferencia rebota,
o peor, sale a la institución equivocada.

Se avisa en el acto, mientras se teclea, y se rechaza al guardar **diciendo las
dos claves**: quien captura tiene que poder ver cuál de los dos corrigió mal.

### 2 · La rejilla de doce meses
El control mensual vivía en un modal, en forma de lista. Una lista muestra lo
que hay; **una rejilla de doce muestra lo que falta**, y eso es lo que importa:
un año con marzo y mayo pero sin abril tiene un salto de saldo que no se explica
solo, y cada mes por separado se ve perfecto.

El hueco es el dato. Por eso los meses sin cargar ocupan su lugar, en gris, con
el botón para subir su PDF ahí mismo. Y al entrar por una casilla, **el mes y el
año ya van puestos**: volver a pedirlos es donde se carga julio encima de agosto.

Arriba de la rejilla, la conciliación del año: **ingresos, egresos, diferencia y
saldo al último corte**. Es la lectura que se cuadra contra contabilidad.

Cada mes cargado muestra su saldo, sus depósitos y retiros, cuántos movimientos
trae, cuántos fueron inferidos, y si **cuadra** —en verde— o no —en rojo—. Desde
la casilla se baja su CSV, se recarga o se quita.

*Verificado:* 57 comprobaciones. Las nuevas cruzan una CLABE de BBVA (012) con
Bancrea (152) elegido y comprueban que el rechazo **nombre las dos claves**, no
que diga "dato inválido".

---

## 2026-08-20 (bancos) — El salto de hoja, el enlace entre meses y el CSV puente

### 1 · El error del salto de hoja — por qué se perdían movimientos
Cuando el estado de cuenta pasa de una hoja a dos, entre los movimientos
aparecen pies de página, encabezados repetidos y "PÁGINA 2 DE 3". Esas líneas
**no traen fecha**, así que se pegaban al movimiento anterior como si fueran su
referencia.

Y ahí estaba el daño real, que es peor que perder un renglón: si el pie traía un
número con decimales, ese número entraba a la lista de importes del movimiento
— y como los importes se leen de los **últimos tres**, los del pie **ganaban**.
El movimiento pegado al salto salía con las cifras de otro renglón, y el estado
descuadraba sin que se viera por qué.

**Dos arreglos:** el ruido se busca ahora en cualquier parte de la línea, no
sólo al principio; y sobre todo, **los importes salen de la línea de la fecha**,
que es la que trae las columnas. Las de continuación sólo aportan la referencia.
Eso también protege de un concepto que diga "PAGO FACTURA 1,234.00".

### 2 · El orden de las columnas se LEE, no se supone
Bancrea pone RETIROS antes de DEPÓSITOS. Otros bancos al revés — y así los
describió Antonio: *"deposito, retiro y saldo"*. Suponer un orden invierte los
importes de la mitad de los bancos: el retiro entra como depósito.

Ahora se lee del **encabezado del documento**, que lo dice. Sin encabezado
legible se conserva el orden de Bancrea **y se avisa**: es una suposición, y las
suposiciones se dicen.

### 3 · El saldo inicial debe ser el final del mes anterior
Es la comprobación que ata un mes con el siguiente, y ahora corre **al cargar**,
no después. Sin ella cada estado cuadra **consigo mismo** y la serie completa
puede estar rota: basta con que falte un mes para que todos los saldos
posteriores arrastren el hueco, y cada uno por separado se vea perfecto.

Avisa con la diferencia exacta; no bloquea. Bloquear impediría cargar agosto
antes que julio —que es como llegan cuando alguien se pone al corriente— y
dejaría sin manera de corregir el mes que está mal.

### 4 · El CSV puente
Las mismas columnas del banco, ya normalizadas, con el saldo arrastrado al lado
del declarado y el resumen de cuadre al pie. Lleva **BOM**, porque sin él Excel
en español rompe los acentos de cada concepto.

Y lleva una columna **INFERIDO**: un movimiento que dedujo el sistema y que el
banco no reportó no puede llegar a un archivo contable sin decir que lo es.

*Verificado:* 52 comprobaciones. Las nuevas incluyen un estado **de dos hojas**
con un "1,234.00" y un "9,999.99" escondidos en las líneas de concepto —cuadra
sólo si el salto se maneja bien—, un banco con las columnas invertidas, y marzo
abriendo en 9,999 tras cerrar febrero en 1,300.

---

## 2026-08-20 — Bancos: cuentas, estados de cuenta y el saldo al corte

Tesorería programaba pagos **sin saber cuánto hay en el banco**. El saldo vivía
en el portal y en la cabeza de quien lo consultaba; al armar una remesa de
$49,075 nadie podía decir si la cuenta lo aguantaba.

Se portó el `extractor_movimientos.py` que entregó Antonio, con su
documentación. Se conservó lo que importa —los patrones de fecha, el reparto de
importes, el arrastre del saldo y la inferencia de comisiones de Bancrea— y se
cambió lo que no podía sobrevivir al viaje.

### Lo que cambió al portarlo, y por qué

**El original lee PDF; éste lee TEXTO.** El script usa `pdfplumber`, que
conserva la disposición de la página, y `pytesseract` para lo escaneado. En este
servidor no hay ninguno de los dos: el runtime de Render no tiene Python ni
Tesseract, y el único lector disponible —`pdf-parse`— **colapsa los espacios**
(ya estaba documentado en el extractor de CSF). En un estado de cuenta eso es
fatal: "3,500.00 20,000.00" pegado se vuelve un solo número.

Se midió antes de decidir: `pdf-parse` ni siquiera pudo leer un PDF generado
localmente. Así que el extractor trabaja sobre texto y se alimenta de tres
fuentes —texto pegado, CSV del portal, o PDF cuando su texto sale limpio— y
**rechaza el PDF cuando detecta importes pegados**. Entregar cifras que se
partieron mal es peor que no entregar nada.

**La comisión inferida se marca.** El original INSERTA una comisión de $3.00
cuando la diferencia de saldos es exactamente $3.48. La deducción es correcta
—Bancrea a veces omite el renglón— pero un movimiento que el banco no reportó no
puede pasar por uno que sí. Se inserta igual, marcada `inferido`, y se dice
cuántas fueron. Inventar un movimiento y no decirlo es peor que dejar el saldo
descuadrado.

**El reparto por concepto, no por magnitud.** El original suponía que el saldo
siempre es diez veces mayor que el movimiento. Eso falla justo cuando la cuenta
está por vaciarse: un retiro de 900 dejando 100 de saldo se leería al revés. Aquí
manda el concepto —"ENVIADA" sale, "RECIBIDA" entra— y cuando el concepto no dice
nada, **se marca la duda** en vez de adivinar el signo.

**El arrastre se calcula siempre**, no sólo cuando el banco declara el saldo. Es
lo único que delata un movimiento que el documento se comió.

### Las decisiones del módulo

**El saldo es "al corte", y así se dice.** Es el final del último estado
procesado, con el mes escrito al lado. No es el saldo de hoy: entre el corte y
ahora hay cheques y cargos que el banco no ha reportado. Un saldo de hace cuatro
meses sin fecha se lee como si fuera de hoy.

**Volver a cargar un mes REEMPLAZA.** Cargar dos veces julio y acumular daría un
saldo del doble, y nadie lo notaría hasta cuadrar contra el banco. Va en una
transacción: o queda el estado nuevo completo, o el anterior intacto.

**Los meses tienen que encadenar.** El saldo final de uno debe ser el inicial del
siguiente. Cuando no, se señala con las dos cifras — es lo que delata el mes que
falta en medio, y ese hueco descuadra todo lo que viene después.

*Verificado:* 34 comprobaciones. Casi todas de **cuadre**, no de conteo: sacar
"los 4 movimientos" no sirve de nada si los importes están del lado equivocado, y
el conteo saldría igual de bien. Incluye que un estado al que se le quita un
movimiento **no cuadre y lo diga con la diferencia exacta**, y que recargar el
mismo mes deje 4 movimientos y no 8.

---

## 2026-08-18 / 19 — Índice de la jornada

Doce entradas en dos días. Este índice existe porque leídas de corrido cuentan
una sola historia, y esa historia es más útil que cualquiera de las partes.

### El hilo que las une

**Casi todo lo que se arregló no fallaba: mentía.** Un botón gris sin
explicación, una lista vacía que era un error 500, un menú que se veía pero sin
un solo botón dentro, un combo que ofrecía una opción que el servidor rechazaba.
Ninguno rompía la compilación ni aparecía en un log — todos parecían "el sistema
no sirve", que es justo lo que nadie reporta como falla de permisos, de datos o
de configuración.

De ahí salieron los **guardianes** (`scripts/revisar-*` y `probar-*`): siete
scripts que comprueban lo que el compilador no puede, cada uno escrito **después
de** que su falla ocurriera de verdad.

### Por tema

| Tema | Entradas |
|------|----------|
| **Nómina** | formato de la casa en los reportes y cuota patronal · prenómina acumulada · foco perdido, CIF y nómina especial · timbres, uniformes y fechas |
| **Compras y tesorería** | preregistro de proveedores y aviso temprano de faltantes · el 500 disfrazado, las fechas y la hoja de remesa · el botón gris de remesas |
| **Permisos** | grupos que ven sin poder · nómina de rol a capacidad · el frontend dejó de adivinar · dashboard y contrato fuera · reportes fuera |
| **Navegación** | "XML del SAT" con menú propio |

### Los cinco errores que más enseñaron

1. **Un componente definido dentro de otro** borraba el foco a cada letra. No
   rompe nada, no avisa, y sólo se descubre escribiendo. → guardián.
2. **SheetJS libre acepta los estilos y los tira al guardar.** La hoja salía
   perfecta en datos y en blanco y negro. → se cambió a ExcelJS, y la prueba
   **vuelve a abrir** el archivo generado.
3. **`payments.folio` es integer**, y el `ORDER BY` lo trataba como texto: la
   consulta reventaba siempre y la pantalla decía "no hay complementos".
4. **`'\D'` dentro de un template literal** de JavaScript pierde la barra y
   llega a Postgres como `'D'`.
5. **Quitar el dashboard de los grupos** casi deja a seis de siete rebotando
   entre dos negativas: era el destino de todos los rechazos.

### Lo que quedó pendiente y no es código

- `npm run migrate:up` en el **Web Shell de Render** — cinco migraciones.
- `ENABLE_SAT_DESCARGA_CRON=true` en **Render → Environment**, sin la cual la
  descarga masiva no arranca sola.

---

## 2026-08-19 — Los reportes, también sólo para la dirección

Fuera de los seis grupos operativos. Ventas por periodo, saldos y márgenes son
el negocio entero a la vista; quien captura no los necesita para trabajar.

La ruta `/reports` ya iba por `ModuleRoute`, así que quitar el módulo cierra
también la puerta de la URL: no basta con esconder el renglón del menú.

**Lo que NO se fue con ellos:** los reportes **de nómina**. Cuelgan del módulo
`nomina`, no de `reports`, y son el trabajo de Recursos Humanos —la prenómina,
el ISR retenido, la cuota patronal para provisionar—. Habría sido fácil llevarse
los dos por delante, así que hay una comprobación dedicada a que sigan ahí.

Los textos que se muestran bajo el selector de grupo dejaron de prometer
reportes: si el detalle dice "y Reportes" y el menú no los tiene, la primera
sospecha es que algo se rompió.

*Verificado:* 35 comprobaciones de grupos y 30 de rutas y pantallas. La que
importa está escrita para los SEIS a la vez —no grupo por grupo—, porque agregar
uno nuevo y olvidarse de esto le abriría el negocio entero sin que nada fallara.

---

## 2026-08-19 (grupos) — El dashboard sale, y con él casi se va un bucle

### 1 · Tesorería mantiene expedientes de proveedores
Editar un proveedor pedía **rol** de administrador o gerente. Tesorería es
justamente quien descubre lo que falta: al programar una transferencia se topa
con la CLABE vacía, con los días de crédito equivocados o con el RFC que nunca
se capturó. Mandarla a pedirle a un administrador que corrija cada dato es
garantizar que el dato se quede mal — y que la transferencia salga a la cuenta
de ayer.

Ahora es la capacidad `suppliers:manage`, que traen **tesorería y compras**. El
cajero no: no tiene nada que hacer en el padrón de proveedores.

*(Los XML del SAT ya estaban fuera de tesorería desde el cambio anterior: ese
menú depende de `auditoria`, que se le quitó entonces.)*

### 2 · El dashboard y el contrato, sólo para la dirección
El resumen del negocio —ventas, saldos, línea de crédito— no es información de
quien captura. Salió de los seis grupos operativos. El contrato pide ahora rol de
administrador **y** no estar acotado a un grupo: a un administrador limitado a
tesorería se le acotó el trabajo, y las condiciones comerciales con GDM no son
parte de él.

**Y aquí estuvo el riesgo de verdad.** `/dashboard` era el destino de TODOS los
rechazos y del login. Quitarlo de los grupos sin más habría dejado a seis de
siete **rebotando**: piden una pantalla, se les niega, se les manda al
dashboard, que también se les niega, y otra vez. No es un error visible en
ninguna parte — es un usuario que no puede entrar al sistema.

Por eso cada grupo tiene ahora **casa propia**: ventas llega a Facturas, almacén
a Existencias, tesorería a Tesorería, el cajero al Punto de Venta, RH a Nómina.
Que además es mejor que un tablero que no pueden usar. Hay un guardián dedicado
a que ninguna redirección vuelva a apuntar al dashboard a ciegas.

### 3 · Un módulo que existía y al que nadie podía llegar
La pantalla de **Equipo** —donde el administrador de una empresa da de alta a su
propia gente, con su grupo de trabajo— existía desde hacía tiempo: su ruta, su
alta de usuarios, su edición. Lo que no tenía era **entrada en el menú**.

Un módulo al que sólo se llega escribiendo la dirección es un módulo que no
existe. Ya está en el sidebar para el administrador de empresa, y con eso deja de
depender del super admin para cada usuario nuevo.

*Verificado:* 32 comprobaciones de grupos —incluidas que tesorería y compras
mantengan proveedores y el cajero no— y 28 de rutas y pantallas, con el guardián
del bucle entre ellas.

---

## 2026-08-19 (remesas) — Un botón gris que no dice por qué es un botón roto

"Programar pago" no respondía. El mecanismo estaba completo —elegir proveedor,
marcar facturas, poner fecha— pero la pantalla no decía nada de lo que faltaba.

### Tres cosas que juntas lo volvían indescifrable

**La numeración mentía.** Arriba se leía `1 · Proveedor` y `3 · Fecha`, y el
paso 2 vivía en una caja de abajo que **sólo aparecía al elegir proveedor**. Sin
proveedor, la pantalla mostraba los pasos 1 y 3 y ninguno en medio: parecía tener
un paso roto. Ahora el orden de la pantalla es el orden del trabajo —a quién,
qué, cuándo— y el paso 2 se ve siempre, en gris, diciendo qué va ahí.

**El botón callaba.** Deshabilitado, sin una palabra. Ahora dice a su lado
exactamente qué falta: elegir proveedor, o que ese proveedor no tiene nada que
programar, o marcar al menos una factura.

**Y el caso que de verdad atora:** una factura ya metida en una remesa —aunque
esté en BORRADOR— deja de contar como pendiente. Quien creó tres remesas y no
las autorizó se queda sin facturas que programar, y la pantalla decía sólo "no
tiene facturas pendientes sin programar", que suena a que falta capturarlas.

Ahora dice **dónde están**: *"Tiene 2 factura(s) ya incluida(s) en la(s)
remesa(s) #1, #3. Una factura sólo puede estar en una remesa: para moverla,
ábrela abajo y quítala de ahí, o cancela esa remesa."* Es la diferencia entre un
callejón sin salida y una instrucción.

*Verificado contra la base:* dos facturas pendientes, una entra a una remesa, y
queda una pendiente más otra reportada como "ya en remesa #1" con su folio. El
aviso dice la verdad porque sale del mismo dato.

---

## 2026-08-19 (permisos) — El frontend dejó de adivinar

Tesorería tenía el mismo síntoma que nómina: el usuario del grupo TESORERIA veía
su pantalla **sin el botón de pago manual ni el de programar remesas** — justo lo
que viene a hacer. El servidor sí lo dejaba pasar; era la pantalla la que no se
había enterado.

### La causa, que es la misma de las últimas tres veces
Cada pantalla escondía sus botones con **su propia regla sobre el rol**:
`['ADMIN','MANAGER','SUPER_ADMIN'].includes(user.role)`. Adivinar falla de dos
maneras, y las dos ocurrieron aquí:

- **Esconder de más.** Tesorería y Recursos Humanos viendo su pantalla sin un
  solo botón. No parece un problema de permisos —parece que el sistema no
  sirve— y por eso nadie lo reporta como lo que es.
- **Esconder de menos.** Ofrecer un botón que el servidor va a rechazar, y que
  el usuario descubre a clics.

Y hay algo que el frontend **no puede adivinar de ninguna manera**: los
otorgamientos individuales. Son renglones en la base —"a Laura le dieron aprobar
compras"— que sólo el servidor conoce. Cualquier regla escrita de ese lado nace
incompleta.

### La solución: preguntar
Se agregó `GET /auth/mis-capacidades`, que responde el conjunto **efectivo** —lo
que da el rol, más el grupo, más lo otorgado a mano— y el hook `useCapacidades`.
Las cinco pantallas ahora preguntan por la capacidad que su propio API exige:
`CAP.pagar` en tesorería, `CAP.nomina` en las cuatro de nómina.

Los administradores no esperan la respuesta: sin ese atajo, el primer render les
escondería los botones y aparecerían medio segundo después. Un parpadeo así se
lee como una falla, y lo sufriría justo quien más usa el sistema.

**Esto no es el candado.** Es la cortesía de no ofrecer lo que va a ser negado;
cada endpoint sigue verificando por su cuenta.

### Y se retiró el intento anterior
`puedeMoverNomina` —la regla que miraba rol y grupo, de hace dos horas— se fue
completa. Duró poco porque no podía saber de los otorgamientos individuales: era
una cuarta copia de las reglas, y el problema de fondo eran las copias.

El guardián ahora comprueba que **ninguna de las cinco decida por el rol**, que
las cinco pregunten la capacidad correcta, y que no quede la regla vieja dando
vueltas.

*Verificado:* las capacidades efectivas resueltas de verdad contra la base para
los cuatro grupos —TESORERIA sale con `treasury:pay`, RECURSOS_HUMANOS con
`nomina:manage`— más 29 comprobaciones de grupos, 19 de rutas y pantallas, y la
suite completa.

---

## 2026-08-19 (nómina) — De rol a capacidad, sin abrirle la puerta a nadie

La nómina estaba cerrada con `authorize('ADMIN','SUPER_ADMIN')`. Consecuencia:
**Recursos Humanos —el departamento cuyo trabajo ES la nómina— veía las
pantallas en sólo lectura**, y para que capturaran una quincena había que
hacerlos administradores de la empresa entera. Es decir: para darles nómina
había que darles todo.

Ahora es la capacidad **`nomina:manage`**, que trae el grupo RECURSOS_HUMANOS y
que cualquier administrador puede otorgar sin cambiar a nadie de grupo. 25 rutas
de nómina más el alta en bloque desde XML.

### Lo que el cambio pudo abrir sin querer, y no abrió
Un MANAGER hereda **todas** las capacidades operativas. Pasar la nómina de rol a
capacidad la habría abierto de golpe a **todos los gerentes** sin que nadie lo
pidiera: el gerente del almacén viendo sueldos, CURP, cuentas bancarias y
órdenes de pensión alimenticia. Antes no podía —`authorize` lo dejaba fuera—, y
ese candado no se podía perder al mover la cerradura.

Por eso existe `NO_HEREDA_MANAGER`: una lista corta de capacidades que **no se
heredan por rango**. Un MANAGER que sí deba manejar nómina la recibe por su
grupo o por otorgamiento — por decisión, no por jerarquía. Hay una prueba
dedicada a esto, y es la que más vale del lote.

### El candado que se había movido, no quitado
Las cuatro pantallas de nómina escondían sus botones con `role === 'ADMIN'`. Con
el servidor ya dejando pasar a RH, la pantalla les habría seguido sin mostrar un
solo botón: el problema cambiaba de lugar en vez de resolverse.

Ahora preguntan por `puedeMoverNomina`, que aplica la misma regla. **No es el
candado** —quien manda es el servidor, y quien llegue por URL igual recibe un
rechazo—: es la cortesía de no ofrecer lo que va a ser negado.

No se partió en "capturar" y "cerrar" como en compras: aquí no habría a quién
darle una sin la otra —el grupo entero es el departamento de nómina, y una
nómina capturada y sin cerrar no le paga a nadie—. Quien deba revisar antes de
cerrar lo hace mirando la prenómina, que para eso existe.

*Verificado:* 29 comprobaciones de grupos —siete nuevas de nómina, incluidas que
el gerente de almacén NO entre y que el de RH sí— más 17 de rutas y pantallas, y
la suite completa.

---

## 2026-08-19 (super admin) — Grupos que ven sin poder, y uno que ni existía

### 1 · "workGroup inválido" — el grupo existía; la lista no se enteró
El combo ofrecía **Recursos Humanos (sólo nómina)**, el usuario lo elegía, y el
servidor lo rechazaba. El grupo estaba definido, sus permisos escritos, y el
CHECK de la base lo aceptaba. El único que no sabía de él era **un renglón**:

```ts
const VALID_WORK_GROUPS = ['ADMIN_ALL','VENTAS','ALMACEN','COMPRAS','TESORERIA'];
```

Una lista escrita a mano que duplicaba otra que ya existía, y que se quedó en
cinco cuando el mapa llegó a siete. Ahora **se deriva** de `GROUP_MODULES`:
agregar un grupo al mapa lo hace válido aquí solo. Lo mismo le pasaba a Punto de
Venta.

### 2 · Ver la pantalla sin poder hacer nada
Éste es el que de verdad se sufría, y no suena a permisos: **suena a que el
sistema no sirve**.

Un usuario del grupo TESORERIA veía su pantalla y no podía programar un solo
pago. Todos los endpoints de escritura piden `treasury:pay`, y esa capacidad no
está en la base de un USER: había que otorgársela a mano, usuario por usuario, y
nadie lo sabía. La pantalla se abría, los botones estaban ahí, y al oprimirlos
salía "no tienes la capacidad requerida". El cajero igual: grupo PUNTO_VENTA sin
poder cobrar.

La causa de fondo era que **el grupo decidía qué se VE y no qué se PUEDE**. Ahora
cada grupo declara sus capacidades —`GROUP_CAPABILITIES`— y se suman a las
individuales, no las reemplazan: un ADMIN puede seguir elevando a alguien con un
permiso puntual sin cambiarlo de grupo.

El grupo se lee de la **base** y no del token, así que cambiar a alguien de grupo
surte efecto en la siguiente petición y no cuando expire su sesión. Es el mismo
criterio que ya seguían los otorgamientos, y se resuelve en **una sola consulta**
—preguntar por separado sería un viaje más a la base en cada petición
protegida—.

Cada grupo trae lo que su nombre promete y nada más: **Compras captura órdenes
pero no las aprueba**. Aprobar es un segundo par de ojos, y si el mismo que
captura aprueba, deja de serlo.

### 3 · Dos recortes de alcance
- **Compras** ya no ve el módulo de Almacén: pide y recibe, no administra
  existencias. Lo que necesita saber —qué falta— lo tiene en Faltantes, que vive
  en su propio módulo. *Se verificó antes de recortar que no rompiera la
  recepción de mercancía:* `requireModule` sólo protege nómina, POS y el
  súper-importador, así que el mapa gobierna el menú, no el API.
- **Tesorería** ya no ve Auditoría: cotejar lo que el SAT dice de nuestros
  comprobantes es otro trabajo y otra persona.

### 4 · Alta de usuarios desde la empresa
Un botón por renglón en el listado de empresas. Antes había que irse a Usuarios
y buscar la empresa en un combo de cincuenta — que es donde se cuela el usuario
dado de alta en la empresa equivocada. El modal es el **mismo**, exportado y no
copiado; con la empresa **fija y bloqueada**, porque entrando desde el renglón
de una empresa, elegir otra sólo puede ser un error.

*Verificado:* 22 comprobaciones nuevas, incluidas las dos que importan —que
tesorería SÍ pueda programar pagos y que NO pueda aprobar compras— más que
cambiar de grupo surta efecto sin volver a entrar, y que lo otorgado a mano se
sume al grupo en vez de pisarlo. Con las 115 unitarias y el resto de la suite.

---

## 2026-08-19 (cierre) — "XML del SAT" con menú propio

La descarga de XML era la **segunda pestaña** de Auditoría. Para llegar había
que entrar al módulo y buscar la pestaña: dos clics, varias veces al día, para
una pantalla que se abre, se deja pedida y se vuelve a ver si ya llegó.

Ahora tiene **menú propio** con dos entradas —**XML recibidos** y **XML
emitidos**—, porque son consultas distintas al SAT: el servicio las pide por
separado y responden preguntas distintas. Los recibidos son lo que hay que
pagar y deducir; los emitidos, la comprobación de que todo lo timbrado llegó
allá. Cada entrada abre la pantalla en su dirección, y el selector sigue
disponible: a veces se entra por un lado y se termina pidiendo el otro.

**Auditoría quedó como estaba**, con sus tres pestañas. La descarga sigue ahí
adentro para quien llegue por ese camino — y es el **mismo componente**, no una
copia. Dos copias de una pantalla que habla con el SAT terminan divergiendo
justo en el manejo de errores, que es lo último que alguien revisa.

El acceso duplicado desde **Tesorería** se quitó: con la entrada de primer nivel
ya no aportaba nada, y dos renglones del menú que llevan al mismo lado obligan a
preguntarse si son lo mismo. Con él se fue la maquinaria de "atajos" del
`NavGroup` —quince líneas para un caso que dejó de existir—.

**Y el guardián.** Son cuatro piezas en cuatro archivos —la ruta, la lectura de
la dirección en la página, el prop que la recibe en el componente, y el destino
de los enlaces— unidas por cadenas de texto. Si una se mueve sin las otras, el
submenú abre la pantalla equivocada sin que nada falle.
`revisar-rutas-auditoria.mjs` lo detecta.

*Verificado:* 14 comprobaciones de rutas, enlaces y dirección, más las 115
unitarias. La revisión visual del sidebar queda pendiente: la aplicación pide
credenciales y no las tengo.

---

## 2026-08-19 (tarde-noche) — El 500 disfrazado, las fechas, y la hoja de remesa

### 1 · Los complementos de pago "no existían" — y sí existían
La pantalla decía **"Todavía no hay complementos de pago"**. No era cierto: la
consulta **reventaba en el servidor** y la lista salía vacía.

El `ORDER BY` sacaba los dígitos del folio con `regexp_replace` para ordenarlo
como número, dando por hecho que `folio` era texto tipo "P-000005". No lo es:
`payments.folio` es **integer**. Con eso, `COALESCE(p.folio, '')` obligaba a
Postgres a convertir `''` a entero y la consulta fallaba **siempre**, hubiera o
no complementos. Siendo entero, ordenarlo es ordenarlo: sin conversiones.

**Lo más grave no era el error, era el disfraz.** Un 500 que se ve como "no hay
nada" no lo reporta nadie, porque parece la verdad. La pantalla ahora distingue
las dos cosas y lo dice con todas sus letras: *"esto NO significa que no haya
complementos: significa que no se pudieron leer"*.

De paso apareció un segundo defecto latente en la misma línea: `'\D'` dentro de
un template literal de JavaScript pierde la barra y llega a Postgres como `'D'`
—habría borrado las letras D en vez de los no-dígitos—.

### 2 · Todas las fechas del sistema en DD/MM/AAAA
Había tres formatos conviviendo: `toLocaleDateString('es-MX')` → "19/8/2026" sin
ceros, el ISO crudo → "2026-08-19", y `<input type="date">` que lo dibuja el
**navegador** con el formato del sistema operativo. Tres formatos en la misma
pantalla obligan a leer cada fecha dos veces para saber cuál es el día.

Se hizo `utils/fecha.ts` con un solo formato, y se barrió todo: **27 lugares
donde se muestran** en 20 archivos, y **18 campos de captura** convertidos a
`CampoFecha`. Quedan cero `<input type="date">` sueltos.

**El detalle que importa:** una fecha de calendario como "2026-08-19" se parte a
mano y NO se pasa por `new Date()`. Ese constructor la lee como medianoche UTC,
y en México la convierte en el 18. Un vencimiento o una fecha de ingreso se
recorrerían un día entero.

### 3 · Por qué la descarga del SAT no avanza
Dos cosas, y sólo una es de código:

**La de configuración:** el motor corre solo cada 15 minutos **únicamente si
existe `ENABLE_SAT_DESCARGA_CRON=true`**. Sin esa variable en el entorno, los
trabajos se quedan en "en proceso" para siempre. No es un error; es un
interruptor que nunca se encendió.

**La de código:** un trabajo con 0 de 3 solicitudes puede ser "nadie lo ha
empujado" o "el SAT lo está rechazando", y la pantalla los mostraba igual. El
`mensaje_sat` de cada partición se guardaba desde el primer día y **nunca salía
de la base**. Ahora sale, junto con los intentos y la hora del próximo.

### 4 · La remesa, en una hoja
Quien autoriza firma un papel, no una pantalla. Y quien captura las
transferencias necesita **la CLABE junto al importe**: separarlos obliga a
cruzar la vista entre dos columnas lejanas, y ahí es donde se transfiere el
monto de un proveedor a la cuenta de otro.

Lleva el total por proveedor y el de la remesa, marca las vencidas, avisa de los
proveedores **sin datos bancarios** —esos no se pueden transferir— y trae las
tres firmas. Y dice que **no es un comprobante fiscal**: un papel que se parece
a un CFDI sin serlo termina archivado como si lo fuera.

### 5 · Correo: marcar todo de un clic
Con dos notas de crédito y tres complementos son diez casillas. El atajo marca
todo lo que se puede mandar: los PDF siempre, y los XML **sólo de lo timbrado**
—un XML sin timbrar no ampara nada y mandarlo invita a registrarlo—.

Y se dice algo que faltaba: la **Carta Porte no es un adjunto aparte**. Es un
complemento dentro del CFDI, así que ya viaja en el XML y en el PDF. Sin decirlo,
alguien la busca en la lista y cree que falta.

### 6 · Carta Porte: dos arreglos de forma
El botón **Guardar** también al final. Arriba sigue estando —en un formulario
corto es el que se usa— pero éste tiene diez secciones, y quien termina de
capturar el último contenedor marítimo está a una pantalla de distancia del
botón. Subir a buscarlo es donde se pierde la captura. Es el MISMO `save`, no
una segunda ruta.

Y la **plantilla de aseguradora**, junto a su rótulo en vez de en la otra orilla:
con la fila completa de por medio, la vista salta de un extremo al otro para
relacionar "aseguradora" con "cargar plantilla".

*Verificado:* el PDF de remesa generado de verdad y abierto (12.8 KB, cabecera
%PDF-), `listPayments` devolviendo el complemento que antes reventaba, y las
217 comprobaciones de nómina y compras más las 115 unitarias.

---

## 2026-08-19 (compras) — La deuda que se perdía, el aviso temprano

### 1 · La mercancía entraba y la deuda no
Al recibir sin capturar la factura, el sistema avisaba y seguía. Pero había un
caso peor y silencioso: **el proveedor no está dado de alta**. Darlo de alta
completo pide RFC, régimen fiscal y domicilio —datos que no trae el repartidor
que está esperando— así que en la práctica se recibía sin factura y la cuenta
por pagar no se capturaba nunca. Nadie la reclama hasta que el proveedor llama,
y para entonces ya venció.

Ahora existe el **preregistro**: nombre y días de crédito, nada más. Alcanza
para lo único que urge, que es que la deuda exista, tenga acreedor y tenga
vencimiento. Se completa después, sin prisa.

**El precio, dicho en voz alta:** un preregistro no sirve para nada fiscal. Le
falta el RFC, así que no se le puede timbrar un complemento de pago. Va marcado
con `es_preregistro` y hay un endpoint para perseguirlos —"qué proveedores
están a medias"— porque si no, uno se queda así un año.

**Por qué el RFC lleva "SINRFC-".** La columna es NOT NULL y su índice único lo
usa el `ON CONFLICT` de la descarga masiva del SAT; aflojarlo rompería aquello.
El marcador no se puede confundir con un RFC, es único, y cualquier validación
lo rechaza — que es justo lo que debe pasar si alguien intenta timbrar con él.

**Y lo que se cuidó al hacerlo:** capturar "Aceros del Norte" en dos recepciones
distintas crearía dos proveedores con la deuda repartida, y el saldo de ninguno
sería el real. Se busca por nombre antes de crear —sin acentos ni mayúsculas—
y entre TODOS los proveedores, no sólo los preregistros: si el de la factura ya
estaba dado de alta completo, se usa ése.

*Un detalle que sólo apareció al probar:* la comparación sin acentos usaba
`unaccent`, con un `catch` para cuando la extensión no está. Pero una consulta
que falla DENTRO de una transacción la aborta entera — no hay "intentar y si no,
la otra". La recepción se caía por un detalle de comparación de texto. Se
cambió a `translate`, que siempre está.

### 2 · Se captura el TOTAL, no el subtotal
Quien tiene la factura en la mano lee la cifra grande, no la base. Ahora se
captura el total y el subtotal se deriva con la tasa. Y los **días de crédito
van por factura**: el mismo proveedor da 30 días en la mercancía de siempre y
contado en un pedido especial.

### 3 · Faltantes: dos unidades de aviso
Enterarse al TOCAR el mínimo es enterarse tarde — el proveedor no entrega el
mismo día, y entre que se pide y llega, el producto ya se agotó.

Se agregó un cuarto escalón, **"llegando al mínimo"**, para lo que anda hasta 2
unidades arriba. Va en amarillo claro y no en ámbar: si el aviso se ve igual que
el faltante real, deja de avisar. El margen se puede mover con `?margen=`, y con
0 se comporta exactamente como antes.

De paso, esas sesenta líneas de SQL salieron del handler a `faltantes.service`:
adentro de la ruta no había forma de probar la regla del margen con números.

### 4 · Cambiar de proveedor sin salirse de la orden
Cambiar a media orden es normal —el que surtió la vez pasada no tiene
existencia, tarda tres semanas o subió el precio—. Si el nuevo no estaba en el
catálogo, la única salida era irse a darlo de alta completo y volver, perdiendo
lo capturado. Ahora se da de alta y se asigna **en un solo gesto**: separarlo en
dos pasos es donde se pierde el hilo — se crea, se olvida asignarlo, y la orden
sigue sin proveedor.

*Verificado:* 18 comprobaciones nuevas —incluidas que el mismo nombre no
duplique proveedor, que la línea de crédito se consuma, que una factura genere
una sola deuda, y los cuatro escalones del margen— más las 185 de nómina y las
115 unitarias.

---

## 2026-08-19 (tarde) — Los timbres que faltaban, el uniforme que se cobra, y las fechas

### 1 · El contador de timbres ignoraba la nómina
Contaba facturas, notas de crédito y pagos. Un recibo de nómina timbrado gasta
un timbre igual, y no estaba: el tablero decía **0 / 200** mientras el mes se
llevaba ochenta recibos, y el tope se descubría al rebotar el timbrado.

Se cuentan por `timbrado_at` y no por la fecha del periodo: el timbre se gasta
el día que se manda al PAC. Una nómina de julio timbrada en agosto la paga
agosto.

### 2 · El uniforme con costo se descuenta solo
Antes `costo` era un dato suelto "para poder descontarlo", con la nota de que
había que capturar la deducción a mano. En la práctica eso es acordarse de
hacerlo **y acordarse de no volver a hacerlo** el periodo siguiente. Lo segundo
es lo que falla.

Ahora: costo mayor que cero → se descuenta una vez, en el primer periodo que
cierre a partir de la fecha desde la que aplica, con la clave **017** del Anexo
20 (adquisición de artículos de la empresa; no la 016, que es para daños).
Costo cero → no hay descuento, que es el caso normal.

**Lo que hace que no se cobre dos veces** es guardar EN QUÉ periodo se cobró, no
un "ya se cobró". Un booleano no dice dónde, y cuando alguien reclama no hay qué
enseñarle; con el periodo se sabe, y si ese periodo se reabre el descuento
vuelve a quedar pendiente solo. El marcado va dentro de la misma transacción del
cierre, por el mismo motivo que los abonos de préstamos.

Y hubo un detalle que sólo apareció al probarlo: el origen del descuento se
perdía en el motor, que reconstruye cada deducción con sólo clave, concepto e
importe. La prueba lo atrapó —cobraba dos veces— antes que cualquier usuario.

### 3 · Desde cuándo aplican la pensión y el INFONAVIT
Los dos se guardaban como una regla sin fecha, así que aplicaban desde siempre.
Un oficio de pensión notificado el 10 de septiembre alcanzaba a la quincena que
corrió del 1 al 15 de agosto: eso es retener sin orden que lo respalde, y
devolverlo después ya no es un ajuste de nómina.

Se compara contra el FIN del periodo: si la orden llegó a media quincena, esa
quincena ya se retiene. Sin fecha capturada aplica desde siempre — los
expedientes que ya existen no cambian de comportamiento de un día para otro.

### 4 · Todas las fechas en DD/MM/AAAA
`<input type="date">` lo dibuja el **navegador** con el formato del sistema
operativo, no el de la página: en una máquina en inglés pide `mm/dd/yyyy` y no
hay CSS ni atributo que lo cambie. En nómina eso no es estético — capturar 03/07
como "3 de julio" cuando el control lee "7 de marzo" mueve una fecha de ingreso,
y con ella la antigüedad, las vacaciones y el finiquito.

Se hizo `CampoFecha`: campo de texto con máscara, siempre dd/mm/aaaa, que hacia
afuera habla ISO. Valida que la fecha **exista** —"31/02/2026" son ocho dígitos
correctos y una fecha que no existe—. Doce capturas y ocho lugares donde se
muestran quedaron convertidos.

### 5 · Relación laboral, rediseñada
Era una rejilla de tres columnas donde casi todo ocupaba las tres: once combos
idénticos, del mismo ancho y del mismo color, sin nada que dijera dónde termina
un asunto y empieza otro. Para encontrar la CLABE había que leerlos todos.

Ahora son cinco bloques con la pregunta que responde cada uno, en el orden de
una contratación real: qué hace, cómo está contratado, cada cuándo se le paga,
cuánto gana, dónde se le deposita. Los combos de texto largo siguen a todo lo
ancho porque su contenido lo pide; los cortos van de a dos o tres.

### 6 · El tablero, con los cuatro descuentos
FONACOT y préstamos muestran saldo; el INFONAVIT y la pensión **no llevan
saldo** —no se acaban cuando se paga cierta cantidad, siguen hasta que el
instituto o el juzgado digan otra cosa— así que muestran la regla. Y sólo se
suma la parte de cuota fija: el porcentaje sale del SDI y los VSM del valor de
la UMI por los días, dos cosas que dependen del periodo.

*Verificado:* 15 comprobaciones nuevas del cobro de entregas y las fechas de
descuento —incluido que en el SEGUNDO periodo no se vuelva a cobrar—, 185 de
nómina en total y las 115 unitarias.

---

## 2026-08-19 — El foco que se perdía, la CIF, y a quién alcanza un especial

### 1 · No se podía escribir una palabra completa
`Campo` y `Selector` estaban definidos **dentro** de `EmpleadoModal`. Cada
render creaba un **tipo de componente nuevo**, así que React no tenía forma de
saber que el `<input>` de este render era el mismo del anterior: lo desmontaba
y lo volvía a montar. Un input recién montado no tiene el foco. Se escribía una
letra, el estado cambiaba, y el cursor se salía del campo.

Sacados al nivel del módulo, el tipo es siempre el mismo, React reutiliza el
nodo y el foco se queda donde está. El orden del tabulador ya era el de la
pantalla —lo da el orden del DOM—; lo que lo rompía era el remonte.

**Y había un segundo caso, en otra pantalla.** El guardián nuevo
—`revisar-componentes-anidados.mjs`— encontró el mismo defecto en el alta de
empresas. Lo interesante es lo que NO marcó: en `CompanyProfile` hay un helper
igualito, pero se llama como función (`{F('RFC','rfc')}`) en vez de como
etiqueta (`<F />`), y así el JSX se inserta en el árbol del padre sin crear tipo
nuevo. No tiene el problema. El guardián distingue los dos usos, porque mandar
a "arreglar" lo que ya está bien es su propia forma de hacer daño.

Existe como script y no sólo como comentario porque este error **no rompe la
compilación, no avisa en consola y sólo se descubre escribiendo**.

### 2 · Leer la CIF en el alta de trabajador
Se reusó el extractor que ya tenían los clientes (`/csf/extract`), en su rama de
**persona física**: RFC, CURP, nombre, apellidos y domicilio completo, doce
campos de un jalón. Si alguien sube la constancia de la empresa se le dice que
es una moral en vez de llenar el expediente con la razón social.

Lo leído queda marcado en ámbar, igual que lo que deduce el importador de XML:
el SAT genera el PDF con los valores como un solo bloque de texto
—"PROLONGACIONADORATRICES"— y hay campos que salen sin espacios. Marcados se
ven de un vistazo; sin marcar se guardan así.

### 3 · Quiénes entran a una nómina especial
Los especiales se pensaron para el aguinaldo y la PTU, que alcanzan a todos. Un
bono a un turno también es un especial, y ahí la rejilla traía a los ochenta:
quien lo cerrara generaba setenta y siete recibos de más, y deshacer eso es
borrar CFDI.

Ahora se eligen al crearlo, en un segundo paso —después del concepto, porque el
concepto es lo que dice a quién marcar—. **Sin lista, alcanza a todos**: es la
misma convención de antes, así que los especiales que ya existen no cambian, y
es lo que debe seguir haciendo el aguinaldo. Si están todos marcados se guarda
la lista *vacía* y no los ochenta ids: quien entre mañana debe caer en el
aguinaldo, y con la lista fija se quedaría fuera sin que nadie lo notara.

Cerrado el periodo ya no se puede cambiar: dejaría recibos sin dueño.

### 4 · Tres cosas más
- **El tablero** dice cuánto se descuenta por fuera del ISR y el IMSS: FONACOT y
  préstamos con su saldo y su abono por periodo, y la pensión alimenticia
  separando la de cuota fija de la de porcentaje —esta última se calcula sobre
  el neto de cada periodo, así que sumarla aquí sería inventar un número—.
- **Seleccionar todos para timbrar**, en el icono del sello del encabezado.
  "Todos" son los que NO tienen folio: uno ya timbrado no se vuelve a mandar.
- **El pie de la prenómina**, desahogado. Gravado, exento y subsidio eran parte
  de un renglón corrido junto a tres consejos de uso; ahora son tres cifras con
  su rótulo, y los consejos son pistas cortas aparte.

*Verificado:* 11 comprobaciones nuevas de participantes —incluida que un id de
otra empresa no se cuele—, 170 en total de nómina y las 115 unitarias.

---

## 2026-08-18 — La prenómina acumulada por trabajador

Pedir "de la semana 32 a la 34" y recibir **tres renglones de cada quien**
obliga a sumar a mano lo que el reporte ya sabe. El detalle por periodo estaba
bien —y sigue estando, a un clic—, pero no es lo que se ocupa cuando se cuadra
contra el banco o se revisa en la junta.

Ahora la prenómina abre **acumulada**: un renglón por trabajador con sus
periodos sumados, y un interruptor **Acumulado / Detalle** cuando el rango
abarca más de uno. Baja igual a Excel, con su columna PERIODOS y el título
diciendo de qué modo salió.

**Lo que acumular esconde, y por eso va marcado.** Si a alguien le falta una
semana —un alta a media quincena, una baja, una ausencia—, su acumulado sale
más chico y *parece* correcto. El renglón trae el conteo de periodos y se marca
en ámbar a quien no los trae todos, con un aviso arriba para que no dependa de
que alguien vea la marca.

Se agrupa por `num_empleado`, `nombre` y `rfc`, no sólo por el número: el
número es un dato capturado, y si dos personas compartieran uno, agrupar por él
solo las fundiría en un renglón sin que nadie lo notara.

*Verificado:* que cada trabajador sume **campo por campo** lo de sus recibos,
que el gran total sea idéntico por los dos caminos —si cambiara, uno de los dos
reportes estaría mintiendo— y que a quien le falta un periodo se le marque.
29 comprobaciones de reportes, 25 de estilo, 115 unitarias.

---

## 2026-08-18 — El formato de la casa en todos los reportes, y la cuota patronal

### 1 · Los reportes salían en blanco y negro
La prenómina ya usaba el formato "Lista de Raya" —el que la gente sabe leer— y
los cuatro reportes salían con la hoja pelona de SheetJS. Se leyeron las celdas
del archivo que entregó Antonio (`FORMATO A USAR PARA PRENOMINA.xlsx`) una por
una —fondos, tipografía, tamaños y formato de número— y se pusieron en un solo
lugar: `estilo-excel.ts`. Los colores no son adorno: en una tabla de veinte
columnas separan de un vistazo lo que entra, lo que se descuenta y el neto.

**Y el detalle que casi cuesta el trabajo dos veces:** SheetJS en su versión
libre *acepta* los estilos, no marca error y los **tira al guardar**. La hoja
salía perfecta en datos y en blanco y negro. Por eso se cambió a **ExcelJS** y
por eso `probar-estilo-reportes.ts` vuelve a **abrir** el archivo generado y
comprueba el color celda por celda: un estilo que se ignora en silencio no lo
detecta ningún `tsc`.

### 2 · La cuota patronal, para provisionar
El reporte del IMSS traía sólo la cuota **obrera** —la que se le retiene al
trabajador— y decía que la patronal "no la calcula este sistema". Contabilidad
provisionaba a ojo. Ahora se calcula rama por rama, que es como se captura la
provisión: una cuenta por rama y no un solo importe.

  Cuota fija (106-I) · Excedente de 3 UMA (106-II) · Prestaciones en dinero
  (107) · Pensionados (25) · Invalidez y vida (147) · Riesgos de trabajo
  (71-73) · Guarderías (211) · Retiro (168-I) · Cesantía y vejez (168-II)
  · INFONAVIT 5%

Tres decisiones que valen más que el código:

- **Cesantía y vejez no es una tasa: es una escala.** Depende de cuántas UMA
  gana cada quien y **sube cada año hasta 2030** por la reforma de pensiones
  (Art. Décimo Noveno Transitorio, DOF 16/12/2020). 2026 es el cuarto escalón:
  3.150% al mínimo, 7.513% arriba de 4 UMA. Está en tabla, con su fuente.
- **Sin prima de riesgo capturada, esa rama va en CERO y se avisa.** No se
  inventa una prima "típica": la autoriza el IMSS con la siniestralidad de
  *esta* empresa. Una provisión corta a sabiendas es mejor que una corta sin
  saberlo.
- **Quien está exento de cuota obrera SÍ genera patronal.** El Art. 36 LSS no
  perdona la cuota: se la **traslada al patrón**. Por eso esa columna nunca
  dice "exento".

Y va dicho en la pantalla y en el Excel: **es una estimación**. El IMSS liquida
con SUS registros y SU prima autorizada. Lo que se paga es lo que emita el SUA.

*Verificado:* 23 comprobaciones de estilo leyendo los archivos de vuelta, 22 de
reportes —incluidas las que checan que las nueve ramas sumen el total y que
IMSS + INFONAVIT sea el total a provisionar—, 127 de nómina en total y las 115
unitarias.

---

## 2026-08-13 — Seis correcciones: moneda, saldo, complemento, 69-B, filas y contrato

### 1 · El importe con letra decía "M.N." en euros
Había **dos** copias de `montoEnLetra`: una en `pdf.service` (facturas) y otra en
`pdf-helpers` (notas de crédito y complementos de pago). Al corregir el sufijo de
moneda se arregló una sola, así que las facturas en euros quedaron bien y los
complementos siguieron diciendo "M.N.". Ahora hay **una**, en `pdf-helpers`, que
usan los tres; se borraron 76 líneas duplicadas. *Una función duplicada no se
arregla dos veces: se arregla una y se olvida la otra.*

### 2 · El saldo del cliente no se actualizaba
El listado leía `customers.balance`, columna que sólo cambia si alguien llama
`updateCustomerBalance()`. Basta un pago o una nota de crédito que no la llame
para que muestre un saldo viejo. Ahora se **calcula** en la consulta, restando
pagos (desde `payment_invoices`) y notas de crédito timbradas. Se aliasa como
`saldo_calculado` y no como `balance`, porque `c.*` ya trae la columna vieja y
dos columnas con el mismo nombre dejan al driver decidir cuál gana.

**Verificado con datos reales**: la columna decía 14,566.00 y el saldo real era
14,616.00.

### 3 · El complemento de pago con varias facturas reportaba una
El XML timbrado ya declaraba todos los `DoctoRelacionado`; el **PDF** leía
`payments.invoice_id` —una sola— y se imprimía como si el depósito cubriera una
factura. El comprobante estaba bien y el papel mentía: el cliente no podía
cuadrar su estado de cuenta con lo que recibió.

Ahora el PDF lee `payment_invoices` y pinta una fila por documento, con renglón
de total cuando son varias. Los saldos y la parcialidad se toman **tal como se
timbraron**, no se recalculan: hacerlo hoy daría cifras distintas a las del XML
que el cliente ya tiene.

**Verificado** generando el PDF de verdad y leyendo su texto: con dos facturas
aparecen los dos folios, el renglón "2 facturas" y la suma de importes.

### 4 · Tercera pestaña: listas del 69-B del CFF
Padrón nacional en `sat_69b` (global, no por empresa: el mismo RFC está en la
lista para todos) y bitácora de cargas, para que "la lista está al día" sea una
fecha y no una creencia.

**Las cuatro situaciones no significan lo mismo** y la pantalla las separa:
DEFINITIVO quita efectos fiscales a los comprobantes —30 días para corregir o
acreditar materialidad—; PRESUNTO sigue en plazo de aclarar; DESVIRTUADO y
SENTENCIA FAVORABLE ya salieron. Pintar todo de rojo "por si acaso" habría hecho
inservible la pantalla.

**La lista se carga, no se adivina**: del archivo que publica el SAT. Las
columnas se localizan por NOMBRE de encabezado y no por posición —el SAT ha
cambiado el orden entre publicaciones y un importador atado a la posición carga
los datos corridos sin avisar—. Se lee en latin1 porque el SAT publica en
Windows-1252 y los acentos llegaban con rombos.

El cruce muestra cuánto se ha operado con cada uno: saber que un proveedor está
en la lista no dice si el problema son mil pesos o un millón.

**Verificado** con un archivo que imita el real —títulos antes del encabezado,
nombres con comas entre comillas, situaciones escritas de varias formas y
renglones basura—: 4 válidos, 3 ignorados, el nombre con coma íntegro,
reimportar no duplica, el cruce encuentra al tercero sembrado, y un archivo
ajeno se rechaza con su motivo.

### 5 · Filas más delgadas
`py-4`/`py-3` → `py-2` en las celdas de Facturas, Notas de Crédito, Complementos
y Productos. Sólo dentro de `<td>`/`<th>`: los mensajes de "no hay registros"
conservan su altura, porque un aviso centrado en un renglón delgado se ve como
un error de maquetación.

### 6 · El contrato, sólo para el ADMIN
El menú ya lo escondía, pero esconder no es impedir: cualquiera llegaba
tecleando `/contract`. Firmarlo ya estaba cerrado en el backend
(`requireCompanyAdmin`); ahora también verlo. Se reutilizó el guard
`CompanyAdminRoute` que ya existía para Equipo — al escribir uno nuevo me di
cuenta de que estaba duplicando el que ya había.

Los puntos 1, 5 y 6 se aplicaron también a GDM Facturación.

---

## 2026-08-12 (tarde) — Control de edición: el segundo ya no borra al primero

### Contexto
La presencia (2026-08-11e) avisa que alguien más tiene el documento abierto.
Sirve para que se pongan de acuerdo, pero es un letrero: si los dos guardan, el
segundo sigue pisando al primero y nadie se entera. **Avisar del riesgo no es lo
mismo que impedir el daño.**

### Cómo funciona
Cada documento lleva un contador. El formulario lo recibe al abrirlo y lo
devuelve al guardar; si ya no coincide, alguien guardó en medio y el guardado se
rechaza con un 409 en vez de sobrescribir.

**El contador se sube y se compara en la MISMA sentencia**
(`UPDATE … SET edicion = edicion + 1 WHERE id = $1 AND edicion = $2`). Hacerlo
en dos pasos —leer, comparar, escribir— dejaría una rendija entre la lectura y
la escritura por la que se cuela justo lo que se quiere evitar.

**Y va dentro de la transacción del guardado.** Si el UPDATE de los datos falla
después, el contador vuelve atrás con él; un contador que sube por un guardado
que no ocurrió obligaría a recargar sin motivo.

### Decisiones

**Se llama `edicion`, no `version`.** `carta_porte.version` ya existe y guarda
"3.1", la versión del complemento del SAT. Reusar el nombre habría mezclado dos
cosas sin relación, y un día alguien habría incrementado la versión del
complemento creyendo que llevaba la cuenta de las ediciones.

**Arranca en 1, no en 0.** Un contador en cero se confunde con "no tiene
contador" en cuanto pasa por un JSON o un COALESCE.

**Sin número no se compara.** Los procesos internos —el importador de XML dando
de alta un cliente, el cierre del POS— no vienen de un formulario y no tienen
nada que devolver. Exigírselo sólo los rompería sin proteger a nadie: la
protección es para la edición humana, que es donde alguien pierde media hora.

**La Carta Porte lleva el contador de la FACTURA.** Guardarla es un reemplazo
total —se borra y se inserta de nuevo—, así que el renglón cambia de id en cada
guardado y no hay nada estable a lo que colgarle un contador. La factura sí es
estable, y además es el documento del que la Carta Porte forma parte.

**Documento borrado ≠ conflicto.** Cuando el UPDATE no toca nada se relee para
distinguir: decirle "hubo un conflicto" a quien abrió un documento que alguien
borró lo mandaría a buscar un choque que nunca pasó.

### Dónde quedó cableado
Clientes, productos y Carta Porte. La columna ya existe también en `invoices` y
`purchase_orders`, así que extenderlo a esas pantallas es cablear el parámetro,
no volver a diseñarlo.

### Verificación
Seis casos contra Postgres local: guardar con el número correcto sube el
contador; guardar con uno viejo se rechaza **y los datos del primero quedan
intactos**; tras recargar, el mismo guardado sí entra; sin número guarda (proceso
interno); **dos guardados simultáneos con el mismo número → uno gana, el otro
recibe el aviso**; y un documento borrado responde "no encontrado".

### Hallazgo al pasar
En el formulario de Carta Porte, el encabezado leía `invoice.folio` sobre la
respuesta envuelta de la API, así que el folio nunca se mostraba y siempre caía
al respaldo de mostrar los primeros ocho caracteres del id. Corregido.

---

## 2026-08-12 — Motor de descarga masiva del SAT (sólo NEXO)

Base: `DESCARGA_MASIVA_SAT_Y_SERVICIOS.md`. Va **sólo en NEXO** por decisión de
Antonio: facturación ya quedó funcional con lo que tiene, y NEXO es el que va a
cargar nómina y contabilidad, que es donde estos XML hacen falta.

### Qué resuelve, y por qué no bastaba Auditoría
Auditoría pregunta por comprobante: "este UUID, ¿sigue vigente?". Sirve para lo
NUESTRO, que ya está en la base. De lo que nos emitieron no sabemos ni siquiera
qué existe, y eso sólo se trae con el servicio de descarga masiva: e.firma,
lotes asíncronos, se pide, se espera, se recoge.

### Decisiones

**e.firma cifrada con llave maestra aparte (`SAT_VAULT_KEY`).** No se reutilizó
`ENCRYPTION_KEY` —la de los CSD— porque ata dos secretos de gravedad distinta:
una contraseña de sello se reemplaza pidiendo otro CSD; la llave privada de la
e.firma tiene efectos de firma autógrafa. Si falta la variable, el módulo NO
arranca: una bóveda con llave por omisión da la impresión de proteger algo.
**No existe ninguna ruta que devuelva el .cer, el .key ni la contraseña.**

**Se valida antes de mandar nada.** El SAT responde 300/305 —"revisar
identidad", "tipo de certificado"— sin distinguir entre archivo corrupto,
contraseña mala, certificado vencido y **haber subido el CSD en vez de la
e.firma**, que es el error más común porque están en la misma carpeta. Se
separan las cuatro leyendo el certificado: la e.firma declara cifrado de datos
en su uso de llave; el CSD sólo firma y no repudia.

**Sin librería de SOAP, a propósito.** Lo difícil no es el sobre sino la firma:
el SAT valida XML-DSig con canonicalización exclusiva, y las bibliotecas
genéricas re-serializan el documento —reordenan atributos, mueven espacios— y la
firma deja de cuadrar por un carácter. Construyendo la cadena a mano, lo que se
firma es exactamente lo que viaja.

**Los endpoints son configurables por variable de entorno**, como pide §24 del
documento: las URL de los ejemplos del SAT cambian.

**Partición adaptativa**: bloques de 7 días; ante el código 5003 ("pasa del
tope") el rango se parte a la mitad, hasta 4 niveles —de 7 días a ~10 horas—.
Más abajo el problema deja de ser el tamaño y se pide revisión humana en vez de
inundar al SAT con cientos de solicitudes diminutas. Cada partición lleva una
**huella** de sus parámetros: el SAT rechaza solicitudes duplicadas.

**Prioridad al recoger, no al pedir** (§8): primero los paquetes listos —vencen
a las 72 h—, luego verificar lo viejo, y sólo al final mandar solicitudes
nuevas. Crear más trabajo cuando hay paquetes por vencer es la forma más fácil
de perderlos.

**Lector de ZIP propio, con topes.** Un paquete del SAT es un ZIP simple y leer
su índice son cuarenta líneas con `zlib`; traer una dependencia nueva a
producción para eso cuesta más de lo que ahorra. Tres topes —por archivo, por
paquete y en número de archivos— revisados ANTES de descomprimir, leyendo el
tamaño declarado en el índice. Y la defensa más fuerte contra Zip Slip es que
**los XML nunca tocan el disco**: se leen a memoria y se guardan en la base.

**El cron NO viene encendido**, al revés que el de auditoría. Aquél sólo
pregunta; éste **actúa ante el SAT firmando con la e.firma de una empresa**. Un
motor que empieza a firmar solicitudes porque alguien desplegó una versión nueva
no es una comodidad, es una sorpresa. Se enciende con
`ENABLE_SAT_DESCARGA_CRON=true`.

### Verificación
Todo lo que se puede probar sin la e.firma real, contra Postgres local:

- **Bóveda**: ida y vuelta idéntica sobre datos binarios, y manipulación del
  registro detectada (falla en vez de devolver basura).
- **e.firma**: la extensión keyUsage leída del DER coincide byte a byte con lo
  que dice `openssl`; el CSD real del repo se **rechaza** con su motivo; una
  e.firma legítima se acepta; contraseña equivocada y .cer/.key de trámites
  distintos se rechazan por separado.
- **ZIP**: extrae los XML e ignora lo que no lo es; rechaza `../../../etc/...`
  y las rutas absolutas —con un ZIP malicioso fabricado a nivel de bytes,
  porque `archiver` sanea los nombres y no dejaba ejercer el guard—; y rechaza
  lo que no es un ZIP.
- **Indexado**: leyó un CFDI timbrado real de la base (tipo, emisor, receptor,
  total, moneda, fecha) y al repetirlo devolvió `false` — no duplica.
- **Particionador**: enero → 5 bloques de 7 días, con 5 huellas distintas.

### Lo que NO está verificado, y hay que saberlo
**El viaje al SAT.** Autenticación, solicitud, verificación y descarga están
implementadas conforme al documento, pero no se han ejecutado contra el servicio
real: eso exige la e.firma de la empresa, que no está cargada. La primera
corrida de verdad puede tropezar con detalles del sobre o con endpoints que
cambiaron, y para eso el sistema guarda el código y el mensaje del SAT en cada
partición.

---

## 2026-08-11 (noche, 4) — El estado de la ubicación se puede corregir

### El error que se reportó
Una ubicación de destino con **país USA y código postal 92231** —Calexico,
California— aparecía en **Veracruz**, con su "Clave SAT: VER" en verde, y el
campo Estado no dejaba cambiarse. Dos fallas encadenadas:

**1. El código postal se leía siempre con la tabla mexicana.** En México el 92
es Veracruz; en Estados Unidos el 92231 es California. `CPGeoBlock` llamaba a
`/carta-porte/cp/:cp` sin mirar el país de la ubicación, así que un domicilio
extranjero se resolvía como si fuera nacional. El dato no sólo estaba mal:
estaba mal **con aire de autoridad**, porque venía con la clave del SAT al lado.

**2. El campo era de sólo lectura.** En cuanto el CP resolvía un estado, el
input pasaba a `readOnly` "porque ya estaba inferido". Pero un CP se teclea mal,
o llega de una plantilla vieja, y entonces no había forma de corregirlo salvo
borrar la ubicación completa y capturarla otra vez. **Un dato deducido es una
propuesta, no una verdad**: se propone y se deja tocar.

### Lo que se cambió
- **Estado siempre editable**, y ahora es un combo con los estados del país:
  32 mexicanos, 52 de la Unión Americana, 13 provincias canadienses. Se elige
  por nombre y la clave del SAT viaja sola al XML — antes había que saberse que
  Texas es TX.
- **El CP se lee con la tabla del país**: México por el catálogo del SAT
  (colonias, municipio, localidad); el resto por los rangos de prefijo de
  `sat_cp_zip_estado`. 92231 con país USA ahora da **California**.
- **El autocompletado ya no pisa lo capturado**: sólo rellena el estado cuando
  está vacío. Antes se reescribía en cada resolución, que es la otra mitad de
  por qué no se podía corregir.
- **País pasa a ser combo.** Es lo que decide con qué catálogo se lee el código
  postal; tecleado a mano, un "EUA" en vez de "USA" dejaba la ubicación sin
  estados que elegir y sin ninguna explicación. Cambiar de país limpia el estado.
- El código postal admite letras y espacio fuera de México, y el rótulo
  "Municipio" se vuelve "Ciudad": el nodo del XML es el mismo, pero nadie en
  Laredo captura un municipio.

### Verificación
Contra la base: 92231 con país USA → **CA / California**; el mismo 92231 con
país MEX sigue dando **VER / Veracruz**, así que la ruta nacional quedó intacta.
Catálogos completos: MEX 32, USA 52, CAN 13.

Aplicado en **los dos productos**. El archivo no se copió: la versión de
facturación tiene el filtro de permisos SCT por modalidad y la de NEXO tiene el
aviso de concurrencia, así que el bloque se trasplantó y el resto se dejó como
estaba en cada uno.

---

## 2026-08-11 (noche, 3) — Concurrencia visible y mensajería interna

### #15 · Dos personas en la misma pantalla

**Lo primero fue comprobar, no construir.** Nada impedía ya que dos personas
trabajaran en el mismo módulo: los `FOR UPDATE` que hay viven dentro de
transacciones de milisegundos —descontar existencias, marcar un pago—, no
mientras alguien tiene un formulario abierto. No había ningún candado que
quitar.

El problema real era otro: dos personas abren la misma Carta Porte, cada una
captura veinte minutos y la segunda en guardar borra el trabajo de la primera
sin que ninguna se entere. **El daño no lo hace la concurrencia, lo hace no
verla.**

**Aviso, no candado.** Nueva tabla `presencia_edicion` con latido: cada pantalla
avisa que está abierta cada 30 segundos y caduca a los 90 sin latir —nadie
cierra sesión con el botón, se cierra la laptop—. Un candado real congelaría el
documento de quien se fue a comer, y acabaría necesitando un botón de "forzar"
que devuelve el problema al inicio.

`entro_at` define quién llegó primero y **no se toca al recargar**: si se
actualizara, la prioridad sería de quien más le da F5.

El nombre del remitente se resuelve dentro del mismo INSERT contra `users`,
porque el JWT sólo trae correo y el aviso tiene que decir "Antonio Bernal", no
"admin@gdmfac2.local" — y hacerlo con un SELECT aparte costaría una consulta
extra en cada latido de cada pantalla abierta.

Cableado en el formulario de Carta Porte (media hora de captura que otro puede
pisar) y en el detalle de órdenes de compra (uno aprueba mientras el otro
recibe).

**Verificación**: seis pruebas, todas correctas — los dos entran sin bloqueo,
cada uno ve al otro por su nombre, tres recargas del segundo no le quitan la
prioridad al primero, un latido viejo lo hace desaparecer, salir libera de
inmediato, y dos escrituras simultáneas al mismo registro terminan las dos sin
error de base: gana la última. **Eso último es exactamente lo que el aviso
advierte antes de que ocurra** — y es la limitación honesta de esta entrega: se
avisa, no se impide.

### #16 · Mensajería interna

**El análisis previo que se pidió.** `users` ya tiene todo: correo, nombre,
`company_id`, grupo y si está activo. El "mismo dominio" es, en los datos, el
mismo `company_id` — el alta hace que los usuarios de una empresa compartan
dominio porque el cajero hereda el de quien lo dio de alta. Filtrar por el texto
del correo dejaría fuera al contador externo que entra con su Gmail, que es
justo alguien a quien hay que poder mandarle un recado. La frontera es la
empresa, que además es la que ya respeta todo el sistema.

**No es chat ni correo**: sin adjuntos, sin grupos, sin borradores. Es el recado
que hoy se grita entre el almacén y la oficina o se manda por WhatsApp y se
pierde. Cada pieza extra trae su propia pantalla y su propia forma de fallar, y
ninguna hace que el recado llegue mejor.

El remitente se **congela** en el renglón (`de_nombre`, `de_email`): si esa
persona se da de baja, el mensaje sigue diciendo quién lo mandó, que es cuando
más falta hace saberlo.

`leido_at` se escribe **una sola vez** (`WHERE leido_at IS NULL`): volver a abrir
el mensaje no mueve la hora, que es el dato que alguien va a reclamar. Y se
marca al ABRIRLO, no al verlo en la lista — donde sólo se ve el asunto.

Está disponible para todos los grupos, incluido PUNTO_VENTA: "se acabó el rollo
de la impresora" tiene que poder salir de la caja. El contador del menú se
refresca cada minuto y al volver a la pestaña; no hay websocket, porque un
recado interno no es una notificación de chat.

**Verificación**: seis pruebas — enviar y recibir con el nombre congelado, el
contador, la hora de lectura que no se mueve al releer, y los tres rechazos que
importan: a otra empresa, a uno mismo, y mensaje vacío.

---

## 2026-08-11 (noche, 2) — Destinos internacionales: el ZIP dice el estado

### Contexto
En un domicilio mexicano basta teclear el CP y salen colonia, municipio y
estado. En uno de Laredo había que saberse que Texas es TX y teclearlo en un
campo de tres letras que estaba hasta abajo del formulario, junto a
"Referencia". Quien equivoca esa clave timbra un CFDI con un domicilio que no
existe.

### Decisiones

**Rangos de prefijo, no la tabla completa de ZIPs.** Los ~41,000 códigos
postales de Estados Unidos cambian cada mes; para saber el ESTADO basta el
prefijo, porque la USPS asigna los bloques por estado y esa asignación lleva
décadas estable. 63 renglones en vez de 41,000, sin mantenimiento.

**No se resuelve la ciudad, y se dice.** Saber que 78045 es Texas sale del
prefijo; saber que es Laredo exige la tabla completa. La pantalla lo anuncia
—"la ciudad se captura a mano"— en vez de dejar el campo vacío como si se
hubiera olvidado.

**Canadá entra incompleto a propósito.** La primera letra identifica la
provincia, salvo la X, que se reparte entre Territorios del Noroeste y Nunavut.
No se siembra: un autocompletado que acierta la mitad de las veces es peor que
ninguno, porque nadie revisa lo que el sistema ya llenó.

**El país subió al principio del bloque.** Estaba al final, y con él ahí quien
mandaba a Laredo llenaba el domicilio como si fuera mexicano; al llegar abajo ya
no había nada que corregir. Ahora es lo primero y cambia la forma del bloque:
con MEX, colonias del SAT; con cualquier otro, código postal alfanumérico,
estado en combo del país y ciudad libre. Cambiar de país limpia estado y
colonia — una clave mexicana en un domicilio de Texas es justo lo que el PAC
rechaza.

**El autocompletado no pisa lo capturado**: si alguien ya eligió el estado a
mano, la respuesta del resolvedor no lo sobreescribe.

`cp_lugares.codigo_postal` se ensanchó a 12 caracteres: 'SW1A 1AA' y 'K1A 0B1'
llevan letras y espacio.

### Verificación
18 casos contra la base, todos correctos: Laredo→TX, Beverly Hills→CA, el ZIP
00501 que empieza en cero→NY, Austin 73301→TX (la excepción dentro del bloque de
Oklahoma) contra Oklahoma City 73101→OK, El Paso 885→TX, Ottawa con espacio→ON,
Montreal con guion→QC; y los tres casos donde debe callar: correo militar,
Canadá con X y un país sin tabla.

### Hallazgo al portar
GDM Facturación filtra los permisos SCT por modalidad (backend y pickers) y NEXO
**no**: allá el selector de una Carta Porte marítima ofrece también los permisos
de autotransporte federal, y elegir uno produce un CFDI que el SAT rechaza. No
se tocó en esta entrega —es otro cambio— pero queda anotado.

---

## 2026-08-11 (noche) — Auditoría: lo que el SAT dice de nuestros comprobantes

### Contexto
Timbrar dejaba el CFDI marcado como timbrado aquí dentro, y ahí terminaba la
historia. Lo que pasara después en el SAT —una cancelación que solicitó el
receptor, un plazo vencido, un comprobante que allá está cancelado y aquí se
sigue cobrando— se descubría en la revisión anual, con el contador enfrente.

### Qué servicio se usa, y por qué ése
El `ConsultaCFDIService` del SAT: público, sin e.firma, sin cuota conocida.
Necesita RFC emisor, RFC receptor, total, UUID y los últimos ocho caracteres del
sello — que se sacan del `xml_content` timbrado. Es exactamente la pregunta que
hay que hacer y no obliga a custodiar la llave privada de nadie.

El motor de descarga masiva de `DESCARGA_MASIVA_SAT_Y_SERVICIOS.md` resuelve
otra cosa: traerse los XML que NOS emitieron. Eso sí necesita e.firma, cola de
paquetes, partición adaptativa y bóveda de credenciales. Se construye aparte;
mezclarlo habría metido el manejo de llaves privadas en una tarea que no lo
necesita.

### Decisiones

**Una tabla `auditoria_cfdi`, no columnas en cada tabla.** Se auditan tres
documentos —facturas, notas de crédito y complementos— y mañana los XML
recibidos. El comprobante se identifica por su UUID, que es como lo identifica
el SAT. Guarda el ÚLTIMO estado, no el histórico: un CFDI cambia de estado dos o
tres veces en su vida, y 200 revisiones idénticas por comprobante harían lenta
la única consulta que importa, "¿qué está mal hoy?".

**El cron corre a diario y toma los de más de 72 h.** Un cron de calendario
"cada 3 días" se desfasa en los meses de 31 y, si el servidor está caído ese
día, la revisión se pierde tres días. Así cada CFDI lleva su propio reloj, la
carga se reparte y un día perdido se recupera solo. A las 04:00: el servicio del
SAT es compartido con todo el país y de madrugada responde.

**Viene encendido, al revés que los demás crones.** Los otros son opt-in porque
mueven datos; éste sólo pregunta y anota. Apagado por omisión, la auditoría no
correría hasta que alguien recordara encender una variable, y la única señal
sería una pantalla en ceros idéntica a "todo está bien".

**Nunca escribe sobre el documento.** Si el SAT dice "Cancelado" y aquí está
vigente, se marca la DISCREPANCIA; no se cancela la factura. Cancelar mueve
inventario, saldos y CFDI relacionados: es decisión de alguien, no de un proceso
de madrugada.

**"No Encontrado" no es discrepancia.** El SAT tarda en publicar lo recién
timbrado y un CFDI de pruebas nunca aparecerá. En rojo llenaría la pantalla de
alarmas vacías y enterraría las dos que sí importan; se cuenta en su propia
columna del resumen.

**Complemento de pago con total 0.00.** El Anexo 20 obliga a que un tipo P lleve
Total en cero y el SAT compara contra eso; mandar el importe pagado devuelve "no
encontrado" y parece un CFDI perdido cuando sólo está mal la pregunta.

**Menú Auditoría** en la barra lateral (🛡️), visible para ADMIN_ALL y TESORERIA.
Es la casa del módulo: ahí vivirá la verificación de proveedores contra las
listas del 69-B del CFF. La respuesta `ValidacionEFOS` del SAT ya se guarda y la
pantalla avisa cuando es distinta de 100.

### Verificación
Contra el servicio real del SAT con los 5 comprobantes de GHC1707275Y0 (3
facturas, 1 nota de crédito, 1 complemento): las 5 consultas SOAP salieron y se
guardaron, el resumen pasó de 0 a 5 revisados, y la segunda corrida en modo
"sólo pendientes" devolvió 0 revisados — la ventana de 72 horas se respeta. Los
5 volvieron "No Encontrado" porque son timbres de sandbox: el SAT real no los
conoce, que es la respuesta correcta.

En GDM Facturación se portó el módulo completo y se comprobó columna por columna
que las cinco tablas que consulta la auditoría existen con esos nombres; ese
checkout no tiene base local, así que ahí la verificación fue de esquema y
compilación, no de ejecución.

### Pendiente que deja abierto
La descarga masiva (XML recibidos de proveedores) y con ella la pantalla de
comprobantes recibidos del mes. Es el motor completo del documento: e.firma,
particionador adaptativo, cola de paquetes y descompresión segura.

---

## 2026-08-11 (tarde) — Remesas de pago: la lista del viernes para el lunes

### Contexto
Tesorería sabía qué se debe y cuándo vence, pero no la decisión intermedia: de
todo lo que se debe, esto es lo que se paga el lunes. Esa decisión se toma el
viernes, se autoriza, se imprime y se ejecuta — y vivía en una hoja de cálculo
aparte o en la cabeza de quien paga.

### Decisiones

**Tabla `payment_runs` + `supplier_payments_schedule.payment_run_id`.** No bastaba
con mover `due_date`: el vencimiento es del proveedor, pactado con sus días de
crédito; la fecha en que decidimos pagar es nuestra y suele ser otra. Meterlas en
la misma columna borraría el vencimiento real y con él la posibilidad de saber
qué se pagó tarde. Y una etiqueta de fecha por renglón no puede llevar quién
autorizó ni impedir que se agreguen facturas después de firmada.

**Una factura, una remesa.** Al agregar se verifica que el renglón no esté ya en
otra corrida viva. Sin ese candado la misma factura entra en la lista del lunes
y en la del martes, y se paga dos veces — el error más caro de este módulo. El
filtro `sinRemesa` de la pantalla contempla que una remesa cancelada suelta sus
facturas pero deja el apuntador puesto, así que no basta con `IS NULL`.

**Autorizar es requisito para pagar.** La corrida se arma un día y se ejecuta
otro; ese paso intermedio es donde alguien la revisa. Permitir "pagar" un
borrador convertiría la autorización en un adorno. Autorizada, ya no admite
altas ni bajas de renglones.

**Cancelar una remesa NO cancela las deudas**: las suelta y vuelven a estar
disponibles para la siguiente corrida. `ON DELETE SET NULL` en la FK por lo
mismo — perder la deuda porque se canceló la lista sería el peor error posible.

**El reporte se imprime en ventana aparte**, agrupado por proveedor y con banco,
CLABE y beneficiario, más renglones de firma "Elaboró / Autorizó". Sin los datos
bancarios la lista no sirve para transferir y alguien tendría que ir a buscarlos
proveedor por proveedor.

Pagar la remesa marca PAID todas sus facturas y libera la línea de crédito de
cada proveedor con `GREATEST(credit_used - amount, 0)`, en una sola transacción
— la misma regla del pago individual.

### Verificación
Ciclo completo contra Postgres local: armar con 3 facturas de 2 proveedores
($4,000); segunda remesa rechaza las 3 con "Ya está en otra remesa"; las
pendientes sin programar dejan de listarlas; pagar sin autorizar se rechaza;
autorizada no deja quitar renglones; pagar deja las 3 en PAID y devuelve
`credit_used` a su valor original; cancelar una remesa vacía no rompe nada.

De paso salió un `42P08` (`$1` deducido como varchar y como text en el mismo
UPDATE) — el mismo choque de tipos que ya se había resuelto en el ciclo de
órdenes de compra; se corrigió con `$1::varchar` en cada aparición.

---

## 2026-08-11 — La orden de compra cierra el círculo: factura, deuda y archivo

### Contexto
Recibir mercancía de una orden de compra sólo movía existencias. La deuda con
el proveedor no nacía en ningún lado: quien pagaba se enteraba cuando llegaba
la factura por correo. Las compras por XML sí generaban su cuenta por pagar
desde el día uno — era la misma compra tratada distinto según por dónde entró.

Además, el proveedor de la orden era inamovible (el que propuso el análisis de
mínimos), la recepción rechazaba cualquier pieza de más, y las órdenes surtidas
se quedaban en la lista de pendientes para siempre.

### Decisiones

**1. El proveedor sugerido pasa a ser un combo.** `PUT /purchase-orders/:id/supplier`.
El análisis propone el del último precio de compra, pero ese puede no tener
existencia o haber subido. Se puede cambiar hasta RECEIVED_PARTIAL — el cambio
a media entrega ocurre. En orden surtida o cancelada se bloquea: ahí el
proveedor ya es parte de la deuda generada.

**2. Al recibir se captura la factura y nace el pasivo.** Dos columnas nuevas en
`supplier_payments_schedule` (`invoice_number`, `purchase_order_id`) — la misma
tabla que ya usan el XML y el alta manual, no una nueva: tesorería ya la lista,
la marca pagada y libera línea de crédito. El vencimiento sale de
`customers.credit_days` contados desde la fecha de la factura, igual que en el
XML. Sin folio de factura la mercancía entra igual, pero se pide confirmación
explícita: la remisión que llega antes que la factura es un caso legítimo, un
descuido no.

**3. Índice único parcial contra la deuda duplicada.**
`(company_id, supplier_id, UPPER(invoice_number)) WHERE status <> 'CANCELLED'`.
El caso real no es el fraude sino el doble clic, y la recepción en dos partidas
amparadas por una sola factura: la segunda entrega mueve existencias pero no
vuelve a deber. En `UPPER` porque "A-123" y "a-123" son la misma factura.

**4. Se admite recibir más de lo pedido.** Antes lanzaba ConflictError. La caja
completa llega aunque se hayan pedido 47 piezas; negarse a registrarla no la
devuelve, sólo obliga a meterla por ajuste manual y ahí se pierde de qué compra
vino y a qué costo. El excedente queda anotado en el kardex y se devuelve a la
pantalla para que quien recibe lo vea.

**4-bis. La factura que llega DESPUÉS.** `POST /purchase-orders/:id/invoice`.
Lo normal es que el camión traiga la remisión, se reciba para que el almacén
pueda vender, y la factura aparezca tres días más tarde — y quedaban órdenes
surtidas sin deuda, con el proveedor mostrando línea de crédito libre como si
no se le debiera nada. Ahora se captura desde la misma orden, con botón
**Registrar factura**, y no vuelve a mover existencias: la mercancía ya entró.
Si la orden se cerró sin proveedor, ahí mismo se elige (es llenar un dato que
faltaba, no reescribir historia: si ya tenía uno, se le debe a ese). El detalle
de la orden lista las facturas ya registradas con su estado en tesorería, para
que nadie la capture dos veces "por si acaso".

La generación del pasivo quedó extraída en `generarDeudaProveedor()`: nace por
dos caminos y tenerlo duplicado garantizaba que un día uno de los dos dejara de
consumir la línea de crédito o de respetar los días de vencimiento.

**5. La orden surtida se archiva, no se borra.** La lista trae por omisión sólo
las vivas (`status NOT IN ('RECEIVED','CANCELLED')`), con casilla para ver las
cerradas. Borrarlas perdería el historial de a quién se le compró y con qué
factura. En pantalla RECEIVED se llama **Surtida**.

### Verificación
Prueba directa contra Postgres local con una orden creada al vuelo: recibir 13
de 10 pedidas dejó `stock +13`, `status RECEIVED`, deuda de $1,508 y un
excedente reportado; repetir la misma factura en minúsculas devolvió
`yaExistia: true` con **una sola** fila en tesorería; el cambio de proveedor
funcionó y la orden cerrada lo rechazó. `tsc --noEmit` limpio en los dos lados.

**6. El IVA se calcula, no se advierte.** Primera versión: el campo pedía el
total con impuestos y avisaba que el costo de la mercancía no los trae. Un
aviso no es un cálculo — quien recibe con prisa deja el campo vacío y el pago
queda 16% corto. Ahora se captura el **subtotal** (propuesto con el costo de lo
recibido) y se elige la tasa entre **16%, 8% y 0%**; el total sale solo y se
muestra desglosado antes de guardar.

Las tres cifras se guardan (`subtotal`, `tax_rate`, `amount`) porque el IVA de
compras es acreditable: reconstruirlo dividiendo totales entre 1.16 falla en
cuanto una factura viene al 8% de frontera. La lista de tasas es cerrada en dos
lugares explícitos —`TASAS_IVA` y un CHECK en la tabla—: con campo libre alguien
captura 15 o 1.6 y el pago sale mal sin que nada lo detecte. Una tasa fuera de
lista se rechaza en vez de convertirse calladamente en 16.

### Consecuencia
Tesorería ve la deuda el día que entra la mercancía, no cuando alguien la
captura, y por el importe que el proveedor va a cobrar de verdad.

---

## 2026-07-27 (mañana) — Iconos vectoriales en el manual de usuario

### Contexto
El manual mostraba `[casa]`, `[recibo]`, `[camión]` — texto entre corchetes en
lugar de iconos.

### Causa
PDFKit no puede incrustar **Segoe UI Emoji**: es una fuente COLR/CPAL, con los
glifos a color, y fontkit falla al decodificarla
(`TypeError: glyph._decode is not a function`). Se comprobó antes de buscar
alternativa, no se supuso.

### Solución
Dibujarlos con primitivas de PDFKit. Nuevo `scripts/manual-icons.js` con 22
iconos line-art de trazo 1.5, equivalentes a los que el usuario ve en pantalla
y con el mismo color de acento, para que los reconozca por forma y color.
`table()` acepta ahora celdas `{ icon, color }` además de texto.

Se aplicó a las cuatro tablas de referencia: 9 módulos del menú, 11 botones de
acción de facturas, 5 catálogos de Carta Porte y 5 botones de plantilla.

### Consecuencia
El PDF creció 3 KB (155 → 158 KB) porque son trazos vectoriales, no imágenes,
y escalan sin pixelarse. Commit `8ca5352`.

---

## 2026-07-27 (noche) — Puntos de entrada/salida por modalidad y servicio de tipos de cambio

### 1. El punto por donde cruza la mercancía depende del medio

El campo se llamó `cruce_fronterizo` porque nació pensando solo en camiones.
Pero un barco sale por un puerto y un avión por un aeropuerto:

| Medio | Punto | De dónde sale |
|---|---|---|
| 01 Autotransporte | Cruce carretero | `cp_cruce_fronterizo` (8, catálogo propio) |
| 04 Ferroviario | El mismo cruce carretero | el tren cruza por Nuevo Laredo igual que el camión |
| 02 Marítimo | Puerto | `sat_cp_estaciones` — 123 |
| 03 Aéreo | Aeropuerto | `sat_cp_estaciones` — 2 346 |

Los puertos y aeropuertos ya estaban sembrados desde el seed del SAT; solo
faltaba consultarlos con el filtro correcto. `cruce_fronterizo` pasó de
VARCHAR(10) a 16 porque las claves ferroviarias llegan a 12 caracteres.

También se expusieron `TipoEstacion`, `NumEstacion` y `NombreEstacion` en cada
Ubicación cuando el medio no es autotransporte: eso es lo que realmente viaja
en el XML, y el puerto de origen no es el mismo que el de destino, por eso va
por ubicación y no en el encabezado. Con 2 346 aeropuertos un desplegable es
inservible, así que se usa buscador con typeahead.

### Bug de búsqueda: los acentos

Buscar "lazaro" no encontraba **Lázaro Cárdenas**, ni "juarez" a Ciudad Juárez.
Medio catálogo del SAT trae acentos y nadie los teclea. Se resolvió con
`translate()` en lugar de la extensión `unaccent`, porque `CREATE EXTENSION`
puede no estar permitido en el Postgres administrado de Render y `translate()`
es SQL estándar. Aplica a los tres buscadores de catálogo.

---

### 2. Servicio central de tipos de cambio

Base: `TIPOS_CAMBIO_BANXICO.MD` (HCGM Advisors v1.0). Monedas: MXN, USD, EUR, GBP.

**Qué valor se guarda.** El del DOF, que es lo que el Art. 20 del CFF pide:
el FIX que Banxico determinó el día hábil ANTERIOR. Banxico publica la serie
por fecha de determinación; el servicio la desplaza al siguiente día hábil,
que es cuando ese valor rige. Se guardan las dos fechas para que una auditoría
pueda rehacer el cálculo sin adivinar cuál se usó.

**Lo facturado contra lo pagado.** Éste era el hueco real: `payments` tenía
`currency` pero no `exchange_rate`, así que no había con qué comparar. Ahora
el tipo de cambio se congela en dos momentos distintos:

```
invoices.exchange_rate  → el del día que se timbró (nunca se recalcula)
payments.exchange_rate  → el del día que entró el dinero
```

Se facturan 1 000 USD a 17.50 → 17 500 pesos. Cobran 15 días después a 18.00
→ entran 18 000. Llegaron los mismos dólares pero 500 pesos más: eso es
utilidad cambiaria y queda registrado aparte. En pagos parciales se compara
solo la porción cobrada — lo que no se ha cobrado todavía no se ha valuado.
La cuenta vive en la vista `v_diferencia_cambiaria` para que el reporte, la
pantalla de factura y cualquier consulta futura den el mismo número.

**Por qué nunca bloquea la facturación.** Si Banxico no responde, el servicio
devuelve el último tipo de cambio vigente, lo marca `vigente: false` y deja la
advertencia en la bitácora. Reintenta una sola vez a los 30 minutos. Detener
una emisión porque un servicio externo está caído sería peor que emitirla con
un valor que el usuario puede corregir antes de timbrar. La captura manual es
camino de primera clase, no parche.

**Series de Banxico configurables.** Viven en `exchange_rate_sources`, no en
el código: si Banxico renumera una serie se corrige con un UPDATE y no con un
deploy. Se sembró USD con `SF43718` (FIX, alta confianza); EUR y GBP quedaron
con serie tentativa y su nota dice que hay que verificarla contra el catálogo
SIE antes de confiar en el automático.

### Bug de zona horaria

El servicio calculaba "hoy" con `toISOString()`, que da UTC. En México son las
21:20 del 27 pero en UTC ya es 28, así que **toda factura emitida después de
las 6 de la tarde buscaba el tipo de cambio del día siguiente** — que no
existe todavía. Se detectó porque un valor capturado para hoy salía marcado
como no vigente. Corregido con `Intl.DateTimeFormat` en `America/Mexico_City`:
el CFDI es un documento fiscal mexicano y su fecha es la local.

### Qué se agregó

- Migraciones `2026-07-27b` (puntos de entrada/salida) y `2026-07-27c`
  (tipos de cambio): `exchange_rates`, `exchange_rate_sources`,
  `exchange_rate_log`, columnas de TC en `invoices` y `payments`, vista
  `v_diferencia_cambiaria`.
- `ExchangeRateService` + cron lunes a viernes 12:05 (hora de México).
- API `/exchange-rates` y `/fx-difference`.
- Pantallas **Tipos de cambio** (cuadro, captura manual, histórico, bitácora)
  y **Diferencia cambiaria** (detalle, totales por moneda, exportación CSV).
- Selector de moneda en Nueva Factura con el TC del día a la vista.
- PDF: renglón de equivalente en MXN con el TC y su fecha.

### Verificado

Escenario completo del documento: 1 000 USD facturados el 13 a 17.50 y
cobrados el 28 a 18.00 → +500 de utilidad. Pago parcial de 400 USD a 17.20 →
−120 de pérdida. Neto de la factura 380, que cuadra a mano. Casos límite
probados contra la API viva: moneda no soportada, TC negativo, consulta de
fecha sin dato exacto (devuelve el anterior marcado como no vigente).

### Pendiente

- Confirmar las series SIE de EUR y GBP contra el catálogo de Banxico.
- `BANXICO_TOKEN` se configura en Render; mientras no exista, el cron se
  registra pero no corre y todo funciona con captura manual.

---

## 2026-07-27 — Carta Porte internacional y multimodal (CP 3.1)

### Contexto
Hasta hoy la Carta Porte solo sabía de autotransporte nacional. El documento
`CARTA_PORTE_INTERNACIONAL.md` (HCGM Advisors v1.0) define cómo ampliarla a
operaciones México–EUA por carretera, ferrocarril, barco y avión.

### Bug encontrado antes de empezar: 34 claves perdidas en los catálogos

`apply-cp-seed.js` partía el seed por `;\n` y descartaba toda sentencia que
empezara con `--`. Como el comentario que encabeza cada catálogo queda pegado
al primer INSERT de su bloque, ese INSERT se iba con el comentario:
**una fila perdida por catálogo, 34 en total**. Las bajas eran justo las claves
de uso diario:

| Catálogo | Clave perdida |
|---|---|
| `sat_cp_documento_aduanero` | `01` Pedimento |
| `sat_cp_figura_transporte` | `01` Operador |
| `sat_cp_cve_transporte` | `01` Autotransporte |
| `sat_cp_tipo_estacion` | `01` Origen Nacional |
| `sat_cp_tipo_materia` | `01` Materia prima |
| `sat_cp_tipo_permiso` | `TPAF01` |
| `sat_cp_sub_tipo_rem` | `CTR001` |
| …y 27 más | la primera clave de cada uno |

Sin `01 Pedimento` la documentación aduanera era imposible de capturar. El
parser quedó corregido (recorta el comentario en vez de tirar el bloque) y se
agregó `fix-cp-catalogos-faltantes.js`, idempotente, al `start:prod` — las
bases ya sembradas no se repararían solas porque `apply-cp-seed` se salta el
trabajo cuando `catalog_versions` tiene fila.

### Decisiones de diseño

1. **Un solo módulo, no dos.** Se conserva la estructura nacional y se le
   cuelgan las capas que faltan (§2 del documento). No hay "Carta Porte
   internacional" separada.

2. **La modalidad es exclusiva.** `carta_porte.medio_transporte` (01–04) manda,
   y tanto el validador de guardado como el pre-PAC rechazan que venga más de
   un bloque modal. El SAT admite un solo nodo dentro de `<Mercancias>`.

3. **La vía no se pregunta dos veces.** `ViaEntradaSalida` se toma del medio
   elegido. Declarar una vía y capturar otra es rechazo seguro del PAC.

4. **Los regímenes son colección, no un valor.** Tabla `cp_regimenes_aduaneros`;
   la columna vieja `carta_porte.regimen_aduanero` se conserva y se migró su
   contenido para no romper lo ya capturado.

5. **La documentación aduanera cuelga de la mercancía, no de la carta porte**
   (§6.3). Un mismo embarque lleva mercancías con pedimentos distintos y
   mercancías nacionales junto a extranjeras.

6. **El domicilio extranjero no se valida contra el catálogo mexicano** (§5.2).
   Antes se exigía RFC con formato mexicano y CP de 5 dígitos a toda ubicación;
   ahora, si el país no es MEX, se pide el RFC genérico `XEXX010101000` más el
   registro tributario y la residencia fiscal. `municipio` pasó de VARCHAR(4)
   a 60 — "Los Angeles County" no cabía.

7. **Estados por país en tabla propia.** `sat_catalogs.c_Estado` es una lista
   plana sin país que usa el CFDI; meterle Texas ensuciaría el catálogo fiscal.
   Se creó `sat_cp_estado` con PK (clave, pais), mismo patrón que
   `sat_cp_municipio`.

8. **El cruce fronterizo es ayuda de captura, no catálogo del SAT.**
   `cp_cruce_fronterizo` con los 8 cruces del §8.1; el XML sigue viajando con
   las claves oficiales.

### Qué se agregó

- Migración `2026-07-27_carta_porte_internacional.sql`: 9 tablas nuevas
  (regímenes, doc. aduanera, ferroviario + derechos de paso + carros +
  contenedores, marítimo + contenedores, aéreo, cruces), `sat_cp_pais` (66),
  `sat_cp_estado` (97: 32 MEX + 65 USA/CAN).
- Validadores y persistencia de las tres modalidades nuevas.
- Builder de XML: `<RegimenesAduaneros>`, `<DocumentacionAduanera>` y los nodos
  `TransporteMaritimo`, `TransporteAereo`, `TransporteFerroviario`.
- Validador pre-PAC con capa internacional (§15.3) y capa modal (§15.4).
- UI: bloque de comercio exterior, captura completa de las tres modalidades,
  documentación aduanera por mercancía.

### Verificado

XML generado para las cuatro modalidades con exactamente un nodo modal cada
una; guardado y relectura de una carta porte marítima internacional
México–EUA con el validador pre-PAC en cero violaciones; borrado en cascada
limpio. Ocho reglas de rechazo probadas contra la API viva (vía que no coincide
con el medio, dos bloques modales, país = MEX, internacional sin régimen,
pedimento en documento que no es pedimento, figura extranjera sin Tax ID, OMI
mal formado, régimen repetido) y la regla de sentido del régimen en el pre-PAC
(`ITR` de importación declarado en una Salida).

### Pendiente

- **Multimodal por tramos (§13 del documento)**: expediente logístico con
  varios tramos encadenados (Shanghái → Manzanillo por barco → San Luis Potosí
  por tren → planta por camión), cada tramo con su CFDI e IdCCP. No entra en
  esta capa: requiere su propia tabla `carta_porte_tramos` y una pantalla de
  expediente. Hoy cada tramo se captura como una carta porte independiente.
- `sat_cp_pais` trae 66 países (socios comerciales de México) con claves
  ISO 3166-1 alfa-3, que es lo que el SAT adopta. Si hace falta el catálogo
  completo se reemplaza por el CSV oficial con el mismo `ON CONFLICT`.

---

## 2026-07-02 (tarde) — Stabilización post-deploy y correcciones de UI

### Contexto
Después del deploy exitoso a Render, aparecieron múltiples bugs derivados de:
1. Cambios manuales en la BD local que nunca se migraron a git
2. Recursos que Render no maneja igual que un servidor tradicional (sin disco persistente, sin devDeps en runtime, CORS estricto)
3. Bugs de UI que en dev no eran visibles por el proxy Vite

### Bugs enfrentados y soluciones

| # | Bug | Causa raíz | Solución |
|---|-----|------------|----------|
| 1 | CORS bloqueaba login desde frontend Render | `CORS_ORIGIN=gdmfac-frontend.onrender.com` (sin protocolo); Express CORS compara literal con Origin del navegador (`https://...`) | Hardcodear `value: "https://gdmfac-frontend.onrender.com"` en render.yaml |
| 2 | Login falla para admin.demo/usuario.demo | Hash bcrypt del seed no correspondía a "Cap4citAcion!" | Regenerar hash de "Demo123!" y UPDATE en Render Shell |
| 3 | Menús Importar XML, Proveedores, Paquetes visibles para todos | Sin guard de rol | Restringir a SUPER_ADMIN en Layout + `SuperAdminRoute` en App.tsx |
| 4 | Modal AdminPackages decía "requiere ADMIN" con SUPER_ADMIN | Guard hardcoded `role === 'ADMIN'` | Cambiar a SUPER_ADMIN + rehacer página con 4 cards de planes |
| 5 | Dropdown Régimen fiscal y Estado vacíos en Emisor | Catálogos SAT (c_RegimenFiscal, c_Estado, c_Moneda...) no seedeados | Migración `2026-06-16_sat_catalogs_seed.sql` con 200+ entries idempotentes |
| 6 | Producto no se guarda: `column "tax_preset_id" does not exist` | Columna creada manualmente en dev, nunca migrada | Migración `2026-06-17_products_tax_preset.sql` con IF NOT EXISTS + backfill |
| 7 | Logo no se sube en Render | Render Starter sin disco persistente — `fs.writeFileSync` funciona pero se pierde | Guardado dual: BYTEA en BD + FS como fallback dev; migración `2026-06-18_company_logo_bytea.sql` |
| 8 | Botón borrar producto no funciona | `fetch('/api/products/...')` con path relativo iba al static site del frontend en prod | Usar `api.deleteProduct(id)` con axios |
| 9 | Buscador SAT ClaveProdServ solo devolvía 7 claves | `src/data/c_ClaveProdServ.json.gz` (52,513 claves) no se copiaba a `dist/` con `tsc` | Script `scripts/copy-assets.js` que copia binarios post-tsc |
| 10 | Editar producto pierde el preset | Frontend siempre infería `taxPresetId` desde tax_rate, ignorando `p.tax_preset_id` guardado | Priorizar `p.tax_preset_id`; solo fallback si viene NULL |
| 11 | Solo 10 unidades en c_ClaveUnidad | Seed subset chico | Migración `2026-06-19_clave_unidad_full.sql` con ~115 claves (peso, longitud, tiempo, digital, energía) |
| 12 | Columna Impuesto en lista de productos inconsistente | Etiquetas variaban por preset ("Autotransporte", "Honorarios PF→PM", "IVA 16%") | Nomenclatura homogénea "IVA X%" o "IVA X% +Ret" con detalle en tooltip |
| 13 | Logo relativa `/api/public/companies/...` fallaba en prod | Path sin protocolo iba al static site; también faltaba `/v1` | Usar `client.defaults.baseURL` para construir la URL con protocol |

### Nuevas features en la misma sesión

- **Página Paquetes fiscales** rehecha con 4 cards visuales (PKG_100/200/500/FLEX) + sección descarga ZIP SAT.
- **Modal Nueva empresa** con:
  - Botón "Leer CIF" (SDK PDF SAT) — autollena RFC + razón + régimen + CP
  - Dropdown de plan de timbres (reemplaza 4 campos manuales)
  - Timbre extra default $2.00 editable
- **Migración catálogos SAT** completa (moneda, régimen, estado, uso CFDI, forma de pago, método de pago, tipo relación, motivos cancelación).
- **Migración c_ClaveUnidad** con 115 unidades (piezas, kg, m, m², m³, litros, tiempo, digital, energía, textiles).
- **Migración credit_notes** que faltaba en schema base (idempotente).
- **Migración products tax_preset_id + currency + no_identificacion** con backfill inteligente.
- **Migración logo BYTEA** para persistencia en Render sin disco.
- **Script copy-assets** para binarios que `tsc` ignora.

### Aprendizajes clave

1. **Render Starter NO tiene disco persistente** — cualquier archivo escrito a filesystem se pierde en cada deploy. Persistencia = BD (BYTEA) o storage externo (S3, B2).
2. **CORS con `fromService` de Render inyecta host sin protocolo** — para APIs autenticadas mejor hardcodear la URL completa.
3. **`tsc` solo copia .ts** — cualquier asset (JSON, .gz, .cer, .xls) necesita script propio.
4. **Cambios manuales en BD local sin migración = deploy roto** — regla estricta: cualquier `ALTER TABLE` o `CREATE TABLE` debe existir como archivo `.sql` en `migrations/` antes de merge.
5. **Frontend con fetch relativo funciona por accidente en dev** por el proxy Vite, pero rompe en prod cuando front y back están en dominios distintos.

### Consecuencia
- 🟢 Sistema 100% funcional en producción
- 🟢 Los 3 usuarios de capacitación validados con curl
- 🟢 SW Sapien Sandbox conectado con 501 timbres disponibles
- 🟢 Módulos SUPER_ADMIN operativos: crear empresa (con CIF), asignar plan, crear usuarios, gestionar CSDs
- 🟡 **Pendiente**: primer timbrado real con CSD de prueba SW Sapien + RFC EKU9003173C9

---

## 2026-07-02 — Deploy productivo en Render

### Contexto
Necesidad de un ambiente estable donde el servicio no dependa de que la máquina local esté prendida. El desarrollo local se caía intermitentemente (tsx watch, Vite server, y PG).

### Decisión
- **Plataforma**: Render.com con Blueprint (`render.yaml`)
- **Repo**: GitHub público `anbeor29-oss/GDM_FACT`
- **Plan**: Backend Starter ($7 USD), Frontend Static (Free), Postgres Free (90 días)

### Bugs enfrentados y resueltos durante deploy

| # | Error | Causa raíz | Solución |
|---|-------|------------|----------|
| 1 | `no such plan free for service type web` | Render descontinuó `free` para web services vía Blueprint | Cambiar `plan: free` → `plan: starter` en backend; quitar `plan` en static site |
| 2 | `TS5107: 'moduleResolution=node10' is deprecated` en TS 6.x | Render usaba TypeScript global 6.x en lugar del pinneado 5.9 | `build: "./node_modules/.bin/tsc"` (fuerza binario local) |
| 3 | `sh: ./node_modules/.bin/tsc: not found` | Render omite devDependencies con `NODE_ENV=production` | `buildCommand: "npm ci --include=dev && npm run build"` |
| 4 | `Node.js v26.4.0` demasiado nuevo | Render eligió última versión inestable | Pin `engines.node: "20.x"` + `.nvmrc` con `20` |
| 5 | `[migrate] FALLÓ: relation "credit_notes" does not exist` | Tabla `credit_notes` creada manualmente en dev, nunca en git | Nueva migración `2026-06-15_credit_notes.sql` con la definición completa |
| 6 | `Missing required environment variables: DB_HOST, ...` | Validación exigía vars sueltas, Render usa `DATABASE_URL` | Config acepta ambos: `DATABASE_URL` (parseada) o vars discretas |
| 7 | `$PORT` no respetado | Código usaba `APP_PORT` hardcode | Preferir `PORT` (Render) sobre `APP_PORT` (self-hosted) |

### Consecuencia
- 🟢 Backend live: https://gdmfac-backend.onrender.com
- 🟢 Frontend live: https://gdmfac-frontend.onrender.com
- 🟢 Postgres available: `gdmfac-postgres` (uso interno)
- Auto-deploy en cada `git push` a `main`
- Rollback con 1 clic desde el dashboard

### Aprendizaje
Render tiene 3 pitfalls no obvios que deberían estar mejor documentados:
1. Free tier YA NO aplica para web services vía Blueprint (sí manual)
2. `npm ci` con `NODE_ENV=production` omite devDeps por default
3. Node runtime pica versión bleeding-edge si no se pinnea

---

## 2026-07-01 — PDF paginación X/Y a la derecha inferior

### Contexto
Los PDFs generaban 4-6 páginas fantasma con contenido vacío. La paginación aparecía en el pie izquierdo pero con números incorrectos.

### Decisión
- Cambiar posición de "Página X/Y" al pie **derecho** (`x = PAGE_RIGHT - 120`)
- Workaround anti-auto-page en PDFKit: anular `doc.page.margins` temporalmente antes de escribir en zonas cerca del margen inferior
- Comprimir sellos base64 del timbre fiscal a 1 línea con ellipsis para evitar overflow

### Resultado
- Factura simple: 1 sola página con `Página 1/1`
- NC: 1 página `Página 1/1`
- Reporte cobranza (multi-cliente): 3 páginas `1/3, 2/3, 3/3`
- Cero páginas fantasma

### Archivos afectados
- `backend/src/modules/cfdi/pdf-helpers.ts`
- `backend/src/modules/cfdi/pdf.service.ts`
- `backend/src/modules/cfdi/pdf-credit-note.service.ts`
- `backend/src/modules/cfdi/pdf-payment.service.ts`

---

## 2026-07-01 — Integración SW Sapien PAC

### Contexto
El sistema estaba en modo MOCK PAC. Para producción real necesitamos timbrado ante SAT.

### Decisión
- **PAC elegido**: SW Sapien (`services.test.sw.com.mx` sandbox / `services.sw.com.mx` prod)
- **Modelo**: token JWT del panel `swpanel.mx` en `.env` cifrado, nunca password personal
- **Provider registrado**: `SW_SAPIEN` en el registry, seleccionado por env `PAC_PROVIDER=SW_SAPIEN`
- **Fallback**: MOCK cuando no hay token — permite dev sin dependencia externa

### Endpoints implementados
- `POST /cfdi33/stamp/v4` → timbrado CFDI 4.0
- `POST /cfdi33/cancel/{rfc}` → cancelación
- `GET /account/balance` → saldo de timbres

### Estado actual
- ✅ Sandbox conectado con **501 timbres disponibles**
- ✅ Balance leído correctamente por el ERP (`GET /pac/account-status`)
- ✅ Cuenta dedicada para el proyecto (separada del usuario personal)
- 🟡 Primer timbrado real pendiente
- 🟡 CSD de prueba de SW pendiente cargar en la empresa demo

### Archivos afectados
- `backend/src/modules/pac/providers/sw-sapien.provider.ts` (nuevo)
- `backend/src/modules/pac/pac.service.ts` (registry + selección dinámica)
- `backend/.env` (variable `SW_SAPIEN_TOKEN`)

---

## 2026-07-01 — Reporte de Cobranza detallado

### Contexto
El reporte de cobranza existente solo mostraba totales por cliente. Se pidió un reporte detallado que:
1. Filtre por cliente (o mostrar todos)
2. Liste facturas con saldo pendiente **> $0.20** (umbral anti-redondeo)
3. Muestre abonos (payments) y notas de crédito por factura
4. Exportable a PDF con paginación correcta

### Decisión
- Nueva pestaña **"Cobranza detallada"** en `/reports`
- Endpoint `GET /api/v1/reports/receivables?customerId=…` → JSON
- Endpoint `GET /api/v1/reports/receivables/pdf` → PDF descargable
- Saldo = `total - pagos - créditos`, filtro en memoria (2 decimales)

### Archivos afectados
- `backend/src/modules/reports/reports.service.ts` — nueva función `getReceivablesReport`
- `backend/src/modules/reports/receivables-pdf.service.ts` (nuevo)
- `frontend/src/pages/Reports.tsx` — pestaña nueva
- `frontend/src/services/api.ts` — métodos `getReceivablesReport` + `receivablesPDFUrl`

---

## 2026-06-30 — Importar XML: distinguir Cliente / Proveedor

### Contexto
Al importar un XML CFDI 4.0 externo, el sistema debe:
- Distinguir si la contraparte es CLIENTE (yo emito) o PROVEEDOR (yo recibo)
- Guardar CP y régimen reales del XML (no `'00000'` / `'616'` hardcoded)
- Los proveedores viven en `/suppliers` como vista read-only

### Decisión
**Single-Table Inheritance** con columna `party_type VARCHAR(16)` en `customers`:
- `CUSTOMER` (default) o `SUPPLIER`
- Constraint CHECK + índice parcial en `(company_id, party_type)`
- Sidebar: nuevo menú "Proveedores" con icono `Truck` color ámbar

**Auto-detección server-side**:
- Comparar RFC emisor/receptor del XML contra `companies.rfc` del JWT
- Si yo=emisor → sugerencia `receptor → CUSTOMER`
- Si yo=receptor → sugerencia `emisor → SUPPLIER`
- Si RFC coincide con la propia empresa → guard "no se puede crear como cliente ni proveedor"

**Parser XML actualizado** para extraer:
- `LugarExpedicion` (CP del emisor)
- `DomicilioFiscalReceptor` (CP del receptor)
- `RegimenFiscalReceptor`
- `UsoCFDI`

### Archivos afectados
- `backend/src/database/migrations/2026-06-23_party_type.sql`
- `backend/src/modules/cfdi-import/cfdi-import.service.ts`
- `backend/src/modules/cfdi-import/cfdi-import.types.ts`
- `backend/src/modules/suppliers/suppliers.routes.ts` (nuevo)
- `frontend/src/pages/Suppliers.tsx` (nuevo)
- `frontend/src/pages/ImportXMLWizard.tsx`
- `frontend/src/components/Layout.tsx`

---

## 2026-06-23 — Auto-memoria: registro de sesión

### Contexto
Necesidad de tener un rastro persistente de las decisiones tomadas entre sesiones del asistente.

### Decisión
Guardar auto-memoria en `C:\Users\EQ-7\.claude\projects\D--Obsidian-GDM-FAC\memory\`:
- `MEMORY.md` (índice)
- `gdm-fac-project.md` (contexto del proyecto)

Regla: no memorizar código o estructura (se puede leer del repo), sí memorizar **decisiones de negocio** y preferencias del usuario.

---

## 2026-06-22 — Paquetes de facturación (100/200/500 timbres)

### Contexto
Modelo comercial SaaS: cobrar renta mensual + cap de timbres. Necesidad de 3 planes con precios competitivos vs Facturama, Bind ERP, Contpaqi.

### Decisión

| Código | Timbres/mes | Renta MXN | Extra c/u |
|--------|-------------|-----------|-----------|
| `PKG_100` | 100 | $399 | $2.50 |
| `PKG_200` | 200 | $699 | $2.25 |
| `PKG_500` | 500 | $1,399 | $2.00 |
| `PKG_FLEX` | 0 (pay-per-stamp) | $0 | $2.00 |

**Margen bruto**: 40-57% (costo interno PAC + infra ~$1.72/timbre).

### Archivos afectados
- `backend/src/database/migrations/2026-07-01_stamp_packages.sql`
- `backend/src/database/migrations/2026-06-22_company_billing_plan.sql`
- `backend/src/database/migrations/2026-06-22_super_admin_module.sql`

---

## Decisiones acumuladas — resumen

- **Redondeo**: bancario (half-even) para centavos; nunca `toFixed(2)` sin verificar
- **Multi-tenant**: `company_id` en JWT, jamás en request body
- **Passwords**: bcrypt cost 12; force-change en primer login
- **CSD**: cifrado en BD con pgp_sym_encrypt + master key en env
- **XML**: parser tolerante para import; estricto para emisión
- **PDFs**: sellos abreviados (60+ellipsis+20) para caber en 1 página
- **API path**: `/api/v1/...` consistente en dev y prod
- **Auto-deploy**: cada push a `main` dispara build en Render (no manual)
- **Migrations**: idempotentes (`IF NOT EXISTS`, `ON CONFLICT DO`)
- **PAC**: switcheable entre MOCK y SW_SAPIEN vía env — cero recompilación

---

## Próximos pasos identificados

- 🟡 Migrar `CSD_MASTER_KEY` de env efímero a AWS KMS / Vault
- 🟡 Cerrar contrato PAC producción con SW Sapien (mayorista)
- 🟡 Cambiar dominio de `.onrender.com` a `.gdmfac.mx` custom
- 🟡 Job diario de reconciliación ERP ↔ SW (detectar desincronizaciones tras bypass local)
- 🟡 Timbrar NC y complementos de pago contra SW real (hoy XML se genera localmente y solo la factura pasa por PAC)
- 🟡 Envío automático por correo tras timbrar (checkbox "enviar al cliente")

---

## 2026-07-07 — Timbrado real, cancelación, correo y cierre pre-producción

### Contexto
Ronda intensiva para dejar el sistema listo para producción con dos empresas reales.
Cubrió el ciclo completo: emitir → NC → pago → cancelar → enviar por correo.

### Bloques principales

**Timbrado real con SW Sapien**
- Nuevo serializer `buildCFDIJson()` que arma el JSON CFDI 4.0 desde BD.
- `SWSapienProvider.stampFromJson()` sobre `/v3/cfdi33/issue/json/v4` (`application/jsontoxml`) — el CSD/`.key` vive en el vault SW, nuestro backend no maneja privadas.
- Guardrail: en sandbox solo se acepta RFC `EKU9003173C9`.
- Migración de fecha a `America/Mexico_City` (SAT valida contra hora local, no UTC).
- Provider real (MOCK vs SW_SAPIEN) expuesto al cliente para que los mensajes reflejen realidad.

**PDFs con datos y QR reales**
- `extractTimbreData(xml)` lee UUID, sellos, No. Certificado, RFCs y total del XML timbrado.
- `buildQrSatContent()` + `buildQrSatPng()` generan el QR de verificación SAT (Anexo 20).
- `drawTimbreFiscal` renderiza QR 90×90pt a la derecha del bloque timbre y usa sellos reales (no fabricados por regex).
- Aplicado a los 3 PDFs (factura, NC, complemento de pago).
- XML de NC y pago (generación local) ahora incluyen `NoCertificado`, `Emisor` y `Receptor` completos.

**Cálculos de saldo y status**
- Migración `2026-07-07_payments_missing_columns.sql` para columnas que el código esperaba.
- Migración one-shot `2026-07-08_recompute_invoice_paid_status.sql` corrige facturas con saldo real 0 atoradas en PARTIAL_PAYMENT.
- Regla `cubierto = pagos + NC` para status PAID.
- `ImpSaldoAnt`/`ImpSaldoInsoluto` del complemento de pago descuentan NC.
- Filtro `document_status != 'CANCELLED'` en 8 subqueries que sumaban pagos (lista, dashboard, reports, PDF, etc.).

**Envío por correo (SMTP)**
- Módulo mailer con nodemailer + variables env (`MAIL_HOST/PORT/USER/PASS/FROM`).
- `SendMailModal` con selección PDF+XML por factura, cada NC y cada pago.
- Backend tolerante: fallo de un adjunto no aborta el correo entero; se devuelve `{attached, skipped}`.
- Recomendación producción: SMTP del dominio propio (`facturas@hcgm.com.mx`).

**Cancelación**
- Fix RFC emisor real (antes hardcoded `ABC010101ABC` → 404).
- Endpoint correcto `/v4/cfdi/cancel/{rfc}` (no la mezcla `/v4/cfdi33/`).
- Parseo `data.uuid = { "<UUID>": "201"/"202"/"205"/... }` para leer códigos SAT.
- Cancelación en cascada desde el modal Historia (botones cancelar por NC y por pago con recálculo del padre).
- Validación anti-huérfanos: no se permite cancelar factura con dependientes vigentes.
- Bypass local para MOCK antiguo (pac_id='MOCK' salta el PAC).
- `forceLocal=true` desde UI cuando SW rebota (bug de vault sandbox) — panel amarillo con "Cancelar solo localmente".
- Resend a PAC de facturas ya canceladas localmente (mismo ícono, tooltip diferente).

**Editar factura DRAFT**
- Ruta `/invoices/:id/edit` reusando `NewInvoicePage`.
- Backend `updateInvoice` amplió a reemplazar cliente + items + totales en transacción.
- Botón sky ✏ en la lista, solo visible en DRAFT + no timbrada.

### Bugs enfrentados y soluciones

Detalle completo con síntoma/causa/fix/commit en [docs/BUGS_RESUELTOS.md](docs/BUGS_RESUELTOS.md).
Resumen: 22 bugs corregidos, 7 features nuevas. Todos los commits `ab3bd70…1a40cf3`.

### Archivos afectados (destacados)
- `backend/src/modules/cfdi/build-cfdi-json.service.ts` (nuevo)
- `backend/src/modules/cfdi/pdf-helpers.ts` (extractTimbreData, buildQrSatPng, drawTimbreFiscal con QR)
- `backend/src/modules/pac/providers/sw-sapien.provider.ts` (stampFromJson + endpoint v4 cancel)
- `backend/src/modules/pac/pac.service.ts` (cancelInvoice con bypass local + resend)
- `backend/src/modules/mailer/mailer.service.ts` (nuevo — SMTP con tolerancia)
- `backend/src/modules/invoices/invoices.service.ts` (updateInvoice completo + filtros cancelados)
- `backend/src/modules/payments/payments.service.ts` (cancelPayment + status con NC)
- `backend/src/modules/credit-notes/credit-notes.service.ts` (cancelCreditNote + XML completo)
- `backend/src/database/migrations/2026-07-07_payments_missing_columns.sql` (nuevo)
- `backend/src/database/migrations/2026-07-08_recompute_invoice_paid_status.sql` (nuevo)
- `backend/scripts/reset-company.ts` (nuevo — `npm run reset:company -- <RFC>`)
- `backend/scripts/generate-icons-guide.ts` (nuevo — `npm run docs:icons`)
- `docs/BUGS_RESUELTOS.md` (nuevo)
- `docs/GUIA_ICONOS_FACTURAS.pdf` (nuevo — generado)
- `frontend/src/pages/NewInvoice.tsx` (modo edición)
- `frontend/src/pages/Invoices.tsx` (SendMailModal, TimbresModal con cancelar, CancelModal con bypass)
- `frontend/src/pages/PublicHome.tsx` (nuevo — landing pública)
- `frontend/src/App.tsx` (guardas + ruta edición)

### Aprendizajes clave
1. **Placeholder es enemigo público**: dejar `'ABC010101ABC'` en el código costó dos horas de diagnóstico. Todo placeholder debe ser removido o tener test que lo detecte.
2. **Zonas horarias en fechas fiscales**: SAT valida contra hora local México (UTC-6/-5 con DST). Nunca usar `getHours()` en servidor UTC.
3. **Un mismo cálculo en 8 lugares**: al agregar `document_status != 'CANCELLED'` había que replicarlo en cada subquery. Vale la pena centralizar en una función helper.
4. **Sandbox del PAC no es fiel al prod**: 404 falsos, timbres que "desaparecen" del vault, etc. En prod hay que tener botón "reintentar" y logging fino.
5. **XML localmente generado ≠ XML del PAC**: hasta que NC y pago se timbren realmente, hay que mantener los atributos Anexo 20 (`NoCertificado`, `Emisor`, `Receptor`) coherentes en el XML de generación local, o el PDF los verá "pendientes".

---

## 2026-07-08/09 — Módulo de Facturación completo, marca GDM y despliegue en hcgm.com.mx

### Contexto
Con el timbrado real estable, esta ronda convirtió el ERP en un negocio
auto-administrado: el sistema mide el consumo, cierra el mes, emite sus
propios CFDIs de cobro y avisa por correo — más la integración visual y de
navegación con el sitio corporativo hcgm.com.mx.

### Bloque 1 — Módulo Facturación y Consumo (5 fases, diseño → producción)

Diseño completo en `docs/DISENO_FACTURACION_PLANES.md` con **10 decisiones
de negocio cerradas** (corte día 30/31, emisión día 1, prorrateo por días al
cambiar de plan con cap redondeado ↑, rollover que se conserva, extras al
precio del plan vigente al timbrar, CFDI de cobro emitido por el propio ERP,
prepago $4.99 fijo, umbral de aviso 5, bloqueo total con saldo 0, cancelar
no devuelve timbre).

| Fase | Entregable | Commit |
|------|-----------|--------|
| 1 | Migración `2026-07-09_billing_module.sql` (rollover en companies, `monthly_invoicing`, `prepaid_stamp_balance/purchases`, vista con cap efectivo) + `billing.service` (assertCanStamp, recordStampUsed dentro de la TX de timbrado) | `e5a6e47` |
| 2 | UI "Facturación y consumo": KPIs, tabla mes en curso (refresh 60 s), histórico anual, marcar pagado, botón cerrar mes; `close-month.service` idempotente | `56730cb` |
| 3 | UI "Compras prepago": saldos semaforizados (verde/ámbar/rojo BLOQUEADO), modal recarga 30/60/90 con desglose IVA, histórico de compras; endpoints `/admin/prepaid/*` | `7f4cec4` |
| 4 | **Dogfooding**: `issue-invoice.service` — HCGM (env `PLATFORM_COMPANY_RFC`) emite/timbra el CFDI de cobro contra cada cliente (upsert customer+producto SERV-TIMBRADO 81112000, PPD, IVA 16%), lo envía por correo y guarda folio+UUID; cron `node-cron` día 1 00:15 (`ENABLE_BILLING_CRON`); reintento por fila en la UI | `7473c6e` |
| 5 | Correos automáticos: `billing-alerts.service` (prepaid_low/prepaid_zero con flags anti-spam que se limpian al recargar + recordatorio de cobranza día 10); `sendPlainMail` en el mailer; trigger post-timbrado fire-and-forget + cron horario como red de seguridad | `6ca71f5` |

### Bloque 2 — Gestión de empresas (SUPER_ADMIN)

- **Editar empresa completa**: modal con Datos generales / Domicilio / Contacto + panel de sellos con acceso directo a actualizar CSD. El domicilio y `contact_email` alimentan el CFDI de cobro y los correos automáticos.
- **Reset operacional**: `POST /admin/companies/:id/reset-operations` (confirmRfc + dryRun) — para limpiar la escuela de pruebas sin PowerShell contra la BD.
- **Eliminar empresa (2 pasos)**: borrado total (14 tablas en cascada, usuarios, CSD, la empresa misma) con doble confirmación server-side (RFC exacto → palabra ELIMINAR), preview de conteos, protección anti-auto-eliminación y audit log.

### Bloque 3 — Manifiesto PAC con e.firma (firma criptográfica real)

- Tabla `sw_manifests` + `manifest.service`: parsea el `.cer` (X509Certificate — RFC del subject, CN, serial SAT decodificado, vigencia), abre la `.key` PKCS#8 DER cifrada con passphrase, **valida que la pública derivada coincida con la del certificado**, firma RSA-SHA256 el texto legal y verifica antes de persistir. La `.key` jamás se guarda.
- Pantalla en el modal Emisor (`ManifestSigner`): texto colapsable, carga de e.firma, badge verde al firmar y **constancia PDF** descargable (texto íntegro + serial + firma base64).
- SW no expone endpoint público de manifiesto → la constancia es el documento del expediente (status SIGNED; SENT/ACCEPTED manuales al tramitar en su panel).

### Bloque 4 — hcgm.com.mx: hosting, menú y marca

- **`npm run build:hosting`**: genera `gdmfac-erp-hosting.zip` con base `/erp/`, `VITE_API_BASE` al backend Render y `.htaccess` (SPA fallback + cache immutable). Guía completa en `docs/DEPLOY_HOSTING_ZIP.md` (Parte A hosting + Parte B checklist PAC producción).
- **Parche del menú corporativo**: se descargó el `index.html` real del sitio, se insertó "Facturas" en el nav (entre Nómina y Nosotros) y "📄 Facturación Electrónica" en el footer Herramientas — verificado byte a byte; entregado como `hcgm-menu-facturas.zip`.
- **Botón de regreso** en el login del ERP (`← hcgm.com.mx` junto a Ingresar) — ciclo completo sitio ↔ ERP.
- **Logo oficial GDM**: primero se recreó como SVG (feedback: "quedó feo") → se reemplazó por la **imagen real** de `hcgm.com.mx/assets/logo.png` (mockup 4000×2667, 7 MB) recortada al círculo con sharp y optimizada a 256×256 (104 KB). Aplicada en login, sidebar, landing y favicon; theme-color al azul marino del logo.

### Bugs de la ronda

| Bug | Causa | Fix |
|-----|-------|-----|
| **Failed deploy en Render** (backend caído) | `CREATE OR REPLACE VIEW v_stamp_usage_current` insertaba columnas en medio — Postgres solo permite agregar al final; migrate-up aborta con exit 1 | `DROP VIEW IF EXISTS` antes del CREATE (la migración es transaccional: el fallo hizo rollback y no quedó registrada) — `947cb99` |
| PDF guía de íconos con caracteres corruptos (Ø=Ý) | Helvetica no tiene glifos emoji | Íconos dibujados con los SVG paths reales de Lucide (`doc.path()` + `doc.circle()`) |
| Logo 7 MB en el bundle | `assets/logo.png` del sitio es el mockup completo | Recorte con sharp `extract` + `resize(256)` — verificación visual iterativa |

### Aprendizajes clave
1. **`CREATE OR REPLACE VIEW` no reordena columnas** — para vistas que evolucionan, `DROP VIEW IF EXISTS` + `CREATE` (si nada SQL depende de ellas) evita el deploy roto.
2. **Dogfooding cierra el círculo**: HCGM factura con su propio producto — cada mejora al ERP mejora también la operación del negocio, y los reportes de cobranza sirven de inmediato.
3. **Registrar consumo DENTRO de la TX de timbrado** garantiza que nunca haya CFDI timbrado sin contabilizar (ni al revés).
4. **Los flags anti-spam de correos** (low/zero_notified_at) deben marcarse solo si el envío tuvo éxito, y limpiarse al recargar — así los fallos de SMTP se reintentan sin duplicar avisos.
5. **Assets de sitios en producción pueden ser gigantes** — siempre verificar dimensiones/peso antes de meterlos al bundle; sharp del backend sirve para procesarlos sin dependencias nuevas.

---

## Estado para producción (checklist vivo)

- [x] Timbrado real SW sandbox verificado end-to-end
- [x] Módulo de facturación/cobro automático completo
- [x] ERP servido desde hcgm.com.mx/erp (ZIP) con marca GDM
- [ ] `git push` + deploy Live con el fix de la vista
- [ ] Subir ZIPs a cPanel (menú + ERP con logo)
- [ ] `CORS_ORIGIN` con hcgm.com.mx
- [ ] Pruebas finales con las 2 empresas reales
- [ ] Switch a SW producción (token + CSDs al vault + `SW_SAPIEN_ENV=production`)
- [ ] `PLATFORM_COMPANY_RFC` + `ENABLE_BILLING_CRON=true` en Render

---

## 2026-07-09 — Mudanza del repositorio a E: (consolidación de copias)

### Contexto
C: se estaba llenando y existían 3 copias del proyecto (C: repo real, D: y E:
copias obsoletas de Obsidian). Se consolidó todo en UNA copia local + GitHub.

### Procedimiento (seguro, con verificación antes de borrar)
1. Verificado: 0 commits sin pushear (GitHub como doble respaldo) y solo un
   archivo untracked (`docs/SW_TIMBRADO_ANALISIS.md`, viaja con la copia).
2. `robocopy /MIR /MT:16` de C:\Users\EQ-7\GDM_FAC → E:\Obsidian\GDM_FAC_new
   (484 MB, incluye `.git` y `node_modules`).
3. Verificación de integridad: mismo HEAD (`a4c1369`), mismo status, y
   **36,931 = 36,931 archivos**.
4. Swap: eliminada la copia vieja de E: (18,308 archivos obsoletos) y
   renombrado `GDM_FAC_new` → `GDM_FAC`. Re-verificado git + remote.
5. Eliminado `C:\Users\EQ-7\GDM_FAC` por completo (el directorio raíz requirió
   sacar primero el cwd de los shells de la sesión).
6. `D:\Obsidian\GDM_FAC` (copia obsoleta, 145 MB): su único archivo no
   presente en E: (`.claude/launch.json`) fue preservado; el borrado del
   contenido quedó **bloqueado por el guard de la sesión de Claude** (es su
   working directory — protección anti auto-borrado). Comando manual para el
   usuario al cerrar la sesión: `Remove-Item D:\Obsidian\GDM_FAC -Recurse -Force`.

### Resultado
```
E:\Obsidian\GDM_FAC   ← ÚNICA copia local (repo git íntegro)
GitHub                ← respaldo remoto + fuente del auto-deploy
Render                ← producción
```

### Aprendizajes
1. **Verificar antes de borrar**: conteo de archivos origen vs destino +
   `git log`/`status` en la copia ANTES de tocar el original.
2. **"Está en uso"** al borrar una carpeta = algún shell tiene su cwd dentro;
   mover el cwd y reintentar (el contenido puede borrarse aunque el raíz
   resista).
3. Los guards del entorno que impiden a una herramienta borrar su propio
   directorio de trabajo son deliberados: no rodearlos, documentar el paso
   manual.

---

# 📕 COMPENDIO MAESTRO — de cero a producción

> Resumen ejecutivo de TODO el proyecto para usarlo como plantilla del
> siguiente. Complementa: README §Lecciones, docs/BUGS_RESUELTOS.md (detalle
> bug-por-bug con commits) y las entradas cronológicas de arriba.

## 1. Línea de tiempo (10 etapas)

| # | Etapa | Qué se construyó |
|---|-------|------------------|
| 1 | **Fundación local** | Backend Node 20/Express/TS + frontend React 18/Vite + PostgreSQL. Módulos core: auth JWT multi-tenant (4 roles, force-password, impersonación), facturas CFDI 4.0 con retenciones, clientes (+ lector CIF PDF), productos (52k claves SAT), NC, complementos de pago, reportes, PDFs pdfkit |
| 2 | **Deploy a Render** | Blueprint render.yaml, backend Starter + PG Free + static site. Bugs de arranque: CORS, devDeps, versión de Node, TS 6 |
| 3 | **Estabilización post-deploy** | 13 bugs (tabla 2026-07-02): catálogos SAT no seedeados, columnas sin migrar, logo sin disco → BYTEA, assets que tsc no copia, fetch relativo |
| 4 | **Plataforma SUPER_ADMIN** | Paquetes fiscales, usuarios, empresas con CSD cifrado (pgcrypto), guards por rol y por URL |
| 5 | **Timbrado real (SW Sapien sandbox)** | Análisis JSON vs XML → ruta JSON `/v3/cfdi33/issue/json/v4` (el CSD vive en el vault del PAC). Bugs: token corrupto, fecha UTC vs México, "MODO SIMULACIÓN" hardcodeado |
| 6 | **Ciclo completo de documentos** | QR SAT real, NoCertificado desde el XML, cancelación en cascada (NC/REP → factura) con endpoint v4 + bypass local + resend, edición de DRAFT, envío SMTP con selección de adjuntos, marca de agua CANCELADO |
| 7 | **Módulo Facturación y Consumo** (5 fases) | Rollover de timbres, prepago FLEX con bloqueo, cierre mensual idempotente, **dogfooding** (HCGM emite sus CFDIs de cobro con su propio motor), correos automáticos con flags anti-spam, 3 crons |
| 8 | **Expediente del emisor** | Edición completa de empresas (domicilio/contacto), manifiesto PAC firmado con **e.firma real** (X509 + RSA-SHA256 + constancia PDF), full-delete con doble confirmación |
| 9 | **Integración hcgm.com.mx** | `build:hosting` (ZIP con base `/erp/` + .htaccess SPA), parche del menú del sitio, botón de regreso, logo oficial (recorte con sharp del asset real) |
| 10 | **Consolidación** | Mudanza del repo a E:, documentación integral, checklist de producción |

## 2. Catálogo maestro de errores (consolidado por categoría)

### Infraestructura / Render
| Error | Causa | Fix |
|---|---|---|
| CORS bloquea login | `CORS_ORIGIN` sin `https://` (fromService inyecta host pelón) | Hardcodear URL completa; múltiples orígenes separados por coma sin espacios |
| Build sin devDependencies | `npm ci` en prod las omite | `npm ci --include=dev && npm run build` |
| Node 26 rompe el build | Render usa la última si no se pinnea | `engines.node: "20.x"` + `.nvmrc` |
| tsc no copia binarios | `.gz`/assets no son TS | `scripts/copy-assets.js` post-build |
| Archivos suben pero desaparecen | Starter sin disco persistente | BYTEA en BD (logo, CSD); FS solo como cache |
| **Failed deploy** por migración | `CREATE OR REPLACE VIEW` reordenando columnas | `DROP VIEW IF EXISTS` + `CREATE` (migración transaccional → el fallo no dejó registro) |
| Modal eterno "Cargando…" | Código SELECT de columnas inexistentes (42703) | Migración `ADD COLUMN IF NOT EXISTS`; nunca evolucionar código sin su migración |

### PAC / SAT
| Error | Causa | Fix |
|---|---|---|
| "El token debe contener 3 partes" | JWT pegado con prefijo/`...`/saltos | Validar 2 puntos exactos; re-pegar limpio |
| "Fecha fuera del rango permitido" | `getHours()` en server UTC (6 h adelante) | `toLocaleString('sv-SE',{timeZone:'America/Mexico_City'})` |
| "XmlCFDI no proporcionado" | Flujo XML esperaba xml_content inexistente | Serializer `buildCFDIJson` + `stampFromJson` (ruta JSON) |
| Toast "MODO SIMULACIÓN" con timbre real | provider hardcodeado en controller y UI | Devolver `provider`/`is_mock` reales; endpoint diagnóstico `/pac/providers` con flags de env |
| Cancelación 404 (siempre) | `rfcEmisor='ABC010101ABC'` placeholder | Leer `companies.rfc`; regla: placeholders deben tronar |
| Cancelación 404 (sandbox intermitente) | Bug de vault sandbox + endpoint legacy | Endpoint v4 `/v4/cfdi/cancel/{rfc}`, parseo códigos 201/202/205, bypass `forceLocal` + resend |
| Factura MOCK no cancela en SW | SW nunca conoció ese UUID | Detectar `pac_id='MOCK'` → cancelar solo local |

### Datos / cálculos
| Error | Causa | Fix |
|---|---|---|
| Factura pagada seguía "Pago parcial" | Status ignoraba NC (`pagos >= total`) | `cubierto = pagos + NC`; migración one-shot que recalculó histórico |
| Saldo insoluto = monto de la NC | `ImpSaldoAnt` sin restar NC | Restar NC vigentes en XML del REP y en su PDF |
| Cancelar pago no liberaba la factura | 8 subqueries sumaban pagos cancelados | `AND document_status != 'CANCELLED'` en todas; lección: centralizar |
| Checkbox XML del pago siempre gris | Endpoint devolvía `uuid AS payment_uuid`, UI leía `p.uuid` | Quitar el alias (contrato de API consistente) |
| PDF "No. Certificado — pendiente" | XML local de NC/REP sin atributos Anexo 20 | Incluir `NoCertificado` + `Emisor`/`Receptor` en el XML generado localmente |

### PDF / UI
| Error | Causa | Fix |
|---|---|---|
| Emojis como `Ø=Ý` en PDF | Helvetica sin glifos emoji | Íconos con SVG paths de Lucide via `doc.path()`/`doc.circle()` |
| "−" renderizaba como coma | U+2212 no está en la fuente | ASCII `-` |
| Botón borrar/editar "no hace nada" en prod | `fetch('/api/…')` relativo o método inexistente en el api client | Siempre el cliente axios con baseURL; TS habría detectado el método faltante sin `as any` |
| Botón Cancelar invisible (círculo vicioso) | Acción dentro de `{r.uuid && …}` | Acciones de estado nunca condicionadas a datos opcionales |
| Logo de 7 MB | Asset del sitio era el mockup 4000×2667 | sharp `extract` + `resize(256)` con verificación visual |

## 3. Recetas y atajos (copiar/pegar)

### SQL de emergencia (Render Shell)
```bash
# Reset contraseña super-admin
psql $DATABASE_URL -c "UPDATE users SET password_hash = crypt('NuevaPass1!', gen_salt('bf',12)), password_change_required=false WHERE email='superadmin@plataforma.local';"
```

### Diagnóstico PAC end-to-end (PowerShell, sin DevTools)
```powershell
$b="https://gdmfac-backend.onrender.com"
$t=(Invoke-RestMethod -Method Post -Uri "$b/api/v1/auth/login" -ContentType application/json -Body (@{email="…";password="…"}|ConvertTo-Json)).data.token
Invoke-RestMethod -Uri "$b/api/v1/pac/providers" -Headers @{Authorization="Bearer $t"} | ConvertTo-Json -Depth 5
# → active/is_mock/env_sw_token_present dicen exactamente qué está mal
```

### Scripts npm del repo
```
backend:  reset:company -- <RFC>   · docs:icons   · migrate:up (auto en start:prod)
frontend: build:hosting            · build        · dev
```

### Flujo de trabajo diario
```powershell
cd E:\Obsidian\GDM_FAC ; git pull        # empezar
# …cambios…  (tsc --noEmit en backend/frontend antes de commitear)
git add … ; git commit -m "feat/fix: …" ; git push   # Render deploya solo
```

## 4. Checklist para replicar en un proyecto nuevo

1. [ ] Monorepo `backend/ + frontend/` + `render.yaml`; pinnear Node y TS
2. [ ] `schema.sql` base + `migrations/` idempotentes + runner que aborta el boot
3. [ ] Auth JWT con tenant en el token; guards por rol Y por URL
4. [ ] Binarios en BYTEA desde el día 1 (no filesystem)
5. [ ] Integraciones externas tras interfaz provider (MOCK primero)
6. [ ] Cliente API único en frontend (nada de fetch suelto); sin `as any`
7. [ ] Cálculos de dinero en UN helper/vista; probar con el caso "cancelado"
8. [ ] Fechas fiscales SIEMPRE con timeZone explícita
9. [ ] Scripts npm para toda operación repetible + endpoint de diagnóstico
10. [ ] Documentar al cerrar cada ronda: BITACORA (qué/por qué) + BUGS (síntoma/causa/fix)

---

## 2026-07-13 — Punto de Venta, grupos de trabajo y entorno GDM_ALMACEN

### Contexto
Se pidió: (1) Punto de Venta con mayoreo configurable, (2) grupos de trabajo que
restrinjan módulos por usuario, y (3) levantar un **segundo entorno en Render
(`GDM_ALMACEN`)** ya funcionando, con su admin y datos de ejemplo, sin tocar la
producción `gdmfac`.

### Qué se hizo

**POS + mayoreo + grupos (commit `0e9bd24`)**
- Migración `2026-07-11_pos_and_groups.sql` (idempotente): `users.work_group`
  (ADMIN_ALL/VENTAS/ALMACEN/COMPRAS/TESORERIA, default ADMIN_ALL),
  `products.wholesale_price`, `companies.pos_mayoreo_min_qty` (default 4) y
  `next_pos_folio`, tablas `pos_sales` / `pos_sale_items`.
- Backend POS (`modules/pos`): catálogo, venta contado (EFECTIVO con cambio /
  TARJETA), mayoreo automático cuando `qty >= min_qty`, descuento de stock en
  transacción, folio consecutivo.
- Permisos: middleware `requireModule` + mapa `GROUP_MODULES`; el JWT lleva
  `workGroup` y se recupera de BD si falta. Frontend filtra menú y rutas por
  grupo (`canAccess`) y placeholders (`ComingSoon`) para módulos aún no hechos.
- Productos: `wholesale_price` y `stock` ahora se capturan/editan en la UI
  (columnas Mayoreo/Stock en la tabla). Se arregló un bug latente en
  `updateProduct`: normaliza camelCase→snake_case, así que precio, claves SAT,
  impuestos, mayoreo y existencias **sí** persisten al editar.

**Entorno GDM_ALMACEN**
- Bootstrap de despliegue en **JS plano** (no ts-node — en Render no hay devDeps
  en runtime): `scripts/example-data.js` (fuente única de datos), `seed-examples.js`
  (CLI) y `bootstrap-env.js` (idempotente: crea empresa + admin ADMIN_ALL +
  ejemplos según variables `BOOTSTRAP_*`; no-op si faltan; nunca tumba el boot).
- Blueprint propio en la **rama `almacen`** (`render.yaml` con
  `gdm-almacen-postgres/-backend/-frontend`), independiente de `gdmfac`. El
  `startCommand` corre `migrate:up` → `bootstrap:env` → `node dist/index.js`.

### Decisiones / gotchas
- **ts-node no está en runtime de Render** (BITÁCORA 07-02). Todo script que deba
  correr en el arranque o en Render Shell debe ser JS plano con deps de runtime
  (`pg`, `bcryptjs`). Por eso el seed pasó de `.ts` a `.js`.
- `work_group` NO se fija al crear usuario → toma el default de BD `ADMIN_ALL`.
- Secretos del Blueprint (`BOOTSTRAP_ADMIN_PASSWORD`, `SW_SAPIEN_TOKEN`) van con
  `sync: false` (se piden al hacer Apply); nunca en git.
- Render permite 1 Postgres free por cuenta: si `gdmfac` ya lo usa, el de
  `gdm-almacen` debe ser de pago o liberar el otro. El backend web ya cuesta
  ~$7/mes (sin tier free vía Blueprint).

### Consecuencia
POS operativo con mayoreo; permisos por grupo demostrables; `GDM_ALMACEN`
desplegable en 1 clic (Apply del Blueprint) y auto-inicializado con admin
ADMIN_ALL + ejemplos.

---

## 2026-07-16 — GDM_FAC se queda SOLO con facturación + el CORS que tumbó todos los accesos

### Contexto
El usuario entró a facturación y se encontró un menú con 14 módulos: Punto de
Venta, Inventarios, Almacenes, Inventario físico, Compras, Órdenes de compra,
Proveedores y Tesorería. Su reclamo fue directo: *"una cosa es GDM_FACT, el otro
es el GDM_Almacen… no mezcles las cosas, porque no lo podré administrar
correctamente"*. En paralelo reportó que **ningún usuario podía entrar**.

Investigado: no había mezcla de repos. Esos módulos eran de GDM_FAC mismo —
seis de ellos eran pantallas `ComingSoon` ("Próximamente") introducidas por el
commit `0e9bd24`, es decir, **el sistema anunciaba módulos que no tenía**. Se
decidió que GDM_FAC es solo facturación y que POS/inventarios/compras/tesorería/
proveedores pertenecen al producto ALMACEN.

### Qué se hizo

**Manual y reporte (commit `4adec5f`)**
- Botón "Manual" en la landing, junto a "Entrar al sistema", que abre
  `manual-usuario.pdf` en pestaña nueva. Usa `import.meta.env.BASE_URL`, así
  resuelve igual en Render (`/`) y en el hosting de México (`/erp/`).
- Reportes → Ventas: detalle por mes/año con fecha, cliente, factura, importe,
  pagado y no pagado, totalizando ventas totales / cobradas / no cobradas.
  Backend `getSalesDetailReport` + `GET /reports/sales-detail?year&month`.
  **Criterio**: "pagado" = pagos timbrados **+ notas de crédito**, para que
  `importe = pagado + no pagado` siempre cuadre y los totales reconcilien.

**Solo facturación (commits `1acc91a`, `61f046b`)**
- Se retiran del mapa de módulos, del menú y de **sus rutas** (no solo ocultos:
  tampoco se alcanzan por URL directa): `inventory`, `warehouses`,
  `physical_inventory`, `purchases`, `purchase_orders`, `treasury` (los seis
  `ComingSoon`), más `suppliers` y `pos`, que sí funcionaban pero son de ALMACEN.
- Menú de empresa final: **dashboard, facturas, notas de crédito, clientes,
  reportes, productos**.
- `modules/pos` (backend) se conserva para migrarlo a ALMACEN, pero **no se
  concede a ningún grupo**: sus endpoints responden 403 y la UI no lo expone.
  `'pos'` sigue en `ModuleKey` solo porque `pos.routes.ts` usa `requireModule('pos')`.
- `SuppliersPage` se conserva: la usa el SUPER_ADMIN en `/suppliers`, que
  acompaña a Importar XML (facturas recibidas).

**CORS — la causa real de "ningún usuario funciona" (commit `248a8f2`)**
- `render.yaml` solo listaba `https://gdmfac-frontend.onrender.com`. El navegador
  **bloqueaba toda petición desde `https://hcgm.com.mx/erp`** antes de que
  saliera, login incluido. Las contraseñas nunca estuvieron mal.
- Fix: `CORS_ORIGIN` con los tres orígenes (Render + `hcgm.com.mx` +
  `www.hcgm.com.mx`; con y sin www son orígenes distintos para el navegador).
  `parseArray` ya separaba por coma.

**Manual: 9 iconos (commit `63dff68`)**
- La tabla de iconos estaba incompleta **y con dos etiquetas equivocadas**:
  la cartera verde decía "Abonos/saldo" cuando es **Complemento de Pago**; el
  naranja en borrador decía "Descartar" cuando es **Cancelar factura**; y faltaba
  por completo el **ámbar `coins` "Ver saldo y aplicaciones"**.
- Se corrigió contra la fuente canónica del repo (`scripts/generate-icons-guide.ts`)
  y contra `Invoices.tsx`. La tabla dibuja los 9 iconos con los mismos paths
  Lucide que usa la app.

**Landing (commit `61f046b`)**
- Las 12 tarjetas de "Módulos incluidos" pintaban su icono con el mismo índigo
  plano. Ahora cada una usa el color con el que ese módulo aparece **dentro del
  sistema** (acento del menú o color del icono en facturas), para que quien entra
  reconozca lo que vio. "Facturación CFDI 4.0" pasa de `FileText` al sello morado
  (`Stamp`), que es el icono real con el que se timbra.

### Decisiones / gotchas

- **La lección de CORS ya estaba escrita en el README** (§ "10 errores", punto 1,
  desde el 07-02) pero el `render.yaml` nunca la siguió al agregar el hosting de
  México. Documentar un gotcha no lo previene: hay que verificarlo por origen.
- **Un 401 NO prueba que una ruta exista.** Al validar el endpoint nuevo, dio
  `401` y pareció confirmar el deploy; una ruta inventada (`/reports/ruta-inventada`)
  daba **el mismo 401**, porque `router.use(authenticateToken)` corre antes del
  match de ruta. La prueba concluyente fue otra (hash del bundle, bytes del PDF).
  Regla: verificar con un control negativo, no con el happy path.
- **`canAccess` es fail-open**: `GROUP_MODULES[g] || GROUP_MODULES.ADMIN_ALL`. Si
  se borra un grupo del mapa y algún usuario lo tiene en BD, **vería TODO**. Por
  eso ALMACEN/COMPRAS/TESORERIA se conservan aunque ya casi no tengan módulos.
  Combinado con el default `ADMIN_ALL` de la columna `work_group` (07-13), un
  usuario sin grupo ve todo lo que exista en el mapa.
- **La rama `almacen` NO se debe sincronizar a ciegas con `main`**: conserva los
  14 módulos a propósito. Un `merge main → almacen` le borraría POS e inventarios.
- Vite **no empaqueta** un módulo sin referencias: al quitar la ruta y el import,
  `PointOfSale.tsx` desapareció del bundle (verificado buscando "venta de
  mostrador" en el JS servido).

### Consecuencia
GDM_FAC quedó como sistema de facturación puro, sin anunciar nada que no opere.
Accesos restaurados desde `hcgm.com.mx`. Manual publicado y consultable desde la
landing. Todo verificado en producción por evidencia (hash de bundle, bytes del
PDF, cabecera CORS por origen), no por "responde 200".

**Pendiente para facturar de verdad: dar de alta los clientes reales.** Además,
Productos aún muestra campos de **mayoreo y existencias (stock)** con textos que
citan el Punto de Venta — son de ALMACEN y siguen visibles en facturación.

---

## 2026-07-16 (tarde) — Reportes PDF, Usuarios por ADMIN, contrato con e.firma y bitácora

### Contexto
Cuatro pedidos encadenados: (1) reportes de resumen mensual y de facturas no
pagadas, en PDF dentro del navegador; (2) que el ADMIN de empresa pudiera dar de
alta a sus USER; (3) un contrato de prestación de servicios anclado en T&C y
firmado con la e.firma del contratante; (4) una bitácora confidencial del USER
con reporte mensual por correo.

El punto (2) reveló que **la premisa no se sostenía**: `/admin/users` era
exclusivo del SUPER_ADMIN (`requireSuperAdmin`), así que un ADMIN de empresa no
podía crear usuarios — dependía de HCGM para cada alta. Hubo que construirlo.

### Qué se hizo

**Reportes PDF (commit `a3b7e7c`)**
- `GET /reports/sales-summary/pdf`: por mes y año — venta, cobrada, no cobrada y
  **adeudo acumulado** (suma corrida), con subtotal por año y total general.
- `GET /reports/unpaid/pdf`: TODAS las facturas con saldo, lista plana
  cronológica. A diferencia de Cobranza detallada (agrupa por cliente y filtra
  saldos > $0.20), aquí solo se descarta el redondeo (>= $0.01). Columna de días
  de antigüedad, ámbar > 30, rojo > 90.
- Se sirven `inline` y se muestran DENTRO de la página en un `<iframe>` con blob
  (mismo patrón que la vista previa de facturas), no se descargan.
- "Cobrada"/"pagado" = pagos timbrados + NC, el MISMO criterio de
  `getSalesDetailReport`, para que los tres reportes reconcilien.

**Módulo Usuarios — `/team` (commit `bbe3e38`)**
- El ADMIN da de alta/baja a los USER de SU empresa; contraseña temporal que se
  muestra UNA vez.
- Tres reglas sostienen el aislamiento: `company_id` SIEMPRE del JWT (nunca del
  body), todo query lleva `AND company_id = <mía>` (un id ajeno → 404, no opera),
  y el rol va **fijo a USER** (un ADMIN no crea otro ADMIN).
- Gateado por ROL en el frontend (`CompanyAdminRoute`), no por grupo de trabajo:
  gestionar usuarios es autoridad, no un módulo más.

**Contrato con e.firma (commit `7d7c1ea`)**
- Tabla `service_contracts` + `/contract`, `/contract/sign`, `/contract/verify`.
- Se REUSAN las primitivas de e.firma de `modules/manifest` (`parseCertificate`,
  `openPrivateKey`) exportándolas, en vez de copiarlas.
- Se guarda el **texto íntegro + SHA-256**, no solo un "acepté": la firma es
  sobre el texto exacto; sin él no se puede verificar después y no vale como
  prueba.
- La `.key` nunca se persiste; la contraseña tampoco entra al `audit_log`.
- ⚠️ **El texto legal está PENDIENTE**: 8 cláusulas con bloques
  `[PENDIENTE — texto legal]`. Exportado a `docs/CONTRATO_TYC_BORRADOR.docx`,
  generado desde el MISMO archivo que firma el sistema para que no diverjan.

**Bitácora + reporte mensual (commit `2761c4d`)**
- `user_activity_log` + `users.monitoring_enabled/_email`. **Se registra a TODOS;
  el interruptor solo controla el ENVÍO del reporte** — así lo dice la cláusula
  SEXTA, y además si el monitoreo se activa después, el historial ya está.
- Registro por **middleware global**, no llamadas por módulo: si dependiera de
  recordar `log()` en cada ruta nueva, la bitácora tendría huecos justo donde
  importa. Registra en `res.on('finish')`, cuando `req.user` ya está poblado.
- Cron día 1 06:00 (tras el cierre de facturación de las 00:15, para no competir
  por el pool ni el SMTP). El reporte va SOLO a `monitoring_email`.

### Decisiones / gotchas

- **El control negativo por fin se aplicó bien**: `/reports/ruta-inventada/pdf`
  → 404 (con token), mientras los reportes reales dan 200 con magic `%PDF-`.
  Comparar contra una ruta inventada es lo que distingue "existe" de "responde".
- **Se probó la firma REAL sin e.firma del SAT**: se generó una de prueba con
  openssl (RFC en `x500UniqueIdentifier`, `.key` PKCS#8 cifrada). El primer
  intento dio 400 — el error era del que probaba, no del código: se usó el RFC
  de un CLIENTE en vez del de la empresa contratante. O sea, la validación que
  impide que un tercero firme por la empresa **funciona**.
- **`day` es palabra reservada en Postgres**: `TO_CHAR(...) day` como alias sin
  `AS` es error de sintaxis. Habría explotado el día 1 a las 6 AM dentro del
  cron, en silencio. Lo atrapó la prueba del reporte, no el typecheck.
- **`last_login_at` no existe; la columna es `last_login`** (error nº5 del
  README otra vez). Lo atrapó el smoke, no el compilador.
- Chromium headless **no trae visor de PDF**: el `<iframe>` sale en blanco en las
  capturas automatizadas. No es bug — se verificó que el iframe recibe el blob y
  no hay errores de consola; el mismo patrón ya opera en la vista previa de
  facturas.

### Consecuencia
GDM_FAC cierra la etapa con: reportes de cobranza completos, autonomía del ADMIN
para gestionar su equipo, base legal firmable con e.firma y bitácora de auditoría
con reporte mensual opt-in.

**Bloqueantes antes de operar de verdad:** el texto legal del contrato,
`PLATFORM_COMPANY_RFC` (hoy el contrato saldría con el RFC del prestador en
blanco), `ENABLE_BILLING_CRON=true` (sin eso el reporte mensual NO se envía) y
SMTP configurado.

---

## 2026-07-17 — 🟢 Primer timbre real. GDM_FAC operando en producción con GRUPO HCGM

### Contexto
Día completo: arreglos y ajustes previos, paso al ambiente productivo del SAT
(vía SW Sapien PRODUCTION), y el **primer CFDI 4.0 real timbrado y validado en
el portal SAT** — UUID `a2a39f86-5fa7-4855-88d9-23a351da1383`, folio B-000001,
GRUPO HCGM → cliente CEMJ7902287G3.

### Lo que se puso en producción durante el día

**Timbrado idempotente y a prueba de carreras (`12f6651`)** — el requisito
bloqueante de la Fase 4 móvil, y que también protege a la web:
- El reintento tras respuesta perdida devuelve el resultado (con `already_stamped`)
  en vez del error confuso "ya está timbrada". El operador recibe su PDF y XML.
- Reclamo atómico contra el doble timbrado por doble toque simultáneo:
  `UPDATE ... WHERE stamping_started_at IS NULL`. Postgres decide el ganador,
  no un `if`. Verificado con 2 peticiones EN PARALELO: 1 éxito + 1 conflicto,
  1 solo timbre consumido.
- Decisión de diseño: se usó una columna TIMESTAMP y no un status `STAMPING`
  porque medio sistema filtra con `status NOT IN ('CANCELLED','DRAFT')` y un
  estado nuevo contaría como venta real en todos los reportes.
- No se creó tabla `idempotency_keys` (patrón Stripe): el `invoiceId` YA es
  clave de idempotencia natural (existe como DRAFT antes de timbrarse).

**Autollenado del CSD desde el .cer (`632491e`)** — evita teclear el
No. Certificado (20 dígitos) a mano. Reusa `parseCertificate` del manifiesto:
lee serial, RFC, razón social y vigencia; opcionalmente verifica que la `.key`
corresponda al `.cer` y que la contraseña abra. Avisa ANTES de guardar si el
RFC no coincide con la empresa, si el certificado vencido, o si la .key no
corresponde. **Confirmado con el CSD real de HCGM: cert `00001000000717077906`
vence 2029-07-04**, autollenado correctamente.

**Correción del pedido original**: el usuario pidió leer la vigencia "al poner
el .key"; se aclaró que **la vigencia NO está en el .key** (es solo llave
privada cifrada, sin metadatos), vive en el .cer.

**Foco arreglado en Editar empresa (`d630b28`)** — bug clásico de React: se
definía un componente `F` DENTRO del modal; cada tecla remontaba el input y se
perdía el foco tras un carácter. Se sacó `Field` a nivel de módulo. Verificado
tecleando `PROLONGACION` letra por letra: se capturó completo, foco retenido,
Tab avanza al siguiente campo. Se dejó comentario prominente para que nadie
vuelva a meter el componente adentro.

**Editar rol/grupo/nombre + borrado protegido (`a9db09b`)** — el SUPER_ADMIN ya
podía cambiar rol via API pero faltaba UI, y no existía borrado definitivo.
La base de datos dio una lección: **8 tablas apuntan a users(id) con ON DELETE
NO ACTION** (companies.csd_uploaded_by_user_id, service_contracts.signed_by_user,
sw_manifests, pos_sales, monthly_invoicing, prepaid_stamp_purchases,
users.created_by_user_id, users.monitoring_set_by). Un DELETE ciego reventaría
con FK violation; pero además esas FK guardan **evidencia fiscal de 5 años**.
Decisión: se cuenta el historial ANTES de borrar y se responde 409 con la
explicación útil: *"No se puede borrar a X: creó otros usuarios: 1. Dalo de
baja en vez de borrarlo."* — no un mensaje opaco de constraint.

**Nuevo endpoint `wipe-operations` (`1370097`)** — reemplaza `reset:company`
que estaba roto. Ese script y su gemelo `reset-operations` olvidaban 4 tablas
(stamp_usage, pos_sales, pos_sale_items, cfdi_validations) y fallaban con
"current transaction is aborted" sin decir por qué. El nuevo:
- Orden derivado del **mapa REAL de FKs**, no de la memoria
- Usa `transaction()` del proyecto (BEGIN/COMMIT/ROLLBACK/release)
- Si algo falla: rollback total + mensaje CONCRETO (qué tabla, qué FK)
- Confirmación server-side de RFC + `dryRun`
- Bug atrapado por la prueba: `pos_sale_items.pos_sale_id` no existe; la
  columna real es `sale_id`. El mensaje del endpoint lo dijo textual y hubo
  que corregir solo un nombre.
- Verificado end-to-end contra BD con datos "sucios" (2 facturas timbradas,
  stamp_usage, pac_stamps): todo a 0, usuarios intactos, folio reseteado.

**Vaciado de la BD productiva de GRUPO HCGM (SQL directo, no endpoint)** — el
usuario prefirió correr el SQL desde Shell de Render con BEGIN/COMMIT manual y
verificación de RFC en un DO block. Se guardaron **empresa + usuarios + CSD +
contrato + datos de emisor**. Se borraron 6 facturas capturadas, 4 clientes,
7 productos. Folio reseteado a 1. Sin errores.

**Corrección: extractor de CIF partía las palabras concatenadas (`1ce0c09`)** —
en la PRIMERA factura real timbrada aparecieron `PROLONGACIONADORATRICES`,
`VILLATERESA`, `RINCONDEROMOS` — datos pegados en la BD. Verificado que NO era
bug del PDF (concatena bien con `join(' ')`, `join(', ')`) sino del extractor
de CIF: el PDF del SAT no trae espacios reales entre tokens de vialidad y
pdfjs los devuelve pegados. Solución con post-procesamiento **conservador**:
- Diccionario de prefijos de vialidad (PROLONGACION, AVENIDA, BOULEVARD…) y
  localidad (RINCON, VILLA, SAN, SANTA, LOMAS…) + preposiciones (DEL, DE, LA…)
- Solo actúa cuando la cadena empieza con prefijo del diccionario
- Preposiciones LARGAS primero (DEL antes que DE), o `DELCASTILLO` se parte
  como `DE + LCASTILLO` sin alcanzar DEL
- NO busca preposiciones EN MEDIO del resto: `RETORNOMORELOS` se partiría
  como `MOR + EL + OS` con `EL`. Perdemos `LOMASDELCASTILLO` al 100% pero
  salvamos `RETORNOMORELOS`. Trade-off consciente
- 22 casos probados incluidos GUADALAJARA, AGUASCALIENTES, TEPATITLAN,
  MONTERREY — TODOS intactos. Las 3 cadenas reales del incidente — SEPARADAS
- **LIMITACIÓN documentada**: solo arregla cargas NUEVAS. Los datos ya en BD
  y la factura B-000001 timbrada quedan como están (CFDI timbrado es
  inmutable ante el SAT). Se corrigen a mano en el modal o con UPDATE.

### Configuración de producción aplicada por el usuario

Variables de Render en `gdmfac-backend`:
- `PAC_PROVIDER=SW_SAPIEN` (antes: MOCK)
- `SW_SAPIEN_ENV=production` (antes: sandbox)
- `SW_SAPIEN_TOKEN` productivo cargado
- `PLATFORM_COMPANY_RFC=GHC1707275Y0`

**Arquitectura A + B para operar** (acordada):
- **Producción real** en `hcgm.com.mx/erp` + backend `gdmfac-backend` con
  RFC `GHC1707275Y0` y `SW_SAPIEN_ENV=production` → timbres del paquete real
- **Ambiente de pruebas** en `gdm-almacen-backend` con `SW_SAPIEN_ENV=sandbox`
  y RFC `EKU9003173C9` (ESCUELA KEMPER URGATE) → timbres sandbox gratis
- El código YA protege contra RFC equivocado (`pac.service.ts:238`): en
  sandbox rechaza cualquier RFC que no sea EKU; en production nunca se
  llamaría al PAC con EKU porque el CSD no correspondería

### El bug del reset:company que se dejó vivo

`reset:company` original (`backend/scripts/reset-company.ts`) y su endpoint
`reset-operations` siguen rotos. Se agregó `wipe-operations` como reemplazo
en vez de tocar el viejo, para no romper llamadas existentes. Convendría
alinearlos en una sesión futura.

### Lo que quedó pendiente y quiénes son las prioridades

**Bugs conocidos con la solución escrita:**
- Punto 4 documento: respaldo `RFC_DDMMAA_DDMMAA` en Paquetes fiscales — la
  infraestructura (`/archive/invoices.zip`) ya existe, falta la UI y el
  nombre partido a 100k XML
- Punto 5-6 documento: leyenda "emitido desde Grupo HCGM" + logo miniatura
  en el PDF — cuidado con `PDFKit + emojis` (error nº7 del README)
- Orden de campos en Cargar CSD: número entre password y vigencia
- Datos ya pegados en BD de GRUPOHCGM: se corrigen con UPDATE directo

**Aplicación móvil (Android/iOS)** — `docs/movil/READMEAPIFAC.md` y `docs/movil/bitacoraapifac.md`
mantienen el estado: **cero código**, decisiones tomadas (Capacitor 8.4.2,
solo facturación, caché de lectura). La Fase 4 móvil ya está desbloqueada
porque el timbrado idempotente se subió hoy. **El usuario pidió expresamente
retomar esto** después de operar en real y estabilizar. iOS/Mac exige App
Store o TestFlight (no sideload como Android).

### Consecuencia

**GDM_FAC operando en producción real ante el SAT con GRUPO HCGM.** Todo el
código del día pasó por prueba real, no solo compilación. Los bugs que
salieron —datos pegados del CIF, foco perdido en edición— eran reales pero
localizados, con arreglos verificados. La base de HCGM quedó limpia para
recibir clientes reales.

**Cierre del día 2026-07-17: 11 commits, 1 CFDI timbrado y validado en el
portal SAT.** Descanso hasta mañana con lista clara de prioridades.

---

## 2026-07-21 · 2026-07-22 — V2 nace: Carta Porte 3.1 + Super Lector XML

**Rama nueva**: `v2-carta-porte` (basada en `origin/main`), directorio de
trabajo `E:\Obsidian\GDM_FAC_2`. V1 (`origin/main` + `hcgm.com.mx/erp`) NO
se toca durante todo el trabajo — sigue timbrando en producción.

### Contexto
El usuario tenía dos productos divergentes en Render:
- **GDM_FAC** (gdmfac-*) — el bueno, facturando real, ordinal `origin/main`
- **GDM_ALMACEN** (gdm-almacen-*) — sandbox con Inventarios + Carta Porte 3.1 + Super Lector construido a lo largo de las semanas anteriores, rama `gdmalmacen-main` del mismo directorio E:\Obsidian\GDM_FAC.

Después de afinar el complemento CP en gdmalmacen, decisión: **crear V2 de
GDM_FAC** trayendo SÓLO los módulos de CP + Super Lector + Mercancías (NO
inventario ni POS). Base de trabajo aislada para probar todo local antes de
tocar Render.

### Preparación (día 1)

- **Clone limpio** de `origin/main` a `E:\Obsidian\GDM_FAC_2\`.
- **Nueva rama** `v2-carta-porte`.
- **Copia selectiva** desde `gdmalmacen-main` (dir `E:\Obsidian\GDM_FAC`):
  - Backend: `modules/carta-porte/` completo (17 archivos: services, routes, catalogs, builder XML, validator), `modules/xml-super-import/` (2 archivos), migraciones `2026-07-18_carta_porte.sql` + `2026-07-18b_cp_lugares.sql` + `2026-07-18c_cp_mas_catalogos.sql` + `2026-07-20_nomina_imports.sql` + `2026-07-21_cp_mercancias.sql`.
  - Frontend: 9 pages (`CartaPorte*.tsx`, `SuperXMLImport.tsx`, `CartaPorteMercancias.tsx`), componentes `LugarPicker.tsx` y `CatalogPicker.tsx`.
  - PDF service completo desde gdmalmacen (con hoja de CP + contrato).
  - `api.ts` completo (superset — métodos huérfanos = dead code inofensivo).
- **App.tsx**: agregadas rutas `/carta-porte`, `/carta-porte/*`, `/xml-super-import`, `/invoices/:invoiceId/carta-porte`.
- **app.ts backend**: montadas 7 rutas nuevas + monta xml-super-import.
- **Layout.tsx**: agregados items en sidebar.
- **Package.json**: agregada dep `xmllint-wasm@^5.2.0`.
- **Migration guard**: `2026-06-20_pkg_flex_price.sql` fallaba en fresh install porque UPDATE sobre `stamp_packages` antes de que la tabla exista. Envuelto en `DO $$ IF EXISTS ... END $$` idempotente.
- **Ajuste api.ts**: bug de sessionStorage vs localStorage — token guardado en session pero interceptor axios leía de local → 401 loop. Fix: interceptor lee de `sessionStorage.getItem('token') || localStorage.getItem('token')`.
- **Ajuste Team.tsx / AdminUsers.tsx / AdminCompanies.tsx / Reports.tsx**: se copiaron de gdmalmacen porque usan nuevos métodos del api.ts.
- **Eliminado PointOfSale.tsx** — fuera de scope V2.

Commit inicial: 47 archivos, 1 commit en rama local, sin remoto ni deploy.

### Setup local (Windows, día 1 tarde)

Requisitos verificados:
- Intel i3-9100 4C/4T · 64 GB RAM · 927 GB libres en E: · Node v24.16.0 · npm 11.13 · PostgreSQL 16 corriendo como servicio Windows.

**Reset de password postgres** (usuario olvidó la que puso al instalar) —
edición de `pg_hba.conf` con `trust` temporal + `ALTER USER postgres WITH
PASSWORD 'gdmfac2local'` + restore. Ejecutado por el usuario en PowerShell
admin (Claude bloqueado por classifier para tocar servicios de sistema).

**Creación BD** `gdmfac_v2` + extensión `pgcrypto`. **Migraciones**: 25
aplicadas sin errores incluida la migración guard del pkg_flex_price.
**Bootstrap** creó empresa `GRUPO HCGM S.A. DE C.V.` (RFC GHC1707275Y0) +
admin `admin@gdmfac2.local` + 16 productos + 6 clientes de ejemplo.

**Arranque**:
- Backend en `localhost:3001` (background bash task) — Redis no disponible, corre en modo degradado.
- Frontend Vite HMR en `localhost:5173` — `.env` con `VITE_API_BASE=http://localhost:3001` (bug: primero puse `VITE_API_URL` que no existe, error HTTP 500 en login).

### Iteración 1 — UX del formulario CP

- **Pickers de plantilla** agregados a Mercancías, Vehículo, Aseguradora, Figura de transporte (además del Lugar que ya tenía). TemplatePicker genérico inline (rose/amber/sky).
- **Fix picker de Figura**: mapping usaba `nombre_figura`/`rfc_figura` pero backend regresa `nombre`/`rfc`. Se llenaban solo tipo y licencia; ahora los 4 campos.
- **Verde suave** (`bg-emerald-50`) en campos vacíos del modal Lugares (Calle, No. exterior, Localidad, Municipio) para señalar "el XML no lo trajo, captura manual". Leyenda "Verde = falta capturar" arriba del bloque Domicilio.

### Iteración 2 — Bug del precio del producto

- Editar un producto y cambiar `basePrice` a 0.01 no persistía. **Causa**: controller pasaba `req.body` tal cual a `productsService.updateProduct`, pero el service busca `data.base_price` (snake_case). Frontend siempre mandó `basePrice`. Silenciosamente ignorado.
- **Fix**: normalizar 12 campos camelCase → snake_case en el controller antes de llamar al service.

### Iteración 3 — Super Lector modo lote

- Frontend acepta hasta 5 archivos en el drop-zone / input.
- Al procesar, se **detectan todos**, se **dedup client-side** por clave natural entre archivos, y se hace 1 sola llamada `POST /xml-super-import/check-existing` al backend para saber cuáles ya están en BD.
- Preview consolidado con 7 secciones (parties · productos · mercancías · lugares · vehículos · aseguradoras · operadores) con checkbox por ítem. Los que ya existen aparecen verdes y desmarcados.
- Un click "Importar lo seleccionado" → `POST /xml-super-import/apply-selected` con listas explícitas → backend crea cada ítem con dedup guard.

### Iteración 4 — PDF de Carta Porte

Copiado el formato SAT que muestra el usuario (imagen de otro sistema
comercial). Layout resultante:
- **Hoja 1**: CFDI normal (emisor, receptor, conceptos, totales, timbre) — sin cambios.
- **Hoja 2**: *Complemento Carta Porte 3.1* — título con barra celeste + QR (esquina superior izq.) + info block a la derecha (Versión, Núm. documento en rojo, IdCCP, Folio fiscal, RFC PAC, No. cert. SAT, Fecha timbrado, Lugar expedición). Barras oscuras 2-col con Transporte Internac / Distancia. Secciones Iformación Autotransporte, Aseguradora Resp. Civil, Vehículo (tabla), Figuras (tabla), Ubicaciones (tabla + domicilio expandido debajo), Mercancías (una tabla por cada).
- **Hoja 3**: `CONDICIONES DEL CONTRATO DE TRANSPORTE QUE AMPARA ESTA CARTA PORTE` con las 14 cláusulas completas (PRIMERA a DÉCIMA CUARTA).

**Lookup automático clave→nombre** en el PDF: `sat_cp_colonia` (por CP + clave), `sat_cp_municipio` (por estado + clave), `sat_cp_localidad`, `sat_catalogs` c_Estado. Formato `(clave) Nombre` — así por ejemplo `(NLE) Nuevo León`, `(2954) Ciénega de Flores Centro`.

### Iteración 5 — Módulo Mercancías separado de Productos

Regla del usuario: "las mercancías son solo lo que se transporta, no le
pertenece a la empresa. Los productos sí, por separado. Ya que en determinado
momento se deben de especificar las mercancías para las inspecciones, ya que
tal vez por falta de alguna medida o dato, pueden enfrentar multas".

- **Migración `2026-07-21_cp_mercancias.sql`**:
  - `cp_mercancias_catalog` — plantilla reusable, uniq por (company, claveSat, desc_normalizada, cliente_rfc). Contador `veces_transportada` + `ultima_vez`.
  - `cp_mercancias_movimiento` — bitácora por viaje. FK a `invoices`; guarda remitente/destinatario/fecha para rastro fiscal.
- **Backend**: `mercancias.service.ts` con `saveMercancia()` upsert + insert, `mercancias.routes.ts` con GET catálogo/bitácora + DELETE.
- **Frontend**: nueva página `/carta-porte/mercancias` con tabs Catálogo | Bitácora. Card 📦 en Super Lector con checkbox y listado.
- **Preset fiscal `auto_carga`** — Super Lector marca conceptos con SAT `78101xxx` o retIva>0 con preset IVA 16% + Ret. IVA 4% automático.

### Iteración 6 — Sidebar V2 con iconos 3D

Orden solicitado y aplicado:
1. 🏠 Dashboard · 2. 🧾 Facturas · 3. 🚚 Carta Porte (colapsable con 📍🚛🛡️👨‍✈️📦) · 4. 📉 Notas de Crédito · 5. 📦 Productos · 6. 👥 Clientes · 7. 📥 Lector de XML · 8. 📊 Reportes · 9. 📜 Contrato.

Iconos emoji con CSS `drop-shadow` para efecto 3D. `Usuarios` OCULTO en V2. `Datos de la empresa` NO va en sidebar — vive en el modal top bar `DATOS DE MI EMPRESA` (usuario pidió quitar la duplicidad después de haberlo agregado).

### Iteración 7 — Formulario CP autofill total

- **Fecha/hora salida-llegada** split en 2 inputs (date + time) porque `datetime-local` se cortaba visualmente en Chrome (usuario reportó screenshot con "07/21/2026 , -").
- **CP autofill total**: al escribir CP 5 dígitos, colonia/municipio/localidad se convierten en **comboboxes** con opciones del catálogo SAT. Estado auto-set por rango de CP (2 primeros dígitos → tabla oficial 32 estados). Debajo de cada combo aparece `Clave SAT: XXX` en **rojo pequeño** (tipografía monospace).
- **Estado read-only**: usuario dijo "aquí no hace falta combobox" — se muestra el nombre completo del estado inferido (ej. "Nuevo León") en read-only y la clave `NLE` en rojo debajo.
- **Opción "Otra no especificada"** en cada combo por si no está en catálogo.

### 🚨 Bug crítico corregido — seed CP con columnas invertidas

Descubierto al probar CP 66645 (Nuevo León): el combo de colonia decía "0 opciones" a pesar de que el seed cargó 144,718 filas. Investigación:

```sql
SELECT clave, codigo_postal, descripcion FROM sat_cp_colonia LIMIT 3;
-- clave | codigo_postal          | descripcion
-- 0001  | Tetitla la Gallera     | 16514
-- 0001  | Zona Centro            | 20000
```

Las columnas `codigo_postal` ↔ `descripcion` estaban intercambiadas — los CPs vivían en `descripcion`, los nombres en `codigo_postal`. Bug del script Python `generate-carta-porte-seed.py` heredado de gdmalmacen.

Verificado con `SELECT COUNT(*) FILTER (WHERE descripcion ~ '^\d{5}$')` = 144,718 (todos). Mismo patrón en `sat_cp_municipio` y `sat_cp_localidad` (estado ↔ descripcion swap).

**Fix aplicado**: SWAP en las 3 tablas (script en `scratchpad/fix_colonia.sql` y `fix_muni_loc.sql`). Después del fix:
- CP 66645 → 5 colonias (Padilla, Jardines Del Virrey, Parque Industrial Huinalá, Bosques de Huinalá, Hacienda Del Carmen).
- CP 66600 → colonias reales de Nuevo León (Apodaca).
- Municipio 006 en NLE → "Apodaca" (antes daba 0 filas).

**⚠️ IMPORTANTE**: este mismo bug existe en la BD de producción de Render (mismo seed original). Cuando se despliegue V2 a Render, se debe correr el mismo SWAP allá antes de que la UI funcione.

### Iteración 8 — Ampliación de columnas geo

Migración `2026-07-21b_cp_ubicaciones_widen.sql`: amplió `colonia / municipio / localidad` de `VARCHAR(4)` a `VARCHAR(60)` en `cp_ubicaciones`, `cp_lugares` y `cp_figuras`. El schema original asumía siempre clave (4 chars). Ahora acepta clave o nombre libre sin truncar.

### Iteración 9 — Datos de la empresa (emisor)

- Nueva página `/company` (`CompanyProfile.tsx`) con formulario editable de datos fiscales + domicilio fiscal + `ManifestSigner` incrustado.
- **Retirada del sidebar después** cuando el usuario notó que duplicaba el modal del top bar. El componente `ManifestSigner` ya vivía en `IssuerModal` — no se duplica el flujo del manifiesto.

### Iteración 10 — Timbre fiscal con sellos íntegros

Bug en `pdf-helpers.ts`:
- `abbrev()` cortaba sello a `first60…last20` (perdía firma completa).
- `lineBreak: false + ellipsis: true` cortaba a 1 renglón.
- Cadena original NO incluía `SelloCFD` como exige Anexo 20 §III.B.

Fix:
- Nueva opción `wrap: true` en helper `kv()` — permite multilínea con `doc.y` para calcular altura real.
- Sellos mostrados ÍNTEGROS.
- Cadena original con formato correcto `||1.1|UUID|Fecha|PAC||SelloCFD|NoCertSAT||`.
- Placeholder honesto `— pendiente: PAC en modo MOCK devuelve XML sin sellos —` cuando el sello viene vacío (evita confusión).
- `BLOCK_H` ajustado de 100pt a 180pt para reservar espacio del wrap.

### Iteración 11 — Ancho de columnas del PDF

- Columna "Datos" de Figuras tenía `w: W - 490` = 25pt → rompía "Licencia: LFD01120038" letra por letra. Ajustado a `w: W - 85 - 105 - 175 - 55` = ~95pt.

### Estado final V2 (2026-07-22)

- **Rama**: `v2-carta-porte` local, sin remoto.
- **BD local**: `gdmfac_v2` con 25 migraciones + seed CP con SWAP aplicado + 144K colonias + 2,453 municipios + 661 localidades + 33 configs vehiculares + bootstrap admin.
- **Backend** corriendo en localhost:3001 (background task, MOCK PAC).
- **Frontend** corriendo en localhost:5173 (Vite HMR).
- **Sin timbrado real**: `.env` con `PAC_PROVIDER=MOCK`. Cuando se quiera timbrar contra SW Sapien sandbox/prod, cambiar a `SW_SAPIEN` + token.

### Pendientes para llevar V2 a producción

1. **Deploy en Render** — 3 servicios nuevos (`gdmfac2-backend`, `gdmfac2-frontend`, `gdmfac2-postgres`) o rama del repo GDM_FACT existente. Decisión del usuario pendiente.
2. **Correr SWAP fix en Postgres de producción V2** (mismo bug del seed CP).
3. **Manifiesto SW Sapien** — HCGM ya firmó, solo falta el token en env vars del deploy.
4. **PAC real** — cambiar `PAC_PROVIDER=SW_SAPIEN` + `SW_SAPIEN_ENV=sandbox` (o `production`) + `SW_SAPIEN_TOKEN` en el env de Render.
5. **Actualizar manual de usuario** — refleja el nuevo sidebar, CP, mercancías, super lector.
6. **Marco legal del contrato para factura** — pendiente decisión de si se genera al inicio o se anexa al PDF.

### Consecuencia

**GDM_FAC V2** listo para pruebas finales locales con datos reales del contribuyente (subir XMLs reales de HCGM al Super Lector, generar CP, timbrar sandbox, descargar PDF). V1 sigue intacta en producción. Cero riesgo para la operación actual.

**Commits notables del período** (todos en rama local, sin remoto todavía):
- Feat inicial: port CP + Super Lector + Mercancías desde gdmalmacen (47 files)
- Fix update product basePrice (camelCase → snake_case)
- Fix pdf.service integrar CP + contrato (2 hojas)
- Fix sidebar 3D emojis + orden V2 + oculto Usuarios
- Feat CP autofill total con combos + clave rojo bajo cada campo
- Fix seed CP swap columnas (SQL directo BD, no versionado)
- Feat sellos íntegros wrap + cadena original Anexo 20
- Feat Datos empresa + ManifestSigner (luego retirado del sidebar por duplicidad)

---

## 2026-07-29 — Un catálogo que no siembra ya no tumba la facturación

### Contexto
`gdmfac-backend` llevaba ~14 horas sin desplegar. Render solo decía:

    Exited with status 1 while running your code

No es fallo de compilación: es el arranque. `start:prod` encadenaba seis pasos
con `&&` y los cinco scripts de datos hacen `process.exit(1)` ante cualquier
error, así que **un catálogo del SAT que no cargara dejaba el servidor sin
escuchar** — y sin decir cuál de los cinco había fallado.

Detrás de ese bloqueo venían atorados el saldo de clientes, el filtro de
permisos por modalidad y el aviso de timbrado simulado. También explicaba por
qué el sistema seguía en MOCK pese a tener bien las variables: el proceso vivo
era anterior a haberlas puesto.

### Dos intentos que no bastaron
1. **Migración `2026-07-28b` con guardas.** Llevaba doce `ALTER TABLE` sin
   comprobar que la tabla existiera. La había probado en base virgen —donde las
   migraciones de CP corren antes y crean todo—, y eso no probaba el caso real:
   una base con 27 días de historia y despliegues de CP a medias. Corregido con
   un bucle sobre `information_schema`; probado contra una base sin ninguna
   tabla `sat_cp_*`. **Era un error real, pero no era el único.**
2. Seguí buscando *cuál* script fallaba. Era la pregunta equivocada.

### Decisión
La pregunta correcta era **por qué un catálogo de apoyo puede tumbar la
facturación**. `scripts/arranque-produccion.js` separa lo que es requisito de lo
que no:

* **Migraciones → fatales.** Si el esquema no aplica, el código habla con una
  base que no le corresponde y puede corromper datos fiscales.
* **Catálogos y bootstrap → avisan y siguen.** Que falten deja un combo vacío
  en captura; no impide emitir ni timbrar. Tirar el servicio por eso es peor
  que el problema que evita.

Al final imprime qué pasos quedaron pendientes, qué significa en la práctica y
que se reintentan solos —todos son idempotentes—. Ese resumen es el diagnóstico
que no existía: el servicio se caía sin dejar rastro.

### Verificación
Se sustituyó `apply-cp-seed` por un stub que sale con código 1 —el fallo exacto
que teníamos— y el servidor **arrancó igual**: `/health` respondió con 441 s de
uptime. Con la cadena anterior, ese mismo fallo dejaba el servicio muerto.

### Consecuencia
Aplicado a los DOS productos: `beb229f` en GDM NEXO y `5d69e08` en GDM
Facturación. No cambia qué hacen los scripts ni su orden — cambia qué pasa
cuando uno falla.

**Pendiente:** no sabemos todavía cuál script fallaba en la base de producción.
Este cambio no lo adivina; hace que deje de importar para el servicio y que
quede escrito en el log del próximo arranque.

### Lección
Probar en base virgen no prueba producción. Una migración que corre sobre bases
en estados desconocidos no puede dar por hecho lo que hay — y un arranque no
debería tratar un dato de apoyo con la misma severidad que el esquema.

---

## 2026-08-17 — Nómina, primera capa: expediente del personal

### De dónde viene
El sistema de nómina que se integra (`D:\Obsidian\NOM_COM_1\nom_com_v2`) es
Express 5 + **sql.js** —SQLite compilado a WebAssembly— con las pantallas en
HTML sueltos de JavaScript plano. ~17,700 líneas, 16 tablas, una sola empresa.
Nada de eso se pudo portar tal cual.

Dos hallazgos que decidieron el alcance:

1. **El motor de cálculo vive en el navegador.** `calcISPT`, `calcIMSS`,
   `calcINFONAVIT` y la tarifa del Art. 96 están dentro de `nomina.html`,
   no en el servidor. En un sistema multiempresa eso es a la vez un problema
   de corrección y de seguridad: cualquiera puede cambiar su propio ISR desde
   la consola del navegador.
2. **El timbrado es simulado.** `POST /api/cfdi/:id/timbrar` dice, textual,
   "simula timbre PAC". Genera CFDI 4.0 + Nómina 1.2 pre-timbre, sin sello.

### Qué se hizo
La capa que el resto necesita para existir y que no dependía de ninguna
decisión pendiente:

* **`companies` NO se duplicó.** El sistema anterior traía su propia tabla de
  empresas con RFC, régimen, domicilio y CSD en base64. Todo eso ya existe en
  NEXO. Se le agregaron a `companies` los tres datos que sólo nómina necesita:
  `registro_patronal`, `prima_riesgo` y el factor de integración
  (`fi_aguinaldo_dias`, `fi_prima_vac_pct`), con los CHECK de los Arts. 72 LSS,
  87 y 80 LFT. Se dejan NULL a propósito: los mínimos se PROPONEN en pantalla,
  no se guardan solos — una empresa que da 30 días de aguinaldo con el mínimo
  puesto por omisión calcularía mal el SDI sin que nada se viera roto.
* **`nomina_empleados`** — expediente completo con los campos del CFDI 4.0.
  Un trabajador NO es un usuario del sistema: el 90 % de la plantilla nunca
  entra al ERP. Número de empleado y RFC únicos POR EMPRESA (en el sistema
  anterior eran globales porque atendía a una sola).
* **Lo que falta no bloquea el alta.** El trabajador entra el lunes y ese día
  muchas veces no se tiene el NSS. El expediente se guarda incompleto y el
  servicio dice qué le falta (`faltantes`), porque cada hueco es un timbrado
  rechazado el día de la primera nómina.
* **Del recibo timbrado al expediente.** El super lector de XML ahora saca el
  `nomina12:Receptor` completo, percepciones, deducciones y otros pagos.
  `POST /xml-super-import/nomina/proponer-empleado` **sólo lee**: devuelve lo
  rescatado, de dónde salió cada dato y qué falta. El alta va por el endpoint
  de siempre, con lo que la persona confirmó.
* **El nombre se parte con la CURP, no a ojo.** El CFDI trae "MARIA DE LOS
  ANGELES DE LA TORRE GARCIA" en una sola cadena. RENAPO construye las cuatro
  primeras posiciones de la CURP con reglas fijas, así que se prueban todos los
  cortes y gana el que las reproduce. Si ninguno cuadra, se marca `incierto` y
  la pantalla lo pide confirmar.
* **Nómina sólo la ve ADMIN_ALL.** Sueldos, CURP, cuentas bancarias y órdenes
  de pensión alimenticia. Abrirlo después a un grupo de RH es un renglón;
  recoger sueldos que ya se vieron, no.
* **Cero datos importados**, como se pidió.

### Verificación
* `npm test` — 17 pruebas del reparto de nombre contra la CURP, verde.
* `scripts/probar-nomina.ts` contra Postgres real — 19/19: duplicados, RFC de
  moral rechazado, CURP incompleta, NSS que no trae 11 dígitos, clave fuera del
  catálogo del SAT, INFONAVIT sin forma de descuento, candado de edición
  concurrente (409), baja anterior al ingreso, aislamiento entre empresas y los
  cuatro límites legales de los parámetros patronales.
* `tsc --noEmit` limpio en los dos lados; `vite build` OK.
* Endpoints en vivo: `/nomina/catalogos`, `/nomina/parametros` y
  `/nomina/empleados` responden; un usuario de VENTAS recibe **403**.

### Lo que se encontró probando
`fecha_baja` volvía como `2026-08-15T06:00:00.000Z`. Una DATE de Postgres llega
al driver como Date a medianoche local y al serializarse a JSON se convierte a
UTC — con el servidor en otro huso, la baja del 15 se vuelve el 14. Aquí no hay
instantes: son fechas de calendario, y el día en que alguien causó baja ante el
IMSS no puede depender de dónde corre el proceso. Las fechas salen con `TO_CHAR`
como texto `AAAA-MM-DD`, que además es lo que espera el `<input type="date">`.

### Pendiente, y por qué no se inventó
El cálculo (periodos, ISR, cuotas, subsidio) y los reportes están en blanco a
propósito. Dependen de cuatro decisiones que no me tocaba tomar solo: de dónde
salen las tarifas y la UMA, si el recibo se timbra con el PAC que ya usa la
facturación, qué periodicidades hacen falta el primer día y qué reportes se usan
de verdad. Un cálculo de nómina equivocado no se ve roto: se ve como un número.

---

## 2026-08-17 — Nómina, fase 2: parámetros por ejercicio, motor y calendario

### Las cuatro decisiones que faltaban, ya tomadas
1. Las tarifas **cambian cada año** → salen del código y entran a la base.
2. El timbrado **se queda en pre-timbre simulado**, para ver los errores del
   comprobante sin gastar timbres.
3. **Las tres periodicidades** conviven: semanal, quincenal y mensual.
4. **Todo entra** — préstamos, FONACOT, vacaciones, movimientos IMSS y
   acumulados — porque un mismo trabajador puede tener varios a la vez.

### El motor salió del navegador
En el sistema anterior `calcISPT`, `calcIMSS` y `calcINFONAVIT` vivían dentro de
`nomina.html`. Eso significa que cualquiera puede cambiar su propio ISR desde la
consola del navegador, y que dos personas con distinta versión del archivo en
caché calculan distinto. Ahora está en `backend/src/modules/nomina/motor.ts`,
sin tocar la base: recibe los parámetros del ejercicio y devuelve el recibo, de
modo que se puede probar contra casos derivados a mano.

### Las tarifas se versionan por año
`nomina_ejercicios`, `nomina_tarifa_isr` y `nomina_subsidio`. Son **globales**:
la UMA y la tarifa del Art. 96 son del país, no de la empresa — si cada empresa
tuviera la suya, dos empresas del mismo NEXO calcularían distinto el mismo
impuesto. Las edita SUPER_ADMIN.

La semilla de 2026 se copió tal cual del sistema anterior y nace
**`confirmado = false`**. Copiar no es verificar, y estos números deciden cuánto
se le retiene a cada persona: hasta que alguien los coteje contra el DOF y firme
—queda escrito quién y cuándo— la pantalla lo advierte.

`revisar()` detecta huecos entre renglones: una tarifa con un salto no truena,
simplemente deja de subir de renglón, y por eso hay que verlo antes.

### El calendario
`nomina_periodos` por (empresa, año, tipo, número). Semanal 1–53 —hay años con
53 semanas y truncar en 52 dejaría una sin poder pagarse—, quincenal 1–24,
mensual 1–12. Los días son los **del calendario**: la segunda quincena de
febrero tiene 13, no 15. Regenerar respeta los periodos ya cerrados.

### Grupo RECURSOS_HUMANOS
Ve nómina, el lector de XML —de ahí se rescata el expediente—, reportes y
mensajes. No ve facturación, clientes, almacén ni tesorería.

### El candado del registro patronal
Ya no basta con que el RFC del emisor sea el de la empresa: también tiene que
coincidir el **registro patronal** del complemento. Una misma razón social puede
tener varios registros ante el IMSS y el trabajador pertenece a uno; importarlo
bajo otro lo pondría a cotizar donde no está dado de alta. Si la empresa aún no
capturó el suyo, no hay contra qué comparar y la importación se detiene pidiendo
ese dato — que de todas formas se necesita para timbrar.

### Verificación
`npm test` — **73 pruebas verdes**. Las del ISR están derivadas a mano renglón
por renglón, no copiadas de la salida del código:

* base semanal 3,000 → mensualizada 13,028.571429 → renglón 5 →
  1,182.88 + 92.741429 × 17.92 % = 1,199.499264 → al periodo **276.20**
* base semanal 400 → el subsidio (407.02) se come el impuesto (77.749943) →
  ISR **0** y subsidio aplicado **17.90**, no los 407.02 completos

Contra el servidor en vivo: el ejercicio 2026 carga con 11+11 renglones y sin
avisos de coherencia; el calendario quincenal da 24 periodos con la segunda
quincena de febrero en 13 días; y los tres caminos del registro patronal —sin
capturar, distinto y coincidente— responden lo que deben. En el caso bueno, el
nombre "JUAN PEREZ LOPEZ" se partió contrastado contra la CURP (origen `xml`,
no `deducido`) y salieron los cuatro avisos correctos.

### Lo que encontró una prueba
`new Date('2026-02-30')` **no falla**: JavaScript lo desborda al 2 de marzo sin
decir nada. Un arranque de nómina capturado con un día inexistente se habría
corrido dos días y con él el corte de toda la plantilla. Ahora `aFecha()`
comprueba de ida y vuelta que la fecha reconstruida sea la que entró.

### Pendiente
Las pantallas: rejilla de prenómina, vista previa del CFDI, pre-timbre simulado,
cierre de periodo y los cuatro reportes (prenómina, vista previa de CFDI, ISR
por nómina, IMSS por nómina) con rango de periodos. Más préstamos, FONACOT,
vacaciones, movimientos IMSS y acumulados.

---

## 2026-08-17 (noche) — Nómina, fase 3: prenómina, cierre, CFDI y las tarifas del DOF

Cierra el ciclo que la fase 2 dejó abierto: ya se puede calcular un periodo,
revisarlo, cerrarlo y quedarse con los XML. Y los números por fin salen de
tarifas cotejadas, no copiadas.

### 1 · La rejilla dejó de resumir de más

Tenía cuatro columnas —días, ingresos, egresos, a cobrar— y con eso no se revisa
una nómina: para saber por qué a alguien le tocaron $2,096.65 había que abrir su
recibo. Ahora hay **columna permanente** para días, ingresos, otros ingresos,
total de percepciones, IMSS, ISR, préstamos, otras deducciones y neto.

El gravado y el exento se anotan **antes de sumarlos**, tanto en cada renglón
del desglose como en el pie. No es decoración: el CFDI los reporta por separado
y es contra eso que se cuadra la declaración.

Los cuatro botones de tipo de nómina pasaron de cajas altas a una línea. Cuatro
botones que sólo eligen un modo no necesitan un tercio de la pantalla.

### 2 · La prenómina se revisa en Excel

Dos hojas: la rejilla y los conceptos. Va con **lo capturado en pantalla**, no
con un recálculo que ignore lo que se acaba de teclear. Es como se revisa de
verdad: se ordena por departamento, se filtra a quien tuvo faltas, se compara
contra la semana pasada.

### 3 · El cierre, todo o nada

Congela los recibos con sus importes, abona préstamos y FONACOT, genera el XML
pre-timbre y marca el periodo — **en una sola transacción**. Un cierre a medias
es el peor estado posible: recibos guardados sin abonar los créditos, y el
trabajador pagando dos veces el periodo siguiente.

Los importes quedan **congelados**. Recalcularlos con los datos de hoy daría
otro número y dejaría sin explicación lo ya pagado.

Un índice único `(periodo, empleado)` impide dos recibos del mismo periodo: para
el SAT serían dos CFDI por el mismo pago, o sea ingreso duplicado.

### 4 · Pantalla CFDI

Los XML del cierre aterrizan ahí. Filtro por estatus, vista previa, descarga y
check de envío por correo, con los iconos del panel de facturas. **Sin timbrar**:
el PAC es un paso aparte porque cuesta timbres y deshacerlo exige cancelación
ante el SAT.

### 5 · El salario diario y el integrado venían al revés

Se mapeaba `SalarioBaseCotApor` al salario diario. Está mal **por definición**:
el SBC *es* el integrado (Art. 27 LSS). Mapear por nombre de atributo nunca iba
a salir bien. Ahora se asigna por el menor y el mayor, que es lo único que no se
puede confundir, y en la lista de empleados los dos importes van juntos y
rotulados, con aviso si el integrado quedó por debajo del diario —imposible: el
factor de integración nunca baja de 1—.

*Lo detectó el usuario mirando la pantalla, no una prueba.*

### 6 · Un ON CONFLICT sin índice detrás

El abono de créditos al cerrar usaba `ON CONFLICT (credito_id, periodo_id) DO
NOTHING` para que reintentar un cierre caído no descontara dos veces. **Ese
índice no existía.** Postgres rechazaba la sentencia con 42P10 y, peor, la
protección que el comentario prometía era ficción.

Migración `2026-08-17g`: índice único **parcial** —`WHERE periodo_id IS NOT
NULL`— para no estorbar a los abonos capturados a mano desde la pantalla de
créditos, que no cuelgan de ningún periodo y sí pueden ser varios.

*Un comentario que describe una garantía no es la garantía. Lo encontró la
primera prueba que ejecutó el cierre de verdad.*

### 7 · Las tarifas de 2026, cotejadas contra el DOF

Lo sembrado venía del sistema anterior marcado "PENDIENTE de cotejar", y **no
eran las de 2026**: la tabla mensual empezaba en `0.01 a 746.04` con cuota
`14.32` —la del ejercicio 2023— y la UMA venía revuelta, diaria `113.14` (2025)
con mensual `3,300.72` (2024). Como `113.14 x 30.4` no daba la mensual guardada,
las exenciones del Art. 93 y el tope de 25 UMA del Art. 28 LSS salían de dos
años distintos al mismo tiempo.

Se bajó el PDF oficial del SAT y se leyó. Ahora, con su fuente:

| Parámetro | Valor | Fuente |
|---|---|---|
| Tarifa Art. 96 — mensual, semanal (7 d), quincenal (15 d) | 11 renglones c/u | Anexo 8 RMF 2026, **DOF 28/12/2025**, apartado B fracc. II, IV y V (factor 1.1321) |
| Subsidio al empleo | **15.02%** de la UMA mensual, tope **$11,492.66** | **DOF 31/12/2025** |
| UMA | $117.31 diaria · $3,566.22 mensual | INEGI, **DOF 09/01/2026** |
| Salario mínimo | general **$315.04** · frontera norte **$440.87** | CONASAMI, 01/01/2026 |

**El subsidio ya no es una escalera.** Desde el decreto de 2024 es un importe
único hasta un tope; la revisión de coherencia seguía tratándolo como tabla de
once renglones, le exigía terminar sin techo —cuando el techo **es** el tope de
ingresos— y levantaba un aviso falso.

**Enero de 2026 no calcula igual.** El transitorio segundo manda **15.59%**
durante enero, porque la UMA se actualiza hasta febrero. Un renglón por año no
puede representar eso: el subsidio ganó vigencia por fechas y `cargar()` toma el
último día del periodo para elegir el renglón. Sin esto, un finiquito de enero
se calcularía con el subsidio de febrero. La revisión ahora agrupa por vigencia
—antes leía las dos como escalones consecutivos y reportaba un salto de
−11,492.65—.

**$535.65, no $536.22.** Los considerandos del decreto dicen 536.22, pero se
publicaron el 31 de diciembre, antes de que el INEGI diera la UMA el 9 de enero:
ese número sale de una UMA estimada de 117.43 y la real quedó en 117.31. Lo que
obliga el artículo es el **porcentaje** —"la cantidad que resulte de multiplicar
el valor mensual de la UMA por 15.02%"—, no la cifra de la exposición de
motivos. Se guarda el porcentaje junto al importe para poder rederivarlo cuando
la UMA se mueva, en vez de dejarlo congelado.

**Confirmado por el usuario el 2026-08-17**: se queda **$535.65**, "el que marca
la ley". Los 57 centavos de diferencia contra los considerandos no se adoptan.

**Consecuencia real**: para los 10 trabajadores de la prueba el ISR bajó de
**$1,796.20 a $466.32**. No es redondeo: con el tope del subsidio en $11,492.66
los diez caen dentro y les toca subsidio, cosa que con la tabla de 2023 casi
nadie alcanzaba.

### Verificación

Todo contra Postgres real, dejando la base como estaba.

* `npm test` — **108 unitarias**
* `scripts/probar-nomina.ts` — **19** (expediente, índices, concurrencia)
* `scripts/probar-cierre.ts` — **25** (el préstamo baja una sola vez, no se
  cierra dos veces, el XML declara CFDI 4.0 + nomina12 1.2 sin
  `TimbreFiscalDigital`, `Total` = neto y `Descuento` = deducciones)
* `scripts/probar-tarifas-2026.ts` — **15**

De esas 15, la que importa: **cada cuota fija debe ser el impuesto acumulado del
renglón anterior**. Es la prueba que caza un dígito volteado al transcribir 33
renglones a mano. Y el ISR se compara contra la aritmética del Art. 96 hecha
aparte:

```
420.95 + (10,223.22 - 7,168.52) x 10.88% = 753.30 mensual
menos subsidio 535.65 = 217.65 ; entre 4.342857 = 50.12 semanal
motor: 50.12  OK
```

La exención del salario mínimo se prueba por los **dos** lados: al mínimo no
retiene, y con cualquier otro ingreso gravado la pierde (Art. 93 Fr. XIV exime
al trabajador, no al concepto). La primera versión de esa prueba llamaba a
`calcularIsr` —aritmética pura del Art. 96— y por eso "fallaba": la exención
vive en `calcularRecibo`.

### Lo que costó una vuelta completa

El usuario reportó tres veces "no veo los cambios" con la pantalla vieja
enfrente. Ninguna era del código:

1. **El backend local llevaba una hora corriendo** y no tenía las rutas nuevas.
2. **`.claude/launch.json` decía puerto 5174** y `vite.config.ts` usa 5173.
3. **Se empujó a `origin/erp-unificado`, y Render construye `GDM_ALMACEN/main`.**
   Producción llevaba tres commits de retraso. El push de despliegue es
   `git push gdmalmacen erp-unificado:main` y **corre en la PC, no en el shell
   de Render** —allá el checkout sólo tiene `main` y responde
   `src refspec erp-unificado does not match any`—.

*Antes de dudar del código, comprobar que lo que el usuario mira sea el código.*

### Pendiente

**Reportes** es lo único del menú de Nómina sin construir: prenómina, vista
previa de CFDI, ISR por nómina e IMSS por nómina, con rango 1 a 53 / 1 a 24.

Y dos cosas que bloquean operar de verdad: la empresa **no tiene capturado su
registro patronal del IMSS** —sin él se calcula pero no se timbra— y el
**timbrado ante el PAC** sigue desconectado por decisión.

## 2026-08-20 — Plan de Contabilidad (diseño, sin código)

Se analizaron `GDM_NEXO_ana_contable.md` y `Catalogo_cTAS.md` (Anexo 24 RMF 2026).
Resultado: [PLAN_CONTABILIDAD.md](PLAN_CONTABILIDAD.md) — plan de 9 fases y bosquejo
de pólizas, depreciaciones y estados financieros.

**Correcciones al análisis** (se hizo sobre un ZIP anterior):
- Nómina NO está pendiente: `nomina_recibos` y el motor ya existen completos.
- Tesorería NO hay que reconstruirla: `bancos_cuentas/estados_cuenta/movimientos`
  ya son las `bank_accounts/bank_statement_*` que el análisis proponía crear.
- `nomina_imports` es ingesta de CFDI de terceros, no la nómina propia.

**Cambio de orden respecto al análisis:** catálogo y pólizas manuales ANTES del
motor de eventos. Una póliza automática no se valida sin poder leer una balanza.

Pendiente: 4 decisiones (buzón vs interna, numeración, saldos iniciales,
EDOSFINANCIEROS) antes de codificar la Fase 1.

## 2026-08-20 — Contabilidad FASE 1: catálogo de cuentas

**Migraciones:** `2026-08-20a_accounting_core.sql`, `2026-08-20b_grupo_contabilidad.sql`

Tablas nuevas: `nif_normas`, `sat_codigos_agrupadores`, `accounting_fiscal_years`,
`accounting_periods`, `accounting_accounts`, `accounting_account_equivalences`,
`company_accounting_settings`.

**679 códigos del Anexo 24 sembrados** (136 mayores + 543 subcuentas), con su
clasificación NIF. Se reportan ~347 subcuentas que el resumen NO detalla nombre
por nombre: NO se inventaron. Para completarlas hace falta el archivo oficial del SAT.

**Decisiones aplicadas:**
- `codigo` y `codigo_agrupador` son DOS columnas aunque hoy valgan lo mismo.
  Probado: re-numerar a `1102-001` deja el agrupador en `102.01`.
- `accounting_account_equivalences` permite empatar VARIOS catálogos externos.
- `es_complementaria` para contra-cuentas (171, 108, 116, 402, 503).

**Bugs encontrados y corregidos durante el desarrollo:**
- El fin de ejercicio salía ANTES del inicio cuando arrancaba en enero.
  Lo cazó el CHECK `fy_fechas` de la migración.
- El CHECK de `users.work_group` no conocía CONTABILIDAD: dar de alta al
  contador habría fallado. Lo cazó `probar-grupos-de-trabajo`.
- 402 y 503 no estaban marcadas como complementarias. Lo cazó la propia
  pantalla de revisión del catálogo.

Grupo de trabajo CONTABILIDAD + capacidades `contabilidad:catalogo|capturar|
asentar|cerrar`. `contabilidad:cerrar` NO se hereda por ser MANAGER.

Pruebas: `probar-contabilidad` 49/49, `probar-grupos-de-trabajo` 35/35.

Siguiente: FASE 2 — pólizas manuales y carga de la balanza anterior
(pendiente el archivo: viene en Excel y PDF).

## 2026-08-20 — Lector de balanzas (Excel y PDF)

`balanza-lector.service.ts` + `probar-balanza` (30/30).

Ruta `POST /accounting/balanza/analizar`: lee y revisa SIN guardar. Una balanza
que no cuadra no puede ser el saldo inicial de nada, y enterarse después
significa deshacer una póliza de apertura de cientos de renglones.

**Lo que enseñó el archivo real (PROKINESPORT, 343 cuentas):**

1. La fórmula del saldo final DEPENDE de la naturaleza:
   deudora `si+debe-haber`, acreedora `si-debe+haber`. Con una sola fórmula,
   110 renglones perfectos parecen mal capturados.
2. Una cuenta es HOJA si nadie cuelga de ella — NO por su código. `5-05-10-000`
   termina en -000 y es hoja: con la heurística del sufijo se pierden
   $7,517,589.43 de costos y la balanza parece descuadrada por 7 millones
   en vez de por 20 pesos.
3. Las sumarias no se suman: el archivo trae los dos niveles mezclados.

**El PDF sale sin separadores** (`-382.000.000.00-382.00` son 4 importes) y con
nombres partidos en 3 líneas. Se resuelve por los 2 decimales fijos + acumular
hasta juntar 4 importes.

**Ambigüedad real:** si el nombre acaba en dígitos se pegan al primer importe
(`...2024` + `1,653,827.35` → `20241,653,827.35`). El formato admite varias
lecturas válidas; NO se adivina. Se resuelve con la propia aritmética del
renglón, y si ninguna o varias cuadran, se avisa.

**Verificación:** los dos archivos son la MISMA balanza en dos formatos.
Los 343 renglones coinciden centavo por centavo entre PDF y Excel.

Los archivos de ejemplo NO están en el repositorio: son contabilidad real de
un tercero. La prueba se salta sola si no están.

## 2026-08-20 — Mapeador: acomodar catálogos ajenos sobre la base del SAT

`mapeador-sat.service.ts` + `probar-mapeo-sat` (20/20). Conectado a
`POST /accounting/balanza/analizar`: la misma respuesta dice si cuadra Y dónde
cae cada cuenta.

**La idea, en una línea:** el nombre de una cuenta HOJA dice quién es el
tercero; el de su cuenta PADRE dice qué es la cuenta. Sólo el segundo mapea.

El caso que lo demuestra está en la balanza real: `AFIRME` aparece DOS VECES —
bajo BANCOS (102.01, activo) y bajo ACREEDORES DIVERSOS (205, pasivo). Un mapeo
por nombre manda el pasivo al activo, y la balanza sigue cuadrando: sólo que del
lado que no era. Igual `BANCO DEL BAJÍO S.A.` que es un PROVEEDOR → 201.01.

Excepción: en los grupos 601-604 la hoja SÍ es un concepto (UNIFORMES → 601.77).

**Resultado sobre la balanza real:** 340 de 343 cuentas acomodadas, 0 conflictos,
y ninguna cuenta cambió de lado del balance. Las 3 sin mapear son encabezados
puros sin saldo propio (CIRCULANTE, DIFERIDO, PASIVO A CORTO PLAZO).

**Propone, no aplica.** Cada cuenta lleva confianza (ALTA/MEDIA/BAJA/CONFLICTO)
y su razón. Un mapeo equivocado no se ve: la balanza cuadra igual.

**Bugs corregidos:** el padre se elegía por longitud de código y no por
especificidad (AFIRME colgaba de CIRCULANTE en vez de BANCOS); el comodín de
ventas estaba antes del bloque de costos y se llevaba `COSTO DE VENTA` al 401;
y un heredoc de Python metió bytes 0x08 literales donde debía ir `\b` en los
regex — se añadió barrido de caracteres de control al repo.

## 2026-08-20 — Un tercero puede tener VARIOS roles

**Migración:** `2026-08-20c_tercero_varios_roles.sql`

Un banco es activo y pasivo a la vez: mi dinero depositado, y el crédito que él
me dio. Un cliente puede venderme algo. En la balanza real, `AFIRME` está en
102 Bancos Y en 205 Acreedores diversos — es el mismo banco.

**Era imposible de representar**, y no por descuido:
```
CHECK (party_type IN (CUSTOMER, SUPPLIER))   ← un solo rol
UNIQUE (company_id, rfc)                      ← un solo registro por RFC
```
Las dos juntas cerraban la puerta: ni marcar los dos roles, ni crear otro
registro. `cfdi-import` ya chocaba con esto y reventaba con "El RFC ya está
registrado como SUPPLIER", sin salida.

**Ahora:** banderas `es_cliente`, `es_proveedor`, `es_acreedor`, `es_deudor`.
`party_type` queda como columna DERIVADA que mantiene un trigger (CUSTOMER /
SUPPLIER / BOTH / OTHER), para el código que aún la lee.

**No se quitó el UNIQUE del RFC, a propósito.** Duplicar al tercero es la salida
fácil y la peor: dos expedientes del mismo banco editados por separado, sin
forma de saber cuál manda. Un tercero, un registro, varios roles.

**Cambio de comportamiento:** dar de alta como cliente a un RFC que ya existe
como proveedor le AGREGA el rol y devuelve el mismo tercero. Antes era error.
Dar de alta el MISMO rol dos veces sigue siendo conflicto.

Se cambiaron 10 archivos: los filtros `party_type = SUPPLIER` pasaron a
`es_proveedor`. Guarda en `probar-tercero-varios-roles` que barre las 200
fuentes y falla si alguien vuelve a filtrar por party_type (distingue filtrar
de leer).

**Regla contable que esto NO cambia:** un solo tercero no significa un solo
saldo. Lo que el banco me debe va en el activo y lo que le debo en el pasivo,
sin restarse. Compensar está prohibido salvo derecho legal (NIF A-7 y C-19), y
esconde a la vez la liquidez y la deuda.

Pruebas: roles 15/15 · mapeo 20/20 · balanza 30/30 · contabilidad 49/49 ·
grupos 35/35 · nómina 19/19 · reportes 29/29 · bancos 57/57 · preregistro 18/18
· jest 115/115

## 2026-08-20 — Motor NIF funcionando

**Migración:** `2026-08-20d_motor_nif.sql` · `nif_reglas`, `nif_evaluaciones`,
`nif_hallazgos` + columna `nif_aplica` en el catálogo del SAT y en las cuentas.

**El aviso de "50 cuentas sin norma NIF" era el síntoma de un modelo de dos
estados.** Hacen falta tres:

- `ESPECIFICA` — le toca una NIF concreta. 115 Inventario → C-4. (399)
- `NO_APLICA` — correctamente no tiene ninguna. IVA, IEPS y retenciones no son
  instrumentos financieros (esos nacen de un contrato; el impuesto de la ley)
  ni impuestos a la utilidad (D-4 cubre ISR y PTU). (260)
- `DEPENDE` — no se sabe sin ver qué hay dentro: "otros activos". (20)

Marcar el IVA como C-3 para vaciar la lista habría hecho que el motor le
exigiera estimación de pérdida crediticia a un saldo que se compensa contra el
propio impuesto. El aviso pasó de 50 cuentas irresolubles a 9 reales.

**13 reglas, versionadas.** Cada hallazgo guarda con qué versión se emitió.
Corren sobre la balanza —que ya existe— y no esperan a las pólizas: un motor
que sólo funciona con datos que no existen no se puede probar.

Sobre la balanza real encuentra: $2,490,817 de cartera sin estimación de
incobrables (C-3), $2,911,788 de bancos sobregirados presentados como activo
negativo en vez de pasivo (C-1), y 63 cuentas con saldo contrario a su
naturaleza (A-7).

**Bug de fondo corregido:** el 703 del Anexo 24 guarda gastos financieros
(703.01-11) Y productos financieros (703.12-21). La regla de la ecuación
trataba todo el 703 como gasto, así que un ingreso por intereses se restaba en
vez de sumarse — el error entraba dos veces. Ahora el resultado se arma por
NATURALEZA, no por el dígito del agrupador.

Verificación fuerte: el motor NIF y el analizador de balanza calculan la
diferencia de la ecuación por caminos distintos y dan lo mismo ($20.14).

Otras correcciones: C-3 mide la EXPOSICIÓN (suma de saldos deudores) y no el
neto — con el neto pedía estimar una cartera negativa. C-6 excluye terrenos.
Una regla que revienta se reporta y las demás siguen.

Pruebas: nif 28/28 · mapeo 20/20 · balanza 30/30 · contabilidad 49/49 ·
roles 15/15 · grupos 35/35 · nómina 19/19 · reportes 29/29 · bancos 57/57 ·
preregistro 18/18 · jest 115/115

## 2026-08-20 — Estados financieros en submenú de Contabilidad

**Cambio de decisión:** en el plan se eligió "NEXO alimenta, EDOSFINANCIEROS
presenta". Ahora los estados van DENTRO de NEXO. Ésta es la decisión vigente.

### Paso 1 · Catálogo SAT + NIF, cerrado

405 con NIF específica · 260 sin NIF aplicable · 14 que dependen del contenido.
37 normas (se agregaron A-3 y B-4, que pide el documento de estados).

**Bug corregido:** `160 Otros activos fijos`, `169 Otra maquinaria` y `182 Otros
activos diferidos` SÍ tenían norma (C-6, C-6, C-8) y la clasificación se la
borraba al mandarlas a DEPENDE. La palabra "otros" en el nombre no vuelve
ambigua a una cuenta cuyo rubro es inequívoco. Se agregó una red de seguridad
que avisa si una cuenta pierde su clasificación.

### Estados financieros (§2 del documento)

`estados-financieros.service.ts` + `probar-estados-financieros` (23/23).
Ruta `POST /accounting/estados-financieros`, pantalla en Contabilidad →
Estados financieros.

- Situación financiera (B-6) con el mapeo por código agrupador del §2.1
- Resultado integral (B-3) con la fórmula del §2.2
- 13 razones, cada una con fórmula, cifras base e interpretación
- Análisis vertical y horizontal comparando dos balanzas
- Los hallazgos NIF, en la misma pantalla

**Tres defectos corregidos antes de darlo por bueno:**
1. `Margen bruto 38%` cuando es `37.86%` — el helper de división redondeaba a
   2 decimales ANTES de multiplicar por 100. El redondeo va al presentar.
2. `DSO −16 días` con cartera negativa. "Se tarda −16 días en cobrar" no
   significa nada; ahora dice que un saldo de clientes negativo son anticipos.
3. El ciclo de efectivo se armaba con las piezas que sí había, y el resultado
   se veía como un dato bueno.

El 703 se parte por NATURALEZA, igual que en el motor NIF: por código, un
producto financiero se restaría como gasto.

Verificación: el activo del estado y la diferencia de la ecuación coinciden con
las del analizador de balanza, que llega por otro camino.

Pruebas: estados 23/23 · nif 28/28 · mapeo 20/20 · balanza 30/30 ·
contabilidad 49/49 · roles 15/15 · grupos 35/35 · nómina 19/19 ·
reportes 29/29 · bancos 57/57 · preregistro 18/18 · jest 115/115

## 2026-08-20 — Cascarones: cada estado su menú, alimentados por periodo

**Migración:** `2026-08-20e_saldos_por_periodo.sql`

La pantalla anterior estaba mal planteada: "sube un archivo → mira un reporte"
es un visor, no una contabilidad. Se cierra y no queda nada.

**Ahora los estados leen EL PERIODO**, y el periodo se alimenta de varias
fuentes en momentos distintos:
```
balanza de otro sistema ─┐
CFDI emitidos           ─┤
CFDI recibidos          ─┼─► saldos del periodo ─► todos los estados
nómina timbrada         ─┤
pólizas capturadas      ─┘
```
El día que los XML generen pólizas, escriben ahí y las mismas pantallas se
llenan solas. No hay que tocar ningún estado.

### Ocho menús en Contabilidad

Catálogo de cuentas · Periodos y cierre · Balanza de comprobación ·
Situación financiera (B-6) · Resultado integral (B-3) · Flujos de efectivo
(B-2) · Cambios en el capital (B-4) · Razones y análisis.

Cada estado EXISTE siempre, tenga datos o no. Un mes vacío muestra qué falta
y de dónde puede venir — NO ceros. Un estado en ceros parece una empresa
quieta, y eso es una afirmación que nadie hizo.

**B-2 y B-4 son nuevos** y exigen dos periodos: el flujo se lee de variaciones,
no de saldos. Cuando falta el mes anterior lo dicen en vez de devolver ceros.

### El corte mensual

Cerrar congela los saldos. Cuatro candados:
- No se cierra un mes que no cuadra (congelaría el descuadre para siempre).
- No se cierra un mes vacío.
- No se cierra con meses anteriores abiertos y cargados.
- No se reabre con meses posteriores cerrados.

Y el candado vive en la BASE, no en el servicio: probado con un UPDATE directo
por SQL, que también se rechaza.

**Recargar reemplaza, no acumula.** Probado: los cargos siguen en la misma
cifra tras cargar dos veces.

**Un hueco es un mes vacío ENTRE dos meses con datos.** Los anteriores al
primero cargado no son huecos, son antes de empezar — marcarlos llenaba el
aviso de cinco falsos positivos.

Se retiró la pantalla y la ruta de "sube y mira": dos caminos que calculan lo
mismo terminan diciendo cosas distintas.

Pruebas: periodos 20/20 · estados 23/23 · nif 28/28 · mapeo 20/20 ·
balanza 30/30 · contabilidad 49/49 · roles 15/15 · grupos 35/35 ·
nómina 19/19 · reportes 29/29 · bancos 57/57 · jest 115/115

## 2026-08-20 — Descarga del SAT: diaria automática, ejercicios y cupo

**Migración:** `2026-08-20f_descarga_programada.sql`

### Tres problemas encontrados al revisar el motor

**1. NADA creaba trabajos.** El cron corría cada 15 min pero sólo AVANZA
trabajos existentes. Nunca creaba el del día. "Descargar a diario" dependía de
que alguien entrara y pulsara el botón; los días que nadie entra no había CFDI,
y ese hueco se descubre meses después.

**2. Pedir dos veces el mismo rango.** `crearTrabajo` no miraba si ya había un
trabajo vivo sobre esas fechas. Dos clics = dos trabajos = solicitudes
duplicadas al SAT. En la captura de pantalla se ven dos renglones idénticos de
`01/08 → 19/08 recibidos`. Gastar cupo dos veces en el mismo rango deja sin
cupo a un rango que sí falta.

**3. "Sin datos" y "rechazada" se veían igual.** `particiones_listas` sumaba
TERMINADA + SIN_DATOS + DIVIDIDA + RECHAZADA + FALLIDA en un solo número. La
pantalla decía "4/5" y no había forma de saber si el SAT contestó bien sin
comprobantes o si rechazó — que es lo único que importa con una e.firma de
prueba.

### Lo que se construyó

- **Cron diario a las 6:00 (CDMX)** que crea el trabajo del día. A las 6 y no a
  medianoche: el SAT tarda en publicar lo del día que acaba de cerrar.
- **Ventana de 3 días atrás**, no sólo ayer. Un CFDI timbrado el 30 a las 23:50
  no está disponible el 1 a las 6. El traslape cuesta poco (se descarta por UUID)
  y cierra el hueco.
- **Ejercicio completo, mes por mes.** Un rango de 12 meses topa el límite del
  SAT y obliga a partir, quemando el triple de cupo. Mes por mes además deja ver
  cuál falta.
- **Presupuesto diario:** 2,000 XML y 40 solicitudes. Frena las solicitudes
  NUEVAS, no lo que está en vuelo — un paquete caduca a las 72 h.
- **Índice único sobre trabajos VIVOS** + detección de traslape con mensaje claro.
- **Panel nuevo** que separa resueltas / en vuelo / atoradas, con el motivo
  textual de cada rechazo y el cupo del día.

Pruebas: descarga 22/22 · periodos 20/20 · estados 23/23 · nif 28/28 ·
mapeo 20/20 · balanza 30/30 · contabilidad 49/49 · roles 15/15 ·
grupos 35/35 · nómina 19/19 · reportes 29/29 · bancos 57/57 · jest 115/115

## 2026-08-20 — Migraciones que sobreviven a los datos que ya existen

El despliegue en Render abortó: las migraciones fallaron. Pasaban en local y
fallaban allá, y la diferencia no era el código — era que Render TIENE datos.

**Una migración probada sólo contra una base limpia no está probada.**

### Los dos puntos de fallo

**1. `ux_trabajo_vivo_por_rango` (2026-08-20f).** Crear un índice ÚNICO sobre
una tabla que ya tiene duplicados falla. Y duplicados había: el bug que ese
índice viene a impedir llevaba tiempo creándolos — se ven dos renglones
idénticos de `01/08 → 19/08 recibidos` en la captura de pantalla.

Ahora la migración cancela los duplicados ANTES de crear el índice. Conserva el
que más avanzado va (más particiones resueltas) y a igualdad el más antiguo: es
el que ya tiene solicitudes en vuelo ante el SAT. No los borra — los marca
CANCELADO con el motivo.

**2. `chk_tercero_con_rol` (2026-08-20c).** El relleno cubre a quien traía
party_type CUSTOMER o SUPPLIER, pero la columna admitía NULL (un CHECK no
rechaza NULL, sólo FALSE). Las filas viejas sin party_type quedaban sin rol, y
un CHECK normal recorre TODA la tabla al crearse.

Ahora es `NOT VALID`: aplica a todo lo nuevo, no escanea lo viejo. La
alternativa era adivinar —marcar como cliente a quien no tuviera rol— y un
proveedor mal marcado se cuela en la lista de clientes sin que nadie lo note.

### Un tercer fallo que casi introduzco arreglando el segundo

`UPDATE customers SET es_cliente = es_cliente` (sincronización de party_type)
tocaba TODAS las filas. `NOT VALID` exime del escaneo inicial pero NO de los
UPDATE posteriores: esa línea habría estrellado las filas sin rol contra el
CHECK recién creado, tumbando la migración por el arreglo que la iba a salvar.
Ahora está filtrado.

Prueba nueva `probar-migraciones-tolerantes` (13/13): reproduce a propósito las
dos condiciones que rompen, comprueba que el SQL a secas FALLA, y que el
corregido pasa.

## 2026-08-20 — La descarga diaria, a prueba de reinicios

Un cron con una sola oportunidad al día es frágil: si el servicio reinicia a
las 6:00 —un despliegue, un reinicio de Render— ese día se pierde entero y
nadie se entera hasta que alguien note el hueco meses después.

**`crearTrabajoDiario` ahora es idempotente POR DÍA.** Antes miraba si había un
trabajo VIVO sobre el rango, y eso tiene un agujero: en cuanto el trabajo del
día TERMINA, la comprobación pasa y se crearía otro. Llamándolo cada 15 minutos
serían decenas al día.

Mirando si ya se creó uno HOY, se puede llamar desde cualquier reloj sin miedo.
Por eso ahora se llama desde tres lados:
- El cron de las 6:00 (hora predecible).
- El cron de cada 15 minutos (la red).
- Al arrancar el servicio, 20 s después (por si reinició a media mañana).

El primer tick que encuentre el día sin trabajo lo crea; los 95 restantes no
hacen nada. Y "ya se creó hoy" NO se registra en la bitácora: en 95 de 96 ticks
es lo normal, y escribirlo taparía los avisos reales.

**Bug propio corregido:** metí `*/15 * * * *` dentro de un comentario `/* */`.
El `*/` de la expresión cron cierra el comentario. La expresión vive en el
código y el comentario la describe con palabras.

Pruebas: descarga 24/24 · migraciones 13/13 · periodos 20/20 ·
contabilidad 49/49 · jest 115/115

## 2026-08-27 — Pólizas: de la factura al asiento, y lo que faltaba para que cuadre

Sesión larga de contabilidad. El motor de pólizas ya existía (ventas, compras,
cobros/pagos, nómina de finiquito); esta vez se cerró el circuito para que las
pólizas **de verdad se generen, se vean juntas y cuadren**.

**El bug que lo tapaba todo.** Las pólizas de venta/compra no se generaban:
`String(fecha_emision).slice(0,10)` sobre un `Date` de node-postgres da
`"Sat Aug 01"`, que Postgres rechaza (`invalid input syntax for type date`). Se
lee con `TO_CHAR(...,'YYYY-MM-DD')` en las tres consultas. **Todos los formatos
de calendario del sistema son DD/MM/AAAA de cara al usuario; en la base, ISO.**

**Descuentos y retenciones (antes se omitían).** Descuento = método neto (el
concepto va `importe − descuento` a su 401/115/601). Retenciones ISR(001)/IVA(002)
del nodo de impuestos a nivel comprobante: en venta son impuesto A FAVOR (cargo
113.02/113.01), en compra pasivo POR ENTERAR (abono 216.xx). El **residuo de
redondeo** del propio CFDI (1206.92 + 193.10 ≠ 1400) se ABSORBE (≤5 centavos) en
la cuenta de mayor importe, en vez de omitir la factura.

**Cuentas que no existían.** El catálogo semilla dejaba 210/213/216 como cuentas
de agrupación, sin hoja donde asentar; la póliza de finiquito no cuadraba porque
el abono al neto/retenciones caía en "cuenta inexistente". Migración
`2026-08-26b` que crea, heredando del padre y acumulando a él: **210.01 Nómina
por pagar, 213.01 Retenciones de FONACOT, 213.02 Pensión alimenticia, 216.01
Retención de IMSS, 216.02 ISR retenido**. Y la **asignación de cuentas valida
contra el catálogo** (componente `CuentaPicker`, verde si existe / rojo si no):
antes era texto libre y se "asignaba" un código inexistente.

**Menú Pólizas (el libro diario).** Contabilidad → Pólizas: todas las del mes,
por origen, con **borrar** (`DELETE /accounting/polizas/:id`). La **póliza
manual** capta cargos/abonos con cualquier cuenta; al oprimir **"−"** en un
importe se llena con lo que falta para cuadrar.

**Terceros.** `customers` gana `cuenta_contable` (espejo de su subcuenta) y
«Generar subcuentas» ahora levanta a los proveedores del CATÁLOGO, no sólo de
los recibidos.

**Descarga de recibidos como XML.** Comparado con el proyecto IVA
(`E:\Obsidian\IVA.HTML`, @nodecfdi con `DocumentStatus 'active'`): recibidos se
piden ya como **CFDI vigente + Metadata** en las tres vías (manual, diario,
ejercicio). El 301 de los cancelados se esquiva acotando a vigentes
(`EstadoComprobante=1`); antes recibidos bajaba sólo metadato y la póliza de
compra quedaba vacía.

**Extractor de bancos:** Banorte, BanRegio y **Nu** (narrativo) cuadran; guard de
tarjeta de crédito.

**PENDIENTE que sigue (para la próxima):** **balanza derivada** — pasar los
saldos de `journal_lines` a la balanza de comprobación. Hoy la balanza sale de
`accounting_period_balances` (guardada: de una balanza cargada o del ejercicio
anterior); falta agregar los movimientos de las pólizas del mes (Σcargo/Σabono
por cuenta) para que el saldo final = saldo inicial + cargos − abonos, SIN pisar
la balanza de apertura. Es el puente que hace que lo contabilizado se vea en la
balanza y los estados. También pendiente: verificar EN VIVO que la descarga de
recibidos-CFDI-vigente no siga dando 301 (si diera, el arreglo de fondo es
adoptar el request del paquete @nodecfdi).

**ADDENDUM (mismo día) — se cerró el pendiente de la balanza.**
`alimentarDesdePolizas` agrega Σcargo/Σabono por cuenta de las pólizas del mes,
toma el saldo inicial del mes anterior y calcula el saldo final por naturaleza;
reemplaza la balanza del periodo (fuente 'POLIZAS'). Botón «Actualizar desde
pólizas» en la Balanza de comprobación. Con esto lo contabilizado ya se ve en la
balanza y los estados. Además: **editar y borrar pólizas** en el menú Pólizas
(corrige la de nómina que caía en cuentas equivocadas); **editar cuentas y
agregar subcuentas hijas desde el detalle del catálogo** (moneda editable), para
crear a mano 213-01/210-01/etc.; **asignación de cuentas unificada** en un solo
menú con pestañas ventas/compras/nómina/pagos; y fechas DD/MM/AAAA en la póliza
manual (CampoFecha). Sigue pendiente sólo la **póliza de apertura** (saldo
inicial del primer periodo) y la nómina ordinaria en UI.

## 2026-08-27 — Recibidos: el SAT NO da su XML masivo (301, comprobado)

Se intentó partir el pedido de recibidos por estatus para traer el XML de los
vigentes (CFDI con `EstadoComprobante=1`) y los cancelados aparte (Metadata
`EstadoComprobante=0`). **Con solicitudes nuevas se comprobó que no funciona:**
el SAT sigue contestando **301 "no se permite la descarga de xml que se
encuentren cancelados"** al CFDI de recibidos aunque se acote a vigentes. NO es
un filtro que se pueda esquivar: es una restricción del SAT para recibidos (en
emitidos el XML sí baja porque es el comprobante propio).

Decisión final: **recibidos = SÓLO Metadata** (UUID, emisor, fecha, monto,
estatus) —base de las cuentas por pagar, nunca da 301—; los cancelados por el
pedido aparte (checkbox). Para tener el **XML de una compra** y contabilizarla se
sube en **Contabilidad → Pólizas de compra → «Subir XML de compra»** (o entra por
el asistente de almacén, que ya lo indexa a cfdi_recibidos). Insistir con el CFDI
masivo de recibidos sólo generaba solicitudes rechazadas con 301.

También quedó el **SBC por factor de integración** en el constructor del IDSE:
al cambiar el salario diario, el SBC (integrado) se recalcula = diario × factor
(el del expediente, SBC/diario; o el de ley del primer año, 1.0452), y se puede
ajustar a mano.

Y una **nota en la pantalla de descarga** explicando por qué recibidos es sólo
metadato (el 301 del SAT, comprobado, aun pidiendo sólo vigentes) y remitiendo a
«Subir XML de compra» para contabilizar una compra. Aparece sólo en
recibidos/ambos.

---

## 2026-08-27 — Extractor de bancos: parser dedicado de Bancrea

Bancrea daba 0 movimientos: su "Detalle de Movimientos" no es tabular como los
demás. Imprime los **tres importes de la fila** (Saldo · Depósito · Retiro,
**explícitos por columna** — no hay que inferir el signo) en un renglón, y
DESPUÉS el concepto con la **fecha pegada al final** ("TRANSFERENCIA SPEI
ENVIADA6-JUL-26"); los saldos del período van "valor+etiqueta"
("8,924.55Saldo Inicial del Período"). El modelo por bloques (que ancla en la
línea de la fecha) no lo agarraba.

`extraerBancrea` (como `extraerNu`, parser propio que devuelve el mismo formato):
lee los importes por `^saldo dep ret`, la fecha aunque venga pegada a letras, y
el concepto priorizando la línea con palabra clave del movimiento (ENVIADA/
RECIBIDA/COMISIÓN) que además sea texto y no dato bancario. **No hay que inferir
la comisión SPEI** (viene como movimiento propio: cada envío da 3 renglones —
transferencia + comisión $3 + IVA $0.48). Se coteja renglón a renglón contra el
saldo que Bancrea sí declara por movimiento.

Consecuencia: Julio 2026 (AAB) cuadra — 20 movs, ini 8,924.55, retiros
44,840.88, depósitos 40,000.00, final 4,083.67, 0 advertencias. Nu sin cambios,
sigue cuadrando. Faltan MercadoPago, Afirme, Banamex, HSBC y la conciliación de
tarjetas de crédito como feature aparte.

---

## 2026-08-31 (contabilidad) — Activo fijo: la depreciación se calcula y se asienta sola

Una compra de un vehículo (o maquinaria, equipo de oficina, cómputo, licencias
de software…) manda su partida a una cuenta de activo fijo (15x) o intangible
(17x). Esa partida ES un activo: su MOI es el cargo neto (sin IVA) y la fecha, la
del CFDI. De ahí sale, en automático, la depreciación en **línea recta** (LISR
33-35). Nuevo módulo **Contabilidad → Activo fijo · Depreciación**.

**Tres pasos, como Pólizas de compra.** (1) *Detectar desde compras*: parte los
recibidos con XML del mes y propone como activo cada partida cuya cuenta sea
15x/17x, con la tasa del máximo LISR por rubro (vehículos 25%, cómputo 30%,
mobiliario/maquinaria 10%, edificios 5%, software 15%…), editable. (2) *Cédula*:
cada activo con su MOI, tasa, depreciación anual y mensual, acumulada asentada y
valor en libros; al clic, la depreciación mes a mes. (3) *Pólizas de
depreciación*: UNA póliza al mes, cargo al gasto (701/702) y abono a la acumulada
(171/183, subcuenta por rubro que se crea sola bajo su mayor).

**Lo que se cuidó.** La póliza es idempotente por mes (`origen='DEPRECIACION'`,
`origen_uuid='DEPRE-AAAA-MM'` —el esquema del journal ya preveía este origen). La
constancia por activo (`activo_fijo_depreciacion`) cuelga de la póliza: borrarla
libera el mes para regenerar. Terrenos, obra en proceso y crédito mercantil NO se
deprecian. Nada se asienta sin el clic de «Generar». Verificado: vehículo MOI
293,017.25 al 25% → 6,104.53/mes, 73,254.31/año, 48 meses, agota exacto en el MOI.

---

## 2026-08-31 — Extractor de bancos: Afirme y Banamex (diferencia de saldos)

Los dos daban 0 movimientos, y por la misma razón: tras el colapso de pdf-parse
ninguno deja una columna de depósito/retiro fiable. Pero **ambos imprimen el
saldo corriente por movimiento**, así que el lado sale de la diferencia contra el
saldo anterior (como ya se hace en BBVA): telescopia y cuadra solo contra el
saldo final.

**Afirme** entrega el estado de cuenta como un CFDI. En el "DETALLE DE
OPERACIONES" cada renglón es `DD$ <saldo><descripción>`: el PRIMER importe es el
saldo corriente, no el movimiento. El mes se toma del período del corte. Los 8
meses de PROKINESPORT 2025 cuadran, y los saldos encadenan mes a mes (febrero
cierra donde marzo abre).

**Banamex** reparte cada operación en un bloque largo delimitado por su fecha
("09 JUL") y al cierre PEGA el saldo a la hora o al número de sucursal
("HORA 14:52<retiro> <saldo>", "SUC 0511<saldo>"). Se desengancha metiendo un
espacio tras `HORA HH:MM` y tras `SUC` + 4 dígitos, y el saldo es el último
importe de la última línea de cierre del bloque. Julio 2026 (RAQUEL LOPEZ): 52
movimientos —exactamente los 17 depósitos + 35 retiros del resumen—, con
depósitos 184,277.38 y retiros 175,040.79 idénticos a los totales que declara el
banco. Detección ampliada a BancaNet / MiCuenta Banamex / App Banamex, porque la
muestra (una MiCuenta personal) no trae RFC del banco ni "Banco Nacional de
México". Faltan MercadoPago y HSBC.

---

## 2026-08-31 — Recibidos SÍ bajan su XML: el 301 era un bug nuestro, no del SAT

**Corrige lo que dije el 2026-08-27** ("recibidos = sólo metadato, el SAT no da su
XML masivo"). Estaba **equivocado**. El usuario —que baja estos XML a diario— avisó
que sí deben bajar, y tenía razón.

La causa del 301 "No se permite la descarga de xml que se encuentren cancelados":
`soap.ts` mandaba **`EstadoComprobante="1"`** creyendo que "1" era "vigente". Pero el
servicio **SOAP** de descarga masiva del SAT espera el valor como **PALABRA** —
`EstadoComprobante="Vigente" | "Cancelado" | "Todos"`—, no como número. Se verificó
en el **código fuente de phpcfdi**, la implementación de referencia de este mismo
servicio. Al mandar "1", el SAT no reconocía el filtro, incluía cancelados, topaba
con uno y rechazaba con 301. (Los "0/1/2" que circulan en blogs son de la API REST
de un PAC, no del SOAP del SAT.)

Arreglo: `EstadoComprobante` como palabra —default **CFDI → "Vigente"** (los únicos
que el SAT entrega como XML), **Metadata → "Todos"** (para el estatus, incluidos los
cancelados)—. Recibidos vuelven a ser **simétricos** con emitidos (CFDI + Metadata)
en las tres rutas: el pedido manual (`POST /trabajos`), la descarga diaria y el
ejercicio. Se quitó el candado "recibidos = sólo metadato" y, del frontend, la nota
vieja del 301 y el checkbox redundante "también los cancelados" (Metadata=Todos ya
los trae). El `/diagnostico` ahora prueba "Vigente" vs "Cancelado" para confirmarlo
contra el SAT sin adivinar.

Lo que el usuario pidió queda cubierto: **automático del día anterior** (el cron de
las 6:00 ya crea el trabajo de ayer —con traslape de días para no perder lo que el
SAT publica tarde— y ahora incluye el XML de recibidos), y **rango por fechas** libre
que puede abarcar varios años (ya existía). Regla real del SAT que SÍ se mantiene: de
un comprobante **cancelado** no hay XML, sólo metadato.

**Pendiente de validar contra el SAT real con la e.firma** (no se puede probar sin una
corrida real). **Lección:** no dar por buenos valores de enum de memoria; verificar en
fuente autoritativa (phpcfdi/nodecfdi) antes de afirmarlos.

---

## 2026-08-31 — Balanza: auxiliar al doble clic; y bitácora del IDSE con su acuse

**Balanza → auxiliar → póliza.** En la Balanza de comprobación, doble clic en una
cuenta (incluidas las subcuentas de cliente/proveedor) abre su **auxiliar** del mes:
cada renglón de póliza que la tocó, con fecha, folio (en azul), concepto, cargo/abono
y saldo corriente, sacado del `journal_lines` directo. El folio abre la póliza en el
editor (el `EditorPoliza` que ya existía); al guardar, **regresa a la balanza** —no a
la lista de pólizas— y la recalcula para que refleje el cambio. Backend:
`periodos.auxiliarDeCuenta` + `GET /accounting/estados/:anio/:mes/auxiliar?cuenta=`.
Se quitó del menú de Contabilidad **«Cuenta por CFDI»** (redundante).

**Bitácora del IDSE.** Al pie de Nómina → IMSS · IDSE, cada archivo generado se
registra como un **lote** con la foto de sus movimientos (trabajador, NSS, tipo,
fecha, SBC, causa —el dato tal como se envió, no una referencia viva). A cada lote se
le **adjunta el acuse (PDF)** que devuelve el portal del IDSE; se guarda en la BASE
(`BYTEA`) porque el disco de Render es efímero, y se ve/descarga desde la bitácora.
Así queda junto el envío y su confirmación. Tablas `nomina_idse_lotes` +
`nomina_idse_lote_movimientos`; el lote lo graban `generarMixto` y
`generarDesdePendientes`.

---

## 2026-08-31 — Importar respaldo: migración de contabilidad CONTPAQi a NEXO (y la herramienta que NEXO entrega ya configurada)

**Para qué.** Rescatar la contabilidad histórica de un respaldo de CONTPAQi y
pasarla a la empresa activa de NEXO. **Reutilizable para cualquier RFC** — es el
camino para dar de alta clientes nuevos con sus ejercicios anteriores. Decisión:
**todos los ejercicios** (no sólo saldos); **CFDI = metadato + UUID** por ahora (el
XML completo se rescata después, del ADD o de la descarga del SAT que ya funciona).

**El límite honesto de un `.bak`.** Un `.bak` de CONTPAQi es un respaldo **binario de
SQL Server**, no un zip: no se puede abrir en el navegador ni en el servidor de NEXO
(Render corre Linux, sin motor SQL). Por eso la lectura **tiene que correr en la PC**
del usuario. Para quien no tiene SQL instalado: **SQL Server LocalDB** (gratis, ~45 MB,
sin configurar). Ojo con la versión: el motor debe ser **>=** la del respaldo (CONTPAQi
2022 = SQL v16; un LocalDB v15 no restaura un v16 → mensaje claro para instalar 2022+).

**Hechos de CONTPAQi verificados (no asumidos).** `MovimientosPoliza.TipoMovto`
**0 = Cargo, 1 = Abono** (comprobado con pólizas reales y el cuadre global).
`Cuentas.IdAgrupadorSAT` → agrupador SAT → naturaleza. Códigos de 8 dígitos, jerarquía
por ceros a la derecha. Las tablas de XML (`XMLDocs*`) viven en el schema **`ais`**, las
contables en `dbo`. Cuentas de sistema con prefijo `_` (p.ej. `_CUADRE`) se omiten.

**El pipeline.** Extractor (`extraer-contpaqi.ps1`, `sqlcmd -E` + `FOR JSON`, sin
dependencias) produce un paquete plano de JSON → importador
(`contpaqi-import.service.ts`, ruta `POST /accounting/contpaqi/importar`) que carga en
la empresa **activa**: activa ejercicios, catálogo (naturaleza por agrupador SAT),
pólizas reusando `crearPoliza`, **idempotente por `Guid`** (`origen='CONTPAQI'`, migración
`2026-08-31b_contpaqi_origen.sql`). **Valida el RFC como primer paso** (el del respaldo
vs la empresa abierta; se detiene si no coinciden, se puede forzar). Pólizas sin cuenta
o descuadradas **no se pierden**: caen en una cuenta temporal **`MIG-TEMPORAL`** (se crea
al vuelo) y se **reportan** para reasignarles la cuenta correcta.

**La herramienta, y cómo NEXO la entrega (los "detallitos" de hoy).** Todo el proceso
—restaurar el `.bak`, extraer, subir— vive en una herramienta de **una ventana**
(`importar-respaldo.ps1`): el usuario elige el `.bak` y lo demás corre solo hasta un
resumen. Para que **no salga de NEXO a conseguirla** y para resolver que **la dirección
será dinámica en producción**, NEXO ahora la **entrega ya configurada**: el endpoint
`GET /accounting/contpaqi/herramienta` arma un `.zip` (la herramienta + un `nexo.txt`
con la dirección de **ese** servidor) y la pantalla *Contabilidad → Importar respaldo*
tiene el botón **«Descargar la herramienta»**. La herramienta lee ese `nexo.txt` y trae
la dirección puesta. Dos correcciones de hoy: (1) la ventana tronaba con *"AppendText"*
—choque entre la caja de bitácora `$log` y un parámetro `$Log` (PowerShell no distingue
mayúsculas)→ renombrada a `$txtLog`; (2) **la dirección**: el API no es el frontend
(`gdm-almacen-frontend`) sino el **backend** (`gdm-almacen-backend`, que es lo que vale
`VITE_API_BASE`); la herramienta ahora **normaliza** la URL a sólo origen (tira rutas
como `/dashboard`).

**Datos reales que cuadran.** GRUPO HCGM (GHC1707275Y0) 2018-2024: **472 cuentas, 7,674
pólizas, 29,100 movimientos** con **cargos = abonos = $137,942,105.80**, 5,261 CFDI.

**Deploy** `84f1f9f`. **Pendiente (mañana):** probar el importador contra el NEXO real
(la BD de NEXO no está en local), y el `.bak` de **nómina por empresa** — sólo apareció
`nomGenerales.bak` (config compartida), falta el de recibos/percepciones/deducciones.
Salieron más detallitos; se retoma mañana.

---

## 2026-09-01 — Migración de nómina de NomiPaq a NEXO: comparación, importador y herramienta

**Qué.** Traer la nómina histórica de un respaldo de **NomiPaq (CONTPAQ Nóminas)**
a NEXO —empleados, periodos y recibos— reutilizable para cualquier empresa, como
se hizo con la contabilidad. Empresa de prueba: HUGO ANDRÉS MUÑOZ MACIAS.

**Se restauró el `.bak` real y se comparó de verdad** (no por el nombre de las
tablas, que el propio plan del cliente advierte no asumir). Restaurado en
SQLEXPRESS como `NEXO_MIG_NOM`; el mapeo REAL se sacó por las COLUMNAS: `nom10001`
= empleados (8), `nom10002` = periodos (211), `nom10004` = conceptos con fórmula y
**clave SAT** (`ClaveAgrupadoraSAT`, `TipoClaveSAT`; tipo P/D/O/N), `nom10007` =
movimientos (importe por empleado×periodo×concepto), `nom10043` = CFDI (UUID). Ojo:
`nom10000` (1 fila) es la EMPRESA/config, no empleados.

**¿Falta algo de bases en NEXO? No, nada grande.** NEXO ya cubre todas las
entidades: `nomina_empleados`, `nomina_periodos`, `nomina_recibos` (percep./deduc.
en JSONB + uuid/xml/estatus del CFDI + total_otros_pagos), créditos, cuotas IMSS,
IDSE, deptos/puestos. Lo único que se agregó: un **marcador de origen**
(`origen` en empleados/periodos/recibos, migración `2026-09-01_nomina_origen.sql`).
Decisiones del usuario: **todo el histórico con selección de años**, y **conceptos
sólo en el recibo** (sin catálogo `nomina_conceptos`; NEXO calcula lo nuevo con su
motor y el recibo guarda el desglose ya calculado).

**Detalles que se resolvieron contra los datos reales:**
- **RFC/CURP partidos.** NomiPaq guarda `rfc`=iniciales, `homoclave`=3 finales, y la
  FECHA (yyMMdd) NO se almacena; se reconstruye `iniciales + fecha(nacimiento) +
  homoclave`. La empresa saca la fecha de su CURP. Fechas centinela `1899-12-30` =
  null.
- **Gravado/exento.** En una PERCEPCIÓN, `importe1` = gravado e `importe2` = exento
  (comprobado 361/361 de los recibos armados). El neto AUTORITATIVO es el concepto
  tipo N («Neto»); `total_otros_pagos` se ajusta a `neto − percep + deduc` porque
  algunos conceptos «O» de CONTPAQ son informativos (subsidio causado, etc.) y no
  deben sumarse dos veces. ISR = deducción con clave SAT 002; IMSS = clave 001.
- **El XML timbrado NO está en el `.bak`** (`nom10043.vComprobante` sólo trae "4.0"),
  por eso el recibo se arma de los movimientos; queda estatus TIMBRADO con su UUID
  pero sin el XML.

**Lo entregado (commits e6aa300, 718e096, 3af6092, 39cc483):**
- **Extractor** `backend/scripts/nomina/extraer-nomina.ps1` (sqlcmd + FOR JSON).
- **Importador** `nomina-import.service.ts` + `POST /nomina/importar` (multipart):
  empleados (upsert por num_empleado, mapea códigos a SAT), periodos (tipo por
  días: ≤8 semanal / ≤16 quincenal / más mensual; omite los de días 0), y recibos
  (agrupa movimientos → percep./deduc. JSONB, totales, ISR/IMSS, neto, UUID).
  Idempotente; todo `origen='CONTPAQ'`. Filtra por ejercicios.
- **Herramienta de un clic** `importar-respaldo-nomina.ps1` (GUI): elige el `.bak`,
  restaura, extrae y deja un **paquete `.zip`** en el Escritorio; NO sube nada.
  Endpoint `GET /nomina/herramienta` la entrega.
- **Pantalla** Nómina → **Importar respaldo** (`/nomina/importar`): botón
  «Descargar la herramienta», acepta el **`.zip`** (lo descomprime en el navegador
  con `fflate`), muestra el previo, deja **elegir años** e importa.

**Validado** con el respaldo real: 8 empleados, 211 periodos, 361 recibos (350 con
UUID), gravado+exento = percepciones al 100%, la herramienta produce el `.zip` con
los 8 JSON. **Pendiente:** la corrida final contra la base de NEXO real (Claude no
tiene esa BD en local); subir el `.zip` en la pantalla y cotejar contra NomiPaq.

---

## 2026-09-01 — Los dos importadores (contabilidad y nómina) unificados al flujo `.zip`

Antes eran distintos: la herramienta de **contabilidad** subía sola a NEXO (pedía
URL, correo y contraseña), y la de **nómina** dejaba un `.zip` que se subía en la
pantalla. El usuario pidió dejarlos **iguales, los dos con `.zip`**.

Ahora, en los dos: la **herramienta local sólo hace el `.zip`** (restaura el `.bak`
en la PC, extrae y deja `CONTABILIDAD_*.zip` / `NOMINA_*.zip` en el Escritorio; ya
no sube ni pide contraseña). La **pantalla** («Importar respaldo» de contabilidad
y de nómina) tiene «Descargar la herramienta» y **acepta el `.zip`**: lo
descomprime en el navegador con `fflate` y sube los JSON con la sesión ya abierta.
Ventaja: una sola forma de trabajar y sin credenciales en la herramienta. El
`.bak` sigue leyéndose en la PC (es binario de SQL Server; el servidor no lo abre)
— eso no cambia. Se quitó `nexo.txt` del paquete de la herramienta de contabilidad
(ya no hay subida directa). Probado el extract+zip de contabilidad con
NEXO_MIG_CONT (472 cuentas, 7674 pólizas, 29100 movimientos → `.zip`). Commit
48d21cc.

## 2026-09-02 — Borrado de empresa robusto para cualquier empresa, y aviso claro si el `.bak` no es un `.bak`

**Nómina: importar respaldo YA FUNCIONA de punta a punta** (confirmado por el
usuario): la herramienta hace el `NOMINA_*.zip` y la pantalla lo sube. Con eso los
dos importadores (flujo `.zip`) quedan probados en real.

**Borrado total de empresa — que sirva para TODAS.** Al eliminar una empresa el
cascade chocaba con FKs que en operación normal están BIEN (no dejar borrar una
cuenta con movimientos, un empleado con recibos, una factura con pagos, un
producto vendido, ni una cuenta padre con subcuentas). Dos errores reales en
pruebas: `accounting_period_sources_created_by_fkey` (hacia `users`) y
`journal_lines_account_id_fkey` (hacia `accounting_accounts`). No se debilitan
esas reglas; **sólo en el borrado TOTAL** se limpian primero los hijos que
bloquean:
- Se quitó el `DELETE FROM users` explícito (fallaba por las FK de auditoría
  NO ACTION); ahora los usuarios se van en el mismo `DELETE FROM companies`
  (`users.company_id` CASCADE), así las NO ACTION se difieren. Commit `c25cab6`.
- Antes del borrado se limpia la **contabilidad completa** hijo→padre
  (`journal_lines`, `journal_entries`, balances, sources, periodos y las cuentas
  rompiendo el `parent_id` self-ref), **`nomina_recibos`** (RESTRICT hacia
  empleados), **`payment_invoices`** y **`pos_sale_items`**. Cada limpieza tolera
  que la tabla no exista → funciona con o sin contabilidad/nómina/POS.
  Commit `58ab565`.

Verificado el árbol de FKs: los únicos RESTRICT que bloquean son esos; el resto de
hijos de `nomina_empleados` es CASCADE/SET NULL (sólo `nomina_recibos` es
RESTRICT). Probado: GRUPO HCGM se borró y liberó su RFC para re-probar el
importador.

**Herramientas de respaldo: mensaje claro si el archivo no es `.bak`.** El usuario
eligió por error una **descarga de XML del SAT** (`xml_…comprobantes-nomina….zip`)
en vez del `.bak`; SQL no lo reconoce como backup y salía el críptico *«No se
pudieron leer los nombres lógicos del .bak»* (o leía 0 cuentas / RFC vacío →
«crea la empresa»). Ahora las dos herramientas: (1) avisan **temprano** si la
extensión no es `.bak` (aclarando que necesitan el backup de SQL Server, no un XML
del SAT ni un `.zip`), y (2) muestran el detalle real de SQL si no lo reconoce.
Commit `3a382b2`.

## 2026-09-02 — Herramienta de respaldo: confirma identidad con NEXO y regresa al paso 2

El usuario pidió recuperar la pantalla tipo «imagen 1» (URL/correo/contraseña) pero
dentro del flujo `.zip`. **Aclaración técnica clave: una página web no puede abrir
sola una ventana de escritorio** (el navegador no lanza programas de la PC); por eso
el botón de NEXO **descarga** la herramienta y el usuario la abre (doble clic). Todo
lo demás de su idea sí se hizo. Decisiones del usuario: abrir = **descargar y abrir**;
contraseña = **verificar contra NEXO**.

Cambios (commit `1453a85`):
- Las dos herramientas (contabilidad y nómina) vuelven a mostrar **URL y correo**
  (pre-llenados) + **contraseña en blanco**. Botones: **«Ver previo»** (sin
  contraseña, sólo inspecciona el `.bak` con `Invoke-Paquete -PreviewOnly`),
  **«Generar el .zip»** (verifica la contraseña con `POST /api/v1/auth/login`
  **antes** de generar; TLS 1.2) y **«Salir»**. Al terminar: mensaje que **regresa
  al paso 2** (subir el `.zip` en NEXO) y abre la carpeta del `.zip`.
- Backend: `GET /accounting/contpaqi/herramienta` y `GET /nomina/herramienta` ahora
  incluyen **`nexo.txt`** (`url` = `RENDER_EXTERNAL_URL` o el host del request;
  `email` = usuario autenticado); las herramientas lo leen para pre-llenar.
- Las pantallas avisan que la herramienta **pedirá la contraseña de NEXO**.

Nota honesta: la contraseña es una **confirmación** (los datos ya están en el `.bak`
de la PC), no un candado fuerte. La subida sigue por la pantalla (`fflate`). El
usuario debe **re-descargar** la herramienta (las copias viejas no traen esto).

## 2026-09-02 — Copia íntegra del `.bak`, `.zip` junto al `.bak`, y permisos por departamento

**Copia íntegra + ubicación del `.zip` (commit `7362114`).** Con C:/D: llenos y
respaldos en OneDrive, la copia del `.bak` al temp salía a medias → SQL decía
«media family incorrectly formed». Ahora la herramienta **compara tamaño origen vs
copia** y, si no cuadran, lo dice claro (disco lleno en C: / OneDrive sin bajar);
avisa si el `.bak` está «sólo en línea». Y el **`.zip` se deja junto al `.bak`**
(misma unidad/carpeta; respaldo al Escritorio si no deja escribir), como pidió el
usuario. Tras esto el previo de GRUPO HCGM salió perfecto (469 cuentas, 7223
pólizas, cuadra $135,318,409.76).

**Permisos: importar respaldo lo hace el DEPARTAMENTO, no sólo ADMIN (commit
`1edc911`).** El import de contabilidad exigía `authorize('ADMIN','SUPER_ADMIN')` →
un usuario de contabilidad recibía «Insufficient permissions». Ahora usa
**`requireCapability('contabilidad:capturar')`**: pasan el **grupo CONTABILIDAD** y
el **administrador** (ADMIN/SUPER_ADMIN tienen todas las capacidades). El import de
**nómina** era la única ruta de nómina que seguía con `authorize(...)` en vez de
`soloAdmin` (= `requireCapability('nomina:manage')`) como el resto del módulo; se
**alineó**: pasan **RECURSOS_HUMANOS** + admin (nómina NO la hereda MANAGER; el dato
sensible sigue protegido). El frontend ya dejaba VER la pantalla al grupo
(`GROUP_MODULES.CONTABILIDAD` incluye `contabilidad`). Ojo: si la cuenta de prueba
sigue bloqueada, es que su grupo no es Contabilidad — asignarlo en Usuarios, o usar
el admin.

**Barrido de las demás rutas de contabilidad (commit `7b81b1c`).** Al editar una
póliza salió el mismo «Insufficient permissions»: `PUT /polizas/:id` seguía en
`authorize('ADMIN','SUPER_ADMIN')`. Se revisaron TODAS las rutas de
`accounting.routes.ts` y se pasaron a capacidad las **operativas**: pólizas
(editar, borrar, generar-ventas/compras/cobros-pagos/depreciación, manual, cfdi) y
subir-xml de compras → `contabilidad:capturar`; asignar cuenta a producto de
venta/compra y subcuentas de terceros (código, generar) → `contabilidad:catalogo`.
Quedan en **ADMIN sólo las de plataforma/arranque**: sembrar referencias, activar
contabilidad y sincronizar NIF. Así el grupo CONTABILIDAD y el administrador hacen
todo el trabajo diario del módulo.

## 2026-09-02 — Roadmap de contabilidad del usuario + máscara del código de cuenta (1ª parte)

El usuario pidió un paquete grande para contabilidad. Orden acordado: **D → A/B →
F → C → E** (ver detalle en la memoria `contabilidad-roadmap-import-reportes`):
- **D.** Máscara de despliegue del **código de cuenta**, configurable por el usuario
  por empresa.
- **A/B.** Combo de **año** con todos los años del respaldo (2018→) y el formato de
  selectores de la Balanza aplicado a todos los estados.
- **C.** Agregar **«Estado de resultados»** + modo **anual acumulado** (mes 01-12).
- **E.** Generar **Ventas/Compras/Nómina** desde la pantalla de **Pólizas** y quitar
  las pantallas separadas.
- **F.** Importador que además reconstruya catálogo, y que los **terceros aparezcan
  con su cuenta en «asignar cuenta»** de ventas/compras (no tocar las maestras de
  clientes/proveedores).

**D — 1ª parte LISTA (commit `6e158d2`).** El código guardado NO cambia (`21030026`);
una máscara de **sólo despliegue** que **define el usuario** (ej. `##-##-##-##` →
`21-03-00-26`) dice cómo se ve. `companies.mascara_cuenta`; `GET/PUT
/accounting/mascara`; `utils/cuenta.ts` (`formatCuenta` + `useMascara`). Se
configura en el **Catálogo** (con vista previa) y ya se muestra formateado en
**Catálogo, Pólizas y Balanza**. Códigos no numéricos (`MIG-TEMPORAL`) tal cual.
Falta propagar a generar-pólizas, auxiliar y demás estados.

## 2026-09-02 — Roadmap de contabilidad COMPLETO (máscara, combos de año, terceros, balanza masiva, Cambio de cuenta, generar en Pólizas, Estado de resultados)

Se ejecutó de corrido todo el roadmap que pidió el usuario. Orden D→A/B→F→C→E.

- **D — máscara del código de cuenta, PROPAGADA (commit `6ed454a`).** Además del
  Catálogo/Pólizas/Balanza, `formatCuenta` ya se aplica en los previos de pólizas de
  **Ventas/Compras**, la **depreciación** (Activo Fijo), **Asignar cuenta**, el chip
  de cuenta y el **Auxiliar**. Pendiente menor: los códigos plurales por rubro en los
  estados (`piezas.tsx`), que son por-renglón.
- **A/B — combo de año + selector unificado (commits `105a669`, `55fb11f`).**
  `GET /accounting/ejercicios` = años de `accounting_fiscal_years` + año en curso.
  Componente **`SelectorPeriodo`** (mes + año) reemplaza el input de año a mano de la
  Balanza y el stepper de los estados. Hook **`useEjercicios`** también arregla
  **Pólizas** y **Activo Fijo**, que arrancaban en 2021 (rango fijo) — ahora 2018 en
  adelante según el respaldo.
- **F/SEXTO — terceros del respaldo con su cuenta real (commit `bbb9a5d`).** Al
  generar subcuentas, NEXO inventaba `11002074-001` aunque el respaldo ya trajera la
  cuenta del cliente/proveedor. Ahora, antes de inventar, `resolverOCrearSubcuentaTercero`
  busca una hoja con el mismo agrupador de control (105.01/201.01) y el mismo **nombre
  normalizado** (mayúsculas, sin acentos) aún sin RFC, y la **liga** con su código real.
  Lo que no empate por nombre se arregla con el tool de Cambio de cuenta.
- **QUINTO — balanza de todos los periodos al importar (commit `826ad83`).** El
  import corre `alimentarDesdePolizas` por cada ejercicio × 12 meses **en orden**
  (año, ene a dic, porque el saldo inicial de cada mes es el final del anterior). Así,
  al entrar a la balanza por año, ya están todos al día sin dar «Actualizar desde
  pólizas» mes por mes. El reporte del import dice cuántos periodos se actualizaron.
- **CUARTO — submenú «Cambio de cuenta» (commit `136f431`).** Entre Reportes y
  Auditoría. Dos operaciones: (1) **sustituir** las partidas de una cuenta (por
  defecto `MIG-TEMPORAL`) por otra real, opcional por rango de fechas; (2) **unificar
  duplicadas** (mismo tercero por typo/mayúsculas): funde una cuenta en otra —mueve
  partidas, reengancha hijos, borra la origen— con un buscador que agrupa por nombre
  normalizado. Servicio `cambio-cuenta.service.ts`, 3 rutas (`contabilidad:catalogo`),
  página `CambioCuenta.tsx`. Tras cualquiera recalcula la balanza de los años tocados.
- **E/SEPTIMO — generar pólizas desde la pantalla de Pólizas (commit `64b60b0`).**
  Botones «Generar del mes» (Ventas, Compras, Cobros/Pagos, Depreciación) en Pólizas,
  que llaman los endpoints existentes y refrescan la lista. Las entradas de menú
  «Pólizas de venta/compra» se movieron de Facturas/Compras al submenú de Contabilidad
  (todo se concentra ahí, sin duplicar).
- **C — «Estado de resultados» + modo anual (commit `d294755`).** Nueva pantalla
  «Estado de resultados» (NIF B-3) hasta la utilidad neta. Botón **«Anual»** en el
  selector: como `contextoDelPeriodo` usa `saldo_final` (acumulado), **diciembre YA es
  el ejercicio completo** (acumulado ene-dic) para situación financiera y estado de
  resultados; el botón salta a diciembre.
- **PRIMERO — importar nómina, botón gris (commit `1346e4c`).** El botón «Importar»
  queda gris si el paquete no trae empleados+periodos. Ahora la pantalla AVISA (probable
  causa: se subió el `.zip` de contabilidad en vez del de nómina).

## 2026-09-03 — Segunda tanda de pruebas: terceros del respaldo, Excel anual, activo fijo por rango, nómina y descarga SAT

Al probar el ejercicio completo salieron más ajustes; se fueron resolviendo:

- **Terceros del respaldo en «asignar cuenta».** (1) El import **auto-genera** las
  subcuentas de clientes/proveedores al terminar (commit `2c998bb`), y `formatCuenta`
  ahora aplica la máscara también al código de tercero (`11002074-001` → base con
  máscara + sufijo). (2) `resolverOCrearSubcuentaTercero` **liga la cuenta REAL del
  respaldo** por nombre (bajo el agrupador de control) en vez de inventar; el
  normalizador ignora acentos, mayúsculas **y puntuación** (commit `3e1d530`) para que
  empaten más («VALENZUELA DELFIN, SA DE CV» = «… SA DE CV»). Lo que no empate se une
  con «Cambio de cuenta». Pendiente: casos que aún no empatan (pedidos ejemplos) y el
  orden de numeración de los inventados.
- **Pólizas (imagen 3):** el **número `#folio` es enlace azul** que abre el editor;
  se agregaron accesos «Asignar cuentas: Ventas/Compras» en la pantalla (commit `2c998bb`).
- **Nómina:** (1) diagnóstico preciso del `.zip` — distingue «no trae archivos»,
  «los trae VACÍOS» (el `.bak` no es de NomiPaq) y «faltan empleados/periodos»; el
  extractor verifica `nom10001` (commit `fcf6c38`). (2) Los empleados que **no entran**
  (RFC/CURP inválido por reconstrucción, o RFC repetido — CHECK/UNIQUE de
  `nomina_empleados`) ya se **cuentan como omitidos** y se explican en la tarjeta y en
  los avisos con su RFC (commit `46c09f4`). Falta la causa exacta (pedidos los avisos).
- **Excel ANUAL (12 columnas) (commit `cc5df56`).** Botón «Anual» en Balanza, Situación
  financiera y Estado de resultados → Excel con una fila por cuenta/rubro y **12 columnas
  ene-dic**, encabezado empresa/reporte/fecha-hora. `reporteAnualExcel` + `matrizAnual` +
  `GET /accounting/estados/:anio/anual/excel?tipo=`.
- **Activo fijo por RANGO (commit `1f9013c`).** «Detectar desde compras» acepta
  desde/hasta + botón «Todo el respaldo» (barre desde el primer ejercicio) para hallar
  activos mal codificados en ejercicios anteriores.
- **Descarga SAT tras el import (commit `aec1610`).** Al terminar el import de
  contabilidad, si hay e.firma cargada, se crean los trabajos de descarga masiva del SAT
  (recibidos+emitidos, CFDI) desde el 1-ene del primer ejercicio del respaldo hasta hoy
  (`crearTrabajo` de `sat-descarga`). Sin e.firma, se avisa. Nunca tumba el import.

## 2026-09-03 (contabilidad) — El grupo CONTABILIDAD deja de ver Facturas y Compras (commit `0963f5f`)

A pedido: «que contabilidad tenga el control contable». Se retiran `invoices` y
`purchasing` de `GROUP_MODULES.CONTABILIDAD` en el backend
(`middleware/permissions.ts`) y su espejo del frontend (`utils/permissions.ts`).
Consecuencia: el grupo ya **no** ve el menú de **Facturas** ni el de **Compras**
(órdenes, faltantes, recibir XML) — captura comprobantes no es su trabajo, contabilizar sí.

Las pantallas **Pólizas de venta** y **Pólizas de compra** viven en el menú de
**Contabilidad**, así que se regatean con `ModuleRoute module="contabilidad"` (antes
`invoices`/`suppliers`) para que sigan alcanzables. Efecto colateral buscado: **Monedas**
aparece sola en el menú, porque ese enlace se muestra a quien tiene `exchange_rates` sin
`invoices`, que ahora es el caso de Contabilidad. Sigue viendo tesorería, inventario,
clientes, proveedores, XML y auditoría (69-B) para poder explicar sus cifras.

## 2026-09-03 (contabilidad) — La jerarquía del catálogo por SEGMENTO, no por dígito: una cuenta de movimiento nunca es padre

Dos cosas a pedido. **(1) Menú:** se quita `inventory` (Almacén) del grupo CONTABILIDAD
y, como Clientes vivía dentro del menú de Facturas (que Contabilidad ya no ve), se saca
**Clientes suelto** cuando el grupo trae `customers` sin `invoices` — para ligar el
tercero a su cuenta sin abrir toda la facturación. Se actualizaron los textos del alta.

**(2) El bug de la jerarquía (imágenes 1 y 2).** Al importar, `codigoPadre` buscaba al
padre **zereando dígito a dígito** y tomaba el primer código existente. Con proveedores
`2-10-10-011` eso daba `2-10-10-010` (¡un proveedor real!) en vez de `2-10-10-000`; con
clientes, `1-10-25-051` se colgaba de `1-10-25-050`. Resultado: cuentas de movimiento
tratadas como **cuentas padre** (las verdes con flecha), cuando todos los terceros deben
colgar del **control acumulativo** al mismo nivel (clientes de `1-10-25-000`, proveedores
de `2-10-10-000`, gastos de `6-10-00-000`).

La causa: mezclar dos ideas. El padre no se halla quitando dígitos sino **zereando el
último SEGMENTO** de la máscara (`#-##-##-###` → niveles `1 / 10 / 25 / 050`), y una
cuenta **afectable** (de movimiento) **nunca** puede ser padre. `codigoPadre` ahora
recorre los ancestros por segmento (del más cercano al más lejano) y **salta las hojas**
(afectables); sin máscara, cae al modo dígito pero conserva el salto de hojas. Probado
con 16 casos de las imágenes (clientes, proveedores 21010010/011/020, gastos 61010010/020
y los controles 11025000→11000000, etc.): 16/16.

Además el `INSERT … ON CONFLICT` del catálogo ahora **actualiza `parent_id` y `nivel`**
(antes sólo nombre/agrupador), así que **re-importar repara lo ya cargado** — basta correr
el import con **«Sólo el catálogo»** para recomponer el árbol sin volver a bajar pólizas
ni CFDIs. El árbol (`arbolDeCuentas`) se arma desde `parent_id`, de modo que al corregirlo
la pantalla del catálogo queda bien sola.

**Máscara indicada en el import (mismo día).** Como el formato define los niveles, ahora la
pantalla de import trae un campo **«Formato del código»** precargado con la máscara de la
empresa o, si no hay, con **`#-##-##-###`** (a pedido del usuario). Al importar se **guarda
en `companies.mascara_cuenta` ANTES** de armar el catálogo, así la jerarquía usa esos
segmentos y el código se ve igual en todo NEXO (`11025050` → `1-10-25-050`). Vacío = no
toca la máscara existente. `opciones.mascara` en `importarContpaqi`; `req.body.mascara` en
la ruta; campo con vista previa en `ImportarContpaqi.tsx`.

## 2026-09-03 (contabilidad + auditoría) — Borrar cuentas del catálogo, filtro «sin agrupador» y 3ª pestaña de Auditoría (coincidencias 69-B)

Tanda pedida por el usuario, primera parte (de un pedido de 5). **(A/B) Limpiar el catálogo
importado.** El respaldo «trae errores», así que el Catálogo ahora deja **borrar** cuentas
(papelera en cada hoja): `eliminarCuenta` en `catalogo.service.ts` — borrado REAL, guardado
(rechaza si la cuenta tiene subcuentas o movimientos en pólizas; los saldos por periodo,
derivados, sí se quitan; equivalencias caen por CASCADE). Ruta: `DELETE /accounting/cuentas/:id?duro=1`
(sin `duro`, sigue la baja lógica de antes). Con movimientos manda a «Cambio de cuenta».
Además, filtro **«Sin agrupador»** en el buscador para hallar las cuentas de movimiento que
el import dejó sin código agrupador del SAT (ya se marcaban con badge; ahora se filtran).

**(E) Auditoría: tercera parte = Resultados.** La página `/auditoria` tenía 2 pestañas
(Nuestros comprobantes, Listas 69-B) y el **cruce** con nuestros terceros vivía dentro de la
de padrón. Se separó: `Lista69B` toma una prop `vista` (`'padron'` | `'resultados'`), y
Auditoría suma una 3ª pestaña **«Resultados»** que lista SÓLO las coincidencias, con un
contador en la pestaña (rojo si hay algún DEFINITIVO). Reusa la misma `queryKey` (`lista-69b`),
sin segunda consulta.

Pendientes de la misma tanda: (C) las 4 pestañas de asignación ya existían.

## 2026-09-03 (contabilidad) — Alta rápida de subcuenta cuando la cuenta no existe (parte D)

Al asignar un producto a una cuenta que no está en el catálogo, `CuentaPicker` marcaba
«no existe» y ahí quedaba (y la póliza salía descuadrada). Ahora aparece un botón **«crear»**
que abre una pantallita (`ModalCrearSubcuenta`): muestra la **cuenta de MAYOR** de la que
colgará —adivinada del código tecleado por segmentos de la máscara, o elegible en un combo—,
propone la **subcuenta con su número automático** (`<mayor>-001`, como los terceros) y un
**nombre ya puesto** (la descripción del producto). Se crea y se asigna en el acto. Cableado
en ventas (`TabIngresos`/`RenglonProducto`) y compras (`TabCargos`/`RenglonProducto`), que
son los mismos tableros que usa **Asignación de cuentas**, así que cubre las dos pantallas.

El código propuesto usa formato con guion, que pasa el check `startsWith` de `crearCuenta`.
Además ese check ahora compara **sin separadores** (`105-01-001` cuelga de `105.01` igual que
`11025000-001` de `11025000`): el estilo de puntos/guiones no decide la validez, sólo los
dígitos. Sin cambios de BD.

## 2026-09-03 (SAT descarga) — Diagnóstico: por qué no baja con frecuencia + contador de XML honesto

El usuario reporta que el motor no baja seguido y «no trabaja a las 6am». Diagnóstico
(sin tocar la e.firma, que sí funciona):

1. **La causa de las 6am: el cron está APAGADO.** `registerSatDescargaCron` se auto-desactiva
   si `ENABLE_SAT_DESCARGA_CRON !== 'true'`. Como la e.firma valida, `SAT_VAULT_KEY` ya está;
   el único switch faltante es **`ENABLE_SAT_DESCARGA_CRON=true`** en Render. Sin él no se
   registran ni el job de 6:00 (CDMX) ni la red de 15 min → nada avanza solo; sólo avanza al
   pulsar el botón, y cada pulsada hace 5 solicitudes (`POR_CORRIDA`). De ahí «no baja seguido».
2. **«13 paquetes, 0 XML» en emitidos NO es falla.** `descargarPaquete` contaba `guardados`
   (filas NUEVAS): `indexarCfdi` sólo cuenta si el `ON CONFLICT … WHERE xml IS NULL` inserta/
   rellena. Los emitidos ya están en el sistema → 0 nuevos → 0 en la pantalla, aunque el XML sí
   bajó. **Arreglado:** ahora `xml_extraidos` = XML **extraídos** del paquete (lo que trajo), y
   el log conserva cuántos eran nuevos. (Aplica a descargas NUEVAS; los trabajos ya EXTRAIDOS
   no se recalculan salvo re-descarga.)
3. **«Con errores» = un paquete del lote falló** (12 de 13, 4 de 5): `actualizarTotales` marca
   `CON_ERRORES` si alguna partición quedó RECHAZADA/FALLIDA; el resto sí entró. Se re-arma con
   **«Reintentar»** (`reintentarAtoradas`), sin borrar nada.
4. **Metadata «0/13»:** las particiones de metadata están PENDIENTE, no rechazadas — no han
   tenido turno porque el cron está apagado y cada pulsada manual atiende primero las CFDI. Con
   el cron encendido, avanzan dentro del presupuesto (40 solicitudes/día por defecto).

Acción del usuario (en RENDER, no en su PowerShell): poner `ENABLE_SAT_DESCARGA_CRON=true` y
reiniciar. La descarga diaria pide 3 días atrás (traslape que el índice descarta por UUID); un
ejercicio histórico tarda varios días a propósito (no apaga la diaria).

## 2026-09-03 (contabilidad) — "Todo el año" al generar pólizas de venta/compra (y cobros/pagos)

El selector sólo dejaba generar mes por mes. Ahora hay opción de **todo el año**: en
`PolizasVenta`/`PolizasCompra`, botón «Todo el año» junto a «Generar pólizas del mes»; en
la pantalla de `Pólizas` (lista), un check «todo el año» que aplica a Ventas/Compras/Cobros
(la Depreciación sigue siendo mensual). Backend: `generarVentasDelAnio`/`generarComprasDelAnio`/
`generarCobrosPagosDelAnio` en `polizas.service.ts` recorren los meses (del año en curso, sólo
hasta el mes actual) y suman; las rutas aceptan `todoElAnio`. Idempotente: cada mes no duplica.

## 2026-09-03 (contabilidad) — Catálogo que se respeta: borrados que persisten, partidas a MIG, y control de tercero por rubro

Tres arreglos sobre el mismo problema («el respaldo trae errores y quiero un buen catálogo»):

1. **Borrar ya no revive al reimportar (B).** Nueva tabla `accounting_cuentas_excluidas`
   (lápida por empresa+código). `eliminarCuenta` la registra al borrar; `importarCuentas`
   salta cualquier código en ella (y avisa cuántas respetó). `crearCuenta` la quita si el
   usuario re-crea ese código a propósito. Migración `2026-09-03_cuentas_excluidas.sql`
   (corre sola en el arranque de Render).
2. **Partidas → MIG-TEMPORAL al borrar (D).** Antes `eliminarCuenta` se NEGABA si la cuenta
   tenía movimientos. Ahora, como pediste, las **pasa a la cuenta temporal de migración**
   (`MIG-TEMPORAL`) y borra la cuenta; el mensaje dice cuántas partidas movió. Se reasignan
   luego con «Cambio de cuenta».
3. **Terceros ya no se mezclan (C).** `cuentaControl` (catalogo-terceros) tomaba de control la
   cuenta con MÁS hijos y caía en una hoja mal clasificada del respaldo («112-00-003 Uber»,
   activo con agrupador 201.01), amontonando proveedores y clientes bajo Uber. Ahora ordena
   para que gane una cuenta **acumulativa (no hoja)** y del **rubro correcto** (clientes 1xx /
   proveedores 2xx); hijos y nivel sólo desempatan. Efecto: los terceros nuevos se numeran bajo
   el control correcto (105.xx / 201.xx). Para lo YA mezclado: borrar esas cuentas (sus partidas
   van a MIG) y re-generar subcuentas — ahora caen bien.

## 2026-09-03 (contabilidad) — Herramientas para "hacer un buen catálogo": reorganizar terceros, asignar agrupador, filtro mal capturadas

A pedido del usuario (aclaró que «anexo 20» era: asignar agrupadores a las que no los tienen
y quitar las mal capturadas):

- **Reorganizar terceros** (botón en Catálogo). `reorganizarTerceros` (catalogo-terceros):
  cada cuenta con agrupador de tercero (105.xx cliente / 201.xx proveedor) que sea HOJA y NO
  cuelgue de su control correcto se MUEVE bajo él y se RENUMERA (`<control>-NNN`), heredando
  tipo/naturaleza del control. Sus partidas la siguen (misma cuenta: sólo cambia padre y
  código). Varias pasadas (al vaciar un padre mal usado, ése también toca moverse). Resuelve
  el «112-…-… Uber» con 24 terceros mezclados. Ruta `POST /cuentas/reorganizar-terceros`.
- **Asignar agrupador** (botón). `asignarAgrupadorFaltante` (catalogo): rellena el agrupador
  vacío heredándolo del padre, propagando hacia abajo en pasadas. Ruta `POST /cuentas/asignar-agrupador`.
- **Filtro «Mal capturadas»** en el buscador: cuentas cuyo rubro del código ≠ rubro del
  agrupador (activo 1… con agrupador 2…, como Uber) — para hallarlas y borrarlas.

Flujo de limpieza sugerido: Asignar agrupador → Reorganizar terceros → filtro «Mal capturadas»
para revisar/borrar lo que siga raro (el borrado ya persiste y manda partidas a MIG-TEMPORAL).

## 2026-09-03 (reportes) — Cobranza detallada en Facturas; se deshabilitan Cobranza/Ventas/Fiscal

`Reports.tsx` tenía 4 tabs (Cobranza, Cobranza detallada, Ventas, Fiscal). A pedido:
- **Cobranza detallada** se expone también en **Facturas**: `ReceivablesReport` ahora se exporta
  y se reutiliza en `CobranzaDetallada.tsx` (ruta `/invoices/cobranza-detallada`, módulo
  invoices, item en el menú Facturas). Misma lógica y PDF, sin duplicar.
- **Cobranza, Ventas y Fiscal quedan DESHABILITADOS** (flag `MOSTRAR_OTROS=false` en la página
  de Reportes) — se conservan sus componentes para reubicarlos donde el usuario diga.

## 2026-09-03 (SAT descarga) — Calendario de cobertura de XML (paso 1-3)

Diseño aprobado por el usuario (calendario día a día desde el inicio del respaldo, marcando lo
que ya está en NEXO). Implementado:

- **Endpoint de cobertura** (sólo lectura): `GET /sat-descarga/cobertura?anio=&direccion=` →
  `coberturaDelAnio` (programacion.service) cruza `cfdi_recibidos` (CFDI por día) con
  `sat_particiones` CFDI (rangos pedidos + estado). Estado por día: **nexo** (hay CFDI),
  **proceso** (solicitud en vuelo), **sincomp** (SIN_DATOS: pedido y contestado vacío), **falta**
  (nadie lo pidió). TZ-safe con UTC. Devuelve días + resumen + anioMin (para el navegador).
- **Pantalla** `CalendarioSat.tsx` (ruta `/xml-sat/calendario`, item «Calendario» en el menú XML):
  heatmap mensual, toggle recibidos/emitidos, navegación de año (desde anioMin), leyenda con
  conteos, tooltip por día (estado + nº CFDI).
- **Acción «Llenar huecos del año»**: `POST /sat-descarga/llenar-huecos` → `llenarHuecos` crea
  trabajos SÓLO para los meses con días en 'falta' (no re-pide lo cubierto, cuida la cuota del
  SAT); el motor los baja dentro del presupuesto. Requiere el cron encendido
  (`ENABLE_SAT_DESCARGA_CRON=true`) para que avancen solos.

## 2026-09-03 (contabilidad) — Terceros con el FORMATO del catálogo + capturar clientes/proveedores

Dos arreglos a pedido (imágenes 2 y 3: los terceros salían `1-10-25-001-001`, guion de más):

- **Numeración de terceros en el formato de la MÁSCARA.** `codigoSiguienteTercero` rellena el
  ÚLTIMO segmento del control: `1-10-25-000` → `1-10-25-001`, `1-10-25-002`… (como el respaldo),
  no el viejo `<control>-NNN`. Sin máscara cae a dash. Se usa en `resolverOCrearSubcuentaTercero`
  (con ctx {mascara, usados} compartido por lote) y en `reorganizarTerceros`, que además ahora
  **renumera** los que están bajo el control correcto pero con formato viejo (`esFormatoMascara`),
  y marca el tercero movido como `permite_movimientos=true`. Probado con 6 casos: OK.
- **`cuentaControl` elige el control «redondo».** Antes ordenaba por MÁS HIJOS y caía en
  `1-10-25-001` (que había acumulado terceros) en vez de `1-10-25-000`. Ahora: acumulativa +
  rubro + **código ASC** (el `…-000` gana) + nivel. Así los terceros cuelgan del mayor correcto.
- **Capturar clientes/proveedores en su catálogo** (`capturarTercerosEnCatalogo`,
  `POST /accounting/terceros/capturar-catalogo`): mete en `customers` (rol es_cliente/es_proveedor)
  los terceros conocidos por CFDI (receptor/emisor) y subcuentas — RFC + nombre, sin pisar nombres
  curados. Botón «Capturar en catálogo» en las pestañas Clientes (Pólizas de venta) y Proveedores
  (Pólizas de compra); aparecen luego en las pantallas de Clientes/Proveedores.

## 2026-09-03 (contabilidad + admin) — Partidas en Cambio de cuenta, Pólizas anidadas, editar rol de usuario

- **Cambio de cuenta ahora muestra las PARTIDAS de la cuenta.** `partidasDeCuenta`
  (cambio-cuenta.service) + `GET /accounting/cuentas/:id/partidas` devuelven los renglones de
  póliza de una cuenta con su rango de fechas y sumas. En la pantalla, la pestaña «Sustituir
  temporal» lista las pólizas de la cuenta origen (por defecto MIG-TEMPORAL) —para saber desde
  qué fecha reasignar—, y en «Unificar duplicadas» cada cuenta tiene «ver pólizas». Componente
  `PartidasDe`.
- **Pólizas de venta/compra anidadas bajo «Pólizas».** En el menú de Contabilidad, «Pólizas» pasó
  a ser subgrupo (como Reportes) con hijos: Todas las pólizas, Pólizas de venta, Pólizas de compra.
- **Editar usuario (rol/grupo/nombre) en Usuarios.** Botón ✏️ por usuario → `EditarUsuarioModal`
  que usa `PUT /admin/users/:id` (ya existía) para cambiar rol —p.ej. convertir un USER de
  contabilidad en ADMIN, para que pueda cargar la e.firma— sin ser super administrador. Sólo
  super-admin (el router de admin/users ya lo exige).

## 2026-09-03 (contabilidad + SAT) — Pólizas negativas, agrupador automático, control redondo, combos y límite de 6 años

- **`jl_no_negativos` (95 pólizas omitidas).** El importe de un movimiento CONTPAQi puede venir
  NEGATIVO (correcciones); un cargo negativo viola el CHECK. En `importarPolizas` ahora un cargo
  negativo se pasa a abono y al revés (el asiento sigue cuadrando). Recupera las 95.
- **Agrupador automático al importar.** `importarCuentas` corre `asignarAgrupadorFaltante` al
  terminar (varias pasadas, hereda del padre) — como pulsar «Asignar agrupador».
- **Control de tercero «redondo».** `cuentaControl` ahora prefiere PRIMERO el mayor que termina en
  ceros del último segmento (1-10-25-000), usando la máscara — antes ganaba 1-10-25-001 (afectable
  que acumuló subcuentas) y numeraba 1-10-25-001-001. Se pasa la máscara desde resolverOCrear y
  reorganizar. (Correr «Reorganizar terceros» renumera lo viejo a 1-10-25-002, 003…)
- **Calendario: combo de año** en vez de flechas ‹ ›.
- **Descarga: límite de 6 años del SAT.** `crearTrabajo` recorta el inicio a 6 años atrás y rechaza
  con mensaje claro si TODO el rango es más viejo (antes el SAT devolvía «XML Mal Formado … mayor a
  6 años»). Cubre todos los caminos (ejercicio, diario, llenar-huecos, manual). En «Traer
  comprobantes» los botones de año se volvieron **combo de año** (últimos 6) + botón **«Todos (6 años)»**.

## 2026-09-03 (contabilidad) — El import captura AMBOS catálogos: clientes y proveedores

Los clientes quedaban en su catálogo pero los proveedores no. Ahora `importarContpaqi`, tras
generar las subcuentas, corre `capturarTercerosEnCatalogo` para **cliente Y proveedor** (RFC +
nombre en `customers`, es_cliente/es_proveedor). Para lo ya importado sin re-importar: botón
«Capturar en catálogo» en Pólizas de compra → Proveedores.

## 2026-09-03 (contabilidad + SAT) — Pólizas pendientes (nada se pierde) + cadencia 45 min con agresivo nocturno

- **Pantalla «Pólizas pendientes».** Tabla `contpaqi_polizas_pendientes` (migración 2026-09-03b):
  cuando una póliza del respaldo no entra (movs<2, fecha inválida, o error como jl_no_negativos),
  `importarPolizas` la guarda CRUDA (con sus movimientos) + el motivo, en vez de sólo contarla. Al
  re-importar, la que ya entra se borra de ahí (borrarPend en éxito y en ya-existía). Ruta
  `GET /accounting/polizas-pendientes` + `DELETE .../:guid`; pantalla `PolizasPendientes.tsx` bajo
  el subgrupo Pólizas del menú. Así se cumple «que nada se pierda».
- **Motor: cadencia 45 min + agresivo de noche.** El cron pasó de `*/15` a `*/45`. `avanzar` acepta
  un `factor`; el cron lo pone en **4 de noche (22:00–06:59 CDMX)** —cuando el SAT está menos
  saturado— y 1 de día, escalando paquetes/verificaciones/solicitudes por corrida. «Avanzar ahora»
  (manual) sigue con factor 1.

## 2026-09-03 (contabilidad) — Sugerencia automática de cuenta por clave SAT (el motor propone, tú confirmas)

En Asignación de cuentas (pestañas Ventas/Compras), para cada producto SIN cuenta el motor sugiere
una: `sugerenciasCuenta` (ventas-cuentas.service) devuelve las claves ya asignadas + la cuenta
dominante; el frontend casa la ClaveProdServ por **prefijo** con las asignadas (misma familia del
SAT → misma cuenta, ≥4 dígitos comunes) y, si no, usa la dominante. En el renglón sale «sugerido:
<cuenta> · usar» y arriba un botón «Aplicar sugerencia a los N que faltan». El usuario confirma;
nunca se asigna solo. Ruta `GET /accounting/sugerencias-cuenta?direccion=`. Primer paso del patrón
de contabilización por clave (siguiente: afinarlo con Anexo 24/NIF por categoría del SAT).

---

## 2026-09-05 → 2026-09-07 (contabilidad + nómina + SAT) — Continuidad de dos respaldos, la raíz del descuadre de terceros, conciliación contable, y el "Cuadre contable"

Tanda larga de afinación sobre la contabilidad importada. El hilo conductor: el
respaldo trae su propia numeración y su propio orden, y el sistema tiene que
**respetarlos**, no reinventarlos — y al final poder **certificar** que todo cuadra.

**Dos respaldos con continuidad (2017 + 2018→) (commit `ed27046`).** El usuario tiene
un respaldo con los últimos 3 meses de **2017** y otro de **2018 en adelante**. Al
subir el segundo, los combos de año arrancaban en 2018 y los terceros se duplicaban.
Decisión: `ANIO_MIN_CONTABLE = 2017` (`frontend/src/utils/anios.ts`) y de-dup de
terceros al ligar (busca la subcuenta existente por RFC en todo el rubro antes de
crear). Consecuencia: la transición 2017→2018 es coherente y no duplica clientes ni
proveedores.

**La RAÍZ de "los clientes caen en 1-10-02-### y no en 1-10-25-###" (commit `e5460a1`).**
Síntoma: una cuenta suelta `1-10-02-074` "se hizo de mayor" y acumulaba clientes que
debían colgar de `1-10-25-###`. Causa: el mayor de clientes `1-10-25-000` trae el
agrupador **padre `105`**, y sus terceros el específico `105.01`; `cuentaControl`
buscaba **sólo** `105.01`, así que NO veía el mayor y agarraba como "control" la primera
hoja con `105.01` que encontraba. Fix: buscar por `105.01` **O** su padre `105` (igual
proveedores `201.01`/`201`), preferir el mayor «redondo» (`…-000`) y el que ya tiene más
terceros. Las cuentas mal ubicadas ya creadas se arreglan con **fusión manual** (commit
`b906ad0`, Cambio de cuenta → «Fusionar (borra la origen)»: mueve partidas, reengancha
hijos y borra la origen).

**Filosofía de numeración de terceros — RESPETAR el respaldo (commit `a0718a3`).**
Corrección del usuario: "no se trata de asignarle un número nuevo, se trata de respetar
el número de cada cuenta y su orden, y ver las que les falta el dígito agrupador del
SAT". Antes, al no reconocer un tercero (porque le faltaba agrupador) el sistema
**inventaba** un código. Ahora «Generar subcuentas» corre `asignarAgrupadorFaltante`
(hereda el agrupador del padre) en vez de renumerar; con el agrupador puesto, el enlace
encuentra la cuenta REAL del respaldo y la liga por su número. Además: **no se deduce el
agrupador por el número de cuenta** (los catálogos no siempre coinciden con el del SAT);
sólo se **señalan** las cuentas a las que les falta. `reorganizarTerceros` queda como
botón manual, no corre en automático.

**Una persona = varios roles.** Un mismo RFC puede ser cliente, proveedor, acreedor y
accionista a la vez; esas cuentas NO son duplicados. `candidatasDuplicadas` agrupa por
nombre **+ rubro** (commit `000d507`), y el auto-ligado del import es por rubro, así que
nunca se funden roles distintos.

**Conciliación CONTABLE (commits `fd3832e`, `2b3ac83`, `37d125d`, `78bfd30`).** Pantalla
50/50: a la izquierda los movimientos del banco (del estado de cuenta), a la derecha la
**cuenta 102 de la contabilidad** con sus cargos y abonos (el "libro"). Botones
**Sugerir** (casa por importe ±0.10 y fecha ±2 días), **Cotejar** (empata contra los
renglones 102 ya asentados) y **Contabilizar**. Bug corregido: `contabilizar` usaba
`String(m.fecha)` sobre un objeto Date de node-postgres → "invalid input syntax for type
date: 'Tue Jan 02'"; se cambió a `TO_CHAR(bm.fecha,'YYYY-MM-DD')`. Se eliminó la vieja
pestaña de conciliación en Tesorería (commit `623ae71`).

**Bug del calendario de descarga SAT todo gris (commit `7a5e1cc`).** Causa idéntica al
de arriba: una columna `::date` de node-postgres regresa un objeto **Date**, no un
string; `String(date).slice(0,10)` daba "Wed Jan 02" y NINGÚN día casaba con las claves
`YYYY-MM-DD`. Fix: `TO_CHAR(...,'YYYY-MM-DD')` en las tres queries de cobertura. Se hizo
además un calendario **combinado** (emitidos+recibidos, peor color de los dos) con conteo
por día y doble-clic al detalle (commit `6fa73bb`), y un botón «Limpiar terminados» en el
monitor XML (commit `37d125d`).

**Bug `ORDER BY (FALSE)` — "non-integer constant in ORDER BY" (commit `c58dffe`).** Cuando
la empresa no tenía máscara de cuenta fijada, `cuentaControl` construía un `ORDER BY` con
una constante booleana suelta y Postgres lo rechazaba → se **omitían todas las pólizas de
venta/compra**. Fix: armar el `ORDER BY` por partes y `MASCARA_DEFAULT = '#-##-##-###'`
para que la numeración de terceros no dependa de que alguien fije la máscara.

**Nómina (commits `78bfd30`, `c07aa43`, `600df8a`).** (1) La zona era `'frontera'` y
violaba el `CHECK` de `nomina_empleados_zona` → 4 empleados rechazados (por eso salían 3
expedientes de 6); corregido a `'frontera_norte'`. (2) Percepciones/deducciones negativas
violaban el `CHECK` de montos (totales ≥ 0); se voltean al lado correcto. (3) La
pre-nómina ahora abre **una columna por cada percepción y por cada deducción del Anexo 20**
(dinámicas), no amontonadas en «Otros»; son los conceptos que se agregan estando ya la
pre-nómina, antes de timbrar.

**Reportes anuales y Auxiliar (commits `36735d5`, `bfbf459`, `53cea91`).** Se completó el
reporte **anual** (12 columnas) para Flujo de efectivo, Cambios en el capital y Razones.
Nuevo **Auxiliar de cuentas** (el mayor de una cuenta en un rango de fechas con saldo
corriente); su selector va por **código/orden de catálogo**, no alfabético (petición
explícita: las cuentas se ordenan por aparición, no por nombre). «Todo el año» (mes=0) en
los combos de pólizas de venta/compra (commit `bfbf459`).

**NUEVO: "Cuadre contable" — el auditor de la partida doble (commit `5f32bd3`).** Backend
`validacion-contable.service.ts` + `GET /accounting/validacion/:anio/:mes` (mes=0 = año
completo). Tres pruebas, de lo micro a lo macro: (1) **póliza por póliza** cargos=abonos y
≥2 renglones —revisa TODA la contabilidad hasta el corte, excluye REVERSADA—; (2)
**balanza** total; (3) **balance ↔ estado de resultados** (activo = pasivo+capital,
utilidad vs cuenta 305) y **lista las cuentas con saldo sin agrupador SAT**. Sólo
diagnostica, no cambia nada. Pantalla `/contabilidad/validacion` con combos, veredicto y
tablas. **Insight clave:** como el trigger de BD `poliza_cuadra` (DEFERRABLE) impide
guardar pólizas descuadradas y la balanza se deriva de las pólizas, **ambas cuadran
siempre**; por eso, si el estado de situación financiera no cuadra, la causa es cuentas
con saldo **sin agrupador** (se caen de los rubros) o un pequeño descuadre de apertura —
y eso es justo lo que la pantalla señala.

**Menú de Contabilidad en orden alfabético (commit `5f32bd3`).** Los items del grupo se
ordenaron A→Z, con dos excepciones a propósito: el submenú «Pólizas» conserva «Póliza
manual» primero (petición previa) y «Reportes» conserva la secuencia natural de los
estados financieros.

### Verificación en producción (2017)

Con la balanza de apertura 2017 cargada, **Octubre 2017 cuadra perfecto** en Cuadre
contable: balanza $1,700,760.61 = $1,700,760.61 (dif $0.00), balance activo $94,505.13 =
pasivo+capital $94,505.13 (dif $0.00), todas las pólizas cuadran; utilidad del periodo
−$2,221.54 (pérdida, correcta). El descuadre de **760.67 que aparecía en Diciembre 2017**
se rastrea mes a mes con la propia pantalla (Oct cuadra → revisar Nov y Dic; la tabla de
«cuentas sin agrupador» dirá cuál se cae).

### Decisión pendiente para mañana

**Condicionar la e.firma ANTES de importar cualquier respaldo.** Hoy, al importar un
respaldo, si hay e.firma cargada se crean solos los trabajos de descarga masiva del SAT
(recibidos+emitidos) desde el primer ejercicio del respaldo hasta hoy; si NO hay e.firma,
sólo **avisa** y sigue. El usuario quiere que la e.firma sea **requisito**: como el
respaldo va a disparar la solicitud de TODOS los XML al SAT, todo debe quedar conectado.
Cambio a hacer: **bloquear el import del respaldo si la empresa no tiene e.firma
cargada** (mensaje claro que lleve a cargarla), en vez de sólo avisar después.
Relacionado con el flujo de `sat-descarga` (`crearTrabajo`) que ya existe.

---

## 2026-09-08 (contabilidad + SAT) — La e.firma es REQUISITO para importar un respaldo de contabilidad

**Contexto.** Cerrando el pendiente de ayer: el import de un respaldo dispara la descarga
masiva de TODOS sus XML al SAT (emitidos+recibidos, desde el primer ejercicio hasta hoy),
para que la contabilidad importada quede conectada con sus comprobantes reales. Antes, si
faltaba la e.firma sólo se **avisaba** al final y el import seguía → contabilidad cargada
pero sin sus XML, desconectada.

**Decisión.** La e.firma pasa de *sugerencia* a **requisito bloqueante** del import de
contabilidad.

**Cambio (backend, `contpaqi-import.service.ts` → `importarContpaqi`).** Guarda al INICIO,
justo tras validar el RFC y **antes de tocar nada**: `credencialDeEmpresa(companyId)`. Si
no hay credencial, o si está **vencida** (`cred.vencida`, porque una e.firma vencida no
autentica ante el SAT), lanza Error y detiene el import con un mensaje que manda a «XML del
SAT → Descargar del SAT». Se **exime** el import de **sólo-catálogo** (`opciones.soloCatalogo`):
ese no baja XML, así que no necesita e.firma. La comprobación del final (paso 6-2) se
conserva como defensa y sólo avisa.

**Cambio (frontend, `ImportarContpaqi.tsx`).** Al abrir la pantalla consulta
`getSatCredencial()`; si falta o venció, muestra un **banner ámbar** explicando el
requisito (con la fecha de vencimiento si aplica) y **deshabilita el botón Importar**,
salvo que se marque «Sólo el catálogo». Así el usuario se entera ANTES de preparar el
paquete y elegir años, no al final.

**Alcance.** Sólo el import de **contabilidad**. El de **nómina** NO dispara descarga de
XML (no usa `crearTrabajo`), así que se deja sin la guarda; si algún día el import de
nómina también pide sus CFDIs al SAT, se extiende. Ambos builds (backend/frontend) pasan.

**Pendientes que siguen:** (2) rastrear el descuadre de 760.67 en Dic-2017 con Cuadre
contable (Nov→Dic); (3) confirmar `ENABLE_SAT_DESCARGA_CRON=true` en Render para que la
descarga masiva corra sola; luego, la normalización/limpieza de clientes.

---

## 2026-09-08 (contabilidad) — Localizador de descuadre + catálogo en columnas + Excel

**Localizador del descuadre (Cuadre contable).** Nov-2017 confirmó que balanza y todas
las pólizas cuadran pero el balance no ($760.67) y SIN cuentas «sin agrupador». Causa:
cuentas que SÍ tienen agrupador pero su mayor cae en un HUECO de los rangos con que se
arma el estado (p.ej. 605/606 mano de obra, o la 305 del resultado). `localizarDescuadre()`
(validacion-contable.service) reconcilia por SECCIÓN (suma completa del grupo, como la
regla A5-ECUACION, menos lo presentado → activo/pasivo/capital/resultado) y por CUENTA
(agrupador fuera de `RANGOS_EN_RUBRO`). La pantalla muestra la sección del hueco y la
tabla de cuentas culpables. Se calcula sólo si el balance no cuadra.

**Catálogo de cuentas en columnas.** Se reacomodó cada renglón del árbol para que el
agrupador SAT y la naturaleza queden en COLUMNAS FIJAS (el nombre es flexible y absorbe la
sangría del árbol; SAT/Nat/Tipo/acciones van pegados al borde derecho con ancho fijo), más
un renglón de encabezado (Cuenta · Agrupador · Nat · Tipo). Así el agrupador se escanea de
un vistazo (lo pidió el usuario). El agrupador se muestra SIEMPRE (antes se ocultaba cuando
era igual al código); «sin» en ámbar cuando falta.

**Exportar / importar el catálogo en Excel.** `catalogoExcel` (reportes-export) baja todo
el catálogo (código, nombre, agrupador, nombre del agrupador, naturaleza, tipo, nivel,
movimientos) en orden de código. `importarCatalogoExcel` (catalogo.service) reimporta el
Excel editado: casa por CÓDIGO contra cuentas existentes y actualiza NOMBRE y AGRUPADOR SAT
si cambiaron; NO crea, NO borra, NO toca naturaleza/tipo (se heredan del padre). Reusa
`actualizarCuenta` (valida el agrupador contra el Anexo 24) y devuelve reporte
(actualizadas / sin cambio / no encontradas / errores). Rutas `GET
/accounting/cuentas/catalogo/excel` y `POST /accounting/cuentas/catalogo/importar`
(`contabilidad:catalogo`). Botones en la pantalla: Exportar (todos) e Importar (con
permiso de catálogo).

---

## 2026-09-08 (contabilidad) — «Proponer agrupador (SAT)»: comparar el catálogo con el Anexo 24

**Contexto y el flujo que fijó el usuario.** Para sacar el error de captura del SAT hay que
tener el agrupador de cada cuenta. El usuario define este flujo: **1) subir catálogo**
(respaldo con «Sólo el catálogo», ya sin agrupador) → **2) asignar el dígito agrupador**
(comparando con el catálogo del SAT) → **3) subir respaldo completo** (pólizas + motor de
nómina + liga de terceros/UUID por nombre y cuenta + motor de cuadre).

**Reconciliación con la regla previa.** Antes se pidió «que NO deduzca el agrupador por el
número, sólo señalar los que faltan». Esto NO lo contradice: el nuevo motor deduce por
**nombre** (no por número) contra el Anexo 24 y **sólo PROPONE** —con confianza y razón—;
el usuario confirma antes de aplicar. Nunca aplica a ciegas ni por el número.

**Cómo (commit de hoy).** Se reusó el mapeador que ya existía para balanzas ajenas
(`mapeador-sat.service` → `proponerMapeo`): resuelve las cuentas SUMARIAS por su nombre
contra el Anexo 24 y las hojas HEREDAN del padre (una subcuenta de cliente no se llama como
un rubro del SAT, pero su mayor «CLIENTES» sí; «MANO DE OBRA» → 605). Como los códigos del
catálogo propio son puro dígito (sin guiones), se le añadió la opción `yaMarcadas` para no
recalcular hoja/padre con la heurística de guiones —el parentesco ya se conoce por
`parent_id`—. `catalogo.service`: `proponerAgrupadoresDelCatalogo` (propone sólo para las
que hoy no tienen agrupador) y `aplicarAgrupadoresPropuestos` (reusa `actualizarCuenta`, que
valida cada agrupador contra el Anexo 24). Rutas `GET /accounting/cuentas/agrupador/propuestas`
y `POST /accounting/cuentas/agrupador/aplicar` (`contabilidad:catalogo`). Pantalla: botón
«Proponer agrupador (SAT)» → modal con resumen (alta/media/baja), tabla con agrupador
editable y confianza, y «Aplicar seleccionadas» (ALTA/MEDIA vienen marcadas; BAJA se revisa).

**Pendiente por confirmar del usuario:** qué es exactamente el error «serp/17» que quiere
quitar (mensaje de NEXO, del SAT al validar la balanza, u otro) — para verificar que
asignar el agrupador realmente lo resuelve.

---

## 2026-09-08 (SAT descarga) — Reemplazar la e.firma + aclaración de las DOS e.firma

**Las dos e.firma (causa de "cargué la e.firma pero no me deja descargar").** En NEXO la
e.firma se usa en DOS lugares distintos, con almacenes distintos: (1) el **manifiesto PAC**
(Expediente del emisor) firma un documento para autorizar el timbrado — es una firma
transitoria; (2) la **descarga del SAT** (menú XML → XML del SAT) guarda .cer+.key+contraseña
CIFRADOS en la bóveda (`sat_credenciales`) para autenticar ante el SAT y bajar los XML. Firmar
el manifiesto NO llena la credencial de descarga: hay que subir la e.firma tambien en la
pantalla de XML. La sección «Traer comprobantes del SAT» sólo aparece con una credencial de
descarga cargada y **no vencida**.

**Reemplazar la e.firma (commit de hoy).** La e.firma vence, se revoca o caduca, así que hace
falta sustituirla. Antes, con una credencial cargada, la pantalla sólo ofrecía «Borrar» y la
forma de carga aparecía únicamente cuando NO había ninguna (reemplazo en dos pasos, poco
obvio). Ahora, en `XmlRecibidos.tsx`, con credencial cargada y siendo ADMIN aparece un botón
**«Reemplazar»** que despliega la forma de carga en línea; subir la nueva la sustituye en su
lugar (`guardarCredencial` hace `INSERT … ON CONFLICT (company_id, rfc) DO UPDATE`, no deja a
la empresa sin credencial). Si la actual está **vencida**, sale un aviso rojo que empuja a
reemplazarla (con ella vencida la descarga está deshabilitada). Sigue existiendo «Borrar».

**Recordatorio operativo:** crear el trabajo (pedir al SAT) funciona en cuanto hay credencial
válida; para que AVANCE solo hace falta `ENABLE_SAT_DESCARGA_CRON=true` en Render (o usar
«Avanzar ahora»). Cargar/borrar/lanzar descargas es sólo rol **ADMIN**.

---

## 2026-09-08 (contabilidad) — Reportes ESPECIALES + colores en botones del catálogo

**Reportes especiales (Contabilidad → Reportes → Especiales).** Versiones de
diagnóstico de la balanza y de la situación financiera, agrupadas por **dígito
agrupador del SAT** y con cada **cuenta contable**, para ver DÓNDE está el error
(cuentas sin agrupador o mal agrupadas que descuadran el balance sin descuadrar
ninguna póliza). No calculan nada nuevo: reusan `balanzaDelPeriodo`,
`contextoDelPeriodo`, `situacionFinanciera`/`resultadoIntegral` y los helpers
`enRubro`/`seccionDe` (exportados de `validacion-contable.service`).
`reportes-especiales.service.ts`: `balanzaEspecial` (agrupa las cuentas por su
agrupador, subtotales, los «sin agrupador» primero) y `situacionEspecial`
(encabezado con el cuadre OFICIAL de `situacionFinanciera`; luego sección →
agrupador → cuenta; y una tabla de «fuera de rubro» = la causa del descuadre).
Rutas `GET /accounting/reportes-especiales/{balanza,situacion}/:anio/:mes`.
Pantalla `ReportesEspeciales.tsx` con dos pestañas y combos de año/mes.

**Colores en botones del catálogo.** Guardar/Cancelar (editar cuenta y nueva
cuenta) salían como texto plano. Ahora Guardar es **verde** (emerald sólido) y
Cancelar **azul** (contorno sky), para distinguirlos como los colores del
calendario (`CatalogoCuentas.tsx`).

---

## 2026-09-08 (contabilidad) — Repaso a fondo del cuadre: apertura, flujo, folio, fechas y utilidades

Tanda de correcciones y utilidades revisando la contabilidad real de 2017-2018.

**BUG raíz — la balanza «desde pólizas» perdía las cuentas sin movimiento (commit
`d8bf31f`).** `alimentarDesdePolizas` sólo insertaba en `accounting_period_balances` las
cuentas con movimiento del mes; las de apertura/arrastre sin movimiento (capital social
301, resultados de ejercicios anteriores 304, etc.) desaparecían → el balance no cuadraba
(Nov-2017: capital −5,500.21 en vez de −4,739.54, dif. 760.67). Fix: tras las cuentas con
movimiento se **arrastran** las que traen saldo del mes anterior (`saldo_final =
saldo_inicial`). Hay que re-derivar los meses afectados EN ORDEN.

**Reconstruir año completo (commit `acc972b`).** Botón «Reconstruir año» en Balanza:
`alimentarAnioDesdePolizas` re-deriva los 12 meses en orden; **salta los meses sin
pólizas** (la apertura del respaldo no se toca). Ruta
`POST /accounting/periodos/:anio/desde-polizas-anual`.

**Flujo de efectivo que concilia (commit `769599e`).** El método indirecto enumeraba sólo
un subconjunto de cuentas de capital de trabajo y dejaba fuera otras (110-114, 203/206,
217/218…), así que no conciliaba aunque el balance sí cuadrara. Se agrega la línea
**«Variación de otras cuentas de operación»** = el resto no clasificado, para cuadrar por
construcción (legítimo con el balance cuadrado).

**Folio de póliza por mes y tipo (commit `fd31d5d`).** Antes consecutivo por empresa/año
(#7000+); ahora **reinicia en 1 cada mes y por tipo** (Ingreso/Egreso/Diario, estilo
Anexo 24). No hay UNIQUE sobre folio (sólo sobre `origen_uuid`).

**Fechas DD/MM/AAAA (commit `2b8c202`).** Los `<input type="date">` nativos se pintan con
el formato del navegador (en inglés, MM/DD); se cambiaron los Desde/Hasta de Auxiliar y
Cambio de cuenta por el componente `CampoFecha` (siempre DD/MM/AAAA). Además Cambio de
cuenta **filtra las partidas por el rango de fechas** (commit `990c163`) y **refresca** la
lista tras reasignar (parecía que «no funcionaba»); al editar una póliza desde ahí,
**regresa** a Cambio de cuenta con la cuenta seleccionada (commit `858644c`).

**Previsualización / PDF de la póliza (commit `f11c389`).** Ícono de ojo en «Todas las
pólizas» → vista formateada (encabezado, partidas, sumas) con el **UUID del CFDI en azul**
y botón «Imprimir / PDF» (abre la póliza como documento propio para guardarla en PDF).

**Sidebar y reportes especiales (commit `2ccc838`).** El sidebar recalculaba «abierto» sólo
al montar; se agregó `useEffect` para reabrir los submenús al navegar (así se alcanzan los
reportes especiales). Ícono 🔬 y **Excel** en Reportes especiales. Inventario de motores en
`docs/MOTORES_CONTABILIDAD.md`.

---

## 2026-09-08 (contabilidad) — Catálogo: plantilla + importador que CREA cuentas

**Plantilla (commit `bd6a951`).** Botón «Plantilla» en Catálogo (y en la pantalla de "sin
catálogo") que baja un Excel en blanco (Código, Nombre, Agrupador SAT, Naturaleza, Tipo)
para armar el catálogo desde cero. Backend `catalogoPlantillaExcel`.

**Importador de catálogo que CREA (además de actualizar).** `importarCatalogoExcel` ahora,
para los códigos que NO existen, **los crea** armando la jerarquía por la máscara: el padre
es el ancestro acumulativo más cercano (se copiaron `ancestrosDe`/`codigoPadre` de
contpaqi-import para no crear un ciclo de imports), el tipo sale del primer dígito, la
naturaleza del agrupador o del tipo, y `permite_movimientos` = hoja (nadie cuelga de ella).
Los que existen se actualizan conservador (nombre+agrupador). Al terminar rellena el
agrupador faltante. Reporte: creadas / actualizadas / sin cambio / errores. Así el flujo
"desde cero" es: **Plantilla → llenar → Importar (crea) → «Proponer agrupador (SAT)»**.

**Formato de pólizas de CONTPAQi investigado** (para el futuro convertidor de pólizas):
TXT de ancho fijo, encabezado + renglones `M`+cuenta(30)+ref(10)+TipoMovto(0=cargo/1=abono)
+importe(20)+concepto(100); Aspel COI usa Excel con `FIN_PARTIDAS`. PENDIENTE: conseguir un
TXT real de CONTPAQi para afinar el lector del convertidor.

---

## 2026-09-09 (contabilidad) — Importadores de CONTPAQi en TXT: catálogo y pólizas

**Contexto.** El usuario entregó dos archivos reales de CONTPAQi (catálogo y pólizas en
TXT) y pidió arrancar la contabilidad importando el catálogo del SAT desde el TXT, además
de las pólizas históricas.

**Layouts medidos contra los archivos reales** (ancho fijo, **latin1**). *Catálogo*
(registros `C`): código `[3,33)`, nombre `[34,136)`, **padre EXPLÍCITO** `[136,166)`, letra
de naturaleza `[167]` (A=Activo/deudora, B=complementaria de activo, D=Pasivo, F=Capital,
G=costo/gasto, H=Ingreso) y agrupador SAT `[207,fin)` (`0`/`000` = sin agrupador). Las
líneas `RF`/`F` (códigos de reporte financiero) se ignoran. *Pólizas* (`P`+`M`): `P` fecha
`YYYYMMDD [3,11)`, tipo `[15]` (1=Diario/2=Ingreso/3=Egreso), concepto `[40,140)`, UUID
`[148,184)`; `M` cuenta `[3,33)`, referencia `[34,64)`, **TipoMovto `[65]` (0=cargo/1=abono)**,
importe `[67,88)`, concepto `[120,226)`, UUID `[226,262)`.

**`backend/.../contpaqi-txt.service.ts` (nuevo).** `importarCatalogoTxt` crea las cuentas
ligando la jerarquía **por el código de padre explícito** (no por máscara), ordenando por
profundidad para crear padres antes que hijos; `permite_movimientos` = hoja (nadie la trae
como padre); tipo afinado por el primer dígito del agrupador; agrupador validado contra el
Anexo 24 (exacto o su padre, `603.50 → 603`); al terminar rellena el agrupador faltante.
`importarPolizasTxt` mapea la cuenta por código, descarta renglones en 0, es **idempotente
por UUID** (no duplica al reimportar) y crea cada póliza con `crearPoliza` (mismo cuadre por
trigger de BD). Regla de import evita el ciclo: este servicio importa DE `catalogo.service`,
nunca al revés.

**UI.** «Sin catálogo» (al inicio de la contabilidad) ofrece **«Importar catálogo CONTPAQi
(.txt)»** como camino recomendado: crea el ejercicio + 12 periodos SIN catálogo semilla y
luego importa el catálogo real; el «Arrancar con catálogo semilla» queda como alternativa.
También en la barra del catálogo (junto a Importar Excel) y, para las pólizas, un
**«Importar CONTPAQi (.txt)»** en la barra de Pólizas. Rutas
`POST /accounting/cuentas/catalogo/importar-txt` y `POST /accounting/polizas/importar-txt`.
`crearPoliza` inserta por `fecha` (no depende de que exista el periodo), así que las pólizas
históricas entran aunque el ejercicio del combo sea otro; sólo exige el catálogo importado
antes (para casar los códigos).

---

## 2026-09-09 (tesorería) — Estados de tarjeta de crédito (pasivo): lectura, conciliación y contabilización

**Contexto.** El usuario dejó 5 estados reales para afinar la importación: 2 tarjetas Banorte
(Clásica/Oro), 1 Plata, 1 Stori (PDF **escaneado**, sin capa de texto → sólo con OCR, que el
server no tiene) y 1 chequera Ve Por Más (que ya cuadraba y sigue igual). Antes, un estado de
tarjeta se detectaba y se **rechazaba** (guard). Ahora se importa completo. Decisión del
usuario: soporte **completo como pasivo** (conciliar + contabilizar, casando compras con su CFDI).

**Una tarjeta es un PASIVO, no una chequera.** Cuadra por «adeudo del periodo anterior +
cargos − pagos = adeudo actual». Layouts medidos contra los archivos reales (ancho fijo,
latin1): Banorte y Plata comparten `fecha operación · fecha cargo · [últimos 4] · descripción ·
±importe`, con `Total cargos`/`Total abonos`. El `+` es CARGO (compra/interés/comisión, sube el
adeudo) y el `−` ABONO (pago, baja el adeudo). **Se lee ANTES de `separarImportesPegados`**
porque el desglose trae las dos fechas y el año de 4 dígitos pegados ("10-JUL-202613-JUL-2026…")
y el separador (pensado para chequeras) partía el año. Banorte además parte el importe al
renglón siguiente: se toma el `±$` inmediato. Los 3 cuadran (A 9 movs, B 28 —incluye compras
partidas y la mensualidad MSI del periodo—, Plata 5).

**Motor.** `contpaqi`… no; en `treasury/extractor-movimientos.service`: `detectarEmisorTarjeta`,
`parsearTarjetaCredito` (devuelve adeudo anterior/actual, cargos, abonos, movimientos con
`tipo` CARGO/ABONO y su cuadre) y `tarjetaAResultado` (mapea al formato común con la convención
del pasivo: **deposito = CARGO, retiro = ABONO**, saldos = adeudo; así el arrastre y el enlace
mes a mes funcionan sin tocar el motor). `ResultadoExtraccion.esTarjeta` marca el pasivo.

**Cuenta y conciliación** (`treasury`): `bancos_cuentas.tipo` (CHEQUES | TARJETA_CREDITO;
migración `2026-09-09_tarjetas_credito.sql`, se aplica sola en el arranque), su
`cuenta_contable_id` apunta al **pasivo** (201/205-xx) y `cuenta_gastos_id` es el gasto por
defecto de cargos sin CFDI. `bancos_config.cuenta_intereses_id` = gasto financiero por intereses.
`cotejarConLibro` **invierte el lado** para el pasivo (compra→ABONO, pago→CARGO). `sugerir`
clasifica compra_tarjeta (casa CFDI de proveedor), interes_tarjeta, comisión/IVA y pago_tarjeta.
`contabilizar` (nuevo `contabilizarTarjeta`): compra con CFDI → gasto + IVA acreditable (119.01) /
**abono a la tarjeta**, idempotente por el UUID del CFDI (si el módulo de compras ya lo asentó,
choca y avisa que se concilie); compra sin CFDI → cuenta de gastos elegida / abono tarjeta;
interés/comisión/IVA → su cuenta fija / abono tarjeta; **el pago NO se asienta aquí** (sale del
banco: se concilia con «Cotejar con el libro»).

**UI.** Alta de cuenta con selector Cheques/Tarjeta (emisor libre para Plata/Stori, cuenta de
pasivo, gasto por defecto, «adeudo inicial»); tarjeta con etiqueta y adeudo en rojo. La carga y
la conciliación renombran columnas (Cargo/Pago/Adeudo) e invierten colores; el modal de cuentas
fijas añade la de intereses de tarjeta.

**Stori escaneado:** el extractor lo dice claro (necesita PDF con texto o el CSV de la app).

---

## 2026-09-09 (UI + extractor) — Sidebar, Lector XML de Carta Porte, homologación de botones/fechas y Banamex

**Sidebar con scroll (Layout).** El `<nav>` era `flex-1` sin `overflow-y-auto`, así que al
abrir submenús largos (Contabilidad, Pólizas) las opciones de abajo se recortaban. Se agregó
`min-h-0 overflow-y-auto`: ahora la navegación tiene su propio scroll vertical.

**Lector de XML dentro de Carta Porte (sólo CP).** `SuperXMLImportPage` acepta ahora una prop
`soloCartaPorte`: si el XML detectado NO trae complemento Carta Porte se rechaza (single y
lote) con aviso. Ruta `/carta-porte/lector-xml` y renglón «Lector de XML» en el submenú de
Carta Porte. El «Lector de XML» general (`/xml-super-import`) sigue igual.

**«Reportes» general oculto.** Ese reporte ya vive dentro de Facturas; se quitó el renglón del
sidebar para todos (la ruta `/reports` sigue existiendo).

**Homologación (index.css).** Clases de botón por FUNCIÓN, un color cada una y sin repetir:
importar → **violeta** (`btn-import` contorno · `btn-import-solid` relleno), exportar →
**esmeralda** (`btn-export`/`btn-export-solid`), acción principal → **azul** (`btn-primary`),
peligro → **rosa** (`btn-danger`), secundario → **gris** (`btn-ghost`); base común `btn-base`.
De paso queda DEFINIDO `btn-primary` (se usaba en 9 lugares sin existir). Aplicado a los
botones de importar/exportar de Contabilidad (catálogo, pólizas, estados, especiales,
importar respaldo), Tesorería (conciliación), Nómina (importar, empleados, dashboard),
Productos y Diferencia cambiaria. **Fechas:** el único `type="date"` nativo que quedaba
(ActivoFijo, filtro desde/hasta) pasó a `CampoFecha` (DD/MM/AAAA); el resto del sistema ya lo
usaba. Pendiente de barrer con las clases: botones internos de los asistentes de XML y el
resto de tipos de botón menos frecuentes.

**Banamex — otra plantilla (extractor).** El estado de RAQUEL LOPEZ DE LA RIVA (ago-2026,
Banamex MiCuenta) traía la fecha del renglón PEGADA y sin año («07AGO») en vez de «09 JUL»;
`RX_FECHA` exigía el espacio, así que no encontraba bloques (0 movimientos). Se relajó a
`\s*` y se **valida el mes** contra `MESES_ES` para no confundir un código con una fecha.
Ahora cuadra: 38 movimientos (11 dep 146,597.55 + 27 ret 154,332.16), saldo 9,381.30 →
1,646.69. Compatible con el formato con espacio.

---

## 2026-09-09 (varios) — Lector XML fuera del sidebar, menú por estado, alta de trabajadores por Excel, doc de códigos SAT

**Lector de XML general fuera del sidebar.** Ya vive dentro de Carta Porte; el renglón
general se quitó del menú (la ruta `/xml-super-import` sigue, se llega desde Nómina → Importar
de un XML).

**Menú de Contabilidad por estado (empresa nueva).** Nuevo `GET /accounting/estado`
(`estadoContabilidad`: cuentas, pólizas, activa). El sidebar consulta ese estado y, mientras
la empresa NO tenga catálogo, en Contabilidad sólo ofrece **«Catálogo de cuentas»** e
**«Importar respaldo»**; en cuanto hay catálogo (importado o semilla) se desbloquea todo.
Mientras carga, no recorta (evita el parpadeo).

**Alta de trabajadores por Excel (Nómina).** Nuevo `plantilla-empleados.service`: una sola
definición de columnas genera la **plantilla** (`GET /nomina/empleados/plantilla-excel`, con
hoja «Catálogos» de los campos con código) y la **lee de vuelta**
(`POST /nomina/empleados/importar-excel`) creando cada trabajador con `empleados.crear`. Cubre
el expediente completo + descuentos de INFONAVIT y pensión alimenticia (FONACOT y préstamos van
en Créditos). Casa las columnas por su ENCABEZADO (no por posición), salta la fila de ejemplo,
valida obligatorios y reporta errores por fila. Botones «Plantilla Excel» / «Importar Excel»
en Empleados (verificado el ida-y-vuelta: 43 columnas, 6 obligatorias).

**Doc `docs/CODIGOS_SAT_CONTABILIDAD.md`.** Referencia de los agrupadores que deben existir
para que se activen las cédulas y las pólizas automáticas: activo fijo/depreciación (151–182 →
701/702, 171/183), ventas (401, 105, 208/209, 113), compras y **pasivos** (115/601, 119, 201,
216, 118), tarjeta, y cómo la balanza desde pólizas revisa todo el mes calendario.

**Homologación de botones (continuación).** Menú Nómina Empleados: «Nuevo trabajador» →
`btn-primary`; nuevos «Plantilla Excel» (export) / «Importar Excel» (import) con las clases.

---

## 2026-09-09 (UI) — Iconos de línea (Lucide) en TODO el sistema

Se cambió el sistema de iconos de **emoji 3D** a **iconos de línea Lucide** (elegido por el
usuario, opción B). En el sidebar, cada opción se rotulaba por su emoji; ahora un mapa
`NAV_ICON` (emoji → icono Lucide) lo resuelve en `navIcon()`, y el icono **hereda el color de
acento de su módulo** (se cambió `iconIdle` de gris a `text-{accent}-500`, así el icono va
siempre con el color de su grupo, no sólo al activarse). Cubre las ~50 opciones del menú
—principales y submenús— y las de plataforma (SUPER_ADMIN). También se convirtieron las dos
pantallas que usaban `Emoji3D` directo (AdminUsers, AdminPackages). El resto del sistema ya
usaba `lucide-react`, así que ahora es una sola familia de iconos. `Emoji3D.tsx` queda sin uso.

---

## 2026-09-09 (docs) — Consolidación de la documentación a 3 archivos

La raíz tenía ~40 `.md` sueltos (progreso semanal, status, planes, reviews) que ya sólo eran
histórico. Se dejaron **tres**: **README.md** (panorama/estado), **BITACORA.md** (este
histórico) y **RESPALDO.md** (referencia técnica consolidada: arquitectura, motores de
contabilidad, códigos SAT, bugs resueltos, cancelación/CSD, complemento de pago, diseño de
planes y las guías de deploy). Los demás `.md` se borraron —siguen recuperables por el
historial de git—. Se conservan los binarios/assets: `docs/GUIA_ICONOS_FACTURAS.pdf`,
`docs/CONTRATO_TYC_BORRADOR.docx` y `docs/movil/` (docs de la API móvil).

---

## 2026-09-09 (contabilidad) — Cierre del ejercicio (determinación del resultado), proceso ADMIN

`cierre-ejercicio.service`: **determina la utilidad/pérdida** del año (ingresos − costos −
gastos, sumando los movimientos de las cuentas de resultados 4xx/5xx/6xx/7xx del ejercicio) y
arma la **póliza de cierre** que las salda contra la **305 «Resultado del ejercicio»** (se crea
al vuelo bajo su mayor si el catálogo no la trae). Reglas del usuario: **ISR/PTU se capturan
antes** a mano; **re-ejecutable N veces** (cada corrida borra su póliza `origen_uuid=CIERRE:año`
y la regenera con lo que haya, incluidas pólizas manuales); en un **menú especial de
Contabilidad sólo para ADMIN**. La póliza de cierre lleva `regla='cierre_ejercicio'` y se
**EXCLUYE de la balanza reconstruida** (`alimentarDesdePolizas`): si entrara, dejaría los
resultados en cero en diciembre y el estado de resultados anual saldría vacío. Es un asiento
formal aparte; no cambia los reportes operativos. Rutas `GET /accounting/cierre/:anio`,
`POST /accounting/cierre/:anio/generar` (ADMIN), `DELETE /accounting/cierre/:anio` (ADMIN);
pantalla `/contabilidad/cierre` con el resultado, las cuentas que se saldan y los botones de
generar/regenerar/deshacer. Pendiente (siguiente iteración): el arrastre automático del
resultado a capital en la balanza del año siguiente (hoy la póliza es formal).

---

## 2026-09-10 (extractor) — Tarjeta Stori y HSBC (mojibake descifrado)

**Stori (tarjeta).** Trae texto limpio con layout propio: una sola fecha DD/MM/AAAA,
descripción y ±importe al final, «Saldo inicial del periodo» / «Saldo Nuevo al Corte». Rama
propia en `parsearTarjetaCredito` con validación del saldo al corte. Probado: 19,676.86 →
13,367.29, cuadra. (El otro PDF de Stori venía escaneado, sin texto — no hay OCR.)

**HSBC — descifrado del mojibake.** El PDF de HSBC usa una fuente que pdf-parse decodifica
mal; el texto llegaba ilegible. Resultó ser un cifrado FIJO por sustitución: mayúsculas por
bloques del alfabeto (A–J +0x80, K–R +0x87, S–Z +0x8F), dígitos en 0xF0–0xF9 y una tabla de
puntuación (`k`=miles, `K`=decimal, `[`=$, `` ` ``=-, `a`=/, `z`=:, `@`=espacio). `deGarbleHSBC`
lo revierte y `extraerHSBC` parsea el «DETALLE DE MOVIMIENTOS»: cada renglón trae «$ importe $
saldo» (a veces con la descripción en la misma línea, a veces en la anterior); el lado sale de
si el saldo sube (depósito) o baja (retiro), y el importe explícito confirma. Saldo inicial/final
del bloque «RESUMEN DE CUENTAS». Se reconoce por la firma cifrada de «HSBC» (`ÈâÂÃ`) y se enruta
ANTES de todo. Probado con DOS estados reales que **cuadran**: RAMON (16 movs, 163,407.06 →
75,391.00) y GRICELDA (32 movs, 53,785.56 → 30,399.83, incluida la comisión $399 + IVA que venía
en renglón de una sola línea). Regresión: Banorte/Plata/Stori/VePorMás/Banamex siguen cuadrando.

---

## 2026-09-10 (docs) — Contrato .docx regenerado y presentable desde contract-text.ts

El borrador Word `docs/CONTRATO_TYC_BORRADOR.docx` era una copia manual que ya no
coincidía con el texto vigente. Nuevo script `backend/scripts/generar-contrato-docx.ts`
(`npm run docs:contrato`, en TU PowerShell) que arma el OOXML **directamente desde
`buildContractText`** —la única fuente de verdad— así el .docx nunca se desincroniza del
texto que se firma. Sin dependencias nuevas: empaqueta con `archiver`. El texto viene
envuelto a ~72 columnas en la fuente y aquí se **re-fluye a párrafos de verdad** (une las
líneas de una misma oración), justifica el cuerpo, centra el título, pone reglas
horizontales en los separadores y respeta encabezados de cláusula, etiquetas (RFC:,
Domicilio:…) e incisos (a), I., 2.1.). Datos del cliente y fecha van como marcadores. Trae
ya lo vigente: v2026-07-29.1, RFC del prestador GHC1707275Y0, jurisdicción Aguascalientes,
manifiesto del PAC. Validado: 107 párrafos, XML bien formado, marcadores intactos.
Consecuencia: cierra el pendiente #7 (contrato); para actualizarlo se corre el comando.

## 2026-09-10 (UI) — Sidebar neutro: iconos en gris, color solo en la opción activa

Pendiente #2. El usuario eligió la variante «neutra total» sobre el esquema colorido por
módulo. En `frontend/src/components/Layout.tsx` se colapsó el `ACCENT_MAP` a un único
esquema `NEUTRAL`: iconos en reposo `text-slate-400` (hover `slate-600`) y el acento —azul
tenue (sky)— solo en la opción **activa** (fondo, texto, icono y barra). Se conserva el prop
`accent` de cada NavItem (hoy sin efecto visual) para poder reactivar el color por módulo
cambiando SOLO ese mapa. TSC=0. Consecuencia: sidebar más sobrio; decisión reversible en un
punto.

## 2026-09-10 (PAC) — Confirmado: el código ya está listo para producción

Pendiente #6. Revisión del módulo `pac`: `SWSapienProvider` cambia solo de sandbox a
producción con `SW_SAPIEN_ENV` (`services.test.sw.com.mx` → `services.sw.com.mx`), lee el
token de `SW_SAPIEN_TOKEN`, y en sandbox obliga el RFC de prueba EKU9003173C9; en producción
usa el CSD real de cada empresa (NEXO lo guarda cifrado y lo **envía en la petición**, sin
depender de la bóveda de SW). **No hay nada que programar.** Salir a real es del lado del
usuario: activar cuenta+timbres de producción en swpanel.mx, generar TOKEN de producción, y
en Render (Environment del backend) poner `PAC_PROVIDER=SW_SAPIEN`,
`SW_SAPIEN_TOKEN=<token prod>`, `SW_SAPIEN_ENV=production`. Verificar con
`GET /api/v1/pac/test-connection`, `/account-status` y `/providers`. No se configura el token
ni se hace el cambio a `production` desde aquí: son credenciales reales y cada timbre en
producción es un CFDI real ante el SAT.

## 2026-09-10 (alta) — Firmar el contrato es el PASO 1 del alta

Cambio de onboarding: antes el primer bloqueo de una empresa nueva era el catálogo de
cuentas (solo en Contabilidad). Ahora, para **cualquier grupo de trabajo**, el paso 1 es
**firmar el contrato + manifiesto**; hasta que el ADMIN firme, no se habilita ningún módulo.
Ya firmado, se libera el catálogo (que conserva su candado propio «catálogo primero») y los
demás grupos operan normal.

**Solo aplica a empresas NUEVAS / sin operación.** `getContractStatus` ahora devuelve
`has_operation` (`EXISTS` facturas `OR EXISTS` catálogo contable — cubre a un VENTAS que
factura sin catálogo). Una empresa que **ya opera no se bloquea** aunque no haya firmado, para
no dejar fuera a las que ya trabajan (decisión del usuario: las actuales aún no firman). El
gateo es de UI, como el del catálogo: `Layout` recorta el menú a solo «Contrato» (al ADMIN) o
nada, y cubre el contenido con `<ContratoGate>`, que muestra el **siguiente paso** (botón a la
firma para el ADMIN; aviso «el administrador debe firmar» a los demás). Al firmar se invalida
`['contrato-estado']` y se desbloquea sin recargar. SUPER_ADMIN no se ve afectado. Sin
migración (solo lee tablas existentes). TSC back+front = 0.

## 2026-09-11 (sat-descarga) — Balance 50/50: lo más actual y el histórico a la par

El motor pedía las solicitudes nuevas por `desde ASC` (lo más viejo primero). Con un
ejercicio completo en cola (p. ej. todo 2025), la **descarga del día quedaba esperando
semanas** a que bajara todo el histórico. Ahora `avanzar` (paso 3) reparte el cupo de
solicitudes **50/50**: la mitad a lo **más reciente** (`desde DESC`) y el resto al **backfill
desde el inicio** (`desde ASC`, que es justo «desde dónde necesitamos comenzar»). No se
desperdicia cupo: si hay poco reciente, el sobrante engorda el histórico. Lo reciente se pide
primero, así que si el SAT limita a media corrida, lo actual ya salió. Sin cambios en el
reloj: sigue el trabajo diario 6:00 (CDMX) + red cada 45 min, factor nocturno 4× (22–07 h).
Sin migración; TSC = 0.

Además se **subió el presupuesto por defecto** (`PREDETERMINADO`): **40→120 solicitudes** y
**2000→10000 XML** por empresa/día, para acelerar el backfill de ejercicios completos. Es un
TECHO, no una meta (una empresa sólo con descarga diaria nunca se le acerca) y el motor se
auto-frena ante el 5002 del SAT, así que sólo acelera el rezago. Aplica a empresas SIN fila en
`sat_config_descarga` (las nuevas); una empresa con config guardada mantiene la suya y se
ajusta aparte.

## 2026-09-11 (contabilidad) — Semilla: subcuentas de arranque del 703 (comisiones bancarias, etc.)

Inconsistencia reportada: no había cuenta de **comisiones bancarias** en la serie 700. Causa:
la semilla arma subcuentas para 401/701/702 pero **703 «Gastos y Productos Financieros» y 704
quedaban solo como cuenta mayor** (el agrupador del SAT no detalla sub-códigos para 703, y el
archivo evita inventarlos — «un código inventado se usa»).

Arreglo respetando la regla «no deduzcas agrupador por número de cuenta»: se agregó
`SUBCUENTAS_ARRANQUE` (703.01 Comisiones bancarias, 703.02 Intereses a cargo, 703.03 Pérdida
cambiaria, 703.04 Intereses a favor, 703.05 Utilidad cambiaria). **NO** entran en
`construirCatalogoSat` ni en `sat_codigos_agrupadores` (no son códigos del agrupador): se
siembran por empresa en `sembrarCatalogoEmpresa` con **`codigo_agrupador = 703`** (el mayor
REAL del SAT), nunca su propio número — así el Anexo 24 reporta 703, no 703.01. Las acreedoras
(intereses a favor, utilidad cambiaria) salen como **complementarias** por la regla existente
(un producto dentro del RIF resta del rubro). Habilita la cuenta de comisiones que pide la
conciliación de Tesorería (`bancos_config.cuenta_comisiones_id`). Idempotente
(`ON CONFLICT DO NOTHING`): AABA (nueva) las recibe al sembrar; una empresa ya sembrada las
agrega al **re-sembrar** (`activarContabilidad{sembrarCatalogo:true}`), sin tocar lo existente.
Sin migración; TSC = 0.

## 2026-09-11 (contabilidad) — «Todo el año» en los combos de fecha contable

**Asignación de cuentas** no ofrecía la opción «Todo el año» (que Pólizas venta/compra/lista
ya tenían por `mes=0`). Se agregó al combo de Asignación, y sus endpoints de vista
—`ventas-cuentas`/`compras-cuentas` (`clavesProdServDeEmitidos`/`DeRecibidos`)— ahora tratan
**mes 0 = TODO EL AÑO** (`${anio}-01-01` → `-12-31`), mismo criterio que `listarPolizas`. Los
textos muestran «todo el año» en lugar de mes vacío (`MESES[mes] || 'todo el año'`). Así se
asignan cuentas a los productos de **todo el año** de una vez, sin ir mes por mes. Balanza,
estados financieros y activo fijo son **punto en el tiempo** (saldo/depreciación de un mes), ahí
«todo el año» no aplica y no se tocaron. TSC back+front = 0.

## 2026-09-12 (nómina/checador) — Fase 0 + enrolamiento/match (backend)

Arranca el **checador biométrico** (ver [[checador-nomina-plan]] en memoria). Migración
`2026-09-12_checador.sql` con 8 tablas: `checador_config` (params CONFIGURABLES: tolerancia,
comida, **horas_semanales 48→40 flexible**, radio kiosco, umbral facial), `checador_turnos`,
`checador_empleado_horario` (FIJO/ROTATIVO/EXENTO), `checador_asignacion` (rol por fecha + caso
mixto oficina/campo), `checador_rostro` (**embedding como `real[]`, no la foto**),
`checador_evento`, `checador_resumen_dia` (alimenta la prenómina), `checador_consentimiento`.

**Decisión clave:** el match 1:N va **en el backend** por distancia euclidiana contra los rostros
de la empresa → **sin `pgvector`** (a escala de una empresa es instantáneo; se destraba el
arranque sin habilitar nada en Render). Módulo `backend/src/modules/checador` (service+routes),
montado bajo el candado `nomina`. Endpoints: config, turnos, horario/asignación, consentimiento,
**enrolar** (recibe descriptores que extrae el cliente, exige consentimiento previo) e
**identificar** (1:N). El auth del KIOSCO (token de dispositivo) va en Fase 2. TSC=0.

**UI de administración (misma fecha, sin cámara):** pantalla **Checador · Asistencia**
(`frontend/src/pages/nomina/Checador.tsx`), colgada del menú **Nómina** y ruta `/checador` (gateada
por el módulo nomina). Tres pestañas: **Configuración** (tolerancia, comida, horas semanales,
radio kiosco, umbral facial), **Turnos** (alta/baja con entrada/comida/salida y días laborales), y
**Empleados** (por persona: tipo FIJO/ROTATIVO/EXENTO + turno, toggle de **consentimiento
LFPDPPP**, y estado de enrolamiento). Métodos en `api.ts` (`getCheckadorConfig`… con doble-k para
no chocar con nombres). La **captura facial** (enrolamiento con cámara) y el **kiosco** quedan para
la siguiente fase (requieren equipo con cámara). Consentimiento redactado en
`docs/CONSENTIMIENTO_BIOMETRICO_CHECADOR.md`. TSC back+front = 0.

## 2026-09-14 (contabilidad/nómina) — Arreglos con cliente real: alta de subcuenta y plantilla Excel

**#6 · Alta de subcuenta reventaba con "violación de restricción".** `accounting_accounts` tiene
FK `codigo_agrupador → sat_codigos_agrupadores(codigo)`. Cuando el alta mandaba el agrupador como
cadena vacía `''` (o el número de la subcuenta), la FK tronaba con un error críptico. `crearCuenta`
ahora **normaliza `''`→null** (subcuenta sin agrupador es válido) y **traduce los errores de la
base** (23503/23505/22001/23514) a mensajes accionables. El borrado ya funcionaba (rechaza si tiene
hijos; si tiene movimientos los preserva a MIG-TEMPORAL).

**#2 · La plantilla Excel de trabajadores «no baja».** Choque de orden de rutas: `GET
/nomina/empleados/:id` estaba **antes** de `/empleados/plantilla-excel`, así que Express tomaba
«plantilla-excel» como el `:id` y el Excel nunca se generaba. Se **reordenó** (plantilla-excel
antes de `/:id`). Además, los **~50 campos ahora van como encabezados en la FILA 1** (antes en la 6)
para poder **reordenar las columnas** y calzar con el archivo de cualquier sistema; el importador ya
**mapea por el NOMBRE del encabezado**, no por posición. TSC=0.

## 2026-09-14 (contabilidad) — Control de mes+año al inicio del catálogo (#1)

Al arrancar la contabilidad de una empresa nueva (pantalla «sin catálogo»), antes sólo se elegía
el **año** y el mes de inicio caía por defecto en enero. Ahora hay un **control de calendario
(Mes de inicio + Año de inicio)** al inicio de la definición del catálogo: `activarContabilidad`
ya aceptaba `mesInicioEjercicio` (y la ruta `/accounting/activar` lo lee del body) — sólo faltaba
mandarlo desde el frontend. Con eso, **desde ese mes/año** se crean el ejercicio y sus periodos, y
—como el navegador del calendario de cobertura toma el `MIN(anio)` de `accounting_fiscal_years`—
**desde ese año arranca la cobertura de descargas del SAT**. Puro frontend
(`CatalogoCuentas.tsx`, ambas vías: semilla y TXT de CONTPAQi). TSC=0.

## 2026-09-14 (contabilidad) — Provisiones de IVA / banco ASIGNABLES en Cobros y pagos (#3)

El motor de cobros/pagos resolvía las cuentas fijas (208.01/209.01/118.01/119.01/102.01) **sólo
por su código agrupador del Anexo 24**. En un catálogo que no usa la numeración del SAT, ninguna
calzaba y la póliza se omitía. Ahora hay un **override configurable por empresa**: tabla
`accounting_cuentas_fijas` (migración `2026-09-14_cuentas_fijas.sql`, rol/agrupador → cuenta), y
`cuentaPorAgrupador` (polizas.service) **consulta primero ese override** y sólo si no hay cae al
agrupador — así lo respetan TODAS las resoluciones (IVA cobros/pagos y hasta retenciones), sin
tocar el resto del motor. Rutas `GET/PUT /accounting/cuentas-fijas` (`getCuentasFijas`/
`setCuentaFija`). La pestaña **«Cobros y pagos»** de Asignación de cuentas dejó de ser sólo
verificación: ahora **se elige la cuenta** de cada rol con un selector (muestra la asignada, o la
detectada por agrupador como default). TSC back+front = 0.

## 2026-09-14 (facturación/contabilidad) — Cobranza detallada por contabilidad + reorden del menú XML

**Cobranza detallada ahora se alimenta de DOS fuentes.** La pantalla mostraba sólo facturas de
NEXO con saldo (`ReceivablesReport`), así que un cliente cuya historia viene de **XML descargados**
no aparecía. Se agregó una sección **«Saldos por cliente (contabilidad)»**: el neto de cada
subcuenta de cliente `105.01/105.02` (`= Σcargo − Σabono` de `journal_lines`), que se alimenta de
TODO lo contabilizado (facturas de NEXO **y** XML del SAT) — de ahí la importancia de las
descargas. Función `saldosPorCliente` (catalogo-terceros.service, nombre del cliente vía `customers`
por RFC). Ruta `GET /invoices/saldos-clientes-contable` (va en `/invoices`, NO en `/accounting`
—gateado por contabilidad—, para que también la vea quien factura). Con el tiempo esta vista es la
que sobrevive; la de facturas queda como complemento inmediato. TSC=0.

**Menú XML del SAT:** se movió **Calendario** después de Emitidos/Recibidos (orden: XML del SAT ·
Emitidos · Recibidos · Calendario).

---

## 2026-09-14 (contabilidad) — Reportes fiscales: DIOT y Contabilidad Electrónica (Anexo 24)

El usuario pidió dos reportes nuevos en **Contabilidad → Reportes**: la **DIOT** (clientes y
proveedores) y la **Contabilidad Electrónica**. (Son del **Anexo 24** de la RMF, no del 20; el
Anexo 20 es el del CFDI. Se le aclara.)

**DIOT** (`diot.service.ts`). Suma las **compras del mes** (CFDI recibidos tipo I con XML) **por
proveedor**, con el IVA desglosado por tasa (16 % / 8 % / 0 % / exento) y el **IVA retenido**. El
desglose sale del bloque de impuestos **a nivel comprobante** (lo que va DESPUÉS de `</Conceptos>`),
no de los conceptos, para no contarlo doble; para CFDI 3.3 (que no traía `Base` a nivel
comprobante) la base se deriva de `Importe/TasaOCuota`. Tipo de tercero **04** nacional (RFC
12/13) / **05** extranjero. Se alimenta de los XML descargados: sin descargas no hay DIOT.

**Contabilidad Electrónica** (`contabilidad-electronica.service.ts`). Genera los dos XML del
Anexo 24 **v1.3**: **catálogo de cuentas** (`CatalogoCuentas_1_3`, prefijo `catalogocuentas`) y
**balanza de comprobación** (`BalanzaComprobacion_1_3`, prefijo `BCE`, con `TipoEnvio` N/C). Son
**XML PLANOS sin sello**: validan contra el XSD; la **e.firma se usa al ENVIARLOS por el buzón**, no
se incrusta. Sólo entran las cuentas con **código agrupador** del Anexo 24 (el SAT lo exige). La
balanza sale de `balanzaDelPeriodo` (saldo inicial, cargos, abonos, saldo final). Nombres de archivo
con el patrón del SAT: `RFC+AAAA+MM+CT.xml` y `RFC+AAAA+MM+B{N|C}.xml`.

**Rutas** (`accounting.routes.ts`): `GET /accounting/diot/:anio/:mes` (JSON),
`GET /accounting/contabilidad-electronica/catalogo/:anio/:mes` y `…/balanza/:anio/:mes?tipoEnvio=`
(descargan el XML con su nombre del SAT). **API** (`api.ts`): `getDiot`,
`descargarCatalogoElectronico`, `descargarBalanzaElectronica` (el nombre se lee del
`Content-Disposition`). **Pantalla** `ReportesFiscales.tsx` (ruta `/contabilidad/reportes-fiscales`,
menú **Reportes → «DIOT / Contab. electrónica»**): pestañas DIOT (tabla por proveedor + totales +
exporta CSV de trabajo) y Contabilidad Electrónica (botones de descarga de catálogo y balanza, con
selector Normal/Complementaria).

**Honestidad (no inventar):** el **.txt para el portal del SAT** de la DIOT **no** se genera aún —su
formato cambió con la declaración 2025—; la pantalla lo dice y ofrece la base de trabajo (tabla +
CSV) mientras el usuario confirma cuál layout necesita. TSC back=0, front=0.

---

## 2026-09-14 (contabilidad) — DIOT: archivo .txt de carga masiva 2025 para el portal del SAT

El usuario compartió el instructivo oficial de la **carga masiva DIOT 2025** (más dos guías y la
1ª modificación a la RMF 2026). Con eso se generó el **archivo .txt** que se sube al aplicativo del
SAT: UTF-8, campos separados por **pipe `|`**, un renglón por proveedor, **montos enteros** (sin
decimales ni separador de miles), **53 campos** en el orden del instructivo (tipo de tercero, tipo
de operación, RFC, datos de extranjero, valor de actos y devoluciones por región ×5 —frontera
norte, frontera sur, tasa 16 %, importación tangibles, importación intangibles—, IVA acreditable
exclusiva/proporción por región, IVA no acreditable, IVA retenido, exentos, tasa 0 %, no objeto y el
**manifiesto de efectos fiscales** = 01).

**Lo que el CFDI NO trae se pregunta, no se inventa.** Tipo de operación (02/03/06/85), si el IVA
acreditable va a «exclusiva de gravadas» o a «proporción», y la región fronteriza del 8 % **no**
están en el XML: son decisión del contribuyente. Se exponen como **controles en la pestaña DIOT**
(selector de tipo de operación, selector de región, casilla de proporción) con defaults
conservadores (85 · Otros / no aplica / sin proporción). Los **extranjeros (05)** salen con país e
ID fiscal en blanco (el CFDI no los trae) y la pantalla avisa cuántos hay para captura manual. La
nota insiste en **validar el archivo en el propio aplicativo del SAT** antes de enviarlo.

`diot.service.ts` → `diotBatchTxt(companyId, anio, mes, {tipoOperacion, region, proporcion})` (reusa
la agregación de `diot()`). Ruta `GET /accounting/diot/:anio/:mes/batch?tipoOperacion=&region=&proporcion=`
(text/plain, nombre `DIOT_{RFC}_{AAAAMM}.txt`, headers `X-DIOT-Cuantos`/`X-DIOT-Extranjeros`). API
`descargarDiotBatch`. El PDF de la RMF no se pudo renderizar aquí (falta `poppler`), pero el layout
salió del instructivo del SAT, no de la RMF. TSC back=0, front=0, build=0.

---

## 2026-09-14 (conciliación) — Cada egreso del banco muestra su cuenta contable y su liga (UUID / póliza)

Con un cliente real cargando su estado de cuenta, el usuario pidió que en la **conciliación** los
egresos del banco «tengan su respectiva cuenta contable y, si es posible, se relacionen con el UUID
o la póliza». El backend **ya** guardaba todo eso por movimiento (`contra_cuenta_id`, `cfdi_uuid`,
`poliza_id` → folio, y el tercero casado), pero sólo se veía al abrir el detalle de cada uno.

Se agregó una **línea muda bajo el concepto** de cada movimiento en la lista (componente `ContraDoc`
en `ConciliacionContable.tsx`): muestra la **contraparte contable** (cliente/proveedor casado por
XML, «Comisiones/IVA», o la cuenta «otro» elegida) y el **documento con el que quedó ligado** —
`CFDI …últimos6` mientras está sugerido, `Pól. #folio` una vez contabilizado—. Sólo lectura, de lo
que ya devuelve `listarMovimientos`; sin cambios de backend.

También se aclaró el vacío del panel derecho: en vez de sólo «la 102 no tiene movimientos», ahora
dice el **flujo** («Sugerir todo» → «Contabilizar confirmados» para generar las pólizas). Recordatorio
del flujo: Sugerir empata cada egreso con su XML recibido (±10¢ / ±2 días) guardando el UUID; lo que
no casa queda «Otro» y se le elige la cuenta; Contabilizar crea la póliza banco↔contraparte. Front
build=0.

---

## 2026-09-14 (conciliación) — El "libro" de la 102 muestra TODO el mes, no sólo ±2 días de las líneas

El usuario reportó que el panel «Contabilidad de la 102» salía en 0 aunque hubiera movimientos
contables en el mes. Causa: `movimientosDelLibro` acotaba las líneas de la 102 al **rango de las
líneas del estado ±2 días** (mismo `rangoDelEstado` que usa el cotejo). Con un estado de pocas líneas
—p.ej. dos movimientos el 4 y 11 de diciembre— cualquier póliza de la 102 fuera de esa ventana
quedaba oculta.

Ahora el libro usa **el mes completo del estado de cuenta** (`bancos_estados_cuenta.anio/mes`),
unido con el rango real de las líneas por si el corte del banco se sale del mes calendario. Así se
ven todos los movimientos de la 102 del periodo; los que no casan con una línea del banco salen «en
tránsito». El cotejo automático sigue con su ventana de ±2 días (es tolerancia de match, no de
despliegue). Nota para el usuario: el panel es de la **102.01.001**; las pólizas de compra tocan
**201-proveedores**, no la 102 —la 102 se mueve al contabilizar aquí, en cobros/pagos, o en la
apertura/migración—. TSC back=0.

---

## 2026-09-14 (tesorería) — Estado de cuenta por plantilla de EXCEL (cuando sólo hay un resumen)

A veces del banco sólo se consigue un resumen, no un PDF/CSV completo. Se agregó una **plantilla de
Excel** para capturar el estado de cuenta y subirlo. Servicio nuevo `estado-cuenta-excel.service.ts`:
`plantillaEstadoCuentaExcel()` (hoja con columnas Fecha · Concepto · Cargo · Abono · Saldo, encabezado
rojo, ejemplos que se borran, hoja de instrucciones) y `movimientosDeExcel(buffer, {anio,mes})` que la
lee **por nombre de columna** (tolerante a orden/sinónimos) a la misma estructura del extractor
(`ResultadoExtraccion`): fila "SALDO INICIAL" fija el saldo, arrastra el saldo y avisa si no cuadra.

`cargarEstadoDeCuenta` acepta una `extraccionPre` (el Excel llega ya extraído; el resto sigue por
`extraerMovimientos`). La ruta `POST /treasury/bancos/estados` detecta `.xlsx` y usa el lector de
Excel; ruta nueva `GET /treasury/bancos/estados/plantilla`. Migración `2026-09-14b_estado_cuenta_excel_origen.sql`
extiende el CHECK de `origen` a incluir `'EXCEL'`. Front: botón «↓ Plantilla de Excel» y `.xlsx`
aceptado en los dos modales de carga (Tesorería→Bancos y Conciliación). API `descargarPlantillaEstado`.
TSC back=0, front=0, build=0.

---

## 2026-09-14 (contabilidad) — Pago de facturas PUE (de contado): se elige el banco

Las facturas **PUE** (pago en una sola exhibición) ya están pagadas pero **no traen complemento de
pago**, así que `generarCobrosPagosDelMes` —que sólo procesa complementos tipo P— nunca les hacía el
pago: sólo quedaba el pasivo (la compra). Ahora, en **Tesorería → Cobros y pagos**, una sección nueva
lista las **PUE del mes pendientes de pago** (las que ya tienen su compra) y genera su póliza de pago,
eligiendo **con qué banco** se pagó cada una (el CFDI PUE no lo dice). Con un solo banco se
preselecciona; con varios, el usuario asigna por renglón.

La póliza de pago replica exactamente la del complemento recibido, para ser consistentes:
`201 proveedor (cargo total) / 102 banco elegido (abono total)` y el IVA de `119.01 → 118.01`
(realiza el acreditamiento). Idempotente por `origen_uuid = 'PAGOPUE:'+uuid` (no choca con la compra,
que usa el uuid a secas). El banco es la **cuenta contable 102-xx** de la cuenta bancaria elegida
(`bancos_cuentas.cuenta_contable_id`). `polizas.service`: `pagosPuePendientes`, `generarPagoPue`,
`generarPagosPueDelMes`. Rutas `GET /accounting/pagos-pue/:anio/:mes` y
`POST /accounting/polizas/generar-pagos-pue` ({anio,mes,bancoCuentaId?,asignaciones}). API
`getPagosPuePendientes`/`generarPagosPue`. **Ojo (a confirmar con el usuario):** el pago sólo se
genera si la factura ya tiene su compra; el movimiento IVA 119→118 sigue el patrón del complemento —si
su política de acreditamiento de PUE difiere, se ajusta. TSC back=0, front=0, build=0.

---

## 2026-09-14 (XML del SAT / contabilidad) — Doble clic en un recibido → su asiento contable, y pago PUE desde ahí

En **XML del SAT → Recibidos** (y Emitidos), **doble clic** en un renglón abre su **asiento contable**:
todas las pólizas que tocan ese CFDI (su compra y su pago, sea por complemento, conciliación o PUE),
cada una con sus partidas (cuenta, cargo, abono) y sus sumas. Se ligan por `origen_uuid` (la compra)
y por `uuid_cfdi` en las partidas (los pagos). El folio sigue abriendo la representación; el doble
clic es el asiento (hay una pista bajo la tabla).

`polizas.service.asientoPorUuid(companyId, uuid)` devuelve el comprobante + los asientos + banderas
`tieneCompra`/`esPue`/`yaPagada`. Ruta `GET /accounting/asiento/:uuid`. API `getAsientoPorUuid`.

**«Cuentas de banco activas» dentro del asiento:** si el recibido es **PUE con compra pero sin pago**,
el modal muestra las **cuentas de banco activas** (las `bancos_cuentas` con `cuenta_contable_id`, sin
tarjetas) y un botón **«Generar pago»** que crea la póliza `201/102` ahí mismo. Ruta
`POST /accounting/polizas/pago-pue` ({uuid, bancoCuentaId}) → reusa `generarPagoPue`. Se reforzó
`generarPagoPue` con un guard: si el CFDI ya se pagó desde el banco (conciliación: `bancos_movimientos`
con ese uuid y `poliza_id`), **no** duplica el abono a la 102. API `pagarPue`. TSC back=0, front=0, build=0.

---

## 2026-09-15 (bancos/contabilidad) — Excel de estado de cuenta que truena, selector con todos los bancos, y folio de pago corregible

Tres arreglos de pruebas con cliente real:

**1. Excel de estado de cuenta «value too long for character varying(200)».** `bancos_movimientos.concepto`
es `VARCHAR(200)` y `movimientosDeExcel` no lo recortaba; los conceptos de algunos bancos (Bancrea) traen
toda la referencia y pasan de 200. Se recorta a 200 al leer.

**2. «Falta la otra cuenta bancaria» en el selector de pago PUE.** El selector sólo mostraba los bancos
con su cuenta contable 102-xx, así que un banco registrado sin su 102 (BANCREA) no aparecía. Ahora el
selector (en el asiento y en Cobros y pagos) lista **todos** los bancos —los que no tienen su 102 salen
**deshabilitados con «— sin cuenta 102»**—, para que se vean y se sepa qué les falta (asignar su 102 en
Tesorería→Bancos). El catálogo ya trae los agrupadores 102.01 Bancos nacionales y 102.02 Bancos extranjeros.

**3. Folio del asiento en azul + «Deshacer» del pago PUE.** En el modal de asiento (doble clic en un
recibido) el **folio va en azul** (referencia para correcciones) y la póliza de **pago PUE** (`pago_pue_v1`)
trae un **«Deshacer»** que la borra (para corregir el banco y regenerarla). La cancelación del IVA
119→118 en el pago PUE quedó confirmada por el usuario. TSC back=0, front=0, build=0.

**4. Ligar la cuenta contable del banco desde Tesorería → Bancos.** El caso «BANCREA no aparece» era
que su registro bancario no estaba **ligado** a su cuenta del catálogo (`cuenta_contable_id` vacío), y
la única forma de ligarlo era en Conciliación (poco visible). Ahora cada **tarjeta de banco** en
Tesorería → Bancos trae un **selector de cuenta contable** (102-xx / pasivo de tarjeta) para ligarla
ahí mismo; los sin ligar salen resaltados. Reusa `actualizarCuentaBancaria`. Con eso el banco queda
disponible para conciliar y para los pagos PUE. Front build=0.

**5. `origen_uuid` de las pólizas: VARCHAR(40) → VARCHAR(80).** Generar el pago PUE tronaba con
«value too long for character varying(40)»: la clave de idempotencia `PAGOPUE:`+uuid mide 44 y no
cabía en `journal_entries.origen_uuid` (40). El CFDI pelón (36) sí cabía —por eso la compra no
fallaba—. Ensanchada a 80 con la migración `2026-09-15_origen_uuid_ancho.sql`; de paso arregla el
mismo desborde latente de la conciliación (`BANCO:`+uuid = 42, `TARJETA:`+uuid = 44). El arranque de
Render corre las migraciones primero, así que aplica sola al redeploy.

---

## 2026-09-15 (contabilidad/UI) — Editar póliza que tronaba, y selector de cuentas BUSCABLE + creable

**Editar póliza «value too long for character varying(40)».** `editarPoliza` copiaba el `origen_uuid`
de la póliza a **cada renglón** en `journal_lines.uuid_cfdi` (VARCHAR 40). En una póliza de banco/pago
el `origen_uuid` lleva prefijo (`BANCO:`+uuid = 42, `PAGOPUE:`+uuid = 44): no cabía y además no es un
UUID de CFDI. Ahora sólo un **UUID de CFDI real** va a `uuid_cfdi`; las claves con prefijo dejan
`uuid_cfdi` en null (corrige el error y deja de corromper la dimensión al editar).

**Selector de cuentas buscable + con «Crear cuenta» (`SelectorCuenta.tsx`).** Los `<datalist>` y
`<select>` con el catálogo entero filtraban mal («busca por todo el catálogo»). Nuevo combobox: se
escriben las primeras letras del **código o del nombre**, la lista se acota en el acto (máx. 60),
flechas + Enter para elegir, y un renglón **«＋ Crear cuenta»** que abre el alta rápida
(`ModalCrearSubcuenta`) e invalida `['ctas-mov']`/`['ctas-todas']` para que aparezca ya. Trabaja por
código. Conectado en: **`PartidasPoliza`** (editor de pólizas + póliza manual; se fusionaron las
columnas Cuenta/Nombre en un solo combo) y en **Conciliación** (`SelCuenta`, con adaptador código↔id
que además resuelve el id de una cuenta recién creada). Pendiente extenderlo a las asignaciones
(ventas/compras/nómina) que usan `CuentaPicker` por datalist. Front build=0.

**(Extensión, 2026-09-15b) Selector buscable en TODAS las asignaciones.** `CuentaPicker` se reescribió
como envoltorio de `SelectorCuenta` (por dentro), así que ventas (401), compras (115/601) y conceptos
de nómina —en Asignación de cuentas y en Pólizas de venta/compra— quedaron buscables por código o
nombre, con «Crear cuenta» delegado al padre (`onCrearExterno`). Nuevo wrapper `SelectorCuentaId` para
los combos que guardan `account_id`: usado en «Pagos» (cuentas fijas de cobros/pagos) y en la **cuenta
contable del banco** (Tesorería → Bancos), que ahora deja **crear la 102 al vuelo**.

**Pólizas de conciliación bancaria organizadas como «Manuales».** En el libro diario (`PolizasLista`),
`categoria()` mandaba las de origen `BANCO` (conciliación: 'otro'/comisión/tarjeta que no casaron con
un CFDI) al cajón vago **«Otro»**. Ahora se agrupan en **«Manuales»** (son asientos que el usuario
arma/confirma a mano). Los cobros/pagos casados (reglas `cobro*`/`pago*`, incl. `pago_pue`) siguen en
«Cobros/Pagos». Sólo cambia la categoría de despliegue/filtro; el origen guardado no se toca.

---

## 2026-09-15 (conciliación) — «Conciliar todo» en 1 clic + resaltar/ocultar lo ya conciliado

La esencia de una conciliación bancaria es que **todos** los movimientos del banco estén
contabilizados. Se agregó un botón único **«Conciliar todo»** que hace los tres pasos en orden:
**cotejar** (empata con lo ya asentado en la 102 —así no se duplica un pago PUE ya hecho—) →
**sugerir** (clasifica el resto) → **contabilizar** (crea las pólizas de lo confirmado). Los tres
pasos sueltos siguen disponibles (control fino), en chico.

**Ver sólo lo pendiente.** Toggle **«Ocultar lo ya conciliado»** que, en las DOS columnas, esconde lo
reconciliado y deja sólo lo que falta; los renglones conciliados salen resaltados en verde. La cabecera
muestra «N por conciliar» / «todo conciliado ✓» y en la 102 el conteo empatado/en tránsito. Backend:
`movimientosDelLibro` ahora marca empatada una línea de la 102 no sólo si un movimiento la cotejó
(`conciliado_line_id`), también si su **póliza nació de un movimiento del banco** (`poliza_id = e.id`)
—antes esas salían «en tránsito» aunque ya estuvieran conciliadas—. TSC back=0, front build=0.

---

## 2026-09-15 (conciliación) — Renombre a «Conciliación bancaria» + documento formal (PDF)

**Renombre.** El menú y el título pasaron de «Conciliación contable» a **«Conciliación bancaria»**
(la ruta `/contabilidad/conciliacion` no cambió, para no romper enlaces).

**Documento formal de conciliación bancaria (PDF imprimible).** `datosConciliacion` +
`conciliacionPdf` (`conciliacion-contable.service`, reusa `utils/reporte-pdf`): el clásico de saldos
ajustados —
· Saldo según estado de cuenta (banco) (+) depósitos en tránsito (−) cheques/pagos en circulación = saldo conciliado;
· Saldo según libros (102, acumulado al corte) (+) depósitos del banco no registrados (−) cargos/comisiones no registrados = saldo conciliado.
Los dos saldos conciliados deben coincidir; el encabezado avisa si cuadra o la diferencia. Las
partidas salen de lo mismo que ve la pantalla: «en tránsito» = líneas de la 102 sin cotejar; «no
registrados» = movimientos del banco sin póliza. Ruta `GET /treasury/bancos/estados/:id/conciliacion/pdf`,
API `descargarConciliacionBancaria`, botón «Conciliación PDF» en la pantalla. TSC back=0, front build=0.

**(Ajuste tras revisar el modelo del usuario, mismo día)** El PDF se **rehízo al formato del modelo**:
una hoja **vertical con un renglón por movimiento** — Concil. (✓ si ya tiene póliza) · Fecha ·
Descripción · **Cuenta (folio)** (la contraparte contable de cada movimiento, `string_agg` de las
partidas de su póliza excluyendo la 102) · Depósitos · Retiros · Saldo — con SALDO INICIAL y TOTALES.
(`datosConciliacion` de saldos ajustados se conserva por si se expone en pantalla.)

**Cotejo ampliado.** `cotejarConLibro` sólo casaba dentro de **±2 días** de las líneas del estado, así
que un pago asentado con la fecha de la factura (18) que el banco aplica días después (22) nunca casaba
con su póliza (típico de los pagos PUE). Ahora los candidatos son de **todo el mes** y la ventana es
**±45 días**: manda el importe (±10¢) y se prefiere la fecha más cercana. Así, al «Conciliar todo» esos
pares se cotejan y «Ocultar lo ya conciliado» deja sólo los huérfanos reales. TSC back=0.

**(Formato FINAL del PDF)** El usuario compartió dos modelos y ambos son de **saldos ajustados** (no la
hoja por movimiento). Se dejó el PDF en el formato de **saldos ajustados vertical en bloques** (imagen
«contabilidad.com.do»): BALANCE SEGÚN BANCO (+) depósitos en tránsito (−) cheques/pagos en circulación =
conciliado; BALANCE SEGÚN LIBROS (+) depósitos del banco no registrados (−) cargos/comisiones no
registrados = conciliado; dos columnas de importe (Parcial / Importe). Reusa `datosConciliacion` (la
hoja por movimiento se descartó). **El nombre del archivo lleva fecha y hora** (`..._AAAAMMDD-HHMMSS.pdf`)
para NO sobrescribir un PDF anterior. La variante de dos columnas lado a lado (2ª imagen) queda como
opción si la pide (requiere layout a dos columnas, no el util tabular). TSC back=0.

---

## 2026-09-15 (contabilidad) — Cierre con 305.01/305.02 por año + «Reconstruir año» activa el ejercicio solo

**Cuenta de resultado del ejercicio 305.01 / 305.02.** El cierre creaba una sola cuenta con agrupador
305.01 fija. Ahora `resolverCuentaResultado(anio, utilidad)` usa **305.01 (utilidad, ACREEDORA)** o
**305.02 (pérdida, DEUDORA)** según el signo, nombrada **«Resultado Ejercicio {año}»** (una por año);
si entre corridas cambia el signo, corrige el agrupador/naturaleza de esa misma cuenta. La póliza de
cierre sigue: salda ingresos/costos/gastos (4xx/5xx/6xx/7xx) contra esa cuenta; utilidad→abono,
pérdida→cargo; re-ejecutable; fecha 31/12; `regla='cierre_ejercicio'` (excluida del arrastre de balanza).

**«Reconstruir año» crea los periodos solos.** Los reportes 2025 salían vacíos porque el ejercicio no
estaba «activado» (0/12 periodos), y `alimentarDesdePolizas` exige el periodo. Nuevo `asegurarEjercicio`
(idempotente: crea el `accounting_fiscal_year` + 12 periodos calendario) se llama al inicio de
`alimentarAnioDesdePolizas`, así «Reconstruir año» de 2025 crea los periodos Y alimenta la balanza en un
clic, y de ahí se llenan todos los estados. TSC back=0.

**Pendiente/nota (a confirmar con el usuario):** cierre MENSUAL (hoy sólo hay anual) y verificar el
arrastre nominal→0 al cruzar a 2026 (la balanza excluye el cierre; el arrastre de saldos iniciales de
enero 2026 debe partir de los saldos de balance, no de las nominales).

---

## 2026-09-15 (contabilidad) — Traspaso de saldos a año nuevo (NIF) + cierre MENSUAL

El usuario aprobó ambos.

**Traspaso selectivo en ENERO (NIF).** En `alimentarDesdePolizas`, cuando `mes===1`, el saldo inicial
ya no se copia del diciembre anterior tal cual (eso arrastraba las nominales). Ahora las cuentas de
RESULTADOS (ingreso/costo/gasto) **arrancan en 0** y sólo pasan las de BALANCE (activo/pasivo/capital)
con su **saldo acumulado al 31/12 anterior INCLUYENDO la póliza de cierre ANUAL** (así la 305 «Resultado
del ejercicio» trae el resultado del año), EXCLUYENDO los cierres mensuales (no duplican). El arrastre
de la balanza operativa ahora excluye `regla LIKE 'cierre%'` (anual y mensual).

**Cierre MENSUAL.** `saldosDeResultados`/`determinarResultado` aceptan `mes` (excluyendo todos los
cierres). Nuevos `generarPolizaDeCierreMes` / `revertirCierreMes`: determina la utilidad/pérdida del
MES y arma su póliza formal (salda las nominales del mes contra 305.01/305.02), `regla='cierre_mensual'`,
`origen_uuid='CIERREMES:AAAA-MM'`, fecha fin de mes, re-ejecutable, EXCLUIDA de la balanza operativa y
del arrastre anual (no duplica ni descuadra el estado de resultados). Rutas `GET/POST/DELETE
/accounting/cierre/:anio/:mes(/generar)`. API `getCierreMes`/`generarCierreMes`/`revertirCierreMes`.
Pantalla «Cierre del ejercicio»: toggle **Anual / Mensual** + selector de mes. El que traspasa a capital
al cambiar de año es el ANUAL; el mensual es un asiento formal (pagos provisionales). TSC back=0, front build=0.

---

## 2026-09-15 (contabilidad) — Combo de año robusto (2025 aparece) + vista previa de Contabilidad Electrónica

**El año 2025 no aparecía en la Balanza.** `SelectorPeriodo` sólo listaba los ejercicios que devolvía el
backend (activados), y una contabilidad que empezó a medio año (dic-2025) sin activar el ejercicio no
salía. Además de la corrección en `/accounting/ejercicios` (unir años con pólizas), se hizo el combo
**robusto en el frontend**: `SelectorPeriodo` ahora une los ejercicios del backend con `aniosContables()`
(2017→año actual) y el año elegido, así los años recientes SIEMPRE aparecen aunque el backend tarde.

**Vista previa de la Contabilidad Electrónica (como la DIOT).** `catalogoPreview`/`balanzaPreview`
(`contabilidad-electronica.service`) devuelven en JSON los mismos renglones que van al XML; rutas
`GET …/contabilidad-electronica/{catalogo,balanza}/:anio/:mes/preview`; API `getCatalogoElectronicoPreview`
/`getBalanzaElectronicaPreview`. En la pestaña «Contabilidad Electrónica» de Reportes fiscales, un
`PreviewContabElec` con toggle **Balanza / Catálogo** muestra la tabla (balanza: cuenta, saldo ini, debe,
haber, saldo fin + totales y ✓cuadra; catálogo: agrupador, cuenta, desc, subctade, nivel, natur). TSC
back=0, front build=0.

---

## 2026-09-22 (contabilidad/UI) — Pólizas: pestañas reordenadas y libro diario compacto (un renglón por póliza)

**Orden de las pestañas.** En **Pólizas de venta** el orden pasó a **Pólizas · Clientes · Ingresos**
(la pantalla arranca en Pólizas) y en **Pólizas de compra** a **Pólizas · Proveedores · Cargos**
(arranca en Pólizas). Antes ambas abrían en la configuración de cuentas (ingresos 401 / cargos
115-601); ahora lo primero que se ve es el resultado —las pólizas— y la configuración de cuentas
queda al final, que es donde se toca de vez en cuando. Sólo cambió el orden del arreglo de tabs y el
`useState` inicial; los iconos y el resto siguen amarrados por su `key`.

**Libro diario compacto (`PolizasLista`).** Cada póliza es ahora **un solo renglón**: chevron +
`#folio` azul + fecha + concepto + etiqueta + importe. **Doble clic** en el renglón —o el chevron—
**despliega/contrae** sus partidas, para ver muchas pólizas de un vistazo sin gastar pantalla. El
**`#folio` en azul** sigue abriendo el **editor manual** (cambios a mano), y el ojo/lápiz/bote quedan a
la derecha; esos botones hacen `stopPropagation` en el doble clic para no togglear al usarlos. Las filas
abiertas se recuerdan en un `Set` en estado para no cerrarse al refrescar. TSC front=0.

---

## 2026-09-22 (autofacturación) — Módulo de Autofacturación (Anexo 20 / RMF 2.7.3): captura y previsualización, timbrado GATED

**Qué es.** El ADQUIRENTE (nuestra empresa) expide el CFDI POR CUENTA del ENAJENANTE que no factura
—sector primario, arrendador, minero, artesano, vehículos usados, desperdicios, arte, antigüedades
(RMF Sección 2.7.3)—. En el CFDI el **emisor es el enajenante** (régimen **622 AGAPES** para primario) y
el **receptor es la empresa**, al revés de una factura normal. Si el enajenante **no tiene RFC** se usa el
**genérico nacional** (`XAXX010101000`) registrando su **nombre + CURP**.

**Qué se construyó.** Migración `2026-09-22_autofactura.sql` con `autofactura_enajenantes` (registro) y
`autofactura_comprobantes` (erogaciones; estado BORRADOR/TIMBRADO/CANCELADO, `json_cfdi` con la
previsualización, idempotencia por UUID). Servicio `autofactura.service` (CRUD de enajenantes; captura de
comprobantes con cálculo de IVA/retenciones y armado del **JSON CFDI 4.0** reutilizando `fmtFechaSAT` de
`build-cfdi-json`; emisor=enajenante, receptor=empresa). Rutas `/autofactura` gated **contabilidad** en
`app.ts`. Pantalla **Contabilidad → Autofacturación** (`Autofacturacion.tsx`), 2 pestañas
(Comprobantes / Enajenantes), captura con totales en vivo y modal de previsualización (emisor lima /
receptor azul + conceptos + aviso). Menú y ruta en `Layout`/`ErpPrivado`; API en `api.ts`.

**TIMBRADO GATED a propósito.** Emitir por cuenta del adquirente **no es la emisión normal**: requiere el
**«rol de facturación a través del adquirente»** ante el SAT y un **PAC con servicio de adquirentes** (el
sellado NO usa el CSD del emisor, que aquí no existe). `timbrarComprobante` responde con el motivo y **no
emite nada** hasta activarlo. Por ahora se captura y previsualiza (BORRADOR). TSC back=0, front=0.

**Movida a Facturas (2026-09-23):** como emite CFDI, Autofacturación pasó del menú de Contabilidad al de
**Facturas** (ruta `/invoices/autofactura`, gate `invoices` en front y back). Sin cambios de lógica.

---

## 2026-09-22 (tesorería/UI) — Cuenta contable del cliente en Cobranza + encabezado y paginación de reportes

**Correlación de cuenta en «tesorería de facturas».** En **Cobranza detallada → «Facturas de NEXO con
saldo»** (`ReceivablesReport` en `Reports.tsx`), el encabezado de cada cliente muestra ahora su **cuenta
contable** (105.01-###), tomada del catálogo por RFC (`getSubcuentasTercero('cliente')` → mapa por RFC),
igual que en la pantalla de **Clientes**. (La sección de saldos por contabilidad ya la mostraba.)

**Personalización de reportes (`utils/reporte-pdf.ts`, base de los 7 de Contabilidad + 4 de Nómina).** El
encabezado —que ya traía empresa · nombre del reporte · RFC— gana el **«Periodo solicitado: DD/MM/AAAA al
DD/MM/AAAA»** (nueva opción `rango`, opcional y retrocompatible) y la línea de generación pasa a
**«Elaborado: DD/MM/AAAA HH:MM»** (`fechaHoraMx`). Y lo pedido: **número de página al pie, en la parte
inferior DERECHA, en formato «N/total»** (1/5, 2/5, …), recorriendo las páginas con `bufferPages` para
conocer el total; aplica a **todos** los reportes sin tocar cada llamador. Probado con 140 filas → 8
páginas, PDF válido. TSC back=0, front=0.

**«Borrar descargas pendientes» (resuelto).** El usuario confirmó que es el módulo de **descarga XML del
SAT**. Se agregó `borrarPendientes` (`descarga.service`) + `POST /sat-descarga/borrar-pendientes` (ADMIN):
borra SÓLO los trabajos **CREADO/EN_PROCESO** (las descargas en cola/a medias) con sus particiones/paquetes;
los XML ya bajados se **conservan** en `cfdi_recibidos` (paquete_id → NULL). Es el complemento de
`limpiar-terminados` y NO el «reiniciar» que borra todo. En **Programación SAT** aparece el botón «Borrar
pendientes» (ámbar, con confirmación) cuando hay algo en vuelo (`d.enVuelo > 0`). TSC back=0, front=0.

---

## 2026-09-23 (contabilidad) — SÉPTIMO: auto-asignar cuentas «de un tirón» (asigna lo claro, deja lo dudoso)

**Cierra el SÉPTIMO** («afina los motores»). Motor **server-side** `auto-asignar-cuentas.service`:
`autoAsignarCuentasProducto(dir, anio, mes)` recorre los productos del periodo y asigna la cuenta cuando
el match es **CLARO** —prefijo de ClaveProdServ **≥ 4** (misma familia del SAT) contra las ya asignadas, o
la **única** cuenta si la empresa siempre usa una—; lo que no tiene match claro queda **PENDIENTE**
(dudoso), nunca se inventa. `autoAsignarTodo(anio, mes)` hace ventas + compras + subcuentas de clientes y
proveedores en una pasada. Rutas `POST /accounting/cuentas/auto-asignar` y `/auto-asignar-todo` (cap.
`contabilidad:catalogo`). En el **libro diario** (Pólizas), botón verde **«Auto-asignar todo»** junto a
«Asignar cuentas»; reporta cuántas asignó y cuántos dudosos quedan, y respeta el «todo el año». Antes el
match por prefijo lo hacía sólo el frontend, producto por producto; ahora es de un jalón. TSC back=0, front=0.

---

## 2026-09-23 (nómina) — Póliza de nómina ORDINARIA (agregada por periodo)

Antes sólo se contabilizaba el **finiquito** (una póliza por recibo timbrado). Ahora la **nómina ordinaria**
(semanal/quincenal/mensual) se contabiliza en **UNA póliza por corrida**, agregando TODOS los recibos del
periodo: percepciones→**601**, subsidio→**110**, deducciones→**216/205**, neto→**210** (misma regla de
cuentas que el finiquito, vía `conceptosConCuenta`). En `nomina-poliza.service`: `periodosOrdinarios`
(lista los periodos NO finiquito con recibos/timbrados/`con_poliza`), `armarPolizaPeriodo` (suma por CLAVE
de concepto, resuelve cuentas y reporta faltantes) y `generarPolizaPeriodo` (**idempotente** por
`NOMINA-PERIODO:<id>`, regla `nomina_ordinaria_v1`). Rutas `GET /nomina/poliza-periodos`,
`GET /poliza-periodo/:id`, `POST /poliza-periodo/:id/generar` (generar sólo admin) —con prefijo distinto de
`/poliza/:reciboId` para no chocar—. **UI:** la pestaña **«Póliza»** (Nómina → Reportes → Conceptos y
cuentas) ganó un toggle **«Ordinaria (por periodo)» / «Finiquito»**; la ordinaria lista los periodos,
previsualiza la póliza agregada y la genera. El motor por-recibo del finiquito quedó intacto. TSC back=0, front=0.

---

## 2026-09-23 (contabilidad) — Póliza de APERTURA desde la balanza del sistema anterior

Faltaba el asiento de **saldos iniciales**. Ahora la balanza que ya lee el panel **«Respaldo de balanza»**
(Catálogo) se convierte en la **póliza de apertura**: de las **HOJAS** (cuentas de detalle con saldo), cada
**deudora al CARGO** y cada **acreedora al ABONO** por su `saldoFinal` (cierre del sistema viejo = inicial
del nuevo; un saldo negativo va al lado contrario). El **código** de cada cuenta se liga al catálogo por
**código exacto o por dígitos** (tolera guiones/espacios); lo que no exista se reporta como **FALTANTE** —no
se inventa ni se omite—. `apertura.service`: `armarApertura` (previsualiza: resuelve cuentas, cuadre,
faltantes) y `generarApertura` (asienta; exige cuadre y catálogo completo; **idempotente** por
`APERTURA:<fecha>`, regla `apertura_v1`). Ruta `POST /accounting/apertura` con **`?dryRun=true`** = sólo
previsualiza. **UI:** en «Respaldo de balanza» una sección **«Póliza de apertura»** con fecha,
**«Previsualizar»** (muestra cuántas cuentas, cargo/abono, si cuadra y qué falta) y **«Asentar»** —habilitado
sólo si cuadra y no hay faltantes—. La previsualización es la red de seguridad: se ve qué se asentaría antes
de crear el asiento. TSC back=0, front=0.

---

## 2026-09-23 (contabilidad) — Diagnóstico de cuadre / organización de XML (cierra el motor contable)

Último punto del motor. Un panel de **SOLO LECTURA** en el libro diario (**Contabilidad → Pólizas**) que,
por periodo, cruza los CFDI (emitidos/recibidos tipo I vigentes) contra el journal por **UUID** y clasifica
lo que AÚN no tiene póliza en cubetas **accionables**: `contabilizados` (ya tienen póliza), `listos` (con
XML y todos los productos con cuenta → sólo falta «Generar»), `sin cuenta de producto` (devuelve las
**CLAVES** a asignar → «Auto-asignar todo»), `sin XML` (recibidos que bajaron como metadato) y `otros`
(sin conceptos). Además cuenta las **pólizas descuadradas** del mes (defensivo: el trigger DEFERRABLE las
evita). `diagnostico-cfdi.service.diagnosticarContabilizacion` **no escribe** —reusa los mapas
producto→cuenta y `conceptosDeXml`, distinto de las funciones de generación que sí crean subcuentas—. Ruta
`GET /accounting/cuadre-cfdi/:anio/:mes`. **UI:** sección colapsable **«Cuadre de XML»** junto a los botones
«Auto-asignar todo» y «Generar Ventas/Compras», cerrando el bucle **diagnosticar → corregir → generar** en
una sola pantalla. TSC back=0, front=0.

**Con esto queda cerrado el «Motor contable — listos para construir»:** auto-asignar de un tirón, póliza de
nómina ordinaria, póliza de apertura y cuadre/organización de XML.

---

## 2026-09-23 (checador/nómina) — Asistencia → prenómina también para ROTATIVO/MIXTO

El botón «Cargar del checador» (Nómina → Cálculo) ya armaba las faltas para turnos FIJOS. Ahora
`incidenciasChecador` mira TODOS los horarios **no EXENTOS**: para **ROTATIVO** y el caso **MIXTO** manda la
**asignación por fecha** (`checador_asignacion` → turno del día) y el **FIJO** sigue por su turno base; el
retardo se mide contra la hora del turno esperado ESE día. Las faltas (deducción **020**, en DÍAS) conservan
sus `dias` al repoblar la rejilla y al recalcular a mano (`Linea.dias` + los dos armadores de cuerpo), para
que un recálculo no las degrade a un importe fijo. TSC back=0, front=0.

---

## 2026-09-23 (contabilidad) — Submenú «Opinión de Cumplimiento» (SAT 32-D / IMSS / INFONAVIT)

Nuevo apartado en **Contabilidad → Reportes → «Opinión 32-D»** para **registrar y dar seguimiento** a las
tres opiniones de cumplimiento: sentido (Positiva/Negativa/Sin adeudos/…), fecha, folio, observaciones y el
**PDF**. La más reciente por tipo es la vigente; se guarda el histórico. Tabla `opinion_cumplimiento`
(migración `2026-09-23_opinion_cumplimiento.sql`), `opinion-cumplimiento.service`
(resumen/historial/registrar/borrar/pdf) y rutas `/accounting/opinion-cumplimiento`. Pantalla con 3 pestañas
+ tarjetas resumen + alta con PDF adjunto. Es la **estructura** que pidió el usuario para acomodar el 32-D;
la descarga en vivo (Buzón/e.firma de cada dependencia) queda como fase posterior (ver [[imss-32d-opinion-pendiente]]).

---

## 2026-09-23 (contabilidad) — Cumplimiento: CSF + configuración de descarga automática (cifrada)

Ampliando el tracker de opiniones: se agregó la **CSF** (Constancia de Situación Fiscal) como 4º tipo (con
sentido VIGENTE), y una **configuración por empresa+dependencia** para automatizar la descarga —**método**
(API/e.firma/portal), **endpoint (URL)**, **usuario** y **contraseña/token**, con los secretos **CIFRADOS**
con la bóveda (`SAT_VAULT_KEY`, `boveda.cifrar`); nunca en claro ni devueltos al front (sólo «guardada»)—.
Tabla `cumplimiento_config` (migración `2026-09-23b_cumplimiento_config.sql`), `getConfig/setConfig` en
`opinion-cumplimiento.service` (candado de secretos: vacío = conservar), rutas
`/accounting/opinion-cumplimiento/config[/:tipo]`; UI con modal **«Configurar»** y botón **«Descargar
automático»**. Ese botón está **GATED** (`descargarAutomatico` explica el siguiente paso): **NO hay scraper
que evada CAPTCHA/MFA**; el motor real necesita elegir proveedor/método e inspeccionar el flujo oficial (todos
con e.firma, que NEXO ya guarda). Investigación en la memoria [[imss-32d-opinion-pendiente]]. TSC back=0, front=0.

---

## 2026-09-23 (facturación/PAC) — Ambiente de timbrado POR EMPRESA (pruebas vs en vivo) con toggle en Súper Admin

Antes el ambiente del PAC era **global** (`SW_SAPIEN_ENV`) para todo el despliegue. Ahora cada empresa
tiene **`companies.timbrado_ambiente`** = **PRUEBAS** (sandbox, por defecto) / **PRODUCCION** (CFDI reales
ante el SAT), y el motor **rutea URL + token por empresa**. Así el mismo despliegue tiene unas empresas en
vivo y otras en pruebas (un cliente nuevo en PRUEBAS hasta cargar su CSD real). Migración
`2026-09-23c_timbrado_ambiente.sql`. `getCredentials(companyId)` pasó a **async** y cuelga el ambiente en
`PACCredentials.env`; `SWSapienProvider.readEnvConfig(env)`/`http(env)` eligen `services.test.sw.com.mx` vs
`services.sw.com.mx` y el token: **`SW_SAPIEN_TOKEN`** (sandbox) o **`SW_SAPIEN_TOKEN_PROD`** (producción, sin
caer al de sandbox). El candado del RFC de prueba EKU9003173C9 se evalúa por el ambiente de la empresa.
`SW_SAPIEN_ENV` queda como default/fallback del despliegue. **Súper Admin → Empresas → editar → «Ambiente de
timbrado»** (con advertencia de CFDI reales) + insignia **EN VIVO** en la lista; `PUT /admin/companies/:id`
acepta `timbradoAmbiente`. **Por defecto PRUEBAS: nadie emite real hasta marcarlo a propósito** (y con el CSD
real cargado). Va de la mano con la separación de ramas [[despliegue-dev-produccion]]. TSC back=0, front=0.

---

## 2026-09-23 (nómina) — Documento legal de la baja (finiquito / renuncia / liquidación)

Al timbrar la baja a la nómina especial, ahora se puede generar el **documento en prosa** que la acompaña,
fundado en la **LFT** y con los importes del recibo: **finiquito** (recibo-convenio, Art. 82/87/76/80),
**renuncia** (carta voluntaria, Art. 53-I) y **liquidación** (convenio por despido, Art. 48/50/162). Tabla de
conceptos con su fundamento, neto **con letra**, firmas (trabajador/patrón) y leyenda «revíselo con su asesor
legal». `documento-baja.service.documentoLegalBaja` reusa `representacionFiniquito` + `fmtMoney`/`montoEnLetra`,
con paginación N/total. Ruta `GET /nomina/baja/:reciboId/documento?variante=`. En **Nómina → Reportes →
Conceptos y cuentas → Póliza (Finiquito)** aparecen los botones junto al recibo timbrado. TSC back=0, front=0.

---

## 2026-09-23 (súper admin) — Borrado DEFINITIVO de usuarios (paso extra, solo deshabilitados)

En Súper Admin → Usuarios, los usuarios **DESHABILITADOS** ganan un botón **«Eliminar definitivamente»**
(bote rojo) — un segundo paso tras darlos de baja. Abre un modal que exige teclear el **correo exacto**
(misma fricción que el borrado de empresa). Backend: `DELETE /admin/users/:id` ya existía (pide confirmEmail,
no permite auto-borrado, y BLOQUEA si el usuario tiene historial que es evidencia —contratos, ventas, CSD,
manifiestos—); se le agregó la guarda de que **solo borra si `is_active=false`** (primero deshabilitar,
luego borrar). No aparece para SUPER_ADMIN ni para uno mismo. `api.adminDeleteUser(id, confirmEmail)`. TSC back=0, front=0.

---

## 2026-09-23 (contabilidad) — Cédulas fiscales (papel de trabajo): ISR PF 612 + IVA (v1)

Primera versión de la **determinación mensual de impuestos** desde los CFDI (ingresos = emitidos,
deducciones = recibidos), en **Contabilidad → Reportes → «Cédulas fiscales»**. Se activa por **régimen
fiscal**: la de **ISR** solo si la empresa es **612** (PF con Actividad Empresarial y Profesional); la
**cédula de IVA** para **todos** los regímenes.

- **ISR 612 (pago provisional ACUMULADO):** ingresos acumulables − deducciones acumuladas = base; se aplica
  la **tarifa Art. 96 ACUMULADA al mes** (la tarifa mensual de `nomina_tarifa_isr` × número de mes: límite
  inferior, cuota fija × N, % igual); menos pagos provisionales previos e ISR retenido acumulado = ISR por
  pagar. Reproduce la hoja «Personas Fisicas Act. Emp.» del papel de trabajo del contador.
- **Cédula de IVA (mensual definitivo):** IVA trasladado (16/8/0/exento − retenido) contra IVA acreditable,
  con **arrastre del saldo a favor**. Reproduce la hoja «Cedula de IVA». Reusa `impuestosDeXml` de
  `diot.service` (IVA por tasa) + un extractor de ISR retenido.
- `cedulas-fiscales.service` (`cedulaIsrPF`/`cedulaIva`/`regimenEmpresa`); rutas `/accounting/cedulas/...`.
  Pantalla `CedulasFiscales.tsx` con tabla transpuesta (conceptos en filas, meses en columnas) como el Excel.

**v1 — a validar contra el papel de trabajo del contador.** Pendiente de afinación: base de FLUJO (efectivo,
con complementos de pago), deducciones personales, pérdida fiscal de ejercicios anteriores, y las demás
tasas/retenciones finas. TSC back=0, front=0.

---

## 2026-09-24 (contabilidad) — Cédulas fiscales: base de flujo de efectivo + RESICO (626)

Sobre las cédulas fiscales: (1) pasan a **BASE DE FLUJO DE EFECTIVO** — `porMesFlujo` reconoce lo
COBRADO/PAGADO: los CFDI **PUE** en su mes de emisión y los **PPD** en el mes de su **complemento de pago
(tipo P)** (reusa `complementoDeXml`); los PPD ya no se cuentan al emitirse. Aplica a ISR 612 e IVA. (v1: el
desglose por tasa del complemento va a 16 %; el total es exacto.) (2) Nueva cédula **ISR RESICO (626, PF):**
ingresos cobrados × tasa **Art. 113-E** (1 %→2.5 %), **sin deducciones**; menos ISR retenido (1.25 %). Ruta
`/accounting/cedulas/resico/:anio`; tab «ISR RESICO (626)», activo solo para 626.

**Analizados y PENDIENTES** (el usuario mandó 4 papeles de trabajo): **Plataformas Digitales (625)** — ISR/IVA
por actividad (pasaje-entrega/hospedaje/enajenación) con tasas de retención; y **Coeficiente de utilidad /
PM (601)** — ingresos nominales × coeficiente de utilidad (capturado por empresa) × 30 %. TSC back=0, front=0.

---

## 2026-09-24 (contabilidad) — Cédula ISR PM 601 (coeficiente de utilidad)

Nueva cédula para **Persona Moral, Régimen General (601)**: pago provisional con **coeficiente de utilidad**.
Base **DEVENGADA** (ingresos nominales, no flujo —el PM tributa sobre lo devengado—): ingresos nominales
acumulados × coeficiente = utilidad; × 30 % = ISR; − pagos previos − ISR retenido = por pagar. El coeficiente
se **CAPTURA** por empresa/año (tabla `cedula_pm_coeficiente`, migración `2026-09-24`), porque no se infiere de
los CFDI (sale de la declaración anual anterior). Rutas `GET /accounting/cedulas/pm-601/:anio` y
`PUT /coeficiente/:anio`; tab «ISR PM (601, coeficiente)» con su captura. **Estado de las 4 cédulas del
usuario:** 612 ✅, RESICO 626 ✅, PM 601 ✅; falta **Plataformas Digitales 625** (por actividad, con los CFDI de
retención del SAT). TSC back=0, front=0.

---

## 2026-09-24 (contabilidad) — Cédula Plataformas Digitales (625): captura por actividad (v1)

Cuarta y última de las cédulas que mandó el usuario. Por **ACTIVIDAD** (transporte/entrega 2.1 %, hospedaje
4 %, enajenación 1 %) se calcula el **ISR retenido** (ingreso × tasa Art. 113-A) y el **IVA** (16 % causado,
8 % retenido). La clasificación por actividad no se infiere de un CFDI normal: sale de los CFDI de RETENCIÓN
de la plataforma (esquema `Retenciones`, que HOY NO se ingestan como tipo I —`indexarCfdi` solo parsea
`<Comprobante>`—), así que la v1 es **captura manual** del ingreso por actividad y mes (tabla
`cedula_plataformas`, migración `2026-09-24b`). Servicio `setPlataformas`/`cedulaPlataformas`; rutas GET/PUT
`/accounting/cedulas/plataformas/:anio`; pantalla con tab «Plataformas (625)» y grid editable por actividad.

**Con esto quedan las 4 cédulas del usuario:** 612, RESICO 626, PM 601 y Plataformas 625 (+ la de IVA, para
todos los regímenes). Todas a validar contra el papel de trabajo del contador. TSC back=0, front=0.

---

## 2026-09-28 (contabilidad / super admin / landing) — Cédulas ISR: desplegar todas; «Paquetes de uso» en blanco; landing NEXO por módulos con acordeón

Tres cambios de front, un commit (`e1cbd1e`), a dev (`main`).

**Cédulas fiscales — se despliegan TODAS las de ISR.** El usuario quiere ver «el panorama de lo que se
procesa», así que la pantalla ya no oculta las cédulas de ISR que no son del régimen de la empresa: muestra los
**4 tabs** (612, RESICO 626, PM 601, Plataformas 625) **+ IVA, siempre**. La que corresponde al régimen propio
va con un **punto verde**. El cálculo del backend ya era independiente del régimen (era puro gating de UI);
se quitó de `tabs`, del `enabled` de las queries y de las condiciones de render en `CedulasFiscales.tsx`. Los
demás regímenes se irán afinando. **Pendiente del usuario:** revisar Anexo 20 y que las cédulas «se acoplen».

**Super admin: «Paquetes fiscales» → «Paquetes de uso», en blanco.** NEXO se despliega completo y los módulos
se controlan desde el super admin: los planes de timbrado con precio (PKG_100/200/500/FLEX) ya no aplican. Se
quitaron de `AdminPackages.tsx`; la sección quedó **en blanco**. Se **conserva** la herramienta «Respaldo SAT
(ZIP)» (elección del usuario) por ser lo único funcional. Menú lateral renombrado (📦).

**Landing = página de inicio del sitio.** El panel «Módulos incluidos» (6 áreas en tarjetas) se rehízo como
**«Todo lo que hace NEXO»**: un **acordeón desplegable por módulo** (`ModuloItem` en `PublicHome.tsx`), 8
módulos con **iconos nuevos**, resumen visible + detalle al abrir (el primero abierto por defecto). Enlace
«Módulos» en el menú superior. Nota lucide: `ReceiptText` no existe en la versión instalada → `Receipt`.

Verificado: TSC front=0, `vite build` OK, y la landing servida del build confirma que el acordeón abre/cierra
(prueba por DOM; las capturas salieron en blanco por la ventana detrás).

**Seguimiento — landing 100% informativa (commit `f341ae4`).** El usuario pidió rematar: se quitaron de la
landing la sección «Planes de timbrado» (`PLANS` + tarjetas) y el «FAQ» (`FAQ_ITEMS` + `FaqItem`). Menú
superior: fuera «Planes»/«FAQ», entra «Cómo funciona». Hero «Ver planes» → «Ver módulos»; contacto y CTA sin
menciones a «plan»; paso 1 de «Cómo funciona» sin «elige tu plan». Flujo final: Hero → Módulos (acordeón) →
Cómo funciona → Contacto → CTA. Ya no hay venta de paquetes con precio en ninguna parte visible (super admin +
landing). Verificado por DOM sobre el build servido. TSC=0, build OK.

---

## 2026-09-28 (checador / admin de empresa / landing) — Menú del checador en una línea; menús de Mensajería y Usuarios para el admin; 2 módulos más; face-api autohospedado

Cuatro cambios de front, 4 commits, a dev (`main`).

**Checador — menú en UNA sola línea (commit `089c526`).** El usuario pidió no tener «3 arriba y 4-5 abajo»:
todos los accesos del Checador (Configuración, Turnos, Kioscos, Empleados, Enrolar rostro, Abrir kiosco,
Campo, Registro) van en una fila, como pastillas de color (`claseOpcion` por índice fijo). Se quitó el
«Registro» duplicado (salía como botón arriba y como pestaña).

**Admin de empresa — Mensajería + Usuarios + encadenar funciones finas (commit `f67a4ad`).** Resultó que la
página **Equipo** (`/team`) ya traía alta de usuarios, edición y **capacidades finas** — sólo faltaba verla.
Ahora en `Layout.tsx` el ADMIN de la empresa ve **siempre** «Mensajes» y «Equipo · Usuarios» (antes se
ocultaban si su grupo no traía `mensajes`/`dashboard`). Y en `Team.tsx`, al **crear** un usuario operativo
(USER) se **encadena** su modal de capacidades finas, para que el admin dé el mantenimiento ahí mismo. El
usuario ya verificó las funciones.

**Landing — dos módulos más (commit `8ebf580`).** El acordeón «Todo lo que hace NEXO» pasó de 8 a 10 tarjetas:
**Punto de venta (POS)** y **XML del SAT · Bóveda**. Verificado en el build servido.

**Checador móvil «no abre» — face-api AUTOHOSPEDADO (commit `ae73000`).** El kiosco no abría en celulares
modestos con datos móviles (había que reiniciar el equipo): bajaba face-api (~1.3 MB) + 3 modelos (~7 MB,
reconocimiento 6.4 MB) del **CDN jsdelivr** y se atoraba. Ahora la librería y los modelos se sirven del
**mismo origen** (`frontend/public/vendor/face-api.js` y `public/models/*.{json,bin}`, bajados del propio
paquete), que el navegador cachea; el CDN queda de respaldo (try local → catch CDN). Además `inputSize`
320→224 (½ de cómputo/cuadro) y la carga se reintenta si falla. Verificado que Render los sirve same-origin
(manifest JSON 200, .bin octet-stream 200). **Pendiente: prueba en celular real (la hace el usuario).** Si
aún pesa: cachear en service worker y/o checar a demanda (sin cámara continua). TSC=0, build OK, 4 commits a dev.

---

## 2026-09-28 (checador / IMSS / PWA) — Consentimiento al enrolar; asistente IMSS 32-D; PWA más liviano

Tres cambios de front, 3 commits, a dev (`main`).

**Consentimiento biométrico que el trabajador acepta AL enrolarse (commit `5f9f0ea`).** Antes lo marcaba el
admin. Ahora en `CheckadorEnrolar.tsx`, al elegir un empleado sin consentimiento, se muestra el texto
(`ConsentimientoBiometrico.tsx`, reutilizable) + check «leyó y acepta» → `setCheckadorConsentimiento` (habilita
la captura) + «Imprimir para firma» (`window.print` con campos para firma autógrafa por duplicado). Alcance
acotado: datos biométricos ÚNICA Y EXCLUSIVAMENTE para el reloj checador NEXO; **Responsable = la Empresa**;
GDM NEXO/GDM High/GRUPO HCGM = solo PROVEEDOR (encargado), NO responsable de los rostros del usuario final.

**Asistente guiado de la Opinión IMSS 32-D (commit `64d0e8c`).** «Proceso interno-externo»: el botón IMSS abre
`ModalAsistenteImss` que abre el Buzón IMSS oficial y lista los pasos exactos (e.firma → Buzón de la empresa →
8.º menú → 3.ª opción 32-D → descargar → registrar). La e.firma se captura en el sitio del IMSS, no en NEXO
(no se automatiza el login a un portal de gobierno). El motor 100% automático (Playwright) sigue pendiente.

**PWA del checador más liviano (commit `4e8e197`).** Service worker v2: cache-first para `/models` y `/vendor`
(los ~7 MB de face-api se bajan una vez y se cachean). `App.tsx`: login/landing/legales a `React.lazy` (index
405→384 KB; PublicHome/Login/LegalDoc salen a chunks aparte). Verificado: build OK, landing renderiza con el
PublicHome perezoso bajo Suspense. TSC=0.

---

## 2026-09-28 (IMSS 32-D) — Automatización REAL local (Playwright) + asistente afinado

**Asistente IMSS afinado (commit `9d5f083`).** Con las capturas reales del usuario: botón «Ir directo a la 32-D»
(URL `consultaMiOpinion`), aclara que el menú es el último ícono → 3.ª opción, el ícono ↓, y que el PDF sale
como `MiOpinion_[RFC].pdf`. Nota honesta: una web no puede tomar sola el archivo de Descargas (seguridad del
navegador); la toma automática la haría una app nativa.

**Automatización REAL — herramienta LOCAL (commit `3b41a25`).** El usuario pidió programar la automatización de
verdad y LOCAL («nadie está seguro en la nube»). Se construyó `tools/imss-opinion/` (Node + Playwright), que
corre EN SU MÁQUINA — la e.firma nunca sale del equipo. Entra al Buzón IMSS con la e.firma (RFC+.cer+.key+
contraseña en el iframe `#formFirmaDigital`, confirmado inspeccionando el DOM del login), abre la 32-D por URL
directa, descarga el PDF y cierra sesión; opción de registrarlo en NEXO. TODO configurable (URLs/selectores/
tiempos) con respaldos + modo `--inspect` para calibrar sin credenciales + capturas de error. Contraseña por
env, secretos en .gitignore. Vive fuera del deploy (no hay workspace raíz). Falta que el usuario corra
`npm run inspect` y me pase el volcado del iframe FIEL para fijar los selectores exactos. Claude no corre el
login (no teclea la e.firma en el portal de gobierno). `node --check` OK.

---

## 2026-09-28 (manual / documentación) — Manual de usuario reescrito para el ERP + fix de páginas fantasma

**Manual PDF reescrito a GDM NEXO (commit `25d8d66`).** `backend/scripts/generate-manual-v2.js` (PDFKit)
generaba solo el manual de Facturación V2. Se agregaron **11 capítulos** de los módulos del ERP (Almacén,
Compras, POS, Tesorería, Nómina, Checador, Contabilidad, Reportes fiscales/Cédulas, Opinión 32-D, XML del SAT
y bóveda, Equipo/Usuarios/Mensajería), retitulado a «GDM NEXO · ERP CFDI 4.0» (20 capítulos). Portada y pie
actualizados.

**Encuadre (petición del usuario: «no dejes huecos entre páginas»).** Los capítulos ahora **fluyen** en la
misma hoja cuando queda espacio (>300 pt), en vez de saltar SIEMPRE a página nueva; el índice es por
capítulos (con 20, meter también subtítulos desbordaba una página y se perdían entradas).

**FIX de bug pre-existente — páginas fantasma.** El pie de página se dibujaba en el área del margen inferior;
PDFKit creía que el texto se salía de la hoja y **agregaba una página por cada `text()` del pie** → el PDF
tenía **55 páginas** (36 fantasma con solo un pedacito de pie) aunque PDFKit reportaba 19. Se detectó revisando
`/Count` y el texto por página (pdf-parse). Fix: bajar `doc.page.margins.bottom = 0` mientras se dibuja el pie
y restaurar. Resultado verificado: **19 páginas reales, 0 en blanco**, pie «Página X de 19» abajo a la derecha.

**Documentación (Tarea 2).** Bitácora y memorias al día; se especificó el **algoritmo de cobro por usuario**
(pendiente para después): cobro por usuario/rol, 1 super admin, checador gratis, 3000 timbres/mes con corte el
día 30, excedente cobrado.

---

## 2026-09-29 (comercial / super admin) — Precio por usuario, plan comercial y Facturación mensual

**Precio y estrategia.** Con comparación de mercado (WebSearch: Bind $570-1700, Alegra $138-1999, CONTPAQi
$390-590/sistema; timbres mayoreo ~$0.30) se fijó **$500/usuario/mes PLANO** (igual sin importar el tamaño),
**checador gratis**, **2,000 timbres incluidos** (corte día 30) y **extra $2.00+IVA**. Aumentos anuales por
**INPC** (que NEXO ya jala de INEGI). Estrategia de intro: migración gratis desde CONTPAQi/Aspel, precio
congelado 12 meses, canal de contadores. Todo en **`docs/PLAN_COMERCIAL_NEXO.pdf`** (3 pp, commit `1edaa35`).

**Facturación mensual en el super admin (commit `f3fc201`, dev).** Menú «Facturación mensual»
(`/admin/facturacion`): genera la **lista de cobro del periodo** (día 30) — por empresa, $500 × usuarios
facturables (sin checador) + excedente de timbres (de `stamp_usage`, los de SW) — **prorrateando** a quien
entró después del día 1. **Prepago** con acciones marcar pagado / suspender / reactivar. **Suspensión REAL:**
`companies.servicio_suspendido` + el **login bloquea** a la empresa suspendida (auth.service; SUPER_ADMIN nunca;
DEFAULT FALSE no afecta a los que pagan); al pagar se reactiva. Migración `2026-09-29_facturacion_usuarios`
(`facturacion_config` editable — sube por INPC —, `facturacion_mensual` idempotente por empresa+periodo). TSC
back=0, front build OK. **Pendiente (cron):** generar la lista sola el día 30, emitir CFDI el día 1,
auto-suspender el día 5.

---

## 2026-09-29 (cumplimiento) — Motor de Compliance (Fases 1-2), herramienta SAT y la lección del portal blindado

**Motor de cumplimiento (módulo `backend/src/modules/compliance/`).** Se construyó el núcleo del "Compliance
API" (opción 2, comercializable) sobre el tracker existente (`opinion_cumplimiento` + `cumplimiento_config`):
`IComplianceProvider` + factory (mock/pendiente/SAT), `EphemeralCredentialContext` (descifra de la bóveda solo
en memoria), `compliance.service` (ejecutar/ejecutarTodos/bitácora), `programacion` (SAT/CSF día 1, IMSS día 17),
`jobs/compliance-cron` gated `ENABLE_COMPLIANCE_CRON`, migración `2026-09-29d_compliance_motor` (bitácora
`compliance_execution` + programación en `cumplimiento_config` + sha256/execution_id/origen en la evidencia).
**Decisión del usuario que invierte el doc base:** las credenciales **SÍ se guardan** cifradas (el doc decía
que no), porque facturación y descarga de XML corren a diario. Adaptador SAT (`sat.provider` + `sat-parse` con
12 pruebas): consulta por RFC contra un origen HTTP configurado; nunca traduce error técnico a sentido fiscal ni
evade CAPTCHA. Plan en `docs/NEXO_COMPLIANCE_API_PLAN.md`.

**Errores que asumo (documentados a propósito).** Me equivoqué de enfoque con el SAT y le hice perder tiempo al
usuario:
1. Insistí en **automatizar la descarga de la Opinión 32-D con Playwright**. La app del SAT
   (`ptsc32d.clouda.sat.gob.mx`, Angular SPA) **detecta el navegador automatizado y no renderiza** (sale en
   blanco), aun ocultando `navigator.webdriver` y con args anti-detección. La automatización local del portal
   **no es viable**.
2. Probé varios `startUrl` equivocados: los deep-links `www.sat.gob.mx/consultas/NNNNN/...` dan **«Acceso
   prohibido» (Access Gateway)** si se entran directo, y la URL de login con `code_challenge/state/nonce` es de
   **un solo uso** (PKCE) — no se puede hardcodear.
3. El "asistente" que hice al principio **no era automatización**, solo un flujo manual más elegante — el
   usuario lo señaló con razón.

**Lo que SÍ quedó (camino correcto).** (a) La herramienta local `tools/sat-opinion` (Playwright + e.firma, sin
CIEC) queda como CLI/alternativa. (b) En NEXO (Contabilidad → Opinión de Cumplimiento): al **subir el PDF** en
«Registrar», NEXO lo **lee con pdf-parse** y autollena sentido/fecha/folio (`leerPdf` + `mapearSentido`; ruta
`POST /accounting/opinion-cumplimiento/leer-pdf`); botón «Asistente SAT» abre el sitio oficial **en el navegador
del usuario** (donde sí carga). (c) **CSF renombrada a «CIF/CSF»** en lo visible (valor de BD sigue `CSF`).
**Siguiente (elegido por el usuario):** intentar la **API interna del SAT por ingeniería inversa** (login e.firma
→ token → llamar el endpoint que usa la SPA), con 1 captura de red del usuario; si resulta frágil, un proveedor
fiscal (SatGo/Satws) es el fallback para algo que se va a comercializar.

**Refactor de Pólizas (quitar duplicación).** Las pantallas «Pólizas de venta» y «Pólizas de compra» tenían 3
pestañas cada una (generación + terceros + concepto→cuenta), y las pestañas de concepto→cuenta (Ingresos 401 /
Cargos 115-601) **ya vivían también en «Asignación de cuentas»** (misma `TabIngresos`/`TabCargos`) → información
duplicada. Se centralizó **toda la asignación en «Asignación de cuentas»**, que ahora tiene: Ventas(401),
**Clientes**, Compras(115/601), **Proveedores**, Nómina, Cobros y pagos (Clientes/Proveedores movidos desde las
pantallas de pólizas; Ingresos/Cargos ya estaban). «Pólizas de venta» y «Pólizas de compra» quedan **solo con la
generación** (una póliza por factura), como pidió el usuario. UI-only: no se tocó el motor de pólizas ni datos.
TSC front=0.

**Submenú Pólizas aligerado (commit siguiente).** El usuario confirmó: se quitan del submenú Pólizas
«Todas las pólizas» (libro diario que repetía venta+compra) y «Pendientes». Submenú final: **Póliza manual ·
Pólizas de venta · Pólizas de compra**. Se removieron rutas + imports en `ErpPrivado`/`Layout` (salen del
bundle → más liviano); los componentes `PolizasLista.tsx`/`PolizasPendientes.tsx` se conservan en el repo por
si se re-necesitan (el diario también se ve por Balanza/Reportes). TSC front=0.

**CORRECCIÓN (mismo día) — lo hice al revés.** El usuario aclaró con capturas: NO quería quitar «Todas las
pólizas»; ese es el **menú consolidado original** (`PolizasLista`) donde **se integra TODO** (Ventas, Compras,
Cobros/Pagos, Nómina, Manuales, PPD/PUE + botones de generación + «Auto-asignar todo»). Lo que sí quería quitar
eran las pantallas **separadas** «Pólizas de venta» y «Pólizas de compra» (redundantes: su generación ya está en
el consolidado y su asignación en «Asignación de cuentas»). Corregido: submenú Pólizas final = **Póliza manual ·
Todas las pólizas**; se quitaron del menú+rutas «Pólizas de venta» y «Pólizas de compra» (los archivos quedan por
sus pestañas `TabIngresos/TabClientes/TabCargos/TabProveedores` que consume «Asignación de cuentas»). «Pendientes»
se deja fuera (no lo pidió de vuelta). TSC front=0. **Lección:** cuando dijo «quita los submenú de las pólizas de
compras y ventas» era literal (quitar venta/compra), no «Todas las pólizas»; debí confirmar con la captura antes.

**Veredicto honesto sobre la auto-descarga del SAT (el usuario pidió que sea derecho).** El usuario quiere el
32-D/CIF-CSF **oculto (headless), a un botón, que baje solo y se refresque cada domingo por la noche**. Mi
evaluación técnica sin adornos:
- La parte de **NEXO** (un botón, registrar como información general, cron dominical, guardar la evidencia) la
  **puedo construir bien y de forma confiable** — el motor ya existe.
- La parte de **arrancarle el documento al SAT de forma oculta y desatendida** es la difícil: exige **reproducir
  su login OAuth con e.firma (NIDP, firma de reto con la llave privada) del lado del servidor**, o correr un
  navegador headless que el SAT **bloquea a propósito** (la SPA sale en blanco bajo automatización). Es
  ingeniería inversa de un flujo **no documentado y adversarial**, que el SAT puede romper cuando quiera →
  **mantenimiento constante**. No puedo prometer honestamente que eso quede **oculto, desatendido y estable**.
- **Recomendación:** para ese requisito exacto (oculto + semanal + confiable, sobre todo si se va a *vender*),
  lo correcto es un **proveedor fiscal** (SatGo/Satws): ellos mantienen la conexión con el SAT y yo integro su
  API en el motor (botón + cron dominical + guardar en NEXO). No es falta de capacidad mía: es la arquitectura
  correcta para una dependencia externa que se defiende del scraping. Si aun así quiere, hago el **mejor
  esfuerzo gratis** (ingeniería inversa con 1 captura), pero sin garantía de que llegue a "oculto/desatendido".
- **Puntos 5 y 6** (crons de facturación; Anexo 20 / extractores banca / .bak CPQ) → diferidos hasta tener
  clientes reales (decisión del usuario).

**Autoevaluación de NEXO (a petición del usuario).** NEXO es un ERP **grande y real**, cerca de listo para
comercializar: CFDI 4.0, nómina completa (IMSS/IDSE, finiquitos), contabilidad con motor de pólizas cuadrado
en BD (balanza, estados financieros, NIF, cierre, DIOT, Anexo 24, cédulas), tesorería + conciliación,
inventarios, compras, POS, descarga masiva del SAT, activo fijo, checador biométrico, migración CONTPAQi/NomiPaq,
reportes Excel+PDF, multi-empresa y cifrado en bóveda. **Fortalezas:** cobertura amplia y un núcleo contable
sólido (cuadre garantizado por trigger). **Riesgos/pendientes reales:** (1) PAC aún en **sandbox** — el timbrado
real es un flip que decide el usuario; (2) **auto-descarga de cumplimiento** bloqueada por el SAT (proveedor
recomendado); (3) faltan los crons de cobro y algunos extractores. Veredicto: producto fuerte; la opinión del
SAT es **un borde de la industria**, no un reflejo de la calidad de NEXO.

---

## 2026-09-30 (cumplimiento / SatGo) — SatGo en vivo: contrato confirmado, hub «Servicios SAT» y decisión sobre el motor de XML

**Proveedor = SatGo, integrado de punta a punta.** Se corrigió el contrato real (Swagger + Postman, base
`https://api.sat-go.com`): auth 2 pasos `Createkey` (token del portal → **API Key permanente**) y
`POST /api/Auth/token?key=<API Key>` → JWT; consultas `GET /api/v2/Consultar/*` con `Authorization: Bearer <JWT>` +
header `RFC`; `Secret` (CIEC) sólo para `csf`/`oc`/`dec`/`informacionfiscal`; **`imssoc` y `ocpublico` van SOLO con
RFC** (sin CIEC). **Error que corrijo (documentado):** al principio `accessToken` mandaba `POST /api/Auth/token`
con body `{apiKey}` — era una **suposición mía, estaba mal**; el real es `?key=` / `token-json` (`tokens.access.value`).

**Prueba EN VIVO exitosa.** La consulta IMSS (`imssoc`) por RFC **funcionó de extremo a extremo** contra SatGo; el
`403` que salió era **cuota del plan Free** (`monthlyLimit:3, monthlyUsage:6`, "Límite mensual excedido"), no un
fallo de código. Se tradujo ese JSON a un mensaje legible (con la cuota) y el asistente dejó de saltar solo: ahora
«Descargar» carga directo por el motor y, si SatGo no puede (sin CIEC / cuota agotada), muestra el motivo y ofrece
el asistente como plan B detrás de un enlace. Conclusión: **para que el PDF se cargue directo (sin asistente) sólo
falta cuota (formalizar contrato) y, para SAT/CIF, la clave CIEC.**

**Reorganización por organismo (hub con pestañas, elegido por el usuario).** Se creó **«Servicios SAT»**
(`contabilidad/servicios-sat`) con pestañas **Opinión 32-D · CIF/CSF · Declaraciones · Información Fiscal · Validar
CFDI**; **IMSS** e **INFONAVIT** en su propia pantalla (menú SAT → IMSS → INFONAVIT; el path viejo
`opinion-cumplimiento` redirige). Se extrajo `PanelOpinion.tsx` (panel por-organismo reutilizable). Backend
company-scoped en `/satgo/consultas` (info-fiscal, declaraciones ZIP, validar-cfdi) gated contabilidad; la CIEC se
lee de la bóveda (SAT→CSF) y se suelta de memoria. **Declaraciones en cuadrícula año×mes** (clic en celda baja y
**descomprime** el ZIP con `extraerBinarios` de `zip-seguro`, una consulta por celda para cuidar cuota); **Info
Fiscal** en vista legible (encabezado + domicilio + secciones/tablas, toggle «Ver JSON»); **círculo de estado** en
32-D y CIF. `INEGI_TOKEN` nuevo `6a05…ab61` va en Render env (no en BD).

**DECISIÓN (punto 4 del usuario) — ¿el motor de descarga de XML de SatGo es mejor que el de NEXO? → NO. NEXO se
queda como fuente de verdad; NO se reemplaza.** Comparación con base en el código:
- **NEXO** usa el **WS OFICIAL de Descarga Masiva del SAT** (`cfdidescargamasiva*.clouda.sat.gob.mx`: Autenticación
  → SolicitaDescarga Emitidos/Recibidos → VerificaSolicitud → Descargar) con **e.firma (FIEL)**. Motor de grado
  producción: partición adaptativa (7→~10 h ante 5003), prioridades del §8 (recoger paquetes antes de pedir más;
  vencen a 72 h), dedupe por huella, **estado reanudable en BD**, paralelismo acotado al pool. Baja el universo
  COMPLETO de CFDI + metadatos + acuses, **sin costo por documento**.
- **SatGo** es un **intermediario** que a su vez consulta al SAT, **medido por cuota** (lo acabamos de ver: Free =
  3/mes en imssoc; los planes de pago rondan 2,000/**día**). Para un **respaldo** de años × miles de CFDI eso es
  caro, topado y dependiente de un tercero para tu backup legal.
- **Veredicto:** el respaldo de XML es la **fuente de verdad** de NEXO ([[respaldo-xml-fuente-verdad]]); enrutarlo
  por un tercero medido sería un **downgrade** (control, costo, propiedad del dato) y un reescribir para valor
  negativo. **SatGo se queda para lo que sí conviene: opiniones (32-D/CSF/IMSS), validación de CFDI, info fiscal y
  declaraciones** — trámites sin API oficial cómoda. El `fac` de SatGo podría ser, más adelante, una vista de
  conveniencia de "facturas recientes", **secundaria**, nunca el respaldo. **No se tocó el motor de XML.**

Commits (dev, rama gdmalmacen main): `f3438a2` (contrato+IMSS+Configurar), `f7c205d` (hub Servicios SAT),
`f739e6f` (mensaje de cuota + asistente plan B), `0940ee0` (cuadrícula declaraciones + Info Fiscal + círculo).

---

## 2026-10-05 (varios) — Depreciación (PDF), facturación por usuario, onboarding, y lote de 6 mejoras

**Onboarding de prueba (72 h) + facturación por usuario** (commits `783b60c`→`255f30c`): alta pública `/registro`
(contraseña temporal + reset; reloj arranca al entrar), **candado de timbrado** en prueba, pantalla de prueba
vencida, **bandeja de firmas/demos** en súper admin, **acceso oculto** `/login/dos`, y **Facturación** unificada
(una pantalla por usuario $750, sin paquetes; ambientes de prueba sin cobro: `RFCS_SIN_COBRO` = GHC/AABA/FAMC/EKU;
se eliminaron «Facturación y consumo» y «Compras prepago»). Ver [[onboarding-prueba-72h]], [[cobro-por-usuario-algoritmo]].

**Lote de 6 mejoras (2026-10-05):**
- **#1** PDF `docs/CODIGOS_DEPRECIACION_SAT.pdf` (generador `backend/scripts/generar-codigos-depreciacion.js`):
  códigos SAT (agrupadores 151-182), concepto, tasa anual y fundamento LISR 33-35 del módulo de activos fijos.
- **#7** (`ad1ab64`) Conciliación bancaria: contador **Banco x/X** (movimientos del estado conciliados/total) y
  **Cuenta x/X** (partidas del libro empatadas/total) a la derecha del selector.
- **#6a** (`a8e3ce8`) Respaldos: «Respaldo SAT (ZIP)» del súper admin pasa de fechas libres a **Año/Mes** (la
  «Respaldo de XML» del usuario ya las tenía; la descarga del SAT se deja con rango libre a propósito).
- **#6b** (`43a6e12`) Nómina: NEXO lleva **su consecutivo** de empleado en TODA alta/importación (manual, masiva XML,
  migración CONTPAQi); se ignora el número externo. La migración casa por **RFC** (único por empleado) en vez de por
  número; los recibos ligan por UUID, no se rompen.
- **#3** (`b29b635`) XML del SAT: el ícono de cancelado ya existía (estado_sat del Metadata); se agregó **re-verificar
  por el servicio fiscal** (consulta-cfdi) las cancelaciones posteriores y marcarlas — botón «Verificar cancelados»
  (consume cuota).
- **#4** (`098b978`) Vigencias de **CSD y e.firma**: `modules/vigencias` calcula días al vencimiento (parsea el .cer
  del CSD + `sat_credenciales`); el Layout avisa a **≤30** (modal por sesión), **≤15** (modal diario) y **BLOQUEA** a
  **≤5** o vencido (cubre el contenido; deja pasar XML del SAT y el modal del Emisor para cargar los nuevos).

**Pendiente del lote:** #2 (cambiar el motor de descarga de `E:\Obsidian\IVA.HTML` —proyecto APARTE— a SatGo:
día 1→fin de mes, limpiar XML el día 1, verificar cancelados) y #5 (investigación PLD/LFPIORPI + plan de integración).
Orden acordado: **NEXO (hecho) → IVA → PLD**.

---

## 2026-10-05 (súper admin + cumplimiento) — Borrado de empresa, conectores, comunicados diarios y respaldo de declaraciones

Segundo lote del día, sobre el súper admin y el hub de Cumplimiento fiscal.

**Borrado total de empresa — FK que faltaba.** «Eliminar empresa completa» reventaba con
`facturacion_mensual_company_id_fkey`: esa tabla es la ÚNICA que referencia `companies(id)` **sin ON DELETE
CASCADE** (a propósito: la factura de cobro no debe irse sola al limpiar datos). En el borrado TOTAL ahora se limpia
a mano antes del `DELETE FROM companies` (`admin-companies.routes.ts`, full-delete). Se verificó que es la única FK sin
cascada hacia companies. Así ya se pueden eliminar EKU9003173C9 y BEOA730829LJ0 desde la UI.

**Se quitó «Contratar un paquete» (prepago)** de Promoción y cobros (`AdminPromocion.tsx`): el cobro es por usuario y
vive en Facturación. La pantalla queda con Prueba de cortesía + Por cobrar.

**Renombres (sólo texto visible, rutas iguales):** «Paquetes de uso» → **«Respaldos»** (sidebar + `AdminPackages`,
ruta sigue `/admin/packages`). Se **quitó del sidebar** «Accesos por empresa» (`/admin/accesos`): cada cliente da de
alta a sus propios usuarios (la ruta queda sin enlace).

**Conector fiscal — tablero de conectores.** En `/admin/satgo` se agregó un panel con **SAT (SatGo)**, **Banco de
México** (tipo de cambio FIX/DOF, `BANXICO_TOKEN`) e **INEGI** (INPC, `INEGI_TOKEN`), cada uno con su estado y último
dato, "para tener en cuenta cualquier cambio". Nuevo `GET /admin/satgo/conectores` que agrega el estado leyendo
`exchange-rate.service` e `indicadores.service` (nunca rompe: cae a "sin dato").

**Comunicados/cumplimiento — a diario, no sólo domingos.** El `compliance-cron` corría SÓLO los lunes 04:00 UTC
(`0 4 * * 1`); por eso un domingo podía no refrescar. Pasó a **DIARIO 06:00 CDMX** (`0 6 * * *` con `timezone`
explícito). Sigue atado a `ENABLE_COMPLIANCE_CRON=true` (si ayer no corrió solo, lo más probable es que falte esa var
en Render). Textos "domingos" → "a diario" en los paneles.
- Botón **«Actualizar»** en Notificaciones del hub (`ServiciosSat`): nuevo `GET /satgo/consultas/buzon` como punto de
  integración del buzón (hoy regresa vacío + `conectado:false`; el canal por SatGo es Fase B).
- **Puntos de avance estilo Claude** al bajar la **CSF/32-D**: `PanelOpinion` ahora muestra 4 puntitos que rebotan
  mientras descarga (antes no había ni spinner).

**Declaraciones — se guardan y no se vuelven a bajar.** Nueva tabla `satgo_declaraciones_zip` (ZIP del año por
empresa, comprimido; migración `2026-10-05_...`). La cuadrícula se pinta al entrar desde el respaldo
(`GET /satgo/consultas/declaraciones/resumen`, SIN tocar SatGo); abrir una celda sirve del ZIP guardado. **Sólo** el
botón ↻ de un **año** vuelve a bajar de SatGo y **sustituye** el respaldo (`?forzar=1`). Antes cada vista regastaba
cuota y se perdía al recargar.

**Altas en ámbito de pruebas:** JESSICA LOPEZ GONZALEZ (`LOGJ9010071V0`) y DAVID ISLAS GUERRERO (`IAGD860819MP3`) se
agregaron a `RFCS_SIN_COBRO` y `RFCS_SIN_BLOQUEO`; EKU salió de `RFCS_SIN_COBRO` (se elimina). El alta de la empresa la
hace el usuario por `/registro` (no se crean cuentas en el Render en vivo desde aquí). Ver [[onboarding-prueba-72h]],
[[cobro-por-usuario-algoritmo]].

**Pendiente:** #2 IVA.HTML→SatGo (falta el **endpoint de descarga masiva de SatGo** —CIEC— que el motor actual no usa;
lo pasa el usuario del Swagger) y **#5 PLD/LFPIORPI** (el usuario pasará leyes/reglamentos/acuerdos). Verificación: `tsc
--noEmit` limpio en backend y frontend; el borrado en vivo y el timbrado real son decisión del usuario.

---

## 2026-10-05 (IVA + PLD) — Motor de IVA a SatGo (e.firma) y arranque del módulo PLD

**#2 IVA.HTML → SatGo (hecho; proyecto APARTE, no git, deploy hosting MX).** Se leyó el **Swagger público** de SatGo
(`api.sat-go.com/swagger/v2`): tiene descarga masiva. El usuario eligió **Camino A (e.firma)**. Reescrito el motor de
`E:\Obsidian\IVA.HTML`: nuevo `src/sat/satgo.js` (solicita→verifica→descarga, multipart con la e.firma, JWT por
`SATGO_API_KEY`), `download.js` (periodo **día 1 → fin de mes**, sólo vigentes), limpieza el **día 1** (`scheduler/tasks`),
`parser.js` al mes en curso. Doc `CAMBIO_SATGO.md`. El usuario despliega y prueba. Ver [[iva-html-satgo]].
*(De paso: recuperación del admin de IVA —se perdió la clave— vía reset del `admin` en su SQLite de Render
`/var/data/iva.db`; default `admin/Admin1234!` + cambio forzado. Se agregó reset por `ADMIN_RESET_PASSWORD`.)*

**#5 PLD / antilavado (LFPIORPI) — análisis + módulo v1.** Se leyeron los 3 PDF del usuario (Ley reforma 16-07-2025,
Reglas 2026, Reglamento). Análisis en `docs/PLD_LFPIORPI_ANALISIS.md`. Hallazgos: obligado = cada **cliente** con
Actividad Vulnerable (Art. 17), umbrales en **UMA** (identificación/aviso), **resguardo 10 años** (la reforma 2025 lo
subió de 5), **Aviso día 17** del mes siguiente por el **Portal SPPLD con e.firma** (no hay API).
**Módulo v1 (dev):** `modules/pld` (service `tablero()` cruza facturas timbradas 6 meses vs. umbral UMA → operaciones
por avisar / por identificar / clientes por acumulado / expedientes pendientes) + ruta `/pld` gated contabilidad +
página `pages/contabilidad/PLD.tsx` (Contabilidad→«PLD (antilavado)»): activar actividad+fracción+representante y
tablero de alertas. Migración `2026-10-05b_pld.sql` (`pld_config`+`pld_expediente`). Falta: captura del expediente
(Anexos 2/3) y **generar el XML** del Aviso. Ver [[pld-lfpiorpi]]. `tsc --noEmit` limpio en backend y frontend.

**Ajustes PLD + UI (mismo día):** el menú **PLD** se movió del submenú de Contabilidad al **sidebar, entre XML y
Mensajes** (`show('contabilidad')`). La página se rehízo en **3 pasos**: «Actividades vulnerables» (combo del Art. 17;
al elegir una se **desbloquean** los demás) → «Expediente» (expediente único por cliente: RFC/nombre/tipo, campos
Anexo 2/3 en `datos` JSONB, beneficiario controlador, marcar completo) → «Alertas» (el tablero). Los **4 puntitos de
avance** (`components/PuntosCargando`, extraído de PanelOpinion) se aplicaron también en **Notificaciones,
Declaraciones e Información Fiscal** del hub de Cumplimiento fiscal. Se quitó **«Prueba de cortesía»** (prueba gratis)
de «Promoción y cobros» (queda sólo «Por cobrar»): las pruebas van por el onboarding de 72 h. Las empresas de prueba
(BEOA730829LJ0 y la otra) se eliminan desde Súper Admin → Empresas (el full-delete ya funciona).

---

## 2026-10-05 (branding + UI) — Logo NEXO, textos del login y rediseño de Pólizas

- **Logo NEXO en todos lados** (commit `1c5ed7e`): se recortó el emblema plateado del arte de NEXO (de 770×1017 a
  256×256) y reemplazó `frontend/public/gdm-logo.png`. Como login, landing, registro, sidebar y el **favicon** leen ese
  mismo archivo vía `GdmLogo`, el cambio se propaga con un solo archivo. Se actualizó el alt a «GDM NEXO».
- **Login (imagen 3):** se quitó «GDM HIGH CONSULTING MÉXICO» del subtítulo (queda «Inicia sesión para continuar») y el
  pie pasó a «© AÑO GRUPO HCGM, S.A. DE C.V. · **GDM NEXO ERP®**».
- **Rediseño de Pólizas** (`PolizasLista.tsx`, commit `c1c2f10`): encabezado con ícono en badge + periodo a la derecha,
  **tarjetas de resumen** (pólizas, cargos del periodo, cuadre), **filtros tipo pastilla con punto de color y conteo**
  por tipo (venta=emerald, compra=sky, cobro/pago=violet, nómina=amber, manual=slate), barra de Generar/Asignar/Importar
  en tarjeta limpia de dos filas, y **renglones con acento de color a la izquierda** + badge de tipo + importe
  prominente + acciones que aparecen al pasar el mouse. Misma lógica (generar, auto-asignar, importar CPQ, diagnóstico,
  editar/previsualizar/borrar, doble clic para desplegar).

**Pendiente del batch de 7:** #1 notificaciones 6 meses (SatGo `comunicadosfiel`/`notificacionesfiel`), #2 foto frontal
del checador al expediente, #3 panel fiscal con cuadrícula (32-D/CIF/INFONAVIT), #5 **cambiar el motor de descarga de
NEXO a SatGo** (reversa de la Fase C; usa `SatWebService` solicita/verifica/descarga como el IVA) + unir las pestañas
recibidos/emitidos/calendario.

---

## 2026-10-05 (#5 motor) — Transporte de descarga masiva conmutable a SatGo

El usuario autorizó usar SatGo para la descarga de NEXO (acepta la cuota; de todas formas hay que contratarlo). Se hizo
**sin reescribir el motor**: sólo se cambió la capa de TRANSPORTE (las 4 llamadas al SAT).
- **`modules/sat-descarga/satgo-transport.ts`** (NUEVO): `autenticar/solicitar/verificar/descargar` con las MISMAS firmas
  que `soap.ts`, pero por **SatGo `SatWebService`** (`solicita`→`verifica`→`descarga`), con la **e.firma de la empresa en
  multipart** (Certificado/llavePrivada/Contrasena) + header RFC + JWT de `satgo.service.accessToken`. Mapea
  `CodEstatus` (5000/5003/5004/5005/5002) y `EstadoSolicitud` (1-6) → el motor no nota la diferencia.
- **`transporte.ts`** (NUEVO): elige SOAP (default, gratis) o SatGo según **`SAT_DESCARGA_VIA=satgo`**.
- **`descarga.service.ts`**: ahora importa de `./transporte` (antes `./soap`). **Todo lo demás igual**: partición
  (5003→parte a la mitad), reanudable, dedupe, bóveda (`indexarCfdi`→`cfdi_recibidos`), calendario, 72 h, metadatos.
- **Para activarlo:** poner `SAT_DESCARGA_VIA=satgo` en Render (NEXO ya tiene el API Key de SatGo del bootstrap). Sin la
  variable, sigue el WS oficial del SAT. **Reversible** sin redesplegar. `tsc` limpio.
- **#5 (UI) HECHO:** `XmlDelSat` unió **Emitidos/Recibidos/Calendario** en una pestaña **«Comprobantes»** con control
  interno (rutas conservadas); la lista de procesos (`XmlRecibidos`) trae un **resumen de chips** por estado. Quedan
  Descarga · Comprobantes · Respaldo.

**#1 Buzón real (notificaciones, 6 meses, nuevos/vistos).** `buzonNotificaciones` (satgo.consultas) ahora usa la
**e.firma** (`credencialUsable`, exportada de sat-descarga) para llamar a SatGo **`comunicadosfiel`** (títulos +
`esLeido`) y **`notificacionesfiel`** con `tipoNotificacion=pendientes` (nuevas) y `notificadas` (historial) — justo el
"distinguir nuevos de viejos / vistos de no vistos". Filtra ~6 meses, 3 llamadas en paralelo, timeout largo en el front.
La pestaña Notificaciones del hub ya pinta el `leido` (sobre rojo = sin leer, verde = leído). Untesteable aquí (e.firma
+ SatGo). Ver [[satgo-integracion]].

**#2 Foto frontal del checador → expediente (HECHO, solo frontend).** En `CheckadorEnrolar`, la **primera toma (de
frente)** del enrolamiento captura además un **JPEG** (cuadrado 320 px, como `FotoDelTrabajador`) y, al guardar, se
manda con `actualizarEmpleado(id, { foto })` (update parcial) al expediente — así no se toma otra foto aparte. El
enrolamiento sigue mandando sólo los descriptores; la foto es una imagen de expediente normal (consentida). Miniatura
«al expediente» en la UI. `nomina_empleados.foto` ya existía.

**#3 Hub de Cumplimiento fiscal unificado (HECHO; la cuadrícula se difiere).** El usuario pidió manejarlo sin
cuadrícula por ahora: en `ServiciosSat` se **incorporaron IMSS e INFONAVIT** como pestañas (reusan `PanelOpinion`
tipo IMSS/INFONAVIT), se **movió «Validar CFDI» al final**, y cada pestaña con información muestra **punto verde**
(opiniones por `cumplimiento_config.ultimo_estado`/activo; Declaraciones por el resumen guardado; Info Fiscal por la
caché) — el "mapa mental" de qué tiene la empresa. Se **retiró** del sidebar «Cumplimiento IMSS / INFONAVIT» y la
ruta `/contabilidad/cumplimiento-organismos` (+ compat imss/infonavit) **redirige** a `/contabilidad/servicios-sat`.
`CumplimientoOrganismos.tsx` queda sin uso. La **cuadrícula tipo declaraciones** para 32-D/etc. queda **pendiente**.

**→ Batch de 7 COMPLETO** (2026-10-05): #1 notificaciones 6 meses · #2 foto checador→expediente · #3 hub unificado ·
#4 rediseño Pólizas · #5 motor descarga→SatGo + Comprobantes unidos · #6 login · #7 logo NEXO. Todo en dev.

---

## 2026-10-05 (SatGo plan + varios) — Candado de plan, rename de catálogo y lista de pendientes

- **SatGo descarga — CANDADO DE PLAN.** Con `SAT_DESCARGA_VIA=satgo` el SAT (vía SatGo) devolvió **HTTP 403 "Este plan
  no tiene acceso a esta funcionalidad", featureCode `wssolicita`** (plan de pruebas, 5/mes). **La descarga masiva NO
  está en el plan contratado** — no es bug. Se agregó `satgo-transport.mensajeSatgo()` para mostrar un **texto claro**
  ("tu plan no incluye «wssolicita»…") en la lista de procesos en vez del JSON crudo. **Acción del usuario:**
  contratar/actualizar el plan de SatGo con descarga masiva, o quitar la bandera (WS oficial, gratis). Ver
  [[satgo-integracion]].
- **Rename:** «**catálogo semilla**» → «**catálogo definido por el SAT**» (sólo texto visible en `CatalogoCuentas`: la
  descripción y el botón «Arrancar con catálogo definido por el SAT»; el estado interno `busy='semilla'` y los
  comentarios quedan igual, patrón [[cpq-nombre-visible]]).
- **Pendientes documentados en `docs/PENDIENTES.md`** (lista viva), con lo nuevo que pidió el usuario:
  **tabla de impuestos SEMANAL (12 meses) y ANUAL** de nómina (hoy sólo MENSUAL) y **mejoramiento del Punto de Venta**;
  además: plan de SatGo, cuadrícula fiscal, PLD (expediente+XML), IVA deploy, producción.

---

## 2026-10-06 (Nómina) — Tablas del ISR por mes y por periodo, en pantalla

- **Contexto.** En **Nómina → Parámetros** sólo se veía la **tarifa MENSUAL** del Art. 96 (la que usa el motor,
  cotejada DOF en `2026-08-17h_tarifas_2026_dof.sql`). El usuario pidió «anexar las **tablas por mes**» (imagen de la
  tarifa mensual), tomándolas de `elcontribuyente.mx/tablas-isr/2026`, y dejar **registro en RAW y estructura para los
  siguientes años**. También cerraba el pendiente de **semanal/anual**.
- **Hallazgo.** Las 12 «tablas por mes» son las **acumuladas** de los pagos provisionales (no son `mensual × N`: traen
  el redondeo propio del SAT). Tres igualdades que el SAT respeta: **enero = mensual**, **febrero = bimestral**,
  **diciembre = anual**. La MENSUAL de la fuente coincide con la cotejada DOF del motor (su fila «enero»).
- **Decisión.** Las tablas son **referencia de consulta**, no cálculo (el motor sigue reteniendo con
  `nomina_tarifa_isr`). Por eso NO se tocó la BD ni el motor: se guardan **versionadas por año** en
  `backend/src/modules/nomina/tablas-isr.data.ts` (RAW estructurado; enero/febrero/diciembre se definen por
  referencia a mensual/bimestral/anual para no duplicar números) y se sirven en **`GET /nomina/tablas-isr/:anio`**
  (sólo lectura, lo ve quien tenga nómina). El **subsidio no se duplica** aquí: desde 2024 es un % de la UMA y vive en
  `nomina_subsidio`, visible arriba en la misma pantalla.
- **UI.** Tarjeta nueva en `NominaParametros.tsx` (`TablasPorPeriodo`): pastillas de colores
  (Por mes · Anual · Diaria · Semanal · Decenal · Quincenal · Bimestral) y, en «Por mes», segunda fila Ene–Dic.
  Misma tabla (límite inferior/superior, cuota fija, % excedente) que la tarjeta de la mensual. Cita la fuente.
- **Validación.** Script temporal cotejó las **19 tablas 2026** (12 meses + anual + 6 periódicas) contra: escalera
  (cada renglón empieza un centavo arriba del techo anterior), continuidad de la cuota (`cuota_sig ≈ cuota + base·%`,
  tolerancia por redondeo del SAT), % creciente, y las tres igualdades. **Todas pasan.** `tsc --noEmit` limpio en
  backend y frontend. Ver [[indicadores-fiscales]]. Todo en **dev**.
- **Cómo agregar un año.** Capturar `MESES_<año>` (12 acumuladas) + las sub-mensuales, agregar la entrada a
  `TABLAS_ISR` apuntando anual→mes 12, mensual→mes 1, bimestral→mes 2, y cotejar contra el DOF.
- **Uso de cada tabla (aclaración del usuario).** Las **periódicas** (diaria/semanal/…/mensual) son la **retención
  del ISR de sueldos y salarios (nómina)** —la mensual es la que usa el motor—. Las **12 por mes** (acumuladas) y la
  **anual** son para **pagos provisionales**: PF con actividad empresarial/profesional (**régimen 612**) y cualquier
  otro (**Art. 106 LISR**) + cálculo anual (**Art. 152**); NO son de nómina. Los textos de la pantalla ya lo dicen.
  (Posible siguiente paso, si se pide: alimentar con estas tablas el ISR PF 612 de **Cédulas fiscales**, hoy derivado.)

---

## 2026-10-06 (POS + Activo fijo) — Código de barras (Fase 0) y cédulas de depreciación/amortización

**1 · POS — Fase 0 del lector de código de barras.** El usuario eligió **USB para ambos** (lector e impresora). La
columna `products.barcode` ya existía (migración `2026-07-10_inventory_core.sql`) pero no se usaba: el alta/edición de
producto no la capturaba y la búsqueda no la incluía. Hecho (todo en dev):
- `Products.tsx`: campo **«Código de barras (Punto de Venta)»** en el modal; acepta el escaneo del lector (es un
  teclado) o la captura manual. Se envía en crear y editar.
- `products.service.ts` + `products.controller.ts`: persiste `barcode` en INSERT/UPDATE y lo **suma a la búsqueda**
  del catálogo (`name/sku/clave_sat/barcode`), con lo que el placeholder de `Inventory.tsx` queda real y el POS podrá
  buscar por él en la Fase 1. Sin cambio de esquema. `tsc` limpio.
- Falta **Fase 1** (escaneo en el POS) y **Fase 2** (impresora USB). Plan en `docs/POS_PLAN.md`.

**2 · Activo fijo — ClaveProdServ en la cédula + exports.** A partir del PDF `CODIGOS_DEPRECIACION_SAT.pdf` (que
resultó ser la MISMA tabla por agrupador que NEXO ya tiene), el usuario pidió ligar la **ClaveProdServ (código +
descripción del SAT)** de cada activo con el algoritmo y exportar las cédulas. Hecho:
- `products/clave-prodserv-index.ts`: nuevo **`descripcionDeClave(key)`** — lookup exacto por Map sobre el índice de
  52k claves del SAT.
- `activos-fijos.service.ts` → `listarActivos` ahora expone por activo: `clave_prod_serv`, `clave_prod_serv_desc`,
  `categoria_etiqueta`, `fundamento` (LISR), `tasa_pct`, `avance_pct`. **Dónde cae en el algoritmo** = la regla del
  agrupador (la clave NO rige la tasa; es información/monitoreo).
- `ActivoFijo.tsx` (Cédula): columna **«Clave SAT»** (código + descripción del SAT) y el **rubro + fundamento** bajo
  el concepto; botones **Excel** y **PDF**.
- `accounting/activos-export.service.ts` (NUEVO): `cedulaExcel` (2 hojas: Depreciación / Amortización) y `cedulaPdf`
  (dos secciones con subtotales), reusando `nomina/estilo-excel` y `utils/reporte-pdf`, con el encabezado de la casa.
  Rutas `GET /accounting/activos/cedula.xlsx` y `/cedula.pdf` (ANTES de `/activos/:id/cedula`). El export trae
  **siempre las dos cédulas** sin importar la pestaña. `api.descargarCedulaActivos('excel'|'pdf')`.
- Verificado: `tsc` limpio en back y front; smoke test de los builders (PDF `%PDF-`, XLSX `PK`). Todo en **dev**.

**3 · Continuación (mismo día): monitoreo, PDF de referencia y POS Fase 1.**
- **Monitoreo en la cédula.** Columna **«% avance»** (barra, de `avance_pct`) y **panel** arriba: en curso · por
  agotarse (≥90%) · totalmente depreciados/amortizados · pendiente por depreciar/amortizar (`ActivoFijo.tsx`).
- **PDF de referencia actualizado.** Se regeneró `CODIGOS_DEPRECIACION_SAT.pdf` **desde `depreciacion.data.ts`** (30
  reglas) + Chrome headless, con una **sección nueva de ClaveProdServ** (código + descripción SAT + cómo enruta a la
  cuenta → agrupador → regla; la clave NO fija la tasa) y nota de exports/avance. Entregado al usuario para integrar.
- **POS — Fase 1 (escaneo) HECHA.** Backend `GET /pos/scan?code=` (pos.routes) = match EXACTO por `barcode` o
  `UPPER(sku)`. Front `PointOfSale.tsx`: listener global de teclado por **ráfaga + Enter** (si pasan >80 ms entre
  teclas se reinicia → escribir a mano NO dispara; el lector teclea <20 ms), `onScan` → `addToCart` + **bip**
  (WebAudio) + **destello verde** de la línea; si no existe, avisa «dar de alta». Aviso «Escáner activo» junto al
  buscador. `api.scanPos`. **Falta Fase 2** (impresora USB). `tsc` limpio back+front. Todo en **dev**.

---

## 2026-10-06 (Despliegue) — NEXO en vivo en hcgm.com.mx/erp

**Qué se hizo.** Se publicó **GDM NEXO** en `https://hcgm.com.mx/erp/`, reemplazando la vieja app de **GDM
Facturación** que estaba ahí. Flujo: `npm run build:hosting` (frontend estático, base `/erp/`, API →
`gdm-almacen-backend`) → ZIP a `public_html/erp` (cPanel). El código ya era NEXO (landing acordeón "Todo lo que hace
NEXO" sin planes de timbrado, login "GDM NEXO / GDM NEXO ERP®") — **no hubo cambios de código de UI**, sólo compilar y
subir. Se corrigió el default del backend en `build-hosting.mjs` (`gdmfac-backend` → `gdm-almacen-backend`) y el nombre
del ZIP (`nexo-erp-hosting.zip`).

**Rename del sitio.** En el `index.html` de hcgm.com.mx, el menú Herramientas: «🧾 Facturación electrónica» → «🧾 NEXO»
(el enlace ya apuntaba a `/erp/`).

**Dos tropiezos y su arreglo:**
1. **Login «Login error».** No era contraseña: era **CORS**. El backend `gdm-almacen-backend` tenía
   `CORS_ORIGIN=https://gdm-almacen-frontend.onrender.com` sin `hcgm.com.mx`. Preflight confirmó: desde hcgm.com.mx NO
   devolvía `access-control-allow-origin`. **Fix:** `CORS_ORIGIN` += `https://hcgm.com.mx,https://www.hcgm.com.mx` en
   Render (Environment) y también en `render.yaml` (permanente). Tras redeploy, login OK.
2. **No entraba al super admin.** El admin no existía/clave distinta en esa base. Se corrió en el **Web Shell de
   Render** `node scripts/admin-total.js admin@gdmalmacen.mx 'Nexo2026Admin'` → quedó **SUPER_ADMIN + ADMIN_ALL**,
   desbloqueado, con acceso a las **5 empresas** reales (GHC, EKU «GDM NEXO DEMO», AABA, BEOA, FAMC). La base NO está
   vacía. Hay que **entrar con sesión nueva** (incógnito) porque el rol viaja en el token.

**Estado.** NEXO vivo y operando en `/erp/`. El usuario trata gdm-almacen `main` como **producción**; el ambiente de
timbrado PRUEBAS/REAL es **por empresa** (Súper Admin, `timbrado_ambiente`). Guía y **flujo de cambios** (push →
Render; `build:hosting` + re-subir → /erp) en `docs/DESPLIEGUE_HCGM_ERP.md`.

---

## 2026-10-06 (PLD) — Expediente Único completo (Anexo 2/3 + Beneficiario Controlador)

**Contexto.** El módulo PLD v1 ya tenía config por empresa + tablero de alertas, pero el expediente de cliente era
básico (pocos campos, beneficiario como un solo texto, `completo` manual). El usuario pidió el **expediente completo**.

**Hecho (todo en dev):**
- **Backend `pld.service.ts`:** catálogo `CATALOGO_EXPEDIENTE` (fuente única) con los campos del **Anexo 3 (PF)** y
  **Anexo 2 (PM)** agrupados (Identificación, Domicilio, Documento de identidad, Representante legal), marcando los
  **requeridos**; `CAMPOS_BENEFICIARIO` para cada **Beneficiario Controlador** (nombre, RFC, CURP, fecha nac.,
  nacionalidad, tipo de control, %). Helper `completitud(tipo, datos)` → requeridos/llenos/faltan. `guardarExpediente`
  ahora **deriva `completo`** = todos los requeridos llenos **y** `docs_en_resguardo` (confirmación de copias en
  resguardo 10 años), y guarda el resumen del BC en `beneficiario_controlador`. `listarExpedientes` ya devuelve `datos`
  (para editar). Ruta nueva `GET /pld/campos-expediente`.
- **Frontend `PLD.tsx` (PanelExpediente):** formulario que se **renderiza del catálogo** por tipo de persona, agrupado;
  sub-formularios de **Beneficiario(s) Controlador(es)** (agregar/quitar varios); **barra de completitud** (`llenos/
  requeridos`), lista de **faltantes**, y casilla «documentos en resguardo». Insignia Completo/Faltan N en vivo.
- **Sin migración** (se reusa `pld_expediente.datos JSONB` + `beneficiario_controlador`). `tsc` limpio back+front;
  lógica de completitud verificada por inspección (el runtime pide env completo).

**Aviso (borrador XML) HECHO (mismo día).** El usuario pidió resolverlo con la documentación que subió. Extrayendo los
3 PDFs (`E:\Banco\`) se confirmó: la Ley **Art. 24** y las **Reglas** marcan el CONTENIDO del Aviso (sujeto obligado ·
cliente/usuario + beneficiario controlador + actividad · descripción de la operación: fecha, monto, moneda, instrumento
monetario), pero el **XSD/formato OFICIAL** es el que "expide la UIF en el DOF POR ACTIVIDAD" (Anexos tipo 5-B/10/12-A
de la «Resolución de formatos oficiales») — NO está en esos PDFs — y la **clave de sujeto obligado** la da el padrón.
Con eso se construyó `pld-aviso.service.ts` (`generarAvisoXml`): **borrador XML** con el contenido del Art. 24 +
**esquema general del SPPLD** (archivo→informe→sujeto_obligado→aviso→persona_aviso→detalle_operaciones), desde config +
facturas del mes que rebasan el umbral + expediente. Rutas `GET /pld/aviso/resumen` y `/aviso.xml`; pestaña **«Aviso»**
(periodo = mes anterior, resumen, descargar, disclaimer). `tsc` limpio. **Es BORRADOR**: `CLAVE_ACTIVIDAD` e instrumento
monetario son referenciales → validar/ajustar contra el formato oficial del DOF de la actividad y la clave de padrón,
en el Portal; la presentación la hace el usuario con e.firma (día 17). Todo en **dev**.

**IVA.HTML → desplegar:** el código ya está listo (motor SatGo, lee `SATGO_API_KEY`, ver `CAMBIO_SATGO.md`). Falta la
acción del usuario en SU hosting: poner `SATGO_API_KEY` + reiniciar (Claude no tiene acceso a ese hosting).

---

## 2026-10-06 (IVA — llave SatGo + plan comercial) — Dónde vive la API Key y arranque de la comercialización de IVA.HTML

**Contexto.** Al ir a poner la `SATGO_API_KEY` en el hosting de IVA (estaba mal, con el literal `"satgo"`), el usuario
preguntó **cuál de las variables de entorno de NEXO (`gdm-almacen-backend`) es la API Key** para copiarla.

**Hallazgo (verificado en el código).** **NEXO no guarda la API Key en una variable de entorno.** `satgo.service.ts`
la guarda **cifrada en la base de datos** (bóveda protegida por `SAT_VAULT_KEY`); se creó una sola vez desde la
pantalla de SatGo de NEXO (paso `CreateKey`) o por bootstrap de `SATGO_PORTAL_TOKEN`. En el env sólo están
`SATGO_BASE_URL` (la URL `https://api.sat-go.com`, **no** la llave) y `SAT_VAULT_KEY` (la llave que **cifra** la API Key,
tampoco es la de SatGo). Por orden alfabético se confirmó que **ni `SATGO_API_KEY` ni `SATGO_PORTAL_TOKEN` están** en ese
backend. **Conclusión:** no hay nada que copiar desde el env de NEXO. Para IVA, la **fuente de verdad** es el **portal de
SatGo** (`web.sat-go.com` → API Key de la cuenta) o poner en IVA el **`SATGO_PORTAL_TOKEN`** y dejar que IVA haga
`CreateKey` solo (`src/sat/satgo.js` ya lo soporta). Esto quedó documentado en `IVA.HTML/CAMBIO_SATGO.md` y en la
memoria [[iva-html-satgo]].

**Decisión nueva — comercializar IVA.HTML.** En vez de dejar IVA como herramienta interna, se buscará venderla:
**pantalla emergente** (modal) que obliga al usuario a **grabar sus datos** (nombre, RFC, correo, teléfono, empresa) al
primer uso, y monetización por **consultas** (cada descarga/cálculo de IVA del mes = 1 consulta, prepago/paquetes) y por
**exportación a Excel** (el detalle CFDI + IVA cobrado/pagado por tipo I-PUE/I-PPD/P/E se cobra o requiere paquete). El
registro de datos sirve también como CRM ligero. El CFDI del servicio lo emite NEXO. Plan detallado en
`IVA.HTML/COMERCIALIZACION_IVA.md` y en `PENDIENTES.md`. **Es sólo plan; nada codificado aún.**

**Baseline de modificaciones acumuladas (2026-10-06):** desde la publicación en hcgm.com.mx/erp se van acumulando los
cambios; la tarea `actualizar-hcgm-erp` recuerda (~cada 4 días/100 h) re-publicar el frontend a `/erp` con
`build:hosting`. Hoy **no se tocó código** (sólo diagnóstico + documentación), así que no hay nada que re-publicar por
esta sesión.

---

## 2026-10-07 (Cumplimiento) — Panel fiscal: expediente de cumplimiento de un vistazo

**Contexto.** El usuario pidió, sobre la tarjeta «Tu empresa» del Dashboard (imagen 1), colocar «Panel fiscal» y que de
ahí se **despliegue** una pantalla (imagen 2) con **todas las características que ya tenemos en Cumplimiento fiscal y las
condiciones de actualización**; para **INFONAVIT** dejar la **opción de configuración** (su obtención se explorará). Pasó
el doc `GDM_NEXO_Dashboard_Multiempresa.md` con la paleta y la información técnica, pidiendo **respetar las dos imágenes**.

**Hecho (dev, todo front; sin migración, sin tocar backend).**
- **`pages/contabilidad/PanelFiscal.tsx` (NUEVO)** + ruta `contabilidad/panel-fiscal`: **encabezado claro** (título
  «Panel fiscal» + tarjeta de empresa, como la imagen 1) y **tablero oscuro** con la **paleta NEXO** del doc
  (`#0B1220` fondo, `#111D30` paneles, `#15243A` secundario, `#244A78` acento, estados verde `#62D6A4`/ámbar `#F4C56B`/
  rojo `#E56B6F`, texto `#F3F6FB`/`#8FA1BA`).
  - **DOCUMENTOS PERMANENTES:** 32-D/Opinión SAT, CIF, Opinión IMSS, Opinión INFONAVIT — estado **vigente** (del
    histórico más reciente), fecha, y **condición de actualización** (automática diaria / manual, de `cumpl-config`).
  - **DOCUMENTOS ANUALES / HISTÓRICO:** pestañas de ejercicio (2026→, con «+ años anteriores» hasta 2018) y tabla con
    **Declaraciones** (conteo por año del respaldo), **Notificaciones** e **Información fiscal** (se leen de caché; son
    consultas en vivo con e.firma/CIEC desde su pestaña).
  - **No duplica motores:** reusa los MISMOS endpoints y claves de caché del hub (`['opinion-hist',tipo]`,
    `['cumpl-config']`, `['cumpl-dec-resumen']`, `['buzon-notif']`, `['cumpl-info-fiscal']`). Cada tarjeta/fila entra al
    hub en su pestaña.
- **Deep-link por `?tab=` en el hub** (`ServiciosSat.tsx`): la pestaña inicial se toma de la URL (validada contra TABS),
  para que el Panel fiscal abra directo 32-D/CIF/IMSS/INFONAVIT/Notificaciones/Declaraciones/Info fiscal.
- **Entrada desde «Tu empresa» en el Dashboard** (`Dashboard.tsx`): botón **«Panel fiscal»** (gated por acceso a
  contabilidad) que navega a la pantalla; también entrada en el **menú** de Contabilidad (junto a Cumplimiento fiscal).
- **INFONAVIT con «Configurar»** (`PanelOpinion.tsx`): antes estaba oculto para INFONAVIT; ahora se muestra para todas, y
  el texto del modal aclara que INFONAVIT es **captura manual por ahora** y la config queda lista para cuando se
  automatice. (Decisión del usuario: «deja la opción de configuración… en estos días exploramos cómo obtenerla».)
- **Fechas** en **DD/MM/AAAA** (`aTextoMx`, convención del proyecto) en vez del «06 Oct 2026» del mockup.

**Verificación:** `tsc --noEmit` limpio y `vite build` OK (2427 módulos). No se probó autenticado (vive tras login contra
el backend de producción); se mandó al usuario una **vista estática fiel** para confirmar que respeta las dos imágenes.
Para verlo en vivo: desplegar (push a `main` actualiza el backend/gdm-almacen-frontend; para hcgm.com.mx/erp, `build:hosting`
+ re-subir). Ver [[panel-fiscal]].

---

## 2026-10-07 (Cumplimiento) — Panel fiscal Fase 1: acceso por empresa, modales y consolidación del hub

**Contexto.** El usuario, con multiempresa en mente, pidió: (a) que el acceso al Panel fiscal **NO** sea un botón suelto,
sino que vaya **por tarjeta de empresa** (para no dejar accesos regados si agrega RFCs); (b) empezar a **consolidar**
`Contabilidad → Reportes → Cumplimiento fiscal` dentro del Panel fiscal con **ventanas emergentes** (abrir → actualizar →
cargar info → cerrar) e ir **quitando** las pestañas del hub; (c) recordó que las tarjetas de opinión se **actualizan los
lunes 01:50** para estar frescas a primera hora. Decidió: arrancar Fase 1, y **eliminar el hub al final** (documentado).

**Hecho (dev).**
- **Acceso por empresa** (`Dashboard.tsx`): el acceso «Panel fiscal →» baja al **pie de cada tarjeta** de empresa (debajo
  de «Activa»), con el estado a la izquierda; se quitó el botón de la cabecera. `cambiarEmpresa(id, destino?)`: en una
  empresa no activa, cambia a ella y abre su panel.
- **Fase 1 — opiniones en modal** (`PanelFiscal.tsx`): las tarjetas 32-D/CIF/IMSS/INFONAVIT abren un **modal** que reusa
  `PanelOpinion` (Descargar/Configurar/Registrar/histórico/asistentes). Al actuar, el panel se **refresca solo** (comparten
  las claves `['opinion-hist',tipo]` y `['cumpl-config']`). La condición de actualización muestra **«Automática · lunes
  01:50»**.
- **Horario del refresco** (`compliance-cron.ts`): el barrido pasó de **diario 06:00** a **semanal lunes 01:50 CDMX**
  (`50 1 * * 1`), para que las tarjetas estén frescas el lunes temprano. Textos de «Configurar» (`PanelOpinion.tsx`)
  alineados a «los lunes 01:50». Trade-off anotado en el job (si el server reinicia a esa hora, se pierde ese barrido; el
  botón «Actualizar» del modal lo resuelve a mano).
- **Hub recortado** (`ServiciosSat.tsx`): se **quitaron** las pestañas de opiniones (SAT/CSF/IMSS/INFONAVIT) —ya viven en
  el Panel fiscal—; el hub conserva por ahora Notificaciones / Declaraciones / Información fiscal / Validar CFDI, y su
  subtítulo apunta al Panel fiscal para las opiniones. **Plan: el hub se eliminará por completo** cuando migren esas 4
  (fases 2–4): (2) Declaraciones, (3) Notificaciones + Info fiscal, (4) Validar CFDI + quitar ruta/menú.

**Verificación:** `tsc` (front+back) y `vite build` en verde. No probado autenticado (producción). Ver [[panel-fiscal]].

---

## 2026-10-07 (Cumplimiento) — Hub Cumplimiento fiscal ELIMINADO: todo en el Panel fiscal (modales + Salir)

**Contexto.** El usuario pidió: (a) un botón **Salir** en el Panel fiscal; (b) convertir **Declaraciones**,
**Notificaciones** e **Información fiscal** en **ventanas emergentes** (clic en la fila → misma pantalla en modal, con
botón Salir); (c) **«el hecho es eliminar por completo el menú de Cumplimiento fiscal»**.

**Hecho (dev) — fases 2/3/4 de la consolidación, de un jalón.**
- **Paneles extraídos** a `frontend/src/pages/contabilidad/CumplimientoPaneles.tsx` (NUEVO): `PanelNotificaciones`,
  `PanelDeclaraciones`, `PanelInfoFiscal`, `PanelValidarCfdi` (+ helpers) salieron del hub y se **exportan** para reusarse
  en modales. Sin cambios de lógica (mismos endpoints/caché).
- **Hub eliminado:** se **borró** `ServiciosSat.tsx`; se quitó del **menú** (`Layout.tsx`) la entrada «Cumplimiento
  fiscal»; en `ErpPrivado.tsx` la ruta `contabilidad/servicios-sat` y las viejas `cumplimiento-*`/`opinion-cumplimiento`
  **redirigen** a `contabilidad/panel-fiscal` (no rompen marcadores).
- **Panel fiscal** (`PanelFiscal.tsx`): las **filas** del histórico (Declaraciones/Notificaciones/Información fiscal)
  abren su **modal** (reusa los paneles); se agregó un botón **«Validar un CFDI»** (modal de Validar CFDI). Botón
  **«Salir»** arriba (→ `/dashboard`) y **«Salir»** en cada modal (opiniones y consultas). Al cerrar, las filas ya
  reflejan lo consultado (comparten caché).

**Resultado:** TODO el cumplimiento vive en el **Panel fiscal** (opiniones + Notificaciones/Declaraciones/Info fiscal/
Validar CFDI en modales). El menú «Cumplimiento fiscal» ya no existe. `tsc` + `vite build` en verde. Ver [[panel-fiscal]].

---

## 2026-10-07 (Panel fiscal) — 3 ajustes: XML en Validar CFDI, info fiscal guardada, X de salir

- **Validar CFDI (modal):** botón **«Cargar XML del CFDI»** que lee el XML y **rellena los 5 campos** (re/rr/tt/id/fe);
  el usuario sólo da clic en Validar. Parser tolerante a prefijos (`getElementsByTagNameNS('*', …)`): RFC emisor/receptor,
  Total, UUID (del TimbreFiscalDigital) y últimos 8 del Sello. `datosDeCfdi` en `CumplimientoPaneles.tsx`.
- **Información fiscal (modal):** ahora se **GUARDA** (antes vivía sólo en memoria). Migración
  `2026-10-07_sat_info_fiscal.sql` (tabla `sat_info_fiscal`: company_id / data JSONB / actualizado_at). Backend
  (`satgo.consultas`): `GET /satgo/consultas/info-fiscal` devuelve **lo guardado** (sin tocar SatGo) y
  `POST /info-fiscal/refrescar` re-consulta (CIEC), guarda y devuelve. `PanelInfoFiscal` presenta lo guardado + «Actualizada:
  fecha»; **«Actualizar»** re-consulta a clic. La fila del histórico muestra «Guardada» + fecha. `api.satgoInfoFiscalRefrescar`.
- **Panel fiscal:** **X de salir** (→ `/dashboard`) en la **esquina superior derecha del tablero oscuro**; se quitó el
  botón «Salir» claro de arriba (lo reemplaza la X). Los modales ya traían su «Salir».
- Verificación: `tsc` (front+back) + `vite build` verdes. **OJO:** el push aplica la migración `sat_info_fiscal` en el
  backend. Ver [[panel-fiscal]].

---

## 2026-10-13 (contabilidad) — "Pago de compras": cancelar el pasivo de PUE **y** PPD, con guarda anti-doble contra el REP

**Contexto.** En Pólizas, la pestaña **PPD/PUE** mostraba los recibidos para, con doble clic, pagar los PUE. El usuario
pidió: (a) **renombrarla y darle color**; (b) que **al generar el pago se cancele el pasivo** con el asiento *Cargo
Proveedor (total) + Cargo IVA acreditable (pagado) / Abono Bancos (total) + Abono IVA por acreditar*.

**Hecho.**
- **Pestaña renombrada a «Pago de compras»** + color **teal** (badge/acento/punto en `COLOR_CAT['ppdpue']`,
  `PolizasLista.tsx`). Sigue sin conteo (no es un origen de póliza, es la vista de recibidos).
- **El pago ahora también cancela PPD.** `generarPagoPue` (mal llamado, ya sirve PUE y PPD) dejó de rechazar PPD; su
  asiento era **exactamente** el que pidió el usuario. El panel del asiento (`TablaComprobantesSat.tsx`) se abre para
  cualquier **recibido con compra sin pagar** (antes sólo `esPue`), con nota para PPD de usarlo **sólo si el proveedor
  no envió el complemento (REP)**.

**ERROR / aprendizaje #1 — asumí que faltaba código.** "No haces la cancelación" lo leí como *falta implementar*, pero
la cancelación **ya existía** para PUE (`generarPagoPue`) y para PPD por su complemento REP (`generarCobrosPagosDelMes`).
**Lección:** antes de construir, verificar qué ya hace el sistema; el trabajo real era **extender** (PPD manual) y
**cerrar un punto ciego**, no reescribir.

**ERROR / aprendizaje #2 — trampa de doble conteo PPD↔REP (lo importante).** El pago por **complemento REP** se guarda
con `origen_uuid = UUID del complemento`, **no** el de la factura, y sus partidas llevan `uuid_cfdi = UUID del
complemento`. Por eso `asientoPorUuid.yaPagada` (que mira las partidas del *uuid de la factura*) **no veía** el pago por
REP de un PPD: habría ofrecido pagarlo **otra vez** a mano → **doble cancelación del pasivo**. **Solución (en ambas
direcciones):**
  - Nuevo `docsRelacionadosDeXml(xml)` (lee `Pago/DoctoRelacionado@IdDocumento`) + `pagadaPorComplemento(company, uuid)`:
    liga REP↔factura por el documento relacionado y checa si el REP ya tiene póliza.
  - `generarPagoPue` (PPD): rechaza si `pagadaPorComplemento` (ya se pagó por REP) o si la factura ya trae
    `pagado_mov_id` (conciliación).
  - `generarCobrosPagosDelMes` (pagos): **omite** el REP cuyas facturas ya tienen pago manual `PAGOPUE:<uuid>`.
  - `asientoPorUuid`: `yaPagada` ahora también es verdadero por `pagadaPorComplemento` (PPD-I recibido), y devuelve
    `esRecibido` para que el panel no aparezca en emitidos.
  **Lección:** abrir un **segundo camino** para cancelar un pasivo obliga a cerrar el punto ciego en **las dos
  direcciones** (manual→REP y REP→manual); un UNIQUE por `origen_uuid` no basta cuando los dos caminos usan llaves
  distintas.

**Otros tropiezos del día (para no repetir).** (i) PDF del plan de negocios con **16 páginas fantasma**: un texto al pie
en `y=806` caía bajo el margen inferior de pdfkit y disparaba paginación — se arregla con `doc.page.margins.bottom = 0`
antes del pie (no basta `lineBreak:false`). (ii) Documenté el **timbre como plano** (2000/$2.00) cuando el modelo vivo es
**escalado** (1000 + 500/usuario, extra $1.30 + $0.20/usuario): verificar contra `facturacion-usuarios.service.ts`, no de
memoria. (iii) `extraModules` TS *unknown*: el optional chaining no estrecha tipo; normalizar con `rawExtra:any[]` →
`Array.from(new Set(...map(String)))`. (iv) **Dirección emitidos/recibidos**: `cfdi_recibidos` guarda **ambos**
(`direccion`); el modo Proveedor de conciliación no filtraba `='recibidos'` y podía listar emitidos — mismo cuidado aquí.

**Resultado.** `tsc` backend+frontend en verde. Cambios sólo de código (sin migración). Front tocado ⇒ regenerar ZIP
`build:hosting` para hcgm.com.mx/erp. Ver [[contabilidad-motor-polizas]] y [[conciliacion-bancaria]].

---

## 2026-10-14 (IVA.HTML) — Comercialización: CRM + créditos prepago + bitácora/pagos

**Contexto.** El usuario pidió «construir datos» de la comercialización de IVA.HTML: **registro/CRM + créditos + export
Excel**. La v1 (2026-10-07) ya tenía autoregistro con 2 pruebas → bloqueo → anualidad $500+IVA y el export a Excel
(adm-zip). Faltaba el **CRM** (teléfono/empresa/cómo nos conoció + consentimiento LFPDPPP) y el modelo de **créditos
prepago**.

**Hecho (IVA.HTML, Node/Express + better-sqlite3 — NO es git, se despliega aparte).**
- **Datos (`src/db/database.js`):** columnas CRM en `usuarios` (`telefono`, `empresa`, `como_conocio`, `aviso_at`,
  `aviso_version`) + 3 tablas nuevas: `creditos_mov` (libro: el saldo = Σ delta, nunca un número suelto), `uso`
  (bitácora CONSULTA/EXPORT con la vía) y `pagos` (abonos que acreditan créditos). Migración idempotente (ALTER … ADD
  COLUMN / CREATE TABLE IF NOT EXISTS).
- **Acceso unificado (`estadoAcceso`):** orden cliente GDM · anualidad vigente · prueba con consultas · **créditos
  prepago** · bloqueo. Los créditos sirven aun con la prueba agotada / anualidad vencida / bloqueo. `consumir(id,tipo)`
  cobra según la vía (prueba = baja 1; créditos = −1; cliente/activo = gratis) y registra la bitácora. 1 crédito = 1
  CONSULTA; el **export NO vuelve a cobrar** (el mes ya se pagó al consultarlo).
- **Registro (`auth.js` + `registro.html`):** captura teléfono/empresa/cómo-nos-conoció + **casilla obligatoria de
  Aviso de Privacidad** (nuevo `public/aviso-privacidad.html`). Guarda el sello de aceptación.
- **Admin (`admin.js` + `views/admin/dashboard.html`):** columna de **créditos** + botón **«+ Créditos»** (acredita un
  paquete tras el pago manual → `acreditarPago`), **«Exportar leads (CSV)»** (`GET /admin/leads.csv`), y teléfono/empresa
  en la tabla. `GET /admin/api/usuarios/:id/detalle` (saldo+uso+pagos).
- **Validado:** `node --check` en los 4 archivos + prueba de punta a punta (alta → 2 pruebas → bloqueo → acreditar 3
  créditos → consumir → saldo 2) en una transacción con **rollback** (BD intacta).

**ERROR / aprendizaje.** Al principio iba a tratar «construir datos» como si no existiera nada; la v1 ya tenía la mitad.
**Lección:** leer el estado real (BD + rutas) antes de diseñar; lo que faltaba era CRM + créditos, no rehacer el alta.

## 2026-10-14 (súper admin) — «Emisor de facturas»: emisoras + predeterminada + SMTP + depósito

**Contexto.** El usuario pidió en el súper admin: (a) datos del **emisor** (GRUPO HCGM) para facturar a usuarios,
(b) **más de una** empresa emisora, (c) un **menú** para configurar el correo (SMTP de facturas@hcgm.com.mx) y
(d) un panel para los **datos del depósito**.

**ERROR / aprendizaje (evitado a tiempo).** Casi dupliqué el concepto con una columna nueva `es_emisor_plataforma`.
Al revisar, la marca de emisora **ya existía** desde ayer: `companies.es_emisor_cobro` + `empresa_cobro_id` (routing por
cliente), migración `2026-10-13d`, con GHC ya marcada y un `GET /admin/companies/emisores`. **Lección:** grep del
concepto antes de crear columnas; se CONSTRUYE encima, no se duplica. Reescribí todo para usar `es_emisor_cobro`.

**Hecho.**
- **Migración `2026-10-14_emisores_deposito.sql`:** SOLO agrega `emisor_predeterminado` (la emisora por defecto cuando el
  cliente no trae `empresa_cobro_id`; índice único parcial = una sola predeterminada) + `deposito_*` (banco, titular,
  CLABE, cuenta, referencia, notas). Arranque idempotente: deja a GHC como predeterminada si no hay otra. El SMTP por
  emisora ya existía (`2026-07-22`).
- **Backend `admin-emisores.routes.ts`** (montado en `/admin/emisores`, gated súper admin): `GET /` (emisoras +
  candidatas + RFC del env), `POST /:id` (marca emisora / predeterminada; una sola predeterminada), `PUT /:id/smtp`
  (reusa `encryptPass`/`invalidateSMTPCache` del mailer), `POST /:id/smtp/test` (`sendTestMail`), `PUT /:id/deposito`
  (valida CLABE 18).
- **`issue-invoice.getPlatformCompany`:** ahora resuelve la emisora por **BD** (predeterminada → cualquier
  `es_emisor_cobro`) y deja `PLATFORM_COMPANY_RFC` sólo como respaldo (antes era la ÚNICA vía).
- **Frontend `AdminEmisores.tsx`** (ruta `admin/emisores` + NavItem «Emisor de facturas» en el sidebar súper admin):
  3 pestañas en pastillas de color — **Emisoras** (marcar emisora + estrella de predeterminada, con estado de CSD/SMTP),
  **Correo (SMTP)** por emisora (+ enviar prueba) y **Depósito** por emisora. `api.ts`: getEmisores/setEmisor/
  setEmisorSmtp/testEmisorSmtp/setEmisorDeposito. La captura fiscal y el CSD del emisor siguen en **Empresas**; el
  routing por cliente, en la ficha de empresa (`empresa_cobro_id`).

**Resultado.** `tsc` backend+frontend en verde. **OJO:** el push aplica la migración `2026-10-14_emisores_deposito`.
Front tocado ⇒ regenerar ZIP `build:hosting` para hcgm.com.mx/erp. Ver [[cobro-por-usuario-algoritmo]],
[[paquetes-uso-y-landing-nexo]], [[iva-html-satgo]].

---

## 2026-10-14 (contabilidad) — Importar respaldo: migración desde Contalink (CTLK), catálogo + pólizas

**Contexto.** Un cliente (DAVID ISLAS GUERRERO, IAGD860819MP3) migra de **Contalink** a NEXO. El usuario pidió dos
opciones nuevas en «Importar respaldo»: **cargar el catálogo** y **subir las pólizas** de CTLK, leyendo su estructura
real, **sin pérdida** y reconstruyendo la historia. Decisiones del usuario (preguntadas, no inventadas): empresa
**nueva/vacía**, **conservar los números de cuenta tal cual**, **2024-05-06 es el inicio real** (sin apertura previa),
catálogo = **.xls de Contalink** (naturaleza deducida del agrupador SAT), CFDI = **solo ligar el UUID**.

**Estructura (medida con los archivos reales):**
- **Catálogo** (`.xls` OLE2): hoja con `Num cuenta | Nombre | Cuenta Padre | Agrupador SAT`, máscara `1-00-00-000`,
  675 cuentas (649 de movimiento), **todas con agrupador**. (El SAT Anexo 24 XML `…CT.xml` trae lo mismo + `Natur`;
  no se usa porque el usuario eligió el .xls.)
- **Libro diario** (`.xls`, 50 317 filas): reporte por **bloques**, una póliza por bloque — `Tipo de póliza`
  (Compra/Venta/Cobro/Pago/Diario/Nota de Crédito/**Cierre**) · `Fecha` (serial Excel) · `Descripción` (consecutivo) ·
  renglones `NumCta Nombre | Debe | Haber` · `Totales` · `Notas Adicionales` (concepto) · `CFDI Asociados` (UUID/RFC/Tipo).
  **3 824 pólizas, TODAS cuadran**, 2024-05-06 → 2026-10-13; **3 947 CFDI ligables**; **0 cuentas usadas fuera del
  catálogo** (reconstrucción completa, 0 omisiones esperadas).

**Hecho.**
- **Migración `2026-10-14b_journal_entry_cfdi.sql`:** tabla `journal_entry_cfdi (entry_id, company_id, uuid, rfc,
  tipo_comprobante, documento)` — una póliza puede traer VARIOS CFDI (un cobro que salda 5 facturas); se guardan TODOS
  (sin pérdida). Si la póliza trae uno solo, además se sella `uuid_cfdi`/`party_rfc` en los renglones (para que la vista
  «asiento por UUID» la encuentre desde la bóveda).
- **Backend `contalink-import.service.ts`** (lee .xls con **SheetJS/xlsx**, ya era dependencia del backend):
  `importarCatalogoXls` (crea cuentas por padre explícito + agrupador, naturaleza por dígito, ON CONFLICT por código,
  reusa `asignarAgrupadorFaltante`) e `importarPolizasXls` (máquina de estados por bloques → `crearPoliza`, mismo cuadre
  por trigger; **idempotente por hash del contenido** `origen_uuid='CTLK:'+sha256(35)` porque Contalink no trae UUID de
  póliza). Rutas `POST /accounting/contalink/catalogo` y `/contalink/polizas` (multer, igual que el importador CPQ).
- **Frontend:** componente `ImportarContalink` en `ImportarContpaqi.tsx` (dos pasos: catálogo → pólizas, con reporte y
  detalle de omitidas). `api.ts`: `importarContalinkCatalogo`/`importarContalinkPolizas`.
- **Validado** con los archivos reales (parsers en un script aparte, sin BD): catálogo 675 / pólizas 3 824 / 0
  descuadradas / 0 cuentas faltantes. `tsc` back+front verde.

**Aprendizaje.** Antes de diseñar leí la estructura real (OLE2, bloques, seriales de fecha, agrupador numérico que podía
perder el 0 final → se lee el texto formateado `.w`) y me apoyé en el importador CPQ existente (mismo patrón de catálogo
por padre + `crearPoliza`), en vez de inventar un proceso nuevo. **OJO:** el push aplica la migración
`2026-10-14b_journal_entry_cfdi`; es un importador de ~3 800 pólizas (una transacción c/u) → puede tardar, pero es
**re-ejecutable** (si el HTTP expira, re-subir continúa sin duplicar). Ver [[migracion-contpaqi-nexo]],
[[contpaqi-formato-polizas]], [[contabilidad-motor-polizas]].

---

## 2026-10-14 (comercial) — Marca genérica en altas, depósito en el correo de cobro, y alta de emisoras + CSD

Tres ajustes pedidos por el usuario:

**1. No revelar la marca en las altas públicas.** El placeholder del nombre en el registro de **IVA**
(`views/registro.html`, también en `GDM_IVA`) y en el de **NEXO** (`Registro.tsx`) decía «GRUPO HCGM S.A. DE C.V.» →
ahora **«RAZÓN SOCIAL»**; se quitó el «· GRUPO HCGM» del subtítulo de NEXO. (Para no darse a conocer desde el inicio.)

**2. Datos de depósito + referencia en el correo de la factura de cobro.** `mailer.service`: `bloqueDeposito(dep, ref)`
arma un bloque «Datos para tu pago (transferencia o depósito)» con banco/titular/CLABE/cuenta + **Referencia = RFC del
cliente · folio de la factura** + notas, tomados de la **emisora**. `sendInvoiceMail` lo incluye **solo cuando el caller
manda `reference`** (factura por cobrar), no en confirmaciones de pago; `issue-invoice` pasa `{clienteRfc, folio}`.
`buildHtml`/`buildPlainText` aceptan un bloque extra. La **prueba de SMTP** ahora muestra el bloque de depósito (con una
referencia de ejemplo) para que el admin vea cómo se verá. Datos del depósito = los de `/admin/emisores` → Depósito.

**3. Capturar más emisoras y su CSD desde «Emisor de facturas».** En la pestaña **Emisoras** (`AdminEmisores.tsx`):
botón **«Nueva empresa emisora»** (alta mínima razón social/RFC/régimen/CP → `adminCreateCompany` + marcar emisora) y, por
fila sin CSD, **«Cargar»** → modal `CsdUploader` que **reusa** `adminInspectCSD`/`adminUploadCSD` del panel de Empresas
(lee No. de certificado y vigencia del .cer, valida que la .key corresponda). Así las emisoras se dan de alta aquí y su
contabilidad vive en NEXO como cualquier empresa.

**Resultado.** `tsc` back+front en verde. Sin migración (reusa columnas `deposito_*`/CSD existentes). Front tocado ⇒ ZIP.
IVA: el placeholder va en el repo `GDM_IVA` (push a `main` → Render). Ver [[emisor-facturas-superadmin]],
[[iva-html-satgo]], [[conciliacion-bancaria]].

---

## 2026-10-14 (contabilidad) — Importador CTLK: máscara agnóstica + NEGATIVOS nativos en las pólizas

**Al importar más respaldos de Contalink** salieron dos fallas (clientes distintos):

**(a) Máscara de cuenta varía por cliente.** El 1er cliente usaba `1-00-00-000`, pero ALEJANDRO AYALA BARBA usa
`102-01-002`/`301-03`. El regex del código estaba fijo a la 1ª máscara → 0 movimientos → «menos de 2 renglones» (192
omitidas). Fix: `acctRe` **mask-agnóstico** `/^(\d[\d.\-]*)\s+(\S.*)$/`; el importador valida el código contra el catálogo.
El layout del reporte es el MISMO entre clientes; solo cambia la máscara. Validado: 192 pólizas, 0 descuadradas.

**(b) NEGATIVOS nativos (decisión del usuario).** Los contadores registran ajustes con importe **negativo del mismo
lado** (un cargo −500 en vez de un abono +500). NEXO los prohibía (`jl_no_negativos`). Primero los **neteaba** el
importador (saldo idéntico pero el movimiento bruto cambia de columna); el usuario pidió **conservarlos tal cual**. Se
habilitaron **negativos nativos** en toda la contabilidad:
- **Migración `2026-10-14c`:** se quita `jl_no_negativos` y `jl_cargo_o_abono`; se agrega `jl_un_solo_lado` = NOT
  (cargo<>0 AND abono<>0) (un renglón sigue siendo de UNA columna, pero su importe puede ser negativo). El **cuadre**
  (trigger Σcargo=Σabono) NO cambia (ahora con signo).
- **`crearPolizaManual`/`editarPoliza`:** filtros a `!== 0`, «un solo lado» a `cargo!==0 && abono!==0`, se quitó el tope
  `sumaCargo<=0`.
- **Importador CTLK:** deja de netear; **conserva el importe en su columna con su signo** (solo netea el raro renglón
  con valor en las dos columnas).
- **SAT (Anexo 24 — Balanza):** el SAT **no admite** Debe/Haber negativos; `debeHaberSat()` los **netea a no-negativos
  conservando el neto** al generar el XML (`contabilidad-electronica.service`). La balanza interna suma con signo
  (`periodos.service`), así que los saldos salen correctos.
- **Front:** la lista de pólizas, el PDF y el editor **muestran** los negativos (`!== 0`, antes `> 0` los ocultaba); el
  editor los carga/guarda; la captura manual deja teclearlos — en `CampoImporte` la tecla **−** en vacío cuadra, y con un
  importe **alterna el signo**.

**Resultado.** `tsc` back+front en verde. El push aplica `2026-10-14c`. Front tocado ⇒ ZIP. **Reimportar es seguro**
(idempotente por hash). Ver [[importador-contalink-ctlk]], [[contabilidad-motor-polizas]].

---

## 2026-10-14 (fiscal/contab) — SatGo por e.firma, cron de descarga, cierre por agrupador (4 temas)

Cuatro reportes del usuario al cierre del día:

**1. Info fiscal y Declaraciones seguían pidiendo CIEC → ahora por e.firma (FIEL).** `satgo.consultas.service`:
`infoFiscal` y `declaraciones` **PREFIEREN la e.firma** (`credencialUsable`) y sólo caen a CIEC si no hay e.firma.
Nuevos métodos en `satgo.service`: `postFiel()` genérico + `infoFiscalFiel` (`informacionfiscalfiel`) y `declaracionesFiel`
(`decfiel`) — confirmados en el Swagger de SatGo (POST multipart .cer/.key/contraseña). El **buzón** (avisos/comunicados)
**ya usaba e.firma** (`buzonNotificaciones` → `comunicadosfiel`/`notificacionesfiel`). Mensaje de «falta credencial»
reescrito: pide la **e.firma** primero. (`tsc` verde; backend-only.)

**2. «No veo los avances en XML si no pulso Avanzar» → es CONFIG, no código.** El motor de descarga avanza solo con el
cron `jobs/sat-descarga-cron` (cada 15 min + 6:00 CDMX: crea el trabajo del día, avanza, indexa a la bóveda → aparecen
en el calendario de XML). Está **gated por `ENABLE_SAT_DESCARGA_CRON=true`** (línea 31). Si no está esa variable en
Render, nada avanza solo y hay que pulsar «Avanzar». **Acción del usuario:** poner `ENABLE_SAT_DESCARGA_CRON=true`
(y `SAT_VAULT_KEY`) en Render. Sin cambio de código.

**3. Panel de XML de nómina de personas físicas (sueldos/asimilados) — PENDIENTE (plan).** Las PF reciben CFDI de
**nómina** (tipo `N`: sueldos y salarios, asimilados) y otros recibidos no-nómina. El cron ya los BAJA a `cfdi_recibidos`
(direccion='recibidos'). Falta un **panel** para analizar/ordenar esos XML con sus ingresos/egresos. Plan en PENDIENTES.

**4. Cierre anual «no muestra datos» (SAJ10120859A, respaldo 2018).** `cierre-ejercicio.saldosDeResultados` sólo
reconocía las cuentas de resultados por `a.tipo IN (INGRESO,COSTO,GASTO)`; un catálogo importado con el `tipo` mal
clasificado dejaba el cierre **vacío** («no hay nada que cerrar»). Fix: también se reconocen por **agrupador SAT**
(`LEFT(codigo_agrupador,1) IN ('4','5','6','7')`, el clasificador autoritativo), y el reparto ingreso/egreso lo manda el
agrupador (4=ingreso acreedor; 5/6/7=gasto deudor). Nota al usuario: el «Enero 2025 abierto» es el **banner del mes de
trabajo**, no un candado del cierre anual; la pestaña **Cierre anual** tiene su **selector de ejercicio** (elige 2024).

**Resultado.** `tsc` backend en verde, **sin migración, backend-only** (no requiere ZIP). Ver [[satgo-integracion]],
[[sat-descarga-estado]], [[panel-fiscal]], [[cierre-y-traspaso-ejercicio]].

---

## 2026-10-15 (XML/fiscal) — Panel «Persona física»: nómina recibida (sueldos/asimilados) + ingresos/egresos

**Contexto (Punto #3 del usuario).** Las personas físicas reciben CFDI de **nómina** (tipo `N`: sueldos y salarios,
asimilados) como empleados, además de lo que facturan (ingresos) y sus gastos (egresos). Pidió un panel para descargar,
analizar y ordenar esos XML con sus ingresos y egresos. La descarga ya los baja a `cfdi_recibidos`; faltaba el análisis.

**Hecho.**
- **Backend `sat-descarga/nomina-pf.service.ts`:** parsea el complemento **nómina 1.2** del XML ya guardado (regex, sin
  DOM): `TotalPercepciones`/`TotalGravado`/`TotalExento`, deducciones por tipo (**002=ISR**, **001=IMSS**, resto=otras),
  **SubsidioAlEmpleo**, y la **clase** por `TipoRegimen` del `nomina12:Receptor` (02=sueldos; 05-11=asimilados; 03/04=
  jubilación). `nominaRecibidaPF` (detalle de los recibidos tipo N con XML) y `resumenPF` (por mes: ingreso de nómina
  sueldos/asimilados, ISR/IMSS/subsidio, **ingresos facturados** = emitidos tipo I, **egresos** = recibidos tipo I) +
  conteo de nómina **sin XML** (sólo metadata, no desglosable). Rutas `GET /sat-descarga/pf/nomina` y `/pf/resumen`.
- **Frontend:** pestaña **«Persona física»** en XML del SAT (`XmlDelSat.tsx` + ruta `xml-sat/nomina-pf`): 4 tarjetas
  (ingreso nómina, ISR retenido, facturado, egresos), **resumen mensual** (sueldos/asimilados/ISR/IMSS/facturado/egresos)
  y **detalle** de la nómina recibida (patrón, clase, percepciones, ISR, neto), con selector de ejercicio/mes y **export
  CSV**. Aviso si hay recibos de nómina sin XML. `api.ts`: `getNominaPF`/`getResumenPF`.
- **Validado:** el parser contra una nómina 1.2 de muestra (sueldos→sueldos; asimilados 09→asimilados; perc 10000,
  ISR 1500, IMSS 500, subsidio 150, neto 8150 ✓). Nota: sólo desglosa los recibos que tienen su **XML** (los que
  quedaron sólo-metadata se cuentan aparte y hay que re-descargar/subir).

**Resultado.** `tsc` back+front en verde, **sin migración**. Front tocado ⇒ ZIP. Ver [[respaldo-xml-fuente-verdad]],
[[migracion-nomina-nexo]].

---

## 2026-10-19 (contabilidad) — Importación CTLK/CPQ: póliza descuadrada → cuenta de cuadre (sin pérdida) + aviso en Pólizas

**Contexto.** Al importar respaldos de Contalink (CTLK), una póliza que no cuadraba de origen se **omitía**
(ej.: `Compra (Egreso) 2026-01-07 #346: Póliza descuadrada: cargos - abonos = -1800.00`). El usuario pidió:
que la diferencia se mande a la **cuenta de cuadre** para no perder información y que, al abrir Pólizas, un
mensaje liste esas pólizas con su **número en azul** para poder modificarlas.

**Hecho.**
- **`contalink-import.service`:** si `Σcargo ≠ Σabono`, antes de crear la póliza se agrega un renglón de ajuste a
  **MIG-TEMPORAL** (`asegurarCuentaTemporal`, la misma cuenta de cuadre que ya usaba el importador CPQ): si
  `dif<0` va como cargo, si `dif>0` como abono, de modo que la póliza **entra completa y cuadra** (pasa el trigger
  `trg_poliza_cuadra`). Se acumula `rep.conCuadre {folio, diferencia}` y el mensaje final suma "N con cuenta de cuadre".
- **`polizas.service.polizasConCuadre(company, anio, mes)`:** lista las pólizas del periodo que tocan MIG-TEMPORAL,
  con su `ajuste` firmado (`Σ cargo-abono`). Ruta **`GET /accounting/polizas/con-cuadre`** (registrada **antes** de
  `/polizas/:id` para que no la sombree el param).
- **`PolizasLista`:** aviso azul arriba de la lista — "N póliza(s) con cuenta de cuadre en {mes} {año}" — con cada
  **#folio en azul** que abre el editor (`setEditar`) para reasignar el importe a la cuenta real. Es periodo-scoped
  (igual que la lista): con "Todo el año" se ven todas. `api.ts`: `getPolizasConCuadre`.
- **`ImportarContpaqi`:** en el resultado del importador CTLK, detalle "N póliza(s) entraron con cuenta de cuadre — revísalas".

**Resultado.** `tsc` back+front en verde, **sin migración** (MIG-TEMPORAL ya existía). Front tocado ⇒ ZIP. No se
pierde ni una póliza del respaldo: las descuadradas entran salvadas y quedan señaladas para corregir a mano.
Ver [[importador-contalink-ctlk]], [[migracion-contpaqi-nexo]], [[contabilidad-motor-polizas]].

---

## 2026-10-19 (varios) — Lote grande: 10 pendientes + panel Rendimiento, módulos por empresa, árbol de despacho, buzón/declaraciones y emitir factura

Jornada larga sobre `Cambios_pendientes_en_GDM_NEXO.md` y varias rondas de imágenes del usuario. Resumen por tema
(cada bloque fue su commit; todo `tsc` back+front en verde; sin pérdida de datos).

**A. Los 10 puntos del documento + panel de rendimiento.**
1. **Nómina XML** (XML del SAT → Recuperados): filtro por **año** + botón **«Completar datos»** que lee el XML del
   recibo y rellena los campos VACÍOS del empleado (NSS, puesto, salarios…) sin pisar (`completarCamposVacios`,
   `completarDesdeUuid`). 2. **«Por codificar»** (ver entrada anterior). 3. **Clientes/Proveedores**: Proveedores
   al menú de Ventas; botón **«Traer del catálogo»** (catálogo contable + CFDI, nombre **normalizado** quitando el
   sufijo societario — `utils/nombre-fiscal`); completa régimen/CP/uso desde el XML del CFDI más reciente.
   4. **Cierre**: selector de **cuenta de capital** (existente o captura) para acumular el resultado; rechaza cuentas de
   control. 5. **Módulos por empresa** (ver B). 6. **Cron cumplimiento** a **lunes 5:30** + **puntos rojos** en el
   Dashboard por opinión NEGATIVA (`empresasDelUsuario` trae `opinion_negativa`). 7. **Totales** del año en Persona
   física. 8. Botón **«Avanzar descargas del SAT»** (todas mis empresas con e.firma, 2º plano). 9. **«Reconstruir todo
   el respaldo»** (todos los ejercicios de un tirón, `reconstruirIntegral`). 10. **Tipo de cambio** a **diario 5:30**.
   **Consideración:** panel Súper Admin **«Rendimiento (Render)»** (memoria del proceso/contenedor + disco de la BD /
   tablas más pesadas, sólo lectura).

**B. Módulos por EMPRESA (servicios contratados).** `companies.modulos_habilitados TEXT[]` (migración
`2026-10-19b`). **NULL/vacío = sin restricción (todos)** — compatible, las empresas quedan intactas hasta restringir
una. Intersección `(grupo ∪ extra) ∩ módulos_empresa`; **tablero y XML SIEMPRE** disponibles (exentos en
`requireModule`, `Layout.show` y `ModuleRoute`). Se resuelve en el middleware con **caché 60 s** (`modulosDeEmpresa`
+ `invalidarModulosEmpresa`), no en el JWT → cambio del Súper Admin surte efecto en ≤60 s sin re-login. **UI:** casillas
por módulo en la **lista de Empresas** (se quitaron Plan/Contratada/Cap/CSD/Usuarios) + en Editar empresa. Ver
[[usuarios-modulos-extra]].

**C. Fiscal (SatGo/Panel fiscal).**
- **Declaraciones — BUG corregido:** la cuadrícula (`zipDelAnio`) bajaba **sólo con CIEC**; sin CIEC marcaba «!» en
  todo. Ahora **prefiere e.firma** (`declaracionesFiel`) y cae a CIEC — como la descarga directa.
- **Comunicados del buzón:** se abren en **modal** para leerlos (`comunicadoContenido` = `comunicadosfiel` con
  `descargar:true` → PDF/texto; parseo defensivo de campos, a confirmar en vivo). La **fecha** venía "29/jul/2024" y
  un `slice(0,10)` la truncaba y ordenaba mal → ahora se **parsea** (ES/ISO), se muestra **DD/MM/AAAA** y se **ordena**
  por clave ISO (más reciente arriba).
- **Botón «Activar cumplimiento a todas»** (Súper Admin → Empresas): marca activo SAT/CSF/IMSS de todas las empresas
  con RFC para el barrido de los lunes.
- Ver [[satgo-integracion]], [[panel-fiscal]].

**D. Asignación de cuentas → Clientes/Proveedores.** `listarSubcuentasTercero` ya **no exige `tercero_rfc`**: muestra
TODAS las cuentas de detalle bajo 105.01/105.02 (clientes) y 201.01/201.02 (proveedores) del catálogo, con o sin RFC,
así el respaldo importado aparece de una vez. Ver [[contabilidad-asignacion-centralizada]].

**E. Árbol de DESPACHO (Súper Admin).** Empresas, **Facturación mensual** y **Onboarding** agrupan por **«empresa que
factura»** (`empresa_cobro_id`); las empresas sin emisora cuelgan de la **emisora PREDETERMINADA**
(`companies.emisor_predeterminado`, p.ej. GRUPO HCGM) como fallback → agrupa sin capturar nada. Usuarios ya agrupaba
bien. Encabezados/árbol colapsables. Las **emisoras** (GHC/SAJ) no se listan como clientes.

**F. Facturación mensual (cobro por usuario).**
- **Emitir factura eligiendo emisora (CUARTO):** en «Usuarios reales» → Acciones, botón **«Emitir factura»** abre un
  modal que pregunta **desde cuál emisora (GHC/SAJ)** se timbra; `emitirFacturaMensual(cargoId, emisoraId)` reúsa los
  helpers de `issue-invoice` (cliente/producto + timbrado PAC real) sobre `facturacion_mensual`; `issuePlatformInvoice`
  acepta `emisoraId` override. Ruta `POST /admin/facturacion/:id/emitir`.
- **«Ambiente de prueba» → «Solicitudes en prueba (72 h)»:** sólo altas nuevas sin firmar. Las SIN_COBRO/exentas pasan
  a «Usuarios reales» como **EXENTAS** ($0, etiqueta «sin cobro»); las emisoras ya no se listan como clientes.
- **PENDIENTE (mañana):** el **panel de «Usuarios reales (cobro)» aún NO convence al usuario**; se reorganiza mañana.
  Idea del usuario: pensar el **precio por DESPACHO** — un despacho con p.ej. **5 usuarios** es donde se puede **subir
  un poco más el precio** (escalón por nº de usuarios del despacho, no sólo por empresa). Ver [[cobro-por-usuario-algoritmo]].

---

## 2026-10-20 (contabilidad/facturación) — Fix: subcuenta cuelga por SEGMENTOS + Consumo de timbres ordenado y colapsable

**1. BUG del catálogo — no dejaba crear la cuenta de capital del resultado.** Al crear «3-2-00-05 Resultado del
ejercicio 2025» bajo «3-2-00-00» marcaba *«El código no cuelga de…»*. La validación comparaba el dígito literal:
`soloDig("3-2-00-05")="320005"` vs `soloDig("3-2-00-00")="320000"` → `"320005".startsWith("320000")` = **false**, porque
el padre arrastra los segmentos **«00-00»** al final como dígitos. Nuevo **`cuelgaDe(hijo, padre)`** en
`catalogo.service`: compara por **SEGMENTOS** ignorando los segmentos CERO finales del padre (el hijo repite los
significativos —3 y 2— y extiende/llena los demás); sin separadores cae al prefijo de dígitos de antes (no rompe
«11025000-001»). Así se puede **crear y acumular** la cuenta de capital del resultado del ejercicio (utilidad **o
pérdida**, el signo no importaba) en el bloque 3 de capital. Backend-only.

**2. Facturación → «Consumo de timbres del periodo».** (a) Ordenado de **mayor a menor consumo** (timbres usados).
(b) La sección es **colapsable** y **arranca cerrada** para no llenar la pantalla (el componente `Seccion` ganó props
`colapsable`/`defaultColapsado`). Front ⇒ ZIP.

**Resultado.** `tsc` back+front en verde, sin migración. Sigue pendiente (para acordar con el usuario, no codificar
aún) el **modelo de precio por despacho** y la reorganización del panel de cobro. Ver [[cobro-por-usuario-algoritmo]],
PENDIENTES.md.

**3. Cierre — la PÉRDIDA no se acumulaba y descuadraba el balance.** Al cerrar 2025 (pérdida), el resultado no entraba
en «RESULTADO DE EJERCICIOS» (3-2-00-00) y el PASIVO+CAPITAL se descuadraba ~$1.2M. `resolverCuentaResultado` (a)
buscaba la cuenta por nombre EXACTO «Resultado Ejercicio {año}» (no hallaba la del usuario «Resultado **del** ejercicio
2025»), (b) partía por signo utilidad→305.01 / pérdida→305.02 mandando la pérdida a otra rama (naturaleza DEUDORA), y
(c) generaba el código ignorando la máscara. **Fix:** encuentra la cuenta del año con match flexible bajo cualquier 305
y **sin importar el signo** (usa la que el usuario capturó); si la crea, la cuelga del **mismo padre** que los otros
años heredando su naturaleza (ACREEDORA, la pérdida es un saldo negativo ahí); `siguienteCodigoHijo` respeta la máscara
(3-2-00-04 → 3-2-00-05). El usuario **re-genera** el cierre (re-ejecutable) y reconstruye la balanza; la 305.02 vacía
del cierre viejo se borra a mano. Backend-only. Ver [[cierre-y-traspaso-ejercicio]].

---

## 2026-10-20 → 2026-10-28 (índice) — Commits que no alcanzaron entrada propia

Resumen por tema (detalle en cada commit; `git log --since=2026-10-20`). Se deja como índice para no perder el hilo.

- **Despachos contables:** entidad propia + precio por despacho (`66c9db5`); doble clic en el grupo asigna emisora y
  «Emitir facturas del grupo» (`4b9b474`). Ver [[despachos-contables]].
- **Sesión/Auth:** sin auto-cierre por inactividad, `/auth/refresh` reparado y refresco en 401 (`fea34e2`, `0070386`).
  Ver [[sesion-auto-cierre]].
- **Contabilidad:** terceros con cuenta automática al alta (`50a171d`); Balanza XML en .zip (`2b65fbf`); candado por
  UUID al contabilizar el timbrado (`aaad540`); póliza al vuelo del XML emitido (`b0d45dd`); pantallas arrancan en el
  MES ACTUAL (`07830be`); INPC Banxico/INEGI (`6c707ed`, `28cfbac`); cobranza excluye PUE (`28cfbac`).
- **Facturación/CFDI:** líneas de texto libre (`ed655ce`); complemento de pago multimoneda + TC del día del pago
  (`be710dd`…`5c58942`); ícono de complemento sólo en PPD (`2e37011`); 4 formatos de PDF (`9c21d40`, `b71f92e`,
  `c4c2530`); auto-registro del CSD en el PAC (`19769ed`, `fb68b25`).
- **Clientes/Proveedores:** «Leer factura (XML)» (`9568a35`); cruce RFC ↔ cuenta (`94cf4df`).
- **Comercio electrónico (rebanadas 1–11):** módulo + aislamiento grupo ECOMMERCE (`379aaae`, `1184beb`), tiendas,
  productos/inventario embebidos, storefront público, Mercado Pago → CFDI → póliza, fotos, categorías, envíos, cupones,
  cuentas de comprador, reportes y export (`50754c1`…`4676c06`). Plan en `docs/ECOMMERCE_PLAN.md`.
- **Nómina:** PTU con panel, Excel y recibos CFDI (`7155d9f`, `69e5a2c`). Ver [[nomina-ptu]].
- **Varios:** checador muestra lat/lng (`b824137`); crons `ENABLE_*` sin importar mayúsculas (`4dcabdb`); pestañas
  tipo Excel verde/azul (`d4fa96a`); Panel fiscal respeta la base `/erp/` (`6e26c2f`); Validar CFDI legible (`6b16edd`).

---

## 2026-10-29 (facturación + IVA.HTML) — Puente IVA → NEXO: solicitudes, cobro con emisora y anualidad

**Problema.** IVA.HTML (iva.hcgm.com.mx) es otra app con su propia BD: sus clientes NO aparecían en Súper Admin →
Facturación → «IVA (servicio)», así que no había dónde facturarles.

**Decisión — puente servidor a servidor (commits `193967b`, `a7c0ec4`):**
- **`POST /api/v1/integracion/iva/cliente`** (`modules/integracion/iva-integracion.routes.ts`, montado ANTES del
  wildcard con JWT). Auth por header `x-iva-token` = env **`IVA_INTEGRACION_TOKEN`** (comparación timing-safe; sin la
  variable → 503, puente apagado). Crea una **empresa SIN usuarios** (`producto='IVA'`, `prueba_inicio=NOW()`) → sale en
  «Solicitudes en prueba»; si el RFC ya es cliente NEXO lo marca **AMBOS**; sólo rellena datos vacíos (no pisa lo
  fiscal capturado). Con `vigenciaFin` (pagó la anualidad) guarda **`companies.iva_pagado_desde` / `iva_vigencia_fin`**
  (migración `2026-10-29b`) y la empresa pasa a **«Usuarios reales»** con «Alta IVA dd/mm/aaaa · Próximo cobro
  dd/mm/aaaa» y estado «anualidad al…».
- **Cobro IVA con emisora:** `POST /admin/facturacion/iva-cobro` (`cobrarIva`): monto libre (default $500 sin IVA) +
  emisora elegida → crea/ajusta el cargo del periodo en `facturacion_mensual` y timbra con concepto «Servicio de
  consulta y cálculo de IVA mensual (IVA GDM)». `emitirFacturaMensual` aceptó `descripcion` opcional. En la columna
  «Cobro» del panel IVA: «Facturar (elegir emisora)» o «Facturado $X». `?panel=IVA` abre directo esa pestaña.
- `generarLista` NO toma las empresas IVA (siguen con `prueba_inicio` sin contrato): IVA no es cobro por usuario.

**Configuración (hecha por el usuario 2026-10-29):** mismo token en `gdm-almacen-backend` (`IVA_INTEGRACION_TOKEN`) y en
el servicio `iva` (`NEXO_IVA_TOKEN`). RFCs PABJ7311218L8 y GOJR730617E8A pasados a anualidad 29/10/2026 → 29/10/2027
con un one-liner en el Web Shell de `iva` (ojo: bash del Web Shell expande `!` dentro de comillas dobles → escribir
`x.length===0` en vez de `!x.length`). Ver [[iva-html-satgo]].

---

## 2026-10-29 (facturación + e-commerce) — Pestaña E-COMMERCE y login propio de la tienda

- **Tercer panel «E-COMMERCE»** en Súper Admin → Facturación (`producto='ECOMMERCE'`; validación y opción en Editar
  empresa). Migración `2026-10-29c`: pasa a ECOMMERCE las empresas cuyas cuentas activas son **todas** del grupo
  ECOMMERCE (p.ej. «Mi Tienda»); el script `crear-usuario-ecommerce.js` hace lo mismo con las altas nuevas. Las que usan
  NEXO y además tienen tienda se quedan en NEXO (se cambian a mano).
- **Login `/comercio`** (`hcgm.com.mx/erp/comercio`): `LoginPage variante="comercio"` con tema de tienda (naranja →
  fucsia, bolsa de compras, panel de bienvenida «Vende en línea, factura sin esfuerzo»); mismas cuentas; entra a
  `/ecommerce`. Verificado en navegador (móvil y escritorio).
- **Menú Herramientas de hcgm.com.mx:** copia de la página viva con «🛒 Comercio electrónico» entre «Consulta de IVA» y
  «NEXO» en `dist-uploads/landing-hcgm-comercio/index.html` (carpeta ignorada por git) → subir a la raíz de
  `public_html`. Commit `2aec28e`.

---

## 2026-10-29 (nómina + facturación) — Aguinaldo Art. 87 LFT, timbrado de especiales y un solo grupo por despacho

**1. Aguinaldo mal calculado.** El especial «Aguinaldo 2026» pagaba **sueldo por días** (SD × 168 = $52,926.72).
**Fix (`5879da5`):** importe = **SD × (días de aguinaldo / 365) × días laborados en el año** (Art. 87 LFT: mínimo 15,
o `companies.fi_aguinaldo_dias`; proporcional aunque no complete el año). Ej.: 315.04 × 15/365 × 168 = **$2,175.07**.
- Motor: `EntradaCalculo.pagoExtraordinario { baseOrdinariaMensual }` → **sin sueldo 001, sin IMSS ni INFONAVIT** (el
  aguinaldo ya integra el SDI). Exento **30 días de SMG** (Art. 93-XIV LISR, regla ya existente del motor); el gravado
  paga **ISR marginal Art. 96** = ISR(mes ordinario + gravado) − ISR(mes ordinario), sin subsidio. Mes ordinario =
  SD × 30.4. Dos pruebas nuevas en `motor.test.ts` (103 de nómina en verde).
- Prenómina: detecta el aguinaldo por `especial_clave='AGUINALDO'` **o** concepto que contenga «aguinaldo»; agrega la
  percepción **002** y un aviso con el fundamento. **Las bajas del año NO entran** (lo cobraron en su finiquito).
- **Decisión pendiente de validar:** la exención usa SMG (letra del Art. 93-XIV); el SAT la interpreta en **UMA**
  desde la desindexación. Hoy se conserva la regla del motor.

**2. Timbrar especiales.** Al cerrar un especial (aguinaldo, bonos) aparece debajo el panel de recibos (el mismo de la
PTU, `RecibosPtu` con `titulo`): marcar → **Timbrar**, correo, PDF/XML. **CFDI de especiales = `TipoNomina="E"`**
(antes salían «O» desde `cierre.service`).

**3. PTU:** fuera las letras de instrucción («e) Recibos de PTU», «a)», «b)»).

**4. Dos grupos «GRUPO HCGM» en Usuarios reales.** Las altas posteriores a la siembra de despachos (CESSMART, Mi Tienda)
no tenían `despacho_id` y se agrupaban por emisora. **Fix:** `DESPACHO_EFECTIVO` en `facturacion-usuarios.service`
(asignado, o el despacho cuya emisora predeterminada les cobra) para agrupar y para el precio; migración
`2026-10-29d` asigna el despacho faltante (o GRUPO HCGM).

**Despliegue:** empujado a `gdmalmacen main` (el backend que usa `hcgm.com.mx/erp`); migraciones corren al arrancar.
**Falta:** recompilar/subir `/erp` (`npm run build:hosting`). Lo de aguinaldo/IVA no se probó contra la BD real.

---

## 2026-11-03 (facturación) — Timbrado al público en general: nodo InformacionGlobal (factura global)

**Síntoma.** Al timbrar al público en general el PAC rechazaba: *«Este Nodo debe existir
siempre que el atributo TipoDeComprobante sea 'I', y el atributo Rfc del nodo receptor
contiene 'XAXX010101000' y el Nombre del Receptor contiene 'PUBLICO EN GENERAL'».* El
serializador `build-cfdi-json.service` nunca emitía el nodo `cfdi:InformacionGlobal`,
obligatorio en CFDI 4.0 para la **factura global** al receptor genérico.

**Fix.** En `buildCFDIJson`, cuando el receptor es el genérico nacional (`XAXX010101000`)
se fuerzan las cuatro reglas que el SAT valida en conjunto y se rompen por separado:
`RegimenFiscalReceptor=616`, `DomicilioFiscalReceptor = CP del emisor` (= LugarExpedicion),
y —sólo para tipo **I**— `UsoCFDI=S01` + el nodo **InformacionGlobal** `{ Periodicidad,
Meses, Año }`. El nodo se gatea a tipo I (no aplica a E ni al complemento de pago tipo P,
que conserva su `UsoCFDI=CP01`).

**De dónde sale el periodo.** Nuevas columnas `invoices.global_periodicidad / global_meses /
global_anio` (migración `2026-11-03d`). Si vienen capturadas se usan; si no, el serializador
deriva un valor **MENSUAL** del mes/año de la fecha de emisión (año topado al año en curso),
así las facturas globales viejas (columnas en NULL) también timbran al reintentar.

**Captura.** En `NewInvoice` aparece un panel ámbar *«Factura global — periodo»* **sólo**
cuando el cliente seleccionado es el genérico: Periodicidad (01 Diario … 05 Bimestral), Mes
(01-12) o Bimestre (13-18) según la periodicidad, y Año. `create/updateInvoice` persisten los
tres campos (modo ligero y pleno). El **cierre del día POS** marca Periodicidad **01 (Diario)**
con el mes/año de la fecha facturada.

**Despliegue:** commit en `erp-unificado`; se empuja a `gdmalmacen main` y se hace **Manual
Deploy** en Render (backend primero; Auto-Deploy OFF). La migración corre al arrancar. No se
probó contra el PAC real (requiere timbrar una global de verdad).

---

## 2026-11-03 (contabilidad/dashboard) — Lote: cuentas duplicadas, cobranza desde XML, reinicio contable y arreglos de balance

**1. Resumen del despacho sólo en la cabecera** (commit `9db323d`). El panel agregado de la cartera (total de
empresas, físicas/morales, 32-D SAT/IMSS) del Dashboard es una vista del DESPACHO; `resumenDespacho(userId, companyId)`
ahora sólo lo devuelve cuando la empresa activa es la **cabecera** (su `business_name` = el `nombre` del despacho, p. ej.
GRUPO HCGM). Para las demás empresas de la cartera no se pinta.

**2. Balance general: capital duplicado** (commit `9db323d`). En catálogos con cuentas DUPLICADAS el saldo se tomaba
por código en cada copia y DOBLABA el capital. `balanceGeneral` ahora asigna el saldo de cada código UNA vez
(recorriendo primero la rama más completa); las copias quedan en cero y se podan. Arregla el reporte; los datos se
limpian aparte (ver punto 4).

**3. Asignación de cuentas: aviso + selector sin recorte** (commit `e79a62e`). (a) Al **reconstruir** la balanza
(«Actualizar desde pólizas»/«Reconstruir año») se avisa en banner ámbar si quedan **ClaveProdServ sin cuenta**
(compras 115/601 y ventas 401): sus facturas se OMITEN de la póliza. `GET /accounting/facturas-sin-clasificar`.
(b) `SelectorCuenta` dibuja la lista en un **portal** (`position:fixed`), así el `overflow` de la tabla ya no la recorta
al abrir en el último renglón.

**4. Cuentas DUPLICADAS: detectar + fusionar** (commits `e446822`, `8e372c9`, `9c50d64`). Catálogos viejos (GRUPO HCGM)
tienen la **misma** cuenta dos veces con el código escrito distinto —dígitos puros `31080000` (que la máscara pinta
`3-10-80-000`) vs ya con guiones `3-10-80-000`—: strings distintos que se ven iguales, por eso la unicidad no los frena.
Pestaña **Contabilidad → Catálogo → «Cuentas duplicadas»**: detecta por código **normalizado** (sin separadores),
previsualiza (muestra el código raw de cada copia) y **fusiona** en una sola (canónica = más hijos→más movimientos→más
antigua): reapunta `journal_lines`, **re-arma** los saldos por periodo (la **apertura** repetida se toma UNA vez —no se
suma, sumarla doblaba—; los **cargos/abonos** de pólizas distintas sí se suman), recuelga hijos, reapunta FK por
`information_schema` y borra las copias, todo en UNA transacción. Después: Balanza → «Reconstruir año».

**5. Reconstruir cartera de cobranza desde XML** (commit `e446822`). Botón en **Cobranza detallada**: acumula las
facturas **PPD** emitidas y descuenta los **complementos de pago** (tipo P, por `DoctoRelacionado@ImpPagado` reusando
`cfdi_pago_relacion`) → saldo por cobrar por cliente con antigüedad (0-30/31-60/61-90/+90). No espera a las pólizas.
`GET /accounting/cobranza/reconstruir?rfc=`.

**6. Reiniciar contabilidad conservando XML** (commit `00952d2`). Súper Admin → Empresas → botón **«Reiniciar
contabilidad»** (exige el RFC exacto): borra catálogo + pólizas + saldos, **conserva los XML** (cfdi_recibidos),
periodos, máscara y asignaciones por ClaveProdServ. `reset-contabilidad.service` descubre TODAS las FK a
`journal_entries`/`accounting_accounts` por `information_schema` (NOT NULL se borra, nullable se anula) en UNA
transacción. Para re-importar catálogo + libro diario limpios cuando los saldos no cuadran (caso GRUPO HCGM).
`POST /admin/companies/:id/reiniciar-contabilidad`, auditado.

**7. PDF «Horas extra 2026 vs 2027»** (entregable, no va al repo). Resumen de la reforma de 40 horas (jornada
48→46→44→42→40 de 2026 a 2030; dobles/triples; ISR 50% exento 5 UMA; IMSS) con la advertencia de cotejar el
escalonamiento 2027 contra el DOF. Los parámetros de `nomina_te_parametros` siguen en `confirmado=FALSE`.

**Despliegue:** todo en `gdmalmacen main` + Manual Deploy (backend y frontend). Migraciones corren al arrancar.

---

## 2026-11-04 (contabilidad/facturación/autofactura) — Lote: subcuentas agrupadoras, pagos PUE, cédula, metadatos, autofactura y alertas

**1. Subcuenta de cuenta AGRUPADORA** (`11707dd`). `cuelgaDe` (catalogo.service) ya no bloquea una subcuenta de una
mayor de nivel 3+ (p. ej. 3-10-91 «Resultado 2025» bajo «3-10-30 RESULTADO EJERCICIOS ANTERIOR», cuyos hijos son
3-10-38…3-10-90) si comparte la FAMILIA del padre (segmentos menos el último). El árbol lo sostiene parent_id.

**2. Borrar facturas DRAFT** (`11707dd`). Botón papelera en Facturas para las no timbradas (reusa DELETE /invoices/:id).

**3. Pagos de compras PUE con ruteo caja/banco** (`e911bb4`). Pólizas → Cobros/Pagos: `generarPagosPueMasivo(modo)`
rutea el EFECTIVO (forma 01) a CAJA (101) y tarjetas/transferencias a BANCO (102), o todo a banco. Asiento Cargo
proveedor + 118.01 / Abono caja|banco + 119.01. Idempotente PAGOPUE:uuid.

**4. Cédula incluye ingresos manuales** (`42e79a5`). `porMesFlujo` (emitidos) suma ingresos de pólizas `regla='manual'`
sin CFDI ligado, por su IVA (16/8/0%). Un ingreso a tasa 0% capturado a mano ya sale en la cédula de IVA (base 0).

**5. Filtro de metadatos en XML del SAT** (`42e79a5`). Chips Todos / Con XML / Sólo metadato (falta su XML) /
Cancelados en `TablaComprobantesSat` (la vista ya traía tiene_xml/estado_sat).

**6. Autofacturación: timbrado conectado** (`b9b8c23`). Se captura el ROL de adquirente ante el SAT
(`companies.autofactura_rol_sat`, migración `2026-11-04_autofactura_rol`); `timbrarComprobante` valida rol + que el
comprobante esté correcto (si no, NO emite) y manda al PAC (`pac.stampJsonPayload`, guarda de sandbox). Salir en vivo
= empresa en PRODUCCIÓN (Súper Admin) + servicio de adquirentes del PAC; Claude no lo activa.

**7. Alerta de registro NEXO/IVA** (`8bdcecb`). Al dar de alta en NEXO (onboarding) o IVA (puente, sólo alta nueva) se
envía un correo desde GRUPO HCGM a `anbeor@hotmail.com` (`notificarRegistro`, env `ALERTA_REGISTRO_EMAIL`/`_RFC`). No
bloquea el alta.

**8. 32-D del IMSS:** el usuario pasó una muestra; se documentó el formato (RFC/Folio/sentido/vigencia/trabajadores)
para calibrar el lector del IMSS (parser pendiente). **IVA asiento 119/118:** el usuario lo está analizando (sin cambio).

**9. Correo: buzón del despacho como canal central** (`7afa940`). `getTransporterForCompany` resuelve ahora: SMTP
propio de la empresa → SMTP del **DESPACHO** (emisora predeterminada = GRUPO HCGM / `facturas@hcgm.com.mx`) → env.
Así cualquier empresa del despacho sin buzón propio manda facturas/recibos/avisos por `facturas@hcgm.com.mx` (From =
nombre de la empresa, address = el buzón autenticado, reply-to = correo de la empresa; SPF ok). `sendPlainMail` usa el
transportador de la empresa/despacho. La prueba `/companies/:id/smtp/test` va al **correo de contacto** de la empresa
(buzón real), no al email de acceso del admin (por eso rebotaba a `anbeor@123.com` con 550). `explicarErrorSmtp`:
ENOTFOUND (host mal, `smtp.` vs `mail.`), destinatario rechazado (550), auth, puerto. **Host correcto de hcgm.com.mx =
`mail.hcgm.com.mx`** (el `smtp.` no existe en DNS). Los campos de correo ya existían: empresas (`contact_email`) y
empleados (`nomina_empleados.email`).

**10. Comercio electrónico** (`a460348`): flecha «← Comercio Electrónico» en Pedidos (faltaba); la «tienda no
disponible» = la tienda debe estar `activa` + slug correcto; inventario vacío = agregar productos primero.

**Despliegue:** `gdmalmacen main` + Manual Deploy (backend y frontend); migraciones al arrancar.

---

## 2026-11-04 (contabilidad) — Motor amarrado contra pólizas duplicadas + «Descontabilizar mes» + botones reorganizados

El usuario detectó en **octubre** que el motor **duplicaba pólizas de compra**: un juego "Compra ( Egreso )" (importado) y
otro "Compra · PROVEEDOR" (del motor) con el **mismo importe**. Causa raíz: el motor sólo comparaba
`journal_entries.origen_uuid`, pero un **respaldo de Contalink** liga el CFDI en `journal_entry_cfdi` y su `origen_uuid`
es `CTLK:<hash>` (NUNCA el UUID del CFDI) → el motor no lo "veía" y volvía a contabilizar.

**Candado reforzado (`polizas.service`, constante `CFDI_SIN_POLIZA`, correlada al alias `c`).** Un CFDI está contabilizado
si CUALQUIER póliza lo referencia por **las tres vías**: (1) `journal_entries.origen_uuid`, (2) una partida
`journal_lines.uuid_cfdi` **excluyendo `origen='BANCO'`** (un pago conciliado etiqueta el CFDI pero NO asienta el
pasivo/ingreso; la compra/venta SÍ debe generarse), y (3) la tabla `journal_entry_cfdi` (respaldos CTLK). Se intercala en
`generarVentasDelMes`, `generarComprasDelMes` y `generarCobrosPagosDelMes`.

**Red de seguridad día + importe + tercero** (`existeDuplicadoProbable`): si ya hay póliza del **mismo día**, **mismo RFC**
y **mismo total** (en cargo o abono), el comprobante se **OMITE** como "posible duplicado" (reportado en `omitidas`, no se
pierde). NO aplica a XAXX/XEXX (público en general repite importes). Es "comparar el día" además del UUID, como se pidió.

**Botón «Descontabilizar mes»** (rojo, modal con checkboxes por tipo) → `descontabilizarMes` /
`POST /accounting/polizas/descontabilizar`. Borra SÓLO las pólizas **automáticas** del mes: motor de CFDI
(`ventas_%`/`compras_%`/`cobro_%`/`pago_cfdi%`), **PUE** (`pago_pue%`) y **depreciación** (`origen='DEPRECIACION'`). **No**
toca importadas (CTLK/CPQ, origen MANUAL), manuales, apertura ni conciliación bancaria (origen BANCO; ésas se deshacen
desde su pantalla). Es la salida al caso de octubre: descontabilizar y re-generar limpio (ahora el candado ya no duplica).

**Botones reorganizados** en Pólizas, orden pedido: **Ventas · Cobro/Venta · Compras · Pago/Compra · Depreciación · PUE**
(+ «Descontabilizar mes» a la derecha, en rojo). Cobros/pagos se separaron por `direccion` ('cobros' = complementos
emitidos; 'pagos' = recibidos) en `generarCobrosPagos`/ruta; **PUE** lleva a la pestaña «Pago de compras» (ahí se elige el
banco por factura). El mensaje de «Generar» ahora muestra **creadas + omitidas** (con motivo), para ver por qué no se
generaron todas.

**Robustez de movimientos bancarios** (`conciliacion-contable.contabilizar`): rechaza contabilizar un CFDI
(cobro/pago/compra_tarjeta) que **ya se asentó desde OTRO movimiento del banco** (mismo `cfdi_uuid` con `poliza_id`) →
"concílialo con «Cotejar con el libro»". Evita el doble movimiento bancario.

Sin migración. Tras descontabilizar, actualizar la balanza del mes («desde pólizas») antes de cerrar. Spec de referencia:
`E:\Banco\GDM_NEXO_Motor_Contable_CFDI_PPD_PUE.md`.

**Despliegue:** `gdmalmacen main` + Manual Deploy (backend y frontend).

---

## 2026-11-05 (contabilidad) — Opción «una sola cuenta» (no separar el XML por producto)

El motor contabiliza cada XML **partido por producto** (cada ClaveProdServ a su 401 en ventas, o 115/601 en compras). El
usuario pidió poder **NO separar**: contabilizar la factura completa a **una sola cuenta**, como entran los respaldos
importados (una póliza por factura).

**Config (sin migración):** se reusan las **cuentas fijas** (`accounting_cuentas_fijas`) con dos roles nuevos —
`VENTA_CUENTA_UNICA` y `COMPRA_CUENTA_UNICA`—. Asignar la cuenta = activar el modo; vaciarla = volver a separar por
producto. Es **por dirección** (ventas y compras independientes) y **por empresa**.

**Motor (`polizas.service`):** `generarVentasDelMes`/`generarComprasDelMes` resuelven `cuentaPorAgrupador('*_CUENTA_UNICA')`
una vez; si existe, en el loop de conceptos **todos** caen en esa cuenta (`cod = ctaUnica ? ctaUnica.codigo : mapaProd.get(clave)`),
sumando el neto en una sola partida. El IVA (208/209 · 119.01) y las retenciones **no** cambian; el asiento cuadra igual.
Beneficio: desaparecen los «producto sin cuenta asignada» (ya no hay que mapear cada clave).

**Diagnóstico de cuadre (`diagnostico-cfdi.service`):** en modo cuenta única ya **no** marca «sin cuenta de producto»
(todo lo que tenga conceptos queda «listo»); `usaCuentaUnica()` detecta el rol.

**UI (`AsignacionCuentas.tsx`):** en las pestañas **Ventas** y **Compras**, arriba de la tabla producto→cuenta, un
recuadro **«¿Separar por producto o a una sola cuenta?»** con un selector de cuenta (ingreso para ventas; activo/gasto/
costo para compras). Vacío = separar; con cuenta = una sola (la tabla de abajo «queda en pausa»). Guarda con
`api.setCuentaFija(rol, id)`.

**Despliegue:** `gdmalmacen main` + Manual Deploy (backend y frontend).

---

## 2026-11-05 (nómina) — «Asignar desde respaldo»: conceptos de nómina toman su cuenta del respaldo (CPQ/CTLK)

Igual que en ventas/compras, pero para los ~34 conceptos de nómina. El usuario pidió **asignar solos** los conceptos
tomando las cuentas que **ya vienen en el respaldo** importado (CPQ/Contalink) y **dejar sin cuenta** los que no vengan
(los que no aparecen en los timbres del cliente).

**Problema:** «Asignar sugeridas» sólo resuelve por **agrupador SAT** (la sugerida, p. ej. 601.01). Los catálogos de
cliente de CPQ/CTLK **no** usan la numeración del SAT ni traen agrupador, así que casi todo quedaba sin cuenta.

**`autoAsignarDesdeRespaldo` (`conceptos-cuenta.service`):** casa cada concepto contra el catálogo (que vino del
respaldo) por: (1) **agrupador** == sugerida, y (2) **nombre de la cuenta** con un diccionario de palabras por concepto
(SUELDO/RAYA, ISR, IMSS, INFONAVIT, AGUINALDO, PTU, DESPENSA, FONACOT, PENSION, SOBRE NOMINA, etc.), filtrando por el
**lado** (percepción/provisión-gasto → GASTO/COSTO; deducción/provisión-pasivo/neto → PASIVO; subsidio → ACTIVO). Puntúa
y **prefiere la cuenta que el respaldo realmente USÓ** en sus pólizas (hay movimiento). **Sólo rellena vacíos** (no pisa
lo asignado a mano) y **deja sin cuenta** lo que no casa. Sirve igual para **CPQ y Contalink** porque ambos importan al
mismo catálogo/journal. Ruta `POST /nomina/conceptos-cuenta/auto-respaldo`.

**UI (`NominaReportes.tsx` → Conceptos y cuentas):** botón índigo **«Asignar desde respaldo»** junto a «Asignar
sugeridas»; corre TODOS los grupos de un golpe y muestra «N tomaron su cuenta; M quedaron sin cuenta (no venían en el
respaldo)». `api.autoAsignarConceptosDesdeRespaldo`.

Sin migración. **Despliegue:** `gdmalmacen main` + Manual Deploy (backend y frontend).

---

## 2026-11-05 (contabilidad) — Motor inteligente de codificación por RFC (v1: compras 115/601)

Spec: `E:\Banco\GDM_NEXO_Motor_Inteligente_Codificacion_RFC.md`. Se construyeron las **Prioridades 3 y 4**
(memoria/agente por RFC + rediseño de Compras 115/601 factura por factura) y el gancho de la **Prioridad 6**
(validación previa). Las Prioridades 1-2 (recuperar respaldo y ligar XML) ya existían: importadores CPQ/CTLK
y `journal_entry_cfdi`.

**Principio:** el motor **sólo LEE** pólizas (importadas y del motor); nunca las modifica. Memoria aislada por
empresa. No inventa: un concepto que no se puede atribuir a una cuenta queda «ambiguo» y no alimenta la memoria.

**Modelo (migración `2026-11-05_motor_codificacion_rfc`):** `cod_patrones` (evidencia estadística, se reconstruye
al aprender; niveles RFC_CLAVE / RFC_DESC / CLAVE / RFC con distribución de cuentas, consistencia, fechas y ejemplos),
`cod_reglas` (PROPUESTA→APROBADA/RECHAZADA/SUSPENDIDA/SUSTITUIDA, versionadas, una viva por llave),
`cfdi_concepto_cuenta` (decisión factura × concepto), `cod_auditoria`. Índice nuevo `journal_lines(uuid_cfdi)`.
«Reiniciar contabilidad» borra `cod_patrones` (pierden su evidencia) y conserva reglas y decisiones.

**Aprender (`codificacion-rfc.service.aprender`):** liga CFDI recibido ↔ póliza por las 3 vías del candado; toma los
renglones de compra (GASTO/COSTO, o ACTIVO 115-116/151-178, sin IVA/impuestos/bancos); si la póliza fue a UNA cuenta,
todos los conceptos la aprenden; si a varias, se casa concepto↔renglón por importe (±0.05) y lo demás queda ambiguo.
Pólizas de resumen (varios CFDI) sólo cuentan los renglones con su UUID. Propone reglas donde n≥3 y ≥90%, con cuenta
vigente; avisa (no toca) cuando una regla aprobada contradice la historia.

**Sugerir (jerarquía §5.2):** regla aprobada (ALTO) › proveedor+producto › proveedor+descripción (clave genérica
01010101) › producto con otros proveedores › proveedor › asignación por producto › sin evidencia. Confianza por evidencia
real (MEDIO = n≥3 y ≥90%, o n≥2 y ≥75% en el nivel específico; si no, BAJO). Detecta contradicción (BAJO, muestra
alternativas) y **cambio de política** (la cuenta reciente reemplazó a la vieja). Cuenta fuera del catálogo vigente o
de mayor → incidencia de mapeo.

**Motor de pólizas (`generarComprasDelMes`):** la cuenta de cada concepto sale de `cuentaEfectiva`: decisión del usuario ›
«una sola cuenta» › regla APROBADA › asignación por producto. El renglón dice de dónde salió («Compra 601-01 (regla RFC)»).
Una factura ya contabilizada no se recodifica (hay que descontabilizar).

**UI:** Asignación de cuentas → **Compras (115/601)** abre por omisión la **bandeja factura por factura** (estado,
sugerencia, confianza, ver XML/póliza, conceptos con cuenta por concepto, «usar» sugerencia, evidencia con pólizas de
ejemplo, «guardar como regla», aceptar en bloque ALTA / ALTA+MEDIA); la vista por producto sigue como secundaria.
Pestaña nueva **Memoria por RFC**: resumen de recuperación (pólizas, XML con/sin póliza, % relacionado, contradicciones),
botón «Aprender de la historia», reglas propuestas (aprobar/rechazar/aprobar todas), proveedores aprendidos, reglas e
historial (cambiar cuenta = nueva versión, suspender) y auditoría. **Validación contable** suma la tarjeta «Compras
codificadas»: facturas sin cuenta en el periodo hacen que no salga «todo bien».

**Rutas:** `/accounting/codificacion/{resumen,aprender,bandeja,factura,aceptar,evidencia,memoria,reglas,reglas/aprobar,reglas/:id,pendientes}`.

**Pruebas:** 16 unitarias (`codificacion-rfc.test.ts`) de la jerarquía/confianza y de `cuentaEfectiva`; `tsc` back y
front limpios. **NO se probó contra una base real** (la local no respondía): validar en dev con una empresa con respaldo
(GRUPO HCGM): Aprender → revisar propuestas → bandeja de un mes → generar compras.

**Pendiente (siguientes fases de la spec):** ventas/clientes en la memoria (el modelo ya trae `direccion`); nómina
devengo/pago/entero (§8); tabla de equivalencias catálogo origen↔vigente (hoy el respaldo se importa al mismo catálogo);
umbrales de confianza configurables por empresa.

**Despliegue:** `gdmalmacen main` + Manual Deploy (backend y frontend); la migración corre al arrancar. Front tocado ⇒
`build:hosting` para hcgm.com.mx/erp.

---

## 2026-11-09 (contabilidad) — Restauración fiel P0 §1/§2: respetar las pólizas del respaldo

Arranca el documento `E:\Banco\NEXO_Requerimientos_Recuperacion_Respaldos_Tesoreria_RFC_XML.md` por su prioridad #1:
**una factura ya contabilizada en el respaldo NO se vuelve a codificar ni aparece como pendiente de clasificar.**

**Auditoría (evidencia):**
- `reconstruirIntegral`→`alimentarAnioDesdePolizas`→`alimentarDesdePolizas` (periodos.service) **sólo LEEN** `journal_lines`
  y REEMPLAZAN la balanza derivada; **no tocan pólizas** → §2.3/§11 ya se cumplía.
- Import CPQ (`contpaqi-txt`) idempotente por `origen_uuid=p.uuid`; Contalink (`contalink-import`) por
  `origen_uuid='CTLK:'+hash` y liga el CFDI en `journal_entry_cfdi` → §2.4 (idempotencia) ya se cumplía.
- **Hueco encontrado:** los DIAGNÓSTICOS sólo miraban `journal_entries.origen_uuid=uuid`, así que una factura restaurada
  de Contalink (cuyo `origen_uuid` es `CTLK:hash`) se contaba como **pendiente / «producto sin clasificar»** (banner NIF),
  justo lo que §2.1/§2.6 prohíbe.

**Fix:** nuevo `cfdi-contabilizado.ts` con el predicado ÚNICO `cfdiYaContabilizado()` (las 3 vías de ligado:
`origen_uuid`, `journal_lines.uuid_cfdi` salvo `origen='BANCO'`, `journal_entry_cfdi`). Lo reusan: el motor
(`CFDI_SIN_POLIZA`), el diagnóstico de cuadre (`diagnostico-cfdi`: «contabilizados»/«pendientes») y el aviso de productos
sin clasificar (`compras-cuentas`/`ventas-cuentas` → `clavesProdServDe*`). Resultado: una póliza restaurada queda como
**contabilizada**, no como pendiente, y no dispara el aviso de clasificar. Sin migración.

**Pendiente del documento (orden §8):** #2 pantalla final de restauración con validaciones (§2.5) + bandeja de conflicto
(§2.4) + indicador «Contabilizada desde respaldo» (§2.6); #3 aislamiento por empresa/RFC (§5, P0); #4 descarga diaria SAT
(§6, P0); #5 memoria por RFC desde pólizas (§3, P1); #6 lector universal de estados de cuenta + carga directa (§4, P1).
Preguntas que bloquean producción en §10.

**Despliegue:** `gdmalmacen main` + Manual Deploy (sólo backend esta vez).

---

## 2026-11-09 (descarga SAT) — Auditoría §6 + «Estado de la automatización» (por qué no baja solo)

Segundo requerimiento del documento (el usuario eligió #4). **Auditoría:** el motor de descarga YA cumple casi todo §6:
- Corre en el **servidor** (cron `node-cron`), **no** depende de la pantalla: diario 6:00 CDMX + red cada 15 min + al
  arrancar (`jobs/sat-descarga-cron.ts`), encendido por `ENABLE_SAT_DESCARGA_CRON=true`.
- **Por empresa/RFC** con e.firma vigente; ventana traslapada (`diasAtras=3`, configurable); **idempotente** (por día,
  por traslape, dedupe por UUID); **parte solo** al 5003 del SAT (estado `DIVIDIDA`); estados ricos por partición
  (PENDIENTE…TERMINADA/SIN_DATOS/DIVIDIDA/RECHAZADA/FALLIDA) con **`codigo_sat`/`mensaje_sat` reales** ya mostrados en la
  UI (`ProgramacionSat.tsx`, no sólo «Con errores»); «Avanzar/ejercicio» **fragmenta mes por mes**; histórico no apaga lo
  diario (presupuesto diario). Tope de 6 años del SAT contemplado.
- **Transporte conmutable** (`transporte.ts`): por defecto **e.firma directa al SAT** (`soap.ts`); `SAT_DESCARGA_VIA=satgo`
  lo manda por **SatGo** (`satgo-transport.ts`, SatWebService, mismos códigos del SAT, requiere API Key de SatGo).

**Hueco real (§6.6 diagnóstico):** cuando el automático NO corría (faltaba la llave del almacén `SAT_VAULT_KEY`, o la
bandera, o la e.firma vencida), el cron se frenaba **en silencio** (log del servidor) y la pantalla no decía nada. **Fix:**
`estadoAutomatizacion(companyId)` + `GET /sat-descarga/automatizacion` + banner en `ProgramacionSat`: dice **«Automatización
activa»** o **«NO está corriendo»** con los **motivos exactos** (bandera `ENABLE_SAT_DESCARGA_CRON`, **`SAT_VAULT_KEY`
—que NO es `ENCRYPTION_KEY`—**, transporte e.firma/SatGo + su API key, e.firma vigente), el transporte en uso y el último
trabajo diario. `api.getAutomatizacionSat`.

**Config (aclaración al usuario):** las descargas de NEXO van por **e.firma propia** salvo `SAT_DESCARGA_VIA=satgo`. La
e.firma se guarda cifrada con **`SAT_VAULT_KEY`** (llave del almacén de descarga), distinta de **`ENCRYPTION_KEY`** (CSD/
SMTP). `ENABLE_SAT_DESCARGA_CRON=TRUE` ✅ enciende el cron; falta confirmar `SAT_VAULT_KEY`. Para ir por SatGo:
`SAT_DESCARGA_VIA=satgo` + API Key de SatGo (`SATGO_PORTAL_TOKEN`/portal). Sin migración.

**Despliegue:** `gdmalmacen main` + Manual Deploy (backend y frontend).

---

## 2026-11-09 (seguridad) — Aislamiento P0 §5: el refresco de token ya NO revierte la empresa activa

Tercer requerimiento del documento (§5, el que el usuario reportó EN VIVO: «tras ~10 min abierto se mezclan XML de otro
RFC»). **Auditoría — causa raíz encontrada:** la empresa activa viaja en el ACCESS token; «Cambiar empresa»
(`switch-company`) emite un token nuevo con la empresa elegida y el front limpia caché + recarga (correcto; además el
token vive en `sessionStorage` per-tab → dos pestañas aisladas). **PERO** al expirar el access token (~10 min) el front
llama `/auth/refresh`, y `refreshAccessToken` armaba el token nuevo con **`users.company_id` (el DEFAULT)**, no con la
empresa activa → la sesión revertía sola a la empresa por defecto y empezaba a mostrar datos de **otro RFC**. Es
exactamente §5.1/§5.5 («una renovación de token no debe cambiar la empresa activa»).

**Fix (backend, sin migración ni cambio de front):** el access token VENCIDO ya llega en el header de `/auth/refresh` (el
front lo sigue mandando). `refreshAccessToken(refreshToken, accessTokenPrevio?)` lee la empresa activa de ese token con el
nuevo helper **`verifyTokenIgnoreExpiration`** (verifica la FIRMA —la puso el servidor, es de fiar— pero ignora la
expiración) y la conserva (empresa, grupo de trabajo, módulos extra); sólo cae a `users.company_id` si no hay token previo
válido. El controlador lo pasa desde `req.headers.authorization`. Resultado: una sesión que cambió de empresa se mantiene
en ESA empresa a través de los refrescos; no revierte ni mezcla RFC.

**Auditoría — lo que YA estaba bien:** consultas de `cfdi_recibidos`/pólizas acotadas por `company_id` (del JWT);
`switch-company` valida pertenencia contra `user_companies`; front `qc.clear()`+recarga al cambiar; token per-tab.
**Pendiente del §5 (mayor):** barrido app-wide de TODA consulta/caché/proceso sin `company_id` (§5.4/§5.6) como auditoría
aparte.

**Despliegue:** `gdmalmacen main` + Manual Deploy (sólo backend).

---

## 2026-11-09 (contabilidad) — Documento §4/§3/§2.6: estados de cuenta, memoria por RFC y «desde respaldo»

Cierre de los requerimientos #6, #5 y #2b del documento, auditando primero (§7).

**#6 — Estados de cuenta → Tesorería (§4):** el flujo de UNA sola carga YA existía (`POST /treasury/bancos/estados` toma
el PDF directo con `textoDePdf` y carga a Tesorería; el CSV es respaldo OPCIONAL) y el dedupe es por reemplazo de
(cuenta,año,mes). Se alineó el **formato canónico de 7 columnas** del §4.2: plantilla Excel `Fecha · Folio · Descripción ·
RFC · Depósito · Retiros · UUID` (+ Saldo opcional), lector `movimientosDeExcel` capta Folio→referencia (Descripción/
Depósito/Retiros ya mapeaban por sinónimo, retrocompatible), CSV `csvDeEstado` emite las 7 columnas primero y
`detalleEstado` trae el RFC del CFDI conciliado. **Pendiente (necesita las muestras reales):** parsers de PDFs que fallan
y OCR de escaneados (§4.4).

**#5 — Memoria por RFC (§3): YA estaba implementada y conforme.** `codificacion-rfc.service` aprende de las pólizas del
PROPIO cliente por las TRES vías de liga (incl. respaldos CTLK/CPQ), sugiere por concepto con niveles de confianza
(ALTO/MEDIO/BAJO/SIN_EVIDENCIA), muestra EVIDENCIA (`/codificacion/evidencia`), no inventa sin evidencia, NO recodifica lo
ya contabilizado (estado CONTABILIZADA) y distingue motor vs respaldo (`polizaDelMotor`). Rutas `/accounting/codificacion/*`
(resumen/aprender/bandeja/factura/aceptar/evidencia/memoria/reglas) + página `CodificacionRfc.tsx`. La «memoria vacía» que
veía el usuario = falta correr **«Aprender de la historia»** una vez. (Extensión pendiente, fuera de §3: ventas/nómina.)

**#2b — «Contabilizada desde respaldo» (§2.6):** el diagnóstico de cuadre (`diagnostico-cfdi`) ahora separa
`contabilizados` en **`desdeRespaldo`** (ya traían póliza del respaldo, no las generó el motor) vs motor; el panel «Cuadre
de XML» (`PolizasLista.tsx`) lo muestra («N desde respaldo», índigo). Complementa el candado de #1 (una factura del
respaldo no aparece como pendiente). **Pendiente de #2 (requiere decisiones §10 Q1/Q2):** pantalla final de restauración
con validaciones completas (§2.5) y bandeja de conflicto por llave de origen estable (§2.4).

Sin migración. **Despliegue:** `gdmalmacen main` + Manual Deploy (backend y frontend).

---

## 2026-11-09 (documento §10) — Decisiones del usuario aplicadas: horario/ventana SAT + validaciones de restauración

Verificación de los 2 PDF del usuario: **MercadoPago (CLAUDIA, oct) CUADRA** (361 movs, 986.44→750.55, dep 19,910.11 /
ret 20,146.00). **HSBC RAMON (oct) es un PDF ESCANEADO** (sin capa de texto): no es bug del parser de HSBC (funciona con
texto/mojibake) — es la vía OCR del §4.4, que el servidor no tiene. Salida hoy: PDF digital del portal HSBC, o plantilla
de Excel (7 columnas). OCR de escaneados = pendiente de infraestructura.

Respuestas §10 del usuario, aplicadas:
- **§6.4 horario SAT → madrugada 3:00 CDMX** (antes 6:00): `jobs/sat-descarga-cron` (job diario + log). La ventana
  traslapa, así que pedir de madrugada no deja huecos.
- **§6.3 ventana → 4 días (día actual + 3 atrás)**: `crearTrabajoDiario` ahora incluye HOY (antes hasta ayer). El
  «respaldo a 1 día» es automático: el motor parte la solicitud al 5003 del SAT (estado DIVIDIDA) por partición, hasta
  por día. (`diasAtras` configurable por empresa.)
- **§2.4 re-importar = «siempre omitir lo que ya existe»**: NO se necesita bandeja de conflicto; el dedupe que ya tienen
  los importadores (CTLK por hash de contenido, CPQ por origen_uuid) ES «siempre omitir lo que ya existe». Sin código.
- **§2.5 validaciones de la restauración (CPQ+CTLK)**: el reporte del importador Contalink ahora trae **total de cargos /
  abonos** (del respaldo declarado) + **diferencia** y las **cuentas sin homologar** (las que no están en el catálogo y
  omiten una póliza); el mensaje de la ruta los muestra. Demuestra que NEXO reprodujo la historia del respaldo.
- **§3 (7 columnas) y §6 (selector de empresa):** ya implementados como recomienda el documento.

Con esto quedan atendidos los 6 requerimientos del documento (los P0/P1 implementados o confirmados; pendientes acotados:
OCR de PDFs escaneados y parsers de bancos sin muestra). Sin migración. **Despliegue:** `gdmalmacen main` + Manual Deploy.

---

## 2026-11-09 (contabilidad) — «Resultado del ejercicio 2025/2026/2027» (305.03 integral) en todas las empresas

Pedido del usuario: agregar en el catálogo de TODAS las empresas la cuenta «Resultado del ejercicio» de 2025, 2026 y
2027, DESPUÉS de las cuentas de resultado existentes, con el agrupador **«resultado integral»** (porque aún no se sabe si
habrá utilidad o pérdida). Agrupador SAT encontrado (no asumido): **305.03 «Resultado integral del ejercicio»**
(catalogo-sat.data.ts) — frente a 305.01 utilidad / 305.02 pérdida.

- `cierre-ejercicio.service.crearResultadoIntegralEjercicio(companyId, anio)`: reusa la lógica del cierre (busca el padre
  donde viven los resultados de otros años; si no hay, el control 305) y crea «Resultado del ejercicio {año}» con
  agrupador 305.03, naturaleza heredada, vía `siguienteCodigoHijo` (queda DESPUÉS de las existentes). Idempotente.
  `crearResultadoIntegralTodas(anios=[2025,2026,2027])` lo corre en todas las empresas con catálogo y reporta por empresa.
- Ruta SUPER_ADMIN `POST /admin/companies/resultado-integral` (body {anios?}).
- UI: botón **«Resultado 25-27 a todas»** en Súper Admin → Empresas (junto a «Activar cumplimiento a todas»);
  `api.adminCrearResultadoIntegral`.

**Restauración de respaldos (reafirmado con el libro diario real de CTLK, 8.4 MB .xls):** el parser lee el .xls viejo
(OLE2) sin problema en 1.7 s → 4,255 pólizas · 28,933 movimientos · 2,396 CFDI ligados · ejercicios 2019–2025. **Las
pólizas pasan TAL CUAL** (el importador conserva cargo/abono por partida; NO recodifica desde el XML). El aviso de
«productos sin clasificar» ya EXCLUYE las facturas con póliza (fix §2.6, commit 2ae1fd8) — sólo queda para CFDI que NO
tienen póliza en ningún respaldo. Ni el formato ni el tamaño del respaldo son el problema.

Sin migración. **Despliegue:** `gdmalmacen main` + Manual Deploy (backend y frontend).

---

## 2026-11-09 (varios) — Borrado masivo de respaldo, factura global OK, 32-D desde SatGo, PDF de autofacturación

- **Factura global:** el usuario confirma que **YA FUNCIONA** (timbrado con nodo InformacionGlobal). Cerrado.
- **Lector 32-D IMSS:** decisión del usuario — se **toma el documento que baja SatGo** (`imssoc`), NO se construye el
  parser manual del PDF. El de SatGo se deja tal cual.
- **Autofacturación:** se entregó un PDF breve de puesta en vivo (registrar enajenantes → capturar rol SAT → empresa en
  PRODUCCIÓN → PAC con servicio de adquirentes → capturar/timbrar; probar antes en PRUEBAS).
- **Reinicio de contabilidad MASIVO (prueba de respaldo):** botón en Súper Admin → Empresas, DESHABILITADO por defecto,
  que se ARMA con **doble clic + contraseña de superadmin** (verificada en el servidor con bcrypt contra `password_hash`);
  armado aparecen checkboxes por empresa + «Ejecutar reinicio (N)», reinicia catálogo/pólizas/saldos (CONSERVA XML) de las
  marcadas y se **deshabilita solo** al terminar. Rutas `POST /admin/companies/verificar-password` y
  `/reiniciar-contabilidad-masivo` (re-verifica la contraseña), reusa `resetContab.reiniciarContabilidad`; auditado.

Sin migración. **Despliegue:** `gdmalmacen main` + Manual Deploy (backend y frontend).

---

## 2026-11-11 (contabilidad) — Pólizas reconstruida como HUB de pestañas (Ventas/Compras/Pagos/Depreciaciones/Nómina/Libro diario)

Pedido del usuario a lo largo del día: la pantalla de Pólizas se veía confusa («sólo aparece el pasivo») y quería ver y
contabilizar cada movimiento en su lugar. Se reconstruyó `contabilidad/polizas` como un **hub de pestañas**
(`PolizasHub.tsx`), SIN tocar el motor: reutiliza la vista de comprobantes, el `AsientoModal` y la pantalla consolidada
de siempre (que quedó como pestaña **Libro diario**). Referencia completa en `docs/POLIZAS_PESTANAS.md`.

**Acomodo común (como lo pidió):** Fecha · Folio · Nombre · Cuenta · [2ª cuenta] · Subtotal · IVA · Total · 👁 ver
póliza · estado. **Sin UUID** (y sin RFC en las de pago). Sumatorias al final. Ícono de estado NUEVO a juego con los de
comprobantes (documento con sello verde = codificada / con puntos ámbar = pendiente). Botón «Generar/Contabilizar»
siempre visible; las pestañas **auto-contabilizan al abrir el periodo** (idempotente).

- **Vista de comprobantes** (`listarComprobantesVista`) ahora trae `subtotal`, `descuento`, `cuenta_contable_2` y
  `contabilizado` (predicado único `cfdiYaContabilizado`), para pintar IVA y estado por renglón.
- **Ventas**: combo de cliente (105) que ALIMENTA el asiento — `generarVentasDelMes` prefiere la `cuenta_contable`
  capturada sobre la resolución por RFC; si no la conoce, queda pendiente.
- **Compras**: DOS combos — Cuenta=proveedor (201/205, `cuenta_contable`) y 2ª cuenta=gasto/compra/activo
  (`cuenta_contable_2`, **columna nueva**, migración `2026-11-11_cfdi_cuenta_contable_2.sql`). Si se captura la 2ª
  cuenta, toda la factura va a ESA cuenta (cuenta única por factura); si no, parte por producto.
- **Pagos de ventas** (`PagosContabilizar` modo cobros): procesa REP emitidos (`cobro_cfdi_v1`) **y genera el cobro de
  las ventas PUE** que no tenían uno — nuevo `generarCobroPue`/`generarCobrosPueDelMes` (espejo de `generarPagoPue`):
  Cargo Banco 102 + Cargo 209 «IVA por pagar» / Abono Cliente + Abono 208 «IVA pagado». Idempotente `COBROPUE:uuid`;
  IVA del XML o de subtotal/total si es migrada. Arregla «el ojo mostraba la misma venta».
- **Pago de compras** (modo pagos): REP recibidos + `generarPagoPue`. Asiento Cargo Proveedor + Cargo 118 / Abono Banco
  + Abono 119 — ya era correcto, no se tocó el motor.
- **Nómina** dividida en **emitida** (baja las pólizas del módulo: corridas + finiquitos) y **recibida** (CFDI tipo N
  recibidos = la nómina/asimilados que te pagan). Recibida: nuevo `nominaRecibidaContabilizable`/
  `generarPolizaNominaRecibida` (+ bulk) en `nomina-pf.service`, reusa el parser del complemento 1.2. Asiento: Cargo
  Banco (neto) + Cargo ISR a favor / Abono Ingreso por nómina (700/401 por clase); cuentas de Asignaciones, pendiente si
  faltan. Idempotente `NOMREC:uuid`. Control de mes/año compartido.
- **Libro diario** → HOJA: tabla plana, un renglón por póliza, ordenada por fecha+folio; detalle con el ojo. (Formato
  final por definir.)
- **Timbrado → contabilidad**: se CONFIRMÓ que ya existía y funciona (`pac.service.postTimbradoEmitido`: indexa + dispara
  póliza por `soloUuid`, I→venta, P→cobro). La **descarga SAT → contabilidad** la cubre el auto-contabilizar de las
  pestañas al abrirlas (un hook server-side post-descarga queda opcional).

**Decisiones de IVA (confirmadas por el usuario tras un par de lapsus):** Pago de ventas = Cargo 209 «IVA por pagar» /
Abono 208 «IVA pagado». Pago de compras = Cargo 118 «IVA acreditable» / Abono 119 «IVA por acreditar». El devengo de
ventas sigue PUE→208 / PPD→209 (no se cambió).

**Migración:** `2026-11-11_cfdi_cuenta_contable_2.sql` (idempotente). **Front tocado ⇒ regenerar ZIP `build:hosting`.**
**Despliegue:** `gdmalmacen main` + Manual Deploy (backend y frontend). Commits: `60d096e`, `0584231`, `a694297`,
`027797e`, `1010d33`, `83e8cc9` (+ `cb4a0cb`, `151c874` de UI de catálogo/permisos). Ver `docs/POLIZAS_PESTANAS.md`.

**Fix (mismo día, `c981731`):** la lista decía «codificada» pero el ojo «sin póliza». Causa: `asientoPorUuid`
buscaba la póliza sólo por `origen_uuid` y `journal_lines.uuid_cfdi`, NO por `journal_entry_cfdi` (3ª vía, la de
los respaldos CPQ/CTLK) — mientras que `cfdiYaContabilizado` (que marca «codificada») sí la usa. El ojo ahora busca
por las 3 vías. Diagnóstico de fondo: las facturas que salen «codificada» sin póliza visible están **ligadas a un
respaldo de OTRO periodo**, por eso el motor no las re-genera y no salen en el Libro diario del mes. Nuevo botón
**«Recodificar respaldo»** en Ventas/Compras (`recodificarPeriodo`): desliga el enlace SÓLO de los CFDI del mes SIN
póliza propia (no borra pólizas) y recodifica (en Compras dispara también el pago PUE). Nómina recibida: ahora sólo
exige la cuenta de INGRESO; ISR a favor/otras opcionales.

---

## 2026-11-16 (contabilidad) — Correcciones pendientes del menú Pólizas + depreciación de autos + limpieza de catálogo

Dos listas del usuario tras usar el hub de Pólizas en real. La **Lista A** (7 «correcciones pendientes») y parte de
la **Lista B** ya quedaron en commits previos del día; aquí se cierra lo que faltaba de la Lista B (#1, #2-limpieza,
#3, #4, #6-PDF). Todo con `tsc --noEmit` verde en back **y** front (no sólo `vite build`).

**Lista A — Correcciones del menú Pólizas (commits `629cab3`, `bdfeb2f`, `cce59c2`):**
- **Cobro de ventas — IVA correcto:** Cargo «IVA por pagar» (208.01) / Abono «IVA pagado» (209.01).
- **Barra de Descontabilizar / Libro diario** reorganizada: se ocultó el bloque verde, quedaron «Contabilizar» +
  «Descontabilizar», mes/año; se permite descontabilizar **Nómina recibida**; el importador CPQ al final.
- **Fix `syntax error at or near "ESCAPE"`** al descontabilizar (cada LIKE con su propio ESCAPE) y el mes arranca
  vacío hasta que el usuario contabiliza (sin tocar los motores automáticos).
- **Cancelación pasiva** completada en facturas de venta (líneas de IVA).
- **Depreciaciones — «Generar pólizas»** con el mismo lugar/color que Compras/Ventas.
- **Barras de avance 0-100 %** en Catálogo y Pólizas (`BarraProgreso`); **límite de subida 25 MB** (antes 16).
- **Export del Libro diario a Excel por rango de fechas** (`libro-diario-excel.service.ts`, `GET /accounting/polizas/excel`).

**Lista B — parte ya cerrada antes (commits `abac0c2`, `95ddfbb`):**
- **#7 Al editar una factura se respetan sus impuestos** (el efecto «adoptar preset del cliente» pisaba el IVA
  guardado; se fija con `clienteOriginalRef`). Ver [[factura-editar-impuestos]].
- **#8 Precio unitario a 6 decimales** (`fmtPrecio`), para que el total cuadre a 2 al timbrar.
- **#9 El folio borrado continúa la secuencia real**: `getAndIncrementInvoiceFolio` = `MAX(folio)+1`, así el folio de
  un borrador borrado se REUTILIZA (los timbrados nunca se borran; `companies.service.getAndIncrementInvoiceFolio`).
- **#6 (tesorería) Reorden de pestañas** a Bancos · Cuentas por pagar · Pagos programados; **«Cobros y pagos» oculto**
  (era `PolizasCobroPago`, duplicado del hub de Pólizas).
- **#2 (validador) Catálogo de Contalink**: `esCodigoCuentaValido` rechaza folios/fechas colados como cuenta
  («2026-05-C-44»), orden NUMÉRICO (no alfanumérico).

**Lista B — cerrado HOY:**

**#3 Proponer agrupadores SAT desde la pantalla de import.** Tras importar el catálogo de Contalink, si quedan cuentas
sin dígito agrupador, la pantalla verde abre **solo** el asistente «Proponer agrupadores» (el MISMO de Catálogo:
`ModalProponerAgrupador`, ahora exportado) y deja un botón para reabrirlo. Compara con el Anexo 24 y aplica el
agrupador con un clic. `ImportarContalink` usa `useMascara()` + el modal reutilizado.

**#4 «Reconstruir el respaldo» dentro de la pantalla verde.** La reconstrucción integral dejó de vivir en una tarjeta
suelta: ahora aparece DENTRO del resultado verde (tanto del respaldo `Reporte` como del import de Contalink), justo
donde el usuario acaba de importar. `ReconstruirIntegral` ganó una variante `compacto`; la tarjeta suelta se ocultó.

**#1 Depreciación de AUTOS — se revisó y reforzó el algoritmo.** Dos causas reales:
- **Raíz: no se depreciaban los activos de catálogos IMPORTADOS.** El motor resolvía las cuentas de gasto (701.x) y
  acumulada (171.x/183.x) por CÓDIGO exacto; un catálogo de Contalink/CPQ las numera distinto, así que la depreciación
  se quedaba «sin asentar». Ahora `resolverCuentaPorCodigoOAgrupador` y `resolverOCrearAcumulada` buscan **por el
  AGRUPADOR SAT** (701/702 gasto; 171/183 acumulada) cuando el código exacto no existe — que es justo lo que llena el
  «Proponer agrupadores». Ata #2/#3 con #1.
- **Fiscal: tope deducible de automóviles (LISR 36-II).** La depreciación CONTABLE va sobre el 100 % del MOI, pero la
  DEDUCIBLE de un automóvil está topada ($175,000 combustión / $250,000 eléctrico-híbrido). Se agregó
  `tope_deducible` por activo (migración `2026-11-16_activo_tope_deducible.sql`, NULL = sin tope), `calcularDepreciacion`
  devuelve deducible / no-deducible, la detección **sugiere** el tope sólo para autos de pasajeros (no camiones/pick ups/
  autobuses), y la cédula lo muestra y lo deja **editar** (modal). El asiento contable NO cambia (sigue al 100 % del
  MOI, NIF C-6); el no-deducible queda para conciliar en la anual. Ver [[activo-fijo-depreciacion]].

**#2 (limpieza) Limpiar cuentas «raras» que YA habían entrado.** El validador frena las nuevas; esto limpia las viejas.
Botón **«Limpiar cuentas raras»** en Catálogo (`limpiarCuentasConCodigoInvalido`): previsualiza, confirma con el
detalle y **borra** las de código inválido que estén vacías (deja lápida en `accounting_cuentas_excluidas` para que el
re-import no las recree) y **desactiva** (sin borrar) las que tengan movimientos o subcuentas, para reasignarlas a mano.
El validador se movió a un util compartido `codigo-cuenta.util.ts` (lo reusan el importador y la limpieza).

**#6 PDF «Funciones ocultas».** `scripts/funciones-ocultas-pdf.mjs` genera `docs/FUNCIONES_OCULTAS.pdf` con el
inventario de lo que se ocultó/retiró del menú (Cobros y pagos, Pólizas de venta/compra, Reorganizar terceros,
PanelAnalisis, Reconstruir suelto, pestañas Clientes/Proveedores de Asignación, prepago, hub Cumplimiento→Panel fiscal),
con DÓNDE está y CÓMO reactivarlo (casi todo = quitar un `false &&`).

**Migraciones:** `2026-11-16_activo_tope_deducible.sql` (idempotente). **Front tocado ⇒ regenerar ZIP `build:hosting`.**
**Pendiente de la Lista B (grande, documentado en PENDIENTES):** #5 carga masiva de estados de cuenta del año (1-12
PDFs/zip → hoja → por mes → balanza) y #10 complemento de pago con >1 factura (pantalla nueva en Facturas). Commits de
hoy: ver `git log`. Ver [[polizas-hub-pestanas]].

## 2026-11-16 (contab./facturas) — «Network Error» del import de Contalink + Complemento de pago multi-factura (#10)

Dos cosas pedidas a la vez. `tsc --noEmit` verde en back **y** front; ZIP `build:hosting` regenerado.

**1) Recuperación de pólizas de Contalink marcaba «Network Error».**
> ⚠️ **SUPERADO — este «latido» resultó una REGRESIÓN que tumbaba el backend. NO repetir.** Ver la entrada siguiente
> del 2026-11-16 («El latido del import TUMBABA el backend…») y `docs/ERRORES_Y_SOLUCIONES.md` §1. Se deja aquí el
> relato para que quede el error documentado, no como solución vigente.

Causa real: el import corre TODO síncrono en una
sola petición (parsea el libro completo y por cada póliza abre transacción = `BEGIN`+SELECT folio+INSERT asiento+N
INSERT líneas+`COMMIT`, más el SELECT de idempotencia por póliza y un INSERT por CFDI). Para ~6,000 pólizas son decenas
de miles de round-trips → tarda minutos → mientras el server trabaja NO fluye ningún byte y el proxy/entorno cierra la
conexión «inactiva» → axios lo reporta como `Network Error` aunque el proceso siga vivo (el import YA es idempotente:
re-subir continúa). Arreglo en tres piezas (el (1) fue el error):
- **`responderConLatido(res, work)`** (nuevo en `middleware/errorHandler.ts`): manda un **espacio** (blanco válido en JSON)
  cada 15 s para que la conexión nunca quede inactiva y al final escribe el JSON real; `JSON.parse` ignora el blanco
  inicial, así que axios lo parsea igual y el contrato `{success,data,message}` NO cambia. Si falla a media corrida y ya
  se enviaron espacios, responde 200 + `{success:false,message}` (ya no se puede cambiar el status). Envuelve **ambas**
  rutas de Contalink (`/contalink/polizas` y `/contalink/catalogo`).
- **Re-subido RÁPIDO:** `importarPolizasXls` precarga en un `Set` TODAS las firmas `CTLK:*` ya asentadas (1 consulta) y la
  idempotencia por póliza pasa de un SELECT cada una a una comparación en memoria. Es justo el camino de recuperación:
  tras un corte, la 2ª corrida salta lo ya hecho en segundos.
- **Front:** `importarContalink*` tratan `success:false` como error (y `timeout:0`, el latido mantiene viva la conexión).

**2) #10 Complemento de pago con VARIAS facturas (pantalla nueva).** El MOTOR ya existía: `construirPagos20` (builder
Pago 2.0) y `createPayment` ya aceptan `documentos[]` → UN CFDI tipo P con varios `DoctoRelacionado`, timbrado, con todas
las validaciones (mismo cliente, saldo real total−pagos−NC, parcialidad por factura, no repetir factura, multimoneda).
Lo único que faltaba era una pantalla que ARRANCARA DEL DEPÓSITO. Se agregó a **Facturas → Complementos de Pago**
(`Payments.tsx`) el botón **«Nuevo complemento»** → modal: eliges **cliente** (sólo los que tienen facturas por cobrar),
capturas **fecha / forma de pago / banco-referencia**, y ves **todas sus facturas PPD con saldo**; puedes teclear el
**monto del depósito** y **«Repartir en las más viejas»** (tope por saldo) o marcar/editar a mano; el resumen muestra
total aplicado y facturas, y **«Timbrar complemento»** llama a `createPayment({documentos,…})`. **Una sola moneda por
complemento** (MonedaP es única en el Anexo 20); el caso «factura en otra moneda cobrada en pesos» sigue en «Registrar
pago» de la factura (ahí está el campo de TC). El alta por UNA factura no cambió. Ver [[complemento-pago-multimoneda]],
[[importador-contalink-ctlk]].

## 2026-11-16 (contab.) — El «latido» del import TUMBABA el backend; se reemplazó por trabajo en segundo plano

**Regresión real (la que avisó el usuario: «arreglas uno y rompes dos»).** El `responderConLatido` del arreglo anterior
escribía un espacio al socket cada 15 s DENTRO de un `setInterval`. Si la conexión se cerraba a media corrida (que es
justo cuando «hace falta»), ese `res.write` provoca un evento **`'error'` ASÍNCRONO del stream SIN listener** →
Node lo eleva a `uncaughtException` → el handler global de `index.ts` hace **`process.exit(1)`** → **se cae TODO el
backend**, no sólo el import: por eso también salía «No se pudo cambiar de empresa — Network Error». Diagnóstico con
`GET /health` del backend desplegado: corría el commit del fix pero **`uptime` se reiniciaba en ciclo y daba 502** =
crash-loop. (El parser NO tenía la culpa: se corrió el archivo real del usuario — 598 pólizas, 3 412 movs, 223 CFDI en
**107 ms**, 0 descuadres.)

**Arreglo correcto — trabajo en SEGUNDO PLANO + sondeo (sin request largo, sin escribir a sockets, cero crash):**
- `import-jobs.ts` (nuevo): registro en memoria de trabajos (`crearImportJob`/`getImportJob`/`correrImportEnFondo`).
  `correrImportEnFondo` difiere con `setImmediate` (para que el `res.json(jobId)` salga antes del parseo síncrono) y
  envuelve el trabajo en `.then/.catch`: **un error NUNCA escapa**, se guarda en el job (no puede tumbar el proceso).
- El POST de `/contalink/polizas` y `/contalink/catalogo` **arranca el trabajo y responde al instante con `{ jobId }`**.
  Nuevo `GET /contalink/importar/:jobId` (aislado por empresa) devuelve estado/avance/resultado.
- `importarPolizasXls`/`importarCatalogoXls` reciben un `onProgress(procesadas,total)` opcional (sólo asignaciones).
- Front (`api.importarContalink*`): suben el archivo (upload = 0-40 %), obtienen `jobId` y **sondean** el avance
  (40-99 %) hasta `listo`/`error`; el sondeo **tolera reinicios** (reintenta) y un 404 = el job se perdió → «vuelve a
  subir, no se duplica». Se **eliminó `responderConLatido`** de `errorHandler.ts`.
- **OOM de un archivo GIGANTE es lo único que aún puede matar el proceso** (el parseo de un `.xls` enorme es síncrono):
  para eso, exportar el libro **por año** (idempotente, aditivo) o subir la RAM de Render. `tsc` verde back+front; ⇒ ZIP.
Ver [[importador-contalink-ctlk]].

## 2026-11-17 (contab.) — Verificación del import + correcciones de supuestos (sin código)

Turno de **análisis y documentación** (el usuario pidió documentar errores/soluciones antes de reportar, y no tocar el
error de BD nuevo —queda para después—). Hallazgos con datos, no suposiciones:
- **La regresión del import YA está corregida y CONFIRMADA en vivo.** El «Network Error» que seguía apareciendo era de
  ANTES del despliegue (crash-loop del latido). Verificado: `GET /health` → **uptime 10 h sin reiniciarse** en `eaa3dba`;
  **preflight CORS** del POST desde hcgm.com.mx permitido; `GET /contalink/importar/:jobId` existe (401); el **bundle del
  frontend en vivo** trae el código nuevo (`contalink/importar`, `esperarImportacion`). Acción para el usuario: **hard
  refresh (Ctrl+F5)** por si el navegador cachea un bundle viejo, y re-probar (barra de avance → verde).
- **Supuesto del OOM CORREGIDO:** medí el parseo → 768 KB añade ~15 MB, **8 MB ≈ 150 MB** (muy por debajo de 512 MB).
  Sumado a las 10 h estable, **el archivo grande NO revienta la RAM ni tumba el proceso**; sólo tarda minutos en el bucle
  de BD. Se **descartó** la tarea de «importador por lotes» (no hace falta).
- **Decisión #5 (estados de cuenta):** NO subir 12 PDFs ni un ZIP de un jalón (bultos = problemas). Se queda **uno a la
  vez** con el extractor que ya existe. Actualizado en PENDIENTES.
- Doc nuevo `docs/ERRORES_Y_SOLUCIONES.md` §1 ampliado con la verificación; memorias al día. Sin cambios de código ⇒ sin ZIP.
Ver [[importador-contalink-ctlk]], `docs/ERRORES_Y_SOLUCIONES.md`.

## 2026-11-17 (contab.) — El libro GIGANTE de Contalink SÍ era OOM; reducida la memoria del parseo

**Me equivoqué antes al decir «no es OOM».** Medí sólo la memoria RETENIDA tras el parseo, no el PICO. Al subir de verdad
el libro de **todos los años (~8 MB)**, el parseo síncrono del `.xls` **pasa los 512 MB** del plan starter → el OS mata el
proceso → crash-loop. Confirmado en `/health`: con `1f7d3e2` desplegado, uptime ~113 s y luego **502** mientras el usuario
importaba. Las dos capturas cuadran: como el parseo corre en `setImmediate` (el POST ya devolvió el `jobId`), el **sondeo**
falla → «Se perdió la conexión con el proceso de importación»; y un POST durante el reinicio → «Network Error».

**Arreglo — bajar la memoria del parseo, SIN tocar la máquina de estados (bajo riesgo):**
- `XLSX.read(..., { cellFormula:false, cellHTML:false })`: no genera fórmulas ni HTML por celda → mucha menos RAM/celda.
- `sheet_to_json(..., { blankrows:false })`: **no materializa las filas VACÍAS** (son no-ops para la máquina de estados);
  en un libro con miles de blancos entre bloques eso quita el grueso del arreglo.
- `delete wb.Sheets[nombre]` tras procesar cada hoja: no deja TODAS las hojas en RAM a la vez.
- **Medido:** memoria del parseo **14.6 → 7.7 MB (~mitad)** en el archivo de prueba, con **salida IDÉNTICA** (598 pólizas,
  3 412 movs, 223 CFDI, 0 descuadres). `tsc` back verde. **Backend-only ⇒ sin ZIP**, sin migración.
- **Si aun así un libro es demasiado grande:** exportar **por AÑO** (idempotente, aditivo) o **subir la RAM** (plan
  Standard) — eso lo resuelve para cualquier tamaño. Re-probar los `libro-diario (2)/(3).xls` tras desplegar.
Ver [[importador-contalink-ctlk]], `docs/ERRORES_Y_SOLUCIONES.md` §1.

## 2026-11-17 (contab.) — Dedup de cuentas de terceros POR NOMBRE + auto-sugerir la cuenta por nombre en Ventas/Compras

Pedido del usuario (3 pasos) ahora que ya hay catálogo importado: 1) identificar cuentas con la MISMA razón social (unas
con «SA de CV», «S de RL», «SC»…, otra sin), elegir la **limpia** (sin forma legal); 2) **traspasar** los movimientos de
las demás a la limpia (en «Cuentas duplicadas»); 3) **auto-sugerir** la cuenta del cliente/proveedor por nombre en
Ventas/Compras, para capturar sólo el gasto.

**Normalización compartida** `razon-social.util.ts` (`normBasico`/`normRazon`/`sinFormaLegal`): MAYÚSCULAS sin acentos/
puntuación y, **sólo al final**, quita la forma legal (SA DE CV, S DE RL DE CV, SAPI DE CV, SAS, SC, AC…). Nunca toca un
«DE»/«CV» en medio del nombre. (Replicado en el front: `normRazon` en `DocsContabilizar.tsx`.)

**Pasos 1+2 — «Cuentas duplicadas» con pestaña «Por nombre»** (`cuentas-duplicadas.service`):
- `detectarPorNombre`: clientes 105 / proveedores 201/205 (de movimiento) agrupados por `normRazon`; **canónica = la
  limpia** (sin forma legal), a igualdad la de más hijos→movimientos→antigua. Sólo grupos de 2+. Solo lectura (revisable).
- `fusionarPorNombre`: reusa el traspaso `fusionarPares` (movimientos, saldos, hijos, FKs, borra el dupe) con
  **`aperturaRepetida=false`**: como son cuentas DISTINTAS del mismo tercero, el saldo inicial/final se **SUMA** (no se
  toma el mayor como en el dedup por código, donde la apertura está repetida). Rutas `GET/POST
  /cuentas-duplicadas/por-nombre[/fusionar]`. Front: `CuentasDuplicadas.tsx` con toggle Por código / Por nombre.
- **Después de fusionar: Balanza → «Reconstruir año».**

**Paso 3 — «Sugerir cuentas por nombre» en Ventas/Compras** (`DocsContabilizar.tsx`, frontend-only, reusa el guardado que
ya existe): botón que, para las filas SIN cuenta, busca la razón social del documento (`contraparte_nombre`) en el
catálogo de clientes/proveedores (`ctas.cliente`/`proveedor`) por `normRazon` y rellena la 1ª columna (cuenta del
tercero). Queda sólo capturar la 2ª cuenta (gasto/ingreso). Tip: fusionar antes las duplicadas para que haya UNA por
tercero.

`tsc` verde back+front; **front tocado ⇒ ZIP**. Sin migración. Ver [[contabilidad-dedup-nombre-sugerencia]],
[[contabilidad-terceros-numeracion]], [[motor-codificacion-rfc]].

## 2026-11-17 (contab.) — Import Contalink: carga HOJA POR HOJA (anti-OOM más fuerte)

El archivo de 8 MB **seguía tumbando el backend** pese a la reducción anterior (lean + blankrows): el pico de memoria era
cargar el libro ENTERO en el workbook. Arreglo fuerte en `parsearPolizasXls`/`parsearCatalogoXls`: **se cargan los NOMBRES
de hoja primero** (`XLSX.read(..., {bookSheets:true})`, barato) y luego **UNA hoja a la vez** (`XLSX.read(..., {sheets:[nombre]})`);
el workbook de cada hoja sale de alcance y el GC lo libera antes de la siguiente. Así el pico es ~UNA hoja + el buffer, no
el libro completo. El estado del parseo (cur/inCfdi) persiste entre hojas → una póliza partida entre hojas no se pierde.
**Salida IDÉNTICA** verificada (598 pólizas, 3 412 movs, 223 CFDI, 0 descuadres). `tsc` back verde. **Backend-only ⇒ sin ZIP.**
Honesto: no pude probar el archivo real de 8 MB; si aun así truena, lo seguro es **subir por AÑO** (idempotente) o **subir la
RAM** (plan Standard, lo resuelve para cualquier tamaño). Ver [[importador-contalink-ctlk]], `docs/ERRORES_Y_SOLUCIONES.md` §1.

## 2026-11-17 (contab.) — Fix dedup (no mezclar clientes/proveedores) + confirm centrado + orden/color en Pólizas

Tras usar el dedup por nombre, 3 arreglos (de un lote más grande del usuario):
- **BUG del dedup por nombre (importante):** agrupaba SÓLO por nombre, así que juntaba la cuenta de CLIENTE (agrupador 105,
  por cobrar) con la de PROVEEDOR (201/205, por pagar) del mismo tercero (p. ej. AGUSTIN LARA: 1-1-30-13 con 2-1-87-00) →
  «Concentrar todas» habría mezclado un saldo deudor con uno acreedor. Fix: `detectarPorNombre` ahora agrupa por **(LADO,
  nombre)** —`lado` = 105 ⇒ cliente, 201/205 ⇒ proveedor—. Un tercero que es cliente Y proveedor conserva sus DOS cuentas.
- **Confirm centrado (#2 parcial):** la pantalla «Cuentas duplicadas» usaba `window.confirm` (el feo «JavaScript de
  hcgm.com.mx»); ahora usa `confirmar()` (modal centrado que ya existía). Quedan ~40 `window.confirm` más en la app → barrido
  dedicado pendiente.
- **Pólizas (Ventas/Compras) — orden + color:** encabezados **Fecha** y **Cliente/Proveedor** clicables para **ordenar**
  (alterna ▲/▼); además esas dos columnas quedan con **color** (ámbar la fecha; esmeralda/azul el nombre) para capturar más
  rápido. `DocsContabilizar.tsx`.
`tsc` back+front verde. **Front tocado ⇒ ZIP.** PENDIENTES del lote (documentar): saldo inicial/final editable en Balanza
NIF; previsualizar el CFDI por el folio verde en Pólizas (y evaluar ocultar la pantalla XML del SAT); parser del estado de
cuenta de Uber para «bancos»; barrido total de `window.confirm`. Ver [[contabilidad-dedup-nombre-sugerencia]], [[avisos-centrados-modal]].

## 2026-11-17 (contab.) — Preview de conceptos del CFDI en Pólizas + saldo inicial/final EDITABLE en Balanza

Dos del lote, a criterio:
- **#4 Ver «de qué es el gasto» por el folio verde.** En Ventas/Compras el **folio** ahora es un botón verde que abre un
  modal con los **CONCEPTOS del CFDI** (Clave SAT · Descripción · Importe), para codificar la 2ª cuenta más fácil sin ir a
  la pantalla «XML del SAT». Endpoint `GET /accounting/cfdi/:uuid/conceptos` (lee `cfdi_recibidos.xml` con
  `conceptosDeXml`); componente `ConceptosCfdiModal` en `DocsContabilizar.tsx`. (La pantalla XML del SAT NO se ocultó —
  tiene más cosas, como descargar XML y cancelaciones—; sólo se trajo el preview a Pólizas.)
- **#1 Saldo inicial/final editable en la Balanza NIF.** En `Estados.tsx`, las celdas de **Saldo inicial** y **Saldo final**
  son editables (clic → input → guarda); `CeldaSaldoEditable` + `api.setBalanzaSaldoManual` → ruta
  `POST /accounting/periodos/:anio/:mes/saldo-manual` → `periodos.fijarSaldoManual` (upsert en
  `accounting_period_balances`, conserva cargos/abonos). Para capturar la apertura a mano. OJO: «Actualizar desde pólizas»
  re-deriva el saldo (aplica sobre todo a cuentas sin pólizas). El doble-clic del renglón (auxiliar) se respeta (stopPropagation).
`tsc` back+front verde. Front tocado ⇒ ZIP. **Faltan del lote:** parser Uber para «bancos» y barrido total de `window.confirm`.
Ver [[polizas-hub-pestanas]], [[balance-general-contable]].

## 2026-11-17 (tesorería) — Parser de Consubanco (el «estado de cuenta de los uber») para el extractor de bancos

El PDF que el usuario llamó «estado de cuenta de los uber» es en realidad un **estado de cuenta de Consubanco**
(CONSUCUENTA, 12 páginas). El extractor genérico sacaba **0 movimientos**. Se agregó parser propio en
`extractor-movimientos.service.ts`: detección (`CONSUBANCO|CONSUCUENTA|BFS060308V14`) + `extraerConsubanco` (enfoque
**saldo-diff**, como Afirme/BBVA: cada movimiento abre con `DD mmm YYYY <concepto><monto> <saldo>` y el lado abono/cargo
sale de la DIFERENCIA de saldos; descripción y `Referencia NNN` en líneas debajo). **Probado contra el PDF real: 90
movimientos, CUADRA** (saldo inicial 1,144.98 + depósitos 4,497.82 − retiros 5,366.30 = saldo final 276.50 exacto).
Backend-only ⇒ **sin ZIP** (pero se regenera igual por los cambios de front de `ad82c22`). Ver [[extractor-estados-cuenta]].

## 2026-11-17 — Barrido TOTAL de `window.confirm` → modal centrado + PDF de cobertura de bancos con Consubanco

Cierre del lote:
- **Se quitó el feo «JavaScript de hcgm.com.mx» de TODA la app.** Las ~40 llamadas `window.confirm(...)` (en 28 archivos)
  se reemplazaron por **`await confirmar(...)`** (el modal centrado que ya existía en `@/utils/avisos`). Clave: `!await
  confirmar(x)` equivale a `!(await confirmar(x))` (el `await` liga antes que `!`) y `confirmar(` toma los MISMOS
  paréntesis, así que el reemplazo no cambió el balance; sólo 3 handlers inline (`onClick={() => …}`) hubo que marcarlos
  `async` (ProgramacionSat ×2, PurchaseOrders ×1). Import `confirmar` agregado donde faltaba. `tsc` front verde, 0
  `window.confirm` restantes. (`confirm()` ya se mapeaba al modal de forma inconsistente; ahora es uniforme.) Ver
  [[avisos-centrados-modal]].
- **PDF «Cobertura de bancos» actualizado:** Consubanco pasó de **Pendiente → Procesado** en `BANCOS_COBERTURA`
  (`bancos.service.ts`, ahora 14 procesados). Se extrajo `coberturaBancosPdfBuffer(empresa,rfc)` (sin BD) para regenerar el
  PDF; el doc de referencia `docs/COBERTURA_BANCOS.pdf` se regeneró y se envió al usuario. (En la app el PDF sale por
  `GET /treasury/bancos/soportados/pdf`.) `tsc` back verde. Front tocado ⇒ ZIP. Ver [[extractor-estados-cuenta]].

---

## 2026-11-18 (contab./facturas) — Fix «2026-00-01», activo por monto, clonar factura y diagnóstico del libro diario

Lote de 4 peticiones (saj10120859a de fondo):

**A) `date/time field value out of range: "2026-00-01"` al codificar pólizas «Todo el año» (commit `f7bd659`).**
Con «Todo el año» el front mandaba `mes = 0` y `iniDeMes(anio,0)` armaba `${anio}-00-01`. Arreglado en el
**helper** (origen único): mes 1-12 = ese mes; **mes 0 o fuera de rango = año completo**. `DocsContabilizar`
pasa `todoElAnio = mes===0`. Detalle en `ERRORES_Y_SOLUCIONES.md` #3. Ver [[contabilidad-motor-polizas]].

**C) Regla de activo por MONTO > $300,000 (commit `f7bd659`).** En `activos-fijos.service.ts`
(`detectarDesdeCompras`): si un concepto de compra **no** cae en un agrupador de activo por su cuenta ni por
su concepto, pero su importe supera **$300,000**, se **propone como activo a depreciar** (`deteccion:'monto'`,
agrupador 153 editable). Badge naranja en `ActivoFijo.tsx` («por monto > $300,000 · revisa la cuenta»). La
102 (compra de activo fijo) ya la dicta el usuario; esto cubre lo clasificado como gasto. Ver
[[activo-fijo-depreciacion]].

**B) Clonar factura + alineación de moneda (commit `9911e40`, ZIP).** Botón **«Clonar»** (icono Copy, teal) en
cada fila de Facturas, **siempre visible** (incl. timbradas: el caso típico es rehacer una parecida). Navega a
`/invoices/new?clonar=:id`; `NewInvoice` precarga cliente/impuestos/líneas/moneda pero **nace como NUEVA**
(`createInvoice` → folio y fecha de HOY), todo editable, título «Nueva Factura (clonada)». No bloquea por
timbrada. Moneda: Total y Saldo con **`tabular-nums`** para que los dígitos caigan en columna aunque cambie la
moneda (la bandera ya era de ancho fijo). Ver [[cfdi-pdf-formatos]].

**D) «Las pólizas de ene-sep 2026 no se suben» — diagnóstico (commit `9911e40`).** Réplica fiel del parser
sobre el `libro-diario.xls` real: **el archivo NO es el problema** — parsea al 100 % (**240 pólizas**,
Dic-2025→Nov-2026, **ene-sep completas (183)**, cronológico, **1 sola duplicada real**). Ni el parser ni
`crearPoliza` descartan por mes; el `UNIQUE` de `origen_uuid` es **por empresa**. El faltante es de **BD /
visibilidad**: (a) el import no completó, o (b) faltó **reconstruir la balanza** (los estados leen saldos de
periodos). Oct-Nov probablemente ya existían en vivo. **Qué hacer:** importar → «Reconstruir todos los
ejercicios» (o Balanza → «Reconstruir año» 2026). **Mejora defensiva:** `fechaDeCelda()` acepta la fecha como
serial, Date o texto (antes sólo número → un export distinto tiraba TODAS las pólizas). Consulta de
diagnóstico BD: `docs/DIAGNOSTICO_POLIZAS_SAJ.sql`. **Estado de resultados 2024-2027:** feature existente
(Contabilidad → Reportes → Estado de resultados, por año, PDF/Excel); depende de que los datos estén
importados + balanza reconstruida (2024 y casi todo 2025 **no** están en este archivo, requieren su respaldo).
Detalle en `ERRORES_Y_SOLUCIONES.md` #4. Ver [[contabilidad-roadmap-import-reportes]], [[balance-general-contable]].

---

## 2026-11-18 (super admin · facturación) — Costo contable editable + check + factura flotante de servicios (2 conceptos)

Extensión del **Súper Admin → Facturación** (`AdminFacturacion.tsx`), pedida sobre la lista de empresas:

- **Columna editable «Costo contable»** (tras Renta): igualado mensual de servicios contables por empresa.
  Se guarda en caliente (blur/Enter) en `companies.costo_contable_mxn` (migración `2026-11-18_costo_contable.sql`,
  `POST /admin/facturacion/costo-contable`). **NO** se suma al Total por usuario; es un concepto aparte del CFDI.
- **Columna «Factura» con CHECK** (antes de Acciones): si ya se emitió, marca «Facturado»; si no, un checkbox que
  —al marcarlo— **habilita** el botón «Generar factura». Es manual a propósito: se factura **«cuando ya se cobró»**
  (no automático). El check es estado efímero de la pantalla.
- **Botón «Generar factura» → pantalla FLOTANTE** (`ModalFacturaServicios`): dos conceptos **editables** —
  **Renta de Software en línea** (ClaveProdServ **81112218**, precarga = Total por usuario) y **Servicios Contables
  de {Mes} {Año}** (ClaveProdServ **84111500**, precarga = costo contable)— + emisora (GHC/SAJ) + uso/forma/método
  (reglas de la pantalla de facturación) + preset de IVA por concepto. **Timbra** un CFDI real de servicio
  (`tipo I`, **sin carta porte**) vía `emitirFacturaServicios` (conceptos de texto libre, `createInvoice` +
  `pacService.stampInvoice`), guarda `factura_id` en el cargo. Sólo emite los conceptos con importe > 0. Ambas
  claves verificadas en el catálogo SAT. `POST /admin/facturacion/:id/emitir-servicios`.

Backend: `facturacion-usuarios.service.ts` (`setCostoContable`, `emitirFacturaServicios`, `costo_contable` en el
consolidado), `admin-facturacion.routes.ts` (2 rutas), `api.ts` (`setCostoContable`, `emitirFacturaServicios`).
`tsc` back+front verde. Front tocado ⇒ **ZIP**; backend ⇒ push (la migración corre sola al desplegar). El flujo
viejo de 1 concepto (`emitirFacturaMensual`) se conserva para el botón «Emitir facturas del grupo» y el servicio IVA.
Ver [[emisor-facturas-superadmin]], [[cobro-por-usuario-algoritmo]], [[despachos-contables]].

---

## 2026-11-18 (contab. + facturación) — Pólizas FANTASMA (sanadas) + facturar a clientes «sin cobro» que pagan contabilidad

Dos arreglos tras probar en vivo con ALEJANDRO AYALA BARBA (AABA020418BW2):

**1) Balanza ene–sep 2026 en 0 = pólizas FANTASMA (encabezado sin renglones).** El re-import decía «0 creadas ·
**183 ya estaban**» y la reconstrucción solo tocaba **3 meses**. Causa: las 183 pólizas de ene–sep existen en
`journal_entries` pero **sin `journal_lines`** (importación previa a medias) → el candado de idempotencia (contaba por
`origen_uuid`) las daba por hechas, pero la balanza (deriva de `journal_lines`, `JOIN`) no las ve. **Fix en
`contalink-import.service.ts`:** la idempotencia ahora solo cuenta pólizas CTLK **con renglones**
(`AND EXISTS (journal_lines)`), y antes de re-crear cada una un `DELETE … WHERE NOT EXISTS (journal_lines)` **borra la
fantasma** (nunca toca las que sí tienen renglones) para no chocar con el índice único. El reporte añade «N sanada(s)».
Para no duplicar oct-nov (ya en vivo), se entregó un **archivo filtrado solo ene–sep** verificado (183 pólizas). Detalle
en `ERRORES_Y_SOLUCIONES.md` #5. Ver [[reparar-enlaces-respaldo]], [[importador-contalink-ctlk]].

**2) Facturación de servicios para clientes «sin cobro» que pagan contabilidad.** El check + ícono de generar NO salían
para empresas exentas/sin usuarios (p. ej. AABA, GOJR730617E8A, PABJ7311218L8), aunque pagan contabilidad. Arreglos en
`AdminFacturacion.tsx` + backend:
- **Renta EDITABLE** (columna, override `companies.renta_servicio_mxn`, migración `2026-11-18b`): para clientes sin cobro
  se captura a mano; para los de usuarios muestra el cálculo y permite ajustarlo. No cambia el Total por usuario.
- **Check + «Generar factura» aparecen cuando hay ALGO que facturar** (`usuarios>0 || costo_contable>0 ||
  renta_servicio>0`), **sin** depender de `!exenta` ni de que exista el cargo del periodo.
- **`emitirFacturaServicios` ahora va por EMPRESA + periodo** (find-or-create del cargo, como `cobrarIva`) → se puede
  facturar aunque la empresa sea «sin cobro». Ruta `POST /admin/facturacion/servicios`; `setRentaServicio` +
  `POST /renta-servicio`. La pantalla flotante precarga Renta de software (81112218) del override y Servicios Contables
  (84111500) del igualado. `tsc` back+front verde; build OK. Front ⇒ ZIP; backend ⇒ push (2 migraciones corren solas).
Ver [[emisor-facturas-superadmin]], [[cobro-por-usuario-algoritmo]].

---

## 2026-11-18 (contab.) — RESUELTO: balanza ene-sep (fantasmas) + candado por mes en Periodos

**Balanza ene-sep 2026 (AABA020418BW2) — RESUELTO.** La captura de «Periodos contables» mostró **«0 cerrados»** y
ene-sep en **«Sin saldos»**: no era periodos cerrados, eran **pólizas FANTASMA** (encabezado sin `journal_lines`). Se
resolvió SIN desplegar: `DELETE FROM journal_entries … AND NOT EXISTS (journal_lines)` en el Web Shell de Render (borra
los 183 encabezados vacíos) → re-importar el `.xlsx` filtrado (ahora «183 creadas») → «Reconstruir todos los
ejercicios» → ene-sep con saldos. El auto-saneo del importador (`62288e6`) hace lo mismo al desplegarse. Script y
detalle en `docs/FIX_POLIZAS_AABA.sql` y `ERRORES_Y_SOLUCIONES.md` #5. Ver [[importador-contalink-ctlk]].

**Candado de estado en CADA mes (commit `96f0d79`, ZIP).** En «Periodos y cierre» (`Periodos.tsx`) las 12 tarjetas
—incluidas «Sin saldos» y «sin ejercicio»— muestran candado: 🔒 ámbar CERRADO (clic=reabrir), 🔓 verde ABIERTO con
saldos (clic=cerrar), 🔓 gris abierto sin saldos (nada que cerrar). Pedido del usuario para ver el estado de un vistazo.
La pantalla «Cierre contable» (póliza de cierre) es distinta del candado de periodo (`accounting_periods.estado`).

**Leyes a Obsidian RAW.** Se subieron `LISR_vigente_2027.pdf` y `DOF_2027.pdf` a `E:\Obsidian\ANBEOR\raw\leyes` (misma
convención que las 2026). Pendiente e-commerce: ver `docs/PENDIENTES.md`.

---

## 2026-11-19 (tesorería) — Parser dedicado de BANREGIO (saldo-diff): de 9-10 a 43 movimientos

El PDF venía nombrado «BANBAJIO» pero el contenido era **Banregio** (CUENTA NARANJA FULL, CLABE 058, RFC emisor
BRM940216). `detectarBanco` ya lo marcaba `BanRegio`, pero **faltaba el parser** → caía al genérico, que sólo pescaba
los movimientos de UNA línea (~9-10) y perdía todos los SPEI (concepto multilínea). Nuevo **`extraerBanregio`**
(saldo-diff como Afirme/Banamex/Consubanco): cada movimiento abre con `DD`+código (`01TRA…`, `02INT…`), el concepto se
extiende varias líneas, y el **último importe del bloque es el saldo corriente** → el movimiento y su lado (abono/cargo)
salen de la diferencia de saldos. Dos piezas finas: (a) se descarta el encabezado/pie que se repite por página (de
«Página N de M» hasta el siguiente «DIACONCEPTO»); (b) el detalle de la chequera **corta** donde arranca otra sección
(detalle del crédito «27036 - DISPOSICION-CAPITAL…», «Detalle de Comisiones», fila de totales) — sin eso, el último
movimiento absorbía esa sección y descuadraba. **Probado contra el PDF real: 43 movimientos, CUADRA exacto**
(saldo inicial 3,134.72 − retiros 142,938.04 + depósitos 143,606.00 = saldo final 3,802.68). Backend-only ⇒ **sin ZIP**,
sólo push. Cobertura: BanRegio pasa a formato «Tabular (saldos)». Ver [[extractor-estados-cuenta]].

---

## 2026-11-19 (facturas) — Folio: borrar un borrador REUTILIZA su folio (bug del MAX)

Queja: al borrar/cancelar una factura, su folio quedaba «quemado» y la siguiente saltaba el número. Causa:
`getAndIncrementInvoiceFolio` (companies.service) calculaba `MAX(folio)+1` **sin excluir los borrados** — el soft-delete
deja el renglón con su folio, así que `MAX` lo seguía contando y nunca se reusaba (el comentario del código AFIRMABA que
se reutilizaba, pero la query no lo hacía). Fix: `… WHERE company_id=$1 AND deleted_at IS NULL`. Ahora borrar el borrador
libera su folio para la siguiente factura. Seguro: `deleteInvoice` sólo borra DRAFT, y una timbrada (aunque se CANCELE)
conserva `deleted_at NULL`, así que su folio **no** se reutiliza (el CFDI ya existe ante el SAT). `invoices` no tiene
UNIQUE(company_id,folio), así que reusar no choca. Backend-only ⇒ push. (El recordatorio de Uso CFDI del commit `7f9778d`
es FRONTEND: va en el ZIP, no en el push — por eso «no aparecía».) Ver [[factura-global-publico-general]].

---

## 2026-11-19 (cobranza) — Pantalla en blanco al timbrar + PDF de cobranza + crons CDMX + historial de facturas

Lote de arreglos y una función nueva:
- **Pantalla en blanco al timbrar (commits `d3c566e`+`aaf8c3c`).** No había **ErrorBoundary**, así que un crash de
  render desmontaba todo (blanco). El crash concreto era MI modal de recordatorio de Uso CFDI (`usos.find`): leía el
  catálogo como `.data` (objeto) cuando viene en `.data.entries` (campos `catalog_key`+`description`). Fix + `Array.isArray`.
  El ErrorBoundary (envuelve el Router) queda como red de seguridad. Detalle en `ERRORES_Y_SOLUCIONES.md` #6.
- **PDF de cobranza no bajaba (commit `28acbd2`).** `openPDF` hacía fetch crudo con `localStorage.getItem('token')`,
  pero el token vive en **sessionStorage** → 401 → PDF roto. Ahora vía axios (`getReceivablesPDF`) + `downloadFile`.
- **Crons en hora de México (`28acbd2`).** billing/auditoría/inventory/lista-69b fijan `{ timezone: 'America/Mexico_City' }`
  (descarga SAT 3:00 y limpieza 6:30 ya lo tenían). OJO: el **cierre POS 23:55** corría en UTC = 5:55pm CDMX. Para TODO
  el proceso (logs) → var `TZ=America/Mexico_City` en Render (lo pone el usuario).
- **Folio reutilizable (`5e39aea`).** Ver entrada previa (MAX excluía borrados).
- **Historial de facturas (commit `f46ab22`).** Nueva sección en **Cobranza detallada**: historial de facturas EMITIDAS
  por cliente/fecha, punto **verde**=pagada / **rojo**=pendiente / gris=cancelada; filtros, tarjetas de totales, **Excel
  verde** (`ws.tabColor`, reusa `estilo-excel`) e **ícono de pronóstico** (cobranza por antigüedad 0-30/31-60/61-90/+90).
  Backend `historial-facturas.service` + rutas `GET /reports/invoices-history(.xlsx)`. Ver [[reportes-excel-pdf-nexo]],
  [[pue-ppd-cobranza-regla]].
- **Pendiente e-commerce:** fotos de producto salen rotas (código OK; falta ver qué responde `/storefront/img/:id`).

---

## 2026-11-23 (checador) — El convenio FIRMADO libera el enrolamiento; la cámara ya dice qué pasa

Tres cosas en el Checador, en dos tandas.

**(1) La cámara y las pestañas atoradas (commits `233f7b3`, `79401e6`).** Las tres pantallas de cámara
pintaban el `e.message` CRUDO del navegador («Permission denied»), que no dice la causa —son cinco
distintas— ni deja reintentar. `components/CamaraAviso.tsx` revisa el **contexto seguro ANTES** de pedir
la cámara (sin `https` el navegador ni pregunta y el error sale igual como «permiso denegado», que es
mentira) y traduce `NotAllowedError`/`NotFoundError`/`OverconstrainedError`/`NotReadableError` a causa +
pasos, con Reintentar de 44 px. `BotonSalirPantalla` le dio salida al kiosco y a campo, que ocupaban toda
la pantalla **sin forma de volver** (heurística #3 de Nielsen); en el kiosco va con confirmación porque es
equipo compartido. Configuración, Kioscos y Registro se quedaban en «Cargando…» para siempre por
`if (!f) return <p>Cargando…</p>` sin rama de error. Detalle en `ERRORES_Y_SOLUCIONES.md` #12.

**(2) EL CONVENIO FIRMADO LIBERA EL ROSTRO (commit `fa3c821`, migración `2026-11-23`).** El consentimiento
biométrico se otorgaba con **una palomita**. El rostro es dato personal SENSIBLE (art. 3 fr. VI LFPDPPP) y
la ley pide consentimiento **expreso y por escrito**: una palomita no prueba nada ante el INAI. Ahora el
orden es físico y el sistema lo impone — **imprimir** (`impreso_at`) → **firma autógrafa en papel** →
**FOTO del convenio firmado** (`checador_consentimiento.documento`, data-URL en TEXT) **= eso libera el
enrolamiento**. `enrolarRostros` rechaza sin foto y si el consentimiento se revocó. `setConsentimiento`
pasó a actualización **por partes**: el upsert viejo pisaba `metodo`/`notas` en cada llamada y un PUT sin
`aceptado` lo apagaba (`!!undefined`). **Otorgar sin foto se rechaza; revocar siempre se puede** (es
derecho del trabajador) y conserva el convenio como constancia. UI: `ConsentimientoFirmado.tsx`, 3 pasos
numerados, foto con la cámara abierta o con `capture="environment"` (en celular/tableta abre la cámara
**trasera**, la buena para un papel), reducida a 1600 px/~1.4 MB. **Consecuencia:** a quien ya tenía
`aceptado=true` por la palomita vieja **no se le puede re-enrolar** hasta subir su foto; los rostros ya
enrolados siguen checando. Detalle en `ERRORES_Y_SOLUCIONES.md` #13.

**(3) Colores y engrane (commits `fa3c821`, `a39dea2`).** Las 3 opciones de cámara pasan a **verde fuerte**
(`claseOpcionCamara`, green-700) para distinguirlas de las pestañas de configuración; con eso sobró el
rótulo «Abrir cámara:». Se quitó el **engrane redundante** de Kiosco, Campo, Enrolar y Registro (iba al
mismo `/checador` que Salir/Regresar). **Configuración** salió de la fila de pastillas: no es trabajo del
día a día, así que va como **engrane sin apariencia de botón** a la derecha, con su estado activo en azul
**+ subrayado + fondo tenue** (color solo no basta, WCAG 1.4.1). **Contrastes medidos, no supuestos:**
green-600 con texto blanco de 14 px da **3.3:1** y NO pasa AA; green-700 da 5.0:1. Igual emerald-600 →
emerald-700 en los botones y la palomita de cada paso 500 → 600.

**Sin verificar en ejecución:** las pantallas están detrás del login y el frontend no tiene corredor de
pruebas — sólo `tsc` de backend y frontend + build. **Falta probarlo en la tableta real**, y saber con qué
dirección abren el checador (si es `http://` o una IP, ésa es la causa del «permiso denegado»).

---

## 2026-11-23 (tesorería) — Stripe: cobrador de pagos, cifras invisibles y la comisión con su IVA

**El estado de cuenta de Stripe no daba un solo movimiento.** La causa no era el parser: el PDF escribe la
tabla con una fuente **sin mapa a Unicode** y cada cifra llega como carácter del **área de uso privado**
(506 glifos en el de octubre 2026). La fecha `2026-10-01` llegaba como `2026·10·01` con los guiones en
U+E088 y de los importes sólo sobrevivían los «$». El renglón no empataba con nada y **el detalle se
perdía en silencio**. Los saldos y los totales sí se leen: van en la fuente normal.

`limpiarPua()` quita U+E000–U+F8FF y los **cuenta**; con eso la fecha y el concepto vuelven a leerse y se
avisa cuántos renglones se perdieron y qué hacer (pegar el texto o subir el CSV de «balance transactions»).
**No se adivina qué dígito es cada glifo:** el orden del subconjunto depende de cómo se generó el PDF, y
una cifra inventada en contabilidad es peor que una cifra ausente.

**Stripe no es un banco: es un COBRADOR.** Recibe el ingreso, se queda su comisión con IVA incluido y lo
que resta lo manda después a un banco de verdad. Reglas que fijó el usuario y que ahora están en el código
(`extraerStripe`): lo que se **controla** son el **saldo inicial y el final** y la **comisión con su IVA**;
la cobranza se cuadra por el lado del CFDI en la conciliación bancaria. Los **payouts vienen en negativo**
(salen a otro banco) y los cobros en positivo — manda el signo, y si no hay signo manda el TIPO. Un
**cobro entra al saldo por su NETO**, no por el bruto: la comisión nunca llegó a la cuenta, así cuadra el
arrastre *y* la comisión queda como gasto aparte. **IVA:** base = `total / 1.16`, IVA la diferencia; se
guarda por mes en `bancos_estados_cuenta.comision_{total,base,iva}` (migración `2026-11-23b`). El desglose
es **papel de trabajo**: para acreditar hace falta el **CFDI que emite el cobrador**. Dos cuadres: con
movimientos legibles se valida el arrastre; sin ellos, la identidad del resumen
(`inicial + actividad neta − pagos a banco = final`). La detección exige **dos marcas**: «Stripe» sola
aparece como contraparte de un SPEI en cualquier estado bancario.

**Probado:** 17 pruebas (`extractor-stripe.test.ts`) y una corrida de punta a punta contra el PDF real de
octubre 2026 — 62,241.30 → 15,215.86, comisión 2,913.15 = base 2,511.34 + IVA 401.81, cuadra. Commit
`679ea08`. Detalle en `ERRORES_Y_SOLUCIONES.md` #14. Ver [[stripe-cobrador-pagos]].

---

## 2026-11-23 (app-wide) — Dos barridos: todo documento a «Descargas» y todas las opciones iguales

**Barrido 1 — todo documento queda en «Descargas» (commit `679ea08`).** Varios documentos **se veían pero
no se guardaban**: opinión de cumplimiento, documento legal de la baja, acuses y declaraciones del SAT,
remesa y complemento de pago abrían una pestaña (`window.open` de un blob) y al cerrarla había que volver
a generarlos; y si el navegador bloqueaba las emergentes, el botón parecía no hacer nada.
`api.verYDescargar(blob, nombre, ver)` **siempre descarga** y además abre la pestaña cuando la acción es
«ver». Segundo defecto encontrado de paso: **diez** sitios descargaban a mano, sin meter el `<a>` al
documento y liberando el blob de inmediato — **Firefox no descarga nada así** y Chrome a veces aborta el
archivo a medias; todos pasan ya por `downloadFile` (notas de crédito PDF/XML, XML del complemento, DIOT,
nómina PF, diferencia cambiaria, asistencia, manifiesto, documentos legales, ZIP de declaraciones). **No se
tocaron** las ventanas de **impresión** (ticket del POS, remesa en hoja, pólizas, convenio biométrico): ahí
abrir una ventana es el objetivo. **Límite:** la **carpeta** la decide el navegador, ningún sitio web puede
elegirla. Detalle en `ERRORES_Y_SOLUCIONES.md` #15.

**Barrido 2 — todas las opciones con el mismo esquema (commit `3c1b4a9`).** `claseOpcion` lo usaban 28
pantallas, pero siete se habían escrito antes o a mano: subrayado azul, bandeja gris con la activa en
blanco, pastillas azul cielo, pastillas violeta. Una repetía las clases **literales** del helper — mismo
color escrito aparte, la forma segura de desincronizarse cuando el esquema cambie. Convertidas: `Reports`,
`Inventory`, `AdminEmisores`, `ReportesFiscales`, `ReportesEspeciales`, `CuentasDuplicadas` y
`CodificacionRfc`, todas con `role="tablist"`/`aria-selected` y foco visible. **NO se tocaron los
conmutadores y filtros** (Mensual/Anual, «Ver: factura por factura», pastillas de filtro con contador,
Acumulado/Por periodo, orden del reporte de rotación): no son opciones de menú y pintarlos de verde los
haría leer como navegación. Detalle en `ERRORES_Y_SOLUCIONES.md` #16. Ver [[opciones-menu-colores]].

---

## 2026-11-30 (indicadores) — Los salarios mínimos se bajan de CONASAMI, y la edición en sitio se descarta

**Se descartó la edición en sitio** (correr NEXO en la PC del cliente). Decisión del usuario y la
razón es el **soporte**: aun con las condiciones que resolvían lo técnico —CSD en el vault del PAC,
control de timbres por la pasarela, checador sin frontera que mover— lo que no se resuelve es atender
el parque instalado a ciegas, cliente por cliente, todos los meses. Más la canibalización contra los
$27,000 anuales de un cliente de nube de 3 usuarios. Análisis completo en
`docs/LOCAL_EN_SITIO_ANALISIS.md`.

**Lo que sí salió de ahí:** la pregunta era «¿de dónde actualizamos los números?» y se contestó
programándola.

**Primero lo que NO existe**, porque manda sobre el diseño: `datos.gob.mx` (API CKAN) contesta **403**
a un cliente servidor —las tres rutas probadas—; el `api/v1` del sitio de CONASAMI **devuelve HTML**,
no es una API; y la ruta del Anexo 8 en el sitio del SAT lleva la **fecha del DOF**
(`Anexo-8-RMF-2026_DOF-28122025.pdf`), que no se puede adivinar —se probó: 404—. **No hay API oficial
de ninguno de los dos.** Lo que hay es un PDF en un dominio del gobierno, por HTTPS.

**Salarios mínimos: se bajan solos.** Se abre la página estable de CONASAMI, se busca el enlace del
año, se baja el PDF —sólo de gob.mx y sólo por HTTPS— y se leen los dos montos vigentes. Probado
contra el sitio real: **2026 → $315.04 y $440.87**, **2025 → $278.80 y $419.88**, los mismos que ya
estaban capturados a mano.

**Tarifa del Art. 96: se sube el PDF** del Anexo 8, como ya se hace con la CIF/CSF y la opinión del
32-D, porque su ruta no se puede armar.

**Las dos reglas.** (1) **Propone, no aplica**: devuelve lo leído con su evidencia —de qué URL, qué
renglón, qué año declara el propio documento— y alguien confirma. Un número fiscal equivocado que
entró solo es peor que un campo vacío: el vacío se ve, el número no. (2) **Antes que leer mal, no
leer**: el lector del Anexo 8 exige la tabla completa y coherente o no devuelve nada, y el de CONASAMI
se niega si la frontera sale menor que el general. Ese guardia **atrapó un error real** al escribir el
parser, que leía el salario de la frontera como si fuera el general.

17 pruebas con el **texto real** del PDF de 2026. 396 pruebas verdes, `tsc` y build de producción.
**Front tocado ⇒ regenerar el ZIP.**

---

## 2026-11-30 (indicadores) — UMA, salarios mínimos y UMI se capturan donde se consultan, y la UMA se propone desde el INPC

La pantalla de Contabilidad → Indicadores mostraba los cuatro indicadores anuales de **sólo lectura**, con
un enlace a Nómina → Parámetros. Quien llegaba a cotejarlos contra el DOF se topaba con un cartel que lo
mandaba a otra pantalla. Ahora se capturan ahí mismo, el año es **libre** —2027, 2028, y así: no hay lista
que ampliar cada enero— y la columna de la **tarifa del Art. 96 se quitó**: sólo mostraba un conteo de
renglones que no dice nada y hacía pensar que se editaba desde ahí. El Art. 96 sigue en Nómina →
Parámetros, que es donde viven sus renglones.

**EL HUECO QUE APARECIÓ AL BUSCAR.** `umi_diaria` se leía en el motor de nómina y en dos pantallas, pero
`guardar()` **nunca la escribía**: no estaba en el tipo ni en el INSERT. El único valor que existía era el
que sembró una migración en 2026. Un ejercicio nuevo nacía **sin UMI**, y sin UMI el crédito del INFONAVIT
en UMI no se descuenta —cosa que no se nota hasta la raya—. Ya se guarda, y con `COALESCE`: quien guarde
sin tocarla la conserva, porque Nómina → Parámetros sigue mandando el ejercicio sin ese campo.

**DE DÓNDE SALE CADA CIFRA.** Era la pregunta de fondo, y la respuesta no es la misma para las tres:

- **UMA — INEGI.** No tiene API propia, pero **no hace falta**: el INEGI la calcula multiplicando la UMA
  del año anterior por uno más la **variación del INPC de diciembre**, y esa serie NEXO ya la baja sola.
  Así que la **propone** (botón «Proponer»), diciendo con qué números la calculó. Es una **propuesta**: el
  ejercicio queda SIN confirmar hasta que alguien firme que lo cotejó contra el boletín. Comprobado con
  los datos reales de la casa: 113.14 con 3.6857 % da **117.31**, que es la UMA 2026 publicada.
- **Salarios mínimos — CONASAMI.** Se capturan a mano. La CONASAMI no publica API, y la serie del Banco
  de México que existe (CL279) **se quedó en diciembre de 2018**, antes de que la frontera norte se
  separara del general: hoy daría un solo número donde hacen falta dos.
- **UMI — INFONAVIT.** Se captura a mano; se publica en su portal y en el DOF, sin API.

La pantalla **enlaza la fuente oficial de cada uno** en un desplegable, para que no haya que buscarla.

Los indicadores siguen siendo de **SUPER_ADMIN**: son cifras de toda la plataforma, no de una empresa. El
guardado entra por `/accounting/indicadores/ejercicio/:anio` y llama al **mismo servicio** que Nómina →
Parámetros —no duplica la lógica, sólo abre otra puerta—, porque el router de nómina está cerrado por
`requireModule('nomina')` y esta pantalla vive en Contabilidad.

9 pruebas de la propuesta (incluidas las que comprueban que **no inventa nada** cuando falta el INPC de
diciembre o la UMA del año anterior). 379 pruebas verdes, `tsc` de backend y frontend, build de
producción. **Front tocado ⇒ regenerar el ZIP.**

---

## 2026-11-26 (impresión) — La tasa de IVA impresa sale de la factura, no de un literal

Dos formatos —GNcys y FarSystems— traían la tasa **escrita a mano** en el código: el bloque TRASLADOS de
GNcys con `Impuesto: IVA`, `Tipo factor: Tasa`, `Tasa o cuota: 16.0000`, y el renglón de totales de los dos
con `IVA 16%`. El **importe** sí salía de la factura; lo inventado era la **tasa**.

Resultado: una factura de **zona fronteriza al 8 %** imprimía `16.0000` junto a un importe calculado al
8 % —el papel no cuadraba consigo mismo—; una **exenta** imprimía una tasa donde el Anexo 20 no lleva
ninguna; una con **IEPS** o con **retenciones** no las mostraba. El XML decía lo correcto, así que el error
vivía **sólo en el papel que recibe el cliente**, que es el único sitio donde nadie lo valida.

Ahora las tasas salen de `pdf-impuestos` —el módulo que ya alimentaba a Lineal y Bandas—, agrupadas igual
que en el XML: el bloque TRASLADOS pasa a **un renglón por grupo**, aparece **RETENCIONES**, la exenta
imprime `Exento` y `—` en vez de una tasa, y los totales muestran `IVA 16%`, `IVA 8%`, `Ret. IVA 10.6667%`
y `Ret. ISR 10%`.

**La muestra ahora sirve de prueba.** Tenía tres líneas, todas al 16 %: contra eso, un formato que escribe
`16.0000` a mano **parece correcto**. Ahora trae cuatro —precio de 6 decimales, 8 % de frontera, 16 % con
retención de IVA e ISR, y una exenta— y con ella salieron **tres defectos más** que con una sola tasa no
se veían: el nombre del emisor encimándose con su domicilio en GNcys, la cantidad partiéndose en dos
renglones, y la leyenda del pie creando una **página fantasma** —el mismo defecto de la entrada #36, en
otro archivo—.

Los seis formatos salen en **una sola hoja** con esa factura. 315 pruebas verdes (18 nuevas), `tsc` limpio.
Detalle en `docs/ERRORES_Y_SOLUCIONES.md` #37.

---

## 2026-11-25 (impresión) — Dos formatos de factura más, la letra a su tamaño, segundo recibo de nómina y el sello de la casa en los reportes

Cuatro cosas del mismo tema: cómo se ve lo que NEXO imprime.

**Lo primero fue poder VERLO.** Un formato se diseña mirándolo, y hasta hoy la única manera de ver uno
era timbrar una factura de prueba, bajar el PDF y abrirlo. Ahora `scripts/muestra-formatos.ts` genera
**los seis formatos con la misma factura de ejemplo** —tres conceptos, uno con precio de seis decimales—
sin tocar la base; `scripts/muestra-reporte.ts` y `scripts/muestra-recibo.ts` hacen lo propio con un
reporte y con el recibo de nómina. Los datos son inventados a propósito: un PDF de muestra no debe
poder confundirse con un comprobante.

**Dos formatos de factura nuevos**, sacados de los que el usuario pasó como referencia:

- **Lineal** (`pdf-lineal`): emisor arriba-izquierda y logo centrado; una caja con filete de color que
  reúne receptor, tipo de comprobante, serie/folio y lugar y fechas; tira de tres columnas con folio
  fiscal y los dos certificados; tabla a filete fino con el desglose de impuestos **debajo de cada
  descripción**; abajo QR, datos de pago y totales; al final cadena original y los dos sellos. Es el más
  denso de los seis: cabe mucho concepto en una hoja.
- **Bandas** (`pdf-bandas`): cada dato va en una pareja **banda de color** (la etiqueta) + **celda
  blanca** (el valor). Es el más legible a distancia: la etiqueta se distingue del valor por el fondo, no
  por el tamaño de la letra.

Los dos toman el color del **tema de la empresa**, no de quien los inspiró. Van en el mismo selector de
«Datos de mi empresa», que ahora tiene seis.

**Las tasas de impuesto se leen de la factura, no se escriben a mano** (`pdf-impuestos`). Los formatos
impresos tienden a traer «16.0000» fijo porque casi todas las facturas son al 16%: eso imprime una cifra
**falsa** en cuanto aparece una de zona fronteriza al 8%, una exenta o una con retención. Aquí los
traslados y las retenciones salen de las tasas de cada línea, agrupadas igual que en el XML —dos líneas
al 16% son un renglón; una al 16% y otra al 8% son dos—. El nombre de la unidad («E48 → Unidad de
servicio») también se **lee del catálogo c_ClaveUnidad** de la base, no de un mapa escrito a mano que
sólo acierta con las cuatro claves de siempre.

**La letra del formato propio bajó un escalón.** Era el reclamo: el título iba a 22 pt y el cuerpo a
9–11, contra 7–7.5 de los formatos de referencia. Con tres conceptos la hoja ya se veía medio vacía y
con diez se desbordaba. Ahora el título va a 15 y el cuerpo a 7.5–8, y la descripción dejó de
imprimirse EN MAYÚSCULAS —ocupa más y se lee peor—. Nada por debajo de 8 pt se tocó.

**Segundo formato de recibo de nómina** (`pdf-recibo-detallado`, `companies.recibo_formato`):
percepciones y deducciones en **dos tablas lado a lado** con el agrupador del SAT y la clave de la
empresa, caja de totales con el **neto destacado**, leyenda de recibí, línea de firma del trabajador y,
abajo, QR y recuadro de certificación. Donde los recibos de otros sistemas ponen «Emitido desde:
<nombre de su programa>», éste dice **«Emitido desde: GDM NEXO · NÓMINA»**: el comprobante lo emite la
empresa, el documento lo genera NEXO. Se elige por empresa y **por omisión queda el clásico**: nadie
cambia de formato por desplegar.

**El sello de la casa** (`utils/pie-nexo`): el logo de NEXO y, a su derecha, la leyenda, centrados al
pie de **todas** las páginas. En los REPORTES dice «Reporte emitido por GDM NEXO»; en los
COMPROBANTES —factura en sus seis formatos, nota de crédito y complemento de pago— «Sistema de GDM
NEXO», que es la línea que la factura ya traía. No lo llevan los documentos que alguien firma o
presenta ante una autoridad (manifiesto PAC, documento de baja): ahí la marca del software es ruido en
el peor sitio.

Va la versión de **tinta plana**, no la metálica: reducida a los ~16 pt que mide un pie, el degradado se
pierde y lo que queda es una mancha gris. Un solo tono aguanta cualquier tamaño, y además permite
recortar el fondo limpio —el hueco interior del chevron deja ver la hoja—. Con esto queda **un solo
logo** en todo el sistema: el oscuro de 44×44 que llevaba el pie del CFDI se retiró, y las tres copias
del mismo bloque de doce líneas que cada formato tenía se fundieron en `marcaNexo`. Lo llevan los REPORTES —lo que
alguien descarga para leer o analizar—, no los comprobantes fiscales ni los documentos firmados:
meterle marca de software a un papel que alguien firma o presenta ante una autoridad es ruido en el peor
sitio.

**Y en el camino apareció un defecto viejo:** *todos* los reportes salían con el doble de hojas, la
mitad en blanco, y el número de página se estampaba en las vacías. No lo causaba el pie —se comprobó
generando el mismo reporte con y sin él—: era el numerador de páginas escribiendo por debajo del margen
inferior, que con `bufferPages` hace que PDFKit cree una página nueva. Detalle en
`docs/ERRORES_Y_SOLUCIONES.md` #36.

**Una lista menos escrita a mano.** El selector de formatos del frontend tenía su propia copia de la
lista, que es exactamente lo que hizo que el checador no se pudiera contratar. Hay una prueba que
compara las dos listas y falla si se separan.

Migración `2026-11-25b_recibo_formato.sql`. 297 pruebas verdes (4 nuevas), `tsc` de backend y frontend,
build de producción. **Los formatos nuevos no se han probado con una factura timbrada real**: se
revisaron contra las muestras generadas.

---

## 2026-11-25 (facturación) — El precio de 6 decimales no cabía en la columna, y el PAC rechazaba

Una factura de 400 piezas a **32.219827** —precio escogido a propósito para que el total cierre en
**$14,950.00** redondos— no se dejaba timbrar. En pantalla todo cuadraba.

**La columna guardaba 2 decimales.** `invoice_items.unit_price` era `DECIMAL(15,2)`: Postgres
**redondeaba al guardar**, sin avisar y sin fallar. `32.219827` se escribía `32.22`. El subtotal sí
quedaba bien (12,887.93, porque se calcula con el precio completo *antes* de insertar), así que la
factura terminaba con dos cifras que ya no se correspondían. Al timbrar, el XML decía
`ValorUnitario="32.220000"` e `Importe="12887.930000"`, y `400 × 32.22 = 12,888.00`: **siete centavos
contra una tolerancia de uno**. Rechazo.

La pantalla llevaba meses pidiendo los 6 decimales —con comentario y todo explicando que «el total
cierra a 2 al timbrar»—. Sólo faltaba que la columna los aguantara. Cada capa, por separado, parecía
correcta.

**Decisión: los 6 decimales son del PRECIO; los importes son de la MONEDA.** El Anexo 20 permite hasta
6 decimales en `ValorUnitario`, y es justo eso lo que deja cerrar un total redondo. Los importes
(importe del concepto, bases, impuestos, subtotal, total) van con los decimales de la moneda —2 en
pesos—. El código declaraba el `Importe` con 6, y eso **encoge la tolerancia del SAT a una millonésima**:
aunque el precio se hubiera guardado completo, cualquier arrastre del redondeo tumbaba el timbre.

**Un solo redondeo para todo el sistema** (`modules/cfdi/decimales.ts`). El `money`/`qty` del
constructor del CFDI y el `r2` de `invoices.service` delegan ahí. Si cada uno redondeara por su cuenta,
el importe guardado y el declarado se separarían un centavo en los casos de borde. De paso queda
corregido el clásico: `Math.round(1.005 * 100) / 100` da **1.00**, no 1.01.

**Guardias que hablan claro, antes del PAC.** Se revisa —sobre los mismos textos que se van a enviar—
que cada concepto cumpla `Importe = Cantidad × ValorUnitario`, que el `SubTotal` sea la suma de los
conceptos y que el `Total` cuadre con sus impuestos. Si no, se detiene **aquí**, con el nombre del
concepto, las dos cifras y qué hacer. Antes eso lo contestaba el PAC con un código que no decía ni qué
línea era.

**El PDF imprime el precio completo** en los tres formatos. No es cosmética: si el XML dice `32.219827`
y el papel dice `32.22`, el cliente multiplica, le da 12,888.00 y ve 12,887.93 — parece un error de la
factura.

**Lo que no se puede arreglar:** los decimales ya perdidos no se recuperan. Una factura capturada antes
de hoy hay que abrirla y **volver a teclear el precio** (volver a guardarla sin tocarlo no sirve:
recargaría el 32.22 truncado y cambiaría el total). El guardia lo detecta y lo dice con esas palabras.

**Y la pantalla ya no miente sobre el timbrado.** Decía siempre «modo simulación con PAC MOCK», texto
fijo de cuando el único proveedor era el simulado. Borrarlo a secas sería peor: una empresa en PRUEBAS
se quedaría sin aviso, y un timbre de pruebas **no existe ante el SAT**. Ahora `GET /pac/providers`
contesta el ambiente de **esa** empresa, y hacen falta las dos cosas —PAC real **y**
`timbrado_ambiente = 'PRODUCCION'`— para que diga «la timbras ante el SAT»; si no, sale aviso ámbar. El
ambiente se cambia donde siempre: Súper Admin → Empresas.

Migración `2026-11-25_precio_unitario_6_decimales.sql` (amplía a `NUMERIC(15,6)`; corrige de paso la
importación de CFDI ajenos, que truncaba el `ValorUnitario` recibido por la misma columna). 293 pruebas
verdes —25 nuevas, 9 de ellas corriendo el constructor del CFDI completo con las cifras reales de esa
factura—, `tsc` de backend y frontend, build de producción. **Sin probar contra el PAC real**: eso se
valida en PRUEBAS antes de emitir.

---

## 2026-11-25 — El checador no se podía contratar: faltaba en cuatro listas escritas a mano

Al crear un turno salía «Esta empresa no tiene habilitado este módulo (servicios contratados)», y en
Súper Admin no había dónde habilitarlo. No era un permiso mal puesto: **no existía la casilla**.

`checador` es un `ModuleKey` legítimo del backend —con gate propio y con grupo— pero faltaba en cuatro
listas copiadas a mano, en dos compilaciones:

1. **`MODULOS_VALIDOS`** (`admin-companies.routes`) — la decisiva. Filtraba la clave **al guardar**:
   aunque alguien mandara `checador` por API, se tiraba y el guardado contestaba éxito. Un borrado
   silencioso disfrazado de validación.
2. **`MODS_TOGGLE`** (`AdminCompanies.tsx`) — sin casilla en la columna de módulos.
3. **`MODULE_LABELS`** (`permissions.ts` del front) — sin casilla en el modal «Editar empresa».
4. **`ModuleKey`/`ALL_MODULES`** del front — la clave no existía en el vocabulario de la interfaz.

Dos agravantes del mismo repaso. La tabla **borraba lo que no conocía**: guardar reconstruía el arreglo
con `MODS_TOGGLE_KEYS.filter(...)`, así que una clave guardada por fuera se perdía al tocar cualquier
casilla. Y el menú **ofrecía una pantalla condenada**: «Checador · Asistencia» colgaba del grupo Nómina
sin consultar su propio módulo, así que una empresa con nómina y sin checador veía la pantalla, llenaba
el formulario entero y el backend lo rechazaba al guardar. Eso fue lo que se reportó.

**Arreglo.** `ALL_MODULES` se exporta desde `middleware/permissions.ts` y `MODULOS_VALIDOS` pasa a ser
`['dashboard', ...ALL_MODULES]` — copiar la lista era el error, ahora no hay copia. `checador` entra en
las tres listas del frontend y en `MODS_TOGGLE`; `RECURSOS_HUMANOS` del front se alinea con el backend.
La tabla conserva las claves que no conoce. Y la entrada del menú respeta `show('checador')`.

Lo sostiene `backend/src/modulos-contratables.test.ts`: recorre cada `ModuleKey` que el gate puede
bloquear y falla si falta en el `ALL_MODULES`, el `MODULE_LABELS` o el `MODS_TOGGLE` del frontend.
Estructural —lee los archivos del otro repo— y comprobado que detecta la regresión.

**Dónde se habilita:** Súper Admin → **Empresas** → módulos → «Checador · Asistencia» (la empresa, que
es el servicio contratado) y Súper Admin → **Usuarios** → módulos extra (el permiso fino del usuario).
El acceso real es la **intersección** de los dos.

252 pruebas verdes (197 + 55 nuevas), `tsc` de backend y frontend, build de producción. Entrada 30 de
`ERRORES_Y_SOLUCIONES.md`.

## 2026-11-24 (e-commerce) — Datos del emisor y catálogo de clientes dentro de la tienda

El módulo ya emitía CFDI por cada pedido, pero el usuario de la tienda no tenía dónde poner sus datos
fiscales ni a quién le factura. Lo impedía una suposición escrita en el sidebar:

> «El inquilino de sólo-ecommerce no factura con CSD: no se le ofrece este bloque.»

Era cierto cuando el módulo sólo tenía tiendas y catálogo. Dejó de serlo con el fulfillment:
`facturarPedido` crea el CFDI del pedido y lo timbra **con el CSD de la empresa**. El inquilino factura
igual que cualquiera; lo que no tenía era por dónde. De ahí salió el borrador de la primera prueba.

**Dos rutas nuevas que REUSAN las pantallas de siempre**, no copias:

- **Datos del emisor** (`/ecommerce/emisor`) — la misma «Datos de mi empresa»: identificación fiscal,
  domicilio (lugar de expedición), contacto, logo, formato del PDF, **CSD**, manifiesto del PAC y
  correo. Lee el **CIF en PDF** y autollena.
- **Clientes (facturación)** (`/ecommerce/clientes`) — el mismo catálogo de receptores conforme al CFF
  Art. 29-A, con **CIF en PDF**, lectura de un XML de factura y captura a mano en una ventana.

Las dos entradas salen en el submenú **sólo** para el inquilino de sólo-ecommerce: quien usa NEXO
completo ya tiene Clientes bajo Facturas y el Emisor al pie del sidebar, y repetirlos sería menú
duplicado.

`CustomersPage` estrena `contable={false}`, que esconde la cuenta contable, los dos botones que la
generan y el campo del modal. No es cosmético: esas llamadas pegan a `/accounting`, gateado por
`requireModule('contabilidad')`, y a este inquilino le contestarían **403**.

En el hub, la revisión de la vitrina gana el renglón que explica el borrador: **«Sello digital (CSD)
para facturar»**, leído de `/vigencias`, con su liga para ir a cargarlo.

**Permisos, para que conste:** esto funciona porque `PUT /companies/:id` no exige ADMIN —deja pasar a
cualquiera cuyo `companyId` sea el de la empresa, y el usuario de la tienda es `role='USER'`. Es
comportamiento previo, pero ahora se depende de él.

`tsc` de backend y frontend, 197 pruebas verdes, build de producción. Entrada 29 de
`ERRORES_Y_SOLUCIONES.md`.

## 2026-11-24 (e-commerce) — La tienda ya decía quién vende; el menú bajó al sidebar y el hub se volvió vitrina

Cuatro cosas en el mismo lote, todas salidas de abrir la tienda recién revivida y mirarla como la mira
un comprador.

**1. La tienda sí tenía políticas: no había dónde verlas.** Las cuatro —envío, devoluciones, privacidad,
términos— se capturan en Tiendas desde hace semanas y el API ya las mandaba en cada carga. El storefront
las recibía y las tiraba: `grep` de «politica|terminos|footer» en la pantalla devolvía **cero**. La
migración de la tabla hasta lo daba por hecho («el storefront las muestra»); describía la intención, no
el código. Ahora hay **barra de confianza** bajo el encabezado y **pie de tienda**: quién vende y
factura (razón social, RFC, estado, contactos —la misma empresa que irá de emisor en el CFDI, así que no
se promete nada que el sistema no cumpla), los métodos de envío con su costo, y las cuatro políticas en
un modal que se lee sin salir de la tienda. Si un dato no está capturado, el bloque **no sale**: un
apartado vacío es peor que no tenerlo.

**2. El menú bajó al sidebar.** El hub eran diez tarjetas que repetían un menú que no existía: la
entrada «Comercio Electrónico» era una hoja suelta, sin submenú, mientras el resto de NEXO se navega por
el costado. Ahora es un `NavGroup` con sus nueve destinos, como Facturas o Contabilidad.

**3. El hub se volvió VISTA PREVIA.** Liberado del folleto, el cuerpo hace lo único que esa pantalla
puede hacer y ninguna otra: **enseñar la tienda como la ve el comprador**, dentro del sistema, con
selector de tienda, escritorio/teléfono, actualizar, copiar liga y abrir en pestaña. Al lado, una
**revisión de la vitrina** calculada sobre los datos reales —tienda activa, productos publicados, logo,
políticas, aviso de privacidad, métodos de envío— donde cada «falta» es una razón concreta por la que un
comprador se va, con su liga para arreglarlo.

**4. El borrador de «Pagar y facturar» ya dice por qué.** Si el PAC no responde (empresa en PRUEBAS, CSD
sin cargar, contraseña que no abre la `.key`), la factura queda en DRAFT ligada al pedido y el motivo
**se iba al log del servidor**. El merchant veía «(borrador)» y ningún porqué —y el inquilino de
sólo-ecommerce no puede abrir Facturas para averiguarlo. Ahora el motivo se guarda
(`ec_order.factura_error`) y se lee bajo el folio, con un botón **«Timbrar»** que reintenta sólo el
timbrado sin recapturar nada.

**De paso:** `Tiendas` enseñaba la liga como `tienda.hcgm.com.mx/<slug>`, un subdominio **que no
existe**; el merchant la copiaba a WhatsApp y no abría. Ahora enseña la que funciona, armada con
`import.meta.env.BASE_URL` igual que el botón.

Comprobado contra la tienda real con el servidor de desarrollo apuntado al backend vivo: pie correcto en
escritorio y en teléfono, modal con el texto que el merchant escribió, consola sin errores. Lo que vive
detrás del login —sidebar, hub, botón «Timbrar»— quedó verificado sólo por `tsc` y por el build.

Migración `2026-11-24b_ecommerce_pedido_factura.sql`. 197 pruebas verdes, `tsc` de backend y frontend,
build de producción. Entradas 27 y 28 de `ERRORES_Y_SOLUCIONES.md`.

## 2026-11-24 (storefront) — La tienda pública estaba muerta: un router de en medio pedía token por toda la API

La URL de la imagen de un producto —la que va dentro de un `<img src>`— contestaba
`{"success":false,"message":"No token provided"}`. No era la imagen: era **toda** la tienda del comprador.

El router del storefront estaba bien escrito y bien montado, y dice en su primera línea «API PÚBLICA …
SIN login». Moría antes de que lo llamaran. La pista fue que **una ruta inventada también daba 401**: si
algo que no existe contesta «falta token», el 401 no sale de ninguna ruta, sale de antes.

En Express, un router montado en la **raíz** de la API ve *todo* lo que entra a `/api/v1`, no sólo sus
rutas. Dos lo están —el del mailer y el de Carta Porte, porque sus rutas cuelgan de `/invoices/:id/…`— y
los dos abrían con `router.use(authenticateToken)`. Ese middleware corría para cada petición de la API y
cortaba la cadena con 401 antes de llegar a lo montado después.

Lo caro: **ya estaba advertido en el propio `app.ts`**, cuatro líneas más arriba, para el router de
documentos legales. La advertencia se cumplió moviendo *ese* router. El storefront nació después, debajo,
y volvió a caer en lo mismo. Un comentario avisa a quien lo lee; no protege.

Por eso el arreglo **no** fue subir el storefront de línea —eso funciona y deja la trampa armada para la
siguiente ruta pública—, sino quitarle a esos dos routers el poder de decidir por los demás: el auth pasa
a ir **ruta por ruta** (7 rutas). Lo que no casa con ellas sigue su camino.

De regalo, una ruta inexistente vuelve a dar **404** en vez de 401. No es cosmético: es lo que permite
distinguir «no está desplegado» de «está protegido» cuando se diagnostica desde fuera, y es justo lo que
faltó en diagnósticos anteriores.

Lo sostiene una prueba **estructural** (`backend/src/app-montaje.test.ts`): lee `app.ts`, saca los routers
montados en la raíz y falla si alguno trae `router.use(authenticateToken)`. No levanta servidor ni toca
base de datos, porque la regla es de montaje, no de ejecución. Comprobado que detecta la regresión.

197 pruebas verdes (191 + 6 nuevas), `tsc` del backend limpio. Entrada 26 de `ERRORES_Y_SOLUCIONES.md`.

## 2026-11-24 (correo + cobranza) — El correo del grupo sale de verdad, y el súper admin lleva el cobro

Tres cosas que estaban a medias, en el mismo lote.

**1. El correo deja de mandar lo que no se le pidió.** El bloque «Datos para tu pago» salía en TODO correo
de cobro y en la prueba de SMTP. Es dato para un cliente nuevo; al de años se lo repetía cada mes. Pasa a
ser **opcional y apagado por omisión** (`companies.mail_incluir_deposito`), encendible por empresa y
también por envío. Junto a él, un **texto adicional** propio de la casa (`mail_texto_adicional`) que se
escribe una vez y se antepone a la firma; la factura y el recibo de nómina conservan su cuerpo por omisión.
La prueba de SMTP se vuelve un **espejo**: enseña lo que de verdad va a salir, y cuando algo está apagado lo
dice. *Consecuencia:* el correo automático del cargo mensual ya no lleva los datos bancarios hasta que se
enciendan en la emisora.

**2. El recibo de nómina ya se manda.** Se marcaba «enviar por correo» y el correo nunca salía:
`nomina_recibos.enviado_at` se leía en tres lados y no lo escribía nadie. `envio-recibos.service` manda el
recibo **timbrado** con su PDF y su XML, uno por trabajador; un rebote no detiene a los demás y queda
escrito en `enviado_error`; a quien ya se le mandó se omite salvo reenvío. El **correo del trabajador** se
resuelve contra el expediente y se puede **capturar en la misma pantalla** —que es donde se descubre que
falta— quedando guardado también en el expediente, para no recapturarlo el mes que entra.

**3. El súper admin lleva el cobro, no una palomita.** El check «ya cobré» vivía en el navegador: se perdía
al recargar y no sabía de meses. Ahora vive en el cargo del periodo (`listo_para_facturar`), así que se
conserva dentro del mes y queda **limpio solo al cambiar de mes**. Al emitir se guardan el **consecutivo**
(`factura_folio`, `factura_uuid`) y la emisora; la lista enseña folio, importe del CFDI, lo cobrado y el
complemento. El cobro captura **importe, fecha y forma de pago** del Anexo 20, y desde ahí se timbra el
**complemento de pago (CFDI tipo P)** desde la misma emisora que timbró la factura —que es la única que
puede—. Arriba, el acumulado del mes: facturado, cobrado, por cobrar y cuántos cobros siguen **sin
complemento**, que es la deuda con el SAT que antes no se veía.

**Decisión de fondo.** Esas facturas se emiten PPD porque al facturar el cliente todavía no ha pagado; el
SAT pide el complemento cuando entra el dinero. Marcar «pagado» era un dato interno que no comprobaba nada.

Migración: `2026-11-24_correo_y_cobranza.sql`. 191 pruebas verdes, `tsc` de backend y frontend, build de
producción. Sin probar contra el PAC real ni contra un buzón real: eso se valida en vivo.

---

## 2026-11-26 (nómina · SUA) — NEXO alimenta al SUA: altas, movimientos, créditos, bitácora y un botón que lo hace todo

**Contexto.** El SUA es el programa de escritorio del IMSS donde se autodetermina la cuota. Su padrón se
capturaba a mano, trabajador por trabajador, aunque NEXO ya tenía esos mismos datos. El SUA sí sabe
importar: lee archivos de texto de longitud fija. Lo que faltaba era que alguien se los armara.

**La dirección importa:** NEXO **alimenta** al SUA, no al revés. No se lee nada del SUA hacia NEXO.

**De dónde salieron los layouts.** No de un manual —los publicados están incompletos y desactualizados:
dicen 164 posiciones donde el SUA 3.7.1 escribe 168—. Se sacaron de la **base del SUA en producción**
(`C:\Cobranza\SUA\SUA.MDB`, Access/Jet con contraseña, abierta por ACE OLEDB de 64 bits sobre una copia,
porque el driver ODBC de `.mdb` sólo existe en 32 bits y `SUA.exe` toma el archivo en exclusiva). Con la
utilería del propio SUA se exportaron sus `.txt` y se cotejó cada renglón contra su renglón de las tablas
`Asegura`, `Afiliacion` y `Movtos`. Los créditos cuadraron **21 de 21**.

Eso descubrió lo que ningún manual dice: **el valor del descuento del crédito cambia de escala según el
tipo**. El campo mide 8 posiciones, pero la cuota fija lleva **3 decimales implícitos** (`01424910` =
1,424.91) y el factor VSM lleva **4** (`00085100` = 8.5100). Con una sola regla, el SUA habría leído
14,249.10 en un caso y 0.0851 en el otro. También explicó el 164 contra 168: el SUA 3.7.1 agregó
*pensionado* y *clave de municipio* al final del registro.

**Lo que se construyó.** Cuatro archivos: `Aseg.txt` (168) y `Afil.txt` (80) para las **altas**,
`Movt.txt` (49) para **baja 02, modificación de salario 07 y reingreso 08**, y `Cred.txt` (52) para los
**créditos INFONAVIT** (15 inicio, 16 suspensión, 17 reinicio, 19 cambio de valor). El motor
(`sua-export.ts`) no toca la base y reutiliza los ayudantes de relleno del IDSE; el puente
(`sua-export.service.ts`) lee el expediente, porque lo que entra al SUA no debe depender de lo que
alcanzó a copiar la pantalla.

**Decisiones de fondo:**

1. **Dos pasos separados, no un botón que mande todo junto.** Primero las altas, luego los movimientos.
   Un movimiento de alguien que el SUA no conoce se rechaza. Las pestañas están numeradas por eso.
2. **El sexo y la entidad de nacimiento se deducen del CURP** contra el catálogo `Estados` del propio SUA
   (copiado a `ENTIDADES_SUA`), que es lo que el SUA valida contra sí mismo. El `c_Estado` del SAT daría
   nombres que no son los suyos. Cuidado con la trampa: la `M` del CURP es *Mujer* y en el SUA se escribe
   `F`.
3. **Lo que el expediente no guarda son parámetros, no constantes escondidas**: tipo de trabajador,
   jornada, UMF, ocupación, clave de ubicación, municipio, pensionado. Los valores por omisión son los que
   predominan en la base real (permanente 1,161 de 1,222 registros), no inventos.
4. **La bitácora no reusa `nomina_idse_lotes`.** El IDSE devuelve un acuse en PDF; el SUA no devuelve nada
   —deja sus rechazos en los `ErrImp*.txt` de su carpeta—. Por eso el lote se cierra con un **resultado**
   que captura quien importó (`PENDIENTE` / `IMPORTADO` / `CON_ERRORES` con el `ErrImp` pegado tal cual), y
   un lote **con errores deja de contar como enviado**: sus movimientos reaparecen como pendientes, porque
   no entraron. Mezclar los dos modelos habría dejado columnas muertas en cada renglón.
5. **La bitácora guarda la foto, no la referencia**: NSS, fecha e importe *como se mandaron*. Si el
   expediente cambia después, sigue diciendo lo que se envió ese día, que es lo único que sirve para
   cotejar contra el SUA.
6. **El aviso de «sin alta anotada» sólo sale si la bitácora ya trae altas.** El padrón del SUA casi
   siempre viene de antes que esta bitácora; sin esa condición el aviso sería ruido en cada generación.
7. **El botón automático omite, no frena.** En el modo a mano, que falte un dato detiene todo: alguien
   marcó ese renglón a propósito. En automático nadie eligió al que viene sin NSS, y parar por él dejaría
   sin mandar a los otros treinta que sí están bien; se omite y se nombra. Si las **altas** truenan sí se
   detiene todo.
8. **Si el apunte a la bitácora falla, el archivo se entrega igual** y el aviso lo dice. Perder el registro
   es malo; no entregar el archivo ya generado es peor.

**Pantalla.** Nómina → **SUA · Importación** (`/nomina/sua`), junto a IMSS · IDSE. Pestañas `1 · Altas`,
`2 · Movimientos`, `3 · Créditos` y `Bitácora`. Arranca en el mes en curso; cada renglón dice *listo*, lo
que le **falta**, o *ya se mandó* con su fecha. La modificación de salario se agrega buscando al
trabajador: no es un evento con fecha en el expediente.

**Consecuencia.** El alta de un trabajador deja de teclearse dos veces. Y lo que ya se mandó queda escrito,
así que el sistema avisa antes de repetir en vez de que el SUA lo rechace después con un «Ya existe» que
hay que ir a leer en un archivo de su carpeta.

Migración: `2026-11-26b_sua_lotes.sql` (probada con el runner real contra Postgres local). 24 pruebas
nuevas del motor, `tsc` limpio en backend y frontend. **Sin probar importando de verdad en el SUA**: eso se
valida con el primer lote real. El descuento **por porcentaje** no existe en la base de referencia, así que
su escala es inferencia por analogía con el factor y el generador avisa cada vez.
Commits: `678f488`, `38b204f`, `3b70c13`, `9e69817`. Detalle en `docs/NEXO_A_SUA.md`.

---

## 2026-11-29 (contabilidad · fiscal) — Capítulo X y Art. 28-XXXII: la reforma de 2027 ya se puede calcular

**Contexto.** La reforma del DOF 13-11-2026 entra en vigor el 1-ene-2027 y mete dos mecanismos nuevos que le pegan a
la persona moral grande: el **Capítulo X del Título II** (arts. 78-A a 78-F), que topa las deducciones y la
amortización de pérdidas de quien pasa de 50 millones de ingresos, y la reforma al **Art. 28-XXXII**, que baja el
límite de intereses netos deducibles del 30 % al **20 %** de la utilidad fiscal ajustada. Estaban anotados como
pendientes desde que se leyó el decreto; faltaba un mes para que aplicaran.

**Cómo se leyó la ley.** Del decreto, no de un resumen: el PDF está en el Raw del vault y el cálculo se escribió
artículo por artículo. Tres cosas que el texto esconde y que las pruebas fijan:

1. **El umbral de los 20 millones se RESTA, no sólo filtra.** Los intereses netos son `a cargo − a favor −
   20,000,000`. La cifra primero decide si la fracción aplica y después baja la base.
2. **La utilidad fiscal ajustada se determina aunque haya pérdida**, y si queda en cero o negativa **no se deduce
   ningún interés** sujeto a la fracción: el límite es cero, no «no aplica».
3. **El orden entre el 78-B y el 78-C importa.** Topar primero las deducciones SUBE la utilidad fiscal, y con ella
   sube el tope del 50 % de las pérdidas. Hacerlo al revés da otro número.

**Decisiones de fondo:**

1. **Motor puro, aparte del servicio.** `lisr-2027.ts` recibe números y devuelve números: no toca la base ni sabe de
   empresas. Es lo que permite probarlo contra el texto —26 pruebas con cuentas hechas a mano— y lo que deja usarlo
   igual en el papel anual que en el pago provisional. Algo que se aplica una vez al año y que nadie revisa hasta la
   auditoría no puede vivir sólo dentro de una consulta SQL.
2. **Lo que no está en un CFDI se captura, no se inventa.** Los intereses devengados, la deducción de inversiones,
   las pérdidas pendientes y las excepciones del 78-E no se deducen de un comprobante. NEXO propone ingresos y
   deducciones desde los CFDI en base devengada, los deja pisar con los de la declaración, y pide el resto. Este
   papel decide cuánto ISR paga una empresa grande: adivinar un renglón sería peor que pedirlo.
3. **Las nueve excepciones del 78-E son casillas.** Dependen del régimen, de la antigüedad en el RFC y de qué
   estímulos aplicó la empresa. El motor las respeta y no intenta deducirlas.
4. **La PTU no se toca.** El 78-A, segundo párrafo, manda determinar la renta gravable del reparto **sin** los
   límites. Topar las deducciones subiría la base y el legislador no quiso que el tope le costara a los trabajadores;
   la cédula lo enseña en su propio renglón para que se vea que es a propósito.
5. **Una interpretación que se documenta en vez de esconderse.** La utilidad fiscal ajustada parte de la «utilidad
   fiscal del Art. 9, fr. I»; para un sujeto del Capítulo X esa utilidad ya viene con las deducciones topadas (el
   78-A dice «para efectos del artículo 9»), así que se usa la de después del 78-B. Con la utilidad sin topar el
   límite de intereses saldría más bajo. Queda escrito en `docs/LISR_2027.md`: si el SAT aclara lo contrario en
   reglas —el 78-F lo faculta—, es una línea.
6. **El pago provisional ya no es sólo coeficiente × ingresos.** El transitorio de 2027 multiplica el coeficiente por
   1.0658 o por 2.6162 según cuánto deducía la empresa en su última anual, y el 78-D topa la pérdida amortizable al
   50 %. Las dos cosas entraron en la cédula de PM que ya existía, y sólo se activan con los datos de la última anual
   capturados: sin ellos el coeficiente queda como estaba y la cédula lo dice.

**Consecuencia.** Una empresa de 200 millones que deduce 180 ve, en una pantalla, que su ISR pasa de cero a 2.97
millones por el mecanismo, y de dónde sale cada renglón. Antes eso había que armarlo en Excel a mano, en enero, con
la ley abierta al lado.

Migración `2026-11-29b_lisr_2027_capitulo_x.sql` (aplicada con el runner real contra Postgres local). 370 pruebas
verdes, `tsc` limpio en los dos lados, y el papel de trabajo con su Excel y su PDF generados contra la base local.
**Sin probar contra una declaración real:** las reglas del SAT del 78-F todavía no salen. Detalle en
`docs/LISR_2027.md`.

---

## 2026-11-30 (contabilidad) — Cédula de RETENCIONES: lo que la empresa retiene y entera

Las cédulas contestaban cuánto ISR y cuánto IVA debe la empresa **por lo suyo**. No
contestaban la otra mitad del día 17: *«cuánto le retuve a mis RESICO, a mis honorarios, a
mis arrendadores, a mis fletes y a mis trabajadores»*. Eso sale ahora en una pestaña nueva
de **Contabilidad → Cédulas fiscales → Retenciones (como retenedor)**, un renglón por
concepto con su nombre y los doce meses en columnas.

**No se confunde con el «IVA retenido» de la cédula de IVA.** Allá es el que a la empresa
LE retienen sus clientes y le resta a su impuesto trasladado; acá es el que la empresa
RETIENE y es una deuda con el SAT. Son dos renglones distintos de la declaración y la
pantalla lo dice de entrada.

**De dónde sale cada cifra.** De los XML, no de una captura: los nodos `Retencion` de los
CFDI **recibidos** (el receptor es quien retiene), los `RetencionDR`/`RetencionP` de los
complementos de pago, y la deducción 002 del complemento de nómina de los CFDI **emitidos
tipo N**. Base de flujo de efectivo, igual que el resto de la pantalla: la retención nace
al PAGAR. La nómina cae en el mes de su `FechaPago`, no en el de emisión — el recibo de la
última quincena de diciembre se timbra en enero y es de diciembre.

**Cómo se le pone nombre a cada retención, que es lo delicado.** El CFDI no dice «esto es
honorarios». Dice dos cosas verificables: la **tasa** del nodo y el **régimen fiscal del
emisor**. Se clasifica en ese orden — la tasa manda, porque es la que determinó el importe;
el régimen sólo desempata (10 % es honorarios si el emisor es 612 y arrendamiento si es
606). **Lo que no empata con un patrón conocido NO se fuerza**: cae en «otras», con su tasa
a la vista. Una retención mal etiquetada se entera en el renglón equivocado. Las tasas y
los fundamentos son los MISMOS del catálogo de productos y de la pantalla de facturación:
si el sistema retiene 10.6667 % al facturar, tiene que reconocer 10.6667 % al leer.

**Lo que la cédula no puede ver, lo dice.** Avisa de las facturas PPD con retención que aún
no se pagan, de los complementos de pago 1.0 (que no llevaban impuestos), de los
comprobantes cuyo desglose por concepto no cuadra con su propio resumen — ahí se respeta
el total del resumen y **no** se reparte a tasas que el XML no respalda —, y de que los
CFDI de «Retenciones e información de pagos» (extranjero, dividendos, intereses) todavía
no se descargan. También avisa cuando el subsidio entregado supera al ISR de nómina: ese
sobrante **no se recorta a cero**, se acredita contra el ISR propio o el retenido a
terceros.

Debajo de la matriz hay un **detalle por proveedor** (mes, concepto, RFC, número de CFDI,
base y retenido) para contestar «¿de dónde salió este importe?» sin salir de la pantalla.
Excel y PDF por la puerta que ya existía.

**De pasada, un defecto viejo en TODOS los reportes.** Al mirar el PDF de muestra se vio que
el renglón «(−) Subsidio» se imprimía **«(") Subsidio»**: la Helvetica de serie de PDFKit
sólo cubre WinAnsi y el MENOS matemático no está ahí — no da error, sale otro glifo. En
pantalla y en Excel se veía bien, así que llevaba meses imprimiéndose mal. `textoImprimible`
lo corrige en el renderizador común, de una vez para todos los reportes. Entrada 41 de
`docs/ERRORES_Y_SOLUCIONES.md`.

**Consecuencia.** 446 pruebas verdes (50 nuevas), `tsc` limpio en los dos lados. Muestra en
`scripts/muestra-retenciones.ts`, que arma la cédula con todos los conceptos a la vez — con
una sola retención, un formato que no quepa parece correcto. **Sin probar contra una base
real todavía:** los números hay que cotejarlos contra el papel de trabajo del contador antes
de declarar.

---

## 2026-11-30 (reportes) — La marca de la casa pasa a membrete, arriba a la derecha

**Qué cambió.** En los Excel, el logo de GDM NEXO y la leyenda «Reporte emitido por GDM
NEXO» estaban al pie, en gris, debajo de la última fila: se encontraban al final, cuando
ya nadie estaba mirando. Ahora van **arriba a la derecha**, en la banda del encabezado —el
logo y debajo la leyenda en **azul marino, negrita y cursiva**—, como el membrete de una
hoja con papelería. Casi todos los reportes congelan las primeras filas, así que el
membrete queda a la vista aunque la hoja se recorra.

**Dónde está.** `backend/src/utils/excel-nexo.ts`, que es por donde pasan los veintitantos
Excel del sistema: el cambio es uno y los cubre a todos. El azul es el de la casa, el
mismo de la banda INGRESOS de la paleta (`C.ingresos`), no uno nuevo.

**La regla que importa no es el adorno.** El membrete sólo sube cuando **ahí no estorba**:
la hoja debe tener al menos cuatro columnas de datos y quedar una columna entera libre
entre lo último escrito en el encabezado y la orilla derecha. El motivo es el derrame —
Excel extiende un texto largo sobre las celdas vacías de al lado y lo corta en cuanto una
deja de estarlo—, así que un membrete sin aire le mocharía la cola a un «Generado: …».
Cuando no cabe (hojas angostas, o con dato hasta la última columna) la marca se queda al
pie, como estaba. Un membrete encima de una cifra no es un membrete: es una cifra tapada.
Las plantillas que se vuelven a SUBIR siguen sin leyenda, para que no entre al importador
como un registro.

**De pasada: la hora de los reportes estaba seis horas adelantada.** El archivo que destapó
esto decía `Generado: 23:47` y eran las 17:47: `fechaHoraMx()` usaba la hora del servidor
—Render corre en UTC— en vez de la de México. Ahora la conversión la hace `Intl` con
`America/Mexico_City`. Afecta al encabezado de todos los Excel y al pie «Elaborado:» de
todos los PDF. Entrada 42 de `docs/ERRORES_Y_SOLUCIONES.md`.

**Consecuencia.** 459 pruebas verdes (13 nuevas, 2 suites nuevas), `tsc` limpio. El
cambio es **sólo de backend**: no hay que volver a subir la carpeta `erp/`. Verificado
abriendo el `.xlsx` generado y leyendo su XML —la leyenda en `M4`, el logo anclado en
`M2`, la fuente `<b/><i/><color rgb="FF1E3D6E"/>`—; no hay LibreOffice en este equipo
para renderizarlo, así que **la vista final hay que darle un ojo al abrirlo**.

---

## 2026-11-30 (reportes · cédulas) — Membrete también en los PDF, y la pantalla de cédulas enseña sólo lo que le toca

**Membrete en el PDF.** Lo mismo que se hizo en los Excel: el logo de GDM NEXO y la leyenda
«Reporte emitido por GDM NEXO» pasan a la esquina **superior derecha**, en **azul marino,
negrita y cursiva**. Va en la **primera hoja**; en las de continuación la marca se queda al
pie, porque arriba empieza la cinta oscura con los títulos de las columnas y un membrete ahí
sería un encabezado tapado. El encabezado del reporte reserva 120 pt a la derecha para que
una razón social larga no se meta por debajo del logo.

**Los COMPROBANTES no se tocan.** La factura, la nota de crédito y el complemento de pago
siguen con su línea discreta «Sistema de GDM NEXO» al pie, en plata. Un membrete de software
arriba a la derecha de un CFDI compite con el membrete del emisor, que es de quien es el
documento.

**De paso, dos defectos.** (1) El nombre de la empresa se **encimaba con el título** cuando
era largo: `ellipsis` sin `height` no recorta en PDFKit, parte el texto en dos renglones, y
el encabezado avanza una altura fija. Entrada **43**. (2) El sello de hora iba seis horas
adelantado en **otros ocho reportes** que armaban su propia fecha con el reloj del servidor
—balance general, estado de resultados contable, los de nómina, revisión anual, tiempo extra,
historial de facturas y los PDF de ventas y cobranza—: todos pasaron a `fechaHoraMx()`.
Amplía la entrada **42**.

**Cédulas fiscales: se esconde lo que no le toca a la empresa.** Hasta hoy la pantalla
enseñaba las siete cédulas y apagaba las ajenas (decisión del 2026-09-28: «ver el panorama»).
El usuario la cambió: siete cédulas en fila, seis de ellas ajenas, no son panorama — son seis
oportunidades de abrir la equivocada y determinar un impuesto que no se debe. Ahora se ven
la de **IVA** (universal), la de **ISR del régimen propio** y la de **retenciones**; las
demás se esconden. Una casilla **«Ver todas»** las trae de vuelta: nada queda inalcanzable
para el contador que revisa otro régimen.

**Y la de retenciones NO va por régimen.** Retener es obligación de quien PAGA. El backend
(`regimenCedulas`) averigua en la bóveda si la empresa tiene **nómina timbrada** —en todo el
histórico: quien ya tuvo trabajadores sigue enterando— o **CFDI recibidos con retención** en
el ejercicio que se está viendo, y la pestaña aparece con el motivo en su globo. Ruta
`GET /accounting/cedulas/regimen?anio=`.

**El detalle de retenciones abre en el MES EN CURSO.** «De dónde salió cada importe» arrancaba
con los doce meses juntos; lo que se entera es un mes, y la lista completa obliga a buscar el
renglón que importa entre los otros once. En un ejercicio cerrado no hay mes en curso y se
abre con todo el año. El año completo sigue a un clic, en el mismo selector.

**Consecuencia.** 459 pruebas verdes, `tsc` limpio en los dos lados, build limpio. El PDF se
revisó **mirándolo**: muestra de una y de dos hojas renderizadas a PNG. Toca backend **y**
frontend: hay que empujar y volver a subir la carpeta `erp/`.

---

## 2026-12-01 (facturación) — No se podía timbrar la factura de servicios a un cliente nuevo

**Qué pasaba.** En Súper admin → Facturación mensual → «Generar factura de servicios», al
apretar «Timbrar CFDI» con un cliente que todavía no estaba en el catálogo de la emisora,
salía en rojo `violates check constraint "chk_tercero_con_rol"` y no se timbraba nada.

**Por qué.** `upsertPlatformCustomer` daba de alta al tercero **sin rol**, y desde la
migración `2026-08-20c` un tercero tiene que ser al menos una cosa —cliente, proveedor,
acreedor o deudor—. El alta es anterior a esa restricción y nadie la revisó al ponerla.

**Arreglo.** `es_cliente = TRUE` al crear —la empresa que paga el servicio es un cliente de
la emisora— y, cuando el tercero ya existía, un `UPDATE` que se lo **asegura** sin quitarle
los otros roles. Esa segunda mitad importa más de lo que parece: `chk_tercero_con_rol` es
`NOT VALID`, lo que sólo significa que los renglones viejos no se revisaron al crearla;
cada INSERT **y cada UPDATE** sí se revisan, así que refrescarle el correo a un tercero sin
rol tronaba igual.

**Para que no vuelva.** `modules/customers/terceros-con-rol.test.ts` recorre todas las
fuentes y falla si algún `INSERT INTO customers` se olvida de la bandera de rol. Se
comprobó que la prueba truena con el defecto puesto de vuelta. Entrada **44** de
`docs/ERRORES_Y_SOLUCIONES.md`.

**Consecuencia.** 462 pruebas verdes (3 nuevas), `tsc` limpio. **Sólo backend**: no hay que
volver a subir la carpeta `erp/`. Queda apuntado en `docs/PENDIENTES.md` que los terceros
viejos sin rol pueden tronar cualquier UPDATE que los toque, y que no se arreglan
adivinando.

---

## 2026-12-01 (facturación) — El cobro de una factura de servicios se entera venga de donde venga

**Qué pasaba.** Un renglón de Facturación mensual con su CFDI emitido seguía diciendo
**«Sin cobrar»** aunque el cliente ya había pagado y el complemento estaba timbrado. La
pantalla lee `facturacion_mensual.cobrado_mxn`, una **copia** del cobro que sólo escribían
los botones de esa misma pantalla; el cobro se había capturado por el camino natural
—Tesorería / Facturas de la emisora—, que escribe en `payments` y no sabe del cargo mensual.

**Las dos mitades del arreglo.** (1) La lista **lee los pagos** de cada factura
(`cobrosDelPeriodo`, en su propia consulta para que un error ahí no tumbe la pantalla) y se
queda con el **mayor** entre la copia y los pagos: cada fuente sabe algo que la otra no, y
así nunca se esconde un cobro que ya ocurrió — que es lo que lleva a cobrarle dos veces a
quien ya pagó. (2) Al crear un pago, `conciliarCobroDeServicios` pone al día el cargo
—importe, fecha, complemento, `PAGADO` si quedó cubierto— y **levanta la suspensión** del
cliente. Vive en su propio archivo, sólo con la base y la bitácora, para que `payments`
pueda llamarlo sin cerrar un ciclo de imports con facturación.

**Una trampa que casi se cuela.** La fusión del cobro con el renglón se hace con
`Object.assign`, y la consulta devolvía también el `id` del cargo: habría pisado el `id` de
la EMPRESA y con él todo el renglón —usuarios, timbres, precio—. El mapa guarda sólo los
campos del cobro.

**Consecuencia.** 470 pruebas verdes (8 nuevas), `tsc` limpio en los dos lados. **Sólo
backend**: no hay que volver a subir la carpeta `erp/`. Entrada **45** de
`docs/ERRORES_Y_SOLUCIONES.md`. **No probado contra la base real** —las consultas nuevas no
se pueden correr sin Postgres—: hay que mirar el renglón después del deploy.

---

## 2026-12-01 (contabilidad) — El IVA del cobro de ventas: 209 → 208, y en un solo lugar

**La regla, como la dijo el usuario.** Al contabilizar el cobro de una venta (el timbre de
pago): **cargo a Banco y abono al Cliente por el total**, y **cargo al IVA «por pagar» (209)
con abono al IVA «pagado» (208) por el importe del IVA** — así el cliente queda saldado y el
IVA cobrado queda donde se calcula la declaración.

**Lo que se encontró al revisarla.** De los tres caminos que generan un cobro, el de los
complementos de pago siempre estuvo bien; los otros dos —`generarCobroPue`, que es el de la
pestaña «Pagos de ventas», y el auto-cobro de las ventas PUE— lo hacían **al revés**: cargo
al 208 y abono al 209. La póliza cuadra igual, así que ningún candado lo detiene; lo que
queda mal es el saldo: el IVA ya cobrado se registra como no cobrado y la declaración sale
corta.

**De dónde salía la confusión.** De los apodos. El catálogo del SAT dice
**208 = trasladado COBRADO** y **209 = trasladado NO cobrado**, pero en el código se les
llamaba «IVA por pagar» y «IVA pagado», que suenan al revés de lo que son. El lado de
compras nunca se equivocó porque ahí los nombres sí ayudan (118 pagado / 119 por acreditar).

**Y una precisión que no estaba.** Las dos líneas del IVA **sólo van en PPD**. Una venta PUE
nace cobrada: su IVA ya se abonó a 208 en la póliza de la venta, y reclasificarlo en el
cobro lo sacaría de ahí. El auto-cobro de las PUE ya no toca el IVA.

**Dónde vive ahora.** En `lineasIvaCobro()`, una sola pieza que usan los tres caminos, con
los nombres del catálogo. `iva-cobro.test.ts` fija el sentido con nombres de cuenta, porque
invertirlo no desbalancea nada y por eso no lo caza ninguna otra prueba.

**Consecuencia.** 474 pruebas verdes (4 nuevas), `tsc` limpio. **Sólo backend.** Las pólizas
que ya se generaron invertidas **se quedan como están** —una póliza asentada se reversa, no
se edita—; la consulta para encontrarlas está en la entrada **46** de
`docs/ERRORES_Y_SOLUCIONES.md`.

---

## 2026-12-01 (contabilidad) — «Cobro de ventas»: cada pestaña enseña SU póliza

**Qué pasaba.** El ojo de la pestaña de cobros abría el asiento de la **venta** —el mismo
que ya se ve en Ventas—, no el del cobro. Se veía como si la codificación se repitiera.

**Por qué.** El modal pedía todas las pólizas del CFDI y pintaba la primera, que es la
venta. Y la del cobro ni siquiera venía en esa lista: un **complemento de pago se
contabiliza con SU propio UUID**, y el enlace con la factura vive sólo dentro del XML, en
los `DoctoRelacionado`. Buscando por el UUID de la factura no aparecía. El cobro de una PUE
sí salía —sus renglones llevan el UUID de la factura—, así que el síntoma iba y venía.

**Arreglo.** `asientoPorUuid` resuelve primero los complementos que amparan la factura
(`repsQueAmparan`) y busca las pólizas de las dos cosas; funciona hacia atrás, sin volver a
contabilizar. Y el modal acepta un `filtro`: la pestaña de cobros pide el **cobro**, la de
pagos el **pago**, y si no hay lo dice en vez de enseñar otra póliza.

**Renombres pedidos.** La pestaña «Pagos de ventas» pasa a **«Cobro de ventas»** —eso es: el
dinero que ENTRA; el pago es el de compras— y el botón deja de decir «(complementos)»,
porque también contabiliza el cobro directo de las PUE, que no llevan complemento.

**Consecuencia.** 479 pruebas verdes (5 nuevas: el lector de `DoctoRelacionado`, que es el
único hilo entre una factura y su cobro y no tenía ninguna), `tsc` limpio en los dos lados.
Toca backend **y** frontend: hay que empujar y volver a subir la carpeta `erp/`.
Entrada **47** de `docs/ERRORES_Y_SOLUCIONES.md`.

---

## 2026-12-01 (contabilidad) — El alta rápida de cuentas numera con la máscara, no pegando dígitos

**Qué pasaba.** Al crear la cuenta de un proveedor nuevo desde «Crear la cuenta que falta», el
número propuesto era `2-10-05-000-001`: el mayor completo más tres dígitos pegados. Lo
correcto es `2-10-05-001`, porque el último segmento de la máscara ES el hueco del tercero.

**Por qué.** Una segunda copia de la regla. El servidor ya numeraba bien —`siguienteCodigoHijo`,
con endpoint y pruebas que cubren este mismo caso— y el Catálogo de cuentas ya lo usaba; el
modal lo calculaba aparte, con el formato viejo, y se quedó atrás cuando la regla cambió.

**Arreglo.** El modal pregunta el número al servidor y borra su cálculo. Con eso hereda lo que
el servidor ya hacía: último segmento de la máscara y **primer hueco libre** —el que dejó un
tercero dado de baja— en vez de crecer siempre al final. Si no hay número, el botón se apaga
y se enseña el motivo del servidor en vez de un botón muerto. Aplica igual a clientes y
proveedores: la regla la pone el mayor del que cuelga, no el tipo de tercero.

**Consecuencia.** Sólo frontend —el backend ya estaba bien— pero hay que **volver a subir la
carpeta `erp/`**. 479 pruebas verdes, `tsc` y build limpios. Entrada **48** de
`docs/ERRORES_Y_SOLUCIONES.md`.

---

## 2026-12-01 (contabilidad) — El alta de cuentas aceptaba el número que ella misma generaba

**Qué pasaba.** El modal proponía `2-10-05-153` para un proveedor nuevo y, al guardarlo, la
misma función lo rechazaba: «no cuelga de 21005000».

**Por qué.** La comprobación compara por segmentos ignorando los ceros finales del padre, pero
**sólo si el código del padre trae separadores**. Este catálogo los guarda en puro dígito, así
que caía al prefijo literal: `21005153` no empieza con `21005000`. Generar el número y
aceptarlo vivían en reglas separadas, y una se actualizó sin la otra.

**Arreglo.** `puedeColgar()` acepta por cualquiera de las dos vías —segmentos escritos o
máscara de la empresa—, y `comoElPadre()` escribe el hijo como sus hermanos: si el catálogo
guarda `21005000`, el hijo nace `21005153`. Mezclar los dos formatos del mismo número rompe
las búsquedas por código exacto, que es como el motor encuentra la cuenta asignada a un CFDI.
Por lo mismo, el modal asigna al tercero el código que el **servidor creó**, no el que propuso.

**Consecuencia.** 486 pruebas verdes (7 nuevas, con el caso real), `tsc` y build limpios.
Toca backend **y** frontend. Entrada **49** de `docs/ERRORES_Y_SOLUCIONES.md`.

---

## 2026-12-02 (contabilidad) — Catálogo de 9 dígitos con máscara de 8: el alta de clientes no tenía salida

**Qué pasaba.** Al crear la cuenta de un cliente nuevo no salía número automático y el aviso
decía «no está en la máscara; captura el código a mano» en una pantalla sin dónde capturarlo.

**Por qué.** La máscara de la empresa no coincide con sus propias cuentas: el catálogo de
clientes va `1-10-25-####` (nueve dígitos) y, al no haber máscara fijada, NEXO usa la de
omisión, de ocho. Lo que se ve como `1-10-25-0000` es `110250000` repartido en una máscara
que no le queda: `formatCuenta` pega al final los dígitos que sobran. Sin máscara que cuadre
no hay número automático **ni** validación de «cuelga de su padre» —los códigos se guardan sin
separadores y por prefijo literal `110252193` no empieza con `110250000`—.

**Arreglo, en tres partes.** El aviso dice los dos largos y manda a Catálogo de cuentas; el
modal deja escribir el código cuando no hay automático; y la comprobación acepta al hermano
legítimo comparando los dígitos sin los ceros finales del padre. Sin la tercera, la segunda no
servía: el código escrito a mano se rechazaba igual.

**El arreglo de fondo sigue siendo la máscara**, y es decisión del usuario: con
`#-##-##-####` puesta vuelve el número automático, el primer hueco libre y la validación por
segmentos. Queda apuntado en `docs/PENDIENTES.md`, junto con revisar las cuentas que NEXO
creó con la máscara equivocada.

**Consecuencia.** 487 pruebas verdes, `tsc` y build limpios. Toca backend **y** frontend.
Entrada **50** de `docs/ERRORES_Y_SOLUCIONES.md`.

---

## 2026-12-02 (contabilidad) — El catálogo del SAT, abreviado: «200---01» y sin número automático

**Qué pasaba.** En la empresa cuyo catálogo usa la numeración del SAT, al fijar la
máscara `###-##-###` el mayor se veía `200---01` y el alta de subcuentas no proponía
número. Debía verse `200-01-000` y proponer `200-01-001`.

**Por qué.** Ese catálogo se escribe **abreviado** —«201-01 Proveedores nacionales»,
no `201-01-000`— y los segmentos que no se escriben son **ceros**, no segmentos que
falten. El motor exigía el largo exacto de la máscara, así que tomaba un código
legítimo por uno roto: en el despliegue, la regla de las subcuentas de tercero
(«base + sufijo») se tragó el `200-01` y soltó los separadores de la máscara sin nada
entre ellos; en la numeración, `siguienteCodigoHijo` no sabía qué segmento le tocaba
al hijo.

Es el reverso de lo de ayer (ERRORES #50): allá **sobraban** dígitos —una máscara mal
puesta, que se arregla y no se adivina—; aquí **faltan**, y eso tiene una sola lectura.

**Arreglo.** Una regla, `digitosEnMascara`: *un código más corto que la máscara es el
mismo código con ceros a la derecha*, usada para numerar, para ubicar el nivel y para
ver de quién cuelga una cuenta. Lo que sobra sigue devolviendo null. Además,
`comoElPadre` pasó a `comoElCatalogo`: el hijo se escribe como escribe el catálogo
—separador de sus hermanos y, si el catálogo abrevia, también abreviado—, en vez de
imponer el formato de la máscara y dejar dos escrituras del mismo número.

**Consecuencia.** 495 pruebas verdes (31 suites), `tsc` y build limpios. Los 12 casos
de despliegue se comprobaron transpilando `formatCuenta` tal cual, porque el frontend
no tiene runner. Toca backend **y** frontend. Entrada **51** de
`docs/ERRORES_Y_SOLUCIONES.md`.

---

## 2026-12-02 (contabilidad) — El cobro no cancelaba el IVA de una venta migrada

**Qué pasaba.** La factura `EWNZYE-I-14` (PUE) tenía su venta migrada con el IVA
abonado a **209** (trasladado NO cobrado) y su cobro sólo hacía *cargo banco /
abono cliente*: $1,780.66 clavados en 209 para siempre.

**Por qué.** El cobro deducía dónde estaba el IVA **por el método de pago** —PUE
→ «ya está en 208, no se toca»—, y eso sólo vale si la venta la asentó NEXO. Una
venta traída de un respaldo la asentó el sistema anterior. La póliza cuadra igual,
así que ningún candado lo caza: se ve en la declaración, corta.

**Arreglo.** Se deja de deducir y se LEE la póliza del devengo:
`ivaPendienteDelCfdi` dice en qué cuenta quedó el IVA pendiente y cuánto (saldo
neto, así que lo ya reclasificado da 0), y `reclasificacionIva` decide —nunca
mueve más de lo pendiente—. Se carga la cuenta 209 **que usó la venta**, no la del
agrupador. Mismo criterio del lado compras (119 → 118), que reclasificaba siempre
y duplicaba el 118 de las compras migradas.

**Y la balanza.** No era un error del motor: `accounting_period_balances` es una
FOTO y contabilizar no la mueve. Re-derivarla automáticamente borraría las
balanzas externas cargadas, así que en vez de automatizarlo se **avisa**:
`balanzaDesactualizada` compara totales (no fechas, para que cuente también lo
corregido y lo descontabilizado) y la pantalla muestra el aviso con el botón.

**Pendiente del usuario.** Los cobros ya generados sin las líneas de IVA siguen
así: hay que descontabilizar y volver a contabilizar esos cobros. La consulta para
encontrarlos está en la entrada **52** de `docs/ERRORES_Y_SOLUCIONES.md`.

**Consecuencia.** 502 pruebas verdes (7 nuevas), `tsc` y build limpios. Toca
backend **y** frontend. Nada probado contra la base real.

---

## 2026-12-02 (contabilidad) — `journal_lines.company_id` no existe

**Qué pasaba.** El script de diagnóstico del IVA atorado falló en Render con
*column reference «company_id» is ambiguous*.

**Por qué.** `journal_lines` no tiene `company_id`: la empresa se hereda de la
póliza. Un nombre sin calificar que no existe en la tabla de adentro no falla, se
**escapa al ámbito de afuera**: con una sola tabla que lo tenga allá, la condición
queda siempre cierta y nadie lo nota (así llevaba meses `asientoPorUuid`); con dos,
revienta. Lo segundo le pasó a `ivaPendienteDelCfdi` —la consulta del arreglo del
IVA del mismo día—, y la llaman el cobro y el pago: **todo cobro habría fallado**
al intentarlo.

**Arreglo.** `polizaDeCfdi(alias, comparacion)` junto a `cfdiYaContabilizado`: la
misma regla de las tres vías, mirada desde la póliza y sin company_id (lo hereda
de `jl.entry_id = e.id`). La usan `ivaPendienteDelCfdi`, `asientoPorUuid` y el
script. Prueba que fija que la regla no menciona `company_id`.

**Verificado con `EXPLAIN` contra el esquema real**, no leyendo: las cinco
consultas tocadas pasan y la versión anterior falla con el mismo mensaje del
usuario. Ese es el método a partir de ahora para cualquier SQL nuevo.

**Consecuencia.** 508 pruebas verdes (6 nuevas), 32 suites, `tsc` limpio.
Entrada **53** de `docs/ERRORES_Y_SOLUCIONES.md`.

---

## 2026-12-02 (contabilidad) — el ingreso que no llegaba a ningún estado financiero

**Qué pasaba.** Con el IVA ya arreglado, el `401-01` de la venta aparecía en su
póliza y en la balanza, y el ingreso no se acumulaba.

**Por qué.** Los estados financieros suman por **agrupador SAT**, no por cuenta:
sin agrupador, la cuenta es invisible para el balance, el estado de resultados y
los NIF. Y un catálogo importado no trae agrupadores —los importadores sólo los
ponen si el respaldo los traía—. El motor que debía rellenarlos resolvía por
NOMBRE y no miraba el dato más firme: este catálogo **está numerado como el
Anexo 24**, así que `401-01` ES la `401.01` del SAT. Por el atajo del padre, las
cinco hojas de `401` caían todas en `401.01`: cuatro al renglón equivocado.

**Arreglo.** `agrupadorPorCodigoPropio` como pasada 0 del mapeador, confirmada
contra `sat_codigos_agrupadores` —el Anexo 24 tiene dos formas, `###` y `###.##`,
y lo que no encaje no saca nada: la numeración del SAT no se adivina—. Más el
aviso en la balanza (cuentas con saldo que no llegan a ningún rubro, con botón al
catálogo) y la columna «SAT» diciendo **«falta»** en vez de un guion gris.

**Consecuencia.** 521 pruebas verdes (13 nuevas), 33 suites, `tsc` limpio en
backend y frontend, build de producción con los textos nuevos. La propuesta sigue
siendo propuesta: el usuario confirma cada agrupador. Entrada **54** de
`docs/ERRORES_Y_SOLUCIONES.md`.

---

## 2026-12-02 (fechas) — toda fecha fiscal se veía un día antes

**Qué pasaba.** La misma factura con dos fechas: 3 nov en la previsualización del
XML, 2 nov en su póliza; y la venta del 31/10 mostrada como 30/10.

**Por qué.** El servidor corre en UTC y las fechas fiscales se guardan **sin
zona** (`date` y `timestamp without time zone`): son hora de pared de México. Al
viajar por JSON el driver les pega una «Z» falsa, y en pantalla
`new Date(s).toLocaleDateString('es-MX')` las **convertía** a la zona del
navegador: seis horas atrás, un día menos. Había once copias privadas de esa
función mal escrita, mientras `utils/fecha.ts` —inmune, porque parte la cadena a
mano— llevaba ahí desde el principio. Al cruzar fin de mes el día de menos cambia
el MES de un ingreso: ahí es donde rompe la declaración.

**Arreglo.** `fechaHoraMx` lee los dígitos; `momentoMx` para lo que sí es un
instante (`timestamptz`), convirtiendo a hora de México explícitamente; `horaMx`
para el ticket del POS (`sold_at` también es sin zona: una venta de las 10:00 se
veía a las 4:00). Las once copias borradas, todas importan el helper.

**Verificado** ejecutando los helpers con `TZ=America/Mexico_City` y los valores
que manda un servidor en UTC: la columna «antes» reproduce el reporte del usuario
dígito por dígito. `tsc` limpio y build de producción.

**No era** el timbrado: `fmtFechaSAT` ya convierte a hora de México a propósito.
Ningún dato guardado estaba mal; era sólo de pantalla.
Entrada **55** de `docs/ERRORES_Y_SOLUCIONES.md`.

---

## 2026-12-04 (contabilidad) — Una factura entre dos clientes de la casa ya se contabiliza de los dos lados

**Contexto.** Al timbrar en NEXO ya se indexaba el CFDI en la bóveda del emisor y
se le generaba su póliza de venta (`postTimbradoEmitido`). Pero si el receptor
era OTRA empresa del ecosistema —lo normal en un despacho: dos clientes de la
casa que se facturan entre sí—, de ese lado no pasaba nada: había que esperar a
que la descarga del SAT trajera el XML horas o días después y contabilizarlo a
mano, con el riesgo de capturar dos veces la misma operación.

**Decisión.** Nueva `espejoEnReceptora` en `pac.service`: tras el timbrado se lee
el RFC del receptor y, si corresponde a una empresa activa del sistema
(`companies.rfc` es ÚNICO, así que hay a lo sumo una), el MISMO XML entra a su
bóveda como `recibidos` y se le genera su póliza — compra/gasto con IVA
acreditable y proveedor si es tipo I, pago si es complemento P. Pasa por
`generarComprasDelMes`, así que aplica el **motor de codificación por RFC** y la
asignación de cuentas de esa empresa, no una regla aparte.

Para que el espejo contabilice SÓLO ese comprobante y no barra el mes ajeno,
`generarComprasDelMes` recibe ahora `soloUuid` (como ya lo tenían ventas y
cobros/pagos).

**Detalles.** El periodo sale del atributo `Fecha` del comprobante, no del
momento del timbrado: un CFDI se puede timbrar hasta 72 h después y cruzar de
mes, y la póliza se busca por `fecha_emision`. Se omiten XAXX (público en
general), XEXX (extranjero) y el caso de una empresa que se factura a sí misma.
Todo es *best-effort* y fire-and-forget: el timbre ya se consumió, así que nada
de esto puede tumbar el timbrado, y si falla quedan la descarga del SAT y
«Generar pólizas» como red.

**Consecuencia.** Lo que ya estaba timbrado antes de este cambio no tiene espejo;
se contabiliza como siempre cuando baje del SAT o desde «Generar pólizas».

**Barrido de lo viejo.** `backend/scripts/espejo-receptoras.js` empareja lo que
ya se había timbrado antes del cambio: busca los emitidos cuyo RFC receptor es
una empresa activa del sistema y que no tienen póliza de ese lado, mete el XML a
su bóveda y le genera su póliza. **Por omisión sólo ENSAYA** (lista lo que haría);
escribe con `--aplicar`. Acepta un RFC emisor y `--desde AAAA-MM-DD`. Es
idempotente: correrlo dos veces no duplica. Se corre en el Web Shell de Render,
desde `~/project/src/backend`.

---

## 2026-12-05 (almacén) — Dar de alta almacenes ya es un permiso fino, no un rol

**Contexto.** El usuario de PROKINESPORT no podía guardar el almacén PK01:
«Insufficient permissions». Las rutas de crear y editar almacén pedían **rol**
ADMIN o SUPER_ADMIN, así que a un encargado de almacén no se le podía dar esa
sola tarea sin volverlo administrador de toda la empresa.

**Decisión.** `POST` y `PUT /warehouses` piden la capacidad
**`warehouse:manage`**. El catálogo de capacidades se le sirve a la pantalla de
usuarios, así que la casilla **«Dar de alta y editar almacenes»** aparece sola
en Permisos; va incluida en el grupo **ALMACEN** y en la plantilla
**ALMACENISTA**. El `DELETE` sigue siendo de administrador, porque borrar un
almacén arrastra sus existencias.

**Consecuencia.** Para habilitárselo a alguien: Súper Admin → Usuarios →
Permisos → marcar la casilla; o moverlo al grupo ALMACEN. Ver ERRORES #64. Commit `86303fe`.

---

## 2026-12-05 (ventas) — Cotizaciones: el formato de la hoja de cálculo, ya dentro del ERP

**Contexto.** La cotización se llevaba en un Excel (`COTIZACIÓN 2688.xlsx`) que
se copiaba a mano para cada cliente y que no sabía nada del catálogo de
productos ni del de clientes. Al facturar se volvía a capturar todo.

**Decisión.** Módulo propio, en el menú **entre Facturas y Autofacturación**,
con el PDF al formato de la hoja: emisor con logo, cuadro de **CLIENTE** frente
al de **FOLIO y FECHA**, la tabla con sus mismos anchos de columna y el pie
largo de condiciones, firma y datos de transferencia.

- **30 renglones fijos**: clave interna, unidad SAT, descripción, cantidad,
  precio, **descuento por renglón** e importe. La clave se autollena del
  catálogo de productos; lo que se teclee encima, manda.
- **Vigencia, Condiciones y Vendedor son combos con alta al pie**, como los
  departamentos de nómina. `ComboConAlta` se movió de `pages/nomina` a
  `components` porque ya lo usan dos módulos.
- **El folio se toma AL GUARDAR**, no al abrir la pantalla: abrir una cotización
  y cerrarla sin guardar no deja hoyos en la numeración. La serie es por empresa.
- **El descuento del renglón se aplica bajando el precio unitario al facturar.**
  `invoice_items` no tiene columna de descuento, y el descuento *de la factura*
  se resta del total **sin bajar la base**: eso daría un IVA calculado sobre el
  precio sin descontar, o sea un CFDI mal hecho. Bajando el unitario, base, IVA
  y total salen de la misma cifra.
- **«Convertir en factura»** pregunta cliente y cuáles de los 30 renglones
  entran; la factura nace en **BORRADOR**, para revisarla antes de timbrar. Los
  renglones no elegidos se borran, que es lo pedido para que la cotización no se
  quede de bodega.
- **Tope de 50 cotizaciones abiertas**: al llegar al tope se avisa y **no se
  crea**, en vez de borrar sola la más vieja. Nadie quiere que el sistema tire
  una cotización que seguía en negociación.
- **El pie y los tres combos son POR EMPRESA**, capturables en «Formato». La
  semilla de la migración sólo toca **PROKINESPORT (PRO1401108F6)**, de donde
  salió el formato: NEXO es multiempresa y el domicilio y la cuenta bancaria de
  una no son los de otra. Una empresa sin semilla abre con serie `COT`, combos
  vacíos —con su botón de alta— y pie en blanco.

**Consecuencia.** Hay que **correr la migración** `2026-12-05_cotizaciones.sql`
en el despliegue (`node scripts/migrate-up.js`). El módulo vive bajo el gate de
`invoices`: quien factura, cotiza. Commit `8f3aa7d`.

---

## 2026-12-05 (fechas) — El cierre avisa cuando la póliza y su CFDI caen en meses distintos

**Contexto.** Lo acordado el 02/12. Una venta devengada el **31/10/2026** cuyo
CFDI es del **03/11/2026** se **declara** en noviembre y queda **asentada** en
octubre. Las dos fechas están bien; lo que no estaba bien era que nadie lo viera.

**Decisión.** `determinarResultado` devuelve `cfdiOtroMes` y el aviso sale en el
**panel** de Cierre del ejercicio, **arriba del cuadro de confirmación** (si
fuera al final se confirma sin leerlo) y en **Periodos** al congelar el mes. Es
un **aviso**: el cierre se hace igual, porque cuál de las dos fechas vale es
decisión contable de quien cierra.

Para que sea señal y no ruido: sólo **I y E** (donde vive el IVA), **fuera los
cobros y los pagos** (ahí el otro mes es lo normal: se cobra en diciembre una
factura de octubre) y el periodo se mira **por los dos lados**, así que el caso
sale al cerrar octubre y otra vez al cerrar noviembre.

**Consecuencia.** Ya no hay pendiente de fechas. Si algún mes el aviso saliera
largo, lo que hay que mirar primero son las **ventas migradas del respaldo**:
traen la fecha del respaldo —correcto— y su CFDI puede ser de otro mes. Ver
ERRORES #66. Commit `2a8a990`.

---

## 2026-12-05 (captura) — Cliente, proveedor y producto se buscan escribiendo

**Contexto.** Un `<select>` con 400 clientes obliga a bajar con el ratón hasta
encontrarlo. En una pantalla de captura —una factura, una cotización— ése es el
cuello de botella, y lo mismo pasa con el producto y con el proveedor.

**Decisión.** No se inventó otro combo: se **reusa `ComboBuscable`**, el motor de
teclado (↑ ↓, Enter, Tab, Esc) y panel flotante que ya usaban las cuentas del
catálogo. Lo único que le faltaba era **devolver el registro elegido** y no sólo
su texto (`OpcionCombo.dato` + `onElegirOpcion`): buscarlo de vuelta por el
nombre se rompe en cuanto hay dos que se llaman igual.

Encima quedan tres envolturas en `components/ComboCatalogo.tsx`:
**ComboCliente**, **ComboProveedor** y **ComboProducto** —más `ComboProductoId`
para los filtros, que guardan el id y no el texto—. Se busca por **nombre y
RFC**, y el producto además por **SKU, clave SAT y código de barras**. La lista
se carga **una vez** y se comparte entre pantallas (react-query, misma clave,
5 min de vigencia); el filtrado es en el navegador.

**Dónde quedó.** Cotizaciones (cliente con autollenado del cuadro completo, y
las columnas Clave y Descripción de los 30 renglones), Nueva factura (receptor y
descripción de cada renglón), Nota de crédito, Cobros, Cobranza detallada, Punto
de venta, Reportes de cobranza, Órdenes de compra, Tesorería, Remesas de pago,
Conciliación contable (los dos filtros por RFC) y Kárdex.

**Consecuencia.** Los filtros llevan un renglón de «todos» para poder vaciarlos;
sin él, un combo buscable no deja volver atrás. Y el tope de carga es de **1000
registros por catálogo**: si alguno lo pasa, lo que toca es buscar en el
servidor, no subir el tope. Commit `4f1b16c`.

---

## 2026-12-05 (ventas) — Catálogo web: un enlace que devuelve cotizaciones

**Contexto.** La cotización ya existía, pero se captura de este lado: alguien
escucha al cliente y teclea los renglón. Falta el camino contrario —que el
cliente elija él mismo—, y eso es lo que pidió el usuario: un **enlace que se
reparte a quien lo pida**, con fotos, carrito y, al aceptar, una cotización.

**Decisión: NO es la tienda de e-commerce, y se apoya en lo que ya hay.** En la
tienda se compra y se paga; aquí se pide precio y no hay dinero. Por eso no
cuelga de `ec_store` ni del módulo `ecommerce` —una empresa que sólo factura
reparte su catálogo sin contratar la tienda—. Pero reusa sus piezas: las fotos
son **`ec_product_media`** (las mismas), los productos son **`products`** (el
catálogo real, no un espejo) y el documento es **`cotizaciones`**, creado con
`cotizaciones.guardar`, así que trae el mismo folio, el mismo tope de abiertas
y el mismo PDF que una capturada a mano.

**Lo que se ve.**

- **Página pública `/c/<dirección>`**, sin login. Arriba, el **nombre de la
  empresa**; luego la rejilla de productos con miniatura, nombre y precio;
  buscador; y «Mi lista» con subtotal, IVA y total. Al hacer clic en la foto se
  abre la grande.
- **Tres pasos**: catálogo → quién eres (persona física o moral) → **tu folio**.
  La ventanita del folio **no se cierra sola**: es lo único que se lleva quien
  pidió, y sin él no tiene con qué preguntar.
- **Productos → Catálogo web** (adentro): la dirección con botón de copiar, el
  interruptor de prendido/apagado, título, mensaje, «mostrar precios» y **las
  fotos de cada producto** —hasta 6, que antes sólo se podían subir desde
  e-commerce—. La pantalla dice además **qué productos no van a salir y por
  qué** (sin precio o inactivos).
- En **Facturas → Cotizaciones**, las que llegaron por ahí traen la etiqueta
  **web** y, si quién pidió no estaba en el catálogo, **cliente nuevo**.

**Las cuatro reglas de una página que cualquiera puede abrir.**

1. **El precio lo pone el servidor.** Del navegador sólo se cree qué producto y
   cuántas piezas. Probado: mandando `precio: 1` en la petición, lo que queda
   grabado es $446.12, el del catálogo.
2. **Nace apagado.** `catalogo_web.activo = FALSE`, y la fila que se crea sola al
   abrir la pantalla también. Publicar los precios de la casa lo decide una
   persona.
3. **Apagado e inexistente contestan lo mismo.** Si dijera «existe pero está
   apagado», el enlace sería una forma de averiguar quién es cliente de NEXO.
4. **El visitante NO se da de alta como cliente.** Se marca `cliente_nuevo` y su
   correo y teléfono viajan en la cotización. Si ya es cliente —se busca por RFC
   y si no, por correo— se liga a su expediente y se completa lo que no escribió.

**Miniatura de ~2.5 cm, no de medio.** El usuario pidió 0.5 × 0.5 cm: a 96 ppp
son **19 píxeles**, más chico que una letra, y entonces la foto no dice qué es el
producto. Se usó 95 px, con la de 900 px al hacer clic. Y como servir la foto
buena para pintar cuadros chicos son varios megas en un teléfono, se guarda una
**miniatura** en `ec_product_media.mini`, que se genera al subir y, en las fotos
viejas, la primera vez que alguien las pide.

**Comprobado en ejecución** (base local, servidores levantados): la página pinta
con el nombre de la empresa y 35 productos, el carrito suma bien, el envío deja
la cotización `COT-1` ABIERTA con `origen=WEB`, `cliente_nuevo`, los renglón con
el precio del catálogo y la nota de seguimiento; y los diez intentos de hacer
trampa (precio falso, producto de otra empresa, catálogo apagado, sin contacto,
RFC chueco, carrito vacío, cantidad de 99 millones, producto repetido) contestan
lo que deben. 26 pruebas nuevas. Migración `2026-12-05b_catalogo_web.sql`.

**Consecuencia.** **Front tocado ⇒ regenerar el ZIP** `build:hosting`. Y el
catálogo no existe para nadie hasta que alguien lo **prenda** en Productos →
Catálogo web. Ver `ERRORES_Y_SOLUCIONES.md` #69.

---

## 2026-12-05 (permisos) — El catálogo web, para todas las empresas; y dos casillas para productos

El catálogo web quedó listo esta misma mañana pero colgaba de `/cotizaciones`,
que se monta con `gated('invoices')`. Como la opción del menú vive bajo
**Productos** —que no pide ese módulo—, una empresa con Productos y sin Facturas
veía la opción y recibía **403** al entrar. Nunca se vio en GRUPO HCGM, que
tiene todos los módulos; se habría visto con el primer cliente que no.

**Decisión 1 — la puerta se pide donde está la opción, no donde cae el dato.**
La configuración se mudó a su propio router, `products-catalogo-web.routes.ts`,
sobre `/products` (sin módulo, igual que el resto de Productos) y **antes** de
`productsRoutes`, para que `/:id` no se coma `/catalogo-web`. El catálogo
devuelve cotizaciones, pero eso es su salida, no su puerta. La pantalla **avisa
sin bloquear** cuando la empresa no tiene Facturas: las solicitudes caen en
Facturas → Cotizaciones, y prender el catálogo sin ese módulo sería recibir
pedidos que nadie de la casa puede abrir.

**Decisión 2 — dos capacidades finas, no una.** Se separan porque son dos
trabajos distintos:

- `producto:manage` — «Dar de alta y editar productos, y subirles fotos». Tapa
  un hueco viejo: el catálogo de productos se escribía **con sólo tener
  sesión**. Ahora la piden el alta, la edición, el borrado, la **plantilla de
  Excel** y la **importación de XMLs** (un candado que se brinca subiendo un
  archivo no es un candado). La traen VENTAS, ALMACEN y COMPRAS.
- `catalogo_web:manage` — «Prender el catálogo web y cambiar su dirección y
  precios». Prenderlo publica la lista de precios de la casa a quien tenga el
  enlace: es decisión comercial. La trae **VENTAS**.

**Lo que NO cambió, a propósito.** Leer. Quien consultaba el catálogo lo sigue
consultando, exporta su plantilla y copia el enlace del catálogo. ADMIN,
SUPER_ADMIN y MANAGER heredan las dos, así que a nadie que ya trabajaba se le
quitó algo. El router **público** del catálogo sigue sin pedir nada: el
visitante no tiene sesión.

**En pantalla.** Productos esconde alta, importadores y los dos botones del
renglón, y pone «Sólo de vista» con la razón en el tooltip. Catálogo web deja
ver y **copiar** el enlace —lo único que sirve al que sólo mira— y apaga slug,
título, mensaje y las dos palomitas; las fotos se apagan por separado, porque
dependen de la otra casilla.

**Verificación.** 19 pruebas nuevas (`capacidades-producto.test.ts`) que fijan
las cuatro cosas que, si alguien las deshace, no rompen ninguna pantalla: que
las llaves estén en `CAPABILITIES` (de ahí sale la casilla), que **toda** ruta
que escribe las pida, que ningún GET las pida, y que el router público no las
pida. Suite completa: 36 archivos, **574 pruebas**, todo en verde. `tsc` limpio
en los dos lados y `vite build` sin errores.

**Consecuencia.** **Front tocado ⇒ regenerar el ZIP** `build:hosting` (hecho,
8 209 KB). Si hay usuarios de rol **USER** que capturaban productos y no son de
VENTAS, ALMACEN ni COMPRAS, hay que otorgarles la casilla en Usuarios →
Permisos. Ver `ERRORES_Y_SOLUCIONES.md` #70.

---

## 2026-12-05 (cotizaciones) — El aviso que no se veía, y cuatro botones en el renglón

Con el catálogo ya en vivo llegó el primer reporte real: «pulso Enviar y no
pasa nada». Se reprodujo en el sitio de producción. El servidor contestaba
bien —faltaba correo o teléfono— pero el aviso se pintaba **en el catálogo**,
detrás del panel abierto. Con el mismo carrito y un correo escrito, la
solicitud entró a la primera y devolvió **COT-1**: el motor nunca estuvo roto.

**Decisión — el aviso de una acción se pinta donde está el botón.** Estado
aparte para el envío, dibujado pegado al botón; Correo y Teléfono en rojo
cuando son los que faltan; y la revisión del nombre y del contacto se hace
**antes** de salir a la red, para contestar sin ir y volver (el servidor sigue
revisando lo mismo). Ver `ERRORES_Y_SOLUCIONES.md` #71.

**Cuatro botones en el renglón de la lista**, que antes sólo tenía «Abrir» y un
«PDF» en texto:

- **Ficha del cliente** (icono de persona). Abre a quién se le cotiza: correo,
  teléfono, RFC, dónde entregar y **lo que escribió**. Es lo que hace falta para
  darle seguimiento y lo único que se tiene cuando la solicitud llegó por el
  catálogo. Distingue al que **ya es cliente** del que no.
- **PDF** — el mismo papel de siempre, ahora con icono.
- **Excel** — nuevo. La misma cotización en hoja de cálculo, con las cifras como
  **números** y los totales como **fórmulas**: si el vendedor mueve un precio,
  la hoja se recalcula sola. El PDF es lo que se le manda al cliente; el Excel
  es para la casa. Lleva el sello de GDM NEXO como todo Excel del sistema.
- **Borrar** — sólo cuando no está facturada. Una facturada el servidor la
  rechaza, y ofrecer un botón que va a fallar es peor que no ofrecerlo.

**Y el paso que faltaba para el prospecto.** Desde la ficha, «Dar de alta este
cliente» abre el alta de Clientes **ya llena** con lo que escribió. Los datos
viajan en el **state** de la navegación, no en la dirección: el nombre, el RFC y
el teléfono de una persona no tienen por qué quedarse en el historial del
navegador. **No se guarda solo**: faltan régimen fiscal y uso de CFDI, y un
cliente a medias es con el que después se rechaza una factura.

**Verificación.** El arreglo del aviso se vio **en ejecución** (local, con los
dos servidores): el aviso sale en rojo dentro del panel y los dos campos se
marcan; con el correo escrito, el folio sale igual. El Excel se generó con una
cotización real de la base local, se volvió a abrir con ExcelJS y se revisó
renglón por renglón —encabezado, terna, tres productos con descuento y las tres
fórmulas—; la cotización sembrada para la prueba se borró. 19 pruebas nuevas
(`cotizacion-salidas.test.ts`); suite completa: 37 archivos, **593 pruebas**.

**Consecuencia.** **Front tocado ⇒ regenerar el ZIP** `build:hosting` (hecho,
8 215 KB). En la prueba del sitio en vivo quedó una cotización **COT-1** a
nombre de «PRUEBA CLAUDE 05/12»: se borra con el icono nuevo.

---

## 2026-12-05 (cotizaciones) — El Excel, con el formato de la casa

El Excel que salió esta mañana era una tabla limpia de siete columnas. Puesto
al lado de «COTIZACIÓN 2688.xlsx» —el formato que PROKINESPORT lleva años
mandando— no se parecía en nada. El formato **no es decoración**: el cliente
reconoce el documento antes de leerlo, y quien lo llena sabe de memoria en qué
celda va cada cosa.

**Decisión — se copió medida por medida, leyendo el archivo, no a ojo.** De ahí
salieron: los anchos de las NUEVE columnas (A=10.6 … I=13.4), las
combinaciones (descripción C:E, cliente A:G, folio H:I), el recuadro de arriba
con CLIENTE a la izquierda y FOLIO y FECHA a la derecha, la terna Vigencia ·
Condiciones · Vendedor en sus cajones, los once renglones de captura que
conservan la forma del cuadro aunque la cotización traiga tres, y el formato de
moneda contable con el signo pegado a la orilla.

**El color también se midió.** Las bandas son `accent3` del tema «Office 2007 -
2010» del propio archivo, que es **#9BBB59** (verde olivo) con letra blanca; el
título «COTIZACIÓN» es el blanco del tema oscurecido al 50 %, o sea **#808080**.

**El logotipo de la empresa va arriba a la derecha**, como en el original (ahí
tiene el suyo PROKINESPORT). Se escala para que quepa **sin deformarse**, lo
que obligó a leer el ancho y el alto del PNG o del JPEG de su propia cabecera —
ExcelJS no los dice—. Y como esa esquina queda ocupada, el **sello de GDM NEXO
se va al pie**: `sellarNexo` acepta ahora `alPie`, porque su detector mira
celdas y una imagen no la ve.

**Lo único que no se pudo copiar: el descuento.** En la hoja de la casa es un
PORCENTAJE y el importe sale de `=(F*G)-((F*G)*H)`. En NEXO el descuento del
renglón es un **importe en pesos** —así se captura, así se guarda y así viaja a
la factura—. Copiar la fórmula daría cifras falsas: la columna lleva pesos y el
importe es `=(F*G)-H`. Misma cuenta, distinto significado de la columna.

**Verificación.** Se generó con una cotización real de la base local y se
**miró**: los dos archivos se abrieron con Excel y se exportaron a imagen con
la cuadrícula apagada, para comparar el original contra el nuevo lado a lado.
Así salieron tres defectos que a ojo en pantalla no se ven: los bordes de las
combinaciones (ver `ERRORES_Y_SOLUCIONES.md` #72), el logotipo flotando a media
hoja en vez de pegado a la derecha, y las descripciones largas cortadas porque
**una celda combinada no se autoajusta de alto** (ahora el alto se calcula de lo
que mide el texto). 26 pruebas en el archivo de salidas; suite completa: 37
archivos, **600 pruebas**.

**Consecuencia.** Esto es **sólo backend**: el ZIP del hosting no cambia, pero
el Excel nuevo no sale hasta que Render redespliegue con el push.

---

## 2026-12-05 (punto de venta) — Cambios y devoluciones, y el mostrador rediseñado

**Contexto.** En mostrador el cliente regresa mercancía todo el tiempo: se
llevó la talla equivocada, el color no era, o quiere su dinero. El POS sólo
sabía **cancelar la venta completa** —y se negaba en cuanto el ticket ya estaba
en la factura global del día—, así que un cambio de un artículo por otro del
mismo precio no tenía forma de hacerse sin descuadrar las existencias.

**La decisión: el camino lo marca el COMPROBANTE, no el calendario.** La regla
de la casa es «el mismo día no hay que cambiar nada; de dos o tres días atrás
va con nota de crédito», y la razón de fondo es el CFDI:

- **Ticket sin factura todavía → cambio DIRECTO.** No se emite nada: regresa la
  pieza al almacén, sale la nueva, y **el ticket se corrige** —porque es lo que
  luego entra a la factura global, y si el cliente cambió una blusa de $300 por
  una de $450 la global tiene que decir $450—. Con precios iguales, el total no
  se mueve y lo único que cambia es la existencia de cada artículo.
- **Ticket ya facturado (global del día o su propia factura) → NOTA DE
  CRÉDITO** tipo 03, devolución de mercancía, por el importe que regresa. Y
  después el cliente escoge: **se lleva el dinero**, o **se lleva otro
  producto**, que se cobra en un **ticket nuevo** —entra a la global de hoy,
  como cualquier venta— **ligado a esa nota**.

Se mira el comprobante y no la fecha porque la fecha miente en los dos
sentidos: un ticket de hace tres días cuya caja nunca se cerró no tiene CFDI
que acreditar, y uno de hoy que el cliente pidió facturado lo tiene desde el
primer minuto. **La vía la decide el servidor**, no la pantalla: una pestaña
abierta desde antes del cierre de caja creería que el ticket sigue sin
facturar.

**Lo que quedó ligado.** `pos_returns` + `pos_return_items` (una sola tabla de
partidas, con `direccion` ENTRA/SALE) guardan en **una fila**: ticket viejo →
nota de crédito → ticket nuevo, con el importe que regresó, el que se llevó y
la **diferencia** (positiva: el cliente paga; negativa: se le devuelve). Eso es
lo que antes eran tres cosas sueltas.

**La devolución al inventario la hace el POS**, no `createCreditNote`. Esa
función sabe devolver mercancía, pero valida cada producto contra las partidas
de la **factura**, y en la global del día la partida es el producto genérico
«VENTA MOSTRADOR»: el SKU real que regresó el cliente no aparece ahí. El tope
correcto para un cambio de mostrador es **el ticket**.

**El mostrador rediseñado.** La pantalla se armó para que se use de pie y con
gente esperando: la mercancía en **rejilla con foto** (se reconoce más rápido
una foto que un renglón de texto) con filtros por categoría y la existencia en
verde/rojo; el **ticket a la derecha**, siempre visible, con el total en 4xl y
un solo botón de cobrar; y tres **pestañas** (verde claro / azul, como el resto
del sistema): *Vender*, *Ventas de hoy* y *Cambios y devoluciones*. Arriba, tres
tarjetas con el día de un vistazo. El cambio se abre desde el renglón de
cualquier venta, o buscando el ticket por folio o por producto hasta 90 días
atrás —porque un cambio de hace tres días empieza justo por no poder encontrar
esa venta—.

**Quién puede.** El cambio directo es trabajo de mostrador: `pos:sell`, lo mismo
que vender. El que emite nota de crédito pide **ADMIN o gerente**, el mismo
nivel que cerrar el día.

**Tres defectos que salieron en el camino** (ERRORES #73, #74 y #75): la columna
`line_total` que el POS escribía y `pos_sale_items` no tenía en las bases
nuevas; la cancelación que **devolvía dos veces** la pieza que ya había
regresado por un cambio; y el tope de devolución que **restaba dos veces** lo
mismo y dejaba el segundo cambio en cero.

**Cómo se probó.** `scripts/probar-pos-cambios.ts` corre el movimiento completo
contra la base de desarrollo —contando existencias antes y después, cerrando el
día, timbrando la nota con el PAC mock— y **deja la base como estaba**: 32
comprobaciones, todas en verde. Más 32 pruebas estructurales en
`pos-cambios.test.ts` para las decisiones que, si alguien las deshace, no
rompen ninguna pantalla. Suite completa: **38 archivos, 632 pruebas**.

**Consecuencia.** Hay **migración** (`2026-12-05c_pos_cambios.sql`): corre sola
al desplegar. El ZIP del hosting **sí cambia** (la pantalla es nueva).

---

## 2026-12-06 (productos · cotizaciones · mostrador) — Cinco niveles de precio, el descuento en por ciento y la venta rápida

Tres cosas que el usuario pidió juntas porque son el mismo día de trabajo: poner
precio, cotizarlo y venderlo.

### 1. Cinco niveles de precio por producto (1 a 5)

El producto tenía **un** precio de mayoreo. En la calle no se vende así: hay el
5% del que compra cuatro, el 10% del que surte su changarro y el 20% del cliente
grande. Ahora hay **cinco escalones numerados**, con los por cientos de arranque
que pidió el usuario —**5, 7, 10, 15 y 20**—, y de cada producto se prende el que
aplica (de ahí los «3 a 5» del planteamiento: están los cinco, se usan los que
se quieran).

- Se abren con **doble clic en la columna Mayoreo** del catálogo, que es donde se
  está mirando cuando surge la pregunta.
- **El por ciento y el precio se siguen el uno al otro**: se mueve el por ciento
  y el precio se recalcula; se escribe el precio redondo que se quiere cobrar y
  el por ciento sale de ahí. Las dos cosas, porque las dos se usan al negociar.
- El precio **escrito a mano queda marcado** (fondo ámbar) y **no se recalcula**
  cuando sube el precio de lista. Sin esa marca, actualizar la lista de precios
  borraría en silencio lo negociado con un cliente.
- Los por cientos se pueden dejar como **los de la empresa** con un botón, y
  entonces los productos nuevos nacen con ellos.

**Por qué sigue existiendo `products.wholesale_price`.** La leen el punto de
venta, la plantilla de Excel y la factura. Uno de los cinco niveles es «el
mayoreo» (`products.nivel_mayoreo`) y su precio se **copia** a esa columna: el
resto de la aplicación sigue leyendo un número, sin enterarse de que ahora hay
cinco. Esa es la decisión que evitó tocar media aplicación por una pantalla.

**Lo que a propósito NO se hizo.** No se rellenó el catálogo completo con
`base_price × 0.95` para que la columna se viera llena. El mostrador cobra el
precio de mayoreo **al pasar el umbral de la empresa** (4 piezas por omisión):
rellenarlo habría cambiado de madrugada lo que se cobra en cada producto que hoy
no maneja mayoreo. La pantalla **sugiere** el nivel 1 en gris; el precio se
aplica cuando una persona lo elige.

### 2. El descuento de la cotización, en por ciento

Nació como importe en pesos. Se negocia en por ciento —«te doy el 7%»— y así
viene en la hoja de la casa, con formato `0.00%`. Ahora la columna se captura en
por ciento y **se aplica directo al subtotal del renglón**, de modo que al
cotizar el cliente ya ve el precio con el descuento puesto.

- Se guarda **el por ciento y el importe** (`descuento_pct` y `descuento`),
  porque de los pesos come la conversión a factura: allá el descuento baja el
  **precio unitario**, para no timbrar un IVA sobre una base sin descontar.
- El Excel quedó **igual que el original**: la celda lleva la fracción con
  formato `0.00%` y la fórmula del importe volvió a ser `=(F*G)-((F*G)*H)`.
- Las cotizaciones **ya capturadas** traen su por ciento deducido por la
  migración, y el papel de una vieja se sigue imprimiendo como decía.

**Y los tres combos del encabezado.** Vigencia, Condiciones y Vendedor siempre
tuvieron su «+» para agregar lo que no estuviera, pero el catálogo **nacía
vacío**: la lista mostraba sólo «— sin especificar —» y el campo parecía muerto.
Ahora se siembra **un dato por empresa** —«8 días», «15 días de crédito»,
«mostrador»— la primera vez que se abre la pantalla. El dato lleva acentos, así
que lo siembra el código y no el `.sql`: un archivo que viaja entre máquinas no
es lugar para apostarle a la codificación.

### 3. Venta rápida

Llega un cliente y pide algo que la casa consigue fácil pero que nadie dio de
alta. Las dos salidas de siempre eran malas: hacerlo esperar a que alguien
capture el producto completo, o cobrárselo «como otro» y dejar el ticket
diciendo una mentira. Ahora hay un botón **Venta rápida** en el mostrador y otro
en la factura, con lo mínimo que hace falta: **qué es, en cuánto se compró, en
cuánto se vende** y su **clave del SAT** (viene propuesta la genérica `01010101`
del Anexo 20, con buscador para poner la propia).

- Da de alta el producto **de verdad**, con el mismo `createProduct` y sus
  validaciones del Anexo 20, y lo deja en el ticket o en el primer renglón libre
  de la factura. La segunda vez ya está en el catálogo.
- **No mueve existencias**, a propósito: nace sin renglón en `warehouse_stock`,
  que es justo lo que el POS pregunta para decidir si descuenta. Esa mercancía no
  entró por una compra capturada; inventarle una entrada dejaría el kardex
  cuadrado contra un documento que no existe. El costo queda en `last_cost` para
  el margen, y el día que se compre con factura, la compra la ingresa como
  cualquier otra.
- **Si ya existe, no se duplica**: si el gemelo es otra venta rápida se reusa y
  se le actualizan los precios; si es un producto **del catálogo**, se detiene y
  dice con qué SKU buscarlo. Cambiarle el precio al catálogo desde el mostrador
  sería mover la lista de precios de la casa sin que nadie lo pidiera.
- **Dos puertas con permisos distintos**: el mostrador entra por `/pos/venta-rapida`
  con `pos:sell` —el cajero vende, pero no administra el catálogo— y la factura
  por `/products/venta-rapida` con `producto:manage`. El servicio es el mismo.

**Cuatro defectos en el camino** (ERRORES #79 a #82): el `$2` que Postgres no
supo de qué tipo era en la siembra de los combos —lo cachó un **EXPLAIN**, en una
ruta de lectura donde nadie habría esperado el error—; el `nivel_mayoreo = NULL`
que se habría disparado **en cada guardado** de la ficha del producto, apagando
el escalón elegido sin tocarlo; dos atajos que cobró `tsc`; y una prueba
estructural que se cayó por una palabra que estaba en un **comentario**.

**Cómo se probó.** 14 consultas nuevas con **EXPLAIN** contra la base de
desarrollo (13 pasaron, 1 reprobó y de ahí salió el ERRORES #79);
`scripts/probar-niveles-venta-rapida.ts` corre el caso completo contra esa base
—niveles, recálculo, precio manual, las dos puertas de la venta rápida y una
cotización con 7%— con **43 comprobaciones en verde** y dejando la base como
estaba; 25 pruebas nuevas en `precios-nivel.test.ts`. Suite completa: **39
archivos, 657 pruebas**. `tsc` limpio en los dos lados y build de producción.

**Lo que no se pudo verificar.** Las pantallas, porque están detrás del login:
se comprobó que los textos nuevos viajan en el bundle. El precio de mayoreo por
niveles **cobrando en el mostrador** hay que verlo con una venta de prueba.

**Consecuencia.** Hay **migración** (`2026-12-06_niveles_precio_venta_rapida.sql`):
corre sola al desplegar. El ZIP del hosting **sí cambia** (tres pantallas).

---

## 2026-12-06 (documentación) — Mapa de módulos en PDF: Facturación, Compras y Almacén

Hacía falta una referencia corta para contestar «¿qué hace esto y cómo lo
hace?» sin leer el código. Se generó un PDF de once hojas, carta horizontal,
en `E:\Banco\GDM_NEXO_Mapa_Facturacion_Compras_Almacen.pdf`.

**Qué trae.** Por cada módulo —Facturación, Compras, Almacén— tres hojas:

1. **Mapa mental.** La raíz al centro y las ramas a los dos lados, con una hoja
   por función: emitir, timbrar, entregar, cobrar, corregir, cancelar y los
   catálogos del ciclo; faltantes, propuesta, orden, recepción, cierre y costo;
   existencias, movimientos, kardex, inventario físico y valuación.
2. **Diagrama de flujo.** Tres carriles por módulo, de izquierda a derecha, con
   las decisiones en rombo, lo que se queda guardado en verde y, colgando de
   cada paso, la nota de lo que puede salir mal. Abajo, la tira «lo que pasa
   solo».
3. **Tabla** de función · qué hace · cómo lo hace, con el detalle técnico
   (cuentas, estados, claves del SAT, reglas de la base).

Cierra con **dónde se tocan los tres** entre sí y con Contabilidad, en tabla y
en dibujo: la venta descuenta existencias y la cancelación las devuelve, el
mínimo por almacén dispara el faltante, la recepción recalcula el costo
promedio, y de ahí salen el 401 / 115 / 601 con su IVA.

**Decisión: el contenido se sacó del código, no de la memoria.** Los doce tipos
de movimiento, los tres métodos de costeo (`companies.inventory_costing_method`,
promedio por omisión), los siete estados de la orden de compra, los cuatro
motivos de cancelación del SAT y los seis formatos de PDF se leyeron de las
fuentes antes de escribirlos. De paso salió a la luz que la ficha de costo del
módulo de compras describía los tres métodos como si corrieran a la vez.

**Se guarda la herramienta, no sólo el PDF**, en `tools/mapa-modulos`:
`datos.mjs` tiene el contenido —lo único que se edita cuando el sistema
cambia— y `generar.mjs` el dibujo, que calcula el acomodo en lugar de ponerlo
a ojo: el mapa mental se escala solo hasta llenar la hoja y el script avisa si
alguna página se desborda antes de imprimir. Imprime con el Chromium de
Playwright que ya vive en `tools/imss-opinion`, que es lo que permite que los
iconos salgan a color.

**Errores del camino**, en `docs/ERRORES_Y_SOLUCIONES.md`: `NODE_PATH` no
aplica a módulos ESM (#83), un `$$` que se volvió `$` en un `replace` (#84) y
el PDF que salió de veintidós hojas porque la caja de la página no cabía
dentro de los márgenes de impresión (#85).

---

## 2026-12-06 (documentación · lectura de PDF) — El mapa crece a todo el sistema y aprendemos a leer facturas en PDF

Dos trabajos del mismo día que acabaron tocándose.

### El mapa deja de ser tres módulos

Lo que en la mañana fue un PDF de once hojas sobre facturación, compras y
almacén es ahora **«Mapa del sistema»**, en `E:\Banco\GDM_NEXO_Mapa_del_Sistema.pdf`:
**48 hojas, 14 módulos**. Se agregaron **Contabilidad, Nómina, XML del SAT,
Tesorería, Punto de venta, Carta Porte, Checador, Panel fiscal, Comercio
electrónico, Plataforma** (lo que ve el súper administrador) y **Bases del
sistema** (acceso, permisos, aislamiento, monedas, mensajes y las reglas de
pantalla que valen para todos).

Cada módulo conserva el mismo trato: mapa mental, diagrama de flujo y tabla de
«qué hace y cómo lo hace». Cierran el documento una hoja nueva —**el sistema de
un vistazo**, con lo que cada módulo le entrega a la contabilidad— y la tabla de
enlaces, que pasó de 8 a 18 renglones.

**La herramienta se reorganizó para que esto se pueda mantener.** Antes todo el
contenido vivía en un `datos.mjs`; ahora hay `tools/mapa-modulos/modulos/`, un
archivo por módulo y un `indice.mjs` que fija el orden de las hojas. Agregar un
módulo es copiar un archivo y meterlo en la lista.

**De paso se corrigió una ficha equivocada**: la de costo en Compras describía
los tres métodos de costeo —promedio ponderado, último costo y capas— como si
corrieran a la vez. Son excluyentes, se eligen por empresa en
`companies.inventory_costing_method` y el de arranque es el promedio.

**Y dos cosas del propio generador:** la portada se volvió una rejilla que se
acomoda sola, el contenido se mudó a hoja aparte, y el dibujo del cierre pasó de
«los tres módulos» a un concentrador con la contabilidad al centro. Un SVG se
agranda angostando su `viewBox`, no estirándolo: eso es lo que hizo legibles los
diagramas de flujo.

### Leer facturas en PDF (hacia la pantalla de prefactura)

Muchas compras se hacen en países sin CFDI: no hay XML, sólo el PDF. Se probó la
lectura contra **cinco documentos reales** de dos clientes —facturas de
Anthropic, HeyGen y HOLO AI (Lituania), una confirmación de pago de un plan
401K y un estado de cuenta de Interactive Brokers de diez hojas— y de todos
salió lo que hace falta: folio, fechas, proveedor, a quién se le factura con su
RFC, las partidas con cantidad, unitario e importe, periodo, totales y moneda.

**Dos hallazgos que cambian el plan de la pantalla:**

1. **`pdf-parse` no alcanza.** Es la librería que hoy usa `leerPdf` del módulo
   de cumplimiento y trae un pdf.js de 2018: falló en 2 de los 5 documentos, que
   abren sin problema en cualquier lector. Con `pdfjs-dist` 6.5 se leyeron los
   cinco. Para leer PDF de terceros hay que agregar esa dependencia.
2. **La hoja girada.** El estado de Interactive Brokers viene impreso de lado
   (`rotate 90`): agrupando el texto por Y salen las columnas en lugar de los
   renglones. Hay que mirar la rotación y cambiar de eje.

A favor: **`tesseract.js` ya está instalado** en el backend —lo usa el OCR de
estados de cuenta escaneados de Tesorería—, así que el caso «hoja sin una sola
letra» ya tiene salida.

El plan de la pantalla, con la clasificación de los cuatro tipos de documento y
las dos lecturas posibles de dónde colgarla del menú, quedó en
`docs/PENDIENTES.md`. Los tres tropiezos del día, en
`docs/ERRORES_Y_SOLUCIONES.md` #86 a #88.

---

## 2026-12-06 (tipos de cambio) — El tipo de cambio se repasa también en el mantenimiento diario del SAT

El usuario pidió colgar la actualización de monedas del cron de descarga y
limpieza del SAT, «para que todos los usuarios tengan el tipo de cambio
actualizado». Al mirarlo salieron dos cosas.

**El reloj ya existía.** `jobs/exchange-rate-cron.ts` actualiza USD, EUR y GBP
todos los días a las **05:30** (America/Mexico_City), reintenta una vez treinta
minutos después y hace una corrida de arranque veinte segundos después de que el
servicio levanta. Y el tipo de cambio es **uno para toda la instalación**:
`exchange_rates` no tiene `company_id`, así que no había nada que repartir por
usuario — una sola corrida ya deja a todos con el mismo dato. El hueco real no
era «a quién le llega», era «si la corrida se pierde, nadie se entera».

**Dónde se colgó y por qué ahí.** No en el cron de **descarga**: ése corre cada
15 minutos, depende de `ENABLE_SAT_DESCARGA_CRON` —una bandera que se puede
apagar por motivos que nada tienen que ver con las monedas— y es el motor que
firma con la e.firma. Una tarea diaria ahí queda atada a un reloj que no le
corresponde. Se colgó del de **limpieza**, que es diario (**06:30**), viene
**encendido por omisión** y no firma nada: queda como la segunda oportunidad,
una hora después del 05:30. Los dos pasos van en su propio `try/catch`, porque
no se deben nada: que Banxico no responda no puede dejar la base sin limpiar.

**Lo que se agregó** es `asegurarTiposDeCambioDelDia()` en el servicio de tipos
de cambio, y lo que importa de él es que **mira la base antes de salir a la
red**: si ya hay un valor cuya fecha de aplicación es hoy o posterior, no
consulta Banxico. En fin de semana y días festivos eso se cumple solo, porque el
FIX del último día hábil ya quedó guardado rigiendo el día siguiente. Probado
contra la base de desarrollo: con el dato del día sembrado, las tres monedas
salen «al día», `actualizadas` queda vacío y las llamadas a la red son **cero**.

**El interruptor de verdad es `BANXICO_TOKEN`.** Sin esa variable no hay
actualización posible: el servicio de tipos de cambio es el único autorizado a
consultar fuentes externas y la única fuente configurada es Banxico
(`exchange_rate_sources`: SF43718 el dólar, SF46410 el euro, SF46407 la libra).
Antes, faltando el token, el reloj se saltaba con un aviso de arranque que nadie
vuelve a leer. Ahora el repaso diario deja el motivo en la **bitácora**
(`exchange_rate_log`, resultado `OMITIDO`), que es justo lo que se ve en el panel
de la pantalla **Facturas → Tipos de cambio**: si ese renglón aparece todos los
días, falta la variable en Render.

La captura manual sigue siendo la red de seguridad: con Banxico caído o sin
token, el tipo de cambio se pone a mano en esa misma pantalla y la facturación no
se detiene. Detalle del tropiezo en `docs/ERRORES_Y_SOLUCIONES.md` #89.

---

## 2026-12-06 (SUA) — Pruebas de inyección: el lote, el verificador y el layout de incapacidades que faltaba

NEXO ya generaba los archivos que el SUA importa y 28 pruebas cuidaban el formato. Lo que
nadie había hecho es **meterlos de verdad**: el formato se puede probar en frío, pero si
el SUA los acepta o no, sólo lo dice el SUA. Esta vuelta se armó ese camino completo.

### Dos herramientas

**El lote** (`backend/scripts/sua-lote-prueba.ts`, `npm run sua:lote`). Tres trabajadores
inventados —apellido `ZZPRUEBA`— y la secuencia entera: alta con y sin crédito,
ausentismo, modificación de salario, incapacidad con folio, baja, reingreso y los cuatro
movimientos de crédito. Más cuatro archivos con casos que el SUA **debe** rechazar, cada
uno aparte para que un renglón malo no tire a los buenos. Usa el **mismo motor que la
pantalla**, así que lo que se inyecta es lo que produce el sistema, no una maqueta.

**El verificador** (`tools/sua-pruebas/verificar-sua.ps1`). El SUA no devuelve acuse:
acepta o rechaza en silencio y deja los renglones malos en sus `ErrImp*.txt`. El script
abre una **copia** de `SUA.MDB` —`SUA.exe` toma el archivo en exclusiva— y dice, para cada
NSS de prueba, qué quedó en `Asegura`, `Afiliacion`, `Movtos` e `Incapacidades`; luego saca
de los cinco archivos de error los rechazos que son de esa prueba. Sólo lee. Se corre dos
veces: antes de importar, para confirmar que esos NSS no existen, y después.

El guion completo —las dos rutas para no ensuciar la empresa real, el orden de importación
y qué debe demostrar cada caso— quedó en `docs/PENDIENTES.md`.

### Lo que salió de medir contra la base real

Mirar el export del propio SUA y su base dejó cinco cosas que no se sabían:

1. **`Incap.txt` (57 posiciones) quedó VERIFICADO**, 16 renglones contra los 230 de la
   tabla `Incapacidades`: 16 de 16. Los días van en **tres** posiciones —existe una
   incapacidad de 84 días— y no en dos como en `Movt.txt`; y el bloque final es ramo de
   seguro, tipo de riesgo, secuela y **control** (2 inicial · 3 subsecuente · 7 prenatal).
   Era el layout que llevaba meses «sin verificar». Lo honesto: la posición 48 no se pudo
   separar, porque `Secuela` y `Consecuencia` valen lo mismo en los 16 renglones.
2. **El dígito verificador del NSS** es un Luhn que duplica las posiciones pares: 25 de 25
   contra el export real. Ya está en el motor (`digitoVerificadorNss`) y la revisión del
   archivo **avisa** —no falla— cuando un NSS no cuadra.
3. **Cuando el CURP no dice la entidad, el SUA escribe `00`**, no dos blancos. NEXO
   escribía blancos. Corregido.
4. **Lo que el SUA rechaza y el archivo no puede saber.** De una importación real:
   una modificación de salario con el **mismo SBC** no entra, un reinicio de crédito
   anterior a su suspensión no entra, y el número de crédito es único por registro
   patronal. El primero es el que más pega y NEXO hoy la manda: quedó en pendientes.
5. **Hay tres tipos de movimiento que NEXO no conoce** —`09`, `13` y `18`— y el catálogo
   `TIP_MOVS` no está en la base. El `13` son 689 renglones que caen **siempre el día 1**.
   No se escribió nada en el generador: eso se coteja con el IMSS, no se deduce.

De paso: la ayuda del SUA (`sua.chm`) se descompila con `hh.exe -decompile`, y ahí está
documentado dónde se importa cada archivo —**Actualizar → Trabajadores → pestaña «Importar
Datos»**, cinco rutinas distintas— y el layout de `Patron.txt` (313 posiciones), con el que
se podría armar solo el registro patronal de pruebas.

### Lo demás

Las pruebas del formato pasaron de 28 a **40**, y las doce nuevas no comparan contra el
código: comparan contra el export del propio SUA. También salieron del archivo de pruebas
**un registro patronal y un NSS reales** que se habían quedado como datos de ejemplo; se
cambiaron por inventados, que es lo que el encabezado del archivo ya prometía.

---

## 2026-12-07 (conciliación bancaria) — El remanente del egreso: la diferencia ya tiene dónde caer

Cotejar un retiro contra las facturas por pagar casi nunca cuadra al peso. En la pantalla
real: facturas por **$3,679.98**, retiro de **$1,780.70**, «Difiere $1,899.28» — y ahí se
acababa el camino. El botón **Contabilizar** quedaba apagado y el movimiento se quedaba sin
póliza, porque el backend devolvía un error seco: «las facturas suman X y el retiro es Y».

**Ahora la diferencia se teclea a una cuenta.** En cuanto difiere, el panel de **Proveedor
(cancelar pasivo)** abre un bloque ámbar con un selector de cuenta —el buscable de siempre,
así que la cuenta se escribe, no se recorre— y un concepto opcional. Con la cuenta elegida,
el botón se enciende.

**El lado lo decide el signo, no quien captura.** Es la parte que importa y no se deja a la
interpretación:

| Situación | Qué pasó | Dónde cae el remanente |
|---|---|---|
| Facturas **>** retiro | El banco no lo pagó todo | **Abono** — otro acreedor asumió el resto |
| Retiro **>** facturas | Salió más dinero que lo facturado | **Cargo** — gasto no deducible, anticipo, deudor diverso |

Son los dos casos del planteamiento —«otro acreedor» o «gasto no deducible»— y no hay que
escoger el lado: con elegir la cuenta basta. El texto del bloque dice cuál va a usar antes
de contabilizar.

**Al banco se le abona el retiro REAL.** Antes el abono era la suma de las facturas, y
cuadraba porque sólo se permitía cuando coincidían. Con remanente eso ya no vale: el estado
de cuenta es la verdad del dinero, así que la línea del banco vale exactamente lo que salió
y el descuadre se va a la cuenta del remanente. Cuando sí cuadra dentro de la tolerancia
(centavos) no cambió nada: se sigue abonando la suma y los centavos se los come la línea
del banco, como siempre.

Las facturas se siguen marcando pagadas en los dos casos —el pasivo se canceló completo,
sólo que una parte no salió del banco— y el IVA se sigue reclasificando íntegro de «por
pagar» a «pagado», que es lo consistente con marcarlas pagadas.

**Comprobado en frío:** los cinco casos cuadran cargos contra abonos, incluidos los números
de la pantalla ($4,175.05 de cada lado) y el inverso (retiro mayor que las facturas). Falta
correrlo contra la base real.

**Lo que NO se tocó:** el modo **Cliente (cobrar facturas)** de un depósito tiene el mismo
descuadre y el mismo renglón «Difiere», y sigue bloqueado. Es el espejo exacto, pero no se
pidió: quedó en pendientes.

---

## 2026-12-07 (documentación) — Guía de flujos para el usuario final, y dos huecos que salieron al escribirla

Cuatro actividades dibujadas paso a paso, en PDF, para quien usa el sistema y no lo programó:
**catálogo web → cotización → factura**, **cambio de producto en el Punto de Venta**, **venta
rápida** y **niveles de precio 1 a 5**. Cada una con sus pasos numerados, la pregunta que parte
el camino y las dos ramas lado a lado; al final, una hoja de «dónde está cada cosa» con la ruta
del menú de cada pantalla.

Lo genera `backend/scripts/guia-flujos-pdf.mjs` (pdfkit, como la guía del e-commerce) y sale en
`E:\Banco\GDM_NEXO_Guia_de_flujos.pdf`. El texto no se inventó: salió de leer `cotizaciones`,
`catalogo-web`, `pos-cambios`, `venta-rapida` y `precios-nivel`, y de las pantallas que los usan.

**Cómo se revisó sin visor de PDF.** En esta máquina no hay nada que convierta un PDF a imagen
(ni poppler, ni Ghostscript, ni ImageMagick), así que el acomodo se revisa con `GUIA_REVISAR=1`:
cada bloque imprime en qué hoja cayó y qué franja vertical ocupó, y se marca el que se sale del
área útil o el que encima al anterior. Diez hojas, ningún aviso. De paso apareció un error de
pdfkit que vale documentar: **escribir el pie debajo del margen inferior agrega una hoja en
blanco por cada pie** —el primer intento salió de 30 páginas— y se arregla apagando
`page.margins.bottom` mientras se pinta esa franja.

### Los dos huecos que salieron al escribir el flujo de los niveles

Escribir «paso 6: cóbrale a cada cliente su nivel» obligó a buscar dónde se aplica, y no se
aplica en ninguna parte:

1. **El nivel no vive en el cliente.** Los cinco escalones son del PRODUCTO; no hay un «este
   cliente es nivel 3» que el sistema aplique solo. Hoy el nivel se captura como descuento en
   por ciento en el renglón de la cotización, o se escribe el precio en el renglón del ticket.
2. **El mostrador no brinca al mayoreo por la cantidad.** El cuadro de niveles promete que «el
   mostrador cobrará tanto a partir de 4 piezas», y `pos_mayoreo_min_qty` existe, pero sólo se
   LEE para enseñar esa frase: `createSale` cobra el `unitPrice` que manda la pantalla y, si no
   viene, el precio de lista. El punto de venta nunca lee `wholesale_price` para poner un precio.

La guía lo dice en un «OJO» en lugar de repetir la promesa de la pantalla, y las dos cosas
quedaron en `docs/PENDIENTES.md`. Prometer en una pantalla lo que el motor no hace es peor que
no tener la función.

---

## 2026-12-07 (documentación) — Guía de la conciliación bancaria, y el dibujante que ahora se comparte

Mismo formato que la guía de flujos, ahora para la conciliación: del archivo que manda el banco
al documento de saldos ajustados. Seis flujos —lo que se prepara una vez, subir el estado de
cuenta, «Conciliar todo» y los tres pasos que hace por dentro, lo que queda suelto, el cotejo
manual de varios contra varios, y el documento con las dos formas de volver atrás— más dos hojas
de referencia: qué quiere decir cada etiqueta (los seis estados y las nueve clasificaciones) y
dónde está cada botón. Doce hojas, en `E:BancoGDM_NEXO_Guia_conciliacion_bancaria.pdf`.

El texto salió de leer `conciliacion-contable.service.ts` y `ConciliacionContable.tsx`: las
reglas del match (2 días, medio centavo para casar solo, diez para preguntar, depósito contra
XML emitido y retiro contra recibido), la ventana ancha del cotejo, los cinco modos de «Otro» y
los avisos son los del código. Incluye el remanente del egreso que se programó esta misma
mañana, con el lado que decide el signo.

### El dibujante salió a `lib/guia-pdf.mjs`

La segunda guía era el momento de no duplicar: las cajas, las flechas, el hexágono de la
pregunta, los caminos lado a lado, la portada y el pie viven ahora en `scripts/lib/guia-pdf.mjs`,
y cada guía es puro contenido. `guia-flujos-pdf.mjs` se reescribió encima (de 393 líneas a 40 de
armado) y sigue saliendo igual: diez hojas, sin avisos.

### Dos cosas que el PDF enseñó de sí mismo

1. **pdfkit no escribe flechas.** Con las fuentes estándar escribe WinAnsi: los acentos y las
   comillas «» sí, un ↔ **no** —salía impreso como `!”`—. Se cambió por palabras, y el dibujante
   trae un guardia que al terminar reclama cualquier letra que no pudo escribir, con la frase
   donde apareció (ERRORES #91). Se probó al revés, metiéndole una flecha a propósito.
2. **El revisor de acomodo no ve lo que debería caber.** `GUIA_REVISAR=1` no marcó nada y la
   portada se había desbordado a una segunda hoja con un solo renglón: estaba bien puesto, nada
   más estaba en la hoja equivocada. Se apretó la portada y ahora el índice y la leyenda también
   se marcan (ERRORES #92).

Y la regla que vale para las dos guías: un PDF no se revisa leyendo el código que lo genera, se
revisa extrayendo su texto. Ahí fue donde apareció la flecha rota.

---

## 2026-12-07 (cotizaciones) — Borrar una cotización ya facturada, y el catálogo web que sí se cierra

Dos cosas pedidas sobre la misma pantalla.

### 1. El bote de basura ya aparece en las facturadas

Antes el botón se escondía cuando la cotización decía «Facturada F-11» y el servidor la rechazaba
con «una cotización ya facturada no se borra». Ahora se borra, y se puede sin tocar nada fiscal:

- El borrado es **suave** (`deleted_at`): el renglón sigue en la base, nada más deja de salir en la
  lista. No se destruye nada.
- **La factura no apunta a la cotización.** La liga va al revés —en las columnas `factura_*` de la
  cotización—, así que el comprobante queda entero en Facturas. Se revisó el esquema: no hay
  ninguna llave foránea de `invoices` hacia `cotizaciones`.

Lo que sí se pierde es la trazabilidad a la vista: de dónde salió esa factura. Por eso la pregunta
es distinta cuando ya está facturada —nombra la factura y dice que NO se toca—, para que nadie la
borre creyendo que borra el comprobante.

Comprobado contra la base de desarrollo: con el candado viejo la consulta alcanzaba **0** renglones
(de ahí el error); con el nuevo, **1**. El `EXPLAIN` entra por `cotizaciones_origen_idx`.

### 2. Cerrar el folio cierra el catálogo

En el catálogo web público, el botón «Cerrar» de la ventanita del folio regresaba al catálogo con
el carrito vacío —una invitación a mandar otra solicitud sin querer—. Ahora se acaba la visita:

- Se intenta cerrar la pestaña. `window.close()` sólo obedece si la abrió un script (un enlace con
  `target="_blank"`, que es como suele llegar este catálogo por WhatsApp o correo).
- Si el navegador lo ignora —y lo ignora en silencio— queda una **despedida** a pantalla completa:
  el folio a la vista, «ya puedes cerrar esta pestaña» y un enlace chico para volver, por si fue
  sin querer. El catálogo ya no está detrás.

Las dos ramas se probaron en vivo: en una pestaña que el navegador sí dejó cerrar, se cerró; con
`window.close` anulado a propósito, salió la despedida con su folio. Los datos de prueba se
borraron de la base de desarrollo y el catálogo quedó apagado como estaba.

---

## 2026-12-07 (tesorería) — El estado de cuenta ya no se llama por su mes: manda el periodo

Banamex corta el **26**. Su estado va del 27 de un mes al 26 del siguiente, y
ningún mes calendario lo describe. Hasta hoy el sistema guardaba cada estado
bajo una llave `(cuenta, año, mes)` única, así que dos estados consecutivos de
Banamex **caían en el mismo renglón** y el segundo borraba al primero.

La otra salida —partir el estado en dos mitades, una por mes— se descartó: para
cerrar la primera mitad habría que **inventar un saldo** que el banco nunca
declaró. Un estado de cuenta es un documento, no un mes.

**Lo que cambió.**

- `bancos_estados_cuenta` gana **`periodo_inicio` / `periodo_fin`**. La llave
  única pasa a `(cuenta_id, periodo_inicio)`; `(cuenta, año, mes)` queda como
  índice de búsqueda, no como candado. El año y el mes siguen ahí: son la
  **etiqueta** con la que el usuario lo encuentra.
- El lector aprende a **leer el periodo del propio documento** (`detectarPeriodo`):
  la forma larga con el año al final («DEL 27 DE OCTUBRE AL 26 DE NOVIEMBRE DE
  2026», aunque venga partida en tres renglones), el cruce de diciembre a enero,
  y la forma corta con fechas completas. Si el documento no lo dice, el periodo
  sale de la primera y la última fecha de los movimientos; si tampoco, del mes
  elegido. **No se inventa**: un periodo al revés o de más de 185 días se
  descarta.
- El **enlace de saldos** ya no busca «el mes anterior» sino **el estado cuyo
  periodo cierra antes que éste**, y al reclamar nombra el periodo, no el mes.
- El **reemplazo** ya no pisa por mes: borra el estado cuyo periodo **se traslapa**
  con el que entra. Cargar dos veces el mismo documento sigue reemplazando; cargar
  el siguiente ya no borra al anterior.
- La **conciliación** arma su ventana del libro con el periodo del estado, no con
  el mes. Antes, con Banamex, cotejaba contra días que el estado no cubría.
- En pantalla, cada estado dice **«Cubre del 27/10/2026 al 26/11/2026»**, y si el
  corte cae en otro mes que la etiqueta elegida, avisa.

La migración es cuidadosa a propósito: rellena el periodo de lo ya guardado con el
`MIN`/`MAX` de sus movimientos (y el mes completo si no tiene), y **sólo crea la
llave única nueva si no hay choques**. Una migración no puede tumbar el arranque.

Aplicada en desarrollo; los dos `tsc` limpios; las 28 pruebas de tesorería pasan,
9 de ellas nuevas y dedicadas al periodo.

**Lo que sigue.** El layout de **Banamex con columnas OPER/LIQ** aún no se lee:
ahí el importe viene en una sola columna y sólo los saldos dicen si fue cargo o
abono. Eso es otra entrada.

---

## 2026-12-07 (tesorería) — BBVA con columnas OPER/LIQ: el lado del importe no está en el PDF, está en el saldo

La plantilla de BBVA (Maestra PYME y parientes) trae ocho columnas:

```
FECHA OPER · FECHA LIQ · [COD.] · DESCRIPCIÓN · REFERENCIA · CARGOS · ABONOS · SALDO OPERACIÓN · SALDO LIQUIDACIÓN
```

y dos problemas que el texto solo no resuelve:

1. **CARGOS y ABONOS son dos columnas**, pero al extraer el texto del PDF los
   espacios se colapsan: llega **un** importe y nada dice de qué columna salió.
   El lado, literalmente, **no está en el documento**.
2. Los dos saldos se imprimen **sólo en algunos renglones** —el último de cada
   tanda—, no en todos.

**El método.** Cada tanda que termina en un renglón con saldo es un GRUPO, y
para el grupo hay una ecuación que firma el banco:

```
Σ(abonos) − Σ(cargos) = saldo declarado − saldo anterior
```

Con `S` = suma de los importes del grupo y `Δ` esa diferencia, los cargos tienen
que sumar exactamente `C = (S − Δ) / 2`. Falta repartir, y se reparte **por
concepto**, no por renglón: medido contra los estados reales, un mismo concepto
cae siempre del mismo lado dentro de un estado. **El único que de veras va de los
dos es «PAGO CUENTA DE TERCERO»** (un tercero puede pagarme o yo pagarle), y ése
sí se resuelve renglón por renglón.

Se prueba el reparto que **contradice a la menos conceptos** del diccionario, y
primero a los que el diccionario no conoce. Si en ese mínimo hay **una sola**
lectura que cuadra, ésa es, con la aritmética del banco como aval. Si hay dos, el
saldo no decide: el grupo queda **EN DUDA** y se avisa. Nunca se adivina.

**Lo que se aprende del propio estado.** Lo que el saldo resuelve con certeza se
guarda («VENTAS DEBITO es abono», «COMISION VENTAS DEBITO es cargo») y se
reintenta todo con eso. Por eso sale un estado con grupos de sesenta
movimientos, donde buscar a ciegas sería imposible: los grupos chicos enseñan y
los grandes ya nacen resueltos.

**Dónde acaba la descripción.** `FARM GUAD 1259` + `67.00` llega pegado como
`FARM GUAD 125967.00`, que se lee igual de bien como `FARM GUAD 125` + `967.00`.
Las dos son importes válidos. Reglas para no inventar: el importe acaba en
centavos y nunca lleva más de 3 dígitos enteros sin coma, y lo que sobra no puede
traer una coma de miles huérfana. Cuando aun así quedan varias lecturas, **el que
decide es el saldo** —en el estado de mayo de 2024, el saldo dijo que era
`FARM GUAD 1259` + `67.00`, y de ahí salieron los 900.00 que descuadraban—.

**Lo que ya sabe el diccionario y lo que deja al saldo.** Van firmados IVA,
comisiones y cuotas (cargo); SPEI enviado, retiros, disposiciones, nómina
(cargo); SPEI recibido, depósitos, ventas de terminal, bonificaciones (abono).
Van **sin firmar** —corazonada que el saldo puede voltear gratis— los que
*devuelven* algo, porque un reverso no tiene lado propio: voltea el de lo que
reversa. **Un SPEI devuelto entra** (reversa un envío) y **un cheque devuelto
sale** (reversa un depósito), y un cheque devuelto también puede ser uno que yo
expedí, y entonces es lo contrario.

**La fecha es la de OPERACIÓN** (así se eligió); la de liquidación va en la
referencia cuando es distinta, junto con el COD. de operación y el banco de la
contraparte —que viene pegado al concepto («SPEI RECIBIDOHSBC») y se separa, para
que todos los SPEI recibidos sean UN concepto y el lado aprendido les sirva a
todos—. El saldo que se guarda es el de **operación**, y sólo donde el banco lo
imprime.

**Probado contra siete estados reales**, de 35 a 953 movimientos (uno de 52
hojas): **1,663 movimientos, cero en duda**, los siete cuadran contra el saldo
final declarado, y en los siete los totales de cargos y abonos coinciden al
centavo con el resumen del propio estado. En el de 953, los conteos que declara
el banco (539 cargos + 414 abonos) dan exactamente los 953 leídos.

Los totales del resumen, por cierto, **no se parsean**: vienen con el conteo
pegado al importe (`112307,337.60` = 112 movimientos y 307,337.60) y el corte es
ambiguo. Se usan al revés: se **verifica** que lo calculado coincida con alguna
lectura válida de ese tramo, y si no, se avisa.

Documentado en ERRORES #94, #95 y #96. 18 pruebas nuevas; 695 en total, todas
pasan.

---

## 2026-12-07 (facturación) — Los dos centavos del IVA: el redondeo va en el renglón

**Contexto.** Una factura capturada no timbraba. El aviso acusaba a la propia
factura: *«El total (1400.02) no cuadra: subtotal 1206.90 + impuestos 193.10 …
da 1400.00»*, y sugería volver a guardarla. Al corregir la captura para que el
total saliera redondo, el mismo error por el otro lado: 1,206.88 + 193.10 =
1,399.98 contra un total guardado de 1,400.00.

**Qué pasaba.** El IVA se calculaba de dos maneras en el mismo sistema. Lo que
se **guarda** (`invoices.service`), lo que se **imprime** (`pdf-impuestos`) y el
otro armador de CFDI (`autofactura.service`) suman el impuesto de cada renglón
**ya redondeado**: cuatro renglones de 301.72 al 16% dan 4 × 48.28 = 193.12, y
la factura cierra en 1,400.00 exactos. El armador del XML que va al PAC
(`build-cfdi-json`) sumaba **sin redondear** y recortaba al final: 1,206.88 ×
0.16 = 193.1008 → 193.10. Dos centavos, y la guardia de totales —que tolera
uno— frenaba el timbrado.

Debajo había un daño más callado, que el freno ocultaba: el `Importe` de cada
concepto **sí** se escribe redondeado en el XML, así que el total de impuestos
del comprobante no era la suma de los impuestos de sus propios conceptos. Eso es
lo que valida el SAT. Con retenciones pasaba sin que la guardia lo viera:
honorarios de 3 × 333.33 declaraban IVA 160.00 y retenido 206.66, cuando sus
renglones dicen 159.99 y 206.67.

**Decisión.** Se redondea **donde se declara** —en el renglón— y se acumula lo
redondeado. Es la regla que ya seguían las otras tres piezas; la única fuera de
paso era el armador del XML. La pantalla de captura iba igual de desacompasada
(mostraba un total que no era el que se guardaba) y se alineó con
`frontend/src/utils/dinero.ts`, el espejo de `backend/.../cfdi/decimales.ts`, en
`NewInvoice.tsx` y en `Autofacturacion.tsx`.

**Consecuencia.** Las facturas afectadas timbran **como están**, sin recapturar:
el XML declara ahora los mismos 193.12 que ya decían la base, el PDF y la
pantalla. La guardia de totales sigue en pie para su causa real —totales
guardados que quedaron viejos—, que es la única que el consejo de «vuelve a
abrir y guarda» arregla de verdad.

Documentado en ERRORES #97. 14 pruebas nuevas en
`backend/src/modules/cfdi/build-cfdi-redondeo.test.ts`, con los dos casos reales
y uno con retenciones; 709 en total, todas pasan.

---

## 2026-12-07 (tesorería) — BBVA de persona física: la fila venía partida en tres

**Contexto.** Dos estados de BBVA de un cliente (enero y febrero de 2026) se
cargaban y no salía **ni un solo movimiento**. Es la misma plantilla OPER/LIQ
que ya se leía —mismas columnas, mismo encabezado—, pero el contrato de persona
física («TARJETA BASICA BBVA») la imprime de otra forma y el extractor de PDF
la entrega partida: las dos fechas en un renglón, la descripción en otro, y el
importe con sus dos saldos en un tercero. El lector ancla el movimiento en un
renglón que trae las fechas **y** el resto, así que no encontraba nada.

**Decisión.** No un lector nuevo: **primero la fila**. Un pliegue previo junta
los tres renglones en uno con la forma que el lector ya entiende, y de ahí el
motor completo —los grupos que cierran en un saldo, el diccionario de conceptos,
los volteos, lo aprendido dentro del propio estado— funciona sin tocarse. El
pliegue es inerte en la plantilla de empresa, donde el renglón de fechas nunca
viene solo.

**Dos trampas por el camino.** El despachador ya separaba los importes pegados
antes que cualquier lector, así que la prueba de «renglón de puros importes»
dejaba fuera justo los que traen saldo —22 de 39 movimientos, ninguno con
saldo—. Y la lista de ruido, que lleva `DEPOSITOS?` para tumbar el encabezado de
columnas, se comía `DEPOSITO EFECTIVO PRACTIC`, que es un concepto de verdad.

**Consecuencia.** Enero: 39 movimientos, **28 cargos + 11 abonos**, exactamente
los que declara el banco, con cargos y abonos al centavo contra el resumen del
propio estado. Febrero: 34, **23 + 11**, igual. Cero en duda en los dos. Los
seis estados de la tanda anterior siguen dando cifra por cifra lo mismo.

El método se lució en un renglón: `DISPOS.EFECTIVO` de 30,000.00 suena a retiro
y cualquier diccionario lo pondría de cargo; es una disposición de la tarjeta de
crédito que **cae** en la cuenta. Lo zanjó el saldo, no la palabra.

De paso se calló un aviso que salía en TODOS los estados de BBVA («los importes
venían pegados… revisa que los saldos cuadren»): ahí el pegado es como imprime
la plantilla, y ese lector ya verifica el saldo final y los totales declarados
por su cuenta.

Documentado en ERRORES #98. 11 pruebas nuevas en
`backend/src/modules/treasury/extractor-bbva-vertical.test.ts`; 720 en total,
todas pasan.

---

## 2026-12-07 (tesorería) — Una póliza con varias facturas y varios retiros

El caso que lo pidió: once cargos del estado de cuenta que suman $1,748.64 y que
entre todos pagan un paquete de facturas. Hasta hoy había que contabilizar
movimiento por movimiento, partiendo las facturas a mano para que cada una
cuadrara con su cargo —y la conciliación se llenaba de renglones—.

**Lo que ya se podía y lo que no.** «Proveedor (cancelar pasivo)» ya cuadraba UN
retiro contra VARIAS facturas, con su IVA y su remanente. Y la «Póliza del
remanente» ya hacía UNA póliza para VARIOS movimientos, pero contra una
contrapartida teclada a mano, sin facturas. Faltaba el cruce de los dos: **N
movimientos contra M facturas en una sola póliza**.

**Lo que se hizo.** `contabilizarFacturasLote` en el servicio de conciliación.
El asiento es exactamente el que ya existía —por eso el modo de un solo
movimiento **delega aquí**: ya no hay dos copias del mismo asiento que puedan
separarse con el tiempo—:

| Pago (retiros) | Cobro (depósitos) |
| --- | --- |
| CARGO proveedor, por factura | CARGO banco, por movimiento |
| CARGO IVA acreditable (pagado), por factura | ABONO cliente, por factura |
| ABONO banco, **por movimiento** | *(remanente)* |
| ABONO IVA acreditable por pagar, la suma | |
| *(remanente)* | |

**La decisión que importa: un renglón de banco por movimiento.** Se podía abonar
la suma en un solo renglón y la póliza cuadraba igual. No se hizo: entonces el
auxiliar de la 102 dejaría de leerse como el estado de cuenta, y la **siguiente**
conciliación no tendría contra qué empatar renglón por renglón. La póliza se
reduce a una; el auxiliar conserva el detalle del banco.

**Lo que no se deja pasar.** Un movimiento ya contabilizado **no** se descarta en
silencio (el remanente sí lo hace, y ahí está bien): aquí la suma de las facturas
se compara contra la suma de los movimientos, y descartar uno dejaría la póliza
cuadrada contra un importe que no es el que el usuario vio en la pantalla. Dos
bancos en una póliza descuadran los dos estados de cuenta. Depósitos y retiros
juntos no son ni un pago ni un cobro.

**Los centavos.** La tolerancia crece con los renglones: un centavo por factura y
uno por movimiento. Dentro de ella, la diferencia se la come el **último** renglón
del banco y la póliza cierra exacta —la misma doctrina de siempre—. Fuera de ella
hace falta cuenta de remanente, y el **lado lo decide el signo**, no el usuario:
en un pago, facturas > retiros se **abona** (otro acreedor pagó el resto) y
retiros > facturas se **carga**; en un cobro es el espejo, facturas > depósito se
**carga** (descuento, retención, comisión del cobrador) y el sobrante se **abona**
(anticipo del cliente). El panel de cobro ganó ese remanente, que antes no tenía:
hasta hoy una diferencia de un peso dejaba el depósito sin poder asentarse.

**La pantalla.** En la barra de selección de la conciliación, junto a «Póliza del
remanente», aparece **Facturas (pago)** o **Facturas (cobro)** según el lado de
lo seleccionado —y no aparece si la selección mezcla los dos—. Abre el MISMO
panel de facturas de un movimiento, con la suma de lo seleccionado como importe
a cuadrar, y arriba la lista de los movimientos que van en la póliza, de la que
se puede ir quitando sin cerrar el modal. La tolerancia de la pantalla es ahora
la misma que la del backend: si fuera más estricta pediría cuenta de remanente
para centavos que el backend absorbe solo.

**De paso, un error latente (ERRORES #99).** Deshacer una póliza de grupo soltaba
sólo el movimiento que se tocó; a los demás la llave foránea les ponía
`poliza_id` en NULL pero `concil_estado` se quedaba en `'contabilizado'`, así que
quedaban con cara de asentados sin asiento y no volvían a aparecer como
pendientes nunca. Ya afectaba a la «Póliza del remanente». Ahora `descontabilizar`
lee los hermanos **antes** de borrar la póliza y libera al grupo entero, con sus
facturas y sus recibos de nómina.

22 pruebas nuevas en `backend/src/modules/treasury/conciliacion-facturas-lote.test.ts`;
742 en total, todas pasan. Probado con falsación: al agregar el banco en un solo
renglón o al soltar un solo movimiento al deshacer, caen 5 pruebas.

**Sin probar contra base real.** La base local `gdmnexo_dev` no tiene movimientos
bancarios ni facturas, así que la pantalla no se pudo ejercitar de punta a punta;
el asiento está probado con la base simulada. La prueba de verdad es contabilizar
los once cargos de $1,748.64 en la empresa real.

---

## 2026-12-07 (conciliación bancaria) — El botón de Facturas no se esconde ni se recorta

El botón **Facturas (pago)** de la entrega anterior no aparecía en pantalla
aunque el commit ya estaba desplegado —se comprobó bajando el bundle vivo de
Render, no suponiéndolo—. Eran dos defectos:

- la barra de selección no tenía `flex-wrap` y la tarjeta sí `overflow-hidden`:
  la fila ya llenaba el panel al centímetro, así que el botón nuevo se
  **recortaba** en vez de bajar de renglón;
- `unLadoSel` —la guarda que exige que la selección sea toda de depósitos o toda
  de retiros— **comparaba sumas contra cero**, y eso falla en silencio con un
  importe negativo o que llega como cadena.

Ahora las dos barras llevan `flex-wrap justify-end`, la guarda **cuenta
renglones** en vez de sumar importes, y el botón **se deshabilita en vez de
desaparecer**, con el `title` explicando por qué. Un botón que desaparece no se
puede buscar.

Detalle y los intentos fallidos en `docs/ERRORES_Y_SOLUCIONES.md` #101.

---

## 2026-12-07 (tesorería / contabilidad) — Reclasificar lo que el banco no va a traer, y la cédula de Plataformas desde la contabilidad

Dos cosas que salieron de la conciliación de DAVID ISLAS.

### 1. Reclasificar líneas del auxiliar

El auxiliar de la 102 se quedó con un pago (#218, 28/10, $171.07) que el estado
de cuenta no tiene **y no va a tener**: se pagó de otra cuenta. Como partida en
tránsito se arrastraría a todos los meses siguientes, ensuciando la conciliación
para siempre.

Con las líneas marcadas aparece **Reclasificar** en la barra del auxiliar. Se
elige la cuenta destino y se hace **una póliza de diario** que saca el importe de
la 102, renglón por renglón y **por el lado contrario** al original:

| la línea… | la póliza asienta |
| --- | --- |
| **abona** la 102 | CARGO 102 / ABONO destino |
| **carga** la 102 | ABONO 102 / CARGO destino |

**La póliza original no se toca.** Lo asentado, asentado queda; esto es una
reclasificación, no un borrado.

**El detalle que no es obvio.** Esa póliza mete en la 102 un renglón NUEVO que,
por sí solo, también quedaría «en tránsito» —tampoco tiene movimiento del banco—.
Por eso el original y su compensación entran **juntos al mismo grupo de
conciliación**: se cancelan entre ellos y ninguno de los dos vuelve a pedir
contraparte. Sin eso, reclasificar habría cambiado una partida en tránsito por
otra.

El grupo va en el `origen_uuid` de la póliza (`BANCO:RECLAS:<grupo>`), así que
**deshacer el grupo borra la póliza**, que nació ahí. La del cotejo normal sigue
sin tocarse: esa es de la contabilidad.

### 2. Cédula de Plataformas: «Traer de contabilidad»

La cédula de Plataformas Digitales (625) se captura a mano porque los CFDI de
retención que emite la plataforma no entran a la bóveda como tipo I. Pero si la
contabilidad del año ya está asentada, esos ingresos **ya están ahí**: teclear
doce cifras que el sistema puede leer es trabajo tirado, y cada captura es una
oportunidad de equivocarse.

Cada actividad —**Transporte de pasajeros y entrega de bienes** (2.1 %),
Hospedaje (4 %), Enajenación (1 %)— gana un botón **Traer de contabilidad** que
llena sus doce meses con los ingresos del año. Es el **mismo cálculo** que usan
las otras cédulas con origen «contabilidad» (cuentas de INGRESO o agrupador SAT
4, fuera las pólizas de cierre), así que las cifras de las dos coinciden por
construcción. El importe es la BASE sin IVA, que es lo que la cédula necesita
para calcularle encima el 16 % causado y el 8 % retenido.

**No guarda:** deja los doce meses en edición para que el usuario revise y
corrija antes de dar «Guardar ingresos». La vía automática desde los CFDI de
retención sigue pendiente.

14 pruebas nuevas en `backend/src/modules/treasury/conciliacion-reclasificar.test.ts`;
756 en total, todas pasan. Las tres consultas nuevas verificadas con `EXPLAIN`
contra `gdmnexo_dev`: las tres por índice (la de la póliza por `ux_journal_origen_uuid`).

---

## 2026-12-07 (contabilidad) — La cédula de Plataformas (625) se llena sola, del origen que esté elegido

**El reclamo.** «No me llena los espacios de ingresos cobrados desde la
contabilidad… aquí lo harás con los XML y la contabilidad, y en todas las
cédulas de ISR.» Tenía razón, y el problema de fondo no era el botón: era que la
cédula de Plataformas vivía al margen del selector **Origen** que esa misma
pantalla ya tiene arriba. Las otras cédulas lo obedecen; ésta pedía además que el
usuario descubriera un botón en la orilla derecha de un panel que se desplaza en
horizontal.

**Ahora el ingreso llega puesto.** `cedulaPlataformas` recibe el `origen` y se
alimenta de `mesesDe(...)`, el mismo repartidor que usan ISR 612, RESICO 626,
PM 601 y la de IVA. Origen **CFDI** = lo cobrado (PUE en su mes de emisión, PPD
en el de su complemento, más lo timbrado en NEXO que la bóveda todavía no tiene);
origen **Contabilidad** = las pólizas (cuentas de INGRESO o agrupador SAT 4,
fuera las de cierre). Los dos **nunca se suman**: un CFDI contabilizado ya es una
póliza.

**El reparto entre actividades no se inventa.** El origen da UN ingreso por mes
para toda la empresa, y la cédula lo necesita por actividad porque cada una
retiene a su tasa: 2.1 % transporte de pasajeros y entrega de bienes, 4 %
hospedaje, 1 % enajenación (Art. 113-A LISR). Como el reparto no se puede
adivinar, no se adivina: lo capturado en las otras actividades se respeta y sólo
el **resto** se propone, a una sola —la «principal», la que más ingreso tiene
capturado en el año; sin captura, la primera, y lleva su etiqueta en pantalla—.
Así la suma de las tres nunca pasa del ingreso del mes, que es el error que de
verdad costaría dinero: inflar el ingreso infla la retención.

El botón **Traer de…** se queda, pero cambia de oficio: ahora le pasa a OTRA
actividad lo que el origen trae de cada mes y las demás no se llevaron, para
cuando la principal no sea la que el contribuyente factura. Y ya no le pide nada
al servidor: la cédula trae ese `disponible` en las tres.

**Lo propuesto se ve, pero no está guardado**, y la pantalla lo dice en lugar de
dejarlo a la suerte: celdas en **ámbar**, un aviso con la cuenta de cuántas son y
la instrucción de dar «Guardar ingresos». Lo que el usuario capturó manda siempre
sobre la propuesta.

**Capítulo X también.** Su propuesta de ingresos y deducciones salía siempre de
los CFDI en base devengada; ahora respeta el selector —también al exportar— y el
aviso dice de cuál de los dos salió.

**Lo que NO cambió, y por qué.** La cédula de **Retenciones** sigue leyendo sólo
nómina timbrada y CFDI recibidos. Es un papel de trabajo **por RFC y por
concepto**, y la contabilidad guarda el total de la cuenta de retenciones, no a
quién se le retuvo: alimentarla de las pólizas perdería justo lo que la hace
útil.

Se fue el endpoint `GET /accounting/cedulas/ingresos-contabilidad/:anio` y su
método en `api.ts`: la propia cédula ya trae el ingreso, así que sobraba.

11 pruebas nuevas en `backend/src/modules/accounting/cedula-plataformas-origen.test.ts`;
**767 en total, todas pasan**. No hay SQL nuevo que verificar con `EXPLAIN`: la
cédula reusa las consultas que las otras cédulas ya hacían.

---

## 2026-12-08 (comercial / plataforma) — La lista sube a $1,000 por usuario, y la página deja de esconder lo que hace

### 1. Precio: $1,000 por usuario, 1,000 timbres + 250 por usuario adicional

El usuario fijó la tarifa nueva: **$1,000 por usuario facturable** (venía de $750) y los
timbres incluidos pasan a **1,000 base + 250 por cada usuario adicional** (venían de +500).
El checador sigue gratis, el timbre extra sigue en $1.30 + $0.20 por usuario, y el contrato
sigue mensual sin plazo forzoso.

**Se acabó el precio de introducción.** Había un calendario decidido el 13/10: $750 para
quien contrató en 2026, $1,000 para los de 2027, y brinco de todos el 01/04/2027. Se le
preguntó al usuario qué hacer con los clientes que ya están y respondió **«$1,000 para
todos, ya»**. Así que `precioUsuarioVigente` y sus tres fechas **se fueron del motor**: el
cobro usa el precio de la config, sin calendario. Con el calendario también salió
`precioFijo`, la marca que eximía del brinco a un despacho con precio propio: sin brinco del
que eximirse, era código muerto. Un despacho con precio negociado sigue mandando sobre el
global, como siempre.

Lo ya facturado **no se mueve**: cada renglón de `facturacion_mensual` guarda el precio con
el que se cobró. La migración `2026-12-08_precio_usuario_1000.sql` cambia el renglón de
config y el DEFAULT de la tabla, para que una instalación nueva nazca con el precio de hoy.

**⚠ Lo que hay que hacer fuera del código.** La cláusula 2.8 del contrato que los clientes
firmaron dice que HCGM puede cambiar precios **avisando por correo con 30 días naturales de
anticipación**, y que el cambio **no aplica a periodos ya pagados por adelantado**. El cobro
es prepago. Está anotado en `docs/PENDIENTES.md` con las fechas que salen de ahí.

**El barrido completo**, porque el precio estaba en más lugares de los que parecía:

| Dónde | Qué decía | Qué dice |
| --- | --- | --- |
| `facturacion_config` (migración) | $750 · +500 timbres | **$1,000 · +250** |
| `facturacion-usuarios.service` | valores por omisión 750/500 + calendario | **1000/250**, sin calendario |
| Página de registro (la tabla de tarifa) | $750 · +500 | **$1,000 · +250** |
| `PLAN_COMERCIAL_NEXO.pdf` | tarifa, fórmula, tablas por nivel, proyección INPC | regenerado, 4 pp |
| `PLAN_NEGOCIOS_NEXO.pdf` | banda $500/$750/$1,200, economía unitaria, proyección | regenerado, 7 pp |
| `docs/LOCAL_EN_SITIO_ANALISIS.md` | la canibalización contra $27,000/año | **$36,000/año** |
| `docs/PLAN_TRABAJO_2026-10-13.md` | el calendario F1 | marcado **derogado** |

Las pantallas del super admin (Facturación, Despachos, Empresas) ya leían los valores de la
config, así que no tocaron una línea: enseñan el precio nuevo solas.

**El PLAN DE NEGOCIOS no se reescribió para que pareciera que siempre dijo $1,000.** Ese
documento es la investigación de mercado de octubre y *recomendaba* $750 como ancla. Se
dejó la investigación como está, se recalculó la economía al precio nuevo (margen bruto
63–84 %, ingreso de 150 usuarios $1.8 M al año) y se anotó que la dirección movió la lista a
la parte alta de la banda el 08/12. Un documento estratégico que cambia de opinión en
silencio no sirve para decidir después.

### 2. La landing: los módulos ya no se esconden

«Todo lo que hace NEXO» era un acordeón, y arrancaba cerrado salvo el primero. Quien llega a
la página por primera vez no sabe qué hay detrás de cada título, así que **no lo abre**: se
va con la idea de que el ERP hace diez cosas, una por renglón. Ahora cada módulo enseña su
detalle completo, siempre. Ocupa más pantalla y explica mejor, que para eso está la página.

**La lista también se puso al día.** Entra un módulo nuevo —**Cotizaciones y catálogo web**—
y los demás ganan lo que se construyó desde que se escribió la lista: complemento de pago
multimoneda, factura global, los cuatro formatos de PDF, el aviso de vencimiento del CSD, el
estado de cuenta que entra desde el PDF del banco, la conciliación contra el auxiliar con
«Conciliar todo», una póliza para varios movimientos y varias facturas, las cédulas fiscales
de ISR e IVA, el activo fijo, el cierre mensual y anual, los importadores de CONTPAQi y
Contalink, la PTU y el finiquito, la revisión anual de nómina, los cinco niveles de precio
del POS y sus cambios y devoluciones.

Y una regla que quedó escrita en el archivo: **aquí sólo va lo terminado**. Por eso NO se
anunciaron la autofacturación (el timbrado está cerrado), la prefactura de PDF extranjeros
(a medias), la inyección al SUA (falta) ni la recuperación de XML desde ZIP (sin calibrar).
Esta página la lee quien está decidiendo si contrata.

### 3. Logo plano: propuesta, todavía sin aplicar

El logo de hoy es un PNG de 256×256 —emblema plateado sobre azul, con cromado y bisel—
recortado en círculo, y lo leen landing, registro, login, menú y favicon. Se dibujó el mismo
trazo **en vectorial y plano**: arco apuntado hueco con su muesca interior, más el galón
macizo debajo, en un solo color que se hereda de quien lo usa, así que **el mismo archivo
sirve en azul sobre blanco y en blanco sobre azul**. Azul `#002152`, tomado del PNG. Pesa
unos 400 bytes contra los 20 KB de hoy y se ve nítido a cualquier tamaño.

**No se aplicó**: el usuario pidió verlo antes. La hoja de propuesta enseña la marca a 128,
72, 40 y 24 px, sobre blanco y sobre oscuro, y en la barra de la página a tamaño real, con
las dos variantes a decidir: con medallón azul (como hoy) o la marca sola.

767 pruebas, todas pasan. Verificado en el navegador: la página de módulos desplegada en dos
columnas y la tabla de tarifa diciendo $1,000 y +250.

---

## 2026-12-08 · tarde (marca / nómina) — El logo plano ya está puesto, y el salario mínimo de 2027

### 1. El logo: aplicado, y con dos dibujos en vez de uno

El usuario mandó el arte original limpio y pidió aplicarlo **sin medallón**, cuidando que
se vea bien a **40 y 24 px**. Se midió el PNG trazo por trazo —relleno desde el borde para
que el cromado no confundiera la silueta— y salió una geometría exacta: caja de 1000 × 1384,
ápice del arco arriba al centro, diagonales con pendiente 1.5, piernas de 195 milésimas de
ancho, dos tableros interiores que son **paralelogramos** de lados verticales, y el galón de
abajo como banda de grosor constante. El encimado del dibujo nuevo sobre el original
coincide casi al milímetro.

**Y a 24 px no se veía nada.** La marca es más alta que ancha, así que a 24 px de alto mide
17 de ancho y los huecos —6.5 % del ancho— caen a 1.1 px: se los come el antialias y las tres
piezas se funden. Está documentado en `ERRORES_Y_SOLUCIONES.md` #103, con lo que no funcionó.
La salida son **dos dibujos de la misma silueta** en el mismo componente: el fiel de 32 px
para arriba y uno compacto —mismos vértices exteriores, huecos abiertos a ~110 milésimas,
banda más gruesa— por debajo. El corte en 32 px no es a ojo: se rasterizaron los dos a 40,
32, 28, 24 y 16 px y se miraron ampliados sin suavizado.

Qué cambió en pantalla:

| Dónde | Antes | Ahora |
| --- | --- | --- |
| `GdmLogo.tsx` | `<img>` del PNG de 256×256, `rounded-full object-cover` | SVG en línea, dos trazos, color por prop |
| Sidebar, landing | 40 px con `shadow-md` y recorte circular | 40 px, marca sola |
| Registro | 52 px con medallón | 52 px, marca sola |
| Login | 64 px con `drop-shadow-lg` | 64 px, sin sombra |
| Documentos legales | 28 px | 28 px → **dibujo compacto**, automático |
| Favicon | sólo `gdm-logo.png` | `gdm-logo.svg` primero, PNG de respaldo |

La sombra y el `rounded-full` eran del medallón: sobre un SVG transparente, `shadow-md`
dibuja una sombra cuadrada alrededor de la nada. El SVG del favicon cambia a blanco solo
cuando la pestaña está en tema oscuro, donde el azul marino desaparecería. El PNG original
**no se borró**: queda de respaldo y como archivo del arte con cromado.

Pesa ~400 bytes contra los 20 KB de antes, y es un solo color que se hereda: el mismo dibujo
sirve en azul sobre blanco y en blanco sobre azul.

### 2. Salarios mínimos 2027

De la publicación que mandó el usuario —boletín **09/2026** de la CONASAMI, del 07/12/2026,
acuerdo por unanimidad del Consejo de Representantes—:

| Zona | 2026 | 2027 | Alza |
| --- | --- | --- | --- |
| Zona del Salario Mínimo General | $315.04 | **$348.12** | +10.5 % |
| Zona Libre de la Frontera Norte | $440.87 | **$462.91** | +5.0 % |

Vigentes desde el **01/01/2027**. Los mensuales que publica el mismo boletín —$10,588.65 y
$14,080.18— **no se guardan**: son el diario × 365/12, y tener el derivado al lado es tener
dos versiones del mismo dato.

Migración `2026-12-08b_salario_minimo_2027.sql`. Si alguien ya capturó 2027 a mano y lo marcó
confirmado, **no se le pisa**: confirmar es una firma.

**Lo que esta migración NO trae, y por eso 2027 nace sin confirmar.** La UMA de 2027 todavía
no existe —la publica el INEGI en enero y entra en vigor el 1 de febrero—; lo sembrado es la
de 2026, que es exactamente la que rige en **enero** de 2027 y estará mal de febrero en
adelante. La tarifa del Art. 96 sale del Anexo 8 de la RMF 2027, que el SAT publica a fin de
diciembre. El subsidio al empleo depende del decreto anual. Nada de eso se inventa.

El motor ya se defendía solo y se comprobó: sin tarifa cargada, `calcularIsr` **se detiene**
en vez de retener con la del año pasado, y `cargarTasas` del IMSS devuelve `null` en vez de
reusar las de 2026. O sea: con esta migración ya no se puede calcular una nómina de 2027 por
accidente, pero el salario mínimo que mandan las exenciones y la cuota obrera ya es el bueno.

Prueba nueva, `salario-minimo-2027.test.ts` (8 casos), con el caso que importa: **alguien que
ganaba el mínimo de 2026 y no recibe aumento queda, en 2027, por debajo del mínimo**, así que
la cuota obrera del IMSS la absorbe el patrón completa (Art. 36 LSS). Con la cifra vieja
sembrada se le seguiría descontando. Se falsificó dos veces —un dedo cambiado en la migración
y el motor quedándose con el mínimo de 2026— y la prueba cayó las dos veces.

### 3. De paso: el precio que se había quedado escondido

Abriendo `index.html` por el favicon aparecieron, en los datos estructurados de Schema.org,
cuatro planes que ya no existen: Esencial $399, Pyme $699, Empresarial $1,399 y un pago por
timbre de $4.99. El barrido de la mañana no los encontró porque buscaba las cifras viejas
($750, $500) y ahí los números son otros. **Eso es lo que Google lee** para mostrar el precio
en el resultado de búsqueda. Sustituidos por un solo `Offer` con la tarifa real, comprobando
que el bloque sigue siendo JSON válido. Documentado en `ERRORES_Y_SOLUCIONES.md` #104.

775 pruebas, 47 suites, todas pasan. `tsc` limpio en los dos lados. Verificado en el
navegador: la marca en la barra de la landing, en registro y en login, y el favicon vectorial
servido con HTTP 200.

---

## 2026-12-08 · noche (almacén) — Fijar el mínimo y el máximo deja de pedir permiso de mover inventario

El usuario reportó que no encontraba dónde capturar el mínimo y el máximo de un producto:
ni en Existencias ni en la ficha del producto. **El campo sí existía.** Lo que pasaba es que
su usuario es rol **USER** y la columna **Acciones** de Existencias le salía **vacía** — ni
botón, ni guion, ni explicación. Un USER trae de base `inventory:view`, `reports:view` y
`pos:sell`; el botón de límites pedía `inventory:adjust`, y toda la celda estaba envuelta en
`{(puedeAjustar || puedeTraspasar) && …}`.

**Y debajo había un error de diseño.** `inventory:adjust` se llama «Autorizar ajustes de
inventario»: es la llave de **mover existencias**. Fijar un mínimo no mueve una sola pieza —
dice cuánto conviene tener. Atarlos obligaba a elegir entre dejar al usuario sin capturar un
número, o darle de paso el poder de hacer entradas y salidas. Preguntado qué prefería, el
usuario eligió que **lo traiga quien puede editar productos**: el mínimo es parte de la ficha.

Tres piezas:

1. **`requireAnyCapability([...])`**, middleware nuevo: pasa con CUALQUIERA de las
   capacidades de la lista, resolviendo con **una sola consulta** (pide el conjunto efectivo
   y lo cruza, en vez de preguntar llave por llave en cada petición protegida).
2. `PUT /inventory/stock-limits` acepta **`inventory:adjust` o `producto:manage`**. Lo traen
   los grupos VENTAS, ALMACEN y COMPRAS. **No cambió** `POST /inventory/adjust`: mover
   existencias sigue pidiendo sólo `inventory:adjust`.
3. La pantalla pregunta **lo mismo** que el servidor —antes el botón se dibujaba con el
   permiso de *traspasos*, que no tiene nada que ver, y al guardar salía 403— y, cuando no
   hay ningún botón, **dibuja un guion** con el motivo en el título en lugar de dejar la
   celda muda.

Probado de las dos formas: estructural (dónde está puesta la puerta) y de comportamiento
(que ABRA con una sola llave y CIERRE con ninguna, con 403 y no 500, y 401 sin sesión).
Falsificado dos veces — `.some()` por `.every()` en el guardia, y el endpoint volviendo a
pedir sólo ajustes —: cayeron las aserciones que debían caer. Documentado en
`ERRORES_Y_SOLUCIONES.md` #105.

**Lo que NO se tocó, y conviene saber:** el mínimo y el máximo siguen siendo **por almacén**
(`warehouse_stock`), no del producto. El «Mínimo» del Excel de la plantilla de productos
escribe otro campo —`products.stock_minimum`— que sólo pinta de ámbar la columna Existencia
en la lista de Productos: no mueve el semáforo, ni Faltantes, ni la sugerencia de compra.
Y un producto que nunca ha tenido movimiento en un almacén no tiene renglón ahí, así que no
aparece en Existencias y no hay dónde ponerle el límite. Las dos cosas quedaron anotadas en
`docs/PENDIENTES.md`.

793 pruebas en 49 suites, todas pasan. `tsc` limpio en los dos lados.

---

## 2026-12-08 · noche (contabilidad) — El XML del proveedor se baja de un clic

**Contexto.** En **Contabilidad → CFDI (XML del SAT) → Recibidos** se veía el comprobante
en pantalla (el folio abre su representación) y se veía su póliza (doble clic), pero el
**archivo** no salía de ahí. Para mandarle el XML de un proveedor al contador, cargarlo en
otro sistema o guardarlo en un expediente, no había por dónde: sólo existía el ZIP del mes
completo, y vive en otro módulo. El usuario señaló dos lugares posibles en la tabla; se
eligió **el extremo derecho**, que es donde la columna de acciones se busca por costumbre y
donde no parte la lectura Total → Estatus → CC.

**Lo que se hizo.**

1. **Ruta nueva**, `GET /sat-descarga/comprobantes/:id/xml`. Entrega el XML **byte por
   byte** como llegó: el sello del SAT cubre esos bytes, y cualquier reacomodo —reindentar,
   reordenar, un `trim()` de más— deja un archivo que se ve igual pero ya no comprueba
   nada. La lógica vive en el servicio (`xmlParaDescarga`), la ruta es delgada.

2. **Cuando no hay XML, se dice CUÁL de las dos cosas pasa.** De muchos recibidos el SAT
   entrega nada más la ficha de metadatos y el archivo nunca llegó a la bóveda. Eso devuelve
   404 explicándolo, y en la tabla sale un **guión con el motivo**, no una celda muda. Armar
   un XML con los metadatos sería entregar un documento que no existe.

3. **El nombre del archivo lleva folio Y UUID** (`F-151_<uuid>.xml`). Dos proveedores mandan
   su «F-151» el mismo mes; con el folio solo, uno pisaría al otro en la carpeta de descargas
   sin avisar. Serie y folio los escribe el emisor, así que pasan por un saneador —ahora
   compartido con el ZIP del respaldo, `nombreSeguroDeArchivo`— que deja sólo lo que un
   nombre de archivo admite: unas comillas ahí cierran el `filename=` del header y un salto
   de línea lo parte en dos.

4. **La columna es opcional y nace apagada** (`conDescargaXml`). `TablaComprobantesSat` se
   reusa como **lista de trabajo** en Pólizas —ahí se escoge qué contabilizar— y como
   **consulta** en esta pantalla. Bajar el archivo es cosa de la consulta; en la lista de
   trabajo sería un botón de más en cada renglón. Hoy la enciende una sola pantalla, y sólo
   en recibidos: del emitido el XML ya sale de la factura, con su PDF.

**Cómo se probó.** 21 pruebas de lógica y cableado + 6 que **levantan un Express de verdad
en un puerto libre y piden la ruta con `fetch`**: que el cuerpo sean los bytes del XML, que
el `Content-Disposition` diga `attachment` (sin eso el XML se abre EN la pestaña y saca al
usuario de donde estaba), que `/comprobantes/:id` no se coma `/comprobantes/:id/xml`, y que
un folio con comillas no rompa el header. Falsificado cuatro veces —quitando el filtro de
`company_id`, debilitando el saneador, encendiendo la columna en Pólizas y cambiando
`attachment` por `inline`—: en las cuatro cayeron exactamente las aserciones que debían caer.
El `SELECT` se verificó con `EXPLAIN` contra `gdmnexo_dev`.

**Lo que NO se hizo.** No hay botón de «bájame el mes completo» en esta pantalla; el motor
existe (`/sat-descarga/respaldo.zip`) pero su único botón está en el módulo *XML del SAT*.
Anotado en `docs/PENDIENTES.md`.

820 pruebas en 51 suites, todas pasan. `tsc` limpio en los dos lados y el frontend compila.

---

## 2026-12-08 · noche (contabilidad) — El ZIP del periodo, y el respaldo deja de leer todo el histórico

Cierre de lo anterior: bajar los XML de un mes eran tantos clics como comprobantes.

**El botón.** «ZIP del mes» (o «del año», según el combo) junto a «Verificar cancelados»,
colgado del **mismo interruptor** que la columna por renglón (`conDescargaXml`), así que
aparece exactamente en la misma pantalla y en ninguna otra. Llama al motor que ya existía,
`GET /sat-descarga/respaldo.zip`, que arma el .zip en streaming con su `MANIFIESTO.json`.

**Lo que el botón NO promete, y por qué está escrito.** El respaldo va por **periodo y
dirección**: se lleva todo lo que tenga XML, sin mirar la pestaña de tipo, los chips de
fuente ni el buscador, e **incluye los complementos de pago**, que esa tabla ni lista. Por
eso dice «del mes» y no «de lo que veo»: prometer los 4 de la pantalla y entregar 7 archivos
es peor que no tener botón. Queda dicho en el título del botón y en la nota al pie.

**Y de paso, el motor dejó de recorrer el histórico.** El periodo se filtraba con
`EXTRACT(YEAR FROM fecha_emision) = $n`, que **no es aprovechable por el índice**: el
`EXPLAIN` mostraba la empresa como `Index Cond` y el año y el mes como `Filter`, o sea que
bajar un mes recorría todos los CFDI de la empresa desde que existe. Eso se aguantaba
cuando el ZIP vivía sólo en la pantalla de respaldos; con botón en la de consulta, se paga
en cada clic. Ahora el recorte es un **rango** (`fecha_emision >= X AND < Y`) y el `EXPLAIN`
mete las dos columnas en el `Index Cond`.

Dos cuidados en ese cambio: `fecha_emision` es **timestamp SIN zona** —fecha fiscal, hora de
pared—, así que los límites se arman como texto `'AAAA-MM-DD'` y **no** con `toISOString()`,
que los pasaría a UTC y correría el corte del mes. Y un **mes suelto sin año** —«todos los
diciembres», que el endpoint viejo aceptaba— no es un rango: ese caso se queda con
`EXTRACT`, para no cambiarle el significado a un llamado que ya existía.

**Probado por HTTP**, con el Express real: que no quede `EXTRACT(YEAR`, que **diciembre
cierre en enero del año siguiente** (el borde donde todo rango escrito de prisa produce un
`2026-13-01`), que enero lleve el cero adelante, que sin mes el rango sea el año, que el mes
suelto siga por `EXTRACT` y que el ZIP no se lleve lo que sólo tiene metadatos. Falsificado
quitando el salto de año: cayó la prueba de diciembre con `2026-13-01` a la vista.

828 pruebas en 51 suites, todas pasan. `tsc` limpio en los dos lados y el frontend compila.

---

## 2026-12-08 · noche (tesorería) — Una chequera de Banorte se leía como tarjeta de crédito, por culpa del membrete

El usuario subió el estado de cuenta de un cliente y el sistema contestó «Tarjeta Banorte»,
**0 movimientos**, «NO cuadra». Es una **cuenta de cheques**, y el PDF tenía dentro 210
movimientos perfectamente legibles.

**La causa.** La pregunta «¿esto es una tarjeta?» la estaba contestando
`detectarEmisorTarjeta()`, que **no sirve para eso**: lo que esa función busca son marcas de
**identidad del banco** —el RFC `BNO951005`, la razón social `MERCANTIL DEL NORTE`, el correo
`une@banorte.com`—, y eso es el **membrete**, que viene impreso en todas las páginas de
**cualquier** documento de Banorte: tarjeta, chequera o carta. Pedírselo era preguntar
«¿este papel es de Banorte?» y entender «sí, es una tarjeta». Verificado contra el PDF real:
**12** aciertos de membrete, **cero** marcas de tarjeta.

**El arreglo.** Una función aparte, `esEstadoDeTarjeta()`, que decide por el **producto** y no
por el banco, con dos reglas:

1. Marcas que **sólo** salen en una tarjeta —pago mínimo, adeudo del periodo, límite de
   crédito, fecha límite de pago, «para no generar intereses»— y sólo en la **cabecera**
   (4,000 caracteres): el **cuerpo** de una chequera trae «pago tarjeta de crédito» como
   descripción de movimiento, que es exactamente la trampa.
2. Marcas que **nunca** salen en una tarjeta y mandan sobre lo anterior: **GAT** (Ganancia
   Anual Total) se publica sólo en productos de **depósito** —una tarjeta publica CAT—,
   además de «ganancia anual total» y «cuenta de cheques». En este PDF: **4 veces GAT**.

**Probado en el archivo del cliente**: 210 movimientos, `cuadra: true`, del saldo inicial
impreso \$1,262.58 al final \$176,652.86. La diferencia aparente con el «Total de retiros
\$527,833.78» de la carátula no es un error: Banorte parte las salidas en cuatro renglones
que suman exactamente lo que el extractor lee.

**Y una prueba que llevaba meses en verde tapando esto.** `extractor-stripe.test.ts` cubría
este mismo texto, pero afirmaba en **negativo** (`expect(banco).not.toBe('Stripe')`): pasaba
igual aunque el extractor devolviera «Tarjeta Banorte» y cero movimientos. Quedó en
afirmaciones positivas. Lección registrada como **ERRORES #106**.

Fixtures **inventados** (nombres y números que no existen) que reproducen la **forma** del
documento, no su contenido: el estado de cuenta de un cliente no entra al repositorio.

10 pruebas nuevas. Falsificado devolviendo la decisión al emisor: cayeron 7.

---

## 2026-12-08 · noche (tipos de cambio) — El token de Banxico se captura en la pantalla; se acabó entrar a Render

**El problema, en una frase:** el interruptor del tipo de cambio vivía en un panel de
infraestructura, y la persona que descubre que está apagado no tiene la llave de ese panel.

`BANXICO_TOKEN` era variable de entorno de Render. Sin ella **no hay actualización
automática** —Banxico es la única fuente configurada— y el reloj de las 05:30 se salta solo.
Para encenderlo hacía falta: entrar a Render → Environment → escribir la variable → esperar
el reinicio del servicio. El token del SIE, en cambio, es **gratuito** y lo saca cualquiera
del portal de Banxico en dos minutos. Lo que faltaba no era la credencial: era **un lugar
donde pegarla**.

**Ahora se captura donde se descubre que falta.** En **Facturas → Tipos de cambio** —la misma
pantalla cuya Bitácora delata el problema— hay un aviso ámbar con un campo. Se pega el token,
se **prueba contra Banxico de verdad** (una consulta a la serie del FIX) y, sólo si Banxico lo
acepta, se guarda **cifrado** en la base. Entra en la corrida siguiente, **sin reiniciar
nada**. Cuando ya hay token, el aviso se encoge a un renglón que dice de dónde sale y sus
últimos 4, con un «Cambiar».

**Decisiones que vale la pena dejar escritas:**

- **La bóveda que ya existía** (`cifrar`/`descifrar` con `SAT_VAULT_KEY`, la misma que
  protege la e.firma y la llave de SatGo). No se inventó un segundo esquema de cifrado para
  una tercera credencial. Si esa variable faltara, la pantalla lo dice **en rojo y no deja
  guardar**: guardar un token en claro sería peor que no guardarlo.
- **No hay puerta de salida.** Ninguna ruta devuelve el token, ni cifrado. Se puede saber si
  hay, de dónde sale y sus últimos 4 —para reconocer cuál se guardó— y nada más.
- **Se prueba ANTES de escribir.** Un token malo que pise al que ya servía rompería el tipo
  de cambio de mañana, y nadie se enteraría hasta las 05:30. Si Banxico lo rechaza: 400 y la
  base intacta. Comprobado contra el servicio real: con un token inventado, Banxico contesta
  **400** (no 401), así que ese código también se traduce a «lo rechazó» en vez de dejar un
  «HTTP 400» que manda a buscar un problema de red que no existe.
- **La variable de entorno sigue sirviendo.** El orden es **base primero, entorno después**:
  un despliegue que ya la tenía puesta no se entera del cambio, y quien capture el token
  desde la pantalla puede además **corregir uno viejo** sin tocar Render.
- **El reloj ahora se registra SIEMPRE.** Antes, si al arrancar faltaba el token, el cron se
  salía sin programar nada —y con eso, capturarlo más tarde no habría servido de nada: no
  quedaba nada corriendo que fuera a usarlo—. Esto era el verdadero candado.
- **Y tres lugares más que seguían leyendo la variable a secas**, encontrados al revisar: el
  **repaso de las 06:30**, el **tablero de conectores** del super admin y el **mensaje de
  error del INPC**. Cualquiera de los tres habría dicho «falta el token» con el token ya
  puesto. Hay una prueba que **recorre el código** y falla si alguien vuelve a escribir
  `process.env.BANXICO_TOKEN` fuera del resolvedor: es la regresión que desharía todo esto
  sin que nadie lo note.

El mensaje de la Bitácora también cambió: ya no dice «BANXICO_TOKEN no configurado» —el
nombre de una variable de servidor no le dice nada a quien lo lee— sino «falta el token de
Banxico (se captura en Facturas → Tipos de cambio)».

Migración `2026-12-08c_banxico_token_en_base.sql`: `banxico_config`, una sola fila
(`CHECK (id = 1)`), token cifrado, cola en claro. `EXPLAIN` sobre la base local: `Index Cond`
por llave primaria; el upsert actualiza la fila 1 y la guarda rechaza una segunda.

38 pruebas nuevas. Falsificaciones: invertir el orden base/entorno (cayó 1), devolver el
token en el estado (cayó 1), guardarlo en claro sin bóveda (cayó 1), no limpiar el cache al
guardar (cayó 1), quitar el permiso de administrador (cayeron 3), guardar antes de probar
(cayó 1) y volver a leer la variable de entorno fuera del resolvedor (cayó 1).

878 pruebas en 54 suites, todas pasan. `tsc` limpio en los dos lados. Verificado en la
pantalla: aviso ámbar sin token, renglón discreto con token, y el arranque del backend
escribiendo «el reloj queda programado pero cada corrida saldrá OMITIDA» en vez de no
programar nada.

---

## 2026-12-08 · noche (conciliación) — Lo que se hace con VARIOS movimientos sube al renglón de la cuenta contable

**El síntoma, dicho por el usuario:** «al hacer una multi selección de la parte izquierda, sólo
puedo cancelar un movimiento aunque estén todos seleccionados».

**Y tenía razón a medias, que es lo peor.** El panel derecho contabiliza UN movimiento —es su
trabajo: enseñar el match del XML de ese renglón—, y ahí están «Cuenta directa» y «Proveedor
(cancelar pasivo)». Lo de varios **ya existía** («Facturas (pago)», que abre el mismo panel de
facturas con la suma de lo seleccionado, IVA acreditable incluido), pero vivía **dentro de la
cabecera del panel izquierdo** y **sólo aparecía después de marcar casillas**. Quien no sabía que
podía marcar varias no se enteraba nunca: se iba al panel derecho y cancelaba de una en una.

**Los botones suben al renglón de la cuenta contable**, arriba de los dos paneles y con espacio
de sobra. Se ven **antes** de marcar nada, apagados y con el texto «Marca movimientos a la
izquierda y contabilízalos en bloque:», que es como se descubre que la pantalla sabe hacerlo.
En la cabecera izquierda queda sólo el contador y un «— las acciones están arriba ↑».

**Y se llaman como el usuario los llama.** «Facturas (pago)» → **«Cancelar proveedores»**;
«Facturas (cobro)» → **«Cobrar a clientes»**. El botón no servía de nada si nadie lo reconocía.

**Lo único de verdad nuevo: «Cuenta directa» en bloque.** Nueve comisiones de $3.00 y sus nueve
IVA de $0.48 eran dieciocho veces el mismo gesto. Ahora se eligen, se elige la cuenta una vez y
quedan **una póliza por movimiento** —no una sola; para eso está «Póliza del remanente»— porque
el auxiliar de la 102 necesita un renglón por movimiento para que la conciliación del mes que
viene empate. Es el mismo asiento del panel derecho, repetido: no hay una segunda manera de
armar ese cargo/abono, y el backend no se tocó.

**La trampa que sí se cuidó.** «Seleccionar todos» arrastra también los movimientos que el
sugeridor ya casó con un CFDI, y mandarlos a una cuenta genérica tira el enlace con el XML y la
subcuenta del tercero, sin avisar. Salen **apartados** —en ámbar, con su etiqueta «XML casado»—,
fuera de la cuenta por omisión, y con una casilla para incluirlos a propósito. El título y el
botón dicen cuántos van de verdad.

**Probado en el navegador contra la base local**, con una cuenta de prueba desechable (seis
movimientos como los del estado real del usuario: tres transferencias de $3.00 y tres IVA de
$0.48). Los seis quedaron contabilizados contra 602.74 en **seis pólizas cuadradas**
—cargo 602.74 / abono 102.01—, el auxiliar mostró 6 de 6 empatados, y «Borrar conciliación» las
liberó todas. También se comprobó el apartado de los casados: con dos marcados con UUID, el
modal dijo «4 movimiento(s)» y $4.44, y al palomear la casilla volvió a 6 y $10.44. Los datos de
prueba se borraron de la base al terminar.

103 pruebas de tesorería, todas pasan. `tsc` limpio en los dos lados.

---

## 2026-12-08 · noche (tesorería) — El PDF escaneado se lee con OCR desde la pantalla, no desde Render

Un estado de cuenta de Banorte llegó escaneado —una foto, sin texto adentro— y la pantalla
contestó: «Activa el OCR en el servidor (ENABLE_OCR)». Es **el error #107 otra vez**: el
interruptor está donde la persona que tiene el problema no puede llegar. La contadora con el PDF
en la mano no entra al tablero de Render, y el que entra no está mirando esa pantalla.

**Ahora el permiso se da por carga, no por variable de entorno.** El aviso trae un botón
«Leerlo con OCR» que corre el reconocimiento en ESA subida. No se prendió por omisión a
propósito: el OCR corre dentro de la petición, tarda segundos por página y come memoria; en una
instancia `starter` prenderlo para todo el mundo se paga en cuelgues de los demás. Pedirlo
explícitamente, cuando hace falta, cuesta un clic y no le cambia el servidor a nadie.
`ENABLE_OCR` sigue sirviendo para quien lo quiera siempre encendido.

**Tres defectos que aparecieron al probarlo de verdad**, con un PDF escaneado armado con datos
inventados:

1. **tesseract escribía sus diccionarios en `backend/`.** Aparecieron `eng.traineddata` y
   `spa.traineddata`, 8 MB sueltos, a un `git add .` de entrar al repositorio. Ahora van a
   `os.tmpdir()` (`OCR_CACHE_DIR` si se quiere otra), y `*.traineddata` está en los dos
   `.gitignore`.
2. **El tope de páginas recortaba en silencio.** `Math.min(páginas, TOPE)` dejaba fuera el resto
   sin decirlo: el aviso hablaba de «8 páginas reconocidas» y nadie sabía que el estado tenía
   15. Ahora se cuentan las dos cosas y el mensaje dice **cuántas faltan** y que lo cargado está
   incompleto.
3. **Un `catch` vacío disfrazaba una falla de otra.** Si el OCR se quedaba sin memoria, el
   mensaje era idéntico al de «OCR apagado». Ahora el error real se enseña: *«El OCR falló:
   WASM memory allocation failed»*.

Y el aviso dice lo que hay que decir: **revisa las cifras**. Un OCR no es una lectura fiel y el
saldo del estado es el único juez.

14 pruebas nuevas (`ocr-estado.test.ts`). Commit `1e04f75`.

---

## 2026-12-08 · noche (contabilidad) — La cédula de Retenciones declara su regla: nace del XML, siempre

En Cédulas fiscales hay un selector **Origen** (CFDI / Contabilidad) que manda en ISR, IVA y
Plataformas. En la pestaña de **Retenciones** se veía igual… y no hacía nada: el backend lo
ignoraba. Un control que no obedece es peor que no tenerlo, porque quien lo mueve cree que
cambió algo.

**La regla, ahora escrita donde se puede leer.** Esta cédula es un papel **por RFC y por
concepto**, y la contabilidad no guarda eso: guarda el saldo de la cuenta de retenciones, sin
tercero y sin concepto. Por eso sale siempre de los XML. Si falta un XML, falta el renglón —y
eso también se dice.

No quedó sólo en un comentario del código: el backend devuelve `origen: 'cfdi'`,
`origenFijo: true` y el texto de la regla, así que la pantalla, el PDF y el Excel dicen lo
mismo. El selector muestra **«XML (fijo)»** y esconde el botón de Contabilidad mientras esa
pestaña está abierta.

Commit `f449350`.

---

## 2026-12-08 · noche (conciliación) — Traspasos entre bancos, con las dos puntas amarradas

El mismo dinero aparece **dos veces**: sale del banco A y entra al banco B, y cada estado de
cuenta trae su renglón. No hay CFDI —nadie se factura a sí mismo—, así que los dos se quedaban
en «Otro».

Se resolvía con «Cuenta directa» contra la 102 del otro banco en **una** punta, confiando en que
la otra se cotejara sola. Funcionaba, pero dependía de que la persona supiera el truco, y si
contabilizaba las dos **se duplicaba sin que nada avisara**: el candado anti-duplicado del motor
es por `cfdi_uuid`, y un traspaso no tiene UUID. Quedaban dos pólizas iguales y los dos bancos
movidos el doble.

**Ahora hay un modo «Traspaso entre mis bancos»** en el panel derecho, en las dos direcciones
—un traspaso se ve como retiro en el que entrega y como depósito en el que recibe—. Se elige la
otra cuenta (de las cuentas de bancos, no una cuenta contable suelta) y el motor hace **una
póliza**: cargo a quien recibe, abono a quien entrega. La tarjeta de crédito propia es destino
válido: pagarla es un traspaso y el asiento es el mismo.

**Las tres salidas, todas dichas en voz alta:**

1. **Hay punta espejo libre** —misma cantidad, lado contrario, fecha dentro de ±5 días
   (`TRASPASO_DIAS_ESPEJO`)—: queda **conciliada** contra la línea que esta misma póliza dejó en
   esa 102, y su línea se aparta. Así ya no se puede asentar dos veces.
2. **La espejo ya está contabilizada:** se **niega**, nombrando la póliza con la que chocaría, y
   no asienta ni toca nada.
3. **No hay espejo** porque ese estado de cuenta aún no se sube: la póliza se crea igual —es lo
   que ya pasaba y lo que el usuario espera— pero se avisa, con el «NO la contabilices otra vez»
   por delante.

Deshacer ya funcionaba solo: la punta espejo comparte `poliza_id`, así que descontabilizar
suelta las dos.

19 pruebas nuevas, falsificadas apagando el candado anti-duplicado: caen 2. Commit `4375a9c`.

---

## 2026-12-08 · noche (nómina) — El lote de prueba del SUA, con botón

El formato está probado en frío —40 pruebas medidas contra el export real del propio SUA—, pero
lo que **nadie ha hecho** es meter un lote y ver qué contesta. Esa corrida sólo la puede hacer el
usuario, porque el SUA vive en su máquina.

El generador ya existía, y ahí estaba el problema: era un script de línea de comandos dentro de
`backend`. Pedía repositorio clonado, node y una terminal abierta —justo lo que la persona con
el SUA enfrente no tiene a la mano—. Es el mismo patrón del #107, con el agravante de que aquí
el que tiene que probar era el único que no podía.

**Ahora en Nómina → SUA hay un botón «Lote de prueba»** que baja un ZIP con los nueve archivos y
un `00-LEEME.txt`. Sólo pide el **registro patronal**, que es lo único que no se puede inventar:
tiene que ser uno que el SUA conozca. Los tres trabajadores (apellido **ZZPRUEBA**), sus NSS con
dígito verificador válido y el escenario completo los arma el motor.

El ZIP trae las 3 altas (una con crédito INFONAVIT en el propio alta), los movimientos
—modificación de salario, ausentismo, incapacidad, baja y reingreso—, los cuatro movimientos de
crédito, y **cuatro archivos `9x-` con casos que el SUA debe rechazar**, cada uno aparte porque
el SUA tira el lote completo. Si alguno entra, es hallazgo.

El escenario se movió al servicio `sua-lote-prueba.service` y el script ahora lo llama: un solo
escenario, no dos que se desincronicen. Todo en **latin1**, porque el SUA lee ASCII extendido y
en UTF-8 cada acento mete dos bytes y recorre un formato de ancho fijo.

La advertencia va **antes** del botón: importar esto escribe de verdad en la base del SUA y
cambia la liquidación del mes. El LEEME trae las dos maneras de dejarlo como estaba.

20 pruebas nuevas del escenario. Commit `336348f`.

---

## 2026-12-08 · noche (venta rápida) — Pantalla para ponerle la clave del SAT a los VR-n

Lo que el mostrador captura al vuelo nace con la clave genérica **01010101** —«no existe en el
catálogo»— porque quien vende no siempre sabe cuál va, y frenar la venta para buscarla era peor.
Pero el pendiente quedaba sin dueño, y 01010101 es justo la clave que el SAT mira con lupa.

**Almacén → Claves del SAT** los lista, con las pendientes primero y el buscador del catálogo
(52,513 claves) en el renglón.

**Lo que esta pantalla dice y ninguna otra:** si ese producto ya salió en una factura y si esa
factura **ya se timbró**. Cambia lo que se puede hacer: nunca facturado → se le pone la clave y
ahí muere; facturado sin timbrar → todavía se corrige; **ya timbrado** → el renglón del CFDI
guarda su propia clave, así que cambiar el producto **no** arregla lo timbrado, y la pantalla lo
dice en vez de dejar creer que se compuso algo.

**El candado de gemelos.** `updateProduct` valida la clave contra el catálogo del SAT pero **no
revisa duplicados**: ese candado sólo existía en el alta. Al cambiar la genérica por la buena, el
producto del mostrador puede volverse gemelo de uno del catálogo —misma clave, mismo nombre— y
dejar los dos **parte las existencias en dos**. Ahora se revisa antes, con el nombre nuevo, y si
hay gemelo se para y se dice con qué SKU está. No fusiona: fusionar mueve existencias, costos e
historial.

El marcador `es_venta_rapida` **no se borra** al poner la clave: no es un pendiente, es historia
—dice que nació en el mostrador y por eso no tiene renglón de existencias—.

De paso, el `SATPicker` salió de `Products.tsx` a `components/SATPicker` (la segunda pantalla que
lo necesitaba iba a copiar cien líneas), y entraron dos índices que faltaban:
`invoice_items(product_id)` y `pos_sale_items(product_id)` —sólo había índice por documento, así
que «dónde se usó este producto» recorría entera la tabla que más crece del sistema—.

20 pruebas nuevas, falsificadas apagando el candado: caen 3. Probado en pantalla contra la base
de desarrollo; los datos de prueba se borraron al terminar. Commit `049c39a`.

---

## 2026-12-08 · noche (tesorería) — El PDF del banco con contraseña se abre con la contraseña, no reimprimiéndolo

**Contexto.** Un estado de cuenta real de Banorte Enlace Negocios seguía sin
cargarse. La pantalla decía «está escaneado», el OCR tardaba veinte segundos y
el resultado **no cuadraba por 931.25**. Al abrir el archivo, su propia ficha
confesaba el origen: `Producer: Microsoft: Print To PDF`, cinco páginas, **cero
caracteres de texto**.

**Lo que estaba pasando.** Banorte manda el estado protegido con contraseña, y
`pdf-parse` —que arrastra un pdf.js de 2018— no sabe descifrar. Como el archivo
no abría, la costumbre era quitarle la protección **reimprimiéndolo** con una
«impresora digital». Eso no desprotege: convierte el documento en fotos. Se
tiraba la única fuente exacta que había y después se pagaba un OCR para adivinar
lo que ya estaba escrito.

**Decisión.** Que NEXO pida la clave. Tres lecturas, de más fiel a más cara:
`pdf-parse` (sin tocar: los extractores de cada banco están afinados contra él),
**PDFium con la contraseña** —ya estaba en el proyecto, el OCR lo usa para
dibujar páginas— y el OCR como último recurso. Si el PDF viene cifrado, la
respuesta trae `requiereClave` y la pantalla pide la clave ahí mismo, avisando
que **no se guarda**. La capa de PDFium además rescata los PDF modernos que ese
pdf.js viejo rechaza con «bad XRef entry», que hasta hoy se reportaban como
escaneados.

**El 931.25.** Era otro defecto, debajo. Tesseract leía la **O de NOV como un
cero** en algunos renglones; «03-N0V-26» deja de parecer una fecha, el renglón
deja de ser el principio de un movimiento y se pega como descripción del
anterior. Se perdían un depósito de 30,000.00 y un cargo de 931.25.
`repararFechasOcr` deshace esa confusión **sólo dentro del mes de algo que ya
tiene forma de fecha**, y sólo si resulta un mes real: un 0 en un importe, en una
referencia o en una CLABE no se toca. El mismo PDF pasa de 5 movimientos y «NO
CUADRA» a **7 movimientos y saldo final 2,161.09**, el que declara el documento.

**Dos cosas más que salieron de paso.** El bucle del OCR nunca cerraba las
páginas de PDFium, que quedan cargadas hasta que alguien las cierra: doce hojas
eran doce mapas de bits vivos a la vez. Y cuando el proceso moría, la respuesta
no era nuestro JSON, así que la pantalla caía en un «No se pudo procesar» genérico
**y borraba el panel del OCR**, dejando a la persona sin mensaje y sin botón para
reintentar. Ahora el ofrecimiento se queda en pie y el mensaje dice qué pasó.

**Consecuencia.** El camino bueno es subir el archivo **original** del banco. La
contraseña viaja en `clavePdf` (no en `clave`: la lista de tachado de la bitácora
compara por subcadena y habría tachado `clave_sat` en toda la facturación), se
usa y se tira. Probado de punta a punta contra el estado real y contra un PDF
cifrado de prueba: sin clave pide clave, con clave equivocada lo dice, con la
buena lee el texto exacto y cuadra. Errores #112, #113 y #114.

---

## 2026-12-09 (tesorería / contabilidad) — Un retiro del banco que va contra varias cuentas ya se asienta desde la conciliación

El usuario señaló un retiro de su estado de cuenta: **«PAGO DE IMPUESTOS FOLIO:
311070», $14,571.00**. Por dentro no es un pago: son el ISR retenido, el IVA y
las cuotas del mes, tres cargos distintos que salieron en una sola transferencia.

**Lo que había.** «Cuenta directa» manda el **total a UNA cuenta** y nada más.
Para ese retiro no alcanzaba: o se mentía (todo a Retención de ISR) o se salía
de la pantalla, se capturaba la póliza a mano en el libro diario y se volvía a
conciliar después. El usuario lo dijo señalando el hueco junto al botón:
*«en amarillo te señalo un espacio … igual puedes traer de frente la póliza con
la fecha de tipo diario, y el abono al banco y terminamos los cargos con las
cuentas que involucra»*. Eso es exactamente lo que se hizo.

**Lo que hay ahora.** Una pestaña más en el detalle del movimiento, **«Varias
cuentas»**, que abre la póliza de frente dentro del mismo panel:

* la **fecha** viene del movimiento y el **tipo es Diario**, visible;
* el **renglón del banco ya está puesto** por el importe del estado de cuenta,
  del lado que toca —retiro abona, depósito carga, invertido en tarjeta— y
  **no se puede tocar**: es el dato que el banco ya dio;
* debajo se escriben los cargos, uno por cuenta, con su propio concepto;
* cada renglón nuevo nace con **lo que falta por cuadrar**, así que el caso de
  dos renglones se resuelve sin calcular nada;
* el pie dice **«La póliza cuadra»** o **«Faltan $X por cuadrar (de abono)»**, y
  el botón **no se habilita** hasta que cuadra y toda cuenta está elegida.

**El editor no se escribió dos veces.** Ya existía uno igual dentro del modal de
«Póliza del remanente». Se **extrajo** a `EditorPolizaBanco` y los dos lo usan;
el modal quedó como una envoltura. Si mañana cambia la forma de capturar una
póliza, cambia en un solo lugar.

**Del lado del servidor.** `contabilizarDesglose` en
`conciliacion-contable.service.ts`. Pone **él** el renglón del banco (no lo
acepta del navegador), rechaza renglón sin cuenta, en cero, con cargo y abono a
la vez, o **apuntando a la misma cuenta del banco** —ése cuadraría la póliza sin
mover nada—, y si no cuadra **dice la cifra y el lado que falta** en vez de
dejar que el trigger de Postgres conteste con su mensaje. La póliza sale
**DIARIO** y conserva `origen_uuid = BANCO:<movimiento>`: **sigue siendo una
póliza por movimiento**, así que «Deshacer» y el candado anti-duplicado siguen
funcionando igual que siempre.

20 pruebas nuevas (`conciliacion-desglose.test.ts`), falsificadas sabotéandolas:
invertir el lado del banco tumba 12, quitar el cuadre o la guarda de la cuenta
del banco tumban la suya. **60 suites, 990 pruebas**, `tsc` limpio en los dos
lados. Verificado en el navegador contra la base de desarrollo con el caso real:
póliza de Diario del 04/11/2026, abono a 102.01 por $14,571.00 contra cargos de
$4,421.74 (216.02), $8,149.26 (209.01) y $2,000.00 (216.01). Datos de prueba
borrados.

---

## 2026-12-09 (reportes) — El logotipo de la empresa, arriba a la derecha de TODO reporte

El usuario lo pidió en una línea: «*en todos los reportes que generemos, en la
parte superior derecha coloca el logo de la empresa, y en la parte de abajo lo
de documento emitido por gdm nexo … que la empresa que tenga logo, lo aplique a
sus reportes*». Es la papelería de toda la vida: **arriba va el cliente, abajo
va la casa**. Aparte de las facturas, que no se tocan.

### Lo que había

La esquina superior derecha la ocupaba **GDM NEXO**: su membrete en la primera
hoja y su pie en las de continuación. El logotipo de la empresa sólo salía en
las facturas, la cotización y la remesa.

### Lo que hay ahora

* **Arriba a la derecha, el logotipo de la EMPRESA.** La que no subió logo no ve
  un hueco ni un sustituto: simplemente no hay membrete.
* **Abajo, en TODAS las hojas, «Documento emitido por GDM NEXO».** Antes decía
  «Reporte emitido» y alternaba arriba/abajo; ahora la marca de la casa tiene un
  solo sitio y es el mismo en todas las páginas.

Alcanza a **todos los Excel y PDF de reporte** del sistema —contabilidad,
nómina, tesorería, inventario, ventas, cobranza, checador y la tienda— porque
se hizo en los dos embudos por los que pasan casi todos: `reporteTablaPdf` y
`aBuffer`/`sellarNexo`. A cada reporte sólo hubo que pasarle **el ID de su
empresa**; de ahí en adelante el logo se trae, se comprime una vez por empresa
y se mide solo (`utils/logo-empresa.ts`).

### Lo que NO lo lleva, y por qué

* **Las facturas**, la nota de crédito y el complemento de pago: ya traen el
  logotipo en su propio diseño y su línea discreta al pie. El usuario las dejó
  fuera expresamente.
* **Las plantillas** de productos, empleados y catálogo de cuentas: se llenan y
  se vuelven a SUBIR, y un renglón de leyenda entraría al importador como un
  registro más.
* **El manifiesto del PAC y el documento de baja**: se firman o se presentan
  ante una autoridad.
* **Resumen de ventas, Facturas no pagadas y la Remesa de pago** llevan el logo
  **a la izquierda** y no a la derecha: esa esquina ya la ocupan los recuadros
  de totales y la fecha de pago, pegados al borde. Un membrete encima de una
  cifra no es un membrete.

### Dos defectos que salieron en el camino

**El logo que en Render nunca aparecía** (error #115). Ventas, cobranza e
inventario pedían el logo por `logo_path` —la ruta en disco— y en Render el
disco se rehace en cada despliegue: el archivo no está, la función devuelve
`null` sin quejarse y el reporte sale sin logo. Llevaba meses así. Ahora los
tres lo piden por ID, que lee la columna `companies.logo_data`. La función
vieja se **borró**: ya no tenía un solo llamador y dejarla era dejar la trampa.

**El membrete encima del título** (error #116). La primera versión ponía el
logo a media hoja, tapando «GRUPO HCGM», y **pasaba todas las pruebas**: el
JPEG iba dentro del PDF, el pie estaba en las dos páginas y el texto salía
completo —la imagen lo tapa, no lo borra—. Se vio renderizando la hoja a PNG y
**mirándola**. La causa: un solo `ancho` hacía dos trabajos. Ahora son dos
parámetros y hay una prueba que mide **dónde cae** la imagen en la hoja.

### Comprobación

29 pruebas nuevas entre `excel-nexo.test.ts` (reescrita) y `membrete-pdf.test.ts`,
falsificadas por sabotaje: invertir la orilla, quitar el tope de ancho, dejar el
pie sólo en la primera hoja o devolver el pie a su sitio viejo tumban la suya.
**61 suites, 1,012 pruebas**, `tsc` limpio en los dos lados. Verificado contra la
base de desarrollo con el logo real de GRUPO HCGM: PDF apaisado y vertical
mirados hoja por hoja, y el Excel del catálogo con el logo anclado en la última
columna del encabezado y la leyenda debajo de los datos.

---

## 09/12/2026 - El descuento vive en el renglon de la factura

**Contexto.** La factura no sabia descontar. Habia un `invoices.discount` que
restaba del total **sin bajar la base**, de modo que el IVA salia sobre el
precio sin descuento: el cliente pagaba menos y el SAT cobraba de mas. Y la
cotizacion, para expresar un descuento al convertirse en factura, **bajaba el
precio unitario**, con lo que el papel mentia sobre a cuanto se vendio.

**Decision.** El descuento es del RENGLON y se declara como tal, igual que lo
pide el Anexo 20:

    Importe = Cantidad x ValorUnitario      <- no lleva descuento
    Base    = Importe - Descuento           <- sobre esto va el impuesto
    Total   = SubTotal - Descuento + Traslados - Retenciones

Tres columnas nuevas en `invoice_items`: `discount` (el importe en pesos),
`discount_pct` (el por ciento, que es el que manda) y `discount_nivel` (de que
escalon se tomo, 1..5 o nada si se escribio a mano). `invoice_items.subtotal`
**sigue siendo bruto**, que es lo que el PAC coteja contra cantidad x precio.
`invoices.discount` deja de ser un dato suelto: ahora es la SUMA de los
renglones, al alta y al editar.

**La escalera es UNA, y es de la empresa.** Los cinco escalones salen de
`companies.precio_niveles_default` --la misma tabla que ya existia-- y se
editan en la pantalla nueva **Almacen -> Descuentos N1-N5**. Nace sin
descuento: el combo de cada renglon empieza en «Sin descuento» y el mismo
cliente puede llevar N3 en unas partidas y nada en otras. Con doble clic en la
celda se teclea un por ciento que no este en los cinco.

**Lo que se quito.** El panel de niveles por producto, el que se abria con
doble clic en la columna Mayoreo. Eran cinco por cientos por cada producto;
ahora son cinco para toda la casa.

**Lo que NO se toco, a peticion expresa.** El precio de mayoreo del mostrador.
`products.wholesale_price` se queda con sus datos, se sigue capturando en la
ficha del producto y la caja lo cobra al llegar a la cantidad de mayoreo,
igual que antes. `precios-nivel.service.ts` tampoco se borro: su
`recalcularTrasCambioDePrecio` es lo que mantiene ese importe en su sitio
cuando sube el precio de lista.

**Los seis formatos de factura enseñan el descuento.** «bandas» y «lineal» ya
tenian columna --vacia desde siempre, porque la columna de la base de datos no
existia-- y ademas se les puso el renglon en los totales; «farsystems» y
«gncys» lo escriben debajo de la descripcion; el formato propio de NEXO, en
ambos lados.

### Dos defectos que salieron en el camino

**El segundo escritor de XML** (error #117). `cfdi.service.ts` arma el XML por
su cuenta --es el que contesta `GET /cfdi/:id/xml`-- y no sabia del descuento:
declaraba `Base="1000.00"` con `Importe="144.00"`, una cuenta imposible que el
PAC rechaza. Se vio **leyendo el XML generado**, no en una prueba.

**El menos que se imprimia como comilla** (error #118). El renglon «Descuento»
de los totales usaba el menos matematico U+2212, que Helvetica no tiene: salia
`" $ 112.50`. Llevaba años ahi, invisible porque el descuento siempre valia
cero. Dos renglones mas abajo, en el mismo archivo, habia un comentario
advirtiendo exactamente de esto para las retenciones.

### Comprobacion

32 pruebas nuevas en `descuento-renglon.test.ts` y `pdf-glifos.test.ts`,
falsificadas por sabotaje: calcular el IVA sobre el importe sin descontar,
cotejar la guardia del PAC contra la base, declarar el importe ya descontado,
tomar el descuento del cuerpo de la peticion o devolver el menos bonito tumban
la suya. **63 suites, 1,044 pruebas**, `tsc` limpio en los dos lados.

Verificado contra `gdmnexo_dev` con una factura de tres renglones --uno con
N3, uno sin descuento y uno con 12.5% a mano--: importes 1,000 / 1,000 / 100,
descuentos 100 / 0 / 12.50, bases 900 / 1,000 / 87.50, IVA 144 / 160 / 14,
`SubTotal="2100.00" Descuento="112.50" Total="2305.50"` y el traslado agregado
sobre `Base="1987.50"`. Los cinco formatos de PDF se **miraron hoja por hoja**,
y la pantalla se probo en el navegador: al elegir N3 el IVA baja de $160 a
$144 sola.

---

## 2026-12-09 (cumplimiento) — La constancia del INFONAVIT deja de capturarse a mano: NEXO entra al portal y la baja

De las cuatro tarjetas de DOCUMENTOS PERMANENTES del Panel fiscal, tres se
bajaban solas y la de abajo a la derecha —**Opinión INFONAVIT · Aportaciones de
vivienda**— decía *«Actualiz.: Manual (captura)»*: abría el portal del Instituto
en otra pestaña y el usuario tenía que bajar el PDF y volver a subirlo con
«Registrar». Ya no.

**Cómo entra.** Por SatGo, `POST /api/v2/Consultar/constancia-infonavit`, que
inicia sesión en el **Portal Empresarial** y devuelve el PDF. Lleva, en un
`multipart/form-data`: registro patronal, correo y contraseña **del portal**,
más el `.cer`, el `.key` y la contraseña **de la e.firma**. Dos contraseñas
distintas que se confunden solas; ver el apartado de abajo.

Dos detalles de esa ruta que NO se parecen al resto de SatGo y costaron medir:
no lleva el header `RFC` ni el parámetro `?api-version=2` que sí llevan las
demás, y **tarda 30-60 segundos la primera vez** porque del otro lado hay que
pasar el control anti-robot del portal. El timeout quedó en **150 s**
(`T_INFONAVIT`), contra los 45 s del resto. La respuesta trae un
`X-RequestId` que **reutiliza la sesión del portal**: se guarda en
`cumplimiento_config.extra.requestId` y la siguiente consulta baja a unos pocos
segundos.

**La constancia es por RFC, no por registro patronal.** Importa porque decide el
diseño: el documento mismo dice que ampara los *«registros patronales
adicionales vinculados a su registro federal de contribuyentes»*. El NRP sólo
sirve para ENTRAR. Por eso basta **un renglón de configuración por empresa**
aunque el patrón tenga varios NRP, y no hizo falta tabla nueva: el NRP vive en
`extra.registroPatronal`, el correo en `usuario` y la contraseña del portal en
`credencial` (cifrada, como la CIEC).

**Lo que el adaptador NO hace.** Un error del portal **jamás** se convierte en
un sentido fiscal — la doctrina de `compliance/types.ts`. En concreto:

- El bloqueo anti-robot contesta **BLOCKED** con *«Tus credenciales están
  bien»*. Mandar al usuario a cambiar una contraseña correcta es el peor
  desenlace posible de esta pantalla.
- Si el PDF no se deja leer, el estado es SUCCESS (el documento **sí** se
  guarda, vale por sí mismo) pero el sentido queda en **OTRO**: no se inventa
  que está al corriente.
- Si falta una credencial se dice **cuál**, por su nombre, en vez de «faltan
  datos».
- Si el papel que bajó es de **otro RFC** —un NRP mal capturado trae el de otro
  patrón— se guarda y se **avisa**, con los dos RFC a la vista.

**Lo que se lee del papel** (`infonavit-parse.ts`, 15 pruebas contra el texto
real del Instituto, con identificadores inventados): sentido, folio, RFC, fecha
de expedición, vigencia (+30 días) y trabajadores activos por bimestre. La fecha
se arma **como texto**, sin `new Date`, para que no se recorra un día por zona
horaria.

**Un hallazgo que no venía a cuento pero valía oro.** Al escoger con qué leer el
PDF resultó que **`pdf-parse` truena una de cada tres veces con el mismo
archivo** (`bad XRef entry`). En `satgo.provider.ts` esa lectura estaba dentro
de un `catch` que deja el sentido en OTRO sin avisar: **un tercio de las
opiniones del SAT y del IMSS llevaba quién sabe cuánto guardándose en gris**.
Se cambió todo a PDFium (`texto-pdf.ts`), 5/5 estable. Ver ERRORES #119.

**En la pantalla.** La tarjeta de abajo a la derecha se comporta como las otras
tres; el botón dice **«Descargar»** en vez de «Portal INFONAVIT»; mientras baja
avisa que *la primera vez tarda hasta un minuto*, porque sin eso el usuario cree
que se trabó y vuelve a dar clic. En **Configurar** se capturan las tres cosas
del portal, con la advertencia de que la contraseña es la **del portal, no la de
la e.firma** — y que se guarda cifrada. El barrido semanal (lunes 05:30) ya lo
incluye.

De pasada: Configurar prometía *«los lunes 01:50»* y el Panel fiscal *«lunes
05:30»* para el mismo cron, que corre a las 05:30. Ver ERRORES #120.

**Probado.** 1,071 pruebas verdes, ambos `tsc` limpios. Las 12 del adaptador se
falsificaron rompiendo el código a propósito (contraseñas cruzadas, BLOCKED
apagado, fecha de hoy en vez de la del papel, sentido inventado cuando el PDF no
se lee, RFC ajeno escondido): las 7 averías caen. En la pantalla se comprobó el
viaje completo de guardado — el NRP llega a `extra.registroPatronal` y el correo
a `usuario`—, y que **sin `SAT_VAULT_KEY` el servidor se niega a guardar la
contraseña** en vez de dejarla en claro. **Lo que no se pudo probar aquí:** la
llamada real al portal, porque necesita la API key de SatGo, que es de
producción.

---

## 2026-12-09 · noche (cumplimiento) — Cotejo contra el cliente Java de SatGo: tres cosas que le faltaban al nuestro

El usuario trajo un **cliente Java de referencia** de SatGo para la misma
constancia (`constancia-infonavit.zip`: un CLI de ~350 líneas, Java 11, sin
dependencias) y preguntó cuál está mejor programado. Son **dos programas
distintos**: el suyo baja UNA constancia y la deja en una carpeta; el nuestro es
un proveedor dentro del ERP, multiempresa, que además lee el papel y alimenta el
expediente. Así que «mejor» no aplica en bloque. Pero en lo que sí se solapa —la
llamada HTTP— el suyo hacía tres cosas que el nuestro no.

**Lo primero que vale: coinciden en el contrato.** Mismo endpoint, mismos nombres
de campo, mismo multipart, sin header `RFC`, sin `?api-version`, y el
`X-RequestId` para reutilizar la sesión. Dos implementaciones independientes que
llegaron a lo mismo es la mejor confirmación de que el contrato está bien leído.

**Lo que se adoptó.**

1. **401 a medio camino.** El JWT se cachea por su propio `exp`, pero si SatGo lo
   invalida antes (se renovó la API Key, se reinició su lado) el 401 llegaba al
   usuario como «código 401» y había que volver a darle clic a un botón que tarda
   un minuto. Ahora se tira el caché y se reintenta **una** vez; si el segundo
   también da 401, se rinde — no hay bucle.
2. **El 403 tiene causa propia:** el plan de la API Key no incluye esa consulta.
   No es una credencial mala, y sin decirlo el usuario se va a revisar
   contraseñas que están bien.
3. **Nombre del archivo:** `filename*` (RFC 5987) con preferencia sobre
   `filename`, desescapado, y sin rutas ni caracteres que Windows rechace.

Al probar el (2) salió que **el bloque estaba debajo de la rama de texto plano,
que se come el `Forbidden` del cuerpo**: código muerto que parecía vivo, y que
había pasado la revisión visual dos veces. Ver ERRORES #121.

**Lo que NO se podía traer.** Su `config.properties` guarda la contraseña del
portal **y** la de la e.firma en texto plano en disco, y el JWT en un
`.satgo-jwt`. Para un programa que corre una vez en la máquina del contador es
defendible; dentro de NEXO no, porque ahí las credenciales son de muchas
empresas y viven cifradas. También acepta `.pfx`, que a NEXO no le sirve porque
guarda la e.firma ya separada en `.cer` + `.key`.

**Lo que el nuestro hace y el suyo no** —por vivir dentro del ERP, no por estar
mejor escrito—: multiempresa con credenciales cifradas; lee el PDF y saca
sentido, folio, fecha y vigencia; distingue BLOCKED (anti-robot del portal) de
ERROR; nunca convierte un fallo del portal en un sentido fiscal; entra al
barrido semanal; y verifica los bytes `%PDF` en vez de confiar en el
`Content-Type`, porque si el plan se agota SatGo puede contestar 200 con una
página.

**Diferencia que quedó a propósito:** su timeout es de 4 min, el nuestro de 2.5.
Más corto porque esto es un clic en el navegador, no una terminal — y puede que
el que corte primero sea Render. Si en la primera descarga real se corta, hay
que subirlo.

**Probado.** 8 pruebas nuevas en `constancia-infonavit.test.ts` — no había
**ninguna** de SatGo. 1,079 verdes en total, `tsc` limpio.


## 17/12/2026 — El buzon del SAT ahora trae el CONTENIDO, no solo el titulo

El repaso semanal de los lunes guardaba el encabezado de cada acto: quien lo
manda, como se llama y de que dia. Servia para saber QUE llego algo, no QUE
dice. Ahora baja los documentos.

**Tres cosas que estaban mal y no daban error:**

1. **Se leia solo la primera pagina** del buzon. `notificacionesfiel` responde
   paginado y nadie recorria las demas. Ver ERRORES #148.
2. **Cada notificacion son TRES documentos** —la notificacion, el acto (que te
   requieren) y el acuse (desde cuando corre el plazo)— y la tabla tenia una
   sola columna. Se guardaba el primero y los otros dos se tiraban.
3. **El `enlace` al portal se descartaba.** Es la unica salida cuando el
   proveedor contesta `descargaExitosa:false` sin decir por que, que es lo que
   esta pasando hoy en produccion.

**Que baja y que no.** Requerimientos y notificaciones: el PDF completo, los
tres. Comunicados: solo el enlace. Son los mas numerosos y los que menos
obligan —el propio SAT dice que «no crean derechos»— y bajar su PDF seria la
mayor parte del peso a cambio de lo que menos importa.

**Ponerse al dia.** El atraso se absorbe por partes: cada lunes se intentan
hasta `TOPE_DESCARGA_CORRIDA` (40) documentos, del mas reciente al mas viejo.
Los requerimientos con el plazo vivo se atienden primero por construccion.

**Comprobado.** 23 pruebas nuevas en dos suites, 10 sabotajes que tumban cada
uno su prueba —uno de ellos es el bug original, leer solo la primera pagina— y
un ensayo contra Postgres real con 18 comprobaciones. Suite completa del
backend: 94 suites, 1540 pruebas, verdes.

**Falta correr la migracion** `2026-12-17_buzon_contenido.sql` en Render.

---

## 17/12/2026 (tarde) — El buzon se LEE, y Banco Plata deja de ensuciar el concepto

**Contexto.** Al ver la pantalla del buzon con un comunicado en
`Descarga Exitosa: false`, la peticion fue clara: los requerimientos se abren en
el portal del SAT y por aqui no se podra, pero las notificaciones y los
comunidados se pueden traer **en texto plano** y ponerlos en una pantalla que se
cierra. «No pidas PDF, porque de cierta manera no hay.»

Tenia razon en el diagnostico. Se comprobo sobre su propia captura: en ese
comunicado SatGo devolvio el encabezado y **nada mas** —sin PDF, sin nombre de
archivo, sin motivo del error y sin enlace—. Se supo porque la tabla de campos
del modal vuelca todo lo que no sea binario, y «Enlace» no aparecia.

**Decision.** El PDF deja de ser el protagonista:

- `buzon-texto.service` saca el texto del documento con **PDFium** —el mismo
  motor que lee los estados de cuenta— y, cuando no hay documento, arma la
  **ficha** de lo que el SAT si mando, encabezada diciendo que el acto no se
  consiguio. Un requerimiento dice mas que su ficha y la pantalla no puede dar
  a entender lo contrario.
- El texto se extrae en `guardarDocumento`, el unico sitio por el que pasa todo
  documento que se guarda, y de los **tres** PDF que puede traer una
  notificacion (notificacion, acto, acuse), no solo del primero.
- El PDF se sigue guardando: es el respaldo ante el SAT. Lo que cambia es que
  ya no es la unica forma de enterarse.
- Migracion `2026-12-17b_buzon_texto.sql`: columnas `texto`, `texto_origen`,
  `texto_at` e indice parcial de requerimientos sin leer.

**La alerta de requerimientos.** `GET /buzon/requerimientos` mira **todas las
empresas del usuario** —un despacho lleva muchas— y dice que llego y **de que
empresa**. Se pinta arriba del Panel fiscal, antes del titulo, y lleva al portal
del SAT. Es un aviso, no una lectura: no arrastra el documento.

**Y una salida que faltaba.** Cuando el documento no baja y el proveedor no
manda enlace —que es lo normal—, el modal cae al buzon tributario
(`www.sat.gob.mx/portal/public/tramites/buzon-tributario`, comprobado que
responde; `buzontributario.sat.gob.mx` no). Antes solo quedaba un boton de
reintentar que podia no funcionar nunca.

**Banco Plata.** El parser de tarjeta ya existia y leia bien el estado nuevo
—cuadre, saldos, periodo, los dos movimientos—, pero el concepto llegaba como
`Transferencia + 30.00 MXN 1.00`: el patron de limpieza exigia el signo pegado
al numero y PDFium lo entrega separado (ERRORES #151). Arreglado, y la moneda de
origen se conserva legible cuando no es peso.

**Documentacion.** `docs/COBERTURA_BANCOS.pdf` regenerado: llevaba un mes
diciendo que Afirme, Bancrea, Nu, Mercado Pago y Consubanco estaban pendientes
cuando ya funcionaban, no mencionaba las tarjetas, y traia las claves ABM mal
asignadas (le daba a BBVA la 072, que es Banorte). Ahora se genera con
`scripts/docs/cobertura-bancos.py`, versionado, y **sin claves**: se pondran
cuando se tomen de la publicacion oficial.

**Comprobado.** 96 suites / 1566 pruebas verdes (antes 94/1540). `tsc --noEmit`
limpio en backend y frontend. Ensayo contra Postgres: 26 comprobaciones OK —ahi
se vio que la columna es `business_name` y no `name`—. Migracion idempotente y
`EXPLAIN` usando el indice nuevo. Ocho sabotajes, los ocho tumban; uno de ellos
(S7) destapo que la lectura del acto administrativo no estaba probada
(ERRORES #154).

**Falta correr en Render** `2026-12-17b_buzon_texto.sql`, ademas de la anterior.

## 17/12/2026 (noche) — El buzon si baja el contenido de los comunicados

Tres entregas encadenadas, cada una destapada por la anterior.

**1. La ficha decia «Leido: false» y parecia «no se puede leer».** Lo reporto
quien usa la pantalla, señalando el renglon. `esLeido` es el estado de la
bandeja —si ya lo abriste—, no si se puede leer. Junto a el iban otras dos
lineas de telemetria de nuestra descarga, en jerga, que el aviso de abajo ya
explicaba. De seis renglones, tres eran ruido. Quedan tres y una salida al
portal. Los booleanos se dicen «Si»/«No», y los rotulos en castellano.

**2. Codigo que fingia una via inexistente.** Revisando el contrato entero de
SatGo —42 rutas— aparecio `c.texto || c.cuerpo || c.mensaje || c.descripcion`
tres lineas debajo de un comentario que dice «no de adivinar». Ninguno de los
cinco nombres existe. Causaba un mensaje inalcanzable y, en notificaciones,
etiquetaba la AUTORIDAD como si fuera el cuerpo del acto. Habia una prueba
verde cubriendolo, que se inventaba el campo.

**3. Lo de verdad: el cron NUNCA bajo los comunicados.** El usuario mando una
captura de la documentacion del proveedor. El repaso semanal pedia
`clase IN ('notificacion','requerimiento')` y dejaba fuera los comunicados a
proposito, pese a que el los habia pedido dos veces con esas palabras. Y el
listado pide `descargar:false` —«solo devuelve el titulo»—, asi que el
`descargaExitosa:false` resultante se leia como un fallo del SAT. Las dos
piezas se tapaban entre si: una hacia que no hubiera documento y la otra daba
una explicacion plausible. Yo le di esa explicacion equivocada dos veces.

Arreglado: `bajarComunicadosPendientes`, una sola llamada para todo el lote.

Al probarlo, tres sabotajes NO tumbaron y cada uno enseño algo: una prueba
sobre el TEXTO del SQL no prueba la consulta; dos copias del mismo try/catch
son dos caminos y la prueba recorria uno; y un mock que no distingue lo que la
base distingue no imita a la base.

96 suites / 1575 pruebas, tsc limpio en los dos lados, ensayo contra Postgres
con 28 comprobaciones, y 15 sabotajes que tumban los quince.

Ver ERRORES #155, #156 y #157.

## 26/12/2026 — Fase 2 del motor de produccion: recetas y simulador

Lo que se puede hacer desde hoy: escribir la ficha de un producto -que lleva y
que sale de fabricarlo- y preguntarle al sistema cuanto costaria un lote
**antes** de producirlo. No toca inventarios ni contabilidad: simular no
descuenta nada.

**Migracion** `2026-12-26c_recetas.sql` (corrida dos veces en local, idempotente):
cinco tablas -`recetas`, `receta_versiones`, `receta_insumos`,
`receta_salidas`, `receta_operaciones`- con los indices que sostienen las
reglas:

- `idx_version_una_autorizada`: una sola version vigente por receta.
- `idx_salida_una_principal`: una sola salida principal por version.
- unico `(version_id, product_id)` en insumos: el mismo material no se cuenta
  dos veces.

**Por que versiones.** Una receta cambia, y los lotes ya fabricados se
costearon con la de ENTONCES. Si la ficha se editara en sitio, el costo de un
lote de marzo cambiaria en silencio al tocar la receta en noviembre. Una
version AUTORIZADA no se edita: se saca otra.

**Lo que cuenta hoy:** solo materiales — el **70.2%** del costo en los cuatro
casos del plan. Los minutos de gente y de maquina se capturan y se escalan pero
no cuestan hasta la fase 3. La pantalla lo avisa en cada simulacion.

**Decisiones que quedaron en codigo:**

- La merma se **divide**: 100 netos con 3% piden surtir 103.092784, no 103.
- Lo recuperable se **resta antes** de repartir: esos pesos no los pagaron las
  piezas buenas.
- Un semiterminado entra a su **costo de fabricacion**, no al de inventario.
- Sin costo **no se pone cero**: el renglon dice por que y el total queda en
  blanco. Una mentira que cuadra es peor que un hueco.
- Se escala contra **la salida principal**, no contra el lote base: la receta
  puede estar escrita «por 100 kg salen 950 piezas».

**Comprobado:** 45 comprobaciones del ensayo contra Postgres, 158 pruebas del
modulo, 1,827 de la suite, `tsc` limpio en los dos lados, `EXPLAIN` de la
consulta de ciclos con 1,500 aristas sembradas. **Tanda M: 15 de 15 sabotajes
tumbados** — los tres que sobrevivieron la primera vuelta senalaban huecos
reales y se escribieron las pruebas que faltaban.

**Dos hallazgos** en `docs/ERRORES_Y_SOLUCIONES.md`: #171 (explotar «por una
pieza» pierde precision por una division periodica) y #172 (`products` no tiene
indice unico sobre el SKU, asi que hoy se puede repetir dentro de una empresa).

Pantalla en **Productos -> Recetas y costo de produccion**.

---

## 26/12/2026 — Fase 3 del motor de produccion: centros de costo, recursos y energia

Con esto el costo deja de ser solo materiales. La fase 2 cerraba en el 70.2% del
costo de los cuatro casos del plan; aqui entran la mano de obra, los indirectos
y la energia.

**Ocho tablas nuevas** (`2026-12-26d_centros_recursos_energia.sql`, idempotente,
corrida dos veces para comprobarlo): `centros_costo`, `recursos`,
`tarifas_recurso`, `fuentes_energia`, `energia_tarifas`, `energia_consumos`,
`recurso_consumo_energia` y `energia_conciliacion`. La migracion ademas **pone
la llave foranea que la fase 2 dejo pendiente** en
`receta_operaciones.centro_costo_id`.

**Las tres reglas que sostienen la fase:**

- **Capacidad normal.** Una maquina que puede dar 160 horas y trabajo 40 no
  reparte su costo entre 40: eso cuadruplica el costo de la pieza y mete el
  precio de estar parada dentro del inventario, donde no se ve. Se divide entre
  las normales y lo que no se absorbe va al resultado del mes. La pantalla
  **Capacidad usada** lo ensena con una barra.
- **El cargo por demanda no se reparte por consumo.** Es el costo de tener la
  maquina conectada, no de usarla: va por capacidad instalada y horas normales,
  y lo que sobra es capacidad ociosa, que se nombra.
- **La conciliacion no reparte sola.** La suma de lo estimado nunca da la
  factura; la diferencia se ensena con los dos porcentajes que la describen y
  **una persona decide**, con nombre y fecha.

**Una factura del 15 al 15 se parte por dias** entre los dos meses, y la suma de
los trozos da la factura al centavo.

**La comparacion que ninguna empresa pequena tiene a la mano:** las fuentes
convertidas a kWh. Con el litro de LP a 6.915 kWh y $14.50, sale a $2.096891 el
kWh contra $2.45 del electrico — **1.1684 veces mas barato**. Eso es una
decision de negocio, no de contabilidad.

**Comprobado:** 75 comprobaciones del ensayo contra Postgres, 180 pruebas del
modulo de produccion (119 de la aritmetica + 61 del servicio), **2,008 de la
suite**, `tsc` limpio en los dos lados, los seis CHECK probados con INSERT que
la base rechaza, y `EXPLAIN ANALYZE` con 2,400 tarifas sembradas: la tarifa
vigente sale por `idx_tarifa_vigente_unica` sin recorrer nada. **Tanda N: 35 de
35 sabotajes tumbados** — seis sobrevivieron la primera vuelta; cuatro eran
huecos de verdad y se escribieron las pruebas que faltaban, y dos eran sabotajes
mal escritos por mi.

**Dos hallazgos** en `docs/ERRORES_Y_SOLUCIONES.md`:

- **#173** — el plan dividia kW entre **pesos-por-kW**. Con la cuenta correcta
  el reparto de demanda es $133.13 y no $53.27, y separar el cargo **sube** el
  costo del lote un 21% en vez de bajarlo 7.6%: la conclusion que el texto
  defendia estaba invertida.
- **#174** — `activos_fijos.tasa_anual` es una **fraccion** (CHECK de 0 a 1) y
  `calcularDepreciacion` usa el **MOI completo**, no (MOI − residual). Mi
  funcion hacia las dos cosas mal: habria dado una cifra 100 veces menor y no
  habria cuadrado con la poliza mensual del modulo de activo fijo.

Pantallas en **Productos -> Centros de costo y recursos** y
**Productos -> Energia**.

---

## 26/12/2026 — Fase 4 del motor de produccion: ordenes, reservas y consumos

**La primera fase que mueve el almacen de verdad.** Hasta la 3 todo era
calculo. Aqui se baja material.

Se hizo en dos vueltas. La primera (`efa1008`) pasaba sus pruebas y **no se podia
usar**: la lista entera esta en ERRORES #184. No se empujo. Esto describe la segunda.

**Lo que se entrego**

- `2026-12-26e_ordenes_produccion.sql`: cinco tablas (`ordenes_produccion`,
  `orden_insumos`, `orden_reservas`, `orden_consumos`, `orden_eventos`) y los tres
  tipos de movimiento de produccion en el CHECK de `inventory_movements`.
- `ordenes.ts` (reglas puras), `ordenes.service.ts`, `ordenes.routes.ts` y la pantalla
  `OrdenesProduccion.tsx`: crear, editar, autorizar, repasar, liberar, sacar, devolver,
  soltar y cancelar.
- `captura.ts`: un solo lector para todo numero que se captura en produccion.
- Existencias ensena lo **apartado** ademas de lo que hay, y el Kardex dice el folio de
  la orden y lleva a ella.

**Hasta donde llega una orden:** EN PROCESO. Terminarla y darle entrada al producto es
la fase 6.

**Lo que el inventario garantiza, probado contra la base**

- El consumo **baja la existencia de verdad** y sale en el kardex como
  `PRODUCTION_OUT`, no como un ajuste.
- **Reintentar con la misma clave no duplica** (G6), y la misma clave con otro
  contenido se rechaza en vez de darse por hecha.
- **Dos ordenes no apartan el mismo kilo** ni se comen lo apartado por otra o por la
  tienda (G7), aunque lleguen a la vez.
- **No se devuelve mas de lo que salio**, y regresa al costo que la orden cargo.
- **Sin la equivalencia no se libera**, y al fallar no se aparta nada (G1).
- **Una empresa no ve ni usa lo de otra** (G10).

**Quien puede que:** ver, quien tenga el modulo Productos; crear, autorizar, liberar y
cancelar, `producto:manage`; **sacar y devolver material, `inventory:adjust`** (ERRORES
#182 y `docs/PERFILES_DE_USUARIO.md`).

**Como se verifico**

| Que | Resultado |
|---|---|
| Reglas puras (`ordenes.test.ts`) | 107 verdes |
| Servicio (`ordenes.service.test.ts`) | 151 verdes |
| Modulos produccion + inventory | 753 verdes |
| Ensayos contra Postgres, **con la base en UTC** como en Render | unidades 55, recetas 48, recursos 76, ordenes 96: todo bien |
| Tanda Q: sabotajes de toda la fase, el menu, el kardex y faltantes | 149: 148 caen, 1 sobrevive a proposito |
| Tanda R: permisos, horas y campos de fecha | 17 de 17 caen |
| `EXPLAIN` de **todas** las consultas de produccion | 230 de 230 |
| En pantalla | el ciclo completo como administrador; los avisos como ventas y como tesoreria |

La cifra de la primera vuelta, «tanda O: 42 de 42», **no era fiable**: daba por
detectado hasta el sabotaje que no compilaba (ERRORES #189).

---

## 26/12/2026 — Menu lateral «Produccion»

Lo pidio el usuario: las pantallas de produccion estaban dentro de Almacen. Ahora
tienen su propio menu y las que tocan de otros quedaron enlazadas.

- **Produccion:** Ordenes de produccion, Recetas y costo, Centros de costo y recursos,
  Energia, Unidades y equivalencias. Y «Relacionado»: Productos, Existencias, Kardex,
  Faltantes, Ordenes de compra y Activo fijo.
- **De ida y vuelta:** cada pantalla lleva arriba una barra «Relacionado:», y Productos,
  Existencias, Kardex, Faltantes, Ordenes de compra y Activo fijo enlazan de regreso.
  Un enlace solo sale si el usuario puede abrirlo.
- **Las direcciones viejas redirigen**, conservando lo que llevaran detras: un marcador
  guardado sigue sirviendo.
- El menu y los enlaces salen de **una sola lista** (`utils/pantallasProduccion.ts`).
- Sale a quien tiene Inventario **y** Productos, como antes en Almacen. No es un modulo
  contratable aparte: eso es decision comercial.
- Se abrio cada pantalla y de ahi salieron ERRORES #180, #185 y #190. El primero no es
  de produccion: **Faltantes llevaba tiempo diciendo que no faltaba nada.**

---

## 26/12/2026 — Impuesto Sobre Nomina: tasa por estado, calculo y pasivo

Lo pidio el usuario, en Nomina -> Parametros, debajo del formulario.

- **Captura:** el catalogo de los 32 estados y la tasa con un entero y dos decimales,
  con la fecha desde la que aplica. Una tasa nueva no reescribe la anterior: lo ya
  pagado se queda con la suya. Opcionalmente, los conceptos que ese estado no grava.
- **NEXO no trae ninguna tasa puesta.** Un estado con trabajadores y sin tasa **no se
  calcula con la de otro**: se dice cual falta y donde se captura.
- **Base:** todo lo pagado (gravado y exento de ISR), menos faltas e incapacidades,
  menos lo que la empresa marco como no gravado. Se redondea una vez por estado.
- **Lo paga la empresa:** no se descuenta, no va en el CFDI, no mueve el neto.
- **El estado del trabajador se congela en su recibo:** cambiarlo de plaza en marzo no
  mueve la nomina de febrero.
- **Pasivo:** en la poliza de la nomina, cargo a 601.29 y abono a 212.01. Sin esas
  cuentas asignadas, la poliza se detiene y dice cual falta.
- Se ve en la corrida, en el Excel de prenomina, en reportes y en Polizas -> Nomina.

| Que | Resultado |
|---|---|
| Pruebas del impuesto y de su poliza | 93 verdes |
| Ensayo contra Postgres (`scripts/ensayo/isn.ts`) | 35 de 35, con la base en UTC |
| Tanda P de sabotajes | 45: 44 caen, 1 sobrevive a proposito |
| Migracion `2026-12-26g` | corrida dos veces |
| En pantalla | captura, calculo, poliza y «Quitar tasa» |

**Al probar la poliza salio algo que ya estaba:** una nomina con faltas, prestamos o
FONACOT **no podia generar su poliza nunca**, y varias cuentas sugeridas eran de otro
concepto. Corregido (ERRORES #188). No se cambio ninguna asignacion ya guardada.

**Suite completa del backend al cerrar el dia:** 123 suites, 2,575 pruebas, en verde
con el reloj local y otra vez con el de Render (UTC).

## 27/12/2026 — Fase 5 del motor de produccion: mano de obra, maquina y energia

**Decisiones del usuario:** la gente llega a la orden por **reparto automatico**
de las horas del checador; las horas de maquina son **solo estandar**.

**Lo nuevo:**

- Migracion `2026-12-27a_mano_obra_maquina.sql`: `receta_operaciones.recurso_id`
  (la maquina de la etapa), `repartos_mano_obra`, `reparto_lineas` y
  `reparto_dias_aplicados` (el candado: un dia de una persona, una sola vez).
- `produccion/conversion.ts` (puro): jornadas desde las checadas crudas, reparto
  proporcional que suma exacto, escala de la orden, costo de maquina y energia.
- `produccion/conversion.service.ts` y la ruta `/produccion/mano-obra`: proponer,
  corregir, aplicar (idempotente, foto de la tarifa), anular con motivo,
  descartar; capacidad del mes con lo no absorbido; lo que lleva cada orden en
  `/produccion/ordenes/:id/conversion`.
- Recetas: cada etapa dice su centro y su maquina; el simulador ya da maquina y
  energia estandar.
- Orden: seccion «Mano de obra, maquina y energia» con el total hasta hoy.
- Pantalla nueva **Produccion → Mano de obra y capacidad** (reparto y capacidad).
- La conciliacion de energia estima con las ordenes del mes, no con la capacidad.
- Recursos: cada persona se liga a su trabajador de nomina (ERRORES #197; sin
  esto el reparto no tenia de donde leer horas).
- Recursos: boton «Consumo» en cada maquina para declarar lo que gasta de cada
  fuente; existia en el servidor desde la fase 3 sin pantalla.
- docs/MAPA_PRODUCCION.pdf: mapa de flujo y funcionamiento del modulo (10 paginas,
  con guion de prueba de 36 pasos). Se regenera con
  `python docs/mapa_produccion_pdf.py docs/MAPA_PRODUCCION.pdf`.

**Verificado:** ensayo contra la base en UTC (57 comprobaciones), EXPLAIN de sus
150 consultas, suite completa del backend, tanda S de sabotajes (31 de 31 caen),
las cuatro pantallas recorridas con un reparto propuesto, corregido, aplicado y
anulado. ERRORES #191 a #196.

**Consecuencia:** una orden ya dice cuanto lleva de material, gente, maquina y
energia. Lo que falta para un costo unitario es terminarla: fase 6.
