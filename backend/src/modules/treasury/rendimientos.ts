/**
 * RENDIMIENTOS E INVERSIONES — lo que la póliza automática necesita saber de un
 * estado de cuenta, para CUALQUIER banco. Puro: no toca la base.
 *
 *  claseAutomatica()       qué renglón es un rendimiento, el ISR que el banco retuvo,
 *                          un traspaso con la inversión o un cargo con IVA facturado
 *                          aparte. Lo demás lo concilia la persona.
 *  rendimientosDeclarados() lo que el estado DICE del periodo (interés bruto, ISR
 *                          retenido, tasa) aunque no venga como renglón.
 *  armarRendimientos()     las cifras de la póliza: el bruto, el ISR y lo que entró
 *                          al banco, con el criterio de cuál manda.
 *  armarCargosConIva()     igual para los cargos con IVA (Revolut: Revpoints).
 *
 * DOS FORMAS DE PAGAR EL INTERÉS
 *  a) NETO, un renglón por día (Revolut, y así lo hacen las cuentas que pagan diario):
 *     el ISR no es renglón; sólo el resumen dice cuánto se retuvo.
 *  b) BRUTO y el ISR en su propio renglón de retiro (como imprime BBVA su recuadro
 *     «Intereses a Favor (+) / ISR Retenido (-)»).
 * La póliza es la misma: cargo al banco por lo que de verdad entró, cargo al ISR
 * retenido y abono al ingreso por intereses por el bruto.
 *
 * LO QUE NO SE HACE: ninguna tasa de retención de ley va escrita aquí. El ISR es el
 * que el banco declara o el que cobró en un renglón.
 */

export type ClaseAuto = 'rendimiento' | 'isr_rendimiento' | 'traspaso_inversion' | 'cargo_con_iva';

export interface MovimientoParaClase {
  concepto?: string | null;
  referencia?: string | null;
  deposito?: number | string | null;
  retiro?: number | string | null;
}

const n2 = (v: unknown) => Math.round((Number(v) || 0) * 100) / 100;

/* Lo que pone el lector de Revolut al separar la inversión (conceptos ya normalizados). */
const RX_TRASPASO_INV =
  /^(Traspaso a la inversi[óo]n|Traspaso desde la inversi[óo]n|Aportaci[óo]n desde la cuenta|Retiro a la cuenta en pesos)/i;

/* Un interés que GANA la empresa. Deliberadamente estrecho: «intereses» a secas
 * también lo escribe un banco cuando COBRA (moratorios, tarjeta), y eso es gasto. */
const RX_RENDIMIENTO =
  /RENDIMIENTO|INTER[EÉ]S(ES)?\s+(NETOS?|GANADOS?|A\s+FAVOR|PAGADOS?|GENERADOS?|DEL\s+PERIODO|S\/\s*INVERSI)|PAGO\s+DE\s+INTERESES|ABONO\s+DE\s+INTERESES|DINERO\s+GENERADO/i;
const RX_NO_ES_RENDIMIENTO = /MORATORI|TARJETA|CR[EÉ]DITO|PR[EÉ]STAMO|DEVOLUCI|COMISI/i;

/* El ISR que el banco retiene sobre los intereses. Se exige la palabra «retención»
 * (o «retenido») junto al ISR: un pago de impuestos al SAT también dice «ISR». */
const RX_ISR_RETENIDO =
  /(RETENCI[OÓ]N|RETENIDO)[^\n]{0,25}\bI\.?\s?S\.?\s?R\b|\bI\.?\s?S\.?\s?R\.?\b[^\n]{0,25}(RETENCI[OÓ]N|RETENIDO)/i;

/* Revolut cobra el redondeo a Revpoints como servicio con IVA (y lo factura). */
const RX_CARGO_CON_IVA = /Redondeo\s+en\s+Revpoints/i;

export function claseAutomatica(
  m: MovimientoParaClase,
  tipoCuenta: string | null | undefined,
): ClaseAuto | null {
  if (tipoCuenta === 'TARJETA_CREDITO') return null;   // ahí un interés es gasto
  const c = String(m.concepto || '');
  const dep = n2(m.deposito), ret = n2(m.retiro);
  if (RX_TRASPASO_INV.test(c)) return 'traspaso_inversion';
  if (RX_CARGO_CON_IVA.test(c) && ret > 0) return 'cargo_con_iva';
  /* Un renglón de interés o de retención es corto. Un «concepto» de cientos de
   * caracteres es un recuadro de la carátula que el lector pegó a un movimiento
   * (pasó con Santander: «…COMISIONES COBRADAS … I.S.R. RETENIDO(.15%)»). */
  if (c.length > 120) return null;
  if (ret > 0 && RX_ISR_RETENIDO.test(c)) return 'isr_rendimiento';
  if (dep > 0 && RX_RENDIMIENTO.test(c) && !RX_NO_ES_RENDIMIENTO.test(c)) return 'rendimiento';
  return null;
}

