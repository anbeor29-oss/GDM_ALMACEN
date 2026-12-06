/**
 * Punto de Venta — venta de mostrador, cambios y devoluciones.
 *
 *  · La venta descuenta inventario AL MOMENTO de cobrar.
 *  · Lo no facturado individualmente entra a la factura global del día
 *    (público en general, RFC XAXX010101000) — cierre manual o cron 23:55.
 *  · Los cambios y devoluciones se hacen desde aquí: el mismo día, directo;
 *    después del cierre, con nota de crédito (ver PanelCambio).
 *
 * POR QUÉ ESTA PANTALLA SE VE ASÍ
 * En mostrador hay alguien esperando. Todo lo que se usa en cada venta tiene
 * que estar a un clic y verse de lejos: la mercancía en una REJILLA CON FOTO
 * —se reconoce más rápido una foto que un renglón de texto—, el ticket a la
 * derecha siempre visible, el total en grande y un solo botón de cobrar. Lo
 * que no es vender (lo del día, los cambios) vive en PESTAÑAS, para que no le
 * quite espacio al mostrador pero esté a la mano cuando alguien llega a
 * devolver algo.
 */
import { useState, useEffect, useMemo } from 'react';
import { confirmar } from '@/utils/avisos';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Store, Search, Trash2, Plus, Minus, Banknote, Receipt, XCircle, Lock, Barcode,
  ArrowLeftRight, Package, ImageOff, RotateCcw, ShoppingBag, Printer, CalendarSearch, Zap,
} from 'lucide-react';
import api from '@/services/api';
import { ComboCliente, useProductos } from '@/components/ComboCatalogo';
import { useAuthStore } from '@/store/auth';
import { horaMx, fechaHoraMx } from '@/utils/fecha';
import { claseOpcion } from '@/utils/coloresOpciones';
import { PanelCambio } from '@/pages/pos/PanelCambio';
import { VentaRapidaModal } from '@/components/VentaRapidaModal';

interface CartLine {
  productId: string;
  sku: string;
  name: string;
  unitPrice: number;
  quantity: number;
}

const PAYMENT_FORMS: Record<string, string> = {
  '01': 'Efectivo',
  '03': 'Transferencia',
  '04': 'Tarjeta de crédito',
  '28': 'Tarjeta de débito',
};

const SALE_BADGE: Record<string, { label: string; cls: string }> = {
  OPEN:                { label: 'Abierta',            cls: 'bg-sky-100 text-sky-700' },
  INVOICED_INDIVIDUAL: { label: 'Facturada',          cls: 'bg-emerald-100 text-emerald-700' },
  IN_GLOBAL:           { label: 'En factura global',  cls: 'bg-violet-100 text-violet-700' },
  CANCELLED:           { label: 'Cancelada',          cls: 'bg-rose-100 text-rose-700' },
};

const money = (n: number) =>
  Number(n ?? 0).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });

const PESTANAS = ['Vender', 'Ventas de hoy', 'Cambios y devoluciones'] as const;
type Pestana = typeof PESTANAS[number];

