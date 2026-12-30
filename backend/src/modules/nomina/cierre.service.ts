/**
 * cierre.service — cerrar el periodo y dejar los recibos listos.
 *
 * QUÉ PASA AL CERRAR, EN ORDEN
 *   1. Se calcula la prenómina una última vez, con lo capturado.
 *   2. Se congela un recibo por trabajador, con su desglose completo.
 *   3. Se abonan los préstamos y el FONACOT del periodo.
 *   4. Se genera el XML pre-timbre de cada recibo.
 *   5. El periodo queda CERRADO y ya no se recalcula.
 *
 * TODO EN UNA TRANSACCIÓN
 * Un cierre a medias es el peor estado posible: recibos generados sin abonar los
 * préstamos —y el trabajador pagando dos veces al siguiente periodo—, o abonos
 * aplicados sin recibos que los expliquen. O pasa completo, o no pasa.
 *
 * EL XML NACE SIN SELLO
 * Es un pre-timbre: la estructura completa del CFDI 4.0 con su complemento de
 * nómina 1.2, lista para que se revise y para que el PAC la selle. Timbrar es
 * un paso aparte porque cuesta timbres y porque deshacerlo exige una
 * cancelación ante el SAT.
 *
 * NO SE CIERRA DOS VECES
 * El índice único (periodo, empleado) lo impide en la base, no sólo en el
 * código: dos recibos del mismo periodo serían dos CFDI por el mismo pago, y el
 * SAT los vería como ingreso duplicado.
 */

import { PoolClient } from 'pg';
import { query, transaction, transactionQuery } from '../../config/database';
import { ValidationError, ConflictError } from '../../middleware/errorHandler';
import logger from '../../middleware/logger';
import * as expediente from './expediente.service';
import { calcular, CapturaPorTrabajador } from './prenomina.service';
import { CLAVE_SAT } from './calendario';
import { ASIMILADO, deduccionesDeHoy, percepcionesDeHoy } from './claves-sat';
import { armarNodosNomina, antiguedadSat } from './nodos-nomina-xml';
import * as pacService from '../pac/pac.service';
import { NotFoundError } from '../../middleware/errorHandler';

