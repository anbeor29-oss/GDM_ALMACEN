/**
 * CFDI de nómina RECUPERADOS — los timbrados de periodos ANTERIORES que se
 * rescataron del respaldo a la bóveda (`cfdi_recibidos`, tipo 'N'). No son
 * recibos de NEXO (esos viven en `nomina_recibos`): son el histórico timbrado,
 * para consultarlos, descargar su XML (y con él dar de alta un trabajador por el
 * menú de alta) y —de un clic— pasar al trabajador a ACTIVO si ya existe.
 */
import { query } from '../../config/database';
import { ValidationError, NotFoundError } from '../../middleware/errorHandler';
import * as empleados from './empleados.service';
import { detect } from '../xml-super-import/xml-super-import.service';
import { construirReciboPDF } from './pdf-recibo.service';

/** Años con CFDI de nómina recuperados (para el filtro por ejercicio). */
export async function aniosDisponibles(companyId: string): Promise<number[]> {
  const r = await query<any>(
    `SELECT DISTINCT EXTRACT(YEAR FROM fecha_emision)::int AS anio
       FROM cfdi_recibidos
      WHERE company_id = $1 AND tipo_comprobante = 'N' AND fecha_emision IS NOT NULL
      ORDER BY anio DESC`,
    [companyId]);
  return r.rows.map((x: any) => x.anio);
}

export interface FiltrosRecuperados {
  anio?: number;
  /** Rango de FECHA DE EMISIÓN, inclusivo, en AAAA-MM-DD. */
  desde?: string;
  hasta?: string;
  /** Nombre o RFC del trabajador. */
  nombre?: string;
  /** Folio fiscal: completo o los primeros caracteres. */
  uuid?: string;
}

/** Lista los CFDI de nómina del vault con el estado del trabajador (existe/activo).
 *
 *  FILTRAR EN LA BASE, NO EN LA PANTALLA. Un patrón con años de histórico tiene
 *  miles de estos; mandarlos todos al navegador para que filtre allá es lo que
 *  hace que la pantalla tarde. El año se mantiene por compatibilidad, pero el
 *  rango de fechas es más fino y gana cuando los dos vienen. */
export async function listar(companyId: string, f: FiltrosRecuperados = {}) {
  const params: any[] = [companyId];
  let filtroAnio = '';
  if (f.anio) { params.push(f.anio); filtroAnio = ` AND EXTRACT(YEAR FROM c.fecha_emision) = $${params.length}`; }
  if (f.desde) { params.push(f.desde); filtroAnio += ` AND c.fecha_emision >= $${params.length}::date`; }
  /* El `hasta` es INCLUSIVO: quien escribe 31/12 espera que el 31 entre. Como
   * fecha_emision lleva hora, se compara contra el día siguiente. */
  if (f.hasta) { params.push(f.hasta); filtroAnio += ` AND c.fecha_emision < ($${params.length}::date + 1)`; }
  if (f.nombre) {
    params.push(`%${f.nombre.trim()}%`);
    filtroAnio += ` AND (c.nombre_receptor ILIKE $${params.length} OR c.rfc_receptor ILIKE $${params.length})`;
  }
  if (f.uuid) {
    params.push(`${f.uuid.trim().toUpperCase()}%`);
    filtroAnio += ` AND c.uuid LIKE $${params.length}`;
  }
  const r = await query<any>(
    `SELECT c.uuid,
            c.rfc_receptor  AS rfc,
            c.nombre_receptor AS nombre,
            c.fecha_emision,
            c.total,
            (emp.id IS NOT NULL)              AS existe,
            COALESCE(emp.activo, false)       AS activo,
            emp.num_empleado
       FROM cfdi_recibidos c
       LEFT JOIN nomina_empleados emp
         ON emp.company_id = c.company_id
        AND UPPER(emp.rfc) = UPPER(c.rfc_receptor)
        AND emp.deleted_at IS NULL
      WHERE c.company_id = $1 AND c.tipo_comprobante = 'N'${filtroAnio}
      ORDER BY c.fecha_emision DESC NULLS LAST, c.nombre_receptor`,
    params);
  return r.rows;
}

/** El XML de un CFDI de nómina recuperado (para descargarlo). */
export async function xmlDeUuid(companyId: string, uuid: string): Promise<{ xml: string; nombre: string }> {
  const r = await query<any>(
    `SELECT xml, nombre_receptor, rfc_receptor FROM cfdi_recibidos
      WHERE company_id = $1 AND uuid = $2 AND tipo_comprobante = 'N'`,
    [companyId, String(uuid).toUpperCase()]);
  const row = r.rows[0];
  if (!row || !row.xml) throw new NotFoundError('No se encontró el XML de ese CFDI de nómina.');
  const base = (row.rfc_receptor || 'nomina').replace(/[^A-Za-z0-9_-]/g, '');
  return { xml: row.xml, nombre: `nomina_${base}_${String(uuid).slice(0, 8)}.xml` };
}

