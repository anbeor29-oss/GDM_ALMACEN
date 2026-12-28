/**
 * PAC Service
 * Orquesta el timbrado/cancelación usando el provider configurado.
 *
 * ESTADO ACTUAL: Solo el provider MOCK está activo (simulación).
 * Cuando se elija un PAC real, se agrega su provider al registry y se
 * cambia DEFAULT_PROVIDER (o se configura por empresa en BD).
 */

import { query, transaction, transactionQuery } from '../../config/database';
import { obtenerCsdConAviso } from './csd-loader';
import * as fs from 'fs';
import { decryptCsdPassword } from '../../utils/csd-crypto';
import { ValidationError, NotFoundError, ConflictError } from '../../middleware/errorHandler';
import logger from '../../middleware/logger';
import {
  IPACProvider,
  PACCredentials,
  StampResult,
  CancelResult,
  MOTIVOS_CANCELACION,
  MotivoCancelacion,
} from './pac.interface';
import { MockPACProvider } from './providers/mock.provider';
import { SWSapienProvider } from './providers/sw-sapien.provider';
import * as invoicesService from '../invoices/invoices.service';
import * as cfdiService from '../cfdi/cfdi.service';
import { assertPuedeTimbrar } from '../onboarding/onboarding.service';
import { buildCFDIJson } from '../cfdi/build-cfdi-json.service';
import * as billingService from '../billing/billing.service';
import {
  checkInvoiceStock,
  discountInvoiceStock,
  restoreInvoiceStock,
} from '../inventory/inventory.service';

/**
 * REGISTRY de proveedores PAC disponibles.
 * Agregar un PAC real: implementar IPACProvider y registrarlo aquí.
 */
const providers: Record<string, IPACProvider> = {
  MOCK:      new MockPACProvider(),
  SW_SAPIEN: new SWSapienProvider(),
};

/**
 * Provider por defecto — se elige por variable de entorno:
 *   · PAC_PROVIDER=SW_SAPIEN + SW_SAPIEN_TOKEN presentes → usa SW real
 *   · Cualquier otro caso                                 → MOCK (dev/tests)
 *
 * Esto permite tener MOCK en dev y SW_SAPIEN en prod sin recompilar.
 */
const DEFAULT_PROVIDER =
  process.env.PAC_PROVIDER === 'SW_SAPIEN' && process.env.SW_SAPIEN_TOKEN
    ? 'SW_SAPIEN'
    : 'MOCK';

/**
 * Obtener el provider activo para una empresa.
 * En el futuro, esto leerá la configuración de PAC desde la tabla companies.
 */
function getProvider(providerName?: string): IPACProvider {
  const name = providerName || DEFAULT_PROVIDER;
  const provider = providers[name];

  if (!provider) {
    throw new ValidationError(
      `PAC provider '${name}' no está configurado. Disponibles: ${Object.keys(providers).join(', ')}`
    );
  }

  return provider;
}

/**
 * Obtener credenciales del PAC (placeholder).
 * En producción se leerán cifradas desde la tabla companies.
 */
/** Ambiente de timbrado de la empresa: PRODUCCION → 'production', si no 'sandbox'
 *  (por defecto y ante cualquier duda, PRUEBAS: nunca emite real sin activarlo). */
export async function ambienteEmpresa(companyId: string): Promise<'sandbox' | 'production'> {
  try {
    const r = await query<any>(`SELECT timbrado_ambiente FROM companies WHERE id=$1`, [companyId]);
    return r.rows[0]?.timbrado_ambiente === 'PRODUCCION' ? 'production' : 'sandbox';
  } catch { return 'sandbox'; }
}

async function getCredentials(companyId: string): Promise<PACCredentials> {
  const env = await ambienteEmpresa(companyId);
  return {
    provider: DEFAULT_PROVIDER,
    username: 'mock_user',
    password: 'mock_pass',
    is_test_mode: env !== 'production',
    env,
  };
}

/**
 * ¿El rechazo del PAC es porque NO tiene el CSD del emisor en su bóveda?
 * (p. ej. "No fue posible obtener el Certificado para el Rfc: X … no se haya
 * cargado correctamente y/o esté vencido"). Es el único caso que conviene
 * auto-reparar subiendo el CSD; cualquier otro error se devuelve tal cual.
 */
function esErrorCsdEnBoveda(result: StampResult): boolean {
  const txt = (result.errors || []).join(' ').toLowerCase();
  return /obtener el certificado|no se haya cargado|certificado para el rfc/.test(txt);
}

/**
 * Timbra y, si el PAC responde que NO tiene el CSD del emisor en su
 * bóveda, lo SUBE con el que NEXO ya guarda (provider.registrarCsd) y reintenta
 * UNA vez. Así el timbrado deja de depender de que alguien cargue el CSD a mano
 * en el panel del PAC — NEXO ya guarda .cer/.key/contraseña de cada empresa.
 *
 * El camino feliz NO cambia: el registro sólo ocurre ante ese error puntual, y
 * sólo si el provider expone registrarCsd y NEXO tiene el CSD guardado.
 *
 * `emitir` es el timbrado, por JSON o por XML: las dos rutas sellan con la bóveda.
 */
async function conAutoRegistroCsd(
  companyId: string,
  credentials: PACCredentials,
  emitir: () => Promise<StampResult>,
): Promise<StampResult> {
  const provider = getProvider();
  const primero = await emitir();
  if (
    primero.success ||
    typeof provider.registrarCsd !== 'function' ||
    !esErrorCsdEnBoveda(primero)
  ) {
    return primero;
  }
  // El PAC no tiene el CSD: lo tomamos de donde NEXO lo guarda y lo subimos.
  const { csd, motivo } = await obtenerCsdConAviso(companyId, 'auto-registro de CSD en el PAC');
  if (!csd) {
    return {
      ...primero,
      errors: [
        ...primero.errors,
        `No se pudo subir el CSD al PAC automáticamente: ${motivo}. ` +
        `Cárgalo en NEXO (Emisor) para que pueda registrarse solo, o súbelo en el panel del PAC.`,
      ],
    };
  }
  const reg = await provider.registrarCsd(csd, credentials);
  if (!reg.ok) {
    return {
      ...primero,
      errors: [
        ...primero.errors,
        `El PAC no aceptó el CSD al registrarlo (${reg.mensaje || 'sin detalle'}). ` +
        `Verifica que el .cer/.key y la contraseña correspondan al RFC emisor y estén vigentes.`,
      ],
    };
  }
  logger.info(`[CSD] Registrado en la bóveda del PAC para ${companyId}; reintentando timbrado.`);
  return emitir();
}

