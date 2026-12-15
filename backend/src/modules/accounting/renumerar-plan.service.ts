/**
 * RENUMERAR SEGÚN UNA LISTA QUE DECIDIÓ UNA PERSONA.
 *
 * El otro renumerador —`renumerar-serie.service`— CALCULA el destino: toma una
 * familia y la deja consecutiva. Este no calcula nada: recibe los pares
 * «este código pasa a ser este otro», uno por uno, tal como salen de la hoja de
 * cálculo del catálogo con una columna añadida a mano.
 *
 * Por qué hacen falta los dos. Un catálogo que creció a lo largo de los años no
 * siempre se arregla con una regla: hay proveedores en `2-0-00-00-001`, otros en
 * `2-1-00-37` y alguno ya en `2-10-05-001`, y cuál va con cuál lo sabe quien
 * lleva la contabilidad, no un algoritmo. Lo que sí puede hacer el programa es
 * aplicar esa decisión sin romper nada y sin que se le escape una referencia.
 *
 * LOS DOS CASOS QUE HAY QUE DISTINGUIR, porque la diferencia es la que decide
 * si los importes se tocan o no:
 *
 *   1. RENOMBRAR. El destino está libre, o lo deja libre otra cuenta de la misma
 *      lista. La cuenta sigue siendo la misma fila de la tabla y sólo cambia su
 *      etiqueta. Las pólizas apuntan a la cuenta por su identificador interno,
 *      así que NO hay cargos ni abonos que mover: están ya en la cuenta que
 *      ahora se llama distinto, y la balanza no se entera.
 *
 *   2. FUSIONAR. El destino ya existe como OTRA cuenta que no se mueve. Aquí sí
 *      hay que llevarse los cargos y abonos, porque son dos filas distintas y
 *      una va a desaparecer. Eso es irreversible —después ya no se puede saber
 *      cuál venía de dónde más que por el rastro— así que no se hace sola: hay
 *      que pedirla.
 */
import { createHash } from 'crypto';
import { query, transaction } from '../../config/database';
import { REFERENCIAS } from './renumerar-separador.service';

const MASCARA_DEFAULT = '#-##-##-###';
const norm = (s: string) => String(s || '').trim();
const sinEspacios = (s: string) => norm(s).replace(/\s+/g, '');

/** Un renglón de la lista: lo que hay hoy y lo que tiene que quedar. */
export interface Par {
  de: string;
  a: string;
  /** La fila de la hoja, para poder señalar dónde está el error. */
  fila?: number;
}

interface Cuenta {
  id: string;
  codigo: string;
  nombre: string;
  codigo_agrupador: string | null;
  permite_movimientos: boolean;
  movimientos: number;
}

export interface PlanLista {
  empresa: { id: string; rfc: string; nombre: string };
  mascara: string;
  /** Se renombran: el destino queda libre. */
  cambios: Array<{ id: string; de: string; a: string; nombre: string; movimientos: number }>;
  /** El destino ya existe y NO se mueve: hay que llevarse los importes. */
  fusiones: Array<{
    id: string; de: string; a: string; nombre: string;
    destinoId: string; nombreDestino: string; movimientos: number;
  }>;
  /** El código de origen no está en el catálogo de esta empresa. */
  noEncontradas: Array<{ de: string; a: string; fila?: number }>;
  /** Cuentas que no admiten movimientos: casi siempre son concentradoras. */
  concentradoras: Array<{ de: string; a: string; nombre: string }>;
  /** Renglones que ni se pueden leer: destino vacío, repetido o fuera de máscara. */
  rechazados: Array<{ de: string; a: string; fila?: number; motivo: string }>;
  /** Cuánta configuración guarda estos códigos como texto. */
  referencias: Array<{ tabla: string; columna: string; filas: number }>;
  avisos: string[];
  ejecutable: boolean;
  huella: string;
}

