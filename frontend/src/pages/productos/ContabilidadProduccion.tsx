/**
 * Producción → Contabilización (fase 7).
 *
 *   Órdenes por contabilizar — cada orden CERRADA hace su póliza sola al cerrar.
 *       Si faltaba una cuenta o su mes estaba cerrado, espera aquí con el motivo.
 *   Costo de ventas — lo fabricado que se vendió en un mes terminado.
 *   Puentes del mes — mano de obra y máquina/energía aplicadas contra lo real;
 *       «Saldar» deja el puente en cero contra la cuenta de gasto elegida.
 *   Cuadre — orden por orden: póliza = orden = kardex.
 *
 * Todo es dinero: sin «ver costos» no hay nada que enseñar.
 * Las cuentas se eligen en Contabilidad → Asignación de cuentas → Producción.
 */
import { Fragment, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Calculator, CheckCircle2, AlertTriangle, Loader2, XCircle, Eye, FileSpreadsheet } from 'lucide-react';
import api from '@/services/api';
import { avisar, confirmar } from '@/utils/avisos';
import { claseOpcion } from '@/utils/coloresOpciones';
import { EnlacesRelacionados } from '@/components/EnlacesRelacionados';
import { CAP, useCapacidades } from '@/utils/capacidades';
import { rutaOrden } from '@/utils/pantallasProduccion';