function stampFromJsonConAutoRegistroCsd(
  companyId: string,
  payload: any,
  credentials: PACCredentials,
): Promise<StampResult> {
  return conAutoRegistroCsd(companyId, credentials, () => getProvider().stampFromJson!(payload, credentials));
}

/**
 * ESPEJO EN LA RECEPTORA — la otra cara de la misma operación.
 *
 * Si el RFC del receptor es otra empresa del ecosistema NEXO (una del despacho,
 * típicamente), el MISMO XML entra a SU bóveda como 'recibidos' y se le genera
 * su póliza: la compra/gasto con su IVA acreditable y su proveedor, o el pago si
 * es complemento. Antes había que esperar a que la descarga del SAT se lo
 * trajera y luego contabilizarlo a mano, con el riesgo de capturar dos veces la
 * misma operación; así la factura entre dos clientes de la casa queda cuadrada
 * de los dos lados en el acto.
 *
 * `companies.rfc` es ÚNICO, así que hay a lo sumo una receptora. Se omiten el
 * público en general (XAXX) y el extranjero (XEXX), y se omite el caso de una
 * empresa que se factura a sí misma.
 *
 * La fecha del periodo sale del atributo `Fecha` del comprobante, no del momento
 * del timbrado: un CFDI se puede timbrar hasta 72 h después y cruzar de mes, y
 * la póliza se busca por `fecha_emision`.
 *
 * TODO best-effort: el timbre ya se consumió; si algo falla aquí sólo se avisa
 * al log, y la descarga del SAT + «Generar pólizas» siguen siendo la red.
 */
async function espejoEnReceptora(
  emisorCompanyId: string, xmlTimbrado: string, uuid: string, tipo: string,
): Promise<void> {
  if (tipo !== 'I' && tipo !== 'P') return;
  try {
    const rfcRec = (/<(?:\w+:)?Receptor\b[^>]*?\bRfc\s*=\s*"([^"]+)"/.exec(xmlTimbrado)?.[1] || '')
      .toUpperCase().trim();
    if (!rfcRec || rfcRec === 'XAXX010101000' || rfcRec === 'XEXX010101000') return;

    const r = await query<{ id: string }>(
      `SELECT id FROM companies
        WHERE UPPER(rfc) = $1 AND is_active = true AND deleted_at IS NULL
        LIMIT 1`, [rfcRec]);
    const receptora = r.rows[0]?.id;
    if (!receptora || receptora === emisorCompanyId) return;

    // Bóveda de la receptora. El candado mira si ya tiene el XML, no sólo si
    // conoce el UUID: la descarga del SAT pudo dejarlo como METADATO (sin XML, y
    // sin conceptos no hay nada que contabilizar). En ese caso se rellena sobre
    // ESA fila —indexarCfdi actualiza cuando `xml IS NULL`—, y para que el
    // ON CONFLICT (company, rfc_propietario, uuid) le pegue se reusa el
    // rfc_propietario con el que quedó registrada, no el del receptor.
    const ya = await query<{ rfc_propietario: string; tiene_xml: boolean }>(
      `SELECT rfc_propietario, (xml IS NOT NULL) AS tiene_xml
         FROM cfdi_recibidos WHERE company_id=$1 AND UPPER(uuid)=$2
        ORDER BY (xml IS NOT NULL) DESC LIMIT 1`,
      [receptora, uuid]);
    const fila = ya.rows[0];
    if (!fila || !fila.tiene_xml) {
      const { indexarCfdi } = await import('../sat-descarga/descarga.service');
      await indexarCfdi(receptora, fila?.rfc_propietario || rfcRec, 'recibidos', xmlTimbrado);
    }

    const fTxt = /<(?:\w+:)?Comprobante\b[^>]*?\bFecha\s*=\s*"(\d{4})-(\d{2})/.exec(xmlTimbrado);
    const anio = fTxt ? Number(fTxt[1]) : new Date().getFullYear();
    const mes = fTxt ? Number(fTxt[2]) : new Date().getMonth() + 1;

    const m = await import('../accounting/polizas.service');
    const res: any = tipo === 'I'
      ? await m.generarComprasDelMes(receptora, anio, mes, undefined, uuid)
      : await m.generarCobrosPagosDelMes(receptora, anio, mes, undefined, uuid, 'pagos');
    logger.info(
      `[post-timbrado] espejo en la receptora ${rfcRec}: ${res?.creadas || 0} póliza(s)` +
      (res?.omitidas?.length ? ` · pendiente: ${res.omitidas[0].motivo}` : ''));
  } catch (e: any) {
    logger.warn(`[post-timbrado] no se generó el espejo en la receptora: ${e.message}`);
  }
}

/**
 * Tras timbrar un comprobante EMITIDO: lo indexa en la bóveda unificada
 * (cfdi_recibidos, direccion='emitidos') y dispara su póliza según el tipo.
 *
 * POR QUÉ
 * Las pólizas de venta/cobro se arman DESDE la bóveda, no desde la tabla
 * invoices; y la vista «Emitidos» también lee de ahí. Antes el emitido sólo
 * aparecía cuando la descarga del SAT lo traía de vuelta horas/días después, así
 * que ni se veía ni se contabilizaba al momento. Aquí se adelanta.
 *
 * TODO best-effort: el timbre YA se consumió, así que NADA de esto debe tumbar el
 * timbrado. La descarga del SAT y «Generar pólizas» son la red de seguridad.
 * El indexado se ESPERA (para que aparezca de inmediato); la póliza va
 * fire-and-forget (idempotente por origen_uuid; omite lo que no cuadra o lo que
 * no tiene cuenta asignada).
 */
