/**
 * Cédula del ACREDITAMIENTO DEL IEPS DEL DIÉSEL (LIF 2026/2027, art. 20-A fr. I y IV).
 *
 * Todo sale de la bóveda de XML: cada concepto con ClaveProdServ de diésel es un
 * renglón. La empresa sólo decide a qué se destinó (transporte, maquinaria o no
 * aplica) y en qué unidad; la cuota es la cuota disminuida del acuerdo semanal
 * APROBADO en Super Admin. Mes 0 = el ejercicio completo.
 */
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileSpreadsheet } from 'lucide-react';
import api from '@/services/api';
import { avisar } from '@/utils/avisos';

const money = (n: any) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(n) || 0);
const litros = (n: any) => new Intl.NumberFormat('es-MX', { minimumFractionDigits: 3, maximumFractionDigits: 3 }).format(Number(n) || 0);
const ddmm = (iso: string) => iso.split('-').reverse().join('/');
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const DESTINOS: Array<[string, string]> = [['TRANSPORTE', 'Transporte (fr. IV)'], ['MAQUINARIA', 'Maquinaria (fr. I)'], ['AGROPECUARIO', 'Agropecuario (fr. II-2)'], ['MARINO', 'Vehículos marinos (fr. I)'], ['NO_APLICA', 'No aplica']];
const ESTADO: Record<string, { t: string; c: string }> = {
  PROCEDE: { t: 'Procede', c: 'bg-emerald-100 text-emerald-800' },
  REVISAR: { t: 'Revisar', c: 'bg-amber-100 text-amber-800' },
  NO_PROCEDE: { t: 'No procede', c: 'bg-rose-100 text-rose-800' },
  EXCLUIDO: { t: 'No aplica', c: 'bg-gray-100 text-gray-600' },
};
const llave = (r: any) => `${r.uuid}#${r.concepto}`;

