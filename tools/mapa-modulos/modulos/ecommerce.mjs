/**
 * COMERCIO ELECTRÓNICO — leído de backend/src/modules/ecommerce (tiendas,
 * storefront público, Mercado Pago, fulfillment, cupones, envíos, reportes) y
 * del submenú del Layout.
 */

export const modulo = {
  clave: 'ecommerce',
  titulo: 'COMERCIO ELECTRÓNICO',
  icono: '🛍️',
  color: '#a21caf',
  colorSuave: '#fdf4ff',
  borde: '#f0abfc',
  subtitulo: 'Tienda pública · Pedidos · Pagos · Cupones · Clientes web',
  derecha: [
    {
      icono: '🏪', titulo: 'La tienda', hojas: [
        'Varias tiendas por empresa, cada una con su dirección propia',
        'El comprador entra sin registrarse ni iniciar sesión',
        'Catálogo con fotos, categorías y existencias',
        'Vista previa antes de publicar',
      ],
    },
    {
      icono: '💳', titulo: 'Cobrar', hojas: [
        'Pago alojado: el comprador paga en el sitio de la pasarela',
        'La tienda nunca ve los datos de la tarjeta',
        'Cupones y promociones por código',
        'Costos de envío configurables',
      ],
    },
  ],
  izquierda: [
    {
      icono: '📦', titulo: 'El pedido pagado', hojas: [
        'Al pagar: pedido, factura y póliza, en cadena',
        'Reusa el mismo motor de facturación de siempre',
        'Descuenta del mismo inventario del almacén',
        'Seguimiento del pedido hasta la entrega',
      ],
    },
    {
      icono: '👥', titulo: 'Clientes web', hojas: [
        'Compradores de la tienda, separados del catálogo fiscal',
        'Sus datos de facturación cuando piden factura',
        'Reportes de ventas web, exportables',
      ],
    },
    {
      icono: '🔒', titulo: 'Aislamiento', hojas: [
        'El grupo de comercio electrónico ve SÓLO la tienda',
        'Todo lo demás de NEXO queda escondido para ese usuario',
        'La tienda cuelga de una empresa que ya existe',
      ],
    },
  ],
};

export const flujo = {
  clave: 'ecommerce',
  titulo: 'Cómo lo hace — del carrito a la póliza',
  carriles: [
    {
      titulo: 'LA COMPRA',
      pasos: [
        { icono: '🌐', texto: 'Entra a la tienda', tipo: 'inicio',
          rama: { icono: '🔓', texto: 'sin cuenta ni inicio de sesión', tipo: 'nota' } },
        { icono: '🛒', texto: 'Arma el carrito', tipo: 'proceso' },
        { icono: '🏷️', texto: '¿Trae cupón?', tipo: 'decision' },
        { icono: '🚚', texto: 'Elige envío', tipo: 'proceso' },
        { icono: '💳', texto: 'Paga en la pasarela', tipo: 'fin' },
      ],
    },
    {
      titulo: 'CUANDO EL PAGO SE CONFIRMA',
      pasos: [
        { icono: '✅', texto: 'Aviso de pago', tipo: 'inicio' },
        { icono: '📋', texto: 'Se cierra el pedido', tipo: 'proceso' },
        { icono: '🧾', texto: 'Se emite la factura', tipo: 'proceso',
          rama: { icono: '♻️', texto: 'el mismo motor de facturación', tipo: 'nota' } },
        { icono: '📉', texto: 'Descuenta inventario', tipo: 'proceso' },
        { icono: '📔', texto: 'Póliza de la venta', tipo: 'fin' },
      ],
    },
    {
      titulo: 'DESPUÉS DE LA VENTA',
      pasos: [
        { icono: '📦', texto: 'Preparar el pedido', tipo: 'inicio' },
        { icono: '🚚', texto: 'Enviar', tipo: 'proceso' },
        { icono: '🙋', texto: '¿Pidió factura?', tipo: 'decision',
          rama: { icono: '🧾', texto: 'con sus datos fiscales', tipo: 'nota' } },
        { icono: '📊', texto: 'Reportes de la tienda', tipo: 'fin' },
      ],
    },
  ],
  pie: [
    { icono: '💳', texto: 'El cobro es alojado: la tarjeta se captura en el sitio de la pasarela, no en la tienda' },
    { icono: '♻️', texto: 'No hay un segundo inventario ni un segundo motor de facturas: son los del sistema' },
    { icono: '🔒', texto: 'Quien atiende la tienda ve la tienda y nada más del sistema' },
  ],
};

export const tabla = {
  clave: 'ecommerce',
  titulo: 'Referencia rápida — Comercio electrónico',
  filas: [
    ['🏪 Tiendas', 'Dónde compra el público.',
     'Varias tiendas por empresa, cada una identificada por su propia dirección. La tienda pública no pide registro: el comprador entra, ve y compra.'],
    ['📦 Catálogo web', 'Qué se muestra.',
     'Productos con fotos y categorías tomados del catálogo de la empresa; el precio lo pone el servidor, nunca la página.'],
    ['🏷️ Cupones', 'Promociones por código.',
     'Códigos de descuento por empresa que el comprador captura al pagar.'],
    ['🚚 Envíos', 'Cuánto cuesta llevarlo.',
     'Costos configurables que se suman al total antes del pago.'],
    ['💳 Pago', 'Cómo se cobra.',
     'Checkout alojado: se crea una preferencia y el comprador paga en el sitio de la pasarela, de modo que los datos de la tarjeta nunca pasan por la tienda.'],
    ['⚙️ Pedido pagado', 'Lo que ocurre al confirmarse.',
     'Pedido, factura y póliza en cadena: reutiliza el motor de facturación existente creando un CFDI de ingreso con los productos del pedido, y descuenta del mismo inventario del almacén.'],
    ['👥 Clientes web', 'Quién compró.',
     'Los compradores viven aparte del catálogo fiscal de clientes; cuando piden factura, se liga su expediente.'],
    ['📊 Reportes', 'Cómo va la tienda.',
     'Ventas y pedidos de la tienda, con exportación.'],
    ['🔒 Aislamiento', 'Quién puede entrar.',
     'Hay un grupo de trabajo que sólo ve el comercio electrónico: el resto del sistema queda escondido para ese usuario, aunque la tienda cuelgue de una empresa que ya opera en NEXO.'],
  ],
};
