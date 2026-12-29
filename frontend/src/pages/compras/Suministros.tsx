/**
 * Suministros — las compras del centro de trabajo que NO pasan por almacén.
 *
 * Café, azúcar, vasos, hojas, plumas, cloro, papel de baño, el botiquín. Se
 * acaban cada semana y nadie lleva la cuenta hasta que ya no hay. No son
 * mercancía (no se venden ni se producen), así que no se dan de alta como
 * productos: ensuciarían la valuación, el conteo físico y el Anexo 24.
 *
 * CÓMO SE USA
 *   1. Se da de alta cada suministro con su mínimo y su máximo.
 *   2. De vez en cuando se CUENTA lo que hay (la casilla «Hay» se escribe; no
 *      se descuenta solo: nadie da de baja cada sobre de azúcar).
 *   3. Lo que está bajo el mínimo se marca y se generan los pedidos, uno por
 *      proveedor.
 *   4. Cuando llega, «Llegó» suma lo pedido a la existencia.
 *
 * NO GENERA PÓLIZA: el gasto entra por la factura del proveedor.
 */
import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Loader2, Plus, Pencil, Archive, ShoppingCart, Truck, PackageCheck, X, AlertTriangle, CheckCircle2,
} from 'lucide-react';
import api from '@/services/api';
import { claseOpcion } from '@/utils/coloresOpciones';
import { avisar, confirmar } from '@/utils/avisos';
import { ComboBuscable } from '@/components/ComboBuscable';
import { momentoMx } from '@/utils/fecha';
import { BarraNivel, COLOR_SITUACION, Situacion } from './BarraNivel';

