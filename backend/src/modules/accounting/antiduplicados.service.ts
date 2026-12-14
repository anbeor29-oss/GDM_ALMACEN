/**
 * MOTOR ANTIDUPLICADOS — una operación económica se contabiliza UNA vez.
 *
 * ── EL PRINCIPIO ───────────────────────────────────────────────────────────
 * Una factura puede tener VARIOS asientos legítimos: la venta, el cobro, la
 * nota de crédito que la corrige, su cancelación. Lo que no puede repetirse es
 * el MISMO EVENTO sobre el MISMO documento.
 *
 * Por eso la llave no es el UUID: es EVENTO + UUID. Comparar sólo el UUID
 * estorbaría la contabilidad correcta de un PPD —donde la factura y cada uno de
 * sus pagos son asientos distintos del mismo comprobante— y es justo el error
 * que hay que evitar al querer evitar duplicados.
 *
 * ── LOS TRES NIVELES ───────────────────────────────────────────────────────
 *   NIVEL 1 · EXACTO. Mismo evento y mismo UUID, o el comprobante ya está
 *             contabilizado por cualquiera de las tres vías conocidas.
 *             → SE BLOQUEA. No hay lectura legítima de esto.
 *
 *   NIVEL 2 · DATOS FISCALES. Sin UUID (o con uno que no empata), coinciden
 *             emisor, receptor, serie, folio, fecha y total.
 *             → SE AVISA. Casi siempre es el mismo documento entrando por otra
 *               puerta, pero no se bloquea: un folio repetido por el proveedor
 *               existe, y bloquear sin UUID sería decidir con menos información
 *               de la que tiene quien captura.
 *
 *   NIVEL 3 · ECONÓMICO. Mismo día, mismo importe, mismo tercero.
 *             → SE AVISA. Aquí hay coincidencias legítimas de sobra —dos
 *               pagos iguales al mismo proveedor el mismo día es normal—, así
 *               que bloquear sería estorbar la operación real.
 *
 * La regla de la casa: SE BLOQUEA SÓLO LO QUE ES SEGURO. Un falso bloqueo
 * detiene la contabilidad de alguien que tiene razón; un falso aviso sólo pide
 * una mirada. Por eso los niveles 2 y 3 nunca bloquean solos.
 *
 * ── QUÉ GARANTIZA QUÉ ──────────────────────────────────────────────────────
 * La garantía DURA contra el duplicado —incluso con dos usuarios guardando a la
 * vez— no la da este archivo: la da el índice `ux_journal_origen_uuid`
 * UNIQUE (company_id, origen_uuid) en la base. Este motor hace dos cosas que el
 * índice no puede: avisar ANTES de intentar, con una explicación en lugar de un
 * error de Postgres, y ver los niveles 2 y 3, que el índice no alcanza.
 *
 * Ninguno de los dos sustituye al otro y el orden importa: primero se revisa,
 * después se intenta, y si la base rechaza igual —porque alguien se adelantó
 * por milisegundos— ese rechazo también se traduce a un mensaje entendible.
 *
 * ── LO QUE NO HACE ─────────────────────────────────────────────────────────
 * No borra, no fusiona, no cancela y no toca pólizas históricas. Un duplicado
 * ya asentado se revisa y se reversa a mano. La contabilidad no se reescribe
 * hacia atrás.
 */
import { query } from '../../config/database';
import type { PoolClient } from 'pg';
import logger from '../../middleware/logger';

/* ═══════════════════ El evento contable ═══════════════════ */

/**
 * El tipo de asiento. No es el tipo de comprobante: un mismo CFDI genera
 * eventos distintos (la venta y su cobro), y dos comprobantes distintos pueden
 * generar el mismo evento.
 */
export type EventoContable =
  | 'VENTA' | 'COMPRA' | 'COBRO' | 'PAGO'
  | 'NOTA_CREDITO' | 'DEPRECIACION' | 'NOMINA' | 'MANUAL' | 'OTRO';