/** Escapa lo que va dentro de un atributo XML. */
const x = (v: any): string =>
  String(v ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const n2 = (v: any) => (Math.round((Number(v) || 0) * 100) / 100).toFixed(2);

const sumar = (lista: any[], campo: string) =>
  lista.reduce((a: number, x: any) => a + (Number(x[campo]) || 0), 0);

/* ═══════════ Los nodos que dependen de lo pagado ═══════════
 *
 * Percepciones, Deducciones, OtrosPagos e Incapacidades, y los totales que salen
 * de ellos, los arma nodos-nomina-xml.ts. Aquí sólo se ponen en su lugar, y por
 * la MISMA función al cerrar el periodo que al rearmar un recibo guardado: así
 * el que se ve, el que se imprime y el que se timbra no pueden diferir.
 */

/** Pone, cambia o quita (valor null) un atributo de la primera etiqueta `etiqueta`. */
function fijarAtributo(xml: string, etiqueta: string, nombre: string, valor: string | null): string {
  const abre = new RegExp(`<${etiqueta}\\b[^>]*>`);
  return xml.replace(abre, (tag) => {
    const re = new RegExp(`\\s${nombre}="[^"]*"`);
    if (re.test(tag)) {
      return valor === null ? tag.replace(re, '') : tag.replace(re, () => ` ${nombre}="${x(valor)}"`);
    }
    if (valor === null) return tag;
    return tag.replace(/\s*(\/?>)$/, (_m, fin) => ` ${nombre}="${x(valor)}"${fin}`);
  });
}

/** El valor de un atributo de la primera etiqueta `etiqueta`, o null. */
function leerAtributo(xml: string, etiqueta: string, nombre: string): string | null {
  const tag = new RegExp(`<${etiqueta}\\b[^>]*>`).exec(xml)?.[0];
  const m = tag ? new RegExp(`\\s${nombre}="([^"]*)"`).exec(tag) : null;
  return m ? m[1].replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>').replace(/&amp;/g, '&') : null;
}

export interface DatosDelComplemento {
  percepciones: any[];
  deducciones: any[];
  subsidioCausado: number;
  /** Para el último sueldo mensual de una separación sin captura. */
  salarioDiario?: number | null;
  /** c_RiesgoPuesto del puesto, si el XML no lo trae. */
  riesgoPuesto?: string | null;
}

/**
 * Pone en un XML de nómina (recién armado o ya guardado) los nodos y los totales que
 * dependen de lo pagado, y dice qué impediría timbrarlo. Aplicarla dos veces da lo
 * mismo que una.
 *
 * Lo que toma del XML y no de `datos` —régimen, días, fechas— es justo lo que se
 * congeló al cerrar: tomarlo del expediente de hoy pondría un dato nuevo en un
 * recibo viejo.
 */
export function ponerNodos(xml: string, datos: DatosDelComplemento): { xml: string; problemas: string[] } {
  const tipoRegimen = leerAtributo(xml, 'nomina12:Receptor', 'TipoRegimen') || '02';
  const fechaFinalPago = leerAtributo(xml, 'nomina12:Nomina', 'FechaFinalPago') || '';
  const fechaIngreso = leerAtributo(xml, 'nomina12:Receptor', 'FechaInicioRelLaboral') || null;
  const numDiasPagados = Number(leerAtributo(xml, 'nomina12:Nomina', 'NumDiasPagados')) || 0;

  const n = armarNodosNomina({
    percepciones: datos.percepciones || [],
    deducciones: datos.deducciones || [],
    tipoRegimen, numDiasPagados, fechaFinalPago, fechaIngreso,
    subsidioCausado: datos.subsidioCausado,
    salarioDiario: datos.salarioDiario,
  });
  const problemas = [...n.problemas];

  /* El cuerpo: todo lo que va después del Receptor. */
  let out = xml.replace(
    /(<nomina12:Receptor\b[^>]*\/>)[\s\S]*?(\n[ \t]*<\/nomina12:Nomina>)/,
    (_m, receptor, cierre) =>
      receptor + '\n' +
      [n.xmlPercepciones, n.xmlDeducciones, n.xmlOtrosPagos, n.xmlIncapacidades].filter(Boolean).join('\n') +
      cierre
  );

  const v = (n2v: number | null) => (n2v === null ? null : n2(n2v));
  out = fijarAtributo(out, 'nomina12:Nomina', 'TotalPercepciones', v(n.totalPercepciones));
  out = fijarAtributo(out, 'nomina12:Nomina', 'TotalDeducciones', v(n.totalDeducciones));
  out = fijarAtributo(out, 'nomina12:Nomina', 'TotalOtrosPagos', v(n.totalOtrosPagos));
  out = fijarAtributo(out, 'cfdi:Comprobante', 'SubTotal', n2(n.subTotal));
  out = fijarAtributo(out, 'cfdi:Comprobante', 'Descuento', n2(n.descuento));
  out = fijarAtributo(out, 'cfdi:Comprobante', 'Total', n2(n.total));
  out = fijarAtributo(out, 'cfdi:Concepto', 'ValorUnitario', n2(n.subTotal));
  out = fijarAtributo(out, 'cfdi:Concepto', 'Importe', n2(n.subTotal));
  out = fijarAtributo(out, 'cfdi:Concepto', 'Descuento', n2(n.descuento));
  /* «FormaPago: Este campo no debe existir» (guía de llenado de nómina del SAT, pág. 7). Los
   * recibos cerrados antes del 28/12/2026 lo traen con 99. */
  out = fijarAtributo(out, 'cfdi:Comprobante', 'FormaPago', null);

  /* ── El registro patronal y lo que arrastra (NOM42 a NOM44) ──
   * Un atributo vacío no es «no tiene»: el XSD lo rechaza. Sin registro, el
   * atributo se quita; con él, el SAT pide además antigüedad, riesgo del puesto,
   * NSS, inicio de la relación y salario integrado. */
  for (const a of ['NumSeguridadSocial', 'FechaInicioRelLaboral']) {
    if (leerAtributo(out, 'nomina12:Receptor', a) === '') out = fijarAtributo(out, 'nomina12:Receptor', a, null);
  }
  const registro = leerAtributo(out, 'nomina12:Emisor', 'RegistroPatronal');
  const contrato = leerAtributo(out, 'nomina12:Receptor', 'TipoContrato') || '';
  if (!registro) {
    out = fijarAtributo(out, 'nomina12:Emisor', 'RegistroPatronal', null);
    if (/^0[1-8]$/.test(contrato)) {
      problemas.push('La empresa no tiene registro patronal, y con un contrato de trabajo el SAT lo pide (NOM42).');
    }
  } else {
    if (!leerAtributo(out, 'nomina12:Receptor', 'NumSeguridadSocial')) problemas.push('Falta el NSS del trabajador (NOM44).');
    if (!fechaIngreso) {
      problemas.push('Falta la fecha de ingreso del trabajador (NOM44).');
    } else {
      const ant = antiguedadSat(fechaIngreso, fechaFinalPago);
      if (ant) out = fijarAtributo(out, 'nomina12:Receptor', 'Antigüedad', ant);
      else problemas.push('La fecha de ingreso es posterior al fin del periodo (NOM53).');
    }
    if (!leerAtributo(out, 'nomina12:Receptor', 'RiesgoPuesto')) {
      if (datos.riesgoPuesto) out = fijarAtributo(out, 'nomina12:Receptor', 'RiesgoPuesto', datos.riesgoPuesto);
      else problemas.push('Falta la clase de riesgo del puesto (catálogo de puestos) (NOM44).');
    }
  }

  return { xml: out, problemas: [...new Set(problemas)] };
}

/** Fecha del CFDI en la hora de México (AAAA-MM-DDTHH:MM:SS), no en la del servidor. */
function fechaCfdiMx(d: Date = new Date()): string {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(d);
  const g = (t: string) => p.find((z) => z.type === t)?.value || '00';
  return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:${g('minute')}:${g('second')}`;
}

/**
 * Arma el CFDI 4.0 + Nómina 1.2 SIN sello ni timbre.
 *
 * Se construye a mano y no con una plantilla: el orden de los atributos y de los
 * nodos importa para el XSD del SAT, y una plantilla invita a moverlos.
 */
export function construirXmlPretimbre(datos: {
  empresa: any;
  periodo: any;
  recibo: any;
  empleado: any;
  /* "O" ordinaria (la nómina de siempre) o "E" extraordinaria (un pago fuera del
   * periodo normal: finiquito, aguinaldo, PTU). Por omisión, ordinaria. */
  tipoNomina?: 'O' | 'E';
}): string {
  const { empresa, periodo, recibo, empleado } = datos;
  const tipoNomina = datos.tipoNomina || 'O';

  /* La fecha de pago es la del periodo si está fijada; si no, su último día.
   * El SAT la exige y no admite una fecha futura sin motivo. */
  const fechaPago = periodo.fecha_pago || periodo.fecha_fin;

  const esqueleto = `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4"
                  xmlns:nomina12="http://www.sat.gob.mx/nomina12"
                  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
                  xsi:schemaLocation="http://www.sat.gob.mx/cfd/4 http://www.sat.gob.mx/sitio_internet/cfd/4/cfdv40.xsd http://www.sat.gob.mx/nomina12 http://www.sat.gob.mx/sitio_internet/cfd/nomina/nomina12.xsd"
                  Version="4.0"
                  TipoDeComprobante="N"
                  Fecha="${x(fechaCfdiMx())}"
                  Moneda="MXN"
                  SubTotal="0.00"
                  Descuento="0.00"
                  Total="0.00"
                  Exportacion="01"
                  LugarExpedicion="${x(empresa.postal_code || '')}"
                  MetodoPago="PUE">
  <cfdi:Emisor Rfc="${x(empresa.rfc)}" Nombre="${x(empresa.business_name)}" RegimenFiscal="${x(empresa.fiscal_regime || '601')}"/>
  <cfdi:Receptor Rfc="${x(recibo.rfc)}" Nombre="${x(recibo.nombre)}" ` +
    `DomicilioFiscalReceptor="${x(empleado.codigo_postal || '')}" ` +
    `RegimenFiscalReceptor="${x(empleado.regimen_fiscal || '605')}" UsoCFDI="CN01"/>
  <cfdi:Conceptos>
    <cfdi:Concepto ClaveProdServ="84111505" Cantidad="1" ClaveUnidad="ACT" ` +
    `Descripcion="Pago de nómina" ValorUnitario="0.00" Importe="0.00" Descuento="0.00" ObjetoImp="01"/>
  </cfdi:Conceptos>
  <cfdi:Complemento>
    <nomina12:Nomina Version="1.2" TipoNomina="${tipoNomina}"
                     FechaPago="${x(fechaPago)}"
                     FechaInicialPago="${x(periodo.fecha_inicio)}"
                     FechaFinalPago="${x(periodo.fecha_fin)}"
                     NumDiasPagados="${recibo.dias}">
      <nomina12:Emisor RegistroPatronal="${x(empleado.registro_patronal_emp || empresa.registro_patronal || '')}"/>
      <nomina12:Receptor Curp="${x(recibo.curp || '')}"
                         NumSeguridadSocial="${x(recibo.nss || '')}"
                         FechaInicioRelLaboral="${x(empleado.fecha_ingreso || '')}"
                         TipoContrato="${x(empleado.tipo_contrato || '01')}"
                         TipoRegimen="${x(empleado.tipo_regimen || '02')}"
                         NumEmpleado="${x(recibo.num_empleado)}"
                         PeriodicidadPago="${x(CLAVE_SAT[periodo.tipo as keyof typeof CLAVE_SAT] || '99')}"
                         SalarioBaseCotApor="${n2(empleado.salario_diario_integrado)}"
                         SalarioDiarioIntegrado="${n2(empleado.salario_diario_integrado)}"
                         ClaveEntFed="${x(empleado.entidad_federativa || '')}"${
    empleado.tipo_jornada ? `\n                         TipoJornada="${x(empleado.tipo_jornada)}"` : ''
  }${
    empleado.departamento ? `\n                         Departamento="${x(empleado.departamento)}"` : ''
  }${
    empleado.puesto ? `\n                         Puesto="${x(empleado.puesto)}"` : ''
  }${
    empleado.riesgo_puesto ? `\n                         RiesgoPuesto="${x(String(empleado.riesgo_puesto).trim())}"` : ''
  }/>
    </nomina12:Nomina>
  </cfdi:Complemento>
</cfdi:Comprobante>`;
  /* Los nodos y los totales los pone ponerNodos, igual que al rearmar el recibo:
   * el esqueleto lleva ceros que se sobrescriben. */
  return ponerNodos(esqueleto, {
    percepciones: recibo.percepciones || [],
    deducciones: recibo.deducciones || [],
    subsidioCausado: Number(recibo.subsidio_causado) || 0,
    salarioDiario: Number(empleado.salario_diario) || null,
  }).xml;
}

interface ReciboSinTimbrar {
  origen: string; es_asimilados: boolean; percepciones: any; deducciones: any; xml_pretimbre: string;
  /** Lo aplicado, para los recibos cerrados antes de que el XML llevara SubsidioCausado. */
  subsidio_aplicado?: any;
  /** Del expediente de hoy, sólo si el XML guardado no trae la clase de riesgo. */
  riesgo_puesto?: string | null;
}

/** Lo que se le paga y se le descuenta, con las claves con que se va a timbrar. */
function conceptosPorTimbrar(r: ReciboSinTimbrar): { percepciones: any[]; deducciones: any[] } {
  const percepciones: any[] = percepcionesDeHoy(r.percepciones, r.origen);
  const deducciones: any[] = deduccionesDeHoy(r.deducciones);
  if (!r.es_asimilados) return { percepciones, deducciones };
  const pagado = sumar(percepciones, 'importe');
  return {
    percepciones: pagado > 0
      ? [{ clave: ASIMILADO.clave, concepto: ASIMILADO.nombre, gravado: pagado, exento: 0, importe: pagado }]
      : [],
    deducciones,
  };
}

/**
 * El XML de un recibo cerrado y SIN timbrar, con las claves y los nodos que hoy pide el
 * SAT, y lo que impediría timbrarlo.
 *
 * Rehace lo que depende de lo pagado: los cuatro bloques y sus totales. Lo demás queda
 * como se cerró: el salario integrado, el puesto y el estado son los de ese día, y
 * tomarlos del expediente de hoy pondría un dato nuevo en un recibo viejo. La única
 * excepción es la clase de riesgo del puesto, y sólo si el XML no la trae: sin ella el SAT
 * no lo acepta (NOM44), y los recibos cerrados antes del 28/12/2026 no la llevaban.
 *
 * No se guarda: se arma al verlo, al imprimirlo y al timbrarlo, y así los tres dicen lo
 * mismo.
 */
export function xmlYProblemasPorTimbrar(r: ReciboSinTimbrar): { xml: string; problemas: string[] } {
  if (r.origen !== 'NEXO' || !r.xml_pretimbre) return { xml: r.xml_pretimbre, problemas: [] };
  const { percepciones, deducciones } = conceptosPorTimbrar(r);
  const viejo = r.xml_pretimbre;
  /* Lo que el XML ya trae manda: es lo que se congeló al cerrar. */
  const causado = leerAtributo(viejo, 'nomina12:SubsidioAlEmpleo', 'SubsidioCausado');
  const ultimoSueldo = Number(leerAtributo(viejo, 'nomina12:SeparacionIndemnizacion', 'UltimoSueldoMensOrd')) || 0;
  return ponerNodos(viejo, {
    percepciones, deducciones,
    subsidioCausado: causado !== null ? Number(causado) : Number(r.subsidio_aplicado) || 0,
    salarioDiario: ultimoSueldo > 0 ? ultimoSueldo / 30 : null,
    riesgoPuesto: r.riesgo_puesto || null,
  });
}

/** El XML de `xmlYProblemasPorTimbrar`, para verlo e imprimirlo. */
export function xmlPorTimbrar(r: ReciboSinTimbrar): string {
  return xmlYProblemasPorTimbrar(r).xml;
}

/**
 * Cierra el periodo. Es lo único de la nómina que escribe de verdad.
 */
export async function cerrarPeriodo(
  companyId: string,
  periodoId: string,
  captura: CapturaPorTrabajador[] = [],
  userId?: string
) {
  /* El cálculo va FUERA de la transacción: es lento —cincuenta trabajadores con
   * su motor— y tenerlo dentro mantendría bloqueos abiertos sin necesidad. Lo
   * que se escribe después es rápido. */
  const pre = await calcular(companyId, periodoId, { captura });

  if (pre.renglones.length === 0) {
    throw new ValidationError(
      'No hay ningún trabajador en este periodo. No hay nada que cerrar.'
    );
  }
  if (pre.periodo.estatus === 'CERRADO') {
    throw new ConflictError('Ese periodo ya está cerrado.');
  }

  const emp = await query<any>(
    `SELECT rfc, business_name, fiscal_regime, postal_code, registro_patronal
       FROM companies WHERE id = $1`,
    [companyId]
  );
  const empresa = emp.rows[0];

  /* Los datos del expediente que van en el CFDI y NO están en la prenómina. */
  const detalles = await query<any>(
    `SELECT e.id, e.curp, e.nss, e.codigo_postal, e.regimen_fiscal, e.tipo_contrato, e.tipo_regimen,
            e.tipo_jornada, e.entidad_federativa, e.departamento, e.puesto, e.email,
            e.salario_diario, e.salario_diario_integrado, e.rfc, COALESCE(pu.riesgo_puesto, rpe.clase_riesgo) AS riesgo_puesto,
            rpe.registro AS registro_patronal_emp,
            TO_CHAR(e.fecha_ingreso, 'YYYY-MM-DD') AS fecha_ingreso
       FROM nomina_empleados e
       LEFT JOIN nomina_puestos pu ON pu.id = e.puesto_id
       LEFT JOIN nomina_registros_patronales rpe ON rpe.id = e.registro_patronal_id
      WHERE e.company_id = $1 AND e.id = ANY($2::uuid[])`,
    [companyId, pre.renglones.map((r) => r.empleado_id)]
  );
  const porId = new Map(detalles.rows.map((e: any) => [e.id, e]));

  return transaction(async (client: PoolClient) => {
    let recibos = 0;
    let abonados = 0;

    for (const r of pre.renglones) {
      const e = porId.get(r.empleado_id);
      if (!e) continue;

      const fila = {
        num_empleado: r.num_empleado,
        nombre: r.nombre,
        rfc: e.rfc,
        curp: e.curp,
        nss: e.nss,
        dias: r.dias,
        total_percepciones: r.totalPercepciones,
        total_deducciones: r.totalDeducciones,
        neto: r.neto,
        percepciones: r.percepciones,
        deducciones: r.deducciones,
        subsidio_causado: r.subsidioCausado,
      };

      /* Un especial (aguinaldo, finiquito, bono) es nómina EXTRAORDINARIA para el
       * SAT (TipoNomina="E", PeriodicidadPago 99); sólo los periodos del
       * calendario son ordinarios. */
      const xml = construirXmlPretimbre({
        empresa, periodo: pre.periodo, recibo: fila, empleado: e,
        tipoNomina: pre.periodo.tipo === 'ESPECIAL' ? 'E' : 'O',
      });

      const ins = await transactionQuery<{ id: string }>(
        client,
        `INSERT INTO nomina_recibos
           (company_id, periodo_id, empleado_id, num_empleado, nombre, rfc, curp, nss,
            dias, total_percepciones, total_deducciones, total_otros_pagos, subsidio_aplicado,
            total_gravado, total_exento, isr, imss, neto,
            percepciones, deducciones, xml_pretimbre, correo, entidad_federativa)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,
                 $19::jsonb,$20::jsonb,$21,$22,$23)
         ON CONFLICT (periodo_id, empleado_id) DO NOTHING
         RETURNING id`,
        [
          companyId, periodoId, r.empleado_id, r.num_empleado, r.nombre,
          e.rfc, e.curp, e.nss, r.dias,
          /* Otros pagos en CERO: el subsidio no se entrega, baja el ISR. Lo que
           * bajó se guarda aparte, para el reporte de ISR. */
          r.totalPercepciones, r.totalDeducciones, 0, r.subsidio,
          r.gravado, r.exento, r.isr, r.imss, r.neto,
          JSON.stringify(r.percepciones), JSON.stringify(r.deducciones),
          xml, e.email || null, e.entidad_federativa || null,
        ]
      );
      if (ins.rows.length > 0) recibos++;
    }

    /* ── Los abonos de préstamos y FONACOT ──
     *
     * Es el paso que NO puede quedar fuera de la transacción: si los recibos se
     * guardan y los abonos no, al trabajador se le descuenta otra vez el
     * siguiente periodo y el saldo nunca baja. */
    const creditos = await transactionQuery<any>(
      client,
      `SELECT c.id, c.empleado_id, c.saldo, c.descuento_por_periodo
         FROM nomina_creditos c
        WHERE c.company_id = $1 AND c.estatus = 'ACTIVO' AND c.saldo > 0
          AND c.empleado_id = ANY($2::uuid[])
        FOR UPDATE`,
      [companyId, pre.renglones.map((r) => r.empleado_id)]
    );

    for (const c of creditos.rows) {
      const importe = Math.min(Number(c.descuento_por_periodo), Number(c.saldo));
      if (importe <= 0) continue;
      const nuevoSaldo = Math.round((Number(c.saldo) - importe) * 100) / 100;

      const ab = await transactionQuery(
        client,
        `INSERT INTO nomina_credito_abonos
           (credito_id, periodo_id, fecha, importe, saldo_despues, notas)
         VALUES ($1,$2,$3::date,$4,$5,$6)
         ON CONFLICT (credito_id, periodo_id) WHERE periodo_id IS NOT NULL
         DO NOTHING`,
        [c.id, periodoId, pre.periodo.fecha_fin, importe, nuevoSaldo,
         `Aplicado al cerrar ${pre.periodo.tipo} #${pre.periodo.numero}`]
      );
      /* Si el abono ya existía —un cierre anterior que se reintentó— el saldo
       * no se vuelve a bajar. */
      if (ab.rowCount > 0) {
        await transactionQuery(
          client,
          `UPDATE nomina_creditos
              SET saldo = $2::numeric,
                  estatus = CASE WHEN $2::numeric <= 0 THEN 'LIQUIDADO' ELSE estatus END,
                  updated_at = NOW()
            WHERE id = $1`,
          [c.id, nuevoSaldo]
        );
        abonados++;
      }
    }

    /* ── Las entregas con costo que se cobraron en este periodo ──
     *
     * Va DENTRO de la misma transacción y por el mismo motivo que los abonos:
     * si el recibo se guarda con el descuento y la entrega no queda marcada,
     * el siguiente periodo se lo vuelve a cobrar. Un uniforme no se paga dos
     * veces.
     *
     * Se marcan las que la prenómina metió de verdad al recibo —las que traen
     * `entregaId` en sus deducciones— y no las que "tocaban": si a alguien no
     * le salió recibo, su entrega sigue pendiente para el próximo. */
    const entregasCobradas = pre.renglones.flatMap((r: any) =>
      (r.deducciones || [])
        .map((d: any) => d.entregaId)
        .filter(Boolean) as string[]
    );
    const cobradas = await expediente.marcarEntregasCobradas(
      client, companyId, periodoId, entregasCobradas
    );

    await transactionQuery(
      client,
      `UPDATE nomina_periodos
          SET estatus = 'CERRADO', cerrado_at = NOW(), cerrado_por = $3
        WHERE id = $1 AND company_id = $2`,
      [periodoId, companyId, userId || null]
    );

    /* El borrador ya no sirve: los importes quedaron congelados en los recibos.
     * Dejarlo invitaría a editarlo y a preguntarse por qué no cambia nada. */
    await transactionQuery(
      client,
      `DELETE FROM nomina_captura WHERE company_id = $1 AND periodo_id = $2`,
      [companyId, periodoId]
    );

    logger.info(
      `[nómina] periodo ${pre.periodo.tipo} #${pre.periodo.numero} cerrado: ` +
      `${recibos} recibos, ${abonados} abonos de crédito` +
      (cobradas ? `, ${cobradas} entrega(s) cobrada(s)` : '')
    );

    return {
      recibos,
      abonados,
      entregasCobradas: cobradas,
      periodo: `${pre.periodo.tipo} #${pre.periodo.numero}`,
      neto: pre.totales.neto,
      sinPoderTimbrar: pre.totales.sinPoderTimbrar,
    };
  });
}

