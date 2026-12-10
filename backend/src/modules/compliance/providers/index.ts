import type { IComplianceProvider } from '../provider.interface';
import type { OrganismoTipo } from '../types';
import { PendienteProvider } from './pendiente.provider';
import { MockProvider } from './mock.provider';
import { SatProvider } from './sat.provider';
import { SatGoProvider } from './satgo.provider';
import { InfonavitProvider } from './infonavit.provider';

/** Qué falta para conectar el adaptador real de cada organismo pendiente. */
const NOTAS: Record<OrganismoTipo, string> = {
  SAT: 'Fase 2: Opinión 32-D por RFC (consulta pública opt-in) y CSF con e.firma.',
  CSF: 'Fase 2: Constancia de Situación Fiscal (e.firma o lectura de la CIF).',
  IMSS: 'Fase 3: Opinión del IMSS por Buzón/e.firma (reusa la herramienta local).',
  INFONAVIT: 'Falta capturar el registro patronal, el correo y la contrasena del Portal Empresarial en Configurar.',
};

/**
 * getProvider — devuelve el adaptador del organismo.
 *  - COMPLIANCE_MOCK=true → MockProvider (probar el flujo, sin portales).
 *  - SAT / CSF / IMSS → SatGoProvider si SatGo está configurado (API key).
 *      · SAT/CSF de respaldo → SatProvider HTTP genérico si no hay SatGo.
 *      · IMSS por SatGo va por RFC (recurso imssoc, sin CIEC).
 *  - INFONAVIT → InfonavitProvider si SatGo esta configurado Y la empresa ya
 *      capturo sus credenciales del Portal Empresarial (NRP + correo +
 *      contrasena). Si falta algo, PendienteProvider: el asistente manual.
 */
export async function getProvider(tipo: OrganismoTipo): Promise<IComplianceProvider> {
  if (process.env.COMPLIANCE_MOCK === 'true') return new MockProvider(tipo);

  // ¿Hay SatGo configurado? (una sola verificación reutilizable)
  let satgoListo = false;
  try {
    const { getConfig } = await import('../../satgo/satgo.service');
    satgoListo = (await getConfig()).tieneKey === true;
  } catch { /* sin SatGo */ }

  /* INFONAVIT: entra al Portal Empresarial por SatGo. Necesita, ademas de
   * SatGo, que la empresa haya capturado NRP + correo + contrasena del portal;
   * sin eso el adaptador no tendria con que entrar y vale mas el asistente. */
  if (tipo === 'INFONAVIT' && satgoListo) return new InfonavitProvider();

  if (tipo === 'SAT' || tipo === 'CSF' || tipo === 'IMSS') {
    if (satgoListo) return new SatGoProvider(tipo);
    if (tipo === 'SAT' || tipo === 'CSF') return new SatProvider(tipo);
    // IMSS sin SatGo → pendiente (asistente manual en la UI).
  }
  return new PendienteProvider(tipo, NOTAS[tipo]);
}
