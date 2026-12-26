/**
 * Recetas — la parte que habla con la base.
 *
 *  La cuenta vive en costeo.ts. Aqui se lee, se escribe y se arma lo que el
 *  simulador necesita.
 *
 *  LO QUE SE SOSTIENE DESDE AQUI:
 *   · Una version AUTORIZADA no se edita. Para cambiarla se saca otra.
 *   · Una receta no puede llevarse a si misma, ni directa ni indirectamente.
 *   · El semiterminado entra a su costo de FABRICACION, no al de inventario.
 *   · Si falta el costo de un material obligatorio, no hay costo unitario:
 *     cero seria una mentira que cuadra.
 */

import { query, transaction } from '../../config/database';
import { ValidationError, NotFoundError, ConflictError } from '../../middleware/errorHandler';
import logger from '../../middleware/logger';
import { unidad } from './unidades.service';
import { Unidad, Equivalencia, Magnitud } from './unidades';
import {
  costearLote, buscarCiclo, Simulacion, PoliticaCosto,
  RecetaParaCostear, InsumoReceta, SalidaReceta, OperacionReceta,
} from './costeo';

/** Hasta donde se explota el arbol. Mas de tres niveles queda fuera del
 *  alcance de esta vuelta a proposito: es donde nace el doble conteo. */
const NIVELES_MAX = 3;

// ---------------------------------------------------------------------------
// Lectura
// ---------------------------------------------------------------------------

export async function recetasDe(companyId: string, productId?: string) {
  const ps: any[] = [companyId];
  let filtro = 'r.company_id = $1 AND r.deleted_at IS NULL';
  if (productId) { ps.push(productId); filtro += ` AND r.product_id = $${ps.length}`; }

  const r = await query<any>(
    `SELECT r.id, r.product_id, r.nombre, r.cantidad_base, r.unidad_base,
            r.activa, r.notas,
            p.sku, p.name AS producto,
            v.id AS version_id, v.version, v.estado,
            TO_CHAR(v.vigente_desde, 'DD/MM/YYYY') AS vigente_desde,
            (SELECT count(*) FROM receta_versiones x
              WHERE x.receta_id = r.id AND x.deleted_at IS NULL) AS versiones
       FROM recetas r
       JOIN products p ON p.id = r.product_id
       LEFT JOIN receta_versiones v
              ON v.receta_id = r.id AND v.estado = 'AUTORIZADA' AND v.deleted_at IS NULL
      WHERE ${filtro}
      ORDER BY p.sku, r.nombre`, ps);

  return r.rows.map((x: any) => ({
    id: x.id,
    productId: x.product_id,
    sku: x.sku,
    producto: x.producto,
    nombre: x.nombre,
    cantidadBase: String(x.cantidad_base),
    unidadBase: x.unidad_base,
    activa: x.activa,
    notas: x.notas,
    /* `versionVigente` en null significa que la receta existe pero ninguna
     * version esta autorizada: se puede simular con el borrador, no producir. */
    versionVigente: x.version_id
      ? { id: x.version_id, version: x.version, estado: x.estado, desde: x.vigente_desde }
      : null,
    versiones: Number(x.versiones) || 0,
  }));
}

export async function versionesDe(companyId: string, recetaId: string) {
  const r = await query<any>(
    `SELECT v.id, v.version, v.estado,
            TO_CHAR(v.vigente_desde, 'DD/MM/YYYY') AS vigente_desde,
            TO_CHAR(v.vigente_hasta, 'DD/MM/YYYY') AS vigente_hasta,
            TO_CHAR(v.autorizada_at, 'DD/MM/YYYY') AS autorizada,
            v.notas,
            NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), '')
              AS autorizada_por,
            (SELECT count(*) FROM receta_insumos i WHERE i.version_id = v.id) AS insumos,
            (SELECT count(*) FROM receta_salidas s WHERE s.version_id = v.id) AS salidas,
            (SELECT count(*) FROM receta_operaciones o WHERE o.version_id = v.id) AS operaciones
       FROM receta_versiones v
       LEFT JOIN users u ON u.id = v.autorizada_por
      WHERE v.company_id = $1 AND v.receta_id = $2 AND v.deleted_at IS NULL
      ORDER BY v.version DESC`, [companyId, recetaId]);

  return r.rows.map((x: any) => ({
    id: x.id, version: x.version, estado: x.estado,
    vigenteDesde: x.vigente_desde, vigenteHasta: x.vigente_hasta,
    autorizada: x.autorizada, autorizadaPor: x.autorizada_por,
    notas: x.notas,
    insumos: Number(x.insumos) || 0,
    salidas: Number(x.salidas) || 0,
    operaciones: Number(x.operaciones) || 0,
  }));
}