export function PanelDiesel({ anio, mesVigente }: { anio: number; mesVigente: number }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['cedula-diesel', anio], queryFn: () => api.getCedulaDiesel(anio) });
  const [mes, setMes] = useState(mesVigente);
  useEffect(() => { setMes(mesVigente); }, [mesVigente]);
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [destinoBloque, setDestinoBloque] = useState('TRANSPORTE');
  const [guardando, setGuardando] = useState(false);
  const [bajando, setBajando] = useState('');
  const [unidades, setUnidades] = useState<Record<string, string>>({});
  useEffect(() => { setMarcados(new Set()); }, [mes, anio]);

  if (q.isLoading) return <p className="text-sm text-gray-500">Leyendo los XML de diésel…</p>;
  if (q.error) return <p className="text-sm text-rose-700">{(q.error as any)?.response?.data?.message || 'No se pudo calcular.'}</p>;
  const d = q.data?.data;
  if (!d) return null;

  const filas: any[] = d.renglones.filter((r: any) => !mes || r.mes === mes);
  const todos = filas.length > 0 && filas.every((r) => marcados.has(llave(r)));
  const algunos = filas.some((r) => marcados.has(llave(r)));
  const resumen = mes ? d.meses[mes - 1] : null;

  // Casetas y agropecuario leen el mismo perfil y las mismas asignaciones.
  const otras = () => {
    qc.invalidateQueries({ queryKey: ['cedula-casetas', anio] });
    qc.invalidateQueries({ queryKey: ['cedula-agro', anio] });
    qc.invalidateQueries({ queryKey: ['cedula-marino', anio] });
  };
  async function guardar(lista: Array<{ uuid: string; concepto: number; destino: string; unidad?: string | null; embarcacionId?: string | null }>) {
    setGuardando(true);
    try { await api.asignarDiesel(lista); await q.refetch(); otras(); setMarcados(new Set()); }
    catch (e: any) { avisar(e?.response?.data?.message || 'No se pudo guardar.'); }
    finally { setGuardando(false); }
  }
  async function perfil(cambio: { destinoOmision?: string; parteRelacionada?: boolean }) {
    try { await api.setPerfilDiesel(cambio); await q.refetch(); otras(); }
    catch (e: any) { avisar(e?.response?.data?.message || 'No se pudo guardar.'); }
  }
  async function bajar(formato: 'excel' | 'pdf') {
    setBajando(formato);
    try { await api.descargarDiesel(anio, formato, mes || undefined); }
    catch (e: any) { avisar(e?.response?.data?.message || 'No se pudo descargar.'); }
    finally { setBajando(''); }
  }

  return (
    <div className="space-y-3">
      <div className={`text-xs rounded px-3 py-2 border ${d.aplica.aplica ? 'bg-sky-50 border-sky-200 text-sky-900' : 'bg-rose-50 border-rose-200 text-rose-900'}`}>
        <b>Régimen {d.empresa.regimen || '—'}: {d.aplica.aplica ? 'puede aplicar el estímulo' : 'NO puede aplicar el estímulo'}.</b> {d.aplica.razon}
        {' '}Fuente: {d.parametros?.fuente || 'sin parámetros verificados para este ejercicio'}. Se detecta desde los XML recibidos
        con clave de diésel (15101505, 15101513), biodiésel (15101801) o combustible marítimo (15101509, sólo si la descripción dice diésel). Monto = litros × <b>cuota disminuida</b> del acuerdo semanal
        aprobado que cubre la fecha del CFDI. En transporte sólo procede lo pagado con monedero, tarjeta, cheque nominativo o transferencia.
      </div>

      <div className="flex flex-wrap items-center gap-3 bg-gray-50 border rounded-lg px-3 py-2 text-sm">
        <label className="flex items-center gap-1.5">Destino por omisión
          <select value={d.perfil.destinoOmision} onChange={(e) => perfil({ destinoOmision: e.target.value })} className="input py-1 text-sm w-48">
            {DESTINOS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1.5" title="LIF art. 20-A fr. I y IV: no aplica si presta sus servicios preponderantemente a una parte relacionada (art. 179 LISR)">
          <input type="checkbox" checked={d.perfil.parteRelacionada} onChange={(e) => perfil({ parteRelacionada: e.target.checked })} />
          Presta servicios preponderantemente a una parte relacionada
        </label>
        <span className="ml-auto text-gray-600">Acreditable {anio}: <b className="text-emerald-700">{money(d.total.monto)}</b> · {litros(d.total.litros)} L</span>
      </div>

      <div className="overflow-x-auto border rounded-lg">
        <table className="min-w-full text-xs">
          <thead className="bg-slate-800 text-white">
            <tr>{['Mes', 'Litros que proceden', 'Acreditable', 'Acumulado', 'Proceden', 'Revisar', 'No proceden', 'No aplica'].map((h) =>
              <th key={h} className="px-2 py-1.5 text-right first:text-left font-semibold">{h}</th>)}</tr>
          </thead>
          <tbody>
            {d.meses.map((m: any) => (
              <tr key={m.mes} onClick={() => setMes(m.mes)}
                className={`cursor-pointer border-t ${mes === m.mes ? 'bg-indigo-50 font-semibold' : 'hover:bg-gray-50'} ${m.renglones ? '' : 'text-gray-400'}`}>
                <td className="px-2 py-1">{MESES[m.mes - 1]}</td>
                <td className="px-2 py-1 text-right">{litros(m.litros)}</td>
                <td className="px-2 py-1 text-right">{money(m.monto)}</td>
                <td className="px-2 py-1 text-right">{money(m.acumulado)}</td>
                <td className="px-2 py-1 text-right">{m.procede}</td>
                <td className={`px-2 py-1 text-right ${m.revisar ? 'text-amber-700' : ''}`}>{m.revisar}</td>
                <td className={`px-2 py-1 text-right ${m.noProcede ? 'text-rose-700' : ''}`}>{m.noProcede}</td>
                <td className="px-2 py-1 text-right">{m.excluidos}</td>
              </tr>
            ))}
            <tr onClick={() => setMes(0)} className={`cursor-pointer border-t-2 font-bold ${mes === 0 ? 'bg-indigo-50' : 'bg-slate-50'}`}>
              <td className="px-2 py-1">TOTAL {anio}</td>
              <td className="px-2 py-1 text-right">{litros(d.total.litros)}</td>
              <td className="px-2 py-1 text-right">{money(d.total.monto)}</td>
              <td className="px-2 py-1" />
              <td className="px-2 py-1 text-right">{d.total.procede}</td>
              <td className="px-2 py-1 text-right">{d.total.revisar}</td>
              <td className="px-2 py-1 text-right">{d.total.noProcede}</td>
              <td className="px-2 py-1 text-right">{d.total.excluidos}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <select value={mes} onChange={(e) => setMes(Number(e.target.value))} className="input py-1 text-sm w-44">
          <option value={0}>Todo el ejercicio</option>
          {MESES.map((n, i) => <option key={i} value={i + 1}>{n}</option>)}
        </select>
        <span className="text-sm text-gray-600">
          {mes ? <>Cédula de <b>{MESES[mes - 1]}</b>: {money(resumen?.monto)} · acumulado {money(resumen?.acumulado)}</> : <>Cédula <b>anual</b></>}
        </span>
        {algunos && (
          <span className="flex items-center gap-1.5 ml-2">
            <select value={destinoBloque} onChange={(e) => setDestinoBloque(e.target.value)} className="input py-1 text-sm w-44">
              {DESTINOS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
            </select>
            <button disabled={guardando}
              onClick={() => guardar(filas.filter((r) => marcados.has(llave(r))).map((r) => ({ uuid: r.uuid, concepto: r.concepto, destino: destinoBloque, unidad: r.unidad || null, embarcacionId: r.embarcacionId || null })))}
              className="px-3 py-1 rounded-lg bg-indigo-600 text-white text-sm disabled:opacity-50">
              Aplicar a lo marcado ({filas.filter((r) => marcados.has(llave(r))).length})
            </button>
          </span>
        )}
        <div className="flex items-center gap-2 ml-auto">
          <button onClick={() => bajar('excel')} disabled={!!bajando}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-300 text-sm text-emerald-700 hover:bg-emerald-50 disabled:opacity-40">
            <FileSpreadsheet size={15} /> {bajando === 'excel' ? 'Generando…' : `Excel ${mes ? 'mensual' : 'anual'}`}
          </button>
          <button onClick={() => bajar('pdf')} disabled={!!bajando}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-300 text-sm text-rose-700 hover:bg-rose-50 disabled:opacity-40">
            <Download size={15} /> {bajando === 'pdf' ? 'Generando…' : `PDF ${mes ? 'mensual' : 'anual'}`}
          </button>
        </div>
      </div>

      {filas.length === 0 ? (
        <p className="text-sm text-gray-500 border rounded-lg px-3 py-4 text-center">
          No hay XML recibidos con diésel {mes ? `en ${MESES[mes - 1]} ` : ''}de {anio}. Si sí compraste, revisa que la descarga del SAT esté al día.
        </p>
      ) : (
        <div className="overflow-x-auto border rounded-lg">
          <table className="min-w-full text-xs">
            <thead className="bg-gray-100 text-gray-700">
              <tr>
                <th className="px-2 py-1.5 w-6">
                  <input type="checkbox" checked={todos}
                    ref={(el) => { if (el) el.indeterminate = algunos && !todos; }}
                    onChange={() => setMarcados(todos ? new Set() : new Set(filas.map(llave)))} />
                </th>
                {['Fecha', 'Emisor', 'Concepto', 'Litros', 'Pago', 'Destino', 'Unidad', 'Cuota', 'Acreditable', 'Estado'].map((h) =>
                  <th key={h} className="px-2 py-1.5 text-left font-semibold">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {filas.map((r) => {
                const k = llave(r);
                const e = ESTADO[r.estado];
                return (
                  <tr key={k} className="border-t align-top">
                    <td className="px-2 py-1">
                      <input type="checkbox" checked={marcados.has(k)} onChange={() => {
                        const s = new Set(marcados); if (s.has(k)) s.delete(k); else s.add(k); setMarcados(s);
                      }} />
                    </td>
                    <td className="px-2 py-1 whitespace-nowrap">{ddmm(r.fecha)}</td>
                    <td className="px-2 py-1"><div className="font-mono">{r.rfcEmisor}</div><div className="text-gray-500 truncate max-w-[180px]" title={r.nombreEmisor}>{r.nombreEmisor}</div></td>
                    <td className="px-2 py-1"><div>{r.clave} · {r.descripcion}</div><div className="text-gray-400 font-mono" title={r.uuid}>{r.uuid.slice(0, 8)}…</div></td>
                    <td className="px-2 py-1 text-right whitespace-nowrap">{litros(r.litros)} {r.claveUnidad !== 'LTR' && <span className="text-amber-700">{r.claveUnidad}</span>}</td>
                    <td className="px-2 py-1 whitespace-nowrap">{r.metodoPago} · {r.formasTexto}</td>
                    <td className="px-2 py-1">
                      <select value={r.destino} disabled={guardando}
                        onChange={(ev) => guardar([{ uuid: r.uuid, concepto: r.concepto, destino: ev.target.value, unidad: r.unidad || null, embarcacionId: r.embarcacionId || null }])}
                        className={`input py-0.5 text-xs w-36 ${r.destinoAsignado ? '' : 'text-gray-500 italic'}`}
                        title={r.destinoAsignado ? 'Asignado a mano' : 'Por omisión de la empresa'}>
                        {DESTINOS.map(([kk, t]) => <option key={kk} value={kk}>{t}</option>)}
                      </select>
                    </td>
                    <td className="px-2 py-1">
                      {r.destino === 'MARINO' ? (
                        /* Diésel marino: el informe trimestral es por embarcación (regla 9.1.2-III). */
                        <select value={r.embarcacionId || ''} disabled={guardando}
                          onChange={(ev) => guardar([{ uuid: r.uuid, concepto: r.concepto, destino: 'MARINO', unidad: r.unidad || null, embarcacionId: ev.target.value || null }])}
                          className={`input py-0.5 text-xs w-36 ${r.embarcacionId ? '' : 'text-amber-700'}`}
                          title={d.embarcaciones.length ? 'Embarcación a la que se cargó el diésel' : 'Registra las embarcaciones en la sub-pestaña «Marino»'}>
                          <option value="">{d.embarcaciones.length ? 'Elige embarcación…' : 'Sin embarcaciones'}</option>
                          {d.embarcaciones.map((e: any) => <option key={e.id} value={e.id}>{e.nombre} ({e.matricula})</option>)}
                        </select>
                      ) : (
                      <input value={unidades[k] ?? r.unidad} placeholder="Placa / equipo" maxLength={80}
                        onChange={(ev) => setUnidades({ ...unidades, [k]: ev.target.value })}
                        onBlur={() => {
                          const v = (unidades[k] ?? r.unidad).trim();
                          if (v !== (r.unidad || '')) guardar([{ uuid: r.uuid, concepto: r.concepto, destino: r.destino, unidad: v || null }]);
                        }}
                        className="input py-0.5 text-xs w-28" />
                      )}
                    </td>
                    <td className="px-2 py-1 text-right whitespace-nowrap" title={r.acuerdo || ''}>{r.cuota ? Number(r.cuota).toFixed(4) : '—'}</td>
                    <td className="px-2 py-1 text-right whitespace-nowrap font-semibold">{money(r.monto)}</td>
                    <td className="px-2 py-1">
                      <span className={`px-1.5 py-0.5 rounded ${e.c}`}>{e.t}</span>
                      {r.motivo && <div className="text-gray-500 mt-0.5 max-w-[260px]">{r.motivo}</div>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {d.avisos.length > 0 && (
        <ul className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded px-3 py-2 list-disc pl-6 space-y-0.5">
          {d.avisos.map((a: string, i: number) => <li key={i}>{a}</li>)}
        </ul>
      )}
    </div>
  );
}
