# Pendientes — GDM NEXO

> Lista viva de lo que falta. Actualizada 28/12/2026. Lo hecho se documenta en `BITACORA.md`.
>
> **Para arrancar el 28/12/2026 leer primero `docs/ARRANQUE_2026-12-28.md`:** estado de cada pendiente
> (funciona / a medias / sin empezar / tuyo / en espera) y el orden sugerido.

## 🟡 RÉGIMEN ADICIONAL Y PREDIALES GUARDADOS — hechos (01/01/2027), falta verlos

BITACORA 01/01 (17). Migración `2027-01-01l`.
1. 👤 Desplegar, correr la migración, agregar el régimen adicional en Datos del emisor y facturar una renta con él.
2. Complemento de pago y nota de crédito de una factura emitida con régimen adicional: hoy llevan el principal;
   decidir si heredan el de la factura.

## 🔴 FACTURAS «PAGADAS» CON COMPLEMENTO CANCELADO — arreglado (31/12/2026), falta reparar Render

ERRORES_Y_SOLUCIONES #228. Lo que falta:
1. 👤 Desplegar y correr en el Web Shell `node scripts/estatus-por-pagos.js RAHJ9010072V9` (lista) y, si cuadra,
   con `--aplicar`. Si avisa que el P-000012 sigue vigente en NEXO, cancelarlo con «Cancelar sólo en el sistema».
2. Pasar a `sqlPagadoDeFactura` los reportes (`reports.service.ts` ×4, `historial-facturas.service.ts`) y
   `billing/facturacion-usuarios.service.ts:802`.
3. Revisar si la póliza de cobro del complemento cancelado se revierte (no se revisó en este arreglo).

## 🟡 FACTURA DE RENTA CON CUENTA PREDIAL — hecha (31/12/2026), falta timbrarla en pruebas

Campo «Cuenta predial» por renglón + resumen del IVA exento en el comprobante + dos impuestos de casa habitación
(BITACORA 31/12 (15)). Migración `2027-01-01k_cuenta_predial_concepto.sql`.
1. 👤 Desplegar y correr la migración en Render.
2. 👤 Timbrar en PRUEBAS una renta de casa (exenta + ret. ISR 1.25 %) y una de local (16 % + retenciones) con
   predial. Si SW rechaza `CuentaPredial` como objeto, probar arreglo `[{ Numero }]` (el XSD admite varios).
3. Decisión abierta 👤: la sugerencia automática de impuesto mira el régimen del **cliente** (`inferPresetFromCustomer`
   en `NewInvoice.tsx`): si el cliente es 626 pone «RESICO PF→PM». La retención depende del régimen del **emisor**
   (PF que renta/cobra) y de que el cliente sea persona moral. No se cambió.
4. Opcional: guardar la cuenta predial en el producto (un producto por inmueble) para que se llene sola.

## 🟡 PDF DE LOS CFDI DE LA BÓVEDA — hecho (31/12/2026), falta verlo en pantalla

Contabilidad → CFDI (XML del SAT): botones **XML** y **PDF** por renglón (BITACORA 31/12 (14)).
1. 👤 Bajar un PDF de un recibido y de un emitido después de desplegar.
2. El recibo de nómina (tipo N) no desglosa percepciones/deducciones del complemento: si lo piden, tomar el
   detallado de `nomina/pdf-recibo-detallado.ts`.
3. Si lo piden, el mismo botón dentro de la ventana del folio.

## 🟡 REGISTROS PATRONALES Y PRIMA POR TRABAJADOR — hechos (30/12/2026), falta verlos en pantalla

Migración `2027-01-01j_registros_patronales.sql` (BITACORA 30/12 (13)). Con un registro, cada trabajador toma su
prima solo; con varios, se elige en el alta. Lo que falta:
1. 👤 **Desplegar:** correr la migración en Render (`node -r dotenv/config scripts/migrate-up.js` en el Web Shell)
   y subir el ZIP. Después, en Nómina → Parámetros, capturar la **clase de riesgo** de cada registro (nace vacía:
   NEXO no la deduce de la prima).
2. 👤 Abrir Parámetros y el alta de un trabajador con uno y con dos registros (no se vieron en el navegador).
3. **Cotejar:** `RiesgoPuesto` toma la clase del registro cuando el puesto no la tiene. La guía de llenado describe
   la clave como la clase en que se inscribe el patrón; confirmarlo con el contador.
4. **Al juntar `nomina-enero`:** choca en `faltantesParaTimbrar` (allá usa `CONTRATOS_SIN_PATRON`; aquí
   `registros-patronales.service.CONTRATOS_SIN_REGISTRO`, la misma lista: dejar una sola) y en las consultas de
   `cierre.service.ts`. En `importar-xml`, la propuesta de allá llama a `faltantesParaTimbrar` sin
   `registro_patronal_id`: pasarle el que se resolvió.
5. Los encabezados de los reportes (lista de raya, Excel) siguen mostrando el registro principal, no el de cada
   trabajador.

## 🟢 RMF 2027 (DOF 29/12/2026) — revisada y aplicada (29/12/2026)