/* ═══════════════════ LOS RECIBOS YA GENERADOS ═══════════════════ */

/**
 * Los CFDI de nómina de la empresa, para la pantalla de revisión.
 *
 * Se listan SIN el XML: son varios KB por recibo y la lista no los usa —
 * traerlos haría que abrir la pantalla con cien recibos moviera un megabyte
 * para enseñar nombres e importes.
 */
export async function listarRecibos(
  companyId: string,
  f: { estatus?: string; periodoId?: string } = {}
) {
  const cond = ['r.company_id = $1'];
  const args: any[] = [companyId];
  if (f.estatus)   { args.push(f.estatus);   cond.push(`r.estatus = $${args.length}`); }
  if (f.periodoId) { args.push(f.periodoId); cond.push(`r.periodo_id = $${args.length}`); }

  const r = await query<any>(
    `SELECT r.id, r.num_empleado, r.nombre, r.rfc, r.dias,
            r.total_percepciones, r.total_deducciones, r.total_gravado, r.total_exento,
            r.isr, r.imss, r.neto, r.estatus, r.uuid, r.timbrado_at,
            r.enviar_por_correo, r.enviado_at, r.enviado_error, r.correo, r.created_at,
            r.periodo_id, p.tipo, p.numero AS periodo_numero, p.anio, p.concepto,
            TO_CHAR(p.fecha_inicio, 'YYYY-MM-DD') AS fecha_inicio,
            TO_CHAR(p.fecha_fin, 'YYYY-MM-DD')    AS fecha_fin
       FROM nomina_recibos r
       JOIN nomina_periodos p ON p.id = r.periodo_id
      WHERE ${cond.join(' AND ')}
      ORDER BY p.anio DESC, p.numero DESC, r.num_empleado`,
    args
  );
  return r.rows;
}