const TABS = ['Órdenes por contabilizar', 'Costo de ventas', 'Puentes del mes', 'Cuadre'] as const;
type Tab = typeof TABS[number];
const MESES = ['', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto',
  'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const RUTA_CUENTAS = '/contabilidad/asignacion?pestana=produccion';

const dinero = (v: any) => (v == null ? '—'
  : Number(v).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' }));
const cifra = (v: any) => Number(v ?? 0).toLocaleString('es-MX', { maximumFractionDigits: 6 });
const mensajeDe = (e: any): string => e?.response?.data?.message || e?.message || 'No se pudo.';

export function ContabilidadProduccionPage() {
  const [tab, setTab] = useState<Tab>(TABS[0]);
  const hoy = new Date();
  const [anio, setAnio] = useState(hoy.getFullYear());
  const [mes, setMes] = useState(hoy.getMonth() + 1);
  const { puede, cargando } = useCapacidades();
  const anios = Array.from({ length: 6 }, (_, i) => hoy.getFullYear() - i);
  const [bajando, setBajando] = useState(false);
  const bajarPapel = async () => {
    setBajando(true);
    try { await api.papelTrabajoProduccion(anio, mes); }
    catch (e) { avisar(mensajeDe(e)); } finally { setBajando(false); }
  };

  return (
    <div className="p-6 max-w-[1200px] mx-auto">
      <div className="flex items-center gap-3 mb-1">
        <Calculator className="w-7 h-7 text-amber-600" />
        <h1 className="text-2xl font-bold">Contabilización de producción</h1>
      </div>
      <p className="text-sm text-gray-600 mb-2">
        Cada orden hace <strong>una póliza al cerrarse</strong>: material, mano de obra, máquina y energía,
        lo que entró al almacén, la merma anormal y la variación. Las cuentas las eliges tú en{' '}
        <Link to={RUTA_CUENTAS} className="text-blue-700 underline">Asignación de cuentas → Producción</Link>.
      </p>
      <EnlacesRelacionados a={['ordenes', 'manoObra', 'kardex']} className="mb-5" />

      {cargando ? <Loader2 className="w-5 h-5 animate-spin text-gray-400" /> : !puede(CAP.prodCostos) ? (
        <p className="text-sm bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-700">
          Aquí todo son importes. Para verlos pide a tu administrador la capacidad
          {' '}<strong>«Producción: ver costos, tarifas e importes»</strong> en Usuarios → Permisos.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 justify-between mb-5">
            <div className="flex flex-wrap gap-1">
              {TABS.map((t, i) => (
                <button key={t} onClick={() => setTab(t)} className={claseOpcion(i, tab === t)}>{t}</button>
              ))}
            </div>
            {tab !== TABS[0] && (
              <div className="flex items-center gap-2 text-sm">
                <span className="text-xs text-gray-500">Mes:</span>
                <select value={mes} onChange={(e) => setMes(Number(e.target.value))} className="input py-1.5 text-sm">
                  {MESES.slice(1).map((m, i) => <option key={i + 1} value={i + 1}>{m}</option>)}
                </select>
                <select value={anio} onChange={(e) => setAnio(Number(e.target.value))} className="input py-1.5 text-sm w-24">
                  {anios.map((a) => <option key={a} value={a}>{a}</option>)}
                </select>
                <button onClick={bajarPapel} disabled={bajando}
                  title="Excel del mes con cada cifra de NEXO junto a su fórmula a mano, para cuadrar el piloto"
                  className="inline-flex items-center gap-1.5 border px-3 py-1.5 rounded-lg text-sm font-medium disabled:opacity-40 border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100">
                  <FileSpreadsheet className="w-4 h-4" /> {bajando ? 'Generando…' : 'Papel de trabajo'}
                </button>
              </div>
            )}
          </div>
          {tab === 'Órdenes por contabilizar' && <Pendientes />}
          {tab === 'Costo de ventas' && <CostoVentas anio={anio} mes={mes} />}
          {tab === 'Puentes del mes' && <Puentes anio={anio} mes={mes} />}
          {tab === 'Cuadre' && <Cuadre anio={anio} mes={mes} />}
        </>
      )}
    </div>
  );
}

function Cargando() {
  return <div className="flex items-center gap-2 text-gray-500 py-8"><Loader2 className="w-4 h-4 animate-spin" /> Cargando…</div>;
}
function NoCargo({ error }: { error: any }) {
  return (
    <div className="flex items-start gap-2 bg-rose-50 border border-rose-200 rounded p-3 text-sm">
      <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" /><span>{mensajeDe(error)}</span>
    </div>
  );
}
function Marca({ ok }: { ok: boolean }) {
  return ok ? <CheckCircle2 className="w-4 h-4 text-emerald-600 inline" /> : <XCircle className="w-4 h-4 text-rose-600 inline" />;
}

// ===========================================================================
// ÓRDENES POR CONTABILIZAR
// ===========================================================================

function Pendientes() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['prod-polizas-pendientes'], queryFn: () => api.polizasProduccionPendientes() });
  const [abierta, setAbierta] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  if (q.isLoading) return <Cargando />;
  if (q.error) return <NoCargo error={q.error} />;
  const filas: any[] = q.data?.data || [];
  const listas = filas.filter((f) => f.lista).length;

  const contabilizar = async () => {
    if (!(await confirmar(`¿Contabilizar ${listas} orden(es)?\n\nCada una hace su póliza con la fecha en que se cerró.`))) return;
    setOcupado(true);
    try {
      const r = await api.contabilizarProduccionPendientes();
      const d = r.data;
      avisar(`${d.hechas.length} póliza(s) asentada(s).`
        + (d.pendientes.length ? `\n\nSiguen esperando ${d.pendientes.length}:\n`
          + d.pendientes.map((p: any) => `${p.folio}: ${p.motivo}`).join('\n') : ''));
      await qc.invalidateQueries({ queryKey: ['prod-polizas-pendientes'] });
    } catch (e) { avisar(mensajeDe(e)); } finally { setOcupado(false); }
  };

  if (filas.length === 0) {
    return (
      <p className="flex items-center gap-2 text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
        <CheckCircle2 className="w-4 h-4" /> Todas las órdenes cerradas tienen su póliza.
      </p>
    );
  }
  return (
    <div>
      <div className="flex items-center justify-between mb-3 gap-2 flex-wrap">
        <p className="text-sm text-gray-600">
          Órdenes cerradas que todavía no tienen póliza. La orden está cerrada y su costo no cambia:
          sólo falta asentarla.
        </p>
        <button onClick={contabilizar} disabled={!listas || ocupado} className="btn-primary text-sm disabled:opacity-50">
          {ocupado ? 'Contabilizando…' : `Contabilizar las listas (${listas})`}
        </button>
      </div>
      <div className="bg-white rounded-lg shadow border overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-gray-600 text-xs">
            <tr><th className="px-3 py-2 text-left">Orden</th><th className="px-3 py-2 text-left">Cerrada</th>
              <th className="px-3 py-2 text-left">Producto</th><th className="px-3 py-2 text-right">Costo</th>
              <th className="px-3 py-2 text-left">Estado</th><th className="px-3 py-2"></th></tr>
          </thead>
          <tbody className="divide-y">
            {filas.map((f) => (
              <Fragment key={f.id}>
                <tr>
                  <td className="px-3 py-2 font-mono whitespace-nowrap"><Link to={rutaOrden(f.id)} className="text-blue-700 underline">{f.folio}</Link></td>
                  <td className="px-3 py-2">{f.fecha}</td>
                  <td className="px-3 py-2">{f.producto}</td>
                  <td className="px-3 py-2 text-right">{dinero(f.costoReal)}</td>
                  <td className="px-3 py-2">
                    {f.lista
                      ? <span className="text-emerald-700">Lista para contabilizar</span>
                      : <span className="text-amber-800">{f.motivo}{/Falta asignar/.test(f.motivo) && (
                        <> · <Link to={RUTA_CUENTAS} className="text-blue-700 underline">asignar</Link></>)}</span>}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <button onClick={() => setAbierta(abierta === f.id ? null : f.id)}
                      className="inline-flex items-center gap-1 text-xs text-blue-700 hover:underline">
                      <Eye className="w-3.5 h-3.5" /> {abierta === f.id ? 'Ocultar' : 'Ver la póliza'}
                    </button>
                  </td>
                </tr>
                {abierta === f.id && (
                  <tr><td colSpan={6} className="bg-gray-50 px-3 py-2"><Asiento ordenId={f.id} /></td></tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Asiento({ ordenId }: { ordenId: string }) {
  const q = useQuery({ queryKey: ['prod-asiento', ordenId], queryFn: () => api.asientoOrdenProduccion(ordenId) });
  if (q.isLoading) return <Cargando />;
  if (q.error) return <NoCargo error={q.error} />;
  const rs: any[] = q.data?.data || [];
  const t = rs.reduce((s, r) => ({ c: s.c + Number(r.cargo), a: s.a + Number(r.abono) }), { c: 0, a: 0 });
  return (
    <table className="w-full text-xs">
      <thead className="text-gray-500"><tr>
        <th className="text-left py-1">Papel</th><th className="text-left py-1">Cuenta</th>
        <th className="text-left py-1">Concepto</th><th className="text-right py-1">Cargo</th><th className="text-right py-1">Abono</th>
      </tr></thead>
      <tbody>
        {rs.map((r, i) => (
          <tr key={i}>
            <td className="py-0.5">{r.papel}</td>
            <td className="py-0.5">{r.cuenta ? `${r.cuenta.codigo} ${r.cuenta.nombre}` : <span className="text-rose-600">sin cuenta</span>}</td>
            <td className="py-0.5 text-gray-600">{r.concepto}</td>
            <td className="py-0.5 text-right">{Number(r.cargo) ? dinero(r.cargo) : ''}</td>
            <td className="py-0.5 text-right">{Number(r.abono) ? dinero(r.abono) : ''}</td>
          </tr>
        ))}
        <tr className="font-semibold border-t"><td colSpan={3} className="py-1">Sumas</td>
          <td className="py-1 text-right">{dinero(t.c)}</td><td className="py-1 text-right">{dinero(t.a)}</td></tr>
      </tbody>
    </table>
  );
}

// ===========================================================================
// COSTO DE VENTAS
// ===========================================================================

function CostoVentas({ anio, mes }: { anio: number; mes: number }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['prod-costo-ventas', anio, mes], queryFn: () => api.costoVentasProduccion(anio, mes) });
  const [ocupado, setOcupado] = useState(false);
  if (q.isLoading) return <Cargando />;
  if (q.error) return <NoCargo error={q.error} />;
  const d = q.data?.data;
  const sinCosto = d.productos.reduce((s: number, p: any) => s + p.sinCosto, 0);
  const ajusteNeto = (Number(d.ajustes.salidas) - Number(d.ajustes.entradas)).toFixed(2);
  const hayAlgo = Number(d.total) !== 0 || Number(ajusteNeto) !== 0;

  const contabilizar = async () => {
    if (!(await confirmar(`¿Contabilizar el costo de ventas de lo fabricado de ${d.periodo}?\n\n`
      + `Costo de ventas ${dinero(d.total)} y ajustes de almacén ${dinero(ajusteNeto)}, contra terminados. `
      + 'Se hace una sola vez por mes.'))) return;
    setOcupado(true);
    try {
      const r = await api.contabilizarCostoVentasProduccion(anio, mes);
      avisar(r.data.estado === 'HECHA' ? `Póliza ${r.data.folio} asentada.` : r.data.motivo || `Ya estaba: póliza ${r.data.folio}.`);
      await qc.invalidateQueries({ queryKey: ['prod-costo-ventas', anio, mes] });
    } catch (e) { avisar(mensajeDe(e)); } finally { setOcupado(false); }
  };

  return (
    <div>
      <p className="text-sm text-gray-600 mb-3">
        Las salidas por venta de lo <strong>fabricado</strong> en {d.periodo}, menos sus devoluciones, al costo del kardex.
        Lo de reventa no entra: su costo de ventas se lleva como siempre. Lo fabricado que salió del almacén
        <strong> sin venderse</strong> (ajuste, merma, robo, dañado), menos lo que entró por ajuste, va a la cuenta de
        ajustes de terminados en la misma póliza.
      </p>
      {sinCosto > 0 && (
        <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2 mb-3">
          {sinCosto} movimiento(s) del kardex no traen costo y cuentan en cero. Revisa el kardex de esos productos.
        </p>
      )}
      <div className="bg-white rounded-lg shadow border overflow-x-auto mb-3">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-gray-600 text-xs"><tr>
            <th className="px-3 py-2 text-left">Producto</th><th className="px-3 py-2 text-right">Vendido</th>
            <th className="px-3 py-2 text-right">Devuelto</th><th className="px-3 py-2 text-right">Costo de ventas</th>
            <th className="px-3 py-2 text-right">Salió sin venderse</th><th className="px-3 py-2 text-right">Entró por ajuste</th>
          </tr></thead>
          <tbody className="divide-y">
            {d.productos.length === 0 && (
              <tr><td colSpan={6} className="px-3 py-4 text-center text-gray-500">En {d.periodo} no se vendió ni se ajustó nada fabricado.</td></tr>
            )}
            {d.productos.map((p: any) => (
              <tr key={p.productId}>
                <td className="px-3 py-2">{p.producto}</td><td className="px-3 py-2 text-right">{cifra(p.vendido)}</td>
                <td className="px-3 py-2 text-right">{cifra(p.devuelto)}</td><td className="px-3 py-2 text-right">{dinero(p.costo)}</td>
                <td className="px-3 py-2 text-right">{dinero(p.ajusteSalidas)}</td>
                <td className="px-3 py-2 text-right">{dinero(p.ajusteEntradas)}</td>
              </tr>
            ))}
            <tr className="font-semibold bg-gray-50"><td colSpan={3} className="px-3 py-2">Total</td>
              <td className="px-3 py-2 text-right">{dinero(d.total)}</td>
              <td className="px-3 py-2 text-right">{dinero(d.ajustes.salidas)}</td>
              <td className="px-3 py-2 text-right">{dinero(d.ajustes.entradas)}</td></tr>
          </tbody>
        </table>
      </div>
      {d.poliza ? (
        <p className="flex items-center gap-2 text-sm text-emerald-800"><CheckCircle2 className="w-4 h-4" />
          Contabilizado: póliza {d.poliza.folio} por {dinero(d.poliza.importe)}.</p>
      ) : !d.mesTerminado ? (
        <p className="text-sm text-gray-600">{d.periodo} no ha terminado: se contabiliza a partir del día 1 siguiente.</p>
      ) : (
        <button onClick={contabilizar} disabled={ocupado || !hayAlgo} className="btn-primary text-sm disabled:opacity-50">
          {ocupado ? 'Contabilizando…' : `Contabilizar ${d.periodo}`}
        </button>
      )}
    </div>
  );
}

// ===========================================================================
// PUENTES
// ===========================================================================

function Puentes({ anio, mes }: { anio: number; mes: number }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['prod-puentes', anio, mes], queryFn: () => api.conciliacionPuentesProduccion(anio, mes) });
  const [ocupado, setOcupado] = useState('');
  if (q.isLoading) return <Cargando />;
  if (q.error) return <NoCargo error={q.error} />;
  const d = q.data?.data;

  const saldar = async (p: any) => {
    if (!(await confirmar(`¿Saldar el puente de ${p.nombre} de ${d.periodo}?\n\n`
      + `Se carga al puente y se abona a ${p.cuentaGasto?.codigo} ${p.cuentaGasto?.nombre} por ${dinero(p.saldoAlCierre)}. `
      + 'El puente queda en cero.'))) return;
    setOcupado(p.puente);
    try {
      const r = await api.saldarPuenteProduccion(anio, mes, p.puente);
      avisar(r.data.estado === 'HECHA' ? `Póliza ${r.data.folio} asentada. El puente quedó en cero.`
        : r.data.motivo || `Ya estaba: póliza ${r.data.folio}.`);
      await qc.invalidateQueries({ queryKey: ['prod-puentes', anio, mes] });
    } catch (e) { avisar(mensajeDe(e)); } finally { setOcupado(''); }
  };

  return (
    <div>
      <p className="text-sm text-gray-600 mb-3">
        La nómina y la depreciación ya cargaron su gasto. La producción abonó a un <strong>puente</strong> lo que pasó
        al producto. Saldar el puente le resta ese importe al gasto: lo que quede en el gasto es lo que la producción
        <strong> no absorbió</strong> (tiempo ocioso), a la vista.
      </p>
      <div className="grid md:grid-cols-2 gap-4">
        {d.puentes.map((p: any) => {
          const noAbs = Number(p.noAbsorbido);
          const saldo = Number(p.saldoAlCierre);
          const puedeSaldar = d.mesTerminado && !d.periodoCerrado && !p.faltan.length && saldo !== 0 && !p.poliza;
          return (
            <div key={p.puente} className="border rounded-lg p-4 bg-white">
              <h3 className="font-semibold mb-2">{p.nombre[0].toUpperCase() + p.nombre.slice(1)}</h3>
              <dl className="text-sm grid grid-cols-2 gap-y-1">
                <dt className="text-gray-600">Aplicado en {MESES[mes].toLowerCase()}</dt><dd className="text-right">{dinero(p.aplicadoMes)}</dd>
                <dt className="text-gray-600">{p.puente === 'MO' ? 'Nómina cerrada de la gente ligada' : 'Depreciación de máquinas + energía'}</dt>
                <dd className="text-right">{dinero(p.real)}</dd>
                <dt className="text-gray-600">{noAbs >= 0 ? 'No absorbido (se queda en el gasto)' : 'Aplicado DE MÁS'}</dt>
                <dd className={`text-right ${noAbs < 0 ? 'text-amber-700' : ''}`}>{dinero(Math.abs(noAbs))}</dd>
                <dt className="text-gray-600 font-medium">Saldo del puente al cierre</dt>
                <dd className={`text-right font-medium ${saldo === 0 ? 'text-emerald-700' : ''}`}>{dinero(p.saldoAlCierre)}</dd>
              </dl>
              {p.puente === 'MO' && (
                <p className="text-xs text-gray-500 mt-2">
                  La tarifa de la gente lleva prestaciones y cargas patronales; la nómina de arriba son sólo percepciones
                  ({p.detalleReal.personas} persona(s) ligada(s) a un recurso). Que lo aplicado sea mayor no es por fuerza un error.
                </p>
              )}
              {p.puente === 'IND' && (
                <p className="text-xs text-gray-500 mt-2">
                  Depreciación {dinero(p.detalleReal.depreciacion)} + energía del mes (por días) {dinero(p.detalleReal.energia)}.
                </p>
              )}
              {noAbs < 0 && (
                <p className="text-xs text-amber-800 mt-2">Las órdenes cargaron más de lo que costó: revisa la tarifa.</p>
              )}
              <div className="mt-3 text-sm">
                {p.poliza ? (
                  <span className="flex items-center gap-1 text-emerald-800"><CheckCircle2 className="w-4 h-4" />
                    Saldado: póliza {p.poliza.folio} por {dinero(p.poliza.importe)}.</span>
                ) : p.faltan.length ? (
                  <span className="text-amber-800">Falta asignar: {p.faltan.map((f: any) => f.nombre).join(', ')} ·{' '}
                    <Link to={RUTA_CUENTAS} className="text-blue-700 underline">asignar</Link></span>
                ) : !d.mesTerminado ? (
                  <span className="text-gray-600">{d.periodo} no ha terminado: se salda con el mes completo.</span>
                ) : d.periodoCerrado ? (
                  <span className="text-gray-600">{d.periodo} está cerrado en contabilidad.</span>
                ) : (
                  <button onClick={() => saldar(p)} disabled={!puedeSaldar || !!ocupado} className="btn-primary text-sm disabled:opacity-50">
                    {ocupado === p.puente ? 'Saldando…' : saldo === 0 ? 'Ya está en cero' : 'Saldar el puente'}
                  </button>
                )}
              </div>
              {p.poliza && saldo !== 0 && (
                <p className="text-xs text-amber-800 mt-2">
                  Después de saldar entró otra póliza de este mes: el resto ({dinero(p.saldoAlCierre)}) lo recoge el mes siguiente.
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ===========================================================================
// CUADRE
// ===========================================================================

function Cuadre({ anio, mes }: { anio: number; mes: number }) {
  const q = useQuery({ queryKey: ['prod-cuadre', anio, mes], queryFn: () => api.cuadreProduccion(anio, mes) });
  if (q.isLoading) return <Cargando />;
  if (q.error) return <NoCargo error={q.error} />;
  const d = q.data?.data;
  const tres = (x: any) => (
    <span className="whitespace-nowrap"><Marca ok={x.cuadra} />{' '}
      {x.cuadra ? dinero(x.poliza) : <>póliza {dinero(x.poliza)} · orden {dinero(x.orden)} · kardex {dinero(x.kardex)}</>}
    </span>
  );
  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-600">
        Las órdenes cerradas en {d.periodo}: lo que dice su póliza, lo que dicen sus renglones y lo que dice el kardex.
      </p>
      <div className="bg-white rounded-lg shadow border overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-gray-600 text-xs"><tr>
            <th className="px-3 py-2 text-left">Orden</th><th className="px-3 py-2 text-left">Póliza</th>
            <th className="px-3 py-2 text-left">Material</th><th className="px-3 py-2 text-left">Entradas al almacén</th>
          </tr></thead>
          <tbody className="divide-y">
            {d.ordenes.length === 0 && (
              <tr><td colSpan={4} className="px-3 py-4 text-center text-gray-500">No se cerró ninguna orden en {d.periodo}.</td></tr>
            )}
            {d.ordenes.map((o: any) => (
              <tr key={o.id}>
                <td className="px-3 py-2 font-mono whitespace-nowrap"><Link to={rutaOrden(o.id)} className="text-blue-700 underline">{o.folio}</Link></td>
                <td className="px-3 py-2">{o.poliza ?? <span className="text-amber-700">sin póliza</span>}</td>
                <td className="px-3 py-2">{tres(o.material)}</td>
                <td className="px-3 py-2">{tres(o.terminados)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid md:grid-cols-2 gap-4 text-sm">
        <div className="border rounded-lg p-3 bg-white">
          <div className="font-medium mb-1">Producción en proceso al cierre</div>
          {d.saldoProduccionEnProceso == null ? (
            <span className="text-gray-500">Falta asignar su cuenta.</span>
          ) : (
            <span className={Number(d.saldoProduccionEnProceso) === 0 ? 'text-emerald-700' : 'text-rose-700'}>
              <Marca ok={Number(d.saldoProduccionEnProceso) === 0} /> {dinero(d.saldoProduccionEnProceso)}
              {Number(d.saldoProduccionEnProceso) !== 0 && ' — debería ser cero: alguien movió la cuenta a mano.'}
            </span>
          )}
          <p className="text-xs text-gray-500 mt-1">Cada póliza de orden la carga y la descarga completa.</p>
        </div>
        <div className="border rounded-lg p-3 bg-white">
          <div className="font-medium mb-1">Material en órdenes sin cerrar: {dinero(d.materialEnOrdenesAbiertas.total)}</div>
          <p className="text-xs text-gray-500 mb-1">
            El kardex ya lo sacó del almacén; la contabilidad lo verá cuando la orden se cierre. Es la diferencia
            esperada entre el kardex de materias primas y su cuenta.
          </p>
          {d.materialEnOrdenesAbiertas.ordenes.map((o: any) => (
            <div key={o.folio} className="text-xs flex justify-between">
              <span><span className="font-mono">{o.folio}</span> <span className="text-gray-500">({String(o.estado).replace(/_/g, ' ').toLowerCase()})</span></span>
              <span>{dinero(o.material)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
