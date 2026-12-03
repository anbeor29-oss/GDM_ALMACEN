/**
 * Los estados financieros, uno por menú.
 *
 * Cada uno es su propio cascarón: existe siempre, se corta por mes, y se llena
 * con los saldos del periodo vengan de donde vengan —balanza de otro sistema,
 * CFDI procesados o pólizas capturadas.
 *
 * Todos leen el MISMO endpoint del periodo. Que sean pantallas distintas no
 * significa que sean cálculos distintos: si dos estados salieran de dos
 * consultas, un día dirían cosas diferentes del mismo mes.
 */
import { useState } from 'react';
import { confirmar } from '@/utils/avisos';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Info, TrendingUp, X, FileSpreadsheet, FileDown } from 'lucide-react';
import { claseOpcion } from '@/utils/coloresOpciones';
import api from '@/services/api';
import { formatCuenta, useMascara } from '@/utils/cuenta';
import { SelectorPeriodo } from '@/components/SelectorPeriodo';
import { usePeriodoTrabajo } from '@/utils/periodoActivo';
import {
  MarcoEstado, SeccionBalance, Total, ListaRubros, NoDisponible, Cuadre,
  mx, pct, MESES,
} from './piezas';

/* ═══════════════════════════════════════════════════════════════════════════
   BALANZA DE COMPROBACIÓN
   ═══════════════════════════════════════════════════════════════════════════ */

/** Celda de saldo (inicial/final) EDITABLE: clic → input; al salir guarda el valor
 *  manual en la balanza del periodo. Útil para capturar la apertura a mano. OJO:
 *  «Actualizar desde pólizas» re-deriva el saldo, así que aplica sobre todo a cuentas
 *  sin pólizas. Para en el doble-clic del renglón (que abre el auxiliar). */
function CeldaSaldoEditable({ anio, mes, codigo, campo, valor, negativoRojo }: {
  anio: number; mes: number; codigo: string; campo: 'inicial' | 'final'; valor: number; negativoRojo?: boolean;
}) {
  const qc = useQueryClient();
  const [edit, setEdit] = useState(false);
  const [txt, setTxt] = useState('');
  const [busy, setBusy] = useState(false);
  const abrir = (e: any) => { e.stopPropagation(); setTxt(String(valor ?? 0)); setEdit(true); };
  const guardar = async () => {
    setEdit(false);
    const v = parseFloat(txt);
    if (isNaN(v) || Math.abs(v - (Number(valor) || 0)) < 0.005) return;
    setBusy(true);
    try {
      await api.setBalanzaSaldoManual(anio, mes, codigo, campo === 'inicial' ? { saldoInicial: v } : { saldoFinal: v });
      qc.invalidateQueries({ queryKey: ['balanza-periodo', anio, mes] });
    } catch (e: any) {
      window.alert(e?.response?.data?.message || 'No se pudo guardar el saldo.');
    } finally { setBusy(false); }
  };
  if (edit) {
    return (
      <td className="px-3 py-1 text-right" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
        <input autoFocus type="number" step="0.01" value={txt}
          onChange={(e) => setTxt(e.target.value)} onBlur={guardar}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); else if (e.key === 'Escape') setEdit(false); }}
          className="w-28 border border-sky-400 rounded px-1.5 py-0.5 text-right text-xs tabular-nums" />
      </td>
    );
  }
  return (
    <td onClick={abrir} title="Clic para capturar este saldo a mano (apertura/ajuste)"
      className={`px-3 py-1 text-right tabular-nums cursor-text hover:bg-sky-100 ${busy ? 'opacity-40' : ''} ${negativoRojo && Number(valor) < 0 ? 'text-rose-700 font-medium' : ''}`}>
      {mx(valor)}
    </td>
  );
}