/**
 * Pasa a ACTIVO al trabajador de un CFDI recuperado (por su RFC): si ya existe
 * como empleado, lo reactiva. NO crea empleados nuevos aquí —eso se hace en el
 * alta con el XML descargado, con todos sus datos—; si no existe, lo avisa.
 */
export async function activarTrabajador(companyId: string, uuid: string): Promise<{ estado: 'activado' | 'ya_activo' | 'no_existe'; rfc: string; nombre: string }> {
  const c = await query<any>(
    `SELECT rfc_receptor AS rfc, nombre_receptor AS nombre FROM cfdi_recibidos
      WHERE company_id = $1 AND uuid = $2 AND tipo_comprobante = 'N'`,
    [companyId, String(uuid).toUpperCase()]);
  const cfdi = c.rows[0];
  if (!cfdi || !cfdi.rfc) throw new ValidationError('Ese CFDI no trae RFC del trabajador.');

  const e = await query<any>(
    `SELECT id, activo FROM nomina_empleados
      WHERE company_id = $1 AND UPPER(rfc) = UPPER($2) AND deleted_at IS NULL
      ORDER BY activo DESC LIMIT 1`,
    [companyId, cfdi.rfc]);
  const emp = e.rows[0];
  if (!emp) return { estado: 'no_existe', rfc: cfdi.rfc, nombre: cfdi.nombre };
  if (emp.activo) return { estado: 'ya_activo', rfc: cfdi.rfc, nombre: cfdi.nombre };

  await query(`UPDATE nomina_empleados SET activo = true, updated_at = NOW() WHERE id = $1`, [emp.id]);
  return { estado: 'activado', rfc: cfdi.rfc, nombre: cfdi.nombre };
}

/**
 * «Completar datos»: lee el XML del CFDI de nómina recuperado y rellena los campos
 * VACÍOS del expediente del trabajador (NSS, CURP, puesto, departamento, fecha de
 * ingreso, salarios, banco, etc.) sin pisar lo ya capturado. Es el «lector de XML
 * que actualiza/completa los datos del empleado al migrarlo de otra plataforma».
 * Si el trabajador aún no existe, se avisa (se da de alta desde el lector en bloque).
 */
export async function completarDesdeUuid(
  companyId: string, uuid: string,
): Promise<{ estado: 'completado' | 'sin_cambios' | 'no_existe'; rfc: string; nombre: string; num_empleado?: string; campos: string[] }> {
  const row = (await query<any>(
    `SELECT xml, rfc_receptor, nombre_receptor FROM cfdi_recibidos
      WHERE company_id = $1 AND uuid = $2 AND tipo_comprobante = 'N'`,
    [companyId, String(uuid).toUpperCase()])).rows[0];
  if (!row || !row.xml) throw new NotFoundError('No se encontró el XML de ese CFDI de nómina.');

  const det: any = await detect(row.xml);
  if (det?.type !== 'CFDI_NOMINA' || !det.nomina) throw new ValidationError('Ese XML no trae complemento de nómina.');

  const t = det.nomina.trabajador || {};
  const rfc = String(det.receptor?.rfc || row.rfc_receptor || '').toUpperCase().trim();
  const curp = String(t.curp || '').toUpperCase().trim();

  const emp = await empleados.buscarPorIdentidad(companyId, { rfc, curp });
  if (!emp) return { estado: 'no_existe', rfc, nombre: row.nombre_receptor, campos: [] };

  // Los dos sueldos: el menor es el diario, el mayor el integrado (el factor de
  // integración nunca baja de 1); con uno solo, sirve para ambos.
  const sueldos = [t.salarioBaseCotApor, t.salarioDiarioIntegrado]
    .filter((v) => v !== undefined && v !== null && Number.isFinite(Number(v))).map(Number);
  const salDiario = sueldos.length ? Math.min(...sueldos) : undefined;
  const salInteg = sueldos.length ? Math.max(...sueldos) : undefined;

  const datos: any = {
    nss: t.numSeguridadSocial ? String(t.numSeguridadSocial).replace(/[\s-]/g, '') : undefined,
    curp: curp || undefined,
    puesto: t.puesto, departamento: t.departamento,
    fecha_ingreso: t.fechaInicioRelLaboral,
    tipo_contrato: t.tipoContrato, tipo_regimen: t.tipoRegimen, tipo_jornada: t.tipoJornada,
    periodicidad_pago: t.periodicidadPago, entidad_federativa: t.claveEntFed,
    banco_clave: t.banco,
    cuenta_clabe: t.cuentaBancaria ? String(t.cuentaBancaria).replace(/\s/g, '') : undefined,
    codigo_postal: det.receptor?.domicilioFiscal,
    salario_diario: salDiario, salario_diario_integrado: salInteg,
  };

  const campos = await empleados.completarCamposVacios(companyId, emp.id, datos);
  return {
    estado: campos.length ? 'completado' : 'sin_cambios',
    rfc, nombre: emp.nombre_completo, num_empleado: emp.num_empleado, campos,
  };
}

