/**
 * SelectorCuenta — combobox BUSCABLE del catálogo de cuentas, con opción de CREAR.
 *
 * Reemplaza a los `<select>` planos y a los `<datalist>` (que con el catálogo
 * entero filtran mal): aquí se escriben las primeras letras del **código o del
 * nombre** y la lista se acota en el acto; se recorre con ↑ ↓ (Inicio/Fin y
 * RePág/AvPág también) y se elige con Enter o Tab, sin tocar el ratón. Si lo que
 * buscas no existe, un renglón «＋ Crear cuenta» abre el alta rápida
 * (ModalCrearSubcuenta) y la deja asignada.
 *
 * El teclado, el filtrado y el panel flotante viven en `ComboBuscable`, que es el
 * mismo motor que usan los demás combos de la aplicación; aquí sólo queda lo
 * propio de las cuentas (dibujo del renglón y alta rápida).
 *
 * Trabaja por CÓDIGO: `value` es el código y `onChange(codigo)` lo devuelve.
 */
import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { PlusCircle, Check } from 'lucide-react';
import { ModalCrearSubcuenta } from '@/components/ModalCrearSubcuenta';
import { ComboBuscable, type OpcionCombo } from '@/components/ComboBuscable';

export interface CuentaOpc { id: string; codigo: string; nombre: string }

export function SelectorCuenta({
  cuentas, value, onChange, placeholder = 'Cuenta del catálogo', mascara,
  permitirCrear = true, onCrearExterno, className = '', autoFocus = false,
}: {
  cuentas: CuentaOpc[];
  value: string | null | undefined;
  onChange: (codigo: string) => void;
  placeholder?: string;
  mascara?: string;
  permitirCrear?: boolean;
  /** Si se pasa, «Crear cuenta» delega en el padre (con el texto escrito) en vez
   *  de abrir el alta interna — para consumidores que ya traen su propio flujo. */
  onCrearExterno?: (texto: string) => void;
  className?: string;
  autoFocus?: boolean;
}) {
  const qc = useQueryClient();
  const [creando, setCreando] = useState<string | null>(null);

  const opciones: OpcionCombo[] = useMemo(
    () => cuentas.map((c) => ({ valor: c.codigo, etiqueta: `${c.codigo} — ${c.nombre}`, nota: c.nombre })),
    [cuentas]);
  const nombreDe = useMemo(() => new Map(cuentas.map((c) => [c.codigo, c.nombre])), [cuentas]);
  const existe = !!(value && nombreDe.has(value));

  const dispararCrear = (txt: string) => {
    if (onCrearExterno) onCrearExterno(txt);   // el padre abre su propio alta
    else setCreando(txt);                       // alta interna (ModalCrearSubcuenta)
  };

  return (
    <div className="relative min-w-0">
      <ComboBuscable
        opciones={opciones}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        autoFocus={autoFocus}
        inputClassName={`${value && !existe ? 'border-rose-400 text-rose-700' : ''} ${className}`}
        pie={permitirCrear ? {
          render: (txt) => (<><PlusCircle size={14} /> Crear cuenta{txt ? ` «${txt}»` : ''}</>),
          onElegir: dispararCrear,
        } : undefined}
        renderOpcion={(o, _res, elegida) => (
          <>
            <span className="font-mono text-gray-700 shrink-0">{o.valor}</span>
            <span className="text-gray-600 truncate">{o.nota}</span>
            {elegida && <Check size={13} className="ml-auto text-emerald-500 shrink-0" />}
          </>
        )}
      />

      {creando !== null && (
        <ModalCrearSubcuenta
          codigo={/^[\d.-]+$/.test(creando) ? creando : ''}
          sugerirNombre={/^[\d.-]+$/.test(creando) ? '' : creando}
          mascara={mascara}
          onHecho={(cod) => {
            setCreando(null);
            qc.invalidateQueries({ queryKey: ['ctas-mov'] });
            qc.invalidateQueries({ queryKey: ['ctas-todas'] });
            onChange(cod);
          }}
          onCerrar={() => setCreando(null)}
        />
      )}
    </div>
  );
}

/**
 * Igual que SelectorCuenta, pero trabaja por **id** (para los combos que guardan
 * el account_id en vez del código): resuelve id↔código y, si se crea una cuenta
 * nueva, espera a que aparezca en el catálogo para devolver su id.
 */
export function SelectorCuentaId({
  cuentas, value, onChange, placeholder, mascara, permitirCrear = true, className,
}: {
  cuentas: CuentaOpc[];
  value: string | null | undefined;
  onChange: (id: string | null) => void;
  placeholder?: string;
  mascara?: string;
  permitirCrear?: boolean;
  className?: string;
}) {
  const [pend, setPend] = useState('');
  const codActual = cuentas.find((c) => c.id === value)?.codigo || '';
  useEffect(() => {
    if (pend) { const c = cuentas.find((x) => x.codigo === pend); if (c) { onChange(c.id); setPend(''); } }
  }, [cuentas, pend]);   // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <SelectorCuenta cuentas={cuentas} value={pend || codActual} placeholder={placeholder}
      mascara={mascara} permitirCrear={permitirCrear} className={className}
      onChange={(cod) => { const c = cuentas.find((x) => x.codigo === cod); if (c) onChange(c.id); else setPend(cod); }} />
  );
}

export default SelectorCuenta;
