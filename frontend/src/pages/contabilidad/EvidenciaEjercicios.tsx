/**
 * Fuente y estado por ejercicio — cada año por separado (2026, 2027, …).
 *
 * No enseña ni edita cifras de nómina: ésas viven en Nómina → Parámetros. Aquí
 * se dice, por indicador, si está Validado, Capturado sin validar, Presunto o
 * Pendiente de publicación, desde cuándo rige, cuándo se publicó y dónde. Super
 * Admin puede ajustar esa ficha (no el valor). Confirmar el ejercicio en Nómina
 * lo marca Validado solo.
 */
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, FileCheck2, Pencil } from 'lucide-react';
import api from '@/services/api';
import { useAuthStore } from '@/store/auth';
import { claseOpcion } from '@/utils/coloresOpciones';
import { CampoFecha } from '@/components/CampoFecha';
import { avisar } from '@/utils/avisos';

const NOMBRE: Record<string, string> = {
  UMA: 'UMA', SMG: 'Salario mínimo general', SMG_ZLFN: 'Salario mínimo Zona Libre de la Frontera Norte', UMI: 'UMI (Infonavit)',
  INPC: 'INPC mensual', ISR: 'Tarifa ISR (Art. 96, por periodicidad)', SUBSIDIO: 'Subsidio para el empleo',
  CUOTAS_IMSS: 'Cuotas de seguridad social (IMSS)', RECARGOS: 'Tasa de recargos',
};
const ORDEN = ['SMG', 'SMG_ZLFN', 'UMA', 'UMI', 'INPC', 'ISR', 'SUBSIDIO', 'CUOTAS_IMSS', 'RECARGOS'];
const ESTADO: Record<string, { t: string; c: string }> = {
  VALIDADO: { t: 'Validado', c: 'bg-emerald-100 text-emerald-800' },
  CAPTURADO: { t: 'Capturado sin validar', c: 'bg-sky-100 text-sky-800' },
  PRESUNTO: { t: 'Presunto', c: 'bg-amber-100 text-amber-800' },
  PENDIENTE_PUBLICACION: { t: 'Pendiente de publicación', c: 'bg-gray-200 text-gray-700' },
};
const pesos4 = (s?: string | null) => (s == null ? '—' : `$${String(s).replace(/(\.\d{4})\d*$/, '$1')}`);

export default function EvidenciaEjercicios() {
  const { user } = useAuthStore();
  const esSuper = user?.role === 'SUPER_ADMIN';
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['indicadores-evidencia'], queryFn: () => api.indicadoresEvidencia() });
  const filas: any[] = q.data?.data || [];
  const anios = Array.from(new Set(filas.map((f) => f.anio))).sort((a, b) => b - a);
  const [anio, setAnio] = useState<number | null>(null);
  const elegido = anio ?? (anios.includes(new Date().getFullYear() + 1) && new Date().getMonth() === 11 ? new Date().getFullYear() + 1 : anios.find((a) => a <= new Date().getFullYear()) ?? anios[0]);
  const delAnio = ORDEN.map((k) => filas.find((f) => f.anio === elegido && f.indicador === k)).filter(Boolean);
  const cuotas = useQuery({ queryKey: ['cuotas-ieps', elegido], queryFn: () => api.cuotasIepsDelAnio(elegido!), enabled: !!elegido });
  const [editando, setEditando] = useState<any>(null);
  const cq: { aprobadas: any[]; pendientes: number } = cuotas.data?.data || { aprobadas: [], pendientes: 0 };

  return (
    <div className="bg-white rounded-lg border shadow-sm p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-semibold text-gray-800 flex items-center gap-2"><FileCheck2 size={18} className="text-primary" /> Fuente y estado por ejercicio</h2>
        <div className="ml-auto flex gap-1.5">
          {anios.map((a, i) => <button key={a} onClick={() => setAnio(a)} className={claseOpcion(i, a === elegido)}>{a}</button>)}
        </div>
      </div>
      <p className="text-xs text-gray-500">
        Cada ejercicio por separado: de dónde sale cada dato, desde cuándo rige y si ya se cotejó contra la publicación oficial.
        Los valores se capturan en Nómina → Parámetros; confirmar el ejercicio ahí lo marca como validado.
      </p>
      <div className="overflow-x-auto border rounded-md">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-xs text-gray-500">
            <tr>
              <th className="px-2 py-1.5 text-left">Indicador</th>
              <th className="px-2 py-1.5 text-left">Estado</th>
              <th className="px-2 py-1.5 text-left">Rige desde</th>
              <th className="px-2 py-1.5 text-left">Publicado</th>
              <th className="px-2 py-1.5 text-left">Fuente</th>
              {esSuper && <th />}
            </tr>
          </thead>
          <tbody className="divide-y">
            {delAnio.map((f: any) => (
              <tr key={f.indicador} className="align-top">
                <td className="px-2 py-1.5 font-medium text-gray-800">{NOMBRE[f.indicador] || f.indicador}
                  {f.nota && <div className="text-xs font-normal text-gray-500">{f.nota}</div>}
                </td>
                <td className="px-2 py-1.5"><span className={`text-xs px-2 py-0.5 rounded-full whitespace-nowrap ${ESTADO[f.estado]?.c}`}>{ESTADO[f.estado]?.t || f.estado}</span>
                  {f.validado && <div className="text-[10px] text-gray-400 mt-0.5">el {f.validado}</div>}
                </td>
                <td className="px-2 py-1.5 tabular-nums">{f.desde || '—'}</td>
                <td className="px-2 py-1.5 tabular-nums">{f.publicacion || '—'}</td>
                <td className="px-2 py-1.5">
                  {f.url ? <a href={f.url} target="_blank" rel="noreferrer" className="text-primary hover:underline inline-flex items-center gap-1">{f.fuente || 'Fuente'} <ExternalLink size={11} /></a>
                    : <span className="text-gray-700">{f.fuente || '—'}</span>}
                </td>
                {esSuper && <td className="px-2 py-1.5 text-right">
                  <button onClick={() => setEditando({ ...f })} className="text-gray-400 hover:text-primary" title="Editar la ficha (no el valor)"><Pencil size={14} /></button>
                </td>}
              </tr>
            ))}
            <tr className="align-top bg-gray-50/40">
              <td className="px-2 py-1.5 font-medium text-gray-800">Cuotas IEPS de combustibles</td>
              <td className="px-2 py-1.5" colSpan={esSuper ? 5 : 4}>
                {cq.aprobadas.length ? (
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                    <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">Validado</span>
                    {cq.aprobadas.map((c: any) => (
                      <span key={c.id} className="tabular-nums">{c.combustibleDof}: <b>{pesos4(c.cuota)}</b>/L</span>
                    ))}
                    <a href={cq.aprobadas[0].urlFuente} target="_blank" rel="noreferrer" className="text-primary hover:underline text-xs inline-flex items-center gap-1">
                      DOF {cq.aprobadas[0].publicacion} <ExternalLink size={11} />
                    </a>
                  </div>
                ) : (<>
                  <span className={`text-xs px-2 py-0.5 rounded-full ${cq.pendientes ? ESTADO.CAPTURADO.c : ESTADO.PENDIENTE_PUBLICACION.c}`}>
                    {cq.pendientes ? `Leídas del DOF, por aprobar (${cq.pendientes})` : 'Sin cuotas aprobadas en NEXO'}
                  </span>
                  {!cq.pendientes && <span className="text-xs text-gray-500 ml-2">Se leen del DOF en Super Admin → Estímulos a combustibles.</span>}
                </>)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      {editando && <EditorFicha f={editando} onCerrar={() => setEditando(null)} onGuardado={() => { setEditando(null); qc.invalidateQueries({ queryKey: ['indicadores-evidencia'] }); }} />}
    </div>
  );
}

