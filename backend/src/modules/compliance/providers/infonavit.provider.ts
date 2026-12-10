import type { IComplianceProvider } from '../provider.interface';
import type { ComplianceRequest, CredContext, ProviderResult } from '../types';
import { textoDePdf } from '../texto-pdf';
import {
  mapearSentidoInfonavit, folioInfonavit, rfcInfonavit, fechaInfonavit,
  observacionesInfonavit, esBloqueoDelPortal,
} from '../infonavit-parse';
import * as satgo from '../../satgo/satgo.service';

/**
 * InfonavitProvider — baja la Constancia de Situación Fiscal del INFONAVIT (la
 * del Art. 32-D en materia de vivienda) entrando al Portal Empresarial por
 * medio de SatGo.
 *
 * QUÉ NECESITA, Y DE DÓNDE SALE CADA COSA
 *   · Registro patronal (NRP) → `extra.registroPatronal` de cumplimiento_config
 *   · Correo del portal        → `usuario`
 *   · Contraseña del portal    → `credencial` (CIFRADA; se descifra en memoria)
 *   · e.firma de la empresa    → la que ya usa la descarga de XML del SAT
 * Nada de esto se inventa: si falta una pieza, se dice CUÁL falta y se para.
 *
 * EL DOCUMENTO ES POR RFC, NO POR REGISTRO PATRONAL. El NRP sirve para ENTRAR
 * al portal; la constancia que sale ampara el RFC y el propio texto dice que el
 * Instituto puede reconocer «registros patronales adicionales vinculados a su
 * registro federal de contribuyentes». Por eso basta un renglón de
 * configuración por empresa aunque tenga varios NRP.
 */
export class InfonavitProvider implements IComplianceProvider {
  readonly organismo = 'INFONAVIT';

  async ejecutar(req: ComplianceRequest, cred: CredContext): Promise<ProviderResult> {
    const nrp    = String(cred.extra?.registroPatronal || '').trim();
    const correo = String(cred.usuario || '').trim();
    const pass   = cred.credencial || '';

    /* Qué falta, dicho por su nombre. «Faltan credenciales» obliga a adivinar. */
    const faltan: string[] = [];
    if (!nrp)    faltan.push('el registro patronal (NRP)');
    if (!correo) faltan.push('el correo del portal del Infonavit');
    if (!pass)   faltan.push('la contraseña del portal del Infonavit');
    if (faltan.length) {
      return {
        estado: 'REQUIRES_USER_ACTION',
        mensaje: `Falta ${faltan.join(', ')}. Captúralo en Configurar.`,
      };
    }

    // La e.firma de la empresa, la misma que usa la descarga de XML.
    let efirma: { cer: Buffer; key: Buffer; password: string } | null = null;
    try {
      const { credencialUsable } = await import('../../sat-descarga/descarga.service');
      efirma = await credencialUsable(req.companyId);
    } catch { /* se trata abajo */ }
    if (!efirma) {
      return {
        estado: 'REQUIRES_USER_ACTION',
        mensaje: 'La constancia del INFONAVIT necesita la e.firma vigente de la empresa. Cárgala en Datos de mi empresa → e.firma.',
      };
    }

    let pdf: Buffer;
    let requestId: string | undefined;
    try {
      const r = await satgo.constanciaInfonavit({
        registroPatronal: nrp,
        correo,
        passwordPortal: pass,
        efirma,
        // Reutiliza la sesión del portal de la última vez: baja de ~60 s a unos
        // pocos. Si ya caducó, SatGo abre una nueva; no hay nada que perder.
        requestId: cred.extra?.requestId || undefined,
      });
      pdf = r.pdf;
      requestId = r.requestId;
    } catch (e: any) {
      const msg = String(e?.message || 'Error consultando el portal del Infonavit').slice(0, 400);
      /* El anti-bot del portal NO es una credencial equivocada. Mandar al
       * usuario a revisar una contraseña que está bien es lo peor que puede
       * hacer esta pantalla. */
      if (esBloqueoDelPortal(msg)) {
        return {
          estado: 'BLOCKED',
          mensaje: 'El portal del INFONAVIT bloqueó la consulta automática (control anti-robot). '
                 + 'Tus credenciales están bien: vuelve a intentar más tarde, o baja la constancia '
                 + 'del portal y súbela con «Registrar».',
        };
      }
      if (/tiempo|timeout|ETIMEDOUT|ECONNABORTED/i.test(msg)) {
        return { estado: 'TIMEOUT', mensaje: 'El portal del INFONAVIT no respondió a tiempo. Vuelve a intentar.' };
      }
      return { estado: 'ERROR', mensaje: msg };
    }

    // Leer el papel. Si no se puede, el PDF igual se guarda: vale por sí mismo.
    let texto = '';
    try { texto = await textoDePdf(pdf); } catch { /* sigue sin texto */ }

    /* ¿La constancia es de ESTA empresa? El portal puede tener varias cuentas y
     * un NRP mal capturado traería el papel de otro patrón. Se avisa, no se
     * descarta: el documento ya existe y el usuario decide. */
    const rfcDoc = rfcInfonavit(texto);
    const rfcEmpresa = String(req.rfc || '').toUpperCase().trim();
    const rfcAjeno = rfcDoc && rfcEmpresa && rfcDoc !== rfcEmpresa;

    /* Guarda el X-RequestId para la próxima: reutilizar la sesión del portal
     * baja la consulta de ~60 s a unos pocos. Si para entonces ya caducó, SatGo
     * abre una nueva sola, así que guardar uno viejo no hace daño. */
    if (requestId) {
      try {
        const { query } = await import('../../../config/database');
        await query(
          `UPDATE cumplimiento_config
              SET extra = COALESCE(extra,'{}'::jsonb) || jsonb_build_object('requestId', $3::text)
            WHERE company_id = $1 AND tipo = $2`,
          [req.companyId, 'INFONAVIT', requestId]);
      } catch { /* es una optimización: si no se guarda, la próxima tarda más y ya */ }
    }

    const sentido = mapearSentidoInfonavit(texto);
    const fecha = fechaInfonavit(texto);
    const obs = observacionesInfonavit(texto);

    return {
      estado: 'SUCCESS',
      // Sin sentido reconocido NO se afirma nada: queda OTRO y el usuario abre el PDF.
      sentido: sentido || 'OTRO',
      fechaOpinion: fecha || new Date().toISOString().slice(0, 10),
      folio: folioInfonavit(texto),
      observaciones: [obs, rfcAjeno ? `OJO: la constancia es del RFC ${rfcDoc}, no de ${rfcEmpresa}.` : '']
        .filter(Boolean).join(' · ') || undefined,
      pdfBase64: `data:application/pdf;base64,${pdf.toString('base64')}`,
      mensaje: rfcAjeno
        ? `Obtenida del portal del INFONAVIT, pero el RFC del documento (${rfcDoc}) no es el de la empresa. Revisa el registro patronal.`
        : 'Obtenida en línea del portal del INFONAVIT.',
    };
  }
}
