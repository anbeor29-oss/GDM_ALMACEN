/**
 * COTIZACIONES — el documento anterior a la factura.
 *
 * Se arma, se manda, el cliente la aprueba —entera o en parte— y entonces se
 * factura. No es un CFDI y no se timbra. Convertirla sí crea una factura de
 * verdad, en BORRADOR, para revisarla antes de timbrar.
 *
 * LO QUE NO SE DUPLICA
 * La factura la crea `createInvoice`, la misma de siempre: ahí viven los
 * impuestos, el folio, el consecutivo y el cuadre. Armar el INSERT aquí sería
 * la tercera forma de crear una factura, y la tercera que se queda atrás el día
 * que cambie el Anexo 20.
 */

import { query, transaction, transactionQuery } from '../../config/database';
import { ValidationError, NotFoundError, ConflictError } from '../../middleware/errorHandler';
import * as invoicesService from '../invoices/invoices.service';
import type { PoolClient } from 'pg';
import { HOY_MX } from '../../utils/fecha-mx';

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const txt = (v: any, max: number): string | null => {
  const s = v == null ? '' : String(v).trim();
  return s ? s.slice(0, max) : null;
};
const num = (v: any) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Cuántas cotizaciones ABIERTAS se permiten por empresa. Lo pidió el usuario. */
export const TOPE_ABIERTAS = 50;

/** Cuántos renglones tiene el formato. */
export const RENGLONES = 30;

/* ═══════════════════════════════════════════════════════════════════════════
   1. LOS TRES COMBOS DEL ENCABEZADO
   ═══════════════════════════════════════════════════════════════════════════ */

export type TipoCatalogo = 'VIGENCIA' | 'CONDICIONES' | 'VENDEDOR';
const TIPOS: TipoCatalogo[] = ['VIGENCIA', 'CONDICIONES', 'VENDEDOR'];

/**
 * Un dato sembrado en cada combo, la primera vez.
 *
 * EL COMBO VACÍO NO SE VE COMO UN COMBO
 * Vigencia, Condiciones y Vendedor siempre tuvieron su «+» para agregar lo que
 * no estuviera. Pero el catálogo nacía vacío: la lista mostraba sólo «— sin
 * especificar —» y el campo parecía muerto, así que nadie descubría que ahí se
 * podían guardar las condiciones de la casa. Con un dato dentro, la lista se
 * entiende sola y el «+» se usa para lo siguiente.
 *
 * Son los tres que pidió el usuario. Se siembran por EMPRESA y sólo cuando ese
 * tipo está vacío: si alguien ya capturó los suyos, no se le mete nada.
 */
const SEMILLAS: Array<{ tipo: TipoCatalogo; nombre: string }> = [
  { tipo: 'VIGENCIA', nombre: '8 días' },
  { tipo: 'CONDICIONES', nombre: '15 días de crédito' },
  { tipo: 'VENDEDOR', nombre: 'mostrador' },
];

export async function asegurarCatalogos(companyId: string) {
  for (const s of SEMILLAS) {
    try {
      /* Los tres parámetros van CASTEADOS a propósito. Sin el cast, `$2`
       * aparece dos veces —en la lista del SELECT, donde no tiene tipo, y en
       * el WHERE, donde se compara contra una columna varchar— y Postgres se
       * niega: «se dedujeron tipos de dato inconsistentes para el parámetro
       * $2». Lo cachó un EXPLAIN antes de que llegara a la pantalla. */
      await query(
        `INSERT INTO cotizacion_catalogos (company_id, tipo, nombre)
         SELECT $1::uuid, $2::varchar, $3::varchar
          WHERE NOT EXISTS (
                SELECT 1 FROM cotizacion_catalogos
                 WHERE company_id = $1::uuid AND tipo = $2::varchar
              )`,
        [companyId, s.tipo, s.nombre]
      );
    } catch {
      /* Dos pantallas abiertas a la vez pueden sembrar al mismo tiempo y
       * tropezar con el índice único. No es un error que le importe a nadie:
       * el dato ya quedó. */
    }
  }
}

