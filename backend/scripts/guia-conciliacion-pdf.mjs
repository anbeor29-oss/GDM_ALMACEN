/**
 * GUÍA DE LA CONCILIACIÓN BANCARIA (PDF) — paso a paso, para el usuario final:
 * del archivo que manda el banco al documento de saldos ajustados.
 *
 * Mismo formato que `guia-flujos-pdf.mjs`: cajas numeradas, la pregunta que
 * parte el camino y las dos ramas lado a lado. Dice en qué pantalla se para la
 * persona, qué botón toca y qué pasa después, y marca con un «OJO» lo que no se
 * puede deshacer.
 *
 * Uso:  node scripts/guia-conciliacion-pdf.mjs [ruta_salida.pdf]
 * Por omisión: E:/Banco/GDM_NEXO_Guia_conciliacion_bancaria.pdf
 * Revisar el acomodo sin visor:  GUIA_REVISAR=1 node scripts/guia-conciliacion-pdf.mjs
 *
 * El texto salió de leer `conciliacion-contable.service.ts` y la pantalla
 * `ConciliacionContable.tsx`: las reglas del match, los estados, los modos y
 * los avisos son los del código, no una idea de cómo debería ser.
 */
import { crearGuia } from './lib/guia-pdf.mjs';

const g = crearGuia({
  salida: process.argv[2] || 'E:/Banco/GDM_NEXO_Guia_conciliacion_bancaria.pdf',
  titulo: 'Conciliación bancaria, paso a paso',
  bajada: 'Del archivo que manda el banco al documento de saldos ajustados. '
        + 'El banco es la fuente del dinero: la contabilidad se cuadra contra él.',
  fecha: '07/12/2026',
  asunto: 'Conciliación bancaria en GDM NEXO: preparación, carga del estado de cuenta, '
        + 'cotejo, sugerencia, contabilización, cotejo manual y saldos ajustados',
});
const { doc, portada, bandaFlujo, paso, flecha, pregunta, caminos, nota, puntos,
  setFlujo, hojaTitulo, tabla, cerrar } = g;

portada({
  indice: [
    ['1', 'Lo que se prepara una vez',
      'La cuenta de banco, su cuenta contable y las cuentas de comisiones.'],
    ['2', 'Subir el estado de cuenta',
      'El archivo del banco —PDF, CSV o Excel— y el mes al que pertenece.'],
    ['3', 'Conciliar: un clic, o los tres pasos',
      'Cotejar, sugerir y contabilizar: qué hace cada uno y con qué reglas casa.'],
    ['4', 'Lo que queda suelto',
      'Comisiones, depósitos del mostrador y cargos sueltos: por lotes o uno por uno.'],
    ['5', 'El cotejo manual: banco contra auxiliar',
      'Amarrar a mano varios movimientos del banco contra varias partidas de la 102.'],
    ['6', 'El documento, y cómo volver atrás',
      'Los saldos ajustados, el «Deshacer» y el «Borrar conciliación».'],
  ],
});

/* ═══════════════════════════════════════════════════════════════════════════
   FLUJO 1 — LO QUE SE PREPARA UNA VEZ
   ═══════════════════════════════════════════════════════════════════════════ */
doc.addPage();
setFlujo('FLUJO 1 · Lo que se prepara una vez');
bandaFlujo(1, 'Lo que se prepara una vez',
  'Cuatro cosas que se eligen una sola vez por empresa. Sin ellas la pantalla no puede contabilizar nada, '
  + 'y lo avisa en rojo antes de que lo intentes.');

paso(1, 'La cuenta de banco',
  'Tesorería » Bancos: se da de alta cada cuenta con su alias y su banco, y también cada tarjeta de crédito. '
  + 'Si no hay ninguna, la pantalla de conciliación lo dice: «No hay cuentas de banco. Créalas en '
  + 'Tesorería » Bancos».');