async function postTimbradoEmitido(
  companyId: string, result: StampResult, tipo?: string,
): Promise<void> {
  if (!result.success || !result.xml_stamped || !result.uuid) return;
  const uuid = result.uuid.toUpperCase();

  // 1) Bóveda — CANDADO: sólo se indexa si el UUID NO está ya en la bóveda, para
  //    no crear una fila duplicada (p. ej. si la descarga del SAT lo trajo con
  //    otro rfc_propietario). indexarCfdi ya es idempotente por
  //    (company, rfc, uuid); este chequeo cubre además distinto rfc_propietario.
  try {
    const ya = await query(
      `SELECT 1 FROM cfdi_recibidos WHERE company_id=$1 AND UPPER(uuid)=$2 LIMIT 1`,
      [companyId, uuid]);
    if (ya.rowCount) {
      logger.info(`[post-timbrado] UUID ${uuid} ya está en la bóveda; no se re-indexa.`);
    } else {
      const rfcR = await query<{ rfc: string }>(`SELECT rfc FROM companies WHERE id = $1`, [companyId]);
      const rfcEmisor = (rfcR.rows[0]?.rfc || '').toUpperCase().trim();
      if (rfcEmisor) {
        const { indexarCfdi } = await import('../sat-descarga/descarga.service');
        await indexarCfdi(companyId, rfcEmisor, 'emitidos', result.xml_stamped);
      }
    }
  } catch (e: any) {
    logger.warn(`[post-timbrado] no se indexó el XML emitido en la bóveda: ${e.message}`);
  }

  // 2) Póliza SÓLO de ESTE comprobante (soloUuid), no del mes: así el timbrado no
  //    barre ni re-contabiliza otras facturas → no duplica pólizas. El NOT EXISTS
  //    por origen_uuid es el otro candado (no re-contabiliza un UUID ya con póliza).
  //    I → ventas, P → cobros/pagos. E (NC) y T: sólo bóveda (sin generador).
  // 3) ESPEJO EN LA RECEPTORA — si el receptor es otra empresa del ecosistema.
  //    Fire-and-forget, igual que la póliza: nada de esto puede tumbar el timbrado.
  void espejoEnReceptora(companyId, result.xml_stamped, uuid, (tipo || '').toUpperCase());

  const f = new Date(result.fecha_timbrado || Date.now());
  const anio = f.getFullYear(), mes = f.getMonth() + 1;
  const t = (tipo || '').toUpperCase();
  if (t !== 'I' && t !== 'P') return;
  import('../accounting/polizas.service')
    .then((m) =>
      t === 'I'
        ? m.generarVentasDelMes(companyId, anio, mes, undefined, uuid)
        : m.generarCobrosPagosDelMes(companyId, anio, mes, undefined, uuid))
    .then((r: any) => { if (r?.creadas) logger.info(`[post-timbrado] pólizas generadas (${t}): ${r.creadas}`); })
    .catch((e) => logger.warn(`[post-timbrado] generación de póliza (${t}) falló: ${e.message}`));
}

/**
 * Timbra un XML ya armado y SIN SELLAR con el PAC activo. Es el camino de la nómina.
 *
 * El PAC lo sella con el CSD de su bóveda. Hasta el 28/12/2026 se mandaba por
 * stamp(), que pide el XML ya sellado: el mismo tropiezo de pagos y notas de
 * crédito que se cuenta en timbrarJson (ERRORES #218).
 *
 * Devuelve el resultado tal cual: quien llama decide qué hacer si `success` es
 * false. Aquí NO se traga el error — un recibo que no se timbró no debe quedar
 * guardado como timbrado.
 */
export async function timbrarXml(companyId: string, xml: string): Promise<StampResult> {
  await assertPuedeTimbrar(companyId);   // en modo prueba no se timbra real
  const provider = getProvider();
  const credentials = await getCredentials(companyId);
  // El MOCK no tiene bóveda ni sella: simula desde el XML.
  if (typeof provider.stampUnsealed !== 'function') return provider.stamp(xml, credentials);

  /* Mismo candado que las facturas: en PRUEBAS sólo sale el RFC de prueba. Va antes
   * del registro del CSD para no subir allá el certificado de una empresa real. */
  const rfc = (/<cfdi:Emisor\b[^>]*?\sRfc="([^"]*)"/.exec(xml)?.[1] || '').replace(/&amp;/g, '&');
  if (provider.name === 'SW_SAPIEN' && credentials.env !== 'production' && rfc !== 'EKU9003173C9') {
    throw new ValidationError(
      `Esta empresa está en PRUEBAS, y ahí NEXO sólo timbra con el RFC de prueba EKU9003173C9; ` +
      `ésta emite con ${rfc || 'un RFC que no viene en el XML'}. Para timbrar de verdad hay que ` +
      `pasarla a PRODUCCIÓN en Súper Admin.`
    );
  }
  return conAutoRegistroCsd(companyId, credentials, () => provider.stampUnsealed!(xml, credentials));
}

/**
 * Timbra un comprobante a partir del payload JSON — la ruta de EMISIÓN.
 *
 * Esta es la que hay que usar para pagos y notas de crédito, y la razón está en
 * la diferencia entre las rutas de SW:
 *
 *   · /v3/cfdi33/issue/json/v4  (emisión) — recibe el comprobante SIN SELLAR y
 *     SW lo sella con el CSD de su bóveda, luego lo timbra. Es la que usan las
 *     facturas, y por eso funcionan.
 *   · /cfdi33/stamp/v4          (timbrado) — exige un XML YA SELLADO.
 *   · /cfdi33/issue/v4          (emisión) — como la primera, pero desde el XML sin
 *     sellar: es la de la nómina (timbrarXml).
 *
 * Pagos y NC se estaban mandando por la segunda con un XML sin sellar, y SW
 * respondía "Xml CFDI no proporcionado o viene vacío". No era el formato del
 * cuerpo: era la ruta.
 *
 * `xmlFallback` sirve para el provider MOCK, que no implementa stampFromJson:
 * en desarrollo se sigue simulando desde el XML sin cambiar nada más.
 */