/** El contenido completo de una version: lo que la pantalla edita. */
export async function contenidoDeVersion(companyId: string, versionId: string) {
  const v = await query<any>(
    `SELECT v.id, v.receta_id, v.version, v.estado, v.notas,
            r.product_id, r.nombre, r.cantidad_base, r.unidad_base,
            p.sku, p.name AS producto
       FROM receta_versiones v
       JOIN recetas r ON r.id = v.receta_id
       JOIN products p ON p.id = r.product_id
      WHERE v.company_id = $1 AND v.id = $2 AND v.deleted_at IS NULL`,
    [companyId, versionId]);

  if (!v.rows[0]) throw new NotFoundError('Esa version de receta no existe en esta empresa.');
  const cab = v.rows[0];

  const [ins, sal, ops] = await Promise.all([
    query<any>(
      `SELECT i.id, i.product_id, i.cantidad, i.unidad, i.merma_pct, i.es_opcional,
              i.orden, i.notas, p.sku, p.name AS producto, p.unit_code
         FROM receta_insumos i JOIN products p ON p.id = i.product_id
        WHERE i.version_id = $1 ORDER BY i.orden, p.sku`, [versionId]),
    query<any>(
      `SELECT s.id, s.product_id, s.tipo, s.cantidad, s.unidad, s.valor_unitario,
              s.orden, s.notas, p.sku, p.name AS producto
         FROM receta_salidas s JOIN products p ON p.id = s.product_id
        WHERE s.version_id = $1
        ORDER BY CASE s.tipo WHEN 'PRINCIPAL' THEN 0 WHEN 'SUBPRODUCTO' THEN 1 ELSE 2 END,
                 s.orden`, [versionId]),
    query<any>(
      `SELECT id, secuencia, nombre, minutos_maquina, minutos_hombre, centro_costo_id, notas
         FROM receta_operaciones WHERE version_id = $1 ORDER BY secuencia`, [versionId]),
  ]);

  return {
    id: cab.id,
    recetaId: cab.receta_id,
    version: cab.version,
    estado: cab.estado,
    notas: cab.notas,
    /* Una version AUTORIZADA no se edita: se saca otra. Si se editara, el costo
     * de los lotes ya fabricados cambiaria en silencio. */
    editable: cab.estado === 'BORRADOR',
    receta: {
      productId: cab.product_id, sku: cab.sku, producto: cab.producto,
      nombre: cab.nombre, cantidadBase: String(cab.cantidad_base),
      unidadBase: cab.unidad_base,
    },
    insumos: ins.rows.map((x: any) => ({
      id: x.id, productId: x.product_id, sku: x.sku, producto: x.producto,
      cantidad: String(x.cantidad), unidad: x.unidad,
      mermaPct: String(x.merma_pct), esOpcional: x.es_opcional,
      orden: x.orden, notas: x.notas, unidadInventario: x.unit_code,
    })),
    salidas: sal.rows.map((x: any) => ({
      id: x.id, productId: x.product_id, sku: x.sku, producto: x.producto,
      tipo: x.tipo, cantidad: String(x.cantidad), unidad: x.unidad,
      valorUnitario: x.valor_unitario == null ? null : String(x.valor_unitario),
      orden: x.orden, notas: x.notas,
    })),
    operaciones: ops.rows.map((x: any) => ({
      id: x.id, secuencia: x.secuencia, nombre: x.nombre,
      minutosMaquina: String(x.minutos_maquina),
      minutosHombre: String(x.minutos_hombre),
      centroCostoId: x.centro_costo_id, notas: x.notas,
    })),
  };
}

// ---------------------------------------------------------------------------
// Escritura
// ---------------------------------------------------------------------------

