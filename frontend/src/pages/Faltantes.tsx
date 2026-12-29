/**
 * Faltantes — qué hay que comprar, antes de generar nada.
 *
 * CUATRO PESTAÑAS, en el orden en que se trabaja:
 *   Resumen            el tablero: cuántos faltan, de qué almacén, cuánto
 *                      costaría la compra sugerida y lo más urgente.
 *   Ordenar compras    la lista para marcar y generar las órdenes.
 *   Mínimos y máximos  los límites de todos los productos en una tabla, para
 *                      encontrar los que no tienen mínimo (nunca avisarían).
 *   Suministros        lo que la oficina compra y NO vive en un almacén:
 *                      cafetería, papelería, limpieza, higiene, botiquín.
 *
 * POR QUÉ SE PIDE CONFIRMAR Y NO SE GENERA SOLO
 * `reorder-check` ya existía y crea las órdenes de un golpe, lo que obliga a
 * confiar a ciegas en el análisis. Quien compra sabe cosas que el sistema no:
 * que un proveedor está en huelga, que ese producto ya no se va a manejar, que
 * conviene esperar a la quincena. Ver la lista y decidir es el paso que faltaba.
 *
 * SE AGRUPA POR ALMACÉN Y PROVEEDOR
 * Una orden es a UN proveedor y para UN almacén: así se emite. Agrupar en la
 * pantalla evita que alguien marque diez renglones y se pregunte por qué
 * salieron cuatro órdenes.
 */
