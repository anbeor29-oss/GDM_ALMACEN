/**
 * UNIDADES Y EQUIVALENCIAS — fase 1 del motor de producción.
 *
 * PARA QUÉ SIRVE
 * Un tornillo entra por kilos de alambre y sale por piezas. Una bolsa entra
 * por kilos de pellet, pasa por metros cuadrados de película y sale por
 * piezas. Para que el sistema sepa cuántas piezas salen de un kilo hace falta
 * un dato que NO ES UNIVERSAL: depende del producto. Un kilo de tornillos del
 * 6 no son las mismas piezas que un kilo del 12. Eso se captura aquí.
 *
 * LO QUE HACE DISTINTO A UNA HOJA DE CÁLCULO
 * Al teclear un factor, la pantalla dice cuánto pesaría una pieza con él. Un
 * error de mil se ve al instante —escribiendo el plan nos equivocamos justo
 * por mil en un gramaje y lo cazó recalcularlo en voz alta—. Si el número se
 * sale de lo normal, pide confirmar; no impide, porque hay materiales que
 * legítimamente están fuera de rango.
 *
 * LO QUE NO HACE
 * No convierte nada por su cuenta ni toma un factor «típico»: si falta, lo
 * pide. Tampoco toca inventarios ni contabilidad — esta fase es sólo captura.
 */
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Scale, Save, Loader2, Check, AlertTriangle, Info, Trash2, Plus,
  Calculator, History, Package,
} from 'lucide-react';
import api from '@/services/api';
import { avisar, confirmar } from '@/utils/avisos';
import { claseOpcion } from '@/utils/coloresOpciones';
import ComboBuscable from '@/components/ComboBuscable';
import { useProductos } from '@/components/ComboCatalogo';
import { EnlacesRelacionados } from '@/components/EnlacesRelacionados';
import { SoloConsulta } from '@/components/SoloConsulta';

/** Las conversiones entre magnitudes tienen nombre propio en el taller. */
const COMO_SE_LLAMA: Record<string, { nombre: string; ayuda: string }> = {
  'MASA>VOLUMEN':    { nombre: 'Densidad',          ayuda: 'cuántos kilos pesa un litro' },
  'MASA>SUPERFICIE': { nombre: 'Gramaje',           ayuda: 'cuántos kilos pesa un metro cuadrado' },
  'MASA>LONGITUD':   { nombre: 'Peso por metro',    ayuda: 'cuántos kilos pesa un metro' },
  'MASA>PIEZA':      { nombre: 'Peso por pieza',    ayuda: 'cuántos kilos pesa una pieza' },
  'VOLUMEN>PIEZA':   { nombre: 'Volumen por pieza', ayuda: 'cuántos litros lleva una pieza' },
  'ENERGIA>MASA':    { nombre: 'Poder calorífico',  ayuda: 'cuántos kWh rinde un kilo' },
  'ENERGIA>VOLUMEN': { nombre: 'Energía por litro', ayuda: 'cuántos kWh rinde un litro' },
};

function nombreDe(de: string, a: string) {
  return COMO_SE_LLAMA[`${de}>${a}`] || COMO_SE_LLAMA[`${a}>${de}`]
    || { nombre: `${de} a ${a}`, ayuda: '' };
}

const TABS = ['Equivalencias', 'Presentaciones', 'Convertir'] as const;
type Tab = (typeof TABS)[number];

