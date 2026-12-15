/**
 * NORMALIZADOR DEL CATÁLOGO — Etapa 4: LAS CORRECCIONES.
 *
 * El diagnóstico (Etapa 2) dice qué está mal. Aquí se arregla, y sólo lo que se
 * puede arreglar sin adivinar.
 *
 * ── LAS DOS CORRECCIONES, Y POR QUÉ SON DOS ────────────────────────────────
 *
 *   1. LA MÁSCARA de la empresa. Corrige el FUTURO: cómo se numerará la próxima
 *      cuenta. No toca ni un código existente. Es un UPDATE de un campo.
 *
 *   2. LOS CÓDIGOS que no siguen la estructura. Corrige el PASADO: reescribe
 *      códigos ya guardados, y por eso arrastra las referencias por texto y deja
 *      rastro, igual que el cambio de separador.
 *
 * Van separadas porque el riesgo no es el mismo y la decisión tampoco. Arreglar
 * la máscara es inofensivo y casi siempre lo correcto; reescribir códigos toca
 * datos del contribuyente. Un botón que hiciera las dos obligaría a aceptar la
 * segunda para conseguir la primera.
 *
 * ── LA REGLA DE ORO ────────────────────────────────────────────────────────
 * «NEXO no debe inventar cuentas.» De ahí las tres negativas de este archivo:
 *
 *   · Si la máscara deducida no es CONFIABLE, no se corrige nada. Medir contra
 *     una estructura dudosa y luego ESCRIBIR el resultado es la peor versión del
 *     problema que el diagnóstico evita.
 *   · Sólo se aplican las propuestas de certeza ALTA. Las de certeza MEDIA son
 *     justo aquellas donde el código admite varias lecturas, y elegir una sería
 *     inventar la clasificación contable de esa cuenta.
 *   · Si dos cuentas distintas aterrizan en el mismo código, no se ejecuta nada.
 *     Fundirlas sería perder una.
 *
 * Nada de esto mueve una sola partida: `journal_lines` apunta a la cuenta por su
 * UUID, no por su código. Lo que sí se mueve son las referencias por TEXTO, y
 * por eso van dentro de la misma transacción.
 */
import { createHash } from 'crypto';
import { query, transaction } from '../../config/database';
import { PoolClient } from 'pg';
import { deducirMascara, revisarCodigo, MascaraDeducida, Hallazgo } from './normalizador-catalogo.service';
import { REFERENCIAS } from './renumerar-separador.service';
import { cabeEnMascara, MASCARA_DEFAULT } from './mascara-cuenta';

interface Empresa { id: string; rfc: string; nombre: string }

interface Cuenta { id: string; codigo: string; nombre: string }

/** La empresa y su catálogo activo, que es de donde sale todo lo demás. */
/**
 * HUELLA DEL ESTADO ANALIZADO.
 *
 * La especificación del piloto lo pide con todas sus letras: «si cambió el
 * catálogo, las pólizas o los movimientos, invalidar la simulación y exigir una
 * nueva», y «verificar que el estado de los datos siga siendo el mismo que se
 * simuló».
 *
 * Sin esto, el flujo tenía un agujero silencioso: ejecutar vuelve a simular por
 * dentro —lo cual está bien— pero aplicaba lo que saliera ENTONCES, que no
 * tiene por qué ser lo que la persona revisó. Alguien da de alta tres cuentas
 * mientras el administrador lee la simulación, y se aplica un plan que nadie
 * vio. No es un fallo visible: es peor, porque el reporte final coincide
 * consigo mismo.
 *
 * Es el id de la cuenta y su código, en orden, más la máscara configurada: lo
 * único de lo que dependen las dos correcciones. Si cambia cualquiera de esos
 * datos, la huella cambia y la simulación caduca.
 */
export function huellaDeEstado(configurada: string | null, cuentas: Cuenta[]): string {
  const h = createHash('sha256');
  h.update(`mascara:${configurada || ''}`);
  for (const c of cuentas) h.update(`|${c.id}=${c.codigo}`);
  return h.digest('hex').slice(0, 16);
}

