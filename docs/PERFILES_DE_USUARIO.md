# Perfiles de usuario — cómo armar cualquier combinación

> Qué marcar en **Súper Admin → Usuarios → Permisos** para que alguien vea y
> pueda exactamente lo que le toca. El caso resuelto (Cesar, de PROKINESPORT)
> queda como modelo, y después están **todas** las combinaciones de las cinco
> áreas operativas.

---

## 1. Las tres capas, y en qué orden mandan

```
lo que VE = ( módulos del grupo  ∪  módulos adicionales  −  módulos quitados )  ∩  módulos de la empresa
lo que PUEDE = ( base de todo operativo  ∪  capacidades del grupo  ∪  capacidades otorgadas )
```

- **Grupo de trabajo** — un preajuste de módulos. Es el punto de partida, no la
  sentencia: casi ningún puesto real cae entero dentro de un grupo.
- **Módulos adicionales** — suman pantallas que el grupo no da.
- **Módulos quitados** — restan, y **ganan sobre las otras dos**. Es lo que
  permite recortar sin cambiar a nadie de grupo ni inventar grupos nuevos.
- **Módulos de la empresa** — lo contratado. Si aquí falta, no lo ve aunque
  todo lo demás esté bien: sale marcado con 🔒 empresa. Se prende en
  **Empresas → Editar empresa → Módulos**.
- **Capacidades** — qué puede HACER dentro de las pantallas que ve. Sólo
  aplican a usuarios de rol **USER**: ADMIN y MANAGER las traen todas.

Todo operativo trae de base, sin otorgarle nada: **consultar inventario**,
**vender en punto de venta** y **consultar reportes**.

---

## 2. Los bloques: qué marcar por área

Cada área es un paquete de módulos y capacidades. Cualquier puesto es la suma
de los bloques que le toquen — por eso no hace falta un grupo por puesto.

| Área | Módulos | Capacidades | Qué aparece en el menú |
|---|---|---|---|
| **Facturación** | `invoices`, `credit_notes`, `customers`, `exchange_rates`, (`carta_porte` si transporta) | *ninguna* — timbrar no pide capacidad | Facturas, Autofacturación, Cobranza detallada, Notas de Crédito, Complementos de Pago, Clientes, Tipos de cambio |
| **Punto de venta** | `pos` | `pos:sell` *(de base)* | Punto de Venta |
| **Almacén** | `inventory`, `products` | `inventory:adjust`, `warehouse:transfer`, `physical:count`, `physical:authorize` | Almacén: Existencias, Productos, Almacenes, Inventario físico, Kardex · y **Producción** si la empresa la tiene *(ver abajo)* |
| **Producción** | `produccion`, `products`, `inventory` | las ocho `produccion:*` *(ver abajo)* | Producción: Órdenes, Mano de obra y capacidad, Recetas y costo, Centros de costo y recursos, Energía |
| **Compras** | `purchasing`, `suppliers`, `products` | `purchasing:capture`, `purchasing:approve`, `suppliers:manage` | Compras: Faltantes, Órdenes de compra, Recibir XML, Proveedores |
| **Tesorería** | `treasury`, `treasury_banks`, `suppliers` | `treasury:pay` | Tesorería: Bancos · Cuentas por pagar · Pagos programados |

**Las capacidades de almacén, una por una.** `inventory:adjust` es el ajuste
manual de existencias; `warehouse:transfer`, el traspaso entre almacenes;
`physical:count` abre y captura el conteo físico; `physical:authorize` lo cierra
aplicando los ajustes al kardex (y lo cancela). Dárselas las cuatro es el
encargado de almacén completo; sin las dos últimas, cuenta pero no concilia.

**Producción es un módulo aparte (desde el 28/12/2026).** No todos los clientes
fabrican, así que el menú **Producción** sólo aparece si la empresa tiene el módulo
`produccion` (Super Admin → Empresas → «Producción») y el usuario también. La
migración se lo puso sola a las empresas que ya tenían recetas u órdenes; a una
empresa con lista explícita de módulos y sin datos de producción hay que marcárselo.
**Unidades y equivalencias no es de Producción**: sigue en Productos, con
`producto:manage`, porque vender por kilo o por caja no es fabricar.

