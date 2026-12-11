/*
 * crear-usuario-demo.js — crea (o resetea) la cuenta de DEMOSTRACIÓN
 * `demofac@demo.com`, copiando los permisos de un usuario que ya existe.
 *
 * PARA QUÉ. Enseñar el sistema en una presentación sin tocar la cuenta ni los
 * datos de un cliente real. La cuenta vive en su PROPIA empresa y en ambiente
 * de PRUEBAS: nada de lo que se haga en la demo se mezcla con la operación de
 * nadie ni toca el PAC de producción.
 *
 * NO SE COBRA porque su RFC está en `RFCS_SIN_COBRO`
 * (modules/billing/facturacion-usuarios.service.ts). Si corres el script con
 * otro DEMO_RFC, agrégalo ahí o la demo entrará en el corte del día 30: el
 * script te avisa al final si el RFC no está en esa lista.
 *
 * QUÉ COPIA, Y QUÉ NO.
 *   SÍ: rol, grupo de trabajo, módulos extra, módulos denegados y la lista de
 *       módulos habilitados de la empresa del usuario de referencia. Eso es lo
 *       que determina qué ve y qué puede hacer al entrar.
 *   NO: sus datos. La empresa demo nace VACÍA — sin clientes, sin productos,
 *       sin facturas, sin nómina. Copiar los datos de un cliente a una cuenta
 *       de demostración sería enseñar su información a terceros.
 *
 * ── LEE ESTO ANTES DE USARLO PARA TIMBRAR ──────────────────────────────────
 * El RFC XAXX010101000 es el GENÉRICO de «público en general», y sirve como
 * RECEPTOR, no como EMISOR. Una empresa con ese RFC **no puede timbrar**: no
 * existe CSD a su nombre y el PAC rechaza el comprobante, también en su
 * ambiente de pruebas. Para enseñar pantallas, capturas y reportes va perfecto;
 * si en la demo necesitas timbrar de verdad, corre el script con
 * DEMO_RFC=<un RFC de pruebas con CSD> y carga su certificado.
 * ───────────────────────────────────────────────────────────────────────────
 *
 * DÓNDE SE CORRE: en el **Web Shell de Render** del servicio backend, que es
 * donde vive DATABASE_URL y donde está el usuario de referencia. Es idempotente:
 * si la cuenta ya existe, actualiza su contraseña y sus permisos — sirve para
 * RESETEAR la clave antes de cada presentación.
 *
 * LA CONTRASEÑA se genera sola, fuerte, y se imprime UNA VEZ en la consola
 * donde corres el script. No se guarda en ningún archivo ni se manda por
 * correo: cópiala de ahí. Si la pierdes, vuelve a correr el script.
 *
 * Variables (todas opcionales):
 *   DEMO_MODELO      correo del usuario a copiar   (def: Cesar@prokinsport.com)
 *   DEMO_EMAIL       correo de la cuenta demo      (def: demofac@demo.com)
 *   DEMO_RFC         RFC de la empresa demo        (def: XAXX010101000)
 *   DEMO_EMPRESA     nombre de la empresa demo     (def: «DEMOSTRACIÓN GDM NEXO»)
 *   DEMO_PASSWORD    contraseña a fijar            (def: una generada al azar)
 *   DEMO_FORZAR_CAMBIO  'true' → pide cambiarla al entrar (def: false, para la demo)
 *
 * GUÍA COMPLETA: docs/CUENTA_DEMOSTRACION.md (límites, qué hacer si al entrar
 * sale «Activa tu empresa», y por qué no se usa `billing_exempt`).
 *
 * Uso normal — el Web Shell de Render abre YA dentro de backend/, así que la
 * ruta va sin ese prefijo:
 *   node scripts/crear-usuario-demo.js
 *
 * Copiando a otro usuario:
 *   DEMO_MODELO=otro@cliente.com node scripts/crear-usuario-demo.js
 */
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');