async function leer(companyId: string): Promise<{
  e: Empresa; configurada: string | null; cuentas: Cuenta[]; deducida: MascaraDeducida;
  huella: string;
}> {
  const emp = await query<any>(
    'SELECT id, rfc, business_name, mascara_cuenta FROM companies WHERE id=$1', [companyId]);
  if (!emp.rows[0]) throw new Error('No existe esa empresa.');
  const r = emp.rows[0];

  const ctas = await query<any>(
    `SELECT id, codigo, nombre FROM accounting_accounts
      WHERE company_id=$1 AND activa ORDER BY codigo`, [companyId]);

  const configurada = r.mascara_cuenta ? String(r.mascara_cuenta).replace(/\s/g, '') : null;
  return {
    e: { id: r.id, rfc: r.rfc, nombre: r.business_name },
    configurada,
    huella: huellaDeEstado(configurada, ctas.rows),
    cuentas: ctas.rows,
    deducida: deducirMascara(ctas.rows.map((c: any) => c.codigo)),
  };
}

/* ═══════════════ 1. LA MÁSCARA: corregir cómo se numerará ═══════════════ */

export interface PlanMascara {
  empresa: Empresa;
  actual: string | null;
  propuesta: string | null;
  certeza: number;
  confiable: boolean;
  cuentas: number;
  /**
   * Cuántas cuentas NO caben en cada máscara.
   *
   * ESTE ES EL NÚMERO QUE IMPORTA, y no se explica solo. El motor que numera
   * una cuenta nueva (`digitosEnMascara`) se rinde cuando al código le SOBRAN
   * dígitos para la máscara. Con una máscara más corta que el catálogo, todas
   * las cuentas largas se quedan sin número automático para sus hijas: la
   * pantalla no propone nada y nadie sabe por qué.
   */
  noCabenAhora: number;
  noCabenDespues: number;
  avisos: string[];
  ejecutable: boolean;
  /** Del estado que se analizó. Hay que devolverla al aplicar (ver `huellaDeEstado`). */
  huella: string;
}

export async function simularMascara(companyId: string): Promise<PlanMascara> {
  const { e, configurada, cuentas, deducida, huella } = await leer(companyId);
  const avisos: string[] = [];

  /* CONTRA LA GENÉRICA cuando la empresa no tiene máscara, que es lo que el
   * motor usa de verdad en ese caso. Decir «0 no caben» porque no hay máscara
   * configurada sería mentir: el problema existe igual, sólo que escondido. */
  const hoy = configurada || MASCARA_DEFAULT;
  const noCabenAhora = cuentas.filter((c) => !cabeEnMascara(c.codigo, hoy)).length;
  const noCabenDespues = deducida.mascara
    ? cuentas.filter((c) => !cabeEnMascara(c.codigo, deducida.mascara)).length
    : 0;

  let ejecutable = true;

  if (!deducida.mascara) {
    avisos.push('No se pudo deducir la estructura del catálogo, así que no hay nada que proponer.');
    ejecutable = false;
  } else if (!deducida.confiable) {
    avisos.push(
      `La estructura deducida sólo explica el ${Math.round(deducida.certeza * 100)}% del ` +
      'catálogo. No se cambia la máscara con una lectura dudosa: primero hay que ver por qué ' +
      'el catálogo mezcla dos estructuras.');
    ejecutable = false;
  } else if (configurada === deducida.mascara) {
    avisos.push('La máscara configurada YA es la que usa el catálogo. No hay nada que corregir.');
    ejecutable = false;
  }

  /* La guardia que de verdad protege: si la propuesta dejara FUERA a más cuentas
   * que la de ahora, no es una corrección, es un retroceso. Nunca debería pasar
   * —la deducida sale del propio catálogo—, y justo por eso conviene que falle
   * ruidosamente el día que pase. */
  if (ejecutable && noCabenDespues > noCabenAhora) {
    avisos.push(
      `La estructura propuesta dejaría fuera a ${noCabenDespues} cuenta(s) y la configurada ` +
      `deja fuera a ${noCabenAhora}. No se ejecuta: una corrección que empeora no es corrección.`);
    ejecutable = false;
  }

  if (ejecutable) {
    if (noCabenAhora) {
      avisos.push(
        `Hoy hay ${noCabenAhora} cuenta(s) que no caben en «${hoy}»${configurada ? '' : ' (la genérica, porque esta empresa no tiene máscara)'}: el motor NO ` +
        'sabe numerar a sus hijas y la pantalla de alta no propone código. Con la propuesta ' +
        `quedan ${noCabenDespues}.`);
    }
    avisos.push(
      'Esto NO toca ningún código existente ni ninguna póliza: sólo cambia con qué estructura ' +
      'nacerán las cuentas nuevas.');
  }

  return {
    empresa: e,
    actual: configurada,
    propuesta: deducida.mascara,
    certeza: deducida.certeza,
    confiable: deducida.confiable,
    cuentas: cuentas.length,
    noCabenAhora, noCabenDespues,
    avisos, ejecutable, huella,
  };
}

