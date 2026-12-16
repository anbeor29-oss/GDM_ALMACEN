/**
 * Cargador de face-api.js para el checador facial (kiosco y enrolamiento).
 *
 * Extrae el DESCRIPTOR de 128 flotantes EN EL NAVEGADOR/DISPOSITIVO; al backend
 * nunca va la foto, solo el descriptor —que es lo que el servidor ya sabe enrolar
 * e identificar (1:N)—. Usa la fork @vladmandic/face-api con el detector ligero
 * TinyFaceDetector.
 *
 * CARGA DESDE EL MISMO ORIGEN (self-host) — 2026-09-28. Antes la librería (~1.3 MB)
 * y los 3 modelos (~7 MB, el de reconocimiento pesa 6.4 MB) se bajaban de un CDN
 * (jsdelivr). En celulares modestos con datos móviles esa descarga se atoraba y el
 * kiosco «no abría» hasta reiniciar el equipo. Ahora se sirven de la propia app
 * (Render), que el navegador cachea tras la primera vez; el CDN queda solo como
 * RESPALDO por si el archivo local faltara. Los .bin viven en frontend/public/models
 * y la librería en frontend/public/vendor.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * EL BACKEND DE TENSORFLOW SE ELIGE A PROPÓSITO — 2026-12-16
 *
 * Al dar de alta un usuario nuevo de kiosco saltaba:
 *
 *     The highest priority backend 'wasm' has not yet been initialized.
 *     Make sure to await tf.ready() or await tf.setBackend() before calling
 *     other methods
 *
 * El bundle trae TensorFlow.js 4.22 con TRES backends registrados —`cpu`,
 * `webgl` y `wasm`— y aquí no se esperaba a ninguno: se cargaban los modelos y
 * se detectaban caras a pelo. `webgl` y `wasm` tienen LA MISMA prioridad (2), y
 * `webgl` gana el desempate sólo mientras exista. En un equipo sin WebGL
 * —tablet vieja, aceleración por hardware apagada, driver vetado por Chrome—
 * gana `wasm`, que arranca de forma ASÍNCRONA porque tiene que bajar y compilar
 * un binario. Tocar TensorFlow antes de que termine es justo lo que describe el
 * mensaje.
 *
 * Por qué se rompió ahora y no antes: en los equipos con WebGL el backend queda
 * listo enseguida y el fallo no se ve. Es un error que sólo aparece en los
 * equipos más modestos, que son precisamente los que se usan de kiosco.
 *
 * Qué se hace ahora, en este orden:
 *
 *   1. **WebGL.** No hay nada que bajar: ya está en el navegador.
 *   2. **WASM**, con los binarios del MISMO ORIGEN y el CDN de respaldo, igual
 *      que la librería y los modelos. Medido en este proyecto: va a la par de
 *      WebGL (~28 ms contra ~33 ms por cuadro).
 *   3. **CPU**, como último recurso para que el kiosco siga funcionando.
 *
 * Y siempre `await tf.ready()` antes de tocar nada.
 *
 * LO QUE PASABA ADEMÁS, Y NO SE VEÍA: sin binarios locales, TensorFlow los pedía
 * a `/vendor/tfjs-backend-wasm-simd.wasm`, donde no están. El SPA responde el
 * index.html con **status 200**, así que no hay 404 que delate nada: TensorFlow
 * intenta instanciar HTML como WebAssembly, falla, y cae a CPU en silencio. CPU
 * es **18 veces más lento** (medido: ~455 ms contra ~33 ms por cuadro, y eso en
 * un equipo de escritorio), o sea un kiosco que parece colgado. Por eso aquí se
 * mira el `content-type` antes de dar por bueno el archivo local.
 *
 * Los binarios se subieron el 16/12/2026 a public/vendor/ (1.17 MB los tres).
 * Ojo si alguna vez parecen no estar: el service worker llego a guardar el
 * index.html BAJO la URL del .wasm, y como esa rama es cache-first el equipo
 * servia el veneno para siempre. Esta arreglado en public/sw.js —se mira el
 * content-type antes de guardar— pero es el primer sitio donde mirar si el
 * checador vuelve a caer a CPU sin motivo. Ver docs/ERRORES_Y_SOLUCIONES.md #145.
 */
