/**
 * Catálogo de cuentas — siembra, consulta y mantenimiento.
 *
 * ── LAS TRES CAPAS, Y POR QUÉ ESTÁN SEPARADAS ──
 *
 *   nif_normas              global, de referencia   — se siembra una vez
 *   sat_codigos_agrupadores global, de referencia   — se siembra una vez
 *   accounting_accounts     POR EMPRESA             — se siembra al activar
 *
 * Las dos primeras no llevan company_id porque no son de nadie: las NIF y el
 * Anexo 24 son los mismos para todos los contribuyentes del país. Copiarlas por
 * empresa significaría que actualizar el Anexo 24 el año que viene hay que
 * hacerlo N veces, y a la tercera empresa ya no coinciden entre sí.
 *
 * La tercera SÍ es por empresa, porque el catálogo de cuentas es de la empresa
 * —aunque hoy arranque con la numeración del SAT.
 */

import { query, transaction, transactionQuery } from '../../config/database';
import type { PoolClient } from 'pg';
import { ExcelJS } from '../nomina/estilo-excel';
import { proponerMapeo, agrupadoresValidos, conNombresDelSat } from './mapeador-sat.service';
import type { FilaBalanza } from './balanza-lector.service';
import { NIF_NORMAS } from './nif-normas.data';
import { construirCatalogoSat, SUBCUENTAS_ARRANQUE, NIVEL2_PENDIENTE, type CodigoSat } from './catalogo-sat.data';
import { esCodigoCuentaValido } from './codigo-cuenta.util';
import {
  MASCARA_DEFAULT, cabeEnMascara, normalizarAMascara, anchosDeMascara,
  siguienteCodigoHijo as siguienteHijoEnMascara, cuelgaDeEnMascara,
  digitosEnMascara, nivelDeSegmento, soloDigitos,
} from './mascara-cuenta';
import logger from '../../middleware/logger';

/**
 * ¿La cuenta `hijo` cuelga de la cuenta `padre` (consolidación por prefijo)?
 *
 * El padre suele llevar SEGMENTOS CERO al final de su máscara: «3-2-00-00» =
 * RESULTADO DE EJERCICIOS. Sus hijos van en el último segmento: «3-2-00-01»,
 * «3-2-00-05»… Compararlos por el dígito literal (`"320005".startsWith("320000")`)
 * los rechazaba, porque el padre tiene «00-00» al final y el hijo «00-05» no. La
 * comparación correcta es por SEGMENTOS, ignorando los segmentos CERO finales del
 * padre: el hijo debe repetir los segmentos SIGNIFICATIVOS del padre (3 y 2) y
 * puede llenar/extender los demás.
 *
 * Si alguno NO trae separadores (p.ej. «11025000»), se cae al prefijo literal de
 * dígitos de antes —ahí el código completo ES la identidad y no hay ambigüedad—.
 */
function cuelgaDe(hijo: string, padre: string): boolean {
  const SEP = /[.\-\s/]+/;
  const pSeg = String(padre).trim().split(SEP).filter((x) => x !== '');
  const hSeg = String(hijo).trim().split(SEP).filter((x) => x !== '');
  if (pSeg.length > 1) {
    // Último segmento SIGNIFICATIVO del padre (se ignoran los «00» finales).
    let sig = pSeg.length;
    while (sig > 0 && /^0+$/.test(pSeg[sig - 1])) sig--;
    // Por valor: «05» == «5», «01» == «1» (no debe pesar el relleno de ceros).
    const coincideHasta = (n: number): boolean => {
      if (hSeg.length < n) return false;
      for (let i = 0; i < n; i++) if (Number(hSeg[i]) !== Number(pSeg[i])) return false;
      return true;
    };
    // Estricto: el hijo empieza EXACTO con el padre (todos sus segmentos significativos).
    if (coincideHasta(sig)) return true;
    // Relajado — cuentas AGRUPADORAS de nivel 3+ (p. ej. «3-10-30 RESULTADO EJERCICIOS
    // ANTERIOR», cuyos hijos son 3-10-38, 3-10-39… 3-10-91, que NO repiten el «30»):
    // basta compartir la FAMILIA del padre (sus segmentos menos el último). Así no se
    // bloquean catálogos importados donde los hijos se renumeran en el último nivel; el
    // árbol real lo sostiene el parent_id, no el prefijo. Sólo aplica a nivel 3+ para no
    // aflojar cuentas de nivel 1/2 (p. ej. no deja colgar 1-05 de 1-02).
    if (sig >= 3 && coincideHasta(sig - 1)) return true;
    return false;
  }
  /* SIN SEPARADORES no hay segmentos que partir, así que se comparan los
   * DÍGITOS ignorando los CEROS FINALES del padre: «110250000» y «110252193»
   * comparten «11025», que es lo que el padre tiene de significativo. El
   * prefijo literal rechazaba al hijo legítimo —el padre termina en ceros y el
   * hijo no— y en un catálogo cuyos códigos no cuadran con la máscara de la
   * empresa no quedaba ninguna vía: ni la automática ni escribiéndolo a mano.
   * Se exige además el MISMO LARGO: un código de otro nivel no es hermano.
   *
   * Límite conocido: si un segmento del padre TERMINA en cero —«1-10-20-000»—
   * el recorte se come ese cero y acepta de más («1-10-21-001»). Con la máscara
   * de la empresa bien puesta eso no ocurre, porque `cuelgaDeEnMascara` sabe
   * dónde corta cada segmento. Aquí se prefiere dejar pasar a bloquear un alta
   * legítima: el árbol lo sostiene `parent_id`, no el prefijo. */
  const soloDig = (s: string) => String(s).replace(/[.\-\s/]/g, '');
  const h = soloDig(hijo), pd = soloDig(padre);
  if (h.startsWith(pd)) return true;
  const sig = pd.replace(/0+$/, '');
  return sig.length > 0 && h.length === pd.length && h.startsWith(sig);
}

/* ═══════════════════════════════════════════════════════════════════════════
   1. SIEMBRA DE REFERENCIAS (global, idempotente)
   ═══════════════════════════════════════════════════════════════════════════ */

export interface ResultadoSiembra {
  nifSembradas: number;
  satSembrados: number;
  satNivel1: number;
  satNivel2: number;
  nivel2Pendiente: number;
  cuentasConNivel2Incompleto: number;
}

/**
 * Siembra las NIF y el código agrupador del SAT.
 *
 * Idempotente: se puede correr cuantas veces haga falta. Usa ON CONFLICT DO
 * UPDATE en el nombre para que una corrección del catálogo se propague, pero
 * nunca borra: un código que ya se usó en una cuenta no puede desaparecer bajo
 * los pies de esa cuenta.
 */
export async function sembrarReferencias(): Promise<ResultadoSiembra> {
  /* ── Las NIF primero: el catálogo del SAT las referencia ── */
  for (const n of NIF_NORMAS) {
    await query(
      `INSERT INTO nif_normas (clave, serie, titulo, ambito, resumen)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (clave) DO UPDATE
         SET titulo = EXCLUDED.titulo,
             ambito = EXCLUDED.ambito,
             resumen = EXCLUDED.resumen`,
      [n.clave, n.serie, n.titulo, n.ambito, n.resumen ?? null],
    );
  }

  /* ── El catálogo del SAT ──
   * En dos pasadas: primero los nivel 1, luego los nivel 2. La segunda pasada
   * referencia a la primera por FK, así que el orden no es negociable. */
  const catalogo = construirCatalogoSat();
  const nivel1 = catalogo.filter((c) => c.nivel === 1);
  const nivel2 = catalogo.filter((c) => c.nivel === 2);

  const insertar = async (c: CodigoSat) => {
    await query(
      `INSERT INTO sat_codigos_agrupadores
         (codigo, padre, nombre, nivel, tipo, naturaleza, nif_norma)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (codigo) DO UPDATE
         SET nombre     = EXCLUDED.nombre,
             tipo       = EXCLUDED.tipo,
             naturaleza = EXCLUDED.naturaleza,
             nif_norma  = EXCLUDED.nif_norma`,
      [c.codigo, c.padre ?? null, c.nombre, c.nivel, c.tipo, c.naturaleza, c.nif ?? null],
    );
  };

  for (const c of nivel1) await insertar(c);
  for (const c of nivel2) await insertar(c);

  const pendientes = NIVEL2_PENDIENTE.reduce((a, [, n]) => a + n, 0);

  logger.info(
    `Catálogo SAT sembrado: ${catalogo.length} códigos ` +
    `(${nivel1.length} mayores, ${nivel2.length} subcuentas). ` +
    `Faltan ~${pendientes} subcuentas de ${NIVEL2_PENDIENTE.length} cuentas ` +
    `que el resumen del Anexo 24 no detalla — hace falta el archivo oficial.`,
  );

  return {
    nifSembradas: NIF_NORMAS.length,
    satSembrados: catalogo.length,
    satNivel1: nivel1.length,
    satNivel2: nivel2.length,
    nivel2Pendiente: pendientes,
    cuentasConNivel2Incompleto: NIVEL2_PENDIENTE.length,
  };
}

