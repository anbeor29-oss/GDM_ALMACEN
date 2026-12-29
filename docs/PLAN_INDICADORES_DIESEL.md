# Plan: tablas anuales 2026/2027 y estímulo fiscal al diésel en Indicadores económicos

**Origen:** especificación `E:\Banco\GDM_NEXO_Indicadores_Economicos_2026_2027.md`.
**Fecha del análisis:** 27/12/2026. Rama `erp-unificado`, último commit revisado `0760db6`.
**Qué es este documento:** el plan que pide la propia especificación («Presenta un plan de cambios antes de implementar»).
**No trae código ni migraciones aplicadas.** Tampoco trae cifras fiscales: las cifras de 2026/2027 entran por el mecanismo descrito aquí, cada una con su fuente, y una persona las aprueba.

> Regla del documento: toda cifra fiscal que no se haya cotejado contra su publicación oficial se escribe **«Pendiente de verificar»**. Este plan cita números de acuerdo, códigos de nota y fechas del DOF, porque son datos de identificación y se pueden comprobar. No cita porcentajes, cuotas ni importes.

---

## 1. Lo que ya existe

### 1.1 Pantalla de Indicadores económicos

| Pieza | Dónde | Qué hace |
|---|---|---|
| Ruta de la pantalla | `frontend/src/ErpPrivado.tsx:266` → `contabilidad/indicadores` dentro de `ModuleRoute module="contabilidad"` | La ruta visible es **`/contabilidad/indicadores`**. `/accounting/indicadores` es sólo el prefijo de la API. |
| Menú | `frontend/src/components/Layout.tsx:728` | «Indicadores económicos», en el grupo de Contabilidad. |
| Página | `frontend/src/pages/contabilidad/Indicadores.tsx` (688 líneas) | Bloques en este orden: INPC (≈l. 80–165), `EjerciciosAnuales` (UMA/SM/UMI, l. 339), `HerramientasFiscales` (recargos, ajuste anual por inflación, pérdida fiscal; l. 192), `FuentesOficiales` (l. 466), `EditorEjercicio` (l. 500). **La sección del diésel va después de `<HerramientasFiscales />` (l. 167), al final de la página.** |
| Cliente API | `frontend/src/services/api.ts:2288-2335` | `getIndicadores`, `getUmaPropuesta`, `getSalariosConasami`, `guardarEjercicioIndicadores`, `confirmarEjercicioIndicadores`, `getInpcSerie`, `actualizarInpc`, `importarInpcArchivo`, `actualizacionRecargos`, `ajusteInflacion`. |
| Servicio | `backend/src/modules/accounting/indicadores.service.ts` (604 líneas) | `resumen()` l. 43, `FUENTES_INDICADORES` l. 80, `propuestaUma()` l. 126, descarga del INPC desde INEGI y Banxico (`actualizarInpc()` l. 339), importación desde archivo (l. 402), recargos (l. 516), ajuste anual (l. 568), pérdida fiscal (l. 582). |
| Rutas | `backend/src/modules/accounting/accounting.routes.ts:146-279` | Las lecturas sólo piden el módulo; `salarios-conasami`, `tarifa-art96` e `inpc/*` piden `authorize('ADMIN','SUPER_ADMIN')`; `PUT ejercicio/:anio` y `POST ejercicio/:anio/confirmar` piden `authorize('SUPER_ADMIN')`. Todo el router se monta en `backend/src/app.ts:292` con `...gated('contabilidad')`, que equivale a `authenticateToken + requireModule('contabilidad')`. |
| Fuentes oficiales | `backend/src/modules/nomina/fuentes-oficiales.service.ts` | Sirve de precedente para el diésel. Baja el PDF de CONASAMI sólo de dominios `gob.mx` y por HTTPS, y lee la tarifa del Art. 96 de un PDF que sube el usuario. **No guarda nada: PROPONE con evidencia, y una persona confirma.** |

Cosas que ya hay en la pantalla y que **no siguen las convenciones**. Las anoto para no copiarlas en lo nuevo. No se corrigen en este trabajo:
- `Indicadores.tsx:174` calcula `hoyYmd` con `toISOString()`, que da el día en UTC; después de las 18:00 en México ya es mañana. Además las l. 256-257 usan `<input type="date">` en lugar de `CampoFecha`.
- `indicadores.service.ts` lee `valor::float` (l. 30, 37, 50). En lo nuevo los importes viajan como texto NUMERIC y nunca como float.

### 1.2 Nómina → Parámetros y tablas anuales

| Tabla / pieza | Esquema real (verificado con `\d` en `gdmnexo_dev`) | Estado de 2026 y 2027 en la base local |
|---|---|---|
| `nomina_ejercicios`: un renglón por año. La crea `2026-08-17b_nomina_motor.sql:83`; la UMI viene de `2026-08-18a_umi_infonavit.sql`. | `anio` PK, `uma_diaria`, `uma_mensual`, `smg_general`, `smg_frontera`, `umi_diaria` NUMERIC(10,2), `fuente` TEXT, `confirmado`, `confirmado_por`, `confirmado_at`. **No tiene `uma_anual`** (se deriva). Cuatro de las columnas son NOT NULL y tienen CHECK de positivo. | 2026: confirmado. 2027: **sin confirmar**. |
| `nomina_tarifa_isr` | `(anio, periodicidad, renglon)` UNIQUE; periodicidades MENSUAL, QUINCENAL y SEMANAL; columnas `presunta` y `fuente` (desde `2026-12-15_ejercicio_2027_art152.sql`, que el 29/12/2026 reemplazó a la presunta). | 2026: 3×11 renglones, cotejados. 2027: 3×11 renglones, iguales a 2026 por el art. 152 LISR (ya no presuntos). |
| `nomina_subsidio` | Igual que la tarifa, más `vigente_desde`, `vigente_hasta` y `porcentaje_uma`. | 2026: 2 renglones, con vigencias. 2027: **1 renglón presunto** (enero). |
| `nomina_cuotas_imss` / `nomina_cuotas_cv_patron` (`2026-08-18g_cuotas_patronales.sql:31,71`) | Un renglón por año más la escalera de CV patronal por rangos de UMA. | 2026: confirmado, 8 rangos. **2027: no existe ningún renglón.** |
| `fiscal_inpc` (`2026-09-17_fiscal_inpc.sql`) | `(anio, mes)` PK, `valor` NUMERIC(14,6), `base`, `fuente`, `updated_at`. | 140 meses, de 01/2015 a 08/2026 en la base local. |
| `fiscal_tasa_recargos` (`2026-09-17b…`, `2026-11-26_recargos_2027.sql`) | `anio` PK, `tasa_mora`, `fuente`. | 2026 y 2027 cargados; el campo fuente de 2027 dice «LIF 2027 … DOF 13-11-2026». |
| Tablas ISR de consulta | `backend/src/modules/nomina/tablas-isr.data.ts`, en pantalla en `NominaParametros.tsx:481` (`TablasPorPeriodo`) | Las tablas por periodo, las acumuladas por mes y la anual; son de sólo lectura. |
| Servicio de ejercicios | `backend/src/modules/nomina/ejercicios.service.ts`: `cargar(anio, alDia)` l. 34 (el subsidio se elige por `alDia` y su vigencia), `revisar` l. 144, `guardar` l. 283, `confirmar` l. 377 | La UMA **no tiene vigencia dentro del año**: hay un solo valor por ejercicio. |
| Pantalla | `frontend/src/pages/nomina/NominaParametros.tsx` (ruta `ErpPrivado.tsx:208`, menú `Layout.tsx:690`) | Panel fiscal por año, «Dónde se actualizan» y las tablas por periodo. |

