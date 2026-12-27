/**
 * ÓRDENES DE PRODUCCIÓN — fase 4 del motor de producción.
 *
 * ESTA ES LA PRIMERA PANTALLA QUE MUEVE EL ALMACÉN DE VERDAD.
 * Hasta la fase 3 todo era cálculo: lo que costaría, lo que haría falta. Aquí
 * se baja material del almacén. Por eso la pantalla insiste en tres cosas:
 *
 * 1. ANTES DE LIBERAR SE ENSEÑA EL REPASO. Qué conversiones faltan (eso
 *    impide liberar) y qué material no alcanza (eso sólo avisa). El botón no
 *    es nunca una sorpresa.
 *
 * 2. CADA CAPTURA DE CONSUMO LLEVA UNA CLAVE, GENERADA UNA SOLA VEZ. Si el
 *    internet se cae a media captura y el operador vuelve a dar «Consumir»,
 *    la clave viaja igual y el servidor contesta «esto ya se aplicó» en vez
 *    de bajar el material dos veces. La clave se renueva sólo cuando la
 *    captura se aplica o se vacía.
 *
 * 3. LO DISPONIBLE NO ES LO QUE HAY. De las existencias se resta lo que otras
 *    órdenes ya apartaron y lo que la tienda tiene vendido sin entregar. La
 *    pantalla enseña las tres cifras por separado, porque «hay 500 y sólo
 *    puedes usar 80» es una frase que hay que poder explicar.
 *
 * LAS FECHAS LLEGAN YA EN DD/MM/AAAA DESDE EL SERVIDOR, formateadas con
 * TO_CHAR en Postgres. No se vuelven a tocar aquí: un DATE que viaja como
 * objeto Date pasa por la zona horaria y un 01/03 puede acabar enseñándose
 * como 28/02.
 *
 * LO QUE AQUÍ NO SE HACE
 * Dar entrada al producto terminado y armar la póliza. Eso es la fase 5 y la
 * 7. Una orden llega hasta EN PROCESO y de momento se cierra a mano.
 */
import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ClipboardList, Plus, Loader2, AlertTriangle, Info, CheckCircle2,
  PackageMinus, PackagePlus, Ban, Lock, Unlock, ArrowLeft, RefreshCw,
} from 'lucide-react';
import api from '@/services/api';
import { avisar, confirmar } from '@/utils/avisos';
import { claseOpcion } from '@/utils/coloresOpciones';
import ComboBuscable from '@/components/ComboBuscable';

const TABS = ['Órdenes', 'Nueva orden'] as const;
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

const dinero = (v: any) =>
  num(v).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });

export function OrdenesProduccionPage() {
  const [tab, setTab] = useState<Tab>('Órdenes');
  const [abierta, setAbierta] = useState<string | null>(null);

  return (
    <div className="p-6 max-w-[1200px] mx-auto">
      <div className="flex items-center gap-3 mb-1">
        <ClipboardList className="w-7 h-7 text-indigo-600" />
        <h1 className="text-2xl font-bold">Órdenes de producción</h1>
      </div>
      <p className="text-sm text-gray-600 mb-5">
        Lo que se va a fabricar, con qué material y cuánto se lleva consumido.
        Liberar aparta el material; consumir lo baja del almacén.
      </p>

      {abierta ? (
        <DetalleOrden id={abierta} onCerrar={() => setAbierta(null)} />
      ) : (
        <>
          <div className="flex gap-1 mb-5">
            {TABS.map((t, i) => (
              <button key={t} onClick={() => setTab(t)} className={claseOpcion(i, tab === t)}>
                {t}
              </button>
            ))}
          </div>
          {tab === 'Órdenes' && <ListaOrdenes onAbrir={setAbierta} />}
          {tab === 'Nueva orden' && (
            <NuevaOrden onCreada={(id) => { setAbierta(id); setTab('Órdenes'); }} />
          )}
        </>
      )}
    </div>
  );
}

// ===========================================================================
// LA LISTA
// ===========================================================================

