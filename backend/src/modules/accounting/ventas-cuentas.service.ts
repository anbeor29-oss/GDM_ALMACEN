/**
 * Cuenta de ingreso por producto (ClaveProdServ → 401).
 *
 * La cuenta de venta depende del producto. Aquí se listan las ClaveProdServ que
 * aparecen en las facturas emitidas y se les asigna un 401; con eso la póliza de
 * venta parte cada factura por producto (una línea de abono por 401 distinto).
 */
import { query } from '../../config/database';
import { cfdiYaContabilizado } from './cfdi-contabilizado';

// mes 0 (o fuera de 1..12) = TODO EL AÑO — mismo criterio que listarPolizas.
const iniDeMes = (a: number, m: number) => (m >= 1 && m <= 12) ? `${a}-${String(m).padStart(2, '0')}-01` : `${a}-01-01`;
const finDeMes = (a: number, m: number) => (m >= 1 && m <= 12) ? new Date(a, m, 0).toISOString().slice(0, 10) : `${a}-12-31`;
const attr = (s: string, n: string) => {
  const m = new RegExp(`\\b${n}\\s*=\\s*"([^"]*)"`).exec(s);
  return m ? m[1] : '';
};

/** Un complemento de pago (tipo P): el monto pagado y el IVA trasladado que
 *  traen sus Pago/DoctoRelacionado. Es lo que respeta "el IVA de la factura
 *  original", porque el TrasladoDR lo trae calculado sobre lo pagado. */
export function complementoDeXml(xml: string): { monto: number; iva: number } {
  let monto = 0, iva = 0;
  for (const p of xml.match(/<(?:\w+:)?Pago\b[^>]*>/g) || []) monto += Number(attr(p, 'Monto')) || 0;
  for (const t of xml.match(/<(?:\w+:)?TrasladoDR\b[^>]*>/g) || []) iva += Number(attr(t, 'ImporteDR')) || 0;
  return { monto: Math.round(monto * 100) / 100, iva: Math.round(iva * 100) / 100 };
}

/** Los UUID de las facturas que un complemento de pago (REP) relaciona en
 *  Pago/DoctoRelacionado@IdDocumento. En MAYÚSCULAS y sin repetir. Sirve para
 *  ligar el complemento con la(s) factura(s) original(es): la póliza del REP se
 *  guarda con el UUID DEL COMPLEMENTO, no con el de la factura, así que sin esto
 *  no se puede saber que una factura PPD ya quedó pagada por su complemento. */
export function docsRelacionadosDeXml(xml: string): string[] {
  const out = new Set<string>();
  for (const d of xml.match(/<(?:\w+:)?DoctoRelacionado\b[^>]*>/g) || []) {
    const id = attr(d, 'IdDocumento');
    if (id) out.add(id.toUpperCase());
  }
  return [...out];
}

/** Los conceptos de un CFDI, leídos del XML sin parser completo. `importe` es el
 *  bruto (Concepto@Importe, antes de descuento) y `descuento` el del propio
 *  concepto; el NETO gravado es `importe − descuento`, que es sobre lo que se
 *  calcula el IVA y lo que debe ir a la cuenta de ingreso/gasto. */
export function conceptosDeXml(
  xml: string
): Array<{ clave: string; descripcion: string; importe: number; descuento: number }> {
  const out: Array<{ clave: string; descripcion: string; importe: number; descuento: number }> = [];
  for (const c of xml.match(/<(?:\w+:)?Concepto\b[^>]*>/g) || []) {
    out.push({
      clave: attr(c, 'ClaveProdServ'),
      descripcion: attr(c, 'Descripcion'),
      importe: Number(attr(c, 'Importe')) || 0,
      descuento: Number(attr(c, 'Descuento')) || 0,
    });
  }
  return out;
}

