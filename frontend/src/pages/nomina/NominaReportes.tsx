/**
 * NominaReportes — los cuatro reportes, por rango de periodos.
 *
 * QUÉ SE VE Y QUÉ NO
 * Sólo periodos CERRADOS. Lo que todavía se puede mover no se declara, y un
 * reporte que mezclara lo cerrado con lo abierto no cuadraría contra nada —que
 * es lo único para lo que sirve un reporte de nómina—. Para ver lo abierto está
 * la prenómina.
 *
 * EL RANGO
 * Del periodo N al M: 1 a 53 en semanal, 1 a 24 en quincenal, 1 a 12 en
 * mensual. Es como se piden —"del 1 al 12", "la 24"— y como se cuadran contra
 * las declaraciones. La pantalla sólo ofrece los que de verdad están cerrados.
 */

import { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  FileBarChart, FileSpreadsheet, AlertTriangle, Users, Receipt, Landmark, HeartPulse,
  Sigma, List, Tag, Check, PlayCircle, CheckCircle2, BookOpen, Download, FileDown, Sparkles, FileText, Archive,
} from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { claseOpcion } from '@/utils/coloresOpciones';
import api from '@/services/api';
import { aTextoMx } from '@/components/CampoFecha';
import { CuentaPicker } from '@/components/CuentaPicker';

const money = (v: any) =>
  Number(v || 0).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });

const TIPOS = [
  { id: 'SEMANAL',   label: 'Semanal',   max: 53 },
  { id: 'QUINCENAL', label: 'Quincenal', max: 24 },
  { id: 'MENSUAL',   label: 'Mensual',   max: 12 },
  { id: 'ESPECIAL',  label: 'Especial',  max: 99 },
] as const;

const REPORTES = [
  { id: 'prenomina', label: 'Prenómina',      icono: Users,
    ayuda: 'El detalle de lo pagado, por trabajador y periodo.' },
  { id: 'cfdi',      label: 'Vista previa CFDI', icono: Receipt,
    ayuda: 'Qué se timbró y qué falta, con su folio fiscal.' },
  { id: 'isr',       label: 'ISR por nómina', icono: Landmark,
    ayuda: 'Lo retenido por el Art. 96, agrupado como la constancia anual.' },
  { id: 'imss',      label: 'IMSS por nómina', icono: HeartPulse,
    ayuda: 'La cuota OBRERA — sólo la parte del trabajador.' },
  { id: 'cuentas',   label: 'Conceptos y cuentas', icono: Tag,
    ayuda: 'Asigna cuenta a cada concepto para la póliza de pasivo.' },
] as const;

export function NominaReportesPage() {
  const anioActual = new Date().getFullYear();
  const [anio, setAnio] = useState(anioActual);
  const [tipo, setTipo] = useState<string>('SEMANAL');
  const [que, setQue] = useState<string>('prenomina');
  const [desde, setDesde] = useState(1);
  const [hasta, setHasta] = useState(1);
  const [error, setError] = useState('');
  /* Con un solo periodo acumular y detallar dan lo mismo, así que el modo
   * sólo se ofrece —y sólo importa— cuando el rango abarca varios. */
  const [acumulado, setAcumulado] = useState(true);

  /* Qué periodos cerrados hay. Sin esto la pantalla ofrecería "del 1 al 53"
   * cuando sólo hay ocho, y mandaría a pedir reportes vacíos. */
  const dispQ = useQuery({
    queryKey: ['reportes-periodos', anio],
    queryFn: () => api.getPeriodosParaReporte(anio),
  });
  const porTipo: Record<string, any[]> = dispQ.data?.data?.porTipo || {};
  const cerrados: any[] = porTipo[tipo] || [];

  /* El rango arranca cubriendo TODO lo cerrado de esa periodicidad: es lo que
   * se pide más seguido —el año corrido— y evita el primer clic. */
  useEffect(() => {
    if (cerrados.length === 0) return;
    setDesde(cerrados[0].numero);
    setHasta(cerrados[cerrados.length - 1].numero);
  }, [tipo, anio, dispQ.data]);

  const repQ = useQuery({
    queryKey: ['reporte-nomina', que, anio, tipo, desde, hasta, acumulado],
    queryFn: () => api.getReporteNomina(que, { anio, tipo, desde, hasta, acumulado }),
    enabled: cerrados.length > 0 && que !== 'cuentas',
    retry: false,
  });
  const d: any = repQ.data?.data;

  const exportar = async () => {
    setError('');
    try {
      await api.descargarReporteNominaExcel(que, { anio, tipo, desde, hasta, acumulado });
    } catch (e: any) {
      setError(e?.response?.data?.message || 'No se pudo generar el Excel');
    }
  };

  const exportarPdf = async () => {
    setError('');
    try {
      await api.descargarReporteNominaPdf(que, { anio, tipo, desde, hasta, acumulado });
    } catch (e: any) {
      setError(e?.response?.data?.message || 'No se pudo generar el PDF');
    }
  };

  const maxDelTipo = TIPOS.find((t) => t.id === tipo)?.max || 53;
  const varios = hasta > desde;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
          <FileBarChart size={24} className="text-violet-600" /> Reportes de nómina
        </h1>
        <p className="text-sm text-gray-500 mt-1">
          Salen de los periodos <b>cerrados</b>, con los importes tal como se pagaron.
          Lo que todavía se puede mover está en Nómina.
        </p>
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-700 px-4 py-2 rounded-lg text-sm">
          {error}
        </div>
      )}

      {/* ── Qué reporte ── */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
        {REPORTES.map((r) => {
          const Ico = r.icono;
          return (
            <button
              key={r.id}
              onClick={() => setQue(r.id)}
              className={`rounded-lg border px-3 py-2.5 text-left transition ${
                que === r.id
                  ? 'border-violet-500 bg-violet-50'
                  : 'border-gray-200 bg-white hover:border-violet-300'
              }`}
            >
              <span className="flex items-center gap-2 font-medium text-sm text-gray-900">
                <Ico size={15} className="text-violet-600" /> {r.label}
              </span>
              <span className="block text-[11px] text-gray-500 mt-0.5 leading-tight">
                {r.ayuda}
              </span>
            </button>
          );
        })}
      </div>

      {que === 'cuentas' && <ConceptosCuentasNomina />}

      {que !== 'cuentas' && (<>
      {/* ── De qué periodos ── */}
      <div className="bg-white rounded-lg shadow border p-4">
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <label className="block text-xs text-gray-600 mb-1">Año</label>
            <input type="number" value={anio} onChange={(e) => setAnio(Number(e.target.value))}
              className="border rounded-lg px-3 py-2 text-sm w-24" />
          </div>
          <div>
            <label className="block text-xs text-gray-600 mb-1">Periodicidad</label>
            <select value={tipo} onChange={(e) => setTipo(e.target.value)}
              className="border rounded-lg px-3 py-2 text-sm">
              {TIPOS.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label} ({(porTipo[t.id] || []).length} cerrado(s))
                </option>
              ))}
            </select>
          </div>
          {/* Del periodo N al M: ambos números en una sola fila, con «al» como
              separador y el rango en línea — así los combos quedan alineados y el
              número de semana/quincena se lee centrado. */}
          <div>
            <label className="block text-xs text-gray-600 mb-1">Del periodo</label>
            <div className="flex items-center gap-2">
              <input type="number" min={1} max={maxDelTipo} value={desde}
                onChange={(e) => setDesde(Number(e.target.value))}
                aria-label="Periodo inicial"
                className="border rounded-lg px-3 py-2 text-sm w-20 text-center tabular-nums" />
              <span className="text-sm text-gray-500">al</span>
              <input type="number" min={1} max={maxDelTipo} value={hasta}
                onChange={(e) => setHasta(Number(e.target.value))}
                aria-label="Periodo final"
                className="border rounded-lg px-3 py-2 text-sm w-20 text-center tabular-nums" />
              <span className="text-[11px] text-gray-400 whitespace-nowrap ml-1">de 1 a {maxDelTipo}</span>
            </div>
          </div>

          {/* ── Acumulado o detalle ──
              Pedir "de la 32 a la 34" y recibir tres renglones de cada quien
              obliga a sumar a mano lo que el reporte ya sabe. Por eso el
              acumulado es lo primero que se ve; el detalle sigue a un clic. */}
          {que === 'prenomina' && varios && (
            <div className="flex rounded-lg border overflow-hidden text-xs">
              <button
                onClick={() => setAcumulado(true)}
                className={`px-3 py-2 transition ${
                  acumulado ? 'bg-violet-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'
                }`}
                title={`Un renglón por trabajador, con los ${hasta - desde + 1} periodos sumados`}
              >
                <Sigma size={13} className="inline mr-1 -mt-0.5" />
                Acumulado
              </button>
              <button
                onClick={() => setAcumulado(false)}
                className={`px-3 py-2 border-l transition ${
                  !acumulado ? 'bg-violet-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'
                }`}
                title="Un renglón por trabajador y periodo"
              >
                <List size={13} className="inline mr-1 -mt-0.5" />
                Detalle
              </button>
            </div>
          )}

          <div className={`flex items-center gap-3 ${que === 'prenomina' && varios ? '' : 'ml-auto'}`}>
            <button onClick={exportar} disabled={!d}
              className="text-sm text-emerald-700 hover:underline flex items-center gap-1 disabled:opacity-40">
              <FileSpreadsheet size={15} /> Excel
            </button>
            <button onClick={exportarPdf} disabled={!d}
              className="text-sm text-rose-600 hover:underline flex items-center gap-1 disabled:opacity-40">
              <FileDown size={15} /> PDF
            </button>
          </div>
        </div>

        {cerrados.length === 0 && !dispQ.isLoading && (
          <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2 mt-3 flex items-start gap-2">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
            No hay periodos {tipo.toLowerCase()}es cerrados en {anio}. Un reporte sale de lo
            cerrado: cierra el periodo en Nómina y aparecerá aquí.
          </p>
        )}
      </div>

      {/* ── El reporte ── */}
      {repQ.isLoading && <p className="text-sm text-gray-500">Reuniendo los periodos…</p>}
      {repQ.isError && (
        <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded px-3 py-2">
          {(repQ.error as any)?.response?.data?.message || 'No se pudo armar el reporte'}
        </p>
      )}

      {d && que === 'prenomina' && <TablaPrenomina d={d} />}
      {d && que === 'cfdi'      && <TablaCfdi d={d} />}
      {d && que === 'isr'       && <TablaIsr d={d} />}
      {d && que === 'imss'      && <TablaImss d={d} />}
      </>)}
    </div>
  );
}