**Qué decía la memoria sobre 2027 y qué hay en realidad** (`2026-12-08b_salario_minimo_2027.sql`):
- **Sí cuadra:** salario mínimo general $348.12 y frontera $462.91. Fuente: CONASAMI, boletín 09/2026 del 07/12/2026. El ejercicio está `confirmado = false`.
- **No cuadra «sin UMA».** Por los NOT NULL, la migración siembra la UMA de 2026 en el renglón de 2027 y lo dice en el comentario y en `fuente`: es la UMA que rige en enero de 2027. La UMI se sembró con el valor congelado desde 2024.
- **No cuadra «sin tarifa ni subsidio».** La migración `2026-12-15_ejercicio_2027_art152.sql` (reemplazó el 29/12/2026 a la presunta, ya eliminada) siembra la tarifa del Art. 96 de 2027 igual a la de 2026 por el art. 152 LISR, **sin** marca de presunta; el subsidio 2027 lo siembra `2027-01-01c` desde el decreto del DOF. Lo que sí falta en 2027 son las **cuotas IMSS**.
- **Conclusión:** la intención (2027 no se da por bueno hasta cotejarlo) se cumple con banderas (`confirmado` y `presunta`), no dejando campos vacíos. El plan respeta ese mecanismo.

### 1.3 Crons

Todos usan `node-cron` ^4.6.0 y la zona `America/Mexico_City`. Se registran en `backend/src/index.ts:47-150` con `import()` dinámico dentro de `try/catch`, y las banderas se leen con `banderaEncendida` y `banderaApagada` (`backend/src/utils/env-flag.ts`).

| Cron | Archivo | Bandera | Horario |
|---|---|---|---|
| Cierre mensual | `jobs/billing-cron.ts` | `ENABLE_BILLING_CRON` | varios |
| Tipo de cambio | `jobs/exchange-rate-cron.ts:87` | siempre registrado | 05:30 diario, más una carga a los 20 s del arranque |
| Inventario | `jobs/inventory-cron.ts` | `ENABLE_INVENTORY_CRON` | — |
| Auditoría CFDI | `jobs/auditoria-cron.ts:43` | `ENABLE_AUDITORIA_CRON` (encendido salvo `false`) | 04:00 |
| Padrón 69-B | `jobs/lista-69b-cron.ts` | `ENABLE_69B_CRON` | domingo 03:30 |
| Descarga SAT | `jobs/sat-descarga-cron.ts` | `ENABLE_SAT_DESCARGA_CRON` | — |
| Limpieza SAT | `jobs/sat-limpieza-cron.ts` | `ENABLE_SAT_LIMPIEZA_CRON` (encendido salvo `false`) | 06:30 |
| Depreciación | `jobs/depreciacion-cron.ts:81` | `ENABLE_DEPRECIACION_CRON` | día 1, 03:00 |
| **INPC** | `jobs/inpc-cron.ts:42` | `ENABLE_INPC_CRON` + `INEGI_TOKEN` | días 10, 11, 24 y 25 a las 04:00 |
| Cumplimiento | `jobs/compliance-cron.ts:48` | `ENABLE_COMPLIANCE_CRON` | lunes 05:30 |
| Buzón | `jobs/buzon-cron.ts:113` | `ENABLE_BUZON_CRON` | lunes 06:00 |

Hay un precedente de **bitácora de ejecución**: `exchange_rate_log` (id, ejecutado_en, resultado, detalle, origen CRON/MANUAL). Hay un precedente de **configuración guardada en la base y editable en pantalla**: `banxico_config` (un solo renglón, `updated_by`).

### 1.4 Super Admin y permisos

- **Backend:** los routers `/admin/*` se montan en `app.ts:239-252`. El guard está en `backend/src/modules/admin/admin.middleware.ts`: `requireSuperAdmin` y `audit(req, {action, targetKind, targetId, payload})`, que escribe en `audit_log` sin bloquear la operación (`target_id` es **uuid**). Ejemplos de router: `admin-vigencias.routes.ts` (sólo lectura) y `satgo.routes.ts` (escribe y audita).
- **Frontend:** las rutas `admin/*` van en `ErpPrivado.tsx:279-295` con `<SuperAdminRoute>`; el menú «Plataforma» está en `Layout.tsx:855-875`.
- **Roles:** SUPER_ADMIN, ADMIN, MANAGER y USER. `authorize(...roles)` está en `middleware/authentication.ts:295`.
- **Módulos:** `requireModule(mod)` en `middleware/permissions.ts:162`, que deja pasar siempre a SUPER_ADMIN; el atajo `gated(mod)` está en `app.ts:92`.
- **Capacidades finas:** `requireCapability` y `requireAnyCapability` (`authentication.ts:331,369`) contra el catálogo de `modules/auth/capabilities.ts:17-36` (`producto:manage`, `contabilidad:cerrar`, etc.). No hay ninguna capacidad fiscal ni de plataforma, y no hace falta crear una (ver §5, P4).

### 1.5 IEPS y combustibles

- **El IEPS existe como impuesto del CFDI:** `invoice_items.ieps_rate` e `ieps_amount`, `invoices.tax_ieps`, `products.applies_ieps`; presets «IEPS por Tasa» e «IEPS por Cuota fija ($/unidad), combustibles» en `frontend/src/pages/Products.tsx:889-892`; además `build-cfdi-json.service.ts`, `pdf-impuestos.ts` y `retenciones-xml.ts`. **Es el IEPS que factura el cliente, no un catálogo de cuotas.**
- **El diésel existe como fuente de energía de Producción:** `modules/produccion/recursos.service.ts:657` (`DSL`), `energia.ts` y la pantalla `Energia.tsx`. Pertenece al módulo de Producción, que es **opcional**, y no se debe usar como dependencia aquí.
- **Mapeo contable de gastos:** `/COMBUSTIBLES?|GASOLINA/ → .48` en `accounting/mapeador-sat.service.ts:232`.
- **CFDI recibidos:** `cfdi_recibidos.xml` (TEXT) guarda el XML completo, así que se pueden sacar los conceptos de combustible (ClaveProdServ e importes) para la integración de la fase 7. La clave exacta del diésel en `c_ClaveProdServ` queda **Pendiente de verificar**: la base local sólo trae 7 claves de ese catálogo.
- **Vehículos:** `cp_vehiculos` (Carta Porte) sirve como punto de enganche para el «control de unidades».
- **No hay nada** de estímulo semanal, de cuotas IEPS de combustibles por año ni de lectura del DOF. `grep -i "estimulo|diésel|dof.gob"` en `backend/src` sólo da los usos anteriores.

### 1.6 Utilidades que hay que respetar

