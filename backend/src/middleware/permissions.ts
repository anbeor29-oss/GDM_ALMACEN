/**
 * Permisos por GRUPO DE TRABAJO.
 *
 * El rol (SUPER_ADMIN/ADMIN/MANAGER/USER) define autoridad; el grupo define
 * QUÉ módulos ve/usa un usuario de empresa. Esta es la fuente de verdad — el
 * frontend replica el mismo mapa (frontend/src/utils/permissions.ts). Si
 * cambian los módulos de un grupo, cambiar en AMBOS lados.
 *
 * ADMIN_ALL ve todo. SUPER_ADMIN no usa grupos (opera la plataforma).
 *
 * El vocabulario de grupos vive en un lugar más: el CHECK de users.work_group
 * (migración 2026-07-28c_unificar_work_groups.sql). Agregar un grupo aquí sin
 * agregarlo allá hace fallar el alta de usuarios con ese grupo.
 */

import { Request, Response, NextFunction } from 'express';

export type WorkGroup =
  | 'ADMIN_ALL' | 'VENTAS' | 'ALMACEN' | 'COMPRAS' | 'TESORERIA' | 'PUNTO_VENTA'
  | 'RECURSOS_HUMANOS' | 'CONTABILIDAD' | 'CHECADOR' | 'ECOMMERCE' | 'PRODUCCION';

/**
 * Claves de módulo protegibles — una por bloque del menú.
 *
 * Nota histórica: cuando esto era SOLO facturación, inventarios/compras/
 * tesorería/POS pertenecían al producto ALMACÉN y no se declaraban aquí. En
 * GDM Nexo los dos productos son uno, así que el mapa cubre el ERP completo:
 * un módulo que exista en el menú y NO aparezca en esta lista no lo puede
 * ocultar ningún grupo.
 */
export type ModuleKey =
  | 'invoices' | 'carta_porte' | 'credit_notes' | 'customers' | 'products'
  | 'xml_reader' | 'inventory' | 'purchasing' | 'suppliers' | 'pos'
  | 'treasury' | 'treasury_banks'
  | 'reports' | 'exchange_rates' | 'auditoria' | 'mensajes'
  | 'nomina' | 'contabilidad' | 'checador' | 'ecommerce' | 'produccion';

/** La lista COMPLETA de modulos. Se exporta para que nadie vuelva a copiarla a
 *  mano: `admin-companies.routes` validaba contra una copia que se quedo sin
 *  'checador', y filtraba esa clave al guardar —la empresa nunca podia
 *  contratar el checador y el guardado no se quejaba. */
export const ALL_MODULES: ModuleKey[] = [
  'invoices', 'carta_porte', 'credit_notes', 'customers', 'products',
  'xml_reader', 'inventory', 'purchasing', 'suppliers', 'pos',
  'treasury', 'treasury_banks',
  'reports', 'exchange_rates', 'auditoria', 'mensajes',
  'nomina', 'contabilidad', 'checador', 'ecommerce',
  /* Produccion se contrata aparte: no todos los clientes fabrican (pedido del
   * usuario, 28/12/2026). Antes salia a quien tenia Inventario y Productos. */
  'produccion',
];

/**
 * 'treasury_banks' es la PESTAÑA de bancos dentro de Tesorería, no un bloque
 * del menú.
 *
 * Existe como módulo porque es justo lo que hubo que poder quitar: hay quien
 * debe ver las cuentas por pagar y los pagos programados —su trabajo— sin ver
 * los saldos de las cuentas bancarias de la empresa, que es información de la
 * dirección. Partirlo en dos pantallas habría sido rehacer Tesorería; darle su
 * clave de módulo lo deja a tiro del mismo control que todo lo demás.
 *
 * Frente a los módulos CONTRATADOS por la empresa se comporta como su padre:
 * una empresa que tiene Tesorería tiene sus bancos. Lo que se recorta es por
 * usuario.
 */
export const MODULO_PADRE: Partial<Record<ModuleKey, ModuleKey>> = {
  treasury_banks: 'treasury',
};

