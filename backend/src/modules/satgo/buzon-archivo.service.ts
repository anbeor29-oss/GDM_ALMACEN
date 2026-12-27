/**
 * EL BUZÓN GUARDADO.
 *
 * `satgo.consultas.service` habla con el SAT. Esto guarda lo que trae.
 *
 * La diferencia importa: lo que el SAT enseña en el portal tiene fecha de
 * caducidad —unos meses— y después desaparece. Un requerimiento que llegó en
 * marzo y que en noviembre ya no está en el portal sigue existiendo para el
 * SAT, y es justo el que hace falta cuando aparece un crédito fiscal. Si el
 * sistema sólo consultaba en vivo, esa información se perdía sin que nadie lo
 * notara.
 *
 * Aquí se guarda lo que llega y **se conserva todo**. Es un archivo histórico:
 * el espejo completo del buzón tributario, hasta donde el portal dé.
 *
 * ANTES ERAN DOS AÑOS, y el comentario de esta misma cabecera lo defendía así:
 * «no es un archivo histórico: es una copia de trabajo; un buzón de diez años
 * acabaría pesando más que la contabilidad y nadie mira tan atrás». Las dos
 * mitades resultaron falsas. El usuario comparó su portal contra esta pantalla
 * el 17/12/2026: el portal le mostraba once mensajes —algunos de 2016— y NEXO
 * dos. Sí mira tan atrás. Y no pesa: un comunicado son unas líneas de texto, y
 * once mensajes en diez años no llenan ni una página.
 *
 * Lo que de verdad ocupa son los PDF de las notificaciones, y de ésas el SAT
 * no manda diez años: manda las que hay. Si algún día un buzón creciera de
 * más, se acota el DOCUMENTO y no el registro —el título y la fecha son lo que
 * convierte esto en un archivo— pero hoy no hay ningún caso que lo justifique.
 */
import { query, transaction } from '../../config/database';
import { textoDePdf } from './buzon-texto.service';
import { enMexico, HOY_MX } from '../../utils/fecha-mx';

/**
 * Veinte años, que en la práctica es «todo»: el buzón tributario existe desde
 * 2014, así que este plazo no deja fuera nada que el SAT pueda tener. No es
 * infinito a propósito —un número sin tope esconde los errores de fecha, y una
 * fila con año 1900 por un dato corrupto se quedaría para siempre— pero sí es
 * más largo que la vida del buzón.
 *
 * Decidido el 17/12/2026, en sustitución de los dos años anteriores. Si esto
 * vuelve a bajar, hay que bajar también MESES_MAXIMO en buzon-sync, o el
 * repaso traerá cada lunes lo que la purga borró la semana pasada. Hay una
 * prueba que lo vigila.
 */
export const RETENCION_MESES = 240;

export type Clase = 'comunicado' | 'notificacion' | 'requerimiento';

/** Un renglón tal como lo devuelve la consulta en vivo. */
export interface EntradaBuzon {
  clase: Clase;
  idSat: string;
  asunto?: string | null;
  /** ISO AAAA-MM-DD. */
  fecha?: string | null;
  autoridad?: string | null;
  folio?: string | null;
  leido?: boolean;
  porOmision?: boolean;
  datos?: any;
}

export interface ResultadoGuardado {
  nuevos: number;
  actualizados: number;
  total: number;
}

