/**
 * XML DEL SAT — leído de backend/src/modules/sat-descarga (motor, bóveda,
 * e.firma, zip-seguro, SOAP), del cron y de la pantalla /xml-sat.
 */

export const modulo = {
  clave: 'xml_sat',
  titulo: 'XML DEL SAT',
  icono: '🗂️',
  color: '#0f766e',
  colorSuave: '#f0fdfa',
  borde: '#5eead4',
  subtitulo: 'Descarga masiva · Bóveda de CFDI · Calendario · Auditoría · Persona física',
  derecha: [
    {
      icono: '📥', titulo: 'Descargar', hojas: [
        'Tres pasos del SAT: solicitar, verificar y descargar',
        'Emitidos y recibidos se piden por separado: son consultas distintas',
        'El motor pide, espera, recoge e indexa sin intervención',
        'Llenar huecos mes por mes desde el calendario',
        'Corre solo únicamente si se enciende su bandera',
      ],
    },
    {
      icono: '🔐', titulo: 'e.firma', hojas: [
        'Se valida ANTES de usarla, no «a ver qué dice el SAT»',
        'Guardada cifrada con una llave maestra aparte',
        'Se entrega sólo a quien la va a usar en ese momento',
        'Vencida: el sistema avisa y bloquea lo que depende de ella',
      ],
    },
    {
      icono: '🗃️', titulo: 'La bóveda', hojas: [
        'Guarda el XML completo, no sólo los datos',
        'Es la fuente de verdad: pólizas y balanza se generan de ahí',
        'Los paquetes .zip se abren sin escribir archivos al disco',
        'Un CFDI ya guardado no se vuelve a guardar',
      ],
    },
  ],
  izquierda: [
    {
      icono: '🗓️', titulo: 'Calendario', hojas: [
        'Qué meses están completos y cuáles tienen huecos',
        'Cobertura por tipo: emitidos y recibidos por separado',
        'Volver a pedir un mes sin repetir lo que ya está',
      ],
    },
    {
      icono: '🔎', titulo: 'Consultar', hojas: [
        'Pestañas por tipo de comprobante',
        'Previsualización en tres formatos y cancelaciones',
        'Emitidos con representación; de los recibidos, el SAT no da su XML',
        'Recuperación de CFDI desde un respaldo .zip de CPQ',
      ],
    },
    {
      icono: '🙋', titulo: 'Persona física', hojas: [
        'Desglosa la nómina recibida: sueldos y asimilados',
        'ISR e IMSS del complemento de nómina 1.2',
        'Ingresos facturados y egresos del año',
      ],
    },
    {
      icono: '🛡️', titulo: 'Auditoría', hojas: [
        'Coteja lo timbrado contra lo contabilizado',
        'Encuentra el CFDI sin póliza y la póliza sin CFDI',
        'Repara enlaces emparejando importe, RFC y fecha',
      ],
    },
  ],
};