/** El desglose del cargo: como lo guarda el lector («IVA 0.83 · base 5.17») o como lo
 *  imprime Revolut bajo el renglón («Comisión: $0.83$5.17»). Primero el IVA, luego la base. */
export function desgloseConIva(m: MovimientoParaClase): { base: number; iva: number } | null {
  const ref = String(m.referencia || '');
  const r = /\bIVA\s*([\d,]+\.\d{2})\s*·\s*base\s*([\d,]+\.\d{2})/i.exec(ref)
    ?? /Comisi[óo]n:\s*\$([\d,]+\.\d{2})\s*\$([\d,]+\.\d{2})/i.exec(ref);
  if (!r) return null;
  const iva = n2(r[1].replace(/,/g, '')), base = n2(r[2].replace(/,/g, ''));
  return { base, iva };
}

// ───────────────────────── Lo que el estado declara ─────────────────────────

export interface RendimientosDeclarados {
  bruto: number | null;
  isr: number | null;
  tasa: number | null;
  fuente: string;
}

const num = (s?: string) => (s ? n2(s.replace(/,/g, '')) : null);

/**
 * El recuadro de rendimientos que imprimen los bancos en la carátula. Reconoce el de
 * BBVA («Intereses a Favor (+)», «ISR Retenido (-)», «Tasa Bruta Anual%») y, para los
 * demás, un «ISR retenido» con su importe. `null` si el texto no trae nada de eso.
 */
export function rendimientosDeclarados(texto: string | null | undefined): RendimientosDeclarados | null {
  const t = String(texto || '');
  if (!t) return null;
  const bruto = /Intereses\s+a\s+Favor\s*\(\+\)\s*\$?\s*([\d,]+\.\d{2})/i.exec(t)?.[1];
  const isr = /ISR\s+Retenido\s*\(-\)\s*\$?\s*([\d,]+\.\d{2})/i.exec(t)?.[1]
    ?? /ISR\s+retenido[^\d$\n]{0,15}\$?\s*([\d,]+\.\d{2})/i.exec(t)?.[1];
  const tasa = /Tasa\s+Bruta\s+Anual\s*%?\s*([\d]+\.\d+)/i.exec(t)?.[1];
  if (!bruto && !isr) return null;
  return {
    bruto: num(bruto), isr: num(isr), tasa: tasa ? Number(tasa) : null,
    fuente: bruto ? 'recuadro «Rendimiento» de la carátula' : '«ISR retenido» de la carátula',
  };
}

/**
 * ¿El estado trae un producto de inversión APARTE que NEXO todavía no separa? BBVA
 * imprime la tabla «Otros productos incluidos en el estado de cuenta (Inversiones)»;
 * vacía dice «N/A» en cada columna. Si trae un contrato, sus movimientos y su saldo no
 * son los de la chequera y hay que decirlo, no mezclarlos en silencio.
 */
export function inversionNoSeparada(texto: string | null | undefined): string | null {
  const t = String(texto || '');
  const i = t.search(/Otros\s+productos\s+incluidos\s+en\s+el\s+estado\s+de\s+cuenta/i);
  if (i < 0) return null;
  const tramo = t.slice(i, i + 600).split(/\r?\n/).slice(1, 14).join('\n');
  if (/(N\/A\s*){3,}/i.test(tramo)) return null;
  const fin = tramo.search(/^Rendimiento$|Comisiones de la cuenta/im);
  const tabla = (fin > 0 ? tramo.slice(0, fin) : tramo);
  if (!/\d{4,}/.test(tabla)) return null;   // sin número de contrato, no hay producto
  return 'Este estado trae además un producto de INVERSIÓN (tabla «Otros productos incluidos en el estado ' +
    'de cuenta»). NEXO todavía no separa ese producto en este banco: sus movimientos no se cargaron aquí. ' +
    'Mándanos el PDF para hacer su lector; mientras, da de alta una cuenta tipo «Inversión» y captúralo con ' +
    'la plantilla de Excel.';
}

// ───────────────────────── Las cifras de la póliza ─────────────────────────

export interface CifrasRendimientos {
  /** Ingreso por intereses (abono). */
  bruto: number;
  /** ISR retenido por el banco (cargo). */
  isr: number;
  /** Lo que de verdad entró al banco (cargo a la cuenta del banco). */
  neto: number;
  dias: number;
  avisos: string[];
}

/**
 * Del lado del banco manda lo que se movió (los renglones): la póliza no puede mover
 * la cuenta distinto que el estado. El ISR, si no viene como renglón, es el que el
 * banco declara. El bruto sale de sumar los dos, para que la póliza cuadre al centavo;
 * si el banco declara otro bruto, la diferencia se dice (es su redondeo diario).
 */
