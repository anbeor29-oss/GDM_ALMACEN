/**
 * Catálogos OFICIALES del complemento de nómina 1.2 del SAT (Anexo 20).
 *
 * FUENTE: `cat_Nomina.xls` publicado por el SAT en la página del complemento de
 * nómina (sat.gob.mx/portal/public/tramites/complemento-de-nomina), bajado el
 * 28/12/2026:
 *   c_TipoPercepcion  versión 2, revisión 4, publicada el 12/06/2026 — 48 claves.
 *   c_TipoDeduccion   versión 4, revisión 4, publicada el 12/06/2026.
 *
 * Para qué está aquí: hasta el 28/12/2026 el motor usaba claves PROPIAS que en el
 * catálogo del SAT significan otra cosa (la 015 se mandaba como «vales de despensa»
 * y para el SAT es «becas»; la 040 ni siquiera existe). Este archivo es la lista
 * contra la que `claves-sat.test.ts` revisa cada concepto del motor: si alguien
 * agrega uno con una clave que no existe, o con el nombre de otra, la prueba falla.
 *
 * El catálogo cambia varias veces al año. Al actualizarlo: bajar de nuevo el Excel,
 * cotejar clave por clave y cambiar la versión y la fecha de arriba.
 * De la 040 a la 043 no existen; tampoco la 007, 008, 016, 017 y 018.
 */

export const VERSION_C_TIPO_PERCEPCION = 'versión 2, revisión 4 (12/06/2026)';
export const VERSION_C_TIPO_DEDUCCION = 'versión 4, revisión 4 (12/06/2026)';

/** c_TipoPercepcion completo, tal como lo publica el SAT. */
export const C_TIPO_PERCEPCION: Readonly<Record<string, string>> = {
  '001': 'Sueldos, Salarios Rayas y Jornales',
  '002': 'Gratificación Anual (Aguinaldo)',
  '003': 'Participación de los Trabajadores en las Utilidades PTU',
  '004': 'Reembolso de Gastos Médicos Dentales y Hospitalarios',
  '005': 'Fondo de Ahorro',
  '006': 'Caja de ahorro',
  '009': 'Contribuciones a Cargo del Trabajador Pagadas por el Patrón',
  '010': 'Premios por puntualidad',
  '011': 'Prima de Seguro de vida',
  '012': 'Seguro de Gastos Médicos Mayores',
  '013': 'Cuotas Sindicales Pagadas por el Patrón',
  '014': 'Subsidios por incapacidad',
  '015': 'Becas para trabajadores y/o hijos',
  '019': 'Horas extra',
  '020': 'Prima dominical',
  '021': 'Prima vacacional',
  '022': 'Prima por antigüedad',
  '023': 'Pagos por separación',
  '024': 'Seguro de retiro',
  '025': 'Indemnizaciones',
  '026': 'Reembolso por funeral',
  '027': 'Cuotas de seguridad social pagadas por el patrón',
  '028': 'Comisiones',
  '029': 'Vales de despensa',
  '030': 'Vales de restaurante',
  '031': 'Vales de gasolina',
  '032': 'Vales de ropa',
  '033': 'Ayuda para renta',
  '034': 'Ayuda para artículos escolares',
  '035': 'Ayuda para anteojos',
  '036': 'Ayuda para transporte',
  '037': 'Ayuda para gastos de funeral',
  '038': 'Otros ingresos por salarios',
  '039': 'Jubilaciones, pensiones o haberes de retiro',
  '044': 'Jubilaciones, pensiones o haberes de retiro en parcialidades',
  '045': 'Ingresos en acciones o títulos valor que representan bienes',
  '046': 'Ingresos asimilados a salarios',
  '047': 'Alimentación diferentes a los establecidos en el Art 94 penúltimo párrafo LISR',
  '048': 'Habitación',
  '049': 'Premios por asistencia',
  '050': 'Viáticos',
  '051': 'Pagos por gratificaciones, primas, compensaciones, recompensas u otros a extrabajadores derivados de jubilación en parcialidades',
  '052': 'Pagos que se realicen a extrabajadores que obtengan una jubilación en parcialidades derivados de la ejecución de resoluciones judicial o de un laudo',
  '053': 'Pagos que se realicen a extrabajadores que obtengan una jubilación en una sola exhibición derivados de la ejecución de resoluciones judicial o de un laudo',
  '054': 'Días de descanso laborados',
  '055': 'Días de descanso obligatorios laborados',
  '056': 'Previsión social, Art 93 fracciones VIII y IX LISR',
  '057': 'Premios por concursos científicos, artísticos, literarios u otorgados por la federación Art 93 fracción XXIV LISR',
};

