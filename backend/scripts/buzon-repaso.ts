/**
 * DISPARA EL REPASO DEL BUZÓN A MANO, sin esperar al lunes.
 *
 * Hace exactamente lo mismo que el cron de los lunes a las 06:00, y en el
 * mismo orden:
 *
 *   1. `sincronizar`      — los títulos: qué hay en el buzón.
 *   2. `bajarPendientes`  — el CONTENIDO: los PDF de requerimientos,
 *                           notificaciones y (desde el 17/12/2026) también
 *                           comunicados.
 *
 * POR QUÉ EXISTE. La pantalla sabe disparar el paso 1 —hay un botón—, pero el
 * paso 2 sólo ocurría dentro del cron. Para saber si el contenido baja bien
 * había que esperar al lunes y mirar los logs, y si algo fallaba, esperar otra
 * semana. Un ciclo de prueba de siete días no es un ciclo de prueba.
 *
 * Imprime lo mismo que el cron escribe en el log, para que lo que se vea aquí
 * sea reconocible allí.
 *
 * USO (en el Web Shell de Render, que abre ya dentro de `backend/`):
 *
 *     npx ts-node scripts/buzon-repaso.ts            → todas las empresas
 *     npx ts-node scripts/buzon-repaso.ts XAXX010101000   → sólo ese RFC
 *
 * NO escribe nada que el cron no fuera a escribir: guarda los mismos
 * documentos en las mismas filas. Correrlo dos veces no duplica nada, porque
 * lo que ya tiene documento se salta.
 */
import * as dotenv from 'dotenv';
import * as path from 'path';
dotenv.config({ path: path.resolve(__dirname, '../.env') });

import { query } from '../src/config/database';
import { sincronizar, bajarPendientes } from '../src/modules/satgo/buzon-sync.service';

async function main() {
  const rfcPedido = (process.argv[2] || '').trim().toUpperCase();

  /* Las mismas empresas que mira el cron: con e.firma guardada y vigente. El
   * cron las saca de su propia consulta; aquí se pide lo mismo y se avisa si
   * no hay ninguna, que es el motivo más común de «no pasó nada». */
  const empresas = (await query<any>(
    `SELECT c.id, c.rfc, c.business_name
       FROM companies c
      WHERE c.deleted_at IS NULL
        ${rfcPedido ? 'AND UPPER(c.rfc) = $1' : ''}
      ORDER BY c.rfc`,
    rfcPedido ? [rfcPedido] : [])).rows;

  if (!empresas.length) {
    console.log(rfcPedido
      ? `No hay ninguna empresa con RFC ${rfcPedido}.`
      : 'No hay empresas.');
    return;
  }

  console.log(`Repaso del buzón: ${empresas.length} empresa(s).\n`);

  let totalNuevos = 0, totalDocs = 0, totalSinPdf = 0, totalPendientes = 0;

  for (const e of empresas) {
    console.log(`── ${e.rfc} · ${e.business_name}`);
    try {
      const r = await sincronizar(e.id);

      if (!r.conectado) {
        /* Sin e.firma no se puede preguntar. No es un error del repaso: es que
         * esa empresa no tiene con qué entrar al portal. */
        console.log(`   sin conexión: ${(r as any).motivo}\n`);
        continue;
      }

      console.log(`   títulos: ${r.nuevos} nuevo(s), ${r.actualizados} ya estaban.`);
      totalNuevos += r.nuevos;

      /* El contenido va aparte y su error se atrapa por separado, igual que en
       * el cron: que no baje un PDF no puede tirar el repaso de los títulos,
       * que es lo que avisa de que hay un requerimiento esperando. */
      try {
        const d = await bajarPendientes(e.id);
        console.log(
          `   contenido: ${d.bajados} bajado(s), ${d.sinDocumento} sin PDF, ` +
          `${d.pendientes} pendiente(s).`);
        for (const aviso of d.avisos) console.log(`   aviso: ${aviso}`);
        totalDocs += d.bajados;
        totalSinPdf += d.sinDocumento;
        totalPendientes += d.pendientes;
      } catch (err: any) {
        console.log(`   contenido: FALLÓ — ${err?.message || err}`);
      }
    } catch (err: any) {
      console.log(`   FALLÓ — ${err?.message || err}`);
    }
    console.log('');
  }

  console.log('─────────────────────────────────────────');
  console.log(`Títulos nuevos:      ${totalNuevos}`);
  console.log(`Documentos bajados:  ${totalDocs}`);
  console.log(`Sin PDF:             ${totalSinPdf}`);
  console.log(`Pendientes:          ${totalPendientes}`);
  if (totalPendientes) {
    console.log('\nLos pendientes entran en la siguiente corrida: el tope por');
    console.log('corrida existe para que esto termine, no para dejarlo a medias.');
  }
}

main()
  .then(() => process.exit(0))
  .catch((e) => { console.error(e); process.exit(1); });
