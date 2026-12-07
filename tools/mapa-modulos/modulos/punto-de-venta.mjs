/**
 * PUNTO DE VENTA — leído de backend/src/modules/pos (venta, factura global,
 * cambios y devoluciones) y de la pantalla /pos.
 */

export const modulo = {
  clave: 'pos',
  titulo: 'PUNTO DE VENTA',
  icono: '🧮',
  color: '#9d174d',
  colorSuave: '#fdf2f8',
  borde: '#f9a8d4',
  subtitulo: 'Mostrador · Factura global · Cambios y devoluciones · Niveles de precio',
  derecha: [
    {
      icono: '🛒', titulo: 'Vender', hojas: [
        'Descuenta el inventario en el momento, en la misma transacción',
        'Lector de código de barras por USB',
        'Combos que se escriben: cliente y producto no se recorren',
        'Venta rápida: alta al vuelo con clave genérica del SAT',
        'La venta rápida no mueve existencias, a propósito',
      ],
    },
    {
      icono: '💲', titulo: 'Precios', hojas: [
        'Cinco niveles por producto: 5, 7, 10, 15 y 20 %',
        'Doble clic en Mayoreo abre el cuadro de niveles',
        'El mayoreo se aplica solo a partir de la cantidad configurada',
        'El precio escrito a mano se respeta y no se recalcula',
      ],
    },
    {
      icono: '🧾', titulo: 'Comprobar', hojas: [
        'Ticket impreso: Web Serial, WebUSB o la impresora del sistema',
        'Factura individual a quien la pide en el momento',
        'Factura global del día: público en general con su periodo',
      ],
    },
  ],
  izquierda: [
    {
      icono: '↩️', titulo: 'Cambios y devoluciones', hojas: [
        'Lo que decide el camino es el comprobante, no la fecha',
        'Mismo día sin factura: cambio directo, sin documento',
        'Ya facturado: nota de crédito ligada al ticket',
        'La mercancía que regresa vuelve al almacén',
      ],
    },
    {
      icono: '🚫', titulo: 'Cuando no alcanza', hojas: [
        'La empresa decide si se puede vender sin existencia',
        'Si se bloquea, la venta se rechaza completa',
        'Si se permite, el faltante queda registrado en el kardex',
        'Cancelar una venta devuelve lo que de verdad se descontó',
      ],
    },
    {
      icono: '🏬', titulo: 'Caja y almacén', hojas: [
        'El cajero con almacén asignado no puede elegir otro',
        'Evita descontar del almacén equivocado',
        'Corte del día contra lo cobrado',
      ],
    },
  ],
};