- **Fechas:** `backend/src/utils/fecha-mx.ts` trae `fechaMx()` (DD/MM/AAAA), `enMexico(col)` para `timestamptz` y `HOY_MX` = `(NOW() AT TIME ZONE 'America/Mexico_City')::date`.
- **Avisos:** `frontend/src/utils/avisos.ts:35,39` (`avisar` y `confirmar`).
- **Componentes:** `CampoFecha.tsx`, `ComboBuscable.tsx` y `ComboCatalogo.tsx` en `frontend/src/components/`; `claseOpcion` en `@/utils/coloresOpciones`.
- **Aritmética exacta:** existe en `backend/src/modules/produccion/unidades.ts:439` (`_interno = { aEntero, aTexto, mul, div, ESCALA }`, BigInt con 18 decimales). **No conviene importarla desde Contabilidad**, porque ataría Indicadores al módulo opcional de Producción, que además está en obra en otra sesión. Para este trabajo basta con hacer las cuentas **en SQL NUMERIC** y devolverlas como texto. Si más adelante se quiere en TypeScript, se mueve a `backend/src/utils/` en un cambio coordinado.
- **Migraciones:** `backend/scripts/migrate-up.js` aplica cada `.sql` una sola vez, en orden alfabético, y lo registra en `schema_migrations`. **No hay migraciones *down***. La reversión se documenta como un SQL aparte en el comentario de cada migración (ver §3).
- **Pruebas:** backend con Jest (`*.test.ts` junto al código).

---

## 2. Brecha contra la especificación

Clave: ✅ ya se cumple · 🟡 parcial · ❌ falta · ⚠️ choca con lo que existe.

### §2 Tablas anuales

| Requisito | Estado | Comentario |
|---|---|---|
| Registros independientes por ejercicio, sin sobrescribir | ✅ | Todas las tablas tienen llave por `anio`. Lo que se sobrescribe **dentro** de un año (UPSERT del INPC, `guardar` del ejercicio) no deja historia de valores anteriores, salvo lo que registra `audit_log` cuando se edita desde las rutas. |
| Salario mínimo general y ZLFN | ✅ | `nomina_ejercicios.smg_*`. |
| UMA diaria, mensual y anual con vigencia efectiva | 🟡 ⚠️ | Hay diaria y mensual; la anual se calcula al vuelo en `propuestaUma`. **No hay vigencia efectiva**: la UMA de N entra el 01/02 y en enero rige la de N−1. Hoy eso se resuelve sembrando la UMA anterior en el renglón de N (2027). **Choca** con «vigencia efectiva» si se quisiera una UMA por fecha en el motor de nómina; cambiar eso toca el cálculo y queda fuera (ver P5). |
| INPC mensual | ✅ | `fiscal_inpc`, se baja solo del INEGI o de Banxico. Falta mostrar la fuente y la fecha de publicación de cada mes, y filtrar por ejercicio. |
| Tablas ISR con periodicidad | ✅ | `nomina_tarifa_isr.periodicidad` más `tablas-isr.data.ts`. |
| Subsidio y sus reglas | ✅ | `nomina_subsidio` con vigencias y `porcentaje_uma`. |
| Cuotas de seguridad social | 🟡 | 2026 sí; **2027 no existe**. |
| Cuotas IEPS de combustibles y estímulos | ❌ | No hay nada. |
| Fuente oficial, vigencia, fecha de publicación y estado de validación **por dato** | 🟡 | Hoy hay `fuente` (texto libre) y `confirmado` o `presunta` **por año o por tabla**. No hay URL estructurada, ni fecha de publicación, ni vigencia del dato, ni un estado de varios valores. |
| «Pendiente de publicación» si aún no se publica | ❌ | La pantalla muestra el número sembrado con el triángulo de «sin confirmar», pero no distingue «presunto» de «pendiente de publicación». |

### §3 Interfaz: sección de diésel al final de Indicadores — ❌ toda

No hay tarjeta de vigencia, tabla histórica, filtros ni el aviso «Sin información vigente validada».

### §4 Histórico semanal — ❌

Un registro por combustible y por publicación. Ver el modelo en §3, fase 1.

### §5 Actualización automatizada — ❌ (con precedentes)

Están el patrón de cron con bandera, la bitácora (`exchange_rate_log`), la doctrina de «proponer y no aplicar» (`fuentes-oficiales.service.ts`) y la descarga con lista blanca de dominios. Falta todo lo específico del DOF: cliente, detector, extractor, validador, deduplicación, estado pendiente y aprobación.

### §6 Modelo de datos — ⚠️ adaptaciones necesarias

- `id BIGINT` → **UUID** (`uuid_generate_v4()`), que es la convención del proyecto y es obligatorio para enlazar con `audit_log.target_id uuid`.
- `TIMESTAMP` → `TIMESTAMPTZ DEFAULT NOW()` en las columnas nuevas, para poder leerlas con `enMexico()`.
- Porcentaje en **escala 0–100** con `NUMERIC(9,4)`. Así lo publica el DOF (por ejemplo, «Porcentaje de Estímulo» en el Artículo Primero; ver §4) y así trabaja `nomina_tarifa_isr.porcentaje`.
- Importes por litro en `NUMERIC(14,6)`, como en la especificación. El DOF publica 4 decimales.
- `UNIQUE (numero_acuerdo, combustible, fecha_inicio, fecha_fin)` → se agrega `version` para las correcciones (ver fase 1).
- `combustible VARCHAR(80)` → clave controlada (`DIESEL`, `GASOLINA_MENOR_91`, `GASOLINA_MAYOR_IGUAL_91`) más el texto literal del DOF en otra columna. La especificación habla de «diésel», pero **el acuerdo semanal trae tres combustibles en la misma publicación**. Guardarlos todos cuesta lo mismo y la especificación lo pide en §4 («guardar cada uno por separado»). La pantalla enseña el diésel primero.

### §7 Super Admin — ❌

Hay guard, auditoría y menú; falta la pantalla.

### §8 Calculadora — ❌

Advertencia de fondo: el **fundamento** que citan los acuerdos semanales son el Decreto del DOF del 27/12/2016 (estímulos en materia de IEPS aplicables a combustibles) y el Decreto del DOF del 04/03/2022 (estímulos complementarios). Quién se beneficia del estímulo semanal, y si un comprador de diésel puede usar el importe resultante, es una cuestión legal: **Pendiente de verificar contra el texto de ambos decretos**. La calculadora se presenta como **estimación informativa**, separada del acreditamiento de IEPS del diésel que prevé la Ley de Ingresos de la Federación. La especificación pide no confundirlos, y el texto de la LIF 2027 que corresponde también queda **Pendiente de verificar**.

### §9 Integración — ❌

Los puntos de enganche existen: `cfdi_recibidos.xml`, tesorería, contabilidad y `cp_vehiculos`. Se deja para la fase 7 y sólo con trazabilidad, **sin pólizas automáticas**.

### §10 Fuentes oficiales — 🟡

`FUENTES_INDICADORES` ya enlaza INEGI, CONASAMI e INFONAVIT. Faltan el DOF, el SIDOF y el SAT (Anexo 8), cada uno con su enlace.

### §11 Pruebas — ❌

Se proponen en la fase 8.

---

## 3. Plan de cambios por fases

Convención de nombres de migración: `AAAA-MM-DD<letra>_<tema>.sql`. **Antes de crear cada archivo hay que ver con `ls` las letras que ya ocupó la sesión de Producción.** Al cerrar este análisis ya había creado, sin commitear, `2026-12-28a_modulo_produccion.sql` y `2026-12-28b_cierre_ordenes.sql`, así que los nombres de abajo usan **29/12/2026**. Si la fecha choca de nuevo, se recorre y se conserva el orden.

