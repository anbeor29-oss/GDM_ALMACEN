# Cuenta de demostración

> Para enseñar NEXO en una presentación sin tocar la cuenta ni los datos de un
> cliente real. Creada el 10/12/2026.

La cuenta es **`demofac@demo.com`**, vive en su **propia empresa** y en ambiente
de **PRUEBAS**. Nada de lo que se haga ahí se mezcla con la operación de nadie ni
toca el PAC de producción.

---

## Cómo se crea (y cómo se resetea la clave)

En el **Web Shell de Render** del servicio backend. El shell abre ya dentro de
`backend/`, así que la ruta va sin ese prefijo:

```
node scripts/crear-usuario-demo.js
```

Es **idempotente**: si la cuenta ya existe, le actualiza la contraseña y los
permisos. O sea que el mismo comando sirve para **resetear la clave antes de
cada presentación**.

### La contraseña

Se genera sola, fuerte, y se imprime **una sola vez en la consola donde corres
el script**. No se guarda en ningún archivo ni se manda por correo: cópiala de
ahí. Si la pierdes, vuelve a correr el script.

Para fijar una tú mismo: `DEMO_PASSWORD='la-que-quieras' node scripts/crear-usuario-demo.js`.

### Variables (todas opcionales)

| Variable | Qué hace | Por omisión |
|---|---|---|
| `DEMO_MODELO` | Correo del usuario cuyos permisos se copian | `Cesar@prokinsport.com` |
| `DEMO_EMAIL` | Correo de la cuenta demo | `demofac@demo.com` |
| `DEMO_RFC` | RFC de la empresa demo | `XAXX010101000` |
| `DEMO_EMPRESA` | Nombre de la empresa demo | `DEMOSTRACIÓN GDM NEXO` |
| `DEMO_PASSWORD` | Contraseña a fijar | una generada al azar |
| `DEMO_FORZAR_CAMBIO` | `true` → pide cambiarla al entrar | `false` |

---

## Qué copia, y qué no

**Sí copia:** rol, grupo de trabajo, módulos extra, módulos denegados y la lista
de módulos habilitados de la empresa del usuario de referencia. Eso es lo que
determina qué ve y qué puede hacer al entrar.

**No copia sus datos.** La empresa demo nace vacía: sin clientes, sin productos,
sin facturas, sin nómina. Copiar los datos de un cliente a una cuenta de
demostración sería enseñar su información a terceros.

**Sí le siembra el catálogo de cuentas del SAT** (nivel 2). No es un adorno: sin
él la cuenta no vería **ningún módulo** — ver más abajo.

---

## Tres límites que hay que saber ANTES de la presentación

### 1. Con XAXX010101000 no se puede timbrar

Ese RFC es el **genérico de «público en general»** y sirve como **receptor**, no
como emisor. Una empresa con ese RFC no tiene CSD a su nombre y el PAC rechaza
el comprobante, **también en su ambiente de pruebas**.

Para enseñar pantallas, capturas, reportes y flujos va perfecto. Si en la demo
necesitas **timbrar de verdad**, corre el script con un RFC de pruebas que sí
tenga CSD y cárgale su certificado:

```
DEMO_RFC=XXX010101XXX node scripts/crear-usuario-demo.js
```

### 2. La nómina le queda bloqueada

NEXO bloquea el módulo de nómina hasta capturar los **parámetros patronales**
(registro patronal, prima de riesgo, días de aguinaldo, prima vacacional) **y un
CSD**. El CSD la demo no lo puede tener (punto 1).

Si la presentación incluye nómina, **hazla con una empresa que ya los tenga**.

### 3. No se le cobra, pero NO por `billing_exempt`

La bandera `billing_exempt` está reservada por regla de negocio a dos RFC
(GHC1707275Y0 y SAJ10120859A), y esa regla vive en un **CHECK de la base**, no en
TypeScript: ponérsela a la demo hace que Postgres rechace el renglón.

La demo no causa cobro porque su RFC está en **`RFCS_SIN_COBRO`**
(`backend/src/modules/billing/facturacion-usuarios.service.ts`), que es la lista
prevista para ambientes de prueba y cuentas de demostración.

**Si corres el script con otro `DEMO_RFC`, agrégalo a esa lista** o la demo
entrará en el corte del día 30. El script te avisa al final si el RFC que usaste
no está ahí.

En pantalla, el contador de timbres de esa empresa no enseña pesos: dice que está
en ambiente de prueba.

---

## Por qué el script siembra el catálogo de cuentas

NEXO bloquea a toda empresa **nueva** hasta que firma el contrato de servicio: al
entrar sólo se ve la tarjeta «Activa tu empresa» y el menú vacío.

«Nueva» se mide con `has_operation`, que es verdadero si la empresa tiene
facturas **o** catálogo contable. Y la demo **no puede salir por la puerta
prevista**: firmar el contrato exige la **e.firma del propio RFC**, y
XAXX010101000 no tiene e.firma. El camino normal está cerrado por definición.

Por eso el script le siembra el catálogo del SAT, que además es el alta normal de
cualquier empresa y le da algo real que enseñar. **No se le inventan facturas**:
eso sí sería simular operación.

Si el script avisa de que no pudo sembrarlo, la cuenta queda creada pero sin
módulos; hay que sembrar el catálogo del SAT en esa base
(`npm run contabilidad:sembrar`) y volver a correrlo.

Esto siembra el **catálogo**, que es lo que abre la puerta. La activación
completa de contabilidad —ejercicio, periodos, ajustes— se hace desde la pantalla
de Contabilidad, ya dentro. Para enseñar el sistema no hace falta; para llevar
contabilidad en la demo, sí.

---

## Si al entrar sale «Activa tu empresa»

El catálogo no se sembró. Mira la salida del script: lo dice con todas sus
letras. Ver la sección de arriba.

## Si sale «Tu grupo de trabajo (VENTAS) no tiene acceso»

No es un error: la cuenta **heredó** el grupo del usuario de referencia. Si
quieres que la demo vea todo, copia de un usuario ADMIN:

```
DEMO_MODELO=un.admin@tuempresa.com node scripts/crear-usuario-demo.js
```

---

Ver también: `BITACORA.md` (10/12/2026) y `ERRORES_Y_SOLUCIONES.md` #122, #123,
#124 y #128.
