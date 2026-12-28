/**
 * ÓRDENES DE PRODUCCIÓN — fase 4 del motor de producción.
 *
 * ESTA ES LA PRIMERA PANTALLA QUE MUEVE EL ALMACÉN DE VERDAD.
 * Hasta la fase 3 todo era cálculo: lo que costaría, lo que haría falta. Aquí
 * se baja material del almacén. Por eso la pantalla insiste en cuatro cosas:
 *
 * 1. ANTES DE LIBERAR SE ENSEÑA EL REPASO. Qué se va a apartar, qué
 *    conversiones faltan (eso impide liberar) y qué material no alcanza (eso
 *    sólo avisa). El botón no es nunca una sorpresa.
 *
 * 2. CADA CAPTURA LLEVA UNA CLAVE, GENERADA UNA SOLA VEZ. Si el internet se cae
 *    a media captura y el operador vuelve a dar al botón, la clave viaja igual y
 *    el servidor contesta «esto ya se aplicó» en vez de bajar el material dos
 *    veces. Sacar y devolver tienen cada uno su clave: cambiar de pestaña con
 *    una captura en duda no puede tirarla.
 *
 * 3. LO DISPONIBLE NO ES LO QUE HAY. De las existencias se resta lo que otras
 *    órdenes ya apartaron y lo que la tienda tiene vendido sin entregar.
 *
 * 4. NADA DE LO TECLEADO SE DESCARTA EN SILENCIO. «1,250» con coma no es un
 *    número para JavaScript: antes ese renglón se caía de la captura y se movían
 *    los demás sin decirlo. Ahora se detiene y dice cuál es.
 *
 * LAS FECHAS LLEGAN YA EN DD/MM/AAAA DESDE EL SERVIDOR, formateadas con
 * TO_CHAR en Postgres. No se vuelven a tocar aquí: un DATE que viaja como
 * objeto Date pasa por la zona horaria y un 01/03 puede acabar enseñándose
 * como 28/02.
 *
 * FASE 6: «Lo producido» entrega al almacén al costo estándar, termina y
 * cierra la orden con su costo real. La póliza es la fase 7.
 */
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ClipboardList, Plus, Loader2, AlertTriangle, Info, CheckCircle2,
  PackageMinus, PackagePlus, Ban, Lock, Unlock, ArrowLeft, RefreshCw, Pencil,
  PackageCheck, Flag, Play,
} from 'lucide-react';
import api from '@/services/api';
import { avisar, confirmar } from '@/utils/avisos';
import { esCantidad } from '@/utils/captura';
import { claseOpcion } from '@/utils/coloresOpciones';
import ComboBuscable from '@/components/ComboBuscable';
import { EnlacesRelacionados } from '@/components/EnlacesRelacionados';
import { SoloConsulta } from '@/components/SoloConsulta';
import CampoFecha from '@/components/CampoFecha';
import { CAP, useCapacidades } from '@/utils/capacidades';
import { PANTALLAS, rutaUnidades } from '@/utils/pantallasProduccion';

const TABS = ['Órdenes', 'Nueva orden', 'Revisión de cierres'] as const;
type Tab = (typeof TABS)[number];

/** El color de cada estado. Va literal porque Tailwind sólo genera lo que ve. */
const COLOR_ESTADO: Record<string, string> = {
  BORRADOR: 'bg-slate-100 text-slate-700 border-slate-300',
  AUTORIZADA: 'bg-sky-100 text-sky-800 border-sky-300',
  LIBERADA: 'bg-amber-100 text-amber-800 border-amber-300',
  EN_PROCESO: 'bg-indigo-100 text-indigo-800 border-indigo-300',
  TERMINADA: 'bg-emerald-100 text-emerald-800 border-emerald-300',
  CERRADA: 'bg-emerald-600 text-white border-emerald-700',
  CANCELADA: 'bg-rose-100 text-rose-800 border-rose-300',
};

const nombreEstado = (e: string) => e.replace(/_/g, ' ');

/** Una clave de captura nueva. Es lo que hace que reintentar no duplique. */
const claveNueva = () =>
  `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const num = (v: any) => (v == null || v === '' ? 0 : Number(v));

/** Cifra con hasta 6 decimales pero sin ceros de relleno. */
function cifra(v: any): string {
  const n = num(v);
  if (!isFinite(n)) return '0';
  return n.toLocaleString('es-MX', { maximumFractionDigits: 6 });
}

/* Sin la habilidad de ver costos el servidor NO MANDA el importe: se enseña
 * «—», nunca $0.00, para no confundir «oculto» con «no costó nada». */
const dinero = (v: any) => (v == null ? '—'
  : num(v).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' }));

/** Un costo unitario puede valer menos de un centavo: $0.0035 no es $0.00. */
const dineroFino = (v: any) => (v == null ? '—'
  : num(v).toLocaleString('es-MX', {
    style: 'currency', currency: 'MXN', maximumFractionDigits: 6 }));

/** De DD/MM/AAAA, como llega, a lo que pide CampoFecha. Por texto y
 *  sin objeto Date: así la zona horaria no puede correrla un día. */
const aFechaISO = (f?: string | null) => (f ? f.split('/').reverse().join('-') : '');

const mensajeDe = (e: any): string =>
  e?.response?.data?.message || e?.message || 'No se pudo.';

export function OrdenesProduccionPage() {
  const [tab, setTab] = useState<Tab>('Órdenes');
  /* La orden abierta va en la dirección (?orden=…), no en la memoria de la
   * pantalla: así el Kardex puede mandar a UNA orden y «atrás» regresa a la lista. */
  const [params, setParams] = useSearchParams();
  const abierta = params.get('orden');
  const setAbierta = (id: string | null) => setParams(id ? { orden: id } : {});
  const { puede } = useCapacidades();

  return (
    <div className="p-6 max-w-[1200px] mx-auto">
      <div className="flex items-center gap-3 mb-1">
        <ClipboardList className="w-7 h-7 text-indigo-600" />
        <h1 className="text-2xl font-bold">Órdenes de producción</h1>
      </div>
      <p className="text-sm text-gray-600 mb-2">
        Lo que se va a fabricar, con qué material y cuánto se lleva consumido.
        Liberar aparta el material; consumir lo baja del almacén.
      </p>
      <EnlacesRelacionados a={['recetas', 'existencias', 'kardex', 'faltantes', 'compras']} className="mb-5" />
      <SoloConsulta cap="produccion:ordenes" para="crear, liberar o cancelar órdenes" className="mb-5" />

      {abierta ? (
        <DetalleOrden key={abierta} id={abierta} onCerrar={() => setAbierta(null)} />
      ) : (
        <>
          <div className="flex gap-1 mb-5">
            {TABS.filter((t) => t !== 'Nueva orden' || puede(CAP.prodOrdenes)).map((t, i) => (
              <button key={t} onClick={() => setTab(t)} className={claseOpcion(i, tab === t)}>
                {t}
              </button>
            ))}
          </div>
          {tab === 'Órdenes' && <ListaOrdenes onAbrir={setAbierta} />}
          {tab === 'Nueva orden' && (
            <NuevaOrden onCreada={(id) => { setAbierta(id); setTab('Órdenes'); }} />
          )}
          {tab === 'Revisión de cierres' && <RevisionCierres onAbrir={setAbierta} />}
        </>
      )}
    </div>
  );
}

// ===========================================================================
// LA REVISION DEL CIERRE (fase 8: agentes A4 y A5)
// ===========================================================================

const MESES_REV = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto',
  'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

/** Las órdenes cerradas de un mes: cuánto se movió el unitario y si la merma se salió del patrón. */
function RevisionCierres({ onAbrir }: { onAbrir: (id: string) => void }) {
  const hoy = new Date();
  const [anio, setAnio] = useState(hoy.getFullYear());
  const [mes, setMes] = useState(hoy.getMonth() + 1);
  const q = useQuery({ queryKey: ['prod-revisiones', anio, mes], queryFn: () => api.revisionesCierres(anio, mes) });
  const d = q.data?.data;
  const anios = Array.from({ length: 4 }, (_, i) => hoy.getFullYear() - i);
  return (
    <div>
      <p className="text-sm text-gray-600 mb-3">
        Cada orden cerrada contra la anterior de su misma receta: cuánto se movió el costo unitario y por qué, y si
        la merma se salió de lo que suele salir. Es una revisión automática: <strong>explica y avisa, no cambia nada</strong>.
        Abre la orden para ver el desglose.
      </p>
      <div className="flex gap-2 mb-3">
        <select value={mes} onChange={(e) => setMes(Number(e.target.value))} className="input py-1.5 text-sm">
          {MESES_REV.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
        </select>
        <select value={anio} onChange={(e) => setAnio(Number(e.target.value))} className="input py-1.5 text-sm w-24">
          {anios.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
      </div>
      {q.isLoading ? <Cargando que="las revisiones" /> : q.error ? <NoCargo error={q.error} /> : (
        <div className="bg-white rounded-lg shadow border overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600 text-xs"><tr>
              <th className="px-3 py-2 text-left">Orden</th><th className="px-3 py-2 text-left">Producto</th>
              <th className="px-3 py-2 text-left">Cerrada</th><th className="px-3 py-2 text-right">Unitario</th>
              <th className="px-3 py-2 text-left">Contra</th><th className="px-3 py-2 text-right">Cambio</th>
              <th className="px-3 py-2 text-right">Merma</th><th className="px-3 py-2 text-left">Patrón de merma</th>
            </tr></thead>
            <tbody className="divide-y">
              {d.ordenes.length === 0 && (
                <tr><td colSpan={8} className="px-3 py-4 text-center text-gray-500">
                  No se cerró ninguna orden en {MESES_REV[mes - 1].toLowerCase()} de {anio}.
                </td></tr>
              )}
              {d.ordenes.map((o: any) => (
                <tr key={o.ordenId} className="hover:bg-gray-50">
                  <td className="px-3 py-2">
                    <button onClick={() => onAbrir(o.ordenId)} className="font-semibold text-blue-600 hover:underline whitespace-nowrap">{o.folio}</button>
                  </td>
                  <td className="px-3 py-2">{o.producto}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{o.cerrada}</td>
                  <td className="px-3 py-2 text-right">{dineroFino(o.unitario)}</td>
                  <td className="px-3 py-2">{o.anterior || <span className="text-gray-400">primera</span>}</td>
                  <td className={`px-3 py-2 text-right ${String(o.cambioPct || '').startsWith('-') ? 'text-emerald-700' : 'text-rose-700'}`}>
                    {o.anterior ? o.cambioPct : '—'}
                  </td>
                  <td className="px-3 py-2 text-right">{o.mermaPct}</td>
                  <td className="px-3 py-2">
                    {!o.mermaSuficiente ? <span className="text-gray-400">sin historia</span>
                      : o.mermaFuera ? (
                        <span className="text-xs font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                          {o.mermaLado === 'ARRIBA' ? 'Por arriba' : 'Por abajo'}
                        </span>
                      ) : <span className="text-emerald-700">Normal</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** En el detalle de una orden cerrada: por qué se movió el costo (A4) y la merma (A5). */
function RevisionDelCierre({ ordenId }: { ordenId: string }) {
  const q = useQuery({ queryKey: ['prod-revision', ordenId], queryFn: () => api.revisionCierreOrden(ordenId) });
  const { puede } = useCapacidades();
  if (q.isLoading) return <Cargando que="la revisión del cierre" />;
  if (q.error) return <NoCargo error={q.error} />;
  const r = q.data?.data;
  const dv = r.desviacion || {};
  const m = r.merma || {};
  return (
    <div className="bg-white rounded-lg shadow border p-4 mb-5">
      <h3 className="font-semibold mb-1">Revisión del cierre</h3>
      <p className="text-xs text-gray-500 mb-3">Automática: explica y avisa, no cambia ningún costo.</p>

      <div className="mb-3">
        <div className="text-sm font-medium text-gray-700 mb-1">Por qué se movió el costo</div>
        {!puede(CAP.prodCostos) ? (
          <p className="text-sm text-gray-500">Para ver el desglose en pesos se necesita «ver costos».</p>
        ) : (
          <>
            <p className="text-sm text-gray-800">{dv.frase}</p>
            {dv.factores?.length > 0 && (
              <table className="text-sm mt-2">
                <tbody className="divide-y">
                  {dv.factores.map((f: any) => (
                    <tr key={f.clave}>
                      <td className="pr-4 py-1">{f.nombre}{f.detalle && <span className="text-gray-500"> · {f.detalle}</span>}</td>
                      <td className={`py-1 text-right ${Number(f.porPieza) > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                        {Number(f.porPieza) > 0 ? '+' : ''}{dineroFino(f.porPieza)} por pieza
                      </td>
                    </tr>
                  ))}
                  <tr className="font-semibold"><td className="pr-4 py-1">Cambio del unitario</td>
                    <td className="py-1 text-right">{dineroFino(dv.cambioPorPieza)} ({dv.cambioPct})</td></tr>
                </tbody>
              </table>
            )}
          </>
        )}
      </div>

      <div>
        <div className="text-sm font-medium text-gray-700 mb-1">Merma contra los lotes anteriores</div>
        <p className={`text-sm ${m.fuera ? 'text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2' : 'text-gray-800'}`}>
          {m.frase}
        </p>
        {m.historia?.length > 0 && (
          <p className="text-xs text-gray-500 mt-1">
            Lotes: {m.historia.map((h: any) => `${h.folio} ${h.pct}`).join(' · ')}
          </p>
        )}
      </div>
    </div>
  );
}