export interface ResultadoMascara {
  empresa: string; antes: string | null; despues: string; cuentas: number;
}

export async function ejecutarMascara(
  companyId: string, opciones: { userId?: string; email?: string; huella?: string } = {},
): Promise<ResultadoMascara> {
  /* Se vuelve a simular DENTRO: entre que alguien miró la pantalla y apretó el
   * botón, el catálogo pudo crecer y la deducción cambiar. */
  const plan = await simularMascara(companyId);
  if (!plan.ejecutable || !plan.propuesta) {
    throw new Error(plan.avisos[0] || 'No hay máscara que corregir en esta empresa.');
  }
  /* En una const aparte, y no es por gusto de TypeScript: dentro del closure
   * `plan.propuesta` vuelve a ser `string | null` y el día que alguien mueva la
   * guardia de sitio, esto no compila en vez de escribir un NULL en la máscara. */
  const nueva: string = plan.propuesta;

  /* LA SIMULACIÓN QUE SE REVISÓ, Y NO OTRA. Si el catálogo cambió entre la
   * simulación y el botón, se para: aplicar un plan que nadie vio es peor que
   * no aplicar nada, porque el reporte final cuadra consigo mismo y nada apunta
   * a que se aplicó otra cosa. */
  if (!opciones.huella) {
    throw new Error('Hay que simular antes de aplicar: falta la huella de la simulación revisada.');
  }
  if (opciones.huella !== plan.huella) {
    throw new Error(
      'El catálogo cambió desde que simulaste, así que esta simulación ya no vale. ' +
      'Vuelve a simular y revisa el plan nuevo antes de aplicarlo.');
  }

  return transaction(async (client: PoolClient) => {
    await client.query('UPDATE companies SET mascara_cuenta=$2 WHERE id=$1',
      [companyId, nueva]);

    /* Rastro SIN cuenta: esto es de la empresa, no de un código. `account_id`
     * queda en NULL a propósito, y por eso la columna admite NULL. */
    await client.query(
      `INSERT INTO accounting_renumeraciones
         (company_id, account_id, codigo_anterior, codigo_nuevo, motivo, detalle, user_id, user_email)
       VALUES ($1, NULL, $2, $3, 'MASCARA', $4, $5::uuid, NULLIF($6, ''))`,
      [companyId, plan.actual || '(ninguna)', nueva,
       `Deducida del catalogo con ${Math.round(plan.certeza * 100)}% de certeza sobre ${plan.cuentas} cuentas`,
       opciones.userId || null, opciones.email || '']);

    return {
      empresa: plan.empresa.rfc,
      antes: plan.actual,
      despues: nueva,
      cuentas: plan.cuentas,
    };
  });
}

/* ═══════════ 2. LOS CÓDIGOS: corregir lo que ya está escrito ═══════════ */

export interface CambioCodigo {
  id: string; de: string; a: string; nombre: string; clase: string;
}

export interface PlanCodigos {
  empresa: Empresa;
  mascara: string | null;
  cambios: CambioCodigo[];
  /** Los hallazgos que NO se tocan: no hay una sola lectura posible. */
  aMano: Array<{ codigo: string; nombre: string; clase: string; explicacion: string }>;
  choques: Array<{ de: string; a: string; ocupadoPor: string }>;
  referencias: Array<{ tabla: string; columna: string; filas: number }>;
  avisos: string[];
  ejecutable: boolean;
  /** Del estado que se analizó. Hay que devolverla al aplicar (ver `huellaDeEstado`). */
  huella: string;
}

