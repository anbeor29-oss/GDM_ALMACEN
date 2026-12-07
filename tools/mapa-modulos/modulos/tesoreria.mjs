/**
 * TESORERÍA — leído de backend/src/modules/treasury (bancos, remesas,
 * extractor de movimientos, OCR, conciliación contable) y de la pantalla
 * /treasury con sus pestañas.
 */

export const modulo = {
  clave: 'tesoreria',
  titulo: 'TESORERÍA',
  icono: '🏦',
  color: '#0369a1',
  colorSuave: '#f0f9ff',
  borde: '#7dd3fc',
  subtitulo: 'Bancos · Cuentas por pagar · Pagos programados · Estados de cuenta',
  derecha: [
    {
      icono: '🏦', titulo: 'Bancos', hojas: [
        'Cuentas bancarias de la empresa y su saldo al corte',
        'Antes se programaban pagos sin saber cuánto había',
        'Los saldos se pueden esconder a quien no debe verlos',
        'Cada banco se liga a su cuenta contable de efectivo',
      ],
    },
    {
      icono: '📄', titulo: 'Estados de cuenta', hojas: [
        'El PDF del banco entra directo, en un solo paso',
        'Formato único de siete columnas, venga de donde venga',
        'Escaneado: OCR en el propio servidor, sin programas de fuera',
        'Salida a Excel para revisarlo a mano',
      ],
    },
    {
      icono: '💸', titulo: 'Cuentas por pagar', hojas: [
        'Lo que se le debe a cada proveedor y cuándo',
        'El vencimiento se programa solo al importar la compra a crédito',
        'Fecha del CFDI más los días de crédito del proveedor',
        'Vencimientos por semana y línea de crédito a la vista',
      ],
    },
  ],
  izquierda: [
    {
      icono: '📤', titulo: 'Pagos programados', hojas: [
        'La corrida: a quién se le transfiere y qué día',
        'Se elige proveedor y se marcan sus facturas',
        'Remesa en PDF para autorizar y para el banco',
        'Lo pagado deja de aparecer como pendiente',
      ],
    },
    {
      icono: '🤝', titulo: 'Conciliación', hojas: [
        'Cada movimiento del banco se casa con su comprobante',
        'Empareja por importe y fecha, y de ahí sale la póliza',
        '«Conciliar todo»: cotejar, sugerir y contabilizar',
        'PDF formal de saldos ajustados',
      ],
    },
    {
      icono: '💳', titulo: 'Cobradores de pago', hojas: [
        'Stripe no es un banco: es un cobrador',
        'El cobro entra por el NETO y la comisión trae IVA incluido',
        'Los payouts se leen en negativo',
      ],
    },
  ],
};

export const flujo = {
  clave: 'tesoreria',
  titulo: 'Cómo lo hace — del estado de cuenta al pago conciliado',
  carriles: [
    {
      titulo: 'METER EL BANCO AL SISTEMA',
      pasos: [
        { icono: '📄', texto: 'PDF del banco', tipo: 'inicio' },
        { icono: '🔎', texto: '¿Trae texto?', tipo: 'decision',
          rama: { icono: '🖨️', texto: 'si está escaneado, pasa por OCR', tipo: 'nota' } },
        { icono: '🧰', texto: 'Extrae movimientos', tipo: 'proceso' },
        { icono: '📊', texto: 'Formato de 7 columnas', tipo: 'dato',
          rama: { icono: '⚖️', texto: 'debe cuadrar con el saldo del banco', tipo: 'nota' } },
        { icono: '🏦', texto: 'Queda en la cuenta', tipo: 'fin' },
      ],
    },
    {
      titulo: 'PAGARLE A UN PROVEEDOR',
      pasos: [
        { icono: '🧾', texto: 'Compra a crédito', tipo: 'inicio',
          rama: { icono: '📅', texto: 'vence: fecha del CFDI + sus días', tipo: 'nota' } },
        { icono: '💸', texto: 'Cuentas por pagar', tipo: 'proceso' },
        { icono: '📤', texto: 'Se arma la remesa', tipo: 'proceso',
          rama: { icono: '✅', texto: 'se marcan las facturas a pagar', tipo: 'nota' } },
        { icono: '🖨️', texto: 'PDF para autorizar', tipo: 'doc' },
        { icono: '🏦', texto: 'Sale del banco', tipo: 'fin' },
      ],
    },
    {
      titulo: 'CUADRAR CON LA CONTABILIDAD',
      pasos: [
        { icono: '🔁', texto: 'Movimiento del banco', tipo: 'inicio' },
        { icono: '🔗', texto: '¿Tiene comprobante?', tipo: 'decision',
          rama: { icono: '🔍', texto: 'se busca por importe y fecha', tipo: 'nota' } },
        { icono: '📔', texto: 'Genera su póliza', tipo: 'proceso' },
        { icono: '🙈', texto: 'Se esconde lo conciliado', tipo: 'proceso' },
        { icono: '📋', texto: 'Saldos ajustados en PDF', tipo: 'fin' },
      ],
    },
  ],
  pie: [
    { icono: '🏷️', texto: 'Cada banco necesita su cuenta contable ligada: sin eso no hay conciliación posible' },
    { icono: '👀', texto: 'Hay quien debe ver lo que se debe sin ver los saldos: los bancos se pueden esconder aparte' },
    { icono: '🧮', texto: 'Un cobrador de pagos no es un banco: entra el neto y la comisión viene con IVA adentro' },
  ],
};

export const tabla = {
  clave: 'tesoreria',
  titulo: 'Referencia rápida — Tesorería',
  filas: [
    ['🏦 Bancos', 'Cuánto hay y dónde.',
     'Cuentas bancarias con su saldo al corte. Nació porque se programaban pagos sin saber cuánto había en el banco. Los saldos son una pestaña aparte que se le puede quitar a quien sólo debe ver lo que se debe.'],
    ['📄 Estados de cuenta', 'Meter el movimiento del banco.',
     'El PDF del banco se carga en un solo paso y se normaliza a un formato de siete columnas —fecha, folio, descripción, RFC, depósito, retiro y UUID— sin importar de qué banco venga.'],
    ['🖨️ OCR', 'Cuando el estado viene escaneado.',
     'Corre dentro del mismo servidor, en WASM y JavaScript, sin depender de programas instalados: el entorno de producción no tiene Tesseract ni Python nativos.'],
    ['💸 Cuentas por pagar', 'Qué se debe y cuándo vence.',
     'Al importar una compra a crédito el vencimiento se programa solo: fecha del CFDI más los días de crédito del proveedor. Se ven por semana y contra la línea de crédito.'],
    ['📤 Pagos programados', 'La corrida de pagos.',
     'Se elige proveedor, se marcan las facturas que se le van a pagar y se fija el día; sale la remesa en PDF para autorizar y para el banco. Lo pagado deja de aparecer como pendiente.'],
    ['🤝 Conciliación', 'Casar el banco con la contabilidad.',
     'Cada movimiento del banco se empareja con su comprobante por importe y fecha, y de ahí sale la póliza. «Conciliar todo» hace las tres cosas en una pasada y deja un PDF de saldos ajustados.'],
    ['💳 Cobradores de pago', 'Stripe y parecidos.',
     'No son bancos: el cobro entra por el neto, la comisión viene con IVA incluido —se separa dividiendo entre 1.16— y los pagos a la cuenta se leen en negativo.'],
    ['📊 Excel', 'Revisarlo fuera del sistema.',
     'Cualquier estado de cuenta ya normalizado sale a Excel con el formato de la casa, para cotejarlo a mano cuando algo no cuadra.'],
  ],
};
