/**
 * Ensayo de ordenes de produccion contra Postgres de verdad.
 *
 * ESTA ES LA FASE QUE MUEVE EXISTENCIAS, asi que este ensayo importa mas que
 * los anteriores: jest mockea la base y no ve lo que `applyMovement` le hace al
 * almacen, ni lo que pasa cuando dos personas le dan al boton a la vez.
 *
 * Lo que se comprueba, y contra que garantia del plan:
 *
 *   G1   sin la equivalencia no se libera; el factor y la merma quedan escritos
 *   G6   reintentar no duplica, ni siquiera con dos peticiones simultaneas; y la
 *        misma clave con otros datos NO se da por buena
 *   G7   dos ordenes no apartan ni sacan el mismo kilo, tampoco a la vez
 *   G9   la orden y el kardex dicen el mismo importe, movimiento por movimiento
 *   G10  una empresa no ve ordenes ni almacenes de otra
 *
 * SIMULTANEO SE PRUEBA SIMULTANEO, y cuesta mas de lo que parece. La primera
 * version hacia una liberacion despues de la otra; la segunda usaba Promise.all y
 * tampoco chocaban nunca. Ninguna de las dos fallaba sin candado (ver `chocando`).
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
/* La base en UTC, como en Render. En local corre en hora de Mexico y ahi nada se
 * adelanta: asi salio con la hora de Londres sin que nadie lo viera (ERRORES #183). */
process.env.PGOPTIONS = '-c TimeZone=UTC';

import { query, transaction, transactionQuery, closePool } from '../../src/config/database';
import { applyMovement } from '../../src/modules/inventory/inventory.service';
import {
  crearOrden, editarOrden, autorizarOrden, liberarOrden, revisarLiberacion,
  consumir, devolver, cancelarOrden, soltarReserva, ordenDe, ordenesDe, disponibleDe,
} from '../../src/modules/produccion/ordenes.service';
import { fechaHoraMx, HOY_MX } from '../../src/utils/fecha-mx';

let ok = 0;
const fallos: string[] = [];

function check(nombre: string, cond: boolean, detalle: any = '') {
  if (cond) { ok++; console.log(`   OK  ${nombre}`); }
  else {
    fallos.push(`${nombre}${detalle !== '' ? ` — ${detalle}` : ''}`);
    console.log(`  MAL  ${nombre}  ${detalle}`);
  }
}

const igual = (a: any, b: number) => Math.abs(Number(a) - b) < 0.0000005;

/** El mensaje con que revienta, o '' si no revento. */
async function queDice(fn: () => Promise<any>): Promise<string> {
  try { await fn(); return ''; } catch (e: any) { return e.message || String(e); }
}

/**
 * Corre varias acciones A LA VEZ, de verdad.
 *
 * `Promise.all` no basta: la que estrena conexion tarda unos 40 ms en abrirla y
 * para entonces la otra ya termino. Este ensayo estuvo en verde hasta quitandole
 * el candado al stock (ERRORES #181). Aqui se retienen sus ordenes, se espera a
 * VERLAS formadas y se les suelta juntas. `formadas` se comprueba: si un dia
 * dejan de pasar por ahi, esto tiene que decirlo y no volver a salir en verde.
 */
async function chocando(
  ordenes: string[], acciones: Array<() => Promise<any>>,
): Promise<{ dicen: string[]; formadas: number }> {
  let corriendo: Promise<string[]> = Promise.resolve([]);
  let formadas = 0;
  await transaction(async (c) => {
    const yo = await transactionQuery<any>(c, `SELECT pg_backend_pid() AS pid`);
    await transactionQuery(c,
      `SELECT id FROM ordenes_produccion WHERE id = ANY($1::uuid[]) FOR UPDATE`, [ordenes]);
    corriendo = Promise.all(acciones.map((a) => queDice(a)));
    for (let n = 0; n < 300 && formadas < acciones.length; n++) {
      await new Promise((r) => setTimeout(r, 10));
      formadas = Number((await query<any>(
        `SELECT COUNT(*) AS n FROM pg_stat_activity
          WHERE $1::int = ANY(pg_blocking_pids(pid))`, [yo.rows[0].pid])).rows[0].n);
    }
  });
  return { dicen: await corriendo, formadas };
}

// Identificadores fijos: asi `limpiar` encuentra lo que dejo un ensayo que se corto.
const RECETA_TORNILLO = 'e5a70000-0000-4000-8000-0000000000a1';
const V_TORNILLO      = 'e5a70000-0000-4000-8000-0000000000b1';
const V_BORRADOR      = 'e5a70000-0000-4000-8000-0000000000b2';
const RECETA_SIMPLE   = 'e5a70000-0000-4000-8000-0000000000a2';
const V_SIMPLE        = 'e5a70000-0000-4000-8000-0000000000b3';
const CENTRO          = 'e5a70000-0000-4000-8000-0000000000c1';
const CENTRO_AJENO    = 'e5a70000-0000-4000-8000-0000000000c2';
const ALMACEN_AJENO   = 'e5a70000-0000-4000-8000-0000000000d1';
const RECETAS = [RECETA_TORNILLO, RECETA_SIMPLE];

