/**
 * Conceptos de nómina para la póliza de pasivo (PLAN_CONTABILIDAD §2.4 F/G).
 *
 * La póliza de nómina no se calcula: los importes ya los da el motor. Sólo hay
 * que COLOCAR cada concepto en su cuenta. Este catálogo es la lista de conceptos
 * —percepciones, deducciones y las provisiones patronales— a los que el usuario
 * les asigna cuenta; con eso la póliza sale exacta.
 *
 *   Percepciones  → CARGO a gasto (601.xx)
 *   Deducciones   → ABONO a pasivo (retención al trabajador: 216.xx / 205)
 *   Neto          → ABONO a 210.01 provisión de sueldos por pagar
 *   Provisiones patronales → CARGO gasto (601.26-29) y ABONO pasivo (211/212)
 *
 * Las claves de percepción/deducción son las del c_TipoPercepcion /
 * c_TipoDeduccion del Anexo 20 (las mismas que el motor y el recibo usan). Las
 * provisiones y el neto llevan clave interna porque no vienen en el CFDI. La
 * `sugerida` es sólo una pista del agrupador SAT; la cuenta la fija el usuario.
 */
import { ASIMILADO, esInfonavit } from './claves-sat';

export type GrupoConcepto = 'PERCEPCION' | 'DEDUCCION' | 'NETO' | 'PROVISION';

export interface ConceptoNomina {
  grupo: GrupoConcepto;
  clave: string;
  nombre: string;
  lado: 'cargo' | 'abono';
  sugerida: string;      // '' = no hay una que proponer: la elige el usuario
  /** No toda empresa lo usa: no cuenta como pendiente mientras no tenga cuenta. La
   *  póliza sí lo pide si un recibo lo trae. */
  opcional?: true;
}

/**
 * Con qué clave se busca aquí un concepto del recibo.
 *
 * El nombre del concepto hace falta por el seguro de daños del INFONAVIT: se timbra en
 * la 004 «Otros», pero se le debe al INFONAVIT igual que su crédito y va a su cuenta.
 */
export const claveDeConcepto = (grupo: string, clave: string, concepto?: string | null): string => {
  if (grupo !== 'DEDUCCION') return clave;
  if (esInfonavit({ clave, concepto })) return 'INFONAVIT';
  return clave === '011' ? 'FONACOT' : clave;
};

/** Adónde va lo que no tiene concepto propio (p. ej. una nómina traída de otro sistema):
 *  así ninguna póliza se atora por una clave a la que nadie puede ponerle cuenta. */
export const CONCEPTO_RESPALDO = { PERCEPCION: '038', DEDUCCION: '004' } as const;