export async function simularCodigos(companyId: string): Promise<PlanCodigos> {
  const { e, cuentas, deducida, huella } = await leer(companyId);
  const avisos: string[] = [];
  const vacio = (motivo: string): PlanCodigos => {
    avisos.push(motivo);
    return {
      empresa: e, mascara: deducida.mascara, cambios: [], aMano: [],
      choques: [], referencias: [], avisos, ejecutable: false, huella,
    };
  };

  if (!deducida.mascara) return vacio('No se pudo deducir la estructura del catálogo.');
  if (!deducida.confiable) {
    return vacio(
      `La estructura deducida sólo explica el ${Math.round(deducida.certeza * 100)}% del catálogo. ` +
      'NO se reescribe ningún código contra una lectura dudosa.');
  }

  const hallazgos: Hallazgo[] = [];
  for (const c of cuentas) {
    const h = revisarCodigo(c, deducida);
    if (h) hallazgos.push(h);
  }

  /* Sólo lo inequívoco. Lo demás se enseña, no se toca. */
  const seguros = hallazgos.filter((h) => h.propuesta && h.certeza === 'ALTA');
  const aMano = hallazgos
    .filter((h) => !(h.propuesta && h.certeza === 'ALTA'))
    .map((h) => ({ codigo: h.codigo, nombre: h.nombre, clase: h.clase, explicacion: h.explicacion }));

  const cambios: CambioCodigo[] = seguros.map((h) => ({
    id: h.cuentaId, de: h.codigo, a: h.propuesta!, nombre: h.nombre, clase: h.clase,
  }));

  const choques: PlanCodigos['choques'] = [];

  /* a) Dos cuentas distintas que aterrizan en el mismo código. Fundirlas
   *    perdería una, así que esto detiene TODO el lote. */
  const porDestino = new Map<string, CambioCodigo[]>();
  for (const c of cambios) {
    if (!porDestino.has(c.a)) porDestino.set(c.a, []);
    porDestino.get(c.a)!.push(c);
  }
  for (const [destino, grupo] of porDestino) {
    if (grupo.length > 1) {
      choques.push({
        de: grupo.map((g) => g.de).join(' y '), a: destino,
        ocupadoPor: `${grupo.length} cuentas distintas caerían aquí`,
      });
    }
  }

  /* b) El destino ya lo ocupa una cuenta que NO cambia. */
  if (cambios.length) {
    const ocup = await query<any>(
      `SELECT codigo, nombre FROM accounting_accounts
        WHERE company_id=$1 AND codigo = ANY($2) AND NOT (id = ANY($3))`,
      [companyId, cambios.map((c) => c.a), cambios.map((c) => c.id)]);
    for (const o of ocup.rows) {
      const c = cambios.find((x) => x.a === o.codigo);
      if (c) choques.push({ de: c.de, a: c.a, ocupadoPor: o.nombre });
    }
  }

  /* c) Una cadena: el destino de una cuenta es el origen de otra. Escribirlas
   *    una a una chocaría a mitad del lote según el orden, lo que convierte el
   *    resultado en una lotería. Se para y se resuelve a mano. */
  const origenes = new Set(cambios.map((c) => c.de));
  for (const c of cambios) {
    if (origenes.has(c.a)) {
      choques.push({
        de: c.de, a: c.a,
        ocupadoPor: 'otra cuenta que también se renumeraría (hay que hacerlo en orden, a mano)',
      });
    }
  }

  /* Las referencias por texto que habrá que arrastrar. */
  const referencias: PlanCodigos['referencias'] = [];
  if (cambios.length) {
    const viejos = cambios.map((c) => c.de);
    for (const r of REFERENCIAS) {
      try {
        const n = await query<any>(
          `SELECT count(*)::int AS n FROM ${r.tabla}
            WHERE company_id=$1 AND ${r.columna} = ANY($2)`, [companyId, viejos]);
        if (n.rows[0]?.n) referencias.push({ ...r, filas: n.rows[0].n });
      } catch {
        referencias.push({ ...r, filas: -1 });
      }
    }
  }

  if (choques.length) {
    avisos.push(
      `${choques.length} cambio(s) chocarían con un código ya ocupado. No se ejecuta NADA ` +
      'mientras queden: aplicar la mitad del lote dejaría el catálogo peor que ahora.');
  }
  if (aMano.length) {
    avisos.push(
      `${aMano.length} cuenta(s) se quedan como están: su código admite más de una lectura y ` +
      'elegir una sería inventar su clasificación contable. Se corrigen a mano en el catálogo.');
  }
  const totalRef = referencias.filter((r) => r.filas > 0).reduce((s, r) => s + r.filas, 0);
  if (totalRef) {
    avisos.push(
      `Se reescribirán ${totalRef} referencia(s) por código en la misma transacción ` +
      '(asignación de cuentas, activos fijos, reglas de codificación, clientes).');
  }
  if (cambios.length) {
    avisos.push('Las pólizas no se mueven: apuntan a la cuenta por su identificador, no por el código. ' +
      'El código agrupador del SAT tampoco se toca.');
  }

  return {
    empresa: e, mascara: deducida.mascara, cambios, aMano, choques, referencias, avisos, huella,
    ejecutable: cambios.length > 0 && choques.length === 0,
  };
}

