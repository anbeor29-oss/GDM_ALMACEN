/**
 * validador — revisa lo extraido ANTES de guardarlo como pendiente.
 *
 *   errores -> no se guarda ningun renglon (la publicacion queda en ERROR).
 *   avisos  -> se guarda PENDIENTE con el aviso a la vista de quien aprueba.
 *
 * Los cuadres contra la cuota anual son AVISOS, no correcciones: el sistema
 * nunca cambia una cifra publicada, ni extiende vigencias, ni rellena huecos.
 */
import { ExtraccionSemanal, ExtraccionCuotas, COMBUSTIBLES, Combustible, NOMBRE_COMBUSTIBLE, diasInclusive } from './extractor';
import { aMicro, deMicro, mul, abs } from './decimal';

export interface Revision { errores: string[]; avisos: string[] }
/** `avisos` trae todos; `generales` y `porCombustible` los separan para pegar a
 *  cada renglon solo lo suyo (no se adivina por el texto del mensaje). */
export interface RevisionSemanal extends Revision { generales: string[]; porCombustible: Partial<Record<Combustible, string[]>> }

const CIEN = aMicro('100');
const UN_DIEZMILESIMO = aMicro('0.0001');

/**
 * @param cuotas  cuota IEPS anual APROBADA por combustible para el anio del
 *                periodo, como texto. Si falta, se avisa y no se coteja.
 */
export function validarSemanal(
  ext: ExtraccionSemanal, fechaPublicacion: string, cuotas: Partial<Record<Combustible, string>> = {},
): RevisionSemanal {
  const errores = [...ext.errores];
  const avisos: string[] = [];
  const generales: string[] = [];
  const porCombustible: Partial<Record<Combustible, string[]>> = {};
  const general = (m: string) => { avisos.push(m); generales.push(m); };
  const deUno = (c: Combustible, m: string) => {
    const txt = `${NOMBRE_COMBUSTIBLE[c]}: ${m}`;
    avisos.push(txt); (porCombustible[c] ||= []).push(txt);
  };

  const vistos = new Set<string>();
  for (const f of ext.filas) {
    if (vistos.has(f.combustible)) errores.push(`${NOMBRE_COMBUSTIBLE[f.combustible]} viene dos veces.`);
    vistos.add(f.combustible);
    for (const [k, v] of [['porcentaje', f.porcentaje], ['estimulo', f.estimulo],
      ['cuotaDisminuida', f.cuotaDisminuida], ['complementario', f.complementario]] as const) {
      let n: bigint;
      try { n = aMicro(v); } catch { errores.push(`${NOMBRE_COMBUSTIBLE[f.combustible]}: «${v}» no es un número.`); continue; }
      if (n < 0n) errores.push(`${NOMBRE_COMBUSTIBLE[f.combustible]}: ${k} negativo (${v}).`);
      if (k === 'porcentaje' && n > CIEN) errores.push(`${NOMBRE_COMBUSTIBLE[f.combustible]}: porcentaje fuera de 0–100 (${v}).`);
      if (k !== 'porcentaje' && (String(v).split('.')[1] || '').length > 6) {
        errores.push(`${NOMBRE_COMBUSTIBLE[f.combustible]}: ${k} con más de 6 decimales (${v}).`);
      }
    }
  }
  for (const c of COMBUSTIBLES) {
    if (!vistos.has(c) && !ext.errores.length) errores.push(`Falta ${NOMBRE_COMBUSTIBLE[c]}.`);
  }

  if (ext.fechaInicio && ext.fechaFin) {
    const dias = diasInclusive(ext.fechaInicio, ext.fechaFin);
    if (dias < 1) errores.push('El periodo termina antes de empezar.');
    else if (dias > 7) general(`El periodo dura ${dias} días (lo usual es 7 o menos).`);
    if (ext.fechaInicio <= fechaPublicacion) {
      general('El periodo empieza el mismo día de la publicación o antes; el acuerdo entra en vigor al día siguiente.');
    }
  }

  if (!errores.length) {
    const anio = ext.fechaInicio ? ext.fechaInicio.slice(0, 4) : '';
    for (const f of ext.filas) {
      for (const m of cotejarCuota(f, cuotas[f.combustible], anio)) deUno(f.combustible, m);
    }
  }
  return { errores, avisos, generales, porCombustible };
}

/**
 * Coteja un renglon semanal contra la cuota IEPS anual APROBADA. Devuelve los
 * avisos SIN el nombre del combustible (quien lo llama se lo antepone). Se usa
 * al leer del DOF y otra vez al aprobar/corregir una cuota (recotejo).
 */
export function cotejarCuota(
  f: { porcentaje: string; estimulo: string; cuotaDisminuida: string }, q: string | null | undefined, anio: string,
): string[] {
  if (!q) return [`sin cuota IEPS anual aprobada de ${anio}; no se cotejó.`];
  const out: string[] = [];
  const cuota = aMicro(q); const est = aMicro(f.estimulo); const dis = aMicro(f.cuotaDisminuida);
  const pct = aMicro(f.porcentaje);
  const resta = cuota - est - dis;
  if (abs(resta) > UN_DIEZMILESIMO) {
    out.push(`cuota ${q} − estímulo ${f.estimulo} no da la cuota disminuida ${f.cuotaDisminuida} (diferencia ${deMicro(resta, 4)}).`);
  }
  // El porcentaje viene redondeado a 2 decimales: la tolerancia es de medio
  // centesimo de punto sobre la cuota, mas un diezmilesimo de redondeo.
  const esperado = mul(pct, cuota) / 100n;
  const tolerancia = mul(cuota, aMicro('0.00005')) + UN_DIEZMILESIMO;
  if (abs(esperado - est) > tolerancia) out.push(`${f.porcentaje}% de ${q} da ${deMicro(esperado, 4)}, no ${f.estimulo}.`);
  return out;
}

export function validarCuotas(ext: ExtraccionCuotas, fechaPublicacion: string): Revision {
  const errores = [...ext.errores];
  const avisos: string[] = [];
  for (const f of ext.filas) {
    try { if (aMicro(f.cuota) <= 0n) errores.push(`Cuota de ${f.combustibleDof} en cero o negativa.`); }
    catch { errores.push(`Cuota de ${f.combustibleDof}: «${f.cuota}» no es un número.`); }
  }
  if (ext.anio && fechaPublicacion.slice(0, 4) !== String(ext.anio - 1)) {
    avisos.push(`Las cuotas de ${ext.anio} se publicaron el ${fechaPublicacion.split('-').reverse().join('/')}; lo usual es en diciembre del año anterior.`);
  }
  return { errores, avisos };
}