export function PointOfSalePage() {
  const qc = useQueryClient();
  const { user } = useAuthStore();
  const canManage = ['ADMIN', 'MANAGER', 'SUPER_ADMIN'].includes(user?.role || '');

  const [pestana, setPestana] = useState<Pestana>('Vender');
  const [search, setSearch] = useState('');
  const [categoria, setCategoria] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [paymentForm, setPaymentForm] = useState('01');
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState('');
  const [error, setError] = useState('');
  /* Cliente al que se le factura la venta. Vacío = público general, que es el
   * caso normal en mostrador y termina en la factura global del día. */
  const [customerId, setCustomerId] = useState('');
  /** Última venta cobrada: de ahí sale el ticket que se imprime. */
  const [ticket, setTicket] = useState<any>(null);
  /** Producto recién escaneado: su línea destella un momento en el carrito. */
  const [flash, setFlash] = useState<string | null>(null);
  /** Venta sobre la que se está haciendo un cambio. */
  const [cambioDe, setCambioDe] = useState<string | null>(null);
  /** Abierto el cuadro de venta rápida: algo que no está en el catálogo. */
  const [ventaRapida, setVentaRapida] = useState(false);

  /* El catálogo completo, una vez y en memoria: en mostrador no se puede
   * esperar una petición por cada letra mientras hay fila. */
  const productos = useProductos();
  const fotosQ = useQuery({
    queryKey: ['pos-fotos'],
    queryFn: () => api.getProductosFotos(),
    staleTime: 10 * 60 * 1000,
  });
  const fotos: Record<string, string[]> = (fotosQ.data as any)?.data?.porProducto || {};

  const categorias = useMemo(() => {
    const set = new Set<string>();
    for (const p of productos) if (p.category) set.add(String(p.category));
    return Array.from(set).sort().slice(0, 12);
  }, [productos]);

  const visibles = useMemo(() => {
    const t = search.trim().toLowerCase();
    return productos.filter((p: any) => {
      if (categoria && String(p.category || '') !== categoria) return false;
      if (!t) return true;
      return [p.name, p.sku, p.barcode, p.clave_sat]
        .some((x: any) => String(x || '').toLowerCase().includes(t));
    }).slice(0, 60);
  }, [productos, search, categoria]);

  const salesQ = useQuery({
    queryKey: ['pos-sales-today'],
    queryFn: () => api.getPosSales(),
  });
  /* Los clientes se cargan una vez y se filtran en el navegador: en mostrador
   * no se puede esperar una petición por cada letra mientras hay fila. */
  const clientesQ = useQuery({
    queryKey: ['clientes-pos'],
    queryFn: () => api.getCustomers(1, 300),
    refetchInterval: 60_000,
  });
  const cambiosQ = useQuery({
    queryKey: ['pos-cambios-hoy'],
    queryFn: () => api.getCambiosPos(),
  });

  const sales: any[] = (salesQ.data as any)?.data?.sales || [];
  const summary = (salesQ.data as any)?.data?.summary;
  const movimientos: any[] = (cambiosQ.data as any)?.data?.movimientos || [];
  const resumenCambios = (cambiosQ.data as any)?.data?.resumen;

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['pos-sales-today'] });
    qc.invalidateQueries({ queryKey: ['pos-cambios-hoy'] });
    qc.invalidateQueries({ queryKey: ['inventory-stock'] });
    qc.invalidateQueries({ queryKey: ['inventory-value'] });
    qc.invalidateQueries({ queryKey: ['catalogo-productos'] });
  };

  /**
   * Agrega al carrito. `cuantos` existe por la venta rápida: ahí la cantidad se
   * capturó en el cuadro, y volver a teclearla en el carrito es un paso de más
   * con el cliente enfrente.
   */
  const addToCart = (p: any, cuantos = 1) => {
    const n = Math.max(1, Number(cuantos) || 1);
    setCart((prev) => {
      const hit = prev.find((l) => l.productId === p.id);
      if (hit) {
        return prev.map((l) => l.productId === p.id ? { ...l, quantity: l.quantity + n } : l);
      }
      return [...prev, {
        productId: p.id, sku: p.sku, name: p.name,
        unitPrice: Number(p.base_price || 0), quantity: n,
      }];
    });
  };

  const setQty = (productId: string, delta: number) => {
    setCart((prev) => prev
      .map((l) => l.productId === productId ? { ...l, quantity: Math.max(0, l.quantity + delta) } : l)
      .filter((l) => l.quantity > 0));
  };

  const setPrice = (productId: string, price: string) => {
    setCart((prev) => prev.map((l) =>
      l.productId === productId ? { ...l, unitPrice: Number(price) || 0 } : l));
  };

  const total = cart.reduce((a, l) => a + l.unitPrice * l.quantity, 0);
  const piezas = cart.reduce((a, l) => a + l.quantity, 0);

  /* ── Lector de código de barras (USB, keyboard-wedge) ──
   * El lector "teclea" el código y da Enter, muy rápido (<20 ms/tecla). Un
   * listener global junta esa ráfaga y, al Enter, busca el producto EXACTO y lo
   * agrega al carrito —aunque el foco no esté en el buscador—. Una persona teclea
   * mucho más lento (>80 ms), así que escribir a mano NO dispara el escaneo. */
  const bip = () => {
    try {
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.connect(g); g.connect(ctx.destination);
      o.type = 'square'; o.frequency.value = 900; g.gain.value = 0.04;
      o.start(); o.stop(ctx.currentTime + 0.07);
    } catch { /* sin audio no pasa nada */ }
  };

  const onScan = async (code: string) => {
    setError('');
    try {
      const r: any = await api.scanPos(code);
      const p = r?.data?.product;
      if (!p) {
        setError(`Código "${code}" no encontrado. Da de alta el producto y su código de barras en Productos.`);
        return;
      }
      addToCart(p);
      bip();
      setFlash(p.id);
      setTimeout(() => setFlash((f) => (f === p.id ? null : f)), 700);
    } catch (e: any) {
      setError(e?.response?.data?.message || 'No se pudo leer el código');
    }
  };

  useEffect(() => {
    let buf = ''; let last = 0;
    const onKey = (e: KeyboardEvent) => {
      const now = Date.now();
      if (e.key === 'Enter') {
        if (buf.length >= 3) { const code = buf; buf = ''; e.preventDefault(); void onScan(code); }
        else buf = '';
        return;
      }
      if (e.key.length === 1) {
        if (now - last > 80) buf = '';     // nueva ráfaga = nuevo escaneo
        buf += e.key; last = now;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // onScan sólo usa setters de estado y `api` (estables); el buffer vive en el efecto.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCharge = async () => {
    if (cart.length === 0) return;
    setBusy(true); setError(''); setBanner('');
    try {
      const r = await api.createPosSale({
        paymentForm,
        items: cart.map((l) => ({ productId: l.productId, quantity: l.quantity, unitPrice: l.unitPrice })),
      });
      const warn = (r.data.warnings || []).length > 0
        ? ` ⚠ ${r.data.warnings.join(' · ')}` : '';

      /* El ticket se arma con lo que se tenía en pantalla, no se vuelve a
       * pedir al servidor: el cliente ya está esperando su papel y una
       * petición más sólo agrega demora. */
      setTicket({
        folio: r.data.folio, total: r.data.total, fecha: new Date(),
        formaPago: PAYMENT_FORMS[paymentForm], lineas: cart,
      });

      let extra = '';
      if (customerId) {
        /* Pidió factura. Se emite a su nombre con las partidas del ticket; el
         * inventario NO se descuenta otra vez —el backend reapunta los
         * movimientos de la venta a la factura—. */
        try {
          const f: any = await api.facturarVentaPos(r.data.id, customerId);
          const d = f?.data ?? f;
          extra = d?.stamped
            ? ` · Factura ${d.folio} timbrada`
            : ` · Factura ${d?.folio || ''} creada SIN timbrar: ${d?.aviso || 'revisa Facturas'}`;
        } catch (e: any) {
          /* La venta ya está cobrada: no se deshace por un fallo al facturar.
           * Se avisa para que se emita desde Facturas. */
          extra = ` · ⚠ La venta se cobró pero no se pudo facturar: ${e?.response?.data?.message || e.message}`;
        }
      }

      setBanner(`✅ Venta #${r.data.folio} cobrada: ${money(r.data.total)} (${PAYMENT_FORMS[paymentForm]})${warn}${extra}`);
      setCart([]);
      setCustomerId('');
      refresh();
    } catch (e: any) {
      setError(e?.response?.data?.message || 'No se pudo cobrar la venta');
    } finally { setBusy(false); }
  };

  /* El ticket se imprime abriendo una ventana con su propio HTML.
   *
   * No se usa window.print() de la página completa porque imprimiría el menú,
   * el carrito y la lista de ventas. Y no se arma un PDF en el servidor porque
   * en mostrador el papel tiene que salir YA: una ida al backend por cada
   * ticket agrega segundos con gente esperando. */
  const imprimirTicket = () => {
    if (!ticket) return;
    const filas = ticket.lineas.map((l: any) =>
      `<tr><td>${l.quantity} x ${l.name}</td><td class="d">${money(l.unitPrice * l.quantity)}</td></tr>`
    ).join('');
    const w = window.open('', '_blank', 'width=380,height=600');
    if (!w) { setError('El navegador bloqueó la ventana del ticket. Permite las ventanas emergentes.'); return; }
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Ticket ${ticket.folio}</title>
      <style>
        /* 58 mm es el ancho de la mayoría de las impresoras de tickets. */
        @page { size: 58mm auto; margin: 3mm; }
        body { font-family: ui-monospace, monospace; font-size: 11px; width: 52mm; }
        h1 { font-size: 13px; text-align: center; margin: 0 0 2px; }
        .c { text-align: center; } .d { text-align: right; }
        table { width: 100%; border-collapse: collapse; margin-top: 6px; }
        td { padding: 1px 0; vertical-align: top; }
        .tot { border-top: 1px dashed #000; font-weight: bold; font-size: 13px; }
      </style></head><body>
      <h1>TICKET DE VENTA</h1>
      <p class="c">Folio #${ticket.folio}<br>${ticket.fecha.toLocaleString('es-MX')}</p>
      <table>${filas}
        <tr class="tot"><td>TOTAL</td><td class="d">${money(ticket.total)}</td></tr>
      </table>
      <p class="c" style="margin-top:8px">Pago: ${ticket.formaPago}</p>
      <p class="c" style="margin-top:10px">¡Gracias por su compra!</p>
      <p class="c" style="font-size:9px">Este ticket no es un comprobante fiscal.</p>
      </body></html>`);
    w.document.close();
    w.focus();
    w.print();
  };

  const handleCancel = async (sale: any) => {
    if (!await confirmar(`¿Cancelar la venta #${sale.folio}? La mercancía regresa al inventario.`)) return;
    setError('');
    try {
      await api.cancelPosSale(sale.id);
      refresh();
    } catch (e: any) {
      setError(e?.response?.data?.message || 'No se pudo cancelar');
    }
  };

  const handleCloseDay = async () => {
    if (!await confirmar(
      `Cerrar el día genera la FACTURA GLOBAL al público en general con las ${summary?.open ?? 0} venta(s) abiertas. ¿Continuar?`
    )) return;
    setBusy(true); setError(''); setBanner('');
    try {
      const r = await api.closePosDay();
      setBanner(
        r.data.invoiceId
          ? `🧾 ${r.data.message} Folio ${r.data.folio} por ${money(r.data.totalInvoiced)} ${r.data.stamped ? '(timbrada)' : '(timbrado pendiente — reintenta desde Facturas)'}`
          : r.data.message
      );
      refresh();
    } catch (e: any) {
      setError(e?.response?.data?.message || 'No se pudo cerrar el día');
    } finally { setBusy(false); }
  };

  const abrirCambio = (saleId: string) => { setError(''); setCambioDe(saleId); };

  return (
    <div className="space-y-5">
      {/* ── Encabezado y el día de un vistazo ── */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-4xl font-bold text-gray-900 flex items-center gap-3">
            <Store className="text-amber-600" size={36} /> Punto de venta
          </h1>
          <p className="text-gray-600 mt-1">
            La venta descuenta inventario al momento · lo no facturado entra a la global del día (23:55)
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Tarjeta titulo="Ventas de hoy" valor={String(summary?.sales ?? 0)}
            nota={money(summary?.total ?? 0)} color="text-gray-900" />
          <Tarjeta titulo="Por facturar" valor={String(summary?.open ?? 0)}
            nota="entran a la global" color="text-sky-700" />
          <Tarjeta titulo="Cambios" valor={String(resumenCambios?.movimientos ?? 0)}
            nota={resumenCambios?.conNota ? `${resumenCambios.conNota} con nota` : 'ninguno con nota'}
            color="text-violet-700" />
          {canManage && (
            <button onClick={handleCloseDay} disabled={busy || (summary?.open ?? 0) === 0}
              className="flex items-center gap-2 bg-violet-600 hover:bg-violet-700 text-white px-4 py-3 rounded-xl disabled:opacity-50">
              <Receipt size={18} /> Cerrar día
            </button>
          )}
        </div>
      </div>

      {/* ── Pestañas (verde claro inactivas, azul la activa) ── */}
      <div className="flex flex-wrap gap-2">
        {PESTANAS.map((p, i) => (
          <button key={p} onClick={() => setPestana(p)} className={claseOpcion(i, pestana === p)}>
            {p}
            {p === 'Ventas de hoy' && sales.length > 0 && ` (${sales.length})`}
            {p === 'Cambios y devoluciones' && movimientos.length > 0 && ` (${movimientos.length})`}
          </button>
        ))}
      </div>

      {banner && <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 px-4 py-3 rounded-lg text-sm">{banner}</div>}
      {ticket && (
        <div className="flex items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-lg px-4 py-2 text-sm">
          <span className="text-slate-700">Ticket de la venta <b>#{ticket.folio}</b> listo.</span>
          <div className="flex gap-2">
            <button onClick={imprimirTicket}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 text-white rounded text-xs hover:bg-slate-900">
              <Printer size={13} /> Imprimir ticket
            </button>
            <button onClick={() => setTicket(null)}
              className="px-3 py-1.5 border border-slate-300 rounded text-xs hover:bg-white">
              Cerrar
            </button>
          </div>
        </div>
      )}
      {error && <div className="bg-rose-50 border border-rose-200 text-rose-700 px-4 py-3 rounded-lg text-sm">{error}</div>}

      {/* ══════════ VENDER ══════════ */}
      {pestana === 'Vender' && (
        <div className="grid grid-cols-1 xl:grid-cols-5 gap-5">
          {/* Mercancía */}
          <div className="xl:col-span-3 bg-white rounded-xl shadow border">
            <div className="p-4 border-b space-y-3">
              <div className="relative">
                <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <input value={search} onChange={(e) => setSearch(e.target.value)}
                  placeholder="Escanea el código, o busca por nombre / clave…"
                  className="input pl-10 w-full text-lg py-3" autoFocus />
              </div>
              <div className="flex items-center justify-between gap-3">
                <div className="flex flex-wrap gap-1.5">
                  <Chip activo={!categoria} onClick={() => setCategoria('')}>Todo</Chip>
                  {categorias.map((c) => (
                    <Chip key={c} activo={categoria === c} onClick={() => setCategoria(c)}>{c}</Chip>
                  ))}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {/* Lo que no está en el catálogo. El cliente está enfrente:
                    * se captura aquí y se vende, sin salir del mostrador. */}
                  <button onClick={() => setVentaRapida(true)}
                    title="Vender algo que no está en el catálogo"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-100 text-amber-800 text-xs font-semibold border border-amber-200 hover:bg-amber-200">
                    <Zap size={13} /> Venta rápida
                  </button>
                  <p className="text-[11px] text-gray-400 flex items-center gap-1">
                    <Barcode size={12} /> escáner activo
                  </p>
                </div>
              </div>
            </div>

            <div className="p-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 max-h-[34rem] overflow-y-auto">
              {visibles.length === 0 && (
                <p className="col-span-full text-sm text-gray-400 italic text-center py-10">
                  {productos.length === 0
                    ? 'El catálogo está vacío — da de alta productos en Productos.'
                    : 'Nada con esa búsqueda.'}
                </p>
              )}
              {visibles.map((p: any) => (
                <TarjetaProducto key={p.id} p={p} foto={fotos[p.id]?.[0]} onClick={() => addToCart(p)} />
              ))}
            </div>
          </div>

          {/* El ticket */}
          <div className="xl:col-span-2 bg-white rounded-xl shadow border flex flex-col">
            <div className="px-4 py-3 border-b flex items-center gap-2">
              <ShoppingBag size={18} className="text-emerald-600" />
              <h2 className="font-bold text-gray-900">Ticket</h2>
              {piezas > 0 && (
                <span className="text-xs bg-emerald-100 text-emerald-800 rounded-full px-2 py-0.5 font-medium">
                  {piezas} pza{piezas === 1 ? '' : 's'}
                </span>
              )}
              {cart.length > 0 && (
                <button onClick={() => setCart([])}
                  className="ml-auto text-xs text-gray-500 hover:text-rose-600">Vaciar</button>
              )}
            </div>

            <div className="p-3 space-y-2 flex-1 min-h-48 max-h-[26rem] overflow-y-auto">
              {cart.length === 0 && (
                <p className="text-sm text-gray-400 italic text-center py-10">
                  Toca un producto de la izquierda o pasa el lector
                </p>
              )}
              {cart.map((l) => (
                <div key={l.productId}
                  className={`flex items-center gap-2 border rounded-lg p-2 transition-colors ${
                    flash === l.productId ? 'border-emerald-400 ring-2 ring-emerald-300 bg-emerald-50/50' : 'border-gray-200'}`}>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate">{l.name}</p>
                    <p className="text-[11px] text-gray-500 font-mono">{l.sku}</p>
                  </div>
                  <div className="flex items-center gap-0.5">
                    <button onClick={() => setQty(l.productId, -1)}
                      className="p-1.5 text-gray-500 hover:bg-gray-100 rounded"><Minus size={14} /></button>
                    <span className="w-8 text-center font-bold">{l.quantity}</span>
                    <button onClick={() => setQty(l.productId, +1)}
                      className="p-1.5 text-gray-500 hover:bg-gray-100 rounded"><Plus size={14} /></button>
                  </div>
                  <input type="number" min="0" step="any" value={l.unitPrice}
                    onChange={(e) => setPrice(l.productId, e.target.value)}
                    className="input w-20 text-right" />
                  <span className="w-20 text-right text-sm font-semibold">
                    {money(l.unitPrice * l.quantity)}
                  </span>
                  <button onClick={() => setQty(l.productId, -l.quantity)}
                    className="p-1 text-rose-500 hover:bg-rose-50 rounded"><Trash2 size={14} /></button>
                </div>
              ))}
            </div>

            <div className="p-4 border-t bg-gray-50 space-y-3 rounded-b-xl">
              <select value={paymentForm} onChange={(e) => setPaymentForm(e.target.value)}
                className="input w-full">
                {Object.entries(PAYMENT_FORMS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
              {/* Cliente. Vacío es lo normal —público general, va a la global del
                  día—; con cliente se emite su factura al cobrar. */}
              <div title="Déjalo en público general si no piden factura">
                <ComboCliente items={((clientesQ.data as any)?.data?.customers ?? [])}
                  value={customerId} onChange={setCustomerId}
                  vacio="Público general (sin factura)"
                  placeholder="Público general (sin factura)" />
              </div>
              {customerId && (
                <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-2 py-1">
                  Se emitirá factura a este cliente
                </p>
              )}
              <div>
                <p className="text-[11px] text-gray-500 uppercase">Total (IVA incluido)</p>
                <p className="text-4xl font-bold text-gray-900 tabular-nums">{money(total)}</p>
              </div>
              <button onClick={handleCharge} disabled={busy || cart.length === 0}
                className="w-full flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white px-6 py-4 rounded-xl font-bold text-lg disabled:opacity-50">
                <Banknote size={22} /> {busy ? 'Cobrando…' : 'Cobrar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══════════ VENTAS DE HOY ══════════ */}
      {pestana === 'Ventas de hoy' && (
        <div className="bg-white rounded-xl shadow border">
          <div className="p-4 border-b flex items-center justify-between">
            <h2 className="font-bold text-gray-900">Ventas de hoy</h2>
            {summary && (
              <div className="flex gap-3 text-sm">
                <span className="text-gray-500">{summary.sales} ventas</span>
                <span className="text-sky-700 font-medium">{summary.open} abiertas</span>
                <span className="font-bold text-gray-900">{money(summary.total)}</span>
              </div>
            )}
          </div>
          <div className="divide-y max-h-[36rem] overflow-y-auto">
            {sales.length === 0 && (
              <p className="text-sm text-gray-400 italic text-center py-10">Sin ventas hoy todavía</p>
            )}
            {sales.map((s) => {
              const badge = SALE_BADGE[s.status] || { label: s.status, cls: 'bg-gray-100 text-gray-600' };
              return (
                <div key={s.id} className="flex items-center gap-3 px-4 py-2.5 hover:bg-gray-50">
                  <span className="font-mono font-semibold text-sm w-14">#{s.folio}</span>
                  <span className="text-xs text-gray-500 w-14">{horaMx(s.sold_at)}</span>
                  <span className="text-xs text-gray-500 w-24">
                    {s.items_count} art · {PAYMENT_FORMS[s.payment_form] || s.payment_form}
                  </span>
                  <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${badge.cls}`}>
                    {badge.label}
                  </span>
                  <span className="ml-auto font-semibold text-sm">{money(s.total)}</span>
                  {s.status !== 'CANCELLED' && (
                    <button title="Cambio o devolución" onClick={() => abrirCambio(s.id)}
                      className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 border border-blue-200 bg-blue-50 hover:bg-blue-100 rounded-lg">
                      <ArrowLeftRight size={14} /> Cambio
                    </button>
                  )}
                  {canManage && s.status === 'OPEN' && (
                    <button title="Cancelar venta" onClick={() => handleCancel(s)}
                      className="p-1.5 text-rose-500 hover:bg-rose-50 rounded"><XCircle size={16} /></button>
                  )}
                  {s.status === 'IN_GLOBAL' && (
                    <span title="Incluida en la factura global — la devolución va con nota de crédito">
                      <Lock size={14} className="text-gray-400" />
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ══════════ CAMBIOS Y DEVOLUCIONES ══════════ */}
      {pestana === 'Cambios y devoluciones' && (
        <div className="space-y-5">
          <BuscarVenta onElegir={abrirCambio} />
          <div className="bg-white rounded-xl shadow border">
            <div className="p-4 border-b flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-bold text-gray-900">Movimientos de hoy</h2>
              {resumenCambios && (
                <div className="flex flex-wrap gap-3 text-sm">
                  <span className="text-gray-500">{resumenCambios.cambios} cambios</span>
                  <span className="text-gray-500">{resumenCambios.devoluciones} devoluciones</span>
                  <span className="text-rose-700">regresó {money(resumenCambios.devuelto)}</span>
                  <span className="text-emerald-700">se llevó {money(resumenCambios.entregado)}</span>
                </div>
              )}
            </div>
            <div className="divide-y max-h-[30rem] overflow-y-auto">
              {movimientos.length === 0 && (
                <p className="text-sm text-gray-400 italic text-center py-10">
                  Ningún cambio ni devolución hoy
                </p>
              )}
              {movimientos.map((m) => (
                <div key={m.id} className="px-4 py-3 hover:bg-gray-50">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-mono font-semibold text-sm">#{m.folio}</span>
                    <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                      m.tipo === 'CAMBIO' ? 'bg-blue-100 text-blue-700' : 'bg-amber-100 text-amber-800'}`}>
                      {m.tipo === 'CAMBIO' ? 'Cambio' : 'Devolución'}
                    </span>
                    <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                      m.via === 'NOTA_CREDITO' ? 'bg-violet-100 text-violet-700' : 'bg-emerald-100 text-emerald-700'}`}>
                      {m.via === 'NOTA_CREDITO' ? `Nota ${m.nc_serie}-${m.nc_folio}` : 'Directo'}
                    </span>
                    <span className="text-xs text-gray-500">
                      ticket #{m.venta_folio}
                      {m.nueva_venta_folio ? ` → ticket nuevo #${m.nueva_venta_folio}` : ''}
                    </span>
                    <span className="text-xs text-gray-400">{fechaHoraMx(m.created_at)}</span>
                    <span className="ml-auto text-sm font-semibold">
                      {Math.abs(Number(m.diferencia)) < 0.01
                        ? <span className="text-gray-500">parejo</span>
                        : Number(m.diferencia) > 0
                          ? <span className="text-emerald-700">cobró {money(Number(m.diferencia))}</span>
                          : <span className="text-rose-700">devolvió {money(Math.abs(Number(m.diferencia)))}</span>}
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
                    {(m.partidas || []).map((p: any, i: number) => (
                      <span key={i} className={p.direccion === 'ENTRA' ? 'text-rose-700' : 'text-emerald-700'}>
                        {p.direccion === 'ENTRA'
                          ? <RotateCcw size={11} className="inline mr-1" />
                          : <ShoppingBag size={11} className="inline mr-1" />}
                        {p.cantidad} × {p.name} ({money(p.importe)})
                      </span>
                    ))}
                  </div>
                  {m.motivo && <p className="mt-1 text-[11px] text-gray-500 italic">{m.motivo}</p>}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {cambioDe && (
        <PanelCambio
          saleId={cambioDe}
          onCerrar={() => setCambioDe(null)}
          onHecho={(r) => {
            refresh();
            setBanner(`🔄 Movimiento #${r.folio}: ${r.mensaje}`);
          }}
        />
      )}

      {ventaRapida && (
        <VentaRapidaModal
          desde="pos"
          onCerrar={() => setVentaRapida(false)}
          onListo={({ producto, cantidad }) => {
            if (!producto) return;
            addToCart(producto, cantidad);
            setBanner(`${producto.name} dado de alta (${producto.sku}) y agregado al ticket`);
            /* El catálogo en memoria ya no incluye al recién nacido: se
             * refresca para que se pueda volver a tocar sin recargar. */
            qc.invalidateQueries({ queryKey: ['catalogo-productos'] });
          }}
        />
      )}
    </div>
  );
}

/* ─────────────────────  PIEZAS DE LA PANTALLA  ───────────────────── */

function Tarjeta({ titulo, valor, nota, color }: {
  titulo: string; valor: string; nota?: string; color: string;
}) {
  return (
    <div className="border rounded-xl bg-white px-4 py-2 min-w-[7.5rem]">
      <p className="text-[11px] uppercase tracking-wide text-gray-500">{titulo}</p>
      <p className={`text-2xl font-bold tabular-nums ${color}`}>{valor}</p>
      {nota && <p className="text-[11px] text-gray-500">{nota}</p>}
    </div>
  );
}

function Chip({ activo, onClick, children }: {
  activo: boolean; onClick: () => void; children: React.ReactNode;
}) {
  return (
    <button onClick={onClick}
      className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
        activo ? 'bg-blue-600 text-white border-blue-600'
               : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'}`}>
      {children}
    </button>
  );
}

/**
 * La mercancía como cuadro con foto. La existencia va de color: en verde se
 * puede vender, en rojo no hay y conviene saberlo ANTES de prometerlo al
 * cliente.
 */
function TarjetaProducto({ p, foto, onClick }: { p: any; foto?: string; onClick: () => void }) {
  const stock = Number(p.stock_quantity ?? 0);
  return (
    <button onClick={onClick}
      className="group text-left border rounded-xl overflow-hidden hover:border-emerald-400 hover:shadow-md transition-all bg-white">
      <div className="aspect-square bg-gray-50 flex items-center justify-center overflow-hidden">
        {foto ? (
          <img src={api.urlFotoProducto(foto, true)} alt={p.name}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
        ) : (
          <span className="text-gray-300 flex flex-col items-center gap-1">
            <Package size={28} />
            <ImageOff size={12} />
          </span>
        )}
      </div>
      <div className="p-2">
        <p className="text-xs font-medium text-gray-900 line-clamp-2 leading-tight min-h-[2rem]">
          {p.name}
        </p>
        <div className="flex items-center justify-between mt-1">
          <span className="text-sm font-bold text-gray-900">{money(p.base_price)}</span>
          <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${
            stock > 0 ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'}`}>
            {stock > 0 ? `${stock}` : 'sin'}
          </span>
        </div>
      </div>
    </button>
  );
}

/**
 * Busca la venta que trae el cliente. La lista de la pantalla es sólo de HOY, y
 * un cambio de hace tres días empieza justo por no poder encontrar ese ticket:
 * se busca por folio —que es lo que trae impreso— o por producto.
 */
function BuscarVenta({ onElegir }: { onElegir: (saleId: string) => void }) {
  const [texto, setTexto] = useState('');
  const [dias, setDias] = useState(7);

  const q = useQuery({
    queryKey: ['pos-ventas-recientes', dias, texto],
    queryFn: () => api.getVentasRecientesPos(dias, texto),
  });
  const ventas: any[] = (q.data as any)?.data?.ventas || [];

  return (
    <div className="bg-white rounded-xl shadow border">
      <div className="p-4 border-b flex flex-wrap items-center gap-3">
        <CalendarSearch size={18} className="text-blue-600" />
        <h2 className="font-bold text-gray-900">Buscar la venta del cliente</h2>
        <div className="relative flex-1 min-w-[16rem]">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input value={texto} onChange={(e) => setTexto(e.target.value)}
            placeholder="Folio del ticket, o nombre / clave del producto…"
            className="input pl-9 w-full" />
        </div>
        <select value={dias} onChange={(e) => setDias(Number(e.target.value))} className="input w-auto">
          <option value={1}>Hoy</option>
          <option value={7}>Últimos 7 días</option>
          <option value={30}>Últimos 30 días</option>
          <option value={90}>Últimos 90 días</option>
        </select>
      </div>
      <div className="divide-y max-h-72 overflow-y-auto">
        {ventas.length === 0 && (
          <p className="text-sm text-gray-400 italic text-center py-8">
            {q.isLoading ? 'Buscando…' : 'Sin ventas con ese dato'}
          </p>
        )}
        {ventas.map((s) => (
          <button key={s.id} onClick={() => onElegir(s.id)}
            className="w-full flex flex-wrap items-center gap-3 px-4 py-2.5 hover:bg-blue-50 text-left">
            <span className="font-mono font-semibold text-sm w-14">#{s.folio}</span>
            <span className="text-xs text-gray-500 w-32">{fechaHoraMx(s.sold_at)}</span>
            <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
              s.via === 'NOTA_CREDITO' ? 'bg-violet-100 text-violet-700' : 'bg-emerald-100 text-emerald-700'}`}>
              {s.via === 'NOTA_CREDITO'
                ? `Factura ${s.factura_serie || ''}${s.factura_folio || ''} — va con nota`
                : 'Sin facturar — cambio directo'}
            </span>
            <span className="text-xs text-gray-600 flex-1 min-w-[10rem] truncate">{s.productos}</span>
            {s.tiene_movimientos && (
              <span className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5">
                ya tuvo cambios
              </span>
            )}
            <span className="font-semibold text-sm">{money(s.total)}</span>
            <ArrowLeftRight size={15} className="text-blue-600" />
          </button>
        ))}
      </div>
    </div>
  );
}
