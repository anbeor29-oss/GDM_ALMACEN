/**
 * Invoices Service
 * Business logic for invoice management with automatic calculations
 */

import { query, transaction, transactionQuery } from '../../config/database';
import { ConflictError, NotFoundError, ValidationError } from '../../middleware/errorHandler';
import { sqlPagadoDeFactura } from '../payments/pagado-de-factura';
import logger from '../../middleware/logger';
import { Invoice } from '../../types';
import * as customersService from '../customers/customers.service';
import * as productsService from '../products/products.service';
import * as companiesService from '../companies/companies.service';
import { getExchangeRate } from '../exchange-rates/exchange-rate.service';
import { redondea } from '../cfdi/decimales';

/* redondea vive en modules/cfdi/decimales: es EL MISMO redondeo que usa el
 * constructor del CFDI. Tienen que ser el mismo o el importe que se guarda y
 * el que se declara al SAT se separan por un centavo en los casos de borde
 * (Math.round(1.005 * 100) / 100 da 1.00, no 1.01) y el PAC rechaza. */

/**
 * Tipo de cambio a congelar en la factura.
 *
 * Si el usuario lo capturó a mano, manda el suyo: puede tener un contrato con
 * un tipo pactado. Si no, se pide al servicio central.
 *
 * Que el servicio falle NO detiene la factura — cae a 1 y deja el aviso en el
 * log. Bloquear una emisión porque Banxico está caído sería peor que emitirla
 * con un tipo de cambio que el usuario puede corregir antes de timbrar.
 */
async function resolverTipoCambio(
  moneda: string,
  capturado?: number,
): Promise<{ valor: number; fecha: string | null }> {
  if (moneda === 'MXN') return { valor: 1, fecha: null };
  if (capturado && Number(capturado) > 0) {
    return { valor: Number(capturado), fecha: null };
  }
  try {
    const tc = await getExchangeRate(moneda);
    if (!tc.vigente) {
      logger.warn(
        `[invoices] ${moneda} sin tipo de cambio del día; se usa el del ${tc.fecha} (${tc.valor})`,
      );
    }
    return { valor: tc.valor, fecha: tc.fecha };
  } catch (e: any) {
    logger.warn(`[invoices] sin tipo de cambio para ${moneda}: ${e.message}. Se guarda 1.`);
    return { valor: 1, fecha: null };
  }
}

interface InvoiceLineItem {
  productId?: string;   // Opcional: líneas de texto libre (honorarios, servicio único) no llevan producto del catálogo
  quantity: number;
  unitPrice?: number;  // Si no se proporciona, se toma del producto
  taxPresetId?: string; // ej. 'iva16', 'iva0', 'ivaex', 'hon_pf_pm', ...
  // Campos de texto libre — se usan cuando NO hay productId. El usuario captura
  // clave SAT, unidad y descripción a mano (el CFDI los toma de invoice_items).
  claveSat?: string;
  unitCode?: string;
  description?: string;
  /* Descuento DEL RENGLÓN. El por ciento es el que manda —de ahí sale el
   * importe en pesos— y el nivel sólo dice de qué escalón de la casa se tomó,
   * para poder reimprimir el renglón tal como se capturó. Sin descuento = 0. */
  discountPct?: number;            // 0 a 100
  discountNivel?: number | null;   // 1..5, o nada si se escribió a mano
  /* Número de cuenta predial del inmueble que cubre el renglón (renta de casa
   * o local). Va al CFDI en Concepto/CuentaPredial/@Numero (Anexo 20). */
  cuentaPredial?: string | null;
}

/**
 * Catálogo de presets de impuesto (espejo del front).
 * Aquí vive la fuente de verdad para construir el desglose Anexo 20.
 *
 *  rateIva : IVA trasladado (tasa)
 *  retIva  : IVA retenido (tasa)
 *  retIsr  : ISR retenido (tasa)
 *  iepsRate: IEPS trasladado (tasa)
 *  isExempt: true si la operación es exenta de IVA (TipoFactor='Exento')
 */
interface TaxPreset {
  id: string;
  rateIva: number;
  retIva: number;
  retIsr: number;
  iepsRate: number;
  isExempt: boolean;
}