/** El XML de un recibo, para verlo o bajarlo. */
export async function xmlDelRecibo(companyId: string, id: string) {
  const r = await query<any>(
    `SELECT r.num_empleado, r.nombre, r.estatus, r.xml_pretimbre, r.xml_timbrado,
            r.origen, r.percepciones, r.deducciones, r.subsidio_aplicado, p.es_asimilados,
            COALESCE(pu.riesgo_puesto, rpe.clase_riesgo) AS riesgo_puesto
       FROM nomina_recibos r
       JOIN nomina_periodos p ON p.id = r.periodo_id
       LEFT JOIN nomina_empleados e ON e.id = r.empleado_id AND e.company_id = r.company_id
       LEFT JOIN nomina_puestos pu ON pu.id = e.puesto_id
       LEFT JOIN nomina_registros_patronales rpe ON rpe.id = e.registro_patronal_id
      WHERE r.id = $1 AND r.company_id = $2`,
    [id, companyId]
  );
  if (r.rows.length === 0) throw new ValidationError('Ese recibo no existe en esta empresa');
  const { num_empleado, nombre, estatus, xml_timbrado } = r.rows[0];
  /* El timbrado manda sobre el pre-timbre: una vez sellado, el bueno es ése. */
  return { num_empleado, nombre, estatus, xml: xml_timbrado || xmlPorTimbrar(r.rows[0]) };
}