export interface ResultadoCodigos {
  empresa: string; cuentas: number; referencias: number;
  detalle: Array<{ tabla: string; columna: string; filas: number }>;
}

export async function ejecutarCodigos(
  companyId: string, opciones: { userId?: string; email?: string; huella?: string } = {},
): Promise<ResultadoCodigos> {
  const plan = await simularCodigos(companyId);
  if (!plan.ejecutable) {
    throw new Error(
      plan.choques.length
        ? `No se puede ejecutar: ${plan.choques.length} código(s) de destino están ocupados ` +
          `(por ejemplo «${plan.choques[0].a}»: ${plan.choques[0].ocupadoPor}).`
        : 'No hay ningún código que se pueda corregir sin adivinar.');
  }

  /* LA SIMULACIÓN QUE SE REVISÓ, Y NO OTRA. Si el catálogo cambió entre la
   * simulación y el botón, se para: aplicar un plan que nadie vio es peor que
   * no aplicar nada, porque el reporte final cuadra consigo mismo y nada apunta
   * a que se aplicó otra cosa. */
  if (!opciones.huella) {
    throw new Error('Hay que simular antes de aplicar: falta la huella de la simulación revisada.');
  }
  if (opciones.huella !== plan.huella) {
    throw new Error(
      'El catálogo cambió desde que simulaste, así que esta simulación ya no vale. ' +
      'Vuelve a simular y revisa el plan nuevo antes de aplicarlo.');
  }

  return transaction(async (client: PoolClient) => {
    const detalle: ResultadoCodigos['detalle'] = [];

    /* 1. EL CATÁLOGO, una a una: así el índice único dice CUÁL falló. */
    for (const c of plan.cambios) {
      await client.query(
        'UPDATE accounting_accounts SET codigo=$3, updated_at=NOW() WHERE company_id=$1 AND id=$2',
        [companyId, c.id, c.a]);
    }

    /* 2. LAS REFERENCIAS POR TEXTO, emparejadas por valor exacto. Nunca un
     *    `replace` a ciegas: la columna puede traer algo que no es un código. */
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
      const n = res.rowCount || 0;
      if (n) { detalle.push({ tabla: r.tabla, columna: r.columna, filas: n }); totalRef += n; }
    }

    /* 3. RASTRO. Qué código tenía antes cada cuenta, y por qué se cambió. */
    await client.query(
      `INSERT INTO accounting_renumeraciones
         (company_id, account_id, codigo_anterior, codigo_nuevo, motivo, detalle, user_id, user_email)
       SELECT $1, m.id::uuid, m.viejo, m.nuevo, 'CODIGO', m.clase, $6::uuid, NULLIF($7, '')
         FROM (SELECT unnest($2::text[]) AS id, unnest($3::text[]) AS viejo,
                      unnest($4::text[]) AS nuevo, unnest($5::text[]) AS clase) AS m`,
      [companyId, plan.cambios.map((c) => c.id), viejos, nuevos,
       plan.cambios.map((c) => c.clase), opciones.userId || null, opciones.email || '']);

    return {
      empresa: plan.empresa.rfc,
      cuentas: plan.cambios.length,
      referencias: totalRef,
      detalle,
    };
  });
}