const TAX_PRESETS: Record<string, TaxPreset> = {
  iva16:        { id: 'iva16',        rateIva: 0.16, retIva: 0,        retIsr: 0,      iepsRate: 0, isExempt: false },
  iva8:         { id: 'iva8',         rateIva: 0.08, retIva: 0,        retIsr: 0,      iepsRate: 0, isExempt: false },
  iva0:         { id: 'iva0',         rateIva: 0,    retIva: 0,        retIsr: 0,      iepsRate: 0, isExempt: false },
  ivaex:        { id: 'ivaex',        rateIva: 0,    retIva: 0,        retIsr: 0,      iepsRate: 0, isExempt: true  },
  hon_pf_pm:    { id: 'hon_pf_pm',    rateIva: 0.16, retIva: 0.106667, retIsr: 0.10,   iepsRate: 0, isExempt: false },
  resico_pf_pm: { id: 'resico_pf_pm', rateIva: 0.16, retIva: 0.106667, retIsr: 0.0125, iepsRate: 0, isExempt: false },
  arr_pf_pm:    { id: 'arr_pf_pm',    rateIva: 0.16, retIva: 0.106667, retIsr: 0.10,   iepsRate: 0, isExempt: false },
  /* Renta de CASA HABITACIÓN: no paga IVA (LIVA art. 20-II; no aplica si se
   * renta amueblada) y, por eso, tampoco hay IVA que retener. Sólo queda la
   * retención de ISR que hace la persona moral que paga la renta:
   *   10 % al arrendador del Capítulo III (LISR art. 116, quinto párrafo)
   *   1.25 % al RESICO persona física (LISR art. 113-J)                     */
  arr_casa_pf_pm:    { id: 'arr_casa_pf_pm',    rateIva: 0, retIva: 0, retIsr: 0.10,   iepsRate: 0, isExempt: true },
  resico_casa_pf_pm: { id: 'resico_casa_pf_pm', rateIva: 0, retIva: 0, retIsr: 0.0125, iepsRate: 0, isExempt: true },
  auto_carga:   { id: 'auto_carga',   rateIva: 0.16, retIva: 0.04,     retIsr: 0,      iepsRate: 0, isExempt: false },
  desperdicios: { id: 'desperdicios', rateIva: 0.16, retIva: 0.16,     retIsr: 0,      iepsRate: 0, isExempt: false },
};

function resolveTaxPreset(presetId: string | undefined, product: any): TaxPreset {
  if (presetId && TAX_PRESETS[presetId]) return TAX_PRESETS[presetId];
  // Inferir desde el producto cuando el front no envía preset
  if (product?.is_exempt) return TAX_PRESETS.ivaex;
  const r = Number(product?.tax_rate);
  if (r === 0.08) return TAX_PRESETS.iva8;
  if (r === 0)    return TAX_PRESETS.iva0;
  return TAX_PRESETS.iva16;
}

function r2(n: number): number {
  return redondea(n, 2);
}

/**
 * Cuenta predial tal como la pide el Anexo 20: sólo letras y números, de 1 a
 * 150 (patrón [0-9a-zA-Z]{1,150} del cfdv40.xsd). La boleta del predial suele
 * traerla con guiones, puntos o espacios («01-012-034-5»): ésos se quitan,
 * porque son separadores de lectura y no parte del número. Cualquier otra
 * cosa (una diagonal, una letra acentuada) NO se adivina: se rechaza para que
 * quien factura la revise contra la boleta.
 *
 * Vacía → null (el nodo es opcional).
 */
export function normalizarCuentaPredial(valor: unknown): string | null {
  const limpio = String(valor ?? '').replace(/[\s.\-]/g, '').toUpperCase();
  if (!limpio) return null;
  if (!/^[0-9A-Z]{1,150}$/.test(limpio)) {
    throw new ValidationError(
      `La cuenta predial «${String(valor).trim().substring(0, 40)}» no es válida: el SAT sólo admite ` +
      'letras y números (sin acentos, diagonales ni otros signos), hasta 150. Cópiala de la boleta del predial.'
    );
  }
  return limpio;
}

/**
 * El régimen con el que se emite la factura (Emisor/RegimenFiscal).
 *
 * Una persona física puede tributar en dos regímenes —actividad empresarial
 * (612) y arrendamiento (606), por ejemplo— y cada factura va con UNO: la
 * renta con el de arrendamiento. Sólo se aceptan el principal de la empresa o
 * uno de sus `regimenes_adicionales` (Datos del emisor). Vacío o el principal
 * → null, que significa «el principal»: así lo ya guardado no cambia.
 */
export function resolverRegimenEmisor(company: any, valor: unknown): string | null {
  const k = String(valor ?? '').trim();
  const principal = String(company?.fiscal_regime || '').trim();
  if (!k || k === principal) return null;
  const adicionales: string[] = Array.isArray(company?.regimenes_adicionales) ? company.regimenes_adicionales : [];
  if (!adicionales.includes(k)) {
    throw new ValidationError(
      `El régimen ${k} no está entre los de la empresa. Agrégalo en Datos del emisor → Régimen fiscal adicional ` +
      '(debe aparecer en tu Constancia de Situación Fiscal).'
    );
  }
  return k;
}

