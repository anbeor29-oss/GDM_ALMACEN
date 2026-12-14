/**
 * NORMALIZADOR DEL CATÁLOGO — Etapa 2: DIAGNÓSTICO. No modifica nada.
 *
 * Este archivo LEE. No hace un solo UPDATE, INSERT ni DELETE, y no debe hacerlo:
 * la Etapa 2 del plan es mirar y reportar, y la ejecución llega después, con
 * simulación, respaldo y autorización de por medio.
 *
 * ── LA PREGUNTA QUE CONTESTA ───────────────────────────────────────────────
 * ¿Qué estructura tiene REALMENTE este catálogo, y en qué no se la respeta?
 *
 * Hoy NEXO no deduce la máscara: la lee de `companies.mascara_cuenta`, un campo
 * que casi nadie llena, y cuando está vacío usa `#-##-##-###` para todos. Eso
 * choca con la regla del documento —«no debe aplicar una máscara genérica si el
 * respaldo contiene una estructura definida»— y no falla ruidosamente: numera
 * cuentas nuevas con una estructura que puede no ser la del contribuyente, y
 * nadie se entera hasta que el catálogo está mezclado.
 *
 * Aquí la máscara se DEDUCE de las cuentas que ya existen, que son el hecho.
 *
 * ── LA REGLA DE ORO ────────────────────────────────────────────────────────
 * NEXO no inventa cuentas: aprende el catálogo y continúa su estructura. De ahí
 * que todo lo que sigue se mida contra lo que el contribuyente YA escribió, no
 * contra una forma ideal.
 *
 * ── Y LA REGLA DE LA INCERTIDUMBRE ─────────────────────────────────────────
 * «Si la máscara no puede determinarse con suficiente certeza, el motor debe
 * detener la propuesta automática y solicitar revisión.» Por eso cada deducción
 * viene con su CERTEZA y, por debajo del umbral, el diagnóstico se niega a
 * señalar irregularidades: medir contra una máscara dudosa produciría cientos
 * de falsos hallazgos, que es la forma más rápida de que nadie vuelva a abrir
 * esta pantalla.
 */
import { query } from '../../config/database';

/* ═══════════════════ Lo que se deduce ═══════════════════ */

export interface MascaraDeducida {
  /** La máscara en el formato de siempre: '###.##.###'. Null si no se pudo. */
  mascara: string | null;
  separador: string;
  anchos: number[];
  /** 0 a 1: qué parte del catálogo encaja en la máscara deducida. */
  certeza: number;
  /** Cuántas cuentas se miraron para deducirla. */
  cuentas: number;
  /** Por debajo de esto NO se señalan irregularidades (ver cabecera). */
  confiable: boolean;
  /** Qué se vio, para que una persona pueda darle la razón o quitársela. */
  evidencia: {
    separadores: Array<{ sep: string; cuentas: number }>;
    porSegmento: Array<{ posicion: number; ancho: number; cuentas: number; otros: number[] }>;
    ejemplos: string[];
  };
}

/** Por debajo de esta certeza no se diagnostica. 0.9 = nueve de cada diez
 *  cuentas encajan. Con menos, lo que falla probablemente es la deducción. */
const UMBRAL_CONFIABLE = 0.9;

const SIN_SEP = '';

/** Los trozos de un código según un separador. Sin separador, el código entero. */
function segmentos(codigo: string, sep: string): string[] {
  const c = String(codigo || '').trim();
  if (!c) return [];
  return sep ? c.split(sep) : [c];
}

/** El valor que más se repite; empate → el menor, para no inflar la máscara. */
function moda(xs: number[]): number {
  const cuenta = new Map<number, number>();
  for (const x of xs) cuenta.set(x, (cuenta.get(x) || 0) + 1);
  let mejor = 0, mejorN = -1;
  for (const [v, n] of [...cuenta.entries()].sort((a, b) => a[0] - b[0])) {
    if (n > mejorN) { mejor = v; mejorN = n; }
  }
  return mejor;
}

