/**
 * «Aquí sólo puedes consultar», dicho antes de que se descubra a clics.
 *
 * Sin esto, quien no trae la capacidad captura todo y el servidor se lo rechaza
 * al final; o no encuentra el botón y concluye que el sistema está roto. Lo que
 * de verdad cierra la puerta es el servidor: esto sólo lo explica.
 */
import { Lock } from 'lucide-react';
import { useCapacidades } from '@/utils/capacidades';

/** Como las llama la pantalla de Usuarios, para que se puedan encontrar ahí. */
const NOMBRE = {
  'producto:manage': 'Dar de alta y editar productos, y subirles fotos',
  'inventory:adjust': 'Autorizar ajustes de inventario',
  'produccion:catalogos': 'Producción: centros de costo, recursos, energía y equivalencias',
  'produccion:recetas': 'Producción: capturar recetas',
  'produccion:autorizar': 'Producción: autorizar recetas y órdenes',
  'produccion:ordenes': 'Producción: crear, liberar y cancelar órdenes',
  'produccion:consumir': 'Producción: sacar y devolver el material de las órdenes',
  'produccion:mano_obra': 'Producción: repartir las horas del checador',
  'produccion:cerrar': 'Producción: entregar lo producido, terminar y cerrar órdenes',
  'produccion:costos': 'Producción: ver costos, tarifas e importes',
} as const;

export function SoloConsulta({ cap, para, className = '' }: {
  cap: keyof typeof NOMBRE; para: string; className?: string;
}) {
  const { puede, cargando } = useCapacidades();
  if (cargando || puede(cap)) return null;

  return (
    <p className={`flex items-start gap-2 text-sm bg-slate-50 border border-slate-200 rounded-lg
                   px-3 py-2 text-slate-700 ${className}`}>
      <Lock className="w-4 h-4 mt-0.5 shrink-0 text-slate-500" />
      <span>
        Tu usuario puede ver esto, pero no {para}. Para hacerlo, pide a tu administrador
        la capacidad <strong>«{NOMBRE[cap]}»</strong> en Usuarios → Permisos.
      </span>
    </p>
  );
}

export default SoloConsulta;
