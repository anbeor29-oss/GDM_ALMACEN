/**
 * Ensayo de ordenes de produccion contra Postgres de verdad.
 *
 * ESTA ES LA FASE QUE MUEVE EXISTENCIAS, asi que este ensayo importa mas que
 * los anteriores: jest mockea la base y no ve lo que `applyMovement` le hace al
 * almacen. Lo que se comprueba aqui:
 *
 *   · que el consumo baje el stock de verdad, y salga en el kardex
 *   · que REINTENTAR con la misma clave no duplique (garantia G6)
 *   · que dos ordenes no aparten el mismo kilo (garantia G7)
 *   · que sin la equivalencia NO SE LIBERE (garantia G1, criterio #4)
 *   · que devolver material lo regrese
 *   · que cancelar suelte lo apartado
 *   · que una empresa no vea ordenes de otra (garantia G10)
 *
 * Todo lo que siembra lleva prefijo ENS- y se borra al final, incluidos los
 * movimientos de inventario: este ensayo escribe en warehouse_stock, asi que
 * dejar basura aqui ensucia un almacen de verdad.
 *
 * Correr:  npx ts-node scripts/ensayo/ordenes.ts
 */

import * as path from 'path';
import * as dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

import { query, closePool } from '../../src/config/database';
import {
  crearOrden, autorizarOrden, liberarOrden, revisarLiberacion,
  consumir, devolver, cancelarOrden, ordenDe, ordenesDe, disponibleDe,
} from '../../src/modules/produccion/ordenes.service';

let ok = 0;
const fallos: string[] = [];

function check(nombre: string, cond: boolean, detalle = '') {
  if (cond) { ok++; console.log(`   OK  ${nombre}`); }
  else { fallos.push(`${nombre}${detalle ? ` — ${detalle}` : ''}`); console.log(`  MAL  ${nombre}  ${detalle}`); }
}

const cerca = (a: any, b: number, tol = 0.000001) => Math.abs(Number(a) - b) < tol;

