/**
 * GUÍA DE FLUJOS (PDF) — cuatro actividades del día, paso a paso, para el
 * usuario final: catálogo web → cotización → factura, el cambio de producto en
 * el punto de venta, la venta rápida y los niveles de precio 1 a 5.
 *
 * No es documentación técnica: no dice tablas ni endpoints. Dice en qué
 * pantalla se para la persona, qué botón toca y qué pasa después, y marca con
 * un «OJO» lo que hoy NO hace solo el programa.
 *
 * Uso:  node scripts/guia-flujos-pdf.mjs [ruta_salida.pdf]
 * Por omisión: E:/Banco/GDM_NEXO_Guia_de_flujos.pdf
 * Revisar el acomodo sin visor de PDF:  GUIA_REVISAR=1 node scripts/guia-flujos-pdf.mjs
 *
 * El texto salió de leer `cotizaciones`, `catalogo-web`, `pos-cambios`,
 * `venta-rapida` y `precios-nivel`, y las pantallas que los usan. Si una
 * pantalla cambia, esta guía se vuelve a generar. La FORMA (cajas, flechas,
 * caminos) vive en `lib/guia-pdf.mjs`.
 */
import { crearGuia } from './lib/guia-pdf.mjs';

const g = crearGuia({
  salida: process.argv[2] || 'E:/Banco/GDM_NEXO_Guia_de_flujos.pdf',
  titulo: 'Cómo se hace, paso a paso',
  bajada: 'Cuatro actividades del día, dibujadas de principio a fin: dónde se para la persona, '
        + 'qué botón toca y qué pasa después.',
  fecha: '07/12/2026',
  asunto: 'Catálogo web, cotización y factura; cambio de producto en el punto de venta; '
        + 'venta rápida; niveles de precio 1 a 5',
});
const { doc, portada, bandaFlujo, paso, flecha, pregunta, caminos, nota, puntos,
  setFlujo, hojaTitulo, tabla, cerrar } = g;

portada({
  indice: [
    ['1', 'Del catálogo web a la factura',
      'El enlace que se reparte, la cotización que regresa y la factura que sale de ella.'],
    ['2', 'Cambio de producto en el Punto de Venta',
      'El cliente trae algo: cuándo se corrige el ticket y cuándo va con nota de crédito.'],
    ['3', 'Venta rápida',
      'Vender algo que no está en el catálogo, sin hacer esperar al cliente.'],
    ['4', 'Niveles de precio 1 a 5',
      'Los cinco escalones de descuento y cómo se le cobra a cada cliente el suyo.'],
  ],
});

/* ═══════════════════════════════════════════════════════════════════════════
   FLUJO 1 — CATÁLOGO WEB · COTIZACIÓN · FACTURA
   ═══════════════════════════════════════════════════════════════════════════ */
doc.addPage();
setFlujo('FLUJO 1 · Del catálogo web a la factura');
bandaFlujo(1, 'Del catálogo web a la factura',
  'Un enlace con las fotos y los precios de la casa, que cualquiera abre sin usuario ni contraseña. '
  + 'Lo que regresa son COTIZACIONES, no pedidos pagados: aquí no hay dinero ni inventario comprometido.');

paso(1, 'Ten los productos listos',
  'Almacén » Productos. Al catálogo salen SÓLO los productos activos y con precio. No se publica uno por uno: '
  + 'si un producto no se vende, se desactiva; si todavía no tiene precio, no está listo para cotizarse.');
flecha();
paso(2, 'Prende el catálogo',
  'Almacén » Productos » Catálogo web. Escribe la dirección (queda «…/c/tu-empresa»), el título y el mensaje de '
  + 'arriba, y palomea «Catálogo en línea». Nace APAGADO a propósito: una página con los precios de la casa se '
  + 'prende cuando alguien lo decide, no por sí sola.');
puntos([
  '«Mostrar precios» se puede apagar, si prefieres que te pregunten el precio.',
  'Un catálogo apagado contesta lo mismo que uno que no existe: el enlace simplemente no abre.',
]);
flecha();
paso(3, 'Reparte el enlace',
  'Botón «Copiar», junto a la dirección. Se manda por WhatsApp, por correo o se imprime: el cliente no necesita '
  + 'darse de alta en nada para verlo.');
flecha();
paso(4, 'El cliente arma su carrito',
  'Busca, elige cantidades, escribe su nombre o razón social, RFC, correo, teléfono y domicilio, y pide la '
  + 'cotización. El mismo producto dos veces es un renglón con más piezas, no dos renglones.');
