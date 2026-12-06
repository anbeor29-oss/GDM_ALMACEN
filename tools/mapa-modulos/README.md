# Mapa de módulos (PDF)

Genera el PDF **«Mapa de módulos — Facturación · Compras · Almacén»**: por cada
módulo un **mapa mental** (todas sus funciones de un vistazo), un **diagrama de
flujo** (el orden en que ocurren) y una **tabla** de qué hace y cómo lo hace;
cierra con la página de cómo se tocan los tres entre sí y con Contabilidad.

```powershell
node tools/mapa-modulos/generar.mjs
```

Sale en `E:\Banco\GDM_NEXO_Mapa_Facturacion_Compras_Almacen.pdf`, once hojas
tamaño carta horizontal. Para cambiar el destino:

```powershell
$env:SALIDA_PDF = "D:\loquesea\mapa.pdf"; node tools/mapa-modulos/generar.mjs
```

Con `--png` deja además una captura de cada hoja en `revision/`, que es la forma
de revisar el acomodo sin abrir el PDF (esa carpeta no se versiona).

## Qué toca cada archivo

| Archivo | Qué tiene |
|---|---|
| `datos.mjs` | **El contenido**: ramas y hojas del mapa, carriles del flujo, filas de las tablas y los enlaces entre módulos. Es lo único que se edita cuando el sistema cambia. |
| `generar.mjs` | El dibujo (SVG calculado, no a ojo), el HTML, el CSS de impresión y la llamada a Chromium. |

## Lo que hay que saber antes de tocarlo

- **Playwright** no está instalado aquí: se toma el de `tools/imss-opinion`
  (`RUTA_PLAYWRIGHT` lo cambia). Los iconos salen a color porque imprime
  Chromium con `printBackground`.
- La hoja mide **1056 × 816 px**, que es exactamente una carta horizontal, y el
  margen de impresión es **cero**: el aire va en el `padding` de `.pagina`. Si
  se vuelve a poner margen de impresión, cada hoja se parte en dos (ver
  `docs/ERRORES_Y_SOLUCIONES.md` #85).
- El mapa mental **se escala solo** hasta llenar la hoja: un módulo con pocas
  ramas sube el tamaño de letra en lugar de dejar media página en blanco.
- Al terminar avisa si alguna hoja **se desborda**; como `.pagina` recorta lo
  que sobra, sin ese aviso un renglón de más desaparecería en silencio.
