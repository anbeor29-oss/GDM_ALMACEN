/**
 * importar-xml.service — del recibo timbrado al expediente del trabajador.
 *
 * QUÉ PROBLEMA RESUELVE
 * Quien llega a NEXO con años de nómina hecha en otro lado tiene su plantilla
 * completa en los XML que ya timbró. Recapturar cincuenta expedientes a mano es
 * medio día de trabajo y —lo que importa— la forma más segura de meter un RFC
 * o una CURP mal escritos, que no se descubren hasta que el PAC rechaza el
 * siguiente recibo.
 *
 * ESTE SERVICIO NO DA DE ALTA A NADIE
 * Propone. Devuelve lo que rescató del XML, dice de dónde salió cada dato y qué
 * le falta, y ahí se detiene. El alta ocurre sólo cuando alguien confirma en
 * pantalla, con el expediente que haya decidido — que puede no ser el que se
 * propuso. Fue una condición explícita: preguntar antes de crear al trabajador
 * y con qué datos.
 *
 * SÓLO SE IMPORTA LO QUE ESTA EMPRESA EMITIÓ
 * El RFC del emisor tiene que ser el de la empresa activa: sin eso, cargar el
 * recibo de otra empresa metería a su trabajador en esta plantilla.
 *
 * El REGISTRO PATRONAL se compara además, porque una misma razón social puede
 * tener varios registros ante el IMSS y el trabajador pertenece a uno solo.
 * Pero sólo DETIENE cuando hay dos y son distintos: si la empresa todavía no lo
 * tiene capturado no hay contra qué comparar, y bloquear ahí dejaba sin importar
 * nada a quien apenas empieza. En ese caso se avisa y se ofrece el del recibo.
 *
 * EL NOMBRE NO SE PARTE A OJO
 * El CFDI trae el nombre en una sola cadena ("MARIA DE LOS ANGELES DE LA TORRE
 * GARCIA") y partirlo por espacios es una lotería. Aquí se usa la CURP, que se
 * construye con reglas fijas de RENAPO a partir de los apellidos y el nombre:
 * se prueban todos los cortes posibles y se conserva el que reproduce las
 * cuatro primeras letras de la CURP. Si ninguno las reproduce, el corte se
 * marca como incierto y la pantalla pide confirmarlo en vez de inventarlo.
 */

import { query } from '../../config/database';
import { ValidationError } from '../../middleware/errorHandler';
import * as empleados from './empleados.service';
import { partirNombre } from './nombre-mexicano';
import * as nacimiento from './fecha-de-nacimiento';

/* El reparto del nombre vive aparte (nombre-mexicano.ts): es una función pura
 * y así se puede probar sin levantar la base de datos. */

/* ═══════════════ LA PROPUESTA ═══════════════ */

/** De dónde salió cada dato — la pantalla lo muestra para que se pueda juzgar. */
export type Origen = 'xml' | 'deducido' | 'omision';

export interface PropuestaExpediente {
  /** Si ya está dado de alta, aquí viene; entonces no hay nada que crear. */
  yaExiste: null | { id: string; num_empleado: string; nombre_completo: string };
  /** Los datos rescatados, listos para el formulario. */
  datos: Record<string, any>;
  /** Campo → de dónde viene. */
  origen: Record<string, Origen>;
  /** Lo que el XML no trae y hay que capturar antes de poder timbrarle. */
  faltantes: string[];
  /** Avisos que la pantalla debe enseñar antes de que alguien confirme. */
  avisos: string[];
  /** El registro patronal del recibo, cuando la empresa todavía no tiene uno. */
  registroPatronalSugerido?: string;
  /** Contexto del recibo, para que se vea de qué XML se está hablando. */
  recibo: {
    uuid?: string;
    fechaPago?: string;
    periodo?: string;
    diasPagados?: number;
    totalPercepciones?: number;
    totalDeducciones?: number;
    neto?: number;
  };
}

/**
 * Arma la propuesta a partir de un XML ya detectado. No escribe nada.
 */
