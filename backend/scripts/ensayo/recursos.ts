/**
 * Ensayo de centros, recursos, tarifas y energia contra Postgres de verdad.
 *
 *  Monta el taller del plan -una extrusora de 30 HP con gas y luz- y comprueba
 *  que las cuatro cuentas que importan salen bien contra la base:
 *
 *    · el litro de gas vale lo que vale en kWh
 *    · la demanda NO se va por consumo
 *    · la factura del 15 al 15 se parte por dias
 *    · la diferencia contra el recibo no se reparte sola
 *
 *  Correr:  npx ts-node scripts/ensayo/recursos.ts
 */

import * as path from 'path';
import * as dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

import { query, closePool } from '../../src/config/database';
import {
  guardarCentro, centrosDe, borrarCentro,
  guardarRecurso, recursosDe, depreciacionSugerida,
  guardarTarifa, tarifasDe, absorcionDe,
  guardarFuente, fuentesDe, guardarTarifaEnergia, compararFuentesDe,
  guardarConsumo, consumosDe, conciliacionDe, decidirConciliacion,
  guardarConsumoEnergia, consumoEnergiaDe,
  REFERENCIAS_FUENTE,
} from '../../src/modules/produccion/recursos.service';

let ok = 0;
const fallos: string[] = [];

function check(nombre: string, cond: boolean, detalle = '') {
  if (cond) { ok++; console.log(`   OK  ${nombre}`); }
  else { fallos.push(`${nombre}${detalle ? ` — ${detalle}` : ''}`); console.log(`  MAL  ${nombre}  ${detalle}`); }
}

