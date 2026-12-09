/**
 * SATPicker — el buscador de claves del SAT: producto/servicio y unidad.
 *
 * Se escribe lo que es («tornillo», «asesoría») y busca en los dos catálogos
 * del Anexo 20 (`c_ClaveProdServ`, 52,513 claves, y `c_ClaveUnidad`) contra
 * `GET /products/sat-search`, que además suma las claves que la propia empresa
 * ya usa: lo que tú facturas aparece primero y con tu nombre.
 *
 * POR QUÉ ES UN COMPONENTE Y NO ESTÁ PEGADO EN CADA PANTALLA
 * Nació dentro de `Products.tsx` y ahí se quedó un tiempo. La segunda pantalla
 * que necesitó buscar una clave —la de venta rápida— tenía dos salidas: copiar
 * las cien líneas, o sacarlas de ahí. Copiarlas significa que el día que el
 * recorte de la descripción o el mínimo de dos letras cambie, cambie en una
 * sola de las dos y nadie se dé cuenta.
 *
 * NO ADIVINA NADA. Devuelve la clave que la persona eligió, con su descripción
 * oficial. No sugiere una por parecido de texto: una clave mal puesta en un CFDI
 * timbrado no se corrige después, y no es el programa el que debe decidirla.
 */
import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import api from '@/services/api';

/** Recorta a ~70 chars: las descripciones del SAT llegan a 200+ y rompen el layout. */
export function recorteClaveSat(s: string): string {
  if (!s) return '';
  /* Quita el guion-em del SAT si viene al inicio repitiendo la clave. */
  const limpio = s.replace(/^[A-Z0-9]+\s—\s/, '');
  return limpio.length > 70 ? limpio.slice(0, 67) + '…' : limpio;
}

export function SATPicker({
  label,
  type,
  value,
  valueLabel,
  placeholder,
  onChange,
}: {
  /** Si viene, se dibuja arriba del campo. Sin él, el campo va solo. */
  label?: string;
  type: 'prodserv' | 'unidad';
  value: string;
  valueLabel: string;
  placeholder: string;
  onChange: (key: string, description: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Array<{ catalog_key: string; description: string }>>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (q.length < 2) { setResults([]); return; }
    setLoading(true);
    const id = setTimeout(async () => {
      try {
        const r = await api.searchSAT(type, q, 25);
        setResults(r.data?.entries || []);
      } finally {
        setLoading(false);
      }
    }, 250);
    return () => clearTimeout(id);
  }, [q, type, open]);

  const campo = (
    <div className="relative">
      <div className="flex">
        {/* El guion sólo si hay descripción que poner después: cuando la clave
            viene de la base y nadie la ha vuelto a buscar, no la hay, y «H87 —»
            se lee como si algo se hubiera cortado. */}
        <input
          type="text"
          value={value ? (valueLabel ? `${value} — ${recorteClaveSat(valueLabel)}` : value) : ''}
          readOnly
          placeholder={placeholder}
          onClick={() => setOpen(true)}
          className="input rounded-r-none cursor-pointer truncate"
          title={value ? `${value} — ${valueLabel}` : ''}
        />
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="bg-blue-600 hover:bg-blue-700 text-white px-3 rounded-r-lg flex items-center"
        >
          <Search size={16} />
        </button>
      </div>

      {open && (
        <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-gray-300 rounded-lg shadow-xl z-20 max-h-80 overflow-hidden flex flex-col">
          <div className="bg-white p-2 border-b border-gray-200 flex-shrink-0">
            <input
              autoFocus
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={placeholder}
              className="input"
            />
          </div>
          <div className="p-2 overflow-y-auto flex-1">
            {loading && <p className="text-sm text-gray-500 p-2">Buscando…</p>}
            {!loading && q.length < 2 && (
              <p className="text-sm text-gray-500 p-2">Escribe al menos 2 caracteres.</p>
            )}
            {!loading && q.length >= 2 && results.length === 0 && (
              <p className="text-sm text-gray-500 p-2">Sin resultados.</p>
            )}
            {results.map((r) => (
              <button
                key={r.catalog_key}
                type="button"
                onClick={() => { onChange(r.catalog_key, r.description); setOpen(false); setQ(''); }}
                className="w-full text-left px-3 py-2 hover:bg-blue-50 rounded text-sm flex gap-2 items-start"
                title={r.description}
              >
                <span className="font-mono font-semibold text-blue-700 flex-shrink-0">{r.catalog_key}</span>
                <span className="text-gray-700 truncate">{r.description}</span>
              </button>
            ))}
          </div>
          <div className="bg-gray-50 p-2 border-t border-gray-200 text-right flex-shrink-0">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-sm text-gray-600 hover:text-gray-900 px-3 py-1"
            >Cerrar</button>
          </div>
        </div>
      )}
    </div>
  );

  if (!label) return campo;
  return (
    <label className="block">
      <span className="text-sm font-medium text-gray-700 block mb-1">{label}</span>
      {campo}
    </label>
  );
}

export default SATPicker;
