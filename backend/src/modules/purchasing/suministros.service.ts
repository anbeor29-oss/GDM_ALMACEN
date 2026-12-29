/**
 * suministros.service — compras del centro de trabajo que NO pasan por almacén.
 *
 * Cafetería, papelería, limpieza, higiene, botiquín. No son mercancía: no tienen
 * kardex ni costo promedio y no deben salir en la valuación del inventario. Lo
 * único que importa de ellos es saber cuándo comprar y a quién.
 *
 * LA EXISTENCIA SE CUENTA, NO SE DESCUENTA
 * Nadie da de baja cada sobre de azúcar. Quien hace las compras revisa la
 * alacena, escribe cuánto hay y NEXO compara contra el mínimo. Al recibir un
 * pedido la existencia sube sola, porque eso sí es un hecho que se registra.
 *
 * SITUACIONES (las mismas palabras que Faltantes del almacén):
 *   agotado → existencia en 0
 *   bajo    → en o por debajo del mínimo
 *   cerca   → hasta `margen` unidades arriba del mínimo (2 por omisión)
 *   ok      → todo lo demás
 *
 * CUÁNTO SUGERIR: lo que falta para llegar al máximo. Sin máximo, 0: quien
 * compra escribe la cantidad. Inventar una cantidad sin base sería peor que
 * dejarla vacía (la misma regla que en Faltantes).
 *
 * NO GENERA PÓLIZA: el gasto entra por la factura del proveedor.
 */

import { query, transaction, transactionQuery } from '../../config/database';
import { ValidationError, NotFoundError } from '../../middleware/errorHandler';

export const CATEGORIAS_SUMINISTRO = [
  'CAFETERIA', 'PAPELERIA', 'LIMPIEZA', 'HIGIENE', 'BOTIQUIN', 'OTRO',
] as const;
export type CategoriaSuministro = typeof CATEGORIAS_SUMINISTRO[number];

export type SituacionSuministro = 'agotado' | 'bajo' | 'cerca' | 'ok';

/** La regla de la situación, en un solo lugar y probable sin base de datos. */
export function situacionDe(existencia: number, minimo: number, margen = 2): SituacionSuministro {
  const e = Number(existencia) || 0;
  const m = Number(minimo) || 0;
  if (e <= 0) return 'agotado';
  if (m > 0 && e <= m) return 'bajo';
  if (m > 0 && e <= m + margen) return 'cerca';
  return 'ok';
}

/** Lo que falta para llegar al máximo; sin máximo no se sugiere nada. */
export function sugeridoDe(existencia: number, maximo: number): number {
  const mx = Number(maximo) || 0;
  if (mx <= 0) return 0;
  return Math.max(0, Math.round((mx - (Number(existencia) || 0)) * 1000) / 1000);
}

const ESTADOS_ABIERTOS = `('PENDIENTE','PEDIDO')`;

export async function listarSuministros(companyId: string, margen = 2) {
  const r = await query<any>(
    `SELECT s.id, s.nombre, s.categoria, s.unidad, s.area, s.existencia, s.minimo,
            s.maximo, s.proveedor_id, s.ultimo_precio, s.notas, s.contado_at,
            c.business_name AS proveedor_nombre, c.rfc AS proveedor_rfc,
            /* Lo que ya viene en camino: sin esto la pantalla invita a pedir dos
             * veces lo mismo. */
            COALESCE((SELECT SUM(i.cantidad)
                        FROM suministro_pedido_items i
                        JOIN suministro_pedidos p ON p.id = i.pedido_id
                       WHERE i.suministro_id = s.id
                         AND p.estado IN ${ESTADOS_ABIERTOS}), 0) AS en_camino
       FROM suministros s
       LEFT JOIN customers c ON c.id = s.proveedor_id
      WHERE s.company_id = $1 AND s.deleted_at IS NULL
      ORDER BY s.categoria, s.nombre`,
    [companyId]
  );
  return r.rows.map((s) => ({
    ...s,
    situacion: situacionDe(Number(s.existencia), Number(s.minimo), margen),
    sugerido: sugeridoDe(Number(s.existencia), Number(s.maximo)),
  }));
}