export async function timbrarJson(
  companyId: string,
  payload: any,
  xmlFallback: string,
): Promise<StampResult> {
  await assertPuedeTimbrar(companyId);   // en modo prueba no se timbra real
  const provider = getProvider();
  const credentials = await getCredentials(companyId);

  if (typeof provider.stampFromJson === 'function') {
    // Mismo candado que las facturas: el sandbox de SW solo acepta su RFC de
    // prueba, y sin este aviso el rechazo llega como un 401 indescifrable.
    const esSandbox =
      provider.name === 'SW_SAPIEN' &&
      credentials.env !== 'production';
    if (esSandbox && payload?.Emisor?.Rfc !== 'EKU9003173C9') {
      throw new ValidationError(
        `SW Sapien sandbox solo acepta el RFC de prueba EKU9003173C9. ` +
        `Esta empresa emite con ${payload?.Emisor?.Rfc}. ` +
        `Para timbrado real marca esta empresa como PRODUCCIÓN (Súper Admin) y sube su CSD al vault de SW.`
      );
    }
    logger.info(
      `Timbrando comprobante tipo ${payload?.TipoDeComprobante} vía ${provider.name} (JSON)`
    );

    /* EL MOCK NO PUEDE "TIMBRAR" PAGOS NI NOTAS DE CRÉDITO.
     *
     * Una factura simulada es un borrador inofensivo: no se cobra, no mueve
     * saldos, y se vuelve a timbrar cuando el PAC esté bien configurado. Un pago
     * simulado NO: guarda un UUID inventado, marca la factura PAID y baja el
     * saldo a cero. El sistema queda diciendo que le pagaron y que lo declaró
     * ante el SAT, y las dos cosas son falsas — y en un CFDI PPD el complemento
     * es obligación legal del mes siguiente, así que el hueco es fiscal.
     *
     * Es exactamente el daño que hacía el `fakeUUID` que se quitó de
     * payments.service; entrar por el MOCK lo reintroducía por la puerta de
     * atrás. Se corta aquí porque el "MODO SIMULACIÓN" del diálogo se lee como
     * un aviso menor y no como lo que es: que ese comprobante no existe para el
     * SAT.
     *
     * Para pruebas donde sí se quiera simular, hay que pedirlo a propósito con
     * PAC_PERMITIR_SIMULACION_PAGOS=true. No hay caída silenciosa.
     */
    if (
      DEFAULT_PROVIDER === 'MOCK' &&
      process.env.PAC_PERMITIR_SIMULACION_PAGOS !== 'true'
    ) {
      const tipo = payload?.TipoDeComprobante === 'E'
        ? 'una nota de crédito'
        : 'un complemento de pago';
      return {
        success: false,
        errors: [
          `Este servidor está en modo SIMULACIÓN y no puede timbrar ${tipo}. ` +
          `Un pago o una nota de crédito simulados dejarían la factura marcada como ` +
          `pagada y declarada ante el SAT sin que sea cierto, así que no se registra nada. ` +
          `Faltan variables de entorno en el backend que atiende esta dirección: ` +
          `PAC_PROVIDER=SW_SAPIEN, SW_SAPIEN_TOKEN y SW_SAPIEN_ENV=production.`,
        ],
      };
    }

    /* El complemento ya viene armado en la forma que SW espera —
     * Complemento.Any[] con la llave prefijada 'pago20:Pagos' (ver
     * payments.service). Se manda tal cual por la ruta de emisión JSON.
     *
     * Aquí vivía una búsqueda que probaba cinco anidamientos distintos y luego
     * caía a la ruta XML. Cumplió su propósito —descartó los cinco— y se retira:
     * con la forma correcta conocida, reintentar cuatro veces solo enturbiaría
     * el diagnóstico del siguiente error real, porque el mensaje que se reporta
     * al usuario sería el de la primera forma y no el de la verdadera.
     */
    const resultadoJson = await stampFromJsonConAutoRegistroCsd(companyId, payload, credentials);
    // Bóveda + póliza al vuelo (pagos → cobros/pagos; NC → sólo bóveda). Best-effort.
    await postTimbradoEmitido(companyId, resultadoJson, payload?.TipoDeComprobante);
    return resultadoJson;
  }

  const resultadoXml = await provider.stamp(xmlFallback, credentials);
  await postTimbradoEmitido(companyId, resultadoXml, payload?.TipoDeComprobante);
  return resultadoXml;
}

/** Nombre del PAC activo, para que quien llame sepa si fue real o simulado. */
export function proveedorActivo(): string {
  return DEFAULT_PROVIDER;
}

/** Minutos tras los cuales un reclamo de timbrado se considera abandonado. */
const STAMP_CLAIM_TTL_MIN = 2;

/**
 * Reconstruye el StampResult de una factura YA timbrada, leyendo lo que se
 * guardó en su momento. Sirve al reintento idempotente: el cliente recibe
 * exactamente lo que habría recibido si no se hubiera caído la señal.
 *
 * Se lee de `pac_stamps` (el historial) porque ahí viven los sellos y el QR;
 * la factura solo guarda el UUID y el XML.
 */
async function buildResultFromStamped(
  companyId: string,
  invoiceId: string,
  invoice: any
): Promise<StampResult> {
  const r = await query<any>(
    `SELECT uuid, sello_sat, sello_cfd, no_certificado_sat, fecha_timbrado, qr_code
       FROM pac_stamps
      WHERE invoice_id = $1 AND company_id = $2
      ORDER BY created_at DESC
      LIMIT 1`,
    [invoiceId, companyId]
  );
  const s = r.rows[0] || {};
  return {
    success: true,
    uuid: invoice.cfdi_uuid,
    xml_stamped: invoice.xml_content,
    sello_sat: s.sello_sat,
    sello_cfd: s.sello_cfd,
    no_certificado_sat: s.no_certificado_sat,
    fecha_timbrado: s.fecha_timbrado || invoice.pac_timestamp,
    qr_code: s.qr_code,
    errors: [],
    // Bandera para que el cliente sepa que NO se consumió un timbre nuevo.
    already_stamped: true,
  };
}

/**
 * Reclama el timbrado de forma ATÓMICA. Devuelve true si esta petición se
 * queda con la operación; false si otra la tiene en curso.
 *
 * El `WHERE` es el que decide: Postgres resuelve la carrera entre dos
 * peticiones simultáneas (doble toque, o reintento mientras la primera sigue
 * en vuelo — cotidiano con datos móviles). Sin esto, ambas leerían DRAFT,
 * ambas llamarían al PAC y se gastarían DOS timbres en una factura.
 *
 * El reclamo caduca a los STAMP_CLAIM_TTL_MIN minutos: si el proceso muere
 * entre el reclamo y el PAC, la factura no queda bloqueada para siempre.
 */
