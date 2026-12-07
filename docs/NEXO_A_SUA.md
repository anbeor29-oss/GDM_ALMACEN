# De NEXO al SUA — mapeo y layouts

NEXO **alimenta** al SUA: genera los archivos de texto que el SUA importa, para no
recapturar a mano el padrón ni los movimientos. El flujo es en dos tiempos, y ese orden
no es negociable:

1. **Altas** → `Aseg.txt` (y opcionalmente `Afil.txt`). Hasta que el trabajador existe
   en el SUA, cualquier movimiento suyo se rechaza.
2. **Movimientos** → `Movt.txt` (bajas, modificaciones de salario, reingresos,
   ausentismos e incapacidades) y `Cred.txt` (créditos INFONAVIT).

El SUA importa un quinto archivo, `Incap.txt`, con el **certificado** de la
incapacidad. Su layout ya quedó verificado aquí abajo, pero NEXO todavía no lo genera.

## De dónde salen estos layouts

No de un manual: de la base del SUA en producción (`C:\Cobranza\SUA\SUA.MDB`, SUA 3.7.1)
cotejada contra los archivos que ese mismo SUA exporta. Cada posición de abajo se
verificó leyendo el `.txt` real y comparándolo con el renglón correspondiente de la
tabla. Los créditos cuadraron **21 de 21**. El mapeo completo de la base está en
`D:\Obsidian\GDM_FAC\SUA\SUA_MAPEO_BD.md`.

Dos convenciones generales:

- Alfanuméricos a la izquierda con espacios a la derecha; numéricos a la derecha con
  ceros a la izquierda. Nada lleva punto decimal: los decimales son implícitos.
- Fechas en **DDMMAAAA**. Renglones terminados en **CRLF**.

### `Aseg.txt` — 168 posiciones (alta del trabajador)

| Pos | Largo | Campo | Tabla SUA |
|---|---|---|---|
| 1–11 | 11 | Registro patronal | `Asegura.REG_PATR` |
| 12–22 | 11 | NSS | `NUM_AFIL` |
| 23–35 | 13 | RFC | `RFC_CURP` |
| 36–53 | 18 | CURP | `CURP` |
| 54–103 | 50 | `PATERNO$MATERNO$NOMBRES` | `NOM_ASEG` |
| 104 | 1 | Tipo de trabajador (1 permanente, 2 eventual, 3 construcción, 4 eventual del campo) | `TIP_TRA` |
| 105 | 1 | Semana / jornada reducida (0–6) | `SEM_JORD` |
| 106–113 | 8 | Fecha de alta | `FEC_ALT` |
| 114–120 | 7 | Salario base de cotización, 2 decimales | `SAL_IMSS` |
| 121–137 | 17 | Clave de ubicación | `CVE_UBC` |
| 138–147 | 10 | Número de crédito INFONAVIT | `PAG_INFO` |
| 148–155 | 8 | Fecha de inicio del descuento | `FEC_DSC` |
| 156 | 1 | Tipo de descuento (1 porcentaje, 2 cuota fija, 3 factor/VSM) | `TIP_DSC` |
| 157–164 | 8 | Valor del descuento | `VAL_DSC` |
| 165 | 1 | Trabajador pensionado (0/1) | `TRA_PENIV` |
| 166–168 | 3 | Clave de municipio IMSS | `CVE_MUN` |

Las posiciones 165 a 168 explican por qué los manuales viejos dicen 164: el SUA 3.7.1
agregó pensionado y municipio al final del registro.

### `Afil.txt` — 80 posiciones (datos afiliatorios, complementa el alta)

| Pos | Largo | Campo | Tabla SUA |
|---|---|---|---|
| 1–11 | 11 | Registro patronal | `Afiliacion.REG_PATR` |
| 12–22 | 11 | NSS | `NUM_AFIL` |
| 23–27 | 5 | Código postal | `CPP_TRAB` |
| 28–35 | 8 | Fecha de nacimiento | `FEC_NAC` |
| 36–60 | 25 | Lugar de nacimiento (entidad, texto) | `LUG_NAC` |
| 61–62 | 2 | Clave IMSS de la entidad | `ENT_TRAB` |
| 63–65 | 3 | UMF / clínica | `UMF_TRAB` |
| 66–77 | 12 | Ocupación | `OCUPA` |
| 78 | 1 | Sexo (M/F) | `SEXO` |
| 79 | 1 | Tipo de salario (0 fijo, 1 variable, 2 mixto) | `TIP_SAL` |
| 80 | 1 | Jornada / horas | `JOR_HOR` |

