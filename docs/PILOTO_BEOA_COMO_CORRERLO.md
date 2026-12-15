# Piloto BEOA730829LJ0 — cómo correrlo, paso a paso

> **15/12/2026.** La herramienta ya tiene todo lo que el piloto pide. Esto es la
> guía de ejecución: qué teclear, en qué orden y qué mirar antes de aplicar cada
> paso. **Nada de esto se ha corrido todavía contra el catálogo real.**

---

## Antes de empezar: dos cosas del documento original

**1. El RFC está mal escrito en la especificación.** Dice `BEAO730829LJ0`; el
real es **`BEOA730829LJ0`** (BE-rnal O-rnelas A-ntonio). Confirmado contra la
base: la empresa existe y se llama ANTONIO BERNAL ORNELAS.

**2. El separador ya está corregido.** La captura del 15/12 muestra
`#-##-##-###` y `#-#-##-##-###` con guiones, así que el renumerador de separador
ya se corrió. El código interno nunca lleva punto, y ahora el motor de series
**se niega a trabajar** si la máscara tiene uno: manda corregirlo primero.

---

## Lo que dice el diagnóstico hoy

```
ANTONIO BERNAL ORNELAS   179 ctas   #-##-##-###  →  #-#-##-##-###   NO COINCIDE
```

La configurada tiene **4 segmentos**; la deducida, **5**.

**Y aquí hay que pararse a pensar, porque el motor se equivocaría.** El objetivo
del piloto es `2-10-05-001`, que son **4 segmentos**: encaja en la máscara
**configurada**, no en la deducida. O sea: la configurada es la buena, y la
deducción está contaminada por las cuentas mal numeradas — hay suficientes
cuentas de 5 segmentos como para que el deductor crea que ésa es la estructura.

**Consecuencia práctica: NO uses «Usar la máscara deducida» en esta empresa.**
Propondría adoptar `#-#-##-##-###`, que es justo al revés de lo que se busca.
La corrección de la máscara está pensada para el caso en que la configuración se
quedó atrás; aquí es la deducción la que está sucia.

> Esto es un límite real del diagnóstico y conviene que quede escrito: cuando
> más de la mitad del catálogo está mal, lo que el catálogo «usa» no es lo que
> el catálogo «debería usar». El motor deduce lo primero.

---

## El ensayo ya se corrió (15/12/2026)

**Contra Postgres de verdad, no contra pruebas.** Se montó en la base local un
catálogo que reproduce el caso —ocho proveedores entre `2-10-00-100` y
`2-10-09-900`, con pólizas, partidas y referencias de texto—, se corrió simular →
aplicar, se comprobó el resultado y se borró todo. Script:
`backend/scripts/ensayo/piloto-serie.ts`.

Resultado:

```
cambios: 8 · intactas: 2 · choques: 0 · referencias: 2 en 1 tabla

2-10-00-100 -> 2-10-05-001   ACEROS DEL BAJIO SA DE CV
2-10-00-300 -> 2-10-05-002   COMBUSTIBLES Y LUBRICANTES DEL CENTRO
2-10-01-200 -> 2-10-05-003   DISTRIBUIDORA FERRETERA LA PIEDAD
2-10-02-100 -> 2-10-05-004   EMPAQUES INDUSTRIALES DEL NORTE
2-10-03-400 -> 2-10-05-005   FLETES Y MANIOBRAS GUANAJUATO
2-10-05-700 -> 2-10-05-006   HERRAMIENTAS Y EQUIPO IRAPUATO
2-10-07-200 -> 2-10-05-007   PAPELERIA Y CONSUMIBLES MORELIA
2-10-09-900 -> 2-10-05-008   TRANSPORTES UNIDOS DEL CENTRO

se quedan: 2-10 y 2-10-05 (son las madres de la serie)
agrupador 201.01 puesto a las 8 · 2 referencias arrastradas · 8 apuntes de rastro

SALDOS   antes 36,002.96   despues 36,002.96   IDENTICOS
```

**Y encontró dos fallos que las 24 pruebas no veían.** Los dos están arreglados,
con prueba y sabotaje; están contados en `ERRORES_Y_SOLUCIONES.md` 136 y 137:

1. **El orden salía arbitrario.** La fecha de alta se comparaba como texto, y el
   driver de Postgres entrega un `Date`: `String(new Date())` da
   «Thu Feb 19 2026…», que alfabéticamente ordena **por día de la semana**. Las
   fixtures de prueba usaban cadenas ISO, donde el orden alfabético sí coincide
   con el cronológico — por eso pasaban. En el primer ensayo la cuenta más
   antigua acabó en el `008`. Ahora se comparan milisegundos.
2. **El agrupador no se comprobaba contra el catálogo del SAT.** La columna tiene
   llave foránea, así que `201.1` en vez de `201.01` habría pasado la simulación
   y reventado a mitad de la transacción con un error de Postgres. Ahora la
   simulación lo valida y nombra los buenos.

De paso, el catálogo del SAT confirma los parámetros: **`201.01` es «Proveedores
nacionales»** y **`201.02` «Proveedores extranjeros»**. La separación que pide el
documento tiene su propio agrupador, así que son **dos pasadas** del renumerador
con bases y agrupadores distintos, no una.

