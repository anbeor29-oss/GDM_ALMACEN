/**
 * DocsContabilizar — la pestaña «Ventas» / «Compras» del hub de Pólizas.
 *
 * Worklist de las facturas (tipo I) del periodo, ORDENADO por fecha y folio, en
 * el acomodo pedido por el usuario:
 *   Fecha · Folio · Nombre (cliente/proveedor) · Cuenta · [2ª cuenta] ·
 *   Subtotal · IVA · Total · 👁 (ver póliza) · estado (codificada/pendiente).
 *
 * Asiento (lo arma el motor; aquí se capturan las cuentas variables en combos del
 * catálogo y se contabiliza):
 *   Ventas  → Cargo CLIENTE (combo 105) · Abono Ingreso (fija) · Abono IVA por
 *             pagar (fija, de las asignaciones).
 *   Compras → Cargo GASTO/COMPRA/ACTIVO (combo, 2ª cuenta) · Cargo IVA por
 *             acreditar (fija) · Abono PROVEEDOR (combo, 1ª cuenta).
 *
 * Las cuentas capturadas MANDAN: el motor prefiere la cuenta del combo sobre su
 * resolución automática. «Que se vayan contabilizando en automático»: al cargar
 * el periodo corre el motor (idempotente) y deja PENDIENTES sólo las de cuenta
 * desconocida.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { TrendingUp, ShoppingCart, PlayCircle, RefreshCw, Search, Eye } from 'lucide-react';
import { FolderPlus } from 'lucide-react';
import api from '@/services/api';
import { AsientoModal } from '@/components/TablaComprobantesSat';
import { SelectorCuenta } from '@/components/SelectorCuenta';
import { ModalCrearSubcuenta } from '@/components/ModalCrearSubcuenta';
import { aniosContables } from '@/utils/anios';
import { useMascara } from '@/utils/cuenta';
import { confirmar } from '@/utils/avisos';
import { fechaMx } from '@/utils/fecha';

const money = (n: any, moneda = 'MXN') =>
  new Intl.NumberFormat('es-MX', { style: 'currency', currency: (moneda || 'MXN').trim() || 'MXN' })
    .format(Number(n) || 0);
const round2 = (n: any) => Math.round((Number(n) || 0) * 100) / 100;
const fechaCorta = (s?: string) => fechaMx(s);
const folioDe = (c: any) => [c.serie, c.folio].filter(Boolean).join('-') || '—';
const MESES = ['Todo el año', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

/**
 * Nombre de un cliente/proveedor normalizado para COMPARAR por razón social: en
 * MAYÚSCULAS, sin acentos ni puntuación, y sin la FORMA LEGAL al final (SA de CV,
 * S de RL de CV, SAPI de CV, SC, SAS, AC…). Así «DISTRIBUIDORA DE LUBRICANTES SA DE
 * CV» y «DISTRIBUIDORA DE LUBRICANTES» caen al MISMO texto. Sólo se quita la forma
 * legal al FINAL, nunca un «DE»/«CV» en medio del nombre real.
 */