export interface OpcionesLista {
  pares: Par[];
  /** Incluir también las cuentas que no admiten movimientos. Por omisión NO. */
  incluirConcentradoras?: boolean;
  /** Permitir las fusiones, que son irreversibles. Por omisión NO. */
  permitirFusiones?: boolean;
}

/** La huella de la simulación: si el catálogo cambia, el plan revisado ya no vale. */
function huella(mascara: string, cuentas: Cuenta[], pares: Par[]): string {
  const h = createHash('sha256');
  h.update(`mascara:${mascara}`);
  for (const c of cuentas) h.update(`|${c.id}=${c.codigo}`);
  for (const p of pares) h.update(`|${p.de}>${p.a}`);
  return h.digest('hex').slice(0, 16);
}

/** ¿El código encaja en la máscara? `#` es un dígito; el separador, literal. */
function encaja(codigo: string, mascara: string): boolean {
  const segM = mascara.split('-');
  const segC = codigo.split('-');
  if (segM.length !== segC.length) return false;
  return segM.every((m, i) => new RegExp(`^\\d{${m.length}}$`).test(segC[i]));
}

async function leer(companyId: string) {
  const emp = (await query<any>(
    'SELECT id, rfc, business_name, mascara_cuenta FROM companies WHERE id=$1',
    [companyId])).rows[0];
  if (!emp) throw new Error('No existe esa empresa.');

  const ctas = (await query<any>(
    `SELECT a.id, a.codigo, a.nombre, a.codigo_agrupador, a.permite_movimientos,
            (SELECT count(*) FROM journal_lines l WHERE l.account_id = a.id)::int AS movimientos
       FROM accounting_accounts a
      WHERE a.company_id=$1 AND a.activa
      ORDER BY a.codigo`, [companyId])).rows as Cuenta[];

  return {
    e: { id: emp.id, rfc: emp.rfc, nombre: emp.business_name },
    mascara: emp.mascara_cuenta ? sinEspacios(emp.mascara_cuenta) : MASCARA_DEFAULT,
    cuentas: ctas,
  };
}

/**
 * Lee el plan sin tocar nada y dice, renglón por renglón, qué pasaría.
 */
