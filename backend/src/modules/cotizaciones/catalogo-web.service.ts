/**
 * catalogo-web.service — el enlace que la empresa reparte, y que devuelve
 * cotizaciones.
 *
 * QUÉ ES. Una página pública, sin login, con las fotos y los precios de los
 * productos de UNA empresa. El visitante arma un carrito y pide cotización; de
 * este lado nace una cotización ABIERTA, con su folio, que la empresa sigue y
 * acaba facturando.
 *
 * QUÉ NO ES. No es la tienda de e-commerce: ahí se compra y se paga. Aquí no
 * hay dinero, no hay pedido y no hay inventario comprometido — se pide precio.
 * Por eso no cuelga de `ec_store` ni del módulo `ecommerce`: una empresa que
 * sólo factura puede repartir su catálogo sin contratar la tienda.
 *
 * TRES REGLAS QUE NO SE NEGOCIAN, porque la pantalla es pública:
 *
 *   1. El PRECIO lo pone el servidor. Del navegador sólo se cree qué producto y
 *      cuántas piezas; el importe se recalcula leyendo `products`. Si no, basta
 *      editar el JSON del carrito para cotizarse un tractor en un peso.
 *   2. NACE APAGADO (`catalogo_web.activo = FALSE`). Una página con los precios
 *      de la casa se prende a propósito, no por desplegar una migración.
 *   3. El visitante NO se da de alta como cliente. Sus datos viajan en la
 *      cotización y se marca `cliente_nuevo`; abrir el expediente fiscal con
 *      datos que nadie verificó llena el catálogo de clientes de basura.
 */

import { query } from '../../config/database';
import { ValidationError, NotFoundError, ConflictError } from '../../middleware/errorHandler';
import { fechaHoraMx } from '../../utils/fecha-mx';
import * as cot from './cotizaciones.service';

/** Tope de renglones: el mismo del formato de la cotización. */
const RENGLONES = 30;
/** Cuántas piezas puede pedir un renglón. Un tope que no estorba y frena el dedo pegado. */
const MAX_CANTIDAD = 999999;
/** Solicitudes web por empresa y por hora. Freno contra el envío automático. */
const TOPE_POR_HORA = 30;
/** Productos por página en la rejilla. */
const POR_PAGINA = 60;

/* ═══════════════════════════════════════════════════════════════════════════
   1. EL ENLACE (configuración, dentro de NEXO)
   ═══════════════════════════════════════════════════════════════════════════ */

/** Base pública donde vive el frontend. La misma que usa el storefront. */
const BASE_PUBLICA = (
  process.env.CATALOGO_PUBLIC_URL || process.env.STOREFRONT_PUBLIC_URL || 'https://hcgm.com.mx/erp'
).replace(/\/+$/, '');

export const enlaceDe = (slug: string) => `${BASE_PUBLICA}/c/${slug}`;

const ACENTOS: Record<string, string> = {
  'á': 'a', 'à': 'a', 'ä': 'a', 'â': 'a', 'é': 'e', 'è': 'e', 'ë': 'e', 'ê': 'e',
  'í': 'i', 'ì': 'i', 'ï': 'i', 'î': 'i', 'ó': 'o', 'ò': 'o', 'ö': 'o', 'ô': 'o',
  'ú': 'u', 'ù': 'u', 'ü': 'u', 'û': 'u', 'ñ': 'n', 'ç': 'c',
};

/**
 * El nombre de la empresa convertido en algo que se pueda dictar por teléfono.
 * Sin acentos ni mayúsculas: una dirección con tilde se escribe mal una vez de
 * cada dos, y entonces el catálogo "no existe".
 */
export function slugificar(texto: string): string {
  const base = String(texto || '')
    .toLowerCase()
    .replace(/[áàäâéèëêíìïîóòöôúùüûñç]/g, (c) => ACENTOS[c] || c)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base.slice(0, 60);
}

/** Un slug libre a partir del propuesto: `prokinesport`, `prokinesport-2`… */
async function slugLibre(propuesto: string, companyId: string): Promise<string> {
  const base = propuesto || 'catalogo';
  for (let i = 1; i <= 50; i++) {
    const cand = i === 1 ? base : `${base.slice(0, 56)}-${i}`;
    const r = await query<any>(
      `SELECT company_id FROM catalogo_web WHERE LOWER(slug) = LOWER($1)`, [cand]);
    if (!r.rows[0] || r.rows[0].company_id === companyId) return cand;
  }
  return `${base.slice(0, 50)}-${Date.now().toString(36)}`;
}