### `Movt.txt` — 49 posiciones (movimientos afiliatorios)

| Pos | Largo | Campo | Tabla SUA |
|---|---|---|---|
| 1–11 | 11 | Registro patronal | `Movtos.REG_PATR` |
| 12–22 | 11 | NSS | `NUM_AFIL` |
| 23–24 | 2 | Tipo de movimiento | `TIP_MOVS` |
| 25–32 | 8 | Fecha del movimiento | `FEC_INIC` |
| 33–40 | 8 | Folio de incapacidad (blancos si no aplica) | `FOL_INC` |
| 41–49 | 9 | Salario, 2 decimales (`000018591` = 185.91) | `SAL_MOVT` |

Tipos que NEXO genera: **02** baja, **07** modificación de salario, **08** reingreso,
**11** falta o ausentismo y **12** incapacidad. El alta (01) **no va aquí**: viene en
`Aseg.txt`.

**Las últimas nueve posiciones son DOS campos**, no uno: 41-42 los **días** y 43-49 el
**salario**. Se ve al cotejar contra la base: una incapacidad de 14 días escribe
`140000000` y una modificación de 185.91 escribe `000018591` — los mismos nueve
caracteres, partidos en el mismo lugar. Leerlos como un solo campo de salario da el mismo
resultado para altas y modificaciones (los días van en `00`), pero deja sin forma de
mandar una falta o una incapacidad.

Las faltas y las incapacidades **no llevan salario** (va en ceros) y sí llevan días; la
incapacidad además lleva el **folio del certificado** en 33-40, que es con lo que el IMSS
la cruza. El campo de días son dos posiciones: más de 99 días se parte en varios
movimientos, como hace el propio IMSS con los certificados.

A diferencia del IDSE, la baja del SUA **no lleva causa**: no existe el campo.

### `Cred.txt` — 52 posiciones (créditos INFONAVIT)

| Pos | Largo | Campo | Tabla SUA |
|---|---|---|---|
| 1–11 | 11 | Registro patronal | `Movtos.REG_PATR` |
| 12–22 | 11 | NSS | `NUM_AFIL` |
| 23–32 | 10 | Número de crédito | `Num_Cre` |
| 33–34 | 2 | Tipo de movimiento (15 inicio, 16 suspensión, 17 reinicio, 19 modificación de valor) | `TIP_MOVS` |
| 35–42 | 8 | Fecha del movimiento | `FEC_INIC` |
| 43 | 1 | Tipo de descuento (1 porcentaje, 2 cuota fija, 3 factor/VSM) | `Tip_Des` |
| 44–51 | 8 | Valor del descuento | `Val_Des` |
| 52 | 1 | Tabla de disminución (N/S) | `Tab_Dism` |

**La escala del valor depende del tipo de descuento**, y eso es lo único raro del
formato. Verificado en los 21 renglones de `SuaMovCr.txt`:

| Tipo | Decimales implícitos | Ejemplo |
|---|---|---|
| 2 cuota fija (pesos) | 3 | `01424910` = 1,424.91 |
| 3 factor / VSM | 4 | `00085100` = 8.5100 |
| 1 porcentaje | 4 **por confirmar** | `00200000` = 20.0000 |

No hay un solo crédito por porcentaje en esta base, así que esa escala es inferencia por
analogía con el factor. El generador avisa cuando emite uno.

### `Incap.txt` — 57 posiciones (certificados de incapacidad)

Es el **quinto** archivo y va aparte de `Movt.txt`: una incapacidad se manda **dos
veces** y por caminos distintos. En `Movt.txt` viaja el movimiento afiliatorio (tipo
**12**, con sus días), que es lo que descuenta de la liquidación; en `Incap.txt` viaja el
**certificado** —ramo, riesgo, fechas— que alimenta la tabla `Incapacidades` y el cálculo
de la prima de riesgo.

