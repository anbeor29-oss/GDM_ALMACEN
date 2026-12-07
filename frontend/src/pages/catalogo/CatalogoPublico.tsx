/**
 * Catálogo web público — la página que la empresa reparte por enlace.
 *
 * Ruta pública `/c/:slug`, SIN login: igual que la tienda `/t/:slug`, pero aquí
 * no se compra, se PIDE PRECIO. El visitante arma un carrito, se identifica y
 * recibe un folio de cotización; del otro lado nace una cotización ABIERTA que
 * la empresa sigue y acaba facturando.
 *
 * Tres decisiones que se ven en pantalla:
 *
 *  · LA MINIATURA ES DE ~2.5 cm (95 px), no de medio centímetro. A 96 ppp,
 *    medio centímetro son 19 píxeles: más chico que una letra, y entonces la
 *    foto no dice qué es el producto, que es justo para lo que está. La grande
 *    (900 px) se abre al hacer clic.
 *  · EL PRECIO QUE SE MUESTRA NO ES EL QUE SE COTIZA. El servidor lo vuelve a
 *    leer del catálogo al crear la cotización; aquí es informativo.
 *  · TRES PASOS, no un formulario largo: catálogo → quién eres → tu folio. La
 *    ventanita del folio no se cierra sola.
 *  · AL CERRAR EL FOLIO SE ACABA LA VISITA. No se regresa al catálogo: la
 *    solicitud ya se mandó, y volver a la lista con el carrito vacío invita a
 *    mandar otra sin querer. Se intenta cerrar la pestaña —sólo funciona si el
 *    navegador la abrió por enlace de otra página— y si no se puede, queda una
 *    despedida con el folio a la vista y la salida clara.
 */
import { useState, useEffect, useMemo, useCallback } from 'react';
import { useParams } from 'react-router-dom';
import {
  ShoppingCart, Plus, Minus, X, Loader2, CheckCircle, Search, PackageX,
  ImageOff, Building2, ArrowLeft, Send, FileText, AlertCircle,
} from 'lucide-react';

const BASE = (import.meta.env.VITE_API_BASE
  ? String(import.meta.env.VITE_API_BASE).replace(/\/+$/, '') + '/api/v1'
  : '/api/v1') + '/catalogo-web';

/** La miniatura de la rejilla: ~2.5 cm en una pantalla de 96 ppp. */
const MINI = 95;

type Producto = {
  id: string; sku: string | null; nombre: string; descripcion: string | null;
  precio: number | null; unidad: string | null; unidadSat: string; claveSat: string;
  fotos: string[];
};
type Catalogo = {
  slug: string; empresa: string; titulo: string | null; mensaje: string | null;
  mostrarPrecios: boolean;
};
type Renglon = { producto: Producto; cantidad: number };

const fmt = (n: number) => n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (n: number) => `$${fmt(n)}`;

