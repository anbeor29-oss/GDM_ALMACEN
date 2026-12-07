/**
 * PANEL FISCAL — leído de backend/src/modules/compliance y satgo (proveedor,
 * consultas, programación) y de la pantalla /contabilidad/panel-fiscal.
 */

export const modulo = {
  clave: 'panel_fiscal',
  titulo: 'PANEL FISCAL',
  icono: '🧭',
  color: '#115e59',
  colorSuave: '#f0fdfa',
  borde: '#5eead4',
  subtitulo: 'Opiniones de cumplimiento · CIF/CSF · Declaraciones · Vigencias',
  derecha: [
    {
      icono: '📋', titulo: 'Opiniones', hojas: [
        'Opinión de cumplimiento del SAT (32-D)',
        'Opinión del IMSS, por RFC',
        'Se refrescan solas una vez por semana',
        'El PDF subido se lee y llena los datos solo',
      ],
    },
    {
      icono: '🪪', titulo: 'Identidad fiscal', hojas: [
        'Constancia de situación fiscal (CIF/CSF)',
        'Régimen, domicilio y obligaciones del RFC',
        'Sirve para validar al cliente antes de facturarle',
      ],
    },
    {
      icono: '📥', titulo: 'Declaraciones', hojas: [
        'Se guardan por año y se vuelven a bajar a petición',
        'Acuses y archivos en su paquete',
        'Consulta por RFC a través del proveedor fiscal',
      ],
    },
  ],
  izquierda: [
    {
      icono: '⏳', titulo: 'Vigencias', hojas: [
        'Vigila el sello (CSD) y la e.firma',
        'Avisa a 30 y 15 días del vencimiento',
        'A 5 días bloquea lo que depende de ellos',
        'El CSD se lee del .cer; la e.firma, de su bóveda',
      ],
    },
    {
      icono: '🚨', titulo: 'PLD / antilavado', hojas: [
        'Actividades vulnerables del Art. 17 LFPIORPI',
        'Umbrales en UMA contra lo facturado',
        'Distingue identificar (expediente) de avisar (UIF)',
        'Borrador del aviso en XML; el envío va por el portal',
        'El obligado es el cliente, no la casa de software',
      ],
    },
    {
      icono: '🤖', titulo: 'Por qué un proveedor', hojas: [
        'La pantalla del SAT bloquea al navegador robot',
        'El 32-D por CIEC tiene CAPTCHA: no se automatiza',
        'Por eso las consultas pasan por un proveedor fiscal',
      ],
    },
  ],
};

export const flujo = {
  clave: 'panel_fiscal',
  titulo: 'Cómo lo hace — del RFC al tablero de cumplimiento',
  carriles: [
    {
      titulo: 'TRAER LA OPINIÓN',
      pasos: [
        { icono: '🆔', texto: 'RFC de la empresa', tipo: 'inicio' },
        { icono: '☁️', texto: 'Consulta al proveedor', tipo: 'proceso',
          rama: { icono: '🤖', texto: 'el portal del SAT bloquea robots', tipo: 'alerta' } },
        { icono: '📋', texto: 'Opinión SAT e IMSS', tipo: 'dato' },
        { icono: '🧭', texto: 'Queda en el tablero', tipo: 'fin' },
      ],
    },
    {
      titulo: 'SI SE BAJA A MANO',
      pasos: [
        { icono: '📄', texto: 'PDF de la opinión', tipo: 'inicio' },
        { icono: '🔎', texto: 'Se lee el documento', tipo: 'proceso' },
        { icono: '✍️', texto: 'Autollena los datos', tipo: 'proceso',
          rama: { icono: '👤', texto: 'sin recapturar nada', tipo: 'nota' } },
        { icono: '🧭', texto: 'Mismo tablero', tipo: 'fin' },
      ],
    },
    {
      titulo: 'LO QUE VENCE',
      pasos: [
        { icono: '⏳', texto: 'Sello y e.firma', tipo: 'inicio' },
        { icono: '📅', texto: '¿Cuántos días faltan?', tipo: 'decision' },
        { icono: '🔔', texto: 'Avisa a 30 y 15 días', tipo: 'proceso' },
        { icono: '🔒', texto: 'A 5 días, bloquea', tipo: 'alerta',
          rama: { icono: '🚫', texto: 'timbrar con sello vencido no sirve', tipo: 'nota' } },
        { icono: '✅', texto: 'Renovado, se libera', tipo: 'fin' },
      ],
    },
  ],
  pie: [
    { icono: '📆', texto: 'Las opiniones se refrescan solas una vez por semana, de madrugada' },
    { icono: '🚨', texto: 'En PLD el obligado es cada cliente con actividad vulnerable, no quien le vende el sistema' },
    { icono: '🔐', texto: 'El aviso a la UIF se manda por el portal oficial con e.firma: NEXO prepara el archivo' },
  ],
};

export const tabla = {
  clave: 'panel_fiscal',
  titulo: 'Referencia rápida — Panel fiscal',
  filas: [
    ['🧭 El panel', 'Una sola cara del cumplimiento.',
     'Reemplazó al hub que había antes: encabezado con el estado de la empresa y tablero con las consultas —notificaciones, declaraciones, información fiscal y validar CFDI— en ventanas emergentes. Se entra desde «Tu empresa» en el tablero.'],
    ['📋 Opinión del SAT (32-D)', 'Si la empresa está al corriente.',
     'Se consulta por RFC a través del proveedor fiscal y se guarda con su fecha. El portal del SAT bloquea a los navegadores automatizados y la vía por CIEC tiene CAPTCHA, así que no se automatiza por fuera.'],
    ['🏥 Opinión del IMSS', 'El otro frente.',
     'La misma consulta por RFC, con su propio documento; también hay una herramienta local que la baja con e.firma cuando se necesita a mano.'],
    ['🪪 CIF / CSF', 'La identidad fiscal del RFC.',
     'Constancia de situación fiscal con régimen, domicilio y obligaciones. Sirve para validar al cliente antes de facturarle, que es donde se cae el timbrado.'],
    ['📥 Declaraciones', 'Lo presentado ante el SAT.',
     'Se guardan por año en su paquete; volver a pedir un año vuelve a bajarlo en lugar de duplicarlo.'],
    ['⏳ Vigencias', 'Lo que está por vencerse.',
     'Vigila el sello (CSD) y la e.firma: avisa a 30 y 15 días y bloquea a 5. El CSD se lee del propio .cer y la e.firma de su bóveda, así que no depende de que alguien capture la fecha.'],
    ['🚨 PLD', 'Antilavado (LFPIORPI).',
     'Cruza lo facturado contra los umbrales del Art. 17 —expresados en UMA— y distingue dos obligaciones distintas: identificar al cliente (expediente) y avisar a la UIF. Prepara el borrador del aviso en XML; el envío se hace en el portal con e.firma.'],
    ['📆 Refresco automático', 'Que no haya que acordarse.',
     'Una tarea semanal, de madrugada, vuelve a pedir las opiniones; corre sólo si su bandera está encendida.'],
  ],
};