export function armarRendimientos(
  movs: Array<MovimientoParaClase & { fecha?: string; clase: ClaseAuto | null }>,
  declarado: RendimientosDeclarados | null,
): CifrasRendimientos | null {
  const rend = movs.filter((m) => m.clase === 'rendimiento');
  const isrMovs = movs.filter((m) => m.clase === 'isr_rendimiento');
  const entro = n2(rend.reduce((a, m) => a + n2(m.deposito), 0));
  const isrRenglon = n2(isrMovs.reduce((a, m) => a + n2(m.retiro), 0));
  const avisos: string[] = [];
  if (!(entro > 0)) {
    if (declarado && (declarado.bruto || 0) > 0) {
      avisos.push(
        `El estado declara intereses por ${declarado.bruto!.toFixed(2)}, pero ningún renglón se ` +
        'reconoció como rendimiento: no se armó la póliza. Concílialo a mano o mándanos el estado.');
    }
    return avisos.length ? { bruto: 0, isr: 0, neto: 0, dias: 0, avisos } : null;
  }
  let isr: number, bruto: number, neto: number;
  if (isrRenglon > 0) {
    // b) bruto en un renglón, ISR en otro.
    isr = isrRenglon; bruto = entro; neto = n2(entro - isrRenglon);
    if (declarado?.isr != null && Math.abs(declarado.isr - isr) > 0.02) {
      avisos.push(`El renglón de ISR suma ${isr.toFixed(2)} y la carátula dice ${declarado.isr.toFixed(2)}.`);
    }
  } else {
    // a) netos; el ISR, el declarado.
    isr = n2(declarado?.isr ?? 0); neto = entro; bruto = n2(entro + isr);
    if (declarado?.isr == null) {
      avisos.push(
        'El estado no dice cuánto ISR retuvo el banco: la póliza lleva el interés tal como entró. ' +
        'Si hubo retención, el ingreso queda corto por ese importe — revísalo con la constancia del banco.');
    }
  }
  if (declarado?.bruto != null && declarado.bruto > 0 && Math.abs(declarado.bruto - bruto) > 0.005) {
    const dif = n2(bruto - declarado.bruto);
    avisos.push(
      `El banco declara un interés bruto de ${declarado.bruto.toFixed(2)}; la póliza lleva ${bruto.toFixed(2)} ` +
      `(${dif > 0 ? '+' : ''}${dif.toFixed(2)}), que es lo que de verdad entró más el ISR: el banco ` +
      'redondea cada día por separado.');
  }
  const dias = new Set(rend.map((m) => m.fecha).filter(Boolean)).size;
  return { bruto, isr, neto, dias, avisos };
}

export interface CifrasCargosConIva {
  total: number;
  base: number;
  iva: number;
  veces: number;
  /** Deducible sólo si el CFDI salió al RFC de la empresa. */
  deducible: boolean;
  motivo: string;
}

/**
 * EL CRITERIO FISCAL (fuente, no opinión):
 *  - CFF art. 29-A fr. IV: el CFDI lleva el RFC de la persona a favor de quien se
 *    expide. Uno a público en general (XAXX010101000) no está a nombre de la empresa.
 *  - LISR art. 27 fr. III: la deducción tiene que estar amparada con CFDI.
 *  - LIVA art. 5 fr. III: el IVA se acredita si se trasladó expresamente y consta en
 *    el CFDI.
 * Con CFDI al RFC de la empresa: comisión (gasto) + IVA acreditable. Sin él: el
 * total, IVA incluido, va a gasto no deducible.
 */
export function armarCargosConIva(
  movs: Array<MovimientoParaClase & { clase: ClaseAuto | null }>,
  cfdi: { uuid?: string | null; rfcReceptor?: string | null } | null | undefined,
  rfcEmpresa: string | null | undefined,
): CifrasCargosConIva | null {
  const cargos = movs.filter((m) => m.clase === 'cargo_con_iva');
  if (!cargos.length) return null;
  let total = 0, base = 0, iva = 0;
  for (const m of cargos) {
    const t = n2(m.retiro);
    const d = desgloseConIva(m);
    total += t;
    if (d && Math.abs(d.base + d.iva - t) <= 0.01) { base += d.base; iva += d.iva; }
    else base += t;   // sin desglose legible: todo es base, no se inventa IVA
  }
  total = n2(total); base = n2(base); iva = n2(iva);
  const rfcE = String(rfcEmpresa || '').trim().toUpperCase();
  const rfcR = String(cfdi?.rfcReceptor || '').trim().toUpperCase();
  /* Un RFC genérico (público en general / extranjero) nunca hace deducible el cargo,
   * aunque la empresa lo tenga capturado como suyo (pasa en empresas de prueba). */
  const generico = /^X[AE]XX010101000$/.test(rfcR);
  const deducible = !!cfdi && !!rfcE && rfcR === rfcE && !generico;
  const motivo = deducible
    ? `CFDI ${cfdi?.uuid || ''} a nombre de la empresa: comisión deducible e IVA acreditable.`
    : !cfdi
      ? 'Sin CFDI en el estado: no deducible y el IVA no se acredita (LISR 27-III, LIVA 5-III).'
      : `El CFDI salió a ${rfcR || 'otro RFC'}, no al de la empresa: no deducible y el IVA no se ` +
        'acredita (CFF 29-A-IV, LISR 27-III, LIVA 5-III). Pide al banco la factura a tu RFC.';
  return { total, base, iva, veces: cargos.length, deducible, motivo };
}
