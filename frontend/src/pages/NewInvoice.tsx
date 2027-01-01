/**
 * Captura de Nueva Factura — CFDI 4.0
 *
 * - Header con datos del emisor (mi empresa) y del receptor (cliente)
 * - hasta 15 líneas por factura (aparecen conforme se completa la anterior)
 * - Cantidad + Clave Unidad + Descripción + Clave SAT + Precio Unit. + Subtotal
 * - Totales abajo a la izquierda con desglose IVA / retenciones según el preset
 *   de impuesto seleccionado por línea (matriz cliente×impuesto del wiki)
 * - Formato es-MX: miles `,`, decimales `.`, 2 decimales en montos y cantidades.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Trash2, Search, Save, Building2, User, X, Zap } from 'lucide-react';
import { useAuthStore } from '@/store/auth';
import api from '@/services/api';
import { ComboCliente, ComboProducto, useClientes, useProductos } from '@/components/ComboCatalogo';
import { VentaRapidaModal } from '@/components/VentaRapidaModal';
import { aTextoMx } from '@/components/CampoFecha';
import { ComboCuentaPredial } from '@/components/ComboCuentaPredial';
import { r2 } from '@/utils/dinero';

/* ─────────────── formatos es-MX ─────────────── */

function fmtMoney(n: number): string {
  if (!isFinite(n)) return '0.00';
  return n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
/* Precio unitario: hasta 6 decimales (como el Anexo 20). Así el usuario ve y captura
 * la precisión real (p. ej. 22.223801) y el total cierra a 2 al timbrar, en vez de
 * redondear el precio a 22.22 y descuadrar el importe. */
function fmtPrecio(n: number): string {
  if (!isFinite(n)) return '0.00';
  return n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
}
function fmtQty(n: number): string {
  if (!isFinite(n)) return '0.000';
  // Hasta 6 enteros + 3 decimales (999,999.999 — miles de kg, piezas, gramaje, etc.)
  return n.toLocaleString('es-MX', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}
function parseNum(s: string): number {
  if (!s) return 0;
  // Aceptamos "1,234.56" o "1234.56"
  const cleaned = s.replace(/[^\d.-]/g, '');
  const n = parseFloat(cleaned);
  return isFinite(n) ? n : 0;
}

/* ─────────────── presets de impuesto (espejo del modal de productos) ─────────────── */

// Catálogo c_Meses del SAT para la factura global: 01-12 por mes, 13-18 por bimestre.
const MESES_SAT: Array<{ k: string; n: string }> = [
  { k: '01', n: 'Enero' }, { k: '02', n: 'Febrero' }, { k: '03', n: 'Marzo' },
  { k: '04', n: 'Abril' }, { k: '05', n: 'Mayo' }, { k: '06', n: 'Junio' },
  { k: '07', n: 'Julio' }, { k: '08', n: 'Agosto' }, { k: '09', n: 'Septiembre' },
  { k: '10', n: 'Octubre' }, { k: '11', n: 'Noviembre' }, { k: '12', n: 'Diciembre' },
];
const BIMESTRES_SAT: Array<{ k: string; n: string }> = [
  { k: '13', n: 'Enero-Febrero' }, { k: '14', n: 'Marzo-Abril' }, { k: '15', n: 'Mayo-Junio' },
  { k: '16', n: 'Julio-Agosto' }, { k: '17', n: 'Septiembre-Octubre' }, { k: '18', n: 'Noviembre-Diciembre' },
];

interface TaxPreset {
  id: string;
  short: string;     // etiqueta corta para el select de cada línea
  long: string;      // descripción completa (tooltip)
  rateIva: number;   // ej. 0.16
  retIva: number;    // ej. 0.106667 (2/3 IVA)
  retIsr: number;    // ej. 0.10 o 0.0125
}

const TAX_PRESETS: TaxPreset[] = [
  { id: 'iva16',        short: 'IVA 16%',                  long: 'IVA 16% trasladado (general)',                                                       rateIva: 0.16, retIva: 0,        retIsr: 0 },
  { id: 'iva8',         short: 'IVA 8% frontera',          long: 'IVA 8% trasladado (zona fronteriza)',                                                rateIva: 0.08, retIva: 0,        retIsr: 0 },
  { id: 'iva0',         short: 'IVA 0%',                   long: 'IVA 0% trasladado (alimentos básicos, medicinas, libros)',                            rateIva: 0,    retIva: 0,        retIsr: 0 },
  { id: 'ivaex',        short: 'IVA Exento',               long: 'Operación exenta de IVA',                                                            rateIva: 0,    retIva: 0,        retIsr: 0 },
  { id: 'hon_pf_pm',    short: 'Honorarios PF→PM',         long: 'PF (612) → PM. IVA 16% trasladado + Ret. IVA 10.6667% + Ret. ISR 10%',                rateIva: 0.16, retIva: 0.106667, retIsr: 0.10 },
  { id: 'resico_pf_pm', short: 'RESICO PF→PM',             long: 'PF RESICO (626) → PM. IVA 16% + Ret. IVA 10.6667% + Ret. ISR 1.25%',                  rateIva: 0.16, retIva: 0.106667, retIsr: 0.0125 },
  { id: 'arr_pf_pm',    short: 'Arrendamiento PF→PM',      long: 'Arrendamiento PF (606) → PM. IVA 16% + Ret. IVA 10.6667% + Ret. ISR 10%',             rateIva: 0.16, retIva: 0.106667, retIsr: 0.10 },
  { id: 'arr_casa_pf_pm',    short: 'Renta casa PF→PM',        long: 'Renta de casa habitación, PF (606) → PM. IVA exento (LIVA 20-II) + Ret. ISR 10% (LISR 116)',          rateIva: 0,    retIva: 0,        retIsr: 0.10 },
  { id: 'resico_casa_pf_pm', short: 'Renta casa RESICO PF→PM', long: 'Renta de casa habitación, PF RESICO (626) → PM. IVA exento (LIVA 20-II) + Ret. ISR 1.25% (LISR 113-J)', rateIva: 0,    retIva: 0,        retIsr: 0.0125 },
  { id: 'auto_carga',   short: 'Autotransporte (Ret. 4%)', long: 'Servicio de autotransporte de carga — Ret. IVA 4%',                                  rateIva: 0.16, retIva: 0.04,     retIsr: 0 },
  { id: 'desperdicios', short: 'Desperdicios (Ret. 16%)',  long: 'Compra de desperdicios — Ret. IVA 100%',                                             rateIva: 0.16, retIva: 0.16,     retIsr: 0 },
];

function inferPresetFromProduct(p: any): string {
  if (!p) return 'iva16';
  if (p.tax_type === 'EXENTO') return 'ivaex';
  const r = Number(p.tax_rate);
  if (r === 0.08) return 'iva8';
  if (r === 0)    return 'iva0';
  return 'iva16';
}

/** Si el cliente es PF con régimen que típicamente lleva retenciones (PM compradora),
 *  el sistema sugiere el preset adecuado por régimen fiscal SAT del cliente.
 *  c_RegimenFiscal:
 *    605 Sueldos y Salarios          → (no aplica facturación al cliente)
 *    606 Arrendamiento               → arr_pf_pm
 *    612 Honorarios PF               → hon_pf_pm
 *    621 Incorporación Fiscal        → iva16
 *    625 Plataformas tecnológicas    → iva16
 *    626 RESICO PF                   → resico_pf_pm
 *    Otros / PM (601, 603, etc.)     → iva16
 */
function inferPresetFromCustomer(customer: any): string | null {
  if (!customer) return null;
  switch (String(customer.fiscal_regime || '')) {
    case '606': return 'arr_pf_pm';
    case '612': return 'hon_pf_pm';
    case '626': return 'resico_pf_pm';
    default:    return null;
  }
}

function pickLinePreset(product: any, customer: any): string {
  // 1) Si el producto YA tiene un preset persistido (RESICO/honorarios/IEPS…), respétalo
  //    — el usuario lo eligió expresamente en el catálogo de productos.
  if (product?.tax_preset_id) return product.tax_preset_id;

  // 2) Si el cliente tiene régimen con retención (RESICO/honorarios/arrendamiento),
  //    aplica ese preset salvo que el producto sea estructuralmente exento o tasa 0.
  const fromCust = inferPresetFromCustomer(customer);
  const fromProd = inferPresetFromProduct(product);
  if (fromProd === 'ivaex' || fromProd === 'iva0') return fromProd;
  if (fromCust) return fromCust;
  return fromProd;
}

/* ─────────────── modelo de línea ─────────────── */

interface InvoiceLine {
  uid: number;
  productId: string;
  sku: string;
  claveSat: string;
  unitCode: string;
  unitLabel: string;
  description: string;
  cantidad: number;
  precioUnit: number;
  taxPresetId: string;
  /* Descuento DEL RENGLON. Nace en CERO siempre: el descuento es una decision
   * de quien factura, renglon por renglon, porque un mismo cliente puede
   * llevar unas partidas con descuento y otras sin el. `descNivel` dice de
   * cual de los cinco escalones de la casa salio el por ciento; en null, el
   * por ciento se escribio a mano (doble clic en la celda). */
  descPct: number;
  descNivel: number | null;
  /* Cuenta predial del inmueble (renta de casa o local): va al CFDI en
   * Concepto/CuentaPredial. Vacía en todo lo que no sea un inmueble. */
  cuentaPredial: string;
}

const emptyLine = (): InvoiceLine => ({
  uid: Math.random(),
  productId: '',
  sku: '',
  claveSat: '',
  unitCode: '',
  unitLabel: '',
  description: '',
  cantidad: 0,
  precioUnit: 0,
  taxPresetId: 'iva16',
  descPct: 0,
  descNivel: null,
  cuentaPredial: '',
});

/* ─────────────── página ─────────────── */

export function NewInvoicePage() {
  const navigate = useNavigate();
  const { user } = useAuthStore();
  // Cuando la ruta es /invoices/:id/edit venimos a editar una DRAFT existente
  // (misma UI, misma validación). El :id ausente = alta nueva.
  const { id: editingInvoiceId } = useParams<{ id: string }>();
  const isEditing = !!editingInvoiceId;

  // Clonar: /invoices/new?clonar=:id → precarga los datos de una factura existente
  // (de CUALQUIER estado, timbrada incluida) para crear una NUEVA. No edita la
  // original: al guardar se va por createInvoice, así el backend asigna folio y
  // fecha NUEVOS (la de hoy). El usuario puede ajustar todo antes de guardar.
  const [searchParams] = useSearchParams();
  const clonarId = searchParams.get('clonar');
  const isCloning = !!clonarId && !isEditing;

  // Máximo de líneas por factura (regla del sistema).
  const MAX_LINES = 15;

  const [customerId, setCustomerId] = useState('');
  // Empezamos con UNA sola línea. Cada vez que la última está "completa",
  // aparece la siguiente, hasta llegar a MAX_LINES.
  const [lines, setLines] = useState<InvoiceLine[]>(() => [emptyLine()]);
  const [cfdiUse, setCfdiUse] = useState('G03');
  // Defaults recomendados por contabilidad HCGM:
  //   · Forma de pago: 99 (Por definir) — se ajusta al cobrar
  //   · Método:        PPD (Parcialidades o diferido) — obliga complemento de pago
  const [paymentForm, setPaymentForm] = useState('99');
  const [paymentMethod, setPaymentMethod] = useState('PPD');
  const [notes, setNotes] = useState('');
  /* Régimen del emisor para ESTA factura. Vacío = el principal de la empresa.
   * Sólo se elige si la empresa tiene regímenes adicionales (p. ej. 612 y 606:
   * la renta se factura con 606). */
  const [emisorRegimen, setEmisorRegimen] = useState('');
  const [error, setError] = useState('');

  // Factura GLOBAL al público en general (RFC XAXX010101000). El SAT obliga el
  // periodo (nodo InformacionGlobal): por defecto Mensual + mes/año actuales.
  const [globalPeriodicidad, setGlobalPeriodicidad] = useState('04');
  const [globalMeses, setGlobalMeses] = useState(() => String(new Date().getMonth() + 1).padStart(2, '0'));
  const [globalAnio, setGlobalAnio] = useState(() => new Date().getFullYear());

  // Moneda y su tipo de cambio. Se consulta al servicio central en cuanto se
  // elige moneda extranjera, para que el usuario vea contra qué va a facturar
  // ANTES de timbrar y no se entere después.
  const [currency, setCurrency] = useState('MXN');
  const [tc, setTc] = useState<{ valor: number; fecha: string; fuente: string; vigente: boolean } | null>(null);
  const [tcCargando, setTcCargando] = useState(false);

  useEffect(() => {
    if (currency === 'MXN') { setTc(null); return; }
    let vigente = true;
    setTcCargando(true);
    api.getExchangeRate(currency)
      .then(r => { if (vigente) setTc(r); })
      .catch(() => { if (vigente) setTc(null); })
      .finally(() => { if (vigente) setTcCargando(false); });
    return () => { vigente = false; };
  }, [currency]);

  // Catálogos / datos
  const { data: company } = useQuery({
    queryKey: ['company', user?.companyId],
    queryFn: () => api.getCompany(user!.companyId!),
    enabled: !!user?.companyId,
  });
  const clientes = useClientes();
  const customer = clientes.find((c: any) => c.id === customerId);
  // ¿Factura al público en general? Dispara el panel de factura global.
  const esGlobal = (customer?.rfc || '').toUpperCase() === 'XAXX010101000';

  const { data: usosCFDI } = useQuery({
    queryKey: ['catalog', 'usoCfdi'],
    queryFn: () => api.getCatalog('usoCfdi'),
    staleTime: Infinity,
  });

  /* Los cinco escalones de descuento de la casa (N1..N5). Se definen en
   * Almacen -> Descuentos N1-N5 y son los MISMOS para todo el catalogo: el
   * producto ya no lleva por cientos propios. Se piden una vez y react-query
   * los reparte a los quince renglones. */
  const { data: nivelesCasaResp } = useQuery({
    queryKey: ['niveles-precio-empresa'],
    queryFn: () => api.getNivelesPrecioEmpresa(),
    staleTime: 5 * 60 * 1000,
  });
  const nivelesCasa: Array<{ n: number; nombre: string; pct: number; activo: boolean }> =
    ((nivelesCasaResp as any)?.data?.niveles || []).filter((x: any) => x?.activo);

  /* Ambiente de timbrado REAL, preguntado al backend. Antes esta pantalla
   * decía siempre «modo simulación con PAC MOCK», aunque la empresa estuviera
   * timbrando de verdad. El dato no es global: depende del PAC configurado Y
   * de companies.timbrado_ambiente, así que lo contesta el servidor. */
  const { data: pacInfo } = useQuery({
    queryKey: ['pac-ambiente'],
    queryFn: () => api.getPACProviders(),
    staleTime: 5 * 60 * 1000,
  });
  const timbradoReal = pacInfo?.data?.timbrado_real === true;
  const ambientePac: string = pacInfo?.data?.ambiente || '';

  // Precarga en modo edición: trae la factura y llena cliente, líneas y campos
  // fiscales. Solo se dispara una vez cuando ya cargaron productos + catálogos
  // (así los presets y unidades quedan resueltos).
  const { data: editingInvoiceResp } = useQuery({
    queryKey: ['invoice', editingInvoiceId],
    queryFn: () => api.getInvoice(editingInvoiceId!),
    enabled: isEditing,
  });
  // Origen para clonar (independiente del de edición; se puede clonar una timbrada).
  const { data: cloneSourceResp } = useQuery({
    queryKey: ['invoice-clonar', clonarId],
    queryFn: () => api.getInvoice(clonarId!),
    enabled: isCloning,
  });
  const [hydratedEditing, setHydratedEditing] = useState(false);
  const [hydratedClone, setHydratedClone] = useState(false);
  /* Al CARGAR una factura para editar, el cliente se fija desde lo guardado y eso
   * dispara el efecto de «adoptar el preset del cliente» (abajo), que pisaría los
   * impuestos ORIGINALES de la factura (p. ej. un IVA 16% simple se volvería
   * honorarios con retenciones). Esta bandera omite ESA primera adopción; si el
   * usuario cambia el cliente a mano después, sí se vuelve a aplicar. */
  const omitirAdopcionPreset = useRef(false);
  /* Cliente ORIGINAL de la factura que se edita. Mientras el cliente siga siendo
   * éste, NUNCA se adopta el preset (aunque el objeto `customer` se recargue o su
   * régimen llegue tarde): así no se pierden los impuestos guardados. Sólo al CAMBIAR
   * a otro cliente a mano se vuelve a aplicar. (El de un solo disparo era frágil.) */
  const clienteOriginalRef = useRef<string>('');
  useEffect(() => {
    if (!isEditing || hydratedEditing) return;
    const inv = (editingInvoiceResp as any)?.data;
    if (!inv) return;
    if (inv.status !== 'DRAFT' || inv.is_stamped) {
      alert('Esta factura ya fue timbrada, no se puede editar.');
      navigate('/invoices', { replace: true });
      return;
    }
    omitirAdopcionPreset.current = true;   // no re-pisar los impuestos guardados al cargar
    clienteOriginalRef.current = inv.customer_id || '';   // mientras siga este cliente, no adoptar
    setCustomerId(inv.customer_id || '');
    setPaymentForm(inv.payment_form || '99');
    setPaymentMethod(inv.payment_method || 'PPD');
    setCfdiUse(inv.cfdi_use || 'G03');
    setNotes(inv.notes || '');
    setEmisorRegimen(inv.emisor_regimen || '');
    if (inv.global_periodicidad) setGlobalPeriodicidad(inv.global_periodicidad);
    if (inv.global_meses) setGlobalMeses(inv.global_meses);
    if (inv.global_anio) setGlobalAnio(Number(inv.global_anio));
    const items = Array.isArray(inv.items) ? inv.items : [];
    if (items.length > 0) {
      setLines(
        items.map((it: any) => ({
          uid: Math.random(),
          productId: it.product_id,
          sku: it.sku || '',
          claveSat: it.clave_sat || '',
          unitCode: it.unit_code || '',
          unitLabel: it.unit_code || '',
          description: it.description || '',
          cantidad: Number(it.quantity) || 0,
          precioUnit: Number(it.unit_price) || 0,
          taxPresetId: it.tax_preset_id || 'iva16',
          descPct: Number(it.discount_pct) || 0,
          descNivel: it.discount_nivel == null ? null : Number(it.discount_nivel),
          cuentaPredial: it.cuenta_predial || '',
        }))
      );
    }
    setHydratedEditing(true);
  }, [isEditing, editingInvoiceResp, hydratedEditing, navigate]);

  // Precarga al CLONAR: copia cliente, impuestos, líneas y moneda de la factura
  // origen, pero NO la fecha ni el periodo global ni el folio: la clonada nace como
  // una factura nueva (hoy). Se permite clonar aunque la origen esté timbrada.
  useEffect(() => {
    if (!isCloning || hydratedClone) return;
    const inv = (cloneSourceResp as any)?.data;
    if (!inv) return;
    omitirAdopcionPreset.current = true;   // respetar los impuestos de la origen
    clienteOriginalRef.current = inv.customer_id || '';
    setCustomerId(inv.customer_id || '');
    setPaymentForm(inv.payment_form || '99');
    setPaymentMethod(inv.payment_method || 'PPD');
    setCfdiUse(inv.cfdi_use || 'G03');
    setNotes(inv.notes || '');
    setEmisorRegimen(inv.emisor_regimen || '');
    if (inv.currency) setCurrency(inv.currency);
    const items = Array.isArray(inv.items) ? inv.items : [];
    if (items.length > 0) {
      setLines(
        items.map((it: any) => ({
          uid: Math.random(),
          productId: it.product_id,
          sku: it.sku || '',
          claveSat: it.clave_sat || '',
          unitCode: it.unit_code || '',
          unitLabel: it.unit_code || '',
          description: it.description || '',
          cantidad: Number(it.quantity) || 0,
          precioUnit: Number(it.unit_price) || 0,
          taxPresetId: it.tax_preset_id || 'iva16',
          descPct: Number(it.discount_pct) || 0,
          descNivel: it.discount_nivel == null ? null : Number(it.discount_nivel),
          cuentaPredial: it.cuenta_predial || '',
        }))
      );
    }
    setHydratedClone(true);
  }, [isCloning, cloneSourceResp, hydratedClone]);

  // Aplicar uso CFDI por defecto del cliente cuando se selecciona
  useEffect(() => {
    if (customer?.default_cfdi_use) {
      setCfdiUse(customer.default_cfdi_use);
    }
  }, [customer]);

  // Cambio de cliente: solo re-evalúa las líneas que NO tienen producto seleccionado,
  // o las que tengan productos sin preset propio. Si el producto trae taxPresetId
  // persistido, ese gana siempre (decisión explícita del usuario en el catálogo).
  useEffect(() => {
    // Al cargar una factura para editar, se respeta su impuesto guardado: se omite
    // esta adopción UNA vez (la que dispara la hidratación). Un cambio de cliente
    // hecho a mano por el usuario después sí la aplica.
    if (omitirAdopcionPreset.current) { omitirAdopcionPreset.current = false; return; }
    // Mientras se edita y el cliente siga siendo el ORIGINAL de la factura, NO se
    // adopta (robusto ante recargas del cliente / régimen que llega tarde). Sólo se
    // adopta al cambiar a OTRO cliente a mano.
    if (clienteOriginalRef.current && customer?.id === clienteOriginalRef.current) return;
    const fromCust = inferPresetFromCustomer(customer);
    if (!fromCust) return;
    setLines((prev) =>
      prev.map((l) => {
        // Líneas vacías o con preset genérico iva16/iva8 → adoptan el del cliente.
        // Líneas con producto y preset específico → no se tocan.
        if (l.taxPresetId === 'iva16' || l.taxPresetId === 'iva8' || !l.productId) {
          return { ...l, taxPresetId: fromCust };
        }
        return l;
      })
    );
  }, [customer?.id, customer?.fiscal_regime]);

  /* Cálculos en tiempo real.
   *
   * SE REDONDEA RENGLÓN POR RENGLÓN y luego se suma — igual que el backend al
   * guardar y que el XML al timbrar. Sumar primero y redondear al final da un
   * número distinto: con cuatro conceptos al 16% la diferencia llega a dos
   * centavos, la pantalla diría 1,400.00 donde la factura vale 1,400.02 y el
   * timbrado se frena. La regla vive en utils/dinero.ts. */
  const calc = useMemo(() => {
    let subtotal = 0;
    let descuento = 0;
    let ivaTrasladado = 0;
    let ivaRetenido = 0;
    let isrRetenido = 0;
    for (const l of lines) {
      const linea = r2(l.cantidad * l.precioUnit);
      if (linea <= 0) continue;
      subtotal += linea;
      /* El descuento NO baja el importe del concepto —el SAT exige que sea
       * cantidad x precio— sino la BASE sobre la que se calcula el impuesto.
       * Es la misma cuenta que hace el servidor al guardar y el XML al
       * timbrar; si aqui se hiciera de otro modo, la pantalla diria un total
       * y la factura otro. */
      const dto = Math.min(linea, r2(linea * Math.min(100, Math.max(0, l.descPct || 0)) / 100));
      const base = r2(linea - dto);
      descuento += dto;
      const p = TAX_PRESETS.find((x) => x.id === l.taxPresetId)!;
      ivaTrasladado += r2(base * (p.rateIva || 0));
      ivaRetenido   += r2(base * (p.retIva || 0));
      isrRetenido   += r2(base * (p.retIsr || 0));
    }
    const total = r2(subtotal - descuento + ivaTrasladado - ivaRetenido - isrRetenido);
    return { subtotal, descuento, ivaTrasladado, ivaRetenido, isrRetenido, total };
  }, [lines]);

  // Una línea se considera "completa" cuando tiene cantidad > 0
  // y al menos descripción o producto seleccionado.
  const isComplete = (l: InvoiceLine) =>
    l.cantidad > 0 && l.precioUnit > 0 && (!!l.description || !!l.productId);

  const updateLine = (uid: number, patch: Partial<InvoiceLine>) => {
    setLines((prev) => {
      const next = prev.map((l) => (l.uid === uid ? { ...l, ...patch } : l));
      // Si la ÚLTIMA línea de la lista ya está completa y caben más, abrimos otra.
      const last = next[next.length - 1];
      if (last && isComplete(last) && next.length < MAX_LINES) {
        return [...next, emptyLine()];
      }
      return next;
    });
  };

  /** Abierto el cuadro de venta rápida. */
  const [ventaRapida, setVentaRapida] = useState(false);
  const qcVR = useQueryClient();

  /**
   * Mete un producto recién dado de alta en el primer renglón LIBRE.
   *
   * Libre quiere decir sin descripción y sin producto: el renglón vacío que la
   * pantalla deja siempre al final. Si no hubiera ninguno —la factura va llena—
   * se agrega uno, y si ya se llegó al tope no se mete nada en lugar de pisar
   * un renglón capturado.
   */
  const meterProducto = (p: any, cantidad = 1) => {
    if (!p) return;
    const patch: Partial<InvoiceLine> = {
      productId: p.id,
      sku: p.sku,
      claveSat: p.clave_sat,
      unitCode: p.unit_code,
      unitLabel: p.unit_name,
      description: String(p.name || '').toUpperCase(),
      precioUnit: Math.max(0, Number(p.base_price) || 0),
      cantidad: Math.max(1, Number(cantidad) || 1),
      taxPresetId: pickLinePreset(p, customer),
    };
    setLines((prev) => {
      const i = prev.findIndex((l) => !l.description && !l.productId);
      if (i >= 0) {
        const next = prev.map((l, k) => (k === i ? { ...l, ...patch } : l));
        const last = next[next.length - 1];
        if (last && isComplete(last) && next.length < MAX_LINES) return [...next, emptyLine()];
        return next;
      }
      if (prev.length >= MAX_LINES) return prev;
      return [...prev, { ...emptyLine(), ...patch }];
    });
  };

  const removeLine = (uid: number) =>
    setLines((prev) => {
      if (prev.length <= 1) return prev;
      const filtered = prev.filter((l) => l.uid !== uid);
      // Si después de borrar la última línea es completa y no hay vacía al final,
      // dejamos una vacía para seguir capturando.
      const last = filtered[filtered.length - 1];
      if (last && isComplete(last) && filtered.length < MAX_LINES) {
        return [...filtered, emptyLine()];
      }
      return filtered;
    });

  // Estado para el aviso "ya no hay más líneas — cierra esta factura"
  const reachedMax = lines.length >= MAX_LINES && lines.every(isComplete);

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload = {
        customerId,
        cfdiType: 'I' as const,
        paymentForm,
        paymentMethod,
        cfdiUse,
        currency,
        // Factura global: sólo cuando el receptor es el genérico (público en general).
        ...(esGlobal ? { globalPeriodicidad, globalMeses, globalAnio } : {}),
        // No se manda exchangeRate: lo resuelve el servicio central al guardar,
        // así el valor guardado es el mismo que consultó el backend y no el que
        // el navegador tenía en pantalla hace diez minutos.
        notes,
        // Vacío = el régimen principal; el servidor valida que sea de la empresa.
        emisorRegimen,
        // Se envían tanto líneas de catálogo (con productId) como de texto libre
        // (honorarios, servicio único): basta cantidad + precio y producto O
        // descripción. En el texto libre mandamos clave SAT / unidad capturadas
        // a mano; el backend las guarda en invoice_items y el CFDI las usa.
        items: lines
          .filter((l) => l.cantidad > 0 && l.precioUnit > 0 && (l.productId || (l.description || '').trim()))
          .map((l) => ({
            productId: l.productId || undefined,
            quantity: l.cantidad,
            unitPrice: l.precioUnit,
            taxPresetId: l.taxPresetId,
            // Descripción custom para esta línea — el usuario puede haber cambiado
            // el texto respecto al catálogo (ej. clave SAT 01010101 genérica pero
            // descripción específica por factura). El backend la usa en el XML.
            description: (l.description || '').trim() || undefined,
            // Solo relevantes en texto libre; en catálogo el backend prioriza el producto.
            claveSat: (l.claveSat || '').trim() || undefined,
            unitCode: (l.unitCode || '').trim() || undefined,
            // Descuento del renglon: el por ciento manda, el nivel es memoria.
            discountPct: l.descPct > 0 ? l.descPct : 0,
            discountNivel: l.descNivel,
            // Sin guiones ni espacios lo deja el servidor; aquí sólo se recorta.
            cuentaPredial: (l.cuentaPredial || '').trim() || undefined,
          })),
      };
      return isEditing
        ? api.updateInvoice(editingInvoiceId!, payload)
        : api.createInvoice(payload);
    },
    onSuccess: (res: any) => {
      alert(
        isEditing
          ? `Factura actualizada: ${res.data?.serie || 'FAC'}-${res.data?.folio}`
          : `Factura creada: ${res.data?.serie || 'FAC'}-${res.data?.folio}`
      );
      navigate('/invoices');
    },
    onError: (e: any) => setError(e.response?.data?.message || e.message),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!customerId) { setError('Selecciona un cliente'); return; }
    // Una línea sirve si tiene cantidad y precio, y producto del catálogo O una
    // descripción (texto libre: honorarios, servicio único, etc.).
    const hasLines = lines.some(
      (l) => l.cantidad > 0 && l.precioUnit > 0 && (l.productId || (l.description || '').trim())
    );
    if (!hasLines) { setError('Captura al menos una línea con cantidad, precio y producto o descripción'); return; }
    saveMutation.mutate();
  };

  return (
    <form onSubmit={submit} className="space-y-5 pb-12">
      {/* Header */}
      <div className="flex items-center gap-3">
        <button type="button" onClick={() => navigate('/invoices')}
          className="p-2 rounded-lg hover:bg-gray-200">
          <ArrowLeft size={20} />
        </button>
        <div>
          <h1 className="text-3xl font-bold text-gray-900">
            {isEditing ? 'Editar Factura' : isCloning ? 'Nueva Factura (clonada)' : 'Nueva Factura'}
          </h1>
          <p className="text-sm text-gray-600">
            {isEditing
              ? 'Comprobante en DRAFT — se puede modificar antes de timbrar'
              : isCloning
                ? 'Copia de otra factura — folio y fecha nuevos; ajusta lo que necesites antes de guardar'
                : 'Comprobante de Ingreso'}
          </p>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg text-sm">
          {error}
        </div>
      )}

      {/* Emisor + Receptor */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Emisor */}
        <div className="bg-white rounded-lg shadow border border-gray-200 p-5">
          <div className="flex items-center gap-2 text-xs uppercase tracking-wide text-gray-500 mb-2">
            <Building2 size={14} /> Emisor
          </div>
          {company?.data ? (
            <div className="space-y-0.5">
              <p className="font-semibold text-gray-900 uppercase">{company.data.business_name}</p>
              <p className="text-sm text-gray-600">RFC: <span className="font-mono">{company.data.rfc}</span></p>
              {(company.data.regimenes_adicionales || []).length > 0 ? (
                <label className="flex items-center gap-2 text-sm text-gray-600">
                  Régimen:
                  <select
                    value={emisorRegimen || company.data.fiscal_regime}
                    onChange={(e) => setEmisorRegimen(e.target.value === company.data.fiscal_regime ? '' : e.target.value)}
                    title="Con qué régimen se emite esta factura (Emisor/RegimenFiscal). La renta de inmuebles va con 606 si ése es tu régimen de arrendamiento."
                    className="px-2 py-0.5 border border-gray-300 rounded font-mono text-sm"
                  >
                    {[company.data.fiscal_regime, ...company.data.regimenes_adicionales].map((k: string) => (
                      <option key={k} value={k}>{k}{k === company.data.fiscal_regime ? ' (principal)' : ''}</option>
                    ))}
                  </select>
                </label>
              ) : (
                <p className="text-sm text-gray-600">Régimen: <span className="font-mono">{company.data.fiscal_regime}</span></p>
              )}
              <p className="text-sm text-gray-600">CP: <span className="font-mono">{company.data.postal_code || '—'}</span></p>
            </div>
          ) : (
            <p className="text-sm text-gray-500">Cargando…</p>
          )}
        </div>

        {/* Receptor */}
        <div className="bg-white rounded-lg shadow border border-gray-200 p-5">
          <div className="flex items-center gap-2 text-xs uppercase tracking-wide text-gray-500 mb-2">
            <User size={14} /> Receptor
          </div>
          {/* Buscador: con 400 clientes, bajar la lista con el ratón era el cuello
              de botella de la captura. Se teclean tres letras —del nombre o del
              RFC— y se elige con Enter. */}
          <div className="mb-2">
            <ComboCliente items={clientes} value={customerId} onChange={setCustomerId} />
          </div>
          {customer && (
            <div className="space-y-0.5">
              <p className="font-semibold text-gray-900 uppercase">{customer.business_name}</p>
              <p className="text-sm text-gray-600">RFC: <span className="font-mono">{customer.rfc}</span></p>
              <p className="text-sm text-gray-600">Régimen: <span className="font-mono">{customer.fiscal_regime || '—'}</span></p>
              <p className="text-sm text-gray-600">CP: <span className="font-mono">{customer.postal_code || '—'}</span></p>
            </div>
          )}

          {esGlobal && (
            <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3">
              <p className="text-xs font-semibold text-amber-800 mb-2">
                Factura global — periodo (obligatorio para público en general)
              </p>
              <div className="grid grid-cols-3 gap-2">
                <label className="block">
                  <span className="text-[11px] uppercase tracking-wide text-amber-700">Periodicidad</span>
                  <select
                    value={globalPeriodicidad}
                    onChange={(e) => {
                      const v = e.target.value;
                      setGlobalPeriodicidad(v);
                      // El c_Meses cambia de rango según la periodicidad: coerción
                      // al valor válido más cercano para no mandar un mes fuera de rango.
                      if (v === '05' && Number(globalMeses) < 13) setGlobalMeses('13');
                      if (v !== '05' && Number(globalMeses) > 12) {
                        setGlobalMeses(String(new Date().getMonth() + 1).padStart(2, '0'));
                      }
                    }}
                    className="input mt-1"
                  >
                    <option value="01">01 — Diario</option>
                    <option value="02">02 — Semanal</option>
                    <option value="03">03 — Quincenal</option>
                    <option value="04">04 — Mensual</option>
                    <option value="05">05 — Bimestral</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-[11px] uppercase tracking-wide text-amber-700">
                    {globalPeriodicidad === '05' ? 'Bimestre' : 'Mes'}
                  </span>
                  <select value={globalMeses} onChange={(e) => setGlobalMeses(e.target.value)} className="input mt-1">
                    {(globalPeriodicidad === '05' ? BIMESTRES_SAT : MESES_SAT).map((m) => (
                      <option key={m.k} value={m.k}>{m.k} — {m.n}</option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="text-[11px] uppercase tracking-wide text-amber-700">Año</span>
                  <input
                    type="number"
                    value={globalAnio}
                    min={2021}
                    max={new Date().getFullYear()}
                    onChange={(e) => setGlobalAnio(Number(e.target.value))}
                    className="input mt-1"
                  />
                </label>
              </div>
              <p className="text-[11px] text-amber-700 mt-2">
                Ampara las ventas sin requerimiento de factura del periodo. El SAT lo exige
                cuando el receptor es «PÚBLICO EN GENERAL» (XAXX010101000) y el comprobante es de ingreso.
                Se emite dentro de las <b>24 horas</b> siguientes al cierre del periodo y separa el IVA y el IEPS
                (RMF 2027, regla 2.7.1.21).
              </p>
              {(globalPeriodicidad === '03' || globalPeriodicidad === '05') && (
                <p className="text-[11px] text-red-700 mt-1">
                  Ojo: la regla 2.7.1.21 de la RMF 2027 permite la factura global <b>diaria, semanal o mensual</b>.
                  {globalPeriodicidad === '05'
                    ? ' La bimestral es sólo para quien sigue en el RIF; en RESICO persona física va mensual.'
                    : ' La quincenal está en el catálogo del SAT, pero la regla no la menciona: confírmala con tu contador.'}
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Configuración CFDI */}
      <div className="bg-white rounded-lg shadow border border-gray-200 p-5 grid grid-cols-1 md:grid-cols-4 gap-3">
        <label className="block">
          <span className="text-xs uppercase tracking-wide text-gray-500">Uso CFDI</span>
          <select value={cfdiUse} onChange={(e) => setCfdiUse(e.target.value)} className="input mt-1">
            {(usosCFDI?.data?.entries || []).map((u: any) => (
              <option key={u.catalog_key} value={u.catalog_key}>{u.catalog_key} — {u.description}</option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="text-xs uppercase tracking-wide text-gray-500">Forma de Pago</span>
          <select value={paymentForm} onChange={(e) => setPaymentForm(e.target.value)} className="input mt-1">
            <option value="01">01 — Efectivo</option>
            <option value="02">02 — Cheque nominativo</option>
            <option value="03">03 — Transferencia</option>
            <option value="04">04 — Tarjeta de crédito</option>
            <option value="28">28 — Tarjeta de débito</option>
            <option value="99">99 — Por definir</option>
          </select>
        </label>
        <label className="block">
          <span className="text-xs uppercase tracking-wide text-gray-500">Método</span>
          <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)} className="input mt-1">
            <option value="PUE">PUE — Una sola exhibición</option>
            <option value="PPD">PPD — Parcialidades o diferido</option>
          </select>
        </label>
        <label className="block">
          <span className="text-xs uppercase tracking-wide text-gray-500">Moneda</span>
          <select value={currency} onChange={(e) => setCurrency(e.target.value)} className="input mt-1">
            <option value="MXN">MXN — Peso mexicano</option>
            <option value="USD">USD — Dólar americano</option>
            <option value="EUR">EUR — Euro</option>
            <option value="GBP">GBP — Libra esterlina</option>
          </select>
          {currency !== 'MXN' && (
            <span className="mt-1 block text-[11px]">
              {tcCargando ? (
                <span className="text-gray-400">Consultando tipo de cambio…</span>
              ) : tc ? (
                <span className={tc.vigente ? 'text-emerald-700' : 'text-amber-700'}>
                  T.C. <b>{tc.valor}</b>{' '}
                  {tc.vigente
                    ? `(${tc.fuente === 'MANUAL' ? 'captura manual' : 'DOF'} de hoy)`
                    : `del ${aTextoMx(tc.fecha)} — no hay uno más reciente`}
                </span>
              ) : (
                <span className="text-red-600">
                  Sin tipo de cambio para {currency}. Captúralo en Tipos de cambio antes de timbrar.
                </span>
              )}
            </span>
          )}
        </label>
        <label className="block">
          <span className="text-xs uppercase tracking-wide text-gray-500">Notas</span>
          <input value={notes} onChange={(e) => setNotes(e.target.value)} className="input mt-1" placeholder="(opcional)" />
        </label>
      </div>

      {/* Líneas */}
      <div className="bg-white rounded-lg shadow border border-gray-200">
        <div className="flex items-center justify-between px-5 py-3 border-b border-gray-200">
          <h3 className="font-semibold text-gray-900">Conceptos</h3>
          <div className="flex items-center gap-3">
            {/* VENTA RÁPIDA — lo que se va a facturar pero no está en el
              * catálogo. Se captura con su clave del SAT, su costo y su precio,
              * queda dado de alta y cae en el primer renglón libre. La salida
              * de antes era un renglón de texto libre: se facturaba, sí, pero
              * el artículo no quedaba en ninguna parte y su costo se perdía. */}
            <button type="button" onClick={() => setVentaRapida(true)}
              title="Dar de alta y facturar algo que no está en el catálogo"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-100 text-amber-800 text-xs font-semibold border border-amber-200 hover:bg-amber-200">
              <Zap size={13} /> Venta rápida
            </button>
            <span className="text-xs text-gray-500">
              Línea {lines.length} de {MAX_LINES} — la siguiente aparece al completar la actual
            </span>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                <th className="w-10 px-2 py-2 text-center text-xs text-gray-500">#</th>
                <th className="px-2 py-2 text-right text-xs text-gray-500">Cantidad</th>
                <th className="px-2 py-2 text-left text-xs text-gray-500" style={{ minWidth: 320 }}>Producto / Descripción</th>
                <th className="px-2 py-2 text-left text-xs text-gray-500">Clave SAT</th>
                <th className="px-2 py-2 text-left text-xs text-gray-500">Unidad</th>
                <th className="px-2 py-2 text-right text-xs text-gray-500">Precio Unit.</th>
                <th className="px-2 py-2 text-left text-xs text-gray-500" style={{ minWidth: 160 }}>Impuesto</th>
                <th className="px-2 py-2 text-left text-xs text-gray-500" style={{ minWidth: 130 }}>
                  Descuento <span className="normal-case font-normal text-gray-400">(doble clic)</span>
                </th>
                <th className="px-2 py-2 text-right text-xs text-gray-500">Subtotal</th>
                <th className="w-10 px-2 py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {lines.map((l, idx) => (
                <LineRow
                  key={l.uid}
                  index={idx + 1}
                  line={l}
                  customer={customer}
                  nivelesCasa={nivelesCasa}
                  regimenEmisor={emisorRegimen || company?.data?.fiscal_regime || ''}
                  onChange={(patch) => updateLine(l.uid, patch)}
                  onRemove={() => removeLine(l.uid)}
                />
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {reachedMax && (
        <div className="bg-amber-50 border border-amber-300 rounded-lg p-4 flex items-start gap-3">
          <div className="text-amber-600 text-2xl leading-none">⚠️</div>
          <div className="flex-1">
            <p className="font-semibold text-amber-900">Llegaste al máximo de {MAX_LINES} líneas</p>
            <p className="text-sm text-amber-800">
              Esta factura ya tiene todos los renglones permitidos. Por favor cierra esta factura
              dándole <span className="font-semibold">"Crear factura"</span> y, si necesitas más
              productos para este cliente, crea otra factura adicional.
            </p>
          </div>
        </div>
      )}

      {/* Totales — abajo a la izquierda */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white rounded-lg shadow border border-gray-200 p-5">
          <h3 className="text-xs uppercase tracking-wide text-gray-500 mb-3">Totales</h3>
          <Row label="Subtotal" value={calc.subtotal} />
          {calc.descuento > 0 && (
            <Row label="Descuento" value={calc.descuento} sign="−" color="text-amber-600" />
          )}
          <Row label="IVA trasladado" value={calc.ivaTrasladado} sign="+" />
          {calc.ivaRetenido > 0 && (
            <Row label="IVA retenido" value={calc.ivaRetenido} sign="−" color="text-red-600" />
          )}
          {calc.isrRetenido > 0 && (
            <Row label="ISR retenido" value={calc.isrRetenido} sign="−" color="text-red-600" />
          )}
          <div className="border-t border-gray-200 mt-2 pt-2">
            <div className="flex items-center justify-between">
              <span className="text-base font-bold text-gray-900">TOTAL</span>
              <span className="text-2xl font-bold text-gray-900">$ {fmtMoney(calc.total)}</span>
            </div>
            <p className="text-xs text-gray-500 mt-1">MXN</p>
          </div>
        </div>

        {/* Acciones a la derecha */}
        <div className="bg-white rounded-lg shadow border border-gray-200 p-5 flex flex-col justify-end gap-3">
          <button type="button" onClick={() => navigate('/invoices')}
            className="w-full px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50">
            Cancelar
          </button>
          <button type="submit" disabled={saveMutation.isPending}
            className="w-full flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white px-4 py-2 rounded-lg shadow">
            <Save size={18} />
            {saveMutation.isPending
              ? 'Guardando…'
              : isEditing ? 'Guardar cambios' : 'Crear factura (borrador)'}
          </button>
          {/* El aviso dice lo que de verdad pasa. Si la empresa está en PRUEBAS hay
            * que verlo: un timbre de pruebas NO existe ante el SAT, y nada más en
            * la pantalla lo delata. */}
          {timbradoReal ? (
            <p className="text-xs text-gray-500">
              Se guardará en estado <b>DRAFT</b>. Después la timbras ante el SAT.
            </p>
          ) : ambientePac ? (
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1">
              Se guardará en estado <b>DRAFT</b>. Timbrado en <b>PRUEBAS</b>: el timbre
              no tiene validez fiscal.
            </p>
          ) : (
            <p className="text-xs text-gray-500">
              Se guardará en estado <b>DRAFT</b>. Después puedes timbrarla.
            </p>
          )}
        </div>
      </div>

      {ventaRapida && (
        <VentaRapidaModal
          desde="factura"
          onCerrar={() => setVentaRapida(false)}
          onListo={({ producto, cantidad }) => {
            meterProducto(producto, cantidad);
            /* El catálogo en memoria no trae al recién nacido: se refresca para
             * que se pueda volver a elegir en otro renglón sin recargar. */
            qcVR.invalidateQueries({ queryKey: ['catalogo-productos'] });
          }}
        />
      )}
    </form>
  );
}

/* ─────────────── fila de línea ─────────────── */

function LineRow({
  index,
  line,
  customer,
  nivelesCasa,
  regimenEmisor,
  onChange,
  onRemove,
}: {
  index: number;
  line: InvoiceLine;
  customer?: any;
  nivelesCasa: Array<{ n: number; nombre: string; pct: number; activo: boolean }>;
  regimenEmisor: string;
  onChange: (p: Partial<InvoiceLine>) => void;
  onRemove: () => void;
}) {
  const [showPicker, setShowPicker] = useState(false);
  /* La cuenta predial se ofrece de entrada a quien factura con régimen de
   * arrendamiento (606) o RESICO (626, que incluye las rentas de la persona
   * física, LISR 113-E y 113-J); también si el renglón ya trae una o la clave
   * SAT es de la familia 8013 (arrendamiento de inmuebles). A los demás —una
   * persona moral que renta un local, por ejemplo— les queda «+ Cuenta predial». */
  const [verPredial, setVerPredial] = useState(false);
  const muestraPredial = verPredial || !!line.cuentaPredial
    || /^8013/.test(line.claveSat || '') || regimenEmisor === '606' || regimenEmisor === '626';
  const qcPredial = useQueryClient();
  const { data: prediales } = useQuery({
    queryKey: ['cuentas-prediales'],
    queryFn: () => api.getCuentasPrediales(),
    enabled: muestraPredial,
    staleTime: 60_000,
  });
  const subtotal = (line.cantidad || 0) * (line.precioUnit || 0);
  /* Doble clic en la celda del descuento: en vez del combo sale una caja para
   * teclear el por ciento que sea. Hay descuentos negociados que no caen en
   * ninguno de los cinco escalones, y obligar a dar de alta un nivel para una
   * factura suelta seria peor. Al escribirlo a mano el nivel se suelta. */
  const [dtoLibre, setDtoLibre] = useState(false);
  const [dtoBuf, setDtoBuf] = useState('');
  const customerForLines = customer;
  /* Una sola peticion para toda la tabla: react-query comparte la respuesta
   * entre los renglones (misma clave) y con las demas pantallas. */
  const productosCat = useProductos();

  /* ── Inputs numéricos con buffer de texto local ──
   * Si bindeáramos el value al fmtQty del número, cada keystroke re-formatea
   * (1 → "1.000") y el usuario no puede seguir escribiendo dígitos enteros.
   * Buffer = lo que el usuario teclea; sincronizamos al state numérico al blur.
   */
  const [cantBuf, setCantBuf] = useState<string>(() =>
    line.cantidad === 0 ? '' : String(line.cantidad)
  );
  const [precioBuf, setPrecioBuf] = useState<string>(() =>
    line.precioUnit === 0 ? '' : String(line.precioUnit)
  );
  // Si la línea fue cargada desde el picker de productos (cambia desde fuera), sincroniza
  useEffect(() => { setCantBuf(line.cantidad === 0 ? '' : String(line.cantidad)); }, [line.productId]);
  useEffect(() => { setPrecioBuf(line.precioUnit === 0 ? '' : String(line.precioUnit)); }, [line.productId]);

  return (
    <tr className="hover:bg-gray-50">
      <td className="px-2 py-2 text-center text-gray-400 text-xs">{index}</td>

      <td className="px-2 py-2 align-top pt-3">
        <input
          type="text"
          value={cantBuf}
          // Permitimos: dígitos, una coma o punto (decimales). Al escribir NO formateamos.
          onChange={(e) => {
            // sanitiza pero conserva lo tipeado (sin reescribir con miles)
            const raw = e.target.value.replace(/[^\d.,-]/g, '').replace(',', '.');
            setCantBuf(raw);
            const v = parseNum(raw);
            const max = 999999.999;
            onChange({ cantidad: v < 0 ? 0 : (v > max ? max : v) });
          }}
          // Al perder foco, mostramos el número formateado bonito (con miles + 3 dec.)
          onBlur={() => {
            if (line.cantidad > 0) setCantBuf(fmtQty(line.cantidad));
            else setCantBuf('');
          }}
          onFocus={(e) => {
            // En foco mostramos crudo para editar cómodamente sin separadores
            if (line.cantidad > 0) setCantBuf(String(line.cantidad));
            e.target.select();
          }}
          placeholder="0.000"
          className="w-32 px-2 py-1 border border-gray-300 rounded text-right"
          inputMode="decimal"
        />
      </td>

      <td className="px-2 py-2">
        {/* Se teclea y el catálogo filtra (nombre, SKU, clave SAT o código de
            barras); elegir llena clave, unidad y precio. Sigue admitiendo texto
            libre: no todo lo que se factura es una pieza dada de alta. La lupa
            queda para quien prefiera la lista completa. */}
        <div className="flex items-center gap-2">
          <ComboProducto
            items={productosCat}
            modo="descripcion"
            mayusculas
            value={line.description}
            onChange={(t) => onChange({ description: t })}
            onElegir={(p) => onChange({
              productId: p.id,
              sku: p.sku,
              claveSat: p.clave_sat,
              unitCode: p.unit_code,
              unitLabel: p.unit_name,
              description: (p.name || '').toUpperCase(),
              precioUnit: Math.max(0, Number(p.base_price) || line.precioUnit),
              cantidad: line.cantidad || 1,
              taxPresetId: pickLinePreset(p, customerForLines),
            })}
            className="flex-1"
            inputClassName="uppercase"
          />
          <button type="button" onClick={() => setShowPicker(true)}
            className="p-1.5 bg-blue-50 text-blue-600 rounded hover:bg-blue-100" title="Buscar producto">
            <Search size={14} />
          </button>
        </div>
        {showPicker && (
          <ProductPickerModal
            onSelect={(p) => {
              onChange({
                productId: p.id,
                sku: p.sku,
                claveSat: p.clave_sat,
                unitCode: p.unit_code,
                unitLabel: p.unit_name,
                description: (p.name || '').toUpperCase(),
                precioUnit: Math.max(0, Number(p.base_price) || line.precioUnit),
                cantidad: line.cantidad || 1,
                taxPresetId: pickLinePreset(p, customerForLines),
              });
              setShowPicker(false);
            }}
            onClose={() => setShowPicker(false)}
          />
        )}
        {muestraPredial ? (
          <ComboCuentaPredial
            opciones={prediales?.data || []}
            valor={line.cuentaPredial}
            onChange={(numero) => onChange({ cuentaPredial: numero })}
            onAgregar={async (numero, descripcion) => {
              const r = await api.guardarCuentaPredial({ numero, descripcion });
              await qcPredial.invalidateQueries({ queryKey: ['cuentas-prediales'] });
              return r.data?.numero || numero;
            }}
          />
        ) : (
          <button type="button" onClick={() => setVerPredial(true)}
            className="mt-1 text-[11px] text-blue-600 hover:underline"
            title="Para renta de casa o local: el número de cuenta predial del inmueble va en la factura">
            + Cuenta predial
          </button>
        )}
      </td>

      <td className="px-2 py-2">
        <input
          type="text"
          value={line.claveSat}
          onChange={(e) => onChange({ claveSat: e.target.value })}
          placeholder="00000000"
          className="w-24 px-2 py-1 border border-gray-300 rounded font-mono text-xs"
        />
      </td>

      <td className="px-2 py-2">
        <input
          type="text"
          value={line.unitCode}
          onChange={(e) => onChange({ unitCode: e.target.value.toUpperCase() })}
          placeholder="H87"
          className="w-16 px-2 py-1 border border-gray-300 rounded font-mono text-xs uppercase"
          title={line.unitLabel}
        />
      </td>

      <td className="px-2 py-2">
        <input
          type="text"
          value={precioBuf}
          onChange={(e) => {
            const raw = e.target.value.replace(/[^\d.,-]/g, '').replace(',', '.');
            setPrecioBuf(raw);
            const v = parseNum(raw);
            onChange({ precioUnit: v < 0 ? 0 : v });
          }}
          onBlur={() => setPrecioBuf(line.precioUnit > 0 ? fmtPrecio(line.precioUnit) : '')}
          onFocus={(e) => {
            if (line.precioUnit > 0) setPrecioBuf(String(line.precioUnit));
            e.target.select();
          }}
          placeholder="0.000000"
          title="Hasta 6 decimales; el total cierra a 2 al timbrar."
          className="w-28 px-2 py-1 border border-gray-300 rounded text-right"
          inputMode="decimal"
        />
      </td>

      <td className="px-2 py-2">
        <select
          value={line.taxPresetId}
          onChange={(e) => onChange({ taxPresetId: e.target.value })}
          className="w-full px-2 py-1 border border-gray-300 rounded text-xs"
          title={TAX_PRESETS.find((p) => p.id === line.taxPresetId)?.long}
        >
          {TAX_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>{p.short}</option>
          ))}
        </select>
      </td>

      <td className="px-2 py-2"
        onDoubleClick={() => { setDtoBuf(line.descPct ? String(line.descPct) : ''); setDtoLibre(true); }}
        title="Doble clic para teclear un por ciento que no esté en los niveles">
        {dtoLibre ? (
          <div className="flex items-center gap-1">
            <input
              /* Enfocar NO basta: hay que dejar el texto seleccionado para que
               * lo primero que se teclee REEMPLACE el por ciento anterior. Sin
               * esto, sobre un 10 % se teclea 12.5 y queda 1012.5. */
              ref={(el) => { if (el && document.activeElement !== el) { el.focus(); el.select(); } }}
              type="text"
              value={dtoBuf}
              onChange={(e) => {
                const raw = e.target.value.replace(/[^\d.,]/g, '').replace(',', '.');
                setDtoBuf(raw);
                const v = parseNum(raw);
                onChange({ descPct: v < 0 ? 0 : (v > 100 ? 100 : v), descNivel: null });
              }}
              onBlur={() => setDtoLibre(false)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); setDtoLibre(false); } }}
              placeholder="0.00"
              className="w-16 px-2 py-1 border border-amber-400 rounded text-right text-xs"
              inputMode="decimal"
            />
            <span className="text-xs text-gray-500">%</span>
          </div>
        ) : (
          <select
            value={line.descNivel != null ? `N${line.descNivel}` : (line.descPct > 0 ? 'libre' : '0')}
            onChange={(e) => {
              const v = e.target.value;
              if (v === '0') { onChange({ descPct: 0, descNivel: null }); return; }
              if (v === 'libre') { setDtoBuf(line.descPct ? String(line.descPct) : ''); setDtoLibre(true); return; }
              const n = Number(v.slice(1));
              const nivel = nivelesCasa.find((x) => x.n === n);
              onChange({ descPct: Number(nivel?.pct) || 0, descNivel: n });
            }}
            className={`w-full px-2 py-1 border rounded text-xs ${
              line.descPct > 0 ? 'border-amber-400 bg-amber-50 text-amber-900 font-semibold' : 'border-gray-300'}`}
            title={line.descPct > 0 ? `Descuento de $ ${fmtMoney(subtotal * line.descPct / 100)}` : 'Sin descuento'}
          >
            <option value="0">Sin descuento</option>
            {nivelesCasa.map((x) => (
              <option key={x.n} value={`N${x.n}`}>N{x.n} · {x.nombre} — {x.pct}%</option>
            ))}
            {/* Siempre hay UNA opción «libre». Cuando el por ciento se escribió a
                mano, esa opción es la que está elegida y dice cuánto es. */}
            <option value="libre">
              {line.descNivel == null && line.descPct > 0
                ? `A mano — ${line.descPct}%`
                : 'Otro por ciento…'}
            </option>
          </select>
        )}
      </td>

      <td className="px-2 py-2 text-right font-semibold text-gray-900">
        $ {fmtMoney(subtotal)}
        {line.descPct > 0 && (
          <div className="text-[10px] font-normal text-amber-600">
            −$ {fmtMoney(subtotal * line.descPct / 100)} ({line.descPct}%)
          </div>
        )}
      </td>

      <td className="px-2 py-2 text-right">
        <button type="button" onClick={onRemove}
          className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded" title="Eliminar línea">
          <Trash2 size={14} />
        </button>
      </td>

    </tr>
  );
}

/* ─────────────── picker de producto en modal centrado ───────────────
 * Antes era un popover absolute:top-full que ocultaba las filas siguientes
 * de la tabla — al buscar con >2 renglones, el usuario no las veía.
 * Ahora es un modal centrado con overlay que deja intacta la tabla.
 */

function ProductPickerModal({
  onSelect,
  onClose,
}: {
  onSelect: (p: any) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const { data, isLoading } = useQuery({
    queryKey: ['products-all'],
    queryFn: () => api.getProducts(1, 200),
    staleTime: 1000 * 30,
  });
  const all = (data?.data?.products || []) as any[];
  const filtered = q
    ? all.filter((p) =>
        `${p.sku} ${p.name} ${p.clave_sat}`.toLowerCase().includes(q.toLowerCase())
      )
    : all;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 bg-black/40 z-50 flex items-start justify-center p-6 pt-24"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-xl shadow-2xl w-full max-w-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3 border-b border-gray-200">
          <div className="flex items-center gap-2">
            <Search size={16} className="text-blue-600" />
            <span className="text-sm font-semibold text-gray-900">Buscar producto en catálogo</span>
          </div>
          <button type="button" onClick={onClose} className="text-gray-500 hover:text-gray-900">
            <X size={18} />
          </button>
        </div>
        <div className="p-5">
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Busca por SKU, nombre o clave SAT…"
            className="input mb-3"
          />
          <div className="max-h-[420px] overflow-y-auto rounded-lg border border-gray-200 divide-y divide-gray-100">
            {isLoading && <p className="text-sm text-gray-500 p-4">Cargando catálogo…</p>}
            {!isLoading && filtered.length === 0 && (
              <p className="text-sm text-gray-500 p-4">Sin coincidencias.</p>
            )}
            {filtered.slice(0, 50).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelect(p)}
                className="w-full text-left px-4 py-3 hover:bg-blue-50 flex items-center justify-between gap-3 transition-colors"
              >
                <div className="flex-1 min-w-0">
                  <p className="font-mono text-[11px] text-gray-500 mb-0.5">
                    {p.sku} · SAT {p.clave_sat} · {p.unit_code}
                  </p>
                  <p className="text-sm font-medium text-gray-900 uppercase truncate">{p.name}</p>
                </div>
                <span className="text-sm font-semibold text-gray-900 whitespace-nowrap">
                  $ {fmtMoney(Number(p.base_price) || 0)}
                </span>
              </button>
            ))}
          </div>
          <p className="text-[11px] text-gray-400 mt-2">Presiona <kbd className="px-1.5 py-0.5 border border-gray-300 rounded text-[10px]">Esc</kbd> para cerrar</p>
        </div>
      </div>
    </div>
  );
}

/* ─────────────── helpers UI ─────────────── */

function Row({
  label,
  value,
  sign = '',
  color = 'text-gray-900',
}: { label: string; value: number; sign?: string; color?: string }) {
  return (
    <div className="flex items-center justify-between py-1">
      <span className="text-sm text-gray-600">{label}</span>
      <span className={`text-sm font-semibold ${color}`}>{sign}$ {fmtMoney(value)}</span>
    </div>
  );
}
