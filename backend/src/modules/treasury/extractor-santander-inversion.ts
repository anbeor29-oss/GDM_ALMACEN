/**
 * SANTANDER — la inversión «Dinero Creciente» viene en el MISMO estado que la chequera.
 *
 * El estado integral de Santander trae, después del detalle de la cuenta de cheques,
 * una sección propia:
 *
 *   DETALLE DE MOVIMIENTOS DINERO CRECIENTE SANTANDER
 *   DINERO CRECIENTE SANTANDER 61-XXXXXXXX-X
 *   F E C H AFOLIODESCRIPCIONDEPOSITOSRETIROSSALDO
 *   30-JUN-2023SALDO FINAL DEL PERIODO ANTERIOR0.00
 *   …renglones…
 *   TOTAL<depósitos><retiros><saldo>
 *   INFORMACION FISCAL
 *
 * Es la misma tabla que la de cheques, así que la lee el mismo lector; lo único que
 * hace falta es darle a cada cuenta de Tesorería SU sección: la de cheques sin la
 * inversión, y la de inversión sólo con ella. Mezcladas, el saldo de una contamina al
 * de la otra.
 *
 * Probado con el acomodo de un estado real (julio 2023, sección en ceros) y con
 * renglones inventados. Un estado con movimientos reales en la inversión todavía no
 * se ha visto: el aviso lo pide.
 */

const RX_DETALLE_INV = /DETALLE DE MOVIMIENTOS\s+(DINERO CRECIENTE[^\n]*)/i;

export interface SeparacionSantander {
  texto: string;
  producto: 'cuenta' | 'inversion';
  nombre: string;
  /** La sección de la inversión trae movimientos (el TOTAL no está en ceros). */
  conMovimientos: boolean;
}

export function separarSantander(
  texto: string, producto: 'cuenta' | 'inversion' | undefined,
): SeparacionSantander | null {
  if (!/BANCO\s*SANTANDER|BSM9\d/i.test(texto.slice(0, 6000))) return null;
  const m = RX_DETALLE_INV.exec(texto);
  if (!m) return null;
  const iInv = m.index;
  const resto = texto.slice(iInv);
  const kFin = resto.search(/^INFORMACION FISCAL/im);
  const iFin = kFin > 0 ? iInv + kFin : texto.length;
  const seccion = texto.slice(iInv, iFin);
  const nombre = m[1].replace(/\s+/g, ' ').trim();
  const total = /^TOTAL\s*([\d,]+\.\d{2})\s*([\d,]+\.\d{2})\s*([\d,]+\.\d{2})/im.exec(seccion);
  const conMovimientos = !total || [total[1], total[2], total[3]].some((x) => Number(x.replace(/,/g, '')) !== 0);

  if (producto === 'inversion') {
    /* El membrete va adelante para que el lector reconozca al banco, y luego el
     * recuadro de la carátula de ESTA inversión («DINERO CRECIENTE SANTANDER 61-…»
     * hasta su «SALDO ACTUAL»): de ahí salen sus saldos inicial y final. Nada del de
     * la chequera, cuyo «SALDO INICIAL» se tomaría por el de la inversión. */
    const caratula = texto.slice(0, iInv);
    /* La ÚLTIMA aparición antes del detalle: el nombre también sale antes, en la
     * tabla de resumen de productos, y desde ahí el primer «SALDO ACTUAL» es el de
     * la chequera. */
    let kBox = -1;
    for (const mm of caratula.matchAll(/^DINERO CRECIENTE[^\n]*\d{2}-\d{6,}/gim)) kBox = mm.index ?? kBox;
    let recuadro = '';
    if (kBox >= 0) {
      const tras = caratula.slice(kBox);
      const kAct = tras.search(/SALDO ACTUAL[^\n]*/i);
      if (kAct >= 0) recuadro = tras.slice(0, kAct + (/SALDO ACTUAL[^\n]*/i.exec(tras.slice(kAct))?.[0].length || 0));
    }
    return {
      /* Sin la «INFORMACION FISCAL» del final: no es de la inversión y el lector la
       * pegaría al último renglón (que es justo el del ISR). */
      texto: `BANCO SANTANDER MEXICO\n${recuadro}\n${seccion}`,
      producto, nombre, conMovimientos,
    };
  }
  return { texto: texto.slice(0, iInv) + texto.slice(iFin), producto: 'cuenta', nombre, conMovimientos };
}
