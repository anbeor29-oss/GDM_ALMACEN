/**
 * BotonSalirPantalla — la salida de una pantalla completa (kiosco, campo).
 *
 * POR QUÉ EXISTE
 * El kiosco y el modo campo ocupaban TODA la pantalla sin un solo control para
 * volver: quien entraba quedaba atrapado y tenía que cerrar la pestaña. Es la
 * heurística #3 de Nielsen (control y libertad del usuario) y, en una tableta
 * montada en la pared, la diferencia entre usable y no usable.
 *
 * DECISIONES
 * · Arriba a la IZQUIERDA: es donde se busca «atrás» (convención del sistema y
 *   de toda la web). Ley de Fitts: esquina = objetivo grande y fácil.
 * · 44×44 px mínimo, el objetivo táctil de WCAG 2.2 AA — se toca con el pulgar
 *   y con guante, que es como se usa un checador en piso.
 * · `confirmar`: en el KIOSCO la salida va con confirmación, porque el kiosco es
 *   un equipo compartido y cualquiera que pase no debe poder sacarlo del modo de
 *   registro con un toque accidental. En campo (celular propio) no estorba.
 * · Contraste AA sobre fondo oscuro y anillo de foco visible para teclado.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * «SALIR» NO BASTABA: HABÍA QUE PODER DESCONECTAR EL EQUIPO — 2026-12-16
 *
 * Este botón sólo navegaba a otra pantalla. Pero si el equipo tiene activada la
 * AUTO-ENTRADA del checador (la casilla «entrar solo en este equipo» del
 * login), cerrar sesión o cerrar la aplicación no sirve de nada: al reabrirla,
 * `App.tsx` ve la credencial guardada en localStorage y **vuelve a entrar
 * sola**, directa al kiosco.
 *
 * Y no habia forma de apagarlo desde ningun sitio. `borrarKiosco()` sólo se
 * llamaba cuando la credencial dejaba de servir, o desde el login al desmarcar
 * la casilla — y al login no se podía llegar, precisamente porque la
 * auto-entrada se adelantaba. Un callejón sin salida: para reconfigurar la
 * tableta había que borrar los datos del navegador.
 *
 * Por eso, cuando este equipo tiene auto-entrada, la confirmación ofrece
 * ADEMÁS desconectarlo: olvida la credencial y qué kiosco es, y deja el equipo
 * como recién instalado. Va dentro de la confirmación y con su consecuencia
 * escrita, porque en un kiosco que funciona bien no se pulsa por gusto.
 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, PowerOff } from 'lucide-react';
import { hayKiosco, borrarKiosco } from '@/utils/kioscoAuto';
import { borrarKioscoSel } from '@/utils/kioscoSel';
import { useAuthStore } from '@/store/auth';

export function BotonSalirPantalla(
  { a = '/checador', etiqueta = 'Salir', confirmar = false }:
  { a?: string; etiqueta?: string; confirmar?: boolean },
) {
  const navigate = useNavigate();
  const [pidiendo, setPidiendo] = useState(false);
  /* Se lee al abrir la confirmación, no en cada render: lo que importa es si
   * este equipo entra solo, y eso no cambia mientras la pantalla está abierta. */
  const [autoEntrada, setAutoEntrada] = useState(false);

  const salir = () => navigate(a);

  /** Deja el equipo como recién instalado: ni entra solo, ni recuerda qué
   *  kiosco es. Es la unica salida real cuando la auto-entrada esta puesta. */
  const desconectar = () => {
    borrarKiosco();        // deja de entrar solo al abrir
    borrarKioscoSel();     // olvida qué kiosco es este equipo
    useAuthStore.getState().logout();
    navigate('/login');
  };

  if (pidiendo) {
    return (
      <div role="dialog" aria-modal="true" aria-label="Confirmar salida"
        className="fixed top-3 left-3 z-50 flex flex-col gap-2 rounded-2xl bg-slate-800 border border-slate-600 p-3 shadow-xl max-w-[22rem]">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-slate-100 text-sm px-1">¿Salir del kiosco?</span>
          <button type="button" onClick={salir} autoFocus
            className="min-h-[44px] px-4 rounded-xl bg-emerald-500 text-slate-900 font-semibold
              focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300/50 hover:bg-emerald-400 transition">
            Sí, salir
          </button>
          <button type="button" onClick={() => setPidiendo(false)}
            className="min-h-[44px] px-4 rounded-xl bg-slate-700 text-slate-100
              focus:outline-none focus-visible:ring-4 focus-visible:ring-slate-400/50 hover:bg-slate-600 transition">
            Seguir aquí
          </button>
        </div>

        {/* Sólo si este equipo entra solo: si no, «salir» ya es salir de verdad
            y ofrecer esto sería ruido. */}
        {autoEntrada && (
          <div className="border-t border-slate-600 pt-2 mt-1">
            <p className="text-[11px] text-slate-400 px-1 mb-1.5 leading-snug">
              Este equipo <b className="text-slate-300">entra solo</b> al abrir la aplicación, así que
              cerrarla no basta. Para reconfigurarlo —o cambiar de kiosco— hay que desconectarlo:
            </p>
            <button type="button" onClick={desconectar}
              className="w-full min-h-[44px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white
                font-semibold inline-flex items-center justify-center gap-2 transition
                focus:outline-none focus-visible:ring-4 focus-visible:ring-rose-300/50">
              <PowerOff size={16} aria-hidden="true" /> Salir y desconectar este equipo
            </button>
            <p className="text-[11px] text-slate-500 px-1 mt-1.5 leading-snug">
              Olvida la contraseña guardada y qué kiosco es. Habrá que volver a entrar a mano.
            </p>
          </div>
        )}
      </div>
    );
  }

  return (
    <button type="button"
      onClick={() => { if (confirmar) { setAutoEntrada(hayKiosco()); setPidiendo(true); } else salir(); }}
      aria-label={`${etiqueta} y volver al checador`}
      className="fixed top-3 left-3 z-50 inline-flex items-center gap-2 min-h-[44px] min-w-[44px] px-4
        rounded-2xl bg-slate-800/80 hover:bg-slate-700 text-slate-100 backdrop-blur
        border border-slate-600 shadow-lg transition active:scale-[.97]
        focus:outline-none focus-visible:ring-4 focus-visible:ring-sky-400/60">
      <ArrowLeft size={18} aria-hidden="true" />
      <span className="text-sm font-medium">{etiqueta}</span>
    </button>
  );
}