export async function listarCatalogos(companyId: string) {
  await asegurarCatalogos(companyId);
  const r = await query<any>(
    `SELECT id, tipo, nombre FROM cotizacion_catalogos
      WHERE company_id = $1 AND activo
      ORDER BY tipo, nombre`,
    [companyId]
  );
  const de = (t: TipoCatalogo) => r.rows.filter((x: any) => x.tipo === t)
    .map((x: any) => ({ id: x.id, nombre: x.nombre }));
  return { vigencias: de('VIGENCIA'), condiciones: de('CONDICIONES'), vendedores: de('VENDEDOR') };
}

export async function agregarCatalogo(companyId: string, tipo: string, nombre: string) {
  const t = String(tipo || '').toUpperCase() as TipoCatalogo;
  if (!TIPOS.includes(t)) throw new ValidationError(`Tipo de catálogo desconocido: ${tipo}`);
  const n = txt(nombre, 120);
  if (!n) throw new ValidationError('Escribe el nombre');
  try {
    const r = await query<any>(
      `INSERT INTO cotizacion_catalogos (company_id, tipo, nombre)
       VALUES ($1,$2,$3) RETURNING id, tipo, nombre`,
      [companyId, t, n]
    );
    return r.rows[0];
  } catch (e: any) {
    /* Ya existe escrito de otra forma: se devuelve el que hay en vez de fallar.
     * El usuario quiere seguir capturando, no enterarse de un índice único. */
    if (e?.code === '23505') {
      const ya = await query<any>(
        `SELECT id, tipo, nombre FROM cotizacion_catalogos
          WHERE company_id=$1 AND tipo=$2 AND UPPER(TRIM(nombre))=UPPER(TRIM($3)) LIMIT 1`,
        [companyId, t, n]
      );
      if (ya.rows[0]) return ya.rows[0];
    }
    throw e;
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
   2. EL PIE DEL FORMATO (por empresa)
   ═══════════════════════════════════════════════════════════════════════════ */

export async function leerConfig(companyId: string) {
  const r = await query<any>(
    `SELECT serie, condiciones, firma_nombre, firma_puesto, banco_texto
       FROM cotizacion_config WHERE company_id = $1`,
    [companyId]
  );
  return r.rows[0] || {
    serie: 'COT', condiciones: null, firma_nombre: null,
    firma_puesto: null, banco_texto: null,
  };
}

export async function guardarConfig(companyId: string, d: any) {
  const r = await query<any>(
    `INSERT INTO cotizacion_config
       (company_id, serie, condiciones, firma_nombre, firma_puesto, banco_texto, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,NOW())
     ON CONFLICT (company_id) DO UPDATE
       SET serie=EXCLUDED.serie, condiciones=EXCLUDED.condiciones,
           firma_nombre=EXCLUDED.firma_nombre, firma_puesto=EXCLUDED.firma_puesto,
           banco_texto=EXCLUDED.banco_texto, updated_at=NOW()
     RETURNING serie, condiciones, firma_nombre, firma_puesto, banco_texto`,
    [companyId, txt(d?.serie, 10) || 'COT', d?.condiciones ?? null,
     txt(d?.firmaNombre, 255), txt(d?.firmaPuesto, 255), d?.bancoTexto ?? null]
  );
  return r.rows[0];
}

/* ═══════════════════════════════════════════════════════════════════════════
   3. LAS COTIZACIONES
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * El siguiente folio de la serie.
 *
 * Se calcula al GUARDAR, no al abrir la pantalla: si se apartara al abrirla,
 * cada cotización que alguien empieza y abandona dejaría un hueco en el
 * consecutivo, y un folio saltado en un documento comercial siempre acaba
 * explicándose en una llamada.
 */
export async function siguienteFolio(
  companyId: string, serie: string, client?: PoolClient
): Promise<number> {
  const sql = `SELECT COALESCE(MAX(folio), 0) + 1 AS n FROM cotizaciones
                WHERE company_id = $1 AND serie = $2`;
  const r = client
    ? await transactionQuery<any>(client, sql, [companyId, serie])
    : await query<any>(sql, [companyId, serie]);
  return Number(r.rows[0].n);
}

export async function listar(
  companyId: string, filtros: { estado?: string; texto?: string; limite?: number } = {}
) {
  const params: any[] = [companyId];
  const where = [`c.company_id = $1`, `c.deleted_at IS NULL`];
  if (filtros.estado) { params.push(filtros.estado); where.push(`c.estado = $${params.length}`); }
  if (filtros.texto) {
    params.push(`%${filtros.texto}%`);
    where.push(`(c.cliente_nombre ILIKE $${params.length} OR CAST(c.folio AS TEXT) ILIKE $${params.length})`);
  }
  params.push(Math.min(Number(filtros.limite) || 200, 500));
  const r = await query<any>(
    `SELECT c.id, c.serie, c.folio, TO_CHAR(c.fecha,'YYYY-MM-DD') AS fecha,
            c.cliente_nombre, c.vendedor, c.vigencia, c.condiciones,
            c.subtotal::float, c.iva::float, c.total::float, c.estado,
            -- De dónde vino y si quien pidió ya era cliente: la que llegó por
            -- el catálogo web no se atiende igual que la que capturó el vendedor.
            c.origen, c.cliente_nuevo, c.cliente_email, c.cliente_tel,
            c.invoice_id, i.folio AS factura_folio, i.serie AS factura_serie,
            (SELECT COUNT(*) FROM cotizacion_lineas l WHERE l.cotizacion_id = c.id) AS renglones
       FROM cotizaciones c
       LEFT JOIN invoices i ON i.id = c.invoice_id
      WHERE ${where.join(' AND ')}
      ORDER BY c.folio DESC
      LIMIT $${params.length}`,
    params
  );
  const ab = await query<any>(
    `SELECT COUNT(*)::int AS n FROM cotizaciones
      WHERE company_id=$1 AND estado='ABIERTA' AND deleted_at IS NULL`, [companyId]);
  return { cotizaciones: r.rows, abiertas: ab.rows[0].n, tope: TOPE_ABIERTAS };
}

export async function obtener(companyId: string, id: string) {
  const r = await query<any>(
    `SELECT c.*, TO_CHAR(c.fecha,'YYYY-MM-DD') AS fecha,
            c.subtotal::float AS subtotal, c.iva::float AS iva, c.total::float AS total,
            c.iva_tasa::float AS iva_tasa
       FROM cotizaciones c
      WHERE c.company_id = $1 AND c.id = $2 AND c.deleted_at IS NULL`,
    [companyId, id]
  );
  const cot = r.rows[0];
  if (!cot) throw new NotFoundError('Cotización no encontrada');
  const l = await query<any>(
    `SELECT id, linea, product_id, clave, unidad_sat, clave_sat, descripcion,
            cantidad::float, precio::float, descuento::float,
            descuento_pct::float, importe::float, facturada
       FROM cotizacion_lineas WHERE cotizacion_id = $1 ORDER BY linea`,
    [id]
  );
  return { ...cot, lineas: l.rows };
}

/**
 * Suma de los renglones. Una sola vez, para que la pantalla y el papel coincidan.
 *
 * EL DESCUENTO SE CAPTURA EN POR CIENTO
 * Así se negocia —«te doy el 7%»— y así viene en la hoja de la casa, con
 * formato `0.00%`. El IMPORTE en pesos se calcula aquí y se guarda junto al por
 * ciento, porque de ese importe come la conversión a factura: allá el descuento
 * baja el precio unitario para no timbrar un IVA sobre una base sin descontar.
 *
 * Se sigue aceptando el descuento en pesos (`descuento`) de las cotizaciones
 * capturadas antes de este cambio: si no viene por ciento, se usa el importe
 * tal cual y el por ciento se deduce de él.
 */
export function totalesDe(
  lineas: Array<{ cantidad: any; precio: any; descuento?: any; descuentoPct?: any }>,
  ivaTasa = 0.16
) {
  let subtotal = 0;
  const importes: number[] = [];
  const descuentos: number[] = [];
  const porcientos: number[] = [];
  for (const l of lineas) {
    const bruto = num(l.cantidad) * num(l.precio);
    const trajoPct = l.descuentoPct !== undefined && l.descuentoPct !== null && l.descuentoPct !== '';
    const pct = Math.min(100, Math.max(0, num(l.descuentoPct)));
    const descuento = trajoPct ? r2(bruto * (pct / 100)) : r2(num(l.descuento));
    const importe = r2(bruto - descuento);
    importes.push(importe);
    descuentos.push(descuento);
    porcientos.push(
      trajoPct ? pct
               : (bruto > 0 ? Math.round((descuento / bruto) * 1000000) / 10000 : 0)
    );
    subtotal += importe;
  }
  subtotal = r2(subtotal);
  const iva = r2(subtotal * ivaTasa);
  return { importes, descuentos, porcientos, subtotal, iva, total: r2(subtotal + iva) };
}

/** Un renglón cuenta si trae descripción; los vacíos del formato no se guardan. */
const conContenido = (l: any) => !!String(l?.descripcion || '').trim();

export async function guardar(companyId: string, d: any, userId?: string) {
  const nombre = txt(d?.clienteNombre, 255);
  if (!nombre) throw new ValidationError('La cotización necesita a quién va dirigida');

  const lineas = (Array.isArray(d?.lineas) ? d.lineas : []).filter(conContenido).slice(0, RENGLONES);
  if (!lineas.length) throw new ValidationError('Captura al menos un renglón');

  const ivaTasa = d?.ivaTasa != null ? num(d.ivaTasa) : 0.16;
  const t = totalesDe(lineas, ivaTasa);

  return transaction(async (client: PoolClient) => {
    let id: string = d?.id || '';

    if (id) {
      const prev = await transactionQuery<any>(client,
        `SELECT estado FROM cotizaciones
          WHERE id=$1 AND company_id=$2 AND deleted_at IS NULL FOR UPDATE`, [id, companyId]);
      if (!prev.rows[0]) throw new NotFoundError('Cotización no encontrada');
      /* Una cotización ya facturada es el respaldo de una factura: cambiarla
       * dejaría el papel diciendo una cosa y el CFDI otra. */
      if (prev.rows[0].estado === 'FACTURADA') {
        throw new ConflictError('Esta cotización ya se facturó y no se puede modificar');
      }
      await transactionQuery(client,
        `UPDATE cotizaciones SET
            fecha=$3, customer_id=$4, cliente_nombre=$5, cliente_calle=$6,
            cliente_colonia=$7, cliente_cp=$8, cliente_ciudad=$9,
            vigencia=$10, condiciones=$11, vendedor=$12, moneda=$13,
            iva_tasa=$14, subtotal=$15, iva=$16, total=$17, notas=$18, updated_at=NOW()
          WHERE id=$1 AND company_id=$2`,
        [id, companyId, d?.fecha || null, d?.customerId || null, nombre,
         txt(d?.clienteCalle, 255), txt(d?.clienteColonia, 255), txt(d?.clienteCp, 10),
         txt(d?.clienteCiudad, 255), txt(d?.vigencia, 120), txt(d?.condiciones, 120),
         txt(d?.vendedor, 120), txt(d?.moneda, 5) || 'MXN',
         ivaTasa, t.subtotal, t.iva, t.total, d?.notas ?? null]
      );
      await transactionQuery(client, `DELETE FROM cotizacion_lineas WHERE cotizacion_id=$1`, [id]);
    } else {
      /* El tope de 50 se revisa al CREAR, no al listar: es ahí donde se puede
       * decir algo útil en vez de esconder cotizaciones. No se borra nada por
       * nuestra cuenta —cancelarlas o facturarlas es decisión de quien cotiza—. */
      const ab = await transactionQuery<any>(client,
        `SELECT COUNT(*)::int AS n FROM cotizaciones
          WHERE company_id=$1 AND estado='ABIERTA' AND deleted_at IS NULL`, [companyId]);
      if (ab.rows[0].n >= TOPE_ABIERTAS) {
        throw new ConflictError(
          `Ya hay ${ab.rows[0].n} cotizaciones abiertas, que es el tope. ` +
          `Factura o cancela alguna para poder hacer otra.`
        );
      }
      const cfg = await transactionQuery<any>(client,
        `SELECT serie FROM cotizacion_config WHERE company_id=$1`, [companyId]);
      const serie = txt(d?.serie, 10) || cfg.rows[0]?.serie || 'COT';
      const folio = await siguienteFolio(companyId, serie, client);
      const ins = await transactionQuery<any>(client,
        `INSERT INTO cotizaciones
           (company_id, serie, folio, fecha, customer_id, cliente_nombre, cliente_calle,
            cliente_colonia, cliente_cp, cliente_ciudad, vigencia, condiciones, vendedor,
            moneda, iva_tasa, subtotal, iva, total, notas, created_by)
         VALUES ($1,$2,$3,COALESCE($4::date, ${HOY_MX}),$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
         RETURNING id`,
        [companyId, serie, folio, d?.fecha || null, d?.customerId || null, nombre,
         txt(d?.clienteCalle, 255), txt(d?.clienteColonia, 255), txt(d?.clienteCp, 10),
         txt(d?.clienteCiudad, 255), txt(d?.vigencia, 120), txt(d?.condiciones, 120),
         txt(d?.vendedor, 120), txt(d?.moneda, 5) || 'MXN',
         ivaTasa, t.subtotal, t.iva, t.total, d?.notas ?? null, userId || null]
      );
      id = ins.rows[0].id;
    }

    for (let i = 0; i < lineas.length; i++) {
      const l = lineas[i];
      await transactionQuery(client,
        `INSERT INTO cotizacion_lineas
           (cotizacion_id, linea, product_id, clave, unidad_sat, clave_sat,
            descripcion, cantidad, precio, descuento, descuento_pct, importe)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [id, i + 1, l.productId || null, txt(l.clave, 60), txt(l.unidadSat, 10),
         txt(l.claveSat, 20), String(l.descripcion).trim(),
         num(l.cantidad) || 1, num(l.precio),
         t.descuentos[i], t.porcientos[i], t.importes[i]]
      );
    }
    return { id, subtotal: t.subtotal, iva: t.iva, total: t.total };
  });
}

export async function cancelar(companyId: string, id: string) {
  const r = await query<any>(
    `UPDATE cotizaciones SET estado='CANCELADA', updated_at=NOW()
      WHERE company_id=$1 AND id=$2 AND deleted_at IS NULL AND estado='ABIERTA'
      RETURNING id`, [companyId, id]);
  if (!r.rows[0]) throw new ConflictError('Sólo se cancela una cotización abierta');
  return { ok: true };
}

/**
 * Borrar una cotización — también si YA SE FACTURÓ.
 *
 * Antes la facturada se rechazaba. Se abrió a pedido, y se puede sin tocar
 * nada fiscal por dos razones:
 *
 *   · El borrado es SUAVE (`deleted_at`): el renglón sigue en la base, nada
 *     más deja de aparecer en la lista. No se destruye nada.
 *   · La factura NO apunta a la cotización —la liga va al revés, en las
 *     columnas `factura_*` de la cotización—, así que el comprobante queda
 *     intacto y completo en Facturas.
 *
 * Lo que sí se pierde es la trazabilidad a la vista: de dónde salió esa
 * factura. Por eso la pantalla, antes de preguntar, dice que ya está
 * facturada y con qué folio.
 */
export async function eliminar(companyId: string, id: string) {
  const r = await query<any>(
    `UPDATE cotizaciones SET deleted_at=NOW()
      WHERE company_id=$1 AND id=$2 AND deleted_at IS NULL
      RETURNING id`, [companyId, id]);
  if (!r.rows[0]) throw new NotFoundError('No se encontró la cotización');
  return { ok: true };
}

/* ═══════════════════════════════════════════════════════════════════════════
   4. CONVERTIR EN FACTURA
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * Convierte los renglones ELEGIDOS en una factura BORRADOR, para revisarla
 * antes de timbrar.
 *
 * DOS COSAS QUE SE PREGUNTAN ANTES
 *   1. A QUIÉN se factura. La cotización se le manda a quien pregunta, que
 *      puede no tener expediente fiscal todavía; la factura necesita un cliente
 *      con RFC, régimen y código postal. Por eso `customerId` es obligatorio
 *      aquí aunque la cotización no lo traiga.
 *   2. QUÉ renglones. Casi nunca se aprueba la cotización completa.
 *
 * EL DESCUENTO POR RENGLÓN
 * `invoice_items` no tiene columna de descuento —el CFDI de NEXO todavía no
 * desglosa Descuento por concepto—, y el descuento a nivel factura se resta del
 * TOTAL sin bajar la base gravable: el IVA saldría calculado sobre el precio
 * sin descontar. Eso sería un CFDI mal timbrado. Mientras el desglose por
 * concepto no exista, el descuento se aplica BAJANDO EL PRECIO UNITARIO: la
 * base y el IVA quedan correctos, que es lo que no se puede negociar.
 */
export async function convertirAFactura(
  companyId: string,
  id: string,
  opciones: { customerId: string; lineas?: number[]; paymentForm?: string;
              paymentMethod?: string; cfdiUse?: string },
  userId?: string
) {
  const cot = await obtener(companyId, id);
  if (cot.estado === 'FACTURADA') throw new ConflictError('Esta cotización ya se facturó');
  if (cot.estado === 'CANCELADA') throw new ConflictError('Esta cotización está cancelada');
  if (!opciones?.customerId) {
    throw new ValidationError('Elige a qué cliente se le factura: el CFDI necesita RFC, régimen y código postal');
  }

  const elegidas = Array.isArray(opciones.lineas) && opciones.lineas.length
    ? cot.lineas.filter((l: any) => opciones.lineas!.includes(Number(l.linea)))
    : cot.lineas;
  if (!elegidas.length) throw new ValidationError('Elige al menos un renglón para facturar');

  const items = elegidas.map((l: any) => {
    const cantidad = num(l.cantidad) || 1;
    const bruto = cantidad * num(l.precio);
    const neto = bruto - num(l.descuento);
    return {
      productId: l.product_id || undefined,
      quantity: cantidad,
      unitPrice: r2(neto / cantidad),
      description: l.descripcion,
      claveSat: l.clave_sat || undefined,
      unitCode: l.unidad_sat || undefined,
    };
  });

  const factura = await invoicesService.createInvoice(companyId, {
    customerId: opciones.customerId,
    cfdiType: 'I',
    paymentForm: opciones.paymentForm || '99',
    paymentMethod: opciones.paymentMethod || 'PUE',
    cfdiUse: opciones.cfdiUse || 'G03',
    currency: cot.moneda || 'MXN',
    items: items as any,
    notes: `Cotización ${cot.serie}-${cot.folio}`,
  });

  const facturadas = elegidas.map((l: any) => Number(l.linea));
  await transaction(async (client: PoolClient) => {
    await transactionQuery(client,
      `UPDATE cotizacion_lineas SET facturada = TRUE
        WHERE cotizacion_id = $1 AND linea = ANY($2::int[])`, [id, facturadas]);
    /* Los renglones que el cliente NO aprobó se quitan: lo pidió así para que
     * las cotizaciones no se llenen de lo que ya no se va a vender. Queda el
     * documento con lo que sí se facturó, y su folio. */
    await transactionQuery(client,
      `DELETE FROM cotizacion_lineas
        WHERE cotizacion_id = $1 AND NOT (linea = ANY($2::int[]))`, [id, facturadas]);
    const t = await transactionQuery<any>(client,
      `SELECT COALESCE(SUM(importe),0)::float AS s FROM cotizacion_lineas WHERE cotizacion_id=$1`, [id]);
    const subtotal = r2(t.rows[0].s);
    const iva = r2(subtotal * num(cot.iva_tasa || 0.16));
    await transactionQuery(client,
      `UPDATE cotizaciones
          SET estado='FACTURADA', invoice_id=$3, subtotal=$4, iva=$5, total=$6, updated_at=NOW()
        WHERE id=$1 AND company_id=$2`,
      [id, companyId, factura.id, subtotal, iva, r2(subtotal + iva)]);
  });

  return {
    invoiceId: factura.id,
    folio: factura.folio,
    serie: factura.serie,
    renglones: facturadas.length,
    descartados: cot.lineas.length - facturadas.length,
  };
}

export default {
  listarCatalogos, agregarCatalogo, leerConfig, guardarConfig,
  listar, obtener, guardar, cancelar, eliminar, convertirAFactura,
  siguienteFolio, totalesDe, TOPE_ABIERTAS, RENGLONES,
};