export function CatalogoPublicoPage() {
  const { slug = '' } = useParams();

  const [cat, setCat] = useState<Catalogo | null>(null);
  const [error, setError] = useState('');
  const [cargando, setCargando] = useState(true);

  const [productos, setProductos] = useState<Producto[]>([]);
  const [busq, setBusq] = useState('');
  const [texto, setTexto] = useState('');          // lo que ya se buscó
  const [pagina, setPagina] = useState(1);
  const [hayMas, setHayMas] = useState(false);
  const [cargandoMas, setCargandoMas] = useState(false);

  const [carrito, setCarrito] = useState<Renglon[]>([]);
  const [carritoAbierto, setCarritoAbierto] = useState(false);
  const [paso, setPaso] = useState<'catalogo' | 'datos' | 'listo' | 'fin'>('catalogo');
  const [foto, setFoto] = useState<{ id: string; nombre: string } | null>(null);

  /* Datos de quien pide. El tipo de persona cambia la etiqueta del nombre, que
   * es lo único que de verdad cambia: una razón social no es «tu nombre». */
  const [persona, setPersona] = useState<'FISICA' | 'MORAL'>('FISICA');
  const [form, setForm] = useState({
    nombre: '', rfc: '', email: '', telefono: '',
    calle: '', colonia: '', cp: '', ciudad: '', comentario: '',
  });
  const [enviando, setEnviando] = useState(false);
  const [msg, setMsg] = useState('');
  /* EL AVISO DEL ENVÍO VA APARTE, Y DENTRO DEL PANEL.
   *
   * Estaba junto con `msg`, que se pinta en el catálogo. Con el panel abierto
   * —y en un teléfono el panel es TODA la pantalla— el visitante pulsaba
   * «Enviar mi solicitud», el servidor contestaba «deja un correo o un
   * teléfono» y el texto aparecía detrás, donde nadie lo ve: desde su silla,
   * el botón no hacía nada. Pasó en vivo el 05/12/2026. */
  const [errEnvio, setErrEnvio] = useState('');
  /* Qué campo hay que tocar. El aviso dice el motivo; esto dice dónde. */
  const [faltaContacto, setFaltaContacto] = useState(false);
  const [acuse, setAcuse] = useState<{ serie: string; folio: number; total: number; clienteNuevo: boolean } | null>(null);

  /* ── Carga ─────────────────────────────────────────────────────────────── */
  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        const r = await fetch(`${BASE}/${encodeURIComponent(slug)}`);
        const j = await r.json();
        if (!vivo) return;
        if (!r.ok || !j?.success) throw new Error(j?.message || 'Este catálogo no está disponible.');
        setCat(j.data);
      } catch (e: any) {
        if (vivo) setError(e?.message || 'Este catálogo no está disponible.');
      } finally {
        if (vivo) setCargando(false);
      }
    })();
    return () => { vivo = false; };
  }, [slug]);

  const traer = useCallback(async (pag: number, txt: string, acumular: boolean) => {
    setCargandoMas(true);
    try {
      const qs = new URLSearchParams({ pagina: String(pag) });
      if (txt) qs.set('texto', txt);
      const r = await fetch(`${BASE}/${encodeURIComponent(slug)}/productos?${qs}`);
      const j = await r.json();
      if (!r.ok || !j?.success) throw new Error(j?.message || 'No se pudo cargar el catálogo.');
      setProductos((prev) => (acumular ? [...prev, ...j.data.productos] : j.data.productos));
      setHayMas(!!j.data.hayMas);
      setPagina(pag);
    } catch (e: any) {
      setMsg(e?.message || 'No se pudo cargar el catálogo.');
    } finally {
      setCargandoMas(false);
    }
  }, [slug]);

  useEffect(() => { if (cat) traer(1, '', false); }, [cat, traer]);

  const buscar = (e?: React.FormEvent) => {
    e?.preventDefault();
    setTexto(busq.trim());
    traer(1, busq.trim(), false);
  };

  /* ── Carrito ───────────────────────────────────────────────────────────── */
  const agregar = (p: Producto) => {
    setCarrito((prev) => {
      const i = prev.findIndex((r) => r.producto.id === p.id);
      if (i >= 0) {
        const copia = [...prev];
        copia[i] = { ...copia[i], cantidad: copia[i].cantidad + 1 };
        return copia;
      }
      return [...prev, { producto: p, cantidad: 1 }];
    });
    setMsg('');
  };
  const cambiar = (id: string, cantidad: number) => {
    setCarrito((prev) => prev
      .map((r) => (r.producto.id === id ? { ...r, cantidad } : r))
      .filter((r) => r.cantidad > 0));
  };
  const quitar = (id: string) => setCarrito((prev) => prev.filter((r) => r.producto.id !== id));

  const piezas = useMemo(() => carrito.reduce((s, r) => s + r.cantidad, 0), [carrito]);
  const totales = useMemo(() => {
    const subtotal = carrito.reduce((s, r) => s + (r.producto.precio || 0) * r.cantidad, 0);
    const iva = Math.round(subtotal * 0.16 * 100) / 100;
    return { subtotal: Math.round(subtotal * 100) / 100, iva, total: Math.round((subtotal + iva) * 100) / 100 };
  }, [carrito]);

  /* ── Enviar ────────────────────────────────────────────────────────────── */
  const enviar = async () => {
    setErrEnvio('');
    setFaltaContacto(false);
    /* Se revisa aquí lo mismo que revisa el servidor, para contestar sin ir y
     * volver. El servidor lo vuelve a revisar: esto es cortesía, no candado. */
    if (!form.nombre.trim() || form.nombre.trim().length < 3) {
      setErrEnvio(persona === 'MORAL'
        ? 'Escribe la razón social de la empresa.'
        : 'Escribe tu nombre completo.');
      return;
    }
    if (!form.email.trim() && !form.telefono.trim()) {
      setErrEnvio('Deja un correo o un teléfono: es por donde te vamos a contestar.');
      setFaltaContacto(true);
      return;
    }
    setEnviando(true);
    try {
      const r = await fetch(`${BASE}/${encodeURIComponent(slug)}/cotizacion`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          persona, ...form,
          lineas: carrito.map((x) => ({ productId: x.producto.id, cantidad: x.cantidad })),
        }),
      });
      const j = await r.json();
      if (!r.ok || !j?.success) throw new Error(j?.message || 'No se pudo enviar la solicitud.');
      setAcuse(j.data);
      setPaso('listo');
      setCarrito([]);
      setCarritoAbierto(false);
    } catch (e: any) {
      setErrEnvio(e?.message || 'No se pudo enviar la solicitud.');
      /* El servidor contesta esto mismo si el navegador dejó pasar algo. */
      if (/correo|tel[eé]fono/i.test(e?.message || '')) setFaltaContacto(true);
    } finally {
      setEnviando(false);
    }
  };

  /**
   * Se acabó la visita: cerrar el folio cierra el catálogo.
   *
   * `window.close()` sólo obedece cuando la pestaña la abrió un script (un
   * enlace con `target="_blank"` desde otra página, que es como suele llegar
   * este catálogo por WhatsApp o por correo). Si la escribieron a mano, el
   * navegador lo ignora en silencio —y por eso NO se confía en él—: se pasa a
   * la despedida, que es una pantalla completa con el folio y la salida.
   */
  const terminar = () => {
    try { window.close(); } catch { /* el navegador no deja: queda la despedida */ }
    setPaso('fin');
  };

  /* ── Pantallas de borde ────────────────────────────────────────────────── */
  if (cargando) {
    return (
      <div className="min-h-screen grid place-items-center bg-slate-50">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
      </div>
    );
  }
  if (error || !cat) {
    return (
      <div className="min-h-screen grid place-items-center bg-slate-50 p-6">
        <div className="max-w-md text-center bg-white rounded-2xl shadow p-8">
          <PackageX className="w-12 h-12 mx-auto text-slate-400" />
          <h1 className="mt-4 text-xl font-bold text-slate-800">Catálogo no disponible</h1>
          <p className="mt-2 text-slate-600">{error || 'Revisa la dirección del enlace.'}</p>
        </div>
      </div>
    );
  }

  /* La despedida: se cerró el folio y el catálogo ya no está. Si el navegador
     no dejó cerrar la pestaña, esto es lo que queda — con el folio todavía a
     la vista, porque es lo único que el visitante se lleva. */
  if (paso === 'fin') {
    return (
      <div className="min-h-screen grid place-items-center bg-slate-50 p-6">
        <div className="max-w-sm w-full text-center bg-white rounded-2xl shadow p-8">
          <CheckCircle className="w-12 h-12 mx-auto text-emerald-500" />
          <h1 className="mt-4 text-xl font-bold text-slate-800">Gracias</h1>
          <p className="mt-2 text-sm text-slate-600">
            {cat.empresa} ya tiene tu solicitud y te va a buscar.
          </p>
          {acuse && (
            <div className="mt-4 p-3 rounded-xl bg-blue-50 border border-blue-200">
              <div className="text-xs font-semibold text-blue-700 uppercase tracking-wide">Tu cotización</div>
              <div className="mt-0.5 text-xl font-black text-blue-900">{acuse.serie}-{acuse.folio}</div>
            </div>
          )}
          <p className="mt-5 text-xs text-slate-400">Ya puedes cerrar esta pestaña.</p>
          <button
            onClick={() => { setPaso('catalogo'); setAcuse(null); }}
            className="mt-3 text-xs text-slate-500 underline hover:text-slate-700"
          >
            Volver al catálogo
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Encabezado: de quién es este catálogo. Es el primer dato que alguien
          necesita cuando le llega un enlace por WhatsApp. */}
      <header className="bg-white border-b sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-600 grid place-items-center shrink-0">
            <Building2 className="w-5 h-5 text-white" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="font-bold text-slate-800 truncate">{cat.titulo || cat.empresa}</div>
            {cat.titulo && <div className="text-xs text-slate-500 truncate">{cat.empresa}</div>}
          </div>
          <button
            onClick={() => setCarritoAbierto(true)}
            className="relative flex items-center gap-2 px-3 py-2 rounded-xl bg-blue-600 text-white font-semibold hover:bg-blue-700"
          >
            <ShoppingCart className="w-4 h-4" />
            <span className="hidden sm:inline">Mi lista</span>
            {piezas > 0 && (
              <span className="absolute -top-1.5 -right-1.5 min-w-5 h-5 px-1 rounded-full bg-amber-400 text-slate-900 text-xs font-bold grid place-items-center">
                {piezas}
              </span>
            )}
          </button>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-5">
        {cat.mensaje && (
          <div className="mb-4 p-4 rounded-xl bg-blue-50 border border-blue-200 text-sm text-blue-900 whitespace-pre-line">
            {cat.mensaje}
          </div>
        )}

        <form onSubmit={buscar} className="mb-4 flex gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={busq}
              onChange={(e) => setBusq(e.target.value)}
              placeholder="Buscar por nombre o clave…"
              className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none"
            />
          </div>
          <button type="submit" className="px-4 py-2.5 rounded-xl bg-slate-800 text-white font-semibold hover:bg-slate-900">
            Buscar
          </button>
        </form>

        {msg && <div className="mb-4 p-3 rounded-xl bg-amber-50 border border-amber-300 text-sm text-amber-900">{msg}</div>}

        {!productos.length && !cargandoMas ? (
          <div className="py-16 text-center text-slate-500">
            <PackageX className="w-10 h-10 mx-auto mb-3 text-slate-400" />
            {texto ? `No hay productos que digan «${texto}».` : 'Este catálogo todavía no tiene productos.'}
          </div>
        ) : (
          <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${MINI + 55}px, 1fr))` }}>
            {productos.map((p) => (
              <Tarjeta
                key={p.id}
                p={p}
                mostrarPrecios={cat.mostrarPrecios}
                enCarrito={carrito.find((r) => r.producto.id === p.id)?.cantidad || 0}
                onAgregar={() => agregar(p)}
                onFoto={() => p.fotos[0] && setFoto({ id: p.fotos[0], nombre: p.nombre })}
              />
            ))}
          </div>
        )}

        {hayMas && (
          <div className="mt-5 text-center">
            <button
              onClick={() => traer(pagina + 1, texto, true)}
              disabled={cargandoMas}
              className="px-5 py-2.5 rounded-xl border-2 border-slate-300 font-semibold text-slate-700 hover:bg-white disabled:opacity-50"
            >
              {cargandoMas ? 'Cargando…' : 'Ver más productos'}
            </button>
          </div>
        )}
      </main>

      {/* La foto grande: la de 900 px, la misma que se subió. */}
      {foto && (
        <div className="fixed inset-0 z-40 bg-black/80 grid place-items-center p-4" onClick={() => setFoto(null)}>
          <div className="max-w-3xl w-full" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-2 text-white">
              <div className="font-semibold truncate pr-3">{foto.nombre}</div>
              <button onClick={() => setFoto(null)} className="p-2 rounded-lg hover:bg-white/10"><X className="w-5 h-5" /></button>
            </div>
            <img src={`${BASE}/img/${foto.id}`} alt={foto.nombre} className="w-full rounded-xl bg-white" />
          </div>
        </div>
      )}

      {/* Mi lista + los datos de quien pide */}
      {carritoAbierto && paso !== 'listo' && (
        <div className="fixed inset-0 z-30 bg-black/40 flex justify-end" onClick={() => setCarritoAbierto(false)}>
          <div
            className="w-full sm:max-w-md bg-white h-full overflow-y-auto shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 bg-white border-b px-4 py-3 flex items-center gap-2">
              {paso === 'datos' && (
                <button onClick={() => setPaso('catalogo')} className="p-1.5 rounded-lg hover:bg-slate-100">
                  <ArrowLeft className="w-5 h-5 text-slate-600" />
                </button>
              )}
              <div className="font-bold text-slate-800 flex-1">
                {paso === 'catalogo' ? `Mi lista (${piezas})` : '¿A nombre de quién?'}
              </div>
              <button onClick={() => setCarritoAbierto(false)} className="p-1.5 rounded-lg hover:bg-slate-100">
                <X className="w-5 h-5 text-slate-600" />
              </button>
            </div>

            {paso === 'catalogo' ? (
              <div className="p-4">
                {!carrito.length ? (
                  <div className="py-12 text-center text-slate-500">
                    <ShoppingCart className="w-10 h-10 mx-auto mb-3 text-slate-300" />
                    Todavía no has elegido nada.
                  </div>
                ) : (
                  <>
                    <div className="space-y-3">
                      {carrito.map((r) => (
                        <div key={r.producto.id} className="flex gap-3 items-start border-b pb-3">
                          <Mini id={r.producto.fotos[0]} px={48} alt={r.producto.nombre} />
                          <div className="flex-1 min-w-0">
                            <div className="font-semibold text-sm text-slate-800 leading-tight">{r.producto.nombre}</div>
                            {r.producto.sku && <div className="text-xs text-slate-500">{r.producto.sku}</div>}
                            <div className="mt-1.5 flex items-center gap-1.5">
                              <button onClick={() => cambiar(r.producto.id, r.cantidad - 1)} className="w-7 h-7 rounded-lg border grid place-items-center hover:bg-slate-50">
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <input
                                type="number" min={1} value={r.cantidad}
                                onChange={(e) => cambiar(r.producto.id, Math.max(1, Number(e.target.value) || 1))}
                                className="w-16 text-center py-1 rounded-lg border border-slate-300"
                              />
                              <button onClick={() => cambiar(r.producto.id, r.cantidad + 1)} className="w-7 h-7 rounded-lg border grid place-items-center hover:bg-slate-50">
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                              <button onClick={() => quitar(r.producto.id)} className="ml-auto text-xs text-rose-600 hover:underline">quitar</button>
                            </div>
                          </div>
                          {cat.mostrarPrecios && r.producto.precio != null && (
                            <div className="text-right text-sm font-semibold text-slate-800 shrink-0">
                              {money(r.producto.precio * r.cantidad)}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>

                    {cat.mostrarPrecios ? (
                      <div className="mt-4 p-3 rounded-xl bg-slate-50 text-sm space-y-1">
                        <div className="flex justify-between"><span className="text-slate-600">Subtotal</span><span className="font-semibold">{money(totales.subtotal)}</span></div>
                        <div className="flex justify-between"><span className="text-slate-600">IVA 16 %</span><span className="font-semibold">{money(totales.iva)}</span></div>
                        <div className="flex justify-between pt-1 border-t text-base"><span className="font-bold text-slate-800">Total</span><span className="font-bold text-blue-700">{money(totales.total)}</span></div>
                        <p className="pt-2 text-xs text-slate-500">
                          Es un cálculo con los precios de lista. La cotización que recibas es la que vale.
                        </p>
                      </div>
                    ) : (
                      <p className="mt-4 p-3 rounded-xl bg-slate-50 text-xs text-slate-600">
                        Los precios van en la cotización que te vamos a mandar.
                      </p>
                    )}

                    <button
                      onClick={() => setPaso('datos')}
                      className="mt-4 w-full py-3 rounded-xl bg-blue-600 text-white font-bold hover:bg-blue-700"
                    >
                      Aceptar y pedir cotización
                    </button>
                  </>
                )}
              </div>
            ) : (
              <div className="p-4 space-y-3">
                <div className="flex gap-2">
                  {([['FISICA', 'Persona física'], ['MORAL', 'Empresa']] as const).map(([v, t]) => (
                    <button
                      key={v}
                      onClick={() => setPersona(v)}
                      className={`flex-1 py-2 rounded-xl text-sm font-semibold border-2 ${
                        persona === v ? 'border-blue-600 bg-blue-50 text-blue-800' : 'border-slate-200 text-slate-600'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>

                <Campo
                  etiqueta={persona === 'MORAL' ? 'Razón social' : 'Nombre completo'}
                  valor={form.nombre}
                  onChange={(v) => setForm({ ...form, nombre: v })}
                  requerido
                />
                <div className="grid grid-cols-2 gap-3">
                  <Campo etiqueta="Correo" valor={form.email} tipo="email" alerta={faltaContacto}
                    onChange={(v) => { setForm({ ...form, email: v }); if (v.trim()) setFaltaContacto(false); }} />
                  <Campo etiqueta="Teléfono" valor={form.telefono} alerta={faltaContacto}
                    onChange={(v) => { setForm({ ...form, telefono: v }); if (v.trim()) setFaltaContacto(false); }} />
                </div>
                <p className={`text-xs -mt-1 ${faltaContacto ? 'text-rose-600 font-semibold' : 'text-slate-500'}`}>
                  Con uno de los dos basta: es por donde te contestamos.
                </p>

                <Campo
                  etiqueta="RFC (si lo tienes a mano)"
                  valor={form.rfc}
                  onChange={(v) => setForm({ ...form, rfc: v.toUpperCase() })}
                />
                <p className="text-xs text-slate-500 -mt-1">
                  Si ya nos has comprado, con el RFC reconocemos tus datos.
                </p>

                <div className="pt-1 text-xs font-bold text-slate-500 uppercase tracking-wide">Dónde entregamos (opcional)</div>
                <Campo etiqueta="Calle y número" valor={form.calle} onChange={(v) => setForm({ ...form, calle: v })} />
                <div className="grid grid-cols-2 gap-3">
                  <Campo etiqueta="Colonia" valor={form.colonia} onChange={(v) => setForm({ ...form, colonia: v })} />
                  <Campo etiqueta="C.P." valor={form.cp} onChange={(v) => setForm({ ...form, cp: v })} />
                </div>
                <Campo etiqueta="Ciudad y estado" valor={form.ciudad} onChange={(v) => setForm({ ...form, ciudad: v })} />

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">¿Algo que debamos saber?</label>
                  <textarea
                    value={form.comentario}
                    onChange={(e) => setForm({ ...form, comentario: e.target.value })}
                    rows={3}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 focus:border-blue-500 outline-none text-sm"
                  />
                </div>

                {/* Pegado al botón: es donde está mirando quien acaba de
                    pulsarlo. Arriba, en el catálogo, no se ve. */}
                {errEnvio && (
                  <div className="p-3 rounded-xl bg-rose-50 border-2 border-rose-300 text-sm text-rose-800 font-semibold flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                    <span>{errEnvio}</span>
                  </div>
                )}

                <button
                  onClick={enviar}
                  disabled={enviando}
                  className="w-full py-3 rounded-xl bg-blue-600 text-white font-bold hover:bg-blue-700 disabled:opacity-60 flex items-center justify-center gap-2"
                >
                  {enviando ? <Loader2 className="w-5 h-5 animate-spin" /> : <Send className="w-4 h-4" />}
                  {enviando ? 'Enviando…' : 'Enviar mi solicitud'}
                </button>
                <p className="text-xs text-slate-500 text-center pb-2">
                  {piezas} {piezas === 1 ? 'pieza' : 'piezas'} · {carrito.length} {carrito.length === 1 ? 'producto' : 'productos'}
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* El acuse. No se cierra solo: el folio es lo único que se lleva el
          visitante, y si desapareciera no tendría con qué preguntar. */}
      {paso === 'listo' && acuse && (
        <div className="fixed inset-0 z-50 bg-black/60 grid place-items-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full p-6 text-center">
            <CheckCircle className="w-14 h-14 mx-auto text-emerald-500" />
            <h2 className="mt-3 text-xl font-bold text-slate-800">Solicitud enviada</h2>
            <p className="mt-1 text-sm text-slate-600">
              {cat.empresa} ya la recibió y le va a dar seguimiento.
            </p>
            <div className="mt-4 p-4 rounded-xl bg-blue-50 border border-blue-200">
              <div className="text-xs font-semibold text-blue-700 uppercase tracking-wide">Tu número de cotización</div>
              <div className="mt-1 text-2xl font-black text-blue-900 flex items-center justify-center gap-2">
                <FileText className="w-5 h-5" />
                {acuse.serie}-{acuse.folio}
              </div>
            </div>
            <p className="mt-3 text-xs text-slate-500">
              Anótalo: con ese número te podemos atender más rápido.
            </p>
            <button
              onClick={terminar}
              className="mt-5 w-full py-2.5 rounded-xl bg-slate-800 text-white font-semibold hover:bg-slate-900"
            >
              Cerrar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Piezas ──────────────────────────────────────────────────────────────── */

/** La miniatura. Pide `/mini/:id`, que son ~10 KB, no la foto de 900 px. */
function Mini({ id, px, alt }: { id?: string; px: number; alt: string }) {
  const [rota, setRota] = useState(false);
  if (!id || rota) {
    return (
      <div className="rounded-lg bg-slate-100 grid place-items-center shrink-0" style={{ width: px, height: px }}>
        <ImageOff className="w-1/3 h-1/3 text-slate-400" />
      </div>
    );
  }
  return (
    <img
      src={`${BASE}/mini/${id}`}
      alt={alt}
      onError={() => setRota(true)}
      className="rounded-lg object-cover bg-white border shrink-0"
      style={{ width: px, height: px }}
    />
  );
}

function Tarjeta({
  p, mostrarPrecios, enCarrito, onAgregar, onFoto,
}: {
  p: Producto; mostrarPrecios: boolean; enCarrito: number;
  onAgregar: () => void; onFoto: () => void;
}) {
  return (
    <div className="bg-white rounded-xl border border-slate-200 p-2.5 flex flex-col hover:shadow-md transition-shadow">
      <button onClick={onFoto} className="self-center" title={p.fotos.length ? 'Ver la foto en grande' : undefined}>
        <Mini id={p.fotos[0]} px={MINI} alt={p.nombre} />
      </button>
      <div className="mt-2 text-xs font-semibold text-slate-800 leading-tight line-clamp-3" title={p.nombre}>
        {p.nombre}
      </div>
      {p.sku && <div className="text-[11px] text-slate-400">{p.sku}</div>}
      <div className="mt-auto pt-2">
        {mostrarPrecios && p.precio != null && (
          <div className="text-sm font-bold text-slate-900">{money(p.precio)}
            {p.unidad && <span className="text-[11px] font-normal text-slate-500"> / {p.unidad}</span>}
          </div>
        )}
        <button
          onClick={onAgregar}
          className={`mt-1.5 w-full py-1.5 rounded-lg text-xs font-bold ${
            enCarrito ? 'bg-emerald-600 text-white hover:bg-emerald-700' : 'bg-blue-600 text-white hover:bg-blue-700'
          }`}
        >
          {enCarrito ? `En mi lista (${enCarrito})` : 'Agregar'}
        </button>
      </div>
    </div>
  );
}

function Campo({
  etiqueta, valor, onChange, tipo = 'text', requerido = false, alerta = false,
}: {
  etiqueta: string; valor: string; onChange: (v: string) => void;
  tipo?: string; requerido?: boolean;
  /** El campo que hay que llenar para poder enviar: se pinta de rojo. */
  alerta?: boolean;
}) {
  return (
    <div>
      <label className="block text-xs font-semibold text-slate-600 mb-1">
        {etiqueta} {requerido && <span className="text-rose-500">*</span>}
      </label>
      <input
        type={tipo}
        value={valor}
        onChange={(e) => onChange(e.target.value)}
        className={`w-full px-3 py-2 rounded-xl border outline-none text-sm focus:ring-2 ${
          alerta
            ? 'border-rose-400 bg-rose-50 focus:border-rose-500 focus:ring-rose-100'
            : 'border-slate-300 focus:border-blue-500 focus:ring-blue-100'
        }`}
      />
    </div>
  );
}

export default CatalogoPublicoPage;