function ListaOrdenes({ onAbrir }: { onAbrir: (id: string) => void }) {
  const [estado, setEstado] = useState('');

  const { data, isLoading } = useQuery({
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
        <label className="text-sm text-gray-700">Estado</label>
        <select value={estado} onChange={(e) => setEstado(e.target.value)}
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

      {isLoading ? (
        <div className="flex items-center gap-2 text-gray-500 py-8">
          <Loader2 className="w-4 h-4 animate-spin" /> Cargando…
        </div>
      ) : filas.length === 0 ? (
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
                <th className="px-3 py-2 text-right">Avance</th>
              </tr>
            </thead>
            <tbody>
              {filas.map((o) => (
                <tr key={o.id}
                  onClick={() => onAbrir(o.id)}
                  className="border-t hover:bg-indigo-50 cursor-pointer">
                  <td className="px-3 py-2 font-mono">{o.folio}</td>
                  <td className="px-3 py-2">
                    <div className="font-medium">{o.producto}</div>
                    <div className="text-xs text-gray-500">{o.sku}</div>
                  </td>
                  <td className="px-3 py-2 text-right">
                    {cifra(o.cantidad)} <span className="text-gray-500">{o.unidad}</span>
                  </td>
                  <td className="px-3 py-2">
                    <span className={`px-2 py-0.5 rounded border text-xs font-medium ${COLOR_ESTADO[o.estado] || ''}`}>
                      {nombreEstado(o.estado)}
                    </span>
                  </td>
                  <td className="px-3 py-2">{o.fechaPlan || '—'}</td>
                  <td className="px-3 py-2 text-right">
                    {o.consumos > 0
                      ? <span className="text-gray-700">{o.consumos} mov.</span>
                      : <span className="text-gray-400">—</span>}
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

// ===========================================================================
// EL ALTA
// ===========================================================================

function NuevaOrden({ onCreada }: { onCreada: (id: string) => void }) {
  const [versionId, setVersionId] = useState('');
  const [cantidad, setCantidad] = useState('');
  const [almacenInsumosId, setAlmacenInsumos] = useState('');
  const [almacenTerminadoId, setAlmacenTerminado] = useState('');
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

  /* getWarehouses() ya deja fuera los inactivos: no hace falta filtrar aqui.
   * Y un filtro sobre un campo que no viene -`w.isActive !== false` cuando el
   * campo es undefined- deja pasar todo y da falsa tranquilidad. */
  const listaAlmacenes: any[] = almacenes?.data || [];

  const guardar = async () => {
    if (!versionId) return avisar('Falta decir qué receta se va a producir.');
    if (num(cantidad) <= 0) return avisar('La cantidad tiene que ser mayor que cero.');
    if (!almacenInsumosId) return avisar('Falta el almacén de donde sale la materia prima.');
    if (!almacenTerminadoId) return avisar('Falta el almacén donde entra el terminado.');

    setGuardando(true);
    try {
      const r = await api.crearOrdenProduccion({
        versionId, cantidad, almacenInsumosId, almacenTerminadoId,
        fechaPlan: fechaPlan || undefined, notas: notas || undefined,
      });
      await avisar(`Orden ${r.data.folio} creada en borrador. Autorízala y libérala `
        + 'para apartar el material.');
      onCreada(r.data.id);
    } catch (e: any) {
      await avisar(e?.response?.data?.message || e.message || 'No se pudo crear.');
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
          <input value={cantidad} onChange={(e) => setCantidad(e.target.value)}
            inputMode="decimal" placeholder="14285"
            className="w-full border rounded px-3 py-2" />
          <p className="text-xs text-gray-500 mt-1">
            En la unidad de la receta. El material se calcula a escala: la mitad
            del lote lleva la mitad de cada insumo.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium mb-1">Material sale de</label>
            <select value={almacenInsumosId} onChange={(e) => setAlmacenInsumos(e.target.value)}
              className="w-full border rounded px-3 py-2">
              <option value="">Elige…</option>
              {listaAlmacenes.map((w: any) => (
                <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Terminado entra a</label>
            <select value={almacenTerminadoId} onChange={(e) => setAlmacenTerminado(e.target.value)}
              className="w-full border rounded px-3 py-2">
              <option value="">Elige…</option>
              {listaAlmacenes.map((w: any) => (
                <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium mb-1">Fecha planeada (opcional)</label>
          <input type="date" value={fechaPlan} onChange={(e) => setFechaPlan(e.target.value)}
            className="border rounded px-3 py-2" />
        </div>

        <div>
          <label className="block text-sm font-medium mb-1">Notas (opcional)</label>
          <textarea value={notas} onChange={(e) => setNotas(e.target.value)} rows={2}
            className="w-full border rounded px-3 py-2" />
        </div>

        <button onClick={guardar} disabled={guardando}
          className="px-5 py-2.5 bg-indigo-600 text-white rounded-md font-medium
                     hover:bg-indigo-700 disabled:opacity-50 flex items-center gap-2">
          {guardando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
          Crear en borrador
        </button>
      </div>
    </div>
  );
}

// ===========================================================================
// EL DETALLE: donde se libera y se consume
// ===========================================================================

function DetalleOrden({ id, onCerrar }: { id: string; onCerrar: () => void }) {
  const qc = useQueryClient();
  const [ocupado, setOcupado] = useState('');

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['orden-produccion', id],
    queryFn: () => api.ordenProduccion(id),
  });
  const o = data?.data;

  const refrescar = async () => {
    await refetch();
    qc.invalidateQueries({ queryKey: ['ordenes-produccion'] });
  };

  const accion = async (nombre: string, fn: () => Promise<any>, exito?: string) => {
    setOcupado(nombre);
    try {
      const r = await fn();
      if (r?.data?.aviso) await avisar(r.data.aviso);
      else if (exito) await avisar(exito);
      await refrescar();
    } catch (e: any) {
      await avisar(e?.response?.data?.message || e.message || 'No se pudo.');
    } finally {
      setOcupado('');
    }
  };

  if (isLoading || !o) {
    return (
      <div className="flex items-center gap-2 text-gray-500 py-8">
        <Loader2 className="w-4 h-4 animate-spin" /> Cargando la orden…
      </div>
    );
  }

  return (
    <div>
      <button onClick={onCerrar}
        className="text-sm text-gray-600 hover:text-gray-900 flex items-center gap-1 mb-4">
        <ArrowLeft className="w-4 h-4" /> Volver a la lista
      </button>

      {/* Cabecera */}
      <div className="border rounded-lg p-4 mb-5">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <div className="flex items-center gap-3">
              <span className="font-mono text-lg font-bold">{o.folio}</span>
              <span className={`px-2 py-0.5 rounded border text-xs font-medium ${COLOR_ESTADO[o.estado] || ''}`}>
                {nombreEstado(o.estado)}
              </span>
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
          <Dato titulo="Planeada" valor={o.fechaPlan} />
          <Dato titulo="Receta" valor={o.receta} />
        </div>

        {o.motivoCancela && (
          <div className="mt-3 bg-rose-50 border border-rose-200 rounded p-2 text-sm">
            <strong>Cancelada:</strong> {o.motivoCancela}
          </div>
        )}
      </div>

      <Acciones orden={o} ocupado={ocupado} accion={accion} />

      {o.insumos?.length > 0 && <Insumos orden={o} />}

      {o.estado === 'LIBERADA' || o.estado === 'EN_PROCESO' ? (
        <CapturaConsumo orden={o} onHecho={refrescar} />
      ) : null}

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

function Acciones({ orden, ocupado, accion }: any) {
  const [repaso, setRepaso] = useState<any>(null);
  const [mirando, setMirando] = useState(false);
  const o = orden;

  /* EL REPASO ANTES DEL BOTÓN. Liberar es lo que aparta el material, así que
   * la pantalla enseña primero qué va a pasar: qué conversiones faltan (y eso
   * frena) y qué material no alcanza (y eso sólo avisa). */
  const repasar = async () => {
    setMirando(true);
    try {
      const r = await api.revisarLiberacionOrden(o.id);
      setRepaso(r.data);
    } catch (e: any) {
      await avisar(e?.response?.data?.message || e.message);
    } finally {
      setMirando(false);
    }
  };

  const liberar = async (aunqueFalte: boolean) => {
    await accion('liberar',
      () => api.liberarOrdenProduccion(o.id, aunqueFalte),
      'Material apartado y receta congelada. Ya se puede consumir.');
    setRepaso(null);
  };

  const cancelar = async () => {
    const motivo = window.prompt(
      'Por qué se cancela. Dentro de seis meses esto va a ser la única '
      + 'explicación de por qué esta orden no se hizo:');
    if (motivo == null) return;
    if (!motivo.trim()) return avisar('Hace falta el motivo.');
    if (!(await confirmar(`¿Cancelar la orden ${o.folio}? Lo que ya se consumió NO `
      + 'se devuelve solo: hay que capturar la devolución a mano.'))) return;
    await accion('cancelar', () => api.cancelarOrdenProduccion(o.id, motivo));
  };

  return (
    <div className="mb-5">
      <div className="flex gap-2 flex-wrap">
        {o.estado === 'BORRADOR' && (
          <Boton onClick={() => accion('autorizar',
            () => api.autorizarOrdenProduccion(o.id), 'Orden autorizada.')}
            cargando={ocupado === 'autorizar'} icono={<CheckCircle2 className="w-4 h-4" />}
            color="sky">Autorizar</Boton>
        )}

        {o.estado === 'AUTORIZADA' && (
          <>
            <Boton onClick={repasar} cargando={mirando}
              icono={<Info className="w-4 h-4" />} color="slate">
              Repasar antes de liberar
            </Boton>
            <Boton onClick={() => accion('borrador',
              () => api.regresarOrdenABorrador(o.id), 'De vuelta en borrador.')}
              cargando={ocupado === 'borrador'} icono={<Unlock className="w-4 h-4" />}
              color="slate">Regresar a borrador</Boton>
          </>
        )}

        {(o.estado === 'BORRADOR' || o.estado === 'AUTORIZADA'
          || o.estado === 'LIBERADA' || o.estado === 'EN_PROCESO') && (
          <Boton onClick={cancelar} cargando={ocupado === 'cancelar'}
            icono={<Ban className="w-4 h-4" />} color="rose">Cancelar</Boton>
        )}
      </div>

      {repaso && (
        <div className="mt-4 border rounded-lg p-4">
          <h3 className="font-semibold mb-2">Lo que pasaría al liberar</h3>

          {repaso.problemas?.length > 0 && (
            <div className="bg-rose-50 border border-rose-200 rounded p-3 mb-3">
              <div className="flex gap-2 font-medium text-rose-800">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                Esto impide liberar
              </div>
              <ul className="mt-2 space-y-2 text-sm">
                {repaso.problemas.map((p: any, i: number) => (
                  <li key={i} className="border-l-2 border-rose-300 pl-2">
                    <strong>{p.sku}</strong> — {p.nombre}
                    <div className="text-gray-700">{p.problema}</div>
                    <div className="text-gray-600 italic">{p.comoSeArregla}</div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {repaso.faltantes?.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded p-3 mb-3">
              <div className="flex gap-2 font-medium text-amber-800">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                No alcanza el material (se puede liberar igual)
              </div>
              <ul className="mt-2 space-y-1 text-sm">
                {repaso.faltantes.map((f: any, i: number) => (
                  <li key={i}>
                    <strong>{f.sku}</strong>: {f.aviso}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {repaso.sePuedeLiberar && repaso.faltantes?.length === 0 && (
            <div className="bg-emerald-50 border border-emerald-200 rounded p-3 mb-3 text-sm
                            flex gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              Todo el material alcanza y las conversiones están.
            </div>
          )}

          <div className="flex gap-2">
            {repaso.sePuedeLiberar && (
              <Boton onClick={() => liberar(repaso.faltantes?.length > 0)}
                cargando={ocupado === 'liberar'} icono={<Lock className="w-4 h-4" />}
                color="amber">
                {repaso.faltantes?.length > 0
                  ? 'Liberar aunque falte material'
                  : 'Liberar y apartar el material'}
              </Boton>
            )}
            <button onClick={() => setRepaso(null)}
              className="px-4 py-2 text-sm text-gray-600 hover:text-gray-900">
              Cerrar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Boton({ onClick, cargando, icono, color, children }: any) {
  const colores: Record<string, string> = {
    sky: 'bg-sky-600 hover:bg-sky-700 text-white',
    amber: 'bg-amber-600 hover:bg-amber-700 text-white',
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

// ---------------------------------------------------------------------------

function Insumos({ orden }: any) {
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
              <th className="px-3 py-2 text-right">Baja del almacén</th>
              <th className="px-3 py-2 text-right">Consumido</th>
              <th className="px-3 py-2 text-right">Falta</th>
              <th className="px-3 py-2">Avance</th>
            </tr>
          </thead>
          <tbody>
            {orden.insumos.map((i: any) => (
              <tr key={i.productId} className="border-t">
                <td className="px-3 py-2">
                  <div className="font-medium">{i.producto}</div>
                  <div className="text-xs text-gray-500">{i.sku}</div>
                </td>
                <td className="px-3 py-2 text-right text-gray-600">
                  {cifra(i.cantidadReceta)} {i.unidadReceta}
                  {num(i.mermaPct) > 0 && (
                    <div className="text-xs text-amber-700">+{cifra(i.mermaPct)}% merma</div>
                  )}
                </td>
                <td className="px-3 py-2 text-right font-medium">
                  {cifra(i.cantidadAlmacen)} {i.unidadAlmacen}
                  {i.factorOrigen && (
                    <div className="text-xs text-gray-500" title={i.factorOrigen}>
                      convertido
                    </div>
                  )}
                </td>
                <td className="px-3 py-2 text-right">{cifra(i.consumidoNeto)}</td>
                <td className="px-3 py-2 text-right">
                  {num(i.pendiente) > 0
                    ? cifra(i.pendiente)
                    : <span className="text-emerald-700">completo</span>}
                </td>
                <td className="px-3 py-2">
                  <div className="flex items-center gap-2">
                    <div className="w-20 h-2 bg-gray-200 rounded overflow-hidden">
                      <div className={i.excedido ? 'h-full bg-amber-500' : 'h-full bg-emerald-500'}
                        style={{ width: `${Math.min(100, num(i.avancePct))}%` }} />
                    </div>
                    <span className={`text-xs ${i.excedido ? 'text-amber-700 font-medium' : 'text-gray-600'}`}>
                      {cifra(i.avancePct)}%
                    </span>
                  </div>
                  {i.excedido && (
                    <div className="text-xs text-amber-700">se pasó de lo planeado</div>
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

function CapturaConsumo({ orden, onHecho }: any) {
  const [cantidades, setCantidades] = useState<Record<string, string>>({});
  /* LA CLAVE SE GENERA UNA VEZ POR CAPTURA Y NO CAMBIA MIENTRAS SE EDITA.
   * Es lo que hace que dar «Consumir» dos veces no baje el material dos veces:
   * la segunda llamada trae la misma clave y el servidor contesta «esto ya se
   * aplicó». Sólo se renueva cuando la captura se aplicó. */
  const [clave, setClave] = useState(claveNueva);
  const [ocupado, setOcupado] = useState(false);

  const lineas = useMemo(
    () => Object.entries(cantidades)
      .filter(([, v]) => num(v) > 0)
      .map(([productId, cantidad]) => ({ productId, cantidad })),
    [cantidades],
  );

  const aplicar = async (tipo: 'CONSUMO' | 'DEVOLUCION') => {
    if (lineas.length === 0) return avisar('No hay nada capturado.');

    const verbo = tipo === 'CONSUMO' ? 'bajar del almacén' : 'regresar al almacén';
    if (!(await confirmar(
      `Se van a ${verbo} ${lineas.length} insumo(s). Esto mueve existencias de verdad.`
    ))) return;

    setOcupado(true);
    try {
      const r = tipo === 'CONSUMO'
        ? await api.consumirEnOrden(orden.id, lineas, clave)
        : await api.devolverDeOrden(orden.id, lineas, clave);

      if (r.data?.yaEstaba) {
        await avisar(r.data.aviso || 'Esto ya se había aplicado con esta misma clave. '
          + 'No se duplicó nada.');
      } else {
        const total = (r.data?.movimientos || [])
          .reduce((a: number, m: any) => a + num(m.costoTotal), 0);
        await avisar(`Listo. ${tipo === 'CONSUMO' ? 'Consumo' : 'Devolución'} de `
          + `${dinero(total)} en material.`);
      }
      setCantidades({});
      setClave(claveNueva());        // la captura se aplicó: clave nueva
      await onHecho();
    } catch (e: any) {
      /* NO se renueva la clave: si esto fue un fallo de red, el operador
       * tiene que poder reintentar con la MISMA clave. */
      await avisar(e?.response?.data?.message || e.message || 'No se pudo aplicar.');
    } finally {
      setOcupado(false);
    }
  };

  return (
    <div className="mb-5 border rounded-lg p-4 bg-indigo-50/30">
      <h3 className="font-semibold mb-1">Capturar consumo</h3>
      <p className="text-sm text-gray-600 mb-3">
        Lo que se capture aquí <strong>baja del almacén de verdad</strong>. Si la
        conexión falla, vuelve a dar al botón: la captura lleva una marca y el
        sistema reconoce que ya se aplicó en vez de bajarlo dos veces.
      </p>

      <div className="space-y-2">
        {orden.insumos.map((i: any) => (
          <div key={i.productId} className="flex items-center gap-3 flex-wrap">
            <div className="flex-1 min-w-[200px]">
              <span className="font-medium">{i.sku}</span>
              <span className="text-gray-600"> — {i.producto}</span>
              <span className="text-xs text-gray-500 ml-2">
                falta {cifra(i.pendiente)} {i.unidadAlmacen}
              </span>
            </div>
            <input value={cantidades[i.productId] || ''}
              onChange={(e) => setCantidades((c) => ({ ...c, [i.productId]: e.target.value }))}
              inputMode="decimal" placeholder="0"
              className="w-32 border rounded px-2 py-1 text-right" />
            <span className="text-sm text-gray-500 w-12">{i.unidadAlmacen}</span>
            <button
              onClick={() => setCantidades((c) => ({
                ...c, [i.productId]: String(i.pendiente),
              }))}
              className="text-xs text-indigo-600 hover:underline">
              lo que falta
            </button>
          </div>
        ))}
      </div>

      <div className="flex gap-2 mt-4">
        <Boton onClick={() => aplicar('CONSUMO')} cargando={ocupado}
          icono={<PackageMinus className="w-4 h-4" />} color="indigo">
          Consumir ({lineas.length})
        </Boton>
        <Boton onClick={() => aplicar('DEVOLUCION')} cargando={ocupado}
          icono={<PackagePlus className="w-4 h-4" />} color="slate">
          Devolver al almacén
        </Boton>
        {lineas.length > 0 && (
          <button onClick={() => { setCantidades({}); setClave(claveNueva()); }}
            className="px-3 py-2 text-sm text-gray-600 hover:text-gray-900">
            Limpiar
          </button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function Movimientos({ orden }: any) {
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
              <th className="px-3 py-2 text-right">Costo unitario</th>
              <th className="px-3 py-2 text-right">Costo</th>
            </tr>
          </thead>
          <tbody>
            {orden.consumos.map((c: any) => (
              <tr key={c.id} className="border-t">
                <td className="px-3 py-2 text-gray-600">{c.cuando}</td>
                <td className="px-3 py-2">
                  <div>{c.producto}</div>
                  <div className="text-xs text-gray-500">{c.sku}</div>
                </td>
                <td className="px-3 py-2">
                  <span className={`px-2 py-0.5 rounded text-xs font-medium border ${
                    c.tipo === 'DEVOLUCION'
                      ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                      : 'bg-amber-100 text-amber-800 border-amber-300'}`}>
                    {c.tipo === 'DEVOLUCION' ? 'Devolución' : 'Consumo'}
                  </span>
                </td>
                <td className="px-3 py-2 text-right">
                  {cifra(c.cantidad)} <span className="text-gray-500">{c.unidad}</span>
                </td>
                <td className="px-3 py-2 text-right text-gray-600">
                  {c.costoUnitario == null ? '—' : dinero(c.costoUnitario)}
                </td>
                <td className="px-3 py-2 text-right font-medium">
                  {c.costoTotal == null ? '—' : dinero(c.costoTotal)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-gray-500 mt-1">
        El costo es el que aplicó el almacén al momento de mover, no un promedio
        calculado después: si la empresa cuesta por capas, es el costo real de
        las capas que se gastaron.
      </p>
    </div>
  );
}

function Bitacora({ orden }: any) {
  return (
    <div className="mb-5">
      <h3 className="font-semibold mb-2">Historia de la orden</h3>
      <div className="border rounded-lg divide-y">
        {orden.eventos.map((e: any) => (
          <div key={e.id} className="px-3 py-2 text-sm flex gap-3 items-start">
            <span className="text-gray-500 shrink-0 w-36">{e.cuando}</span>
            <span className="shrink-0">
              {e.antes && <span className="text-gray-500">{nombreEstado(e.antes)} → </span>}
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
