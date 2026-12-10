/**
 * El CONTENIDO del mapa: lo que hace cada módulo y cómo lo hace.
 *
 * Todo lo de aquí está leído del código de GDM NEXO (rutas, servicios y sus
 * comentarios), no supuesto: cada rama corresponde a funciones que existen.
 */

import { MODULOS_EXTRA, FLUJOS_EXTRA, TABLAS_EXTRA } from './modulos/indice.mjs';

const MODULOS_BASE = [
  /* ═══════════════════════════ FACTURACIÓN ═══════════════════════════ */
  {
    clave: 'facturacion',
    titulo: 'FACTURACIÓN',
    icono: '🧾',
    color: '#b45309',
    colorSuave: '#fffbeb',
    borde: '#fcd34d',
    subtitulo: 'Facturas · Cotizaciones · Notas de crédito · Complementos de pago · Clientes',
    derecha: [
      {
        icono: '🧾', titulo: 'Emitir', hojas: [
          'Captura: cliente, conceptos e impuestos del preset',
          'Serie y folio consecutivos por empresa',
          'Moneda y tipo de cambio CONGELADOS al emitir',
          'Nace en BORRADOR: se revisa antes de timbrar',
          'Descuento POR RENGLÓN por escalón de mayoreo (N1…N5)',
          'El descuento baja la base: IVA sobre el importe ya descontado',
          'Desde una cotización aprobada, renglón por renglón',
          'Factura global del día del mostrador (616 · S01)',
          'Autofacturación: el emisor es el enajenante (622)',
        ],
      },
      {
        icono: '📮', titulo: 'Timbrar', hojas: [
          'Arma el JSON del Anexo 20 (no XML a mano)',
          'El PAC sella con el CSD de su bóveda y timbra',
          'Ambiente por empresa: PRUEBAS o PRODUCCIÓN',
          'Revisa decimales y tolerancia ANTES de mandar',
          'Guarda UUID, sellos del SAT y XML timbrado',
          'Descuenta un timbre del paquete contratado',
        ],
      },
      {
        icono: '📤', titulo: 'Entregar', hojas: [
          'PDF en 6 formatos elegibles por empresa',
          'XML timbrado para el cliente y su contador',
          'Previsualización del PDF antes de timbrar',
          'Correo con el texto de la casa y el depósito',
        ],
      },
      {
        icono: '💵', titulo: 'Cobrar', hojas: [
          'Complemento de pago tipo P (obligado en PPD)',
          'Tipo de cambio del día en que entró el dinero',
          'Multimoneda: EquivalenciaDR por documento',
          'Pone el saldo en PARCIAL o PAGADA, solo',
          'PUE ya está pagada: nunca es cuenta por cobrar',
          'Cobranza detallada y saldos por cliente',
        ],
      },
    ],
    izquierda: [
      {
        icono: '📉', titulo: 'Corregir', hojas: [
          'Nota de crédito tipo E: 01 descuento, 03 devolución',
          'Nunca puede exceder el saldo de la factura',
          'Si el PAC la rechaza, la nota NO se guarda',
          'Se aplica como pago: el saldo queda al día',
          'La 03 regresa la mercancía al almacén',
        ],
      },
      {
        icono: '🚫', titulo: 'Cancelar', hojas: [
          'Motivo del SAT obligatorio: 01, 02, 03 o 04',
          'El 01 exige el UUID que la sustituye',
          'Consulta del estatus REAL ante el SAT',
          'Devuelve la mercancía al inventario',
        ],
      },
      {
        icono: '👥', titulo: 'Catálogos del ciclo', hojas: [
          'Clientes: RFC, régimen, CP y uso del CFDI',
          'Revisión contra la lista 69-B del SAT',
          'Proveedores (el mismo catálogo que Compras)',
          'Tipos de cambio de Banxico y su diferencia',
          'Productos, claves SAT y niveles de precio',
        ],
      },
      {
        icono: '📚', titulo: 'Se contabiliza solo', hojas: [
          'Venta → ingreso 401 contra el cliente',
          'PPD: el IVA nace en 209 (trasladado no cobrado)',
          'El cobro lo pasa a 208; en PUE nace ahí',
          'Un CFDI = una póliza (el UUID es único)',
          'Cuadre garantizado por la base, no por el código',
        ],
      },
    ],
  },

  /* ═══════════════════════════ COMPRAS ═══════════════════════════ */
  {
    clave: 'compras',
    titulo: 'COMPRAS',
    icono: '🛒',
    color: '#047857',
    colorSuave: '#ecfdf5',
    borde: '#6ee7b7',
    subtitulo: 'Faltantes · Órdenes de compra · Recibir XML · Proveedores',
    derecha: [
      {
        icono: '🚨', titulo: 'Detectar qué falta', hojas: [
          'AGOTADO: existencia en cero o negativa',
          'BAJO: en o por debajo del mínimo configurado',
          'CERCA: a pocas piezas de tocar el mínimo',
          'PROYECTADO: llegará al mínimo en ≤ 15 días',
          'Parte del stock real, no de la proyección',
          'No genera nada: sólo informa',
        ],
      },
      {
        icono: '📝', titulo: 'Proponer la compra', hojas: [
          'Una orden de cotización POR ALMACÉN',
          'Propone cantidad y proveedor sugerido',
          'Un producto con orden abierta no se repropone',
          'Corre a mano o por tarea programada',
        ],
      },
      {
        icono: '📄', titulo: 'La orden', hojas: [
          'PENDIENTE → COTIZADA → APROBADA → COMPRADA',
          'Aprobar exige administrador o gerente',
          'IVA de lista cerrada: 16 %, 8 % o 0 %',
          'Cambio de proveedor y de estado con validación',
          'Registro de la factura del proveedor',
        ],
      },
    ],
    izquierda: [
      {
        icono: '📥', titulo: 'Recibir', hojas: [
          'Recepción parcial o total desde la orden',
          'La entrada la hace el motor de inventario',
          'Recibir el XML del proveedor: lee y previsualiza',
          'Duplicado detectado por huella del archivo',
          'Da de alta proveedor y productos que falten',
          'Preregistro del proveedor cuando falta su RFC',
        ],
      },
      {
        icono: '🔗', titulo: 'Cerrar el círculo', hojas: [
          'El XML abona la orden renglón por renglón',
          'Llegó todo → RECIBIDA; una parte → PARCIAL',
          'Exige el MISMO proveedor para no cerrar la ajena',
          'Si el enlace falla, la recepción NO se pierde',
        ],
      },
      {
        icono: '💰', titulo: 'Costo y contabilidad', hojas: [
          'Costo promedio ponderado en cada entrada',
          'Guarda el último costo y sus capas',
          'Compra → inventario 115 o gasto 601',
          'IVA acreditable 119.01',
          'Memoria por RFC: aprende cómo se codificó antes',
        ],
      },
    ],
  },

  /* ═══════════════════════════ ALMACÉN ═══════════════════════════ */
  {
    clave: 'almacen',
    titulo: 'ALMACÉN',
    icono: '🏭',
    color: '#1d4ed8',
    colorSuave: '#eff6ff',
    borde: '#93c5fd',
    subtitulo: 'Existencias · Productos · Almacenes · Inventario físico · Kardex',
    derecha: [
      {
        icono: '📊', titulo: 'Existencias', hojas: [
          'Cuánto hay, en qué almacén y cuánto vale',
          'Mínimos y máximos por producto y almacén',
          'Aviso en rojo cuando está en o bajo el mínimo',
          'Búsqueda por nombre, clave, SAT o código de barras',
        ],
      },
      {
        icono: '🔄', titulo: 'Movimientos', hojas: [
          'UN SOLO motor escribe existencias (regla de oro)',
          'Entradas: compra, devolución de cliente, inicial',
          'Salidas: venta, devolución a proveedor, merma, robo',
          'Traspaso entre almacenes: sale y entra, atado',
          'Ajuste manual con motivo obligatorio',
          'Nunca queda en negativo: lo impide la base',
        ],
      },
      {
        icono: '📒', titulo: 'Kardex', hojas: [
          'La historia de un producto en un mes',
          'Saldo inicial RECALCULADO de los movimientos',
          'Cada renglón con el documento que lo respalda',
          'Un movimiento no se edita: se corrige con otro',
          'Un mes cerrado da siempre el mismo resultado',
        ],
      },
    ],
    izquierda: [
      {
        icono: '📋', titulo: 'Inventario físico', hojas: [
          'Abrir: congela la existencia del sistema',
          'Capturar: lo que se contó en el anaquel',
          'Cerrar: ajusta contra el stock ACTUAL',
          'El reporte compara congelado contra contado',
          'Se puede cancelar sin tocar existencias',
        ],
      },
      {
        icono: '💵', titulo: 'Valuación y reportes', hojas: [
          'Valor del inventario, consolidado y por almacén',
          'Foto mensual idempotente: repetirla no duplica',
          'Historial del valor mes por mes',
          'Rotación y productos que exigen conteo',
          'Exporta a Excel y a PDF',
        ],
      },
      {
        icono: '🏬', titulo: 'Almacenes y productos', hojas: [
          'Alta, cambio y baja de almacenes',
          'Almacén por omisión si la empresa tiene uno',
          'Cajero con caja fija: no puede elegir almacén',
          'Productos: claves SAT, código de barras, fotos',
          'Niveles de precio del 1 al 5 y catálogo web',
        ],
      },
    ],
  },
];

