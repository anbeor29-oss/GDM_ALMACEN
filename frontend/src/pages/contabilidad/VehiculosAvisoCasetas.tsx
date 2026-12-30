/**
 * Inventario de vehículos del AVISO DE MARZO de casetas (RMF 2026 y 2027, regla 9.1.8-I):
 *  a) denominación técnica y comercial, capacidad de carga o de pasajeros;
 *  b) modelo; c) número de control de inventario o, en su defecto, número de serie
 *  y placa; d) fecha de alta o de baja si cambió en el año.
 *
 * Los vehículos de Carta Porte que aún no se pasan al registro también se listan
 * (marcados), para que ninguno se quede fuera del aviso.
 */
import { useState } from 'react';
import { Download, FileSpreadsheet, Pencil, Plus, Trash2, Truck } from 'lucide-react';
import api from '@/services/api';
import { avisar, confirmar } from '@/utils/avisos';
import { CampoFecha } from '@/components/CampoFecha';

const ddmm = (iso: string) => iso.split('-').reverse().join('/');
const vacio = {
  id: null as string | null, cpVehiculoId: null as string | null, nombreTecnico: '', nombreComercial: '',
  capacidad: '', capacidadUnidad: 'TONELADAS', modelo: '', numInventario: '', numSerie: '', placa: '',
  fechaAlta: '', fechaBaja: '',
};

