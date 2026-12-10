/**
 * mailer.service.ts — envío de correos con adjuntos (PDF + XML de CFDI).
 *
 * Config vía env:
 *   MAIL_HOST     — SMTP host (ej. smtp.hostinger.com, smtp.gmail.com)
 *   MAIL_PORT     — 465 (SSL) | 587 (STARTTLS) | 2525
 *   MAIL_USER     — usuario SMTP
 *   MAIL_PASS     — contraseña / app-password
 *   MAIL_FROM     — remitente por defecto si la empresa no tiene contact_email
 *
 * Cuando la empresa emisora tiene `contact_email` cargado, ese va como "From:"
 * y "Reply-To:" para que el cliente responda directo a la empresa.
 */

import nodemailer, { Transporter } from 'nodemailer';
import { query } from '../../config/database';
import logger from '../../middleware/logger';
import { ValidationError, NotFoundError } from '../../middleware/errorHandler';
import { revisarDireccion } from './direccion-correo';
import { generateInvoicePDF } from '../cfdi/pdf.service';
import { generateCreditNotePDF } from '../cfdi/pdf-credit-note.service';
import { generatePaymentPDF } from '../cfdi/pdf-payment.service';
import { generarReciboPDF } from '../nomina/pdf-recibo.service';
import { pdfDeUuid as pdfDeNominaRecuperada } from '../nomina/nomina-recuperados.service';

/** Tipos de documento que se pueden adjuntar. */
export type MailAttachmentKind =
  | 'invoice_pdf' | 'invoice_xml'
  | 'credit_note_pdf' | 'credit_note_xml'
  | 'payment_pdf' | 'payment_xml'
  | 'nomina_pdf' | 'nomina_xml'
  /* RECUPERADOS: timbres de nómina que viven en la bóveda (`cfdi_recibidos`) y
   * NO tienen fila en `nomina_recibos`. Aquí el `id` del spec es el UUID fiscal,
   * no un id de tabla. */
  | 'nomina_recuperado_pdf' | 'nomina_recuperado_xml';

export interface MailAttachmentSpec {
  kind: MailAttachmentKind;
  /** UUID de BD del documento (invoiceId / creditNoteId / paymentId).
   *  En los `nomina_recuperado_*` es el UUID FISCAL del CFDI de la bóveda. */
  id: string;
}

/**
 * La DIRECCIÓN que hay dentro de un remitente, o null si no hay ninguna usable.
 *
 * POR QUÉ ESTO EXISTE
 * Un servidor SMTP rechaza el correo entero si el remitente no trae dominio:
 * «501 <f>: sender address must contain a domain». El mensaje llega hasta la
 * pantalla del usuario sin decir de dónde salió esa «f». Aquí se filtra antes:
 * lo que no sea una dirección completa no se usa como remitente, y se cae al
 * siguiente candidato en vez de mandar basura al servidor.
 *
 * Acepta las dos formas que puede traer `mail_from`: «dir@dominio.mx» a secas y
 * «Nombre <dir@dominio.mx>», de la que extrae la dirección — meterla tal cual en
 * el From produciría «"Empresa" <Nombre <dir@dominio.mx>>», que tampoco es válido.
 */
export function direccionDe(v: any): string | null {
  const s = String(v || '').trim();
  if (!s) return null;
  const m = s.match(/<([^>]+)>/);
  const dir = (m ? m[1] : s).trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(dir) ? dir : null;
}

let envTransporter: Transporter | null = null;
const companyTransporterCache = new Map<string, { t: Transporter; user: string; from?: string }>();

