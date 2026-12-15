# GDM NEXO — Conciliación bancaria inteligente
## Especificación funcional y guía de pruebas
**Versión:** 1.2  
**Fecha:** 14 de diciembre de 2026  
**Alcance:** Primera versión operativa para pruebas con usuarios

---

# 1. Objetivo

Desarrollar una pantalla de conciliación bancaria que compare, en paralelo:

1. El estado de cuenta real proporcionado por el banco.
2. El auxiliar contable de la cuenta bancaria, obtenido de las pólizas de NEXO.
3. Los documentos XML relacionados con los movimientos, cuando existan.

El sistema debe identificar coincidencias por fecha, importe y RFC; aplicar ingresos a facturas o saldos de clientes; aplicar egresos a facturas de proveedores; identificar comisiones bancarias e IVA acreditable; y facilitar el alta de cuentas bancarias y sus cuentas contables asociadas.

**Principio de integridad:** la conciliación no debe alterar archivos originales, XML, pólizas ni registros históricos. Toda aplicación o ajuste debe quedar sujeto a confirmación del usuario, con trazabilidad y posibilidad de auditoría.

# 2. Paso uno: diseño visual de la pantalla

## 2.1 Identidad visual

Conservar el diseño aprobado de GDM NEXO:

- **Logotipo:** utilizar el logotipo oficial de GDM NEXO en la barra superior izquierda, respetando sus proporciones y versión autorizada. No redibujar, deformar ni sustituir el logotipo.
- **Barra superior:** azul marino corporativo, con logotipo blanco y nombre GDM NEXO.
- **Color principal:** azul marino para encabezados, navegación y títulos de paneles.
- **Azul de acción:** azul intenso para botones principales, selección y progreso.
- **Fondo:** blanco o gris muy claro para facilitar lectura de tablas.
- **Verde:** coincidencias confirmadas y conciliación correcta.
- **Ámbar/naranja:** movimientos pendientes, diferencias o alertas.
- **Rojo:** errores, duplicados confirmados o acciones que requieren atención.
- **Gris:** información secundaria y movimientos aún no revisados.

Mantener tipografía legible, tablas compactas, bordes suaves, tarjetas limpias y jerarquía visual consistente con el resto de NEXO. Evitar saturar la pantalla con colores o indicadores decorativos.

## 2.2 Distribución de pantalla

La pantalla se divide en:

**Encabezado**
- Logotipo GDM NEXO.
- Título: “Conciliación Bancaria”.
- Subtítulo: “Cruce de movimientos y aplicación de depósitos y egresos”.
- Selector de empresa.
- Selector de cuenta bancaria.
- Selector de periodo.

**Barra de avance**
1. Cargar información.
2. Revisar movimientos.
3. Conciliar.
4. Resumen.

**Panel izquierdo: Estado de cuenta bancario**
- Nombre del banco y cuenta parcialmente enmascarada.
- Archivo cargado.
- Fecha, concepto, referencia, RFC cuando el banco lo proporcione, depósito, retiro, saldo y estado.
- Totales separados de depósitos y retiros.

**Panel derecho: Auxiliar de cuentas bancarias**
- Cuenta contable y nombre.
- Archivo o periodo del auxiliar cargado, o indicación de que los datos provienen de pólizas de NEXO.
- Fecha, tipo de movimiento, concepto, referencia, RFC, cargo, abono, saldo, número de póliza y origen documental.
- Origen visible: póliza, XML, REP, importación o captura manual.
- Totales separados de cargos y abonos.

**Panel inferior: Resultado de conciliación**
- Coincidencias encontradas.
- Movimientos pendientes del banco.
- Movimientos pendientes del auxiliar.
- Diferencias por revisar.
- Comisiones bancarias detectadas.
- Total conciliado y diferencia neta.

Los dos paneles deben permanecer visibles simultáneamente en escritorio. En pantallas pequeñas, apilar los paneles sin perder filtros ni contexto.

# 3. Paso dos: carga y preparación de información real