nota('Dos cosas que pasan por debajo',
  'El PRECIO lo pone el servidor leyendo tu catálogo, no el navegador: nadie puede cotizarse un tractor en un '
  + 'peso. Y el visitante NO queda dado de alta como cliente: sus datos viajan dentro de la cotización. '
  + 'Topes: hasta 30 productos distintos por cotización, y 30 solicitudes por hora.');
flecha();
paso(5, 'La solicitud cae en Cotizaciones',
  'Facturas » Cotizaciones. Nace una cotización ABIERTA con su folio, con la etiqueta «web» y, si quien pidió no '
  + 'está en tu catálogo de clientes, también «cliente nuevo». En las notas quedan su RFC, su correo, su teléfono '
  + 'y lo que escribió.');
flecha();
paso(6, 'Atiéndela',
  'Ábrela: ajusta los renglones, el descuento por renglón (en por ciento), la vigencia, las condiciones y el '
  + 'vendedor. Bájala en PDF para mandársela, o en Excel si quieres las cifras como números.');
puntos([
  'Tope de 50 cotizaciones ABIERTAS por empresa. Ninguna se borra sola: se factura o se cancela.',
]);
flecha();
pregunta('¿Quien pide ya está dado de alta como CLIENTE, con RFC, régimen fiscal y código postal?');
caminos([
  { titulo: 'NO — hay que abrirle expediente', tono: 'ambar',
    pasos: [
      'Facturas » Clientes: dalo de alta con sus datos fiscales (régimen, uso del CFDI y domicilio del SAT).',
      'Regresa a la cotización y sigue en el paso 7.',
    ],
    nota: 'Lo que él escribió en la página no lo ha verificado nadie: por eso llega como nota de la cotización y no como expediente.' },
  { titulo: 'SÍ — ya tiene expediente', tono: 'verde',
    pasos: [
      'La cotización ya quedó ligada a su expediente cuando llegó: se busca por RFC y, si no lo dio, por correo.',
      'Sigue en el paso 7.',
    ] },
]);
doc.y += 12;
flecha();
paso(7, 'Convertirla en factura',
  'Botón «Facturar». Se preguntan dos cosas: a QUÉ CLIENTE se le factura, y QUÉ RENGLONES se facturan '
  + '(casi nunca se aprueba la cotización completa).');
nota('OJO',
  'Los renglones que NO palomees SE QUITAN de la cotización: queda el documento con lo que sí se facturó. '
  + 'Si todavía vas a vender los otros, cierra la ventana y haz otra cotización con ellos ANTES de convertir ésta.',
  'rojo');
flecha();
paso(8, 'Sale la factura en BORRADOR',
  'Nada se timbra todavía. La cotización pasa a FACTURADA y guarda su liga con la factura; la factura trae en sus '
  + 'notas el folio de la cotización. El descuento del renglón BAJA el precio unitario, para que la base y el IVA '
  + 'del CFDI salgan correctos.');
flecha();
paso(9, 'Revísala y tímbrala',
  'Facturas » Facturas: ahí se revisa y se timbra. Hasta ese momento es un CFDI.', 'verde');

/* ═══════════════════════════════════════════════════════════════════════════
   FLUJO 2 — PUNTO DE VENTA: EL CAMBIO DEL PRODUCTO
   ═══════════════════════════════════════════════════════════════════════════ */
doc.addPage();
setFlujo('FLUJO 2 · Cambio de producto en el Punto de Venta');
bandaFlujo(2, 'Cambio de producto en el Punto de Venta',
  'El cliente regresa con algo y quiere otro producto, o quiere su dinero. Son dos caminos distintos, y el '
  + 'programa dice cuál toca ANTES de que el cajero haga nada.');

nota('LA REGLA DE LA CASA',
  'Lo que decide el camino no es la fecha: es el COMPROBANTE. El ticket de mostrador no es comprobante fiscal — '
  + 'entra a la FACTURA GLOBAL del día cuando se cierra la caja. Si el ticket todavía no está en ninguna factura, '
  + 'se corrige el ticket y no se emite nada. Si ya quedó dentro de un CFDI (la global del día, o su propia '
  + 'factura a nombre del cliente), hay un comprobante que dice que se vendió eso, y deshacerlo pide una NOTA DE '
  + 'CRÉDITO. Por eso un ticket de hace tres días cuya caja nunca se cerró va «directo», y uno de hoy que el '
  + 'cliente pidió facturado va con nota.');

