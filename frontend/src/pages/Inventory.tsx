/**
 * Inventario — existencias por almacén + kardex (§1, §2, §7, §10 ALMACEN.MD).
 *
 *  · Semáforo: SUFICIENTE / PREVENTIVO / CRITICO / AGOTADO (§14)
 *  · Ajustes manuales con motivo obligatorio (ADMIN/MANAGER)
 *  · Traspasos atómicos entre almacenes
 *  · Mín/máx por producto y almacén
 *  · Kardex: bitácora inmutable de todos los movimientos
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Boxes, Search, ArrowLeftRight, SlidersHorizontal, History,
  PackagePlus, PackageMinus, AlertTriangle, BarChart3, Camera,
  ClipboardCheck, TrendingUp, FileSpreadsheet, FileText, Download, Gauge } from 'lucide-react';
import api from '@/services/api';
import { useAuthStore } from '@/store/auth';
import { CAP, useCapacidades } from '@/utils/capacidades';
import { fechaMx, fechaHoraMx } from '@/utils/fecha';
import { CampoFecha } from '@/components/CampoFecha';
import { claseOpcion } from '@/utils/coloresOpciones';
import { EnlacesRelacionados } from '@/components/EnlacesRelacionados';
import { useVeModulo } from '@/hooks/useVeModulo';
import { PANTALLAS, rutaKardex, rutaOrden } from '@/utils/pantallasProduccion';

interface StockRow {
  id: string;
  product_id: string;
  sku: string;
  product_name: string;
  category?: string;
  unit_code?: string;
  warehouse_id: string;
  warehouse_code: string;
  warehouse_name: string;
  quantity: number;
  /** De esa existencia, lo que las órdenes de producción ya tienen apartado. */
  apartado_produccion: number;
  stock_minimum: number;
  stock_maximum: number;
  avg_cost: number;
  stock_value: number;
  semaforo: 'SUFICIENTE' | 'PREVENTIVO' | 'CRITICO' | 'AGOTADO';
}

interface KardexRow {
  id: string;
  movement_type: string;
  quantity: number;
  unit_cost?: number;
  reason?: string;
  user_email?: string;
  created_at: string;
  sku: string;
  product_name: string;
  warehouse_from_code?: string;
  warehouse_to_code?: string;
  reference_type?: string;
  reference_id?: string;
}

const SEMAFORO_BADGE: Record<StockRow['semaforo'], string> = {
  SUFICIENTE: 'bg-emerald-100 text-emerald-700',
  PREVENTIVO: 'bg-amber-100 text-amber-700',
  CRITICO:    'bg-red-100 text-red-700',
  AGOTADO:    'bg-gray-200 text-gray-600',
};

const MOVEMENT_LABEL: Record<string, { label: string; cls: string }> = {
  PURCHASE_IN:     { label: 'Entrada compra',      cls: 'bg-emerald-100 text-emerald-700' },
  SALE_OUT:        { label: 'Salida venta',        cls: 'bg-sky-100 text-sky-700' },
  CUSTOMER_RETURN: { label: 'Devolución cliente',  cls: 'bg-emerald-100 text-emerald-700' },
  SUPPLIER_RETURN: { label: 'Devolución proveedor', cls: 'bg-rose-100 text-rose-700' },
  TRANSFER_OUT:    { label: 'Traspaso salida',     cls: 'bg-violet-100 text-violet-700' },
  TRANSFER_IN:     { label: 'Traspaso entrada',    cls: 'bg-violet-100 text-violet-700' },
  ADJUSTMENT_IN:   { label: 'Ajuste +',            cls: 'bg-emerald-100 text-emerald-700' },
  ADJUSTMENT_OUT:  { label: 'Ajuste −',            cls: 'bg-rose-100 text-rose-700' },
  SHRINKAGE:       { label: 'Merma',               cls: 'bg-rose-100 text-rose-700' },
  THEFT:           { label: 'Robo/pérdida',        cls: 'bg-rose-100 text-rose-700' },
  DAMAGED:         { label: 'Dañado',              cls: 'bg-rose-100 text-rose-700' },
  INITIAL:         { label: 'Carga inicial',       cls: 'bg-gray-200 text-gray-600' },
  // Producción (fase 4 del motor de producción). Ámbar para que se distingan de
  // un ajuste: un consumo de producción no es «conté y había otra cosa».
  PRODUCTION_OUT:    { label: 'Consumo producción', cls: 'bg-amber-100 text-amber-800' },
  PRODUCTION_RETURN: { label: 'Devolución prod.',   cls: 'bg-amber-100 text-amber-800' },
  PRODUCTION_IN:     { label: 'Entrada producción', cls: 'bg-amber-100 text-amber-800' },
};

const money = (n: number) =>
  Number(n ?? 0).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
const num = (n: number) => Number(n ?? 0).toLocaleString('es-MX');

export function InventoryPage() {
  const [tab, setTab] = useState<'stock' | 'kardex' | 'reports'>('stock');

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-4xl font-bold text-gray-900 flex items-center gap-3">
            <Boxes className="text-fuchsia-600" size={36} /> Inventario
          </h1>
          <p className="text-gray-600 mt-1">
            Existencias por almacén · ajustes autorizados · traspasos · kardex
          </p>
        </div>
        {/* Opciones: el mismo esquema uniforme de todo el ERP (verde claro /
            activa en azul). Antes era una bandeja gris con la activa en blanco:
            un cuarto estilo de pestaña, y la activa casi no se distinguía. */}
        <div role="tablist" aria-label="Secciones de inventario" className="flex flex-wrap gap-1.5">
          <TabButton active={tab === 'stock'} onClick={() => setTab('stock')}
            icon={<Boxes size={16} />} label="Existencias" />
          <TabButton active={tab === 'kardex'} onClick={() => setTab('kardex')}
            icon={<History size={16} />} label="Kardex" />
          <TabButton active={tab === 'reports'} onClick={() => setTab('reports')}
            icon={<BarChart3 size={16} />} label="Reportes" />
        </div>
      </div>

      <EnlacesRelacionados a={['kardex', 'productos', 'ordenes', 'faltantes']} />

      {tab === 'stock' && <StockTab />}
      {tab === 'kardex' && <KardexTab />}
      {tab === 'reports' && <ReportsTab />}
    </div>
  );
}

