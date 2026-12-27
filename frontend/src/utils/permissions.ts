/**
 * Permisos por GRUPO DE TRABAJO (espejo de backend/src/middleware/permissions.ts).
 *
 * El rol define autoridad; el grupo define QUÉ módulos ve el usuario de empresa.
 * ADMIN_ALL ve todo. SUPER_ADMIN no usa grupos (opera la plataforma).
 * Si cambian los módulos de un grupo, actualizar TAMBIÉN el backend.
 *
 * Este archivo solo esconde entradas del menú: es comodidad, no seguridad.
 * Quien corta el acceso de verdad es el backend (requireModule / capacidades).
 */

export type WorkGroup =
  | 'ADMIN_ALL' | 'VENTAS' | 'ALMACEN' | 'COMPRAS' | 'TESORERIA' | 'PUNTO_VENTA'
  | 'RECURSOS_HUMANOS' | 'CONTABILIDAD' | 'CHECADOR' | 'ECOMMERCE' | 'PRODUCCION';

/**
 * Una clave por bloque del menú. 'dashboard' es común a todos los grupos y se
 * lista explícitamente para que no haga falta un caso especial en canAccess.
 */
export type ModuleKey =
  | 'dashboard'
  | 'invoices' | 'carta_porte' | 'credit_notes' | 'customers' | 'products'
  | 'xml_reader' | 'inventory' | 'purchasing' | 'suppliers' | 'pos'
  /* 'treasury_banks' es la PESTAÑA de bancos dentro de Tesorería, no un bloque
   * del menú: existe como clave propia para poder QUITARLA. Hay quien debe ver
   * las cuentas por pagar y los pagos programados sin ver los saldos
   * bancarios de la empresa. */
  | 'treasury' | 'treasury_banks'
  | 'reports' | 'exchange_rates' | 'auditoria' | 'mensajes'
  | 'nomina' | 'contabilidad' | 'checador' | 'ecommerce'
  /* Producción es un módulo APARTE (28/12/2026): no todos los clientes
   * fabrican, y quien no fabrica no debe ver recetas ni órdenes. */
  | 'produccion';

const ALL_MODULES: ModuleKey[] = [
  'dashboard',
  'invoices', 'carta_porte', 'credit_notes', 'customers', 'products',
  'xml_reader', 'inventory', 'purchasing', 'suppliers', 'pos',
  'treasury', 'treasury_banks',
  'reports', 'exchange_rates', 'auditoria', 'mensajes', 'produccion',
  /* Nómina sólo la alcanzan ADMIN_ALL y RECURSOS_HUMANOS: sueldos, CURP,
   * cuentas bancarias y órdenes de pensión alimenticia no son "un módulo
   * más". */
  'nomina', 'contabilidad', 'checador', 'ecommerce',
];

/** Etiquetas legibles de cada módulo (para elegir módulos EXTRA de un usuario). */
export const MODULE_LABELS: Record<string, string> = {
  dashboard: 'Tablero', invoices: 'Facturación', carta_porte: 'Carta Porte',
  credit_notes: 'Notas de crédito', customers: 'Clientes', products: 'Productos',
  /* OJO: la pantalla «XML del SAT» del menú NO cuelga de 'xml_reader' sino de
   * 'auditoria' (menú y rutas, los dos). 'xml_reader' quedó para el importador
   * masivo del súper admin; la etiqueta decía «XML del SAT» y hacía que
   * desmarcarlo pareciera esconder el menú, que seguía ahí. */
  xml_reader: 'Importador XML (súper admin)', inventory: 'Inventario', purchasing: 'Compras',
  suppliers: 'Proveedores', pos: 'Punto de venta', treasury: 'Tesorería',
  treasury_banks: 'Tesorería · Bancos',
  reports: 'Reportes', exchange_rates: 'Tipos de cambio',
  auditoria: 'XML del SAT · Auditoría',
  mensajes: 'Mensajes', nomina: 'Nómina', contabilidad: 'Contabilidad',
  checador: 'Checador · Asistencia', ecommerce: 'Comercio Electrónico',
  produccion: 'Producción',
};