export function UnidadesEquivalenciasPage() {
  const [tab, setTab] = useState<Tab>('Equivalencias');
  /* El producto va en la dirección (?producto=…): desde Productos o desde una
   * receta a la que le falta una equivalencia se llega ya con él elegido. */
  const [params, setParams] = useSearchParams();
  const productoId = params.get('producto') || '';
  const setProductoId = (id: string) =>
    setParams(id ? { producto: id } : {}, { replace: true });
  const [verHistorial, setVerHistorial] = useState(false);

  const { data: catalogo } = useQuery({
    queryKey: ['unidades-catalogo'],
    queryFn: () => api.unidadesCatalogo(),
    staleTime: 1000 * 60 * 60,      // el catálogo global no cambia en una sesión
  });

  const { data: ficha, refetch: recargar, isFetching } = useQuery({
    queryKey: ['unidades-producto', productoId, verHistorial],
    queryFn: () => api.unidadesDeProducto(productoId),
    enabled: !!productoId,
  });

  /* El catálogo sale del mismo lugar que en las demás pantallas: se carga una
   * vez, se comparte, y el combo filtra sin ir y volver al servidor. */
  const productos = useProductos();
  const opcionesProducto = useMemo(
    () => productos.map((p: any) => ({
      valor: p.id,
      etiqueta: `${p.sku} — ${p.name}`,
      nota: p.unit_name || p.unitName || '',
      dato: p,
    })),
    [productos],
  );

  const magnitudes: any[] = catalogo?.data?.magnitudes || [];
  const f: any = ficha?.data;

  return (
    <div className="p-4 max-w-6xl mx-auto">
      <div className="flex items-center gap-2 mb-1">
        <Scale className="w-6 h-6 text-blue-600" />
        <h1 className="text-xl font-semibold">Unidades y equivalencias</h1>
      </div>
      <p className="text-sm text-gray-600 mb-2">
        Cuántas piezas salen de un kilo, cuánto pesa un metro cuadrado de película,
        qué densidad tiene una resina. Son datos de cada producto, no del catálogo
        general, y de ellos sale el costo de todo lo que se fabrique.
      </p>
      <EnlacesRelacionados a={['productos', 'recetas', 'ordenes']} className="mb-4" />
      <SoloConsulta cap="producto:manage" para="capturar equivalencias o presentaciones" className="mb-4" />

      {/* --- Producto ------------------------------------------------- */}
      <div className="bg-white border rounded-lg p-4 mb-4">
        <label className="block text-sm font-medium mb-1">Producto</label>
        <ComboBuscable
          opciones={opcionesProducto}
          value={productoId}
          onChange={setProductoId}
          placeholder="Escribe el código o el nombre…"
        />

        {f && (
          <div className="mt-3 text-sm flex flex-wrap items-center gap-x-6 gap-y-1">
            <span>
              <span className="text-gray-500">Se mide en:</span>{' '}
              <strong>{f.unidad.codigo}</strong>
              {f.unidad.nombre && f.unidad.nombre !== f.unidad.codigo && ` ${f.unidad.nombre}`}
              {f.unidad.magnitud && (
                <span className="text-gray-500"> · {f.unidad.magnitud.toLowerCase()}</span>
              )}
            </span>
            {!f.unidad.reconocida && (
              <span className="flex items-start gap-1 text-amber-700">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{f.unidad.motivo} {f.unidad.comoSeArregla}</span>
              </span>
            )}
          </div>
        )}
      </div>

      {!productoId && (
        <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 text-sm text-blue-900">
          <Info className="w-4 h-4 inline mr-1" />
          Elige un producto para ver y capturar sus equivalencias.
          {catalogo?.data && (
            <span className="block mt-2 text-blue-800">
              El catálogo tiene <strong>{catalogo.data.total}</strong> unidades en{' '}
              <strong>{magnitudes.length}</strong> magnitudes:{' '}
              {magnitudes.map((m: any) => m.magnitud.toLowerCase()).join(', ')}.
            </span>
          )}
        </div>
      )}

      {productoId && (
        <>
          <div className="flex gap-1 mb-4">
            {TABS.map((t, i) => (
              <button key={t} onClick={() => setTab(t)} className={claseOpcion(i, tab === t)}>
                {t}
              </button>
            ))}
          </div>

          {tab === 'Equivalencias' && (
            <Equivalencias
              productoId={productoId}
              ficha={f}
              magnitudes={magnitudes}
              verHistorial={verHistorial}
              setVerHistorial={setVerHistorial}
              recargar={recargar}
              cargando={isFetching}
            />
          )}
          {tab === 'Presentaciones' && (
            <Presentaciones productoId={productoId} ficha={f} recargar={recargar} />
          )}
          {tab === 'Convertir' && (
            <Convertir productoId={productoId} magnitudes={magnitudes} />
          )}
        </>
      )}
    </div>
  );
}

// ===========================================================================
// EQUIVALENCIAS
// ===========================================================================