const LOCAL_JS = `${import.meta.env.BASE_URL}vendor/face-api.js`;
const LOCAL_MODELS = `${import.meta.env.BASE_URL}models`;
/** Los .wasm van junto a la librería: es donde TensorFlow los busca por omisión. */
const LOCAL_WASM = `${import.meta.env.BASE_URL}vendor/`;
const CDN_JS = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api/dist/face-api.js';
const CDN_MODELS = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model';
/** El CDN de los .wasm lleva la versión que pide el propio bundle (`tf.version_wasm`):
 *  un binario de otra versión no casa con el JS que lo carga. */
const cdnWasm = (version: string) =>
  `https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-backend-wasm@${version}/dist/`;

let cargando: Promise<any> | null = null;
let backendElegido: string | null = null;

/** Inyecta el <script> de face-api. Resuelve solo si `window.faceapi` quedó
 *  disponible: si el servidor devolvió el index.html del SPA (404 disfrazado de
 *  200), el onload dispara pero faceapi sigue indefinido → se rechaza para poder
 *  caer al CDN. */
function cargarScript(src: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const ya = (window as any).faceapi;
    if (ya) { resolve(ya); return; }
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = () => {
      const f = (window as any).faceapi;
      if (f) resolve(f); else reject(new Error('face-api.js no expuso faceapi'));
    };
    s.onerror = () => reject(new Error('no se pudo bajar face-api.js'));
    document.head.appendChild(s);
  });
}

async function cargarModelos(faceapi: any, base: string) {
  await faceapi.nets.tinyFaceDetector.loadFromUri(base);
  await faceapi.nets.faceLandmark68Net.loadFromUri(base);
  await faceapi.nets.faceRecognitionNet.loadFromUri(base);
}

/**
 * ¿Ese archivo falta DE VERDAD?
 *
 * El SPA responde el index.html con status 200 a cualquier ruta que no exista,
 * así que «200» no significa que el archivo esté: hay que mirar el tipo. Un
 * `text/html` donde se esperaba un `.wasm` es el 404 disfrazado.
 *
 * Si no se puede ni preguntar (la red se cayó, un proxy rechaza el HEAD) se
 * responde que NO falta: se intenta igual, y si de verdad no está, el intento
 * fallará y se caerá al CDN. Mejor un intento de más que descartar por las
 * buenas el archivo local, que es el camino rápido.
 */
async function faltaDeVerdad(url: string): Promise<boolean> {
  try {
    const r = await fetch(url, { method: 'HEAD' });
    if (!r.ok) return true;
    return (r.headers.get('content-type') || '').toLowerCase().includes('text/html');
  } catch {
    return false;
  }
}

/**
 * Deja TensorFlow listo y devuelve el backend que quedó activo.
 *
 * Es lo que faltaba: sin esto, cargar un modelo toca un backend a medio
 * arrancar. Nunca lanza —un kiosco que no abre es peor que uno lento—, así que
 * en el peor caso devuelve lo que TensorFlow haya escogido por su cuenta.
 */