/**
 * Sub-pantallas: la clave que cuelga de otra.
 *
 * Quitar el padre se lleva al hijo —no tendría dónde vivir—, y frente a los
 * módulos CONTRATADOS por la empresa el hijo se mide con el padre: quien tiene
 * Tesorería tiene sus bancos. Espejo de `MODULO_PADRE` del backend.
 */
export const MODULO_PADRE: Record<string, ModuleKey | undefined> = {
  treasury_banks: 'treasury',
};

/**
 * Criterio de reparto: cada grupo alcanza lo que necesita para trabajar, no lo
 * que "le podría servir". Los cruces son deliberados — VENTAS ve tipos de
 * cambio (factura en dólares) y TESORERIA ve proveedores (les programa pagos).
 */
export const GROUP_MODULES: Record<WorkGroup, ModuleKey[]> = {
  ADMIN_ALL: ALL_MODULES,
  VENTAS: [
    'invoices', 'carta_porte', 'credit_notes', 'customers',
    'products', 'xml_reader', 'pos', 'exchange_rates', 'mensajes',
  ],
  /* Almacén entra a Producción para surtir: sacar y devolver material. Lo
   * demás de Producción lo piden sus habilidades. */
  ALMACEN:   ['products', 'inventory', 'produccion', 'mensajes'],
  /* Planta: recetas, órdenes, horas y cierre. Ve Productos y Almacén para
   * saber qué hay; no factura, no compra, no paga. */
  PRODUCCION: ['produccion', 'products', 'inventory', 'mensajes'],
  /* Compras pide y recibe; no administra existencias. Lo que necesita saber
   * —qué falta— lo tiene en Faltantes, que vive en su propio módulo. */
  COMPRAS:   ['purchasing', 'suppliers', 'products',
              'xml_reader', 'mensajes'],
  /* Tesorería paga; cotejar lo que el SAT dice de nuestros comprobantes es
   * otro trabajo y otra persona. */
  TESORERIA: ['treasury', 'treasury_banks', 'suppliers', 'exchange_rates', 'mensajes'],
  /* Cajero de mostrador: SÓLO el punto de venta.
   *
   * VENTAS ya existía, pero alcanza facturas, clientes, Carta Porte y el lector
   * de XML — demasiado para quien únicamente cobra en mostrador. Un cajero con
   * acceso a la facturación puede timbrar por error, y en un turno con varias
   * personas nadie sabría quién fue.
   *
   * No lleva 'products' ni 'inventory': la pantalla del POS busca lo que vende
   * por su propio endpoint, así que no necesita el catálogo abierto. Lo que ve
   * es la caja y nada más — salvo los mensajes: "se acabó el rollo de la
   * impresora" tiene que poder salir de ahí. */
  PUNTO_VENTA: ['pos', 'mensajes'],
  /* Recursos Humanos: la nómina y nada más. Lleva 'xml_reader' porque el
   * expediente del personal se rescata de los recibos ya timbrados. */
  /* 'checador' va APARTE de 'nomina' porque se contrata aparte: hay empresas
   * con nómina y sin reloj checador. RH administra los dos (igual que en
   * `backend/src/middleware/permissions.ts`, que es quien manda). */
  RECURSOS_HUMANOS: ['nomina', 'checador', 'xml_reader', 'mensajes'],
  /* Contabilidad ve de dónde salen las cifras que tiene que explicar, pero
   * NO ve nómina: el asiento le llega en totales por concepto, que es lo que
   * necesita. El sueldo con nombre y apellido, no. */
  CONTABILIDAD: [
    'contabilidad', 'auditoria', 'treasury', 'treasury_banks',
    'customers', 'suppliers', 'xml_reader', 'exchange_rates', 'mensajes',
  ],
  /* CHECADOR: la cuenta universal que SÓLO checa. No pinta menú (llega directo al
   * kiosco a pantalla completa). El acceso al kiosco/campo lo da <ChecadorRoute>,
   * no este mapa; enrolar/registro/admin le quedan vedados (no tiene 'nomina'). */
  CHECADOR: [],
  /* COMERCIO ELECTRÓNICO: tienda en línea y nada más. El usuario no debe ver el
   * ERP fiscal (facturación, nómina, contabilidad): entra directo a su tienda.
   * El catálogo/inventario que el módulo necesita los sirve el propio e-commerce
   * (reusa products/inventory bajo requireModule('ecommerce')), así que el grupo
   * sólo necesita 'ecommerce'. El super admin sí ve todo (no usa grupos). */
  ECOMMERCE: ['ecommerce'],
};