async function main() {
  console.log('\n=== ENSAYO: ordenes de produccion ===\n');

  const emp = await query<any>(
    `SELECT id, inventory_costing_method AS metodo FROM companies
      WHERE deleted_at IS NULL ORDER BY created_at LIMIT 1`);
  if (!emp.rows[0]) { console.log('(no hay empresas)'); return; }
  const companyId = emp.rows[0].id;
  const metodoOriginal = emp.rows[0].metodo;

  const userId = (await query<any>(`SELECT id FROM users LIMIT 1`)).rows[0]?.id;

  const alm = await query<any>(
    `SELECT id, name FROM warehouses
      WHERE company_id = $1 AND deleted_at IS NULL AND is_active LIMIT 1`, [companyId]);
  if (!alm.rows[0]) { console.log('(no hay almacenes activos)'); return; }
  const almacenId = alm.rows[0].id;

  console.log(`Almacen ${alm.rows[0].name}, costeo ${metodoOriginal}\n`);

  const politica = (m: string) => query(
    `UPDATE companies SET inventory_costing_method = $2 WHERE id = $1`, [companyId, m]);

  try {
    await limpiar(companyId);
    await politica('PROMEDIO');
    await ensayar(companyId, userId, almacenId, politica);
  } finally {
    /* Pase lo que pase: la politica de costos de la empresa vuelve a ser la que
     * era y el almacen queda sin lo sembrado. */
    await politica(metodoOriginal);
    await limpiar(companyId);
  }

  const quedo = await query<any>(
    `SELECT (SELECT COUNT(*) FROM ordenes_produccion WHERE receta_id = ANY($1::uuid[]))
          + (SELECT COUNT(*) FROM products WHERE sku LIKE 'ENS-%')
          + (SELECT COUNT(*) FROM warehouses WHERE code = 'ENS-ALM')
          + (SELECT COUNT(*) FROM centros_costo WHERE codigo LIKE 'ENS-%') AS n`, [RECETAS]);
  check('no queda basura del ensayo', Number(quedo.rows[0].n) === 0, quedo.rows[0].n);

  console.log('\n' + '='.repeat(60));
  if (fallos.length === 0) console.log(`Todo bien: ${ok} comprobaciones.`);
  else {
    console.log(`${ok} bien, ${fallos.length} MAL:`);
    for (const f of fallos) console.log(`  - ${f}`);
    process.exitCode = 1;
  }
}

