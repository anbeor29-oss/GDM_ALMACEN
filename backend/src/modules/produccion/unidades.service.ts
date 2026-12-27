/**
 * Unidades, presentaciones y equivalencias — la parte que habla con la base.
 *
 *  La aritmetica vive en unidades.ts y no toca la base. Aqui solo se lee, se
 *  escribe y se arma lo que la pantalla necesita.
 *
 *  Reglas que se sostienen desde aqui:
 *   · El catalogo de unidades es GLOBAL: se lee, no se escribe desde la app.
 *   · Las presentaciones y las equivalencias son POR EMPRESA, siempre
 *     filtradas por company_id.
 *   · Una equivalencia nueva CIERRA la anterior en vez de pisarla: el factor
 *     con el que se costeo un lote del ano pasado tiene que seguir ahi.
 */

import { query, transaction } from '../../config/database';
import { HOY_MX } from '../../utils/fecha-mx';
import { ValidationError, NotFoundError } from '../../middleware/errorHandler';
import logger from '../../middleware/logger';
import { exigirCantidad } from './captura';
import {
  Magnitud, Unidad, Equivalencia, esMagnitud, convertir,
  revisarFactor, AvisoFactor, ResultadoConversion, ConversionImposible, _interno,
} from './unidades';

const { aEntero } = _interno;

// ---------------------------------------------------------------------------
// Catalogo global
// ---------------------------------------------------------------------------

function aUnidad(r: any): Unidad {
  return {
    codigo: r.codigo,
    nombre: r.nombre,
    magnitud: r.magnitud,
    factorBase: String(r.factor_base),
    claveSat: r.clave_sat,
    esBase: r.es_base,
  };
}

/** Todas las unidades activas, agrupadas por magnitud para la pantalla. */
export async function catalogoUnidades(): Promise<{
  magnitudes: { magnitud: Magnitud; base: string; unidades: Unidad[] }[];
  total: number;
}> {
  const r = await query<any>(
    `SELECT codigo, nombre, magnitud, factor_base, clave_sat, es_base, nota
       FROM unidades_medida WHERE activa
      ORDER BY magnitud, es_base DESC, factor_base`,
  );

  const porMagnitud = new Map<Magnitud, Unidad[]>();
  for (const fila of r.rows) {
    const u = aUnidad(fila);
    if (!porMagnitud.has(u.magnitud)) porMagnitud.set(u.magnitud, []);
    porMagnitud.get(u.magnitud)!.push(u);
  }

  return {
    magnitudes: [...porMagnitud.entries()].map(([magnitud, unidades]) => ({
      magnitud,
      base: unidades.find((u) => u.esBase)?.codigo || '',
      unidades,
    })),
    total: r.rows.length,
  };
}

/** Una unidad por su codigo. Devuelve null en vez de reventar: el llamador
 *  casi siempre quiere dar un mensaje propio. */
export async function unidad(codigo: string): Promise<Unidad | null> {
  const r = await query<any>(
    `SELECT codigo, nombre, magnitud, factor_base, clave_sat, es_base
       FROM unidades_medida WHERE codigo = $1 AND activa`,
    [String(codigo || '').trim().toUpperCase()],
  );
  return r.rows[0] ? aUnidad(r.rows[0]) : null;
}

// ---------------------------------------------------------------------------
// Equivalencias del producto
// ---------------------------------------------------------------------------

export interface EquivalenciaGuardada extends Equivalencia {
  id: string;
  vigenteDesde: string;
  vigenteHasta: string | null;
  autorizadoPor: string | null;
  autorizadoNombre?: string | null;
}

function aEquivalencia(r: any): EquivalenciaGuardada {
  return {
    id: r.id,
    magnitudDe: r.magnitud_de,
    magnitudA: r.magnitud_a,
    factor: String(r.factor),
    descripcion: r.descripcion,
    fuente: r.fuente,
    vigenteDesde: r.vigente_desde_fmt,
    vigenteHasta: r.vigente_hasta_fmt,
    autorizadoPor: r.autorizado_por,
    autorizadoNombre: r.autorizado_nombre,
  };
}

