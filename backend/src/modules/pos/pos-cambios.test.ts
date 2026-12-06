/**
 * Cambios y devoluciones de mostrador: las decisiones que no se ven.
 *
 * POR QUÉ ESTO SE PRUEBA
 * El movimiento completo —existencias, ticket, nota de crédito y liga entre
 * los tres— se prueba de verdad contra la base con
 * `scripts/probar-pos-cambios.ts`, porque un cambio es casi todo inventario y
 * eso sólo se comprueba contando piezas antes y después.
 *
 * Lo que queda aquí es distinto: son cuatro decisiones que, si alguien las
 * deshace sin darse cuenta, NO rompen ninguna pantalla —y por eso no se
 * notarían— y cada una ya causó un defecto real durante la construcción:
 *
 *   1. EL CAMINO LO ESCOGE EL SERVIDOR. Si la pantalla decidiera entre cambio
 *      directo y nota de crédito, una pestaña abierta desde antes del cierre
 *      de caja intentaría corregir un ticket que ya quedó facturado.
 *   2. LA DEVOLUCIÓN AL INVENTARIO LA HACE EL POS, no `createCreditNote`. Esa
 *      función valida cada producto contra las partidas de la FACTURA, y en la
 *      factura global del día la partida es el producto genérico «VENTA
 *      MOSTRADOR»: la blusa que regresó el cliente no aparece ahí.
 *   3. CANCELAR UNA VENTA QUE YA TUVO CAMBIOS no devuelve dos veces la misma
 *      pieza. La cancelación suma los SALE_OUT del ticket, y parte de esa
 *      mercancía ya volvió al almacén por el cambio.
 *   4. EL TOPE DE LO QUE SE PUEDE REGRESAR no resta dos veces lo mismo. El
 *      cambio directo reescribe el ticket (ahí ya está restado); sólo lo
 *      acreditado con nota baja el tope.
 *
 * Es estructural —lee los archivos— porque la suite no toca base de datos.
 * Vale igual: lo que se vigila es dónde está puesta cada decisión.
 */
import * as fs from 'fs';
import * as path from 'path';

const AQUI = __dirname;
const leer = (...p: string[]) => fs.readFileSync(path.join(AQUI, ...p), 'utf8');

const SERVICIO = leer('pos-cambios.service.ts');
const POS = leer('pos.service.ts');
const RUTAS = leer('pos.routes.ts');
const MIGRACION = leer(
  '..', '..', 'database', 'migrations', '2026-12-05c_pos_cambios.sql');

const FRONT = path.join(AQUI, '..', '..', '..', '..', 'frontend', 'src');
const PANEL = fs.readFileSync(path.join(FRONT, 'pages', 'pos', 'PanelCambio.tsx'), 'utf8');
const PANTALLA = fs.readFileSync(path.join(FRONT, 'pages', 'PointOfSale.tsx'), 'utf8');

/** El código sin comentarios: aquí se CITA lo que no se hace, y un detector
 *  que lea comentarios acusaría a quien documentó la decisión. */
const sinComentarios = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const CODIGO = sinComentarios(SERVICIO);