flecha();
paso(2, 'Su cuenta contable',
  'Contabilidad » Conciliación bancaria, en el renglón «Cuenta contable del banco (102-xx)». Mientras diga '
  + '«sin asignar — elígela para poder contabilizar», no se puede ni contabilizar ni cotejar: la póliza no '
  + 'sabría de qué cuenta sale el dinero.');
puntos([
  'En una TARJETA DE CRÉDITO no se liga una 102: se liga la cuenta de PASIVO (201/205-xx), porque la tarjeta se debe, no se tiene. Ahí los lados se invierten: la compra ABONA la cuenta y el pago la CARGA.',
]);
flecha();
paso(3, 'Las cuentas de comisiones e intereses',
  'Botón «Cuentas de comisiones». Son tres: la de comisiones (gasto), la del IVA de esas comisiones '
  + '(acreditable) y la de intereses de tarjeta. Se eligen una vez y valen para el banco y para la tarjeta: '
  + 'lo que el banco cobra por su cuenta no tiene ningún XML que buscar, así que va directo a su cuenta fija.');
flecha();
paso(4, 'Los XML del mes, en la bóveda',
  'La conciliación casa cada movimiento contra los CFDI emitidos y recibidos que ya están guardados. Si el mes '
  + 'todavía no se ha bajado del SAT (menú «XML»), no hay con qué casar y todo va a quedar «sin match»: no es '
  + 'que la conciliación falle, es que le faltan los comprobantes.', 'verde');

/* ═══════════════════════════════════════════════════════════════════════════
   FLUJO 2 — SUBIR EL ESTADO DE CUENTA
   ═══════════════════════════════════════════════════════════════════════════ */
doc.addPage();
setFlujo('FLUJO 2 · Subir el estado de cuenta');
bandaFlujo(2, 'Subir el estado de cuenta',
  'El documento del banco es la fuente de la verdad del dinero. Se sube tal como lo manda el banco: '
  + 'no hay que capturarlo a mano.');

paso(1, 'Elige la cuenta y el mes, arriba',
  'Los dos primeros combos de la pantalla: la cuenta de banco y el estado de cuenta (mes y año). Al lado, el '
  + 'contador dice cómo va el trabajo: «Banco 12/228 · Cuenta 5/41» — movimientos del estado de cuenta ya '
  + 'conciliados sobre el total, y partidas de la 102 ya empatadas sobre el total.');
flecha();
paso(2, 'Botón «Subir estado»',
  'Pide el mes y el año (arranca en el mes de trabajo) y el archivo. Acepta PDF, CSV, TXT y Excel: el PDF del '
  + 'banco se lee solo, sin que nadie teclee los renglones.');
flecha();
paso(3, 'Si el banco no da un archivo que se pueda leer',
  'En la misma ventana está «Plantilla Excel»: se baja, se llena tal cual y se sube igual. Es la salida para '
  + 'un banco cuyo PDF no se deja leer.');
flecha();
paso(4, 'Ya cargado',
  'Los movimientos salen en la lista de la izquierda con su fecha, su concepto, el retiro o el depósito y el '
  + 'saldo. Todos arrancan en «Sin analizar»: todavía no se ha decidido nada sobre ellos.', 'verde');

/* ═══════════════════════════════════════════════════════════════════════════
   FLUJO 3 — CONCILIAR
   ═══════════════════════════════════════════════════════════════════════════ */
doc.addPage();
setFlujo('FLUJO 3 · Conciliar: un clic, o los tres pasos');
bandaFlujo(3, 'Conciliar: un clic, o los tres pasos',
  'Un botón hace el 90% del trabajo. Los tres pasos que hace por dentro también están sueltos, '
  + 'para cuando se quiere ir con calma.');

nota('LA REGLA DE LA CASA',
  'El banco es la fuente del dinero: la contabilidad se cuadra CONTRA el estado de cuenta, no al revés. '
  + 'Cada movimiento del banco acaba de una de dos maneras: con su propia póliza (banco contra su contraparte), '
  + 'o conciliado con la póliza que ya existía en la contabilidad.');

