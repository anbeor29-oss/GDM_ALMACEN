/**
 * ComboAgrupadorSat — combo del código agrupador del Anexo 24, manejable con el
 * teclado (↑ ↓ para recorrer, Enter o Tab para elegir, Esc para cerrar).
 *
 * Sustituye al `<datalist id="agrup-sat">` que compartían el alta, la edición y
 * la propuesta masiva de agrupadores. Trae la lista por su cuenta (la consulta
 * está en caché, así que no cuesta aunque haya varios en pantalla) y acepta
 * texto libre: si se escribe un código que no está en el catálogo del SAT, se
 * guarda igual y la pantalla lo marcará como hasta ahora.
 */
import { useQuery } from '@tanstack/react-query';
import { api } from '@/services/api';
import { ComboBuscable, type OpcionCombo } from '@/components/ComboBuscable';

export function ComboAgrupadorSat({
  value, onChange, placeholder = 'opcional', className = '', ancho = 'w-full',
}: {
  value: string | null | undefined;
  onChange: (codigo: string) => void;
  placeholder?: string;
  /** clases del <input> (tamaño de letra, fuente mono…). */
  className?: string;
  ancho?: string;
}) {
  const q = useQuery({ queryKey: ['agrupadores-sat'], queryFn: () => api.getAgrupadoresSat() });
  const agrupadores: any[] = q.data?.data?.agrupadores || [];
  const opciones: OpcionCombo[] = agrupadores.map((a) => ({
    valor: String(a.codigo), etiqueta: `${a.codigo} — ${a.nombre}`, nota: a.nombre,
  }));

  return (
    <div className={ancho}>
      <ComboBuscable
        opciones={opciones}
        value={value}
        onChange={onChange}
        libre
        textoElegido={(v) => v}
        placeholder={placeholder}
        inputClassName={className}
        renderOpcion={(o) => (
          <>
            <span className="font-mono text-gray-700 shrink-0">{o.valor}</span>
            <span className="text-gray-600 truncate">{o.nota}</span>
          </>
        )}
      />
    </div>
  );
}

export default ComboAgrupadorSat;
