/**
 * Pólizas — el libro diario: TODAS las pólizas del mes (ventas, compras, cobros/
 * pagos, nómina y manuales), como se van generando, con opción de eliminar.
 *
 * No las genera: para eso están las pantallas de cada origen. Aquí se ven juntas
 * y se puede borrar una que salió mal (el asiento y sus partidas).
 */
import { useEffect, useMemo, useState } from 'react';
import { confirmar } from '@/utils/avisos';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, Trash2, AlertTriangle, Pencil, Plus, Save, X, PlayCircle, Eye, Printer, ChevronRight, ChevronDown, CheckCircle2, Stethoscope, Undo2, Download } from 'lucide-react';
import api from '@/services/api';
import { CampoFecha } from '@/components/CampoFecha';
import { BarraProgreso } from '@/components/BarraProgreso';
import { PartidasPoliza, fmt2, type LineaPoliza } from '@/components/contabilidad/PartidasPoliza';
import { TablaComprobantesSat } from '@/components/TablaComprobantesSat';
import { formatCuenta, useMascara } from '@/utils/cuenta';
import { aniosContables } from '@/utils/anios';
import { usePeriodoTrabajo } from '@/utils/periodoActivo';

const money = (n: any) =>
  new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(n) || 0);
const round2 = (n: any) => Math.round((Number(n) || 0) * 100) / 100;
const fecha = (s?: string) => s ? new Date(s + (String(s).length <= 10 ? 'T12:00:00' : '')).toLocaleDateString('es-MX') : '—';
const MESES = ['', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio',
  'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

/** Clasifica cada póliza en un origen legible, por su regla/origen. */
function categoria(p: any): 'venta' | 'compra' | 'cobropago' | 'nomina' | 'manual' | 'otro' {
  const r = String(p.regla || '');
  if (/^ventas/.test(r)) return 'venta';
  if (/^compras/.test(r)) return 'compra';
  if (/^(cobro|pago)/.test(r)) return 'cobropago';
  if (p.origen === 'NOMINA' || /^nomina/.test(r)) return 'nomina';
  // Las de conciliación bancaria (origen BANCO: 'otro'/comisión/tarjeta que no
  // casaron con un CFDI) se organizan como MANUALES —son asientos que el usuario
  // arma/confirma a mano—. Los cobros/pagos de banco casados ya salieron arriba
  // por su regla (cobro/pago/pago_pue).
  if (p.origen === 'MANUAL' || p.origen === 'BANCO' || r === 'manual') return 'manual';
  return 'otro';
}
const ETIQUETA: Record<string, string> = {
  venta: 'Venta', compra: 'Compra', cobropago: 'Cobro/Pago', nomina: 'Nómina', manual: 'Manual', otro: 'Otro',
};
/** Color por tipo de póliza: pastilla del badge, acento del renglón y punto del filtro. */
const COLOR_CAT: Record<string, { badge: string; accent: string; dot: string }> = {
  venta:     { badge: 'bg-emerald-100 text-emerald-700', accent: 'border-l-emerald-400', dot: 'bg-emerald-500' },
  compra:    { badge: 'bg-sky-100 text-sky-700',         accent: 'border-l-sky-400',     dot: 'bg-sky-500' },
  cobropago: { badge: 'bg-violet-100 text-violet-700',   accent: 'border-l-violet-400',  dot: 'bg-violet-500' },
  nomina:    { badge: 'bg-amber-100 text-amber-700',     accent: 'border-l-amber-400',   dot: 'bg-amber-500' },
  manual:    { badge: 'bg-slate-100 text-slate-600',     accent: 'border-l-slate-300',   dot: 'bg-slate-400' },
  otro:      { badge: 'bg-gray-100 text-gray-600',       accent: 'border-l-gray-300',    dot: 'bg-gray-400' },
  ppdpue:    { badge: 'bg-teal-100 text-teal-700',       accent: 'border-l-teal-400',    dot: 'bg-teal-500' },
};
const FILTROS = [
  ['', 'Todas'], ['venta', 'Ventas'], ['compra', 'Compras'],
  ['cobropago', 'Cobros/Pagos'], ['nomina', 'Nómina'], ['manual', 'Manuales'],
  // "Pago de compras" no es un origen de póliza: es la pantalla de comprobantes
  // recibidos (el mismo menú de EML → Recibidos) para, con doble clic, contabilizar
  // el pago de las facturas recibidas (PUE, o PPD sin complemento) y cancelar su
  // pasivo. No lleva conteo de pólizas.
  ['ppdpue', 'Pago de compras'],
] as const;

export function PolizasListaPage() {
  const qc = useQueryClient();
  const mascara = useMascara();
  /* Se puede llegar desde el auxiliar de la balanza con ?editar=<id>&anio&mes:
   * el mes/año arrancan en los del enlace y, al cargar, se abre el editor de esa
   * póliza. Es el «doble clic en la póliza → editarla» pedido desde la balanza. */
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  // Arranca en el mes de trabajo (siguiente al último cerrado); la URL lo puede fijar.
  const pAnio = params.get('anio') ? Number(params.get('anio')) : undefined;
  const pMes = params.get('mes') != null && params.get('mes') !== '' ? Number(params.get('mes')) : undefined;
  const { anio, mes, setAnio, setMes } = usePeriodoTrabajo(pAnio, pMes);
  const [filtro, setFiltro] = useState<string>('');
  // Periodo de la pestaña «Pago de compras»: lo COMPARTEN la lista de comprobantes y el
  // panel de pago PUE que va debajo, para que ambos muestren el MISMO mes.
  const [pagoAnio, setPagoAnio] = useState<number>(new Date().getFullYear());
  const [pagoMes, setPagoMes] = useState<number | undefined>(new Date().getMonth() + 1);
  const [msg, setMsg] = useState('');
  const [generando, setGenerando] = useState('');
  const [todoAnio, setTodoAnio] = useState(false);
  const [descModal, setDescModal] = useState(false);   // modal «Descontabilizar mes»
  const [editar, setEditar] = useState<any>(null);
  const [previa, setPrevia] = useState<any>(null);   // póliza en previsualización/PDF
  /* El libro diario se muestra como HOJA (tabla plana por fecha); el detalle de
   * partidas de cada póliza se ve con el ojo (previsualización). El #folio en azul
   * abre el editor. */
  /* Si se llegó desde el auxiliar de la balanza, al cerrar/guardar el editor se
   * regresa allá (no a esta lista): es donde estaba trabajando el usuario. */
  const [volverBalanza, setVolverBalanza] = useState(false);
  /* Igual que volverBalanza, pero para «Cambio de cuenta»: si se llegó a editar desde
   * ahí (?desde=cambio&cuenta=<id>), al cerrar/guardar se regresa a esa pantalla con
   * la cuenta ya seleccionada, para seguir cuadrando. */
  const [volverCambio, setVolverCambio] = useState(false);
  const [cuentaCambio, setCuentaCambio] = useState('');
  const anios = aniosContables();

  const q = useQuery({ queryKey: ['polizas', anio, mes], queryFn: () => api.getPolizas(anio, mes) });
  const todas: any[] = q.data?.data?.polizas || [];

  /* Pólizas que entraron con un ajuste a la cuenta «POR CODIFICAR»: al importar
   * respaldos (CPQ/CTLK) las que no cuadraban de origen NO se omiten, se salvan
   * mandando la diferencia a esa cuenta. Se listan de TODOS los ejercicios (no
   * sólo el periodo en pantalla) para no perder de vista ninguna pendiente; el
   * folio en azul abre el editor —cambiando de periodo si hace falta—. */
  const qCuadre = useQuery({ queryKey: ['polizas-cuadre', 'todas'], queryFn: () => api.getPolizasConCuadre(0, 0) });
  const conCuadre: any[] = qCuadre.data?.data || [];
  const [pendienteEditar, setPendienteEditar] = useState<string | null>(null);
  const abrirCuadre = (cc: any) => {
    const local = todas.find((x) => x.id === cc.id);
    if (local) { setEditar(local); return; }
    // Está en otro periodo: cambia el periodo y abre el editor al recargar la lista.
    setPendienteEditar(cc.id);
    if (cc.anio) setAnio(cc.anio);
    setMes(cc.mes || 0);
  };
  useEffect(() => {
    if (!pendienteEditar || !todas.length) return;
    const p = todas.find((x) => x.id === pendienteEditar);
    if (p) { setEditar(p); setPendienteEditar(null); }
  }, [pendienteEditar, todas]);

  const aBalanza = () => navigate(`/contabilidad/balanza?anio=${anio}&mes=${mes}`);
  const aCambio = () => navigate(`/contabilidad/cambio-cuenta${cuentaCambio ? `?cuenta=${cuentaCambio}` : ''}`);

  // Contabilizar el MES de un tirón: corre todos los generadores (Ventas, Cobro,
  // Compras, Pago, Depreciación). Cada tipo tiene su propia pestaña; aquí es el
  // botón único del Libro diario para asentar todo el mes a la vez.
  const contabilizarTodo = async () => {
    setGenerando('todo'); setMsg('');
    let total = 0; const detalle: string[] = []; const omit: string[] = [];
    try {
      for (const [, label, fn] of GENERADORES) {
        try {
          const r: any = await fn();
          const d = r?.data || {};
          const c = typeof d.creadas === 'number' ? d.creadas : 0;
          const extra = (d.cobrosPue || 0) + (d.pagosPue || 0);
          total += c + extra;
          if (c || extra) detalle.push(`${label}: ${c}${extra ? `+${extra}` : ''}`);
          const om = (d.omitidas || []) as Array<{ folio: string; motivo: string }>;
          if (om.length) omit.push(`${label} ${om.length}`);
        } catch { omit.push(`${label} ✗`); }
      }
      let m = `Mes contabilizado: ${total} póliza(s).`;
      if (detalle.length) m += ` ${detalle.join(' · ')}.`;
      if (omit.length) m += ` Pendientes/omitidas: ${omit.join(' · ')}.`;
      setMsg(m);
      await qc.invalidateQueries({ queryKey: ['polizas', anio, mes] });
    } finally { setGenerando(''); }
  };
  /* Importa las pólizas históricas desde el TXT de CPQ (el catálogo debe estar antes).
     Con barra de avance de la SUBIDA (0–100%) + «procesando…» mientras el servidor lee. */
  const [progreso, setProgreso] = useState<number | null>(null);
  const importarTxt = async (file: File) => {
    setGenerando('txt'); setMsg(''); setProgreso(0);
    try {
      const fd = new FormData(); fd.append('archivo', file);
      const r: any = await api.importarPolizasTxt(fd, setProgreso);
      let m = r?.message || 'Pólizas importadas.';
      const om = r?.data?.omitidas as Array<{ folio: string; motivo: string }> | undefined;
      if (om?.length) m += ` Omitidas ${om.length}: ${om.slice(0, 2).map((o) => `${o.folio} (${o.motivo})`).join(' · ')}${om.length > 2 ? '…' : ''}.`;
      setMsg(m);
      await qc.invalidateQueries({ queryKey: ['polizas', anio, mes] });
    } catch (e: any) { setMsg(e?.response?.data?.message || e?.message || 'No se pudo importar el TXT.'); }
    finally { setGenerando(''); setProgreso(null); }
  };
  /* Orden pedido: Ventas → Cobro/Venta → Compras → Pago/Compra → Depreciación → PUE.
     Cobro/Venta y Pago/Compra son el mismo motor de complementos, separados por
     dirección (emitidos vs recibidos) para que cada botón haga lo suyo. */
  const GENERADORES: Array<[string, string, () => Promise<any>]> = [
    ['ventas', 'Ventas', () => api.generarVentas(anio, mes, todoAnio || mes === 0)],
    ['cobros', 'Cobro/Venta', () => api.generarCobrosPagos(anio, mes, todoAnio || mes === 0, 'cobros')],
    ['compras', 'Compras', () => api.generarCompras(anio, mes, todoAnio || mes === 0)],
    ['pagos', 'Pago/Compra', () => api.generarCobrosPagos(anio, mes, todoAnio || mes === 0, 'pagos')],
    /* La depreciación es un cálculo MENSUAL (no acumula por año aquí): ignora el
       toggle y siempre corre el mes elegido. */
    ['deprec', 'Depreciación', () => api.generarDepreciacion(anio, mes)],
  ];

  // Abre el editor de la póliza que venga en ?editar=<id> una vez que cargó la lista.
  const editarId = params.get('editar');
  useEffect(() => {
    if (!editarId || !todas.length) return;
    const p = todas.find((x) => x.id === editarId);
    if (p) {
      setEditar(p);
      if (params.get('desde') === 'balanza') setVolverBalanza(true);
      if (params.get('desde') === 'cambio') { setVolverCambio(true); setCuentaCambio(params.get('cuenta') || ''); }
      params.delete('editar'); params.delete('anio'); params.delete('mes'); params.delete('desde'); params.delete('cuenta');
      setParams(params, { replace: true });
    }
  }, [editarId, todas]); // eslint-disable-line react-hooks/exhaustive-deps
  // El libro diario se lee POR FECHA (como una hoja): orden ascendente por fecha
  // y, dentro del día, por folio. (El formato de «hoja de Excel» se definirá luego.)
  const polizas = useMemo(
    () => todas.filter((p) => !filtro || categoria(p) === filtro)
      .slice()
      .sort((a, b) => {
        const fa = String(a.fecha || ''), fb = String(b.fecha || '');
        return fa !== fb ? fa.localeCompare(fb) : (Number(a.folio || 0) - Number(b.folio || 0));
      }),
    [todas, filtro]);
  /* Resumen del periodo para las tarjetas: cuántas pólizas, cargos totales y
   * cuántas quedaron descuadradas. */
  const stats = useMemo(() => {
    let cargos = 0, descuadradas = 0;
    for (const p of todas) {
      const c = (p.lineas || []).reduce((a: number, l: any) => a + Number(l.cargo || 0), 0);
      const a = (p.lineas || []).reduce((s: number, l: any) => s + Number(l.abono || 0), 0);
      cargos += c;
      if (Math.abs(c - a) > 0.02) descuadradas++;
    }
    return { total: todas.length, cargos, descuadradas };
  }, [todas]);

  const borrar = async (p: any) => {
    if (!await confirmar(`¿Borrar la póliza #${p.folio} (${p.concepto || 'sin concepto'})? Esto no se puede deshacer.`)) return;
    setMsg('');
    try {
      await api.borrarPoliza(p.id);
      setMsg(`Póliza #${p.folio} eliminada.`);
      qc.invalidateQueries({ queryKey: ['polizas', anio, mes] });
    } catch (e: any) { setMsg(e?.response?.data?.message || 'No se pudo borrar.'); }
  };

  const cuenta = (c: string) => todas.filter((p) => categoria(p) === c).length;

  return (
    <div className="p-6 space-y-5 max-w-5xl">
      {/* Encabezado con el periodo a la derecha */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="w-11 h-11 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
          <BookOpen size={22} />
        </div>
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-gray-900 leading-tight">Pólizas</h1>
          <p className="text-sm text-gray-500">Libro diario del mes — todas las pólizas conforme se generan.</p>
        </div>
        {filtro !== 'ppdpue' && (
          <div className="ml-auto flex items-center gap-2">
            <select value={mes} onChange={(e) => setMes(Number(e.target.value))} className="input py-1.5 text-sm">
              <option value={0}>Todo el año</option>
              {MESES.slice(1).map((m, i) => <option key={i + 1} value={i + 1}>{m}</option>)}
            </select>
            <select value={anio} onChange={(e) => setAnio(Number(e.target.value))} className="input py-1.5 text-sm w-24">
              {anios.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </div>
        )}
      </div>

      {/* Tarjetas de resumen */}
      {filtro !== 'ppdpue' && (
        <div className="grid grid-cols-3 gap-3">
          <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-3">
            <p className="text-[11px] uppercase tracking-wide text-gray-400">Pólizas</p>
            <p className="text-2xl font-bold text-gray-900 tabular-nums">{stats.total}</p>
          </div>
          <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-3">
            <p className="text-[11px] uppercase tracking-wide text-gray-400">Cargos del periodo</p>
            <p className="text-2xl font-bold text-gray-900 tabular-nums">{money(stats.cargos)}</p>
          </div>
          <div className={`rounded-xl border shadow-sm p-3 ${stats.descuadradas > 0 ? 'bg-rose-50 border-rose-200' : 'bg-emerald-50 border-emerald-200'}`}>
            <p className="text-[11px] uppercase tracking-wide text-gray-400">Cuadre</p>
            <p className={`text-lg font-bold flex items-center gap-1.5 mt-1 ${stats.descuadradas > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
              {stats.descuadradas > 0
                ? <><AlertTriangle size={16} /> {stats.descuadradas} descuadrada(s)</>
                : <><CheckCircle2 size={16} /> Todo cuadra</>}
            </p>
          </div>
        </div>
      )}

      {/* Filtros por tipo, con color y conteo */}
      <div className="flex flex-wrap gap-1.5">
        {FILTROS.map(([k, label]) => {
          const n = k ? cuenta(k) : todas.length;
          const activo = filtro === k;
          const col = k ? COLOR_CAT[k] : null;
          return (
            <button key={k} onClick={() => setFiltro(k)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                activo ? 'bg-primary text-white border-primary shadow-sm' : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'}`}>
              {col && <span className={`w-1.5 h-1.5 rounded-full ${activo ? 'bg-white/80' : col.dot}`} />}
              {label}
              {k !== 'ppdpue' && <span className={`tabular-nums ${activo ? 'text-white/80' : 'text-gray-400'}`}>{n}</span>}
            </button>
          );
        })}
      </div>

      {/* Barra del Libro diario: Contabilizar el mes (un botón), Descontabilizar e
          Importar CPQ DESPUÉS. Los botones por tipo (Ventas/Compras/…) ya viven en sus
          pestañas, así que aquí se ocultaron para no duplicar. */}
      {filtro !== 'ppdpue' && (
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-3">
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1 text-xs text-gray-500 mr-1" title="Contabiliza/descontabiliza TODOS los meses del año (la depreciación sigue siendo mensual)">
            <input type="checkbox" checked={todoAnio} onChange={(e) => setTodoAnio(e.target.checked)} /> todo el año
          </label>
          <button onClick={contabilizarTodo} disabled={!!generando}
            title="Contabiliza el mes completo: ventas, sus cobros, compras, sus pagos y la depreciación, de una sola vez."
            className="inline-flex items-center gap-1.5 border px-3 py-1.5 rounded-lg text-sm font-medium disabled:opacity-40 border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100">
            <PlayCircle size={15} /> {generando === 'todo' ? 'Contabilizando…' : (todoAnio ? `Contabilizar ${anio}` : 'Contabilizar mes')}
          </button>
          <button onClick={() => setDescModal(true)} disabled={!!generando}
            title="Deshace las pólizas automáticas del mes (CFDI, PUE, depreciación, nómina recibida)."
            className="inline-flex items-center gap-1.5 border border-rose-200 bg-rose-50 text-rose-700 px-3 py-1.5 rounded-lg text-sm font-medium hover:bg-rose-100 disabled:opacity-40">
            <Undo2 size={15} /> Descontabilizar mes
          </button>
          <label
            title="Importa las pólizas históricas desde el TXT de CPQ. Casa cada renglón por código de cuenta, así que importa el catálogo primero. No duplica: se salta las que ya tengan el mismo UUID."
            className={`ml-auto inline-flex items-center gap-1 border border-violet-300 bg-violet-50 text-violet-700 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer hover:bg-violet-100 ${generando ? 'opacity-40 pointer-events-none' : ''}`}>
            <BookOpen size={14} /> {generando === 'txt' ? 'Importando…' : 'Importar CPQ (.txt)'}
            <input type="file" accept=".txt" className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) importarTxt(f); e.currentTarget.value = ''; }} />
          </label>
        </div>
        <ExportarExcel anio={anio} mes={mes} />
      </div>
      )}

      {progreso !== null && (
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-3">
          <BarraProgreso pct={progreso} procesando={generando === 'txt'} etiqueta="Importando pólizas de CPQ (.txt)" />
        </div>
      )}

      {filtro !== 'ppdpue' && <DiagnosticoCuadre anio={anio} mes={mes} />}

      {msg && filtro !== 'ppdpue' && (
        <p className="text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">{msg}</p>
      )}

      {/* Pólizas «POR CODIFICAR»: las que, al importar respaldos, no cuadraban de
          origen y se salvaron mandando la diferencia a esa cuenta temporal. Se
          listan de TODOS los ejercicios para no perder ninguna pendiente; el
          #folio en azul abre el editor (cambia de periodo si hace falta) para
          reasignar el importe a la cuenta real. */}
      {conCuadre.length > 0 && filtro !== 'ppdpue' && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">
          <p className="font-semibold text-amber-900 flex items-center gap-1.5 text-sm">
            <AlertTriangle size={16} className="text-amber-600 shrink-0" />
            {conCuadre.length} póliza(s) por codificar (ajuste pendiente de reasignar)
          </p>
          <p className="text-xs text-amber-800 mt-0.5 leading-relaxed">
            Entraron con un ajuste a la cuenta <b>«Por codificar»</b> porque no cuadraban de origen
            —así no se perdió información—. Ábrelas por su <b>folio en azul</b> y reasigna el importe a la cuenta correcta:
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-1.5 mt-2">
            {conCuadre.map((cc) => (
              <button key={cc.id} onClick={() => abrirCuadre(cc)}
                title="Abrir esta póliza para reasignar la cuenta «Por codificar»"
                className="inline-flex items-baseline gap-1.5 hover:underline decoration-blue-400">
                <span className="font-bold text-blue-600 tabular-nums">#{cc.folio}</span>
                <span className="text-xs text-amber-700">{fecha(cc.fecha)} · ajuste {money(cc.ajuste)}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Pago de compras: la misma pantalla de EML → Recibidos. Doble clic en un
          recibido abre su asiento y, si tiene compra sin pago, cancela su pasivo
          (PUE, o PPD cuyo complemento de pago aún no llega). */}
      {filtro === 'ppdpue' ? (
        <div className="space-y-4">
          <TablaComprobantesSat direccion="recibidos"
            anio={pagoAnio} mes={pagoMes}
            onPeriodo={(p) => { setPagoAnio(p.anio); setPagoMes(p.mes); }} />
          <p className="text-[11px] text-gray-400 text-center">
            El pago de las facturas PUE se genera automático al «Generar Compras» (y el cobro de las ventas PUE al «Generar Ventas»). Doble clic en un renglón muestra su asiento.
          </p>
        </div>
      ) : (
      /* Libro diario CLÁSICO: cada póliza DESGLOSADA con sus partidas (cuenta ·
         cargo · abono), una debajo de otra, en orden por fecha. Es el libro diario
         contable formal; el ojo abre su previsualización/PDF. */
      <div className="space-y-3">
        {q.isLoading && <p className="text-sm text-gray-500">Cargando…</p>}
        {!q.isLoading && polizas.length === 0 && (
          <p className="text-sm text-gray-500 italic bg-white border rounded-xl p-6 text-center">
            Sin pólizas {filtro ? `de ${ETIQUETA[filtro].toLowerCase()} ` : ''}en {(MESES[mes] || 'todo el año')} {anio}.
          </p>
        )}
        {polizas.map((p) => {
          const cargos = (p.lineas || []).reduce((a: number, l: any) => a + Number(l.cargo || 0), 0);
          const abonos = (p.lineas || []).reduce((a: number, l: any) => a + Number(l.abono || 0), 0);
          const cuadra = Math.abs(cargos - abonos) <= 0.02;
          const cat = categoria(p);
          const col = COLOR_CAT[cat] || COLOR_CAT.otro;
          return (
            <div key={p.id} className={`bg-white border border-gray-200 border-l-4 ${col.accent} rounded-xl shadow-sm overflow-hidden`}>
              {/* Encabezado de la póliza */}
              <div onDoubleClick={() => setEditar(p)} className="flex items-center gap-2.5 px-3 py-2 bg-gray-50/70 border-b text-sm">
                <button onClick={() => setEditar(p)} title="Editar esta póliza" className="font-bold text-blue-600 hover:underline tabular-nums shrink-0">#{p.folio}</button>
                <span className="text-gray-500 text-xs shrink-0 w-20 tabular-nums">{fecha(p.fecha)}</span>
                <span className={`text-[10px] px-2 py-0.5 rounded-full font-medium shrink-0 ${col.badge}`}>{ETIQUETA[cat]}</span>
                <span className="text-gray-700 truncate flex-1 min-w-0">{p.concepto}</span>
                {!cuadra && <span className="text-[10px] text-rose-600 flex items-center gap-0.5 shrink-0"><AlertTriangle size={11} /> descuadrada</span>}
                <div className="flex items-center gap-0.5 shrink-0">
                  <button onClick={() => setPrevia(p)} title="Previsualizar / PDF" className="text-gray-300 hover:text-sky-600 p-1"><Eye size={15} /></button>
                  <button onClick={() => setEditar(p)} title="Editar póliza" className="text-gray-300 hover:text-primary p-1"><Pencil size={14} /></button>
                  <button onClick={() => borrar(p)} title="Eliminar póliza" className="text-gray-300 hover:text-rose-500 p-1"><Trash2 size={15} /></button>
                </div>
              </div>
              {/* Partidas (desglose) */}
              <table className="w-full text-xs">
                <tbody>
                  {(p.lineas || []).map((l: any, i: number) => (
                    <tr key={i} className="border-b border-gray-50 last:border-0">
                      <td className="px-3 py-1.5 font-mono text-gray-500 w-28 whitespace-nowrap align-top">{formatCuenta(l.codigo, mascara)}</td>
                      <td className="px-2 py-1.5 text-gray-700">{l.nombre}{l.concepto ? ` · ${l.concepto}` : ''}</td>
                      <td className="px-3 py-1.5 text-right w-28 tabular-nums align-top">{Number(l.cargo) !== 0 ? money(l.cargo) : ''}</td>
                      <td className="px-3 py-1.5 text-right w-28 tabular-nums align-top">{Number(l.abono) !== 0 ? money(l.abono) : ''}</td>
                    </tr>
                  ))}
                  <tr className="font-semibold bg-gray-50/70">
                    <td colSpan={2} className="px-3 py-1.5 text-right text-gray-600">Sumas</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{money(cargos)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{money(abonos)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          );
        })}
        {polizas.length > 0 && (
          <div className="bg-white rounded-xl border border-gray-200 px-3 py-2 text-sm font-semibold text-gray-700 flex justify-between">
            <span>Total de cargos del periodo</span>
            <span className="font-mono tabular-nums">{money(stats.cargos)}</span>
          </div>
        )}
      </div>
      )}

      {descModal && (
        <ModalDescontabilizar
          anio={anio} mes={mes}
          onCerrar={() => setDescModal(false)}
          onHecho={(texto) => {
            setDescModal(false); setMsg(texto);
            qc.invalidateQueries({ queryKey: ['polizas', anio, mes] });
            qc.invalidateQueries({ queryKey: ['polizas-cuadre', 'todas'] });
          }}
        />
      )}
      {previa && <PreviaPoliza poliza={previa} mascara={mascara} onCerrar={() => setPrevia(null)} />}
      {editar && (
        <EditorPoliza
          poliza={editar}
          onCerrar={() => {
            setEditar(null);
            if (volverBalanza) { setVolverBalanza(false); aBalanza(); }
            else if (volverCambio) { setVolverCambio(false); aCambio(); }
          }}
          onGuardado={async () => {
            setEditar(null);
            qc.invalidateQueries({ queryKey: ['polizas', anio, mes] });
            qc.invalidateQueries({ queryKey: ['polizas-cuadre', 'todas'] });
            if (volverBalanza) {
              setVolverBalanza(false);
              /* Se volvió a editar desde la balanza: se recalcula para que refleje
               * el cambio y se regresa allá, que es donde estaba el usuario. */
              try { await api.actualizarBalanzaDesdePolizas(anio, mes); } catch { /* la balanza se puede actualizar a mano */ }
              qc.invalidateQueries({ queryKey: ['balanza-periodo', anio, mes] });
              aBalanza();
            } else if (volverCambio) {
              /* Se editó desde Cambio de cuenta: se regresa allá con la cuenta ya
               * seleccionada para seguir cuadrando. Se recalcula la balanza del mes
               * para que el saldo refleje el ajuste. */
              setVolverCambio(false);
              try { await api.actualizarBalanzaDesdePolizas(anio, mes); } catch { /* se puede actualizar a mano */ }
              aCambio();
            } else {
              setMsg('Póliza actualizada.');
            }
          }}
        />
      )}
    </div>
  );
}

/* ── Previsualización / PDF de una póliza (el UUID del CFDI va en AZUL) ── */
function PreviaPoliza({ poliza, mascara, onCerrar }: any) {
  const lineas: any[] = poliza.lineas || [];
  const cargos = lineas.reduce((a, l) => a + Number(l.cargo || 0), 0);
  const abonos = lineas.reduce((a, l) => a + Number(l.abono || 0), 0);
  const uuid = poliza.origen_uuid || '';

  /* Se abre una ventana con la póliza como documento propio y se manda a imprimir:
   * el usuario elige «Guardar como PDF». Es la misma idea de la previsualización de
   * facturas, pero para la póliza, y con el UUID en azul. */
  const imprimir = () => {
    const filas = lineas.map((l) => `
      <tr>
        <td class="mono">${formatCuenta(l.codigo, mascara)}</td>
        <td>${(l.nombre || '')}${l.concepto ? ' · ' + l.concepto : ''}${l.uuid_cfdi ? ` <span class="uuid">${l.uuid_cfdi}</span>` : ''}</td>
        <td class="num">${Number(l.cargo) !== 0 ? money(l.cargo) : ''}</td>
        <td class="num">${Number(l.abono) !== 0 ? money(l.abono) : ''}</td>
      </tr>`).join('');
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Póliza ${poliza.folio}</title>
      <style>
        body{font-family:system-ui,Arial,sans-serif;margin:28px;color:#111}
        h1{font-size:17px;margin:0 0 2px} .meta{color:#555;font-size:12px;margin:0 0 2px}
        .uuid{color:#2563eb;font-family:ui-monospace,monospace;font-size:11px}
        table{width:100%;border-collapse:collapse;font-size:12px;margin-top:12px}
        th,td{border-bottom:1px solid #ddd;padding:5px 7px;text-align:left;vertical-align:top}
        th{background:#f3f4f6;font-size:10px;text-transform:uppercase;color:#555}
        td.num,th.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
        td.mono{font-family:ui-monospace,monospace;white-space:nowrap}
        tfoot td{font-weight:700;border-top:2px solid #333}
      </style></head><body>
      <h1>Póliza #${poliza.folio} · ${TIPO_POLIZA_LABEL[poliza.tipo] || poliza.tipo || 'Diario'}</h1>
      <p class="meta">${fecha(poliza.fecha)} · ${(poliza.concepto || '')}</p>
      ${uuid ? `<p class="meta">UUID CFDI: <span class="uuid">${uuid}</span></p>` : ''}
      <table>
        <thead><tr><th>Cuenta</th><th>Concepto</th><th class="num">Cargo</th><th class="num">Abono</th></tr></thead>
        <tbody>${filas}</tbody>
        <tfoot><tr><td></td><td class="num">Sumas</td><td class="num">${money(cargos)}</td><td class="num">${money(abonos)}</td></tr></tfoot>
      </table>
      </body></html>`;
    const w = window.open('', '_blank', 'width=820,height=900');
    if (!w) return;
    w.document.write(html); w.document.close(); w.focus();
    setTimeout(() => w.print(), 250);
  };

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={onCerrar}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-3xl max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3 border-b sticky top-0 bg-white">
          <div>
            <h3 className="font-semibold text-gray-900">Póliza #{poliza.folio} · {TIPO_POLIZA_LABEL[poliza.tipo] || poliza.tipo || 'Diario'}</h3>
            <p className="text-xs text-gray-500">{fecha(poliza.fecha)} · {poliza.concepto}</p>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={imprimir} className="flex items-center gap-1.5 border border-sky-300 text-sky-700 px-3 py-1.5 rounded-lg text-sm hover:bg-sky-50">
              <Printer size={15} /> Imprimir / PDF
            </button>
            <button onClick={onCerrar} className="text-gray-400 hover:text-gray-700"><X size={18} /></button>
          </div>
        </div>
        <div className="p-5">
          {uuid && (
            <p className="text-xs text-gray-500 mb-2">UUID CFDI: <span className="font-mono text-blue-600">{uuid}</span></p>
          )}
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-500 text-xs">
              <tr>
                <th className="px-3 py-2 text-left">Cuenta</th>
                <th className="px-3 py-2 text-left">Concepto</th>
                <th className="px-3 py-2 text-right">Cargo</th>
                <th className="px-3 py-2 text-right">Abono</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {lineas.map((l, i) => (
                <tr key={i}>
                  <td className="px-3 py-1.5 font-mono text-xs whitespace-nowrap">{formatCuenta(l.codigo, mascara)}</td>
                  <td className="px-3 py-1.5 text-xs">
                    {l.nombre}{l.concepto ? ` · ${l.concepto}` : ''}
                    {l.uuid_cfdi && <span className="ml-1.5 font-mono text-[10px] text-blue-600">{l.uuid_cfdi}</span>}
                  </td>
                  <td className="px-3 py-1.5 text-right font-mono text-xs">{Number(l.cargo) !== 0 ? money(l.cargo) : ''}</td>
                  <td className="px-3 py-1.5 text-right font-mono text-xs">{Number(l.abono) !== 0 ? money(l.abono) : ''}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 font-semibold bg-gray-50">
                <td colSpan={2} className="px-3 py-2 text-right">Sumas</td>
                <td className="px-3 py-2 text-right font-mono">{money(cargos)}</td>
                <td className="px-3 py-2 text-right font-mono">{money(abonos)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ── Modal «Descontabilizar mes»: deshace las pólizas AUTOMÁTICAS por tipo ──
 * Sólo motor (CFDI/PUE/depreciación). Para re-generar limpio cuando algo se duplicó
 * (p. ej. correr «Compras» sobre CFDI que ya venían de un respaldo). */
/* ── Exportar el Libro diario a Excel, con fecha inicial y final ───────────── */
function ExportarExcel({ anio, mes }: { anio: number; mes: number }) {
  const ym = (a: number, m: number, last = false) => {
    const mm = m >= 1 && m <= 12 ? m : (last ? 12 : 1);
    const d = last ? new Date(a, mm, 0).getDate() : 1;
    return `${a}-${String(mm).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  };
  const [desde, setDesde] = useState(ym(anio, mes));
  const [hasta, setHasta] = useState(ym(anio, mes, true));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  // Si cambia el periodo del encabezado, re-sincroniza el rango por comodidad.
  useEffect(() => { setDesde(ym(anio, mes)); setHasta(ym(anio, mes, true)); }, [anio, mes]); // eslint-disable-line react-hooks/exhaustive-deps
  const exportar = async () => {
    setBusy(true); setErr('');
    try { await api.exportarLibroDiarioExcel(desde, hasta); }
    catch (e: any) { setErr(e?.response?.data?.message || e?.message || 'No se pudo exportar.'); }
    finally { setBusy(false); }
  };
  return (
    /* Las dos fechas van JUNTAS en su propia caja: son un rango, no dos campos
       sueltos, y antes se leían como parte de la fila de botones de arriba.
       El ancho es w-40 porque el campo lleva el botón del calendario adentro
       (pr-9): con w-32 la fecha salía cortada —«01/11/2…»—. */
    <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-gray-100 mt-3">
      <div className="inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-gray-50/70 px-3 py-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Del</span>
        <CampoFecha value={desde} onChange={setDesde} className="w-40" />
        <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">al</span>
        <CampoFecha value={hasta} onChange={setHasta} className="w-40" />
      </div>
      <button onClick={exportar} disabled={busy}
        title="Descarga el libro diario del rango de fechas en Excel (un renglón por movimiento)."
        className="inline-flex items-center gap-1.5 border border-emerald-300 bg-emerald-50 text-emerald-700 px-4 py-2 rounded-lg text-xs font-medium hover:bg-emerald-100 disabled:opacity-40">
        <Download size={14} /> {busy ? 'Generando…' : 'Exportar a Excel'}
      </button>
      {err && <span className="text-xs text-rose-600">{err}</span>}
    </div>
  );
}

const TIPOS_DESCONTAB: Array<[string, string]> = [
  ['ventas', 'Ventas'],
  ['cobros', 'Cobros de venta'],
  ['compras', 'Compras'],
  ['pagos', 'Pagos de compra'],
  ['pue', 'Pagos PUE (de contado)'],
  ['depreciacion', 'Depreciación'],
  ['nomina_recibida', 'Nómina recibida'],
];
function ModalDescontabilizar({ anio, mes, onCerrar, onHecho }:
  { anio: number; mes: number; onCerrar: () => void; onHecho: (texto: string) => void }) {
  const [sel, setSel] = useState<Set<string>>(new Set(TIPOS_DESCONTAB.map(([k]) => k)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const alternar = (k: string) => setSel((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const mesConcreto = mes >= 1 && mes <= 12;
  const periodo = mesConcreto ? `${MESES[mes]} ${anio}` : `${anio}`;

  const correr = async () => {
    if (!mesConcreto) { setError('Elige un MES concreto (no «Todo el año») para descontabilizar.'); return; }
    if (sel.size === 0) { setError('Marca al menos un tipo.'); return; }
    setBusy(true); setError('');
    try {
      const r: any = await api.descontabilizarMes(anio, mes, [...sel]);
      const d = r?.data || {};
      const detalle = Object.entries(d.porTipo || {}).filter(([, n]) => Number(n) > 0)
        .map(([k, n]) => `${TIPOS_DESCONTAB.find(([t]) => t === k)?.[1] || k}: ${n}`).join(' · ');
      onHecho(`${r?.message || 'Descontabilizado.'}${detalle ? ' (' + detalle + ')' : ''} Actualiza la balanza del mes («desde pólizas») antes de cerrar.`);
    } catch (e: any) { setError(e?.response?.data?.message || e?.message || 'No se pudo descontabilizar.'); }
    finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={onCerrar}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3 border-b bg-rose-50">
          <h3 className="font-semibold text-rose-800 flex items-center gap-2"><Undo2 size={18} /> Descontabilizar {periodo}</h3>
          <button onClick={onCerrar} className="text-gray-400 hover:text-gray-700"><X size={18} /></button>
        </div>
        <div className="p-5 space-y-3">
          <p className="text-sm text-gray-600">
            Borra las pólizas <b>automáticas</b> del mes (las del motor). <b>No</b> toca las importadas
            (CPQ/CTLK), las manuales, la apertura ni la conciliación bancaria.
          </p>
          <div className="space-y-1.5">
            {TIPOS_DESCONTAB.map(([k, label]) => (
              <label key={k} className="flex items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" checked={sel.has(k)} onChange={() => alternar(k)} /> {label}
              </label>
            ))}
          </div>
          <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2">
            Después vuelve a <b>Generar</b> lo que corresponda: con el candado nuevo ya no se duplica contra
            lo importado.
          </div>
          {error && <p className="text-sm text-rose-700">{error}</p>}
          <div className="flex items-center justify-end gap-2">
            <button onClick={onCerrar} className="px-3 py-1.5 rounded-lg text-sm text-gray-600 border hover:bg-gray-50">Cancelar</button>
            <button onClick={correr} disabled={busy}
              className="px-4 py-1.5 rounded-lg text-sm text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 flex items-center gap-1.5">
              <Undo2 size={15} /> {busy ? 'Descontabilizando…' : 'Descontabilizar'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── Editor de una póliza (reemplaza sus partidas; cuadra o no se guarda) ── */
const TIPO_POLIZA_LABEL: Record<string, string> = { DIARIO: 'Diario', INGRESO: 'Ingreso', EGRESO: 'Egreso' };

function EditorPoliza({ poliza, onCerrar, onGuardado }: any) {
  const [fecha, setFecha] = useState<string>(String(poliza.fecha || '').slice(0, 10));
  const [concepto, setConcepto] = useState<string>(poliza.concepto || '');
  const [lineas, setLineas] = useState<LineaPoliza[]>(
    (poliza.lineas || []).map((l: any) => ({
      codigo: l.codigo || '', nombre: l.nombre || '', concepto: l.concepto || '',
      cargo: Number(l.cargo) !== 0 ? String(l.cargo) : '',
      abono: Number(l.abono) !== 0 ? String(l.abono) : '',
    })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const ctasQ = useQuery({ queryKey: ['ctas-mov'], queryFn: () => api.getCuentasContables() });
  const cuentas: any[] = (ctasQ.data?.data?.cuentas || []).filter((c: any) => c.permite_movimientos);

  const onLinea = (i: number, patch: Partial<LineaPoliza>) => {
    setLineas((ls) => ls.map((l, k) => {
      if (k !== i) return l;
      const nl = { ...l, ...patch };
      if (patch.cargo) nl.abono = '';
      if (patch.abono) nl.cargo = '';
      return nl;
    }));
    setError('');
  };
  const cuadrar = (i: number, campo: 'cargo' | 'abono') => {
    setLineas((ls) => {
      const oc = round2(ls.reduce((a, l, k) => a + (k === i ? 0 : Number(l.cargo) || 0), 0));
      const oa = round2(ls.reduce((a, l, k) => a + (k === i ? 0 : Number(l.abono) || 0), 0));
      const falta = campo === 'cargo' ? round2(oa - oc) : round2(oc - oa);
      if (falta <= 0) return ls;
      return ls.map((l, k) => k === i ? { ...l, cargo: campo === 'cargo' ? String(falta) : '', abono: campo === 'abono' ? String(falta) : '' } : l);
    });
  };
  const agregar = () => setLineas((ls) => [...ls, { codigo: '', concepto: '', cargo: '', abono: '' }]);
  const quitar = (i: number) => setLineas((ls) => ls.length > 1 ? ls.filter((_, k) => k !== i) : ls);

  const sumaCargo = round2(lineas.reduce((a, l) => a + (Number(l.cargo) || 0), 0));
  const sumaAbono = round2(lineas.reduce((a, l) => a + (Number(l.abono) || 0), 0));
  const cuadra = sumaCargo === sumaAbono
    && lineas.filter((l) => l.codigo && (Number(l.cargo) !== 0 || Number(l.abono) !== 0)).length >= 2;

  const guardar = async () => {
    setBusy(true); setError('');
    try {
      await api.editarPoliza(poliza.id, {
        fecha, concepto: concepto.trim(),
        lineas: lineas
          .filter((l) => l.codigo && (Number(l.cargo) !== 0 || Number(l.abono) !== 0))
          .map((l) => ({ codigo: l.codigo.trim(), concepto: l.concepto.trim() || undefined, cargo: Number(l.cargo) || 0, abono: Number(l.abono) || 0 })),
      });
      onGuardado();
    } catch (e: any) { setError(e?.response?.data?.message || e.message || 'No se pudo guardar.'); }
    finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={onCerrar}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-5xl max-h-[90vh] overflow-y-auto ring-1 ring-indigo-200" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3 sticky top-0 bg-gradient-to-r from-indigo-700 to-indigo-600 text-white z-10">
          <div className="flex items-center gap-2.5">
            <h3 className="font-semibold text-base">Editar póliza #{poliza.folio}</h3>
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-white/25 font-medium">
              {TIPO_POLIZA_LABEL[poliza.tipo] || poliza.tipo || 'Diario'}
            </span>
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-white/15">{ETIQUETA[categoria(poliza)]}</span>
            {poliza.origen_uuid && (
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-white/15 font-mono" title="UUID del CFDI que originó la póliza">
                UUID: {poliza.origen_uuid}
              </span>
            )}
          </div>
          <button onClick={onCerrar} className="text-white/80 hover:text-white"><X size={18} /></button>
        </div>

        <div className="p-4 space-y-3">
          <div className="grid sm:grid-cols-[9rem_1fr] gap-3">
            <label className="block">
              <span className="text-xs text-gray-600">Fecha</span>
              <CampoFecha value={fecha} onChange={setFecha} className="input w-full" />
            </label>
            <label className="block">
              <span className="text-xs text-gray-600">Concepto</span>
              <input value={concepto} onChange={(e) => setConcepto(e.target.value)} className="input w-full" />
            </label>
          </div>

          <PartidasPoliza lineas={lineas} cuentas={cuentas}
            sumaCargo={sumaCargo} sumaAbono={sumaAbono}
            onLinea={onLinea} onCuadrar={cuadrar} onQuitar={quitar} idBase="editar-poliza" />

          <div className="flex flex-wrap items-center gap-3">
            <button onClick={agregar} className="flex items-center gap-1.5 border rounded-lg px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50"><Plus size={14} /> Agregar renglón</button>
            <span className={`text-sm ${cuadra ? 'text-emerald-700' : 'text-gray-500'}`}>
              {cuadra ? 'Sumas iguales' : sumaCargo === sumaAbono ? 'Captura los importes' : `Diferencia ${fmt2(round2(sumaCargo - sumaAbono))}`}
            </span>
            <button onClick={guardar} disabled={busy || !cuadra}
              className="ml-auto flex items-center gap-1.5 bg-primary text-white px-4 py-1.5 rounded-lg hover:opacity-90 disabled:opacity-50 text-sm">
              <Save size={15} /> {busy ? 'Guardando…' : 'Guardar'}
            </button>
          </div>
          {error && <p className="text-sm text-rose-700">{error}</p>}
        </div>
      </div>
    </div>
  );
}

/* Diagnóstico de cuadre / organización de XML del periodo: qué CFDI ya tienen
 * póliza, cuáles están listos, a cuáles les falta cuenta de producto (con las
 * claves) o bajaron sin XML, y si hay pólizas descuadradas. Solo lectura; se
 * calcula al abrirlo. Cierra el bucle con «Auto-asignar todo» y «Generar». */
function DiagnosticoCuadre({ anio, mes }: { anio: number; mes: number }) {
  const [abierto, setAbierto] = useState(false);
  const q = useQuery({
    queryKey: ['cuadre-cfdi', anio, mes],
    queryFn: () => api.getDiagnosticoCuadre(anio, mes),
    enabled: abierto,
  });
  const d: any = q.data?.data;

  const Fila = ({ titulo, x }: { titulo: string; x: any }) => (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs py-1.5 border-b last:border-0">
      <span className="font-medium text-gray-700 w-20">{titulo}</span>
      <span className="text-gray-500">{x.total} en total</span>
      <span className="text-emerald-700">{x.contabilizados} contabilizados</span>
      {x.desdeRespaldo > 0 && <span className="text-indigo-600" title="Ya traían póliza en el respaldo (CPQ/CTLK) — no las genera el motor">({x.desdeRespaldo} desde respaldo)</span>}
      {x.listos > 0 && <span className="text-sky-700">{x.listos} listos para generar</span>}
      {x.sinCuenta > 0 && <span className="text-amber-700">{x.sinCuenta} sin cuenta de producto</span>}
      {x.sinXml > 0 && <span className="text-gray-500">{x.sinXml} sin XML (metadato)</span>}
      {x.otros > 0 && <span className="text-gray-400">{x.otros} otros</span>}
      {x.noClasificados > 0 && <span className="text-gray-400">(+{x.noClasificados} sin revisar)</span>}
    </div>
  );

  return (
    <div className="border rounded-lg bg-white">
      <button onClick={() => setAbierto((v) => !v)}
        className="w-full flex items-center gap-2 px-3 py-2 text-sm text-gray-700 hover:bg-gray-50">
        {abierto ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        <Stethoscope size={15} className="text-primary" />
        <span className="font-medium">Cuadre de XML</span>
        <span className="text-xs text-gray-400">— qué falta por contabilizar y por qué</span>
      </button>
      {abierto && (
        <div className="px-3 pb-3">
          {q.isLoading && <p className="text-sm text-gray-500">Analizando…</p>}
          {d && (
            <div className="space-y-2">
              <div className="rounded-lg border divide-y px-3">
                <Fila titulo="Emitidos" x={d.emitidos} />
                <Fila titulo="Recibidos" x={d.recibidos} />
              </div>

              {(d.emitidos.clavesSinCuenta.length > 0 || d.recibidos.clavesSinCuenta.length > 0) && (
                <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2">
                  <p className="font-medium">Productos sin cuenta (asígnalos con «Auto-asignar todo», arriba):</p>
                  {d.emitidos.clavesSinCuenta.length > 0 && (
                    <p className="mt-0.5">Ventas: <span className="font-mono">{d.emitidos.clavesSinCuenta.slice(0, 12).join(', ')}{d.emitidos.clavesSinCuenta.length > 12 ? '…' : ''}</span></p>
                  )}
                  {d.recibidos.clavesSinCuenta.length > 0 && (
                    <p className="mt-0.5">Compras: <span className="font-mono">{d.recibidos.clavesSinCuenta.slice(0, 12).join(', ')}{d.recibidos.clavesSinCuenta.length > 12 ? '…' : ''}</span></p>
                  )}
                </div>
              )}

              <p className={`text-xs flex items-center gap-1.5 ${d.descuadradas > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                {d.descuadradas > 0 ? <AlertTriangle size={13} /> : <CheckCircle2 size={13} />}
                {d.descuadradas > 0 ? `${d.descuadradas} póliza(s) descuadrada(s) en el mes — revísalas.` : 'Ninguna póliza descuadrada.'}
              </p>

              <p className="text-[11px] text-gray-500">
                Los «listos» sólo esperan «Generar Ventas/Compras». Los «sin cuenta» necesitan «Auto-asignar
                todo» antes. Los «sin XML» (recibidos que bajaron como metadato) no se contabilizan hasta subir su XML.
              </p>
              <button onClick={() => q.refetch()} className="text-xs text-gray-500 hover:text-gray-700 underline">Actualizar</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default PolizasListaPage;