Esa misma sesión tiene sin commitear cambios en `app.ts`, `middleware/permissions.ts` y `auth/capabilities.ts`. **Los números de línea de §1 para esos tres archivos son los del commit `0760db6`** y pueden moverse.

Todas las migraciones son **aditivas**: `CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, ningún `DROP`, ningún `UPDATE` de valores fiscales existentes. Cada una lleva en su comentario de cabecera un bloque **«REVERSIÓN»** con el SQL exacto para deshacerla (`DROP TABLE … ;` en orden inverso de dependencias y `DELETE FROM schema_migrations WHERE filename = '…'`), para ejecutarlo a mano y sólo si hace falta.

### Fase 0: fijar la fuente y armar fixtures (sin tocar la base)

- Guardar en `backend/src/modules/fiscal-dof/__fixtures__/` **copias de respuestas reales del SIDOF**: un día con acuerdos (24/12/2026), un día sin ellos, una nota de estímulo semanal, la nota de cuotas anuales 2027 y una respuesta de error o vacía. Así las pruebas no dependen de la red.
- Extraer a mano **un** acuerdo, cotejarlo campo por campo contra la publicación y escribir las reglas de extracción que salgan. Todavía no se carga nada.

### Fase 1: modelo de datos (migraciones)

**`2026-12-29a_fiscal_dof_publicaciones.sql`**: el documento de respaldo y la bitácora.
```text
fiscal_dof_publicacion
  id uuid PK · dof_codigo BIGINT UNIQUE (codNota del DOF) · fecha_dof DATE · edicion ('MAT','VES','EXT')
  titulo TEXT · organismo TEXT · tipo ('ESTIMULO_SEMANAL','CUOTAS_IEPS_ANUAL','FRONTERA_NORTE','FRONTERA_SUR','OTRO')
  url_dof TEXT (enlace humano) · url_sidof TEXT · contenido_html TEXT · contenido_sha256 CHAR(64)
  estado_extraccion ('PENDIENTE','EXTRAIDO','ERROR','NO_APLICA') · error TEXT
  corrida_id uuid FK · detectado_at TIMESTAMPTZ

fiscal_dof_corrida            (como exchange_rate_log, con más detalle)
  id uuid PK · origen ('CRON','MANUAL') · usuario_id uuid NULL · iniciada_at / terminada_at TIMESTAMPTZ
  desde DATE · hasta DATE (días del DOF consultados)
  resultado ('OK','SIN_NOVEDAD','ERROR_FUENTE','ERROR_EXTRACCION','PARCIAL')
  publicaciones_detectadas INT · registros_nuevos INT · duplicados INT · detalle TEXT

fiscal_dof_config             (un solo renglón, como banxico_config)
  id=1 · activo BOOLEAN · hora TEXT ('HH:MM', México) · dias_atras INT · updated_by · updated_at
```
Reversión: `DROP TABLE fiscal_dof_publicacion, fiscal_dof_corrida, fiscal_dof_config;`

**`2026-12-29b_estimulo_combustibles.sql`**: el estímulo semanal (es el `diesel_fiscal_stimulus` de la especificación, adaptado).
```text
fiscal_estimulo_combustible
  id uuid PK · publicacion_id uuid FK → fiscal_dof_publicacion
  ejercicio INT (año de fecha_inicio) · combustible VARCHAR(30) CHECK IN (...) · combustible_dof TEXT
  fecha_inicio DATE · fecha_fin DATE · CHECK (fecha_fin >= fecha_inicio)
  porcentaje_estimulo NUMERIC(9,4)  CHECK 0..100   -- ESCALA 0-100, como el DOF
  cuota_ieps NUMERIC(14,6) NULL     -- la del acuerdo ANUAL; el semanal no la trae
  estimulo_por_litro NUMERIC(14,6) · estimulo_complementario NUMERIC(14,6) NULL · cuota_disminuida NUMERIC(14,6)
  numero_acuerdo VARCHAR(100) NOT NULL · fecha_publicacion DATE NOT NULL · url_fuente TEXT NOT NULL
  estado_validacion VARCHAR(20) DEFAULT 'PENDIENTE' CHECK IN ('PENDIENTE','APROBADO','RECHAZADO','SUSTITUIDO')
  version INT DEFAULT 1 · sustituye_a uuid NULL FK self
  avisos_validacion JSONB (lo que el validador no pudo cuadrar)
  es_prueba BOOLEAN DEFAULT false   -- datos de prueba claramente marcados (§12.7 de la especificación)
  aprobado_por uuid · aprobado_at TIMESTAMPTZ · created_by uuid · created_at / updated_at TIMESTAMPTZ
  UNIQUE (numero_acuerdo, combustible, fecha_inicio, fecha_fin, version)
  INDEX (combustible, fecha_inicio, fecha_fin) WHERE estado_validacion = 'APROBADO'

fiscal_estimulo_auditoria
  id uuid · estimulo_id uuid FK · accion ('CREADO','CORREGIDO','APROBADO','RECHAZADO','SUSTITUIDO','SIMULADO')
  campo TEXT NULL · valor_anterior TEXT · valor_nuevo TEXT · justificacion TEXT
  CHECK (accion NOT IN ('CORREGIDO','RECHAZADO','SUSTITUIDO') OR length(trim(justificacion)) > 0)
  usuario_id uuid · at TIMESTAMPTZ
```
- **Traslapes:** un trigger `plpgsql` rechaza aprobar un registro cuyo rango `[fecha_inicio, fecha_fin]` se encime con otro APROBADO del mismo combustible y que no sea el que sustituye. Se usa trigger y no `EXCLUDE USING gist`, porque eso pide la extensión `btree_gist`: está *disponible* en la base local pero no instalada, y no está confirmado que Render permita `CREATE EXTENSION` (ver P6).
- **Correcciones:** un registro APROBADO **nunca se edita**. Corregirlo crea `version + 1` con `sustituye_a`, y el anterior pasa a SUSTITUIDO en la misma transacción. Un PENDIENTE sí se corrige en su lugar, con justificación.

Reversión: `DROP TRIGGER …; DROP FUNCTION …; DROP TABLE fiscal_estimulo_auditoria, fiscal_estimulo_combustible;`

**`2026-12-29c_ieps_cuotas_combustible_anual.sql`**
```text
fiscal_ieps_cuota_combustible
  id uuid · anio INT · combustible (misma clave) · cuota NUMERIC(14,6) · unidad TEXT DEFAULT 'MXN/L'
  vigente_desde DATE · vigente_hasta DATE NULL · publicacion_id uuid FK · numero_acuerdo · fecha_publicacion · url_fuente
  estado_validacion (igual) · aprobado_por/at · UNIQUE (anio, combustible, vigente_desde)
