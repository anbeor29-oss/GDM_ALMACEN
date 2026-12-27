/**
 * MANO DE OBRA Y CAPACIDAD — fase 5 del motor de producción.
 *
 * CÓMO LLEGA LA GENTE A LA ORDEN
 * El checador sabe cuántas horas estuvo cada quien, no en qué orden. El motor
 * las reparte entre las órdenes en proceso del centro de la persona, en
 * proporción al tiempo de gente que pide cada receta. El supervisor corrige lo
 * que no fue así y APLICA: hasta entonces la orden no carga nada.
 *
 * TRES REGLAS
 *  · Un día de una persona se reparte una sola vez. Para cambiarlo, se anula.
 *  · No se aplica lo que no cuadra con el checador: lo que no fue a ninguna
 *    orden se pone «sin orden», no se tira.
 *  · La tarifa se fotografía al aplicar: cambiarla después no reescribe lo hecho.
 *
 * Esta pantalla enseña la asistencia de cada persona. Por eso pide
 * «produccion:mano_obra» aun para verla, no sólo para capturar.
 */
import { Fragment, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Timer, Loader2, AlertTriangle, CheckCircle2, Info, Lock, Trash2, Ban, Plus,
} from 'lucide-react';
import api from '@/services/api';
import { avisar, confirmar } from '@/utils/avisos';
import { claseOpcion } from '@/utils/coloresOpciones';
import { CAP, useCapacidades } from '@/utils/capacidades';
import { EnlacesRelacionados } from '@/components/EnlacesRelacionados';
import ComboBuscable from '@/components/ComboBuscable';
import CampoFecha from '@/components/CampoFecha';
import { rutaOrden } from '@/utils/pantallasProduccion';

const TABS = ['Reparto de horas', 'Capacidad del mes'] as const;
type Tab = (typeof TABS)[number];