/* ────────────────────────────────────────────────────────────────────────────
 * EL PAPEL Y EL CORREO
 *
 * Un timbre recuperado no tiene fila en `nomina_recibos`: sólo su XML en la
 * bóveda. Aun así vale lo mismo que uno propio —es un CFDI timbrado— y el
 * trabajador que lo pide necesita verlo y recibirlo, no bajarse un XML que no
 * puede leer. Se imprime con el MISMO formato detallado de los recibos de NEXO,
 * armado desde el comprobante.
 * ────────────────────────────────────────────────────────────────────────── */

/** El XML crudo de un timbre recuperado, o un error claro si no está. */
async function xmlCrudo(companyId: string, uuid: string): Promise<{ xml: string; nombre: string; rfc: string }> {
  const r = await query<any>(
    `SELECT xml, nombre_receptor, rfc_receptor FROM cfdi_recibidos
      WHERE company_id = $1 AND uuid = $2 AND tipo_comprobante = 'N'`,
    [companyId, String(uuid).toUpperCase()]);
  const row = r.rows[0];
  if (!row || !row.xml) throw new NotFoundError('No se encontró el XML de ese CFDI de nómina.');
  return { xml: row.xml, nombre: row.nombre_receptor || '', rfc: row.rfc_receptor || '' };
}

/**
 * El PDF del recibo, en formato DETALLADO, de un timbre recuperado.
 *
 * Se fuerza el 'detallado' en vez de respetar `companies.recibo_formato`: el
 * clásico se apoya en el periodo de nómina de NEXO (número, fechas de inicio y
 * fin), y un timbre de la bóveda no tiene periodo propio. El detallado saca
 * todo del complemento, así que es el que puede dibujarse entero.
 *
 * El archivo se llama como el UUID, igual que el XML, para que el par quede
 * emparejado al guardarlos.
 */
export async function pdfDeUuid(companyId: string, uuid: string): Promise<{ buffer: Buffer; nombre: string }> {
  const { xml } = await xmlCrudo(companyId, uuid);
  const U = String(uuid).toUpperCase();
  const { buffer } = await construirReciboPDF({
    companyId, xml, timbrado: true, formato: 'detallado', nombreArchivo: `${U}.pdf`,
  });
  return { buffer, nombre: `${U}.pdf` };
}

/**
 * Manda el timbre recuperado por correo con sus DOS archivos —PDF y XML— con el
 * mismo nombre, el UUID.
 *
 * El correo se resuelve: el que se teclea manda; si no, el del expediente del
 * trabajador (por RFC). Si no hay ninguno se dice, en vez de fallar callado.
 */
export async function enviarPorCorreo(
  companyId: string, uuid: string,
  opts: { correo?: string; actingUserEmail?: string } = {}
): Promise<{ enviadoA: string; adjuntos: number }> {
  const U = String(uuid).toUpperCase();
  const cfdi = await xmlCrudo(companyId, U);

  let destino = String(opts.correo || '').trim();
  if (!destino && cfdi.rfc) {
    const e = await query<any>(
      `SELECT email FROM nomina_empleados
        WHERE company_id = $1 AND UPPER(rfc) = UPPER($2) AND deleted_at IS NULL
          AND email IS NOT NULL AND email <> ''
        ORDER BY activo DESC LIMIT 1`,
      [companyId, cfdi.rfc]);
    destino = String(e.rows[0]?.email || '').trim();
  }
  if (!destino) {
    throw new ValidationError(
      `No hay correo para ${cfdi.nombre || cfdi.rfc || 'ese trabajador'}. ` +
      `Captúralo aquí o complétalo en su expediente.`);
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(destino)) {
    throw new ValidationError(`«${destino}» no parece un correo válido.`);
  }

  const { sendInvoiceMail } = await import('../mailer/mailer.service');
  const r = await sendInvoiceMail({
    companyId,
    to: destino,
    subject: `Recibo de nómina — ${cfdi.nombre || cfdi.rfc}`,
    message:
      `Adjunto el recibo de nómina timbrado (PDF y XML).\n\n` +
      `Folio fiscal: ${U}\n`,
    attachments: [
      { kind: 'nomina_recuperado_pdf', id: U },
      { kind: 'nomina_recuperado_xml', id: U },
    ],
    actingUserEmail: opts.actingUserEmail,
  });
  return { enviadoA: destino, adjuntos: r.attached };
}