```
Se llena con el mismo flujo: se detecta, se extrae, queda PENDIENTE y una persona lo aprueba. La publicación de 2027 ya está en el DOF; ver §4.3.

Reversión: `DROP TABLE fiscal_ieps_cuota_combustible;`

**`2026-12-29d_indicadores_evidencia.sql`**: la capa de *fuente, vigencia, publicación y estado* para las tablas anuales que **ya existen**, sin tocar sus valores.
```text
fiscal_indicador_evidencia
  id uuid · anio INT · indicador VARCHAR(40)  -- 'UMA','SMG','SMG_ZLFN','UMI','INPC','ISR_MENSUAL','ISR_QUINCENAL',
                                               -- 'ISR_SEMANAL','SUBSIDIO','CUOTAS_IMSS','CUOTAS_CV','RECARGOS','IEPS_COMBUSTIBLES'
  vigente_desde DATE NULL · vigente_hasta DATE NULL
  estado VARCHAR(25) CHECK IN ('PENDIENTE_PUBLICACION','PRESUNTO','CAPTURADO','VALIDADO')
  fuente_nombre TEXT · fuente_url TEXT · dof_codigo BIGINT NULL · fecha_publicacion DATE NULL · nota TEXT
  validado_por uuid · validado_at TIMESTAMPTZ · UNIQUE (anio, indicador)
```
- **Siembra sin cifras.** Sólo estados, y sólo los que se deducen de lo que ya está en la base:
  - 2027 UMA → `PENDIENTE_PUBLICACION`, con `vigente_desde` 01/02/2027 y la nota «en enero rige la UMA 2026».
  - 2027 SMG/ZLFN → `CAPTURADO`, con la fuente de CONASAMI que ya trae `nomina_ejercicios.fuente`.
  - 2027 ISR y subsidio → `PRESUNTO` (igual a `presunta = true`).
  - 2027 CUOTAS_IMSS/CV → `PENDIENTE_PUBLICACION`.
  - Lo de 2026 que tenga `confirmado`/`presunta = false` → `VALIDADO`.
- **Nadie pasa a VALIDADO por migración** salvo lo que ya estaba confirmado.
- La sincronía con `confirmado` y `presunta` se hace **en el servicio**: al confirmar en Nómina, la evidencia pasa a VALIDADO, y viceversa. Una sola firma, dos reflejos.

Reversión: `DROP TABLE fiscal_indicador_evidencia;`

**`2026-12-29e_estimulo_calculos.sql`** (fase 7, opcional): `fiscal_estimulo_calculo` (company_id, uuid_cfdi NULL, fecha_adquisicion, litros, precio_litro, combustible, estimulo_id FK, importe_estimado NUMERIC(18,6), usuario_id, at) para la trazabilidad que pide §9. **No genera pólizas.**

### Fase 2: cliente del DOF, detector y extractor (backend)

Módulo nuevo `backend/src/modules/fiscal-dof/`. No va en `produccion/` ni en `nomina/`.

**`dof-cliente.ts`**
- Usa la API JSON pública del SIDOF en `https://sidof.segob.gob.mx/dof/sidof/…`, con `notas/{dd-mm-aaaa}` y `notas/nota/{codigo}`; ver §4.
- Lista blanca de dominios (`sidof.segob.gob.mx` y `dof.gob.mx`) y sólo HTTPS, como `fuentes-oficiales.service.ts`.
- Timeout de 30 s, máximo 1 petición por segundo y User-Agent genérico (`GDM-NEXO/1.0 (consulta de publicaciones oficiales)`).
- Lee y **respeta `robots.txt`** antes de cada corrida.
- **Nunca pide `nota_detalle.php?…`**, que `robots.txt` del DOF prohíbe. Si hace falta un respaldo, usa `index.php?year=&month=&day=` y `nota_detalle_popup.php?codigo=`, que no están prohibidas en general.
- Si la respuesta no es JSON con `messageCode: 200`, el resultado es `ERROR_FUENTE`. **Un error del portal nunca se convierte en un dato.**

**`detector.ts`**
- Recibe la lista del día (`NotasMatutinas`, `NotasVespertinas` y `NotasExtraordinarias`).
- Se queda con las de `codOrgaDos = 'SECRETARIA DE HACIENDA Y CREDITO PUBLICO'` cuyo título empiece con uno de estos patrones literales:
  - *«Acuerdo por el que se dan a conocer los porcentajes, los montos del estímulo fiscal y las cuotas disminuidas del impuesto especial sobre producción y servicios»* → `ESTIMULO_SEMANAL`
  - *«Acuerdo por el que se actualizan las cuotas que se especifican en materia del impuesto especial sobre producción y servicios»* → `CUOTAS_IEPS_ANUAL`
  - *«… estímulos fiscales aplicables a la enajenación de gasolinas en la región fronteriza con los Estados Unidos de América …»* o *«… con Guatemala …»* → `FRONTERA_*`. Se guarda la publicación y no se extrae en la v1 (P3).
- Las notas que se parezcan pero no coincidan (por ejemplo «Nota aclaratoria» o «Acuerdo que modifica») se guardan como `OTRO`, con aviso para revisión manual. **Nada se descarta en silencio.**

**`extractor.ts`** (función pura sobre el HTML de `cadenaContenido`, probada con los fixtures)
- Número de acuerdo («Acuerdo NNN/AAAA»).
- Periodo («del D al D de MES de AAAA», incluido el caso de dos meses), que se convierte a DATE **sin zona horaria**.
- Las 4 tablas por artículo: Primero → porcentaje; Segundo → monto del estímulo por litro; Tercero → cuota disminuida; Cuarto → cantidad por litro (complementario).
- Los importes se leen como **texto** (quitando `$` y comas) y se insertan como NUMERIC; nunca pasan por `Number`.
- `fecha_publicacion` = la fecha de la nota en el DOF, no la de firma.

**`validador.ts`**
- Formato: 4 decimales, sin negativos y porcentaje entre 0 y 100.
- Vigencia: `fecha_fin >= fecha_inicio`, duración de 1 a 7 días (avisa si es distinta), e inicio posterior a la publicación (los acuerdos entran en vigor al día siguiente de publicarse).
- Combustibles: los tres esperados, sin repetirse.
- **Cuadres, como avisos y no como correcciones:**
  - `cuota_ieps − estimulo_por_litro ≈ cuota_disminuida`
  - `porcentaje × cuota_ieps / 100 ≈ estimulo_por_litro`
  - Las dos reglas son hipótesis: **hay que confirmarlas con los primeros acuerdos que se aprueben** antes de convertirlas en bloqueo.
- Duplicados: el mismo `dof_codigo` → `SIN_NOVEDAD`. El mismo (acuerdo, combustible, vigencia) con valores distintos → **no se pisa**: se crea una versión PENDIENTE con un aviso «difiere del registro existente».
- **Nunca extiende vigencias** y nunca rellena huecos.

**`estimulos.service.ts`**
- `correr({origen, desde, hasta, usuarioId})` abre una corrida, recorre los días (por omisión hoy y los `dias_atras` anteriores, para recuperar días caídos), guarda publicaciones, extrae, valida e inserta como **PENDIENTE**, y cierra la corrida con su resultado.
- Si la fuente falla a mitad del camino, lo ya guardado se queda, la corrida queda `PARCIAL` o `ERROR_FUENTE` y **ningún registro anterior se toca**.
- También: `vigente(combustible, fecha)` (sólo APROBADO), `historico(filtros)`, `aprobar`, `rechazar`, `corregir`, `simular` y `calcular`.

### Fase 3: Super Admin (backend y pantalla)