/** Descifra la password SMTP guardada con ENCRYPTION_KEY (AES-256-GCM). */
function decryptPass(enc: string): string {
  const crypto = require('crypto') as typeof import('crypto');
  const key = (process.env.ENCRYPTION_KEY || '').slice(0, 32).padEnd(32, '0');
  const buf = Buffer.from(enc, 'base64');
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const data = buf.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(key), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

/** Cifra la password SMTP para guardar en DB. Exportada para el companies controller. */
export function encryptPass(plain: string): string {
  const crypto = require('crypto') as typeof import('crypto');
  const key = (process.env.ENCRYPTION_KEY || '').slice(0, 32).padEnd(32, '0');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(key), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString('base64');
}

/**
 * Devuelve el transportador SMTP a usar para una empresa dada.
 * Preferencia: SMTP configurado en la empresa → SMTP de env como fallback.
 * Cada empresa se cachea en memoria — si cambia la config, invalida cache
 * borrando `companyTransporterCache.delete(companyId)`.
 */
/** Construye el transportador SMTP a partir del buzón propio de UNA empresa, o null
 *  si esa empresa no tiene SMTP configurado (o su contraseña no descifra). */
async function smtpDeEmpresa(companyId: string): Promise<{ t: Transporter; user: string; from?: string } | null> {
  const r = await query<{ mail_host: string; mail_port: number; mail_secure: boolean; mail_user: string; mail_pass_enc: string; mail_from: string }>(
    `SELECT mail_host, mail_port, mail_secure, mail_user, mail_pass_enc, mail_from
       FROM companies WHERE id = $1
        AND mail_host IS NOT NULL AND mail_user IS NOT NULL AND mail_pass_enc IS NOT NULL`,
    [companyId],
  );
  if (!r.rows[0]) return null;
  const row = r.rows[0];
  let pass: string;
  try { pass = decryptPass(row.mail_pass_enc); }
  catch (e: any) { logger.warn(`SMTP empresa ${companyId}: falla descifrado (${e.message}).`); return null; }
  const t = nodemailer.createTransport({
    host: row.mail_host,
    port: row.mail_port || 587,
    secure: row.mail_secure === true || row.mail_port === 465,
    auth: { user: row.mail_user, pass },
    connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000,
  });
  // El From guardado manda, pero sólo si ES una dirección: si alguien dejó algo
  // incompleto en ese campo, vale más el usuario autenticado —que casi siempre
  // es el propio buzón— que tumbar todos los envíos de la empresa.
  const from = direccionDe(row.mail_from) || direccionDe(row.mail_user) || undefined;
  if (!from) logger.warn(`SMTP empresa ${companyId}: ni mail_from ni mail_user son direcciones válidas.`);
  return { t, user: row.mail_user, from };
}

/** La emisora predeterminada del DESPACHO de la empresa (su buzón central, p. ej.
 *  facturas@hcgm.com.mx). null si la empresa no está en un despacho o éste no fijó emisora. */
async function emisoraDelDespacho(companyId: string): Promise<string | null> {
  const r = await query<{ emisora: string | null }>(
    `SELECT d.emisora_predeterminada_id AS emisora
       FROM companies c
       JOIN despachos_contables d ON d.id = c.despacho_id AND d.deleted_at IS NULL
      WHERE c.id = $1`, [companyId]);
  return r.rows[0]?.emisora || null;
}

async function getTransporterForCompany(companyId: string): Promise<{ t: Transporter; user: string; from?: string }> {
  const cached = companyTransporterCache.get(companyId);
  if (cached) return cached;

  // 1) SMTP propio de la empresa.
  let entry = await smtpDeEmpresa(companyId);

  // 2) SMTP del DESPACHO (su emisora predeterminada, p. ej. facturas@hcgm.com.mx): el
  //    canal central con el que el despacho manda a TODOS sus clientes. Lo usa cualquier
  //    empresa del despacho que no tenga buzón propio.
  if (!entry) {
    const emisora = await emisoraDelDespacho(companyId);
    if (emisora && emisora !== companyId) {
      entry = await smtpDeEmpresa(emisora);
      if (entry) logger.info(`SMTP empresa ${companyId}: usa el buzón del despacho (${entry.user}).`);
    }
  }

  if (entry) {
    companyTransporterCache.set(companyId, entry);
    return entry;
  }

  // 3) Fallback a SMTP central del env.
  return getEnvTransporter();
}

function getEnvTransporter(): { t: Transporter; user: string; from?: string } {
  if (envTransporter) return { t: envTransporter, user: process.env.MAIL_USER || '', from: process.env.MAIL_FROM };

  const host = process.env.MAIL_HOST;
  const port = parseInt(process.env.MAIL_PORT || '587', 10);
  const user = process.env.MAIL_USER;
  const pass = process.env.MAIL_PASS;

  if (!host || !user || !pass) {
    throw new ValidationError(
      'Servicio de correo no configurado. Configúralo en Datos de mi empresa → Servidor de correo (SMTP), ' +
      'o solicita al SUPER_ADMIN que configure MAIL_HOST, MAIL_PORT, MAIL_USER y MAIL_PASS en el servidor.'
    );
  }

  envTransporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass },
    connectionTimeout: 15_000,
    greetingTimeout:   15_000,
    socketTimeout:     30_000,
  });
  logger.info(`Mailer central configurado: ${host}:${port} (secure=${port === 465})`);
  return { t: envTransporter, user, from: process.env.MAIL_FROM };
}

