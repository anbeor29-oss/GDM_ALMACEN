/**
 * Cédula del ACREDITAMIENTO DE CASETAS (LIF 2026/2027 art. 20-A fr. V; RMF 2026 regla 9.1.8).
 *
 * Sale de los XML recibidos con clave de peaje (95111602 federal, 95111603
 * concesionada). Monto = importe sin IVA × 0.5. Sólo para quien se dedica
 * EXCLUSIVAMENTE al transporte terrestre, con ingresos menores al tope del año.
 * Es acumulable con el diésel de transporte (fr. IV).
 */
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileSpreadsheet } from 'lucide-react';
import api from '@/services/api';
import { avisar } from '@/utils/avisos';

const money = (n: any) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(n) || 0);
const ddmm = (iso: string) => iso.split('-').reverse().join('/');
const centavos = (s: any) => Math.round((Number(s) || 0) * 100);
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const ESTADO: Record<string, { t: string; c: string }> = {
  PROCEDE: { t: 'Procede', c: 'bg-emerald-100 text-emerald-800' },
  REVISAR: { t: 'Revisar', c: 'bg-amber-100 text-amber-800' },
  NO_PROCEDE: { t: 'No procede', c: 'bg-rose-100 text-rose-800' },
  EXCLUIDO: { t: 'No aplica', c: 'bg-gray-100 text-gray-600' },
};
const llave = (r: any) => `${r.uuid}#${r.concepto}`;

