/**
 * Cédula de RETENCIONES — lo que la empresa retiene como RETENEDOR y entera al SAT.
 *
 * Responde la pregunta que no contestaba ninguna otra cédula: *«¿cuánto le retuve
 * este mes a mis RESICOs, a mis honorarios, a mis arrendadores, a mis fletes y a
 * mis trabajadores, y cuánto tengo que enterar el día 17?»*. Un renglón por
 * concepto, con su nombre y su fundamento, y los doce meses en columnas.
 *
 * NO CONFUNDIR CON EL «IVA RETENIDO» DE LA CÉDULA DE IVA
 * Allá es el IVA que a la empresa LE retienen sus clientes y que le resta a su IVA
 * trasladado. Aquí es el que la empresa RETIENE a sus proveedores y que es una
 * deuda con el SAT. Van en renglones distintos de la declaración.
 *
 * BASE DE FLUJO DE EFECTIVO, igual que el resto de la pantalla: la retención nace
 * cuando se PAGA (Art. 1o.-A LIVA; Art. 106 LISR), así que los CFDI PUE recibidos
 * cuentan en su mes de emisión y los PPD en el mes de su complemento de pago. La
 * nómina cuenta en el mes de la FechaPago del complemento, no en el de emisión del
 * recibo: es la fecha que determina a qué mes pertenece el entero.
 *
 * EL ORIGEN NO SE ELIGE: ESTA CÉDULA NACE DEL XML, SIEMPRE
 * Las demás cédulas de la pantalla obedecen el selector **Origen** (CFDI o
 * Contabilidad). Ésta no, y no es un olvido: es la regla.
 *
 * El motivo es que la pregunta que contesta no se puede contestar desde la
 * contabilidad. Esto es un papel de trabajo **por RFC y por concepto** —a quién
 * se le retuvo, cuánto, con qué fundamento—, y la contabilidad guarda el SALDO
 * de la cuenta de retenciones: un total por mes, sin tercero y sin concepto. De
 * una balanza no se puede reconstruir el renglón «ISR honorarios de LÓPEZ»; del
 * XML sí, porque el nodo `Retencion` trae impuesto, base e importe, y el
 * comprobante trae el RFC. Dejar que el selector cambiara el origen sólo podría
 * producir dos cosas: un papel más pobre, o uno inventado.
 *
 * Por eso `cedulaRetenciones` NO recibe `origen`, y la respuesta declara
 * `origenFijo: true` para que la pantalla apague el selector en vez de dejarlo
 * encendido sin efecto —un control que no hace nada es peor que no tenerlo— y
 * para que el PDF y el Excel rotulen de dónde salieron los números.
 *
 * Consecuencia práctica: **sin los XML en la bóveda, esta cédula sale en
 * ceros**, por más que las pólizas de retenciones estén capturadas. Eso es
 * correcto: lo que falta es el respaldo, no el cálculo.
 *
 * LO QUE NO ESTÁ Y SE DICE EN PANTALLA
 * Los CFDI de «Retenciones e información de pagos» (pagos al extranjero,
 * dividendos, intereses) son otro esquema y hoy no se descargan: no entran aquí.
 */
import { query } from '../../config/database';
import {
  CONCEPTOS_RETENCION, clasificaRetencion, conceptoNomina, esComplementoPago10,
  r2, regimenEmisorDeXml, retencionDeNomina, retencionesDeCfdi,
  retencionesDeComplementoPago,
} from './retenciones-xml';

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

/** De dónde salen SIEMPRE los números de esta cédula. No es configurable. */
export const ORIGEN_RETENCIONES = 'cfdi' as const;

/** La regla, en una línea, para que la pantalla y los reportes digan lo mismo. */
export const REGLA_ORIGEN =
  'Esta cédula sale SIEMPRE de los XML: es un papel por RFC y por concepto, y la ' +
  'contabilidad sólo guarda el saldo de la cuenta de retenciones, sin tercero ni ' +
  'concepto. El selector «Origen» no aplica aquí. Si falta un XML, falta el renglón.';