/**
 * La configuración del catálogo de la empresa. Si nunca se ha abierto, se crea
 * la fila APAGADA con un slug propuesto del nombre fiscal, para que la pantalla
 * tenga qué mostrar sin pedirle al usuario que invente una dirección.
 */
export async function leerConfig(companyId: string) {
  const r = await query<any>(
    `SELECT w.slug, w.activo, w.titulo, w.mensaje, w.mostrar_precios,
            c.business_name, c.rfc,
            -- Lo que llegue cae en Facturas -> Cotizaciones. Si la empresa no
            -- tiene ese modulo contratado, el catalogo recibiria solicitudes
            -- que nadie de la casa puede abrir: la pantalla lo avisa.
            (c.modulos_habilitados IS NULL
             OR 'invoices' = ANY(c.modulos_habilitados)) AS ver_en_facturas
       FROM catalogo_web w
       JOIN companies c ON c.id = w.company_id
      WHERE w.company_id = $1`, [companyId]);

  if (!r.rows[0]) {
    const emp = await query<any>(
      `SELECT business_name, rfc,
              (modulos_habilitados IS NULL OR 'invoices' = ANY(modulos_habilitados)) AS ver_en_facturas
         FROM companies WHERE id = $1`, [companyId]);
    if (!emp.rows[0]) throw new NotFoundError('Empresa no encontrada');
    const slug = await slugLibre(slugificar(emp.rows[0].business_name) || slugificar(emp.rows[0].rfc), companyId);
    await query(
      `INSERT INTO catalogo_web (company_id, slug, activo) VALUES ($1,$2,FALSE)
       ON CONFLICT (company_id) DO NOTHING`, [companyId, slug]);
    return {
      slug, activo: false, titulo: null, mensaje: null, mostrarPrecios: true,
      empresa: emp.rows[0].business_name, enlace: enlaceDe(slug),
      verEnFacturas: !!emp.rows[0].ver_en_facturas,
    };
  }

  const f = r.rows[0];
  return {
    slug: f.slug, activo: f.activo, titulo: f.titulo, mensaje: f.mensaje,
    mostrarPrecios: f.mostrar_precios, empresa: f.business_name, enlace: enlaceDe(f.slug),
    verEnFacturas: !!f.ver_en_facturas,
  };
}