Qué puede hacer cada quien ahí lo deciden ocho capacidades finas:

| Capacidad | Sirve para | Plantillas que la traen |
|---|---|---|
| `produccion:catalogos` | Centros de costo, recursos, fuentes de energía y su ligue al trabajador | Jefe de producción |
| `produccion:recetas` | Crear y editar recetas en borrador, merma normal incluida | Jefe de producción |
| `produccion:autorizar` | Autorizar recetas y órdenes, o regresarlas a borrador | Jefe de producción |
| `produccion:ordenes` | Crear, liberar y cancelar órdenes | Jefe de producción, Operador |
| `produccion:consumir` | **Sacar y devolver material** (baja existencias) | Jefe, Operador, Almacén |
| `produccion:mano_obra` | Repartir las horas del checador y ver la capacidad | Jefe de producción |
| `produccion:cerrar` | Entregar lo producido, terminar, reanudar y cerrar órdenes | Jefe, Operador |
| `produccion:costos` | **Ver** costos, tarifas e importes; capturar tarifas y precios de energía | Jefe de producción |

**`produccion:costos` no la hereda un MANAGER**: se otorga a propósito. Sin ella el
servidor quita los importes de la respuesta y la pantalla enseña «—». Así el
operador de planta captura y entrega sin ver cuánto cuesta nada.

El grupo de trabajo **PRODUCCION** trae `produccion`, `products`, `inventory` y
`mensajes`, y arranca en Órdenes de producción. Cada pantalla dice qué no se puede
hacer y qué capacidad pedir.

**Compras está partida a propósito.** `purchasing:capture` levanta la orden,
asigna proveedor, recibe mercancía y registra la factura.
`purchasing:approve` mueve el estado: aprobar, marcar comprada, cancelar. Si la
misma persona captura y aprueba, el segundo par de ojos deja de existir — dale
las dos sólo cuando de verdad no haya quien apruebe.

**Tesorería no está partida.** `treasury:pay` es **todo el ciclo**: armar la
remesa, autorizarla, marcarla pagada y capturar pagos manuales. Hoy no hay un
«prepara pero no autoriza»; si hace falta, es una capacidad nueva.

---

## 3. El modelo: Cesar (PROKINESPORT)

Encargado de almacén de compras y ventas: factura, cobra en mostrador, lleva el
inventario, levanta las compras y ve lo que hay que pagar — **sin** los saldos
bancarios de la empresa y **sin** el buzón de XML del SAT.

| Capa | Qué queda |
|---|---|
| **Rol** | USER |
| **Grupo de trabajo** | **Ventas** (trae facturación, notas de crédito, clientes, productos, punto de venta, tipos de cambio, Carta Porte y mensajes) |
| **Módulos adicionales** | ✅ Inventario · ✅ Compras · ✅ Proveedores · ✅ Tesorería |
| **Módulos quitados** | ❌ **XML del SAT · Auditoría** · ❌ **Tesorería · Bancos** |
| **Capacidades** | Autorizar ajustes de inventario · Realizar traspasos · Capturar inventario físico · Autorizar y cerrar conteos · Capturar compras y órdenes · Autorizar pagos a proveedores |

Lo que NO lleva, y por qué: **Aprobar compras** —él las captura, que las apruebe
otro—, **Nómina** y **Contabilidad** —no son su trabajo— y el **Tablero**, que
resume el negocio entero.

> **Si además da de alta proveedores**, agrégale `suppliers:manage`: sin ella ve
> la pantalla de Proveedores y no puede guardar.

---

## 4. Todas las combinaciones

Las cinco áreas: **F** Facturación · **V** Punto de venta · **A** Almacén ·
**C** Compras · **T** Tesorería. Son 31 combinaciones y aquí están todas. En
«Agregar» van los módulos adicionales; en «Quitar», los módulos quitados.