Layout **verificado el 06/12/2026**: 16 renglones de un `Incap.txt` real cotejados contra
los 230 de la tabla `Incapacidades` de la base. **16 de 16**, campo por campo.

| Pos | Largo | Campo | Tabla SUA |
|---|---|---|---|
| 1–11 | 11 | Registro patronal | `Incapacidades.Reg_Pat` |
| 12–22 | 11 | NSS | `Num_Afi` |
| 23 | 1 | `0` en los 16 renglones; no se pudo identificar | — |
| 24–31 | 8 | Fecha del accidente / inicio, DDMMAAAA | `Fec_Acc` |
| 32–39 | 8 | Folio del certificado | `Fol_Inc` |
| 40–42 | 3 | **Días subsidiados** (tres posiciones, no dos) | `Dia_Sub` |
| 43–45 | 3 | `000` en los 16; es donde cae el **porcentaje** | `Por_Inc` (0 en todos) |
| 46 | 1 | **Ramo de seguro**: 1 riesgos de trabajo · 2 enfermedad general · 3 maternidad | `Ram_Seg` |
| 47 | 1 | **Tipo de riesgo**: 0 · 1 accidente de trabajo | `Tip_Rie` |
| 48 | 1 | **Secuela / consecuencia**: 0 · 1 incapacidad temporal | `Secuela` y `Consecuencia` |
| 49 | 1 | **Control**: 2 inicial · 3 subsecuente · 7 prenatal | `Con_Inc` |
| 50–57 | 8 | Fecha de término, DDMMAAAA | `Fec_Ter` |

Dos advertencias honestas sobre esta tabla:

- **Los días van en TRES posiciones**, al contrario que en `Movt.txt`, donde son dos. Una
  incapacidad de 84 días existe en la base real (`084`), así que el tope de 99 del
  movimiento afiliatorio no aplica aquí.
- **La posición 48 no se pudo separar**: `Secuela` y `Consecuencia` valen lo mismo en los
  16 renglones (1 sólo cuando el ramo es riesgo de trabajo), así que no hay forma de decir
  cuál de las dos es. Se sabrá con una incapacidad que las tenga distintas.

## Mapeo campo por campo

De `nomina_empleados` y `companies` a los cuatro archivos:

| Campo SUA | De dónde sale en NEXO |
|---|---|
| Registro patronal | `companies.registro_patronal` |
| NSS | `nomina_empleados.nss` — obligatorio, 11 dígitos |
| RFC / CURP | `rfc`, `curp` |
| Nombre | `apellido_pat$apellido_mat$nombre` (el SUA separa con `$`) |
| Fecha de alta | `fecha_reingreso` si existe, si no `fecha_ingreso` |
| SBC | `sbc`, y si está vacío `salario_diario_integrado` |
| Código postal, fecha de nacimiento | `codigo_postal`, `fecha_nacimiento` |
| Sexo | se deduce de la **posición 11 del CURP**: `H` → `M`, `M` → `F` |
| Entidad y lugar de nacimiento | se deducen de las **posiciones 12–13 del CURP** contra el catálogo `Estados` del propio SUA (`CveCurp` → `IdClave` + `Descripcion`) |
| Número de crédito, tipo y valor del descuento, fecha | `infonavit_num_credito`, `infonavit_tipo_descuento` (`porcentaje`/`cuota_fija`/`vsm` → 1/2/3), `infonavit_descuento`, `infonavit_desde` |
| Tipo de trabajador, semana/jornada, tipo de salario, UMF, ocupación, clave de ubicación, municipio, pensionado | **no están en el expediente**: son parámetros del generador, con los valores que predominan en la base real (1, 0, 0, `000`, blancos, blancos, blancos, 0) |

El municipio IMSS (`CVE_MUN`, del catálogo `Canamu`: `A01`, `Y45`…) sale en blanco por
omisión, que es como están 607 de los 1,222 registros de esa base. Si algún día hace
falta, se captura por empresa; deducirlo del texto libre de `municipio` sería adivinar.