export const MODULOS = [...MODULOS_BASE, ...MODULOS_EXTRA];

/* ═══════════════════════════════════════════════════════════════════════
   LOS FLUJOS — tres carriles por módulo, de izquierda a derecha
   ═══════════════════════════════════════════════════════════════════════ */

const FLUJOS_BASE = [
  {
    clave: 'facturacion',
    titulo: 'Cómo lo hace — del pedido al cobro',
    carriles: [
      {
        titulo: 'EMITIR Y TIMBRAR',
        pasos: [
          { icono: '👤', texto: 'Pedido del cliente', tipo: 'inicio' },
          { icono: '🧾', texto: 'Factura en BORRADOR', tipo: 'proceso',
            rama: { icono: '📝', texto: 'o desde una cotización', tipo: 'doc' } },
          { icono: '🔍', texto: '¿Cuadra el Anexo 20?', tipo: 'decision',
            rama: { icono: '⚠️', texto: 'No: dice qué falta y no manda', tipo: 'alerta' } },
          { icono: '📮', texto: 'El PAC sella y timbra', tipo: 'proceso',
            rama: { icono: '🔐', texto: 'CSD en la bóveda del PAC', tipo: 'nota' } },
          { icono: '✅', texto: 'UUID + sellos + XML', tipo: 'dato' },
          { icono: '📤', texto: 'PDF, XML y correo', tipo: 'fin' },
        ],
      },
      {
        titulo: 'COBRAR',
        pasos: [
          { icono: '💳', texto: '¿PUE o PPD?', tipo: 'decision',
            rama: { icono: '💰', texto: 'PUE: pagada de origen, nunca es cuenta por cobrar', tipo: 'fin' } },
          { icono: '🏦', texto: 'PPD: entra el dinero', tipo: 'proceso' },
          { icono: '💵', texto: 'Complemento de pago P', tipo: 'proceso',
            rama: { icono: '🪙', texto: 'TC del día del pago', tipo: 'nota' } },
          { icono: '📊', texto: 'Saldo: PARCIAL o PAGADA', tipo: 'dato' },
          { icono: '📚', texto: 'IVA 209 → 208', tipo: 'fin' },
        ],
      },
      {
        titulo: 'CORREGIR O CANCELAR',
        pasos: [
          { icono: '❓', texto: '¿Error o devolución?', tipo: 'decision' },
          { icono: '📉', texto: 'Nota de crédito E', tipo: 'proceso',
            rama: { icono: '📦', texto: 'La 03 regresa mercancía', tipo: 'nota' } },
          { icono: '🚫', texto: 'Cancelar con motivo 01-04', tipo: 'proceso',
            rama: { icono: '🔁', texto: 'El 01 pide su sustituta', tipo: 'nota' } },
          { icono: '🛰️', texto: 'Estatus real en el SAT', tipo: 'dato' },
          { icono: '📚', texto: 'Póliza y saldo al día', tipo: 'fin' },
        ],
      },
    ],
    pie: [
      { icono: '📚', texto: 'Cada CFDI genera su póliza, con cuadre garantizado por la base' },
      { icono: '📦', texto: 'La venta descuenta existencias; la cancelación las devuelve' },
      { icono: '🎫', texto: 'Cada timbre se descuenta del paquete y queda registrado' },
    ],
  },

  {
    clave: 'compras',
    titulo: 'Cómo lo hace — del faltante a la mercancía en el anaquel',
    carriles: [
      {
        titulo: 'DETECTAR Y PEDIR',
        pasos: [
          { icono: '📊', texto: 'Existencias y mínimos', tipo: 'inicio' },
          { icono: '🚨', texto: 'Faltantes por urgencia', tipo: 'proceso',
            rama: { icono: '⏳', texto: 'agotado · bajo · cerca · 15 días', tipo: 'nota' } },
          { icono: '📝', texto: 'Una orden por almacén', tipo: 'proceso',
            rama: { icono: '🔒', texto: 'Con orden abierta, no repite', tipo: 'nota' } },
          { icono: '🚚', texto: 'Proveedor y cantidad sugeridos', tipo: 'dato' },
          { icono: '✍️', texto: 'Cotizada → Aprobada', tipo: 'decision',
            rama: { icono: '👔', texto: 'Aprueba ADMIN o gerente', tipo: 'nota' } },
          { icono: '🛒', texto: 'Comprada', tipo: 'fin' },
        ],
      },
      {
        titulo: 'RECIBIR',
        pasos: [
          { icono: '📥', texto: 'Llega la mercancía', tipo: 'inicio' },
          { icono: '📄', texto: 'XML del proveedor', tipo: 'doc',
            rama: { icono: '🔎', texto: 'Huella SHA-256: no se repite', tipo: 'nota' } },
          { icono: '👀', texto: 'Previsualiza y confirma', tipo: 'decision',
            rama: { icono: '➕', texto: 'Da de alta lo que falte', tipo: 'nota' } },
          { icono: '📦', texto: 'ENTRADA al almacén', tipo: 'proceso',
            rama: { icono: '⚖️', texto: 'Costo promedio ponderado', tipo: 'nota' } },
          { icono: '🔗', texto: 'Abona la orden', tipo: 'proceso' },
          { icono: '✅', texto: 'RECIBIDA o PARCIAL', tipo: 'fin' },
        ],
      },
      {
        titulo: 'PAGAR Y CONTABILIZAR',
        pasos: [
          { icono: '📚', texto: 'Compra → 115 o 601', tipo: 'proceso' },
          { icono: '🧮', texto: 'IVA acreditable 119.01', tipo: 'dato' },
          { icono: '🧠', texto: 'Memoria por RFC', tipo: 'proceso',
            rama: { icono: '💡', texto: 'Aprende de lo ya codificado', tipo: 'nota' } },
          { icono: '🏦', texto: 'Programación de pago', tipo: 'proceso' },
          { icono: '🤝', texto: 'Conciliación bancaria', tipo: 'fin' },
        ],
      },
    ],
    pie: [
      { icono: '🚫', texto: 'Si el enlace con la orden falla, la recepción y el inventario NO se pierden' },
      { icono: '🧾', texto: 'El XML recibido se guarda completo: es la fuente de verdad del gasto' },
      { icono: '🔄', texto: 'La entrada pasa por el mismo motor que todo lo demás del almacén' },
    ],
  },

  {
    clave: 'almacen',
    titulo: 'Cómo lo hace — un solo motor para todas las existencias',
    carriles: [
      {
        titulo: 'TODO MOVIMIENTO PASA POR AQUÍ',
        pasos: [
          { icono: '🧾', texto: 'Venta o factura', tipo: 'inicio',
            rama: { icono: '🛒', texto: 'Mostrador, compra, traspaso…', tipo: 'nota' } },
          { icono: '🔐', texto: 'Aparta el renglón del stock', tipo: 'proceso',
            rama: { icono: '👥', texto: 'Dos cajas a la vez no se pisan', tipo: 'nota' } },
          { icono: '🚦', texto: '¿Alcanza la existencia?', tipo: 'decision',
            rama: { icono: '⛔', texto: 'Nunca queda en negativo', tipo: 'alerta' } },
          { icono: '🔄', texto: 'Escribe la existencia', tipo: 'proceso' },
          { icono: '⚖️', texto: 'Recalcula el costo promedio', tipo: 'proceso' },
          { icono: '📒', texto: 'Queda en el kardex', tipo: 'fin' },
        ],
      },
      {
        titulo: 'INVENTARIO FÍSICO',
        pasos: [
          { icono: '📋', texto: 'Abrir el conteo', tipo: 'inicio',
            rama: { icono: '📷', texto: 'Congela lo que dice el sistema', tipo: 'nota' } },
          { icono: '✍️', texto: 'Capturar lo contado', tipo: 'proceso' },
          { icono: '🔍', texto: 'Diferencias a la vista', tipo: 'dato' },
          { icono: '👔', texto: '¿Se autoriza el ajuste?', tipo: 'decision' },
          { icono: '🔄', texto: 'Ajusta contra el stock de HOY', tipo: 'proceso',
            rama: { icono: '⏱️', texto: 'Pudo haber ventas entre medias', tipo: 'nota' } },
          { icono: '✅', texto: 'Queda lo que se contó', tipo: 'fin' },
        ],
      },
      {
        titulo: 'VALUACIÓN Y REPORTES',
        pasos: [
          { icono: '💵', texto: 'Valor del inventario', tipo: 'inicio' },
          { icono: '📷', texto: 'Foto mensual', tipo: 'proceso',
            rama: { icono: '♻️', texto: 'Repetirla no duplica el mes', tipo: 'nota' } },
          { icono: '📈', texto: 'Historial y rotación', tipo: 'dato' },
          { icono: '📋', texto: 'Qué exige conteo', tipo: 'dato' },
          { icono: '📤', texto: 'Excel y PDF', tipo: 'fin' },
        ],
      },
    ],
    pie: [
      { icono: '🥇', texto: 'Regla de oro: ningún módulo escribe existencias por su cuenta' },
      { icono: '🧱', texto: 'El kardex es inmutable: una corrección es otro movimiento' },
      { icono: '🏢', texto: 'Producto y almacén se validan siempre contra la empresa activa' },
    ],
  },
];