describe('el camino lo escoge el servidor, no la pantalla', () => {
  it('la vía se deduce del COMPROBANTE de la venta, no de su fecha', () => {
    /* Por fecha falla en los dos sentidos: un ticket de hace tres días cuya
     * caja nunca se cerró no tiene CFDI que acreditar, y uno de hoy que el
     * cliente pidió facturado lo tiene desde el primer minuto. */
    expect(CODIGO).toMatch(
      /export function viaDeVenta[\s\S]{0,200}invoice_id \|\| venta\.global_invoice_id \? 'NOTA_CREDITO' : 'DIRECTO'/);
  });

  it('hay UNA sola puerta y es la que decide', () => {
    expect(CODIGO).toMatch(/export async function procesarCambio/);
    expect(CODIGO).toMatch(
      /viaDeVenta\(venta\) === 'DIRECTO'\s*\?\s*cambioDirecto[\s\S]{0,80}:\s*devolucionConNota/);
  });

  it('la ruta llama a esa puerta y no a los dos caminos por separado', () => {
    const r = sinComentarios(RUTAS);
    expect(r).toMatch(/router\.post\(\s*'\/sales\/:id\/cambio'/);
    expect(r).toMatch(/procesarCambio\(companyId\(req\), req\.params\.id/);
    expect(r).not.toMatch(/req\.body[\s\S]{0,40}\bvia\b/);
  });

  it('cada camino rechaza la venta que no le toca', () => {
    /* cambioDirecto sobre una venta facturada, y devolucionConNota sobre una
     * que no lo está: los dos se niegan con su razón. */
    expect(CODIGO).toMatch(/viaDeVenta\(venta\) !== 'DIRECTO'\)\s*\{\s*throw new ConflictError/);
    expect(CODIGO).toMatch(/viaDeVenta\(venta\) === 'DIRECTO'\)\s*\{\s*throw new ConflictError/);
  });
});

describe('la nota de crédito', () => {
  it('va con tipo de relación 03, devolución de mercancía', () => {
    expect(SERVICIO).toMatch(/TIPO_RELACION_DEVOLUCION = '03'/);
    expect(CODIGO).toMatch(/tipoRelacion: TIPO_RELACION_DEVOLUCION/);
  });

  it('NO le pasa returnItems: validaría contra las partidas de la factura', () => {
    /* En la global del día las partidas son el producto genérico «VENTA
     * MOSTRADOR», así que el SKU real que regresó el cliente sería rechazado.
     * El tope correcto para un cambio de mostrador es el TICKET. */
    expect(CODIGO).not.toMatch(/returnItems/);
  });

  it('exige que la factura esté TIMBRADA antes de intentar timbrar la nota', () => {
    expect(CODIGO).toMatch(/if \(!venta\.factura_uuid\)/);
    expect(SERVICIO).toMatch(/folio fiscal/);
  });

  it('se emite al cliente de la FACTURA, no a uno que mande la pantalla', () => {
    expect(CODIGO).toMatch(/customerId: venta\.factura_customer_id/);
    expect(CODIGO).toMatch(/invoiceId: venta\.factura_id/);
  });

  it('valida TODO antes de timbrar: el folio fiscal no se puede deshacer', () => {
    const iValida = CODIGO.indexOf('resolverDevolucion(partidas, input.devuelve)');
    const iTimbra = CODIGO.indexOf('creditNotes.createCreditNote');
    expect(iValida).toBeGreaterThan(0);
    expect(iTimbra).toBeGreaterThan(iValida);
  });

  it('el ticket nuevo del cambio queda LIGADO a la nota', () => {
    expect(CODIGO).toMatch(/UPDATE pos_returns[\s\S]{0,120}nueva_venta_id = \$1/);
    expect(CODIGO).toMatch(/credit_note_id/);
  });
});

describe('el inventario no se mueve dos veces', () => {
  it('la mercancía que regresa se apunta a pos_return', () => {
    expect(CODIGO).toMatch(/movementType: 'CUSTOMER_RETURN'[\s\S]{0,200}referenceType: 'pos_return'/);
  });

  it('la que se lleva se apunta al TICKET, para que cancelar la devuelva', () => {
    expect(CODIGO).toMatch(/movementType: 'SALE_OUT'[\s\S]{0,220}referenceType: 'pos_sale'/);
  });

  it('cancelar una venta RESTA lo que ya regresó por un cambio', () => {
    const c = sinComentarios(POS);
    /* Antes sumaba nada más los SALE_OUT y devolvía otra vez la pieza que ya
     * había vuelto al almacén con el cambio. */
    expect(c).toMatch(/WITH salio AS/);
    expect(c).toMatch(/reference_type = 'pos_return' AND m\.movement_type = 'CUSTOMER_RETURN'/);
    expect(c).toMatch(/s\.cantidad - COALESCE\(r\.cantidad, 0\)/);
  });

  it('sacar mercancía respeta el bloqueo por falta de existencia de la empresa', () => {
    expect(CODIGO).toMatch(/inventory_block_no_stock/);
    expect(CODIGO).toMatch(/No hay existencia de/);
  });
});

describe('el tope de lo que el cliente puede regresar', () => {
  it('sólo lo ACREDITADO CON NOTA baja el tope', () => {
    /* El cambio directo reescribe el ticket: la resta ya está en `cantidad`.
     * Restarla otra vez dejaba el tope en cero y el cajero no podía cambiar la
     * segunda pieza de un ticket de dos. */
    expect(CODIGO).toMatch(/WHEN r\.via = 'NOTA_CREDITO' THEN ri\.quantity ELSE 0 END\) AS con_nota/);
    expect(CODIGO).toMatch(/WHEN r\.via = 'DIRECTO'\s+THEN ri\.quantity ELSE 0 END\) AS directa/);
    expect(CODIGO).toMatch(/disponible: centavos\(Number\(p\.cantidad\) - Number\(p\.devuelta\)\)/);
  });

  it('lo que no está en el ticket no se puede devolver con él', () => {
    expect(SERVICIO).toMatch(/Ese producto no está en el ticket/);
  });

  it('el precio devuelto es el que se COBRÓ, no el de lista de hoy', () => {
    expect(CODIGO).toMatch(/v\.importe \/ NULLIF\(v\.cantidad, 0\)/);
  });
});