/** Lo que falta del Anexo 24, para poder pedirlo en vez de inventarlo. */
export function faltantesDelAnexo24() {
  return NIVEL2_PENDIENTE.map(([codigo, cuantas, nombre]) => ({
    codigo, nombre, subcuentasFaltantes: cuantas,
  }));
}

/* ═══════════════════════════════════════════════════════════════════════════
   2. ACTIVAR CONTABILIDAD EN UNA EMPRESA
   ═══════════════════════════════════════════════════════════════════════════ */

export interface OpcionesActivacion {
  anio: number;
  mesInicioEjercicio?: number;
  metodoValuacionInv?: 'PROMEDIO' | 'CAPAS' | 'ULTIMO' | 'ESTANDAR';
  /** Sembrar el catálogo con la numeración del SAT. */
  sembrarCatalogo?: boolean;
  /** Hasta qué nivel del SAT se copia como cuenta propia. */
  hastaNivel?: 1 | 2;
}

/**
 * Deja la empresa lista para contabilizar: configuración, ejercicio, doce
 * periodos y —si se pide— el catálogo semilla.
 *
 * Todo dentro de una transacción. Una empresa con ejercicio pero sin periodos,
 * o con catálogo a medias, es peor que una sin contabilidad: parece que ya
 * quedó.
 */
export async function activarContabilidad(
  companyId: string,
  opciones: OpcionesActivacion,
) {
  const {
    anio,
    mesInicioEjercicio = 1,
    metodoValuacionInv = 'PROMEDIO',
    sembrarCatalogo = true,
    hastaNivel = 2,
  } = opciones;

  return transaction(async (client: PoolClient) => {
    /* ── Configuración ── */
    await transactionQuery(
      client,
      `INSERT INTO company_accounting_settings
         (company_id, contabilidad_activa, mes_inicio_ejercicio, metodo_valuacion_inv)
       VALUES ($1, TRUE, $2, $3)
       ON CONFLICT (company_id) DO UPDATE
         SET contabilidad_activa   = TRUE,
             mes_inicio_ejercicio  = EXCLUDED.mes_inicio_ejercicio,
             metodo_valuacion_inv  = EXCLUDED.metodo_valuacion_inv,
             updated_at            = NOW()`,
      [companyId, mesInicioEjercicio, metodoValuacionInv],
    );

    /* ── Ejercicio ──
     * Doce meses desde el inicio, menos un día. Se suman SIEMPRE 12 meses:
     * un ejercicio que arranca en enero también dura un año, y condicionar la
     * suma al mes de arranque dejaba el fin ANTES del inicio. */
    const inicio = new Date(Date.UTC(anio, mesInicioEjercicio - 1, 1));
    const fin = new Date(Date.UTC(anio, mesInicioEjercicio - 1 + 12, 1));
    fin.setUTCDate(fin.getUTCDate() - 1);

    const fy = await transactionQuery<any>(
      client,
      `INSERT INTO accounting_fiscal_years (company_id, anio, fecha_inicio, fecha_fin)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (company_id, anio) DO UPDATE SET updated_at = NOW()
       RETURNING id`,
      [companyId, anio, inicio.toISOString().slice(0, 10), fin.toISOString().slice(0, 10)],
    );
    const fiscalYearId = fy.rows[0].id;

    /* ── Los doce periodos ──
     * Se crean los doce de golpe, no conforme se necesiten. Un periodo que
     * "aparece" al capturar la primera póliza del mes es un periodo que nadie
     * cerró: el hueco no se ve hasta la anual. */
    let periodos = 0;
    for (let i = 0; i < 12; i++) {
      const m = new Date(Date.UTC(anio, mesInicioEjercicio - 1 + i, 1));
      const finMes = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 0));
      const r = await transactionQuery<any>(
        client,
        `INSERT INTO accounting_periods
           (company_id, fiscal_year_id, anio, mes, fecha_inicio, fecha_fin)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (company_id, anio, mes) DO NOTHING
         RETURNING id`,
        [companyId, fiscalYearId, m.getUTCFullYear(), m.getUTCMonth() + 1,
         m.toISOString().slice(0, 10), finMes.toISOString().slice(0, 10)],
      );
      if (r.rows.length) periodos++;
    }

    /* ── El catálogo semilla ── */
    let cuentas = 0;
    if (sembrarCatalogo) {
      cuentas = await sembrarCatalogoEmpresa(client, companyId, hastaNivel);
    }

    return { fiscalYearId, anio, periodos, cuentas };
  });
}

/**
 * Copia el catálogo del SAT como catálogo propio de la empresa.
 *
 * ── LO QUE NO SE HACE AQUÍ, A PROPÓSITO ──
 * 'codigo' y 'codigo_agrupador' quedan con el MISMO valor, y aun así son dos
 * columnas. Es la decisión que permite el empate posterior con catálogos ya
 * formados: el día que llegue uno ajeno con "1102-001 Bancrea", se registra
 * como equivalencia y el catálogo propio puede re-numerarse sin tocar el
 * agrupador.
 *
 * Colapsarlas ahora porque coinciden cerraría esa puerta para siempre.
 */
async function sembrarCatalogoEmpresa(
  client: PoolClient,
  companyId: string,
  hastaNivel: 1 | 2,
): Promise<number> {
  const sat = await transactionQuery<any>(
    client,
    `SELECT codigo, padre, nombre, nivel, tipo, naturaleza, nif_norma
       FROM sat_codigos_agrupadores
      WHERE nivel <= $1
      ORDER BY nivel, codigo`,
    [hastaNivel],
  );

  if (!sat.rows.length) {
    throw new Error(
      'El catálogo del SAT no está sembrado. Corre primero la siembra de ' +
      'referencias (npm run contabilidad:sembrar).',
    );
  }

  const idPorCodigo = new Map<string, string>();
  let n = 0;

  for (const c of sat.rows) {
    const parentId = c.padre ? idPorCodigo.get(c.padre) ?? null : null;

    /* Las cuentas que exigen tercero: sin party_id, '105 Clientes' es un saldo
     * que no se puede cobrar —se sabe cuánto, no a quién. */
    const requiereTercero = ['105', '106', '107', '120', '186',
                             '201', '205', '206', '251'].includes(c.codigo.split('.')[0]);

    const r = await transactionQuery<any>(
      client,
      `INSERT INTO accounting_accounts
         (company_id, parent_id, codigo, nombre, codigo_agrupador,
          tipo, naturaleza, es_complementaria, nif_norma, nivel,
          permite_movimientos, requiere_tercero)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (company_id, codigo) DO NOTHING
       RETURNING id`,
      [
        companyId, parentId, c.codigo, c.nombre, c.codigo,
        c.tipo, c.naturaleza,
        /* Complementaria = naturaleza CONTRARIA a la que su tipo implica,
         * porque corrige el rubro en vez de sumarle.
         *
         * La regla no es "activo con saldo acreedor": eso deja fuera a '402
         * Devoluciones sobre ventas' (ingreso con saldo deudor) y a '503
         * Devoluciones sobre compras' (costo con saldo acreedor), que restan
         * exactamente igual que una depreciación acumulada. */
        (['ACTIVO', 'COSTO', 'GASTO', 'RIF'].includes(c.tipo) && c.naturaleza === 'ACREEDORA')
        || (['PASIVO', 'CAPITAL', 'INGRESO'].includes(c.tipo) && c.naturaleza === 'DEUDORA'),
        c.nif_norma, c.nivel,
        /* Nivel 1 sólo recibe movimientos si no vamos a crearle hijos. */
        !(hastaNivel === 2 && c.nivel === 1),
        requiereTercero,
      ],
    );

    if (r.rows.length) {
      idPorCodigo.set(c.codigo, r.rows[0].id);
      n++;
    } else {
      const ya = await transactionQuery<any>(
        client,
        `SELECT id FROM accounting_accounts WHERE company_id=$1 AND codigo=$2`,
        [companyId, c.codigo],
      );
      if (ya.rows.length) idPorCodigo.set(c.codigo, ya.rows[0].id);
    }
  }

  /* Subcuentas de ARRANQUE: detalle de trabajo para rubros que el SAT deja como
   * cuenta mayor (703 «Gastos y Productos Financieros» — comisiones bancarias,
   * intereses, cambios). Se crean con `codigo_agrupador` = su PADRE (código REAL
   * del SAT), NUNCA su propio número, para que el Anexo 24 reporte 703 y no un
   * agrupador inventado. Sólo al sembrar a nivel 2 (su mayor ya existe). La
   * complementaria sale de la misma regla: un producto (acreedora) dentro del
   * RIF (deudora) RESTA del rubro. Idempotente (ON CONFLICT DO NOTHING). */
  if (hastaNivel === 2) {
    for (const s of SUBCUENTAS_ARRANQUE) {
      const padre = sat.rows.find((r: any) => r.codigo === s.agrupador);
      if (!padre) continue;
      const parentId = idPorCodigo.get(s.agrupador) ?? null;
      const esComplementaria =
        (['ACTIVO', 'COSTO', 'GASTO', 'RIF'].includes(padre.tipo) && s.naturaleza === 'ACREEDORA')
        || (['PASIVO', 'CAPITAL', 'INGRESO'].includes(padre.tipo) && s.naturaleza === 'DEUDORA');
      const r = await transactionQuery<any>(
        client,
        `INSERT INTO accounting_accounts
           (company_id, parent_id, codigo, nombre, codigo_agrupador,
            tipo, naturaleza, es_complementaria, nif_norma, nivel,
            permite_movimientos, requiere_tercero)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,2,true,false)
         ON CONFLICT (company_id, codigo) DO NOTHING
         RETURNING id`,
        [companyId, parentId, s.codigo, s.nombre, s.agrupador,
         padre.tipo, s.naturaleza, esComplementaria, padre.nif_norma],
      );
      if (r.rows.length) n++;
    }
  }

  return n;
}