export async function crearReceta(
  companyId: string,
  datos: { productId: string; nombre: string; cantidadBase: string | number;
           unidadBase: string; notas?: string },
  usuarioId?: string,
) {
  const nombre = String(datos.nombre || '').trim();
  if (!nombre) throw new ValidationError('La receta necesita nombre.');

  const cant = Number(datos.cantidadBase);
  if (!Number.isFinite(cant) || cant <= 0) {
    throw new ValidationError(
      'El lote base tiene que ser mayor que cero: es la cantidad sobre la que se '
      + 'escriben los insumos.',
    );
  }

  const p = await query<any>(
    `SELECT id, unit_code FROM products
      WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
    [datos.productId, companyId]);
  if (!p.rows[0]) throw new NotFoundError('Ese producto no existe en esta empresa.');

  const u = await unidad(datos.unidadBase);
  if (!u) throw new ValidationError(`No conozco la unidad "${datos.unidadBase}".`);

  return transaction(async (c) => {
    let recetaId: string;
    try {
      const r = await c.query(
        `INSERT INTO recetas (company_id, product_id, nombre, cantidad_base,
                              unidad_base, notas, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [companyId, datos.productId, nombre, cant, u.codigo, datos.notas || null, usuarioId || null]);
      recetaId = r.rows[0].id;
    } catch (e: any) {
      if (e.code === '23505') {
        throw new ConflictError(`Este producto ya tiene una receta llamada "${nombre}".`);
      }
      throw e;
    }

    // Toda receta nace con su version 1 en borrador y con la salida principal
    // puesta: sin ella no se puede costear nada y es lo primero que se olvida.
    const v = await c.query(
      `INSERT INTO receta_versiones (company_id, receta_id, version, estado, created_by)
       VALUES ($1,$2,1,'BORRADOR',$3) RETURNING id`,
      [companyId, recetaId, usuarioId || null]);

    await c.query(
      `INSERT INTO receta_salidas (company_id, version_id, product_id, tipo, cantidad, unidad)
       VALUES ($1,$2,$3,'PRINCIPAL',$4,$5)`,
      [companyId, v.rows[0].id, datos.productId, cant, u.codigo]);

    logger.info(`Receta "${nombre}" creada para producto ${datos.productId} (empresa ${companyId})`);
    return { recetaId, versionId: v.rows[0].id, version: 1 };
  });
}

/** Que la version se pueda tocar. Lo comprueban todas las escrituras. */
async function versionEditable(companyId: string, versionId: string) {
  const v = await query<any>(
    `SELECT v.id, v.estado, v.receta_id, r.product_id
       FROM receta_versiones v JOIN recetas r ON r.id = v.receta_id
      WHERE v.company_id = $1 AND v.id = $2 AND v.deleted_at IS NULL`,
    [companyId, versionId]);

  if (!v.rows[0]) throw new NotFoundError('Esa version de receta no existe en esta empresa.');
  if (v.rows[0].estado !== 'BORRADOR') {
    throw new ConflictError(
      'Esta version ya esta autorizada y no se edita. Saca una version nueva: '
      + 'los lotes que se costearon con esta tienen que poder defenderse.',
    );
  }
  return v.rows[0];
}

export async function agregarInsumo(
  companyId: string,
  versionId: string,
  datos: { productId: string; cantidad: string | number; unidad: string;
           mermaPct?: string | number; esOpcional?: boolean; orden?: number; notas?: string },
) {
  const v = await versionEditable(companyId, versionId);

  const cant = Number(datos.cantidad);
  if (!Number.isFinite(cant) || cant <= 0) {
    throw new ValidationError('La cantidad del insumo tiene que ser mayor que cero.');
  }

  const merma = Number(datos.mermaPct ?? 0);
  if (!Number.isFinite(merma) || merma < 0 || merma >= 95) {
    throw new ValidationError(
      'La merma va de 0 a 95 por ciento. Si pusiste el RENDIMIENTO -97, por '
      + 'ejemplo- lo que va aqui es lo contrario: 3.',
    );
  }

  const p = await query<any>(
    `SELECT id, name FROM products
      WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
    [datos.productId, companyId]);
  if (!p.rows[0]) throw new NotFoundError('Ese material no existe en esta empresa.');

  const u = await unidad(datos.unidad);
  if (!u) throw new ValidationError(`No conozco la unidad "${datos.unidad}".`);

  // Un producto no puede ser insumo de su propia receta, ni de una receta que
  // acabe volviendo a el. Se comprueba ANTES de insertar: si se insertara
  // primero, la propia consulta del ciclo lo encontraria y habria que
  // deshacerlo.
  const ciclo = await detectarCiclo(companyId, v.product_id, datos.productId);
  if (ciclo) {
    throw new ConflictError(
      `Esto cerraria un circulo: ${ciclo.join(' lleva ')}. Un producto no puede `
      + 'acabar llevandose a si mismo, ni dando un rodeo.',
    );
  }

  try {
    const r = await query<any>(
      `INSERT INTO receta_insumos
         (company_id, version_id, product_id, cantidad, unidad, merma_pct,
          es_opcional, orden, notas)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [companyId, versionId, datos.productId, cant, u.codigo, merma,
       datos.esOpcional === true, datos.orden ?? 0, datos.notas || null]);
    return { id: r.rows[0].id };
  } catch (e: any) {
    if (e.code === '23505') {
      throw new ConflictError(
        `"${p.rows[0].name}" ya esta en esta receta. Si lleva mas, cambia la `
        + 'cantidad del renglon que ya hay: dos renglones del mismo material se '
        + 'cuentan dos veces al costear.',
      );
    }
    throw e;
  }
}