/**
 * Las equivalencias de un producto.
 *
 * Por omision devuelve las VIGENTES. Con `historial` devuelve tambien las
 * cerradas, que es lo que hace falta para defender el costo de un lote viejo.
 */
export async function equivalenciasDe(
  companyId: string,
  productId: string,
  opciones: { historial?: boolean } = {},
): Promise<EquivalenciaGuardada[]> {
  const filtro = opciones.historial ? '' : 'AND e.vigente_hasta IS NULL';
  const r = await query<any>(
    `SELECT e.id, e.magnitud_de, e.magnitud_a, e.factor, e.descripcion, e.fuente,
            TO_CHAR(e.vigente_desde, 'DD/MM/YYYY') AS vigente_desde_fmt,
            TO_CHAR(e.vigente_hasta, 'DD/MM/YYYY') AS vigente_hasta_fmt,
            e.autorizado_por,
            NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), '')
              AS autorizado_nombre
       FROM producto_equivalencias e
       LEFT JOIN users u ON u.id = e.autorizado_por
      WHERE e.company_id = $1 AND e.product_id = $2 AND e.deleted_at IS NULL ${filtro}
      ORDER BY e.vigente_hasta IS NOT NULL, e.magnitud_de, e.magnitud_a, e.vigente_desde DESC`,
    [companyId, productId],
  );
  return r.rows.map(aEquivalencia);
}

export interface NuevaEquivalencia {
  magnitudDe: string;
  magnitudA: string;
  factor: string | number;
  descripcion?: string;
  fuente?: string;
  /** Para la frase de comprobacion: con este gramaje, una bolsa pesaria X. */
  ejemplo?: { cantidad: string | number; unidad: string; nombre?: string };
  /** El usuario ya vio el aviso de orden de magnitud y lo acepto. */
  confirmado?: boolean;
}

/**
 * Guarda una equivalencia. Si ya habia una vigente para el mismo par de
 * magnitudes, la CIERRA (vigente_hasta = ayer) en vez de borrarla.
 *
 * Si el factor sale del rango de cordura y no viene `confirmado`, NO guarda:
 * devuelve el aviso para que la pantalla lo enseñe. Asi es como un error de
 * mil se ve antes de entrar.
 */