/**
 * Deduce la máscara de una lista de códigos.
 *
 * CÓMO. El separador es el carácter no alfanumérico más usado. Los anchos salen
 * de la MODA por posición, mirando sólo los códigos que llegan a esa posición:
 * en un catálogo del SAT la mayoría son `101` y `105.01`, y los auxiliares de
 * tres segmentos son pocos, así que contar sólo los que llegan es lo que
 * permite ver el tercer segmento en vez de darlo por inexistente.
 *
 * LO CORTO NO ES UN ERROR. `101` bajo `###.##.###` es el mismo código con los
 * segmentos que no se escriben: es una cuenta de nivel 1, no una anomalía. Esa
 * es la doctrina de la abreviatura que ya usa `mascara-cuenta.ts`.
 */
export function deducirMascara(codigos: string[]): MascaraDeducida {
  const limpios = codigos.map((c) => String(c || '').trim()).filter(Boolean);
  const vacia: MascaraDeducida = {
    mascara: null, separador: '-', anchos: [], certeza: 0, cuentas: limpios.length,
    confiable: false, evidencia: { separadores: [], porSegmento: [], ejemplos: [] },
  };
  if (limpios.length < 5) return vacia;   // con menos no hay de dónde deducir

  /* 1. EL SEPARADOR. El no alfanumérico más usado. Se cuenta por CUENTA, no por
   *    apariciones: un código con tres puntos no vale más que otro con uno. */
  const porSep = new Map<string, number>();
  for (const c of limpios) {
    const vistos = new Set(c.match(/[^0-9A-Za-z]/g) || []);
    if (!vistos.size) porSep.set(SIN_SEP, (porSep.get(SIN_SEP) || 0) + 1);
    for (const s of vistos) porSep.set(s, (porSep.get(s) || 0) + 1);
  }
  const separadores = [...porSep.entries()]
    .map(([sep, cuentas]) => ({ sep, cuentas }))
    .sort((a, b) => b.cuentas - a.cuentas);

  /* El ganador es el separador real sólo si algún código lo usa; si lo más
   * común es «sin separador», se toma el siguiente, porque las cuentas de
   * nivel 1 (`101`) no llevan separador NUNCA y serían mayoría en un catálogo
   * pequeño sin que eso signifique que el catálogo no usa separador. */
  const conSep = separadores.filter((s) => s.sep !== SIN_SEP);
  const sep = conSep.length ? conSep[0].sep : SIN_SEP;

  /* 2. LOS ANCHOS, por moda y por posición. */
  const porPos = new Map<number, number[]>();
  for (const c of limpios) {
    const segs = segmentos(c, sep);
    segs.forEach((s, i) => {
      if (!porPos.has(i)) porPos.set(i, []);
      porPos.get(i)!.push(s.length);
    });
  }
  const posiciones = [...porPos.keys()].sort((a, b) => a - b);
  const anchos: number[] = [];
  const porSegmento: MascaraDeducida['evidencia']['porSegmento'] = [];
  for (const i of posiciones) {
    const largos = porPos.get(i)!;
    const w = moda(largos);
    /* Una posición que sólo alcanzan cuatro cuentas no define la máscara: es
     * más probable que sean las anómalas (el segmento de más del §8-C) que la
     * estructura. Se corta ahí. */
    if (largos.length < Math.max(3, limpios.length * 0.01)) break;
    anchos.push(w);
    porSegmento.push({
      posicion: i + 1, ancho: w, cuentas: largos.length,
      otros: [...new Set(largos.filter((l) => l !== w))].sort((a, b) => a - b),
    });
  }
  if (!anchos.length) return vacia;

  const mascara = anchos.map((w) => '#'.repeat(w)).join(sep || '');

  /* 3. LA CERTEZA: qué parte del catálogo encaja. Encaja un código cuyos
   *    segmentos, hasta donde llegue, tengan el ancho de la máscara. Lo corto
   *    encaja: es la abreviatura, no un error. */
  let encajan = 0;
  const noEncajan: string[] = [];
  for (const c of limpios) {
    const segs = segmentos(c, sep);
    const ok = segs.length <= anchos.length
      && segs.every((s, i) => s.length === anchos[i] && /^[0-9A-Za-z]+$/.test(s));
    if (ok) encajan++; else if (noEncajan.length < 8) noEncajan.push(c);
  }
  const certeza = encajan / limpios.length;

  return {
    mascara, separador: sep || '-', anchos,
    certeza: Math.round(certeza * 1000) / 1000,
    cuentas: limpios.length,
    confiable: certeza >= UMBRAL_CONFIABLE,
    evidencia: { separadores, porSegmento, ejemplos: noEncajan },
  };
}

