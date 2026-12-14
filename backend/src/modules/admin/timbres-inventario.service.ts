/**
 * INVENTARIO DE TIMBRES — la bodega, vista desde el super admin.
 *
 * NEXO le compra timbres al PAC por paquetes y los va gastando cada vez que
 * alguien emite un CFDI. Si se acaban, TODO EL SISTEMA deja de timbrar: no es
 * un aviso cosmético, es la línea de producción parada para todos los clientes
 * a la vez. Esta pantalla existe para que eso nunca pase por descuido.
 *
 * Son CUATRO números distintos y conviene no confundirlos:
 *
 *   1. LO QUE QUEDA EN EL PAC. Lo dice el PAC, no NEXO. Es la verdad sobre
 *      cuántos se pueden emitir hoy.
 *   2. LO CONSUMIDO. Lo que NEXO ha gastado, contado de sus propios registros.
 *      Sirve para el RITMO (cuántos por mes), que es lo que permite estimar
 *      cuándo se acaban.
 *   3. LO COMPROMETIDO. Timbres que clientes de prepago YA PAGARON y todavía no
 *      usan. Es una DEUDA: esos timbres tienen que existir en el PAC cuando los
 *      pidan. Si lo comprometido supera lo disponible, ya hay faltante aunque
 *      el saldo se vea sano.
 *   4. LO FACTURABLE. Lo que se le cobra a los clientes (`stamp_usage`), que no
 *      es lo mismo que lo consumido: hay empresas exentas y de prueba que
 *      gastan timbres reales sin generar cobro. Ese hueco se ve aquí.
 *
 * DE DÓNDE SE CUENTA LO CONSUMIDO. De dos lados, porque van por caminos
 * distintos:
 *   · `pac_stamps`     — facturas y notas de crédito (timbrado por JSON).
 *   · `nomina_recibos` — recibos de nómina (timbrado por XML, que NO deja
 *                        renglón en `pac_stamps`).
 * Contar sólo el primero subestima el gasto en cualquier empresa con nómina, y
 * subestimar aquí significa quedarse sin timbres antes de lo previsto.
 */
import { query } from '../../config/database';
import * as pacService from '../pac/pac.service';
import logger from '../../middleware/logger';

export interface SaldoPac {
  proveedor: string;
  /** -1 cuando el PAC no contestó. `null` si el plan es ilimitado. */
  disponibles: number | null;
  consumidos: number | null;
  ilimitado: boolean;
  /** false cuando no se pudo preguntar: la pantalla NO debe inventar un saldo. */
  hayDato: boolean;
  error?: string;
}

export interface InventarioTimbres {
  pac: SaldoPac;
  consumo: {
    total: number;
    facturas: number;
    nomina: number;
    esteMes: number;
    mesPasado: number;
    /** Promedio de los últimos 3 meses COMPLETOS (el actual va a medias). */
    promedioMensual: number;
    porMes: Array<{ mes: string; facturas: number; nomina: number; total: number }>;
  };
  comprometidos: { empresas: number; timbres: number };
  facturable: { total: number; esteMes: number; sinCobro: number };
  /** Null cuando no hay saldo del PAC o no hay ritmo para proyectar. */
  proyeccion: null | { mesesRestantes: number; seAcabaAprox: string; nivel: 'OK' | 'PRONTO' | 'URGENTE' };
}

/** Primer día del mes, n meses atrás. Sin pasar por UTC: una fecha de
 *  calendario no es un instante (ver ERRORES #127). */