**Router `backend/src/modules/admin/admin-estimulos.routes.ts`**, montado en `app.ts` como `/admin/estimulos-combustibles`, con `authenticateToken` + `requireSuperAdmin` y `audit()` en cada escritura:
```text
GET  /publicaciones?desde&hasta&tipo          publicaciones detectadas, con enlace a la fuente
GET  /registros?estado&ejercicio&combustible  pendientes / aprobados / rechazados / sustituidos
GET  /registros/:id/historial                 fiscal_estimulo_auditoria
POST /registros/:id/simular                   cómo quedarían la tarjeta y la calculadora si se aprueba, y traslapes
POST /registros/:id/aprobar                   explícito; revisa traslapes en el servidor
POST /registros/:id/rechazar  {justificacion}
POST /registros/:id/corregir  {cambios, justificacion}   pendiente: en su lugar; aprobado: versión nueva
POST /ejecutar {desde?, hasta?}               corrida manual (con un tope de días)
GET  /corridas                                bitácora y errores
GET/PUT /config                               hora, días hacia atrás, activo
```
**Pantalla `frontend/src/pages/admin/AdminEstimulos.tsx`**
- Ruta `admin/estimulos-combustibles` con `<SuperAdminRoute>` y entrada en el menú «Plataforma» (`Layout.tsx` ≈ l. 870): «Estímulos a combustibles (DOF)».
- Pestañas con `claseOpcion`: **Por revisar** · **Publicados** · **Publicaciones del DOF** · **Corridas y errores** · **Historial de cambios** · **Configuración**.
- Aprobar y rechazar usan `confirmar()`; rechazar y corregir piden la justificación (obligatoria) en un modal propio; los resultados salen con `avisar()`.
- Fechas en DD/MM/AAAA con `CampoFecha`; filtros con `ComboBuscable`.
- Cada registro enseña junto a sus cifras **el enlace al DOF** y los avisos del validador.

### Fase 4: sección «Estímulo fiscal al diésel» y calculadora (Indicadores)

**Rutas de lectura** en `accounting.routes.ts`, dentro del bloque de indicadores (las ve cualquiera con el módulo de contabilidad; ver P4):
```text
GET  /accounting/indicadores/estimulos/vigente?combustible=DIESEL   sólo APROBADO; "hoy" = HOY_MX
GET  /accounting/indicadores/estimulos?ejercicio&mes&semana&combustible   sólo APROBADO
POST /accounting/indicadores/estimulos/calcular {fecha, litros, precioLitro, combustible, uuidCfdi?}
```
- La consulta de vigencia toma `HOY_MX` en SQL, **nunca `CURRENT_DATE`**.
- Si no hay registro aprobado que cubra hoy, la respuesta trae `vigente: null` **y**, por separado, `ultimo: {…, fecha_inicio, fecha_fin}`. Un registro vencido no se presenta como vigente.

**Cálculo**
- Se hace en SQL: `ROUND($litros::numeric * estimulo_por_litro, 2)`, más el detalle a 6 decimales. Se devuelve como texto.
- Si no hay registro aprobado que cubra la fecha, **o hay más de uno**, no se calcula y se devuelve la causa.
- `uuidCfdi` se valida en formato. En la fase 7 se busca en `cfdi_recibidos` de la empresa para enseñar emisor, fecha y litros del XML.
- Sólo calcula: no guarda nada ni genera pólizas.

**Componente `frontend/src/pages/contabilidad/EstimuloDiesel.tsx`**
- Archivo aparte, para no inflar `Indicadores.tsx`. Se monta después de `<HerramientasFiscales />`.
- **Tarjeta de vigencia:** combustible, del DD/MM/AAAA al DD/MM/AAAA, porcentaje, cuota IEPS, estímulo por litro, complementario, cuota disminuida, número de acuerdo, publicación en el DOF, enlace y última actualización. Sin vigente: «Sin información vigente validada» y, debajo, «Último registro: …».
- **Tabla histórica** con filtros de ejercicio, mes y semana. La «semana» es **el periodo de vigencia publicado** y no la semana ISO, porque los periodos observados van de sábado a viernes y el de fin de año es más corto (ver §4).
- **Calculadora:** `CampoFecha`, litros, precio por litro, combustible y UUID opcional. Muestra el resultado como «Estimación — sujeta a los requisitos legales y fiscales aplicables. No es el acreditamiento del IEPS de la LIF».

### Fase 5: cron

**`backend/src/jobs/dof-estimulos-cron.ts`**
- Mismo patrón que `inpc-cron.ts`.
- Bandera `ENABLE_DOF_ESTIMULOS_CRON` (apagado salvo `true`, igual que el 69-B, porque baja datos de un servidor ajeno). Se registra en `index.ts` con `try/catch`.
- Corre **una vez al día**, a la hora guardada en `fiscal_dof_config`, con zona `America/Mexico_City` y revisión de 7 días hacia atrás. La revisión es idempotente por `dof_codigo`.
- Para que la hora se pueda cambiar desde Super Admin, el cron se programa cada 15 minutos y sólo trabaja cuando toca según la configuración. Así no hay que reiniciar el servicio (P2).
- No aprueba nada. Si falla, lo registra en `fiscal_dof_corrida` y en el log, y **los datos anteriores no cambian**.

### Fase 6: tablas anuales 2026/2027 con fuente y estado

- `indicadores.service.resumen()` suma la evidencia de `fiscal_indicador_evidencia`. Es un JOIN y no duplica valores.
- `EjerciciosAnuales` estrena un **selector de ejercicio** (2026 | 2027 | …) para consultar cada año por separado: salarios mínimos, UMA, UMI, INPC del año, ISR por periodicidad, subsidio, cuotas IMSS/CV, recargos y cuotas IEPS de combustibles.
- Cada dato lleva su **estado** («Validado» / «Capturado sin validar» / «Presunto» / «Pendiente de publicación»), la vigencia, la fecha de publicación y el enlace a la fuente.
- **No se pone ningún botón para editar las tablas de nómina:** siguen editándose donde viven (Nómina → Parámetros y la ruta `PUT ejercicio`).
- Se agregan a `FUENTES_INDICADORES` el DOF/SIDOF, el SAT (Anexo 8) y la SHCP (acuerdos de IEPS).

### Fase 7 (posterior): integración

- Desde un CFDI recibido de combustible (fecha del CFDI = fecha de operación), proponer el cálculo y guardarlo en `fiscal_estimulo_calculo` con el `estimulo_id` usado.
- Enlace a tesorería y contabilidad sólo como **referencia**; ninguna póliza automática.
- Agregar `cp_vehiculos` para el control de unidades.
- Se diseña aparte, cuando la fase 4 esté aprobada.

### Fase 8: pruebas de aceptación (§11 de la especificación)

Son pruebas Jest de funciones puras con fixtures. Las que tocan la base corren contra `gdmnexo_dev` con registros `es_prueba = true`.