Detalle en `docs/RMF_2027.md`. Hecho: Anexo 8 cotejado (19 tablas, 0 diferencias; migración `2027-01-01i`);
Título 9 sin cambios (aviso «RMF no publicada» quitado de las cédulas 2027); texto de la cancelación corregido
(ERRORES #227); aviso de periodicidad en la factura global. Queda:

1. **Nómina, desde el 05/01/2027:** regla 2.7.5.1 (plazo para timbrar: 3/5/7/9/11 días hábiles según el número de
   trabajadores) junto con la rama `nomina-enero`; regla 2.7.5.6 (re-emitir nómina 2026 con errores **hasta el
   28/02/2027**, con fecha de pago 2026).
2. **Deducción inmediata del Plan México** (cap. 11.14; CFDI del 1/01/2027 al 30/09/2030): función nueva en activo
   fijo; los porcentajes están en el transitorio Tercero de la reforma LISR (DOF 13/11/2026), no en la RMF.
3. **Factura global quincenal:** el catálogo del SAT la tiene y la regla 2.7.1.21 no la menciona. Hoy sólo se avisa.
   ¿Bloquearla? Decisión del usuario.
4. Ver en pantalla: ventana «Cancelar factura», Nueva factura (global) y paneles de casetas y marino 2027.

## 🟡 FALTANTES REDISEÑADO Y SUMINISTROS DE OFICINA — hechos (29/12/2026), falta verlos en pantalla

- **Abrir y revisar a ojo** Compras → Faltantes: las cuatro pestañas (Resumen, Ordenar compras, Mínimos y
  máximos, Suministros de oficina). No se abrieron en el navegador al entregarlas.
- Migración `2027-01-01d_suministros.sql`: corre sola al desplegar.
- Mínimos y máximos lee hasta 500 renglones de existencias; con más, avisa y hay que filtrar.
- Días de descanso: la jornada electoral se agrega a mano en `JORNADAS_ELECTORALES` (`nomina/dias-descanso.ts`)
  cuando la publique el INE; las elecciones LOCALES de cada estado no están (decidir si se capturan por empresa).

## 🟡 INVERSIONES: PÓLIZAS AUTOMÁTICAS HECHAS (28/12/2026) — faltan muestras de otros bancos

1. **Al desplegar:** las migraciones `2027-01-01a` (tipo de cuenta Inversión) y `2027-01-01b` (cuentas de las
   pólizas automáticas) corren solas. Cada empresa elige en Contabilidad → Conciliación bancaria → «Cuentas de
   comisiones» las cuentas 4, 5 y 6 (intereses ganados, ISR retenido, no deducibles). Sin ellas la póliza espera.
2. **Nu y Mercado Pago:** no hay en el equipo un estado suyo con rendimientos. El clasificador genérico reconoce
   «RENDIMIENTO(S)», «INTERESES GANADOS/A FAVOR/NETOS», «ISR RETENIDO»… pero el texto exacto de esos bancos no se ha
   visto. Pedir un estado de cada uno.
3. **Santander «Dinero Creciente» y la inversión de BBVA:** los estados reales del equipo traen la sección en
   ceros. Santander se separa y se probó con renglones inventados; BBVA sólo avisa si su tabla trae un contrato.
   Pedir un estado con movimientos en la inversión.
4. **Retiros de Revolut de la inversión a la cuenta:** se reconocen por el saldo; el texto real no se ha visto.
5. **Diferencia de redondeo de Revolut:** si la suma de los netos diarios no da bruto − ISR al centavo, la póliza
   lleva el ISR declarado y el bruto = lo que entró + ISR, y lo avisa. En el estado real de noviembre cuadró exacto.
6. **Revpoints con CFDI a la empresa:** el camino «deducible» (comisión + IVA acreditable) está probado sólo con
   datos inventados: el CFDI real del cliente salió a público en general.

> **Nómina: todo se retoma DESPUÉS DEL 4 DE ENERO DE 2027** (decisión del usuario, 29/12/2026). Lo ya
> hecho para SW está apartado en la rama `nomina-enero`, sin juntar.

## 🟠 TIMBRAR NÓMINA CON SW — la ruta ya es la correcta, SW no la ha visto (28/12/2026)

La nómina va por `/cfdi33/issue/v4`, donde SW sella el XML (ERRORES #218). Aquí no hay token y no se ha
probado con SW.

**Tuyo, ya desplegado:** en el Web Shell de Render, `node scripts/probar-nomina-sw.js`. Manda una nómina
inventada al ambiente de PRUEBAS de SW, nunca al real, y dice qué contestó. **Hasta que salga bien, no hay
que contar con timbrar nómina de verdad.**

**Lo que hoy acabaría en rechazo:**
1. **Más de 72 horas.** La `Fecha` del CFDI es la del cierre del periodo, y SW rechaza (401) la que pasa de 72
   horas. No hay cómo volver a fechar el recibo ni reabrir el periodo. Al arreglarlo, cuidado: con otra fecha el
   sello es otro y se pierde la protección contra timbrar dos veces. Volver a fechar sólo si ya venció y ningún
   envío anterior quedó sin respuesta.
2. **Huso horario.** La `Fecha` va siempre en la hora de la Ciudad de México; SW la mide con la del código postal de
   expedición y rechaza la que está en el futuro. En Baja California, Sonora o Sinaloa va una o dos horas
   adelantada: se rechazaría lo que se timbre recién cerrado. Las facturas usan la misma hora (`fmtFechaSAT`).
3. **Asimilados en una empresa con registro patronal.** Con contrato 09, 10 o 99 el SAT prohíbe el registro patronal
   (NOM43) y NEXO lo escribe. Además exige NSS, fecha de ingreso y clase de riesgo, que un asimilado no tiene: hoy
   ese recibo ni se manda.
4. **Recibos sin deducciones,** como los de salario mínimo: sale `Descuento="0.00"` y la guía pide omitirlo (pág. 8).
   No se sabe si SW lo rechaza.
5. **Patrón persona física:** falta su CURP (NOM6). NEXO no la pide.

**Visto de paso, en el código, sin cambiar nada:**
6. **Una factura, un pago o una nota de crédito podrían timbrarse dos veces.** Cada intento lleva la hora del
   momento: si SW timbra y se pierde la respuesta, el reintento es otro CFDI. SW ofrece para eso el encabezado
   [customid](https://developers.sw.com.mx/knowledge-base/timbradov4-customid/).
7. En esos mismos comprobantes, del rechazo se enseñan los importes y no el código ni la explicación
   (`messageDetail || message` en `sw-sapien.provider.ts`).
8. Un servidor en simulación «timbra» la nómina con un folio inventado. A pagos y notas de crédito ya se les
   prohibió.

## 🟡 NODOS DEL XML DE NÓMINA Y UMA 2016–2026 — hechos (28/12/2026), quedan cotejos

ERRORES #216 y #217. Lo que falta:

**Al desplegar (tuyo):**
1. Correr la migración `2026-12-31c_uma_2016_2026.sql` en Render y firmar la UMA de cada año en
   Contabilidad → Indicadores (nace sin confirmar).
2. Cada trabajador del IMSS necesita su **clase de riesgo** (NOM44): la del puesto o, si el puesto no la trae,
   la de su registro patronal (Nómina → Parámetros, desde el 30/12/2026). Sin ninguna, la prenómina lo avisa.

**Interpretaciones que espera el contador (no se cambian sin su palabra):**
3. Separación y jubilación: `IngresoAcumulable` = lo gravado e `IngresoNoAcumulable` = 0. La guía dice
   que bajo el Art. 96 es «el ingreso total por este concepto»; falta confirmar si debe partirse con el
   Art. 95 (último sueldo).
4. `UltimoSueldoMensOrd`: si no se captura, sale salario diario × 30 (LFT Art. 89).
5. `SubsidioCausado` = el subsidio completo que «le correspondió» (decreto del 01/05/2024, art.
   Tercero), no el topado al ISR. Es lo que después se resta en el cálculo anual.
6. La 039 (jubilación en una exhibición) queda manual: quien captura dice cuánto grava.

**Huecos conocidos:**
7. Un recibo cerrado antes de hoy toma el `RiesgoPuesto` del puesto **actual** del trabajador.
8. ~~`empleados.faltantesParaTimbrar` todavía no menciona la clase de riesgo.~~ Hecho el 30/12/2026: pide registro y clase.
9. Salarios mínimos y UMI 2019–2025 sin cotejar; la UMI 2016–2018 quedó vacía.
10. La fecha de más de 72 h y la CURP del patrón persona física: arriba, en «Timbrar nómina con SW».

## 🟡 PRODUCCIÓN: las ocho fases hechas (27/12/2026); falta el piloto con una empresa real

1. **Al desplegar:** cada empresa que fabrica elige sus **once** cuentas en
   Contabilidad → Asignación de cuentas → **Producción**. Mientras falte una que la
   póliza use, la orden se cierra igual y su póliza espera en Producción →
   Contabilización. Las órdenes cerradas ANTES de la fase 7 aparecen ahí como
   pendientes, con la fecha en que se cerraron: revisar antes de contabilizarlas si
   su mes ya se declaró.
2. **Piloto con una empresa real** (fase 8): elegir empresa, producto y mes, y
   seguir `docs/PILOTO_PRODUCCION.md`. NEXO ya trae el papel de trabajo y la
   revisión de cierres; el ensayo con datos inventados pasa.
3. En Super Admin, marcar **«Producción»** a las empresas con lista explícita de
   módulos que sí fabrican y todavía no tienen recetas (la migración sólo lo puso
   a las que ya tenían datos).
4. Lo que se dejó fuera a propósito: el costo de ventas de la mercancía de
   **reventa** sigue como hoy; una compra de un producto que también se fabrica
   entra por la póliza de compras, no por producción. El mes del costo de ventas y
   del papel de trabajo se corta como el kardex, a la medianoche de México desde el
   28/12/2026 (ERRORES #210); si uno cambia de corte, cambiar los tres. Una póliza de
   costo de ventas asentada antes de esa fecha no se recalcula sola.
5. A4 y A5 son aritmética, sin modelo de lenguaje; si algún día se quiere la
   explicación redactada por un modelo, va encima de estos números, nunca en su lugar.
6. **Ejemplo del frasco (29/12/2026):** `CONFIRMAR=VACIAR node scripts/demo-produccion.js frasco` en el Web
   Shell de DESARROLLO deja un lote de 100,000 frascos fabricado de punta a punta; pasos en
   `docs/PASOS_FRASCO_100MIL.xlsx`. Ya corrió en Render (29/12/2026). Para fabricar otro lote o el de 500 ml:
   `docs/GUIA_FRASCOS_PASO_A_PASO.pdf` (modo `checadas` para la asistencia de práctica).
7. **Consumo de energía en kWh (ERRORES #226):** si alguien capturó gas o diésel en m³/litros antes del
   29/12/2026, volver a capturarlo en kWh. La prima de riesgo del ejemplo (0.54355, clase I) es de práctica.

## 🟡 ACREDITAMIENTO DEL IEPS DEL DIÉSEL, CASETAS Y AGROPECUARIO — v1 hecha (27/12/2026)

Cédulas fiscales → «Acreditamiento IEPS diésel» (ver `docs/PLAN_ACREDITAMIENTO_DIESEL.md` §2 y §6).

1. **Al desplegar:** la migración `2026-12-30a_estimulo_diesel.sql` corre sola. Sin acuerdos de diésel
   **APROBADOS** en Super Admin, todo sale en «Revisar»: aprobar el año completo primero.
2. **Cotejar con un transportista real** un mes completo (litros, cuota, formas de pago) contra su papel.
3. ~~**RMF 2027:** revisar el Título 9 y quitar el aviso de la cédula 2027.~~ **Hecho 29/12/2026:** reglas 9.1.2–9.1.8 iguales; aviso quitado (`docs/RMF_2027.md` §2).
4. **Casetas (fr. V) hechas** (27/12/2026, plan §7). **Inventario del aviso de marzo HECHO (29/12/2026):**
   registro propio de vehículos (regla 9.1.8-I: denominación técnica y comercial, capacidad en toneladas o
   pasajeros, modelo, inventario o serie+placa, alta/baja), «Traer de Carta Porte», Excel y PDF del aviso.
   Pendiente: cotejar las claves de peaje 95111602 y 95111603 contra el catCFDI oficial del SAT; bitácora de
   viaje y cotejo contra el estado de cuenta del TAG.
5. **Agropecuario (fr. II num. 2 y III) hecho** (27/12/2026, plan §8; migración `2026-12-30c_estimulo_agro.sql`).
   Pendiente: probarlo con una empresa agrícola real (un trimestre de devolución completo); confirmar la UMA
   2025 en Indicadores fiscales (el tope de ingresos de la devolución 2026 sale de ella); pedimentos y biodiésel;
   saber si el emisor es estación de servicio.
6. **Diésel marino HECHO (29/12/2026)** (LIF art. 20-A fr. I, segundo párrafo; RMF 2026 regla 9.1.2): destino
   propio «Vehículos marinos», registro de embarcaciones, millas por mes, aviso del 31 de marzo (o 30 días tras la
   adquisición) y el informe trimestral por embarcación en Excel y PDF; la clave 15101509 se detecta y sólo
   procede si dice «diésel» (combustóleo → Revisar). Migración `2027-01-01e`. Pendiente: probarlo con una
   empresa pesquera o naviera real. (Regla 9.1.2 cotejada con la RMF 2027 el 29/12/2026: igual, aviso al 31/03/2027.)
   Las sub-pestañas de estímulos se muestran **según el régimen** (casetas no para 622, agro sólo 622, marino
   no para 624); «Ver todas» las enseña todas.
7. **Corrección del 27/12:** el precio rebajado del diésel pesquero y agropecuario en la bomba **sí
   es un estímulo fiscal** (Acuerdo SHCP del 30/12/2015; Ley de Energía para el Campo). Lo aplica
   quien vende, sobre la cuota disminuida, no el contribuyente en su declaración. El Acuerdo
   190/2026 (DOF 22/12/2026, nota SIDOF 5808626) lo fija en **0.00 %** para enero de 2027. NEXO no
   lo lee; si algún mes deja de ser 0 % y un cliente lo pide, sumarlo al lector del DOF.
8. Siguen fuera: biodiésel con pedimento, registro de maquinaria, póliza propuesta del ingreso acumulable y
   liga con la declaración anual.
9. Abierto en la ley: si el CFDI debe desglosar el IEPS (NEXO no lo exige) y el concepto de la anual para la fr. IV.

## 🟡 INDICADORES 2026/2027 Y ESTÍMULO AL DIÉSEL — v1 hecha (27/12/2026), falta encenderla

Hecho (ver BITACORA 27/12/2026 y `docs/PLAN_INDICADORES_DIESEL.md` §Desvíos).
Lo que queda:

1. **(HECHO 27/12/2026)** ~~En Render poner `ENABLE_DOF_ESTIMULOS_CRON=true`~~: puesto por el usuario y
   verificado (ya salieron los acuerdos).
2. **Super Admin → Estímulos a combustibles → Configuración:** el histórico 2026 ya se importó; falta
   **aprobar todo el año** con la casilla «seleccionar todos» (commit `c4d940e`). 2027 cuando haya acuerdos. La consulta diaria trae las cuotas 2027
   (DOF 22/12/2026). Aprobar **primero las cuotas** y luego los semanales.
3. **Fase 7 del plan:** ligar el estímulo a la compra (CFDI de combustible,
   tesorería, vehículos). Hoy la calculadora es informativa y no guarda nada.
4. **Región fronteriza** (norte y sur): se guardan las publicaciones pero no se
   extraen.
5. **Cuotas IMSS 2023–2030** sembradas el 28/12/2026 (transitorio Segundo, DOF
   16/12/2020) como «capturado, sin confirmar»: validarlas en Indicadores.
6. La UMA no tiene vigencia por fecha dentro del motor de nómina (decisión P5).

## 🟢 TARIFA DEL ISR 2027: RESUELTA POR EL ART. 152 (29/12/2026)

**Decidido el 29/12/2026** («Corrección del motor ISR – ejercicio 2027»): 2027 conserva las tarifas 2026 por
el art. 152 último párrafo LISR (la inflación desde nov-2025 no excede del 10 %). Migración
`2027-01-01f_isr_2027_art152.sql`: versión + historial + candado en la base; la marca «presunta» se apaga
sola al desplegar (si la tarifa 2027 difiere de la 2026 o el INPC excede, la migración se DETIENE y avisa).
Cuando salga el Anexo 8 de la RMF 2027 sólo se coteja. Detalle en `docs/ISR_2027.md` § final.
**29/12/2026: el Anexo 8 salió (DOF 29/12/2026) y coincide al centavo** (19 tablas). Migración `2027-01-01i`
lo registra como publicación oficial sin cambiar cifras (`docs/RMF_2027.md` §1).
Lo de abajo queda como historia.

### (historia) COTEJAR LA TARIFA DEL ISR 2027 CUANDO SALGA EL DOF

Las tarifas del Art. 96 para 2027 están **sembradas por probabilidad** (copia de
2026), no publicadas. El Anexo 8 de la RMF 2027 sale a finales de diciembre.

**28/12/2026:** cotejadas contra la proyección de contadormx.com (mensual y anual,
11/11 renglones iguales), que **no es fuente**. El DOF, leído por el SIDOF, todavía
no trae la RMF 2027 (ediciones del 22 al 28/12). La marca sigue. Detalle y comando
para revisar cada día en `docs/ISR_2027.md` § «Cotejo del 28/12/2026».

Mientras tanto el sistema avisa en Nómina → Parámetros, y el aviso va el primero
de la lista. **Cuando salga:**

1. Cotejar contra el DOF.
2. Si coincide —lo más probable—, apagar la marca:
   `UPDATE nomina_tarifa_isr SET presunta = false, fuente = '…' WHERE anio = 2027;`
3. Si NO coincide: corregir **y revisar qué nóminas se calcularon ya** con la
   tarifa vieja. Eso es lo que el aviso venía anunciando.
4. Capturar la UMA 2027 (INEGI, enero, vigente desde el 01/02). El subsidio de
   febrero se recalcula solo al guardarla (decreto DOF 28/12/2026, ya aplicado).
5. Confirmar el ejercicio sólo cuando las cuatro cosas estén cotejadas.

Los **salarios mínimos 2027 sí son oficiales** y están cotejados contra el
documento de la CONASAMI: $348.12 general (+10.5%) y $462.91 frontera (+5.0%).

Detalle completo en `docs/ISR_2027.md`.

**(29/12/2026) La migración presunta se ELIMINÓ.** `2026-12-15_tarifas_2027_presuntas.sql`
ya no existe; la reemplaza `2026-12-15_ejercicio_2027_art152.sql` (idempotente): siembra la
tarifa 2027 = 2026 por el **art. 152 LISR**, `presunta = false`, y limpia la leyenda
«PRESUNTA» de `nomina_ejercicios.fuente`. Si en producción ya había corrido la vieja, la
nueva no duplica nada (WHERE NOT EXISTS) y sólo corrige la marca. Sin tarifa 2027 ninguna
nómina de enero se calcula: el motor se niega a usar la del año anterior a propósito.

---


## ⭐ SIGUIENTE PASO (al 08/12/2026) — empezar por aquí

**1. (DECIDIDO 08/12/2026) El precio se queda en $1,000 desde ya.**
La lista subió a **$1,000 por usuario** y en producción **ya está así** (migración
`2026-12-08_precio_usuario_1000.sql`, desplegada en `6bbb9c0`). Aplica a todos desde el
siguiente corte (día 30), así que **enero sale a $1,000**.

**Qué se consideró y se descartó.** La **cláusula 2.8** del contrato firmado dice:

> «HCGM podrá modificar precios notificando a EL CLIENTE por correo electrónico con
> **treinta (30) días naturales** de anticipación. Los cambios **no aplican a periodos ya
> pagados por adelantado**.»

Como el cobro es **prepago**, avisando el 08/12/2026 los 30 días se cumplían el
**07/01/2027**: enero (que se factura el 30/12) habría tenido que ir todavía a **$750** y
febrero habría sido el primero a $1,000. **El usuario decidió cobrar $1,000 desde ya** y
asumir el riesgo de que algún cliente invoque la cláusula sobre el periodo de enero. El
aviso a los clientes, si lo manda, lo redacta él.

**No hay nada que hacer en el sistema**: el precio ya es 1000 y es editable en Super admin
→ Facturación → Precios si alguna vez hay que moverlo.

A los **nuevos** no les aplica nada de esto: contratan con la lista publicada.

**2. (HECHO: al 27/12/2026 todo está empujado, `gdmalmacen/main` = `5d5c608`.)** Texto original — HAY COMMITS SIN EMPUJAR (15/12/2026 noche). El ultimo:
`catalogo: renumerar segun la hoja de calculo revisada a mano`. Toca pantallas,
asi que **hace falta subir el ZIP**.

**2-pre. EL CATALOGO DE BEOA730829LJ0 YA SE CORRIGIO (15/12/2026).** 91 cuentas
renumeradas en produccion, de `2-10-05-001` a `2-10-05-093`. Lo que queda de ese
caso, sin prisa:

- **Unificar los dos proveedores duplicados** —TEJADA MARTINEZ y ESTACION
  CUSTODIA, con dos cuentas cada uno— con la pestana «Por nombre» del
  normalizador, que suma las aperturas. Se dejaron a proposito.
- **`2-1-00-00 PROVEEDORES` y `2-1-00-50 FARMACIAS DE SIMILARES`** siguen con su
  codigo viejo: la primera agrupa a las otras sesenta, la segunda esta marcada
  como que no admite movimientos, lo que parece error de captura. Por eso la
  serie tiene los huecos `005` y `052`.
- **El agrupador**: 33 cuentas en `201` y 60 en `201.01`. La herramienta de la
  lista no lo toca; el panel de la serie si lo pone, y solo a las que no tienen
  ninguno.
- **Revisar que todos sean proveedores**: entre los 93 hay BBVA, HSBC,
  Santander, Banorte, CFE, el IMPI y la Secretaria de Finanzas. Un banco suele
  ir a acreedores diversos (`205`), no a `201.01`. El agrupador es lo que se le
  declara al SAT.
- **El `NumCta` del Anexo 24**: si el catalogo de esta empresa ya se envio por el
  Buzon, renumerar obliga a reenviarlo. NEXO no sabe que se envio.

**ASI SE CORRIGEN LOS CATALOGOS DE AHORA EN ADELANTE** — exportar a Excel,
anadir la columna, subir. La receta esta en `docs/RENUMERAR_POR_LISTA.md`.

**2-viejo. COMMIT ANTERIOR (15/12/2026 tarde).** Lo anterior ya esta arriba
y su ZIP subido. Lo nuevo no:

    (este)  conciliacion/catalogo: el RFC de punta a punta; renumerar series

**NO LLEVA MIGRACION NUEVA** (la de `rfc_contraparte` salio en el commit
anterior). Toca pantallas, asi que **hace falta subir el ZIP** otra vez.

Para la proxima vez, el empuje lo haces tu, en tu PowerShell:

    cd E:\Obsidian\GDM_NEXO
    git push gdmalmacen erp-unificado:main

**Antes de dar nada por desplegado, míralo tú:**

    git -C E:\Obsidian\GDM_NEXO fetch gdmalmacen
    git -C E:\Obsidian\GDM_NEXO log --oneline gdmalmacen/main..erp-unificado

Si no sale nada, no hay nada que subir. Si sale algo:

    git -C E:\Obsidian\GDM_NEXO push gdmalmacen erp-unificado:main

Las migraciones que entren **se aplican solas** al desplegar; a mano en el Web
Shell sólo si el deploy queda en rojo. Después, **Ctrl+F5**.

La rama **`produccion` sigue cientos de commits atrás**: promoverla es decisión
tuya (`git push gdmalmacen erp-unificado:produccion`), no se hace sola.

Para la siguiente vez, primero mira qué falta, que esto cambia cada rato:

    git -C E:\Obsidian\GDM_NEXO log --oneline gdmalmacen/main..erp-unificado

y si hay algo:

    git -C E:\Obsidian\GDM_NEXO push gdmalmacen erp-unificado:main

Las migraciones que entren **se aplican solas** al desplegar; a mano en el Web Shell sólo si
el deploy queda en rojo. Después, **Ctrl+F5** — el favicon es de los archivos que el
navegador más se guarda en caché.

**2-bis. REPLANTEAR EL REACOMODO DEL CATÁLOGO — leer
`docs/REACOMODO_CATALOGO_REPLANTEO.md`.** La herramienta ya diagnostica y ya
corrige (máscara y códigos de certeza ALTA, cada uno con simular → ejecutar), y
está desplegada. Lo que falta no es código, son **seis decisiones**, con mi
recomendación en cada una. Dos cosas que conviene saber antes de abrir ese
documento:

- **Lo que nadie había mirado:** el Anexo 24 publica el código de la cuenta como
  `NumCta`. Renumerar después de haber enviado el catálogo al SAT obliga a
  **reenviarlo**. Y NEXO **no sabe qué se envió** —sólo genera el XML; el buzón
  lo opera el usuario—, así que no puede avisar solo. Ése es el primer trabajo:
  medio texto de advertencia antes de normalizar.
- **Lo que resultó un falso riesgo:** los periodos cerrados. Los saldos guardados
  apuntan por UUID (`accounting_period_balances.account_id`, verificado contra la
  base), igual que las partidas, así que renumerar no los toca. El diagnóstico
  los lista sin explicar que no importan, que es peor que no listarlos.

**Pendiente concreto antes de tocar producción:** correr el diagnóstico **allá**
para BEOA730829LJ0 (179 cuentas, máscara que discrepa, 8 periodos cerrados). En
local las 11 columnas de texto estaban vacías; en producción no lo estarán.

**2-ter. LAS DOS ESPECIFICACIONES DEL 15/12 — leer
`docs/COTEJO_ESPECIFICACIONES_2026-12-15.md`.** Conciliación bancaria V1.2 y el
piloto de proveedores. El cotejo dice qué de cada una ya existía (casi todo), qué
se implementó ese día (el RFC como dato en el auxiliar del banco + la regla de
seguridad del RFC en el cotejo; la huella que amarra la simulación con lo que se
aplica) y qué falta. Dos avisos que no se pueden pasar por alto:

- **El RFC del piloto está mal escrito en el documento:** dice `BEAO730829LJ0`,
  el real es **`BEOA730829LJ0`**.
- **El catálogo de esa empresa usa PUNTOS y el documento exige GUIONES.** La
  primera corrección que hay que correr allá es el renumerador de separador.

**2-quater. EL PILOTO YA SE PUEDE CORRER — leer
`docs/PILOTO_BEOA_COMO_CORRERLO.md`.** La secuencia de proveedores
(`2-10-05-001`, `002`, `003`… con agrupador `201.01`) ya existe: panel «Ordenar
una familia de cuentas» en el normalizador. **Todavia no se ha corrido contra el
catalogo real.** Dos avisos de ese documento:

- **NO uses «Usar la mascara deducida» en BEOA730829LJ0.** La deducida tiene 5
  segmentos y la configurada 4; `2-10-05-001` encaja en la CONFIGURADA, asi que
  la deducción es la que está contaminada. Adoptarla haría lo contrario de lo
  que se busca.
- **Separar nacionales de extranjeros** es manual: el filtro es un prefijo. Si
  están mezclados bajo `2-10` sin nada que los distinga, hay que separarlos
  antes. El motor no adivina la clasificación de un proveedor.

**Lo que sigue faltando de la conciliación:** el filtro de comisiones con su
ventana asistida (§5), el alta de cuenta bancaria desde la propia pantalla (§6)
y guardar la versión del algoritmo en cada conciliación (§8). Del diseño quedan
fuera la barra de 4 pasos y el botón de importar XML del auxiliar: el auxiliar
sale de las pólizas, no de un archivo.

**3. EL EJERCICIO 2027 ESTÁ A MEDIAS, A PROPÓSITO.** Ya tiene el salario mínimo nuevo
($348.12 general y $462.91 frontera, CONASAMI desde el 01/01/2027), pero le faltan tres
cosas que **nadie ha publicado todavía** y que hay que capturar en Nómina → Parámetros
en cuanto salgan:

- **UMA 2027** — la publica el INEGI en enero, entra en vigor el **1 de febrero**. Lo que
  hay sembrado es la de 2026, que es la correcta para **enero** y estará mal después.
  Esta no hay que teclearla a ciegas: NEXO la **propone** desde el INPC de diciembre de
  2026 con el método oficial, en Contabilidad → Indicadores, en cuanto el INEGI publique
  ese INPC (hacia el 9 de enero). Sigue siendo propuesta: hay que cotejarla y firmarla.
- **Tarifa del Art. 96 (Anexo 8 de la RMF 2027)** — DOF de fin de diciembre.
- **Cuotas IMSS 2027** — ✅ sembradas el 28/12/2026 de 2023 a 2030 (migración
  `2026-12-31b`, transitorio Segundo del DOF 16/12/2020). Entran **sin confirmar**: cotejarlas
  y validarlas en Contabilidad → Indicadores (ERRORES #212).

Mientras falten, **una nómina de 2027 no se puede calcular**: el motor se detiene en vez de
usar los números de 2026. Eso es lo correcto, pero conviene saberlo antes del 1 de enero.
Cuando salga la resolución de la CONASAMI en el DOF, **confirmar** el ejercicio 2027 en
Nómina → Parámetros (hoy está sin confirmar y la pantalla lo advierte).

**3-bis. El logo ya está aplicado** (landing, registro, login, menú, documentos legales y
favicon), con la marca sola y sin medallón. El PNG con cromado sigue en
`frontend/public/gdm-logo.png` como respaldo: si se quiere volver atrás, es cambiar
`GdmLogo.tsx`.

**4. Cotejar en vivo.** Sigue pendiente todo lo del 07/12 (ver el bloque de abajo) y, de hoy:
la tabla de tarifa de `/registro`, la página de módulos desplegada, que la lista de cobro
del día 30 salga con $1,000 × usuarios y los incluidos en 1,000 + 250 × (usuarios − 1), y
que el logo se vea bien **en tu pantalla** —en el menú lateral a 40 px y en la pestaña del
navegador—, que es donde más se usa.

**De lo de esta noche, lo que sólo tú puedes cotejar:**

- **El PDF ORIGINAL de Banorte, con su contraseña.** Éste es el camino bueno y el que
  falta probar: busca el correo del banco con el PDF **tal como llegó** —no el
  reimpreso—, súbelo y escribe la clave cuando NEXO la pida. El texto sale exacto, sin
  OCR. Aquí se probó con un PDF cifrado de prueba (sin clave pide clave, con clave mala
  lo dice, con la buena lee y cuadra), pero **el de Banorte de verdad no lo tengo**. Si
  resulta que Banorte también manda el original escaneado, dímelo: cambia el remedio.
- **El OCR, con el Banorte escaneado.** Ya se probó con el tuyo (`Noviembre20.pdf`):
  5 de 5 páginas en 20 s, **7 movimientos y saldo final 2,161.09**, que es el que
  declara el documento. Lo que falta es que **tú** cotejes renglón por renglón contra el
  papel antes de contabilizar: el OCR acertó aquí, no por eso acierta siempre. Si el
  aviso dice que faltan páginas, lo cargado está incompleto.
- **El lote del SUA, inyectado de verdad.** Es la prueba que nadie ha hecho y la única que
  vale: Nómina → SUA → **«Lote de prueba»**, con un registro patronal **ficticio** (o con
  respaldo previo). Lee el `00-LEEME.txt` antes. Lo que interesa es **qué contesta el SUA**,
  sobre todo si alguno de los cuatro archivos `9x-` —los que deberían ser rechazados—
  entra: eso sería hallazgo, y querría decir que el SUA no valida lo que creíamos.
- **Un traspaso real entre dos de tus bancos**, con los dos estados de cuenta subidos: que
  la segunda punta quede conciliada sola y que intentar contabilizarla otra vez se niegue.
- **El membrete, con el logo de CADA cliente.** Aquí se probó con el de GRUPO
  HCGM, que es cuadrado y se ve bien. Un logo muy apaisado se achica para caber
  en el hueco (tope de 120 pt de ancho), y uno con fondo oscuro puede verse raro
  contra la hoja blanca: baja un par de reportes de tus empresas con logo y
  dime si alguno hay que ajustarle el tamaño.
- **El retiro de impuestos repartido, con tus cifras.** «Varias cuentas» quedó probado
  aquí con el caso que señalaste (14,571.00 contra ISR, IVA e IMSS), pero **el desglose
  verdadero lo tienes tú en el acuse del pago**: ábrelo al lado, captura cuenta por cuenta
  y comprueba que el renglón del banco y el total del acuse digan lo mismo.
- **La pantalla de claves del SAT**, si ya tienes VR-n capturados en una empresa real
  (aquí la base no tenía ninguno: se sembraron tres, se probó y se borraron).

**6. SITIO CORPORATIVO hcgm.com.mx — hay un ZIP aparte, del 09/12.** No es NEXO: es la
página del despacho. Se dejó **un solo azul marino** (`#16325F`) donde había cinco
(`#060F2E`, `#091B4E`, `#0D2463`, `#0A1F54` y el azul rey `#1246A8`) y se cambiaron los
**dos logotipos** por los plateados que mandaste, recortados con fondo transparente.
El ZIP trae `css/styles.css`, `assets/logo.png` y `assets/nexo-logo.png`: se descomprime
**encima de `public_html`** respetando las carpetas, y se recarga con **Ctrl+F5**.
Copia durable en `E:\Obsidian\PAGINA A SUBIR\_subir-2026-12-09\`.

> ⚠️ **Ese sitio NO tiene fuente en ninguna parte.** La carpeta
> `E:\Obsidian\PAGINA A SUBIR\` quedó en julio y lo que está publicado es **más nuevo**
> (tiene las tarjetas de productos, las calculadoras y `nexo-logo.png`, que ahí no
> existen). Para trabajarlo hubo que **bajar el sitio vivo** y editar sobre eso. Mientras
> siga así, cada cambio obliga a descargar primero y cualquier edición hecha en cPanel se
> pierde en el siguiente. Dime si quieres que deje `PAGINA A SUBIR` igual a lo publicado
> —y, mejor, dentro de un repositorio— para que esto no se repita.

**5. El ZIP del hosting ESTÁ REGENERADO Y SUBIDO (14/12/2026 tarde).**
`E:\Obsidian\GDM_NEXO\frontend\dist-hosting\nexo-erp-hosting.zip`, del
**14/12/2026 por la tarde** (8,284 KB). Trae todo lo anterior **más lo de hoy**:
las correcciones del normalizador del catálogo, el autorrelleno de las cuentas
de IVA en la conciliación, el saldo que se queda en la última factura, las
leyendas `Banco (cobro) · RFC NOMBRE` del auxiliar y la sugerencia de cuenta de
gasto en Compras.

**Ya lo subiste**, así que no hay nada que hacer. Si vuelves a tocar pantalla,
se regenera con el comando de abajo y se sube otra vez la carpeta `erp/` de
adentro a `public_html/erp`, recargando con **Ctrl+F5**:

    cd E:\Obsidian\GDM_NEXO\frontend; npm run build:hosting

---

## ✅ HECHO (2026-12-08 noche, tercera tanda) — El PDF del banco con contraseña

Al revisar el `Noviembre20.pdf` real salió que **no era un problema de OCR**: el archivo
venía de reimprimir con «Microsoft Print to PDF» el PDF protegido que manda Banorte, y
esa reimpresión **convierte el texto en fotos**. Ahora NEXO pide la clave y lee el
original. Lo que entró:

- **Contraseña del PDF.** Tres lecturas en cascada: `pdf-parse` (sin tocar), **PDFium con
  la clave** y, sólo al final, el OCR. Si el PDF viene cifrado, la pantalla pide la clave
  ahí mismo; se usa y **no se guarda**. La capa de PDFium además rescata los PDF modernos
  que el pdf.js viejo de `pdf-parse` rechaza con «bad XRef entry» y que hasta hoy se
  reportaban como escaneados.
- **El mes que el OCR leía con un cero.** «03-N0V-26» no parecía fecha, así que el renglón
  dejaba de ser un movimiento y se pegaba al anterior: se perdían un depósito de 30,000.00
  y un cargo de 931.25. Con la reparación, el mismo PDF pasa de 5 movimientos y «NO CUADRA»
  a **7 y saldo 2,161.09**.
- **Dos fugas de paso.** El OCR nunca cerraba las páginas de PDFium (doce hojas = doce
  mapas de bits vivos), y cuando el proceso moría la pantalla caía en «No se pudo procesar»
  **borrando el botón de OCR**. Las dos, arregladas.

Errores **#112**, **#113** y **#114**. Commit `afda0b1`. 16 pruebas nuevas; suite completa
en verde (59 suites, 970 pruebas).

---

## ✅ HECHO (2026-12-08 noche, segunda tanda) — Cinco cosas que estaban pedidas

**1. OCR del PDF escaneado, desde la pantalla.** El aviso «Activa el OCR en el servidor
(ENABLE_OCR)» mandaba a Render a quien tiene el PDF en la mano. Ahora el permiso se da
**por carga**: un botón «Leerlo con OCR» en el propio aviso. No se prendió por omisión
porque el OCR corre dentro de la petición y come memoria: en una instancia `starter` eso lo
pagan los demás. Salieron tres defectos reales al probarlo —tesseract escribía 8 MB de
diccionarios dentro de `backend/`, el tope de páginas recortaba en silencio, y un `catch`
vacío hacía que quedarse sin memoria se viera igual que tener el OCR apagado—. El aviso
dice **revisa las cifras**: un OCR no es una lectura fiel. Commit `1e04f75`, ERRORES #109.

**2. La cédula de Retenciones declara su regla.** El selector **Origen** se veía en esa
pestaña y no hacía nada —el backend lo ignoraba—. Ahora la regla está escrita en el dato,
no sólo en el código: el backend devuelve `origenFijo` y el texto, el selector muestra
**«XML (fijo)»** y esconde Contabilidad. El motivo, para que no se vuelva a preguntar: la
cédula es un papel **por RFC y por concepto**, y la contabilidad sólo guarda el saldo de la
cuenta de retenciones, sin tercero ni concepto. Commit `f449350`.

**3. Traspasos entre bancos.** Modo «Traspaso entre mis bancos» en el panel derecho, desde
cualquiera de las dos puntas, con **una póliza** y la punta espejo amarrada. Si la espejo ya
está contabilizada, se niega nombrando la póliza; si todavía no se sube ese estado de
cuenta, la póliza se hace igual y se avisa. Esto cierra un hueco real: el candado
anti-duplicado del motor es por `cfdi_uuid` y un traspaso no tiene UUID, así que
contabilizar las dos puntas duplicaba sin avisar. Commit `4375a9c`, ERRORES #110.

**4. Botón del lote de prueba del SUA.** Nómina → SUA → «Lote de prueba» baja el ZIP con los
nueve archivos y el instructivo. Antes era un script de línea de comandos dentro de
`backend`, lo que dejaba la prueba en manos de quien tuviera el repositorio clonado —y el
SUA está en tu máquina—. Sólo pide el registro patronal. **La prueba sigue pendiente: es la
corrida real contra el SUA, y ésa la tienes que hacer tú** (punto 4 de arriba).
Commit `336348f`.

**5. Claves del SAT para los VR-n.** Almacén → **Claves del SAT**: lista las ventas rápidas
con la genérica `01010101` primero, con el buscador del catálogo en el renglón, y dice si ya
salieron facturadas y **si ya se timbraron** —eso último no se arregla: el CFDI guarda su
propia clave—. De paso se tapó un hueco: `updateProduct` no tenía el candado anti-gemelos
que sí tiene el alta, así que ponerle la clave buena podía crear un duplicado y **partir las
existencias en dos**. Commit `049c39a`, ERRORES #111.

---

## ✅ HECHO (2026-12-08 noche) — Conciliación: las acciones en bloque suben al renglón de la 102

El usuario reportó que «solo puedo cancelar un movimiento aunque estén todos seleccionados».
Lo de varios **ya existía** pero vivía en la cabecera del panel izquierdo y sólo se dibujaba
**después** de marcar casillas. Ahora la barra está en el renglón de **«Cuenta contable del
banco (102-xx)»**, se ve **siempre** (apagada, con su explicación), y los botones se llaman
**«Cancelar proveedores»** y **«Cobrar a clientes»**. Nuevo: **«Cuenta directa» en bloque**
—N movimientos, una cuenta, **N pólizas**, una por movimiento—. Los que ya traen XML casado
salen apartados con casilla para incluirlos a propósito. Sin cambio de backend.
Commit `1126a40`; detalle en BITACORA y ERRORES #108. **Front tocado ⇒ regenerar ZIP
`build:hosting`.**

**Lo que falta cotejar de esto, en tu pantalla:** correrlo contra un estado de cuenta REAL
con facturas de proveedor por pagar —aquí se probó con datos sembrados y la base local no
tenía facturas por pagar, así que el panel de **«Cancelar proveedores»** se vio vacío y
**los dos selectores de IVA no se ejercitaron de punta a punta**.

---

## 🔜 Abierto (2026-12-08) — Mínimos y máximos: dos huecos que quedaron a la vista

Ya se puede **fijar** el mínimo y el máximo desde Almacén → Existencias con sólo tener
«editar productos». Al arreglarlo salieron dos cosas que **no** se tocaron:

**1. No hay carga masiva de los mínimos que de verdad operan.** Hoy se capturan **uno por
uno**, producto por producto y almacén por almacén. El Excel de Productos → *Exportar
plantilla* trae columnas «Mínimo» y «Máximo», pero escriben `products.stock_minimum`, que es
**otro campo**: sólo pinta de ámbar la columna Existencia en la lista de Productos. No mueve
el semáforo, ni Faltantes, ni la sugerencia de compra — ésos salen de `warehouse_stock`.

**(HECHO 29/12/2026) Carga masiva por Excel.** Compras → Faltantes → «Mínimos y máximos» →
*Descargar plantilla* (cada producto en cada almacén con lo que tiene hoy) → corregir →
*Subir Excel* → vista previa con cambios y errores por fila → *Aplicar* (todo o nada: con un
solo error no se guarda nada). Escribe en `warehouse_stock`, que es lo que mueve el semáforo,
Faltantes y la sugerencia de compra. Tope 20,000 renglones. Endpoints
`GET /inventory/stock-limits/plantilla` y `POST /inventory/stock-limits/importar?aplicar=0|1`.

Con un catálogo de cien productos eso es inviable. Dos salidas posibles, a elegir:
- Que las dos columnas del Excel escriban **al almacén que elijas** al cargar la plantilla.
- ~~Captura rápida (escribir el número en la celda y listo).~~ **Hecho 29/12/2026:** Compras → Faltantes →
  pestaña «Mínimos y máximos», tabla editable que guarda en bloque. La carga por Excel sigue abierta.

**2. Un producto sin movimiento no aparece en Existencias, así que no se le puede poner
mínimo.** El renglón de `warehouse_stock` **no nace con el alta del producto**: nace con el
primer movimiento (recibir XML, orden de compra, ajuste o traspaso). Con existencia en 0 sí
aparece — lo que hace falta es que haya habido movimiento alguna vez. Un producto recién
dado de alta es invisible en esa pantalla, y por lo tanto también para Faltantes.

Lo más limpio sería crear el renglón en 0 al dar de alta el producto, para el almacén
predeterminado. Hay que ver primero qué efecto tiene eso en la valuación y en los reportes
(aparecerían renglones en 0 que hoy no existen).

---

## ✅ HECHO (2026-12-08) — Bajar el XML: por renglón y el periodo completo en ZIP

En **Contabilidad → CFDI (XML del SAT) → Recibidos** hay botón por renglón (última columna)
y **ZIP del mes** arriba, junto a «Verificar cancelados». Las dos cosas cuelgan del mismo
interruptor (`conDescargaXml`), que sólo enciende esa pantalla.

**Lo que conviene recordar del ZIP:** va por **periodo y dirección**, no por lo que está en
pantalla. No respeta la pestaña de tipo, ni los chips de fuente, ni el buscador, y **sí
incluye los complementos de pago**, que esa tabla ni lista. Está dicho en el título del
botón y en la nota al pie; si algún día alguien pide «que baje exactamente lo que veo», es
otro endpoint, no un parámetro más.

---

## 📋 Pendiente de cotejar del 07/12/2026 (sigue válido)

Todo lo del 07/12 está **codificado, probado y COMMITEADO**. Lo que falta es
**empujar el último commit** y **cotejarlo con datos reales**: la base local
está vacía (2 empresas, ninguna de régimen 625, cero renglones de pólizas, cero
movimientos de banco), así que **nada de lo de hoy se pudo ver funcionando
contra datos de verdad**. Eso es lo que hay que hacer mañana, en este orden.

**1. Empujar — falta UN commit.** `gdmalmacen/main` quedó en `5c3877c` (eso lo
empujó el usuario). Falta subir **`06f74a8`**, la cédula de Plataformas que se
llena del origen elegido:

    git -C E:\Obsidian\GDM_NEXO push gdmalmacen erp-unificado:main

Después, **Ctrl+F5** en la pantalla: un `index.html` en caché puede seguir
apuntando al bundle viejo, y ya pasó hoy.

**2. Una migración entra con este deploy.** `2026-12-07_estado_cuenta_periodo.sql`
(el estado de cuenta se guarda por periodo, no por mes). Se aplica **sola**:
Render arranca con `npm run start:prod` → `scripts/arranque-produccion.js`, que
corre `migrate-up.js` antes que nada; si una migración falla, el servicio **no
levanta**, a propósito. Correrla a mano en el Web Shell sólo hace falta si el
deploy queda en rojo.

**3. Cotejar en vivo lo de HOY.** Nada de esto se vio contra datos reales:

- **Conciliación de DAVID ISLAS:** los 11 cargos de NATGAS ($1,748.64) en UNA
  póliza contra varias facturas del proveedor, con el remanente a la cuenta que
  se teclee. Que el auxiliar siga teniendo **un renglón de la 102 por cada
  movimiento del estado de cuenta** (si no, la conciliación del mes siguiente se
  queda sin con qué empatar).
- **La línea #218 del auxiliar** ($171.07, 28/10): reclasificarla y confirmar que
  el auxiliar queda empatado **y que NO nace una partida en tránsito nueva** —el
  renglón viejo y su compensación tienen que entrar al mismo grupo—.
- **Deshacer ese grupo:** la póliza de la reclasificación se borra (nació ahí) y
  la del cotejo normal **no** se toca.
- **Cédula de Plataformas (625) de DAVID ISLAS:** con Origen = **CFDI** deben
  salir los doce meses en ámbar desde sus 246 comprobantes; con Origen =
  **Contabilidad**, desde las pólizas. Revisar las cifras y dar «Guardar
  ingresos» —en ámbar NO están guardadas—.
- **Extractor de BBVA:** el de persona física (la fila que venía partida en tres)
  y el de columnas OPER/LIQ, con PDF reales de los que fallaban.
- **El IVA por renglón:** timbrar una factura con los importes que daban los dos
  centavos de diferencia.

**4. El ZIP del hosting** — **(RESUELTO el 08/12 a las 15:07: regenerado; ver el punto 5
del bloque de arriba. Falta subirlo a `public_html/erp`.)** El aviso original decía que el
de las 10:04 del 07/12 no traía nada posterior a esa hora. Lo que no cambia: la copia de
`hcgm.com.mx/erp` **nunca** se actualiza con el push, hay que regenerar y subir:

    cd E:\Obsidian\GDM_NEXO\frontend; npm run build:hosting

y subir el ZIP a `public_html/erp`, recargando con **Ctrl+F5**. En
`gdm-almacen-frontend.onrender.com` no hace falta: ése lo redesplegó el push.

### Decisiones que esperan la palabra del usuario (al 07/12)

- **¿Se marca cobrada una factura pagada de menos?** Hoy sí: se marca cobrada y
  la diferencia se va a la cuenta de remanente. La alternativa son dos líneas.
  Detalle en la sección «Conciliación: el remanente del depósito», más abajo.
- ~~**¿La cédula de Retenciones desde la contabilidad?**~~ **RESUELTO el 08/12/2026:**
  nace del XML, siempre. La regla quedó escrita en el código, en la respuesta del backend
  y en la pantalla, y el selector muestra «XML (fijo)». Commit `f449350`.
- **Plataformas (625):** el ISR retenido que muestra es el **calculado** a la tasa
  del Art. 113-A, no el que la plataforma retuvo. Ver la sección propia, abajo.

---

## 📋 Pendiente de cotejar del 06/12/2026 (sigue válido)

Esto se escribió el **06/12** y sigue sin cotejarse. Lo de aquel día quedó
**codificado, probado y EMPUJADO**; lo que falta es **verlo con datos reales** y
subir el ZIP. Donde abajo dice «hoy», léase **06/12/2026**.

**1. Empujar — HECHO el 06/12.** `gdmalmacen/main` iba en `5077cca` (ahí ya
estaban las casillas de productos, el catálogo web, el Excel con el formato de la
casa y los **cambios y devoluciones del punto de venta**: eso lo empujó el
usuario). Hoy se empujó `5077cca..0c8b14e`, que trae **los niveles de precio, el
descuento en por ciento, la venta rápida** y la documentación. **El despliegue
no se vio aterrizar**: 800 s después, `/health` seguía contestando
`commit: 5077cca`. Hay que mirar **Render → gdm-almacen-backend → Events** y,
si quedó en rojo, volver a desplegar. Si hiciera falta repetir el push:

    git -C E:\Obsidian\GDM_NEXO push gdmalmacen erp-unificado:main

**2. Las migraciones se aplican SOLAS al desplegar.** Render arranca con
`npm run start:prod` → `scripts/arranque-produccion.js`, y lo PRIMERO que hace es
`migrate-up.js`; si una migración falla, el servicio **no levanta**, a propósito.
Hoy entran dos: `2026-12-05c_pos_cambios.sql` (cambios del POS) y
`2026-12-06_niveles_precio_venta_rapida.sql` (niveles de precio, el por ciento de
la cotización y la marca de venta rápida). Correrlas a mano en el Web Shell sólo
hace falta si el deploy quedó en rojo.

**3. Subir el ZIP del frontend al hosting.** Todo lo de hoy que se VE es
pantalla, y la copia de `hcgm.com.mx/erp` **no se actualiza con el push**: hay que
subir `frontend/dist-hosting/nexo-erp-hosting.zip` **(el vigente es el del 08/12 15:07,
8 183 KB, que ya acumula esto y todo lo posterior — es UN solo ZIP, no tres)** a
`public_html/erp` y recargar
con **Ctrl+F5**. Apunta al backend `gdm-almacen-backend.onrender.com` (rama
`main`), que es el que se usa como producción. En
`gdm-almacen-frontend.onrender.com` no hace falta: ése lo redesplegó el push.

**4. Cotejar en vivo lo de HOY, en este orden:**

- **Niveles de precio** (Productos). Doble clic en la columna **Mayoreo** de un
  producto: deben salir los cinco escalones con 5, 7, 10, 15 y 20%. Elegir el
  nivel 2 como mayoreo, guardar y confirmar que la celda del catálogo muestra ese
  precio con la marca **N2**. Luego **cambiar el precio de lista** del producto y
  volver a abrir el cuadro: los niveles deben haberse recalculado solos, salvo el
  que se haya escrito a mano (fondo ámbar).
  Y lo que de verdad importa: **vender 4 piezas de ese producto en el mostrador**
  y ver que la caja cobra el precio del nivel elegido. Eso es lo único que no se
  pudo probar sin pantalla.
- **Descuento en por ciento** (Facturas → Cotizaciones). Capturar un renglón de
  10 piezas a $100 con **7** en la columna *Desc. %*: el importe debe quedar en
  **930** y el total en **1,078.80**. Bajar el Excel y ver que la celda del
  descuento dice `7.00%` y que el importe es una **fórmula**. Bajar el PDF y ver
  que la columna dice `7.00%`.
  Y abrir una cotización **vieja** (capturada en pesos) para confirmar que sus
  cifras no se movieron.
- **Los tres combos del encabezado** de la cotización: deben venir ya con «8
  días», «15 días de crédito» y «mostrador», con el **«+»** para agregar más.
- **Venta rápida**, por sus dos puertas:
  **(a) Mostrador.** Botón «Venta rápida» arriba de la rejilla: capturar algo con
  precio de compra y de venta, agregarlo al ticket y cobrarlo. Revisar en el
  **kárdex** que ese producto **no movió existencias** (es a propósito) y que el
  ticket salió bien.
  **(b) Factura.** Botón «Venta rápida» en el encabezado de *Conceptos*: debe
  caer en el primer renglón libre con su clave del SAT, y la factura timbrar
  normal. Hacerlo primero en una empresa en **PRUEBAS**.
  **(c)** Capturar **dos veces el mismo artículo** y confirmar que no se duplica:
  se reusa y actualiza el precio. Y capturar el nombre de un producto **que sí
  está en el catálogo**: debe negarse y decir con qué SKU buscarlo.

**4 bis. Lo que quedó pendiente de los días anteriores** (sigue válido):

- **Prender el catálogo web** (Productos → Catálogo web): copiar el enlace,
  subirle fotos a unos productos y mandarse la dirección a uno mismo para pedir
  una cotización de prueba. **Nace apagado a propósito.**
- **Repartir las dos casillas** (Súper Admin → Usuarios → Permisos), sólo si hay
  usuarios de rol **USER** que daban de alta productos: **«Dar de alta y editar
  productos, y subirles fotos»** (`producto:manage`) y **«Prender el catálogo web
  y cambiar su dirección y precios»** (`catalogo_web:manage`). Los grupos VENTAS,
  ALMACEN y COMPRAS ya traen la primera; VENTAS trae la segunda.
  **Ojo con la venta rápida:** el cajero la usa con `pos:sell` (ya la tiene), pero
  la de la **factura** pide `producto:manage`.
- **Cotización 2688** capturada en NEXO contra la hoja de Excel: anchos, pie y
  colores del PDF. Y **«Convertir en factura»** de punta a punta.
- **Probar el cambio de mostrador en vivo** (Punto de venta): cambio del mismo
  día sin documento, cancelación sin devolver dos veces la pieza, y devolución
  con **nota de crédito tipo 03** timbrada —en una empresa en **PRUEBAS**, que es
  un CFDI real—.
- **Borrar la cotización de prueba** `COT-1 "PRUEBA CLAUDE 05/12"` de producción.

**5. Lo que sigue sin tocarse y pesa más que lo de hoy** (detalle abajo):
agrupadores SAT del catálogo migrado, la máscara por empresa, el mayor de
PROVEEDORES con agrupador 206, y rehacer los cobros sin las líneas 209 → 208.

### Decisiones que quedan en la cancha del usuario

- **Niveles de precio:** ¿los por cientos 5/7/10/15/20 son los definitivos para
  la casa? Se pueden cambiar de una vez para toda la empresa con el botón «Usar
  estos % en toda la empresa» del cuadro de niveles.
- ~~**Venta rápida:** ¿pantalla para revisar los `VR-n` y ponerles clave del SAT?~~
  **HECHO el 08/12/2026:** Almacén → Claves del SAT. Además dice si ya se facturaron y si
  ya se timbraron, y no deja crear un gemelo del catálogo. Commit `049c39a`.
- **Cambios del POS:** ¿puede el cajero emitir la nota de crédito, o se queda en
  ADMIN/gerente? ¿Se devuelve efectivo o vale? ¿A qué almacén entra lo devuelto
  (hoy, al mismo de la venta)?

## 🔜 Abierto (2026-12-07) — Plataformas (625): el ISR retenido se CALCULA, no se lee

La cédula de Plataformas ya se llena sola con el ingreso del origen elegido
(CFDI cobrados o pólizas), pero el **ISR retenido** que muestra es el que
**debería** retener la plataforma: ingreso × la tasa del Art. 113-A (2.1 %
transporte de pasajeros y entrega de bienes, 4 % hospedaje, 1 % enajenación).
**No** es el que la plataforma retuvo de verdad.

El dato real vive en el **CFDI de retenciones e información de pagos** que emite
la plataforma, y ése **no entra a la bóveda como tipo I**: hoy no se ingesta.
Mientras tanto:

- si la plataforma retuvo distinto —por un ajuste, una devolución o un mes a
  caballo—, la cédula no lo sabe y hay que corregir el ingreso a mano para que
  cuadre;
- el ingreso del origen se propone a UNA sola actividad, la «principal». Si el
  contribuyente hace dos, la segunda se llena con el botón **Traer de…** y el
  sistema respeta lo que ya quedó capturado en la otra.

**Lo que falta:** ingestar el CFDI de retenciones de la plataforma y leer de ahí
el ISR y el IVA retenidos en vez de calcularlos. Entonces la cédula **coteja**
—lo retenido contra lo que debió retenerse— en lugar de suponer.

---

## 🔜 Abierto (2026-12-07) — El APK del checador apunta al servicio de DESARROLLO

Salió de revisar `E:\Banco\Checador.apk`. La app de las tabletas abre
`https://gdm-almacen-frontend.onrender.com/checador/kiosco`, y esa dirección es el servicio de
**desarrollo** (rama `main`). El de producción (rama `produccion`) todavía no existe —`DESPLIEGUE.md`
dice «servicio nuevo (lo creas tú)»—, así que hoy es la única dirección viva y el APK está bien.

**El día que se cree el servicio de producción, este APK queda mal apuntado** y seguirá mandando a
los empleados al de desarrollo, sin avisar. Ese día hay que:

1. Generar un APK nuevo con la dirección nueva —**con la misma llave** (`E:\Banco\CHECADOR\signing.keystore`) y
   subiendo el `versionCode` a 2—.
2. Publicar `assetlinks.json` en el dominio nuevo con la misma huella SHA-256 (el archivo ya vive
   en `frontend/public/.well-known/`, viaja con el build).
3. Reinstalar en cada tableta.

Todo lo verificado del APK (paquete, huella, versiones, qué necesita la tableta) quedó en
`docs/CHECADOR_APK.md`.

**Pendiente chico del mismo tema:** comprobar UNA vez que el `signing.keystore` guardado es de
verdad el que firmó el APK (es PKCS12: el certificado va cifrado y no se puede comparar sin la
contraseña). `keytool -list -v -keystore ...` y cotejar la huella. Si esa llave no sirve, no hay
manera de actualizar la app instalada en las tabletas.

## ✅ HECHO (2026-12-08) — Conciliación: Traspasos entre bancos, con las dos puntas amarradas

Salió de una pregunta: «¿qué pasa con los traspasos entre bancos?». Hoy **funciona, pero depende
por completo de que la persona sepa el truco**, y no hay nada que la detenga si lo hace mal.

Lo que hay hoy:

- La clasificación `traspaso` es **una etiqueta muerta**: está en el mapa de colores de la pantalla
  (`ConciliacionContable.tsx`, `CLASIF`), pero **nada** en `conciliacion-contable.service.ts` la
  asigna, no hay rama que la contabilice, y el usuario tampoco puede ponerla a mano (los únicos
  botones que marcan clasificación son «Comisión» e «IVA de comisión»).
- Un traspaso no trae CFDI, así que `sugerir` lo deja en «Otro» en las **dos** puntas.
- Se asienta con «Cuenta directa» contra la 102 del otro banco, en **una sola** punta. La otra se
  **cotejá**: la póliza ya dejó su partida en esa 102 y `cotejarConLibro` la encuentra.
- **Si se contabilizan las dos puntas, se duplica.** El candado anti-duplicado del motor es por
  `cfdi_uuid`, y aquí no hay UUID: quedan dos pólizas idénticas y los dos bancos se mueven el doble.
  Nada avisa.

**Lo que falta:** un modo «Traspaso» de verdad en el panel de la derecha. Al elegirlo, que pida la
cuenta de banco DESTINO (de `bancos_cuentas`, no una cuenta contable suelta), cree la póliza única
y marque **las dos** puntas de una vez: la de este estado como contabilizada y la del otro estado
como conciliada, buscándola por importe y fecha cercana en el estado del banco destino. Y si no
encuentra la punta espejo, que lo diga en lugar de dejarla suelta para que alguien la contabilice
otra vez.

**Así quedó (08/12/2026, commit `4375a9c`).** Modo «Traspaso entre mis bancos» en el panel
derecho, en las **dos** direcciones. Se elige la cuenta destino de `bancos_cuentas` —la tarjeta de
crédito propia incluida, porque pagarla es un traspaso— y el motor hace **una póliza**: cargo a
quien recibe, abono a quien entrega. Después busca la punta espejo (misma cantidad, lado
contrario, ±5 días; `TRASPASO_DIAS_ESPEJO`) y:

1. **espejo libre** → queda conciliada contra la línea que esa misma póliza dejó en la 102 destino,
   y su línea se aparta: ya no se puede asentar dos veces;
2. **espejo ya contabilizada** → se niega, nombrando la póliza con la que chocaría;
3. **sin espejo** → la póliza se crea igual (la pregunta que estaba abierta: se resolvió por lo que
   ya funcionaba) **y se avisa**, con el «NO la contabilices otra vez» por delante.

La clasificación `traspaso` dejó de ser etiqueta muerta: se asigna en las dos puntas. Deshacer ya
funcionaba solo, porque comparten `poliza_id`. 19 pruebas nuevas; ERRORES #110.

**Falta cotejarlo con dos estados de cuenta tuyos de verdad.**

## 🔜 Abierto (2026-12-07) — Niveles de precio: nadie los aplica solo

Salió al escribir la guía de flujos: los cinco niveles se configuran bien, pero **nada los
aplica por su cuenta**. Son dos cosas distintas y las dos están a medias.

### 1. El nivel de precio del CLIENTE

Los cinco escalones son del PRODUCTO (`products.precio_niveles`). No hay forma de decir «este
cliente es nivel 3» y que la cotización o el ticket lo tomen solos: hoy se captura el por ciento
renglón por renglón, o se escribe el precio en el ticket.

- **Lo mínimo:** una columna en `customers` con su nivel (1..5, o nulo = precio de lista), que
  al elegir el cliente proponga ese descuento en los renglones de la cotización.
- **Decidir antes de programar:** ¿el nivel del cliente PROPONE y se puede cambiar renglón por
  renglón, o MANDA? Lo primero es lo que la cotización ya hace con todo lo demás.

### 2. El mostrador no cobra el mayoreo por la cantidad

El cuadro de niveles dice «el mostrador cobrará $X a partir de 4 piezas en la misma partida», y
`companies.pos_mayoreo_min_qty` existe. Pero ese dato **sólo se lee para enseñar la frase**:
`precios-nivel.service.ts` lo devuelve a la pantalla y ahí acaba. En el motor, `createSale`
(`pos.service.ts`) cobra el `unitPrice` que manda la pantalla y, si no viene, `base_price`; el
punto de venta **nunca** lee `wholesale_price` para poner un precio.

- **O se programa** (al llegar la cantidad al umbral, el renglón del POS brinca al precio de
  mayoreo y lo dice en pantalla), **o se le quita la frase al cuadro de niveles**. Prometer en
  una pantalla lo que el motor no hace es peor que no tener la función.
- Ojo si se programa: el cajero puede editar el precio del renglón a mano. Hay que decidir si el
  salto al mayoreo pisa lo que él escribió (no debería).

## ✅ HECHO (2026-12-07) — Conciliación: el remanente del depósito (espejo del egreso)

Programado junto con la póliza de varias facturas y varios movimientos. El modo
**Cliente (cobrar facturas)** ya acepta diferencia: se teclea una cuenta y el lado lo decide
el signo —facturas **>** depósito → **cargo** (descuento, retención, comisión del cobrador);
depósito **>** facturas → **abono** (anticipo del cliente)—. Ver BITACORA 07/12.

### ⚠️ Falta la palabra del usuario: ¿se marca cobrada una factura pagada de menos?

Para que el panel funcionara hubo que resolverlo de una manera, y quedó así:
**la factura se marca cobrada completa** y la diferencia vive en la cuenta del remanente.
Es correcto si la diferencia es un **descuento o una retención**. Es **incorrecto** si el
cliente simplemente pagó de menos y sigue debiendo: la factura desaparece de «por cobrar».

Hay una salida que no necesita código: si en «cuenta del remanente» se teclea **la subcuenta
del propio cliente**, el abono neto queda por lo que sí entró y la cuenta por cobrar sigue
abierta por el resto. Lo que NO arregla eso es la lista: la factura ya no vuelve a aparecer
en «facturas por cobrar».

- **La alternativa, si el usuario la prefiere:** no marcar `pagado_mov_id` cuando hay
  remanente de menos (`difer > 0`), para que la factura siga en la lista. Son dos líneas en
  `contabilizarFacturasLote` (`backend/src/modules/treasury/conciliacion-contable.service.ts`).
- **Pregunta abierta, sigue abierta:** ¿la retención (1.25% ISR / IVA retenido) se trata como
  remanente a mano, o se lee del propio CFDI? Hoy no se lee.

## 🔜 Abierto (2026-12-06) — Pruebas de inyección al SUA: altas, bajas y todos los movimientos

El formato ya está probado en frío; lo que falta es **meter un lote de verdad** y ver qué
dice el SUA. Las herramientas quedaron listas el 06/12; la corrida necesita el SUA, que
sólo está en la máquina del usuario.

### Lo que YA está hecho (no repetir)

- **40 pruebas automáticas** del formato (`backend/src/modules/nomina/sua-export.test.ts`,
  antes 28). Las nuevas 12 no comparan contra el código: comparan contra el **export real
  del propio SUA** —el bloque de crédito vacío, la cola de cada tipo de movimiento, la
  escala de la cuota fija y del factor VSM, la UMF y la ocupación de `Afil`—.
- **BOTÓN del lote (08/12/2026).** Nómina → SUA → **«Lote de prueba»** baja el ZIP con los
  nueve archivos y el `00-LEEME.txt`. Sólo pide el registro patronal; lo demás lo arma el
  motor. Antes esto era sólo `npm run sua:lote -- --nrp <patronal>`, que pedía repositorio
  clonado y terminal —justo lo que no tiene a la mano quien está frente al SUA—. El script
  sigue sirviendo y ahora llama al mismo servicio, así que **no hay dos escenarios**.
  Commit `336348f`.
- **El escenario**: tres trabajadores inventados (apellido ZZPRUEBA) y la secuencia
  completa (alta, ausentismo, modificación de salario, incapacidad, baja, reingreso, y los
  cuatro movimientos de crédito), más cuatro archivos con casos que el SUA **debe**
  rechazar. Usa el mismo motor que la pantalla. 20 pruebas automáticas lo cuidan.
- **Verificador** (`tools/sua-pruebas/verificar-sua.ps1`): abre una copia de `SUA.MDB` y
  dice qué quedó en `Asegura`, `Afiliacion`, `Movtos` e `Incapacidades`, y saca de los
  cinco `ErrImp*.txt` los rechazos de esos NSS. Probado: corre y reporta.
- **`Incap.txt` (57 posiciones) VERIFICADO**, 16 de 16 contra la tabla `Incapacidades`.
  Días en **tres** posiciones (no dos), ramo de seguro, tipo de riesgo y control de la
  incapacidad (2 inicial · 3 subsecuente · 7 prenatal). Está en `docs/NEXO_A_SUA.md`.
- **Dígito verificador del NSS**, medido 25 de 25 contra el export real
  (`digitoVerificadorNss`). La revisión del archivo ahora **avisa** si un NSS no cuadra.
- Los layouts documentados del propio SUA: la ayuda `sua.chm` se descompila con
  `hh.exe -decompile <carpeta> sua.chm` y ahí está el layout de `Patron.txt` (313) y el
  detalle de las cinco rutinas de importación.

### La corrida, en este orden

1. **Decidir la ruta.** **A (recomendada):** dar de alta un **registro patronal de
   prueba** en Actualizar → Patrones, inyectar ahí y borrarlo al final; la empresa real no
   se toca. **B:** Utilerías → **Respaldar Información**, inyectar en el patrón real y
   **Restaurar** al terminar. Sin una de las dos, los trabajadores de prueba quedan en la
   liquidación del mes.
2. **Verificar ANTES** (confirma que los NSS de prueba no existen todavía):
   `powershell -File tools\sua-pruebas\verificar-sua.ps1 -Nrp <patronal> -Nss "<los tres>"`.
   La clave de la base va en `-Clave` o en `$env:SUA_PWD`.
3. **Bajar el lote** desde Nómina → SUA → **«Lote de prueba»**, con el registro patronal
   que toque, y leer su `00-LEEME.txt` (trae los NSS que se generaron, para el paso 2).
4. **Importar en Actualizar → Trabajadores → pestaña «Importar Datos»**, en orden:
   `01-Aseg.txt` (Importar Trabajadores) → `01-Afil.txt` (Datos Afiliatorios) →
   `02-Movt.txt` (Movimientos) → `03-Cred.txt` (Créditos INFONAVIT).
5. **Importar al final, de uno en uno, los cuatro `9x-`** y anotar el texto exacto con que
   el SUA los rechaza.
6. **Verificar DESPUÉS** con el mismo comando y guardar la salida.
7. **Deshacer**: borrar el patrón de prueba (ruta A) o restaurar el respaldo (ruta B).

### Qué debe demostrar cada caso

| Caso | Qué prueba | Se sabe que pasó cuando |
|---|---|---|
| 3 altas (`01-Aseg`) | el alta completa, con y sin crédito en el propio alta | las tres salen en `Asegura`; la tercera con `PAG_INFO`, `TIP_DSC`=3 y `VAL_DSC`=8.51 |
| afiliatorios (`01-Afil`) | sexo y entidad **deducidos del CURP** | `SEXO` y `ENT_TRAB` correctos; el tercero en DISTRITO FEDERAL (09) |
| **07** modificación | el salario sube de 500 a 650 | renglón 07 en `Movtos` con `SAL_MOVT` 650.00 |
| **11** ausentismo | 2 días, sin salario. **Es el menos probado: no hay un solo tipo 11 en el export real**, aunque la base tiene 401 | renglón 11 con `NUM_DIAS`=2 y `SAL_MOVT`=0 |
| **12** incapacidad | folio de 8 + días, dentro de `Movt.txt` | renglón 12 con `FOL_INC`=ZZ999901 y `NUM_DIAS`=5 |
| **02** baja | la baja **no lleva causa** (eso es del IDSE) | renglón 02 y `Asegura.FEC_BAJ` puesta |
| **08** reingreso | después de la baja, con salario | renglón 08 con su salario |
| créditos **15·16·17·19** | los cuatro movimientos en orden cronológico | cuatro renglones con `Num_Cre`, `Tip_Des` y `Val_Des` |
| `90` salario igual | que el SUA **sí** rechaza una 07 con el mismo SBC | aparece en `ErrImpMv.txt` con «no puede ser igual al anterior» |
| `91` trabajador desconocido | que el orden alta→movimiento no es negociable | aparece en `ErrImpMv.txt` |
| `92` reinicio anterior | que el 17 tiene que ser posterior al 16 | aparece en `ErrImpCr.txt` |
| `93` crédito duplicado | que el número de crédito es único por patronal | aparece en `ErrImpCr.txt` |

Si alguno de los cuatro últimos **entra**, es hallazgo al revés: el SUA no valida lo que
creíamos y la pantalla no necesita cuidarlo.

### Lo que la corrida va a dejar por programar

- **Cazar la modificación de salario con el MISMO SBC antes de generarla.** Es el rechazo
  más común de una importación real y hoy NEXO la manda: `candidatos` compara el alta sin
  fecha y lo demás con fecha, pero no compara el **salario contra el vigente en el SUA**.
  El arreglo va en `sua-export.service.ts`, no en el motor de formato.
- **Generar `Incap.txt`.** El layout ya está verificado; falta de dónde salen ramo, tipo
  de riesgo y control de la incapacidad en el expediente de NEXO (hoy no se capturan).
- **Identificar los tipos `09`, `13` y `18`** de `Movtos`, que existen en la base real y
  NEXO no conoce. El catálogo `TIP_MOVS` no está en la base: hay que cotejarlo con el IMSS.
  Pista de los datos: el `13` (689 renglones) cae **siempre el día 1** y lleva salario; el
  `18` (14) es de crédito.
- **La escala del descuento por porcentaje** sigue sin un solo caso real que la confirme.
  Si la corrida de prueba incluye un crédito por porcentaje y el SUA lo acepta, se cierra.
- **`Patron.txt` (313 posiciones)**, para que NEXO arme solo el registro patronal de
  pruebas y la ruta A no dependa de capturar a mano.
- **La pantalla `/nomina/sua` sigue sin verse con sesión** (no hay usuario de dev). Las
  cuatro pestañas y el flujo de la bitácora no se han visto funcionar en vivo.

## 🔜 Abierto (2026-12-06) — prefactura: leer facturas extranjeras en PDF

**De dónde sale.** Muchas compras se hacen en países donde no hay CFDI, así que
no llega XML: sólo el PDF. Hoy esas compras se capturan a mano. La idea es una
pantalla de **prefactura** que lea el PDF, saque las partidas y ofrezca, renglón
por renglón, con qué cuenta se codifica — aunque venga en dólares o en otra
moneda.

**Lo que ya se probó (06/12/2026).** Se leyeron cinco documentos reales de dos
clientes y salieron completos: facturas de **Anthropic**, **HeyGen** y **HOLO AI
(Lituania)**, una confirmación de pago de un plan **401K** y un estado de cuenta
de **Interactive Brokers** de diez hojas. De una factura sale sin ayuda el
folio, la fecha, el vencimiento, el proveedor con domicilio, a quién se le
factura —incluso el RFC mexicano cuando el proveedor lo capturó—, cada partida
con cantidad, unitario e importe, el periodo del servicio, subtotal, total y
moneda.

**Dos cosas que hay que resolver antes de codificar la pantalla:**

1. **`pdf-parse` no alcanza.** Es la librería que hoy usa el módulo de
   cumplimiento (`leerPdf`) y trae adentro un pdf.js de 2018: **falló en 2 de
   los 5** documentos («bad XRef entry» y «Illegal character: 41»), con archivos
   que abren perfecto en cualquier lector. Con **`pdfjs-dist` 6.5** se leyeron
   los cinco. Hay que agregar esa dependencia al backend y dejar `pdf-parse`
   sólo para lo que ya funciona. Detalle en `docs/ERRORES_Y_SOLUCIONES.md` #86.
2. **La hoja girada.** El estado de Interactive Brokers viene impreso de lado
   (`rotate 90`): al agrupar el texto por Y salen las **columnas** en lugar de
   los renglones. Hay que agrupar por X cuando la hoja está girada. #87.

**Lo que el PDF nunca va a traer, y lo tiene que poner NEXO:**

- **Tipo de cambio** del día del documento — ya existe el conector de Banxico.
- **Clave del SAT** del producto o servicio y la unidad.
- **La cuenta contable de cada partida**, que es el corazón de la pantalla. El
  motor de codificación por RFC ya aprende del histórico; aquí la llave sería el
  **proveedor extranjero** (nombre + país + EIN o VAT) en vez del RFC.
- Si lleva **retención por servicio del extranjero**: lo decide el usuario en la
  pantalla, no se adivina.

**Una trampa real que ya apareció.** Dos facturas del mismo cliente vienen a
nombres distintos —*Clarius Premium English* y *Global Fluency Network*— con el
mismo domicilio. El lector no puede resolver eso solo: la pantalla necesita un
paso de «esta razón social es esta empresa» que, una vez contestado, se recuerde.

**Dónde va en el menú: POR DECIDIR con el usuario.** Dos lecturas, las dos
defendibles:

- **Compras**, como hermana de «Recibir XML»: reaprovecha recepción, costo y
  póliza tal como están. Es la buena si la compra trae producto.
- **Contabilidad → Asignación de cuentas**, que es donde ya vive todo el «qué
  cuenta le toca a esto». Es la buena si la mayoría son gastos sin inventario.

**Clasificación de documentos que salió de la prueba** (sirve para decidir qué
parsers hacen falta):

| Tipo | Ejemplo | Dificultad |
|---|---|---|
| Plantilla tipo Stripe | Anthropic, HeyGen, Render | Trivial: misma maqueta siempre |
| Factura propia del proveedor | HOLO AI (PDFKit, Lituania) | Fácil: una partida, otra maqueta |
| Aviso o constancia | Confirmación de pago 401K | No es compra: no debe entrar como tal |
| Estado de cuenta | Interactive Brokers, 10 hojas | Duro: tabla por columnas y hoja girada |

**Lo que ya está listo para reusar.** `tesseract.js` **ya está instalado** en el
backend, así que el caso «hoja sin una sola letra» —que en la prueba lo dio la
hoja 4 del 401K— tiene salida por OCR sin agregar nada nuevo.

## 🔜 Abierto (2026-12-06) — Mapa del sistema: lo que falta mapear

El PDF `E:BancoGDM_NEXO_Mapa_del_Sistema.pdf` ya cubre 14 módulos en 48
hojas (se genera con `node tools/mapa-modulos/generar.mjs`). Quedan fuera, a
propósito o por alcanzar:

- **Tablero (dashboard).** No tiene hoja propia; es pantalla de resumen, no un
  módulo con funciones. Si se quiere, va como una hoja corta.
- **Importador masivo de XML del súper admin.** Se menciona dentro de
  Plataforma, pero no tiene su propio renglón en la tabla.
- **Cotizaciones y Autofacturación** viven como ramas de Facturación; si
  crecen, merecen hoja aparte.

Cuando una de esas partes cambie, se edita su archivo en
`tools/mapa-modulos/modulos/` y se vuelve a generar: el contenido está separado
del dibujo justamente para eso.

## 🔜 Abierto (2026-11-30) — cédula de retenciones

- **Cotejar la cédula de retenciones contra el papel de trabajo del contador**, un mes real, antes de
  usarla para declarar. Está probada contra XML armados a mano (46 pruebas), no contra una base con
  año completo.
- **Los CFDI de «Retenciones e información de pagos» (tipo R) no se descargan.** Son otro esquema
  (pagos al extranjero, dividendos, intereses) y por eso **no entran** en la cédula; la pantalla lo
  avisa. Si algún cliente los emite, hay que añadir su descarga y un renglón por tipo de pago.
- **Revisar los renglones que caigan en «otras retenciones» y en «ISR 10 % sin régimen».** No es un
  error del sistema: es el CFDI que no trae con qué distinguirlos. Si salen muchos del mismo
  proveedor, conviene cotejarlo con él.
- **El filtro de glifos (`textoImprimible`) sólo cubre el renderizador común de reportes.** Los PDF
  de CFDI y los recibos de nómina dibujan por su cuenta: si alguna vez se les mete un `−`, un `≤`
  o una flecha, hay que llevarles el mismo filtro. Ver `ERRORES_Y_SOLUCIONES.md` #41.

## 🔜 Abierto (2026-11-26)

### Acción del usuario — nada de esto es código

- **(HECHO)** ~~EMPUJAR `0a876f2`~~ (LISR 2027: tope del RESICO por año + recargos 2027). Confirmado el
  05/12: ya está en `gdmalmacen/main`, así que Render lo desplegó y corrió su migración.
- **Facturas capturadas ANTES del 25/11 con precio de más de 2 decimales: hay que RETECLEAR el precio.**
  La columna `invoice_items.unit_price` era `DECIMAL(15,2)` y Postgres redondeaba al guardar; esos
  decimales **no se recuperan**. Volver a guardar la factura sin tocar el precio **no sirve** (recargaría
  el valor truncado y cambiaría el total): hay que abrirla y teclear el precio completo. El constructor
  del CFDI lo detecta y lo dice con esas palabras en vez de dejar que el PAC conteste un código.
  Ver `ERRORES_Y_SOLUCIONES.md` #34.
- **Empresas con lista de módulos RESTRINGIDA: palomear «Checador».** Las que están en «Todos los
  módulos» ya lo tienen. Súper Admin → Empresas → Editar empresa.
- **Elegir los formatos nuevos**, si se quieren: Datos de mi empresa → «Formato de impresión (PDF)»
  (Lineal / Bandas) y «Formato del recibo de nómina» (Clásico / Detallado). Es **por empresa** y hay que
  pulsar **Guardar**.

### Por probar en vivo (lo hecho el 25 y 26 no se probó contra el SAT)

- **Timbrar una factura con los formatos nuevos (Lineal / Bandas).** Se revisaron contra muestras
  generadas, no contra un CFDI timbrado real: lo que falta ver es el QR, los sellos reales y la cadena
  original con su longitud de verdad.
- **Un recibo de nómina en formato «Detallado»**, con un recibo timbrado real.
- **La nota de crédito y el complemento de pago** llevan ya la marca nueva (comparten `drawFooter`), pero
  **no se renderizaron**: necesitan base. Basta abrir uno de cada y mirar el pie.
- **Una factura con precio de 6 decimales, timbrada de verdad**, para cerrar el caso del rechazo del PAC.

### Decisiones pendientes del usuario

- **¿El cajero puede emitir la nota de crédito de un cambio?** Hoy **no**: el
  cambio directo lo hace quien vende (`pos:sell`), pero el que emite nota pide
  **ADMIN o gerente**, igual que cerrar el día. Si en la tienda no hay quién
  autorice a media tarde, se afloja en una línea de `pos.routes.ts`.
- **¿La devolución en efectivo sale del cajón o se da un vale?** El sistema
  registra la **diferencia** y dice cuánto se devuelve, pero no maneja vales:
  si la casa prefiere vale, hay que decidir si se guarda como saldo del cliente
  o se resuelve a mano.
- **¿A qué almacén entra la mercancía devuelta?** Hoy al **mismo** de donde
  salió, como la cancelación de una venta. Si la ropa que regresa debe pasar por
  revisión antes de volver a venderse, eso pide un almacén aparte.
- **¿El RFC va público en el pie de la tienda?** Hoy el storefront muestra razón social y RFC del
  vendedor. Se ofreció quitarlo y no hubo respuesta.
- **¿`PUT /companies/:id` debe exigir ADMIN?** Hoy cualquier usuario de la empresa puede editar datos
  fiscales y subir un CSD. El inquilino de sólo-ecommerce (rol `USER`) **depende** de que siga abierto,
  así que cerrarlo tiene consecuencia.
- **Cuenta `7-1-01-000 «Comisiones Bancarias»` en depreciación** — pregunta vieja, nunca contestada.
- **Logo de la tienda** (`ec_store.logo_url`): la URL capturada apunta a un **artículo de revista**, no a
  una imagen. Hasta que apunte a un `.png`/`.jpg` real, el ícono de la pestaña queda genérico.

### Código pendiente (chips abiertos)

- **(HECHO 2026-11-26, commit `f95cc60`)** ~~El PDF «GNcys» imprime la tasa de IVA fija en `16.0000`.~~
  Las tasas salen de `pdf-impuestos` en GNcys y FarSystems; aparecieron además el bloque RETENCIONES y el
  tipo factor Exento. La muestra de `scripts/muestra-formatos` trae ahora cuatro tasas distintas, y con
  ella salieron tres defectos más del mismo formato. 18 pruebas. Ver `ERRORES_Y_SOLUCIONES.md` #37.
- **`task_83b08b69` — fuga de secretos en `GET /companies/:id`**: devuelve la fila completa de
  `companies`, incluidas `mail_pass_enc` y la llave del CSD. Está cifrado, pero no tiene por qué salir
  del servidor. Filtrar con lista blanca.
- **`task_bef07d06` — catálogo de conceptos de nómina vs. claves del motor**: cotejar uno contra otro.
- **(HECHO 2026-11-29) LISR 2027 — Capítulo X y Art. 28-XXXII.** Motor puro en
  `accounting/lisr-2027.ts` con 26 pruebas contra el texto del decreto: tope de deducciones (78-B,
  escalón 0.9667 / recorte 0.9900), tope de pérdidas (78-C y 78-D al 0.5000), las nueve excepciones del
  78-E, el coeficiente del transitorio 2027 (×1.0658 / ×2.6162) y los intereses netos al **20 %**
  (28-XXXII, con el umbral de 20 mdp que se RESTA y la utilidad fiscal ajustada). Papel de trabajo anual
  con captura en **Cédulas fiscales → «Capítulo X (LISR 2027)»**, exportable a Excel y PDF; el pago
  provisional de PM ya ajusta coeficiente y topa la pérdida. Migración
  `2026-11-29b_lisr_2027_capitulo_x.sql`. Detalle y lo que falta (reglas del SAT, actualización por
  INPC de lo arrastrado, reparto del umbral entre partes relacionadas) en `docs/LISR_2027.md`.

---

## 🔜 Abierto (2026-11-24)

- **PROBAR EL CORREO DE GRUPO HCGM.** El remitente guardado era `f` (una letra) y por eso el servidor
  rechazaba todo con «501 … sender address must contain a domain». Ya se arregló en las cuatro capas, pero
  hay que verlo en vivo: (a) abrir **Datos de mi empresa → Servidor de correo (SMTP)** y comprobar que el
  formulario **ya muestra** lo guardado y que abajo dice *«Tus correos saldrán desde …»* con la dirección
  completa; (b) **Enviar prueba** — el mensaje ahora dice **desde qué buzón** salió, que es como se confirma
  si está tomando el buzón propio o el del despacho; (c) mandar una factura de verdad a un tercero.
  Ver `ERRORES_Y_SOLUCIONES.md` #23.

- **Correo — el bloque de depósito quedó APAGADO para todos.** Era lo pedido («no mandes este texto»), pero
  eso incluye el correo **automático** del cargo mensual: ya no lleva banco ni CLABE. Para los clientes a los
  que sí conviene, encenderlo en **Súper Admin → Emisor de facturas → Depósito** («Incluir estos datos de
  depósito en los correos»), o marcarlo en el envío de cada factura. Ver `ERRORES_Y_SOLUCIONES.md` #20.
- **Recibos de nómina por correo — PROBAR con un trabajador real.** El envío ya existe (PDF + XML timbrado,
  uno por trabajador). Lo que hay que ver en vivo: (a) que el SMTP de la empresa —o el del despacho— mande
  sin rebotar; (b) que los trabajadores **sin correo** salgan como «omitido» y que capturarlo desde el
  renglón lo guarde también en el expediente; (c) que `enviado_at` se prenda y el reenvío se omita solo.
  Ver #21.
- **Complemento de pago del súper admin — PROBAR contra el PAC.** El camino nuevo (cobro → CFDI tipo P desde
  la emisora que timbró la factura) sólo se ejercitó con `tsc` y las 191 pruebas. Reusa `payments.service`,
  que ya timbra en producción, pero **este camino** no se ha corrido. Probar primero en una empresa con
  `timbrado_ambiente = PRUEBAS`. Ver #22 y [[pac-timbrado-produccion]].
- **Fuga de secretos en `GET /companies/:id`** (hallazgo al paso, no se tocó): devuelve la fila completa de
  `companies`, incluidas `mail_pass_enc` y la llave del CSD. Está cifrado, pero no tiene por qué salir del
  servidor. Hay una tarea aparte propuesta para filtrarlo con lista blanca.

- **Notificaciones del SAT — PROBAR contra el buzón real.** Ya se trae el contenido completo de un aviso
  (documento notificado, acuse, constancia y todos los campos del trámite) con su propio endpoint:
  `notificacionContenido`. Falta probarlo con **e.firma vigente**. Si el proveedor nombra el documento de
  otra forma, el aviso saldrá **con sus datos pero sin PDF** —la pantalla lo dice así— y agregar el alias
  en `ALIAS` es una línea. Ver `ERRORES_Y_SOLUCIONES.md` #18.
- **Stripe — el detalle sigue dependiendo del CSV.** El acomodo ya está (positivos sumados por día,
  negativos uno por uno, comisión retenida en su renglón), pero del **PDF** no se pueden leer las cifras
  de la tabla (fuente sin mapa a Unicode). Para el detalle: **CSV de «balance transactions»**, texto
  pegado, o el botón **«Leerlo con OCR»** del propio aviso (desde el 08/12/2026 ya no hace falta
  tocar Render). Ver #14, #17 y #109.

## 🔜 Para mañana (2026-11-24)

- **PROBAR STRIPE EN VIVO (lo pidió el usuario para mañana).** Cargar el estado de cuenta de octubre 2026 en
  Tesorería. Lo que hay que verificar: (a) que la cuenta de **Stripe exista en Tesorería** con su **cuenta 102
  ligada** —si no, la conciliación no lo toma—; (b) que se detecte como «Stripe» y salgan **saldo inicial
  62,241.30 y final 15,215.86**; (c) que la tarjeta morada muestre **comisión 2,913.15 = base 2,511.34 + IVA
  401.81**; (d) que el aviso diga que **27 renglones** traen las columnas sin cifras. **El PDF NO da el detalle
  movimiento por movimiento** (fuente sin mapa a Unicode): para tenerlo hay que subir el **CSV de «balance
  transactions»** del portal de Stripe, pegar el texto, o pulsar **«Leerlo con OCR»** en el aviso de la
  propia pantalla (desde el 08/12/2026; ya no se toca Render). Ver
  [[stripe-cobrador-pagos]] y `ERRORES_Y_SOLUCIONES.md` #14.
- **PROBAR EL CHECADOR EN LA TABLETA REAL.** Nada de lo del 2026-11-23 se pudo verificar en ejecución (las
  pantallas están detrás del login y el frontend no tiene corredor de pruebas): sólo `tsc` + build. Revisar:
  (a) el flujo **imprimir → firmar → fotografiar el convenio → se libera el enrolamiento**; (b) que el aviso de
  cámara diga la causa y que **Reintentar** funcione sin recargar; (c) el botón **Salir** del kiosco (con
  confirmación) y de campo; (d) Configuración/Kioscos/Registro ya no se quedan en «Cargando…».
- **DATO QUE FALTA — ¿con qué dirección abren el checador?** Si la barra dice `http://` o una **IP de red local**
  (`192.168.x.x`), **ésa** es la causa del «permiso denegado» de la cámara: `getUserMedia` sólo corre en
  **contexto seguro** (https o localhost) y el navegador ni siquiera pregunta. La solución de fondo es servir el
  checador por **https**. Ver `ERRORES_Y_SOLUCIONES.md` #12.
- **Consecuencia del nuevo candado del checador.** A quien ya tenía el consentimiento marcado con la **palomita
  vieja** NO se le puede **re-enrolar** hasta subir la **foto de su convenio firmado**. Los rostros **ya
  enrolados siguen checando** normal (la identificación no se tocó). Si hay plantilla grande, conviene imprimir
  los convenios en lote antes de necesitar re-enrolar a alguien.
- **Orden del despliegue del 2026-11-23: BACKEND PRIMERO.** Lleva dos migraciones
  (`2026-11-23_checador_consentimiento_firmado`, `2026-11-23b_bancos_comision_cobrador`) y el lector de Stripe;
  con el backend viejo, un PUT sin `aceptado` **apagaría** el consentimiento. Después el ZIP del frontend.

## 🟣 Abierto de antes (sigue sin respuesta del usuario)

- **E-commerce · foto de producto rota.** El código está bien (subida multer→sharp→bytea, ruta pública sin auth,
  mismo `VITE_API_BASE`, sin helmet). Se agregó un enlace **«No cargó — clic para ver»** en la miniatura: falta
  que el usuario lo oprima y diga **qué responde el servidor** (404 / 401 / en blanco / error de Render).
- **E-commerce · logo de la tienda.** La URL capturada es la de un **artículo de GQ**, no una imagen — además de
  que usar una foto de ese medio es problema de derechos. Falta que el usuario ponga la **URL directa de su
  propio logo** (o que se construya la subida de archivo, ya listada abajo en los pendientes de e-commerce).
- **Catálogo de conceptos de nómina vs. claves del motor.** Quedó una tarea de fondo sugerida y **nunca
  arrancada** (chip `task_bef07d06`): cotejar los conceptos del catálogo contra las claves que usa el motor.

## 🛒 E-commerce — pendientes (2026-11-18)

Prueba en vivo del módulo; el usuario pidió seguir con las pantallas. Lo que falta:

- **(HECHO 2026-11-18, commit `bc4a859`)** ~~Captura de stock desde el Inventario de e-commerce.~~ El Inventario ya
  NO es solo lectura: lista TODOS los productos activos (los sin stock con 0) y captura **entrada/salida** por
  producto+almacén desde un modal, vía `applyMovement` del ERP (kardex + costeo; no escribe `warehouse_stock` a pelo).
  Endpoints gated ecommerce: `GET /ecommerce/almacenes`, `POST /ecommerce/inventario/ajuste`. Front ⇒ ZIP.
  Ver [[ecommerce-modulo-plan]], [[almacen-modulo-inventarios]].
- **Tienda «no disponible» / vacía.** La ruta pública `/t/:slug` SÍ está montada (App.tsx) y el backend
  (`ecommerce-storefront.service`) exige tienda `activa=TRUE` + productos con `ec_product_channel.publicado=TRUE`. Falta
  confirmar con el usuario: slug exacto, tienda activa, y **publicar productos en «Catálogo web»**. Revisar si el flujo
  de publicar productos es claro (puede faltar un botón «publicar a la tienda»).
- **Subdominio `tienda.hcgm.com.mx`.** Hoy solo funciona `/t/:slug` bajo el dominio principal; el comentario del código
  dice «el ruteo real llega luego». El subdominio necesita **DNS + que el hosting sirva la SPA ahí** (infra del
  servidor, no solo código). Dejar indicado.
- **Diseño de la tienda: logo + plantillas (pedido 2026-11-19).** Hoy Tiendas tiene logo por **URL** + 2 colores. Falta:
  (a) **subir** el logo como archivo (como las fotos de producto, endpoint propio + storage), (b) elegir **plantilla/
  diseño** entre varias (campo `plantilla` en `ec_store` + variantes de layout en el storefront `/t/:slug`). Es lo que
  el usuario quiere para «capturar su logo y elegir su diseño» antes de publicar.
- **Tienda «no encontrada» al probar:** no es el API base (el ERP corre en cPanel con el mismo `VITE_API_BASE`); el
  backend no halla la tienda por slug → revisar que la tienda esté **activa** (Tiendas, que NO diga «inactiva») y usar
  el botón **«Ver tienda pública»** (lleva el slug correcto) en vez de teclear la URL. Pedir el slug para diagnosticar.
- **(HECHO 2026-11-19, commit `7f9778d`)** ~~Almacén «No hay almacenes» al cargar stock~~: `GET /ecommerce/almacenes`
  crea un «Almacén principal» al vuelo si la empresa no tiene. ~~Fotos de producto en rejilla 3×3 con zoom (lightbox)~~.

## 🟢 En curso / arrancar enseguida (2026-11-04)

- **(HECHO 2026-11-16)** ~~Correcciones del menú Pólizas (lista A, 7) + depreciación de autos + limpieza de catálogo~~.
  Cobro IVA 208/209; barra de descontabilizar; fix `ESCAPE`; cancelación pasiva; «Generar pólizas» de Depreciaciones;
  barras 0-100 % y límite 25 MB; Libro diario a Excel por rango. **#7** impuestos al editar, **#8** precio 6 decimales,
  **#9** folio reutiliza el del borrador borrado, **#6** reorden de Tesorería + «Cobros y pagos» oculto, **#2** validador
  de catálogo CTLK. **#3** «Proponer agrupadores» en la pantalla verde del import; **#4** «Reconstruir» dentro de la
  pantalla verde (tarjeta suelta oculta); **#1** depreciación de autos (resuelve cuentas por AGRUPADOR SAT → sí deprecia
  en catálogos importados; + tope deducible 36-II editable, migración `2026-11-16_activo_tope_deducible.sql`); **#2
  limpieza** «Limpiar cuentas raras» (borra las vacías con código inválido, desactiva las que tienen datos); **#6 PDF**
  `docs/FUNCIONES_OCULTAS.pdf`. Detalle en BITACORA. **Front tocado ⇒ regenerar ZIP `build:hosting`.** Ver
  [[polizas-hub-pestanas]], [[activo-fijo-depreciacion]].
- **(REVISADO 2026-11-17) #5 Estados de cuenta — UNO A LA VEZ, sin bultos.** DECISIÓN del usuario: **NO** subir un
  documento con 12 estados de cuenta ni un ZIP (los bultos grandes dan problemas de memoria/cortes, igual que el libro
  gigante de Contalink). Se queda el flujo que ya existe: **un estado de cuenta (un PDF) por carga** → Tesorería (extractor
  canónico de 7 columnas). Si se quiere «el año», se suben los 12 meses **uno por uno** (cada carga arma su mes). Queda
  DESCARTADO el importador masivo de 1-12 PDFs/zip. Ver [[extractor-estados-cuenta]].
- **(HECHO 2026-11-16) #10 Complemento de pago (REP) con más de 1 factura.** El MOTOR ya aceptaba `documentos[]`
  (`construirPagos20` + `createPayment`: UN CFDI tipo P con varios `DoctoRelacionado`, mismo cliente, saldo real,
  parcialidad por factura, multimoneda). Se agregó la **pantalla que arranca del DEPÓSITO** en Facturas → «Complementos de
  Pago»: botón **«Nuevo complemento»** → elegir cliente, fecha/forma/banco, ver sus facturas PPD con saldo, teclear el
  depósito y **«Repartir en las más viejas»** o marcar/editar a mano, y **«Timbrar complemento»**. Una sola moneda por
  complemento (el cruce de monedas sigue en «Registrar pago» de la factura). Ver [[complemento-pago-multimoneda]],
  [[pue-ppd-cobranza-regla]].
- **(HECHO 2026-11-16) «Network Error» al recuperar pólizas de Contalink — ahora en SEGUNDO PLANO.** 1er intento
  (`responderConLatido`, latido al socket) fue una REGRESIÓN: al cerrarse la conexión, el `res.write` emitía un `'error'`
  de stream sin listener → `uncaughtException` → `process.exit(1)` → **se caía TODO el backend** (por eso también moría
  «cambiar de empresa»); crash-loop confirmado en `/health`. Arreglo correcto: el POST **arranca el import en segundo
  plano y responde al instante con `{ jobId }`** (`import-jobs.ts`, `correrImportEnFondo` con `setImmediate` + `.catch`
  que atrapa TODO); nuevo `GET /contalink/importar/:jobId` da el avance; el front **sondea** hasta terminar (tolera
  reinicios; 404 = re-subir, no duplica). Se quitó `responderConLatido`. Idempotente + precarga de firmas `CTLK:*` en
  `Set`. Queda sólo el OOM del archivo gigante (parseo síncrono): subir el libro **por año** o más RAM. Ver
  [[importador-contalink-ctlk]].

- **(ARREGLADO 2026-11-17) Import de Contalink con archivos grandes — SÍ ERA OOM; reducida la memoria del parseo.**
  El supuesto de «no es OOM» (ayer) era FALSO: medí sólo la memoria RETENIDA, no el PICO. Al subir de verdad el libro de
  **todos los años (~8 MB)**, el parseo síncrono del `.xls` **pasa los 512 MB** → el OS mata el proceso → crash-loop
  (`/health`: uptime ~113 s y luego 502; con el backend ocioso sí aguantaba). Arreglo (bajo riesgo, sin tocar la máquina
  de estados): `XLSX.read` con `cellFormula:false,cellHTML:false`; `sheet_to_json` con `blankrows:false` (no materializa
  las filas vacías); y `delete wb.Sheets[nombre]` tras cada hoja. **Medido:** memoria del parseo **14.6 → 7.7 MB (~½)**,
  **salida idéntica** (598 pólizas/3 412 movs/223 CFDI/0 descuadres). Backend-only ⇒ sin ZIP; el usuario empuja para
  desplegar. Si aun así un libro fuera demasiado grande: exportar **por AÑO** o **subir la RAM** (plan Standard). Re-probar
  los `libro-diario (2)/(3).xls` tras desplegar. Ver [[importador-contalink-ctlk]] y `docs/ERRORES_Y_SOLUCIONES.md` §1.
- **(FALTA — NUEVA 2026-11-16, PARA MAÑANA) Nuevo error de BASE DE DATOS detectado por el usuario.** El usuario reportó
  «otro error de base de datos» el 2026-11-16 y pidió dejarlo para mañana (2026-11-17). **Pendiente de DETALLAR**: falta
  el mensaje/pantalla/pasos exactos para reproducirlo. Al retomar: pedir al usuario el texto del error y dónde aparece,
  luego diagnosticar. (No confundir con el «Network Error» del import, que ya quedó en segundo plano.)

- **GRUPO HCGM — reconstruir su contabilidad y limpiar ejemplos.** Saldos no cuadran por catálogo duplicado. Caminos
  listos: **Fusionar** duplicadas (Catálogo → «Cuentas duplicadas») o **Reiniciar contabilidad** (Súper Admin, conserva
  XML) + re-importar. El usuario eligió reiniciar. Además se están **borrando por SQL** (Web Shell) facturas/pagos/
  productos de ejemplo de HCGM (soft-delete por `deleted_at`). Probar que la facturación arranca limpia.
- **Parámetros de horas extra 2027 — cotejar contra el DOF.** Reforma 40 h publicada (jornada 48→46→44→42→40, 2026-30);
  el escalonamiento del tope de dobles (9→12 h) viene de despachos. Actualizar `nomina_te_parametros` y marcar
  `confirmado=TRUE` sólo tras validar el DOF. Checador: token de dispositivo, asistencia→prenómina, modo campo GPS;
  afinar límites SBC; casos TE sin cubrir. Ver [[checador-nomina-plan]].
- **Lector del PDF 32-D del IMSS.** El usuario pasó una muestra; formato conocido (RFC/Folio/sentido/vigencia/
  trabajadores). Falta escribir el `leerPdf` del IMSS (regex, como CSF/CIF) para autollenar `opinion_cumplimiento`.
  Ver [[imss-32d-opinion-pendiente]].
- **(RETIRADOS 2026-12-08, decisión del usuario)** ~~Autofacturación en vivo~~ — el usuario **no tiene**
  autofacturación, así que no es un pendiente; el código queda donde está (`b9b8c23`) para cuando haga falta.
  ~~Factura global — probar timbrado~~ — **ya funciona bien** en operación real.
  Ver [[autofacturacion-anexo20-pendiente]], [[factura-global-publico-general]].
- **Alerta de IVA — que la app de IVA llame al puente.** La alerta de registro NEXO ya funciona; la de IVA dispara si
  la app de IVA llama `POST /integracion/iva/cliente` en cada autoregistro (si no, agregarlo en IVA — app aparte).
- **Costo vs gasto en Compras (a conversar).** Usuario aceptó ClaveProdServ→115/601; si se afina, tabla por empresa
  marcada «sugerido». Ver [[contabilidad-asignacion-centralizada]].
- **(HECHO 2026-11-04)** ~~Filtro de metadatos en XML del SAT~~ (`42e79a5`); ~~correo del despacho como canal central
  + SMTP arreglado~~ (`7afa940`, host = `mail.hcgm.com.mx`); ~~flecha de regreso en Pedidos~~ (`a460348`).
- **(HECHO 2026-11-11)** ~~PUE genera los DOS asientos~~ (`2f801de`): en PUE (pago en una exhibición, sin
  complemento) el motor de compras ahora genera, tras la compra (pasivo), **su pago** que lo CANCELA
  (cargo proveedor / abono banco 102.01 o Caja 101 si efectivo + IVA 119→118). MetodoPago/FormaPago se leen
  del XML (la columna puede venir vacía); el panel «Pago de compras» también detecta PUE por XML. Idempotente.
  Para compras ya asentadas sin pago: «Descontabilizar mes» + regenerar. **Pendiente:** el pago de NÓMINA (su
  pasivo/neto) es flujo aparte (`nomina-poliza`), no se auto-paga. Ver [[contabilidad-motor-polizas]].
- **(HECHO 2026-11-11)** ~~Pólizas reconstruida como HUB de pestañas~~ (`60d096e`→`83e8cc9`): Ventas · Compras ·
  Pagos de ventas · Pago de compras · Depreciaciones · Nómina (emitida/recibida) · Libro diario. Acomodo común
  (Fecha·Folio·Nombre·Cuenta·[2ª]·Subtotal·IVA·Total·ojo·estado), sin UUID/RFC, combos que alimentan el asiento,
  auto-contabiliza al abrir, ícono de estado nuevo. Cobro de ventas (`generarCobroPue`), nómina recibida
  (`nomina-pf`), Libro diario como hoja por fecha. Migración `2026-11-11_cfdi_cuenta_contable_2.sql`. Timbrado→
  contabilidad ya existía (`postTimbradoEmitido`). Detalle completo en `docs/POLIZAS_PESTANAS.md`. Ver
  [[polizas-hub-pestanas]]. **Pendiente de usuario/afinar:** (a) confirmar los **agrupadores de nómina recibida**
  (ingreso 700/401 e ISR a favor 113); (b) **formato final del Libro diario** (hoja: ¿por póliza o por movimiento?);
  (c) hook server-side **descarga SAT → contabilidad** (hoy lo cubre el auto de las pestañas); (d) en Compras hay que
  **capturar la 2ª cuenta (gasto)** para que genere (si está migrada, descontabilizar y regenerar).
- **(HECHO 2026-11-09)** ~~Reparar enlaces del respaldo (opción B)~~ (`d2804b7`): cuando un respaldo no trajo el
  bloque «CFDI Asociados», el XML sale «por clasificar» aunque ya esté contabilizado (y el motor lo duplicaría).
  Botón **«Reparar enlaces del respaldo»** en Asignación de cuentas → Memoria por RFC: empareja XML↔póliza por
  importe exacto + RFC + fecha (unicidad 1:1, confianza Alta/Media/Baja), graba sólo `journal_entry_cfdi`.
  Incluye diagnóstico por año. ~~Enlace «Abrir asignación» navegaba con recarga completa y fallaba~~ (`4d3cce0`,
  ahora `useNavigate`). Detalle completo en `docs/RECUPERACION_ENLACES_RESPALDO.md`. Ver [[reparar-enlaces-respaldo]].
  **Pendiente de usuario:** opción A = reexportar de Contalink el libro diario **con el bloque «CFDI Asociados»**
  y reimportar (llena los enlaces solo). Y desplegar `4d3cce0` en el frontend de Render + subir el nuevo zip al hosting.

**E-commerce (parcial):** flecha de regreso en Pedidos HECHA. «Tienda no disponible» = la tienda debe estar `activa`
(check en Tiendas) + slug correcto; inventario vacío = agregar productos primero en «Productos» y publicarlos en
«Catálogo web». Si persiste con la tienda activa, pasar la URL exacta. Ver [[ecommerce-modulo-plan]].

## 🔴 Bloqueado / requiere acción del usuario (no es código)

- **(HECHO 2026-11-04)** ~~Descarga automática de XML — `ENABLE_SAT_DESCARGA_CRON=true`~~ → **ya puesto en Render**.
- **(HECHO 2026-11-04)** ~~Plan de SatGo con descarga masiva (`wssolicita`)~~ → **ya contratado**.
- **(DECISIÓN DEL USUARIO, no listar como pendiente)** PAC producción = marcar empresa PRODUCCIÓN +
  `SW_SAPIEN_TOKEN_PROD` + CSD en SW. Es CFDI real; lo activa el usuario cuando quiera salir en vivo.
- **(HECHO 2026-12-08)** ~~IVA.HTML → desplegar / poner `SATGO_API_KEY`~~ — el usuario lo **configuró en las
  variables del hosting de IVA** y confirma que **el IVA está funcionando adecuadamente**. Se deja abajo de dónde
  sale la llave, porque hace falta el día que haya que rotarla.
  **OJO — de dónde sale la llave (2026-10-06):** la API Key **NO está en las variables de entorno de NEXO**
  (`gdm-almacen-backend`); NEXO la guarda **cifrada en su base de datos** (bóveda con `SAT_VAULT_KEY`). En el env de NEXO
  sólo están `SATGO_BASE_URL` (la URL, no la llave) y `SAT_VAULT_KEY` (cifra la llave, no es la llave). Para IVA,
  tomar la **API Key del portal de SatGo** (`web.sat-go.com`) **o** poner en IVA `SATGO_PORTAL_TOKEN` y dejar que IVA
  haga `CreateKey` solo. Reemplazar el literal `"satgo"` que quedó mal. Ver [[iva-html-satgo]].
- **NEXO ya está EN VIVO en `https://hcgm.com.mx/erp/`** (2026-10-06, vía gdm-almacen `main`, que el usuario usa como
  producción; super admin `admin@gdmalmacen.mx`). Pendiente OPCIONAL: separar un ambiente de **pruebas** del real con
  el esquema de 2 ramas (`produccion` aparte, ver `DESPLIEGUE.md`), si se quiere experimentar sin tocar lo vivo.

- **(2026-10-29) Re-publicar `/erp`** — pestañas IVA/E-COMMERCE, login `/comercio`, recibos de aguinaldo y despachos
  unificados son de PANTALLA: `npm run build:hosting` y subir `erp/` a `public_html/erp` (Ctrl+F5).
- **(2026-10-29) Subir el menú nuevo de hcgm.com.mx** — `dist-uploads/landing-hcgm-comercio/index.html` a la raíz de
  `public_html` («🛒 Comercio electrónico» en Herramientas).
- **(2026-10-29) Aguinaldo 2026:** recalcular el especial #2 si sigue abierto; si ya se cerró con el cálculo viejo
  (sueldo × días), reabrir/rehacer antes de timbrar.

- **(RESUELTO EN CÓDIGO 2026-12-08)** ~~`BANXICO_TOKEN` en Render~~ — **ya no hace falta entrar a Render.**
  El token del SIE se captura en **Facturas → Tipos de cambio**, en el aviso ámbar de arriba: se pega, se **prueba
  contra Banxico** y se guarda **cifrado en la base**. Entra en la siguiente corrida **sin reiniciar el servicio**.
  La variable de entorno **sigue funcionando** como respaldo, así que un despliegue que ya la tenía no se entera.
  **Lo único que debe existir en el servidor es `SAT_VAULT_KEY`** (es la que cifra; ya la usa la descarga del SAT y
  la llave de SatGo). Si faltara, la pantalla lo dice en rojo y no deja guardar.
  **Cómo saber si falta el token:** misma pantalla, panel **Bitácora**: renglón `OMITIDO` «falta el token de
  Banxico». Mientras no esté, el tipo de cambio se captura **a mano** ahí mismo y la facturación no se detiene.


## 🟡 Por construir

- **(HECHO 2026-10-20) Despacho contable como entidad + precio por despacho + panel de cobro por usuarios.**
  Se creó la entidad **`despachos_contables`** (migración `2026-10-20_despachos_contables.sql`): nombre, **precios
  propios** (precio/usuario y escalón de timbres; NULL = hereda el global), emisora predeterminada y `activo`. Las
  empresas se cuelgan de un despacho con `companies.despacho_id`. Nuevo sidebar **Plataforma → «Despachos contables»**
  (`/admin/despachos`, `AdminDespachos.tsx`) para **dar de alta/baja y fijar los precios**; y en **Empresas → Editar
  empresa** un selector para meter la empresa a un despacho. El cobro (`facturacion-usuarios.service`) ahora resuelve el
  **precio por despacho** (si el despacho fija precio propio, ése manda y NO se le aplica el brinco por calendario; si
  no, hereda el global). El panel «Usuarios reales» agrupa por **despacho** (prefiere `despacho_id`, cae al viejo
  agrupamiento por emisora para empresas sin despacho) y **sólo factura a quien TIENE usuarios**: las de 0 usuarios
  salen «sin usuarios» sin acción de emitir (base del cobro por usuario). **Seed CUARTO:** un único despacho interno
  **«GRUPO HCGM»** con TODAS las empresas activas dentro (incluida SERVICIOS ADMINISTRATIVOS JOMAR / SAJ10120859A).
  **OJO facturación:** `FAMC800303RN4` (CARLOS ERNESTO FRANCO) **salió** de `RFCS_SIN_COBRO` porque es el único cliente
  de HCGM con usuario propio y SÍ se cobra. Si tras desplegar sigue saliendo «sin cobro», es porque tiene el flag
  `billing_exempt=TRUE` en la BD → quitarlo desde Empresas. Ver [[cobro-por-usuario-algoritmo]].
  **Pendiente opcional (a conversar):** escalón de precio por **tamaño del despacho** (p. ej. 5+ usuarios ⇒ precio por
  usuario un poco mayor) — hoy el precio por despacho es un valor fijo, no escalonado por nº de usuarios.

- **(HECHO 2026-10-15) Panel de XML de nómina de personas físicas.** Pestaña «Persona física» en XML del SAT: desglosa
  la nómina recibida (sueldos/asimilados por `TipoRegimen`, con ISR/IMSS/subsidio del complemento nómina 1.2) y el
  resumen mensual con ingresos (nómina + facturado) y egresos (recibidos tipo I), con export CSV. Detalle en BITACORA.
  **Pendiente opcional:** incluir el detalle de los otros recibidos (gastos) y emitidos en la misma pestaña, y un PDF.

- **Punto de Venta (POS) — lector de código de barras + impresora de tickets.** Alcance (2026-10-06): **USB para
  ambos**. Lector USB (keyboard-wedge) e **impresora USB** por cadena Web Serial → WebUSB → `window.print()` (ESC/POS,
  ojo `usbprint.sys` en Windows). Plan en `docs/POS_PLAN.md`. **Fase 0 y Fase 1 HECHAS**: el alta de producto captura
  barcode, la búsqueda lo incluye, y el POS ya **escanea** con el lector USB (`GET /pos/scan` exacto, listener global
  por ráfaga+Enter, destello verde + bip). **Falta Fase 2**: ticket pulido + «Buscar impresora» USB (Web Serial →
  WebUSB → `window.print`) + tabla `pos_config`. **EN PAUSA (2026-10-06, decisión del usuario):** la Fase 2 se arma
  cuando un cliente indique qué **modelo** de impresora tiene (de los sugeridos en el PDF de referencia), para calibrar
  la ruta (COM/Web Serial vs respaldo).
- **PLD / antilavado — afinar el Aviso contra el formato oficial.** HECHO (2026-10-06): **expediente completo**
  (Anexo 2/3 + beneficiario controlador + completitud) **y el borrador del Aviso en XML** (pestaña «Aviso»: contenido
  del **Art. 24** + esquema general del **SPPLD**, armado desde config + facturas del mes + expediente). **Falta
  afinarlo** contra el **formato/XSD OFICIAL del DOF por actividad** (claves de actividad e instrumento monetario) y la
  **clave de sujeto obligado del padrón** — se ajusta cuando el usuario pase el formato oficial de su actividad o lo
  validemos en el Portal. Ver [[pld-lfpiorpi]] y `docs/PLD_LFPIORPI_ANALISIS.md`.
- **Comercializar IVA.HTML — Fase 3 (pagos automáticos) + desplegar.** Las **Fases 1 y 2 YA ESTÁN** (2026-10-14):
  CRM (teléfono/empresa/cómo-nos-conoció + consentimiento LFPDPPP), **créditos prepago** (tablas `creditos_mov`/`uso`/
  `pagos`, consumo −1 por consulta, admin acredita paquetes), bitácora y export de leads a CSV. **Falta:** (a) **Fase 3**
  = pasarela de pago (Stripe/MercadoPago/CoDi) que acredite créditos sola + emita el CFDI del servicio desde NEXO;
  (b) **desplegar IVA** con estos cambios (IVA no es git: subir los archivos de `src/` + `views/` + `public/` al hosting
  de IVA en Render, y correr una vez para aplicar la migración idempotente de SQLite). Ver [[iva-html-satgo]].
- **(histórico) Comercializar IVA.HTML — idea original (2026-10-06):** dejar de usar IVA sólo interno y
  **venderlo**. (a) **Pantalla emergente (modal) de captura de datos** al primer uso: el usuario **graba sus datos**
  (nombre, RFC, correo, teléfono, empresa) antes de poder consultar — sirve de registro/CRM ligero y de aviso de
  privacidad (LFPDPPP). (b) **Monetización:** vender **consultas** (cada descarga/cálculo de IVA del mes = 1 consulta;
  prepago por paquetes o por RFC/mes, con contador y candado antes de descargar) y **exportaciones a Excel** (el detalle
  de CFDI + IVA cobrado/pagado por tipo I-PUE / I-PPD / P / E; gratis ver resumen, se cobra exportar). (c) **Técnico
  (IVA = Node/Express + SQLite):** tablas `clientes`/`leads` + `uso` + `creditos`; middleware que descuenta crédito al
  completar descarga/export; export con `exceljs`; modal en el front que no deja avanzar sin grabar datos. Pago v1 =
  control manual de créditos (pasarela Stripe/MercadoPago/CoDi después). El **CFDI del servicio lo emite NEXO** (liga
  natural). Plan detallado en `IVA.HTML/COMERCIALIZACION_IVA.md`. Ver [[iva-html-satgo]].

## 🔵 Por probar en vivo (requieren e.firma + plan de SatGo)

- **Aguinaldo:** validar un recibo timbrado en PRUEBAS (TipoNomina E, percepción 002, exento/gravado) y decidir si la
  exención del Art. 93-XIV va en **SMG** (como hoy) o en **UMA** (criterio del SAT).
- **Puente IVA→NEXO:** que un autoregistro nuevo aparezca en «Solicitudes en prueba» y que «Facturar (elegir emisora)»
  timbre el CFDI del servicio IVA (CFDI REAL si la emisora está en PRODUCCIÓN).
- **Despachos:** confirmar que CESSMART y Mi Tienda quedaron en el único grupo GRUPO HCGM tras la migración 2026-10-29d.


- **Descarga por SatGo** (bloqueada por el plan, ver arriba).
- **Buzón de notificaciones** (`comunicadosfiel`/`notificacionesfiel`): puede estar **gated por el mismo plan**; si lo
  está, el buzón se verá vacío (no rompe). Se confirma al tener el plan.
- **IVA.HTML por SatGo** (al desplegar).

## ✅ Terminado recientemente (resumen; detalle en BITACORA)

**2026-12-05 — Cotizaciones, aviso de fechas, permiso de almacén y combos buscables.** (1) **Cotizaciones**: módulo
nuevo entre Facturas y Autofacturación (30 renglones, descuento por línea, tope de 50 abiertas, «Convertir en
factura» que nace en BORRADOR); falta correr su migración en Render. (2) **El cierre avisa cuando la póliza y su
CFDI caen en meses distintos** (Cierre del ejercicio + Periodos); es aviso, no corrección, y deja cerrar igual.
Fuera cobros y pagos, sólo comprobantes I y E. Ver ERRORES #66. (3) **Dar de alta almacenes** pasó de ser rol
(ADMIN) a **permiso fino** `warehouse:manage`, que aparece solo como casilla en Usuarios; borrar sigue siendo de
admin. Ver ERRORES #64. (4) **Cliente, proveedor y producto se buscan escribiendo** en 12 pantallas (factura,
cotización, nota de crédito, cobros, cobranza, POS, órdenes de compra, tesorería, remesas, conciliación, kárdex,
reportes): reusa `ComboBuscable` y devuelve el **registro**, no su texto. Ver ERRORES #67. Detalle en BITACORA.

**2026-11-03 — Lote contable + factura global + horas extra.** (1) **Factura global al público en general**: el nodo
`InformacionGlobal` ya sale (RFC XAXX010101000, tipo I) con periodo capturable; POS = Diario. (2) **Cuentas
duplicadas**: pestaña Catálogo → «Cuentas duplicadas» detecta por código normalizado y **fusiona** (sin doblar la
apertura). (3) **Reiniciar contabilidad** (Súper Admin, conserva XML) para re-importar limpio. (4) **Reconstruir
cartera de cobranza** desde XML (PPD − complementos de pago). (5) **Balance** sin duplicar el capital + aviso de
facturas sin clasificar al reconstruir + selector de cuenta en portal (no se recorta). (6) **Dashboard**: resumen del
despacho sólo en la cabecera (GRUPO HCGM). (7) **PDF** «Horas extra 2026 vs 2027». Detalle en BITACORA.

**2026-10-14 — SatGo por e.firma + cierre por agrupador.** (1) **Información fiscal** y **Declaraciones** ya NO piden
CIEC: usan la **e.firma** (FIEL: `informacionfiscalfiel`/`decfiel`), con CIEC solo de respaldo; el buzón ya usaba
e.firma. (2) **Cierre anual** reconoce las cuentas de resultados también por **agrupador SAT** (4/5/6/7), no solo por
`tipo` — arregla el «no muestra datos del cierre anual» en catálogos importados con el tipo mal clasificado (p. ej.
SAJ10120859A). Backend-only, sin migración. Detalle en BITACORA.

**2026-10-14 — Importar respaldo: migración desde Contalink (CTLK).** Dos opciones nuevas en Contabilidad →
«Importar respaldo»: **cargar catálogo de CTLK** y **subir pólizas de CTLK** (Excel). Lee la estructura real de
Contalink (catálogo `Num/Nombre/Padre/Agrupador`; libro diario por bloques con CFDI asociados), conserva los números
de cuenta tal cual, reconstruye la historia sin pérdida y liga los CFDI (tabla `journal_entry_cfdi`). Idempotente
(catálogo por código; pólizas por hash). Validado con archivos reales: 675 cuentas / 3 824 pólizas (todas cuadran) /
0 cuentas faltantes. **Para usarse en una empresa NUEVA/vacía; el catálogo va antes que las pólizas.** Migración
`2026-10-14b_journal_entry_cfdi`. Detalle en BITACORA.

**2026-10-14 — Súper Admin «Emisor de facturas».** Pantalla nueva (`/admin/emisores`, NavItem en el sidebar) con 3
pestañas: **Emisoras** (marca varias empresas como emisoras del cobro + estrella de predeterminada, sobre el
`es_emisor_cobro` que ya existía), **Correo (SMTP)** por emisora (reusa el mailer, con envío de prueba) y **Depósito**
(banco/titular/CLABE/cuenta/referencia). `issue-invoice` ya resuelve la emisora por BD (predeterminada → cualquiera) con
`PLATFORM_COMPANY_RFC` sólo de respaldo. Migración `2026-10-14_emisores_deposito` (agrega `emisor_predeterminado` +
`deposito_*`; deja GHC como predeterminada por defecto). `tsc` verde. **Front ⇒ ZIP**; el push aplica la migración.

**2026-10-14 — IVA.HTML comercialización: CRM + créditos prepago.** Registro con CRM + consentimiento LFPDPPP
(`aviso-privacidad.html`), créditos prepago (`creditos_mov`/`uso`/`pagos`, 1 crédito = 1 consulta, el admin acredita
paquetes), export de leads a CSV. Validado con rollback. **IVA no es git → desplegar aparte** (ver arriba). Detalle en
BITACORA y `IVA.HTML/COMERCIALIZACION_IVA.md`.

**2026-10-13 — "Pago de compras" (antes PPD/PUE): cancela el pasivo de PUE y PPD, con guarda anti-doble.** La pestaña
de Pólizas se **renombró «Pago de compras»** + color **teal**; el pago manual (doble clic → elegir banco) ahora **cancela
el pasivo** también de las **PPD sin complemento REP** (antes sólo PUE). Asiento: *Cargo proveedor + Cargo 118.01 IVA
acred. pagado / Abono 102 banco + Abono 119.01 IVA por acreditar*. Guarda **REP↔factura** (`docsRelacionadosDeXml` +
`pagadaPorComplemento`) en las dos direcciones para no cancelar dos veces el mismo pasivo (manual↔complemento). `tsc`
verde, sin migración. **Front tocado ⇒ regenerar ZIP `build:hosting`.** Ver [[contabilidad-motor-polizas]].

**2026-10-13 — Lote del día (detalle en BITACORA/PLAN_TRABAJO_2026-10-13).** (1) **Validación de CFDI** como submenú de
Contabilidad→Reportes (entre SAT y Cédulas). (2) **Plan de negocios** PDF (punto 7). (3) **PLD**: botón para limpiar al
Representante de Cumplimiento. (4) **Conciliación bancaria**: modos por tipo (Nómina/Ingreso/Proveedor/Cliente), con
**autofiltro** (depósito→emitidas por cobrar; retiro→recibidas por pagar) para no dejar facturas volando. (5) **Reportes
NIF/Estados Financieros**: autoactualizan desde pólizas al entrar, con aviso de espera. (6) **CIF y 32-D por e.firma**
(`csffiel`/`ocfiel`, PDF) y **autodescarga al dar de alta** una empresa. (7) Puntos 1-7 del plan (alta de empresa, módulos
por usuario, reseteo de claves, precios, orden de usuarios, empresas bajo RFC).

**2026-10-07 — Cumplimiento fiscal consolidado en el Panel fiscal; hub ELIMINADO.** Todo el cumplimiento vive ahora en
el **Panel fiscal**: opiniones (32-D/CIF/IMSS/INFONAVIT) y las consultas (**Notificaciones**, **Declaraciones**,
**Información fiscal**, **Validar CFDI**) abren en **ventanas emergentes** (modal con botón «Salir»); el Panel tiene su
botón «Salir» (→ Dashboard). Los paneles se extrajeron a `CumplimientoPaneles.tsx`; se **borró** `ServiciosSat.tsx`, se
quitó la entrada del **menú** y las rutas viejas redirigen al Panel. Refresco automático de opiniones a **lunes 01:50**.
Ver [[panel-fiscal]].

**2026-10-07 — Panel fiscal (expediente de cumplimiento de un vistazo).** Nueva pantalla
`contabilidad/panel-fiscal` (`PanelFiscal.tsx`): encabezado **claro** con «Panel fiscal» + tarjeta de empresa, y
tablero **oscuro** (paleta NEXO del doc de diseño) con **DOCUMENTOS PERMANENTES** (32-D/Opinión SAT, CIF, Opinión IMSS,
Opinión INFONAVIT: estado vigente + fecha + condición de actualización) y **DOCUMENTOS ANUALES / HISTÓRICO** (ejercicio
seleccionable con Declaraciones/Notificaciones/Información fiscal: conteo + estado + última act.). Reusa los endpoints y
cachés del hub (no duplica motores); cada tarjeta/fila entra al hub en su pestaña (`servicios-sat?tab=`). Entrada desde
**«Tu empresa» en el Dashboard** (botón, gated contabilidad) y desde el menú. **INFONAVIT** ahora tiene su
**«Configurar»** en el hub (antes oculto) — queda lista mientras se explora su obtención automática. `tsc` + `vite build`
en verde. Ver [[panel-fiscal]] y [[satgo-integracion]].

**2026-10-06 — PLD: expediente único completo + borrador del Aviso (XML).** (a) El expediente captura todos los campos
del **Anexo 3 (PF) / Anexo 2 (PM)** por catálogo (identificación, domicilio, documento de identidad, representante),
uno o varios **Beneficiarios Controladores** estructurados, y calcula la **completitud automática** (requeridos +
documentos en resguardo). Catálogo = fuente única (`CATALOGO_EXPEDIENTE`, `GET /pld/campos-expediente`); `completo` se
deriva en el backend. (b) Nueva pestaña **«Aviso»**: genera el **borrador del Aviso en XML** (`pld-aviso.service`,
`GET /pld/aviso.xml`) con el contenido que marca el **Art. 24** (sujeto obligado · cliente/beneficiario · operación) y
la **estructura general del SPPLD**, desde config + facturas del mes + expediente. Es borrador: se valida/ajusta contra
el formato oficial del DOF por actividad en el Portal. Ver [[pld-lfpiorpi]].

**2026-10-06 — NEXO publicado en hcgm.com.mx/erp.** Se reemplazó la vieja app de GDM Facturación en `/erp/` por NEXO:
`npm run build:hosting` (frontend estático con base `/erp/` → `gdm-almacen-backend`) subido a `public_html/erp`. Se
corrigió el **CORS** del backend (`CORS_ORIGIN` += `hcgm.com.mx,www.hcgm.com.mx`, también en `render.yaml`) y se creó/
reseteó el **super admin** con `scripts/admin-total.js` (SUPER_ADMIN + ADMIN_ALL + acceso a las 5 empresas). Login OK.
Flujo de cambios en `docs/DESPLIEGUE_HCGM_ERP.md`. Ver [[despliegue-dev-produccion]].

**2026-10-06 — POS Fase 0+1 + cédulas de activo fijo.** (a) POS: alta/edición de producto captura **código de barras**,
búsqueda lo incluye, y el POS ya **escanea** con lector USB (Fase 1: `GET /pos/scan`, listener global, destello+bip).
(b) Activo fijo: la cédula trae la **ClaveProdServ (código + descripción SAT)** y **dónde cae en el algoritmo** (rubro
+ fundamento LISR), **columna «% avance»** con barra y **panel de monitoreo** (en curso · por agotarse · totalmente
depreciados · pendiente), y **descarga Excel y PDF** de ambas cédulas. Se regeneró el PDF de referencia
`CODIGOS_DEPRECIACION_SAT.pdf` (desde `depreciacion.data.ts`, con sección de ClaveProdServ). Ver
[[activo-fijo-depreciacion]] y [[pos-codigo-barras-impresora]].

**2026-10-06 — Tablas del ISR por mes y por periodo (consulta).** En Nómina → Parámetros, bajo la tarifa mensual, se
agregó una tarjeta con las **12 tablas acumuladas por mes** (pagos provisionales), la **anual** y las de cada
**periodicidad** (diaria/semanal/decenal/quincenal/mensual/bimestral). Son de consulta —el motor sigue reteniendo con
`nomina_tarifa_isr` (MENSUAL, cotejada DOF)—. Las tablas viven versionadas por año en
`backend/src/modules/nomina/tablas-isr.data.ts` (fuente Anexo 8 RMF 2026; enero=mensual, febrero=bimestral,
diciembre=anual) y se sirven de sólo lectura en `GET /nomina/tablas-isr/:anio`. Agregar un año = agregar un objeto.
Las 19 tablas 2026 pasaron validación de escalera + continuidad de cuota + igualdades. Ver [[indicadores-fiscales]].

**2026-11-26 — NEXO alimenta al SUA (altas, movimientos y créditos).** Motor y servicio para generar los `.txt`
que el SUA **importa**: `Aseg.txt` (168) y `Afil.txt` (80) para las **altas**, `Movt.txt` (49) para **bajas (02),
modificación de salario (07) y reingresos (08)**, y `Cred.txt` (52) para los **créditos INFONAVIT** (15 inicio,
16 suspensión, 17 reinicio, 19 modificación de valor). Los cuatro layouts se verificaron **contra la base real del
SUA 3.7.1** (`C:\Cobranza\SUA\SUA.MDB`) cotejando sus propios exportados; los créditos cuadraron 21 de 21. El sexo
y la entidad de nacimiento se deducen del CURP contra el catálogo `Estados` del propio SUA. Rutas
`GET /nomina/sua/candidatos` y `POST /nomina/sua/{altas,movimientos,creditos,validar}`; 24 pruebas verdes. Mapeo en
`docs/NEXO_A_SUA.md`.

**2026-11-26b — Bitácora de lotes del SUA.** Cada generación queda apuntada en `nomina_sua_lotes` +
`nomina_sua_lote_renglones` con la **foto** de lo enviado (NSS, fecha, importe como se mandaron). El SUA no devuelve
acuse —deja sus rechazos en los `ErrImp*.txt`—, así que el lote se cierra con un **resultado** que captura quien
importó: PENDIENTE / IMPORTADO / **CON_ERRORES** (con el `ErrImp` pegado). Un lote CON_ERRORES **deja de contar como
enviado** y sus movimientos reaparecen como pendientes. `candidatos` ya marca `enviado`/`enviado_en`, y el generador
avisa antes de repetir un alta, un movimiento con la misma fecha o un crédito anterior al último enviado. Rutas
`GET /nomina/sua/lotes`, `POST /nomina/sua/lotes/:id/resultado`, `GET .../errores`, `DELETE .../:id`. La migración se
probó contra Postgres local (creada y revertida).

**2026-11-26c — Pantalla del SUA.** **Nómina → SUA · Importación** (`/nomina/sua`), junto a IMSS · IDSE, con cuatro
pestañas en el orden del proceso: **Altas · Movimientos · Créditos · Bitácora**. Arranca en el mes en curso y propone
lo que hay en el rango, cada renglón con su estado (listo / lo que le falta / ya se mandó el DD/MM/AAAA). La
modificación de salario se agrega buscando al trabajador. Los `.txt` se guardan con su nombre del SUA y los avisos
salen arriba; la bitácora se cierra con «Entró al SUA» o «Lo rechazó» pegando el `ErrImp*.txt`. Parámetros del SUA en
panel plegado. Verificado: tsc limpio en back y front, 24 pruebas verdes, las migraciones se aplicaron con el runner
real contra Postgres local y los endpoints responden 401 (registrados y con llave). **No se vio la pantalla con
sesión** — hace falta un usuario de dev.

**2026-11-26d — Botón automático del SUA.** Junto al rango, **«Generar todo lo pendiente»**: arma los tres pasos de
un golpe (`POST /nomina/sua/automatico`) con lo completo y no enviado, en el orden altas → movimientos → créditos.
Los créditos van como **inicio de descuento**; los demás tipos siguen a mano. Lo que le falta un dato se **omite y se
nombra** en vez de tumbar la corrida (en el modo a mano sí frena: ahí alguien marcó ese renglón). Si las altas
truenan se detiene todo.

**2026-11-29 — Faltas e incapacidades al SUA, sello en todo Excel, y cédulas exportables.** Tres cosas:

(a) **Faltas (11) e incapacidades (12)** ya salen a `Movt.txt`. Se verificó contra la base del SUA que las últimas
nueve posiciones son **dos campos**: 41-42 los **días** y 43-49 el salario (una incapacidad de 14 días escribe
`140000000`; una modificación de 185.91, `000018591`). Pestaña nueva **3 · Faltas e incapacidades**: las faltas se
traen de la prenómina (deducción 020, capturada en días) con `GET /nomina/sua/faltas-sugeridas`, y las incapacidades
se capturan con su folio. Migración `2026-11-29_sua_folio_incapacidad.sql` (columna `folio` en la bitácora).

(b) **El sello de GDM NEXO en TODO Excel** (`utils/excel-nexo.ts`): logo, leyenda «Reporte emitido por GDM NEXO»,
pie de impresión y el creador del archivo. Se estampa en `aBuffer()`, por donde pasan 14 de los reportes, más los
tres que escriben el libro por su cuenta. **Las plantillas que se vuelven a subir** (productos, empleados, estado de
cuenta) se sellan **sin renglón ni imagen**: una leyenda al final entraría al importador como un registro. Los PDF ya
lo traían desde antes vía `utils/pie-nexo`.

(c) **Las cinco cédulas fiscales exportan a Excel y PDF** (antes sólo IVA tenía Excel):
`GET /accounting/cedulas/:cedula/:anio/(excel|pdf)` y dos botones en la pantalla. Probadas las 10 combinaciones
contra la base local.

**Falta:** (a) confirmar la escala
del descuento **por porcentaje** (no hay ni un caso en la base real: hoy se escribe con 4 decimales y el generador
avisa); (b) incapacidades y ausentismos (`Incap.txt`), fuera de alcance. Ver [[sua-mdb-mapeo]].

Batch de 7 (2026-10-05): notificaciones 6 meses · foto checador→expediente · hub Cumplimiento unificado (IMSS/INFONAVIT
+ punto verde) · rediseño de Pólizas · motor de descarga conmutable a SatGo + Comprobantes unidos · login · logo NEXO.
Antes: PLD v1, IVA→SatGo (motor), vigencias, onboarding/facturación, etc.

## 2026-11-30 (marca de la casa)

- **Los PDF con encabezado propio siguen con la marca al pie.** Ventas, cobranza detallada,
  inventario, remesa de pago y el balance general arman su propio encabezado y no pasan por
  `reporte-pdf.ts`; se les cambió el COLOR (azul marino, negrita y cursiva) pero no la
  POSICIÓN. Para subirles el membrete hay que ver primero qué tienen en la esquina superior
  derecha, y eso necesita generarlos contra una base real.
- **El logo sigue siendo el PNG plateado.** La leyenda ya va en azul marino; el glifo no,
  porque es una imagen. Si se quiere en azul, hay que generar el PNG en ese color.
- **Cotejar qué pestañas le aparecen a cada empresa** ahora que se esconden las que no le
  tocan: revisar una PF 612, una RESICO, una PM 601 y una sin régimen capturado.

## 2026-12-01 (terceros sin rol)

- **Terceros viejos sin ninguna bandera de rol.** La migración `2026-08-20c` creó
  `chk_tercero_con_rol` como `NOT VALID` para no tumbar el despliegue, así que los
  renglones anteriores pudieron quedarse sin rol. Cualquier `UPDATE` que los toque
  (consumir línea de crédito al comprar, cambiarles los días de crédito) revienta con el
  mismo error que la entrada 44. Para ver cuántos hay, en el Web Shell de Render:
  `SELECT company_id, count(*) FROM customers WHERE NOT (es_cliente OR es_proveedor OR es_acreedor OR es_deudor) AND deleted_at IS NULL GROUP BY 1;`
  **No se arreglan en masa:** marcar a todos como clientes mete proveedores en la lista de
  clientes. Hay que verlos y decidir, o dejar que cada módulo les ponga el rol que
  corresponde cuando los use (como ya hace el import de CFDI).

## 2026-12-01 (cobro de servicios)

- **Cancelar un complemento de pago no baja lo cobrado** en Facturación mensual. La copia
  del cargo (`cobrado_mxn`) se queda como estaba y la regla «entre la copia y los pagos,
  el mayor» la respeta. Arreglarlo no es restar: hay que decidir qué pasa con el cargo
  —¿vuelve a PENDIENTE?, ¿se vuelve a suspender al cliente?— y eso es una decisión, no un
  cálculo.
- **Cotejar un renglón real** después del deploy: que la factura ya pagada muestre
  «Cobrado … · fecha» y su «Complemento P-…», y que el botón de registrar cobro desaparezca.

## 2026-12-01 (IVA del cobro)

- **Pólizas de cobro ya generadas con el IVA invertido.** El sentido quedó corregido
  (entrada 46), pero lo ya asentado sigue como estaba: una póliza asentada se reversa, no se
  edita. La consulta para encontrarlas está en esa misma entrada. Si salen pocas, se
  reversan y se vuelven a generar; si salen muchas, conviene un botón que lo haga en bloque
  —y eso hay que decidirlo, no improvisarlo sobre libros ya cerrados.
- **Cotejar un cobro PPD real** después del deploy: que su póliza traiga cargo al 209 y
  abono al 208 por el IVA, y que la de una venta PUE **no** traiga líneas de IVA en el cobro.

## 2026-12-02 (máscara del catálogo)

- **Fijar la máscara de cada empresa a la de SU catálogo.** Hay al menos una con cuentas de
  9 dígitos (`1-10-25-2192`) y sin máscara fijada, así que NEXO usa la de omisión, de 8. La
  consulta para ver el largo real de los códigos por empresa está en la entrada 50 de
  `docs/ERRORES_Y_SOLUCIONES.md`.
- **Revisar las cuentas que NEXO creó con la máscara equivocada.** Si el catálogo es de 9
  dígitos, las que se dieron de alta con 8 —el mayor `21005000` y lo que cuelgue de él—
  quedaron cortas. Hay que verlas antes de que acumulen movimientos.
- **El agrupador del mayor de PROVEEDORES es 206 (Anticipo de clientes)**; proveedores es
  **201**. Con 206, el motor no encuentra ese control y lo que cuelgue hereda el agrupador
  equivocado, que es el que se reporta en la Contabilidad Electrónica.

## 2026-12-02 (agrupadores del catálogo migrado)

- **Rellenar los agrupadores SAT que faltan.** Sin agrupador, una cuenta con saldo
  no entra en el balance, el estado de resultados ni los NIF —aunque la balanza la
  muestre—. La balanza ya lo avisa en ámbar y la columna «SAT» dice «falta». Se
  rellenan en Contabilidad → Catálogo de cuentas con **«Proponer agrupador (SAT)»**,
  que ahora lee también el código de la propia cuenta cuando el catálogo ya viene
  numerado como el Anexo 24 (`401-01` → `401.01`). **Sigue siendo propuesta: hay que
  confirmarla cuenta por cuenta.**
- **Revisar los agrupadores que YA están puestos pero mal.** La propuesta sólo toca
  las cuentas que no tienen ninguno, así que un agrupador equivocado se queda. El
  caso conocido es el mayor de PROVEEDORES con 206 (ver arriba): corregirlo a mano
  en el catálogo, o borrarle el agrupador y volver a proponer.

## 2026-12-02 (IVA de ventas migradas)

- **Rehacer los cobros que no cancelaron el IVA.** Los cobros generados antes del
  arreglo no traen las líneas 209 → 208: hay que **descontabilizar y volver a
  contabilizar** esos cobros para que se generen bien. Los lista
  `node scripts/iva-atorado.js <RFC>` en el Web Shell de Render (no toca nada).
- **Revisar el lado compras con el mismo ojo**: si algún respaldo cargó el IVA
  directo a 118, los pagos ya generados lo duplicaron (118 de más, 119 en
  negativo). El arreglo evita que vuelva a pasar, no corrige lo hecho.

## 2026-12-05 (combos buscables)

- **Si un catálogo pasa de 1000 registros, la búsqueda hay que llevarla al
  servidor.** Hoy `ComboCatalogo` trae hasta 1000 clientes / proveedores /
  productos y filtra en el navegador, que va de sobra para lo que hay. Subir el
  tope no es la solución: lo que toca es `GET /productos?search=` con «debounce»,
  como ya hace el buscador del Punto de venta.
- **Probar con el catálogo real de PROKINESPORT**: que el cliente traído del
  catálogo llene bien el cuadro de la cotización (calle + número, colonia, CP y
  «ciudad, estado») y que al elegir producto queden clave, unidad SAT y precio.

## 2026-12-05 (catálogo web)

- **Probarlo con el catálogo de verdad.** Se comprobó en ejecución contra la
  base local (35 productos, fotos generadas para la prueba): la página pinta,
  el carrito suma, la cotización cae con `origen=WEB` y los diez intentos de
  hacer trampa los rechaza. Falta con **fotos reales y muchos productos**:
  cuánto tarda la rejilla, si la miniatura de 95 px deja reconocer el producto
  y si el buscador alcanza. La **pantalla de adentro** (Productos → Catálogo
  web) NO se pudo ver en ejecución: está detrás del login.
- **Decidir si una solicitud nueva AVISA por correo.** Hoy sólo aparece en
  Facturas → Cotizaciones con la etiqueta «web»; si nadie entra a mirar, el
  prospecto espera. Mandar correo es fácil (el módulo ya existe), pero **a quién
  y con qué texto** es decisión del usuario, y mandar correos sin pedirlo no se
  hace solo.
- **El IVA de la cotización es UNO para todo el documento** (`cotizaciones.iva_tasa`,
  16 %). Es de antes del catálogo, pero ahí se nota más: si el catálogo mezcla
  productos **exentos o a tasa 0**, el total que el visitante ve y el de la
  cotización se separan. Arreglarlo es tasa por renglón en `cotizacion_lineas`.
- **No hay forma de esconder UN producto** del catálogo sin desactivarlo o
  quitarle el precio. Se hizo así a propósito —una tercera lista que mantener es
  la primera que se queda vieja—, pero si hace falta, es una columna.
- **El freno es de 30 solicitudes por empresa y por hora.** Para lo que hay, de
  sobra; si alguna empresa reparte el enlace en masa, hay que subirlo (una
  constante en `catalogo-web.service.ts`).
- **(HECHO 05/12)** ~~El aviso del envío se pintaba detrás del panel~~, y por
  eso parecía que «Enviar mi solicitud» no hacía nada. Arreglado y visto en
  ejecución; el motor nunca estuvo roto (se comprobó en vivo: devolvió COT-1).
  Ver `ERRORES_Y_SOLUCIONES.md` #71.
- **Borrar la cotización de prueba `COT-1`** («PRUEBA CLAUDE 05/12») que quedó
  en producción al comprobar el flujo en el sitio en vivo. Se borra con el
  **icono de bote** nuevo del renglón, en Facturas → Cotizaciones.
- **La dirección pública sale de `CATALOGO_PUBLIC_URL`** y, si no está, de
  `STOREFRONT_PUBLIC_URL`, y si tampoco, de `https://hcgm.com.mx/erp`. Si el
  hosting cambia, hay que ponerla en Render; el enlace que muestra la pantalla
  sale de ahí.
- **Las dos casillas nuevas no se probaron con un USER de verdad.** Se fijaron
  con 19 pruebas estructurales (que la llave esté puesta en cada ruta que
  escribe, y en ninguna que lee) y con `tsc`, pero **no se entró a la aplicación
  con una cuenta sin la capacidad** para ver la pantalla en sólo lectura: eso
  está detrás del login. Lo que hay que mirar en vivo: que un USER sin
  `producto:manage` siga **viendo** el catálogo y pueda exportar la plantilla,
  y que con la casilla puesta los botones reaparezcan al recargar: las
  capacidades **se piden al servidor** (`getMisCapacidades`) y se guardan cinco
  minutos, así que no hace falta volver a entrar, pero tampoco aparecen al
  instante.
- **Al convertir en factura una solicitud de un PROSPECTO hay que ir a darlo de
  alta a Clientes y volver.** El modal de «Convertir en factura» pide elegir el
  cliente —el CFDI necesita RFC, régimen y código postal, y eso no se toma de lo
  que teclee un desconocido— y para una cotización marcada «cliente nuevo» el
  combo sale vacío. Funciona, pero son dos pantallas. Si estorba, el atajo es un
  botón «Dar de alta este cliente» que abra el alta **ya llena** con el nombre,
  RFC, correo, teléfono y domicilio que vinieron en la solicitud, para que sólo
  se confirme el régimen fiscal.
- **No hay capa para QUITAR una capacidad a un grupo.** Los módulos sí la
  tienen (`users.denied_modules`); las capacidades sólo suman. Si alguna vez
  hace falta un vendedor de VENTAS que **no** pueda prender el catálogo, hay que
  sacarlo del grupo o añadir esa capa.

## 2026-12-05 (cotizaciones)

- **(HECHO 05/12)** ~~El Excel de la cotización no se ha abierto en Excel de
  verdad.~~ Se abrió con Excel y se comparó en imagen contra «COTIZACIÓN
  2688.xlsx»: ahora lleva la retícula, las bandas, el recuadro y el logotipo
  del formato de la casa. Falta **imprimirlo**: el original trae márgenes en 0
  y el nuestro 0.3", y eso sólo se ve en papel.
- **El descuento del Excel va en PESOS, no en por ciento.** En la hoja de la
  casa la columna «Descuento» es un `0%`; en NEXO el descuento del renglón es
  un importe. Si se quiere la columna en por ciento hay que cambiar la CAPTURA
  —y entonces también el PDF y la factura—, no sólo la hoja.
- **El Excel usa UNA tasa de IVA**, la de la cotización, igual que el PDF y que
  la pantalla. Con productos exentos o a tasa 0 la fórmula del IVA quedaría de
  más: es el mismo pendiente de `cotizaciones.iva_tasa`, ahora también en la
  hoja.
- **La ficha del cliente no se vio en ejecución** (está detrás del login): se
  fijó con pruebas estructurales. Lo que hay que mirar en vivo es el camino
  completo del prospecto — icono de persona → «Dar de alta este cliente» → que
  el alta de Clientes abra **llena** y que al guardar el cliente quede ligado.
  Ojo: hoy el alta nueva **no se liga sola** a la cotización; hay que abrirla y
  elegir al cliente en «Convertir en factura».
- **Probar con la 2688 real.** La migración ya la corrió Render al desplegar
  (`arranque-produccion.js` la aplica antes de levantar el servicio). Capturar en
  PROKINESPORT la cotización que hoy se hace en Excel y **comparar el PDF contra
  la hoja**: anchos de columna, el pie y los colores. Lo que esté torcido se
  ajusta en `cotizacion-pdf.service.ts`.
- **Probar «Convertir en factura» de punta a punta**: que la factura nazca en
  BORRADOR, que el **descuento del renglón** quede como precio unitario bajado
  (base e IVA sobre la cifra con descuento) y que los renglones no elegidos
  desaparezcan de la cotización.
- **Confirmar el tope de 50** con una empresa que ya traiga cotizaciones
  abiertas: debe **avisar y no crear**, nunca borrar sola.
- **Pendiente de decidir**: si la cotización debe poder **mandarse por correo**
  como ya se manda la factura (misma plantilla y el bloque de depósito
  opcional), y si conviene una columna de **estado** más fina que
  ABIERTA/FACTURADA/CANCELADA (p. ej. «enviada»).

## 2026-12-02 (fechas) — HECHO el 05/12

- **(HECHO 2026-12-05, commit `2a8a990`)** ~~Avisar cuando la póliza y su CFDI caen
  en MESES distintos.~~ Sale en el panel de **Cierre del ejercicio**, arriba del
  cuadro de confirmación y en **Periodos** al congelar el mes. Es un aviso, no una
  corrección. Fuera cobros y pagos (ahí el otro mes es lo normal) y sólo
  comprobantes I y E. Ver ERRORES #66. El ejemplo
  real: la factura global de octubre de **LOGJ9010071V0** (`EWNZYE-I-14`, UUID
  `CD75A389-14D5-5BA9-81E0-F2290D43F88C`) está devengada el **31/10/2026** y su
  CFDI es del **03/11/2026**; el cobro, del 03/11. La venta vino del respaldo
  (`ventas_migrado`), así que NEXO respeta su fecha —correcto— pero el ingreso y
  su IVA quedan declarados en noviembre y asentados en octubre.
  Quedó en el **cierre** (los tres momentos en que alguien cierra), no en el modal
  del asiento: el descuadre es del MES, y el mes se revisa al cerrarlo.
  **Sigue abierto, si alguna vez hace falta:** llevarlo también a la pantalla de
  validación (`/contabilidad/validacion`). No se hizo porque el cierre ya es el
  cuello de botella por donde pasa el mes.

- **Ya hecho hoy, para contexto** (ERRORES #55, commit `2b35a21`): las fechas
  fiscales se veían **un día antes** porque el servidor corre en UTC y la
  pantalla las convertía a la zona del navegador. Si mañana algo de fechas se ve
  raro, primero confirmar que el despliegue ya trae ese commit.

---

## Tesorería: estados de cuenta (2026-12-07)

- **(HECHO 29/12/2026)** columna `bancos_movimientos.duda` (+ `duda_volteado`, quién y
  cuándo), se guarda al subir el estado; Contabilidad → Conciliación enseña arriba el
  recuadro ámbar «N movimiento(s) con el lado en duda» con *Está bien* / *Voltear*. Voltear
  recalcula el saldo del estado y dice si sigue cuadrando; no deja voltear lo ya
  contabilizado. Cada decisión queda en `bancos_conciliacion_historial`.
- ~~**Poner el lado a mano cuando el saldo no decide.**~~ El lector de BBVA OPER/LIQ
  marca `duda: true` en los movimientos cuyo lado (cargo o abono) el PDF no
  imprime y el saldo del grupo no alcanza a deducir. Ese `duda` **se pierde al
  guardar**: `bancos_movimientos` no tiene la columna y no hay pantalla para
  cambiar el lado de un movimiento. Hoy lo único que llega es la `advertencia`
  del renglón, que sí se guarda y sí se ve.
  *Qué falta:* columna `duda BOOLEAN` en `bancos_movimientos`, resaltarlos en la
  lista y un botón para voltear el lado (con su aviso de que el saldo deja de
  cuadrar si se voltea mal).
  *Por qué no urge:* contra siete estados reales —1,663 movimientos, uno de 52
  hojas— quedaron **cero** en duda. El caso existe pero no se ha presentado.

- **Santander: un movimiento con año 2020 en un estado de julio de 2023.** El
  archivo `Estado de cuenta julio 2023.pdf` (Santander, 255 movimientos) cuadra
  contra el saldo final, pero el último movimiento sale fechado **31/07/2020**.
  Es del lector genérico, no del de BBVA, y es anterior a este trabajo. Hay que
  ver qué renglón del PDF trae ese año y si es el documento o la lectura.

- ~~**BBVA: el aviso de «importes pegados» sale siempre.**~~ **HECHO
  (07/12/2026).** Se calla cuando el documento lo atiende el lector de BBVA
  OPER/LIQ, que verifica el saldo final y los totales declarados por su cuenta.

- **El separador de importes puede cortar donde no es, y ya no hay vuelta
  atrás.** `separarImportesPegados` corre en el despachador, **antes** que
  cualquier lector, y su corte es definitivo. En
  `OneDrive/1.-JOMARSA/5.-ImssPagos/2021/08 Agosto/Estado de Cuenta de cheques 2021.pdf`
  parte `IMSS/INF/AFORE VIA ELECT.504.69` como `…ELECT.50` + `4.69`, cuando lo
  que corresponde es `…ELECT.` + `504.69`. El estado sale 500.00 abajo (cargos
  162,352.46 contra 162,852.46 que declara el resumen) y deja 4 movimientos en
  duda del 17/08/2021.
  *Lo irónico:* el lector de BBVA tiene justo para esto su enumeración de
  variantes —la que resolvió `FARM GUAD 1259` + `67.00` dejando que el saldo
  eligiera—, pero no puede usarla porque el corte le llega hecho desde arriba.
  *Qué falta:* que el lector de BBVA trabaje sobre el texto SIN separar, o que
  el separador marque los cortes dudosos para que el saldo los revise. Tocar el
  separador afecta a todos los bancos, así que hay que medirlo antes.
  *Es anterior a este trabajo:* el mismo archivo da exactamente lo mismo con el
  código de antes del pliegue.

---

## Descuento por renglón (09/12/2026) — lo que falta

Lo que quedó funcionando está en `BITACORA.md`. Aquí sólo lo pendiente.

**1. La cotización todavía baja el precio unitario.** Al convertir una
cotización en factura, `cotizacion_lineas.descuento_pct` se expresa **bajando
el precio unitario** del renglón, porque cuando se escribió eso la factura no
tenía dónde poner un descuento. Ya lo tiene. Mientras no se cambie, una
cotización con descuento produce una factura que dice que el producto se
vendió más barato, en vez de decir que se vendió a su precio con un descuento:
el papel no coincide con lo pactado y el renglón no se puede auditar.
**Es un cambio chico y vale la pena**: mapear `descuento_pct` a
`discountPct` y dejar el unitario en paz. No se hizo hoy para no mezclarlo con
el alta del descuento en la factura.

**2. Facturas viejas, intactas.** Las que ya existen quedan con
`discount = 0` en todos sus renglones, que es exactamente lo que valían. Las
timbradas no se tocan nunca. Si alguna tenía un `invoices.discount` capturado
a mano, **ese importe sigue ahí** pero ya no cuadra contra la suma de los
renglones; al editar esa factura se recalcula y el total cambia. Son pocas o
ninguna, pero conviene saberlo antes de abrir una vieja.

**3. Cotejar en vivo.** Emitir una factura real con descuento y **timbrarla
contra el PAC de pruebas**: aquí se verificó el XML completo y los cinco
formatos de PDF contra la base de desarrollo, pero el PAC no ha visto un
`Descuento` de NEXO todavía. Es lo único que falta para darlo por cerrado.

**4. Otros PDF con el mismo menos mal impreso (error #118).** La prueba nueva
`pdf-glifos.test.ts` cubre los seis formatos de factura. **Fuera de ahí quedan
dos archivos con el mismo defecto latente**, que no se tocaron por no
ensanchar el cambio:

* `modules/reports/receivables-pdf.service.ts` (renglones ~179 y ~184) — los
  abonos y las notas de crédito de la cobranza se imprimen con `−`.
* `modules/treasury/conciliacion-contable.service.ts` (~1723 y ~1735) — los
  grupos «(−) Cheques en circulación» y «(−) Cargos del banco».

Ambos salen hoy con comilla doble en el papel. Es cambiar el signo por `-`
ASCII y, de paso, ampliar la prueba a esos archivos.


---

## Constancia del INFONAVIT — lo que quedó abierto (09/12/2026)

Lo hecho está en `BITACORA.md` (entrada del 09/12). Falta:

1. **Probarla contra el portal de verdad.** Aquí no se pudo: la llamada necesita
   la API key de SatGo, que es de producción. En cuanto una empresa capture sus
   credenciales, el primer «Descargar» es la prueba. Si el portal contesta algo
   que el adaptador no esperaba, el mensaje sale tal cual en la pantalla —
   cópialo y se ajusta `esBloqueoDelPortal`.

2. **Medir cuánto ahorra reutilizar la sesión.** Se guarda el `X-RequestId` en
   `extra.requestId` apostando a que baja de ~60 s a unos pocos. Está sin medir:
   si no sirve, es una línea menos.

3. **`pdf-parse` sigue en el proyecto.** Ya no lo usa el cumplimiento, pero sí
   otros módulos (prefactura de proveedores extranjeros, extractor de estados de
   cuenta). Si alguno de ésos falla «a veces», es esto: cámbialo por
   `textoDePdf` de `modules/compliance/texto-pdf.ts`. Ver ERRORES #119.

4. **Vigencia de 30 días sin avisar.** La constancia dice hasta cuándo vale y
   NEXO la guarda, pero nadie avisa cuando está por vencer. Las vigencias de
   CSD/e.firma sí avisan (30/15 días, bloqueo a 5): convendría colgar ésta del
   mismo mecanismo.

5. **El reintento por 401 quedó sólo en la ruta del INFONAVIT.**
   `consultarPdf`, `consultarPdfFiel` y `postFiel` —las del SAT, el IMSS y la
   CSF— tienen la misma exposición: si SatGo invalida el JWT antes de su `exp`,
   la descarga se cae con «código 401» y hay que volver a dar clic. No se
   tocaron porque no se pueden ejercitar sin la API key de producción y hoy
   funcionan. Cuando haya con qué probarlas, sacar un helper compartido.

6. **El timeout quedó en 2.5 min; el cliente Java de SatGo usa 4.** A propósito:
   esto es un clic en el navegador, no una terminal. Si la primera descarga real
   se corta, súbelo — y ojo, puede que el que corte sea **Render** antes que
   NEXO, en cuyo caso subir el nuestro no arregla nada y hay que mirar del lado
   del hosting.

---

**4. El normalizador del catalogo: decidir la Etapa 2.** La auditoria esta en
`docs/NORMALIZADOR_CATALOGO_AUDITORIA.md`. Lo que hace falta DECIDIR antes de
programar:

- **La pregunta urgente, primero.** Para cada empresa en PRODUCCION: deducir la
  mascara real de su catalogo y compararla con la configurada. En local las dos
  empresas estaban SIN configurar y usan punto; si en produccion pasa igual,
  hay que mirarlo antes que cualquier otra cosa del motor.
- **R-1, el riesgo del mes cerrado.** Hoy, reasignar partidas en un mes CERRADO
  mueve las partidas y NO reconstruye el saldo, en silencio. Conviene taparlo
  **antes** de que exista un normalizador en lote, no despues. Es un arreglo
  chico y vive en `cambio-cuenta.service`.
- **Que NO se va a hacer, y esta bien:** no integrar al flujo de carga, no
  fusionar los motores de duplicidad. Los dos los pide el propio documento.

## 📌 Para mañana (15/12/2026)

**1. Ver las tres pantallas nuevas con datos de verdad.** Ninguna se pudo
ejercitar en pantalla: para entrar hacia falta una sesion y no se quiso adivinar
contrasenas. Las tres compilan y su logica esta probada, pero **nadie las ha
visto funcionando**:

- **Super admin → Timbres.** Lo que importa comprobar es que el PAC conteste:
  si no contesta, la pantalla debe DECIRLO y no mostrar un saldo. La aritmetica
  si esta probada (15 pruebas).
- **Panel fiscal → Notificaciones, ahora en tres.** Hay que ver con un buzon
  real si el clasificador acierta: cuantos requerimientos quedaron bien y si
  alguno se fue a Notificaciones de mas (que es el error preferido: avisa de
  menos, nunca de mas). **Si algun acto real quedo mal clasificado, el texto
  exacto sirve para ajustar el reconocedor.**
- **Contabilidad → Antiduplicados.** Con una empresa que tenga historia, la
  pestana «Ya asentados» dira si hay duplicados viejos. Ojo: una factura y su
  nota de credito pueden aparecer ahi y ser legitimas.

**2. El motor antiduplicados, en caliente.** Lo que falta probar con datos
reales es el caso que mas importa: **contabilizar el pago de una PPD cuya
factura ya tiene poliza**. Debe pasar sin estorbo. Esta probado en pruebas y en
SQL contra la base local, pero no en la operacion.

**3. Reimportar un respaldo a proposito.** Importar dos veces el MISMO respaldo
de CONTPAQi o Contalink es el caso para el que se hizo el motor. Deberia frenar
en seco y dejar la bitacora llena. **Hacerlo sobre una empresa de prueba**, no
sobre una real.

---

## Para mañana (11/12/2026) — por dónde empezar

Lo del 10/12 está **commiteado pero NO empujado** (ver el punto 2 de arriba).
En orden de lo que más cuesta si se deja:

**1. Correr el script de la cuenta de demostración en Render.** Es lo único de
hoy que no se puede probar aquí, porque la cuenta modelo `Cesar@prokinsport.com`
sólo existe en producción. En el **Web Shell de Render**, después de desplegar. Ojo: el shell abre ya
dentro de `backend/`, así que la ruta va SIN ese prefijo (ERRORES #128):

    node scripts/crear-usuario-demo.js

Imprime la contraseña provisional **una sola vez, en tu consola**. Cópiala de
ahí; no queda guardada en ningún lado ni yo la veo. Entra con ella a
`demofac@demo.com` y comprueba que **sí se ven los módulos** (si sale «Activa tu
empresa», el catalogo no se sembró: el script lo dice en su salida).

Todo lo de esta cuenta —variables, límites y qué hacer si algo sale mal—
está en **`docs/CUENTA_DEMOSTRACION.md`**.

**Ojo con la demo:** con RFC XAXX010101000 **no se puede timbrar** —no hay CSD
para ese RFC y el PAC lo rechaza aun en pruebas—. Sirve para enseñar el sistema.
Y la **nómina le queda bloqueada** hasta capturar parámetros patronales y un CSD;
si la presentación incluye nómina, házla con una empresa que ya los tenga.

**2. Estrenar la constancia del INFONAVIT con una empresa real.** Sigue sin
probarse. Panel fiscal → INFONAVIT → Configurar (NRP + correo + contraseña del
portal) y «Descargar». La primera consulta tarda 30–60 s. Si falla, el mensaje
del portal sale tal cual en pantalla: cópialo.

**3. Timbrar una factura CON descuento contra el PAC de pruebas.** El descuento
por renglón ya está en producción y cuadra en el XML y en los cinco formatos de
PDF, pero **el PAC todavía no ha visto un `Descuento` de NEXO**.

**4. Subir el cambio de hcgm.com.mx.** El ZIP lleva dos días sin subir:
`E:\Obsidian\PAGINA A SUBIR\_subir-2026-12-09\hcgm-marino-unico-y-logotipos-20261209.zip`.
El respaldo del sitio vivo está al lado, por si hay que volver atrás.

**5. Las dos comillas dobles que quedan en los PDF.** Mismo defecto que ERRORES
#118, ya localizado: `reports/receivables-pdf.service.ts` (~179, ~184) y
`treasury/conciliacion-contable.service.ts` (~1723, ~1735). Cambiar el signo por
`-` ASCII y ampliar la prueba de glifos a esos dos archivos. Es media hora.

**6. Lo demas de esta lista**, que no tiene fecha: `pdf-parse` en los otros
módulos, el aviso de vigencia de la constancia, el helper del 401, y los dos
pendientes de seguridad de `/companies/:id` (devuelve la fila entera, con
`mail_pass_enc` y la llave del CSD; y el `PUT` no exige ADMIN).

**7. Revisar los activos fijos ya propuestos.** El cambio de criterio (una
clave mapeada a 115 o 601 ya no se propone como activo) **no toca lo que ya
esta registrado**: si a la comercializadora se le dieron de alta impresoras como
activo fijo, siguen ahí con su depreciación. Hay que darlas de baja a mano en
Contabilidad → Activo fijo. Mira primero que la clave esté mapeada a inventario
en Asignación → Compras; si no, se volverán a proponer.

**8. Los combos de mes de la conciliación, con datos reales.** El cambio se
probó con la lógica aislada (meses ordenados, etiqueta «Noviembre/26», el
«hasta» inclusivo) y la pantalla carga sin errores, pero **no se pudo ejercitar
en pantalla**: los dos paneles sólo aparecen con un movimiento de banco
seleccionado y la base local no tiene estados de cuenta cargados. Al conciliar
el próximo estado, mira que los meses que ofrece lleguen tan atrás como tus
facturas pendientes.

### Abierto de lo de hoy

- **«Que se acumulen los recuperados generados por enlace».** Se implementó lo
  que sí estaba claro: la pestaña **acumula todos** los CFDI de nómina
  recuperados de la empresa, vengan del respaldo o de la descarga del SAT, sin
  límite de ejercicio. Si «por enlace» quería decir otra cosa —un enlace público
  para que el trabajador baje el suyo, por ejemplo— **dilo y se hace**.
- **El contador de timbres no se pudo ver con excedente.** `stamp_usage` exige
  una factura o nota de crédito por renglón, así que montar 1,000 timbres de
  prueba no salía a cuenta. La aritmética **sí** está probada
  (`mis-timbres.test.ts`, 8 casos: dentro del tope, justo en el tope, pasado, y
  a quién no se le cobra). Lo que falta ver con ojos es la barra en ámbar/rojo.

## Buzon del SAT: la paginacion no esta probada contra el portal real

`notificacionesfiel` responde paginado, pero el contrato de SatGo **no publica
el parametro para pedir la pagina 2**: solo `requestId` («ID de sesion con el
SAT»). El codigo repite la llamada con ese `requestId` y asume que el portal
avanza. Esta probado contra un proveedor simulado, no contra el SAT.

**Como se sabra.** Si no avanza, la guardia lo detecta y el cron del lunes
escribe en el log: «No se pudo pasar de la pagina N de M». No se corrompe nada
ni se duplica nada; simplemente se traera menos de lo que hay.

**Que hacer.** Revisar el log del primer lunes despues de desplegar. Si sale
ese aviso, preguntar a SatGo como se pide la pagina siguiente —es la unica via,
porque el dato no esta en el swagger.

## Buzon: cada corrida relee desde la primera pagina

El portal no sabe entregar un acto suelto: `notificacionesfiel` baja el lote de
su pagina entera. Por eso el repaso semanal vuelve a leer desde la pagina 1
cada vez; lo que ya esta guardado se salta sin pedirlo otra vez, pero la
lectura se repite. Con buzones grandes puede alargar la corrida.

No es urgente —corre los lunes a las 06:00— pero si el log muestra corridas
largas, lo que toca es subir `TOPE_DESCARGA_CORRIDA` para terminar el atraso
antes, no bajarlo.

## El texto del buzon no cubre los PDF escaneados

`textoDePdf` saca el texto con PDFium. Si el SAT manda un PDF **escaneado**
—puro mapa de bits— no hay nada que sacar, y el sistema lo dice: «El documento
no trae texto: parece escaneado (imagen)». El PDF se guarda igual y se puede
abrir; lo que no hay es texto que leer en pantalla ni sobre el que buscar.

Hay un `ocr-estado.service` en Tesoreria para estados de cuenta. No se conecto
aqui a proposito: hasta ver un acto del SAT que venga escaneado no se sabe si
compensa, y el OCR tarda. **Que hacer:** si aparece ese aviso en la pantalla de
un cliente, guardar ese PDF de muestra y decidir con el delante.

## La alerta de requerimientos no sale del sistema

Avisa **dentro** de NEXO: un banner arriba del Panel fiscal, con la empresa y el
acto. Quien no entre, no se entera. El cron corre los lunes a las 06:00 y
podria mandar un correo con los requerimientos que encontro —el SMTP ya existe
para facturas y recibos—, pero eso necesita decidir **a que direccion** va y
estaba fuera de lo que se pidio. Queda planteado, sin implementar.

## Plata: los ultimos 4 digitos al inicio del concepto

El parser de tarjeta hace `resto.replace(/^\d{4}/, '')` para quitar los ultimos
cuatro digitos de la tarjeta cuando Plata los antepone a la descripcion. En el
estado que se uso para probar **no los antepone** (van en el encabezado de la
tabla). La regla se dejo intacta por no romper el caso que la motivo, pero si
una descripcion empezara con cuatro digitos —«1234 OXXO»— se los comeria.

**Que hacer:** cuando aparezca un estado de Plata que SI traiga los ultimos 4
en el renglon, acotar el patron a ese formato exacto y escribir su prueba.

## Reclamar a SatGo que llene `errorDescarga`

Cuando un comunicado llega con `descargaExitosa: false`, SatGo manda
`errorDescarga` VACIO. El campo esta en su propio contrato.

Sin ese dato no se puede distinguir:

- **el SAT no tiene documento para ese acto** (una invitacion sin adjunto, por
  ejemplo) — no tiene arreglo y el reintento sobra; de
- **el proveedor no pudo bajarlo** — el reintento si sirve.

Hoy la pantalla ofrece reintentar en los dos casos, porque no hay forma de
saber cual es. Es lo honesto mientras falte el dato, pero hace perder el tiempo
en los que no tienen arreglo.

Que pedirles: que llenen `errorDescarga` con el motivo, aunque sea
«el SAT no publico documento para este acto». Con eso la pantalla puede dejar
de ofrecer un reintento inutil.

Caso concreto para el reporte: comunicado «Te invitamos a cumplir con la
presentacion de tus declaraciones», 14/12/2026, `descargaExitosa: false`,
`fileContent` vacio, `enlace` vacio, `errorDescarga` vacio.

Y de una vez preguntarles: ¿en que formato mandan `enlace`, y por que llega vacio en
los comunicados? (WhatsApp de soporte de SatGo; sin mandar datos del cliente.)

## Lo que la coleccion Postman de SatGo destapo y NO se ha hecho

La coleccion oficial (17/12/2026) trae endpoints que no usamos. En orden de
valor para NEXO:

**1. BYOK — guardar la e.firma en el vault del proveedor.**
`POST /api/v1/SecretProvider/signing-key/store` importa el .cer + .key UNA vez;
despues las consultas solo necesitan el .cer. Hoy mandamos la llave privada y
su contraseña **en cada llamada**. Menos viajes de la llave es menos
exposicion. Tambien existe la variante CrossTenant, con vault propio en Azure,
donde el proveedor nunca ve la llave. Conviene estudiarlo antes de crecer el
numero de empresas.

**2. Cifrar la e.firma en transito.** El encabezado `X-Fiel-Encryption: JWE`
permite mandar `llavePrivada`/`Pfx` y `Contrasena` cifrados como JWE compacta.
El .cer es publico y va en claro. Guia: https://sat-go.com/guia-azure-keyvault

**3. `solicita-folio`** — pedir UN CFDI por UUID, sin rango de fechas. Hoy, para
recuperar un comprobante suelto, hay que pedir un rango y filtrar.

**4. `Efos/rfc/{rfc}`** — consulta de lista negra (69-B) por RFC. NEXO ya tiene
su propio control de EFOS; conviene comparar cual esta mas al dia.

**5. `oc/validar-pdf`** — valida una opinion de cumplimiento a partir del PDF.
Util cuando un cliente manda SU opinion y hay que comprobar que es autentica.

**6. `procesar-respuesta`** — aceptar o rechazar una cancelacion desde NEXO. Ya
leemos `peticiones-pendientes`, pero responder sigue siendo manual en el
portal, y el plazo son 72 horas.

## Comprobar el lunes 21/12/2026: ¿se acabaron los avisos de paginacion?

Con el `requestId` leido del encabezado (ERRORES #158), el repaso deberia pasar
de la pagina 1. En el log del lunes:

- **Si YA NO sale** «No se pudo pasar de la pagina 1 de N» → la sesion con el
  portal se mantiene y la paginacion funciona por primera vez.
- **Si SIGUE saliendo** → el proveedor no manda `X-RequestId` donde dice su
  documentacion, y hay que preguntarles directamente.

Ojo tambien a si bajan los `descargaExitosa:false`: si eran por bloqueo
temporal del SAT al reabrir sesion, deberian reducirse.

## Las tres consultas del buzon van en PARALELO, cada una abriendo su sesion

`buzonNotificaciones` lanza a la vez comunicados, notificaciones pendientes y
notificadas. Cada una abre su propia sesion con el SAT, que es justo lo que el
proveedor advierte que puede provocar un bloqueo temporal.

No se ha cambiado porque no se sabe si el `requestId` sirve ENTRE endpoints
distintos o solo dentro del mismo. Si el lunes siguen los fallos sin motivo,
probar a encadenarlas compartiendo la sesion.

## Herramientas que publica SatGo y no hemos mirado

En su repo de cliente (github.com/hebertpena88/sat-go-cliente) hay dos
utilidades que no son codigo de ejemplo sino herramientas:

- `herrameintas/FielEncryptClient/` — cifra la e.firma para mandarla como JWE
  con el encabezado `X-Fiel-Encryption: JWE`. Va de la mano con el punto 2 de
  la lista de arriba.
- `herrameintas/convertidorpkcs12.zip` — convierte .cer + .key a PKCS#12. Util
  si alguna vez conviene mandar un .pfx en vez de los dos archivos.

Su cliente .NET de referencia **no implementa comunicados ni notificaciones**:
solo CSF, facturas, declaraciones, informacion fiscal y opinion de
cumplimiento. Para el buzon no hay codigo de ejemplo con el que cotejar.

## Coleccion SatGo: lo que trae y no usamos (revisado 18/12/2026)

La coleccion completa tiene 40 peticiones. Ya usamos: `csffiel`, `facfiel`,
`ocfiel`/`ocpublico`, `decfiel`, `imssoc`, `comunicadosfiel`,
`notificacionesfiel`, `informacionfiscal`, `consulta-cfdi`,
`peticiones-pendientes`, `constancia-infonavit` y, desde hoy,
**`procesar-respuesta`**.

**NO HAY ENDPOINT DE REQUERIMIENTOS.** Los requerimientos llegan dentro de
`notificacionesfiel`; se distinguen por el campo `acto`, y de eso ya se encarga
`buzon-clasificacion`. No hay nada mas que pedir al proveedor.

**AL 18/12/2026 YA NO FALTA NADA UTIL.** Se implementaron:
`retencionfiel`, `descargaretencionmetadatafiel`, `Efos/rfc/{rfc}`,
`oc/validar-pdf`, `solicita-folio` y `descargametadatafiel`.

Queda sin usar, y a proposito:

| Endpoint | Por que no |
|---|---|
| `SecretProvider/*` (BYOK) | **Pendiente de DECISION del usuario**: implica confiar la llave privada de la e.firma a un vault de Azure, propio o del proveedor. No es una decision tecnica. Hoy la llave y su contrasena viajan en cada llamada |
| `Users/fiscal-data` | Son los datos fiscales de la CUENTA de SatGo, para que ellos facturen su suscripcion. No tiene que ver con los datos de las empresas de NEXO |
| `Auth/token?key=` | Variante por query param del token que ya usamos por body. Mismo resultado; cambiar no aporta nada y el query param deja la llave en los logs del proxy |

Dos herramientas, no endpoints, en `herrameintas/` de su repo:
`FielEncryptClient` (cifrado JWE de la e.firma, encabezado
`X-Fiel-Encryption: JWE`) y `convertidorpkcs12` (.cer + .key a PKCS#12).

**Tambien util de la coleccion:** `facfiel` acepta `tipoComprobante` con una
lista larga de complementos (CartaPorte31, ComercioExterior20,
ReciboPagoSalarios12, EstadoCuentaCombustibles...). Hoy pedimos todos; si
alguna descarga grande da timeout, se puede trocear por tipo.

---

## SKU duplicado: decidir si debe ser unico por empresa (26/12/2026)

`products` **no tiene indice unico sobre `(company_id, sku)`** — ver
`docs/ERRORES_Y_SOLUCIONES.md` #172. La base acepta hoy dos productos con el
mismo SKU en la misma empresa.

**Antes de poner el indice hay que ver si ya hay duplicados en produccion.** Si
los hay, crear el indice falla y hay que decidir que se hace con ellos: fusionar
o renumerar. Es una decision del usuario, no tecnica.

Consulta para saberlo (Web Shell de Render, sobre la base de produccion):

```sql
SELECT company_id, sku, COUNT(*) FROM products
 WHERE deleted_at IS NULL GROUP BY 1,2 HAVING COUNT(*) > 1;
```

Si vuelve vacia, el indice se pone sin riesgo:

```sql
CREATE UNIQUE INDEX CONCURRENTLY idx_producto_sku_unico
    ON products (company_id, sku) WHERE deleted_at IS NULL;
```

## Fase 2 de produccion: lo que quedo fuera a proposito

El simulador de recetas cuenta **solo materiales**. En los cuatro casos del
plan eso es el **70.2%** del costo final; el 29.8% restante -mano de obra e
indirectos- entra en la fase 3 con los centros de costo y las tarifas. La
pantalla lo dice en cada simulacion para que nadie tome el numero por el
definitivo.

Tambien falta, y es de la fase 3:

- Los minutos de maquina y de gente se capturan y se escalan, pero no cuestan.
- `receta_operaciones.centro_costo_id` existe **sin llave foranea**: la tabla
  `centros_costo` no existe todavia. Al crearla hay que anadir la FK.
- La energia por operacion -el kWh de la extrusora- no se captura aun.

## Fase 3 de produccion: lo que quedo fuera a proposito

Lo de la fase 2 que esta fase cerro:

- `receta_operaciones.centro_costo_id` **ya tiene su llave foranea**
  (`receta_operaciones_centro_costo_id_fkey`, `ON DELETE SET NULL`), puesta por
  la migracion `2026-12-26d` en un bloque `DO $$` idempotente.
- Las tarifas por hora ya existen, asi que los minutos de maquina y de gente
  **ya tienen precio**. Lo que falta es conectarlos: el simulador de recetas
  sigue contando solo materiales hasta que la fase 4 traiga las ordenes.

Lo que esta fase deja pendiente, sabiendolo:

- **El estimado de energia sale de las HORAS NORMALES, no de las trabajadas.**
  Sin ordenes de produccion no hay horas reales que usar. En cuanto la fase 4
  las traiga, `conciliacionDe` tiene que leerlas de ahi. Esta anotado en el
  codigo, en el bucle que arma `estimadoPorRecurso`.
- **La conciliacion no genera poliza.** Reparte kWh entre tres bolsas y lo
  guarda con nombre y fecha, pero el asiento contable es de la fase 7. Hasta
  entonces el reparto es un papel de trabajo.
- **La decision contable que sigue abierta:** si la depreciacion de una maquina
  va al costo de produccion o al gasto del periodo. Las otras cinco del plan
  quedaron resueltas por diseno -son campos que captura la empresa- pero esta
  no: muerde en la fase 7 y hay que contestarla antes.
- **Los valores fisicos de referencia no se siembran.** `REFERENCIAS_FUENTE`
  sugiere cinco (CFE, LP, gas natural, diesel, agua) y la pantalla los ofrece
  de un clic, pero la empresa los confirma. La mezcla del LP cambia con la
  estacion; sembrarlos como propios seria meter en un calculo que decide
  precios datos que nadie confirmo.
- **Un centro de SERVICIO todavia no reparte a los productivos.** La tabla
  distingue los tres tipos y la pantalla avisa de que el de GASTO no entra al
  inventario, pero el reparto de mantenimiento o calidad a las lineas es de la
  fase 5.

## Fase 4 de produccion: lo que quedo fuera a proposito

- **Una orden no se cierra sola.** Llega hasta EN PROCESO. Terminarla, darle entrada al
  producto y costearlo es la **fase 6**; la poliza es la 7. Por eso `PRODUCTION_IN` ya
  existe como tipo de movimiento y todavia no lo usa nadie. Al hacerla: soltar las
  reservas que queden al terminar, y decidir si una TERMINADA se puede cancelar (el plan
  dice «desde cualquiera antes de cerrada»; hoy no se permite).

- **La fase 5 necesita una decision del usuario** (seccion 5.2 del plan): las horas de la
  gente, ¿las marca el operario en el kiosco contra su orden, o se reparten entre las
  ordenes abiertas de su area? Mientras tanto, los minutos de las etapas de una receta
  **no cuestan**: falta poder decir que maquina y que gente.

- **El e-commerce NO ve las reservas de produccion.** Produccion si ve las de la tienda.
  Pero la tienda calcula lo suyo como `SUM(warehouse_stock) − SUM(sus reservas)`, sin
  mirar `orden_reservas`: una orden liberada puede apartar material que la tienda sigue
  ofreciendo. **No se toco a proposito**: es una pantalla que ya esta vendiendo. Si el
  mismo almacen surte tienda y produccion, hay que hacerlo.

- **La reserva de la tienda es por producto, no por almacen.** Produccion la resta en
  todos, asi que con varios almacenes puede ver menos de lo que hay. Peca de prudente.

- **Se puede sacar mas de lo que la orden pide**, pero solo de lo que esta libre: lo
  apartado por otra orden no se toca. El avance lo marca. Es a proposito —en un taller se
  pasa material y hay que registrarlo—, pero conviene vigilar que no se vuelva la via
  para sacar material sin justificar.

- **El servidor acepta consumir un producto fuera de la receta y la pantalla no lo
  ofrece.** Falta decidir si se quiere.

- **Lo que le falta a una orden no aparece en Compras -> Faltantes.** Esa pantalla mira
  minimos, no ordenes. El repaso antes de liberar si lo dice.

- **Cancelar una orden EN PROCESO no devuelve el material.** Suelta lo apartado y lo
  dice; la devolucion se captura a mano. Es deliberado: despues de pasar por produccion
  casi nunca vuelve entero.

- **Las reservas no caducan.** Una orden parada tres semanas sigue necesitando su
  material. Se sueltan al cancelar o a mano.

- **Con «ultimo costo», una devolucion entra al costo de hoy.** Si el precio cambio desde
  que salio, la diferencia se queda en la orden. Con promedio y con capas regresa al
  costo que la orden cargo.

- **Lo apartado puede llevar fracciones de pieza** (92.106 arandelas). No se redondea:
  redondear hacia arriba en cada insumo inventa consumo.

- **«Convertir» no conoce las presentaciones** (caja de 100, rollo de 50 m): solo
  unidades de medida y equivalencias.

- **Las bonificaciones de CFE no se pueden capturar:** los importes negativos se
  rechazan.

- **La lista de tipos de movimiento deberia vivir en un solo sitio.** Hoy esta en cuatro
  (ERRORES #175). `tipos-movimiento.test.ts` impide que se descuadren, pero la solucion
  es un solo modulo que los declare.

- **El disparador del kardex impide modificar un movimiento, pero no borrarlo.** Ninguna
  pantalla lo hace; un `DELETE` directo en la base si pasaria.

- **Las sumas de `stock_cost_layers` no aprovechan su indice parcial.** Con pocas capas
  no se nota.

- **Inventario y Compras tampoco exigen el modulo en el servidor**, solo la capacidad al
  escribir: quien no los tiene no los ve en el menu, pero puede consultarlos por la API.
  En Produccion ya se cerro (ERRORES #182).

---

## Dias y meses en UTC: lo que falta (27/12/2026)

El Kardex, los `CURRENT_DATE`, las horas de las bitacoras y el punto de venta ya se
corrigieron (ERRORES #183, #210 y #213). Al buscarlos salieron otras formas del mismo error,
que la guardia (`src/hora-mexico.test.ts`) todavia no vigila:

- **Horas que la pantalla toma crudas,** con `horaMx` o `fechaHoraMx`: salen en UTC en conteos
  fisicos, mensajes, contrato, manifiesto, ordenes de compra y pagos. El #55 las dio por hora
  de pared, y en Render lo que guarda `NOW()` es la de UTC. Se arregla como en el #213: que la
  base mande la hora de Mexico ya escrita.
- **El mes en curso,** la ultima noche de cada mes: `date_trunc('month', NOW())` y
  `TO_CHAR(..., 'YYYY-MM')` en `admin-companies`, `admin-prepaid`, `timbres-inventario`,
  `archive`, `billing`, `prueba-y-prorrateo` y la vista `v_stamp_usage_current`. En
  JavaScript, `monthStart()` de «Congelar mes» y `mesesDelEjercicio()` de la descarga del SAT.
- **«Hoy» con `new Date().toISOString().slice(0, 10)`:** 25 lugares del backend y 27 del
  frontend. Es el dia en UTC en cualquier maquina, asi que esto tambien se ve en local.
- **Reportes de ecommerce, actividad del equipo y estimulo de casetas** (alta y baja de los
  vehiculos): cortan por el dia de la base.
- **Fechas sin hora:** cuando se pauso una empresa, cuando se pago una mensualidad, y las listas
  de carta porte y de tiendas.
- **AAAA-MM-DD a la vista** en Solicitudes de demo, Declaraciones y Programacion del SAT.

Antes de tocar cada una, lo mismo que en el #210: el tipo de la columna y quien la escribe.

**Del punto de venta queda una cosa:** el boton de cerrar el dia solo cierra hoy. Lo que se
venda despues de cerrar a mano lo recoge el cierre de las 23:55, que solo corre con
`ENABLE_INVENTORY_CRON=true`. Sin el, esas ventas se quedan sin factura global y la pantalla
no lo dice.

---

## Impuesto Sobre Nomina: lo que quedo fuera a proposito (26/12/2026)

- **La nomina timbrada FUERA de NEXO** (la que baja de la boveda de XML) no lo calcula:
  no pasa por la corrida, y el XML no dice que conceptos grava el estado.
- **Exclusiones con tope** (algunos estados eximen vales o prevision social hasta cierto
  monto) no se modelan: un concepto entra completo o no entra.
- **Las polizas ya generadas no lo traen.** Se borran en Polizas -> Libro diario y se
  vuelven a generar.
- **No se imprime en la lista de raya**, que es del trabajador.
- **IMSS, retiro e INFONAVIT patronales tampoco se contabilizan** como provision. Es el
  mismo tipo de pasivo y hoy no lo lleva nadie.
- **La corrida se lista en el mes devengado y su poliza se fecha con el dia de pago:** una
  quincena de diciembre pagada en enero sale en diciembre y se asienta en enero.
- **El motor no resta las faltas de la base del ISR** del trabajador; el impuesto sobre
  nomina si. Hay que revisarlo con un recibo real a la mano.
- La cuenta sugerida de «Otros descuentos», `216.99`, no existe en el catalogo del SAT.

---

## Nomina: claves de percepcion que no son las del SAT — ✅ 28/12/2026

Arreglado (ERRORES #211): el motor y el catálogo de cuentas usan el `c_TipoPercepcion`
oficial; INFONAVIT = 009. Lo guardado se tradujo con la migración `2026-12-31a`. Lo que faltaba
(ERRORES #215) y el subsidio sumado al neto (ERRORES #214) se arreglaron el mismo día.

Del usuario, después de desplegar:
- **Recibos ya timbrados con clave vieja:** no se tocan. Listarlos en el Web Shell de Render
  con `node scripts/claves-nomina-afectadas.js` y decidir con el contador si alguno se
  cancela y se vuelve a timbrar. El mismo listado dice cuánto movió la migración `31a` y qué
  cuentas revisar: se corrigen en Contabilidad → Asignación de cuentas → Nómina. Ojo con la 038,
  que juntó bonos y otros ingresos: a quien tenía una cuenta para cada uno le quedó la segunda.
- **Recibos cerrados con el subsidio sumado al neto:** `node scripts/subsidio-de-mas.js` (con
  `detalle`, por trabajador). Los que no se timbraron no se pueden timbrar así, y un periodo
  cerrado no se reabre. **Falta la herramienta que los corrija**, si sale alguno.
- **Fondo de ahorro y seguro de vida:** ya tienen su concepto, 005 y 011. Quien los captura en 006 o
  024 debe cambiarlos, y ponerles su cuenta y su exclusión del impuesto sobre nómina.
- **Clasificar para el SBC** los conceptos que salen «Sin clasificar» (Nómina → IMSS · IDSE → SBC
  variable). Antes se omitían sin avisar.

**Decisiones que mueven el ISR y nadie ha tomado:**
- Puntualidad (010) y asistencia (049): NEXO exenta el 10 %; la guía del SAT las trata como gravadas.
- Cuotas sindicales que paga el patrón (013): NEXO las exenta completas; la guía, gravadas.
- Aguinaldo y prima vacacional: NEXO topa la exención en salarios mínimos ($9,451.20 en 30 días); el
  SAT, en UMA ($3,519.30).

Queda en el código:
- **El SBC calculado nunca se guarda** en `nomina_sbc_calculo`: la consulta de trabajadores no trae el
  `id`. Nadie lee esa tabla, y al activarlo puede tronar porque `dias_devengados` es entero.
- «Asignar desde respaldo» puede tomar una cuenta de asimilados por la de sueldos: las dos dicen
  «salarios».
- La prenómina avisa que falta el salario diario en un pago a asimilados, que no lo lleva.

## Ensayos viejos de nómina que fallan (visto el 28/12/2026, ANTES y después del cambio de claves)

Se corrieron con `npx ts-node -r dotenv/config scripts/<x>.ts` y con el código anterior
(`git stash`) dan exactamente lo mismo, así que no los causó el cambio de claves:
- **`probar-finiquito.ts` — vacaciones 49,576 contra 8,775.89 esperados** (≈124 días a $400 en
  vez de 22). Puede ser un error real del cálculo de vacaciones del finiquito, o que el ensayo
  depende de la fecha de hoy. **Investigar antes de emitir un finiquito.**
- `probar-cierre.ts` — 3 recibos donde espera otro número, y el filtro por estatus no cuadra:
  parece residuo de datos en la base local.
- `probar-nomina.ts` — «mismo número de empleado» truena por el RFC XAXX010101000 que ya existe
  en la base local (otro residuo).

## Fase 5 de produccion: lo que quedo fuera a proposito

Lo de la fase 4 que esta fase cerro: la mano de obra se decidio **por reparto
automatico** (27/12/2026); los minutos de las etapas ya cuestan; la conciliacion
de energia ya estima con las ordenes (ERRORES #194).

- **Horas maquina: solo estandar.** Decidido asi: minutos de la receta x escala.
  Nadie captura las horas reales de la maquina. Si un dia se quiere, es una
  columna en la orden y una pantalla.
- **Una orden cuenta sus horas maquina en el mes en que EMPEZO**, aunque termine
  el siguiente. Para la capacidad y la conciliacion de energia es una
  aproximacion; la fase 6, al terminar ordenes, puede repartirlas por dias.
- **El cargo por demanda y la bolsa «a indirectos» de la conciliacion NO llegan a
  las ordenes.** Se reparten en la conciliacion pero no se cargan a nada. Fase 6 o 7.
- **El costo de herramienta por pieza (`costoHerramienta`) no se aplica a la orden.**
  La funcion existe desde la fase 3.
- **Un centro de SERVICIO sigue sin repartir a los productivos.**
- **Una orden cancelada con mano de obra aplicada conserva sus horas.** Para
  quitarlas hay que anular el reparto. No se bloquea la cancelacion.
- **El kiosco no cambio.** El operario no marca orden; si un dia se quiere el
  camino directo, el reparto ya tiene donde guardarlo (`reparto_lineas`).
- **La capacidad de las personas** sale solo de los repartos aplicados: una
  persona que checa pero nadie reparte aparece con cero horas usadas.
- **`checador_resumen_dia` sigue sin llenarse** (ERRORES #191). No se uso.
