/**
 * Indicadores económicos — INPC, UMA, salarios mínimos y UMI en un solo lugar.
 *
 *   · INPC: se ACTUALIZA SOLO desde la API del INEGI (botón). Es mensual y es de
 *     la contabilidad/fiscal (actualización de contribuciones, recargos).
 *   · UMA / SM / UMI: anuales. Se capturan y confirman AQUÍ (súper admin) — la
 *     tabla dejó de ser de sólo lectura el 30/11/2026: quien venía a cotejarlos
 *     contra el DOF se topaba con un cartel que lo mandaba a otra pantalla. El
 *     año es libre (2027, 2028, …), sin lista fija que ampliar cada enero.
 *   · La UMA se puede PROPONER desde el INPC con el método que publica el INEGI.
 *     Los salarios mínimos (CONASAMI) y la UMI (INFONAVIT) no tienen API y se
 *     capturan a mano; la pantalla enlaza la fuente oficial de cada uno.
 *   · La tarifa del Art. 96 NO está aquí: vive en Nómina → Parámetros.
 *   · Al final, el estímulo fiscal al diésel (acuerdos semanales del DOF que
 *     aprobó Super Admin) con su calculadora.
 */
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { TrendingUp, RefreshCw, Landmark, ExternalLink, AlertTriangle, CheckCircle2, Calculator, Upload, Plus } from 'lucide-react';
import { claseOpcion } from '@/utils/coloresOpciones';
import { useAuthStore } from '@/store/auth';
import api from '@/services/api';
import EstimuloDiesel from './EstimuloDiesel';
import EvidenciaEjercicios from './EvidenciaEjercicios';

