/**
 * Los endpoints de SatGo que estaban en la colección y no usábamos.
 *
 * Ninguno es grande por sí solo; juntos tapan cuatro huecos reales:
 *
 *   · EFOS (69-B)       — si un proveedor está en la lista negra, sus facturas
 *                         NO son deducibles. Hoy nadie lo comprueba y se
 *                         descubre cuando el SAT lo rechaza.
 *   · Validar opinión   — el PDF de cumplimiento que te manda un cliente puede
 *                         estar retocado; esto lo coteja contra el SAT.
 *   · Solicitar folio   — bajar UN CFDI por UUID, sin rango de fechas. Es la
 *                         forma barata de tapar un hueco suelto en la bóveda.
 *   · Metadata          — el índice de una descarga, sin los XML, para saber
 *                         qué debería haber llegado cuando vino corta.
 *
 * Todos los esquemas de respuesta están LEÍDOS del contrato (ERRORES #142), no
 * deducidos del nombre.
 */
import axios from 'axios';
import * as satgo from './satgo.service';
import { ValidationError } from '../../middleware/errorHandler';

const BASE = (process.env.SATGO_BASE_URL || 'https://api.sat-go.com').replace(/\/+$/, '');

/** El multipart con la e.firma, igual que el resto de llamadas FIEL. */
function efirmaForm(cred: { cer: Buffer; key: Buffer; password: string }): FormData {
  const form = new FormData();
  form.append('Certificado', new Blob([cred.cer]), 'efirma.cer');
  form.append('llavePrivada', new Blob([cred.key]), 'efirma.key');
  form.append('Contrasena', String(cred.password || ''));
  return form;
}

/* ══════════════════════════════════════════════════════════════════════════
 * 1 · EFOS — la lista negra del 69-B
 * ══════════════════════════════════════════════════════════════════════════ */

/** Las cuatro etapas del 69-B, de menos a más grave. Importa cuál es: un
 *  PRESUNTO todavía puede desvirtuar; un DEFINITIVO ya no, y sus facturas no
 *  amparan nada. Tratarlos igual sería injusto con uno y peligroso con el otro. */
export type EstadoEfos = 'definitivo' | 'presunto' | 'desvirtuado' | 'sentencia-favorable' | 'ninguno';

/**
 * Qué significa de verdad el expediente, en vez de devolver veinte campos.
 *
 * El contrato trae cuatro parejas de fechas (presunto / desvirtuado /
 * definitivo / sentencia favorable) y la última que tenga fecha es la que vale.
 * Se evalúan en orden de desenlace, no de gravedad: una sentencia favorable
 * posterior deja sin efecto al definitivo anterior.
 */
export function estadoDeEfos(c: any): EstadoEfos {
  if (!c) return 'ninguno';
  if (c.publicacionDOFSentenciaFavorable || c.numeroOficioGlobalSentenciaFavorableDOF) return 'sentencia-favorable';
  if (c.publicacionDOFDesvirtuados || c.numeroOficioGlobalDesvirtuaronDOF) return 'desvirtuado';
  if (c.publicacionDOFDefinitivos || c.numeroOficioGlobalDefinitivosDOF) return 'definitivo';
  if (c.publicacionDOFPresuntos || c.numeroOficioGlobalPresuncionDOF) return 'presunto';
  /* Aparece en la lista pero sin ninguna fecha reconocible: se dice que sale,
   * no se inventa una etapa. Quien lo lea irá al DOF a mirarlo. */
  return c.rfc ? 'presunto' : 'ninguno';
}

/** ¿Las facturas de este RFC amparan deducción? */
export function deducible(estado: EstadoEfos): boolean {
  return estado === 'ninguno' || estado === 'desvirtuado' || estado === 'sentencia-favorable';
}

/**
 * Consulta un RFC contra la lista del 69-B.
 *
 * NO REQUIERE e.firma ni CIEC: es un padrón público.
 */
