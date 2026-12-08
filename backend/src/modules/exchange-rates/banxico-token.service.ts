/**
 * El token del SIE de Banxico: dónde vive y cómo se pide.
 *
 * EL PROBLEMA QUE ESTO RESUELVE
 * `BANXICO_TOKEN` es el interruptor del tipo de cambio. Sin él, el reloj de las
 * 05:30 no actualiza nada y toda la facturación en moneda extranjera queda
 * esperando una captura a mano. Vivía SÓLO en las variables de entorno de
 * Render, y eso significa que para encenderlo hacía falta alguien con acceso al
 * panel de infraestructura, que espere el reinicio del servicio y que sepa que
 * el token existe. La persona que DESCUBRE el problema —lo ve en Facturas →
 * Tipos de cambio → Bitácora, en el renglón diario «OMITIDO: falta el token de
 * Banxico»— normalmente no es ésa.
 *
 * Ahora se captura en la misma pantalla donde se descubre que falta, se guarda
 * cifrado en la base, y el reloj lo toma en la siguiente corrida sin reiniciar
 * nada.
 *
 * ORDEN DE BÚSQUEDA: primero la BASE, luego la VARIABLE DE ENTORNO. Así, un
 * despliegue que ya la tenía puesta sigue igual, y quien capture el token desde
 * la pantalla puede además corregir uno viejo sin tocar Render.
 *
 * NO HAY PUERTA DE SALIDA. Ninguna ruta devuelve el token. Se puede saber si
 * hay o no, y ver sus últimos 4 caracteres para reconocer cuál se guardó.
 */
import { query } from '../../config/database';
import { cifrar, descifrarTexto, bovedaLista } from '../sat-descarga/boveda';
import logger from '../../middleware/logger';

/** Últimos 4 caracteres, para reconocerlo sin revelarlo. */
const cola = (s: string) => (s.length <= 4 ? '••••' : s.slice(-4));

/* Cache corto. El token se pide en cada consulta a Banxico (y son varias por
 * corrida: una por moneda, más los reintentos). Treinta segundos evitan ese
 * tráfico sin que un token recién capturado tarde en entrar: la pantalla que lo
 * guarda invalida el cache en el acto. */
let memo: { valor: string | null; hasta: number } | null = null;
const VIGENCIA_MS = 30_000;

/** Olvida lo recordado. Se llama al guardar, para que el token nuevo entre ya. */
export function olvidarTokenBanxico(): void { memo = null; }

/**
 * El token a usar, o `null` si no hay ninguno configurado.
 * Primero la base (capturado en pantalla), luego la variable de entorno.
 */
export async function tokenBanxico(): Promise<string | null> {
  if (memo && Date.now() < memo.hasta) return memo.valor;

  let valor: string | null = null;
  try {
    const r = await query<any>(`SELECT token FROM banxico_config WHERE id = 1`);
    const guardado = r.rows[0]?.token;
    if (guardado && bovedaLista()) valor = descifrarTexto(guardado) || null;
    else if (guardado && !bovedaLista()) {
      /* Hay token guardado pero no se puede descifrar. Decirlo: si no, el
       * sistema se comporta como si nunca lo hubieran capturado y la persona
       * vuelve a teclearlo una y otra vez sin entender por qué no sirve. */
      logger.error(
        '[banxico] Hay un token guardado en la base pero falta SAT_VAULT_KEY para descifrarlo. ' +
        'El tipo de cambio seguirá sin actualizarse hasta que esa variable exista.',
      );
    }
  } catch (e: any) {
    /* La tabla puede no existir todavía (despliegue a medias). No es motivo
     * para tumbar la consulta: se cae a la variable de entorno. */
    logger.warn(`[banxico] No se pudo leer banxico_config: ${e.message}`);
  }

  if (!valor) valor = process.env.BANXICO_TOKEN?.trim() || null;

  memo = { valor, hasta: Date.now() + VIGENCIA_MS };
  return valor;
}

