/**
 * Cédula del DIÉSEL AGROPECUARIO (LIF 2026/2027 art. 20-A fr. II num. 2 y fr. III).
 *
 * Entran las compras de diésel con destino «Agropecuario». Monto = (precio con IVA −
 * litros × IEPS del art. 2o.-A) × 0.355, contra el ISR del ejercicio. La persona
 * moral del art. 74 LISR puede pedir en cambio la devolución trimestral (fr. III),
 * con tope mensual por socio. Incluye el registro de control de consumo.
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
const TRIM = ['Enero a marzo', 'Abril a junio', 'Julio a septiembre', 'Octubre a diciembre'];
const ESTADO: Record<string, { t: string; c: string }> = {
  PROCEDE: { t: 'Procede', c: 'bg-emerald-100 text-emerald-800' },
  REVISAR: { t: 'Revisar', c: 'bg-amber-100 text-amber-800' },
  NO_PROCEDE: { t: 'No procede', c: 'bg-rose-100 text-rose-800' },
  EXCLUIDO: { t: 'No aplica', c: 'bg-gray-100 text-gray-600' },
};
const llave = (r: any) => `${r.uuid}#${r.concepto}`;

export function PanelAgro({ anio, mesVigente }: { anio: number; mesVigente: number }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['cedula-agro', anio], queryFn: () => api.getCedulaAgro(anio) });
  const [mes, setMes] = useState(mesVigente);
  useEffect(() => { setMes(mesVigente); }, [mesVigente]);
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [guardando, setGuardando] = useState(false);
  const [bajando, setBajando] = useState('');
  const [unidades, setUnidades] = useState<Record<string, string>>({});
  const [socios, setSocios] = useState<string | null>(null);
  useEffect(() => { setMarcados(new Set()); }, [mes, anio]);

  if (q.isLoading) return <p className="text-sm text-gray-500">Leyendo los XML de diésel…</p>;
  if (q.error) return <p className="text-sm text-rose-700">{(q.error as any)?.response?.data?.message || 'No se pudo calcular.'}</p>;
  const d = q.data?.data;
  if (!d) return null;

  const filas: any[] = d.renglones.filter((r: any) => !mes || r.mes === mes);
  const todos = filas.length > 0 && filas.every((r) => marcados.has(llave(r)));
  const algunos = filas.some((r) => marcados.has(llave(r)));
  const resumen = mes ? d.meses[mes - 1] : null;
  const dev = d.perfil.agroModalidad === 'DEVOLUCION';
  const p = d.parametros;

  const refrescar = async () => {
    await Promise.all([q.refetch(), qc.invalidateQueries({ queryKey: ['cedula-diesel', anio] }), qc.invalidateQueries({ queryKey: ['cedula-casetas', anio] })]);
  };
  async function guardar(lista: Array<{ uuid: string; concepto: number; destino: string; unidad?: string | null }>) {
    setGuardando(true);
    try { await api.asignarDiesel(lista); await refrescar(); setMarcados(new Set()); }
    catch (e: any) { avisar(e?.response?.data?.message || 'No se pudo guardar.'); }
    finally { setGuardando(false); }
  }
  async function perfil(cambio: Parameters<typeof api.setPerfilDiesel>[0]) {
    try { await api.setPerfilDiesel(cambio); await refrescar(); }
    catch (e: any) { avisar(e?.response?.data?.message || 'No se pudo guardar.'); }
  }
  async function bajar(formato: 'excel' | 'pdf') {
    setBajando(formato);
    try { await api.descargarAgro(anio, formato, mes || undefined); }
    catch (e: any) { avisar(e?.response?.data?.message || 'No se pudo descargar.'); }
    finally { setBajando(''); }
  }
  const ae = d.perfil.agroExclusivo;
  const sociosTxt = socios ?? (d.perfil.agroSocios ? String(d.perfil.agroSocios) : '');
  const cols = ['Mes', 'Litros agro', 'Litros otros fines', 'Base que procede', 'Acreditable (× 0.355)', 'Acumulado', ...(dev ? ['Devolución'] : []), 'Proceden', 'Revisar', 'No proceden'];

  return (
    <div className="space-y-3">
      <div className={`text-xs rounded px-3 py-2 border ${d.aplica.aplica ? 'bg-sky-50 border-sky-200 text-sky-900' : 'bg-rose-50 border-rose-200 text-rose-900'}`}>
        <b>Régimen {d.empresa.regimen || '—'}: {d.aplica.aplica ? 'puede aplicar el estímulo' : 'NO puede aplicar el estímulo'}.</b> {d.aplica.razon}
        {' '}Agropecuario (fr. II num. 2): sólo quien se dedica <b>exclusivamente</b> a actividades agropecuarias o silvícolas (art. 74 LISR),
        con ingresos del año menores a <b>{p ? money(p.topeIngresos) : '—'}</b>. Monto = (precio de la factura <b>con IVA</b> − litros × IEPS del art. 2o.-A
        de <b>{p ? `$${p.cuota2A}` : '—'}</b> por litro) <b>× {p?.factor || '—'}</b> ({p?.fuenteFactor || 'sin parámetros'}).
        Las compras entran aquí cuando su destino es <b>«Agropecuario»</b> en la sub-pestaña Diésel.
      </div>

      <div className="flex flex-wrap items-center gap-3 bg-gray-50 border rounded-lg px-3 py-2 text-sm">
        <label className="flex items-center gap-1.5" title="Art. 74 LISR, párrafo sexto: ingresos por esas actividades de al menos el 90 % de los totales">
          ¿Se dedica exclusivamente a actividades agropecuarias o silvícolas?
          <select value={ae === true ? 'si' : ae === false ? 'no' : ''} className={`input py-1 text-sm w-32 ${ae === null ? 'border-amber-400' : ''}`}
            onChange={(e) => perfil({ agroExclusivo: e.target.value === 'si' ? true : e.target.value === 'no' ? false : null })}>
            <option value="">Sin indicar</option>
            <option value="si">Sí</option>
            <option value="no">No</option>
          </select>
        </label>
        <label className="flex items-center gap-1.5" title="LIF art. 20-A fr. I: no aplica a personas morales partes relacionadas (art. 179 LISR)">
          <input type="checkbox" checked={d.perfil.parteRelacionada} onChange={(e) => perfil({ parteRelacionada: e.target.checked })} />
          Parte relacionada
        </label>
        <label className="flex items-center gap-1.5">
          <select value={d.perfil.agroModalidad} className="input py-1 text-sm w-56"
            onChange={(e) => perfil({ agroModalidad: e.target.value as 'ACREDITAMIENTO' | 'DEVOLUCION' })}>
            <option value="ACREDITAMIENTO">Acreditar contra el ISR (fr. II)</option>
            <option value="DEVOLUCION">Pedir devolución trimestral (fr. III)</option>
          </select>
        </label>
        {dev && (
          <label className="flex items-center gap-1.5">Socios o asociados
            <input value={sociosTxt} inputMode="numeric" maxLength={6}
              className={`input py-1 text-sm w-20 ${!d.perfil.agroSocios ? 'border-amber-400' : ''}`}
              onChange={(e) => setSocios(e.target.value.replace(/\D/g, ''))}
              onBlur={() => {
                const n = sociosTxt ? Number(sociosTxt) : null;
                setSocios(null);
                if (n !== d.perfil.agroSocios) perfil({ agroSocios: n });
              }} />
          </label>
        )}
        {d.perfil.destinoOmision !== 'AGROPECUARIO' && (
          <button onClick={() => perfil({ destinoOmision: 'AGROPECUARIO' })}
            title="Cambia el destino por omisión del diésel; lo que ya marcaste renglón por renglón no se toca"
            className="px-2.5 py-1 rounded-lg border border-indigo-300 text-indigo-700 text-xs hover:bg-indigo-50">
            Todo mi diésel es agropecuario
          </button>
        )}
        <span className="ml-auto text-gray-600 text-right">
          {dev
            ? <>Devolución {anio}: <b className="text-emerald-700">{money(d.devolucion.total)}</b> <span className="text-gray-400">(calculado {money(d.total.monto)})</span></>
            : <>Acreditable {anio}: <b className="text-emerald-700">{money(d.total.monto)}</b></>}
        </span>
      </div>

      {dev && (
        <div className={`text-xs rounded-lg border px-3 py-2 ${d.devolucion.estado === 'OK' ? 'bg-emerald-50 border-emerald-200' : d.devolucion.estado === 'NO' ? 'bg-rose-50 border-rose-200' : 'bg-amber-50 border-amber-200'}`}>
          <div className="mb-1">
            <b>Devolución (fr. III): {d.devolucion.estado === 'OK' ? 'puede pedirla' : d.devolucion.estado === 'NO' ? 'NO puede pedirla' : 'falta un dato'}.</b>
            {d.devolucion.motivo && <> {d.devolucion.motivo}</>}
            {' '}Tope mensual: <b>{d.devolucion.topeMensual ? money(d.devolucion.topeMensual) : '—'}</b>
            {' '}· Ingresos de {anio - 1} según CFDI: <b>{d.devolucion.ingresosAnterior ? money(d.devolucion.ingresosAnterior) : 'sin datos'}</b>
            {' '}de un tope de <b>{d.devolucion.topeIngresos ? money(d.devolucion.topeIngresos) : '—'}</b>
            {d.devolucion.umaAnual && <> (UMA anual {d.devolucion.umaAnio}: {money(d.devolucion.umaAnual)}{d.devolucion.umaConfirmada ? '' : ', sin confirmar'})</>}
          </div>
          <table className="min-w-full">
            <thead className="text-gray-600"><tr>{['Trimestre', 'Calculado', 'Devolución con el tope', 'Se solicita en', 'Vence (compra más antigua + 1 año)'].map((h) => <th key={h} className="text-left px-2 py-0.5">{h}</th>)}</tr></thead>
            <tbody>
              {d.devolucion.trimestres.map((t: any) => (
                <tr key={t.trimestre} className="border-t border-black/5">
                  <td className="px-2 py-0.5">{TRIM[t.trimestre - 1]}</td>
                  <td className="px-2 py-0.5">{money(t.calculado)}</td>
                  <td className="px-2 py-0.5 font-semibold">{money(t.devolucion)}</td>
                  <td className="px-2 py-0.5">{t.solicitar}</td>
                  <td className="px-2 py-0.5">{t.vence ? ddmm(t.vence) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="overflow-x-auto border rounded-lg">
        <table className="min-w-full text-xs">
          <thead className="bg-slate-800 text-white">
            <tr>{cols.map((h) => <th key={h} className="px-2 py-1.5 text-right first:text-left font-semibold">{h}</th>)}</tr>
          </thead>
          <tbody>
            {d.meses.map((m: any) => (
              <tr key={m.mes} onClick={() => setMes(m.mes)}
                className={`cursor-pointer border-t ${mes === m.mes ? 'bg-indigo-50 font-semibold' : 'hover:bg-gray-50'} ${m.renglones || Number(m.litrosOtros) ? '' : 'text-gray-400'}`}>
                <td className="px-2 py-1">{MESES[m.mes - 1]}</td>
                <td className="px-2 py-1 text-right">{litros(m.litrosAgro)}</td>
                <td className="px-2 py-1 text-right">{litros(m.litrosOtros)}</td>
                <td className="px-2 py-1 text-right">{money(m.base)}</td>
                <td className="px-2 py-1 text-right">{money(m.monto)}</td>
                <td className="px-2 py-1 text-right">{money(m.acumulado)}</td>
                {dev && <td className="px-2 py-1 text-right">{money(d.devolucion.meses[m.mes - 1].devolucion)}</td>}
                <td className="px-2 py-1 text-right">{m.procede}</td>
                <td className={`px-2 py-1 text-right ${m.revisar ? 'text-amber-700' : ''}`}>{m.revisar}</td>
                <td className={`px-2 py-1 text-right ${m.noProcede ? 'text-rose-700' : ''}`}>{m.noProcede}</td>
              </tr>
            ))}
            <tr onClick={() => setMes(0)} className={`cursor-pointer border-t-2 font-bold ${mes === 0 ? 'bg-indigo-50' : 'bg-slate-50'}`}>
              <td className="px-2 py-1">TOTAL {anio}</td>
              <td className="px-2 py-1 text-right">{litros(d.total.litrosAgro)}</td>
              <td className="px-2 py-1 text-right">{litros(d.total.litrosOtros)}</td>
              <td className="px-2 py-1 text-right">{money(d.total.base)}</td>
              <td className="px-2 py-1 text-right">{money(d.total.monto)}</td>
              <td className="px-2 py-1" />
              {dev && <td className="px-2 py-1 text-right">{money(d.devolucion.total)}</td>}
              <td className="px-2 py-1 text-right">{d.total.procede}</td>
              <td className="px-2 py-1 text-right">{d.total.revisar}</td>
              <td className="px-2 py-1 text-right">{d.total.noProcede}</td>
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
          {mes ? <>Agropecuario de <b>{MESES[mes - 1]}</b>: {money(resumen?.monto)} · acumulado {money(resumen?.acumulado)}</> : <>Cédula <b>anual</b></>}
        </span>
        {algunos && (
          <span className="flex items-center gap-1.5 ml-2">
            {[['MAQUINARIA', 'Es maquinaria (fr. I)'], ['TRANSPORTE', 'Es transporte (fr. IV)'], ['NO_APLICA', 'No aplica']].map(([k, t]) => (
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
            title={mes ? undefined : 'El Excel anual trae además el registro de control de consumo y la devolución trimestral'}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-300 text-sm text-emerald-700 hover:bg-emerald-50 disabled:opacity-40">
            <FileSpreadsheet size={15} /> {bajando === 'excel' ? 'Generando…' : `Excel ${mes ? 'mensual' : 'anual + registro de consumo'}`}
          </button>
          <button onClick={() => bajar('pdf')} disabled={!!bajando}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-300 text-sm text-rose-700 hover:bg-rose-50 disabled:opacity-40">
            <Download size={15} /> {bajando === 'pdf' ? 'Generando…' : `PDF ${mes ? 'mensual' : 'anual'}`}
          </button>
        </div>
      </div>

      {filas.length === 0 ? (
        <p className="text-sm text-gray-500 border rounded-lg px-3 py-4 text-center">
          No hay diésel marcado como agropecuario {mes ? `en ${MESES[mes - 1]} ` : ''}de {anio}. Márcalo en la sub-pestaña «Diésel (fr. I y IV)» o con el botón «Todo mi diésel es agropecuario».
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
                {['Fecha', 'Emisor', 'Litros', 'Con IVA', 'IEPS 2o.-A', 'Base', 'Pago', 'Unidad', 'Acreditable', 'Estado'].map((h) =>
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
                    <td className="px-2 py-1"><div className="font-mono">{r.rfcEmisor}</div><div className="text-gray-500 truncate max-w-[170px]" title={r.nombreEmisor}>{r.nombreEmisor}</div></td>
                    <td className="px-2 py-1 text-right whitespace-nowrap">{litros(r.litros)} {r.claveUnidad !== 'LTR' && <span className="text-amber-700">{r.claveUnidad}</span>}</td>
                    <td className="px-2 py-1 text-right whitespace-nowrap">{money(r.bruto)}</td>
                    <td className="px-2 py-1 text-right whitespace-nowrap text-gray-500">−{money(r.ieps2A)}</td>
                    <td className="px-2 py-1 text-right whitespace-nowrap">{money(r.base)}</td>
                    <td className="px-2 py-1 whitespace-nowrap">{r.metodoPago} · {r.formasTexto}</td>
                    <td className="px-2 py-1">
                      <input value={unidades[k] ?? r.unidad} placeholder="Tractor / equipo" maxLength={80}
                        onChange={(ev) => setUnidades({ ...unidades, [k]: ev.target.value })}
                        onBlur={() => {
                          const v = (unidades[k] ?? r.unidad).trim();
                          if (v !== (r.unidad || '')) guardar([{ uuid: r.uuid, concepto: r.concepto, destino: 'AGROPECUARIO', unidad: v || null }]);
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

      {d.avisos.length > 0 && (
        <ul className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded px-3 py-2 list-disc pl-6 space-y-0.5">
          {d.avisos.map((a: string, i: number) => <li key={i}>{a}</li>)}
        </ul>
      )}
    </div>
  );
}