function EditorFicha({ f, onCerrar, onGuardado }: { f: any; onCerrar: () => void; onGuardado: () => void }) {
  const isoDe = (dmy?: string | null) => (dmy ? dmy.split('/').reverse().join('-') : '');
  const [d, setD] = useState({
    estado: f.estado, vigenteDesde: f.vigenteDesde || '', fechaPublicacion: isoDe(f.publicacion),
    fuente: f.fuente || '', url: f.url || '', dofCodigo: f.dofCodigo ? String(f.dofCodigo) : '', nota: f.nota || '',
  });
  const [busy, setBusy] = useState(false);
  const guardar = async () => {
    if (d.url && !/^https:\/\//.test(d.url)) { avisar('El enlace debe empezar con https://'); return; }
    setBusy(true);
    try { await api.guardarIndicadorEvidencia(f.anio, f.indicador, d); onGuardado(); }
    catch (e: any) { avisar(e?.response?.data?.message || e?.message || 'No se pudo guardar.'); }
    finally { setBusy(false); }
  };
  return (
    <div className="border rounded-lg p-3 bg-sky-50/40 space-y-2">
      <p className="text-sm font-medium">{NOMBRE[f.indicador]} {f.anio} — ficha (no cambia el valor)</p>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs text-gray-600">
        <label className="space-y-1 block">Estado
          <select value={d.estado} onChange={(e) => setD({ ...d, estado: e.target.value })} className="w-full border rounded px-2 py-1.5 text-sm">
            {Object.entries(ESTADO).map(([k, v]) => <option key={k} value={k}>{v.t}</option>)}
          </select>
        </label>
        <label className="space-y-1 block">Rige desde<CampoFecha value={d.vigenteDesde} onChange={(v) => setD({ ...d, vigenteDesde: v })} className="w-full" /></label>
        <label className="space-y-1 block">Publicado el<CampoFecha value={d.fechaPublicacion} onChange={(v) => setD({ ...d, fechaPublicacion: v })} className="w-full" /></label>
        <label className="space-y-1 block">Fuente<input value={d.fuente} onChange={(e) => setD({ ...d, fuente: e.target.value })} className="w-full border rounded px-2 py-1.5 text-sm" /></label>
        <label className="space-y-1 block">Enlace (https://)<input value={d.url} onChange={(e) => setD({ ...d, url: e.target.value })} className="w-full border rounded px-2 py-1.5 text-sm" /></label>
        <label className="space-y-1 block">Código de nota del DOF<input value={d.dofCodigo} onChange={(e) => setD({ ...d, dofCodigo: e.target.value.replace(/\D/g, '') })} className="w-full border rounded px-2 py-1.5 text-sm" /></label>
        <label className="space-y-1 block md:col-span-3">Nota<input value={d.nota} onChange={(e) => setD({ ...d, nota: e.target.value })} className="w-full border rounded px-2 py-1.5 text-sm" /></label>
      </div>
      <div className="flex gap-2 justify-end">
        <button onClick={onCerrar} className="px-3 py-1.5 text-sm border rounded">Cancelar</button>
        <button onClick={guardar} disabled={busy} className="px-3 py-1.5 text-sm bg-primary text-white rounded disabled:opacity-50">Guardar ficha</button>
      </div>
    </div>
  );
}