/** Los prediales de la factura entran a la lista de la empresa si faltaban
 *  (cuentas_prediales), para elegirlos la próxima vez en vez de teclearlos. */
async function recordarPrediales(client: any, companyId: string, items: any[]): Promise<void> {
  const numeros = Array.from(new Set(items.map((it) => it.cuentaPredial).filter(Boolean)));
  if (!numeros.length) return;
  await transactionQuery(
    client,
    `INSERT INTO cuentas_prediales (company_id, numero)
     SELECT $1, n FROM UNNEST($2::varchar[]) AS n
     ON CONFLICT (company_id, numero) DO NOTHING`,
    [companyId, numeros]
  );
}

/**
 * Resuelve una línea de factura (con o sin producto del catálogo) a la forma
 * que se inserta en invoice_items, junto con sus importes por línea.
 *
 * Si `item.productId` viene, se toma clave SAT / unidad / precio / descripción
 * del producto (comportamiento histórico). Si NO viene, es una línea de texto
 * libre (ej. "Pago de honorarios médicos"): el usuario capturó clave SAT,
 * unidad y descripción a mano. El CFDI (build-cfdi-json) lee esos valores
 * directo de invoice_items, así que product_id queda NULL sin romper el timbrado.
 */
async function resolverLineaFactura(companyId: string, item: InvoiceLineItem) {
  const product = item.productId
    ? await productsService.getProductById(companyId, item.productId)
    : null;
  const preset = resolveTaxPreset(item.taxPresetId, product);

  const unitPrice    = item.unitPrice || product?.base_price || 0;
  /* El IMPORTE del renglón va BRUTO: el SAT exige Importe = Cantidad x
   * ValorUnitario y lo revisa al timbrar. El descuento no lo baja; se declara
   * aparte, en Concepto.Descuento, y lo que sí baja es la BASE del impuesto.
   *      Base = Importe - Descuento                       (Anexo 20)
   * Descontar sobre el precio unitario —como hacía la conversión de una
   * cotización— deja un precio que el cliente no reconoce y borra el rastro de
   * cuánto se le descontó. */
  const lineSubtotal = r2(item.quantity * unitPrice);
  const pct          = Math.min(100, Math.max(0, Number(item.discountPct) || 0));
  const lineDiscount = Math.min(lineSubtotal, r2(lineSubtotal * pct / 100));
  const base         = r2(lineSubtotal - lineDiscount);
  const lineIvaTrasl = r2(base * preset.rateIva);
  const lineRetIva   = r2(base * preset.retIva);
  const lineRetIsr   = r2(base * preset.retIsr);
  const lineIeps     = r2(base * preset.iepsRate);
  const lineTotal    = r2(base + lineIvaTrasl + lineIeps - lineRetIva - lineRetIsr);
  const nivel        = Number(item.discountNivel);
  const discountNivel = nivel >= 1 && nivel <= 5 ? Math.trunc(nivel) : null;

  const claveSat    = (product?.clave_sat || item.claveSat || '').toString().trim();
  const unitCode    = (product?.unit_code || item.unitCode || '').toString().trim();
  const description = (item.description || product?.name || '').toString().trim();

  // Una línea de texto libre necesita al menos descripción (la clave SAT puede
  // quedar genérica y la ajusta el usuario antes de timbrar).
  if (!product && !description) {
    throw new ValidationError('Cada concepto necesita un producto del catálogo o una descripción');
  }

  const line = {
    productId: item.productId || null,
    quantity: item.quantity,
    unitPrice,
    subtotal: lineSubtotal,
    taxAmount: lineIvaTrasl,        // IVA trasladado por línea (compat)
    total: lineTotal,
    claveSat: claveSat || null,
    unitCode: unitCode || null,
    taxRate: preset.rateIva,
    description,
    taxPresetId: preset.id,
    retIvaRate: preset.retIva,
    retIsrRate: preset.retIsr,
    iepsRate: preset.iepsRate,
    retIvaAmount: lineRetIva,
    retIsrAmount: lineRetIsr,
    iepsAmount: lineIeps,
    isExempt: preset.isExempt,
    discount: lineDiscount,
    discountPct: pct,
    discountNivel,
    cuentaPredial: normalizarCuentaPredial(item.cuentaPredial),
  };

  return { line, lineSubtotal, lineDiscount, lineIvaTrasl, lineRetIva, lineRetIsr, lineIeps };
}

export { TAX_PRESETS };

/**
 * Create invoice with automatic calculations
 */