/* ═══════════════════════════════════════════════════════════════════════════
   3. CONSULTA
   ═══════════════════════════════════════════════════════════════════════════ */

export interface FiltroCuentas {
  busqueda?: string;
  tipo?: string;
  soloMovimientos?: boolean;
  soloActivas?: boolean;
  nivel?: number;
}

/**
 * Estado de la contabilidad de la empresa, para decidir qué se puede hacer:
 * mientras no haya catálogo, sólo se ofrece arrancar/importar; con catálogo se
 * desbloquea el resto (pólizas, balanza, reportes).
 */
export async function estadoContabilidad(companyId: string) {
  const r = await query<any>(
    `SELECT
       (SELECT COUNT(*)::int FROM accounting_accounts WHERE company_id=$1) AS cuentas,
       (SELECT COUNT(*)::int FROM journal_entries   WHERE company_id=$1) AS polizas,
       COALESCE((SELECT contabilidad_activa FROM company_accounting_settings WHERE company_id=$1), false) AS activa`,
    [companyId]);
  const x = r.rows[0] || {};
  const cuentas = Number(x.cuentas) || 0;
  return {
    cuentas,
    polizas: Number(x.polizas) || 0,
    /* "Lista para operar" = ya tiene catálogo. El flag contabilidad_activa se
     * pone al arrancar, pero el catálogo (importado o semilla) es lo que de
     * verdad habilita pólizas y balanza. */
    activa: cuentas > 0 || x.activa === true,
  };
}

export async function listarCuentas(companyId: string, f: FiltroCuentas = {}) {
  const cond: string[] = ['c.company_id = $1'];
  const par: any[] = [companyId];

  if (f.soloActivas !== false) cond.push('c.activa');
  if (f.soloMovimientos) cond.push('c.permite_movimientos');
  if (f.tipo) { par.push(f.tipo); cond.push(`c.tipo = $${par.length}`); }
  if (f.nivel) { par.push(f.nivel); cond.push(`c.nivel = $${par.length}`); }

  if (f.busqueda?.trim()) {
    /* translate() y no unaccent(): unaccent es una extensión que puede no estar
     * instalada, y su fallo dentro de una transacción la aborta entera. */
    par.push(`%${f.busqueda.trim().toLowerCase()}%`);
    cond.push(
      `(LOWER(c.codigo) LIKE $${par.length}
        OR LOWER(translate(c.nombre,'áéíóúÁÉÍÓÚñÑ','aeiouAEIOUnN')) LIKE
           translate($${par.length},'áéíóúÁÉÍÓÚñÑ','aeiouAEIOUnN'))`,
    );
  }

  const r = await query<any>(
    `SELECT c.*, n.titulo AS nif_titulo, s.nombre AS agrupador_nombre,
            (SELECT COUNT(*) FROM accounting_accounts h WHERE h.parent_id = c.id) AS hijos
       FROM accounting_accounts c
       LEFT JOIN nif_normas n ON n.clave = c.nif_norma
       LEFT JOIN sat_codigos_agrupadores s ON s.codigo = c.codigo_agrupador
      WHERE ${cond.join(' AND ')}
      ORDER BY c.codigo`,
    par,
  );
  return r.rows;
}

/** El catálogo como árbol, para pintarlo. */
export async function arbolDeCuentas(companyId: string) {
  const planas = await listarCuentas(companyId, { soloActivas: false });
  const porId = new Map<string, any>();
  for (const c of planas) porId.set(c.id, { ...c, hijosLista: [] });

  const raiz: any[] = [];
  for (const c of porId.values()) {
    if (c.parent_id && porId.has(c.parent_id)) porId.get(c.parent_id).hijosLista.push(c);
    else raiz.push(c);
  }
  return raiz;
}

export async function obtenerCuenta(companyId: string, id: string) {
  const r = await query<any>(
    `SELECT c.*, n.titulo AS nif_titulo, n.resumen AS nif_resumen
       FROM accounting_accounts c
       LEFT JOIN nif_normas n ON n.clave = c.nif_norma
      WHERE c.company_id = $1 AND c.id = $2`,
    [companyId, id],
  );
  return r.rows[0] ?? null;
}

/* ═══════════════════════════════════════════════════════════════════════════
   4. ALTA Y EDICIÓN
   ═══════════════════════════════════════════════════════════════════════════ */

export interface DatosCuenta {
  codigo: string;
  nombre: string;
  parentId?: string | null;
  codigoAgrupador?: string | null;
  tipo?: string;
  naturaleza?: string;
  esComplementaria?: boolean;
  nifNorma?: string | null;
  requiereTercero?: boolean;
  requiereProducto?: boolean;
  requiereAlmacen?: boolean;
  requiereCentro?: boolean;
  moneda?: string;
  notas?: string;
}

const TIPOS = ['ACTIVO', 'PASIVO', 'CAPITAL', 'INGRESO', 'COSTO', 'GASTO', 'RIF', 'ORDEN'];

/* ── LA REGLA DE NUMERACIÓN (ver mascara-cuenta.ts) ────────────────────────────
 * Una cuenta nueva no lleva «un número»: lleva el código en la MÁSCARA de la
 * empresa (`1-10-25-001`, con sus ceros y separadores) y ocupa el PRIMER hueco
 * libre de la serie. El rubro —activo 1, pasivo 2, capital 3…— queda garantizado
 * porque el hijo conserva los segmentos del padre.
 *
 * Sólo se aplica cuando el PADRE ya está en la máscara: un catálogo heredado con
 * numeración propia no se rompe (ahí se respeta lo que el usuario escriba). */
async function mascaraDeEmpresa(companyId: string): Promise<string> {
  const r = await query<any>('SELECT mascara_cuenta FROM companies WHERE id=$1', [companyId]);
  return r.rows[0]?.mascara_cuenta || MASCARA_DEFAULT;
}
async function codigosDeEmpresa(companyId: string): Promise<string[]> {
  const r = await query<any>('SELECT codigo FROM accounting_accounts WHERE company_id=$1', [companyId]);
  return r.rows.map((x: any) => String(x.codigo));
}

/**
 * El código que le TOCA a una cuenta nueva bajo `parentId`, ya en el formato de la
 * máscara y rellenando huecos. Lo usa la pantalla de alta para proponerlo y
 * `crearCuenta` para generarlo cuando no se escribe ninguno.
 */