export async function quitarInsumo(companyId: string, versionId: string, insumoId: string) {
  await versionEditable(companyId, versionId);
  const r = await query(
    `DELETE FROM receta_insumos WHERE id = $1 AND version_id = $2 AND company_id = $3`,
    [insumoId, versionId, companyId]);
  return { quitado: (r.rowCount || 0) > 0 };
}

export async function agregarSalida(
  companyId: string,
  versionId: string,
  datos: { productId: string; tipo: string; cantidad: string | number; unidad: string;
           valorUnitario?: string | number | null; orden?: number; notas?: string },
) {
  await versionEditable(companyId, versionId);

  const tipo = String(datos.tipo || '').toUpperCase();
  if (!['PRINCIPAL', 'SUBPRODUCTO', 'RECUPERABLE'].includes(tipo)) {
    throw new ValidationError('El tipo de salida es PRINCIPAL, SUBPRODUCTO o RECUPERABLE.');
  }

  const cant = Number(datos.cantidad);
  if (!Number.isFinite(cant) || cant <= 0) {
    throw new ValidationError('La cantidad de la salida tiene que ser mayor que cero.');
  }

  const p = await query<any>(
    `SELECT id FROM products WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
    [datos.productId, companyId]);
  if (!p.rows[0]) throw new NotFoundError('Ese producto no existe en esta empresa.');

  const u = await unidad(datos.unidad);
  if (!u) throw new ValidationError(`No conozco la unidad "${datos.unidad}".`);

  try {
    const r = await query<any>(
      `INSERT INTO receta_salidas
         (company_id, version_id, product_id, tipo, cantidad, unidad,
          valor_unitario, orden, notas)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [companyId, versionId, datos.productId, tipo, cant, u.codigo,
       datos.valorUnitario == null || datos.valorUnitario === ''
         ? null : Number(datos.valorUnitario),
       datos.orden ?? 0, datos.notas || null]);
    return { id: r.rows[0].id };
  } catch (e: any) {
    if (e.code === '23505') {
      throw new ConflictError(
        'Esta receta ya dice que produce. Cambia la salida principal que ya hay '
        + 'en vez de agregar otra: con dos, el costo unitario dependeria de cual '
        + 'leyera la consulta.',
      );
    }
    throw e;
  }
}

export async function quitarSalida(companyId: string, versionId: string, salidaId: string) {
  await versionEditable(companyId, versionId);

  const s = await query<any>(
    `SELECT tipo FROM receta_salidas WHERE id = $1 AND version_id = $2 AND company_id = $3`,
    [salidaId, versionId, companyId]);
  if (!s.rows[0]) return { quitado: false };
  if (s.rows[0].tipo === 'PRINCIPAL') {
    throw new ConflictError(
      'La salida principal no se quita: sin ella no hay entre que dividir el '
      + 'costo. Cambiala si hace falta.',
    );
  }

  const r = await query(
    `DELETE FROM receta_salidas WHERE id = $1 AND version_id = $2 AND company_id = $3`,
    [salidaId, versionId, companyId]);
  return { quitado: (r.rowCount || 0) > 0 };
}