export async function createInvoice(
  companyId: string,
  data: {
    customerId: string;
    cfdiType: 'I' | 'E' | 'T';  // Ingreso, Egreso, Traslado
    paymentForm: string;
    paymentMethod: string;
    cfdiUse: string;
    items: InvoiceLineItem[];
    currency?: string;
    exchangeRate?: number;
    discount?: number;
    paymentTerms?: string;
    notes?: string;
    // Factura global (sólo aplica al público en general, RFC XAXX010101000)
    globalPeriodicidad?: string;   // c_Periodicidad: 01/02/03/04/05
    globalMeses?: string;          // c_Meses: 01-12 (mes) | 13-18 (bimestre)
    globalAnio?: number;           // año de 4 dígitos
    emisorRegimen?: string;        // régimen del emisor para ESTA factura (vacío = principal)
  }
): Promise<any> {
  return transaction(async (client) => {
    // 1. Validate company exists
    const company = await companiesService.getCompanyById(companyId);

    // 2. Validate customer exists and belongs to company
    const customer = await customersService.getCustomerById(companyId, data.customerId);

    // 3. Validate items (productos) y construir desglose Anexo 20 por línea
    const invoiceItems: any[] = [];
    let subtotal = 0;
    let totDescuento = 0;
    let totIvaTraslado = 0;
    let totIvaRetenido = 0;
    let totIsrRetenido = 0;
    let totIeps = 0;

    for (const item of data.items) {
      const r = await resolverLineaFactura(companyId, item);
      invoiceItems.push(r.line);
      subtotal       += r.lineSubtotal;
      totDescuento   += r.lineDiscount;
      totIvaTraslado += r.lineIvaTrasl;
      totIvaRetenido += r.lineRetIva;
      totIsrRetenido += r.lineRetIsr;
      totIeps        += r.lineIeps;
    }

    if (invoiceItems.length === 0) {
      throw new ValidationError('Invoice must have at least one item');
    }

    // 4. Calculate totals (Anexo 20: Total = SubT + Trasl − Ret − Desc)
    /* El descuento del comprobante es LA SUMA DE LOS RENGLONES, no un número
     * suelto. Así nunca puede decir una cosa arriba y otra abajo, y el
     * Comprobante.Descuento del XML cuadra con la suma de los
     * Concepto.Descuento, que es justo lo que revisa el PAC. */
    const discount = r2(totDescuento);
    const totRetenido = r2(totIvaRetenido + totIsrRetenido);
    const total = r2(subtotal + totIvaTraslado + totIeps - totRetenido - discount);
    const totalTax = r2(totIvaTraslado); // legado — se sigue guardando en tax_transferred

    // 5. Get and increment folio atomically
    const nextFolio = await companiesService.getAndIncrementInvoiceFolio(companyId);

    // Tipo de cambio: si el usuario no lo mandó, lo resuelve el servicio
    // central. Se congela aquí junto con el equivalente en pesos — recalcularlo
    // después daría un número distinto cada día y perderíamos el rastro de lo
    // que realmente se facturó.
    const moneda = data.currency || 'MXN';
    const tc = await resolverTipoCambio(moneda, data.exchangeRate);

    // 6. Create invoice
    const invoiceResult = await transactionQuery(
      client,
      `INSERT INTO invoices
       (company_id, customer_id, folio, serie, cfdi_type, date_issued,
        currency, exchange_rate, exchange_rate_date, total_mxn, subtotal_mxn,
        subtotal, tax_transferred, tax_retained,
        tax_retained_iva, tax_retained_isr, tax_ieps, total,
        discount, payment_form, payment_method, cfdi_use,
        payment_terms, notes,
        global_periodicidad, global_meses, global_anio, status, is_active)
       VALUES ($1, $2, $3, $4, $5, NOW(),
               $6, $7, $21, $22, $23,
               $8, $9, $10,
               $11, $12, $13, $14,
               $15, $16, $17, $18, $19, $20,
               $24, $25, $26, 'DRAFT', true)
       RETURNING *`,
      [
        companyId,
        data.customerId,
        nextFolio,
        company.default_invoice_series,
        data.cfdiType,
        moneda,
        tc.valor,
        subtotal,
        totalTax,
        totRetenido,
        totIvaRetenido,
        totIsrRetenido,
        totIeps,
        total,
        discount,
        data.paymentForm,
        data.paymentMethod,
        data.cfdiUse,
        data.paymentTerms,
        data.notes,
        tc.fecha,                       // $21 exchange_rate_date
        redondea(total * tc.valor),     // $22 total_mxn
        redondea(subtotal * tc.valor),  // $23 subtotal_mxn
        data.globalPeriodicidad || null, // $24 global_periodicidad
        data.globalMeses || null,        // $25 global_meses
        data.globalAnio || null,         // $26 global_anio
      ]
    );

    if (invoiceResult.rows.length === 0) {
      throw new Error('Failed to create invoice');
    }

    const invoice = invoiceResult.rows[0];

    // 7. Insert line items
    for (let idx = 0; idx < invoiceItems.length; idx++) {
      const item = invoiceItems[idx];

      await transactionQuery(
        client,
        `INSERT INTO invoice_items
         (invoice_id, product_id, line_number, quantity, unit_price,
          subtotal, tax_amount, total, description,
          clave_sat, unit_code, tax_rate,
          tax_preset_id, ret_iva_rate, ret_isr_rate, ieps_rate,
          ret_iva_amount, ret_isr_amount, ieps_amount, is_exempt,
          discount, discount_pct, discount_nivel, cuenta_predial)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
                 $13, $14, $15, $16, $17, $18, $19, $20,
                 $21, $22, $23, $24)`,
        [
          invoice.id,
          item.productId,
          idx + 1,
          item.quantity,
          item.unitPrice,
          item.subtotal,
          item.taxAmount,
          item.total,
          item.description,
          item.claveSat,
          item.unitCode,
          item.taxRate,
          item.taxPresetId,
          item.retIvaRate,
          item.retIsrRate,
          item.iepsRate,
          item.retIvaAmount,
          item.retIsrAmount,
          item.iepsAmount,
          item.isExempt,
          item.discount,
          item.discountPct,
          item.discountNivel,
          item.cuentaPredial,
        ]
      );
    }

    // 7b. Régimen del emisor de esta factura y prediales a la lista de la empresa.
    const regimenEmisor = resolverRegimenEmisor(company, data.emisorRegimen);
    if (regimenEmisor) {
      await transactionQuery(client,
        `UPDATE invoices SET emisor_regimen = $1 WHERE id = $2`, [regimenEmisor, invoice.id]);
      invoice.emisor_regimen = regimenEmisor;
    }
    await recordarPrediales(client, companyId, invoiceItems);

    // 8. Update customer balance
    await customersService.updateCustomerBalance(data.customerId);

    logger.info(`Invoice created: ${invoice.serie}-${invoice.folio} for customer ${customer.rfc}`);

    return {
      ...invoice,
      items: invoiceItems,
    };
  });
}