export async function guardarEquivalencia(
  companyId: string,
  productId: string,
  datos: NuevaEquivalencia,
  usuarioId?: string,
): Promise<{
  guardada: boolean;
  aviso: AvisoFactor;
  id?: string;
  cerroAnterior?: boolean;
  /** TRUE si lo que se reemplazo se habia capturado HOY: fue una correccion,
   *  no un cambio con historia. La pantalla lo dice distinto. */
  fueCorreccion?: boolean;
}> {
  const de = String(datos.magnitudDe || '').toUpperCase();
  const a = String(datos.magnitudA || '').toUpperCase();

  if (!esMagnitud(de) || !esMagnitud(a)) {
    throw new ValidationError(
      `Magnitud desconocida. Las que hay son: MASA, VOLUMEN, LONGITUD, SUPERFICIE, PIEZA, TIEMPO, ENERGIA, POTENCIA.`,
    );
  }
  if (de === a) {
    throw new ValidationError(
      'Una equivalencia es entre magnitudes DISTINTAS. Dentro de la misma magnitud la conversión ya la hace el catálogo.',
    );
  }

  /* Antes que el aviso, porque el aviso se puede confirmar: con «guardar de
   * todos modos», un "1,250" llegaba hasta la base y un NaN se quedaba guardado
   * -para Postgres, NaN es mayor que cero-. */
  const factor = exigirCantidad(datos.factor, 'el factor');

  // Que el producto sea de esta empresa. Sin esto, un id ajeno escribiria aqui.
  const p = await query<any>(
    `SELECT id, name FROM products WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
    [productId, companyId],
  );
  if (!p.rows[0]) throw new NotFoundError('Ese producto no existe en esta empresa.');

  const aviso = revisarFactor(de, a, factor, datos.ejemplo);
  if (aviso.nivel === 'revisar' && !datos.confirmado) {
    return { guardada: false, aviso };
  }

  const resultado = await transaction(async (c) => {
    // Hay DOS casos distintos y tratarlos igual revienta:
    //
    //  (a) El factor vigente se capturo ANTES de hoy. Es un cambio real: se
    //      repeso el material, cambio el proveedor. Se CIERRA ayer, y queda en
    //      el historial para defender el costo de los lotes que uso ese
    //      factor.
    //
    //  (b) El factor vigente se capturo HOY MISMO. Entonces no hubo dos
    //      factores: hubo una correccion de captura. Cerrarlo ayer lo dejaria
    //      con vigente_hasta ANTERIOR a vigente_desde, que el CHECK rechaza
    //      -y asi reventaba-. Se marca borrado: sigue en la tabla, pero no
    //      finge haber estado vigente un dia que no lo estuvo.
    const cerro = await c.query(
      `UPDATE producto_equivalencias
          SET vigente_hasta = CASE WHEN vigente_desde < ${HOY_MX}
                                   THEN ${HOY_MX} - 1 ELSE vigente_hasta END,
              deleted_at    = CASE WHEN vigente_desde >= ${HOY_MX}
                                   THEN NOW() ELSE deleted_at END
        WHERE company_id = $1 AND product_id = $2
          AND magnitud_de = $3 AND magnitud_a = $4
          AND vigente_hasta IS NULL AND deleted_at IS NULL
        RETURNING (deleted_at IS NOT NULL) AS fue_correccion`,
      [companyId, productId, de, a],
    );

    const ins = await c.query(
      `INSERT INTO producto_equivalencias
         (company_id, product_id, magnitud_de, magnitud_a, factor,
          descripcion, fuente, autorizado_por, vigente_desde)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,${HOY_MX}) RETURNING id`,
      [companyId, productId, de, a, factor,
       datos.descripcion || null, datos.fuente || null, usuarioId || null],
    );

    return {
      id: ins.rows[0].id,
      cerroAnterior: (cerro.rowCount || 0) > 0,
      /* TRUE cuando se corrigio un factor capturado hoy mismo, en vez de
       * cerrar uno que ya llevaba dias en uso. La pantalla lo dice distinto:
       * «corregido» no es lo mismo que «cambiado desde hoy». */
      fueCorreccion: cerro.rows[0]?.fue_correccion === true,
    };
  });

  logger.info(
    `Equivalencia ${de}->${a} = ${factor} para producto ${productId} (empresa ${companyId})`
    + (resultado.fueCorreccion ? ', corrigió la de hoy'
       : resultado.cerroAnterior ? ', cerró la anterior' : ''),
  );

  return { guardada: true, aviso, ...resultado };
}

/** Revisa un factor sin guardarlo. Es lo que la pantalla llama al teclear. */
export function revisar(
  magnitudDe: string,
  magnitudA: string,
  factor: string | number,
  ejemplo?: { cantidad: string | number; unidad: string; nombre?: string },
): AvisoFactor {
  const de = String(magnitudDe || '').toUpperCase();
  const a = String(magnitudA || '').toUpperCase();
  if (!esMagnitud(de) || !esMagnitud(a)) {
    return { nivel: 'revisar', mensaje: 'Magnitud desconocida.' };
  }
  return revisarFactor(de, a, factor, ejemplo);
}

// ---------------------------------------------------------------------------
// Presentaciones
// ---------------------------------------------------------------------------

export interface Presentacion {
  id: string;
  nombre: string;
  piezas: string;
  claveSat: string | null;
  esVenta: boolean;
  esCompra: boolean;
}

export async function presentacionesDe(
  companyId: string,
  productId: string,
): Promise<Presentacion[]> {
  const r = await query<any>(
    `SELECT id, nombre, piezas, clave_sat, es_venta, es_compra
       FROM producto_presentaciones
      WHERE company_id = $1 AND product_id = $2 AND deleted_at IS NULL
      ORDER BY piezas`,
    [companyId, productId],
  );
  return r.rows.map((x: any) => ({
    id: x.id,
    nombre: x.nombre,
    piezas: String(x.piezas),
    claveSat: x.clave_sat,
    esVenta: x.es_venta,
    esCompra: x.es_compra,
  }));
}

export async function guardarPresentacion(
  companyId: string,
  productId: string,
  datos: { nombre: string; piezas: string | number; claveSat?: string;
           esVenta?: boolean; esCompra?: boolean },
  usuarioId?: string,
): Promise<{ id: string }> {
  const nombre = String(datos.nombre || '').trim();
  if (!nombre) throw new ValidationError('La presentación necesita nombre: par, millar, caja de 144.');

  const piezas = exigirCantidad(datos.piezas, 'cuántas piezas trae la presentación');

  const p = await query<any>(
    `SELECT id FROM products WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
    [productId, companyId],
  );
  if (!p.rows[0]) throw new NotFoundError('Ese producto no existe en esta empresa.');

  // La clave del SAT, si viene, se coteja contra el catalogo. No se inventa.
  let claveSat: string | null = null;
  if (datos.claveSat) {
    const clave = String(datos.claveSat).trim().toUpperCase();
    const c = await query<any>(
      `SELECT catalog_key FROM sat_catalogs
        WHERE catalog_name = 'c_ClaveUnidad' AND catalog_key = $1`,
      [clave],
    );
    if (!c.rows[0]) {
      throw new ValidationError(
        `La clave ${clave} no está en el catálogo c_ClaveUnidad del SAT. `
        + 'Déjala vacía y se facturará por pieza.',
      );
    }
    claveSat = clave;
  }

  try {
    const r = await query<any>(
      `INSERT INTO producto_presentaciones
         (company_id, product_id, nombre, piezas, clave_sat, es_venta, es_compra, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [companyId, productId, nombre, piezas, claveSat,
       datos.esVenta !== false, datos.esCompra === true, usuarioId || null],
    );
    return { id: r.rows[0].id };
  } catch (e: any) {
    if (e.code === '23505') {
      throw new ValidationError(`Este producto ya tiene una presentación llamada "${nombre}".`);
    }
    throw e;
  }
}

export async function borrarPresentacion(
  companyId: string,
  presentacionId: string,
): Promise<{ borrada: boolean }> {
  const r = await query(
    `UPDATE producto_presentaciones SET deleted_at = NOW()
      WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
    [presentacionId, companyId],
  );
  return { borrada: (r.rowCount || 0) > 0 };
}

