/**
 * Carga masiva de mínimos y máximos por Excel: descargar la plantilla (llena con lo
 * actual), corregir, subir. Primero se ENSEÑA qué cambia y qué trae error; sólo se
 * aplica si no hay errores (todo o nada).
 */
import { useRef, useState } from 'react';
import { FileSpreadsheet, Upload, Loader2, CheckCircle2, AlertTriangle } from 'lucide-react';
import api from '@/services/api';

const cant = (n: any) => Number(n || 0).toLocaleString('es-MX', { maximumFractionDigits: 4 });
const msgErr = (e: any) => e?.response?.data?.message || e?.message || 'No se pudo.';

export function CargaMasivaMinMax({ onAplicado }: { onAplicado: () => void }) {
  const [archivo, setArchivo] = useState<File | null>(null);
  const [previa, setPrevia] = useState<any>(null);
  const [busy, setBusy] = useState<'' | 'plantilla' | 'revisar' | 'aplicar'>('');
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const input = useRef<HTMLInputElement>(null);

  const plantilla = async () => {
    setBusy('plantilla'); setErr('');
    try { await api.descargarPlantillaMinMax(); } catch (e) { setErr(msgErr(e)); }
    setBusy('');
  };
  const revisar = async (f: File) => {
    setArchivo(f); setPrevia(null); setErr(''); setOk(''); setBusy('revisar');
    try { setPrevia((await api.importarMinMax(f, false)).data); } catch (e) { setErr(msgErr(e)); }
    setBusy('');
    if (input.current) input.current.value = '';
  };
  const aplicar = async () => {
    if (!archivo) return;
    setBusy('aplicar'); setErr('');
    try {
      const r: any = (await api.importarMinMax(archivo, true)).data;
      setOk(`Se guardaron ${r.cambios} renglón(es).`); setPrevia(null); setArchivo(null); onAplicado();
    } catch (e) { setErr(msgErr(e)); }
    setBusy('');
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-slate-700">Carga masiva por Excel</span>
        <button onClick={plantilla} disabled={!!busy} className="flex items-center gap-1 border rounded-lg px-2.5 py-1.5 hover:bg-slate-50 disabled:opacity-50">
          {busy === 'plantilla' ? <Loader2 size={14} className="animate-spin" /> : <FileSpreadsheet size={14} className="text-emerald-700" />} Descargar plantilla
        </button>
        <button onClick={() => input.current?.click()} disabled={!!busy} className="flex items-center gap-1 border rounded-lg px-2.5 py-1.5 hover:bg-slate-50 disabled:opacity-50">
          {busy === 'revisar' ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />} Subir Excel
        </button>
        <input ref={input} type="file" accept=".xlsx" className="hidden" onChange={(e) => e.target.files?.[0] && revisar(e.target.files[0])} />
        <span className="text-xs text-slate-500">La plantilla trae cada producto en cada almacén con lo que tiene hoy: corrige Mínimo y Máximo y súbela.</span>
      </div>
      {err && <p className="flex gap-2 text-rose-700 bg-rose-50 border border-rose-200 rounded px-3 py-2"><AlertTriangle size={16} className="shrink-0" />{err}</p>}
      {ok && <p className="flex gap-2 text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-3 py-2"><CheckCircle2 size={16} className="shrink-0" />{ok}</p>}
      {previa && (
        <div className="border rounded-lg p-3 space-y-2 bg-slate-50">
          <p>
            <b>{archivo?.name}</b>: {previa.leidos} renglón(es) leídos · <b className="text-blue-700">{previa.cambios} cambian</b> ·
            {' '}{previa.sinCambio} igual · {previa.vacios} vacíos (se dejan como están) ·
            {' '}<b className={previa.totalErrores ? 'text-rose-700' : 'text-slate-600'}>{previa.totalErrores} con error</b>
          </p>
          {previa.totalErrores > 0 && (
            <div className="max-h-40 overflow-y-auto text-xs text-rose-800">
              {previa.errores.map((e: any, i: number) => <div key={i}>Fila {e.fila}: {e.motivo}</div>)}
              {previa.totalErrores > previa.errores.length && <div>…y {previa.totalErrores - previa.errores.length} más.</div>}
            </div>
          )}
          {previa.muestra?.length > 0 && (
            <div className="max-h-64 overflow-y-auto">
              <table className="w-full text-xs tabular-nums">
                <thead className="bg-white text-slate-600 sticky top-0">
                  <tr><th className="text-left px-2 py-1">Fila</th><th className="text-left px-2 py-1">Almacén</th><th className="text-left px-2 py-1">SKU</th>
                    <th className="text-left px-2 py-1">Producto</th><th className="text-right px-2 py-1">Mínimo</th><th className="text-right px-2 py-1">Máximo</th></tr>
                </thead>
                <tbody className="divide-y">
                  {previa.muestra.map((c: any) => (
                    <tr key={c.fila}>
                      <td className="px-2 py-1">{c.fila}</td><td className="px-2 py-1">{c.almacen}</td><td className="px-2 py-1">{c.sku}</td><td className="px-2 py-1">{c.producto}</td>
                      <td className="px-2 py-1 text-right">{cant(c.minAntes)} → <b>{cant(c.min)}</b></td>
                      <td className="px-2 py-1 text-right">{cant(c.maxAntes)} → <b>{cant(c.max)}</b></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {previa.cambios > previa.muestra.length && <p className="text-xs text-slate-500">Se enseñan los primeros {previa.muestra.length}.</p>}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button onClick={() => { setPrevia(null); setArchivo(null); }} className="border rounded-lg px-3 py-1.5">Cancelar</button>
            <button onClick={aplicar} disabled={!!busy || previa.totalErrores > 0 || previa.cambios === 0}
              title={previa.totalErrores ? 'Corrige los errores en el Excel y vuelve a subirlo' : ''}
              className="bg-blue-600 text-white rounded-lg px-3 py-1.5 disabled:opacity-50 flex items-center gap-1">
              {busy === 'aplicar' && <Loader2 size={14} className="animate-spin" />} Aplicar {previa.cambios} cambio(s)
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
