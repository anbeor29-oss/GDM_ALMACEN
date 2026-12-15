# GDM NEXO — Prompt de refinamiento del normalizador del catálogo contable
## Proyecto piloto: RFC BEAO730829LJ0

**Ubicación:** Super Admin → Herramientas de integridad contable → Normalizador del catálogo  
**Alcance:** un contribuyente y un catálogo por ejecución.  
**Estado:** conservar íntegramente la herramienta ya existente en Super Admin; agregar el flujo «Simular» → revisión → «Aplicar permanentemente» con autorización.

## 1. Objetivo y alcance

Refinar el normalizador para analizar y ordenar el catálogo de cada empresa de manera independiente. Cada contribuyente puede utilizar un catálogo del SAT, uno propio o uno adaptado. Por ello, NEXO nunca debe asumir que dos clientes comparten máscara, jerarquía, numeración o distribución de cuentas.

El primer piloto se realizará exclusivamente con el contribuyente **RFC BEAO730829LJ0**. No modificar ni aplicar las reglas de este piloto a otros RFC.

El objetivo es ordenar la numeración, eliminar saltos artificiales y conservar la clasificación contable, los movimientos y los saldos históricos.

## 2. Separación entre código interno y código agrupador SAT

El motor debe distinguir claramente:

- **Código interno:** clave contable del contribuyente. Sus segmentos se separan siempre con guion `-`.
- **Código agrupador SAT:** dato independiente que puede contener puntos, por ejemplo `201.01`.

Reglas obligatorias:

- Nunca utilizar `.` como separador de la máscara del código interno.
- Utilizar `-` entre los segmentos del código interno.
- No convertir el código agrupador SAT en código interno ni viceversa.
- Conservar el agrupador SAT en su propio campo.
- Validar que el agrupador corresponda a la clasificación contable antes de renumerar.
- Aprender la máscara real de cada contribuyente; no asumir que todos usan la misma.

Ejemplo de datos distintos:
- Código interno: `2-10-05-001`
- Código agrupador SAT: `201.01`

## 3. Diagnóstico obligatorio del contribuyente piloto

Antes de modificar cualquier registro:

1. Recuperar y leer el catálogo completo del RFC seleccionado.
2. Identificar si el catálogo es SAT, propio o adaptado.
3. Detectar máscara, niveles jerárquicos y cuentas concentradoras.
4. Identificar las cuentas y subcuentas de proveedores.
5. Obtener el código agrupador SAT de cada cuenta.
6. Relacionar cada proveedor con su RFC e identificador interno.
7. Identificar cuentas auxiliares, pólizas y movimientos asociados.
8. Detectar saltos, rangos dispersos, cuentas fuera de secuencia y posibles duplicidades.
9. Distinguir errores reales de clasificaciones legítimas.
10. Presentar el diagnóstico antes de proponer cambios.

No comenzar la renumeración hasta terminar este análisis.

## 4. Caso de prueba: proveedores

La numeración observada presenta un rango disperso:

- Inicio observado: `2-10-00-100`
- Terminación observada: `2-10-09-900`

La estructura objetivo que se desea validar para este contribuyente es:

- Subcuenta propuesta: `2-10-05`
- Primera auxiliar: `2-10-05-001`
- Segunda auxiliar: `2-10-05-002`
- Tercera auxiliar: `2-10-05-003`
- Continuar de uno en uno: `2-10-05-004`, `2-10-05-005`, etc.

Código agrupador SAT indicado para este caso: `201.01`.

**Validación previa indispensable:** confirmar en el catálogo real que `2-10-05` sea la subcuenta correcta para los proveedores incluidos y que el agrupador `201.01` corresponda a esa clasificación. Si hay proveedores nacionales, extranjeros u otras clases, conservarlas separadas. No mezclar clasificaciones distintas en una sola secuencia.

La secuencia anterior es una propuesta específica del piloto, no una regla universal de NEXO.

## 5. Reglas de asignación secuencial

Una vez validada la estructura:

1. Identificar todos los proveedores que pertenecen a la clasificación aprobada.
2. Relacionar cada proveedor con su cuenta actual.
3. Verificar que no tenga ya otra cuenta activa para la misma función, salvo justificación contable documentada.
4. Definir un orden determinista para asignar los nuevos códigos. Preferir el orden de alta o el orden histórico documentado; si no existe, presentar el criterio para autorización.
5. Asignar `001`, `002`, `003` y siguientes, de uno en uno.
6. Evitar saltos artificiales en las nuevas cuentas.
7. No sobrescribir cuentas ocupadas.
8. No reutilizar códigos históricos sin comprobar su estado y sus referencias.
9. Si se agota la capacidad de la máscara, detenerse y solicitar una decisión. Nunca agregar segmentos o dígitos por iniciativa propia.

No renumerar cuentas válidas solo para llenar huecos. La reasignación debe limitarse a las cuentas cuya corrección haya sido diagnosticada y autorizada.

## 6. Reasignación de movimientos contables

Cambiar el código visible no es suficiente. Para cada cuenta que se renumere:

1. Identificar al proveedor por RFC e identificador interno.
2. Identificar cuenta origen y cuenta destino.
3. Localizar todas las pólizas y movimientos relacionados.
4. Conservar fechas, ejercicios, periodos y referencias.
5. Conservar cargos, abonos e importes originales.
6. Conservar conceptos, folios y UUID asociados.
7. Conservar relaciones con CFDI, complementos de pago y documentos vinculados.
8. Conservar centros de costos y dimensiones contables.
9. Actualizar las relaciones con la cuenta destino.
10. Verificar que no queden movimientos huérfanos ni referencias rotas.

La renumeración no debe cambiar importes, fechas, naturaleza de los movimientos ni contenido económico de las pólizas.

## 7. Identidad y trazabilidad

Cada cuenta debe conservar un identificador interno permanente, independiente del código contable visible.

No eliminar físicamente cuentas que tengan pólizas o movimientos históricos. Utilizar el mecanismo de cuenta sustituida, inactiva o histórica compatible con la arquitectura actual.

Generar una tabla de equivalencias que incluya:

- RFC del contribuyente.
- RFC e identificador del proveedor.
- Identificador interno de la cuenta.
- Código anterior y código nuevo.
- Código agrupador SAT.
- Número de pólizas y movimientos afectados.
- Motivo del cambio.
- Fecha, usuario y proceso de normalización.

## 8. Cuentas duplicadas

El normalizador puede señalar posibles duplicidades, pero en esta etapa no debe sustituir ni fusionar el motor independiente de detección de cuentas duplicadas.

Si dos cuentas parecen corresponder al mismo proveedor:

- Mostrar ambas cuentas, sus RFC, movimientos y saldos.
- Determinar si es duplicidad real o separación contable legítima.
- No fusionarlas automáticamente.
- Enviar el caso a revisión y autorización.

La integración con el detector de duplicidades se realizará posteriormente.

## 9. Reconstrucción y validación de saldos

Después de una renumeración autorizada, recalcular:

- Saldos iniciales y finales.
- Cargos y abonos del periodo.
- Saldos por ejercicio y periodo.
- Saldos auxiliares y concentradoras.

Comprobar que:

- La suma global de cargos y abonos no cambie.
- La balanza conserve su equilibrio.
- Los saldos de proveedores coincidan antes y después, considerando la equivalencia entre cuentas.
- Los auxiliares correspondan a sus concentradoras.
- Los estados financieros mantengan los mismos importes.
- No existan movimientos sin cuenta válida.

La normalización cambia la organización del catálogo, no la realidad económica ni los importes históricos.

## 10. Seguridad y ubicación en Super Admin

Mantener la herramienta exclusivamente en:

`Super Admin → Herramientas de integridad contable → Normalizador del catálogo`

Separar permisos para consultar, diagnosticar, simular, autorizar, ejecutar y revisar bitácoras. El modo predeterminado será **Solo diagnóstico**.

Antes de ejecutar, mostrar:

- RFC y origen del catálogo.
- Máscara y jerarquía detectadas.
- Clasificación y agrupador SAT.
- Cuentas actuales y propuestas.
- Proveedores afectados.
- Pólizas y movimientos afectados.
- Saldos antes y saldos esperados después.
- Advertencias, conflictos y nivel de certeza.

Toda ejecución requiere respaldo verificable, simulación aprobada, autorización explícita, transacción controlada, validación posterior y bitácora completa. Si hay ambigüedad, no modificar automáticamente.

## 11. Alcance limitado del piloto

En esta primera prueba:

- Trabajar únicamente con `BEAO730829LJ0`.
- Evaluar únicamente la clasificación de proveedores indicada.
- No modificar otros RFC.
- No normalizar otras familias de cuentas sin autorización expresa.
- No aplicar la estructura `2-10-05-001` como regla fija para otros contribuyentes.
- No integrar todavía el normalizador al proceso automático de carga o recuperación de catálogos.
- No fusionar todavía los motores de duplicidad.

El propósito es demostrar que el motor puede ordenar un catálogo real sin alterar la información contable.

## 12. Criterios de aceptación

El piloto será satisfactorio solo si:

1. Analiza exclusivamente el RFC seleccionado.
2. Reconoce el guion como separador del código interno.
3. Distingue el código interno del agrupador SAT.
4. Valida la correspondencia de `201.01`.
5. Confirma que `2-10-05` sea la subcuenta correcta antes de usarla.
6. Propone la secuencia `2-10-05-001`, `002`, `003` y siguientes cuando corresponda.
7. Presenta equivalencias completas entre cuentas anteriores y nuevas.
8. Conserva todos los movimientos y relaciones de proveedores.
9. Reconstruye correctamente los saldos.
10. Mantiene sin cambios los importes de pólizas, balanza y estados financieros.
11. Genera bitácora verificable.
12. Permite revertir el proceso de forma segura si falla una validación.

## 13. Etapas de implementación

**Etapa 1 — Auditoría:** analizar el catálogo, máscara, agrupadores, proveedores, pólizas y relaciones. No modificar datos.

**Etapa 2 — Diagnóstico:** mostrar cuentas actuales, saltos, irregularidades y propuesta de secuencia.

**Etapa 3 — Simulación:** generar tabla de equivalencias, movimientos afectados y saldos esperados sin guardar cambios.

**Etapa 4 — Ejecución controlada:** con respaldo y autorización, renumerar las cuentas aprobadas y reasignar movimientos mediante transacciones.

**Etapa 5 — Auditoría posterior:** comparar balanza, auxiliares, saldos y estados financieros antes y después.

**Etapa 6 — Evaluación:** solo después de aprobar el piloto, estudiar su aplicación a otros catálogos, siempre con diagnóstico individual.

## 14. Integración futura

Mantener separados por ahora:

1. Normalizador y organizador del catálogo.
2. Detector de cuentas duplicadas.
3. Motor de prevención de pólizas y movimientos duplicados.

En una fase posterior se podrá desarrollar un **Motor Central de Integridad Contable NEXO** que coordine validación de máscaras, jerarquías, agrupadores SAT, secuencias, duplicidades, terceros, pólizas y reconstrucción de saldos.

No fusionar todavía los componentes ni permitir que una herramienta modifique datos fuera de su responsabilidad.


## Instrucción adicional prioritaria: conservar lo existente y agregar el botón «Simular»

**No reconstruir, reemplazar, mover ni eliminar la herramienta que ya está desarrollada en Super Admin.** Se debe conservar íntegramente todo lo que ya existe: interfaz, funciones, permisos, componentes, lógica, consultas, reportes, bitácoras y demás avances implementados.

El alcance de este ajuste es refinar la herramienta existente y agregar un botón claramente identificado como **«Simular»**. No crear una herramienta paralela ni duplicar funcionalidades.

### Flujo de trabajo requerido

