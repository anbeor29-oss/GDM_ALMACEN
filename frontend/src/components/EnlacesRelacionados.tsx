/**
 * La barra «Relacionado» de una pantalla: a dónde más ir sin pasar por el menú.
 *
 * Producción usa cosas que viven en otros lados —el material es de Almacén, lo
 * que falta se pide en Compras, la máquina está en Activo fijo— y al revés: un
 * movimiento del Kardex puede venir de una orden. Esto une los dos extremos.
 *
 * Sólo enseña lo que el usuario puede abrir; si no puede abrir nada, no sale.
 */
import { Link } from 'react-router-dom';
import { useVeModulo } from '@/hooks/useVeModulo';
import { PANTALLAS, type ClavePantalla } from '@/utils/pantallasProduccion';

export function EnlacesRelacionados({ a, className = '' }: {
  a: ClavePantalla[]; className?: string;
}) {
  const ve = useVeModulo();
  const visibles = a.filter((k) => ve(PANTALLAS[k].modulo));
  if (visibles.length === 0) return null;

  return (
    <nav aria-label="Pantallas relacionadas"
      className={`flex flex-wrap items-center gap-1.5 text-xs print:hidden ${className}`}>
      <span className="text-slate-500">Relacionado:</span>
      {visibles.map((k) => (
        <Link key={k} to={PANTALLAS[k].to} title={PANTALLAS[k].para}
          className="px-2.5 py-0.5 rounded-full border border-slate-300 bg-white text-slate-700
                     hover:border-sky-400 hover:bg-sky-50 hover:text-sky-700">
          {PANTALLAS[k].rotulo}
        </Link>
      ))}
    </nav>
  );
}

export default EnlacesRelacionados;
