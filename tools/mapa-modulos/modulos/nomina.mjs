/**
 * NÓMINA — leído de backend/src/modules/nomina (51 archivos: motor, prenómina,
 * finiquito, PTU, IMSS/IDSE, SUA, revisión…) y del submenú del Layout.
 */

export const modulo = {
  clave: 'nomina',
  titulo: 'NÓMINA',
  icono: '👥',
  color: '#be123c',
  colorSuave: '#fff1f2',
  borde: '#fda4af',
  subtitulo: 'Empleados · Cálculo · CFDI · IMSS · SUA · Finiquitos · PTU',
  derecha: [
    {
      icono: '🗂️', titulo: 'Empleados', hojas: [
        'Expediente: datos, puesto, salario y antigüedad',
        'Alta en bloque desde plantilla de Excel',
        'Vacaciones: ganadas − disfrutadas − pagadas (Art. 76 LFT)',
        'Infonavit en el expediente; FONACOT y préstamos aparte',
        'Nombre y fecha de nacimiento validados a la mexicana',
      ],
    },
    {
      icono: '🧮', titulo: 'Calcular', hojas: [
        'El cálculo vive en el servidor, nunca en la pantalla',
        'Tarifas del ejercicio: si falta el año, se niega a calcular',
        'ISR del Art. 96 y subsidio al empleo',
        'Exención del Art. 93 Fr. XIV a quien gana el mínimo',
        'Prenómina, tiempo extra y lista de raya en Excel',
      ],
    },
    {
      icono: '🧾', titulo: 'Timbrar y entregar', hojas: [
        'CFDI de nómina 1.2 con su complemento',
        'Recibo en PDF, sencillo o detallado',
        'Envío por correo al trabajador, de verdad',
        'Recupera lo timbrado fuera del módulo desde la bóveda',
      ],
    },
  ],
  izquierda: [
    {
      icono: '🏥', titulo: 'IMSS e Infonavit', hojas: [
        'Movimientos afiliatorios para el IDSE',
        'Salario base de cotización, con la parte variable bimestral',
        'Cuota patronal para provisionar lo que cuesta de más',
        'NEXO genera los .txt que el SUA importa: altas y movimientos',
      ],
    },
    {
      icono: '🚪', titulo: 'Bajas y especiales', hojas: [
        'Finiquito y liquidación, con su documento legal fundado',
        'Aguinaldo: salario diario × 15 ÷ 365 × días (Art. 87)',
        'PTU: mitad por días trabajados, mitad por salarios',
        'Exención de 15 UMA en la PTU e ISR del Art. 96',
      ],
    },
    {
      icono: '⚙️', titulo: 'Parámetros y periodos', hojas: [
        'UMA, salario mínimo y UMI por ejercicio',
        'Sin parámetros patronales la nómina queda bloqueada',
        'Calendario de periodos: semanal, quincenal, mensual',
        'INPC automático del INEGI; la UMA se propone de ahí',
      ],
    },
    {
      icono: '🔎', titulo: 'Revisar y contabilizar', hojas: [
        'Revisión anual: recalcula el ISR contra lo timbrado',
        'Cada concepto lleva su cuenta; «Asignar» la pone de un clic',
        'Póliza de nómina con su pasivo',
        'Importa el respaldo de CPQ: empleados, conceptos y CFDI',
      ],
    },
  ],
};

export const flujo = {
  clave: 'nomina',
  titulo: 'Cómo lo hace — del periodo al recibo timbrado',
  carriles: [
    {
      titulo: 'CORRER LA NÓMINA',
      pasos: [
        { icono: '🗓️', texto: 'Periodo del calendario', tipo: 'inicio',
          rama: { icono: '🔒', texto: 'sin parámetros patronales no abre', tipo: 'alerta' } },
        { icono: '📋', texto: 'Prenómina', tipo: 'proceso',
          rama: { icono: '⏱️', texto: 'asistencia, tiempo extra, incidencias', tipo: 'nota' } },
        { icono: '🧮', texto: 'Motor en el servidor', tipo: 'proceso' },
        { icono: '📊', texto: '¿Hay tarifas del año?', tipo: 'decision',
          rama: { icono: '🚫', texto: 'sin ejercicio NO calcula: no supone', tipo: 'alerta' } },
        { icono: '💵', texto: 'Percepciones y retenciones', tipo: 'dato' },
        { icono: '📄', texto: 'Lista de raya', tipo: 'fin' },
      ],
    },
    {
      titulo: 'TIMBRAR Y PAGAR',
      pasos: [
        { icono: '🧾', texto: 'CFDI de nómina 1.2', tipo: 'inicio' },
        { icono: '📮', texto: 'El PAC lo sella', tipo: 'proceso' },
        { icono: '📧', texto: 'Recibo por correo', tipo: 'proceso',
          rama: { icono: '📎', texto: 'PDF sencillo o detallado', tipo: 'nota' } },
        { icono: '📔', texto: 'Póliza con su pasivo', tipo: 'proceso',
          rama: { icono: '🎯', texto: 'cada concepto con su cuenta', tipo: 'nota' } },
        { icono: '🏦', texto: 'Pago al trabajador', tipo: 'fin' },
      ],
    },
    {
      titulo: 'OBLIGACIONES Y CIERRE',
      pasos: [
        { icono: '🏥', texto: 'Movimientos al IDSE', tipo: 'inicio' },
        { icono: '📤', texto: '.txt para el SUA', tipo: 'proceso',
          rama: { icono: '🔢', texto: 'altas primero, luego movimientos', tipo: 'nota' } },
        { icono: '🔎', texto: 'Revisión anual del ISR', tipo: 'proceso' },
        { icono: '🚪', texto: '¿Hay bajas?', tipo: 'decision',
          rama: { icono: '📜', texto: 'finiquito + documento legal', tipo: 'nota' } },
        { icono: '🎁', texto: 'Aguinaldo y PTU', tipo: 'fin' },
      ],
    },
  ],
  pie: [
    { icono: '🖥️', texto: 'El cálculo nunca viaja al navegador: un impuesto retenido no se calcula del lado del cliente' },
    { icono: '📏', texto: 'Las tarifas entran por parámetro; si falta el año, el motor se niega en vez de suponer' },
    { icono: '🗃️', texto: 'La nómina timbrada fuera del módulo se recupera de la bóveda de XML' },
  ],
};