export function normRazon(nombre?: string | null): string {
  let s = String(nombre || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
  s = s.replace(/[.,]/g, '').replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  const legal = /\s+(SOCIEDAD ANONIMA|SA DE CV|S DE RL DE CV|SAPI DE CV|SAPI|SAS|SA|S DE RL|SRL|SC|SCL|AC|DE CV|CV)$/;
  let prev = '';
  while (s !== prev && s.length > 2) { prev = s; s = s.replace(legal, '').trim(); }
  return s;
}

/** IVA derivado del documento: total − (subtotal − descuento). NULL si no hay subtotal. */
function ivaDe(c: any): number | null {
  if (c.subtotal == null) return null;
  return round2(Number(c.total || 0) - (Number(c.subtotal || 0) - Number(c.descuento || 0)));
}

/* ── Íconos de estado, diseñados a juego con los de comprobantes (documento) ──
 * Codificada: documento con sello de verificación (verde). Pendiente: documento
 * con puntos suspensivos (ámbar) = «aún por asentar». */
export function IconoCodificada({ size = 17 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="text-emerald-600">
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5" />
      <path d="m9 14.5 1.8 1.8L15 12.5" />
    </svg>
  );
}
export function IconoPendiente({ size = 17 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="text-amber-500">
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5" />
      <circle cx="9" cy="15.5" r=".6" fill="currentColor" stroke="none" />
      <circle cx="12" cy="15.5" r=".6" fill="currentColor" stroke="none" />
      <circle cx="15" cy="15.5" r=".6" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function DocsContabilizar({ modo }: { modo: 'ventas' | 'compras' }) {
  const qc = useQueryClient();
  const ventas = modo === 'ventas';
  const direccion = ventas ? 'emitidos' : 'recibidos';
  const hoy = new Date();
  const [anio, setAnio] = useState(hoy.getFullYear());
  const [mes, setMes] = useState<number>(hoy.getMonth() + 1);
  const [buscar, setBuscar] = useState('');
  const [asiento, setAsiento] = useState<string | null>(null);
  const [verCfdi, setVerCfdi] = useState<string | null>(null);   // UUID del CFDI a previsualizar (conceptos)
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [sugiriendo, setSugiriendo] = useState(false);
  // Orden de la lista: por fecha (default) o por nombre del cliente/proveedor; clic en el
  // encabezado alterna la dirección. Pedido para capturar más rápido cuentas repetidas.
  const [orden, setOrden] = useState<{ col: 'fecha' | 'nombre'; dir: 1 | -1 }>({ col: 'fecha', dir: 1 });
  const ordenarPor = (col: 'fecha' | 'nombre') =>
    setOrden((o) => (o.col === col ? { col, dir: (o.dir === 1 ? -1 : 1) as 1 | -1 } : { col, dir: 1 }));
  const flecha = (col: 'fecha' | 'nombre') => (orden.col === col ? (orden.dir === 1 ? ' ▲' : ' ▼') : '');
  // Apagado por defecto: el mes queda VACÍO hasta que el usuario pulse «Generar
  // pólizas» (pedido: al descontabilizar no debe re-llenarse solo). El toggle sigue.
  const [autoOn, setAutoOn] = useState(false);
  const anios = aniosContables();
  const claveVista: any[] = ['sat-vista', direccion, anio, mes];
  const autoRef = useRef<string>('');

  const q = useQuery({
    queryKey: claveVista,
    queryFn: () => api.getSatComprobantesVista({ direccion, anio, mes }),
  });

  // Catálogo de movimientos para los combos. El combo despliega el catálogo:
  // clientes (agrupador 105), proveedores (201/205) y, para la 2ª cuenta de
  // compras, TODO el catálogo (gasto/compra/activo/costo).
  const ctasQ = useQuery({ queryKey: ['ctas-mov'], queryFn: () => api.getCuentasContables() });
  const ctas = useMemo(() => {
    const all: any[] = (ctasQ.data?.data?.cuentas || []).filter((c: any) => c.permite_movimientos);
    const opt = (c: any) => ({ codigo: c.codigo, nombre: c.nombre });
    const fam = (prefs: string[]) => {
      const f = all.filter((c: any) => prefs.some((p) => String(c.codigo_agrupador || '').startsWith(p)));
      return (f.length ? f : all).map(opt);
    };
    return { cliente: fam(['105']), proveedor: fam(['201', '205']), gasto: all.map(opt) };
  }, [ctasQ.data]);

  // Sólo FACTURAS (tipo I). Orden pedido: por fecha y, dentro del día, por folio.
  const filas = useMemo(() => {
    const todas: any[] = q.data?.data?.comprobantes || [];
    const t = buscar.trim().toLowerCase();
    return todas
      .filter((c) => (c.tipo_comprobante || 'I') === 'I')
      .filter((c) => !t || [c.contraparte_nombre, c.contraparte_rfc, c.folio, c.cuenta_contable]
        .some((v) => String(v || '').toLowerCase().includes(t)))
      .sort((a, b) => {
        let r: number;
        if (orden.col === 'nombre') {
          r = String(a.contraparte_nombre || '').localeCompare(String(b.contraparte_nombre || ''), 'es');
          if (r === 0) r = String(a.fecha_emision || '').localeCompare(String(b.fecha_emision || ''));
        } else {
          const fa = String(a.fecha_emision || ''), fb = String(b.fecha_emision || '');
          r = fa === fb ? folioDe(a).localeCompare(folioDe(b)) : fa.localeCompare(fb);
        }
        return r * orden.dir;
      });
  }, [q.data, buscar, orden]);

  const tot = useMemo(() => {
    let sub = 0, iva = 0, total = 0, pend = 0;
    for (const c of filas) {
      sub += Number(c.subtotal || 0);
      iva += ivaDe(c) || 0;
      total += Number(c.total || 0);
      if (!c.contabilizado) pend++;
    }
    return { sub: round2(sub), iva: round2(iva), total: round2(total), pend, n: filas.length };
  }, [filas]);

  const contabilizar = async (silencioso = false) => {
    setBusy(true); if (!silencioso) setMsg('');
    try {
      // mes === 0 = «Todo el año»: hay que pedir el AÑO completo (si no, el backend arma una
      // fecha inválida «AAAA-00-01» → error de Postgres «date/time field value out of range»).
      const r: any = ventas ? await api.generarVentas(anio, mes, mes === 0) : await api.generarCompras(anio, mes, mes === 0);
      const d = r?.data || {};
      const om = (d.omitidas || []) as Array<{ folio: string; motivo: string }>;
      let m = `${d.creadas ?? 0} póliza(s) generada(s).`;
      if (ventas && d.cobrosPue) m += ` ${d.cobrosPue} cobro(s) PUE.`;
      if (!ventas && d.pagosPue) m += ` ${d.pagosPue} pago(s) PUE.`;
      if (om.length) m += ` ${om.length} pendiente(s) por cuenta: ${om.slice(0, 3).map((o) => `${o.folio} (${o.motivo})`).join(' · ')}${om.length > 3 ? '…' : ''}.`;
      if (!silencioso || (d.creadas ?? 0) > 0) setMsg(m);
      qc.invalidateQueries({ queryKey: claveVista });
      qc.invalidateQueries({ queryKey: ['polizas'] });
      qc.invalidateQueries({ queryKey: ['asiento'] });
    } catch (e: any) { if (!silencioso) setMsg(e?.response?.data?.message || e?.message || 'No se pudo contabilizar.'); }
    finally { setBusy(false); }
  };

  // Si una factura sale «codificada» pero su póliza no aparece (está ligada a un
  // respaldo de OTRO periodo), esto DESLIGA ese respaldo y la recodifica en el mes.
  const recodificar = async () => {
    if (!(await confirmar('Esto DESLIGA el enlace de respaldo de las facturas del mes que NO tienen póliza propia y las recodifica en el periodo. No borra ninguna póliza existente. ¿Continuar?'))) return;
    setBusy(true); setMsg('');
    try {
      const r: any = await api.recodificarPeriodo(anio, mes, modo);
      const d = r?.data || {};
      let m = `Recodificado: ${d.desligados ?? 0} desligada(s), ${d.creadas ?? 0} póliza(s) generada(s).`;
      if (d.omitidas?.length) m += ` ${d.omitidas.length} pendiente(s): ${d.omitidas.slice(0, 2).map((o: any) => `${o.folio} (${o.motivo})`).join(' · ')}${d.omitidas.length > 2 ? '…' : ''}.`;
      setMsg(m);
      qc.invalidateQueries({ queryKey: claveVista });
      qc.invalidateQueries({ queryKey: ['polizas'] });
      qc.invalidateQueries({ queryKey: ['asiento'] });
    } catch (e: any) { setMsg(e?.response?.data?.message || e?.message || 'No se pudo recodificar.'); }
    finally { setBusy(false); }
  };

  // «Sugerir cuentas por nombre»: rellena la cuenta del cliente/proveedor (1ª columna)
  // buscando la RAZÓN SOCIAL del documento en el catálogo (ignora SA de CV, S de RL…).
  // Sólo toca las filas SIN cuenta y no canceladas; la 2ª cuenta (gasto) la captura el
  // usuario. Es justo lo pedido: automatizar la cuenta del tercero para capturar sólo el gasto.
  /**
   * La cuenta del TERCERO (1ª columna), propuesta renglón por renglón.
   *
   * Es la misma regla que ya usaba el botón masivo «Sugerir cuentas por
   * nombre», sólo que ahora también se ofrece de una en una. El botón masivo
   * sirve cuando hay cincuenta; cuando hay tres, abrir el combo y teclear es
   * más trabajo que un clic, y además no se ve qué habría hecho el botón.
   *
   * NO SE ARRASTRA NADA del renglón de arriba: si el nombre no está en el
   * catálogo no hay propuesta, y se crea con el botón de la carpeta. Heredar la
   * cuenta del proveedor anterior es lo que mete el gasto de uno en la cuenta
   * de otro, y no deja rastro de que fue un descuido.
   */
  const porNombreCta = useMemo(() => {
    const m = new Map<string, { codigo: string; nombre: string }>();
    for (const o of (ventas ? ctas.cliente : ctas.proveedor)) {
      const k = normRazon(o.nombre);
      if (k && !m.has(k)) m.set(k, o);
    }
    return m;
  }, [ctas.cliente, ctas.proveedor, ventas]);

  const sugTercero = (nombre?: string | null) => {
    const o = nombre ? porNombreCta.get(normRazon(nombre)) : undefined;
    return o ? { codigo: o.codigo, nombre: o.nombre, veces: 0, ultima: null, distintas: 1 } : null;
  };

  /* Lo que esta empresa ya decidió para cada proveedor. Sólo en compras: en
   * ventas la segunda cuenta no existe. */
  const sugGastoQ = useQuery({
    queryKey: ['sug-cuenta-gasto'],
    queryFn: () => api.sugerenciasCuentaGasto(),
    enabled: !ventas,
    staleTime: 60 * 1000,
  });
  const sugGasto: Record<string, any> = sugGastoQ.data?.data || {};

  /** Cuántos renglones pendientes tienen una propuesta esperando. */
  const conSugerencia = ventas ? 0 : filas.filter((c) =>
    !c.cuenta_contable_2 && sugGasto[c.contraparte_rfc || '']?.nombre &&
    String(c.estado_sat || '').toLowerCase() !== 'cancelado').length;

  /**
   * Pone la propuesta en TODOS los que están vacíos.
   *
   * El trabajo lo hace el servidor y no un bucle de esta pantalla: así el
   * «sólo si sigue vacía» lo impone el propio UPDATE, y no depende de que la
   * lista que el navegador tiene cargada siga siendo la de la base.
   */
  const aplicarCuentaGasto = async () => {
    setSugiriendo(true); setMsg('');
    try {
      const pend = filas
        .filter((c) => !c.cuenta_contable_2 && String(c.estado_sat || '').toLowerCase() !== 'cancelado')
        .map((c) => c.id);
      const r: any = await api.aplicarCuentaGasto(pend);
      const d = r?.data || {};
      qc.invalidateQueries({ queryKey: claveVista });
      qc.invalidateQueries({ queryKey: ['polizas'] });
      setMsg(d.aplicadas
        ? `Se pusieron ${d.aplicadas} cuenta(s) de gasto con la que ya se le había puesto a cada proveedor` +
          (d.sinHistoria ? ` · ${d.sinHistoria} sin historia todavía (la primera se captura a mano)` : '') +
          (d.cuentaPerdida ? ` · ${d.cuentaPerdida} apuntaban a una cuenta que ya no está en el catálogo` : '') + '.'
        : (d.sinHistoria
          ? `Ninguno de los ${d.sinHistoria} pendiente(s) tiene historia de la que aprender: captura la primera a mano y la siguiente ya vendrá propuesta.`
          : 'No había ninguna cuenta de gasto vacía que rellenar.'));
    } catch (e: any) { setMsg(e?.response?.data?.message || e?.message || 'No se pudieron poner las cuentas de gasto.'); }
    finally { setSugiriendo(false); }
  };

  const sugerirPorNombre = async () => {
    setSugiriendo(true); setMsg('');
    try {
      const opciones = ventas ? ctas.cliente : ctas.proveedor;
      // razón normalizada → código (la PRIMERA cuenta que la tenga gana; por eso conviene
      // haber fusionado antes las duplicadas en «Cuentas duplicadas»).
      const porNombre = new Map<string, string>();
      for (const o of opciones) {
        const k = normRazon(o.nombre);
        if (k && !porNombre.has(k)) porNombre.set(k, o.codigo);
      }
      const pend = filas.filter((c) =>
        !c.cuenta_contable && c.contraparte_nombre &&
        String(c.estado_sat || '').toLowerCase() !== 'cancelado');
      let aplicadas = 0; let sinMatch = 0;
      for (const c of pend) {
        const cod = porNombre.get(normRazon(c.contraparte_nombre));
        if (cod) { await api.setSatCuentaContable(c.id, cod); aplicadas++; } else sinMatch++;
      }
      qc.invalidateQueries({ queryKey: claveVista });
      qc.invalidateQueries({ queryKey: ['polizas'] });
      setMsg(aplicadas
        ? `Se asignaron ${aplicadas} cuenta(s) de ${ventas ? 'cliente' : 'proveedor'} por nombre` +
          (sinMatch ? ` · ${sinMatch} sin coincidencia (créalas o captúralas a mano)` : '') +
          `. Falta sólo la cuenta de ${ventas ? 'ingreso' : 'gasto'}.`
        : `No hubo coincidencia de nombre en el catálogo para las ${pend.length} pendiente(s).`);
    } catch (e: any) { setMsg(e?.response?.data?.message || e?.message || 'No se pudieron sugerir las cuentas.'); }
    finally { setSugiriendo(false); }
  };

  // «Que se vayan contabilizando en automático»: una corrida por periodo cuando
  // hay pendientes (el motor es idempotente; deja fuera las de cuenta desconocida).
  useEffect(() => {
    const key = `${modo}-${anio}-${mes}`;
    if (!autoOn || q.isLoading || busy || autoRef.current === key) return;
    if (tot.pend > 0) { autoRef.current = key; contabilizar(true); }
  }, [q.data, tot.pend, q.isLoading, busy, autoOn, modo, anio, mes]); // eslint-disable-line react-hooks/exhaustive-deps

  const Icono = ventas ? TrendingUp : ShoppingCart;
  const chip = ventas ? 'text-emerald-700' : 'text-sky-700';
  const btn = ventas ? 'border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                     : 'border-sky-300 bg-sky-50 text-sky-700 hover:bg-sky-100';
  const nCols = ventas ? 9 : 10;   // columnas de la tabla (para el colSpan de vacío/carga)
  const preSpan = ventas ? 4 : 5;  // columnas antes de «Subtotal» (para el pie de sumas)

  return (
    <div className="space-y-4">
      {/* Encabezado + periodo */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-4 flex flex-wrap items-center gap-3">
        <Icono className={chip} size={22} />
        <div>
          <h2 className="font-semibold text-gray-900">{ventas ? 'Ventas' : 'Compras'} del periodo</h2>
          <p className="text-xs text-gray-500">
            {ventas ? 'Cargo al cliente · abono a ingreso e IVA por pagar.' : 'Cargo a gasto/compra/activo e IVA por acreditar · abono al proveedor.'}
          </p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <select value={mes} onChange={(e) => setMes(Number(e.target.value))} className="input py-1.5 text-sm">
            {MESES.map((m, i) => <option key={i} value={i}>{m}</option>)}
          </select>
          <select value={anio} onChange={(e) => setAnio(Number(e.target.value))} className="input py-1.5 text-sm w-24">
            {anios.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
          <div className="relative">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
            <input value={buscar} onChange={(e) => setBuscar(e.target.value)}
              placeholder={ventas ? 'Cliente, RFC…' : 'Proveedor, RFC…'}
              className="input pl-8 py-1.5 text-sm w-40" />
          </div>
          <button onClick={() => q.refetch()} className="text-gray-500 hover:text-gray-700" title="Actualizar">
            <RefreshCw size={16} className={q.isFetching ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {/* Acción + resumen */}
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={() => contabilizar(false)} disabled={busy}
          className={`inline-flex items-center gap-1.5 border px-3 py-1.5 rounded-lg text-sm font-medium disabled:opacity-40 ${btn}`}>
          <PlayCircle size={15} /> {busy ? 'Generando pólizas…' : `Generar pólizas${tot.pend ? ` (${tot.pend} pend.)` : ''}`}
        </button>
        <label className="flex items-center gap-1 text-xs text-gray-500" title="Al abrir el periodo, contabiliza solo las que tengan cuenta conocida">
          <input type="checkbox" checked={autoOn} onChange={(e) => setAutoOn(e.target.checked)} /> automático
        </label>
        <button onClick={sugerirPorNombre} disabled={busy || sugiriendo}
          title={`Rellena la cuenta del ${ventas ? 'cliente' : 'proveedor'} (1ª columna) buscando su nombre en el catálogo, ignorando SA de CV / S de RL, etc. Sólo las que están sin cuenta. Tip: fusiona antes las duplicadas en «Cuentas duplicadas».`}
          className="text-xs border border-violet-300 bg-violet-50 text-violet-700 px-2.5 py-1.5 rounded-lg hover:bg-violet-100 disabled:opacity-40">
          {sugiriendo ? 'Sugiriendo…' : `Sugerir cuentas por nombre`}
        </button>
        {!ventas && conSugerencia > 0 && (
          <button onClick={aplicarCuentaGasto} disabled={busy || sugiriendo}
            title="Rellena la cuenta de GASTO (2ª columna) con la que esta empresa ya le puso a cada proveedor en facturas anteriores. Sólo las que están vacías: nunca pisa una capturada a mano. Las de proveedores sin historia se quedan como están."
            className="text-xs border border-emerald-300 bg-emerald-50 text-emerald-700 px-2.5 py-1.5 rounded-lg hover:bg-emerald-100 disabled:opacity-40">
            {sugiriendo ? 'Poniendo…' : `Usar la cuenta de gasto de siempre (${conSugerencia})`}
          </button>
        )}
        <button onClick={recodificar} disabled={busy}
          title="¿La factura sale «codificada» pero el ojo no muestra su póliza? Está ligada a un respaldo de otro periodo. Esto la desliga y la recodifica en el mes."
          className="text-xs border border-amber-300 bg-amber-50 text-amber-700 px-2.5 py-1.5 rounded-lg hover:bg-amber-100 disabled:opacity-40">
          Recodificar respaldo
        </button>
        <span className="text-xs text-gray-500">{tot.n} factura(s) · {tot.pend} pendiente(s) · {tot.n - tot.pend} codificada(s)</span>
        <div className="ml-auto text-xs text-gray-500 flex gap-4">
          <span>Subtotal <b className="text-gray-700 tabular-nums">{money(tot.sub)}</b></span>
          <span>IVA <b className="text-gray-700 tabular-nums">{money(tot.iva)}</b></span>
          <span>Total <b className="text-gray-800 tabular-nums">{money(tot.total)}</b></span>
        </div>
      </div>
      {msg && <p className="text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">{msg}</p>}

      {/* Tabla — acomodo: Fecha · Folio · Nombre · Cuenta · [2ª cuenta] · Subtotal · IVA · Total · ojo · estado */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 border-b">
            <tr className="text-xs font-semibold text-gray-600">
              <th onClick={() => ordenarPor('fecha')} title="Ordenar por fecha"
                className="px-3 py-2 text-left bg-amber-100/70 cursor-pointer select-none hover:bg-amber-100 whitespace-nowrap">Fecha{flecha('fecha')}</th>
              <th className="px-3 py-2 text-left">Folio</th>
              <th onClick={() => ordenarPor('nombre')} title="Ordenar por nombre"
                className={`px-3 py-2 text-left cursor-pointer select-none whitespace-nowrap ${ventas ? 'bg-emerald-100/70 hover:bg-emerald-100' : 'bg-sky-100/70 hover:bg-sky-100'}`}>{ventas ? 'Cliente' : 'Proveedor'}{flecha('nombre')}</th>
              <th className="px-3 py-2 text-left">{ventas ? 'Cuenta (cliente)' : 'Cuenta (proveedor)'}</th>
              {!ventas && <th className="px-3 py-2 text-left">2ª cuenta (gasto/activo)</th>}
              <th className="px-3 py-2 text-right">Subtotal</th>
              <th className="px-3 py-2 text-right">IVA</th>
              <th className="px-3 py-2 text-right">Total</th>
              <th className="px-3 py-2 text-center w-16">Póliza</th>
              <th className="px-3 py-2 text-center w-12">Estado</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {q.isLoading && (
              <tr><td colSpan={nCols} className="px-3 py-6 text-center text-gray-500">Cargando…</td></tr>
            )}
            {!q.isLoading && filas.length === 0 && (
              <tr><td colSpan={nCols} className="px-3 py-8 text-center text-gray-500 italic">
                Sin facturas {ventas ? 'emitidas' : 'recibidas'} en {mes ? MESES[mes] : 'el año'} {anio}.
              </td></tr>
            )}
            {filas.map((c) => {
              const iva = ivaDe(c);
              const cancelado = String(c.estado_sat || '').toLowerCase() === 'cancelado';
              return (
                <tr key={c.id} className={cancelado ? 'bg-rose-50/40' : 'hover:bg-gray-50'}>
                  <td className="px-3 py-2 whitespace-nowrap text-gray-700 bg-amber-50/70">{fechaCorta(c.fecha_emision)}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <button onClick={() => c.uuid && setVerCfdi(c.uuid)} disabled={!c.uuid}
                      title="Ver los conceptos del CFDI (de qué es el gasto)"
                      className="text-emerald-600 hover:underline font-medium disabled:text-gray-400 disabled:no-underline">
                      {folioDe(c)}
                    </button>
                  </td>
                  <td className={`px-3 py-2 ${ventas ? 'bg-emerald-50/70' : 'bg-sky-50/70'}`}><p className="truncate max-w-[14rem]" title={c.contraparte_nombre}>{c.contraparte_nombre || '—'}</p></td>
                  <td className="px-3 py-2">
                    <ComboCuenta id={c.id} valor={c.cuenta_contable} campo="cuenta"
                      opciones={ventas ? ctas.cliente : ctas.proveedor} claveVista={claveVista}
                      sugerencia={sugTercero(c.contraparte_nombre)} />
                  </td>
                  {!ventas && (
                    <td className="px-3 py-2">
                      <ComboCuenta id={c.id} valor={c.cuenta_contable_2} campo="cuenta2"
                        opciones={ctas.gasto} claveVista={claveVista}
                        sugerencia={sugGasto[c.contraparte_rfc || ''] || null} />
                    </td>
                  )}
                  <td className="px-3 py-2 text-right tabular-nums text-gray-700">{c.subtotal != null ? money(c.subtotal, c.moneda) : '—'}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-gray-700">{iva != null ? money(iva, c.moneda) : '—'}</td>
                  <td className="px-3 py-2 text-right tabular-nums font-semibold text-gray-900">{money(c.total, c.moneda)}</td>
                  <td className="px-3 py-2 text-center">
                    <button onClick={() => setAsiento(c.uuid)} title="Ver / previsualizar la póliza"
                      className="text-gray-300 hover:text-sky-600"><Eye size={17} /></button>
                  </td>
                  <td className="px-3 py-2 text-center">
                    {cancelado
                      ? <span className="text-[11px] text-rose-600" title="Cancelado ante el SAT">Cancelado</span>
                      : c.contabilizado
                        ? <span title="Codificada (ya tiene póliza)"><IconoCodificada /></span>
                        : <span title="Pendiente de codificar"><IconoPendiente /></span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
          {filas.length > 0 && (
            <tfoot>
              <tr className="border-t-2 bg-gray-50 font-semibold text-gray-800">
                <td colSpan={preSpan} className="px-3 py-2 text-right text-xs text-gray-500">Sumas del periodo</td>
                <td className="px-3 py-2 text-right tabular-nums">{money(tot.sub)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{money(tot.iva)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{money(tot.total)}</td>
                <td colSpan={2}></td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <p className="text-[11px] text-gray-400 px-1">
        Orden por fecha y folio. El <b>ojo</b> previsualiza la póliza; el {ventas ? 'cobro' : 'pago'} que cancela la
        cuenta por {ventas ? 'cobrar' : 'pagar'} se hace en «{ventas ? 'Cobro de ventas' : 'Pago de compras'}».
        <IconoCodificada size={13} /> codificada · <IconoPendiente size={13} /> pendiente.
      </p>

      {asiento && (
        <AsientoModal uuid={asiento} onClose={() => setAsiento(null)} claveVista={claveVista} />
      )}
      {verCfdi && <ConceptosCfdiModal uuid={verCfdi} onClose={() => setVerCfdi(null)} />}
    </div>
  );
}

/* ── Previsualización del CFDI: sus CONCEPTOS (de qué es el gasto/venta), para codificar
 *    más fácil sin ir a la pantalla «XML del SAT». Se abre con el folio verde de la lista. */
function ConceptosCfdiModal({ uuid, onClose }: { uuid: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['cfdi-conceptos', uuid], queryFn: () => api.getCfdiConceptos(uuid) });
  const d: any = q.data?.data;
  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-start justify-center p-4 overflow-y-auto" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl my-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-2.5 border-b">
          <span className="text-sm font-semibold text-gray-700">Conceptos del CFDI</span>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700 text-xl leading-none">×</button>
        </div>
        <div className="p-5 space-y-3">
          {q.isLoading && <p className="text-center text-gray-500 py-6">Cargando…</p>}
          {q.isError && <p className="text-sm text-rose-600 bg-rose-50 border border-rose-200 rounded px-3 py-2">{(q.error as any)?.response?.data?.message || 'No se pudo leer el CFDI.'}</p>}
          {d && (
            <>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm border-b pb-3">
                <b>{d.folio}</b>
                <span className="text-gray-600 truncate max-w-xs" title={d.nombre}>{d.nombre}</span>
                <span className="font-mono text-xs text-gray-500">{d.rfc}</span>
                <span className="ml-auto font-semibold">{money(d.total, d.moneda)}</span>
              </div>
              {d.sinXml ? (
                <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded px-3 py-2">
                  Este comprobante bajó como <b>metadato</b> (sin XML), así que no hay conceptos que mostrar.
                </p>
              ) : !d.conceptos?.length ? (
                <p className="text-sm text-gray-500 italic">El CFDI no trae conceptos.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 border-b">
                    <tr className="text-xs font-semibold text-gray-600">
                      <th className="px-3 py-1.5 text-left">Clave SAT</th>
                      <th className="px-3 py-1.5 text-left">Descripción</th>
                      <th className="px-3 py-1.5 text-right">Importe</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {d.conceptos.map((cn: any, i: number) => (
                      <tr key={i}>
                        <td className="px-3 py-1.5 font-mono text-xs text-gray-500 align-top">{cn.clave}</td>
                        <td className="px-3 py-1.5 text-gray-800">{cn.descripcion}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums text-gray-700">{money(cn.importe, d.moneda)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <p className="text-[11px] text-gray-400">Con esto sabes de qué es el gasto para asignar la 2ª cuenta.</p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/* ── Combo de cuenta (datalist: despliega el catálogo; se escribe o se elige) ──
 * campo='cuenta' guarda la cuenta_contable (cliente/proveedor); campo='cuenta2'
 * guarda la cuenta_contable_2 (gasto/compra/activo de compras). */
export function ComboCuenta({ id, valor, opciones, campo, claveVista, sugerencia }: {
  id: string; valor?: string | null; opciones: Array<{ codigo: string; nombre: string }>;
  campo: 'cuenta' | 'cuenta2'; claveVista: any[];
  /** Lo que esta empresa le puso antes a este proveedor. Se PROPONE, no se pone. */
  sugerencia?: { codigo: string; nombre: string; veces: number; ultima: string | null; distintas: number } | null;
}) {
  const qc = useQueryClient();
  const mascara = useMascara();
  const [texto, setTexto] = useState(valor || '');
  const [guardando, setGuardando] = useState(false);
  const [crear, setCrear] = useState(false);
  useEffect(() => { setTexto(valor || ''); }, [valor]);

  const guardar = async (nuevo?: string) => {
    const v = (nuevo ?? texto).trim();
    if ((v || '') === (valor || '')) return;
    setGuardando(true);
    try {
      if (campo === 'cuenta2') await api.setSatCuentaContable2(id, v || null);
      else await api.setSatCuentaContable(id, v || null);
      qc.invalidateQueries({ queryKey: claveVista });
      qc.invalidateQueries({ queryKey: ['polizas'] });
    } finally { setGuardando(false); }
  };
  /* La propuesta sólo se ofrece si el campo está VACÍO y la cuenta sigue en el
   * catálogo. Una sugerencia sobre un campo ya lleno no es una ayuda, es una
   * invitación a deshacer lo que alguien decidió; y una que apunta a una cuenta
   * borrada guardaría un código muerto. */
  const proponer = !texto.trim() && !!sugerencia?.codigo && !!sugerencia?.nombre;

  return (
    <div className="flex items-center gap-1">
      <div className="w-40">
        <SelectorCuenta
          cuentas={opciones.map((o) => ({ id: o.codigo, codigo: o.codigo, nombre: o.nombre }))}
          value={texto} mascara={mascara} permitirCrear={false}
          placeholder="— asignar"
          className={`text-xs font-mono ${guardando ? 'opacity-50' : ''}`}
          onChange={(cod) => { setTexto(cod); guardar(cod); }} />
        {proponer && (
          <button type="button" onClick={() => { setTexto(sugerencia!.codigo); guardar(sugerencia!.codigo); }}
            disabled={guardando}
            title={sugerencia!.veces > 0
              ? `Es la que esta empresa le puso a este proveedor en ${sugerencia!.veces} factura(s)` +
                (sugerencia!.ultima ? `, la última el ${sugerencia!.ultima.split('-').reverse().join('/')}` : '') +
                (sugerencia!.distintas > 1
                  ? `. OJO: a este proveedor se le han puesto ${sugerencia!.distintas} cuentas distintas, ésta es sólo la más usada.`
                  : '.')
              : `«${sugerencia!.nombre}» del catálogo coincide con el nombre de esta contraparte. Compruébalo antes de usarla.`}
            className="mt-0.5 w-full text-left text-[11px] text-gray-400 hover:text-emerald-700 truncate disabled:opacity-40">
            <span className="text-emerald-600">✓ usar</span>{' '}
            <span className="font-mono">{sugerencia!.codigo}</span>
            {sugerencia!.veces > 0 && (
              <span className="text-gray-400"> ({sugerencia!.veces}×{sugerencia!.distintas > 1 ? ' ⚠' : ''})</span>
            )}
          </button>
        )}
      </div>
      <button type="button" onClick={() => setCrear(true)} title="Crear una cuenta nueva en el catálogo"
        className="text-gray-300 hover:text-emerald-600 shrink-0"><FolderPlus size={15} /></button>
      {crear && (
        <ModalCrearSubcuenta codigo={texto.trim()} mascara={mascara}
          onHecho={(cod) => { setTexto(cod); setCrear(false); guardar(cod); }}
          onCerrar={() => setCrear(false)} />
      )}
    </div>
  );
}

export default DocsContabilizar;