/**
 * Módulos permitidos por grupo (dashboard es común, no se lista).
 *
 * Criterio: cada grupo alcanza lo que necesita para trabajar, no lo que "le
 * podría servir". Los cruces son deliberados:
 *   · VENTAS ve exchange_rates porque cotiza y factura en dólares.
 *   · COMPRAS ve products, pero NO el módulo de almacén: pide y recibe, no
 *     administra existencias. Lo que necesita saber —qué falta— lo tiene en su
 *     propia pantalla de Faltantes, que vive en compras.
 *   · TESORERIA ve suppliers porque les programa pagos, y NO auditoría:
 *     cotejar lo que el SAT dice de nuestros comprobantes es otro trabajo.
 * Lo que cada quien puede HACER dentro de esas pantallas lo decide el sistema
 * de capacidades (requireCapability), no este mapa.
 */
/* NOTA SOBRE EL DASHBOARD, EL CONTRATO Y LOS REPORTES
 *
 * Ninguno aparece en las listas de los grupos operativos, y es a propósito: el
 * resumen del negocio, las condiciones comerciales con GDM y los reportes
 * —ventas por periodo, saldos, márgenes— son información de la DIRECCIÓN. Quien
 * captura no los necesita para trabajar, y verlos es ver el negocio entero.
 *
 * Ojo: los reportes DE NÓMINA son otra cosa y siguen con Recursos Humanos.
 * Cuelgan del módulo 'nomina', no de 'reports'. */
export const GROUP_MODULES: Record<WorkGroup, ModuleKey[]> = {
  /* 'nomina' sólo la alcanzan ADMIN_ALL y RECURSOS_HUMANOS: los sueldos, la
   * CURP, las cuentas bancarias y las órdenes de pensión alimenticia son el
   * dato más sensible del sistema, y no es un módulo que se le encienda a quien
   * captura facturas. */
  ADMIN_ALL: ALL_MODULES,
  VENTAS: [
    'invoices', 'carta_porte', 'credit_notes', 'customers', 'products',
    'xml_reader', 'pos', 'exchange_rates', 'mensajes',
  ],
  /* Almacen ve Produccion porque le surte el material a las ordenes: es quien
   * saca y devuelve (`produccion:consumir`). Lo demas de la planta no es suyo. */
  ALMACEN:   ['products', 'inventory', 'produccion', 'mensajes'],
  COMPRAS:   ['purchasing', 'suppliers', 'products', 'xml_reader', 'mensajes'],
  TESORERIA: ['treasury', 'treasury_banks', 'suppliers', 'exchange_rates', 'mensajes'],
  /* Cajero de mostrador: SÓLO la caja.
   *
   * VENTAS ya existía pero alcanza facturas, clientes y Carta Porte, que es
   * demasiado para quien únicamente cobra: un cajero con acceso a facturación
   * puede timbrar por error, y en un turno compartido nadie sabría quién fue.
   *
   * Este mapa es el que MANDA — el del frontend sólo decide qué pinta el menú.
   * Si sólo se hubiera agregado allá, el cajero no vería las otras pantallas
   * pero podría llegar a ellas escribiendo la URL. */
  /* El cajero recibe recados como cualquiera: 'se acabó el rollo de la
   * impresora' tiene que poder salir de la caja. */
  PUNTO_VENTA: ['pos', 'mensajes'],
  /* Recursos Humanos: la nómina completa y nada más.
   *
   * Ve 'nomina' y 'xml_reader' —lo segundo porque el expediente del personal se
   * puede rescatar de los recibos ya timbrados, y ese es justamente su trabajo—
   * más reportes y mensajes. NO ve facturas, clientes, inventarios ni tesorería:
   * quien maneja sueldos no necesita ver las ventas, y al revés tampoco. */
  RECURSOS_HUMANOS: ['nomina', 'checador', 'xml_reader', 'mensajes'],

  /* Contabilidad: el catálogo, las pólizas y los estados financieros.
   *
   * Su trabajo es el CONTROL contable, no capturar comprobantes: por eso NO ve
   * facturación, compras ni almacén (se retiraron a pedido). Conserva, en sólo
   * lectura, lo que necesita para explicar sus cifras y ligar terceros a sus
   * cuentas: clientes, proveedores, tesorería, el lector de XML y la auditoría
   * 69-B. El catálogo de Clientes se alcanza suelto (sin el menú de Facturas).
   *
   * NO ve 'nomina': el asiento de nómina le llega en cifras totales por
   * concepto, que es justo lo que necesita. El sueldo de cada trabajador con
   * nombre y apellido no. */
  CONTABILIDAD: [
    'contabilidad', 'auditoria', 'treasury', 'treasury_banks',
    'customers', 'suppliers', 'xml_reader', 'exchange_rates', 'mensajes',
  ],

  /* CHECADOR: la cuenta UNIVERSAL del personal que sólo checa (kiosko/celular).
   * Nada de nómina —ni sueldos ni el enrolamiento—: sólo `checador`, que abre el
   * check-in (POST /checador/checada). Quien enrola/administra es RECURSOS_HUMANOS
   * o ADMIN. La CARA identifica a cada quien; la cuenta sólo abre la puerta. */
  CHECADOR: ['checador'],
  /* COMERCIO ELECTRÓNICO: sólo la tienda en línea. El usuario administra su
   * e-commerce y no ve el ERP fiscal. El catálogo/inventario que el módulo
   * necesita los expone el propio e-commerce bajo requireModule('ecommerce'),
   * así que el grupo sólo necesita 'ecommerce'. SUPER_ADMIN ve todo. */
  ECOMMERCE: ['ecommerce'],
  /* PRODUCCION: la gente de planta. Productos e Inventario van porque las
   * pantallas de produccion buscan productos y almacenes; lo que pueden HACER
   * ahi lo deciden sus capacidades (sin ajustes de inventario). No ve costos
   * de base: el sueldo por hora de cada quien va dentro de las tarifas. */
  PRODUCCION: ['produccion', 'products', 'inventory', 'mensajes'],
};

