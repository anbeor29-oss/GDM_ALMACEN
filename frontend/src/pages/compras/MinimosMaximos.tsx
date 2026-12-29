/**
 * Mínimos y máximos — revisar y corregir, en una sola tabla, los límites de
 * cada producto en cada almacén.
 *
 * POR QUÉ AQUÍ Y NO SÓLO EN EXISTENCIAS
 * En Existencias el mínimo se cambia de uno en uno, abriendo una ventana. Quien
 * prepara las compras necesita lo contrario: ver todos, encontrar los que no
 * tienen mínimo (que NUNCA saldrán en Faltantes) y corregir varios de corrido.
 *
 * NADA SE SUGIERE SOLO: el mínimo depende de cuánto se vende y de cuánto tarda
 * el proveedor, y eso lo sabe quien compra. La pantalla sólo señala los huecos.
 */
import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Save, Search, AlertTriangle, CheckCircle2 } from 'lucide-react';
import api from '@/services/api';
import { claseOpcion } from '@/utils/coloresOpciones';
import { BarraNivel, COLOR_SITUACION, situacionLocal } from './BarraNivel';
import { CargaMasivaMinMax } from './CargaMasivaMinMax';

const cant = (n: any) => Number(n || 0).toLocaleString('es-MX', { maximumFractionDigits: 3 });

type Filtro = 'todos' | 'sin-minimo' | 'bajo' | 'sin-maximo';
const FILTROS: Array<{ k: Filtro; texto: string }> = [
  { k: 'todos', texto: 'Todos' },
  { k: 'sin-minimo', texto: 'Sin mínimo' },
  { k: 'bajo', texto: 'En o bajo el mínimo' },
  { k: 'sin-maximo', texto: 'Sin máximo' },
];

