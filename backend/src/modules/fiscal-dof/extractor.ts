/**
 * extractor — lee los acuerdos de combustibles del DOF. Funciones PURAS sobre el
 * HTML que devuelve el SIDOF (`Nota.cadenaContenido`); se prueban con copias
 * reales en __fixtures__.
 *
 * Reglas:
 *   · Los importes se leen como TEXTO y nunca pasan por Number.
 *   · Las fechas salen como 'AAAA-MM-DD' sin zona horaria: son fechas fiscales.
 *   · Si algo no se encuentra exactamente una vez, es un ERROR de extraccion:
 *     no se adivina ni se rellena.
 *   · El HTML del DOF parte palabras ("Gasoli na"): los nombres se buscan sobre
 *     el texto sin ningun espacio.
 */

export type TipoPublicacion =
  'ESTIMULO_SEMANAL' | 'CUOTAS_IEPS_ANUAL' | 'FRONTERA_NORTE' | 'FRONTERA_SUR' | 'OTRO';
export type Combustible = 'DIESEL' | 'GASOLINA_MENOR_91' | 'GASOLINA_MAYOR_IGUAL_91';
export type CombustibleCuota = Combustible | 'NO_FOSILES';

export const COMBUSTIBLES: Combustible[] = ['DIESEL', 'GASOLINA_MENOR_91', 'GASOLINA_MAYOR_IGUAL_91'];

export const NOMBRE_COMBUSTIBLE: Record<CombustibleCuota, string> = {
  DIESEL: 'Diésel',
  GASOLINA_MENOR_91: 'Gasolina menor a 91 octanos',
  GASOLINA_MAYOR_IGUAL_91: 'Gasolina mayor o igual a 91 octanos',
  NO_FOSILES: 'Combustibles no fósiles',
};

/* ── Texto ─────────────────────────────────────────────────────────────── */

const ENTIDADES: Record<string, string> = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', uuml: 'ü',
  Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Ntilde: 'Ñ', Uuml: 'Ü',
  iexcl: '¡', iquest: '¿', ordm: 'º', ordf: 'ª', deg: '°', laquo: '«', raquo: '»',
  ndash: '–', mdash: '—', hellip: '…', ldquo: '"', rdquo: '"', lsquo: "'", rsquo: "'",
};

/** HTML -> texto plano legible (sin estilos ni etiquetas, espacios colapsados). */
export function textoDeHtml(html: string): string {
  return String(html || '')
    .replace(/<(style|script)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, e) => ENTIDADES[e] ?? m)
    .replace(/[\u00a0\s]+/g, ' ')
    .trim();
}

