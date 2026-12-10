/**
 * Cuenta de compra por producto (ClaveProdServ → 115 inventario / 601 gasto).
 * Espejo de ventas-cuentas, del lado de los recibidos. La póliza de compra parte
 * cada factura recibida por producto usando este mapeo.
 *
 * OJO: de recibidos el SAT entrega METADATOS (sin XML), así que aquí sólo salen
 * los productos de los recibidos que SÍ tengan XML. Sin XML no hay conceptos.
 */
import { query } from '../../config/database';
import { conceptosDeXml, clavesProdServDeEmitidos, recorteDescripcion } from './ventas-cuentas.service';
import { cfdiYaContabilizado } from './cfdi-contabilizado';

// mes 0 (o fuera de 1..12) = TODO EL AÑO — mismo criterio que listarPolizas.
const iniDeMes = (a: number, m: number) => (m >= 1 && m <= 12) ? `${a}-${String(m).padStart(2, '0')}-01` : `${a}-01-01`;
const finDeMes = (a: number, m: number) => (m >= 1 && m <= 12) ? new Date(a, m, 0).toISOString().slice(0, 10) : `${a}-12-31`;

/** Las ClaveProdServ de los recibidos del mes (con XML), con su cuenta asignada. */
export async function clavesProdServDeRecibidos(companyId: string, anio: number, mes: number) {
  // Sólo las facturas que AÚN no tienen póliza (por ninguna vía): una factura ya
  // contabilizada en el respaldo NO debe contarse como «producto sin clasificar»
  // (documento §2.6). Antes se listaban todas → avisaba de clasificar lo ya asentado.
  const r = await query<any>(
    `SELECT c.xml FROM cfdi_recibidos c
      WHERE c.company_id=$1 AND c.direccion='recibidos'
        AND c.xml IS NOT NULL AND c.fecha_emision::date BETWEEN $2 AND $3
        AND NOT ${cfdiYaContabilizado('c')}`,
    [companyId, iniDeMes(anio, mes), finDeMes(anio, mes)]);

  const acc = new Map<string, { clave: string; descripcion: string; veces: number; importe: number }>();
  for (const row of r.rows) {
    for (const c of conceptosDeXml(String(row.xml))) {
      if (!c.clave) continue;
      const e = acc.get(c.clave) || { clave: c.clave, descripcion: c.descripcion, veces: 0, importe: 0 };
      e.veces++; e.importe += c.importe;
      if (!e.descripcion) e.descripcion = c.descripcion;
      acc.set(c.clave, e);
    }
  }

  const asig = await query<any>(
    `SELECT clave_prod_serv, cuenta_codigo FROM compra_producto_cuenta WHERE company_id=$1`, [companyId]);
  const mapa = new Map<string, string>(asig.rows.map((x: any) => [x.clave_prod_serv, x.cuenta_codigo]));

  return Array.from(acc.values())
    .map((e) => ({ ...e, importe: Math.round(e.importe * 100) / 100, cuenta: mapa.get(e.clave) || null }))
    .sort((a, b) => b.importe - a.importe);
}

export async function asignarCuentaProductoCompra(
  companyId: string, clave: string, descripcion: string | null, cuenta: string | null
): Promise<boolean> {
  if (!clave) return false;
  await query(
    `INSERT INTO compra_producto_cuenta (company_id, clave_prod_serv, descripcion, cuenta_codigo, updated_at)
     VALUES ($1,$2,$3,$4,NOW())
     ON CONFLICT (company_id, clave_prod_serv)
       DO UPDATE SET cuenta_codigo = EXCLUDED.cuenta_codigo,
                     descripcion   = COALESCE(EXCLUDED.descripcion, compra_producto_cuenta.descripcion),
                     updated_at    = NOW()`,
    [companyId, clave, recorteDescripcion(descripcion), cuenta ? cuenta.trim().slice(0, 40) || null : null]);
  return true;
}

export async function mapaProductoCuentaCompra(companyId: string): Promise<Map<string, string>> {
  const r = await query<any>(
    `SELECT clave_prod_serv, cuenta_codigo FROM compra_producto_cuenta
      WHERE company_id=$1 AND cuenta_codigo IS NOT NULL`, [companyId]);
  return new Map<string, string>(r.rows.map((x: any) => [x.clave_prod_serv, x.cuenta_codigo]));
}

/**
 * ¿Faltan facturas por clasificar en el mes/año? Son las ClaveProdServ SIN cuenta
 * asignada —de compras (115/601) y de ventas (401)—: si una factura trae una de
 * ellas, su póliza se OMITE (ver polizas.service). Se usa para avisar ANTES de
 * reconstruir el mes, para que nada quede fuera de la balanza sin que nos demos
 * cuenta. NO modifica nada: sólo cuenta y lista.
 */
export async function facturasSinClasificar(companyId: string, anio: number, mes: number) {
  const [compras, ventas] = await Promise.all([
    clavesProdServDeRecibidos(companyId, anio, mes),
    clavesProdServDeEmitidos(companyId, anio, mes),
  ]);
  const resumen = (arr: any[]) => {
    const faltan = arr.filter((p) => !p.cuenta);
    return {
      claves: faltan.length,
      registros: faltan.reduce((a, p) => a + (p.veces || 0), 0),
      importe: Math.round(faltan.reduce((a, p) => a + (p.importe || 0), 0) * 100) / 100,
      items: faltan.slice(0, 50).map((p) => ({
        clave: p.clave, descripcion: p.descripcion, veces: p.veces, importe: p.importe,
      })),
    };
  };
  const c = resumen(compras), v = resumen(ventas);
  return { compras: c, ventas: v, total: c.claves + v.claves };
}