export function VehiculosAvisoCasetas({ anio, inventario: crudo, onCambio }: { anio: number; inventario: any[]; onCambio: () => void }) {
  /* Si el backend aún no trae esta versión, el inventario llega con la forma vieja
   * (sin `faltantes` ni `origen`): se normaliza en vez de tronar la pantalla. */
  const inventario = (Array.isArray(crudo) ? crudo : []).map((v: any) => ({
    ...v, faltantes: Array.isArray(v?.faltantes) ? v.faltantes : [],
    nombreTecnico: v?.nombreTecnico ?? v?.alias ?? '', origen: v?.origen ?? 'CARTA_PORTE',
  }));
  const servidorViejo = (Array.isArray(crudo) ? crudo : []).some((v: any) => !Array.isArray(v?.faltantes));
  const [form, setForm] = useState<typeof vacio | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [bajando, setBajando] = useState('');
  const incompletos = inventario.filter((v) => v.faltantes.length).length;
  const soloCp = inventario.filter((v) => v.origen === 'CARTA_PORTE').length;

  function abrir(v?: any) {
    if (!v) { setForm({ ...vacio }); return; }
    setForm({
      id: v.id, cpVehiculoId: v.cpVehiculoId, nombreTecnico: v.nombreTecnico || '', nombreComercial: v.nombreComercial || '',
      capacidad: v.capacidad || '', capacidadUnidad: v.capacidadUnidad || 'TONELADAS', modelo: v.modelo ? String(v.modelo) : '',
      numInventario: v.numInventario || '', numSerie: v.numSerie || '', placa: v.placa || '',
      fechaAlta: v.alta || '', fechaBaja: v.baja || '',
    });
  }
  async function guardar() {
    if (!form) return;
    setOcupado(true);
    try {
      const datos = { ...form, modelo: form.modelo || null, capacidad: form.capacidad || null };
      if (form.id) await api.editarVehiculoCasetas(form.id, datos);
      else await api.crearVehiculoCasetas(datos);
      setForm(null); onCambio();
    } catch (e: any) { avisar(e?.response?.data?.message || 'No se pudo guardar.'); }
    finally { setOcupado(false); }
  }
  async function archivar(v: any) {
    if (!(await confirmar(`¿Quitar «${v.nombreTecnico}${v.placa ? ` (${v.placa})` : ''}» del inventario del aviso? Si se dio de baja en el año, mejor captura la fecha de baja: el aviso la pide.`))) return;
    try { await api.archivarVehiculoCasetas(v.id); onCambio(); }
    catch (e: any) { avisar(e?.response?.data?.message || 'No se pudo quitar.'); }
  }
  async function importar() {
    setOcupado(true);
    try { const r = await api.importarVehiculosCartaPorte(); avisar(`Se pasaron ${r.data?.importados ?? 0} vehículo(s) de Carta Porte. Completa nombre comercial, capacidad y número de serie o inventario.`); onCambio(); }
    catch (e: any) { avisar(e?.response?.data?.message || 'No se pudo importar.'); }
    finally { setOcupado(false); }
  }
  async function bajar(formato: 'excel' | 'pdf') {
    setBajando(formato);
    try { await api.descargarAvisoCasetas(anio, formato); }
    catch (e: any) { avisar(e?.response?.data?.message || 'No se pudo descargar.'); }
    finally { setBajando(''); }
  }

  return (
    <div className="border rounded-lg">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 bg-slate-50 border-b">
        <Truck size={16} className="text-slate-600" />
        <span className="font-semibold text-sm text-gray-800">Vehículos del aviso de marzo {anio + 1}</span>
        <span className="text-xs text-gray-500">(inventario {anio}, regla 9.1.8-I)</span>
        {incompletos > 0
          ? <span className="text-xs px-2 py-0.5 rounded bg-amber-100 text-amber-800">{incompletos} con datos incompletos</span>
          : inventario.length > 0 && <span className="text-xs px-2 py-0.5 rounded bg-emerald-100 text-emerald-800">Completo</span>}
        <div className="ml-auto flex flex-wrap gap-2">
          {soloCp > 0 && (
            <button onClick={importar} disabled={ocupado}
              className="px-3 py-1 rounded-lg border border-indigo-300 text-indigo-700 text-sm hover:bg-indigo-50 disabled:opacity-50">
              Traer {soloCp} de Carta Porte
            </button>
          )}
          <button onClick={() => abrir()} className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-indigo-600 text-white text-sm">
            <Plus size={14} /> Agregar vehículo
          </button>
          <button onClick={() => bajar('excel')} disabled={!!bajando}
            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg border border-emerald-300 text-emerald-700 text-sm hover:bg-emerald-50 disabled:opacity-40">
            <FileSpreadsheet size={14} /> {bajando === 'excel' ? 'Generando…' : 'Excel del aviso'}
          </button>
          <button onClick={() => bajar('pdf')} disabled={!!bajando}
            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg border border-rose-300 text-rose-700 text-sm hover:bg-rose-50 disabled:opacity-40">
            <Download size={14} /> {bajando === 'pdf' ? 'Generando…' : 'PDF del aviso'}
          </button>
        </div>
      </div>

      {servidorViejo && (
        <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded px-2 py-1 mb-2">
          El servidor todavía no tiene la versión de este inventario (falta desplegar el backend): se muestran los
          vehículos de Carta Porte sin revisar lo que le falta a cada uno.
        </p>
      )}
      {inventario.length === 0 ? (
        <p className="text-sm text-gray-500 px-3 py-4 text-center">
          No hay vehículos para {anio}. Agrégalos aquí (o en Carta Porte → Vehículos y luego «Traer de Carta Porte»).
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-xs">
            <thead className="bg-gray-100 text-gray-700">
              <tr>{['Denominación técnica', 'Nombre comercial', 'Capacidad', 'Modelo', 'Inventario / serie', 'Placa', 'Alta / baja', 'Le falta', ''].map((h) =>
                <th key={h} className="px-2 py-1.5 text-left font-semibold">{h}</th>)}</tr>
            </thead>
            <tbody>
              {inventario.map((v, i) => (
                <tr key={v.id || v.cpVehiculoId || i} className={`border-t ${v.origen === 'CARTA_PORTE' ? 'bg-amber-50/50' : ''}`}>
                  <td className="px-2 py-1">{v.nombreTecnico}{v.origen === 'CARTA_PORTE' && <div className="text-amber-700">Sólo en Carta Porte ({v.alias})</div>}</td>
                  <td className="px-2 py-1">{v.nombreComercial || '—'}</td>
                  <td className="px-2 py-1 whitespace-nowrap">{v.capacidad ? `${Number(v.capacidad).toLocaleString('es-MX')} ${v.capacidadUnidad === 'PASAJEROS' ? 'pasajeros' : 't'}` : '—'}</td>
                  <td className="px-2 py-1">{v.modelo ?? '—'}</td>
                  <td className="px-2 py-1 font-mono">{v.numInventario || v.numSerie || '—'}</td>
                  <td className="px-2 py-1 font-mono">{v.placa || '—'}</td>
                  <td className="px-2 py-1 whitespace-nowrap">{v.movimiento || '—'}</td>
                  <td className={`px-2 py-1 ${v.faltantes.length ? 'text-rose-700' : 'text-emerald-700'}`}>{v.faltantes.join(', ') || 'Nada'}</td>
                  <td className="px-2 py-1 whitespace-nowrap text-right">
                    {v.origen === 'REGISTRO' ? (
                      <>
                        <button onClick={() => abrir(v)} title="Editar" className="p-1 text-indigo-700 hover:bg-indigo-50 rounded"><Pencil size={14} /></button>
                        <button onClick={() => archivar(v)} title="Quitar del inventario" className="p-1 text-rose-700 hover:bg-rose-50 rounded"><Trash2 size={14} /></button>
                      </>
                    ) : (
                      <button onClick={() => abrir({ ...v, id: null })} className="px-2 py-0.5 rounded border border-indigo-300 text-indigo-700 hover:bg-indigo-50">Completar</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {form && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl p-5 space-y-3">
            <h3 className="font-bold text-gray-900">{form.id ? 'Editar vehículo' : 'Vehículo del aviso de casetas'}</h3>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <label className="col-span-2">Denominación técnica <span className="text-rose-600">*</span>
                <input className="input w-full" value={form.nombreTecnico} maxLength={120} placeholder="Tractocamión de 3 ejes (T3S2)"
                  onChange={(e) => setForm({ ...form, nombreTecnico: e.target.value })} />
              </label>
              <label>Nombre comercial (marca y línea)
                <input className="input w-full" value={form.nombreComercial} maxLength={120} placeholder="Marca Línea"
                  onChange={(e) => setForm({ ...form, nombreComercial: e.target.value })} />
              </label>
              <label>Modelo (año)
                <input className="input w-full" value={form.modelo} inputMode="numeric" maxLength={4}
                  onChange={(e) => setForm({ ...form, modelo: e.target.value.replace(/\D/g, '') })} />
              </label>
              <label>Capacidad
                <div className="flex gap-2">
                  <input className="input w-full" value={form.capacidad} inputMode="decimal"
                    onChange={(e) => setForm({ ...form, capacidad: e.target.value.replace(/[^\d.]/g, '') })} />
                  <select className="input w-36" value={form.capacidadUnidad} onChange={(e) => setForm({ ...form, capacidadUnidad: e.target.value })}>
                    <option value="TONELADAS">toneladas</option>
                    <option value="PASAJEROS">pasajeros</option>
                  </select>
                </div>
              </label>
              <label>Núm. de control de inventario
                <input className="input w-full" value={form.numInventario} maxLength={40}
                  onChange={(e) => setForm({ ...form, numInventario: e.target.value })} />
              </label>
              <label>Núm. de serie (VIN)
                <input className="input w-full font-mono" value={form.numSerie} maxLength={40}
                  onChange={(e) => setForm({ ...form, numSerie: e.target.value.toUpperCase() })} />
              </label>
              <label>Placa
                <input className="input w-full font-mono" value={form.placa} maxLength={15}
                  onChange={(e) => setForm({ ...form, placa: e.target.value.toUpperCase() })} />
              </label>
              <label>Fecha de alta en el inventario
                <CampoFecha value={form.fechaAlta} onChange={(x) => setForm({ ...form, fechaAlta: x })} className="w-full" />
              </label>
              <label>Fecha de baja
                <CampoFecha value={form.fechaBaja} onChange={(x) => setForm({ ...form, fechaBaja: x })} className="w-full" />
              </label>
            </div>
            <p className="text-xs text-gray-500">
              La regla pide el número de control de inventario o, si no lo hay, el número de serie y la placa. Las fechas de alta y baja
              sólo se informan cuando cambian en el año{form.fechaAlta ? ` (alta ${ddmm(form.fechaAlta)})` : ''}.
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setForm(null)} className="px-4 py-1.5 rounded-lg border text-sm">Cancelar</button>
              <button onClick={guardar} disabled={ocupado} className="px-4 py-1.5 rounded-lg bg-indigo-600 text-white text-sm disabled:opacity-50">
                {ocupado ? 'Guardando…' : 'Guardar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
