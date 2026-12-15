/**
 * RENUMERAR UNA SERIE: poner en orden una familia de cuentas.
 *
 * Es el caso del piloto. Los proveedores de una empresa empiezan en
 * `2-10-00-100` y terminan en `2-10-09-900`: un rango disperso, con brincos
 * enormes, donde cada alta se puso donde cupo. Lo que se quiere es
 * `2-10-05-001`, `2-10-05-002`, `2-10-05-003`… de uno en uno.
 *
 * ── EN QUÉ SE DIFERENCIA DE LO QUE YA HABÍA ───────────────────────────────
 * Las correcciones anteriores arreglan cómo se ESCRIBE un código —el separador,
 * los anchos, la máscara—. Ésta lo REASIGNA: la cuenta deja de llamarse
 * `2-10-00-100` y pasa a llamarse `2-10-05-001`, que es otro sitio del
 * catálogo. Por eso es la que más cuidado lleva.
 *
 * ── LO QUE NO CAMBIA, Y CONVIENE TENER CLARO ──────────────────────────────
 * NADA de la historia contable. Las partidas apuntan a la cuenta por su UUID
 * (`journal_lines.account_id`) y los saldos guardados también
 * (`accounting_period_balances.account_id`), así que renumerar no mueve un
 * importe, no rompe un UUID de CFDI y no descuadra una balanza. La cuenta es la
 * misma; cambia su etiqueta.
 *
 * Lo que SÍ hay que arrastrar es la CONFIGURACIÓN, que guarda el código como
 * texto en once columnas de diez tablas. Se hace en la misma transacción, con
 * la lista `REFERENCIAS` —la misma que usa el renumerador de separador, para
 * que no haya dos listas que se desincronicen.
 *
 * ── EL ORDEN DE LA SECUENCIA SE DECLARA ───────────────────────────────────
 * ¿Quién es el `001`? La especificación pide «preferir el orden de alta o el
 * orden histórico documentado; si no existe, presentar el criterio para
 * autorización». Aquí es la FECHA DE ALTA, y a igualdad de fecha el código
 * actual. El plan lo dice con todas sus letras para que se apruebe o se
 * rechace, en vez de que salga un orden del que nadie se hace responsable.
 */
import { PoolClient } from 'pg';
import { query, transaction } from '../../config/database';
import { REFERENCIAS } from './renumerar-separador.service';
import {
  anchosDeMascara, separadorDeMascara, cabeEnMascara, MASCARA_DEFAULT,
} from './mascara-cuenta';
/* La misma huella que usan las otras correcciones: una simulacion vale para la
 * foto del catalogo que se reviso, no para la de dos minutos despues. */
import { huellaDeEstado } from './corregir-catalogo.service';

interface Cuenta {
  id: string; codigo: string; nombre: string;
  codigo_agrupador: string | null;
  permite_movimientos: boolean;
  created_at: string;
  movimientos: number;
}

export interface CambioSerie {
  id: string;
  de: string;
  a: string;
  nombre: string;
  agrupador: string | null;
  /** Cuántas partidas tiene. Sólo informativo: no se mueve ninguna. */
  movimientos: number;
}

export interface PlanSerie {
  empresa: { id: string; rfc: string; nombre: string };
  mascara: string;
  /** El criterio con el que se ordenó, en palabras. Hay que aprobarlo. */
  criterio: string;
  prefijo: string;
  base: string;
  desde: number;
  cambios: CambioSerie[];
  /** Las que entran en el filtro pero NO se tocan, con el porqué. */
  intactas: Array<{ codigo: string; nombre: string; motivo: string }>;
  /** Destinos ya ocupados por una cuenta que no se mueve. */
  choques: Array<{ de: string; a: string; ocupadoPor: string }>;
  /** Cuentas cuyo agrupador NO es el declarado. No se cambia solo. */
  agrupadorDistinto: Array<{ codigo: string; nombre: string; tiene: string; esperado: string }>;
  /** A cuántas se les pondría el agrupador porque no tienen ninguno. */
  agrupadorAPoner: number;
  /** El agrupador pedido no existe en el catálogo del SAT: no se puede guardar. */
  agrupadorDesconocido: boolean;
  referencias: Array<{ tabla: string; columna: string; filas: number }>;
  avisos: string[];
  ejecutable: boolean;
  /** Del estado analizado: hay que devolverla al aplicar. */
  huella: string;
}