/**
 * Los prefijos que YA usa el motor en `origen_uuid` para separar eventos del
 * mismo comprobante. Esta tabla no inventa convención: la recoge, para que la
 * llave de idempotencia se arme en UN solo lugar.
 *
 * VENTA y COMPRA no llevan prefijo por historia: su `origen_uuid` es el UUID
 * pelón. Cambiarlo ahora invalidaría la idempotencia de todo lo ya asentado
 * —cada póliza existente dejaría de reconocerse y se regeneraría duplicada—,
 * que es exactamente el daño que este motor existe para impedir.
 */
const PREFIJO: Partial<Record<EventoContable, string>> = {
  COBRO: 'COBROPUE:', PAGO: 'PAGOPUE:', NOTA_CREDITO: 'NC:',
};

/**
 * NO TODO SE LLAVEA POR UUID. Dos eventos se identifican por PERIODO, no por
 * comprobante, y cada uno trae ya su propia llave y su propia guardia:
 *
 *   DEPRECIACIÓN  `DEPRE-AAAA-MM`      (activos-fijos.service)
 *   NÓMINA        `NOMINA-PERIODO:<id>` (nomina-poliza.service)
 *
 * Por eso no están arriba: `llaveEvento('DEPRECIACION', uuid)` no tendría
 * sentido —no hay UUID que valga— y fabricar un prefijo inventado haría que la
 * llave NUNCA empatara con la real, dejando la revisión ciega justo donde
 * parecería estar mirando. Se reconocen al leer (`eventoDeLlave`), que es para
 * lo que sirven aquí: explicar una póliza que ya existe.
 *
 * La nómina TIMBRADA sí usa el UUID del recibo como llave; ésa cae en el
 * camino normal, sin prefijo.
 */
const PREFIJO_LECTURA: Array<[string, EventoContable]> = [
  ['COBROPUE:', 'COBRO'], ['PAGOPUE:', 'PAGO'], ['NC:', 'NOTA_CREDITO'],
  ['DEPRE-', 'DEPRECIACION'], ['NOMINA-PERIODO:', 'NOMINA'],
  ['CTLK:', 'OTRO'], ['CPQ:', 'OTRO'],
];

/** La llave de idempotencia de un evento sobre un comprobante. */
export function llaveEvento(evento: EventoContable, uuid?: string | null): string | null {
  const u = String(uuid || '').trim().toUpperCase();
  if (!u) return null;
  return `${PREFIJO[evento] || ''}${u}`;
}

/** El evento que representa una `origen_uuid` ya guardada (para explicarla). */
export function eventoDeLlave(origenUuid?: string | null): EventoContable {
  const s = String(origenUuid || '').toUpperCase();
  for (const [p, ev] of PREFIJO_LECTURA) {
    if (s.startsWith(p.toUpperCase())) return ev;
  }
  /* Sin prefijo y con algo escrito: es el UUID pelón, o sea el asiento del
   * documento. No se puede decir si fue venta o compra con sólo la llave
   * —la empresa es emisora en una y receptora en la otra—, así que se
   * devuelve OTRO en vez de adivinar. */
  return s ? 'OTRO' : 'MANUAL';
}

/* ═══════════════════ Lo que se revisa y lo que se contesta ═══════════════════ */

export interface Candidato {
  evento: EventoContable;
  /** UUID fiscal del comprobante, cuando lo hay. */
  uuid?: string | null;
  /** La llave que irá a `journal_entries.origen_uuid`. Si no se da, se arma. */
  origenUuid?: string | null;
  fecha: string;
  total?: number | null;
  rfcEmisor?: string | null;
  rfcReceptor?: string | null;
  serie?: string | null;
  folio?: string | null;
  moneda?: string | null;
  tipoComprobante?: string | null;
  /** De dónde viene el intento: CFDI, MANUAL, CONTPAQI, CTLK, BANCO… */
  origen?: string | null;
}

export interface PolizaEmpatada {
  id: string;
  tipo: string;
  folio: number;
  fecha: string;
  concepto: string | null;
  origen: string | null;
  origen_uuid: string | null;
  evento: EventoContable;
}

export interface Hallazgo {
  nivel: 1 | 2 | 3;
  /** Sólo el nivel 1 bloquea. Los otros piden revisión. */
  bloquea: boolean;
  /** Qué empató, en una línea que se pueda enseñar tal cual. */
  motivo: string;
  /** Cómo se detectó, para la bitácora y la pantalla. */
  comoEmpato: string;
  poliza: PolizaEmpatada | null;
}