paso(1, 'Botón «Conciliar todo»',
  'Es el verde, arriba a la derecha. Hace tres cosas, en este orden — y el orden importa:');
flecha();
paso(2, 'Primero COTEJA',
  'Empata los movimientos del banco con lo que YA está asentado en la cuenta del banco (la 102). Va primero '
  + 'justamente para no duplicar: lo que ya tiene póliza no necesita otra, sólo hay que amarrarlo.', 'verde');
puntos([
  'Para cotejar, la ventana de fechas es ancha a propósito: se miran las partidas de todo el mes del estado. Un pago se asienta con la fecha de la factura (el 18) y el banco lo aplica días después (el 22); mirando sólo dos días no casarían nunca aunque sean el mismo movimiento.',
]);
flecha();
paso(3, 'Después SUGIERE',
  'A lo que sobró le busca su comprobante y lo clasifica. Éstas son las reglas, y son las que se pidieron:');
puntos([
  'La fecha del comprobante, dentro de 2 días (antes o después) de la fecha del movimiento.',
  'Importe exacto —medio centavo o menos de diferencia— queda «Listo» solo.',
  'Diferencia de hasta diez centavos queda «Revisar ±10¢»: pregunta, no decide. Se confirma con el botón «Sí, es el mismo».',
  'Más de diez centavos no es match: queda sin comprobante.',
  'Un DEPÓSITO busca un XML emitido (el cobro de un cliente). Un RETIRO busca uno recibido (el pago a un proveedor).',
  'Un concepto que dice «comisión», o que dice «IVA», no busca ningún XML: va directo a su cuenta fija.',
  'Un XML que ya está amarrado a un movimiento contabilizado no se vuelve a usar.',
]);
flecha();
paso(4, 'Y al final CONTABILIZA',
  'Crea la póliza de todo lo que quedó «Listo». Lo que quedó en «Revisar ±10¢» no se toca: eso es una pregunta '
  + 'para ti, y se contesta movimiento por movimiento.');
flecha();
paso(5, 'Lee el mensaje',
  'Arriba aparece el resumen de la corrida: cuántos se cotejaron con la contabilidad, cuántos quedaron listos y '
  + 'cuántos por revisar, y cuántas pólizas se crearon. Es lo que dice qué falta por hacer a mano.');
flecha();
paso(6, 'Los tres pasos, por separado',
  'En el renglón «Pasos sueltos» están «Cotejar», «Sugerir» y «Contabilizar» para correrlos de uno en uno. '
  + 'Y la casilla «Ocultar lo ya conciliado» deja en pantalla nada más lo que falta, que es como se trabaja un '
  + 'estado de 228 renglones.', 'verde');

/* ═══════════════════════════════════════════════════════════════════════════
   FLUJO 4 — LO QUE QUEDA SUELTO
   ═══════════════════════════════════════════════════════════════════════════ */
doc.addPage();
setFlujo('FLUJO 4 · Lo que queda suelto');
bandaFlujo(4, 'Lo que queda suelto',
  'Terminado el automático, a la izquierda quedan los que no casaron: las comisiones con concepto genérico, '
  + 'los depósitos chicos del mostrador, los cargos sueltos. Ése es el trabajo de verdad, y se hace por lotes.');

paso(1, 'La pantalla es mitad y mitad',
  'A la izquierda, el ESTADO DE CUENTA. A la derecha, el AUXILIAR DE LA 102: los movimientos que la contabilidad '
  + 'ya tiene en esa cuenta, diciendo cuántos ya empataron y cuántos van «en tránsito».');