/** Las ClaveProdServ de los emitidos del mes, con su cuenta asignada. */
export async function clavesProdServDeEmitidos(companyId: string, anio: number, mes: number) {
  // Sólo las que AÚN no tienen póliza (por ninguna vía): una venta ya contabilizada
  // en el respaldo no es «producto sin clasificar» (documento §2.6).
  const r = await query<any>(
    `SELECT c.xml FROM cfdi_recibidos c
      WHERE c.company_id=$1 AND c.direccion='emitidos' AND c.tipo_comprobante='I'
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
    `SELECT clave_prod_serv, cuenta_codigo FROM venta_producto_cuenta WHERE company_id=$1`, [companyId]);
  const mapa = new Map<string, string>(asig.rows.map((x: any) => [x.clave_prod_serv, x.cuenta_codigo]));

  return Array.from(acc.values())
    .map((e) => ({ ...e, importe: Math.round(e.importe * 100) / 100, cuenta: mapa.get(e.clave) || null }))
    .sort((a, b) => b.importe - a.importe);
}

export async function asignarCuentaProducto(
  companyId: string, clave: string, descripcion: string | null, cuenta: string | null
): Promise<boolean> {
  if (!clave) return false;
  await query(
    `INSERT INTO venta_producto_cuenta (company_id, clave_prod_serv, descripcion, cuenta_codigo, updated_at)
     VALUES ($1,$2,$3,$4,NOW())
     ON CONFLICT (company_id, clave_prod_serv)
       DO UPDATE SET cuenta_codigo = EXCLUDED.cuenta_codigo,
                     descripcion   = COALESCE(EXCLUDED.descripcion, venta_producto_cuenta.descripcion),
                     updated_at    = NOW()`,
    [companyId, clave, recorteDescripcion(descripcion), cuenta ? cuenta.trim().slice(0, 40) || null : null]);
  return true;
}

/**
 * La descripción se guarda RECORTADA a lo que aguanta la columna (300).
 *
 * El `Descripcion` de un concepto del CFDI admite hasta 1,000 caracteres, y hay
 * facturas —obra pública, equipo con número de serie, pólizas de garantía— que
 * los usan. Sin este recorte, Postgres rechazaba el renglón entero con
 * «value too long for type character varying(300)» y el producto se volvía
 * IMPOSIBLE de asignar: la pantalla no decía nada y el botón parecía muerto.
 *
 * Recortar es correcto, no un parche: esta columna es una ETIQUETA de referencia
 * para que el humano reconozca la ClaveProdServ en la pantalla. Lo que manda para
 * contabilizar es la clave, y el texto completo sigue en el XML, que es la fuente
 * de verdad.
 */
export function recorteDescripcion(d: string | null | undefined): string | null {
  const s = (d || '').trim();
  return s ? s.slice(0, 300) : null;
}

/** Mapa ClaveProdServ → cuenta 401 (sólo las asignadas), para la generación. */
export async function mapaProductoCuenta(companyId: string): Promise<Map<string, string>> {
  const r = await query<any>(
    `SELECT clave_prod_serv, cuenta_codigo FROM venta_producto_cuenta
      WHERE company_id=$1 AND cuenta_codigo IS NOT NULL`, [companyId]);
  return new Map<string, string>(r.rows.map((x: any) => [x.clave_prod_serv, x.cuenta_codigo]));
}

/**
 * Base para SUGERIR la cuenta de un producto nuevo: el motor propone, el usuario
 * confirma. Devuelve las claves YA asignadas (para casar por prefijo de la
 * ClaveProdServ — misma familia del SAT, misma cuenta) y la cuenta DOMINANTE (la
 * más usada) como respaldo. El match por prefijo lo hace el frontend, que ya tiene
 * la lista de productos del mes.
 */
export async function sugerenciasCuenta(companyId: string, direccion: 'ventas' | 'compras') {
  const tabla = direccion === 'compras' ? 'compra_producto_cuenta' : 'venta_producto_cuenta';
  const r = await query<any>(
    `SELECT clave_prod_serv AS clave, cuenta_codigo AS cuenta
       FROM ${tabla}
      WHERE company_id=$1 AND cuenta_codigo IS NOT NULL AND cuenta_codigo <> ''`, [companyId]);
  const asignadas: Array<{ clave: string; cuenta: string }> = r.rows;
  const cuenta = new Map<string, number>();
  for (const a of asignadas) cuenta.set(a.cuenta, (cuenta.get(a.cuenta) || 0) + 1);
  let dominante: string | null = null, max = 0;
  for (const [c, n] of cuenta) if (n > max) { max = n; dominante = c; }
  return { asignadas, dominante };
}
