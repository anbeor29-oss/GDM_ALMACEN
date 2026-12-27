/**
 * dof-cliente — consulta el DOF a traves de la API JSON publica del SIDOF.
 *
 *   https://sidof.segob.gob.mx/dof/sidof/notas/{dd-mm-aaaa}        indice del dia
 *   https://sidof.segob.gob.mx/dof/sidof/notas/nota/{codigo}       una nota completa
 *   https://sidof.segob.gob.mx/dof/sidof/buscarNotas/titulo/...    busqueda por titulo
 *
 * La API no esta documentada oficialmente: se valida la forma de cada respuesta
 * y, si no se reconoce, falla de forma visible (ErrorFuente). UN ERROR DEL
 * PORTAL NUNCA SE CONVIERTE EN UN DATO.
 *
 * Cortesia con el servidor ajeno: solo HTTPS a hosts de la lista blanca, una
 * peticion por segundo como maximo, User-Agent generico (sin datos del cliente
 * ni del usuario) y se respeta robots.txt en cada corrida. Nunca se pide
 * dof.gob.mx/nota_detalle.php?..., que robots.txt prohibe: ese enlace es solo
 * para personas.
 */
import axios, { AxiosInstance } from 'axios';

export const HOST_SIDOF = 'https://sidof.segob.gob.mx';
const HOSTS = new Set(['sidof.segob.gob.mx', 'dof.gob.mx']);
export const USER_AGENT = 'GDM-NEXO/1.0 (consulta de publicaciones oficiales)';
export const ACCEPT = 'application/json, text/plain, */*';

export class ErrorFuente extends Error {
  constructor(msg: string) { super(msg); this.name = 'ErrorFuente'; }
}

export interface NotaIndice {
  codNota: number; titulo: string; fecha: string; codOrgaDos: string | null; edicion: 'MAT' | 'VES' | 'EXT';
}
export interface NotaCompleta extends NotaIndice { html: string; pagina: number | null }

export interface ClienteDof {
  notasDelDia(fechaIso: string): Promise<NotaIndice[]>;
  nota(codigo: number): Promise<NotaCompleta>;
  buscarPorTitulo(texto: string, pagina: number, tamanio: number): Promise<{ total: number; notas: NotaIndice[] }>;
}

/** Enlace para personas (no lo pide el robot). */
export const urlDof = (codigo: number, fechaIso: string): string =>
  `https://dof.gob.mx/nota_detalle.php?codigo=${codigo}&fecha=${fechaIso.split('-').reverse().join('/')}`;
export const urlSidof = (codigo: number): string => `${HOST_SIDOF}/notas/docFuente/${codigo}`;

/* ── robots.txt ───────────────────────────────────────────────────────── */