function TabButton({ active, onClick, icon, label }: {
  active: boolean; onClick: () => void; icon: React.ReactNode; label: string;
}) {
  return (
    <button onClick={onClick} role="tab" aria-selected={active}
      className={`inline-flex items-center gap-2 transition active:scale-[.97]
        focus:outline-none focus-visible:ring-4 focus-visible:ring-sky-300
        ${active ? '' : 'hover:-translate-y-px hover:shadow-sm'} ${claseOpcion(0, active)}`}>
      {icon}{label}
    </button>
  );
}

/* ============================== EXISTENCIAS ============================== */

function StockTab() {
  const qc = useQueryClient();
  const veOrdenes = useVeModulo()(PANTALLAS.ordenes.modulo);
  const { puede } = useCapacidades();
  /* Capacidades, no rol: el encargado de almacén es USER y aun así ajusta y
   * traspasa —el servidor pide `inventory:adjust` y `warehouse:transfer`—. Con
   * la regla por rol entraba a Inventario y la columna de acciones salía
   * vacía. */
  const puedeAjustar = puede(CAP.inventarioAjustar);
  const puedeTraspasar = puede(CAP.traspasos);
  /* Fijar el mínimo y el máximo NO mueve existencias: dice cuánto conviene
   * tener. Colgaba de `inventory:adjust` —la llave de autorizar movimientos—,
   * así que a un USER corriente le salía la columna de acciones vacía, sin un
   * botón ni una explicación. Ahora basta con mantener el catálogo: el mínimo
   * es parte de la ficha del producto. El servidor pide lo mismo
   * (`requireAnyCapability`), no sólo la pantalla. */
  const puedeLimites = puedeAjustar || puede(CAP.producto);
  const hayAcciones = puedeAjustar || puedeTraspasar || puedeLimites;

  const [warehouseId, setWarehouseId] = useState('');
  const [search, setSearch] = useState('');
  const [belowMin, setBelowMin] = useState(false);
  const [adjusting, setAdjusting] = useState<StockRow | null>(null);
  const [transferring, setTransferring] = useState<StockRow | null>(null);
  const [limits, setLimits] = useState<StockRow | null>(null);

  const whQ = useQuery({ queryKey: ['warehouses'], queryFn: () => api.getWarehouses() });
  const warehouses = whQ.data?.data?.warehouses || [];

  const q = useQuery({
    queryKey: ['inventory-stock', warehouseId, search, belowMin],
    queryFn: () => api.getInventoryStock({
      warehouseId: warehouseId || undefined,
      search: search || undefined,
      belowMin: belowMin || undefined,
      limit: 300,
    }),
  });
  const rows: StockRow[] = q.data?.data?.stock || [];

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['inventory-stock'] });
    qc.invalidateQueries({ queryKey: ['inventory-kardex'] });
    qc.invalidateQueries({ queryKey: ['warehouses'] });
  };

  const alertCount = rows.filter((r) => r.semaforo === 'CRITICO' || r.semaforo === 'AGOTADO').length;

  return (
    <>
      <div className="bg-white rounded-lg shadow border p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-56 max-w-md">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por SKU, nombre o código de barras…"
            className="input pl-9 w-full" />
        </div>
        <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}
          className="input w-auto">
          <option value="">Todos los almacenes</option>
          {warehouses.map((w: any) => (
            <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-sm text-gray-700 whitespace-nowrap">
          <input type="checkbox" checked={belowMin} onChange={(e) => setBelowMin(e.target.checked)} />
          Solo bajo mínimo
        </label>
        {alertCount > 0 && (
          <span className="ml-auto flex items-center gap-1.5 text-sm text-red-700 bg-red-50 px-3 py-1.5 rounded-full font-medium">
            <AlertTriangle size={14} /> {alertCount} en crítico/agotado
          </span>
        )}
      </div>

      <div className="bg-white rounded-lg shadow overflow-x-auto">
        <table className="w-full">
          <thead className="bg-gray-50 border-b">
            <tr>
              <th className="px-4 py-2 text-left text-xs font-semibold text-gray-600">SKU</th>
              <th className="px-4 py-2 text-left text-xs font-semibold text-gray-600">Producto</th>
              <th className="px-4 py-2 text-left text-xs font-semibold text-gray-600">Almacén</th>
              <th className="px-4 py-2 text-right text-xs font-semibold text-gray-600">Existencia</th>
              <th className="px-4 py-2 text-right text-xs font-semibold text-gray-600">Mín / Máx</th>
              <th className="px-4 py-2 text-right text-xs font-semibold text-gray-600">Costo prom.</th>
              <th className="px-4 py-2 text-right text-xs font-semibold text-gray-600">Valuación</th>
              <th className="px-4 py-2 text-center text-xs font-semibold text-gray-600">Semáforo</th>
              <th className="px-4 py-2 text-center text-xs font-semibold text-gray-600">Acciones</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {q.isLoading && (
              <tr><td colSpan={9} className="px-4 py-6 text-center text-gray-500">Cargando…</td></tr>
            )}
            {!q.isLoading && rows.length === 0 && (
              <tr><td colSpan={9} className="px-4 py-8 text-center text-gray-500 italic">
                Sin existencias registradas. Las entradas llegan por compras XML, ajustes o carga inicial.
              </td></tr>
            )}
            {rows.map((r) => (
              <tr key={r.id} className="hover:bg-gray-50">
                <td className="px-4 py-2 font-mono text-sm">{r.sku}</td>
                <td className="px-4 py-2 font-medium text-sm">{r.product_name}</td>
                <td className="px-4 py-2 text-sm">
                  <span className="font-mono text-xs bg-sky-50 text-sky-700 px-2 py-0.5 rounded">
                    {r.warehouse_code}
                  </span>
                </td>
                <td className="px-4 py-2 text-right font-semibold">
                  <Link to={rutaKardex(r.product_id)} title="Ver su kardex" className="hover:underline">
                    {num(r.quantity)}
                  </Link>
                  {Number(r.apartado_produccion) > 0 && (
                    <span className="block text-xs font-normal text-amber-700 whitespace-nowrap"
                      title="Las órdenes de producción lo tienen apartado y todavía no lo sacan. Sigue en el almacén, pero ya tiene dueño.">
                      {veOrdenes
                        ? <Link to={PANTALLAS.ordenes.to} className="hover:underline">
                            {num(r.apartado_produccion)} apartado
                          </Link>
                        : <>{num(r.apartado_produccion)} apartado</>}
                    </span>
                  )}
                </td>
                <td className="px-4 py-2 text-right text-sm text-gray-500">
                  {num(r.stock_minimum)} / {num(r.stock_maximum)}
                </td>
                <td className="px-4 py-2 text-right text-sm">{money(r.avg_cost)}</td>
                <td className="px-4 py-2 text-right text-sm font-medium">{money(r.stock_value)}</td>
                <td className="px-4 py-2 text-center">
                  <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${SEMAFORO_BADGE[r.semaforo]}`}>
                    {r.semaforo}
                  </span>
                </td>
                <td className="px-4 py-2">
                  {!hayAcciones && (
                    /* Una columna vacía se lee como "el sistema no sirve", no
                     * como "te falta un permiso". Lo dice. */
                    <span className="block text-center text-gray-300 select-none"
                      title="Tu usuario sólo puede consultar. Para ajustar existencias o fijar mínimos, pide a tu administrador la capacidad correspondiente en Usuarios → Permisos.">
                      —
                    </span>
                  )}
                  {hayAcciones && (
                    <div className="flex items-center justify-center gap-1">
                      {puedeAjustar && (
                        <button title="Ajuste manual" onClick={() => setAdjusting(r)}
                          className="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded">
                          <SlidersHorizontal size={16} />
                        </button>
                      )}
                      {puedeTraspasar && (
                        <button title="Traspasar a otro almacén" onClick={() => setTransferring(r)}
                          className="p-1.5 text-violet-600 hover:bg-violet-50 rounded">
                          <ArrowLeftRight size={16} />
                        </button>
                      )}
                      {/* Un triángulo de advertencia no dice "definir mínimo":
                          este botón existía desde el principio y nadie lo
                          encontraba. Con la etiqueta de texto y el icono de
                          medidor, se ve lo que hace. También se llega desde
                          Ajuste manual → Mínimo y máximo, para quien ajusta. */}
                      {puedeLimites && (
                        <button title="Definir mínimo y máximo" onClick={() => setLimits(r)}
                          className="inline-flex items-center gap-1 px-1.5 py-1 text-amber-700 hover:bg-amber-50 rounded text-xs font-medium">
                          <Gauge size={16} /> Mín/Máx
                        </button>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {adjusting && (
        <AdjustModal row={adjusting} onClose={() => setAdjusting(null)}
          onSaved={() => { setAdjusting(null); refresh(); }} />
      )}
      {transferring && (
        <TransferModal row={transferring} warehouses={warehouses}
          onClose={() => setTransferring(null)}
          onSaved={() => { setTransferring(null); refresh(); }} />
      )}
      {limits && (
        <LimitsModal row={limits} onClose={() => setLimits(null)}
          onSaved={() => { setLimits(null); refresh(); }} />
      )}
    </>
  );
}

/* ================================ KARDEX ================================ */

function KardexTab() {
  const veOrdenes = useVeModulo()(PANTALLAS.ordenes.modulo);
  const [warehouseId, setWarehouseId] = useState('');
  const [type, setType] = useState('');

  const whQ = useQuery({ queryKey: ['warehouses'], queryFn: () => api.getWarehouses() });
  const warehouses = whQ.data?.data?.warehouses || [];

  const q = useQuery({
    queryKey: ['inventory-kardex', warehouseId, type],
    queryFn: () => api.getKardex({
      warehouseId: warehouseId || undefined,
      type: type || undefined,
      limit: 200,
    }),
  });
  const rows: KardexRow[] = q.data?.data?.movements || [];

  return (
    <>
      <div className="bg-white rounded-lg shadow border p-4 flex flex-wrap items-center gap-3">
        <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} className="input w-auto">
          <option value="">Todos los almacenes</option>
          {warehouses.map((w: any) => (
            <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
          ))}
        </select>
        <select value={type} onChange={(e) => setType(e.target.value)} className="input w-auto">
          <option value="">Todos los movimientos</option>
          {Object.entries(MOVEMENT_LABEL).map(([k, v]) => (
            <option key={k} value={k}>{v.label}</option>
          ))}
        </select>
        <span className="ml-auto text-sm text-gray-500">
          {q.data?.data?.total ?? 0} movimientos
        </span>
      </div>

      <div className="bg-white rounded-lg shadow overflow-x-auto">
        <table className="w-full">
          <thead className="bg-gray-50 border-b">
            <tr>
              <th className="px-4 py-2 text-left text-xs font-semibold text-gray-600">Fecha</th>
              <th className="px-4 py-2 text-left text-xs font-semibold text-gray-600">Tipo</th>
              <th className="px-4 py-2 text-left text-xs font-semibold text-gray-600">Producto</th>
              <th className="px-4 py-2 text-right text-xs font-semibold text-gray-600">Cantidad</th>
              <th className="px-4 py-2 text-center text-xs font-semibold text-gray-600">Origen → Destino</th>
              <th className="px-4 py-2 text-left text-xs font-semibold text-gray-600">Motivo</th>
              <th className="px-4 py-2 text-left text-xs font-semibold text-gray-600">Usuario</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {q.isLoading && (
              <tr><td colSpan={7} className="px-4 py-6 text-center text-gray-500">Cargando…</td></tr>
            )}
            {!q.isLoading && rows.length === 0 && (
              <tr><td colSpan={7} className="px-4 py-8 text-center text-gray-500 italic">
                Sin movimientos con esos filtros.
              </td></tr>
            )}
            {rows.map((m) => {
              const mt = MOVEMENT_LABEL[m.movement_type] || { label: m.movement_type, cls: 'bg-gray-100 text-gray-600' };
              return (
                <tr key={m.id} className="hover:bg-gray-50">
                  <td className="px-4 py-2 text-sm whitespace-nowrap">
                    {fechaHoraMx(m.created_at)}
                  </td>
                  <td className="px-4 py-2">
                    <span className={`text-xs px-2 py-0.5 rounded-full font-medium whitespace-nowrap ${mt.cls}`}>
                      {mt.label}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-sm">
                    <span className="font-mono text-xs text-gray-500">{m.sku}</span>{' '}
                    <span className="font-medium">{m.product_name}</span>
                  </td>
                  <td className="px-4 py-2 text-right font-semibold text-sm">{num(m.quantity)}</td>
                  <td className="px-4 py-2 text-center text-xs font-mono">
                    {m.warehouse_from_code || '—'} → {m.warehouse_to_code || '—'}
                  </td>
                  <td className="px-4 py-2 text-sm text-gray-600 max-w-64 truncate" title={m.reason}>
                    {m.reference_type === 'orden_produccion' && m.reference_id && veOrdenes
                      ? <Link to={rutaOrden(m.reference_id)} className="text-sky-700 hover:underline">
                          {m.reason || 'Orden de producción'}
                        </Link>
                      : m.reason || '—'}
                  </td>
                  <td className="px-4 py-2 text-xs text-gray-500">{m.user_email || '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

/* =============================== REPORTES =============================== */

const COUNT_BADGE: Record<string, string> = {
  NUNCA_VERIFICADO: 'bg-red-100 text-red-700',
  CONTEO_URGENTE:   'bg-red-100 text-red-700',
  CONTEO_SUGERIDO:  'bg-amber-100 text-amber-700',
  AL_DIA:           'bg-emerald-100 text-emerald-700',
};
const COUNT_LABEL: Record<string, string> = {
  NUNCA_VERIFICADO: 'Nunca verificado',
  CONTEO_URGENTE:   'Conteo urgente',
  CONTEO_SUGERIDO:  'Conteo sugerido',
  AL_DIA:           'Al día',
};

function ExportCatalog() {
  const [period, setPeriod] = useState({ from: '', to: '' });
  const [downloading, setDownloading] = useState('');
  const [error, setError] = useState('');

  const q = useQuery({ queryKey: ['report-catalog'], queryFn: () => api.getReportCatalog() });
  const reports: Array<{ key: string; title: string; needsPeriod: boolean }> =
    q.data?.data?.reports || [];

  const download = async (key: string, format: 'xlsx' | 'pdf', needsPeriod: boolean) => {
    setDownloading(`${key}-${format}`); setError('');
    try {
      await api.downloadInventoryReport(key, format,
        needsPeriod ? { from: period.from || undefined, to: period.to || undefined } : undefined);
    } catch (e: any) {
      setError('No se pudo generar el reporte. Intenta de nuevo.');
    } finally { setDownloading(''); }
  };

  return (
    <div className="bg-white rounded-lg shadow border p-6">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h3 className="font-bold text-gray-900 flex items-center gap-2">
            <Download size={18} className="text-sky-600" /> Reportes exportables
          </h3>
          <p className="text-xs text-gray-500 mt-0.5">
            Los 9 reportes de inventario en Excel (sumable) o PDF (para imprimir/enviar)
          </p>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <span className="text-xs text-gray-500">Periodo (kardex):</span>
          <CampoFecha value={period.from} onChange={(v) => setPeriod({ ...period, from: v })}
            className="input w-auto py-1" />
          <span className="text-gray-400">→</span>
          <CampoFecha value={period.to} onChange={(v) => setPeriod({ ...period, to: v })}
            className="input w-auto py-1" />
        </div>
      </div>

      {error && <div className="bg-rose-50 border border-rose-200 text-rose-700 px-3 py-2 rounded text-sm mb-3">{error}</div>}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {reports.map((r) => (
          <div key={r.key} className="border border-gray-200 rounded-lg p-3 flex items-center justify-between hover:border-sky-300">
            <div className="min-w-0">
              <p className="text-sm font-medium text-gray-800 truncate">{r.title}</p>
              {r.needsPeriod && <p className="text-xs text-amber-600">usa el periodo</p>}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button title="Excel" onClick={() => download(r.key, 'xlsx', r.needsPeriod)}
                disabled={!!downloading}
                className="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded disabled:opacity-40">
                <FileSpreadsheet size={17} />
              </button>
              <button title="PDF" onClick={() => download(r.key, 'pdf', r.needsPeriod)}
                disabled={!!downloading}
                className="p-1.5 text-rose-600 hover:bg-rose-50 rounded disabled:opacity-40">
                <FileText size={17} />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ReportsTab() {
  const qc = useQueryClient();
  const { user } = useAuthStore();
  const canWrite = ['ADMIN', 'MANAGER', 'SUPER_ADMIN'].includes(user?.role || '');
  const [rotationOrder, setRotationOrder] = useState<'rotation' | 'no-movement'>('rotation');
  const [snapMsg, setSnapMsg] = useState('');

  const valueQ = useQuery({
    queryKey: ['inventory-value'],
    queryFn: () => api.getInventoryValue(),
  });
  const historyQ = useQuery({
    queryKey: ['inventory-value-history'],
    queryFn: () => api.getInventoryValueHistory(12),
  });
  const rotationQ = useQuery({
    queryKey: ['inventory-rotation', rotationOrder],
    queryFn: () => api.getInventoryRotation(rotationOrder, 50),
  });
  const countDueQ = useQuery({
    queryKey: ['inventory-count-due'],
    queryFn: () => api.getInventoryCountDue(),
  });

  const inv = valueQ.data?.data;
  const history: any[] = historyQ.data?.data?.history || [];
  const rotation: any[] = rotationQ.data?.data?.rotation || [];
  const countDue = countDueQ.data?.data;

  const handleSnapshot = async () => {
    setSnapMsg('');
    try {
      const r = await api.takeInventorySnapshot();
      setSnapMsg(`Snapshot de ${r.data.month} guardado: $ ${money(r.data.consolidated.totalValue)}`);
      qc.invalidateQueries({ queryKey: ['inventory-value-history'] });
    } catch (e: any) {
      setSnapMsg(e?.response?.data?.message || 'No se pudo tomar el snapshot');
    }
  };

  return (
    <div className="space-y-6">
      {/* Exportación de reportes formales (§12) */}
      <ExportCatalog />

      {/* Valuación actual + snapshot manual */}
      <div className="bg-white rounded-lg shadow border p-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="font-bold text-gray-900 flex items-center gap-2">
              <TrendingUp size={18} className="text-emerald-600" /> Valuación del inventario
            </h3>
            <p className="text-xs text-gray-500 mt-0.5">
              Costo promedio ponderado × existencia · se congela mes a mes (cron día 1)
            </p>
          </div>
          <div className="flex items-center gap-4">
            <p className="text-3xl font-bold text-gray-900">
              {inv ? money(inv.consolidated.totalValue) : '—'}
            </p>
            {canWrite && (
              <button onClick={handleSnapshot}
                className="flex items-center gap-2 px-3 py-2 bg-primary text-white rounded-lg hover:bg-blue-600 text-sm">
                <Camera size={16} /> Congelar mes
              </button>
            )}
          </div>
        </div>
        {snapMsg && (
          <div className="bg-sky-50 border border-sky-200 text-sky-800 px-3 py-2 rounded text-sm mb-3">
            {snapMsg}
          </div>
        )}

        {/* Por almacén */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {(inv?.warehouses || []).map((w: any) => (
            <div key={w.warehouse_id} className="border border-gray-200 rounded-lg p-3">
              <p className="text-xs font-mono text-sky-700">{w.code}</p>
              <p className="text-sm text-gray-600 truncate">{w.name}</p>
              <p className="font-semibold text-gray-900">{money(w.total_value)}</p>
              <p className="text-xs text-gray-500">
                {num(w.total_units)} uds · {w.products_count} productos
              </p>
            </div>
          ))}
        </div>

        {/* Histórico mensual (tabla compacta) */}
        {history.length > 0 && (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-gray-500 border-b">
                  <th className="py-1.5 pr-4">Mes</th>
                  <th className="py-1.5 pr-4 text-right">Unidades</th>
                  <th className="py-1.5 pr-4 text-right">Valuación</th>
                  <th className="py-1.5 text-right">Variación</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {history.map((h, i) => {
                  const prev = i > 0 ? Number(history[i - 1].total_value) : null;
                  const delta = prev != null && prev > 0
                    ? ((Number(h.total_value) - prev) / prev) * 100 : null;
                  return (
                    <tr key={h.snapshot_month}>
                      <td className="py-1.5 pr-4">
                        {fechaMx(h.snapshot_month)}
                        {h.source === 'MANUAL' && <span className="ml-1 text-xs text-gray-400">(manual)</span>}
                      </td>
                      <td className="py-1.5 pr-4 text-right">{num(h.total_units)}</td>
                      <td className="py-1.5 pr-4 text-right font-medium">{money(h.total_value)}</td>
                      <td className={`py-1.5 text-right text-xs font-medium ${
                        delta == null ? 'text-gray-400' : delta >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}>
                        {delta == null ? '—' : `${delta >= 0 ? '+' : ''}${delta.toFixed(1)}%`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Exigencias de inventario físico */}
      <div className="bg-white rounded-lg shadow border p-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="font-bold text-gray-900 flex items-center gap-2">
              <ClipboardCheck size={18} className="text-amber-600" /> Exigencias de inventario físico
            </h3>
            <p className="text-xs text-gray-500 mt-0.5">
              Última verificación = último ajuste o carga inicial · &gt;60 días sugerido · &gt;90 días urgente
            </p>
          </div>
          {countDue?.summary && (
            <div className="flex gap-2 text-xs">
              <span className="bg-red-100 text-red-700 px-2 py-1 rounded-full font-medium">
                {countDue.summary.urgente + countDue.summary.nunca} urgentes
              </span>
              <span className="bg-amber-100 text-amber-700 px-2 py-1 rounded-full font-medium">
                {countDue.summary.sugerido} sugeridos
              </span>
              <span className="bg-emerald-100 text-emerald-700 px-2 py-1 rounded-full font-medium">
                {countDue.summary.alDia} al día
              </span>
            </div>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-gray-500 border-b">
                <th className="py-1.5 pr-4">Producto</th>
                <th className="py-1.5 pr-4">Almacén</th>
                <th className="py-1.5 pr-4 text-right">Existencia</th>
                <th className="py-1.5 pr-4 text-right">Valor</th>
                <th className="py-1.5 pr-4 text-right">Días sin verificar</th>
                <th className="py-1.5">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {(countDue?.items || []).length === 0 && (
                <tr><td colSpan={6} className="py-4 text-center text-gray-500 italic">
                  Todo el inventario está verificado recientemente. 👌 aquí aparecerán los
                  productos que exijan conteo físico.
                </td></tr>
              )}
              {(countDue?.items || []).map((it: any) => (
                <tr key={`${it.warehouse_id}-${it.product_id}`}>
                  <td className="py-1.5 pr-4">
                    <span className="font-mono text-xs text-gray-500">{it.sku}</span>{' '}
                    <span className="font-medium">{it.product_name}</span>
                  </td>
                  <td className="py-1.5 pr-4">
                    <span className="font-mono text-xs bg-sky-50 text-sky-700 px-2 py-0.5 rounded">
                      {it.warehouse_code}
                    </span>
                  </td>
                  <td className="py-1.5 pr-4 text-right">{num(it.quantity)}</td>
                  <td className="py-1.5 pr-4 text-right">{money(it.stock_value)}</td>
                  <td className="py-1.5 pr-4 text-right">
                    {it.days_since_verification >= 99999 ? '∞' : it.days_since_verification}
                  </td>
                  <td className="py-1.5">
                    <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${COUNT_BADGE[it.count_status]}`}>
                      {COUNT_LABEL[it.count_status]}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Rotación de productos */}
      <div className="bg-white rounded-lg shadow border p-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="font-bold text-gray-900 flex items-center gap-2">
              <ArrowLeftRight size={18} className="text-violet-600" /> Rotación de productos
            </h3>
            <p className="text-xs text-gray-500 mt-0.5">
              Salidas por venta 30/90 días · rotación = ventas 30d ÷ existencia · alimentará las
              órdenes automáticas (Fase 4)
            </p>
          </div>
          <div className="flex bg-gray-200/70 rounded-lg p-1 text-sm">
            <button onClick={() => setRotationOrder('rotation')}
              className={`px-3 py-1 rounded-md font-medium ${rotationOrder === 'rotation' ? 'bg-white shadow-sm' : 'text-gray-600'}`}>
              Mayor rotación
            </button>
            <button onClick={() => setRotationOrder('no-movement')}
              className={`px-3 py-1 rounded-md font-medium ${rotationOrder === 'no-movement' ? 'bg-white shadow-sm' : 'text-gray-600'}`}>
              Sin movimiento
            </button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-gray-500 border-b">
                <th className="py-1.5 pr-4">Producto</th>
                <th className="py-1.5 pr-4 text-right">Existencia</th>
                <th className="py-1.5 pr-4 text-right">Ventas 30d</th>
                <th className="py-1.5 pr-4 text-right">Ventas 90d</th>
                <th className="py-1.5 pr-4 text-right">Rotación 30d</th>
                <th className="py-1.5 pr-4 text-right">Días de stock</th>
                <th className="py-1.5 text-right">Sin movimiento</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rotation.length === 0 && (
                <tr><td colSpan={7} className="py-4 text-center text-gray-500 italic">
                  Sin datos de rotación — se calculará con las salidas por venta (Fase 3).
                </td></tr>
              )}
              {rotation.map((r: any) => (
                <tr key={r.product_id}>
                  <td className="py-1.5 pr-4">
                    <span className="font-mono text-xs text-gray-500">{r.sku}</span>{' '}
                    <span className="font-medium">{r.name}</span>
                  </td>
                  <td className="py-1.5 pr-4 text-right">{num(r.total_qty)}</td>
                  <td className="py-1.5 pr-4 text-right">{num(r.qty_out_30)}</td>
                  <td className="py-1.5 pr-4 text-right">{num(r.qty_out_90)}</td>
                  <td className="py-1.5 pr-4 text-right font-medium">
                    {r.rotation_30d != null ? Number(r.rotation_30d).toFixed(2) : '—'}
                  </td>
                  <td className="py-1.5 pr-4 text-right">
                    {r.days_of_stock != null ? num(r.days_of_stock) : '—'}
                  </td>
                  <td className="py-1.5 text-right text-xs text-gray-500">
                    {r.days_without_movement != null ? `${r.days_without_movement} días` : 'nunca'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ================================ MODALES ================================ */

function ModalShell({ title, icon, children, onClose }: {
  title: string; icon: React.ReactNode; children: React.ReactNode; onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg shadow-2xl w-full max-w-md">
        <div className="flex items-center justify-between p-5 border-b">
          <div className="flex items-center gap-3">
            {icon}
            <h2 className="font-bold">{title}</h2>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-gray-100 rounded">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

function ProductHeader({ row }: { row: StockRow }) {
  return (
    <div className="bg-gray-50 rounded-lg p-3 text-sm">
      <p className="font-medium">{row.product_name}</p>
      <p className="text-gray-500 text-xs mt-0.5">
        <span className="font-mono">{row.sku}</span> · {row.warehouse_code} — {row.warehouse_name} ·
        existencia actual: <span className="font-semibold text-gray-700">{num(row.quantity)}</span>
      </p>
    </div>
  );
}

function AdjustModal({ row, onClose, onSaved }: {
  row: StockRow; onClose: () => void; onSaved: () => void;
}) {
  /* Dos cosas distintas sobre el mismo renglón, en la misma ventana: MOVER
   * existencia y FIJAR sus límites. Antes los límites vivían detrás de un
   * triángulo de advertencia en la lista —un icono que no dice "definir
   * mínimo"— y por eso nadie los encontraba. Van en pestañas separadas y no
   * mezclados: confundirlos movería inventario cuando sólo se quería cambiar
   * un número. */
  const [pestana, setPestana] = useState<'movimiento' | 'limites'>('movimiento');
  const [minimo, setMinimo] = useState(String(row.stock_minimum ?? 0));
  const [maximo, setMaximo] = useState(String(row.stock_maximum ?? 0));

  const [direction, setDirection] = useState<'IN' | 'OUT'>('IN');
  const [typed, setTyped] = useState('');
  const [quantity, setQuantity] = useState('');
  const [unitCost, setUnitCost] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const guardarLimites = async () => {
    setError('');
    const mn = Number(minimo);
    const mx = Number(maximo);
    if (mn < 0 || mx < 0) { setError('Mínimo y máximo no pueden ser negativos'); return; }
    if (mx > 0 && mx < mn) { setError('El máximo no puede ser menor que el mínimo'); return; }
    setSaving(true);
    try {
      await api.setStockLimits({
        productId: row.product_id,
        warehouseId: row.warehouse_id,
        stockMinimum: mn,
        stockMaximum: mx,
      });
      onSaved();
    } catch (e: any) {
      setError(e?.response?.data?.message || 'No se pudieron guardar los límites');
    } finally { setSaving(false); }
  };

  const handleSave = async () => {
    setError('');
    const qty = Number(quantity);
    if (!qty || qty <= 0) { setError('Cantidad inválida'); return; }
    if (!reason.trim()) { setError('El motivo es obligatorio en ajustes'); return; }
    setSaving(true);
    try {
      await api.adjustInventory({
        productId: row.product_id,
        warehouseId: row.warehouse_id,
        direction: typed ? undefined : direction,
        movementType: (typed || undefined) as any,
        quantity: qty,
        unitCost: unitCost ? Number(unitCost) : undefined,
        reason: reason.trim(),
      });
      onSaved();
    } catch (e: any) {
      setError(e?.response?.data?.message || 'No se pudo aplicar el ajuste');
    } finally {
      setSaving(false);
    }
  };

  const isOut = typed !== '' ? typed !== 'CUSTOMER_RETURN' : direction === 'OUT';

  return (
    <ModalShell title="Ajuste manual de inventario" onClose={onClose}
      icon={<div className="w-10 h-10 bg-emerald-100 rounded-lg flex items-center justify-center">
        <SlidersHorizontal className="text-emerald-700" size={20} /></div>}>
      <div className="p-5 space-y-4">
        {error && <div className="bg-rose-50 border border-rose-200 text-rose-700 px-3 py-2 rounded text-sm">{error}</div>}
        <ProductHeader row={row} />

        {/* Qué se va a hacer con este renglón. */}
        <div className="flex gap-1 p-1 bg-gray-100 rounded-lg">
          <button onClick={() => setPestana('movimiento')}
            className={`flex-1 px-3 py-1.5 rounded-md text-sm font-medium ${
              pestana === 'movimiento' ? 'bg-white shadow-sm text-gray-900' : 'text-gray-600 hover:text-gray-900'
            }`}>
            Mover existencia
          </button>
          <button onClick={() => setPestana('limites')}
            className={`flex-1 px-3 py-1.5 rounded-md text-sm font-medium ${
              pestana === 'limites' ? 'bg-white shadow-sm text-gray-900' : 'text-gray-600 hover:text-gray-900'
            }`}>
            Mínimo y máximo
          </button>
        </div>

        {pestana === 'limites' ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Mínimo</label>
                <input type="number" min="0" step="any" value={minimo}
                  onChange={(e) => setMinimo(e.target.value)} className="input" autoFocus />
                <p className="text-xs text-gray-500 mt-1">
                  Por debajo de esto, el producto aparece en Faltantes.
                </p>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Máximo</label>
                <input type="number" min="0" step="any" value={maximo}
                  onChange={(e) => setMaximo(e.target.value)} className="input" />
                <p className="text-xs text-gray-500 mt-1">
                  Hasta dónde reponer. Es la base de la cantidad sugerida al comprar.
                </p>
              </div>
            </div>
            {/* Se dice que es POR ALMACÉN porque no es evidente: el mismo
                producto puede llevar mínimos distintos en cada bodega, y quien
                lo captura creyendo que aplica a todas se lleva una sorpresa. */}
            <p className="text-xs text-gray-500 bg-gray-50 border border-gray-200 rounded p-2">
              Estos límites son de <b>{row.product_name}</b> en <b>{row.warehouse_code}</b>.
              Otro almacén puede tener los suyos.
            </p>
            {Number(minimo) === 0 && (
              <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded p-2">
                Con el mínimo en 0, este producto sólo aparecerá en Faltantes cuando
                llegue a cero. Ponle un número si quieres que avise antes.
              </p>
            )}
          </>
        ) : (
        <>
        <div className="grid grid-cols-2 gap-2">
          <button onClick={() => { setDirection('IN'); setTyped(''); }}
            className={`flex items-center justify-center gap-2 px-3 py-2 rounded-lg border text-sm font-medium ${
              !typed && direction === 'IN'
                ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                : 'border-gray-200 text-gray-600 hover:bg-gray-50'
            }`}>
            <PackagePlus size={16} /> Entrada (+)
          </button>
          <button onClick={() => { setDirection('OUT'); setTyped(''); }}
            className={`flex items-center justify-center gap-2 px-3 py-2 rounded-lg border text-sm font-medium ${
              !typed && direction === 'OUT'
                ? 'border-rose-500 bg-rose-50 text-rose-700'
                : 'border-gray-200 text-gray-600 hover:bg-gray-50'
            }`}>
            <PackageMinus size={16} /> Salida (−)
          </button>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Movimiento tipificado (opcional)</label>
          <select value={typed} onChange={(e) => setTyped(e.target.value)} className="input">
            <option value="">— Ajuste genérico —</option>
            <option value="CUSTOMER_RETURN">Devolución de cliente (+) · p.ej. nota de crédito</option>
            <option value="SUPPLIER_RETURN">Devolución a proveedor (−)</option>
            <option value="SHRINKAGE">Merma (−)</option>
            <option value="THEFT">Robo o pérdida (−)</option>
            <option value="DAMAGED">Producto dañado (−)</option>
          </select>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Cantidad *</label>
            <input type="number" min="0" step="any" value={quantity}
              onChange={(e) => setQuantity(e.target.value)} className="input" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Costo unitario {isOut ? '(n/a en salidas)' : ''}
            </label>
            <input type="number" min="0" step="any" value={unitCost} disabled={isOut}
              onChange={(e) => setUnitCost(e.target.value)}
              placeholder={String(row.avg_cost ?? 0)} className="input disabled:bg-gray-100" />
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Motivo * (queda en el kardex)</label>
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2}
            placeholder="Ej. conteo físico, corrección de captura, merma por caducidad…" className="input" />
        </div>
        </>
        )}
      </div>
      <div className="flex justify-end gap-3 p-5 border-t bg-gray-50">
        <button onClick={onClose} className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded-lg">Cancelar</button>
        {/* El botón dice lo que va a hacer. Un "Guardar" genérico en una
            ventana que puede mover inventario es justo donde no conviene la
            ambigüedad. */}
        <button onClick={pestana === 'limites' ? guardarLimites : handleSave} disabled={saving}
          className="px-4 py-2 bg-primary text-white rounded-lg hover:bg-blue-600 disabled:opacity-50">
          {saving ? 'Guardando…' : pestana === 'limites' ? 'Guardar límites' : 'Aplicar ajuste'}
        </button>
      </div>
    </ModalShell>
  );
}

function TransferModal({ row, warehouses, onClose, onSaved }: {
  row: StockRow; warehouses: any[]; onClose: () => void; onSaved: () => void;
}) {
  const [toId, setToId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const targets = warehouses.filter((w) => w.id !== row.warehouse_id && w.is_active);

  const handleSave = async () => {
    setError('');
    const qty = Number(quantity);
    if (!toId) { setError('Selecciona el almacén destino'); return; }
    if (!qty || qty <= 0) { setError('Cantidad inválida'); return; }
    if (qty > Number(row.quantity)) {
      setError(`Existencia insuficiente: disponible ${num(row.quantity)}`); return;
    }
    setSaving(true);
    try {
      await api.transferInventory({
        productId: row.product_id,
        warehouseFromId: row.warehouse_id,
        warehouseToId: toId,
        quantity: qty,
        reason: reason.trim() || undefined,
      });
      onSaved();
    } catch (e: any) {
      setError(e?.response?.data?.message || 'No se pudo realizar el traspaso');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell title="Traspaso entre almacenes" onClose={onClose}
      icon={<div className="w-10 h-10 bg-violet-100 rounded-lg flex items-center justify-center">
        <ArrowLeftRight className="text-violet-700" size={20} /></div>}>
      <div className="p-5 space-y-4">
        {error && <div className="bg-rose-50 border border-rose-200 text-rose-700 px-3 py-2 rounded text-sm">{error}</div>}
        <ProductHeader row={row} />

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Almacén destino *</label>
          <select value={toId} onChange={(e) => setToId(e.target.value)} className="input">
            <option value="">— Selecciona —</option>
            {targets.map((w) => (
              <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
            ))}
          </select>
          {targets.length === 0 && (
            <p className="text-xs text-amber-600 mt-1">
              No hay otro almacén activo — crea uno en la pantalla Almacenes.
            </p>
          )}
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Cantidad *</label>
          <input type="number" min="0" step="any" value={quantity}
            onChange={(e) => setQuantity(e.target.value)} className="input" />
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Motivo</label>
          <input value={reason} onChange={(e) => setReason(e.target.value)}
            placeholder="Ej. reabasto sucursal norte" className="input" />
        </div>

        <p className="text-xs text-gray-500">
          El traspaso es atómico: salida y entrada quedan ligadas en el kardex y el costo
          promedio viaja con la mercancía.
        </p>
      </div>
      <div className="flex justify-end gap-3 p-5 border-t bg-gray-50">
        <button onClick={onClose} className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded-lg">Cancelar</button>
        <button onClick={handleSave} disabled={saving || targets.length === 0}
          className="px-4 py-2 bg-primary text-white rounded-lg hover:bg-blue-600 disabled:opacity-50">
          {saving ? 'Traspasando…' : 'Traspasar'}
        </button>
      </div>
    </ModalShell>
  );
}

function LimitsModal({ row, onClose, onSaved }: {
  row: StockRow; onClose: () => void; onSaved: () => void;
}) {
  const [minimum, setMinimum] = useState(String(row.stock_minimum ?? 0));
  const [maximum, setMaximum] = useState(String(row.stock_maximum ?? 0));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleSave = async () => {
    setError('');
    const mn = Number(minimum); const mx = Number(maximum);
    if (mn < 0 || mx < 0) { setError('Los valores no pueden ser negativos'); return; }
    if (mx > 0 && mx < mn) { setError('El máximo no puede ser menor que el mínimo'); return; }
    setSaving(true);
    try {
      await api.setStockLimits({
        productId: row.product_id,
        warehouseId: row.warehouse_id,
        stockMinimum: mn,
        stockMaximum: mx,
      });
      onSaved();
    } catch (e: any) {
      setError(e?.response?.data?.message || 'No se pudieron guardar los límites');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell title="Mínimo y máximo por almacén" onClose={onClose}
      icon={<div className="w-10 h-10 bg-amber-100 rounded-lg flex items-center justify-center">
        <AlertTriangle className="text-amber-700" size={20} /></div>}>
      <div className="p-5 space-y-4">
        {error && <div className="bg-rose-50 border border-rose-200 text-rose-700 px-3 py-2 rounded text-sm">{error}</div>}
        <ProductHeader row={row} />
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Mínimo</label>
            <input type="number" min="0" step="any" value={minimum}
              onChange={(e) => setMinimum(e.target.value)} className="input" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Máximo</label>
            <input type="number" min="0" step="any" value={maximum}
              onChange={(e) => setMaximum(e.target.value)} className="input" />
          </div>
        </div>
        <p className="text-xs text-gray-500">
          El semáforo y las alertas preventivas (próximas fases) usan estos límites por almacén.
        </p>
      </div>
      <div className="flex justify-end gap-3 p-5 border-t bg-gray-50">
        <button onClick={onClose} className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded-lg">Cancelar</button>
        <button onClick={handleSave} disabled={saving}
          className="px-4 py-2 bg-primary text-white rounded-lg hover:bg-blue-600 disabled:opacity-50">
          {saving ? 'Guardando…' : 'Guardar'}
        </button>
      </div>
    </ModalShell>
  );
}
