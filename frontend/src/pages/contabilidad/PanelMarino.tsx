/**
 * DIÉSEL MARINO (LIF 2026/2027 art. 20-A fr. I, segundo párrafo; RMF 2026 y 2027, regla 9.1.2).
 *
 * El monto sale de la cédula del diésel: los renglones con destino «Vehículos
 * marinos» se calculan como la maquinaria (litros × cuota disminuida). Aquí está lo
 * que la regla pide de más:
 *  - el registro de embarcaciones con los datos del AVISO (a más tardar el 31 de
 *    marzo; las adquiridas en el año, dentro de 30 días);
 *  - las millas náuticas de cada mes y el INFORME TRIMESTRAL por embarcación.
 */
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Anchor, Download, FileSpreadsheet, Pencil, Plus, Trash2 } from 'lucide-react';
import api from '@/services/api';
import { avisar, confirmar } from '@/utils/avisos';
import { CampoFecha } from '@/components/CampoFecha';

const money = (n: any) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(n) || 0);
const litros = (n: any) => new Intl.NumberFormat('es-MX', { minimumFractionDigits: 3, maximumFractionDigits: 3 }).format(Number(n) || 0);
const n4 = (n: any) => (n === null || n === undefined ? '—' : new Intl.NumberFormat('es-MX', { maximumFractionDigits: 4 }).format(Number(n)));
const ddmm = (iso: string) => iso.split('-').reverse().join('/');
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const vacia = {
  id: null as string | null, nombre: '', matricula: '', esloraM: '', tonelaje: '', capacidadCombustibleL: '',
  consumoMnPorLitro: '', fechaAdquisicion: '', fechaBaja: '', notas: '',
};
const soloNumero = (v: string) => v.replace(/[^\d.]/g, '');

