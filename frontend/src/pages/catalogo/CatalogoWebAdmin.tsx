/**
 * Productos → Catálogo web. El lado de ADENTRO del enlace público.
 *
 * Dos cosas, que son las dos que hacen falta para que el catálogo exista:
 *
 *   1. LA DIRECCIÓN. Un enlace que se reparte por WhatsApp o correo a quien
 *      pida precios. Nace APAGADO: encenderlo publica los precios de la casa,
 *      y eso lo decide una persona, no un despliegue.
 *   2. LAS FOTOS. Se suben aquí, desde el producto, no desde la tienda: una
 *      empresa que no contrató e-commerce también necesita que su catálogo se
 *      vea. Es la MISMA foto que usa la tienda, no otra copia.
 *
 * La pantalla dice además QUÉ PRODUCTOS NO VAN A SALIR y por qué (sin precio o
 * inactivo), porque «subí la foto y no aparece» es la llamada que sigue si no
 * se dice aquí.
 */
import { useState, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Globe, ArrowLeft, Save, Loader2, Copy, Check, ExternalLink, Search,
  ImagePlus, Trash2, ImageOff, AlertTriangle, Eye, EyeOff, Lock,
} from 'lucide-react';
import api from '@/services/api';
import { confirmar } from '@/utils/avisos';
import { useCapacidades, CAP } from '@/utils/capacidades';

const money = (n: any) => `$${Number(n || 0).toLocaleString('es-MX', { minimumFractionDigits: 2 })}`;