export function PanelCasetas({ anio, mesVigente }: { anio: number; mesVigente: number }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['cedula-casetas', anio], queryFn: () => api.getCedulaCasetas(anio) });
  // El diésel de transporte (fr. IV) se acumula con las casetas: se lee de la misma cédula.
  const dq = useQuery({ queryKey: ['cedula-diesel', anio], queryFn: () => api.getCedulaDiesel(anio) });
  const [mes, setMes] = useState(mesVigente);
  useEffect(() => { setMes(mesVigente); }, [mesVigente]);
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [guardando, setGuardando] = useState(false);
  const [bajando, setBajando] = useState('');
  const [unidades, setUnidades] = useState<Record<string, string>>({});
  useEffect(() => { setMarcados(new Set()); }, [mes, anio]);

  if (q.isLoading) return <p className="text-sm text-gray-500">Leyendo los XML de peaje…</p>;
  if (q.error) return <p className="text-sm text-rose-700">{(q.error as any)?.response?.data?.message || 'No se pudo calcular.'}</p>;
  const d = q.data?.data;
  if (!d) return null;

  const filas: any[] = d.renglones.filter((r: any) => !mes || r.mes === mes);
  const todos = filas.length > 0 && filas.every((r) => marcados.has(llave(r)));
  const algunos = filas.some((r) => marcados.has(llave(r)));
  const resumen = mes ? d.meses[mes - 1] : null;
  const dieselTransporte = (dq.data?.data?.renglones || [])
    .filter((r: any) => r.estado === 'PROCEDE' && r.destino === 'TRANSPORTE')
    .reduce((a: number, r: any) => a + centavos(r.monto), 0);
  const juntos = (dieselTransporte + centavos(d.total.monto)) / 100;

  const refrescar = async () => {
    await Promise.all([q.refetch(), qc.invalidateQueries({ queryKey: ['cedula-diesel', anio] }), qc.invalidateQueries({ queryKey: ['cedula-agro', anio] })]);
  };
  async function guardar(lista: Array<{ uuid: string; concepto: number; destino: string; unidad?: string | null }>) {
    setGuardando(true);
    try { await api.asignarDiesel(lista); await refrescar(); setMarcados(new Set()); }
    catch (e: any) { avisar(e?.response?.data?.message || 'No se pudo guardar.'); }
    finally { setGuardando(false); }
  }
  async function perfil(cambio: { parteRelacionada?: boolean; transporteExclusivo?: boolean | null }) {
    try { await api.setPerfilDiesel(cambio); await refrescar(); }
    catch (e: any) { avisar(e?.response?.data?.message || 'No se pudo guardar.'); }
  }
  async function bajar(formato: 'excel' | 'pdf') {
    setBajando(formato);
    try { await api.descargarCasetas(anio, formato, mes || undefined); }
    catch (e: any) { avisar(e?.response?.data?.message || 'No se pudo descargar.'); }
    finally { setBajando(''); }
  }
  const te = d.perfil.transporteExclusivo;

  return (
    <div className="space-y-3">
      <div className={`text-xs rounded px-3 py-2 border ${d.aplica.aplica ? 'bg-sky-50 border-sky-200 text-sky-900' : 'bg-rose-50 border-rose-200 text-rose-900'}`}>
        <b>Régimen {d.empresa.regimen || '—'}: {d.aplica.aplica ? 'puede aplicar el estímulo' : 'NO puede aplicar el estímulo'}.</b> {d.aplica.razon}
        {' '}Casetas (fr. V): sólo quien se dedica <b>exclusivamente</b> al transporte terrestre de carga, pasaje o turístico,
        con ingresos del año menores a <b>{d.parametros ? money(d.parametros.topeIngresos) : '—'}</b> ({d.parametros?.fuenteTope || 'sin parámetros'}).
        Monto = importe <b>sin IVA × {d.parametros?.factor || '—'}</b> ({d.parametros?.fuenteFactor || '—'}). Se detecta con las claves de peaje
        95111602 (federal) y 95111603 (concesionada). Pagado con TAG o medio electrónico; en efectivo no procede.
      </div>

      <div className="flex flex-wrap items-center gap-3 bg-gray-50 border rounded-lg px-3 py-2 text-sm">
        <label className="flex items-center gap-1.5">¿Se dedica exclusivamente al transporte terrestre?
          <select value={te === true ? 'si' : te === false ? 'no' : ''} className={`input py-1 text-sm w-36 ${te === null ? 'border-amber-400' : ''}`}
            onChange={(e) => perfil({ transporteExclusivo: e.target.value === 'si' ? true : e.target.value === 'no' ? false : null })}>
            <option value="">Sin indicar</option>
            <option value="si">Sí</option>
            <option value="no">No</option>
          </select>
        </label>
        <label className="flex items-center gap-1.5" title="LIF art. 20-A fr. V: no aplica a personas morales partes relacionadas (art. 179 LISR)">
          <input type="checkbox" checked={d.perfil.parteRelacionada} onChange={(e) => perfil({ parteRelacionada: e.target.checked })} />
          Parte relacionada
        </label>
        <span className="ml-auto text-gray-600 text-right">
          Casetas {anio}: <b className="text-emerald-700">{money(d.total.monto)}</b>
          {' '}· con el diésel de transporte (fr. IV, {money(dieselTransporte / 100)}): <b className="text-emerald-800">{money(juntos)}</b>
        </span>
      </div>

      <div className="overflow-x-auto border rounded-lg">
        <table className="min-w-full text-xs">
          <thead className="bg-slate-800 text-white">
            <tr>{['Mes', 'Base sin IVA que procede', 'Acreditable (50 %)', 'Acumulado', 'Proceden', 'Revisar', 'No proceden', 'No aplica'].map((h) =>
              <th key={h} className="px-2 py-1.5 text-right first:text-left font-semibold">{h}</th>)}</tr>
          </thead>
          <tbody>
            {d.meses.map((m: any) => (
              <tr key={m.mes} onClick={() => setMes(m.mes)}
                className={`cursor-pointer border-t ${mes === m.mes ? 'bg-indigo-50 font-semibold' : 'hover:bg-gray-50'} ${m.renglones ? '' : 'text-gray-400'}`}>
                <td className="px-2 py-1">{MESES[m.mes - 1]}</td>
                <td className="px-2 py-1 text-right">{money(m.base)}</td>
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
              <td className="px-2 py-1 text-right">{money(d.total.base)}</td>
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
          {mes ? <>Casetas de <b>{MESES[mes - 1]}</b>: {money(resumen?.monto)} · acumulado {money(resumen?.acumulado)}</> : <>Cédula <b>anual</b></>}
        </span>
        {algunos && (
          <span className="flex items-center gap-1.5 ml-2">
            {[['TRANSPORTE', 'Sí es del transporte'], ['NO_APLICA', 'No aplica']].map(([k, t]) => (
              <button key={k} disabled={guardando}
                onClick={() => guardar(filas.filter((r) => marcados.has(llave(r))).map((r) => ({ uuid: r.uuid, concepto: r.concepto, destino: k, unidad: r.unidad || null })))}
                className="px-3 py-1 rounded-lg bg-indigo-600 text-white text-sm disabled:opacity-50">
                {t} ({filas.filter((r) => marcados.has(llave(r))).length})
              </button>
            ))}
          </span>
        )}
        <div className="flex items-center gap-2 ml-auto">
          <button onClick={() => bajar('excel')} disabled={!!bajando}
            title={mes ? undefined : 'El Excel anual trae además el inventario de vehículos para el aviso de marzo'}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-300 text-sm text-emerald-700 hover:bg-emerald-50 disabled:opacity-40">
            <FileSpreadsheet size={15} /> {bajando === 'excel' ? 'Generando…' : `Excel ${mes ? 'mensual' : 'anual + inventario'}`}
          </button>
          <button onClick={() => bajar('pdf')} disabled={!!bajando}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-300 text-sm text-rose-700 hover:bg-rose-50 disabled:opacity-40">
            <Download size={15} /> {bajando === 'pdf' ? 'Generando…' : `PDF ${mes ? 'mensual' : 'anual'}`}
          </button>
        </div>
      </div>

      {filas.length === 0 ? (
        <p className="text-sm text-gray-500 border rounded-lg px-3 py-4 text-center">
          No hay XML recibidos con clave de peaje {mes ? `en ${MESES[mes - 1]} ` : ''}de {anio}. Si sí pagaste casetas, revisa que tu proveedor de TAG te facture y que la descarga del SAT esté al día.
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
                {['Fecha', 'Emisor', 'Concepto', 'Base sin IVA', 'Pago', 'Unidad', 'Acreditable', 'Estado'].map((h) =>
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
                    <td className="px-2 py-1 text-right whitespace-nowrap">{money(r.base)}{r.moneda !== 'MXN' && <span className="text-amber-700"> {r.moneda}</span>}</td>
                    <td className="px-2 py-1 whitespace-nowrap">{r.metodoPago} · {r.formasTexto}</td>
                    <td className="px-2 py-1">
                      <input value={unidades[k] ?? r.unidad} placeholder="Placa / unidad" maxLength={80}
                        onChange={(ev) => setUnidades({ ...unidades, [k]: ev.target.value })}
                        onBlur={() => {
                          const v = (unidades[k] ?? r.unidad).trim();
                          if (v !== (r.unidad || '')) guardar([{ uuid: r.uuid, concepto: r.concepto, destino: r.destino === 'NO_APLICA' ? 'NO_APLICA' : 'TRANSPORTE', unidad: v || null }]);
                        }}
                        className="input py-0.5 text-xs w-28" />
                    </td>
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

      {d.inventario.length > 0 && (
        <details className="border rounded-lg px-3 py-2 text-xs">
          <summary className="cursor-pointer font-semibold text-gray-700">Inventario de vehículos para el aviso de marzo {anio + 1} ({d.inventario.length}) — regla 9.1.8-I</summary>
          <table className="min-w-full mt-2">
            <thead className="text-gray-600"><tr>{['Unidad', 'Configuración (nombre técnico)', 'Modelo', 'Placa', 'Alta en NEXO', 'Baja'].map((h) => <th key={h} className="text-left px-2 py-1">{h}</th>)}</tr></thead>
            <tbody>
              {d.inventario.map((v: any) => (
                <tr key={v.alias + v.placa} className="border-t">
                  <td className="px-2 py-1">{v.alias}</td>
                  <td className="px-2 py-1">{v.configuracion} {v.descripcionConfig}</td>
                  <td className="px-2 py-1">{v.modelo}</td>
                  <td className="px-2 py-1 font-mono">{v.placa}</td>
                  <td className="px-2 py-1">{ddmm(v.alta)}</td>
                  <td className="px-2 py-1">{v.baja ? ddmm(v.baja) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-gray-500 mt-1">Sale de Carta Porte → Vehículos. El nombre comercial, la capacidad de carga o pasajeros y el número de serie se completan en el Excel antes de presentar el aviso.</p>
        </details>
      )}

      {d.avisos.length > 0 && (
        <ul className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded px-3 py-2 list-disc pl-6 space-y-0.5">
          {d.avisos.map((a: string, i: number) => <li key={i}>{a}</li>)}
        </ul>
      )}
    </div>
  );
}