export function MinimosMaximos() {
  const qc = useQueryClient();
  const [busca, setBusca] = useState('');
  const [almacen, setAlmacen] = useState('');
  const [filtro, setFiltro] = useState<Filtro>('todos');
  const [cambios, setCambios] = useState<Record<string, { min: string; max: string }>>({});
  const [guardando, setGuardando] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  const stockQ = useQuery({
    queryKey: ['stock-minmax'],
    queryFn: () => api.getInventoryStock({ limit: 500 }),
  });
  const filas: any[] = (stockQ.data as any)?.data?.stock ?? [];
  const total: number = (stockQ.data as any)?.data?.total ?? 0;

  const almacenes = useMemo(() => {
    const m = new Map<string, string>();
    filas.forEach((f) => m.set(f.warehouse_id, `${f.warehouse_code} · ${f.warehouse_name}`));
    return Array.from(m.entries());
  }, [filas]);

  const id = (f: any) => `${f.warehouse_id}|${f.product_id}`;
  const valor = (f: any, campo: 'min' | 'max') => {
    const c = cambios[id(f)];
    if (c) return c[campo];
    return String(Number(campo === 'min' ? f.stock_minimum : f.stock_maximum) || 0);
  };

  const sinMinimo = filas.filter((f) => !(Number(f.stock_minimum) > 0)).length;
  const bajo = filas.filter((f) => Number(f.stock_minimum) > 0 && Number(f.quantity) <= Number(f.stock_minimum)).length;

  const visibles = filas.filter((f) => {
    if (almacen && f.warehouse_id !== almacen) return false;
    const t = busca.trim().toLowerCase();
    if (t && !`${f.sku} ${f.product_name} ${f.barcode || ''}`.toLowerCase().includes(t)) return false;
    if (filtro === 'sin-minimo') return !(Number(f.stock_minimum) > 0);
    if (filtro === 'sin-maximo') return !(Number(f.stock_maximum) > 0);
    if (filtro === 'bajo') return Number(f.stock_minimum) > 0 && Number(f.quantity) <= Number(f.stock_minimum);
    return true;
  });

  const pendientes = Object.entries(cambios).filter(([k, c]) => {
    const f = filas.find((x) => id(x) === k);
    return f && (Number(c.min) !== Number(f.stock_minimum) || Number(c.max) !== Number(f.stock_maximum));
  });

  const errorDe = (c: { min: string; max: string }) => {
    const mn = Number(c.min); const mx = Number(c.max);
    if (!Number.isFinite(mn) || !Number.isFinite(mx) || mn < 0 || mx < 0) return 'No puede ser negativo';
    if (mx > 0 && mx < mn) return 'El máximo es menor que el mínimo';
    return '';
  };

  const guardar = async () => {
    setMsg(''); setError('');
    const malos = pendientes.filter(([, c]) => errorDe(c));
    if (malos.length) { setError(`Hay ${malos.length} renglón(es) con un error; corrígelos antes de guardar.`); return; }
    setGuardando(true);
    let ok = 0; const fallas: string[] = [];
    for (const [k, c] of pendientes) {
      const [warehouseId, productId] = k.split('|');
      try {
        await api.setStockLimits({ warehouseId, productId, stockMinimum: Number(c.min), stockMaximum: Number(c.max) });
        ok++;
      } catch (e: any) {
        const f = filas.find((x) => id(x) === k);
        fallas.push(`${f?.sku || productId}: ${e?.response?.data?.message || e.message}`);
      }
    }
    setGuardando(false);
    if (ok) setMsg(`Se guardaron ${ok} renglón(es).`);
    if (fallas.length) setError(`No se guardaron: ${fallas.join(' · ')}`);
    setCambios({});
    qc.invalidateQueries({ queryKey: ['stock-minmax'] });
    qc.invalidateQueries({ queryKey: ['faltantes'] });
  };

  return (
    <div className="space-y-4">
      {/* Los dos huecos que importan, en grande: sin mínimo no hay aviso. */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <button onClick={() => setFiltro('todos')}
          className="text-left bg-white border border-slate-200 rounded-xl p-4 hover:border-blue-300">
          <p className="text-xs text-slate-500">Productos por almacén</p>
          <p className="text-3xl font-bold text-slate-800">{total}</p>
          {total > filas.length && <p className="text-[11px] text-amber-700">Se muestran los primeros {filas.length}.</p>}
        </button>
        <button onClick={() => setFiltro('sin-minimo')}
          className="text-left bg-white border border-slate-200 rounded-xl p-4 hover:border-blue-300">
          <p className="text-xs text-slate-500">Sin mínimo configurado</p>
          <p className="text-3xl font-bold text-slate-500">{sinMinimo}</p>
          <p className="text-[11px] text-slate-500">Nunca avisarán que se están acabando.</p>
        </button>
        <button onClick={() => setFiltro('bajo')}
          className="text-left bg-white border border-slate-200 rounded-xl p-4 hover:border-blue-300">
          <p className="text-xs text-slate-500">En o bajo el mínimo</p>
          <p className="text-3xl font-bold text-amber-600">{bajo}</p>
          <p className="text-[11px] text-slate-500">Ya deberían estar en una orden.</p>
        </button>
      </div>

      <CargaMasivaMinMax onAplicado={() => { qc.invalidateQueries({ queryKey: ['stock-minmax'] }); qc.invalidateQueries({ queryKey: ['faltantes'] }); }} />

      <div className="flex flex-wrap items-center gap-2">
        {FILTROS.map((f, i) => (
          <button key={f.k} onClick={() => setFiltro(f.k)} className={claseOpcion(i, filtro === f.k)}>{f.texto}</button>
        ))}
        <div className="relative ml-auto">
          <Search size={14} className="absolute left-2 top-2.5 text-slate-400" />
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar SKU o nombre"
            className="pl-7 pr-2 py-1.5 border border-slate-300 rounded-lg text-sm w-56" />
        </div>
        {almacenes.length > 1 && (
          <select value={almacen} onChange={(e) => setAlmacen(e.target.value)}
            className="border border-slate-300 rounded-lg px-2 py-1.5 text-sm">
            <option value="">Todos los almacenes</option>
            {almacenes.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
          </select>
        )}
      </div>

      {error && (
        <div className="flex gap-2 bg-rose-50 border border-rose-200 text-rose-700 px-3 py-2 rounded text-sm">
          <AlertTriangle size={16} className="shrink-0 mt-0.5" /><span>{error}</span>
        </div>
      )}
      {msg && (
        <div className="flex gap-2 bg-emerald-50 border border-emerald-200 text-emerald-800 px-3 py-2 rounded text-sm">
          <CheckCircle2 size={16} className="shrink-0 mt-0.5" /><span>{msg}</span>
        </div>
      )}

      {stockQ.isLoading && <p className="text-center text-slate-400 py-8"><Loader2 className="inline animate-spin" size={18} /> Cargando existencias…</p>}
      {stockQ.isError && (
        <p className="text-rose-700 text-sm">No se pudieron leer las existencias. {(stockQ.error as any)?.response?.data?.message || ''}</p>
      )}

      {!stockQ.isLoading && visibles.length === 0 && !stockQ.isError && (
        <p className="text-center text-slate-500 py-8">No hay productos con ese filtro.</p>
      )}

      {visibles.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-600">
              <tr>
                <th className="text-left px-3 py-2">Producto</th>
                <th className="text-left px-3 py-2">Almacén</th>
                <th className="text-right px-3 py-2">Hay</th>
                <th className="text-left px-3 py-2">Nivel</th>
                <th className="text-right px-3 py-2">Mínimo</th>
                <th className="text-right px-3 py-2">Máximo</th>
              </tr>
            </thead>
            <tbody>
              {visibles.map((f) => {
                const k = id(f);
                const c = { min: valor(f, 'min'), max: valor(f, 'max') };
                const err = cambios[k] ? errorDe(c) : '';
                const sit = situacionLocal(Number(f.quantity), Number(c.min) || 0);
                const editado = !!cambios[k];
                const poner = (campo: 'min' | 'max', v: string) =>
                  setCambios((s) => ({ ...s, [k]: { ...c, [campo]: v } }));
                return (
                  <tr key={k} className={`border-t border-slate-100 ${editado ? 'bg-blue-50/40' : ''}`}>
                    <td className="px-3 py-2">
                      <span className="font-mono text-xs text-slate-500 mr-2">{f.sku}</span>{f.product_name}
                      {err && <p className="text-[11px] text-rose-600">{err}</p>}
                    </td>
                    <td className="px-3 py-2 text-xs text-slate-500">{f.warehouse_code}</td>
                    <td className="px-3 py-2 text-right font-mono">{cant(f.quantity)}</td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-2">
                        <BarraNivel existencia={Number(f.quantity)} minimo={Number(c.min) || 0} maximo={Number(c.max) || 0} situacion={sit} />
                        {Number(c.min) > 0 && (
                          <span className={`text-[10px] px-1.5 py-0.5 rounded ${COLOR_SITUACION[sit].pastilla}`}>{COLOR_SITUACION[sit].texto}</span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <input type="number" min="0" step="any" value={c.min} onChange={(e) => poner('min', e.target.value)}
                        className={`w-20 px-2 py-1 border rounded text-right font-mono ${!(Number(c.min) > 0) ? 'border-amber-300 bg-amber-50' : 'border-slate-300'}`} />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <input type="number" min="0" step="any" value={c.max} onChange={(e) => poner('max', e.target.value)}
                        className="w-20 px-2 py-1 border border-slate-300 rounded text-right font-mono" />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {pendientes.length > 0 && (
        <div className="sticky bottom-0 bg-white border-t border-slate-200 py-3 flex items-center justify-between">
          <p className="text-sm text-slate-600"><b>{pendientes.length}</b> renglón(es) con cambios sin guardar.</p>
          <div className="flex gap-2">
            <button onClick={() => setCambios({})} className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-lg text-sm">Descartar</button>
            <button onClick={guardar} disabled={guardando}
              className="inline-flex items-center gap-2 px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white rounded-lg text-sm font-medium">
              {guardando ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Guardar cambios
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default MinimosMaximos;
