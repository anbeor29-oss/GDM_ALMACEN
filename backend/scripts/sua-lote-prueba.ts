/**
 * sua-lote-prueba.ts — escribe en disco el LOTE DE PRUEBA para inyectar en el SUA.
 *
 * El ESCENARIO ya no vive aquí: está en `modules/nomina/sua-lote-prueba.service`,
 * que es el mismo que usa el botón de la pantalla (Nómina → SUA → «Lote de
 * prueba»). Este script sólo pide los datos por la línea de comandos y guarda
 * los archivos en una carpeta; así no hay dos versiones del escenario que se
 * puedan desincronizar.
 *
 * Cómo se corre (en la PowerShell del usuario, dentro de `backend`)
 * ----------------------------------------------------------------
 *   npx ts-node --transpile-only scripts/sua-lote-prueba.ts --nrp A1234567890
 *
 * Opciones:
 *   --nrp         registro patronal de 11 (OBLIGATORIO; se toma del SUA)
 *   --salida      carpeta donde dejar los archivos (por omisión ./sua-lote-prueba)
 *   --mes         AAAA-MM del escenario (por omisión el mes en curso)
 *   --municipio   clave Canamu de 3, p. ej. A01 (el SUA la pide en el alta)
 *   --nss         tres NSS separados por coma; si no, se generan con dígito
 *                 verificador válido a partir de --nss-base
 *   --nss-base    diez dígitos de arranque (por omisión 0199999990)
 *
 * ANTES DE IMPORTAR, LEER `00-LEEME.txt`: esto mete trabajadores y movimientos
 * de verdad en la base del SUA y cambia la liquidación del mes.
 */
import fs from 'fs';
import path from 'path';
import { armarLotePrueba } from '../src/modules/nomina/sua-lote-prueba.service';

function arg(nombre: string): string | undefined {
  const i = process.argv.indexOf('--' + nombre);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const SALIDA = arg('salida') || path.join(process.cwd(), 'sua-lote-prueba');

let lote;
try {
  lote = armarLotePrueba({
    nrp: (arg('nrp') || '').trim(),
    mes: arg('mes'),
    municipio: arg('municipio'),
    nss: (arg('nss') || '').trim() ? arg('nss')!.split(',') : undefined,
    nssBase: arg('nss-base'),
  });
} catch (e: any) {
  console.error(e.message);
  process.exit(1);
}

fs.mkdirSync(SALIDA, { recursive: true });
/* latin1 a propósito: el SUA lee ASCII extendido, no UTF-8. */
for (const a of lote.archivos) fs.writeFileSync(path.join(SALIDA, a.nombre), a.contenido, 'latin1');
fs.writeFileSync(path.join(SALIDA, '00-LEEME.txt'), lote.leeme, 'latin1');

console.log(lote.leeme);
console.log('Carpeta: ' + SALIDA);
