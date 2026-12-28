/**
 * ESTÍMULOS A COMBUSTIBLES (DOF) — Super Admin.
 *
 * Lo que NEXO lee del DOF entra PENDIENTE y nadie lo ve hasta que se aprueba
 * aquí. Cinco pestañas:
 *   · Por revisar: lo pendiente, con sus avisos del cotejo. Se aprueba en lote
 *     (todo o nada), se rechaza o se corrige con justificación.
 *   · Publicados: lo aprobado (y lo sustituido), con su bitácora.
 *   · Publicaciones del DOF: cada nota leída, con su enlace y su huella.
 *   · Corridas: cada consulta (diaria, manual o histórica) y qué encontró.
 *   · Configuración: hora de la consulta diaria, días hacia atrás, consultar
 *     ahora e importar el histórico de un ejercicio.
 * Orden recomendado al importar un ejercicio: primero las cuotas IEPS anuales,
 * luego los acuerdos semanales (el cotejo usa la cuota aprobada).
 */
import { Fragment, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Fuel, ExternalLink, AlertTriangle, Check, X, Pencil, History, Eye, RefreshCw, Download } from 'lucide-react';
import api from '@/services/api';
import { claseOpcion } from '@/utils/coloresOpciones';
import { avisar, confirmar } from '@/utils/avisos';
import { CampoFecha } from '@/components/CampoFecha';

type Tabla = 'ESTIMULO' | 'CUOTA';
const PESTANAS = ['Por revisar', 'Publicados', 'Publicaciones del DOF', 'Corridas', 'Configuración'] as const;
const ESTADO_C: Record<string, string> = {
  PENDIENTE: 'bg-amber-100 text-amber-800', APROBADO: 'bg-emerald-100 text-emerald-800',
  RECHAZADO: 'bg-rose-100 text-rose-800', SUSTITUIDO: 'bg-gray-200 text-gray-600',
};
const CAMPOS_E: Array<[string, string, string]> = [
  ['porcentaje', 'Porcentaje', 'porcentaje'], ['estimulo', 'Estímulo / L', 'estimulo'],
  ['cuotaDisminuida', 'Cuota disminuida', 'cuotaDisminuida'], ['complementario', 'Complementario / L', 'complementario'],
  ['fechaInicio', 'Inicio', 'fechaInicio'], ['fechaFin', 'Fin', 'fechaFin'],
];
const CAMPOS_Q: Array<[string, string, string]> = [['cuota', 'Cuota IEPS / L', 'cuota'], ['vigenteDesde', 'Rige desde', 'vigenteDesde']];
const CORTO: Record<string, string> = { DIESEL: 'Diésel', GASOLINA_MENOR_91: 'Gasolina < 91', GASOLINA_MAYOR_IGUAL_91: 'Gasolina ≥ 91', NO_FOSILES: 'No fósiles' };
const err = (e: any) => e?.response?.data?.message || e?.message || 'No se pudo completar.';
const corto = (s?: string | null, d = 4) => (s == null ? '—' : String(s).replace(new RegExp(`(\\.\\d{${d}})\\d*$`), '$1'));

export default function AdminEstimulosPage() {
  const [tab, setTab] = useState(0);
  return (
    <div className="p-6 space-y-4 max-w-7xl">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2"><Fuel size={22} className="text-primary" /> Estímulos a combustibles (DOF)</h1>
        <p className="text-sm text-gray-500 mt-0.5">
          Lo que se lee del Diario Oficial entra pendiente. Sólo lo que apruebas aquí aparece en Contabilidad → Indicadores.
        </p>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {PESTANAS.map((p, i) => <button key={p} onClick={() => setTab(i)} className={claseOpcion(i, tab === i)}>{p}</button>)}
      </div>
      {tab === 0 && <Registros estado="PENDIENTE" />}
      {tab === 1 && <Registros estado="PUBLICADOS" />}
      {tab === 2 && <Publicaciones />}
      {tab === 3 && <Corridas />}
      {tab === 4 && <Configuracion />}
    </div>
  );
}

