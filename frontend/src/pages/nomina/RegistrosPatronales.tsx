/**
 * Registros patronales de la empresa, cada uno con su clase y su prima de
 * riesgo de trabajo.
 *
 * Lo normal es uno: se captura y todos los trabajadores con patrón cotizan en
 * él, con su prima, sin que nadie lo elija. Si la empresa tiene otro (por
 * ejemplo, una planta con otra clase de riesgo), se agrega aquí y en el alta de
 * cada trabajador se elige en cuál cotiza.
 *
 * La prima es del REGISTRO (el IMSS la revisa por registro cada año, art. 74
 * LSS): por eso no hay una prima por trabajador que se pueda teclear distinta.
 */
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, Star, Pencil, Save, X, Info } from 'lucide-react';
import api from '@/services/api';
import { confirmar } from '@/utils/avisos';

const ROMANO: Record<string, string> = { '1': 'I', '2': 'II', '3': 'III', '4': 'IV', '5': 'V' };
const CAMPO = 'w-full border rounded-lg px-2 py-1.5 text-sm focus:ring-2 focus:ring-primary/30 focus:border-primary';
const VACIO = { registro: '', descripcion: '', clase_riesgo: '', prima_riesgo: '' };

export function RegistrosPatronales({ esAdmin, registros, primaMedia }: {
  esAdmin: boolean;
  registros: any[];
  primaMedia?: Record<string, number>;
}) {
  const qc = useQueryClient();
  const [nuevo, setNuevo] = useState<any | null>(null);
  const [editando, setEditando] = useState<{ id: string; datos: any } | null>(null);
  const [error, setError] = useState('');
  const [ocupado, setOcupado] = useState(false);

  const refrescar = () => {
    qc.invalidateQueries({ queryKey: ['nomina-parametros'] });
    qc.invalidateQueries({ queryKey: ['nomina-registros-patronales'] });
    qc.invalidateQueries({ queryKey: ['empleados'] });
  };

  const correr = async (fn: () => Promise<any>) => {
    setOcupado(true); setError('');
    try { await fn(); refrescar(); return true; }
    catch (e: any) { setError(e?.response?.data?.message || 'No se pudo guardar'); return false; }
    finally { setOcupado(false); }
  };

  const paraEnviar = (d: any) => ({
    registro: d.registro,
    descripcion: d.descripcion || null,
    clase_riesgo: d.clase_riesgo || null,
    prima_riesgo: d.prima_riesgo === '' || d.prima_riesgo === null ? null : Number(d.prima_riesgo),
  });

  const guardarNuevo = async () => {
    if (await correr(() => api.crearRegistroPatronal(paraEnviar(nuevo)))) setNuevo(null);
  };
  const guardarEdicion = async () => {
    if (!editando) return;
    if (await correr(() => api.actualizarRegistroPatronal(editando.id, paraEnviar(editando.datos)))) setEditando(null);
  };
  const hacerPrincipal = async (r: any) => {
    if (!(await confirmar(`¿Hacer principal el registro ${r.registro}? Es el que se usa cuando no se elige otro.`))) return;
    await correr(() => api.hacerPrincipalRegistroPatronal(r.id));
  };
  const cambiarActivo = async (r: any) => {
    if (r.activo && !(await confirmar(`¿Dar de baja el registro ${r.registro}? Ya no se podrá elegir en las altas.`))) return;
    await correr(() => api.actualizarRegistroPatronal(r.id, { activo: !r.activo }));
  };

  /* Captura de un registro (nuevo o en edición). La prima media de la clase se
   * OFRECE, no se pone sola: sólo aplica a quien se inscribe por primera vez. */
  /* Es una función y no un componente: declarado como componente dentro del
   * render, React lo montaría de nuevo en cada tecla y el campo perdería el foco. */
  const captura = (d: any, set: (v: any) => void) => (
    <div className="grid sm:grid-cols-4 gap-2 items-start">
      <div>
        <label className="block text-xs text-gray-600 mb-0.5">Registro (11)</label>
        <input className={`${CAMPO} font-mono uppercase`} maxLength={11} value={d.registro}
          placeholder="Y5512345108"
          onChange={(e) => set({ ...d, registro: e.target.value.toUpperCase() })} />
      </div>
      <div>
        <label className="block text-xs text-gray-600 mb-0.5">Descripción</label>
        <input className={CAMPO} maxLength={120} value={d.descripcion || ''} placeholder="Planta, oficinas…"
          onChange={(e) => set({ ...d, descripcion: e.target.value })} />
      </div>
      <div>
        <label className="block text-xs text-gray-600 mb-0.5">Clase de riesgo</label>
        <select className={CAMPO} value={d.clase_riesgo || ''}
          onChange={(e) => set({ ...d, clase_riesgo: e.target.value })}>
          <option value="">— sin capturar —</option>
          {Object.entries(ROMANO).map(([k, v]) => <option key={k} value={k}>Clase {v}</option>)}
        </select>
      </div>
      <div>
        <label className="block text-xs text-gray-600 mb-0.5">Prima de riesgo (%)</label>
        <input type="number" step="0.00001" min="0.5" max="15" className={CAMPO}
          value={d.prima_riesgo ?? ''} placeholder="0.54355"
          onChange={(e) => set({ ...d, prima_riesgo: e.target.value })} />
        {d.clase_riesgo && primaMedia?.[d.clase_riesgo] !== undefined && (
          <button type="button" className="text-[11px] text-primary hover:underline mt-0.5"
            onClick={() => set({ ...d, prima_riesgo: primaMedia[d.clase_riesgo] })}>
            Usar la prima media de la clase {ROMANO[d.clase_riesgo]} ({primaMedia[d.clase_riesgo]})
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium text-gray-700">Registros patronales ante el IMSS</p>
        {esAdmin && !nuevo && (
          <button type="button" className="flex items-center gap-1 text-sm text-primary hover:underline"
            onClick={() => { setNuevo({ ...VACIO }); setEditando(null); }}>
            <Plus size={14} /> {registros.length === 0 ? 'Capturar el registro' : 'Agregar otro registro'}
          </button>
        )}
      </div>

      {error && <div className="bg-rose-50 border border-rose-200 text-rose-700 px-3 py-2 rounded-lg text-sm">{error}</div>}

      {registros.length === 0 && !nuevo && (
        <p className="text-sm text-amber-700">
          Todavía no hay registro patronal. Sin él se puede calcular la nómina, pero no timbrarla.
        </p>
      )}

      {registros.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-gray-500 border-b">
                <th className="py-1.5 pr-2">Registro</th>
                <th className="py-1.5 pr-2">Descripción</th>
                <th className="py-1.5 pr-2">Clase</th>
                <th className="py-1.5 pr-2 text-right">Prima %</th>
                <th className="py-1.5 pr-2 text-right">Trabajadores</th>
                <th className="py-1.5" />
              </tr>
            </thead>
            <tbody>
              {registros.map((r) => editando?.id === r.id ? (
                <tr key={r.id} className="border-b bg-blue-50/40">
                  <td colSpan={6} className="py-2">
                    {captura(editando!.datos, (v) => setEditando({ id: r.id, datos: v }))}
                    <div className="flex gap-2 mt-2">
                      <button type="button" disabled={ocupado} onClick={guardarEdicion}
                        className="flex items-center gap-1 bg-primary text-white px-3 py-1.5 rounded-lg text-sm disabled:opacity-50">
                        <Save size={14} /> Guardar
                      </button>
                      <button type="button" onClick={() => setEditando(null)}
                        className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm border">
                        <X size={14} /> Cancelar
                      </button>
                    </div>
                  </td>
                </tr>
              ) : (
                <tr key={r.id} className={`border-b ${r.activo ? '' : 'text-gray-400'}`}>
                  <td className="py-1.5 pr-2 font-mono">
                    {r.registro}
                    {r.es_principal && (
                      <span className="ml-1.5 inline-flex items-center gap-0.5 text-[11px] text-amber-700 font-sans">
                        <Star size={11} className="fill-amber-400 text-amber-500" /> principal
                      </span>
                    )}
                    {!r.activo && <span className="ml-1.5 text-[11px] font-sans">(de baja)</span>}
                  </td>
                  <td className="py-1.5 pr-2">{r.descripcion || '—'}</td>
                  <td className="py-1.5 pr-2">{r.clase_riesgo ? ROMANO[r.clase_riesgo] : <span className="text-amber-700">falta</span>}</td>
                  <td className="py-1.5 pr-2 text-right font-mono">
                    {r.prima_riesgo ?? <span className="text-amber-700 font-sans">falta</span>}
                  </td>
                  <td className="py-1.5 pr-2 text-right">{r.trabajadores}</td>
                  <td className="py-1.5 text-right whitespace-nowrap">
                    {esAdmin && (
                      <span className="inline-flex gap-2 text-xs">
                        <button type="button" className="text-primary hover:underline inline-flex items-center gap-0.5"
                          onClick={() => { setEditando({ id: r.id, datos: { ...r, prima_riesgo: r.prima_riesgo ?? '' } }); setNuevo(null); }}>
                          <Pencil size={12} /> Editar
                        </button>
                        {!r.es_principal && r.activo && (
                          <button type="button" className="text-primary hover:underline" onClick={() => hacerPrincipal(r)}>
                            Hacer principal
                          </button>
                        )}
                        {!r.es_principal && (
                          <button type="button" className="text-gray-600 hover:underline" onClick={() => cambiarActivo(r)}>
                            {r.activo ? 'Dar de baja' : 'Reactivar'}
                          </button>
                        )}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {nuevo && (
        <div className="border rounded-lg p-3 bg-slate-50">
          {captura(nuevo, setNuevo)}
          <div className="flex gap-2 mt-2">
            <button type="button" disabled={ocupado} onClick={guardarNuevo}
              className="flex items-center gap-1 bg-primary text-white px-3 py-1.5 rounded-lg text-sm disabled:opacity-50">
              <Save size={14} /> Guardar registro
            </button>
            <button type="button" onClick={() => setNuevo(null)}
              className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm border">
              <X size={14} /> Cancelar
            </button>
          </div>
        </div>
      )}

      <p className="text-xs text-gray-500 flex items-start gap-1.5">
        <Info size={14} className="mt-0.5 shrink-0" />
        <span>
          Con <strong>un solo registro</strong>, todos los trabajadores cotizan en él y toman su prima:
          no hay nada que elegir. Con <strong>varios</strong>, en el alta de cada trabajador se elige en
          cuál cotiza (si no se elige, va al principal). La prima se captura como porcentaje
          (0.54355, no 0.0054355) y se revisa cada febrero. La prima media de la clase (art. 73 LSS)
          sólo vale para la empresa que se inscribe por primera vez o cambia de actividad.
        </span>
      </p>
    </div>
  );
}
