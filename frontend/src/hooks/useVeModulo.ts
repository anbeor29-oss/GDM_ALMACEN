/**
 * ¿Este usuario puede ABRIR una pantalla de tal módulo?
 *
 * Las dos condiciones de `ModuleRoute`: que su grupo se lo permita y que la
 * empresa lo tenga contratado. Sirve para no ofrecer un enlace que va a rebotar.
 *
 * La lista de empresas sale de la caché que ya llenó el menú lateral (misma
 * llave), así que no agrega una petición.
 */
import { useQuery } from '@tanstack/react-query';
import api from '@/services/api';
import { useAuthStore } from '@/store/auth';
import { usuarioVe, type ModuleKey } from '@/utils/permissions';

export function useVeModulo(): (m: ModuleKey) => boolean {
  const { user } = useAuthStore();
  const empresasQ = useQuery({
    queryKey: ['mis-empresas-header'],
    queryFn: () => api.misEmpresas(),
    enabled: !!user?.companyId && user?.role !== 'SUPER_ADMIN',
    staleTime: 5 * 60 * 1000,
  });
  const activa = (empresasQ.data?.data as any[] | undefined)?.find((e) => e.id === user?.companyId);
  const contratados: string[] | null =
    activa?.modulos_habilitados?.length ? activa.modulos_habilitados : null;

  return (m) => usuarioVe(user, m) && (!contratados || contratados.includes(m));
}

export default useVeModulo;