## La bitácora: qué se mandó y cómo le fue

Cada generación queda apuntada en `nomina_sua_lotes` con la **foto** de sus renglones
(`nomina_sua_lote_renglones`): el NSS, la fecha y el importe **como se mandaron**, no una
referencia al expediente. Si el expediente cambia después, la bitácora sigue diciendo lo
que se envió ese día, que es lo único que sirve para cotejar contra el SUA.

No se parece a la del IDSE en una cosa: el IDSE devuelve un acuse en PDF y **el SUA no
devuelve nada** — deja sus rechazos en los `ErrImp*.txt` de su propia carpeta. Así que el
lote se cierra con un **resultado** que captura quien importó:

| Resultado | Qué significa |
|---|---|
| `PENDIENTE` | se generó el archivo, nadie ha dicho si entró |
| `IMPORTADO` | el SUA lo aceptó |
| `CON_ERRORES` | el SUA rechazó; se pega el `ErrImp*.txt` tal cual en `errores_txt` |

**Un lote `CON_ERRORES` deja de contar como enviado** y sus movimientos vuelven a
aparecer como pendientes. Es lo que se quiere: no entraron.

Con eso, `GET /nomina/sua/candidatos` marca cada renglón con `enviado`, `enviado_en` y
`enviado_detalle`, y el generador avisa antes de repetir:

- un **alta** ya mandada → «el SUA la rechazará con *Ya existe*». El alta se compara **sin
  ver la fecha**: se manda una vez y la fecha pudo corregirse al generarla.
- una **baja, modificación o crédito** con la misma fecha → ya se mandó. Esos sí se
  comparan con fecha, porque se repiten a lo largo de los años.
- un **movimiento de crédito anterior** al último enviado → el SUA no lo acepta («Ya
  existe un Movimiento de Crédito en esta fecha o posterior»).
- un **movimiento de alguien sin alta anotada**, pero sólo si la bitácora ya trae altas:
  el padrón del SUA casi siempre viene de antes, y entonces la ausencia no prueba nada.

Si el apunte falla, el archivo **se entrega igual** y el aviso lo dice. Perder el registro
es malo; no entregar el archivo ya generado es peor.

Rutas: `GET /nomina/sua/lotes`, `POST /nomina/sua/lotes/:id/resultado`,
`GET /nomina/sua/lotes/:id/errores` y `DELETE /nomina/sua/lotes/:id` (borrar hace falta:
un archivo que se generó y nunca se importó deja un apunte que miente).

## La pantalla

**Nómina → SUA · Importación** (`/nomina/sua`), junto a IMSS · IDSE. Cuatro pestañas en el
orden del proceso: **1 · Altas**, **2 · Movimientos**, **3 · Créditos** y **Bitácora**.

Arranca en el **mes en curso** y propone lo que hay en ese rango: quién ingresó (altas),
quién se dio de baja o reingresó, y quién trae crédito INFONAVIT. Cada renglón se marca
con su casilla y dice su estado — *listo*, lo que le **falta** (sin NSS, sin salario), o
*ya se mandó* con la fecha. Lo que le falta un dato no se puede marcar.

La **modificación de salario** no sale de un rango: se agrega buscando al trabajador, con
su fecha y el nuevo SBC.

La pestaña **3 · Faltas e incapacidades** arma los movimientos 11 y 12. Las faltas se
traen con un botón de lo que **ya se capturó en la prenómina** (la deducción 020 se
captura en días, que es justo lo que el SUA pide); las incapacidades se agregan a mano,
porque el folio del certificado sólo está en el papel del IMSS. Ojo con la fecha: la
prenómina sabe cuántos días faltó alguien en el periodo, **no qué día empezó**, así que
se propone el inicio del periodo y hay que corregirla.

### El botón automático

**«Generar todo lo pendiente»** (morado, junto al rango) arma los tres pasos de un golpe
con lo que NEXO ya sabe, en el orden que el SUA necesita, sin marcar renglón por renglón.
Entra lo que está **completo y no se ha mandado**; los créditos van como **inicio de
descuento** con la fecha del expediente, porque es el único movimiento que el SUA acepta
primero — suspensiones, reinicios y cambios de valor siguen eligiéndose a mano, que es
donde hace falta la carta del INFONAVIT.