function Registros({ estado }: { estado: 'PENDIENTE' | 'PUBLICADOS' }) {
  const qc = useQueryClient();
  const [ejercicio, setEjercicio] = useState<number | ''>('');
  const q = useQuery({
    queryKey: ['admin-estimulos', estado, ejercicio],
    queryFn: () => api.adminEstimulos({ estado: estado === 'PENDIENTE' ? 'PENDIENTE' : undefined, ejercicio: ejercicio || undefined }),
  });
  const filtra = (xs: any[]) => (estado === 'PENDIENTE' ? xs : xs.filter((x) => x.estado !== 'PENDIENTE'));
  const est = filtra(q.data?.data?.estimulos || []);
  const cuo = filtra(q.data?.data?.cuotas || []);
  const [sel, setSel] = useState<Record<string, boolean>>({});
  const [modal, setModal] = useState<{ tipo: 'rechazar' | 'corregir'; tabla: Tabla; r: any } | null>(null);
  const [panel, setPanel] = useState<{ tipo: 'historial' | 'simular'; r: any; data: any } | null>(null);
  const refrescar = () => { setSel({}); qc.invalidateQueries({ queryKey: ['admin-estimulos'] }); };

  const aprobar = async (tabla: Tabla, filas: any[]) => {
    const ids = filas.filter((f) => sel[f.id]).map((f) => f.id);
    if (!ids.length) { avisar('Marca primero los renglones que quieres aprobar.'); return; }
    const conAviso = filas.filter((f) => sel[f.id] && (f.avisos || []).length).length;
    const ok = await confirmar(`¿Aprobar ${ids.length} ${tabla === 'CUOTA' ? 'cuota(s) IEPS' : 'registro(s) de estímulo'}?`
      + (conAviso ? `\n\n${conAviso} trae(n) avisos del cotejo: revísalos antes.` : '')
      + '\n\nSe aprueba todo el lote o nada. Desde ese momento lo verán todos los usuarios con Contabilidad.');
    if (!ok) return;
    try { await api.adminEstimulosAprobar(tabla, ids); refrescar(); }
    catch (e) { avisar(err(e)); }
  };
  const verPanel = async (tipo: 'historial' | 'simular', r: any) => {
    try {
      const res = tipo === 'historial' ? await api.adminEstimuloHistorial(r.id) : await api.adminEstimuloSimular(r.id);
      setPanel({ tipo, r, data: res.data });
    } catch (e) { avisar(err(e)); }
  };

  const tablaDe = (tabla: Tabla, filas: any[]) => (
    <div className="bg-white rounded-lg border shadow-sm">
      <div className="flex flex-wrap items-center gap-3 px-3 py-2 border-b">
        <h2 className="font-semibold text-gray-800">{tabla === 'CUOTA' ? 'Cuotas IEPS anuales' : 'Acuerdos semanales'} <span className="text-gray-400 font-normal">({filas.length})</span></h2>
        {estado === 'PENDIENTE' && filas.length > 0 && (
          <>
            <button onClick={() => setSel((s) => ({ ...s, ...Object.fromEntries(filas.map((f) => [f.id, !filas.every((x) => s[x.id])])) }))}
              className="text-xs text-primary hover:underline">Marcar / desmarcar todos</button>
            <button onClick={() => aprobar(tabla, filas)} className="ml-auto flex items-center gap-1 bg-emerald-600 text-white px-3 py-1.5 rounded-lg text-sm hover:bg-emerald-700">
              <Check size={14} /> Aprobar lo marcado{filas.some((f) => sel[f.id]) ? ` (${filas.filter((f) => sel[f.id]).length})` : ''}
            </button>
          </>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm tabular-nums">
          <thead className="bg-gray-50 text-xs text-gray-500">
            <tr>
              {estado === 'PENDIENTE' && (
                <th className="w-8 px-2 py-1.5">
                  {filas.length > 0 && (() => {
                    const marcados = filas.filter((f) => sel[f.id]).length;
                    return (
                      <input type="checkbox" title="Seleccionar todos"
                        checked={marcados === filas.length}
                        ref={(el) => { if (el) el.indeterminate = marcados > 0 && marcados < filas.length; }}
                        onChange={(e) => { const v = e.target.checked; setSel((s) => ({ ...s, ...Object.fromEntries(filas.map((f) => [f.id, v])) })); }} />
                    );
                  })()}
                </th>
              )}
              <th className="px-2 py-1.5 text-left">Combustible</th>
              {tabla === 'ESTIMULO' ? <>
                <th className="px-2 py-1.5 text-left">Periodo</th>
                <th className="px-2 py-1.5 text-right">%</th>
                <th className="px-2 py-1.5 text-right">Estímulo / L</th>
                <th className="px-2 py-1.5 text-right">Cuota dism.</th>
                <th className="px-2 py-1.5 text-right">Compl. / L</th>
                <th className="px-2 py-1.5 text-right">Cuota IEPS</th>
              </> : <>
                <th className="px-2 py-1.5 text-left">Ejercicio</th>
                <th className="px-2 py-1.5 text-right">Cuota / L</th>
                <th className="px-2 py-1.5 text-left">Rige desde</th>
              </>}
              <th className="px-2 py-1.5 text-left">Acuerdo</th>
              <th className="px-2 py-1.5 text-left">Estado</th>
              <th />
            </tr>
          </thead>
          <tbody className="divide-y">
            {filas.map((f) => (<Fragment key={f.id}>
              <tr className={`align-top ${(f.avisos || []).length ? 'bg-amber-50/40' : ''}`}>
                {estado === 'PENDIENTE' && <td className="px-2 py-1.5"><input type="checkbox" checked={!!sel[f.id]} onChange={(e) => setSel({ ...sel, [f.id]: e.target.checked })} /></td>}
                <td className="px-2 py-1.5 whitespace-nowrap" title={f.combustibleDof}>{CORTO[f.combustible] || f.combustibleDof}</td>
                {tabla === 'ESTIMULO' ? <>
                  <td className="px-2 py-1.5 whitespace-nowrap">{f.inicio} – {f.fin}</td>
                  <td className="px-2 py-1.5 text-right">{corto(f.porcentaje, 2)}</td>
                  <td className="px-2 py-1.5 text-right">{corto(f.estimulo)}</td>
                  <td className="px-2 py-1.5 text-right">{corto(f.cuotaDisminuida)}</td>
                  <td className="px-2 py-1.5 text-right">{corto(f.complementario)}</td>
                  <td className="px-2 py-1.5 text-right text-gray-500">{corto(f.cuotaIeps)}</td>
                </> : <>
                  <td className="px-2 py-1.5">{f.anio}</td>
                  <td className="px-2 py-1.5 text-right">{corto(f.cuota)}</td>
                  <td className="px-2 py-1.5">{f.desde}</td>
                </>}
                <td className="px-2 py-1.5 whitespace-nowrap">
                  <a href={f.urlFuente} target="_blank" rel="noreferrer" className="text-primary hover:underline inline-flex items-center gap-1">{tabla === 'CUOTA' ? 'Ver en el DOF' : f.numeroAcuerdo} <ExternalLink size={11} /></a>
                  <div className="text-[10px] text-gray-400">DOF {f.publicacion}{f.version > 1 ? ` · v${f.version}` : ''}</div>
                </td>
                <td className="px-2 py-1.5"><span className={`text-xs px-2 py-0.5 rounded-full ${ESTADO_C[f.estado]}`}>{f.estado}</span></td>
                <td className="px-2 py-1.5 whitespace-nowrap text-right space-x-2">
                  {tabla === 'ESTIMULO' && f.estado === 'PENDIENTE' && <button title="Simular: cómo queda y con qué choca" onClick={() => verPanel('simular', f)} className="text-gray-500 hover:text-primary"><Eye size={15} /></button>}
                  {(f.estado === 'PENDIENTE' || f.estado === 'APROBADO') && <button title="Corregir" onClick={() => setModal({ tipo: 'corregir', tabla, r: f })} className="text-gray-500 hover:text-primary"><Pencil size={15} /></button>}
                  {f.estado === 'PENDIENTE' && <button title="Rechazar" onClick={() => setModal({ tipo: 'rechazar', tabla, r: f })} className="text-gray-500 hover:text-rose-600"><X size={15} /></button>}
                  <button title="Bitácora" onClick={() => verPanel('historial', f)} className="text-gray-500 hover:text-primary"><History size={15} /></button>
                </td>
              </tr>
              {(f.avisos || []).length > 0 && (
                <tr className="bg-amber-50/40"><td colSpan={14} className="px-3 pb-2 pt-0 text-xs text-amber-800">
                  {f.avisos.map((a: string, i: number) => <div key={i} className="flex gap-1"><AlertTriangle size={11} className="mt-0.5 shrink-0" />{a}</div>)}
                </td></tr>
              )}
            </Fragment>))}
            {!q.isLoading && filas.length === 0 && <tr><td colSpan={14} className="px-3 py-4 text-center text-gray-400 italic">{estado === 'PENDIENTE' ? 'Nada por revisar.' : 'Nada publicado todavía.'}</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 text-sm">
        <span className="text-gray-600">Ejercicio</span>
        <input value={ejercicio} onChange={(e) => setEjercicio(e.target.value ? Number(e.target.value.replace(/\D/g, '').slice(0, 4)) : '')}
          placeholder="todos" className="border rounded px-2 py-1 w-24" />
        {estado === 'PENDIENTE' && <span className="text-xs text-gray-500 ml-2">Aprueba primero las cuotas anuales: el cotejo de los semanales se hace contra la cuota aprobada.</span>}
      </div>
      {tablaDe('CUOTA', cuo)}
      {tablaDe('ESTIMULO', est)}
      {modal && <ModalCambio {...modal} onCerrar={() => setModal(null)} onListo={() => { setModal(null); refrescar(); }} />}
      {panel && (
        <div className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center p-4" onClick={() => setPanel(null)}>
          <div className="bg-white rounded-lg shadow-xl max-w-3xl w-full max-h-[80vh] overflow-auto p-4 space-y-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center"><h3 className="font-semibold">{panel.tipo === 'historial' ? 'Bitácora' : 'Simulación'} — {panel.r.combustibleDof} {panel.r.numeroAcuerdo || panel.r.anio}</h3>
              <button onClick={() => setPanel(null)} className="ml-auto text-gray-400 hover:text-gray-700"><X size={18} /></button></div>
            {panel.tipo === 'historial' ? (
              <table className="w-full text-sm">
                <thead className="text-xs text-gray-500"><tr><th className="text-left">Cuándo</th><th className="text-left">Acción</th><th className="text-left">Campo</th><th className="text-left">Antes</th><th className="text-left">Después</th><th className="text-left">Por qué</th><th className="text-left">Quién</th></tr></thead>
                <tbody className="divide-y">{panel.data.map((h: any, i: number) => (
                  <tr key={i}><td className="py-1 pr-2 whitespace-nowrap">{h.cuando}</td><td className="pr-2">{h.accion}</td><td className="pr-2">{h.campo || ''}</td>
                    <td className="pr-2 tabular-nums">{h.antes || ''}</td><td className="pr-2 tabular-nums">{h.despues || ''}</td><td className="pr-2">{h.justificacion || ''}</td><td className="text-gray-500">{h.usuario || 'sistema'}</td></tr>
                ))}</tbody>
              </table>
            ) : (
              <div className="space-y-2 text-sm">
                <p>Así se vería en Indicadores: <b>{panel.data.registro.inicio} – {panel.data.registro.fin}</b>, {corto(panel.data.registro.porcentaje, 2)}%, ${corto(panel.data.registro.estimulo)} por litro.</p>
                {panel.data.choques.length ? (
                  <div className="text-rose-700">Choca con lo ya aprobado:
                    <ul className="list-disc ml-5">{panel.data.choques.map((c: any) => <li key={c.id}>Acuerdo {c.numeroAcuerdo}, {c.inicio} – {c.fin}</li>)}</ul>
                  </div>
                ) : <p className="text-emerald-700">No choca con ningún periodo aprobado.</p>}
                <p className={panel.data.sePuedeAprobar ? 'text-emerald-700' : 'text-amber-700'}>{panel.data.sePuedeAprobar ? 'Se puede aprobar.' : 'No se puede aprobar así.'}</p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function ModalCambio({ tipo, tabla, r, onCerrar, onListo }: { tipo: 'rechazar' | 'corregir'; tabla: Tabla; r: any; onCerrar: () => void; onListo: () => void }) {
  const campos = tabla === 'ESTIMULO' ? CAMPOS_E : CAMPOS_Q;
  const [v, setV] = useState<Record<string, string>>(Object.fromEntries(campos.map(([k, , src]) => [k, r[src] ?? ''])));
  const [just, setJust] = useState('');
  const [busy, setBusy] = useState(false);
  const enviar = async () => {
    if (!just.trim()) { avisar('Escribe la justificación: queda en la bitácora.'); return; }
    setBusy(true);
    try {
      if (tipo === 'rechazar') await api.adminEstimuloRechazar(tabla, r.id, just.trim());
      else {
        const cambios = Object.fromEntries(campos.filter(([k, , src]) => String(v[k]) !== String(r[src] ?? '')).map(([k]) => [k, String(v[k]).trim()]));
        if (!Object.keys(cambios).length) { avisar('No cambiaste ningún valor.'); setBusy(false); return; }
        if (r.estado === 'APROBADO' && !(await confirmar('Este registro ya está aprobado: se guardará como una versión nueva (la anterior queda sustituida, no se borra). ¿Seguir?'))) { setBusy(false); return; }
        await api.adminEstimuloCorregir(tabla, r.id, cambios, just.trim());
      }
      onListo();
    } catch (e) { avisar(err(e)); setBusy(false); }
  };
  return (
    <div className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg shadow-xl max-w-xl w-full p-4 space-y-3">
        <h3 className="font-semibold">{tipo === 'rechazar' ? 'Rechazar' : 'Corregir'} — {r.combustibleDof} {r.numeroAcuerdo || r.anio}</h3>
        {tipo === 'corregir' && (
          <div className="grid grid-cols-2 gap-2 text-xs text-gray-600">
            {campos.map(([k, label]) => (
              <label key={k} className="space-y-1 block">{label}
                {k.startsWith('fecha') || k === 'vigenteDesde'
                  ? <CampoFecha value={v[k]} onChange={(x) => setV({ ...v, [k]: x })} className="w-full" />
                  : <input value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} className="w-full border rounded px-2 py-1.5 text-sm text-right tabular-nums" />}
              </label>
            ))}
          </div>
        )}
        <label className="text-xs text-gray-600 space-y-1 block">Justificación (obligatoria)
          <textarea value={just} onChange={(e) => setJust(e.target.value)} rows={3} className="w-full border rounded px-2 py-1.5 text-sm" />
        </label>
        <div className="flex justify-end gap-2">
          <button onClick={onCerrar} className="px-3 py-1.5 text-sm border rounded">Cancelar</button>
          <button onClick={enviar} disabled={busy} className={`px-3 py-1.5 text-sm text-white rounded disabled:opacity-50 ${tipo === 'rechazar' ? 'bg-rose-600' : 'bg-primary'}`}>
            {tipo === 'rechazar' ? 'Rechazar' : 'Guardar corrección'}
          </button>
        </div>
      </div>
    </div>
  );
}

function Publicaciones() {
  const [tipo, setTipo] = useState('');
  const q = useQuery({ queryKey: ['admin-dof-pubs', tipo], queryFn: () => api.adminDofPublicaciones({ tipo: tipo || undefined }) });
  const filas: any[] = q.data?.data || [];
  return (
    <div className="bg-white rounded-lg border shadow-sm">
      <div className="flex items-center gap-2 px-3 py-2 border-b text-sm">
        <span className="text-gray-600">Tipo</span>
        <select value={tipo} onChange={(e) => setTipo(e.target.value)} className="border rounded px-2 py-1">
          <option value="">Todos</option><option value="ESTIMULO_SEMANAL">Acuerdo semanal</option><option value="CUOTAS_IEPS_ANUAL">Cuotas anuales</option>
          <option value="FRONTERA_NORTE">Frontera norte</option><option value="FRONTERA_SUR">Frontera sur</option><option value="OTRO">Otro</option>
        </select>
        <span className="text-xs text-gray-400 ml-auto">Los de frontera se guardan pero no se extraen en esta versión.</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-xs text-gray-500"><tr>
            <th className="px-2 py-1.5 text-left">Fecha DOF</th><th className="px-2 py-1.5 text-left">Título</th><th className="px-2 py-1.5 text-left">Tipo</th>
            <th className="px-2 py-1.5 text-left">Lectura</th><th className="px-2 py-1.5 text-right">Registros</th><th className="px-2 py-1.5 text-left">Huella</th></tr></thead>
          <tbody className="divide-y">
            {filas.map((p) => (
              <tr key={p.id} className="align-top">
                <td className="px-2 py-1.5 whitespace-nowrap">{p.fecha}<div className="text-[10px] text-gray-400">nota {p.codigo}</div></td>
                <td className="px-2 py-1.5 max-w-xl"><a href={p.urlDof} target="_blank" rel="noreferrer" title={p.titulo} className="text-primary hover:underline line-clamp-2">{p.titulo}</a>
                  {p.error && <div className="text-xs text-rose-700">{p.error}</div>}
                  {(p.avisos || []).map((a: string, i: number) => <div key={i} className="text-xs text-amber-700">{a}</div>)}
                </td>
                <td className="px-2 py-1.5 text-xs">{p.tipo}</td>
                <td className="px-2 py-1.5 text-xs">{p.estado}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{p.registros}</td>
                <td className="px-2 py-1.5 font-mono text-[10px] text-gray-400" title={p.sha256}>{String(p.sha256 || '').slice(0, 12)}</td>
              </tr>
            ))}
            {!q.isLoading && !filas.length && <tr><td colSpan={6} className="px-3 py-4 text-center text-gray-400 italic">Todavía no se ha leído ninguna publicación.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Corridas() {
  const q = useQuery({ queryKey: ['admin-dof-corridas'], queryFn: () => api.adminDofCorridas(), refetchInterval: 15000 });
  const filas: any[] = q.data?.data || [];
  const COLOR: Record<string, string> = { OK: 'text-emerald-700', SIN_NOVEDAD: 'text-gray-600', EN_CURSO: 'text-sky-700', PARCIAL: 'text-amber-700', ERROR_FUENTE: 'text-rose-700', ERROR_EXTRACCION: 'text-rose-700' };
  return (
    <div className="bg-white rounded-lg border shadow-sm overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-gray-50 text-xs text-gray-500"><tr>
          <th className="px-2 py-1.5 text-left">Inicio</th><th className="px-2 py-1.5 text-left">Origen</th><th className="px-2 py-1.5 text-left">Rango</th>
          <th className="px-2 py-1.5 text-left">Resultado</th><th className="px-2 py-1.5 text-right">Detectadas</th><th className="px-2 py-1.5 text-right">Nuevos</th>
          <th className="px-2 py-1.5 text-right">Repetidos</th><th className="px-2 py-1.5 text-left">Detalle</th></tr></thead>
        <tbody className="divide-y">
          {filas.map((c) => (
            <tr key={c.id} className="align-top">
              <td className="px-2 py-1.5 whitespace-nowrap">{c.iniciada}</td><td className="px-2 py-1.5">{c.origen}</td>
              <td className="px-2 py-1.5 whitespace-nowrap">{c.desde ? `${c.desde} – ${c.hasta}` : '—'}</td>
              <td className={`px-2 py-1.5 font-medium ${COLOR[c.resultado] || ''}`}>{c.resultado}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{c.detectadas}</td><td className="px-2 py-1.5 text-right tabular-nums">{c.nuevos}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{c.duplicados}</td><td className="px-2 py-1.5 text-xs text-gray-600 max-w-md">{c.detalle}</td>
            </tr>
          ))}
          {!q.isLoading && !filas.length && <tr><td colSpan={8} className="px-3 py-4 text-center text-gray-400 italic">Sin corridas todavía.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

function Configuracion() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin-dof-config'], queryFn: () => api.adminDofConfig() });
  const c = q.data?.data;
  const [hora, setHora] = useState<string | null>(null);
  const [dias, setDias] = useState<string | null>(null);
  const [desde, setDesde] = useState(''); const [hasta, setHasta] = useState('');
  const [anio, setAnio] = useState(String(new Date().getFullYear()));
  const [busy, setBusy] = useState('');
  if (!c) return <p className="text-sm text-gray-400">Cargando…</p>;

  const guardar = async (cambios: any) => {
    try { await api.adminDofGuardarConfig(cambios); setHora(null); setDias(null); qc.invalidateQueries({ queryKey: ['admin-dof-config'] }); }
    catch (e) { avisar(err(e)); }
  };
  const consultar = async () => {
    setBusy('ahora');
    try {
      const r = await api.adminDofEjecutar({ desde: desde || undefined, hasta: hasta || undefined });
      avisar(`Consulta terminada: ${r.data.resultado}. ${r.data.nuevos} registro(s) nuevo(s), ${r.data.duplicados} repetido(s).${r.data.detalle ? '\n\n' + r.data.detalle : ''}`);
      qc.invalidateQueries({ queryKey: ['admin-estimulos'] }); qc.invalidateQueries({ queryKey: ['admin-dof-corridas'] });
    } catch (e) { avisar(err(e)); } finally { setBusy(''); }
  };
  const historico = async () => {
    if (!(await confirmar(`¿Importar del DOF los acuerdos y las cuotas del ejercicio ${anio}?\n\nCorre en segundo plano (una consulta por segundo). Todo entra PENDIENTE; síguelo en la pestaña Corridas.`))) return;
    setBusy('hist');
    try { await api.adminDofImportarHistorico(Number(anio)); avisar('Importación iniciada. Revisa la pestaña Corridas.'); qc.invalidateQueries({ queryKey: ['admin-dof-corridas'] }); }
    catch (e) { avisar(err(e)); } finally { setBusy(''); }
  };

  return (
    <div className="grid md:grid-cols-2 gap-4">
      <div className="bg-white rounded-lg border shadow-sm p-4 space-y-3">
        <h2 className="font-semibold text-gray-800">Consulta diaria</h2>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={c.activo} onChange={(e) => guardar({ activo: e.target.checked })} /> Consultar el DOF todos los días
        </label>
        <div className="flex items-end gap-3 text-sm">
          <label className="text-xs text-gray-600 space-y-1 block">Hora (México, HH:MM)
            <input value={hora ?? c.hora} onChange={(e) => setHora(e.target.value)} className="border rounded px-2 py-1.5 w-24 block" />
          </label>
          <label className="text-xs text-gray-600 space-y-1 block">Días hacia atrás
            <input value={dias ?? String(c.diasAtras)} onChange={(e) => setDias(e.target.value.replace(/\D/g, ''))} className="border rounded px-2 py-1.5 w-20 block" />
          </label>
          <button disabled={hora === null && dias === null} onClick={() => guardar({ ...(hora !== null ? { hora } : {}), ...(dias !== null ? { diasAtras: Number(dias) } : {}) })}
            className="bg-primary text-white px-3 py-1.5 rounded disabled:opacity-40">Guardar</button>
        </div>
        <p className="text-xs text-gray-500">
          El servidor revisa cada 15 minutos si ya pasó la hora y aún no se consultó hoy. En Render, la variable
          ENABLE_DOF_ESTIMULOS_CRON=true enciende el reloj. Actualizado {c.actualizado || '—'}.
        </p>
      </div>
      <div className="bg-white rounded-lg border shadow-sm p-4 space-y-4">
        <div className="space-y-2">
          <h2 className="font-semibold text-gray-800">Consultar ahora</h2>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs text-gray-600 space-y-1 block w-36">Desde<CampoFecha value={desde} onChange={setDesde} className="w-full" /></label>
            <label className="text-xs text-gray-600 space-y-1 block w-36">Hasta<CampoFecha value={hasta} onChange={setHasta} className="w-full" /></label>
            <button onClick={consultar} disabled={!!busy} className="flex items-center gap-1 bg-primary text-white px-3 py-1.5 rounded text-sm disabled:opacity-50">
              <RefreshCw size={14} className={busy === 'ahora' ? 'animate-spin' : ''} /> {busy === 'ahora' ? 'Consultando…' : 'Consultar'}
            </button>
          </div>
          <p className="text-xs text-gray-500">Vacío = los últimos días configurados. Máximo 62 días por consulta.</p>
        </div>
        <div className="space-y-2 border-t pt-3">
          <h2 className="font-semibold text-gray-800">Importar histórico</h2>
          <div className="flex items-end gap-2">
            <label className="text-xs text-gray-600 space-y-1 block">Ejercicio
              <input value={anio} onChange={(e) => setAnio(e.target.value.replace(/\D/g, '').slice(0, 4))} className="border rounded px-2 py-1.5 w-24 block" />
            </label>
            <button onClick={historico} disabled={!!busy} className="flex items-center gap-1 border border-primary text-primary px-3 py-1.5 rounded text-sm disabled:opacity-50">
              <Download size={14} /> Importar
            </button>
          </div>
          <p className="text-xs text-gray-500">Busca en el DOF los acuerdos semanales del ejercicio y sus cuotas IEPS anuales. Lo ya leído no se repite.</p>
        </div>
      </div>
    </div>
  );
}