/**
 * Marca o desmarca el envío por correo de varios recibos.
 *
 * Es una DECISIÓN, no un envío: se marca antes de timbrar y el envío ocurre
 * después. Separarlos permite revisar a quién se le va a mandar sin arriesgar
 * que salga un correo con un recibo que todavía no está bien.
 */
export async function marcarEnvioPorCorreo(
  companyId: string, ids: string[], enviar: boolean
) {
  if (!Array.isArray(ids) || ids.length === 0) {
    throw new ValidationError('No se indicó ningún recibo');
  }
  const r = await query(
    `UPDATE nomina_recibos SET enviar_por_correo = $3
      WHERE company_id = $1 AND id = ANY($2::uuid[])`,
    [companyId, ids, !!enviar]
  );

  /* A quién no se le puede mandar: sin correo en el expediente, marcarlo no
   * sirve de nada y hay que decirlo en vez de dejarlo marcado sin efecto. */
  const sinCorreo = await query<any>(
    `SELECT num_empleado, nombre FROM nomina_recibos
      WHERE company_id = $1 AND id = ANY($2::uuid[])
        AND enviar_por_correo AND (correo IS NULL OR correo = '')`,
    [companyId, ids]
  );

  return { marcados: r.rowCount, sinCorreo: sinCorreo.rows };
}

