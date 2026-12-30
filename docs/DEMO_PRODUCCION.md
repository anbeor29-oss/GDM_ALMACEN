# Demo de Producción — aprender el módulo con una empresa de ejemplo

**Para qué.** Probar Producción de punta a punta (receta → orden → consumo → cierre →
póliza) en una empresa que **no es de nadie**, ver qué permisos hacen falta y dejar
configuradas las 11 cuentas. Al terminar se borra la demo y **la configuración de cuentas
se queda como plantilla** para cualquier empresa.

Todo lo de la demo es **inventado**: RFC `DPR261229AB1`, precios de harina y azúcar,
la galleta. No es una cifra fiscal de nadie.

---

## 1. Crear la demo (Web Shell de Render, servicio de DESARROLLO)

El Web Shell abre ya dentro de `backend/`:

```
node scripts/demo-produccion.js crear
```

Imprime el usuario (`demoprod@demo.com`) y **una contraseña que no se guarda en ningún
lado**: cópiala de ahí. Si la pierdes, corre `crear` otra vez (la resetea y completa lo que
falte; no duplica nada).

Lo que deja hecho:

| Qué | Detalle |
|---|---|
| Empresa | «DEMO PRODUCCIÓN GDM NEXO», ambiente **PRUEBAS** (no timbra en real), sin cobro (`RFCS_SIN_COBRO`) |
| Módulos | Productos, Almacén, **Producción**, Contabilidad, Reportes, Punto de venta, Checador, Nómina, Compras, Proveedores, Mensajes |
| Contabilidad | Catálogo del SAT (niveles 1 y 2), ejercicio y 12 periodos; si se crea en diciembre, también el ejercicio siguiente |
| Usuario | `demoprod@demo.com`, **ADMIN de la demo** → todas las capacidades, también `produccion:costos` |
| Cuentas | Las **11 de Producción**, asignadas (ver §4) |
| Almacén | «Planta (demo)» |
| Productos | `DEMO-HARINA` 200 kg a $18 · `DEMO-AZUCAR` 100 kg a $25 · `DEMO-GALLETA` (pieza, terminado, sin existencia) |

Si ya había una **plantilla** guardada, las cuentas salen de ella en vez de la propuesta de §4.

## 1 bis. O cargar el EJEMPLO COMPLETO del frasco (todo ya capturado)

```
CONFIRMAR=VACIAR node scripts/demo-produccion.js frasco
```

Vacía la demo (guarda la plantilla, la borra y la vuelve a crear con el **mismo usuario y la misma
contraseña**) y deja capturado un lote de **100,000 frascos de vidrio de 250 ml** de punta a punta:
dos almacenes, 9 productos con existencia, energía (luz, gas, diésel, agua), 5 centros, 6 máquinas con su
consumo, 8 trabajadores de Nómina con **salario mínimo 2027** y su costo por hora con prestaciones y cuotas
**IMSS 2027**, la receta autorizada y la orden fabricada, con checadas, reparto, entregas, devolución,
cierre y póliza. El día de la fabricación es **ayer** (el reparto no admite días que no han pasado).

Para fabricar tú otro lote (otros 100,000 de 250 ml, o 50,000 de 500 ml con receta nueva): **`docs/GUIA_FRASCOS_PASO_A_PASO.pdf`**.
Como los trabajadores de la demo no tienen rostro enrolado, su asistencia de práctica se pone con
`node scripts/demo-produccion.js checadas [AAAA-MM-DD]` (hoy si no se da fecha); el reparto, al día siguiente.

Los pasos para recorrerlo, sin tecnicismos: **`docs/PASOS_FRASCO_100MIL.xlsx`** (hojas Pasos, Datos, Mano
de obra 2027, Costo del lote, Póliza, Para practicar). Ensayo: `scripts/ensayo/demo-frasco.ts`.

## 2. Lo que capturas tú (es lo que vienes a aprender)

El orden es el de `docs/MAPA_PRODUCCION.pdf` («El orden para la primera vez»):

1. **Producción → Energía:** la fuente «Luz» y su precio por kWh (invéntalo, p. ej. $3.00).
2. **Producción → Centros y recursos:** un centro «Horneado»; una máquina «Horno» con sus
   horas normales del mes, su tarifa por hora y su consumo en kWh.
   *(Opcional)* una persona ligada a un trabajador de Nómina, con su tarifa.
3. **Producción → Recetas:** «Galleta» para `DEMO-GALLETA`, base **1 pieza**:
   - materiales: 0.25 kg de harina y 0.10 kg de azúcar;
   - una etapa en «Horneado» con el horno, p. ej. 2 minutos;
   - merma normal, p. ej. 2 %.
   Pulsa **Simular**: el material teórico de una pieza es 0.25 × 18 + 0.10 × 25 = **$7.00**,
   más la máquina y la energía de la etapa. Después **Autorizar**.
4. **Producción → Órdenes:** nueva orden de 100 galletas → **Autorizar** → **Liberar**
   (aparta 25 kg de harina y 10 kg de azúcar) → **Sacar material**. En Almacén se ve bajar
   la existencia.