/* ═══════════════════ Las irregularidades ═══════════════════ */

export type ClaseHallazgo =
  | 'SIN_SEPARADOR'      // §8-B: dígitos pegados donde el catálogo separa
  | 'SEPARADOR_DISTINTO' // mezcla punto y guion en el mismo catálogo
  | 'SEGMENTO_DE_MAS'    // §8-C: un nivel más del que define la máscara
  | 'ANCHO_DISTINTO'     // un segmento con más/menos dígitos de los que toca
  | 'NO_NUMERICO';       // letras donde el catálogo lleva dígitos

export interface Hallazgo {
  clase: ClaseHallazgo;
  cuentaId: string;
  codigo: string;
  nombre: string;
  /** Cómo se escribiría respetando la máscara. Null si no es deducible sin adivinar. */
  propuesta: string | null;
  /** 'ALTA' cuando la lectura es inequívoca; 'MEDIA' cuando hay que interpretar. */
  certeza: 'ALTA' | 'MEDIA';
  explicacion: string;
}

const RX_NO_ALNUM = /[^0-9A-Za-z]/g;

/**
 * Compara una cuenta contra la máscara deducida.
 *
 * NO PROPONE CUANDO HAY QUE ADIVINAR. El §8-B lo dice: la conversión sólo puede
 * proponerse «si la interpretación coincide inequívocamente con la máscara». Un
 * código de 7 dígitos contra una máscara de 8 admite varias lecturas, y elegir
 * una sería inventar la clasificación contable de esa cuenta.
 */
export function revisarCodigo(
  cuenta: { id: string; codigo: string; nombre: string },
  m: MascaraDeducida,
): Hallazgo | null {
  const codigo = String(cuenta.codigo || '').trim();
  if (!codigo || !m.mascara) return null;
  const sep = m.separador === '-' && !m.anchos.length ? '-' : m.separador;
  const base = { cuentaId: cuenta.id, codigo, nombre: cuenta.nombre };

  const seps = [...new Set(codigo.match(RX_NO_ALNUM) || [])];

  /* Mezcla de separadores, o uno que no es el del catálogo. */
  if (seps.length && (seps.length > 1 || seps[0] !== sep)) {
    const dig = codigo.replace(RX_NO_ALNUM, '');
    const prop = vestir(dig, m);
    return {
      ...base, clase: 'SEPARADOR_DISTINTO', propuesta: prop,
      certeza: prop ? 'ALTA' : 'MEDIA',
      explicacion: `El catálogo separa con «${sep}» y esta cuenta usa «${seps.join('», «')}».`,
    };
  }

  const segs = segmentos(codigo, sep);

  if (segs.some((s) => !/^[0-9]+$/.test(s))) {
    return {
      ...base, clase: 'NO_NUMERICO', propuesta: null, certeza: 'MEDIA',
      explicacion: 'Tiene caracteres que no son dígitos. Puede ser una cuenta temporal de una migración.',
    };
  }

  /* Un segmento de más (§8-C). NO se propone quitarlo: puede ser un nivel de
   * detalle legítimo que el contribuyente usa y la máscara no recoge. */
  if (segs.length > m.anchos.length) {
    return {
      ...base, clase: 'SEGMENTO_DE_MAS', propuesta: null, certeza: 'MEDIA',
      explicacion: `La estructura del catálogo llega a ${m.anchos.length} segmentos y ésta tiene ${segs.length}. ` +
        'Hay que ver si sobra o si es un nivel de detalle que se usa a propósito.',
    };
  }

  /* Dígitos pegados donde el catálogo separa (§8-B). Sólo es anomalía si el
   * código es MÁS LARGO que el primer segmento: `101` bajo `###.##.###` es una
   * cuenta de nivel 1, no un error. */
  if (!seps.length && sep && codigo.length > m.anchos[0]) {
    const prop = vestir(codigo, m);
    return {
      ...base, clase: 'SIN_SEPARADOR', propuesta: prop,
      certeza: prop ? 'ALTA' : 'MEDIA',
      explicacion: prop
        ? `El catálogo se escribe «${m.mascara}» y ésta viene con los dígitos pegados.`
        : `Viene con los dígitos pegados y su largo (${codigo.length}) no cuadra con ninguna ` +
          `lectura de «${m.mascara}». No se propone nada: elegir una partiría la cuenta a ciegas.`,
    };
  }

  /* Anchos que no cuadran. */
  const malos = segs
    .map((s, i) => ({ i, largo: s.length, esperado: m.anchos[i] }))
    .filter((x) => x.largo !== x.esperado);
  if (malos.length) {
    const d = malos[0];
    return {
      ...base, clase: 'ANCHO_DISTINTO', propuesta: null, certeza: 'MEDIA',
      explicacion: `El segmento ${d.i + 1} tiene ${d.largo} dígito(s) y el catálogo usa ${d.esperado}.`,
    };
  }

  return null;
}