Lo que le falta un dato **se omite y se nombra**, no detiene la corrida. En el modo a mano
frenar tiene sentido —alguien marcó ese renglón a propósito—; aquí nadie eligió al que
viene sin NSS, y parar por él dejaría sin mandar a los otros treinta que sí están bien. Si
las **altas** truenan sí se detiene todo: mandar movimientos de gente que el SUA no conoce
es garantizar su rechazo.

Los archivos se guardan en «Descargas» con su nombre del SUA (`Aseg.txt`, `Afil.txt`,
`Movt.txt`, `Cred.txt`) y arriba aparecen los **avisos** que hay que leer antes de
importar. En la bitácora se cierra cada lote con **«Entró al SUA»** o **«Lo rechazó»**,
y en el segundo caso se pega el `ErrImp*.txt` que el SUA dejó en su carpeta.

Los **parámetros del SUA** (tipo de trabajador, jornada, UMF, ocupación, clave de
ubicación, municipio, pensionado, tabla de disminución) están en un panel plegado, con
los valores que predominan en la base real ya puestos.

## Dónde vive cada cosa

| Pieza | Archivo |
|---|---|
| Motor de formato (no toca la base) | `backend/src/modules/nomina/sua-export.ts` |
| Puente con la base y reglas de selección | `backend/src/modules/nomina/sua-export.service.ts` |
| Pruebas del formato (40) | `backend/src/modules/nomina/sua-export.test.ts` |
| Generador del lote de prueba | `backend/scripts/sua-lote-prueba.ts` (`npm run sua:lote`) |
| Verificador contra la base del SUA | `tools/sua-pruebas/verificar-sua.ps1` |
| Rutas | `backend/src/modules/nomina/nomina.routes.ts` (bloque «SUA») |
| Bitácora | `backend/src/database/migrations/2026-11-26b_sua_lotes.sql` |
| Pantalla | `frontend/src/pages/nomina/SuaImportacion.tsx` (ruta `/nomina/sua`) |
| Mapeo de la base del SUA | `D:\Obsidian\GDM_FAC\SUA\SUA_MAPEO_BD.md` (fuera de este repo) |

El motor reutiliza los ayudantes de relleno del IDSE (`txtIzq`, `ceros`, `fechaDDMMAAAA`
de `imss-idse.ts`): los dos formatos son de longitud fija y las reglas de relleno son las
mismas, así que tener dos copias sólo garantizaría que se despeguen.

### Endpoints

Todos bajo `/api/v1/nomina`, con la misma llave que el resto de lo sensible de nómina
(`soloAdmin`).

| Método | Ruta | Para qué |
|---|---|---|
| GET | `/sua/candidatos?desde=&hasta=` | qué hay para mandar, con lo ya enviado marcado |
| POST | `/sua/altas` | `Aseg.txt` (+ `Afil.txt`) |
| GET | `/sua/faltas-sugeridas?desde=&hasta=` | las faltas ya capturadas en la prenómina |
| POST | `/sua/movimientos` | `Movt.txt` (incluye faltas e incapacidades) |
| POST | `/sua/creditos` | `Cred.txt` |
| POST | `/sua/automatico` | los tres pasos de un golpe con lo pendiente del rango |
| POST | `/sua/validar` | revisa un `.txt` del SUA antes de importarlo |
| GET | `/sua/lotes` | la bitácora |
| POST | `/sua/lotes/:id/resultado` | cerrar el lote (y pegar el `ErrImp`) |
| GET | `/sua/lotes/:id/errores` | el `ErrImp` guardado |
| DELETE | `/sua/lotes/:id` | borrar un lote que nunca se importó |

Las tres de generación devuelven `{ archivos: [{ nombre, contenido, renglones }], avisos,
loteId }`: JSON y no el archivo pelado como el IDSE, porque las altas son **dos** archivos
y los avisos hay que leerlos antes de importar.

## Pruebas de inyección: meter un lote de verdad en el SUA

