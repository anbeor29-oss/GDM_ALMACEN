/**
 * Plantilla de cuentas de Producción (2027-01-01h): la configuración que «se queda
 * para todos». Viaja por NOMBRE y agrupador, nunca por número: aquí se ve qué haría
 * NEXO en ESTA empresa, renglón por renglón, y nada se crea hasta «Aplicar».
 * El súper admin la guarda desde la empresa donde quedó bien (la demo).
 */
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { X, Wand2, Save } from 'lucide-react';
import api from '@/services/api';
import { useAuthStore } from '@/store/auth';
import { SelectorCuentaId } from '@/components/SelectorCuenta';
import { useMascara } from '@/utils/cuenta';
import { avisar, confirmar } from '@/utils/avisos';

const ddmm = (iso?: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
const msgErr = (e: any) => e?.response?.data?.message || e?.message || 'No se pudo.';
const ESTADO: Record<string, { txt: string; cls: string }> = {
  ASIGNADA: { txt: 'ya tiene cuenta', cls: 'bg-emerald-50 text-emerald-700' },
  EXISTE: { txt: 'usar la que ya existe', cls: 'bg-sky-50 text-sky-700' },
  CREAR: { txt: 'crear subcuenta', cls: 'bg-amber-50 text-amber-800' },
  ELEGIR: { txt: 'elige tú', cls: 'bg-rose-50 text-rose-700' },
};

export function BarraPlantillaProduccion({ faltan }: { faltan: number }) {
  const rol = useAuthStore((s: any) => s.user?.role);
  const q = useQuery({ queryKey: ['plantilla-cuentas', 'PRODUCCION'], queryFn: () => api.getPlantillaCuentas('PRODUCCION'), retry: false });
  const pl: any = q.data?.data;
  const [abrir, setAbrir] = useState(false);
  const qc = useQueryClient();
  const guardar = async () => {
    if (!(await confirmar('¿Guardar estas 11 cuentas como la plantilla de Producción para TODAS las empresas? Reemplaza la que hubiera. Viaja por nombre y agrupador, no por número.'))) return;
    try {
      const r: any = (await api.guardarPlantillaCuentas('PRODUCCION')).data;
      avisar(`Plantilla guardada: ${r.renglones} cuenta(s).${r.faltan?.length ? ` No lleva: ${r.faltan.join(', ')}.` : ''}`);
      qc.invalidateQueries({ queryKey: ['plantilla-cuentas'] });
    } catch (e) { avisar(msgErr(e)); }
  };
  if (!pl && rol !== 'SUPER_ADMIN') return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm bg-indigo-50 border border-indigo-200 rounded p-3">
      {pl ? (
        <span className="text-indigo-900">Hay una <b>plantilla de Producción</b> guardada el {ddmm(pl.guardada)}{pl.por ? ` por ${pl.por}` : ''}: propone las {pl.renglones.length} cuentas con el catálogo de esta empresa.</span>
      ) : (
        <span className="text-indigo-900">No hay plantilla de Producción guardada.</span>
      )}
      {pl && faltan > 0 && (
        <button onClick={() => setAbrir(true)} className="flex items-center gap-1 bg-indigo-600 text-white rounded px-3 py-1.5"><Wand2 size={14} /> Aplicar plantilla</button>
      )}
      {rol === 'SUPER_ADMIN' && faltan === 0 && (
        <button onClick={guardar} className="flex items-center gap-1 border border-indigo-400 text-indigo-800 rounded px-3 py-1.5 hover:bg-indigo-100"
          title="Lo que tiene esta empresa en las 11 cuentas pasa a ser la plantilla de todas">
          <Save size={14} /> Guardar como plantilla para todas las empresas
        </button>
      )}
      {abrir && <ModalAplicar onClose={() => setAbrir(false)} />}
    </div>
  );
}