/** Pone los dígitos en la máscara. Null si no cuadran con ninguna lectura
 *  completa o abreviada: antes nada que una interpretación inventada. */
function vestir(digitos: string, m: MascaraDeducida): string | null {
  const d = String(digitos || '');
  if (!/^\d+$/.test(d) || !m.anchos.length) return null;
  const partes: string[] = [];
  let i = 0;
  for (const w of m.anchos) {
    if (i >= d.length) break;
    if (i + w > d.length) return null;   // un segmento a medias: no se adivina
    partes.push(d.slice(i, i + w));
    i += w;
  }
  if (i !== d.length || !partes.length) return null;
  return partes.join(m.separador);
}

/* ═══════════════════ El diagnóstico completo ═══════════════════ */

export interface Diagnostico {
  empresa: { id: string; rfc: string; nombre: string };
  mascaraConfigurada: string | null;
  mascaraDeducida: MascaraDeducida;
  /** El hallazgo que más importa: la configurada no es la que usa el catálogo. */
  mascaraDiscrepa: boolean;
  totalCuentas: number;
  hallazgos: Hallazgo[];
  resumen: Record<ClaseHallazgo, number>;
  /** Series con huecos: dónde caería la próxima cuenta. */
  huecos: Array<{ serie: string; ocupados: number; primerLibre: string | null }>;
  /** Periodos CERRADOS con movimientos. Normalizar ahí exige reabrirlos (R-1). */
  periodosCerrados: Array<{ anio: number; mes: number }>;
  avisos: string[];
}

const RESUMEN_VACIO = (): Record<ClaseHallazgo, number> => ({
  SIN_SEPARADOR: 0, SEPARADOR_DISTINTO: 0, SEGMENTO_DE_MAS: 0,
  ANCHO_DISTINTO: 0, NO_NUMERICO: 0,
});