Las 40 pruebas automáticas (`sua-export.test.ts`) cuidan el **formato**: que cada campo
caiga en su posición y con su escala. Lo que ninguna prueba de escritorio puede contestar
es si **el SUA lo acepta**, porque el SUA valida cosas que el archivo no dice —que el
trabajador exista, que el salario haya cambiado, que un reinicio sea posterior a su
suspensión—. Para eso hay que inyectar.

### El lote

```powershell
cd E:\Obsidian\GDM_NEXO\backend
npm run sua:lote -- --nrp A1234567890 --municipio A01
```

Deja en `backend/sua-lote-prueba/` los archivos listos y un `00-LEEME.txt` con el guion
completo. Usa el **mismo motor que la pantalla**, así que lo que se inyecta es lo que
produce el sistema. Tres trabajadores inventados (apellido `ZZPRUEBA`) y la secuencia
completa:

| Archivo | Qué lleva |
|---|---|
| `01-Aseg.txt` | 3 altas; la tercera con crédito INFONAVIT (factor VSM) ya en el alta |
| `01-Afil.txt` | sus datos afiliatorios; sexo y entidad salen del CURP |
| `02-Movt.txt` | ausentismo **11**, modificación de salario **07**, incapacidad **12** con folio, baja **02** y reingreso **08** |
| `03-Cred.txt` | crédito **15** inicio, **16** suspensión, **17** reinicio y **19** modificación de valor |
| `90`…`93` | cuatro casos que el SUA **debe rechazar**, uno por archivo |

Los NSS de prueba se generan con **dígito verificador válido** (`digitoVerificadorNss`):
sin eso el SUA rechaza al trabajador antes de mirar nada más.

### Antes de importar: dos rutas, y ninguna es «nomás darle»

Esto escribe en la base del SUA y **cambia la liquidación del mes**. Una de dos:

- **Ruta A (recomendada) — registro patronal de prueba.** Dar de alta un patrón ficticio
  en **Actualizar → Patrones**, correr el generador con ese registro, inyectar ahí y al
  terminar **eliminar el patrón**. La empresa real no se toca. El propio SUA documenta el
  layout de importación de patrones (**313 posiciones**), por si se quiere armar también.
- **Ruta B — respaldo y restauración.** **Utilerías → Respaldar Información** antes de
  importar, inyectar en el patrón real, verificar y **Utilerías → Restaurar Información**
  para volver atrás.

### Dónde se importa

**Actualizar → Trabajadores → pestaña «Importar Datos»**. Son cinco rutinas distintas y
cada archivo va en la suya:

| Rutina del SUA | Archivo |
|---|---|
| Importar Trabajadores | `Aseg.txt` (168) |
| Importar Datos Afiliatorios | `Afil.txt` (80) |
| Importar Movimientos | `Movt.txt` (49) — bajas, reingresos, modificaciones, **incapacidades y ausentismos** |
| Importar Incapacidades | `Incap.txt` (57) |
| Importar Movimientos de Créditos INFONAVIT | `Cred.txt` (52) |

**El orden importa**: primero las altas. Un movimiento de alguien que el SUA todavía no
conoce se rechaza.

### Cómo se verifica

El SUA no devuelve acuse: deja los renglones rechazados en su propia carpeta, en
`ErrImpTr.txt` (trabajadores), `ErrImpAf.txt` (afiliatorios), `ErrImpMv.txt`
(movimientos), `ErrImpCr.txt` (créditos) e `ErrImpIn.txt` (incapacidades). El formato de
cada renglón es **el original tal cual + `!Error: <mensaje>`**.

```powershell
powershell -File tools\sua-pruebas\verificar-sua.ps1 -Nrp A1234567890 -Nss "01999999905,01999999913,01999999921"
```

Abre una **copia** de `SUA.MDB` (sólo lectura) y dice, para cada NSS de prueba, qué quedó
en `Asegura`, `Afiliacion`, `Movtos` e `Incapacidades`, y saca de los cinco `ErrImp*.txt`
los rechazos que son de esos NSS. Correrlo **dos veces**: antes de importar —para
confirmar que esos NSS todavía no existen— y después. La clave de la base se pasa con
`-Clave` o en `$env:SUA_PWD`; no se versiona.