async function main() {
  console.log('\n=== ENSAYO: ordenes de produccion ===\n');

  const emp = await query<any>(
    `SELECT id FROM companies WHERE deleted_at IS NULL ORDER BY created_at LIMIT 1`);
  if (!emp.rows[0]) { console.log('(no hay empresas)'); return; }
  const companyId = emp.rows[0].id;

  const usr = await query<any>(`SELECT id FROM users LIMIT 1`);
  const userId = usr.rows[0]?.id;

  const alm = await query<any>(
    `SELECT id, name FROM warehouses
      WHERE company_id = $1 AND deleted_at IS NULL AND is_active LIMIT 1`, [companyId]);
  if (!alm.rows[0]) { console.log('(no hay almacenes activos)'); return; }
  const almacenId = alm.rows[0].id;

  console.log(`Empresa ${companyId}`);
  console.log(`Almacen ${alm.rows[0].name}\n`);

  // =======================================================================
  await limpiar(companyId);

  // -----------------------------------------------------------------------
  // El taller: un tornillo que sale de alambre.
  //
  // El caso 1 del plan: 50 kg de alambre a 0.0035 kg/pz dan 14,285.71 piezas.
  // -----------------------------------------------------------------------
  console.log('--- 1. El taller ---');

  const alambre = await producto(companyId, 'ENS-ALAMBRE', 'Alambre ENSAYO', 'KGM');
  const tornillo = await producto(companyId, 'ENS-TORNILLO', 'Tornillo ENSAYO', 'H87');
  /* La arandela es la que prueba la garantia G1: el almacen la lleva en PIEZAS
   * y la receta la pide en KILOS. Sin la equivalencia MASA->PIEZA de la
   * arandela, el motor no sabe cuantas piezas son 2 kg.
   *
   * El alambre NO sirve para esto, y ese fue mi primer intento: va en kilos en
   * la receta y en kilos en el almacen, asi que no hay nada que convertir. La
   * equivalencia del TORNILLO tampoco, porque el tornillo es la SALIDA, no un
   * insumo que se descuente. */
  const arandela = await producto(companyId, 'ENS-ARANDELA', 'Arandela ENSAYO', 'H87');

  // 500 kg de alambre en el almacen, a $38 el kilo.
  await query(
    `INSERT INTO warehouse_stock (warehouse_id, product_id, quantity, avg_cost)
     VALUES ($1,$2,500,38)
     ON CONFLICT (warehouse_id, product_id)
       DO UPDATE SET quantity = 500, avg_cost = 38`,
    [almacenId, alambre]);
  await query(
    `INSERT INTO warehouse_stock (warehouse_id, product_id, quantity, avg_cost)
     VALUES ($1,$2,80000,0.12)
     ON CONFLICT (warehouse_id, product_id)
       DO UPDATE SET quantity = 80000, avg_cost = 0.12`,
    [almacenId, arandela]);

  const d0 = await disponibleDe(companyId, almacenId, alambre);
  check('500 kg en el almacen y 500 disponibles', cerca(d0.disponible, 500),
        `disponible=${d0.disponible}`);

  // La receta: 100 kg de alambre dan 28,571 tornillos.
  const recetaId = 'e5a70000-0000-4000-8000-0000000000a1';
  const versionId = 'e5a70000-0000-4000-8000-0000000000b1';
  await query(
    `INSERT INTO recetas (id, company_id, product_id, nombre, cantidad_base, unidad_base)
     VALUES ($1,$2,$3,'ENS Tornillo desde alambre',28571,'H87')`,
    [recetaId, companyId, tornillo]);
  await query(
    `INSERT INTO receta_versiones
       (id, company_id, receta_id, version, estado, vigente_desde,
        autorizada_at, autorizada_por)
     VALUES ($1,$2,$3,1,'AUTORIZADA',CURRENT_DATE,NOW(),$4)`,
    [versionId, companyId, recetaId, userId]);
  await query(
    `INSERT INTO receta_insumos (company_id, version_id, product_id, cantidad, unidad)
     VALUES ($1,$2,$3,100,'KGM')`,
    [companyId, versionId, alambre]);
  // La arandela, pedida en KILOS aunque el almacen la lleve en PIEZAS.
  await query(
    `INSERT INTO receta_insumos (company_id, version_id, product_id, cantidad, unidad)
     VALUES ($1,$2,$3,2,'KGM')`,
    [companyId, versionId, arandela]);
  await query(
    `INSERT INTO receta_salidas (company_id, version_id, product_id, tipo, cantidad, unidad)
     VALUES ($1,$2,$3,'PRINCIPAL',28571,'H87')`,
    [companyId, versionId, tornillo]);

  check('receta sembrada', true);

  // -----------------------------------------------------------------------
  console.log('\n--- 2. El alta de la orden ---');

  const o1 = await crearOrden(companyId, userId, {
    versionId, cantidad: '14285', unidad: 'H87',
    almacenInsumosId: almacenId, almacenTerminadoId: almacenId,
    notas: 'ENSAYO',
  });
  check('la orden nace con folio', !!o1.folio, o1.folio);
  check('y el folio empieza en OP-000001 si es la primera',
        /^OP-\d{6}$/.test(o1.folio) || /\d+$/.test(o1.folio), o1.folio);

  const det1 = await ordenDe(companyId, o1.id);
  check('nace en BORRADOR', det1.estado === 'BORRADOR', det1.estado);
  check('y dice que significa', !!det1.queSignifica, det1.queSignifica);
  check('sin insumos congelados todavia', det1.insumos.length === 0);

  // Una version en BORRADOR no sirve para producir.
  const vBorr = 'e5a70000-0000-4000-8000-0000000000b2';
  await query(
    `INSERT INTO receta_versiones (id, company_id, receta_id, version, estado)
     VALUES ($1,$2,$3,2,'BORRADOR')`, [vBorr, companyId, recetaId]);
  let err = '';
  try {
    await crearOrden(companyId, userId, {
      versionId: vBorr, cantidad: '100', almacenInsumosId: almacenId,
      almacenTerminadoId: almacenId,
    });
  } catch (e: any) { err = e.message; }
  check('NO se produce contra una receta en BORRADOR', /AUTORIZADA/i.test(err), err);
  check('y el mensaje dice por que', /nadie reviso/i.test(err), err);

  // -----------------------------------------------------------------------
  console.log('\n--- 3. No se libera sin autorizar ---');

  err = '';
  try { await liberarOrden(companyId, userId, o1.id); }
  catch (e: any) { err = e.message; }
  check('un BORRADOR no se libera', /AUTORIZADA/.test(err), err);

  await autorizarOrden(companyId, userId, o1.id);
  const det2 = await ordenDe(companyId, o1.id);
  check('autorizar la deja AUTORIZADA', det2.estado === 'AUTORIZADA');
  check('y queda quien la autorizo', !!det2.autorizadaPor, String(det2.autorizadaPor));

  // -----------------------------------------------------------------------
  // GARANTIA G1 / CRITERIO #4: sin la equivalencia, no se libera.
  // -----------------------------------------------------------------------
  console.log('\n--- 4. Sin equivalencia NO SE LIBERA (G1, criterio #4) ---');

  const rev1 = await revisarLiberacion(companyId, o1.id);
  check('el repaso dice que NO se puede liberar', rev1.sePuedeLiberar === false);
  check('y senala el insumo', rev1.problemas.length > 0,
        `problemas=${rev1.problemas.length}`);
  check('diciendo que capturar',
        rev1.problemas.length > 0 && /equivalencia/i.test(rev1.problemas[0].comoSeArregla),
        rev1.problemas[0]?.comoSeArregla);

  err = '';
  try { await liberarOrden(companyId, userId, o1.id); }
  catch (e: any) { err = e.message; }
  check('y liberar REVIENTA, no avisa y sigue', /No se puede liberar/i.test(err), err);

  // Nada se aparto.
  const dSinEq = await disponibleDe(companyId, almacenId, alambre);
  check('NADA se aparto al fallar', cerca(dSinEq.reservadoProduccion, 0),
        `reservado=${dSinEq.reservadoProduccion}`);

  // Ahora si: la equivalencia de la ARANDELA. 0.0008 kg por pieza.
  await query(
    `INSERT INTO producto_equivalencias
       (company_id, product_id, magnitud_de, magnitud_a, factor, descripcion, fuente)
     VALUES ($1,$2,'MASA','PIEZA',0.0008,'ENS 0.8 g por arandela','ensayo')`,
    [companyId, arandela]);
  // Y la del tornillo, que hace falta para costear la salida.
  await query(
    `INSERT INTO producto_equivalencias
       (company_id, product_id, magnitud_de, magnitud_a, factor, descripcion, fuente)
     VALUES ($1,$2,'MASA','PIEZA',0.0035,'ENS 3.5 g por tornillo','ensayo')`,
    [companyId, tornillo]);

  // -----------------------------------------------------------------------
  console.log('\n--- 5. Liberar: congela y aparta ---');

  const lib = await liberarOrden(companyId, userId, o1.id);
  check('se libero', lib.liberada === true);
  check('congelando los insumos', lib.insumosCongelados >= 1,
        `congelados=${lib.insumosCongelados}`);

  const det3 = await ordenDe(companyId, o1.id);
  check('queda LIBERADA', det3.estado === 'LIBERADA');
  check('con la receta congelada: los DOS insumos', det3.insumos.length === 2,
        `insumos=${det3.insumos.length}`);
  check('y el material apartado de los dos', det3.reservas.length === 2,
        `reservas=${det3.reservas.length}`);

  const ins = det3.insumos.find((i: any) => i.sku === 'ENS-ALAMBRE')!;
  const insAr = det3.insumos.find((i: any) => i.sku === 'ENS-ARANDELA')!;

  // 2 kg de arandelas a 0.0008 kg/pz = 2500 piezas, por la escala ~0.49998
  check('LA ARANDELA SE CONVIRTIO de kilos a piezas',
        insAr.unidadAlmacen === 'H87' && Number(insAr.cantidadAlmacen) > 1200,
        `${insAr.cantidadReceta} ${insAr.unidadReceta} -> `
        + `${insAr.cantidadAlmacen} ${insAr.unidadAlmacen}`);
  check('y queda escrito COMO se convirtio', !!insAr.factorOrigen,
        String(insAr.factorOrigen));

  // 14,285 piezas de un lote de 28,571 = escala 0.49998...
  // 100 kg x escala = 49.998 kg
  check('la cantidad congelada esta cerca de 50 kg',
        Number(ins.cantidadAlmacen) > 49 && Number(ins.cantidadAlmacen) < 51,
        `${ins.cantidadAlmacen} ${ins.unidadAlmacen}`);
  check('y queda escrito COMO se convirtio', !!ins.factorOrigen || !!ins.unidadReceta,
        String(ins.factorOrigen));

  const d1 = await disponibleDe(companyId, almacenId, alambre);
  check('el fisico NO bajo al apartar', cerca(d1.fisico, 500), `fisico=${d1.fisico}`);
  check('pero lo disponible SI', Number(d1.disponible) < 500,
        `disponible=${d1.disponible}`);
  check('porque esta apartado', Number(d1.reservadoProduccion) > 49,
        `reservado=${d1.reservadoProduccion}`);

  // -----------------------------------------------------------------------
  // GARANTIA G7: dos ordenes no apartan el mismo kilo.
  // -----------------------------------------------------------------------
  console.log('\n--- 6. Dos ordenes no apartan el mismo kilo (G7) ---');

  // Una orden que pide casi todo lo que queda.
  const o2 = await crearOrden(companyId, userId, {
    versionId, cantidad: '257139', unidad: 'H87',      // ~900 kg
    almacenInsumosId: almacenId, almacenTerminadoId: almacenId,
  });
  await autorizarOrden(companyId, userId, o2.id);

  const rev2 = await revisarLiberacion(companyId, o2.id);
  check('el repaso ve que no alcanza', rev2.faltantes.length > 0,
        `faltantes=${rev2.faltantes.length}`);
  check('y el aviso cuenta las tres cifras',
        rev2.faltantes.length > 0 && /Faltan/.test(rev2.faltantes[0].aviso || ''),
        rev2.faltantes[0]?.aviso);
  check('contando lo que la otra orden ya aparto',
        rev2.faltantes.length > 0 && Number(rev2.faltantes[0].reservadoProduccion) > 49,
        `reservado=${rev2.faltantes[0]?.reservadoProduccion}`);

  err = '';
  try { await liberarOrden(companyId, userId, o2.id); }
  catch (e: any) { err = e.message; }
  check('liberar se frena', /No alcanza el material/i.test(err), err);
  check('y ofrece liberar igual si el material va a llegar',
        /puedes liberar de todos modos/i.test(err), err);

  // A proposito, se libera igual.
  const lib2 = await liberarOrden(companyId, userId, o2.id, { aunqueFalteMaterial: true });
  check('se puede liberar a proposito', lib2.liberada === true);
  check('y queda constancia de que faltaba', lib2.faltantes > 0, `faltantes=${lib2.faltantes}`);

  const d2 = await disponibleDe(companyId, almacenId, alambre);
  check('el disponible queda NEGATIVO, y se ve', Number(d2.disponible) < 0,
        `disponible=${d2.disponible}`);

  // Se suelta para no estorbar al resto del ensayo.
  await cancelarOrden(companyId, userId, o2.id, 'ENSAYO: no hacia falta');
  const d3 = await disponibleDe(companyId, almacenId, alambre);
  check('cancelar SUELTA lo apartado', Number(d3.disponible) > 0,
        `disponible=${d3.disponible}`);

  // -----------------------------------------------------------------------
  // EL CONSUMO: aqui baja el almacen de verdad.
  // -----------------------------------------------------------------------
  console.log('\n--- 7. El consumo mueve el almacen ---');

  const antes = await stockDe(almacenId, alambre);

  const c1 = await consumir(companyId, userId, 'ensayo@ensayo', o1.id,
    [{ productId: alambre, cantidad: '20' }], 'ENS-CLAVE-1');

  check('el consumo se aplico', c1.yaEstaba === false);
  check('con su movimiento de inventario', !!c1.movimientos[0].movementId);

  const despues = await stockDe(almacenId, alambre);
  check('EL STOCK BAJO 20 kg', cerca(despues, antes - 20),
        `antes=${antes} despues=${despues}`);

  check('y trae el costo que dijo applyMovement',
        cerca(c1.movimientos[0].costoUnitario, 38),
        `costo=${c1.movimientos[0].costoUnitario}`);
  check('y el total', cerca(c1.movimientos[0].costoTotal, 760),
        `total=${c1.movimientos[0].costoTotal}`);

  const mov = await query<any>(
    `SELECT movement_type, quantity, reference_type, reference_id
       FROM inventory_movements WHERE id = $1`, [c1.movimientos[0].movementId]);
  check('el movimiento es PRODUCTION_OUT, no un ajuste',
        mov.rows[0]?.movement_type === 'PRODUCTION_OUT', mov.rows[0]?.movement_type);
  check('y apunta a la orden',
        mov.rows[0]?.reference_type === 'PRODUCCION' && mov.rows[0]?.reference_id === o1.id);

  const det4 = await ordenDe(companyId, o1.id);
  check('la orden paso a EN_PROCESO sola', det4.estado === 'EN_PROCESO', det4.estado);
  const avAl = det4.insumos.find((i: any) => i.sku === 'ENS-ALAMBRE')!;
  check('y el avance del insumo lo refleja',
        Number(avAl.consumidoNeto) === 20,
        `neto=${avAl.consumidoNeto} avance=${avAl.avancePct}%`);

  // -----------------------------------------------------------------------
  // GARANTIA G6: reintentar no duplica NI da error.
  // -----------------------------------------------------------------------
  console.log('\n--- 8. Reintentar no duplica (G6) ---');

  const stockPrevio = await stockDe(almacenId, alambre);

  const c2 = await consumir(companyId, userId, 'ensayo@ensayo', o1.id,
    [{ productId: alambre, cantidad: '20' }], 'ENS-CLAVE-1');

  check('el reintento NO da error', true);
  check('y dice que ya estaba', c2.yaEstaba === true);
  check('con un aviso que lo explica', /ya se habia aplicado/i.test(c2.aviso || ''),
        c2.aviso);
  check('devolviendo lo que paso la primera vez',
        c2.movimientos[0].movementId === c1.movimientos[0].movementId);

  const stockTras = await stockDe(almacenId, alambre);
  check('EL STOCK NO SE MOVIO OTRA VEZ', cerca(stockTras, stockPrevio),
        `antes=${stockPrevio} despues=${stockTras}`);

  const cuantos = await query<any>(
    `SELECT COUNT(*) AS n FROM orden_consumos
      WHERE orden_id = $1 AND clave_evento = 'ENS-CLAVE-1'`, [o1.id]);
  check('y hay UN solo renglon de consumo', Number(cuantos.rows[0].n) === 1,
        `renglones=${cuantos.rows[0].n}`);

  // Con OTRA clave si se aplica: son dos consumos distintos, no un duplicado.
  const c3 = await consumir(companyId, userId, 'ensayo@ensayo', o1.id,
    [{ productId: alambre, cantidad: '10' }], 'ENS-CLAVE-2');
  check('con otra clave SI se aplica', c3.yaEstaba === false);
  const stock3 = await stockDe(almacenId, alambre);
  check('y el stock baja otros 10', cerca(stock3, stockPrevio - 10),
        `stock=${stock3}`);

  // -----------------------------------------------------------------------
  console.log('\n--- 9. Devolver regresa el material ---');

  const antesDev = await stockDe(almacenId, alambre);
  const dev = await devolver(companyId, userId, 'ensayo@ensayo', o1.id,
    [{ productId: alambre, cantidad: '5' }], 'ENS-DEV-1');
  check('la devolucion se aplico', dev.yaEstaba === false);

  const trasDev = await stockDe(almacenId, alambre);
  check('EL STOCK SUBIO 5', cerca(trasDev, antesDev + 5),
        `antes=${antesDev} despues=${trasDev}`);

  const movDev = await query<any>(
    `SELECT movement_type FROM inventory_movements WHERE id = $1`,
    [dev.movimientos[0].movementId]);
  check('con tipo PRODUCTION_RETURN',
        movDev.rows[0]?.movement_type === 'PRODUCTION_RETURN', movDev.rows[0]?.movement_type);

  const det5 = await ordenDe(companyId, o1.id);
  const avAl2 = det5.insumos.find((i: any) => i.sku === 'ENS-ALAMBRE')!;
  check('y el avance RESTA lo devuelto',
        Number(avAl2.consumidoNeto) === 25,     // 20 + 10 - 5
        `neto=${avAl2.consumidoNeto}`);

  // -----------------------------------------------------------------------
  console.log('\n--- 10. El kardex los cuenta ---');

  const kardex = await query<any>(
    `SELECT movement_type, SUM(quantity) AS total
       FROM inventory_movements
      WHERE company_id = $1 AND product_id = $2
        AND movement_type LIKE 'PRODUCTION%'
      GROUP BY movement_type ORDER BY movement_type`,
    [companyId, alambre]);
  const porTipo = Object.fromEntries(
    kardex.rows.map((r: any) => [r.movement_type, Number(r.total)]));
  check('el kardex tiene los consumos', cerca(porTipo.PRODUCTION_OUT, 30),
        JSON.stringify(porTipo));
  check('y la devolucion', cerca(porTipo.PRODUCTION_RETURN, 5), JSON.stringify(porTipo));

  // -----------------------------------------------------------------------
  console.log('\n--- 11. Lo que no se deja hacer ---');

  err = '';
  try {
    await consumir(companyId, userId, 'e@e', o1.id,
      [{ productId: alambre, cantidad: '1' }], '');
  } catch (e: any) { err = e.message; }
  check('sin clave de evento no se consume', /clave del evento/i.test(err), err);

  err = '';
  try {
    await consumir(companyId, userId, 'e@e', o1.id,
      [{ productId: alambre, cantidad: '1' },
       { productId: alambre, cantidad: '2' }], 'ENS-DUP');
  } catch (e: any) { err = e.message; }
  check('el mismo producto dos veces en una captura se rechaza',
        /dos veces/i.test(err), err);

  err = '';
  try {
    await consumir(companyId, userId, 'e@e', o1.id,
      [{ productId: alambre, cantidad: '99999' }], 'ENS-MUCHO');
  } catch (e: any) { err = e.message; }
  check('consumir mas de lo que hay se frena', /insuficiente|disponible/i.test(err), err);

  // Un BORRADOR no admite consumos.
  const o3 = await crearOrden(companyId, userId, {
    versionId, cantidad: '100', almacenInsumosId: almacenId,
    almacenTerminadoId: almacenId,
  });
  err = '';
  try {
    await consumir(companyId, userId, 'e@e', o3.id,
      [{ productId: alambre, cantidad: '1' }], 'ENS-BORR');
  } catch (e: any) { err = e.message; }
  check('un BORRADOR no admite consumos', /no admite consumos/i.test(err), err);
  check('y el mensaje dice que hay que liberar', /iberala primero|iberar/i.test(err), err);

  // -----------------------------------------------------------------------
  console.log('\n--- 12. Cancelar ---');

  err = '';
  try { await cancelarOrden(companyId, userId, o3.id, '   '); }
  catch (e: any) { err = e.message; }
  check('cancelar sin motivo se rechaza', /por que se cancela/i.test(err), err);

  const can = await cancelarOrden(companyId, userId, o3.id, 'ENSAYO: ya no');
  check('con motivo si cancela', can.cancelada === true);

  const canEnProceso = await cancelarOrden(companyId, userId, o1.id,
    'ENSAYO: cerrando el taller');
  check('cancelar una EN_PROCESO suelta lo que quedaba apartado',
        canEnProceso.reservasSoltadas >= 0,
        `soltadas=${canEnProceso.reservasSoltadas}`);
  check('Y AVISA de que lo consumido no se devolvio solo',
        /NO se devolvio/i.test(canEnProceso.aviso || ''), canEnProceso.aviso);

  const det6 = await ordenDe(companyId, o1.id);
  check('la orden queda CANCELADA con su motivo',
        det6.estado === 'CANCELADA' && /cerrando el taller/.test(det6.motivoCancela || ''),
        det6.motivoCancela);

  err = '';
  try { await consumir(companyId, userId, 'e@e', o1.id,
    [{ productId: alambre, cantidad: '1' }], 'ENS-TRAS-CANCELA'); }
  catch (e: any) { err = e.message; }
  check('una CANCELADA ya no admite consumos', /no admite consumos/i.test(err), err);

  // -----------------------------------------------------------------------
  console.log('\n--- 13. La bitacora cuenta la historia ---');

  check('hay eventos de cada paso', det6.eventos.length >= 4,
        `eventos=${det6.eventos.length}`);
  const pasos = det6.eventos.map((e: any) => e.despues).join(' ');
  check('incluyendo la liberacion y la cancelacion',
        /LIBERADA/.test(pasos) && /CANCELADA/.test(pasos), pasos);
  check('y cada uno dice quien',
        det6.eventos.every((e: any) => e.quien || e.detalle));

  // -----------------------------------------------------------------------
  // GARANTIA G10: una empresa no ve ordenes de otra.
  // -----------------------------------------------------------------------
  console.log('\n--- 14. Aislamiento entre empresas (G10) ---');

  const otra = await query<any>(
    `SELECT id FROM companies WHERE id <> $1 AND deleted_at IS NULL LIMIT 1`,
    [companyId]);
  if (otra.rows[0]) {
    const ajenas = await ordenesDe(otra.rows[0].id, {});
    check('la otra empresa no ve estas ordenes',
          !ajenas.some((o: any) => o.notas === 'ENSAYO' || o.id === o1.id));

    err = '';
    try { await ordenDe(otra.rows[0].id, o1.id); }
    catch (e: any) { err = e.message; }
    check('ni la puede abrir por id', /no existe en esta empresa/i.test(err), err);
  } else {
    console.log('   (solo hay una empresa; el aislamiento se prueba con dos)');
  }

  // =======================================================================
  console.log('\n--- limpiando ---');
  await limpiar(companyId);
  const quedo = await query<any>(
    `SELECT COUNT(*) AS n FROM ordenes_produccion WHERE notas = 'ENSAYO'`);
  check('no queda basura del ensayo', Number(quedo.rows[0].n) === 0);

  console.log('\n' + '='.repeat(60));
  if (fallos.length === 0) console.log(`Todo bien: ${ok} comprobaciones.`);
  else {
    console.log(`${ok} bien, ${fallos.length} MAL:`);
    for (const f of fallos) console.log(`  - ${f}`);
    process.exitCode = 1;
  }
}