Las capacidades se abrevian con los bloques de §2: **ALM** = las cuatro de
almacén · **CMP** = `purchasing:capture` (+`purchasing:approve` sólo si también
aprueba) · **TES** = `treasury:pay`. Facturar y vender no necesitan nada:
`pos:sell` ya es de base.

### Un área

| # | Perfil | Grupo base | Agregar | Quitar | Capacidades |
|---|---|---|---|---|---|
| 1 | **F** — Facturista | Ventas | — | Punto de venta, Carta Porte* | — |
| 2 | **V** — Cajero de mostrador | Punto de venta | — | — | — |
| 3 | **A** — Almacenista | Almacén | — | — | ALM |
| 4 | **C** — Comprador | Compras | — | — | CMP |
| 5 | **T** — Tesorero | Tesorería | — | — | TES |

\* Carta Porte sólo si la empresa traslada mercancía propia o de terceros.

### Dos áreas

| # | Perfil | Grupo base | Agregar | Quitar | Capacidades |
|---|---|---|---|---|---|
| 6 | **F+V** — Mostrador que factura | Ventas | — | Carta Porte* | — |
| 7 | **F+A** — Factura y almacén | Ventas | Inventario | Punto de venta | ALM |
| 8 | **F+C** — Factura y compras | Ventas | Compras, Proveedores | Punto de venta | CMP |
| 9 | **F+T** — Factura y cobranza/pagos | Ventas | Tesorería, Proveedores | Punto de venta | TES |
| 10 | **V+A** — Mostrador con almacén | Almacén | Punto de venta | — | ALM |
| 11 | **V+C** — Mostrador que resurte | Compras | Punto de venta | — | CMP |
| 12 | **V+T** — Caja y pagos | Tesorería | Punto de venta | — | TES |
| 13 | **A+C** — Almacén y compras | Compras | Inventario | — | ALM + CMP |
| 14 | **A+T** — Almacén y pagos | Tesorería | Inventario, Productos | — | ALM + TES |
| 15 | **C+T** — Compras y pagos ⚠️ | Compras | Tesorería | — | CMP + TES |

⚠️ **C+T merece una pausa.** Quien levanta la compra y además programa el pago
cierra el circuito él solo: captura la factura del proveedor y la paga sin que
nadie más intervenga. Es la combinación clásica de riesgo. Si no hay más
remedio, al menos **no** le des `purchasing:approve`: que un tercero apruebe la
orden antes de que él la pague.

### Tres áreas

| # | Perfil | Grupo base | Agregar | Quitar | Capacidades |
|---|---|---|---|---|---|
| 16 | **F+V+A** | Ventas | Inventario | — | ALM |
| 17 | **F+V+C** | Ventas | Compras, Proveedores | — | CMP |
| 18 | **F+V+T** | Ventas | Tesorería, Proveedores | — | TES |
| 19 | **F+A+C** | Ventas | Inventario, Compras, Proveedores | Punto de venta | ALM + CMP |
| 20 | **F+A+T** | Ventas | Inventario, Tesorería, Proveedores | Punto de venta | ALM + TES |
| 21 | **F+C+T** ⚠️ | Ventas | Compras, Proveedores, Tesorería | Punto de venta | CMP + TES |
| 22 | **V+A+C** | Compras | Punto de venta, Inventario | — | ALM + CMP |
| 23 | **V+A+T** | Tesorería | Punto de venta, Inventario, Productos | — | ALM + TES |
| 24 | **V+C+T** ⚠️ | Compras | Punto de venta, Tesorería | — | CMP + TES |
| 25 | **A+C+T** ⚠️ | Compras | Inventario, Tesorería | — | ALM + CMP + TES |

### Cuatro áreas

| # | Perfil | Grupo base | Agregar | Quitar | Capacidades |
|---|---|---|---|---|---|
| 26 | **F+V+A+C** | Ventas | Inventario, Compras, Proveedores | — | ALM + CMP |
| 27 | **F+V+A+T** | Ventas | Inventario, Tesorería, Proveedores | — | ALM + TES |
| 28 | **F+V+C+T** ⚠️ | Ventas | Compras, Proveedores, Tesorería | — | CMP + TES |
| 29 | **F+A+C+T** ⚠️ | Ventas | Inventario, Compras, Proveedores, Tesorería | Punto de venta | ALM + CMP + TES |
| 30 | **V+A+C+T** ⚠️ | Compras | Punto de venta, Inventario, Tesorería | — | ALM + CMP + TES |

