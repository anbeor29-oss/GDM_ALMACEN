/**
 * Estímulo fiscal al diésel — al final de Indicadores económicos.
 *
 *   · Tarjeta de vigencia: el acuerdo APROBADO que cubre hoy (hora de México).
 *     Sin uno, «Sin información vigente validada» y, aparte, el último.
 *   · Histórico semanal con filtros (ejercicio, mes, combustible). La «semana»
 *     es el periodo que publica cada acuerdo, no la semana ISO.
 *   · Calculadora: estimación informativa. No guarda ni genera pólizas, y no es
 *     el acreditamiento del IEPS de la Ley de Ingresos.
 *
 * Todo lo que se ve aquí lo aprobó Super Admin; lo pendiente no se enseña.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Fuel, ExternalLink, AlertTriangle, Calculator } from 'lucide-react';
import api from '@/services/api';
import { CampoFecha } from '@/components/CampoFecha';
import { claseOpcion } from '@/utils/coloresOpciones';

const COMBUSTIBLES = [
  { k: 'DIESEL', n: 'Diésel' },
  { k: 'GASOLINA_MENOR_91', n: 'Gasolina menor a 91 octanos' },
  { k: 'GASOLINA_MAYOR_IGUAL_91', n: 'Gasolina mayor o igual a 91 octanos' },
];
const MESES = ['Todos', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

/** Texto NUMERIC a pesos con 4 decimales (como el DOF), sin pasar por float para recortar. */
const pesos4 = (s?: string | null) => {
  if (s == null || s === '') return '—';
  const [e, f = ''] = String(s).split('.');
  return `$${Number(e).toLocaleString('es-MX')}.${(f + '0000').slice(0, 4)}`;
};
const pct = (s?: string | null) => (s == null ? '—' : `${String(s).replace(/(\.\d{2})\d*$/, '$1')}%`);
const pesos2 = (s?: string | null) => {
  if (s == null || s === '') return '—';
  const neg = String(s).startsWith('-'); const [e, f = ''] = String(s).replace('-', '').split('.');
  return `${neg ? '−' : ''}$${Number(e).toLocaleString('es-MX')}.${(f + '00').slice(0, 2)}`;
};

function Dato({ k, v, fuerte }: { k: string; v: string; fuerte?: boolean }) {
  return (
    <div>
      <div className="text-[11px] uppercase tracking-wide text-gray-500">{k}</div>
      <div className={`tabular-nums ${fuerte ? 'text-lg font-semibold text-gray-900' : 'text-gray-800'}`}>{v}</div>
    </div>
  );
}

export default function EstimuloDiesel() {
  const [combustible, setCombustible] = useState('DIESEL');
  const nombre = COMBUSTIBLES.find((c) => c.k === combustible)?.n || combustible;
  const vig = useQuery({ queryKey: ['estimulo-vigente', combustible], queryFn: () => api.estimuloVigente(combustible) });
  const v = vig.data?.data;

  return (
    <div className="bg-white rounded-lg border shadow-sm p-4 space-y-4" id="estimulo-diesel">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-semibold text-gray-800 flex items-center gap-2"><Fuel size={18} className="text-primary" /> Estímulo fiscal al diésel</h2>
        <div className="ml-auto flex flex-wrap gap-1.5">
          {COMBUSTIBLES.map((c, i) => (
            <button key={c.k} onClick={() => setCombustible(c.k)} className={claseOpcion(i, combustible === c.k)}>{c.n}</button>
          ))}
        </div>
      </div>
      <p className="text-xs text-gray-500">
        La SHCP publica cada semana en el DOF el porcentaje, el monto del estímulo y la cuota disminuida del IEPS de
        los combustibles. NEXO lo lee del DOF y Super Admin lo revisa antes de que aparezca aquí.
      </p>

      {/* ── Tarjeta de vigencia ── */}
      {vig.isLoading ? <p className="text-sm text-gray-400">Cargando…</p> : v?.vigente ? (
        <div className="border border-emerald-200 bg-emerald-50/40 rounded-lg p-4 space-y-3">
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="font-semibold text-gray-900">{nombre}</span>
            <span className="text-sm text-gray-600">vigente del <b>{v.vigente.inicio}</b> al <b>{v.vigente.fin}</b></span>
            <span className="text-xs text-gray-400 ml-auto">hoy {v.fecha}</span>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <Dato k="Porcentaje de estímulo" v={pct(v.vigente.porcentaje)} fuerte />
            <Dato k="Estímulo por litro" v={pesos4(v.vigente.estimulo)} fuerte />
            <Dato k="Cuota IEPS (anual)" v={pesos4(v.vigente.cuotaIeps)} />
            <Dato k="Estímulo complementario" v={pesos4(v.vigente.complementario)} />
            <Dato k="Cuota disminuida" v={pesos4(v.vigente.cuotaDisminuida)} />
          </div>
          {!v.vigente.cuotaIeps && (
            <p className="text-xs text-amber-700">La cuota IEPS anual de este ejercicio todavía no está aprobada.</p>
          )}
          <div className="text-xs text-gray-600 flex flex-wrap gap-x-4 gap-y-1">
            <span>Acuerdo <b>{v.vigente.numeroAcuerdo}</b></span>
            <span>Publicado en el DOF el {v.vigente.publicacion}</span>
            <a href={v.vigente.urlFuente} target="_blank" rel="noreferrer" className="text-primary hover:underline inline-flex items-center gap-1">
              Ver en el DOF <ExternalLink size={12} />
            </a>
            <span className="text-gray-400">Actualizado {v.vigente.aprobado || v.vigente.actualizado}</span>
          </div>
        </div>
      ) : (
        <div className="border border-amber-200 bg-amber-50/50 rounded-lg p-4 space-y-1">
          <p className="font-medium text-amber-900 flex items-center gap-1.5"><AlertTriangle size={15} /> Sin información vigente validada</p>
          {v?.ambiguo && <p className="text-sm text-amber-800">Hay más de un registro aprobado para hoy; Super Admin debe revisarlo.</p>}
          {v?.ultimo ? (
            <p className="text-sm text-gray-700">
              Último registro: acuerdo <b>{v.ultimo.numeroAcuerdo}</b>, del {v.ultimo.inicio} al {v.ultimo.fin} —
              {' '}{pct(v.ultimo.porcentaje)}, {pesos4(v.ultimo.estimulo)} por litro.{' '}
              <a href={v.ultimo.urlFuente} target="_blank" rel="noreferrer" className="text-primary hover:underline">Ver en el DOF</a>
            </p>
          ) : <p className="text-sm text-gray-600">Todavía no hay ningún acuerdo aprobado de {nombre.toLowerCase()}.</p>}
        </div>
      )}

      <Historico combustible={combustible} />
      <Calculadora combustible={combustible} nombre={nombre} />
    </div>
  );
}