export const tabla = {
  clave: 'nomina',
  titulo: 'Referencia rápida — Nómina',
  filas: [
    ['🗂️ Empleados', 'El expediente de cada trabajador.',
     'Datos personales, puesto, salario y antigüedad, con el nombre y la fecha de nacimiento validados con reglas mexicanas. Hay alta en bloque desde una plantilla de Excel para arrancar una empresa completa.'],
    ['🏖️ Vacaciones', 'Cuántos días le quedan.',
     'Ganadas menos disfrutadas menos pagadas; las ganadas salen de la antigüedad por el Art. 76 de la LFT, así que el remanente se calcula, no se captura.'],
    ['💳 Créditos', 'Lo que se le descuenta por fuera.',
     'FONACOT y préstamos de la empresa viven aparte del expediente; el Infonavit sí va en el expediente porque acompaña al trabajador durante años.'],
    ['🧮 Cálculo', 'Cuánto se paga y cuánto se retiene.',
     'El motor corre en el servidor y no toca la base: recibe los parámetros del ejercicio y devuelve el resultado, lo que permite probarlo contra casos conocidos. ISR del Art. 96 con subsidio al empleo, y exención del Art. 93 Fr. XIV para quien gana el mínimo.'],
    ['📋 Prenómina', 'Lo que pasó en el periodo.',
     'Asistencia, tiempo extra e incidencias antes de calcular; sale a Excel igual que la lista de raya, con el formato de la casa.'],
    ['🧾 CFDI de nómina', 'El comprobante del pago.',
     'Complemento de nómina 1.2 timbrado por el PAC. El recibo se entrega en PDF —sencillo o detallado— y el correo al trabajador se manda de verdad, no sólo se marca como enviado.'],
    ['🏥 IMSS · IDSE', 'Los movimientos afiliatorios.',
     'Altas, bajas y modificaciones de salario para el IDSE. El salario base de cotización incluye el componente variable del bimestre anterior, y la cuota patronal se calcula aparte para provisionar lo que la nómina cuesta además del sueldo.'],
    ['📤 SUA', 'Alimentar el programa del IMSS.',
     'NEXO genera los archivos .txt que el SUA importa: primero las altas, después los movimientos, con los decimales que cada layout exige.'],
    ['🚪 Bajas', 'Cerrar bien una relación de trabajo.',
     'Finiquito o liquidación calculados y timbrados, acompañados de un documento legal en PDF fundado en la LFT que explica cada concepto.'],
    ['🎁 Aguinaldo y PTU', 'Lo que no se paga cada quincena.',
     'Aguinaldo por el Art. 87: salario diario por 15 entre 365 por los días trabajados. La PTU reparte mitad por días trabajados y mitad por salarios devengados —no por antigüedad—, con exención de 15 UMA e ISR del Art. 96; sale en Excel y en recibos CFDI.'],
    ['⚙️ Parámetros', 'Los números del año.',
     'UMA, salario mínimo y UMI por ejercicio, capturables también desde Contabilidad. El INPC se trae del INEGI y de ahí se propone la UMA; el salario mínimo y la UMI se capturan a mano. Sin parámetros patronales, el módulo queda bloqueado a propósito.'],
    ['🔎 Revisión anual', 'Comparar lo timbrado con lo que debió ser.',
     'Arma la base del año por trabajador, mes y semana desde la bóveda de CFDI emitidos y recalcula el ISR del Art. 96 contra lo que se timbró, marcando las diferencias.'],
    ['📔 Contabilización', 'La nómina en la póliza.',
     'Cada concepto lleva su cuenta configurada; el botón «Asignar» acepta la sugerida —que sale del agrupador del SAT— de un clic, y hay versión masiva. De ahí sale la póliza con su pasivo.'],
    ['📦 Importar respaldo', 'Traer la historia de CPQ.',
     'Lee el respaldo de la nómina anterior: empleados, conceptos con su clave del SAT, movimientos y CFDI. Ojo: se elige el respaldo, no un XML suelto del SAT.'],
  ],
};
