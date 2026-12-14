/**
 * Subcuentas por tercero — el número contable de cada cliente/proveedor.
 *
 * Bajo la cuenta de control (105.01 Clientes nacionales / 105.02 extranjeros;
 * 201.01 Proveedores nacionales / 201.02 extranjeros) se crea una subcuenta por
 * tercero con la máscara 000-00-000: del control `105.01` nace `105-01-001`,
 * `105-01-002`, … El `tercero_rfc` la amarra a su cliente/proveedor: por eso no
 * se duplica y la póliza sabe cuál usar.
 *
 * Nacional o extranjero se decide por el RFC (los extranjeros llevan el genérico
 * `XEXX010101000`). Al nacer la primera subcuenta, el control deja de recibir
 * movimientos: la hoja es el tercero.
 */
import { query } from '../../config/database';
import { asignarAgrupadorFaltante } from './catalogo.service';
import { normalizarNombreFiscal } from '../../utils/nombre-fiscal';

const AGRUP = {
  cliente: { nacional: '105.01', extranjero: '105.02' },
  proveedor: { nacional: '201.01', extranjero: '201.02' },
} as const;

const esExtranjero = (rfc: string) => /^XEXX/i.test(rfc || '');
const agrupadorDe = (tipo: 'cliente' | 'proveedor', rfc: string) =>
  AGRUP[tipo][esExtranjero(rfc) ? 'extranjero' : 'nacional'];

// Normaliza un nombre para comparar: mayúsculas, sin acentos, SIN puntuación
// (comas/puntos) y espacios colapsados. Así «VALENZUELA DELFIN, SA DE CV» empata con
// «VALENZUELA DELFIN SA DE CV».
const norm = (s: string) => (s || '').toUpperCase().normalize('NFD')
  .replace(/[̀-ͯ]/g, '').replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
// Nombre con las PALABRAS ordenadas: empata «ADRIANA DELGADO FIGUEROA» (como viene
// en el CFDI) con «DELGADO FIGUEROA ADRIANA» (como suele venir en CONTPAQi). Sin
// esto, el mismo tercero con el orden cambiado se ligaba mal y nacía un duplicado.
const normSorted = (s: string) => norm(s).split(' ').filter(Boolean).sort().join(' ');