export function BalanzaPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const mascara = useMascara();
  /* Se puede volver aquí desde el editor de una póliza (que se abrió por el
   * auxiliar): el mes/año llegan en la URL para reabrir en el mismo periodo. */
  const [params] = useSearchParams();
  // Arranca en el mes de trabajo (siguiente al último cerrado); si viene fijado por
  // la URL (p. ej. al volver del auxiliar) respeta ese mes.
  const pAnio = params.get('anio') ? Number(params.get('anio')) : undefined;
  const pMes = params.get('mes') ? Number(params.get('mes')) : undefined;
  // Reportes: arrancan en el mes/año ACTUAL (salvo que la URL fije otro).
  const { anio, mes, setAnio, setMes } = usePeriodoTrabajo(pAnio, pMes, true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [aviso, setAviso] = useState('');
  const [auxiliar, setAuxiliar] = useState<string | null>(null);

  // ¿Quedan facturas sin clasificar en el periodo? (ClaveProdServ sin cuenta: su
  // póliza se omite). Se consulta al reconstruir para no cerrar un mes incompleto.
  const avisoSinClasificar = async (m: number): Promise<string> => {
    try {
      const r: any = await api.getFacturasSinClasificar(anio, m);
      const d = r?.data || {};
      if (!d.total) return '';
      const partes: string[] = [];
      if (d.compras?.claves) partes.push(`${d.compras.claves} de compra`);
      if (d.ventas?.claves) partes.push(`${d.ventas.claves} de venta`);
      const periodo = m >= 1 && m <= 12 ? `${MESES[m]} ${anio}` : `${anio}`;
      return `Faltan ${partes.join(' y ')} producto(s) por clasificar en ${periodo}: ` +
        `sus facturas NO entran en la póliza ni en esta balanza. ` +
        `Asígnales cuenta en Contabilidad → Asignación de cuentas.`;
    } catch { return ''; }
  };

  const q = useQuery({
    queryKey: ['balanza-periodo', anio, mes],
    queryFn: () => api.getBalanzaDelPeriodo(anio, mes),
  });
  const d: any = q.data?.data;
  /* Con saldo o movimiento, y sin agrupador: las que los estados financieros no ven. */
  const sinAgrupador: any[] = (d?.filas || []).filter(
    (f: any) => !f.codigo_agrupador &&
      (Math.abs(f.saldo_final) >= 0.005 || Math.abs(f.cargos) >= 0.005 || Math.abs(f.abonos) >= 0.005));

  const actualizar = async () => {
    setBusy(true); setMsg(''); setAviso('');
    try {
      const r: any = await api.actualizarBalanzaDesdePolizas(anio, mes);
      setMsg(r.message || 'Balanza actualizada.');
      setAviso(await avisoSinClasificar(mes));
      qc.invalidateQueries({ queryKey: ['balanza-periodo', anio, mes] });
    } catch (e: any) { setMsg(e?.response?.data?.message || 'No se pudo actualizar.'); }
    finally { setBusy(false); }
  };

  const reconstruirAnio = async () => {
    if (!await confirmar(`¿Reconstruir la balanza de los 12 meses de ${anio} desde las pólizas?\n\nSe re-deriva cada mes EN ORDEN (cada mes arrastra del anterior). Los meses SIN pólizas —como la apertura cargada de un respaldo de balanza— se dejan intactos.`)) return;
    setBusy(true); setMsg(''); setAviso('');
    try {
      const r: any = await api.actualizarBalanzaAnualDesdePolizas(anio);
      setMsg(r.message || 'Año reconstruido.');
      setAviso(await avisoSinClasificar(0));   // 0 = todo el año
      qc.invalidateQueries({ queryKey: ['balanza-periodo', anio, mes] });
    } catch (e: any) { setMsg(e?.response?.data?.message || 'No se pudo reconstruir el año.'); }
    finally { setBusy(false); }
  };

  const hayDatos = d && !d.vacio && (d.filas?.length || 0) > 0;
  const descargar = async (fn: () => Promise<void>) => {
    setMsg('');
    try { await fn(); } catch (e: any) { setMsg(e?.response?.data?.message || 'No se pudo descargar.'); }
  };

  return (
    <div className="p-6 space-y-4 max-w-6xl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Balanza de comprobación</h1>
          <p className="text-sm text-gray-500 mt-0.5">
            Saldo inicial, cargos, abonos y saldo final por cuenta. Es el archivo B del
            Anexo 24 y la base de todos los demás estados.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={actualizar} disabled={busy}
            title="Recalcula la balanza del mes con lo contabilizado en las pólizas"
            className="flex items-center gap-1.5 bg-primary text-white px-3 py-1.5 rounded-lg hover:opacity-90 disabled:opacity-50 text-sm">
            {busy ? 'Actualizando…' : 'Actualizar desde pólizas'}
          </button>
          <button onClick={reconstruirAnio} disabled={busy}
            title="Reconstruye los 12 meses del año desde las pólizas, en orden (salta los meses sin pólizas, como la apertura)"
            className="flex items-center gap-1.5 border border-primary text-primary px-3 py-1.5 rounded-lg hover:bg-primary/5 disabled:opacity-50 text-sm">
            {busy ? 'Reconstruyendo…' : 'Reconstruir año'}
          </button>
          {hayDatos && (
            <>
              <button onClick={() => descargar(() => api.descargarBalanzaExcel(anio, mes))} title="Descargar Excel"
                className="btn-export">
                <FileSpreadsheet size={16} /> Excel
              </button>
              <button onClick={() => descargar(() => api.descargarBalanzaPdf(anio, mes))} title="Descargar PDF"
                className="btn-export">
                <FileDown size={16} /> PDF
              </button>
            </>
          )}
          <button onClick={() => descargar(() => api.descargarReporteAnual(anio, 'balanza'))}
            title="Excel del ejercicio: 12 columnas (una por mes)"
            className="btn-export">
            <FileSpreadsheet size={16} /> Anual
          </button>
          <SelectorPeriodo anio={anio} mes={mes} onAnio={setAnio} onMes={setMes} />
        </div>
      </div>

      {msg && <p className="text-sm text-emerald-700">{msg}</p>}
      {aviso && (
        <div className="flex items-start gap-2 text-sm text-amber-800 bg-amber-50 border border-amber-300 rounded-lg px-3 py-2">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <span>
            {aviso}{' '}
            <button type="button" onClick={() => navigate('/contabilidad/asignacion')}
              className="font-semibold underline hover:text-amber-900">Abrir asignación</button>
          </span>
        </div>
      )}
      {/* La balanza es una FOTO: contabilizar no la mueve. Sin este aviso, quien
          contabilizaba un cobro y venía aquí veía las cifras de antes y concluía
          que el motor no había hecho nada. */}
      {d?.desactualizada && !q.isLoading && (
        <div className="flex items-start gap-2 text-sm text-amber-800 bg-amber-50 border border-amber-300 rounded-lg px-3 py-2">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <span>
            Hay pólizas de {MESES[mes]} que esta balanza todavía no recoge: es una
            foto, y contabilizar no la mueve sola.{' '}
            <button type="button" onClick={actualizar} disabled={busy}
              className="font-semibold underline hover:text-amber-900 disabled:opacity-50">
              Actualizar desde pólizas
            </button>.
          </span>
        </div>
      )}
      {/* ── El saldo está en la balanza y NO llega a ningún estado financiero ──
          Los estados (balance, resultados, NIF) SUMAN POR AGRUPADOR SAT: una cuenta
          sin agrupador es invisible para todos ellos, aunque aquí se vea perfecta.
          La columna «SAT» ya mostraba un «—», en gris de 10px: nadie lee eso como
          «este ingreso no se acumula en ninguna parte». Ahora se dice. */}
      {!!sinAgrupador.length && !q.isLoading && (
        <div className="flex items-start gap-2 text-sm text-amber-800 bg-amber-50 border border-amber-300 rounded-lg px-3 py-2">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <span>
            {sinAgrupador.length === 1
              ? <>La cuenta <b className="font-mono">{formatCuenta(sinAgrupador[0].codigo, mascara)} {sinAgrupador[0].nombre}</b> tiene saldo pero <b>no llega a ningún rubro</b> de los estados financieros</>
              : <><b>{sinAgrupador.length} cuentas</b> con saldo <b>no llegan a ningún rubro</b> de los estados financieros</>}
            : les falta el código agrupador del SAT, y el balance y el estado de
            resultados suman por ese código.{' '}
            <button type="button" onClick={() => navigate('/contabilidad/cuentas')}
              className="font-semibold underline hover:text-amber-900">
              Asignarlo en el catálogo
            </button>{' '}
            (ahí está «Proponer agrupador (SAT)»).
          </span>
        </div>
      )}
      {q.isLoading && <p className="text-gray-500">Cargando…</p>}

      {(!d || d?.vacio) && !q.isLoading && (
        <p className="text-sm text-gray-600 bg-gray-50 border rounded px-4 py-6 text-center">
          {MESES[mes]} {anio} no tiene saldos. Genera las pólizas del mes y dale
          <b> «Actualizar desde pólizas»</b> — o carga una balanza externa en{' '}
          <button type="button" onClick={() => navigate('/contabilidad/periodos')} className="text-primary hover:underline">Periodos</button>.
        </p>
      )}

      {d && !d.vacio && (
        <>
          <Cuadre ok={d.cuadra}
            texto={d.cuadra
              ? `Cuadra: cargos y abonos suman ${mx(d.sumaCargos)}.`
              : `No cuadra: cargos ${mx(d.sumaCargos)} contra abonos ${mx(d.sumaAbonos)}, ` +
                `diferencia ${mx(d.diferencia)}.`} />

          <div className="bg-white rounded-lg shadow border overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-xs text-gray-600 sticky top-0">
                <tr>
                  <th className="px-3 py-2 text-left">Cuenta</th>
                  <th className="px-3 py-2 text-left">Nombre</th>
                  <th className="px-2 py-2 text-center">Nat.</th>
                  <th className="px-3 py-2 text-right">Saldo inicial</th>
                  <th className="px-3 py-2 text-right">Cargos</th>
                  <th className="px-3 py-2 text-right">Abonos</th>
                  <th className="px-3 py-2 text-right">Saldo final</th>
                  <th className="px-3 py-2 text-left">SAT</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {d.filas.map((f: any) => (
                  <tr key={f.codigo} className="hover:bg-sky-50 cursor-pointer"
                    onDoubleClick={() => setAuxiliar(f.codigo)}
                    title="Doble clic para ver el auxiliar de la cuenta">
                    <td className="px-3 py-1 font-mono text-xs whitespace-nowrap">{formatCuenta(f.codigo, mascara)}</td>
                    <td className="px-3 py-1">{f.nombre}</td>
                    <td className="px-2 py-1 text-center text-xs text-gray-500">
                      {f.naturaleza === 'ACREEDORA' ? 'A' : 'D'}
                    </td>
                    <CeldaSaldoEditable anio={anio} mes={mes} codigo={f.codigo} campo="inicial" valor={f.saldo_inicial} />
                    <td className="px-3 py-1 text-right tabular-nums">{mx(f.cargos)}</td>
                    <td className="px-3 py-1 text-right tabular-nums">{mx(f.abonos)}</td>
                    <CeldaSaldoEditable anio={anio} mes={mes} codigo={f.codigo} campo="final" valor={f.saldo_final} negativoRojo />
                    {f.codigo_agrupador
                      ? <td className="px-3 py-1 font-mono text-[10px] text-gray-400">{f.codigo_agrupador}</td>
                      : <td className="px-3 py-1 font-mono text-[10px] text-amber-700 font-semibold"
                          title="Sin código agrupador del SAT: esta cuenta no entra en el balance ni en el estado de resultados">
                          falta
                        </td>}
                  </tr>
                ))}
                <tr className="bg-gray-100 font-semibold">
                  <td colSpan={4} className="px-3 py-2">Totales · {d.filas.length} cuentas</td>
                  <td className="px-3 py-2 text-right tabular-nums">{mx(d.sumaCargos)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{mx(d.sumaAbonos)}</td>
                  <td colSpan={2} />
                </tr>
              </tbody>
            </table>
          </div>
        </>
      )}

      {auxiliar && (
        <AuxiliarModal codigo={auxiliar} anio={anio} mes={mes} onClose={() => setAuxiliar(null)} />
      )}
    </div>
  );
}

/* ── Auxiliar de una cuenta: sus movimientos del mes, con la póliza en azul ── */
function AuxiliarModal({ codigo, anio, mes, onClose }: {
  codigo: string; anio: number; mes: number; onClose: () => void;
}) {
  const navigate = useNavigate();
  const mascara = useMascara();
  const q = useQuery({
    queryKey: ['auxiliar', codigo, anio, mes],
    queryFn: () => api.getAuxiliarCuenta(codigo, anio, mes),
  });
  const d: any = q.data?.data;
  const abrirPoliza = (entryId: string) =>
    navigate(`/contabilidad/polizas?editar=${entryId}&anio=${anio}&mes=${mes}&desde=balanza`);

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div className="bg-white rounded-lg shadow-xl w-full max-w-4xl max-h-[88vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 border-b">
          <div>
            <h3 className="font-semibold text-gray-900">
              Auxiliar · <span className="font-mono">{formatCuenta(d?.cuenta?.codigo || codigo, mascara)}</span> {d?.cuenta?.nombre || ''}
            </h3>
            <p className="text-xs text-gray-500">{MESES[mes]} {anio} · doble clic en un renglón para abrir su póliza</p>
          </div>
          <div className="flex items-center gap-2">
            {d?.cuenta && (
              <>
                <button onClick={() => api.descargarAuxiliarExcel(d.cuenta.codigo, anio, mes).catch(() => {})}
                  title="Descargar Excel" className="btn-export text-xs px-2 py-1">
                  <FileSpreadsheet size={14} /> Excel
                </button>
                <button onClick={() => api.descargarAuxiliarPdf(d.cuenta.codigo, anio, mes).catch(() => {})}
                  title="Descargar PDF" className="btn-export text-xs px-2 py-1">
                  <FileDown size={14} /> PDF
                </button>
              </>
            )}
            <button onClick={onClose} className="text-gray-400 hover:text-gray-700"><X size={18} /></button>
          </div>
        </div>

        <div className="overflow-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-xs text-gray-600 sticky top-0">
              <tr>
                <th className="px-3 py-2 text-left">Fecha</th>
                <th className="px-3 py-2 text-left">Póliza</th>
                <th className="px-3 py-2 text-left">Concepto</th>
                <th className="px-3 py-2 text-right">Cargo</th>
                <th className="px-3 py-2 text-right">Abono</th>
                <th className="px-3 py-2 text-right">Saldo</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              <tr className="bg-gray-50/60">
                <td colSpan={5} className="px-3 py-1.5 text-right text-xs text-gray-500 italic">Saldo inicial</td>
                <td className="px-3 py-1.5 text-right tabular-nums text-gray-600">{mx(d?.saldoInicial ?? 0)}</td>
              </tr>
              {q.isLoading && <tr><td colSpan={6} className="px-3 py-6 text-center text-gray-500">Cargando…</td></tr>}
              {!q.isLoading && d && d.movimientos.length === 0 && (
                <tr><td colSpan={6} className="px-3 py-6 text-center text-gray-500 italic">
                  Esta cuenta no tuvo movimientos en {MESES[mes]} {anio}.
                </td></tr>
              )}
              {(d?.movimientos || []).map((m: any, i: number) => (
                <tr key={i} className="hover:bg-sky-50 cursor-pointer"
                  onDoubleClick={() => abrirPoliza(m.entry_id)}
                  title="Doble clic para abrir la póliza en edición">
                  <td className="px-3 py-1 text-xs text-gray-600 whitespace-nowrap">
                    {new Date(m.fecha + 'T12:00:00').toLocaleDateString('es-MX')}
                  </td>
                  <td className="px-3 py-1">
                    <button onClick={(e) => { e.stopPropagation(); abrirPoliza(m.entry_id); }}
                      className="text-sky-600 hover:text-sky-800 hover:underline font-medium">
                      #{m.folio}
                    </button>
                  </td>
                  <td className="px-3 py-1 text-gray-700">
                    <span className="truncate block max-w-md">{m.linea_concepto || m.poliza_concepto || '—'}</span>
                  </td>
                  <td className="px-3 py-1 text-right tabular-nums">{m.cargo > 0 ? mx(m.cargo) : ''}</td>
                  <td className="px-3 py-1 text-right tabular-nums">{m.abono > 0 ? mx(m.abono) : ''}</td>
                  <td className="px-3 py-1 text-right tabular-nums text-gray-600">{mx(m.saldo)}</td>
                </tr>
              ))}
            </tbody>
            {d && (
              <tfoot>
                <tr className="bg-gray-100 font-semibold border-t">
                  <td colSpan={3} className="px-3 py-2 text-right">Sumas del mes</td>
                  <td className="px-3 py-2 text-right tabular-nums">{mx(d.totalCargos)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{mx(d.totalAbonos)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{mx(d.saldoFinal)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   SITUACIÓN FINANCIERA — B-6
   ═══════════════════════════════════════════════════════════════════════════ */

export function SituacionFinancieraPage() {
  return (
    <MarcoEstado titulo="Estado de situación financiera" norma="B-6"
      descripcion="Lo que la empresa tiene, lo que debe y lo que es de los socios, a la fecha de corte."
      descargas={{ excel: (a, m) => api.descargarSituacion(a, m, 'excel'), pdf: (a, m) => api.descargarSituacion(a, m, 'pdf'), anual: (a) => api.descargarReporteAnual(a, 'situacion') }}>
      {(d) => (
        <>
          <Cuadre ok={d.situacionFinanciera.cuadra}
            texto={d.situacionFinanciera.cuadra
              ? `El balance cuadra: activo ${mx(d.situacionFinanciera.activoTotal)} = pasivo más capital.`
              : `No cuadra por ${mx(d.situacionFinanciera.diferencia)}.`} />
          <div className="grid lg:grid-cols-2 gap-4">
            <div className="space-y-4">
              <SeccionBalance s={d.situacionFinanciera.activoCirculante} />
              <SeccionBalance s={d.situacionFinanciera.activoNoCirculante} />
              <Total etiqueta="ACTIVO TOTAL" valor={d.situacionFinanciera.activoTotal} fuerte />
            </div>
            <div className="space-y-4">
              <SeccionBalance s={d.situacionFinanciera.pasivoCorto} />
              <SeccionBalance s={d.situacionFinanciera.pasivoLargo} />
              <Total etiqueta="Pasivo total" valor={d.situacionFinanciera.pasivoTotal} />
              <SeccionBalance s={d.situacionFinanciera.capital} />
              <Total etiqueta="PASIVO + CAPITAL"
                valor={d.situacionFinanciera.pasivoTotal + d.situacionFinanciera.capitalTotal} fuerte />
            </div>
          </div>
        </>
      )}
    </MarcoEstado>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   RESULTADO INTEGRAL — B-3
   ═══════════════════════════════════════════════════════════════════════════ */

const SUBTOTALES = ['INGRESOS_NETOS', 'UTILIDAD_BRUTA', 'UTILIDAD_OPERACION', 'UAI', 'UTILIDAD_NETA'];

export function ResultadoIntegralPage() {
  return (
    <MarcoEstado titulo="Estado de resultado integral" norma="B-3"
      descripcion="Cómo se llegó del ingreso del periodo a la utilidad, renglón por renglón."
      descargas={{ excel: (a, m) => api.descargarResultados(a, m, 'excel'), pdf: (a, m) => api.descargarResultados(a, m, 'pdf'), anual: (a) => api.descargarReporteAnual(a, 'resultados') }}>
      {(d) => (
        <div className="bg-white rounded-lg shadow border overflow-hidden max-w-3xl">
          <table className="w-full text-sm">
            <tbody className="divide-y">
              {d.resultadoIntegral.renglones
                .filter((x: any) => Math.abs(x.importe) >= 1 || SUBTOTALES.includes(x.clave))
                .map((x: any) => {
                  const st = SUBTOTALES.includes(x.clave);
                  return (
                    <tr key={x.clave} className={st ? 'bg-gray-50 font-semibold' : ''}>
                      <td className={`px-4 py-1.5 ${st ? '' : 'pl-8'}`}>
                        {x.nombre}
                        {x.codigos && (
                          <span className="ml-2 text-[10px] text-gray-400 font-mono">{x.codigos}</span>
                        )}
                      </td>
                      <td className={`px-4 py-1.5 text-right tabular-nums whitespace-nowrap ${
                        x.importe < 0 ? 'text-rose-700' : 'text-gray-900'}`}>{mx(x.importe)}</td>
                      <td className="px-3 py-1.5 text-right text-xs text-gray-400 w-16">
                        {pct(x.vertical)}
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
          {d.resultadoIntegral.diferenciaCon305 !== null
            && Math.abs(d.resultadoIntegral.diferenciaCon305) > 1 && (
            <p className="px-4 py-2 text-xs text-amber-800 bg-amber-50 border-t">
              La utilidad calculada no coincide con la cuenta 305 de la balanza
              ({mx(d.resultadoIntegral.resultadoSegun305)}).
              Diferencia: {mx(d.resultadoIntegral.diferenciaCon305)}.
            </p>
          )}
        </div>
      )}
    </MarcoEstado>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   ESTADO DE RESULTADOS — el clásico: ingresos − costos y gastos = utilidad neta
   ═══════════════════════════════════════════════════════════════════════════ */

export function EstadoResultadosPage() {
  return (
    <MarcoEstado titulo="Estado de resultados" norma="B-3"
      descripcion="Ingresos menos costos y gastos, hasta la utilidad neta. En diciembre son del ejercicio completo (acumulado ene-dic)."
      descargas={{ excel: (a, m) => api.descargarResultados(a, m, 'excel'), pdf: (a, m) => api.descargarResultados(a, m, 'pdf'), anual: (a) => api.descargarReporteAnual(a, 'resultados') }}>
      {(d) => {
        const renglones: any[] = d.resultadoIntegral?.renglones || [];
        const iNeta = renglones.findIndex((x: any) => x.clave === 'UTILIDAD_NETA');
        const lista = iNeta >= 0 ? renglones.slice(0, iNeta + 1) : renglones;
        return (
          <div className="bg-white rounded-lg shadow border overflow-hidden max-w-3xl">
            <table className="w-full text-sm">
              <tbody className="divide-y">
                {lista
                  .filter((x: any) => Math.abs(x.importe) >= 1 || SUBTOTALES.includes(x.clave))
                  .map((x: any) => {
                    const st = SUBTOTALES.includes(x.clave);
                    return (
                      <tr key={x.clave} className={st ? 'bg-gray-50 font-semibold' : ''}>
                        <td className={`px-4 py-1.5 ${st ? '' : 'pl-8'}`}>{x.nombre}</td>
                        <td className={`px-4 py-1.5 text-right tabular-nums whitespace-nowrap ${x.importe < 0 ? 'text-rose-700' : 'text-gray-900'}`}>{mx(x.importe)}</td>
                        <td className="px-3 py-1.5 text-right text-xs text-gray-400 w-16">{pct(x.vertical)}</td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        );
      }}
    </MarcoEstado>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   FLUJOS DE EFECTIVO — B-2
   ═══════════════════════════════════════════════════════════════════════════ */

export function FlujoEfectivoPage() {
  return (
    <MarcoEstado titulo="Estado de flujos de efectivo" norma="B-2"
      descripcion="De dónde salió y a dónde se fue el efectivo, por método indirecto."
      descargas={{ excel: (a, m) => api.descargarFlujo(a, m, 'excel'), pdf: (a, m) => api.descargarFlujo(a, m, 'pdf'), anual: (a) => api.descargarReporteAnual(a, 'flujo') }}>
      {(d) => {
        const f = d.flujoEfectivo;
        if (!f.disponible) return <NoDisponible motivo={f.motivo} />;
        return (
          <>
            <Cuadre ok={f.concilia}
              texto={f.concilia
                ? `Concilia: los tres flujos suman ${mx(f.incrementoNeto)} y el efectivo ` +
                  `pasó de ${mx(f.efectivoInicial)} a ${mx(f.efectivoFinal)}.`
                : `No concilia por ${mx(f.diferencia)}: falta alguna partida.`} />
            <div className="space-y-4 max-w-3xl">
              <ListaRubros titulo="Actividades de operación" rubros={f.operacion}
                total={f.flujoOperacion} etiquetaTotal="Flujo de operación" />
              <ListaRubros titulo="Actividades de inversión" rubros={f.inversion}
                total={f.flujoInversion} etiquetaTotal="Flujo de inversión" />
              <ListaRubros titulo="Actividades de financiamiento" rubros={f.financiamiento}
                total={f.flujoFinanciamiento} etiquetaTotal="Flujo de financiamiento" />
              <Total etiqueta="INCREMENTO NETO DE EFECTIVO" valor={f.incrementoNeto} fuerte />
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div className="bg-gray-50 rounded px-4 py-2 flex justify-between">
                  <span>Efectivo al inicio</span>
                  <span className="tabular-nums font-medium">{mx(f.efectivoInicial)}</span>
                </div>
                <div className="bg-gray-50 rounded px-4 py-2 flex justify-between">
                  <span>Efectivo al final</span>
                  <span className="tabular-nums font-medium">{mx(f.efectivoFinal)}</span>
                </div>
              </div>
            </div>
          </>
        );
      }}
    </MarcoEstado>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   CAMBIOS EN EL CAPITAL CONTABLE — B-4
   ═══════════════════════════════════════════════════════════════════════════ */

export function CambiosCapitalPage() {
  return (
    <MarcoEstado titulo="Estado de cambios en el capital contable" norma="B-4"
      descripcion="Cómo se movió el capital de los socios entre el inicio y el fin del periodo."
      descargas={{ excel: (a, m) => api.descargarCambios(a, m, 'excel'), pdf: (a, m) => api.descargarCambios(a, m, 'pdf'), anual: (a) => api.descargarReporteAnual(a, 'capital') }}>
      {(d) => {
        const c = d.cambiosCapital;
        return (
          <>
            {!c.disponible && <NoDisponible motivo={c.motivo} />}
            <div className="bg-white rounded-lg shadow border overflow-x-auto max-w-5xl">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-xs text-gray-600">
                  <tr>
                    <th className="px-4 py-2 text-left">Concepto</th>
                    {c.columnas.map((col: string) => (
                      <th key={col} className="px-3 py-2 text-right whitespace-nowrap">{col}</th>
                    ))}
                    <th className="px-4 py-2 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {c.renglones.map((r: any, i: number) => (
                    <tr key={i} className={r.esSaldo ? 'bg-gray-50 font-semibold' : ''}>
                      <td className="px-4 py-2">{r.concepto}</td>
                      {r.valores.map((v: number, j: number) => (
                        <td key={j} className={`px-3 py-2 text-right tabular-nums ${
                          v < 0 ? 'text-rose-700' : ''}`}>{mx(v)}</td>
                      ))}
                      <td className="px-4 py-2 text-right tabular-nums">{mx(r.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {c.reservaLegal && (
              <div className={`rounded border px-4 py-3 text-sm max-w-2xl ${
                c.reservaLegal.falta > 0
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-900'}`}>
                <p className="font-semibold flex items-center gap-2">
                  {c.reservaLegal.falta > 0 ? <AlertTriangle size={15} /> : <CheckCircle2 size={15} />}
                  Reserva legal
                </p>
                <p className="mt-1">
                  Hay {mx(c.reservaLegal.hay)} y el mínimo del 20% del capital social son{' '}
                  {mx(c.reservaLegal.minimo)}.
                  {c.reservaLegal.falta > 0
                    ? ` Falta ${mx(c.reservaLegal.falta)}: hay que seguir separando el 5% de cada utilidad (LGSM Art. 20).`
                    : ' Ya se alcanzó el mínimo de ley.'}
                </p>
              </div>
            )}
          </>
        );
      }}
    </MarcoEstado>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   RAZONES Y ANÁLISIS
   ═══════════════════════════════════════════════════════════════════════════ */

const COLOR: Record<string, string> = {
  VERDE: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  AMBAR: 'bg-amber-100 text-amber-800 border-amber-200',
  ROJO: 'bg-rose-100 text-rose-800 border-rose-200',
  SIN_DATO: 'bg-gray-100 text-gray-600 border-gray-200',
};

export function RazonesPage() {
  const [tab, setTab] = useState<'razones' | 'horizontal' | 'nif'>('razones');
  return (
    <MarcoEstado titulo="Razones y análisis"
      descripcion="Liquidez, apalancamiento, rotaciones y rentabilidad, con las cifras que las sostienen."
      descargas={{ excel: (a, m) => api.descargarRazones(a, m, 'excel'), pdf: (a, m) => api.descargarRazones(a, m, 'pdf'), anual: (a) => api.descargarReporteAnual(a, 'razones') }}>
      {(d) => (
        <>
          <div className="flex gap-1.5 flex-wrap">
            {([['razones', 'Razones'],
               ['horizontal', 'Comparativo con el mes anterior'],
               ['nif', `NIF${d.nif.noCumple ? ` (${d.nif.noCumple})` : ''}`]] as Array<[string, string]>)
              .map(([k, t], i) => (
              <button key={k} onClick={() => setTab(k as any)}
                className={claseOpcion(i, tab === k)}>{t}</button>
            ))}
          </div>

          {tab === 'razones' && (
            <div className="grid md:grid-cols-2 gap-3">
              {d.razones.map((z: any) => (
                <div key={z.clave} className={`rounded-lg border p-3 ${COLOR[z.semaforo]}`}>
                  <div className="flex items-baseline justify-between gap-2">
                    <h4 className="font-semibold text-sm">{z.nombre}</h4>
                    <span className="text-lg font-bold tabular-nums whitespace-nowrap">
                      {z.valor === null ? '—'
                        : z.unidad === 'PORCENTAJE' ? `${z.valor.toFixed(2)}%`
                        : z.unidad === 'PESOS' ? mx(z.valor)
                        : z.unidad === 'DIAS' ? `${Math.round(z.valor)} d`
                        : z.valor.toFixed(2)}
                    </span>
                  </div>
                  <p className="text-[11px] opacity-75 font-mono mt-0.5">{z.formula}</p>
                  <p className="text-xs mt-1.5">{z.interpretacion}</p>
                  <p className="text-[10px] opacity-70 mt-1.5 font-mono break-words">
                    {Object.entries(z.base).map(([k, v]: any) =>
                      `${k}: ${typeof v === 'number' ? v.toLocaleString('es-MX') : v}`).join(' · ')}
                  </p>
                  {z.referencia && (
                    <p className="text-[10px] opacity-70 mt-1">Referencia: {z.referencia}</p>
                  )}
                </div>
              ))}
            </div>
          )}

          {tab === 'horizontal' && (
            d.horizontal ? (
              <div className="bg-white rounded-lg shadow border overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 text-xs text-gray-600">
                    <tr>
                      <th className="px-4 py-2 text-left">Rubro</th>
                      <th className="px-4 py-2 text-right">Este mes</th>
                      <th className="px-4 py-2 text-right">Mes anterior</th>
                      <th className="px-4 py-2 text-right">Variación</th>
                      <th className="px-4 py-2 text-right">%</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {d.horizontal.map((f: any) => (
                      <tr key={f.clave} className={f.alerta ? 'bg-amber-50/60' : ''}>
                        <td className="px-4 py-1.5">
                          {f.alerta && <TrendingUp size={12} className="inline mr-1 text-amber-600" />}
                          {f.nombre}
                        </td>
                        <td className="px-4 py-1.5 text-right tabular-nums">{mx(f.actual)}</td>
                        <td className="px-4 py-1.5 text-right tabular-nums text-gray-500">{mx(f.anterior)}</td>
                        <td className={`px-4 py-1.5 text-right tabular-nums ${
                          f.variacion < 0 ? 'text-rose-700' : 'text-emerald-700'}`}>{mx(f.variacion)}</td>
                        <td className="px-4 py-1.5 text-right text-xs text-gray-500">
                          {f.variacionPct === null ? '—' : `${f.variacionPct.toFixed(1)}%`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="px-4 py-2 text-[11px] text-gray-500 border-t">
                  Se marca alerta cuando la variación pasa el 20% <b>y</b> supera $500,000.
                  Sólo con el porcentaje, un rubro que va de $100 a $200 sale como +100% y
                  entierra al que se movió medio millón.
                </p>
              </div>
            ) : (
              <NoDisponible motivo="Falta el mes anterior para comparar. Cárgalo en Periodos." />
            )
          )}

          {tab === 'nif' && (
            <div className="space-y-2 max-w-4xl">
              {d.nif.hallazgos.map((h: any, i: number) => (
                <div key={i} className={`rounded border p-3 ${
                  h.estado === 'NO_CUMPLE' ? 'border-rose-200 bg-rose-50/50'
                  : h.estado === 'REQUIERE_REVISION' ? 'border-amber-200 bg-amber-50/40'
                  : 'border-emerald-200 bg-emerald-50/30'}`}>
                  <h4 className="text-sm font-semibold text-gray-900">
                    <span className="font-mono text-xs px-1.5 py-0.5 rounded bg-teal-100 text-teal-800 mr-2">
                      {h.norma}
                    </span>{h.titulo}
                  </h4>
                  <p className="text-sm text-gray-700 mt-1">{h.mensaje}</p>
                  {h.estado !== 'CUMPLE' && (
                    <>
                      <p className="text-xs text-gray-600 mt-1.5"><b>Qué exige:</b> {h.queExige}</p>
                      <p className="text-xs text-gray-600 mt-0.5"><b>Si no:</b> {h.consecuencia}</p>
                    </>
                  )}
                </div>
              ))}
              {!d.nif.hallazgos.length && (
                <p className="text-sm text-gray-500 flex items-center gap-2">
                  <Info size={14} /> Ninguna regla NIF aplicable a estos saldos.
                </p>
              )}
            </div>
          )}
        </>
      )}
    </MarcoEstado>
  );
}
