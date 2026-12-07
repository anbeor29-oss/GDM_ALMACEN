/**
 * CONTABILIDAD — leído de backend/src/modules/accounting (rutas, servicios y
 * sus comentarios) y del submenú de frontend/src/components/Layout.tsx.
 */

export const modulo = {
  clave: 'contabilidad',
  titulo: 'CONTABILIDAD',
  icono: '📚',
  color: '#6d28d9',
  colorSuave: '#f5f3ff',
  borde: '#c4b5fd',
  subtitulo: 'Pólizas · Catálogo · Asignación · Reportes · Cierre · Obligaciones del SAT',
  derecha: [
    {
      icono: '📔', titulo: 'Pólizas', hojas: [
        'Nace cuadrada o no nace: lo exige la base de datos',
        'Ventas, compras, cobros, pagos, nómina y depreciación',
        'Póliza manual con F8 y vista previa del CFDI por UUID',
        'Un UUID, una póliza: no se contabiliza dos veces',
        'Pestañas por tipo y un libro diario consolidado',
      ],
    },
    {
      icono: '📚', titulo: 'Catálogo de cuentas', hojas: [
        'Máscara de numeración configurable por empresa',
        'Agrupador del SAT en columna aparte del código propio',
        'Terceros colgados de su agrupador: cliente 105.01 nacional',
        'Cuentas duplicadas: por código y por nombre, se funden',
        'Catálogo, auxiliar y cambio de cuenta en un solo hub',
      ],
    },
    {
      icono: '🎯', titulo: 'Asignación de cuentas', hojas: [
        'Un solo lugar: ventas, compras, clientes y proveedores',
        'Nómina, cobros y pagos se asignan ahí mismo',
        'Sugiere por nombre y por agrupador del SAT',
        'Memoria por RFC: propone con lo ya codificado antes',
        'Botón «Asignar»: pone la cuenta sugerida de un clic',
      ],
    },
    {
      icono: '📊', titulo: 'Reportes', hojas: [
        'NIF: balance general y estado de resultados normados',
        'Estados contables por el árbol del propio catálogo',
        'Balanza de comprobación, auxiliares y libro diario',
        'Estado de resultados anual, mes por mes',
        'Excel y PDF con el membrete de la empresa',
      ],
    },
  ],
  izquierda: [
    {
      icono: '🔒', titulo: 'Cierre y periodos', hojas: [
        'Cierre mensual y anual, con el periodo bloqueado',
        'Utilidad al agrupador 305.01, pérdida al 305.02',
        'Traspaso al año nuevo: las nominales se van a cero',
        'Avisa si la póliza y su CFDI caen en meses distintos',
        '«Reconstruir año» vuelve a armar el ejercicio',
      ],
    },
    {
      icono: '🏦', titulo: 'Conciliación bancaria', hojas: [
        '«Conciliar todo»: cotejar, sugerir y contabilizar',
        'Cada banco necesita su cuenta de efectivo ligada',
        'Esconde o resalta lo ya conciliado',
        'PDF formal de saldos ajustados',
      ],
    },
    {
      icono: '📤', titulo: 'Obligaciones del SAT', hojas: [
        'DIOT: tabla, CSV y .txt de carga masiva (54 campos)',
        'Contabilidad electrónica: XML del Anexo 24',
        'Cédulas fiscales de ISR e IVA, mes por mes',
        'Retenciones como retenedor: manda la tasa del CFDI',
        'Validar un CFDI contra el SAT',
      ],
    },
    {
      icono: '📦', titulo: 'Importar y arrancar', hojas: [
        'Respaldo de CPQ: catálogo, pólizas y balanza',
        'Contalink: catálogo y libro diario desde su .xls',
        'Pólizas TXT de ancho fijo, idempotentes por UUID',
        'La balanza anterior entra como saldos iniciales',
        'Importar exige e.firma vigente',
      ],
    },
    {
      icono: '🏗️', titulo: 'Activo fijo', hojas: [
        'Alta desde el XML de la compra',
        'Depreciación en línea recta (LISR 33 a 35)',
        'Gasto al 701 y depreciación acumulada al 171',
        'Póliza mensual idempotente: repetirla no duplica',
      ],
    },
  ],
};

export const flujo = {
  clave: 'contabilidad',
  titulo: 'Cómo lo hace — del documento al estado financiero',
  carriles: [
    {
      titulo: 'DE DOCUMENTO A PÓLIZA',
      pasos: [
        { icono: '🧾', texto: 'CFDI o movimiento', tipo: 'inicio',
          rama: { icono: '🗂️', texto: 'venta, compra, cobro, pago, nómina', tipo: 'nota' } },
        { icono: '🎯', texto: '¿Tiene cuenta asignada?', tipo: 'decision',
          rama: { icono: '🧠', texto: 'la memoria por RFC propone una', tipo: 'nota' } },
        { icono: '✍️', texto: 'Arma el asiento', tipo: 'proceso' },
        { icono: '⚖️', texto: '¿Cuadra?', tipo: 'decision',
          rama: { icono: '🚫', texto: 'la base rechaza la póliza descuadrada', tipo: 'alerta' } },
        { icono: '📔', texto: 'Queda en el libro diario', tipo: 'dato' },
        { icono: '🔗', texto: 'Ligada a su UUID', tipo: 'fin' },
      ],
    },
    {
      titulo: 'DEL MES AL ESTADO FINANCIERO',
      pasos: [
        { icono: '🗓️', texto: 'Periodo abierto', tipo: 'inicio' },
        { icono: '📊', texto: 'Balanza de comprobación', tipo: 'proceso' },
        { icono: '🏷️', texto: '¿Tiene agrupador?', tipo: 'decision',
          rama: { icono: '⚠️', texto: 'sin agrupador se cae del balance', tipo: 'alerta' } },
        { icono: '📐', texto: 'Estados NIF y contables', tipo: 'proceso' },
        { icono: '📥', texto: 'Excel y PDF con membrete', tipo: 'fin' },
      ],
    },
    {
      titulo: 'CERRAR Y DECLARAR',
      pasos: [
        { icono: '🔒', texto: 'Cierre del mes', tipo: 'inicio',
          rama: { icono: '📅', texto: 'el periodo queda bloqueado', tipo: 'nota' } },
        { icono: '📤', texto: 'DIOT y Anexo 24', tipo: 'proceso' },
        { icono: '📑', texto: 'Cédulas de ISR e IVA', tipo: 'proceso' },
        { icono: '🧮', texto: 'Cierre anual al 305', tipo: 'proceso',
          rama: { icono: '➕', texto: '305.01 utilidad · 305.02 pérdida', tipo: 'nota' } },
        { icono: '➡️', texto: 'Traspaso al año nuevo', tipo: 'fin' },
      ],
    },
  ],
  pie: [
    { icono: '⚖️', texto: 'El cuadre no es una revisión: es una condición de la base de datos' },
    { icono: '🏷️', texto: 'Sin agrupador del SAT, la cuenta existe pero no suma en el balance' },
    { icono: '🔗', texto: 'Cada póliza automática queda amarrada al UUID que la originó' },
  ],
};

