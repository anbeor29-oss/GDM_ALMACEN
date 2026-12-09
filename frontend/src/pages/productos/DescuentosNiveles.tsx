/**
 * DESCUENTOS N1 A N5 — la escalera de la casa.
 *
 * EL PROBLEMA
 * Los cinco escalones de descuento vivían DENTRO de cada producto: se abrían
 * con doble clic en la columna Mayoreo y cada ficha podía torcer sus propios
 * por cientos. Para facturar eso no sirve. Quien hace una factura no se
 * pregunta «¿cuánto trae de descuento este producto?», se pregunta «¿qué
 * descuento le doy a ESTE cliente en ESTE renglón?», y la respuesta tiene que
 * ser la misma lleve lo que lleve: el 10% es el 10% aquí y en el renglón de
 * abajo. Con los por cientos repartidos en miles de fichas, nadie podía
 * contestar esa pregunta de un vistazo ni cambiarla de un lugar.
 *
 * LA FORMA
 * Una sola tabla, la de la empresa: cinco escalones con nombre y por ciento.
 * De arranque son 5, 7, 10, 15 y 20 —los que pidió el usuario— y se cambian
 * aquí, una vez, para todo el catálogo. La factura los ofrece en un combo por
 * renglón; el que nace apagado es un escalón que no se ofrece.
 *
 * LO QUE ESTA PANTALLA NO HACE
 * No toca el precio de mayoreo del mostrador. Ese sigue siendo un importe por
 * producto (`wholesale_price`), se captura en la ficha del producto y la caja
 * lo cobra al pasar la cantidad de la empresa, igual que siempre. Un por
 * ciento de aquí NO le cambia el precio a nadie en el mostrador: sólo se
 * ofrece como descuento al facturar.
 */
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Percent, Save, Loader2, Check, AlertTriangle, Info } from 'lucide-react';
import api from '@/services/api';
import { useCapacidades, CAP } from '@/utils/capacidades';

interface Nivel {
  n: number;
  nombre: string;
  pct: number;
  activo: boolean;
}

const pctValido = (v: any) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.min(100, Math.max(0, Math.round(n * 100) / 100));
};