flecha();
paso(2, 'Filtra y marca de golpe',
  'El buscador de la izquierda busca en el concepto Y en el importe: «comis» encuentra todas las comisiones, y '
  + '«1180» encuentra el cargo de $1,180.00 aunque no recuerdes cómo se llama (el importe entra sin comas). Con '
  + 'la casilla del encabezado se marcan todos los que coincidan, de un clic.');
flecha();
paso(3, 'Con varios marcados salen los botones de lote',
  'Arriba dice cuántos van y cuánto suman, y aparecen cuatro botones:');
puntos([
  '«Comisión» — los marca como comisión y crea la póliza de cada uno contra la cuenta fija de comisiones.',
  '«IVA de comisión» — lo mismo, pero contra la de IVA acreditable. Son dos botones y no uno porque el banco cobra el IVA en su propio renglón y la cuenta es otra: se filtra «comis», se marcan, se contabilizan; se filtra «iva», se marcan, se contabilizan.',
  '«Póliza del remanente» — todos juntos en UNA sola póliza (ver el paso 5).',
  '«Omitir» — los descarta: no se contabilizan y dejan de estorbar en la lista.',
]);
flecha();
paso(4, 'Uno por uno, cuando cada quien va a su cuenta',
  'Al hacer clic en un movimiento, el panel de la derecha dice exactamente qué se va a asentar. Si el automático '
  + 'lo dejó en «Otro», hay cinco modos:');
puntos([
  'Cuenta directa — contra la cuenta que elijas: un deudor o acreedor diverso, o cualquier otra.',
  'Cliente (cobrar facturas) — un DEPÓSITO contra las facturas emitidas por cobrar: se eligen las que cuadran y quedan marcadas cobradas.',
  'Ingreso (con IVA) — un depósito del que no se sabe nada: se parte en base más IVA trasladado, a la tasa que elijas (16%, 8% o exento).',
  'Nómina (pagar recibos) — un RETIRO contra los recibos timbrados por pagar: cargo a Nómina por pagar contra el banco.',
  'Proveedor (cancelar pasivo) — un RETIRO contra las facturas recibidas por pagar: cancela el pasivo y reclasifica el IVA de «por pagar» a «pagado».',
]);
nota('Si lo que eliges no cuadra con el movimiento',
  'En «Proveedor (cancelar pasivo)», cuando las facturas que marcas no suman lo mismo que el retiro, aparece un '
  + 'cuadro para teclear la CUENTA DEL REMANENTE, y el lado lo decide el signo: si las facturas suman MÁS que el '
  + 'retiro, la diferencia se ABONA a esa cuenta (otro acreedor asumió el resto); si del banco salió MÁS que lo '
  + 'facturado, se CARGA (gasto no deducible, anticipo, deudor diverso). Al banco se le abona el retiro real.');
flecha();
pregunta('¿Los que sobran son muchos y van todos a la misma cuenta?');
caminos([
  { titulo: 'SÍ — «Póliza del remanente»', tono: 'verde',
    pasos: [
      'Márcalos todos y pulsa «Póliza del remanente»: una sola póliza para los que sean.',
      'El renglón del banco NO se toca: lo fija la suma de lo que marcaste, porque ese dinero ya pasó por la cuenta y no está a discusión.',
      'El primer renglón nace con TODO el importe del lado contrario, así que basta elegir la cuenta y la póliza cuadra.',
      'Si va a dos o tres cuentas, baja el importe y agrega renglones. El botón no se enciende hasta que la diferencia sea cero.',
    ],
    nota: 'Es el caso de los 176 depósitos chicos del mostrador que suman $14,023.23: uno por uno serían 176 pólizas que nadie quiere ver, y nadie va a elegir 176 veces la misma contracuenta.' },
  { titulo: 'NO — cada uno a lo suyo', tono: 'ambar',
    pasos: [
      'Se van uno por uno, con el modo que le toque a cada quien (paso 4).',
      'Los que de plano no son de la operación se mandan a «Omitir» y dejan de aparecer.',
    ] },
]);
doc.y += 12;
nota('OJO',
  'Una póliza no puede mezclar dos bancos: el cargo iría a una 102 y el abono a otra, y los dos estados de '
  + 'cuenta dejarían de cuadrar. Si marcaste movimientos de cuentas bancarias distintas, la pantalla lo dice y '
  + 'hay que contabilizarlos por separado.', 'rojo');