| §11 | Prueba |
|---|---|
| Consulta independiente 2026 y 2027 | `resumen({anio:2026})` y `resumen({anio:2027})` devuelven conjuntos separados; 2027 UMA = «Pendiente de publicación». |
| Semana aplicable | Fecha dentro del periodo → ese registro; el día de inicio y el de fin, inclusive; un periodo corto de fin de año. **Viernes 19:00 hora de México con el servidor en UTC (ya es sábado en UTC) → sigue la semana del viernes.** |
| Duplicados y correcciones | Repetir una corrida con el mismo `dof_codigo` no crea nada; el mismo acuerdo con otro valor crea v2 PENDIENTE; corregir un aprobado crea una versión y deja SUSTITUIDO al anterior. |
| Conservación del histórico | Después de corregir o rechazar, los registros anteriores siguen consultables y no cambiaron sus valores. |
| Importes y porcentajes | Porcentaje fuera de 0–100 → rechazo; importes negativos → rechazo; un cuadre que no da → aviso visible. |
| Cálculo con precisión decimal | Litros con 3 decimales × estímulo con 4 → resultado exacto en NUMERIC; nunca float (prueba con valores de prueba, no reales). |
| Documento oficial | Cada registro tiene `url_fuente` y `contenido_sha256`, y el enlace abre en el DOF. |
| Permisos y modificaciones | USER/ADMIN → 403 en `/admin/estimulos-combustibles/*`; las lecturas sólo devuelven APROBADO; cada aprobación, rechazo o corrección deja renglón en `fiscal_estimulo_auditoria` y en `audit_log`. |
| Diésel al final de la pantalla | Prueba de render: la sección es el último bloque de `IndicadoresPage`. |
| Sin vigentes, fuente caída, traslapes | Sin aprobados → «Sin información vigente validada» más el último; SIDOF con 500, timeout o HTML en lugar de JSON → corrida `ERROR_FUENTE` y nada cambia; aprobar un registro que se encima → el trigger lo rechaza. |