export async function simularLista(
  companyId: string, op: OpcionesLista,
): Promise<PlanLista> {
  const { e, mascara, cuentas } = await leer(companyId);
  const hu = huella(mascara, cuentas, op.pares);
  const avisos: string[] = [];

  if (mascara.includes('.')) {
    return {
      empresa: e, mascara, cambios: [], fusiones: [], noEncontradas: [],
      concentradoras: [], rechazados: [], referencias: [], huella: hu, ejecutable: false,
      avisos: [
        `La máscara de esta empresa es «${mascara}», con punto. El código interno ` +
        'siempre lleva guion: el punto es del agrupador del SAT, que es otro dato. ' +
        'Corrige el separador antes de renumerar.'],
    };
  }

  const porCodigo = new Map(cuentas.map((c) => [c.codigo, c]));

  /* ── Primera vuelta: lo que ni se puede leer ───────────────────────────── */
  const rechazados: PlanLista['rechazados'] = [];
  const vistosDe = new Set<string>();
  const vistosA = new Set<string>();
  const limpios: Par[] = [];

  for (const p of op.pares) {
    const de = sinEspacios(p.de);
    const a = sinEspacios(p.a);
    const malo = (motivo: string) => rechazados.push({ de, a, fila: p.fila, motivo });

    if (!de || !a) { malo('Falta el código de origen o el de destino.'); continue; }
    if (de === a) continue;                        // no hay nada que hacer, ni es un error
    if (vistosDe.has(de)) { malo(`«${de}» aparece dos veces como origen.`); continue; }
    if (vistosA.has(a)) { malo(`Dos cuentas distintas quieren quedarse con «${a}».`); continue; }
    if (!encaja(a, mascara)) {
      malo(`«${a}» no encaja en la máscara «${mascara}» de esta empresa.`); continue;
    }
    vistosDe.add(de); vistosA.add(a);
    limpios.push({ de, a, fila: p.fila });
  }

  /* ── Segunda vuelta: contra el catálogo ────────────────────────────────── */
  const cambios: PlanLista['cambios'] = [];
  const fusiones: PlanLista['fusiones'] = [];
  const noEncontradas: PlanLista['noEncontradas'] = [];
  const concentradoras: PlanLista['concentradoras'] = [];

  for (const p of limpios) {
    const c = porCodigo.get(p.de);
    if (!c) { noEncontradas.push({ de: p.de, a: p.a, fila: p.fila }); continue; }

    if (!c.permite_movimientos) {
      concentradoras.push({ de: p.de, a: p.a, nombre: c.nombre });
      if (!op.incluirConcentradoras) continue;
    }

    /* ¿Está ocupado el destino? Si lo ocupa alguien que TAMBIÉN se mueve, el
     * código queda libre y esto es un simple renombrado en cadena: para eso
     * están las dos pasadas. Si lo ocupa alguien que se queda, son dos cuentas
     * de verdad y hay que fusionarlas. */
    const ocupante = porCodigo.get(p.a);
    if (ocupante && ocupante.id !== c.id && !vistosDe.has(ocupante.codigo)) {
      fusiones.push({
        id: c.id, de: p.de, a: p.a, nombre: c.nombre,
        destinoId: ocupante.id, nombreDestino: ocupante.nombre, movimientos: c.movimientos,
      });
      continue;
    }

    cambios.push({ id: c.id, de: p.de, a: p.a, nombre: c.nombre, movimientos: c.movimientos });
  }

  /* ── ¿ES SIQUIERA LA HOJA QUE TOCA? ─────────────────────────────────────
   *
   * Cuando casi ningún renglón aplica, el problema no es de los renglones: es
   * del archivo. Y el caso más fácil de cometer es subir la hoja de VUELTA
   * ATRÁS —la misma con las columnas al revés— que sólo sirve después de haber
   * renumerado. Se detecta probando la inversión: si al leerla del revés
   * encajarían muchos más renglones, está del revés y punto.
   *
   * Sin esto, lo que se ve es una lista de noventa y dos «no encaja en la
   * máscara», que es cierto pero no dice lo único que hace falta saber. */
  const malos = rechazados.length + noEncontradas.length;
  if (malos > op.pares.length / 2) {
    const alReves = op.pares.filter((p) => {
      const de = sinEspacios(p.a), a = sinEspacios(p.de);
      return de && a && de !== a && encaja(a, mascara) && porCodigo.has(de);
    }).length;
    const bien = cambios.length + fusiones.length;

    if (alReves > bien * 2 && alReves > op.pares.length / 2) {
      avisos.unshift(
        `Esta hoja parece estar AL REVÉS: leída del otro lado encajarían ` +
        `${alReves} renglones, y tal como viene sólo ${bien}. Lo más probable es que ` +
        'sea la hoja de vuelta atrás, que sólo sirve DESPUÉS de haber renumerado. ' +
        'Sube la hoja del catálogo, con el código de hoy en la columna CÓDIGO y el ' +
        'que debe quedar en la columna añadida.');
    } else {
      avisos.unshift(
        `De los ${op.pares.length} renglones de la hoja, ${malos} no aplican a este ` +
        'catálogo. Comprueba que la hoja sea de esta empresa, que esté al día, y que ' +
        'no se haya aplicado ya: una vez renumerado, los códigos de la columna CÓDIGO ' +
        'ya no existen.');
    }
  }

  /* ── Lo que hay que decir antes de que nadie pulse nada ────────────────── */
  if (noEncontradas.length) {
    avisos.push(
      `${noEncontradas.length} código(s) de la lista no están en el catálogo de esta ` +
      `empresa (por ejemplo «${noEncontradas[0].de}»). Repasa que la hoja sea de esta ` +
      'empresa y que la columna del código no se haya editado.');
  }
  if (concentradoras.length && !op.incluirConcentradoras) {
    avisos.push(
      `${concentradoras.length} de las cuentas de la lista NO admiten movimientos ` +
      `(por ejemplo «${concentradoras[0].de}» ${concentradoras[0].nombre}): suelen ser ` +
      'cuentas que agrupan a otras. Moverlas deja a sus hijas colgando de un código ' +
      'que ya no existe, y eso sí descuadra el balance. Se quedan fuera; si de verdad ' +
      'tienen que moverse, hay que marcarlo a propósito.');
  }
  if (concentradoras.length && op.incluirConcentradoras) {
    avisos.push(
      `Van a moverse ${concentradoras.length} cuenta(s) que agrupan a otras. ` +
      'Comprueba después que sus hijas sigan colgando de donde deben.');
  }
  if (fusiones.length) {
    const f = fusiones[0];
    avisos.push(
      `${fusiones.length} cuenta(s) van a parar a un código QUE YA EXISTE y que no se ` +
      `mueve (por ejemplo «${f.de}» ${f.nombre} → «${f.a}» ${f.nombreDestino}). Eso no ` +
      'es renumerar: es FUSIONAR dos cuentas, llevándose los cargos y los abonos de una ' +
      'a la otra. La balanza sigue cuadrando, pero la cuenta de origen desaparece y eso ' +
      'no se deshace.' +
      (op.permitirFusiones ? '' : ' Se quedan fuera mientras no se marque a propósito.'));
  }
  if (rechazados.length) {
    avisos.push(`${rechazados.length} renglón(es) no se pueden leer; están listados aparte.`);
  }

  const aplicables = [...cambios, ...(op.permitirFusiones ? fusiones : [])];
  const conMovs = aplicables.filter((c) => c.movimientos > 0).length;
  if (conMovs) {
    const soloRenombre = cambios.filter((c) => c.movimientos > 0).length;
    avisos.push(
      `${conMovs} de las ${aplicables.length} cuenta(s) tienen partidas. En las ` +
      `${soloRenombre} que sólo cambian de código NO se mueve ninguna: la póliza apunta ` +
      'a la cuenta por su identificador interno, así que importes, fechas, UUID y saldos ' +
      'quedan igual y la balanza no cambia.' +
      (op.permitirFusiones && fusiones.length
        ? ` En las ${fusiones.length} que se fusionan sí se trasladan, a la cuenta que queda.`
        : ''));
  }

  /* ── Cuánta configuración guarda estos códigos como texto ──────────────── */
  const viejos = aplicables.map((c) => c.de);
  const referencias: PlanLista['referencias'] = [];
  if (viejos.length) {
    for (const r of REFERENCIAS) {
      try {
        const n = (await query<any>(
          `SELECT count(*)::int AS n FROM ${r.tabla}
            WHERE company_id=$1 AND ${r.columna} = ANY($2::text[])`,
          [companyId, viejos])).rows[0]?.n || 0;
        if (n) referencias.push({ tabla: r.tabla, columna: r.columna, filas: n });
      } catch { /* una base vieja puede no tener la tabla; no es motivo de parar */ }
    }
    const total = referencias.reduce((s, r) => s + r.filas, 0);
    if (total) {
      avisos.push(
        `Hay ${total} fila(s) de configuración que guardan estos códigos como texto. ` +
        'Se actualizan en la misma transacción.');
    }
  }

  return {
    empresa: e, mascara, cambios, fusiones, noEncontradas, concentradoras,
    rechazados, referencias, avisos, huella: hu,
    ejecutable: aplicables.length > 0,
  };
}