async function claimStamping(companyId: string, invoiceId: string): Promise<boolean> {
  const r = await query(
    `UPDATE invoices
        SET stamping_started_at = NOW()
      WHERE id = $1
        AND company_id = $2
        AND is_stamped = false
        AND (stamping_started_at IS NULL
             OR stamping_started_at < NOW() - INTERVAL '${STAMP_CLAIM_TTL_MIN} minutes')`,
    [invoiceId, companyId]
  );
  return (r.rowCount || 0) > 0;
}

/** Libera el reclamo para que el usuario pueda reintentar tras un fallo. */
async function releaseStamping(companyId: string, invoiceId: string): Promise<void> {
  await query(
    `UPDATE invoices SET stamping_started_at = NULL WHERE id = $1 AND company_id = $2`,
    [invoiceId, companyId]
  ).catch(() => { /* liberar es best-effort: el TTL lo cubre igual */ });
}

/**
 * TIMBRAR una factura — idempotente.
 * 1. Si ya está timbrada, devuelve su resultado (no es error: es un reintento)
 * 2. Reclama la operación de forma atómica (evita gastar dos timbres)
 * 3. Genera XML CFDI (si no existe)
 * 4. Envía al PAC para timbrado
 * 5. Guarda XML timbrado, UUID, sellos en BD y libera el reclamo
 */
