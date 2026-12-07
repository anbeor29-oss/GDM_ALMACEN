/**
 * CARTA PORTE — leído de backend/src/modules/carta-porte (servicio,
 * validadores, catálogos, importador de XML) y del submenú del Layout.
 */

export const modulo = {
  clave: 'carta_porte',
  titulo: 'CARTA PORTE',
  icono: '🚛',
  color: '#7c2d12',
  colorSuave: '#fff7ed',
  borde: '#fdba74',
  subtitulo: 'Complemento 3.1 · Ubicaciones · Mercancías · Transporte · Figuras',
  derecha: [
    {
      icono: '🧾', titulo: 'El complemento', hojas: [
        'Carta Porte 3.1 sobre la factura o el traslado',
        'Todo se guarda en una sola transacción: no queda a medias',
        'Multimodal: autotransporte, marítimo, aéreo y ferroviario',
        'Distancia recorrida y ubicaciones de origen y destino',
      ],
    },
    {
      icono: '✅', titulo: 'Validar antes del PAC', hojas: [
        'Validación estructural al guardar: lo mínimo para persistir',
        'Las reglas oficiales del SAT corren en el validador previo',
        'Pide pedimento sólo cuando el documento ES pedimento',
        'En lo demás, identificador libre: evita el error caro de captura',
      ],
    },
  ],
  izquierda: [
    {
      icono: '📚', titulo: 'Catálogos propios', hojas: [
        'Lugares frecuentes: no volver a capturar la misma dirección',
        'Vehículos con su configuración y permiso',
        'Operadores, con licencia',
        'Aseguradoras y pólizas',
        'Mercancías con su clave del SAT y material peligroso',
      ],
    },
    {
      icono: '📥', titulo: 'Leer un XML ajeno', hojas: [
        'Lector de XML: toma una carta porte recibida',
        'Rellena los catálogos de la empresa con lo que trae',
        'Sirve para copiar un viaje que ya se hizo',
      ],
    },
  ],
};

export const flujo = {
  clave: 'carta_porte',
  titulo: 'Cómo lo hace — del viaje al complemento timbrado',
  carriles: [
    {
      titulo: 'ARMAR EL VIAJE',
      pasos: [
        { icono: '📍', texto: 'Origen y destino', tipo: 'inicio',
          rama: { icono: '⭐', texto: 'desde lugares frecuentes', tipo: 'nota' } },
        { icono: '📦', texto: 'Mercancías', tipo: 'proceso',
          rama: { icono: '☣️', texto: 'material peligroso si aplica', tipo: 'nota' } },
        { icono: '🚛', texto: 'Transporte y figuras', tipo: 'proceso' },
        { icono: '📏', texto: 'Distancia recorrida', tipo: 'dato' },
        { icono: '💾', texto: 'Se guarda completo', tipo: 'fin' },
      ],
    },
    {
      titulo: 'REVISAR ANTES DE MANDAR',
      pasos: [
        { icono: '🔍', texto: 'Validación estructural', tipo: 'inicio' },
        { icono: '🛃', texto: '¿Es internacional?', tipo: 'decision',
          rama: { icono: '📄', texto: 'pedimento sólo si el documento lo es', tipo: 'nota' } },
        { icono: '✅', texto: 'Validador previo al PAC', tipo: 'proceso',
          rama: { icono: '⚠️', texto: 'ahí corren las reglas del SAT', tipo: 'alerta' } },
        { icono: '📮', texto: 'Se timbra', tipo: 'proceso' },
        { icono: '🧾', texto: 'CFDI con complemento', tipo: 'fin' },
      ],
    },
    {
      titulo: 'REUSAR LO QUE YA EXISTE',
      pasos: [
        { icono: '📥', texto: 'XML recibido', tipo: 'inicio' },
        { icono: '🔎', texto: 'Se lee el complemento', tipo: 'proceso' },
        { icono: '📚', texto: 'Llena los catálogos', tipo: 'proceso',
          rama: { icono: '🚚', texto: 'vehículos, operadores, lugares', tipo: 'nota' } },
        { icono: '♻️', texto: 'Viaje listo para repetir', tipo: 'fin' },
      ],
    },
  ],
  pie: [
    { icono: '🧩', texto: 'Ubicaciones, mercancías, transporte y figuras se guardan juntos o no se guardan' },
    { icono: '🛃', texto: 'Pedir pedimento a toda operación internacional es un error de captura frecuente y caro' },
    { icono: '📚', texto: 'Los catálogos son de la empresa: se capturan una vez y se reusan viaje tras viaje' },
  ],
};

export const tabla = {
  clave: 'carta_porte',
  titulo: 'Referencia rápida — Carta Porte',
  filas: [
    ['🧾 Complemento 3.1', 'El traslado documentado.',
     'Se monta sobre la factura o sobre un comprobante de traslado. Todo lo que cambia —ubicaciones, mercancías, autotransporte y figuras— se guarda en una sola transacción, para que el complemento nunca quede a medias.'],
    ['🚢 Multimodal', 'No sólo camiones.',
     'Autotransporte, marítimo, aéreo y ferroviario, cada uno con los datos que el SAT pide para su medio.'],
    ['📍 Lugares frecuentes', 'Las direcciones de siempre.',
     'Catálogo propio de orígenes y destinos para no volver a capturar la misma dirección en cada viaje.'],
    ['🚚 Vehículos y operadores', 'Con qué y con quién se mueve.',
     'Vehículos con su configuración y permiso, operadores con su licencia, y las aseguradoras con sus pólizas.'],
    ['📦 Mercancías', 'Qué va en el viaje.',
     'Clave del SAT, cantidad, peso y la marca de material peligroso cuando corresponde.'],
    ['✅ Validación', 'Que no lo rechace el PAC.',
     'Al guardar corre una validación estructural —lo mínimo para poder persistir— y antes de timbrar, el validador previo con las reglas oficiales. El pedimento se exige sólo cuando el documento es un pedimento; en el resto va un identificador libre.'],
    ['📥 Lector de XML', 'Aprender de una carta porte ajena.',
     'Toma un XML recibido, lee su complemento y rellena los catálogos de la empresa con los lugares, vehículos y operadores que trae.'],
  ],
};