/* El traspaso entre bancos: la pregunta que hizo falta explicar. El OJO de
 * arriba habla del BOTON DE LOTE, no de la poliza en si. */
nota('EL TRASPASO ENTRE DOS BANCOS, UNA SOLA VEZ',
  'Un traspaso aparece DOS veces: como retiro en el banco de donde salió y como depósito en el que lo recibió. '
  + 'Y no trae XML, así que en los dos lados cae en «Otro». Se asienta UNA sola vez: en cualquiera de las dos '
  + 'puntas, modo «Cuenta directa» contra la 102 del OTRO banco. Esa póliza ya mueve los dos bancos (cargo a la '
  + '102 que recibe, abono a la que entrega). La otra punta NO se contabiliza: se COTEJA. Cuando abras el otro '
  + 'estado de cuenta, esa póliza ya dejó su partida en su 102 y «Cotejar» la empata sola —por eso cotejar va '
  + 'primero en «Conciliar todo»—. Si contabilizas las dos puntas, la misma póliza queda dos veces y los dos '
  + 'bancos se mueven el doble: el candado anti-duplicado es por XML, y aquí no hay XML que lo detenga.', 'ambar');

/* ═══════════════════════════════════════════════════════════════════════════
   FLUJO 5 — EL COTEJO MANUAL, VARIOS CONTRA VARIOS
   ═══════════════════════════════════════════════════════════════════════════ */
doc.addPage();
setFlujo('FLUJO 5 · El cotejo manual: banco contra auxiliar');
bandaFlujo(5, 'El cotejo manual: banco contra auxiliar',
  'Para lo que YA está asentado en la contabilidad pero el automático no empató: tres liberaciones del banco '
  + 'contra dos pólizas de ventas del mes. Casi nunca es uno a uno, y por eso se marcan los dos lados.');

paso(1, 'Marca a la izquierda los movimientos del banco',
  'En cuanto hay uno marcado, aparece una barra que dice cuántos van y cuánto suman, y te pide el otro lado: '
  + '«ahora marca a la derecha lo que les corresponde del auxiliar».');
flecha();
paso(2, 'Marca a la derecha las partidas del auxiliar',
  'Sólo se pueden marcar las que están «en tránsito». Una partida que ya se concilió en otro grupo no se puede '
  + 'reusar: sería contarla dos veces y el saldo conciliado dejaría de cuadrar.');
flecha();
paso(3, 'La barra lo dice completo',
  'Cuántos del banco y cuánto suman, cuántas del auxiliar y cuánto suman, y debajo «cuadra» o la diferencia '
  + 'exacta. Eso es lo que hay que ver antes de amarrar nada.');
flecha();
paso(4, 'Botón «Conciliar…» — primero la vista previa',
  'Antes de amarrar se enseña qué se va a conciliar contra qué: los renglones de los dos lados, lo que suma cada '
  + 'uno y lo que falta o sobra. Amarrar es fácil de hacer y laborioso de deshacer, así que no se hace a ciegas.');
flecha();
paso(5, 'Aceptar',
  'Los movimientos del banco quedan en «Conciliado» y las partidas del auxiliar quedan amarradas al mismo grupo. '
  + 'No se crea ninguna póliza: la póliza ya existía, eso es justo lo que se estaba cotejando.', 'verde');

nota('OJO — la diferencia NO impide conciliar, a propósito',
  'Cuando los movimientos del auxiliar se acaban, los del banco que sobran se concilian igual y esa diferencia '
  + 'es el dato que se quería ver: es lo que después sale en el documento de saldos ajustados. Lo que no puede '
  + 'pasar es que alguien la amarre sin enterarse — y para eso está la vista previa.', 'rojo');
