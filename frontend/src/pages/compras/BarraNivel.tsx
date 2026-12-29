/**
 * BarraNivel — cuánto hay contra el mínimo y el máximo, de un vistazo.
 *
 * Una barra horizontal: el relleno es la existencia, la raya roja el mínimo y la
 * verde el máximo. Con números solos («3 / mín 5 / máx 20») hay que hacer la
 * cuenta en la cabeza; con la barra se ve que está a la mitad del mínimo.
 *
 * SIN MÍNIMO NO HAY SEMÁFORO: la barra va gris y lo dice, porque un producto sin
 * mínimo nunca aparece en Faltantes y eso es justo lo que hay que corregir.
 */
export type Situacion = 'agotado' | 'bajo' | 'cerca' | 'proyectado' | 'ok';

export const COLOR_SITUACION: Record<Situacion, { barra: string; pastilla: string; texto: string }> = {
  agotado:    { barra: 'bg-rose-500',    pastilla: 'bg-rose-100 text-rose-800',     texto: 'Agotado' },
  bajo:       { barra: 'bg-amber-500',   pastilla: 'bg-amber-100 text-amber-800',   texto: 'Bajo mínimo' },
  cerca:      { barra: 'bg-yellow-400',  pastilla: 'bg-yellow-100 text-yellow-800', texto: 'Llegando al mínimo' },
  proyectado: { barra: 'bg-sky-500',     pastilla: 'bg-sky-100 text-sky-800',       texto: 'Se agotará' },
  ok:         { barra: 'bg-emerald-500', pastilla: 'bg-emerald-100 text-emerald-800', texto: 'Suficiente' },
};

export function situacionLocal(existencia: number, minimo: number, margen = 2): Situacion {
  if (existencia <= 0) return 'agotado';
  if (minimo > 0 && existencia <= minimo) return 'bajo';
  if (minimo > 0 && existencia <= minimo + margen) return 'cerca';
  return 'ok';
}

export function BarraNivel({
  existencia, minimo, maximo, situacion, ancho = 'w-40', unidad = '',
}: {
  existencia: number; minimo: number; maximo: number;
  situacion?: Situacion; ancho?: string; unidad?: string;
}) {
  const e = Math.max(0, Number(existencia) || 0);
  const mn = Math.max(0, Number(minimo) || 0);
  const mx = Math.max(0, Number(maximo) || 0);
  const sit = situacion || situacionLocal(e, mn);
  /* La escala: lo más grande entre el máximo, el doble del mínimo y lo que hay,
   * con un poco de aire para que la existencia arriba del máximo se note. */
  const tope = Math.max(mx, mn * 2, e, 1) * 1.1;
  const pct = (v: number) => `${Math.min(100, (v / tope) * 100)}%`;
  const sinMinimo = mn <= 0;
  const titulo = `Hay ${e}${unidad ? ' ' + unidad : ''} · mínimo ${mn || '—'} · máximo ${mx || '—'}`;

  return (
    <div className={`${ancho} shrink-0`} title={titulo}>
      <div className="relative h-2.5 rounded-full bg-slate-100 overflow-hidden">
        <div
          className={`absolute inset-y-0 left-0 rounded-full ${sinMinimo && sit !== 'agotado' ? 'bg-slate-400' : COLOR_SITUACION[sit].barra}`}
          style={{ width: pct(e) }}
        />
        {mn > 0 && <div className="absolute inset-y-0 w-0.5 bg-rose-600" style={{ left: pct(mn) }} />}
        {mx > 0 && <div className="absolute inset-y-0 w-0.5 bg-emerald-700" style={{ left: pct(mx) }} />}
      </div>
      <div className="flex justify-between text-[10px] text-slate-400 mt-0.5 leading-none">
        <span>{sinMinimo ? 'sin mínimo' : `mín ${mn}`}</span>
        <span>{mx > 0 ? `máx ${mx}` : 'sin máximo'}</span>
      </div>
    </div>
  );
}