async function ensayar(
  companyId: string, userId: string, almacenId: string,
  politica: (m: string) => Promise<any>,
) {
  const QUIEN = 'ensayo@ensayo';
  const saca = (o: string, lineas: any[], clave: string) =>
    consumir(companyId, userId, QUIEN, o, lineas, clave);
  const regresa = (o: string, lineas: any[], clave: string) =>
    devolver(companyId, userId, QUIEN, o, lineas, clave);
  const stock = (p: string) => stockDe(almacenId, p);
  const libre = async (p: string) =>
    Number((await disponibleDe(companyId, almacenId, p)).disponible);

  /** Alta + autorizacion. Liberar va aparte porque es lo que se ensaya. */
  const lista = async (versionId: string, cantidad: string | number, mas: any = {}) => {
    const o = await crearOrden(companyId, userId, {
      versionId, cantidad: String(cantidad),
      almacenInsumosId: almacenId, almacenTerminadoId: almacenId, ...mas,
    });
    await autorizarOrden(companyId, userId, o.id);
    return o;
  };
  const liberada = async (cantidad: string | number, opciones: any = {}) => {
    const o = await lista(V_SIMPLE, cantidad);
    await liberarOrden(companyId, userId, o.id, opciones);
    return o;
  };
  const insumo = async (ordenId: string, sku: string) =>
    (await ordenDe(companyId, ordenId)).insumos.find((i: any) => i.sku === sku)!;

  // =======================================================================
  console.log('--- 1. El taller ---');
  //
  // TORNILLO: 100 kg de alambre dan 28,571 piezas (caso 1 del plan). La arandela
  // va en piezas en el almacen y en kilos en la receta: es la que prueba G1.
  //
  // SIMPLE: una pieza lleva 1 kg de alambre y 2 arandelas. Aqui las cuentas
  // salen redondas, y un error de reservas se ve a simple vista.
  // -----------------------------------------------------------------------
  const alambre   = await producto(companyId, 'ENS-ALAMBRE', 'Alambre ENSAYO', 'KGM');
  const tornillo  = await producto(companyId, 'ENS-TORNILLO', 'Tornillo ENSAYO', 'H87');
  const arandela  = await producto(companyId, 'ENS-ARANDELA', 'Arandela ENSAYO', 'H87');
  const colorante = await producto(companyId, 'ENS-COLORANTE', 'Colorante ENSAYO', 'KGM');
  const aceite    = await producto(companyId, 'ENS-ACEITE', 'Aceite ENSAYO', 'LTR');

  const siembra = async (p: string, cantidad: number, costo: number) => {
    await query(`DELETE FROM stock_cost_layers WHERE product_id = $1`, [p]);
    await query(
      `INSERT INTO warehouse_stock (warehouse_id, product_id, quantity, avg_cost)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (warehouse_id, product_id) DO UPDATE SET quantity = $3, avg_cost = $4`,
      [almacenId, p, cantidad, costo]);
    await query(`UPDATE products SET avg_cost = $2, last_cost = $2, stock_quantity = $3
                  WHERE id = $1`, [p, costo, cantidad]);
  };
  await siembra(alambre, 500, 38);
  await siembra(arandela, 80000, 0.12);
  await siembra(colorante, 10, 90);

  const receta = async (id: string, nombre: string, base: number, versionId: string,
                        insumos: Array<[string, number, string, number, boolean]>) => {
    await query(
      `INSERT INTO recetas (id, company_id, product_id, nombre, cantidad_base, unidad_base)
       VALUES ($1,$2,$3,$4,$5,'H87')`, [id, companyId, tornillo, nombre, base]);
    await query(
      `INSERT INTO receta_versiones
         (id, company_id, receta_id, version, estado, vigente_desde, autorizada_at, autorizada_por)
       VALUES ($1,$2,$3,1,'AUTORIZADA',CURRENT_DATE,NOW(),$4)`,
      [versionId, companyId, id, userId]);
    for (const [n, [p, cantidad, unidad, merma, opcional]] of insumos.entries()) {
      await query(
        `INSERT INTO receta_insumos
           (company_id, version_id, product_id, cantidad, unidad, merma_pct, es_opcional, orden)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [companyId, versionId, p, cantidad, unidad, merma, opcional, n]);
    }
    await query(
      `INSERT INTO receta_salidas (company_id, version_id, product_id, tipo, cantidad, unidad)
       VALUES ($1,$2,$3,'PRINCIPAL',$4,'H87')`, [companyId, versionId, tornillo, base]);
  };
  await receta(RECETA_TORNILLO, 'ENS Tornillo desde alambre', 28571, V_TORNILLO, [
    [alambre, 100, 'KGM', 0, false],
    [arandela, 2, 'KGM', 5, false],          // 5% de merma, y pedida en KILOS
    [colorante, 0.5, 'KGM', 0, true],        // opcional
    [aceite, 1, 'KGM', 0, true],             // opcional y sin equivalencia a litros
  ]);
  await receta(RECETA_SIMPLE, 'ENS Simple', 1, V_SIMPLE, [
    [alambre, 1, 'KGM', 0, false],
    [arandela, 2, 'H87', 0, false],
  ]);

  check('500 kg en el almacen y 500 disponibles', igual(await libre(alambre), 500));

  // =======================================================================
  console.log('\n--- 2. El alta ---');

  const o1 = await crearOrden(companyId, userId, {
    versionId: V_TORNILLO, cantidad: '14285', unidad: 'H87',
    almacenInsumosId: almacenId, almacenTerminadoId: almacenId,
  });
  check('la orden nace con folio de la serie', /^OP-\d{6}$/.test(o1.folio), o1.folio);

  const det1 = await ordenDe(companyId, o1.id);
  check('nace en BORRADOR y sin insumos congelados',
        det1.estado === 'BORRADOR' && det1.insumos.length === 0, det1.estado);

  await query(
    `INSERT INTO receta_versiones (id, company_id, receta_id, version, estado)
     VALUES ($1,$2,$3,2,'BORRADOR')`, [V_BORRADOR, companyId, RECETA_TORNILLO]);
  const conBorrador = await queDice(() => crearOrden(companyId, userId, {
    versionId: V_BORRADOR, cantidad: '100',
    almacenInsumosId: almacenId, almacenTerminadoId: almacenId }));
  check('no se produce contra una receta en BORRADOR, y dice por que',
        /AUTORIZADA/.test(conBorrador) && /nadie revisó/i.test(conBorrador), conBorrador);

  check('1,250 con coma se rechaza en vez de adivinar',
        /sin comas/i.test(await queDice(() => crearOrden(companyId, userId, {
          versionId: V_SIMPLE, cantidad: '1,250',
          almacenInsumosId: almacenId, almacenTerminadoId: almacenId }))));

  // -----------------------------------------------------------------------
  console.log('\n--- 3. Los folios a mano no descomponen la serie ---');

  const numero = (f: string) => Number(f.slice(3));
  for (const folio of ['OP-ESPECIAL', 'OP-9', 'OP-2027-0001', 'LINEA1-0001']) {
    await crearOrden(companyId, userId, {
      versionId: V_SIMPLE, cantidad: '1', folio,
      almacenInsumosId: almacenId, almacenTerminadoId: almacenId });
  }
  const s1 = await crearOrden(companyId, userId, {
    versionId: V_SIMPLE, cantidad: '1',
    almacenInsumosId: almacenId, almacenTerminadoId: almacenId });
  check('despues de OP-ESPECIAL, OP-9 y OP-2027-0001, la serie sigue en su numero',
        numero(s1.folio) === numero(o1.folio) + 1, `${o1.folio} -> ${s1.folio}`);

  const varias = await Promise.all([1, 2, 3, 4, 5].map(() => crearOrden(companyId, userId, {
    versionId: V_SIMPLE, cantidad: '1',
    almacenInsumosId: almacenId, almacenTerminadoId: almacenId })));
  check('cinco altas A LA VEZ sacan cinco folios distintos y seguidos',
        varias.map((v) => numero(v.folio)).sort((a, b) => a - b)
          .every((n, i) => n === numero(s1.folio) + 1 + i),
        varias.map((v) => v.folio).join(' '));

  // -----------------------------------------------------------------------
  console.log('\n--- 4. Editar toca solo lo que viene ---');

  await query(
    `INSERT INTO centros_costo (id, company_id, codigo, nombre)
     VALUES ($1,$2,'ENS-C1','Linea ENSAYO')`, [CENTRO, companyId]);
  const oe = await crearOrden(companyId, userId, {
    versionId: V_SIMPLE, cantidad: '10', centroCostoId: CENTRO, fechaPlan: '2027-03-01',
    almacenInsumosId: almacenId, almacenTerminadoId: almacenId });

  await editarOrden(companyId, userId, oe.id, { notas: 'ENSAYO nota' });
  const ed1 = await ordenDe(companyId, oe.id);
  check('cambiar las notas no borra el centro de costo', ed1.centroCostoId === CENTRO,
        ed1.centroCostoId);
  check('ni la fecha planeada, que sale en DD/MM/AAAA', ed1.fechaPlan === '01/03/2027',
        ed1.fechaPlan);

  await autorizarOrden(companyId, userId, oe.id);
  await editarOrden(companyId, userId, oe.id, { notas: 'ENSAYO otra nota' });
  check('una AUTORIZADA sigue autorizada si solo cambian las notas',
        (await ordenDe(companyId, oe.id)).estado === 'AUTORIZADA');
  const ed2 = await editarOrden(companyId, userId, oe.id, { cantidad: '100000' });
  const ed3 = await ordenDe(companyId, oe.id);
  check('pero si cambia la CANTIDAD, pierde la autorizacion',
        ed3.estado === 'BORRADOR' && !ed3.autorizadaPor && /volver a autorizarla/.test(ed2.aviso || ''),
        `${ed3.estado} / ${ed2.aviso}`);

  // =======================================================================
  console.log('\n--- 5. Sin equivalencia NO SE LIBERA (G1, criterio #4) ---');

  const sinAutorizar = await queDice(() => liberarOrden(companyId, userId, o1.id));
  check('un BORRADOR no se libera', /AUTORIZADA/.test(sinAutorizar), sinAutorizar);
  await autorizarOrden(companyId, userId, o1.id);

  const rev1 = await revisarLiberacion(companyId, o1.id);
  check('el repaso dice que no, y senala SOLO la arandela',
        !rev1.sePuedeLiberar && rev1.problemas.length === 1
        && rev1.problemas[0].sku === 'ENS-ARANDELA',
        rev1.problemas.map((p) => p.sku).join(','));
  check('dice que capturar', /equivalencia/i.test(rev1.problemas[0]?.comoSeArregla || ''));
  check('el opcional sin equivalencia avisa pero no impide',
        rev1.avisos.some((a: string) => /ENS-ACEITE/.test(a)), rev1.avisos.join(' | '));
  check('liberar revienta', /No se puede liberar/i.test(
    await queDice(() => liberarOrden(companyId, userId, o1.id))));
  check('y no aparto nada', igual(await libre(alambre), 500));

  await query(
    `INSERT INTO producto_equivalencias
       (company_id, product_id, magnitud_de, magnitud_a, factor, descripcion, fuente)
     VALUES ($1,$2,'MASA','PIEZA',0.0008,'ENS 0.8 g por arandela','ensayo')`,
    [companyId, arandela]);

  // -----------------------------------------------------------------------
  console.log('\n--- 6. Que no tenga COSTO no impide: solo se avisa ---');

  /* Los tres casos que SI existen. Antes se ponia avg_cost = NULL, que la base no
   * produce nunca: el ensayo pasaba y en la vida real no se avisaba nada. */
  const avisoDe = async () => {
    const r = await revisarLiberacion(companyId, o1.id);
    return { libera: r.sePuedeLiberar, falta: r.faltantes.some((x) => x.sku === 'ENS-ALAMBRE'),
             que: r.sinCosto.find((x) => x.sku === 'ENS-ALAMBRE')?.que as string | undefined };
  };
  await siembra(alambre, 0, 0);
  const nuevo = await avisoDe();
  check('nunca comprado: se puede liberar, y se avisa que no tiene costo',
        nuevo.libera && nuevo.falta && /no tiene costo/i.test(nuevo.que || ''), JSON.stringify(nuevo));
  await siembra(alambre, 500, 0);
  const regalado = await avisoDe();
  check('con existencia a $0: tampoco impide, y se avisa que entraria gratis',
        regalado.libera && /entraría gratis/.test(regalado.que || ''), JSON.stringify(regalado));
  await siembra(alambre, 0, 38);
  const agotado = await avisoDe();
  check('agotado, pero se sabe en cuanto se compro: falta material, no costo',
        agotado.libera && agotado.falta && agotado.que === undefined, JSON.stringify(agotado));
  await siembra(alambre, 500, 38);

  // =======================================================================
  console.log('\n--- 7. Liberar congela y aparta ---');

  const lib = await liberarOrden(companyId, userId, o1.id);
  const det3 = await ordenDe(companyId, o1.id);
  const cong = (sku: string) => det3.insumos.find((i: any) => i.sku === sku)!;
  check('queda LIBERADA con tres insumos congelados (el imposible no entra)',
        det3.estado === 'LIBERADA' && lib.insumosCongelados === 3 && det3.insumos.length === 3,
        det3.insumos.map((i: any) => i.sku).join(','));

  // Escala 14285/28571. Con 5% de merma: 2 kg x escala / 0.95 / 0.0008 kg por pieza.
  const esperadas = 2 * (14285 / 28571) / 0.95 / 0.0008;
  const ara = cong('ENS-ARANDELA');
  check('la arandela paso de kilos a piezas con su merma',
        ara.unidadAlmacen === 'H87' && Math.abs(Number(ara.cantidadAlmacen) - esperadas) < 0.01,
        `${ara.cantidadAlmacen} esperadas ${esperadas}`);
  check('LA MERMA QUEDA ESCRITA', igual(ara.mermaPct, 5), ara.mermaPct);
  check('Y EL FACTOR TAMBIEN: 1 kg = 1250 piezas', igual(ara.factorUsado, 1250), ara.factorUsado);
  check('con su explicacion', !!ara.factorOrigen, ara.factorOrigen);
  check('los insumos salen en el orden de la receta',
        det3.insumos.map((i: any) => i.sku).join() === 'ENS-ALAMBRE,ENS-ARANDELA,ENS-COLORANTE',
        det3.insumos.map((i: any) => i.sku).join());

  const col = cong('ENS-COLORANTE');
  check('el opcional se congela marcado, y NO se aparta',
        col.esOpcional === true && igual(await libre(colorante), 10));

  const ap = Number(cong('ENS-ALAMBRE').cantidadAlmacen);
  const d1 = await disponibleDe(companyId, almacenId, alambre);
  check('el fisico no baja al apartar, lo disponible si',
        igual(d1.fisico, 500) && igual(d1.disponible, 500 - ap), JSON.stringify(d1));

  // =======================================================================
  console.log('\n--- 8. El consumo mueve el almacen, con varios insumos de una vez ---');

  const libreAntes = await libre(alambre);
  const [al0, ar0] = [await stock(alambre), await stock(arandela)];
  const c1 = await saca(o1.id, [
    { productId: alambre, cantidad: '20' }, { productId: arandela, cantidad: '300' }], 'ENS-1');

  check('una captura de DOS insumos se aplica completa',
        !c1.yaEstaba && c1.movimientos.length === 2);
  check('contestando en el orden en que se capturo',
        c1.movimientos.map((m: any) => m.sku).join() === 'ENS-ALAMBRE,ENS-ARANDELA');
  check('EL STOCK BAJO en los dos',
        igual(await stock(alambre), al0 - 20) && igual(await stock(arandela), ar0 - 300));

  /* La invariante que faltaba: gastar lo que ya tenia apartado no le quita nada
   * a nadie, asi que lo disponible para los demas no puede cambiar. */
  check('SACAR LO PROPIO NO CAMBIA LO DISPONIBLE PARA LOS DEMAS',
        igual(await libre(alambre), libreAntes), `${libreAntes} -> ${await libre(alambre)}`);
  check('porque lo apartado bajo a lo que falta',
        igual((await insumo(o1.id, 'ENS-ALAMBRE')).apartado, ap - 20));

  const m1 = await query<any>(
    `SELECT movement_type, reference_type, reference_id FROM inventory_movements
      WHERE id = $1`, [c1.movimientos[0].movementId]);
  check('sale en el kardex como PRODUCTION_OUT y apunta a la orden',
        m1.rows[0]?.movement_type === 'PRODUCTION_OUT'
        && m1.rows[0]?.reference_type === 'orden_produccion' && m1.rows[0]?.reference_id === o1.id);
  check('a $38, que son $760', igual(c1.movimientos[0].costoUnitario, 38)
        && igual(c1.movimientos[0].costoTotal, 760));
  check('la orden paso sola a EN_PROCESO',
        (await ordenDe(companyId, o1.id)).estado === 'EN_PROCESO');

  await saca(o1.id, [{ productId: colorante, cantidad: '0.25' }], 'ENS-OPC');
  check('un opcional que no se aparto tambien se puede sacar',
        igual(await stock(colorante), 9.75)
        && igual((await insumo(o1.id, 'ENS-COLORANTE')).consumidoNeto, 0.25));

  // =======================================================================
  console.log('\n--- 9. Reintentar no duplica (G6) ---');

  const s9 = await stock(alambre);
  const c2 = await saca(o1.id, [
    { productId: arandela, cantidad: '300.00' }, { productId: alambre, cantidad: 20 }], 'ENS-1');
  check('el mismo envio otra vez contesta que ya estaba, y lo que quedo',
        c2.yaEstaba && c2.movimientos.length === 2 && /ya se había aplicado/i.test(c2.aviso || ''));
  check('y el stock no se movio', igual(await stock(alambre), s9));

  const otrosDatos = await queDice(() =>
    saca(o1.id, [{ productId: alambre, cantidad: '25' }], 'ENS-1'));
  check('LA MISMA CLAVE CON OTRAS CANTIDADES no se da por buena',
        /con otros datos/i.test(otrosDatos), otrosDatos || '(la acepto)');
  const alReves = await queDice(() => regresa(o1.id, [
    { productId: alambre, cantidad: '20' }, { productId: arandela, cantidad: '300' }], 'ENS-1'));
  check('ni una DEVOLUCION con la clave de un consumo',
        /con otros datos/i.test(alReves), alReves || '(la acepto)');
  check('y nada de eso movio el almacen', igual(await stock(alambre), s9));

  const juntas = await Promise.all([1, 2, 3, 4].map(() =>
    saca(o1.id, [{ productId: alambre, cantidad: '5' }], 'ENS-A-LA-VEZ')));
  check('CUATRO ENVIOS SIMULTANEOS con la misma clave: uno mueve, tres contestan "ya estaba"',
        juntas.filter((r) => !r.yaEstaba).length === 1 && igual(await stock(alambre), s9 - 5),
        `aplicados=${juntas.filter((r) => !r.yaEstaba).length} stock=${await stock(alambre)}`);

  await saca(o1.id, [{ productId: alambre, cantidad: '5' }], 'ENS-OTRA');
  check('con otra clave si se aplica: son dos salidas, no un duplicado',
        igual(await stock(alambre), s9 - 10));

  // =======================================================================
  console.log('\n--- 10. Devolver tiene tope y tiene costo ---');

  const enSuPoder = Number((await insumo(o1.id, 'ENS-ALAMBRE')).consumidoNeto);   // 30
  const deMas = await queDice(() =>
    regresa(o1.id, [{ productId: alambre, cantidad: enSuPoder + 1 }], 'ENS-DEMAS'));
  check('NO SE DEVUELVE MAS DE LO QUE SE SACO',
        new RegExp(`solo tiene ${enSuPoder} en su poder`).test(deMas), deMas || '(lo acepto)');
  const nunca = await queDice(() =>
    regresa(o1.id, [{ productId: tornillo, cantidad: 1 }], 'ENS-NUNCA'));
  check('ni un producto que la orden nunca saco', /no tiene nada de ese producto/.test(nunca), nunca);

  /* Entre medio entra una compra mas cara. Lo que la orden devuelve tiene que
   * regresar a los $38 que se le cobraron, no al promedio nuevo ni en blanco. */
  await applyMovement({
    companyId, productId: alambre, movementType: 'PURCHASE_IN', quantity: 100, unitCost: 50,
    warehouseToId: almacenId, reason: 'ENSAYO', userId });
  const promedio = await promedioDe(almacenId, alambre);
  check('(el promedio del almacen ya no es 38)', promedio > 38.5, promedio);

  const libre10 = await libre(alambre);
  const s10 = await stock(alambre);
  const dev = await regresa(o1.id, [{ productId: alambre, cantidad: '10' }], 'ENS-DEV');
  check('devolver sube el stock', igual(await stock(alambre), s10 + 10));
  check('REGRESA A LO QUE SE LE COBRO A LA ORDEN, no a lo que vale hoy',
        igual(dev.movimientos[0].costoUnitario, 38) && igual(dev.movimientos[0].costoTotal, 380),
        JSON.stringify(dev.movimientos[0]));
  const mDev = await query<any>(
    `SELECT movement_type, unit_cost FROM inventory_movements WHERE id = $1`,
    [dev.movimientos[0].movementId]);
  check('y el kardex NO queda en blanco',
        mDev.rows[0].movement_type === 'PRODUCTION_RETURN' && igual(mDev.rows[0].unit_cost ?? -1, 38),
        JSON.stringify(mDev.rows[0]));
  check('la orden vuelve a tener apartado lo que devolvio',
        igual((await insumo(o1.id, 'ENS-ALAMBRE')).apartado, ap - 20)
        && igual(await libre(alambre), libre10));

  // -----------------------------------------------------------------------
  console.log('\n--- 11. La orden y el kardex, al centavo (G9) ---');

  const cuadre = await query<any>(
    `SELECT COUNT(*) AS n,
            COUNT(*) FILTER (WHERE oc.costo_total <> ROUND(im.quantity * im.unit_cost, 2)
                                OR oc.cantidad <> im.quantity
                                OR im.unit_cost IS NULL) AS mal
       FROM orden_consumos oc JOIN inventory_movements im ON im.id = oc.movement_id
      WHERE oc.orden_id = $1`, [o1.id]);
  check('cada movimiento dice lo mismo en los dos lados',
        Number(cuadre.rows[0].n) >= 6 && Number(cuadre.rows[0].mal) === 0,
        JSON.stringify(cuadre.rows[0]));

  // =======================================================================
  console.log('\n--- 12. Cancelar, y devolver despues de cancelar ---');

  const can = await cancelarOrden(companyId, userId, o1.id, 'ENSAYO: cerrando el taller');
  check('suelta las dos reservas que quedaban', can.reservasSoltadas === 2, can.reservasSoltadas);
  check('y manda a capturar la devolucion en la misma orden',
        /aunque esté cancelada/i.test(can.aviso || ''), can.aviso);
  check('una CANCELADA ya no saca material', /no admite consumos/i.test(await queDice(() =>
    saca(o1.id, [{ productId: alambre, cantidad: '1' }], 'ENS-TRAS'))));

  const libre12 = await libre(alambre);
  const dev2 = await regresa(o1.id, [{ productId: alambre, cantidad: '20' }], 'ENS-DEV-CANC');
  check('PERO SI LO REGRESA', igual((await insumo(o1.id, 'ENS-ALAMBRE')).consumidoNeto, 0));
  check('la SEGUNDA devolucion tambien a $38: lo ya regresado no se vuelve a contar',
        igual(dev2.movimientos[0].costoUnitario, 38), dev2.movimientos[0].costoUnitario);
  check('y devolver no le vuelve a apartar nada a una cancelada',
        igual(await libre(alambre), libre12 + 20), `${libre12} -> ${await libre(alambre)}`);
  const reint = await saca(o1.id, [
    { productId: alambre, cantidad: '20' }, { productId: arandela, cantidad: '300' }], 'ENS-1');
  check('y el reintento de un consumo viejo contesta "ya estaba", no "esta cancelada"',
        reint.yaEstaba === true);

  // =======================================================================
  console.log('\n--- 13. Dos ordenes, el mismo kilo (G7) ---');

  await siembra(alambre, 500, 38);

  // A la vez de verdad: 500 kg, dos ordenes de 400. Solo cabe una.
  const [pa, pb] = [await lista(V_SIMPLE, 400), await lista(V_SIMPLE, 400)];
  const { dicen: aLaVez, formadas } = await chocando([pa.id, pb.id],
    [pa, pb].map((o) => () => liberarOrden(companyId, userId, o.id)));
  check('(las dos llegaron a formarse: el choque es de verdad)', formadas === 2, formadas);
  check('DOS LIBERACIONES SIMULTANEAS: una aparta y la otra se frena',
        aLaVez.filter((m) => m === '').length === 1
        && aLaVez.some((m) => /No alcanza el material/.test(m)), JSON.stringify(aLaVez));
  check('y lo apartado son 400, no 800', igual(await libre(alambre), 100), await libre(alambre));

  const [gana, pierde] = aLaVez[0] === '' ? [pa, pb] : [pb, pa];
  const rev = await revisarLiberacion(companyId, pierde.id);
  check('el repaso explica cuanto falta y quien lo tiene apartado',
        rev.sePuedeLiberar && rev.faltantes.length === 1
        && /Faltan 300/.test(rev.faltantes[0].aviso) && /400 apartado/.test(rev.faltantes[0].aviso),
        rev.faltantes[0]?.aviso);

  await liberarOrden(companyId, userId, pierde.id, { aunqueFalteMaterial: true });
  check('se puede liberar a proposito, y lo disponible queda en negativo a la vista',
        igual(await libre(alambre), -300), await libre(alambre));

  // Apartar en falso no da derecho a lo que otro aparto antes.
  const robo = await queDice(() =>
    saca(pierde.id, [{ productId: alambre, cantidad: '150' }], 'ENS-ROBO'));
  check('LA QUE LIBERO EN FALSO NO SE LLEVA LO DE LA OTRA',
        /solo puede sacar 100\./.test(robo) && robo.includes(gana.folio), robo || '(se lo llevo)');
  await saca(pierde.id, [{ productId: alambre, cantidad: '100' }], 'ENS-LO-LIBRE');
  await saca(gana.id, [{ productId: alambre, cantidad: '400' }], 'ENS-LO-SUYO');
  check('la que aparto primero saca sus 400 completos', igual(await stock(alambre), 0));

  const sinNada = await queDice(() =>
    saca(gana.id, [{ productId: alambre, cantidad: '1' }], 'ENS-SIN-NADA'));
  check('y sin existencia nadie saca mas', /solo puede sacar 0\./.test(sinNada), sinNada);
  await cancelarOrden(companyId, userId, pierde.id, 'ENSAYO');

  const canGana = await cancelarOrden(companyId, userId, gana.id, 'ENSAYO');
  const resGana = await query<any>(
    `SELECT p.sku, res.estado FROM orden_reservas res JOIN products p ON p.id = res.product_id
      WHERE res.orden_id = $1 ORDER BY p.sku`, [gana.id]);
  check('al cancelar se suelta lo que faltaba por sacar; lo ya gastado sigue como gastado',
        canGana.reservasSoltadas === 1 && resGana.rows.map((r: any) => r.estado).join()
          === 'CONSUMIDA,SOLTADA', JSON.stringify(resGana.rows));

  /* 500 kg: 100 de la primera, 100 de la segunda, 200 de una tercera que no esta
   * mirando, y 100 de nadie. Las dos primeras quieren esos 100 a la vez. */
  await siembra(alambre, 500, 38);
  const [ga, gb, gc] = [await liberada(100), await liberada(100), await liberada(200)];
  const golpe = await chocando([ga.id, gb.id], [ga, gb].map((o, n) => () =>
    saca(o.id, [{ productId: alambre, cantidad: '200' }], `ENS-GOLPE-${n}`)));
  check('DOS SALIDAS A LA VEZ por el mismo sobrante: una se lo lleva y la otra se frena',
        golpe.formadas === 2 && golpe.dicen.filter((m) => m === '').length === 1
        && golpe.dicen.some((m) => /solo puede sacar 100\./.test(m)), JSON.stringify(golpe));
  check('y la tercera conserva entero lo que aparto', igual(await stock(alambre), 300),
        await stock(alambre));
  for (const o of [ga, gb, gc]) await cancelarOrden(companyId, userId, o.id, 'ENSAYO');

  // -----------------------------------------------------------------------
  console.log('\n--- 14. Pasarse de lo planeado, solo con lo que no es de nadie ---');

  await siembra(alambre, 500, 38);
  const x1 = await liberada(100);
  const x2 = await liberada(300);
  await saca(x1.id, [{ productId: alambre, cantidad: '200' }], 'ENS-EXC');
  check('se saca el doble de lo planeado si sobraba', igual(await stock(alambre), 300));
  check('y queda marcado', (await insumo(x1.id, 'ENS-ALAMBRE')).excedido === true);
  const tocaDeOtra = await queDice(() =>
    saca(x1.id, [{ productId: alambre, cantidad: '1' }], 'ENS-EXC-2'));
  check('pero ni un kilo de lo que aparto la otra',
        tocaDeOtra.includes(x2.folio), tocaDeOtra || '(se lo llevo)');

  // -----------------------------------------------------------------------
  console.log('\n--- 15. Soltar a mano lo apartado ---');

  const res2 = (await ordenDe(companyId, x2.id)).reservas.find((r: any) => r.sku === 'ENS-ALAMBRE')!;
  await soltarReserva(companyId, userId, res2.id);
  check('libera el material para los demas', igual(await libre(alambre), 300));
  await saca(x2.id, [{ productId: alambre, cantidad: '50' }], 'ENS-SOLTADA');
  check('la orden aun puede sacar de lo que quede libre', igual(await stock(alambre), 250));
  check('sin que eso le vuelva a apartar nada', igual(await libre(alambre), 250));
  check('y la historia dice que y cuanto', (await ordenDe(companyId, x2.id)).eventos
    .some((e: any) => /300 KGM de ENS-ALAMBRE/.test(e.detalle || '')));
  check('soltarla dos veces se rechaza', /ya no estaba activa/.test(
    await queDice(() => soltarReserva(companyId, userId, res2.id))));

  // -----------------------------------------------------------------------
  console.log('\n--- 16. Muchos a la vez, sin quedarse trabados ---');

  await siembra(alambre, 5000, 38);
  const [y1, y2] = [await liberada(500), await liberada(500)];
  const res = (await ordenDe(companyId, y1.id)).reservas.find((r: any) => r.sku === 'ENS-ARANDELA')!;
  const tanda: Array<Promise<string>> = [];
  for (let n = 0; n < 12; n++) {
    // Los mismos dos insumos, capturados al reves en cada orden.
    tanda.push(queDice(() => saca(y1.id, [
      { productId: alambre, cantidad: '1' }, { productId: arandela, cantidad: '1' }], `ENS-Y1-${n}`)));
    tanda.push(queDice(() => saca(y2.id, [
      { productId: arandela, cantidad: '1' }, { productId: alambre, cantidad: '1' }], `ENS-Y2-${n}`)));
  }
  tanda.push(queDice(() => soltarReserva(companyId, userId, res.id)));
  const malos = (await Promise.all(tanda)).filter((m) => m !== '');
  check('24 capturas simultaneas cruzadas y una reserva soltada: ninguna falla',
        malos.length === 0, malos.slice(0, 2).join(' | '));
  check('y el almacen bajo exactamente 24', igual(await stock(alambre), 4976), await stock(alambre));

  // =======================================================================
  console.log('\n--- 17. La devolucion en las otras politicas de costo ---');

  await cancelarOrden(companyId, userId, y1.id, 'ENSAYO');
  await cancelarOrden(companyId, userId, y2.id, 'ENSAYO');

  // CAPAS: 100 a $30 y 100 a $40. Sacar 150 consume 100 a 30 y 50 a 40.
  await politica('CAPAS');
  await siembra(alambre, 0, 0);
  for (const costo of [30, 40]) {
    await applyMovement({
      companyId, productId: alambre, movementType: 'PURCHASE_IN', quantity: 100, unitCost: costo,
      warehouseToId: almacenId, reason: 'ENSAYO', userId });
  }
  const k = await liberada(150);
  const ck = await saca(k.id, [{ productId: alambre, cantidad: '150' }], 'ENS-CAPAS');
  check('CAPAS: la salida cuesta lo de las capas gastadas (5000)',
        igual(ck.movimientos[0].costoTotal, 5000), ck.movimientos[0].costoTotal);
  const dk = await regresa(k.id, [{ productId: alambre, cantidad: '30' }], 'ENS-CAPAS-DEV');
  check('CAPAS: la devolucion regresa a lo que cargaba la orden (33.333333)',
        igual(dk.movimientos[0].costoUnitario, 33.333333) && igual(dk.movimientos[0].costoTotal, 1000),
        JSON.stringify(dk.movimientos[0]));

  // ULTIMO: una entrada revalua TODO. Una devolucion no puede hacer eso.
  await politica('ULTIMO');
  await siembra(alambre, 1000, 38);
  const u = await liberada(100);
  await saca(u.id, [{ productId: alambre, cantidad: '100' }], 'ENS-ULT');
  await applyMovement({
    companyId, productId: alambre, movementType: 'PURCHASE_IN', quantity: 1, unitCost: 45,
    warehouseToId: almacenId, reason: 'ENSAYO', userId });
  await regresa(u.id, [{ productId: alambre, cantidad: '10' }], 'ENS-ULT-DEV');
  check('ULTIMO: devolver 10 kg NO le cambia el precio a los otros 901',
        igual(await promedioDe(almacenId, alambre), 45), await promedioDe(almacenId, alambre));
  await politica('PROMEDIO');

  // =======================================================================
  console.log('\n--- 18. La bitacora cuenta la historia ---');

  const fin = await ordenDe(companyId, o1.id);
  const pasos = [...fin.eventos].reverse().map((e: any) => e.despues).join(' ');
  check('los cinco pasos, en orden',
        pasos === 'BORRADOR AUTORIZADA LIBERADA EN_PROCESO CANCELADA', pasos);

  const zona = (await query<any>(`SHOW TimeZone`)).rows[0].TimeZone;
  const haceNada = [0, 1, 2].map((m) => fechaHoraMx(new Date(Date.now() - m * 60_000)));
  const horas = [fin.eventos[0].cuando, fin.consumos[fin.consumos.length - 1].cuando];
  check('y la base esta en UTC, pero las horas salen en la de Mexico',
        zona === 'UTC' && horas.every((h) => haceNada.includes(h)),
        `${zona}: ${horas.join(' y ')}, son las ${haceNada[0]}`);

  /* Con un instante FIJO: si se mirara el reloj, esto solo morderia de noche. */
  const noche = HOY_MX.replace('NOW()', "TIMESTAMPTZ '2020-03-02 03:30:00+00'");
  const dia = (await query<any>(`SELECT TO_CHAR(${noche}, 'DD/MM/YYYY') AS d`)).rows[0].d;
  check('a las 21:30 de aqui «hoy» sigue siendo hoy, aunque la base ya vaya en manana',
        dia === '01/03/2020', dia);

  // =======================================================================
  console.log('\n--- 19. Aislamiento entre empresas (G10) ---');

  const ajena = (await query<any>(
    `SELECT id FROM companies WHERE id <> $1 AND deleted_at IS NULL LIMIT 1`,
    [companyId])).rows[0]?.id;
  if (!ajena) { check('hay otra empresa con que probar el aislamiento', false); return; }

  check('la otra empresa no ve estas ordenes',
        !(await ordenesDe(ajena, {})).some((o: any) => o.id === o1.id));
  const no = /no existe en esta empresa/i;
  check('ni la abre', no.test(await queDice(() => ordenDe(ajena, o1.id))));
  check('ni le saca material', no.test(await queDice(() =>
    consumir(ajena, userId, QUIEN, y1.id, [{ productId: alambre, cantidad: 1 }], 'ENS-AJENA'))));
  check('ni la edita', no.test(await queDice(() =>
    editarOrden(ajena, userId, o1.id, { notas: 'x' }))));
  check('ni la cancela', no.test(await queDice(() =>
    cancelarOrden(ajena, userId, x1.id, 'x'))));
  check('ni suelta sus reservas', /no es de esta empresa/.test(await queDice(() =>
    soltarReserva(ajena, userId, res.id))));

  /* Un centro y un almacen que SI existen, pero en la otra empresa. Si no
   * existieran, la prueba pasaria aunque nadie mirara de quien son. */
  await query(
    `INSERT INTO centros_costo (id, company_id, codigo, nombre)
     VALUES ($1,$2,'ENS-CX','Linea ajena')`, [CENTRO_AJENO, ajena]);
  const centroAjeno = /centro de costo no existe en esta empresa/i;
  check('no se cuelga una orden de un centro de costo ajeno',
        centroAjeno.test(await queDice(() => crearOrden(companyId, userId, {
          versionId: V_SIMPLE, cantidad: 1, centroCostoId: CENTRO_AJENO,
          almacenInsumosId: almacenId, almacenTerminadoId: almacenId }))));
  check('ni al editarla', centroAjeno.test(await queDice(() =>
    editarOrden(companyId, userId, oe.id, { centroCostoId: CENTRO_AJENO }))));

  await query(
    `INSERT INTO warehouses (id, company_id, code, name, is_active)
     VALUES ($1,$2,'ENS-ALM','Almacen ajeno',TRUE)`, [ALMACEN_AJENO, ajena]);
  await query(
    `INSERT INTO warehouse_stock (warehouse_id, product_id, quantity, avg_cost)
     VALUES ($1,$2,777,1)`, [ALMACEN_AJENO, alambre]);
  const enAjeno = await disponibleDe(companyId, ALMACEN_AJENO, alambre);
  check('NI SE PUEDE PREGUNTAR CUANTO HAY EN UN ALMACEN AJENO',
        igual(enAjeno.fisico, 0), enAjeno.fisico);
}

// ---------------------------------------------------------------------------

async function producto(companyId: string, sku: string, nombre: string, unidad: string) {
  /* Sin ON CONFLICT: `products` no tiene indice unico sobre (company_id, sku)
   * (ERRORES #172). `limpiar` ya borro lo que hubiera. */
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

async function promedioDe(warehouseId: string, productId: string): Promise<number> {
  const r = await query<any>(
    `SELECT avg_cost FROM warehouse_stock
      WHERE warehouse_id = $1 AND product_id = $2`, [warehouseId, productId]);
  return Number(r.rows[0]?.avg_cost ?? 0);
}

/**
 * Borra lo que el ensayo sembro, incluidos los movimientos de inventario.
 *
 * Esto es mas delicado que en los ensayos anteriores: aqui se escribio en
 * `warehouse_stock`, que es un almacen de verdad. Se borra en orden inverso a
 * como se creo. Busca por receta y por SKU, no por una nota: una orden sin la
 * nota tambien es basura.
 */
async function limpiar(companyId: string) {
  const ids = (await query<any>(
    `SELECT id FROM products WHERE company_id = $1 AND sku LIKE 'ENS-%'`,
    [companyId])).rows.map((p: any) => p.id);

  for (const t of ['orden_eventos', 'orden_consumos', 'orden_reservas', 'orden_insumos']) {
    await query(`DELETE FROM ${t} WHERE orden_id IN (
                   SELECT id FROM ordenes_produccion WHERE receta_id = ANY($1::uuid[]))`, [RECETAS]);
  }
  await query(`DELETE FROM ordenes_produccion WHERE receta_id = ANY($1::uuid[])`, [RECETAS]);
  await query(`DELETE FROM centros_costo WHERE id = ANY($1::uuid[])`, [[CENTRO, CENTRO_AJENO]]);

  for (const t of ['receta_insumos', 'receta_salidas']) {
    await query(`DELETE FROM ${t} WHERE version_id IN (
                   SELECT id FROM receta_versiones WHERE receta_id = ANY($1::uuid[]))`, [RECETAS]);
  }
  await query(`DELETE FROM receta_versiones WHERE receta_id = ANY($1::uuid[])`, [RECETAS]);
  await query(`DELETE FROM recetas WHERE id = ANY($1::uuid[])`, [RECETAS]);

  if (ids.length > 0) {
    for (const t of ['producto_equivalencias', 'inventory_movements', 'stock_cost_layers',
                     'warehouse_stock']) {
      await query(`DELETE FROM ${t} WHERE product_id = ANY($1::uuid[])`, [ids]);
    }
    await query(`DELETE FROM products WHERE id = ANY($1::uuid[])`, [ids]);
  }
  await query(`DELETE FROM warehouses WHERE id = $1`, [ALMACEN_AJENO]);
}

main()
  .catch((e) => { console.error('\nEl ensayo reviento:', e.message); process.exitCode = 1; })
  .finally(() => closePool());
