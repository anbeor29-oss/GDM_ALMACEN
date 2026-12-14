/**
 * Contabilidad → Antiduplicados.
 *
 * Tres vistas de la misma pregunta: ¿se contabilizó algo dos veces?
 *
 *   BITÁCORA    — qué se intentó meter repetido, cuándo, desde dónde y quién.
 *                 Lo que el motor frenó o señaló en el momento.
 *   YA ASENTADOS— duplicados que SÍ quedaron registrados, casi siempre de
 *                 antes de que existiera el motor. Sólo se reportan.
 *   REGISTRO    — qué comprobante quedó en qué póliza. Para contestar «¿y esta
 *                 factura dónde está?» sin saberse las tres vías de memoria.
 *
 * NADA DE ESTA PANTALLA MODIFICA LA CONTABILIDAD. Un duplicado ya asentado se
 * corrige con su póliza de reversa, y eso lo decide el contador: un barrido
 * automático que borre o fusione asientos haría más daño que el duplicado.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ShieldCheck, AlertTriangle, Search, Ban, Eye, FileWarning } from 'lucide-react';
import api from '@/services/api';
import { CampoFecha } from '@/components/CampoFecha';
import { aniosContables } from '@/utils/anios';

type Pestana = 'bitacora' | 'historicos' | 'registro';

/* Pestañas tipo Excel: inactiva verde claro, activa azul. */
const claseOpcion = (activa: boolean) =>
  `px-4 py-2 text-sm font-semibold rounded-t-lg border border-b-0 transition-colors ${
    activa ? 'bg-sky-600 text-white border-sky-600'
           : 'bg-emerald-50 text-emerald-900 border-emerald-200 hover:bg-emerald-100'}`;

const fechaMx = (f?: string | null) => {
  const s = String(f || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s || '—';
  const [a, m, d] = s.split('-');
  return `${d}/${m}/${a}`;
};
const pesos = (n: any) =>
  n === null || n === undefined || n === '' ? '—'
    : Number(n).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });

const NIVEL = {
  1: { texto: 'Exacto', clase: 'bg-rose-100 text-rose-800 border-rose-200' },
  2: { texto: 'Datos fiscales', clase: 'bg-amber-100 text-amber-800 border-amber-200' },
  3: { texto: 'Económico', clase: 'bg-sky-100 text-sky-800 border-sky-200' },
} as const;

function Nivel({ n }: { n: number }) {
  const v = (NIVEL as any)[n] || NIVEL[3];
  return <span className={`text-[11px] px-1.5 py-0.5 rounded border ${v.clase}`}>{v.texto}</span>;
}

/* ═══════════════ Bitácora ═══════════════ */