paso(1, 'Entra a la pestaña',
  'Punto de Venta » pestaña «Cambios y devoluciones». Arriba, el tablero del día dice cuántos movimientos van y '
  + 'cuántos fueron con nota.');
flecha();
paso(2, 'Busca la venta del cliente',
  'Se busca por el folio del ticket, o por el nombre o la clave del producto, en Hoy / últimos 7 / 30 / 90 días. '
  + 'Cada renglón de la lista ya dice si va directo o si va con nota, y con qué factura.');
flecha();
paso(3, 'Abre el ticket y arma el movimiento',
  'A la IZQUIERDA, lo que regresa el cliente: sólo lo que trae ese ticket, con el precio de ese día. A la '
  + 'DERECHA, lo que se lleva. Si la derecha queda vacía, quiere su dinero. La diferencia se va calculando a la '
  + 'vista, que es lo único que al cajero le urge saber: si cobra o si devuelve.');
flecha();
pregunta('¿Ese ticket ya está dentro de una factura?');
caminos([
  { titulo: 'NO — CAMBIO DIRECTO', tono: 'verde',
    pasos: [
      'Botón «Hacer el cambio» (o «Devolver», si no se lleva nada).',
      'La mercancía que regresa vuelve al MISMO almacén de donde salió.',
      'El ticket se corrige y se vuelve a sumar: si cambió una blusa de $300 por una de $450, el ticket dice $450 y así entra a la global del día.',
      'No se emite ningún comprobante. Si el ticket queda sin productos, se cancela.',
    ],
    nota: 'Es el caso del mismo día, antes del cierre de caja. Cuando los precios son iguales —el mismo artículo en otro color— la caja ni se mueve.' },
  { titulo: 'SÍ — CON NOTA DE CRÉDITO', tono: 'ambar',
    pasos: [
      'Botón «Emitir nota y cambiar» (o «Emitir nota y devolver»).',
      'Se timbra una NOTA DE CRÉDITO tipo 03 «devolución de mercancía», ligada a esa factura, por el importe devuelto.',
      'La mercancía vuelve al MISMO almacén.',
      'Si se lleva otro producto, se le cobra un TICKET NUEVO, que queda ligado a la nota y entra a la global de hoy. Si no, se le devuelven los pesos de la nota.',
    ],
    nota: 'Requisito: la factura de ese ticket tiene que estar TIMBRADA y tener cliente. Si no lo está, se timbra primero en Facturas.' },
]);
doc.y += 12;
flecha();
paso(4, 'La caja',
  'El movimiento lo dice en una línea: «el cliente paga» tanto, «se le devuelve» tanto, o «cambio parejo: no se '
  + 'mueve la caja».');
flecha();
paso(5, 'Queda registrado y ligado',
  'El movimiento aparece en «Cambios y devoluciones» con su folio, y el ticket viejo, la nota de crédito y el '
  + 'ticket nuevo dejan de ser tres cosas sueltas: quedan amarrados. Al abrir otra vez ese ticket se ve lo que ya '
  + 'se movió antes.', 'verde');

nota('OJO',
  'Timbrar es una llamada al SAT y no se puede deshacer. Todo lo que se puede revisar se revisa ANTES '
  + '(que la venta esté facturada y timbrada, que las cantidades no pasen de lo que trae el ticket, que haya '
  + 'existencia de lo que se lleva). Una vez emitida, la nota existe ante el SAT y queda en '
  + 'Facturas » Notas de Crédito.', 'rojo');

/* ═══════════════════════════════════════════════════════════════════════════
   FLUJO 3 — VENTA RÁPIDA
   ═══════════════════════════════════════════════════════════════════════════ */
doc.addPage();
setFlujo('FLUJO 3 · Venta rápida');
bandaFlujo(3, 'Venta rápida',
  'Vender algo que la casa consigue fácil pero que nunca se dio de alta, sin hacer esperar al cliente y sin que '
  + 'el ticket diga una mentira.');

paso(1, 'Dónde está el botón',
  'En el mostrador: Punto de Venta. En la factura: Facturas » Facturas » factura nueva. En las dos pantallas es '
  + 'el botón amarillo «Venta rápida», junto a la búsqueda de productos.');