Una vez cargados el estado de cuenta y el auxiliar, NEXO debe guiar al usuario para validar, mapear y preparar los datos antes de cruzarlos. No iniciar conciliaciones automáticas hasta que la importación haya pasado las validaciones.

## 3.1 Carga del estado de cuenta

Aceptar XLSX y CSV en esta primera versión. Si existe un importador bancario ya implementado, reutilizarlo sin romperlo.

Campos internos normalizados:

| Campo | Obligatorio | Descripción |
|---|---|---|
| empresa_id | Sí | Empresa propietaria |
| cuenta_bancaria_id | Sí | Cuenta bancaria seleccionada |
| fecha_operacion | Sí | Fecha del movimiento |
| concepto | Sí | Descripción bancaria |
| referencia | No | Referencia o rastreo |
| rfc_contraparte | No | RFC disponible en el archivo |
| deposito | Sí para ingreso | Importe recibido |
| retiro | Sí para egreso | Importe pagado |
| moneda | Sí | Código ISO, por ejemplo MXN |
| saldo_bancario | No | Saldo posterior al movimiento |
| identificador_banco | No | Identificador único proporcionado por el banco |

Permitir asignar columnas cuando el archivo tenga encabezados distintos. Mostrar una vista previa con filas válidas, filas con advertencias y filas rechazadas.

## 3.2 Carga del auxiliar bancario

El auxiliar debe obtenerse preferentemente de los movimientos de las pólizas de la cuenta contable bancaria seleccionada. Si se importa desde archivo, usar el mismo proceso de normalización y validación.

**El RFC debe incorporarse expresamente al auxiliar de cuentas bancarias.** No omitirlo por no ser un campo habitual de ciertos reportes contables.

Campos internos mínimos:

| Campo | Obligatorio | Descripción |
|---|---|---|
| empresa_id | Sí | Empresa propietaria |
| cuenta_contable_id | Sí | Cuenta bancaria contable |
| fecha | Sí | Fecha contable del movimiento |
| tipo_movimiento | Sí | Cargo o abono |
| concepto | Sí | Concepto de póliza |
| referencia | No | Referencia disponible |
| rfc | No | RFC del cliente o proveedor |
| razon_social | No | Nombre relacionado |
| cargo | Sí según tipo | Egreso contable |
| abono | Sí según tipo | Ingreso contable |
| moneda | Sí | Moneda del movimiento |
| numero_poliza | Recomendado | Póliza de origen |
| uuid | No | UUID del XML relacionado |
| origen | Sí | Póliza, XML, REP, importación o manual |
| movimiento_origen_id | Recomendado | Identificador estable del movimiento original |

### Regla especial del RFC

- Si el movimiento proviene de una factura XML, recuperar el RFC del emisor o receptor según la naturaleza de la operación y la posición de la empresa.
- Si proviene de un REP, identificar al cliente y conservar la relación con el CFDI relacionado.
- Si proviene de una póliza, recuperar el RFC del auxiliar o documento relacionado cuando esté disponible.
- Si no existe RFC, dejarlo vacío; nunca inventarlo ni asignar el RFC de la empresa por defecto.
- Normalizar a mayúsculas y eliminar espacios externos.
- Conservar el RFC original y la fuente de la que se obtuvo para auditoría.

## 3.3 Incorporación de XML

Los XML son documentos de soporte y fuente de datos, pero no todos representan por sí mismos un movimiento bancario.

NEXO debe distinguir:

- **CFDI de ingreso/factura:** identifica cliente, RFC, UUID, fecha, total y condiciones de pago.
- **CFDI de egreso/nota de crédito:** documento relacionado que puede afectar el saldo de una cuenta por cobrar o pagar, conforme a su registro contable.
- **CFDI de pago/REP:** identifica pagos recibidos o realizados y los documentos relacionados.
- **CFDI de gastos o proveedores:** identifica proveedor, RFC, UUID, fecha, total, impuestos y conceptos.

**No generar un movimiento bancario únicamente porque exista un XML.** El movimiento bancario debe proceder del estado de cuenta o del registro contable bancario. El XML sirve para identificar, relacionar y sustentar la operación.