/** Invalidar cache cuando se actualiza SMTP de una empresa. */
export function invalidateSMTPCache(companyId: string): void {
  companyTransporterCache.delete(companyId);
}

/** Legacy — usado por caminos que no tienen companyId a la mano. Usa env. */
function getTransporter(): Transporter {
  return getEnvTransporter().t;
}

/**
 * sendTestMail — envío ligero SIN adjuntos ni validaciones estrictas para
 * probar credenciales SMTP de una empresa. Falla con el error real de
 * nodemailer si las credenciales están mal (útil para debugging).
 */
export async function sendTestMail(companyId: string, to: string): Promise<{ desde: string }> {
  const { t, from, user } = await getTransporterForCompany(companyId);
  /* Qué buzón se usó. Es la pregunta que de verdad se hace quien prueba —«¿está
   * tomando mi configuración o la del despacho?»— y antes la prueba contestaba
   * «enviado» sin decirlo. */
  const desde = direccionDe(from) || direccionDe(user) || direccionDe(process.env.MAIL_FROM) || '';
  if (!desde) {
    throw new ValidationError(
      'El remitente configurado no es una dirección válida (le falta el dominio). ' +
      'Captura «Remitente (From)» como facturas@tudominio.mx y vuelve a guardar.'
    );
  }
  // La prueba es un ESPEJO de lo que va a salir de verdad: enseña el párrafo de la
  // casa y el bloque de depósito SÓLO si están encendidos. Si los mostrara siempre,
  // el admin creería que el cliente recibe algo que no recibe.
  const depR = await query<any>(
    `SELECT business_name, deposito_banco, deposito_titular, deposito_clabe, deposito_cuenta,
            deposito_referencia, deposito_notas, mail_texto_adicional,
            COALESCE(mail_incluir_deposito, FALSE) AS mail_incluir_deposito
       FROM companies WHERE id = $1`, [companyId]);
  const emp = depR.rows[0] || {};
  const dep = emp.mail_incluir_deposito === true
    ? bloqueDeposito(emp, { clienteRfc: 'XAXX010101000', folio: 'FAC-000123' })
    : null;
  const adicional = String(emp.mail_texto_adicional || '').trim();
  const base = 'Este correo confirma que la configuración SMTP de tu empresa quedó lista para enviar facturas.';
  const pie = dep
    ? 'Así se verán los datos de depósito en tus facturas.'
    : 'Los datos de depósito están APAGADOS: no se mandan. Se encienden en Emisor de facturas.';
  try {
    await t.sendMail({
      from: desde,
      to,
      subject: 'Prueba SMTP · GDM NEXO',
      text: `${base}${adicional ? `\n\n${adicional}` : ''}${dep ? `\n${dep.text}` : ''}\n\n(${pie})\n\n— GDM NEXO`,
      html: `<p>${base}</p>${adicional ? `<p>${escHtml(adicional).replace(/\n/g, '<br>')}</p>` : ''}` +
            `${dep ? dep.html : ''}<p style="font-size:12px;color:#64748b">${escHtml(pie)}</p><p>— <b>GDM NEXO</b></p>`,
    });
  } catch (e: any) {
    throw new ValidationError(explicarErrorSmtp(e));
  }
  return { desde };
}

/** Traduce los errores crudos de SMTP a una pista accionable (host mal escrito,
 *  puerto, credenciales…), en vez de mostrar «getaddrinfo ENOTFOUND …» a secas. */
export function explicarErrorSmtp(e: any): string {
  const code = String(e?.code || '').toUpperCase();
  const host = e?.hostname || e?.address || '';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return `El servidor SMTP «${host || 'host'}» no existe (DNS no lo resuelve). Revisa el host: para un dominio propio ` +
      `suele ser «mail.tudominio.com» (no «smtp.»). Ej.: para hcgm.com.mx usa «mail.hcgm.com.mx».`;
  }
  if (code === 'ECONNREFUSED') return `El servidor SMTP rechazó la conexión. Revisa el PUERTO (465 con SSL o 587 con STARTTLS) y que no lo bloquee un firewall.`;
  if (code === 'ETIMEDOUT' || code === 'ESOCKET') return `No se pudo conectar al SMTP (tiempo agotado). Revisa host/puerto/SSL; algunos hosts bloquean el puerto 25.`;
  if (code === 'EAUTH' || /invalid login|authentication failed/i.test(String(e?.message))) {
    return `El SMTP rechazó el usuario/contraseña. En Gmail/Outlook/Hotmail usa una «app password», no tu contraseña normal.`;
  }
  if (/sender address must contain a domain|501/i.test(String(e?.message))) {
    return `El servidor rechazó el REMITENTE porque no trae dominio. Captura «Remitente (From)» completo ` +
      `(p. ej. facturas@tudominio.mx) en el Servidor de correo (SMTP) y vuelve a guardar.`;
  }
  if (code === 'EENVELOPE' || /recipient|all recipients were rejected|550/i.test(String(e?.message))) {
    return `La conexión al SMTP funcionó, pero el servidor RECHAZÓ al destinatario. Prueba con un correo REAL (un buzón que exista); si es tu propio dominio, revisa que la cuenta destino esté dada de alta.`;
  }
  return `No se pudo enviar: ${e?.message || 'error de SMTP'}.`;
}