// ---------------------------------------------------------------------------
// En que unidad lleva el almacen un producto
// ---------------------------------------------------------------------------

/**
 * La unidad en que el almacen lleva un producto, o por que no se puede saber.
 *
 *  NUNCA SUPONE. Antes, si la clave del producto no estaba en el catalogo se
 *  tomaba la de la receta: una receta que pide 5 KGM de algo que el almacen
 *  lleva en cajas sacaba 5 CAJAS, sin un solo aviso (garantia G1).
 *
 *  Una clave que no esta en el catalogo -XBX, caja; SET, juego- no es una
 *  unidad de medida: es una forma de agrupar piezas. Cuantas trae solo lo puede
 *  decir la presentacion DE ESE producto, porque la caja de uno trae 100 y la
 *  de otro 144.
 */
export async function unidadDeInventario(
  companyId: string, productId: string, codigo: string,
): Promise<{ unidad: Unidad | null; motivo?: string; comoSeArregla?: string }> {
  const conocida = await unidad(codigo);
  if (conocida) return { unidad: conocida };

  const clave = String(codigo || '').trim().toUpperCase();
  const pres = (await presentacionesDe(companyId, productId))
    .filter((p) => String(p.claveSat || '').trim().toUpperCase() === clave);

  if (pres.length === 0) {
    return {
      unidad: null,
      motivo: `El almacén lleva este producto en ${clave}, y esa clave no dice cuánto es: `
        + 'una caja puede traer 100 piezas o 144.',
      comoSeArregla: `Agrégale en Producción → Unidades y equivalencias una presentación `
        + `con la clave ${clave}, diciendo cuántas piezas trae.`,
    };
  }

  const distintas = new Set(pres.map((p) => String(aEntero(p.piezas))));
  if (distintas.size > 1) {
    return {
      unidad: null,
      motivo: `Este producto tiene varias presentaciones con la clave ${clave} `
        + `(${pres.map((p) => `${p.nombre}: ${Number(p.piezas)}`).join(', ')}) y no se sabe `
        + 'cuál es la que cuenta el almacén.',
      comoSeArregla: `Deja la clave ${clave} solo en la presentación que usa el almacén.`,
    };
  }

  return {
    unidad: {
      codigo: clave, nombre: pres[0].nombre, magnitud: 'PIEZA',
      factorBase: pres[0].piezas, claveSat: clave, esBase: false,
    },
  };
}