export async function guardarConfig(companyId: string, d: any) {
  const slug = slugificar(d?.slug);
  if (slug.length < 3) {
    throw new ValidationError('La dirección del catálogo necesita al menos 3 letras o números.');
  }
  try {
    const r = await query<any>(
      `INSERT INTO catalogo_web (company_id, slug, activo, titulo, mensaje, mostrar_precios, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,NOW())
       ON CONFLICT (company_id) DO UPDATE
         SET slug = EXCLUDED.slug, activo = EXCLUDED.activo, titulo = EXCLUDED.titulo,
             mensaje = EXCLUDED.mensaje, mostrar_precios = EXCLUDED.mostrar_precios,
             updated_at = NOW()
       RETURNING slug, activo, titulo, mensaje, mostrar_precios`,
      [companyId, slug, !!d?.activo, (d?.titulo || '').slice(0, 160) || null,
       d?.mensaje || null, d?.mostrarPrecios !== false]);
    const f = r.rows[0];
    return {
      slug: f.slug, activo: f.activo, titulo: f.titulo, mensaje: f.mensaje,
      mostrarPrecios: f.mostrar_precios, enlace: enlaceDe(f.slug),
    };
  } catch (e: any) {
    /* 23505 = el índice único del slug. Pasa de verdad: dos empresas del mismo
     * grupo con nombres parecidos proponen el mismo. */
    if (e?.code === '23505') {
      throw new ConflictError(`La dirección «${slug}» ya la usa otro catálogo. Prueba con otra.`);
    }
    throw e;
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
   2. LA PÁGINA PÚBLICA
   ═══════════════════════════════════════════════════════════════════════════ */

export interface CatalogoPublico {
  companyId: string;
  slug: string;
  empresa: string;
  titulo: string | null;
  mensaje: string | null;
  mostrarPrecios: boolean;
}

/**
 * El catálogo por su dirección.
 *
 * Un catálogo apagado y uno que no existe contestan LO MISMO, a propósito: si
 * dijéramos «existe pero está apagado», el enlace de cualquier empresa sería
 * una forma de averiguar que es cliente de NEXO.
 */
export async function porSlug(slug: string): Promise<CatalogoPublico> {
  const r = await query<any>(
    `SELECT w.company_id, w.slug, w.activo, w.titulo, w.mensaje, w.mostrar_precios,
            c.business_name
       FROM catalogo_web w
       JOIN companies c ON c.id = w.company_id
      WHERE LOWER(w.slug) = LOWER($1)`, [String(slug || '').trim()]);
  const f = r.rows[0];
  if (!f || !f.activo) throw new NotFoundError('Este catálogo no está disponible.');
  return {
    companyId: f.company_id, slug: f.slug, empresa: f.business_name,
    titulo: f.titulo, mensaje: f.mensaje, mostrarPrecios: f.mostrar_precios,
  };
}

/**
 * Los productos que salen al catálogo: los ACTIVOS CON PRECIO.
 *
 * No se pide publicar nada producto por producto. El dueño del catálogo decide
 * con lo que ya usa todos los días: si un producto no se vende, se desactiva;
 * si todavía no tiene precio, no está listo para cotizarse. Un tercer concepto
 * («publicado en el catálogo») sería una lista más que mantener y la primera
 * que se queda vieja.
 */
export async function productos(
  companyId: string, filtros: { texto?: string; pagina?: number } = {}
) {
  const texto = String(filtros.texto || '').trim();
  const pagina = Math.max(1, Number(filtros.pagina) || 1);
  const like = texto ? `%${texto}%` : null;

  const r = await query<any>(
    `SELECT p.id, p.sku, p.name, p.description,
            p.base_price::float AS precio, p.unit_code, p.unit_name, p.clave_sat,
            (SELECT ARRAY_AGG(m.id ORDER BY m.orden, m.created_at)
               FROM ec_product_media m WHERE m.product_id = p.id) AS fotos
       FROM products p
      WHERE p.company_id = $1
        AND COALESCE(p.is_active, TRUE)
        AND p.deleted_at IS NULL
        AND COALESCE(p.base_price, 0) > 0
        AND ($2::text IS NULL OR p.name ILIKE $2 OR COALESCE(p.sku,'') ILIKE $2)
      ORDER BY p.name
      LIMIT $3 OFFSET $4`,
    [companyId, like, POR_PAGINA + 1, (pagina - 1) * POR_PAGINA]);

  const hayMas = r.rows.length > POR_PAGINA;
  return {
    productos: r.rows.slice(0, POR_PAGINA).map((p: any) => ({
      id: p.id, sku: p.sku, nombre: p.name, descripcion: p.description,
      precio: p.precio, unidad: p.unit_name || p.unit_code, unidadSat: p.unit_code,
      claveSat: p.clave_sat, fotos: p.fotos || [],
    })),
    pagina, hayMas,
  };
}

/* ═══════════════════════════════════════════════════════════════════════════
   3. PEDIR COTIZACIÓN
   ═══════════════════════════════════════════════════════════════════════════ */

const correoValido = (s: string) => /^[^@ ]+@[^@ ]+[.][^@ ]+$/.test(s);
const rfcValido = (s: string) => /^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$/.test(s);

export interface SolicitudWeb {
  persona?: string;            // FISICA | MORAL
  nombre?: string;             // nombre o razón social
  rfc?: string;
  email?: string;
  telefono?: string;
  calle?: string;
  colonia?: string;
  cp?: string;
  ciudad?: string;
  comentario?: string;
  lineas?: Array<{ productId?: string; cantidad?: any }>;
}

/** Lo que el visitante tecleó, revisado. Lanza con un mensaje que él pueda leer. */
function revisarContacto(s: SolicitudWeb) {
  const persona = String(s.persona || '').toUpperCase() === 'MORAL' ? 'MORAL' : 'FISICA';
  const nombre = String(s.nombre || '').trim().slice(0, 255);
  if (nombre.length < 3) {
    throw new ValidationError(persona === 'MORAL'
      ? 'Escribe la razón social de la empresa.'
      : 'Escribe tu nombre completo.');
  }

  const email = String(s.email || '').trim().toLowerCase().slice(0, 160);
  const telefono = String(s.telefono || '').trim().slice(0, 40);
  if (!email && !telefono) {
    throw new ValidationError('Deja un correo o un teléfono: es por donde te vamos a contestar.');
  }
  if (email && !correoValido(email)) throw new ValidationError('El correo no parece estar bien escrito.');

  const rfc = String(s.rfc || '').trim().toUpperCase().replace(/[^A-ZÑ&0-9]/g, '').slice(0, 13);
  /* El RFC es OPCIONAL —quien pide precio todavía no está facturando— pero si
   * lo escribe, mal escrito no sirve: con él se busca si ya es cliente. */
  if (rfc && !rfcValido(rfc)) {
    throw new ValidationError('El RFC no tiene la forma de un RFC. Déjalo vacío si no lo tienes a mano.');
  }

  return {
    persona, nombre, email: email || null, telefono: telefono || null, rfc: rfc || null,
    calle: String(s.calle || '').trim().slice(0, 255) || null,
    colonia: String(s.colonia || '').trim().slice(0, 255) || null,
    cp: String(s.cp || '').replace(/[^0-9]/g, '').slice(0, 5) || null,
    ciudad: String(s.ciudad || '').trim().slice(0, 255) || null,
    comentario: String(s.comentario || '').trim().slice(0, 1000) || null,
  };
}

/** El carrito, resuelto contra la base. El precio del navegador no se mira. */
async function resolverCarrito(companyId: string, lineas: SolicitudWeb['lineas']) {
  const crudas = Array.isArray(lineas) ? lineas : [];
  if (!crudas.length) throw new ValidationError('El carrito está vacío.');

  /* Dos veces el mismo producto es un renglón con más piezas, no dos renglones:
   * así sale en el papel y así se factura. */
  const porProducto = new Map<string, number>();
  for (const l of crudas) {
    const id = String(l?.productId || '').trim();
    if (!id) continue;
    const cant = Number(l?.cantidad);
    if (!isFinite(cant) || cant <= 0) throw new ValidationError('Hay un renglón sin cantidad.');
    if (cant > MAX_CANTIDAD) throw new ValidationError('Esa cantidad es demasiado grande.');
    porProducto.set(id, (porProducto.get(id) || 0) + cant);
  }
  const ids = [...porProducto.keys()];
  if (!ids.length) throw new ValidationError('El carrito está vacío.');
  if (ids.length > RENGLONES) {
    throw new ValidationError(`Una cotización lleva hasta ${RENGLONES} productos distintos.`);
  }

  const r = await query<any>(
    `SELECT id, sku, name, description, base_price::float AS precio,
            unit_code, clave_sat
       FROM products
      WHERE company_id = $1 AND id = ANY($2::uuid[])
        AND COALESCE(is_active, TRUE) AND deleted_at IS NULL
        AND COALESCE(base_price, 0) > 0`,
    [companyId, ids]);

  if (r.rows.length !== ids.length) {
    /* Pasa de verdad: la pestaña estuvo abierta mientras alguien desactivó el
     * producto o le quitó el precio. Decirlo es mejor que cotizar un fantasma. */
    throw new ValidationError('Alguno de los productos ya no está disponible. Vuelve a cargar la página.');
  }

  const porId = new Map(r.rows.map((p: any) => [p.id, p]));
  return ids.map((id) => {
    const p: any = porId.get(id);
    return {
      productId: p.id,
      clave: p.sku || null,
      unidadSat: p.unit_code,
      claveSat: p.clave_sat,
      descripcion: p.name,
      cantidad: porProducto.get(id),
      precio: p.precio,
      descuento: 0,
    };
  });
}

/**
 * Si quien pide ya es cliente, se le reconoce y se completan de su expediente
 * los datos que no escribió. Se busca por RFC y, si no lo dio, por correo.
 */
async function buscarCliente(companyId: string, rfc: string | null, email: string | null) {
  const campos = `id, business_name, street, ext_number, neighborhood, postal_code,
                  city, municipality, state, address`;
  if (rfc) {
    const r = await query<any>(
      `SELECT ${campos} FROM customers
        WHERE company_id = $1 AND rfc = UPPER($2) AND deleted_at IS NULL LIMIT 1`,
      [companyId, rfc]);
    if (r.rows[0]) return r.rows[0];
  }
  if (email) {
    const r = await query<any>(
      `SELECT ${campos} FROM customers
        WHERE company_id = $1 AND LOWER(email) = LOWER($2) AND deleted_at IS NULL LIMIT 1`,
      [companyId, email]);
    if (r.rows[0]) return r.rows[0];
  }
  return null;
}

/** El renglón de notas que lee quien va a dar seguimiento. */
function notaDe(c: ReturnType<typeof revisarContacto>, nuevo: boolean) {
  const lineas = [
    nuevo
      ? 'CLIENTE NUEVO — no está en el catálogo de clientes.'
      : 'Ya es cliente: se ligó a su expediente.',
    `Pedida desde el catálogo web el ${fechaHoraMx()}.`,
    `Tipo: persona ${c.persona === 'MORAL' ? 'moral' : 'física'}.`,
  ];
  if (c.rfc) lineas.push(`RFC que dio: ${c.rfc}`);
  if (c.email) lineas.push(`Correo: ${c.email}`);
  if (c.telefono) lineas.push(`Teléfono: ${c.telefono}`);
  if (c.comentario) lineas.push(`Dice: ${c.comentario}`);
  if (nuevo) {
    lineas.push('');
    lineas.push('Antes de facturar hay que darlo de alta en Clientes con sus datos fiscales (régimen, uso del CFDI y domicilio del SAT): lo de arriba lo escribió él y nadie lo ha verificado.');
  }
  return lineas.join('\n');
}

/**
 * La solicitud del visitante, convertida en cotización.
 *
 * Se apoya en `cotizaciones.guardar`, que es quien sabe de folios, del tope de
 * abiertas y de los renglones: una cotización del catálogo tiene que ser
 * indistinguible de una capturada a mano, o el PDF y la conversión a factura
 * dejarían de servir para ella.
 */
export async function pedirCotizacion(slug: string, s: SolicitudWeb) {
  const cat = await porSlug(slug);

  /* Freno: sin esto, un script deja cientos de cotizaciones en una noche y el
   * tope de abiertas se come el trabajo de verdad. */
  const ult = await query<any>(
    `SELECT COUNT(*)::int AS n FROM cotizaciones
      WHERE company_id = $1 AND origen = 'WEB' AND created_at > NOW() - INTERVAL '1 hour'`,
    [cat.companyId]);
  if (ult.rows[0].n >= TOPE_POR_HORA) {
    throw new ConflictError('Estamos recibiendo muchas solicitudes en este momento. Inténtalo en un rato, por favor.');
  }

  const c = revisarContacto(s);
  const lineas = await resolverCarrito(cat.companyId, s.lineas);
  const cliente = await buscarCliente(cat.companyId, c.rfc, c.email);
  const nuevo = !cliente;

  /* El domicilio: lo que escribió él manda, y lo que dejó en blanco se completa
   * del expediente. Al revés sería pisarle la dirección de entrega con la
   * fiscal, que es justo lo que no quiere quien pide a otra sucursal. */
  const calleCliente = cliente
    ? ([cliente.street, cliente.ext_number].filter(Boolean).join(' ').trim() || cliente.address || null)
    : null;
  const ciudadCliente = cliente
    ? ([cliente.city || cliente.municipality, cliente.state].filter(Boolean).join(', ') || null)
    : null;

  const guardada = await cot.guardar(cat.companyId, {
    customerId: cliente?.id || null,
    clienteNombre: cliente?.business_name || c.nombre,
    clienteCalle: c.calle || calleCliente,
    clienteColonia: c.colonia || (cliente?.neighborhood || null),
    clienteCp: c.cp || (cliente?.postal_code || null),
    clienteCiudad: c.ciudad || ciudadCliente,
    notas: notaDe(c, nuevo),
    lineas,
  });

  /* Las marcas de origen van en un UPDATE aparte porque `guardar` es el
   * guardado común de la pantalla y no tiene por qué saber de la web. Si este
   * UPDATE fallara, la cotización ya existe —que es lo que no se puede perder—
   * y lo único que faltaría es la etiqueta. */
  await query(
    `UPDATE cotizaciones
        SET origen = 'WEB', cliente_rfc = $2, cliente_email = $3, cliente_tel = $4,
            cliente_persona = $5, cliente_nuevo = $6
      WHERE id = $1`,
    [guardada.id, c.rfc, c.email, c.telefono, c.persona, nuevo]);

  const f = await query<any>(
    `SELECT serie, folio FROM cotizaciones WHERE id = $1`, [guardada.id]);

  return {
    serie: f.rows[0]?.serie || '',
    folio: f.rows[0]?.folio || 0,
    total: guardada.total,
    clienteNuevo: nuevo,
    empresa: cat.empresa,
  };
}
