/**
 * nodos-nomina-xml — los nodos del complemento de Nómina 1.2 que dependen de
 * QUÉ se pagó, y la lista de lo que impide timbrar.
 *
 * DE DÓNDE SALE CADA REGLA
 * Las fuentes son tres documentos del SAT, todos bajados el 28/12/2026 de la
 * pestaña «Información especializada» del portal:
 *   · la guía de llenado del CFDI de nómina (133 págs., revisión del 16/01/2026);
 *   · la matriz de errores, revisión E (los códigos NOMnn citados abajo);
 *   · el esquema nomina12.xsd, que fija el ORDEN de los nodos:
 *       Percepciones (Percepcion [HorasExtra*]* , JubilacionPensionRetiro?,
 *       SeparacionIndemnizacion?), Deducciones, OtrosPagos, Incapacidades.
 *
 * LOS TOTALES (lo que estaba mal hasta el 28/12/2026)
 *   TotalSueldos ............ todo menos 022, 023, 025, 039 y 044 (NOM70)
 *   TotalSeparacion... ...... 022, 023 y 025 (NOM71)
 *   TotalJubilacion... ...... 039 y 044 (NOM72)
 *   TotalPercepciones ....... la suma de los tres (NOM37). Antes se escribía
 *                             sólo TotalSueldos, y una liquidación salía con
 *                             percepciones de menos.
 *   SubTotal/ValorUnitario .. TotalPercepciones + TotalOtrosPagos (NOM20/21)
 *   Descuento ............... TotalDeducciones (NOM22)
 *
 * EL SUBSIDIO AL EMPLEO
 * Con el decreto del DOF 01/05/2024 no se entrega en efectivo. El SAT pide en
 * sus preguntas frecuentes (pregunta 830) registrarlo así: OtroPago 002,
 * Concepto «Subsidio para el empleo del Decreto que otorga el subsidio para el
 * empleo (DOF 1 de mayo de 2024)», Importe 0 y SubsidioCausado con lo calculado
 * conforme al artículo segundo del decreto. Para el régimen 02 (sueldos) el nodo
 * va SIEMPRE, aunque el causado sea cero (NOM105); para cualquier otro régimen
 * no debe ir (NOM106).
 *
 * Este módulo no consulta la base: recibe el recibo ya calculado y devuelve
 * texto. Así se prueba sin base y no se desalinea con el motor.
 */

/**
 * Lo que el complemento pide ADEMÁS del importe, según el concepto. Viaja desde
 * la captura, pasa por el motor sin tocar el cálculo y se guarda con la
 * percepción o la deducción en el recibo, de donde sale al XML.
 *
 *   019 horas extra ......... `horasExtra`: un renglón por tipo (01 dobles,
 *                             02 triples, 03 simples) con días, horas e importe.
 *   014 subsidio por incap. . `incapacidad` con días y tipo
 *   006 descuento por incap.  `incapacidad` con el tipo (los días, en `dias`)
 *   044 jubilación en parc. . `montoDiario` (si no, importe ÷ días pagados)
 *   022/023/025 separación .. `aniosServicio`, `ultimoSueldoMensual` (si no, se
 *                             calculan con la fecha de ingreso y el salario)
 */
export interface DetalleSat {
  horasExtra?: Array<{ dias: number; tipoHoras: string; horas: number; importe: number }>;
  incapacidad?: { dias?: number; tipoIncapacidad: string };
  montoDiario?: number;
  aniosServicio?: number;
  ultimoSueldoMensual?: number;
}

/* ── Formato ── */

/** Escapa lo que va dentro de un atributo XML. */
export const xAttr = (v: any): string =>
  String(v ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const n2 = (v: any) => (Math.round((Number(v) || 0) * 100) / 100).toFixed(2);
const r2 = (v: number) => Math.round(v * 100) / 100;
const suma = (l: any[], campo: string) => r2(l.reduce((a, p) => a + (Number(p[campo]) || 0), 0));

/* ── Claves que cambian de bloque ── */

export const CLAVES_SEPARACION = ['022', '023', '025'];
export const CLAVES_JUBILACION = ['039', '044'];

/** c_TipoHoras, c_TipoIncapacidad: catálogo de nómina del SAT. */
export const TIPO_HORAS: Record<string, string> = { '01': 'Dobles', '02': 'Triples', '03': 'Simples' };
export const TIPO_INCAPACIDAD: Record<string, string> = {
  '01': 'Riesgo de trabajo',
  '02': 'Enfermedad en general',
  '03': 'Maternidad',
  '04': 'Licencia por cuidados médicos de hijos diagnosticados con cáncer',
};

/** Texto que el SAT pide en el Concepto del OtroPago 002 (pregunta frecuente 830). */
export const CONCEPTO_SUBSIDIO_2024 =
  'Subsidio para el empleo del Decreto que otorga el subsidio para el empleo (DOF 1 de mayo de 2024)';

/* ── Fechas ── */

function aFecha(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''));
  if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
}