/** Etiquetas legibles de cada grupo (para selectores). */
export const WORK_GROUP_LABELS: Record<WorkGroup, string> = {
  ADMIN_ALL: 'Administrador (todos los módulos)',
  VENTAS:    'Ventas (facturas, Carta Porte, clientes, NC, POS)',
  ALMACEN:   'Almacén (productos, existencias, inventario físico)',
  COMPRAS:   'Compras (órdenes, recepción XML, proveedores)',
  TESORERIA: 'Tesorería (pagos a proveedores, tipos de cambio)',
  PUNTO_VENTA: 'Punto de venta (sólo caja)',
  RECURSOS_HUMANOS: 'Recursos Humanos (sólo nómina)',
  CONTABILIDAD: 'Contabilidad',
  CHECADOR: 'Checador (sólo checar entrada/salida)',
  ECOMMERCE: 'Comercio Electrónico (sólo tienda en línea)',
  PRODUCCION: 'Producción (recetas, órdenes, horas y cierre)',
};

/** Detalle de lo que ve cada grupo — se muestra bajo el selector al dar de alta. */
export const WORK_GROUP_DETAIL: Record<WorkGroup, string> = {
  ADMIN_ALL: 'Todos los módulos del sistema.',
  VENTAS:    'Facturas, Carta Porte, Notas de crédito, Clientes, Productos, ' +
             'Lector de XML, Punto de Venta y Monedas.',
  ALMACEN:   'Productos y Almacén (existencias, almacenes, inventario físico). ' +
             'No ve facturación, compras, tesorería ni reportes.',
  COMPRAS:   'Compras (órdenes, faltantes y recepción de XML), Proveedores, ' +
             'Productos y Lector de XML. No ve el módulo de Almacén ni los reportes.',
  TESORERIA: 'Tesorería completa —cuentas por pagar, remesas y programación de ' +
             'pagos—, expedientes de Proveedores y Monedas. No ve facturación, ' +
             'almacén, auditoría ni reportes.',
  PUNTO_VENTA: 'Únicamente el Punto de Venta. No ve facturación, catálogos, ' +
               'almacén, compras ni reportes. Pensado para el cajero de mostrador.',
  RECURSOS_HUMANOS: 'Nómina completa (expediente del personal, cálculo, ' +
               'parámetros y reportes), Lector de XML y Reportes. No ve ' +
               'facturación, clientes, almacén ni tesorería.',
  CONTABILIDAD: 'Catálogo de cuentas, pólizas, balanza y estados financieros. '
    + 'Ve Clientes, Proveedores, Tesorería, Lector de XML y Auditoría (69-B) '
    + 'para explicar sus cifras; NO ve facturación, compras, almacén ni nómina.',
  CHECADOR: 'Cuenta compartida para checar entrada/salida en el kiosco o el '
    + 'celular. La cara identifica a cada quien. NO ve nómina, ni enrola, ni '
    + 'administra: sólo registra su asistencia.',
  ECOMMERCE: 'Sólo Comercio Electrónico (tienda, catálogo web, pedidos). Pensado '
    + 'para quien administra la tienda en línea: entra directo a ella y no ve el '
    + 'resto del sistema (facturación, nómina, contabilidad).',
  PRODUCCION: 'Producción (recetas, órdenes, consumos, horas del checador y cierre), '
    + 'Productos y Almacén para consultar. No autoriza recetas ni ve costos salvo que '
    + 'se le den esas habilidades. No ve facturación, compras, tesorería ni nómina.',
};

