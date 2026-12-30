/**
 * EJEMPLO COMPLETO para la empresa demo: un lote de 100,000 frascos de vidrio de 250 ml
 * (pedido del usuario, 29/12/2026).
 *
 * Deja capturado TODO, para que al entrar a cada pantalla ya se vea:
 *   almacenes con nombre lógico · materias primas y empaque con existencia · energía
 *   (luz, gas natural, diésel, agua) con precio · centros de costo · máquinas con su
 *   consumo · personas ligadas a trabajadores de Nómina con SALARIO MÍNIMO 2027 y su
 *   costo por hora con prestaciones y cuotas obrero-patronales 2027 · la receta
 *   autorizada · y la orden de 100,000 frascos fabricada de punta a punta (liberada,
 *   material sacado, checadas, reparto de mano de obra, entregas, devolución, cierre)
 *   con su póliza.
 *
 * Las cifras técnicas y los precios son DE PRÁCTICA (inventados para aprender), salvo lo
 * que dice la fuente: el salario mínimo 2027 y las tasas del IMSS 2027 se leen de la base
 * (nomina_ejercicios / nomina_cuotas_imss, sembradas con su fuente), y las prestaciones
 * mínimas son las de la LFT. Los pasos para recorrerlo van en el Excel
 * docs/PASOS_FRASCO_100MIL.xlsx.
 */
import { query } from '../../config/database';
import { ValidationError } from '../../middleware/errorHandler';
import { applyMovement } from '../inventory/inventory.service';
import { guardarCentro, guardarRecurso, guardarFuente, guardarConsumoEnergia, ligarEmpleado } from './recursos.service';
import { crearReceta, agregarInsumo, agregarSalida, guardarOperacion, guardarToleranciaMerma, autorizarVersion } from './recetas.service';
import { crearOrden, autorizarOrden, liberarOrden, consumir, devolver } from './ordenes.service';
import { proponerReparto, aplicarReparto } from './conversion.service';
import { entregarParcial, terminarOrden, cerrarOrden } from './cierre.service';
import { cargarTasas, calcularPatronal } from '../nomina/imss-patronal.service';
import { calcularSdi } from '../nomina/motor';

/** Prima de riesgo de trabajo de PRÁCTICA: la prima media de la clase I (art. 73 LSS, empresas que
 *  se registran por primera vez). La clase real de una vidriera la fija el catálogo del art. 196 del
 *  RACERF; cada empresa captura la suya. */
export const PRIMA_RIESGO_DEMO = 0.54355;
/** Días laborados en 2027: 365 − 52 domingos − 12 de vacaciones (art. 76 LFT, primer año) −
 *  7 de descanso obligatorio del art. 74 LFT que caen en 2027 (1 ene, 1 feb, 15 mar, 1 may, 16 sep,
 *  15 nov, 25 dic). */
export const DIAS_LABORADOS_2027 = 365 - 52 - 12 - 7;
const HORAS_JORNADA = 8;

export const ALMACENES = [
  { code: 'MP', name: 'Almacén de materias primas y empaque' },
  { code: 'PT', name: 'Almacén de producto terminado' },
];

/** Productos del ejemplo. Clave SAT del catálogo c_ClaveProdServ; costo de PRÁCTICA. */
export const PRODUCTOS = [
  { sku: 'ARENA-SIL', nombre: 'Arena sílica', unidad: 'KGM', un: 'Kilogramo', clave: '11111701', existencia: 25000, costo: 1.2 },
  { sku: 'CARB-SOD', nombre: 'Carbonato de sodio (soda ash)', unidad: 'KGM', un: 'Kilogramo', clave: '12352302', existencia: 8000, costo: 9 },
  { sku: 'CALIZA', nombre: 'Caliza molida', unidad: 'KGM', un: 'Kilogramo', clave: '11111608', existencia: 5000, costo: 1.5 },
  { sku: 'CALCIN-EXT', nombre: 'Calcín comprado (vidrio reciclado)', unidad: 'KGM', un: 'Kilogramo', clave: '11141605', existencia: 15000, costo: 3 },
  { sku: 'CAJA-24', nombre: 'Caja de cartón para 24 frascos', unidad: 'H87', un: 'Pieza', clave: '24112501', existencia: 10000, costo: 6 },
  { sku: 'TARIMA', nombre: 'Tarima de madera', unidad: 'H87', un: 'Pieza', clave: '24112701', existencia: 200, costo: 150 },
  { sku: 'PELICULA', nombre: 'Película estirable para tarima', unidad: 'KGM', un: 'Kilogramo', clave: '24141501', existencia: 100, costo: 45 },
  { sku: 'CALCIN-INT', nombre: 'Calcín interno (rechazo triturado)', unidad: 'KGM', un: 'Kilogramo', clave: '11141605', existencia: 0, costo: 0 },
  { sku: 'FRASCO-250', nombre: 'Frasco de vidrio 250 ml', unidad: 'H87', un: 'Pieza', clave: '24112602', existencia: 0, costo: 0 },
];

