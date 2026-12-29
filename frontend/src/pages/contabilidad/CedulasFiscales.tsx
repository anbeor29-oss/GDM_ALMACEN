/**
 * Cédulas fiscales (papel de trabajo) — determinación mensual de impuestos.
 *
 *  · ISR de Persona Física con Actividad Empresarial y Profesional (régimen 612):
 *    pago provisional acumulado (tarifa Art. 96 acumulada al mes).
 *  · Cédula de IVA (mensual, definitivo) — para cualquier régimen.
 *
 * Los datos salen de los CFDI (ingresos = emitidos, deducciones = recibidos). Se
 * activa por RÉGIMEN FISCAL: la de ISR solo si la empresa es 612; la de IVA para
 * todas. PRIMERA VERSIÓN: coteja los números contra tu papel de trabajo.
 */
import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileSpreadsheet, Info, Download } from 'lucide-react';
import api from '@/services/api';
import { claseOpcion } from '@/utils/coloresOpciones';
import { aniosContables } from '@/utils/anios';
import { PapelCapituloX } from './PapelCapituloX';
import { PanelDiesel } from './PanelDiesel';
import { PanelCasetas } from './PanelCasetas';
import { PanelAgro } from './PanelAgro';
import { PanelMarino } from './PanelMarino';

const money = (n: any) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(n) || 0);
const pct = (n: any) => `${((Number(n) || 0) * 100).toFixed(2)}%`;

type Def = [string, string, ('money' | 'pct' | 'coef' | 'seccion')?, boolean?];

const FILAS_ISR: Def[] = [
  ['Ingreso del periodo', 'ingresoMes'],
  ['(=) Ingresos acumulables', 'ingresoAcum'],
  ['(−) Deducciones del periodo', 'deduccionMes'],
  ['(=) Deducciones acumuladas', 'deduccionAcum'],
  ['(=) BASE GRAVABLE', 'base', 'money', true],
  ['(−) Límite inferior', 'limiteInferior'],
  ['(=) Excedente s/lím. inf.', 'excedente'],
  ['(×) % de tasa', 'pct', 'pct'],
  ['(=) Impuesto marginal', 'marginal'],
  ['(+) Cuota fija', 'cuotaFija'],
  ['(=) Impuesto determinado', 'determinado'],
  ['(−) Pagos prov. previos', 'pagosProvPrevios'],
  ['(−) ISR retenido acum.', 'isrRetenidoAcum'],
  ['(=) ISR POR PAGAR', 'isrPorPagar', 'money', true],
];
const FILAS_IVA: Def[] = [
  ['Ingresos gravados 16%', 'base16Ing'],
  ['Ingresos gravados 8%', 'base8Ing'],
  ['Ingresos 0%', 'base0Ing'],
  ['Exentos', 'exentoIng'],
  ['IVA trasladado 16%', 'trasladado16'],
  ['IVA trasladado 8%', 'trasladado8'],
  ['(−) IVA retenido', 'ivaRetenido'],
  ['(=) Total IVA trasladado', 'trasladado', 'money', true],
  ['Base acreditable', 'baseAcred'],
  ['(=) IVA acreditable', 'acreditable', 'money', true],
  ['IVA a cargo del periodo', 'aCargoPeriodo'],
  ['IVA a favor del periodo', 'aFavorPeriodo'],
  ['Saldo a favor (arrastre)', 'saldoFavorArrastre'],
  ['(=) IVA A CARGO', 'aCargo', 'money', true],
];
const FILAS_RESICO: Def[] = [
  ['Ingresos cobrados del mes', 'ingreso'],
  ['(×) Tasa RESICO', 'tasa', 'pct'],
  ['(=) ISR determinado', 'isrDeterminado', 'money', true],
  ['(−) ISR retenido (1.25%)', 'isrRetenido'],
  ['(=) ISR POR PAGAR', 'isrPorPagar', 'money', true],
];
const FILAS_PM: Def[] = [
  ['Ingreso nominal del mes', 'ingresoMes'],
  ['(=) Ingreso nominal acum.', 'ingresoAcum'],
  ['(×) Coeficiente de utilidad', 'coeficiente', 'coef'],
  ['(=) Utilidad estimada', 'utilidad'],
  ['(×) Tasa ISR', 'tasa', 'pct'],
  ['(=) ISR determinado', 'isrDeterminado', 'money', true],
  ['(−) Pagos prov. previos', 'pagosProvPrevios'],
  ['(−) ISR retenido acum.', 'isrRetenidoAcum'],
  ['(=) ISR POR PAGAR', 'isrPorPagar', 'money', true],
];