function Bitacora() {
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [soloBloqueados, setSolo] = useState(false);
  const [aplicados, setAplicados] = useState<any>({});
  const q = useQuery({
    queryKey: ['antidup-bitacora', aplicados],
    queryFn: () => api.antidupBitacora(aplicados),
  });
  const filas: any[] = q.data?.data || [];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3 bg-gray-50 border rounded-lg p-3">
        <div>
          <label className="block text-xs text-gray-500 mb-1">Desde</label>
          <CampoFecha value={desde} onChange={setDesde} />
        </div>
        <div>
          <label className="block text-xs text-gray-500 mb-1">Hasta</label>
          <CampoFecha value={hasta} onChange={setHasta} />
        </div>
        <label className="flex items-center gap-2 text-sm text-gray-700 pb-2">
          <input type="checkbox" checked={soloBloqueados} onChange={(e) => setSolo(e.target.checked)} />
          Sólo los que se bloquearon
        </label>
        <button onClick={() => setAplicados({ desde: desde || undefined, hasta: hasta || undefined, soloBloqueados })}
          className="bg-sky-600 text-white px-4 py-2 rounded-lg text-sm font-semibold hover:bg-sky-700">
          Filtrar
        </button>
        <button onClick={() => { setDesde(''); setHasta(''); setSolo(false); setAplicados({}); }}
          className="border px-4 py-2 rounded-lg text-sm text-gray-600 hover:bg-gray-50">
          Limpiar
        </button>
      </div>

      {q.isLoading ? <p className="text-gray-500 text-sm">Cargando…</p> : filas.length === 0 ? (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg p-6 text-sm flex gap-3">
          <ShieldCheck size={18} className="shrink-0 mt-0.5" />
          <div>
            <b>No hubo intentos de duplicar.</b> Es la buena noticia: cada operación de este
            periodo se contabilizó una sola vez.
          </div>
        </div>
      ) : (
        <div className="bg-white border rounded-lg overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600">
              <tr>
                <th className="text-left px-3 py-2 font-medium">Cuándo</th>
                <th className="text-left px-3 py-2 font-medium">Qué</th>
                <th className="text-left px-3 py-2 font-medium">Comprobante</th>
                <th className="text-right px-3 py-2 font-medium">Importe</th>
                <th className="text-left px-3 py-2 font-medium">Cómo empató</th>
                <th className="text-left px-3 py-2 font-medium">Contra</th>
                <th className="text-left px-3 py-2 font-medium">Quién</th>
              </tr>
            </thead>
            <tbody>
              {filas.map((f) => (
                <tr key={f.id} className={`border-t ${f.bloqueado ? 'bg-rose-50/40' : ''}`}>
                  <td className="px-3 py-2 whitespace-nowrap text-gray-500">
                    {fechaMx(f.created_at)}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-1.5">
                      {f.bloqueado
                        ? <Ban size={13} className="text-rose-600 shrink-0" />
                        : <Eye size={13} className="text-amber-600 shrink-0" />}
                      <span className="font-medium">{f.evento}</span>
                      <Nivel n={f.nivel} />
                    </div>
                    <div className="text-[11px] text-gray-500">
                      {f.bloqueado ? 'Se impidió' : 'Sólo se avisó'} · origen {f.origen || '—'}
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <div className="font-mono text-[11px] break-all">{f.uuid_cfdi || '—'}</div>
                    <div className="text-[11px] text-gray-500">
                      {f.rfc_emisor || ''}{f.folio ? ` · folio ${f.folio}` : ''} · {fechaMx(f.fecha)}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{pesos(f.total)}</td>
                  <td className="px-3 py-2 text-gray-700 max-w-sm">{f.motivo}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {f.poliza_folio
                      ? <span className="font-medium">{f.poliza_tipo} {f.poliza_folio}<br />
                          <span className="text-[11px] text-gray-500">{fechaMx(f.poliza_fecha)}</span></span>
                      : '—'}
                  </td>
                  <td className="px-3 py-2 text-[11px] text-gray-500 break-all">{f.user_email || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ═══════════════ Ya asentados ═══════════════ */

function Historicos() {
  const [anio, setAnio] = useState<number | ''>('');
  const q = useQuery({
    queryKey: ['antidup-historicos', anio],
    queryFn: () => api.antidupHistoricos(anio || undefined),
  });
  const filas: any[] = q.data?.data || [];

  return (
    <div className="space-y-3">
      <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-lg p-4 text-sm flex gap-3">
        <FileWarning size={18} className="shrink-0 mt-0.5" />
        <div>
          <b>Esto sólo se reporta; no se corrige solo.</b> Un comprobante con dos pólizas se
          arregla cancelando una con su <b>póliza de reversa</b>, nunca borrándola: la
          contabilidad no se reescribe hacia atrás. Revisa cada caso antes de tocar nada —
          hay parejas legítimas (una factura y su nota de crédito, por ejemplo).
        </div>
      </div>

      <div className="flex items-end gap-3">
        <div>
          <label className="block text-xs text-gray-500 mb-1">Ejercicio</label>
          <select value={anio} onChange={(e) => setAnio(e.target.value ? Number(e.target.value) : '')}
            className="border rounded-lg px-3 py-2 text-sm">
            <option value="">Todos</option>
            {aniosContables().map((a: number) => <option key={a} value={a}>{a}</option>)}
          </select>
        </div>
      </div>

      {q.isLoading ? <p className="text-gray-500 text-sm">Buscando…</p> : filas.length === 0 ? (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg p-6 text-sm flex gap-3">
          <ShieldCheck size={18} className="shrink-0 mt-0.5" />
          <div><b>Ningún comprobante tiene dos pólizas.</b></div>
        </div>
      ) : (
        <div className="bg-white border rounded-lg overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600">
              <tr>
                <th className="text-left px-3 py-2 font-medium">Comprobante</th>
                <th className="text-left px-3 py-2 font-medium">Tercero</th>
                <th className="text-right px-3 py-2 font-medium">Pólizas</th>
                <th className="text-left px-3 py-2 font-medium">Cuáles</th>
                <th className="text-left px-3 py-2 font-medium">Entre</th>
              </tr>
            </thead>
            <tbody>
              {filas.map((f) => (
                <tr key={f.uuid} className="border-t">
                  <td className="px-3 py-2 font-mono text-[11px] break-all">{f.uuid}</td>
                  <td className="px-3 py-2">{f.rfc || '—'}</td>
                  <td className="px-3 py-2 text-right font-bold text-rose-700">{f.polizas}</td>
                  <td className="px-3 py-2">{f.cuales}</td>
                  <td className="px-3 py-2 whitespace-nowrap text-gray-500">
                    {fechaMx(f.primera)} – {fechaMx(f.ultima)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ═══════════════ Registro ═══════════════ */

function Registro() {
  const [busca, setBusca] = useState('');
  const [aplicado, setAplicado] = useState<any>(null);
  const q = useQuery({
    queryKey: ['antidup-registro', aplicado],
    queryFn: () => api.antidupRegistro(aplicado || {}),
    enabled: aplicado !== null,
  });
  const filas: any[] = q.data?.data || [];

  /* Un UUID trae guiones y 36 caracteres; un RFC, 12 o 13 sin guiones. Se
   * distingue solo para no obligar a elegir en qué casilla escribir. */
  const buscar = () => {
    const t = busca.trim();
    if (!t) return setAplicado({});
    setAplicado(t.includes('-') || t.length > 20 ? { uuid: t } : { rfc: t });
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3 bg-gray-50 border rounded-lg p-3">
        <div className="flex-1 min-w-[18rem]">
          <label className="block text-xs text-gray-500 mb-1">Folio fiscal (UUID) o RFC del tercero</label>
          <input value={busca} onChange={(e) => setBusca(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && buscar()}
            placeholder="Pega el UUID, o escribe un RFC"
            className="w-full border rounded-lg px-3 py-2 text-sm" />
        </div>
        <button onClick={buscar}
          className="bg-sky-600 text-white px-4 py-2 rounded-lg text-sm font-semibold hover:bg-sky-700 flex items-center gap-1.5">
          <Search size={15} /> Buscar
        </button>
      </div>

      {aplicado === null ? (
        <p className="text-gray-500 text-sm py-8 text-center">
          Busca un comprobante para ver en qué póliza quedó.
        </p>
      ) : q.isLoading ? <p className="text-gray-500 text-sm">Buscando…</p> : filas.length === 0 ? (
        <p className="text-gray-500 text-sm py-8 text-center">
          Nada contabilizado con ese dato. No quiere decir que el comprobante no exista:
          quiere decir que todavía no tiene póliza.
        </p>
      ) : (
        <div className="bg-white border rounded-lg overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600">
              <tr>
                <th className="text-left px-3 py-2 font-medium">Póliza</th>
                <th className="text-left px-3 py-2 font-medium">Fecha</th>
                <th className="text-left px-3 py-2 font-medium">Evento</th>
                <th className="text-left px-3 py-2 font-medium">Comprobante</th>
                <th className="text-right px-3 py-2 font-medium">Importe</th>
                <th className="text-left px-3 py-2 font-medium">Concepto</th>
              </tr>
            </thead>
            <tbody>
              {filas.map((f, i) => (
                <tr key={`${f.poliza_id}-${i}`} className="border-t">
                  <td className="px-3 py-2 whitespace-nowrap font-medium">{f.tipo} {f.folio}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{fechaMx(f.fecha)}</td>
                  <td className="px-3 py-2">
                    {f.evento}
                    <span className="text-[11px] text-gray-500 block">origen {f.origen || '—'}</span>
                  </td>
                  <td className="px-3 py-2 font-mono text-[11px] break-all">
                    {f.uuid_cfdi || '—'}
                    {f.rfc && <span className="block font-sans text-gray-500">{f.rfc}</span>}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{pesos(f.importe)}</td>
                  <td className="px-3 py-2 text-gray-600 max-w-sm truncate">{f.concepto || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ═══════════════ Página ═══════════════ */

export function AntiduplicadosPage() {
  const [p, setP] = useState<Pestana>('bitacora');

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-4xl font-bold text-gray-900 flex items-center gap-3">
          <ShieldCheck size={22} /> Antiduplicados
        </h1>
        <p className="text-gray-600 mt-1">
          Una operación económica se contabiliza una sola vez, venga del XML, de la captura
          a mano o de un respaldo importado.
        </p>
      </div>

      <div className="bg-sky-50 border border-sky-200 text-sky-900 rounded-lg p-4 text-sm flex gap-3">
        <AlertTriangle size={18} className="shrink-0 mt-0.5" />
        <div>
          <b>Una factura sí puede tener varias pólizas legítimas:</b> la venta, cada cobro,
          su nota de crédito, su cancelación. Lo que no se repite es el <b>mismo asiento</b>
          {' '}sobre el mismo documento. Por eso el motor compara <b>evento + comprobante</b>,
          y no sólo el folio fiscal.
        </div>
      </div>

      <div className="flex gap-1 border-b">
        <button className={claseOpcion(p === 'bitacora')} onClick={() => setP('bitacora')}>
          Intentos
        </button>
        <button className={claseOpcion(p === 'historicos')} onClick={() => setP('historicos')}>
          Ya asentados
        </button>
        <button className={claseOpcion(p === 'registro')} onClick={() => setP('registro')}>
          ¿Dónde quedó?
        </button>
      </div>

      {p === 'bitacora' && <Bitacora />}
      {p === 'historicos' && <Historicos />}
      {p === 'registro' && <Registro />}
    </div>
  );
}

export default AntiduplicadosPage;
