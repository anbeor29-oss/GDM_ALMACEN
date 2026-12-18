/**
 * EL CFDI DE RETENCIONES: lectura PURA, sin base de datos ni red.
 *
 * No es un CFDI normal con un nodo de retenciones dentro. Es **otro documento**,
 * con otra raíz y otro esquema: donde un CFDI ordinario trae `<Comprobante>`,
 * éste trae `<Retenciones>`. Por eso el indexador de siempre no lo reconoce —
 * busca `<Comprobante>`, no lo encuentra, y lo descarta en silencio.
 *
 * Se emiten para lo que no cabe en una factura ordinaria: pagos al extranjero,
 * dividendos, intereses, premios, enajenación de acciones, arrendamiento en
 * fideicomiso. Llegan por un canal aparte (`retencionfiel`), y hasta hoy NEXO
 * no los bajaba: un hueco en «respaldamos todos los XML».
 *
 * ══════════════════════════════════════════════════════════════════════════
 * LA TRAMPA DE LAS DOS VERSIONES
 *
 * La 1.0 y la 2.0 no sólo cambian nombres: cambian la CAPITALIZACIÓN de los
 * mismos campos, y un `attr()` sensible a mayúsculas devuelve `null` sin avisar.
 *
 *            │ Retenciones 1.0        │ Retenciones 2.0
 *   ─────────┼────────────────────────┼─────────────────────────
 *   emisor   │ RFCEmisor              │ RfcE
 *   receptor │ RFCRecep               │ RfcR
 *   total    │ montoTotOperacion      │ MontoTotOperacion
 *   retenido │ montoTotRet            │ MontoTotRet
 *   impuesto │ Impuesto               │ ImpuestoRet
 *   monto    │ montoRet               │ MontoRet
 *
 * Fíjese en la minúscula inicial de la 1.0. Si se lee sólo la forma de la 2.0,
 * un documento viejo entra con el **monto retenido en blanco** — y el monto
 * retenido ES el documento. Por eso aquí se buscan las dos formas siempre, y
 * hay prueba y sabotaje que lo fijan.
 * ══════════════════════════════════════════════════════════════════════════
 */

/** Atributo por nombre exacto. Igual que el de `descarga.service`, a propósito:
 *  el XML del SAT distingue mayúsculas y no conviene relajarlo en general. */
function attr(xml: string, nombre: string): string | null {
  const m = new RegExp(`\\b${nombre}\\s*=\\s*"([^"]*)"`).exec(xml);
  return m ? m[1] : null;
}

/** El primero de varios nombres que exista. Así se cubren 1.0 y 2.0 sin
 *  ponerse a adivinar la versión antes de leer. */
function attrAlguno(xml: string, ...nombres: string[]): string | null {
  for (const n of nombres) {
    const v = attr(xml, n);
    if (v != null && v !== '') return v;
  }
  return null;
}

const num = (v: string | null): number | null => (v == null || v === '' ? null : Number(v));

/** La etiqueta de apertura de un nodo, con o sin prefijo de espacio de nombres. */
function nodo(xml: string, nombre: string): string {
  return new RegExp(`<(?:\\w+:)?${nombre}\\b[^>]*>`).exec(xml)?.[0] || '';
}

export interface RetencionLeida {
  uuid: string | null;
  version: string | null;
  /** Clave del tipo de retención del catálogo `c_CveRetenc` (01..25). */
  claveRetencion: string | null;
  folioInterno: string | null;
  fechaExpedicion: string | null;
  fechaTimbrado: string | null;
  rfcEmisor: string | null;
  nombreEmisor: string | null;
  rfcReceptor: string | null;
  nombreReceptor: string | null;
  /** Receptor extranjero: no trae RFC, trae NumRegIdTrib y país. */
  extranjero: boolean;
  numRegIdTrib: string | null;
  /** Periodo que ampara. Una retención cubre un rango, no una fecha. */
  ejercicio: number | null;
  mesInicial: number | null;
  mesFinal: number | null;
  montoTotalOperacion: number | null;
  montoTotalGravado: number | null;
  montoTotalExento: number | null;
  /** EL DATO. Lo que se retuvo y hay que enterar. */
  montoTotalRetenido: number | null;
  impuestos: Array<{ base: number | null; impuesto: string | null; monto: number | null; tipoPago: string | null }>;
}

/**
 * ¿Este XML es un CFDI de retenciones?
 *
 * Se mira la RAÍZ, no el nombre del archivo ni un campo suelto: un CFDI
 * ordinario puede traer nodos `Retencion` dentro (es lo normal cuando a uno le
 * retienen IVA) y no por eso es un comprobante de retenciones. Confundirlos
 * metería facturas normales en la cuenta equivocada.
 */