1. El administrador abre la herramienta existente en Super Admin y selecciona el contribuyente piloto `BEAO730829LJ0`.
2. El motor analiza el catálogo y prepara la propuesta de normalización, sin modificar datos.
3. El administrador pulsa **«Simular»**.
4. La simulación presenta el resultado que tendría la normalización, incluyendo:
   - Cuentas actuales y códigos propuestos.
   - Relación de proveedores afectados.
   - Código agrupador SAT de cada cuenta.
   - Equivalencias cuenta origen → cuenta destino.
   - Pólizas y movimientos que se reasignarían.
   - Saldos antes y saldos proyectados después.
   - Validación de cargos, abonos y balanza.
   - Alertas, conflictos y cuentas que no deben modificarse.
5. El administrador revisa el resultado completo. La simulación no debe escribir cambios en el catálogo, pólizas, movimientos ni saldos productivos.
6. Si el resultado es correcto, el administrador pulsa **«Aplicar permanentemente»** y confirma expresamente la operación.
7. Solo entonces se ejecuta la normalización real, con respaldo verificable, transacción controlada y bitácora.
8. Al terminar, el sistema realiza las validaciones posteriores y presenta un reporte comparativo del resultado real contra la simulación.

### Reglas del botón «Simular»

- Debe reutilizar la lógica real de normalización; no generar una simulación visual o aproximada.
- Debe calcular las mismas asignaciones, movimientos y reconstrucción de saldos que se ejecutarían en la aplicación definitiva.
- No debe modificar datos productivos ni reservar números de cuenta de forma permanente.
- Debe identificar si los datos cambiaron después de la simulación. Si cambió el catálogo, las pólizas o los movimientos, invalidar la simulación y exigir una nueva.
- Debe generar un identificador de simulación, fecha, usuario y versión/huella del estado analizado.
- Debe permitir consultar nuevamente el resultado de la simulación antes de aplicar.
- Si detecta conflictos, ambigüedad o diferencias contables, no habilitar la aplicación para los elementos afectados.

### Reglas del botón «Aplicar permanentemente»

- Mostrarlo únicamente después de una simulación válida y revisable.
- Exigir confirmación explícita del administrador autorizado.
- Verificar que el estado de los datos siga siendo el mismo que se simuló.
- Crear o verificar un respaldo recuperable antes de comenzar.
- Ejecutar los cambios en una transacción controlada; si falla una validación crítica, cancelar o revertir la operación completa.
- Registrar cuentas anteriores y nuevas, movimientos afectados, usuario, fecha, simulación aprobada y resultado.
- Reconstruir y validar saldos después de aplicar.
- No borrar físicamente las cuentas históricas ni alterar importes de pólizas.

**La simulación es una vista previa sin efectos permanentes. La aplicación permanente es una acción separada, deliberada y autorizada.**

### Criterio de aceptación adicional

Se considerará correcto este ajuste si la herramienta existente permanece intacta y el nuevo flujo permite:

- Analizar sin modificar.
- Pulsar «Simular» y revisar exactamente qué ocurriría.
- Corregir o descartar la propuesta sin efectos en los datos.
- Aplicar permanentemente solo después de la revisión y autorización.
- Verificar que el resultado aplicado coincide con la simulación aprobada.

## 15. Instrucción final al equipo de desarrollo y a la IA

Primero auditar la arquitectura y el catálogo del RFC `BEAO730829LJ0`. No programar una renumeración general ni modificar datos productivos durante el diagnóstico.

Entregar antes de ejecutar:

1. Diagnóstico del catálogo.
2. Máscara y jerarquía detectadas.
3. Validación del agrupador `201.01`.
4. Relación de proveedores y cuentas actuales.
5. Propuesta de renumeración.
6. Tabla de equivalencias.
7. Pólizas y movimientos afectados.
8. Simulación de saldos antes y después.
9. Riesgos y validaciones pendientes.

Esperar autorización expresa antes de ejecutar.

**REGLA DE ORO:** cada contribuyente tiene su propio catálogo. NEXO debe analizarlo individualmente, respetar su clasificación, utilizar guiones como separadores del código interno, ordenar las cuentas sin saltos artificiales y trasladar sus movimientos sin alterar la historia contable.

**El objetivo del piloto no es imponer un catálogo universal: es demostrar que NEXO puede ordenar correctamente el catálogo particular de un contribuyente y aprender de esa experiencia sin afectar a los demás.**