export function groupCanAccess(group: WorkGroup | undefined, mod: ModuleKey): boolean {
  const g = group || 'ADMIN_ALL';
  return (GROUP_MODULES[g] || GROUP_MODULES.ADMIN_ALL).includes(mod);
}

/**
 * Middleware: exige que el usuario pertenezca a un grupo con acceso al módulo.
 * SUPER_ADMIN siempre pasa (opera la plataforma). Usar en rutas sensibles de
 * escritura para que, p.ej., un usuario de VENTAS no modifique inventarios.
 */
export function requireModule(mod: ModuleKey) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Autenticación requerida' });
    }
    if (req.user.role === 'SUPER_ADMIN') return next();
    const group = (req.user.workGroup as WorkGroup) || 'ADMIN_ALL';
    // Además del grupo, se respetan los MÓDULOS EXTRA otorgados al usuario
    // (una persona que hace varias funciones principales).
    const extra = (req.user.extraModules as ModuleKey[]) || [];
    /* Una sub-pantalla se ALCANZA por su padre: a quien recibió Tesorería como
     * módulo extra no hay que otorgarle los bancos por separado. Lo que sí se
     * mira por separado es si se los QUITARON (más abajo). */
    const alcance = MODULO_PADRE[mod] || mod;
    if (!groupCanAccess(group, alcance) && !extra.includes(alcance)) {
      return res.status(403).json({
        success: false,
        message: `Tu grupo de trabajo (${group}) no tiene acceso a este módulo.`,
      });
    }
    /* Módulos QUITADOS a este usuario. Es la única capa que RESTA, y por eso va
     * después: gana sobre el grupo y sobre los módulos extra. */
    const quitados = (req.user.deniedModules as ModuleKey[]) || [];
    if (quitados.includes(mod) || (MODULO_PADRE[mod] && quitados.includes(MODULO_PADRE[mod]!))) {
      return res.status(403).json({
        success: false,
        message: 'Este módulo está restringido para tu usuario.',
      });
    }
    // Además del grupo, la EMPRESA debe tener el módulo habilitado (servicios
    // contratados). undefined/vacío = sin restricción. SIEMPRE disponibles para
    // todas (no se restringen por empresa): el tablero y el XML del SAT.
    const SIEMPRE = ['dashboard', 'xml_reader'];
    const empMods = req.user.empresaModulos as ModuleKey[] | undefined;
    /* Una sub-pantalla se contrata con su padre: la empresa que tiene Tesorería
     * tiene sus bancos. */
    const contratado = MODULO_PADRE[mod] || mod;
    if (empMods && empMods.length && !SIEMPRE.includes(String(mod)) && !empMods.includes(contratado)) {
      return res.status(403).json({
        success: false,
        message: 'Esta empresa no tiene habilitado este módulo (servicios contratados).',
      });
    }
    return next();
  };
}
