/**
 * ComboBuscable — combo de una lista larga que se maneja SIN RATÓN.
 *
 * Es el motor de teclado común a todos los combos de la aplicación (cuentas del
 * catálogo, agrupadores del SAT, municipios y colonias…): se escribe para acotar
 * la lista y se recorre con ↑ ↓ (también Inicio/Fin y RePág/AvPág), se elige con
 * Enter o Tab y se cierra con Esc. El renglón resaltado SIEMPRE se desliza a la
 * vista, que era lo que fallaba con las flechas cuando la lista era larga.
 *
 * La lista se dibuja en un PORTAL con posición fija anclada al input, para que no
 * la recorte el `overflow` de la tabla o de la tarjeta que la contiene; si abajo
 * no cabe, abre hacia arriba.
 *
 * Reemplaza a los `<datalist>` nativos, que no dejaban elegir con el teclado de
 * forma pareja entre navegadores.
 */
import {
  useEffect, useLayoutEffect, useMemo, useRef, useState,
  type KeyboardEvent, type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';

export interface OpcionCombo {
  /** Lo que se guarda. */
  valor: string;
  /** Lo que se busca y se ve (p. ej. «601.84 — Teléfonos»). */
  etiqueta: string;
  /** Texto secundario opcional (se usa al buscar). */
  nota?: string;
  /** El registro completo detrás de la opción (producto, cliente, proveedor…).
   *  Viaja hasta `onElegirOpcion` para que quien lo use pueda llenar los demás
   *  campos —precio, unidad, domicilio— sin volver a buscarlo por el texto, que
   *  se rompe en cuanto hay dos registros que se llaman igual. */
  dato?: any;
}

export interface PieCombo {
  /** Contenido del renglón extra del final (p. ej. «＋ Crear cuenta»). */
  render: (texto: string) => ReactNode;
  /** Qué hacer al elegirlo (con lo escrito). */
  onElegir: (texto: string) => void;
}

export function ComboBuscable({
  opciones, value, onChange, placeholder = '', className = '', autoFocus = false,
  libre = false, maximo = 60, pie, renderOpcion, textoElegido, onBlurGuardar,
  anchoMinimo = 300, inputClassName, onElegirOpcion,
}: {
  opciones: OpcionCombo[];
  value: string | null | undefined;
  onChange: (valor: string) => void;
  placeholder?: string;
  className?: string;
  /** clases extra sólo para el <input> (si no se pasa, se usa `className`). */
  inputClassName?: string;
  autoFocus?: boolean;
  /** Acepta texto que no está en la lista (Enter / salir del campo lo guardan). */
  libre?: boolean;
  /** Cuántas coincidencias se dibujan. */
  maximo?: number;
  /** Renglón extra al final de la lista (alta rápida, etc.). */
  pie?: PieCombo;
  /** Dibujo propio de cada renglón. */
  renderOpcion?: (o: OpcionCombo, resaltada: boolean, elegida: boolean) => ReactNode;
  /** Texto de la caja cuando hay valor y el combo está cerrado. */
  textoElegido?: (valor: string, o: OpcionCombo | undefined) => string;
  /** Se llama al salir del campo (para guardar en el servidor). */
  onBlurGuardar?: (valor: string) => void;
  /** Se llama al ELEGIR de la lista, con la opción entera (no al teclear libre). */
  onElegirOpcion?: (o: OpcionCombo) => void;
  anchoMinimo?: number;
}) {
  const [abierto, setAbierto] = useState(false);
  const [busca, setBusca] = useState('');
  const [idx, setIdx] = useState(0);
  const [tecleado, setTecleado] = useState(false);   // ¿escribió algo desde que abrió?
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const filasRef = useRef<Array<HTMLButtonElement | null>>([]);

  /* ── Posición del panel ──────────────────────────────────────────────── */
  const [pos, setPos] = useState<{ left: number; width: number; top: number; bottom: number; maxH: number; arriba: boolean } | null>(null);
  const medir = () => {
    const el = inputRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const margen = 8;
    const abajo = window.innerHeight - r.bottom - margen;
    const arriba = r.top - margen;
    const haciaArriba = abajo < 200 && arriba > abajo;
    const maxH = Math.max(140, Math.min(288, haciaArriba ? arriba : abajo));
    const width = Math.max(r.width, anchoMinimo);
    let left = r.left;
    if (left + width > window.innerWidth - margen) left = Math.max(margen, window.innerWidth - margen - width);
    setPos({ left, width, maxH, arriba: haciaArriba, top: r.bottom + 4, bottom: window.innerHeight - r.top + 4 });
  };
  useLayoutEffect(() => {
    if (!abierto) { setPos(null); return; }
    medir();
    const onScroll = (e: Event) => {
      if (panelRef.current && e.target instanceof Node && panelRef.current.contains(e.target)) return;
      medir();
    };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', medir);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', medir);
    };
  }, [abierto]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── Filtrado ────────────────────────────────────────────────────────── */
  const porValor = useMemo(() => new Map(opciones.map((o) => [o.valor, o])), [opciones]);
  const sel = value ? porValor.get(value) : undefined;

  const t = busca.trim().toLowerCase();
  const filtradas = useMemo(() => {
    const base = !t ? opciones
      : opciones.filter((o) => `${o.valor} ${o.etiqueta} ${o.nota || ''}`.toLowerCase().includes(t));
    return base.slice(0, maximo);
  }, [opciones, t, maximo]);

  const total = filtradas.length + (pie ? 1 : 0);

  /* El renglón resaltado se desliza a la vista: sin esto, las flechas «no hacían
     nada» en cuanto la selección pasaba del alto visible del panel. */
  useEffect(() => {
    if (!abierto) return;
    filasRef.current[idx]?.scrollIntoView({ block: 'nearest' });
  }, [idx, abierto]);

  const abrir = () => { setBusca(''); setIdx(0); setTecleado(false); setAbierto(true); };
  const cerrar = () => { setAbierto(false); setBusca(''); setTecleado(false); };
  const elegir = (o: OpcionCombo) => {
    onChange(o.valor); cerrar(); onElegirOpcion?.(o); onBlurGuardar?.(o.valor);
  };
  const aceptarLibre = () => {
    const txt = busca.trim();
    cerrar();
    if (libre) { onChange(txt); onBlurGuardar?.(txt); }
  };

  /** Confirma lo resaltado (Enter y Tab). Devuelve si hubo algo que confirmar. */
  const confirmar = (): boolean => {
    if (idx < filtradas.length) { elegir(filtradas[idx]); return true; }
    if (pie) { const txt = busca.trim(); cerrar(); pie.onElegir(txt); return true; }
    if (libre && busca.trim()) { aceptarLibre(); return true; }
    return false;
  };

  const mover = (salto: number) => setIdx((i) => Math.max(0, Math.min(i + salto, Math.max(0, total - 1))));

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!abierto) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter') { e.preventDefault(); abrir(); }
      return;
    }
    switch (e.key) {
      case 'ArrowDown': e.preventDefault(); mover(1); break;
      case 'ArrowUp': e.preventDefault(); mover(-1); break;
      case 'PageDown': e.preventDefault(); mover(8); break;
      case 'PageUp': e.preventDefault(); mover(-8); break;
      case 'Home': if (!busca) { e.preventDefault(); setIdx(0); } break;
      case 'End': if (!busca) { e.preventDefault(); setIdx(Math.max(0, total - 1)); } break;
      case 'Enter': e.preventDefault(); confirmar(); break;
      case 'Tab': confirmar(); break;   // sin preventDefault: el foco sigue su camino
      case 'Escape': e.preventDefault(); cerrar(); break;
      default: break;
    }
  };

  const texto = abierto
    ? busca
    : (textoElegido ? textoElegido(value || '', sel) : (sel ? sel.etiqueta : (libre ? (value || '') : '')));

  return (
    <div className={`relative min-w-0 ${className}`}>
      <div className="relative">
        <input
          ref={inputRef}
          value={texto}
          autoFocus={autoFocus}
          placeholder={sel && !abierto ? '' : placeholder}
          onFocus={abrir}
          onChange={(e) => {
            setBusca(e.target.value); setIdx(0); setTecleado(true);
            if (!abierto) setAbierto(true);
            if (libre) onChange(e.target.value);
          }}
          onBlur={() => setTimeout(() => {
            // Sólo se guarda lo escrito si de verdad se escribió: abrir el combo y
            // salirse sin teclear no debe borrar lo que ya estaba.
            if (libre && tecleado) { const txt = busca.trim(); onChange(txt); onBlurGuardar?.(txt); }
            else if (!tecleado && onBlurGuardar) onBlurGuardar(value || '');
            setAbierto(false); setBusca(''); setTecleado(false);
          }, 150)}
          onKeyDown={onKey}
          className={`input py-1 text-sm w-full pr-6 ${inputClassName || ''}`}
        />
        <ChevronDown size={14} className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
      </div>

      {abierto && pos && createPortal(
        <div ref={panelRef}
          style={{
            position: 'fixed', left: pos.left, width: pos.width, maxHeight: pos.maxH,
            ...(pos.arriba ? { bottom: pos.bottom } : { top: pos.top }),
          }}
          className="z-[60] overflow-y-auto bg-white border rounded-lg shadow-lg text-sm">
          {filtradas.length === 0 && !pie && (
            <div className="px-3 py-2 text-gray-400">Sin coincidencias.</div>
          )}
          {filtradas.map((o, i) => (
            <button key={`${o.valor}-${i}`} type="button"
              ref={(el) => { filasRef.current[i] = el; }}
              onMouseDown={(e) => { e.preventDefault(); elegir(o); }}
              onMouseEnter={() => setIdx(i)}
              className={`w-full text-left px-3 py-1.5 flex items-center gap-2 ${i === idx ? 'bg-emerald-50' : 'hover:bg-gray-50'}`}>
              {renderOpcion
                ? renderOpcion(o, i === idx, value === o.valor)
                : <span className="truncate">{o.etiqueta}</span>}
            </button>
          ))}
          {pie && (
            <button type="button"
              ref={(el) => { filasRef.current[filtradas.length] = el; }}
              onMouseDown={(e) => { e.preventDefault(); const txt = busca.trim(); cerrar(); pie.onElegir(txt); }}
              onMouseEnter={() => setIdx(filtradas.length)}
              className={`w-full text-left px-3 py-1.5 flex items-center gap-1.5 border-t text-primary ${idx === filtradas.length ? 'bg-emerald-50' : 'hover:bg-gray-50'}`}>
              {pie.render(busca.trim())}
            </button>
          )}
        </div>, document.body)}
    </div>
  );
}

export default ComboBuscable;
