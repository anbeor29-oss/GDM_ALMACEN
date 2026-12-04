/**
 * Órdenes de Compra — cotización → aprobación → compra → recepción (§3 ALMACEN.MD).
 *
 *  · "Analizar inventario" corre el mismo análisis del cron diario: bajo
 *    mínimo o proyectado a tocarlo en ≤15 días → órdenes AUTO por almacén.
 *  · Recepción parcial o total; al recibir, el sistema PREGUNTA cómo aplicar
 *    el costo (prorratear / revaluar todo / respetar capas).
 */
import { useState } from 'react';
import { confirmar } from '@/utils/avisos';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ClipboardList, Sparkles, CheckCircle2, PackageCheck, XCircle,
  ShoppingCart, Eye, Receipt,
} from 'lucide-react';
import api from '@/services/api';
import { CAP, useCapacidades } from '@/utils/capacidades';
import { usePresencia } from '@/hooks/usePresencia';
import { AvisoDeConcurrencia } from '@/components/AvisoDeConcurrencia';
import { CampoFecha } from '@/components/CampoFecha';
import { fechaMx } from '@/utils/fecha';

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  PENDING:          { label: 'Pendiente',        cls: 'bg-gray-200 text-gray-700' },
  QUOTED:           { label: 'Cotizada',         cls: 'bg-sky-100 text-sky-700' },
  APPROVED:         { label: 'Aprobada',         cls: 'bg-emerald-100 text-emerald-700' },
  PURCHASED:        { label: 'Comprada',         cls: 'bg-violet-100 text-violet-700' },
  RECEIVED_PARTIAL: { label: 'Surtida parcial',  cls: 'bg-amber-100 text-amber-700' },
  RECEIVED:         { label: 'Surtida',          cls: 'bg-emerald-100 text-emerald-700' },
  CANCELLED:        { label: 'Cancelada',        cls: 'bg-rose-100 text-rose-700' },
};

const money = (n: number) =>
  Number(n ?? 0).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
const num = (n: number) => Number(n ?? 0).toLocaleString('es-MX');