export function esRetencion(xml: string): boolean {
  if (!xml) return false;
  /* `Retenciones` como ETIQUETA, no como texto suelto, y que no sea el nodo
   * `<Retenciones>` interno de `<Impuestos>` de un CFDI normal: ése nunca es la
   * raíz, así que se exige que no haya `<Comprobante>` en el documento. */
  if (nodo(xml, 'Comprobante')) return false;
  return !!nodo(xml, 'Retenciones');
}

/** Lee un CFDI de retenciones 1.0 o 2.0. Devuelve `null` si no lo es. */
export function leerRetencion(xml: string): RetencionLeida | null {
  if (!esRetencion(xml)) return null;

  const raiz = nodo(xml, 'Retenciones');
  const timbre = nodo(xml, 'TimbreFiscalDigital');
  const emisor = nodo(xml, 'Emisor');
  const periodo = nodo(xml, 'Periodo');
  const totales = nodo(xml, 'Totales');

  /* EL RECEPTOR VA UN NIVEL MÁS ADENTRO. `<Receptor>` sólo dice la
   * nacionalidad; el RFC está en `<Nacional>` o, si es de fuera, en
   * `<Extranjero>` —que no tiene RFC, tiene número de registro fiscal—. */
  const nacional = nodo(xml, 'Nacional');
  const extranjeroNodo = nodo(xml, 'Extranjero');
  const esExtranjero = !nacional && !!extranjeroNodo;
  const receptor = nacional || extranjeroNodo;

  /* TODOS LOS IMPUESTOS, no sólo el primero. Un comprobante puede traer varios
   * renglones de `ImpRetenidos` y quedarse con uno perdería dinero. */
  const impuestos: RetencionLeida['impuestos'] = [];
  const re = /<(?:\w+:)?ImpRetenidos\b[^>]*>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    impuestos.push({
      base: num(attrAlguno(m[0], 'BaseRet', 'baseRet')),
      impuesto: attrAlguno(m[0], 'ImpuestoRet', 'Impuesto', 'impuesto'),
      monto: num(attrAlguno(m[0], 'MontoRet', 'montoRet')),
      tipoPago: attrAlguno(m[0], 'TipoPagoRet', 'tipoPagoRet'),
    });
  }

  return {
    uuid: (attr(timbre, 'UUID') || '').toUpperCase() || null,
    version: attrAlguno(raiz, 'Version', 'version'),
    claveRetencion: attrAlguno(raiz, 'CveRetenc', 'cveRetenc'),
    folioInterno: attrAlguno(raiz, 'FolioInt', 'folioInt'),
    fechaExpedicion: attrAlguno(raiz, 'FechaExp', 'fechaExp'),
    fechaTimbrado: attr(timbre, 'FechaTimbrado'),

    rfcEmisor: attrAlguno(emisor, 'RfcE', 'RFCEmisor', 'rfcE'),
    nombreEmisor: attrAlguno(emisor, 'NomDenRazSocE', 'nomDenRazSocE'),

    rfcReceptor: attrAlguno(receptor, 'RfcR', 'RFCRecep', 'rfcR'),
    nombreReceptor: attrAlguno(receptor, 'NomDenRazSocR', 'NomDenRazSocR', 'nomDenRazSocR'),
    extranjero: esExtranjero,
    numRegIdTrib: attrAlguno(receptor, 'NumRegIdTribR', 'NumRegIdTrib'),

    ejercicio: num(attrAlguno(periodo, 'Ejerc', 'ejerc')),
    mesInicial: num(attrAlguno(periodo, 'MesIni', 'mesIni')),
    mesFinal: num(attrAlguno(periodo, 'MesFin', 'mesFin')),

    montoTotalOperacion: num(attrAlguno(totales, 'MontoTotOperacion', 'montoTotOperacion')),
    montoTotalGravado: num(attrAlguno(totales, 'MontoTotGrav', 'montoTotGrav')),
    montoTotalExento: num(attrAlguno(totales, 'MontoTotExent', 'montoTotExent')),
    montoTotalRetenido: num(attrAlguno(totales, 'MontoTotRet', 'montoTotRet')),
    impuestos,
  };
}

/**
 * La FECHA con la que entra a la contabilidad.
 *
 * Una retención ampara un PERIODO (mes inicial a mes final de un ejercicio), no
 * un día. Pero la bóveda y el calendario fiscal necesitan una fecha, y la que
 * corresponde es la de expedición: es cuando se timbró y cuando el SAT la
 * reconoce. El periodo se guarda aparte, que para eso están sus campos.
 */
export function fechaDeRetencion(r: RetencionLeida): string | null {
  return r.fechaExpedicion || r.fechaTimbrado || null;
}