const CLAVES_ISR_PROV = ['ISR_RESICO', 'ISR_HONORARIOS', 'ISR_ARRENDAMIENTO', 'ISR_DIEZ', 'ISR_OTRAS'];
const CLAVES_IVA_PROV = ['IVA_DOS_TERCIOS', 'IVA_FLETES', 'IVA_SERVICIOS_PERSONAL', 'IVA_TOTAL', 'IVA_OTRAS'];
const CLAVES_NOM_ISR = ['NOM_SUELDOS', 'NOM_ASIMILADOS', 'NOM_JUBILACION'];

export interface FilaRetenciones {
  mes: string; n: number;
  [clave: string]: any;
}

export interface RenglonDetalle {
  mes: number; clave: string; concepto: string;
  rfc: string; nombre: string;
  comprobantes: number; base: number; importe: number;
}

const filaVacia = (i: number): FilaRetenciones => {
  const f: FilaRetenciones = { mes: MESES[i], n: i + 1 };
  for (const c of CONCEPTOS_RETENCION) f[c.clave] = 0;
  f.totalIsrProveedores = 0;
  f.totalIvaProveedores = 0;
  f.totalNominaIsr = 0;
  f.nominaAEnterar = 0;
  f.total = 0;
  return f;
};

export async function cedulaRetenciones(companyId: string, anio: number) {
  const filas = Array.from({ length: 12 }, (_, i) => filaVacia(i));
  const detalle = new Map<string, RenglonDetalle>();
  const avisos: string[] = [];
  let sinDesglose = 0;
  let complementos10 = 0;

  const nombreDe = (clave: string) =>
    CONCEPTOS_RETENCION.find((c) => c.clave === clave)?.nombre || clave;

  /** Suma al mes y al detalle por proveedor. `mes` va 1..12. */
  const anota = (
    mes: number, clave: string, importe: number, base: number,
    rfc: string, nombre: string, nuevoComprobante: boolean,
  ) => {
    if (mes < 1 || mes > 12 || !importe) return;
    filas[mes - 1][clave] = r2(filas[mes - 1][clave] + importe);
    const k = `${mes}|${clave}|${rfc}`;
    const e = detalle.get(k) || {
      mes, clave, concepto: nombreDe(clave), rfc, nombre,
      comprobantes: 0, base: 0, importe: 0,
    };
    if (nuevoComprobante) e.comprobantes += 1;
    e.base = r2(e.base + base);
    e.importe = r2(e.importe + importe);
    detalle.set(k, e);
  };

  /* ── 1. Facturas recibidas PUE: se retiene al pagarlas, que es al emitirlas ── */
  const pue = await query<any>(
    `SELECT EXTRACT(MONTH FROM fecha_emision)::int AS mes, rfc_emisor, nombre_emisor, xml
       FROM cfdi_recibidos
      WHERE company_id=$1 AND direccion='recibidos' AND tipo_comprobante='I'
        AND metodo_pago='PUE' AND xml IS NOT NULL AND xml LIKE '%Retencion%'
        AND (estado_sat IS NULL OR estado_sat <> 'Cancelado')
        AND EXTRACT(YEAR FROM fecha_emision) = $2`,
    [companyId, anio]);
  for (const row of pue.rows) {
    const { regimenEmisor, retenciones, sinDesglose: sd } = retencionesDeCfdi(String(row.xml));
    if (sd) sinDesglose++;
    const rfc = String(row.rfc_emisor || '').toUpperCase().trim();
    let primera = true;
    for (const ret of retenciones) {
      anota(Number(row.mes), clasificaRetencion(ret, regimenEmisor), ret.importe, ret.base,
        rfc, String(row.nombre_emisor || ''), primera);
      primera = false;
    }
  }

  /* ── 2. Complementos de pago recibidos: la retención de las PPD, al pagarse ── */
  const comp = await query<any>(
    `SELECT EXTRACT(MONTH FROM fecha_emision)::int AS mes, rfc_emisor, nombre_emisor, xml
       FROM cfdi_recibidos
      WHERE company_id=$1 AND direccion='recibidos' AND tipo_comprobante='P'
        AND xml IS NOT NULL
        AND (estado_sat IS NULL OR estado_sat <> 'Cancelado')
        AND EXTRACT(YEAR FROM fecha_emision) = $2`,
    [companyId, anio]);
  for (const row of comp.rows) {
    const xml = String(row.xml);
    if (esComplementoPago10(xml)) { complementos10++; continue; }
    const regimenEmisor = regimenEmisorDeXml(xml);
    const rfc = String(row.rfc_emisor || '').toUpperCase().trim();
    let primera = true;
    for (const ret of retencionesDeComplementoPago(xml)) {
      anota(Number(row.mes), clasificaRetencion(ret, regimenEmisor), ret.importe, ret.base,
        rfc, String(row.nombre_emisor || ''), primera);
      primera = false;
    }
  }

  /* ── 3. Nómina emitida: el ISR del trabajador y el subsidio entregado ──
   * La ventana va de diciembre del año anterior a enero del siguiente porque el
   * recibo se timbra DESPUÉS del pago: el de la última quincena de diciembre
   * puede llevar fecha de emisión de enero, y pertenece a diciembre. */
  const nom = await query<any>(
    `SELECT EXTRACT(MONTH FROM fecha_emision)::int AS mes_emision,
            EXTRACT(YEAR FROM fecha_emision)::int AS anio_emision, xml
       FROM cfdi_recibidos
      WHERE company_id=$1 AND direccion='emitidos' AND tipo_comprobante='N'
        AND xml IS NOT NULL
        AND (estado_sat IS NULL OR estado_sat <> 'Cancelado')
        AND fecha_emision >= $2::date AND fecha_emision < $3::date`,
    [companyId, `${anio - 1}-12-01`, `${anio + 1}-02-01`]);

  const recibosPorMes = new Array(12).fill(0);
  for (const row of nom.rows) {
    const rec = retencionDeNomina(String(row.xml));
    if (!rec) continue;
    // El mes lo manda la FechaPago; si el XML no la trae, el de emisión.
    let mes = 0;
    if (/^\d{4}-\d{2}-\d{2}$/.test(rec.fechaPago)) {
      if (Number(rec.fechaPago.slice(0, 4)) !== anio) continue;
      mes = Number(rec.fechaPago.slice(5, 7));
    } else {
      if (Number(row.anio_emision) !== anio) continue;
      mes = Number(row.mes_emision);
    }
    if (mes < 1 || mes > 12) continue;
    recibosPorMes[mes - 1] += 1;
    const claveIsr = conceptoNomina(rec.clase);
    if (rec.isr) filas[mes - 1][claveIsr] = r2(filas[mes - 1][claveIsr] + rec.isr);
    if (rec.subsidio) filas[mes - 1].NOM_SUBSIDIO = r2(filas[mes - 1].NOM_SUBSIDIO + rec.subsidio);
  }
  // El detalle de nómina va agregado por concepto, no por trabajador: el desglose
  // por persona ya vive en el módulo de Nómina y aquí sólo estorbaría.
  for (let i = 0; i < 12; i++) {
    for (const clave of [...CLAVES_NOM_ISR, 'NOM_SUBSIDIO']) {
      const importe = filas[i][clave];
      if (!importe) continue;
      detalle.set(`${i + 1}|${clave}|NOMINA`, {
        mes: i + 1, clave, concepto: nombreDe(clave), rfc: '—',
        nombre: `${recibosPorMes[i]} recibo(s) de nómina timbrados`,
        comprobantes: recibosPorMes[i], base: 0, importe,
      });
    }
  }

  /* ── 4. Totales ── */
  const mesesSubsidioMayor: string[] = [];
  for (let i = 0; i < 12; i++) {
    const f = filas[i];
    f.totalIsrProveedores = r2(CLAVES_ISR_PROV.reduce((a, c) => a + f[c], 0));
    f.totalIvaProveedores = r2(CLAVES_IVA_PROV.reduce((a, c) => a + f[c], 0));
    f.totalNominaIsr = r2(CLAVES_NOM_ISR.reduce((a, c) => a + f[c], 0));
    // SIN TOPE EN CERO a propósito: si el subsidio entregado supera al ISR de
    // nómina, el remanente se acredita contra el ISR propio o el retenido a
    // terceros (Decreto del subsidio). Taparlo con un cero perdería ese saldo.
    f.nominaAEnterar = r2(f.totalNominaIsr - f.NOM_SUBSIDIO);
    f.total = r2(f.totalIsrProveedores + f.totalIvaProveedores + f.IEPS_RET + f.nominaAEnterar);
    if (f.nominaAEnterar < 0) mesesSubsidioMayor.push(f.mes);
  }

  /* ── 5. Avisos: lo que la cédula NO puede ver, dicho de frente ── */
  const ppd = await query<any>(
    `SELECT COUNT(*)::int AS n FROM cfdi_recibidos
      WHERE company_id=$1 AND direccion='recibidos' AND tipo_comprobante='I'
        AND metodo_pago='PPD' AND xml IS NOT NULL AND xml LIKE '%Retencion%'
        AND (estado_sat IS NULL OR estado_sat <> 'Cancelado')
        AND EXTRACT(YEAR FROM fecha_emision) = $2`,
    [companyId, anio]);
  const pendientes = Number(ppd.rows[0]?.n || 0);
  if (pendientes > 0) {
    avisos.push(
      `${pendientes} factura(s) PPD recibidas traen retención. La retención nace al PAGAR, ` +
      'así que aparecerán en el mes de su complemento de pago, no en el de su emisión.');
  }
  if (complementos10 > 0) {
    avisos.push(
      `${complementos10} complemento(s) de pago son de la versión 1.0 (CFDI 3.3), que no ` +
      'llevaba el desglose de impuestos: de esos pagos no hay retención que leer.');
  }
  if (sinDesglose > 0) {
    avisos.push(
      `${sinDesglose} comprobante(s) traen un desglose por concepto que no cuadra con su ` +
      'resumen de impuestos. Se respetó el total del resumen —que es lo que se enteró— y NO ' +
      'se repartió a tasas que el XML no respalda; como la tasa quedó sin leer, el concepto ' +
      'salió del régimen del emisor, y si tampoco alcanzaba, de «otras». Revísalos.');
  }
  if (mesesSubsidioMayor.length) {
    avisos.push(
      `En ${mesesSubsidioMayor.join(', ')} el subsidio entregado supera al ISR retenido de ` +
      'nómina. El remanente se acredita contra el ISR propio o el retenido a terceros.');
  }
  avisos.push(
    'Los CFDI de «Retenciones e información de pagos» (pagos al extranjero, dividendos, ' +
    'intereses) son otro esquema y todavía no se descargan: no entran en esta cédula.');

  return {
    anio,
    conceptos: CONCEPTOS_RETENCION,
    filas,
    detalle: [...detalle.values()].sort(
      (a, b) => a.mes - b.mes || a.clave.localeCompare(b.clave) || b.importe - a.importe),
    avisos,
    /* LA REGLA, declarada en el dato y no sólo en el código (ver el bloque
     * «EL ORIGEN NO SE ELIGE» de arriba). Va en la respuesta para que la
     * pantalla apague el selector, el PDF rotule bien y nadie tenga que
     * acordarse: la cédula dice de dónde salió. */
    origen: ORIGEN_RETENCIONES,
    origenFijo: true,
    reglaOrigen: REGLA_ORIGEN,
  };
}
