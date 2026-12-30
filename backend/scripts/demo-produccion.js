/*
 * demo-produccion.js — empresa y usuario de DEMOSTRACIÓN para aprender Producción.
 *
 * DÓNDE SE CORRE: en el Web Shell de Render del backend de DESARROLLO (rama main),
 * ya desplegado (usa los servicios compilados de dist/). El Web Shell abre YA dentro
 * de backend/, por eso la ruta va sin ese prefijo.
 *
 *   node scripts/demo-produccion.js crear
 *       Empresa «DEMO PRODUCCIÓN GDM NEXO» (RFC inventado DPR261229AB1, ambiente
 *       PRUEBAS, sin cobro), catálogo SAT + ejercicio, usuario demoprod@demo.com
 *       (ADMIN de la demo: todo Producción, con costos), las 11 cuentas de
 *       Producción asignadas, almacén «Planta (demo)», harina y azúcar con
 *       existencia y el paquete de galletas como producto terminado.
 *       Idempotente: correrlo otra vez RESETEA la contraseña y completa lo que falte.
 *
 *   node scripts/demo-produccion.js plantilla
 *       Guarda como PLANTILLA (para todas las empresas) las 11 cuentas tal como
 *       las dejaste en la demo. No borra nada.
 *
 *   CONFIRMAR=BORRAR node scripts/demo-produccion.js borrar
 *       Guarda la plantilla y BORRA la empresa demo con todo lo suyo (órdenes,
 *       pólizas, kardex) y el usuario. No tiene vuelta atrás. Se niega si la empresa
 *       no es la demo, si tiene otros usuarios o si timbró algo.
 *       SIN_PLANTILLA=1 borra sin guardar la plantilla.
 *
 *   CONFIRMAR=VACIAR node scripts/demo-produccion.js frasco
 *       VACÍA la demo (guarda la plantilla, la quita y la vuelve a crear limpia, con el
 *       MISMO usuario y la MISMA contraseña) y carga el EJEMPLO COMPLETO del frasco:
 *       almacenes, materias primas, energía, máquinas, trabajadores con salario mínimo
 *       2027 y cuotas IMSS 2027, receta autorizada y la orden de 100,000 frascos
 *       fabricada y cerrada con su póliza. Pasos: docs/PASOS_FRASCO_100MIL.xlsx
 *
 *   node scripts/demo-produccion.js checadas [AAAA-MM-DD]
 *       Pone las checadas (07:00 a 15:00) de los 8 trabajadores del ejemplo en ese día
 *       (hoy si no se da fecha). Sólo en la empresa demo; no duplica ni checa a futuro.
 *       El reparto de esas horas se hace en Producción → Mano de obra al DÍA SIGUIENTE.
 *
 * LA CONTRASEÑA se genera sola y se imprime UNA VEZ aquí. No se guarda en ningún
 * archivo. Si la pierdes, corre «crear» otra vez.
 *
 * Variables opcionales: DEMO_RFC, DEMO_EMAIL, DEMO_PASSWORD (mínimo 10).
 * Guía paso a paso: docs/DEMO_PRODUCCION.md
 */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

function claveProvisional() {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const b = crypto.randomBytes(16);
  let s = '';
  for (let i = 0; i < 16; i++) { if (i && i % 4 === 0) s += '-'; s += abc[b[i] % abc.length]; }
  return s;
}