export async function guardarOperacion(
  companyId: string,
  versionId: string,
  datos: { secuencia: number; nombre: string;
           minutosMaquina?: string | number; minutosHombre?: string | number; notas?: string },
) {
  await versionEditable(companyId, versionId);

  const nombre = String(datos.nombre || '').trim();
  if (!nombre) throw new ValidationError('La operacion necesita nombre: troquelado, extrusion, pegado.');

  const maq = Number(datos.minutosMaquina ?? 0);
  const hom = Number(datos.minutosHombre ?? 0);
  if (!Number.isFinite(maq) || !Number.isFinite(hom) || maq < 0 || hom < 0) {
    throw new ValidationError('Los minutos no pueden ser negativos.');
  }

  const r = await query<any>(
    `INSERT INTO receta_operaciones
       (company_id, version_id, secuencia, nombre, minutos_maquina, minutos_hombre, notas)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (version_id, secuencia) DO UPDATE
       SET nombre = EXCLUDED.nombre,
           minutos_maquina = EXCLUDED.minutos_maquina,
           minutos_hombre = EXCLUDED.minutos_hombre,
           notas = EXCLUDED.notas
     RETURNING id`,
    [companyId, versionId, datos.secuencia, nombre, maq, hom, datos.notas || null]);
  return { id: r.rows[0].id };
}

/**
 * Autoriza una version: deja de ser borrador y se puede producir con ella.
 * Cierra la que estuviera autorizada.
 */
export async function autorizarVersion(
  companyId: string, versionId: string, usuarioId?: string,
) {
  const v = await query<any>(
    `SELECT v.id, v.estado, v.receta_id, v.version
       FROM receta_versiones v
      WHERE v.company_id = $1 AND v.id = $2 AND v.deleted_at IS NULL`,
    [companyId, versionId]);
  if (!v.rows[0]) throw new NotFoundError('Esa version no existe en esta empresa.');
  if (v.rows[0].estado === 'AUTORIZADA') return { autorizada: true, yaEstaba: true };
  if (v.rows[0].estado === 'CERRADA') {
    throw new ConflictError('Esta version ya se cerro. Saca una nueva a partir de ella.');
  }

  // No se autoriza una receta que no se puede costear: seria autorizar algo
  // que va a fallar en cuanto alguien produzca con ella.
  const ins = await query<any>(
    `SELECT count(*) AS n FROM receta_insumos WHERE version_id = $1`, [versionId]);
  if (Number(ins.rows[0].n) === 0) {
    throw new ValidationError('Esta receta no lleva ningun material. Captura los insumos antes de autorizarla.');
  }

  const sal = await query<any>(
    `SELECT count(*) AS n FROM receta_salidas WHERE version_id = $1 AND tipo = 'PRINCIPAL'`,
    [versionId]);
  if (Number(sal.rows[0].n) === 0) {
    throw new ValidationError('Esta receta no dice que produce. Captura la salida principal.');
  }

  return transaction(async (c) => {
    await c.query(
      `UPDATE receta_versiones
          SET estado = 'CERRADA', vigente_hasta = GREATEST(CURRENT_DATE - 1, vigente_desde)
        WHERE receta_id = $1 AND estado = 'AUTORIZADA' AND deleted_at IS NULL`,
      [v.rows[0].receta_id]);

    await c.query(
      `UPDATE receta_versiones
          SET estado = 'AUTORIZADA', vigente_desde = CURRENT_DATE,
              autorizada_at = NOW(), autorizada_por = $2
        WHERE id = $1`,
      [versionId, usuarioId || null]);

    logger.info(`Receta ${v.rows[0].receta_id} version ${v.rows[0].version} autorizada (empresa ${companyId})`);
    return { autorizada: true, yaEstaba: false };
  });
}