export interface OpcionesSerie {
  /** Qué cuentas entran: las que empiezan por aquí. Ej. `2-10`. */
  prefijo: string;
  /** Dónde aterrizan. Ej. `2-10-05`. */
  base: string;
  /** El primer número de la secuencia. Por omisión 1. */
  desde?: number;
  /** El agrupador del SAT que les toca. Ej. `201.01`. Se valida; no se impone. */
  agrupador?: string;
}

const norm = (s: string) => String(s || '').trim();

/**
 * La fecha de alta, como número de milisegundos.
 *
 * NO se compara como texto. El driver devuelve un Date para una columna
 * `timestamp`, y `String(new Date())` da «Thu Feb 19 2026 09:52:35 GMT-0600»:
 * ordenar eso alfabéticamente agrupa por DIA DE LA SEMANA, así que la serie
 * sale en orden arbitrario. Con fixtures escritas a mano —cadenas ISO como
 * '2021-03-01'— el orden alfabético sí coincide con el cronológico, de modo que
 * el fallo no se ve hasta que hay una base de verdad detrás.
 *
 * Una cuenta sin fecha se va al final: no se le puede dar el primer número a
 * algo cuya antigüedad no consta.
 */
function alMomento(v: any): number {
  if (v instanceof Date) return v.getTime();
  const ms = Date.parse(String(v ?? ''));
  return Number.isFinite(ms) ? ms : Number.POSITIVE_INFINITY;
}

/** El número final, con los dígitos que le quepan al último segmento. */
function codigoDeSerie(base: string, n: number, anchoFinal: number, sep: string): string {
  return `${base}${sep}${String(n).padStart(anchoFinal, '0')}`;
}

async function leer(companyId: string) {
  const emp = (await query<any>(
    'SELECT id, rfc, business_name, mascara_cuenta FROM companies WHERE id=$1',
    [companyId])).rows[0];
  if (!emp) throw new Error('No existe esa empresa.');

  /* El número de partidas se trae de una vez: en la simulación es lo primero
   * que se mira («¿cuántos movimientos tiene la que voy a mover?») y pedirlo
   * cuenta por cuenta serían doscientas consultas. */
  const ctas = (await query<any>(
    `SELECT a.id, a.codigo, a.nombre, a.codigo_agrupador, a.permite_movimientos,
            a.created_at,
            (SELECT count(*) FROM journal_lines l WHERE l.account_id = a.id)::int AS movimientos
       FROM accounting_accounts a
      WHERE a.company_id=$1 AND a.activa
      ORDER BY a.codigo`, [companyId])).rows as Cuenta[];

  return {
    e: { id: emp.id, rfc: emp.rfc, nombre: emp.business_name },
    mascara: emp.mascara_cuenta ? String(emp.mascara_cuenta).replace(/\s/g, '') : MASCARA_DEFAULT,
    cuentas: ctas,
  };
}

/**
 * Qué pasaría. No escribe nada.
 */
