/**
 * CUÁNDO SE TIMBRÓ UN RECIBO, en hora de México.
 *
 * `nomina_recibos.timbrado_at` no tiene zona y la escriben DOS:
 *
 *   el cierre de NEXO ........... `NOW()`: el reloj de la base, UTC en Render.
 *   la importación de CONTPAQ ... la FECHA que trae el CFDI, sin hora. Ya es la de
 *                                 México; convertida se iría al día anterior, 18:00.
 *
 * Se distinguen por `origen`. Un recibo importado no se timbra después en NEXO: no
 * trae el XML que el timbrado exige. Fragmento de SQL para `nomina_recibos r`.
 */
import { enMexicoSinZona } from '../../utils/fecha-mx';

export const TIMBRADO_MX =
  `CASE WHEN r.origen = 'CONTPAQ' THEN r.timbrado_at ELSE ${enMexicoSinZona('r.timbrado_at')} END`;