export async function stampInvoice(companyId: string, invoiceId: string): Promise<StampResult> {
  const invoice = await invoicesService.getInvoiceById(companyId, invoiceId);

  if (invoice.status === 'CANCELLED') {
    throw new ValidationError('No se puede timbrar una factura cancelada');
  }

  // ── Reintento idempotente ────────────────────────────────────────────────
  // Antes esto lanzaba "La factura ya está timbrada". Con datos móviles ese
  // error es cotidiano y engañoso: el backend timbró bien, la respuesta se
  // perdió en el camino y el usuario reintentó. La factura EXISTE y está
  // correcta — devolverle un error lo deja sin su PDF ni su XML creyendo que
  // falló.
  //
  // El invoiceId ya es una clave de idempotencia natural (la factura existe
  // como DRAFT antes de timbrarse), así que no hace falta que el cliente
  // invente una: repetir la petición devuelve el mismo resultado. Eso es,
  // literalmente, ser idempotente.
  if (invoice.status === 'STAMPED' || invoice.is_stamped) {
    if (!invoice.cfdi_uuid) {
      // Marcada como timbrada pero sin UUID: estado inconsistente que NO se
      // debe presentar como éxito ni resolver retimbrando a ciegas.
      throw new ValidationError(
        'La factura figura como timbrada pero no tiene UUID. No se retimbra ' +
        'automáticamente para no gastar otro timbre: revisa el historial de ' +
        'timbres o consulta el estado en el PAC.'
      );
    }
    logger.info(`Timbrado idempotente: la factura ${invoiceId} ya estaba timbrada; devolviendo su resultado`);
    return await buildResultFromStamped(companyId, invoiceId, invoice);
  }

  // Validar que la empresa tenga CSD cargado (.cer + .key + contraseña)
  // Aunque estemos en modo MOCK, simulamos la regla: sin CSD no se puede sellar.
  const csd = await query<{ csd_cer_path: string | null; csd_key_path: string | null; csd_password_encrypted: string | null }>(
    `SELECT csd_cer_path, csd_key_path, csd_password_encrypted FROM companies WHERE id = $1`,
    [companyId]
  );
  const c = csd.rows[0];
  if (!c || !c.csd_cer_path || !c.csd_key_path || !c.csd_password_encrypted) {
    throw new ValidationError(
      'Antes de timbrar carga el CSD (Certificado de Sello Digital) del emisor: ' +
      'archivo .cer, archivo .key y la contraseña. Hazlo desde Sidebar → Emisor.'
    );
  }

  // En modo PRUEBA (72 h) no se timbra real — mensaje claro antes del monedero.
  await assertPuedeTimbrar(companyId);

  // Guardrail de facturación: para plan PKG_FLEX bloquea si el prepago está
  // en 0 (Decisión #9 — bloqueo total). Otros planes no bloquean; los
  // extras se cobran al cierre del mes.
  await billingService.assertCanStamp(companyId);

  // Existencias: se revisa ANTES de llamar al PAC, porque un timbre gastado no
  // se recupera. Solo bloquea si la empresa lo pidió expresamente
  // (inventory_block_no_stock); el default es dejar pasar y anotar el faltante,
  // porque hay giros que facturan sobre pedido y no tienen stock al emitir.
  const blockR = await query<{ inventory_block_no_stock: boolean }>(
    `SELECT inventory_block_no_stock FROM companies WHERE id = $1`,
    [companyId],
  );
  if (blockR.rows[0]?.inventory_block_no_stock) {
    const shortages = await transaction((client) =>
      checkInvoiceStock(client, companyId, invoiceId),
    );
    if (shortages.length > 0) {
      const detail = shortages
        .map((s) => `${s.sku} ${s.name}: pedido ${s.requested}, disponible ${s.available}`)
        .join(' · ');
      throw new ValidationError(
        `Existencia insuficiente para timbrar (la empresa bloquea venta sin stock): ${detail}. ` +
        `Recibe mercancía o ajusta el inventario antes de facturar.`,
      );
    }
  }

  // ── Reclamo atómico ──────────────────────────────────────────────────────
  // A partir de aquí llamamos al PAC, que consume un timbre. Solo UNA petición
  // puede pasar: la carrera la resuelve Postgres, no un if.
  if (!(await claimStamping(companyId, invoiceId))) {
    throw new ConflictError(
      'Esta factura ya se está timbrando en este momento. Espera unos segundos ' +
      'y consulta su estado: si la conexión se cortó, el timbre pudo completarse.'
    );
  }

  try {
  // Elegir provider y ruta.
  //   · Si el provider soporta stampFromJson (SW Sapien), preferimos JSON:
  //     no manejamos la .key en el backend — SW la trae del vault + sella + timbra.
  //   · Fallback a la ruta XML clásica (MOCK y providers legacy).
  const provider = getProvider();
  const credentials = await getCredentials(companyId);
  let result: StampResult;

  if (typeof provider.stampFromJson === 'function') {
    const payload = await buildCFDIJson(companyId, invoiceId);

    // SW sandbox SOLO acepta RFC EKU9003173C9 (su CSD de prueba).
    // Si el emisor no coincide, SW rechaza con 401/CFDI40140 sin timbrar.
    const isSwSandbox =
      provider.name === 'SW_SAPIEN' &&
      credentials.env !== 'production';
    if (isSwSandbox && payload.Emisor.Rfc !== 'EKU9003173C9') {
      throw new ValidationError(
        `SW Sapien sandbox solo acepta el RFC de prueba EKU9003173C9. ` +
        `Esta empresa emite con ${payload.Emisor.Rfc}. ` +
        `Para timbrado real marca esta empresa como PRODUCCIÓN (Súper Admin) y sube su CSD al vault de SW.`
      );
    }

    logger.info(
      `Timbrando factura ${invoiceId} vía ${provider.name} (JSON): ` +
      `${payload.Serie || ''}${payload.Folio || ''} → ${payload.Receptor.Rfc}`
    );
    result = await stampFromJsonConAutoRegistroCsd(companyId, payload, credentials);
  } else {
    let xmlContent = invoice.xml_content;
    if (!xmlContent) {
      xmlContent = await cfdiService.generateCFDIXML({ companyId, invoiceId });
    }
    result = await provider.stamp(xmlContent, credentials);
  }

  if (!result.success) {
    logger.error(`Timbrado fallido para factura ${invoiceId}`, { errors: result.errors });
    throw new ValidationError(`Timbrado fallido: ${result.errors.join('; ')}`);
  }

  // Guardar resultado en transacción. El reclamo se limpia AQUÍ, en la misma
  // transacción que marca is_stamped: si se limpiara aparte y esa segunda
  // consulta fallara, la factura quedaría timbrada y reclamada a la vez.
  await transaction(async (client) => {
    await transactionQuery(
      client,
      `UPDATE invoices
       SET xml_content = $1,
           cfdi_uuid = $2,
           is_stamped = true,
           status = 'STAMPED',
           pac_timestamp = $3,
           pac_id = $4,
           stamping_started_at = NULL,
           updated_at = NOW()
       WHERE id = $5 AND company_id = $6`,
      [
        result.xml_stamped,
        result.uuid,
        result.fecha_timbrado,
        provider.name,
        invoiceId,
        companyId,
      ]
    );

    // Registrar timbrado en historial
    await transactionQuery(
      client,
      `INSERT INTO pac_stamps
       (company_id, invoice_id, uuid, provider, sello_sat, sello_cfd,
        no_certificado_sat, fecha_timbrado, qr_code, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())`,
      [
        companyId,
        invoiceId,
        result.uuid,
        provider.name,
        result.sello_sat,
        result.sello_cfd,
        result.no_certificado_sat,
        result.fecha_timbrado,
        result.qr_code,
      ]
    );

    // Registrar consumo en stamp_usage + decrementar prepago si es FLEX.
    // Va DENTRO de la TX para que un fallo aquí revierta el UPDATE de invoices
    // (evita quedar con el CFDI marcado STAMPED pero sin contabilizar el timbre).
    await billingService.recordStampUsed(client, {
      companyId,
      invoiceId,
      stampUuid: result.uuid,
    });

    // La salida de inventario va en la MISMA transacción que el timbrado: si
    // algo falla aquí, se revierte también el UPDATE que marcó STAMPED. Nunca
    // debe quedar un CFDI timbrado sin su movimiento de stock, porque el
    // kardex dejaría de cuadrar y ya no hay forma de saber qué salió.
    //
    // En modo alerta se descuenta lo disponible y el faltante queda anotado:
    // el negocio prefiere un kardex con la anomalía visible que un timbrado
    // detenido.
    const inv = await discountInvoiceStock(client, {
      companyId,
      invoiceId,
      docRef: `${invoice.serie || ''}-${invoice.folio}`,
      userEmail: 'stamp@system',
    });
    if (inv.warnings.length > 0) {
      logger.warn(
        `[inventario] Factura ${invoice.serie}-${invoice.folio} timbrada con faltantes: ` +
        inv.warnings.join(' | '),
      );
    }
  });

  // Alertas de prepago (low/zero) — fire-and-forget FUERA de la TX: el
  // timbrado no debe fallar ni retrasarse por un problema de SMTP. El cron
  // horario actúa como red de seguridad si este trigger no llega a enviar.
  import('../billing/billing-alerts.service')
    .then((m) => m.checkPrepaidAlerts(companyId))
    .catch((e) => logger.warn(`Alerta prepago post-timbrado falló: ${e.message}`));

  // Bóveda + contabilidad automáticas (al vuelo, tras timbrar). Best-effort.
  await postTimbradoEmitido(companyId, result, invoice.cfdi_type);

  logger.info(`Factura ${invoice.serie}-${invoice.folio} timbrada. UUID: ${result.uuid}`);

  return result;
  } catch (e) {
    // El PAC rechazó, la red falló o reventó el guardado: liberamos el reclamo
    // para que el usuario pueda reintentar sin esperar los 2 minutos del TTL.
    //
    // OJO: si el PAC SÍ timbró y lo que falló fue guardar, el timbre ya se
    // consumió y esta liberación permite reintentar y gastar otro. Ese caso
    // (tramo backend→PAC) exige consultar el UUID en el PAC antes de retimbrar
    // — documentado en READMEAPIFAC §8.2(b) y NO resuelto aquí.
    await releaseStamping(companyId, invoiceId);
    throw e;
  }
}

/**
 * CANCELAR una factura timbrada
 */