export async function diagnosticar(companyId: string): Promise<Diagnostico> {
  const emp = await query<any>(
    'SELECT id, rfc, business_name, mascara_cuenta FROM companies WHERE id=$1', [companyId]);
  if (!emp.rows[0]) throw new Error('No existe esa empresa.');
  const e = emp.rows[0];

  const ctas = await query<any>(
    `SELECT id, codigo, nombre, nivel, permite_movimientos
       FROM accounting_accounts WHERE company_id=$1 AND activa ORDER BY codigo`, [companyId]);

  const deducida = deducirMascara(ctas.rows.map((c) => c.codigo));
  const avisos: string[] = [];

  /* La regla de la incertidumbre: sin certeza NO se diagnostica. */
  let hallazgos: Hallazgo[] = [];
  if (!deducida.mascara) {
    avisos.push(
      'No se pudo deducir la estructura del catálogo: hay muy pocas cuentas o no siguen ' +
      'un patrón reconocible. No se señala ninguna irregularidad, porque medirlas contra ' +
      'una máscara inventada sólo produciría ruido.');
  } else if (!deducida.confiable) {
    avisos.push(
      `La estructura deducida («${deducida.mascara}») sólo explica el ` +
      `${Math.round(deducida.certeza * 100)}% del catálogo, por debajo del ` +
      `${UMBRAL_CONFIABLE * 100}% que se exige para diagnosticar. ` +
      'Esto suele querer decir que el catálogo mezcla dos estructuras. ' +
      'Revísalo antes: no se señalan irregularidades para no llenar la pantalla de falsos.');
  } else {
    for (const c of ctas.rows) {
      const h = revisarCodigo(c, deducida);
      if (h) hallazgos.push(h);
    }
  }

  const resumen = RESUMEN_VACIO();
  for (const h of hallazgos) resumen[h.clase]++;

  const mascaraDiscrepa = !!(deducida.mascara && e.mascara_cuenta
    && e.mascara_cuenta.replace(/\s/g, '') !== deducida.mascara);
  if (mascaraDiscrepa) {
    avisos.unshift(
      `La máscara configurada («${e.mascara_cuenta}») NO es la que usa el catálogo ` +
      `(«${deducida.mascara}»). Las cuentas nuevas se están numerando con la configurada.`);
  }
  if (deducida.mascara && !e.mascara_cuenta) {
    avisos.unshift(
      `Esta empresa NO tiene máscara configurada, así que las cuentas nuevas se numeran ` +
      `con la genérica «#-##-##-###». Su catálogo usa «${deducida.mascara}».`);
  }

  /* Periodos cerrados con movimientos: es el riesgo R-1 de la auditoría. */
  const cerr = await query<any>(
    `SELECT p.anio, p.mes FROM accounting_periods p
      WHERE p.company_id=$1 AND p.estado='CERRADO'
        AND EXISTS (SELECT 1 FROM journal_entries je
                     WHERE je.company_id=p.company_id
                       AND EXTRACT(YEAR FROM je.fecha)=p.anio
                       AND EXTRACT(MONTH FROM je.fecha)=p.mes)
      ORDER BY p.anio DESC, p.mes DESC`, [companyId]);
  if (cerr.rows.length) {
    avisos.push(
      `Hay ${cerr.rows.length} periodo(s) CERRADO(s) con pólizas. Una normalización que toque ` +
      'esos meses tendría que reabrirlos: si no, los movimientos se mueven y el saldo guardado ' +
      'de ese mes NO se reconstruye.');
  }

  return {
    empresa: { id: e.id, rfc: e.rfc, nombre: e.business_name },
    mascaraConfigurada: e.mascara_cuenta || null,
    mascaraDeducida: deducida,
    mascaraDiscrepa,
    totalCuentas: ctas.rows.length,
    hallazgos: hallazgos.slice(0, 500),
    resumen,
    huecos: huecosDeSeries(ctas.rows.map((c) => c.codigo), deducida),
    periodosCerrados: cerr.rows.map((r) => ({ anio: Number(r.anio), mes: Number(r.mes) })),
    avisos,
  };
}

/**
 * Dónde caería la próxima cuenta de cada serie (§8-D).
 *
 * Informativo: NO se renumeran cuentas válidas para cerrar huecos. El hueco sólo
 * se usa al dar de alta algo nuevo, que es lo que ya hace el catálogo.
 */
function huecosDeSeries(codigos: string[], m: MascaraDeducida): Diagnostico['huecos'] {
  if (!m.mascara || m.anchos.length < 2) return [];
  const sep = m.separador;
  const W = m.anchos[m.anchos.length - 1];
  const series = new Map<string, Set<number>>();

  for (const c of codigos) {
    const segs = segmentos(String(c || ''), sep);
    if (segs.length !== m.anchos.length) continue;
    const ultimo = segs[segs.length - 1];
    if (!/^\d+$/.test(ultimo)) continue;
    const padre = segs.slice(0, -1).join(sep);
    if (!series.has(padre)) series.set(padre, new Set());
    series.get(padre)!.add(Number(ultimo));
  }

  const salida: Diagnostico['huecos'] = [];
  for (const [serie, usados] of series) {
    if (usados.size < 2) continue;
    let libre: number | null = null;
    for (let n = 1; n < Math.pow(10, W); n++) {
      if (!usados.has(n)) { libre = n; break; }
    }
    const max = Math.max(...usados);
    /* Sólo interesa el hueco que está ANTES del último ocupado: después del
     * máximo siempre hay hueco y decirlo no aporta nada. */
    if (libre !== null && libre < max) {
      salida.push({
        serie, ocupados: usados.size,
        primerLibre: `${serie}${sep}${String(libre).padStart(W, '0')}`,
      });
    }
  }
  return salida.sort((a, b) => b.ocupados - a.ocupados).slice(0, 50);
}