// ===========================================================================
// LA LISTA
// ===========================================================================

function ListaOrdenes({ onAbrir }: { onAbrir: (id: string) => void }) {
  const [estado, setEstado] = useState('');

  const { data, isLoading, error } = useQuery({
    queryKey: ['ordenes-produccion', estado],
    queryFn: () => api.ordenesProduccion(estado ? { estado } : {}),
  });
  const { data: estados } = useQuery({
    queryKey: ['estados-orden'],
    queryFn: () => api.estadosOrden(),
  });

  const filas: any[] = data?.data || [];

  return (
    <div>
      <div className="flex items-center gap-3 mb-4">
        <label className="text-sm text-gray-700" htmlFor="filtro-estado">Estado</label>
        <select id="filtro-estado" value={estado} onChange={(e) => setEstado(e.target.value)}
          className="border rounded px-3 py-1.5 text-sm">
          <option value="">Todas</option>
          {(estados?.data || []).map((e: any) => (
            <option key={e.estado} value={e.estado}>{nombreEstado(e.estado)}</option>
          ))}
        </select>
        {estado && (
          <span className="text-xs text-gray-600 italic">
            {(estados?.data || []).find((e: any) => e.estado === estado)?.queSignifica}
          </span>
        )}
      </div>

      {isLoading ? <Cargando que="las órdenes" />
      : error ? <NoCargo error={error} />
      : filas.length === 0 ? (
        <div className="text-center py-12 text-gray-500">
          <ClipboardList className="w-10 h-10 mx-auto mb-2 opacity-40" />
          <p>No hay órdenes{estado ? ` en ${nombreEstado(estado)}` : ''}.</p>
          <p className="text-sm mt-1">
            Una orden nace en borrador: se autoriza, se libera —que es cuando se
            aparta el material— y entonces ya se puede consumir.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto border rounded-lg">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left">
              <tr>
                <th className="px-3 py-2">Folio</th>
                <th className="px-3 py-2">Producto</th>
                <th className="px-3 py-2 text-right">Cantidad</th>
                <th className="px-3 py-2">Estado</th>
                <th className="px-3 py-2">Planeada</th>
                <th className="px-3 py-2 text-right">Movimientos</th>
              </tr>
            </thead>
            <tbody>
              {filas.map((o) => (
                <tr key={o.id}
                  onClick={() => onAbrir(o.id)}
                  className="border-t hover:bg-indigo-50 cursor-pointer">
                  <td className="px-3 py-2 font-mono whitespace-nowrap">
                    {/* Un botón, para que también se llegue con el teclado. */}
                    <button className="text-indigo-700 hover:underline">{o.folio}</button>
                  </td>
                  <td className="px-3 py-2">
                    <div className="font-medium">{o.producto}</div>
                    <div className="text-xs text-gray-500">{o.sku}</div>
                  </td>
                  <td className="px-3 py-2 text-right">
                    {cifra(o.cantidad)} <span className="text-gray-500">{o.unidad}</span>
                  </td>
                  <td className="px-3 py-2"><Etiqueta estado={o.estado} /></td>
                  <td className="px-3 py-2">{o.fechaPlan || '—'}</td>
                  <td className="px-3 py-2 text-right text-gray-700">{o.consumos || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Etiqueta({ estado }: { estado: string }) {
  return (
    <span className={`px-2 py-0.5 rounded border text-xs font-medium ${COLOR_ESTADO[estado] || ''}`}>
      {nombreEstado(estado)}
    </span>
  );
}

function Cargando({ que }: { que: string }) {
  return (
    <div className="flex items-center gap-2 text-gray-500 py-8">
      <Loader2 className="w-4 h-4 animate-spin" /> Cargando {que}…
    </div>
  );
}

function NoCargo({ error }: { error: any }) {
  return (
    <div className="flex items-start gap-2 bg-rose-50 border border-rose-200 rounded p-3 text-sm">
      <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
      <span>{mensajeDe(error)}</span>
    </div>
  );
}

// ===========================================================================
// EL ALTA
// ===========================================================================

/** Los centros de costo, para elegir uno. Es opcional: si la empresa todavía no
 *  los tiene capturados, el campo no estorba. */
function CentroCosto({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { data } = useQuery({
    queryKey: ['centros-costo'],
    queryFn: () => api.centrosCosto(),
  });
  const centros: any[] = (data?.data || []).filter((c: any) => c.activo || c.id === value);
  if (centros.length === 0) return null;
  return (
    <div>
      <label className="block text-sm font-medium mb-1">Centro de costo (opcional)</label>
      <select value={value} onChange={(e) => onChange(e.target.value)}
        className="w-full border rounded px-3 py-2">
        <option value="">Sin asignar</option>
        {centros.map((c) => <option key={c.id} value={c.id}>{c.codigo} — {c.nombre}</option>)}
      </select>
    </div>
  );
}

function NuevaOrden({ onCreada }: { onCreada: (id: string) => void }) {
  const [versionId, setVersionId] = useState('');
  const [cantidad, setCantidad] = useState('');
  const [almacenInsumosId, setAlmacenInsumos] = useState('');
  const [almacenTerminadoId, setAlmacenTerminado] = useState('');
  const [centroCostoId, setCentro] = useState('');
  const [fechaPlan, setFechaPlan] = useState('');
  const [notas, setNotas] = useState('');
  const [guardando, setGuardando] = useState(false);

  const { data: recetas } = useQuery({
    queryKey: ['recetas-autorizadas'],
    queryFn: () => api.recetas(),
  });
  const { data: almacenes } = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => api.getWarehouses(),
  });

  /* SÓLO LAS AUTORIZADAS. Una receta en borrador es una idea: producir contra
   * ella sería fabricar con una fórmula que nadie revisó. El servidor lo
   * rechaza igual, pero enseñarla aquí sería ofrecer algo que no se puede. */
  const opcionesReceta = useMemo(
    /* `versionVigente` en null quiere decir que la receta existe pero ninguna
     * version esta autorizada: se puede simular, no producir. El nombre del
     * campo sale del contrato de recetasDe, no de suponerlo (ERRORES #142). */
    () => (recetas?.data || [])
      .filter((r: any) => r.versionVigente?.id)
      .map((r: any) => ({
        valor: r.versionVigente.id,
        etiqueta: `${r.sku} — ${r.nombre} (${cifra(r.cantidadBase)} ${r.unidadBase})`,
        nota: r.producto,
        dato: r,
      })),
    [recetas],
  );
  const elegida = opcionesReceta.find((r: any) => r.valor === versionId)?.dato;

  /* getWarehouses() ya deja fuera los inactivos: no hace falta filtrar aqui.
   * Y un filtro sobre un campo que no viene -`w.isActive !== false` cuando el
   * campo es undefined- deja pasar todo y da falsa tranquilidad. */
  const listaAlmacenes: any[] = almacenes?.data?.warehouses || [];

  const guardar = async () => {
    if (!versionId) return avisar('Falta decir qué receta se va a producir.');
    if (!esCantidad(cantidad)) {
      return avisar('Escribe cuánto se va a producir sólo con números y punto decimal, '
        + 'sin comas: 1250 o 12.5.');
    }
    if (!almacenInsumosId) return avisar('Falta el almacén de donde sale la materia prima.');
    if (!almacenTerminadoId) return avisar('Falta el almacén donde entra el terminado.');

    setGuardando(true);
    try {
      const r = await api.crearOrdenProduccion({
        versionId, cantidad: cantidad.trim(), almacenInsumosId, almacenTerminadoId,
        centroCostoId: centroCostoId || undefined,
        fechaPlan: fechaPlan || undefined, notas: notas || undefined,
      });
      avisar(`Orden ${r.data.folio} creada en borrador. Autorízala y libérala `
        + 'para apartar el material.');
      onCreada(r.data.id);
    } catch (e: any) {
      avisar(mensajeDe(e));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="max-w-2xl">
      <div className="bg-sky-50 border border-sky-200 rounded-lg p-3 mb-5 text-sm flex gap-2">
        <Info className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
        <div>
          La orden nace en <strong>borrador</strong>: todavía no aparta nada.
          Apartar el material pasa al <strong>liberar</strong>, y entonces ya no
          se puede editar.
        </div>
      </div>

      <div className="space-y-4">
        <div>
          <label className="block text-sm font-medium mb-1">Receta</label>
          <ComboBuscable opciones={opcionesReceta} value={versionId}
            onChange={setVersionId} placeholder="Busca por nombre o SKU…" />
          <p className="text-xs text-gray-500 mt-1">
            Sólo aparecen las recetas con una versión autorizada.
          </p>
        </div>

        <div>
          <label className="block text-sm font-medium mb-1">Cuánto se va a producir</label>
          <div className="flex items-center gap-2">
            <input value={cantidad} onChange={(e) => setCantidad(e.target.value)}
              inputMode="decimal" placeholder="14285" aria-label="Cantidad a producir"
              className="flex-1 border rounded px-3 py-2" />
            {elegida && <span className="text-gray-600">{elegida.unidadBase}</span>}
          </div>
          <p className="text-xs text-gray-500 mt-1">
            En la unidad de la receta. El material se calcula a escala: la mitad
            del lote lleva la mitad de cada insumo.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <SelectAlmacen titulo="Material sale de" lista={listaAlmacenes}
            value={almacenInsumosId} onChange={setAlmacenInsumos} />
          <SelectAlmacen titulo="Terminado entra a" lista={listaAlmacenes}
            value={almacenTerminadoId} onChange={setAlmacenTerminado} />
        </div>

        <CentroCosto value={centroCostoId} onChange={setCentro} />

        <div>
          <label htmlFor="orden-fecha" className="block text-sm font-medium mb-1">Fecha planeada (opcional)</label>
          <CampoFecha id="orden-fecha" value={fechaPlan} onChange={setFechaPlan} className="w-44" />
        </div>

        <div>
          <label className="block text-sm font-medium mb-1">Notas (opcional)</label>
          <textarea value={notas} onChange={(e) => setNotas(e.target.value)} rows={2}
            className="w-full border rounded px-3 py-2" />
        </div>

        <Boton onClick={guardar} cargando={guardando} color="indigo"
          icono={<Plus className="w-4 h-4" />}>
          Crear en borrador
        </Boton>
      </div>
    </div>
  );
}

function SelectAlmacen({ titulo, lista, value, onChange }: {
  titulo: string; lista: any[]; value: string; onChange: (v: string) => void;
}) {
  return (
    <div>
      <label className="block text-sm font-medium mb-1">{titulo}</label>
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={titulo}
        className="w-full border rounded px-3 py-2">
        <option value="">Elige…</option>
        {lista.map((w: any) => (
          <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
        ))}
      </select>
    </div>
  );
}

// ===========================================================================
// EL DETALLE: donde se libera y se consume
// ===========================================================================

function DetalleOrden({ id, onCerrar }: { id: string; onCerrar: () => void }) {
  const qc = useQueryClient();
  const [ocupado, setOcupado] = useState('');
  const { puede } = useCapacidades();

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['orden-produccion', id],
    queryFn: () => api.ordenProduccion(id),
  });
  const o = data?.data;

  const refrescar = async () => {
    await refetch();
    qc.invalidateQueries({ queryKey: ['ordenes-produccion'] });
  };

  /** Hace algo, avisa cómo salió y vuelve a leer la orden. Contesta si se pudo.
   *  Relee también cuando falla: si falló es que la orden ya no estaba como la
   *  pantalla la enseñaba. */
  const accion = async (
    nombre: string, fn: () => Promise<any>, exito?: string,
  ): Promise<boolean> => {
    setOcupado(nombre);
    try {
      const r = await fn();
      const texto = r?.data?.aviso || exito;
      if (texto) avisar(texto);
      return true;
    } catch (e: any) {
      avisar(mensajeDe(e));
      return false;
    } finally {
      setOcupado('');
      await refrescar();
    }
  };

  const volver = (
    <button onClick={onCerrar}
      className="text-sm text-gray-600 hover:text-gray-900 flex items-center gap-1 mb-4">
      <ArrowLeft className="w-4 h-4" /> Volver a la lista
    </button>
  );

  if (!o) {
    return <div>{volver}{isLoading ? <Cargando que="la orden" /> : <NoCargo error={error} />}</div>;
  }

  return (
    <div>
      {volver}

      {/* Cabecera */}
      <div className="border rounded-lg p-4 mb-5">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <div className="flex items-center gap-3">
              <span className="font-mono text-lg font-bold">{o.folio}</span>
              <Etiqueta estado={o.estado} />
            </div>
            <div className="mt-1 text-gray-800">
              {cifra(o.cantidad)} {o.unidad} de <strong>{o.producto}</strong>
              <span className="text-gray-500 text-sm"> ({o.sku})</span>
            </div>
            <p className="text-sm text-gray-600 mt-1 italic">{o.queSignifica}</p>
          </div>
          <button onClick={refrescar}
            className="text-sm text-gray-600 hover:text-gray-900 flex items-center gap-1">
            <RefreshCw className="w-4 h-4" /> Actualizar
          </button>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-4 text-sm">
          <Dato titulo="Material sale de" valor={o.almacenInsumos} />
          <Dato titulo="Terminado entra a" valor={o.almacenTerminado} />
          <Dato titulo="Receta" valor={`${o.receta} · versión ${o.version}`} />
          <Dato titulo="Planeada" valor={o.fechaPlan} />
          {o.centro && <Dato titulo="Centro de costo" valor={o.centro} />}
          {o.autorizadaPor && <Dato titulo="Autorizó" valor={o.autorizadaPor} />}
          {o.liberadaPor && <Dato titulo="Liberó" valor={`${o.liberadaPor} · ${o.liberada}`} />}
          {o.consumos?.length > 0 && puede(CAP.prodCostos)
            && <Dato titulo="Material cargado a la orden" valor={dinero(o.costoMaterial)} />}
        </div>

        {o.notas && <p className="mt-3 text-sm text-gray-700">{o.notas}</p>}
        {o.motivoCancela && (
          <div className="mt-3 bg-rose-50 border border-rose-200 rounded p-2 text-sm">
            <strong>Cancelada:</strong> {o.motivoCancela}
          </div>
        )}
      </div>

      {(puede(CAP.prodOrdenes) || puede(CAP.prodAutorizar)) && (
        <Acciones orden={o} ocupado={ocupado} accion={accion}
          puedeOrdenes={puede(CAP.prodOrdenes)} puedeAutorizar={puede(CAP.prodAutorizar)} />
      )}

      {o.insumos?.length > 0 && (
        <Insumos orden={o} ocupado={ocupado} accion={accion}
          puedeSoltar={puede(CAP.prodOrdenes)} />
      )}

      {/* Sacar y devolver material: lo hace quien surte, con su propia habilidad. */}
      {(o.admiteConsumo || o.admiteDevolucion) && (
        <>
          {puede(CAP.prodConsumir) && <CapturaMaterial orden={o} refrescar={refrescar} />}
          <SoloConsulta cap="produccion:consumir" para="sacar o devolver material" className="mb-5" />
        </>
      )}

      {['EN_PROCESO', 'TERMINADA', 'CERRADA'].includes(o.estado) && (
        <>
          {puede(CAP.prodCerrar) && <Cierre orden={o} refrescar={refrescar} />}
          <SoloConsulta cap="produccion:cerrar" para="entregar lo producido ni cerrar la orden" className="mb-5" />
        </>
      )}

      {o.estado === 'CERRADA' && <RevisionDelCierre ordenId={o.id} />}
      {o.estado !== 'BORRADOR' && o.estado !== 'CANCELADA' && <Conversion orden={o} />}
      {o.consumos?.length > 0 && <Movimientos orden={o} />}
      {o.eventos?.length > 0 && <Bitacora orden={o} />}
    </div>
  );
}

function Dato({ titulo, valor }: { titulo: string; valor: any }) {
  return (
    <div>
      <div className="text-xs text-gray-500">{titulo}</div>
      <div className="font-medium">{valor || '—'}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------

type Accion = (nombre: string, fn: () => Promise<any>, exito?: string) => Promise<boolean>;

function Acciones({ orden: o, ocupado, accion, puedeOrdenes, puedeAutorizar }: {
  orden: any; ocupado: string; accion: Accion; puedeOrdenes: boolean; puedeAutorizar: boolean;
}) {
  const [repaso, setRepaso] = useState<any>(null);
  const [mirando, setMirando] = useState(false);
  const [panel, setPanel] = useState<'' | 'editar' | 'cancelar'>('');

  /* EL REPASO ANTES DEL BOTÓN. Liberar es lo que aparta el material, así que
   * la pantalla enseña primero qué va a pasar. */
  const repasar = async () => {
    setPanel('');
    setMirando(true);
    try {
      setRepaso((await api.revisarLiberacionOrden(o.id)).data);
    } catch (e: any) {
      avisar(mensajeDe(e));
    } finally {
      setMirando(false);
    }
  };

  const liberar = async (aunqueFalte: boolean) => {
    const ok = await accion('liberar',
      () => api.liberarOrdenProduccion(o.id, aunqueFalte),
      'Material apartado y receta congelada. Ya se puede consumir.');
    if (ok) setRepaso(null);
    else await repasar();          // algo cambió desde el repaso: se vuelve a mirar
  };

  const abrir = (p: 'editar' | 'cancelar') => { setRepaso(null); setPanel(p); };
  const viva = ['BORRADOR', 'AUTORIZADA', 'LIBERADA', 'EN_PROCESO'].includes(o.estado);

  return (
    <div className="mb-5">
      <div className="flex gap-2 flex-wrap">
        {o.estado === 'BORRADOR' && puedeAutorizar && (
          <Boton onClick={() => accion('autorizar',
            () => api.autorizarOrdenProduccion(o.id), 'Orden autorizada.')}
            cargando={ocupado === 'autorizar'} icono={<CheckCircle2 className="w-4 h-4" />}
            color="sky">Autorizar</Boton>
        )}
        {o.estado === 'AUTORIZADA' && puedeOrdenes && (
          <Boton onClick={repasar} cargando={mirando}
            icono={<Info className="w-4 h-4" />} color="amber">
            Repasar antes de liberar
          </Boton>
        )}
        {o.sePuedeEditar && puedeOrdenes && (
          <Boton onClick={() => abrir('editar')} icono={<Pencil className="w-4 h-4" />}
            color="slate">Cambiar datos</Boton>
        )}
        {o.estado === 'AUTORIZADA' && puedeAutorizar && (
          <Boton onClick={() => accion('borrador',
            () => api.regresarOrdenABorrador(o.id), 'De vuelta en borrador.')}
            cargando={ocupado === 'borrador'} icono={<Unlock className="w-4 h-4" />}
            color="slate">Regresar a borrador</Boton>
        )}
        {viva && puedeOrdenes && (
          <Boton onClick={() => abrir('cancelar')} icono={<Ban className="w-4 h-4" />}
            color="rose">Cancelar orden</Boton>
        )}
      </div>

      {panel === 'editar' && o.sePuedeEditar && (
        <EditarOrden key={o.id} orden={o} ocupado={ocupado} accion={accion}
          cerrar={() => setPanel('')} />
      )}
      {panel === 'cancelar' && viva && (
        <CancelarOrden orden={o} ocupado={ocupado} accion={accion}
          cerrar={() => setPanel('')} />
      )}
      {repaso && o.estado === 'AUTORIZADA' && (
        <Repaso repaso={repaso} cargando={ocupado === 'liberar'}
          liberar={liberar} cerrar={() => setRepaso(null)} />
      )}
    </div>
  );
}

function EditarOrden({ orden, ocupado, accion, cerrar }: {
  orden: any; ocupado: string; accion: Accion; cerrar: () => void;
}) {
  const [cantidad, setCantidad] = useState(String(num(orden.cantidad)));
  const [fechaPlan, setFechaPlan] = useState(aFechaISO(orden.fechaPlan));
  const [centroCostoId, setCentro] = useState<string>(orden.centroCostoId || '');
  const [notas, setNotas] = useState<string>(orden.notas || '');
  const cambiaCantidad = num(cantidad) !== num(orden.cantidad);

  const guardar = async () => {
    if (!esCantidad(cantidad)) {
      return avisar('Escribe la cantidad sólo con números y punto decimal, sin comas: '
        + '1250 o 12.5.');
    }
    const ok = await accion('editar', () => api.editarOrdenProduccion(orden.id, {
      cantidad: cantidad.trim(), fechaPlan: fechaPlan || null,
      centroCostoId: centroCostoId || null, notas: notas.trim() || null,
    }), 'Cambios guardados.');
    if (ok) cerrar();
  };

  return (
    <div className="mt-4 border rounded-lg p-4 max-w-2xl space-y-3">
      <h3 className="font-semibold">Cambiar datos de la orden</h3>
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-medium mb-1">Cantidad ({orden.unidad})</label>
          <input value={cantidad} onChange={(e) => setCantidad(e.target.value)}
            inputMode="decimal" aria-label="Cantidad" className="w-full border rounded px-3 py-2" />
        </div>
        <div>
          <label htmlFor="orden-fecha-cambio" className="block text-sm font-medium mb-1">Fecha planeada</label>
          <CampoFecha id="orden-fecha-cambio" value={fechaPlan} onChange={setFechaPlan} />
        </div>
      </div>
      {cambiaCantidad && orden.estado === 'AUTORIZADA' && (
        <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">
          Si cambias la cantidad, la orden regresa a borrador: la autorización era para{' '}
          {cifra(orden.cantidad)} {orden.unidad}.
        </p>
      )}
      <CentroCosto value={centroCostoId} onChange={setCentro} />
      <div>
        <label className="block text-sm font-medium mb-1">Notas</label>
        <textarea value={notas} onChange={(e) => setNotas(e.target.value)} rows={2}
          className="w-full border rounded px-3 py-2" />
      </div>
      <div className="flex gap-2">
        <Boton onClick={guardar} cargando={ocupado === 'editar'} color="indigo"
          icono={<CheckCircle2 className="w-4 h-4" />}>Guardar</Boton>
        <BotonTexto onClick={cerrar}>No cambiar nada</BotonTexto>
      </div>
    </div>
  );
}

function CancelarOrden({ orden, ocupado, accion, cerrar }: {
  orden: any; ocupado: string; accion: Accion; cerrar: () => void;
}) {
  const [motivo, setMotivo] = useState('');

  const cancelar = async () => {
    if (!motivo.trim()) return avisar('Escribe por qué se cancela.');
    if (await accion('cancelar',
      () => api.cancelarOrdenProduccion(orden.id, motivo), 'Orden cancelada.')) cerrar();
  };

  return (
    <div className="mt-4 border border-rose-200 rounded-lg p-4 max-w-2xl space-y-3">
      <h3 className="font-semibold">Cancelar la orden {orden.folio}</h3>
      <p className="text-sm text-gray-700">
        No tiene vuelta atrás. Se suelta el material que tenga apartado.
        {orden.enPoder?.length > 0 && (
          <> Lo que ya sacó <strong>no regresa solo</strong>: después de cancelar podrás
          capturar aquí mismo la devolución de lo que se pueda reusar.</>
        )}
      </p>
      <div>
        <label className="block text-sm font-medium mb-1">Por qué se cancela</label>
        <textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={2}
          aria-label="Motivo" placeholder="El cliente canceló el pedido…"
          className="w-full border rounded px-3 py-2" />
        <p className="text-xs text-gray-500 mt-1">
          Dentro de seis meses va a ser la única explicación de por qué no se hizo.
        </p>
      </div>
      <div className="flex gap-2">
        <Boton onClick={cancelar} cargando={ocupado === 'cancelar'} color="rose"
          icono={<Ban className="w-4 h-4" />}>Sí, cancelar la orden</Boton>
        <BotonTexto onClick={cerrar}>No, dejarla como está</BotonTexto>
      </div>
    </div>
  );
}

function Repaso({ repaso, cargando, liberar, cerrar }: {
  repaso: any; cargando: boolean; liberar: (aunqueFalte: boolean) => void; cerrar: () => void;
}) {
  const falta = repaso.faltantes.length > 0;
  return (
    <div className="mt-4 border rounded-lg p-4">
      <h3 className="font-semibold mb-2">Lo que pasaría al liberar</h3>

      {repaso.problemas.length > 0 && (
        <Recuadro tono="rosa" titulo="Esto impide liberar">
          {repaso.problemas.map((p: any) => (
            <li key={p.productId} className="border-l-2 border-rose-300 pl-2">
              <strong>{p.sku}</strong> — {p.producto}
              <div className="text-gray-700">{p.que}</div>
              <div className="text-gray-600 italic">
                {p.comoSeArregla}
                {p.esDeUnidades && (
                  <Link to={rutaUnidades(p.productId)}
                    className="ml-1 not-italic font-medium text-indigo-700 underline whitespace-nowrap">
                    Abrir {p.sku} ahí
                  </Link>
                )}
              </div>
            </li>
          ))}
        </Recuadro>
      )}
      {falta && (
        <Recuadro tono="ambar" titulo="No alcanza el material (se puede liberar igual)">
          {repaso.faltantes.map((f: any) => (
            <li key={f.productId}><strong>{f.sku}</strong>: {f.aviso}</li>
          ))}
        </Recuadro>
      )}
      {repaso.sinCosto.length > 0 && (
        <Recuadro tono="ambar" titulo="Material sin costo (se puede liberar igual)">
          {repaso.sinCosto.map((f: any) => (
            <li key={f.productId}><strong>{f.sku}</strong>: {f.que}</li>
          ))}
        </Recuadro>
      )}
      {repaso.sePuedeLiberar && !falta && (
        <div className="bg-emerald-50 border border-emerald-200 rounded p-3 mb-3 text-sm flex gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          Todo el material alcanza y las conversiones están.
        </div>
      )}

      <div className="overflow-x-auto border rounded-lg mb-3">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-left">
            <tr>
              <th className="px-3 py-2">Insumo</th>
              <th className="px-3 py-2 text-right">Pide la receta</th>
              <th className="px-3 py-2 text-right">Se aparta del almacén</th>
            </tr>
          </thead>
          <tbody>
            {repaso.insumos.map((i: any) => (
              <tr key={i.productId} className="border-t">
                <td className="px-3 py-2">
                  <span className="font-medium">{i.sku}</span>
                  <span className="text-gray-600"> — {i.producto}</span>
                </td>
                <td className="px-3 py-2 text-right text-gray-600">
                  {cifra(i.cantidadReceta)} {i.unidadReceta}
                  {num(i.mermaPct) > 0 && (
                    <div className="text-xs">incluye {cifra(i.mermaPct)}% de merma</div>
                  )}
                </td>
                <td className="px-3 py-2 text-right">
                  {i.impide ? <span className="text-rose-700">no se puede calcular</span>
                    : i.esOpcional
                      ? <span className="text-gray-500">opcional: no se aparta</span>
                      : <strong>{cifra(i.cantidadAlmacen)} {i.unidadAlmacen}</strong>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {repaso.avisos.length > 0 && (
        <ul className="text-xs text-gray-600 list-disc pl-4 mb-3 space-y-0.5">
          {repaso.avisos.map((a: string, i: number) => <li key={i}>{a}</li>)}
        </ul>
      )}

      <div className="flex gap-2">
        {repaso.sePuedeLiberar && (
          <Boton onClick={() => liberar(falta)} cargando={cargando}
            icono={<Lock className="w-4 h-4" />} color="amber">
            {falta ? 'Liberar aunque falte material' : 'Liberar y apartar el material'}
          </Boton>
        )}
        <BotonTexto onClick={cerrar}>Cerrar</BotonTexto>
      </div>
    </div>
  );
}

function Recuadro({ tono, titulo, children }: {
  tono: 'rosa' | 'ambar'; titulo: string; children: any;
}) {
  const c = tono === 'rosa'
    ? { caja: 'bg-rose-50 border-rose-200', texto: 'text-rose-800' }
    : { caja: 'bg-amber-50 border-amber-200', texto: 'text-amber-800' };
  return (
    <div className={`border rounded p-3 mb-3 ${c.caja}`}>
      <div className={`flex gap-2 font-medium ${c.texto}`}>
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /> {titulo}
      </div>
      <ul className="mt-2 space-y-2 text-sm">{children}</ul>
    </div>
  );
}

function Boton({ onClick, cargando = false, icono, color, children }: {
  onClick: () => void; cargando?: boolean; icono: any; color: string; children: any;
}) {
  const colores: Record<string, string> = {
    sky: 'bg-sky-700 hover:bg-sky-800 text-white',
    amber: 'bg-amber-700 hover:bg-amber-800 text-white',
    rose: 'bg-rose-600 hover:bg-rose-700 text-white',
    slate: 'bg-white hover:bg-gray-50 text-gray-800 border border-gray-300',
    indigo: 'bg-indigo-600 hover:bg-indigo-700 text-white',
  };
  return (
    <button onClick={onClick} disabled={cargando}
      className={`px-4 py-2 rounded-md text-sm font-medium flex items-center gap-2
                  disabled:opacity-50 ${colores[color] || colores.slate}`}>
      {cargando ? <Loader2 className="w-4 h-4 animate-spin" /> : icono}
      {children}
    </button>
  );
}

function BotonTexto({ onClick, children }: { onClick: () => void; children: any }) {
  return (
    <button onClick={onClick} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-900">
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------

function Insumos({ orden, ocupado, accion, puedeSoltar }: {
  orden: any; ocupado: string; accion: Accion; puedeSoltar: boolean;
}) {
  const soltar = async (i: any) => {
    const r = orden.reservas.find(
      (x: any) => x.productId === i.productId && x.estado === 'ACTIVA');
    if (!r) return;
    if (!(await confirmar(
      `¿Soltar los ${cifra(r.cantidad)} ${r.unidad} de ${i.sku} que esta orden tiene `
      + 'apartados?\n\nQuedan libres para cualquier otra. Esta orden podrá seguir sacando, '
      + 'pero sólo de lo que nadie más tenga apartado.'))) return;
    await accion(`soltar-${i.productId}`, () => api.soltarReservaOrden(r.id),
      'Material suelto.');
  };

  return (
    <div className="mb-5">
      <h3 className="font-semibold mb-2">Material de la orden</h3>
      <p className="text-sm text-gray-600 mb-2">
        Esto quedó <strong>congelado</strong> al liberar: aunque la receta cambie
        después, la orden sigue pidiendo lo que pidió.
      </p>
      <div className="overflow-x-auto border rounded-lg">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-left">
            <tr>
              <th className="px-3 py-2">Insumo</th>
              <th className="px-3 py-2 text-right">Pide la receta</th>
              <th className="px-3 py-2 text-right">Son del almacén</th>
              <th className="px-3 py-2 text-right">Consumido</th>
              <th className="px-3 py-2 text-right">Apartado</th>
              <th className="px-3 py-2">Avance</th>
            </tr>
          </thead>
          <tbody>
            {orden.insumos.map((i: any) => (
              <tr key={i.productId} className="border-t">
                <td className="px-3 py-2">
                  <div className="font-medium">{i.producto}</div>
                  <div className="text-xs text-gray-500">
                    {i.sku}{i.esOpcional && ' · opcional'}
                  </div>
                </td>
                <td className="px-3 py-2 text-right text-gray-600">
                  {cifra(i.cantidadReceta)} {i.unidadReceta}
                  {num(i.mermaPct) > 0 && (
                    <div className="text-xs">incluye {cifra(i.mermaPct)}% de merma</div>
                  )}
                </td>
                <td className="px-3 py-2 text-right font-medium">
                  {cifra(i.cantidadAlmacen)} {i.unidadAlmacen}
                  {i.factorOrigen && (
                    <div className="text-xs font-normal text-gray-500" title={i.factorOrigen}>
                      1 {i.unidadReceta} = {cifra(i.factorUsado)} {i.unidadAlmacen}
                    </div>
                  )}
                </td>
                <td className="px-3 py-2 text-right">{cifra(i.consumidoNeto)}</td>
                <td className="px-3 py-2 text-right">
                  {num(i.apartado) > 0 ? (
                    <>
                      {cifra(i.apartado)}
                      {puedeSoltar && (
                        <button onClick={() => soltar(i)}
                          disabled={ocupado === `soltar-${i.productId}`}
                          className="block ml-auto text-xs text-indigo-700 hover:underline">
                          soltar
                        </button>
                      )}
                    </>
                  ) : <span className="text-gray-400">—</span>}
                </td>
                <td className="px-3 py-2">
                  <div className="flex items-center gap-2">
                    <div className="w-20 h-2 bg-gray-200 rounded overflow-hidden">
                      <div className={i.excedido ? 'h-full bg-amber-500' : 'h-full bg-emerald-500'}
                        style={{ width: `${Math.min(100, num(i.avancePct))}%` }} />
                    </div>
                    <span className={`text-xs ${i.excedido ? 'text-amber-800 font-medium' : 'text-gray-600'}`}>
                      {cifra(i.avancePct)}%
                    </span>
                  </div>
                  {i.excedido && (
                    <div className="text-xs text-amber-800">se pasó de lo planeado</div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

type Modo = 'CONSUMO' | 'DEVOLUCION';

interface Captura {
  cantidades: Record<string, string>;
  /** LA CLAVE SE GENERA UNA VEZ POR CAPTURA Y NO CAMBIA MIENTRAS SE EDITA. Es lo
   *  que hace que dar el botón dos veces no mueva el material dos veces. */
  clave: string;
  /** Se mandó, no hubo respuesta y tampoco se pudo volver a leer la orden. */
  incierta: boolean;
}

const capturaVacia = (): Captura => ({ cantidades: {}, clave: claveNueva(), incierta: false });

function CapturaMaterial({ orden, refrescar }: { orden: any; refrescar: () => Promise<void> }) {
  const [modoElegido, setModo] = useState<Modo>('CONSUMO');
  /* Una captura POR MODO. Si compartieran estado, cambiar de pestaña con un
   * envío en duda tiraría su clave, y al volver se mandaría como si fuera otro. */
  const [capturas, setCapturas] = useState<Record<Modo, Captura>>(
    () => ({ CONSUMO: capturaVacia(), DEVOLUCION: capturaVacia() }));
  const [ocupado, setOcupado] = useState(false);

  // Una cancelada sólo devuelve; una recién liberada sólo saca.
  const modo: Modo = !orden.admiteConsumo ? 'DEVOLUCION'
    : !orden.admiteDevolucion ? 'CONSUMO' : modoElegido;
  const sacar = modo === 'CONSUMO';
  const cap = capturas[modo];

  const poner = (cambio: Partial<Captura>) =>
    setCapturas((c) => ({ ...c, [modo]: { ...c[modo], ...cambio } }));
  const limpiar = () => setCapturas((c) => ({ ...c, [modo]: capturaVacia() }));

  /* Al sacar, los insumos de la receta. Al devolver, lo que la orden tiene en
   * su poder, que puede no ser lo mismo. */
  const renglones: any[] = sacar
    ? orden.insumos.map((i: any) => ({
        productId: i.productId, sku: i.sku, producto: i.producto, unidad: i.unidadAlmacen,
        todo: num(i.pendiente) > 0 ? i.pendiente : null,
        nota: num(i.pendiente) > 0
          ? `${i.esOpcional ? 'opcional, hasta' : 'falta'} ${cifra(i.pendiente)} ${i.unidadAlmacen}`
          : 'completo',
      }))
    : orden.enPoder.map((m: any) => ({
        ...m, todo: m.cantidad, nota: `tiene ${cifra(m.cantidad)} ${m.unidad}`,
      }));

  const escritos = renglones.filter((r) => (cap.cantidades[r.productId] || '').trim() !== '');

  const aplicar = async () => {
    if (escritos.length === 0) return avisar('No hay nada capturado.');

    const malo = escritos.find((r) => !esCantidad(cap.cantidades[r.productId]));
    if (malo) {
      return avisar(`«${cap.cantidades[malo.productId]}» no sirve como cantidad de `
        + `${malo.sku}.\n\nEscríbela sólo con números y punto decimal, sin comas `
        + '(1250 o 12.5), o borra el renglón si no se va a mover.');
    }

    const lineas = escritos.map((r) => ({
      productId: r.productId, cantidad: cap.cantidades[r.productId].trim() }));
    const detalle = escritos.map((r) =>
      `${cifra(cap.cantidades[r.productId])} ${r.unidad} de ${r.sku}`).join('\n');
    /* En un reintento no se vuelve a preguntar: ya se confirmó, y leer «va a SALIR»
     * asusta cuando lo más probable es que ya haya salido. */
    if (!cap.incierta && !(await confirmar(
      `${sacar ? 'Va a SALIR del almacén' : 'Va a REGRESAR al almacén'}:\n\n${detalle}`))) return;

    setOcupado(true);
    try {
      const r = sacar
        ? await api.consumirEnOrden(orden.id, lineas, cap.clave)
        : await api.devolverDeOrden(orden.id, lineas, cap.clave);
      limpiar();
      if (r.data?.yaEstaba) {
        avisar('Esto ya se había aplicado. No se duplicó nada.');
      } else {
        const total = (r.data?.movimientos || [])
          .reduce((a: number, m: any) => a + num(m.costoTotal), 0);
        const sinPesos = (r.data?.movimientos || []).some((m: any) => m.costoTotal == null);
        avisar(sinPesos
          ? `Listo: ${sacar ? 'salió' : 'regresó'} el material.`
          : `Listo: ${sacar ? 'salieron' : 'regresaron'} ${dinero(total)} de material.`);
      }
      await refrescar();
    } catch (e: any) {
      /* FALLÓ, ¿PERO QUEDÓ O NO? Se le pregunta al servidor en vez de suponerlo:
       * si la orden ya trae un movimiento con esta clave, sí quedó. Se llama a la
       * API directamente porque react-query, sin conexión, se queda esperando. */
      const fresca = await api.ordenProduccion(orden.id).then((r) => r.data).catch(() => null);
      if (!fresca) {
        poner({ incierta: true });
        avisar('Se perdió la conexión y no se sabe si alcanzó a quedar.\n\nCuando vuelva, da '
          + 'otra vez al botón SIN cambiar las cantidades: si ya había quedado, el sistema '
          + 'lo reconoce y no lo duplica.');
      } else {
        const quedo = fresca.consumos.some((x: any) => x.claveEvento === cap.clave);
        if (quedo) limpiar(); else poner({ incierta: false });
        /* El 409 es la excepción: ahí sí quedó algo, pero con OTRAS cantidades, y
         * el mensaje del servidor dice cuáles. */
        avisar(quedo && e?.response?.status !== 409
          ? 'Se perdió la respuesta, pero el movimiento SÍ quedó. Lo ves abajo, en «Lo que '
            + 'ya se movió».'
          : mensajeDe(e));
        await refrescar();
      }
    } finally {
      setOcupado(false);
    }
  };

  return (
    <div className="mb-5 border rounded-lg p-4 bg-indigo-50/30">
      <h3 className="font-semibold mb-2">Mover material</h3>

      {orden.admiteConsumo && orden.admiteDevolucion && (
        <div className="flex gap-1 mb-3">
          {(['CONSUMO', 'DEVOLUCION'] as Modo[]).map((m, i) => (
            <button key={m} onClick={() => setModo(m)} disabled={ocupado}
              className={claseOpcion(i, modo === m)}>
              {m === 'CONSUMO' ? 'Sacar del almacén' : 'Devolver al almacén'}
            </button>
          ))}
        </div>
      )}
      <p className="text-sm text-gray-600 mb-3">
        {sacar ? (
          <>Lo que captures aquí <strong>baja del almacén de verdad</strong>. Puedes sacar
          una parte hoy y el resto después.</>
        ) : (
          <>Lo que sobró y se puede reusar: <strong>regresa al almacén</strong> y se le
          descuenta a la orden. Sólo aparece lo que la orden sacó.</>
        )}
      </p>

      {cap.incierta && (
        <Recuadro tono="ambar" titulo="No se sabe si esta captura quedó">
          <li>
            Vuelve a dar al botón sin cambiar las cantidades: si ya había quedado, el sistema
            lo reconoce y no lo duplica.
          </li>
        </Recuadro>
      )}

      <div className="space-y-2">
        {renglones.map((r) => (
          <div key={r.productId} className="flex items-center gap-3 flex-wrap">
            <div className="flex-1 min-w-[200px]">
              <span className="font-medium">{r.sku}</span>
              <span className="text-gray-600"> — {r.producto}</span>
              {r.nota && <div className="text-xs text-gray-500">{r.nota}</div>}
            </div>
            <input value={cap.cantidades[r.productId] || ''}
              onChange={(e) => poner({
                cantidades: { ...cap.cantidades, [r.productId]: e.target.value } })}
              inputMode="decimal" placeholder="0" disabled={ocupado || cap.incierta}
              aria-label={`Cantidad de ${r.sku}`}
              className="w-32 border rounded px-2 py-1 text-right disabled:bg-gray-100" />
            <span className="text-sm text-gray-500 w-12">{r.unidad}</span>
            <button onClick={() => poner({
                cantidades: { ...cap.cantidades, [r.productId]: String(r.todo) } })}
              disabled={r.todo == null || ocupado || cap.incierta}
              className="text-xs text-indigo-700 hover:underline w-20 text-left
                         disabled:invisible">
              {sacar ? 'lo que falta' : 'todo'}
            </button>
          </div>
        ))}
      </div>

      <div className="flex gap-2 mt-4">
        <Boton onClick={aplicar} cargando={ocupado} color="indigo"
          icono={sacar ? <PackageMinus className="w-4 h-4" /> : <PackagePlus className="w-4 h-4" />}>
          {sacar ? 'Sacar del almacén' : 'Devolver al almacén'}
          {escritos.length > 0 && ` (${escritos.length})`}
        </Boton>
        {escritos.length > 0 && !cap.incierta && (
          <BotonTexto onClick={limpiar}>Limpiar</BotonTexto>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

/**
 * Lo que lleva la orden además del material (fase 5). La gente es la REAL que
 * se le aplicó en un reparto; la máquina y la energía, las ESTÁNDAR de la receta
 * con las tarifas del día en que empezó.
 */
// ===========================================================================
// FASE 6 — LO PRODUCIDO: ENTREGAR, TERMINAR Y CERRAR
// ===========================================================================

const TIPO_ENTREGA: Record<string, string> = {
  PRINCIPAL: 'Buenas', SUBPRODUCTO: 'Subproducto', RECUPERABLE: 'Recuperable', MERMA: 'Merma',
};

/**
 * Lo que sale de la orden.
 *
 * EN PROCESO: entregas parciales; entran al almacén al COSTO ESTÁNDAR.
 * TERMINADA: ya no saca material; se devuelve lo que sobró, se aplican las
 *   últimas horas y se cierra. Al cerrar, la última entrega ABSORBE la
 *   diferencia contra el costo real.
 * CERRADA: la foto del costo.
 *
 * Quien no tiene «ver costos» ve las cantidades y nada en pesos: el servidor
 * ni siquiera se los manda.
 */
function Cierre({ orden, refrescar }: { orden: any; refrescar: () => Promise<void> }) {
  const { puede } = useCapacidades();
  const verCostos = puede(CAP.prodCostos);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['orden-cierre', orden.id, orden.estado],
    queryFn: () => api.cierreOrden(orden.id),
  });
  const c = data?.data;

  const [buenas, setBuenas] = useState('');
  const [merma, setMerma] = useState('');
  const [subs, setSubs] = useState<Record<string, string>>({});
  const [nota, setNota] = useState('');
  const [motivo, setMotivo] = useState('');
  /* Una clave por captura: si se pierde la respuesta, el reintento con la
   * misma clave no duplica la entrada al almacén. Cambia sólo al terminar bien. */
  const [clave, setClave] = useState(claveNueva);
  const [vista, setVista] = useState<any>(null);
  const [ocupado, setOcupado] = useState('');

  if (isLoading) return <Cargando que="lo producido" />;
  if (error || !c) return <NoCargo error={error} />;

  const limpiar = () => {
    setBuenas(''); setMerma(''); setSubs({}); setNota(''); setMotivo('');
    setVista(null); setClave(claveNueva());
  };
  const recargar = async () => { await refetch(); await refrescar(); };

  /** Lo capturado, revisado. Devuelve null y avisa si algo no es cantidad. */
  const captura = () => {
    const malos = [
      ['las piezas buenas', buenas], ['la merma', merma],
      ...c.secundarias.map((s: any) => [s.nombre, subs[s.productId] || '']),
    ].filter(([, v]) => v.trim() !== '' && !esCantidad(v));
    if (malos.length) {
      avisar(`«${malos[0][1]}» no sirve como cantidad de ${malos[0][0]}.\n\n`
        + 'Escríbela sólo con números y punto decimal, sin comas (1250 o 12.5).');
      return null;
    }
    return {
      buenas: buenas.trim() || undefined,
      merma: merma.trim() || undefined,
      subproductos: c.secundarias
        .filter((s: any) => (subs[s.productId] || '').trim() !== '')
        .map((s: any) => ({ productId: s.productId, cantidad: subs[s.productId].trim() })),
      nota: nota.trim() || undefined,
    };
  };

  const correr = async (nombre: string, fn: () => Promise<any>) => {
    setOcupado(nombre);
    try { return await fn(); } catch (e: any) { avisar(mensajeDe(e)); return null; } finally { setOcupado(''); }
  };

  const entregar = async () => {
    const d = captura();
    if (!d) return;
    if (!d.buenas && !d.merma && d.subproductos.length === 0) return avisar('No hay nada capturado.');
    if (!(await confirmar(`Va a ENTRAR al almacén ${c.producto.sku}:\n\n`
      + `${d.buenas ? `${cifra(d.buenas)} ${c.unidad} buenas\n` : ''}`
      + `${d.merma ? `${cifra(d.merma)} ${c.unidad} de merma (no entra al almacén)\n` : ''}`
      + d.subproductos.map((s: any) => `${cifra(s.cantidad)} de ${c.secundarias.find((x: any) => x.productId === s.productId)?.nombre}`).join('\n')
      + '\n\nLas piezas buenas entran al COSTO ESTÁNDAR; el cierre corrige contra el real.'))) return;
    const r = await correr('entregar', () => api.entregarOrden(orden.id, { ...d, claveEvento: clave }));
    if (r) {
      avisar(r.data?.yaEstaba ? 'Esta entrega ya se había aplicado. No se duplicó nada.' : 'Entregado al almacén.');
      limpiar();
      await recargar();
    }
  };

  const terminar = async () => {
    if (!(await confirmar('¿Terminar la orden?\n\nYa no sacará material y se suelta lo que '
      + 'quedaba apartado. Todavía podrás devolver lo que sobró, aplicar las últimas horas y '
      + 'capturar lo que falte por entregar al cerrarla. Si te equivocas, se puede reanudar.'))) return;
    if (await correr('terminar', () => api.terminarOrden(orden.id))) { avisar('Orden terminada.'); await recargar(); }
  };

  const reanudar = async () => {
    if (await correr('reanudar', () => api.reanudarOrden(orden.id))) { avisar('La orden vuelve a estar en proceso.'); await recargar(); }
  };

  const calcular = async () => {
    const d = captura();
    if (!d) return;
    const r = await correr('calcular', () => api.cerrarOrden(orden.id, { ...d, vistaPrevia: true }));
    if (r) setVista(r.data);
  };

  const cerrar = async () => {
    const d = captura();
    if (!d || !vista) return;
    if (vista.resultado.exigeMotivo && !motivo.trim()) {
      return avisar('Hay merma anormal: escribe el motivo para cerrar.');
    }
    if (!(await confirmar('¿Cerrar la orden y fijar su costo?\n\nLa última entrega entra al '
      + 'almacén y el costo YA NO CAMBIA: después no se aplican horas ni se devuelve material.'))) return;
    const r = await correr('cerrar', () => api.cerrarOrden(orden.id,
      { ...d, motivo: motivo.trim() || undefined, claveEvento: clave }));
    if (r) {
      /* Fase 7: la póliza sale sola al cerrar. Si no pudo, la orden queda
       * cerrada igual y la póliza espera; se dice aquí para que nadie la busque. */
      const pol = r.data?.poliza;
      const dePoliza = !pol ? ''
        : pol.estado === 'HECHA' || pol.estado === 'YA_ESTABA' ? `\n\nSe asentó la póliza ${pol.folio} del ${pol.fecha}.`
        : pol.estado === 'PENDIENTE' ? `\n\nLa póliza quedó PENDIENTE: ${pol.motivo}\nLa ves en Producción → Contabilización.`
        : '';
      /* Fase 8 (A5): si la merma se salió del patrón de la receta, se dice. */
      const rm = r.data?.revisionMerma;
      const deMerma = rm?.fuera ? `\n\n${rm.frase}` : '';
      avisar((r.data?.aviso || 'Orden cerrada. Su costo quedó fijo.') + dePoliza + deMerma);
      limpiar();
      await recargar();
    }
  };

  const campo = (titulo: string, valor: string, poner: (v: string) => void, unidad: string) => (
    <label className="text-sm">
      <span className="block text-xs text-gray-600 mb-1">{titulo}</span>
      <span className="flex items-center gap-1">
        <input value={valor} onChange={(e) => { poner(e.target.value); setVista(null); }}
          inputMode="decimal" className="border rounded px-2 py-1 w-32 text-right" />
        <span className="text-gray-500 text-xs">{unidad}</span>
      </span>
    </label>
  );

  const foto = c.costos;
  const r = vista?.resultado;

  return (
    <div className="mb-5 border rounded-lg p-4">
      <div className="flex items-baseline justify-between mb-3 flex-wrap gap-2">
        <h3 className="font-semibold">Lo producido</h3>
        <div className="text-sm text-gray-700">
          Entregadas: <strong>{cifra(c.buenasEntregadas)}</strong> de {cifra(c.cantidadPlaneada)} {c.unidad}
          {num(c.mermaReportada) > 0 && <> · merma {cifra(c.mermaReportada)}</>}
          {c.toleranciaPct != null
            ? <span className="text-gray-500"> · merma normal hasta {cifra(c.toleranciaPct)}%</span>
            : <span className="text-amber-700"> · la receta no dice qué merma es normal</span>}
        </div>
      </div>

      {verCostos && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3 text-sm">
          <Dato titulo={c.estandar?.fijo ? 'Costo estándar (fijado)' : 'Costo estándar (si se entregara hoy)'}
            valor={c.estandar ? dineroFino(c.estandar.unitario) : c.estandarError || '—'} />
          <Dato titulo="Valor ya entregado" valor={dinero(c.valorEntregado)} />
          <Dato titulo="Costo real hasta hoy" valor={dinero(c.costoReal?.total)} />
          {foto && <Dato titulo="Costo unitario real" valor={dineroFino(foto.costoUnitario)} />}
        </div>
      )}

      {c.entregas.length > 0 && (
        <div className="overflow-x-auto border rounded mb-3">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left">
              <tr>
                <th className="px-3 py-1.5">Cuándo</th>
                <th className="px-3 py-1.5">Qué</th>
                <th className="px-3 py-1.5">Producto</th>
                <th className="px-3 py-1.5 text-right">Cantidad</th>
                {verCostos && <th className="px-3 py-1.5 text-right">Costo unitario</th>}
                {verCostos && <th className="px-3 py-1.5 text-right">Valor</th>}
              </tr>
            </thead>
            <tbody>
              {c.entregas.map((e: any) => (
                <tr key={e.id} className="border-t">
                  <td className="px-3 py-1.5 whitespace-nowrap">{e.cuando}</td>
                  <td className="px-3 py-1.5">
                    {TIPO_ENTREGA[e.tipo] || e.tipo}
                    {e.esCierre && <span className="ml-1 text-xs text-emerald-700">(cierre)</span>}
                  </td>
                  <td className="px-3 py-1.5">{e.sku} — {e.producto}</td>
                  <td className="px-3 py-1.5 text-right">{cifra(e.cantidad)} {e.unidad}</td>
                  {verCostos && <td className="px-3 py-1.5 text-right">{e.tipo === 'MERMA' ? '' : dineroFino(e.costoUnitario)}</td>}
                  {verCostos && <td className="px-3 py-1.5 text-right">{e.tipo === 'MERMA' ? '' : dinero(e.costoTotal)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {c.repartosPendientes?.length > 0 && c.estado !== 'CERRADA' && (
        <Recuadro tono="ambar" titulo="Hay horas propuestas sin aplicar">
          {c.repartosPendientes.map((p: any) => (
            <li key={p.id}>
              El reparto del {p.desde} al {p.hasta} le toca a esta orden. Aplícalo o descártalo
              en <Link to={PANTALLAS.manoObra.to} className="text-sky-700 underline">Mano de obra</Link> antes
              de cerrar: si no, esas horas ya no entran.
            </li>
          ))}
        </Recuadro>
      )}

      {(c.puede.entregar || c.puede.cerrar) && (
        <div className="bg-gray-50 border rounded p-3 mb-3">
          <p className="text-sm text-gray-700 mb-2">
            {c.puede.entregar
              ? 'Entrega parcial: lo que ya salió. Las piezas buenas entran al almacén al costo estándar.'
              : 'Lo que falta por entregar se captura aquí y entra al cerrar, absorbiendo la diferencia contra el costo real.'}
          </p>
          <div className="flex flex-wrap gap-4">
            {campo('Piezas buenas', buenas, setBuenas, c.unidad)}
            {campo('Merma', merma, setMerma, c.unidad)}
            {c.secundarias.map((s: any) => (
              <div key={s.productId}>
                {campo(`${s.tipo === 'SUBPRODUCTO' ? 'Subproducto' : 'Recuperable'}: ${s.nombre}`,
                  subs[s.productId] || '', (v) => setSubs((x) => ({ ...x, [s.productId]: v })), s.unidad)}
              </div>
            ))}
          </div>
          <input value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Nota (opcional)"
            className="border rounded px-2 py-1 text-sm w-full mt-3" maxLength={300} />

          <div className="flex gap-2 flex-wrap mt-3">
            {c.puede.entregar && (
              <Boton onClick={entregar} cargando={ocupado === 'entregar'}
                icono={<PackageCheck className="w-4 h-4" />} color="indigo">Entregar al almacén</Boton>
            )}
            {c.puede.cerrar && (
              <Boton onClick={calcular} cargando={ocupado === 'calcular'}
                icono={<Info className="w-4 h-4" />} color="amber">Calcular el cierre</Boton>
            )}
          </div>
        </div>
      )}

      {vista && r && c.puede.cerrar && (
        <div className="border border-amber-300 bg-amber-50 rounded p-3 mb-3 text-sm">
          <div className="font-medium mb-2">Así quedaría el cierre</div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Dato titulo="Buenas en total" valor={`${cifra(r.buenas)} ${c.unidad}`} />
            <Dato titulo="Merma" valor={`${cifra(r.merma)} (${cifra(r.mermaPct ?? 0)}%)`} />
            <Dato titulo="Merma normal permitida" valor={cifra(r.mermaNormalPermitida)} />
            <Dato titulo="Merma anormal" valor={cifra(r.mermaAnormal)} />
            {verCostos && <>
              <Dato titulo="Costo real" valor={dinero(r.costoReal)} />
              <Dato titulo="Menos subproductos" valor={dinero(r.valorSubproductos)} />
              <Dato titulo="Merma anormal al resultado" valor={dinero(r.costoMermaAnormal)} />
              <Dato titulo="Costo unitario de las buenas" valor={dineroFino(r.costoUnitario)} />
              <Dato titulo="Ya entregado (al estándar)" valor={dinero(r.valorEntregadoPrevio)} />
              <Dato titulo="Entra con la última entrega" valor={dinero(r.costoUltimaEntrega)} />
              <Dato titulo="Variación del periodo" valor={dinero(r.variacion)} />
            </>}
          </div>
          {r.avisos?.length > 0 && (
            <ul className="mt-2 text-xs text-amber-900 space-y-0.5">
              {r.avisos.map((a: string, i: number) => (
                <li key={i} className="flex gap-1"><Info className="w-3.5 h-3.5 mt-0.5 shrink-0" /> {a}</li>
              ))}
            </ul>
          )}
          {r.exigeMotivo && (
            <label className="block mt-3">
              <span className="block text-xs text-rose-800 mb-1">
                Hay merma anormal: su costo sale al resultado. ¿Por qué pasó?
              </span>
              <input value={motivo} onChange={(e) => setMotivo(e.target.value)}
                className="border rounded px-2 py-1 w-full" maxLength={300} />
            </label>
          )}
          <div className="mt-3">
            <Boton onClick={cerrar} cargando={ocupado === 'cerrar'}
              icono={<Lock className="w-4 h-4" />} color="sky">Cerrar y fijar el costo</Boton>
          </div>
        </div>
      )}

      <div className="flex gap-2 flex-wrap">
        {c.puede.terminar && (
          <Boton onClick={terminar} cargando={ocupado === 'terminar'}
            icono={<Flag className="w-4 h-4" />} color="slate">Terminar la orden</Boton>
        )}
        {c.puede.reanudar && (
          <Boton onClick={reanudar} cargando={ocupado === 'reanudar'}
            icono={<Play className="w-4 h-4" />} color="slate">Reanudar</Boton>
        )}
      </div>

      {foto && (
        <div className="mt-3 text-sm border-t pt-3">
          <div className="font-medium mb-2">Costo fijado al cerrar</div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Dato titulo="Buenas" valor={`${cifra(foto.buenas)} ${c.unidad}`} />
            <Dato titulo="Merma (anormal)" valor={`${cifra(foto.merma)} (${cifra(foto.mermaAnormal)})`} />
            {verCostos && <>
              <Dato titulo="Material" valor={dinero(foto.material)} />
              <Dato titulo="Mano de obra" valor={dinero(foto.manoObra)} />
              <Dato titulo="Máquina" valor={dinero(foto.maquina)} />
              <Dato titulo="Energía" valor={dinero(foto.energia)} />
              <Dato titulo="Merma anormal al resultado" valor={dinero(foto.costoMermaAnormal)} />
              <Dato titulo="Variación del periodo" valor={dinero(foto.variacion)} />
            </>}
          </div>
          {!verCostos && (
            <p className="text-xs text-gray-500 mt-2">
              Los importes los ve quien tiene «Producción: ver costos, tarifas e importes».
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function Conversion({ orden }: { orden: any }) {
  const { puede } = useCapacidades();
  const verCostos = puede(CAP.prodCostos);
  const { data, isLoading, error } = useQuery({
    queryKey: ['orden-conversion', orden.id, orden.estado, orden.costoMaterial],
    queryFn: () => api.conversionOrden(orden.id),
  });
  const c = data?.data;
  if (isLoading) return <Cargando que="la mano de obra y la máquina" />;
  if (error || !c) return <NoCargo error={error} />;

  return (
    <div className="mb-5">
      <div className="flex items-baseline justify-between mb-2">
        <h3 className="font-semibold">Mano de obra, máquina y energía</h3>
        <Link to={PANTALLAS.manoObra.to} className="text-sm text-sky-700 hover:underline">
          Repartir horas del checador
        </Link>
      </div>
      <div className="overflow-x-auto border rounded-lg">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-left">
            <tr>
              <th className="px-3 py-2">Concepto</th>
              <th className="px-3 py-2">De dónde sale</th>
              <th className="px-3 py-2 text-right">Cantidad</th>
              {verCostos && <th className="px-3 py-2 text-right">Importe</th>}
            </tr>
          </thead>
          <tbody>
            <tr className="border-t">
              <td className="px-3 py-2">Material</td>
              <td className="px-3 py-2 text-gray-600">lo que salió del almacén, menos lo devuelto</td>
              <td />
              {verCostos && <td className="px-3 py-2 text-right">{dinero(c.material)}</td>}
            </tr>
            <tr className="border-t">
              <td className="px-3 py-2">Mano de obra</td>
              <td className="px-3 py-2 text-gray-600">
                horas reales aplicadas (la receta pide {cifra(c.manoObra.horasEstandar)} h)
                {c.manoObra.porPersona.map((p: any) => (
                  <div key={p.recursoId} className="text-xs">
                    {p.persona}: {cifra(p.horas)} h en {p.dias} día(s){verCostos && <> · {dinero(p.importe)}</>}
                  </div>
                ))}
              </td>
              <td className="px-3 py-2 text-right">{cifra(c.manoObra.horasAplicadas)} h</td>
              {verCostos && <td className="px-3 py-2 text-right">{dinero(c.manoObra.importe)}</td>}
            </tr>
            <tr className="border-t">
              <td className="px-3 py-2">Máquina</td>
              <td className="px-3 py-2 text-gray-600">
                estándar de la receta, tarifas del {c.fechaTarifas}
                {c.maquina.renglones.filter((r: any) => r.maquina).map((r: any) => (
                  <div key={r.secuencia} className="text-xs">
                    {r.secuencia}. {r.etapa} — {r.maquina}: {cifra(r.horas)} h
                    {verCostos && r.importe != null && <> × {dineroFino(r.tarifaHora)} = {dinero(r.importe)}</>}
                  </div>
                ))}
              </td>
              <td className="px-3 py-2 text-right">{cifra(c.maquina.horas)} h</td>
              {verCostos && <td className="px-3 py-2 text-right">{dinero(c.maquina.importe)}</td>}
            </tr>
            <tr className="border-t">
              <td className="px-3 py-2">Energía</td>
              <td className="px-3 py-2 text-gray-600">consumo declarado de cada máquina</td>
              <td className="px-3 py-2 text-right">{cifra(c.energia.kwh)} kWh</td>
              {verCostos && <td className="px-3 py-2 text-right">{dinero(c.energia.importe)}</td>}
            </tr>
          </tbody>
          {verCostos && (
            <tfoot className="border-t bg-gray-50 font-semibold">
              <tr>
                <td className="px-3 py-2" colSpan={3}>Total hasta hoy</td>
                <td className="px-3 py-2 text-right">{dinero(c.total)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {c.avisos?.length > 0 && (
        <ul className="mt-2 text-xs text-amber-800 space-y-0.5">
          {c.avisos.map((a: string, i: number) => (
            <li key={i} className="flex gap-1"><Info className="w-3.5 h-3.5 mt-0.5 shrink-0" /> {a}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Movimientos({ orden }: { orden: any }) {
  const verCostos = useCapacidades().puede(CAP.prodCostos);
  return (
    <div className="mb-5">
      <h3 className="font-semibold mb-2">Lo que ya se movió</h3>
      <div className="overflow-x-auto border rounded-lg">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-left">
            <tr>
              <th className="px-3 py-2">Cuándo</th>
              <th className="px-3 py-2">Insumo</th>
              <th className="px-3 py-2">Qué</th>
              <th className="px-3 py-2 text-right">Cantidad</th>
              {verCostos && <th className="px-3 py-2 text-right">Costo unitario</th>}
              {verCostos && <th className="px-3 py-2 text-right">Costo</th>}
              <th className="px-3 py-2">Quién</th>
            </tr>
          </thead>
          <tbody>
            {orden.consumos.map((c: any) => {
              const dev = c.tipo === 'DEVOLUCION';
              return (
                <tr key={c.id} className="border-t">
                  <td className="px-3 py-2 text-gray-600 whitespace-nowrap">{c.cuando}</td>
                  <td className="px-3 py-2">
                    <div>{c.producto}</div>
                    <div className="text-xs text-gray-500">{c.sku}</div>
                  </td>
                  <td className="px-3 py-2">
                    <span className={`px-2 py-0.5 rounded text-xs font-medium border ${dev
                      ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                      : 'bg-amber-100 text-amber-800 border-amber-300'}`}>
                      {dev ? 'Devolución' : 'Consumo'}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right">
                    {cifra(c.cantidad)} <span className="text-gray-500">{c.unidad}</span>
                  </td>
                  {verCostos && (
                    <td className="px-3 py-2 text-right text-gray-600">
                      {c.costoUnitario == null ? '—' : dineroFino(c.costoUnitario)}
                    </td>
                  )}
                  {verCostos && (
                    <td className="px-3 py-2 text-right font-medium">
                      {c.costoTotal == null ? '—' : `${dev ? '−' : ''}${dinero(c.costoTotal)}`}
                    </td>
                  )}
                  <td className="px-3 py-2 text-gray-600">{c.quien || '—'}</td>
                </tr>
              );
            })}
          </tbody>
          {verCostos && orden.costoMaterial != null && (
            <tfoot>
              <tr className="border-t bg-gray-50 font-medium">
                <td className="px-3 py-2" colSpan={5}>Material cargado a la orden</td>
                <td className="px-3 py-2 text-right">{dinero(orden.costoMaterial)}</td>
                <td />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {verCostos && <p className="text-xs text-gray-500 mt-1">
        El costo es el que aplicó el almacén al momento de mover, no un promedio
        calculado después: si la empresa cuesta por capas, es el costo real de
        las capas que se gastaron.
      </p>}
    </div>
  );
}

function Bitacora({ orden }: { orden: any }) {
  return (
    <div className="mb-5">
      <h3 className="font-semibold mb-2">Historia de la orden</h3>
      <div className="border rounded-lg divide-y">
        {orden.eventos.map((e: any) => (
          <div key={e.id} className="px-3 py-2 text-sm flex gap-3 items-start">
            <span className="text-gray-500 shrink-0 w-36">{e.cuando}</span>
            <span className="shrink-0">
              {e.antes && e.antes !== e.despues
                && <span className="text-gray-500">{nombreEstado(e.antes)} → </span>}
              <strong>{nombreEstado(e.despues)}</strong>
            </span>
            <span className="text-gray-600 flex-1">{e.detalle}</span>
            <span className="text-gray-500 text-xs">{e.quien}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default OrdenesProduccionPage;