/** El detalle de UN recibo dentro de un envío en bloque. */
export interface ResultadoEnvioRecuperado {
  id: string;                 // el UUID, que es lo que identifica al recibo
  nombre: string;
  num_empleado: string;
  correo: string;
  estado: 'ENVIADO' | 'FALLO' | 'OMITIDO';
  mensaje?: string;
}

/**
 * Manda VARIOS recibos recuperados de una vez.
 *
 * POR QUÉ EN EL SERVIDOR Y NO EN UN BUCLE DEL NAVEGADOR. Son envíos reales de
 * correo: treinta peticiones sueltas desde la pantalla se quedan a medias si el
 * usuario cambia de pestaña, y no hay forma de decirle qué sí salió. Aquí se
 * hace uno por uno, se apunta el resultado de cada quien y se devuelve la
 * cuenta completa.
 *
 * UNO QUE FALLA NO DETIENE A LOS DEMÁS. Lo normal es que a dos o tres
 * trabajadores les falte el correo en el expediente; eso no puede impedir que
 * los otros veintisiete reciban el suyo. Quien se queda fuera sale NOMBRADO en
 * el resultado, con el motivo, para poder arreglarlo y repetir sólo esos.
 *
 * Se mandan en SERIE a propósito: un servidor de correo que recibe treinta
 * conexiones de golpe suele cortar, y entonces fallan todas.
 */
export async function enviarVariosPorCorreo(
  companyId: string, uuids: string[], opts: { actingUserEmail?: string } = {}
): Promise<{ enviados: number; fallidos: number; omitidos: number; detalle: ResultadoEnvioRecuperado[] }> {
  const lista = Array.from(new Set((uuids || []).map((u) => String(u).toUpperCase().trim()).filter(Boolean)));
  if (!lista.length) throw new ValidationError('No marcaste ningún recibo.');
  if (lista.length > 200) {
    throw new ValidationError(
      `Son ${lista.length} recibos de una sola vez. Filtra por periodo y mándalos por tandas de 200.`);
  }

  const detalle: ResultadoEnvioRecuperado[] = [];
  for (const U of lista) {
    /* Los datos del trabajador se leen ANTES de intentar, para poder nombrarlo
     * aunque el envío truene. Un renglón que sólo dijera el UUID no sirve. */
    let nombre = U, num = '';
    try {
      const cfdi = await xmlCrudo(companyId, U);
      nombre = cfdi.nombre || cfdi.rfc || U;
      const e = await query<any>(
        `SELECT num_empleado FROM nomina_empleados
          WHERE company_id = $1 AND UPPER(rfc) = UPPER($2) AND deleted_at IS NULL
          ORDER BY activo DESC LIMIT 1`, [companyId, cfdi.rfc || '']);
      num = String(e.rows[0]?.num_empleado || '');
    } catch { /* si ni el CFDI está, el intento de abajo lo dirá */ }

    try {
      const r = await enviarPorCorreo(companyId, U, { actingUserEmail: opts.actingUserEmail });
      detalle.push({ id: U, nombre, num_empleado: num, correo: r.enviadoA, estado: 'ENVIADO' });
    } catch (e: any) {
      const msg = e?.message || 'No se pudo enviar.';
      /* Sin correo capturado no es un ERROR del sistema: es un dato que falta.
       * Se marca OMITIDO para que el usuario distinga lo que debe arreglar él
       * de lo que se rompió solo. */
      const falta = /No hay correo/i.test(msg);
      detalle.push({
        id: U, nombre, num_empleado: num, correo: '',
        estado: falta ? 'OMITIDO' : 'FALLO', mensaje: msg,
      });
    }
  }

  return {
    enviados: detalle.filter((d) => d.estado === 'ENVIADO').length,
    fallidos: detalle.filter((d) => d.estado === 'FALLO').length,
    omitidos: detalle.filter((d) => d.estado === 'OMITIDO').length,
    detalle,
  };
}
