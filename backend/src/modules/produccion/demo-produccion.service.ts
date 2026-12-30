/**
 * Empresa de DEMOSTRACIÓN para aprender el módulo de Producción (29/12/2026).
 *
 * Pedido del usuario: «un usuario para testear el sistema de producción… con sus
 * permisos y todo lo necesario, configurando las cuentas contables que hacen
 * falta, para que al finalizar podamos borrar el ejemplo y se queden las
 * configuraciones para todos».
 *
 *   crearDemo   empresa con RFC inventado (ambiente PRUEBAS, sin cobro), catálogo
 *               SAT + ejercicio y periodos, un usuario ADMIN de esa empresa (todo
 *               Producción, con costos), las 11 cuentas de Producción asignadas,
 *               un almacén, dos materias primas con existencia y un producto
 *               terminado. Recetas, centros y órdenes los captura el usuario: es
 *               lo que viene a aprender (guía: docs/DEMO_PRODUCCION.md).
 *   borrarDemo  guarda primero la PLANTILLA (lo que quedó configurado en las 11
 *               cuentas) y después borra la empresa demo con todo lo suyo.
 *
 * Las cuentas de la demo son una PROPUESTA para enseñar, no una regla: el usuario
 * las corrige en Asignación de cuentas, y lo que deje es lo que viaja en la
 * plantilla. Se buscan por NOMBRE del catálogo del SAT ya sembrado; si un nombre
 * no está, ese papel se queda sin cuenta y la pantalla lo dice. Si ya existe una
 * plantilla guardada, se usa ella en vez de la propuesta de abajo.
 */
import { query, transaction, transactionQuery } from '../../config/database';
import { ValidationError, ConflictError } from '../../middleware/errorHandler';
import { activarContabilidad, crearCuenta } from '../accounting/catalogo.service';
import { setCuentaFija } from '../accounting/polizas.service';
import { normalizar } from '../accounting/mapeador-sat.service';
import { applyMovement } from '../inventory/inventory.service';
import * as plantillas from '../accounting/plantillas-cuentas.service';

export const DEMO_RFC = 'DPR261229AB1';                 // inventado
export const DEMO_NOMBRE = 'DEMO PRODUCCIÓN GDM NEXO';
export const DEMO_EMAIL = 'demoprod@demo.com';
/** Lo que la empresa demo tiene encendido: el flujo completo de una fábrica chica. */
export const MODULOS_DEMO = [
  'products', 'inventory', 'produccion', 'contabilidad', 'reports', 'pos',
  'checador', 'nomina', 'purchasing', 'suppliers', 'mensajes',
];

/** Propuesta de la demo: papel → (crear «nombre» bajo el padre «padre») o (usar la cuenta «usar»). */
export const CUENTAS_DEMO: ReadonlyArray<{ rol: string; nombre?: string; padre?: string; usar?: string }> = [
  { rol: 'PROD_MP', nombre: 'Materia prima y materiales', padre: 'Inventario' },
  { rol: 'PROD_PEP', nombre: 'Producción en proceso', padre: 'Inventario' },
  { rol: 'PROD_TERM', nombre: 'Productos terminados', padre: 'Inventario' },
  { rol: 'PROD_MO_APL', nombre: 'Mano de obra aplicada a producción', padre: 'Gastos indirectos de fabricación' },
  { rol: 'PROD_IND_APL', nombre: 'Indirectos aplicados a producción', padre: 'Gastos indirectos de fabricación' },
  { rol: 'PROD_MERMA', nombre: 'Merma anormal de producción', padre: 'Costo de venta y/o servicio' },
  { rol: 'PROD_VARIACION', nombre: 'Variaciones de producción', padre: 'Costo de venta y/o servicio' },
  { rol: 'PROD_COSTO_VENTA', nombre: 'Costo de ventas de lo fabricado', padre: 'Costo de venta y/o servicio' },
  { rol: 'PROD_AJUSTE_TERM', nombre: 'Ajustes y mermas de terminados', padre: 'Costo de venta y/o servicio' },
  /* «Sueldos y salarios» sale tres veces en el catálogo del SAT (generales, venta, administración):
   * para una fábrica, el sueldo de la planta es un gasto de fabricación. La nómina de la demo
   * tiene que mandar ahí el sueldo de quien produce. */
  { rol: 'PROD_MO_GASTO', nombre: 'Sueldos de planta (mano de obra)', padre: 'Gastos indirectos de fabricación' },
  { rol: 'PROD_IND_GASTO', nombre: 'Gastos de fabricación (máquina y energía)', padre: 'Gastos indirectos de fabricación' },
];