function ModalAplicar({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const mascara = useMascara();
  const q = useQuery({ queryKey: ['plantilla-propuesta', 'PRODUCCION'], queryFn: () => api.getPropuestaPlantilla('PRODUCCION') });
  const ctasQ = useQuery({ queryKey: ['ctas-mov'], queryFn: () => api.getCuentasContables() });
  const todas: any[] = ctasQ.data?.data?.cuentas || [];
  const deMov = todas.filter((c: any) => c.permite_movimientos);
  const [filas, setFilas] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const rs: any[] = q.data?.data?.renglones || [];
    setFilas(rs.map((r) => ({
      ...r, aplicar: r.estado !== 'ASIGNADA',
      accion: r.estado === 'CREAR' ? 'CREAR' : 'USAR',
      accountId: r.estado === 'EXISTE' ? r.cuenta?.id : null,
      parentId: r.padre?.id || null, nombreNuevo: r.nombre, agrupadorNuevo: r.agrupador || '',
    })));
  }, [q.data]);
  const set = (i: number, k: string, v: any) => setFilas((xs) => xs.map((x, j) => (j === i ? { ...x, [k]: v } : x)));

  const aplicar = async () => {
    const dec = filas.filter((f) => f.aplicar && f.estado !== 'ASIGNADA').map((f) => f.accion === 'CREAR'
      ? { rol: f.rol, accion: 'CREAR', parentId: f.parentId, nombre: f.nombreNuevo, codigoAgrupador: f.agrupadorNuevo || null }
      : { rol: f.rol, accion: 'USAR', accountId: f.accountId });
    if (!dec.length) return avisar('No marcaste ningún renglón.');
    const incompletos = dec.filter((d: any) => (d.accion === 'USAR' && !d.accountId) || (d.accion === 'CREAR' && (!d.parentId || !d.nombre)));
    if (incompletos.length) return avisar(`Faltan datos en ${incompletos.length} renglón(es): elige la cuenta o de qué cuenta cuelga.`);
    setBusy(true);
    try {
      const r: any = (await api.aplicarPlantillaCuentas('PRODUCCION', dec)).data;
      avisar(`Listo: ${r.aplicados} cuenta(s) asignadas.${r.errores.length ? `\n\nNo se pudo:\n${r.errores.map((e: any) => `· ${e.rol}: ${e.error}`).join('\n')}` : ''}`);
      qc.invalidateQueries({ queryKey: ['cuentas-prod'] });
      qc.invalidateQueries({ queryKey: ['ctas-mov'] });
      onClose();
    } catch (e) { avisar(msgErr(e)); }
    setBusy(false);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-start justify-center overflow-y-auto p-4" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-5xl mt-8" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3 border-b">
          <h3 className="font-semibold text-slate-800">Aplicar la plantilla de Producción</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700"><X size={18} /></button>
        </div>
        <div className="p-5 space-y-3 text-sm">
          <p className="text-xs text-gray-600">NEXO propone con TU catálogo: si ya tienes una cuenta con ese nombre la usa; si no, crea la subcuenta bajo la
            cuenta equivalente, con el número que toque en tu máscara. Revisa cada renglón —sobre todo el agrupador SAT— antes de aplicar.</p>
          {q.isLoading && <p className="text-gray-500">Cargando…</p>}
          {q.error && <p className="text-rose-700">{msgErr(q.error)}</p>}
          <div className="divide-y border rounded">
            {filas.map((f, i) => (
              <div key={f.rol} className="p-2.5 flex flex-wrap items-center gap-2">
                <input type="checkbox" checked={f.aplicar} disabled={f.estado === 'ASIGNADA'} onChange={(e) => set(i, 'aplicar', e.target.checked)} />
                <div className="w-56">
                  <div className="text-gray-800">{f.papel}</div>
                  <span className={`text-[11px] px-1.5 rounded ${ESTADO[f.estado]?.cls}`}>{ESTADO[f.estado]?.txt}</span>
                </div>
                {f.estado === 'ASIGNADA' ? (
                  <span className="text-xs text-gray-600">{f.cuenta?.codigo} {f.cuenta?.nombre}</span>
                ) : (
                  <>
                    <select value={f.accion} onChange={(e) => set(i, 'accion', e.target.value)} className="border rounded px-1.5 py-1 text-xs">
                      <option value="USAR">Usar una cuenta</option><option value="CREAR">Crear subcuenta</option>
                    </select>
                    {f.accion === 'USAR' ? (
                      <div className="w-80"><SelectorCuentaId cuentas={deMov} value={f.accountId} mascara={mascara} permitirCrear={false}
                        placeholder="— Elegir cuenta —" onChange={(id) => set(i, 'accountId', id)} /></div>
                    ) : (
                      <>
                        <input value={f.nombreNuevo} onChange={(e) => set(i, 'nombreNuevo', e.target.value)} className="border rounded px-2 py-1 text-xs w-56" />
                        <span className="text-xs text-gray-500">bajo</span>
                        <div className="w-64"><SelectorCuentaId cuentas={todas} value={f.parentId} mascara={mascara} permitirCrear={false}
                          placeholder="— Cuenta padre —" onChange={(id) => set(i, 'parentId', id)} /></div>
                        <input value={f.agrupadorNuevo} onChange={(e) => set(i, 'agrupadorNuevo', e.target.value.trim())} placeholder="agrupador SAT"
                          title="El de la plantilla; confírmalo o cámbialo. Vacío = sin agrupador." className="border rounded px-2 py-1 text-xs w-24" />
                      </>
                    )}
                  </>
                )}
              </div>
            ))}
          </div>
          <div className="flex justify-end gap-2">
            <button onClick={onClose} className="border rounded px-3 py-1.5">Cancelar</button>
            <button onClick={aplicar} disabled={busy || !filas.length} className="bg-indigo-600 text-white rounded px-3 py-1.5 disabled:opacity-50">Aplicar lo marcado</button>
          </div>
        </div>
      </div>
    </div>
  );
}