export interface ResultadoLista {
  empresa: string;
  renumeradas: number;
  fusionadas: number;
  partidasMovidas: number;
  referencias: number;
}

/**
 * Aplica la lista. Todo o nada.
 */
export async function ejecutarLista(
  companyId: string, op: OpcionesLista,
  opciones: { userId?: string; email?: string; huella?: string } = {},
): Promise<ResultadoLista> {
  const plan = await simularLista(companyId, op);
  if (!plan.ejecutable) {
    throw new Error(plan.avisos[0] || 'No hay ningún renglón que se pueda aplicar.');
  }
  if (!opciones.huella) {
    throw new Error('Hay que simular antes de aplicar: falta la huella de la simulación revisada.');
  }
  if (opciones.huella !== plan.huella) {
    throw new Error(
      'El catálogo cambió desde que simulaste, así que esa simulación ya no vale. ' +
      'Vuelve a simular y revisa el plan nuevo antes de aplicarlo.');
  }

  const fusiones = op.permitirFusiones ? plan.fusiones : [];
  let partidasMovidas = 0;
  let referencias = 0;

  /* ¿Existe la tabla de saldos por periodo? Se pregunta UNA vez y fuera de la
   * transacción: dentro, un error de «no existe la relación» la aborta entera. */
  const hayBalances = (await query<any>(
    `SELECT to_regclass('public.accounting_period_balances') IS NOT NULL AS hay`,
  )).rows[0]?.hay === true;

  await transaction(async (client) => {
    /* ── 1. LAS FUSIONES, PRIMERO ───────────────────────────────────────────
     * Antes que nada, porque liberan códigos: la cuenta que se vacía se
     * desactiva y deja de estorbar al renombrado que venga detrás. */
    for (const f of fusiones) {
      const r = await client.query(
        'UPDATE journal_lines SET account_id=$2 WHERE account_id=$1',
        [f.id, f.destinoId]);
      partidasMovidas += r.rowCount || 0;

      /* Los saldos ya calculados de cada periodo viven por cuenta. Si no se
       * suman al destino, la balanza de los periodos cerrados se queda corta
       * justo por ese importe — que es el descuadre que esto venía a evitar.
       *
       * SIN catch. Si alguna de estas tres falla, la transacción entera se cae,
       * que es lo correcto: una fusión a medias deja la contabilidad peor que
       * no haberla hecho. */
      if (hayBalances) {
        /* Los periodos que ya existen en las dos cuentas: se suman. */
        await client.query(
          `UPDATE accounting_period_balances AS d
              SET saldo_inicial = d.saldo_inicial + o.saldo_inicial,
                  cargos        = d.cargos        + o.cargos,
                  abonos        = d.abonos        + o.abonos,
                  saldo_final   = d.saldo_final   + o.saldo_final,
                  updated_at    = NOW()
             FROM accounting_period_balances AS o
            WHERE o.account_id=$1 AND d.account_id=$2 AND d.periodo_id = o.periodo_id`,
          [f.id, f.destinoId]);
        /* Los que sólo existen en la que se vacía: se llevan tal cual. */
        await client.query(
          `UPDATE accounting_period_balances SET account_id=$2, updated_at=NOW()
            WHERE account_id=$1 AND periodo_id NOT IN (
              SELECT periodo_id FROM accounting_period_balances WHERE account_id=$2)`,
          [f.id, f.destinoId]);
        /* Lo que quede es lo ya sumado arriba: sobra. */
        await client.query('DELETE FROM accounting_period_balances WHERE account_id=$1',
          [f.id]);
      }

      /* La cuenta vacía NO se borra: se desactiva. Borrarla dejaría el rastro
       * apuntando a una fila que ya no está, y es justo el rastro lo que hace
       * falta el día que alguien pregunte de dónde salió un importe. */
      await client.query(
        `UPDATE accounting_accounts SET activa=false, updated_at=NOW(),
                notas = COALESCE(notas || ' | ', '') || 'Fusionada en ' || $2
          WHERE company_id=$1 AND id=$3`,
        [companyId, f.a, f.id]);
    }

    /* ── 2. EL RENOMBRADO, EN DOS PASADAS ───────────────────────────────────
     * La lista se renumera sobre sí misma —aquí `2-10-05-001` se va al `053`
     * mientras otra llega al `001`— así que a una sola pasada el índice único
     * revienta a media lista contra un código que iba a quedar libre dos
     * renglones después. Primero todas salen a un temporal; después aterrizan. */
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

    /* ── 3. LA CONFIGURACIÓN QUE GUARDA EL CÓDIGO COMO TEXTO ──────────────── */
    const pares = [
      ...plan.cambios.map((c) => [c.de, c.a]),
      ...fusiones.map((f) => [f.de, f.a]),
    ];
    if (pares.length) {
      for (const r of REFERENCIAS) {
        try {
          const res = await client.query(
            `UPDATE ${r.tabla} AS t
                SET ${r.columna} = p.nuevo
               FROM (SELECT * FROM unnest($2::text[], $3::text[]) AS x(viejo, nuevo)) AS p
              WHERE t.company_id=$1 AND t.${r.columna} = p.viejo`,
            [companyId, pares.map((p) => p[0]), pares.map((p) => p[1])]);
          referencias += res.rowCount || 0;
        } catch { /* la tabla puede no existir */ }
      }
    }

    /* ── 4. EL RASTRO ──────────────────────────────────────────────────────
     * La única pregunta que se hace después es «esta cuenta antes se llamaba de
     * otra forma, ¿cuál?». Sin esto no hay forma de contestarla. */
    for (const c of plan.cambios) {
      await client.query(
        `INSERT INTO accounting_renumeraciones
           (company_id, account_id, codigo_anterior, codigo_nuevo, motivo, detalle, user_id, user_email)
         VALUES ($1,$2,$3,$4,'LISTA',$5,$6,$7)`,
        [companyId, c.id, c.de, c.a, c.nombre, opciones.userId || null, opciones.email || null]);
    }
    for (const f of fusiones) {
      await client.query(
        `INSERT INTO accounting_renumeraciones
           (company_id, account_id, codigo_anterior, codigo_nuevo, motivo, detalle, user_id, user_email)
         VALUES ($1,$2,$3,$4,'FUSION',$5,$6,$7)`,
        [companyId, f.destinoId, f.de, f.a,
          `${f.nombre} fusionada en ${f.nombreDestino}`, opciones.userId || null, opciones.email || null]);
    }
  });

  return {
    empresa: plan.empresa.nombre,
    renumeradas: plan.cambios.length,
    fusionadas: fusiones.length,
    partidasMovidas,
    referencias,
  };
}

