/*
 * Service worker de GDM NEXO — mínimo y seguro para no servir bundles viejos.
 *
 *  · Navegaciones (abrir una pantalla): NETWORK-FIRST. Siempre baja el HTML
 *    fresco cuando hay red; si no hay, sirve el último que cachó (para que el
 *    kiosco de la tableta abra aunque el wifi se caiga un momento).
 *  · Estáticos con hash de Vite (/assets/...): cache-first (el nombre cambia en
 *    cada build, así que nunca queda viejo).
 *  · Modelos faciales y librería (/models/..., /vendor/...): cache-first — pesan
 *    ~7 MB y son estáticos; así el checador los baja UNA vez y luego los sirve del
 *    caché (rápido y sin datos móviles). Al cambiar de versión se sube CACHE.
 *  · Todo lo demás —API (otro origen), etc.— pasa de largo.
 *
 * Existe sobre todo para que la app sea INSTALABLE como PWA en tabletas/celulares.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * NO SE GUARDA EL index.html BAJO LA URL DE OTRA COSA — 2026-12-16
 *
 * Aquí se guardaba toda respuesta con `r.ok`, y `r.ok` es TRUE para el
 * index.html: el SPA responde 200 a cualquier ruta que no exista. Así que
 * pedir un archivo que todavía no estaba subido —pasó con
 * `/vendor/tfjs-backend-wasm-simd.wasm`— guardaba el index.html BAJO ESA URL.
 *
 * Y esta rama es cache-first, o sea que el veneno es permanente: cuando el
 * archivo de verdad se sube, el equipo sigue sirviendo el HTML de su caché y no
 * vuelve a preguntar nunca. Un kiosco envenenado no se cura solo ni recargando.
 *
 * Por eso ahora se mira el CONTENT-TYPE antes de guardar: un `text/html` donde
 * se pidió un .wasm, un .bin o un .js no se guarda —se devuelve, para no
 * cambiar lo que ve quien lo pidió, pero no se queda—.
 *
 * Y por eso CACHE sube a v3: es lo único que limpia los equipos que YA tienen
 * el index.html guardado como si fuera un binario. Sin subir la versión, el
 * arreglo no llega a los kioscos que más lo necesitan.
 */
const CACHE = 'gdm-nexo-v3';
const SHELL = '/checador/kiosco';

self.addEventListener('install', () => { self.skipWaiting(); });

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const claves = await caches.keys();
    await Promise.all(claves.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch { return; }
  if (url.origin !== self.location.origin) return; // API y CDNs pasan de largo

  // Navegación → red primero, caché de respaldo.
  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      try {
        const r = await fetch(req);
        const c = r.clone();
        caches.open(CACHE).then((k) => k.put(SHELL, c)).catch(() => {});
        return r;
      } catch {
        return (await caches.match(req)) || (await caches.match(SHELL)) || Response.error();
      }
    })());
    return;
  }

  // Estáticos con hash de Vite + modelos/librería facial → caché primero.
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/models/') || url.pathname.startsWith('/vendor/')) {
    e.respondWith((async () => {
      const hit = await caches.match(req);
      if (hit) return hit;
      const r = await fetch(req);
      /* Guardar sólo si de verdad es lo que se pidió. Ver la nota de arriba: un
       * 200 no lo garantiza, y lo que se guarda aquí se queda para siempre. */
      if (r.ok && esLoQueSePidio(url.pathname, r)) {
        const c = r.clone();
        caches.open(CACHE).then((k) => k.put(req, c)).catch(() => {});
      }
      return r;
    })());
  }
});

/**
 * ¿La respuesta es la clase de archivo que se pidió, o el index.html del SPA?
 *
 * Se mira el content-type porque el status no sirve: el SPA contesta 200 a
 * cualquier ruta. Sólo se rechaza el caso claro —pedir un binario y recibir
 * HTML—; ante la duda se guarda, porque un falso negativo sólo cuesta volver a
 * bajar el archivo, y un falso positivo deja al equipo envenenado.
 */
function esLoQueSePidio(ruta, res) {
  const tipo = (res.headers.get('content-type') || '').toLowerCase();
  if (!tipo.includes('text/html')) return true;      // no es el index: adelante
  return /\.html?$/.test(ruta);                       // salvo que se pidiera HTML
}
