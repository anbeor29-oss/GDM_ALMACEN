/**
 * BASES DEL SISTEMA — lo que sostiene a todos los módulos. Leído de
 * backend/src/modules/auth y middleware (permisos, aislamiento), de
 * exchange-rates, mensajes y de las utilidades compartidas del frontend.
 */

export const modulo = {
  clave: 'bases',
  titulo: 'BASES DEL SISTEMA',
  icono: '🧱',
  color: '#334155',
  colorSuave: '#f8fafc',
  borde: '#cbd5e1',
  subtitulo: 'Acceso · Permisos · Aislamiento · Monedas · Mensajes · Reglas de pantalla',
  derecha: [
    {
      icono: '🔑', titulo: 'Acceso', hojas: [
        'La sesión no se cierra sola mientras se trabaja',
        'Se cierra con «Salir» o al cerrar la pestaña',
        'Si el token venció, se renueva sin sacar al usuario',
        'Cambiar de empresa sin volver a entrar',
      ],
    },
    {
      icono: '🛡️', titulo: 'Permisos', hojas: [
        'Grupo de trabajo: el paquete de módulos del puesto',
        'Módulos extra: se suman a los del grupo, uno por uno',
        'Capacidades finas dentro de cada módulo',
        'El menú y el servidor miden lo mismo: no basta esconder',
      ],
    },
    {
      icono: '🏢', titulo: 'Aislamiento', hojas: [
        'Cada consulta se acota a la empresa activa',
        'La empresa sale del token, no del expediente del usuario',
        'Un RFC no ve los XML de otro, ni por accidente',
      ],
    },
  ],
  izquierda: [
    {
      icono: '🪙', titulo: 'Monedas', hojas: [
        'Tipos de cambio de Banxico, y captura a mano',
        'Alimentan factura, complemento de pago y contabilidad',
        'Diferencia cambiaria entre la factura y el cobro',
      ],
    },
    {
      icono: '✉️', titulo: 'Mensajes', hojas: [
        'Recados internos entre la gente de la empresa',
        'Contador de no leídos en el propio menú',
      ],
    },
    {
      icono: '🎨', titulo: 'Reglas de pantalla', hojas: [
        'Toda fecha visible en día/mes/año',
        'Las fechas fiscales no se mueven de zona horaria',
        'Pestañas tipo Excel: verde la inactiva, azul la activa',
        'Los avisos salen en un cuadro propio, centrado',
        'Combos que se escriben: el catálogo no se recorre',
      ],
    },
  ],
};

export const flujo = {
  clave: 'bases',
  titulo: 'Cómo lo hace — de la contraseña a la pantalla',
  carriles: [
    {
      titulo: 'ENTRAR Y SEGUIR ADENTRO',
      pasos: [
        { icono: '🔑', texto: 'Usuario y contraseña', tipo: 'inicio' },
        { icono: '🎫', texto: 'Token con su empresa', tipo: 'dato' },
        { icono: '⏳', texto: '¿Venció mientras trabajaba?', tipo: 'decision',
          rama: { icono: '🔄', texto: 'se renueva sin sacarlo', tipo: 'nota' } },
        { icono: '🏢', texto: 'Sigue en SU empresa', tipo: 'proceso',
          rama: { icono: '⚠️', texto: 'si se lee del expediente, se mezcla', tipo: 'alerta' } },
        { icono: '🚪', texto: 'Sale cuando él quiere', tipo: 'fin' },
      ],
    },
    {
      titulo: 'QUÉ PUEDE VER Y HACER',
      pasos: [
        { icono: '👤', texto: 'Grupo de trabajo', tipo: 'inicio' },
        { icono: '➕', texto: 'Más sus módulos extra', tipo: 'proceso' },
        { icono: '🏢', texto: 'Contra lo de la empresa', tipo: 'proceso' },
        { icono: '🧭', texto: 'Ese es su menú', tipo: 'dato' },
        { icono: '🛡️', texto: 'Y el servidor lo repite', tipo: 'fin',
          rama: { icono: '🚫', texto: 'esconder el botón no es proteger', tipo: 'nota' } },
      ],
    },
    {
      titulo: 'EL DINERO EN OTRA MONEDA',
      pasos: [
        { icono: '🪙', texto: 'Tipo de cambio del día', tipo: 'inicio',
          rama: { icono: '🏦', texto: 'de Banxico o capturado', tipo: 'nota' } },
        { icono: '🧾', texto: 'Se congela en la factura', tipo: 'proceso' },
        { icono: '💵', texto: 'Otro el día del cobro', tipo: 'proceso' },
        { icono: '⚖️', texto: 'Diferencia cambiaria', tipo: 'dato' },
        { icono: '📔', texto: 'A la póliza', tipo: 'fin' },
      ],
    },
  ],
  pie: [
    { icono: '🕰️', texto: 'La sesión no se cae sola: un reloj de inactividad en un sistema de captura es una pérdida de trabajo' },
    { icono: '🏢', texto: 'La empresa activa viaja en el token; leerla del expediente del usuario fue lo que una vez mezcló RFC' },
    { icono: '📅', texto: 'Las fechas se ven en día/mes/año, y las fiscales no se convierten de zona: se veían un día antes' },
  ],
};

export const tabla = {
  clave: 'bases',
  titulo: 'Referencia rápida — Bases del sistema',
  filas: [
    ['🔑 Sesión', 'Entrar y permanecer.',
     'No hay reloj de inactividad: la sesión dura y se renueva sola cuando el token vence a media captura. Se cierra con «Salir» o al cerrar la pestaña.'],
    ['🏢 Empresa activa', 'En nombre de quién se trabaja.',
     'Viaja dentro del token, no se vuelve a leer del expediente del usuario; cuando se leía de ahí, al renovar la sesión se regresaba a la empresa de origen y aparecían XML de otro RFC.'],
    ['🛡️ Grupos y módulos', 'Quién ve qué.',
     'El grupo de trabajo trae el paquete de módulos del puesto y los módulos extra se suman uno por uno. Lo que la empresa no tiene contratado no se ve aunque el grupo lo permita.'],
    ['🔐 Capacidades', 'Quién puede hacer qué.',
     'Dentro de un módulo hay permisos finos —vender, administrar catálogo, autorizar— que se revisan en el servidor en cada ruta. Esconder el botón no cuenta como protección.'],
    ['🪙 Tipos de cambio', 'El valor del dólar del día.',
     'Se consultan a Banxico y se pueden capturar a mano; alimentan la factura, el complemento de pago y la contabilidad.'],
    ['⚖️ Diferencia cambiaria', 'Lo que se gana o se pierde en el camino.',
     'Entre el tipo de cambio con el que nació la factura y el del día en que entró el dinero; de ahí sale su póliza.'],
    ['✉️ Mensajes', 'Recados internos.',
     'Mensajería entre la gente de la empresa, con contador de no leídos en el menú.'],
    ['📅 Fechas', 'Cómo se ven y cómo se guardan.',
     'Toda fecha visible va en día/mes/año. Las fechas fiscales no se convierten de zona horaria —se veían un día antes— y sólo los instantes usan la hora de México.'],
    ['🎨 Pantallas', 'Que todas se parezcan.',
     'Las opciones son pestañas tipo Excel, verde la inactiva y azul la activa, con un ayudante compartido; los avisos salen en un cuadro propio centrado, no en el del navegador; y los catálogos se escriben en lugar de recorrerse.'],
  ],
};