/** ¿Hay token, de dónde sale y cómo termina? Para la pantalla. Nunca el token. */
export async function estadoTokenBanxico(): Promise<{
  hay: boolean;
  origen: 'base' | 'entorno' | null;
  cola: string | null;
  actualizado: string | null;
  bovedaLista: boolean;
}> {
  let enBase: { token?: string; cola?: string; updated_at?: Date } = {};
  try {
    const r = await query<any>(`SELECT token, cola, updated_at FROM banxico_config WHERE id = 1`);
    enBase = r.rows[0] || {};
  } catch { /* tabla aún no creada */ }

  if (enBase.token) {
    return {
      hay: true,
      origen: 'base',
      cola: enBase.cola || null,
      actualizado: enBase.updated_at ? new Date(enBase.updated_at).toISOString() : null,
      bovedaLista: bovedaLista(),
    };
  }
  const env = process.env.BANXICO_TOKEN?.trim();
  return {
    hay: !!env,
    origen: env ? 'entorno' : null,
    cola: env ? cola(env) : null,
    actualizado: null,
    bovedaLista: bovedaLista(),
  };
}

/** Guarda el token cifrado. `null` lo borra (para volver a la variable de entorno). */
export async function guardarTokenBanxico(token: string | null, userId?: string): Promise<void> {
  const limpio = token?.trim() || null;
  if (limpio && !bovedaLista()) {
    throw new Error(
      'Falta la variable SAT_VAULT_KEY en el servidor: sin ella el token no se puede guardar cifrado.',
    );
  }
  await query(
    `INSERT INTO banxico_config (id, token, cola, updated_at, updated_by)
     VALUES (1, $1, $2, NOW(), $3)
     ON CONFLICT (id) DO UPDATE
       SET token = $1, cola = $2, updated_at = NOW(), updated_by = $3`,
    [limpio ? cifrar(limpio) : null, limpio ? cola(limpio) : null, userId || null],
  );
  olvidarTokenBanxico();
}

/**
 * Prueba el token contra Banxico SIN guardarlo: una consulta real a la serie del
 * FIX. Así la pantalla puede decir «sirve» o «Banxico lo rechazó» en el momento
 * de capturarlo, en vez de que el usuario se entere mañana a las 05:30.
 */
export async function probarTokenBanxico(token: string): Promise<{ ok: boolean; mensaje: string }> {
  const url = 'https://www.banxico.org.mx/SieAPIRest/service/v1/series/SF43718/datos/oportuno';
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const r = await fetch(url, {
      headers: { 'Bmx-Token': token.trim(), Accept: 'application/json' },
      signal: ctrl.signal,
    });
    /* 400 también es token malo, no una peticion mal armada: la URL y la serie
     * van fijas en el código, así que lo único que varía es el token. Comprobado
     * contra Banxico el 08/12/2026: con un token inventado contesta 400. */
    if (r.status === 400 || r.status === 401 || r.status === 403) {
      return {
        ok: false,
        mensaje: 'Banxico rechazó el token. Revísalo: se copia completo, de un tirón, '
          + 'sin espacios ni saltos de línea.',
      };
    }
    if (!r.ok) return { ok: false, mensaje: `Banxico respondió HTTP ${r.status}.` };
    const j: any = await r.json();
    const dato = j?.bmx?.series?.[0]?.datos?.[0];
    if (!dato) return { ok: false, mensaje: 'Banxico respondió sin datos; revisa el token.' };
    return { ok: true, mensaje: `Funciona. Último FIX publicado: ${dato.dato} (${dato.fecha}).` };
  } catch (e: any) {
    const porTiempo = e?.name === 'AbortError';
    return {
      ok: false,
      mensaje: porTiempo
        ? 'Banxico no respondió a tiempo. Vuelve a intentar; no se guardó nada.'
        : `No se pudo consultar a Banxico: ${e.message}`,
    };
  } finally {
    clearTimeout(t);
  }
}