export const CONCEPTOS_NOMINA: ConceptoNomina[] = [
  /* ── Percepciones (cargo → gasto 601.xx) ── */
  { grupo: 'PERCEPCION', clave: '001', nombre: 'Sueldos, salarios, rayas y jornales', lado: 'cargo', sugerida: '601.01' },
  { grupo: 'PERCEPCION', clave: '019', nombre: 'Horas extra', lado: 'cargo', sugerida: '601.01' },
  { grupo: 'PERCEPCION', clave: '020', nombre: 'Prima dominical', lado: 'cargo', sugerida: '601.01' },
  { grupo: 'PERCEPCION', clave: '054', nombre: 'Días de descanso laborados', lado: 'cargo', sugerida: '601.09', opcional: true },
  { grupo: 'PERCEPCION', clave: '055', nombre: 'Días de descanso obligatorios laborados', lado: 'cargo', sugerida: '601.09', opcional: true },
  { grupo: 'PERCEPCION', clave: '021', nombre: 'Prima vacacional', lado: 'cargo', sugerida: '601.07' },
  { grupo: 'PERCEPCION', clave: '002', nombre: 'Gratificación anual (aguinaldo)', lado: 'cargo', sugerida: '601.12' },
  { grupo: 'PERCEPCION', clave: '003', nombre: 'Participación de utilidades (PTU)', lado: 'cargo', sugerida: '601.21' },
  { grupo: 'PERCEPCION', clave: '010', nombre: 'Premios por puntualidad', lado: 'cargo', sugerida: '601.01' },
  { grupo: 'PERCEPCION', clave: '038', nombre: 'Otros ingresos por salarios (bonos, gratificaciones)', lado: 'cargo', sugerida: '601.01' },
  { grupo: 'PERCEPCION', clave: '029', nombre: 'Vales de despensa', lado: 'cargo', sugerida: '601.15' },
  { grupo: 'PERCEPCION', clave: '028', nombre: 'Comisiones', lado: 'cargo', sugerida: '601.01' },
  { grupo: 'PERCEPCION', clave: '022', nombre: 'Prima por antigüedad', lado: 'cargo', sugerida: '601.11' },
  { grupo: 'PERCEPCION', clave: '023', nombre: 'Pagos por separación (finiquito)', lado: 'cargo', sugerida: '601.13' },
  { grupo: 'PERCEPCION', clave: '025', nombre: 'Indemnizaciones', lado: 'cargo', sugerida: '601.13' },
  { grupo: 'PERCEPCION', clave: '049', nombre: 'Premios de asistencia', lado: 'cargo', sugerida: '601.04' },
  { grupo: 'PERCEPCION', clave: '050', nombre: 'Viáticos', lado: 'cargo', sugerida: '601.49' },
  { grupo: 'PERCEPCION', clave: '004', nombre: 'Reembolso de gastos médicos, dentales y hospitalarios', lado: 'cargo', sugerida: '601.17', opcional: true },
  { grupo: 'PERCEPCION', clave: '005', nombre: 'Fondo de ahorro (aportación de la empresa)', lado: 'cargo', sugerida: '601.19', opcional: true },
  { grupo: 'PERCEPCION', clave: '006', nombre: 'Caja de ahorro (aportación de la empresa)', lado: 'cargo', sugerida: '601.19', opcional: true },
  { grupo: 'PERCEPCION', clave: '013', nombre: 'Cuotas sindicales pagadas por el patrón', lado: 'cargo', sugerida: '601.20', opcional: true },
  { grupo: 'PERCEPCION', clave: '024', nombre: 'Seguro de retiro', lado: 'cargo', sugerida: '601.23', opcional: true },
  { grupo: 'PERCEPCION', clave: '011', nombre: 'Prima de seguro de vida', lado: 'cargo', sugerida: '601.23', opcional: true },
  { grupo: 'PERCEPCION', clave: '012', nombre: 'Seguro de gastos médicos mayores', lado: 'cargo', sugerida: '601.17', opcional: true },
  { grupo: 'PERCEPCION', clave: '014', nombre: 'Subsidios por incapacidad', lado: 'cargo', sugerida: '601.25', opcional: true },
  { grupo: 'PERCEPCION', clave: '015', nombre: 'Becas para trabajadores y/o hijos', lado: 'cargo', sugerida: '601.23', opcional: true },
  { grupo: 'PERCEPCION', clave: '034', nombre: 'Ayuda para artículos escolares', lado: 'cargo', sugerida: '601.23', opcional: true },
  { grupo: 'PERCEPCION', clave: '035', nombre: 'Ayuda para anteojos', lado: 'cargo', sugerida: '601.23', opcional: true },
  { grupo: 'PERCEPCION', clave: '036', nombre: 'Ayuda para transporte', lado: 'cargo', sugerida: '601.16', opcional: true },
  { grupo: 'PERCEPCION', clave: '037', nombre: 'Ayuda para gastos de funeral', lado: 'cargo', sugerida: '601.18', opcional: true },
  { grupo: 'PERCEPCION', clave: '039', nombre: 'Jubilaciones, pensiones o haberes de retiro en una exhibición', lado: 'cargo', sugerida: '601.25', opcional: true },
  { grupo: 'PERCEPCION', clave: '044', nombre: 'Jubilaciones, pensiones o haberes de retiro en parcialidades', lado: 'cargo', sugerida: '601.25', opcional: true },
  { grupo: 'PERCEPCION', clave: '047', nombre: 'Alimentación', lado: 'cargo', sugerida: '601.25', opcional: true },
  { grupo: 'PERCEPCION', clave: '048', nombre: 'Habitación', lado: 'cargo', sugerida: '601.25', opcional: true },
  { grupo: 'PERCEPCION', clave: ASIMILADO.clave, nombre: ASIMILADO.nombre, lado: 'cargo', sugerida: '601.31', opcional: true },
  /* NEXO ya no lo genera: desde el decreto de 2024 el subsidio baja el ISR y no se
   * entrega. Lo traen los recibos viejos y los importados de otros sistemas. */
  { grupo: 'PERCEPCION', clave: 'SUBSIDIO', nombre: 'Subsidio al empleo por aplicar', lado: 'cargo', sugerida: '110.01', opcional: true },

  /* ── Deducciones (abono → pasivo por retención al trabajador) ── */
  { grupo: 'DEDUCCION', clave: '002', nombre: 'ISR retenido por sueldos', lado: 'abono', sugerida: '216.02' },
  { grupo: 'DEDUCCION', clave: '001', nombre: 'Retención de IMSS (obrero)', lado: 'abono', sugerida: '216.01' },
  { grupo: 'DEDUCCION', clave: 'INFONAVIT', nombre: 'INFONAVIT: crédito y seguro de daños (descuento al trabajador)', lado: 'abono', sugerida: '211.03' },
  { grupo: 'DEDUCCION', clave: 'FONACOT', nombre: 'FONACOT (descuento al trabajador)', lado: 'abono', sugerida: '213.01' },
  { grupo: 'DEDUCCION', clave: '007', nombre: 'Pensión alimenticia', lado: 'abono', sugerida: '213.02' },
  /* Faltas e incapacidades no se le deben a nadie: bajan el mismo gasto de sueldos. */
  { grupo: 'DEDUCCION', clave: '020', nombre: 'Faltas y retardos (ausencias)', lado: 'abono', sugerida: '601.01', opcional: true },
  { grupo: 'DEDUCCION', clave: '006', nombre: 'Descuento por incapacidad', lado: 'abono', sugerida: '601.01' },
  { grupo: 'DEDUCCION', clave: '018', nombre: 'Cuota a caja de ahorro o cooperativa (del trabajador)', lado: 'abono', sugerida: '', opcional: true },
  { grupo: 'DEDUCCION', clave: '012', nombre: 'Anticipo de salarios / préstamos', lado: 'abono', sugerida: '', opcional: true },
  { grupo: 'DEDUCCION', clave: '017', nombre: 'Adquisición de artículos de la empresa', lado: 'abono', sugerida: '', opcional: true },
  { grupo: 'DEDUCCION', clave: '019', nombre: 'Cuotas sindicales (retenidas al trabajador)', lado: 'abono', sugerida: '', opcional: true },
  { grupo: 'DEDUCCION', clave: '013', nombre: 'Pagos hechos con exceso al trabajador', lado: 'abono', sugerida: '', opcional: true },
  { grupo: 'DEDUCCION', clave: '016', nombre: 'Descuento por daños o averías', lado: 'abono', sugerida: '', opcional: true },
  { grupo: 'DEDUCCION', clave: '008', nombre: 'Renta', lado: 'abono', sugerida: '', opcional: true },
  { grupo: 'DEDUCCION', clave: '004', nombre: 'Otros descuentos', lado: 'abono', sugerida: '216.99' },

  /* ── Neto ── */
  { grupo: 'NETO', clave: 'NETO', nombre: 'Neto por pagar (provisión de sueldos)', lado: 'abono', sugerida: '210.01' },

  /* ── Provisiones patronales (cargo gasto + abono pasivo) ── */
  { grupo: 'PROVISION', clave: 'IMSS_PAT_G', nombre: 'Cuotas IMSS patronal — gasto', lado: 'cargo', sugerida: '601.26' },
  { grupo: 'PROVISION', clave: 'IMSS_PAT_P', nombre: 'Cuotas IMSS patronal — provisión', lado: 'abono', sugerida: '211.01' },
  { grupo: 'PROVISION', clave: 'RCV_G', nombre: 'RCV / SAR patronal — gasto', lado: 'cargo', sugerida: '601.28' },
  { grupo: 'PROVISION', clave: 'RCV_P', nombre: 'RCV / SAR — provisión', lado: 'abono', sugerida: '211.02' },
  { grupo: 'PROVISION', clave: 'INFO_G', nombre: 'INFONAVIT patronal — gasto', lado: 'cargo', sugerida: '601.27' },
  { grupo: 'PROVISION', clave: 'INFO_P', nombre: 'INFONAVIT patronal — provisión', lado: 'abono', sugerida: '211.03' },
  { grupo: 'PROVISION', clave: 'ISN_G', nombre: 'Impuesto sobre nómina — gasto', lado: 'cargo', sugerida: '601.29' },
  { grupo: 'PROVISION', clave: 'ISN_P', nombre: 'Impuesto sobre nómina — provisión', lado: 'abono', sugerida: '212.01' },
];