export function canAccess(group: string | undefined, mod: ModuleKey): boolean {
  const g = (group as WorkGroup) || 'ADMIN_ALL';
  return (GROUP_MODULES[g] || GROUP_MODULES.ADMIN_ALL).includes(mod);
}

/**
 * ¿ESTE usuario alcanza este módulo? Las tres capas, en orden.
 *
 *     (lo del grupo  ∪  los módulos extra)  −  los quitados
 *
 * Existe porque la fórmula estaba repetida a mano en el menú, en el guardián de
 * rutas y en el tablero, y cada copia era una oportunidad de olvidar una capa:
 * la de QUITAR es nueva, y si una pantalla no se enterara, seguiría enseñando
 * lo que el administrador acaba de restringir. El candado real sigue siendo el
 * servidor (`requireModule`); esto sólo evita ofrecer lo que será negado.
 *
 * No incluye el filtro por módulos CONTRATADOS de la empresa: ése necesita la
 * lista de la empresa activa, que cada pantalla ya tiene a la mano.
 */
export function usuarioVe(user: any, mod: ModuleKey): boolean {
  const extra = (user?.extraModules || []) as ModuleKey[];
  const quitados = (user?.deniedModules || []) as ModuleKey[];
  const padre = MODULO_PADRE[mod];
  if (quitados.includes(mod) || (padre && quitados.includes(padre))) return false;
  /* Una sub-pantalla se ALCANZA por su padre: a quien recibió Tesorería como
   * módulo extra no hay que otorgarle los bancos por separado. */
  const alcance = padre || mod;
  return canAccess(user?.workGroup, alcance) || extra.includes(alcance);
}

/* ── Y LO QUE ESTE ARCHIVO **NO** DECIDE ──
 *
 * Qué puede HACER alguien dentro de una pantalla no se resuelve aquí. Hubo un
 * intento —`puedeMoverNomina`, que miraba el rol y el grupo— y duró poco: no
 * podía saber de los otorgamientos individuales, que son renglones en la base
 * que sólo el servidor conoce. Cualquier regla escrita de este lado nace
 * incompleta.
 *
 * Eso vive en `utils/capacidades.ts`, que lo PREGUNTA en vez de deducirlo.
 * Aquí sólo se decide qué módulos aparecen en el menú.
 */


/**
 * ── LA CASA DE CADA GRUPO ──
 *
 * A dónde llega alguien al entrar, y a dónde se le manda si teclea una
 * dirección que no le toca.
 *
 * POR QUÉ HACE FALTA
 * Antes todo caía en `/dashboard`, y el dashboard estaba en TODOS los grupos
 * justamente por eso. Al sacarlo —el resumen del negocio, con sus ventas y sus
 * saldos, es información de la dirección y no de quien captura— ese destino
 * dejó de existir para seis de los siete grupos.
 *
 * Sin este mapa, quitarle el dashboard a un grupo lo dejaría dando vueltas:
 * pide una pantalla, se le niega, se le manda al dashboard, que también se le
 * niega, y otra vez. Un bucle de redirecciones, no una pantalla de error.
 *
 * Cada quien llega a lo que viene a hacer, que además es mejor que un tablero
 * que no puede usar.
 */
export const HOME_POR_GRUPO: Record<string, string> = {
  ADMIN_ALL:        '/dashboard',
  VENTAS:           '/invoices',
  ALMACEN:          '/inventory',
  PRODUCCION:       '/produccion/ordenes',
  COMPRAS:          '/purchase-orders',
  TESORERIA:        '/treasury',
  PUNTO_VENTA:      '/pos',
  RECURSOS_HUMANOS: '/nomina',
  CONTABILIDAD: '/contabilidad/cuentas',
  CHECADOR: '/checador/kiosco',
  ECOMMERCE: '/ecommerce',
};

/** A dónde mandar a este usuario. Sin grupo conocido, al dashboard. */
export function homeDe(user: any): string {
  const grupo = user?.workGroup || user?.work_group || 'ADMIN_ALL';
  return HOME_POR_GRUPO[grupo] || '/dashboard';
}