export const flujo = {
  clave: 'xml_sat',
  titulo: 'Cómo lo hace — de la e.firma al CFDI guardado',
  carriles: [
    {
      titulo: 'PEDIRLE AL SAT',
      pasos: [
        { icono: '🔐', texto: 'e.firma válida', tipo: 'inicio',
          rama: { icono: '🚫', texto: 'se valida antes de firmar nada', tipo: 'alerta' } },
        { icono: '📨', texto: 'Solicita el periodo', tipo: 'proceso',
          rama: { icono: '↔️', texto: 'emitidos y recibidos, aparte', tipo: 'nota' } },
        { icono: '⏳', texto: '¿Ya está listo?', tipo: 'decision',
          rama: { icono: '🔁', texto: 'verifica y vuelve a preguntar', tipo: 'nota' } },
        { icono: '📦', texto: 'Recoge el paquete', tipo: 'proceso' },
        { icono: '🗃️', texto: 'Indexa a la bóveda', tipo: 'dato' },
        { icono: '✅', texto: 'Mes cubierto', tipo: 'fin' },
      ],
    },
    {
      titulo: 'ABRIR EL PAQUETE SIN CONFIAR EN ÉL',
      pasos: [
        { icono: '🤐', texto: '.zip del SAT', tipo: 'inicio' },
        { icono: '🧰', texto: 'Se abre en memoria', tipo: 'proceso',
          rama: { icono: '💾', texto: 'no se escriben archivos al disco', tipo: 'nota' } },
        { icono: '🧾', texto: 'Cada CFDI se lee', tipo: 'proceso' },
        { icono: '🔁', texto: '¿Ya estaba?', tipo: 'decision',
          rama: { icono: '🚫', texto: 'no se duplica: el UUID manda', tipo: 'nota' } },
        { icono: '🗃️', texto: 'Queda el XML completo', tipo: 'fin' },
      ],
    },
    {
      titulo: 'PARA QUÉ SIRVE DESPUÉS',
      pasos: [
        { icono: '🗓️', texto: 'Calendario de cobertura', tipo: 'inicio' },
        { icono: '📔', texto: 'Genera pólizas', tipo: 'proceso',
          rama: { icono: '🏷️', texto: 'con la cuenta asignada', tipo: 'nota' } },
        { icono: '🛡️', texto: 'Auditoría: ¿falta alguno?', tipo: 'decision',
          rama: { icono: '🔗', texto: 'reparar enlaces por importe y RFC', tipo: 'nota' } },
        { icono: '🙋', texto: 'Panel de persona física', tipo: 'proceso' },
        { icono: '📤', texto: 'DIOT y cédulas', tipo: 'fin' },
      ],
    },
  ],
  pie: [
    { icono: '🗃️', texto: 'La bóveda guarda el XML entero: las pólizas y la balanza se generan, no se respaldan aparte' },
    { icono: '🔐', texto: 'La e.firma se guarda cifrada con una llave maestra distinta a la de todo lo demás' },
    { icono: '⏰', texto: 'La descarga automática sólo corre si su bandera está encendida: un motor que firma solo no se enciende por accidente' },
  ],
};

export const tabla = {
  clave: 'xml_sat',
  titulo: 'Referencia rápida — XML del SAT',
  filas: [
    ['📥 Descarga masiva', 'Traer del SAT todo lo del periodo.',
     'El servicio del SAT trabaja en tres tiempos —solicitar, verificar, descargar— y el motor los recorre solo: pide, espera, recoge e indexa. Emitidos y recibidos son consultas distintas y se piden por separado.'],
    ['🔐 e.firma', 'La llave para hablar con el SAT.',
     'Se lee y se valida antes de usarla, en vez de mandar la petición a ver qué contesta el SAT. Se guarda cifrada con una llave maestra propia y se entrega sólo en el momento de usarla.'],
    ['🤐 Paquetes .zip', 'Abrir lo que manda el SAT.',
     'Se abren en memoria, sin escribir archivos: la defensa más fuerte contra un paquete con sorpresas es no dejarlo tocar el disco.'],
    ['🗃️ Bóveda', 'Dónde queda cada comprobante.',
     'Se guarda el XML completo, no un resumen. Es la fuente de verdad del sistema: las pólizas, la balanza y los reportes se generan desde ahí, así que no hay que respaldarlos por separado.'],
    ['🗓️ Calendario', 'Qué meses están completos.',
     'Muestra la cobertura mes por mes y por tipo, y permite llenar huecos pidiendo sólo lo que falta.'],
    ['⏰ Descarga automática', 'Que baje sin que nadie lo pida.',
     'Hay una tarea programada, pero sólo corre si su variable de entorno está encendida: un motor que empieza a firmar con la e.firma de una empresa no se activa por descuido.'],
    ['🔎 Consulta', 'Buscar un comprobante.',
     'Pestañas por tipo, previsualización en tres formatos y el estado de cancelación. De los emitidos hay representación impresa; de los recibidos el SAT entrega metadatos, no siempre el XML.'],
    ['♻️ Recuperación de respaldo', 'Rescatar CFDI de un respaldo viejo.',
     'Lee un .zip de CPQ, encuentra los CFDI —sueltos y embebidos— y los indexa en la misma bóveda, con lo que el calendario se llena hacia atrás.'],
    ['🙋 Persona física', 'Lo que recibió una persona.',
     'Desglosa la nómina recibida —sueldos y asimilados, con el ISR y el IMSS del complemento 1.2— junto a los ingresos facturados y los egresos.'],
    ['🛡️ Auditoría', 'Que no falte nada.',
     'Coteja lo timbrado contra lo contabilizado y señala el CFDI sin póliza y la póliza sin CFDI. Cuando el respaldo no trajo el enlace, lo repara emparejando importe, RFC y fecha.'],
  ],
};
