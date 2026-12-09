/**
 * NIVELES DE PRECIO — los escalones de mayoreo de un producto.
 *
 * EL PROBLEMA
 * El producto tenia un solo precio de mayoreo. En la calle no se vende asi: hay
 * el 5% del que compra cuatro, el 10% del que surte su changarro y el 20% del
 * cliente grande. Con una sola columna, cada vez que se quiere cotizar un
 * escalon distinto hay que volver a sacar la calculadora.
 *
 * LA FORMA
 * Cinco niveles, numerados del 1 al 5, con sus por cientos de descuento sobre
 * el PRECIO DE LISTA (`products.base_price`). Los de arranque los pone la
 * empresa —5, 7, 10, 15 y 20— y cada producto puede torcerlos: prender solo
 * tres, cambiar un por ciento, o escribir el precio redondo que se quiere
 * cobrar y dejar que el por ciento salga de ahi.
 *
 * QUIEN MANDA, EL POR CIENTO O EL PRECIO
 * El por ciento, salvo que una persona haya escrito el precio. Por eso cada
 * nivel guarda `manual`: cuando el precio de lista cambie, los niveles se
 * recalculan del por ciento, pero el que alguien escribio a mano NO se toca.
 * Sin esa marca, subir el precio de lista borraria en silencio el precio
 * negociado con un cliente.
 *
 * ESTOS NIVELES YA NO TIENEN PANTALLA (09/12/2026)
 * El usuario los saco del producto: los descuentos N1..N5 son UNA sola
 * escalera de la empresa (`companies.precio_niveles_default`), se editan en
 * Almacen -> Descuentos N1-N5 y se eligen renglon por renglon al FACTURAR.
 * El panel que se abria con doble clic en la columna Mayoreo se borro.
 *
 * Lo que sigue vivo aqui, y por que: `recalcularTrasCambioDePrecio` mantiene
 * `wholesale_price` en su sitio cuando sube el precio de lista de un producto
 * que YA tenia niveles guardados. Sin eso, el mostrador seguiria cobrando el
 * mayoreo viejo contra un precio de lista nuevo. El usuario pidio
 * expresamente no tocar el mostrador, asi que esto se queda.
 *
 * POR QUE SIGUE EXISTIENDO wholesale_price
 * Porque lo leen el punto de venta, la plantilla de Excel y la factura. Uno de
 * los cinco niveles es "el mayoreo" (`products.nivel_mayoreo`) y su precio se
 * copia a esa columna: el resto de la aplicacion sigue leyendo un numero, sin
 * enterarse de que ahora hay cinco.
 */

import { query, transactionQuery } from '../../config/database';
import { ValidationError, NotFoundError } from '../../middleware/errorHandler';
import type { PoolClient } from 'pg';

export const NIVELES = 5;

/** Los por cientos con los que nace una empresa. Los pidio el usuario asi. */
export const PCT_ARRANQUE = [5, 7, 10, 15, 20];

export interface NivelPrecio {
  n: number;           // 1..5
  nombre: string;      // como se llama el escalon en la casa
  pct: number;         // descuento sobre el precio de lista
  precio: number;      // precio unitario que resulta
  activo: boolean;     // si este producto lo maneja
  manual?: boolean;    // el precio lo escribio una persona: no recalcular
}

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const num = (v: any) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const pctValido = (v: any) => {
  const n = num(v);
  return Math.min(100, Math.max(0, Math.round(n * 100) / 100));
};

/** El precio que resulta de aplicar un descuento al precio de lista. */
export const precioConPct = (base: number, pct: number) =>
  r2(num(base) * (1 - pctValido(pct) / 100));

/** El por ciento que representa un precio frente al de lista. */
export const pctDePrecio = (base: number, precio: number) => {
  const b = num(base);
  if (b <= 0) return 0;
  return pctValido((1 - num(precio) / b) * 100);
};

/** Los cinco niveles de arranque, sin precio todavia. */
export function nivelesDeArranque(): Array<Omit<NivelPrecio, 'precio'>> {
  return PCT_ARRANQUE.map((pct, i) => ({
    n: i + 1, nombre: `Nivel ${i + 1}`, pct, activo: true,
  }));
}

/**
 * Deja SIEMPRE cinco niveles bien formados, cueste lo que cueste lo que venga.
 *
 * Lo que llega puede ser null (producto que nunca se configuro), un arreglo
 * corto, con niveles repetidos o con basura en los numeros: viene de una
 * pantalla y de un JSONB. Lo que sale es lo que el resto del codigo puede dar
 * por hecho.
 *
 * @param base       precio de lista del producto
 * @param crudos     lo guardado en products.precio_niveles (o lo que manda la pantalla)
 * @param plantilla  los por cientos de la empresa, para rellenar lo que falte
 * @param recalcular true cuando cambio el precio de lista: recalcula los NO manuales
 */