/**
 * c_TipoDeduccion, de la 001 a la 023 (las de uso corriente). De la 024 en
 * adelante son «Ajuste en …» de cada percepción y la 101 en adelante, ajustes de
 * ISR; el motor no las genera.
 */
export const C_TIPO_DEDUCCION: Readonly<Record<string, string>> = {
  '001': 'Seguridad social',
  '002': 'ISR',
  '003': 'Aportaciones a retiro, cesantía en edad avanzada y vejez.',
  '004': 'Otros',
  '005': 'Aportaciones a Fondo de vivienda',
  '006': 'Descuento por incapacidad',
  '007': 'Pensión alimenticia',
  '008': 'Renta',
  '009': 'Préstamos provenientes del Fondo Nacional de la Vivienda para los Trabajadores',
  '010': 'Pago por crédito de vivienda',
  '011': 'Pago de abonos INFONACOT',
  '012': 'Anticipo de salarios',
  '013': 'Pagos hechos con exceso al trabajador',
  '014': 'Errores',
  '015': 'Pérdidas',
  '016': 'Averías',
  '017': 'Adquisición de artículos producidos por la empresa o establecimiento',
  '018': 'Cuotas para la constitución y fomento de sociedades cooperativas y de cajas de ahorro',
  '019': 'Cuotas sindicales',
  '020': 'Ausencia (Ausentismo)',
  '021': 'Cuotas obrero patronales',
  '022': 'Impuestos Locales',
  '023': 'Aportaciones voluntarias',
};

/**
 * Cómo se renombraron las claves del motor el 28/12/2026: clave VIEJA (la que
 * NEXO usaba) → clave del SAT con el MISMO significado. Lo usa la migración
 * `2026-12-31a_claves_nomina_sat.sql` (que lleva la misma tabla escrita en SQL)
 * y la prueba que cuida que las dos digan lo mismo.
 *
 * Ojo: es una PERMUTACIÓN, no una lista de cambios sueltos. La 015 vieja pasa a
 * 029, y la 029 vieja a 014: aplicarlas una tras otra convertiría los vales de
 * despensa en subsidio por incapacidad. Se aplican todas de una vez.
 * Las dos que se juntan (012 «bonos» y 039 «otros gravados») eran el mismo
 * tratamiento —gravado completo— y en el SAT son una sola: 038.
 */
export const REMAPEO_PERCEPCION_2026_12: Readonly<Record<string, string>> = {
  '012': '038',   // Gratificaciones / bonos            → Otros ingresos por salarios
  '014': '013',   // Cuotas sindicales pagadas patrón
  '015': '029',   // Vales de despensa
  '028': '012',   // Seguro de gastos médicos mayores
  '029': '014',   // Subsidio por incapacidad
  '030': '015',   // Becas
  '035': '034',   // Ayuda para artículos escolares
  '036': '035',   // Ayuda para anteojos
  '037': '036',   // Ayuda para transporte
  '038': '037',   // Ayuda para gastos de funeral
  '039': '038',   // Otros ingresos gravados             → Otros ingresos por salarios
  '040': '039',   // Jubilaciones y pensiones (la 040 no existe)
  '046': '028',   // Comisiones (la 046 es «asimilados»)
};