nota('Deshacer suelta el GRUPO entero',
  'Si se deshace uno de esos movimientos, se suelta todo el grupo: los demás movimientos y sus partidas. Dejar '
  + 'sueltos unos y amarradas otras sería media conciliación viva, y nadie sabría de dónde salió el descuadre.');

/* ═══════════════════════════════════════════════════════════════════════════
   FLUJO 6 — EL DOCUMENTO Y CÓMO VOLVER ATRÁS
   ═══════════════════════════════════════════════════════════════════════════ */
doc.addPage();
setFlujo('FLUJO 6 · El documento, y cómo volver atrás');
bandaFlujo(6, 'El documento, y cómo volver atrás',
  'El papel que se firma al cierre del mes, y las dos formas de echar atrás lo que se hizo.');

paso(1, 'Botón «Conciliación PDF»',
  'Baja el documento en el formato de SALDOS AJUSTADOS: el saldo según el banco, más o menos sus partidas, da '
  + 'el saldo conciliado; el saldo según libros, más o menos las suyas, da el saldo conciliado; y los dos tienen '
  + 'que coincidir. Va con el nombre de la empresa, su RFC y la fecha de corte.');
flecha();
paso(2, 'Las cuatro partidas salen solas de lo que quedó sin empatar',
  'No se capturan: son el resultado del trabajo de las hojas anteriores.');
puntos([
  'Depósitos en tránsito — están en la contabilidad y todavía no en el banco (cargos de la 102 sin empatar).',
  'Cheques en circulación — igual, del otro lado: abonos de la 102 que el banco no ha pagado.',
  'Depósitos del banco no registrados — están en el estado de cuenta y no en la contabilidad.',
  'Retiros del banco no registrados — lo mismo, del lado de las salidas.',
]);
flecha();
paso(3, 'Cuadra con dos centavos o menos',
  'Si no cuadra, el renglón que falta está en una de esas cuatro listas: ahí se ve qué movimiento no tiene su '
  + 'contraparte. El documento se puede bajar de todos modos — enseña la diferencia en lugar de esconderla.');
flecha();
paso(4, '«Deshacer», en un movimiento',
  'Depende de cómo se había conciliado, y la pantalla hace lo correcto sin preguntarlo:');
puntos([
  'Si la póliza la creó esta pantalla, se BORRA junto con el movimiento.',
  'Si sólo se había cotejado con una póliza que ya existía, nada más se DESLIGA: esa póliza es de la contabilidad, no la hizo la conciliación.',
  'Si venía de un cotejo manual, se suelta el grupo completo.',
  'Y las facturas o los recibos de nómina que se habían marcado pagados vuelven a quedar por pagar.',
]);
flecha();
paso(5, '«Borrar conciliación» — empezar de cero',
  'Es el botón rojo, al final de la barra y lejos del que se usa todos los días. Deja el estado de cuenta como '
  + 'recién subido. Pide confirmación y dice exactamente qué va a pasar.');
nota('OJO — qué borra',
  'Lo cotejado se desliga (sus pólizas NO se borran: son de la contabilidad). Lo que se contabilizó desde aquí '
  + 'se borra CON su póliza. Las facturas y los recibos marcados como pagados vuelven a quedar por pagar. El '
  + 'estado de cuenta y sus movimientos se conservan: lo que se borra es el trabajo de conciliación, no el '
  + 'documento del banco.', 'rojo');

/* ═══════════════════════════════════════════════════════════════════════════
   HOJA DE REFERENCIA — LAS ETIQUETAS
   ═══════════════════════════════════════════════════════════════════════════ */