/** Días naturales entre dos fechas AAAA-MM-DD (sin zona horaria: son fechas fiscales). */
function diasEntre(desde: string, hasta: string): number | null {
  const a = aFecha(desde), b = aFecha(hasta);
  if (!a || !b) return null;
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

/**
 * Antigüedad del Receptor en SEMANAS: P{n}W.
 *
 * La matriz (NOM54) admite las semanas si no pasan de (días transcurridos entre
 * el inicio de la relación y la FechaFinalPago, más uno) ÷ 7. Se trunca, así que
 * nunca se pasa. Con menos de una semana el patrón de semanas no sirve (pide
 * empezar en 1) y se usa el de días, P{d}D, que la guía pone de ejemplo
 * («Antigüedad= P20D»).
 */
export function antiguedadSat(fechaIngreso: string, fechaFinalPago: string): string | null {
  const d = diasEntre(fechaIngreso, fechaFinalPago);
  if (d === null || d < 0) return null;
  const semanas = Math.floor((d + 1) / 7);
  return semanas >= 1 ? `P${semanas}W` : `P${d + 1}D`;
}

/**
 * NumAñosServicio de la separación, con la regla de la guía:
 * «toda fracción de más de 6 meses se considera un año completo», la de hasta 6
 * meses no cuenta, y de 1 día a 6 meses es 0.
 */
export function aniosServicioSat(fechaIngreso: string, fechaFin: string): number | null {
  const a = aFecha(fechaIngreso), b = aFecha(fechaFin);
  if (!a || !b || b < a) return null;
  let anios = b.getUTCFullYear() - a.getUTCFullYear();
  const aniversario = new Date(Date.UTC(a.getUTCFullYear() + anios, a.getUTCMonth(), a.getUTCDate()));
  if (aniversario > b) anios--;
  const ultimo = new Date(Date.UTC(a.getUTCFullYear() + anios, a.getUTCMonth(), a.getUTCDate()));
  const seisMeses = new Date(Date.UTC(ultimo.getUTCFullYear(), ultimo.getUTCMonth() + 6, ultimo.getUTCDate()));
  return b > seisMeses ? anios + 1 : anios;
}

/* ── Lo que entra ── */

export interface PercepcionXml {
  clave: string; concepto: string;
  gravado: number; exento: number; importe: number;
  detalle?: DetalleSat;
}
export interface DeduccionXml {
  clave: string; concepto: string; importe: number;
  dias?: number;
  detalle?: DetalleSat;
}

export interface DatosNodos {
  percepciones: PercepcionXml[];
  deducciones: DeduccionXml[];
  /** c_TipoRegimen del receptor. '02' = sueldos. */
  tipoRegimen: string;
  /** Subsidio causado del periodo (NO entregado). */
  subsidioCausado: number;
  numDiasPagados: number;
  fechaFinalPago: string;
  fechaIngreso?: string | null;
  /** Para el último sueldo mensual ordinario cuando no se capturó. */
  salarioDiario?: number | null;
}

export interface NodosNomina {
  /** null = el atributo no va (NOM36 / NOM38). */
  totalPercepciones: number | null;
  totalDeducciones: number | null;
  totalOtrosPagos: number | null;
  /** Concepto.ValorUnitario, Concepto.Importe y Comprobante.SubTotal. */
  subTotal: number;
  /** Concepto.Descuento y Comprobante.Descuento. */
  descuento: number;
  total: number;
  xmlPercepciones: string;
  xmlDeducciones: string;
  xmlOtrosPagos: string;
  xmlIncapacidades: string;
  /** Lo que impide timbrar este recibo, en palabras de quien lo captura. */
  problemas: string[];
}

const S = '      ';     // sangría de los hijos de <nomina12:Nomina>

/**
 * Arma Percepciones, Deducciones, OtrosPagos e Incapacidades.
 */
export function armarNodosNomina(d: DatosNodos): NodosNomina {
  const problemas: string[] = [];
  const percepciones = (d.percepciones || []).filter((p) => Number(p.importe) > 0);
  const deducciones = (d.deducciones || []).filter((x) => Number(x.importe) > 0);

  /* ════════ Percepciones ════════ */
  const sep = percepciones.filter((p) => CLAVES_SEPARACION.includes(p.clave));
  const jub = percepciones.filter((p) => CLAVES_JUBILACION.includes(p.clave));
  const sueldos = percepciones.filter(
    (p) => !CLAVES_SEPARACION.includes(p.clave) && !CLAVES_JUBILACION.includes(p.clave)
  );

  /* Cada total es gravado + exento de sus claves (NOM70-72), no el importe: si
   * alguno viniera descuadrado, el total sigue lo que dicen los atributos. */
  const tot = (l: PercepcionXml[]) => r2(suma(l, 'gravado') + suma(l, 'exento'));
  const totalSueldos = tot(sueldos);
  const totalSeparacion = tot(sep);
  const totalJubilacion = tot(jub);
  const totalGravado = suma(percepciones, 'gravado');
  const totalExento = suma(percepciones, 'exento');

  const nodoPercepcion = (p: PercepcionXml): string => {
    const abre =
      `${S}  <nomina12:Percepcion TipoPercepcion="${xAttr(p.clave)}" Clave="P${xAttr(p.clave)}" ` +
      `Concepto="${xAttr(p.concepto)}" ImporteGravado="${n2(p.gravado)}" ImporteExento="${n2(p.exento)}"`;

    if (p.clave !== '019') return `${abre}/>`;

    /* NOM84: la 019 lleva su HorasExtra. Un renglón por tipo de hora. */
    const horas = (p.detalle?.horasExtra || []).filter((h) => Number(h.importe) > 0 || Number(h.horas) > 0);
    if (horas.length === 0) {
      problemas.push(
        'Horas extra (019) sin el desglose que pide el SAT: días, tipo (dobles/triples) y horas.'
      );
      return `${abre}/>`;
    }
    const hijos: string[] = [];
    for (const h of horas) {
      const dias = Math.round(Number(h.dias) || 0);
      const nh = Math.round(Number(h.horas) || 0);   // la guía: horas enteras, redondeadas
      if (!TIPO_HORAS[h.tipoHoras]) problemas.push(`Horas extra: el tipo «${h.tipoHoras}» no está en el catálogo c_TipoHoras.`);
      if (dias < 1) problemas.push('Horas extra: falta el número de días en que se trabajaron.');
      if (nh < 1) problemas.push('Horas extra: falta el número de horas.');
      hijos.push(
        `${S}    <nomina12:HorasExtra Dias="${dias}" TipoHoras="${xAttr(h.tipoHoras)}" ` +
        `HorasExtra="${nh}" ImportePagado="${n2(h.importe)}"/>`
      );
    }
    const pagado = suma(horas, 'importe');
    if (Math.abs(pagado - r2(Number(p.importe))) > 0.01) {
      problemas.push(
        `Horas extra: el desglose suma ${n2(pagado)} y la percepción es de ${n2(p.importe)}.`
      );
    }
    return `${abre}>\n${hijos.join('\n')}\n${S}  </nomina12:Percepcion>`;
  };

  let xmlPercepciones = '';
  if (percepciones.length > 0) {
    const attrs = [
      sueldos.length ? `TotalSueldos="${n2(totalSueldos)}"` : '',
      sep.length ? `TotalSeparacionIndemnizacion="${n2(totalSeparacion)}"` : '',
      jub.length ? `TotalJubilacionPensionRetiro="${n2(totalJubilacion)}"` : '',
      `TotalGravado="${n2(totalGravado)}"`,
      `TotalExento="${n2(totalExento)}"`,
    ].filter(Boolean).join(' ');

    const hijos = percepciones.map(nodoPercepcion);

    /* ── JubilacionPensionRetiro (NOM79-81, 89-90) ── */
    if (jub.length) {
      const una = jub.filter((p) => p.clave === '039');
      const parc = jub.filter((p) => p.clave === '044');
      /* Art. 96 LISR, sexto párrafo, y la guía: en el pago provisional el
       * acumulable es el ingreso del periodo; el no acumulable sólo existe en
       * el cálculo anual. Se toma lo GRAVADO: lo exento no se acumula. */
      const acumulable = suma(jub, 'gravado');
      if (una.length && parc.length) {
        problemas.push(
          'Jubilación: un mismo recibo no puede traer la 039 (una exhibición) y la 044 ' +
          '(parcialidades). El SAT pide una u otra (NOM80 y NOM81).'
        );
      }
      if (una.length) {
        hijos.push(
          `${S}  <nomina12:JubilacionPensionRetiro TotalUnaExhibicion="${n2(tot(una))}" ` +
          `IngresoAcumulable="${n2(acumulable)}" IngresoNoAcumulable="0.00"/>`
        );
      } else {
        const capturado = parc.map((p) => Number(p.detalle?.montoDiario)).find((v) => v > 0);
        const dias = Number(d.numDiasPagados) || 0;
        const montoDiario = capturado || (dias > 0 ? r2(tot(parc) / dias) : 0);
        if (!(montoDiario > 0)) problemas.push('Jubilación en parcialidades (044): falta el monto diario.');
        hijos.push(
          `${S}  <nomina12:JubilacionPensionRetiro TotalParcialidad="${n2(tot(parc))}" ` +
          `MontoDiario="${n2(montoDiario)}" ` +
          `IngresoAcumulable="${n2(acumulable)}" IngresoNoAcumulable="0.00"/>`
        );
      }
    }

    /* ── SeparacionIndemnizacion (NOM78) ── */
    if (sep.length) {
      const capAnios = sep.map((p) => p.detalle?.aniosServicio).find((v) => v !== undefined && v !== null);
      const anios = capAnios !== undefined
        ? Math.round(Number(capAnios))
        : (d.fechaIngreso ? aniosServicioSat(d.fechaIngreso, d.fechaFinalPago) : null);
      if (anios === null || !Number.isFinite(anios) || anios < 0) {
        problemas.push(
          'Separación o indemnización: no se pudieron contar los años de servicio ' +
          '(falta la fecha de ingreso del trabajador).'
        );
      }
      const capSueldo = sep.map((p) => Number(p.detalle?.ultimoSueldoMensual)).find((v) => v > 0);
      /* Art. 95 LISR: último sueldo mensual ORDINARIO. Sin captura se toma el
       * salario diario × 30, que es el sueldo mensual de la LFT (Art. 89). */
      const ultimo = capSueldo || r2((Number(d.salarioDiario) || 0) * 30);
      if (!(ultimo > 0)) {
        problemas.push('Separación o indemnización: falta el último sueldo mensual ordinario.');
      }
      hijos.push(
        `${S}  <nomina12:SeparacionIndemnizacion TotalPagado="${n2(totalSeparacion)}" ` +
        `NumAñosServicio="${anios ?? 0}" UltimoSueldoMensOrd="${n2(ultimo)}" ` +
        `IngresoAcumulable="${n2(suma(sep, 'gravado'))}" IngresoNoAcumulable="0.00"/>`
      );
    }

    xmlPercepciones =
      `${S}<nomina12:Percepciones ${attrs}>\n${hijos.join('\n')}\n${S}</nomina12:Percepciones>`;
  }

  /* 038 siempre con exento cero (NOM109). */
  if (percepciones.some((p) => p.clave === '038' && Number(p.exento) !== 0)) {
    problemas.push('La percepción 038 (otros ingresos por salarios) no admite parte exenta (NOM109).');
  }

  /* ════════ Deducciones ════════ */
  const isr = deducciones.filter((x) => x.clave === '002');
  const otras = deducciones.filter((x) => x.clave !== '002');
  const totalImpuestos = suma(isr, 'importe');
  const totalOtras = suma(otras, 'importe');

  let xmlDeducciones = '';
  let totalDeducciones: number | null = null;
  if (deducciones.length > 0) {
    totalDeducciones = r2(totalImpuestos + totalOtras);   // NOM39
    const attrs = [
      otras.length ? `TotalOtrasDeducciones="${n2(totalOtras)}"` : '',
      isr.length ? `TotalImpuestosRetenidos="${n2(totalImpuestos)}"` : '',   // NOM91-92
    ].filter(Boolean).join(' ');
    const hijos = deducciones.map((x) =>
      `${S}  <nomina12:Deduccion TipoDeduccion="${xAttr(x.clave)}" Clave="D${xAttr(x.clave)}" ` +
      `Concepto="${xAttr(x.concepto)}" Importe="${n2(x.importe)}"/>`
    );
    xmlDeducciones = `${S}<nomina12:Deducciones ${attrs}>\n${hijos.join('\n')}\n${S}</nomina12:Deducciones>`;
  }

  /* ════════ OtrosPagos ════════ */
  let xmlOtrosPagos = '';
  let totalOtrosPagos: number | null = null;
  if (String(d.tipoRegimen) === '02') {
    const causado = r2(Math.max(0, Number(d.subsidioCausado) || 0));
    /* Topes de la matriz: 628.00 hasta 31 días (NOM101), 20.66 por día arriba
     * de eso (NOM108). Pasarse no es un error de redondeo: es un causado mal
     * calculado, y el PAC lo rechaza. */
    const dias = Number(d.numDiasPagados) || 0;
    const tope = dias > 31 ? r2(20.66 * dias) : 628;
    if (causado > tope) {
      problemas.push(
        `Subsidio causado de ${n2(causado)} rebasa el tope del SAT para ${dias} días (${n2(tope)}).`
      );
    }
    totalOtrosPagos = 0;
    xmlOtrosPagos =
      `${S}<nomina12:OtrosPagos>\n` +
      `${S}  <nomina12:OtroPago TipoOtroPago="002" Clave="OP002" ` +
      `Concepto="${xAttr(CONCEPTO_SUBSIDIO_2024)}" Importe="0.00">\n` +
      `${S}    <nomina12:SubsidioAlEmpleo SubsidioCausado="${n2(causado)}"/>\n` +
      `${S}  </nomina12:OtroPago>\n` +
      `${S}</nomina12:OtrosPagos>`;
  }

  /* ════════ Incapacidades (NOM86-87, 94-95) ════════ */
  const p014 = percepciones.filter((p) => p.clave === '014');
  const d006 = deducciones.filter((x) => x.clave === '006');
  let xmlIncapacidades = '';
  if (p014.length || d006.length) {
    /* El nodo es uno y lo leen las dos reglas: la suma de ImporteMonetario debe
     * dar la percepción 014 (NOM87) y también la deducción 006 (NOM95). Con
     * las dos en el mismo recibo, sólo cuadra si son iguales. */
    if (p014.length && d006.length && Math.abs(tot(p014) - suma(d006, 'importe')) > 0.01) {
      problemas.push(
        'Incapacidad: el recibo trae el pago 014 y el descuento 006 por importes distintos, ' +
        'y el SAT pide que el nodo Incapacidades cuadre con los dos. Van en recibos separados.'
      );
    }
    const fuente = d006.length
      ? d006.map((x) => ({
          dias: Number(x.detalle?.incapacidad?.dias ?? x.dias),
          tipo: x.detalle?.incapacidad?.tipoIncapacidad,
          importe: Number(x.importe),
        }))
      : p014.map((p) => ({
          dias: Number(p.detalle?.incapacidad?.dias),
          tipo: p.detalle?.incapacidad?.tipoIncapacidad,
          importe: r2((Number(p.gravado) || 0) + (Number(p.exento) || 0)),
        }));
    const hijos: string[] = [];
    for (const f of fuente) {
      const dias = Math.round(f.dias || 0);
      if (!f.tipo || !TIPO_INCAPACIDAD[f.tipo]) {
        problemas.push(
          'Incapacidad sin tipo: el SAT pide si fue riesgo de trabajo, enfermedad general, ' +
          'maternidad o licencia por hijo con cáncer.'
        );
      }
      if (dias < 1) problemas.push('Incapacidad: faltan los días de incapacidad.');
      hijos.push(
        `${S}  <nomina12:Incapacidad DiasIncapacidad="${dias}" TipoIncapacidad="${xAttr(f.tipo || '')}" ` +
        `ImporteMonetario="${n2(f.importe)}"/>`
      );
    }
    xmlIncapacidades = `${S}<nomina12:Incapacidades>\n${hijos.join('\n')}\n${S}</nomina12:Incapacidades>`;
  }

  const totalPercepciones = percepciones.length
    ? r2(totalSueldos + totalSeparacion + totalJubilacion)   // NOM37
    : null;

  if (totalPercepciones === null && totalOtrosPagos === null) {
    problemas.push('El recibo no trae percepciones ni otros pagos: el SAT no admite un CFDI de nómina vacío (NOM31).');
  }

  const subTotal = r2((totalPercepciones || 0) + (totalOtrosPagos || 0));
  const descuento = totalDeducciones || 0;

  return {
    totalPercepciones,
    totalDeducciones,
    totalOtrosPagos,
    subTotal,
    descuento,
    total: r2(subTotal - descuento),
    xmlPercepciones,
    xmlDeducciones,
    xmlOtrosPagos,
    xmlIncapacidades,
    problemas: [...new Set(problemas)],
  };
}