export interface Resultado {
  duplicado: boolean;
  bloquea: boolean;
  hallazgos: Hallazgo[];
}

const SIN_DUPLICADO: Resultado = { duplicado: false, bloquea: false, hallazgos: [] };

/* Público en general: repetir importe y folio es normal (muchas facturas
 * iguales el mismo día), así que los niveles 2 y 3 no aplican a estos RFC.
 * Aplicarlos convertiría un mostrador en una pantalla de alertas. */
const RFC_GENERICO = new Set(['XAXX010101000', 'XEXX010101000']);

const norm = (s?: string | null) => String(s || '').trim().toUpperCase();
const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

function aPoliza(r: any): PolizaEmpatada {
  return {
    id: r.id, tipo: r.tipo, folio: Number(r.folio),
    fecha: typeof r.fecha === 'string' ? r.fecha.slice(0, 10)
                                       : new Date(r.fecha).toISOString().slice(0, 10),
    concepto: r.concepto || null, origen: r.origen || null,
    origen_uuid: r.origen_uuid || null, evento: eventoDeLlave(r.origen_uuid),
  };
}

const COLS = 'e.id, e.tipo, e.folio, e.fecha, e.concepto, e.origen, e.origen_uuid';

/* ═══════════════════ NIVEL 1 — exacto ═══════════════════ */

/**
 * Mismo evento, mismo comprobante. Dos formas de verlo:
 *
 *   a) Ya hay una póliza con esta misma llave de idempotencia.
 *   b) Es un asiento del DOCUMENTO (venta o compra) y el comprobante ya está
 *      contabilizado por cualquiera de las tres vías. Esta segunda alcanza los
 *      respaldos importados, que ligan el CFDI SIN usar `origen_uuid`: un
 *      respaldo de Contalink pone `CTLK:<hash>` ahí y el UUID en otra tabla.
 *      Sin (b), reimportar un respaldo duplicaría todo el ejercicio.
 */
async function nivel1(companyId: string, c: Candidato, ej: Ejecutor): Promise<Hallazgo | null> {
  const llave = c.origenUuid || llaveEvento(c.evento, c.uuid);
  if (llave) {
    const r = await ej<any>(
      `SELECT ${COLS} FROM journal_entries e
        WHERE e.company_id=$1 AND e.origen_uuid=$2 LIMIT 1`,
      [companyId, llave]);
    if (r.rows[0]) {
      return {
        nivel: 1, bloquea: true,
        motivo: `Esta operación ya está contabilizada en la póliza ${r.rows[0].tipo} ${r.rows[0].folio}.`,
        comoEmpato: 'Mismo evento y mismo UUID',
        poliza: aPoliza(r.rows[0]),
      };
    }
  }

  /* (b) sólo para el asiento del documento. Un COBRO no se bloquea porque la
   * factura esté contabilizada: justamente es otro evento de ella. */
  const esDocumento = c.evento === 'VENTA' || c.evento === 'COMPRA' || c.evento === 'NOTA_CREDITO';
  if (esDocumento && c.uuid) {
    const u = norm(c.uuid);
    const r = await ej<any>(
      `SELECT ${COLS} FROM journal_entries e
        WHERE e.company_id=$1
          AND ( UPPER(e.origen_uuid)=$2
                OR EXISTS (SELECT 1 FROM journal_lines jl
                            WHERE jl.entry_id=e.id AND UPPER(jl.uuid_cfdi)=$2
                              AND e.origen <> 'BANCO')
                OR EXISTS (SELECT 1 FROM journal_entry_cfdi jec
                            WHERE jec.entry_id=e.id AND UPPER(jec.uuid)=$2) )
        LIMIT 1`,
      [companyId, u]);
    if (r.rows[0]) {
      return {
        nivel: 1, bloquea: true,
        motivo: `Este comprobante ya está contabilizado en la póliza ${r.rows[0].tipo} ${r.rows[0].folio}.`,
        comoEmpato: 'El UUID ya está ligado a una póliza',
        poliza: aPoliza(r.rows[0]),
      };
    }
  }
  return null;
}