export async function consultarEfos(rfc: string) {
  const limpio = String(rfc || '').trim().toUpperCase();
  if (limpio.length < 12 || limpio.length > 13) {
    throw new ValidationError('El RFC no tiene forma de RFC (12 o 13 caracteres).');
  }

  const jwt = await satgo.accessToken();
  const r = await axios.get(`${BASE}/api/v2/Efos/rfc/${encodeURIComponent(limpio)}`, {
    headers: { Authorization: `Bearer ${jwt}`, RFC: limpio },
    timeout: 60_000, validateStatus: () => true,
  });

  /* UN 404 AQUÍ ES UNA BUENA NOTICIA: el RFC no está en la lista. No es un
   * error que haya que enseñar como fallo —sería alarmar por lo contrario de
   * lo que pasa—. */
  if (r.status === 404) {
    return { rfc: limpio, enLista: false, estado: 'ninguno' as EstadoEfos, deducible: true, datos: null, consultado: true };
  }
  if (r.status < 200 || r.status >= 300) {
    /* Y un error DE VERDAD no se traduce a «está limpio». Se dice que no se
     * pudo comprobar, que es distinto de «comprobado y limpio». */
    return {
      rfc: limpio, enLista: null, estado: null, deducible: null, datos: null,
      consultado: false, motivo: `No se pudo consultar la lista del 69-B (HTTP ${r.status}).`,
    };
  }

  const d: any = r.data;
  /* El contrato no declara el envoltorio; puede venir el objeto suelto o
   * dentro de `data`/`contribuyente`. Se miran los tres y no se adivina más. */
  const c = d?.rfc ? d : (d?.data ?? d?.contribuyente ?? null);
  if (!c || !c.rfc) {
    return { rfc: limpio, enLista: false, estado: 'ninguno' as EstadoEfos, deducible: true, datos: null, consultado: true };
  }

  const estado = estadoDeEfos(c);
  return {
    rfc: limpio,
    enLista: true,
    estado,
    deducible: deducible(estado),
    nombre: c.nombreContribuyente || null,
    situacion: c.situacionContribuyente || null,
    datos: c,
    consultado: true,
  };
}

/* ══════════════════════════════════════════════════════════════════════════
 * 2 · VALIDAR UNA OPINIÓN DE CUMPLIMIENTO EN PDF
 * ══════════════════════════════════════════════════════════════════════════ */

/**
 * Coteja el PDF que manda un tercero contra el SAT.
 *
 * Un PDF se retoca en dos minutos y un «Positiva» falso abre la puerta a
 * contratar con quien no debía. El endpoint lee el QR del documento, pregunta
 * al SAT y dice si lo impreso coincide con lo que el SAT responde.
 *
 * `datosCoinciden` es el campo que importa: puede pasar que el QR sea válido
 * —apunta a una opinión real— pero que el TEXTO del PDF diga otra cosa.
 */
export async function validarOpinionPdf(pdf: Buffer, nombre = 'opinion.pdf') {
  if (!pdf?.length) throw new ValidationError('No llegó el PDF de la opinión.');

  const jwt = await satgo.accessToken();
  const form = new FormData();
  form.append('Pdf', new Blob([pdf]), nombre);

  const r = await axios.post(`${BASE}/api/v2/Consultar/oc/validar-pdf`, form, {
    headers: { Authorization: `Bearer ${jwt}` },
    timeout: 90_000, validateStatus: () => true,
    maxBodyLength: Infinity, maxContentLength: Infinity,
  });

  /* LA MISMA FORMA PASE LO QUE PASE. Si en el error faltaran `pdf` y `sat`,
   * quien lo consuma tendría que distinguir dos formas y acabaría escribiendo
   * `r.sat?.sentido`, que en el caso bueno esconde un fallo real. */
  const vacio = { nombre: null, rfc: null, folio: null, fecha: null, sentido: null };
  if (r.status < 200 || r.status >= 300) {
    return {
      ok: false, motivo: `El validador no respondió (HTTP ${r.status}).`,
      pdf: { ...vacio }, sat: { ...vacio, valido: null, mensaje: null }, coincide: null,
    };
  }

  const d: any = r.data || {};
  const sat = d.validacionSat || {};
  return {
    ok: !d.errorMessage,
    motivo: d.errorMessage || null,
    /* LO QUE DICE EL PAPEL */
    pdf: {
      nombre: d.datosDelPdf?.nombre ?? null,
      rfc: d.datosDelPdf?.rfc ?? null,
      folio: d.datosDelPdf?.folio ?? null,
      fecha: d.datosDelPdf?.fecha ?? null,
      sentido: d.datosDelPdf?.sentido ?? null,
    },
    /* LO QUE DICE EL SAT */
    sat: {
      valido: sat.esValido ?? null,
      mensaje: sat.mensaje ?? null,
      folio: sat.folio ?? null,
      rfc: sat.rfc ?? null,
      fecha: sat.fecha ?? null,
      sentido: sat.sentido ?? null,
    },
    /* Y SI SON LA MISMA COSA. `false` aquí es el caso interesante: documento
     * cuyo QR existe pero cuyo texto fue alterado. */
    coincide: d.datosCoinciden ?? null,
  };
}