/** Receta para 100,000 frascos de 200 g (20,000 kg de vidrio; la mezcla pesa más porque al
 *  fundir el carbonato y la caliza sueltan CO2). */
export const LOTE = 100000;
export const INSUMOS = [
  { sku: 'ARENA-SIL', cantidad: 10000 }, { sku: 'CARB-SOD', cantidad: 3000 }, { sku: 'CALIZA', cantidad: 2000 },
  { sku: 'CALCIN-EXT', cantidad: 7000 }, { sku: 'CAJA-24', cantidad: 4167 }, { sku: 'TARIMA', cantidad: 70 },
  { sku: 'PELICULA', cantidad: 35 },
];
export const RECUPERABLE = { sku: 'CALCIN-INT', cantidad: 1000, valor: 3 };
export const MERMA_NORMAL = '5';

export const FUENTES = [
  { codigo: 'LUZ', nombre: 'Energía eléctrica (CFE)', tipo: 'ELECTRICA', unidad: 'KWH', precio: '3.00' },
  { codigo: 'GAS', nombre: 'Gas natural', tipo: 'COMBUSTIBLE', unidad: 'MTQ', kwh: '10.5', precio: '8.00' },
  { codigo: 'DIESEL', nombre: 'Diésel (montacargas)', tipo: 'COMBUSTIBLE', unidad: 'LTR', kwh: '10.0', precio: '26.00' },
  { codigo: 'AGUA', nombre: 'Agua de proceso (enfriamiento)', tipo: 'AGUA', unidad: 'MTQ', precio: '30.00' },
];

export const CENTROS = [
  { codigo: 'MEZ', nombre: 'Mezcla y dosificación' },
  { codigo: 'FUS', nombre: 'Fusión' },
  { codigo: 'FOR', nombre: 'Formado' },
  { codigo: 'REC', nombre: 'Recocido' },
  { codigo: 'INS', nombre: 'Inspección y empaque' },
];

/** Máquinas: tarifa por hora (depreciación + mantenimiento) y consumo POR HORA de cada fuente,
 *  EN kWh (el agua, en m³): 8,000 kWh de gas = 762 m³ a 10.5 kWh/m³; 40 kWh de diésel = 4 L. */
export const MAQUINAS = [
  { codigo: 'M-MEZ', nombre: 'Mezcladora de lote', centro: 'MEZ', horas: 400, dep: '60', mto: '20', consumo: { LUZ: '30' } },
  { codigo: 'M-HOR', nombre: 'Horno de fusión', centro: 'FUS', horas: 720, dep: '1500', mto: '500', consumo: { GAS: '8000', LUZ: '150' } },
  { codigo: 'M-IS', nombre: 'Máquina IS (formadora)', centro: 'FOR', horas: 720, dep: '900', mto: '300', consumo: { LUZ: '150', AGUA: '5' } },
  { codigo: 'M-ARC', nombre: 'Archa de recocido', centro: 'REC', horas: 720, dep: '150', mto: '50', consumo: { GAS: '600', LUZ: '20' } },
  { codigo: 'M-INS', nombre: 'Inspectora automática (cámara)', centro: 'INS', horas: 720, dep: '200', mto: '50', consumo: { LUZ: '10' } },
  { codigo: 'M-MON', nombre: 'Montacargas', centro: 'INS', horas: 400, dep: '80', mto: '40', consumo: { DIESEL: '40' } },
];