## 3.4 Revisión previa a conciliar

Mostrar un resumen de importación:

- Registros leídos.
- Registros aceptados.
- Registros con RFC.
- Registros sin RFC.
- Registros duplicados o posiblemente duplicados.
- Registros con fecha o importe inválido.
- XML relacionados y XML no relacionados.

Permitir corregir el mapeo o cancelar la importación. No modificar el archivo fuente.

# 4. Paso tres: motor de búsqueda y conciliación de ingresos y egresos

El motor debe trabajar en ambos sentidos: ingresos y egresos. No limitar la conciliación a depósitos.

## 4.1 Criterios de búsqueda

Buscar candidatos utilizando:

1. RFC exacto, cuando esté disponible.
2. Importe exacto.
3. Fecha exacta.
4. Fecha dentro de una ventana configurable de días antes o después.
5. Referencia bancaria o número de rastreo.
6. Concepto normalizado como criterio complementario, nunca como única prueba para una conciliación automática.

La búsqueda debe distinguir claramente entre:
- Coincidencia exacta y segura.
- Coincidencia probable que requiere revisión.
- Sin coincidencia.

## 4.2 Algoritmo de conciliación automática exacta

Incorporar una acción visible **“Buscar coincidencias exactas”** o **“Aplicar conciliación automática”**. Al ejecutarla, el algoritmo debe comparar los movimientos del estado de cuenta contra los movimientos del auxiliar contable.

### Reglas para coincidencia automática

Un movimiento podrá marcarse automáticamente como conciliado cuando se cumplan simultáneamente:

1. Misma empresa.
2. Misma cuenta bancaria y moneda.
3. Mismo sentido del movimiento:
   - Depósito bancario contra abono del auxiliar.
   - Retiro bancario contra cargo del auxiliar.
4. Misma fecha de operación y fecha contable, aplicando la política de fechas definida para esa cuenta.
5. Mismo importe absoluto, con precisión de moneda.
6. Mismo RFC normalizado, cuando ambos registros tengan RFC.
7. Ninguno de los dos movimientos está conciliado previamente, cancelado o bloqueado.
8. La relación sea única: un movimiento bancario debe tener un solo candidato exacto disponible y ese candidato no debe competir con otro movimiento bancario.

**Regla de seguridad del RFC:** si ambos registros tienen RFC, deben coincidir exactamente para la conciliación automática. Si uno tiene RFC y el otro no, no marcar automáticamente como conciliado; mostrarlo como candidato para revisión. Si ambos carecen de RFC, no aplicar conciliación automática basada únicamente en fecha e importe, salvo que el usuario habilite expresamente una regla específica y auditable para esa cuenta.

### Pseudocódigo de referencia

```text
para cada movimiento_bancario pendiente:
    determinar tipo:
        si deposito > 0:
            tipo_auxiliar_esperado = ABONO
            importe = deposito
        si retiro > 0:
            tipo_auxiliar_esperado = CARGO
            importe = retiro

    candidatos = movimientos_auxiliares pendientes donde:
        empresa_id sea igual
        cuenta_contable corresponda a cuenta bancaria seleccionada
        moneda sea igual
        tipo_movimiento sea tipo_auxiliar_esperado
        fecha sea igual
        importe_auxiliar sea igual al importe bancario

    si banco.rfc y auxiliar.rfc existen:
        conservar solo candidatos con RFC normalizado idéntico
    si solo uno de los dos tiene RFC:
        clasificar como REVISION_MANUAL
    si ninguno tiene RFC:
        clasificar como REVISION_MANUAL

    si existe exactamente un candidato válido
       y el candidato no corresponde a otro movimiento bancario:
        crear relación de conciliación
        marcar ambos movimientos como CONCILIADO
    en otro caso:
        mantener movimientos pendientes
        mostrar candidatos y motivo de revisión
```

### Evitar emparejamientos incorrectos