/** Sin acentos, minusculas, espacios colapsados. */
export function plano(s: string): string {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Como `plano`, pero sin NINGUN espacio: para buscar nombres partidos. */
export const compacto = (s: string): string => plano(s).replace(/\s+/g, '');

/* ── Clasificar una nota del indice del dia ────────────────────────────── */

const T_SEMANAL = 'acuerdo por el que se dan a conocer los porcentajes, los montos del estimulo fiscal y las cuotas disminuidas del impuesto especial sobre produccion y servicios';
const T_ANUAL = 'acuerdo por el que se actualizan las cuotas que se especifican en materia del impuesto especial sobre produccion y servicios';

/**
 * Tipo de la publicacion, o null si no tiene que ver con combustibles.
 * Lo que se parece pero no coincide va como OTRO: se guarda para revisarlo a
 * mano. Nada se descarta en silencio.
 */
export function clasificar(titulo: string, organismo: string | null | undefined): TipoPublicacion | null {
  if (!plano(organismo || '').includes('hacienda')) return null;
  const t = plano(titulo);
  if (t.startsWith(T_SEMANAL)) return 'ESTIMULO_SEMANAL';
  if (t.startsWith(T_ANUAL)) return 'CUOTAS_IEPS_ANUAL';
  if (t.includes('estimulos fiscales aplicables a la enajenacion de gasolinas en la region fronteriza')) {
    if (t.includes('estados unidos')) return 'FRONTERA_NORTE';
    if (t.includes('guatemala')) return 'FRONTERA_SUR';
    return 'OTRO';
  }
  const combustible = /combustible|gasolina|diesel/.test(t);
  if ((t.includes('estimulo') && combustible) || t.includes('cuotas disminuidas')
      || (t.includes('impuesto especial sobre produccion y servicios') && combustible)) return 'OTRO';
  return null;
}

/* ── Fechas ───────────────────────────────────────────────────────────── */

const MESES: Record<string, number> = {
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8,
  septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
};

function fechaIso(a: number, m: number, d: number): string | null {
  if (!a || !m || !d) return null;
  const dt = new Date(Date.UTC(a, m - 1, d));
  if (dt.getUTCFullYear() !== a || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** 'dd-mm-aaaa' (formato del SIDOF) -> 'aaaa-mm-dd'. */
export function fechaSidof(s: string): string | null {
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(s || '').trim());
  return m ? fechaIso(Number(m[3]), Number(m[2]), Number(m[1])) : null;
}

/** Dias entre dos fechas ISO, contando las dos puntas. */
export function diasInclusive(desde: string, hasta: string): number {
  return Math.round((Date.parse(hasta + 'T00:00:00Z') - Date.parse(desde + 'T00:00:00Z')) / 86400000) + 1;
}

const RX_PERIODO = /periodo comprendido del (\d{1,2})(?: de ([a-z]+)(?: de (\d{4}))?)? al (\d{1,2}) de ([a-z]+) de (\d{4})/g;

/** Todos los periodos que menciona el texto, como [inicio, fin] ISO. */
export function periodosDelTexto(p: string): Array<{ inicio: string | null; fin: string | null; literal: string }> {
  const out: Array<{ inicio: string | null; fin: string | null; literal: string }> = [];
  for (const m of p.matchAll(RX_PERIODO)) {
    const d1 = Number(m[1]); const d2 = Number(m[4]);
    const m2 = MESES[m[5]]; const a2 = Number(m[6]);
    const m1 = m[2] ? MESES[m[2]] : m2;
    const a1 = m[3] ? Number(m[3]) : (m1 > m2 ? a2 - 1 : a2);
    out.push({ inicio: m1 ? fechaIso(a1, m1, d1) : null, fin: m2 ? fechaIso(a2, m2, d2) : null, literal: m[0] });
  }
  return out;
}

/* ── Acuerdo semanal ──────────────────────────────────────────────────── */

export interface FilaSemanal {
  combustible: Combustible;
  combustibleDof: string;
  porcentaje: string;        // escala 0-100, tal cual el DOF ("47.12")
  estimulo: string;          // pesos por litro ("3.4698")
  cuotaDisminuida: string;
  complementario: string;
}

export interface ExtraccionSemanal {
  numeroAcuerdo: string | null;
  fechaInicio: string | null;
  fechaFin: string | null;
  filas: FilaSemanal[];
  errores: string[];
}

const PATRON: Record<Combustible, string> = {
  GASOLINA_MENOR_91: 'gasolinamenora91octanos',
  GASOLINA_MAYOR_IGUAL_91: 'gasolinamayoroiguala91octanos(?:ycombustiblesnofosiles)?',
  DIESEL: 'diesel',
};

function seccion(c: string, nombre: string, siguientes: string[]): string | null {
  const ini = new RegExp(`articulo${nombre}\\.(?=los|las)`).exec(c);
  if (!ini) return null;
  const resto = c.slice(ini.index + ini[0].length);
  let fin = resto.length;
  for (const s of siguientes) {
    const m = new RegExp(s).exec(resto);
    if (m && m.index < fin) fin = m.index;
  }
  return resto.slice(0, fin);
}

/** Valor de un combustible en una seccion. `pct` exige el signo %. */
function valor(sec: string, comb: Combustible, pct: boolean): { v: string | null; n: number } {
  const rx = new RegExp(`${PATRON[comb]}[\\.:]*\\$?(\\d{1,3}(?:,\\d{3})*(?:\\.\\d+)?)(%)?`, 'g');
  const vals: string[] = [];
  for (const m of sec.matchAll(rx)) {
    if (pct !== Boolean(m[2])) continue;
    // "gasolinamayoroiguala91..." tambien contiene "gasolina"; los patrones no
    // se pisan, pero "diesel" no debe tomar el 91 de otro renglon:
    vals.push(m[1].replace(/,/g, ''));
  }
  const unicos = [...new Set(vals)];
  return { v: unicos.length === 1 ? unicos[0] : null, n: vals.length };
}

export function extraerEstimuloSemanal(html: string): ExtraccionSemanal {
  const txt = textoDeHtml(html);
  const p = plano(txt);
  const c = compacto(txt);
  const errores: string[] = [];

  const num = /acuerdo(\d{1,4}\/\d{4})/.exec(c);
  const numeroAcuerdo = num ? num[1] : null;
  if (!numeroAcuerdo) errores.push('No encontré el número de acuerdo («ACUERDO NNN/AAAA»).');

  const periodos = periodosDelTexto(p);
  let fechaInicio: string | null = null; let fechaFin: string | null = null;
  if (!periodos.length) errores.push('No encontré el periodo («del … al … de … de …»).');
  else {
    const claves = new Set(periodos.map((x) => `${x.inicio}|${x.fin}`));
    if (claves.size > 1) errores.push(`El acuerdo menciona periodos distintos: ${periodos.map((x) => x.literal).join(' / ')}.`);
    else if (!periodos[0].inicio || !periodos[0].fin) errores.push(`El periodo no es una fecha válida: «${periodos[0].literal}».`);
    else { fechaInicio = periodos[0].inicio; fechaFin = periodos[0].fin; }
  }

  const fin = ['articulo(?:segundo|tercero|cuarto|quinto)\\.(?=los|las)', 'transitorio'];
  const secs = {
    porcentaje: seccion(c, 'primero', fin),
    estimulo: seccion(c, 'segundo', fin),
    cuotaDisminuida: seccion(c, 'tercero', fin),
    complementario: seccion(c, 'cuarto', fin),
  };
  const etiqueta: Record<keyof typeof secs, string> = {
    porcentaje: 'Artículo Primero (porcentaje)', estimulo: 'Artículo Segundo (monto por litro)',
    cuotaDisminuida: 'Artículo Tercero (cuota disminuida)', complementario: 'Artículo Cuarto (complementario)',
  };
  for (const k of Object.keys(secs) as Array<keyof typeof secs>) {
    if (!secs[k]) errores.push(`No encontré el ${etiqueta[k]}.`);
  }

  const filas: FilaSemanal[] = [];
  for (const comb of COMBUSTIBLES) {
    const fila: any = { combustible: comb, combustibleDof: NOMBRE_COMBUSTIBLE[comb] };
    if (comb === 'GASOLINA_MAYOR_IGUAL_91' && c.includes('gasolinamayoroiguala91octanosycombustiblesnofosiles')) {
      fila.combustibleDof = 'Gasolina mayor o igual a 91 octanos y combustibles no fósiles';
    }
    let completa = true;
    for (const k of Object.keys(secs) as Array<keyof typeof secs>) {
      const s = secs[k];
      if (!s) { completa = false; continue; }
      const r = valor(s, comb, k === 'porcentaje');
      if (r.v === null) {
        completa = false;
        errores.push(r.n === 0
          ? `${etiqueta[k]}: no encontré el renglón de ${NOMBRE_COMBUSTIBLE[comb]}.`
          : `${etiqueta[k]}: ${NOMBRE_COMBUSTIBLE[comb]} aparece con valores distintos.`);
      } else fila[k] = r.v;
    }
    if (completa) filas.push(fila as FilaSemanal);
  }
  return { numeroAcuerdo, fechaInicio, fechaFin, filas, errores };
}

/* ── Acuerdo anual de cuotas IEPS ─────────────────────────────────────── */

export interface ExtraccionCuotas {
  anio: number | null;
  vigenteDesde: string | null;
  filas: Array<{ combustible: CombustibleCuota; combustibleDof: string; cuota: string }>;
  errores: string[];
}

const PATRON_CUOTA: Array<[CombustibleCuota, string]> = [
  ['GASOLINA_MENOR_91', 'gasolinamenora91octanos'],
  ['GASOLINA_MAYOR_IGUAL_91', 'gasolinamayoroiguala91octanos'],
  ['DIESEL', 'diesel'],
  ['NO_FOSILES', 'combustiblesnofosiles'],
];

export function extraerCuotasAnuales(html: string): ExtraccionCuotas {
  const txt = textoDeHtml(html);
  const c = compacto(txt);
  const errores: string[] = [];

  // Articulo Segundo: combustibles automotrices (art. 2o., fr. I, inciso D LIEPS).
  const ini = /articulosegundo\.-/.exec(c);
  const sec = ini ? c.slice(ini.index, (() => {
    const f = /articulotercero\.-/.exec(c.slice(ini.index));
    return f ? ini.index + f.index : c.length;
  })()) : '';
  if (!sec) errores.push('No encontré el Artículo Segundo.');
  else if (!sec.includes('combustiblesautomotrices') || !sec.includes('incisod)')) {
    errores.push('El Artículo Segundo no es el de combustibles automotrices (inciso D).');
  }

  const anioM = /vigentesapartirdel1(?:o|°|º)?deenerode(\d{4})/.exec(sec);
  const anio = anioM ? Number(anioM[1]) : null;
  if (!anio) errores.push('No encontré desde cuándo rigen las cuotas («a partir del 1 de enero de AAAA»).');

  const filas: ExtraccionCuotas['filas'] = [];
  for (const [comb, pat] of PATRON_CUOTA) {
    const rx = new RegExp(`${pat}[\\.:]*(\\d+\\.\\d{2,6})pesosporlitro`, 'g');
    const vals = [...new Set([...sec.matchAll(rx)].map((m) => m[1]))];
    if (vals.length !== 1) {
      errores.push(vals.length ? `${NOMBRE_COMBUSTIBLE[comb]} aparece con cuotas distintas.`
        : `No encontré la cuota de ${NOMBRE_COMBUSTIBLE[comb]}.`);
      continue;
    }
    filas.push({ combustible: comb, combustibleDof: NOMBRE_COMBUSTIBLE[comb], cuota: vals[0] });
  }
  return { anio, vigenteDesde: anio ? `${anio}-01-01` : null, filas, errores };
}