/** AAAA-MM-DD de lo que venga, o null. Sin pasar por zona horaria. */
function fechaIso(v: any): string | null {
  if (!v) return null;
  const s = String(v);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  /* DD/MM/AAAA, que es como llega de algunas respuestas del portal. */
  const d = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (d) return `${d[3]}-${d[2]}-${d[1]}`;
  const t = new Date(s);
  if (Number.isNaN(t.getTime())) return null;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}`;
}

/**
 * Guarda lo que trajo la consulta en vivo. Idempotente: lo que ya está se
 * actualiza, no se duplica.
 *
 * **Lo que NUNCA se pisa es `leido: true`.** Si el SAT dejó de informar que una
 * notificación estaba leída —o se consultó la bolsa de pendientes, donde todo
 * viene como no leído— pisarlo haría que un acto ya atendido volviera a
 * aparecer como nuevo. Una vez leído, leído.
 *
 * Tampoco se pisa el documento ya descargado con un null: el listado viene sin
 * PDF a propósito, y volver a sincronizar no debería borrar lo que costó bajar.
 */
export async function guardarEntradas(
  companyId: string, entradas: EntradaBuzon[],
): Promise<ResultadoGuardado> {
  if (!entradas.length) return { nuevos: 0, actualizados: 0, total: 0 };

  let nuevos = 0, actualizados = 0;

  await transaction(async (client) => {
    for (const e of entradas) {
      const idSat = String(e.idSat || '').trim();
      if (!idSat) continue;

      const r = await client.query(
        `INSERT INTO sat_buzon
           (company_id, clase, id_sat, asunto, fecha, autoridad, folio, leido, por_omision, datos)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (company_id, clase, id_sat) DO UPDATE SET
           asunto       = COALESCE(EXCLUDED.asunto, sat_buzon.asunto),
           fecha        = COALESCE(EXCLUDED.fecha, sat_buzon.fecha),
           autoridad    = COALESCE(EXCLUDED.autoridad, sat_buzon.autoridad),
           folio        = COALESCE(EXCLUDED.folio, sat_buzon.folio),
           leido        = sat_buzon.leido OR EXCLUDED.leido,
           por_omision  = sat_buzon.por_omision OR EXCLUDED.por_omision,
           datos        = COALESCE(EXCLUDED.datos, sat_buzon.datos),
           visto_ultima = NOW()
         RETURNING (xmax = 0) AS es_nuevo`,
        [companyId, e.clase, idSat, e.asunto || null, fechaIso(e.fecha),
          e.autoridad || null, e.folio || null, !!e.leido, !!e.porOmision,
          e.datos ? JSON.stringify(e.datos) : null]);

      if (r.rows[0]?.es_nuevo) nuevos++; else actualizados++;
    }
  });

  return { nuevos, actualizados, total: entradas.length };
}

/**
 * Guarda el documento de una entrada.
 *
 * `nota` recoge lo que dijo el proveedor cuando no se pudo: SatGo responde
 * `descargaExitosa:false` cuando él mismo no logró bajarlo del SAT, y sin
 * guardarlo no habría forma de distinguir «este acto no tiene PDF» de «la
 * descarga falló y vale la pena reintentar».
 */
export async function guardarDocumento(
  companyId: string, clase: Clase, idSat: string,
  doc: {
    base64?: string | null; nombre?: string | null; nota?: string | null;
    /* Los otros DOS documentos de una notificación. El contrato de SatGo trae
     * tres y hasta ahora sólo cabía uno: se guardaba la notificación y se
     * tiraban el acto (qué te requieren) y el acuse (desde cuándo corre el
     * plazo), que son los que de verdad hacen falta ante un requerimiento. */
    acto?: string | null; actoNombre?: string | null;
    acuse?: string | null; acuseNombre?: string | null;
    /* El enlace al portal: la salida cuando el proveedor no pudo bajar nada. */
    enlace?: string | null;
  },
  /* Devuelve el texto que acaba de guardar, para que el llamador no tenga que
   * volver a preguntarlo a la base justo después de escribirlo. */
): Promise<{ texto: string | null; origen: string | null }> {
  /* EL TEXTO SE SACA AQUÍ, en el único sitio por el que pasa todo documento que
   * se guarda. Ponerlo en los llamadores (el repaso semanal, abrir una entrada,
   * el reintento) era garantizar que alguno se quedara sin él.
   *
   * Se leen los TRES: la notificación dice que te notificaron, pero el ACTO es
   * el que dice qué te piden y de cuánto. Leer sólo el primero dejaba fuera lo
   * que de verdad hay que leer. */
  const { texto, origen } = await textoDeLosDocumentos(doc);

  await query(
    `UPDATE sat_buzon
        SET documento        = COALESCE($4, documento),
            documento_nombre = COALESCE($5, documento_nombre),
            texto            = COALESCE($12, texto),
            texto_origen     = CASE WHEN $12 IS NOT NULL THEN $13 ELSE texto_origen END,
            texto_at         = CASE WHEN $12 IS NOT NULL THEN NOW() ELSE texto_at END,
            documento_acto         = COALESCE($7,  documento_acto),
            documento_acto_nombre  = COALESCE($8,  documento_acto_nombre),
            documento_acuse        = COALESCE($9,  documento_acuse),
            documento_acuse_nombre = COALESCE($10, documento_acuse_nombre),
            enlace           = COALESCE($11, enlace),
            descargado_at    = CASE WHEN $4 IS NOT NULL THEN NOW() ELSE descargado_at END,
            descarga_intentos = descarga_intentos + 1,
            /* Siempre, salga bien o mal. Es lo que deja al repaso semanal
             * distinguir «nunca se intentó» de «se intentó y falló», para no
             * reintentar lo mismo dos veces en la misma corrida. */
            intento_ultimo_at = NOW(),
            descarga_nota    = $6
      WHERE company_id=$1 AND clase=$2 AND id_sat=$3`,
    [companyId, clase, idSat, doc.base64 || null, doc.nombre || null, doc.nota || null,
      doc.acto || null, doc.actoNombre || null,
      doc.acuse || null, doc.acuseNombre || null, doc.enlace || null,
      texto, origen]);

  return { texto, origen };
}

/**
 * El texto de los documentos que traiga esta entrada, en orden de lectura.
 *
 * Devuelve `texto: null` cuando no se pudo sacar nada —y entonces NO se pisa lo
 * que hubiera guardado—. Un reintento fallido no puede borrar el texto que se
 * consiguió la vez anterior, igual que no borra el PDF.
 */
export async function textoDeLosDocumentos(doc: {
  base64?: string | null; acto?: string | null; acuse?: string | null;
}): Promise<{ texto: string | null; origen: string | null }> {
  const partes: Array<{ titulo: string; base64: string | null | undefined }> = [
    { titulo: 'NOTIFICACIÓN', base64: doc.base64 },
    { titulo: 'ACTO ADMINISTRATIVO', base64: doc.acto },
    { titulo: 'ACUSE DE NOTIFICACIÓN', base64: doc.acuse },
  ];

  const trozos: string[] = [];
  for (const p of partes) {
    if (!p.base64) continue;
    const { texto } = await textoDePdf(p.base64);
    if (texto) trozos.push(`───── ${p.titulo} ─────\n\n${texto}`);
  }
  if (!trozos.length) return { texto: null, origen: null };
  /* Si sólo vino uno, no hace falta el separador: estorba. */
  return {
    texto: trozos.length === 1 ? trozos[0].replace(/^─+ .+ ─+\n\n/, '') : trozos.join('\n\n'),
    origen: 'pdf',
  };
}

/**
 * LOS documentos guardados —en plural—, si los hay. Evita volver a pedírselos
 * al SAT.
 *
 * Devuelve los tres que puede tener una notificación: la notificación, el acto
 * y el acuse. Antes sólo leía `documento`, así que aunque el repaso semanal
 * bajara los tres, al abrir la entrada se veía uno y los otros dos quedaban en
 * la base sin que nadie pudiera llegar a ellos.
 *
 * El `WHERE` acepta que falte cualquiera de los tres con tal de que haya UNO:
 * en muchos actos el SAT sólo entrega el acuse, y exigir la notificación
 * dejaría fuera el único documento que existe.
 */
export async function documentoGuardado(
  companyId: string, clase: Clase, idSat: string,
): Promise<{
  base64: string | null; nombre: string | null;
  archivos: Array<{ nombre: string; base64: string }>;
  enlace: string | null;
  texto: string | null;
  textoOrigen: string | null;
} | null> {
  const r = (await query<any>(
    `SELECT documento, documento_nombre,
            documento_acto, documento_acto_nombre,
            documento_acuse, documento_acuse_nombre,
            enlace, texto, texto_origen
       FROM sat_buzon
      WHERE company_id=$1 AND clase=$2 AND id_sat=$3
        AND (documento IS NOT NULL
          OR documento_acto IS NOT NULL
          OR documento_acuse IS NOT NULL
          /* El texto sólo se persiste cuando hubo documento del que sacarlo,
           * así que esto no adelanta la salida de nada que aún falte por
           * bajar: cubre el caso de un PDF que se guardó y luego se purgó. */
          OR texto IS NOT NULL)`,
    [companyId, clase, idSat])).rows[0];
  if (!r) return null;

  /* El orden importa: la notificación, luego qué te requieren, luego desde
   * cuándo corre el plazo. Es el orden en que se leen. */
  const archivos: Array<{ nombre: string; base64: string }> = [];
  const meter = (base64: any, nombre: any, porOmision: string) => {
    if (base64) archivos.push({ nombre: nombre || porOmision, base64 });
  };
  meter(r.documento, r.documento_nombre, 'Notificación');
  meter(r.documento_acto, r.documento_acto_nombre, 'Acto administrativo');
  meter(r.documento_acuse, r.documento_acuse_nombre, 'Acuse de notificación');

  return {
    /* El primero que haya, para la pantalla que sólo sabe de un documento. */
    base64: archivos[0]?.base64 ?? null,
    nombre: archivos[0]?.nombre ?? null,
    archivos,
    /* El enlace al portal. Se guardaba y no se devolvía: la pantalla sabe
     * pintarlo, pero al leer del archivo le llegaba `undefined`, así que el
     * único recurso que queda cuando el proveedor no pudo bajar el PDF era
     * invisible justo en el caso para el que se guardó. */
    enlace: r.enlace ?? null,
    /* EL CONTENIDO, para leerlo en pantalla sin descargar nada. */
    texto: r.texto ?? null,
    textoOrigen: r.texto_origen ?? null,
  };
}

/**
 * Lo guardado de una empresa, lo más reciente arriba.
 *
 * El documento NO se trae en el listado: son cientos de kilobytes por renglón y
 * la pantalla sólo necesita saber si existe.
 */
export async function listarGuardado(
  companyId: string, opciones: { clase?: Clase; meses?: number; desde?: string } = {},
) {
  const ps: any[] = [companyId];
  let w = 'company_id=$1';

  if (opciones.clase) { ps.push(opciones.clase); w += ` AND clase=$${ps.length}`; }
  if (opciones.desde) { ps.push(opciones.desde); w += ` AND fecha >= $${ps.length}::date`; }
  else if (opciones.meses) {
    ps.push(String(opciones.meses));
    w += ` AND fecha >= (${HOY_MX} - ($${ps.length} || ' months')::interval)`;
  }

  return (await query<any>(
    `SELECT id, clase, id_sat, asunto, fecha, autoridad, folio, leido, por_omision,
            datos, documento_nombre, descargado_at, descarga_intentos, descarga_nota,
            (documento IS NOT NULL) AS tiene_documento,
            visto_primera, visto_ultima
       FROM sat_buzon
      WHERE ${w}
      ORDER BY fecha DESC NULLS LAST, visto_primera DESC`, ps)).rows;
}

/** Marca uno como leído. No hay vuelta atrás: leído es leído. */
export async function marcarLeido(companyId: string, clase: Clase, idSat: string) {
  await query(
    'UPDATE sat_buzon SET leido=true, visto_ultima=NOW() WHERE company_id=$1 AND clase=$2 AND id_sat=$3',
    [companyId, clase, idSat]);
}

/**
 * Guarda el texto que el contribuyente pegó del portal del SAT.
 *
 * ESTO NO ES UN PARCHE, Y CONVIENE QUE SE ENTIENDA POR QUÉ.
 *
 * El contrato de SatGo tiene un solo endpoint de comunicados, y su
 * `ComunicadoFile` tiene exactamente diez campos. Ninguno lleva el cuerpo. Y el
 * cuerpo existe: el SAT lo publica como HTML dentro de su portal, con tablas de
 * periodos, importes y diferencias. El proveedor no lo expone, así que NEXO no
 * puede traerlo por su cuenta por mucho que se reintente.
 *
 * Pero guardarlo sí aporta algo que el portal no da: PERMANENCIA. El buzón del
 * SAT no conserva los comunicados para siempre; NEXO guarda veinte años. El día
 * que el SAT lo quite, esta copia será la única que haya.
 *
 * Se anota QUIÉN lo pegó, y no por burocracia: este texto no viene del SAT, lo
 * transcribió una persona, y dentro de tres años hay que poder distinguir lo
 * que certificó el SAT de lo que copió alguien.
 */
export async function guardarTextoDePortal(
  companyId: string, clase: Clase, idSat: string,
  texto: string, usuarioId?: string | null,
): Promise<{ guardado: boolean; caracteres: number; motivo?: string }> {
  const limpio = String(texto || '').trim();

  /* Un texto vacío no se guarda: dejaría el registro diciendo que hay cuerpo
   * —con fecha y firma de quien lo puso— cuando no hay nada. Peor que el hueco
   * honesto que había antes. */
  if (!limpio) {
    return { guardado: false, caracteres: 0, motivo: 'No llegó texto que guardar.' };
  }

  const r = await query(
    `UPDATE sat_buzon
        SET texto = $4, texto_origen = 'portal', texto_at = NOW(), texto_por = $5
      WHERE company_id = $1 AND clase = $2 AND id_sat = $3`,
    [companyId, clase, idSat, limpio, usuarioId || null]);

  if (!r.rowCount) {
    return {
      guardado: false, caracteres: 0,
      motivo: 'Ese mensaje no está en el archivo de esta empresa. Sincroniza el buzón y vuelve a intentarlo.',
    };
  }
  return { guardado: true, caracteres: limpio.length };
}

/**
 * Borra lo que pasó de los dos años.
 *
 * Se mide por la **fecha del acto**, no por cuándo se guardó: lo que importa es
 * la antigüedad de lo que el SAT notificó. Lo que no trae fecha se mide por
 * cuándo se vio por primera vez, que es lo más parecido que hay.
 *
 * Devuelve cuántos borró, para que quien la llame pueda dejarlo escrito.
 */
export async function purgarAntiguos(
  opciones: { companyId?: string; meses?: number } = {},
): Promise<number> {
  const meses = Math.max(1, Number(opciones.meses) || RETENCION_MESES);
  const ps: any[] = [String(meses)];
  let w = `(COALESCE(fecha, (${enMexico('visto_primera')})::date)
             < (${HOY_MX} - ($1 || ' months')::interval))`;
  if (opciones.companyId) { ps.push(opciones.companyId); w += ` AND company_id=$${ps.length}`; }

  const r = await query(`DELETE FROM sat_buzon WHERE ${w}`, ps);
  return r.rowCount || 0;
}

/** Qué hay guardado, para el contador del Panel fiscal y la pantalla de arriba. */
export async function resumenGuardado(companyId: string) {
  const r = (await query<any>(
    `SELECT clase,
            count(*)::int                                   AS total,
            count(*) FILTER (WHERE NOT leido)::int          AS sin_leer,
            count(*) FILTER (WHERE documento IS NOT NULL)::int AS con_documento,
            min(fecha)                                      AS mas_antiguo,
            max(fecha)                                      AS mas_reciente
       FROM sat_buzon WHERE company_id=$1 GROUP BY clase`, [companyId])).rows;

  const vacio = { total: 0, sinLeer: 0, conDocumento: 0, masAntiguo: null, masReciente: null };
  const out: Record<string, typeof vacio> = {
    comunicado: { ...vacio }, notificacion: { ...vacio }, requerimiento: { ...vacio },
  };
  for (const x of r) {
    out[x.clase] = {
      total: x.total, sinLeer: x.sin_leer, conDocumento: x.con_documento,
      masAntiguo: x.mas_antiguo, masReciente: x.mas_reciente,
    };
  }
  return out;
}

/**
 * La FICHA de una entrada: lo que el SAT mandó, sin el documento.
 *
 * Sirve para armar algo legible cuando no hay PDF del que sacar texto. Pesa
 * poco a propósito: los documentos no entran en el SELECT.
 */
export async function fichaDeEntrada(
  companyId: string, clase: Clase, idSat: string,
): Promise<{ asunto: string | null; fecha: string | null; clase: Clase; datos: any } | null> {
  const r = (await query<any>(
    `SELECT asunto, fecha, clase, datos
       FROM sat_buzon WHERE company_id=$1 AND clase=$2 AND id_sat=$3`,
    [companyId, clase, idSat])).rows[0];
  if (!r) return null;
  return {
    asunto: r.asunto ?? null,
    fecha: r.fecha ? fechaIso(r.fecha) : null,
    clase: r.clase,
    datos: r.datos ?? {},
  };
}

/**
 * LOS REQUERIMIENTOS SIN LEER, de varias empresas a la vez.
 *
 * POR QUÉ ASÍ. Un requerimiento obliga y corre plazo; un comunicado no. Quien
 * lleva varias empresas no puede estar abriendo el panel de cada una a ver si
 * llegó algo: la alerta tiene que decir CUÁL empresa y QUÉ llegó, de una.
 *
 * Y NO trae el documento ni el texto: es un aviso, no una lectura. El contenido
 * se abre después, en la pantalla de esa empresa.
 */
export async function requerimientosSinLeer(
  companyIds: string[], opciones: { dias?: number } = {},
): Promise<Array<{
  companyId: string; empresa: string | null; rfc: string | null;
  idSat: string; asunto: string | null; fecha: string | null;
  autoridad: string | null; folio: string | null; vistoPrimera: string | null;
}>> {
  if (!companyIds.length) return [];
  const ps: any[] = [companyIds];
  let w = '';
  if (opciones.dias && opciones.dias > 0) {
    ps.push(String(Math.floor(opciones.dias)));
    w = ` AND COALESCE(b.fecha, (${enMexico('b.visto_primera')})::date)
              >= (${HOY_MX} - ($2 || ' days')::interval)`;
  }

  const r = await query<any>(
    `SELECT b.company_id, b.id_sat, b.asunto, b.fecha, b.autoridad, b.folio,
            b.visto_primera, c.business_name AS empresa, c.rfc
       FROM sat_buzon b
       JOIN companies c ON c.id = b.company_id
      WHERE b.company_id = ANY($1)
        AND b.clase = 'requerimiento'
        AND NOT b.leido
        AND c.deleted_at IS NULL${w}
      ORDER BY b.fecha DESC NULLS LAST, b.visto_primera DESC`, ps);

  return r.rows.map((x) => ({
    companyId: x.company_id,
    empresa: x.empresa ?? null,
    rfc: x.rfc ?? null,
    idSat: x.id_sat,
    asunto: x.asunto ?? null,
    fecha: x.fecha ? fechaIso(x.fecha) : null,
    autoridad: x.autoridad ?? null,
    folio: x.folio ?? null,
    vistoPrimera: x.visto_primera ? new Date(x.visto_primera).toISOString() : null,
  }));
}
