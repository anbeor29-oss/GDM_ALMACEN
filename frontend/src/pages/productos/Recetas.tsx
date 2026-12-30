/**
 * RECETAS Y SIMULADOR — fase 2 del motor de producción.
 *
 * QUÉ ES UNA RECETA AQUÍ
 * La lista de lo que lleva un producto y lo que sale de fabricarlo, para un
 * lote de referencia: «para 13,850 tornillos hacen falta 50 kg de alambre».
 * Luego se escala a lo que se vaya a producir.
 *
 * POR QUÉ VERSIONES
 * Una receta cambia, y los lotes que ya se fabricaron se costearon con la de
 * ENTONCES. Si la ficha se editara en sitio, el costo de un lote de marzo
 * cambiaría en silencio al tocar la receta en noviembre. Por eso una versión
 * AUTORIZADA no se edita: se saca otra.
 *
 * LO QUE EL SIMULADOR CUENTA HOY
 * Sólo MATERIALES. Los minutos de gente y de máquina se capturan y se escalan,
 * pero no cuestan hasta que cada etapa diga en qué recurso se hace: sin eso no
 * se sabe qué tarifa por hora aplicar — eso es la fase 5. El aviso lo dice en
 * pantalla para que nadie tome el número por el definitivo.
 *
 * LO QUE NO HACE
 * No toca inventarios ni contabilidad. Simular no descuenta nada.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChefHat, Plus, Trash2, Loader2, Calculator, AlertTriangle,
  Info, ShieldCheck, Copy, Clock,
} from 'lucide-react';
import api from '@/services/api';
import { avisar, confirmar } from '@/utils/avisos';
import { claseOpcion } from '@/utils/coloresOpciones';
import ComboBuscable from '@/components/ComboBuscable';
import SATPicker from '@/components/SATPicker';
import { useProductos } from '@/components/ComboCatalogo';
import { EnlacesRelacionados } from '@/components/EnlacesRelacionados';
import { SoloConsulta } from '@/components/SoloConsulta';
import { PANTALLAS, rutaUnidades } from '@/utils/pantallasProduccion';
import { CAP, useCapacidades } from '@/utils/capacidades';
import { esCantidad } from '@/utils/captura';

const TABS = ['Materiales', 'Qué sale', 'Operaciones', 'Simular'] as const;
type Tab = (typeof TABS)[number];

export function RecetasPage() {
  const { puede } = useCapacidades();
  const [recetaId, setRecetaId] = useState('');
  const [versionId, setVersionId] = useState('');
  const [tab, setTab] = useState<Tab>('Materiales');
  const [creando, setCreando] = useState(false);

  const { data: lista, refetch: recargarLista } = useQuery({
    queryKey: ['recetas'],
    queryFn: () => api.recetas(),
  });

  const { data: versiones, refetch: recargarVersiones } = useQuery({
    queryKey: ['receta-versiones', recetaId],
    queryFn: () => api.versionesDeReceta(recetaId),
    enabled: !!recetaId,
  });

  const { data: version, refetch: recargarVersion } = useQuery({
    queryKey: ['receta-version', versionId],
    queryFn: () => api.versionDeReceta(versionId),
    enabled: !!versionId,
  });

  const { data: unidades } = useQuery({
    queryKey: ['unidades-catalogo'],
    queryFn: () => api.unidadesCatalogo(),
    staleTime: 1000 * 60 * 60,
  });

  const productos = useProductos();
  const opcionesProducto = useMemo(
    () => productos.map((p: any) => ({
      valor: p.id, etiqueta: `${p.sku} — ${p.name}`, dato: p,
    })),
    [productos],
  );

  const todasUnidades = useMemo(
    () => (unidades?.data?.magnitudes || []).flatMap((m: any) => m.unidades),
    [unidades],
  );

  const recetas: any[] = lista?.data || [];
  const v: any = version?.data;

  function elegirReceta(r: any) {
    setRecetaId(r.id);
    setVersionId(r.versionVigente?.id || '');
    setTab('Materiales');
    // Si no hay autorizada, se abre el borrador que haya.
    if (!r.versionVigente) {
      api.versionesDeReceta(r.id).then((res: any) => {
        const borrador = (res.data || []).find((x: any) => x.estado === 'BORRADOR');
        if (borrador) setVersionId(borrador.id);
      }).catch(() => {});
    }
  }

  async function autorizar() {
    if (!(await confirmar(
      'Autorizar esta versión: deja de ser borrador, se puede producir con ella y '
      + 'la que estuviera vigente se cierra.\n\n¿Autorizo?'))) return;
    try {
      await api.autorizarVersionReceta(versionId);
      avisar('Autorizada. Ya no se puede editar: para cambiarla, saca una versión nueva.');
      recargarVersion(); recargarVersiones(); recargarLista();
    } catch (e: any) {
      avisar(e?.response?.data?.message || 'No se pudo autorizar.');
    }
  }

  async function sacarVersion() {
    try {
      const r = await api.nuevaVersionReceta(versionId);
      setVersionId(r.data.versionId);
      avisar(`Versión ${r.data.version} creada como borrador, con el mismo contenido.`);
      recargarVersiones(); recargarLista();
    } catch (e: any) {
      avisar(e?.response?.data?.message || 'No se pudo sacar la versión.');
    }
  }

  return (
    <div className="p-4 max-w-6xl mx-auto">
      <div className="flex items-center gap-2 mb-1">
        <ChefHat className="w-6 h-6 text-blue-600" />
        <h1 className="text-xl font-semibold">Recetas y simulador de costo</h1>
      </div>
      <p className="text-sm text-gray-600 mb-2">
        Qué lleva un producto y qué sale de fabricarlo. Con eso, el simulador dice
        cuánto costaría un lote <strong>antes</strong> de producirlo. Nada de esto
        toca el inventario.
      </p>
      <EnlacesRelacionados a={['ordenes', 'unidades', 'recursos', 'energia', 'productos']} className="mb-4" />
      <SoloConsulta cap="produccion:recetas" para="crear o cambiar recetas" className="mb-4" />

      <div className="grid grid-cols-1 xl:grid-cols-[320px_minmax(0,1fr)] gap-4">
        {/* --- Lista de recetas -------------------------------------- */}
        <div className="bg-white border rounded-lg">
          <div className="flex items-center justify-between px-3 py-2 border-b">
            <h2 className="font-medium text-sm">Recetas</h2>
            <button onClick={() => setCreando(true)}
                    className="text-blue-600 text-sm inline-flex items-center gap-1">
              <Plus className="w-4 h-4" /> Nueva
            </button>
          </div>

          {recetas.length === 0 ? (
            <p className="px-3 py-6 text-sm text-gray-500">
              Ninguna todavía. Crea la primera con «Nueva».
            </p>
          ) : (
            <ul className="divide-y max-h-[70vh] overflow-auto">
              {recetas.map((r: any) => (
                <li key={r.id}>
                  <button onClick={() => elegirReceta(r)}
                          className={`w-full text-left px-3 py-2 text-sm hover:bg-blue-50
                                      ${recetaId === r.id ? 'bg-blue-50' : ''}`}>
                    <div className="font-medium">{r.nombre}</div>
                    <div className="text-xs text-gray-500">
                      {r.sku} · lote de {Number(r.cantidadBase)} {r.unidadBase}
                    </div>
                    <div className="text-xs mt-0.5">
                      {r.versionVigente ? (
                        <span className="text-green-700 inline-flex items-center gap-1">
                          <ShieldCheck className="w-3 h-3" />
                          v{r.versionVigente.version} vigente
                        </span>
                      ) : (
                        <span className="text-amber-700">sin versión autorizada</span>
                      )}
                      {r.versiones > 1 && (
                        <span className="text-gray-400 ml-2">{r.versiones} versiones</span>
                      )}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* --- Detalle ----------------------------------------------- */}
        <div>
          {!versionId ? (
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 text-sm text-blue-900">
              <Info className="w-4 h-4 inline mr-1" />
              Elige una receta de la lista, o crea una nueva.
            </div>
          ) : v ? (
            <>
              <div className="bg-white border rounded-lg p-3 mb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-medium">
                      {v.receta.nombre}
                      <span className="text-gray-500 font-normal ml-2">
                        versión {v.version}
                      </span>
                      <span className={`ml-2 text-xs px-2 py-0.5 rounded ${
                        v.estado === 'AUTORIZADA' ? 'bg-green-100 text-green-800'
                        : v.estado === 'BORRADOR' ? 'bg-amber-100 text-amber-800'
                        : 'bg-gray-100 text-gray-600'}`}>
                        {v.estado.toLowerCase()}
                      </span>
                    </div>
                    <div className="text-xs text-gray-500 mt-0.5">
                      {v.receta.sku} — {v.receta.producto} · lote base{' '}
                      {Number(v.receta.cantidadBase)} {v.receta.unidadBase}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {(versiones?.data || []).length > 1 && (
                      <select value={versionId}
                              onChange={(e) => setVersionId(e.target.value)}
                              className="border rounded px-2 py-1.5 text-sm"
                              title="Ver otra versión de esta receta">
                        {(versiones?.data || []).map((x: any) => (
                          <option key={x.id} value={x.id}>
                            v{x.version} — {x.estado.toLowerCase()}
                            {x.vigenteDesde ? ` (desde ${x.vigenteDesde})` : ''}
                          </option>
                        ))}
                      </select>
                    )}
                    {v.editable ? (puede(CAP.prodAutorizar) &&
                      <button onClick={autorizar}
                              className="inline-flex items-center gap-1 bg-green-600 text-white
                                         px-3 py-1.5 rounded text-sm">
                        <ShieldCheck className="w-4 h-4" /> Autorizar
                      </button>
                    ) : (
                      <button onClick={sacarVersion}
                              className="inline-flex items-center gap-1 border px-3 py-1.5
                                         rounded text-sm">
                        <Copy className="w-4 h-4" /> Sacar versión nueva
                      </button>
                    )}
                  </div>
                </div>

                <ToleranciaMerma v={v} puedeCambiar={v.editable && puede(CAP.prodRecetas)}
                  recargar={recargarVersion} />

                {!v.editable && (
                  <p className="text-xs text-gray-600 mt-2 flex items-start gap-1">
                    <Info className="w-3 h-3 mt-0.5 shrink-0" />
                    Esta versión está autorizada y no se edita: con ella se costearon
                    lotes que tienen que poder defenderse. Para cambiarla, saca una nueva.
                  </p>
                )}
              </div>

              <div className="flex gap-1 mb-3">
                {TABS.map((t, i) => (
                  <button key={t} onClick={() => setTab(t)} className={claseOpcion(i, tab === t)}>
                    {t}
                  </button>
                ))}
              </div>

              {tab === 'Materiales' && (
                <Materiales v={v} opciones={opcionesProducto} unidades={todasUnidades}
                            recargar={recargarVersion} />
              )}
              {tab === 'Qué sale' && (
                <Salidas v={v} opciones={opcionesProducto} unidades={todasUnidades}
                         recargar={recargarVersion} />
              )}
              {tab === 'Operaciones' && (
                <Operaciones v={v} recargar={recargarVersion} />
              )}
              {tab === 'Simular' && <Simulador v={v} />}
            </>
          ) : (
            <div className="flex items-center gap-2 text-sm text-gray-500 p-4">
              <Loader2 className="w-4 h-4 animate-spin" /> Cargando…
            </div>
          )}
        </div>
      </div>

      {creando && (
        <NuevaReceta
          opciones={opcionesProducto}
          unidades={todasUnidades}
          cerrar={() => setCreando(false)}
          creada={(r: any) => {
            setCreando(false);
            setRecetaId(r.recetaId);
            setVersionId(r.versionId);
            recargarLista();
          }}
        />
      )}
    </div>
  );
}

// ===========================================================================

/**
 * FASE 6. Cuánta merma de lo procesado es normal en esta versión. Hasta ahí
 * la merma encarece las piezas buenas; lo que pase de ahí sale al resultado al
 * cerrar la orden, y cerrar pide el motivo. Sin capturarla, TODA la merma
 * cuenta como anormal. Sólo se cambia en borrador, como el resto de la receta.
 */
function ToleranciaMerma({ v, puedeCambiar, recargar }: any) {
  const [valor, setValor] = useState<string>(v.mermaNormalPct ?? '');
  const [guardando, setGuardando] = useState(false);
  const guardado = v.mermaNormalPct ?? '';

  async function guardar() {
    const s = valor.trim();
    if (s !== '' && (!esCantidad(s) || Number(s) >= 100)) {
      avisar('La merma normal va de 0 a menos de 100, con punto decimal y sin el signo %.');
      return;
    }
    setGuardando(true);
    try {
      await api.guardarToleranciaReceta(v.id, s === '' ? null : s);
      await recargar();
      avisar(s === '' ? 'Sin merma normal: al cerrar, toda la merma contará como anormal.'
        : `Merma normal: hasta ${s}% de lo procesado.`);
    } catch (e: any) {
      avisar(e?.response?.data?.message || 'No se pudo guardar.');
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="mt-2 text-sm flex flex-wrap items-center gap-2">
      <span className="text-gray-700">Merma normal:</span>
      {puedeCambiar ? (
        <>
          <input value={valor} onChange={(e) => setValor(e.target.value)} inputMode="decimal"
            placeholder="5" className="border rounded px-2 py-1 w-20 text-right font-mono" />
          <span className="text-gray-500">% de lo procesado</span>
          {valor.trim() !== String(guardado) && (
            <button onClick={guardar} disabled={guardando}
              className="text-blue-600 text-xs disabled:opacity-50">
              {guardando ? 'Guardando…' : 'Guardar'}
            </button>
          )}
        </>
      ) : (
        <strong>{guardado === '' ? 'sin capturar' : `${Number(guardado)}% de lo procesado`}</strong>
      )}
      {guardado === '' && (
        <span className="text-xs text-amber-700">
          sin ella, al cerrar una orden toda la merma cuenta como anormal
        </span>
      )}
    </div>
  );
}

/** Alta mínima de un producto desde la receta: nombre, clave SAT y unidad (lo que el
 *  CFDI exige). El precio y lo demás se completan después en Productos. */
function AltaProductoRapida({ nombreInicial, cancelar, creado }: any) {
  const qc = useQueryClient();
  const [nombre, setNombre] = useState(nombreInicial || '');
  const [sku, setSku] = useState('');
  const [clave, setClave] = useState(''); const [claveTxt, setClaveTxt] = useState('');
  const [unidad, setUnidad] = useState('H87'); const [unidadTxt, setUnidadTxt] = useState('Pieza');
  const [guardando, setGuardando] = useState(false);
  async function guardar() {
    if (!nombre.trim()) { avisar('Escribe el nombre del producto.'); return; }
    if (!clave) { avisar('Elige la clave de producto del SAT (búscala por palabra: pan, clavo, bolsa…).'); return; }
    if (!unidad) { avisar('Elige la unidad.'); return; }
    setGuardando(true);
    try {
      const r: any = await api.createProduct({
        name: nombre.trim(), sku: sku.trim() || undefined, claveSat: clave, unitCode: unidad, basePrice: 0,
      });
      const p = r.data?.product || r.data;
      qc.invalidateQueries({ queryKey: ['catalogo-productos'] });
      creado({ id: p.id, sku: p.sku, name: p.name, unit_code: p.unit_code || unidad });
    } catch (e: any) {
      avisar(e?.response?.data?.message || 'No se pudo dar de alta el producto.');
    } finally { setGuardando(false); }
  }
  return (
    <div className="mt-2 border border-blue-200 bg-blue-50/50 rounded p-3 space-y-2">
      <p className="text-xs font-medium text-blue-900">Producto nuevo (lo que se va a fabricar)</p>
      <div className="grid grid-cols-3 gap-2">
        <input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Nombre: Pan blanco, Clavo 2½, Bolsa 60×90…"
               className="col-span-2 border rounded px-2 py-1.5 text-sm" />
        <input value={sku} onChange={(e) => setSku(e.target.value)} placeholder="Código (opcional)"
               className="border rounded px-2 py-1.5 text-sm" />
      </div>
      <SATPicker label="Clave del SAT *" type="prodserv" placeholder="Busca por palabra: pan, clavo, bolsa…"
                 value={clave} valueLabel={claveTxt} onChange={(k, l) => { setClave(k); setClaveTxt(l); }} />
      <SATPicker label="Unidad *" type="unidad" placeholder="H87 pieza, KGM kilo, XBX caja…"
                 value={unidad} valueLabel={unidadTxt} onChange={(k, l) => { setUnidad(k); setUnidadTxt(l); }} />
      <p className="text-[11px] text-gray-500">El precio de venta, impuestos y lo demás se completan después en Productos.</p>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={cancelar} className="px-2.5 py-1 border rounded text-xs">Cancelar</button>
        <button type="button" onClick={guardar} disabled={guardando}
                className="px-2.5 py-1 bg-blue-600 text-white rounded text-xs disabled:opacity-50">
          {guardando ? 'Creando…' : 'Crear producto y usarlo'}
        </button>
      </div>
    </div>
  );
}

function NuevaReceta({ opciones: opcionesCatalogo, unidades, cerrar, creada }: any) {
  const [productId, setProductId] = useState('');
  /* Lo que se fabrica muchas veces todavía NO está en el catálogo (el pan, el clavo,
   * la bolsa que se va a empezar a hacer). Sin esto la receta no se podía crear:
   * el combo sólo ofrece productos existentes. Se da de alta aquí mismo. */
  const [nuevoProd, setNuevoProd] = useState<null | { nombre: string }>(null);
  const [creados, setCreados] = useState<any[]>([]);
  const opciones = useMemo(() => [...creados, ...opcionesCatalogo], [creados, opcionesCatalogo]);
  const [nombre, setNombre] = useState('');
  const [cantidadBase, setCantidadBase] = useState('');
  const [unidadBase, setUnidadBase] = useState('H87');
  const [guardando, setGuardando] = useState(false);

  async function guardar() {
    if (!productId) { avisar('Elige qué producto se fabrica.'); return; }
    if (!nombre.trim()) { avisar('Ponle nombre a la receta.'); return; }
    if (!cantidadBase || Number(cantidadBase) <= 0) {
      avisar('El lote base tiene que ser mayor que cero.'); return;
    }
    setGuardando(true);
    try {
      const r = await api.crearReceta({
        productId, nombre: nombre.trim(), cantidadBase, unidadBase,
      });
      creada(r.data);
    } catch (e: any) {
      avisar(e?.response?.data?.message || 'No se pudo crear.');
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg max-w-lg w-full p-4">
        <h2 className="font-medium mb-3">Nueva receta</h2>

        <div className="space-y-3">
          <div>
            <label className="block text-sm font-medium mb-1">Qué se fabrica</label>
            <ComboBuscable opciones={opciones} value={productId} onChange={setProductId}
                           placeholder="Código o nombre del producto…"
                           pie={{
                             render: (t: string) => <span className="text-blue-700">＋ Dar de alta {t.trim() ? `«${t.trim()}»` : 'un producto nuevo'}</span>,
                             onElegir: (t: string) => setNuevoProd({ nombre: t.trim() }),
                           }} />
            {!nuevoProd && (
              <button type="button" onClick={() => setNuevoProd({ nombre: '' })}
                      className="mt-1 text-xs text-blue-700 hover:underline">
                ¿Todavía no está en el catálogo? Darlo de alta aquí
              </button>
            )}
            {opcionesCatalogo.length === 0 && !nuevoProd && (
              <p className="mt-1 text-xs text-amber-700">Esta empresa todavía no tiene productos: da de alta lo que vas a fabricar.</p>
            )}
            {nuevoProd && (
              <AltaProductoRapida nombreInicial={nuevoProd.nombre} unidades={unidades}
                cancelar={() => setNuevoProd(null)}
                creado={(p: any) => {
                  setCreados((xs) => [{ valor: p.id, etiqueta: `${p.sku} — ${p.name}`, dato: p }, ...xs]);
                  setProductId(p.id);
                  if (!nombre.trim()) setNombre(p.name);
                  if (unidades.some((u: any) => u.codigo === p.unit_code)) setUnidadBase(p.unit_code);
                  setNuevoProd(null);
                }} />
            )}
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Nombre de la receta</label>
            <input value={nombre} onChange={(e) => setNombre(e.target.value)}
                   placeholder="Tornillo 1/4 estándar"
                   className="w-full border rounded px-2 py-1.5 text-sm" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium mb-1">Lote base</label>
              <input value={cantidadBase} onChange={(e) => setCantidadBase(e.target.value)}
                     placeholder="13850" inputMode="decimal"
                     className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Unidad</label>
              <select value={unidadBase} onChange={(e) => setUnidadBase(e.target.value)}
                      className="w-full border rounded px-2 py-1.5 text-sm">
                {unidades.map((u: any) => (
                  <option key={u.codigo} value={u.codigo}>{u.nombre} ({u.codigo})</option>
                ))}
              </select>
            </div>
          </div>
          <p className="text-xs text-gray-500">
            El lote base es la cantidad sobre la que se escriben los materiales. Se
            define sobre un lote y no sobre una pieza porque los insumos de una pieza
            salen con seis decimales y nadie los puede revisar.
          </p>
        </div>

        <div className="flex justify-end gap-2 mt-4">
          <button onClick={cerrar} className="px-3 py-1.5 border rounded text-sm">Cancelar</button>
          <button onClick={guardar} disabled={guardando}
                  className="px-3 py-1.5 bg-blue-600 text-white rounded text-sm disabled:opacity-50">
            {guardando ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Crear'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ===========================================================================

function Materiales({ v, opciones, unidades, recargar }: any) {
  const [productId, setProductId] = useState('');
  const [cantidad, setCantidad] = useState('');
  const [unidad, setUnidad] = useState('KGM');
  const [mermaPct, setMermaPct] = useState('0');
  const [esOpcional, setEsOpcional] = useState(false);
  const [guardando, setGuardando] = useState(false);

  async function agregar() {
    if (!productId) { avisar('Elige el material.'); return; }
    if (!cantidad || Number(cantidad) <= 0) { avisar('Cuánto lleva.'); return; }
    setGuardando(true);
    try {
      await api.agregarInsumoReceta(v.id, {
        productId, cantidad, unidad, mermaPct: mermaPct || 0, esOpcional,
      });
      setProductId(''); setCantidad(''); setMermaPct('0'); setEsOpcional(false);
      recargar();
    } catch (e: any) {
      avisar(e?.response?.data?.message || 'No se pudo agregar.');
    } finally {
      setGuardando(false);
    }
  }

  async function quitar(i: any) {
    if (!(await confirmar(`¿Quito "${i.producto}" de la receta?`))) return;
    try { await api.quitarInsumoReceta(v.id, i.id); recargar(); }
    catch (e: any) { avisar(e?.response?.data?.message || 'No se pudo quitar.'); }
  }

  return (
    <div className="space-y-3">
      {v.editable && (
        <div className="bg-white border rounded-lg p-3">
          <h3 className="font-medium text-sm mb-2">Agregar material</h3>
          <div className="grid grid-cols-1 md:grid-cols-5 gap-2 items-end">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium mb-1">Material</label>
              <ComboBuscable opciones={opciones} value={productId} onChange={setProductId}
                             placeholder="Código o nombre…" />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">
                Cuánto <span className="text-gray-500 font-normal">(para el lote base)</span>
              </label>
              <input value={cantidad} onChange={(e) => setCantidad(e.target.value)}
                     placeholder="50" inputMode="decimal"
                     className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Unidad</label>
              <select value={unidad} onChange={(e) => setUnidad(e.target.value)}
                      className="w-full border rounded px-2 py-1.5 text-sm">
                {unidades.map((u: any) => (
                  <option key={u.codigo} value={u.codigo}>{u.codigo}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">
                Merma % <span className="text-gray-500 font-normal">(lo que se pierde)</span>
              </label>
              <input value={mermaPct} onChange={(e) => setMermaPct(e.target.value)}
                     placeholder="3" inputMode="decimal"
                     className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
            </div>
          </div>

          <div className="flex items-center justify-between mt-2">
            <label className="text-xs flex items-center gap-1">
              <input type="checkbox" checked={esOpcional}
                     onChange={(e) => setEsOpcional(e.target.checked)} />
              Opcional (puede faltar sin que la receta deje de ser esa)
            </label>
            <button onClick={agregar} disabled={guardando}
                    className="inline-flex items-center gap-1 bg-blue-600 text-white
                               px-3 py-1.5 rounded text-sm disabled:opacity-50">
              {guardando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              Agregar
            </button>
          </div>

          <p className="text-xs text-gray-500 mt-2">
            La merma es <strong>lo que se pierde</strong>, no lo que rinde. Si el
            proceso rinde 97%, aquí va 3. Para dejar 100 kg netos con 3% de merma, el
            sistema pide surtir 103.09 — no 103.
          </p>
        </div>
      )}

      <div className="bg-white border rounded-lg">
        <h3 className="font-medium text-sm px-3 py-2 border-b">
          Materiales ({v.insumos.length})
        </h3>
        {v.insumos.length === 0 ? (
          <p className="px-3 py-6 text-sm text-gray-500">
            Ninguno. Sin materiales no se puede costear ni autorizar la receta.
          </p>
        ) : (
          <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600 text-xs">
              <tr>
                <th className="text-left px-3 py-2">Material</th>
                <th className="text-right px-3 py-2">Cuánto</th>
                <th className="text-left px-3 py-2">Unidad</th>
                <th className="text-right px-3 py-2">Merma</th>
                <th className="text-left px-3 py-2">Inventario</th>
                {v.editable && <th className="px-3 py-2" />}
              </tr>
            </thead>
            <tbody>
              {v.insumos.map((i: any) => (
                <tr key={i.id} className="border-t">
                  <td className="px-3 py-2">
                    {i.producto}
                    <span className="text-xs text-gray-500 block">{i.sku}</span>
                    {i.esOpcional && (
                      <span className="text-xs text-blue-700">opcional</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right font-mono">{Number(i.cantidad)}</td>
                  <td className="px-3 py-2">{i.unidad}</td>
                  <td className="px-3 py-2 text-right font-mono">
                    {Number(i.mermaPct) > 0 ? `${Number(i.mermaPct)}%` : '—'}
                  </td>
                  <td className="px-3 py-2 text-gray-600">
                    {i.unidadInventario === i.unidad ? (
                      <span className="text-xs">misma unidad</span>
                    ) : (
                      <span className="text-xs text-amber-700">
                        el almacén lo lleva en {i.unidadInventario}
                      </span>
                    )}
                  </td>
                  {v.editable && (
                    <td className="px-3 py-2 text-right">
                      <button onClick={() => quitar(i)} className="text-red-600">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </div>
    </div>
  );
}

// ===========================================================================

function Salidas({ v, opciones, unidades, recargar }: any) {
  /* El valor de un subproducto es dinero: sin «ver costos» ni se ve ni se captura. */
  const verCostos = useCapacidades().puede(CAP.prodCostos);
  const [productId, setProductId] = useState('');
  const [tipo, setTipo] = useState('RECUPERABLE');
  const [cantidad, setCantidad] = useState('');
  const [unidad, setUnidad] = useState('KGM');
  const [valorUnitario, setValorUnitario] = useState('');
  const [guardando, setGuardando] = useState(false);

  async function agregar() {
    if (!productId) { avisar('Elige el producto que sale.'); return; }
    if (!cantidad || Number(cantidad) <= 0) { avisar('Cuánto sale.'); return; }
    setGuardando(true);
    try {
      await api.agregarSalidaReceta(v.id, {
        productId, tipo, cantidad, unidad,
        valorUnitario: valorUnitario || null,
      });
      setProductId(''); setCantidad(''); setValorUnitario('');
      recargar();
    } catch (e: any) {
      avisar(e?.response?.data?.message || 'No se pudo agregar.');
    } finally {
      setGuardando(false);
    }
  }

  async function quitar(s: any) {
    if (!(await confirmar(`¿Quito "${s.producto}"?`))) return;
    try { await api.quitarSalidaReceta(v.id, s.id); recargar(); }
    catch (e: any) { avisar(e?.response?.data?.message || 'No se pudo quitar.'); }
  }

  return (
    <div className="space-y-3">
      {v.editable && (
        <div className="bg-white border rounded-lg p-3">
          <h3 className="font-medium text-sm mb-1">Agregar una salida</h3>
          <p className="text-xs text-gray-600 mb-2">
            Además del producto, de fabricar puede salir algo vendible
            (<strong>subproducto</strong>) o material que vuelve al almacén
            (<strong>recuperable</strong>: la rebaba, el recorte). Su valor se
            <strong> resta</strong> del costo antes de repartirlo: esos pesos no los
            pagaron las piezas buenas.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-5 gap-2 items-end">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium mb-1">Producto</label>
              <ComboBuscable opciones={opciones} value={productId} onChange={setProductId}
                             placeholder="Código o nombre…" />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Tipo</label>
              <select value={tipo} onChange={(e) => setTipo(e.target.value)}
                      className="w-full border rounded px-2 py-1.5 text-sm">
                <option value="RECUPERABLE">Recuperable</option>
                <option value="SUBPRODUCTO">Subproducto</option>
                <option value="PRINCIPAL">Principal</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Cuánto</label>
              <input value={cantidad} onChange={(e) => setCantidad(e.target.value)}
                     inputMode="decimal"
                     className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Unidad</label>
              <select value={unidad} onChange={(e) => setUnidad(e.target.value)}
                      className="w-full border rounded px-2 py-1.5 text-sm">
                {unidades.map((u: any) => (
                  <option key={u.codigo} value={u.codigo}>{u.codigo}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-end justify-between gap-2 mt-2">
            {verCostos ? (
              <div className="w-48">
                <label className="block text-xs font-medium mb-1">
                  Valor por unidad {tipo !== 'PRINCIPAL' && <span className="text-red-600">*</span>}
                </label>
                <input value={valorUnitario} onChange={(e) => setValorUnitario(e.target.value)}
                       placeholder="8.00" inputMode="decimal"
                       disabled={tipo === 'PRINCIPAL'}
                       className="w-full border rounded px-2 py-1.5 text-sm font-mono disabled:bg-gray-100" />
              </div>
            ) : <p className="text-xs text-gray-500">El valor lo captura quien ve costos.</p>}
            <button onClick={agregar} disabled={guardando}
                    className="inline-flex items-center gap-1 bg-blue-600 text-white
                               px-3 py-1.5 rounded text-sm disabled:opacity-50">
              {guardando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              Agregar
            </button>
          </div>

          {verCostos && tipo !== 'PRINCIPAL' && !valorUnitario && (
            <p className="text-xs text-amber-700 mt-2">
              Sin valor se valúa en cero, y entonces todo el costo queda sobre el
              producto principal.
            </p>
          )}
        </div>
      )}

      <div className="bg-white border rounded-lg">
        <h3 className="font-medium text-sm px-3 py-2 border-b">Qué sale</h3>
        <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-gray-600 text-xs">
            <tr>
              <th className="text-left px-3 py-2">Producto</th>
              <th className="text-left px-3 py-2">Tipo</th>
              <th className="text-right px-3 py-2">Cuánto</th>
              <th className="text-left px-3 py-2">Unidad</th>
              <th className="text-right px-3 py-2">Valor unit.</th>
              {v.editable && <th className="px-3 py-2" />}
            </tr>
          </thead>
          <tbody>
            {v.salidas.map((s: any) => (
              <tr key={s.id} className="border-t">
                <td className="px-3 py-2">
                  {s.producto}
                  <span className="text-xs text-gray-500 block">{s.sku}</span>
                </td>
                <td className="px-3 py-2">
                  <span className={`text-xs px-2 py-0.5 rounded ${
                    s.tipo === 'PRINCIPAL' ? 'bg-blue-100 text-blue-800'
                    : s.tipo === 'SUBPRODUCTO' ? 'bg-purple-100 text-purple-800'
                    : 'bg-gray-100 text-gray-700'}`}>
                    {s.tipo.toLowerCase()}
                  </span>
                </td>
                <td className="px-3 py-2 text-right font-mono">{Number(s.cantidad)}</td>
                <td className="px-3 py-2">{s.unidad}</td>
                <td className="px-3 py-2 text-right font-mono">
                  {s.valorUnitario != null ? Number(s.valorUnitario).toFixed(4)
                   : s.tipo === 'PRINCIPAL' || !verCostos ? '—'
                   : <span className="text-amber-700">sin valor</span>}
                </td>
                {v.editable && (
                  <td className="px-3 py-2 text-right">
                    {s.tipo !== 'PRINCIPAL' && (
                      <button onClick={() => quitar(s)} className="text-red-600">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>
    </div>
  );
}

// ===========================================================================

function Operaciones({ v, recargar }: any) {
  /* En `null` va la que sigue. No arranca en '1' porque guardar con un número
   * que ya existe REEMPLAZA esa etapa: al volver a abrir la pestaña, la etapa
   * nueva se comía a la primera sin decir nada. */
  const [orden, setOrden] = useState<string | null>(null);
  const siguiente = 1 + Math.max(0, ...v.operaciones.map((o: any) => Number(o.secuencia)));
  const secuencia = orden ?? String(siguiente);
  const [nombre, setNombre] = useState('');
  const [minutosMaquina, setMinutosMaquina] = useState('0');
  const [minutosHombre, setMinutosHombre] = useState('0');
  const [centroId, setCentroId] = useState('');
  const [maquinaId, setMaquinaId] = useState('');
  const [guardando, setGuardando] = useState(false);
  const { data: cen } = useQuery({ queryKey: ['centros-costo'], queryFn: () => api.centrosCosto(), enabled: v.editable });
  const { data: rec } = useQuery({ queryKey: ['recursos'], queryFn: () => api.recursos(), enabled: v.editable });
  const productivos = ((cen?.data || []) as any[]).filter((c) => c.tipo === 'PRODUCTIVO');
  /* La maquina manda su centro: con un centro elegido, solo se ofrecen las suyas. */
  const maquinas = ((rec?.data || []) as any[])
    .filter((r) => r.tipo === 'MAQUINA' && (!centroId || r.centroCostoId === centroId));

  async function guardar() {
    if (!nombre.trim()) { avisar('Ponle nombre: troquelado, extrusión, pegado.'); return; }
    const previa = v.operaciones.find((o: any) => String(o.secuencia) === secuencia.trim());
    if (previa && !(await confirmar(
      `La etapa ${previa.secuencia} ya es "${previa.nombre}". ¿La cambio por "${nombre.trim()}"?`,
    ))) return;
    setGuardando(true);
    try {
      await api.guardarOperacionReceta(v.id, {
        secuencia, nombre: nombre.trim(), minutosMaquina, minutosHombre,
        centroCostoId: centroId || null, recursoId: maquinaId || null,
      });
      setNombre(''); setMinutosMaquina('0'); setMinutosHombre('0'); setOrden(null);
      setCentroId(''); setMaquinaId('');
      recargar();
    } catch (e: any) {
      avisar(e?.response?.data?.message || 'No se pudo guardar.');
    } finally {
      setGuardando(false);
    }
  }

  async function quitar(o: any) {
    if (!(await confirmar(`¿Quito la etapa ${o.secuencia}, "${o.nombre}"?`))) return;
    try { await api.quitarOperacionReceta(v.id, o.id); recargar(); }
    catch (e: any) { avisar(e?.response?.data?.message || 'No se pudo quitar.'); }
  }

  return (
    <div className="space-y-3">
      <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-900">
        <Clock className="w-4 h-4 inline mr-1" />
        Cada etapa dice <strong>dónde</strong> se hace (el centro) y <strong>en qué máquina</strong>.
        Los minutos de máquina se cobran a la tarifa de esa máquina, con su energía. Los minutos
        de gente no se cobran aquí: sirven para repartir las horas reales del checador entre las
        órdenes de ese centro, en Producción → Mano de obra y capacidad. Una etapa sin centro
        toma el de la orden.
      </div>

      {v.editable && (
        <div className="bg-white border rounded-lg p-3">
          <h3 className="font-medium text-sm mb-2">Agregar una etapa</h3>
          <div className="grid grid-cols-1 md:grid-cols-5 gap-2 items-end">
            <div>
              <label className="block text-xs font-medium mb-1">Orden</label>
              <input value={secuencia} onChange={(e) => setOrden(e.target.value)}
                     inputMode="numeric"
                     className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium mb-1">Etapa</label>
              <input value={nombre} onChange={(e) => setNombre(e.target.value)}
                     placeholder="Troquelado"
                     className="w-full border rounded px-2 py-1.5 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Min. máquina</label>
              <input value={minutosMaquina} onChange={(e) => setMinutosMaquina(e.target.value)}
                     inputMode="decimal"
                     className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Min. gente</label>
              <input value={minutosHombre} onChange={(e) => setMinutosHombre(e.target.value)}
                     inputMode="decimal"
                     className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 mt-2">
            <div>
              <label className="block text-xs font-medium mb-1">Centro (dónde se hace)</label>
              <ComboBuscable value={centroId} placeholder="El de la orden"
                onChange={(x) => { setCentroId(x); setMaquinaId(''); }}
                opciones={productivos.map((c) => ({ valor: c.id, etiqueta: `${c.codigo} — ${c.nombre}` }))} />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Máquina</label>
              <ComboBuscable value={maquinaId} placeholder="Ninguna"
                onChange={(x) => {
                  setMaquinaId(x);
                  const m = maquinas.find((r) => r.id === x);
                  if (m) setCentroId(m.centroCostoId);
                }}
                opciones={maquinas.map((r) => ({ valor: r.id, etiqueta: `${r.codigo} — ${r.nombre}`, nota: r.centro }))} />
            </div>
          </div>
          <div className="flex items-center justify-between mt-2">
            <p className="text-xs text-gray-500">
              Minutos para <strong>el lote base</strong>, no por pieza. Se escalan igual
              que los materiales. Para corregir una etapa, guárdala con su mismo orden.
            </p>
            <button onClick={guardar} disabled={guardando}
                    className="inline-flex items-center gap-1 bg-blue-600 text-white
                               px-3 py-1.5 rounded text-sm disabled:opacity-50">
              {guardando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              Guardar
            </button>
          </div>
        </div>
      )}

      <div className="bg-white border rounded-lg">
        <h3 className="font-medium text-sm px-3 py-2 border-b">Etapas</h3>
        {v.operaciones.length === 0 ? (
          <p className="px-3 py-6 text-sm text-gray-500">
            Ninguna. La receta se puede costear igual: los materiales no dependen de esto.
          </p>
        ) : (
          <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600 text-xs">
              <tr>
                <th className="text-left px-3 py-2">#</th>
                <th className="text-left px-3 py-2">Etapa</th>
                <th className="text-left px-3 py-2">Centro</th>
                <th className="text-left px-3 py-2">Máquina</th>
                <th className="text-right px-3 py-2">Min. máquina</th>
                <th className="text-right px-3 py-2">Min. gente</th>
                {v.editable && <th />}
              </tr>
            </thead>
            <tbody>
              {v.operaciones.map((o: any) => (
                <tr key={o.id} className="border-t">
                  <td className="px-3 py-2 font-mono">{o.secuencia}</td>
                  <td className="px-3 py-2">{o.nombre}</td>
                  <td className="px-3 py-2">{o.centro || <span className="text-gray-400">el de la orden</span>}</td>
                  <td className="px-3 py-2">
                    {o.maquina || (Number(o.minutosMaquina) > 0
                      ? <span className="text-amber-700">sin máquina: no se costea</span>
                      : <span className="text-gray-400">—</span>)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono">{Number(o.minutosMaquina)}</td>
                  <td className="px-3 py-2 text-right font-mono">{Number(o.minutosHombre)}</td>
                  {v.editable && (
                    <td className="px-3 py-2 text-right">
                      <button onClick={() => quitar(o)} className="text-red-600"
                              title="Quitar esta etapa">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </div>
    </div>
  );
}

// ===========================================================================

function Simulador({ v }: any) {
  const verCostos = useCapacidades().puede(CAP.prodCostos);
  const principal = v.salidas.find((s: any) => s.tipo === 'PRINCIPAL');
  const [cantidad, setCantidad] = useState(
    principal ? String(Number(principal.cantidad)) : '');
  const [sim, setSim] = useState<any>(null);
  const [falta, setFalta] = useState<any>(null);
  const [calculando, setCalculando] = useState(false);

  async function simular() {
    setCalculando(true); setSim(null); setFalta(null);
    try {
      const r = await api.simularReceta(v.id, { cantidad });
      setSim(r.data);
    } catch (e: any) {
      const d = e?.response?.data;
      if (d?.faltaEquivalencia) setFalta({ ...d.faltaEquivalencia, mensaje: d.message });
      else avisar(d?.message || 'No se pudo simular.');
    } finally {
      setCalculando(false);
    }
  }

  const n = (x: any, d = 2) =>
    x == null ? '—' : Number(x).toLocaleString('es-MX',
      { minimumFractionDigits: d, maximumFractionDigits: d });

  return (
    <div className="space-y-3">
      <div className="bg-white border rounded-lg p-3">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-xs font-medium mb-1">
              Cuánto producir
              {principal && (
                <span className="text-gray-500 font-normal ml-1">
                  (en {principal.unidad})
                </span>
              )}
            </label>
            <input value={cantidad} onChange={(e) => setCantidad(e.target.value)}
                   inputMode="decimal"
                   className="w-40 border rounded px-2 py-1.5 text-sm font-mono" />
          </div>
          <button onClick={simular} disabled={calculando || !cantidad}
                  className="inline-flex items-center gap-2 bg-blue-600 text-white
                             px-4 py-2 rounded text-sm disabled:opacity-50">
            {calculando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Calculator className="w-4 h-4" />}
            Simular
          </button>
          <span className="text-xs text-gray-500">No guarda nada ni toca el inventario.</span>
        </div>
      </div>

      {falta && (
        <div className="bg-amber-50 border border-amber-300 rounded-lg p-4 text-sm text-amber-900">
          <AlertTriangle className="w-4 h-4 inline mr-1" />
          <strong>Falta una equivalencia.</strong> {falta.mensaje}
          <div className="mt-1">
            Captúrala en{' '}
            <Link to={PANTALLAS.unidades.to} className="font-semibold underline">
              Producción → Unidades y equivalencias
            </Link>, de <strong>{falta.de}</strong> a <strong>{falta.a}</strong>.
          </div>
        </div>
      )}

      {sim && (
        <>
          {/* Avisos arriba: lo que hay que saber antes de creerse el numero */}
          {(sim.avisos?.length > 0 || sim.notasCosto?.length > 0) && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-900">
              <ul className="space-y-1">
                {[...(sim.avisos || []), ...(sim.notasCosto || [])].map((a: string, i: number) => (
                  <li key={i} className="flex items-start gap-1">
                    <Info className="w-3.5 h-3.5 mt-0.5 shrink-0" /> {a}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {!verCostos && (
            <div className="bg-white border rounded-lg p-4 text-sm">
              Para {n(sim.cantidadProducir, 0)} {sim.unidadProducir} (escala {sim.escala}) se
              necesita lo de abajo. Los costos los ve quien tiene «Producción: ver costos,
              tarifas e importes».
            </div>
          )}
          {verCostos && <div className="bg-white border rounded-lg p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <div className="text-xs text-gray-500">Costo de materiales por unidad</div>
                {sim.costoUnitario != null ? (
                  <div className="text-3xl font-mono text-green-900">
                    ${n(sim.costoUnitario, 6)}
                  </div>
                ) : (
                  <div className="text-xl text-amber-800 flex items-center gap-2">
                    <AlertTriangle className="w-5 h-5" /> No se puede calcular
                  </div>
                )}
              </div>
              <div className="text-sm text-right">
                <div>Materiales: <strong>${n(sim.costoMateriales)}</strong></div>
                {Number(sim.valorRecuperado) > 0 && (
                  <div className="text-gray-600">
                    menos recuperado: −${n(sim.valorRecuperado)}
                  </div>
                )}
                <div className="border-t mt-1 pt-1">
                  Distribuible: <strong>${n(sim.costoDistribuible)}</strong>
                </div>
                <div className="text-xs text-gray-500 mt-1">
                  entre {n(sim.cantidadProducir, 0)} {sim.unidadProducir} · escala {sim.escala}
                </div>
              </div>
            </div>

            {sim.conversion && (Number(sim.conversion.horasMaquina) > 0
              || Number(sim.conversion.horasHombreEstandar) > 0) && (
              <div className="mt-3 pt-3 border-t text-sm">
                <div className="flex items-center gap-1 font-medium mb-1">
                  <Clock className="w-4 h-4" /> Máquina y energía, estándar
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                  <div>Máquina: {n(sim.conversion.horasMaquina, 4)} h · <strong>${n(sim.conversion.importeMaquina)}</strong></div>
                  <div>Energía: {n(sim.conversion.kwh, 4)} kWh · <strong>${n(sim.conversion.importeEnergia)}</strong></div>
                  <div className="text-gray-600">Gente: {n(sim.conversion.horasHombreEstandar, 4)} h estándar</div>
                </div>
                <p className="text-xs text-gray-500 mt-1">
                  La máquina y la energía se suman al costo de la orden con las tarifas del día en que
                  empieza. La gente no se estima aquí: la orden carga las horas reales del checador.
                </p>
                {sim.conversion.avisos?.length > 0 && (
                  <ul className="text-xs text-amber-800 mt-1 space-y-0.5">
                    {sim.conversion.avisos.map((a: string, i: number) => <li key={i}>· {a}</li>)}
                  </ul>
                )}
              </div>
            )}
            {sim.conversionError && (
              <div className="mt-3 pt-3 border-t text-sm text-amber-800">
                <AlertTriangle className="w-4 h-4 inline mr-1" />
                Máquina y energía: {sim.conversionError}
              </div>
            )}
          </div>}

          <div className="bg-white border rounded-lg">
            <h3 className="font-medium text-sm px-3 py-2 border-b">Materiales del lote</h3>
            <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-600 text-xs">
                <tr>
                  <th className="text-left px-3 py-2">Material</th>
                  <th className="text-right px-3 py-2">Neto</th>
                  <th className="text-right px-3 py-2">A surtir</th>
                  <th className="text-right px-3 py-2">En inventario</th>
                  <th className="text-right px-3 py-2">Costo unit.</th>
                  <th className="text-right px-3 py-2">Importe</th>
                </tr>
              </thead>
              <tbody>
                {sim.insumos.map((i: any, k: number) => (
                  <tr key={k} className={`border-t ${i.problema && !i.esOpcional ? 'bg-amber-50' : ''}`}>
                    <td className="px-3 py-2">
                      {i.nombre}
                      <span className="text-xs text-gray-500 block">
                        {i.sku}{i.esOpcional && ' · opcional, incluido en el costo'}
                      </span>
                      {i.origenCosto === 'fabricado' && (
                        <span className="text-xs text-blue-700">
                          a su costo de fabricación
                        </span>
                      )}
                      {i.problema && (
                        <span className="text-xs text-amber-800 block mt-0.5">
                          {i.problema} {i.comoSeArregla}
                          {['UNIDAD', 'CONVERSION'].includes(i.tipoProblema) && (
                            <Link to={rutaUnidades(i.productId)}
                              className="ml-1 font-medium underline whitespace-nowrap">
                              Abrir {i.sku} ahí
                            </Link>
                          )}
                        </span>
                      )}
                      {i.conversion && (
                        <span className="text-xs text-gray-500 block font-mono">{i.conversion}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right font-mono">
                      {n(i.cantidadNeta, 4)} <span className="text-xs text-gray-500">{i.unidad}</span>
                    </td>
                    <td className="px-3 py-2 text-right font-mono">
                      {n(i.cantidadASurtir, 4)}
                      {i.cantidadASurtir !== i.cantidadNeta && (
                        <span className="text-xs text-amber-700 block">con merma</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right font-mono">
                      {/* Sin conversión, la cantidad que trae es la de la RECETA:
                        * enseñarla con la unidad del almacén diría «5 cajas» donde
                        * la receta pide 5 kilos. */}
                      {['UNIDAD', 'CONVERSION'].includes(i.tipoProblema) ? (
                        <span className="text-xs text-amber-800">no se sabe</span>
                      ) : (
                        <>
                          {n(i.cantidadInventario, 4)}{' '}
                          <span className="text-xs text-gray-500">{i.unidadInventario}</span>
                        </>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right font-mono">
                      {i.costoUnitario != null ? `$${n(i.costoUnitario, 4)}` : '—'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono">
                      {i.costoTotal != null ? `$${n(i.costoTotal)}` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
              {verCostos && (
                <tfoot className="bg-gray-50 font-medium">
                  <tr className="border-t">
                    <td colSpan={5} className="px-3 py-2 text-right">Materiales</td>
                    <td className="px-3 py-2 text-right font-mono">${n(sim.costoMateriales)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
            </div>
          </div>

          {sim.salidas.filter((s: any) => s.tipo !== 'PRINCIPAL').length > 0 && (
            <div className="bg-white border rounded-lg">
              <h3 className="font-medium text-sm px-3 py-2 border-b">
                Lo que se recupera <span className="font-normal text-gray-500">
                  (se resta antes de repartir)</span>
              </h3>
              <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <tbody>
                  {sim.salidas.filter((s: any) => s.tipo !== 'PRINCIPAL').map((s: any, k: number) => (
                    <tr key={k} className="border-t">
                      <td className="px-3 py-2">
                        {s.nombre}
                        <span className="text-xs text-gray-500 ml-2">{s.tipo.toLowerCase()}</span>
                      </td>
                      <td className="px-3 py-2 text-right font-mono">
                        {n(s.cantidad, 4)} {s.unidad}
                      </td>
                      <td className="px-3 py-2 text-right font-mono">
                        {!verCostos ? '—' : s.valorTotal != null ? `−$${n(s.valorTotal)}` : '$0.00'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default RecetasPage;