5. *(Opcional)* **Checador** y **Producción → Mano de obra:** proponer, revisar y aplicar el
   reparto de las horas.
6. **Órdenes:** **Entregar** lo producido al almacén (entra al costo estándar), **Terminar**,
   **Calcular el cierre** y **Cerrar**. Al cerrarse, la orden **hace su póliza**.
7. **Producción → Contabilización:** la póliza de la orden; con el mes terminado,
   **Costo de ventas** (si vendiste galletas en Punto de venta) y **Puentes del mes**
   (saldar mano de obra e indirectos). Baja el **papel de trabajo** y cuadra.

## 3. Permisos: qué ve cada quien

El usuario de la demo es ADMIN y ve todo. Para aprender los permisos, crea desde
**Usuarios** otro usuario de la misma empresa con una plantilla de capacidades:

| Plantilla | Qué puede |
|---|---|
| Jefe de producción | Todo Producción, con autorizaciones y **costos** |
| Grupo PRODUCCION (sin plantilla) | Catálogos, recetas, órdenes, consumir, mano de obra, cerrar — **sin** autorizar ni ver costos |
| Operador de producción | Sólo sacar y devolver material de las órdenes |
| Almacén (grupo) | Su almacén, y surtir a las órdenes |

`produccion:costos` **no la hereda un MANAGER**: ver costos es ver sueldos. Si creas otro
usuario, **bórralo antes** de borrar la demo (el borrado se niega si hay otros usuarios).

## 4. Las 11 cuentas que deja la demo

Es una **propuesta para enseñar**, no una regla. Se crean como subcuentas (el número lo pone la
máscara del catálogo) y heredan el agrupador del padre. **Revísalas y corrígelas** en
Contabilidad → Asignación de cuentas → Producción: lo que dejes es lo que viaja en la plantilla.

| Papel | Cuenta de la demo | Cuelga de |
|---|---|---|
| Almacén de materias primas | Materia prima y materiales | Inventario |
| Producción en proceso | Producción en proceso | Inventario |
| Almacén de producto terminado | Productos terminados | Inventario |
| Mano de obra aplicada (puente) | Mano de obra aplicada a producción | Gastos indirectos de fabricación |
| Indirectos aplicados (puente) | Indirectos aplicados a producción | Gastos indirectos de fabricación |
| Merma anormal | Merma anormal de producción | Costo de venta y/o servicio |
| Variación del periodo | Variaciones de producción | Costo de venta y/o servicio |
| Costo de ventas de lo fabricado | Costo de ventas de lo fabricado | Costo de venta y/o servicio |
| Ajustes y mermas de terminados | Ajustes y mermas de terminados | Costo de venta y/o servicio |
| Gasto de sueldos (se salda la MO) | Sueldos de planta (mano de obra) | Gastos indirectos de fabricación |
| Gasto de indirectos (máquina y energía) | Gastos de fabricación (máquina y energía) | Gastos indirectos de fabricación |

«Sueldos y salarios» del SAT sale tres veces (gastos generales, de venta y de administración),
por eso la demo no la adivina y crea una de planta.

## 5. Al terminar: guardar la plantilla y borrar la demo

En el Web Shell de Render:

```
CONFIRMAR=BORRAR node scripts/demo-produccion.js borrar
```

1. **Guarda la plantilla** con las 11 cuentas tal como quedaron (por nombre, padre y agrupador;
   nunca por número).
2. **Borra la empresa demo** con todo lo suyo (órdenes, recetas, pólizas, kardex, ventas) y el
   usuario. **No tiene vuelta atrás.** Se niega si la empresa no es la demo, si tiene otros
   usuarios o si timbró algo.

Sólo guardar la plantilla, sin borrar: `node scripts/demo-produccion.js plantilla`.
Borrar sin guardarla: `SIN_PLANTILLA=1 CONFIRMAR=BORRAR node scripts/demo-produccion.js borrar`.

## 6. La plantilla en las demás empresas

En **Contabilidad → Asignación de cuentas → Producción** de cualquier empresa con el módulo,
si faltan cuentas aparece **«Aplicar plantilla»**. Propone, renglón por renglón:

- **usar** la cuenta que ya existe con ese nombre;
- **crear** la subcuenta bajo la cuenta equivalente (por agrupador y nombre del padre), con el
  número que toque en la máscara de ESA empresa y el agrupador de la plantilla, que se confirma;
- o **elige tú** cuando no hay a dónde ponerla.

Nada se crea sin pulsar «Aplicar lo marcado». El súper admin puede volver a guardarla desde
cualquier empresa con las 11 completas («Guardar como plantilla para todas las empresas»).

## Pruebas

- `scripts/ensayo/demo-produccion.ts` (Postgres): 25 comprobaciones; crea, borra con receta, orden,
  consumo, venta POS y póliza; aplica la plantilla en otra empresa; candados. **No corre si ya hay una
  plantilla guardada**, para no pisarla.
- `src/modules/accounting/plantillas-cuentas.test.ts`: la decisión de cada renglón.
