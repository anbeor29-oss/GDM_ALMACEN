/**
 * ENSAYO DEL EJERCICIO 2027 CONTRA POSTGRES.
 *
 * Las pruebas de `isr-2027.test.ts` construyen el `Ejercicio` a mano, así que
 * nunca pasan por `cargar()` — y ahí vive la línea que decide si la marca de
 * «presunta» llega o se pierde. Un sabotaje que la ponía en `false` no tumbaba
 * ninguna prueba (ERRORES #136: las fixtures escritas a mano no prueban lo que
 * devuelve el driver; `presunta` llega de Postgres como boolean, y eso sólo se
 * ve preguntándole a Postgres).
 *
 * Esto carga el ejercicio de verdad, comprueba que 2027 es idéntico a 2026 al
 * centavo, que la marca llega, que el aviso sale primero y que el cálculo da lo
 * mismo. No escribe nada: sólo lee.
 */
import * as dotenv from 'dotenv'; import * as path from 'path';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
import { query, pool } from '../../src/config/database';
import { cargar, revisar } from '../../src/modules/nomina/ejercicios.service';
import { calcularIsr } from '../../src/modules/nomina/motor';

let malas = 0;
const ok = (b: boolean, t: string) => { if (!b) malas++; console.log(`  ${b ? 'OK  ' : '*** '} ${t}`); };

(async () => {
  console.log('\n--- 1. las tarifas de 2027 son las de 2026, al centavo ---');
  const dif = (await query<any>(
    `SELECT count(*)::int n FROM (
       SELECT periodicidad,renglon,limite_inferior,limite_superior,cuota_fija,porcentaje
         FROM nomina_tarifa_isr WHERE anio=2026
       EXCEPT
       SELECT periodicidad,renglon,limite_inferior,limite_superior,cuota_fija,porcentaje
         FROM nomina_tarifa_isr WHERE anio=2027) d`)).rows[0].n;
  ok(dif === 0, `0 diferencias entre 2026 y 2027 (dio ${dif})`);

  const per = (await query<any>(
    `SELECT periodicidad, count(*)::int n, bool_and(presunta) AS todas
       FROM nomina_tarifa_isr WHERE anio=2027 GROUP BY 1 ORDER BY 1`)).rows;
  ok(per.length === 3, `las 3 periodicidades (dio ${per.length}: ${per.map((x) => x.periodicidad).join(',')})`);
  ok(per.every((x: any) => x.n === 11), 'once renglones cada una');
  ok(per.every((x: any) => x.todas === true), 'TODAS marcadas presunta');

  const p2026 = (await query<any>(
    `SELECT bool_or(presunta) AS alguna FROM nomina_tarifa_isr WHERE anio=2026`)).rows[0].alguna;
  ok(p2026 === false, 'y 2026 sigue SIN marcar (lo cotejado no se ensucia)');

  console.log('\n--- 2. la marca llega a quien la lee (lo que las fixtures no prueban) ---');
  const e2027 = await cargar(2027, '2027-01-31');
  const e2026 = await cargar(2026, '2026-03-31');
  ok(e2027.tarifaPresunta === true, `tarifaPresunta de 2027 = ${e2027.tarifaPresunta}`);
  ok(e2026.tarifaPresunta === false, `tarifaPresunta de 2026 = ${e2026.tarifaPresunta}`);
  ok(e2027.subsidioPresunto === true, `subsidioPresunto de 2027 = ${e2027.subsidioPresunto}`);

  console.log('\n--- 3. el aviso sale, y sale PRIMERO ---');
  const avisos = revisar(e2027);
  ok(/SEMBRADA POR PROBABILIDAD/i.test(avisos[0] || ''), `avisos[0]: ${(avisos[0] || '(ninguno)').slice(0, 70)}…`);
  ok(avisos.some((a) => /subsidio al empleo de 2027/i.test(a)), 'y el del subsidio tambien');
  const av26 = revisar(e2026);
  ok(!av26.some((a) => /PROBABILIDAD/i.test(a)), '2026 no se llena de avisos falsos');

  console.log('\n--- 4. los salarios minimos, contra el documento de la CONASAMI ---');
  ok(Number(e2027.smgGeneral) === 348.12, `general ${e2027.smgGeneral} (publicado 348.12)`);
  ok(Number(e2027.smgFrontera) === 462.91, `frontera ${e2027.smgFrontera} (publicado 462.91)`);
  const alza = (348.12 / 315.04 - 1) * 100;
  ok(Math.abs(alza - 10.5) < 0.05, `el alza da ${alza.toFixed(2)}% (publicado 10.5%)`);
  const alzaF = (462.91 / 440.87 - 1) * 100;
  ok(Math.abs(alzaF - 5.0) < 0.05, `frontera ${alzaF.toFixed(2)}% (publicado 5.0%)`);

  console.log('\n--- 5. la UMA de enero de 2027 es la de 2026 ---');
  ok(Number(e2027.umaDiaria) === Number(e2026.umaDiaria),
    `${e2027.umaDiaria} = ${e2026.umaDiaria} (la nueva entra el 01/02)`);

  console.log('\n--- 6. se retiene lo mismo que en 2026 ---');
  for (const base of [5000, 10000, 25000, 60000]) {
    const a = calcularIsr(base, 'MENSUAL', e2027);
    const b = calcularIsr(base, 'MENSUAL', e2026);
    /* Con 5,000 al mes el ISR sale CERO y es lo correcto: el subsidio al empleo
     * (535.65) se come la retención entera. Exigir `isr > 0` en todas las bases
     * marcaba como fallo el funcionamiento normal del subsidio. Lo que se
     * comprueba es que los dos años coincidan; que el cálculo no esté muerto lo
     * demuestran las bases de arriba del tope. */
    ok(Math.abs(a.isr - b.isr) < 0.005,
      `base ${base}: ISR ${a.isr.toFixed(2)} en 2027 = ${b.isr.toFixed(2)} en 2026`
      + (a.isr === 0 ? `  (cero: lo absorbe el subsidio de ${a.subsidio.toFixed(2)})` : ''));
  }
  const alto = calcularIsr(60000, 'MENSUAL', e2027);
  ok(alto.isr > 0, `y el calculo no esta muerto: 60,000 retiene ${alto.isr.toFixed(2)}`);

  console.log('\n--- 7. el ejercicio NO esta confirmado ---');
  const c = (await query<any>('SELECT confirmado, fuente FROM nomina_ejercicios WHERE anio=2027')).rows[0];
  ok(c.confirmado === false, 'confirmado = false (las tarifas no estan cotejadas)');
  ok(/CONASAMI/i.test(c.fuente), 'y la fuente deja constancia del cotejo de los salarios minimos');

  console.log(malas ? `\n*** ${malas} COMPROBACION(ES) MAL\n` : '\nTodo bien.\n');
  if (malas) process.exitCode = 1;
})().then(() => pool.end()).catch(async (e) => { console.error('FALLO:', e.message); await pool.end(); process.exit(1); });