- No emparejar dos movimientos bancarios con el mismo movimiento auxiliar.
- No emparejar un movimiento auxiliar con más de un movimiento bancario, salvo que exista una aplicación parcial autorizada por el usuario.
- Si existen dos candidatos con los mismos datos, no elegir arbitrariamente: enviar a revisión.
- No modificar fechas ni importes para forzar coincidencias.
- Guardar la versión del algoritmo y los criterios que produjeron cada coincidencia.
- Las coincidencias automáticas deben poder deshacerse mediante una acción controlada, dejando registro de auditoría.

## 4.3 Resultado visual y ocultamiento de conciliados

Después de ejecutar el algoritmo:

- Los movimientos que cumplan todas las reglas se marcan en verde como **CONCILIADO AUTOMÁTICAMENTE**.
- Se registra la relación entre el identificador del movimiento bancario y el identificador del movimiento auxiliar.
- Los movimientos conciliados se retiran de la vista principal **“Pendientes de conciliar”**.
- No se eliminan ni se borran físicamente.
- Deben seguir disponibles en una pestaña o filtro **“Conciliados”**, con fecha, usuario, método y detalle de la coincidencia.
- Los movimientos no coincidentes permanecen en **“Pendientes”**.
- Los casos dudosos aparecen en **“Requieren revisión”**.
- Mostrar un resumen posterior: conciliados automáticamente, pendientes, requieren revisión y diferencias.

La pantalla debe permitir alternar entre:
1. Todos los movimientos.
2. Pendientes de conciliar.
3. Conciliados.
4. Requieren revisión.

El filtro predeterminado después de aplicar el algoritmo será **“Pendientes de conciliar”**.

## 4.4 Conciliación de ingresos contra clientes y facturas

Cuando el depósito corresponda a un cliente:

- Utilizar el RFC para localizar al cliente.
- Mostrar todas sus facturas con saldo pendiente.
- Permitir seleccionar una o varias facturas.
- Permitir distribuir el depósito entre varias facturas.
- Permitir abonar parcialmente una factura.
- Si el depósito no coincide con ninguna factura, permitir aplicarlo parcialmente a una factura seleccionada o dejarlo como **abono disponible del cliente / anticipo por identificar**, según la política contable configurada.
- El remanente debe conservarse como saldo no aplicado; no perderlo ni asignarlo automáticamente.
- No aplicar FIFO de manera obligatoria. El usuario decide qué documentos cubrir.

## 4.5 Conciliación de egresos contra proveedores y facturas

Cuando un retiro corresponda a un proveedor:

- Utilizar el RFC para localizar al proveedor.
- Mostrar sus facturas con saldo pendiente.
- Permitir que un egreso cubra varias facturas.
- Permitir que el importe del egreso cubra totalmente algunas facturas y parcialmente otra.
- Permitir abonos parciales a una factura.
- Si el egreso no coincide exactamente con las facturas, conservar la diferencia como saldo por aplicar o pago a cuenta del proveedor, conforme a la configuración contable.
- Nunca aplicar más del saldo pendiente de cada factura ni más del importe disponible del egreso.

Las aplicaciones de ingresos y egresos deben tener su propia trazabilidad y no alterar los documentos originales.

# 5. Paso cuatro: comisiones bancarias e IVA acreditable

Incluir un filtro específico **“Comisiones bancarias”** para localizar cargos que aparecen en el estado de cuenta y que todavía no tienen registro en el auxiliar contable.

## 5.1 Detección

Utilizar conceptos y patrones configurables, por ejemplo:
- Comisión bancaria.
- Manejo de cuenta.
- SPEI.
- Transferencia.
- Anualidad.
- Servicio bancario.
- IVA de comisión.

Los patrones solo sugieren una clasificación. No registrar automáticamente una póliza sin confirmación del usuario.

## 5.2 Registro asistido

Al seleccionar una comisión sin coincidencia contable, mostrar una ventana flotante con:

- Fecha.
- Banco y cuenta.
- Concepto bancario.
- Importe total cobrado.
- Base de la comisión, cuando pueda determinarse.
- IVA acreditable.
- Cuenta contable de gasto.
- Cuenta contable de IVA acreditable.
- Cuenta bancaria de contrapartida.
- RFC del proveedor, si está disponible.
- UUID/XML de soporte, si existe.
- Botón **“Vista previa de póliza”**.
- Botón **“Confirmar registro”**.

