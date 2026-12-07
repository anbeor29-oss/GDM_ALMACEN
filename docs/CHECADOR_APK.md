# El APK del Checador — qué es, qué trae y cuándo hay que volver a generarlo

`E:\Banco\Checador.apk` (3.0 MB) es lo que se instala en las tabletas y los
teléfonos para el reloj checador. Revisado el **07/12/2026** contra el APK
mismo y contra el sitio en vivo.

> **Lo primero, porque es lo que casi siempre se pregunta:** este APK **no hay
> que volver a generarlo** cuando cambia el checador. No trae la aplicación
> adentro: trae la dirección. Cada vez que se despliega NEXO, las tabletas ven
> la versión nueva al abrir la app, sin reinstalar nada.

---

## Qué es, exactamente

Es una **TWA** (*Trusted Web Activity*): una cáscara de Android que abre el
checador —que es una PWA— a pantalla completa, usando el motor de Chrome que ya
está en el aparato. No hay código del checador adentro: ni HTML, ni JavaScript,
ni los modelos faciales. Lo único que lleva es la dirección a la que apunta, el
nombre, el ícono y la pantalla de arranque.

La generó **PWABuilder** a partir de `manifest.webmanifest`.

## Lo que trae por dentro (verificado, no de memoria)

| | |
|---|---|
| Paquete | `com.onrender.gdm_almacen_frontend.twa` |
| Versión | `versionCode 1` · `versionName 1.0.0.0` |
| Abre | `https://gdm-almacen-frontend.onrender.com/checador/kiosco` |
| Dominio verificado | `gdm-almacen-frontend.onrender.com` |
| Nombre en la tableta | **Checador** |
| Orientación | `portrait-primary` (vertical) |
| Android mínimo | 6.0 (API 23) · compilado contra API 36 |
| Permisos que pide | **sólo** `POST_NOTIFICATIONS` |
| Si no hay TWA | cae a *Custom Tab* (`fallbackType = customtabs`) |
| Firmado por | `CN=Checador Admin, O=GDM NEXO · Checador` |
| Vigencia del certificado | 21/09/2026 → 24/06/2081 |
| Huella SHA-256 | `63:84:13:B4:61:E0:1E:4B:4B:2D:38:B8:08:7B:95:3C:E4:52:82:DB:B1:F1:51:45:1F:AA:DC:51:67:9F:80:89` |

### La cámara no aparece en los permisos, y está bien

Una TWA no abre la cámara: la abre **Chrome**, que ya tiene ese permiso. La
primera vez que alguien se para frente al kiosco, Chrome pregunta «¿permitir la
cámara?» para ese sitio y se queda permitido. Por eso el APK no necesita
`android.permission.CAMERA` — y por eso **la tableta sí necesita Chrome**
instalado y al día (ver abajo).

## El enlace con el sitio: `assetlinks.json`

Para que la app abra **sin barra de direcciones** —que es lo que la hace un
kiosco y no un navegador— el sitio tiene que reconocer al APK. Eso vive en
`frontend/public/.well-known/assetlinks.json`, y está **bien**: el paquete y la
huella del archivo publicado coinciden carácter por carácter con los del APK.

Si algún día esa huella deja de coincidir, la app sigue abriendo pero **con la
barra del navegador a la vista**, y el empleado puede salirse del kiosco.

## Cuándo SÍ hay que generar un APK nuevo

Sólo cuando cambia algo de la **cáscara**:

1. **Cambia la dirección.** Es el caso que va a llegar: hoy
   `gdm-almacen-frontend.onrender.com` es el servicio de **desarrollo** (rama
   `main`); el de producción (rama `produccion`) todavía no existe. El día que
   se cree, tendrá otra dirección y **este APK seguirá mandando las tabletas al
   de desarrollo**. Ese día hay que generar uno nuevo y publicar el
   `assetlinks.json` en el dominio nuevo.
2. Cambia el nombre, el ícono o la pantalla de arranque.
3. Cambia la orientación (hoy es vertical; una tableta de pared suele ir
   horizontal).
4. Google Play exige un `targetSdk` más nuevo — sólo si algún día se sube a
   Play; para instalarlo a mano no aplica.

Al generar uno nuevo, dos cosas obligatorias:

- **La MISMA llave.** Con otra llave, Android se niega a instalar encima de la
  que ya está (hay que desinstalar y perder los datos del equipo) y el
  `assetlinks.json` deja de validar hasta que se le ponga la huella nueva.
- **Subir el `versionCode`** a 2, 3, … Con el mismo número, el aparato no
  reconoce el archivo como una actualización.

## Lo irremplazable: la llave

Está en `E:\Banco\CHECADOR\`:

```
signing.keystore          <- la llave (PKCS12). SIN ESTO no hay actualizaciones nunca.
signing-key-info.txt      <- su contraseña y el alias. NO va a git, NO se comparte.
Checador.apk              <- copia idéntica del que está en E:\Banco
Checador.aab              <- el paquete para Google Play, por si algún día se sube
assetlinks.json           <- copia del que se publicó en el sitio
```

> **Respaldar esa carpeta.** Si se pierde el `signing.keystore`, no hay forma de
> actualizar la app instalada en las tabletas: habría que generar otra con otro
> paquete, desinstalar la vieja de cada aparato e instalar la nueva.

Vale la pena comprobar **una vez** que la llave guardada es de verdad la que
firmó el APK (el `.keystore` es PKCS12, así que el certificado va cifrado y no
se puede comparar sin la contraseña). Con la contraseña que está en
`signing-key-info.txt`:

```
keytool -list -v -keystore "E:\Banco\CHECADOR\signing.keystore"
```

La huella SHA-256 que imprima tiene que ser la de la tabla de arriba.

## Instalar en una tableta

1. Pasar el `Checador.apk` al aparato (cable, correo o una carpeta compartida).
2. Al abrirlo, Android pide permitir instalar de «orígenes desconocidos» para la
   app desde la que se abrió. Se permite y se instala.
3. Abrirla: cae directo en el kiosco. Si pide credenciales, se entra con la
   cuenta **CHECADOR** del equipo y se marca la casilla de recordar — así el
   aparato vuelve a entrar solo cada vez (`utils/kioscoAuto.ts`).
4. La primera vez, Chrome pregunta por la cámara: permitir.
5. La primera vez también baja ~7 MB de modelos faciales. Después quedan en
   caché (`public/sw.js`) y ya no se vuelven a bajar.

### Lo que la tableta necesita

- **Chrome instalado y actualizado.** Es el motor de la TWA. Sin un navegador
  con Custom Tabs, la app abre el sitio en un navegador cualquiera y pierde la
  pantalla completa.
- **Android 6 o más** (casi cualquier aparato de los últimos diez años).
- **Anclaje de pantalla** (Ajustes → Seguridad → Anclar pantalla), si se quiere
  que nadie salga de la app. El APK por sí solo no impide salir: el botón de
  inicio sigue funcionando.
- Enchufada. La pantalla no se apaga mientras el kiosco está abierto (la página
  pide `wakeLock`), pero eso consume batería.

## Cómo se revisó este APK

Sin herramientas de Android en la máquina (no hay SDK, ni `aapt`, ni `apktool`):
el APK es un ZIP, así que se abrió, se decodificó el `AndroidManifest.xml`
binario y la tabla de recursos con dos lectores propios, y el certificado se
sacó de `META-INF/*.RSA` con .NET. La huella se comparó contra la que el sitio
publica, pidiéndosela al sitio en vivo. Todo lo de la tabla salió de ahí.