/**
 * Timbra un recibo de nómina ante el PAC.
 *
 * POR QUÉ ES UN PASO APARTE Y NO PARTE DEL CIERRE
 * Timbrar gasta un timbre y deshacerlo exige una cancelación ante el SAT. El
 * cierre congela los importes y arma el XML —dos cosas reversibles— y aquí se
 * da el paso que no lo es. Separarlos permite revisar cincuenta recibos y
 * timbrar cuarenta y nueve.
 *
 * NO SE TIMBRA DOS VECES
 * Un recibo con UUID ya está en el SAT. Volver a mandarlo generaría un segundo
 * CFDI por el mismo pago, que para el SAT es ingreso duplicado del trabajador y
 * sólo se arregla cancelando. El candado está aquí y no sólo en la pantalla:
 * un doble clic no puede costar una cancelación.
 */
export async function timbrarRecibo(companyId: string, reciboId: string) {
  const r = await query<any>(
    `SELECT r.id, r.num_empleado, r.nombre, r.estatus, r.uuid, r.xml_pretimbre, r.origen,
            r.percepciones, r.deducciones, r.total_otros_pagos, r.subsidio_aplicado, r.neto,
            p.es_asimilados, COALESCE(pu.riesgo_puesto, rpe.clase_riesgo) AS riesgo_puesto
       FROM nomina_recibos r
       JOIN nomina_periodos p ON p.id = r.periodo_id
       LEFT JOIN nomina_empleados e ON e.id = r.empleado_id AND e.company_id = r.company_id
       LEFT JOIN nomina_puestos pu ON pu.id = e.puesto_id
       LEFT JOIN nomina_registros_patronales rpe ON rpe.id = e.registro_patronal_id
      WHERE r.id = $1 AND r.company_id = $2`,
    [reciboId, companyId]
  );
  const recibo = r.rows[0];
  if (!recibo) throw new NotFoundError('No encontré ese recibo');

  if (recibo.uuid) {
    throw new ConflictError(
      `El recibo de ${recibo.nombre} ya está timbrado (UUID ${recibo.uuid}). ` +
      'Para rehacerlo hay que cancelarlo ante el SAT primero.'
    );
  }
  if (!recibo.xml_pretimbre) {
    throw new ValidationError('Ese recibo no tiene XML: vuelve a cerrar el periodo.');
  }

  const subsidio = recibo.origen === 'NEXO' ? Number(recibo.total_otros_pagos) || 0 : 0;
  if (subsidio > 0) {
    throw new ValidationError(
      `El recibo de ${recibo.nombre} se cerró con $${n2(subsidio)} de subsidio al empleo sumados al ` +
      `neto y no se timbró: el SAT pide que el total sea percepciones menos deducciones. ` +
      `Son $${n2(Number(recibo.neto) - subsidio)}, no $${n2(recibo.neto)}.`
    );
  }

  /* Lo que ya se sabe que el SAT va a rechazar se dice aquí, con su motivo, en vez de
   * mandarlo al PAC y devolver su código de error (matriz de errores, nodos-nomina-xml). */
  const { xml, problemas } = xmlYProblemasPorTimbrar(recibo);
  if (problemas.length) {
    throw new ValidationError(
      `El recibo de ${recibo.nombre} no se timbró: ${problemas.join(' ')}`
    );
  }
  const timbre = await pacService.timbrarXml(companyId, xml);
  if (!timbre.success || !timbre.uuid) {
    throw new ValidationError(
      `El PAC no timbró el recibo de ${recibo.nombre}` +
      (timbre.errors?.length ? `: ${timbre.errors.join('; ')}` : '.')
    );
  }

  await query(
    `UPDATE nomina_recibos
        SET estatus      = 'TIMBRADO',
            uuid         = $2,
            xml_timbrado = $3,
            timbrado_at  = NOW()
      WHERE id = $1 AND company_id = $4`,
    [reciboId, timbre.uuid, timbre.xml_stamped || xml, companyId]
  );

  logger.info(`[nómina] recibo de ${recibo.nombre} timbrado — UUID ${timbre.uuid}`);
  return { id: reciboId, uuid: timbre.uuid, nombre: recibo.nombre };
}

/**
 * Timbra varios. Sigue aunque alguno falle.
 *
 * Con cincuenta recibos, que el número doce truene no puede dejar sin timbrar a
 * los treinta y ocho de atrás: cada uno va por su cuenta y al final se dice
 * cuáles pasaron y cuáles no, con su motivo. Lo contrario obligaría a adivinar
 * dónde se quedó y a arriesgar timbrar dos veces los primeros.
 */
export async function timbrarVarios(companyId: string, ids: string[]) {
  const hechos: any[] = [];
  const fallidos: any[] = [];

  for (const id of ids || []) {
    try {
      hechos.push(await timbrarRecibo(companyId, id));
    } catch (e: any) {
      const r = await query<any>(
        `SELECT nombre FROM nomina_recibos WHERE id = $1 AND company_id = $2`,
        [id, companyId]
      );
      fallidos.push({
        id,
        nombre: r.rows[0]?.nombre || id,
        motivo: e?.message || 'Error al timbrar',
      });
    }
  }
  return { timbrados: hechos.length, fallaron: fallidos.length, hechos, fallidos };
}
