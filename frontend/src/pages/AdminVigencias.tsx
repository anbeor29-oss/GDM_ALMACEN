/**
 * VIGENCIAS DE TODOS LOS CLIENTES — Super Admin.
 *
 * Una lista y nada más: qué cliente, cuándo caduca su e.firma, cuándo su sello,
 * y cuántos días faltan. **El que caduca antes, arriba.**
 *
 * Por qué existe habiendo avisos dentro de cada empresa: aquellos sólo los ve
 * quien entra a ESA empresa, y normalmente es el cliente —que se entera el día
 * que ya no puede timbrar—. Esta es la vista de arriba, para llamar con tiempo.
 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ShieldCheck, Stamp, AlertTriangle, RefreshCw, Loader2 } from 'lucide-react';
import { api } from '@/services/api';
import { fechaMx } from '@/utils/fecha';

type Estado = 'VENCIDA' | 'CRITICA' | 'PROXIMA' | 'VIGENTE' | 'SIN_CARGAR';

interface Fila {
  companyId: string; rfc: string; nombre: string; activa: boolean;
  efirmaHasta: string | null; efirmaDias: number | null; efirmaEstado: Estado;
  selloHasta: string | null; selloDias: number | null; selloEstado: Estado;
  diasMinimo: number | null; queUrge: 'e.firma' | 'sello' | 'ambos' | null;
}

/* El color dice lo mismo que el número, para poder barrer la lista de un
 * vistazo sin leer cada cifra. Gris para «no hay»: no es una urgencia, es una
 * ausencia, y confundir las dos haría que lo rojo dejara de significar algo. */
const COLOR: Record<Estado, string> = {
  VENCIDA:    'text-rose-700 font-semibold',
  CRITICA:    'text-rose-600 font-semibold',
  PROXIMA:    'text-amber-700',
  VIGENTE:    'text-gray-700',
  SIN_CARGAR: 'text-gray-400',
};

const FONDO: Record<Estado, string> = {
  VENCIDA:    'bg-rose-50',
  CRITICA:    'bg-rose-50/60',
  PROXIMA:    'bg-amber-50/50',
  VIGENTE:    '',
  SIN_CARGAR: '',
};

/** «vencida hace 3 días», «vence hoy», «12 días». Sin adivinar: lo que es. */
function diasTexto(dias: number | null, estado: Estado): string {
  if (estado === 'SIN_CARGAR' || dias === null) return 'sin cargar';
  if (dias < 0) return `vencida hace ${Math.abs(dias)} día${Math.abs(dias) === 1 ? '' : 's'}`;
  if (dias === 0) return 'vence HOY';
  return `${dias} día${dias === 1 ? '' : 's'}`;
}

function Celda({ hasta, dias, estado }: { hasta: string | null; dias: number | null; estado: Estado }) {
  return (
    <>
      <td className={`px-3 py-2 text-sm whitespace-nowrap tabular-nums ${COLOR[estado]}`}>
        {hasta ? fechaMx(hasta) : <span className="text-gray-300">—</span>}
      </td>
      <td className={`px-3 py-2 text-xs whitespace-nowrap ${COLOR[estado]}`}>
        {diasTexto(dias, estado)}
      </td>
    </>
  );
}