describe('el ticket queda cuadrado después de un cambio directo', () => {
  it('se vuelve a sumar de sus renglones, no se parcha a mano', () => {
    expect(CODIGO).toMatch(/async function recalcularTicket/);
    expect(CODIGO).toMatch(/UPDATE pos_sales SET subtotal = \$1, tax = \$2, total = \$3/);
  });

  it('si no queda ningún renglón, el ticket se cancela', () => {
    /* Dejarlo en cero lo metería a la factura global del día con un concepto
     * de $0. Y se marca el estado a mano: llamar a cancelSale devolvería la
     * mercancía otra vez. */
    expect(CODIGO).toMatch(/renglones === 0[\s\S]{0,400}status = 'CANCELLED'/);
  });
});

describe('quién puede hacer cada cosa', () => {
  it('el cambio lo hace quien vende, con pos:sell', () => {
    expect(sinComentarios(RUTAS)).toMatch(
      /router\.post\(\s*'\/sales\/:id\/cambio',\s*requireCapability\('pos:sell'\)/);
  });

  it('el que emite nota de crédito pide ADMIN o gerente', () => {
    const r = sinComentarios(RUTAS);
    expect(r).toMatch(/via === 'NOTA_CREDITO' && !\['ADMIN', 'MANAGER', 'SUPER_ADMIN'\]/);
    expect(r).toMatch(/throw new ForbiddenError/);
  });

  it('y eso se decide con el estado REAL de la venta', () => {
    expect(sinComentarios(RUTAS)).toMatch(/await viaDeVentaPorId\(companyId\(req\), req\.params\.id\)/);
  });
});

describe('la migración', () => {
  it('crea las dos tablas del movimiento', () => {
    expect(MIGRACION).toMatch(/CREATE TABLE IF NOT EXISTS pos_returns/);
    expect(MIGRACION).toMatch(/CREATE TABLE IF NOT EXISTS pos_return_items/);
  });

  it('la vía y el tipo van acotados en la base, no sólo en el código', () => {
    expect(MIGRACION).toMatch(/via\s+VARCHAR\(14\) NOT NULL CHECK \(via IN \('DIRECTO', 'NOTA_CREDITO'\)\)/);
    expect(MIGRACION).toMatch(/tipo\s+VARCHAR\(12\) NOT NULL CHECK \(tipo IN \('CAMBIO', 'DEVOLUCION'\)\)/);
    expect(MIGRACION).toMatch(/direccion\s+VARCHAR\(6\) NOT NULL CHECK \(direccion IN \('ENTRA', 'SALE'\)\)/);
  });

  it('un ticket con devoluciones no se puede borrar y dejar el rastro colgando', () => {
    expect(MIGRACION).toMatch(/pos_sale_id\s+UUID NOT NULL REFERENCES pos_sales\(id\) ON DELETE RESTRICT/);
  });

  it('agrega la columna que el POS escribía y la tabla no tenía', () => {
    /* `pos_sale_items` nació dos veces y la fusión de julio la dejó con
     * `total`, mientras pos.service.ts inserta `line_total`: en una base nueva
     * el POS reventaba en la primera venta. */
    expect(MIGRACION).toMatch(/ADD COLUMN line_total NUMERIC\(15,2\)/);
    expect(MIGRACION).toMatch(/UPDATE pos_sale_items SET line_total = total/);
    expect(POS).toMatch(/INSERT INTO pos_sale_items \(pos_sale_id, product_id, quantity, unit_price, line_total\)/);
  });
});

describe('las pantallas enseñan el camino, no lo deciden', () => {
  it('el panel toma la vía del servidor', () => {
    expect(PANEL).toMatch(/const via: 'DIRECTO' \| 'NOTA_CREDITO' = d\?\.via \|\| 'DIRECTO'/);
    expect(PANEL).toMatch(/\{d\.aviso\}/);
  });

  it('no manda la vía al servidor: la decide él', () => {
    expect(sinComentarios(PANEL)).not.toMatch(/hacerCambioPos\([\s\S]{0,300}via:/);
  });

  it('el botón dice lo que va a pasar, incluida la nota', () => {
    expect(PANEL).toMatch(/Emitir nota y cambiar/);
    expect(PANEL).toMatch(/Emitir nota y devolver/);
    expect(PANEL).toMatch(/Hacer el cambio/);
  });

  it('enseña los folios del movimiento: la nota y el ticket nuevo', () => {
    expect(PANEL).toMatch(/hecho\.creditNote/);
    expect(PANEL).toMatch(/hecho\.nuevaVenta/);
  });

  it('el punto de venta abre el cambio desde la venta del día y desde la búsqueda', () => {
    expect(PANTALLA).toMatch(/onClick=\{\(\) => abrirCambio\(s\.id\)\}/);
    expect(PANTALLA).toMatch(/<BuscarVenta onElegir=\{abrirCambio\} \/>/);
  });

  it('y la búsqueda alcanza días pasados, que es donde empieza un cambio', () => {
    expect(PANTALLA).toMatch(/getVentasRecientesPos\(dias, texto\)/);
    expect(PANTALLA).toMatch(/Últimos 30 días/);
  });
});