### Lo que el SUA rechaza y el archivo no puede saber

Sacado de los `ErrImp*.txt` de una importación real. Son reglas **semánticas**: el renglón
está perfecto y aun así no entra.

| Mensaje del SUA | Qué significa |
|---|---|
| `El Salario Diario Integrado no puede ser igual al anterior` | una modificación **07** con el mismo SBC que ya tiene el trabajador no entra |
| `Ya existe un Movimiento de Crédito en esta fecha o posterior` | los movimientos de crédito van en orden y no se repiten |
| `No se acepta Movimiento de Reinicio por ser de fecha anterior a la última suspensión registrada` | el **17** tiene que ser posterior al último **16** |
| `Número de Crédito ya existe en el N.R.P.: […] con NSS […]` | el número de crédito es único dentro del registro patronal |

El primero es el que más pega en la práctica: NEXO puede generar una modificación de
salario con el mismo SBC y el SUA la tira. Cazarlo antes está en los pendientes.

### Los tipos de movimiento que NEXO no conoce

En la tabla `Movtos` de la base real conviven catorce tipos. NEXO escribe nueve
(01 por `Aseg.txt`, 02, 07, 08, 11, 12 por `Movt.txt`, y 15, 16, 17, 19 por `Cred.txt`).
Quedan tres sin identificar, y el catálogo `TIP_MOVS` **no está en la base**:

| Tipo | Renglones | Lo que se ve en los datos |
|---|---|---|
| `09` | 3 | lleva salario, sin días; sólo en 2013 |
| `13` | 689 | lleva salario, sin días, y **siempre el día 1 del mes** (508 de 689 el 1 de enero) |
| `18` | 14 | de crédito: trae número de crédito, tipo y valor de descuento |

El `13` huele a modificación de salario por revisión anual y el `18` a un cambio del
crédito, pero **eso es deducción, no dato**: hay que cotejarlo con el IMSS o con la ayuda
del SUA antes de escribirlo en el generador.

## Cómo volver a verificar los layouts

Si el SUA se actualiza y algo deja de entrar, el método que sirvió —y que no depende de
ningún manual— es cotejar contra la base del propio SUA:

1. Copiar `C:\Cobranza\SUA\SUA.MDB` (nunca abrir el vivo: `SUA.exe` lo toma en exclusiva).
2. Abrir la copia con ACE OLEDB de 64 bits —el driver ODBC de `.mdb` sólo existe en 32—
   pasando la clave en la cadena: `Jet OLEDB:Database Password=…`.
3. En el SUA, **Utilerías → Exportar Datos a Txt's**: genera `Aseg`, `Afil`, `Movt`,
   `Incap` y `Cred` con los datos que ya tiene dentro.
4. Comparar cada renglón del `.txt` con su renglón de las tablas `Asegura`, `Afiliacion` y
   `Movtos`. Ahí salen las posiciones, y salen de verdad: así se descubrió que el valor del
   descuento cambia de escala según el tipo.

## Lo que NEXO no manda

- **El certificado de incapacidad** (`Incap.txt`, 57 posiciones). El **movimiento**
  afiliatorio de la incapacidad sí se manda, en `Movt.txt` tipo 12 con sus días; lo que
  falta es el certificado con ramo, riesgo y fechas. El layout ya quedó **verificado**
  (arriba, 16 de 16 contra la base), así que es código, no investigación.
- **El descuento por porcentaje** sigue sin confirmarse contra el SUA: no hay un solo caso
  en la base real —ni en la tabla `Asegura`, ni en los 21 renglones de crédito del
  export—. Se escribe con 4 decimales y el generador avisa cada vez.
- **Los tipos 09, 13 y 18**, que existen en la base del SUA y no están identificados (ver
  «Los tipos de movimiento que NEXO no conoce», arriba).
- **El registro patronal** (`Patron.txt`, 313 posiciones). El SUA lo importa y su propia
  ayuda documenta el layout; a NEXO le serviría para armar solo el patrón de pruebas.
