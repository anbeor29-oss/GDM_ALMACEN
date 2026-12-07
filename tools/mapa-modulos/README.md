# Mapa del sistema (PDF)

Genera el PDF **«Mapa del sistema — GDM NEXO»**: por cada módulo un **mapa
mental** (todas sus funciones de un vistazo), un **diagrama de flujo** (el orden
en que ocurren) y una **tabla** de qué hace y cómo lo hace. Cierra con el dibujo
de qué le entrega cada módulo a la contabilidad y con la tabla de lo que los
módulos se hacen entre sí.

```powershell
node tools/mapa-modulos/generar.mjs
```

Sale en `E:\Banco\GDM_NEXO_Mapa_del_Sistema.pdf`, tamaño carta horizontal. Para
cambiar el destino:

```powershell
$env:SALIDA_PDF = "D:\loquesea\mapa.pdf"; node tools/mapa-modulos/generar.mjs
```

Con `--png` deja además una captura de cada hoja en `revision/`, que es la forma
de revisar el acomodo sin abrir el PDF (esa carpeta no se versiona).

## Qué toca cada archivo

| Archivo | Qué tiene |
|---|---|
| `modulos/<nombre>.mjs` | **El contenido de un módulo**: su mapa mental, su flujo y su tabla. Es lo que se edita cuando el sistema cambia. |
| `modulos/indice.mjs` | La lista de módulos y **el orden** en que salen las hojas. |
| `datos.mjs` | Los tres módulos con los que nació el documento (facturación, compras y almacén) y la tabla de enlaces entre módulos. |
| `generar.mjs` | El dibujo (SVG calculado, no a ojo), el HTML, el CSS de impresión y la llamada a Chromium. |

## Agregar un módulo

1. Copiar un archivo de `modulos/` y cambiarle el contenido. Cada uno exporta
   `modulo` (mapa mental: ramas a la derecha y a la izquierda con sus hojas),
   `flujo` (tres carriles de pasos) y `tabla` (función · qué hace · cómo lo hace).
2. Agregarlo a `modulos/indice.mjs`, en el lugar donde deba salir.
3. Correr el generador y mirar las capturas de `revision/`.

**El contenido se saca del código, no de la memoria.** Cada hoja del mapa debe
corresponder a algo que existe: una ruta, un servicio, una pantalla. Cuando una
cifra importa —una cuenta contable, un número de campos, un porcentaje— hay que
ir a verla al archivo antes de escribirla.

## Lo que hay que saber antes de tocarlo

- **Playwright** no está instalado aquí: se toma el de `tools/imss-opinion`
  (`RUTA_PLAYWRIGHT` lo cambia). Los iconos salen a color porque imprime
  Chromium con `printBackground`.
- La hoja mide **1056 × 816 px**, que es exactamente una carta horizontal, y el
  margen de impresión es **cero**: el aire va en el `padding` de `.pagina`. Si
  se vuelve a poner margen de impresión, cada hoja se parte en dos (ver
  `docs/ERRORES_Y_SOLUCIONES.md` #85).
- El mapa mental **se escala solo** hasta llenar la hoja: un módulo con pocas
  ramas sube el tamaño de letra en lugar de dejar media página en blanco, y el
  título de la rama se achica lo necesario para caber en su caja.
- Un SVG se agranda **angostando su `viewBox`**, no estirándolo: el lienzo
  escala al ancho de la hoja, así que menos unidades de ancho dan letra más
  grande.
- Al terminar avisa si alguna hoja **se desborda**; como `.pagina` recorta lo
  que sobra, sin ese aviso un renglón de más desaparecería en silencio.
- Las tablas se parten solas a doce renglones por hoja.