export async function simularSerie(companyId: string, op: OpcionesSerie): Promise<PlanSerie> {
  const { e, mascara, cuentas } = await leer(companyId);
  const huella = huellaDeEstado(mascara, cuentas);

  const prefijo = norm(op.prefijo);
  const base = norm(op.base);
  const desde = Math.max(1, Number(op.desde) || 1);
  const agrupador = norm(op.agrupador || '');
  const avisos: string[] = [];

  const criterio = 'Fecha de alta de la cuenta (la más antigua se queda con el primer número); '
    + 'a igualdad de fecha, el código que tiene hoy.';

  const vacio = (motivo: string): PlanSerie => {
    avisos.push(motivo);
    return {
      empresa: e, mascara, criterio, prefijo, base, desde, cambios: [], intactas: [],
      choques: [], agrupadorDistinto: [], agrupadorAPoner: 0, agrupadorDesconocido: false, referencias: [],
      avisos, ejecutable: false, huella,
    };
  };

  if (!prefijo) return vacio('Falta decir qué cuentas entran (el prefijo).');
  if (!base) return vacio('Falta decir dónde aterrizan (la subcuenta base).');

  const sep = separadorDeMascara(mascara);
  if (sep === '.') {
    return vacio(
      'La máscara de esta empresa usa punto como separador. El código interno siempre lleva ' +
      'guion: corrige primero el separador y vuelve a simular.');
  }

  const anchos = anchosDeMascara(mascara);
  if (!anchos || !anchos.length) return vacio(`No se entiende la máscara «${mascara}».`);

  /* La base tiene que ser un nivel ENTERO de la máscara, y le tiene que quedar
   * sitio para un segmento más. `2-10-05` bajo `#-##-##-###` deja el `###`. */
  const segBase = base.split(sep);
  if (segBase.length !== anchos.length - 1) {
    return vacio(
      `«${base}» tiene ${segBase.length} segmento(s) y la máscara «${mascara}» espera ` +
      `${anchos.length - 1} antes del último. No se puede colgar una serie de ahí.`);
  }
  for (let i = 0; i < segBase.length; i++) {
    if (segBase[i].length !== anchos[i]) {
      return vacio(
        `El segmento ${i + 1} de «${base}» tiene ${segBase[i].length} dígito(s) y la máscara ` +
        `pide ${anchos[i]}.`);
    }
  }

  const anchoFinal = anchos[anchos.length - 1];
  const tope = Math.pow(10, anchoFinal) - 1;

  /* ── Quiénes entran ──────────────────────────────────────────────────────
   * Las que cuelgan del prefijo Y aceptan movimientos. Una concentradora no
   * se renumera dentro de una serie de auxiliares: es la madre, y moverla
   * dejaría a sus hijas colgando de un código que ya no existe. */
  const dentro: Cuenta[] = [];
  const intactas: PlanSerie['intactas'] = [];
  for (const c of cuentas) {
    if (!c.codigo.startsWith(prefijo + sep) && c.codigo !== prefijo) continue;
    if (c.codigo === prefijo || c.codigo === base) {
      intactas.push({ codigo: c.codigo, nombre: c.nombre, motivo: 'Es la cuenta madre de la serie.' });
      continue;
    }
    if (!c.permite_movimientos) {
      intactas.push({ codigo: c.codigo, nombre: c.nombre, motivo: 'Es concentradora: no acepta movimientos.' });
      continue;
    }
    if (c.codigo.split(sep).length !== anchos.length) {
      intactas.push({
        codigo: c.codigo, nombre: c.nombre,
        motivo: `Tiene ${c.codigo.split(sep).length} segmentos y la máscara pide ${anchos.length}. ` +
                'Normalízala antes, o decídela a mano.',
      });
      continue;
    }
    dentro.push(c);
  }

  if (!dentro.length) return vacio(`Ninguna cuenta de movimiento cuelga de «${prefijo}».`);

  /* ── El orden, que es la decisión de fondo ────────────────────────────── */
  dentro.sort((a, b) => {
    const fa = alMomento(a.created_at), fb = alMomento(b.created_at);
    if (fa !== fb) return fa < fb ? -1 : 1;
    return a.codigo < b.codigo ? -1 : 1;
  });

  if (desde + dentro.length - 1 > tope) {
    return vacio(
      `No caben: son ${dentro.length} cuenta(s) desde el ${desde} y el último segmento de ` +
      `«${mascara}» sólo llega a ${tope}. Hace falta decidir otra base o otra máscara; ` +
      'el motor no agrega dígitos por su cuenta.');
  }

  /* ── Los destinos ─────────────────────────────────────────────────────── */
  const cambios: CambioSerie[] = [];
  let n = desde;
  for (const c of dentro) {
    const nuevo = codigoDeSerie(base, n, anchoFinal, sep);
    n++;
    if (nuevo === c.codigo) {
      intactas.push({ codigo: c.codigo, nombre: c.nombre, motivo: 'Ya está en su sitio.' });
      continue;
    }
    if (!cabeEnMascara(nuevo, mascara)) {
      return vacio(`El destino «${nuevo}» no cabe en la máscara «${mascara}».`);
    }
    cambios.push({
      id: c.id, de: c.codigo, a: nuevo, nombre: c.nombre,
      agrupador: c.codigo_agrupador, movimientos: c.movimientos,
    });
  }

  /* ── Choques: un destino ocupado por alguien que NO se mueve ───────────── */
  const seMueven = new Set(cambios.map((c) => c.de));
  const porCodigo = new Map(cuentas.map((c) => [c.codigo, c]));
  const choques: PlanSerie['choques'] = [];
  for (const c of cambios) {
    const ocupa = porCodigo.get(c.a);
    if (ocupa && !seMueven.has(c.a)) {
      choques.push({ de: c.de, a: c.a, ocupadoPor: `${ocupa.codigo} ${ocupa.nombre}` });
    }
  }

  /* ── El agrupador del SAT: se valida, no se impone ─────────────────────── */
  const agrupadorDistinto: PlanSerie['agrupadorDistinto'] = [];
  let agrupadorAPoner = 0;
  let agrupadorDesconocido = false;
  if (agrupador) {
    /* Primero: que exista en el catálogo del SAT. La columna tiene llave
     * foránea contra él, así que un agrupador inventado no se guarda — pero sin
     * esta comprobación el error llegaría a mitad de la transacción, en el
     * idioma de Postgres y sin decir cuál de los cuatro campos está mal.
     * Teclear «201.1» en vez de «201.01» es un error de un dedo. */
    try {
      const hay = (await query<any>(
        'SELECT 1 FROM sat_codigos_agrupadores WHERE codigo=$1', [agrupador])).rows.length > 0;
      if (!hay) {
        agrupadorDesconocido = true;
        avisos.push(
          `El agrupador «${agrupador}» no está en el catálogo del SAT, así que la base no lo ` +
          'va a aceptar. Revisa que no sea un dedazo: los de proveedores son 201 ' +
          '(Proveedores), 201.01 (nacionales) y 201.02 (extranjeros).');
      }
    } catch { /* base sin el catálogo cargado: que lo diga la llave foránea */ }

    for (const c of cambios) {
      const tiene = norm(c.agrupador || '');
      if (!tiene) agrupadorAPoner++;
      else if (tiene !== agrupador) {
        agrupadorDistinto.push({ codigo: c.de, nombre: c.nombre, tiene, esperado: agrupador });
      }
    }
    if (agrupadorDistinto.length) {
      avisos.push(
        `${agrupadorDistinto.length} cuenta(s) ya tienen un agrupador distinto de «${agrupador}». ` +
        'NO se les cambia: un agrupador equivocado se le declara al SAT, así que esa decisión ' +
        'es de quien lleva la contabilidad, no del motor.');
    }
    if (agrupadorAPoner) {
      avisos.push(`A ${agrupadorAPoner} cuenta(s) sin agrupador se les pondrá «${agrupador}».`);
    }
  }

  /* ── Cuánta configuración apunta a estos códigos ───────────────────────── */
  const viejos = cambios.map((c) => c.de);
  const referencias: PlanSerie['referencias'] = [];
  if (viejos.length) {
    for (const r of REFERENCIAS) {
      try {
        const f = (await query<any>(
          `SELECT count(*)::int AS n FROM ${r.tabla}
            WHERE company_id=$1 AND ${r.columna} = ANY($2::text[])`,
          [companyId, viejos])).rows[0]?.n || 0;
        if (f) referencias.push({ tabla: r.tabla, columna: r.columna, filas: f });
      } catch { /* la tabla puede no existir en una base vieja; no es motivo de parar */ }
    }
  }

  const conMovs = cambios.filter((c) => c.movimientos > 0).length;
  if (conMovs) {
    avisos.push(
      `${conMovs} de las ${cambios.length} cuenta(s) tienen partidas. NO se mueve ninguna: ` +
      'las pólizas apuntan a la cuenta por su identificador interno, no por el código, ' +
      'así que importes, fechas, UUID y saldos quedan igual.');
  }
  if (referencias.length) {
    avisos.push(
      `Hay ${referencias.reduce((a, r) => a + r.filas, 0)} fila(s) de configuración que guardan ` +
      'estos códigos como texto. Se actualizan en la misma transacción.');
  }

  return {
    empresa: e, mascara, criterio, prefijo, base, desde, cambios, intactas, choques,
    agrupadorDistinto, agrupadorAPoner, agrupadorDesconocido, referencias, avisos,
    ejecutable: cambios.length > 0 && choques.length === 0 && !agrupadorDesconocido,
    huella,
  };
}