/* ── Las cuatro tablas ─────────────────────────────────────────────── */

function Caja({ children }: any) {
  return <div className="bg-white rounded-lg shadow overflow-x-auto">{children}</div>;
}

function TablaPrenomina({ d }: any) {
  const t = d.totales;
  const acum = !!d.acumulado;
  return (
    <>
      <Caja>
        <table className="w-full text-xs tabular-nums">
          <thead className="bg-gray-50 border-b text-gray-600">
            <tr>
              <th className="px-2 py-2 text-center w-16">
                {acum ? 'Periodos' : 'Periodo'}
              </th>
              <th className="px-2 py-2 text-left">Trabajador</th>
              <th className="px-2 py-2 text-center w-12">Días</th>
              <th className="px-2 py-2 text-right w-24">Percepciones</th>
              <th className="px-2 py-2 text-right w-24">Gravado</th>
              <th className="px-2 py-2 text-right w-24">Exento</th>
              <th className="px-2 py-2 text-right w-20">IMSS</th>
              <th className="px-2 py-2 text-right w-20">ISR</th>
              <th className="px-2 py-2 text-right w-24">Neto</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {d.renglones.map((r: any, i: number) => (
              <tr key={i} className="hover:bg-gray-50">
                {/* Acumulado esconde justo lo que más se pregunta al revisar:
                    que a alguien le falte una semana. Por eso el conteo va
                    marcado cuando no trae todos los periodos del rango. */}
                <td className="px-2 py-1 text-center">
                  {acum ? (
                    r.completo ? (
                      <span className="text-gray-500">{r.periodos}</span>
                    ) : (
                      <span
                        className="text-amber-700 font-semibold"
                        title={`Sólo aparece en ${r.periodos} de los ${d.periodosDelRango} periodos ` +
                               `(#${r.primer_periodo} al #${r.ultimo_periodo})`}
                      >
                        {r.periodos} ⚠
                      </span>
                    )
                  ) : `#${r.periodo}`}
                </td>
                <td className="px-2 py-1">
                  {r.nombre}
                  <span className="text-gray-400 ml-1.5">{r.num_empleado}</span>
                </td>
                <td className="px-2 py-1 text-center">{r.dias}</td>
                <td className="px-2 py-1 text-right">{money(r.total_percepciones)}</td>
                <td className="px-2 py-1 text-right">{money(r.total_gravado)}</td>
                <td className="px-2 py-1 text-right text-emerald-700">{money(r.total_exento)}</td>
                <td className="px-2 py-1 text-right text-rose-700">{money(r.imss)}</td>
                <td className="px-2 py-1 text-right text-rose-700">{money(r.isr)}</td>
                <td className="px-2 py-1 text-right font-semibold">{money(r.neto)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="bg-gray-50 border-t-2 font-semibold">
            <tr>
              <td className="px-2 py-2" colSpan={3}>
                {acum
                  ? `${d.renglones.length} trabajador(es) · ${t.recibos} recibo(s) de ` +
                    `${d.periodosDelRango} periodo(s)`
                  : `${t.recibos} recibo(s)`}
              </td>
              <td className="px-2 py-2 text-right">{money(t.percepciones)}</td>
              <td className="px-2 py-2 text-right">{money(t.gravado)}</td>
              <td className="px-2 py-2 text-right text-emerald-700">{money(t.exento)}</td>
              <td className="px-2 py-2 text-right text-rose-700">{money(t.imss)}</td>
              <td className="px-2 py-2 text-right text-rose-700">{money(t.isr)}</td>
              <td className="px-2 py-2 text-right">{money(t.neto)}</td>
            </tr>
          </tfoot>
        </table>
      </Caja>

      {d.avisos?.map((a: string, i: number) => (
        <p key={i}
          className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2">
          {a}
        </p>
      ))}
    </>
  );
}

function TablaCfdi({ d }: any) {
  const t = d.totales;
  return (
    <>
      {t.sinTimbrar > 0 && (
        <p className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded px-3 py-2 flex items-start gap-2">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <span>
            <b>{t.sinTimbrar}</b> recibo(s) sin timbrar en este rango. Una retención declarada
            sin CFDI que la ampare es lo que el SAT reclama en una revisión.
          </span>
        </p>
      )}
      <Caja>
        <table className="w-full text-xs tabular-nums">
          <thead className="bg-gray-50 border-b text-gray-600">
            <tr>
              <th className="px-2 py-2 text-center w-14">Periodo</th>
              <th className="px-2 py-2 text-left">Trabajador</th>
              <th className="px-2 py-2 text-left">Folio fiscal (UUID)</th>
              <th className="px-2 py-2 text-left w-32">Timbrado</th>
              <th className="px-2 py-2 text-right w-24">Neto</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {d.renglones.map((r: any, i: number) => (
              <tr key={i} className="hover:bg-gray-50">
                <td className="px-2 py-1 text-center">#{r.periodo}</td>
                <td className="px-2 py-1">
                  {r.nombre}<span className="text-gray-400 ml-1.5">{r.num_empleado}</span>
                </td>
                <td className="px-2 py-1">
                  {r.uuid
                    ? <span className="font-mono text-[11px] select-all break-all">{r.uuid}</span>
                    : <span className="text-amber-700 italic">sin timbrar</span>}
                </td>
                <td className="px-2 py-1 text-gray-500">{r.timbrado_at || '—'}</td>
                <td className="px-2 py-1 text-right font-semibold">{money(r.neto)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="bg-gray-50 border-t-2 font-semibold">
            <tr>
              <td className="px-2 py-2" colSpan={2}>
                {t.recibos} recibo(s) · {t.timbrados} timbrado(s)
              </td>
              <td className="px-2 py-2 text-amber-700" colSpan={2}>
                {t.sinTimbrar > 0 ? `${t.sinTimbrar} sin timbrar` : 'todos timbrados'}
              </td>
              <td className="px-2 py-2 text-right">{money(t.neto)}</td>
            </tr>
          </tfoot>
        </table>
      </Caja>
    </>
  );
}

function TablaIsr({ d }: any) {
  const t = d.totales;
  return (
    <>
      <Caja>
        <table className="w-full text-xs tabular-nums">
          <thead className="bg-gray-50 border-b text-gray-600">
            <tr>
              <th className="px-2 py-2 text-left">Trabajador</th>
              <th className="px-2 py-2 text-left w-32">RFC</th>
              <th className="px-2 py-2 text-center w-16">Periodos</th>
              <th className="px-2 py-2 text-right w-28">Gravado</th>
              <th className="px-2 py-2 text-right w-28">Exento</th>
              <th className="px-2 py-2 text-right w-24">ISR retenido</th>
              <th className="px-2 py-2 text-right w-24">Subsidio</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {d.renglones.map((r: any, i: number) => (
              <tr key={i} className="hover:bg-gray-50">
                <td className="px-2 py-1">
                  {r.nombre}<span className="text-gray-400 ml-1.5">{r.num_empleado}</span>
                </td>
                <td className="px-2 py-1 font-mono text-[11px]">{r.rfc}</td>
                <td className="px-2 py-1 text-center">{r.periodos}</td>
                <td className="px-2 py-1 text-right">{money(r.gravado)}</td>
                <td className="px-2 py-1 text-right text-emerald-700">{money(r.exento)}</td>
                <td className="px-2 py-1 text-right text-rose-700 font-semibold">{money(r.isr)}</td>
                <td className="px-2 py-1 text-right text-sky-700">{money(r.subsidio)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="bg-gray-50 border-t-2 font-semibold">
            <tr>
              <td className="px-2 py-2" colSpan={3}>{t.trabajadores} trabajador(es)</td>
              <td className="px-2 py-2 text-right">{money(t.gravado)}</td>
              <td className="px-2 py-2 text-right text-emerald-700">{money(t.exento)}</td>
              <td className="px-2 py-2 text-right text-rose-700">{money(t.isr)}</td>
              <td className="px-2 py-2 text-right text-sky-700">{money(t.subsidio)}</td>
            </tr>
          </tfoot>
        </table>
      </Caja>

      <p className="text-xs text-gray-500">
        El <b>subsidio</b> va aparte porque no es una retención: es la parte del ISR que
        no se le retuvo al trabajador. Ya está restado en «ISR retenido» y no se paga
        aparte (decreto del 01/05/2024).
      </p>

      <PorPeriodo filas={d.porPeriodo} columnas={[
        ['gravado', 'Gravado'], ['isr', 'ISR'], ['subsidio', 'Subsidio'],
      ]} />
    </>
  );
}

function TablaImss({ d }: any) {
  const t = d.totales;
  const p = d.patronal;
  return (
    <>
      <Caja>
        <table className="w-full text-xs tabular-nums">
          <thead className="bg-gray-50 border-b text-gray-600">
            <tr>
              <th className="px-2 py-2 text-left">Trabajador</th>
              <th className="px-2 py-2 text-left w-32">NSS</th>
              <th className="px-2 py-2 text-center w-16">Periodos</th>
              <th className="px-2 py-2 text-center w-16">Días</th>
              <th className="px-2 py-2 text-right w-28">Cuota obrera</th>
              <th className="px-2 py-2 text-right w-32">Cuota patronal</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {d.renglones.map((r: any, i: number) => (
              <tr key={i} className="hover:bg-gray-50">
                <td className="px-2 py-1">
                  {r.nombre}<span className="text-gray-400 ml-1.5">{r.num_empleado}</span>
                </td>
                <td className="px-2 py-1 font-mono text-[11px]">{r.nss || '—'}</td>
                <td className="px-2 py-1 text-center">{r.periodos}</td>
                <td className="px-2 py-1 text-center">{r.dias}</td>
                <td className="px-2 py-1 text-right text-rose-700 font-semibold">
                  {Number(r.imss) > 0
                    ? money(r.imss)
                    : <span className="text-gray-400 font-normal">exento</span>}
                </td>
                {/* La patronal se paga SIEMPRE, incluso por quien está exento de
                    cuota obrera: es justo lo que el Art. 36 LSS le traslada al
                    patrón. Por eso esta columna nunca dice "exento". */}
                <td className="px-2 py-1 text-right text-amber-800 font-semibold">
                  {r.patronal === null
                    ? <span className="text-gray-400 font-normal">—</span>
                    : money(r.patronal)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="bg-gray-50 border-t-2 font-semibold">
            <tr>
              <td className="px-2 py-2" colSpan={3}>{t.trabajadores} trabajador(es)</td>
              <td className="px-2 py-2 text-center">{t.dias}</td>
              <td className="px-2 py-2 text-right text-rose-700">{money(t.imss)}</td>
              <td className="px-2 py-2 text-right text-amber-800">{money(t.patronal)}</td>
            </tr>
          </tfoot>
        </table>
      </Caja>

      {/* ── El desglose por rama ──
          Va desglosado y no como un solo importe porque así se captura la
          provisión en contabilidad: una cuenta por rama. */}
      {p && p.total > 0 && (
        <Caja>
          <div className="px-3 py-2 border-b bg-amber-50 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-amber-900">
              Cuota patronal — para provisionar
            </h3>
            <span className="text-lg font-bold text-amber-800 tabular-nums">
              {money(p.total)}
            </span>
          </div>
          <table className="w-full text-xs tabular-nums">
            <tbody className="divide-y">
              {([
                ['emCuotaFija',    'Enfermedad y maternidad · cuota fija', 'Art. 106 Fr. I'],
                ['emExcedente',    'Enfermedad · excedente de 3 UMA',      'Art. 106 Fr. II'],
                ['emDinero',       'Prestaciones en dinero',               'Art. 107'],
                ['emPensionados',  'Gastos médicos de pensionados',        'Art. 25'],
                ['invalidezVida',  'Invalidez y vida',                     'Art. 147'],
                ['riesgosTrabajo', 'Riesgos de trabajo',                   'Art. 71-73'],
                ['guarderias',     'Guarderías y prestaciones sociales',   'Art. 211'],
                ['retiro',         'Retiro',                               'Art. 168 Fr. I'],
                ['cesantiaVejez',  'Cesantía en edad avanzada y vejez',    'Art. 168 Fr. II'],
              ] as Array<[string, string, string]>).map(([k, nombre, art]) => (
                <tr key={k} className="hover:bg-gray-50">
                  <td className="px-3 py-1.5">{nombre}</td>
                  <td className="px-2 py-1.5 text-gray-400 text-[11px] w-28">{art}</td>
                  <td className="px-3 py-1.5 text-right w-32">
                    {Number(p[k]) === 0
                      ? <span className="text-gray-300">0.00</span>
                      : money(p[k])}
                  </td>
                </tr>
              ))}
              <tr className="bg-gray-50 font-semibold border-t-2">
                <td className="px-3 py-2" colSpan={2}>Total IMSS</td>
                <td className="px-3 py-2 text-right">{money(p.totalImss)}</td>
              </tr>
              <tr className="hover:bg-gray-50">
                <td className="px-3 py-1.5">INFONAVIT (aportación patronal 5%)</td>
                <td className="px-2 py-1.5 text-gray-400 text-[11px]">
                  Art. 29 Fr. II Ley INFONAVIT
                </td>
                <td className="px-3 py-1.5 text-right">{money(p.infonavit)}</td>
              </tr>
              <tr className="bg-amber-50 font-bold border-t-2 text-amber-900">
                <td className="px-3 py-2.5" colSpan={2}>TOTAL A PROVISIONAR</td>
                <td className="px-3 py-2.5 text-right text-sm">{money(p.total)}</td>
              </tr>
            </tbody>
          </table>
        </Caja>
      )}

      <p className="text-xs text-gray-500">
        La <b>cuota obrera</b> se le retiene al trabajador; la <b>patronal</b> sale de la
        empresa y se paga al IMSS al mes siguiente — es la que hay que provisionar.
        {t.sinCuota > 0 && (
          <> Los <b>{t.sinCuota}</b> marcados como exentos ganan el salario mínimo: el
          Art. 36 LSS pone su cuota obrera en cero <i>y la absorbe el patrón</i>, así que
          sí generan cuota patronal.</>
        )}
      </p>

      {/* Es una estimación y hay que decirlo: quien pague por este número sin
          cotejar contra el SUA va a descuadrar. */}
      <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-3 py-2">
        <b>Es una estimación para provisionar.</b> El IMSS liquida con SUS registros
        —sus movimientos de alta y baja, sus días cotizados y la prima de riesgo que
        tiene autorizada—. Lo que se paga es lo que emita el SUA, no esta cifra.
      </p>

      {d.avisos?.map((a: string, i: number) => (
        <p key={i} className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded px-3 py-2">
          {a}
        </p>
      ))}

      <PorPeriodo filas={d.porPeriodo} columnas={[['dias', 'Días'], ['imss', 'Cuota obrera']]} />
    </>
  );
}

/**
 * El corte por periodo. Es contra lo que se paga cada mes, así que va debajo
 * del detalle por trabajador y no en otra pantalla.
 */
function PorPeriodo({ filas, columnas }: { filas: any[]; columnas: Array<[string, string]> }) {
  if (!filas?.length) return null;
  return (
    <div className="bg-white rounded-lg shadow overflow-x-auto">
      <p className="px-3 py-2 text-sm font-medium text-slate-700 border-b">Por periodo</p>
      <table className="w-full text-xs tabular-nums">
        <thead className="bg-gray-50 border-b text-gray-600">
          <tr>
            <th className="px-2 py-1.5 text-center w-16">Periodo</th>
            <th className="px-2 py-1.5 text-left w-28">Termina</th>
            <th className="px-2 py-1.5 text-center w-24">Trabajadores</th>
            {columnas.map(([, t]) => (
              <th key={t} className="px-2 py-1.5 text-right w-28">{t}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {filas.map((r: any, i: number) => (
            <tr key={i} className="hover:bg-gray-50">
              <td className="px-2 py-1 text-center">#{r.periodo}</td>
              <td className="px-2 py-1 text-gray-500">{aTextoMx(r.fecha_fin)}</td>
              <td className="px-2 py-1 text-center">{r.trabajadores}</td>
              {columnas.map(([k]) => (
                <td key={k} className="px-2 py-1 text-right">
                  {k === 'dias' ? r[k] : money(r[k])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ── Conceptos de nómina → cuenta (dos pestañas: percepciones / deducciones) ──
 * De aquí sale la póliza de pasivo: percepciones al cargo (601), deducciones y
 * provisiones al abono (210/211/212/216). Los importes ya los da el motor; esto sólo
 * dice a qué cuenta va cada concepto. */
export function ConceptosCuentasNomina() {
  const qc = useQueryClient();
  /* `?ver=egresos` abre directo donde se asignan las provisiones: lo usa el enlace de
   * Nómina → Parámetros cuando al impuesto sobre nómina le falta su cuenta. */
  const [params] = useSearchParams();
  const [sub, setSub] = useState<'ingresos' | 'egresos' | 'poliza'>(
    params.get('ver') === 'egresos' ? 'egresos' : 'ingresos');

  const q = useQuery({ queryKey: ['nomina-conceptos-cuenta'], queryFn: () => api.getConceptosCuentaNomina() });
  const conceptos: any[] = q.data?.data?.conceptos || [];

  const ctasQ = useQuery({ queryKey: ['ctas-mov'], queryFn: () => api.getCuentasContables() });
  const cuentas: any[] = (ctasQ.data?.data?.cuentas || []).filter((c: any) => c.permite_movimientos);
  const nombreCta = new Map<string, string>(cuentas.map((c: any) => [c.codigo, c.nombre]));

  /* Índice por AGRUPADOR SAT: la sugerida (p.ej. 601.01) es un código del Anexo 24.
   * Si el cliente NO usa la numeración del SAT, su cuenta propia lleva ese agrupador,
   * así que la casamos por ahí y proponemos SU cuenta real. */
  const porAgrupador = useMemo(() => {
    const m = new Map<string, { codigo: string; nombre: string }>();
    for (const c of cuentas) {
      if (c.codigo_agrupador && !m.has(c.codigo_agrupador)) m.set(c.codigo_agrupador, { codigo: c.codigo, nombre: c.nombre });
    }
    return m;
  }, [ctasQ.data]);

  /* Resuelve la cuenta sugerida a una cuenta REAL del catálogo: primero por código
   * exacto, luego por agrupador SAT. Null = el catálogo no la tiene todavía. */
  const resolverSugerida = (sug: string | null | undefined): { codigo: string; nombre: string } | null => {
    if (!sug) return null;
    if (nombreCta.has(sug)) return { codigo: sug, nombre: nombreCta.get(sug)! };
    return porAgrupador.get(sug) || null;
  };

  const lista = conceptos.filter((c) => sub === 'ingresos' ? c.grupo === 'PERCEPCION' : c.grupo !== 'PERCEPCION');
  const faltan = conceptos.filter((c) => !c.cuenta && !c.opcional).length;

  const guardar = async (c: any, codigo: string) => {
    await api.setConceptoCuentaNomina(c.grupo, c.clave, codigo.trim() || null);
    qc.invalidateQueries({ queryKey: ['nomina-conceptos-cuenta'] });
  };

  /* Asigna de un golpe la cuenta sugerida a los conceptos de ESTA lista que aún no
   * tienen cuenta y sí tienen sugerencia resoluble. Para no batallar renglón a renglón. */
  const [asignando, setAsignando] = useState(false);
  const pendientesConSugerida = lista.filter((c) => !c.cuenta && resolverSugerida(c.sugerida));
  const asignarSugeridas = async () => {
    if (!pendientesConSugerida.length) return;
    setAsignando(true);
    try {
      for (const c of pendientesConSugerida) {
        const r = resolverSugerida(c.sugerida)!;
        await api.setConceptoCuentaNomina(c.grupo, c.clave, r.codigo);
      }
      qc.invalidateQueries({ queryKey: ['nomina-conceptos-cuenta'] });
    } finally { setAsignando(false); }
  };

  /* Asigna las cuentas desde el RESPALDO importado (CPQ/Contalink): casa cada concepto
     con la cuenta del catálogo por NOMBRE + agrupador + lado, y deja sin cuenta los que
     no vengan en el respaldo. Rellena TODOS los grupos de un golpe (no sólo la lista
     visible); nunca pisa una cuenta ya puesta a mano. */
  const [respaldoBusy, setRespaldoBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const asignarDesdeRespaldo = async () => {
    setRespaldoBusy(true); setMsg('');
    try {
      const r: any = await api.autoAsignarConceptosDesdeRespaldo();
      setMsg(r?.message || `Asignadas ${r?.data?.asignadas ?? 0} desde el respaldo.`);
      qc.invalidateQueries({ queryKey: ['nomina-conceptos-cuenta'] });
    } catch (e: any) { setMsg(e?.response?.data?.message || e?.message || 'No se pudo asignar desde el respaldo.'); }
    finally { setRespaldoBusy(false); }
  };

  return (
    <div className="space-y-3">
      <div className="bg-white rounded-lg shadow border p-4">
        <p className="text-sm text-gray-600">
          Coloca cada concepto en su cuenta del catálogo. Con esto la póliza de pasivo de nómina
          sale exacta: percepciones al <b>cargo</b> (601), deducciones y provisiones al <b>abono</b>
          {' '}(210 / 211 / 212 / 216).
          {faltan > 0 && <b className="text-amber-700"> Faltan {faltan} por asignar.</b>}
        </p>
      </div>

      {cuentas.length === 0 && ctasQ.data && (
        <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded px-3 py-2">
          El catálogo no tiene cuentas de movimiento. Créalas en Contabilidad → Catálogo de cuentas.
        </p>
      )}


      <div className="flex gap-1.5 flex-wrap items-center">
        {([['ingresos', 'Ingresos (percepciones)'], ['egresos', 'Egresos (deducciones y provisiones)'], ['poliza', 'Póliza']] as const)
          .map(([k, label], i) => (
            <button key={k} onClick={() => setSub(k)} className={claseOpcion(i, sub === k)}>
              {label}
            </button>
          ))}
        {sub !== 'poliza' && (
          <div className="ml-auto flex items-center gap-1.5 flex-wrap justify-end">
            {faltan > 0 && (
              <button onClick={asignarDesdeRespaldo} disabled={respaldoBusy}
                className="inline-flex items-center gap-1.5 text-sm text-indigo-700 border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 rounded-lg px-3 py-1.5 disabled:opacity-50"
                title="Toma la cuenta de cada concepto del respaldo importado (CPQ/Contalink), casando por nombre de la cuenta y agrupador. Deja sin cuenta los conceptos que no vengan en el respaldo. Sólo rellena los vacíos.">
                <Archive size={15} /> {respaldoBusy ? 'Asignando…' : 'Asignar desde respaldo'}
              </button>
            )}
            {pendientesConSugerida.length > 0 && (
              <button onClick={asignarSugeridas} disabled={asignando}
                className="inline-flex items-center gap-1.5 text-sm text-emerald-700 border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 rounded-lg px-3 py-1.5 disabled:opacity-50"
                title="Coloca la cuenta sugerida en cada concepto de esta lista que aún no la tenga">
                <Sparkles size={15} /> {asignando ? 'Asignando…' : `Asignar sugeridas (${pendientesConSugerida.length})`}
              </button>
            )}
          </div>
        )}
      </div>
      {msg && sub !== 'poliza' && (
        <p className="text-sm text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-2">{msg}</p>
      )}

      {sub === 'poliza' ? (
        <PolizaNomina />
      ) : (
        <div className="bg-white rounded-lg shadow overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50 border-b">
              <tr>
                <th className="px-4 py-2 text-left text-xs font-semibold text-gray-600">Clave</th>
                <th className="px-4 py-2 text-left text-xs font-semibold text-gray-600">Concepto</th>
                <th className="px-4 py-2 text-center text-xs font-semibold text-gray-600">Mov.</th>
                <th className="px-4 py-2 text-left text-xs font-semibold text-gray-600 w-80">Cuenta contable</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {q.isLoading && <tr><td colSpan={4} className="px-4 py-6 text-center text-gray-500">Cargando…</td></tr>}
              {lista.map((c) => (
                <RenglonConcepto key={`${c.grupo}-${c.clave}`} c={c} nombreCta={nombreCta}
                  sugeridaReal={resolverSugerida(c.sugerida)} onGuardar={guardar} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function RenglonConcepto({ c, nombreCta, sugeridaReal, onGuardar }: {
  c: any; nombreCta: Map<string, string>;
  sugeridaReal: { codigo: string; nombre: string } | null;
  onGuardar: (c: any, codigo: string) => void;
}) {
  const etiqueta = c.grupo === 'PROVISION' ? 'provisión' : c.grupo === 'NETO' ? 'neto' : c.grupo === 'DEDUCCION' ? 'deducción' : '';
  const yaEsSugerida = sugeridaReal && c.cuenta === sugeridaReal.codigo;
  return (
    <tr className="hover:bg-gray-50">
      <td className="px-4 py-2 text-xs font-mono text-gray-500">{c.clave}</td>
      <td className="px-4 py-2 text-sm">
        {c.nombre}
        {etiqueta && <span className="ml-2 text-[10px] rounded px-1.5 py-0.5 bg-gray-100 text-gray-500">{etiqueta}</span>}
        {c.opcional && !c.cuenta && <span className="ml-2 text-[11px] text-gray-400">sólo si lo usas</span>}
      </td>
      <td className="px-4 py-2 text-center text-xs">
        <span className={c.lado === 'cargo' ? 'text-sky-700' : 'text-rose-700'}>{c.lado === 'cargo' ? 'Cargo' : 'Abono'}</span>
      </td>
      <td className="px-4 py-2">
        <CuentaPicker listId="ctas-mov-nom" nombreCta={nombreCta} value={c.cuenta}
          onSave={(codigo) => onGuardar(c, codigo)} placeholder={c.sugerida ? `sugerido ${c.sugerida}` : 'elige la cuenta'} ancho="w-56" />
        {/* Ayuda a la contabilización: la cuenta sugerida a un clic (verde = "asignar"). */}
        {sugeridaReal ? (
          yaEsSugerida ? (
            <p className="mt-1 text-[11px] text-emerald-600 inline-flex items-center gap-1">
              <Check size={11} /> es la cuenta sugerida
            </p>
          ) : (
            <button type="button" onClick={() => onGuardar(c, sugeridaReal.codigo)}
              className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 hover:text-emerald-700 hover:underline"
              title={`Asignar ${sugeridaReal.codigo} — ${sugeridaReal.nombre}`}>
              <Sparkles size={12} /> Asignar {sugeridaReal.codigo} — {sugeridaReal.nombre}
            </button>
          )
        ) : c.sugerida ? (
          <p className="mt-1 text-[11px] text-gray-400">
            Sugerido SAT {c.sugerida}: no está en tu catálogo — elígela o créala arriba.
          </p>
        ) : null}
      </td>
    </tr>
  );
}

/* ── Póliza del finiquito timbrado + su representación ──
 * Una sola subida (el recibo timbrado del finiquito) muestra a la izquierda el
 * ingreso por concepto con su parte gravada/exenta, el ISR y el neto a cobrar; a
 * la derecha, la póliza de pasivo lista para asentarse en la contabilidad. */
function PolizaFiniquito() {
  const qc = useQueryClient();
  const [reciboSel, setReciboSel] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const listaQ = useQuery({ queryKey: ['nomina-finiquitos-poliza'], queryFn: () => api.getFiniquitosParaPoliza() });
  const finiquitos: any[] = listaQ.data?.data?.finiquitos || [];
  const sel = reciboSel || finiquitos[0]?.recibo_id || '';

  const detQ = useQuery({
    queryKey: ['nomina-poliza', sel],
    queryFn: () => api.getPolizaNomina(sel),
    enabled: !!sel,
  });
  const rep = detQ.data?.data?.representacion;
  const pol = detQ.data?.data?.poliza;

  const generar = async () => {
    setBusy(true); setMsg('');
    try {
      const r: any = await api.generarPolizaNomina(sel);
      setMsg(r.data?.creada ? `Póliza #${r.data.poliza?.folio} generada en la contabilidad.` : (r.data?.motivo || 'Sin cambios.'));
      qc.invalidateQueries({ queryKey: ['nomina-finiquitos-poliza'] });
      qc.invalidateQueries({ queryKey: ['nomina-poliza', sel] });
    } catch (e: any) { setMsg(e?.response?.data?.message || e.message || 'No se pudo generar.'); }
    finally { setBusy(false); }
  };

  const pdf = async () => {
    try { await api.descargarReciboPdf(sel, `finiquito-${rep?.empleado?.num_empleado || sel}.pdf`); }
    catch { setMsg('No se pudo descargar el PDF.'); }
  };

  if (listaQ.isLoading) return <p className="text-sm text-gray-500 bg-white border rounded-lg p-4">Cargando…</p>;
  if (finiquitos.length === 0) return (
    <p className="text-sm text-gray-600 bg-white border rounded-lg p-4">
      No hay finiquitos timbrados todavía. Genera el finiquito (Nómina → Especial), ciérralo y
      tímbralo; en cuanto tenga folio fiscal aparece aquí para contabilizarlo.
    </p>
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <select value={sel} onChange={(e) => { setReciboSel(e.target.value); setMsg(''); }}
          className="border rounded-lg px-3 py-1.5 text-sm max-w-full">
          {finiquitos.map((f) => (
            <option key={f.recibo_id} value={f.recibo_id}>
              {f.finiquito_tipo === 'LIQUIDACION' ? 'Liquidación' : 'Finiquito'} · {f.nombre} · baja {aTextoMx(f.fecha_baja)}
              {f.con_poliza ? ' · (ya contabilizado)' : ''}
            </option>
          ))}
        </select>
        {sel && (
          <button onClick={pdf} className="flex items-center gap-1.5 border rounded-lg px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50">
            <Download size={14} /> Recibo (PDF)
          </button>
        )}
      </div>

      {/* Documento legal que acompaña a la baja timbrada — fundado en la LFT. */}
      {sel && (() => {
        const selTipo = finiquitos.find((f: any) => f.recibo_id === sel)?.finiquito_tipo;
        const abrir = (variante: string) => api.verDocumentoBaja(sel, variante).catch(() => setMsg('No se pudo abrir el documento.'));
        const btn = 'flex items-center gap-1 border rounded-lg px-2.5 py-1.5 text-xs text-gray-600 hover:bg-gray-50';
        return (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-gray-400">Documento legal:</span>
            {selTipo === 'LIQUIDACION' && (
              <button onClick={() => abrir('liquidacion')} className={btn}><FileText size={13} /> Convenio de liquidación</button>
            )}
            <button onClick={() => abrir('finiquito')} className={btn}><FileText size={13} /> Recibo de finiquito</button>
            <button onClick={() => abrir('renuncia')} className={btn}><FileText size={13} /> Carta de renuncia</button>
          </div>
        );
      })()}

      {detQ.isLoading && <p className="text-sm text-gray-500 bg-white border rounded-lg p-4">Cargando…</p>}

      {rep && pol && (
        <div className="grid lg:grid-cols-2 gap-3 items-start">
          {/* Representación del finiquito */}
          <div className="bg-white rounded-lg shadow border p-4 space-y-3">
            <div>
              <h4 className="font-semibold text-gray-800">
                {rep.periodo.tipo === 'LIQUIDACION' ? 'Liquidación' : 'Finiquito'} de {rep.empleado.nombre}
              </h4>
              <p className="text-xs text-gray-500">
                {rep.empleado.num_empleado} · {rep.empleado.rfc} · baja {aTextoMx(rep.periodo.fecha_fin)} · {rep.periodo.dias} día(s)
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-[10px] uppercase text-gray-400 border-b">
                    <th className="text-left py-1">Ingreso por concepto</th>
                    <th className="text-right py-1">Gravado</th>
                    <th className="text-right py-1">Exento</th>
                    <th className="text-right py-1">Importe</th>
                  </tr>
                </thead>
                <tbody>
                  {rep.percepciones.map((p: any, i: number) => (
                    <tr key={i} className="border-b last:border-0">
                      <td className="py-1">{p.concepto}</td>
                      <td className="py-1 text-right text-gray-600">{money(p.gravado)}</td>
                      <td className="py-1 text-right text-gray-600">{money(p.exento)}</td>
                      <td className="py-1 text-right font-medium">{money(p.importe)}</td>
                    </tr>
                  ))}
                  <tr className="font-semibold bg-gray-50">
                    <td className="py-1">Total percepciones</td>
                    <td className="py-1 text-right">{money(rep.totales.gravado)}</td>
                    <td className="py-1 text-right">{money(rep.totales.exento)}</td>
                    <td className="py-1 text-right">{money(rep.totales.percepciones)}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            {rep.subsidio > 0 && (
              <p className="text-xs text-gray-500">Subsidio al empleo entregado: {money(rep.subsidio)}</p>
            )}

            <div className="text-sm space-y-1">
              {rep.deducciones.map((d: any, i: number) => (
                <div key={i} className="flex justify-between">
                  <span className="text-gray-600">{d.concepto}</span>
                  <span className="text-rose-700">− {money(d.importe)}</span>
                </div>
              ))}
              <div className="flex justify-between border-t pt-1 text-gray-500">
                <span>ISR retenido</span><span>{money(rep.totales.isr)}</span>
              </div>
            </div>

            <div className="flex justify-between items-baseline border-t pt-2">
              <span className="text-sm font-semibold text-gray-700">Neto a cobrar</span>
              <span className="text-lg font-bold text-emerald-700">{money(rep.totales.neto)}</span>
            </div>
          </div>

          {/* Póliza de pasivo */}
          <div className="bg-white rounded-lg shadow border p-4 space-y-3">
            <h4 className="font-semibold text-gray-800 flex items-center gap-1.5">
              <BookOpen size={16} className="text-violet-600" /> Póliza de pasivo
            </h4>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-[10px] uppercase text-gray-400 border-b">
                    <th className="text-left py-1">Cuenta</th>
                    <th className="text-right py-1">Cargo</th>
                    <th className="text-right py-1">Abono</th>
                  </tr>
                </thead>
                <tbody>
                  {pol.lineas.map((l: any, i: number) => (
                    <tr key={i} className="border-b last:border-0">
                      <td className="py-1">
                        <span className="font-mono text-gray-700">{l.codigo}</span>
                        <span className="text-gray-500 ml-1.5">{l.concepto}</span>
                      </td>
                      <td className="py-1 text-right">{l.cargo ? money(l.cargo) : ''}</td>
                      <td className="py-1 text-right">{l.abono ? money(l.abono) : ''}</td>
                    </tr>
                  ))}
                  <tr className="font-semibold bg-gray-50">
                    <td className="py-1 text-right">Sumas</td>
                    <td className="py-1 text-right">{money(pol.sumaCargo)}</td>
                    <td className="py-1 text-right">{money(pol.sumaAbono)}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            {pol.faltantes.length > 0 && (
              <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2">
                <p className="flex items-center gap-1.5 font-medium">
                  <AlertTriangle size={13} /> Faltan {pol.faltantes.length} concepto(s) por asignar cuenta:
                </p>
                <ul className="mt-1 list-disc pl-5 space-y-0.5">
                  {pol.faltantes.map((f: any, i: number) => (
                    <li key={i}>{f.concepto} — {money(f.importe)}{f.sugerida ? ` (sugerida ${f.sugerida})` : ''}</li>
                  ))}
                </ul>
                <p className="mt-1">Asígnalas en Ingresos/Egresos y vuelve.</p>
              </div>
            )}

            {pol.faltantes.length === 0 && (
              <p className={`text-xs flex items-center gap-1.5 ${pol.cuadra ? 'text-emerald-700' : 'text-rose-700'}`}>
                {pol.cuadra ? <CheckCircle2 size={13} /> : <AlertTriangle size={13} />}
                {pol.cuadra ? 'La póliza cuadra.' : 'La póliza no cuadra — revisa las cuentas.'}
              </p>
            )}

            <AvisosPoliza avisos={pol.avisos} />

            {pol.yaGenerada ? (
              <p className="text-sm text-gray-500 flex items-center gap-1.5">
                <Check size={14} className="text-emerald-500" /> Ya está contabilizada.
              </p>
            ) : (
              <button onClick={generar} disabled={busy || pol.faltantes.length > 0 || !pol.cuadra}
                className="flex items-center gap-1.5 bg-violet-600 text-white px-3 py-1.5 rounded-lg hover:bg-violet-700 disabled:opacity-50 text-sm">
                <PlayCircle size={15} /> {busy ? 'Generando…' : 'Generar póliza'}
              </button>
            )}
          </div>
        </div>
      )}

      {msg && <p className="text-sm text-emerald-700">{msg}</p>}
    </div>
  );
}

/** Lo que la póliza no trae y por qué (impuesto sobre nómina sin tasa, o cambiado). */
function AvisosPoliza({ avisos }: { avisos?: string[] }) {
  if (!avisos?.length) return null;
  return (
    <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2 space-y-1">
      {avisos.map((a, i) => (
        <p key={i} className="flex items-start gap-1.5"><AlertTriangle size={13} className="mt-0.5 shrink-0" /> {a}</p>
      ))}
    </div>
  );
}

/* ── Póliza de nómina: ORDINARIA (por periodo) o FINIQUITO ── */
function PolizaNomina() {
  const [modo, setModo] = useState<'ordinaria' | 'finiquito'>('ordinaria');
  return (
    <div className="space-y-3">
      <div className="flex gap-1.5">
        {([['ordinaria', 'Ordinaria (por periodo)'], ['finiquito', 'Finiquito / liquidación']] as const).map(([k, label]) => (
          <button key={k} onClick={() => setModo(k)}
            className={`px-3 py-1.5 rounded-lg text-sm border ${modo === k ? 'bg-violet-600 text-white border-violet-600' : 'text-gray-600 hover:bg-gray-50'}`}>
            {label}
          </button>
        ))}
      </div>
      {modo === 'ordinaria' ? <PolizaOrdinaria /> : <PolizaFiniquito />}
    </div>
  );
}

/* La póliza AGREGADA de una corrida de nómina: todos los recibos del periodo en
 * una sola póliza de pasivo (percepciones→601, subsidio→110, deducciones→216/205,
 * neto→210). Una por periodo, no una por trabajador. */
function PolizaOrdinaria() {
  const qc = useQueryClient();
  const [periodoSel, setPeriodoSel] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const listaQ = useQuery({ queryKey: ['nomina-periodos-poliza'], queryFn: () => api.getPeriodosOrdinariosPoliza() });
  const periodos: any[] = listaQ.data?.data?.periodos || [];
  const sel = periodoSel || periodos[0]?.id || '';

  const detQ = useQuery({
    queryKey: ['nomina-poliza-periodo', sel],
    queryFn: () => api.getPolizaPeriodoNomina(sel),
    enabled: !!sel,
  });
  const pol = detQ.data?.data?.poliza;

  const generar = async () => {
    setBusy(true); setMsg('');
    try {
      const r: any = await api.generarPolizaPeriodoNomina(sel);
      setMsg(r.data?.creada ? `Póliza #${r.data.poliza?.folio} generada en la contabilidad.` : (r.data?.motivo || 'Sin cambios.'));
      qc.invalidateQueries({ queryKey: ['nomina-periodos-poliza'] });
      qc.invalidateQueries({ queryKey: ['nomina-poliza-periodo', sel] });
    } catch (e: any) { setMsg(e?.response?.data?.message || e.message || 'No se pudo generar.'); }
    finally { setBusy(false); }
  };

  const etTipo = (t: string) => t === 'SEMANAL' ? 'Semana' : t === 'QUINCENAL' ? 'Quincena' : 'Mes';

  if (listaQ.isLoading) return <p className="text-sm text-gray-500 bg-white border rounded-lg p-4">Cargando…</p>;
  if (periodos.length === 0) return (
    <p className="text-sm text-gray-600 bg-white border rounded-lg p-4">
      No hay periodos de nómina ordinaria calculados. Calcula una nómina (Nómina → Cálculo) y aquí
      aparece para contabilizarla en una sola póliza por corrida.
    </p>
  );

  return (
    <div className="space-y-3">
      <select value={sel} onChange={(e) => { setPeriodoSel(e.target.value); setMsg(''); }}
        className="border rounded-lg px-3 py-1.5 text-sm max-w-full">
        {periodos.map((p) => (
          <option key={p.id} value={p.id}>
            {etTipo(p.tipo)} {p.numero}/{p.anio} · {p.recibos} recibo(s) · pago {aTextoMx(p.fecha_pago || p.fecha_fin)}
            {p.con_poliza ? ' · (ya contabilizado)' : ''}
          </option>
        ))}
      </select>

      {detQ.isLoading && <p className="text-sm text-gray-500 bg-white border rounded-lg p-4">Cargando…</p>}

      {pol && (
        <div className="bg-white rounded-lg shadow border p-4 space-y-3 max-w-2xl">
          <div className="flex items-center justify-between">
            <h4 className="font-semibold text-gray-800 flex items-center gap-1.5">
              <BookOpen size={16} className="text-violet-600" /> {pol.periodo.etiqueta} — provisión de nómina
            </h4>
            <span className="text-xs text-gray-500">{pol.periodo.recibos} recibo(s) · {pol.periodo.timbrados} timbrado(s)</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-[10px] uppercase text-gray-400 border-b">
                  <th className="text-left py-1">Cuenta</th>
                  <th className="text-right py-1">Cargo</th>
                  <th className="text-right py-1">Abono</th>
                </tr>
              </thead>
              <tbody>
                {pol.lineas.map((l: any, i: number) => (
                  <tr key={i} className="border-b last:border-0">
                    <td className="py-1"><span className="font-mono text-gray-700">{l.codigo}</span><span className="text-gray-500 ml-1.5">{l.concepto}</span></td>
                    <td className="py-1 text-right">{l.cargo ? money(l.cargo) : ''}</td>
                    <td className="py-1 text-right">{l.abono ? money(l.abono) : ''}</td>
                  </tr>
                ))}
                <tr className="font-semibold bg-gray-50">
                  <td className="py-1 text-right">Sumas</td>
                  <td className="py-1 text-right">{money(pol.sumaCargo)}</td>
                  <td className="py-1 text-right">{money(pol.sumaAbono)}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {pol.faltantes.length > 0 && (
            <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2">
              <p className="flex items-center gap-1.5 font-medium"><AlertTriangle size={13} /> Faltan {pol.faltantes.length} concepto(s) por asignar cuenta:</p>
              <ul className="mt-1 list-disc pl-5 space-y-0.5">
                {pol.faltantes.map((f: any, i: number) => (
                  <li key={i}>{f.concepto} — {money(f.importe)}{f.sugerida ? ` (sugerida ${f.sugerida})` : ''}</li>
                ))}
              </ul>
              <p className="mt-1">Asígnalas en Ingresos/Egresos y vuelve.</p>
            </div>
          )}
          {pol.faltantes.length === 0 && (
            <p className={`text-xs flex items-center gap-1.5 ${pol.cuadra ? 'text-emerald-700' : 'text-rose-700'}`}>
              {pol.cuadra ? <CheckCircle2 size={13} /> : <AlertTriangle size={13} />}
              {pol.cuadra ? 'La póliza cuadra.' : 'La póliza no cuadra — revisa las cuentas.'}
            </p>
          )}

          <AvisosPoliza avisos={pol.avisos} />

          {pol.yaGenerada ? (
            <p className="text-sm text-gray-500 flex items-center gap-1.5"><Check size={14} className="text-emerald-500" /> Ya está contabilizada.</p>
          ) : (
            <button onClick={generar} disabled={busy || pol.faltantes.length > 0 || !pol.cuadra}
              className="flex items-center gap-1.5 bg-violet-600 text-white px-3 py-1.5 rounded-lg hover:bg-violet-700 disabled:opacity-50 text-sm">
              <PlayCircle size={15} /> {busy ? 'Generando…' : 'Generar póliza'}
            </button>
          )}
        </div>
      )}

      {msg && <p className="text-sm text-emerald-700">{msg}</p>}
    </div>
  );
}

export default NominaReportesPage;