export function normalizar(
  base: number,
  crudos: any,
  plantilla?: any,
  recalcular = false
): NivelPrecio[] {
  const porN = new Map<number, any>();
  if (Array.isArray(crudos)) {
    for (const x of crudos) {
      const n = Math.trunc(num(x?.n));
      if (n >= 1 && n <= NIVELES && !porN.has(n)) porN.set(n, x);
    }
  }
  const base2 = num(base);
  const deLaCasa = Array.isArray(plantilla) ? plantilla : nivelesDeArranque();
  const pctCasa = (n: number) =>
    pctValido(deLaCasa.find((x: any) => Math.trunc(num(x?.n)) === n)?.pct ?? PCT_ARRANQUE[n - 1]);
  const nombreCasa = (n: number) => {
    const s = String(deLaCasa.find((x: any) => Math.trunc(num(x?.n)) === n)?.nombre || '').trim();
    return s ? s.slice(0, 40) : `Nivel ${n}`;
  };

  const salida: NivelPrecio[] = [];
  for (let n = 1; n <= NIVELES; n++) {
    const x = porN.get(n);
    const pct = x && x.pct != null ? pctValido(x.pct) : pctCasa(n);
    const nombre = x && String(x.nombre || '').trim()
      ? String(x.nombre).trim().slice(0, 40)
      : nombreCasa(n);
    const manual = !!x?.manual;
    /* El precio: el escrito a mano se respeta; el demas sale del por ciento.
     * Si se pidio recalcular (cambio el precio de lista) solo sobrevive el
     * manual, que es justo el que nadie quiere ver cambiar solo. */
    const guardado = x && num(x.precio) > 0 ? r2(x.precio) : 0;
    let precio: number;
    if (manual && guardado > 0) precio = guardado;                 // lo escribio una persona
    else if (recalcular || !guardado) precio = precioConPct(base2, pct);
    else precio = guardado;
    salida.push({
      n, nombre, pct, precio,
      activo: x?.activo === undefined ? true : !!x.activo,
      ...(manual ? { manual: true } : {}),
    });
  }
  return salida;
}

/** El precio de un nivel, o null si ese nivel no esta prendido. */
export function precioDeNivel(niveles: NivelPrecio[], n: number | null | undefined): number | null {
  if (n == null) return null;
  const x = niveles.find((y) => y.n === Math.trunc(num(n)));
  if (!x || !x.activo) return null;
  return num(x.precio) > 0 ? r2(x.precio) : null;
}

/* ═══════════════════════════════════════════════════════════════════════════
   LOS POR CIENTOS DE LA EMPRESA
   ═══════════════════════════════════════════════════════════════════════════ */

export async function nivelesDeEmpresa(companyId: string) {
  const r = await query<any>(
    `SELECT precio_niveles_default AS d, pos_mayoreo_min_qty AS min_qty
       FROM companies WHERE id = $1`,
    [companyId]
  );
  if (!r.rows[0]) throw new NotFoundError('Empresa no encontrada');
  const crudos = r.rows[0].d;
  /* Se normaliza con base 0: aqui solo interesan los por cientos y los
   * nombres, el precio sale cuando se cuelga de un producto. */
  const niveles = normalizar(0, crudos, undefined).map((x) => ({
    n: x.n, nombre: x.nombre, pct: x.pct, activo: x.activo,
  }));
  return { niveles, mayoreoMinQty: Number(r.rows[0].min_qty || 4) };
}

export async function guardarNivelesDeEmpresa(companyId: string, crudos: any) {
  const niveles = normalizar(0, crudos, undefined).map((x) => ({
    n: x.n, nombre: x.nombre, pct: x.pct, activo: x.activo,
  }));
  await query(
    `UPDATE companies SET precio_niveles_default = $2::jsonb, updated_at = NOW()
      WHERE id = $1`,
    [companyId, JSON.stringify(niveles)]
  );
  return { niveles };
}

/* ═══════════════════════════════════════════════════════════════════════════
   LOS NIVELES DE UN PRODUCTO
   ═══════════════════════════════════════════════════════════════════════════ */

