/**
 * VIGENCIAS DE TODOS LOS CLIENTES, EN UNA SOLA LISTA.
 *
 * Cada empresa tiene dos certificados que caducan y que no se avisan solos:
 *
 *   · la **e.firma** (FIEL), que es con la que se baja el buzón, la opinión de
 *     cumplimiento y los XML del SAT. Vive en `sat_credenciales`;
 *   · el **sello digital** (CSD), que es con el que se timbra. Su vigencia se
 *     **parsea del .cer guardado**, igual que hace el bloqueo de cada empresa
 *     (`vigencias.service`). `companies.csd_valid_to` existe y se llena al
 *     subirlo por Super admin, pero es una copia: si un CSD entró por otra vía
 *     la columna puede estar vacía con el certificado cargado, y entonces esta
 *     lista diría «sin cargar» de un sello que sí está. El certificado es la
 *     única fuente que no puede quedarse atrás.
 *
 * Cuando uno de los dos vence, lo que se rompe no es una pantalla: se para el
 * timbrado de ese cliente, o se queda sin descargas del SAT. Y se entera el
 * cliente antes que nosotros.
 *
 * Dentro de cada empresa ya hay avisos —a 30 y 15 días, y bloqueo a 5—, pero
 * eso sólo lo ve quien entra a ESA empresa. Esta lista es la de arriba: todos
 * los clientes de una vez, **el que caduca antes primero**, para que la llamada
 * se haga con tiempo y no el día que ya no timbra.
 */
import crypto from 'crypto';
import { query } from '../../config/database';

/** Las dos vigencias de una empresa, ya resueltas. */
export interface FilaVigencia {
  companyId: string;
  rfc: string;
  nombre: string;
  activa: boolean;

  /** ISO (AAAA-MM-DD) o null si no hay certificado cargado. */
  efirmaHasta: string | null;
  /** Días que faltan; negativo si ya venció; null si no hay. */
  efirmaDias: number | null;
  efirmaEstado: 'VENCIDA' | 'CRITICA' | 'PROXIMA' | 'VIGENTE' | 'SIN_CARGAR';

  selloHasta: string | null;
  selloDias: number | null;
  selloEstado: 'VENCIDA' | 'CRITICA' | 'PROXIMA' | 'VIGENTE' | 'SIN_CARGAR';

  /** El menor de los dos: por esto se ordena la lista. */
  diasMinimo: number | null;
  /** Cuál de los dos es el que urge. */
  queUrge: 'e.firma' | 'sello' | 'ambos' | null;
}

/* Los mismos cortes que usan los avisos dentro de cada empresa, para que la
 * lista de arriba y el aviso de abajo no digan cosas distintas del mismo
 * certificado: 30 días avisa, 15 insiste, 5 bloquea. */
const CRITICA = 5;
const PROXIMA = 30;

function estado(dias: number | null): FilaVigencia['efirmaEstado'] {
  if (dias === null) return 'SIN_CARGAR';
  if (dias < 0) return 'VENCIDA';
  if (dias <= CRITICA) return 'CRITICA';
  if (dias <= PROXIMA) return 'PROXIMA';
  return 'VIGENTE';
}

/**
 * Días que faltan, contados por FECHA y no por horas.
 *
 * Un certificado que vence hoy vale hoy entero: contar milisegundos haría que a
 * las 00:01 dijera «vence en 0 días» y a las 23:59 también, pero con medio día
 * de diferencia real. La vigencia del SAT es una fecha, así que se compara como
 * fecha: ambos extremos a medianoche, y la resta en días cerrados.
 */