// ---------------------------------------------------------------------------
// Conversion con todo lo que hace falta leido de la base
// ---------------------------------------------------------------------------

/**
 * Convierte una cantidad de un producto entre dos unidades, buscando sola la
 * equivalencia cuando hay salto de magnitud.
 *
 * Si falta el factor, lanza ConversionImposible con el par de magnitudes, que
 * es lo que la pantalla necesita para ofrecer capturarlo.
 */
export async function convertirDeProducto(
  companyId: string,
  productId: string,
  cantidad: string | number,
  desdeCodigo: string,
  hastaCodigo: string,
  decimales = 6,
): Promise<ResultadoConversion> {
  const [desde, hasta] = await Promise.all([unidad(desdeCodigo), unidad(hastaCodigo)]);

  if (!desde) throw new ValidationError(`No conozco la unidad "${desdeCodigo}".`);
  if (!hasta) throw new ValidationError(`No conozco la unidad "${hastaCodigo}".`);

  // Dentro de la misma magnitud no hace falta leer nada mas.
  if (desde.magnitud === hasta.magnitud) {
    return convertir(cantidad, desde, hasta, [], decimales);
  }

  const eqs = await equivalenciasDe(companyId, productId);
  return convertir(cantidad, desde, hasta, eqs, decimales);
}

/** Lo que la ficha del producto enseña de un vistazo. */
export async function fichaUnidades(companyId: string, productId: string) {
  const [p, eqs, pres] = await Promise.all([
    query<any>(
      `SELECT p.id, p.sku, p.name, p.unit_code, p.unit_name, p.internal_unit,
              u.magnitud AS unidad_magnitud
         FROM products p
         LEFT JOIN unidades_medida u ON u.codigo = p.unit_code
        WHERE p.id = $1 AND p.company_id = $2 AND p.deleted_at IS NULL`,
      [productId, companyId],
    ),
    equivalenciasDe(companyId, productId),
    presentacionesDe(companyId, productId),
  ]);

  if (!p.rows[0]) throw new NotFoundError('Ese producto no existe en esta empresa.');
  const f = p.rows[0];

  /* La misma pregunta que se hace el costeo, contestada por la misma funcion:
   * si la pantalla dijera «reconocida» y el costeo no, uno de los dos miente. */
  const inv = f.unidad_magnitud
    ? null : await unidadDeInventario(companyId, productId, f.unit_code);

  return {
    producto: { id: f.id, sku: f.sku, nombre: f.name },
    unidad: {
      codigo: f.unit_code,
      nombre: f.unit_name,
      magnitud: f.unidad_magnitud || inv?.unidad?.magnitud || null,
      /* Si no se sabe cuanto es, no se puede convertir nada. Hay que decirlo,
       * no callarlo, y decir tambien como se arregla. */
      reconocida: !!f.unidad_magnitud || !!inv?.unidad,
      motivo: inv?.motivo,
      comoSeArregla: inv?.comoSeArregla,
    },
    unidadInterna: f.internal_unit || null,
    equivalencias: eqs,
    presentaciones: pres,
  };
}