/**
 * Get invoice by ID
 */
export async function getInvoiceById(companyId: string, invoiceId: string): Promise<any> {
  const result = await query(
    `SELECT i.*, c.rfc as customer_rfc, c.business_name as customer_name
     FROM invoices i
     JOIN customers c ON i.customer_id = c.id
     WHERE i.id = $1 AND i.company_id = $2 AND i.deleted_at IS NULL`,
    [invoiceId, companyId]
  );

  if (result.rows.length === 0) {
    throw new NotFoundError('Invoice not found');
  }

  // Get items
  const itemsResult = await query(
    `SELECT * FROM invoice_items WHERE invoice_id = $1`,
    [invoiceId]
  );

  return {
    ...result.rows[0],
    items: itemsResult.rows,
  };
}

/**
 * List invoices with filters
 */
export async function listInvoices(
  companyId: string,
  options: {
    customerId?: string;
    status?: string;
    dateFrom?: Date;
    dateTo?: Date;
    limit?: number;
    offset?: number;
  } = {}
): Promise<{ invoices: any[]; total: number }> {
  const { customerId, status, dateFrom, dateTo, limit = 10, offset = 0 } = options;

  let whereClause = 'WHERE i.company_id = $1 AND i.deleted_at IS NULL';
  const params: any[] = [companyId];
  let paramCount = 2;

  if (customerId) {
    whereClause += ` AND i.customer_id = $${paramCount++}`;
    params.push(customerId);
  }

  if (status) {
    whereClause += ` AND i.status = $${paramCount++}`;
    params.push(status);
  }

  if (dateFrom) {
    whereClause += ` AND i.date_issued >= $${paramCount++}`;
    params.push(dateFrom);
  }

  if (dateTo) {
    whereClause += ` AND i.date_issued <= $${paramCount++}`;
    params.push(dateTo);
  }

  const invoicesResult = await query(
    // OJO: los subqueries de payments deben excluir document_status='CANCELLED'
    // — cuando se cancela un complemento, se marca (no se borra), así que
    // sin el filtro el saldo seguía descontando el monto del pago cancelado.
    `SELECT i.*,
            c.business_name as customer_name,
            c.rfc as customer_rfc,
            /* Para pintar de rojo el icono de las facturas que YA llevan Carta
             * Porte. Sin este dato hay que entrar factura por factura para
             * saber cuáles son de traslado. EXISTS y no un JOIN: interesa si
             * hay o no, no cuántas, y un JOIN duplicaría el renglón. */
            EXISTS (SELECT 1 FROM carta_porte cp WHERE cp.invoice_id = i.id) AS tiene_carta_porte,
            /* REGLA PUE/PPD (ver [[pue-ppd-cobranza-regla]]): una PUE está PAGADA desde que
             * se timbra (no lleva complemento de pago) → saldo 0 y pagado = total. Sólo la
             * PPD tiene saldo real (total − pagos − NC). Antes la PUE salía con saldo completo
             * en el listado e inflaba la cobranza. */
            (UPPER(COALESCE(i.payment_method,'')) LIKE 'PUE%') AS es_pue,
            CASE WHEN UPPER(COALESCE(i.payment_method,'')) LIKE 'PUE%' THEN i.total
                 ELSE ${sqlPagadoDeFactura('i.id')} END::numeric AS paid_total,
            COALESCE((SELECT SUM(total) FROM credit_notes
                       WHERE invoice_id = i.id AND deleted_at IS NULL AND status != 'CANCELLED'), 0)::numeric AS credited_total,
            CASE WHEN UPPER(COALESCE(i.payment_method,'')) LIKE 'PUE%' THEN 0
                 ELSE GREATEST(0, i.total
                      - ${sqlPagadoDeFactura('i.id')}
                      - COALESCE((SELECT SUM(total) FROM credit_notes
                                   WHERE invoice_id = i.id AND deleted_at IS NULL AND status != 'CANCELLED'), 0)
                    ) END::numeric AS balance
     FROM invoices i
     JOIN customers c ON i.customer_id = c.id
     ${whereClause}
     ORDER BY i.date_issued DESC
     LIMIT $${paramCount} OFFSET $${paramCount + 1}`,
    [...params, limit, offset]
  );

  const totalResult = await query(
    `SELECT COUNT(*) as count FROM invoices i ${whereClause}`,
    params
  );

  const total = parseInt(totalResult.rows[0].count, 10);

  return {
    invoices: invoicesResult.rows,
    total,
  };
}