/* ═══════════════════ NIVEL 2 — datos fiscales ═══════════════════ */

/**
 * Sin UUID que empate, el documento se reconoce por lo que lo identifica ante
 * el SAT: emisor, receptor, serie, folio, fecha y total. Es el caso de los
 * respaldos viejos y de la captura a mano, donde el UUID no se registró.
 *
 * Hacen falta las DOS puntas (emisor y receptor) y un folio: con menos, esto
 * degenera en el nivel 3 y avisaría de más.
 */
async function nivel2(companyId: string, c: Candidato, ej: Ejecutor): Promise<Hallazgo | null> {
  const emisor = norm(c.rfcEmisor), receptor = norm(c.rfcReceptor), folio = norm(c.folio);
  if (!emisor || !receptor || !folio) return null;
  if (RFC_GENERICO.has(emisor) || RFC_GENERICO.has(receptor)) return null;

  /* El tercero de la póliza es el OTRO: en una venta, el cliente (receptor);
   * en una compra, el proveedor (emisor). Se buscan los dos y gana el que
   * empate, porque el candidato no siempre dice de qué lado está. */
  const r = await ej<any>(
    `SELECT ${COLS}
       FROM journal_entries e
       JOIN journal_entry_cfdi jec ON jec.entry_id = e.id
      WHERE e.company_id=$1
        AND UPPER(COALESCE(jec.rfc,'')) IN ($2,$3)
        AND e.fecha = $4::date
        AND UPPER(COALESCE(jec.documento,'')) LIKE $5
      LIMIT 1`,
    [companyId, emisor, receptor, c.fecha, `%${folio}%`]);
  if (!r.rows[0]) return null;

  return {
    nivel: 2, bloquea: false,
    motivo: `Hay una póliza del mismo día con el mismo folio y tercero (${r.rows[0].tipo} ${r.rows[0].folio}). ` +
            'Revísala antes de continuar: puede ser el mismo documento entrando por otra vía.',
    comoEmpato: 'Mismos datos fiscales (tercero, folio y fecha) sin UUID que los ligue',
    poliza: aPoliza(r.rows[0]),
  };
}

/* ═══════════════════ NIVEL 3 — económico ═══════════════════ */

/**
 * Mismo día, mismo importe, mismo tercero. Es la red para lo que no trae UUID
 * ni folio: respaldos antiguos, movimientos de banco, capturas sueltas.
 *
 * AVISA Y NUNCA BLOQUEA, y la razón es de contabilidad, no técnica: dos pagos
 * iguales al mismo proveedor el mismo día son una operación perfectamente
 * normal. Bloquearlos sería impedir la contabilidad correcta para evitar una
 * incorrecta, y eso siempre sale peor.
 */
async function nivel3(companyId: string, c: Candidato, ej: Ejecutor): Promise<Hallazgo | null> {
  const total = round2(Number(c.total || 0));
  if (!total) return null;
  const terceros = [norm(c.rfcEmisor), norm(c.rfcReceptor)].filter((r) => r && !RFC_GENERICO.has(r));
  if (!terceros.length) return null;

  const r = await ej<any>(
    `SELECT ${COLS}
       FROM journal_entries e
       JOIN journal_lines l ON l.entry_id = e.id
      WHERE e.company_id=$1
        AND e.fecha = $2::date
        AND UPPER(COALESCE(l.party_rfc,'')) = ANY($3::text[])
        AND $4::numeric IN (l.cargo, l.abono)
      LIMIT 1`,
    [companyId, c.fecha, terceros, total]);
  if (!r.rows[0]) return null;

  return {
    nivel: 3, bloquea: false,
    motivo: `Ya hay una póliza del ${c.fecha} con el mismo importe y el mismo tercero ` +
            `(${r.rows[0].tipo} ${r.rows[0].folio}). Puede ser legítimo —dos operaciones iguales el ` +
            'mismo día pasan— pero conviene mirarlo.',
    comoEmpato: 'Coincidencia económica: misma fecha, mismo importe y mismo tercero',
    poliza: aPoliza(r.rows[0]),
  };
}

/* ═══════════════════ La revisión ═══════════════════ */

type Ejecutor = <T = any>(sql: string, params?: any[]) => Promise<{ rows: T[]; rowCount?: number | null }>;

