/**
 * RENUMERAR EL SEPARADOR DEL CATÁLOGO — `105.01` → `105-01`.
 *
 * Cambia cómo se ESCRIBE cada código, no a qué cuenta apunta. La jerarquía, los
 * importes y la historia quedan exactamente igual.
 *
 * ── POR QUÉ ESTO NO ES UN «UPDATE Y YA» ───────────────────────────────────
 * La historia sí aguanta sola: `journal_lines` apunta a la cuenta por UUID, así
 * que renumerar no mueve ni una partida ni altera un saldo. Pero la
 * CONFIGURACIÓN guarda la cuenta como TEXTO DEL CÓDIGO en once columnas de diez
 * tablas —la asignación de cuentas, los activos fijos, las reglas del motor de
 * codificación, el expediente de cada cliente—. Si se renumera el catálogo y no
 * se reescriben, la asignación sigue diciendo `105.01`, la búsqueda no encuentra
 * nada y el motor de pólizas contesta «la cuenta no existe o no admite
 * movimientos». En silencio, y a mitad de un cierre.
 *
 * Por eso todo va en UNA transacción: el catálogo y sus referencias, o nada.
 *
 * ── LO QUE NO SE TOCA, Y POR QUÉ ──────────────────────────────────────────
 * · `codigo_agrupador` — es el código del SAT y su formato lo fija el SAT, con
 *   punto. El Anexo 24 lo exige así. Tocarlo rompería la contabilidad
 *   electrónica, que es justo lo contrario de lo que se busca.
 * · `accounting_account_equivalences.codigo_externo` — son los códigos de
 *   CONTPAQi y Contalink, el puente con el catálogo de FUERA. No son de esta
 *   empresa y reescribirlos desengancharía los importadores.
 * · Las cuentas sin separador (`101`, `102`) — no hay nada que cambiar.
 *
 * ── CÓMO SE REESCRIBE UNA REFERENCIA ──────────────────────────────────────
 * NUNCA con un `replace('.', '-')` a ciegas: una columna de texto puede traer
 * algo que no es un código de cuenta, y un reemplazo ciego lo corrompería sin
 * dejar rastro. Se reescribe SÓLO cuando el valor coincide exactamente con uno
 * de los códigos que se están renumerando.
 */
import { query, transaction } from '../../config/database';
import { PoolClient } from 'pg';

/**
 * Las columnas que guardan la cuenta como TEXTO del código. Todas por empresa.
 *
 * SE EXPORTA porque cualquier cosa que reescriba un código tiene que arrastrar
 * estas mismas columnas (lo hace también `corregir-catalogo.service`). Tener dos
 * listas acabaría con una desactualizada, y el síntoma sería una asignación de
 * cuentas apuntando a la nada que nadie relacionaría con esto.
 */
export const REFERENCIAS: Array<{ tabla: string; columna: string }> = [
  { tabla: 'accounting_cuentas_excluidas', columna: 'codigo' },
  { tabla: 'activos_fijos',          columna: 'cuenta_activo' },
  { tabla: 'activos_fijos',          columna: 'cuenta_dep_acum' },
  { tabla: 'activos_fijos',          columna: 'cuenta_gasto' },
  { tabla: 'cfdi_recibidos',         columna: 'cuenta_contable' },
  { tabla: 'cfdi_recibidos',         columna: 'cuenta_contable_2' },
  { tabla: 'cfdi_concepto_cuenta',   columna: 'cuenta_codigo' },
  { tabla: 'venta_producto_cuenta',  columna: 'cuenta_codigo' },
  { tabla: 'compra_producto_cuenta', columna: 'cuenta_codigo' },
  { tabla: 'nomina_concepto_cuenta', columna: 'cuenta_codigo' },
  { tabla: 'cod_reglas',             columna: 'cuenta_codigo' },
  { tabla: 'cod_patrones',           columna: 'cuenta_top' },
  { tabla: 'cod_auditoria',          columna: 'cuenta_final' },
  { tabla: 'cod_auditoria',          columna: 'cuenta_sugerida' },
  { tabla: 'customers',              columna: 'cuenta_contable' },
];

export interface Cambio { id: string; de: string; a: string; nombre: string }

export interface Plan {
  empresa: { id: string; rfc: string; nombre: string };
  de: string;
  a: string;
  cambios: Cambio[];
  sinSeparador: number;
  /** Un código destino que YA existe: hay que resolverlo antes de ejecutar. */
  choques: Array<{ de: string; a: string; ocupadoPor: string }>;
  referencias: Array<{ tabla: string; columna: string; filas: number }>;
  mascaraAntes: string | null;
  mascaraDespues: string;
  avisos: string[];
  /** Si es false, `ejecutar` se niega. */
  ejecutable: boolean;
}