function TablaCedula({ filas, defs, mesActual = 0, claveDestacada }: {
  filas: any[]; defs: Def[]; mesActual?: number; claveDestacada?: string;
}) {
  return (
    <div className="bg-white rounded-lg shadow overflow-x-auto">
      <table className="w-full text-xs">
        <thead className="bg-gray-50 border-b sticky top-0">
          <tr>
            <th className="px-3 py-2 text-left font-semibold text-gray-700 sticky left-0 bg-gray-50 min-w-[200px]">Concepto</th>
            {filas.map((f) => (
              <th key={f.n}
                className={`px-3 py-2 text-right font-semibold min-w-[92px] ${f.n === mesActual ? 'bg-yellow-200 text-gray-800' : 'text-gray-600'}`}
                title={f.n === mesActual ? 'Mes vigente' : undefined}>{f.mes}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {defs.map(([label, key, tipo, hi]) => {
            /* Renglón de título dentro de la cédula: texto y ningún importe. La
               etiqueta va en su propia celda (no un colSpan) para que siga
               pegada a la izquierda al desplazarse por los doce meses. */
            if (tipo === 'seccion') {
              return (
                <tr key={key} className="bg-slate-100">
                  <td className="px-3 py-1.5 sticky left-0 bg-slate-100 font-bold text-slate-700
                                 text-[11px] uppercase tracking-wide">{label}</td>
                  {filas.map((f) => <td key={f.n} className="bg-slate-100" />)}
                </tr>
              );
            }
            const filaDest = !!claveDestacada && key === claveDestacada;
            const bgFila = filaDest ? 'bg-yellow-100 font-semibold' : hi ? 'bg-indigo-50/60 font-semibold' : 'hover:bg-gray-50';
            const bgLabel = filaDest ? 'bg-yellow-100 font-semibold' : hi ? 'bg-indigo-50/60 font-semibold' : 'bg-white';
            return (
              <tr key={key} className={bgFila}>
                <td className={`px-3 py-1.5 text-gray-700 sticky left-0 ${bgLabel}`}>{label}</td>
                {filas.map((f) => {
                  const colDest = f.n === mesActual;
                  const bgCell = filaDest && colDest ? 'bg-yellow-200' : (filaDest || colDest) ? 'bg-yellow-100' : '';
                  return (
                    <td key={f.n} className={`px-3 py-1.5 text-right tabular-nums text-gray-800 ${bgCell}`}>
                      {tipo === 'pct' ? pct(f[key]) : tipo === 'coef' ? (Number(f[key]) || 0).toFixed(4) : money(f[key])}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* Plataformas Digitales (625): el ingreso cobrado por actividad y mes; el ISR
 * retenido (tasa Art. 113-A) y el IVA (16 % causado, 8 % retenido) se calculan.
 *
 * EL INGRESO LLEGA YA PUESTO. El backend lo propone desde el origen elegido
 * arriba —los CFDI cobrados o las pólizas—, porque son cifras que el sistema ya
 * tiene y teclearlas a mano es trabajo tirado. Lo propuesto se marca en ámbar y
 * NO está guardado: está para revisarlo y darle «Guardar ingresos». Lo que el
 * usuario capturó manda siempre sobre la propuesta. */
function PanelPlataformas({ anio, origen }: { anio: number; origen: 'cfdi' | 'contabilidad' }) {
  const q = useQuery({
    queryKey: ['cedula-plataformas', anio, origen],
    queryFn: () => api.getCedulaPlataformas(anio, origen),
  });
  const d = q.data?.data;
  const actividades: any[] = d?.actividades || [];
  const propuestas = Number(d?.propuestas) || 0;
  const nombreOrigen = origen === 'contabilidad' ? 'la contabilidad' : 'los CFDI cobrados';
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  // Cambió el año o el origen: lo tecleado era de la pantalla anterior.
  useEffect(() => { setEdit({}); setMsg(''); }, [anio, origen]);

  const tecleado = (clave: string, m: number) => edit[`${clave}|${m}`];
  const valorIngreso = (clave: string, m: number, capt: number) => {
    const t = tecleado(clave, m);
    return t !== undefined ? t : (capt ? String(capt) : '');
  };
  const num = (clave: string, m: number, capt: number) => Number(valorIngreso(clave, m, capt)) || 0;

  /* El reparto entre actividades no se puede adivinar, así que la propuesta
   * automática cae en una sola. Este botón se la pasa a OTRA: le pone lo que el
   * origen trae de cada mes y las demás actividades no se llevaron. No guarda. */
  const traerDelOrigen = (act: any) => {
    const cambios: Record<string, string> = { ...edit };
    let total = 0;
    for (const f of act.filas) {
      const v = Number(f.disponible) || 0;
      cambios[`${act.clave}|${f.n}`] = v ? String(v) : '';
      total += v;
    }
    if (!total) { setMsg('No queda ingreso de ' + nombreOrigen + ' en ' + anio + ' por repartir.'); return; }
    setEdit(cambios);
    setMsg('Ingresos traídos de ' + nombreOrigen + ' (' + money(total) + '). Revísalos y guarda.');
  };

  const guardar = async () => {
    setBusy(true); setMsg('');
    try {
      const filas: Array<{ mes: number; actividad: string; ingreso: number }> = [];
      for (const act of actividades) for (const f of act.filas) filas.push({ mes: f.n, actividad: act.clave, ingreso: num(act.clave, f.n, f.ingreso) });
      await api.setCedulaPlataformas(anio, filas);
      setEdit({}); await q.refetch(); setMsg('Guardado.');
    } catch (e: any) { setMsg(e?.response?.data?.message || 'No se pudo guardar.'); }
    finally { setBusy(false); }
  };

  if (q.isLoading) return <p className="text-sm text-gray-500">Cargando…</p>;
  const th = 'px-3 py-1.5 text-right font-semibold text-gray-600 min-w-[84px]';
  const c0 = 'px-3 py-1.5 text-gray-700 sticky left-0 bg-white min-w-[160px]';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={guardar} disabled={busy}
          className="bg-primary text-white px-4 py-1.5 rounded-lg hover:opacity-90 disabled:opacity-50 text-sm">
          {busy ? 'Guardando…' : 'Guardar ingresos'}
        </button>
        {msg && <span className="text-sm text-emerald-700">{msg}</span>}
        <span className="text-xs text-gray-400">
          El ingreso sale de {nombreOrigen} ({money(Number(d?.fuente?.total) || 0)} en {anio});
          el ISR retenido y el IVA se calculan. Cualquier mes se puede corregir a mano.
        </span>
      </div>
      {/* Lo propuesto se ve en pantalla pero todavía no existe en la base:
          decirlo evita que alguien la cierre creyendo que ya quedó guardado. */}
      {propuestas > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <b>{propuestas}</b> importe{propuestas === 1 ? '' : 's'} en ámbar vienen de {nombreOrigen} y
          <b> todavía no están guardados</b>. Revísalos y dale «Guardar ingresos»; si no cuadran,
          corrígelos aquí o cambia el <b>Origen</b> de arriba.
        </div>
      )}
      {actividades.map((act) => (
        <div key={act.clave} className="bg-white rounded-lg shadow overflow-x-auto">
          <div className="px-3 py-2 bg-gray-50 border-b text-sm font-semibold text-gray-800 flex items-center gap-2 flex-wrap">
            <span>{act.nombre} <span className="text-xs font-normal text-gray-500">· retención ISR {(act.tasaIsr * 100).toFixed(1)}%</span></span>
            {act.principal && (
              <span className="text-[10px] font-medium uppercase tracking-wide bg-indigo-100 text-indigo-700 rounded px-1.5 py-0.5"
                title="Es la actividad a la que se le propone el ingreso del origen. Si no es la tuya, usa «Traer» en la que corresponda.">
                principal
              </span>
            )}
            <button onClick={() => traerDelOrigen(act)} disabled={busy}
              className="ml-auto shrink-0 text-xs font-normal border rounded px-2 py-1 hover:bg-white disabled:opacity-50 text-gray-700"
              title="Pone en esta actividad el ingreso que el origen trae de cada mes y las demás actividades no se llevaron (sin IVA). No guarda: puedes corregir antes.">
              Traer de {origen === 'contabilidad' ? 'contabilidad' : 'los CFDI'}
            </button>
          </div>
          <table className="w-full text-xs">
            <thead className="border-b">
              <tr>
                <th className="px-3 py-1.5 text-left font-semibold text-gray-700 sticky left-0 bg-white min-w-[160px]">Concepto</th>
                {act.filas.map((f: any) => <th key={f.n} className={th}>{f.mes}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y">
              <tr>
                <td className={c0}>Ingreso cobrado</td>
                {act.filas.map((f: any) => {
                  // Ámbar = lo trajo el origen y nadie lo ha guardado todavía.
                  const propuesto = !!f.propuesto && tecleado(act.clave, f.n) === undefined;
                  return (
                    <td key={f.n} className="px-1 py-1">
                      <input value={valorIngreso(act.clave, f.n, f.ingreso)}
                        onChange={(e) => setEdit({ ...edit, [`${act.clave}|${f.n}`]: e.target.value })}
                        title={propuesto ? `Viene de ${nombreOrigen}; todavía no está guardado.` : undefined}
                        className={`input py-1 text-xs w-20 text-right${propuesto ? ' bg-amber-50 border-amber-400' : ''}`} />
                    </td>
                  );
                })}
              </tr>
              <tr className="bg-indigo-50/60 font-semibold">
                <td className={`${c0} bg-indigo-50/60`}>ISR retenido</td>
                {act.filas.map((f: any) => <td key={f.n} className="px-3 py-1.5 text-right tabular-nums">{money(num(act.clave, f.n, f.ingreso) * act.tasaIsr)}</td>)}
              </tr>
              <tr>
                <td className={c0}>IVA causado 16%</td>
                {act.filas.map((f: any) => <td key={f.n} className="px-3 py-1.5 text-right tabular-nums">{money(num(act.clave, f.n, f.ingreso) * 0.16)}</td>)}
              </tr>
              <tr>
                <td className={c0}>IVA retenido 8%</td>
                {act.filas.map((f: any) => <td key={f.n} className="px-3 py-1.5 text-right tabular-nums">{money(num(act.clave, f.n, f.ingreso) * 0.08)}</td>)}
              </tr>
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

/* ═══════════════ Cédula de RETENCIONES (la empresa como retenedor) ═══════════════
 *
 * Los NOMBRES de los renglones no se escriben aquí: vienen del catálogo del
 * backend (`conceptos`). Así el nombre que se ve en pantalla, el del Excel y el
 * del PDF son el mismo texto y no se pueden contradecir.
 */
function defsRetenciones(conceptos: Array<{ clave: string; nombre: string }>): Def[] {
  const n = (c: string) => conceptos.find((x) => x.clave === c)?.nombre || c;
  const fila = (c: string): Def => [n(c), c];
  return [
    ['RETENCIONES A PROVEEDORES — ISR', '_s1', 'seccion'],
    ...['ISR_RESICO', 'ISR_HONORARIOS', 'ISR_ARRENDAMIENTO', 'ISR_DIEZ', 'ISR_OTRAS'].map(fila),
    ['(=) Total de ISR retenido a proveedores', 'totalIsrProveedores', 'money', true],

    ['RETENCIONES A PROVEEDORES — IVA', '_s2', 'seccion'],
    ...['IVA_DOS_TERCIOS', 'IVA_FLETES', 'IVA_SERVICIOS_PERSONAL', 'IVA_TOTAL', 'IVA_OTRAS'].map(fila),
    ['(=) Total de IVA retenido a proveedores', 'totalIvaProveedores', 'money', true],

    ['RETENCIONES A PROVEEDORES — IEPS', '_s3', 'seccion'],
    fila('IEPS_RET'),

    ['RETENCIONES DE NÓMINA', '_s4', 'seccion'],
    ...['NOM_SUELDOS', 'NOM_ASIMILADOS', 'NOM_JUBILACION'].map(fila),
    ['(=) Total de ISR retenido de nómina', 'totalNominaIsr', 'money', true],
    fila('NOM_SUBSIDIO'),
    ['(=) ISR de nómina a enterar', 'nominaAEnterar', 'money', true],

    ['(=) TOTAL DE RETENCIONES A ENTERAR', 'total', 'money', true],
  ];
}

/** Quita los conceptos que quedaron en cero todo el año (y la sección que se vacía). */
function podaCeros(defs: Def[], filas: any[]): Def[] {
  const vivo = (key: string) => filas.some((f) => Math.abs(Number(f[key]) || 0) > 0.004);
  const out: Def[] = [];
  for (let i = 0; i < defs.length; i++) {
    const d = defs[i];
    if (d[2] === 'seccion') {
      let hay = false;
      for (let j = i + 1; j < defs.length && defs[j][2] !== 'seccion'; j++) {
        if (vivo(defs[j][1])) { hay = true; break; }
      }
      if (hay) out.push(d);
      continue;
    }
    // El TOTAL se queda aunque sea cero: un cero visible dice «no retuviste nada»;
    // un renglón ausente no dice nada.
    if (vivo(d[1]) || d[1] === 'total') out.push(d);
  }
  return out;
}

function PanelRetenciones({ anio, mesVigente }: { anio: number; mesVigente: number }) {
  const q = useQuery({ queryKey: ['cedula-retenciones', anio], queryFn: () => api.getCedulaRetenciones(anio) });
  const [soloConCifra, setSoloConCifra] = useState(true);
  /* Arranca en el MES EN CURSO, no en el año entero: lo que se entera es un
   * mes, y la lista de los doce obliga a buscar el renglón que importa entre
   * los otros once. En un ejercicio cerrado no hay «mes en curso» —mesVigente
   * llega en 0— y ahí sí se abre con todo el año. El año completo sigue a un
   * clic, en el mismo selector. */
  const [mesDetalle, setMesDetalle] = useState(mesVigente);   // 0 = todo el año
  // Al cambiar de año el mes vigente cambia (o desaparece): se reacomoda solo.
  useEffect(() => { setMesDetalle(mesVigente); }, [mesVigente]);

  if (q.isLoading) return <p className="text-sm text-gray-500">Calculando…</p>;
  if (q.error) {
    return <p className="text-sm text-rose-700">{(q.error as any)?.response?.data?.message || 'No se pudo calcular.'}</p>;
  }
  const d = q.data?.data;
  if (!d) return null;

  const todas = defsRetenciones(d.conceptos || []);
  const defs = soloConCifra ? podaCeros(todas, d.filas) : todas;
  const detalle: any[] = (d.detalle || []).filter((r: any) => !mesDetalle || r.mes === mesDetalle);
  const totalDetalle = detalle.reduce((a: number, r: any) => a + (Number(r.importe) || 0), 0);

  return (
    <div className="space-y-3">
      <p className="text-xs text-sky-900 bg-sky-50 border border-sky-200 rounded px-3 py-2">
        Lo que <b>tu empresa retiene</b> y tiene que enterar: a RESICO, a honorarios, a
        arrendamiento, a fletes y a tus trabajadores. <b>No lo confundas con el «IVA retenido»
        de la cédula de IVA</b>: aquél es el que te retienen <i>a ti</i> tus clientes y te resta;
        éste es una deuda con el SAT. El concepto de cada retención se deduce de la <b>tasa</b>
        que declara el CFDI y del <b>régimen fiscal del emisor</b>; lo que no empata con un
        patrón conocido queda en <b>«otras»</b> en vez de forzarlo a un renglón.
      </p>

      {/* LA REGLA DEL ORIGEN, dicha donde se usa. El selector de arriba queda
          apagado en esta pestaña; si no se explica por qué, parece descompuesto. */}
      {d.origenFijo && (
        <p className="text-xs text-indigo-900 bg-indigo-50 border border-indigo-200 rounded px-3 py-2 flex items-start gap-1.5">
          <Info size={13} className="mt-0.5 shrink-0" />
          <span>
            <b>Origen: los XML, siempre.</b> {d.reglaOrigen}
          </span>
        </p>
      )}

      {(d.avisos || []).map((a: string, i: number) => (
        <p key={i} className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-1.5 flex items-start gap-1.5">
          <Info size={13} className="mt-0.5 shrink-0" /> {a}
        </p>
      ))}

      <label className="flex items-center gap-2 text-xs text-gray-600">
        <input type="checkbox" checked={soloConCifra} onChange={(e) => setSoloConCifra(e.target.checked)} />
        Ocultar los conceptos que quedaron en cero todo el año
      </label>

      <TablaCedula filas={d.filas} defs={defs} mesActual={mesVigente} claveDestacada="total" />

      <div className="bg-white rounded-lg shadow overflow-x-auto">
        <div className="px-3 py-2 bg-gray-50 border-b flex flex-wrap items-center gap-3">
          <span className="text-sm font-semibold text-gray-800">De dónde salió cada importe</span>
          <select value={mesDetalle} onChange={(e) => setMesDetalle(Number(e.target.value))}
            className="input py-1 text-xs w-36">
            <option value={0}>Todo el año</option>
            {d.filas.map((f: any) => <option key={f.n} value={f.n}>{f.mes}</option>)}
          </select>
          <span className="text-xs text-gray-500">
            {detalle.length} renglón(es) · {money(totalDetalle)}
          </span>
        </div>
        {detalle.length === 0 ? (
          <p className="px-3 py-4 text-sm text-gray-500">No hay retenciones en el periodo elegido.</p>
        ) : (
          <table className="w-full text-xs">
            <thead className="bg-gray-50 border-b">
              <tr>
                <th className="px-3 py-1.5 text-left font-semibold text-gray-600">Mes</th>
                <th className="px-3 py-1.5 text-left font-semibold text-gray-600">Concepto</th>
                <th className="px-3 py-1.5 text-left font-semibold text-gray-600">RFC</th>
                <th className="px-3 py-1.5 text-left font-semibold text-gray-600">Proveedor / origen</th>
                <th className="px-3 py-1.5 text-right font-semibold text-gray-600">CFDI</th>
                <th className="px-3 py-1.5 text-right font-semibold text-gray-600">Base</th>
                <th className="px-3 py-1.5 text-right font-semibold text-gray-600">Retenido</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {detalle.map((r: any, i: number) => (
                <tr key={`${r.mes}|${r.clave}|${r.rfc}|${i}`} className="hover:bg-gray-50">
                  <td className="px-3 py-1.5 text-gray-600">{d.filas[r.mes - 1]?.mes}</td>
                  <td className="px-3 py-1.5 text-gray-800">{r.concepto}</td>
                  <td className="px-3 py-1.5 font-mono text-gray-600">{r.rfc}</td>
                  <td className="px-3 py-1.5 text-gray-700">{r.nombre}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums text-gray-600">{r.comprobantes || ''}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums text-gray-600">{r.base ? money(r.base) : ''}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums font-semibold text-gray-900">{money(r.importe)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

/* ═══════════ DE DÓNDE SALEN LOS NÚMEROS ═══════════
 *
 * Una cédula en ceros puede ser tres cosas muy distintas —no hubo ingresos, no
 * han llegado los XML, o todo es PPD que nadie ha cobrado— y en pantalla las
 * tres se ven igual. Este recuento las separa, y se abre solo cuando no hay
 * nada que sumar, que es cuando alguien lo necesita.
 */
function PanelFuente({ f, origen }: { f: any; origen: 'cfdi' | 'contabilidad' }) {
  const desdeContab = origen === 'contabilidad';
  const [abierto, setAbierto] = useState<boolean>(!f?.cuentanEnFlujo && !desdeContab);
  const vacio = !f?.cuentanEnFlujo && !desdeContab;
  return (
    <div className={`text-xs rounded border ${vacio ? 'border-sky-200 bg-sky-50' : 'border-gray-200 bg-gray-50'}`}>
      <button onClick={() => setAbierto((v) => !v)}
        className="w-full flex items-center gap-2 px-3 py-2 text-left">
        <Info size={14} className={vacio ? 'text-sky-600 shrink-0' : 'text-gray-400 shrink-0'} />
        <span className={vacio ? 'text-sky-900' : 'text-gray-600'}>
          {desdeContab
            ? `Los números salen de las PÓLIZAS (${f.contabilidad?.meses || 0} mes(es) con ingreso). ` +
              'Es la misma base de la balanza del menú NIF; los CFDI no se suman aparte, porque un CFDI contabilizado ya es una póliza.'
            : f.diagnostico}
        </span>
        <span className="ml-auto text-gray-400">{abierto ? '▾' : '▸'}</span>
      </button>
      {abierto && (
        <div className="px-3 pb-3 pt-0 grid gap-x-8 gap-y-1 sm:grid-cols-2 text-gray-600">
          <div>
            <p className="font-semibold text-gray-700 mb-1">Bóveda del SAT (XML descargados)</p>
            <p>Ingresos (tipo I) con XML: <b>{f.boveda.emitidosI}</b> — de ellos PUE: <b>{f.boveda.emitidosPue}</b></p>
            <p>Complementos de pago: <b>{f.boveda.complementos}</b></p>
            <p>Sólo metadato, sin XML: <b>{f.boveda.soloMetadato}</b></p>
            <p>Recibidos con XML: <b>{f.boveda.recibidos}</b></p>
          </div>
          <div>
            <p className="font-semibold text-gray-700 mb-1">Timbrado en NEXO</p>
            <p>Facturas timbradas: <b>{f.nexo.timbradas}</b> — de ellas PUE: <b>{f.nexo.pue}</b></p>
            <p>Complementos de pago: <b>{f.nexo.complementos}</b></p>
            <p>Capturadas sin timbrar: <b>{f.nexo.sinTimbrar}</b></p>
          </div>
          <div className="sm:col-span-2">
            <p className="font-semibold text-gray-700 mb-1">Contabilidad (pólizas)</p>
            <p>Meses con ingreso: <b>{f.contabilidad?.meses || 0}</b> — suman <b>{money(Number(f.contabilidad?.ingresos || 0))}</b></p>
          </div>
          <p className="sm:col-span-2 pt-1 text-gray-500">
            Entran a la cédula en base de flujo: <b className="text-gray-700">{f.cuentanEnFlujo}</b> comprobante(s).
            Lo que la bóveda ya tiene no se cuenta dos veces: se empata por folio fiscal.
          </p>
        </div>
      )}
    </div>
  );
}

export function CedulasFiscalesPage() {
  const [anio, setAnio] = useState(new Date().getFullYear());
  const [tab, setTab] = useState<'isr' | 'resico' | 'pm' | 'plat' | 'iva' | 'ret' | 'capx' | 'diesel'>('iva');
  /* La pestaña se llama distinto que la cédula en el backend. */
  const CEDULA_DE: Record<string, 'isr-pf' | 'iva' | 'resico' | 'pm-601' | 'plataformas' | 'retenciones' | 'capitulo-x'> = {
    isr: 'isr-pf', iva: 'iva', resico: 'resico', pm: 'pm-601', plat: 'plataformas',
    ret: 'retenciones', capx: 'capitulo-x',
  };
  /* Dentro de la pestaña de estímulos: diésel (fr. I y IV), casetas (fr. V), agropecuario (fr. II-2 y III)
   * o marino (fr. I, segundo párrafo). */
  const [subEstimulo, setSubEstimulo] = useState<'diesel' | 'casetas' | 'agro' | 'marino'>('diesel');
  const [bajando, setBajando] = useState<'excel' | 'pdf' | null>(null);
  const [errorBaja, setErrorBaja] = useState('');

  async function bajar(formato: 'excel' | 'pdf') {
    setBajando(formato); setErrorBaja('');
    /* `origenEfectivo` y no `origen`: en Retenciones el papel sale del XML
       aunque el botón se hubiera quedado en «Contabilidad» de otra pestaña, y
       el PDF no debe rotular un origen que no se usó. */
    try {
      // El diésel tiene su propia puerta: el botón de arriba baja la cédula ANUAL;
      // la mensual sale de los botones del panel.
      if (tab === 'diesel') {
        if (subEstimulo === 'casetas') await api.descargarCasetas(anio, formato);
        else if (subEstimulo === 'agro') await api.descargarAgro(anio, formato);
        else if (subEstimulo === 'marino') await api.descargarAvisoMarino(anio, formato);
        else await api.descargarDiesel(anio, formato);
      }
      else await api.descargarCedula(CEDULA_DE[tab as keyof typeof CEDULA_DE], anio, formato, origenEfectivo);
    }
    catch (e: any) { setErrorBaja(e?.response?.data?.message || e?.message || 'No se pudo descargar.'); }
    finally { setBajando(null); }
  }
  const [coefInput, setCoefInput] = useState('');
  const anios = aniosContables();

  /* El año viaja en la consulta: que la empresa RETENGA depende del ejercicio
   * que se esté viendo (la nómina, en cambio, cuenta de por vida). */
  const regQ = useQuery({ queryKey: ['cedula-regimen', anio], queryFn: () => api.getCedulaRegimen(anio) });
  const regimen: string = regQ.data?.data?.regimen || '';
  const retiene: boolean = !!regQ.data?.data?.retiene;
  const porNomina: boolean = !!regQ.data?.data?.porNomina;
  const porRetencionesCfdi: boolean = !!regQ.data?.data?.porRetencionesCfdi;
  const dieselAplica: boolean = !!regQ.data?.data?.diesel?.aplica;
  /* Cuál de las cuatro sub-pestañas de estímulos le toca al régimen (estimulo-diesel.ts →
   * estimulosPorRegimen). Sólo decide qué se ENSEÑA; el cálculo lo decide cada cédula. */
  const estimulosRegimen: Record<string, { aplica: boolean; razon: string }> = regQ.data?.data?.estimulos || {};
  /* Escotilla: la pantalla esconde lo que no le toca a la empresa, pero nada
   * queda inalcanzable. Un contador que revisa otro régimen, o una empresa que
   * va a empezar a retener y todavía no tiene un CFDI que lo pruebe, prenden
   * esto y ven las siete. */
  const [verTodas, setVerTodas] = useState(false);
  const esPF612 = regimen === '612';
  const esRESICO = regimen === '626';
  const esPM601 = regimen === '601';
  const esPlataformas = regimen === '625';

  /* ── DE DÓNDE SALEN LOS NÚMEROS ──
   * El Anexo 24 habla de CFDI, pero buena parte de los contribuyentes NO
   * factura todo lo que cobra y al despacho le toca contabilizar lo que entró
   * al banco. Para ésos la cédula se alimenta de las PÓLIZAS —las mismas de las
   * que sale la balanza del menú NIF—, que ya traen tanto lo que nació de un
   * CFDI como lo que nació de un depósito.
   * Los dos orígenes NUNCA se suman: un CFDI contabilizado ya ES una póliza. */
  const [origen, setOrigen] = useState<'cfdi' | 'contabilidad'>('cfdi');
  // Las cédulas se calculan desde los CFDI sin importar el régimen: enable solo
  // por el tab activo, para poder desplegarlas todas y ver el panorama completo.
  const isrQ = useQuery({ queryKey: ['cedula-isr', anio, origen], queryFn: () => api.getCedulaIsrPF(anio, origen), enabled: tab === 'isr' });
  const resicoQ = useQuery({ queryKey: ['cedula-resico', anio, origen], queryFn: () => api.getCedulaResico(anio, origen), enabled: tab === 'resico' });
  const pmQ = useQuery({ queryKey: ['cedula-pm', anio, origen], queryFn: () => api.getCedulaPM601(anio, origen), enabled: tab === 'pm' });
  const ivaQ = useQuery({ queryKey: ['cedula-iva', anio, origen], queryFn: () => api.getCedulaIva(anio, origen), enabled: tab === 'iva' });
  const capxQ = useQuery({ queryKey: ['cedula-capx', anio, origen], queryFn: () => api.getCapituloX(anio, origen), enabled: tab === 'capx' });
  // De dónde salen los números. No entra en el cálculo: es para poder ver si un
  // cero es «no hubo ingresos», «no han llegado los XML» o «todo es PPD sin cobrar».
  const fuenteQ = useQuery({ queryKey: ['cedula-fuente', anio], queryFn: () => api.getFuenteCedulas(anio) });
  /* Sin CFDI emitidos pero con ingresos en las pólizas, la cédula arranca ya en
   * «Contabilidad»: es el caso de quien no factura todo lo que cobra, y pedirle
   * que además adivine el botón sería dejarle el cero en la cara otra vez.
   * Sólo mientras nadie haya tocado el selector a mano. */
  const [origenTocado, setOrigenTocado] = useState(false);
  const fuente = fuenteQ.data?.data;
  useEffect(() => {
    if (origenTocado || !fuente) return;
    if (!fuente.cuentanEnFlujo && Number(fuente.contabilidad?.ingresos || 0) > 0) setOrigen('contabilidad');
  }, [fuente, origenTocado]);

  /* RETENCIONES no obedece el selector: nace del XML por regla (el motivo largo
   * está en retenciones.service.ts). El selector se bloquea en esa pestaña, y
   * `origenEfectivo` es lo que de verdad se usa —lo que importa es que la
   * descarga de PDF/Excel no rotule «Contabilidad» en un papel que salió de los
   * XML sólo porque el botón se había quedado ahí de la pestaña anterior—. */
  const origenBloqueado = tab === 'ret' || tab === 'diesel';
  const origenEfectivo: 'cfdi' | 'contabilidad' = origenBloqueado ? 'cfdi' : origen;

  const guardarCoef = async () => {
    await api.setCoeficienteUtilidad(anio, Number(coefInput) || 0);
    setCoefInput('');
    pmQ.refetch();
  };

  /* QUÉ PESTAÑA SE VE Y POR QUÉ.
   *
   * Se ESCONDE lo que no le toca a la empresa, en vez de enseñarlo apagado.
   * Siete cédulas en fila, seis de ellas ajenas, no son «panorama»: son seis
   * oportunidades de abrir la equivocada y determinar un impuesto que no se
   * debe. La de IVA es universal; de las de ISR sólo la del régimen propio.
   *
   * La de RETENCIONES no va por régimen: retener es obligación de quien PAGA.
   * Se enseña cuando la empresa tiene nómina timbrada o CFDI recibidos con
   * retención, que es lo que el backend averigua en la bóveda. */
  const tabs: Array<{
    k: 'isr' | 'resico' | 'pm' | 'plat' | 'iva' | 'ret' | 'capx' | 'diesel';
    label: string; propio: boolean; universal?: boolean; retencion?: boolean; razon?: string;
  }> = [
    { k: 'isr',    label: 'ISR (PF Act. Emp. 612)',   propio: esPF612 },
    { k: 'resico', label: 'ISR RESICO (626)',         propio: esRESICO },
    { k: 'pm',     label: 'ISR PM (601, coeficiente)', propio: esPM601 },
    { k: 'plat',   label: 'Plataformas (625)',         propio: esPlataformas },
    { k: 'iva',    label: 'Cédula de IVA',             propio: false, universal: true },
    {
      k: 'ret', label: 'Retenciones (como retenedor)', propio: false, retencion: true,
      razon: porNomina && porRetencionesCfdi ? 'Tienes nómina timbrada y CFDI recibidos con retención.'
        : porNomina ? 'Tienes nómina timbrada: retienes ISR a tus trabajadores.'
        : porRetencionesCfdi ? 'Hay CFDI recibidos con retención en este ejercicio.'
        : 'No se detectó nómina ni CFDI con retención en este ejercicio.',
    },
    /* El Capítulo X es de persona moral del Título II; se muestra junto a la de
     * PM porque es la misma empresa la que lo necesita. */
    { k: 'capx',   label: 'Capítulo X (LISR 2027)',    propio: esPM601 },
    /* El diésel no es de UN régimen: lo puede aplicar cualquiera con ISR propio y
     * actividad (transporte o maquinaria). El backend dice si el de la empresa
     * entra (estimulo-diesel.ts → aplicaRegimen). */
    { k: 'diesel', label: 'Estímulos diésel y casetas', propio: dieselAplica },
  ];
  const regimenConocido = !!regimen;
  const leToca = (t: { propio: boolean; universal?: boolean; retencion?: boolean }) => {
    if (t.universal) return true;
    if (!regimenConocido) return true;     // sin régimen capturado no hay con qué filtrar
    if (t.retencion) return retiene;
    return t.propio;
  };
  const visibles = verTodas ? tabs : tabs.filter(leToca);
  // Si la pestaña abierta deja de verse —cambió el año, cargó el régimen, se
  // apagó «ver todas»— cae a la de IVA, que la ve cualquiera.
  useEffect(() => {
    if (!visibles.some((t) => t.k === tab)) setTab('iva');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [regimen, retiene, verTodas, regQ.isFetching]);

  /* Sub-pestañas de estímulos por régimen. Sin régimen capturado se ven todas (no hay
   * con qué filtrar); con «Ver todas» también, las ajenas atenuadas. */
  const SUBS = [['diesel', 'Diésel (fr. I y IV)'], ['casetas', 'Casetas (fr. V)'],
    ['agro', 'Agropecuario (fr. II-2 y III)'], ['marino', 'Marino (fr. I, 2º párr.)']] as const;
  const subLeToca = (k: string) => !regimenConocido || !estimulosRegimen[k] || estimulosRegimen[k].aplica;
  const subVisibles = verTodas ? SUBS : SUBS.filter(([k]) => subLeToca(k));
  const subOcultas = SUBS.length - subVisibles.length;
  useEffect(() => {
    if (subVisibles.length && !subVisibles.some(([k]) => k === subEstimulo)) setSubEstimulo(subVisibles[0][0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [regimen, verTodas, regQ.isFetching]);

  // Mes vigente (hora de México) sólo si se ve el AÑO en curso; para resaltar su columna.
  const mesVigente = (() => {
    const mx = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Mexico_City' }));
    return anio === mx.getFullYear() ? mx.getMonth() + 1 : 0;
  })();

  return (
    <div className="p-6 space-y-4 max-w-full">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
          <FileSpreadsheet size={22} className="text-emerald-700" /> Cédulas fiscales
        </h1>
        <p className="text-sm text-gray-500 mt-0.5">
          Papel de trabajo mensual, desde los CFDI (ingresos = emitidos, deducciones = recibidos).
          Régimen de la empresa: <b>{regimen || '—'}</b>.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <select value={anio} onChange={(e) => setAnio(Number(e.target.value))} className="input py-1.5 text-sm w-28">
          {anios.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <div className="flex gap-1.5 flex-wrap">
          {visibles.map((t, i) => {
            const ajena = !leToca(t);     // sólo aparece con «Ver todas» prendido
            return (
              <button key={t.k} onClick={() => setTab(t.k)}
                title={ajena ? `No aplica al régimen ${regimen || '—'} de tu empresa`
                  : t.retencion ? t.razon : undefined}
                className={`inline-flex items-center gap-1.5 ${claseOpcion(i, tab === t.k)} ${ajena ? 'opacity-50' : ''}`}>
                {t.label}
                {t.propio && <span title="Régimen de tu empresa" className="w-1.5 h-1.5 rounded-full bg-emerald-500 inline-block shrink-0" />}
              </button>
            );
          })}
        </div>
        <label className="flex items-center gap-1.5 text-xs text-gray-600 whitespace-nowrap">
          <input type="checkbox" checked={verTodas} onChange={(e) => setVerTodas(e.target.checked)} />
          Ver todas
        </label>

        {/* De dónde salen los números. Dos botones y no un menú: son dos, y
            tienen que verse los dos para que se entienda que son excluyentes.
            En RETENCIONES el selector se BLOQUEA: esa cédula nace del XML por
            regla (es un papel por RFC y concepto, y la contabilidad sólo guarda
            el saldo de la cuenta). Dejarlo encendido sin efecto hacía creer que
            cambiaba algo. */}
        <div className={`inline-flex items-center rounded-lg border overflow-hidden text-xs
                        ${origenBloqueado ? 'border-gray-200 opacity-60' : 'border-gray-200'}`}
             title={origenBloqueado
               ? (tab === 'diesel'
                   ? 'El acreditamiento del diésel sale SIEMPRE de los XML: hacen falta los litros, la fecha y la forma de pago de cada factura, y la póliza no los guarda.'
                   : 'La cédula de Retenciones sale SIEMPRE de los XML: es un papel por RFC y por concepto, y la contabilidad sólo guarda el saldo de la cuenta de retenciones.')
               : 'Los dos orígenes nunca se suman: un CFDI contabilizado ya es una póliza'}>
          <span className="px-2 py-1.5 text-gray-500 bg-gray-50 border-r border-gray-200">Origen</span>
          <button onClick={() => { setOrigen('cfdi'); setOrigenTocado(true); }} disabled={origenBloqueado}
            className={`px-2.5 py-1.5 ${origenEfectivo === 'cfdi' ? 'bg-indigo-600 text-white font-medium' : 'text-gray-600 hover:bg-gray-50'}
                        ${origenBloqueado ? 'cursor-not-allowed' : ''}`}>
            {origenBloqueado ? 'XML (fijo)' : 'CFDI'}
          </button>
          {!origenBloqueado && (
            <button onClick={() => { setOrigen('contabilidad'); setOrigenTocado(true); }}
              className={`px-2.5 py-1.5 border-l border-gray-200 ${origen === 'contabilidad' ? 'bg-indigo-600 text-white font-medium' : 'text-gray-600 hover:bg-gray-50'}`}>
              Contabilidad
            </button>
          )}
        </div>

        {/* Lo que se ve en pantalla, en archivo. Sale la cédula de la pestaña
            abierta y el año elegido, con el logo y la leyenda de GDM NEXO. */}
        <div className="flex items-center gap-2 ml-auto">
          <button onClick={() => bajar('excel')} disabled={bajando !== null}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-300
                       text-sm text-emerald-700 hover:bg-emerald-50 disabled:opacity-40">
            <FileSpreadsheet size={15} /> {bajando === 'excel' ? 'Generando…' : 'Excel'}
          </button>
          <button onClick={() => bajar('pdf')} disabled={bajando !== null}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-300
                       text-sm text-rose-700 hover:bg-rose-50 disabled:opacity-40">
            <Download size={15} /> {bajando === 'pdf' ? 'Generando…' : 'PDF'}
          </button>
        </div>
      </div>

      {errorBaja && (
        <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded px-3 py-2">{errorBaja}</p>
      )}

      <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2 flex items-start gap-1.5">
        <Info size={14} className="mt-0.5 shrink-0" />
        {/* TODO el texto va dentro de UN span: el <p> es flex, y sin esto cada
            <b> y cada trozo de texto se vuelve una columna del flex — el aviso
            salía desarmado en tiras verticales. */}
        <span>Se ven solo las cédulas que le tocan a tu empresa: la <b>de IVA</b>
        (universal), la de ISR de tu <b>régimen</b> ({regimen || 'sin capturar — ponlo en la ficha fiscal y se filtra solo'})
        {retiene && <> y la de <b>retenciones</b>, porque {porNomina ? 'tienes nómina timbrada' : 'hay CFDI recibidos con retención'}</>}.
        Las demás están <b>escondidas</b>, para no determinar un impuesto que no se debe; con <b>«Ver todas»</b> aparecen.
        {!retiene && regimenConocido && <> Si vas a empezar a retener y todavía no hay un CFDI que lo pruebe, prende «Ver todas».</>}
        Base de <b>flujo de efectivo</b> (lo cobrado/pagado: PUE al emitir, PPD por su complemento de pago). Primera versión —
        coteja los números contra tu papel de trabajo; las deducciones personales, la pérdida fiscal y el desglose por tasa
        del complemento quedan como afinación posterior.</span>
      </p>

      {/* El recuento de las fuentes: lo primero que alguien necesita cuando la
          cédula sale en ceros y jura que sí facturó. */}
      {fuente && <PanelFuente f={fuente} origen={origenEfectivo} />}

      {tab === 'capx' && (
        capxQ.isLoading ? <p className="text-sm text-gray-500">Calculando…</p>
        : capxQ.error ? <p className="text-sm text-rose-700">{(capxQ.error as any)?.response?.data?.message || 'No se pudo calcular.'}</p>
        : capxQ.data?.data ? <PapelCapituloX d={capxQ.data.data} anio={anio} onGuardado={() => capxQ.refetch()} /> : null
      )}
      {tab === 'isr' && (
        isrQ.isLoading ? <p className="text-sm text-gray-500">Calculando…</p>
        : isrQ.error ? <p className="text-sm text-rose-700">{(isrQ.error as any)?.response?.data?.message || 'No se pudo calcular.'}</p>
        : isrQ.data?.data ? <TablaCedula filas={isrQ.data.data.filas} defs={FILAS_ISR} /> : null
      )}
      {tab === 'resico' && (
        resicoQ.isLoading ? <p className="text-sm text-gray-500">Calculando…</p>
        : resicoQ.error ? <p className="text-sm text-rose-700">{(resicoQ.error as any)?.response?.data?.message || 'No se pudo calcular.'}</p>
        : resicoQ.data?.data ? <TablaCedula filas={resicoQ.data.data.filas} defs={FILAS_RESICO} /> : null
      )}
      {tab === 'pm' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 bg-gray-50 border rounded-lg px-3 py-2">
            <span className="text-sm text-gray-600">
              Coeficiente de utilidad {anio}: <b>{(Number(pmQ.data?.data?.coeficiente) || 0).toFixed(4)}</b>
              {(!pmQ.data?.data?.coeficiente) && <span className="text-amber-700"> — captúralo (sin él el ISR sale en cero)</span>}
            </span>
            <input value={coefInput} onChange={(e) => setCoefInput(e.target.value)} placeholder="0.1234"
              className="input py-1 text-sm w-28 font-mono" />
            <button onClick={guardarCoef} disabled={coefInput === ''}
              className="border border-emerald-300 text-emerald-700 px-3 py-1 rounded-lg hover:bg-emerald-50 text-sm disabled:opacity-50">Guardar coeficiente</button>
            <span className="text-xs text-gray-400">(sale de la declaración anual anterior: utilidad fiscal ÷ ingresos nominales)</span>
          </div>
          {pmQ.isLoading ? <p className="text-sm text-gray-500">Calculando…</p>
          : pmQ.error ? <p className="text-sm text-rose-700">{(pmQ.error as any)?.response?.data?.message || 'No se pudo calcular.'}</p>
          : pmQ.data?.data ? <TablaCedula filas={pmQ.data.data.filas} defs={FILAS_PM} /> : null}
        </div>
      )}
      {tab === 'plat' && <PanelPlataformas anio={anio} origen={origen} />}
      {tab === 'ret' && <PanelRetenciones anio={anio} mesVigente={mesVigente} />}
      {tab === 'diesel' && (
        <div className="space-y-3">
          <div className="flex gap-1.5 flex-wrap items-center">
            {subVisibles.map(([k, t], i) => {
              const ajena = !subLeToca(k);       // sólo aparece con «Ver todas» prendido
              return (
                <button key={k} onClick={() => setSubEstimulo(k)}
                  title={estimulosRegimen[k]?.razon}
                  className={`${claseOpcion(i, subEstimulo === k)} ${ajena ? 'opacity-50' : ''}`}>{t}</button>
              );
            })}
            {subOcultas > 0 && (
              <span className="text-xs text-gray-500 ml-1">
                {subOcultas} no {subOcultas === 1 ? 'le toca' : 'le tocan'} al régimen {regimen}; «Ver todas» {subOcultas === 1 ? 'la enseña' : 'las enseña'}.
              </span>
            )}
          </div>
          {subEstimulo === 'diesel' && <PanelDiesel anio={anio} mesVigente={mesVigente} />}
          {subEstimulo === 'casetas' && <PanelCasetas anio={anio} mesVigente={mesVigente} />}
          {subEstimulo === 'agro' && <PanelAgro anio={anio} mesVigente={mesVigente} />}
          {subEstimulo === 'marino' && <PanelMarino anio={anio} />}
        </div>
      )}
      {tab === 'iva' && (
        <div className="space-y-2">
          <div className="flex justify-end">
            <button onClick={() => api.getCedulaIvaExcel(anio).catch(() => {})} disabled={!ivaQ.data?.data}
              title="Exportar a Excel (resalta la fila IVA A CARGO y la columna del mes vigente)"
              className="inline-flex items-center gap-1.5 border border-emerald-300 text-emerald-700 px-3 py-1.5 rounded-lg hover:bg-emerald-50 text-sm disabled:opacity-50">
              <Download size={15} /> Excel
            </button>
          </div>
          {ivaQ.isLoading ? <p className="text-sm text-gray-500">Calculando…</p>
          : ivaQ.error ? <p className="text-sm text-rose-700">{(ivaQ.error as any)?.response?.data?.message || 'No se pudo calcular.'}</p>
          : ivaQ.data?.data ? <TablaCedula filas={ivaQ.data.data.filas} defs={FILAS_IVA} mesActual={mesVigente} claveDestacada="aCargo" /> : null}
        </div>
      )}
    </div>
  );
}

export default CedulasFiscalesPage;