export function CatalogoWebAdminPage() {
  const qc = useQueryClient();
  /* Dos llaves distintas: una abre el enlace público (decisión comercial) y la
   * otra toca el producto. Quien no las tenga ve la pantalla en sólo lectura,
   * con el motivo escrito; el servidor rechaza igual si alguien insiste. */
  const { puede } = useCapacidades();
  const puedeCatalogo = puede(CAP.catalogoWeb);
  const puedeProducto = puede(CAP.producto);
  const [busq, setBusq] = useState('');
  const [texto, setTexto] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [copiado, setCopiado] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [subiendo, setSubiendo] = useState<string>('');

  /* La configuración se edita en un borrador: así «Guardar» significa algo y
   * nadie prende el catálogo sin querer al teclear en el título. */
  const [borrador, setBorrador] = useState<any>(null);

  const cfgQ = useQuery({
    queryKey: ['catalogo-web'],
    queryFn: async () => {
      const r: any = await api.getCatalogoWeb();
      setBorrador((prev: any) => prev ?? { ...r.data });
      return r.data;
    },
  });
  const cfg = borrador || (cfgQ.data as any) || null;

  const prodQ = useQuery({
    queryKey: ['catalogo-web-productos', texto],
    queryFn: () => api.getProducts(1, 500, texto || undefined),
  });
  const productos: any[] = (prodQ.data as any)?.data?.products || [];

  const fotosQ = useQuery({
    queryKey: ['catalogo-web-fotos'],
    queryFn: () => api.getProductosFotos(),
  });
  const porProducto: Record<string, string[]> = (fotosQ.data as any)?.data?.porProducto || {};

  const flash = (t: string) => { setMsg(t); setErr(''); if (t) setTimeout(() => setMsg(''), 4000); };

  const guardar = async () => {
    setGuardando(true);
    setErr('');
    try {
      const r: any = await api.setCatalogoWeb({
        slug: cfg.slug, activo: !!cfg.activo, titulo: cfg.titulo,
        mensaje: cfg.mensaje, mostrarPrecios: cfg.mostrarPrecios !== false,
      });
      setBorrador({ ...cfg, ...r.data });
      qc.invalidateQueries({ queryKey: ['catalogo-web'] });
      flash(r.data.activo ? 'Guardado. El catálogo está en línea.' : 'Guardado. El catálogo está apagado.');
    } catch (e: any) {
      setErr(e?.response?.data?.message || 'No se pudo guardar.');
    } finally {
      setGuardando(false);
    }
  };

  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(cfg.enlace);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch { setErr('No se pudo copiar; selecciona el enlace a mano.'); }
  };

  const subir = async (productId: string, file?: File | null) => {
    if (!file) return;
    setSubiendo(productId);
    setErr('');
    try {
      await api.subirFotoProducto(productId, file);
      qc.invalidateQueries({ queryKey: ['catalogo-web-fotos'] });
      flash('Foto subida.');
    } catch (e: any) {
      setErr(e?.response?.data?.message || 'No se pudo subir la foto.');
    } finally {
      setSubiendo('');
    }
  };

  const borrar = async (mediaId: string) => {
    if (!await confirmar('¿Quitar esta foto del producto?')) return;
    try {
      await api.borrarFotoProducto(mediaId);
      qc.invalidateQueries({ queryKey: ['catalogo-web-fotos'] });
    } catch (e: any) {
      setErr(e?.response?.data?.message || 'No se pudo quitar la foto.');
    }
  };

  /** Por qué un producto no va a salir en el catálogo público. */
  const motivoFuera = (p: any): string => {
    if (p.is_active === false) return 'inactivo';
    if (!Number(p.base_price)) return 'sin precio';
    return '';
  };

  if (cfgQ.isLoading || !cfg) {
    return <div className="p-10 text-center text-slate-400"><Loader2 className="w-6 h-6 animate-spin mx-auto" /></div>;
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <Link to="/products" className="p-2 rounded-lg hover:bg-slate-100" title="Volver a Productos">
          <ArrowLeft className="w-5 h-5 text-slate-600" />
        </Link>
        <div className="w-10 h-10 rounded-xl bg-blue-600 grid place-items-center">
          <Globe className="w-5 h-5 text-white" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-slate-800">Catálogo web</h1>
          <p className="text-sm text-slate-500">
            Un enlace para que te pidan cotización. Lo que llegue cae en Facturas → Cotizaciones.
          </p>
        </div>
      </div>

      {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-300 text-sm text-emerald-900">{msg}</div>}
      {err && <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-sm text-rose-900">{err}</div>}

      {!puedeCatalogo && (
        <div className="p-3 rounded-xl bg-slate-100 border border-slate-300 text-sm text-slate-700 flex items-start gap-2">
          <Lock className="w-4 h-4 mt-0.5 shrink-0" />
          <span>
            Puedes <strong>ver</strong> el enlace y copiarlo, pero no cambiarlo ni prenderlo:
            eso pide la casilla <strong>«Prender el catálogo web…»</strong> en Usuarios → Permisos.
          </span>
        </div>
      )}
      {cfg.verEnFacturas === false && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-sm text-amber-900 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>
            Esta empresa <strong>no tiene el módulo Facturas</strong>, y las solicitudes del
            catálogo caen en Facturas → Cotizaciones. Si prendes el catálogo, te llegarían
            solicitudes que nadie de la casa podría abrir.
          </span>
        </div>
      )}

      {/* ── 1. La dirección ─────────────────────────────────────────────── */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5">
        <div className={`p-4 rounded-xl border-2 ${cfg.activo ? 'bg-emerald-50 border-emerald-300' : 'bg-slate-50 border-slate-200'}`}>
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="min-w-0">
              <div className="text-xs font-bold uppercase tracking-wide text-slate-500">
                {cfg.activo ? 'En línea — cualquiera con el enlace lo ve' : 'Apagado — el enlace no abre'}
              </div>
              <div className="mt-1 font-mono text-sm text-slate-800 break-all">{cfg.enlace}</div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button onClick={copiar} className="px-3 py-2 rounded-xl border-2 border-slate-300 text-sm font-semibold text-slate-700 hover:bg-white flex items-center gap-1.5">
                {copiado ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                {copiado ? 'Copiado' : 'Copiar'}
              </button>
              {cfg.activo && (
                <a href={cfg.enlace} target="_blank" rel="noreferrer" className="px-3 py-2 rounded-xl bg-slate-800 text-white text-sm font-semibold hover:bg-slate-900 flex items-center gap-1.5">
                  <ExternalLink className="w-4 h-4" /> Abrir
                </a>
              )}
            </div>
          </div>
        </div>

        <div className="mt-4 grid md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Dirección (la parte de después de /c/)</label>
            <input
              value={cfg.slug || ''}
              onChange={(e) => setBorrador({ ...cfg, slug: e.target.value })}
              disabled={!puedeCatalogo}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 focus:border-blue-500 outline-none font-mono text-sm disabled:bg-slate-100"
            />
            <p className="mt-1 text-xs text-slate-500">Sin acentos ni espacios: se dicta por teléfono.</p>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Título (opcional)</label>
            <input
              value={cfg.titulo || ''}
              onChange={(e) => setBorrador({ ...cfg, titulo: e.target.value })}
              disabled={!puedeCatalogo}
              placeholder={cfg.empresa || 'El nombre de la empresa'}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 focus:border-blue-500 outline-none text-sm disabled:bg-slate-100"
            />
          </div>
        </div>

        <div className="mt-4">
          <label className="block text-xs font-semibold text-slate-600 mb-1">Mensaje de arriba (opcional)</label>
          <textarea
            value={cfg.mensaje || ''}
            onChange={(e) => setBorrador({ ...cfg, mensaje: e.target.value })}
            rows={3}
            disabled={!puedeCatalogo}
            placeholder="Horario de atención, tiempos de entrega, a quién llamar…"
            className="w-full px-3 py-2 rounded-xl border border-slate-300 focus:border-blue-500 outline-none text-sm disabled:bg-slate-100"
          />
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={!!cfg.activo}
              onChange={(e) => setBorrador({ ...cfg, activo: e.target.checked })}
              disabled={!puedeCatalogo}
              className="w-4 h-4"
            />
            <span className="text-sm font-semibold text-slate-700">Catálogo en línea</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={cfg.mostrarPrecios !== false}
              onChange={(e) => setBorrador({ ...cfg, mostrarPrecios: e.target.checked })}
              disabled={!puedeCatalogo}
              className="w-4 h-4"
            />
            <span className="text-sm font-semibold text-slate-700 flex items-center gap-1.5">
              {cfg.mostrarPrecios !== false ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
              Mostrar precios
            </span>
          </label>
          <button
            onClick={guardar}
            disabled={guardando || !puedeCatalogo}
            className="ml-auto px-5 py-2.5 rounded-xl bg-blue-600 text-white font-bold hover:bg-blue-700 disabled:opacity-60 flex items-center gap-2"
          >
            {guardando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            Guardar
          </button>
        </div>

        {cfg.mostrarPrecios === false && (
          <p className="mt-3 text-xs text-slate-600 bg-slate-50 p-3 rounded-xl">
            Sin precios el catálogo sigue sirviendo: quien pide cotización la pide justamente para
            saber el precio. Los precios no salen del servidor, así que no se pueden mirar en el navegador.
          </p>
        )}
      </div>

      {/* ── 2. Las fotos ────────────────────────────────────────────────── */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h2 className="font-bold text-slate-800">Fotos de los productos</h2>
            <p className="text-sm text-slate-500">
              Hasta 6 por producto. En la rejilla se ven chicas (~2.5 cm) y al hacer clic se abren grandes.
            </p>
            {!puedeProducto && (
              <p className="mt-1 text-sm text-slate-600 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5" />
                Sólo de vista: subir o quitar fotos pide la casilla «Dar de alta y editar productos».
              </p>
            )}
          </div>
          <form
            onSubmit={(e) => { e.preventDefault(); setTexto(busq.trim()); }}
            className="flex gap-2"
          >
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                value={busq}
                onChange={(e) => setBusq(e.target.value)}
                placeholder="Buscar producto…"
                className="pl-9 pr-3 py-2 rounded-xl border border-slate-300 focus:border-blue-500 outline-none text-sm"
              />
            </div>
            <button type="submit" className="px-3 py-2 rounded-xl bg-slate-800 text-white text-sm font-semibold">Buscar</button>
          </form>
        </div>

        {prodQ.isLoading ? (
          <div className="py-10 text-center text-slate-400"><Loader2 className="w-6 h-6 animate-spin mx-auto" /></div>
        ) : !productos.length ? (
          <div className="py-10 text-center text-slate-500">No hay productos que coincidan.</div>
        ) : (
          <div className="mt-4 divide-y">
            {productos.map((p) => (
              <Renglon
                key={p.id}
                p={p}
                fotos={porProducto[p.id] || []}
                fuera={motivoFuera(p)}
                puedeEditar={puedeProducto}
                subiendo={subiendo === p.id}
                onSubir={(f) => subir(p.id, f)}
                onBorrar={borrar}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function Renglon({
  p, fotos, fuera, puedeEditar, subiendo, onSubir, onBorrar,
}: {
  p: any; fotos: string[]; fuera: string; puedeEditar: boolean; subiendo: boolean;
  onSubir: (f: File | null) => void; onBorrar: (mediaId: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="py-3 flex items-start gap-3">
      <div className="flex gap-1.5 flex-wrap" style={{ minWidth: 56 }}>
        {fotos.length ? fotos.map((id) => (
          <div key={id} className="relative group">
            <img
              src={api.urlFotoProducto(id, true)}
              alt={p.name}
              className="w-12 h-12 rounded-lg object-cover border bg-white"
            />
            <button
              onClick={() => onBorrar(id)}
              disabled={!puedeEditar}
              className={`absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-rose-600 text-white grid place-items-center ${
                puedeEditar ? 'opacity-0 group-hover:opacity-100' : 'hidden'
              }`}
              title="Quitar"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        )) : (
          <div className="w-12 h-12 rounded-lg bg-slate-100 grid place-items-center">
            <ImageOff className="w-5 h-5 text-slate-400" />
          </div>
        )}
      </div>

      <div className="flex-1 min-w-0">
        <div className="font-semibold text-sm text-slate-800">{p.name}</div>
        <div className="text-xs text-slate-500">
          {p.sku || 'sin clave'} · {money(p.base_price)}
          {fuera && (
            <span className="ml-2 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold">
              <AlertTriangle className="w-3 h-3" /> no sale en el catálogo: {fuera}
            </span>
          )}
        </div>
      </div>

      <input
        ref={input}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => { onSubir(e.target.files?.[0] || null); if (input.current) input.current.value = ''; }}
      />
      <button
        onClick={() => input.current?.click()}
        disabled={subiendo || fotos.length >= 6 || !puedeEditar}
        className="px-3 py-1.5 rounded-xl border-2 border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 flex items-center gap-1.5 shrink-0"
        title={fotos.length >= 6 ? 'Ya tiene 6 fotos' : 'Subir una foto'}
      >
        {subiendo ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImagePlus className="w-3.5 h-3.5" />}
        Subir foto
      </button>
    </div>
  );
}

export default CatalogoWebAdminPage;