export const FLUJOS = [...FLUJOS_BASE, ...FLUJOS_EXTRA];

/* ═══════════════════════════════════════════════════════════════════════
   LAS TABLAS — función · qué hace · cómo lo hace
   ═══════════════════════════════════════════════════════════════════════ */

const TABLAS_BASE = [
  {
    clave: 'facturacion',
    titulo: 'Referencia rápida — Facturación',
    filas: [
      ['🧾 Nueva factura', 'Arma el CFDI de ingreso con sus conceptos e impuestos.',
       'Toma los impuestos del preset del producto o del cliente; congela el tipo de cambio; redondea con el MISMO criterio que el constructor del CFDI para que no se separe un centavo del SAT.'],
      ['📝 Convertir cotización', 'Pasa a factura los renglones aprobados.',
       'Usa el mismo creador de facturas (no hay un segundo camino); el descuento del renglón baja el PRECIO UNITARIO para no timbrar un IVA sobre base sin descontar.'],
      ['🌐 Factura global', 'Agrupa las ventas del mostrador del día.',
       'Al público en general (XAXX…) le fuerza el nodo de Información Global con régimen 616, uso S01 y el periodo; en el punto de venta es diaria.'],
      ['🌾 Autofacturación', 'Factura por cuenta del enajenante.',
       'El emisor es el enajenante registrado (régimen 622); la pantalla captura y previsualiza, y el timbrado queda restringido.'],
      ['📮 Timbrar', 'Convierte la factura en CFDI con validez fiscal.',
       'Serializa al JSON del Anexo 20 y lo manda al PAC, que sella con el CSD de su bóveda y timbra ante el SAT; devuelve UUID, sellos y XML. Ambiente PRUEBAS o PRODUCCIÓN por empresa.'],
      ['🚫 Cancelar', 'Deja sin efectos un CFDI ya timbrado.',
       'Exige motivo del catálogo del SAT (01 a 04); el 01 pide el UUID que la sustituye. El estatus real se consulta al SAT, no se supone.'],
      ['📉 Nota de crédito', 'Corrige o recibe una devolución.',
       'CFDI tipo E con relación 01 (descuento/bonificación) o 03 (devolución de mercancía); no puede exceder el saldo, se aplica como pago y la 03 regresa la mercancía al almacén.'],
      ['💵 Complemento de pago', 'Acredita el cobro de una factura PPD.',
       'CFDI tipo P con el tipo de cambio del día en que entró el dinero; multimoneda con EquivalenciaDR. Al aplicarse deja la factura en PARCIAL o PAGADA.'],
      ['📋 Cobranza', 'Dice quién debe y cuánto.',
       'Suma facturas menos pagos y notas de crédito, excluyendo las PUE —que nacieron pagadas— y las canceladas.'],
      ['📤 PDF y XML', 'Entrega el comprobante al cliente.',
       'Seis formatos elegibles por empresa (Esmeralda, Carbón, Lineal, Bandas, FarSystems, GNcys); el correo lleva el texto de la casa y, si se quiere, los datos de depósito.'],
      ['👥 Clientes', 'El expediente fiscal de quien compra.',
       'RFC, régimen, código postal y uso del CFDI, que son los datos sin los cuales el PAC rechaza; se revisa contra la lista 69-B del SAT.'],
      ['🪙 Tipos de cambio', 'El valor del dólar del día.',
       'Se consultan a Banxico y se pueden capturar a mano; alimentan la factura, el complemento de pago y la diferencia cambiaria.'],
    ],
  },
  {
    clave: 'compras',
    titulo: 'Referencia rápida — Compras',
    filas: [
      ['🚨 Faltantes', 'Lista qué hay que comprar, sin generar nada.',
       'Parte de la existencia real —no de la proyección, que ignora a los productos sin mínimo— y clasifica en agotado, bajo, cerca del mínimo y proyectado a 15 días.'],
      ['📝 Propuesta de compra', 'Convierte los faltantes en órdenes.',
       'Genera UNA orden de cotización por almacén con cantidad y proveedor sugeridos; un producto que ya tiene orden abierta no se vuelve a proponer.'],
      ['📄 Orden de compra', 'El documento que sigue a la compra.',
       'Estados validados: pendiente, cotizada, aprobada, comprada, recibida parcial, recibida, cancelada. Aprobar exige administrador o gerente. El IVA sólo acepta 16 %, 8 % o 0 %.'],
      ['📥 Recibir de la orden', 'Da entrada a lo que llegó.',
       'Recepción parcial o total; la entrada la ejecuta el motor de inventario referenciando la orden, nunca un UPDATE suelto.'],
      ['📄 Recibir XML', 'Captura la compra desde el comprobante del proveedor.',
       'Lee el XML, lo previsualiza, detecta el duplicado por la huella del archivo y al confirmar crea proveedor y productos faltantes, mueve el inventario y guarda el XML completo.'],
      ['🔗 Cierre de la orden', 'Marca como recibido lo que ya llegó.',
       'Al recibir por XML busca órdenes abiertas DEL MISMO proveedor y abona renglón por renglón; si llegó todo queda recibida, si una parte, parcial. Si esto falla, la recepción no se pierde.'],
      ['🚚 Proveedores', 'El expediente de quien vende.',
       'Catálogo propio, compartido con Facturación; cuando el XML trae un RFC que no está, se preregistra para completarlo después en lugar de detener la captura.'],
      ['💰 Costo', 'Cuánto cuesta lo que entró.',
       'Tres métodos de costeo por empresa —promedio ponderado (el de arranque), último costo o capas—; cada entrada recalcula el costo del producto y de ahí sale la valuación del inventario.'],
      ['↩️ Devolución a proveedor', 'Regresa mercancía que no se queda.',
       'Es una salida más de los doce tipos de movimiento, con su motivo y su documento; baja la existencia por el mismo motor y deja el renglón en el kardex.'],
      ['🏦 Cuentas por pagar', 'Lo que se le debe a cada proveedor y cuándo.',
       'Al importar la compra a crédito el vencimiento se programa solo (fecha del CFDI más los días de crédito del proveedor); Tesorería los ordena por semana y vigila la línea de crédito.'],
      ['📚 Contabilización', 'Lleva la compra a la póliza.',
       'Producto a inventario 115 o gasto 601 según cómo se haya codificado, con IVA acreditable 119.01; la memoria por RFC propone la cuenta con la que ya se codificó antes a ese proveedor.'],
    ],
  },
  {
    clave: 'almacen',
    titulo: 'Referencia rápida — Almacén',
    filas: [
      ['📊 Existencias', 'Cuánto hay y dónde.',
       'Lee la existencia por almacén con sus mínimos y máximos; marca en rojo lo que está en o bajo el mínimo. Multialmacén desde el primer renglón.'],
      ['🔄 Movimiento', 'La única puerta para tocar existencias.',
       'Un solo motor escribe: aparta el renglón del stock mientras trabaja, impide dejarlo negativo, recalcula el costo promedio en las entradas y deja el movimiento en el kardex.'],
      ['📦 Entradas', 'Lo que suma.',
       'Compra, devolución de cliente, traspaso que entra, ajuste positivo e inventario inicial. Cada una referencia su documento.'],
      ['📤 Salidas', 'Lo que resta.',
       'Venta, devolución a proveedor, traspaso que sale, ajuste negativo, merma, robo y dañado: la causa queda escrita, no se esconde en un ajuste genérico.'],
      ['🔁 Traspaso', 'Mueve mercancía entre almacenes.',
       'Una salida y una entrada atadas en la misma transacción y con el mismo grupo de traspaso: no puede quedar la mitad hecha.'],
      ['✏️ Ajuste', 'Corrige una existencia a mano.',
       'Exige motivo por escrito; queda como movimiento, no como una sobreescritura silenciosa.'],
      ['📒 Kardex', 'La historia de un producto en un mes.',
       'Recalcula el saldo inicial sumando los movimientos anteriores al mes —la columna de existencia sólo sirve para HOY— y pone al lado de cada renglón el documento que lo respalda.'],
      ['📋 Inventario físico', 'Cuadra el sistema con el anaquel.',
       'Abrir congela lo que dice el sistema; se captura lo contado; al cerrar, con autorización, ajusta contra el stock ACTUAL —pudo haber ventas entre medias— para que quede lo contado.'],
      ['💵 Valuación', 'Cuánto vale el inventario.',
       'Consolidado y por almacén, con una foto mensual idempotente: volver a correrla actualiza el mismo mes en lugar de duplicarlo.'],
      ['📈 Rotación y conteos', 'Qué se mueve y qué hay que contar.',
       'Rotación por producto e historial del valor mes a mes; lista de productos que ya exigen conteo físico. Todo exportable a Excel y PDF.'],
      ['🏬 Almacenes', 'Dónde se guarda.',
       'Alta, cambio y baja; si la empresa tiene uno solo, se usa por omisión. El cajero con almacén asignado no puede elegir otro: evita descontar del equivocado.'],
      ['📦 Productos', 'Qué se guarda y qué se vende.',
       'Claves del SAT validadas contra el catálogo, código de barras para el lector, fotos, cinco niveles de precio y el catálogo web que se reparte por enlace.'],
    ],
  },
];