export const tabla = {
  clave: 'contabilidad',
  titulo: 'Referencia rápida — Contabilidad',
  filas: [
    ['📔 Pólizas', 'El registro de todo lo que pasó.',
     'Encabezado y renglones; un disparador de la base exige que cargos y abonos cuadren, así que una póliza descuadrada no llega a guardarse. Se generan solas desde ventas, compras, cobros, pagos, nómina y depreciación, y cada una queda ligada al UUID que la originó.'],
    ['✍️ Póliza manual', 'Capturar un asiento a mano.',
     'Atajo F8 desde cualquier pantalla. Al escribir un UUID lo resalta y con doble clic enseña el CFDI que lo respalda; el marcador de cuadre va mostrando la diferencia mientras se captura.'],
    ['📚 Catálogo de cuentas', 'Cómo se numera y cómo se agrupa.',
     'La máscara de la empresa manda el formato del número y el nivel: el hijo de un control hereda su forma, no se le agrega un segmento. El agrupador del SAT vive en columna aparte, porque el código propio no tiene por qué coincidir con el del SAT.'],
    ['👤 Terceros', 'Una subcuenta por cliente o proveedor.',
     'Cuelgan de su agrupador —cliente nacional 105.01, extranjero 105.02— y el RFC las amarra. Las duplicadas se detectan por código y por nombre (razón social limpia) y se funden sumando sus saldos.'],
    ['🎯 Asignación de cuentas', 'Decir una sola vez qué cuenta le toca a qué.',
     'Centralizada: ventas, compras, clientes, proveedores, nómina y los cobros y pagos. Sugiere por nombre y por agrupador del SAT, y el botón «Asignar» acepta la sugerencia de un clic; hay versión masiva.'],
    ['🧠 Memoria por RFC', 'Aprender cómo se codificó antes.',
     'Lee las pólizas y los XML ya contabilizados de la empresa y, para cada proveedor, propone la cuenta con la que se le ha registrado. No decide: llena la bandeja para que una persona confirme.'],
    ['📊 Reportes', 'Balanza, auxiliares y estados financieros.',
     'Dos familias que conviven: los NIF (normados) y los contables, armados por el árbol del propio catálogo. Todos salen a Excel y a PDF con el membrete de la empresa; el estado de resultados tiene versión anual mes por mes.'],
    ['🗓️ Periodos', 'Qué mes se puede tocar.',
     'Las pantallas arrancan en el mes actual. Cerrar un periodo lo bloquea, y el cierre avisa cuando una póliza y su CFDI caen en meses distintos: avisa, no corrige ni impide.'],
    ['🔒 Cierre del ejercicio', 'Pasar de un año al siguiente.',
     'Mensual y anual. El resultado va a la cuenta de utilidad (agrupador 305.01) o de pérdida (305.02), y el traspaso deja las nominales en cero y pasa las de balance al año nuevo. «Reconstruir año» rehace el ejercicio sin tocar los demás.'],
    ['🏦 Conciliación bancaria', 'Cuadrar el banco con la contabilidad.',
     '«Conciliar todo» coteja, sugiere y contabiliza en una pasada; lo conciliado se puede esconder o resaltar. Cada banco necesita su cuenta de efectivo ligada, y sale un PDF formal de saldos ajustados.'],
    ['📤 Obligaciones del SAT', 'DIOT, contabilidad electrónica y cédulas.',
     'La DIOT sale en tabla, en CSV y en el .txt de carga masiva de 54 campos separados por barra; la contabilidad electrónica, en XML del Anexo 24. Las cédulas de ISR e IVA son papel de trabajo mensual armado desde los CFDI. El tipo de operación y la proporción los pone el usuario: no se inventan.'],
    ['📦 Importar respaldo', 'Arrancar con la historia que ya existía.',
     'Lee el respaldo de CPQ (catálogo, pólizas y balanza) y los archivos de Contalink; las pólizas TXT de ancho fijo son idempotentes por UUID. La balanza anterior entra como saldos iniciales. Importar exige e.firma vigente.'],
    ['🏗️ Activo fijo', 'Lo que se deprecia.',
     'Se da de alta desde el XML de la compra y se deprecia en línea recta con los porcentajes de la LISR; el gasto va al 701 y la depreciación acumulada al 171. La póliza mensual es idempotente: volver a correrla no duplica el mes.'],
  ],
};