export interface ResultadoSerie {
  empresa: string;
  renumeradas: number;
  agrupadorPuesto: number;
  referencias: number;
  detalle: Array<{ de: string; a: string; nombre: string }>;
}

/**
 * Aplica la serie. Todo o nada.
 */
export async function ejecutarSerie(
  companyId: string, op: OpcionesSerie,
  opciones: { userId?: string; email?: string; huella?: string } = {},
): Promise<ResultadoSerie> {
  const plan = await simularSerie(companyId, op);
  if (!plan.ejecutable) {
    throw new Error(
      plan.agrupadorDesconocido
        ? `El agrupador «${norm(op.agrupador || '')}» no está en el catálogo del SAT, así que ` +
          'la base no lo va a aceptar. Revisa que no sea un dedazo: los de proveedores son ' +
          '201 (Proveedores), 201.01 (nacionales) y 201.02 (extranjeros).'
        : plan.choques.length
        ? `No se puede: ${plan.choques.length} destino(s) están ocupados (por ejemplo ` +
          `«${plan.choques[0].a}», que ya usa ${plan.choques[0].ocupadoPor}).`
        : plan.avisos[0] || 'No hay nada que renumerar.');
  }
  if (!opciones.huella) {
    throw new Error('Hay que simular antes de aplicar: falta la huella de la simulación revisada.');
  }
  if (opciones.huella !== plan.huella) {
    throw new Error(
      'El catálogo cambió desde que simulaste, así que esa simulación ya no vale. ' +
      'Vuelve a simular y revisa el plan nuevo antes de aplicarlo.');
  }

  const agrupador = norm(op.agrupador || '');

  return transaction(async (client: PoolClient) => {
    /* ── 1. EL CATÁLOGO, EN DOS PASADAS ───────────────────────────────────
     *
     * Y no es por gusto. Una serie se renumera sobre sí misma: la cuenta que
     * está en `2-10-05-003` puede tener que irse al `001` mientras otra llega
     * al `003`. A una sola pasada, el índice único (company_id, codigo)
     * revienta a media lista contra un código que iba a quedar libre dos
     * renglones después.
     *
     * Así que primero todas salen a un código temporal que no puede chocar con
     * nada —lleva el id de la cuenta dentro— y después aterrizan. Las dos
     * pasadas van en la MISMA transacción: si algo falla, no queda ni un
     * temporal a la vista. */
    for (const c of plan.cambios) {
      await client.query(
        'UPDATE accounting_accounts SET codigo=$3 WHERE company_id=$1 AND id=$2',
        [companyId, c.id, `~${c.id.slice(0, 8)}`]);
    }
    for (const c of plan.cambios) {
      await client.query(
        'UPDATE accounting_accounts SET codigo=$3, updated_at=NOW() WHERE company_id=$1 AND id=$2',
        [companyId, c.id, c.a]);
    }

    /* ── 2. EL AGRUPADOR, SÓLO DONDE FALTA ────────────────────────────────
     * Nunca se pisa uno existente: ese dato se le declara al SAT. */
    let agrupadorPuesto = 0;
    if (agrupador) {
      const sinAgrupador = plan.cambios.filter((c) => !norm(c.agrupador || '')).map((c) => c.id);
      if (sinAgrupador.length) {
        const r = await client.query(
          `UPDATE accounting_accounts SET codigo_agrupador=$3, updated_at=NOW()
            WHERE company_id=$1 AND id = ANY($2::uuid[])
              AND (codigo_agrupador IS NULL OR codigo_agrupador='')`,
          [companyId, sinAgrupador, agrupador]);
        agrupadorPuesto = r.rowCount || 0;
      }
    }

    /* ── 3. LA CONFIGURACIÓN QUE GUARDA EL CÓDIGO COMO TEXTO ──────────────
     * De los códigos viejos a los nuevos, de una vez. */
    const viejos = plan.cambios.map((c) => c.de);
    const nuevos = plan.cambios.map((c) => c.a);
    let totalRef = 0;
    for (const r of plan.referencias) {
      if (r.filas <= 0) continue;
      const res = await client.query(
        `UPDATE ${r.tabla} AS t
            SET ${r.columna} = m.nuevo
           FROM (SELECT unnest($2::text[]) AS viejo, unnest($3::text[]) AS nuevo) AS m
          WHERE t.company_id = $1 AND t.${r.columna} = m.viejo`,
        [companyId, viejos, nuevos]);
      totalRef += res.rowCount || 0;
    }

    /* ── 4. EL RASTRO ─────────────────────────────────────────────────────
     * Para poder contestar después la única pregunta que se hace: «esta cuenta
     * antes se llamaba de otra forma, ¿cuál?». */
    await client.query(
      `INSERT INTO accounting_renumeraciones
         (company_id, account_id, codigo_anterior, codigo_nuevo, motivo, detalle, user_id, user_email)
       SELECT $1, m.id::uuid, m.viejo, m.nuevo, 'SERIE',
              'Serie ' || $5 || ' desde ' || $6, $7::uuid, NULLIF($8, '')
         FROM (SELECT unnest($2::text[]) AS id, unnest($3::text[]) AS viejo,
                      unnest($4::text[]) AS nuevo) AS m`,
      [companyId, plan.cambios.map((c) => c.id), viejos, nuevos,
       plan.base, String(plan.desde), opciones.userId || null, opciones.email || '']);

    return {
      empresa: plan.empresa.nombre,
      renumeradas: plan.cambios.length,
      agrupadorPuesto,
      referencias: totalRef,
      detalle: plan.cambios.map((c) => ({ de: c.de, a: c.a, nombre: c.nombre })),
    };
  });
}