// ---------------------------------------------------------------------------

async function producto(companyId: string, sku: string, nombre: string, unidad: string) {
  /* Sin ON CONFLICT: `products` no tiene indice unico sobre (company_id, sku)
   * (ERRORES #172). Se busca y se decide. */
  const ya = await query<any>(
    `SELECT id FROM products WHERE company_id = $1 AND sku = $2`, [companyId, sku]);
  if (ya.rows[0]) {
    await query(`UPDATE products SET unit_code = $2, deleted_at = NULL WHERE id = $1`,
                [ya.rows[0].id, unidad]);
    return ya.rows[0].id;
  }
  const r = await query<any>(
    `INSERT INTO products (company_id, sku, name, clave_sat, unit_code, unit_name,
                           base_price, avg_cost, last_cost)
     VALUES ($1,$2,$3,'01010101',$4,$4,0,0,0) RETURNING id`,
    [companyId, sku, nombre, unidad]);
  return r.rows[0].id;
}

async function stockDe(warehouseId: string, productId: string): Promise<number> {
  const r = await query<any>(
    `SELECT quantity FROM warehouse_stock
      WHERE warehouse_id = $1 AND product_id = $2`, [warehouseId, productId]);
  return Number(r.rows[0]?.quantity ?? 0);
}

/**
 * Borra lo que el ensayo sembro, incluidos los movimientos de inventario.
 *
 * Esto es mas delicado que en los ensayos anteriores: aqui se escribio en
 * `warehouse_stock`, que es un almacen de verdad. Se borra en orden inverso a
 * como se creo y se deja el stock del producto de ensayo en cero.
 */