/** Saca una version nueva copiando el contenido de otra. */
export async function nuevaVersionDesde(
  companyId: string, versionId: string, usuarioId?: string,
) {
  const base = await query<any>(
    `SELECT receta_id FROM receta_versiones
      WHERE company_id = $1 AND id = $2 AND deleted_at IS NULL`,
    [companyId, versionId]);
  if (!base.rows[0]) throw new NotFoundError('Esa version no existe en esta empresa.');
  const recetaId = base.rows[0].receta_id;

  const abierta = await query<any>(
    `SELECT id, version FROM receta_versiones
      WHERE receta_id = $1 AND estado = 'BORRADOR' AND deleted_at IS NULL`,
    [recetaId]);
  if (abierta.rows[0]) {
    throw new ConflictError(
      `Ya hay un borrador abierto (version ${abierta.rows[0].version}). Termina ese `
      + 'antes de sacar otro: dos borradores a la vez acaban en que nadie sabe cual vale.',
    );
  }

  return transaction(async (c) => {
    const n = await c.query(
      `SELECT COALESCE(MAX(version), 0) + 1 AS siguiente
         FROM receta_versiones WHERE receta_id = $1`, [recetaId]);
    const version = Number(n.rows[0].siguiente);

    const v = await c.query(
      `INSERT INTO receta_versiones (company_id, receta_id, version, estado, created_by)
       VALUES ($1,$2,$3,'BORRADOR',$4) RETURNING id`,
      [companyId, recetaId, version, usuarioId || null]);
    const nuevaId = v.rows[0].id;

    // Copia literal: insumos, salidas y operaciones.
    await c.query(
      `INSERT INTO receta_insumos
         (company_id, version_id, product_id, cantidad, unidad, merma_pct, es_opcional, orden, notas)
       SELECT company_id, $2, product_id, cantidad, unidad, merma_pct, es_opcional, orden, notas
         FROM receta_insumos WHERE version_id = $1`, [versionId, nuevaId]);
    await c.query(
      `INSERT INTO receta_salidas
         (company_id, version_id, product_id, tipo, cantidad, unidad, valor_unitario, orden, notas)
       SELECT company_id, $2, product_id, tipo, cantidad, unidad, valor_unitario, orden, notas
         FROM receta_salidas WHERE version_id = $1`, [versionId, nuevaId]);
    await c.query(
      `INSERT INTO receta_operaciones
         (company_id, version_id, secuencia, nombre, minutos_maquina, minutos_hombre, centro_costo_id, notas)
       SELECT company_id, $2, secuencia, nombre, minutos_maquina, minutos_hombre, centro_costo_id, notas
         FROM receta_operaciones WHERE version_id = $1`, [versionId, nuevaId]);

    return { versionId: nuevaId, version };
  });
}

// ---------------------------------------------------------------------------
// Ciclos
// ---------------------------------------------------------------------------

/**
 * Comprueba si meter `insumoId` en la receta de `productoRaiz` cerraria un
 * circulo. Lee el arbol entero una vez y lo recorre en memoria: hacer una
 * consulta por nodo seria N viajes a la base para una comprobacion que se hace
 * en cada alta de insumo.
 *
 * EL LIMITE, medido: con 300 recetas de 5 insumos -1,500 aristas- Postgres
 * resuelve esto con un Hash Join en milisegundos. Un taller no se acerca a esa
 * cifra. Si algun dia una empresa pasara de unas decenas de miles de aristas,
 * habria que acotar la consulta al subarbol con WITH RECURSIVE; hoy seria
 * optimizar a ciegas y cambiar codigo verificable por codigo que no lo es.
 */
async function detectarCiclo(
  companyId: string, productoRaiz: string, insumoNuevo: string,
): Promise<string[] | null> {
  if (productoRaiz === insumoNuevo) {
    const p = await query<any>(`SELECT name FROM products WHERE id = $1`, [productoRaiz]);
    const n = p.rows[0]?.name || 'ese producto';
    return [n, n];
  }

  // Todas las aristas producto -> insumo de la empresa, de versiones vivas.
  const r = await query<any>(
    `SELECT r.product_id AS padre, i.product_id AS hijo,
            pp.name AS padre_nombre, pi.name AS hijo_nombre
       FROM receta_insumos i
       JOIN receta_versiones v ON v.id = i.version_id AND v.deleted_at IS NULL
       JOIN recetas r ON r.id = v.receta_id AND r.deleted_at IS NULL
       JOIN products pp ON pp.id = r.product_id
       JOIN products pi ON pi.id = i.product_id
      WHERE i.company_id = $1`, [companyId]);

  const hijos = new Map<string, string[]>();
  const nombres = new Map<string, string>();
  for (const a of r.rows) {
    if (!hijos.has(a.padre)) hijos.set(a.padre, []);
    hijos.get(a.padre)!.push(a.hijo);
    nombres.set(a.padre, a.padre_nombre);
    nombres.set(a.hijo, a.hijo_nombre);
  }

  // La arista que se va a crear, todavia no en la base.
  if (!hijos.has(productoRaiz)) hijos.set(productoRaiz, []);
  hijos.get(productoRaiz)!.push(insumoNuevo);

  const ciclo = buscarCiclo(productoRaiz, (p) => hijos.get(p) || [], NIVELES_MAX);
  if (!ciclo) return null;

  return ciclo.map((id) => nombres.get(id) || id);
}

// ---------------------------------------------------------------------------
// El simulador
// ---------------------------------------------------------------------------