Si el banco no emite CFDI o no se ha localizado el XML, permitir registrar el movimiento con el soporte disponible y marcar la documentación como pendiente. No inventar RFC, UUID, tasa ni desglose de IVA.

El cálculo del IVA debe basarse en el CFDI o documentación fiscal válida y en la configuración aplicable. No asumir que todo cargo bancario causa IVA ni que el importe total incluye siempre IVA.

# 6. Alta sencilla de cuentas bancarias y cuentas contables

Incluir botón **“Agregar cuenta bancaria”** accesible desde la misma pantalla, sin obligar al usuario a navegar por múltiples menús.

## 6.1 Ventana flotante

Campos propuestos:

- Banco.
- Nombre identificador de la cuenta.
- Número de cuenta o últimos dígitos.
- CLABE (opcional, con validación).
- Moneda.
- Empresa propietaria.
- Cuenta contable asociada.
- Fecha de apertura o inicio de uso (opcional).
- Estado activa/inactiva.

## 6.2 Asignación de cuenta contable y dígito agrupador SAT

La ventana debe facilitar la selección de la cuenta contable:

1. Permitir buscar una cuenta existente del catálogo de la empresa.
2. Mostrar número, nombre y naturaleza de la cuenta.
3. Mostrar el código agrupador SAT asociado, si ya existe.
4. Si se crea una cuenta nueva, sugerir el código agrupador SAT según el catálogo y la naturaleza de la cuenta.
5. Permitir que el usuario confirme o seleccione otro código válido.
6. Guardar la asociación en el catálogo de esa empresa.

**No imponer un código agrupador universal:** cada empresa puede tener un catálogo distinto. La sugerencia debe partir de la cuenta y del catálogo vigente de esa empresa, respetando el catálogo SAT aplicable. No modificar automáticamente otras cuentas ni otros clientes.

La ventana debe validar que la cuenta contable seleccionada sea compatible con una cuenta bancaria y advertir si ya está asociada a otra cuenta bancaria.

# 7. Estados, filtros y panel de resultados

Estados mínimos:

- Pendiente.
- Coincidencia exacta sugerida.
- Conciliado automáticamente.
- Conciliado manualmente.
- Parcialmente aplicado.
- Sin identificar.
- Requiere revisión.
- Comisión bancaria pendiente de registro.
- Cancelado o revertido, conservando historial.

Filtros:

- Empresa.
- Cuenta bancaria.
- Periodo.
- Ingresos / egresos.
- RFC.
- Concepto.
- Origen del movimiento.
- Estado de conciliación.
- Con XML / sin XML.
- Comisiones bancarias.

Indicadores:

- Total de depósitos bancarios.
- Total de retiros bancarios.
- Total de abonos del auxiliar.
- Total de cargos del auxiliar.
- Movimientos conciliados automáticamente.
- Movimientos conciliados manualmente.
- Movimientos pendientes.
- Diferencias.
- Comisiones pendientes de registro.

# 8. Modelo de datos y auditoría

Mantener entidades independientes para:

1. Importaciones bancarias.
2. Movimientos del estado de cuenta.
3. Movimientos del auxiliar.
4. Aplicaciones a facturas de clientes.
5. Aplicaciones a facturas de proveedores.
6. Relaciones de conciliación banco-auxiliar.
7. Documentos XML relacionados.
8. Catálogo de cuentas bancarias y sus asociaciones contables.
9. Reglas de detección de comisiones.

Cada conciliación debe guardar, como mínimo:

- Empresa y cuenta bancaria.
- Identificador del movimiento bancario.
- Identificador del movimiento auxiliar.
- Fecha e importe de ambos movimientos.
- RFC de ambos registros, cuando exista.
- Método: automático exacto o manual.
- Versión del algoritmo y criterios aplicados.
- Usuario y fecha/hora.
- Estado actual.
- Referencia a la operación de reversión, si se deshace.

No borrar registros conciliados. Para corregir una aplicación, usar reversión controlada y conservar el historial.