/** Datos de ejemplo. Los precios son INVENTADOS, sólo para que haya costo que seguir. */
export const PRODUCTOS_DEMO = [
  { sku: 'DEMO-HARINA', nombre: 'Harina de trigo (demo)', unidad: 'KGM', unidadNombre: 'Kilogramo', clave: '50221300', existencia: 200, costo: 18 },
  { sku: 'DEMO-AZUCAR', nombre: 'Azúcar estándar (demo)', unidad: 'KGM', unidadNombre: 'Kilogramo', clave: '50161509', existencia: 100, costo: 25 },
  { sku: 'DEMO-GALLETA', nombre: 'Paquete de galletas (demo)', unidad: 'H87', unidadNombre: 'Pieza', clave: '50181900', existencia: 0, costo: 0 },
];

export interface Informe { lineas: string[]; avisos: string[] }

const anioMx = () => Number(new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Mexico_City' }).slice(0, 4));

export async function empresaDemo(rfc = DEMO_RFC) {
  return (await query<any>(`SELECT id, rfc, business_name FROM companies WHERE UPPER(rfc) = $1 LIMIT 1`, [rfc.toUpperCase()])).rows[0] || null;
}

/** Una empresa con ese RFC que NO se llame como la demo no se toca nunca. */
function exigirQueSeaDemo(e: any) {
  if (!String(e.business_name || '').toUpperCase().startsWith('DEMO PRODUCCI')) {
    throw new ConflictError(`El RFC ${e.rfc} ya es de «${e.business_name}», que no es la demo. No se toca: usa otro DEMO_RFC.`);
  }
}

export async function crearDemo(o: { rfc?: string; email?: string; passwordHash: string; sinEjemplo?: boolean }): Promise<Informe & { companyId: string; email: string }> {
  const rfc = (o.rfc || DEMO_RFC).toUpperCase();
  const email = (o.email || DEMO_EMAIL).toLowerCase();
  const inf: Informe = { lineas: [], avisos: [] };

  /* 1. La empresa */
  let e = await empresaDemo(rfc);
  if (e) {
    exigirQueSeaDemo(e);
    await query(`UPDATE companies SET modulos_habilitados=$2, timbrado_ambiente='PRUEBAS', is_active=TRUE WHERE id=$1`, [e.id, MODULOS_DEMO]);
    inf.lineas.push(`Empresa demo que ya existía: ${e.business_name} (${rfc}) — módulos actualizados.`);
  } else {
    e = (await query<any>(
      `INSERT INTO companies (rfc, business_name, fiscal_regime, modulos_habilitados, timbrado_ambiente, is_active)
       VALUES ($1,$2,'601',$3,'PRUEBAS',TRUE) RETURNING id, rfc, business_name`, [rfc, DEMO_NOMBRE, MODULOS_DEMO])).rows[0];
    inf.lineas.push(`Empresa demo creada: ${DEMO_NOMBRE} (${rfc}) — ambiente PRUEBAS.`);
  }
  const companyId: string = e.id;

  /* 2. Contabilidad: catálogo SAT, ejercicio y doce periodos (abre la puerta de «Activa tu empresa»). */
  const n = (await query<any>(`SELECT COUNT(*)::int AS n FROM accounting_accounts WHERE company_id=$1`, [companyId])).rows[0].n;
  if (n === 0) {
    const a: any = await activarContabilidad(companyId, { anio: anioMx(), sembrarCatalogo: true, hastaNivel: 2 });
    inf.lineas.push(`Contabilidad activada ${a.anio}: ${a.cuentas ?? '?'} cuentas del SAT y ${a.periodos} periodos.`);
    if (!a.cuentas) inf.avisos.push('El catálogo del SAT no está sembrado en esta base: corre «npm run contabilidad:sembrar» y repite.');
  }
  /* En diciembre se abre también el ejercicio siguiente: la prueba sigue en enero y una
   * póliza sin periodo no se asienta. */
  const mes = Number(new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Mexico_City' }).slice(5, 7));
  if (mes === 12) {
    const sig = anioMx() + 1;
    const ya = (await query<any>(`SELECT 1 FROM accounting_fiscal_years WHERE company_id=$1 AND anio=$2`, [companyId, sig])).rows.length;
    if (!ya) {
      const b: any = await activarContabilidad(companyId, { anio: sig, sembrarCatalogo: false });
      inf.lineas.push(`Ejercicio ${sig} abierto también (${b.periodos} periodos), para seguir probando en enero.`);
    }
  } else {
    inf.lineas.push(`La empresa ya tenía catálogo (${n} cuentas).`);
  }

  /* 3. El usuario: ADMIN de la demo = todas las capacidades, también produccion:costos. */
  const u = (await query<any>(`SELECT id FROM users WHERE LOWER(email)=$1`, [email])).rows[0];
  if (u) {
    const otra = (await query<any>(`SELECT company_id FROM users WHERE id=$1`, [u.id])).rows[0];
    if (otra.company_id && otra.company_id !== companyId) {
      throw new ConflictError(`El correo ${email} ya es de un usuario de otra empresa. Usa otro DEMO_EMAIL.`);
    }
    await query(
      `UPDATE users SET password_hash=$2, role='ADMIN', work_group='ADMIN_ALL', company_id=$3, is_active=TRUE,
              deleted_at=NULL, disabled_at=NULL, failed_login_attempts=0, locked_until=NULL,
              password_change_required=FALSE, updated_at=NOW() WHERE id=$1`, [u.id, o.passwordHash, companyId]);
    inf.lineas.push(`Usuario que ya existía: ${email} — contraseña nueva, ADMIN de la demo.`);
  } else {
    await query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role, work_group, company_id, is_active, password_change_required)
       VALUES ($1,$2,'Demo','Producción','ADMIN','ADMIN_ALL',$3,TRUE,FALSE)`, [email, o.passwordHash, companyId]);
    inf.lineas.push(`Usuario creado: ${email} (ADMIN de la demo: todo Producción, con costos).`);
  }

  /* 4. Las 11 cuentas de Producción */
  inf.lineas.push(...(await cuentasDemo(companyId, inf.avisos)));

  /* 5. Almacén, productos y existencias de las materias primas (el ejemplo de la galleta;
   *    el del frasco trae los suyos). */
  if (!o.sinEjemplo) inf.lineas.push(...(await inventarioDemo(companyId)));
  return { ...inf, companyId, email };
}

async function cuentasDemo(companyId: string, avisos: string[]): Promise<string[]> {
  const out: string[] = [];
  const pl = await plantillas.obtenerPlantilla('PRODUCCION');
  if (pl) {
    const prop = await plantillas.propuestaPlantilla(companyId, 'PRODUCCION');
    const decisiones = prop.renglones
      .filter((r: any) => r.estado === 'EXISTE' || r.estado === 'CREAR')
      .map((r: any) => r.estado === 'EXISTE'
        ? { rol: r.rol, accion: 'USAR' as const, accountId: r.cuenta.id }
        : { rol: r.rol, accion: 'CREAR' as const, parentId: r.padre.id, nombre: r.nombre, codigoAgrupador: r.agrupador });
    const res = decisiones.length ? await plantillas.aplicarPlantilla(companyId, 'PRODUCCION', decisiones) : { aplicados: 0, errores: [] as any[] };
    out.push(`Cuentas de Producción desde la PLANTILLA guardada el ${pl.guardada}: ${res.aplicados} asignada(s).`);
    for (const r of prop.renglones.filter((x: any) => x.estado === 'ELEGIR')) avisos.push(`Sin cuenta: ${r.papel} (la plantilla no encontró dónde ponerla).`);
    for (const er of res.errores) avisos.push(`${er.rol}: ${er.error}`);
    return out;
  }
  const cuentas = (await query<any>(
    `SELECT id, codigo, nombre, codigo_agrupador, permite_movimientos FROM accounting_accounts WHERE company_id=$1 AND activa`, [companyId])).rows;
  const fijas = new Set((await query<any>(
    `SELECT agrupador FROM accounting_cuentas_fijas WHERE company_id=$1 AND agrupador LIKE 'PROD\\_%'`, [companyId])).rows.map((x: any) => x.agrupador));
  const porNombre = (nom: string) => cuentas.filter((c: any) => normalizar(c.nombre) === normalizar(nom));
  let hechas = 0;
  for (const d of CUENTAS_DEMO) {
    if (fijas.has(d.rol)) continue;
    try {
      let id: string | null = null;
      if (d.usar) {
        const c = porNombre(d.usar).filter((x: any) => x.permite_movimientos);
        if (c.length !== 1) { avisos.push(`${d.rol}: no encontré una sola cuenta «${d.usar}»; asígnala a mano.`); continue; }
        id = c[0].id;
      } else {
        const ya = porNombre(d.nombre!).filter((x: any) => x.permite_movimientos);
        if (ya.length === 1) id = ya[0].id;
        else {
          const p = porNombre(d.padre!);
          if (p.length !== 1) { avisos.push(`${d.rol}: no encontré la cuenta padre «${d.padre}»; asígnala a mano.`); continue; }
          const nueva: any = await crearCuenta(companyId, {
            codigo: '', nombre: d.nombre!, parentId: p[0].id, codigoAgrupador: p[0].codigo_agrupador || null,
          } as any);
          cuentas.push(nueva);
          id = nueva.id;
        }
      }
      await setCuentaFija(companyId, d.rol, id!);
      hechas++;
    } catch (e: any) {
      avisos.push(`${d.rol}: ${e?.message || e}`);
    }
  }
  out.push(`Cuentas de Producción (propuesta de la demo): ${hechas} asignada(s) de ${CUENTAS_DEMO.length}.`);
  return out;
}

async function inventarioDemo(companyId: string): Promise<string[]> {
  const out: string[] = [];
  let w = (await query<any>(`SELECT id FROM warehouses WHERE company_id=$1 AND code='PLANTA-DEMO'`, [companyId])).rows[0];
  if (!w) {
    w = (await query<any>(`INSERT INTO warehouses (company_id, code, name) VALUES ($1,'PLANTA-DEMO','Planta (demo)') RETURNING id`, [companyId])).rows[0];
    out.push('Almacén «Planta (demo)» creado.');
  }
  for (const p of PRODUCTOS_DEMO) {
    let prod = (await query<any>(`SELECT id FROM products WHERE company_id=$1 AND sku=$2`, [companyId, p.sku])).rows[0];
    if (prod) continue;
    prod = (await query<any>(
      `INSERT INTO products (company_id, sku, name, base_price, clave_sat, unit_code, unit_name)
       VALUES ($1,$2,$3,0,$4,$5,$6) RETURNING id`, [companyId, p.sku, p.nombre, p.clave, p.unidad, p.unidadNombre])).rows[0];
    if (p.existencia > 0) {
      await applyMovement({
        companyId, productId: prod.id, movementType: 'INITIAL', quantity: p.existencia, unitCost: p.costo,
        warehouseToId: w.id, referenceType: 'DEMO', reason: 'Existencia inicial de la demo de Producción',
      } as any);
    }
    out.push(`Producto ${p.sku}${p.existencia ? ` con ${p.existencia} ${p.unidad} a $${p.costo}` : ''}.`);
  }
  return out;
}

/**
 * Borra con la cascada de la base, y cuando una llave SIN cascada la detiene
 * (journal_lines → accounting_accounts, orden_consumos → products, pos_sale_items →
 * products…), borra primero esos renglones —sólo los que apuntan a filas de ESTA
 * empresa— y reintenta. Así no hay una lista a mano que se quede vieja cuando
 * aparezca una tabla nueva. Todo va en la misma transacción: o se borra todo o nada.
 */
async function borrarResolviendo(c: any, sql: string, companyId: string, pasos: string[], nivel: number): Promise<void> {
  if (nivel > 40) throw new Error('Demasiados bloqueos encadenados al borrar la demo; no se borró nada.');
  await transactionQuery(c, 'SAVEPOINT borrar_demo');
  try {
    await transactionQuery(c, sql, [companyId]);
    await transactionQuery(c, 'RELEASE SAVEPOINT borrar_demo');
    return;
  } catch (e: any) {
    await transactionQuery(c, 'ROLLBACK TO SAVEPOINT borrar_demo');
    if (e?.code !== '23503' || !e.constraint) throw e;
    const fk = (await transactionQuery<any>(c,
      `SELECT cl.relname AS hija, a.attname AS col, rf.relname AS madre,
              EXISTS (SELECT 1 FROM information_schema.columns ic WHERE ic.table_name = rf.relname AND ic.column_name = 'company_id') AS madre_con_empresa
         FROM pg_constraint k
         JOIN pg_class cl ON cl.oid = k.conrelid
         JOIN pg_class rf ON rf.oid = k.confrelid
         JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
        WHERE k.conname = $1 AND cl.relname = $2 LIMIT 1`, [e.constraint, e.table])).rows[0];
    if (!fk || !fk.madre_con_empresa) throw e;
    pasos.push(`${fk.hija}`);
    const id = (x: string) => '"' + String(x).replace(/"/g, '""') + '"';
    await borrarResolviendo(c,
      `DELETE FROM ${id(fk.hija)} WHERE ${id(fk.col)} IN (SELECT id FROM ${id(fk.madre)} WHERE company_id = $1)`,
      companyId, pasos, nivel + 1);
    return borrarResolviendo(c, sql, companyId, pasos, nivel + 1);
  }
}

/** La empresa con todo lo suyo, en UNA transacción. Sin candados: los pone quien la llama. */
export async function borrarEmpresaCompleta(companyId: string, email?: string): Promise<string[]> {
  const pasos: string[] = [];
  await transaction(async (c) => {
    await transactionQuery(c, `UPDATE journal_entries SET reversa_de_id = NULL WHERE company_id=$1`, [companyId]);
    /* El kardex no admite UPDATE (trigger de inmutabilidad), y borrar al usuario haría
     * SET NULL en inventory_movements.user_id. Se borran antes: el DELETE sí se permite. */
    await borrarResolviendo(c, `DELETE FROM inventory_movements WHERE company_id=$1`, companyId, pasos, 0);
    await borrarResolviendo(c, `DELETE FROM users WHERE company_id=$1`, companyId, pasos, 0);
    await borrarResolviendo(c, `DELETE FROM companies WHERE id=$1`, companyId, pasos, 0);
    if (email) await transactionQuery(c, `DELETE FROM users WHERE LOWER(email)=$1 AND company_id IS NULL`, [email]);
  });
  return pasos;
}

/**
 * Guarda la plantilla y BORRA la demo con todo lo suyo. Se niega si la empresa no
 * es la demo, si tiene usuarios que no son el de la demo, o si timbró algo.
 */
export async function borrarDemo(o: { rfc?: string; email?: string; sinPlantilla?: boolean }): Promise<Informe> {
  const rfc = (o.rfc || DEMO_RFC).toUpperCase();
  const email = (o.email || DEMO_EMAIL).toLowerCase();
  const inf: Informe = { lineas: [], avisos: [] };
  const e = await empresaDemo(rfc);
  if (!e) throw new ValidationError(`No hay empresa con RFC ${rfc}: no hay demo que borrar.`);
  exigirQueSeaDemo(e);
  const otros = (await query<any>(`SELECT email FROM users WHERE company_id=$1 AND LOWER(email)<>$2`, [e.id, email])).rows;
  if (otros.length) {
    throw new ConflictError(`La demo tiene otros usuarios (${otros.map((x: any) => x.email).join(', ')}). Bórralos o pásalos a otra empresa antes.`);
  }
  const timbradas = (await query<any>(
    `SELECT COUNT(*)::int AS n FROM invoices WHERE company_id=$1 AND uuid IS NOT NULL`, [e.id]).catch(() => ({ rows: [{ n: 0 }] }))).rows[0].n;
  if (timbradas) throw new ConflictError(`La demo tiene ${timbradas} CFDI timbrados: no se borra a ciegas.`);

  if (!o.sinPlantilla) {
    try {
      const g = await plantillas.guardarPlantilla(e.id, 'PRODUCCION', null);
      inf.lineas.push(`Plantilla de Producción guardada: ${g.renglones} cuenta(s).`);
      if (g.faltan.length) inf.avisos.push(`La plantilla no lleva: ${g.faltan.join(', ')} (no tenían cuenta).`);
    } catch (er: any) {
      inf.avisos.push(`No se guardó la plantilla: ${er?.message || er}`);
    }
  }
  const pasos = await borrarEmpresaCompleta(e.id, email);
  if (pasos.length) inf.lineas.push(`Antes de la empresa se borró lo que la detenía: ${pasos.join(', ')}.`);
  inf.lineas.push(`Empresa demo ${rfc} y el usuario ${email} borrados.`);
  return inf;
}

/** El hash de la contraseña actual del usuario demo (para vaciar sin cambiarle la contraseña). */
export async function hashDelUsuarioDemo(rfc = DEMO_RFC, email = DEMO_EMAIL): Promise<string | null> {
  const e = await empresaDemo(rfc.toUpperCase());
  if (!e) return null;
  const u = (await query<any>(`SELECT password_hash FROM users WHERE company_id=$1 AND LOWER(email)=$2`, [e.id, email.toLowerCase()])).rows[0];
  return u?.password_hash || null;
}

/**
 * VACÍA la demo y carga el ejemplo completo del frasco (100,000 frascos de 250 ml).
 * Vaciar = guardar la plantilla de cuentas, quitar la empresa demo con todo y volver a
 * crearla limpia (mismo RFC, mismo usuario y MISMA contraseña). Después, el ejemplo.
 */
export async function vaciarYCargarFrasco(o: { rfc?: string; email?: string; passwordHash: string }) {
  const rfc = (o.rfc || DEMO_RFC).toUpperCase();
  const email = (o.email || DEMO_EMAIL).toLowerCase();
  const lineas: string[] = [];
  const avisos: string[] = [];
  if (await empresaDemo(rfc)) {
    const b = await borrarDemo({ rfc, email });
    lineas.push(...b.lineas.map((l) => `Vaciar: ${l}`));
    avisos.push(...b.avisos);
  }
  const c = await crearDemo({ rfc, email, passwordHash: o.passwordHash, sinEjemplo: true });
  lineas.push(...c.lineas);
  avisos.push(...c.avisos);
  const userId = (await query<any>(`SELECT id FROM users WHERE company_id=$1 AND LOWER(email)=$2`, [c.companyId, email])).rows[0].id;
  const { cargarFrasco } = await import('./demo-frasco.service');
  const f = await cargarFrasco(c.companyId, userId, email);
  lineas.push(...f.lineas);
  return { lineas, avisos, companyId: c.companyId, email, frasco: f };
}