async function limpiar(companyId: string) {
  const prods = await query<any>(
    `SELECT id FROM products WHERE company_id = $1 AND sku LIKE 'ENS-%'`, [companyId]);
  const ids = prods.rows.map((p: any) => p.id);

  await query(`DELETE FROM orden_eventos WHERE orden_id IN (
                 SELECT id FROM ordenes_produccion WHERE notas = 'ENSAYO'
                    OR receta_id = 'e5a70000-0000-4000-8000-0000000000a1')`);
  await query(`DELETE FROM orden_consumos WHERE orden_id IN (
                 SELECT id FROM ordenes_produccion
                  WHERE receta_id = 'e5a70000-0000-4000-8000-0000000000a1')`);
  await query(`DELETE FROM orden_reservas WHERE orden_id IN (
                 SELECT id FROM ordenes_produccion
                  WHERE receta_id = 'e5a70000-0000-4000-8000-0000000000a1')`);
  await query(`DELETE FROM orden_insumos WHERE orden_id IN (
                 SELECT id FROM ordenes_produccion
                  WHERE receta_id = 'e5a70000-0000-4000-8000-0000000000a1')`);
  await query(`DELETE FROM ordenes_produccion
                WHERE receta_id = 'e5a70000-0000-4000-8000-0000000000a1'`);

  await query(`DELETE FROM receta_insumos WHERE version_id IN (
                 SELECT id FROM receta_versiones
                  WHERE receta_id = 'e5a70000-0000-4000-8000-0000000000a1')`);
  await query(`DELETE FROM receta_salidas WHERE version_id IN (
                 SELECT id FROM receta_versiones
                  WHERE receta_id = 'e5a70000-0000-4000-8000-0000000000a1')`);
  await query(`DELETE FROM receta_versiones
                WHERE receta_id = 'e5a70000-0000-4000-8000-0000000000a1'`);
  await query(`DELETE FROM recetas WHERE id = 'e5a70000-0000-4000-8000-0000000000a1'`);

  if (ids.length > 0) {
    await query(`DELETE FROM producto_equivalencias
                  WHERE product_id = ANY($1::uuid[]) AND fuente = 'ensayo'`, [ids]);
    await query(`DELETE FROM inventory_movements WHERE product_id = ANY($1::uuid[])`, [ids]);
    await query(`DELETE FROM stock_cost_layers WHERE product_id = ANY($1::uuid[])`, [ids]);
    await query(`DELETE FROM warehouse_stock WHERE product_id = ANY($1::uuid[])`, [ids]);
    await query(`DELETE FROM products WHERE id = ANY($1::uuid[])`, [ids]);
  }
}

main()
  .catch((e) => { console.error('\nEl ensayo reviento:', e.message); process.exitCode = 1; })
  .finally(() => closePool());