/**
 * TODAS las empresas, en orden alfabético, con el estado de su máscara.
 *
 * SALEN TODAS, también las que no tienen catálogo o tienen cuatro cuentas. Una
 * lista que esconde a las que «no aplican» obliga a adivinar si la empresa que
 * falta es que está bien o que el barrido no la miró. Cada una dice en qué
 * estado está, y las que no se pueden diagnosticar lo dicen también.
 *
 * ALFABÉTICO POR NOMBRE, no por RFC: el RFC es como la busca el sistema, el
 * nombre es como la busca una persona. Con la intercalación del español, para
 * que la Ñ caiga donde debe y los acentos no manden la empresa al final.
 */
export type EstadoMascara =
  | 'COINCIDE' | 'DISCREPA' | 'SIN_CONFIGURAR' | 'NO_DEDUCIBLE'
  | 'POCAS_CUENTAS' | 'SIN_CATALOGO';

export interface EmpresaBarrido {
  companyId: string; rfc: string; nombre: string; inicial: string;
  cuentas: number; configurada: string | null; deducida: string | null;
  certeza: number; confiable: boolean; separador: string | null;
  estado: EstadoMascara; diagnosticable: boolean;
}

/** Mínimo de cuentas para que deducir signifique algo. */
const MINIMO_CUENTAS = 5;

/** La letra bajo la que se agrupa un nombre: sin acentos, mayúscula, y todo lo
 *  que no es letra cae en «#» para que no invente una sección por cada símbolo. */
export function inicialDe(nombre: string): string {
  const primera = String(nombre || '').trim().toUpperCase().charAt(0);
  /* La \u00d1 SE MIRA ANTES de quitar acentos. En espa\u00f1ol es una letra propia, no
   * una N con algo encima, y normalizar la convertir\u00eda en N: \u00ab\u00d1AND\u00da\u00bb acabar\u00eda
   * archivada en la N, que es justo lo que no se quiere. */
  if (primera === '\u00d1') return '\u00d1';
  const c = primera.normalize('NFD').replace(/[\u0300-\u036f]/g, '').charAt(0);
  return /^[A-Z]$/.test(c) ? c : '#';
}

export async function barridoDeMascaras(): Promise<EmpresaBarrido[]> {
  const r = await query<any>(
    `SELECT c.id, c.rfc, c.business_name, c.mascara_cuenta,
            COALESCE(array_agg(a.codigo ORDER BY a.codigo)
                     FILTER (WHERE a.id IS NOT NULL), '{}') AS codigos
       FROM companies c
       LEFT JOIN accounting_accounts a ON a.company_id=c.id AND a.activa
      GROUP BY c.id, c.rfc, c.business_name, c.mascara_cuenta
      ORDER BY c.business_name`);

  const filas: EmpresaBarrido[] = r.rows.map((e) => {
    const codigos: string[] = e.codigos || [];
    const conf = e.mascara_cuenta ? String(e.mascara_cuenta).replace(/\s/g, '') : null;
    const nombre = e.business_name || e.rfc;

    /* Sin cuentas suficientes NO se deduce: una máscara sacada de tres códigos
     * no es una estructura, es una coincidencia. */
    const d = codigos.length >= MINIMO_CUENTAS
      ? deducirMascara(codigos)
      : null;

    const estado: EstadoMascara =
      !codigos.length ? 'SIN_CATALOGO'
      : codigos.length < MINIMO_CUENTAS ? 'POCAS_CUENTAS'
      : !d?.mascara ? 'NO_DEDUCIBLE'
      : !conf ? 'SIN_CONFIGURAR'
      : conf === d.mascara ? 'COINCIDE'
      : 'DISCREPA';

    return {
      companyId: e.id, rfc: e.rfc, nombre, inicial: inicialDe(nombre),
      cuentas: codigos.length,
      configurada: conf,
      deducida: d?.mascara || null,
      certeza: d?.certeza || 0,
      confiable: !!d?.confiable,
      separador: d?.mascara ? d.separador : null,
      estado,
      /* Diagnosticar una empresa sin catálogo sólo enseña una pantalla vacía. */
      diagnosticable: codigos.length >= MINIMO_CUENTAS,
    };
  });

  /* El orden alfabético de verdad lo pone JS, no la base: la intercalación de
   * Postgres depende de cómo se creó el clúster, y en Render no es la misma que
   * aquí. Así la lista se ve igual en los dos lados. */
  return filas.sort((x, y) =>
    x.nombre.localeCompare(y.nombre, 'es', { sensitivity: 'base', numeric: true }));
}
