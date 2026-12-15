# Vigencias de certificados — la lista de arriba

> `/admin/vigencias`, sólo super admin. Escrito el 15/12/2026.

## Qué resuelve

Cada empresa tiene dos certificados que caducan:

- la **e.firma** (FIEL), con la que se baja el buzón, la opinión de cumplimiento
  y los XML del SAT. Vive en `sat_credenciales.vigencia_hasta`;
- el **sello digital** (CSD), con el que se timbra. Vive en
  `companies.csd_valid_to`.

Cuando uno de los dos vence, lo que se rompe no es una pantalla: **ese cliente
deja de facturar**, o se queda sin descargas del SAT.

Dentro de cada empresa ya se avisa a 30 y 15 días y se bloquea a 5. Pero eso sólo
lo ve quien entra a ESA empresa, que normalmente es el cliente — y se entera el
día que ya no timbra. Esta pantalla es la de arriba: **todos los clientes de una
vez, el que caduca antes primero**, para que la llamada se haga con tiempo.

## Las tres columnas que se pidieron

| Columna | Qué trae |
|---|---|
| **e.firma** | vigencia en **DD/MM/AAAA** + días que faltan |
| **Sellos (CSD)** | lo mismo, del certificado de sello |
| **Falta** | cuál de los dos es el que urge |

Ordenado **de menor tiempo a caducar**, que es lo único que hace útil la lista.

## Decisiones que no son obvias

**De la e.firma se toma la que MÁS TARDE vence** de las que no están borradas. Si
alguien subió la nueva antes de que caducara la vieja, lo que vale es la nueva;
mostrar la vieja haría saltar una alarma falsa. Lo resuelve el SQL con
`max(s.vigencia_hasta)` y `estado <> 'BORRADA'`, y hay una prueba sobre el texto
del SQL porque la regla depende de que la consulta pida eso (ERRORES #134).

**Los días se cuentan por FECHA, no por horas.** Un certificado que vence hoy vale
hoy entero. Contando milisegundos, a las 23:00 diría «venció ayer» de algo que
todavía sirve. La vigencia del SAT es una fecha, así que ambos extremos van a
medianoche y la resta es en días cerrados.

**Sin certificado cargado es `null`, no cero.** Cero significaría «vence hoy» y
encabezaría la lista. Una empresa sin e.firma es otro problema —real, y por eso
se cuenta aparte— pero no una urgencia de mañana. Esas filas van al final.

**Los mismos cortes que los avisos de cada empresa**: 30 avisa, 15 insiste, 5
bloquea. Si la lista de arriba usara otros números, arriba y abajo dirían cosas
distintas del mismo certificado.

## Antes de tocarlo

```powershell
cd E:\Obsidian\GDM_NEXO\backend; npx jest admin-vigencias
```

Y para verlo con datos, sin tener que cargar certificados a mano — pone fechas de
prueba en las empresas locales, imprime la lista como la pintará la pantalla, y
**limpia lo que metió**:

```powershell
cd E:\Obsidian\GDM_NEXO\backend; npx ts-node --transpile-only scripts/ensayo/ver-vigencias.ts
```

---

## De dónde sale cada fecha (y por qué importa)

| Certificado | Fuente | Por qué |
|---|---|---|
| **e.firma** | `max(sat_credenciales.vigencia_hasta)` de las no borradas | si se subió la nueva antes de que caducara la vieja, vale la nueva |
| **Sello** | se **parsea el `.cer`** (`companies.csd_cer_data`) | es lo que hace el bloqueo de cada empresa; la columna `csd_valid_to` es una copia que puede quedarse atrás |

Si el `.cer` falta o no se puede parsear, se cae a `csd_valid_to`: más vale una
fecha de respaldo que ninguna. Si no hay ni una ni otra, queda **«sin cargar»** —
nunca una fecha inventada.

**La vigencia del `.cer` se lee en UTC.** Un certificado que vence a las 00:30 UTC
leído en la zona de México sería el día anterior, y un certificado que parece
vencer un día antes dispara el bloqueo un día antes. Hay una prueba con un `.cer`
fijo generado para esa hora: uno generado al vuelo vence a la hora en que se
generó, y a media mañana las dos lecturas coinciden — una prueba que nunca falla
aunque el código esté mal.