async function main() {
  const modo = (process.argv[2] || '').toLowerCase();
  if (!['crear', 'plantilla', 'borrar', 'frasco', 'checadas'].includes(modo)) {
    console.log('Uso: node scripts/demo-produccion.js crear | plantilla | borrar | frasco | checadas [AAAA-MM-DD]   (ver el encabezado del archivo)');
    process.exitCode = 1;
    return;
  }
  if (!process.env.DATABASE_URL && !process.env.DB_HOST) throw new Error('Falta DATABASE_URL: córrelo en el Web Shell de Render.');
  const base = process.env.DEMO_DIST || '../dist';
  const demo = require(`${base}/modules/produccion/demo-produccion.service`);
  const plantillas = require(`${base}/modules/accounting/plantillas-cuentas.service`);
  const { closePool } = require(`${base}/config/database`);
  const rfc = process.env.DEMO_RFC || demo.DEMO_RFC;
  const email = process.env.DEMO_EMAIL || demo.DEMO_EMAIL;
  try {
    if (modo === 'crear') {
      const pass = process.env.DEMO_PASSWORD || claveProvisional();
      if (pass.length < 10) throw new Error('DEMO_PASSWORD debe tener al menos 10 caracteres.');
      const r = await demo.crearDemo({ rfc, email, passwordHash: await bcrypt.hash(pass, 10) });
      r.lineas.forEach((l) => console.log(' · ' + l));
      r.avisos.forEach((a) => console.log(' ! ' + a));
      console.log('\n──────────────────────────────────────────────');
      console.log(`  usuario     : ${r.email}`);
      console.log(`  contraseña  : ${pass}`);
      console.log('──────────────────────────────────────────────');
      console.log('  Cópiala AHORA: no se guarda en ningún lado.');
      console.log('  Siguiente: docs/DEMO_PRODUCCION.md (recetas, órdenes, cierre y póliza).');
    } else if (modo === 'frasco') {
      if (process.env.CONFIRMAR !== 'VACIAR') {
        throw new Error('Esto VACÍA la demo antes de cargar el frasco. Escribe: CONFIRMAR=VACIAR node scripts/demo-produccion.js frasco');
      }
      let pass = null;
      let hash = process.env.DEMO_PASSWORD ? null : await demo.hashDelUsuarioDemo(rfc, email);
      if (!hash) {
        pass = process.env.DEMO_PASSWORD || claveProvisional();
        if (pass.length < 10) throw new Error('DEMO_PASSWORD debe tener al menos 10 caracteres.');
        hash = await bcrypt.hash(pass, 10);
      }
      const r = await demo.vaciarYCargarFrasco({ rfc, email, passwordHash: hash });
      r.lineas.forEach((l) => console.log(' · ' + l));
      r.avisos.forEach((a) => console.log(' ! ' + a));
      const mo = r.frasco.manoObra;
      console.log('');
      console.log(`  Mano de obra: salario mínimo 2027 $${mo.salarioMinimo}/día -> $${mo.costoHora} por hora trabajada (con prestaciones y cuotas).`);
      console.log('──────────────────────────────────────────────');
      console.log(`  usuario     : ${r.email}`);
      console.log(pass ? `  contraseña  : ${pass}   (nueva: cópiala AHORA)` : '  contraseña  : la MISMA que ya tenías');
      console.log('──────────────────────────────────────────────');
      console.log('  Sal y vuelve a entrar al sistema (la empresa se volvió a crear).');
      console.log('  Pasos uno a uno: docs/PASOS_FRASCO_100MIL.xlsx');
    } else if (modo === 'checadas') {
      const e = await demo.empresaDemo(rfc);
      if (!e) throw new Error(`No hay empresa demo con RFC ${rfc}.`);
      if (!String(e.business_name || '').toUpperCase().startsWith('DEMO PRODUCCI')) {
        throw new Error(`${rfc} no es la empresa demo (${e.business_name}): no se le ponen checadas de práctica.`);
      }
      const fr = require(`${base}/modules/produccion/demo-frasco.service`);
      const r = await fr.checadasDemo(e.id, process.argv[3]);
      if (r.puestas.length) console.log(` · Checadas del ${r.dia} (07:00 a 15:00): ${r.puestas.join(', ')}.`);
      if (r.saltadas.length) console.log(` · Ya tenían checadas ese día (no se tocaron): ${r.saltadas.join(', ')}.`);
      console.log(r.esHoy
        ? `  El reparto de estas horas se hace MAÑANA en Producción → Mano de obra (desde y hasta ${r.dia}).`
        : `  Ya puedes repartirlas en Producción → Mano de obra (desde y hasta ${r.dia}).`);
    } else if (modo === 'plantilla') {
      const e = await demo.empresaDemo(rfc);
      if (!e) throw new Error(`No hay empresa demo con RFC ${rfc}.`);
      const g = await plantillas.guardarPlantilla(e.id, 'PRODUCCION', null);
      console.log(` · Plantilla de Producción guardada desde ${rfc}: ${g.renglones} cuenta(s).`);
      if (g.faltan.length) console.log(` ! No lleva (sin cuenta en la demo): ${g.faltan.join(', ')}`);
    } else {
      if (process.env.CONFIRMAR !== 'BORRAR') {
        throw new Error('Para borrar la demo escribe: CONFIRMAR=BORRAR node scripts/demo-produccion.js borrar   (no tiene vuelta atrás)');
      }
      const r = await demo.borrarDemo({ rfc, email, sinPlantilla: process.env.SIN_PLANTILLA === '1' });
      r.lineas.forEach((l) => console.log(' · ' + l));
      r.avisos.forEach((a) => console.log(' ! ' + a));
    }
  } finally {
    await closePool();
  }
}

main().catch((e) => { console.error('\nError:', e.message); process.exitCode = 1; });