### Las cinco

| # | Perfil | Grupo base | Agregar | Quitar | Capacidades |
|---|---|---|---|---|---|
| 31 | **F+V+A+C+T** — *el caso de Cesar* ⚠️ | Ventas | Inventario, Compras, Proveedores, Tesorería | XML del SAT · Auditoría, Tesorería · Bancos | ALM + CMP + TES |

**Cómo se eligió el grupo base.** El que cubre más de lo pedido con menos
sobrante: si hay facturación, **Ventas**; si no, **Compras**; luego
**Tesorería**, **Almacén** y **Punto de venta**. No es una regla del sistema,
es para teclear menos: lo único que importa es el conjunto final de módulos, y
se llega al mismo lugar por cualquier camino.

**Lo que traen de más los grupos base.** Ventas incluye **Punto de venta** y
**Carta Porte** (quítalos si no van) y **Mensajes**, que conviene dejar: los
recados internos tienen que llegarle a todo el mundo. Compras y Almacén traen
**Productos**; Tesorería, **Proveedores** y **Tipos de cambio**.

---

## 5. Las trampas

**El menú «XML» no es «XML del SAT» en los módulos.** La pantalla de XML del
SAT cuelga del módulo **`auditoria`** —menú y rutas, los dos—, no de
`xml_reader`, que quedó para el importador masivo del súper admin. Si quieres
esconder el buzón de XML, desmarca **XML del SAT · Auditoría**. (Las etiquetas
ya se corrigieron: antes `xml_reader` decía «XML del SAT» y desmarcarlo no
escondía nada.)

**Un módulo marcado que dice 🔒 empresa no se ve.** El permiso está bien, lo
que falta es que la empresa lo tenga contratado. Pasa seguido con **Reportes**.

**Bancos se quita aparte de Tesorería.** `treasury_banks` cuelga de `treasury`:
se alcanza por el padre —a quien le diste Tesorería no hay que otorgarle los
bancos— pero se quita por separado. Quitarlo no es cosmético: el servidor
también niega las rutas `/treasury/bancos/*`.

**El Tablero y Reportes son de la dirección.** No están en ningún grupo
operativo a propósito: resumen el negocio entero —ventas, saldos, márgenes—, y
quien captura no los necesita para trabajar.

**Nómina no se hereda.** Ni por ser MANAGER. Sueldos, CURP, cuentas bancarias y
órdenes de pensión alimenticia son el dato más sensible del sistema: va por el
grupo Recursos Humanos o por otorgamiento individual, nunca de pasada.

**Si un botón no aparece, la cuenta no está rota.** Casi siempre es la
capacidad que falta, no un error. La pantalla esconde lo que el servidor va a
negar; si el servidor lo negaría, el botón no se dibuja.

---

## 6. Dónde vive esto en el código

| Qué | Dónde |
|---|---|
| Módulos por grupo (manda) | `backend/src/middleware/permissions.ts` |
| Módulos por grupo (espejo del menú) | `frontend/src/utils/permissions.ts` |
| Capacidades, grupos y plantillas | `backend/src/modules/auth/capabilities.ts` |
| Las tres capas resueltas en el frontend | `usuarioVe()` en `frontend/src/utils/permissions.ts` |
| Qué puede hacer el usuario, preguntado al servidor | `frontend/src/utils/capacidades.ts` |
| Pantalla de permisos | `frontend/src/pages/AdminUsers.tsx` |
| Aviso de «puedes verlo pero no cambiarlo» en Producción | `frontend/src/components/SoloConsulta.tsx` |
| Quitar importes a quien no tiene `produccion:costos` | `backend/src/modules/produccion/costos-visibles.ts` |

Los dos mapas de módulos están duplicados a propósito (uno manda, el otro pinta
el menú): **si cambias uno, cambia el otro**.
