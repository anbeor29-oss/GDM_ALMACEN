/**
 * subsidio-de-mas — en qué recibos el subsidio al empleo se sumó al neto.
 *
 * QUÉ PASÓ
 * Hasta el 28/12/2026 NEXO restaba el subsidio del ISR y además lo sumaba al neto: el
 * trabajador lo recibía dos veces. Desde el decreto del 01/05/2024 (artículo segundo,
 * segundo párrafo) sólo baja el ISR; no se entrega nada. Ver ERRORES #214.
 *
 * QUÉ HACE
 * Sólo LEE. Por empresa y periodo dice a cuánta gente le salió de más y cuánto. Un recibo
 * cerrado y sin timbrar de esta lista ya no se puede timbrar: su total no coincide con
 * percepciones menos deducciones. No cambia nada; qué hacer con lo pagado de más es
 * decisión de la empresa y su contador.
 *
 * USO (shell de Render, que abre ya dentro de backend/):
 *   node scripts/subsidio-de-mas.js            por periodo
 *   node scripts/subsidio-de-mas.js detalle    además, trabajador por trabajador
 */

const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: /render\.com|amazonaws|neon\.tech/.test(process.env.DATABASE_URL || '')
    ? { rejectUnauthorized: false } : undefined,
});

const mx = (n) => Number(n).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

(async () => {
  const { rows } = await pool.query(
    `SELECT c.business_name AS empresa, r.periodo_id,
            p.tipo || ' ' || p.anio || '-' || p.numero || COALESCE(' ' || p.concepto, '') AS periodo,
            TO_CHAR(p.fecha_pago, 'DD/MM/YYYY') AS pago,
            r.num_empleado, r.nombre, r.uuid IS NOT NULL AS timbrado, r.pagado_mov_id IS NOT NULL AS pagado,
            r.total_otros_pagos AS de_mas, r.neto
       FROM nomina_recibos r
       JOIN companies c ON c.id = r.company_id
       JOIN nomina_periodos p ON p.id = r.periodo_id
      WHERE r.origen = 'NEXO' AND r.total_otros_pagos > 0
      ORDER BY c.business_name, p.fecha_pago, r.num_empleado`);

  if (rows.length === 0) {
    console.log('Ningún recibo de NEXO trae el subsidio sumado al neto. No hay nada que revisar.');
    return;
  }

  const periodos = new Map();
  for (const x of rows) {
    const p = periodos.get(x.periodo_id) || { ...x, gente: 0, timbrados: 0, pagados: 0, total: 0 };
    p.gente++; p.timbrados += x.timbrado ? 1 : 0; p.pagados += x.pagado ? 1 : 0; p.total += Number(x.de_mas);
    periodos.set(x.periodo_id, p);
  }
  console.log(['EMPRESA', 'PERIODO', 'PAGO', 'TRABAJADORES', 'TIMBRADOS', 'PAGADOS EN BANCOS', 'DE MÁS'].join(' | '));
  for (const p of periodos.values()) {
    console.log([p.empresa, p.periodo, p.pago, p.gente, p.timbrados, p.pagados, mx(p.total)].join(' | '));
  }
  console.log(`\nEn total: ${rows.length} recibos, $${mx(rows.reduce((a, x) => a + Number(x.de_mas), 0))} de más.`);

  if (process.argv[2] === 'detalle') {
    console.log(`\n${['EMPRESA', 'PERIODO', 'TRABAJADOR', 'TIMBRADO', 'NETO DEL RECIBO', 'DE MÁS', 'NETO CORRECTO'].join(' | ')}`);
    for (const x of rows) {
      console.log([x.empresa, x.periodo, `${x.num_empleado} ${x.nombre}`, x.timbrado ? 'sí' : 'no',
        mx(x.neto), mx(x.de_mas), mx(Number(x.neto) - Number(x.de_mas))].join(' | '));
    }
  }
  console.log('\nNada se cambió.');
})().catch((e) => {
  console.error('No se pudo revisar:', e.message);
  process.exitCode = 1;
}).finally(() => pool.end());