export default function AdminVigencias() {
  const [soloActivas, setSoloActivas] = useState(true);

  const q = useQuery({
    queryKey: ['admin-vigencias', soloActivas],
    queryFn: () => api.adminVigencias(soloActivas),
  });

  const filas: Fila[] = q.data?.data?.filas || [];
  const res = q.data?.data?.resumen || { total: 0, vencidas: 0, criticas: 0, proximas: 0, sinCargar: 0 };

  const tarjeta = (n: number, txt: string, clase: string) => (
    <div className={`rounded-lg border px-3 py-2 ${clase}`}>
      <div className="text-xl font-bold tabular-nums leading-tight">{n}</div>
      <div className="text-[11px] leading-tight">{txt}</div>
    </div>
  );

  return (
    <div className="p-4 space-y-4 max-w-6xl">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-xl font-semibold text-gray-900 flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-sky-600" />
            Vigencias de certificados
          </h1>
          <p className="text-xs text-gray-600 mt-1 max-w-2xl">
            La <strong>e.firma</strong> es con la que se baja el buzón, la opinión de
            cumplimiento y los XML del SAT. El <strong>sello</strong> es con el que se
            timbra. Cuando uno caduca no se rompe una pantalla: ese cliente deja de
            facturar o se queda sin descargas. <strong>El que caduca antes va arriba.</strong>
          </p>
        </div>
        <button onClick={() => q.refetch()} disabled={q.isFetching}
          className="flex items-center gap-1 text-sm border rounded px-3 py-1.5 hover:bg-gray-50 disabled:opacity-50">
          {q.isFetching ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
          Actualizar
        </button>
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        {tarjeta(res.vencidas, 'ya vencidos', 'border-rose-300 bg-rose-50 text-rose-800')}
        {tarjeta(res.criticas, 'caducan en 5 días o menos', 'border-rose-200 bg-rose-50/60 text-rose-700')}
        {tarjeta(res.proximas, 'caducan este mes', 'border-amber-300 bg-amber-50 text-amber-800')}
        {tarjeta(res.sinCargar, 'sin certificado cargado', 'border-gray-300 bg-gray-50 text-gray-600')}
        <label className="ml-auto flex items-center gap-1.5 text-xs text-gray-700">
          <input type="checkbox" checked={soloActivas} onChange={(e) => setSoloActivas(e.target.checked)} />
          Sólo empresas activas
        </label>
      </div>

      <div className="bg-white rounded-lg border shadow-sm overflow-hidden">
        <table className="w-full">
          <thead className="bg-slate-800 text-white">
            <tr>
              <th className="px-3 py-2 text-left text-xs font-semibold">Cliente</th>
              <th className="px-3 py-2 text-left text-xs font-semibold" colSpan={2}>
                <span className="inline-flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5 text-sky-300" /> e.firma
                </span>
              </th>
              <th className="px-3 py-2 text-left text-xs font-semibold" colSpan={2}>
                <span className="inline-flex items-center gap-1">
                  <Stamp className="w-3.5 h-3.5 text-violet-300" /> Sellos (CSD)
                </span>
              </th>
              <th className="px-3 py-2 text-left text-xs font-semibold">Falta</th>
            </tr>
            <tr className="bg-slate-700 text-slate-200">
              <th />
              <th className="px-3 py-1 text-left text-[10px] font-normal">Vence</th>
              <th className="px-3 py-1 text-left text-[10px] font-normal">Días</th>
              <th className="px-3 py-1 text-left text-[10px] font-normal">Vence</th>
              <th className="px-3 py-1 text-left text-[10px] font-normal">Días</th>
              <th className="px-3 py-1 text-left text-[10px] font-normal">Lo primero</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {q.isLoading && (
              <tr><td colSpan={6} className="px-3 py-8 text-center text-sm text-gray-500">
                <Loader2 className="w-4 h-4 animate-spin inline mr-1" /> Cargando…
              </td></tr>
            )}
            {!q.isLoading && !filas.length && (
              <tr><td colSpan={6} className="px-3 py-8 text-center text-sm text-gray-500">
                No hay empresas que mostrar.
              </td></tr>
            )}
            {filas.map((f) => {
              /* El fondo del renglón lo pone el certificado que peor está: si
               * uno de los dos ya venció, el renglón entero tiene que saltar. */
              const peor: Estado =
                f.efirmaEstado === 'VENCIDA' || f.selloEstado === 'VENCIDA' ? 'VENCIDA'
                : f.efirmaEstado === 'CRITICA' || f.selloEstado === 'CRITICA' ? 'CRITICA'
                : f.efirmaEstado === 'PROXIMA' || f.selloEstado === 'PROXIMA' ? 'PROXIMA'
                : 'VIGENTE';
              return (
                <tr key={f.companyId} className={FONDO[peor]}>
                  <td className="px-3 py-2">
                    <div className="text-sm text-gray-900 flex items-center gap-1.5">
                      {peor === 'VENCIDA' && <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />}
                      <span className="truncate max-w-[22rem]" title={f.nombre}>{f.nombre}</span>
                      {!f.activa && (
                        <span className="text-[10px] px-1 rounded bg-gray-200 text-gray-600">inactiva</span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono text-gray-500">{f.rfc}</div>
                  </td>
                  <Celda hasta={f.efirmaHasta} dias={f.efirmaDias} estado={f.efirmaEstado} />
                  <Celda hasta={f.selloHasta} dias={f.selloDias} estado={f.selloEstado} />
                  <td className="px-3 py-2 text-xs whitespace-nowrap">
                    {f.queUrge
                      ? <span className={COLOR[peor]}>{f.queUrge}</span>
                      : <span className="text-gray-300">—</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="text-[11px] text-gray-500">
        Dentro de cada empresa ya se avisa a 30 y 15 días, y se bloquea a 5. Esta
        lista usa los mismos cortes, para que arriba y abajo no digan cosas
        distintas del mismo certificado.
      </p>
    </div>
  );
}
