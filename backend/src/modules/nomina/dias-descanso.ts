/**
 * dias-descanso — los días de descanso obligatorio del artículo 74 de la LFT.
 *
 * FUENTE: Ley Federal del Trabajo, art. 74 (texto vigente, última reforma DOF
 * 14-05-2026; copia en ANBEOR raw/leyes/LFT_vigente_2026.pdf):
 *   I    1o. de enero
 *   II   primer lunes de febrero (5 de febrero)
 *   III  tercer lunes de marzo (21 de marzo)
 *   IV   1o. de mayo
 *   V    16 de septiembre
 *   VI   tercer lunes de noviembre (20 de noviembre)
 *   VII  1o. de octubre de cada seis años, cuando corresponda a la transmisión
 *        del Poder Ejecutivo Federal (reformada DOF 30-09-2024; antes decía
 *        1o. de diciembre)
 *   VIII 25 de diciembre
 *   IX   el que determinen las leyes electorales para la jornada electoral
 *
 * Art. 75: quien lo trabaja cobra, además del salario del día, un salario
 * DOBLE. En NEXO eso es la percepción 055, que se captura a mano: aquí sólo se
 * AVISA que el periodo trae un día así, no se paga nada solo.
 *
 * LOS LUNES SE CALCULAN, NO SE CAPTURAN. Las fracciones II, III y VI se fijan
 * por regla desde la reforma de DOF 17-01-2006; un año anterior no se calcula.
 *
 * LA JORNADA ELECTORAL NO SE CALCULA. La fija la autoridad electoral, puede
 * cambiar con una reforma y cada estado tiene la suya. Va como lista con su
 * fuente; las elecciones LOCALES no están aquí.
 *
 * La SEP, la Casa de Moneda y otras dependencias publican «días inhábiles»
 * propios (Jueves y Viernes Santo, vacaciones): son suyos, no de la LFT, y no
 * entran aquí.
 *
 * Todo como texto AAAA-MM-DD en UTC (ver calendario.ts): una fecha corrida un
 * día cambia el aviso de periodo.
 */

export interface DiaDescanso {
  fecha: string;          // AAAA-MM-DD
  nombre: string;
  fraccion: string;       // fracción del art. 74
  fuente: string;
  nota?: string;
}

/** Jornadas electorales FEDERALES ordinarias, con su fuente. Se agregan al publicarse. */
export const JORNADAS_ELECTORALES: Record<number, { fecha: string; fuente: string }> = {
  2027: {
    fecha: '2027-06-06',
    fuente: 'INE, Proceso Electoral Federal 2026-2027: jornada electoral el 6 de junio de 2027 (ine.mx/voto-y-elecciones/elecciones-2027).',
  },
};

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

function ymd(anio: number, mes: number, dia: number): string {
  return new Date(Date.UTC(anio, mes - 1, dia)).toISOString().slice(0, 10);
}

/** El n-ésimo lunes del mes (n = 1 primero, 3 tercero). */
export function enesimoLunes(anio: number, mes: number, n: number): string {
  const primero = new Date(Date.UTC(anio, mes - 1, 1)).getUTCDay(); // 0 domingo
  const desfase = (1 - primero + 7) % 7;                            // días al primer lunes
  return ymd(anio, mes, 1 + desfase + (n - 1) * 7);
}

export function diaDeLaSemana(fecha: string): string {
  return DIAS[new Date(`${fecha}T00:00:00Z`).getUTCDay()];
}

const FUENTE_LFT = 'LFT art. 74';

export function diasDescansoObligatorio(anio: number): DiaDescanso[] {
  const a = Math.trunc(Number(anio));
  if (!Number.isFinite(a) || a < 2006 || a > 2200) return [];

  const dias: DiaDescanso[] = [
    { fecha: ymd(a, 1, 1), nombre: 'Año Nuevo', fraccion: 'I', fuente: FUENTE_LFT },
    { fecha: enesimoLunes(a, 2, 1), nombre: 'Día de la Constitución (5 de febrero)', fraccion: 'II', fuente: FUENTE_LFT },
    { fecha: enesimoLunes(a, 3, 3), nombre: 'Natalicio de Benito Juárez (21 de marzo)', fraccion: 'III', fuente: FUENTE_LFT },
    { fecha: ymd(a, 5, 1), nombre: 'Día del Trabajo', fraccion: 'IV', fuente: FUENTE_LFT },
    { fecha: ymd(a, 9, 16), nombre: 'Día de la Independencia', fraccion: 'V', fuente: FUENTE_LFT },
    { fecha: enesimoLunes(a, 11, 3), nombre: 'Revolución Mexicana (20 de noviembre)', fraccion: 'VI', fuente: FUENTE_LFT },
    { fecha: ymd(a, 12, 25), nombre: 'Navidad', fraccion: 'VIII', fuente: FUENTE_LFT },
  ];

  /* Fr. VII: transmisión del Ejecutivo. Desde la reforma de 2024 es el 1o. de
   * octubre (2024, 2030, 2036…); antes era el 1o. de diciembre (2006…2018). */
  if (a >= 2024 && (a - 2024) % 6 === 0) {
    dias.push({ fecha: ymd(a, 10, 1), nombre: 'Transmisión del Poder Ejecutivo Federal', fraccion: 'VII', fuente: `${FUENTE_LFT} (reforma DOF 30-09-2024)` });
  } else if (a < 2024 && (a - 2006) % 6 === 0) {
    dias.push({ fecha: ymd(a, 12, 1), nombre: 'Transmisión del Poder Ejecutivo Federal', fraccion: 'VII', fuente: `${FUENTE_LFT} (texto anterior a DOF 30-09-2024)` });
  }

  const eleccion = JORNADAS_ELECTORALES[a];
  if (eleccion) {
    dias.push({
      fecha: eleccion.fecha, nombre: 'Jornada electoral federal', fraccion: 'IX',
      fuente: `${FUENTE_LFT} fr. IX; ${eleccion.fuente}`,
      nota: 'Las elecciones locales de cada estado no están en esta lista.',
    });
  }

  return dias.sort((x, y) => x.fecha.localeCompare(y.fecha));
}

/** Los días de descanso que caen dentro de [inicio, fin], ambos incluidos. */
export function diasDescansoEnRango(inicio: string, fin: string): Array<DiaDescanso & { dia: string }> {
  const ini = String(inicio || '').slice(0, 10);
  const f = String(fin || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ini) || !/^\d{4}-\d{2}-\d{2}$/.test(f) || ini > f) return [];
  const desde = Number(ini.slice(0, 4));
  const hasta = Number(f.slice(0, 4));
  const out: Array<DiaDescanso & { dia: string }> = [];
  for (let a = desde; a <= hasta; a++) {
    for (const d of diasDescansoObligatorio(a)) {
      if (d.fecha >= ini && d.fecha <= f) out.push({ ...d, dia: diaDeLaSemana(d.fecha) });
    }
  }
  return out;
}