/**
 * Saca los pares de la hoja del catálogo.
 *
 * El formato es el que exporta el propio NEXO: cabeceras en la fila 7, datos
 * desde la 8, el código en la columna A. La columna del destino la añade quien
 * revisa el catálogo, así que se busca por contenido —la primera columna a la
 * derecha del último dato que traiga códigos— en vez de darla por sentada: una
 * hoja con una columna de más o de menos no debería romper la importación.
 */
export function paresDeHoja(filas: any[][]): { pares: Par[]; columnaDestino: number | null } {
  const dato = (v: any) => String(v ?? '').trim();
  const esCodigo = (v: string) => /^\d[\d-]*\d$/.test(v) && v.includes('-');

  /* Dónde empiezan los datos: la primera fila cuya columna A es un código. */
  let inicio = filas.findIndex((f) => esCodigo(dato(f?.[0])));
  if (inicio < 0) return { pares: [], columnaDestino: null };

  /* Qué columna lleva el destino: la que más códigos tenga, sin contar la A. */
  const puntos = new Map<number, number>();
  for (let r = inicio; r < filas.length; r++) {
    const f = filas[r] || [];
    for (let c = 1; c < Math.max(f.length, 12); c++) {
      if (esCodigo(dato(f[c]))) puntos.set(c, (puntos.get(c) || 0) + 1);
    }
  }
  if (!puntos.size) return { pares: [], columnaDestino: null };
  const columnaDestino = [...puntos.entries()].sort((a, b) => b[1] - a[1])[0][0];

  const pares: Par[] = [];
  for (let r = inicio; r < filas.length; r++) {
    const f = filas[r] || [];
    const de = dato(f[0]);
    const a = dato(f[columnaDestino]);
    if (!esCodigo(de) || !a) continue;
    pares.push({ de, a, fila: r + 1 });
  }
  return { pares, columnaDestino };
}