export async function proponerDesdeXml(
  companyId: string,
  det: any
): Promise<PropuestaExpediente> {
  if (det?.type !== 'CFDI_NOMINA' || !det?.nomina) {
    throw new ValidationError('Ese XML no trae complemento de nómina');
  }

  /* ── El emisor tiene que ser esta empresa ──
   *
   * Dos candados, y los dos son necesarios:
   *
   *   1. El RFC del emisor contra el de la empresa activa. Sin esto, cargar el
   *      recibo de otra empresa metería a su trabajador en esta plantilla.
   *   2. El REGISTRO PATRONAL del complemento contra el de la empresa. Una
   *      misma razón social puede tener varios registros ante el IMSS, y el
   *      trabajador pertenece a UNO. Importarlo bajo otro lo pondría a cotizar
   *      donde no está dado de alta.
   *
   * Si la empresa todavía no tiene capturado su registro patronal, no hay
   * contra qué comparar y el importe se detiene: es preferible pedir un dato
   * que ya se necesita para timbrar, que dejar entrar un expediente que después
   * nadie sabría de dónde salió. */
  const emp = await query<any>(
    `SELECT rfc, business_name, registro_patronal FROM companies WHERE id = $1`,
    [companyId]
  );
  const empresa = emp.rows[0];
  const rfcEmisor = String(det.emisor?.rfc || '').toUpperCase();
  if (!empresa) throw new ValidationError('No se encontró la empresa activa');
  if (rfcEmisor !== String(empresa.rfc).toUpperCase()) {
    throw new ValidationError(
      `Ese recibo lo emitió ${det.emisor?.nombre || rfcEmisor} (${rfcEmisor}), no ` +
      `${empresa.business_name} (${empresa.rfc}). El trabajador es de otro patrón y ` +
      'no puede entrar a esta plantilla.'
    );
  }

  const normalizarRp = (v: any) => String(v || '').toUpperCase().replace(/[\s-]/g, '').trim();
  const rpDelRecibo = normalizarRp(det.nomina.registroPatronal);
  const rpDeLaEmpresa = normalizarRp(empresa.registro_patronal);
  /* La empresa puede tener varios registros: el recibo vale si trae CUALQUIERA de
   * los suyos, y el trabajador queda en ése. */
  const susRegistros = (await query<{ id: string; registro: string }>(
    'SELECT id, registro FROM nomina_registros_patronales WHERE company_id = $1',
    [companyId]
  )).rows;
  const registroDelRecibo = susRegistros.find((x) => x.registro === rpDelRecibo) || null;

  /* SÓLO SE DETIENE CUANDO DE VERDAD NO COINCIDEN.
   *
   * La primera versión también bloqueaba cuando la empresa todavía no tenía
   * capturado su registro patronal, y eso resultó peor que el problema que
   * evitaba: una empresa que apenas empieza no lo tiene, así que TODAS sus
   * importaciones fallaban con un mensaje que además no se alcanzaba a ver
   * desde el lote. El resultado práctico era que el lector "reconocía" a los
   * trabajadores y no daba de alta a ninguno.
   *
   * No tener con qué comparar no es lo mismo que no coincidir. Cuando falta, se
   * avisa fuerte y se ofrece el del recibo para capturarlo; cuando hay dos y son
   * distintos, ahí sí no pasa. */
  if (rpDeLaEmpresa && rpDelRecibo && rpDelRecibo !== rpDeLaEmpresa && !registroDelRecibo) {
    const cuales = [...new Set([rpDeLaEmpresa, ...susRegistros.map((x) => x.registro)])].join(', ');
    throw new ValidationError(
      `El recibo viene del registro patronal ${rpDelRecibo} y esta empresa opera con ` +
      `${cuales}. Ese trabajador cotiza en otro registro: importarlo aquí lo ` +
      'pondría en una nómina que no le corresponde.'
    );
  }

  const t = det.nomina.trabajador || {};
  const avisos: string[] = [];

  if (!rpDeLaEmpresa) {
    avisos.push(
      'Esta empresa todavía no tiene capturado su registro patronal del IMSS' +
      (rpDelRecibo ? `; el recibo trae el ${rpDelRecibo}` : '') +
      '. Sin él no se puede timbrar nómina y no hay contra qué comparar los ' +
      'recibos que se importen. Captúralo en Nómina → Parámetros.'
    );
  } else if (!rpDelRecibo) {
    avisos.push(
      'El recibo no trae registro patronal en el complemento, así que no se pudo ' +
      `comprobar contra el de la empresa (${rpDeLaEmpresa}). Revisa que el trabajador ` +
      'sea de esta nómina antes de darlo de alta.'
    );
  }

  const origen: Record<string, Origen> = {};

  const rfc = String(det.receptor?.rfc || '').toUpperCase().trim();
  const curp = String(t.curp || '').toUpperCase().trim();

  /* ── ¿Ya está dado de alta? ── */
  const existente = await empleados.buscarPorIdentidad(companyId, { rfc, curp });
  if (existente) {
    return {
      yaExiste: {
        id: existente.id,
        num_empleado: existente.num_empleado,
        nombre_completo: existente.nombre_completo,
      },
      datos: {},
      origen: {},
      faltantes: empleados.faltantesParaTimbrar(existente),
      avisos: [
        `${existente.nombre_completo} ya está en la plantilla como empleado ` +
        `${existente.num_empleado}. No hay nada que dar de alta.`,
      ],
      recibo: contextoDelRecibo(det),
    };
  }

  /* ── El nombre ── */
  const partes = partirNombre(det.receptor?.nombre || '', curp);
  if (partes.incierto) {
    avisos.push(
      `El nombre "${det.receptor?.nombre}" viene en una sola línea y no se pudo ` +
      'confirmar contra la CURP dónde terminan los nombres y empiezan los ' +
      'apellidos. Revisa el reparto antes de guardar.'
    );
  }

  const datos: Record<string, any> = {};
  const del = (campo: string, valor: any, de: Origen = 'xml') => {
    if (valor === undefined || valor === null || valor === '') return;
    datos[campo] = valor;
    origen[campo] = de;
  };

  del('nombre', partes.nombre, partes.incierto ? 'deducido' : 'xml');
  del('apellido_pat', partes.apellido_pat, partes.incierto ? 'deducido' : 'xml');
  del('apellido_mat', partes.apellido_mat, partes.incierto ? 'deducido' : 'xml');
  del('rfc', rfc);
  del('curp', curp);

  /* La fecha de nacimiento no viene en el complemento, pero SÍ está dentro del
   * RFC y de la CURP —posiciones 5 a 10, AAMMDD— y no cambia nunca. Se deriva y
   * se marca como deducida, para que se vea de dónde salió. */
  const nac = nacimiento.derivar({ rfc, curp });
  if (nac.fecha) {
    del('fecha_nacimiento', nac.fecha, 'deducido');
    if (nac.discrepan) {
      avisos.push(
        `El RFC y la CURP de ${det.receptor?.nombre || rfc} no codifican la misma fecha de ` +
        `nacimiento. Se tomó la de la CURP (${nac.fecha}), que asigna RENAPO del acta, ` +
        'pero conviene revisar cuál de los dos trae el dedazo.'
      );
    }
    const avisoEdad = nacimiento.avisoDeEdad(nac.fecha);
    if (avisoEdad) avisos.push(avisoEdad);
  }
  del('nss', t.numSeguridadSocial ? String(t.numSeguridadSocial).replace(/[\s-]/g, '') : undefined);
  del('num_empleado', t.numEmpleado);
  del('puesto', t.puesto);
  del('departamento', t.departamento);
  del('fecha_ingreso', t.fechaInicioRelLaboral);
  del('tipo_contrato', t.tipoContrato);
  del('tipo_regimen', t.tipoRegimen);
  del('tipo_jornada', t.tipoJornada);
  del('periodicidad_pago', t.periodicidadPago);
  del('entidad_federativa', t.claveEntFed);
  del('banco_clave', t.banco);
  del('cuenta_clabe', t.cuentaBancaria ? String(t.cuentaBancaria).replace(/\s/g, '') : undefined);
  del('tipo_nomina', det.nomina.tipoNomina);
  /* El CP fiscal del receptor sí viene en el CFDI 4.0, en el comprobante y no
   * en el complemento. Es justo el dato que el SAT valida al timbrar. */
  del('codigo_postal', det.receptor?.domicilioFiscal);

  /* ── LOS DOS SUELDOS ─────────────────────────────────────────────────────
   *
   * El complemento trae dos importes y sólo estos dos importan para el
   * expediente: el salario diario del contrato y el integrado.
   *
   * QUÉ SALIÓ MAL ANTES
   * Se mapeaba `SalarioBaseCotApor` al salario diario, y eso está equivocado por
   * definición: el salario base de cotización ES el salario YA INTEGRADO que se
   * le reporta al IMSS (Art. 27 LSS). Con ese mapeo, el expediente mostraba
   * $336.29 como "salario diario" y $320.49 como "SDI" — un integrado MENOR que
   * el diario, que es imposible: el factor de integración nunca baja de 1.
   *
   * CÓMO SE DECIDE AHORA, SIN ADIVINAR
   * No se mira de qué atributo viene cada número, sino cuál es mayor:
   *
   *     salario diario  = el MENOR de los dos
   *     integrado (SDI) = el MAYOR de los dos
   *
   * Porque el integrado es el diario multiplicado por un factor que siempre es
   * mayor o igual a uno. La regla acierta venga como venga el XML — y los
   * sistemas de nómina no se ponen de acuerdo en cuál atributo usar para cuál.
   *
   * Cuando el recibo trae uno solo, sirve para los dos campos: es lo que el
   * patrón reportó y es con lo que se le viene calculando. Se marca `deducido`
   * el que se copió, para que se vea que no venía por separado. */
  const sueldoA = t.salarioBaseCotApor;
  const sueldoB = t.salarioDiarioIntegrado;
  const traidos = [sueldoA, sueldoB]
    .filter((v) => v !== undefined && v !== null && Number.isFinite(Number(v)))
    .map(Number);

  if (traidos.length === 2) {
    const menor = Math.min(...traidos);
    const mayor = Math.max(...traidos);
    del('salario_diario', menor);
    del('salario_diario_integrado', mayor);
    if (menor === mayor) {
      avisos.push(
        `El recibo trae el mismo importe (${menor}) como salario base de cotización y como ` +
        'salario diario integrado. Se usó para los dos campos; revisa el integrado, que ' +
        'normalmente es mayor que el diario.'
      );
    }
  } else if (traidos.length === 1) {
    /* Con un solo importe no se puede saber si es el diario o el integrado. Se
     * usa para los dos y se dice, en vez de dejar uno vacío y marcar el
     * expediente como incompleto por un dato que el recibo sí traía. */
    del('salario_diario', traidos[0]);
    del('salario_diario_integrado', traidos[0], 'deducido');
    avisos.push(
      'El recibo sólo trae un importe de salario, así que se usó para el diario y para el ' +
      'integrado. Captura el integrado real: de él dependen las cuotas del IMSS.'
    );
  }

  del('regimen_fiscal', '605', 'omision');
  del('uso_cfdi', det.receptor?.usoCfdi || 'CN01', det.receptor?.usoCfdi ? 'xml' : 'omision');

  /* ZONA SALARIAL: SIEMPRE GENERAL (centro del país).
   *
   * No viene en el CFDI y no se puede deducir del estado —hay municipios de
   * frontera y municipios que no lo son dentro del mismo estado—. La empresa
   * confirmó que toda su plantilla es de zona general, así que se fija y se
   * deja de preguntar. Si algún día contrata en la franja fronteriza norte, se
   * cambia en el expediente: mueve el salario mínimo aplicable y con él la
   * exención de ISR y la cuota obrera del IMSS. */
  del('zona_geografica', 'general', 'omision');

  /* Si el XML trae descuento de vivienda se dice, pero NO se llena solo: el
   * importe de un recibo es de ESE periodo, y el expediente guarda la regla del
   * descuento, no su resultado. En el c_TipoDeduccion: 009 préstamos del
   * INFONAVIT, 010 crédito de vivienda, 005 aportación al fondo de vivienda. La
   * 004 es «Otros»: sólo cuenta si el concepto lo nombra. */
  const vivienda = (det.nomina.deducciones || []).filter(
    (d: any) => ['005', '009', '010'].includes(d.tipo) || /infonavit/i.test(d.concepto || '')
  );
  if (vivienda.length > 0) {
    avisos.push(
      `El recibo trae descuento de INFONAVIT o de vivienda (${vivienda
        .map((d: any) => `${d.concepto} $${Number(d.importe).toFixed(2)}`)
        .join(', ')}). El expediente guarda la REGLA del descuento —porcentaje, ` +
      'cuota fija o VSM— no el importe de un periodo, así que hay que capturarla.'
    );
  }
  const pension = (det.nomina.deducciones || []).filter((d: any) => d.tipo === '007');
  if (pension.length > 0) {
    avisos.push(
      'El recibo trae pensión alimenticia. Viene de una orden judicial: captura el ' +
      'número de oficio, el beneficiario y la forma del descuento tal como los diga ' +
      'el oficio.'
    );
  }

  /* Lo que de verdad falta, no lo que "convendría revisar".
   *
   * El salario diario estaba aquí SIEMPRE, aunque el recibo lo trajera: con eso
   * todos los expedientes importados nacían marcados como incompletos y la
   * señal dejaba de significar nada. Ahora sólo se lista lo que en efecto no
   * llegó. */
  const faltantes: string[] = [];
  if (!datos.nss) faltantes.push('NSS');
  if (!datos.codigo_postal) faltantes.push('código postal fiscal');
  if (!datos.entidad_federativa) faltantes.push('entidad federativa');
  if (!datos.tipo_jornada) faltantes.push('tipo de jornada');
  if (!datos.salario_diario) faltantes.push('salario diario');
  if (!datos.salario_diario_integrado) faltantes.push('salario diario integrado');

  if (!datos.num_empleado) {
    datos.num_empleado = await empleados.siguienteNumero(companyId);
    origen.num_empleado = 'deducido';
  }

  if (registroDelRecibo) (datos as any).registro_patronal_id = registroDelRecibo.id;

  return {
    yaExiste: null,
    datos,
    origen,
    faltantes,
    avisos,
    recibo: contextoDelRecibo(det),
    registroPatronalSugerido:
      rpDelRecibo && !rpDeLaEmpresa ? rpDelRecibo : undefined,
  };
}

function contextoDelRecibo(det: any) {
  const n = det.nomina || {};
  return {
    uuid: det.uuid,
    fechaPago: n.fechaPago,
    periodo: n.fechaInicialPago && n.fechaFinalPago
      ? `${n.fechaInicialPago} al ${n.fechaFinalPago}`
      : undefined,
    diasPagados: n.numDiasPagados,
    totalPercepciones: n.totalPercepciones,
    totalDeducciones: n.totalDeducciones,
    neto: det.total,
  };
}