Al implementar, cada error que aparezca y su solución se apuntan en `docs/ERRORES_Y_SOLUCIONES.md` (siguiente número después del #197), y lo que quede abierto en `docs/PENDIENTES.md`.

---

## 4. La fuente: cómo publica el DOF los acuerdos de combustibles

Investigación del 27/12/2026, con pocas peticiones y sólo a rutas que `robots.txt` permite.

### 4.1 Qué se publica y cuándo

- **Quién y cómo se titula.** La SHCP (Subsecretaría de Ingresos) publica **un acuerdo semanal** titulado *«Acuerdo por el que se dan a conocer los porcentajes, los montos del estímulo fiscal y las cuotas disminuidas del impuesto especial sobre producción y servicios, así como las cantidades por litro aplicables a los combustibles que se indican, correspondientes al periodo que se especifica.»*
- **Combustibles.** Cada uno trae tres: *Gasolina menor a 91 octanos*, *Gasolina mayor o igual a 91 octanos y combustibles no fósiles* y *Diésel*.
- **Estructura.** Cuatro artículos con tabla:
  - Artículo Primero: «Porcentaje de Estímulo».
  - Artículo Segundo: «Monto del estímulo fiscal (pesos/litro)».
  - Artículo Tercero: «Cuota (pesos/litro)», que es la cuota disminuida.
  - Artículo Cuarto: «Cantidad por litro (pesos)», que es el estímulo complementario.
  - Un transitorio único: entra en vigor al día siguiente de su publicación.
- **Fundamento citado:** el Decreto del DOF del 27/12/2016 y el Decreto del DOF del 04/03/2022, con sus modificaciones.
  Fuente: Acuerdo 128/2026, `https://dof.gob.mx/nota_detalle_popup.php?codigo=5796917`, firmado el 20/08/2026, periodo del 22 al 28/08/2026.
- **Ejemplo de fin de año:** el **Acuerdo 194/2026** salió en el DOF del **24/12/2026** (código de nota 5808905, edición matutina, página 52), firmado el 23/12/2026, con periodo del **26 al 31/12/2026**: 6 días y no 7.
  Fuentes: `https://sidof.segob.gob.mx/notas/docFuente/5808905` y el índice del día `https://dof.gob.mx/index.php?year=2026&month=12&day=24`.
- **Día de publicación.** La búsqueda por título en el SIDOF (30 resultados más recientes, de 552 en total) da **siempre viernes** entre el 05/06/2026 y el 18/12/2026; la excepción es el **jueves 24/12/2026**, por la víspera del 25. Los periodos observados van **de sábado a viernes**. Con dos semanas revisadas se ve el patrón, pero **no es una regla escrita**: el sistema guarda la vigencia que dice cada acuerdo y no la calcula.
- **Otros acuerdos del mismo día:** dos de **región fronteriza** (*«… estímulos fiscales aplicables a la enajenación de gasolinas en la región fronteriza con los Estados Unidos de América …»* y *«… con Guatemala …»*), con códigos 5808906 y 5808907 el 24/12/2026. Son sólo de gasolinas, por zona y por distancia a la línea divisoria.
- **Cuotas IEPS anuales.** Salen en un acuerdo aparte, *«Acuerdo por el que se actualizan las cuotas que se especifican en materia del impuesto especial sobre producción y servicios para AAAA»*:
  - **2027:** DOF del 22/12/2026, código 5808625.
  - **2026:** DOF del 22/12/2025, código 5776844.
  - Las cifras de los dos años: **Pendiente de verificar** (no se leyeron).
- **El INPC también se publica en el DOF** («Índice nacional de precios al consumidor», código 5808937 el 24/12/2026). Sirve como evidencia de publicación del INPC que ya se baja del INEGI.

### 4.2 Cómo consultarlo por máquina

| Vía | Qué devuelve | Uso |
|---|---|---|
| **SIDOF JSON**: `https://sidof.segob.gob.mx/dof/sidof/notas/{dd-mm-aaaa}` | JSON UTF-8: `NotasMatutinas`, `NotasVespertinas`, `NotasExtraordinarias`; por nota `codNota`, `titulo`, `fecha`, `codOrgaDos` (dependencia), `codEdicion`, `existeHtml`, `existePdf`. Probado: HTTP 200 con el día 24/12/2026. | **Fuente principal:** el índice del día. |
| **SIDOF JSON**: `…/dof/sidof/notas/nota/{codNota}` | `Nota.cadenaContenido` con el HTML completo del acuerdo (4 tablas), más los metadatos. Probado: HTTP 200 con la nota 5808905. | Documento de respaldo y extracción. |
| **SIDOF JSON**: `…/dof/sidof/buscarNotas/titulo/{texto}/{pagina}/{tamaño}/fecha/desc` | Búsqueda por título con `totalRegistros`. Probado con «cuotas disminuidas»: 552 resultados. | Carga del histórico (P1) y comprobación cruzada. |
| `https://dof.gob.mx/index.php?year=AAAA&month=MM&day=DD` | HTML del índice del día. El encabezado HTTP dice UTF-8, pero el `<meta>` declara **ISO-8859-1** y el texto viene en Latin-1: hay que decodificarlo según el meta. | Respaldo si el SIDOF no responde. |
| `https://dof.gob.mx/nota_detalle_popup.php?codigo=N` | HTML de la nota. | Respaldo del contenido. |
| `https://dof.gob.mx/nota_detalle.php?codigo=N&fecha=DD/MM/AAAA` | La página que ve una persona. | **Sólo como enlace para personas.** `robots.txt` la prohíbe a robots (`Disallow: /nota_detalle.php?`). |

- **La API JSON del SIDOF no está documentada oficialmente.** Las rutas salen de la descripción de un tercero (`https://apify.com/nahua/dof-search.md`), que también menciona un host `sidofqa.segob.gob.mx`. **Ese host es de pruebas y no se usa.** Se comprobaron directamente en el host de producción del SIDOF. Como pueden cambiar sin aviso, el cliente valida la forma de la respuesta y, si no reconoce algo, falla de forma visible.
- **`robots.txt`** (consultado el 27/12/2026):
  - `https://dof.gob.mx/robots.txt` prohíbe `/nota_to_doc.php?`, `/copias_cert.php?` y `/nota_detalle.php?`, además de algunos códigos y fechas sueltos.
  - `https://sidof.segob.gob.mx/robots.txt` prohíbe `/CopiasCert?` y una lista de códigos sueltos de `/notas/…` y `/notas/docFuente/…`.
  - Ninguno prohíbe `/dof/sidof/…` ni `index.php` en general.
  - El cliente lee los dos archivos en cada corrida y salta cualquier ruta prohibida.
- **CAPTCHA o bloqueo:** ninguno en las peticiones hechas (5 al SIDOF y 3 a `dof.gob.mx`).
- **Observación técnica:** `https://www.dof.gob.mx` falló la verificación TLS desde `curl`/schannel de Windows por un certificado que no coincide con el nombre (`SEC_E_WRONG_PRINCIPAL`); `https://dof.gob.mx` sin `www` sí funciona. Se usa el host sin `www`. **No se desactiva la verificación de certificados.**
- **SHCP, SAT y gob.mx:** no se encontró un índice histórico consultable por máquina de estos acuerdos. La búsqueda sólo devolvió un comunicado aislado de 2022 (`https://www.gob.mx/cms/uploads/attachment/file/714259/Comunicado_No._24_Est_mulos_fiscales_a_combustibles.pdf`). La fuente es el DOF.

### 4.3 URLs consultadas

- `https://dof.gob.mx/nota_detalle_popup.php?codigo=5796917` (Acuerdo 128/2026)
- `https://sidof.segob.gob.mx/notas/docFuente/5808905` (Acuerdo 194/2026)
- `https://dof.gob.mx/index.php?year=2026&month=12&day=24`
- `https://sidof.segob.gob.mx/dof/sidof/notas/24-12-2026`
- `https://sidof.segob.gob.mx/dof/sidof/notas/nota/5808905`
- `https://sidof.segob.gob.mx/dof/sidof/buscarNotas/titulo/cuotas%20disminuidas/1/30/fecha/desc`
- `https://sidof.segob.gob.mx/dof/sidof/buscarNotas/titulo/actualizan%20las%20cuotas/1/15/fecha/desc`
- `https://dof.gob.mx/robots.txt` y `https://sidof.segob.gob.mx/robots.txt`
- `https://apify.com/nahua/dof-search.md` (tercero; sólo para conocer las rutas)
- Búsquedas web generales. Las notas de prensa que salieron (milenio, elimparcial, idconline, forbes, etc.) **no se usaron como fuente** de nada.

---

## 5. Preguntas abiertas

1. **P1. ¿Cargar el histórico de 2026 desde el DOF?** La búsqueda del SIDOF permite traer las ~52 semanas de 2026.
   *Recomendado:* sí, con un botón «Importar histórico» en Super Admin. Todo entra PENDIENTE y se aprueba por lotes (una casilla por registro y **una** confirmación con el resumen). Sin carga automática.
2. **P2. Hora de la consulta diaria y dónde se configura.**
   *Recomendado:* 08:30 hora de México, con revisión de 7 días hacia atrás, guardada en `fiscal_dof_config` y editable en Super Admin; el cron se enciende con `ENABLE_DOF_ESTIMULOS_CRON=true`. La alternativa de poner la hora en una variable de entorno obliga a reiniciar el servicio.
3. **P3. ¿Qué combustibles y acuerdos entran en la v1?**
   *Recomendado:* los tres combustibles del acuerdo semanal nacional, con el diésel destacado en la pantalla, más el acuerdo anual de cuotas IEPS (para tener `cuota_ieps`). Los acuerdos de región fronteriza (EUA y Guatemala, que son sólo de gasolinas) se guardan como publicación pero **no se extraen** hasta que un cliente lo pida.
4. **P4. ¿Quién ve la sección y la calculadora?**
   *Recomendado:* cualquier usuario con el módulo de contabilidad (las rutas viven bajo `/accounting`, igual que el resto de Indicadores). Aprobar, rechazar, corregir y ejecutar quedan **sólo para SUPER_ADMIN**, como ya pasa con `PUT ejercicio/:anio`. No se crea una capacidad nueva.
5. **P5. ¿La UMA debe tener vigencia por fecha en el motor de nómina?**
   *Recomendado:* no en este trabajo. Se muestra la vigencia (desde el 01/02) en la capa de evidencia y se mantiene el mecanismo actual de sembrar la UMA anterior en enero. Cambiar el motor de cálculo es otro proyecto y lleva sus propias pruebas.
6. **P6. ¿Trigger o `btree_gist` contra los traslapes?**
   *Recomendado:* trigger `plpgsql`, porque no necesita extensiones y funciona igual en la base local y en Render. Si se confirma que Render permite `CREATE EXTENSION btree_gist`, se puede cambiar por una restricción `EXCLUDE` en una migración posterior.

---

## 6. Tamaño estimado

| Fase | Contenido | Tamaño | Estimado |
|---|---|---|---|
| 0 | Fixtures reales y una extracción cotejada a mano | S | 2–3 h |
| 1 | 4 migraciones (más 1 opcional), con trigger y reversión documentada | M | 4–6 h |
| 2 | Cliente del SIDOF con robots y lista blanca, detector, extractor, validador y servicio | L | 10–14 h |
| 3 | Router de Super Admin y pantalla de 6 pestañas | L | 10–12 h |
| 4 | Rutas de lectura, sección del diésel, tabla histórica y calculadora | M | 6–8 h |
| 5 | Cron con configuración en la base | S | 2–3 h |
| 6 | Evidencia de las tablas anuales, selector 2026/2027 y fuentes | M | 6–8 h |
| 8 | Pruebas de aceptación (§11) | M | 6–8 h |
| **Subtotal v1** | Fases 0–6 y 8 | | **≈ 46–62 h** |
| 7 | Integración con CFDI, tesorería y unidades | L | 12–20 h, se diseña aparte |

**Orden sugerido:** 0 → 1 → 2 → 3 → 4 → 5 → 6 → 8. Primero se puede aprobar y después se enseña; el cron se enciende al último, cuando la pantalla de aprobación ya existe. **Ningún dato real se publica sin que una persona lo apruebe en Super Admin.**

---

## Desvíos al implementar (27/12/2026)

Lo construido difiere del plan en esto:

- **Dos migraciones, no cuatro:** `2026-12-29a_fiscal_dof.sql` (todo lo del DOF) y
  `2026-12-29b_indicadores_evidencia.sql`.
- **Bitácora genérica** `fiscal_dof_auditoria` (tabla ESTIMULO o CUOTA) en lugar de
  `fiscal_estimulo_auditoria`.
- **Sin columna `cuota_ieps`** en el estímulo: la cuota anual aprobada se une al
  leer, así una corrección de la cuota no deja copias viejas.
- **Corregir lo aprobado** crea la versión nueva ya APROBADA en la misma
  transacción (la anterior queda SUSTITUIDA). Lo pendiente se corrige en su lugar.
- **Recotejo:** aprobar o corregir una cuota vuelve a cotejar los semanales
  pendientes (ERRORES #205).
- **Cabecera Accept** amplia: el SIDOF da 406 con `application/json` a secas
  (ERRORES #203).
- Super Admin tiene **cinco pestañas**: Por revisar, Publicados, Publicaciones del
  DOF, Corridas, Configuración.