export const TABLAS = [...TABLAS_BASE, ...TABLAS_EXTRA];

/* ═══════════════════════════════════════════════════════════════════════
   CÓMO SE TOCAN LOS TRES
   ═══════════════════════════════════════════════════════════════════════ */

export const ENLACES = {
  titulo: 'Dónde se tocan los módulos',
  nota: 'Ningún módulo toca las existencias por su cuenta: todos pasan por el mismo motor. '
      + 'Eso es lo que hace que el kardex cuadre con lo que se facturó y con lo que se compró.',
  filas: [
    { de: '🧾 Facturación', a: '🏭 Almacén', icono: '📤',
      texto: 'Al timbrar una venta se revisa que alcance la existencia y se descuenta como SALIDA POR VENTA, referenciando la factura.' },
    { de: '🚫 Cancelación', a: '🏭 Almacén', icono: '↩️',
      texto: 'Cancelar una factura devuelve la mercancía al almacén del que salió.' },
    { de: '📉 Nota de crédito 03', a: '🏭 Almacén', icono: '📦',
      texto: 'La devolución de mercancía entra como DEVOLUCIÓN DE CLIENTE, con el ticket o la factura como tope.' },
    { de: '🛒 Compras', a: '🏭 Almacén', icono: '📥',
      texto: 'La recepción —de la orden o del XML— entra como COMPRA y recalcula el costo promedio del producto.' },
    { de: '🏭 Almacén', a: '🛒 Compras', icono: '🚨',
      texto: 'El mínimo por almacén es lo que dispara los faltantes y la propuesta de orden de compra.' },
    { de: '🛒 Compras', a: '🧾 Facturación', icono: '🚚',
      texto: 'Comparten el catálogo de proveedores; el XML recibido preregistra al que no esté.' },
    { de: '🏭 Almacén', a: '📚 Contabilidad', icono: '💵',
      texto: 'La valuación del inventario y el costo promedio alimentan la póliza y los estados financieros.' },
    { de: '🧮 Punto de venta', a: '🧾 Facturación', icono: '🌐',
      texto: 'Lo que no se facturó en el mostrador se agrupa en la factura global del día, con periodicidad diaria.' },
    { de: '🧮 Punto de venta', a: '🏭 Almacén', icono: '📉',
      texto: 'La venta descuenta en la misma transacción; cancelarla devuelve exactamente lo que se descontó.' },
    { de: '🗓️ Checador', a: '👥 Nómina', icono: '⏱️',
      texto: 'Las checadas del periodo alimentan la prenómina: asistencia, retardos, faltas y tiempo extra sin recaptura.' },
    { de: '👥 Nómina', a: '📚 Contabilidad', icono: '📔',
      texto: 'Cada concepto lleva su cuenta asignada y de ahí sale la póliza de nómina con su pasivo.' },
    { de: '🗂️ XML del SAT', a: '📚 Contabilidad', icono: '🗃️',
      texto: 'La bóveda guarda el XML completo: las pólizas, la balanza, la DIOT y las cédulas se generan desde ahí.' },
    { de: '🏦 Tesorería', a: '📚 Contabilidad', icono: '🤝',
      texto: 'Cada movimiento del banco se casa con su comprobante por importe y fecha, y genera su póliza.' },
    { de: '🛒 Compras', a: '🏦 Tesorería', icono: '📅',
      texto: 'La compra a crédito programa sola su vencimiento: fecha del CFDI más los días de crédito del proveedor.' },
    { de: '🛍️ Comercio electrónico', a: '🧾 Facturación', icono: '🛒',
      texto: 'El pedido pagado se convierte en factura con el mismo motor y descuenta del mismo inventario.' },
    { de: '🧭 Panel fiscal', a: '🧾 Facturación', icono: '⏳',
      texto: 'Si el sello o la e.firma están por vencer avisa, y a cinco días bloquea: timbrar con sello vencido no sirve de nada.' },
    { de: '🏛️ Plataforma', a: '🧭 Todo el menú', icono: '🧩',
      texto: 'Lo que ve un usuario es la intersección de los módulos de su grupo con los que la empresa tiene contratados, más sus módulos extra.' },
    { de: '🧾 Facturación', a: '📚 Contabilidad', icono: '📚',
      texto: 'Cada CFDI genera su póliza: ingreso 401, IVA en 208 o 209 según PUE o PPD, y el cobro lo mueve.' },
  ],
};