export async function cancelInvoice(
  companyId: string,
  invoiceId: string,
  motivo: MotivoCancelacion,
  folioSustitucion?: string,
  /**
   * Si viene true, se salta el PAC y solo se marca CANCELLED en la BD.
   * Útil cuando SW rebota con 404 en sandbox (bug de vault) pero el CFDI
   * existe y el usuario necesita destrabar el flujo. En producción esto
   * dejaria el CFDI vivo en el SAT pero cancelado en el ERP — usar solo
   * para pruebas o casos que requieran intervencion manual con el PAC.
   */
  forceLocal: boolean = false
): Promise<CancelResult> {
  const invoice = await invoicesService.getInvoiceById(companyId, invoiceId);

  if (!invoice.is_stamped || !invoice.cfdi_uuid) {
    throw new ValidationError('Solo se pueden cancelar facturas timbradas');
  }
  // Si ya está cancelada localmente pero el CFDI sigue vivo en el PAC
  // (por bypass forceLocal), permitimos re-enviar la cancelación al PAC
  // sin volver a validar dependientes (ya se validaron la primera vez).
  const isResendToPAC =
    invoice.status === 'CANCELLED' && invoice.pac_id === 'SW_SAPIEN' && !forceLocal;
  if (invoice.status === 'CANCELLED' && !isResendToPAC) {
    throw new ValidationError('La factura ya está cancelada');
  }

  // Regla SAT: no se puede cancelar una factura padre si tiene CFDIs
  // dependientes vigentes (NC o complementos de pago). Primero se cancelan
  // los dependientes desde el modal de Historia, luego la factura.
  // (Skip en resend: los dependientes ya se procesaron.)
  if (!isResendToPAC) {
  const depsR = await query<{ ncs: number; pays: number }>(
    `SELECT
       (SELECT COUNT(*)::int FROM credit_notes
         WHERE invoice_id = $1 AND deleted_at IS NULL AND status != 'CANCELLED') AS ncs,
       (SELECT COUNT(*)::int FROM payments
         WHERE invoice_id = $1 AND deleted_at IS NULL AND document_status != 'CANCELLED') AS pays`,
    [invoiceId]
  );
  const { ncs, pays } = depsR.rows[0];
  if (ncs > 0 || pays > 0) {
    const partes: string[] = [];
    if (pays > 0) partes.push(`${pays} complemento(s) de pago`);
    if (ncs > 0)  partes.push(`${ncs} nota(s) de crédito`);
    throw new ValidationError(
      `La factura tiene ${partes.join(' y ')} vigente(s). ` +
      `Cancela primero esos comprobantes desde el ícono de Historia.`
    );
  }
  } // fin if (!isResendToPAC) — bloque de validación de dependientes

  if (!MOTIVOS_CANCELACION[motivo]) {
    throw new ValidationError(
      `Motivo inválido. Válidos: ${Object.keys(MOTIVOS_CANCELACION).join(', ')}`
    );
  }
  // Motivo 01 requiere folio de sustitución
  if (motivo === '01' && !folioSustitucion) {
    throw new ValidationError('El motivo 01 requiere el folio fiscal de sustitución');
  }

  // RFC emisor REAL de la empresa. Antes venía hardcodeado como
  // 'ABC010101ABC' (placeholder) y por eso SW respondia 404: buscaba
  // ese RFC inexistente en su vault.
  const compR = await query<{ rfc: string }>(
    `SELECT rfc FROM companies WHERE id = $1`,
    [companyId]
  );
  const rfcEmisor = compR.rows[0]?.rfc;
  if (!rfcEmisor) {
    throw new ValidationError('La empresa emisora no tiene RFC configurado');
  }

  // Si la factura fue timbrada con MOCK (pac_id='MOCK'), o el usuario
  // fuerza cancelación local (forceLocal=true después de 404 de sandbox),
  // solo marcamos en BD sin llamar al PAC.
  const provider = getProvider();
  const skipPac =
    forceLocal || (invoice.pac_id === 'MOCK' && provider.name !== 'MOCK');
  if (skipPac) {
    // Marcar cancelada y devolver el inventario en una sola transacción: si
    // la devolución falla, la factura no debe quedar cancelada, porque la
    // mercancía seguiría descontada y nadie notaría el hueco.
    await transaction(async (client) => {
      await transactionQuery(
        client,
        `UPDATE invoices SET status = 'CANCELLED', updated_at = NOW()
          WHERE id = $1 AND company_id = $2`,
        [invoiceId, companyId],
      );
      const restored = await restoreInvoiceStock(client, {
        companyId,
        invoiceId,
        docRef: `${invoice.serie || ''}-${invoice.folio}`,
        userEmail: 'cancel@system',
      });
      if (restored > 0) {
        logger.info(`[inventario] Cancelación devolvió ${restored} producto(s) al stock`);
      }
    });
    logger.info(
      `Factura ${invoice.serie}-${invoice.folio} cancelada localmente ` +
      `(${forceLocal ? 'force=true' : 'pac_id=MOCK'}). PAC no invocado.`
    );
    return {
      success: true,
      uuid: invoice.cfdi_uuid,
      status: 'CANCELLED' as const,
      fecha_cancelacion: new Date().toISOString(),
      errors: [],
    };
  }

  const credentials = await getCredentials(companyId);

  /* El CSD lo resuelve csd-loader: base de datos primero, disco como respaldo,
   * y SIEMPRE deja constancia de cuál usó o por qué no encontró ninguno. Antes
   * esto estaba escrito aquí y cambiaba de vía en silencio. */
  const { csd: csdParaCancelar } = await obtenerCsdConAviso(
    companyId, `cancelación de la factura ${invoice.cfdi_uuid}`);

  const result = await provider.cancel(
    invoice.cfdi_uuid, rfcEmisor, motivo, credentials, folioSustitucion, csdParaCancelar ?? undefined);

  if (!result.success) {
    throw new ValidationError(`Cancelación fallida: ${result.errors.join('; ')}`);
  }

  // Solo actualizamos la BD si aún no está cancelada. En modo resend
  // ya está CANCELLED y solo queríamos notificar al PAC.
  if (!isResendToPAC) {
    await transaction(async (client) => {
      await transactionQuery(
        client,
        `UPDATE invoices SET status = 'CANCELLED', updated_at = NOW() WHERE id = $1 AND company_id = $2`,
        [invoiceId, companyId],
      );
      // restoreInvoiceStock trae su propio guard contra doble devolución, así
      // que un reintento de cancelación no infla el inventario.
      const restored = await restoreInvoiceStock(client, {
        companyId,
        invoiceId,
        docRef: `${invoice.serie || ''}-${invoice.folio}`,
        userEmail: 'cancel@system',
      });
      if (restored > 0) {
        logger.info(`[inventario] Cancelación devolvió ${restored} producto(s) al stock`);
      }
    });
  }

  logger.info(
    `Factura ${invoice.serie}-${invoice.folio} cancelada${isResendToPAC ? ' (resend al PAC)' : ''}. ` +
    `Motivo: ${motivo}`
  );

  return result;
}

/**
 * Estado de cuenta del PAC (timbres disponibles)
 */