async function main() {
  console.log('\n=== ENSAYO: centros, recursos, tarifas y energia ===\n');

  const emp = await query<any>(
    `SELECT id, business_name FROM companies WHERE deleted_at IS NULL
      ORDER BY created_at LIMIT 1`);
  if (!emp.rows[0]) { console.log('(no hay empresas)'); return; }
  const companyId = emp.rows[0].id;
  const userId = (await query<any>(
    `SELECT id FROM users WHERE company_id = $1 LIMIT 1`, [companyId])).rows[0]?.id;
  console.log(`Empresa: ${emp.rows[0].business_name}\n`);

  // Limpieza de lo que un ensayo anterior dejara.
  const limpiar = async () => {
    await query(
      `DELETE FROM energia_conciliacion WHERE company_id = $1 AND fuente_id IN
         (SELECT id FROM fuentes_energia WHERE company_id = $1 AND codigo LIKE 'ENS-%')`,
      [companyId]);
    await query(
      `DELETE FROM energia_consumos WHERE company_id = $1 AND fuente_id IN
         (SELECT id FROM fuentes_energia WHERE company_id = $1 AND codigo LIKE 'ENS-%')`,
      [companyId]);
    await query(`DELETE FROM fuentes_energia WHERE company_id = $1 AND codigo LIKE 'ENS-%'`,
                [companyId]);
    /* La orden de marzo que pide horas de la extrusora (ver la seccion 7). */
    const prod = (await query<any>(
      `SELECT id FROM products WHERE company_id = $1 AND sku = 'ENS-REC-TUBO'`, [companyId])).rows.map((x) => x.id);
    if (prod.length) {
      await query(`DELETE FROM ordenes_produccion WHERE company_id = $1 AND product_id = ANY($2::uuid[])`, [companyId, prod]);
      const vers = (await query<any>(
        `SELECT v.id FROM receta_versiones v JOIN recetas r ON r.id = v.receta_id
          WHERE r.company_id = $1 AND r.product_id = ANY($2::uuid[])`, [companyId, prod])).rows.map((x) => x.id);
      for (const t of ['receta_operaciones', 'receta_salidas']) {
        await query(`DELETE FROM ${t} WHERE version_id = ANY($1::uuid[])`, [vers]);
      }
      await query(`DELETE FROM receta_versiones WHERE id = ANY($1::uuid[])`, [vers]);
      await query(`DELETE FROM recetas WHERE company_id = $1 AND product_id = ANY($2::uuid[])`, [companyId, prod]);
      await query(`DELETE FROM products WHERE id = ANY($1::uuid[])`, [prod]);
    }
    await query(`DELETE FROM recursos WHERE company_id = $1 AND codigo LIKE 'ENS-%'`,
                [companyId]);
    await query(`DELETE FROM centros_costo WHERE company_id = $1 AND codigo LIKE 'ENS-%'`,
                [companyId]);
  };
  await limpiar();

  // =====================================================================
  console.log('1. Centros de costo');
  const linea = await guardarCentro(companyId, userId,
    { codigo: 'ENS-LIN1', nombre: 'Linea de extrusion', tipo: 'PRODUCTIVO' });
  check('centro productivo creado', linea.creado === true);

  const ofi = await guardarCentro(companyId, userId,
    { codigo: 'ENS-OFI', nombre: 'Oficina', tipo: 'GASTO' });
  const cs = await centrosDe(companyId);
  const oficina = cs.find((c: any) => c.codigo === 'ENS-OFI')!;
  check('un centro de GASTO no entra al inventario',
        oficina.entraAlInventario === false);
  check('uno PRODUCTIVO si',
        cs.find((c: any) => c.codigo === 'ENS-LIN1')!.entraAlInventario === true);

  const maq = await guardarCentro(companyId, userId,
    { codigo: 'ENS-EXT1', nombre: 'Extrusora 1', tipo: 'PRODUCTIVO',
      padreId: linea.id });
  check('una maquina cuelga de su linea', maq.creado === true);

  let tresNiveles = false;
  try {
    await guardarCentro(companyId, userId,
      { codigo: 'ENS-X', nombre: 'Nieto', padreId: maq.id });
  } catch (e: any) { tresNiveles = /un nivel/i.test(e.message); }
  check('un tercer nivel se rechaza', tresNiveles);

  let dup = false;
  try {
    await guardarCentro(companyId, userId, { codigo: 'ENS-LIN1', nombre: 'Otra' });
  } catch (e: any) { dup = /Ya hay un centro/i.test(e.message); }
  check('un codigo repetido se rechaza', dup);

  // =====================================================================
  console.log('\n2. Recursos: la extrusora del plan');
  // 30 HP = 22.3710 kW + 15 kW de resistencias
  const extrusora = await guardarRecurso(companyId, userId, {
    codigo: 'ENS-EXT', nombre: 'Extrusora 30 HP', tipo: 'MAQUINA',
    centroCostoId: maq.id, horasNormalesMes: 160,
    potenciaKw: 37.371, factorCarga: 0.70,
    consumoEspecifico: 0.85, consumoEspecificoUnidad: 'KGM',
    metodoEnergia: 'ESPECIFICO',
  });
  check('extrusora creada', extrusora.creado === true);

  const operario = await guardarRecurso(companyId, userId, {
    codigo: 'ENS-OP1', nombre: 'Operario de extrusion', tipo: 'PERSONA',
    centroCostoId: maq.id, horasNormalesMes: 192,
  });
  check('operario creado', operario.creado === true);

  const molde = await guardarRecurso(companyId, userId, {
    codigo: 'ENS-MOL', nombre: 'Molde de suela del 26', tipo: 'HERRAMIENTA',
    centroCostoId: maq.id, vidaUtilPiezas: 50000,
  });
  check('molde creado con vida util en piezas', molde.creado === true);

  let sinHoras = false;
  try {
    await guardarRecurso(companyId, userId,
      { codigo: 'ENS-Z', nombre: 'Z', tipo: 'MAQUINA', centroCostoId: maq.id });
  } catch (e: any) { sinHoras = /horas NORMALES/i.test(e.message); }
  check('una maquina sin horas normales se rechaza', sinHoras);

  let mensajeExplica = false;
  try {
    await guardarRecurso(companyId, userId,
      { codigo: 'ENS-Z', nombre: 'Z', tipo: 'MAQUINA', centroCostoId: maq.id });
  } catch (e: any) { mensajeExplica = /estar parado dentro del producto/i.test(e.message); }
  check('y el mensaje dice POR QUE son las normales', mensajeExplica);

  let sinVida = false;
  try {
    await guardarRecurso(companyId, userId,
      { codigo: 'ENS-H', nombre: 'H', tipo: 'HERRAMIENTA', centroCostoId: maq.id });
  } catch (e: any) { sinVida = /50,000 inyecciones/i.test(e.message); }
  check('una herramienta sin vida util se rechaza con el ejemplo', sinVida);

  let carga70 = false;
  try {
    await guardarRecurso(companyId, userId, {
      codigo: 'ENS-C', nombre: 'C', tipo: 'MAQUINA', centroCostoId: maq.id,
      horasNormalesMes: 160, potenciaKw: 37, factorCarga: 70, metodoEnergia: 'PLACA' });
  } catch (e: any) { carga70 = /0\.70, no como 70/.test(e.message); }
  check('un factor de carga de 70 se rechaza y ensena como va', carga70);

  const rs = await recursosDe(companyId, maq.id);
  check('los tres recursos cuelgan del centro', rs.length === 3, `${rs.length}`);

  let noBorra = false;
  try { await borrarCentro(companyId, maq.id); }
  catch (e: any) { noBorra = /Muévelos o dalos de baja/i.test(e.message); }
  check('no se borra un centro con recursos dentro', noBorra);

  // =====================================================================
  console.log('\n3. Tarifas: la hora no es el sueldo');
  const t1 = await guardarTarifa(companyId, userId, operario.id,
    { costoDirectoHora: '60', factorPrestaciones: '35' });
  check('la hora del operario cuesta 81, no 60',
        t1.calculada.total === '81', t1.calculada.total);
  check('y las prestaciones se ven aparte',
        t1.calculada.prestaciones === '21', t1.calculada.prestaciones);
  check('no habia tarifa anterior que cerrar', t1.reemplazo === false);

  const t1b = await guardarTarifa(companyId, userId, operario.id,
    { costoDirectoHora: '60' });
  check('SIN factor de prestaciones, AVISA que el numero miente',
        t1b.avisos.some((a: string) => /aguinaldo/i.test(a)),
        t1b.avisos.join(' | '));
  check('la anterior se reemplazo', t1b.reemplazo === true);
  check('y como se capturo hoy, fue una CORRECCION, no un cambio historico',
        t1b.fueCorreccion === true);

  const vers = await tarifasDe(companyId, operario.id);
  check('solo queda una tarifa vigente',
        vers.filter((x: any) => x.vigente).length === 1,
        `${vers.length} en total`);

  let enCeros = false;
  try { await guardarTarifa(companyId, userId, extrusora.id, {}); }
  catch (e: any) { enCeros = /quedó en cero/i.test(e.message); }
  check('una tarifa en ceros se rechaza', enCeros);

  /* El control positivo: sin el, la comprobacion de abajo pasaba siempre, porque
   * buscaba el aviso con un texto que ya no era el suyo. */
  const sinDepreciar = /no lleva depreciación/i;
  const t0 = await guardarTarifa(companyId, userId, extrusora.id, { mantenimientoHora: '4' });
  check('la extrusora SIN depreciacion lo avisa',
        t0.avisos.some((a: string) => sinDepreciar.test(a)), t0.avisos.join(' | '));

  const t2 = await guardarTarifa(companyId, userId, extrusora.id,
    { depreciacionHora: '20.833333', mantenimientoHora: '4', energiaHora: '91.56' });
  check('la hora de la extrusora suma sus componentes',
        t2.calculada.total === '116.393333', t2.calculada.total);
  check('la extrusora CON depreciacion ya no avisa de eso',
        !t2.avisos.some((a: string) => sinDepreciar.test(a)),
        t2.avisos.join(' | '));

  // =====================================================================
  console.log('\n4. La capacidad ociosa (garantia G3)');
  const abs = await absorcionDe(companyId, extrusora.id, '40');
  check('con 40 de 160 horas, la ocupacion es 25%',
        abs.ocupacionPct === '25', abs.ocupacionPct);
  check('se absorben 4655.73',
        Math.abs(Number(abs.absorbido) - 40 * 116.393333) < 0.01, abs.absorbido);
  check('y 13967.20 NO se absorben',
        Math.abs(Number(abs.noAbsorbido) - 120 * 116.393333) < 0.01, abs.noAbsorbido);
  check('el aviso dice que van al resultado, no al producto',
        /resultado del periodo/i.test(abs.aviso || '')
        && /NO al costo del producto/.test(abs.aviso || ''), abs.aviso || '');

  const absSin = await absorcionDe(companyId, molde.id, '40').catch((e) => e);
  check('un recurso sin horas normales se detiene al medir absorcion',
        absSin instanceof Error && /horas normales/i.test(absSin.message),
        String(absSin?.message || absSin));

  // =====================================================================
  console.log('\n5. Fuentes de energia: el litro contra el kilowatt');
  check('hay referencias que sugerir, no sembradas',
        REFERENCIAS_FUENTE.length === 5, `${REFERENCIAS_FUENTE.length}`);

  const luz = await guardarFuente(companyId, userId, {
    codigo: 'ENS-CFE', nombre: 'Electricidad', tipo: 'ELECTRICA',
    unidadCompra: 'KWH', kwhPorUnidad: '1', tieneCargoDemanda: true,
  });
  const gas = await guardarFuente(companyId, userId, {
    codigo: 'ENS-LP', nombre: 'Gas LP', tipo: 'COMBUSTIBLE',
    unidadCompra: 'LTR', densidadKgPorUnidad: '0.54', poderCalorificoMjKg: '46.1',
    fuenteDato: 'ficha del proveedor, ensayo',
  });
  check('las dos fuentes creadas', luz.creado && gas.creado);

  const fs = await fuentesDe(companyId);
  const lp = fs.find((f: any) => f.codigo === 'ENS-LP')!;
  check('UN LITRO DE LP SON 6.915 kWh', lp.kwhPorUnidad === '6.915',
        String(lp.kwhPorUnidad));
  check('y se explica de donde sale',
        (lp.comoSeSaca || '').includes('0.54') && (lp.comoSeSaca || '').includes('46.1'),
        lp.comoSeSaca || '');

  let sinPoder = false;
  try {
    await guardarFuente(companyId, userId, {
      codigo: 'ENS-X', nombre: 'Lena', tipo: 'COMBUSTIBLE', unidadCompra: 'KGM' });
  } catch (e: any) { sinPoder = /no se puede comparar con la electricidad/i.test(e.message); }
  check('un combustible sin poder calorifico se rechaza', sinPoder);

  let demandaEnGas = false;
  try {
    await guardarFuente(companyId, userId, {
      codigo: 'ENS-Y', nombre: 'Gas', tipo: 'COMBUSTIBLE', unidadCompra: 'LTR',
      kwhPorUnidad: '6.9', tieneCargoDemanda: true });
  } catch (e: any) { demandaEnGas = /Solo la electricidad/i.test(e.message); }
  check('solo la electricidad lleva cargo por demanda', demandaEnGas);

  await guardarTarifaEnergia(companyId, userId, luz.id,
    { precioUnidad: '2.45', cargoDemandaKw: '95' });
  await guardarTarifaEnergia(companyId, userId, gas.id, { precioUnidad: '14.50' });

  const comp = await compararFuentesDe(companyId);
  const porCodigo = Object.fromEntries(comp.comparacion.map((c: any) => [c.codigo, c]));
  check('EL LP SALE MAS BARATO POR kWh que la luz',
        comp.comparacion[0].codigo === 'ENS-LP',
        comp.comparacion.map((c: any) => c.codigo).join(' < '));
  check('el kWh del LP cuesta 2.096891',
        porCodigo['ENS-LP'].costoPorKwh === '2.096891',
        porCodigo['ENS-LP'].costoPorKwh);
  check('la luz sale 1.1684 veces mas cara',
        porCodigo['ENS-CFE'].vecesLaMasBarata === '1.1684',
        porCodigo['ENS-CFE'].vecesLaMasBarata);

  let demandaSinMarcar = false;
  try {
    await guardarTarifaEnergia(companyId, userId, gas.id,
      { precioUnidad: '15', cargoDemandaKw: '50' });
  } catch (e: any) { demandaSinMarcar = /Márcala primero/i.test(e.message); }
  check('no se pone cargo por demanda a una fuente sin marcar', demandaSinMarcar);

  // =====================================================================
  console.log('\n6. La factura del 15 al 15 (garantia G14)');
  await guardarConsumo(companyId, userId, {
    fuenteId: luz.id, periodoDesde: '2026-02-15', periodoHasta: '2026-03-15',
    cantidad: '4200', importeEnergia: '10290',
    demandaKw: '38', importeDemanda: '3610',
    folio: 'ENS-001',
  });
  const cons = await consumosDe(companyId, luz.id);
  const f1 = cons[0];
  check('la factura CRUZA dos meses', f1.cruzaMeses === true);
  check('y se parte 14/15 dias',
        f1.meses.length === 2 && f1.meses[0].dias === 14 && f1.meses[1].dias === 15,
        f1.meses.map((m: any) => `${m.mes}:${m.dias}d`).join(' '));
  check('los importes de los trozos suman la factura',
        Math.abs(f1.meses.reduce((s: number, m: any) => s + Number(m.importe), 0) - 13900) < 0.01,
        f1.meses.map((m: any) => m.importe).join(' + '));
  check('la demanda es el 25.97% de la factura',
        f1.demandaPct === '26.0', f1.demandaPct);
  check('las fechas se ven en DD/MM/AAAA',
        /^\d{2}\/\d{2}\/\d{4}$/.test(f1.periodoDesde), f1.periodoDesde);

  let sinKw = false;
  try {
    await guardarConsumo(companyId, userId, {
      fuenteId: luz.id, periodoDesde: '2026-04-15', periodoHasta: '2026-05-15',
      cantidad: '100', importeEnergia: '245', importeDemanda: '500' });
  } catch (e: any) { sinKw = /no se dice cuántos kW/i.test(e.message); }
  check('un cargo por demanda sin los kW se rechaza', sinKw);

  let mismoPeriodo = false;
  try {
    await guardarConsumo(companyId, userId, {
      fuenteId: luz.id, periodoDesde: '2026-02-15', periodoHasta: '2026-03-15',
      cantidad: '1', importeEnergia: '1' });
  } catch (e: any) { mismoPeriodo = /Ya hay una factura/i.test(e.message); }
  check('dos facturas del mismo periodo se rechazan', mismoPeriodo);

  // =====================================================================
  console.log('\n7. La conciliacion: lo que NO se reparte solo (G12)');
  await guardarConsumoEnergia(companyId, extrusora.id,
    { fuenteId: luz.id, consumo: '19.375', base: 'HORA' });
  const ce = await consumoEnergiaDe(companyId, extrusora.id);
  check('la extrusora ya dice que consume de la luz', ce.length === 1);

  // El upsert por el indice unico parcial: guardar otra vez cambia, no duplica
  await guardarConsumoEnergia(companyId, extrusora.id,
    { fuenteId: luz.id, consumo: '19.375', base: 'HORA', nota: 'medido en marzo' });
  const ce2 = await consumoEnergiaDe(companyId, extrusora.id);
  check('guardarlo dos veces NO duplica el renglon', ce2.length === 1, `${ce2.length}`);
  check('y la nota se actualizo', ce2[0].nota === 'medido en marzo', ce2[0].nota || '');

  /* DESDE LA FASE 5 el estimado sale de las ORDENES que empezaron en el mes,
   * no de las horas normales de la maquina (ERRORES #208). Se crea una orden que
   * empieza el 10/03/2026 y pide 120 h de extrusora (no las 160 normales, para
   * que se note de donde sale): la receta dice 7,200 min de maquina por 1 tubo
   * y la orden es de 1 tubo. */
  const almacen = (await query<any>(
    `SELECT id FROM warehouses WHERE company_id = $1 AND deleted_at IS NULL AND is_active LIMIT 1`,
    [companyId])).rows[0]?.id;
  if (!almacen) throw new Error('La empresa del ensayo no tiene almacen activo');
  const tubo = (await query<any>(
    `INSERT INTO products (company_id, sku, name, clave_sat, unit_code, unit_name, base_price, avg_cost, last_cost)
     VALUES ($1,'ENS-REC-TUBO','ENS-REC-TUBO','01010101','H87','H87',0,0,0) RETURNING id`,
    [companyId])).rows[0].id;
  const receta = (await query<any>(
    `INSERT INTO recetas (company_id, product_id, nombre, cantidad_base, unidad_base)
     VALUES ($1,$2,'ENS-REC Tubo',1,'H87') RETURNING id`, [companyId, tubo])).rows[0].id;
  const version = (await query<any>(
    `INSERT INTO receta_versiones (company_id, receta_id, version, estado, autorizada_at, vigente_desde)
     VALUES ($1,$2,1,'AUTORIZADA',now(),'2026-01-01') RETURNING id`, [companyId, receta])).rows[0].id;
  await query(
    `INSERT INTO receta_salidas (company_id, version_id, product_id, tipo, cantidad, unidad)
     VALUES ($1,$2,$3,'PRINCIPAL',1,'H87')`, [companyId, version, tubo]);
  await query(
    `INSERT INTO receta_operaciones (company_id, version_id, secuencia, nombre, minutos_maquina, recurso_id, centro_costo_id)
     VALUES ($1,$2,10,'Extrusión',7200,$3,$4)`, [companyId, version, extrusora.id, linea.id]);
  await query(
    `INSERT INTO ordenes_produccion (company_id, folio, receta_id, version_id, product_id, cantidad, unidad,
                                     almacen_insumos_id, almacen_terminado_id, estado, fecha_inicio, liberada_por, liberada_at)
     VALUES ($1,'ENS-REC-0001',$2,$3,$4,1,'H87',$5,$5,'EN_PROCESO','2026-03-10',$6,now())`,
    [companyId, receta, version, tubo, almacen, userId]);

  /* PRIMERO EL DEFICIT. Con 19.375 kWh/h x 120 horas de la orden el estimado da
   * 2,325 kWh, y la factura del 15 al 15 solo aporta 2,172 al mes de marzo. No
   * hay nada que repartir: falta capturar factura. */
  const deficit = await conciliacionDe(companyId, luz.id, 2026, 3);
  check('el estimado sale de las ordenes del mes: 2,325 kWh (no de las 160 h normales)',
        Number(deficit.estimado) === 2325, deficit.estimado);
  check('el facturado es solo la parte prorrateada al mes',
        Number(deficit.facturado) > 0 && Number(deficit.facturado) < 4200,
        deficit.facturado);
  check('LO ESTIMADO PASANDO A LA FACTURA no manda a tocar las estimaciones',
        /falta capturar alguna factura/i.test(deficit.aviso), deficit.aviso.slice(0, 80));
  check('y los candidatos cambian: el primero es la factura que falta',
        /Falta capturar una factura/i.test(deficit.candidatos[0]), deficit.candidatos[0]);

  let noHayQueRepartir = false;
  try {
    await decidirConciliacion(companyId, userId, luz.id, 2026, 3,
      { aIndirectos: '100', aGasto: '0', aOciosa: '0' });
  } catch (e: any) { noHayQueRepartir = /no hay diferencia que repartir/i.test(e.message); }
  check('UN DEFICIT NO SE REPARTE', noHayQueRepartir);

  /* Ahora el caso de verdad: se baja el consumo por hora a 10 kWh para que el
   * estimado -1,200 kWh- quede por debajo de lo facturado. */
  await guardarConsumoEnergia(companyId, extrusora.id,
    { fuenteId: luz.id, consumo: '10', base: 'HORA' });

  const con = await conciliacionDe(companyId, luz.id, 2026, 3);
  check('ahora la factura SI pasa a lo estimado',
        Number(con.diferencia) > 0, con.diferencia);
  check('NACE SIN DECIDIR', con.decidida === false);
  check('y dice que puede ser la diferencia', con.candidatos.length === 3);
  check('el aviso pide decidir', /NO se reparte sola/i.test(con.aviso),
        con.aviso.slice(0, 80));
  check('se ven los dos porcentajes',
        con.diferenciaPctSobreEstimado !== con.diferenciaPctSobreFactura,
        `${con.diferenciaPctSobreEstimado} vs ${con.diferenciaPctSobreFactura}`);
  check('la factura prorrateada se explica',
        con.facturas.length === 1 && con.facturas[0].prorrateada === true,
        JSON.stringify(con.facturas[0] || {}));

  // Repartir mal: tiene que negarse
  let noCuadra = false;
  try {
    await decidirConciliacion(companyId, userId, luz.id, 2026, 3,
      { aIndirectos: '1', aGasto: '1', aOciosa: '1' });
  } catch (e: any) { noCuadra = /Tienen que cuadrar/i.test(e.message); }
  check('UN REPARTO QUE NO CUADRA SE RECHAZA', noCuadra);

  let negativa = false;
  try {
    const d = Number(con.diferencia);
    await decidirConciliacion(companyId, userId, luz.id, 2026, 3,
      { aIndirectos: (d + 100).toFixed(6), aGasto: '-100', aOciosa: '0' });
  } catch (e: any) { negativa = /no puede ser menor que cero/i.test(e.message); }
  check('una parte negativa se rechaza aunque la suma cuadre', negativa);

  // Repartir bien: el 50/30/20 deja residuo y la tolerancia lo absorbe
  const dif = Number(con.diferencia);
  const d1 = await decidirConciliacion(companyId, userId, luz.id, 2026, 3, {
    aIndirectos: (dif * 0.5).toFixed(6),
    aGasto: (dif * 0.3).toFixed(6),
    aOciosa: (dif * 0.2).toFixed(6),
    nota: 'ensayo',
  });
  check('un 50/30/20 se acepta pese al residuo de redondeo', d1.decidida === true);

  const con2 = await conciliacionDe(companyId, luz.id, 2026, 3);
  check('ya aparece como decidida', con2.decidida === true);
  check('con nombre y fecha', !!con2.guardada?.decididaAt, String(con2.guardada?.decididaAt));
  check('el aviso ya dice como quedo', /Repartida:/i.test(con2.aviso), con2.aviso);

  // Decidir dos veces: actualiza, no duplica (el ON CONFLICT del indice parcial)
  const d2 = await decidirConciliacion(companyId, userId, luz.id, 2026, 3, {
    aIndirectos: dif.toFixed(6), aGasto: '0', aOciosa: '0',
  });
  check('decidir otra vez ACTUALIZA, no duplica', d2.id === d1.id, `${d1.id} vs ${d2.id}`);

  // Si cambia una factura despues de decidir, el reparto deja de cuadrar
  await guardarConsumo(companyId, userId, {
    fuenteId: luz.id, periodoDesde: '2026-03-16', periodoHasta: '2026-03-31',
    cantidad: '500', importeEnergia: '1225',
  });
  const con3 = await conciliacionDe(companyId, luz.id, 2026, 3);
  check('CAMBIAR UNA FACTURA invalida el reparto y lo dice',
        con3.decidida === false && /ya no cuadra/i.test(con3.aviso),
        con3.aviso.slice(0, 90));

  // =====================================================================
  console.log('\n8. La depreciacion sugerida');
  const sug = await depreciacionSugerida(companyId, extrusora.id);
  check('sin activo ligado, lo dice en vez de inventar',
        sug.hay === false && /no está ligado a ningún activo/i.test(sug.motivo || ''),
        sug.motivo || '');

  // Ligarlo a un activo de verdad
  /* activos_fijos exige las tres cuentas contables: activo, gasto y
   * depreciacion acumulada. Son NOT NULL porque sin ellas la poliza mensual no
   * se puede armar. Se usan numeros de ensayo, que se borran al final. */
  const act = await query<any>(
    `INSERT INTO activos_fijos (company_id, descripcion, categoria,
                                cuenta_activo, cuenta_gasto, cuenta_dep_acum,
                                moi, valor_residual, fecha_adquisicion,
                                mes_inicio, tasa_anual, estado)
     VALUES ($1,'Extrusora de ensayo','MAQUINARIA','ENS-A','ENS-G','ENS-D',
             400000,0,CURRENT_DATE,DATE_TRUNC('month', CURRENT_DATE),0.10,'ACTIVO')
     RETURNING id`,
    [companyId]);
  await guardarRecurso(companyId, userId, {
    id: extrusora.id, codigo: 'ENS-EXT', nombre: 'Extrusora 30 HP', tipo: 'MAQUINA',
    centroCostoId: maq.id, horasNormalesMes: 160,
    potenciaKw: 37.371, factorCarga: 0.70,
    consumoEspecifico: 0.85, consumoEspecificoUnidad: 'KGM',
    metodoEnergia: 'ESPECIFICO', activoFijoId: act.rows[0].id,
  });

  const sug2 = await depreciacionSugerida(companyId, extrusora.id);
  check('con el activo ligado, saca la depreciacion por hora', sug2.hay === true);
  check('400,000 al 10% entre 160 horas da 20.833333',
        sug2.depreciacionHora === '20.833333', String(sug2.depreciacionHora));
  check('y explica la cuenta',
        (sug2.explicacion || '').includes('160 horas normales'), sug2.explicacion || '');

  // =====================================================================
  console.log('\n9. Aislamiento');
  const otra = await query<any>(
    `SELECT id FROM companies WHERE id <> $1 AND deleted_at IS NULL LIMIT 1`, [companyId]);
  if (otra.rows[0]) {
    const ajenos = await centrosDe(otra.rows[0].id);
    check('otra empresa no ve estos centros',
          !ajenos.some((c: any) => c.codigo?.startsWith('ENS-')),
          ajenos.map((c: any) => c.codigo).join(', '));
    let negó = false;
    try { await guardarTarifa(otra.rows[0].id, userId, extrusora.id, { otrosHora: '1' }); }
    catch (e: any) { negó = /no existe en esta empresa/i.test(e.message); }
    check('ni puede ponerle tarifa a un recurso ajeno', negó);
  } else {
    console.log('   (solo hay una empresa)');
  }

  // --- Limpieza -----------------------------------------------------------
  await limpiar();
  await query(`DELETE FROM activos_fijos WHERE id = $1`, [act.rows[0].id]);

  console.log('\n' + '='.repeat(60));
  if (fallos.length === 0) console.log(`Todo bien: ${ok} comprobaciones.`);
  else {
    console.log(`${ok} bien, ${fallos.length} MAL:`);
    fallos.forEach((f) => console.log(`  - ${f}`));
    process.exitCode = 1;
  }
}

main()
  .catch((e) => { console.error('\nEl ensayo reviento:', e); process.exitCode = 1; })
  .finally(() => closePool());