import { useState, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import {
  PackageX, Loader2, AlertTriangle, ShoppingCart, LayoutDashboard, ListChecks, SlidersHorizontal,
  Coffee, ArrowRight, Warehouse, CheckCircle2,
} from 'lucide-react';
import api from '@/services/api';
import { EnlacesRelacionados } from '@/components/EnlacesRelacionados';
import { claseOpcion } from '@/utils/coloresOpciones';
import { BarraNivel, COLOR_SITUACION, Situacion } from './compras/BarraNivel';
import { MinimosMaximos } from './compras/MinimosMaximos';
import { Suministros } from './compras/Suministros';

const money = (n: any) =>
  Number(n || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const cant = (n: any) =>
  Number(n || 0).toLocaleString('es-MX', { maximumFractionDigits: 3 });

type Pestana = 'resumen' | 'ordenar' | 'minimos' | 'suministros';
const PESTANAS: Array<{ k: Pestana; texto: string; icono: any }> = [
  { k: 'resumen', texto: 'Resumen', icono: LayoutDashboard },
  { k: 'ordenar', texto: 'Ordenar compras', icono: ListChecks },
  { k: 'minimos', texto: 'Mínimos y máximos', icono: SlidersHorizontal },
  { k: 'suministros', texto: 'Suministros de oficina', icono: Coffee },
];

const SITUACIONES: Array<{ k: Situacion; texto: string; ayuda: string }> = [
  { k: 'agotado', texto: 'Agotados', ayuda: 'En cero: ya no hay qué vender o usar.' },
  { k: 'bajo', texto: 'Bajo el mínimo', ayuda: 'En o por debajo de su mínimo.' },
  { k: 'cerca', texto: 'Llegando al mínimo', ayuda: 'Hasta 2 unidades arriba: el aviso temprano.' },
  { k: 'proyectado', texto: 'Se agotarán', ayuda: 'Al ritmo de consumo, tocan el mínimo en 15 días.' },
];

/** Clave de agrupación: una orden es a un proveedor y para un almacén. */
const claveGrupo = (f: any) => `${f.warehouse_id}||${f.supplier_id || 'sin-proveedor'}`;
/** Id de renglón: producto + almacén, que es lo que hace único al faltante. */
const idFila = (f: any) => `${f.warehouse_id}|${f.product_id}`;

export function FaltantesPage() {
  const [params, setParams] = useSearchParams();
  const pestana = (PESTANAS.some((p) => p.k === params.get('vista')) ? params.get('vista') : 'resumen') as Pestana;
  const [filtro, setFiltro] = useState<Situacion | ''>('');
  const ir = (p: Pestana, f: Situacion | '' = '') => {
    setFiltro(f);
    const n = new URLSearchParams(params);
    n.set('vista', p);
    setParams(n, { replace: true });
  };

  const q = useQuery({ queryKey: ['faltantes'], queryFn: () => api.getFaltantes() });
  const filas: any[] = (q.data as any)?.data?.faltantes ?? [];

  return (
    <div className="mx-auto max-w-[1200px] p-6 space-y-5">
      <div className="flex items-center gap-3">
        <div className="p-2 bg-rose-100 rounded-lg"><PackageX size={22} className="text-rose-700" /></div>
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Faltantes</h1>
          <p className="text-sm text-slate-500">
            Qué se está acabando, cuánto pedir y a quién. Revisa, ajusta los mínimos y genera las órdenes.
          </p>
        </div>
      </div>
      <EnlacesRelacionados a={['compras', 'existencias', 'ordenes']} />

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {PESTANAS.map((p, i) => {
          const Icono = p.icono;
          return (
            <button key={p.k} onClick={() => ir(p.k)} className={`${claseOpcion(i, pestana === p.k)} inline-flex items-center gap-1.5`}>
              <Icono size={15} /> {p.texto}
              {p.k === 'ordenar' && filas.length > 0 && (
                <span className="ml-1 px-1.5 rounded-full bg-rose-600 text-white text-[10px]">{filas.length}</span>
              )}
            </button>
          );
        })}
      </div>

      {/* Que la consulta FALLE no es lo mismo que «no falta nada». Con una lista
          vacía en los dos casos, la pantalla llegó a decir que todo estaba por
          encima del mínimo sin haberlo revisado. */}
      {q.isError && (pestana === 'resumen' || pestana === 'ordenar') && (
        <div className="flex gap-2 bg-rose-50 border border-rose-200 text-rose-700 px-3 py-2 rounded text-sm">
          <AlertTriangle size={16} className="shrink-0 mt-0.5" />
          <span>
            No se pudieron revisar las existencias, así que <b>no se sabe</b> si falta algo.{' '}
            {(q.error as any)?.response?.data?.message || 'Vuelve a intentar.'}
          </span>
        </div>
      )}
      {q.isLoading && (pestana === 'resumen' || pestana === 'ordenar') && (
        <p className="text-center text-slate-400 py-10"><Loader2 className="inline animate-spin" size={18} /> Revisando existencias…</p>
      )}

      {pestana === 'resumen' && !q.isLoading && !q.isError && <Resumen filas={filas} ir={ir} />}
      {pestana === 'ordenar' && !q.isLoading && !q.isError && <Ordenar filas={filas} filtro={filtro} setFiltro={setFiltro} />}
      {pestana === 'minimos' && <MinimosMaximos />}
      {pestana === 'suministros' && <Suministros />}
    </div>
  );
}

/* ═══════════════════════════ RESUMEN ═══════════════════════════ */

function Resumen({ filas, ir }: { filas: any[]; ir: (p: Pestana, f?: Situacion | '') => void }) {
  const stockQ = useQuery({ queryKey: ['stock-minmax'], queryFn: () => api.getInventoryStock({ limit: 500 }) });
  const sumQ = useQuery({ queryKey: ['suministros'], queryFn: () => api.getSuministros() });
  const stock: any[] = (stockQ.data as any)?.data?.stock ?? [];
  const suministros: any[] = (sumQ.data as any)?.data?.suministros ?? [];

  const cuenta = (s: Situacion) => filas.filter((f) => f.situacion === s).length;

  /* La compra sugerida: lo que falta para llegar al máximo, al último precio.
   * Sin precio o sin máximo no suma: es un piso, no una cotización. */
  const pendientes = filas.filter((f) => !f.ya_pedido);
  const compra = pendientes.reduce((a, f) => a + (Number(f.sugerido) || 0) * (Number(f.last_price) || 0), 0);
  const sinPrecio = pendientes.filter((f) => Number(f.sugerido) > 0 && !(Number(f.last_price) > 0)).length;
  const ordenes = new Set(pendientes.map(claveGrupo)).size;
  const yaPedidos = filas.filter((f) => f.ya_pedido).length;

  /* Salud del inventario completo, no sólo de lo que falta. */
  const salud = useMemo(() => {
    const r = { agotado: 0, bajo: 0, cerca: 0, ok: 0, sinMinimo: 0 };
    for (const s of stock) {
      const e = Number(s.quantity); const mn = Number(s.stock_minimum);
      if (e <= 0) r.agotado++;
      else if (!(mn > 0)) r.sinMinimo++;
      else if (e <= mn) r.bajo++;
      else if (e <= mn + 2) r.cerca++;
      else r.ok++;
    }
    return r;
  }, [stock]);
  const totalStock = stock.length || 1;

  const porAlmacen = useMemo(() => {
    const m = new Map<string, { nombre: string; c: Record<string, number>; total: number }>();
    for (const f of filas) {
      const k = f.warehouse_id;
      if (!m.has(k)) m.set(k, { nombre: `${f.warehouse_code} · ${f.warehouse_name}`, c: {}, total: 0 });
      const g = m.get(k)!;
      g.c[f.situacion] = (g.c[f.situacion] || 0) + 1;
      g.total++;
    }
    return Array.from(m.values()).sort((a, b) => b.total - a.total);
  }, [filas]);
  const maxAlmacen = Math.max(1, ...porAlmacen.map((a) => a.total));

  const urgentes = filas.filter((f) => !f.ya_pedido).slice(0, 8);
  const sumUrgentes = suministros.filter((s) => s.situacion === 'agotado' || s.situacion === 'bajo').length;

  return (
    <div className="space-y-5">
      {/* ── Cómo se usa: los cuatro pasos, siempre a la vista ── */}
      <ol className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
        {[
          ['1', 'Revisa', 'qué se acabó y qué se está acabando', 'resumen'],
          ['2', 'Ajusta', 'mínimos y máximos de cada producto', 'minimos'],
          ['3', 'Ordena', 'marca lo que vas a pedir y genera', 'ordenar'],
          ['4', 'Recibe', 'en Órdenes de compra, al llegar', ''],
        ].map(([n, t, d, p]) => (
          <li key={n}>
            <button disabled={!p} onClick={() => p && ir(p as Pestana)}
              className="w-full text-left flex items-start gap-2 bg-white border border-slate-200 rounded-lg p-2.5 enabled:hover:border-blue-300">
              <span className="w-6 h-6 shrink-0 rounded-full bg-blue-600 text-white flex items-center justify-center font-bold">{n}</span>
              <span><b className="text-slate-800">{t}</b><br /><span className="text-slate-500">{d}</span></span>
            </button>
          </li>
        ))}
      </ol>

      {/* ── Las cuatro situaciones, en grande y con un clic a la lista ── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {SITUACIONES.map((s) => (
          <button key={s.k} onClick={() => ir('ordenar', s.k)}
            className="text-left bg-white border border-slate-200 rounded-xl p-4 hover:shadow-md hover:border-slate-300 transition">
            <div className="flex items-center gap-2">
              <span className={`w-3 h-3 rounded-full ${COLOR_SITUACION[s.k].barra}`} />
              <p className="text-sm font-medium text-slate-700">{s.texto}</p>
            </div>
            <p className="text-4xl font-bold text-slate-900 mt-2">{cuenta(s.k)}</p>
            <p className="text-[11px] text-slate-500 mt-1">{s.ayuda}</p>
            <p className="text-[11px] text-blue-700 mt-2 inline-flex items-center gap-1">Ver lista <ArrowRight size={11} /></p>
          </button>
        ))}
      </div>

      {filas.length === 0 && (
        <div className="flex gap-2 bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-3 rounded-xl text-sm">
          <CheckCircle2 size={18} className="shrink-0" />
          <span>
            No hay faltantes: todo está por encima del mínimo.
            {salud.sinMinimo > 0 && <> Pero <b>{salud.sinMinimo}</b> producto(s) no tienen mínimo y nunca avisarían; revísalos en <button onClick={() => ir('minimos')} className="underline">Mínimos y máximos</button>.</>}
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* ── Compra sugerida ── */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
          <p className="text-sm font-semibold text-slate-700 flex items-center gap-2"><ShoppingCart size={16} className="text-rose-600" /> Compra sugerida</p>
          <p className="text-3xl font-bold text-slate-900">${money(compra)}</p>
          <p className="text-xs text-slate-500">
            {pendientes.length} producto(s) en {ordenes} orden(es), llenando hasta el máximo al último precio.
          </p>
          {sinPrecio > 0 && <p className="text-[11px] text-amber-700">{sinPrecio} sin precio de compra: no suman al estimado.</p>}
          {yaPedidos > 0 && <p className="text-[11px] text-slate-500">{yaPedidos} ya tienen una orden abierta y no se cuentan.</p>}
          <button onClick={() => ir('ordenar')} disabled={pendientes.length === 0}
            className="w-full mt-1 inline-flex justify-center items-center gap-2 px-4 py-2 bg-rose-600 hover:bg-rose-700 disabled:bg-slate-300 text-white rounded-lg text-sm font-medium">
            Ordenar compras <ArrowRight size={14} />
          </button>
        </div>

        {/* ── Salud del inventario ── */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 lg:col-span-2">
          <p className="text-sm font-semibold text-slate-700">Salud del inventario <span className="font-normal text-slate-400">· {stock.length} producto(s) por almacén</span></p>
          {stockQ.isLoading ? <p className="text-xs text-slate-400">Cargando…</p> : (
            <>
              <div className="flex h-6 rounded-full overflow-hidden bg-slate-100">
                {([
                  ['agotado', salud.agotado, 'bg-rose-500'], ['bajo', salud.bajo, 'bg-amber-500'],
                  ['cerca', salud.cerca, 'bg-yellow-400'], ['ok', salud.ok, 'bg-emerald-500'],
                  ['sinMinimo', salud.sinMinimo, 'bg-slate-300'],
                ] as Array<[string, number, string]>).filter(([, n]) => n > 0).map(([k, n, c]) => (
                  <div key={k} className={`${c} h-full`} style={{ width: `${(n / totalStock) * 100}%` }} title={`${n}`} />
                ))}
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                <Leyenda c="bg-rose-500" t="Agotados" n={salud.agotado} />
                <Leyenda c="bg-amber-500" t="Bajo el mínimo" n={salud.bajo} />
                <Leyenda c="bg-yellow-400" t="Llegando" n={salud.cerca} />
                <Leyenda c="bg-emerald-500" t="Suficiente" n={salud.ok} />
                <Leyenda c="bg-slate-300" t="Sin mínimo" n={salud.sinMinimo} />
              </div>
              {salud.sinMinimo > 0 && (
                <button onClick={() => ir('minimos')} className="text-xs text-blue-700 hover:underline inline-flex items-center gap-1">
                  {salud.sinMinimo} producto(s) sin mínimo nunca avisarán — ponles uno <ArrowRight size={11} />
                </button>
              )}
            </>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* ── Lo más urgente ── */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 lg:col-span-2">
          <p className="text-sm font-semibold text-slate-700 mb-3">Lo más urgente</p>
          {urgentes.length === 0 ? <p className="text-xs text-slate-400">Nada por pedir.</p> : (
            <ul className="space-y-2.5">
              {urgentes.map((f) => {
                const sit = f.situacion as Situacion;
                return (
                  <li key={idFila(f)} className="flex items-center gap-3">
                    <span className={`w-2 h-8 rounded-full ${COLOR_SITUACION[sit].barra}`} />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-slate-800 truncate">{f.product_name}</p>
                      <p className="text-[11px] text-slate-500">{f.warehouse_code} · hay {cant(f.quantity)} · {COLOR_SITUACION[sit].texto.toLowerCase()}</p>
                    </div>
                    <BarraNivel existencia={Number(f.quantity)} minimo={Number(f.stock_minimum)} maximo={Number(f.stock_maximum || 0)} situacion={sit} ancho="w-32" />
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="space-y-4">
          {/* ── Por almacén ── */}
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-sm font-semibold text-slate-700 mb-3 flex items-center gap-2"><Warehouse size={15} className="text-slate-500" /> Por almacén</p>
            {porAlmacen.length === 0 ? <p className="text-xs text-slate-400">Sin faltantes.</p> : (
              <ul className="space-y-2">
                {porAlmacen.map((a) => (
                  <li key={a.nombre}>
                    <div className="flex justify-between text-xs text-slate-600"><span className="truncate">{a.nombre}</span><b>{a.total}</b></div>
                    <div className="flex h-2 rounded-full overflow-hidden bg-slate-100" style={{ width: `${(a.total / maxAlmacen) * 100}%` }}>
                      {(['agotado', 'bajo', 'cerca', 'proyectado'] as Situacion[]).map((s) => a.c[s] ? (
                        <div key={s} className={COLOR_SITUACION[s].barra} style={{ width: `${(a.c[s] / a.total) * 100}%` }} />
                      ) : null)}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* ── Suministros de oficina ── */}
          <button onClick={() => ir('suministros')}
            className="w-full text-left bg-white border border-slate-200 rounded-xl p-4 hover:border-blue-300">
            <p className="text-sm font-semibold text-slate-700 flex items-center gap-2"><Coffee size={15} className="text-amber-700" /> Suministros de oficina</p>
            <p className="text-xs text-slate-500 mt-1">Cafetería, papelería, limpieza, higiene y botiquín: lo que no vive en un almacén.</p>
            <p className="mt-2 text-sm">
              {suministros.length === 0
                ? <span className="text-blue-700">Dalos de alta →</span>
                : sumUrgentes > 0
                  ? <span className="text-rose-700 font-medium">{sumUrgentes} por comprar →</span>
                  : <span className="text-emerald-700">{suministros.length} al día →</span>}
            </p>
          </button>
        </div>
      </div>
    </div>
  );
}

function Leyenda({ c, t, n }: { c: string; t: string; n: number }) {
  return <span className="inline-flex items-center gap-1.5"><span className={`w-2.5 h-2.5 rounded-sm ${c}`} />{t} <b>{n}</b></span>;
}

/* ═══════════════════════════ ORDENAR COMPRAS ═══════════════════════════ */

function Ordenar({ filas: todas, filtro, setFiltro }: {
  filas: any[]; filtro: Situacion | ''; setFiltro: (f: Situacion | '') => void;
}) {
  const qc = useQueryClient();
  const [marcados, setMarcados] = useState<Record<string, boolean>>({});
  const [cantidades, setCantidades] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [generando, setGenerando] = useState(false);

  const filas = filtro ? todas.filter((f) => f.situacion === filtro) : todas;

  const grupos = useMemo(() => {
    const m = new Map<string, { warehouse: any; supplier: any; filas: any[] }>();
    for (const f of filas) {
      const k = claveGrupo(f);
      if (!m.has(k)) {
        m.set(k, {
          warehouse: { id: f.warehouse_id, code: f.warehouse_code, name: f.warehouse_name },
          supplier: f.supplier_id
            ? { id: f.supplier_id, name: f.supplier_name, rfc: f.supplier_rfc }
            : null,
          filas: [],
        });
      }
      m.get(k)!.filas.push(f);
    }
    return Array.from(m.entries());
  }, [filas]);

  const cantidadDe = (f: any) => {
    const v = cantidades[idFila(f)];
    if (v !== undefined) return Number(v) || 0;
    return Number(f.sugerido) || 0;
  };

  /* Se toma de TODAS, no de las filtradas: cambiar de filtro no debe soltar
   * lo que ya se marcó. */
  const seleccionados = todas.filter(f => marcados[idFila(f)] && cantidadDe(f) > 0);
  const estimado = seleccionados.reduce((a, f) => a + cantidadDe(f) * (Number(f.last_price) || 0), 0);

  const generar = async () => {
    setError(''); setMsg(''); setGenerando(true);
    try {
      /* Se agrupa por almacén + proveedor y se emite una orden por grupo. Lo
       * hace la pantalla y no el backend porque es la pantalla la que sabe qué
       * marcó el usuario; el endpoint de alta ya recibe una orden a la vez. */
      const porGrupo = new Map<string, any[]>();
      for (const f of seleccionados) {
        const k = claveGrupo(f);
        if (!porGrupo.has(k)) porGrupo.set(k, []);
        porGrupo.get(k)!.push(f);
      }

      const creadas: string[] = [];
      const fallidas: string[] = [];
      for (const [, fs] of porGrupo) {
        try {
          const r: any = await api.createPurchaseOrder({
            warehouseId: fs[0].warehouse_id,
            supplierId: fs[0].supplier_id || undefined,
            items: fs.map(f => ({ productId: f.product_id, quantity: cantidadDe(f) })),
            notes: 'Generada desde Faltantes',
          });
          creadas.push((r?.data?.folio) || (r?.folio) || '—');
        } catch (e: any) {
          /* Una orden que falla no cancela las demás: si el proveedor A tiene
           * un problema, no hay razón para que el pedido al proveedor B se
           * quede sin hacer. Se reporta cuál falló. */
          fallidas.push(`${fs[0].warehouse_code}/${fs[0].supplier_name || 'sin proveedor'}: ${e?.response?.data?.message || e.message}`);
        }
      }

      if (creadas.length) setMsg(`Se generaron ${creadas.length} orden(es): ${creadas.join(', ')}`);
      if (fallidas.length) setError(`No se pudieron generar: ${fallidas.join(' · ')}`);
      setMarcados({});
      qc.invalidateQueries({ queryKey: ['faltantes'] });
      qc.invalidateQueries({ queryKey: ['purchase-orders'] });
    } finally {
      setGenerando(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => setFiltro('')} className={claseOpcion(0, filtro === '')}>Todos ({todas.length})</button>
        {SITUACIONES.map((s, i) => (
          <button key={s.k} onClick={() => setFiltro(s.k)} className={`${claseOpcion(i + 1, filtro === s.k)} inline-flex items-center gap-1.5`}>
            <span className={`w-2 h-2 rounded-full ${COLOR_SITUACION[s.k].barra}`} />
            {s.texto} ({todas.filter((f) => f.situacion === s.k).length})
          </button>
        ))}
      </div>

      {error && (
        <div className="flex gap-2 bg-rose-50 border border-rose-200 text-rose-700 px-3 py-2 rounded text-sm">
          <AlertTriangle size={16} className="shrink-0 mt-0.5" /><span>{error}</span>
        </div>
      )}
      {msg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-3 py-2 rounded text-sm">{msg}</div>
      )}

      {todas.length === 0 && (
        <div className="text-center py-12">
          <p className="text-slate-500">No hay faltantes. Todo está por encima del mínimo.</p>
          {/* Si nadie configuró mínimos, esta pantalla puede verse vacía aunque
              haya productos por acabarse. Decirlo evita la falsa tranquilidad. */}
          <p className="text-xs text-slate-400 mt-2">
            Se listan los agotados, los que están en o bajo su mínimo, y los que
            andan hasta 2 unidades arriba — el aviso temprano, porque el proveedor
            no entrega el mismo día. Si un producto debería aparecer, revisa su
            mínimo en la pestaña Mínimos y máximos.
          </p>
        </div>
      )}
      {todas.length > 0 && filas.length === 0 && (
        <p className="text-center text-slate-500 py-8">Nada en esta situación.</p>
      )}

      {grupos.map(([clave, g]) => (
        <div key={clave} className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between bg-slate-50/60">
            <div>
              <p className="font-semibold text-slate-800">{g.warehouse.code} · {g.warehouse.name}</p>
              <p className="text-xs text-slate-500">
                {g.supplier
                  ? <>Proveedor habitual: <b>{g.supplier.name}</b> <span className="font-mono">{g.supplier.rfc}</span></>
                  : <span className="text-amber-700">Sin proveedor habitual — la orden saldrá sin proveedor asignado</span>}
              </p>
            </div>
            <button
              onClick={() => {
                const todos = g.filas.every(f => marcados[idFila(f)]);
                setMarcados(s => {
                  const n = { ...s };
                  g.filas.forEach(f => { n[idFila(f)] = !todos; });
                  return n;
                });
              }}
              className="text-xs px-2 py-1 border border-slate-300 rounded hover:bg-white"
            >
              Marcar todo
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-slate-600">
                <tr>
                  <th className="px-3 py-2 w-8"></th>
                  <th className="text-left px-3 py-2">Producto</th>
                  <th className="text-left px-3 py-2">Nivel</th>
                  <th className="text-right px-3 py-2">Hay</th>
                  <th className="text-right px-3 py-2">Pedir</th>
                  <th className="text-right px-3 py-2">Último precio</th>
                  <th className="text-right px-3 py-2">Importe</th>
                </tr>
              </thead>
              <tbody>
                {g.filas.map((f) => {
                  const id = idFila(f);
                  const sit = (f.situacion || 'proyectado') as Situacion;
                  const importe = cantidadDe(f) * (Number(f.last_price) || 0);
                  return (
                    <tr key={id} className={`border-t border-slate-100 ${f.ya_pedido ? 'opacity-60' : ''} ${marcados[id] ? 'bg-rose-50/40' : ''}`}>
                      <td className="px-3 py-2">
                        <input type="checkbox" checked={!!marcados[id]}
                          onChange={(e) => setMarcados(s => ({ ...s, [id]: e.target.checked }))} />
                      </td>
                      <td className="px-3 py-2">
                        <span className="font-mono text-xs text-slate-500 mr-2">{f.sku}</span>
                        {f.product_name}
                        <div className="flex flex-wrap items-center gap-1 mt-0.5">
                          <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${COLOR_SITUACION[sit].pastilla}`}>{COLOR_SITUACION[sit].texto}</span>
                          {f.days_to_minimum != null && sit === 'proyectado' && (
                            <span className="text-[11px] text-slate-500">en {Math.round(Number(f.days_to_minimum))} días</span>
                          )}
                          {/* Cuánto le falta para tocar el mínimo. "Llegando" sin
                              número no dice si faltan dos piezas o veinte. */}
                          {sit === 'cerca' && Number(f.sobre_el_minimo) > 0 && (
                            <span className="text-[11px] text-slate-500">{cant(f.sobre_el_minimo)} arriba del mínimo</span>
                          )}
                          {/* Avisar de la orden abierta es la diferencia entre
                              pedir de más y no pedir. */}
                          {f.ya_pedido && (
                            <span className="text-[10px] px-1.5 py-0.5 bg-slate-100 text-slate-600 rounded">ya hay orden abierta</span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <BarraNivel existencia={Number(f.quantity)} minimo={Number(f.stock_minimum)} maximo={Number(f.stock_maximum || 0)} situacion={sit} ancho="w-32" />
                      </td>
                      <td className="px-3 py-2 text-right font-mono">{cant(f.quantity)}</td>
                      <td className="px-3 py-2 text-right">
                        <input
                          type="number" min="0" step="0.001"
                          value={cantidades[id] ?? String(Number(f.sugerido) || '')}
                          onChange={(e) => setCantidades(s => ({ ...s, [id]: e.target.value }))}
                          className="w-24 px-2 py-1 border border-slate-300 rounded text-right font-mono"
                        />
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-slate-500">
                        {f.last_price ? `$${money(f.last_price)}` : '—'}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-slate-700">
                        {importe > 0 ? `$${money(importe)}` : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ))}

      {todas.length > 0 && (
        <div className="sticky bottom-0 bg-white border-t border-slate-200 py-3 flex items-center justify-between">
          <p className="text-sm text-slate-600">
            {seleccionados.length === 0
              ? 'Marca los productos que vas a pedir.'
              : <>Se generarán <b>{new Set(seleccionados.map(claveGrupo)).size}</b> orden(es) con <b>{seleccionados.length}</b> producto(s)
                {estimado > 0 && <> · estimado <b>${money(estimado)}</b></>}.</>}
          </p>
          <button
            onClick={generar}
            disabled={seleccionados.length === 0 || generando}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-rose-600 hover:bg-rose-700 disabled:bg-slate-300 text-white rounded-lg text-sm font-medium"
          >
            {generando ? <Loader2 size={16} className="animate-spin" /> : <ShoppingCart size={16} />}
            {generando ? 'Generando…' : 'Generar órdenes de compra'}
          </button>
        </div>
      )}
    </div>
  );
}

export default FaltantesPage;