function Equivalencias({ productoId, ficha, magnitudes, verHistorial, setVerHistorial, recargar, cargando }: any) {
  const [de, setDe] = useState('MASA');
  const [a, setA] = useState('PIEZA');
  const [factor, setFactor] = useState('');
  const [descripcion, setDescripcion] = useState('');
  const [fuente, setFuente] = useState('');
  const [ejemploCant, setEjemploCant] = useState('');
  const [aviso, setAviso] = useState<any>(null);
  const [guardando, setGuardando] = useState(false);

  const { data: historial } = useQuery({
    queryKey: ['equivalencias-historial', productoId],
    queryFn: () => api.equivalenciasDeProducto(productoId, true),
    enabled: verHistorial,
  });

  const nombres = nombreDe(de, a);

  /* Al teclear, se pregunta al servidor qué opina del factor. Va al servidor y
   * no al navegador a propósito: el rango de cordura vive en un solo sitio, y
   * si se duplicara aquí acabarían diciendo cosas distintas. */
  useEffect(() => {
    if (!factor || Number(factor) <= 0) { setAviso(null); return; }
    const t = setTimeout(async () => {
      try {
        const r = await api.revisarFactor({
          magnitudDe: de, magnitudA: a, factor,
          ejemplo: ejemploCant
            ? { cantidad: ejemploCant, unidad: a === 'SUPERFICIE' ? 'm2' : 'unidad' }
            : undefined,
        });
        setAviso(r.data);
      } catch { setAviso(null); }
    }, 400);
    return () => clearTimeout(t);
  }, [factor, de, a, ejemploCant]);

  async function guardar(confirmado = false) {
    if (!factor || Number(factor) <= 0) {
      avisar('Captura el factor. Tiene que ser mayor que cero.');
      return;
    }
    setGuardando(true);
    try {
      const r = await api.guardarEquivalencia(productoId, {
        magnitudDe: de, magnitudA: a, factor,
        descripcion: descripcion || undefined,
        fuente: fuente || undefined,
        ejemplo: ejemploCant ? { cantidad: ejemploCant, unidad: 'unidad' } : undefined,
        confirmado,
      });

      if (!r.data?.guardada) {
        // El servidor pide confirmar: se le enseña su propio aviso.
        const texto = [r.data?.aviso?.mensaje, r.data?.aviso?.comprobacion]
          .filter(Boolean).join('\n\n');
        if (await confirmar(`${texto}\n\n¿Lo guardo así?`)) {
          await guardar(true);
          return;
        }
        setGuardando(false);
        return;
      }

      avisar(
        r.data.fueCorreccion
          ? 'Corregido. El anterior se capturó hoy mismo, así que no queda en el historial.'
          : r.data.cerroAnterior
            ? 'Guardado. El factor anterior quedó cerrado y sigue en el historial.'
            : 'Guardado.',
      );
      setFactor(''); setDescripcion(''); setFuente(''); setAviso(null);
      recargar();
    } catch (e: any) {
      avisar(e?.response?.data?.message || e?.message || 'No se pudo guardar.');
    } finally {
      setGuardando(false);
    }
  }

  const vigentes: any[] = ficha?.equivalencias || [];
  const todas: any[] = historial?.data || [];
  const cerradas = todas.filter((e: any) => e.vigenteHasta);

  return (
    <div className="space-y-4">
      {/* --- Captura --------------------------------------------------- */}
      <div className="bg-white border rounded-lg p-4">
        <h2 className="font-medium mb-1">Capturar una equivalencia</h2>
        <p className="text-sm text-gray-600 mb-3">
          {nombres.ayuda
            ? <>Esto es <strong>{nombres.nombre.toLowerCase()}</strong>: {nombres.ayuda}.</>
            : 'Elige las dos magnitudes y captura el factor.'}
        </p>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="block text-sm font-medium mb-1">De</label>
            <select value={de} onChange={(e) => setDe(e.target.value)}
                    className="w-full border rounded px-2 py-1.5 text-sm">
              {magnitudes.map((m: any) => (
                <option key={m.magnitud} value={m.magnitud}>{m.magnitud}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">A</label>
            <select value={a} onChange={(e) => setA(e.target.value)}
                    className="w-full border rounded px-2 py-1.5 text-sm">
              {magnitudes.filter((m: any) => m.magnitud !== de).map((m: any) => (
                <option key={m.magnitud} value={m.magnitud}>{m.magnitud}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">
              Factor
              <span className="font-normal text-gray-500 ml-1">
                ({nombres.ayuda || 'unidades base'})
              </span>
            </label>
            <input value={factor} onChange={(e) => setFactor(e.target.value)}
                   placeholder="0.0035" inputMode="decimal"
                   className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-3">
          <div>
            <label className="block text-sm font-medium mb-1">
              Qué es <span className="font-normal text-gray-500">(opcional)</span>
            </label>
            <input value={descripcion} onChange={(e) => setDescripcion(e.target.value)}
                   placeholder='peso de un tornillo 1/4 x 1"'
                   className="w-full border rounded px-2 py-1.5 text-sm" />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">
              De dónde salió <span className="font-normal text-gray-500">(opcional)</span>
            </label>
            <input value={fuente} onChange={(e) => setFuente(e.target.value)}
                   placeholder="pesado en báscula, 50 piezas"
                   className="w-full border rounded px-2 py-1.5 text-sm" />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">
              Comprobar con <span className="font-normal text-gray-500">(opcional)</span>
            </label>
            <input value={ejemploCant} onChange={(e) => setEjemploCant(e.target.value)}
                   placeholder="0.24" inputMode="decimal"
                   className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
          </div>
        </div>

        {/* EL VALIDADOR: lo que vuelve del servidor al teclear */}
        {aviso && (
          <div className={`mt-3 rounded-lg p-3 text-sm border ${
            aviso.nivel === 'revisar'
              ? 'bg-amber-50 border-amber-300 text-amber-900'
              : 'bg-green-50 border-green-300 text-green-900'}`}>
            <div className="flex items-start gap-2">
              {aviso.nivel === 'revisar'
                ? <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                : <Check className="w-4 h-4 mt-0.5 shrink-0" />}
              <div>
                <div>{aviso.mensaje}</div>
                {aviso.comprobacion && (
                  <div className="mt-1 font-mono text-xs opacity-90">{aviso.comprobacion}</div>
                )}
              </div>
            </div>
          </div>
        )}

        <button onClick={() => guardar(false)} disabled={guardando || !factor}
                className="mt-3 inline-flex items-center gap-2 bg-blue-600 text-white
                           px-4 py-2 rounded text-sm disabled:opacity-50">
          {guardando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          Guardar
        </button>
      </div>

      {/* --- Las que ya hay --------------------------------------------- */}
      <div className="bg-white border rounded-lg">
        <div className="flex items-center justify-between px-4 py-3 border-b">
          <h2 className="font-medium">
            Equivalencias de este producto
            {cargando && <Loader2 className="w-4 h-4 animate-spin inline ml-2" />}
          </h2>
          <button onClick={() => setVerHistorial(!verHistorial)}
                  className="text-sm text-blue-600 inline-flex items-center gap-1">
            <History className="w-4 h-4" />
            {verHistorial ? 'Ver sólo las vigentes' : 'Ver el historial'}
          </button>
        </div>

        {vigentes.length === 0 && !verHistorial ? (
          <p className="px-4 py-6 text-sm text-gray-500">
            Este producto no tiene ninguna. Sin ellas no se puede pasar de kilos a
            piezas ni de litros a kilos: el sistema lo pedirá cuando haga falta.
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600">
              <tr>
                <th className="text-left px-4 py-2">Qué es</th>
                <th className="text-left px-4 py-2">Factor</th>
                <th className="text-left px-4 py-2">De dónde salió</th>
                <th className="text-left px-4 py-2">Desde</th>
                {verHistorial && <th className="text-left px-4 py-2">Hasta</th>}
                <th className="text-left px-4 py-2">Quién</th>
              </tr>
            </thead>
            <tbody>
              {(verHistorial ? todas : vigentes).map((e: any) => {
                const n = nombreDe(e.magnitudDe, e.magnitudA);
                return (
                  <tr key={e.id} className={`border-t ${e.vigenteHasta ? 'text-gray-400' : ''}`}>
                    <td className="px-4 py-2">
                      <strong>{n.nombre}</strong>
                      {e.descripcion && (
                        <span className="block text-xs text-gray-500">{e.descripcion}</span>
                      )}
                    </td>
                    <td className="px-4 py-2 font-mono">{e.factor}</td>
                    <td className="px-4 py-2 text-gray-600">{e.fuente || '—'}</td>
                    <td className="px-4 py-2">{e.vigenteDesde}</td>
                    {verHistorial && (
                      <td className="px-4 py-2">
                        {e.vigenteHasta || <span className="text-green-700">vigente</span>}
                      </td>
                    )}
                    <td className="px-4 py-2 text-gray-600">{e.autorizadoNombre || '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        {verHistorial && cerradas.length > 0 && (
          <p className="px-4 py-3 text-xs text-gray-500 border-t">
            Los factores cerrados no se borran: con ellos se costearon lotes que
            siguen en la contabilidad, y hay que poder defenderlos.
          </p>
        )}
      </div>
    </div>
  );
}

// ===========================================================================
// PRESENTACIONES
// ===========================================================================

function Presentaciones({ productoId, ficha, recargar }: any) {
  const [nombre, setNombre] = useState('');
  const [piezas, setPiezas] = useState('');
  const [claveSat, setClaveSat] = useState('');
  const [guardando, setGuardando] = useState(false);

  const lista: any[] = ficha?.presentaciones || [];

  async function guardar() {
    if (!nombre.trim()) { avisar('Ponle nombre: par, millar, caja de 144.'); return; }
    if (!piezas || Number(piezas) <= 0) { avisar('Cuántas piezas trae.'); return; }
    setGuardando(true);
    try {
      await api.guardarPresentacion(productoId, {
        nombre: nombre.trim(), piezas, claveSat: claveSat.trim().toUpperCase() || undefined,
      });
      setNombre(''); setPiezas(''); setClaveSat('');
      recargar();
    } catch (e: any) {
      avisar(e?.response?.data?.message || 'No se pudo guardar.');
    } finally {
      setGuardando(false);
    }
  }

  async function borrar(p: any) {
    if (!(await confirmar(`¿Quito la presentación "${p.nombre}"?`))) return;
    try {
      await api.borrarPresentacion(p.id);
      recargar();
    } catch (e: any) {
      avisar(e?.response?.data?.message || 'No se pudo quitar.');
    }
  }

  return (
    <div className="space-y-4">
      <div className="bg-white border rounded-lg p-4">
        <h2 className="font-medium mb-1">Agregar una presentación</h2>
        <p className="text-sm text-gray-600 mb-3">
          El par, el millar, la caja. No son magnitudes —no hay una física del par—:
          son formas de agrupar piezas, y por eso van por producto. La caja de uno
          trae 100 y la de otro 144.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="block text-sm font-medium mb-1">Nombre</label>
            <input value={nombre} onChange={(e) => setNombre(e.target.value)}
                   placeholder="Millar" className="w-full border rounded px-2 py-1.5 text-sm" />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Cuántas piezas trae</label>
            <input value={piezas} onChange={(e) => setPiezas(e.target.value)}
                   placeholder="1000" inputMode="decimal"
                   className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">
              Clave del SAT <span className="font-normal text-gray-500">(opcional)</span>
            </label>
            <input value={claveSat} onChange={(e) => setClaveSat(e.target.value)}
                   placeholder="H85" className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
            <p className="text-xs text-gray-500 mt-1">
              Para facturar así. El par es PR y los millares H85. Si la dejas vacía,
              se factura por pieza. Si el almacén lleva el producto en esa misma
              clave, de aquí sale cuántas piezas son al producir.
            </p>
          </div>
        </div>

        <button onClick={guardar} disabled={guardando}
                className="mt-3 inline-flex items-center gap-2 bg-blue-600 text-white
                           px-4 py-2 rounded text-sm disabled:opacity-50">
          {guardando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
          Agregar
        </button>
      </div>

      <div className="bg-white border rounded-lg">
        <h2 className="font-medium px-4 py-3 border-b flex items-center gap-2">
          <Package className="w-4 h-4" /> Presentaciones
        </h2>
        {lista.length === 0 ? (
          <p className="px-4 py-6 text-sm text-gray-500">
            Ninguna todavía. Sin presentaciones, este producto se vende y se
            produce por pieza.
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600">
              <tr>
                <th className="text-left px-4 py-2">Nombre</th>
                <th className="text-right px-4 py-2">Piezas</th>
                <th className="text-left px-4 py-2">Clave SAT</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {lista.map((p: any) => (
                <tr key={p.id} className="border-t">
                  <td className="px-4 py-2">{p.nombre}</td>
                  <td className="px-4 py-2 text-right font-mono">{Number(p.piezas)}</td>
                  <td className="px-4 py-2 font-mono">{p.claveSat || '—'}</td>
                  <td className="px-4 py-2 text-right">
                    <button onClick={() => borrar(p)} className="text-red-600 hover:text-red-800">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

// ===========================================================================
// CONVERTIR — el probador
// ===========================================================================

function Convertir({ productoId, magnitudes }: any) {
  const [cantidad, setCantidad] = useState('50');
  const [desde, setDesde] = useState('KGM');
  const [hasta, setHasta] = useState('H87');
  const [resultado, setResultado] = useState<any>(null);
  const [falta, setFalta] = useState<any>(null);
  const [calculando, setCalculando] = useState(false);

  const unidades = useMemo(
    () => magnitudes.flatMap((m: any) => m.unidades.map((u: any) => ({ ...u, grupo: m.magnitud }))),
    [magnitudes],
  );

  async function convertir() {
    setCalculando(true); setResultado(null); setFalta(null);
    try {
      const r = await api.convertirUnidad(productoId, { cantidad, desde, hasta, decimales: 6 });
      setResultado(r.data);
    } catch (e: any) {
      const d = e?.response?.data;
      if (d?.faltaEquivalencia) {
        setFalta({ ...d.faltaEquivalencia, mensaje: d.message });
      } else {
        avisar(d?.message || 'No se pudo convertir.');
      }
    } finally {
      setCalculando(false);
    }
  }

  return (
    <div className="bg-white border rounded-lg p-4">
      <h2 className="font-medium mb-1">Probar una conversión</h2>
      <p className="text-sm text-gray-600 mb-3">
        Para ver si las equivalencias están bien antes de que de ellas dependa un
        costo. Esto no guarda nada.
      </p>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
        <div>
          <label className="block text-sm font-medium mb-1">Cantidad</label>
          <input value={cantidad} onChange={(e) => setCantidad(e.target.value)}
                 inputMode="decimal"
                 className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">De</label>
          <select value={desde} onChange={(e) => setDesde(e.target.value)}
                  className="w-full border rounded px-2 py-1.5 text-sm">
            {unidades.map((u: any) => (
              <option key={u.codigo} value={u.codigo}>{u.nombre} ({u.codigo})</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">A</label>
          <select value={hasta} onChange={(e) => setHasta(e.target.value)}
                  className="w-full border rounded px-2 py-1.5 text-sm">
            {unidades.map((u: any) => (
              <option key={u.codigo} value={u.codigo}>{u.nombre} ({u.codigo})</option>
            ))}
          </select>
        </div>
        <button onClick={convertir} disabled={calculando}
                className="inline-flex items-center justify-center gap-2 bg-blue-600
                           text-white px-4 py-2 rounded text-sm disabled:opacity-50">
          {calculando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Calculator className="w-4 h-4" />}
          Convertir
        </button>
      </div>

      {resultado && (
        <div className="mt-4 bg-green-50 border border-green-300 rounded-lg p-4">
          <div className="text-2xl font-mono text-green-900">
            {resultado.cantidad} <span className="text-base">{resultado.unidad}</span>
          </div>
          <div className="text-sm text-green-800 mt-1">{resultado.explicacion}</div>
          {!resultado.usoEquivalencia && (
            <div className="text-xs text-green-700 mt-1">
              Dentro de la misma magnitud: no hizo falta ningún dato del producto.
            </div>
          )}
        </div>
      )}

      {falta && (
        <div className="mt-4 bg-amber-50 border border-amber-300 rounded-lg p-4 text-sm text-amber-900">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            <div>
              <div className="font-medium">Falta la equivalencia</div>
              <div className="mt-1">{falta.mensaje}</div>
              <div className="mt-2">
                Captúrala en la pestaña <strong>Equivalencias</strong>, de{' '}
                <strong>{falta.de}</strong> a <strong>{falta.a}</strong>. El sistema
                no toma un factor «típico»: dos materiales parecidos tienen números
                distintos y el costo saldría mal sin que nadie lo notara.
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default UnidadesEquivalenciasPage;
