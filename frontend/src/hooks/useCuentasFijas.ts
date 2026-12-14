/**
 * LAS CUENTAS FIJAS de Contabilidad → Asignación de cuentas → Cobros y pagos.
 *
 * Son las cuentas que hacen un PAPEL fijo en una póliza de cobro o de pago: el
 * banco, el IVA trasladado (cobrado y no cobrado) y el IVA acreditable (pagado
 * y por pagar). Se identifican por su agrupador del SAT —«118.01», «208.01»…—
 * aunque la cuenta del contribuyente se llame de otra forma.
 *
 * ── POR QUÉ ESTO VIVE EN UN SITIO Y NO EN CADA PANTALLA ───────────────────
 * Resolverlas tiene DOS pasos, y el segundo se olvida con facilidad:
 *
 *   1. la asignación MANUAL que el usuario hizo en esa pantalla, y
 *   2. si no la hay, la cuenta del catálogo que lleva ese `codigo_agrupador`.
 *
 * El motor del backend (`cuentaPorAgrupador`) hace exactamente eso. Una pantalla
 * que sólo mirara el paso 1 diría «no hay cuenta» en todos los catálogos que SÍ
 * usan la numeración del SAT —que son la mayoría— y obligaría a teclear a mano
 * una cuenta que el sistema ya conoce. Por eso la regla está aquí una vez.
 */
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '@/services/api';

/** Los papeles que esta pantalla sabe resolver. Mismos códigos que el motor. */
export const AGRUPADOR = {
  banco:          '102.01',
  ivaCobrado:     '208.01',
  ivaNoCobrado:   '209.01',
  ivaPagado:      '118.01',
  ivaPorPagar:    '119.01',
} as const;

export interface CuentaFija {
  id: string;
  codigo: string;
  nombre: string;
  /** true si alguien la eligió a mano; false si salió del agrupador del SAT. */
  asignada: boolean;
}

/**
 * `cuentas` es el catálogo ya cargado por la pantalla (el de `getCuentasContables`).
 * Se pasa en vez de volver a pedirlo: las pantallas que usan esto ya lo tienen, y
 * una segunda petición del catálogo entero sólo para leer un agrupador sobra.
 */
export function useCuentasFijas(cuentas: any[]) {
  const q = useQuery({
    queryKey: ['cuentas-fijas'],
    queryFn: () => api.getCuentasFijas(),
    staleTime: 5 * 60 * 1000,
  });

  const manuales: Record<string, any> = q.data?.data || {};

  /* El primer código de cada agrupador. Si dos cuentas comparten agrupador, gana
   * la de código menor —el catálogo viene ordenado—, que es el mismo criterio
   * que usa el backend. */
  const porAgrupador = useMemo(() => {
    const m = new Map<string, any>();
    for (const c of cuentas || []) {
      if (c?.codigo_agrupador && !m.has(c.codigo_agrupador)) m.set(c.codigo_agrupador, c);
    }
    return m;
  }, [cuentas]);

  const resolver = useMemo(() => (agrupador: string): CuentaFija | null => {
    const man = manuales[agrupador];
    if (man?.account_id) {
      return { id: man.account_id, codigo: man.codigo, nombre: man.nombre, asignada: true };
    }
    const c = porAgrupador.get(agrupador);
    if (c) return { id: c.id, codigo: c.codigo, nombre: c.nombre, asignada: false };
    return null;
  }, [manuales, porAgrupador]);

  return { resolver, cargando: q.isLoading };
}