export async function sugerirCodigoHijo(
  companyId: string, parentId: string,
): Promise<{ codigo: string | null; mascara: string; padre?: string; motivo?: string }> {
  const mascara = await mascaraDeEmpresa(companyId);
  const p = (await query<any>(
    'SELECT codigo FROM accounting_accounts WHERE company_id=$1 AND id=$2', [companyId, parentId])).rows[0];
  if (!p) return { codigo: null, mascara, motivo: 'La cuenta padre no existe en esta empresa.' };
  if (!cabeEnMascara(p.codigo, mascara)) {
    /* El mensaje tiene que decir QUÉ no cuadra y DÓNDE se arregla. El anterior
     * —«no está en la máscara; captura el código a mano»— mandaba a capturar a
     * una pantalla que no tenía dónde, y no decía lo único que importa: que la
     * máscara de la empresa no coincide con el largo de sus propias cuentas. */
    const dig = String(p.codigo).replace(/\D/g, '').length;
    const dm = (mascara.match(/#/g) || []).length;
    return { codigo: null, mascara, padre: p.codigo,
      motivo: `«${p.codigo}» tiene ${dig} dígitos y la máscara de la empresa (${mascara}) `
        + `es de ${dm}. Ajusta la máscara en Catálogo de cuentas y NEXO vuelve a numerar `
        + `solo; mientras tanto, escribe el código a mano.` };
  }
  const crudo = siguienteHijoEnMascara(p.codigo, mascara, await codigosDeEmpresa(companyId));
  /* Se PROPONE ya escrito como el catálogo, que es como se va a guardar: si la
   * pantalla ofrece «201-01-001» y el alta graba «201.01.001», el usuario ve un
   * número y acaba con otro. */
  const codigo = crudo
    ? comoElCatalogo(crudo, await ejemploDeEscritura(companyId, parentId, p.codigo), mascara)
    : null;
  return {
    codigo, mascara, padre: p.codigo,
    motivo: codigo ? undefined : `Ya no hay números libres bajo «${p.codigo}» en la máscara ${mascara}.`,
  };
}

/**
 * ¿El hijo puede colgar del padre? Basta con que lo cumpla POR UNA de las dos.
 *
 * `cuelgaDe` parte los códigos por sus separadores y compara segmentos,
 * ignorando los ceros finales del padre. Si el catálogo guarda los códigos SIN
 * separadores —«21005000»— no tiene por dónde partirlos y cae al prefijo
 * literal, que rechaza al hijo legítimo: «21005153» no empieza con «21005000»,
 * porque el padre trae «000» al final y el hijo «153». Ahí entra la máscara de
 * la empresa, que sí sabe dónde termina cada segmento.
 */
export function puedeColgar(hijo: string, padre: string, mascara?: string | null): boolean {
  return cuelgaDe(hijo, padre) || cuelgaDeEnMascara(hijo, padre, mascara);
}

/**
 * El hijo se escribe COMO SE ESCRIBE ESTE CATÁLOGO, no como venga.
 *
 * Hay catálogos que guardan el código con separadores («1-10-25-000»), otros en
 * puro dígito («21005000») y otros ABREVIADOS, sin los segmentos finales en cero
 * («201.01» por `201.01.000`, que es como se escribe la numeración del SAT). Los
 * tres son válidos; lo que no vale es mezclarlos dentro del mismo catálogo,
 * porque el motor busca por código EXACTO la cuenta que se le asignó a un CFDI y
 * un hijo escrito distinto a sus hermanos deja de encontrarse.
 *
 * `ejemplo` es cómo escribe el catálogo: un HERMANO si ya hay, y si no el padre.
 * De ahí salen las dos decisiones —qué separador usar y si se abrevia— en vez de
 * imponer el de la máscara.
 */
export function comoElCatalogo(
  codigo: string, ejemplo: string, mascara?: string | null,
): string {
  const sep = (String(ejemplo).match(/[.\-\s/]/) || [''])[0];
  if (!sep) return codigo.replace(/[.\-\s/]/g, '');     // catálogo en puro dígito

  const anchos = anchosDeMascara(mascara);
  const d = digitosEnMascara(codigo, mascara);
  if (!anchos || !d) return codigo;                     // sin máscara utilizable, tal cual

  const partes: string[] = [];
  let i = 0;
  for (const w of anchos) { partes.push(d.slice(i, i + w)); i += w; }

  /* ¿Este catálogo abrevia? Lo dice el ejemplo: trae menos dígitos de los que pide
   * la máscara. Entonces el hijo tampoco arrastra los ceros del final —pero nunca
   * se recorta por debajo de su propio último segmento significativo—. */
  if (soloDigitos(ejemplo).length < d.length) {
    const minimo = Math.max(nivelDeSegmento(d, mascara) + 1, 1);
    while (partes.length > minimo && /^0+$/.test(partes[partes.length - 1])) partes.pop();
  }
  return partes.join(sep);
}

/** Cómo escribe este catálogo: un hermano si ya hay, si no el padre. */
async function ejemploDeEscritura(
  companyId: string, parentId: string, padreCodigo: string,
): Promise<string> {
  const r = await query<any>(
    'SELECT codigo FROM accounting_accounts WHERE company_id=$1 AND parent_id=$2 ' +
    'ORDER BY codigo LIMIT 1', [companyId, parentId]);
  return r.rows[0]?.codigo ? String(r.rows[0].codigo) : String(padreCodigo);
}

export async function crearCuenta(companyId: string, d: DatosCuenta) {
  let codigo = d.codigo?.trim() || '';
  if (!d.nombre?.trim()) throw new Error('El nombre de la cuenta es obligatorio.');

  const mascara = await mascaraDeEmpresa(companyId);

  /* ── El padre manda tipo y naturaleza ──
   * Una subcuenta de '102 Bancos' clasificada como PASIVO descuadra el balance
   * sin que ninguna póliza esté mal. Se hereda en vez de preguntarse. */
  let padre: any = null;
  if (d.parentId) {
    const r = await query<any>(
      `SELECT * FROM accounting_accounts WHERE company_id=$1 AND id=$2`,
      [companyId, d.parentId],
    );
    padre = r.rows[0];
    if (!padre) throw new Error('La cuenta padre no existe en esta empresa.');

    /* LA REGLA: con el padre en la máscara, el código va en la máscara. Si no se
     * escribió ninguno se GENERA (primer hueco libre); si se escribió, se NORMALIZA
     * —da igual que venga `11025001`, `1-10-25-001` o `1.10.25.001`— para que el
     * catálogo no acabe con tres formatos del mismo número. */
    if (cabeEnMascara(padre.codigo, mascara)) {
      if (!codigo) {
        const sug = siguienteHijoEnMascara(padre.codigo, mascara, await codigosDeEmpresa(companyId));
        if (!sug) {
          throw new Error(
            `Ya no hay números libres bajo «${padre.codigo}» en la máscara ${mascara}. ` +
            `Captura el código a mano o revisa la máscara en el Catálogo de cuentas.`);
        }
        codigo = sug;
      } else {
        const norm = normalizarAMascara(codigo, mascara);
        if (!norm) {
          throw new Error(
            `El código "${codigo}" no cabe en la máscara ${mascara} de la empresa. ` +
            `Una subcuenta de «${padre.codigo}» se escribe como ${padre.codigo.replace(/\d/g, '#')} ` +
            `(p. ej. el que sigue libre). Corrige el código o la máscara.`);
        }
        codigo = norm;
      }
      codigo = comoElCatalogo(
        codigo, await ejemploDeEscritura(companyId, padre.id, padre.codigo), mascara);
    }
  }

  if (!codigo) throw new Error('El código de la cuenta es obligatorio.');

  if (padre) {
    /* Sin esto, esta misma función generaba «2-10-05-153» bajo «21005000» —el
     * primer hueco libre, correcto— y acto seguido lo rechazaba, con un error
     * que parecía del usuario. Ver `puedeColgar`. */
    if (!puedeColgar(codigo, padre.codigo, mascara)) {
      throw new Error(
        `El código "${codigo}" no cuelga de "${padre.codigo}". Una subcuenta ` +
        `tiene que empezar con el código de su cuenta padre, o el catálogo ` +
        `deja de poder consolidarse por prefijo.`,
      );
    }
  }

  const tipo = padre?.tipo ?? d.tipo;
  const naturaleza = padre?.naturaleza ?? d.naturaleza;

  if (!tipo || !TIPOS.includes(tipo)) {
    throw new Error(`Tipo de cuenta inválido. Debe ser uno de: ${TIPOS.join(', ')}.`);
  }
  if (!naturaleza || !['DEUDORA', 'ACREEDORA'].includes(naturaleza)) {
    throw new Error('La naturaleza debe ser DEUDORA o ACREEDORA.');
  }

  /* ── El agrupador tiene que existir (si se da) ──
   * '' vacío = SIN agrupador (null): una subcuenta de trabajo puede no mapear a
   * un código del Anexo 24. Antes el '' se colaba y reventaba la FK
   * `codigo_agrupador → sat_codigos_agrupadores` con un críptico "violación de
   * restricción"; ahora se normaliza a null y sólo se valida si trae valor. */
  const agrup = (d.codigoAgrupador ?? '').toString().trim() || null;
  if (agrup) {
    const s = await query<any>(
      `SELECT codigo FROM sat_codigos_agrupadores WHERE codigo=$1`, [agrup]);
    if (!s.rows.length) {
      throw new Error(
        `El código agrupador "${agrup}" no existe en el Anexo 24. Déjalo vacío ` +
        `(subcuenta sin agrupador) o elige uno válido — NO uses el número de la subcuenta.`);
    }
  }

  const dup = await query<any>(
    `SELECT id FROM accounting_accounts WHERE company_id=$1 AND codigo=$2`,
    [companyId, codigo],
  );
  if (dup.rows.length) throw new Error(`Ya existe la cuenta "${codigo}" en esta empresa.`);

  const nivel = padre ? padre.nivel + 1 : 1;

  let r: any;
  try {
    r = await query<any>(
      `INSERT INTO accounting_accounts
         (company_id, parent_id, codigo, nombre, codigo_agrupador, tipo, naturaleza,
          es_complementaria, nif_norma, nivel, requiere_tercero, requiere_producto,
          requiere_almacen, requiere_centro, moneda, notas)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       RETURNING *`,
      [
        companyId, d.parentId ?? null, codigo, d.nombre.trim(),
        agrup, tipo, naturaleza,
        d.esComplementaria ?? padre?.es_complementaria ?? false,
        d.nifNorma ?? padre?.nif_norma ?? null, nivel,
        d.requiereTercero ?? false, d.requiereProducto ?? false,
        d.requiereAlmacen ?? false, d.requiereCentro ?? false,
        d.moneda ?? 'MXN', d.notas ?? null,
      ],
    );
  } catch (e: any) {
    /* Traducir errores de la BASE a algo accionable (antes salía "violación de
     * restricción" sin decir qué). */
    switch (e?.code) {
      case '23503': throw new Error(`El código agrupador "${agrup}" no existe en el Anexo 24. Déjalo vacío o elige uno válido.`);
      case '23505': throw new Error(`Ya existe una cuenta con el código "${codigo}".`);
      case '22001': throw new Error('El código agrupador es demasiado largo (máx 10). Debe ser un código del Anexo 24, no el número de la subcuenta.');
      case '23514': throw new Error('Datos inválidos para la cuenta (revisa el tipo y la naturaleza).');
      default: throw e;
    }
  }
  /* Si este código estaba en la lápida (se había borrado), quitarlo: el usuario
   * lo está re-creando a propósito y el import ya puede volver a tocarlo. */
  await query('DELETE FROM accounting_cuentas_excluidas WHERE company_id=$1 AND codigo=$2', [companyId, codigo]);
  return r.rows[0];
}

export async function actualizarCuenta(companyId: string, id: string, d: Partial<DatosCuenta>) {
  const actual = await obtenerCuenta(companyId, id);
  if (!actual) throw new Error('La cuenta no existe.');

  const campos: string[] = [];
  const par: any[] = [];
  const set = (col: string, val: any) => { par.push(val); campos.push(`${col} = $${par.length}`); };

  if (d.nombre !== undefined) set('nombre', d.nombre.trim());
  if (d.moneda !== undefined) set('moneda', (d.moneda || 'MXN').toString().trim().slice(0, 3).toUpperCase() || 'MXN');
  // El NÚMERO de cuenta también se puede corregir (lo pidió el usuario). Se valida
  // que no choque con otra cuenta; las partidas apuntan al id, no al código, así que
  // no se rompen. Si estaba en la lista de excluidas (se borró antes), se saca de ahí.
  let codigoNuevo: string | null = null;
  if (d.codigo !== undefined) {
    const nuevo = String(d.codigo).trim();
    if (nuevo && nuevo !== actual.codigo) {
      const dup = await query<any>(
        `SELECT 1 FROM accounting_accounts WHERE company_id=$1 AND codigo=$2 AND id<>$3`, [companyId, nuevo, id]);
      if (dup.rows.length) throw new Error(`Ya existe una cuenta con el código ${nuevo}.`);
      set('codigo', nuevo);
      codigoNuevo = nuevo;
      await query(`DELETE FROM accounting_cuentas_excluidas WHERE company_id=$1 AND codigo=$2`, [companyId, nuevo]).catch(() => {});
    }
  }
  if (d.codigoAgrupador !== undefined) {
    if (d.codigoAgrupador) {
      const s = await query<any>(`SELECT codigo FROM sat_codigos_agrupadores WHERE codigo=$1`,
        [d.codigoAgrupador]);
      if (!s.rows.length) {
        throw new Error(`El código agrupador "${d.codigoAgrupador}" no existe en el Anexo 24.`);
      }
    }
    set('codigo_agrupador', d.codigoAgrupador);
  }
  if (d.nifNorma !== undefined) set('nif_norma', d.nifNorma);
  if (d.requiereTercero !== undefined) set('requiere_tercero', d.requiereTercero);
  if (d.requiereProducto !== undefined) set('requiere_producto', d.requiereProducto);
  if (d.requiereAlmacen !== undefined) set('requiere_almacen', d.requiereAlmacen);
  if (d.requiereCentro !== undefined) set('requiere_centro', d.requiereCentro);
  if (d.notas !== undefined) set('notas', d.notas);

  if (!campos.length) return actual;

  par.push(companyId, id);
  const r = await query<any>(
    `UPDATE accounting_accounts SET ${campos.join(', ')}, updated_at = NOW()
      WHERE company_id = $${par.length - 1} AND id = $${par.length}
      RETURNING *`,
    par,
  );
  // Espeja el nuevo código en el expediente del tercero (si es cliente/proveedor).
  if (codigoNuevo && actual.tercero_rfc) {
    await query(
      `UPDATE customers SET cuenta_contable=$3 WHERE company_id=$1 AND UPPER(rfc)=UPPER($2)`,
      [companyId, actual.tercero_rfc, codigoNuevo]).catch(() => {});
  }
  return r.rows[0];
}

/* ── Jerarquía por máscara — copia mínima de contpaqi-import (para no crear un ciclo
   de imports: contpaqi-import ya importa de catalogo.service). Sirven para CREAR una
   cuenta con su padre correcto al armar un catálogo desde cero en Excel. ── */
const TIPO_POR_DIGITO_CAT: Record<string, string> = {
  '1': 'ACTIVO', '2': 'PASIVO', '3': 'CAPITAL', '4': 'INGRESO', '5': 'COSTO', '6': 'GASTO', '7': 'GASTO', '8': 'ORDEN',
};
const naturalezaPorTipoCat = (t: string) => (['ACTIVO', 'COSTO', 'GASTO'].includes(t) ? 'DEUDORA' : 'ACREEDORA');
function anchosDeMascaraCat(m?: string | null): number[] | null {
  if (!m) return null;
  const a = (m.match(/#+/g) || []).map((g) => g.length);
  return a.length >= 2 ? a : null;
}
function ancestrosDeCat(codigo: string, anchos: number[] | null): string[] {
  const out: string[] = [];
  if (anchos && anchos.reduce((a, b) => a + b, 0) === codigo.length) {
    const segs: Array<[number, number]> = []; let ini = 0;
    for (const w of anchos) { segs.push([ini, ini + w]); ini += w; }
    let ultimo = -1;
    for (let i = 0; i < segs.length; i++) if (!/^0+$/.test(codigo.slice(segs[i][0], segs[i][1]))) ultimo = i;
    for (let i = ultimo; i >= 1; i--) {
      const ch = codigo.split('');
      for (let s = i; s < segs.length; s++) for (let p = segs[s][0]; p < segs[s][1]; p++) ch[p] = '0';
      out.push(ch.join(''));
    }
  } else {
    const n = codigo.length;
    for (let k = 1; k < n; k++) out.push(codigo.slice(0, n - k) + '0'.repeat(k));
  }
  return out;
}
function codigoPadreCat(codigo: string, existentes: Set<string>, esHoja: (c: string) => boolean, anchos: number[] | null): string | null {
  for (const cand of ancestrosDeCat(codigo, anchos)) if (cand !== codigo && existentes.has(cand) && !esHoja(cand)) return cand;
  return null;
}

/**
 * Importa un catálogo desde Excel (el que exporta `catalogoExcel`, o la plantilla).
 *
 * - Cuentas que YA existen (por CÓDIGO): actualiza NOMBRE y AGRUPADOR SAT si cambiaron
 *   (conservador; no toca naturaleza/tipo ni reengancha).
 * - Cuentas NUEVAS: las CREA armando la jerarquía por la máscara —el padre es el
 *   ancestro acumulativo más cercano— con su tipo (por el primer dígito), naturaleza
 *   (del agrupador o del tipo) y `permite_movimientos` (hoja = nadie cuelga de ella).
 *   Así se puede armar el catálogo desde cero en Excel e importarlo.
 *
 * Vaciar la celda de agrupador NO lo borra. Al terminar rellena el agrupador que quede
 * vacío heredándolo del padre.
 */
export async function importarCatalogoExcel(companyId: string, buffer: Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as any);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error('El archivo de Excel no tiene ninguna hoja.');

  const norm = (v: any) => String(v ?? '').trim().toLowerCase()
    .normalize('NFD').replace(/\p{Diacritic}/gu, '');
  const textoCelda = (v: any): string => {
    if (v == null) return '';
    if (typeof v === 'object') {
      if ('text' in v) return String((v as any).text ?? '').trim();
      if ('result' in v) return String((v as any).result ?? '').trim();
      if ('richText' in v) return (v as any).richText.map((t: any) => t.text).join('').trim();
    }
    return String(v).trim();
  };

  let headerRow = 0;
  const idx: { codigo?: number; nombre?: number; agrupador?: number } = {};
  ws.eachRow((row, n) => {
    if (headerRow) return;
    row.eachCell((cell, col) => {
      const t = norm(cell.value);
      if (t === 'codigo' || t === 'cuenta') idx.codigo = col;
      else if (t === 'nombre') idx.nombre = col;
      else if (t.includes('agrupador') && !t.includes('nombre')) idx.agrupador = col;
    });
    if (idx.codigo !== undefined) headerRow = n;
  });
  if (!headerRow || idx.codigo === undefined) {
    throw new Error('No se encontró la columna CÓDIGO en el Excel. Descarga la plantilla o exporta el catálogo para ver el formato.');
  }

  const filas: Array<{ codigo: string; nombre?: string; agrupador?: string }> = [];
  ws.eachRow((row, n) => {
    if (n <= headerRow) return;
    const codigo = textoCelda(row.getCell(idx.codigo!).value).replace(/[.\-\s]/g, ''); // dígito puro
    if (!codigo) return;
    filas.push({
      codigo,
      nombre: idx.nombre ? textoCelda(row.getCell(idx.nombre).value) : undefined,
      agrupador: idx.agrupador ? textoCelda(row.getCell(idx.agrupador).value) : undefined,
    });
  });

  const rep = {
    total: filas.length, creadas: 0, actualizadas: 0, sinCambio: 0, errores: [] as string[],
  };

  // Estado del catálogo actual y de la máscara, para calcular padres.
  const existentesQ = await query<any>(
    `SELECT id, codigo, nombre, codigo_agrupador, nivel, permite_movimientos FROM accounting_accounts WHERE company_id=$1`, [companyId]);
  const idPorCodigo = new Map<string, { id: string; nivel: number }>();
  const permiteMov = new Map<string, boolean>();
  for (const r of existentesQ.rows) {
    idPorCodigo.set(r.codigo, { id: r.id, nivel: r.nivel });
    permiteMov.set(r.codigo, r.permite_movimientos);
  }
  const masc = await query<any>(`SELECT mascara_cuenta FROM companies WHERE id=$1`, [companyId]);
  const anchos = anchosDeMascaraCat(masc.rows[0]?.mascara_cuenta) || anchosDeMascaraCat('#-##-##-###');
  const agrs = await query<any>(`SELECT codigo, naturaleza FROM sat_codigos_agrupadores`);
  const natDeAgr = new Map<string, string>(agrs.rows.map((a: any) => [a.codigo, a.naturaleza]));

  const nuevas = filas.filter((f) => !idPorCodigo.has(f.codigo));
  const todos = new Set<string>([...idPorCodigo.keys(), ...nuevas.map((f) => f.codigo)]);
  // Hoja = nadie la tiene como ancestro más cercano existente. Para las nuevas se calcula;
  // para las existentes se respeta su `permite_movimientos`.
  const esPadre = new Set<string>();
  for (const c of todos) {
    const cerc = ancestrosDeCat(c, anchos).find((a) => todos.has(a));
    if (cerc) esPadre.add(cerc);
  }
  const esHoja = (c: string) => idPorCodigo.has(c) ? (permiteMov.get(c) === true) : !esPadre.has(c);

  // 1) ACTUALIZAR las que existen (conservador).
  for (const f of filas) {
    if (!idPorCodigo.has(f.codigo)) continue;
    const row0 = existentesQ.rows.find((r: any) => r.codigo === f.codigo);
    const cambios: Partial<DatosCuenta> = {};
    if (f.nombre && f.nombre !== row0.nombre) cambios.nombre = f.nombre;
    if (f.agrupador && f.agrupador !== (row0.codigo_agrupador || '')) cambios.codigoAgrupador = f.agrupador;
    if (!Object.keys(cambios).length) { rep.sinCambio++; continue; }
    try { await actualizarCuenta(companyId, idPorCodigo.get(f.codigo)!.id, cambios); rep.actualizadas++; }
    catch (e: any) { rep.errores.push(`${f.codigo}: ${(e?.message || 'no se pudo').toString().slice(0, 140)}`); }
  }

  // 2) CREAR las nuevas, de arriba hacia abajo (padres primero), con su jerarquía.
  const agrPorCodigo = new Map<string, string | null>();
  for (const f of [...nuevas].sort((a, b) => a.codigo.localeCompare(b.codigo, 'es', { numeric: true }))) {
    try {
      const tipo = TIPO_POR_DIGITO_CAT[f.codigo[0]] || 'ORDEN';
      const padreCod = codigoPadreCat(f.codigo, todos, esHoja, anchos);
      const propio = f.agrupador && natDeAgr.has(f.agrupador) ? f.agrupador : null;
      const heredado = !propio && padreCod ? (agrPorCodigo.get(padreCod) || null) : null;
      const agrupador = propio || heredado;
      agrPorCodigo.set(f.codigo, agrupador);
      const naturaleza = agrupador ? natDeAgr.get(agrupador)! : naturalezaPorTipoCat(tipo);
      const esComplementaria = agrupador != null && naturaleza !== naturalezaPorTipoCat(tipo);
      const padre = padreCod ? idPorCodigo.get(padreCod) : undefined;
      const nivel = padre ? padre.nivel + 1 : 1;
      const r = await query<any>(
        `INSERT INTO accounting_accounts
           (company_id, parent_id, codigo, nombre, codigo_agrupador, tipo, naturaleza,
            es_complementaria, nivel, permite_movimientos, requiere_tercero, moneda, activa)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,false,'MXN',true)
         ON CONFLICT (company_id, codigo) DO NOTHING
         RETURNING id`,
        [companyId, padre?.id || null, f.codigo, (f.nombre || f.codigo).slice(0, 250),
         agrupador, tipo, naturaleza, esComplementaria, nivel, esHoja(f.codigo)]);
      if (r.rows[0]) { idPorCodigo.set(f.codigo, { id: r.rows[0].id, nivel }); rep.creadas++; }
      await query(`DELETE FROM accounting_cuentas_excluidas WHERE company_id=$1 AND codigo=$2`, [companyId, f.codigo]).catch(() => {});
    } catch (e: any) {
      rep.errores.push(`${f.codigo}: ${(e?.message || 'no se pudo crear').toString().slice(0, 140)}`);
    }
  }

  // Rellena el agrupador que quedó vacío heredándolo del padre (como «Asignar agrupador»).
  if (rep.creadas > 0) { try { await asignarAgrupadorFaltante(companyId); } catch { /* no crítico */ } }

  return rep;
}

/**
 * Rellena el AGRUPADOR de las cuentas que no lo tienen, heredándolo del padre.
 *
 * El respaldo trae subcuentas sin agrupador del SAT (el import ya hereda lo que
 * puede, pero quedan huecos cuando el padre tampoco lo traía y se llenó después).
 * Esto propaga hacia abajo en varias pasadas: en cuanto un padre tiene agrupador,
 * la siguiente pasada se lo pone a sus hijas vacías. Sólo toca las VACÍAS.
 */
export async function asignarAgrupadorFaltante(companyId: string): Promise<{ rellenadas: number }> {
  let total = 0;
  for (let pasada = 0; pasada < 12; pasada++) {
    const r = await query(
      `UPDATE accounting_accounts a
          SET codigo_agrupador = p.codigo_agrupador, updated_at = NOW()
         FROM accounting_accounts p
        WHERE a.parent_id = p.id AND a.company_id = $1
          AND (a.codigo_agrupador IS NULL OR a.codigo_agrupador = '')
          AND p.codigo_agrupador IS NOT NULL AND p.codigo_agrupador <> ''`,
      [companyId]);
    const n = r.rowCount || 0;
    total += n;
    if (n === 0) break;
  }
  return { rellenadas: total };
}

/** Los códigos agrupadores del Anexo 24 (referencia), para el desplegable. */
/**
 * PROPONE el agrupador SAT de las cuentas que hoy NO lo tienen, comparando el
 * catálogo con el Anexo 24 (paso 2 del flujo: subir catálogo → asignar agrupador →
 * subir respaldo). Reusa el mapeador (`proponerMapeo`), que mira, en este orden:
 *
 *   1. El CÓDIGO de la propia cuenta, si el catálogo ya viene numerado como el
 *      Anexo 24: la cuenta `401-01` ES la `401.01` del SAT. Es el dato más firme
 *      que hay, y se confirma contra la tabla de agrupadores de la base.
 *   2. El NOMBRE de las cuentas SUMARIAS contra el Anexo 24.
 *   3. Las hojas HEREDAN de su sumaria (una subcuenta de cliente no se llama como
 *      un rubro del SAT, pero su mayor sí).
 *
 * Sólo PROPONE, con su grado de confianza y su razón; el usuario confirma antes de
 * aplicar (lo pidió así, escaldado por deducciones a ciegas). Los códigos propios
 * son puro dígito, así que se le pasa el parentesco ya resuelto (`yaMarcadas`).
 */
export interface PropuestaAgrupador {
  id: string; codigo: string; nombre: string;
  agrupador: string; agrupadorNombre?: string;
  confianza: string; razon: string;
}
export async function proponerAgrupadoresDelCatalogo(companyId: string) {
  const cuentas = await listarCuentas(companyId, { soloActivas: false });
  const porId = new Map<string, any>(cuentas.map((c: any) => [c.id, c]));
  const porCodigo = new Map<string, any>(cuentas.map((c: any) => [c.codigo, c]));
  const conHijos = new Set<string>(cuentas.map((c: any) => c.parent_id).filter(Boolean));

  const filas: FilaBalanza[] = cuentas.map((c: any) => ({
    cuenta: c.codigo,
    nombre: c.nombre,
    naturaleza: c.naturaleza === 'DEUDORA' ? 'D' : 'A',
    saldoInicial: 0, debe: 0, haber: 0, saldoFinal: 0,
    padre: c.parent_id ? (porId.get(c.parent_id)?.codigo ?? null) : null,
    hoja: !conHijos.has(c.id),
  }));

  let props = proponerMapeo(filas, { yaMarcadas: true, agrupadoresValidos: await agrupadoresValidos() });
  props = await conNombresDelSat(props);

  const propuestas: PropuestaAgrupador[] = [];
  for (const p of props) {
    const c = porCodigo.get(p.cuenta);
    if (!c || c.codigo_agrupador) continue;   // ya tiene agrupador: no se toca
    if (!p.agrupador) continue;               // el motor no logró proponer (conflicto/ninguna)
    propuestas.push({
      id: c.id, codigo: c.codigo, nombre: c.nombre,
      agrupador: p.agrupador, agrupadorNombre: p.agrupadorNombre,
      confianza: p.confianza, razon: p.razon,
    });
  }
  const por = (k: string) => propuestas.filter((x) => x.confianza === k).length;
  const sinAgrupador = cuentas.filter((c: any) => !c.codigo_agrupador).length;
  return {
    propuestas,
    resumen: {
      sinAgrupador,
      conPropuesta: propuestas.length,
      sinPropuesta: sinAgrupador - propuestas.length,
      alta: por('ALTA'), media: por('MEDIA'), baja: por('BAJA'),
      conAgrupador: cuentas.length - sinAgrupador,
      total: cuentas.length,
    },
  };
}

/**
 * Aplica los agrupadores que el usuario CONFIRMÓ de la propuesta. Reusa
 * `actualizarCuenta`, que valida cada agrupador contra el Anexo 24; nada a ciegas.
 */
export async function aplicarAgrupadoresPropuestos(
  companyId: string, items: Array<{ id: string; codigo?: string; agrupador: string }>,
): Promise<{ aplicadas: number; errores: string[] }> {
  let aplicadas = 0;
  const errores: string[] = [];
  for (const it of items || []) {
    if (!it?.id || !it?.agrupador) continue;
    try {
      await actualizarCuenta(companyId, it.id, { codigoAgrupador: String(it.agrupador).trim() });
      aplicadas++;
    } catch (e: any) {
      errores.push(`${it.codigo || it.id}: ${(e?.message || 'no se pudo').toString().slice(0, 120)}`);
    }
  }
  return { aplicadas, errores };
}

export async function listarAgrupadoresSat(): Promise<Array<{ codigo: string; nombre: string; nivel: number; tipo: string; naturaleza: string }>> {
  const r = await query<any>(
    `SELECT codigo, nombre, nivel, tipo, naturaleza FROM sat_codigos_agrupadores ORDER BY codigo`);
  return r.rows;
}

/**
 * Desactivar, nunca borrar.
 *
 * Una cuenta que tuvo movimientos no puede desaparecer: la póliza que la usó
 * quedaría apuntando al vacío y la balanza del año pasado dejaría de armarse.
 * Es el mismo principio del Kardex y de las pólizas.
 */
export async function desactivarCuenta(companyId: string, id: string) {
  const hijos = await query<any>(
    `SELECT COUNT(*)::int AS n FROM accounting_accounts WHERE parent_id = $1 AND activa`,
    [id],
  );
  if (hijos.rows[0].n > 0) {
    throw new Error(
      `No se puede desactivar: tiene ${hijos.rows[0].n} subcuenta(s) activa(s). ` +
      `Desactiva primero las subcuentas.`,
    );
  }
  const r = await query<any>(
    `UPDATE accounting_accounts SET activa = FALSE, updated_at = NOW()
      WHERE company_id = $1 AND id = $2 RETURNING *`,
    [companyId, id],
  );
  return r.rows[0];
}

/**
 * Borrado REAL — para limpiar el catálogo recién importado, que "trae errores".
 *
 * A diferencia de desactivar, la cuenta desaparece. Sólo cuando es SEGURO: sin
 * subcuentas y sin movimientos en pólizas. Si tiene pólizas se rechaza y se manda
 * a «Cambio de cuenta» para reasignar primero — nunca se borra historia. Los
 * saldos por periodo son derivados (se recalculan de las pólizas), así que esos
 * sí se quitan; las equivalencias caen solas (ON DELETE CASCADE).
 */
/** La cuenta temporal de migración (suspense) — donde caen las partidas de una
 *  cuenta que se borra, para no perderlas y reasignarlas luego. */
async function asegurarCuentaTemporal(companyId: string): Promise<string> {
  const cod = 'MIG-TEMPORAL';
  const ya = await query<any>('SELECT id FROM accounting_accounts WHERE company_id=$1 AND codigo=$2', [companyId, cod]);
  if (ya.rows[0]) return ya.rows[0].id;
  const r = await query<any>(
    `INSERT INTO accounting_accounts
       (company_id, codigo, nombre, tipo, naturaleza, nivel, permite_movimientos, requiere_tercero, moneda, activa)
     VALUES ($1,$2,$3,'ACTIVO','DEUDORA',1,true,false,'MXN',true)
     ON CONFLICT (company_id, codigo) DO UPDATE SET updated_at=NOW()
     RETURNING id`,
    [companyId, cod, 'CUENTA TEMPORAL DE MIGRACIÓN (reasignar)']);
  return r.rows[0].id;
}

export async function eliminarCuenta(companyId: string, id: string) {
  const cta = await obtenerCuenta(companyId, id);
  if (!cta) throw new Error('La cuenta no existe.');

  const hijos = await query<any>(
    `SELECT COUNT(*)::int AS n FROM accounting_accounts WHERE parent_id = $1`, [id]);
  if (hijos.rows[0].n > 0) {
    throw new Error(
      `No se puede borrar «${cta.codigo}»: tiene ${hijos.rows[0].n} subcuenta(s). ` +
      `Bórralas primero — así no se borra un grupo entero por error.`);
  }

  /* Las partidas NO se pierden: se pasan a la cuenta temporal de migración
   * (MIG-TEMPORAL), como pediste, para reasignarlas luego con «Cambio de cuenta».
   * Antes se rechazaba el borrado; ahora se limpia y la cuenta se puede quitar. */
  let partidasMovidas = 0;
  const movs = await query<any>(
    `SELECT COUNT(*)::int AS n FROM journal_lines WHERE account_id = $1`, [id]);
  if (movs.rows[0].n > 0) {
    const tempId = await asegurarCuentaTemporal(companyId);
    const r = await query(
      `UPDATE journal_lines SET account_id = $2 WHERE account_id = $1`, [id, tempId]);
    partidasMovidas = r.rowCount || 0;
  }

  await query('DELETE FROM accounting_period_balances WHERE account_id = $1', [id]);
  await query('DELETE FROM accounting_accounts WHERE company_id = $1 AND id = $2', [companyId, id]);

  /* Lápida: que el import del respaldo NO la vuelva a crear (era el reclamo
   * «te vuelve a poner la cuenta que eliminaste»). */
  await query(
    `INSERT INTO accounting_cuentas_excluidas (company_id, codigo, motivo)
     VALUES ($1, $2, $3) ON CONFLICT (company_id, codigo) DO NOTHING`,
    [companyId, cta.codigo,
     `Borrada a mano${partidasMovidas ? `; ${partidasMovidas} partida(s) a MIG-TEMPORAL` : ''}`]);

  return { id, codigo: cta.codigo, nombre: cta.nombre, partidasMovidas };
}

/* ── Limpieza de cuentas con CÓDIGO inválido (folios/fechas colados por el import) ──
 * Contalink a veces mete en la columna del código un folio o fecha de póliza
 * («2026-05-C-44», «2026-05-D-7»). El validador del importador YA los rechaza al
 * entrar; esto limpia las que ENTRARON antes de ese validador. Clasifica:
 *   · SIN movimientos ni subcuentas → se BORRAN (basura pura) y se deja lápida.
 *   · CON movimientos o subcuentas   → NO se borran (hay datos): se DESACTIVAN y se
 *     listan para reasignarlas a mano con «Cambio de cuenta». */
interface CuentaInvalida {
  id: string; codigo: string; nombre: string; movimientos: number; hijos: number;
}

async function detectarCuentasConCodigoInvalido(companyId: string): Promise<CuentaInvalida[]> {
  const r = await query<any>(
    `SELECT c.id, c.codigo, c.nombre,
            (SELECT COUNT(*)::int FROM journal_lines l WHERE l.account_id = c.id) AS movimientos,
            (SELECT COUNT(*)::int FROM accounting_accounts h WHERE h.parent_id = c.id) AS hijos
       FROM accounting_accounts c
      WHERE c.company_id = $1
      ORDER BY c.codigo`, [companyId]);
  return r.rows
    .filter((x: any) => !esCodigoCuentaValido(x.codigo))
    .map((x: any) => ({ id: x.id, codigo: x.codigo, nombre: x.nombre, movimientos: Number(x.movimientos), hijos: Number(x.hijos) }));
}

/** Previsualiza las cuentas con código inválido (no borra nada). */
export async function previsualizarLimpiezaCuentas(companyId: string) {
  const malas = await detectarCuentasConCodigoInvalido(companyId);
  const borrables = malas.filter((c) => c.movimientos === 0 && c.hijos === 0);
  const conDatos = malas.filter((c) => c.movimientos > 0 || c.hijos > 0);
  return { total: malas.length, borrables, conDatos };
}

/** Limpia las cuentas con código inválido: borra las vacías, desactiva las que
 *  tienen datos. Devuelve el reporte de lo hecho. */
export async function limpiarCuentasConCodigoInvalido(companyId: string) {
  const malas = await detectarCuentasConCodigoInvalido(companyId);
  const borradas: Array<{ codigo: string; nombre: string }> = [];
  const desactivadas: Array<{ codigo: string; nombre: string; movimientos: number; hijos: number }> = [];

  for (const c of malas) {
    if (c.movimientos === 0 && c.hijos === 0) {
      // Basura pura: se borra y se deja lápida (que el re-import no la recree).
      await query('DELETE FROM accounting_period_balances WHERE account_id = $1', [c.id]);
      await query('DELETE FROM accounting_accounts WHERE company_id = $1 AND id = $2', [companyId, c.id]);
      await query(
        `INSERT INTO accounting_cuentas_excluidas (company_id, codigo, motivo)
         VALUES ($1, $2, $3) ON CONFLICT (company_id, codigo) DO NOTHING`,
        [companyId, c.codigo, 'Código inválido (folio/fecha) — limpieza automática']);
      borradas.push({ codigo: c.codigo, nombre: c.nombre });
    } else {
      // Tiene datos: no se borra. Se desactiva para sacarla de la operación.
      await query(
        `UPDATE accounting_accounts SET activa = false, updated_at = NOW() WHERE company_id = $1 AND id = $2`,
        [companyId, c.id]);
      desactivadas.push({ codigo: c.codigo, nombre: c.nombre, movimientos: c.movimientos, hijos: c.hijos });
    }
  }
  logger.info(`[catalogo] limpieza de códigos inválidos: ${borradas.length} borradas, ${desactivadas.length} desactivadas (empresa ${companyId})`);
  return { total: malas.length, borradas, desactivadas };
}

/* ═══════════════════════════════════════════════════════════════════════════
   5. EQUIVALENCIAS CON OTROS CATÁLOGOS
   ═══════════════════════════════════════════════════════════════════════════ */

export async function listarCatalogosExternos(companyId: string) {
  const r = await query<any>(
    `SELECT catalogo, COUNT(*)::int AS cuentas
       FROM accounting_account_equivalences
      WHERE company_id = $1
      GROUP BY catalogo ORDER BY catalogo`,
    [companyId],
  );
  return r.rows;
}

export async function fijarEquivalencia(
  companyId: string,
  accountId: string,
  catalogo: string,
  codigoExterno: string,
  descripcion?: string,
) {
  if (!catalogo?.trim()) throw new Error('Falta el nombre del catálogo externo.');
  if (!codigoExterno?.trim()) throw new Error('Falta el código externo.');

  const cta = await obtenerCuenta(companyId, accountId);
  if (!cta) throw new Error('La cuenta no existe en esta empresa.');

  const r = await query<any>(
    `INSERT INTO accounting_account_equivalences
       (company_id, account_id, catalogo, codigo_externo, descripcion_externa)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (account_id, catalogo) DO UPDATE
       SET codigo_externo = EXCLUDED.codigo_externo,
           descripcion_externa = EXCLUDED.descripcion_externa
     RETURNING *`,
    [companyId, accountId, catalogo.trim().toUpperCase(), codigoExterno.trim(),
     descripcion ?? null],
  );
  return r.rows[0];
}

export async function equivalenciasDeCuenta(companyId: string, accountId: string) {
  const r = await query<any>(
    `SELECT * FROM accounting_account_equivalences
      WHERE company_id = $1 AND account_id = $2 ORDER BY catalogo`,
    [companyId, accountId],
  );
  return r.rows;
}

/* ═══════════════════════════════════════════════════════════════════════════
   6. REVISIÓN DEL CATÁLOGO
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * Lo que está mal ANTES de que importe.
 *
 * Un catálogo se revisa el día que se arma, no el día del envío al buzón ni el
 * día del cierre anual. Para entonces ya tiene movimientos encima y arreglarlo
 * cuesta diez veces más.
 */
export async function revisarCatalogo(companyId: string) {
  const avisos: Array<{ nivel: 'ERROR' | 'AVISO'; mensaje: string; cuentas?: string[] }> = [];

  const sinAgrupador = await query<any>(
    `SELECT codigo, nombre FROM accounting_accounts
      WHERE company_id=$1 AND activa AND permite_movimientos AND codigo_agrupador IS NULL
      ORDER BY codigo LIMIT 50`,
    [companyId],
  );
  if (sinAgrupador.rows.length) {
    avisos.push({
      nivel: 'AVISO',
      mensaje:
        `${sinAgrupador.rows.length} cuenta(s) de movimiento sin código agrupador. ` +
        `Hoy no estorba —la contabilidad es interna—, pero el día que se envíe ` +
        `el Anexo 24 hay que mapearlas con movimientos encima.`,
      cuentas: sinAgrupador.rows.map((c: any) => `${c.codigo} ${c.nombre}`),
    });
  }

  /* ── Sin clasificar NO es lo mismo que sin NIF ──
   *
   * El aviso viejo contaba como pendiente toda cuenta sin norma, y metía en el
   * mismo saco al IVA acreditable —al que NO le corresponde ninguna NIF de
   * valuación— con las que de verdad faltan por clasificar. Cincuenta cuentas
   * en una lista que no se puede vaciar entrenan a ignorar el aviso.
   *
   * Ahora sólo se reportan las que quedaron en DEPENDE: las genéricas, cuyo
   * tratamiento no se puede saber sin ver qué hay dentro. Ésas sí las tiene
   * que resolver la empresa, y son pocas. */
  const porClasificar = await query<any>(
    `SELECT codigo, nombre FROM accounting_accounts
      WHERE company_id=$1 AND activa AND permite_movimientos
        AND nif_aplica = 'DEPENDE'
      ORDER BY codigo LIMIT 50`,
    [companyId],
  );
  if (porClasificar.rows.length) {
    avisos.push({
      nivel: 'AVISO',
      mensaje:
        `${porClasificar.rows.length} cuenta(s) cuyo tratamiento NIF depende de qué ` +
        `se registre en ellas ("otros activos", "otros pasivos"). Clasifícalas para ` +
        `que el motor NIF pueda opinar; las demás ya están resueltas.`,
      cuentas: porClasificar.rows.map((c: any) => `${c.codigo} ${c.nombre}`),
    });
  }

  /* Una cuenta que dice ESPECIFICA sin norma es una incoherencia real. */
  const incoherentes = await query<any>(
    `SELECT codigo, nombre FROM accounting_accounts
      WHERE company_id=$1 AND activa AND nif_aplica='ESPECIFICA' AND nif_norma IS NULL
      ORDER BY codigo LIMIT 20`,
    [companyId],
  );
  if (incoherentes.rows.length) {
    avisos.push({
      nivel: 'ERROR',
      mensaje:
        `${incoherentes.rows.length} cuenta(s) marcadas como "con NIF específica" ` +
        `pero sin norma asignada.`,
      cuentas: incoherentes.rows.map((c: any) => `${c.codigo} ${c.nombre}`),
    });
  }

  /* Padre que además recibe movimientos: el trigger lo impide al insertar
   * hijos, pero un catálogo importado de fuera puede llegar así. */
  const padresConMov = await query<any>(
    `SELECT c.codigo, c.nombre FROM accounting_accounts c
      WHERE c.company_id=$1 AND c.permite_movimientos
        AND EXISTS (SELECT 1 FROM accounting_accounts h WHERE h.parent_id = c.id)
      ORDER BY c.codigo`,
    [companyId],
  );
  if (padresConMov.rows.length) {
    avisos.push({
      nivel: 'ERROR',
      mensaje:
        `${padresConMov.rows.length} cuenta(s) tienen subcuentas y además admiten ` +
        `movimientos. Su saldo no sería ni el propio ni el consolidado, y no habría ` +
        `forma de saber cuál se está leyendo.`,
      cuentas: padresConMov.rows.map((c: any) => `${c.codigo} ${c.nombre}`),
    });
  }

  const naturalezaRara = await query<any>(
    `SELECT codigo, nombre, tipo, naturaleza FROM accounting_accounts
      WHERE company_id=$1 AND activa AND NOT es_complementaria
        AND ((tipo IN ('ACTIVO','COSTO','GASTO','RIF') AND naturaleza='ACREEDORA')
          OR (tipo IN ('PASIVO','CAPITAL','INGRESO') AND naturaleza='DEUDORA'))
      ORDER BY codigo`,
    [companyId],
  );
  if (naturalezaRara.rows.length) {
    avisos.push({
      nivel: 'AVISO',
      mensaje:
        `${naturalezaRara.rows.length} cuenta(s) con naturaleza contraria a su tipo ` +
        `sin estar marcadas como complementarias. Si de verdad restan de su rubro ` +
        `(depreciación acumulada, estimaciones), márcalas; si no, la naturaleza está mal.`,
      cuentas: naturalezaRara.rows.map((c: any) => `${c.codigo} ${c.nombre} (${c.tipo}/${c.naturaleza})`),
    });
  }

  const total = await query<any>(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE permite_movimientos)::int AS movimiento
       FROM accounting_accounts WHERE company_id=$1 AND activa`,
    [companyId],
  );

  return {
    ...total.rows[0],
    avisos,
    errores: avisos.filter((a) => a.nivel === 'ERROR').length,
  };
}

export default {
  sembrarReferencias, faltantesDelAnexo24, activarContabilidad,
  listarCuentas, arbolDeCuentas, obtenerCuenta,
  crearCuenta, actualizarCuenta, desactivarCuenta, eliminarCuenta,
  listarCatalogosExternos, fijarEquivalencia, equivalenciasDeCuenta,
  revisarCatalogo,
};