---

## El orden

### Paso 1 — Mirar qué hay, sin tocar nada

Super Admin → Normalizador del catálogo → busca `BEOA730829LJ0` → **Diagnosticar**.

Lo que importa de esa pantalla:

- **Cuántas cuentas** cuelgan de `2-10` y cómo están repartidas.
- Cuántas quedan en la lista de **«hay que decidirlo a mano»**.
- Si hay **periodos cerrados**: los hay (8), y **no importan** para renumerar.
  Las partidas y los saldos guardados apuntan a la cuenta por UUID, no por
  código, así que no se toca ni un importe. Está verificado contra la base.

### Paso 2 — Ordenar los proveedores

En el panel **«Ordenar una familia de cuentas»**, teclea:

| Campo | Valor | Por qué |
|---|---|---|
| Cuentas que cuelgan de | `2-10` | Toda la familia de proveedores |
| Aterrizan bajo | `2-10-05` | La subcuenta destino que pide el piloto |
| Desde el número | `1` | `001`, `002`, `003`… |
| Agrupador SAT | `201.01` | El que indica el documento |

Pulsa **Simular**. Lee esto antes de aplicar:

- **El orden.** La pantalla dice con qué criterio se ordenó: *fecha de alta de
  la cuenta; a igualdad de fecha, el código que tiene hoy.* Quién se queda con
  el `001` es una decisión, no un detalle — si el orden que quieres es otro
  (alfabético, por saldo, por RFC), dilo y se cambia antes de aplicar.
- **La tabla** `hoy → queda`, cuenta por cuenta, con cuántas partidas tiene cada
  una. Las partidas **no se mueven**; la columna está para que se vea el tamaño
  de lo que se está tocando.
- **Las intactas**: la madre `2-10`, la subcuenta `2-10-05` y cualquier
  concentradora. No entran nunca.
- **El agrupador**: si alguna cuenta ya tiene uno distinto de `201.01`, se avisa
  y **no se le cambia**. Ese dato se le declara al SAT; cambiarlo solo sería
  decidir por quien lleva la contabilidad.

Si todo cuadra: **Renumerar N cuenta(s) ahora**.

### Paso 3 — Comprobar que nada se movió

Abre balanza y balance del mismo periodo y coteja los totales con los de antes.
**No deberían cambiar ni un centavo.** Verlo cuesta dos minutos y es la única
prueba que vale.

---

## Lo que hace el motor por dentro, en una transacción

1. **Dos pasadas sobre el catálogo.** Primero todas las cuentas salen a un
   código temporal, después aterrizan en el definitivo. No es un capricho: una
   serie se renumera sobre sí misma —la que está en el `003` puede tener que
   irse al `001` mientras otra llega al `003`— y a una sola pasada el índice
   único revienta a media lista contra un código que iba a quedar libre dos
   renglones después.
2. **El agrupador**, sólo donde falta.
3. **La configuración que guarda el código como texto**: once columnas en diez
   tablas. Si no se arrastraran, la configuración quedaría apuntando a códigos
   que ya no existen y el síntoma aparecería días después, lejos de la causa.
4. **El rastro**, con motivo `SERIE`, para poder contestar después la única
   pregunta que se hace: «esta cuenta antes se llamaba de otra forma, ¿cuál?».

Si algo falla, no se aplica nada.

---

## Lo que el motor se niega a hacer

- **Trabajar con máscara de punto.** Manda corregir el separador primero.
- **Inventar capacidad.** Si son más cuentas de las que caben en el último
  segmento, se para y pide una decisión. No agrega dígitos por su cuenta.
- **Pisar un destino ocupado** por una cuenta que no se mueve.
- **Tocar concentradoras o la cuenta madre.** Moverlas dejaría a sus hijas
  colgando de un código que ya no existe, y eso sí rompe el balance.
- **Aplicar una simulación que ya no corresponde.** Si el catálogo cambió entre
  simular y aplicar, se niega y pide simular otra vez.
- **Cambiar un agrupador que ya tiene valor.**

---

## Lo que queda fuera de este piloto

- **Separar nacionales de extranjeros.** El documento lo pide («si hay
  proveedores nacionales, extranjeros u otras clases, conservarlas separadas»).
  Hoy el filtro es un prefijo: si los extranjeros cuelgan de otro prefijo, se
  corren en dos pasadas con bases distintas; si están mezclados bajo `2-10` sin
  nada que los distinga, **hay que separarlos antes a mano**. El motor no
  adivina la clasificación de un proveedor.
- **Validar que `2-10-05` sea la subcuenta correcta** y que `201.01` le
  corresponda. El propio documento lo llama «validación previa indispensable» y
  es un juicio contable, no un cálculo.
- **El aviso del `NumCta` al SAT.** Si el catálogo de esta empresa ya se envió
  por el Buzón, renumerar obliga a reenviarlo. NEXO no sabe qué se envió — sólo
  genera el XML — así que esa comprobación es tuya. Ver
  `REACOMODO_CATALOGO_REPLANTEO.md`, decisión D-2.