/* ══════════════════════════════════════════════════════════════════════════
 * 3 · SOLICITAR UN CFDI SUELTO POR UUID
 * ══════════════════════════════════════════════════════════════════════════ */

/**
 * Pide al SAT UN comprobante por su folio fiscal, sin rango de fechas.
 *
 * Para tapar un hueco suelto en la bóveda —falta una factura que sí existe—,
 * la descarga masiva obliga a pedir un rango entero y esperar el paquete. Esto
 * pide sólo ése.
 *
 * Devuelve `idSolicitud`: el flujo sigue igual que la descarga normal
 * (verifica → descarga), que ya está implementado en satgo-transport.
 */
export async function solicitarCfdiPorFolio(
  cred: { rfc: string; cer: Buffer; key: Buffer; password: string }, uuid: string,
) {
  const folio = String(uuid || '').trim();
  if (folio.length < 36) throw new ValidationError('El folio fiscal (UUID) no está completo.');

  const jwt = await satgo.accessToken();
  const r = await axios.post(`${BASE}/api/v2/SatWebService/solicita-folio`, efirmaForm(cred), {
    params: { folio },
    headers: { Authorization: `Bearer ${jwt}`, RFC: cred.rfc },
    timeout: 120_000, validateStatus: () => true,
  });

  if (r.status < 200 || r.status >= 300) {
    return { ok: false, motivo: `El SAT no respondió (HTTP ${r.status}).`, idSolicitud: null };
  }
  const d: any = r.data || {};
  return {
    ok: d.success !== false,
    motivo: d.success === false ? (d.errorMessage || 'El SAT rechazó la solicitud.') : null,
    idSolicitud: d.idSolicitud || null,
    estadoSolicitud: d.estadoSolicitud ?? null,
    /* A veces el paquete viene de una vez, sin pasar por verifica. */
    paqueteBase64: d.paqueteBase64 || null,
  };
}

/* ══════════════════════════════════════════════════════════════════════════
 * 4 · METADATA DE UNA DESCARGA
 * ══════════════════════════════════════════════════════════════════════════ */

/**
 * El índice de una descarga, sin los XML.
 *
 * Sirve para comprobar qué DEBERÍA haber llegado cuando una descarga vino
 * corta, sin volver a pedir los documentos enteros —que es lo que provoca los
 * timeouts en periodos grandes—.
 */
export async function metadataDescarga(
  cred: { rfc: string; cer: Buffer; key: Buffer; password: string },
  folioDescarga: string, requestId?: string,
) {
  if (!folioDescarga) throw new ValidationError('Falta el folio de descarga.');

  const jwt = await satgo.accessToken();
  const r = await axios.post(`${BASE}/api/v2/Consultar/descargametadatafiel`, efirmaForm(cred), {
    params: { folioDescarga, ...(requestId ? { requestId } : {}) },
    headers: { Authorization: `Bearer ${jwt}`, RFC: cred.rfc },
    timeout: 180_000, validateStatus: () => true,
    maxBodyLength: Infinity, maxContentLength: Infinity,
  });

  if (r.status < 200 || r.status >= 300) {
    return { ok: false, motivo: `El SAT no respondió (HTTP ${r.status}).`, file: null, requestId: null };
  }
  const d: any = r.data || {};
  return {
    ok: d.success !== false,
    motivo: d.success === false ? (d.errorMessage || 'El proveedor no dijo por qué.') : null,
    folioId: d.folioId || null,
    /* Un ZIP en base64 con el índice dentro. No se decodifica aquí: quien lo
     * pida decide si lo guarda o lo abre. */
    file: d.file || null,
    requestId: d.requestId || null,
  };
}