/** Las etapas de la receta (minutos para el lote de 100,000). */
export const ETAPAS = [
  { sec: 1, nombre: 'Mezcla y dosificación', maquina: 'M-MEZ', minMaq: 240, minHom: 480 },
  { sec: 2, nombre: 'Fusión', maquina: 'M-HOR', minMaq: 292, minHom: 480 },
  { sec: 3, nombre: 'Formado en máquina IS', maquina: 'M-IS', minMaq: 500, minHom: 960 },
  { sec: 4, nombre: 'Recocido', maquina: 'M-ARC', minMaq: 500, minHom: 480 },
  { sec: 5, nombre: 'Inspección', maquina: 'M-INS', minMaq: 500, minHom: 960 },
  { sec: 6, nombre: 'Empaque y estiba', maquina: 'M-MON', minMaq: 240, minHom: 480 },
];

/** Las personas (cada una, un trabajador de Nómina con salario mínimo). Nombres inventados. */
export const PERSONAS = [
  { codigo: 'P-MEZ1', puesto: 'Operador de mezcla', centro: 'MEZ', nombre: 'Juan', ap: 'Mezcla', am: 'Demo' },
  { codigo: 'P-FUS1', puesto: 'Hornero', centro: 'FUS', nombre: 'Pedro', ap: 'Horno', am: 'Demo' },
  { codigo: 'P-FOR1', puesto: 'Operador de máquina IS', centro: 'FOR', nombre: 'Luis', ap: 'Formado', am: 'Demo' },
  { codigo: 'P-FOR2', puesto: 'Operador de máquina IS', centro: 'FOR', nombre: 'Ana', ap: 'Formado', am: 'Demo' },
  { codigo: 'P-REC1', puesto: 'Operador de archa', centro: 'REC', nombre: 'Rosa', ap: 'Archa', am: 'Demo' },
  { codigo: 'P-INS1', puesto: 'Inspectora', centro: 'INS', nombre: 'María', ap: 'Calidad', am: 'Demo' },
  { codigo: 'P-INS2', puesto: 'Empacadora', centro: 'INS', nombre: 'Laura', ap: 'Empaque', am: 'Demo' },
  { codigo: 'P-INS3', puesto: 'Montacarguista', centro: 'INS', nombre: 'José', ap: 'Estiba', am: 'Demo' },
];