export function PanelMarino({ anio }: { anio: number }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['cedula-marino', anio], queryFn: () => api.getCedulaMarino(anio) });
  const [form, setForm] = useState<typeof vacia | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [bajando, setBajando] = useState('');
  const [millas, setMillas] = useState<Record<string, string>>({});
  const [abierta, setAbierta] = useState<string | null>(null);

  if (q.isLoading) return <p className="text-sm text-gray-500">Leyendo el diésel marino…</p>;
  if (q.error) {
    const st = (q.error as any)?.response?.status;
    /* 404 = el backend desplegado no tiene todavía la ruta (se subió el ZIP antes
     * que el servidor). Se dice así, no «Not Found». */
    if (st === 404) return (
      <p className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded p-3">
        El servidor todavía no tiene el módulo de diésel marino: falta desplegar el backend con esta versión.
        La pantalla ya está lista; en cuanto el servidor se actualice, aparece aquí.
      </p>);
    return <p className="text-sm text-rose-700">{(q.error as any)?.response?.data?.message || 'No se pudo calcular.'}</p>;
  }
  const d = q.data?.data;
  if (!d) return null;

  const refrescar = async () => {
    await q.refetch();
    qc.invalidateQueries({ queryKey: ['cedula-diesel', anio] });
  };
  async function guardar() {
    if (!form) return;
    setOcupado(true);
    try {
      if (form.id) await api.editarEmbarcacion(form.id, form);
      else await api.crearEmbarcacion(form);
      setForm(null); await refrescar();
    } catch (e: any) { avisar(e?.response?.data?.message || 'No se pudo guardar.'); }
    finally { setOcupado(false); }
  }
  async function archivar(e: any) {
    if (!(await confirmar(`¿Archivar la embarcación «${e.nombre}» (${e.matricula})? Su diésel queda sin embarcación y vuelve a «Revisar». Si la vendiste, mejor captura la fecha de baja.`))) return;
    try { await api.archivarEmbarcacion(e.id); await refrescar(); }
    catch (err: any) { avisar(err?.response?.data?.message || 'No se pudo archivar.'); }
  }
  async function guardarMillas(embarcacionId: string, mes: number, actual: string | null) {
    const k = `${embarcacionId}#${mes}`;
    const v = (millas[k] ?? actual ?? '').trim();
    if (v === (actual ?? '')) return;
    try { await api.guardarMillasEmbarcacion({ embarcacionId, anio, mes, millas: v || null }); await q.refetch(); }
    catch (e: any) { avisar(e?.response?.data?.message || 'No se pudieron guardar las millas.'); }
  }
  async function bajar(clave: string, fn: () => Promise<void>) {
    setBajando(clave);
    try { await fn(); }
    catch (e: any) { avisar(e?.response?.data?.message || 'No se pudo descargar.'); }
    finally { setBajando(''); }
  }

  return (
    <div className="space-y-3">
      <div className={`text-xs rounded px-3 py-2 border ${d.aplica.aplica ? 'bg-sky-50 border-sky-200 text-sky-900' : 'bg-rose-50 border-rose-200 text-rose-900'}`}>
        <b>Régimen {d.empresa.regimen || '—'}: {d.aplica.aplica ? 'puede aplicar el estímulo del diésel marino' : 'NO le toca'}.</b> {d.aplica.razon}{' '}
        LIF art. 20-A fr. I, segundo párrafo: diésel o biodiésel usado <b>exclusivamente</b> para abastecer embarcaciones propias o en
        posesión; mismo cálculo y mismo tope de ingresos que la maquinaria (60 millones). El monto sale de la sub-pestaña «Diésel»
        con el destino <b>Vehículos marinos</b>; aquí se arman el aviso y el informe trimestral de la regla 9.1.2.
      </div>

      <div className="flex flex-wrap items-center gap-3 bg-gray-50 border rounded-lg px-3 py-2 text-sm">
        <span>Litros cargados a embarcaciones: <b>{litros(d.total.litros)} L</b></span>
        <span>Acreditable {anio}: <b className="text-emerald-700">{money(d.total.monto)}</b></span>
        {d.sinEmbarcacion > 0 && <span className="text-amber-700">{d.sinEmbarcacion} renglón(es) sin embarcación (elígela en «Diésel»)</span>}
        <div className="ml-auto flex flex-wrap gap-2">
          <button onClick={() => setForm({ ...vacia })} className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-indigo-600 text-white text-sm">
            <Plus size={14} /> Agregar embarcación
          </button>
          <button onClick={() => bajar('aviso-x', () => api.descargarAvisoMarino(anio, 'excel'))} disabled={!!bajando}
            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg border border-emerald-300 text-emerald-700 text-sm hover:bg-emerald-50 disabled:opacity-40">
            <FileSpreadsheet size={14} /> {bajando === 'aviso-x' ? 'Generando…' : 'Excel del aviso'}
          </button>
          <button onClick={() => bajar('aviso-p', () => api.descargarAvisoMarino(anio, 'pdf'))} disabled={!!bajando}
            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg border border-rose-300 text-rose-700 text-sm hover:bg-rose-50 disabled:opacity-40">
            <Download size={14} /> {bajando === 'aviso-p' ? 'Generando…' : 'PDF del aviso'}
          </button>
        </div>
      </div>

      {d.embarcaciones.length === 0 ? (
        <p className="text-sm text-gray-500 border rounded-lg px-3 py-6 text-center">
          No hay embarcaciones para {anio}. Agrega cada una con los datos del aviso (nombre, matrícula, eslora y tonelaje,
          capacidad de combustible y consumo en millas náuticas por litro).
        </p>
      ) : (
        <div className="space-y-2">
          {d.embarcaciones.map((e: any) => {
            const abiertaEsta = abierta === e.id || d.embarcaciones.length === 1;
            return (
              <div key={e.id} className="border rounded-lg">
                <div className="flex flex-wrap items-center gap-2 px-3 py-2 bg-slate-50 cursor-pointer" onClick={() => setAbierta(abiertaEsta ? null : e.id)}>
                  <Anchor size={15} className="text-slate-600" />
                  <span className="font-semibold text-sm">{e.nombre}</span>
                  <span className="text-xs font-mono text-gray-600">{e.matricula}</span>
                  <span className="text-xs text-gray-500">
                    {e.esloraM ? `${n4(e.esloraM)} m` : 'sin eslora'} · {e.tonelaje ? `${n4(e.tonelaje)} t` : 'sin tonelaje'} ·{' '}
                    {e.capacidadCombustibleL ? `${n4(e.capacidadCombustibleL)} L` : 'sin capacidad'} ·{' '}
                    {e.consumoMnPorLitro ? `${n4(e.consumoMnPorLitro)} mn/L declarado` : 'sin consumo'}
                  </span>
                  {e.faltantes.length > 0
                    ? <span className="text-xs px-2 py-0.5 rounded bg-amber-100 text-amber-800">Al aviso le falta: {e.faltantes.join(', ')}</span>
                    : <span className="text-xs px-2 py-0.5 rounded bg-emerald-100 text-emerald-800">Aviso completo</span>}
                  <span className="text-xs text-gray-600">Aviso vence {ddmm(e.plazoAviso.fecha)}{e.plazoAviso.cotejar ? '*' : ''}</span>
                  <span className="ml-auto text-xs text-gray-700">{litros(e.litros)} L · {n4(e.millas)} mn · <b>{money(e.monto)}</b></span>
                  <button onClick={(ev) => { ev.stopPropagation(); setForm({
                    id: e.id, nombre: e.nombre, matricula: e.matricula, esloraM: e.esloraM || '', tonelaje: e.tonelaje || '',
                    capacidadCombustibleL: e.capacidadCombustibleL || '', consumoMnPorLitro: e.consumoMnPorLitro || '',
                    fechaAdquisicion: e.fechaAdquisicion || '', fechaBaja: e.fechaBaja || '', notas: e.notas || '' }); }}
                    title="Editar" className="p-1 text-indigo-700 hover:bg-indigo-50 rounded"><Pencil size={14} /></button>
                  <button onClick={(ev) => { ev.stopPropagation(); archivar(e); }} title="Archivar" className="p-1 text-rose-700 hover:bg-rose-50 rounded"><Trash2 size={14} /></button>
                </div>
                {abiertaEsta && (
                  <div className="overflow-x-auto">
                    <table className="min-w-full text-xs">
                      <thead className="bg-gray-100 text-gray-700">
                        <tr>{['Mes', 'Litros (a)', 'Millas náuticas (b)', 'Millas por litro', 'Comprobantes (c)', 'Acreditable'].map((h) =>
                          <th key={h} className="px-2 py-1.5 text-right first:text-left font-semibold">{h}</th>)}</tr>
                      </thead>
                      <tbody>
                        {e.meses.map((m: any) => {
                          const k = `${e.id}#${m.mes}`;
                          const finTrim = m.mes % 3 === 0;
                          const t = m.mes / 3;
                          return [
                            <tr key={k} className={`border-t ${m.comprobantes ? '' : 'text-gray-400'}`}>
                              <td className="px-2 py-1">{MESES[m.mes - 1]}</td>
                              <td className="px-2 py-1 text-right">{litros(m.litros)}</td>
                              <td className="px-2 py-1 text-right">
                                <input value={millas[k] ?? m.millas ?? ''} inputMode="decimal" placeholder={m.comprobantes ? 'captura' : ''}
                                  onChange={(ev) => setMillas({ ...millas, [k]: soloNumero(ev.target.value) })}
                                  onBlur={() => guardarMillas(e.id, m.mes, m.millas)}
                                  className={`input py-0.5 text-xs w-24 text-right ${m.comprobantes && m.millas === null ? 'border-amber-400' : ''}`} />
                              </td>
                              <td className="px-2 py-1 text-right" title={e.consumoMnPorLitro ? `Declarado en el aviso: ${n4(e.consumoMnPorLitro)}` : undefined}>{n4(m.millasPorLitro)}</td>
                              <td className="px-2 py-1 text-right">{m.comprobantes}</td>
                              <td className="px-2 py-1 text-right font-semibold">{money(m.monto)}</td>
                            </tr>,
                            finTrim ? (
                              <tr key={`${k}-t`} className="bg-indigo-50/60">
                                <td colSpan={6} className="px-2 py-1">
                                  <span className="font-semibold text-indigo-900">Informe del trimestre {t}</span>
                                  <span className="ml-3 inline-flex gap-2">
                                    <button onClick={() => bajar(`t${t}x`, () => api.descargarInformeMarino(anio, t, 'excel'))} disabled={!!bajando}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-emerald-300 text-emerald-700 hover:bg-emerald-50 disabled:opacity-40">
                                      <FileSpreadsheet size={12} /> {bajando === `t${t}x` ? '…' : 'Excel'}
                                    </button>
                                    <button onClick={() => bajar(`t${t}p`, () => api.descargarInformeMarino(anio, t, 'pdf'))} disabled={!!bajando}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-rose-300 text-rose-700 hover:bg-rose-50 disabled:opacity-40">
                                      <Download size={12} /> {bajando === `t${t}p` ? '…' : 'PDF'}
                                    </button>
                                  </span>
                                  <span className="ml-3 text-gray-500">(todas las embarcaciones)</span>
                                </td>
                              </tr>
                            ) : null,
                          ];
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
          {d.embarcaciones.some((e: any) => e.plazoAviso.cotejar) && (
            <p className="text-xs text-gray-500">* La RMF {anio} no está registrada en NEXO: plazo tomado de la última publicada; cotejar cuando salga.</p>
          )}
        </div>
      )}

      {d.avisos.length > 0 && (
        <ul className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded px-3 py-2 list-disc pl-6 space-y-0.5">
          {d.avisos.map((a: string, i: number) => <li key={i}>{a}</li>)}
        </ul>
      )}

      {form && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl p-5 space-y-3">
            <h3 className="font-bold text-gray-900">{form.id ? 'Editar embarcación' : 'Nueva embarcación'}</h3>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <label>a) Nombre <span className="text-rose-600">*</span>
                <input className="input w-full" value={form.nombre} maxLength={120} onChange={(e) => setForm({ ...form, nombre: e.target.value })} />
              </label>
              <label>b) Matrícula <span className="text-rose-600">*</span>
                <input className="input w-full font-mono" value={form.matricula} maxLength={40} onChange={(e) => setForm({ ...form, matricula: e.target.value.toUpperCase() })} />
              </label>
              <label>c) Eslora (metros)
                <input className="input w-full" value={form.esloraM} inputMode="decimal" onChange={(e) => setForm({ ...form, esloraM: soloNumero(e.target.value) })} />
              </label>
              <label>c) Tonelaje
                <input className="input w-full" value={form.tonelaje} inputMode="decimal" onChange={(e) => setForm({ ...form, tonelaje: soloNumero(e.target.value) })} />
              </label>
              <label>d) Capacidad de carga de combustible (litros)
                <input className="input w-full" value={form.capacidadCombustibleL} inputMode="decimal" onChange={(e) => setForm({ ...form, capacidadCombustibleL: soloNumero(e.target.value) })} />
              </label>
              <label>e) Consumo promedio (millas náuticas por litro)
                <input className="input w-full" value={form.consumoMnPorLitro} inputMode="decimal" onChange={(e) => setForm({ ...form, consumoMnPorLitro: soloNumero(e.target.value) })} />
              </label>
              <label>Fecha de adquisición
                <CampoFecha value={form.fechaAdquisicion} onChange={(x) => setForm({ ...form, fechaAdquisicion: x })} className="w-full" />
              </label>
              <label>Fecha de baja (venta, siniestro…)
                <CampoFecha value={form.fechaBaja} onChange={(x) => setForm({ ...form, fechaBaja: x })} className="w-full" />
              </label>
              <label className="col-span-2">Notas
                <input className="input w-full" value={form.notas} maxLength={300} onChange={(e) => setForm({ ...form, notas: e.target.value })} />
              </label>
            </div>
            <p className="text-xs text-gray-500">
              Regla 9.1.2-II (RMF 2026 y 2027). Si la adquiriste en el año, el aviso de esta embarcación vence 30 días después de la adquisición.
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