const MODELO   = (process.env.DEMO_MODELO || 'Cesar@prokinsport.com').trim();
const EMAIL    = (process.env.DEMO_EMAIL || 'demofac@demo.com').trim().toLowerCase();
const RFC      = (process.env.DEMO_RFC || 'XAXX010101000').trim().toUpperCase();
const EMPRESA  = (process.env.DEMO_EMPRESA || 'DEMOSTRACIÓN GDM NEXO').trim();
const FORZAR   = (process.env.DEMO_FORZAR_CAMBIO || '').trim().toLowerCase() === 'true';

/* Copia de RFCS_SIN_COBRO (facturacion-usuarios.service.ts) para poder avisar.
 * Si allá se agrega uno, agrégalo aquí: es sólo para el aviso, no decide nada. */
const SIN_COBRO = ['GHC1707275Y0', 'AABA020418BW2', 'LOGJ9010071V0',
                   'IAGD860819MP3', 'VIGE6601128E1', 'XAXX010101000'];

/** Contraseña legible pero fuerte: 4 bloques de 4 del alfabeto sin ambiguos.
 *  Se evitan O/0, l/1/I: en una presentación se teclea a la vista de todos y
 *  un carácter confundible cuesta el momento. */
function claveProvisional() {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const n = 16;
  const bytes = crypto.randomBytes(n);
  let s = '';
  for (let i = 0; i < n; i++) {
    if (i && i % 4 === 0) s += '-';
    s += abc[bytes[i] % abc.length];
  }
  return s;
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Falta DATABASE_URL. Córrelo en el Web Shell de Render del backend.');
  const pool = new Pool({
    connectionString: url,
    ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
  });

  try {
    /* ── 1. El usuario que se copia ── */
    const m = await pool.query(
      `SELECT u.id, u.email, u.role, u.work_group, u.extra_modules, u.denied_modules,
              u.company_id, c.modulos_habilitados, c.business_name
         FROM users u
         LEFT JOIN companies c ON c.id = u.company_id
        WHERE LOWER(u.email) = LOWER($1) AND u.deleted_at IS NULL
        LIMIT 1`, [MODELO]);
    if (!m.rows.length) {
      throw new Error(
        `No existe el usuario de referencia ${MODELO}. ` +
        `Revisa el correo, o pasa otro con DEMO_MODELO=<correo>.`);
    }
    const modelo = m.rows[0];
    console.log(`Copiando permisos de ${modelo.email}:`);
    console.log(`   rol              : ${modelo.role}`);
    console.log(`   grupo de trabajo : ${modelo.work_group || '(ninguno → ADMIN_ALL)'}`);
    console.log(`   módulos extra    : ${(modelo.extra_modules || []).join(', ') || '(ninguno)'}`);
    console.log(`   módulos negados  : ${(modelo.denied_modules || []).join(', ') || '(ninguno)'}`);
    console.log(`   módulos de su empresa: ${(modelo.modulos_habilitados || []).join(', ') || '(todos)'}`);
    console.log('   NOTA: se copian los PERMISOS, no los datos. La empresa demo nace vacía.\n');

    /* ── 2. La empresa demo ── */
    const ex = await pool.query('SELECT id, business_name FROM companies WHERE UPPER(rfc) = $1 LIMIT 1', [RFC]);
    let companyId;
    if (ex.rows.length) {
      companyId = ex.rows[0].id;
      await pool.query(
        `UPDATE companies
            SET modulos_habilitados = $2,
                timbrado_ambiente   = 'PRUEBAS',
                is_active           = TRUE
          WHERE id = $1`,
        [companyId, modelo.modulos_habilitados]);
      console.log(`Empresa demo que YA existía: ${ex.rows[0].business_name} (${RFC}) — actualizada.`);
    } else {
      const ins = await pool.query(
        /* timbrado_ambiente 'PRUEBAS': nunca toca el PAC de producción.
         *
         * NO se pone `billing_exempt`: un CHECK de la base lo reserva a dos RFC
         * del grupo, y esa puerta no se abre desde aquí. Que la demo no se
         * cobre se resuelve donde corresponde: RFCS_SIN_COBRO, en
         * modules/billing/facturacion-usuarios.service.ts, la lista hecha para
         * «ambientes de prueba / dueño / demo». */
        `INSERT INTO companies (rfc, business_name, modulos_habilitados,
                                timbrado_ambiente, is_active)
         VALUES ($1, $2, $3, 'PRUEBAS', TRUE)
         RETURNING id`,
        [RFC, EMPRESA, modelo.modulos_habilitados]);
      companyId = ins.rows[0].id;
      console.log(`Empresa demo creada: ${EMPRESA} (${RFC}) — ambiente PRUEBAS.`);
    }

    /* ── 3. Abrirle los módulos ──────────────────────────────────────────
     * NEXO bloquea las empresas NUEVAS hasta que firman el contrato: al entrar
     * sólo se ve «Activa tu empresa» y ni un módulo. La demo no puede firmarlo
     * —firmar exige la e.firma del propio RFC y XAXX010101000 no tiene—, así
     * que sin esto la cuenta no sirve para enseñar nada.
     *
     * La puerta se abre cuando la empresa «ya opera», y eso se mide por tener
     * facturas O catálogo contable. Se le siembra el CATÁLOGO, que es el alta
     * normal de cualquier empresa y además le da algo real que enseñar. NO se
     * le inventan facturas: eso sí sería simular operación. */
    const cat = await pool.query('SELECT COUNT(*)::int AS n FROM accounting_accounts WHERE company_id = $1', [companyId]);
    if (cat.rows[0].n > 0) {
      console.log(`La empresa demo ya tenía catálogo (${cat.rows[0].n} cuentas) — los módulos están abiertos.`);
    } else {
      /* Se siembra con SQL propio y no llamando a `activarContabilidad` de
       * dist/: requerir ese módulo arrastra el arranque de la app (config,
       * JWT, pools) y el script se queda colgado.
       *
       * FUENTE DE VERDAD: `sembrarCatalogoSat` en
       * modules/accounting/catalogo.service.ts. Si allá cambian las columnas o
       * las reglas de abajo, cámbialas aquí. Son las mismas a propósito:
       * un catálogo a medias en una demostración se nota.
       *
       * Las cuentas que EXIGEN TERCERO: sin tercero, «105 Clientes» es un
       * saldo que no se puede cobrar —se sabe cuánto, no a quién—. */
      const CON_TERCERO = ['105', '106', '107', '120', '186', '201', '205', '206', '251'];
      const sat = await pool.query(
        `SELECT codigo, padre, nombre, nivel, tipo, naturaleza, nif_norma
           FROM sat_codigos_agrupadores WHERE nivel <= 2 ORDER BY nivel, codigo`);
      if (!sat.rows.length) {
        console.log('\nAVISO: el catálogo del SAT no está sembrado en esta base, así que la');
        console.log('empresa demo se queda SIN catálogo. Al entrar verá «Activa tu empresa»');
        console.log('y ningún módulo, porque NEXO bloquea a las empresas nuevas hasta que');
        console.log('firman el contrato — y la demo no puede firmarlo: firmar exige la');
        console.log('e.firma del propio RFC. Corre «npm run contabilidad:sembrar» y repite.');
      } else {
        const idPorCodigo = new Map();
        let n = 0;
        for (const c of sat.rows) {
          const parentId = c.padre ? (idPorCodigo.get(c.padre) ?? null) : null;
          /* Complementaria = naturaleza CONTRARIA a la que implica su tipo:
           * corrige el rubro en vez de sumarle (una depreciación acumulada,
           * una devolución sobre ventas). */
          const complementaria =
            (['ACTIVO', 'COSTO', 'GASTO', 'RIF'].includes(c.tipo) && c.naturaleza === 'ACREEDORA') ||
            (['PASIVO', 'CAPITAL', 'INGRESO'].includes(c.tipo) && c.naturaleza === 'DEUDORA');
          const r = await pool.query(
            `INSERT INTO accounting_accounts
               (company_id, parent_id, codigo, nombre, codigo_agrupador,
                tipo, naturaleza, es_complementaria, nif_norma, nivel,
                permite_movimientos, requiere_tercero)
             VALUES ($1,$2,$3,$4,$3,$5,$6,$7,$8,$9,$10,$11)
             ON CONFLICT (company_id, codigo) DO NOTHING
             RETURNING id`,
            [companyId, parentId, c.codigo, c.nombre, c.tipo, c.naturaleza,
             complementaria, c.nif_norma, c.nivel,
             c.nivel !== 1,                                   // nivel 1 agrupa, no recibe movimientos
             CON_TERCERO.includes(String(c.codigo).split('.')[0])]);
          if (r.rows.length) { idPorCodigo.set(c.codigo, r.rows[0].id); n++; }
        }
        console.log(`Catálogo de cuentas sembrado (${n} cuentas) — con esto se abren los módulos.`);
        /* Esto siembra el CATÁLOGO, que es lo que abre la puerta. La activación
         * completa de contabilidad —ejercicio, periodos, ajustes de la empresa—
         * se hace desde la pantalla de Contabilidad, ya dentro. Para enseñar el
         * sistema no hace falta; para llevar contabilidad en la demo, sí. */
        console.log('   (Para llevar contabilidad en la demo, actívala desde Contabilidad ya dentro.)');
      }
    }

    /* ── 4. La cuenta ── */
    const pass = process.env.DEMO_PASSWORD || claveProvisional();
    if (pass.length < 8) throw new Error('DEMO_PASSWORD debe tener al menos 8 caracteres.');
    const hash = await bcrypt.hash(pass, 10);

    const yaEsta = await pool.query('SELECT id FROM users WHERE LOWER(email) = LOWER($1)', [EMAIL]);
    if (yaEsta.rows.length) {
      await pool.query(
        `UPDATE users
            SET password_hash = $2, role = $3, work_group = $4,
                extra_modules = $5, denied_modules = $6, company_id = $7,
                is_active = TRUE, deleted_at = NULL, disabled_at = NULL,
                failed_login_attempts = 0, locked_until = NULL,
                password_change_required = $8, updated_at = NOW()
          WHERE id = $1`,
        [yaEsta.rows[0].id, hash, modelo.role, modelo.work_group,
         modelo.extra_modules, modelo.denied_modules, companyId, FORZAR]);
      console.log(`Cuenta demo que YA existía: ${EMAIL} — contraseña y permisos actualizados.`);
    } else {
      await pool.query(
        `INSERT INTO users (email, password_hash, first_name, last_name, role, work_group,
                            extra_modules, denied_modules, company_id, is_active,
                            password_change_required)
         VALUES ($1, $2, 'Demostración', 'GDM NEXO', $3, $4, $5, $6, $7, TRUE, $8)`,
        [EMAIL, hash, modelo.role, modelo.work_group,
         modelo.extra_modules, modelo.denied_modules, companyId, FORZAR]);
      console.log(`Cuenta demo creada: ${EMAIL}`);
    }

    console.log('\n──────────────────────────────────────────────');
    console.log(`  usuario     : ${EMAIL}`);
    console.log(`  contraseña  : ${pass}`);
    console.log('──────────────────────────────────────────────');
    console.log('  Cópiala AHORA: no se guarda en ningún lado.');
    console.log('  Si la pierdes, vuelve a correr este script.');
    if (!FORZAR) console.log('  (No pide cambiarla al entrar, para que la demo sea de un clic.)');
    if (!SIN_COBRO.includes(RFC)) {
      console.log(`\n  OJO: el RFC ${RFC} NO está en RFCS_SIN_COBRO, así que esta empresa`);
      console.log('  SÍ entrará en la facturación del día 30. Agrégalo en');
      console.log('  backend/src/modules/billing/facturacion-usuarios.service.ts si es una demo.');
    }
    if (RFC === 'XAXX010101000') {
      console.log('\n  OJO: XAXX010101000 es el RFC genérico de público en general.');
      console.log('  Sirve para enseñar pantallas, pero esa empresa NO PUEDE TIMBRAR:');
      console.log('  no hay CSD a su nombre y el PAC lo rechaza, también en pruebas.');
      console.log('  Si la demo necesita timbrar, corre el script con DEMO_RFC=<RFC de pruebas con CSD>.');
    }
  } finally {
    await pool.end();
  }
}

main().catch((e) => { console.error('\nError:', e.message); process.exit(1); });