/**
 * Construye la lista de adjuntos (Buffer + filename) para una lista de specs.
 * XML se lee de la BD; PDF se regenera al vuelo con los servicios existentes.
 *
 * Si un adjunto individual falla (ej. XML aún no timbrado, PDF con error),
 * no se aborta el resto — se recolecta el error y el caller decide qué hacer.
 * Antes cualquier falla parcial cancelaba TODO el correo y el usuario recibía
 * cero adjuntos, sin poder distinguir cuál era el problemático.
 */
async function buildAttachments(
  companyId: string,
  specs: MailAttachmentSpec[]
): Promise<{
  ok: Array<{ filename: string; content: Buffer; contentType: string }>;
  errors: Array<{ kind: MailAttachmentKind; id: string; message: string }>;
}> {
  const out: Array<{ filename: string; content: Buffer; contentType: string }> = [];
  const errors: Array<{ kind: MailAttachmentKind; id: string; message: string }> = [];

  for (const spec of specs) {
    try {
    switch (spec.kind) {
      case 'invoice_pdf': {
        const r = await query<{ serie: string; folio: number }>(
          `SELECT serie, folio FROM invoices WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
          [spec.id, companyId]
        );
        if (r.rows.length === 0) throw new NotFoundError(`Factura ${spec.id} no encontrada`);
        const buf = await generateInvoicePDF({ companyId, invoiceId: spec.id });
        const fname = `Factura-${r.rows[0].serie}-${String(r.rows[0].folio).padStart(6, '0')}.pdf`;
        out.push({ filename: fname, content: buf, contentType: 'application/pdf' });
        break;
      }
      case 'invoice_xml': {
        const r = await query<{ serie: string; folio: number; xml_content: string | null }>(
          `SELECT serie, folio, xml_content FROM invoices WHERE id = $1 AND company_id = $2`,
          [spec.id, companyId]
        );
        if (r.rows.length === 0) throw new NotFoundError(`Factura ${spec.id} no encontrada`);
        const row = r.rows[0];
        if (!row.xml_content) throw new ValidationError('La factura aún no tiene XML timbrado.');
        const fname = `Factura-${row.serie}-${String(row.folio).padStart(6, '0')}.xml`;
        out.push({ filename: fname, content: Buffer.from(row.xml_content, 'utf-8'), contentType: 'application/xml' });
        break;
      }
      case 'credit_note_pdf': {
        const r = await query<{ serie: string; folio: number }>(
          `SELECT serie, folio FROM credit_notes WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
          [spec.id, companyId]
        );
        if (r.rows.length === 0) throw new NotFoundError(`NC ${spec.id} no encontrada`);
        const buf = await generateCreditNotePDF(companyId, spec.id);
        const fname = `NC-${r.rows[0].serie}-${String(r.rows[0].folio).padStart(6, '0')}.pdf`;
        out.push({ filename: fname, content: buf, contentType: 'application/pdf' });
        break;
      }
      case 'credit_note_xml': {
        const r = await query<{ serie: string; folio: number; xml_content: string | null }>(
          `SELECT serie, folio, xml_content FROM credit_notes WHERE id = $1 AND company_id = $2`,
          [spec.id, companyId]
        );
        if (r.rows.length === 0) throw new NotFoundError(`NC ${spec.id} no encontrada`);
        const row = r.rows[0];
        if (!row.xml_content) throw new ValidationError('La NC aún no tiene XML timbrado.');
        const fname = `NC-${row.serie}-${String(row.folio).padStart(6, '0')}.xml`;
        out.push({ filename: fname, content: Buffer.from(row.xml_content, 'utf-8'), contentType: 'application/xml' });
        break;
      }
      case 'payment_pdf': {
        const r = await query<{ serie: string; folio: number }>(
          `SELECT serie, folio FROM payments WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
          [spec.id, companyId]
        );
        if (r.rows.length === 0) throw new NotFoundError(`Pago ${spec.id} no encontrado`);
        const buf = await generatePaymentPDF(companyId, spec.id);
        const fname = `Pago-${r.rows[0].serie || 'P'}-${String(r.rows[0].folio).padStart(6, '0')}.pdf`;
        out.push({ filename: fname, content: buf, contentType: 'application/pdf' });
        break;
      }
      case 'nomina_pdf': {
        const r = await query<{ num_empleado: string; nombre: string }>(
          `SELECT num_empleado, nombre FROM nomina_recibos WHERE id = $1 AND company_id = $2`,
          [spec.id, companyId]
        );
        if (r.rows.length === 0) throw new NotFoundError(`Recibo ${spec.id} no encontrado`);
        const rec = await generarReciboPDF(companyId, spec.id);
        out.push({ filename: rec.nombre, content: rec.buffer, contentType: 'application/pdf' });
        break;
      }
      case 'nomina_xml': {
        const r = await query<{ num_empleado: string; nombre: string; xml_timbrado: string | null }>(
          `SELECT num_empleado, nombre, xml_timbrado FROM nomina_recibos WHERE id = $1 AND company_id = $2`,
          [spec.id, companyId]
        );
        if (r.rows.length === 0) throw new NotFoundError(`Recibo ${spec.id} no encontrado`);
        const row = r.rows[0];
        // Sólo el XML TIMBRADO: un pre-timbre no ampara el pago y mandarlo invita
        // a que el trabajador lo guarde creyendo que es su recibo fiscal.
        if (!row.xml_timbrado) throw new ValidationError('El recibo aún no está timbrado.');
        const fname = `Recibo-${row.num_empleado}-${spec.id.slice(0, 8)}.xml`;
        out.push({ filename: fname, content: Buffer.from(row.xml_timbrado, 'utf-8'), contentType: 'application/xml' });
        break;
      }
      /* ── Timbres de nómina RECUPERADOS de la bóveda ──
       * El PDF y el XML salen con el MISMO nombre, el UUID, para que el par
       * quede emparejado en el escritorio de quien lo recibe. */
      case 'nomina_recuperado_pdf': {
        const rec = await pdfDeNominaRecuperada(companyId, spec.id);
        out.push({ filename: rec.nombre, content: rec.buffer, contentType: 'application/pdf' });
        break;
      }
      case 'nomina_recuperado_xml': {
        const r = await query<{ xml: string | null }>(
          `SELECT xml FROM cfdi_recibidos
            WHERE company_id = $1 AND uuid = $2 AND tipo_comprobante = 'N'`,
          [companyId, String(spec.id).toUpperCase()]
        );
        const xml = r.rows[0]?.xml;
        if (!xml) throw new NotFoundError(`No encontré el XML del timbre ${spec.id}.`);
        out.push({
          filename: `${String(spec.id).toUpperCase()}.xml`,
          content: Buffer.from(xml, 'utf-8'),
          contentType: 'application/xml',
        });
        break;
      }
      case 'payment_xml': {
        const r = await query<{ serie: string; folio: number; xml_content: string | null }>(
          `SELECT serie, folio, xml_content FROM payments WHERE id = $1 AND company_id = $2`,
          [spec.id, companyId]
        );
        if (r.rows.length === 0) throw new NotFoundError(`Pago ${spec.id} no encontrado`);
        const row = r.rows[0];
        if (!row.xml_content) throw new ValidationError('El complemento de pago aún no tiene XML.');
        const fname = `Pago-${row.serie || 'P'}-${String(row.folio).padStart(6, '0')}.xml`;
        out.push({ filename: fname, content: Buffer.from(row.xml_content, 'utf-8'), contentType: 'application/xml' });
        break;
      }
    }
    } catch (e) {
      const msg = (e as Error).message || 'Error desconocido al armar el adjunto';
      logger.warn(`Adjunto ${spec.kind}:${spec.id} omitido — ${msg}`);
      errors.push({ kind: spec.kind, id: spec.id, message: msg });
    }
  }

  return { ok: out, errors };
}

/**
 * Envía un correo con adjuntos a un destinatario.
 *
 *   from      · Si la empresa tiene contact_email, se usa como remitente y reply-to.
 *   subject   · Prefijo con el nombre de la empresa (ej. "Factura A-001 · ACME")
 *   attachments · Lista de {kind, id} — el mailer resuelve los binarios contra la BD.
 */
export async function sendInvoiceMail(input: {
  companyId: string;
  to: string;
  cc?: string;
  subject: string;
  message: string;
  attachments: MailAttachmentSpec[];
  actingUserEmail?: string;
  // Para armar la referencia de pago del bloque de depósito (RFC del cliente + folio).
  reference?: { clienteRfc?: string; folio?: string };
  /** Párrafo extra de la casa. Si no viene, se usa el de la empresa (`mail_texto_adicional`). */
  textoAdicional?: string;
  /** Bloque «Datos para tu pago». Si no viene, manda la bandera de la empresa
   *  (`mail_incluir_deposito`), que nace APAGADA: es dato para un cliente nuevo,
   *  no para repetírselo cada mes a uno de años. */
  incluirDeposito?: boolean;
}): Promise<{
  messageId: string;
  recipients: string[];
  attached: number;
  skipped: Array<{ kind: MailAttachmentKind; id: string; message: string }>;
}> {
  if (!input.to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.to.trim())) {
    throw new ValidationError('El correo destino no es válido');
  }
  /* El dominio del destinatario tiene que EXISTIR. Mandar a uno que no existe
   * gasta el envío y le regala un rebote al buzón de la empresa —y los rebotes
   * le cuestan reputación al remitente, que es lo que decide si los DEMÁS
   * correos caen en bandeja o en spam. Sólo detiene cuando el DNS afirma que el
   * dominio no existe; si el DNS no contesta, el correo sale igual. */
  {
    const rev = await revisarDireccion(input.to.trim());
    if (!rev.ok) throw new ValidationError(rev.motivo || 'El correo destino no es válido');
  }
  if (input.attachments.length === 0) {
    throw new ValidationError('Selecciona al menos un archivo para enviar');
  }

  // Datos del emisor para "from", firma y bloque de depósito del correo.
  const compR = await query<any>(
    `SELECT business_name, contact_email, rfc,
            deposito_banco, deposito_titular, deposito_clabe, deposito_cuenta,
            deposito_referencia, deposito_notas,
            mail_texto_adicional, COALESCE(mail_incluir_deposito, FALSE) AS mail_incluir_deposito
       FROM companies WHERE id = $1`,
    [input.companyId]
  );
  if (compR.rows.length === 0) throw new NotFoundError('Empresa emisora no encontrada');
  const company = compR.rows[0];

  const fromAddress = direccionDe(company.contact_email)
    || direccionDe(process.env.MAIL_FROM)
    || direccionDe(process.env.MAIL_USER)
    || '';

  const { ok: attachments, errors: skipped } =
    await buildAttachments(input.companyId, input.attachments);

  if (attachments.length === 0) {
    // Ningún adjunto pudo generarse — abortamos y regresamos el diagnóstico
    // para que el usuario entienda por qué (XML no timbrado, PDF corrupto, etc.).
    const detail = skipped.map((s) => `• ${s.kind}: ${s.message}`).join('\n');
    throw new ValidationError(
      `No se pudo generar ninguno de los adjuntos seleccionados.\n${detail}`
    );
  }

  // Transportador: SMTP propio de la empresa si está configurado, si no env.
  const { t: tx, from: smtpFrom, user: smtpUser } = await getTransporterForCompany(input.companyId);
  /* EL REMITENTE SALE DEL BUZÓN QUE AUTENTICA, no del correo de contacto: es el
   * único que el servidor va a aceptar (SPF/DKIM apuntan a él). El contacto de la
   * empresa queda como Reply-To, que es donde el cliente contesta. */
  const effectiveFrom = direccionDe(smtpFrom) || direccionDe(smtpUser) || fromAddress;
  if (!effectiveFrom) {
    throw new ValidationError(
      'El remitente del correo no es una dirección válida. Revisa «Remitente (From)» y «Usuario / correo» ' +
      'en Datos de mi empresa → Servidor de correo (SMTP): el servidor rechaza cualquier envío cuyo ' +
      'remitente no traiga dominio (p. ej. «facturas@tudominio.mx»).'
    );
  }
  // El bloque de depósito ya NO sale solo: se enciende por empresa (o por envío).
  // Antes acompañaba a toda factura por cobrar y era ruido para el cliente de años.
  const quiereDep = input.incluirDeposito !== undefined
    ? input.incluirDeposito === true
    : company.mail_incluir_deposito === true;
  // La REFERENCIA del depósito (RFC del cliente · folio) sólo la mandaban los
  // caminos automáticos. En un envío hecho a mano se deduce de la factura que
  // se está adjuntando: sin ella el cliente deposita «sin concepto» y conciliar
  // ese abono después cuesta más que calcularlo aquí.
  let referencia = input.reference;
  if (quiereDep && !referencia) {
    const fact = input.attachments.find((a) => a.kind === 'invoice_pdf' || a.kind === 'invoice_xml');
    if (fact) {
      const fr = await query<{ rfc: string; serie: string; folio: number }>(
        `SELECT cu.rfc, i.serie, i.folio
           FROM invoices i LEFT JOIN customers cu ON cu.id = i.customer_id
          WHERE i.id = $1 AND i.company_id = $2`, [fact.id, input.companyId]).catch(() => null as any);
      const f = fr?.rows?.[0];
      if (f) referencia = { clienteRfc: f.rfc, folio: `${f.serie || ''}-${String(f.folio).padStart(6, '0')}` };
    }
  }
  const dep = quiereDep ? bloqueDeposito(company, referencia) : null;
  // Párrafo de la casa: el del envío manda sobre el guardado de la empresa.
  const adicional = (input.textoAdicional ?? company.mail_texto_adicional ?? '').trim();
  const info = await tx.sendMail({
    from: `"${company.business_name}" <${effectiveFrom}>`,
    replyTo: fromAddress || effectiveFrom,
    to: input.to.trim(),
    cc: input.cc?.trim() || undefined,
    subject: input.subject,
    text: buildPlainText(input.message, company.business_name, dep?.text, adicional),
    html: buildHtml(input.message, company.business_name, dep?.html, adicional),
    attachments,
  });

  logger.info(
    `Correo enviado: to=${input.to} adjuntos=${attachments.length}/${input.attachments.length} ` +
    `messageId=${info.messageId} por ${input.actingUserEmail || 'sistema'}`
  );
  if (skipped.length > 0) {
    logger.warn(`Adjuntos omitidos (${skipped.length}): ${skipped.map((s) => s.kind).join(', ')}`);
  }

  return {
    messageId: info.messageId,
    recipients: [input.to, ...(input.cc ? [input.cc] : [])],
    attached: attachments.length,
    skipped,
  };
}

const escHtml = (s: any) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function buildPlainText(userMsg: string, companyName: string, extra?: string, adicional?: string): string {
  const clean = userMsg.trim() || 'Adjuntamos los documentos fiscales solicitados.';
  const add = (adicional || '').trim();
  return `${clean}${add ? `\n\n${add}` : ''}${extra ? `\n${extra}` : ''}` +
    `\n\n---\n${companyName}\nSistema de facturación CFDI 4.0`;
}

function buildHtml(userMsg: string, companyName: string, extraHtml?: string, adicional?: string): string {
  const clean = (userMsg.trim() || 'Adjuntamos los documentos fiscales solicitados.')
    .replace(/</g, '&lt;')
    .replace(/\n/g, '<br>');
  const add = (adicional || '').trim();
  const addHtml = add ? `<p>${escHtml(add).replace(/\n/g, '<br>')}</p>` : '';
  return `
    <div style="font-family:Helvetica,Arial,sans-serif;font-size:14px;color:#0f172a">
      <p>${clean}</p>
      ${addHtml}
      ${extraHtml || ''}
      <hr style="border:0;border-top:1px solid #e2e8f0;margin:20px 0">
      <p style="color:#64748b;font-size:12px">
        <b>${companyName}</b><br>
        Sistema de facturación CFDI 4.0
      </p>
    </div>`;
}

/** Bloque «datos para tu pago» (transferencia/depósito) de la empresa emisora.
 *  `ref` arma la referencia con el RFC del cliente y el folio de la factura que
 *  está pagando; si no viene, usa la referencia sugerida configurada. */
export function bloqueDeposito(
  dep: any,
  ref?: { clienteRfc?: string; folio?: string }
): { html: string; text: string } | null {
  const tiene = dep && (dep.deposito_banco || dep.deposito_clabe || dep.deposito_cuenta || dep.deposito_titular);
  if (!tiene) return null;
  const refTxt = (ref?.clienteRfc || ref?.folio)
    ? [ref?.clienteRfc, ref?.folio].filter(Boolean).join(' · ')
    : (dep.deposito_referencia || '');
  const filas: Array<[string, string]> = [];
  if (dep.deposito_banco) filas.push(['Banco', dep.deposito_banco]);
  if (dep.deposito_titular) filas.push(['Titular', dep.deposito_titular]);
  if (dep.deposito_clabe) filas.push(['CLABE', dep.deposito_clabe]);
  if (dep.deposito_cuenta) filas.push(['Cuenta', dep.deposito_cuenta]);
  if (refTxt) filas.push(['Referencia', refTxt]);
  const text = ['', 'Datos para tu pago (transferencia o depósito):',
    ...filas.map(([k, v]) => `  ${k}: ${v}`),
    ...(dep.deposito_notas ? ['', String(dep.deposito_notas)] : [])].join('\n');
  const html = `
      <div style="margin-top:16px;border:1px solid #e2e8f0;border-radius:8px;padding:12px 14px;background:#f8fafc">
        <p style="margin:0 0 8px;font-weight:700;color:#0f172a">Datos para tu pago (transferencia o depósito)</p>
        <table style="font-size:13px;color:#0f172a;border-collapse:collapse">
          ${filas.map(([k, v]) => `<tr><td style="padding:2px 12px 2px 0;color:#64748b">${escHtml(k)}</td><td style="padding:2px 0;font-weight:600">${escHtml(v)}</td></tr>`).join('')}
        </table>
        ${dep.deposito_notas ? `<p style="margin:8px 0 0;font-size:12px;color:#475569">${escHtml(dep.deposito_notas)}</p>` : ''}
      </div>`;
  return { html, text };
}

/**
 * Correo simple sin adjuntos — para notificaciones automáticas del sistema
 * (alertas de prepago, recordatorios de pago). Usa el mismo transporter y
 * los mismos templates HTML/texto que sendInvoiceMail.
 *
 * `companyId` es la empresa REMITENTE (la plataforma): su contact_email se
 * usa como From/Reply-To si existe; si no, cae a MAIL_FROM.
 */
export async function sendPlainMail(input: {
  companyId?: string;
  to: string;
  subject: string;
  message: string;
}): Promise<{ messageId: string }> {
  if (!input.to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.to.trim())) {
    throw new ValidationError('El correo destino no es válido');
  }

  let fromName = 'Sistema de Facturación';
  let fromAddress = direccionDe(process.env.MAIL_FROM) || direccionDe(process.env.MAIL_USER) || '';
  let replyTo: string | undefined;
  let tx: Transporter = getTransporter();

  if (input.companyId) {
    const r = await query<{ business_name: string; contact_email: string | null }>(
      `SELECT business_name, contact_email FROM companies WHERE id = $1`,
      [input.companyId]
    );
    if (r.rows[0]) {
      fromName = r.rows[0].business_name || fromName;
      if (r.rows[0].contact_email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.rows[0].contact_email)) {
        replyTo = r.rows[0].contact_email;   // las RESPUESTAS van a la empresa
      }
    }
    // Sale por el buzón de la empresa; si no tiene, por el del DESPACHO
    // (facturas@hcgm.com.mx). El From usa ESE buzón autenticado (SPF/deliverabilidad).
    const tp = await getTransporterForCompany(input.companyId);
    tx = tp.t;
    fromAddress = direccionDe(tp.from) || direccionDe(tp.user) || fromAddress;
  }
  if (!fromAddress) {
    throw new ValidationError(
      'El remitente del correo no es una dirección válida (falta el dominio). Revísalo en el ' +
      'Servidor de correo (SMTP) de la empresa.'
    );
  }

  const info = await tx.sendMail({
    from: `"${fromName}" <${fromAddress}>`,
    replyTo: replyTo || fromAddress,
    to: input.to.trim(),
    subject: input.subject,
    text: buildPlainText(input.message, fromName),
    html: buildHtml(input.message, fromName),
  });

  logger.info(`Correo automático enviado: to=${input.to} subject="${input.subject}"`);
  return { messageId: info.messageId };
}

/**
 * Test rápido: envía un correo con el asunto "Prueba SMTP".
 * Útil para validar la configuración desde el SUPER_ADMIN.
 */
export async function testMailConfig(to: string): Promise<{ messageId: string }> {
  const tx = getTransporter();
  const from = process.env.MAIL_FROM || process.env.MAIL_USER!;
  const info = await tx.sendMail({
    from: `"Sistema de Facturación" <${from}>`,
    to,
    subject: 'Prueba de configuración SMTP',
    text: 'Si estás leyendo esto, la configuración SMTP funciona correctamente.',
  });
  return { messageId: info.messageId };
}