export async function getAccountStatus(companyId: string) {
  const provider = getProvider();
  const credentials = await getCredentials(companyId);
  return provider.getAccountStatus(credentials);
}

/**
 * El saldo de timbres SIN pasar por una empresa.
 *
 * La cuenta del PAC es UNA sola, de NEXO: el `companyId` de la versión de
 * arriba no elige cuenta, sólo elige AMBIENTE (pruebas o producción). Para el
 * inventario del super admin —¿cuántos timbres le quedan a la plataforma?— no
 * hay empresa a la cual preguntarle, y pasar una cualquiera haría que el
 * resultado dependiera de en qué ambiente esté esa empresa: una sola en
 * PRUEBAS devolvería el saldo de pruebas, que no cuesta dinero, y el aviso de
 * «compra más» nunca llegaría.
 */
export async function getAccountStatusDirecto(env: 'production' | 'sandbox' = 'production') {
  const provider = getProvider();
  return provider.getAccountStatus({
    provider: DEFAULT_PROVIDER,
    username: 'mock_user',
    password: 'mock_pass',
    is_test_mode: env !== 'production',
    env,
  });
}

/**
 * Probar conexión con el PAC
 */
export async function testConnection(companyId: string): Promise<boolean> {
  const provider = getProvider();
  const credentials = await getCredentials(companyId);
  return provider.testConnection(credentials);
}

/**
 * Sube el CSD de la empresa a la bóveda del PAC A PROPÓSITO (no sólo como
 * reintento del timbrado). Sirve para dejarlo listo ANTES de timbrar y para
 * PROBAR en PRUEBAS que el registro funciona. Usa el ambiente de la empresa.
 */
export async function registrarCsdEnPac(
  companyId: string,
): Promise<{ ok: boolean; mensaje: string }> {
  const provider = getProvider();
  if (typeof provider.registrarCsd !== 'function') {
    return { ok: false, mensaje: `El PAC activo (${provider.name}) no permite registrar el CSD por API.` };
  }
  const { csd, motivo } = await obtenerCsdConAviso(companyId, 'registro manual de CSD en el PAC');
  if (!csd) {
    return { ok: false, mensaje: `No hay CSD para registrar: ${motivo}. Cárgalo en Emisor (.cer + .key + contraseña).` };
  }
  const credentials = await getCredentials(companyId);
  const r = await provider.registrarCsd(csd, credentials);
  const ambiente = credentials.env === 'production' ? 'PRODUCCIÓN' : 'PRUEBAS';
  return {
    ok: r.ok,
    mensaje: r.ok
      ? `CSD registrado en la bóveda del PAC (${ambiente}).`
      : `El PAC no aceptó el CSD (${ambiente}): ${r.mensaje || 'sin detalle'}`,
  };
}

/**
 * Listar providers disponibles
 */
export function listProviders(): { active: string; available: string[] } {
  return {
    active: DEFAULT_PROVIDER,
    available: Object.keys(providers),
  };
}

/**
 * Timbra un CFDI ya armado (payload JSON Anexo 20) por una vía distinta a la
 * factura normal — hoy la AUTOFACTURACIÓN (emisor = enajenante, receptor = la
 * empresa adquirente). Usa el ambiente/credenciales de la empresa y la misma
 * guarda de sandbox que `stampInvoice`: en PRUEBAS el SW sólo acepta el RFC de
 * prueba, así que NO se emite un CFDI real por accidente. La empresa decide salir
 * a PRODUCCIÓN (Súper Admin); aquí sólo se timbra con lo que ya está configurado.
 */
export async function stampJsonPayload(companyId: string, payload: any): Promise<StampResult> {
  const provider = getProvider();
  if (typeof provider.stampFromJson !== 'function') {
    return { success: false, errors: ['El PAC configurado no soporta timbrado por JSON.'] } as StampResult;
  }
  const credentials = await getCredentials(companyId);
  const isSwSandbox = provider.name === 'SW_SAPIEN' && credentials.env !== 'production';
  if (isSwSandbox && payload?.Emisor?.Rfc !== 'EKU9003173C9') {
    return {
      success: false,
      errors: [`SW Sapien PRUEBAS sólo acepta el RFC de prueba EKU9003173C9 (emisor ${payload?.Emisor?.Rfc || '—'}). ` +
               `Para timbrar real, marca la empresa como PRODUCCIÓN (Súper Admin) y configura el servicio de adquirentes del PAC.`],
    } as StampResult;
  }
  return stampFromJsonConAutoRegistroCsd(companyId, payload, credentials);
}

export default {
  stampInvoice,
  cancelInvoice,
  getAccountStatus,
  testConnection,
  listProviders,
  stampJsonPayload,
};

/**
 * Cancela CUALQUIER comprobante por su folio fiscal, sin pasar por la tabla de
 * facturas.
 *
 * Existe porque las notas de crédito también se cancelan ante el SAT, y hasta
 * ahora no había forma de hacerlo: cancelCreditNote sólo cambiaba el estado en
 * la base y el CFDI quedaba VIGENTE. Cancelar un egreso es el mismo servicio del
 * PAC y los mismos motivos del Anexo 20 que cancelar un ingreso, así que se
 * comparte el camino en vez de escribir un segundo.
 *
 * Prepara el CSD igual que cancelInvoice: si la empresa lo tiene cargado se
 * envía en la petición —y así no depende de la bóveda del PAC— y si no, se cae a
 * la vía por UUID.
 */
export async function cancelarComprobante(
  companyId: string,
  uuid: string,
  motivo: string,
  folioSustitucion?: string,
) {
  const provider = getProvider();
  const credentials = await getCredentials(companyId);

  const rfcR = await query<{ rfc: string }>(`SELECT rfc FROM companies WHERE id = $1`, [companyId]);
  const rfcEmisor = (rfcR.rows[0]?.rfc || '').toUpperCase().trim();
  if (!rfcEmisor) throw new ValidationError('La empresa no tiene RFC registrado.');

  const { csd } = await obtenerCsdConAviso(companyId, `cancelación de ${uuid}`);

  logger.info(`Cancelando comprobante ${uuid} (motivo ${motivo}) vía ${provider.name}`);
  return provider.cancel(uuid, rfcEmisor, motivo, credentials, folioSustitucion, csd ?? undefined);
}