const SEPARADORES = ['.', '-'] as const;
export type Separador = typeof SEPARADORES[number];

/**
 * LA SIMULACIÓN (§ Etapa 3). No escribe nada.
 *
 * Hay que correrla siempre antes de ejecutar, y `ejecutar` la vuelve a correr
 * por dentro: el catálogo pudo cambiar entre que se miró y se aprobó.
 */
export async function simular(companyId: string, de: Separador, a: Separador): Promise<Plan> {
  if (de === a) throw new Error('El separador de origen y el de destino son el mismo.');
  if (!SEPARADORES.includes(de) || !SEPARADORES.includes(a)) {
    throw new Error('Separador no admitido. Sólo punto o guion.');
  }

  const emp = await query<any>(
    'SELECT id, rfc, business_name, mascara_cuenta FROM companies WHERE id=$1', [companyId]);
  if (!emp.rows[0]) throw new Error('No existe esa empresa.');
  const e = emp.rows[0];

  const ctas = await query<any>(
    `SELECT id, codigo, nombre FROM accounting_accounts
      WHERE company_id=$1 AND position($2 in codigo) > 0
      ORDER BY codigo`, [companyId, de]);

  const cambios: Cambio[] = ctas.rows.map((c) => ({
    id: c.id,
    de: c.codigo,
    a: String(c.codigo).split(de).join(a),
    nombre: c.nombre,
  }));

  const sinSep = await query<any>(
    `SELECT count(*)::int AS n FROM accounting_accounts
      WHERE company_id=$1 AND position($2 in codigo) = 0`, [companyId, de]);

  /* CHOQUES. El destino puede estar ocupado por una cuenta que no se renumera.
   * Dejar que lo descubra la restricción de unicidad a mitad del lote sería
   * perder el porqué: aquí se dice cuál y quién lo ocupa. */
  const choques: Plan['choques'] = [];
  if (cambios.length) {
    const destinos = cambios.map((c) => c.a);
    const idsQueCambian = cambios.map((c) => c.id);
    const ocup = await query<any>(
      `SELECT codigo, nombre FROM accounting_accounts
        WHERE company_id=$1 AND codigo = ANY($2) AND NOT (id = ANY($3))`,
      [companyId, destinos, idsQueCambian]);
    for (const o of ocup.rows) {
      const c = cambios.find((x) => x.a === o.codigo)!;
      choques.push({ de: c.de, a: c.a, ocupadoPor: o.nombre });
    }
  }

  /* Las referencias por texto que habría que reescribir. */
  const referencias: Plan['referencias'] = [];
  const viejos = cambios.map((c) => c.de);
  if (viejos.length) {
    for (const r of REFERENCIAS) {
      try {
        const n = await query<any>(
          `SELECT count(*)::int AS n FROM ${r.tabla}
            WHERE company_id=$1 AND ${r.columna} = ANY($2)`, [companyId, viejos]);
        if (n.rows[0]?.n) referencias.push({ ...r, filas: n.rows[0].n });
      } catch {
        /* La tabla puede no existir todavía en una base vieja. No es motivo
         * para abortar la simulación; se anota abajo. */
        referencias.push({ ...r, filas: -1 });
      }
    }
  }

  const avisos: string[] = [];
  if (choques.length) {
    avisos.push(
      `${choques.length} código(s) de destino ya están ocupados. Hay que resolverlos ` +
      'a mano antes: renombrar o dar de baja la cuenta que estorba.');
  }
  if (referencias.some((r) => r.filas === -1)) {
    avisos.push('Alguna tabla de referencias no existe en esta base; se omitirá.');
  }
  const totalRef = referencias.filter((r) => r.filas > 0).reduce((s, r) => s + r.filas, 0);
  if (totalRef) {
    avisos.push(
      `Se reescribirán ${totalRef} referencia(s) por código en la misma transacción ` +
      '(asignación de cuentas, activos fijos, reglas de codificación, clientes). ' +
      'Si no se reescribieran, el motor de pólizas dejaría de encontrar esas cuentas.');
  }
  avisos.push('El código agrupador del SAT NO se toca: su formato lo fija el SAT y el Anexo 24 lo exige con punto.');

  const mascaraDespues = (e.mascara_cuenta || '').includes(de)
    ? String(e.mascara_cuenta).split(de).join(a)
    : `###${a}##`;

  return {
    empresa: { id: e.id, rfc: e.rfc, nombre: e.business_name },
    de, a, cambios,
    sinSeparador: sinSep.rows[0]?.n || 0,
    choques, referencias,
    mascaraAntes: e.mascara_cuenta || null,
    mascaraDespues,
    avisos,
    ejecutable: cambios.length > 0 && choques.length === 0,
  };
}

