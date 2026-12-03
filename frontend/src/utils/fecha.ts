/**
 * fecha — un solo formato de fecha en todo el sistema: DD/MM/AAAA.
 *
 * POR QUÉ EXISTE
 * Había tres formas de mostrar una fecha repartidas por la aplicación:
 *
 *   `new Date(d).toLocaleDateString('es-MX')` → "19/8/2026", sin ceros. Al
 *   listar, las columnas quedan disparejas y "1/8" y "11/8" no se leen a la
 *   misma velocidad.
 *
 *   El ISO crudo de la base → "2026-08-19".
 *
 *   `<input type="date">` → lo dibuja el NAVEGADOR con el formato del sistema
 *   operativo. En una máquina en inglés pide mm/dd/aaaa, y no hay CSS ni
 *   atributo que lo cambie. Para eso está `CampoFecha`.
 *
 * Tres formatos en la misma pantalla obligan a leer cada fecha dos veces para
 * saber cuál es el día y cuál el mes. Aquí hay uno.
 *
 * EL DETALLE QUE IMPORTA: LAS FECHAS SIN HORA
 * Una fecha de calendario que llega como "2026-08-19" se parte a mano y NO se
 * pasa por `new Date()`. Ese constructor la interpreta como medianoche UTC, y
 * en México —seis horas atrás— la convierte en el 18. Un vencimiento, una fecha
 * de ingreso o una baja se recorrerían un día entero.
 *
 * LA ZONA HORARIA: POR QUÉ ESTAS FECHAS NO SE «CONVIERTEN»
 * El servidor corre en UTC (Render) y la base guarda las fechas fiscales SIN
 * zona —`date` y `timestamp without time zone`—: son HORA DE PARED de México,
 * no instantes. Al salir por JSON el driver les pega una «Z» que no significa
 * nada: la póliza del 3 de noviembre viaja como "2026-11-03T00:00:00.000Z".
 *
 * Pasar eso por `new Date(s).toLocaleDateString('es-MX')` lo CONVIERTE a la zona
 * del navegador, y en México —seis horas atrás— lo retrasa un día:
 *
 *   póliza del 03/11 ................. se ve 02/11
 *   CFDI timbrado 03/11 01:02 a.m. ... se ve 02/11 07:02 p.m.
 *
 * Al cruzar fin de mes eso cambia el MES de un ingreso, y entonces la
 * declaración y la contabilidad dejan de cuadrar. Pasó de verdad: la misma
 * factura se veía del 3 de noviembre en la previsualización del XML —que lee el
 * atributo tal cual— y del 2 en su póliza.
 *
 * Por eso aquí NO se convierte nada: se leen los dígitos que la base mandó, que
 * son los que el SAT registró. Para lo que SÍ es un instante —un `created_at`,
 * un mensaje, un checado— está `momentoMx`, que convierte a hora de México
 * explícitamente (y no a la del navegador, que puede ser cualquiera).
 */

const MESES = [
  'ene', 'feb', 'mar', 'abr', 'may', 'jun',
  'jul', 'ago', 'sep', 'oct', 'nov', 'dic',
];

/**
 * DD/MM/AAAA. Devuelve el guión largo cuando no hay fecha, para que una celda
 * vacía se vea vacía a propósito y no como un error.
 */
export function fechaMx(v: any, vacio = '—'): string {
  if (v === null || v === undefined || v === '') return vacio;

  /* Fecha de calendario pura: se parte a mano. Pasarla por Date la recorrería
   * un día en cualquier huso al oeste de Greenwich. */
  const s = String(v);
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;

  const d = v instanceof Date ? v : new Date(s);
  if (Number.isNaN(d.getTime())) return vacio;

  return `${String(d.getDate()).padStart(2, '0')}/` +
         `${String(d.getMonth() + 1).padStart(2, '0')}/` +
         `${d.getFullYear()}`;
}

/**
 * DD/MM/AAAA HH:MM de una fecha con hora de la BASE: un timbrado, una emisión.
 * HORA DE PARED, sin convertir — ver el apartado de zona horaria de arriba.
 */
export function fechaHoraMx(v: any, vacio = '—'): string {
  if (v === null || v === undefined || v === '') return vacio;
  const s = String(v);
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(s);
  if (m) return `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}`;
  const d = v instanceof Date ? v : new Date(s);
  if (Number.isNaN(d.getTime())) return vacio;
  return `${fechaMx(d)} ${String(d.getHours()).padStart(2, '0')}:` +
         `${String(d.getMinutes()).padStart(2, '0')}`;
}

/** HH:MM de una hora de la BASE (hora de pared). Para tickets y listados. */
export function horaMx(v: any, vacio = '—'): string {
  const t = fechaHoraMx(v, '');
  return t ? t.slice(-5) : vacio;
}

/**
 * DD/MM/AAAA HH:MM de un INSTANTE de verdad: un `created_at`, un mensaje, un
 * checado —columnas `timestamp with time zone`, donde la «Z» sí significa algo—.
 *
 * Convierte a hora de México EXPLÍCITAMENTE, no a la del navegador: una laptop
 * con el reloj en otro huso no debe cambiar la hora de un registro fiscal.
 */
export function momentoMx(v: any, vacio = '—'): string {
  if (v === null || v === undefined || v === '') return vacio;
  const d = v instanceof Date ? v : new Date(String(v));
  if (Number.isNaN(d.getTime())) return vacio;
  try {
    const partes = new Intl.DateTimeFormat('es-MX', {
      timeZone: 'America/Mexico_City',
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(d);
    const x = (t: string) => partes.find((p) => p.type === t)?.value ?? '';
    return `${x('day')}/${x('month')}/${x('year')} ${x('hour')}:${x('minute')}`;
  } catch {
    return `${fechaMx(d)} ${String(d.getHours()).padStart(2, '0')}:` +
           `${String(d.getMinutes()).padStart(2, '0')}`;
  }
}

/**
 * "19 ago 2026" — para encabezados y textos corridos, donde una fecha en
 * números interrumpe la lectura.
 */
export function fechaLargaMx(v: any, vacio = '—'): string {
  const corta = fechaMx(v, '');
  if (!corta) return vacio;
  const [d, m, a] = corta.split('/');
  return `${Number(d)} ${MESES[Number(m) - 1]} ${a}`;
}

/** AAAA-MM-DD en hora LOCAL, para mandar a la API. */
export function aIsoLocal(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-` +
         `${String(d.getDate()).padStart(2, '0')}`;
}