hojaTitulo('Lo que dice cada etiqueta');
g.tituloChico('El estado de un movimiento (columna de la derecha, en la lista del banco)');
tabla([
  ['Sin analizar', 'Nadie lo ha tocado todavía. Así nacen todos al subir el estado.'],
  ['Revisar ±10¢', 'Hay un XML que casi casa: difiere hasta diez centavos. Pregunta antes de asentar.'],
  ['Listo', 'Casó exacto, o ya se confirmó a mano. Falta nada más crear su póliza.'],
  ['Contabilizado', 'Ya tiene su póliza, creada desde esta pantalla.'],
  ['Conciliado', 'Se amarró con una póliza que ya existía en la contabilidad. No se creó nada nuevo.'],
  ['Omitido', 'Descartado a propósito. No se contabiliza y no estorba.'],
], 0.28);

doc.y += 6;
g.tituloChico('La clasificación (lo que el sistema cree que es ese movimiento)');
tabla([
  ['Cobro cliente', 'Depósito que casó con un XML emitido. Cargo al banco, abono al cliente.'],
  ['Pago proveedor', 'Retiro que casó con un XML recibido. Cargo al proveedor, abono al banco.'],
  ['Comisión', 'Lo que cobra el banco por su cuenta. Va a su cuenta fija, sin buscar XML.'],
  ['IVA comisión', 'El IVA de esa comisión, que el banco cobra en su propio renglón.'],
  ['Traspaso', 'Entre dos cuentas de la casa. La etiqueta existe, pero el sistema NO la pone solo: un traspaso no trae XML y cae en «Otro». Se asienta como dice el flujo 4.'],
  ['Compra tarjeta', 'Cargo de la tarjeta: gasto (más IVA acreditable si hay CFDI) contra el pasivo de la tarjeta.'],
  ['Interés tarjeta', 'Intereses de la tarjeta, a su cuenta fija.'],
  ['Pago a tarjeta', 'Sale del BANCO y abona la tarjeta: se contabiliza desde el estado del banco, y en el de la tarjeta sólo se concilia con «Cotejar».'],
  ['Otro', 'Sin match. Es donde se decide a mano, con los cinco modos del flujo 4.'],
], 0.28);

/* ═══════════════════════════════════════════════════════════════════════════
   HOJA DE REFERENCIA — DÓNDE ESTÁ CADA COSA
   ═══════════════════════════════════════════════════════════════════════════ */
hojaTitulo('Dónde está cada cosa');
tabla([
  ['La pantalla', 'Contabilidad » Conciliación bancaria'],
  ['Crear la cuenta de banco o la tarjeta', 'Tesorería » Bancos'],
  ['Ligar la cuenta contable del banco (102-xx)', 'El renglón de arriba, antes de las dos listas'],
  ['Las cuentas de comisiones, IVA e intereses', 'Botón «Cuentas de comisiones»'],
  ['Subir el estado de cuenta', 'Botón «Subir estado» (o desde Tesorería » Bancos)'],
  ['La plantilla, si el PDF del banco no se deja leer', '«Plantilla Excel», en la misma ventana de subir'],
  ['Bajar los XML del mes', 'Menú «XML»'],
  ['Todo en un clic', 'Botón «Conciliar todo»'],
  ['Cotejar / Sugerir / Contabilizar por separado', 'Renglón «Pasos sueltos»'],
  ['Ver sólo lo que falta', 'Casilla «Ocultar lo ya conciliado»'],
  ['El documento de saldos ajustados', 'Botón «Conciliación PDF»'],
  ['Empezar de cero con este estado', 'Botón «Borrar conciliación» (el rojo)'],
  ['Las pólizas que salieron de aquí', 'Contabilidad » Todas las pólizas » pestaña «Libro diario»'],
]);

doc.y += 10;
nota('Si algo de estas hojas no coincide con la pantalla',
  'Esta guía se genera del propio sistema. Cuando una pantalla cambie, se vuelve a generar con '
  + '«node scripts/guia-conciliacion-pdf.mjs».');

cerrar();
