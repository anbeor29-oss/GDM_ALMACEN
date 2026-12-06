/**
 * VENTA RÁPIDA — capturar y vender lo que no está en el catálogo.
 *
 * EL MOMENTO
 * El cliente está enfrente pidiendo algo que la casa consigue fácil pero que
 * nadie dio de alta. Las dos salidas de siempre son malas: hacerlo esperar a
 * que alguien capture el producto completo, o cobrárselo «como otro» y dejar el
 * ticket diciendo una mentira que después nadie puede explicar.
 *
 * LO QUE SE PIDE, Y POR QUÉ ESO
 *   · QUÉ es — la descripción, que es lo que va a leer el cliente en su ticket
 *     o en su factura.
 *   · EN CUÁNTO se compró y EN CUÁNTO se vende — porque si no se captura el
 *     costo en este momento, no se captura nunca, y el margen de esa venta se
 *     pierde para siempre.
 *   · La CLAVE DEL SAT — para poder facturarla. Viene propuesta la genérica
 *     01010101 («No existe en el catálogo»), que es la que el Anexo 20 tiene
 *     justo para esto, y se puede buscar la propia.
 *
 * NO MUEVE EXISTENCIAS, A PROPÓSITO
 * El producto nace sin renglón de almacén, así que el punto de venta no le
 * descuenta inventario. Es lo correcto: esa mercancía no entró por una compra
 * capturada, e inventarle una entrada dejaría el kardex cuadrado contra un
 * documento que no existe. El día que se compre con factura, la compra la
 * ingresa como cualquier otro producto.
 */
import { useEffect, useState } from 'react';
import { Zap, X, Search, Loader2, Check, AlertTriangle } from 'lucide-react';
import api from '@/services/api';

const money = (n: any) =>
  Number(n ?? 0).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });

const n2 = (v: any) => {
  const n = Number(String(v ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
};

export interface VentaRapidaListo {
  producto: any;
  cantidad: number;
}

export function VentaRapidaModal({
  desde, onCerrar, onListo,
}: {
  /** Por qué puerta entra: el mostrador pide 'pos:sell', la factura 'producto:manage'. */
  desde: 'pos' | 'factura';
  onCerrar: () => void;
  onListo: (r: VentaRapidaListo) => void;
}) {
  const [descripcion, setDescripcion] = useState('');
  const [claveSat, setClaveSat] = useState('01010101');
  const [claveTexto, setClaveTexto] = useState('No existe en el catálogo');
  const [unidadSat, setUnidadSat] = useState('H87');
  const [costo, setCosto] = useState('');
  const [precio, setPrecio] = useState('');
  const [cantidad, setCantidad] = useState('1');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  /* Buscador de la clave del SAT, en chico. */
  const [buscando, setBuscando] = useState(false);
  const [q, setQ] = useState('');
  const [hallazgos, setHallazgos] = useState<Array<{ catalog_key: string; description: string }>>([]);
  const [cargando, setCargando] = useState(false);

  useEffect(() => {
    if (!buscando || q.trim().length < 2) { setHallazgos([]); return; }
    setCargando(true);
    const t = setTimeout(async () => {
      try {
        const r: any = await api.searchSAT('prodserv', q.trim(), 20);
        setHallazgos(r?.data?.entries || []);
      } catch { setHallazgos([]); } finally { setCargando(false); }
    }, 250);
    return () => clearTimeout(t);
  }, [q, buscando]);

  const ganancia = n2(precio) - n2(costo);
  const margen = n2(precio) > 0 ? (ganancia / n2(precio)) * 100 : 0;

  const guardar = async () => {
    if (!descripcion.trim()) { setError('Escribe qué se está vendiendo'); return; }
    if (!(n2(precio) > 0)) { setError('El precio de venta tiene que ser mayor a cero'); return; }
    setBusy(true); setError('');
    try {
      const r: any = await api.crearVentaRapida({
        descripcion: descripcion.trim(),
        claveSat: claveSat.trim() || '01010101',
        unidadSat: unidadSat.trim().toUpperCase() || 'H87',
        costo: n2(costo),
        precio: n2(precio),
      }, desde);
      onListo({ producto: r?.data, cantidad: Math.max(1, n2(cantidad) || 1) });
      onCerrar();
    } catch (e: any) {
      setError(e?.response?.data?.message || 'No se pudo dar de alta');
    } finally {
      setBusy(false);
    }
  };

  const campo = 'w-full border rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-amber-200 focus:border-amber-400';

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-start justify-center overflow-y-auto p-4">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-xl my-6">
        <div className="flex items-start justify-between px-5 py-4 border-b bg-gradient-to-r from-amber-50 to-white rounded-t-xl">
          <div>
            <h3 className="text-lg font-bold text-gray-900 flex items-center gap-2">
              <Zap size={18} className="text-amber-600" /> Venta rápida
            </h3>
            <p className="text-sm text-gray-600 mt-0.5">
              Se da de alta el producto y queda listo para {desde === 'pos' ? 'el ticket' : 'la factura'}.
            </p>
          </div>
          <button onClick={onCerrar} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-500">
            <X size={18} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">
              ¿Qué se está vendiendo? <span className="text-rose-500">*</span>
            </label>
            <input autoFocus className={campo} value={descripcion} maxLength={255}
              placeholder="Como lo va a leer el cliente en su comprobante"
              onChange={(e) => setDescripcion(e.target.value)} />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">
                Precio de compra
              </label>
              <input className={`${campo} text-right`} value={costo} inputMode="decimal"
                placeholder="0.00" onChange={(e) => setCosto(e.target.value)} />
              <p className="text-[11px] text-gray-500 mt-1">
                Si no se captura ahora, el margen de esta venta se pierde.
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">
                Precio de venta <span className="text-rose-500">*</span>
              </label>
              <input className={`${campo} text-right`} value={precio} inputMode="decimal"
                placeholder="0.00" onChange={(e) => setPrecio(e.target.value)} />
              {n2(precio) > 0 && (
                <p className={`text-[11px] mt-1 ${ganancia < 0 ? 'text-rose-600 font-semibold' : 'text-emerald-700'}`}>
                  {ganancia < 0 ? '¡Se vende por debajo del costo!' : 'Deja'} {money(ganancia)}
                  {n2(costo) > 0 ? ` (${margen.toFixed(1)}%)` : ''}
                </p>
              )}
            </div>
          </div>

          {/* La clave del SAT */}
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Clave del SAT</label>
            <div className="flex gap-1">
              <input className={`${campo} font-mono`} value={claveSat}
                onChange={(e) => { setClaveSat(e.target.value.trim()); setClaveTexto(''); }} />
              <button type="button" onClick={() => setBuscando((v) => !v)}
                title="Buscar la clave en el catálogo del SAT"
                className="px-3 rounded-lg border text-gray-600 hover:bg-gray-50 shrink-0">
                <Search size={15} />
              </button>
              <input className={`${campo} w-24 font-mono text-center`} value={unidadSat}
                title="Clave de unidad del Anexo 20 (H87 = Pieza)"
                onChange={(e) => setUnidadSat(e.target.value.toUpperCase())} />
            </div>
            {claveTexto && (
              <p className="text-[11px] text-gray-500 mt-1 truncate" title={claveTexto}>{claveTexto}</p>
            )}
            {claveSat === '01010101' && (
              <p className="text-[11px] text-gray-500 mt-1">
                01010101 es la clave genérica del Anexo 20, justo para lo que no tiene clave propia.
                Si conoces la del artículo, búscala: la factura queda mejor clasificada.
              </p>
            )}
            {buscando && (
              <div className="mt-2 border rounded-lg bg-white shadow-inner max-h-56 overflow-y-auto">
                <div className="p-2 border-b">
                  <input autoFocus className={campo} value={q} placeholder="Escribe al menos 2 letras"
                    onChange={(e) => setQ(e.target.value)} />
                </div>
                <div className="p-1">
                  {cargando && <p className="text-xs text-gray-500 p-2">Buscando…</p>}
                  {!cargando && q.trim().length >= 2 && hallazgos.length === 0 && (
                    <p className="text-xs text-gray-500 p-2">Sin resultados.</p>
                  )}
                  {hallazgos.map((h) => (
                    <button key={h.catalog_key} type="button"
                      onClick={() => {
                        setClaveSat(h.catalog_key); setClaveTexto(h.description);
                        setBuscando(false); setQ('');
                      }}
                      className="w-full text-left px-2 py-1.5 hover:bg-amber-50 rounded text-xs flex gap-2">
                      <span className="font-mono font-semibold text-amber-700 shrink-0">{h.catalog_key}</span>
                      <span className="text-gray-700 truncate">{h.description}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="w-32">
            <label className="block text-xs font-medium text-gray-600 mb-1">Cantidad</label>
            <input className={`${campo} text-right`} value={cantidad} inputMode="decimal"
              onChange={(e) => setCantidad(e.target.value)} />
          </div>

          <p className="text-xs text-gray-500 flex items-start gap-1.5 bg-gray-50 border rounded-lg px-3 py-2">
            <AlertTriangle size={13} className="mt-0.5 shrink-0 text-gray-400" />
            Este producto no maneja existencias: no descuenta inventario ni aparece en el kardex
            hasta que se compre con factura. Queda capturado, así que la próxima vez ya está en
            el catálogo.
          </p>

          {error && (
            <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
              {error}
            </p>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-4 border-t bg-gray-50 rounded-b-xl">
          <button type="button" onClick={onCerrar}
            className="px-4 py-2 rounded-lg border text-sm text-gray-700 hover:bg-white">
            Cancelar
          </button>
          <button type="button" onClick={guardar} disabled={busy}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-600 text-white text-sm font-semibold hover:bg-amber-700 disabled:opacity-50">
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
            {desde === 'pos' ? 'Agregar al ticket' : 'Agregar a la factura'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default VentaRapidaModal;