async function leerProducto(companyId: string, productId: string) {
  const r = await query<any>(
    `SELECT id, sku, name, base_price::float AS base_price,
            wholesale_price::float AS wholesale_price,
            nivel_mayoreo, precio_niveles
       FROM products
      WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
    [productId, companyId]
  );
  if (!r.rows[0]) throw new NotFoundError('Producto no encontrado');
  return r.rows[0];
}

/**
 * Lo que la pantalla necesita para pintar el cuadro de niveles.
 *
 * Un producto que nunca se configuro no tiene nada guardado: se devuelven los
 * niveles CALCULADOS con los por cientos de la empresa, marcados como
 * `configurado: false`. Asi la pantalla puede mostrar el nivel 1 en gris —una
 * sugerencia— sin que eso signifique que el mostrador ya lo esta cobrando.
 */
export async function leerNivelesProducto(companyId: string, productId: string) {
  const p = await leerProducto(companyId, productId);
  const casa = await nivelesDeEmpresa(companyId);
  const niveles = normalizar(p.base_price, p.precio_niveles, casa.niveles);
  return {
    productId: p.id,
    sku: p.sku,
    nombre: p.name,
    basePrice: r2(p.base_price),
    niveles,
    nivelMayoreo: p.nivel_mayoreo == null ? null : Number(p.nivel_mayoreo),
    wholesalePrice: p.wholesale_price == null ? null : r2(p.wholesale_price),
    configurado: Array.isArray(p.precio_niveles) && p.precio_niveles.length > 0,
    mayoreoMinQty: casa.mayoreoMinQty,
  };
}

/**
 * Guarda los niveles del producto y ESPEJA el elegido en wholesale_price.
 *
 * `nivelMayoreo` null significa "el mayoreo lo escribio una persona en la ficha
 * del producto": no se toca wholesale_price. Si viene un nivel, su precio pasa
 * a esa columna — y si ese nivel esta apagado, se rechaza antes de dejar la
 * ficha diciendo una cosa y el mostrador cobrando otra.
 */
export async function guardarNivelesProducto(
  companyId: string,
  productId: string,
  d: { niveles?: any; nivelMayoreo?: number | null }
) {
  const p = await leerProducto(companyId, productId);
  const casa = await nivelesDeEmpresa(companyId);
  const niveles = normalizar(p.base_price, d?.niveles ?? p.precio_niveles, casa.niveles);

  let nivel: number | null = null;
  if (d?.nivelMayoreo != null && String(d.nivelMayoreo) !== '') {
    nivel = Math.trunc(num(d.nivelMayoreo));
    if (nivel < 1 || nivel > NIVELES) {
      throw new ValidationError(`El nivel de mayoreo va del 1 al ${NIVELES}`);
    }
    const n = niveles.find((x) => x.n === nivel);
    if (!n?.activo) {
      throw new ValidationError(
        `El nivel ${nivel} esta apagado en este producto: prendelo antes de usarlo como mayoreo`
      );
    }
    if (!(num(n.precio) > 0)) {
      throw new ValidationError(
        `El nivel ${nivel} no tiene precio: escribe el precio o el por ciento`
      );
    }
  }

  const mayoreo = nivel == null ? p.wholesale_price : precioDeNivel(niveles, nivel);

  await query(
    `UPDATE products
        SET precio_niveles = $3::jsonb,
            nivel_mayoreo  = $4,
            wholesale_price = $5,
            updated_at = NOW()
      WHERE id = $1 AND company_id = $2`,
    [productId, companyId, JSON.stringify(niveles), nivel, mayoreo]
  );

  return { productId, niveles, nivelMayoreo: nivel, wholesalePrice: mayoreo };
}

/**
 * Vuelve a cuadrar los niveles tras un cambio del precio de lista.
 *
 * Se llama desde el alta y la edicion del producto. Si el producto nunca se
 * configuro no hace nada: no se le inventan escalones a nadie (ver la nota de
 * la migracion sobre por que no se rellena el catalogo completo).
 */
export async function recalcularTrasCambioDePrecio(
  companyId: string,
  productId: string,
  client?: PoolClient
) {
  const sql = `SELECT base_price::float AS base_price, precio_niveles, nivel_mayoreo,
                      wholesale_price::float AS wholesale_price
                 FROM products WHERE id = $1 AND company_id = $2`;
  const r = client
    ? await transactionQuery<any>(client, sql, [productId, companyId])
    : await query<any>(sql, [productId, companyId]);
  const p = r.rows[0];
  if (!p) return null;
  if (!Array.isArray(p.precio_niveles) || p.precio_niveles.length === 0) return null;

  const niveles = normalizar(p.base_price, p.precio_niveles, undefined, true);
  const nivel = p.nivel_mayoreo == null ? null : Number(p.nivel_mayoreo);
  const mayoreo = nivel == null ? p.wholesale_price : precioDeNivel(niveles, nivel);

  const upd = `UPDATE products SET precio_niveles = $3::jsonb, wholesale_price = $4,
                      updated_at = NOW()
                WHERE id = $1 AND company_id = $2`;
  const args = [productId, companyId, JSON.stringify(niveles), mayoreo];
  if (client) await transactionQuery(client, upd, args);
  else await query(upd, args);
  return { niveles, wholesalePrice: mayoreo };
}