const money = (n: any) =>
  Number(n || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const cant = (n: any) => Number(n || 0).toLocaleString('es-MX', { maximumFractionDigits: 3 });

export const CATEGORIAS: Array<{ k: string; texto: string; icono: string }> = [
  { k: 'CAFETERIA', texto: 'Cafetería', icono: '☕' },
  { k: 'PAPELERIA', texto: 'Papelería', icono: '📎' },
  { k: 'LIMPIEZA',  texto: 'Limpieza',  icono: '🧹' },
  { k: 'HIGIENE',   texto: 'Higiene',   icono: '🧻' },
  { k: 'BOTIQUIN',  texto: 'Botiquín',  icono: '🩹' },
  { k: 'OTRO',      texto: 'Otros',     icono: '📦' },
];
const CAT = Object.fromEntries(CATEGORIAS.map((c) => [c.k, c]));

/** Una lista para no arrancar en blanco: sólo NOMBRES, sin cantidades. El
 *  mínimo y el máximo los pone quien conoce el consumo de su oficina. */
const COMUNES: Array<[string, string, string]> = [
  ['Café molido', 'CAFETERIA', 'kg'], ['Azúcar', 'CAFETERIA', 'kg'], ['Sustituto de crema', 'CAFETERIA', 'frasco'],
  ['Vasos desechables', 'CAFETERIA', 'paquete'], ['Agua en garrafón', 'CAFETERIA', 'garrafón'],
  ['Hojas tamaño carta', 'PAPELERIA', 'paquete'], ['Plumas', 'PAPELERIA', 'caja'], ['Folders', 'PAPELERIA', 'paquete'],
  ['Tóner o tinta de impresora', 'PAPELERIA', 'pieza'],
  ['Cloro', 'LIMPIEZA', 'litro'], ['Detergente', 'LIMPIEZA', 'kg'], ['Bolsas para basura', 'LIMPIEZA', 'paquete'],
  ['Papel higiénico', 'HIGIENE', 'paquete'], ['Jabón para manos', 'HIGIENE', 'litro'], ['Toallas de papel', 'HIGIENE', 'paquete'],
  ['Gasas y vendas', 'BOTIQUIN', 'pieza'],
];

const ESTADO: Record<string, { texto: string; clase: string }> = {
  PENDIENTE: { texto: 'Por pedir',  clase: 'bg-amber-100 text-amber-800' },
  PEDIDO:    { texto: 'Pedido',     clase: 'bg-sky-100 text-sky-800' },
  RECIBIDO:  { texto: 'Recibido',   clase: 'bg-emerald-100 text-emerald-800' },
  CANCELADO: { texto: 'Cancelado',  clase: 'bg-slate-100 text-slate-500' },
};

export function Suministros() {
  const qc = useQueryClient();
  const [categoria, setCategoria] = useState('');
  const [marcados, setMarcados] = useState<Record<string, boolean>>({});
  const [cantidades, setCantidades] = useState<Record<string, string>>({});
  const [conteo, setConteo] = useState<Record<string, string>>({});
  const [editando, setEditando] = useState<any | null>(null);
  const [verCerrados, setVerCerrados] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [trabajando, setTrabajando] = useState(false);

  const sQ = useQuery({ queryKey: ['suministros'], queryFn: () => api.getSuministros() });
  const pQ = useQuery({ queryKey: ['suministros-pedidos', verCerrados], queryFn: () => api.getPedidosSuministros(verCerrados) });
  const supsQ = useQuery({ queryKey: ['suppliers-suministros'], queryFn: () => api.listSuppliers({ limit: 500 }) });
  const filas: any[] = (sQ.data as any)?.data?.suministros ?? [];
  const pedidos: any[] = (pQ.data as any)?.data?.pedidos ?? [];
  const proveedores: any[] = (supsQ.data as any)?.data?.suppliers ?? [];

  const refrescar = () => {
    qc.invalidateQueries({ queryKey: ['suministros'] });
    qc.invalidateQueries({ queryKey: ['suministros-pedidos'] });
  };

  const cuenta = (s: Situacion) => filas.filter((f) => f.situacion === s).length;
  const porCategoria = useMemo(() => {
    const m: Record<string, { total: number; urgentes: number }> = {};
    for (const f of filas) {
      m[f.categoria] ??= { total: 0, urgentes: 0 };
      m[f.categoria].total++;
      if (f.situacion === 'agotado' || f.situacion === 'bajo') m[f.categoria].urgentes++;
    }
    return m;
  }, [filas]);

  const visibles = filas.filter((f) => !categoria || f.categoria === categoria);
  const cantidadDe = (f: any) => {
    const v = cantidades[f.id];
    return v !== undefined ? Number(v) || 0 : Number(f.sugerido) || 0;
  };
  const seleccionados = filas.filter((f) => marcados[f.id] && cantidadDe(f) > 0);
  const totalEstimado = seleccionados.reduce((a, f) => a + cantidadDe(f) * (Number(f.ultimo_precio) || 0), 0);
  const nProveedores = new Set(seleccionados.map((f) => f.proveedor_id || '')).size;

  const guardarConteo = async (f: any) => {
    const v = conteo[f.id];
    if (v === undefined || Number(v) === Number(f.existencia)) return;
    if (!(Number(v) >= 0)) { avisar('La existencia no puede ser negativa'); return; }
    try {
      await api.editarSuministro(f.id, { existencia: Number(v) });
      setConteo((s) => { const n = { ...s }; delete n[f.id]; return n; });
      refrescar();
    } catch (e: any) {
      avisar(e?.response?.data?.message || 'No se pudo guardar el conteo');
    }
  };

  const generar = async () => {
    setMsg(''); setError(''); setTrabajando(true);
    try {
      const r: any = await api.crearPedidosSuministros(
        seleccionados.map((f) => ({ suministroId: f.id, cantidad: cantidadDe(f) })));
      const folios = (r?.data?.pedidos || []).map((p: any) => `SUM-${p.folio}`);
      setMsg(`Se generaron ${folios.length} pedido(s): ${folios.join(', ')}`);
      setMarcados({}); setCantidades({});
      refrescar();
    } catch (e: any) {
      setError(e?.response?.data?.message || 'No se pudieron generar los pedidos');
    } finally { setTrabajando(false); }
  };

  const cambiarEstado = async (p: any, estado: string) => {
    if (estado === 'RECIBIDO') {
      const lista = (p.items || []).map((i: any) => `${cant(i.cantidad)} ${i.unidad} de ${i.nombre}`).join(', ');
      if (!await confirmar(`¿Llegó el pedido SUM-${p.folio}? Se sumará a la existencia: ${lista}.`)) return;
    }
    if (estado === 'CANCELADO' && !await confirmar(`¿Cancelar el pedido SUM-${p.folio}? No se puede reabrir.`)) return;
    try {
      await api.estadoPedidoSuministros(p.id, estado);
      refrescar();
    } catch (e: any) {
      avisar(e?.response?.data?.message || 'No se pudo cambiar el pedido');
    }
  };

  const archivar = async (f: any) => {
    if (!await confirmar(`¿Quitar «${f.nombre}» de la lista? Los pedidos anteriores lo conservan.`)) return;
    try { await api.archivarSuministro(f.id); refrescar(); }
    catch (e: any) { avisar(e?.response?.data?.message || 'No se pudo quitar'); }
  };

  const cargarComunes = async () => {
    if (!await confirmar(`Se agregarán ${COMUNES.length} suministros comunes, sin mínimo ni máximo: luego les pones los tuyos y quitas los que no uses. ¿Continuar?`)) return;
    setTrabajando(true);
    let ok = 0;
    for (const [nombre, categoria, unidad] of COMUNES) {
      try { await api.crearSuministro({ nombre, categoria, unidad }); ok++; } catch { /* ya existía */ }
    }
    setTrabajando(false);
    setMsg(`Se agregaron ${ok} suministro(s). Ponles su mínimo y su máximo.`);
    refrescar();
  };

  return (
    <div className="space-y-5">
      {/* ── Tablero: cuántos faltan y de qué ── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {([
          ['agotado', 'Se acabaron'], ['bajo', 'Bajo el mínimo'], ['cerca', 'Por acabarse'],
        ] as Array<[Situacion, string]>).map(([s, t]) => (
          <div key={s} className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="flex items-center gap-2">
              <span className={`w-2.5 h-2.5 rounded-full ${COLOR_SITUACION[s].barra}`} />
              <p className="text-xs text-slate-500">{t}</p>
            </div>
            <p className="text-3xl font-bold text-slate-800 mt-1">{cuenta(s)}</p>
          </div>
        ))}
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center gap-2"><Truck size={14} className="text-sky-600" /><p className="text-xs text-slate-500">Pedidos abiertos</p></div>
          <p className="text-3xl font-bold text-slate-800 mt-1">
            {pedidos.filter((p) => p.estado === 'PENDIENTE' || p.estado === 'PEDIDO').length}
          </p>
        </div>
      </div>

      {/* ── Categorías ── */}
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => setCategoria('')} className={claseOpcion(0, categoria === '')}>Todas ({filas.length})</button>
        {CATEGORIAS.map((c, i) => {
          const d = porCategoria[c.k];
          return (
            <button key={c.k} onClick={() => setCategoria(c.k)} className={claseOpcion(i + 1, categoria === c.k)}>
              {c.icono} {c.texto} {d ? `(${d.total})` : ''}
              {d?.urgentes ? <span className="ml-1 px-1.5 rounded-full bg-rose-600 text-white text-[10px]">{d.urgentes}</span> : null}
            </button>
          );
        })}
        <button onClick={() => setEditando({ categoria: categoria || 'CAFETERIA', unidad: 'pieza' })}
          className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-medium">
          <Plus size={15} /> Agregar suministro
        </button>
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

      {sQ.isLoading && <p className="text-center text-slate-400 py-8"><Loader2 className="inline animate-spin" size={18} /> Cargando…</p>}
      {sQ.isError && <p className="text-sm text-rose-700">No se pudo leer la lista de suministros. {(sQ.error as any)?.response?.data?.message || ''}</p>}

      {!sQ.isLoading && !sQ.isError && filas.length === 0 && (
        <div className="bg-white border border-dashed border-slate-300 rounded-xl p-8 text-center space-y-3">
          <p className="text-4xl">☕ 📎 🧹 🧻</p>
          <p className="text-slate-700 font-medium">Todavía no hay suministros.</p>
          <p className="text-sm text-slate-500 max-w-xl mx-auto">
            Aquí van las compras de la oficina que no son mercancía: cafetería, papelería, limpieza,
            higiene y botiquín. Dalos de alta con su mínimo y su máximo y NEXO te dirá qué comprar.
          </p>
          <button onClick={cargarComunes} disabled={trabajando}
            className="px-4 py-2 border border-blue-300 text-blue-700 rounded-lg text-sm hover:bg-blue-50">
            Empezar con una lista de los más comunes
          </button>
        </div>
      )}

      {visibles.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-600">
              <tr>
                <th className="px-3 py-2 w-8"></th>
                <th className="text-left px-3 py-2">Suministro</th>
                <th className="text-left px-3 py-2">Nivel</th>
                <th className="text-right px-3 py-2" title="Escribe lo que contaste y sal de la casilla">Hay (contar)</th>
                <th className="text-left px-3 py-2">Proveedor</th>
                <th className="text-right px-3 py-2">Últ. precio</th>
                <th className="text-right px-3 py-2">Pedir</th>
                <th className="px-3 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {visibles.map((f) => {
                const sit = f.situacion as Situacion;
                const c = CAT[f.categoria] || CAT.OTRO;
                return (
                  <tr key={f.id} className="border-t border-slate-100">
                    <td className="px-3 py-2">
                      <input type="checkbox" checked={!!marcados[f.id]}
                        onChange={(e) => setMarcados((s) => ({ ...s, [f.id]: e.target.checked }))} />
                    </td>
                    <td className="px-3 py-2">
                      <span className="mr-1.5" title={c.texto}>{c.icono}</span>
                      <span className="font-medium text-slate-800">{f.nombre}</span>
                      <span className="text-xs text-slate-400"> · {f.unidad}{f.area ? ` · ${f.area}` : ''}</span>
                      <div className="flex flex-wrap gap-1 mt-0.5">
                        {sit !== 'ok' && <span className={`text-[10px] px-1.5 py-0.5 rounded ${COLOR_SITUACION[sit].pastilla}`}>{COLOR_SITUACION[sit].texto}</span>}
                        {Number(f.en_camino) > 0 && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-50 text-sky-700">{cant(f.en_camino)} en camino</span>
                        )}
                        {f.contado_at && <span className="text-[10px] text-slate-400">contado {momentoMx(f.contado_at).slice(0, 10)}</span>}
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <BarraNivel existencia={Number(f.existencia)} minimo={Number(f.minimo)} maximo={Number(f.maximo)} situacion={sit} unidad={f.unidad} />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <input type="number" min="0" step="any"
                        value={conteo[f.id] ?? String(Number(f.existencia))}
                        onChange={(e) => setConteo((s) => ({ ...s, [f.id]: e.target.value }))}
                        onBlur={() => guardarConteo(f)}
                        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                        className="w-20 px-2 py-1 border border-slate-300 rounded text-right font-mono" />
                    </td>
                    <td className="px-3 py-2 text-xs text-slate-600">{f.proveedor_nombre || <span className="text-slate-400">—</span>}</td>
                    <td className="px-3 py-2 text-right font-mono text-slate-500">{f.ultimo_precio != null ? `$${money(f.ultimo_precio)}` : '—'}</td>
                    <td className="px-3 py-2 text-right">
                      <input type="number" min="0" step="any"
                        value={cantidades[f.id] ?? String(Number(f.sugerido) || '')}
                        onChange={(e) => setCantidades((s) => ({ ...s, [f.id]: e.target.value }))}
                        className="w-20 px-2 py-1 border border-slate-300 rounded text-right font-mono" />
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <button onClick={() => setEditando(f)} className="p-1 text-slate-500 hover:text-blue-700" title="Editar"><Pencil size={14} /></button>
                      <button onClick={() => archivar(f)} className="p-1 text-slate-500 hover:text-rose-700" title="Quitar de la lista"><Archive size={14} /></button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {filas.length > 0 && (
        <div className="sticky bottom-0 bg-white border-t border-slate-200 py-3 flex items-center justify-between">
          <p className="text-sm text-slate-600">
            {seleccionados.length === 0
              ? 'Marca lo que vas a comprar. Lo sugerido llena hasta el máximo.'
              : <>Se generarán <b>{nProveedores}</b> pedido(s) con <b>{seleccionados.length}</b> suministro(s)
                {totalEstimado > 0 && <> · estimado <b>${money(totalEstimado)}</b></>}.</>}
          </p>
          <button onClick={generar} disabled={seleccionados.length === 0 || trabajando}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-rose-600 hover:bg-rose-700 disabled:bg-slate-300 text-white rounded-lg text-sm font-medium">
            {trabajando ? <Loader2 size={16} className="animate-spin" /> : <ShoppingCart size={16} />} Generar pedidos
          </button>
        </div>
      )}

      {/* ── Pedidos ── */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-slate-800 flex items-center gap-2"><Truck size={16} className="text-sky-600" /> Pedidos de suministros</h3>
          <label className="text-xs text-slate-600 flex items-center gap-1.5">
            <input type="checkbox" checked={verCerrados} onChange={(e) => setVerCerrados(e.target.checked)} /> Ver también recibidos y cancelados
          </label>
        </div>
        {pedidos.length === 0 && <p className="text-sm text-slate-400">No hay pedidos {verCerrados ? '' : 'abiertos'}.</p>}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {pedidos.map((p) => (
            <div key={p.id} className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-slate-800">SUM-{p.folio} <span className={`ml-1 text-[11px] px-2 py-0.5 rounded ${ESTADO[p.estado]?.clase}`}>{ESTADO[p.estado]?.texto}</span></p>
                  <p className="text-xs text-slate-500">{p.proveedor_nombre || 'Sin proveedor'} · {momentoMx(p.created_at).slice(0, 10)}</p>
                </div>
                {Number(p.total_estimado) > 0 && <p className="text-sm font-mono text-slate-700">${money(p.total_estimado)}</p>}
              </div>
              <ul className="text-sm text-slate-600 space-y-0.5">
                {(p.items || []).map((i: any) => (
                  <li key={i.suministro_id}>{CAT[i.categoria]?.icono || '📦'} {cant(i.cantidad)} {i.unidad} · {i.nombre}</li>
                ))}
              </ul>
              {(p.estado === 'PENDIENTE' || p.estado === 'PEDIDO') && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {p.estado === 'PENDIENTE' && (
                    <button onClick={() => cambiarEstado(p, 'PEDIDO')} className="inline-flex items-center gap-1 px-3 py-1 text-xs border border-sky-300 text-sky-700 rounded-lg hover:bg-sky-50">
                      <Truck size={13} /> Ya lo pedí
                    </button>
                  )}
                  <button onClick={() => cambiarEstado(p, 'RECIBIDO')} className="inline-flex items-center gap-1 px-3 py-1 text-xs bg-emerald-600 text-white rounded-lg hover:bg-emerald-700">
                    <PackageCheck size={13} /> Llegó
                  </button>
                  <button onClick={() => cambiarEstado(p, 'CANCELADO')} className="inline-flex items-center gap-1 px-3 py-1 text-xs text-slate-500 hover:text-rose-700">
                    <X size={13} /> Cancelar
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {editando && (
        <FormSuministro inicial={editando} proveedores={proveedores}
          onClose={() => setEditando(null)}
          onSaved={() => { setEditando(null); refrescar(); }} />
      )}
    </div>
  );
}

function FormSuministro({ inicial, proveedores, onClose, onSaved }: {
  inicial: any; proveedores: any[]; onClose: () => void; onSaved: () => void;
}) {
  const nuevo = !inicial.id;
  const [f, setF] = useState({
    nombre: inicial.nombre || '',
    categoria: inicial.categoria || 'OTRO',
    unidad: inicial.unidad || 'pieza',
    area: inicial.area || '',
    existencia: String(Number(inicial.existencia) || 0),
    minimo: String(Number(inicial.minimo) || 0),
    maximo: String(Number(inicial.maximo) || 0),
    proveedorId: inicial.proveedor_id || '',
    ultimoPrecio: inicial.ultimo_precio != null ? String(inicial.ultimo_precio) : '',
    notas: inicial.notas || '',
  });
  const [error, setError] = useState('');
  const [guardando, setGuardando] = useState(false);

  const guardar = async () => {
    setError('');
    if (!f.nombre.trim()) { setError('Escribe el nombre'); return; }
    const mn = Number(f.minimo); const mx = Number(f.maximo);
    if (mx > 0 && mx < mn) { setError('El máximo no puede ser menor que el mínimo'); return; }
    const datos: any = {
      nombre: f.nombre, categoria: f.categoria, unidad: f.unidad, area: f.area || null,
      minimo: mn, maximo: mx, proveedorId: f.proveedorId || null,
      ultimoPrecio: f.ultimoPrecio === '' ? null : Number(f.ultimoPrecio), notas: f.notas || null,
    };
    /* La existencia sólo se manda si cambió: escribirla es CONTAR y se fecha. */
    if (nuevo || Number(f.existencia) !== Number(inicial.existencia)) datos.existencia = Number(f.existencia);
    setGuardando(true);
    try {
      if (nuevo) await api.crearSuministro(datos); else await api.editarSuministro(inicial.id, datos);
      onSaved();
    } catch (e: any) {
      setError(e?.response?.data?.message || 'No se pudo guardar');
    } finally { setGuardando(false); }
  };

  const campo = 'w-full border border-slate-300 rounded-lg px-3 py-2 text-sm';
  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg">
        <div className="flex items-center justify-between px-5 py-3 border-b">
          <h3 className="font-semibold text-slate-800">{nuevo ? 'Agregar suministro' : 'Editar suministro'}</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700"><X size={18} /></button>
        </div>
        <div className="p-5 space-y-3">
          {error && <div className="bg-rose-50 border border-rose-200 text-rose-700 px-3 py-2 rounded text-sm">{error}</div>}
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Nombre</label>
            <input autoFocus value={f.nombre} onChange={(e) => setF({ ...f, nombre: e.target.value })} className={campo} placeholder="Ej. Café molido" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Categoría</label>
            <div className="flex flex-wrap gap-1.5">
              {CATEGORIAS.map((c, i) => (
                <button key={c.k} type="button" onClick={() => setF({ ...f, categoria: c.k })} className={claseOpcion(i, f.categoria === c.k)}>
                  {c.icono} {c.texto}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Unidad</label>
              <input value={f.unidad} onChange={(e) => setF({ ...f, unidad: e.target.value })} className={campo} placeholder="pieza, kg, paquete…" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Dónde se guarda (opcional)</label>
              <input value={f.area} onChange={(e) => setF({ ...f, area: e.target.value })} className={campo} placeholder="Cocina, recepción…" />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Hay</label>
              <input type="number" min="0" step="any" value={f.existencia} onChange={(e) => setF({ ...f, existencia: e.target.value })} className={campo} />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Mínimo</label>
              <input type="number" min="0" step="any" value={f.minimo} onChange={(e) => setF({ ...f, minimo: e.target.value })} className={campo} />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Máximo</label>
              <input type="number" min="0" step="any" value={f.maximo} onChange={(e) => setF({ ...f, maximo: e.target.value })} className={campo} />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="block text-xs font-medium text-slate-600 mb-1">Proveedor habitual (opcional)</label>
              <ComboBuscable
                opciones={proveedores.map((p) => ({ valor: p.id, etiqueta: p.business_name, nota: p.rfc }))}
                value={f.proveedorId} onChange={(v) => setF({ ...f, proveedorId: v })} placeholder="Escribe para buscar" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Último precio</label>
              <input type="number" min="0" step="0.01" value={f.ultimoPrecio} onChange={(e) => setF({ ...f, ultimoPrecio: e.target.value })} className={campo} />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Notas</label>
            <input value={f.notas} onChange={(e) => setF({ ...f, notas: e.target.value })} className={campo} placeholder="Marca, presentación…" />
          </div>
        </div>
        <div className="flex justify-end gap-2 px-5 py-3 border-t bg-slate-50 rounded-b-xl">
          <button onClick={onClose} className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-lg text-sm">Cancelar</button>
          <button onClick={guardar} disabled={guardando}
            className="px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white rounded-lg text-sm font-medium">
            {guardando ? 'Guardando…' : 'Guardar'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default Suministros;