export function DescuentosNivelesPage() {
  const { puede } = useCapacidades();
  const puedeEditar = puede(CAP.producto);

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['niveles-precio-empresa'],
    queryFn: () => api.getNivelesPrecioEmpresa(),
  });

  const [niveles, setNiveles] = useState<Nivel[]>([]);
  const [guardando, setGuardando] = useState(false);
  const [listo, setListo] = useState(false);
  const [error, setError] = useState('');
  /* Ejemplo vivo: un importe cualquiera para ver, en pesos, qué significa cada
   * por ciento. Un 7% en abstracto no dice nada; «de $1,000 quedan $930» sí. */
  const [ejemplo, setEjemplo] = useState(1000);

  useEffect(() => {
    const d = (data as any)?.data?.niveles;
    if (Array.isArray(d) && d.length) {
      setNiveles(d.map((x: any) => ({
        n: Number(x.n),
        nombre: String(x.nombre || `Nivel ${x.n}`),
        pct: pctValido(x.pct),
        activo: x.activo !== false,
      })));
    }
  }, [data]);

  const cambiar = (n: number, patch: Partial<Nivel>) => {
    setListo(false);
    setNiveles((prev) => prev.map((x) => (x.n === n ? { ...x, ...patch } : x)));
  };

  const guardar = async () => {
    setError(''); setListo(false); setGuardando(true);
    try {
      await api.guardarNivelesPrecioEmpresa(niveles);
      await refetch();
      setListo(true);
    } catch (e: any) {
      setError(e?.response?.data?.message || e?.message || 'No se pudo guardar');
    } finally {
      setGuardando(false);
    }
  };

  const activos = niveles.filter((x) => x.activo).length;

  return (
    <div className="space-y-5 pb-12">
      <div>
        <h1 className="text-3xl font-bold text-gray-900 flex items-center gap-2">
          <Percent size={26} className="text-amber-600" /> Descuentos N1 a N5
        </h1>
        <p className="text-sm text-gray-600 mt-1">
          Los cinco escalones de descuento de la casa. Son los mismos para todo el catálogo y
          son los que aparecen en el combo <b>Descuento</b> de cada renglón de la factura.
        </p>
      </div>

      <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 flex items-start gap-3">
        <Info size={18} className="text-blue-600 mt-0.5 shrink-0" />
        <div className="text-sm text-blue-900 space-y-1">
          <p>
            <b>La factura nace sin descuento.</b> Cada renglón empieza en «Sin descuento» y se
            cambia uno por uno: el mismo cliente puede llevar unas partidas con N3 y otras sin
            nada. Con <b>doble clic</b> en esa celda se teclea un por ciento que no esté aquí.
          </p>
          <p>
            Esto <b>no cambia el precio de mayoreo del mostrador</b>. Ese se sigue capturando
            como importe en la ficha de cada producto y la caja lo cobra al llegar a la cantidad
            de mayoreo, igual que antes.
          </p>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg text-sm flex items-center gap-2">
          <AlertTriangle size={16} /> {error}
        </div>
      )}

      <div className="bg-white rounded-lg shadow border border-gray-200 overflow-hidden">
        <div className="px-5 py-3 border-b border-gray-200 flex items-center justify-between gap-4 flex-wrap">
          <span className="text-xs uppercase tracking-wide text-gray-500">
            {activos} de {niveles.length} escalones encendidos
          </span>
          <label className="text-xs text-gray-600 flex items-center gap-2">
            Ver el efecto sobre
            <input
              type="number"
              min={0}
              step="1"
              value={ejemplo}
              onChange={(e) => setEjemplo(Math.max(0, Number(e.target.value) || 0))}
              className="w-28 px-2 py-1 border border-gray-300 rounded text-right"
            />
            pesos
          </label>
        </div>

        {isLoading ? (
          <div className="p-8 text-center text-gray-400 flex items-center justify-center gap-2">
            <Loader2 size={18} className="animate-spin" /> Cargando…
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                <th className="px-4 py-2 text-left text-xs text-gray-500 w-16">Nivel</th>
                <th className="px-4 py-2 text-left text-xs text-gray-500">Cómo se llama en la casa</th>
                <th className="px-4 py-2 text-right text-xs text-gray-500 w-32">Descuento</th>
                <th className="px-4 py-2 text-right text-xs text-gray-500 w-44">
                  De ${ejemplo.toLocaleString('es-MX')} quedan
                </th>
                <th className="px-4 py-2 text-center text-xs text-gray-500 w-28">Se ofrece</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {niveles.map((x) => (
                <tr key={x.n} className={x.activo ? '' : 'bg-gray-50 text-gray-400'}>
                  <td className="px-4 py-2 font-bold text-amber-700">N{x.n}</td>
                  <td className="px-4 py-2">
                    <input
                      type="text"
                      value={x.nombre}
                      disabled={!puedeEditar}
                      onChange={(e) => cambiar(x.n, { nombre: e.target.value.slice(0, 40) })}
                      className="w-full px-2 py-1 border border-gray-300 rounded disabled:bg-gray-100"
                      placeholder={`Nivel ${x.n}`}
                    />
                  </td>
                  <td className="px-4 py-2">
                    <div className="flex items-center justify-end gap-1">
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step="0.01"
                        value={x.pct}
                        disabled={!puedeEditar}
                        onChange={(e) => cambiar(x.n, { pct: pctValido(e.target.value) })}
                        className="w-20 px-2 py-1 border border-gray-300 rounded text-right disabled:bg-gray-100"
                      />
                      <span className="text-gray-500">%</span>
                    </div>
                  </td>
                  <td className="px-4 py-2 text-right font-semibold">
                    ${(ejemplo * (1 - x.pct / 100)).toLocaleString('es-MX', {
                      minimumFractionDigits: 2, maximumFractionDigits: 2,
                    })}
                  </td>
                  <td className="px-4 py-2 text-center">
                    <input
                      type="checkbox"
                      checked={x.activo}
                      disabled={!puedeEditar}
                      onChange={(e) => cambiar(x.n, { activo: e.target.checked })}
                      className="w-4 h-4 accent-amber-600"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {puedeEditar && (
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={guardar}
            disabled={guardando || isLoading}
            className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white px-5 py-2 rounded-lg shadow"
          >
            {guardando ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
            {guardando ? 'Guardando…' : 'Guardar los cinco'}
          </button>
          {listo && (
            <span className="text-sm text-emerald-700 flex items-center gap-1">
              <Check size={16} /> Guardado. Las facturas nuevas ya los ofrecen.
            </span>
          )}
        </div>
      )}
    </div>
  );
}

export default DescuentosNivelesPage;
