/**
 * LOS CINCO NIVELES DE PRECIO DE UN PRODUCTO.
 *
 * Se abre con DOBLE CLIC en la columna Mayoreo del catálogo, que es donde se
 * está mirando cuando surge la pregunta: «¿y a este cuánto le doy si se lleva
 * la caja?». Los cinco escalones salen del precio de lista con los por cientos
 * de la casa —5, 7, 10, 15 y 20— y aquí se tuercen: se prende el que aplica, se
 * cambia el por ciento, o se escribe el precio redondo que se quiere cobrar.
 *
 * EL PRECIO Y EL POR CIENTO SE SIGUEN EL UNO AL OTRO
 * Se mueve el por ciento y el precio se recalcula; se escribe el precio y el
 * por ciento sale de ahí. Las dos cosas, porque las dos se usan: unas veces se
 * negocia «te doy el 10%» y otras «te lo dejo en $90». El precio escrito a mano
 * queda MARCADO, para que al subir el precio de lista no se lo lleve el
 * recálculo.
 *
 * UNO DE LOS CINCO ES «EL MAYOREO»
 * El punto de venta cobra un solo precio de mayoreo al pasar la cantidad del
 * umbral de la empresa. Elegir un nivel aquí es decir cuál es ese precio: se
 * copia a la columna que el mostrador ya lee. Lo demás son escalones para
 * cotizar, que no cambian lo que cobra la caja.
 */
import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  X, Check, Loader2, AlertTriangle, Tag, Store, Pencil, Building2,
} from 'lucide-react';
import api from '@/services/api';

const money = (n: any) =>
  Number(n ?? 0).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });

interface Nivel {
  n: number;
  nombre: string;
  pct: number;
  precio: number;
  activo: boolean;
  manual?: boolean;
}

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const n2 = (v: any) => {
  const n = Number(String(v ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
};

export function PanelNiveles({
  productId, onCerrar, onGuardado, soloLectura = false,
}: {
  productId: string;
  onCerrar: () => void;
  onGuardado?: () => void;
  /** Quien no trae «Dar de alta y editar productos» puede VER los escalones,
   * pero no guardarlos: los botones no se ofrecen. El candado de verdad está
   * en el servidor; esto es no ofrecer lo que va a ser negado. */
  soloLectura?: boolean;
}) {
  const [niveles, setNiveles] = useState<Nivel[]>([]);
  const [mayoreo, setMayoreo] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [guardadoCasa, setGuardadoCasa] = useState('');

  const q = useQuery({
    queryKey: ['niveles-producto', productId],
    queryFn: () => api.getNivelesProducto(productId),
  });
  const d: any = (q.data as any)?.data;
  const base = Number(d?.basePrice || 0);

  useEffect(() => {
    if (!d) return;
    setNiveles((d.niveles || []).map((x: any) => ({ ...x })));
    setMayoreo(d.nivelMayoreo ?? null);
  }, [d]);

  /* El por ciento manda sobre el precio… */
  const cambiarPct = (i: number, txt: string) => {
    const pct = Math.min(100, Math.max(0, n2(txt)));
    setNiveles((prev) => prev.map((x, k) => k === i
      ? { ...x, pct, precio: r2(base * (1 - pct / 100)), manual: false }
      : x));
  };

  /* …y el precio escrito a mano manda sobre el por ciento. */
  const cambiarPrecio = (i: number, txt: string) => {
    const precio = r2(n2(txt));
    const pct = base > 0 ? r2((1 - precio / base) * 100) : 0;
    setNiveles((prev) => prev.map((x, k) => k === i
      ? { ...x, precio, pct: Math.min(100, Math.max(0, pct)), manual: true }
      : x));
  };

  const prender = (i: number) => {
    setNiveles((prev) => prev.map((x, k) => (k === i ? { ...x, activo: !x.activo } : x)));
    /* Si se apaga el que estaba puesto como mayoreo, el mayoreo se suelta: el
     * servidor lo rechazaría, y es mejor que la pantalla no lo deje llegar. */
    setMayoreo((m) => (m != null && niveles[i]?.n === m ? null : m));
  };

  const renombrar = (i: number, txt: string) =>
    setNiveles((prev) => prev.map((x, k) => (k === i ? { ...x, nombre: txt.slice(0, 40) } : x)));

  const guardar = async () => {
    setBusy(true); setError('');
    try {
      await api.guardarNivelesProducto(productId, { niveles, nivelMayoreo: mayoreo });
      onGuardado?.();
      onCerrar();
    } catch (e: any) {
      setError(e?.response?.data?.message || 'No se pudieron guardar los niveles');
    } finally {
      setBusy(false);
    }
  };

  /** Deja estos por cientos como los de arranque de TODA la empresa. */
  const guardarParaLaCasa = async () => {
    setBusy(true); setError(''); setGuardadoCasa('');
    try {
      await api.guardarNivelesPrecioEmpresa(
        niveles.map((x) => ({ n: x.n, nombre: x.nombre, pct: x.pct, activo: x.activo }))
      );
      setGuardadoCasa('Listo: los productos nuevos nacerán con estos por cientos.');
    } catch (e: any) {
      setError(e?.response?.data?.message || 'No se pudieron guardar los por cientos de la empresa');
    } finally {
      setBusy(false);
    }
  };

  const elegido = useMemo(() => niveles.find((x) => x.n === mayoreo), [niveles, mayoreo]);

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-start justify-center overflow-y-auto p-4">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-3xl my-6">
        {/* Encabezado */}
        <div className="flex items-start justify-between px-5 py-4 border-b bg-gradient-to-r from-sky-50 to-white rounded-t-xl">
          <div>
            <h3 className="text-lg font-bold text-gray-900 flex items-center gap-2">
              <Tag size={18} className="text-sky-700" /> Niveles de precio
            </h3>
            {d && (
              <p className="text-sm text-gray-600 mt-0.5">
                <span className="font-mono">{d.sku}</span> · {d.nombre}
                <span className="mx-2 text-gray-300">|</span>
                Precio de lista <b className="text-gray-900">{money(base)}</b>
              </p>
            )}
          </div>
          <button onClick={onCerrar} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-500">
            <X size={18} />
          </button>
        </div>

        {q.isLoading ? (
          <div className="p-10 text-center text-gray-500">
            <Loader2 className="animate-spin mx-auto mb-2" /> Cargando…
          </div>
        ) : (
          <div className="p-5 space-y-4">
            {/* El cuadro */}
            <div className="border rounded-lg overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-gray-100 text-gray-700">
                  <tr>
                    <th className="px-2 py-2 w-14 text-center" title="¿Este producto maneja este nivel?">Aplica</th>
                    <th className="px-2 py-2 w-10 text-center">#</th>
                    <th className="px-2 py-2 text-left">Nivel</th>
                    <th className="px-2 py-2 w-28 text-right">Descuento</th>
                    <th className="px-2 py-2 w-32 text-right">Precio</th>
                    <th className="px-2 py-2 w-40 text-center">Mayoreo del POS</th>
                  </tr>
                </thead>
                <tbody>
                  {niveles.map((x, i) => {
                    const esMayoreo = mayoreo === x.n;
                    return (
                      <tr key={x.n}
                        className={`border-t ${esMayoreo ? 'bg-emerald-50' : x.activo ? '' : 'bg-gray-50 text-gray-400'}`}>
                        <td className="px-2 py-1.5 text-center">
                          <input type="checkbox" className="w-4 h-4 accent-emerald-600"
                            checked={x.activo} disabled={soloLectura}
                            onChange={() => prender(i)} />
                        </td>
                        <td className="px-2 py-1.5 text-center font-bold text-gray-500">{x.n}</td>
                        <td className="px-2 py-1.5">
                          <input
                            className="w-full border rounded px-2 py-1 text-sm focus:ring-2 focus:ring-sky-200"
                            value={x.nombre} disabled={!x.activo || soloLectura}
                            onChange={(e) => renombrar(i, e.target.value)} />
                        </td>
                        <td className="px-2 py-1.5">
                          <div className="flex items-center gap-1">
                            <input
                              className="w-full border rounded px-2 py-1 text-sm text-right tabular-nums focus:ring-2 focus:ring-sky-200"
                              inputMode="decimal" disabled={!x.activo || soloLectura}
                              value={x.pct} onChange={(e) => cambiarPct(i, e.target.value)} />
                            <span className="text-gray-500">%</span>
                          </div>
                        </td>
                        <td className="px-2 py-1.5">
                          <input
                            className={`w-full border rounded px-2 py-1 text-sm text-right tabular-nums focus:ring-2 focus:ring-sky-200 ${x.manual ? 'border-amber-400 bg-amber-50' : ''}`}
                            inputMode="decimal" disabled={!x.activo || soloLectura}
                            title={x.manual ? 'Precio escrito a mano: no se recalcula si cambia el precio de lista' : ''}
                            value={x.precio} onChange={(e) => cambiarPrecio(i, e.target.value)} />
                        </td>
                        <td className="px-2 py-1.5 text-center">
                          {esMayoreo ? (
                            <button type="button" onClick={() => setMayoreo(null)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-600 text-white text-xs font-semibold">
                              <Store size={13} /> Es el mayoreo
                            </button>
                          ) : (
                            <button type="button" disabled={!x.activo || soloLectura}
                              onClick={() => setMayoreo(x.n)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-xs text-gray-600 hover:bg-emerald-50 hover:text-emerald-700 disabled:opacity-40">
                              Usar este
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Qué va a cobrar la caja */}
            <div className={`rounded-lg border px-4 py-3 text-sm ${elegido ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
              {elegido ? (
                <>
                  <b>El mostrador cobrará {money(elegido.precio)}</b> ({elegido.nombre}, {elegido.pct}% de
                  descuento) a partir de {d?.mayoreoMinQty || 4} piezas en la misma partida.
                </>
              ) : d?.wholesalePrice != null ? (
                <>
                  <AlertTriangle size={14} className="inline mr-1 -mt-0.5" />
                  El precio de mayoreo de este producto está escrito a mano: <b>{money(d.wholesalePrice)}</b>.
                  Si eliges un nivel, ese importe se reemplaza.
                </>
              ) : (
                <>
                  <AlertTriangle size={14} className="inline mr-1 -mt-0.5" />
                  Este producto no maneja mayoreo todavía: la caja le cobra el precio de lista siempre.
                  Los niveles de arriba son una propuesta hasta que elijas uno.
                </>
              )}
            </div>

            {error && (
              <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                {error}
              </p>
            )}
            {guardadoCasa && (
              <p className="text-sm text-sky-800 bg-sky-50 border border-sky-200 rounded-lg px-3 py-2">
                <Check size={14} className="inline mr-1 -mt-0.5" />{guardadoCasa}
              </p>
            )}

            <p className="text-xs text-gray-500 flex items-start gap-1.5">
              <Pencil size={13} className="mt-0.5 shrink-0" />
              Un precio con el fondo ámbar lo escribiste tú: ése no se recalcula cuando cambie el
              precio de lista. Los demás se vuelven a sacar de su por ciento.
            </p>
          </div>
        )}

        {/* Pie */}
        {soloLectura ? (
          <div className="flex items-center justify-between gap-2 px-5 py-4 border-t bg-gray-50 rounded-b-xl">
            <p className="text-xs text-gray-500">
              Sólo de vista: pide la casilla «Dar de alta y editar productos» en
              Usuarios → Permisos para cambiar los niveles.
            </p>
            <button type="button" onClick={onCerrar}
              className="px-4 py-2 rounded-lg border text-sm text-gray-700 hover:bg-white">
              Cerrar
            </button>
          </div>
        ) : (
        <div className="flex items-center justify-between gap-2 px-5 py-4 border-t bg-gray-50 rounded-b-xl">
          <button type="button" onClick={guardarParaLaCasa} disabled={busy || q.isLoading}
            title="Deja estos por cientos como los de arranque de los productos nuevos"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-sm text-gray-700 hover:bg-white disabled:opacity-50">
            <Building2 size={15} /> Usar estos % en toda la empresa
          </button>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onCerrar}
              className="px-4 py-2 rounded-lg border text-sm text-gray-700 hover:bg-white">
              Cancelar
            </button>
            <button type="button" onClick={guardar} disabled={busy || q.isLoading}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50">
              {busy ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
              Guardar los niveles
            </button>
          </div>
        </div>
        )}
      </div>
    </div>
  );
}

export default PanelNiveles;