export function diasHasta(hasta: Date | string | null, hoy = new Date()): number | null {
  if (!hasta) return null;
  const d = hasta instanceof Date ? hasta : new Date(String(hasta));
  if (Number.isNaN(d.getTime())) return null;
  const a = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const b = Date.UTC(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
  return Math.round((a - b) / 86400000);
}

/**
 * La vigencia que dice el propio certificado.
 *
 * Es la misma lectura que hace el bloqueo de cada empresa. Si el .cer no se
 * puede parsear —falta, está corrupto, o no es un certificado— devuelve null y
 * se cae al valor de la columna: más vale una fecha de respaldo que ninguna.
 */
export function vigenciaDelCer(b64: any): string | null {
  if (!b64) return null;
  try {
    const cert = new crypto.X509Certificate(Buffer.from(String(b64), 'base64'));
    const d = new Date(cert.validTo);
    if (Number.isNaN(d.getTime())) return null;
    const p = (n: number) => String(n).padStart(2, '0');
    /* La vigencia del certificado es un instante en UTC; se toma su fecha tal
     * cual, sin mover a la zona local, que es lo que haría perder un día. */
    return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
  } catch { return null; }
}

/** AAAA-MM-DD, sin pasar por zona horaria. La pantalla lo pinta DD/MM/AAAA. */
function isoDe(v: Date | string | null): string | null {
  if (!v) return null;
  if (typeof v === 'string') return v.slice(0, 10) || null;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${v.getUTCFullYear()}-${p(v.getUTCMonth() + 1)}-${p(v.getUTCDate())}`;
}

/**
 * La lista completa, ordenada por lo que caduca antes.
 *
 * De la e.firma se toma la credencial **que más tarde vence** de las que no
 * están borradas: si alguien subió la nueva antes de que caducara la vieja, lo
 * que vale es la nueva, y mostrar la vieja haría saltar una alarma falsa.
 */
export async function listarVigencias(opciones: {
  soloActivas?: boolean; hoy?: Date;
} = {}): Promise<FilaVigencia[]> {
  const hoy = opciones.hoy || new Date();

  const filas = (await query<any>(
    `SELECT c.id, c.rfc, c.business_name, c.is_active,
            c.csd_valid_to, c.csd_cer_data,
            (SELECT max(s.vigencia_hasta) FROM sat_credenciales s
              WHERE s.company_id = c.id AND s.estado <> 'BORRADA') AS efirma_hasta
       FROM companies c
      ${opciones.soloActivas ? 'WHERE c.is_active' : ''}
      ORDER BY c.business_name`)).rows;

  const out: FilaVigencia[] = filas.map((r) => {
    const eDias = diasHasta(r.efirma_hasta, hoy);
    const selloHasta = vigenciaDelCer(r.csd_cer_data) || isoDe(r.csd_valid_to);
    const sDias = diasHasta(selloHasta, hoy);

    /* El mínimo de los dos manda, y los nulos no cuentan: una empresa sin
     * e.firma cargada no «caduca en null», simplemente no tiene esa fecha. */
    const presentes = [eDias, sDias].filter((d): d is number => d !== null);
    const diasMinimo = presentes.length ? Math.min(...presentes) : null;

    let queUrge: FilaVigencia['queUrge'] = null;
    if (diasMinimo !== null) {
      const e = eDias === diasMinimo, s = sDias === diasMinimo;
      queUrge = e && s ? 'ambos' : e ? 'e.firma' : 'sello';
    }

    return {
      companyId: r.id, rfc: r.rfc, nombre: r.business_name, activa: !!r.is_active,
      efirmaHasta: isoDe(r.efirma_hasta), efirmaDias: eDias, efirmaEstado: estado(eDias),
      selloHasta, selloDias: sDias, selloEstado: estado(sDias),
      diasMinimo, queUrge,
    };
  });

  /* El orden es lo que hace útil la lista: primero lo que caduca antes, y las
   * que no tienen fecha al final —no urgen, pero tampoco se esconden, porque
   * una empresa sin e.firma es un problema distinto que también hay que ver. */
  /* Una sola clave, no cuatro ramas. Con ramas simétricas —«si a es nulo» y
   * «si b es nulo»— cada una tapa a la otra según por qué lado llame el sort,
   * y entonces una prueba puede pasar con el comparador roto. Sin fecha =
   * infinito: al final, sin caso especial. */
  const clave = (f: FilaVigencia) =>
    f.diasMinimo === null ? Number.POSITIVE_INFINITY : f.diasMinimo;
  out.sort((a, b) => clave(a) - clave(b) || a.nombre.localeCompare(b.nombre));

  return out;
}

/** El resumen de arriba: cuántas urgen, para no tener que contar la tabla. */
export function resumen(filas: FilaVigencia[]) {
  const cuenta = (e: FilaVigencia['efirmaEstado']) =>
    filas.filter((f) => f.efirmaEstado === e || f.selloEstado === e).length;
  return {
    total: filas.length,
    vencidas: cuenta('VENCIDA'),
    criticas: cuenta('CRITICA'),
    proximas: cuenta('PROXIMA'),
    sinCargar: filas.filter((f) => f.efirmaEstado === 'SIN_CARGAR' || f.selloEstado === 'SIN_CARGAR').length,
  };
}