function numero(v: any, campo: string): number {
  if (v === undefined || v === null || v === '') return 0;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new ValidationError(`${campo} no puede ser negativo`);
  return n;
}

export interface DatosSuministro {
  nombre?: string;
  categoria?: string;
  unidad?: string;
  area?: string | null;
  existencia?: number;
  minimo?: number;
  maximo?: number;
  proveedorId?: string | null;
  ultimoPrecio?: number | null;
  notas?: string | null;
}

function validar(d: DatosSuministro, parcial: boolean) {
  const out: Record<string, any> = {};
  if (!parcial || d.nombre !== undefined) {
    const nombre = String(d.nombre || '').trim();
    if (!nombre) throw new ValidationError('El suministro necesita un nombre');
    out.nombre = nombre.slice(0, 200);
  }
  if (!parcial || d.categoria !== undefined) {
    const cat = String(d.categoria || 'OTRO').toUpperCase();
    if (!(CATEGORIAS_SUMINISTRO as readonly string[]).includes(cat)) {
      throw new ValidationError(`Categoría no válida: ${d.categoria}`);
    }
    out.categoria = cat;
  }
  if (!parcial || d.unidad !== undefined) out.unidad = String(d.unidad || 'pieza').trim().slice(0, 30) || 'pieza';
  if (!parcial || d.area !== undefined) out.area = d.area ? String(d.area).trim().slice(0, 100) : null;
  if (!parcial || d.existencia !== undefined) out.existencia = numero(d.existencia, 'La existencia');
  if (!parcial || d.minimo !== undefined) out.minimo = numero(d.minimo, 'El mínimo');
  if (!parcial || d.maximo !== undefined) out.maximo = numero(d.maximo, 'El máximo');
  if (!parcial || d.proveedorId !== undefined) out.proveedor_id = d.proveedorId || null;
  if (!parcial || d.ultimoPrecio !== undefined) {
    out.ultimo_precio = d.ultimoPrecio === null || d.ultimoPrecio === undefined || (d.ultimoPrecio as any) === ''
      ? null : numero(d.ultimoPrecio, 'El precio');
  }
  if (!parcial || d.notas !== undefined) out.notas = d.notas ? String(d.notas).slice(0, 500) : null;
  return out;
}

async function verificarProveedor(companyId: string, proveedorId: string | null | undefined, runner = query) {
  if (!proveedorId) return;
  const r = await runner<any>(
    `SELECT id FROM customers
      WHERE id = $1 AND company_id = $2 AND es_proveedor AND deleted_at IS NULL`,
    [proveedorId, companyId]
  );
  if (r.rows.length === 0) throw new NotFoundError('Proveedor no encontrado');
}

function mensajeDuplicado(e: any): never {
  if (e?.code === '23505') throw new ValidationError('Ya hay un suministro con ese nombre');
  if (e?.code === '23514') throw new ValidationError('El máximo no puede ser menor que el mínimo');
  throw e;
}

export async function crearSuministro(companyId: string, d: DatosSuministro) {
  const v = validar(d, false);
  if (v.maximo > 0 && v.maximo < v.minimo) throw new ValidationError('El máximo no puede ser menor que el mínimo');
  await verificarProveedor(companyId, v.proveedor_id);
  try {
    const r = await query<any>(
      `INSERT INTO suministros
         (company_id, nombre, categoria, unidad, area, existencia, minimo, maximo,
          proveedor_id, ultimo_precio, notas, contado_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, NOW())
       RETURNING id`,
      [companyId, v.nombre, v.categoria, v.unidad, v.area, v.existencia, v.minimo, v.maximo,
       v.proveedor_id, v.ultimo_precio, v.notas]
    );
    return r.rows[0];
  } catch (e) { return mensajeDuplicado(e); }
}