const MESES = ['', 'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const money = (n: any) =>
  n === null || n === undefined ? '—' : Number(n).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
const num = (n: any) => n === null || n === undefined ? '—' : Number(n).toLocaleString('es-MX', { minimumFractionDigits: 3, maximumFractionDigits: 3 });

export function IndicadoresPage() {
  const qc = useQueryClient();
  const [msg, setMsg] = useState('');
  // Cuál acción está corriendo, para el spinner/etiqueta del botón correcto.
  const [busy, setBusy] = useState<'' | 'auto' | 'banxico' | 'archivo'>('');

  const q = useQuery({ queryKey: ['indicadores'], queryFn: () => api.getIndicadores() });
  const d: any = q.data?.data || {};
  const inpcQ = useQuery({ queryKey: ['inpc-serie'], queryFn: () => api.getInpcSerie(240) });
  const serie: any[] = inpcQ.data?.data || [];

  const actualizar = async (fuente?: 'banxico') => {
    setBusy(fuente === 'banxico' ? 'banxico' : 'auto'); setMsg('');
    try {
      const r: any = await api.actualizarInpc(fuente);
      const x = r?.data || {};
      setMsg(`INPC actualizado${x.fuente ? ` desde ${x.fuente}` : ''}: ${x.actualizados} periodo(s) (${x.desde} → ${x.hasta}).`);
      qc.invalidateQueries({ queryKey: ['indicadores'] });
      qc.invalidateQueries({ queryKey: ['inpc-serie'] });
    } catch (e: any) {
      setMsg(e?.response?.data?.message || e?.message || 'No se pudo actualizar el INPC.');
    } finally { setBusy(''); }
  };

  const importarArchivo = async (file: File) => {
    setBusy('archivo'); setMsg('');
    try {
      const r: any = await api.importarInpcArchivo(file);
      const x = r?.data || {};
      setMsg(`INPC importado del archivo: ${x.actualizados} periodo(s) (${x.desde} → ${x.hasta}).`);
      qc.invalidateQueries({ queryKey: ['indicadores'] });
      qc.invalidateQueries({ queryKey: ['inpc-serie'] });
    } catch (e: any) {
      setMsg(e?.response?.data?.message || e?.message || 'No se pudo importar el archivo.');
    } finally { setBusy(''); }
  };

  return (
    <div className="p-6 space-y-4 max-w-6xl">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
          <TrendingUp size={22} className="text-primary" /> Indicadores económicos
        </h1>
        <p className="text-sm text-gray-500 mt-0.5">
          INPC, UMA, salarios mínimos y UMI. El INPC se baja solo del INEGI (o de Banxico como
          respaldo); los demás se capturan una vez al año en Nómina → Parámetros.
        </p>
      </div>

      {msg && <p className="text-sm bg-sky-50 border border-sky-200 text-sky-900 rounded px-3 py-2">{msg}</p>}

      {/* ── INPC ── */}
      <div className="bg-white rounded-lg border shadow-sm p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="font-semibold text-gray-800">INPC — Índice Nacional de Precios al Consumidor</h2>
          <div className="ml-auto flex items-center gap-2">
            {d.tieneToken === false && (
              <span className="text-xs text-amber-700 flex items-center gap-1" title="Pon INEGI_TOKEN (INEGI) o BANXICO_TOKEN (Banxico, el mismo del tipo de cambio) en Render; o sube el archivo.">
                <AlertTriangle size={13} /> Falta INEGI_TOKEN o BANXICO_TOKEN
              </span>
            )}
            <label className="flex items-center gap-1.5 border rounded-lg px-3 py-1.5 hover:bg-gray-50 text-sm cursor-pointer"
              title="Sin token: descarga «Índice general» del INPC en el INEGI (CSV o XLSX) y súbelo aquí">
              <Upload size={15} /> Importar CSV/XLSX
              <input type="file" accept=".csv,.xlsx,.xls,.txt" className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) importarArchivo(f); e.currentTarget.value = ''; }} />
            </label>
            <button onClick={() => actualizar()} disabled={!!busy}
              title="Baja el INPC automáticamente: intenta primero el INEGI y, si falla, Banxico."
              className="flex items-center gap-1.5 bg-primary text-white px-3 py-1.5 rounded-lg hover:bg-blue-600 disabled:opacity-50 text-sm">
              <RefreshCw size={15} className={busy === 'auto' ? 'animate-spin' : ''} /> {busy === 'auto' ? 'Actualizando…' : 'Actualizar INPC'}
            </button>
            <button onClick={() => actualizar('banxico')} disabled={!!busy}
              title="Baja el INPC directo de Banxico (SIE), sin pasar por el INEGI. Útil cuando el INEGI responde vacío o lento. Usa BANXICO_TOKEN (el mismo del tipo de cambio)."
              className="flex items-center gap-1.5 border border-primary text-primary px-3 py-1.5 rounded-lg hover:bg-primary/5 disabled:opacity-50 text-sm">
              <Landmark size={15} className={busy === 'banxico' ? 'animate-spin' : ''} /> {busy === 'banxico' ? 'Bajando…' : 'Desde Banxico'}
            </button>
          </div>
        </div>

        {d.inpc ? (
          <p className="text-sm text-gray-700">
            Último dato: <b>{MESES[d.inpc.mes]} {d.inpc.anio}</b> = <b>{num(d.inpc.valor)}</b>
            <span className="text-gray-400"> (base 2ª quincena julio 2018 = 100)</span>
          </p>
        ) : (
          <p className="text-sm text-gray-500 italic">Todavía no hay serie del INPC. Dale «Actualizar INPC».</p>
        )}

        {serie.length > 0 && (() => {
          /* Cuadrícula: los AÑOS en vertical (una fila cada uno, del más reciente
           * arriba) y los MESES en horizontal — aprovecha el espacio y deja ver
           * de un vistazo cómo evolucionó el índice. */
          const porAnio = new Map<number, Record<number, number>>();
          for (const s of serie) {
            if (!porAnio.has(s.anio)) porAnio.set(s.anio, {});
            porAnio.get(s.anio)![s.mes] = s.valor;
          }
          const anios = [...porAnio.keys()].sort((a, b) => b - a);
          const meses = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
          const MESCORTO = ['', 'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
          return (
            <div className="overflow-x-auto border rounded-md">
              <table className="text-sm border-collapse tabular-nums min-w-max">
                <thead>
                  <tr className="text-xs text-gray-500 border-b">
                    <th className="px-2 py-1.5 text-left sticky left-0 bg-white">Año</th>
                    {meses.map((m) => <th key={m} className="px-2 py-1.5 text-right font-medium">{MESCORTO[m]}</th>)}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {anios.map((anio) => (
                    <tr key={anio} className="hover:bg-gray-50">
                      <td className="px-2 py-1 font-semibold text-gray-800 sticky left-0 bg-white">{anio}</td>
                      {meses.map((m) => {
                        const v = porAnio.get(anio)![m];
                        return (
                          <td key={m} className="px-2 py-1 text-right text-gray-700">
                            {v != null ? num(v) : <span className="text-gray-300">·</span>}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        })()}
      </div>

      {/* ── UMA / SM / UMI ── */}
      <EjerciciosAnuales
        ejercicios={d.ejercicios || []}
        fuentes={d.fuentes || []}
        onCambio={() => qc.invalidateQueries({ queryKey: ['indicadores'] })}
      />

      {/* ── Fuente, vigencia y estado de cada indicador, por ejercicio ── */}
      <EvidenciaEjercicios />

      {/* ── Herramientas fiscales que usan el INPC ── */}
      <HerramientasFiscales />

      {/* ── Estímulo fiscal al diésel: SIEMPRE el último bloque de la página ── */}
      <EstimuloDiesel />
    </div>
  );
}

/* ═══════════ Calculadoras (INPC): actualización+recargos, ajuste anual, pérdidas ═══════════ */

const hoyYmd = () => new Date().toISOString().slice(0, 10);

function Campo({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-[11px] text-gray-600 block">{label}</span>
      {children}
    </label>
  );
}
function Reng({ k, v, fuerte }: { k: string; v: string; fuerte?: boolean }) {
  return (
    <div className={`flex justify-between gap-4 py-1 ${fuerte ? 'font-bold text-gray-900 border-t pt-1.5' : 'text-gray-700'}`}>
      <span>{k}</span><span className="tabular-nums">{v}</span>
    </div>
  );
}

function HerramientasFiscales() {
  const [tab, setTab] = useState<'recargos' | 'inflacion' | 'perdida'>('recargos');
  const money = (n: any) => Number(n || 0).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
  const anioActual = new Date().getFullYear();

  // 1) Actualización + recargos
  const [rMonto, setRMonto] = useState('');
  const [rDebio, setRDebio] = useState(`${anioActual}-01-17`);
  const [rPago, setRPago] = useState(hoyYmd());
  const [rRes, setRRes] = useState<any>(null);
  const [rErr, setRErr] = useState('');
  const calcR = async () => {
    setRErr(''); setRRes(null);
    try { const x: any = await api.calcActualizacionRecargos({ monto: Number(rMonto), fechaDebio: rDebio, fechaPago: rPago }); setRRes(x?.data); }
    catch (e: any) { setRErr(e?.response?.data?.message || e?.message || 'No se pudo calcular.'); }
  };

  // 2) Ajuste anual por inflación
  const [aAnio, setAAnio] = useState(anioActual - 1);
  const [aCred, setACred] = useState('');
  const [aDeu, setADeu] = useState('');
  const [aRes, setARes] = useState<any>(null);
  const [aErr, setAErr] = useState('');
  const calcA = async () => {
    setAErr(''); setARes(null);
    try { const x: any = await api.calcAjusteInflacion({ anio: aAnio, saldoPromedioCreditos: Number(aCred), saldoPromedioDeudas: Number(aDeu) }); setARes(x?.data); }
    catch (e: any) { setAErr(e?.response?.data?.message || e?.message || 'No se pudo calcular.'); }
  };

  // 3) Pérdida fiscal
  const [pMonto, setPMonto] = useState('');
  const [pAnioP, setPAnioP] = useState(anioActual - 1);
  const [pAnioA, setPAnioA] = useState(anioActual);
  const [pRes, setPRes] = useState<any>(null);
  const [pErr, setPErr] = useState('');
  const calcP = async () => {
    setPErr(''); setPRes(null);
    try { const x: any = await api.calcPerdidaFiscal({ perdida: Number(pMonto), anioPerdida: pAnioP, anioAplicacion: pAnioA }); setPRes(x?.data); }
    catch (e: any) { setPErr(e?.response?.data?.message || e?.message || 'No se pudo calcular.'); }
  };

  const inputC = 'input text-sm w-full';

  return (
    <div className="bg-white rounded-lg border shadow-sm p-4 space-y-3">
      <div className="flex items-center gap-2">
        <Calculator size={17} className="text-primary" />
        <h2 className="font-semibold text-gray-800">Herramientas fiscales (con INPC)</h2>
      </div>
      <p className="text-xs text-gray-500">
        Usan la serie del INPC de arriba. Si falta el INPC de algún mes, primero dale «Actualizar desde INEGI».
      </p>
      <div className="flex gap-1.5 flex-wrap">
        {([['recargos', 'Actualización y recargos'], ['inflacion', 'Ajuste anual por inflación'], ['perdida', 'Pérdida fiscal']] as const).map(([k, l], i) => (
          <button key={k} onClick={() => setTab(k)} className={claseOpcion(i, tab === k)}>{l}</button>
        ))}
      </div>

      {tab === 'recargos' && (
        <div className="grid md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <p className="text-xs text-gray-500">Pago extemporáneo de una contribución (Art. 17-A y 21 CFF).</p>
            <Campo label="Monto de la contribución"><input type="number" value={rMonto} onChange={(e) => setRMonto(e.target.value)} className={`${inputC} text-right`} placeholder="0.00" /></Campo>
            <div className="grid grid-cols-2 gap-2">
              <Campo label="Debió pagarse el"><input type="date" value={rDebio} onChange={(e) => setRDebio(e.target.value)} className={inputC} /></Campo>
              <Campo label="Se paga el"><input type="date" value={rPago} onChange={(e) => setRPago(e.target.value)} className={inputC} /></Campo>
            </div>
            <button onClick={calcR} className="btn-primary text-sm">Calcular</button>
            {rErr && <p className="text-xs text-rose-600">{rErr}</p>}
          </div>
          {rRes && (
            <div className="bg-gray-50 border rounded p-3 text-sm">
              {rRes.alCorriente ? <p className="text-emerald-700">Está al corriente: no hay actualización ni recargos.</p> : (<>
                <Reng k="Factor de actualización" v={Number(rRes.fa).toFixed(4)} />
                <Reng k="Contribución actualizada" v={money(rRes.montoActualizado)} />
                <Reng k="Actualización" v={money(rRes.actualizacion)} />
                <Reng k={`Recargos (${rRes.meses} mes(es) · ${Number(rRes.sumaTasas).toFixed(2)}%)`} v={money(rRes.recargos)} />
                <Reng k="TOTAL a pagar" v={money(rRes.total)} fuerte />
                <p className="text-[10px] text-gray-400 mt-1">INPC {rRes.inpc.pago.mes}/{rRes.inpc.pago.anio} ÷ {rRes.inpc.debio.mes}/{rRes.inpc.debio.anio}</p>
              </>)}
            </div>
          )}
        </div>
      )}

      {tab === 'inflacion' && (
        <div className="grid md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <p className="text-xs text-gray-500">Personas morales (Art. 44 LISR). Factor = INPC dic ÷ INPC dic del año anterior − 1.</p>
            <Campo label="Ejercicio"><input type="number" value={aAnio} onChange={(e) => setAAnio(Number(e.target.value))} className={inputC} /></Campo>
            <Campo label="Saldo promedio anual de CRÉDITOS"><input type="number" value={aCred} onChange={(e) => setACred(e.target.value)} className={`${inputC} text-right`} placeholder="0.00" /></Campo>
            <Campo label="Saldo promedio anual de DEUDAS"><input type="number" value={aDeu} onChange={(e) => setADeu(e.target.value)} className={`${inputC} text-right`} placeholder="0.00" /></Campo>
            <button onClick={calcA} className="btn-primary text-sm">Calcular</button>
            {aErr && <p className="text-xs text-rose-600">{aErr}</p>}
          </div>
          {aRes && (
            <div className="bg-gray-50 border rounded p-3 text-sm">
              <Reng k="Factor de ajuste anual" v={Number(aRes.factor).toFixed(4)} />
              <Reng k="Base (|deudas − créditos|)" v={money(aRes.base)} />
              <Reng k={`Ajuste anual por inflación (${aRes.tipo})`} v={money(aRes.ajuste)} fuerte />
              <p className="text-[10px] text-gray-400 mt-1">
                {aRes.tipo === 'ACUMULABLE' ? 'Deudas > créditos → es INGRESO acumulable.' : aRes.tipo === 'DEDUCIBLE' ? 'Créditos > deudas → es DEDUCIBLE.' : 'Créditos = deudas.'}
                {' '}INPC dic {aRes.anio} ({Number(aRes.inpcDic).toFixed(3)}) ÷ dic {aRes.anio - 1} ({Number(aRes.inpcDicPrev).toFixed(3)}).
              </p>
            </div>
          )}
        </div>
      )}

      {tab === 'perdida' && (
        <div className="grid md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <p className="text-xs text-gray-500">Actualización de pérdida fiscal (Art. 57 LISR): 1ª dic÷jul del año de la pérdida; 2ª jun del año de aplicación ÷ dic.</p>
            <Campo label="Monto de la pérdida (histórica)"><input type="number" value={pMonto} onChange={(e) => setPMonto(e.target.value)} className={`${inputC} text-right`} placeholder="0.00" /></Campo>
            <div className="grid grid-cols-2 gap-2">
              <Campo label="Año de la pérdida"><input type="number" value={pAnioP} onChange={(e) => setPAnioP(Number(e.target.value))} className={inputC} /></Campo>
              <Campo label="Año de aplicación"><input type="number" value={pAnioA} onChange={(e) => setPAnioA(Number(e.target.value))} className={inputC} /></Campo>
            </div>
            <button onClick={calcP} className="btn-primary text-sm">Calcular</button>
            {pErr && <p className="text-xs text-rose-600">{pErr}</p>}
          </div>
          {pRes && (
            <div className="bg-gray-50 border rounded p-3 text-sm">
              <Reng k="Factor 1ª actualización (dic ÷ jul)" v={Number(pRes.fa1).toFixed(4)} />
              <Reng k="Factor 2ª actualización (jun ÷ dic)" v={Number(pRes.fa2).toFixed(4)} />
              <Reng k="Pérdida actualizada" v={money(pRes.actualizada)} fuerte />
              <p className="text-[10px] text-gray-400 mt-1">Factor total {Number(pRes.factorTotal).toFixed(4)}.</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default IndicadoresPage;

/* ─────────────────── UMA · salarios mínimos · UMI ───────────────────
 *
 * Se capturan AQUÍ, no sólo en Nómina → Parámetros: son cifras fiscales que
 * usan la contabilidad y la nómina por igual, y quien las cotejaba contra el
 * DOF llegaba a esta pantalla y se encontraba con una tabla de sólo lectura.
 *
 * El año es LIBRE (2027, 2028, …): no hay lista fija que haya que ampliar cada
 * enero. La tarifa del Art. 96 NO está aquí a propósito — se captura en Nómina
 * → Parámetros, que es donde viven sus renglones.
 */
function EjerciciosAnuales({ ejercicios, fuentes, onCambio }: {
  ejercicios: any[]; fuentes: any[]; onCambio: () => void;
}) {
  const { user } = useAuthStore();
  const puedeEditar = user?.role === 'SUPER_ADMIN';
  const [editando, setEditando] = useState<number | null>(null);
  const [aviso, setAviso] = useState('');

  const anios = ejercicios.map((e) => Number(e.anio));
  const siguiente = (anios.length ? Math.max(...anios) : new Date().getFullYear()) + 1;

  const confirmar = async (anio: number) => {
    if (!confirm(
      `¿Confirmas que cotejaste los valores de ${anio} contra el boletín del INEGI y el DOF?\n\n` +
      'La firma queda con tu nombre y la nómina deja de advertir sobre ese año.'
    )) return;
    try {
      await api.confirmarEjercicioIndicadores(anio);
      setAviso(`${anio} quedó confirmado.`);
      onCambio();
    } catch (e: any) {
      setAviso(e?.response?.data?.message || 'No se pudo confirmar.');
    }
  };

  return (
    <div className="bg-white rounded-lg border shadow-sm p-4 space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <Landmark size={17} className="text-emerald-600" />
        <h2 className="font-semibold text-gray-800">UMA, salarios mínimos y UMI</h2>
        {puedeEditar && (
          <button
            onClick={() => { setEditando(siguiente); setAviso(''); }}
            className={`ml-auto ${claseOpcion(0, false)} text-sm flex items-center gap-1.5`}
          >
            <Plus size={14} /> Agregar año
          </button>
        )}
      </div>

      <p className="text-xs text-gray-500">
        Son anuales: la <b>UMA</b> entra en vigor el 1 de febrero y los <b>salarios mínimos</b> y la{' '}
        <b>UMI</b> el 1 de enero. La <b>tarifa del Art. 96</b> no está aquí: se captura en{' '}
        <Link to="/nomina/parametros" className="text-primary hover:underline">Nómina → Parámetros</Link>.
      </p>

      {aviso && <div className="text-sm rounded-md bg-slate-50 border px-3 py-2 text-slate-700">{aviso}</div>}

      <div className="overflow-x-auto border rounded-md">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="bg-gray-50 text-xs text-gray-600">
            <tr>
              <th className="px-2 py-1.5 text-left">Año</th>
              <th className="px-2 py-1.5 text-right">UMA diaria</th>
              <th className="px-2 py-1.5 text-right">UMA mensual</th>
              <th className="px-2 py-1.5 text-right">SM general</th>
              <th className="px-2 py-1.5 text-right">SM frontera</th>
              <th className="px-2 py-1.5 text-right">UMI diaria</th>
              <th className="px-2 py-1.5 text-center">Confirmado</th>
              {puedeEditar && <th className="px-2 py-1.5 text-center">&nbsp;</th>}
            </tr>
          </thead>
          <tbody className="divide-y">
            {ejercicios.length === 0 && (
              <tr><td colSpan={puedeEditar ? 8 : 7} className="px-2 py-4 text-center text-gray-500 italic">
                Sin ejercicios cargados.
              </td></tr>
            )}
            {ejercicios.map((e: any) => (
              <tr key={e.anio} className="hover:bg-slate-50">
                <td className="px-2 py-1.5 font-medium">{e.anio}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{money(e.umaDiaria)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{money(e.umaMensual)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{money(e.smgGeneral)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{money(e.smgFrontera)}</td>
                <td className={`px-2 py-1.5 text-right tabular-nums ${e.umiDiaria ? '' : 'text-amber-600'}`}>
                  {money(e.umiDiaria)}
                </td>
                <td className="px-2 py-1.5 text-center">
                  {e.confirmado
                    ? <CheckCircle2 size={15} className="inline text-emerald-600" />
                    : <button
                        onClick={() => puedeEditar && confirmar(e.anio)}
                        disabled={!puedeEditar}
                        title={puedeEditar ? 'Confirmar que ya se cotejó contra el DOF' : 'Sin confirmar'}
                        className={puedeEditar ? 'hover:opacity-70' : 'cursor-default'}
                      >
                        <AlertTriangle size={15} className="inline text-amber-500" />
                      </button>}
                </td>
                {puedeEditar && (
                  <td className="px-2 py-1.5 text-center">
                    <button
                      onClick={() => { setEditando(Number(e.anio)); setAviso(''); }}
                      className="text-xs text-primary hover:underline"
                    >
                      Editar
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {!puedeEditar && (
        <p className="text-xs text-gray-500">
          Sólo el súper administrador puede cambiarlos: son cifras de toda la plataforma, no de una empresa.
        </p>
      )}

      <FuentesOficiales fuentes={fuentes} />

      {editando !== null && (
        <EditorEjercicio
          anio={editando}
          actual={ejercicios.find((e: any) => Number(e.anio) === editando) || null}
          onCerrar={() => setEditando(null)}
          onGuardado={(m: string) => { setEditando(null); setAviso(m); onCambio(); }}
        />
      )}
    </div>
  );
}

/** De dónde sale cada cifra. La pantalla lo dice en vez de que haya que buscarlo. */
function FuentesOficiales({ fuentes }: { fuentes: any[] }) {
  const [abierto, setAbierto] = useState(false);
  if (!fuentes?.length) return null;
  return (
    <div className="border rounded-md bg-slate-50/60">
      <button
        onClick={() => setAbierto((v) => !v)}
        className="w-full text-left px-3 py-2 text-xs font-semibold text-slate-700 flex items-center gap-1.5"
      >
        <ExternalLink size={13} /> ¿De dónde se saca cada cifra? {abierto ? '▾' : '▸'}
      </button>
      {abierto && (
        <ul className="px-3 pb-3 space-y-2">
          {fuentes.map((f: any) => (
            <li key={f.clave} className="text-xs text-slate-600">
              <a href={f.url} target="_blank" rel="noopener noreferrer"
                 className="font-semibold text-primary hover:underline">
                {f.nombre} — {f.quien}
              </a>
              {f.automatico && (
                <span className="ml-1.5 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 text-[10px]">
                  NEXO la propone
                </span>
              )}
              <div className="text-slate-500">{f.cuando} {f.nota}</div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Captura de un año. El año es un número libre: 2027, 2028, y así. */
function EditorEjercicio({ anio, actual, onCerrar, onGuardado }: {
  anio: number; actual: any; onCerrar: () => void; onGuardado: (m: string) => void;
}) {
  const [a, setA] = useState(anio);
  const [f, setF] = useState({
    uma_diaria: actual?.umaDiaria ?? '',
    uma_mensual: actual?.umaMensual ?? '',
    smg_general: actual?.smgGeneral ?? '',
    smg_frontera: actual?.smgFrontera ?? '',
    umi_diaria: actual?.umiDiaria ?? '',
    fuente: actual?.fuente ?? '',
  });
  const [prop, setProp] = useState<any>(null);
  const [sal, setSal] = useState<any>(null);
  const [err, setErr] = useState('');
  const [guardando, setGuardando] = useState(false);

  const proponer = async () => {
    setErr(''); setProp(null);
    try {
      const r: any = await api.getUmaPropuesta(a);
      const x = r?.data || {};
      if (!x.propuesta) { setErr(x.falta || 'No se pudo proponer.'); return; }
      setProp(x);
    } catch (e: any) {
      setErr(e?.response?.data?.message || 'No se pudo calcular la propuesta.');
    }
  };

  /* CONASAMI publica la tabla del anio en un PDF; no hay API (datos.gob.mx
   * contesta 403 a un servidor y el /api/v1 del sitio devuelve HTML). Esto baja
   * ese PDF por HTTPS desde gob.mx y lee los dos montos vigentes. */
  const bajarSalarios = async () => {
    setErr(''); setSal(null);
    try {
      const r: any = await api.getSalariosConasami(a);
      setSal(r?.data || null);
    } catch (e: any) {
      setErr(e?.response?.data?.message || 'No se pudo bajar la tabla de CONASAMI.');
    }
  };

  const aplicarSalarios = () => {
    if (!sal) return;
    setF((p) => ({ ...p, smg_general: sal.general, smg_frontera: sal.frontera }));
  };

  const aplicarPropuesta = () => {
    if (!prop?.propuesta) return;
    setF((p) => ({
      ...p,
      uma_diaria: prop.propuesta.umaDiaria,
      uma_mensual: prop.propuesta.umaMensual,
    }));
  };

  const guardar = async () => {
    setErr(''); setGuardando(true);
    try {
      await api.guardarEjercicioIndicadores(a, {
        uma_diaria: Number(f.uma_diaria),
        uma_mensual: Number(f.uma_mensual),
        smg_general: Number(f.smg_general),
        smg_frontera: Number(f.smg_frontera),
        umi_diaria: f.umi_diaria === '' ? null : Number(f.umi_diaria),
        fuente: (f.fuente || '').trim() || null,
      });
      onGuardado(`${a} guardado. Queda SIN confirmar: revísalo contra el boletín del INEGI y el DOF, y fírmalo con el triángulo ámbar.`);
    } catch (e: any) {
      setErr(e?.response?.data?.message || 'No se pudo guardar.');
    } finally { setGuardando(false); }
  };

  const Campo = ({ etq, k, pista }: { etq: string; k: keyof typeof f; pista?: string }) => (
    <label className="block">
      <span className="text-xs text-gray-600">{etq}</span>
      <input
        type="number" step="0.01" min="0"
        value={f[k] as any}
        onChange={(e) => setF((p) => ({ ...p, [k]: e.target.value }))}
        className="w-full px-2 py-1.5 border rounded text-right tabular-nums"
      />
      {pista && <span className="text-[10px] text-gray-400">{pista}</span>}
    </label>
  );

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={onCerrar}>
      <div className="bg-white rounded-lg shadow-xl w-full max-w-xl p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2">
          <Landmark size={18} className="text-emerald-600" />
          <h3 className="font-semibold text-gray-800">Indicadores del ejercicio</h3>
          <input
            type="number" min={2017} max={2100} value={a}
            onChange={(e) => setA(Number(e.target.value))}
            className="ml-auto w-24 px-2 py-1 border rounded text-center font-semibold"
            title="Año del ejercicio"
          />
        </div>

        <div className="rounded-md border bg-emerald-50/50 p-3 space-y-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs text-emerald-900 font-semibold">UMA desde el INPC</span>
            <button onClick={proponer} className="text-xs px-2 py-1 rounded border bg-white hover:bg-emerald-50">
              Proponer para {a}
            </button>
          </div>
          {prop?.propuesta ? (
            <div className="text-xs text-emerald-900 space-y-1">
              <div>
                Diaria <b>{money(prop.propuesta.umaDiaria)}</b> · mensual{' '}
                <b>{money(prop.propuesta.umaMensual)}</b> · anual <b>{money(prop.propuesta.umaAnual)}</b>
                <button onClick={aplicarPropuesta} className="ml-2 px-2 py-0.5 rounded bg-emerald-600 text-white">
                  Usar
                </button>
              </div>
              <div className="text-emerald-800/80">{prop.metodo}</div>
              <div className="text-amber-700">
                Es una PROPUESTA, no el dato oficial: coteja contra el boletín del INEGI antes de confirmar.
              </div>
            </div>
          ) : (
            <p className="text-[11px] text-emerald-900/70">
              El INEGI calcula la UMA con la inflación de diciembre, y esa serie (el INPC) ya se baja sola.
              Los salarios mínimos y la UMI no tienen API: se capturan a mano.
            </p>
          )}
        </div>

        <div className="rounded-md border bg-sky-50/60 p-3 space-y-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs text-sky-900 font-semibold">Salarios mínimos desde CONASAMI</span>
            <button onClick={bajarSalarios} className="text-xs px-2 py-1 rounded border bg-white hover:bg-sky-50">
              Bajar tabla de {a}
            </button>
          </div>
          {sal ? (
            <div className="text-xs text-sky-900 space-y-1">
              <div>
                General <b>{money(sal.general)}</b> · frontera norte <b>{money(sal.frontera)}</b>
                <button onClick={aplicarSalarios} className="ml-2 px-2 py-0.5 rounded bg-sky-700 text-white">
                  Usar
                </button>
              </div>
              <div className="text-sky-800/80 break-all">
                Leído de <a href={sal.url} target="_blank" rel="noopener noreferrer" className="underline">
                  el PDF oficial de CONASAMI
                </a>{sal.anioDeclarado ? ` — el documento dice que rige desde ${sal.anioDeclarado}.` : '.'}
              </div>
              <div className="text-[10px] text-sky-800/60 break-all">{sal.evidencia}</div>
            </div>
          ) : (
            <p className="text-[11px] text-sky-900/70">
              CONASAMI no publica API: lo oficial es un PDF por año. Esto lo baja de gob.mx y lee los
              dos montos vigentes. Coteja contra el DOF antes de confirmar.
            </p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Campo etq="UMA diaria" k="uma_diaria" />
          <Campo etq="UMA mensual" k="uma_mensual" pista="= diaria × 30.4" />
          <Campo etq="Salario mínimo general" k="smg_general" />
          <Campo etq="Salario mínimo frontera norte" k="smg_frontera" />
          <Campo etq="UMI diaria (INFONAVIT)" k="umi_diaria" pista="Opcional; si la dejas vacía se conserva la que había" />
          <label className="block">
            <span className="text-xs text-gray-600">Fuente / referencia</span>
            <input
              type="text" value={f.fuente}
              onChange={(e) => setF((p) => ({ ...p, fuente: e.target.value }))}
              placeholder="DOF 20/12/2026, boletín INEGI…"
              className="w-full px-2 py-1.5 border rounded"
            />
          </label>
        </div>

        {err && <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">{err}</div>}

        <div className="flex gap-2 justify-end">
          <button onClick={onCerrar} className="px-3 py-1.5 border rounded hover:bg-gray-50">Cancelar</button>
          <button onClick={guardar} disabled={guardando}
            className="px-3 py-1.5 rounded bg-primary text-white hover:opacity-90 disabled:opacity-50">
            {guardando ? 'Guardando…' : 'Guardar'}
          </button>
        </div>
      </div>
    </div>
  );
}