const errorDe = (e: any, otro: string) => e?.response?.data?.message || otro;
const pesos = (s: string | null | undefined) =>
  s == null ? '—' : `$${Number(s).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const horas = (s: string | null | undefined) =>
  s == null ? '—' : Number(s).toLocaleString('es-MX', { maximumFractionDigits: 4 });

const ESTADO: Record<string, string> = {
  PROPUESTO: 'bg-amber-100 text-amber-800',
  APLICADO: 'bg-emerald-100 text-emerald-800',
  ANULADO: 'bg-gray-200 text-gray-600 line-through',
};

export function ManoObraCapacidadPage() {
  const [tab, setTab] = useState<Tab>('Reparto de horas');
  const { puede, cargando } = useCapacidades();

  return (
    <div className="p-4 max-w-6xl mx-auto">
      <div className="flex items-center gap-2 mb-1">
        <Timer className="w-6 h-6 text-sky-600" />
        <h1 className="text-xl font-semibold">Mano de obra y capacidad</h1>
      </div>
      <p className="text-sm text-gray-600 mb-2">
        Las horas del checador, repartidas a las órdenes en proceso del centro de cada
        persona según el tiempo de gente de su receta. Tú corriges y aplicas; hasta
        entonces la orden no carga nada.
      </p>
      <EnlacesRelacionados a={['ordenes', 'recursos', 'recetas']} className="mb-4" />

      {cargando ? (
        <Loader2 className="w-5 h-5 animate-spin text-gray-400" />
      ) : !puede(CAP.prodManoObra) ? (
        <p className="flex items-start gap-2 text-sm bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-700">
          <Lock className="w-4 h-4 mt-0.5 shrink-0 text-slate-500" />
          <span>
            Esta pantalla enseña cuántas horas checó cada persona, por eso no se abre sólo
            con el módulo. Pide a tu administrador la capacidad
            <strong> «Producción: repartir las horas del checador»</strong> en Usuarios → Permisos.
            {' '}Los importes, además, sólo los ve quien tiene «Producción: ver costos, tarifas e importes».
          </span>
        </p>
      ) : (
        <>
          <div className="flex gap-1 mb-3">
            {TABS.map((t, i) => (
              <button key={t} onClick={() => setTab(t)} className={claseOpcion(i, tab === t)}>
                {t}
              </button>
            ))}
          </div>
          {tab === 'Reparto de horas' && <Repartos />}
          {tab === 'Capacidad del mes' && <Capacidad />}
        </>
      )}
    </div>
  );
}

// ===========================================================================

function Repartos() {
  const { data: cen } = useQuery({ queryKey: ['centros-costo'], queryFn: () => api.centrosCosto() });
  const { data, refetch } = useQuery({ queryKey: ['repartos-mano-obra'], queryFn: () => api.repartosManoObra() });
  const [centroId, setCentroId] = useState('');
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [abierto, setAbierto] = useState<string | null>(null);
  const [trabajando, setTrabajando] = useState(false);

  const productivos = ((cen?.data || []) as any[]).filter((c) => c.tipo === 'PRODUCTIVO');
  const repartos: any[] = data?.data || [];

  async function proponer() {
    if (!centroId || !desde || !hasta) {
      avisar('Elige el centro y las fechas desde y hasta.');
      return;
    }
    setTrabajando(true);
    try {
      const r = await api.proponerReparto({ centroId, desde, hasta });
      await refetch();
      setAbierto(r.data.id);
    } catch (e: any) {
      avisar(errorDe(e, 'No se pudo proponer el reparto.'));
    } finally {
      setTrabajando(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="bg-white border rounded-lg p-3">
        <h2 className="font-medium mb-2">Proponer un reparto</h2>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-sm">
            <span className="block text-gray-600 mb-1">Centro productivo</span>
            <ComboBuscable className="w-72" value={centroId} onChange={setCentroId}
              placeholder="Escribe el código o el nombre"
              opciones={productivos.map((c) => ({ valor: c.id, etiqueta: `${c.codigo} — ${c.nombre}` }))} />
          </label>
          <label className="text-sm">
            <span className="block text-gray-600 mb-1">Desde</span>
            <CampoFecha id="reparto-desde" value={desde} onChange={setDesde} />
          </label>
          <label className="text-sm">
            <span className="block text-gray-600 mb-1">Hasta</span>
            <CampoFecha id="reparto-hasta" value={hasta} onChange={setHasta} />
          </label>
          <button onClick={proponer} disabled={trabajando}
            className="px-3 py-2 rounded bg-sky-600 text-white text-sm hover:bg-sky-700 disabled:opacity-50">
            {trabajando ? <Loader2 className="w-4 h-4 animate-spin inline" /> : 'Proponer'}
          </button>
        </div>
        <p className="text-xs text-gray-500 mt-2">
          Hasta 31 días y sólo días que ya pasaron. Entran las personas del centro ligadas a
          un trabajador de nómina, y las órdenes en proceso con etapas de ese centro que pidan
          tiempo de gente.
        </p>
      </div>

      <div className="bg-white border rounded-lg overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-gray-600">
            <tr>
              <th className="text-left p-2">Centro</th>
              <th className="text-left p-2">Del</th>
              <th className="text-left p-2">Al</th>
              <th className="text-right p-2">Horas</th>
              <th className="text-right p-2">Sin orden</th>
              <th className="text-right p-2">Importe</th>
              <th className="text-left p-2">Estado</th>
            </tr>
          </thead>
          <tbody>
            {repartos.length === 0 && (
              <tr><td colSpan={7} className="p-3 text-gray-500">Todavía no hay repartos.</td></tr>
            )}
            {repartos.map((r) => (
              <Fragment key={r.id}>
                <tr onClick={() => setAbierto(abierto === r.id ? null : r.id)}
                  className={`border-t cursor-pointer hover:bg-sky-50 ${abierto === r.id ? 'bg-sky-50' : ''}`}>
                  <td className="p-2">{r.centro}</td>
                  <td className="p-2">{r.desde}</td>
                  <td className="p-2">{r.hasta}</td>
                  <td className="p-2 text-right">{horas(r.horas)}</td>
                  <td className="p-2 text-right">{horas(r.sinOrden)}</td>
                  <td className="p-2 text-right">{r.estado === 'PROPUESTO' ? '—' : pesos(r.importe)}</td>
                  <td className="p-2">
                    <span className={`px-2 py-0.5 rounded text-xs ${ESTADO[r.estado] || ''}`}>{r.estado}</span>
                  </td>
                </tr>
                {abierto === r.id && (
                  <tr><td colSpan={7} className="p-0">
                    <Detalle id={r.id} alCambiar={refetch} alQuitar={() => { setAbierto(null); refetch(); }} />
                  </td></tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Detalle({ id, alCambiar, alQuitar }: { id: string; alCambiar: () => void; alQuitar: () => void }) {
  const { data, refetch, isLoading } = useQuery({
    queryKey: ['reparto-mano-obra', id], queryFn: () => api.repartoManoObra(id),
  });
  const [trabajando, setTrabajando] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [sinOrdenDe, setSinOrdenDe] = useState<string | null>(null);
  const [horasSin, setHorasSin] = useState('');
  const r = data?.data;

  /* Persona-dia: el checador manda; los renglones se corrigen para cuadrarlo. */
  const grupos = useMemo(() => {
    const m = new Map<string, any[]>();
    for (const l of (r?.lineas || [])) {
      const k = `${l.recursoId}|${l.fecha}`;
      m.set(k, [...(m.get(k) || []), l]);
    }
    return [...m.entries()];
  }, [r]);

  if (isLoading || !r) return <div className="p-3"><Loader2 className="w-4 h-4 animate-spin" /></div>;
  const editable = r.estado === 'PROPUESTO';

  async function haz(fn: () => Promise<any>, otro: string) {
    setTrabajando(true);
    try {
      await fn();
      await refetch();
      alCambiar();
    } catch (e: any) {
      avisar(errorDe(e, otro));
    } finally {
      setTrabajando(false);
    }
  }

  const ajustar = (l: any, ordenId: string | null, valor: string) => {
    const h = valor.trim();
    if (h === '' || h === l?.horas) return;
    return haz(() => api.ajustarLineaReparto(id, {
      recursoId: l.recursoId, fecha: l.fecha, ordenId, horas: h,
    }), 'No se pudo corregir el renglón.');
  };

  async function aplicar() {
    if (!(await confirmar(`¿Aplicar ${horas(r.horas)} h a las órdenes? La tarifa de cada persona se fija `
      + 'con la de cada día, y esos días ya no se pueden volver a repartir salvo que se anule.'))) return;
    await haz(() => api.aplicarReparto(id), 'No se pudo aplicar.');
  }

  async function anular() {
    if (!motivo.trim()) return avisar('Escribe por qué se anula: queda en la historia de cada orden.');
    if (!(await confirmar('¿Anular este reparto? Las órdenes dejan de cargar estas horas y los días '
      + 'quedan libres para repartirse otra vez.'))) return;
    await haz(() => api.anularReparto(id, motivo), 'No se pudo anular.');
    setMotivo('');
  }

  async function descartar() {
    if (!(await confirmar('¿Descartar esta propuesta? No se aplicó: no hay nada que deshacer en las órdenes.'))) return;
    setTrabajando(true);
    try {
      await api.descartarReparto(id);
      alQuitar();
    } catch (e: any) {
      avisar(errorDe(e, 'No se pudo descartar.'));
    } finally {
      setTrabajando(false);
    }
  }

  return (
    <div className="bg-slate-50 border-t p-3 space-y-3">
      {r.avisos.length > 0 && (
        <ul className="text-xs bg-amber-50 border border-amber-200 rounded p-2 space-y-1 text-amber-900">
          {r.avisos.map((a: string, i: number) => (
            <li key={i} className="flex gap-1"><Info className="w-3.5 h-3.5 mt-0.5 shrink-0" />{a}</li>
          ))}
        </ul>
      )}
      {r.estado === 'APLICADO' && (
        <p className="text-xs text-emerald-800 flex gap-1">
          <CheckCircle2 className="w-4 h-4" /> Aplicado el {r.aplicado}{r.aplicadoPor ? ` por ${r.aplicadoPor}` : ''}.
        </p>
      )}
      {r.estado === 'ANULADO' && (
        <p className="text-xs text-gray-600">Anulado el {r.anulado}: {r.motivoAnula}</p>
      )}

      <table className="w-full text-sm bg-white border rounded">
        <thead className="bg-gray-50 text-gray-600">
          <tr>
            <th className="text-left p-2">Persona</th>
            <th className="text-left p-2">Día</th>
            <th className="text-right p-2">Checador</th>
            <th className="text-left p-2">Orden</th>
            <th className="text-right p-2">Propuesto</th>
            <th className="text-right p-2">Horas</th>
            <th className="text-right p-2">Tarifa</th>
            <th className="text-right p-2">Importe</th>
          </tr>
        </thead>
        <tbody>
          {grupos.map(([k, ls]) => {
            const malo = r.descuadres.find((d: any) => `${d.recursoId}|${d.fecha}` === k);
            const sinOrden = ls.find((l: any) => !l.ordenId);
            return (
              <Fragment key={k}>
                {ls.map((l: any, i: number) => (
                  <tr key={l.id} className={`border-t ${malo ? 'bg-red-50' : ''}`}>
                    <td className="p-2 min-w-[9rem]">{i === 0 ? l.persona : ''}</td>
                    <td className="p-2 whitespace-nowrap">{i === 0 ? l.fechaTxt : ''}</td>
                    <td className="p-2 text-right">{i === 0 ? horas(l.horasChecador) : ''}</td>
                    <td className="p-2">
                      {l.ordenId
                        ? <Link to={rutaOrden(l.ordenId)} className="text-sky-700 hover:underline whitespace-nowrap">{l.folio}</Link>
                        : <span className="text-gray-500 italic whitespace-nowrap">sin orden</span>}
                      {l.producto && <span className="block text-xs text-gray-500">{l.producto}</span>}
                    </td>
                    <td className="p-2 text-right text-gray-500">{horas(l.horasPropuestas)}</td>
                    <td className="p-2 text-right">
                      {editable ? (
                        <input key={`${l.id}-${l.horas}`} defaultValue={l.horas} disabled={trabajando}
                          inputMode="decimal" className="w-20 border rounded px-1 py-0.5 text-right"
                          onBlur={(e) => ajustar(l, l.ordenId, e.target.value)}
                          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
                      ) : horas(l.horas)}
                    </td>
                    <td className="p-2 text-right">{l.tarifaHora == null ? '—' : pesos(l.tarifaHora)}</td>
                    <td className="p-2 text-right">{pesos(l.importe)}</td>
                  </tr>
                ))}
                {(malo || (editable && !sinOrden)) && (
                  <tr className={malo ? 'bg-red-50' : ''}>
                    <td colSpan={8} className="px-2 pb-2 text-xs">
                      {malo && (
                        <span className="text-red-700 mr-3 inline-flex gap-1">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          El checador dice {horas(malo.checador)} h y van {horas(malo.repartido)} h.
                        </span>
                      )}
                      {editable && !sinOrden && sinOrdenDe !== k && (
                        <button disabled={trabajando} className="text-sky-700 hover:underline inline-flex gap-1"
                          onClick={() => { setSinOrdenDe(k); setHorasSin(''); }}>
                          <Plus className="w-3.5 h-3.5" /> horas sin orden
                        </button>
                      )}
                      {editable && sinOrdenDe === k && (
                        <span className="inline-flex items-center gap-1">
                          Horas que no fueron a ninguna orden:
                          <input autoFocus value={horasSin} onChange={(e) => setHorasSin(e.target.value)}
                            inputMode="decimal" className="w-20 border rounded px-1 py-0.5 text-right" />
                          <button disabled={trabajando} className="px-2 py-0.5 rounded bg-sky-600 text-white"
                            onClick={async () => { await ajustar(ls[0], null, horasSin); setSinOrdenDe(null); }}>
                            Poner
                          </button>
                          <button className="px-2 py-0.5 rounded border" onClick={() => setSinOrdenDe(null)}>Cancelar</button>
                        </span>
                      )}
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
        <tfoot className="border-t bg-gray-50 font-medium">
          <tr>
            <td colSpan={5} className="p-2 text-right">Total</td>
            <td className="p-2 text-right">{horas(r.horas)}</td>
            <td />
            <td className="p-2 text-right">{r.estado === 'PROPUESTO' ? '—' : pesos(r.importe)}</td>
          </tr>
        </tfoot>
      </table>

      <div className="flex flex-wrap gap-2">
        {editable && (
          <>
            <button onClick={aplicar} disabled={trabajando || !r.sePuedeAplicar}
              title={r.sePuedeAplicar ? '' : 'Hay días que no cuadran con el checador'}
              className="px-3 py-1.5 rounded bg-emerald-600 text-white text-sm hover:bg-emerald-700 disabled:opacity-50">
              Aplicar a las órdenes
            </button>
            <button onClick={descartar} disabled={trabajando}
              className="px-3 py-1.5 rounded border text-sm hover:bg-gray-100 inline-flex items-center gap-1">
              <Trash2 className="w-4 h-4" /> Descartar
            </button>
          </>
        )}
        {r.estado === 'APLICADO' && (
          <input value={motivo} onChange={(e) => setMotivo(e.target.value)}
            placeholder="Por qué se anula" className="border rounded px-2 py-1 text-sm w-72" />
        )}
        {r.estado === 'APLICADO' && (
          <button onClick={anular} disabled={trabajando}
            className="px-3 py-1.5 rounded border border-red-300 text-red-700 text-sm hover:bg-red-50 inline-flex items-center gap-1">
            <Ban className="w-4 h-4" /> Anular
          </button>
        )}
      </div>
    </div>
  );
}

// ===========================================================================

function Capacidad() {
  const hoy = new Date();
  const [anio, setAnio] = useState(hoy.getFullYear());
  const [mes, setMes] = useState(hoy.getMonth() + 1);
  const { data, isFetching, error } = useQuery({
    queryKey: ['capacidad-mes', anio, mes], queryFn: () => api.capacidadDelMes(anio, mes),
  });
  const c = data?.data;
  const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto',
    'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

  return (
    <div className="space-y-3">
      <div className="flex items-end gap-2">
        <label className="text-sm">
          <span className="block text-gray-600 mb-1">Mes</span>
          <select value={mes} onChange={(e) => setMes(Number(e.target.value))} className="border rounded px-2 py-1.5">
            {MESES.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </select>
        </label>
        <label className="text-sm">
          <span className="block text-gray-600 mb-1">Año</span>
          <input type="number" value={anio} onChange={(e) => setAnio(Number(e.target.value))}
            className="border rounded px-2 py-1.5 w-24" />
        </label>
        {isFetching && <Loader2 className="w-4 h-4 animate-spin text-gray-400 mb-2" />}
      </div>

      {error && <p className="text-sm text-red-700">{errorDe(error, 'No se pudo leer la capacidad.')}</p>}

      {c && (
        <>
          <div className="bg-white border rounded-lg overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-600">
                <tr>
                  <th className="text-left p-2">Recurso</th>
                  <th className="text-right p-2">Normales</th>
                  <th className="text-right p-2">Usadas</th>
                  <th className="text-right p-2">Sin orden</th>
                  <th className="text-right p-2">Tarifa</th>
                  <th className="text-right p-2">Absorbido</th>
                  <th className="text-right p-2">No absorbido</th>
                </tr>
              </thead>
              <tbody>
                {c.renglones.length === 0 && (
                  <tr><td colSpan={7} className="p-3 text-gray-500">
                    No hay máquinas ni personas con tarifa vigente al {c.alDia}.
                  </td></tr>
                )}
                {c.renglones.map((x: any) => (
                  <Fragment key={x.recursoId}>
                  <tr className="border-t align-top">
                    <td className="p-2 min-w-[12rem]">
                      {x.recurso}
                      <span className="ml-1 text-xs text-gray-500">{x.tipo === 'PERSONA' ? 'persona' : 'máquina'}</span>
                      <span className="block text-xs text-gray-500">{x.centro}</span>
                    </td>
                    <td className="p-2 text-right">{horas(x.horasNormales)}</td>
                    <td className="p-2 text-right">
                      {horas(x.horasReales)}
                      {x.ocupacionPct != null && <span className="block text-xs text-gray-500">{x.ocupacionPct}%</span>}
                    </td>
                    <td className="p-2 text-right">{x.sinOrden == null ? '' : horas(x.sinOrden)}</td>
                    <td className="p-2 text-right">{pesos(x.tarifaHora)}</td>
                    <td className="p-2 text-right">{pesos(x.absorbido)}</td>
                    <td className="p-2 text-right font-medium">{pesos(x.noAbsorbido)}</td>
                  </tr>
                  {x.aviso && (
                    <tr><td colSpan={7} className="px-2 pb-2 text-xs text-amber-800">{x.aviso}</td></tr>
                  )}
                  </Fragment>
                ))}
              </tbody>
              <tfoot className="border-t bg-gray-50 font-medium">
                <tr>
                  <td colSpan={5} className="p-2 text-right">Total del mes</td>
                  <td className="p-2 text-right">{pesos(c.absorbido)}</td>
                  <td className="p-2 text-right">{pesos(c.noAbsorbido)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <ul className="text-xs text-gray-600 space-y-1">
            {c.avisos.map((a: string, i: number) => (
              <li key={i} className="flex gap-1"><Info className="w-3.5 h-3.5 mt-0.5 shrink-0" />{a}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

export default ManoObraCapacidadPage;