/** El costo de referencia de un producto, segun la politica de la empresa. */
async function costoDeReferencia(
  companyId: string, productId: string, politica: PoliticaCosto,
): Promise<{ costo: string | null; nota?: string }> {
  const p = await query<any>(
    `SELECT avg_cost, last_cost FROM products
      WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
    [productId, companyId]);
  if (!p.rows[0]) return { costo: null };

  const avg = p.rows[0].avg_cost;
  const last = p.rows[0].last_cost;

  if (politica === 'ULTIMO') {
    return { costo: last == null ? null : String(last) };
  }

  if (politica === 'CAPAS') {
    // Promedio ponderado de lo que queda en capas: es lo que se consumiria.
    const c = await query<any>(
      `SELECT COALESCE(SUM(quantity_remaining), 0) AS qty,
              COALESCE(SUM(quantity_remaining * unit_cost), 0) AS valor,
              MIN(unit_cost) AS minimo, MAX(unit_cost) AS maximo
         FROM stock_cost_layers
        WHERE company_id = $1 AND product_id = $2 AND quantity_remaining > 0`,
      [companyId, productId]);

    const qty = Number(c.rows[0].qty);
    if (qty > 0.000001) {
      const costo = Number(c.rows[0].valor) / qty;
      const min = Number(c.rows[0].minimo);
      const max = Number(c.rows[0].maximo);
      /* Si las capas estan muy dispersas, el promedio miente: el lote puede
       * consumir sobre todo la capa cara o sobre todo la barata. Se dice. */
      const nota = max > 0 && (max - min) / max > 0.1
        ? `Las capas de este material van de ${min.toFixed(4)} a ${max.toFixed(4)}: `
          + 'el costo real del lote depende de cuales se consuman.'
        : undefined;
      return { costo: String(costo), nota };
    }
    // Sin capas, cae al promedio.
    return {
      costo: avg == null ? null : String(avg),
      nota: 'No hay capas de este material: se uso el costo promedio.',
    };
  }

  return { costo: avg == null ? null : String(avg) };
}

async function unidadOFallo(codigo: string, queEs: string): Promise<Unidad> {
  const u = await unidad(codigo);
  if (!u) throw new ValidationError(`${queEs}: no conozco la unidad "${codigo}".`);
  return u;
}

async function equivalenciasCrudas(
  companyId: string, productId: string,
): Promise<Equivalencia[]> {
  const r = await query<any>(
    `SELECT magnitud_de, magnitud_a, factor, descripcion
       FROM producto_equivalencias
      WHERE company_id = $1 AND product_id = $2
        AND deleted_at IS NULL AND vigente_hasta IS NULL`,
    [companyId, productId]);
  return r.rows.map((x: any) => ({
    magnitudDe: x.magnitud_de as Magnitud,
    magnitudA: x.magnitud_a as Magnitud,
    factor: String(x.factor),
    descripcion: x.descripcion,
  }));
}

/**
 * Simula el costo de un lote.
 *
 * `nivel` controla la explosion del arbol: si un insumo tiene receta
 * autorizada, se simula tambien y su costo unitario entra como costo de
 * fabricacion. Se corta en NIVELES_MAX.
 */
export async function simular(
  companyId: string,
  versionId: string,
  /** Cuanto producir. En null simula EL LOTE BASE de la receta. */
  cantidad: string | number | null,
  unidadPedida?: string,
  nivel = 0,
): Promise<Simulacion & { notasCosto: string[] }> {
  const cont = await contenidoDeVersion(companyId, versionId);

  const politica = await politicaDe(companyId);
  const notasCosto: string[] = [];

  const unidadBase = await unidadOFallo(cont.receta.unidadBase, 'El lote base de la receta');

  // --- Insumos -----------------------------------------------------------
  const insumos: InsumoReceta[] = [];
  for (const i of cont.insumos) {
    const uReceta = await unidadOFallo(i.unidad, `El insumo "${i.producto}"`);
    /* Si el producto no trae unidad, se asume que el inventario lo lleva en la
     * misma de la receta: es lo unico que no inventa nada. */
    const uInv = i.unidadInventario
      ? (await unidad(i.unidadInventario)) || uReceta
      : uReceta;

    const [ref, eqs] = await Promise.all([
      costoDeReferencia(companyId, i.productId, politica),
      equivalenciasCrudas(companyId, i.productId),
    ]);
    if (ref.nota) notasCosto.push(`${i.sku}: ${ref.nota}`);

    // Explosion: si el insumo se fabrica, su costo sale de simularlo.
    let costoFabricado: string | null = null;
    if (nivel < NIVELES_MAX) {
      const sub = await versionAutorizadaDe(companyId, i.productId);
      if (sub) {
        try {
          /* Se simula EL LOTE BASE, no una unidad. El costo unitario es el
           * mismo -es proporcional- pero pedir "1" obliga a dividir entre la
           * cantidad base, y cuando esa division es periodica -1/270- el
           * truncado se arrastra hasta el sexto decimal del costo. Con el lote
           * base la escala es exactamente 1 y no se pierde nada. */
          const s = await simular(companyId, sub, null, undefined, nivel + 1);
          costoFabricado = s.costoUnitario;
          if (s.costoUnitario == null) {
            notasCosto.push(
              `${i.sku} se fabrica, pero su propia receta no se puede costear: se `
              + 'uso el costo de inventario.',
            );
          } else {
            notasCosto.push(
              `${i.sku} se fabrica: entra a su costo de fabricacion `
              + `(${s.costoUnitario}) y no al de inventario.`,
            );
          }
        } catch (e: any) {
          notasCosto.push(`${i.sku} se fabrica, pero su receta fallo: ${e.message}`);
        }
      }
    } else {
      notasCosto.push(
        `Se corto la explosion en ${NIVELES_MAX} niveles. Mas abajo se usan `
        + 'costos de inventario.',
      );
    }

    insumos.push({
      productId: i.productId, sku: i.sku, nombre: i.producto,
      cantidad: i.cantidad, unidad: uReceta, mermaPct: i.mermaPct,
      esOpcional: i.esOpcional, unidadInventario: uInv,
      costoUnitario: ref.costo, equivalencias: eqs, costoFabricado,
    });
  }

  // --- Salidas y operaciones ---------------------------------------------
  const salidas: SalidaReceta[] = [];
  for (const s of cont.salidas) {
    salidas.push({
      productId: s.productId, sku: s.sku, nombre: s.producto,
      tipo: s.tipo as any, cantidad: s.cantidad,
      unidad: await unidadOFallo(s.unidad, `La salida "${s.producto}"`),
      valorUnitario: s.valorUnitario,
    });
  }

  const operaciones: OperacionReceta[] = cont.operaciones.map((o: any) => ({
    secuencia: o.secuencia, nombre: o.nombre,
    minutosMaquina: o.minutosMaquina, minutosHombre: o.minutosHombre,
    centroCostoId: o.centroCostoId,
  }));

  const receta: RecetaParaCostear = {
    recetaId: cont.recetaId, versionId: cont.id, version: cont.version,
    estado: cont.estado, nombre: cont.receta.nombre,
    cantidadBase: cont.receta.cantidadBase, unidadBase,
    insumos, salidas, operaciones,
  };

  const principal = salidas.find((s) => s.tipo === 'PRINCIPAL');
  const uPedida = unidadPedida
    ? await unidadOFallo(unidadPedida, 'La unidad pedida')
    : (principal?.unidad || unidadBase);

  // Sin cantidad se simula el lote base: la escala sale exactamente 1 y la
  // cuenta no arrastra ningun truncado.
  const cuanto = cantidad == null || cantidad === ''
    ? (principal?.cantidad ?? cont.receta.cantidadBase)
    : String(cantidad);

  const sim = costearLote(receta, cuanto, uPedida, politica);
  return { ...sim, notasCosto };
}

async function politicaDe(companyId: string): Promise<PoliticaCosto> {
  const r = await query<any>(
    `SELECT inventory_costing_method FROM companies WHERE id = $1`, [companyId]);
  const m = r.rows[0]?.inventory_costing_method;
  return m === 'ULTIMO' || m === 'CAPAS' ? m : 'PROMEDIO';
}

/** La version autorizada de la receta de un producto, si la hay. */
async function versionAutorizadaDe(
  companyId: string, productId: string,
): Promise<string | null> {
  const r = await query<any>(
    `SELECT v.id FROM receta_versiones v
       JOIN recetas r ON r.id = v.receta_id
      WHERE r.company_id = $1 AND r.product_id = $2 AND r.activa
        AND r.deleted_at IS NULL AND v.deleted_at IS NULL
        AND v.estado = 'AUTORIZADA'
      LIMIT 1`, [companyId, productId]);
  return r.rows[0]?.id || null;
}