/**
 * Revisa un candidato contra los tres niveles.
 *
 * Si el nivel 1 empata se devuelve SOLO ése: ya es concluyente y seguir
 * buscando coincidencias débiles sobre algo que de todos modos se bloquea
 * llenaría la pantalla de ruido sin cambiar la decisión.
 *
 * `client` permite revisar DENTRO de la transacción que va a insertar, para
 * que la revisión vea lo que esa misma transacción ya escribió.
 */
export async function revisar(
  companyId: string, c: Candidato, client?: PoolClient,
): Promise<Resultado> {
  const ej: Ejecutor = client
    ? ((sql, params) => client.query(sql, params) as any)
    : ((sql, params) => query(sql, params) as any);

  const uno = await nivel1(companyId, c, ej);
  if (uno) return { duplicado: true, bloquea: true, hallazgos: [uno] };

  const hallazgos: Hallazgo[] = [];
  const dos = await nivel2(companyId, c, ej);
  if (dos) hallazgos.push(dos);
  const tres = await nivel3(companyId, c, ej);
  /* Si el 2 ya señaló la MISMA póliza, el 3 no agrega nada. */
  if (tres && !hallazgos.some((h) => h.poliza?.id === tres.poliza?.id)) hallazgos.push(tres);

  return { duplicado: hallazgos.length > 0, bloquea: false, hallazgos };
}

/* ═══════════════════ La bitácora ═══════════════════ */

export interface QuienIntenta { userId?: string | null; email?: string | null }

/**
 * Deja constancia del intento. Nunca revienta hacia afuera: si la bitácora
 * falla, la contabilidad tiene que seguir funcionando. Un log que tumba la
 * operación que vigila es peor que no tener log.
 */
export async function registrar(
  companyId: string, c: Candidato, h: Hallazgo, quien: QuienIntenta = {},
): Promise<void> {
  try {
    await query(
      `INSERT INTO poliza_duplicados_log
         (company_id, evento, uuid_cfdi, origen_uuid, fecha, total,
          rfc_emisor, rfc_receptor, serie, folio,
          nivel, bloqueado, motivo,
          poliza_id, poliza_folio, poliza_tipo, poliza_fecha,
          origen, user_id, user_email)
       VALUES ($1,$2,$3,$4,$5::date,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::date,$18,$19,$20)`,
      [companyId, c.evento, c.uuid ? norm(c.uuid).slice(0, 40) : null,
       (c.origenUuid || llaveEvento(c.evento, c.uuid) || '').slice(0, 80) || null,
       c.fecha || null, c.total ?? null,
       c.rfcEmisor ? norm(c.rfcEmisor).slice(0, 13) : null,
       c.rfcReceptor ? norm(c.rfcReceptor).slice(0, 13) : null,
       c.serie ? String(c.serie).slice(0, 25) : null,
       c.folio ? String(c.folio).slice(0, 40) : null,
       h.nivel, h.bloquea, `${h.comoEmpato}. ${h.motivo}`,
       h.poliza?.id || null, h.poliza?.folio ?? null, h.poliza?.tipo || null,
       h.poliza?.fecha || null,
       c.origen || null, quien.userId || null,
       quien.email ? String(quien.email).slice(0, 160) : null]
    );
  } catch (e) {
    logger.warn(`[antiduplicados] no se pudo registrar el intento: ${(e as Error).message}`);
  }
}

/** Revisa y, si hay algo, lo deja anotado. Es la forma que usan los módulos. */
export async function revisarYRegistrar(
  companyId: string, c: Candidato, quien: QuienIntenta = {}, client?: PoolClient,
): Promise<Resultado> {
  const r = await revisar(companyId, c, client);
  for (const h of r.hallazgos) await registrar(companyId, c, h, quien);
  return r;
}

/* ═══════════════════ El registro central ═══════════════════ */

/**
 * Qué está contabilizado y con qué póliza. Es la consulta que cualquier módulo
 * puede hacer antes de generar, y la que contesta «¿y esta factura, dónde
 * quedó?» sin tener que saberse las tres vías de memoria.
 */