export interface Resultado {
  empresa: string;
  cuentas: number;
  referencias: number;
  mascara: string;
  detalle: Array<{ tabla: string; columna: string; filas: number }>;
}

/**
 * LA EJECUCIÓN (§ Etapa 4). Todo en UNA transacción.
 *
 * EL ORDEN IMPORTA, y por una razón que no se ve: si se renumeran las cuentas
 * primero y luego se buscan las referencias por su código VIEJO, ya no hay con
 * qué emparejarlas. Por eso el plan se calcula ANTES de escribir y las
 * referencias se reescriben con la lista de pares que trae el plan.
 *
 * No hay un `replace` masivo: cada referencia se reescribe sólo donde el valor
 * coincide exactamente con un código que se está renumerando.
 */
export async function ejecutar(
  companyId: string,
  de: Separador,
  a: Separador,
  opciones: { userId?: string; email?: string } = {},
): Promise<Resultado> {
  /* Se vuelve a simular DENTRO de la decisión: entre que alguien miró la
   * pantalla y apretó el botón, el catálogo pudo cambiar. */
  const plan = await simular(companyId, de, a);
  if (!plan.ejecutable) {
    throw new Error(
      plan.choques.length
        ? `No se puede ejecutar: ${plan.choques.length} código(s) de destino están ocupados ` +
          `(por ejemplo «${plan.choques[0].a}», que ya usa «${plan.choques[0].ocupadoPor}»).`
        : 'No hay nada que renumerar: ninguna cuenta usa ese separador.');
  }

  return transaction(async (client: PoolClient) => {
    const detalle: Resultado['detalle'] = [];

    /* 1. EL CATÁLOGO. Uno por uno y no en bloque: el índice único
     *    (company_id, codigo) puede chocar a media lista si dos cuentas
     *    aterrizan en el mismo destino, y así el error dice CUÁL. */
    for (const c of plan.cambios) {
      await client.query(
        'UPDATE accounting_accounts SET codigo=$3, updated_at=NOW() WHERE company_id=$1 AND id=$2',
        [companyId, c.id, c.a]);
    }

    /* 2. LAS REFERENCIAS POR TEXTO, con los pares del plan. */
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

    /* 3. LA MÁSCARA. Si se deja la vieja, las cuentas NUEVAS volverían a
     *    nacer con el separador de antes y el catálogo se mezclaría otra vez
     *    —que es el problema que esto viene a quitar—. */
    await client.query('UPDATE companies SET mascara_cuenta=$2 WHERE id=$1',
      [companyId, plan.mascaraDespues]);

    /* 4. RASTRO. Quién, cuándo y qué. Sin esto no hay forma de contestar
     *    después la única pregunta que se hace: «esta cuenta antes se llamaba
     *    de otra forma, ¿cuál?».
     *
     *    En su TABLA PROPIA. `accounting_account_equivalences` guarda el puente
     *    con CONTPAQi y Contalink, y `listarCatalogosExternos` agrupa por
     *    `catalogo`: meter ahí las renumeraciones haría que la pantalla de
     *    catálogos externos anunciara un sistema inexistente con 548 cuentas. */
    await client.query(
      `INSERT INTO accounting_renumeraciones
         (company_id, account_id, codigo_anterior, codigo_nuevo, motivo, detalle, user_id, user_email)
       SELECT $1, m.id::uuid, m.viejo, m.nuevo, 'SEPARADOR',
              'Separador ' || $5 || ' -> ' || $6, $7::uuid, NULLIF($8, '')
         FROM (SELECT unnest($2::text[]) AS id, unnest($3::text[]) AS viejo,
                      unnest($4::text[]) AS nuevo) AS m`,
      [companyId, plan.cambios.map((c) => c.id), viejos, nuevos, de, a,
       opciones.userId || null, opciones.email || '']);

    return {
      empresa: plan.empresa.rfc,
      cuentas: plan.cambios.length,
      referencias: totalRef,
      mascara: plan.mascaraDespues,
      detalle,
    };
  });
}