/** Reglas Disallow que aplican a todos los agentes (User-agent: *). */
export function reglasRobots(txt: string): string[] {
  const reglas: string[] = [];
  let aplica = false; let enGrupoDeAgentes = false;
  for (const crudo of String(txt || '').split(/\r?\n/)) {
    const linea = crudo.replace(/#.*/, '').trim();
    if (!linea) continue;
    const [k, ...r] = linea.split(':'); const v = r.join(':').trim(); const key = k.trim().toLowerCase();
    if (key === 'user-agent') {
      if (!enGrupoDeAgentes) aplica = false;
      enGrupoDeAgentes = true;
      if (v === '*' || v.toLowerCase().startsWith('gdm-nexo')) aplica = true;
    } else {
      enGrupoDeAgentes = false;
      if (key === 'disallow' && aplica && v) reglas.push(v);
    }
  }
  return reglas;
}

export const permitido = (ruta: string, reglas: string[]): boolean =>
  !reglas.some((r) => ruta.startsWith(r.replace(/\*$/, '')));

/* ── Forma de las respuestas ──────────────────────────────────────────── */

function notaDeIndice(n: any, edicion: NotaIndice['edicion']): NotaIndice | null {
  const cod = Number(n?.codNota);
  if (!Number.isSafeInteger(cod) || cod <= 0 || typeof n?.titulo !== 'string') return null;
  return { codNota: cod, titulo: n.titulo, fecha: String(n.fecha || ''), codOrgaDos: n.codOrgaDos ?? null, edicion };
}

export function leerIndiceDelDia(j: any): NotaIndice[] {
  if (!j || j.messageCode !== 200) throw new ErrorFuente(`El SIDOF no contestó OK (messageCode ${j?.messageCode ?? '—'}).`);
  const grupos: Array<[string, NotaIndice['edicion']]> = [
    ['NotasMatutinas', 'MAT'], ['NotasVespertinas', 'VES'], ['NotasExtraordinarias', 'EXT']];
  const out: NotaIndice[] = [];
  for (const [k, ed] of grupos) {
    if (!Array.isArray(j[k])) throw new ErrorFuente(`La respuesta del SIDOF no trae «${k}»: cambió la forma de la API.`);
    for (const n of j[k]) { const x = notaDeIndice(n, ed); if (x) out.push(x); }
  }
  return out;
}

export function leerNota(j: any, codigo: number): NotaCompleta {
  if (!j || j.messageCode !== 200 || !j.Nota) throw new ErrorFuente(`El SIDOF no devolvió la nota ${codigo}.`);
  const n = j.Nota;
  if (Number(n.codNota) !== codigo) throw new ErrorFuente(`Pedí la nota ${codigo} y el SIDOF devolvió la ${n.codNota}.`);
  if (typeof n.cadenaContenido !== 'string' || n.cadenaContenido.length < 200) {
    throw new ErrorFuente(`La nota ${codigo} viene sin contenido.`);
  }
  const ed = ['MAT', 'VES', 'EXT'].includes(n.codEdicion) ? n.codEdicion : 'MAT';
  return {
    codNota: codigo, titulo: String(n.titulo || ''), fecha: String(n.fecha || ''), codOrgaDos: n.codOrgaDos ?? null,
    edicion: ed, html: n.cadenaContenido, pagina: Number.isFinite(Number(n.pagina)) ? Number(n.pagina) : null,
  };
}

/* ── Cliente real ─────────────────────────────────────────────────────── */

export function crearClienteSidof(opts: { http?: AxiosInstance; pausaMs?: number } = {}): ClienteDof {
  const http = opts.http || axios.create({ timeout: 30000 });
  const pausa = opts.pausaMs ?? 1100;
  let ultima = 0;
  let reglas: string[] | null = null;

  async function pedir(ruta: string): Promise<any> {
    const url = new URL(ruta, HOST_SIDOF);
    if (url.protocol !== 'https:' || !HOSTS.has(url.hostname)) throw new ErrorFuente(`No voy a abrir ${url.href}: no es del DOF.`);
    if (reglas === null) {
      const r = await esperar(() => http.get(`${HOST_SIDOF}/robots.txt`, {
        headers: { 'User-Agent': USER_AGENT }, responseType: 'text', validateStatus: (s) => s === 200 || s === 404,
      })).catch((e) => { throw new ErrorFuente(`No pude leer robots.txt del SIDOF (${e?.message || e}).`); });
      reglas = r.status === 404 ? [] : reglasRobots(String(r.data || ''));
    }
    if (!permitido(url.pathname + url.search, reglas)) throw new ErrorFuente(`robots.txt del SIDOF no permite ${url.pathname}.`);
    // El SIDOF contesta «application/json;charset=UTF-8» pero RECHAZA con 406 un
    // Accept: application/json estricto (visto el 27/12/2026). Se manda el Accept
    // de un navegador; que sea JSON se comprueba abajo, no se confía en la cabecera.
    const res = await esperar(() => http.get(url.href, {
      headers: { 'User-Agent': USER_AGENT, Accept: ACCEPT }, responseType: 'json', validateStatus: () => true,
    })).catch((e) => { throw new ErrorFuente(`El SIDOF no respondió (${e?.code || e?.message || e}).`); });
    if (res.status !== 200) throw new ErrorFuente(`El SIDOF contestó HTTP ${res.status} en ${url.pathname}.`);
    if (typeof res.data !== 'object' || res.data === null) throw new ErrorFuente(`El SIDOF no devolvió JSON en ${url.pathname}.`);
    return res.data;
  }

  async function esperar<T>(fn: () => Promise<T>): Promise<T> {
    const falta = ultima + pausa - Date.now();
    if (falta > 0) await new Promise((r) => setTimeout(r, falta));
    try { return await fn(); } finally { ultima = Date.now(); }
  }

  return {
    async notasDelDia(fechaIso) {
      const [a, m, d] = fechaIso.split('-');
      return leerIndiceDelDia(await pedir(`/dof/sidof/notas/${d}-${m}-${a}`));
    },
    async nota(codigo) {
      return leerNota(await pedir(`/dof/sidof/notas/nota/${codigo}`), codigo);
    },
    async buscarPorTitulo(texto, pagina, tamanio) {
      const j = await pedir(`/dof/sidof/buscarNotas/titulo/${encodeURIComponent(texto)}/${pagina}/${tamanio}/fecha/desc`);
      if (j.messageCode !== 200 || !Array.isArray(j.Notas)) throw new ErrorFuente('La búsqueda del SIDOF no devolvió «Notas».');
      return {
        total: Number(j.totalRegistros) || 0,
        notas: j.Notas.map((n: any) => notaDeIndice(n, 'MAT')).filter(Boolean) as NotaIndice[],
      };
    },
  };
}