export async function editarSuministro(companyId: string, id: string, d: DatosSuministro) {
  const v = validar(d, true);
  const campos = Object.keys(v);
  if (campos.length === 0) throw new ValidationError('No hay nada que guardar');
  if ('proveedor_id' in v) await verificarProveedor(companyId, v.proveedor_id);
  const sets = campos.map((c, i) => `${c} = $${i + 3}`);
  /* Escribir la existencia ES contar: se fecha para saber qué tan viejo es el dato. */
  if ('existencia' in v) sets.push('contado_at = NOW()');
  sets.push('updated_at = NOW()');
  try {
    const r = await query<any>(
      `UPDATE suministros SET ${sets.join(', ')}
        WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL
        RETURNING id`,
      [id, companyId, ...campos.map((c) => v[c])]
    );
    if (r.rows.length === 0) throw new NotFoundError('Suministro no encontrado');
    return r.rows[0];
  } catch (e) { return mensajeDuplicado(e); }
}

/** Se archiva, no se borra: los pedidos viejos lo siguen nombrando. */
export async function archivarSuministro(companyId: string, id: string) {
  const r = await query(
    `UPDATE suministros SET deleted_at = NOW(), updated_at = NOW()
      WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
    [id, companyId]
  );
  if (r.rowCount === 0) throw new NotFoundError('Suministro no encontrado');
}

/**
 * Genera los pedidos: UNO POR PROVEEDOR, como las órdenes de compra. Quien
 * marca diez renglones de tres proveedores obtiene tres pedidos, y la pantalla
 * se lo dice antes.
 */
export async function crearPedidos(
  companyId: string,
  items: Array<{ suministroId: string; cantidad: number }>,
  creadoPor?: string,
  notas?: string,
) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new ValidationError('Marca al menos un suministro');
  }
  for (const it of items) {
    if (!it?.suministroId || !(Number(it.cantidad) > 0)) {
      throw new ValidationError('Cada renglón necesita una cantidad mayor que cero');
    }
  }
  return transaction(async (client) => {
    const ids = items.map((i) => i.suministroId);
    const sR = await transactionQuery<any>(
      client,
      `SELECT id, proveedor_id, ultimo_precio FROM suministros
        WHERE company_id = $1 AND deleted_at IS NULL AND id = ANY($2::uuid[])`,
      [companyId, ids]
    );
    const porId = new Map(sR.rows.map((s: any) => [s.id, s]));
    for (const id of ids) if (!porId.has(id)) throw new NotFoundError('Suministro no encontrado');

    const grupos = new Map<string, Array<{ s: any; cantidad: number }>>();
    for (const it of items) {
      const s = porId.get(it.suministroId);
      const k = s.proveedor_id || '';
      if (!grupos.has(k)) grupos.set(k, []);
      grupos.get(k)!.push({ s, cantidad: Number(it.cantidad) });
    }

    /* El folio se calcula con la tabla bloqueada para esta empresa: dos personas
     * generando a la vez no deben llevarse el mismo número. */
    await transactionQuery(client, `SELECT pg_advisory_xact_lock(hashtext('suministro_folio:' || $1))`, [companyId]);
    const fR = await transactionQuery<{ next: number }>(
      client,
      `SELECT COALESCE(MAX(folio), 0) + 1 AS next FROM suministro_pedidos WHERE company_id = $1`,
      [companyId]
    );
    let folio = Number(fR.rows[0].next);

    const creados: Array<{ id: string; folio: number }> = [];
    for (const [proveedor, renglones] of grupos) {
      const p = await transactionQuery<any>(
        client,
        `INSERT INTO suministro_pedidos (company_id, folio, proveedor_id, notas, creado_por)
         VALUES ($1, $2, $3, $4, $5) RETURNING id, folio`,
        [companyId, folio++, proveedor || null, notas || null, creadoPor || null]
      );
      for (const r of renglones) {
        await transactionQuery(
          client,
          `INSERT INTO suministro_pedido_items (pedido_id, suministro_id, cantidad, precio)
           VALUES ($1, $2, $3, $4)`,
          [p.rows[0].id, r.s.id, r.cantidad, r.s.ultimo_precio]
        );
      }
      creados.push(p.rows[0]);
    }
    return creados;
  });
}

export async function listarPedidos(companyId: string, incluirCerrados = false) {
  const r = await query<any>(
    `SELECT p.id, p.folio, p.estado, p.notas, p.creado_por, p.created_at,
            p.pedido_at, p.recibido_at, p.cancelado_at,
            c.business_name AS proveedor_nombre, c.rfc AS proveedor_rfc,
            COALESCE(json_agg(json_build_object(
              'suministro_id', i.suministro_id, 'nombre', s.nombre, 'unidad', s.unidad,
              'categoria', s.categoria, 'cantidad', i.cantidad, 'precio', i.precio
            ) ORDER BY s.nombre) FILTER (WHERE i.id IS NOT NULL), '[]') AS items,
            COALESCE(SUM(i.cantidad * COALESCE(i.precio, 0)), 0) AS total_estimado
       FROM suministro_pedidos p
       LEFT JOIN customers c ON c.id = p.proveedor_id
       LEFT JOIN suministro_pedido_items i ON i.pedido_id = p.id
       LEFT JOIN suministros s ON s.id = i.suministro_id
      WHERE p.company_id = $1
        ${incluirCerrados ? '' : `AND p.estado IN ${ESTADOS_ABIERTOS}`}
      GROUP BY p.id, c.business_name, c.rfc
      ORDER BY p.created_at DESC
      LIMIT 200`,
    [companyId]
  );
  return r.rows;
}

/** Transiciones permitidas. Un pedido recibido o cancelado ya no se mueve. */
const SIGUIENTE: Record<string, string[]> = {
  PENDIENTE: ['PEDIDO', 'RECIBIDO', 'CANCELADO'],
  PEDIDO: ['RECIBIDO', 'CANCELADO'],
  RECIBIDO: [],
  CANCELADO: [],
};

export function transicionValida(de: string, a: string): boolean {
  return (SIGUIENTE[de] || []).includes(a);
}

/**
 * Cambia el estado. Al RECIBIR, la existencia de cada suministro sube por lo
 * pedido y su último precio queda al día: es lo único que el pedido le hace al
 * catálogo.
 */
export async function cambiarEstadoPedido(companyId: string, id: string, estado: string) {
  const nuevo = String(estado || '').toUpperCase();
  return transaction(async (client) => {
    const pR = await transactionQuery<any>(
      client,
      `SELECT id, estado FROM suministro_pedidos WHERE id = $1 AND company_id = $2 FOR UPDATE`,
      [id, companyId]
    );
    if (pR.rows.length === 0) throw new NotFoundError('Pedido no encontrado');
    const actual = pR.rows[0].estado;
    if (!transicionValida(actual, nuevo)) {
      throw new ValidationError(`Un pedido ${actual.toLowerCase()} no puede pasar a ${nuevo.toLowerCase()}`);
    }
    const columna = nuevo === 'PEDIDO' ? 'pedido_at' : nuevo === 'RECIBIDO' ? 'recibido_at' : 'cancelado_at';
    await transactionQuery(
      client,
      `UPDATE suministro_pedidos SET estado = $2, ${columna} = NOW() WHERE id = $1`,
      [id, nuevo]
    );
    if (nuevo === 'RECIBIDO') {
      await transactionQuery(
        client,
        `UPDATE suministros s
            SET existencia = s.existencia + x.cantidad,
                ultimo_precio = COALESCE(x.precio, s.ultimo_precio),
                updated_at = NOW()
           FROM (SELECT suministro_id, SUM(cantidad) AS cantidad, MAX(precio) AS precio
                   FROM suministro_pedido_items WHERE pedido_id = $1
                  GROUP BY suministro_id) x
          WHERE s.id = x.suministro_id AND s.company_id = $2`,
        [id, companyId]
      );
    }
    return { id, estado: nuevo };
  });
}