async function prepararBackend(faceapi: any): Promise<string> {
  const tf = faceapi?.tf;
  /* Alguna versión de la librería podría no exponer `tf`. No es motivo para
   * dejar al kiosco sin cámara: se sigue como hasta ahora. */
  if (!tf?.setBackend || !tf?.ready) return 'desconocido';

  const intentar = async (nombre: string): Promise<boolean> => {
    try {
      if (!(await tf.setBackend(nombre))) return false;
      await tf.ready();
      return tf.getBackend() === nombre;
    } catch {
      return false;
    }
  };

  // 1) WebGL: no hay nada que bajar, ya viene en el navegador.
  if (await intentar('webgl')) return 'webgl';

  /* 2) WASM: va a la par de WebGL, pero hay que decirle de dónde saca el binario.
   *
   * SOLO HAY UN INTENTO, y por eso la ruta se decide ANTES de gastarlo.
   * TensorFlow descarta el backend en cuanto su inicialización falla una vez
   * («Initialization of backend wasm failed»), así que un segundo
   * `setBackend('wasm')` devuelve false sin volver a probar. Intentar primero
   * el local «por si acaso» y guardar el CDN de respaldo NO funciona: el
   * intento fallido quema el backend y el respaldo no llega a usarse —se
   * comprobó, y acababa en CPU—. De ahí que se mire antes si el archivo local
   * está de verdad, y se apunte de una vez al sitio bueno. */
  if (typeof tf.setWasmPaths === 'function') {
    const version = tf.version_wasm || tf.version?.tfjs || '';
    const falta = await faltaDeVerdad(`${LOCAL_WASM}tfjs-backend-wasm-simd.wasm`);
    const ruta = falta && version ? cdnWasm(version) : LOCAL_WASM;

    try { tf.setWasmPaths(ruta); } catch { /* seguimos a CPU */ }
    if (await intentar('wasm')) return 'wasm';
  }

  /* 3) CPU. Funciona en cualquier equipo, pero es ~18 veces más lento: el kiosco
   *    va a ir a tirones. Se deja dicho en la consola para que «parece colgado»
   *    no haya que diagnosticarlo a ciegas. */
  await intentar('cpu');
  const fin = tf.getBackend() || 'cpu';
  if (fin === 'cpu') {
    console.warn(
      '[checador] TensorFlow quedó en CPU: ni WebGL ni WASM están disponibles. ' +
      'El reconocimiento facial va a ir MUY lento (~18x). Revisa que la ' +
      'aceleración por hardware del navegador esté encendida, o que los ' +
      'binarios .wasm estén servidos en /vendor/.'
    );
  }
  return fin;
}

export function cargarFaceApi(): Promise<any> {
  if (cargando) return cargando;
  cargando = (async () => {
    // 1) Librería: primero del MISMO ORIGEN; si falta, del CDN.
    let faceapi: any;
    try { faceapi = await cargarScript(LOCAL_JS); }
    catch { faceapi = await cargarScript(CDN_JS); }
    if (!faceapi) throw new Error('No se pudo cargar face-api.js (revisa la conexión).');
    /* 2) EL BACKEND, ANTES QUE LOS MODELOS. Cargar un modelo ya toca TensorFlow:
     *    hacerlo con el backend a medio arrancar es lo que levantaba el error de
     *    'wasm has not yet been initialized' que trajo todo esto. */
    backendElegido = await prepararBackend(faceapi);
    // 3) Modelos: mismo origen primero, CDN de respaldo.
    try { await cargarModelos(faceapi, LOCAL_MODELS); }
    catch { await cargarModelos(faceapi, CDN_MODELS); }
    return faceapi;
  })();
  // Si la carga falla del todo, se limpia para permitir un reintento posterior.
  cargando.catch(() => { cargando = null; backendElegido = null; });
  return cargando;
}

/** Qué backend quedó usando el checador, para poder decirlo en pantalla. `null`
 *  mientras no se haya cargado. Saber si está en CPU es media diagnosis cuando
 *  alguien reporta que «el kiosco va lentísimo». */
export function backendEnUso(): string | null {
  return backendElegido;
}

/** Extrae el descriptor (128 flotantes) del rostro en el video, o null si no hay.
 *  inputSize 224 (antes 320): la mitad de cómputo por cuadro, para que el celular
 *  no se sature manteniendo la cámara y la inferencia continua. */
export async function descriptorDeVideo(video: HTMLVideoElement): Promise<{ descriptor: number[]; box: any } | null> {
  const faceapi = await cargarFaceApi();
  const det = await faceapi
    .detectSingleFace(video, new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.5 }))
    .withFaceLandmarks()
    .withFaceDescriptor();
  if (!det?.descriptor) return null;
  return { descriptor: Array.from(det.descriptor as Float32Array), box: det.detection?.box };
}