export const flujo = {
  clave: 'pos',
  titulo: 'Cómo lo hace — del mostrador al comprobante',
  carriles: [
    {
      titulo: 'LA VENTA',
      pasos: [
        { icono: '📷', texto: 'Escanea o busca', tipo: 'inicio',
          rama: { icono: '⚡', texto: 'o se da de alta al vuelo', tipo: 'nota' } },
        { icono: '💲', texto: '¿Cuántas piezas?', tipo: 'decision',
          rama: { icono: '📦', texto: 'desde cierta cantidad, precio de mayoreo', tipo: 'nota' } },
        { icono: '🧮', texto: 'Cobra', tipo: 'proceso' },
        { icono: '📉', texto: 'Descuenta existencia', tipo: 'proceso',
          rama: { icono: '🚫', texto: 'o se rechaza si no alcanza', tipo: 'alerta' } },
        { icono: '🧾', texto: 'Ticket', tipo: 'fin' },
      ],
    },
    {
      titulo: 'EL COMPROBANTE FISCAL',
      pasos: [
        { icono: '🙋', texto: '¿Pide factura?', tipo: 'decision' },
        { icono: '🧾', texto: 'Factura individual', tipo: 'proceso',
          rama: { icono: '👤', texto: 'con los datos de su CFDI', tipo: 'nota' } },
        { icono: '🌐', texto: 'Si no, a la global', tipo: 'proceso',
          rama: { icono: '📅', texto: 'público en general, periodo diario', tipo: 'nota' } },
        { icono: '📮', texto: 'Se timbra', tipo: 'proceso' },
        { icono: '📔', texto: 'Póliza de la venta', tipo: 'fin' },
      ],
    },
    {
      titulo: 'SI REGRESAN LA MERCANCÍA',
      pasos: [
        { icono: '↩️', texto: 'Vuelve el cliente', tipo: 'inicio' },
        { icono: '🧾', texto: '¿Ya se facturó?', tipo: 'decision',
          rama: { icono: '🤝', texto: 'el servidor decide, no el mostrador', tipo: 'nota' } },
        { icono: '🔄', texto: 'Cambio directo', tipo: 'proceso',
          rama: { icono: '📄', texto: 'mismo día, sin documento', tipo: 'nota' } },
        { icono: '📉', texto: 'O nota de crédito', tipo: 'proceso' },
        { icono: '🏭', texto: 'Regresa al almacén', tipo: 'fin' },
      ],
    },
  ],
  pie: [
    { icono: '⚡', texto: 'La venta rápida nace sin renglón de existencias: por eso no descuadra el inventario' },
    { icono: '🏬', texto: 'El cajero con almacén asignado no puede elegir otro: así no se descuenta del equivocado' },
    { icono: '📑', texto: 'La vía de una devolución la decide el comprobante que exista, no la fecha' },
  ],
};

export const tabla = {
  clave: 'pos',
  titulo: 'Referencia rápida — Punto de venta',
  filas: [
    ['🛒 Venta de mostrador', 'Cobrar y entregar.',
     'Descuenta el inventario al momento, en la misma transacción de la venta: no hay un segundo paso que pueda quedarse a medias.'],
    ['📷 Código de barras', 'Capturar sin teclear.',
     'Lector USB contra el código de barras del producto, que ya vive en el catálogo; la búsqueda también acepta nombre, clave o clave del SAT.'],
    ['⚡ Venta rápida', 'Vender algo que no está en el catálogo.',
     'Captura descripción, costo y precio, le pone clave del SAT genérica y unidad, y lo deja listo para cobrar o facturar. Nace sin renglón de existencias, así que no mueve inventario.'],
    ['💲 Niveles de precio', 'Cuánto cuesta según cuánto lleve.',
     'Cinco escalones por producto con porcentajes editables —5, 7, 10, 15 y 20 % de arranque—; se abren con doble clic en la columna de mayoreo. El precio escrito a mano se marca y ya no se recalcula al cambiar el de lista.'],
    ['🧾 Factura individual', 'Al que la pide en el momento.',
     'Se arma desde el mismo ticket con los datos fiscales del cliente y se timbra como cualquier otra factura.'],
    ['🌐 Factura global', 'Todo lo demás del día.',
     'Agrupa las ventas al público en general con el nodo de Información Global obligatorio: régimen 616, uso S01 y periodicidad; en el punto de venta la periodicidad es diaria.'],
    ['🖨️ Impresión', 'El ticket en papel.',
     'Intenta por Web Serial, luego por WebUSB y al final por la impresión del sistema, porque no todas las impresoras se dejan hablar igual desde el navegador.'],
    ['↩️ Cambios y devoluciones', 'Cuando regresan la mercancía.',
     'La vía la decide el comprobante: si no hay factura y es el mismo día, es un cambio directo sin documento; si ya se facturó, sale una nota de crédito ligada al ticket. La decisión la toma el servidor.'],
    ['🚫 Venta sin existencia', 'Qué pasa si no alcanza.',
     'La empresa configura si se bloquea o se permite. Bloqueada, la venta se rechaza completa; permitida, se descuenta lo disponible y el faltante queda visible en el kardex.'],
    ['🏬 Caja y almacén', 'De dónde sale lo que se vende.',
     'Si el cajero tiene almacén asignado, no puede elegir otro: evita descontar del almacén equivocado en una empresa con varias sucursales.'],
  ],
};