flecha();
paso(2, 'Captura lo mínimo',
  'Son cinco datos, y cada uno está ahí por una razón:');
puntos([
  '«¿Qué se está vendiendo?» — tal como lo va a leer el cliente en su ticket o en su factura.',
  'Precio de compra — si no se captura en este momento, no se captura nunca, y el margen de esa venta se pierde para siempre.',
  'Precio de venta — debajo te dice cuánto deja y el por ciento, y te avisa en rojo si se está vendiendo por debajo del costo.',
  'Clave del SAT — viene propuesta la genérica 01010101, «No existe en el catálogo», que es la que el Anexo 20 tiene justo para esto. Se puede buscar la propia.',
  'Cantidad.',
]);
flecha();
paso(3, 'Guardar',
  'Se da de alta un producto DE VERDAD, con las mismas validaciones del Anexo 20 que el alta normal, y con su '
  + 'propio SKU: VR-1, VR-2, VR-3…');
flecha();
pregunta('¿Ya había algo con ese mismo nombre y la misma clave del SAT?');
caminos([
  { titulo: 'Era otra venta rápida', tono: 'verde',
    pasos: [
      'Se REUSA ese producto: no se crea un gemelo, que partiría las existencias en dos.',
      'Se le actualizan los precios: es el mismo artículo que se volvió a conseguir, quizá más caro.',
    ] },
  { titulo: 'Era un producto del catálogo', tono: 'ambar',
    pasos: [
      'Se detiene y te dice con qué SKU buscarlo.',
      'No se le cambia el precio: la lista de precios de la casa no se mueve desde el mostrador.',
    ] },
]);
doc.y += 12;
flecha();
paso(4, 'Se agrega solo',
  'El producto cae en el ticket, o en el renglón de la factura, con su cantidad y su precio. Se cobra o se timbra '
  + 'como cualquier otra venta.', 'verde');

nota('OJO — no mueve existencias, a propósito',
  'Ese producto nace sin renglón de almacén: no descuenta inventario y no aparece en el kardex. Es lo correcto, '
  + 'porque esa mercancía no entró por una compra capturada, e inventarle una entrada dejaría el kardex cuadrado '
  + 'contra un documento que no existe. El día que ese producto se compre con factura, la compra lo ingresa como '
  + 'cualquier otro. El costo queda guardado para poder ver el margen.', 'rojo');
nota('Y queda capturado',
  'La próxima vez ya está en el catálogo: Almacén » Productos, buscándolo por su SKU «VR-». Ahí se le pone su '
  + 'clave del SAT de verdad, su unidad y su precio de mayoreo cuando haya tiempo.');

/* ═══════════════════════════════════════════════════════════════════════════
   FLUJO 4 — NIVELES DE PRECIO 1 A 5
   ═══════════════════════════════════════════════════════════════════════════ */
doc.addPage();
setFlujo('FLUJO 4 · Niveles de precio 1 a 5');
bandaFlujo(4, 'Niveles de precio 1 a 5',
  'Cinco escalones de descuento sobre el PRECIO DE LISTA de cada producto: el del que compra cuatro, el del que '
  + 'surte su changarro y el del cliente grande. De arranque son 5%, 7%, 10%, 15% y 20%.');

paso(1, 'Abre los cinco niveles del producto',
  'Almacén » Productos. DOBLE CLIC en la columna «Mayoreo» del renglón del producto; la columna misma lo dice: '
  + '«Mayoreo (doble clic)». Es donde se está mirando cuando surge la pregunta: ¿y a éste cuánto le doy si se '
  + 'lleva la caja?');
puntos([
  'Si el producto todavía no tiene mayoreo, la celda muestra en gris una sugerencia del nivel 1. Es una propuesta: la caja no cobra eso hasta que alguien elige el nivel.',
  'Si sólo tienes permiso de ver productos, el cuadro se abre de vista y no deja guardar.',
]);
flecha();
paso(2, 'Acomoda los escalones',
  'Cada nivel tiene su nombre, su por ciento, su precio y una casilla para prenderlo:');
puntos([
  'Prende sólo los niveles que de verdad uses.',
  'Mueve el POR CIENTO y el precio se recalcula solo.',
  'O escribe el PRECIO redondo que quieres cobrar, y el por ciento sale de ahí. Las dos cosas se usan: unas veces se negocia «te doy el 10%» y otras «te lo dejo en $90».',
]);
nota('El precio que escribes a mano queda marcado',
  'Un precio con el fondo ámbar lo escribiste tú: ése NO se recalcula cuando cambie el precio de lista. Los otros '
  + 'sí se vuelven a sacar de su por ciento. Sin esa marca, subir el precio de lista borraría en silencio el '
  + 'precio que ya negociaste con un cliente.');