function Historico({ combustible }: { combustible: string }) {
  const [ejercicio, setEjercicio] = useState<number | ''>(new Date().getFullYear());
  const [mes, setMes] = useState(0);
  const q = useQuery({
    queryKey: ['estimulo-historico', combustible, ejercicio, mes],
    queryFn: () => api.estimulosHistorico({ combustible, ejercicio: ejercicio || undefined, mes: ejercicio && mes ? mes : undefined }),
  });
  const filas: any[] = q.data?.data?.filas || [];
  const anios: number[] = q.data?.data?.ejercicios || [];
  const opcionesAnio = Array.from(new Set([...(ejercicio ? [ejercicio] : []), ...anios])).sort((a, b) => b - a);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-3">
        <h3 className="font-medium text-gray-800">Histórico semanal</h3>
        <label className="text-xs text-gray-600">Ejercicio
          <select value={ejercicio} onChange={(e) => setEjercicio(e.target.value ? Number(e.target.value) : '')}
            className="ml-1 border rounded px-2 py-1 text-sm">
            <option value="">Todos</option>
            {opcionesAnio.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        </label>
        <label className="text-xs text-gray-600">Mes
          <select value={mes} disabled={!ejercicio} onChange={(e) => setMes(Number(e.target.value))}
            className="ml-1 border rounded px-2 py-1 text-sm disabled:opacity-50">
            {MESES.map((m, i) => <option key={m} value={i}>{m}</option>)}
          </select>
        </label>
        <span className="text-xs text-gray-400">Cada renglón es un periodo publicado (la «semana» del acuerdo).</span>
      </div>
      <div className="overflow-x-auto border rounded-md max-h-80">
        <table className="w-full text-sm tabular-nums">
          <thead className="bg-gray-50 text-xs text-gray-500 sticky top-0">
            <tr>
              <th className="px-2 py-1.5 text-left">Periodo</th>
              <th className="px-2 py-1.5 text-right">Porcentaje</th>
              <th className="px-2 py-1.5 text-right">Estímulo / L</th>
              <th className="px-2 py-1.5 text-right">Complementario / L</th>
              <th className="px-2 py-1.5 text-right">Cuota disminuida</th>
              <th className="px-2 py-1.5 text-left">Acuerdo</th>
              <th className="px-2 py-1.5 text-left">Publicado</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {filas.map((f) => (
              <tr key={f.id} className="hover:bg-gray-50">
                <td className="px-2 py-1 whitespace-nowrap">{f.inicio} – {f.fin}</td>
                <td className="px-2 py-1 text-right">{pct(f.porcentaje)}</td>
                <td className="px-2 py-1 text-right">{pesos4(f.estimulo)}</td>
                <td className="px-2 py-1 text-right">{pesos4(f.complementario)}</td>
                <td className="px-2 py-1 text-right">{pesos4(f.cuotaDisminuida)}</td>
                <td className="px-2 py-1">
                  <a href={f.urlFuente} target="_blank" rel="noreferrer" className="text-primary hover:underline">{f.numeroAcuerdo}</a>
                  {f.version > 1 && <span className="text-[10px] text-gray-400 ml-1">v{f.version}</span>}
                </td>
                <td className="px-2 py-1 text-gray-600">{f.publicacion}</td>
              </tr>
            ))}
            {!q.isLoading && filas.length === 0 && (
              <tr><td colSpan={7} className="px-2 py-4 text-center text-gray-400 italic">Sin periodos aprobados con estos filtros.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Calculadora({ combustible, nombre }: { combustible: string; nombre: string }) {
  const [fecha, setFecha] = useState('');
  const [litros, setLitros] = useState('');
  const [precio, setPrecio] = useState('');
  const [uuid, setUuid] = useState('');
  const [r, setR] = useState<any>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const calcular = async () => {
    setError(''); setR(null);
    if (!fecha) { setError('Escribe la fecha de adquisición.'); return; }
    if (!/^\d+(\.\d{1,3})?$/.test(litros.trim()) || Number(litros) <= 0) { setError('Los litros van como número positivo, hasta 3 decimales.'); return; }
    if (precio && !/^\d+(\.\d{1,4})?$/.test(precio.trim())) { setError('El precio por litro no es válido.'); return; }
    setBusy(true);
    try {
      const res = await api.calcularEstimulo({ fecha, litros: litros.trim(), precioLitro: precio.trim() || undefined, combustible, uuidCfdi: uuid.trim() || undefined });
      setR(res.data);
    } catch (e: any) {
      setError(e?.response?.data?.message || e?.message || 'No se pudo calcular.');
    } finally { setBusy(false); }
  };

  return (
    <div className="border rounded-lg p-3 space-y-3 bg-gray-50/50">
      <h3 className="font-medium text-gray-800 flex items-center gap-1.5"><Calculator size={15} /> Calculadora — {nombre}</h3>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
        <label className="text-xs text-gray-600 space-y-1 block">Fecha de adquisición
          <CampoFecha value={fecha} onChange={setFecha} className="w-full" />
        </label>
        <label className="text-xs text-gray-600 space-y-1 block">Litros
          <input value={litros} onChange={(e) => setLitros(e.target.value)} inputMode="decimal" className="w-full border rounded px-2 py-1.5 text-sm text-right" placeholder="0.000" />
        </label>
        <label className="text-xs text-gray-600 space-y-1 block">Precio por litro (opcional)
          <input value={precio} onChange={(e) => setPrecio(e.target.value)} inputMode="decimal" className="w-full border rounded px-2 py-1.5 text-sm text-right" placeholder="$0.00" />
        </label>
        <label className="text-xs text-gray-600 space-y-1 block">UUID del CFDI (opcional)
          <input value={uuid} onChange={(e) => setUuid(e.target.value)} className="w-full border rounded px-2 py-1.5 text-sm font-mono" placeholder="xxxxxxxx-xxxx-…" />
        </label>
      </div>
      <div className="flex justify-end">
        <button onClick={calcular} disabled={busy} className="bg-primary text-white px-4 py-2 rounded-lg hover:bg-blue-600 disabled:opacity-50 text-sm">
          {busy ? 'Calculando…' : 'Calcular'}
        </button>
      </div>
      {error && <p className="text-sm text-rose-700">{error}</p>}
      {r && !r.calculado && <p className="text-sm text-amber-800">{r.motivo}</p>}
      {r?.calculado && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 bg-white border rounded p-3">
            <Dato k="Estímulo estimado" v={pesos2(r.importeEstimulo)} fuerte />
            <Dato k="Complementario estimado" v={pesos2(r.importeComplementario)} />
            <Dato k="Suma de ambos" v={pesos2(r.importeTotal)} />
            {r.importeCompra && <Dato k="Importe de la compra" v={pesos2(r.importeCompra)} />}
          </div>
          <p className="text-xs text-gray-600">
            {r.litros} L × {pesos4(r.estimulo)} (acuerdo{' '}
            <a href={r.urlFuente} target="_blank" rel="noreferrer" className="text-primary hover:underline">{r.numeroAcuerdo}</a>,
            del {r.inicio} al {r.fin}, {pct(r.porcentaje)}) = {r.estimuloExacto}, redondeado al centavo.
            {r.uuidCfdi && <> CFDI {r.uuidCfdi}.</>}
          </p>
          <p className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">{r.leyenda}</p>
        </div>
      )}
    </div>
  );
}