/**
 * Update invoice (only DRAFT — timbradas y canceladas son inmutables).
 * Acepta el mismo payload que createInvoice: reemplaza customer, items,
 * totales y campos fiscales. Preserva folio, serie y fecha original.
 */
export async function updateInvoice(
  companyId: string,
  invoiceId: string,
  data: {
    customerId?: string;
    cfdiType?: 'I' | 'E' | 'T';
    paymentForm?: string;
    paymentMethod?: string;
    cfdiUse?: string;
    items?: InvoiceLineItem[];
    currency?: string;
    exchangeRate?: number;
    discount?: number;
    paymentTerms?: string;
    notes?: string;
    globalPeriodicidad?: string;
    globalMeses?: string;
    globalAnio?: number;
    emisorRegimen?: string;
  } & Partial<Invoice>
): Promise<any> {
  const existing = await getInvoiceById(companyId, invoiceId);

  if (existing.status !== 'DRAFT' || existing.is_stamped) {
    throw new ValidationError(
      'Solo se pueden editar facturas en estado DRAFT (no timbradas)'
    );
  }

  // Modo simple: solo tocar payment_form/payment_method/notes sin reemplazar
  // items. Se detecta cuando no vienen items en el payload — mantiene la
  // compatibilidad con clientes viejos del endpoint.
  const hasItems = Array.isArray(data.items) && data.items.length > 0;

  if (!hasItems) {
    const fields: string[] = [];
    const values: any[] = [];
    let p = 1;
    if (data.paymentForm || (data as any).payment_form) {
      fields.push(`payment_form = $${p++}`);
      values.push(data.paymentForm || (data as any).payment_form);
    }
    if (data.paymentMethod || (data as any).payment_method) {
      fields.push(`payment_method = $${p++}`);
      values.push(data.paymentMethod || (data as any).payment_method);
    }
    if (data.notes !== undefined) {
      fields.push(`notes = $${p++}`);
      values.push(data.notes);
    }
    // Periodo de la factura global (público en general), editable sin reemplazar items.
    if (data.globalPeriodicidad !== undefined) {
      fields.push(`global_periodicidad = $${p++}`);
      values.push(data.globalPeriodicidad || null);
    }
    if (data.globalMeses !== undefined) {
      fields.push(`global_meses = $${p++}`);
      values.push(data.globalMeses || null);
    }
    if (data.globalAnio !== undefined) {
      fields.push(`global_anio = $${p++}`);
      values.push(data.globalAnio || null);
    }
    if (fields.length === 0) return existing;
    fields.push(`updated_at = NOW()`);
    values.push(invoiceId);
    const r = await query(
      `UPDATE invoices SET ${fields.join(', ')} WHERE id = $${p} RETURNING *`,
      values
    );
    logger.info(`Invoice updated (light): ${invoiceId}`);
    return r.rows[0];
  }

  // Modo pleno: reemplazar customer, items y recalcular totales en TX.
  return transaction(async (client) => {
    const targetCustomerId = data.customerId || existing.customer_id;
    const customer = await customersService.getCustomerById(companyId, targetCustomerId);

    let subtotal = 0;
    let totDescuento = 0;
    let totIvaTraslado = 0;
    let totIvaRetenido = 0;
    let totIsrRetenido = 0;
    let totIeps = 0;
    const invoiceItems: any[] = [];

    for (const item of data.items!) {
      const r = await resolverLineaFactura(companyId, item);
      invoiceItems.push(r.line);
      subtotal       += r.lineSubtotal;
      totDescuento   += r.lineDiscount;
      totIvaTraslado += r.lineIvaTrasl;
      totIvaRetenido += r.lineRetIva;
      totIsrRetenido += r.lineRetIsr;
      totIeps        += r.lineIeps;
    }

    if (invoiceItems.length === 0) {
      throw new ValidationError('La factura debe tener al menos un concepto');
    }

    /* Igual que al dar de alta: el descuento del comprobante es la suma de los
     * renglones que se acaban de recalcular, no el que traía guardado. Si se
     * le quitó el descuento a un renglón, el de arriba tiene que bajar con él. */
    const discount = r2(totDescuento);
    const totRetenido = r2(totIvaRetenido + totIsrRetenido);
    const total = r2(subtotal + totIvaTraslado + totIeps - totRetenido - discount);
    const totalTax = r2(totIvaTraslado);

    // El tipo de cambio se vuelve a resolver porque el usuario pudo haber
    // cambiado la moneda al editar el borrador.
    const monedaUpd = data.currency || existing.currency || 'MXN';
    const tcUpd = await resolverTipoCambio(
      monedaUpd,
      data.exchangeRate ?? (monedaUpd === existing.currency ? Number(existing.exchange_rate) : undefined),
    );

    // Reemplazar la cabecera (sin tocar folio/serie/date_issued/status)
    await transactionQuery(
      client,
      `UPDATE invoices SET
         customer_id = $1,
         cfdi_type = $2,
         currency = $3,
         exchange_rate = $4,
         exchange_rate_date = $20,
         total_mxn = $21,
         subtotal_mxn = $22,
         subtotal = $5,
         tax_transferred = $6,
         tax_retained = $7,
         tax_retained_iva = $8,
         tax_retained_isr = $9,
         tax_ieps = $10,
         total = $11,
         discount = $12,
         payment_form = $13,
         payment_method = $14,
         cfdi_use = $15,
         payment_terms = $16,
         notes = $17,
         global_periodicidad = $23,
         global_meses = $24,
         global_anio = $25,
         updated_at = NOW()
       WHERE id = $18 AND company_id = $19`,
      [
        targetCustomerId,
        data.cfdiType || existing.cfdi_type || 'I',
        monedaUpd,
        tcUpd.valor,
        subtotal,
        totalTax,
        totRetenido,
        totIvaRetenido,
        totIsrRetenido,
        totIeps,
        total,
        discount,
        data.paymentForm || existing.payment_form,
        data.paymentMethod || existing.payment_method,
        data.cfdiUse || existing.cfdi_use,
        data.paymentTerms ?? existing.payment_terms,
        data.notes ?? existing.notes,
        invoiceId,
        companyId,
        tcUpd.fecha,                        // $20 exchange_rate_date
        redondea(total * tcUpd.valor),      // $21 total_mxn
        redondea(subtotal * tcUpd.valor),   // $22 subtotal_mxn
        // $23-$25 periodo de la factura global (null si no aplica / no cambió)
        data.globalPeriodicidad !== undefined ? (data.globalPeriodicidad || null) : (existing.global_periodicidad ?? null),
        data.globalMeses !== undefined ? (data.globalMeses || null) : (existing.global_meses ?? null),
        data.globalAnio !== undefined ? (data.globalAnio || null) : (existing.global_anio ?? null),
      ]
    );

    // Reemplazar items (delete + insert es simple y correcto para DRAFT)
    await transactionQuery(client, `DELETE FROM invoice_items WHERE invoice_id = $1`, [invoiceId]);

    for (let idx = 0; idx < invoiceItems.length; idx++) {
      const it = invoiceItems[idx];
      await transactionQuery(
        client,
        `INSERT INTO invoice_items
         (invoice_id, product_id, line_number, quantity, unit_price,
          subtotal, tax_amount, total, description,
          clave_sat, unit_code, tax_rate,
          tax_preset_id, ret_iva_rate, ret_isr_rate, ieps_rate,
          ret_iva_amount, ret_isr_amount, ieps_amount, is_exempt,
          discount, discount_pct, discount_nivel, cuenta_predial)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
                 $13, $14, $15, $16, $17, $18, $19, $20,
                 $21, $22, $23, $24)`,
        [
          invoiceId,
          it.productId,
          idx + 1,
          it.quantity,
          it.unitPrice,
          it.subtotal,
          it.taxAmount,
          it.total,
          it.description,
          it.claveSat,
          it.unitCode,
          it.taxRate,
          it.taxPresetId,
          it.retIvaRate,
          it.retIsrRate,
          it.iepsRate,
          it.retIvaAmount,
          it.retIsrAmount,
          it.iepsAmount,
          it.isExempt,
          it.discount,
          it.discountPct,
          it.discountNivel,
          it.cuentaPredial,
        ]
      );
    }

    // Régimen del emisor (sólo si la pantalla lo mandó) y prediales a la lista.
    if (data.emisorRegimen !== undefined) {
      const company = await companiesService.getCompanyById(companyId);
      await transactionQuery(client,
        `UPDATE invoices SET emisor_regimen = $1 WHERE id = $2`,
        [resolverRegimenEmisor(company, data.emisorRegimen), invoiceId]);
    }
    await recordarPrediales(client, companyId, invoiceItems);

    await customersService.updateCustomerBalance(targetCustomerId);

    logger.info(`Invoice updated (full): ${existing.serie}-${existing.folio}`);

    const updated = await transactionQuery(
      client,
      `SELECT * FROM invoices WHERE id = $1`,
      [invoiceId]
    );
    return { ...updated.rows[0], items: invoiceItems };
  });
}

