/**
 * PLATAFORMA — lo que ve el súper administrador. Leído de
 * backend/src/modules/admin, billing, companies, onboarding y contracts, y del
 * bloque de súper admin del Layout.
 */

export const modulo = {
  clave: 'plataforma',
  titulo: 'PLATAFORMA',
  icono: '🏛️',
  color: '#1e293b',
  colorSuave: '#f8fafc',
  borde: '#94a3b8',
  subtitulo: 'Empresas · Despachos · Facturación mensual · Emisores · Onboarding',
  derecha: [
    {
      icono: '🏢', titulo: 'Empresas', hojas: [
        'Alta y edición de cada empresa con sus datos fiscales',
        'Sello (CSD) y e.firma de la empresa, cifrados',
        'Ambiente de timbrado por empresa: pruebas o producción',
        'Módulos habilitados por empresa, no sólo por usuario',
      ],
    },
    {
      icono: '🏛️', titulo: 'Despachos contables', hojas: [
        'Agrupan varias empresas bajo un mismo despacho',
        'El despacho fija los precios de sus empresas',
      ],
    },
    {
      icono: '💰', titulo: 'Facturación mensual', hojas: [
        'Cobro por usuario, con prorrateo de altas y bajas',
        'Paquete de timbres incluido y excedente por timbre',
        'Prepago y conciliación del cobro',
        'La suspensión bloquea el acceso, no borra nada',
        'Avisos por correo antes del corte',
      ],
    },
  ],
  izquierda: [
    {
      icono: '🧾', titulo: 'Emisor de facturas', hojas: [
        'Varias emisoras posibles; una predeterminada',
        'Cada una con su correo de salida y su depósito',
        'La factura de la casa resuelve la emisora desde la base',
      ],
    },
    {
      icono: '📜', titulo: 'Onboarding', hojas: [
        'Alta pública: la empresa entra en prueba',
        'Firmar el contrato con e.firma es el primer paso',
        'Sólo bloquea a la empresa nueva, no a la que ya opera',
        'Aviso de privacidad y contrato con su texto versionado',
      ],
    },
    {
      icono: '🛠️', titulo: 'Operación', hojas: [
        'Usuarios de todas las empresas y sus módulos extra',
        'Respaldos y descargas masivas',
        'Rendimiento del servicio',
        'Bitácora de lo que hace el súper administrador',
      ],
    },
  ],
};

export const flujo = {
  clave: 'plataforma',
  titulo: 'Cómo lo hace — del alta al cobro del mes',
  carriles: [
    {
      titulo: 'ENTRAR AL SISTEMA',
      pasos: [
        { icono: '📝', texto: 'Alta pública', tipo: 'inicio' },
        { icono: '⏳', texto: 'Empresa en prueba', tipo: 'proceso',
          rama: { icono: '🚫', texto: 'sin timbrado real todavía', tipo: 'nota' } },
        { icono: '📜', texto: '¿Firmó el contrato?', tipo: 'decision',
          rama: { icono: '🔐', texto: 'se firma con e.firma', tipo: 'nota' } },
        { icono: '🔓', texto: 'Se libera la empresa', tipo: 'proceso' },
        { icono: '🧾', texto: 'Entra a facturación', tipo: 'fin' },
      ],
    },
    {
      titulo: 'EL COBRO DEL MES',
      pasos: [
        { icono: '👥', texto: 'Usuarios activos', tipo: 'inicio',
          rama: { icono: '➗', texto: 'altas y bajas, a prorrata', tipo: 'nota' } },
        { icono: '📮', texto: 'Timbres del paquete', tipo: 'proceso',
          rama: { icono: '➕', texto: 'el excedente se cobra aparte', tipo: 'nota' } },
        { icono: '🧾', texto: 'Factura de la casa', tipo: 'proceso' },
        { icono: '💳', texto: '¿Pagó?', tipo: 'decision' },
        { icono: '🔒', texto: 'Si no, se suspende', tipo: 'alerta' },
      ],
    },
    {
      titulo: 'QUIÉN VE QUÉ',
      pasos: [
        { icono: '🏢', texto: 'Módulos de la empresa', tipo: 'inicio' },
        { icono: '👤', texto: 'Grupo del usuario', tipo: 'proceso' },
        { icono: '➕', texto: 'Módulos extra', tipo: 'proceso',
          rama: { icono: '🔗', texto: 'se suman a los del grupo', tipo: 'nota' } },
        { icono: '🔀', texto: 'Intersección', tipo: 'proceso' },
        { icono: '🧭', texto: 'El menú que ve', tipo: 'fin' },
      ],
    },
  ],
  pie: [
    { icono: '🔒', texto: 'Suspender bloquea el acceso: los datos de la empresa no se tocan' },
    { icono: '🏢', texto: 'Un usuario ve lo que su grupo le da Y lo que la empresa tiene contratado: lo que falte de un lado, no se ve' },
    { icono: '📜', texto: 'El contrato se firma antes de operar, pero sólo se le exige a la empresa que aún no opera' },
  ],
};

export const tabla = {
  clave: 'plataforma',
  titulo: 'Referencia rápida — Plataforma',
  filas: [
    ['🏢 Empresas', 'El alta de cada cliente.',
     'Datos fiscales, logo y certificados. El sello (CSD) y la e.firma se guardan cifrados y se validan al cargarlos, en lugar de descubrir en el primer timbrado que la contraseña no abre la llave.'],
    ['🧪 Ambiente de timbrado', 'Pruebas o producción.',
     'Cada empresa tiene su ambiente y su token; se cambia desde el súper admin. Pasar una empresa a producción es una decisión del dueño del sistema, porque de ahí salen CFDI reales ante el SAT.'],
    ['🧩 Módulos por empresa', 'Qué contrató.',
     'La empresa tiene su lista de módulos habilitados; vacía significa todos. Lo que el usuario ve es la intersección de eso con lo que su grupo de trabajo le permite, más los módulos extra que se le hayan dado.'],
    ['🏛️ Despachos contables', 'Varias empresas, un mismo responsable.',
     'Entidad propia que agrupa empresas y fija sus precios.'],
    ['💰 Facturación mensual', 'Lo que se le cobra a cada quien.',
     'Precio por usuario con prorrateo de altas y bajas en el mes, un paquete de timbres incluido y el excedente por timbre. Hay prepago y conciliación del cobro; la falta de pago suspende el acceso sin borrar información.'],
    ['✉️ Avisos de cobro', 'Que nadie se entere tarde.',
     'Correos automáticos antes del corte y cuando algo queda pendiente.'],
    ['🧾 Emisor de facturas', 'Quién factura la casa.',
     'Puede haber varias emisoras; una es la predeterminada, y cada una lleva su correo de salida y sus datos de depósito. La factura resuelve la emisora desde la base, no desde variables de entorno.'],
    ['📜 Onboarding y contrato', 'El primer día del cliente.',
     'Alta pública con periodo de prueba; el contrato se firma con e.firma y ése es el paso que libera la operación. El bloqueo aplica a la empresa nueva: a la que ya opera no se le interrumpe el trabajo.'],
    ['👥 Usuarios', 'Quién entra.',
     'Usuarios de todas las empresas, su grupo de trabajo y los módulos extra que se les agregan uno por uno.'],
    ['📈 Operación', 'Cómo va el servicio.',
     'Respaldos y descargas masivas, rendimiento del hospedaje y bitácora de lo que hace el súper administrador.'],
  ],
};