export async function registroDeContabilizados(
  companyId: string, filtros: { desde?: string; hasta?: string; uuid?: string; rfc?: string; limite?: number } = {},
) {
  const w: string[] = ['e.company_id = $1'];
  const p: any[] = [companyId];
  if (filtros.uuid) { p.push(norm(filtros.uuid)); w.push(`(UPPER(e.origen_uuid) LIKE '%'||$${p.length}||'%' OR UPPER(jec.uuid)=$${p.length})`); }
  if (filtros.desde) { p.push(filtros.desde); w.push(`e.fecha >= $${p.length}::date`); }
  if (filtros.hasta) { p.push(filtros.hasta); w.push(`e.fecha <= $${p.length}::date`); }
  if (filtros.rfc) { p.push(norm(filtros.rfc)); w.push(`UPPER(COALESCE(jec.rfc,'')) = $${p.length}`); }
  p.push(Math.min(2000, Math.max(1, filtros.limite || 500)));

  const r = await query<any>(
    `SELECT e.id AS poliza_id, e.tipo, e.folio, e.fecha, e.concepto, e.origen, e.origen_uuid,
            jec.uuid AS uuid_cfdi, jec.rfc, jec.tipo_comprobante, jec.documento,
            e.estado,
            (SELECT COALESCE(SUM(l.cargo),0) FROM journal_lines l WHERE l.entry_id=e.id) AS importe
       FROM journal_entries e
       LEFT JOIN journal_entry_cfdi jec ON jec.entry_id = e.id
      WHERE ${w.join(' AND ')}
      ORDER BY e.fecha DESC, e.folio DESC
      LIMIT $${p.length}`,
    p);
  return r.rows.map((x) => ({ ...x, evento: eventoDeLlave(x.origen_uuid) }));
}

/** La bitácora de intentos, lo más reciente arriba. */
export async function bitacora(
  companyId: string, filtros: { desde?: string; hasta?: string; soloBloqueados?: boolean; limite?: number } = {},
) {
  const w: string[] = ['d.company_id = $1'];
  const p: any[] = [companyId];
  if (filtros.desde) { p.push(filtros.desde); w.push(`d.created_at >= $${p.length}::date`); }
  if (filtros.hasta) { p.push(filtros.hasta); w.push(`d.created_at < ($${p.length}::date + INTERVAL '1 day')`); }
  if (filtros.soloBloqueados) w.push('d.bloqueado = TRUE');
  p.push(Math.min(1000, Math.max(1, filtros.limite || 200)));

  const r = await query<any>(
    `SELECT d.* FROM poliza_duplicados_log d
      WHERE ${w.join(' AND ')}
      ORDER BY d.created_at DESC
      LIMIT $${p.length}`,
    p);
  return r.rows;
}

/**
 * ¿Hay duplicados YA ASENTADOS? Los busca sin tocar nada: son los que el motor
 * no pudo impedir porque entraron antes de que existiera.
 *
 * Se reportan para que una persona decida. No se borran ni se fusionan: una
 * póliza asentada sólo se corrige con su reversa, y eso es decisión del
 * contador, no de un barrido automático.
 */
export async function duplicadosHistoricos(companyId: string, anio?: number) {
  const p: any[] = [companyId];
  let filtroAnio = '';
  if (anio) { p.push(anio); filtroAnio = `AND EXTRACT(YEAR FROM e.fecha) = $${p.length}`; }

  const r = await query<any>(
    `SELECT jec.uuid, COUNT(DISTINCT e.id)::int AS polizas,
            MIN(jec.rfc) AS rfc, MIN(e.fecha) AS primera, MAX(e.fecha) AS ultima,
            string_agg(DISTINCT e.tipo || ' ' || e.folio, ', ' ORDER BY e.tipo || ' ' || e.folio) AS cuales
       FROM journal_entry_cfdi jec
       JOIN journal_entries e ON e.id = jec.entry_id
      WHERE jec.company_id = $1 AND e.origen <> 'BANCO' ${filtroAnio}
      GROUP BY jec.uuid
     HAVING COUNT(DISTINCT e.id) > 1
      ORDER BY COUNT(DISTINCT e.id) DESC, MIN(e.fecha)
      LIMIT 500`,
    p);
  return r.rows;
}
