/**
 * CHECADOR — leído de backend/src/modules/checador (servicio y rutas) y de la
 * migración del módulo.
 */

export const modulo = {
  clave: 'checador',
  titulo: 'CHECADOR',
  icono: '🗓️',
  color: '#4338ca',
  colorSuave: '#eef2ff',
  borde: '#a5b4fc',
  subtitulo: 'Asistencia biométrica · Kioscos · Turnos y horarios · Consentimiento',
  derecha: [
    {
      icono: '🙂', titulo: 'Checar', hojas: [
        'Reconocimiento facial 1 a N contra la gente de la empresa',
        'Se guarda el descriptor del rostro, nunca la foto',
        'La comparación se hace en el servidor, no en el aparato',
        'Kiosco instalable como aplicación web, sin tienda de apps',
      ],
    },
    {
      icono: '📍', titulo: 'Kioscos', hojas: [
        'Varios puntos de checado por empresa',
        'Radio permitido alrededor del kiosco, configurable',
        'Umbral de parecido ajustable por empresa',
      ],
    },
  ],
  izquierda: [
    {
      icono: '⏰', titulo: 'Turnos y horarios', hojas: [
        'Horario fijo con sus turnos, o rotativo, o exento',
        'Tolerancia de entrada y de salida',
        'Cuántos retardos hacen una falta',
        'Registro de comida, si la empresa lo usa',
        'Asignación masiva de horario a varios trabajadores',
      ],
    },
    {
      icono: '⚖️', titulo: 'Lo que exige la ley', hojas: [
        'Todo lo sensible es configurable, no viene impuesto',
        'Horas semanales por empresa: la jornada cambia con la ley',
        'Tiempo extra: se calcula y puede exigir autorización',
        'Consentimiento del trabajador para el dato biométrico',
      ],
    },
  ],
};

export const flujo = {
  clave: 'checador',
  titulo: 'Cómo lo hace — del rostro a la asistencia',
  carriles: [
    {
      titulo: 'DARSE DE ALTA',
      pasos: [
        { icono: '✍️', texto: 'Consentimiento', tipo: 'inicio',
          rama: { icono: '⚖️', texto: 'el dato biométrico se pide, no se toma', tipo: 'alerta' } },
        { icono: '📸', texto: 'Enrolamiento', tipo: 'proceso' },
        { icono: '🔢', texto: 'Se guarda el descriptor', tipo: 'dato',
          rama: { icono: '🚫', texto: 'la foto no se conserva', tipo: 'nota' } },
        { icono: '⏰', texto: 'Se le asigna horario', tipo: 'fin' },
      ],
    },
    {
      titulo: 'LA CHECADA',
      pasos: [
        { icono: '🙂', texto: 'Se para frente al kiosco', tipo: 'inicio' },
        { icono: '📍', texto: '¿Está dentro del radio?', tipo: 'decision',
          rama: { icono: '📏', texto: 'el radio lo fija la empresa', tipo: 'nota' } },
        { icono: '🔍', texto: 'Busca entre los rostros', tipo: 'proceso',
          rama: { icono: '🖥️', texto: 'la comparación corre en el servidor', tipo: 'nota' } },
        { icono: '✅', texto: 'Queda la checada', tipo: 'dato' },
        { icono: '📋', texto: 'Entrada, comida o salida', tipo: 'fin' },
      ],
    },
    {
      titulo: 'DE LA ASISTENCIA A LA NÓMINA',
      pasos: [
        { icono: '⏱️', texto: 'Checadas del periodo', tipo: 'inicio' },
        { icono: '⏰', texto: '¿Llegó tarde?', tipo: 'decision',
          rama: { icono: '➕', texto: 'los retardos pueden hacer falta', tipo: 'nota' } },
        { icono: '🌙', texto: 'Tiempo extra', tipo: 'proceso',
          rama: { icono: '🙋', texto: 'puede exigir autorización', tipo: 'nota' } },
        { icono: '📋', texto: 'Alimenta la prenómina', tipo: 'fin' },
      ],
    },
  ],
  pie: [
    { icono: '🔐', texto: 'Del rostro se guarda una lista de números, no la imagen: un robo de base no devuelve caras' },
    { icono: '⚖️', texto: 'Tolerancias, comida y jornada son configurables porque la ley cambia y la empresa también' },
    { icono: '📲', texto: 'El kiosco es una página instalable: no hace falta publicar una app en ninguna tienda' },
  ],
};

export const tabla = {
  clave: 'checador',
  titulo: 'Referencia rápida — Checador',
  filas: [
    ['🙂 Reconocimiento', 'Saber quién checó.',
     'Comparación 1 a N contra los rostros de la empresa por distancia entre descriptores. A escala de una empresa es instantáneo y no exige instalar extensiones especiales en la base de datos.'],
    ['🔐 El dato que se guarda', 'Qué queda almacenado.',
     'Un arreglo de números que describe el rostro, no la fotografía. El trabajador firma su consentimiento antes de enrolarse.'],
    ['📍 Kioscos', 'Dónde se checa.',
     'Varios puntos por empresa, cada uno con su radio permitido y su umbral de parecido; ambos se configuran, porque la cámara y la luz de cada lugar no son iguales.'],
    ['⏰ Turnos', 'A qué hora entra cada quien.',
     'Horarios fijos con sus turnos, rotativos o exentos. Cada turno lleva su tolerancia de entrada y de salida, su redondeo y si calcula tiempo extra.'],
    ['➕ Retardos', 'Qué pasa cuando llega tarde.',
     'La tolerancia y cuántos retardos hacen una falta los define la empresa; nada de eso viene impuesto por el sistema.'],
    ['🌙 Tiempo extra', 'Las horas de más.',
     'Se calculan desde las checadas y pueden requerir la autorización de un responsable antes de contarse.'],
    ['👥 Asignación masiva', 'Poner horario a muchos.',
     'Un cambio de jornada se aplica a varios trabajadores de una vez, sin entrar expediente por expediente.'],
    ['📋 Hacia la nómina', 'Para qué sirve todo esto.',
     'Las checadas del periodo alimentan la prenómina: asistencia, retardos, faltas y tiempo extra llegan al cálculo sin recapturarse.'],
  ],
};