export function PurchaseOrdersPage() {
  const qc = useQueryClient();
  /* Capacidades, no rol. El servidor separa CAPTURAR (levantar la orden,
   * asignar proveedor, recibir, facturar) de APROBAR (mover el estado), y así
   * se dibuja: el capturista de compras —que es USER— veía la pantalla sin un
   * solo botón porque la regla pedía ADMIN o MANAGER. */
  const { puede } = useCapacidades();
  const puedeCapturar = puede(CAP.comprasCapturar);
  const puedeAprobar = puede(CAP.comprasAprobar);

  const [statusFilter, setStatusFilter] = useState('');
  /* Las surtidas y canceladas se archivan: la pantalla es la lista de pendientes. */
  const [verCerradas, setVerCerradas] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [banner, setBanner] = useState('');
  const [error, setError] = useState('');

  const q = useQuery({
    queryKey: ['purchase-orders', statusFilter, verCerradas],
    queryFn: () => api.getPurchaseOrders({
      status: statusFilter || undefined,
      includeClosed: verCerradas || undefined,
      limit: 100,
    }),
  });
  const orders: any[] = q.data?.data?.orders || [];

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['purchase-orders'] });
    qc.invalidateQueries({ queryKey: ['inventory-stock'] });
  };

  const handleAnalyze = async () => {
    setAnalyzing(true); setBanner(''); setError('');
    try {
      const r = await api.runReorderCheck();
      const d = r.data;
      if (d.ordersCreated.length > 0) {
        setBanner(
          `Análisis completado: ${d.ordersCreated.length} orden(es) de cotización generadas ` +
          `(${d.candidates} producto(s) candidatos, ${d.skippedWithOpenOrder} ya tenían orden abierta).`
        );
      } else {
        setBanner(
          d.candidates === 0
            ? 'Análisis completado: ningún producto bajo mínimo ni proyectado a faltar en 15 días. 👌'
            : `Análisis completado: los ${d.candidates} candidatos ya tienen orden abierta — sin duplicados.`
        );
      }
      refresh();
    } catch (e: any) {
      setError(e?.response?.data?.message || 'El análisis falló');
    } finally { setAnalyzing(false); }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-4xl font-bold text-gray-900 flex items-center gap-3">
            <ClipboardList className="text-emerald-600" size={36} /> Órdenes de compra
          </h1>
          <p className="text-gray-600 mt-1">
            Cotización → aprobación → compra → recepción · generadas por el análisis diario o manualmente
          </p>
        </div>
        {puedeCapturar && (
          <button onClick={handleAnalyze} disabled={analyzing}
            className="flex items-center gap-2 bg-primary text-white px-4 py-2 rounded-lg hover:bg-blue-600 disabled:opacity-50">
            <Sparkles size={18} /> {analyzing ? 'Analizando…' : 'Analizar inventario'}
          </button>
        )}
      </div>

      {banner && (
        <div className="bg-sky-50 border border-sky-200 text-sky-900 px-4 py-3 rounded-lg text-sm">
          {banner}
        </div>
      )}
      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-700 px-4 py-3 rounded-lg text-sm">
          {error}
        </div>
      )}

      <div className="bg-white rounded-lg shadow border p-4 flex items-center gap-3">
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="input w-auto">
          <option value="">Todos los estados</option>
          {Object.entries(STATUS_BADGE).map(([k, v]) => (
            <option key={k} value={k}>{v.label}</option>
          ))}
        </select>
        {!statusFilter && (
          <label className="flex items-center gap-2 text-sm text-gray-600 cursor-pointer">
            <input type="checkbox" checked={verCerradas}
              onChange={(e) => setVerCerradas(e.target.checked)}
              className="rounded border-gray-300" />
            Ver también las surtidas y canceladas
          </label>
        )}
        <span className="ml-auto text-sm text-gray-500">{orders.length} órdenes</span>
      </div>

      <div className="bg-white rounded-lg shadow overflow-x-auto">
        <table className="w-full">
          <thead className="bg-gray-50 border-b">
            <tr>
              <th className="px-4 py-2 text-left text-xs font-semibold text-gray-600">Folio</th>
              <th className="px-4 py-2 text-left text-xs font-semibold text-gray-600">Origen</th>
              <th className="px-4 py-2 text-left text-xs font-semibold text-gray-600">Almacén</th>
              <th className="px-4 py-2 text-left text-xs font-semibold text-gray-600">Proveedor</th>
              <th className="px-4 py-2 text-center text-xs font-semibold text-gray-600">Items</th>
              <th className="px-4 py-2 text-right text-xs font-semibold text-gray-600">Estimado</th>
              <th className="px-4 py-2 text-center text-xs font-semibold text-gray-600">Avance</th>
              <th className="px-4 py-2 text-center text-xs font-semibold text-gray-600">Estado</th>
              <th className="px-4 py-2 text-center text-xs font-semibold text-gray-600"></th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {q.isLoading && (
              <tr><td colSpan={9} className="px-4 py-6 text-center text-gray-500">Cargando…</td></tr>
            )}
            {!q.isLoading && orders.length === 0 && (
              <tr><td colSpan={9} className="px-4 py-8 text-center text-gray-500 italic">
                Sin órdenes. Usa "Analizar inventario" para generar cotizaciones de lo que
                está bajo mínimo (o llegará al mínimo en 15 días).
              </td></tr>
            )}
            {orders.map((o) => {
              const badge = STATUS_BADGE[o.status] || { label: o.status, cls: 'bg-gray-100 text-gray-600' };
              const pct = Number(o.total_ordered) > 0
                ? Math.round((Number(o.total_received) / Number(o.total_ordered)) * 100) : 0;
              return (
                <tr key={o.id} className="hover:bg-gray-50">
                  <td className="px-4 py-2 font-mono font-semibold">#{o.folio}</td>
                  <td className="px-4 py-2">
                    <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                      o.source === 'AUTO' ? 'bg-indigo-100 text-indigo-700' : 'bg-gray-100 text-gray-600'
                    }`}>
                      {o.source === 'AUTO' ? '🤖 Automática' : 'Manual'}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-sm">
                    <span className="font-mono text-xs bg-sky-50 text-sky-700 px-2 py-0.5 rounded">
                      {o.warehouse_code}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-sm truncate max-w-48">{o.supplier_name || '—'}</td>
                  <td className="px-4 py-2 text-center text-sm">{o.items_count}</td>
                  <td className="px-4 py-2 text-right text-sm font-medium">{money(o.estimated_total)}</td>
                  <td className="px-4 py-2">
                    <div className="flex items-center gap-2">
                      <div className="flex-1 bg-gray-100 rounded-full h-1.5 min-w-16">
                        <div className="h-1.5 bg-emerald-500 rounded-full" style={{ width: `${pct}%` }} />
                      </div>
                      <span className="text-xs text-gray-500 w-8">{pct}%</span>
                    </div>
                  </td>
                  <td className="px-4 py-2 text-center">
                    <span className={`text-xs px-2 py-0.5 rounded-full font-medium whitespace-nowrap ${badge.cls}`}>
                      {badge.label}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-center">
                    <button title="Ver detalle" onClick={() => setDetailId(o.id)}
                      className="p-1.5 text-indigo-600 hover:bg-indigo-50 rounded">
                      <Eye size={16} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {detailId && (
        <OrderDetailModal orderId={detailId}
          puedeCapturar={puedeCapturar} puedeAprobar={puedeAprobar}
          onClose={() => setDetailId(null)}
          onChanged={() => { refresh(); }} />
      )}
    </div>
  );
}

/* ============================ DETALLE + ACCIONES ============================ */

function OrderDetailModal({ orderId, puedeCapturar, puedeAprobar, onClose, onChanged }: {
  orderId: string; puedeCapturar: boolean; puedeAprobar: boolean;
  onClose: () => void; onChanged: () => void;
}) {
  const qc = useQueryClient();
  const [receiving, setReceiving] = useState(false);
  /* Captura de la factura que llegó después de recibir la mercancía. */
  const [capturandoFactura, setCapturandoFactura] = useState(false);
  const [proveedorFactura, setProveedorFactura] = useState('');
  const [receiveQty, setReceiveQty] = useState<Record<string, string>>({});
  const [costing, setCosting] = useState<'' | 'PROMEDIO' | 'ULTIMO' | 'CAPAS'>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');

  /* Datos de la factura del proveedor — con ellos nace la cuenta por pagar.
   * Se captura el SUBTOTAL y la tasa; el total lo calcula el sistema. */
  const [numFactura, setNumFactura] = useState('');
  const [importeFactura, setImporteFactura] = useState('');
  const [tasaIva, setTasaIva] = useState('16');
  const [fechaFactura, setFechaFactura] = useState('');

  /* Dos compradores en la misma orden es el cruce más probable: uno la
   * aprueba mientras el otro recibe mercancía. */
  const { otros, soyElPrimero } = usePresencia('purchase_order', orderId);

  const q = useQuery({
    queryKey: ['purchase-order', orderId],
    queryFn: () => api.getPurchaseOrder(orderId),
  });
  const order = q.data?.data?.order;
  const items: any[] = q.data?.data?.items || [];
  const facturas: any[] = q.data?.data?.facturas || [];

  /* Catálogo de proveedores para el combo: el sugerido por el análisis es sólo
   * una propuesta y cualquiera puede surtir la orden. */
  const supsQ = useQuery({
    queryKey: ['suppliers-combo'],
    queryFn: () => api.listSuppliers({ limit: 500 }),
  });
  const suppliers: any[] = supsQ.data?.data?.suppliers || [];

  /* ── El proveedor cuando NO está en el catálogo ──
   *
   * Quien recibe tiene la factura en la mano y el proveedor puede no estar
   * dado de alta. Mandarlo a capturar un proveedor completo —RFC, régimen,
   * domicilio— es mandarlo a buscar datos que no trae el repartidor, y lo que
   * pasaba entonces es que la mercancía entraba y la deuda no.
   *
   * Con el nombre y los días de crédito alcanza para que la cuenta por pagar
   * exista y tenga vencimiento. Se completa después. */
  const [proveedorNuevo, setProveedorNuevo] = useState(false);
  const [nombreProveedor, setNombreProveedor] = useState('');
  const [diasCredito, setDiasCredito] = useState('');

  const refreshDetail = () => {
    qc.invalidateQueries({ queryKey: ['purchase-order', orderId] });
    onChanged();
  };

  const doStatus = async (status: string) => {
    setBusy(true); setError('');
    try {
      await api.setPurchaseOrderStatus(orderId, status);
      refreshDetail();
    } catch (e: any) {
      setError(e?.response?.data?.message || 'No se pudo cambiar el estado');
    } finally { setBusy(false); }
  };

  const [altaProveedor, setAltaProveedor] = useState(false);

  /* Da de alta el proveedor y lo deja asignado a la orden, en un solo gesto.
   * Separarlo en dos pasos —crear, y luego buscarlo en el combo— es donde se
   * pierde el hilo: se crea, se olvida asignarlo, y la orden sigue sin
   * proveedor. */
  const altaYAsignar = async () => {
    setBusy(true); setError(''); setAviso('');
    try {
      const r = await api.preregistrarProveedor(
        nombreProveedor.trim(),
        diasCredito !== '' ? Number(diasCredito) : undefined
      );
      const nuevo = r.data;
      await api.setPurchaseOrderSupplier(orderId, nuevo.id);
      setAviso(
        nuevo.nuevo
          ? `"${nuevo.business_name}" dado de alta y asignado. Complétalo después con su RFC.`
          : `"${nuevo.business_name}" ya existía — se asignó ése en vez de crear otro.`
      );
      setAltaProveedor(false);
      setNombreProveedor(''); setDiasCredito('');
      await supsQ.refetch();
      refreshDetail();
    } catch (e: any) {
      setError(e?.response?.data?.message || 'No se pudo dar de alta el proveedor');
    } finally { setBusy(false); }
  };

  const cambiarProveedor = async (supplierId: string) => {
    setBusy(true); setError('');
    try {
      await api.setPurchaseOrderSupplier(orderId, supplierId || null);
      refreshDetail();
    } catch (e: any) {
      setError(e?.response?.data?.message || 'No se pudo cambiar el proveedor');
    } finally { setBusy(false); }
  };

  /* Los datos de la factura, armados una vez: los usan la recepción y la
   * captura posterior, y tenerlos duplicados garantizaba que un día uno de los
   * dos dejara de mandar los días de crédito. */
  const datosDeFactura = () => ({
    invoiceNumber: numFactura.trim() || undefined,
    /* El TOTAL es lo que dice el papel. El subtotal se deriva en el servidor:
     * quien tiene la factura en la mano lee el total, no la base. */
    total: importeFactura ? Number(importeFactura) : undefined,
    taxRate: Number(tasaIva),
    invoiceDate: fechaFactura || undefined,
    creditDays: diasCredito !== '' ? Number(diasCredito) : undefined,
    supplierId: !proveedorNuevo && proveedorFactura ? proveedorFactura : undefined,
    supplierName: proveedorNuevo && nombreProveedor.trim() ? nombreProveedor.trim() : undefined,
  });

  const guardarFactura = async () => {
    if (!numFactura.trim()) { setError('Captura el número de la factura'); return; }
    setBusy(true); setError(''); setAviso('');
    try {
      const r = await api.registrarFacturaDeOrden(orderId, {
        ...datosDeFactura(),
        invoiceNumber: numFactura.trim(),
      });
      const d: any = r.data?.deuda;
      setAviso(
        d?.yaExistia
          ? `Esa factura ya estaba registrada por ${money(d.amount)} — no se duplicó la deuda.`
          : d
            ? `Deuda registrada en tesorería: ${money(d.subtotal)} + IVA ${d.taxRate}% = ` +
              `${money(d.amount)}, vence el ${fechaMx(d.dueDate)}` +
              (d.creditDays ? ` (${d.creditDays} días de crédito).` : '.')
            : 'La factura se registró.'
      );
      setCapturandoFactura(false);
      setNumFactura(''); setImporteFactura(''); setTasaIva('16');
      setFechaFactura(''); setProveedorFactura('');
      setProveedorNuevo(false); setNombreProveedor(''); setDiasCredito('');
      refreshDetail();
    } catch (e: any) {
      setError(e?.response?.data?.message || 'No se pudo registrar la factura');
    } finally { setBusy(false); }
  };

  const doReceive = async () => {
    const receipts = items
      .map((it) => ({ itemId: it.id, quantity: Number(receiveQty[it.id] || 0) }))
      .filter((r) => r.quantity > 0);
    if (receipts.length === 0) { setError('Captura al menos una cantidad a recibir'); return; }

    /* Sin folio de factura la mercancía entra pero NADIE le debe nada al
     * proveedor. Es un caso legítimo —la remisión suele llegar antes que la
     * factura— pero tiene que ser una decisión, no un descuido. */
    if (!numFactura.trim() && !await confirmar(
      'No capturaste el número de factura.\n\n' +
      'La mercancía va a entrar al almacén, pero NO se va a generar la deuda ' +
      'en tesorería. Tendrás que capturarla a mano cuando llegue la factura.\n\n' +
      '¿Recibir de todas formas?'
    )) return;

    /* Con factura pero sin a quién deberle, el servidor rechaza. Vale más
     * decirlo aquí, antes de mover existencias, que dejar que reviente a media
     * recepción. */
    if (numFactura.trim() && !order.supplier_id &&
        !proveedorFactura && !nombreProveedor.trim()) {
      setError(
        'Capturaste una factura pero la orden no tiene proveedor. Elígelo de la ' +
        'lista, o marca "no está en la lista" y escribe su nombre.'
      );
      return;
    }

    setBusy(true); setError(''); setAviso('');
    try {
      const r = await api.receivePurchaseOrder(
        orderId, receipts, costing || undefined, datosDeFactura());
      const d: any = r.data || {};
      const partes: string[] = [];
      if (d.deuda) {
        partes.push(
          d.deuda.yaExistia
            ? `Esa factura ya estaba registrada en tesorería por ${money(d.deuda.amount)} — no se duplicó la deuda.`
            : `Deuda registrada en tesorería: ${money(d.deuda.subtotal)} + IVA ` +
              `${d.deuda.taxRate}% = ${money(d.deuda.amount)}, vence el ` +
              `${fechaMx(d.deuda.dueDate)}` +
              (d.deuda.creditDays ? ` (${d.deuda.creditDays} días de crédito).` : '.')
        );
      }
      if (d.excedentes?.length) {
        partes.push(
          'Recibiste de más: ' +
          d.excedentes.map((x: any) => `${x.producto} (${num(x.recibido)} de ${num(x.pedido)})`).join(', ') +
          '. Quedó registrado en el kardex.'
        );
      }
      if (d.status === 'RECEIVED') partes.push('La orden queda SURTIDA y sale de la lista de pendientes.');
      setAviso(partes.join(' '));

      setReceiving(false); setReceiveQty({});
      setNumFactura(''); setImporteFactura(''); setTasaIva('16'); setFechaFactura('');
      refreshDetail();
    } catch (e: any) {
      setError(e?.response?.data?.message || 'No se pudo registrar la recepción');
    } finally { setBusy(false); }
  };

  if (!order) return null;
  const badge = STATUS_BADGE[order.status] || { label: order.status, cls: 'bg-gray-100 text-gray-600' };
  const canReceive = ['APPROVED', 'PURCHASED', 'RECEIVED_PARTIAL'].includes(order.status);
  const cerrada = ['RECEIVED', 'CANCELLED'].includes(order.status);

  /* Costo de lo que se está recibiendo ahora — propuesta de importe cuando no
   * capturan el total de la factura. */
  const totalRecibiendo = items.reduce((acc, it) => {
    const qty = Number(receiveQty[it.id] || 0);
    return acc + (qty > 0 ? qty * Number(it.last_purchase_price || 0) : 0);
  }, 0);
  /* Para la factura que llega después, la propuesta es lo que YA se recibió. */
  const costoYaRecibido = items.reduce(
    (acc, it) => acc + Number(it.quantity_received || 0) * Number(it.last_purchase_price || 0), 0);
  const propuestaImporte = receiving ? totalRecibiendo : costoYaRecibido;

  /* El total que va a quedar en tesorería, calculado igual que en el backend
   * (misma base y mismo redondeo a centavos) para que la pantalla no prometa
   * una cifra y se guarde otra. */
  const baseFactura = importeFactura ? Number(importeFactura) : propuestaImporte;
  const pesos = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
  const ivaFactura = pesos(baseFactura * (Number(tasaIva) / 100));
  const totalFactura = pesos(baseFactura * (1 + Number(tasaIva) / 100));

  /* La factura puede llegar días después de la mercancía. Mientras haya algo
   * recibido, se puede capturar y generar la deuda. */
  const puedeFacturar = ['RECEIVED', 'RECEIVED_PARTIAL'].includes(order.status);

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg shadow-2xl w-full max-w-3xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between p-5 border-b sticky top-0 bg-white">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-emerald-100 rounded-lg flex items-center justify-center">
              <ClipboardList className="text-emerald-700" size={20} />
            </div>
            <div>
              <h2 className="font-bold">Orden #{order.folio} · {order.warehouse_code} — {order.warehouse_name}</h2>
              <p className="text-xs text-gray-500">
                creada {fechaMx(order.created_at)} ·
                necesidad {order.needed_by_date ? fechaMx(order.needed_by_date) : '—'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className={`text-xs px-2 py-1 rounded-full font-medium ${badge.cls}`}>{badge.label}</span>
            <button onClick={onClose} className="p-2 hover:bg-gray-100 rounded">✕</button>
          </div>
        </div>

        <div className="p-5 space-y-4">
          {otros.length > 0 && <AvisoDeConcurrencia otros={otros} soyElPrimero={soyElPrimero} />}
          {error && <div className="bg-rose-50 border border-rose-200 text-rose-700 px-3 py-2 rounded text-sm">{error}</div>}
          {aviso && <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 px-3 py-2 rounded text-sm">{aviso}</div>}
          {order.notes && <p className="text-sm text-gray-600 bg-gray-50 rounded p-3">{order.notes}</p>}

          {/* ── A QUIÉN SE LE COMPRA ──────────────────────────────────────
              El análisis propone el proveedor del último precio de compra,
              pero ese puede no tener existencia, tardar o haber subido. Aquí
              se elige el que de verdad va a surtir — y es el que va a quedar
              debiéndosele en tesorería al recibir. */}
          <div className="bg-sky-50/60 border border-sky-200 rounded-lg p-3">
            <label className="block text-xs font-semibold text-sky-900 mb-1">
              Proveedor que surte esta orden
            </label>
            {cerrada || !puedeCapturar ? (
              <p className="text-sm font-medium">{order.supplier_name || 'Sin proveedor asignado'}</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={order.supplier_id || ''}
                    disabled={busy}
                    onChange={(e) => cambiarProveedor(e.target.value)}
                    className="input flex-1 min-w-[16rem] max-w-lg">
                    <option value="">— Sin asignar —</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.business_name}
                        {s.rfc && !String(s.rfc).startsWith('SINRFC-')
                          ? ` · ${s.rfc}` : ' · sin RFC'}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setAltaProveedor((v) => !v)}
                    className="text-sm px-3 py-2 rounded-lg border border-sky-300 text-sky-700
                      hover:bg-sky-50">
                    {altaProveedor ? 'Cancelar' : '+ Otro proveedor'}
                  </button>
                </div>

                {/* ── Alta al vuelo, aquí también ──
                    Cambiar de proveedor a media orden es normal: el que surtió
                    la vez pasada no tiene existencia, tarda tres semanas o
                    subió el precio. Si el nuevo no está en el catálogo, la
                    única salida era irse a darlo de alta completo y volver —y
                    perder lo capturado en la orden—. */}
                {altaProveedor && (
                  <div className="mt-2 rounded-lg border border-sky-300 bg-white p-3 space-y-2 max-w-lg">
                    <p className="text-xs font-medium text-sky-900">
                      Dar de alta al proveedor con lo mínimo
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <input
                        value={nombreProveedor}
                        onChange={(e) => setNombreProveedor(e.target.value)}
                        placeholder="Nombre del proveedor"
                        className="input flex-1 min-w-[12rem]"
                      />
                      <input
                        type="number" min="0" max="365" step="1"
                        value={diasCredito}
                        onChange={(e) => setDiasCredito(e.target.value)}
                        placeholder="Días de crédito"
                        className="input w-36 text-right"
                      />
                      <button
                        type="button"
                        disabled={busy || !nombreProveedor.trim()}
                        onClick={altaYAsignar}
                        className="px-3 py-2 rounded-lg bg-primary text-white text-sm
                          hover:bg-blue-600 disabled:opacity-40">
                        Dar de alta y asignar
                      </button>
                    </div>
                    <p className="text-[11px] text-sky-800">
                      Queda marcado como <b>pendiente de completar</b>: sin RFC sirve para
                      la cuenta por pagar, no para nada fiscal.
                    </p>
                  </div>
                )}

                <p className="text-xs text-sky-800 mt-1">
                  El sugerido por el análisis es el del último precio de compra. Puedes
                  cambiarlo por cualquier otro proveedor sin cancelar la orden.
                </p>
              </>
            )}
          </div>

          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-gray-500 border-b">
                <th className="py-1.5 pr-3">Producto</th>
                <th className="py-1.5 pr-3 text-right">Sugerido</th>
                <th className="py-1.5 pr-3 text-right">Pedido</th>
                <th className="py-1.5 pr-3 text-right">Recibido</th>
                <th className="py-1.5 pr-3 text-right">Últ. precio</th>
                <th className="py-1.5 pr-3">Prov. sugerido</th>
                {receiving && <th className="py-1.5 text-right">Recibir ahora</th>}
              </tr>
            </thead>
            <tbody className="divide-y">
              {items.map((it) => {
                const pending = Number(it.quantity_ordered) - Number(it.quantity_received);
                return (
                  <tr key={it.id}>
                    <td className="py-1.5 pr-3">
                      <span className="font-mono text-xs text-gray-500">{it.sku}</span>{' '}
                      <span className="font-medium">{it.product_name}</span>
                    </td>
                    <td className="py-1.5 pr-3 text-right">{num(it.quantity_suggested)}</td>
                    <td className="py-1.5 pr-3 text-right font-semibold">{num(it.quantity_ordered)}</td>
                    <td className="py-1.5 pr-3 text-right">
                      <span className={Number(it.quantity_received) >= Number(it.quantity_ordered)
                        ? 'text-emerald-700 font-semibold' : ''}>
                        {num(it.quantity_received)}
                      </span>
                    </td>
                    <td className="py-1.5 pr-3 text-right">
                      {it.last_purchase_price != null ? money(it.last_purchase_price) : '—'}
                    </td>
                    <td className="py-1.5 pr-3 text-xs text-gray-600 truncate max-w-36">
                      {it.supplier_suggested_name || '—'}
                    </td>
                    {receiving && (
                      <td className="py-1.5 text-right">
                        {/* Sin `max`: el proveedor puede mandar de más y la
                            mercancía ya está en el andén. Se avisa, no se
                            bloquea — bloquearlo obligaría a meterla por un
                            ajuste manual y se perdería de qué compra vino. */}
                        <input type="number" min="0" step="any"
                          value={receiveQty[it.id] ?? ''}
                          onChange={(e) => setReceiveQty({ ...receiveQty, [it.id]: e.target.value })}
                          placeholder={`faltan ${num(pending)}`}
                          className={`input w-28 text-right ${
                            Number(receiveQty[it.id] || 0) > pending ? 'border-amber-500 bg-amber-50' : ''}`} />
                        {Number(receiveQty[it.id] || 0) > pending && (
                          <p className="text-[11px] text-amber-700 mt-0.5">
                            {num(Number(receiveQty[it.id]) - pending)} de más
                          </p>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>

          {/* ── LA FACTURA DEL PROVEEDOR ─────────────────────────────────
              Recibir mercancía es contraer una deuda. Se captura aquí, que es
              cuando el documento está físicamente en la mano de quien recibe,
              y de ahí sale sola la cuenta por pagar de tesorería con su
              vencimiento según los días de crédito del proveedor. */}
          {/* Las facturas que ya generaron deuda — para no capturarlas dos veces. */}
          {facturas.length > 0 && (
            <div className="bg-gray-50 border rounded-lg p-3">
              <p className="text-xs font-semibold text-gray-600 mb-2">
                Facturas registradas en tesorería
              </p>
              <ul className="space-y-1 text-sm">
                {facturas.map((f) => (
                  <li key={f.id} className="flex items-center gap-2">
                    <Receipt size={14} className="text-gray-400 shrink-0" />
                    <span className="font-medium">{f.invoice_number || 'sin folio'}</span>
                    <span>· {money(f.amount)}</span>
                    {f.subtotal != null && (
                      <span className="text-xs text-gray-500">
                        ({money(f.subtotal)} + IVA {Number(f.tax_rate)}%)
                      </span>
                    )}
                    <span className="text-gray-500">
                      · vence {fechaMx(f.due_date)}
                    </span>
                    <span className={`text-xs px-1.5 py-0.5 rounded-full ${
                      f.status === 'PAID' ? 'bg-emerald-100 text-emerald-700'
                        : f.status === 'CANCELLED' ? 'bg-gray-200 text-gray-600'
                        : 'bg-amber-100 text-amber-700'}`}>
                      {f.status === 'PAID' ? 'Pagada' : f.status === 'CANCELLED' ? 'Cancelada' : 'Por pagar'}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {(receiving || capturandoFactura) && (
            <div className="bg-violet-50/70 border border-violet-200 rounded-lg p-4 space-y-3">
              <p className="text-sm font-medium text-violet-900">
                {capturandoFactura
                  ? 'Factura que llegó después — genera la deuda sin volver a mover existencias'
                  : 'Factura del proveedor — genera la deuda en tesorería'}
              </p>

              {/* ── A QUIÉN SE LE DEBE ──
                  Aparece siempre que la orden no traiga proveedor, tanto al
                  recibir como al capturar la factura después. Una deuda sin
                  acreedor no se le puede pagar a nadie, y antes esto sólo se
                  preguntaba en el segundo caso: al recibir sin proveedor, la
                  mercancía entraba y la deuda se perdía. */}
              {!order.supplier_id && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="block text-xs text-violet-900">Proveedor</label>
                    <label className="flex items-center gap-1.5 text-xs text-violet-800 cursor-pointer">
                      <input type="checkbox" checked={proveedorNuevo}
                        onChange={(e) => setProveedorNuevo(e.target.checked)} />
                      No está en la lista
                    </label>
                  </div>

                  {!proveedorNuevo ? (
                    <select value={proveedorFactura}
                      onChange={(e) => setProveedorFactura(e.target.value)}
                      className="input w-full">
                      <option value="">— Elige a quién se le debe —</option>
                      {suppliers.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.business_name}{s.rfc && !String(s.rfc).startsWith('SINRFC-')
                            ? ` · ${s.rfc}` : ' · sin RFC'}
                        </option>
                      ))}
                    </select>
                  ) : (
                    /* Nombre y días de crédito, nada más. Es lo que alcanza
                       para que la cuenta por pagar exista y tenga vencimiento;
                       el RFC y lo demás se completan después, sin prisa y sin
                       el repartidor esperando. */
                    <div className="rounded border border-violet-300 bg-white/70 p-3 space-y-2">
                      <input
                        value={nombreProveedor}
                        onChange={(e) => setNombreProveedor(e.target.value)}
                        placeholder="Nombre del proveedor, como viene en la factura"
                        className="input w-full"
                      />
                      <p className="text-[11px] text-violet-800">
                        Se da de alta con esto y los días de crédito de abajo. Queda
                        marcado como <b>pendiente de completar</b>: sin RFC no se le
                        puede timbrar un complemento de pago.
                      </p>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs text-violet-900 mb-1">Número de factura</label>
                  <input value={numFactura} onChange={(e) => setNumFactura(e.target.value)}
                    placeholder="A-12345" className="input w-full" />
                </div>
                <div>
                  {/* El TOTAL, no el subtotal: es la cifra grande de la factura,
                      la que se lee sin buscarla y la que se va a transferir. El
                      subtotal se deriva con la tasa. */}
                  <label className="block text-xs text-violet-900 mb-1">
                    Importe total de la factura
                  </label>
                  <input type="number" min="0" step="0.01" value={importeFactura}
                    onChange={(e) => setImporteFactura(e.target.value)}
                    placeholder={propuestaImporte > 0
                      ? (propuestaImporte * (1 + Number(tasaIva) / 100)).toFixed(2)
                      : '0.00'}
                    className="input w-full text-right" />
                </div>
                <div>
                  <label className="block text-xs text-violet-900 mb-1">IVA</label>
                  <select value={tasaIva} onChange={(e) => setTasaIva(e.target.value)}
                    className="input w-full">
                    <option value="16">16 % — general</option>
                    <option value="8">8 % — región fronteriza</option>
                    <option value="0">0 % — tasa cero / exento</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-violet-900 mb-1">Fecha de la factura</label>
                  <CampoFecha value={fechaFactura} onChange={setFechaFactura} />
                </div>
                <div>
                  <label className="block text-xs text-violet-900 mb-1">
                    Días de crédito
                  </label>
                  <input type="number" min="0" max="365" step="1" value={diasCredito}
                    onChange={(e) => setDiasCredito(e.target.value)}
                    placeholder={String(order.supplier_credit_days ?? 0)}
                    className="input w-full text-right" />
                  <p className="text-[10px] text-violet-700 mt-0.5">
                    Vacío = los del proveedor. 0 = de contado.
                  </p>
                </div>
              </div>

              {/* El total se muestra ANTES de guardar: es la cifra que va a
                  aparecer en tesorería y la que alguien va a transferir. */}
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 bg-white/70 border border-violet-200 rounded px-3 py-2 text-sm">
                <span className="text-gray-600">Subtotal <strong>{money(baseFactura)}</strong></span>
                <span className="text-gray-600">+ IVA {tasaIva}% <strong>{money(ivaFactura)}</strong></span>
                <span className="text-violet-900 font-semibold ml-auto">
                  Total a pagar: {money(totalFactura)}
                </span>
              </div>

              <p className="text-xs text-violet-800">
                Captura el <strong>subtotal</strong> de la factura; el IVA lo calcula el
                sistema y el total es lo que se le va a transferir. Si dejas el subtotal
                vacío se usa el costo de la mercancía
                {capturandoFactura ? ' ya recibida' : ' recibida'} ({money(propuestaImporte)}).
                Los días de crédito del proveedor se cuentan desde la fecha de la factura.
              </p>
              {receiving && !order.supplier_id && (
                <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded px-2 py-1">
                  Esta orden no tiene proveedor asignado. Elígelo arriba: sin proveedor no
                  hay a quién deberle y la factura no se puede registrar.
                </p>
              )}
            </div>
          )}

          {/* La PREGUNTA de costos (requerimiento): cómo aplicar el costo nuevo */}
          {receiving && (
            <div className="bg-amber-50/70 border border-amber-200 rounded-lg p-4">
              <p className="text-sm font-medium text-amber-900 mb-2">
                ¿Cómo aplicar el costo si ya hay existencia a otro precio?
              </p>
              <select value={costing} onChange={(e) => setCosting(e.target.value as any)} className="input max-w-md">
                <option value="">Según la política de la empresa (default)</option>
                <option value="PROMEDIO">Prorratear — costo promedio ponderado</option>
                <option value="ULTIMO">Aumentar en general — todo el stock al costo nuevo</option>
                <option value="CAPAS">Respetar precios — existente a precio X, nuevo a precio Z (FIFO)</option>
              </select>
            </div>
          )}
        </div>

        {(puedeCapturar || puedeAprobar) && (
          <div className="flex flex-wrap justify-end gap-2 p-5 border-t bg-gray-50 sticky bottom-0">
            {puedeAprobar && ['PENDING', 'QUOTED'].includes(order.status) && (
              <ActionBtn icon={<CheckCircle2 size={16} />} label="Aprobar" color="emerald"
                disabled={busy} onClick={() => doStatus('APPROVED')} />
            )}
            {puedeAprobar && order.status === 'PENDING' && (
              <ActionBtn icon={<Eye size={16} />} label="Marcar cotizada" color="sky"
                disabled={busy} onClick={() => doStatus('QUOTED')} />
            )}
            {puedeAprobar && order.status === 'APPROVED' && (
              <ActionBtn icon={<ShoppingCart size={16} />} label="Marcar comprada" color="violet"
                disabled={busy} onClick={() => doStatus('PURCHASED')} />
            )}
            {puedeCapturar && canReceive && !receiving && !capturandoFactura && (
              <ActionBtn icon={<PackageCheck size={16} />} label="Recibir mercancía" color="emerald"
                disabled={busy} onClick={() => setReceiving(true)} />
            )}
            {/* La mercancía entró con remisión y la factura llegó después: se
                captura aquí y la deuda nace ligada a esta orden, en vez de a
                mano en Tesorería sin saber de qué compra vino. */}
            {puedeCapturar && puedeFacturar && !receiving && !capturandoFactura && (
              <ActionBtn icon={<Receipt size={16} />} label="Registrar factura" color="violet"
                disabled={busy} onClick={() => setCapturandoFactura(true)} />
            )}
            {capturandoFactura && (
              <>
                <button onClick={() => { setCapturandoFactura(false); setError(''); }}
                  className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded-lg text-sm">
                  Cancelar
                </button>
                <ActionBtn icon={<Receipt size={16} />} label={busy ? 'Guardando…' : 'Guardar factura'}
                  color="violet" disabled={busy} onClick={guardarFactura} />
              </>
            )}
            {receiving && (
              <>
                <button onClick={() => setReceiving(false)}
                  className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded-lg text-sm">
                  Cancelar recepción
                </button>
                <ActionBtn icon={<PackageCheck size={16} />} label={busy ? 'Recibiendo…' : 'Confirmar recepción'}
                  color="emerald" disabled={busy} onClick={doReceive} />
              </>
            )}
            {puedeAprobar && !cerrada && !receiving && !capturandoFactura && (
              <ActionBtn icon={<XCircle size={16} />} label="Cancelar orden" color="rose"
                disabled={busy}
                onClick={async () => { if (await confirmar('¿Cancelar esta orden?')) doStatus('CANCELLED'); }} />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function ActionBtn({ icon, label, color, disabled, onClick }: {
  icon: React.ReactNode; label: string; color: 'emerald' | 'sky' | 'violet' | 'rose';
  disabled?: boolean; onClick: () => void;
}) {
  const cls = {
    emerald: 'bg-emerald-600 hover:bg-emerald-700',
    sky:     'bg-sky-600 hover:bg-sky-700',
    violet:  'bg-violet-600 hover:bg-violet-700',
    rose:    'bg-rose-600 hover:bg-rose-700',
  }[color];
  return (
    <button onClick={onClick} disabled={disabled}
      className={`flex items-center gap-2 ${cls} text-white px-4 py-2 rounded-lg text-sm disabled:opacity-50`}>
      {icon}{label}
    </button>
  );
}