/**
 * Delete invoice (soft delete, only DRAFT)
 */
export async function deleteInvoice(companyId: string, invoiceId: string): Promise<void> {
  const invoice = await getInvoiceById(companyId, invoiceId);

  if (invoice.status !== 'DRAFT') {
    throw new ValidationError('Can only delete invoices in DRAFT status');
  }

  await query(
    'UPDATE invoices SET deleted_at = NOW(), updated_at = NOW() WHERE id = $1',
    [invoiceId]
  );

  // Update customer balance
  await customersService.updateCustomerBalance(invoice.customer_id);

  logger.info(`Invoice deleted: ${invoice.serie}-${invoice.folio}`);
}

/**
 * Change invoice status
 */
export async function changeInvoiceStatus(
  companyId: string,
  invoiceId: string,
  newStatus: string
): Promise<any> {
  const invoice = await getInvoiceById(companyId, invoiceId);

  // Validate status transition
  const validTransitions: { [key: string]: string[] } = {
    DRAFT: ['READY', 'CANCELLED'],
    READY: ['STAMPED', 'CANCELLED'],
    STAMPED: ['SENT', 'CANCELLED'],
    SENT: ['PAID', 'PARTIAL_PAYMENT'],
    PARTIAL_PAYMENT: ['PAID'],
    PAID: [],
    CANCELLED: [],
  };

  if (!validTransitions[invoice.status]?.includes(newStatus)) {
    throw new ValidationError(
      `Cannot transition from ${invoice.status} to ${newStatus}`
    );
  }

  const result = await query(
    `UPDATE invoices SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
    [newStatus, invoiceId]
  );

  logger.info(`Invoice status changed: ${invoice.serie}-${invoice.folio} → ${newStatus}`);

  return result.rows[0];
}

/**
 * Get invoice summary (totals, items, etc)
 */
export async function getInvoiceSummary(companyId: string, invoiceId: string): Promise<any> {
  const invoice = await getInvoiceById(companyId, invoiceId);

  return {
    folio: `${invoice.serie}-${invoice.folio}`,
    customer: {
      rfc: invoice.customer_rfc,
      name: invoice.customer_name,
    },
    dates: {
      issued: invoice.date_issued,
      expired: invoice.date_expired,
    },
    totals: {
      subtotal: invoice.subtotal,
      taxTransferred: invoice.tax_transferred,
      discount: invoice.discount,
      total: invoice.total,
    },
    payment: {
      form: invoice.payment_form,
      method: invoice.payment_method,
      terms: invoice.payment_terms,
    },
    status: invoice.status,
    items: invoice.items.map((item: any) => ({
      product: item.description,
      quantity: item.quantity,
      unitPrice: item.unit_price,
      subtotal: item.subtotal,
      tax: item.tax_amount,
      total: item.total,
    })),
  };
}

/**
 * Get customer invoices
 */
export async function getCustomerInvoices(customerId: string): Promise<any[]> {
  const result = await query(
    `SELECT id, folio, serie, total, date_issued, status
     FROM invoices
     WHERE customer_id = $1 AND deleted_at IS NULL
     ORDER BY date_issued DESC`,
    [customerId]
  );

  return result.rows;
}

export default {
  createInvoice,
  getInvoiceById,
  listInvoices,
  updateInvoice,
  deleteInvoice,
  changeInvoiceStatus,
  getInvoiceSummary,
  getCustomerInvoices,
};