function anchosDeMascara(m?: string | null): number[] | null {
  if (!m) return null;
  const a = (m.match(/#+/g) || []).map((g) => g.length);
  return a.length >= 2 ? a : null;
}

/**
 * El siguiente código de una subcuenta de tercero bajo su control.
 *
 * CON máscara (y control numérico que cuadra la longitud): rellena el ÚLTIMO
 * segmento como el catálogo del respaldo — control `1-10-25-000` da `1-10-25-001`,
 * `1-10-25-002`… en vez del viejo `1-10-25-000-001` (guion, un segmento de más).
 * Si se llena el segmento (>999 con 3 dígitos) o no hay máscara, cae al `<control>-NNN`.
 * `usados` trae TODOS los códigos de la empresa (para no chocar); el llamador le
 * agrega el nuevo tras usarlo.
 */
/**
 * El separador que usa UN CÓDIGO ya escrito: '105.01' → '.', '1-10-25-000' → '-'.
 * Sin separador a la vista (p. ej. '11025000') devuelve el que diga la máscara,
 * y si tampoco hay, el guión de siempre. Se mira el código ANTES que la máscara
 * porque el catálogo es el hecho y la máscara es la configuración: cuando no
 * coinciden, manda lo que ya está escrito.
 */
function separadorDeCodigo(codigo: string, mascara?: string | null): string {
  const m = String(codigo || '').match(/[^0-9A-Za-z]/);
  if (m) return m[0];
  const s = String(mascara || '').replace(/#/g, '').trim();
  return s ? s[0] : '-';
}

/* Exportada para poder PROBARLA de verdad. Una prueba que copia la
 * implementacion no prueba nada: sigue en verde aunque el original cambie. */
export function codigoSiguienteTercero(control: any, mascara: string | null, usados: Set<string>): string {
  const code = String(control.codigo);
  const anchos = anchosDeMascara(mascara);
  const total = anchos ? anchos.reduce((a, b) => a + b, 0) : 0;
  // Prefijo del MAYOR en puro dígito. Le quitamos separadores y cualquier sufijo
  // «-NNN» heredado del formato viejo, y tomamos los primeros `total` dígitos: así
  // el control valga 1-10-25-000, 11025000 o incluso el mal formado 11025001-076,
  // SIEMPRE sale el mismo prefijo (11025) y el hueco es 1-10-25-0XX —nunca el
  // segmento de más 1-10-25-001-0XX que reportó el usuario—.
  const soloDig = code.replace(/\D/g, '');
  if (anchos && total > 0 && soloDig.length >= total) {
    const W = anchos[anchos.length - 1];
    const pref = soloDig.slice(0, total - W);          // «11025»
    const maxN = Math.pow(10, W) - 1;
    // RELLENA HUECOS: el PRIMER número libre de la secuencia (001, 002, 003…), no el
    // siguiente al mayor. Así una alta nueva ocupa el hueco que dejó un tercero dado
    // de baja y sólo crece al final cuando ya no hay huecos. (Pedido del usuario.)
    /* Y el resultado se escribe COMO ESTÁ ESCRITO EL CONTROL. El cálculo se hace
     * en dígitos pelados —es lo que permite que el control valga `1-10-25-000`,
     * `11025000` o el mal formado `11025001-076` y siempre salga el mismo
     * prefijo— pero devolver los dígitos pelados metería `11025001` en un
     * catálogo escrito `1-10-25-000`. Si el control no trae separador, tampoco
     * lo lleva el hijo: cada catálogo sigue siendo consistente consigo mismo. */
    const sep = String(control.codigo).match(/[^0-9A-Za-z]/) ? separadorDeCodigo(String(control.codigo), mascara) : '';
    const vestir = (d: string) => {
      if (!sep) return d;
      let i = 0;
      return anchos.map((w) => d.slice(i, i += w)).join(sep);
    };
    for (let n = 1; n <= maxN; n++) {
      const cod = vestir(pref + String(n).padStart(W, '0'));
      if (!usados.has(cod)) return cod;
    }
  }
  /* Fallback SÓLO sin máscara numérica utilizable: <control><sep>NNN, rellenando
   * el primer sufijo libre.
   *
   * EL SEPARADOR SALE DEL CONTROL, NO SE INVENTA. Antes se forzaba el guión
   * (`code.replace(/\./g, '-')`), y en un catálogo escrito con PUNTOS —que es
   * como viene el del SAT: 101, 105.01, 105.02— el cliente nuevo salía
   * `105-01-001` entre 684 cuentas con punto. La jerarquía quedaba bien y el
   * catálogo, revuelto. Pasaba incluso con la máscara de puntos bien puesta,
   * porque este camino nunca la miraba.
   *
   * Continuar la estructura que ya existe es la regla: el hijo de `105.01` es
   * `105.01.001`, y el de `1-10-25-000` lleva guión. */
  for (let n = 1; ; n++) {
    const cod = `${code}${separadorDeCodigo(code)}${String(n).padStart(3, '0')}`;
    if (!usados.has(cod)) return cod;
  }
}

/** ¿El código YA está en el formato de máscara de su control (mismo largo, numérico,
 *  mismo prefijo)? Sin máscara no se fuerza (devuelve true). Sirve para NO renumerar
 *  los que ya están bien y sí los que quedaron con guion (`1-10-25-000-001`). */
function esFormatoMascara(codigo: string, control: any, mascara: string | null): boolean {
  const anchos = anchosDeMascara(mascara);
  const cc = String(control.codigo);
  if (!(anchos && /^\d+$/.test(cc) && anchos.reduce((a, b) => a + b, 0) === cc.length)) return true;
  const W = anchos[anchos.length - 1];
  const pref = cc.slice(0, cc.length - W);
  const c = String(codigo);
  return c.length === cc.length && /^\d+$/.test(c) && c.slice(0, pref.length) === pref;
}

/* Máscara por defecto para NUMERAR terceros cuando la empresa no tiene una fijada.
 * Sin máscara, `codigoSiguienteTercero` no sabe el ancho del último segmento y caía
 * al formato viejo `<control>-NNN` → `1-10-25-001-076` (el segmento de 3 dígitos de
 * más que reportó el usuario). Con este default numera `1-10-25-076` aunque nadie
 * haya puesto la máscara. Es SÓLO para numerar; el DESPLIEGUE bonito sigue pidiendo
 * que se fije la máscara de la empresa en Catálogo de cuentas. */
const MASCARA_DEFAULT = '#-##-##-###';
async function mascaraDe(companyId: string): Promise<string> {
  const r = await query<any>('SELECT mascara_cuenta FROM companies WHERE id=$1', [companyId]);
  return r.rows[0]?.mascara_cuenta || MASCARA_DEFAULT;
}
async function codigosUsados(companyId: string): Promise<Set<string>> {
  const r = await query<any>('SELECT codigo FROM accounting_accounts WHERE company_id=$1', [companyId]);
  return new Set<string>(r.rows.map((x: any) => String(x.codigo)));
}

async function cuentaControl(companyId: string, agrupador: string, mascara?: string | null) {
  /* El control verdadero es el MAYOR «redondo» del rubro: el que termina en ceros
   * en el último segmento de la máscara (1-10-25-000 para clientes, 2-10-10-000
   * para proveedores). Esa preferencia va PRIMERO —arriba de acumulativa y de
   * rubro— porque el respaldo a veces deja el mayor como afectable y convierte por
   * error a un tercero (1-10-25-001) en «control» al colgarle subcuentas; sin este
   * orden ganaba 1-10-25-001 y numeraba 1-10-25-001-001. Luego: acumulativa (no
   * hoja), mismo rubro (1xx cliente / 2xx proveedor) y código ASC como desempate. */
  const anchos = anchosDeMascara(mascara ?? null);
  const W = anchos ? anchos[anchos.length - 1] : 0;
  /* Se busca el control por el agrupador ESPECÍFICO (105.01) Y por su PADRE (105):
   * el MAYOR de clientes suele venir con el agrupador padre (1-10-25-000 = 105) y
   * los terceros con el específico (105.01). Si sólo se pidiera 105.01, no se vería
   * el mayor 1-10-25-000 y ganaba una cuenta suelta con 105.01 (1-10-02-074),
   * mandando a los clientes a 1-10-02-### —el bug que reportó el usuario—. */
  const agrupPadre = agrupador.includes('.') ? agrupador.split('.')[0] : agrupador;
  const params: any[] = [companyId, agrupador, agrupPadre];
  const orden: string[] = [];
  if (W > 0) {
    params.push('0'.repeat(W));
    orden.push(`(a.codigo ~ '^[0-9]+$' AND RIGHT(a.codigo, ${W}) = $4) DESC`); // el mayor «redondo» (…-000) primero
  }
  // El que YA tiene más terceros colgando es el control real en uso; así, entre dos
  // candidatos, gana el establecido y no una cuenta suelta.
  orden.push('(SELECT COUNT(*) FROM accounting_accounts h WHERE h.parent_id=a.id AND h.tercero_rfc IS NOT NULL) DESC');
  orden.push('(a.permite_movimientos = false) DESC');       // un control acumula, no es hoja
  orden.push('(LEFT(a.codigo, 1) = LEFT($2, 1)) DESC');     // mismo rubro: 1xx cliente / 2xx proveedor
  orden.push('a.codigo ASC');
  orden.push('a.nivel ASC');
  const r = await query<any>(
    `SELECT a.*, (SELECT COUNT(*) FROM accounting_accounts h WHERE h.parent_id = a.id) AS hijos
       FROM accounting_accounts a
      WHERE a.company_id=$1 AND a.codigo_agrupador IN ($2, $3) AND a.tercero_rfc IS NULL
      ORDER BY ${orden.join(', ')}
      LIMIT 1`, params);
  return r.rows[0] || null;
}

export type SubcuentaResuelta = { id: string; codigo: string; creada: boolean } | { error: string };

/** Encuentra (o crea) la subcuenta del tercero bajo su cuenta de control. */
export async function resolverOCrearSubcuentaTercero(
  companyId: string, tipo: 'cliente' | 'proveedor', rfc: string, nombre: string,
  ctx?: { mascara: string | null; usados: Set<string> }
): Promise<SubcuentaResuelta> {
  const rfcU = (rfc || '').toUpperCase().trim();
  if (!rfcU) return { error: 'sin RFC' };

  const mascara = ctx ? ctx.mascara : await mascaraDe(companyId);
  const agrup = agrupadorDe(tipo, rfcU);
  const rubroAgr = tipo === 'cliente' ? ['105.01', '105.02'] : ['201.01', '201.02'];
  const control = await cuentaControl(companyId, agrup, mascara);
  if (!control) return { error: `falta la cuenta de control (agrupador ${agrup})` };

  /* ¿YA existe la subcuenta de este tercero? Se busca por RFC en TODO el rubro
   * (105.xx cliente / 201.xx proveedor), NO sólo bajo el control de hoy: al subir
   * un SEGUNDO respaldo, `cuentaControl` puede elegir un control distinto y, si sólo
   * mirara `parent_id`, no encontraría la que creó el primer respaldo y la
   * DUPLICARÍA. Prefiere la que cuelga del control actual si hay varias. */
  const ya = await query<any>(
    `SELECT id, codigo FROM accounting_accounts
      WHERE company_id=$1 AND tercero_rfc=$3
        AND (parent_id=$2 OR codigo_agrupador = ANY($4))
      ORDER BY (parent_id=$2) DESC, codigo ASC LIMIT 1`,
    [companyId, control.id, rfcU, rubroAgr]);
  if (ya.rows[0]) return { id: ya.rows[0].id, codigo: ya.rows[0].codigo, creada: false };

  // Antes de INVENTAR: si el respaldo ya trajo la cuenta del tercero, se LIGA esa
  // —con su código real del respaldo— en vez de crear un 105-01-00x nuevo. Es la
  // base del catálogo que el usuario pidió respetar: si el cliente ya está en el
  // catálogo importado, se usa ESE número, no uno alfabético nuevo (evita las
  // duplicidades ADRIANA 1-10-25-065 vs 1-10-25-001-076 que reportó).
  //
  // Se busca una hoja SIN RFC con el mismo nombre entre las candidatas del rubro:
  // no sólo las del agrupador exacto (105.01) —que muchas cuentas del respaldo NO
  // traen— sino también las que cuelgan bajo el MAYOR del control (mismo prefijo
  // 1-10-25…), que es donde el respaldo dejó a los clientes.
  const nombreNorm = norm(nombre);
  if (nombreNorm) {
    const anchos = anchosDeMascara(mascara);
    const totalM = anchos ? anchos.reduce((a, b) => a + b, 0) : 0;
    const digCtrl = String(control.codigo).replace(/\D/g, '');
    const prefMayor = (anchos && totalM > 0 && digCtrl.length >= totalM)
      ? digCtrl.slice(0, totalM - anchos[anchos.length - 1]) : null;   // «11025»
    const cand = await query<any>(
      `SELECT id, codigo, nombre FROM accounting_accounts
        WHERE company_id=$1 AND tercero_rfc IS NULL AND permite_movimientos=true AND id<>$3
          AND (codigo_agrupador=$2 OR ($4 <> '' AND codigo LIKE $4))`,
      [companyId, agrup, control.id, prefMayor ? prefMayor + '%' : '']);
    // Primero por nombre EXACTO (ya normalizado); si no, por nombre con las palabras
    // ordenadas (mismo tercero con apellidos y nombre en distinto orden).
    const nombreSorted = normSorted(nombre);
    const hit = cand.rows.find((c: any) => norm(c.nombre) === nombreNorm)
             || cand.rows.find((c: any) => normSorted(c.nombre) === nombreSorted);
    if (hit) {
      /* Al LIGAR una cuenta del respaldo se le pone el agrupador específico si venía
       * vacío o con el del RUBRO (105/201, heredado del padre). Un agrupador
       * específico ya puesto NO se pisa: puede ser deliberado (p. ej. 105.02). */
      await query(
        `UPDATE accounting_accounts SET tercero_rfc=$2, requiere_tercero=false,
           codigo_agrupador = CASE
             WHEN codigo_agrupador IS NULL OR codigo_agrupador = '' OR codigo_agrupador = $4
               THEN $3 ELSE codigo_agrupador END
         WHERE id=$1`,
        [hit.id, rfcU, agrup, agrup.split('.')[0]]);
      return { id: hit.id, codigo: hit.codigo, creada: false };
    }
  }

  // Siguiente número: en formato de la MÁSCARA (1-10-25-001, 1-10-25-002…), como
  // el catálogo del respaldo — no el viejo <control>-NNN (un segmento de más).
  const usados = ctx?.usados ?? await codigosUsados(companyId);
  const codigo = codigoSiguienteTercero(control, mascara, usados);
  usados.add(codigo);

  const ins = await query<any>(
    `INSERT INTO accounting_accounts
       (company_id, parent_id, codigo, nombre, codigo_agrupador, tipo, naturaleza,
        es_complementaria, nif_norma, nivel, permite_movimientos, requiere_tercero, tercero_rfc)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true,false,$11)
     RETURNING id, codigo`,
    /* El agrupador es el ESPECÍFICO del tercero (105.01/105.02 · 201.01/201.02), NO el
     * del control. El mayor lleva el de RUBRO (105 Clientes / 201 Proveedores) y sus
     * hijos el específico —la misma regla que declara el mapeador (`hijos`)—. Heredar
     * el del control hacía nacer al tercero con 105/201 y entonces quedaba INVISIBLE
     * para todo lo que filtra por el específico: la pantalla de subcuentas, los saldos
     * por cliente (cuentas por cobrar), la captura en el catálogo de terceros y la
     * propia «Reorganizar terceros». */
    [companyId, control.id, codigo, (nombre || rfcU).slice(0, 250), agrup,
     control.tipo, control.naturaleza, control.es_complementaria, control.nif_norma,
     (control.nivel || 1) + 1, rfcU]);

  await query(
    `UPDATE accounting_accounts SET permite_movimientos=false WHERE id=$1 AND permite_movimientos=true`,
    [control.id]);

  return { id: ins.rows[0].id, codigo: ins.rows[0].codigo, creada: true };
}

/** Guarda (espeja) el código de la subcuenta en el expediente del tercero. */
async function guardarCuentaEnTercero(
  companyId: string, tipo: 'cliente' | 'proveedor', rfc: string, codigo: string
): Promise<void> {
  const rolCol = tipo === 'cliente' ? 'es_cliente' : 'es_proveedor';
  await query(
    `UPDATE customers SET cuenta_contable=$3
      WHERE company_id=$1 AND UPPER(rfc)=UPPER($2) AND ${rolCol}=true`,
    [companyId, rfc, codigo]);
}

/**
 * Corrige el AGRUPADOR de las subcuentas de tercero que quedaron con el del PADRE.
 *
 * El mayor lleva el agrupador de RUBRO (105 Clientes / 201 Proveedores) y sus hijos el
 * ESPECÍFICO (105.01/105.02 · 201.01/201.02). Las subcuentas que creó el motor de
 * pólizas heredaban el del control, así que cuando el control venía con 105/201 —lo
 * normal: el mayor del respaldo trae el agrupador padre— el tercero nacía con 105/201 y
 * quedaba fuera de TODO lo que filtra por el específico: `listarSubcuentasTercero`,
 * `saldosPorCliente` (cuentas por cobrar), `capturarTercerosEnCatalogo`,
 * `reorganizarTerceros` y el enlace `customers.cuenta_contable`.
 *
 * Sólo toca cuentas con `tercero_rfc`: son terceros sin ambigüedad y un control NUNCA
 * lo tiene, así que el mayor no se puede «promover» por error. Nacional o extranjero se
 * decide por el RFC, igual que al crearlas.
 */
export async function normalizarAgrupadorTerceros(
  companyId: string,
): Promise<{ corregidas: number }> {
  const r = await query(
    `UPDATE accounting_accounts a
        SET codigo_agrupador = CASE
              WHEN a.codigo_agrupador = $2
                THEN (CASE WHEN UPPER(a.tercero_rfc) LIKE 'XEXX%' THEN $3 ELSE $4 END)
                ELSE (CASE WHEN UPPER(a.tercero_rfc) LIKE 'XEXX%' THEN $5 ELSE $6 END)
            END,
            updated_at = NOW()
      WHERE a.company_id = $1
        AND a.tercero_rfc IS NOT NULL
        AND a.codigo_agrupador IN ($2, $7)`,
    [companyId, '105', AGRUP.cliente.extranjero, AGRUP.cliente.nacional,
     AGRUP.proveedor.extranjero, AGRUP.proveedor.nacional, '201']);
  return { corregidas: r.rowCount || 0 };
}

/**
 * Da de alta la subcuenta de cada tercero que aún no la tenga, tomando los RFC
 * de DOS fuentes: los comprobantes (emitidos→clientes por receptor;
 * recibidos→proveedores por emisor) Y el CATÁLOGO de terceros (customers con el
 * rol correspondiente). Así un proveedor capturado a mano —sin factura todavía—
 * también obtiene su número. El código se espeja en customers.cuenta_contable.
 */
export async function generarSubcuentasDeComprobantes(
  companyId: string, direccion: 'emitidos' | 'recibidos'
): Promise<{ creadas: number; existentes: number; errores: Array<{ rfc: string; motivo: string }> }> {
  // NO se renumera nada: se RESPETA el número que cada cuenta trae del respaldo.
  // Sólo se rellena el AGRUPADOR del SAT que falte (heredado del padre): sin él, la
  // cuenta del respaldo (105.01 cliente / 201.xx proveedor) no se reconocía como
  // tercero y se inventaba un número nuevo —el 1-10-25-001-076—. Con el agrupador
  // puesto, el enlace de abajo encuentra la cuenta REAL del respaldo y la liga.
  try { await asignarAgrupadorFaltante(companyId); } catch { /* no crítico */ }
  /* …y DESPUÉS se corrige el que haya quedado con el del rubro (105/201): la herencia
   * de arriba copia el del padre tal cual, y un tercero debe llevar el específico. */
  try { await normalizarAgrupadorTerceros(companyId); } catch { /* no crítico */ }

  const esCliente = direccion === 'emitidos';
  const tipo = esCliente ? 'cliente' : 'proveedor';
  const colRfc = esCliente ? 'rfc_receptor' : 'rfc_emisor';
  const colNom = esCliente ? 'nombre_receptor' : 'nombre_emisor';
  const rolCol = esCliente ? 'es_cliente' : 'es_proveedor';

  // Fuente 1: los comprobantes. Fuente 2: el catálogo de terceros.
  const deCfdi = await query<any>(
    `SELECT DISTINCT ON (${colRfc}) ${colRfc} AS rfc, ${colNom} AS nombre
       FROM cfdi_recibidos
      WHERE company_id=$1 AND direccion=$2 AND ${colRfc} IS NOT NULL AND ${colRfc} <> ''
      ORDER BY ${colRfc}, fecha_emision DESC`,
    [companyId, direccion]);
  const deCatalogo = await query<any>(
    `SELECT rfc, business_name AS nombre FROM customers
      WHERE company_id=$1 AND ${rolCol}=true AND rfc IS NOT NULL AND rfc <> ''`,
    [companyId]);

  // Unir por RFC; el nombre del catálogo (más completo/curado) gana si existe.
  const porRfc = new Map<string, string>();
  for (const row of deCfdi.rows) porRfc.set(String(row.rfc).toUpperCase().trim(), row.nombre);
  for (const row of deCatalogo.rows) porRfc.set(String(row.rfc).toUpperCase().trim(), row.nombre);

  // Máscara + códigos usados UNA vez (no por tercero): así la numeración va en el
  // formato del catálogo y no choca entre sí dentro del mismo lote.
  const ctx = { mascara: await mascaraDe(companyId), usados: await codigosUsados(companyId) };

  let creadas = 0, existentes = 0;
  const errores: Array<{ rfc: string; motivo: string }> = [];
  for (const [rfc, nombre] of porRfc) {
    const res = await resolverOCrearSubcuentaTercero(companyId, tipo, rfc, nombre, ctx);
    if ('error' in res) { errores.push({ rfc, motivo: res.error }); continue; }
    await guardarCuentaEnTercero(companyId, tipo, rfc, res.codigo);
    if (res.creada) creadas++; else existentes++;
  }
  return { creadas, existentes, errores };
}

/**
 * Las subcuentas de CLIENTE (105.01/105.02) o PROVEEDOR (201.01/201.02) que existen
 * en el CATÁLOGO DE CUENTAS: TODAS las cuentas de detalle (hoja) bajo esos
 * agrupadores, tengan o no RFC amarrado. Así, al importar un respaldo, los clientes
 * y proveedores del catálogo aparecen de una vez (aunque todavía no tengan su RFC);
 * las que ya lo tienen lo muestran. Antes se exigía `tercero_rfc IS NOT NULL` y el
 * catálogo importado salía vacío.
 */
export async function listarSubcuentasTercero(companyId: string, tipo: 'cliente' | 'proveedor') {
  const agrups = tipo === 'cliente' ? ['105.01', '105.02'] : ['201.01', '201.02'];
  // El RFC sale de la cuenta si lo trae amarrado (tercero_rfc); si no —muchas del
  // respaldo lo tienen NULL—, se rellena por NOMBRE desde el catálogo de terceros,
  // que es donde ya existe. Así la pantalla deja de salir con el RFC vacío.
  const r = await query<any>(
    `SELECT a.id, a.codigo, a.nombre, a.codigo_agrupador,
            COALESCE(a.tercero_rfc,
              (SELECT cu.rfc FROM customers cu
                 WHERE cu.company_id = a.company_id AND cu.deleted_at IS NULL
                   AND UPPER(TRIM(cu.business_name)) = UPPER(TRIM(a.nombre))
                 ORDER BY cu.rfc LIMIT 1)) AS tercero_rfc
       FROM accounting_accounts a
      WHERE a.company_id=$1 AND a.codigo_agrupador = ANY($2)
        AND a.permite_movimientos = true
      ORDER BY a.codigo`, [companyId, agrups]);
  return r.rows;
}

/**
 * Saldos por CLIENTE (cuentas por cobrar) desde la CONTABILIDAD: el neto de cada
 * subcuenta de cliente (105.01/105.02) = cargos (ventas) − abonos (cobros). Se
 * alimenta de TODO lo contabilizado —facturas de NEXO Y XML descargados del SAT—,
 * por eso importan las descargas. Sólo los que deben (saldo > 0); el nombre sale
 * del catálogo de clientes si está, si no del de la subcuenta.
 */
export async function saldosPorCliente(companyId: string) {
  const r = await query<any>(
    `SELECT a.id, a.codigo, a.tercero_rfc,
            COALESCE(NULLIF(TRIM(cu.business_name), ''), a.nombre) AS cliente,
            (COALESCE(SUM(jl.cargo),0) - COALESCE(SUM(jl.abono),0))::float AS saldo
       FROM accounting_accounts a
       LEFT JOIN journal_lines jl ON jl.account_id = a.id
       LEFT JOIN customers cu ON cu.company_id = a.company_id AND UPPER(cu.rfc) = UPPER(a.tercero_rfc)
      WHERE a.company_id = $1
        AND a.codigo_agrupador IN ('105.01','105.02')
        AND a.tercero_rfc IS NOT NULL
      GROUP BY a.id, a.codigo, a.tercero_rfc, cu.business_name, a.nombre
      HAVING (COALESCE(SUM(jl.cargo),0) - COALESCE(SUM(jl.abono),0)) > 0.005
      ORDER BY saldo DESC`, [companyId]);
  const total = r.rows.reduce((s: number, x: any) => s + Number(x.saldo || 0), 0);
  return { clientes: r.rows, total, cuantos: r.rows.length };
}

/** Captura/override manual del código de una subcuenta de tercero (respaldos). */
export async function fijarCodigoSubcuenta(
  companyId: string, id: string, nuevoCodigo: string
): Promise<{ codigo: string } | { error: string }> {
  const cod = (nuevoCodigo || '').trim().slice(0, 30);
  if (!cod) return { error: 'el código no puede ir vacío' };
  const dup = await query<any>(
    `SELECT 1 FROM accounting_accounts WHERE company_id=$1 AND codigo=$2 AND id<>$3`, [companyId, cod, id]);
  if (dup.rows[0]) return { error: `ya existe una cuenta con el código ${cod}` };
  const r = await query<any>(
    `UPDATE accounting_accounts SET codigo=$3, updated_at=NOW()
      WHERE id=$1 AND company_id=$2 AND tercero_rfc IS NOT NULL
      RETURNING codigo, tercero_rfc`, [id, companyId, cod]);
  if (!r.rows[0]) return { error: 'no se encontró la subcuenta' };
  // Espeja el nuevo código en el expediente del tercero (si está en el catálogo).
  if (r.rows[0].tercero_rfc) {
    await query(
      `UPDATE customers SET cuenta_contable=$3 WHERE company_id=$1 AND UPPER(rfc)=UPPER($2)`,
      [companyId, r.rows[0].tercero_rfc, r.rows[0].codigo]);
  }
  return { codigo: r.rows[0].codigo };
}

/**
 * Reorganiza los terceros MAL COLOCADOS: cada cuenta con agrupador de tercero
 * (105.xx cliente / 201.xx proveedor) que sea HOJA y NO cuelgue del control
 * correcto —o que cuelgue de él pero con número viejo de guion— se MUEVE/RENUMERA
 * bajo su control en el FORMATO de la máscara (1-10-25-001, 1-10-25-002…),
 * heredando el tipo/naturaleza del control. Sus partidas la siguen (es la misma
 * cuenta, sólo cambia padre y código).
 *
 * Resuelve el desorden del respaldo (24 terceros colgando de «112-…-… Uber»,
 * clientes y proveedores mezclados): tras correrlo, los clientes quedan bajo el
 * control 105.xx y los proveedores bajo el 201.xx, al mismo nivel. Se hace en
 * varias pasadas porque al vaciar un padre mal usado, ése también puede tocar
 * moverse.
 */
export async function reorganizarTerceros(
  companyId: string,
): Promise<{ movidas: number; agrupador: number; detalle: Array<{ de: string; a: string; nombre: string }> }> {
  /* PRIMERO el agrupador: un tercero que quedó con el del rubro (105/201) no entra al
   * barrido de abajo —que filtra por el específico— y se quedaría sin reubicar. */
  const { corregidas: agrupador } = await normalizarAgrupadorTerceros(companyId);
  const AGR = ['105.01', '105.02', '201.01', '201.02'];
  let movidas = 0;
  const detalle: Array<{ de: string; a: string; nombre: string }> = [];
  const controlPorAgr = new Map<string, any>();
  const mascara = await mascaraDe(companyId);
  const usados = new Set<string>(
    (await query<any>('SELECT codigo FROM accounting_accounts WHERE company_id=$1', [companyId]))
      .rows.map((r: any) => r.codigo));

  for (let pasada = 0; pasada < 6; pasada++) {
    const cand = await query<any>(
      `SELECT a.id, a.codigo, a.nombre, a.codigo_agrupador, a.parent_id,
              (SELECT COUNT(*) FROM accounting_accounts h WHERE h.parent_id=a.id)::int AS hijos
         FROM accounting_accounts a
        WHERE a.company_id=$1 AND a.codigo_agrupador = ANY($2)`,
      [companyId, AGR]);

    let enPasada = 0;
    for (const c of cand.rows) {
      if (c.hijos > 0) continue;                         // aún es padre: no se mueve todavía
      let control = controlPorAgr.get(c.codigo_agrupador);
      if (control === undefined) {
        control = await cuentaControl(companyId, c.codigo_agrupador, mascara);
        controlPorAgr.set(c.codigo_agrupador, control);
      }
      if (!control || control.id === c.id) continue;     // no hay control, o ES el control
      // Ya está bien SÓLO si cuelga del control correcto Y su código está en el
      // formato de la máscara. Si no (mal padre, o número con guion), se renumera.
      if (c.parent_id === control.id && esFormatoMascara(c.codigo, control, mascara)) continue;

      const cod = codigoSiguienteTercero(control, mascara, usados);
      usados.add(cod);

      await query(
        `UPDATE accounting_accounts
            SET parent_id=$2, codigo=$3, tipo=$4, naturaleza=$5, nivel=$6,
                permite_movimientos=true, updated_at=NOW()
          WHERE id=$1`,
        [c.id, control.id, cod, control.tipo, control.naturaleza, (control.nivel || 1) + 1]);
      // El control deja de recibir movimientos: la hoja es el tercero.
      await query(
        `UPDATE accounting_accounts SET permite_movimientos=false WHERE id=$1 AND permite_movimientos=true`,
        [control.id]);

      movidas++; enPasada++;
      if (detalle.length < 300) detalle.push({ de: c.codigo, a: cod, nombre: c.nombre });
    }
    if (enPasada === 0) break;
  }
  return { movidas, agrupador, detalle };
}

/**
 * Captura en el catálogo de CLIENTES/PROVEEDORES (`customers`) los terceros que
 * conocemos por los CFDI y las subcuentas de tercero — con los datos que se
 * puedan: RFC y nombre. Así el cliente/proveedor aparece en su pantalla (Clientes
 * o Proveedores) sin recapturarlo a mano. No pisa nombres ya curados; sólo marca
 * el rol (es_cliente / es_proveedor) y rellena el nombre si estaba vacío.
 */
export async function capturarTercerosEnCatalogo(
  companyId: string, tipo: 'cliente' | 'proveedor',
): Promise<{ creados: number; actualizados: number; omitidos: number }> {
  const rol = tipo === 'cliente' ? 'es_cliente' : 'es_proveedor';
  const direccion = tipo === 'cliente' ? 'emitidos' : 'recibidos';
  const colRfc = tipo === 'cliente' ? 'rfc_receptor' : 'rfc_emisor';
  const colNom = tipo === 'cliente' ? 'nombre_receptor' : 'nombre_emisor';
  const agrups = tipo === 'cliente' ? ['105.01', '105.02'] : ['201.01', '201.02'];

  const emp = await query<any>('SELECT UPPER(rfc) AS rfc FROM companies WHERE id=$1', [companyId]);
  const rfcEmpresa = String(emp.rows[0]?.rfc || '').trim();

  // Fuente 1: los CFDI (por RFC, el más reciente, con su XML para sacar los datos
  // fiscales). Fuente 2: las subcuentas de tercero (nombre curado del respaldo).
  const deCfdi = await query<any>(
    `SELECT DISTINCT ON (UPPER(${colRfc})) UPPER(${colRfc}) AS rfc, ${colNom} AS nombre, xml
       FROM cfdi_recibidos
      WHERE company_id=$1 AND direccion=$2 AND ${colRfc} IS NOT NULL AND ${colRfc} <> ''
      ORDER BY UPPER(${colRfc}), fecha_emision DESC`, [companyId, direccion]);
  const deCtas = await query<any>(
    `SELECT DISTINCT ON (UPPER(tercero_rfc)) UPPER(tercero_rfc) AS rfc, nombre
       FROM accounting_accounts
      WHERE company_id=$1 AND tercero_rfc IS NOT NULL AND codigo_agrupador = ANY($2)
      ORDER BY UPPER(tercero_rfc)`, [companyId, agrups]);

  const porRfc = new Map<string, { nombre: string; xml?: string }>();
  for (const r of deCfdi.rows) porRfc.set(String(r.rfc).trim(), { nombre: r.nombre, xml: r.xml });
  for (const r of deCtas.rows) {
    const k = String(r.rfc).trim();
    const prev = porRfc.get(k);
    // El nombre curado del catálogo gana; se conserva el XML del CFDI si lo había.
    if (r.nombre) porRfc.set(k, { nombre: r.nombre, xml: prev?.xml });
    else if (!prev) porRfc.set(k, { nombre: '', xml: undefined });
  }

  let creados = 0, actualizados = 0, omitidos = 0;
  for (const [rfc, info] of porRfc) {
    const rfcU = rfc.toUpperCase().trim();
    if (!rfcU || rfcU.length > 13 || rfcU === rfcEmpresa) { omitidos++; continue; }
    // Nombre normalizado: a las morales se les quita el sufijo societario
    // (S.A. de C.V., etc.) y a las físicas se las deja igual.
    const nom = (normalizarNombreFiscal(info.nombre) || rfcU).slice(0, 255);
    // Datos fiscales del XML (etapa posterior: «complementar con los XML»).
    const fisc = datosFiscalesDeCfdi(info.xml, tipo);
    try {
      const r = await query<any>(
        `INSERT INTO customers (company_id, rfc, business_name, ${rol}, fiscal_regime, postal_code, default_cfdi_use)
         VALUES ($1,$2,$3,true,$4,$5,$6)
         ON CONFLICT (company_id, rfc) DO UPDATE SET
           ${rol} = true,
           business_name = CASE
             WHEN customers.business_name IS NULL OR customers.business_name = ''
               THEN EXCLUDED.business_name ELSE customers.business_name END,
           fiscal_regime    = COALESCE(NULLIF(customers.fiscal_regime, ''),    EXCLUDED.fiscal_regime),
           postal_code      = COALESCE(NULLIF(customers.postal_code, ''),      EXCLUDED.postal_code),
           default_cfdi_use = COALESCE(NULLIF(customers.default_cfdi_use, ''), EXCLUDED.default_cfdi_use),
           updated_at = NOW()
         RETURNING (xmax = 0) AS creado`,
        [companyId, rfcU, nom, fisc.regimen, fisc.cp, fisc.uso]);
      if (r.rows[0].creado) creados++; else actualizados++;
    } catch { omitidos++; }
  }
  return { creados, actualizados, omitidos };
}

/**
 * Datos fiscales del tercero sacados del XML de un CFDI (sin DOM, por regex):
 *  - cliente (emitidos): del RECEPTOR → RegimenFiscalReceptor, DomicilioFiscalReceptor (CP), UsoCFDI.
 *  - proveedor (recibidos): del EMISOR → RegimenFiscal y LugarExpedicion (CP). El uso no aplica.
 * Devuelve null en lo que no encuentre (el upsert sólo rellena lo vacío).
 */
function datosFiscalesDeCfdi(xml: string | undefined, tipo: 'cliente' | 'proveedor'): { regimen: string | null; cp: string | null; uso: string | null } {
  if (!xml) return { regimen: null, cp: null, uso: null };
  const buscar = (re: RegExp) => { const m = xml.match(re); return m ? m[1] : null; };
  if (tipo === 'cliente') {
    return {
      regimen: buscar(/RegimenFiscalReceptor="(\d{3})"/),
      cp: buscar(/DomicilioFiscalReceptor="(\d{5})"/),
      uso: buscar(/UsoCFDI="([A-Za-z0-9]{2,4})"/),
    };
  }
  // proveedor: el régimen del emisor NO lleva "Receptor" pegado; el CP es LugarExpedicion.
  return {
    regimen: buscar(/RegimenFiscal="(\d{3})"/),
    cp: buscar(/LugarExpedicion="(\d{5})"/),
    uso: null,
  };
}