/** Lo que pasa en el piso (el día de la fabricación). */
export const FABRICACION = {
  entregaParcial: 50000,           // a medio día ya se mandaron 50,000 al almacén
  buenasAlCierre: 46000,           // el resto al cerrar → 96,000 buenas
  merma: 4000,                     // 4 % de lo procesado, dentro del 5 % normal
  calcinInterno: 800,              // 4,000 frascos rechazados × 0.2 kg
  devolver: [{ sku: 'CAJA-24', cantidad: 167 }, { sku: 'TARIMA', cantidad: 3 }],  // 96,000 ÷ 24 = 4,000 cajas
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/** El costo de una hora de un trabajador con salario mínimo 2027, paso por paso. */
export async function costoHoraSalarioMinimo2027() {
  const e = (await query<any>(`SELECT * FROM nomina_ejercicios WHERE anio = 2027`)).rows[0];
  if (!e) throw new ValidationError('No está el ejercicio 2027 de nómina (salario mínimo): corre las migraciones.');
  const tasas = await cargarTasas(2027);
  if (!tasas) throw new ValidationError('No están las cuotas del IMSS 2027: corre las migraciones.');
  const obr = (await query<any>(
    `SELECT em_dinero_obrero_pct, em_pensionados_obrero_pct, iv_obrero_pct, cv_obrero_pct, em_excedente_obrero_pct
       FROM nomina_cuotas_imss WHERE anio = 2027`)).rows[0];
  const sm = Number(e.smg_general);
  const uma = Number(e.uma_diaria);
  const { sdi, factor } = calcularSdi(sm, 15, 25, 0, uma);
  const pat = calcularPatronal({ sbc: sdi, dias: 365, umaDiaria: uma, salarioMinimo: sm, primaRiesgo: PRIMA_RIESGO_DEMO, tasas });
  /* Art. 36 LSS: a quien gana el mínimo no se le retiene; su cuota obrera la paga el patrón. */
  const pctObrero = Number(obr.em_dinero_obrero_pct) + Number(obr.em_pensionados_obrero_pct)
    + Number(obr.iv_obrero_pct) + Number(obr.cv_obrero_pct);
  const obreraQuePagaPatron = r2(sdi * (pctObrero / 100) * 365);
  const salarioAnual = r2(sm * 365);
  const aguinaldo = r2(sm * 15);
  const primaVac = r2(sm * 12 * 0.25);
  const total = r2(salarioAnual + aguinaldo + primaVac + pat.total + obreraQuePagaPatron);
  const horas = DIAS_LABORADOS_2027 * HORAS_JORNADA;
  const costoHora = total / horas;
  const directoHora = sm / HORAS_JORNADA;
  const factorPrestaciones = (costoHora / directoHora - 1) * 100;
  return {
    salarioMinimo: sm, uma, umaNota: 'En 2027 rige la UMA 2026 hasta que el INEGI publique la nueva (desde el 01/02).',
    fuenteSalario: e.fuente, tasasConfirmadas: !!tasas.confirmado,
    factorIntegracion: factor, sdi, primaRiesgo: PRIMA_RIESGO_DEMO,
    patronal: pat, pctObrero, obreraQuePagaPatron,
    salarioAnual, aguinaldo, primaVac, total,
    diasLaborados: DIAS_LABORADOS_2027, horas,
    costoHora: Math.round(costoHora * 10000) / 10000,
    directoHora: Math.round(directoHora * 10000) / 10000,
    factorPrestaciones: Math.round(factorPrestaciones * 10000) / 10000,
  };
}

export async function cargarFrasco(companyId: string, userId: string, email: string) {
  const lineas: string[] = [];
  const ya = (await query<any>(`SELECT 1 FROM products WHERE company_id = $1 AND sku = 'FRASCO-250'`, [companyId])).rows.length;
  if (ya) throw new ValidationError('El ejemplo del frasco ya está cargado en esta empresa: vacíala primero (modo frasco lo hace solo).');

  const fechas = (await query<any>(
    `SELECT TO_CHAR((NOW() AT TIME ZONE 'America/Mexico_City')::date - 1, 'YYYY-MM-DD') AS dia,
            TO_CHAR((NOW() AT TIME ZONE 'America/Mexico_City')::date - 60, 'YYYY-MM-DD') AS desde`)).rows[0];
  const DIA: string = fechas.dia;          // el día de la fabricación: AYER (el reparto no admite días que no han pasado)
  const VIGENTE: string = fechas.desde;    // tarifas vigentes desde antes de ese día

  /* 1. Almacenes */
  const alm: Record<string, string> = {};
  for (const a of ALMACENES) {
    alm[a.code] = (await query<any>(
      `INSERT INTO warehouses (company_id, code, name) VALUES ($1,$2,$3) RETURNING id`, [companyId, a.code, a.name])).rows[0].id;
  }
  lineas.push(`Almacenes: ${ALMACENES.map((a) => a.name).join(' · ')}.`);

  /* 2. Productos y existencias iniciales (en el de materias primas) */
  const prod: Record<string, string> = {};
  for (const p of PRODUCTOS) {
    prod[p.sku] = (await query<any>(
      `INSERT INTO products (company_id, sku, name, base_price, clave_sat, unit_code, unit_name)
       VALUES ($1,$2,$3,0,$4,$5,$6) RETURNING id`, [companyId, p.sku, p.nombre, p.clave, p.unidad, p.un])).rows[0].id;
    if (p.existencia > 0) {
      await applyMovement({
        companyId, productId: prod[p.sku], movementType: 'INITIAL', quantity: p.existencia, unitCost: p.costo,
        warehouseToId: alm.MP, referenceType: 'DEMO', reason: 'Existencia inicial del ejemplo del frasco',
      } as any);
    }
  }
  lineas.push(`${PRODUCTOS.length} productos; existencia inicial de ${PRODUCTOS.filter((p) => p.existencia).length} en «${ALMACENES[0].name}».`);

  /* 3. Energía: fuentes y su precio */
  const fte: Record<string, string> = {};
  for (const f of FUENTES) {
    const r: any = await guardarFuente(companyId, userId, {
      codigo: f.codigo, nombre: f.nombre, tipo: f.tipo, unidadCompra: f.unidad, kwhPorUnidad: f.kwh,
      fuenteDato: 'Ejemplo del frasco (cifra de práctica)',
    });
    fte[f.codigo] = r.id;
    await query(
      `INSERT INTO energia_tarifas (company_id, fuente_id, precio_unidad, provisional, nota, created_by, vigente_desde)
       VALUES ($1,$2,$3,FALSE,'Precio de práctica del ejemplo del frasco',$4,$5)`, [companyId, r.id, f.precio, userId, VIGENTE]);
  }
  lineas.push(`Energía: ${FUENTES.map((f) => `${f.nombre} $${f.precio}`).join(' · ')}.`);

  /* 4. Centros de costo y máquinas */
  const cen: Record<string, string> = {};
  for (const c of CENTROS) cen[c.codigo] = (await guardarCentro(companyId, userId, { codigo: c.codigo, nombre: c.nombre, tipo: 'PRODUCTIVO' }) as any).id;
  const maq: Record<string, string> = {};
  for (const m of MAQUINAS) {
    const r: any = await guardarRecurso(companyId, userId, {
      codigo: m.codigo, nombre: m.nombre, tipo: 'MAQUINA', centroCostoId: cen[m.centro], horasNormalesMes: String(m.horas),
      metodoEnergia: 'NINGUNO', notas: 'Ejemplo del frasco (cifras de práctica)',
    });
    maq[m.codigo] = r.id;
    await query(
      `INSERT INTO tarifas_recurso (company_id, recurso_id, costo_directo_hora, factor_prestaciones, depreciacion_hora,
                                    mantenimiento_hora, energia_hora, otros_hora, origen, nota, created_by, vigente_desde)
       VALUES ($1,$2,0,0,$3,$4,0,0,'CAPTURA','Práctica: depreciación + mantenimiento',$5,$6)`,
      [companyId, r.id, m.dep, m.mto, userId, VIGENTE]);
    for (const [f, consumo] of Object.entries(m.consumo)) {
      await guardarConsumoEnergia(companyId, r.id, { fuenteId: fte[f], consumo, base: 'HORA' });
    }
  }
  lineas.push(`${CENTROS.length} centros de costo y ${MAQUINAS.length} máquinas con su consumo de energía.`);

  /* 5. Personas: trabajadores de Nómina con salario mínimo 2027, ligados a su recurso */
  const mo = await costoHoraSalarioMinimo2027();
  const emp: Record<string, string> = {};
  let i = 0;
  for (const p of PERSONAS) {
    i++;
    const rfc = `DEMO9001${String(i).padStart(2, '0')}AA${i % 10}`;
    const curp = `DEMO9001${String(i).padStart(2, '0')}HZSXXX${String(i).padStart(2, '0')}`;
    emp[p.codigo] = (await query<any>(
      `INSERT INTO nomina_empleados (company_id, num_empleado, nombre, apellido_pat, apellido_mat, rfc, curp, fecha_ingreso,
                                     puesto, departamento, tipo_jornada, zona_geografica, salario_diario, salario_diario_integrado, sbc)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'01','general',$11,$12,$12) RETURNING id`,
      [companyId, p.codigo, p.nombre, p.ap, p.am, rfc, curp, DIA.slice(0, 8) + '01', p.puesto,
       CENTROS.find((c) => c.codigo === p.centro)!.nombre, mo.salarioMinimo, mo.sdi])).rows[0].id;
    const r: any = await guardarRecurso(companyId, userId, {
      codigo: p.codigo, nombre: `${p.puesto} — ${p.nombre} ${p.ap}`, tipo: 'PERSONA', centroCostoId: cen[p.centro],
      horasNormalesMes: String(Math.round(mo.horas / 12)), metodoEnergia: 'NINGUNO',
    });
    await ligarEmpleado(companyId, r.id, emp[p.codigo]);
    await query(
      `INSERT INTO tarifas_recurso (company_id, recurso_id, costo_directo_hora, factor_prestaciones, depreciacion_hora,
                                    mantenimiento_hora, energia_hora, otros_hora, origen, nota, created_by, vigente_desde)
       VALUES ($1,$2,$3,$4,0,0,0,0,'CALCULADA',$5,$6,$7)`,
      [companyId, r.id, mo.directoHora, mo.factorPrestaciones,
       `Salario mínimo 2027 $${mo.salarioMinimo} ÷ 8 h + prestaciones LFT y cuotas IMSS/INFONAVIT 2027 = $${mo.costoHora}/h`,
       userId, VIGENTE]);
  }
  lineas.push(`${PERSONAS.length} trabajadores con salario mínimo 2027 ($${mo.salarioMinimo}/día): cuesta $${mo.costoHora} cada hora trabajada.`);

  /* 6. La receta, autorizada */
  const rec: any = await crearReceta(companyId, { productId: prod['FRASCO-250'], nombre: 'Frasco de vidrio 250 ml', cantidadBase: LOTE, unidadBase: 'H87' }, userId);
  const v = rec.versionId;
  let orden = 0;
  for (const x of INSUMOS) {
    const p = PRODUCTOS.find((q) => q.sku === x.sku)!;
    await agregarInsumo(companyId, v, { productId: prod[x.sku], cantidad: x.cantidad, unidad: p.unidad, orden: orden++ });
  }
  await agregarSalida(companyId, v, { productId: prod[RECUPERABLE.sku], tipo: 'RECUPERABLE', cantidad: RECUPERABLE.cantidad, unidad: 'KGM', valorUnitario: RECUPERABLE.valor });
  for (const et of ETAPAS) {
    await guardarOperacion(companyId, v, { secuencia: et.sec, nombre: et.nombre, minutosMaquina: et.minMaq, minutosHombre: et.minHom, recursoId: maq[et.maquina] });
  }
  await guardarToleranciaMerma(companyId, v, MERMA_NORMAL);
  await autorizarVersion(companyId, v, userId);
  lineas.push(`Receta «Frasco de vidrio 250 ml» para ${LOTE.toLocaleString('es-MX')} piezas, autorizada (merma normal ${MERMA_NORMAL} %).`);

  /* 7. La orden, de punta a punta */
  const o: any = await crearOrden(companyId, userId, {
    versionId: v, cantidad: LOTE, almacenInsumosId: alm.MP, almacenTerminadoId: alm.PT, fechaPlan: DIA,
    notas: 'Ejemplo: lote de 100,000 frascos de 250 ml',
  });
  await autorizarOrden(companyId, userId, o.id);
  await liberarOrden(companyId, userId, o.id);
  await consumir(companyId, userId, email, o.id,
    INSUMOS.map((x) => ({ productId: prod[x.sku], cantidad: String(x.cantidad) })), `FRASCO-${o.id}-SACAR`);
  await query(`UPDATE ordenes_produccion SET fecha_inicio = $2 WHERE id = $1`, [o.id, DIA]);
  await entregarParcial(companyId, userId, email, o.id, { buenas: String(FABRICACION.entregaParcial), claveEvento: `FRASCO-${o.id}-ENT1` } as any);
  await terminarOrden(companyId, userId, o.id);
  await devolver(companyId, userId, email, o.id,
    FABRICACION.devolver.map((x) => ({ productId: prod[x.sku], cantidad: String(x.cantidad) })), `FRASCO-${o.id}-DEV`);

  /* Las checadas del día (8 h cada quien) y el reparto de esas horas a la orden, centro por centro */
  for (const p of PERSONAS) {
    for (const [tipo, hora] of [['ENTRADA', '07:00'], ['SALIDA', '15:00']]) {
      await query(
        `INSERT INTO checador_evento (company_id, empleado_id, tipo, ts)
         VALUES ($1,$2,$3,($4::date + $5::time)::timestamp AT TIME ZONE 'America/Mexico_City')`,
        [companyId, emp[p.codigo], tipo, DIA, hora]);
    }
  }
  for (const c of CENTROS) {
    const rep: any = await proponerReparto(companyId, userId, { centroId: cen[c.codigo], desde: DIA, hasta: DIA, notas: 'Ejemplo del frasco' });
    await aplicarReparto(companyId, userId, rep.id);
  }
  lineas.push(`Checadas de ${PERSONAS.length} personas (07:00 a 15:00) y reparto de sus horas a la orden en los ${CENTROS.length} centros.`);

  const cierre: any = await cerrarOrden(companyId, userId, email, o.id, {
    buenas: String(FABRICACION.buenasAlCierre), merma: String(FABRICACION.merma),
    subproductos: [{ productId: prod[RECUPERABLE.sku], cantidad: String(FABRICACION.calcinInterno) }],
    claveEvento: `FRASCO-${o.id}-CIERRE`,
  } as any);
  const folio = (await query<any>(`SELECT folio FROM ordenes_produccion WHERE id = $1`, [o.id])).rows[0].folio;
  lineas.push(`Orden ${folio}: ${(FABRICACION.entregaParcial + FABRICACION.buenasAlCierre).toLocaleString('es-MX')} buenas, `
    + `${FABRICACION.merma.toLocaleString('es-MX')} de merma, ${FABRICACION.calcinInterno} kg de calcín interno — CERRADA. `
    + `Póliza: ${cierre?.poliza?.estado || '?'}${cierre?.poliza?.faltan?.length ? ` (faltan ${cierre.poliza.faltan.join(', ')})` : ''}.`);

  return { lineas, ordenId: o.id, folio, dia: DIA, manoObra: mo, cierre };
}

/**
 * Checadas de práctica para los 8 trabajadores del ejemplo, un día (07:00 a 15:00).
 *
 * Los trabajadores de la demo no tienen rostro enrolado, así que nadie puede checarlos en el
 * kiosco; sin checadas, el reparto de mano de obra sale en cero. Esto las pone, SÓLO en la
 * empresa demo (lo valida quien llama). No pone checadas en días futuros ni duplica: si una
 * persona ya tiene checadas ese día, la salta.
 */
export async function checadasDemo(companyId: string, fecha?: string) {
  const hoy = (await query<any>(
    `SELECT TO_CHAR((NOW() AT TIME ZONE 'America/Mexico_City')::date, 'YYYY-MM-DD') AS hoy`)).rows[0].hoy as string;
  const dia = fecha || hoy;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || Number.isNaN(Date.parse(dia))) {
    throw new ValidationError(`La fecha va como AAAA-MM-DD (por ejemplo ${hoy}).`);
  }
  if (dia > hoy) throw new ValidationError(`${dia} todavía no llega: no se checa a futuro.`);
  const emp = (await query<any>(
    `SELECT id, num_empleado, nombre, apellido_pat FROM nomina_empleados
      WHERE company_id = $1 AND num_empleado = ANY($2::text[]) ORDER BY num_empleado`,
    [companyId, PERSONAS.map((p) => p.codigo)])).rows;
  if (!emp.length) throw new ValidationError('Esta empresa no tiene los trabajadores del ejemplo: corre primero el modo frasco.');
  const puestas: string[] = [];
  const saltadas: string[] = [];
  for (const e of emp) {
    const ya = (await query<any>(
      `SELECT 1 FROM checador_evento
        WHERE company_id = $1 AND empleado_id = $2
          AND (ts AT TIME ZONE 'America/Mexico_City')::date = $3::date LIMIT 1`, [companyId, e.id, dia])).rows.length;
    if (ya) { saltadas.push(`${e.nombre} ${e.apellido_pat}`); continue; }
    for (const [tipo, hora] of [['ENTRADA', '07:00'], ['SALIDA', '15:00']]) {
      await query(
        `INSERT INTO checador_evento (company_id, empleado_id, tipo, ts)
         VALUES ($1,$2,$3,($4::date + $5::time)::timestamp AT TIME ZONE 'America/Mexico_City')`,
        [companyId, e.id, tipo, dia, hora]);
    }
    puestas.push(`${e.nombre} ${e.apellido_pat}`);
  }
  const [a, m, d] = dia.split('-');
  return { dia: `${d}/${m}/${a}`, esHoy: dia === hoy, puestas, saltadas };
}