function mesISO(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
function mesHace(n: number): string {
  const h = new Date();
  return mesISO(new Date(h.getFullYear(), h.getMonth() - n, 1));
}

/**
 * Le pregunta al PAC cuántos timbres quedan. Siempre en PRODUCCIÓN: el saldo de
 * pruebas no cuesta dinero y no es el que hay que vigilar.
 *
 * Si el PAC no contesta se devuelve `hayDato: false` en vez de un cero. Un cero
 * inventado haría creer que no quedan timbres y dispararía una compra que no
 * hace falta; y al revés, un número viejo tranquilizaría sin razón.
 */
export async function saldoDelPac(): Promise<SaldoPac> {
  try {
    const st = await pacService.getAccountStatusDirecto('production');
    const sinDato = st.timbres_disponibles === -1;
    const ilimitado = st.timbres_disponibles === Infinity;
    return {
      proveedor: st.provider,
      disponibles: ilimitado ? null : (sinDato ? null : st.timbres_disponibles),
      consumidos: st.timbres_consumidos === -1 ? null : st.timbres_consumidos,
      ilimitado,
      hayDato: !sinDato,
      error: sinDato ? 'El PAC no contestó. El saldo que ves es el de NEXO, no el suyo.' : undefined,
    };
  } catch (e) {
    logger.error(`[timbres] no se pudo leer el saldo del PAC: ${(e as Error).message}`);
    return {
      proveedor: 'desconocido', disponibles: null, consumidos: null,
      ilimitado: false, hayDato: false,
      error: 'No se pudo preguntar al PAC. Revisa las credenciales del proveedor.',
    };
  }
}

export async function inventario(): Promise<InventarioTimbres> {
  const mesActual = mesISO(new Date());

  /* Consumo por mes, de las DOS fuentes, en una sola pasada. */
  const porMesQ = await query<any>(
    `WITH gastados AS (
       SELECT to_char(fecha_timbrado, 'YYYY-MM') AS mes, 'FACTURA' AS clase
         FROM pac_stamps WHERE fecha_timbrado IS NOT NULL
       UNION ALL
       SELECT to_char(timbrado_at, 'YYYY-MM') AS mes, 'NOMINA' AS clase
         FROM nomina_recibos WHERE uuid IS NOT NULL AND timbrado_at IS NOT NULL
     )
     SELECT mes,
            COUNT(*) FILTER (WHERE clase = 'FACTURA')::int AS facturas,
            COUNT(*) FILTER (WHERE clase = 'NOMINA')::int  AS nomina,
            COUNT(*)::int                                  AS total
       FROM gastados
      WHERE mes >= $1
      GROUP BY mes
      ORDER BY mes DESC`,
    [mesHace(13)]
  );
  const porMes = porMesQ.rows.map((r) => ({
    mes: r.mes, facturas: Number(r.facturas), nomina: Number(r.nomina), total: Number(r.total),
  }));

  const totalesQ = await query<any>(
    `SELECT (SELECT COUNT(*) FROM pac_stamps WHERE fecha_timbrado IS NOT NULL)::int AS facturas,
            (SELECT COUNT(*) FROM nomina_recibos
              WHERE uuid IS NOT NULL AND timbrado_at IS NOT NULL)::int             AS nomina`
  );
  const facturas = Number(totalesQ.rows[0]?.facturas || 0);
  const nomina = Number(totalesQ.rows[0]?.nomina || 0);

  const delMes = (m: string) => porMes.find((p) => p.mes === m)?.total || 0;
  const esteMes = delMes(mesActual);
  const mesPasado = delMes(mesHace(1));

  /* RITMO: los 3 meses COMPLETOS anteriores. El mes en curso va a la mitad y
   * meterlo bajaría el promedio justo cuando más importa acertar. Se promedia
   * sobre los meses que de verdad existen, no sobre 3 fijos: una instalación
   * nueva daría un ritmo falsamente bajo. */
  const completos = [1, 2, 3].map((n) => ({ mes: mesHace(n), t: delMes(mesHace(n)) }))
    .filter((x) => porMes.some((p) => p.mes === x.mes));
  const promedioMensual = completos.length
    ? Math.round(completos.reduce((a, x) => a + x.t, 0) / completos.length)
    : 0;

  /* COMPROMETIDO: prepago pagado y no usado. */
  const compQ = await query<any>(
    `SELECT COUNT(*) FILTER (WHERE balance > 0)::int AS empresas,
            COALESCE(SUM(GREATEST(balance, 0)), 0)::int AS timbres
       FROM prepaid_stamp_balance`
  );

  /* FACTURABLE: lo que sí genera cobro. La diferencia contra lo consumido es lo
   * que NEXO absorbe (exentas, pruebas, cortesías). */
  const factQ = await query<any>(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE to_char(stamped_at, 'YYYY-MM') = $1)::int AS este_mes
       FROM stamp_usage`,
    [mesActual]
  );
  const factTotal = Number(factQ.rows[0]?.total || 0);

  const pac = await saldoDelPac();

  /* PROYECCIÓN. Sólo si hay saldo real y hay ritmo; si falta cualquiera de los
   * dos NO se inventa una fecha. Se descuenta lo comprometido: esos timbres ya
   * tienen dueño y no son stock disponible. */
  let proyeccion: InventarioTimbres['proyeccion'] = null;
  if (pac.hayDato && !pac.ilimitado && pac.disponibles !== null && promedioMensual > 0) {
    const libres = Math.max(0, pac.disponibles - Number(compQ.rows[0]?.timbres || 0));
    const meses = libres / promedioMensual;
    const fin = new Date();
    fin.setMonth(fin.getMonth() + Math.floor(meses));
    proyeccion = {
      mesesRestantes: Math.round(meses * 10) / 10,
      seAcabaAprox: mesISO(fin),
      nivel: meses < 1 ? 'URGENTE' : meses < 2.5 ? 'PRONTO' : 'OK',
    };
  }

  return {
    pac,
    consumo: {
      total: facturas + nomina, facturas, nomina,
      esteMes, mesPasado, promedioMensual, porMes,
    },
    comprometidos: {
      empresas: Number(compQ.rows[0]?.empresas || 0),
      timbres: Number(compQ.rows[0]?.timbres || 0),
    },
    facturable: {
      total: factTotal,
      esteMes: Number(factQ.rows[0]?.este_mes || 0),
      sinCobro: Math.max(0, facturas + nomina - factTotal),
    },
    proyeccion,
  };
}

/** Quién gastó más este mes. Para saber a quién preguntarle cuando el consumo
 *  se dispara, no para cobrar (de eso se encarga Facturación mensual). */
export async function consumoPorEmpresa(mes?: string): Promise<any[]> {
  const m = mes || mesISO(new Date());
  const r = await query<any>(
    `WITH gastados AS (
       SELECT company_id FROM pac_stamps
        WHERE fecha_timbrado IS NOT NULL AND to_char(fecha_timbrado, 'YYYY-MM') = $1
       UNION ALL
       SELECT company_id FROM nomina_recibos
        WHERE uuid IS NOT NULL AND timbrado_at IS NOT NULL
          AND to_char(timbrado_at, 'YYYY-MM') = $1
     )
     SELECT c.id, c.rfc, c.business_name, COUNT(*)::int AS timbres,
            COALESCE(pb.balance, 0)::int AS prepago
       FROM gastados g
       JOIN companies c ON c.id = g.company_id
       LEFT JOIN prepaid_stamp_balance pb ON pb.company_id = c.id
      GROUP BY c.id, c.rfc, c.business_name, pb.balance
      ORDER BY COUNT(*) DESC
      LIMIT 50`,
    [m]
  );
  return r.rows;
}