flecha();
paso(3, 'Si quieres, deja esos por cientos como los de la casa',
  'Botón «Usar estos % en toda la empresa»: con eso los productos NUEVOS nacen con esos escalones. No cambia los '
  + 'productos que ya existen.');
flecha();
paso(4, 'Di cuál de los cinco es «el mayoreo»',
  'Uno de los cinco se marca como el precio de mayoreo del producto, y ese importe se copia a la columna '
  + '«Mayoreo» — que es el número que lee el resto del sistema: el mostrador, la plantilla de Excel y la factura. '
  + 'En la lista de productos aparece con su etiqueta N1, N2… N5.');
flecha();
paso(5, 'Guarda',
  'Botón «Guardar los niveles». Los otros cuatro escalones quedan ahí como referencia para cotizar.', 'verde');
flecha();
paso(6, 'Cóbrale a cada cliente el nivel que le toca',
  'Hay dos caminos, según dónde se esté vendiendo:');
caminos([
  { titulo: 'Cotizando (lo normal)', tono: 'paso',
    pasos: [
      'Facturas » Cotizaciones: en el renglón del producto, captura el DESCUENTO EN POR CIENTO — que es el nivel que le diste a ese cliente: 5, 7, 10, 15 o 20.',
      'La hoja muestra el importe y el total con el descuento ya aplicado, y así se manda en PDF.',
      'Al convertirla en factura, ese descuento BAJA el precio unitario: la base y el IVA del CFDI salen correctos.',
    ] },
  { titulo: 'En el mostrador', tono: 'gris',
    pasos: [
      'El renglón del ticket arranca al PRECIO DE LISTA del producto.',
      'El precio del renglón se puede cambiar ahí mismo, antes de cobrar: ahí se le pone el precio del nivel que le toca.',
    ] },
]);
doc.y += 12;
nota('OJO — lo que hoy NO pasa solo',
  'El nivel no se guarda en el expediente del cliente: no existe todavía un «este cliente es nivel 3» que el '
  + 'sistema aplique por su cuenta. Y el mostrador tampoco brinca solo al precio de mayoreo por la cantidad: el '
  + 'cuadro de niveles dice «el mostrador cobrará tanto a partir de 4 piezas», pero hoy quien cobra es el que '
  + 'pone el precio. Mientras eso no se programe, el nivel se aplica de dos maneras: capturando el por ciento en '
  + 'la cotización, o escribiendo el precio en el renglón del ticket.', 'rojo');

/* ═══════════════════════════════════════════════════════════════════════════
   DÓNDE ESTÁ CADA COSA
   ═══════════════════════════════════════════════════════════════════════════ */
hojaTitulo('Dónde está cada cosa');
tabla([
  ['Configurar el catálogo web', 'Almacén » Productos » Catálogo web'],
  ['El catálogo que ve el cliente', 'El enlace «…/c/tu-empresa» — sin usuario ni contraseña'],
  ['Cotizaciones (las de la casa y las que llegan por la web)', 'Facturas » Cotizaciones'],
  ['Facturas y timbrado', 'Facturas » Facturas'],
  ['Dar de alta un cliente con sus datos fiscales', 'Facturas » Clientes'],
  ['Notas de crédito emitidas', 'Facturas » Notas de Crédito'],
  ['Vender en el mostrador', 'Punto de Venta » pestaña «Vender»'],
  ['Las ventas de hoy', 'Punto de Venta » pestaña «Ventas de hoy»'],
  ['Cambios y devoluciones', 'Punto de Venta » pestaña «Cambios y devoluciones»'],
  ['Venta rápida', 'Botón amarillo, en Punto de Venta y en la factura nueva'],
  ['Productos y la columna Mayoreo', 'Almacén » Productos'],
  ['Los cinco niveles de un producto', 'Doble clic en la columna «Mayoreo» de ese producto'],
]);

doc.y += 10;
nota('Si algo de estas hojas no coincide con la pantalla',
  'Esta guía se genera del propio sistema. Cuando una pantalla cambie, se vuelve a generar con '
  + '«node scripts/guia-flujos-pdf.mjs».');

cerrar();
