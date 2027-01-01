/**
 * ComboCuentaPredial — elegir el inmueble de la lista, o darlo de alta con «+».
 *
 * Quien renta factura el MISMO inmueble cada mes. La cuenta predial se captura
 * una vez (número tal como viene en la boleta + una descripción para
 * reconocerlo: «CASA JUÁREZ 12», «LOCAL 3») y después se elige. Así no nace el
 * error de un dígito al teclearla cada mes.
 *
 * Lo que se guarda en una factura sin haberlo dado de alta también entra a la
 * lista (el servidor lo recuerda al guardar).
 */
import { useState } from 'react';
import { Plus, Check, X } from 'lucide-react';

export interface OpcionPredial { id?: string; numero: string; descripcion?: string | null }

interface Props {
  opciones: OpcionPredial[];
  valor: string;
  onChange: (numero: string) => void;
  /** Da de alta en la lista de la empresa y devuelve el número guardado (ya sin guiones). */
  onAgregar: (numero: string, descripcion: string) => Promise<string>;
}

export function ComboCuentaPredial({ opciones, valor, onChange, onAgregar }: Props) {
  const [agregando, setAgregando] = useState(false);
  const [numero, setNumero] = useState('');
  const [descripcion, setDescripcion] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');

  const campo = 'px-2 py-0.5 border border-gray-300 rounded text-xs';

  /* Un predial guardado en la factura que no está en la lista (factura vieja,
   * clonada) se muestra igual: perderlo del selector en silencio sería peor. */
  const enLista = opciones.some((o) => o.numero === valor);
  const lista = !enLista && valor ? [{ numero: valor }, ...opciones] : opciones;

  const cerrar = () => { setAgregando(false); setNumero(''); setDescripcion(''); setError(''); };

  const agregar = async () => {
    if (!numero.trim()) { setError('Escribe el número de la boleta'); return; }
    setGuardando(true); setError('');
    try {
      const guardado = await onAgregar(numero.trim(), descripcion.trim());
      onChange(guardado);
      cerrar();
    } catch (e: any) {
      setError(e?.response?.data?.message || 'No se pudo guardar');
    } finally {
      setGuardando(false);
    }
  };

  if (agregando) {
    return (
      <div className="mt-1">
        <div className="flex items-center gap-1">
          <label className="text-[11px] text-gray-500 whitespace-nowrap">Cuenta predial nueva</label>
          <input
            autoFocus
            value={numero}
            onChange={(e) => setNumero(e.target.value.toUpperCase())}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); agregar(); }
              if (e.key === 'Escape') cerrar();
            }}
            placeholder="Número de la boleta"
            title="Tal como viene en la boleta del predial: los guiones, puntos y espacios se quitan al guardar (el SAT sólo admite letras y números)."
            className={`${campo} w-40 font-mono uppercase`}
          />
          <input
            value={descripcion}
            onChange={(e) => setDescripcion(e.target.value.toUpperCase())}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); agregar(); }
              if (e.key === 'Escape') cerrar();
            }}
            placeholder="Inmueble (p. ej. LOCAL 3)"
            maxLength={200}
            className={`${campo} flex-1 uppercase`}
          />
          <button type="button" onClick={agregar} disabled={guardando} title="Guardar en la lista de inmuebles"
            className="px-1.5 py-0.5 rounded bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50">
            <Check size={14} />
          </button>
          <button type="button" onClick={cerrar} title="Cancelar"
            className="px-1.5 py-0.5 rounded border text-gray-500 hover:bg-gray-50">
            <X size={14} />
          </button>
        </div>
        {error && <p className="text-[11px] text-rose-600 mt-0.5">{error}</p>}
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1 mt-1">
      <label className="text-[11px] text-gray-500 whitespace-nowrap">Cuenta predial</label>
      <select
        value={valor || ''}
        onChange={(e) => onChange(e.target.value)}
        title="Número de cuenta predial del inmueble que se renta (Anexo 20, Concepto/CuentaPredial)"
        className={`${campo} flex-1 font-mono`}
      >
        <option value="">— sin cuenta predial —</option>
        {lista.map((o) => (
          <option key={o.id || o.numero} value={o.numero}>
            {o.numero}{o.descripcion ? ` — ${o.descripcion}` : ''}
          </option>
        ))}
      </select>
      <button type="button" onClick={() => setAgregando(true)}
        title="Agregar un inmueble que no esté en la lista"
        className="px-1.5 py-0.5 rounded bg-emerald-600 text-white hover:bg-emerald-700 shrink-0">
        <Plus size={14} />
      </button>
    </div>
  );
}

export default ComboCuentaPredial;
