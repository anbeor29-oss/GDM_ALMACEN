/**
 * sua-lote-prueba.ts — arma el LOTE DE PRUEBA para inyectar en el SUA.
 *
 * Qué es
 * ------
 * Los archivos que el SUA importa, con trabajadores inventados y la secuencia
 * completa de movimientos: alta, modificación de salario, ausentismo,
 * incapacidad, baja, reingreso y los cuatro movimientos de crédito. Más un
 * grupo de casos que el SUA DEBE rechazar, cada uno en su propio archivo para
 * que un renglón malo no tire a los buenos.
 *
 * Usa el MISMO motor que la pantalla (`modules/nomina/sua-export`), así que lo
 * que se prueba es lo que produce el sistema, no una copia del formato.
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
import {
  generarAltas, generarMovimientos, generarCreditos, validarArchivoSua, digitoVerificadorNss,
  type TrabajadorSua, type MovimientoSua, type CreditoSua, type ConfigSua,
} from '../src/modules/nomina/sua-export';

/* ─────────────────────────  Argumentos  ───────────────────────────────────── */

function arg(nombre: string): string | undefined {
  const i = process.argv.indexOf('--' + nombre);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const NRP = (arg('nrp') || '').trim();
if (!/^[A-Za-z0-9]{11}$/.test(NRP)) {
  console.error('Falta --nrp con el registro patronal de 11 caracteres (se ve en el SUA, Actualizar > Patrones).');
  process.exit(1);
}

const SALIDA = arg('salida') || path.join(process.cwd(), 'sua-lote-prueba');
const MUNICIPIO = (arg('municipio') || '').trim();
const MES = arg('mes') || new Date().toISOString().slice(0, 7);
if (!/^\d{4}-\d{2}$/.test(MES)) { console.error('--mes va como AAAA-MM.'); process.exit(1); }
const [ANIO, MM] = MES.split('-').map(Number);

/* ─────────────────────────  NSS de prueba  ────────────────────────────────── */

/**
 * El dígito 11 del NSS es un verificador tipo Luhn; lo calcula el motor
 * (`digitoVerificadorNss`), medido contra 25 NSS reales del propio SUA. Sin
 * él, el SUA rechaza al trabajador antes de mirar nada más.
 */
const nssConDigito = (diez: string) => diez + digitoVerificadorNss(diez);
const NSS_BASE = (arg('nss-base') || '0199999990').trim();
const NSS = (arg('nss') || '').trim()
  ? arg('nss')!.split(',').map((s) => s.trim())
  : [0, 1, 2].map((n) => nssConDigito(String(Number(NSS_BASE) + n).padStart(10, '0')));
if (NSS.length !== 3 || NSS.some((n) => !/^\d{11}$/.test(n))) {
  console.error('--nss necesita tres NSS de once dígitos separados por coma.');
  process.exit(1);
}

/* ─────────────────────────  Escenario  ────────────────────────────────────── */

const dia = (d: number) => new Date(Date.UTC(ANIO, MM - 1, d));
const fmt = (d: Date) => `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;

const cfg: ConfigSua = {
  tipoTrabajador: '1',      // permanente
  semanaJornada: '0',       // semana completa
  tipoSalario: '0',         // fijo
  umf: '000',
  claveMunicipio: MUNICIPIO,
  pensionado: '0',
  tablaDisminucion: 'N',
};

/** Los tres son inventados y se reconocen de lejos: apellido ZZPRUEBA. */
const T1: TrabajadorSua = {
  registroPatronal: NRP, nss: NSS[0],
  rfc: 'ZZPR800101AA1', curp: 'ZZPR800101HASRRL09',
  apellidoPaterno: 'ZZPRUEBA', apellidoMaterno: 'NEXO', nombre: 'UNO',
  fechaAlta: dia(1), sbc: 500,
  codigoPostal: '20000', fechaNacimiento: new Date(Date.UTC(1980, 0, 1)),
};
const T2: TrabajadorSua = {
  registroPatronal: NRP, nss: NSS[1],
  rfc: 'ZZPR850202BB2', curp: 'ZZPR850202MASRRL08',
  apellidoPaterno: 'ZZPRUEBA', apellidoMaterno: 'NEXO', nombre: 'DOS',
  fechaAlta: dia(1), sbc: 420.5,
  codigoPostal: '20310', fechaNacimiento: new Date(Date.UTC(1985, 1, 2)),
};
/** El tercero trae el crédito en el PROPIO alta (bloque 138-164 de Aseg.txt). */
const T3: TrabajadorSua = {
  registroPatronal: NRP, nss: NSS[2],
  rfc: 'ZZPR900303CC3', curp: 'ZZPR900303HDFRRL07',
  apellidoPaterno: 'ZZPRUEBA', apellidoMaterno: 'NEXO', nombre: 'TRES',
  fechaAlta: dia(1), sbc: 380,
  codigoPostal: '09000', fechaNacimiento: new Date(Date.UTC(1990, 2, 3)),
  numCredito: '9999000001', tipoDescuento: 'vsm', valorDescuento: 8.51,
  fechaDescuento: dia(1),
};

/**
 * Los movimientos van en ORDEN CRONOLÓGICO. No está comprobado que el SUA
 * acepte un archivo desordenado —sus rechazos de crédito hablan de "fecha
 * anterior a la última"—, así que el lote no apuesta a eso.
 */
const MOVIMIENTOS: MovimientoSua[] = [
  { registroPatronal: NRP, nss: NSS[0], tipo: 'FALTA', fecha: dia(10), dias: 2 },
  // El SUA rechaza una modificación con el MISMO salario: éste sube de 500 a 650.
  { registroPatronal: NRP, nss: NSS[0], tipo: 'MODIFICACION', fecha: dia(16), sbc: 650 },
  { registroPatronal: NRP, nss: NSS[0], tipo: 'INCAPACIDAD', fecha: dia(20), dias: 5, folioIncapacidad: 'ZZ999901' },
  { registroPatronal: NRP, nss: NSS[0], tipo: 'BAJA', fecha: dia(25) },
  { registroPatronal: NRP, nss: NSS[0], tipo: 'REINGRESO', fecha: dia(27), sbc: 650 },
  { registroPatronal: NRP, nss: NSS[1], tipo: 'MODIFICACION', fecha: dia(16), sbc: 500 },
];

/** Los cuatro movimientos de crédito, en orden cronológico (el SUA lo exige). */
const CREDITOS: CreditoSua[] = [
  { registroPatronal: NRP, nss: NSS[1], numCredito: '9999000002', tipo: 'INICIO', fecha: dia(1), tipoDescuento: 'cuota_fija', valorDescuento: 1424.91 },
  { registroPatronal: NRP, nss: NSS[1], numCredito: '9999000002', tipo: 'SUSPENSION', fecha: dia(10), tipoDescuento: 'cuota_fija', valorDescuento: 1424.91 },
  { registroPatronal: NRP, nss: NSS[1], numCredito: '9999000002', tipo: 'REINICIO', fecha: dia(20), tipoDescuento: 'cuota_fija', valorDescuento: 1424.91 },
  { registroPatronal: NRP, nss: NSS[1], numCredito: '9999000002', tipo: 'MODIFICACION_VALOR', fecha: dia(25), tipoDescuento: 'cuota_fija', valorDescuento: 1500 },
];

/* ─────────────────────────  Casos que DEBEN ser rechazados  ───────────────── */

const NSS_DESCONOCIDO = nssConDigito('0199999899');

const RECHAZOS: Array<{ archivo: string; tipo: 'Movt' | 'Cred'; contenido: string; espera: string }> = [
  {
    archivo: '90-Movt-rechazo-salario-igual.txt', tipo: 'Movt',
    contenido: generarMovimientos([
      { registroPatronal: NRP, nss: NSS[0], tipo: 'MODIFICACION', fecha: dia(28), sbc: 650 },
    ], cfg).contenido,
    espera: 'El Salario Diario Integrado no puede ser igual al anterior (el 16 ya quedo en 650.00)',
  },
  {
    archivo: '91-Movt-rechazo-trabajador-desconocido.txt', tipo: 'Movt',
    contenido: generarMovimientos([
      { registroPatronal: NRP, nss: NSS_DESCONOCIDO, tipo: 'BAJA', fecha: dia(20) },
    ], cfg).contenido,
    espera: 'Un movimiento de alguien que el SUA no conoce se rechaza (el alta va primero)',
  },
  {
    archivo: '92-Cred-rechazo-reinicio-anterior.txt', tipo: 'Cred',
    contenido: generarCreditos([
      { registroPatronal: NRP, nss: NSS[1], numCredito: '9999000002', tipo: 'REINICIO', fecha: dia(5), tipoDescuento: 'cuota_fija', valorDescuento: 1424.91 },
    ], cfg).contenido,
    espera: 'No se acepta Movimiento de Reinicio por ser de fecha anterior a la ultima suspension registrada',
  },
  {
    archivo: '93-Cred-rechazo-duplicado.txt', tipo: 'Cred',
    contenido: generarCreditos([
      { registroPatronal: NRP, nss: NSS[1], numCredito: '9999000002', tipo: 'INICIO', fecha: dia(1), tipoDescuento: 'cuota_fija', valorDescuento: 1424.91 },
    ], cfg).contenido,
    espera: 'Ya existe un Movimiento de Credito en esta fecha o posterior / Numero de Credito ya existe',
  },
];

/* ─────────────────────────  Escritura  ───────────────────────────────────── */

fs.mkdirSync(SALIDA, { recursive: true });

const escritos: Array<{ nombre: string; renglones: number; aviso: string }> = [];

function escribir(nombre: string, contenido: string, tipo: 'Aseg' | 'Afil' | 'Movt' | 'Cred') {
  fs.writeFileSync(path.join(SALIDA, nombre), contenido, 'latin1');
  const r = validarArchivoSua(tipo, contenido);
  const problemas = r.problemas.map((p) => `r${p.renglon} ${p.nivel}: ${p.texto}`).join(' | ');
  escritos.push({ nombre, renglones: r.renglones, aviso: r.ok ? (problemas || 'sin problemas') : 'CON ERRORES: ' + problemas });
}

const altas = generarAltas([T1, T2, T3], cfg, true);
escribir('01-Aseg.txt', altas[0].contenido, 'Aseg');
escribir('01-Afil.txt', altas[1].contenido, 'Afil');
escribir('02-Movt.txt', generarMovimientos(MOVIMIENTOS, cfg).contenido, 'Movt');
escribir('03-Cred.txt', generarCreditos(CREDITOS, cfg).contenido, 'Cred');
for (const r of RECHAZOS) escribir(r.archivo, r.contenido, r.tipo);

/* ─────────────────────────  El LEEME  ────────────────────────────────────── */

const leeme = [
  'LOTE DE PRUEBA NEXO -> SUA',
  '==========================',
  '',
  `Registro patronal : ${NRP}`,
  `Mes del escenario : ${MES}`,
  `NSS de prueba     : ${NSS.join('  ')}`,
  `NSS desconocido   : ${NSS_DESCONOCIDO}  (a proposito: no se da de alta)`,
  `Generado          : ${fmt(new Date())}`,
  '',
  'ESTO ESCRIBE EN LA BASE DEL SUA. Antes de importar, una de dos:',
  '',
  '  Ruta A (recomendada) - registro patronal de PRUEBA.',
  '    Dar de alta un patron ficticio en Actualizar > Patrones, correr este',
  '    generador con SU registro patronal, inyectar ahi y al terminar borrar',
  '    ese patron. La empresa real no se toca.',
  '',
  '  Ruta B - respaldo y restauracion.',
  '    Utilerias > Respaldar Informacion ANTES de importar. Inyectar en el',
  '    patron real, verificar, y Utilerias > Restaurar Informacion para',
  '    volver atras. Sin el respaldo, los trabajadores y movimientos de',
  '    prueba quedan en la liquidacion del mes.',
  '',
  'DONDE SE IMPORTA',
  '  Actualizar > Trabajadores > pestana "Importar Datos". Hay cinco rutinas',
  '  y cada archivo va en la suya:',
  '',
  '  1. 01-Aseg.txt  -> Importar Trabajadores',
  '  2. 01-Afil.txt  -> Importar Datos Afiliatorios',
  '  3. 02-Movt.txt  -> Importar Movimientos',
  '  4. 03-Cred.txt  -> Importar Movimientos de Creditos INFONAVIT',
  '',
  '  EL ORDEN IMPORTA: primero las altas. Un movimiento de alguien que el SUA',
  '  todavia no conoce se rechaza.',
  '',
  'QUE DEBE PASAR',
  '  01-Aseg.txt : 3 altas aceptadas. El tercero entra con credito INFONAVIT',
  '                (factor VSM 8.5100) ya en el alta.',
  '  01-Afil.txt : 3 registros. Sexo y entidad salen del CURP; revisar que el',
  '                tercero quede en DISTRITO FEDERAL (CURP ...HDF...).',
  '  02-Movt.txt : 6 movimientos - modificacion de salario (07) de 500 a 650,',
  '                ausentismo (11) de 2 dias, incapacidad (12) de 5 dias con',
  '                folio ZZ999901, baja (02), reingreso (08) y una',
  '                modificacion del segundo trabajador.',
  '  03-Cred.txt : 4 movimientos de credito en orden - inicio (15),',
  '                suspension (16), reinicio (17) y modificacion de valor (19).',
  '',
  'LOS QUE DEBEN FALLAR (importar uno por uno, al final)',
  ...RECHAZOS.map((r) => `  ${r.archivo}`.padEnd(48) + ': ' + r.espera),
  '',
  '  Si alguno de estos ENTRA, es hallazgo: significa que el SUA no valida lo',
  '  que creiamos y la pantalla de NEXO no necesita cuidarlo.',
  '',
  'DONDE QUEDAN LOS RECHAZOS',
  '  El SUA no devuelve acuse: deja los renglones rechazados en su carpeta',
  '  (C:/Cobranza/SUA) en ErrImpTr.txt (trabajadores), ErrImpAf.txt',
  '  (afiliatorios), ErrImpMv.txt (movimientos), ErrImpCr.txt (creditos) e',
  '  ErrImpIn.txt (incapacidades). Cada renglon es el original + "!Error: ..."',
  '',
  'COMO SE VERIFICA',
  '  tools/sua-pruebas/verificar-sua.ps1 lee una COPIA de SUA.MDB y dice que',
  '  quedo dentro. Correrlo ANTES (para confirmar que los NSS no existen) y',
  '  DESPUES de importar:',
  '',
  `    powershell -File tools/sua-pruebas/verificar-sua.ps1 -Nrp ${NRP} -Nss "${NSS.join(',')}"`,
  '',
  'ARCHIVOS GENERADOS',
  ...escritos.map((e) => `  ${e.nombre.padEnd(42)} ${String(e.renglones).padStart(2)} renglon(es)  ${e.aviso}`),
  '',
].join('\r\n');

fs.writeFileSync(path.join(SALIDA, '00-LEEME.txt'), leeme, 'latin1');

console.log(leeme);
console.log('Carpeta: ' + SALIDA);