# 9. Criterios de aceptación para pruebas

La versión de pruebas se considerará funcional cuando se demuestre que:

1. Se pueden cargar estado de cuenta y auxiliar bancario.
2. El auxiliar incluye el RFC cuando está disponible.
3. Se conservan las referencias a pólizas y XML.
4. El sistema identifica coincidencias exactas por fecha, importe y RFC.
5. Al ejecutar el algoritmo, las coincidencias únicas y seguras quedan conciliadas.
6. Los conciliados desaparecen de la lista de pendientes, pero permanecen en el historial.
7. Los casos con RFC faltante o candidatos duplicados no se concilian automáticamente.
8. Un ingreso puede aplicarse a varias facturas.
9. Un ingreso puede dejar una factura parcialmente cubierta.
10. Un ingreso puede quedar como abono disponible del cliente.
11. Un egreso puede cubrir varias facturas de proveedor.
12. Un egreso puede dejar una factura parcialmente cubierta.
13. No se exceden importes ni saldos pendientes.
14. Las comisiones bancarias sin registro pueden filtrarse y registrarse mediante vista previa y confirmación.
15. El alta de cuenta bancaria permite asociar una cuenta contable y sugerir su código agrupador SAT.
16. Los datos de una empresa no se mezclan con los de otra.
17. Ninguna operación modifica silenciosamente pólizas, XML o auxiliares originales.

# 10. Casos de prueba sugeridos para la sesión

| Caso | Estado de cuenta | Auxiliar | Resultado esperado |
|---|---|---|---|
| 1. Coincidencia exacta | Fecha, monto y RFC | Mismos datos | Conciliado automático |
| 2. Fecha distinta | Monto y RFC iguales | Fecha diferente | Pendiente/revisión |
| 3. Monto distinto | Fecha y RFC iguales | Importe diferente | Pendiente/revisión |
| 4. RFC distinto | Fecha y monto iguales | RFC diferente | No conciliar automáticamente |
| 5. RFC faltante | Fecha y monto iguales | Sin RFC | Revisión manual |
| 6. Duplicidad | Dos movimientos similares | Un candidato | Revisión, sin emparejar arbitrariamente |
| 7. Ingreso múltiple | Un depósito | Varias facturas | Distribución manual |
| 8. Ingreso parcial | Depósito menor al saldo | Una factura | Abono parcial |
| 9. Saldo a favor cliente | Depósito mayor/no asociado | Facturas no coinciden | Remanente o abono disponible |
| 10. Egreso múltiple | Un retiro | Varias facturas proveedor | Distribución manual |
| 11. Egreso parcial | Retiro menor al saldo | Una factura proveedor | Abono parcial |
| 12. Comisión | Cargo bancario sin póliza | Sin movimiento auxiliar | Filtro y registro asistido |
| 13. Reimportación | Mismo archivo dos veces | Movimientos existentes | Advertir y evitar duplicados |
| 14. Reversión | Movimiento conciliado | Relación existente | Revertir con historial, sin borrar |

# 11. Instrucción final al desarrollador

Antes de programar, revisar la arquitectura y las funciones existentes de GDM NEXO. Reutilizar componentes compatibles y evitar duplicar procesos.

Implementar esta especificación sin eliminar, sustituir ni alterar funcionalidades ajenas al módulo. Trabajar por etapas y entregar primero la pantalla, el mapeo de archivos, la incorporación del RFC al auxiliar, el algoritmo de coincidencias exactas y la vista de pendientes/conciliados.

Después implementar las aplicaciones parciales y múltiples, el filtro de comisiones y el alta simplificada de cuentas bancarias.

No generar pólizas automáticamente sin vista previa y confirmación del usuario. No modificar registros históricos. Toda acción debe ser trazable, reversible mediante controles autorizados y aislada por empresa.

**Prioridad para la primera sesión de pruebas:** validar importación real, RFC en el auxiliar, coincidencia automática exacta, ocultamiento de conciliados en pendientes y consulta del historial. Registrar observaciones antes de ampliar el alcance.
