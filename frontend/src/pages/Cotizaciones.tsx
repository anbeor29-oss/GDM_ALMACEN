/**
 * COTIZACIONES — el documento anterior a la factura.
 *
 * La pantalla es el FORMATO: quien cotiza ya sabe dónde va cada cosa porque lo
 * ha llenado cien veces en Excel. Encabezado con cliente, folio y fecha; la
 * terna Vigencia · Condiciones · Vendedor; treinta renglones; los totales.
 *
 * TREINTA RENGLONES SIEMPRE
 * Se pidieron treinta y están los treinta, vacíos y listos para capturar: una
 * tabla que crece con un botón «agregar renglón» obliga a pensar en la tabla en
 * vez de en lo que se está cotizando. Al guardar sólo viajan los que tienen
 * descripción.
 *
 * EL PIE NO SE EDITA AQUÍ CADA VEZ
 * Condiciones de venta, firma y datos bancarios son de la EMPRESA, no de la
 * cotización: se capturan una vez en «Formato» y salen en todas. Por eso no
 * ocupan espacio en la captura diaria.
 */
import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  FileText, Plus, Save, Trash2, X, Receipt, Settings, Search, Ban,
  FileSpreadsheet, UserRound, UserPlus, Loader2, Mail, Phone, MapPin,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { confirmar } from '@/utils/avisos';
import { api } from '@/services/api';
import { ComboConAlta } from '@/components/ComboConAlta';
import { ComboCliente, ComboProducto, useProductos } from '@/components/ComboCatalogo';
import { fechaMx } from '@/utils/fecha';
import { CampoFecha } from '@/components/CampoFecha';

const RENGLONES = 30;

const mx = (n: any) => new Intl.NumberFormat('es-MX', {
  style: 'currency', currency: 'MXN', minimumFractionDigits: 2,
}).format(Number(n) || 0);

const n2 = (v: any) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

interface Linea {
  clave: string; unidadSat: string; claveSat: string; descripcion: string;
  cantidad: string; precio: string;
  /** EL DESCUENTO ES UN POR CIENTO (0.00%), no un importe. Ver `importeDe`. */
  descuento: string;
  productId?: string | null;
  facturada?: boolean;
}

const lineaVacia = (): Linea => ({
  clave: '', unidadSat: '', claveSat: '', descripcion: '',
  cantidad: '', precio: '', descuento: '', productId: null,
});

/**
 * El importe del renglon, con el descuento YA APLICADO.
 *
 * El descuento se captura en POR CIENTO —asi se negocia, «te doy el 7%», y asi
 * viene en la hoja de la casa con formato 0.00%— y se aplica directo al
 * subtotal del renglon: cantidad x precio, menos ese por ciento. Al momento de
 * cotizar el cliente ya ve el precio con el descuento puesto, que es de lo que
 * se trata.
 *
 * La misma cuenta la hace el servidor en `totalesDe()`; aqui se repite para que
 * el total se mueva mientras se teclea, no al guardar.
 */
const pctDe = (l: Linea) => Math.min(100, Math.max(0, n2(l.descuento)));
const descuentoDe = (l: Linea) =>
  Math.round(n2(l.cantidad) * n2(l.precio) * (pctDe(l) / 100) * 100) / 100;
const importeDe = (l: Linea) =>
  Math.round((n2(l.cantidad) * n2(l.precio) - descuentoDe(l)) * 100) / 100;

export function CotizacionesPage() {
  const qc = useQueryClient();
  const [verFormato, setVerFormato] = useState(false);
  const [editando, setEditando] = useState<string | 'nueva' | null>(null);
  /* A quién se le está viendo la ficha, y qué se está bajando: el botón se
   * apaga mientras tanto, porque un Excel tarda lo suficiente para que alguien
   * lo pulse tres veces. */
  const [verCliente, setVerCliente] = useState<string | null>(null);
  const [bajando, setBajando] = useState<string | null>(null);
  const [texto, setTexto] = useState('');
  const [estado, setEstado] = useState('');

  const q = useQuery({
    queryKey: ['cotizaciones', estado, texto],
    queryFn: () => api.getCotizaciones({ estado: estado || undefined, texto: texto || undefined }),
  });
  const d: any = q.data?.data;
  const lista: any[] = d?.cotizaciones || [];

  const colorEstado = (e: string) =>
    e === 'FACTURADA' ? 'bg-emerald-100 text-emerald-700'
      : e === 'CANCELADA' ? 'bg-gray-200 text-gray-600'
        : 'bg-sky-100 text-sky-700';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
          <FileText className="text-primary" /> Cotizaciones
        </h1>
        <div className="ml-auto flex items-center gap-2">
          <button onClick={() => setVerFormato(true)}
            title="Condiciones de venta, firma y datos de transferencia que salen en TODAS las cotizaciones"
            className="border px-3 py-1.5 rounded-lg text-sm hover:bg-gray-50 flex items-center gap-1.5">
            <Settings size={15} /> Formato
          </button>
          <button onClick={() => setEditando('nueva')}
            className="btn-primary text-sm flex items-center gap-1.5">
            <Plus size={16} /> Nueva cotización
          </button>
        </div>
      </div>

      {/* El tope existe para que la lista siga sirviendo de algo. Se avisa antes
          de toparse con él, no al chocar. */}
      {d && d.abiertas >= d.tope - 5 && (
        <div className="text-sm bg-amber-50 border border-amber-300 text-amber-800 rounded-lg px-3 py-2">
          {d.abiertas} de {d.tope} cotizaciones abiertas. Al llegar al tope hay que
          facturar o cancelar alguna para poder hacer otra.
        </div>
      )}

      <div className="flex flex-wrap gap-2 items-center">
        <div className="relative">
          <Search size={15} className="absolute left-2 top-2.5 text-gray-400" />
          <input value={texto} onChange={(e) => setTexto(e.target.value)}
            placeholder="Cliente o folio"
            className="border rounded-lg pl-7 pr-3 py-1.5 text-sm w-56" />
        </div>
        <select value={estado} onChange={(e) => setEstado(e.target.value)}
          className="border rounded-lg px-3 py-1.5 text-sm">
          <option value="">Todas</option>
          <option value="ABIERTA">Abiertas</option>
          <option value="FACTURADA">Facturadas</option>
          <option value="CANCELADA">Canceladas</option>
        </select>
        <span className="text-xs text-gray-500">{lista.length} cotización(es)</span>
      </div>

      <div className="bg-white rounded-lg shadow border overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-xs text-gray-600">
            <tr>
              <th className="px-3 py-2 text-left">Folio</th>
              <th className="px-3 py-2 text-left">Fecha</th>
              <th className="px-3 py-2 text-left">Cliente</th>
              <th className="px-3 py-2 text-left">Vendedor</th>
              <th className="px-3 py-2 text-center">Renglones</th>
              <th className="px-3 py-2 text-right">Total</th>
              <th className="px-3 py-2 text-center">Estado</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y">
            {q.isLoading && (
              <tr><td colSpan={8} className="px-3 py-6 text-center text-gray-500">Cargando…</td></tr>
            )}
            {!q.isLoading && !lista.length && (
              <tr><td colSpan={8} className="px-3 py-8 text-center text-gray-500">
                Todavía no hay cotizaciones. Haz la primera con <b>«Nueva cotización»</b>.
              </td></tr>
            )}
            {lista.map((c) => (
              <tr key={c.id} className="hover:bg-sky-50">
                <td className="px-3 py-1.5 font-mono text-xs">{c.serie}-{c.folio}</td>
                <td className="px-3 py-1.5 whitespace-nowrap">{fechaMx(c.fecha)}</td>
                <td className="px-3 py-1.5">
                  {c.cliente_nombre}
                  {/* La que llegó por el catálogo web no se atiende igual: hay
                      que hablarle a alguien, y si además es cliente nuevo, hay
                      que abrirle expediente antes de poder facturar. */}
                  {c.origen === 'WEB' && (
                    <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded-full bg-blue-100 text-blue-800 font-semibold align-middle"
                          title={[c.cliente_email, c.cliente_tel].filter(Boolean).join(' · ') || 'Llegó por el catálogo web'}>
                      web
                    </span>
                  )}
                  {c.cliente_nuevo && (
                    <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold align-middle"
                          title="No está en el catálogo de clientes: hay que darlo de alta para poder facturar">
                      cliente nuevo
                    </span>
                  )}
                </td>
                <td className="px-3 py-1.5 text-gray-600">{c.vendedor || '—'}</td>
                <td className="px-3 py-1.5 text-center text-gray-600">{c.renglones}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{mx(c.total)}</td>
                <td className="px-3 py-1.5 text-center">
                  <span className={`text-[11px] px-2 py-0.5 rounded-full ${colorEstado(c.estado)}`}>
                    {c.estado === 'FACTURADA' && c.factura_folio
                      ? `Facturada ${c.factura_serie || ''}-${c.factura_folio}`
                      : c.estado.charAt(0) + c.estado.slice(1).toLowerCase()}
                  </span>
                </td>
                <td className="px-3 py-1.5 text-right whitespace-nowrap">
                  <div className="flex items-center justify-end gap-1">
                    <button onClick={() => setEditando(c.id)}
                      className="text-primary hover:underline text-xs mr-1">Abrir</button>

                    <button onClick={() => setVerCliente(c.id)} title="Ver a quién se le cotiza"
                      className="p-1.5 rounded-lg text-sky-600 hover:bg-sky-50">
                      <UserRound size={16} />
                    </button>

                    <button
                      onClick={() => api.abrirPdfCotizacion(c.id, `COTIZACION-${c.serie}-${c.folio}`)}
                      title="Imprimir el PDF que se le manda al cliente"
                      className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50">
                      <FileText size={16} />
                    </button>

                    <button
                      onClick={async () => {
                        setBajando(c.id);
                        try { await api.bajarExcelCotizacion(c.id, `COTIZACION-${c.serie}-${c.folio}`); }
                        finally { setBajando(null); }
                      }}
                      disabled={bajando === c.id}
                      title="Bajar la misma cotización en Excel, con las cifras como números"
                      className="p-1.5 rounded-lg text-emerald-700 hover:bg-emerald-50 disabled:opacity-50">
                      {bajando === c.id ? <Loader2 size={16} className="animate-spin" /> : <FileSpreadsheet size={16} />}
                    </button>

                    {/* La ya facturada TAMBIÉN se borra. Se pregunta distinto
                        —nombrando la factura y diciendo que no se toca— para
                        que nadie la borre creyendo que borra el comprobante. */}
                    <button
                      onClick={async () => {
                        const facturada = c.estado === 'FACTURADA';
                        const fac = `${c.factura_serie || ''}-${c.factura_folio}`;
                        if (!await confirmar(facturada
                          ? `La cotización ${c.serie}-${c.folio} de ${c.cliente_nombre} YA SE FACTURÓ (${fac}).\n\n`
                            + 'Se borra la cotización; la FACTURA no se toca y sigue en Facturas. ¿Borrarla?'
                          : `¿Borrar la cotización ${c.serie}-${c.folio} de ${c.cliente_nombre}? No se puede deshacer.`)) return;
                        await api.borrarCotizacion(c.id);
                        qc.invalidateQueries({ queryKey: ['cotizaciones'] });
                      }}
                      title={c.estado === 'FACTURADA'
                        ? 'Borrar esta cotización (la factura no se toca)'
                        : 'Borrar esta cotización'}
                      className="p-1.5 rounded-lg text-gray-400 hover:text-rose-600 hover:bg-rose-50">
                      <Trash2 size={16} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editando && (
        <EditorCotizacion
          id={editando === 'nueva' ? null : editando}
          onCerrar={() => { setEditando(null); qc.invalidateQueries({ queryKey: ['cotizaciones'] }); }}
        />
      )}
      {verFormato && <ModalFormato onCerrar={() => setVerFormato(false)} />}

      {verCliente && <ModalCliente id={verCliente} onCerrar={() => setVerCliente(null)} />}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   A QUIÉN SE LE COTIZA — la ficha de quien pidió

   POR QUÉ ES UNA PANTALLA Y NO UNA COLUMNA MÁS
   De la lista se ve el nombre y poco más, y lo que hace falta para DARLE
   SEGUIMIENTO es otra cosa: a qué correo se le contesta, a qué teléfono se le
   habla, qué escribió en «algo que debamos saber». Eso son cinco datos que en
   la tabla no caben y que, cuando la solicitud llegó por el catálogo web, son
   lo único que se tiene de esa persona.

   Y EL PASO QUE FALTABA
   Si no está en el catálogo de clientes, de aquí sale el alta YA LLENA con lo
   que escribió. Antes había que ir a Clientes, teclearlo de nuevo y volver;
   el que lo teclea de nuevo es el que se equivoca en el RFC.
   ═══════════════════════════════════════════════════════════════════════════ */

function ModalCliente({ id, onCerrar }: { id: string; onCerrar: () => void }) {
  const navegar = useNavigate();
  const q = useQuery({ queryKey: ['cotizacion', id], queryFn: () => api.getCotizacion(id) });
  const c: any = q.data?.data;

  const domicilio = c ? [
    [c.cliente_calle, c.cliente_colonia ? `Col. ${c.cliente_colonia}` : ''].filter(Boolean).join(', '),
    [c.cliente_cp ? `CP ${c.cliente_cp}` : '', c.cliente_ciudad].filter(Boolean).join(', '),
  ].filter((x) => x && x.trim()) : [];

  /* El alta se abre llena, pero NO se guarda sola: régimen fiscal y uso de CFDI
   * no los escribió el visitante, y un cliente a medias es con el que después
   * se rechaza una factura. */
  const darDeAlta = () => {
    navegar('/customers', {
      state: {
        altaCliente: {
          businessName: c.cliente_nombre || '',
          rfc: (c.cliente_rfc || '').toUpperCase(),
          email: c.cliente_email || '',
          phone: c.cliente_tel || '',
          street: c.cliente_calle || '',
          neighborhood: c.cliente_colonia || '',
          postalCode: c.cliente_cp || '',
          city: c.cliente_ciudad || '',
        },
      },
    });
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[88vh] flex flex-col">
        <div className="px-4 py-3 border-b flex items-center gap-2">
          <UserRound size={18} className="text-sky-600" />
          <b>A quién se le cotiza</b>
          {c?.serie && <span className="font-mono text-xs text-gray-500">{c.serie}-{c.folio}</span>}
          <button onClick={onCerrar} className="ml-auto text-gray-400 hover:text-gray-700"><X size={18} /></button>
        </div>

        <div className="p-4 space-y-3 overflow-y-auto text-sm">
          {q.isLoading && <div className="py-8 text-center text-gray-500">Cargando…</div>}

          {c && (
            <>
              <div>
                <div className="text-lg font-bold text-gray-900">{c.cliente_nombre}</div>
                <div className="flex flex-wrap items-center gap-1.5 mt-1">
                  {c.cliente_persona && (
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-gray-100 text-gray-700">
                      {c.cliente_persona === 'MORAL' ? 'Empresa' : 'Persona física'}
                    </span>
                  )}
                  {c.origen === 'WEB' && (
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 font-semibold">
                      llegó por el catálogo web
                    </span>
                  )}
                  {c.customer_id ? (
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold">
                      ya es cliente
                    </span>
                  ) : (
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold">
                      no está en el catálogo de clientes
                    </span>
                  )}
                </div>
              </div>

              <div className="rounded-lg border divide-y">
                <Dato icono={<FileText size={14} />} etiqueta="RFC" valor={c.cliente_rfc} />
                <Dato icono={<Mail size={14} />} etiqueta="Correo" valor={c.cliente_email} enlace={c.cliente_email ? `mailto:${c.cliente_email}` : ''} />
                <Dato icono={<Phone size={14} />} etiqueta="Teléfono" valor={c.cliente_tel} enlace={c.cliente_tel ? `tel:${String(c.cliente_tel).replace(/[^+\d]/g, '')}` : ''} />
                <Dato icono={<MapPin size={14} />} etiqueta="Dónde entregar" valor={domicilio.join(' · ')} />
              </div>

              {c.notas && (
                <div className="rounded-lg bg-amber-50 border border-amber-200 p-3">
                  <div className="text-xs font-semibold text-amber-800 mb-0.5">Lo que escribió</div>
                  <div className="text-amber-900 whitespace-pre-wrap">{c.notas}</div>
                </div>
              )}

              {!c.customer_id && (
                <div className="rounded-lg bg-sky-50 border border-sky-200 p-3">
                  <p className="text-xs text-sky-900">
                    Para facturarle hace falta su expediente: el CFDI pide RFC, régimen fiscal
                    y código postal. El alta se abre con lo que ya escribió; sólo hay que
                    completar el régimen.
                  </p>
                  <button onClick={darDeAlta}
                    className="mt-2 bg-sky-600 text-white px-3 py-1.5 rounded-lg text-sm hover:bg-sky-700 flex items-center gap-1.5">
                    <UserPlus size={15} /> Dar de alta este cliente
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        <div className="px-4 py-3 border-t bg-gray-50 rounded-b-xl flex">
          <button onClick={onCerrar} className="ml-auto border px-3 py-1.5 rounded-lg text-sm hover:bg-white">
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}

function Dato({ icono, etiqueta, valor, enlace }: {
  icono: React.ReactNode; etiqueta: string; valor?: string | null; enlace?: string;
}) {
  return (
    <div className="flex items-center gap-2 px-3 py-2">
      <span className="text-gray-400">{icono}</span>
      <span className="text-xs text-gray-500 w-28 shrink-0">{etiqueta}</span>
      {valor
        ? (enlace
          ? <a href={enlace} className="text-primary hover:underline break-all">{valor}</a>
          : <span className="text-gray-800 break-all">{valor}</span>)
        : <span className="text-gray-300">no lo dejó</span>}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   EL FORMATO: captura
   ═══════════════════════════════════════════════════════════════════════════ */

function EditorCotizacion({ id, onCerrar }: { id: string | null; onCerrar: () => void }) {
  const [cab, setCab] = useState<any>({
    fecha: new Date().toISOString().slice(0, 10),
    clienteNombre: '', clienteCalle: '', clienteColonia: '', clienteCp: '', clienteCiudad: '',
    vigencia: '', condiciones: '', vendedor: '', customerId: '',
  });
  const [lineas, setLineas] = useState<Linea[]>(Array.from({ length: RENGLONES }, lineaVacia));
  const [cot, setCot] = useState<any>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [facturar, setFacturar] = useState(false);

  const cat = useQuery({ queryKey: ['cot-catalogos'], queryFn: () => api.getCatalogosCotizacion() });
  const catalogos: any = cat.data?.data || { vigencias: [], condiciones: [], vendedores: [] };

  const productos = useProductos();

  useEffect(() => {
    if (!id) return;
    api.getCotizacion(id).then((r: any) => {
      const c = r.data;
      setCot(c);
      setCab({
        fecha: c.fecha, clienteNombre: c.cliente_nombre || '', clienteCalle: c.cliente_calle || '',
        clienteColonia: c.cliente_colonia || '', clienteCp: c.cliente_cp || '',
        clienteCiudad: c.cliente_ciudad || '', vigencia: c.vigencia || '',
        condiciones: c.condiciones || '', vendedor: c.vendedor || '', customerId: c.customer_id || '',
      });
      const ls: Linea[] = Array.from({ length: RENGLONES }, lineaVacia);
      (c.lineas || []).forEach((l: any, i: number) => {
        if (i >= RENGLONES) return;
        ls[i] = {
          clave: l.clave || '', unidadSat: l.unidad_sat || '', claveSat: l.clave_sat || '',
          descripcion: l.descripcion || '', cantidad: String(l.cantidad ?? ''),
          precio: String(l.precio ?? ''),
          /* El campo del renglon es el POR CIENTO. Una cotizacion vieja,
           * capturada en pesos, trae su por ciento deducido por la migracion;
           * si por lo que sea llegara en cero con pesos guardados, se saca aqui
           * para no mostrar un descuento que si existe como si no estuviera. */
          descuento: String(
            Number(l.descuento_pct) > 0
              ? l.descuento_pct
              : (Number(l.descuento) > 0 && Number(l.cantidad) * Number(l.precio) > 0
                  ? Math.round((Number(l.descuento) / (Number(l.cantidad) * Number(l.precio))) * 10000) / 100
                  : '')
          ),
          productId: l.product_id, facturada: l.facturada,
        };
      });
      setLineas(ls);
    }).catch((e: any) => setErr(e?.response?.data?.message || 'No se pudo abrir'));
  }, [id]);

  const totales = useMemo(() => {
    const sub = lineas.reduce((s, l) => s + (l.descripcion.trim() ? importeDe(l) : 0), 0);
    const subtotal = Math.round(sub * 100) / 100;
    const iva = Math.round(subtotal * 0.16 * 100) / 100;
    return { subtotal, iva, total: Math.round((subtotal + iva) * 100) / 100 };
  }, [lineas]);

  const cambiar = (i: number, campo: keyof Linea, valor: string) =>
    setLineas((prev) => prev.map((l, j) => (j === i ? { ...l, [campo]: valor } : l)));

  /* Elegir un producto llena clave, unidad SAT, descripción y precio: es lo que
   * evita que la misma pieza se cotice con tres descripciones distintas. Todo se
   * puede sobrescribir a mano después, y un renglón puede no ser del catálogo.
   *
   * Llega el REGISTRO del combo, no el texto: buscarlo de vuelta por el nombre se
   * rompe en cuanto hay dos productos que se llaman igual. */
  const elegirProducto = (i: number, p: any) => {
    if (!p) return;
    setLineas((prev) => prev.map((l, j) => j === i ? {
      ...l, productId: p.id, clave: p.sku || l.clave, unidadSat: p.unit_code || l.unidadSat,
      claveSat: p.clave_sat || l.claveSat, descripcion: p.name || l.descripcion,
      precio: l.precio || String(p.base_price ?? ''), cantidad: l.cantidad || '1',
    } : l));
  };

  /* Traer un cliente del catálogo llena el cuadro de CLIENTE. Se deja editable:
   * una cotización se le manda a quien todavía no es cliente, y el domicilio del
   * catalógo puede no ser al que va la mercancía. */
  const elegirCliente = (c: any) => {
    if (!c) return;
    const calle = [c.street, c.ext_number].filter(Boolean).join(' ').trim() || (c.address || '');
    const ciudad = [c.city || c.municipality, c.state].filter(Boolean).join(', ');
    setCab((prev: any) => ({
      ...prev,
      customerId: c.id,
      clienteNombre: c.business_name || prev.clienteNombre,
      clienteCalle: calle || prev.clienteCalle,
      clienteColonia: c.neighborhood || prev.clienteColonia,
      clienteCp: c.postal_code || prev.clienteCp,
      clienteCiudad: ciudad || prev.clienteCiudad,
    }));
  };

  const guardar = async () => {
    setGuardando(true); setErr(''); setMsg('');
    try {
      const r: any = await api.guardarCotizacion({
        id: id || undefined, ...cab,
        customerId: cab.customerId || null,
        lineas: lineas.filter((l) => l.descripcion.trim()).map((l) => ({
          productId: l.productId || null, clave: l.clave, unidadSat: l.unidadSat,
          claveSat: l.claveSat, descripcion: l.descripcion,
          cantidad: n2(l.cantidad) || 1, precio: n2(l.precio), descuentoPct: n2(l.descuento),
        })),
      });
      setMsg(r.message || 'Guardada');
      setTimeout(onCerrar, 600);
    } catch (e: any) {
      setErr(e?.response?.data?.message || 'No se pudo guardar');
    } finally { setGuardando(false); }
  };

  const campo = 'w-full border rounded px-2 py-1 text-sm focus:ring-2 focus:ring-primary/30 focus:border-primary';
  const bloqueado = cot?.estado === 'FACTURADA' || cot?.estado === 'CANCELADA';

  return (
    <div className="fixed inset-0 bg-black/40 flex items-start justify-center z-50 p-4 overflow-y-auto">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-[1200px] my-4">
        {/* Título, acciones y totales ARRIBA y fijos (29/12/2026): la cotización que llega
            por WhatsApp se revisa y se convierte en factura sin bajar al final de los renglones. */}
        <div className="sticky top-0 z-10 bg-white rounded-t-xl shadow-sm">
        <div className="flex items-center gap-2 px-4 py-3 border-b">
          <FileText size={18} className="text-primary" />
          <b className="text-gray-800">
            {cot ? `Cotización ${cot.serie}-${cot.folio}` : 'Nueva cotización'}
          </b>
          {bloqueado && (
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">
              {cot.estado === 'FACTURADA' ? 'Ya facturada — sólo lectura' : 'Cancelada'}
            </span>
          )}
          <button onClick={onCerrar} className="ml-auto text-gray-400 hover:text-gray-700"><X size={18} /></button>
        </div>
        <div className="flex flex-wrap items-center gap-2 px-4 py-2 border-b bg-gray-50">
          {cot?.id && cot?.estado === 'ABIERTA' && (
            <button onClick={() => setFacturar(true)}
              title="Crea la factura en BORRADOR con los renglones que elijas, para revisarla antes de timbrar"
              className="bg-emerald-600 text-white px-3 py-1.5 rounded-lg text-sm hover:bg-emerald-700 flex items-center gap-1.5">
              <Receipt size={15} /> Convertir en factura
            </button>
          )}
          {cot?.id && (
            <button onClick={() => api.abrirPdfCotizacion(cot.id, `COTIZACION-${cot.serie}-${cot.folio}`)}
              className="border px-3 py-1.5 rounded-lg text-sm hover:bg-white flex items-center gap-1.5">
              <FileText size={15} /> PDF
            </button>
          )}
          {cot?.id && cot?.estado === 'ABIERTA' && (
            <>
              <button onClick={async () => {
                if (!confirm('¿Cancelar esta cotización? Deja de contar para el tope y ya no se podrá facturar.')) return;
                await api.cancelarCotizacion(cot.id); onCerrar();
              }} className="border border-amber-300 text-amber-700 px-3 py-1.5 rounded-lg text-sm hover:bg-amber-50 flex items-center gap-1.5">
                <Ban size={15} /> Cancelar
              </button>
              <button onClick={async () => {
                if (!confirm('¿Borrar esta cotización? No se puede deshacer.')) return;
                await api.borrarCotizacion(cot.id); onCerrar();
              }} className="border border-rose-300 text-rose-700 px-3 py-1.5 rounded-lg text-sm hover:bg-rose-50 flex items-center gap-1.5">
                <Trash2 size={15} /> Borrar
              </button>
            </>
          )}
          <div className="ml-auto flex items-baseline gap-4 text-sm tabular-nums">
            <span className="text-gray-500">Subtotal <b className="text-gray-800">{mx(totales.subtotal)}</b></span>
            <span className="text-gray-500">IVA <b className="text-gray-800">{mx(totales.iva)}</b></span>
            <span className="text-gray-700">TOTAL <b className="text-lg text-gray-900">{mx(totales.total)}</b></span>
          </div>
          <button onClick={onCerrar} className="border px-3 py-1.5 rounded-lg text-sm hover:bg-white">
            Cerrar
          </button>
          {!bloqueado && (
            <button onClick={guardar} disabled={guardando}
              className="btn-primary text-sm flex items-center gap-1.5 disabled:opacity-50">
              <Save size={15} /> {guardando ? 'Guardando…' : 'Guardar'}
            </button>
          )}
        </div>
        </div>

        <div className="p-4 space-y-4">
          {err && <div className="text-sm bg-rose-50 border border-rose-300 text-rose-700 rounded px-3 py-2">{err}</div>}
          {msg && <div className="text-sm bg-emerald-50 border border-emerald-300 text-emerald-700 rounded px-3 py-2">{msg}</div>}

          {/* Cliente · folio y fecha */}
          <div className="grid grid-cols-1 lg:grid-cols-[2fr,1fr] gap-3">
            <div className="border rounded-lg p-3">
              <p className="text-xs font-bold text-gray-700 mb-2">CLIENTE</p>
              {!bloqueado && (
                <div className="mb-2">
                  <ComboCliente value={cab.customerId} onChange={(id) => setCab({ ...cab, customerId: id })}
                    onElegir={elegirCliente}
                    placeholder="Traer del catálogo — escribe nombre o RFC…" />
                  <p className="text-[11px] text-gray-400 mt-0.5">
                    O captura los datos a mano, si todavía no es cliente.
                  </p>
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                <input className={`${campo} col-span-2`} placeholder="Nombre o razón social *"
                  value={cab.clienteNombre} disabled={bloqueado}
                  onChange={(e) => setCab({ ...cab, clienteNombre: e.target.value })} />
                <input className={campo} placeholder="Calle y número" value={cab.clienteCalle}
                  disabled={bloqueado} onChange={(e) => setCab({ ...cab, clienteCalle: e.target.value })} />
                <input className={campo} placeholder="Colonia" value={cab.clienteColonia}
                  disabled={bloqueado} onChange={(e) => setCab({ ...cab, clienteColonia: e.target.value })} />
                <input className={campo} placeholder="C.P." value={cab.clienteCp}
                  disabled={bloqueado} onChange={(e) => setCab({ ...cab, clienteCp: e.target.value })} />
                <input className={campo} placeholder="Ciudad, Estado" value={cab.clienteCiudad}
                  disabled={bloqueado} onChange={(e) => setCab({ ...cab, clienteCiudad: e.target.value })} />
              </div>
            </div>
            <div className="border rounded-lg p-3 space-y-2">
              <div>
                <p className="text-xs font-bold text-gray-700">FOLIO</p>
                <p className="text-2xl font-bold text-gray-900">
                  {cot ? `${cot.serie} ${cot.folio}` : <span className="text-base text-gray-400">al guardar</span>}
                </p>
              </div>
              <div>
                <p className="text-xs font-bold text-gray-700 mb-1">FECHA</p>
                <CampoFecha value={cab.fecha} onChange={(v: string) => setCab({ ...cab, fecha: v })}
                  disabled={bloqueado} />
              </div>
            </div>
          </div>

          {/* Vigencia · Condiciones · Vendedor */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <ComboConAlta label="Vigencia" opciones={catalogos.vigencias} valor={cab.vigencia}
              disabled={bloqueado}
              onChange={(v) => setCab({ ...cab, vigencia: v })}
              onAgregar={async (n) => {
                const r: any = await api.agregarCatalogoCotizacion('VIGENCIA', n);
                cat.refetch(); return r.data.nombre;
              }} />
            <ComboConAlta label="Condiciones" opciones={catalogos.condiciones} valor={cab.condiciones}
              disabled={bloqueado}
              onChange={(v) => setCab({ ...cab, condiciones: v })}
              onAgregar={async (n) => {
                const r: any = await api.agregarCatalogoCotizacion('CONDICIONES', n);
                cat.refetch(); return r.data.nombre;
              }} />
            <ComboConAlta label="Vendedor" opciones={catalogos.vendedores} valor={cab.vendedor}
              disabled={bloqueado}
              onChange={(v) => setCab({ ...cab, vendedor: v })}
              onAgregar={async (n) => {
                const r: any = await api.agregarCatalogoCotizacion('VENDEDOR', n);
                cat.refetch(); return r.data.nombre;
              }} />
          </div>

          {/* Los treinta renglones */}
          <div className="border rounded-lg overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-gray-100 text-gray-700">
                <tr>
                  <th className="px-1 py-1.5 w-8">#</th>
                  <th className="px-2 py-1.5 text-left w-24">Clave</th>
                  <th className="px-2 py-1.5 text-left w-20">U. Med.</th>
                  <th className="px-2 py-1.5 text-left">Descripción</th>
                  <th className="px-2 py-1.5 text-right w-20">Cantidad</th>
                  <th className="px-2 py-1.5 text-right w-24">Precio</th>
                  <th className="px-2 py-1.5 text-right w-24" title="Descuento del renglon, en por ciento">
                    Desc. %
                  </th>
                  <th className="px-2 py-1.5 text-right w-28">Importe</th>
                </tr>
              </thead>
              <tbody>
                {lineas.map((l, i) => (
                  <tr key={i} className={`border-t ${l.facturada ? 'bg-emerald-50/60' : ''}`}>
                    <td className="px-1 text-center text-gray-400">{i + 1}</td>
                    <td className="px-1">
                      {bloqueado ? (
                        <input className={campo} value={l.clave} disabled />
                      ) : (
                        <ComboProducto modo="sku" items={productos} value={l.clave}
                          onChange={(t) => cambiar(i, 'clave', t)}
                          onElegir={(p) => elegirProducto(i, p)} />
                      )}
                    </td>
                    <td className="px-1">
                      <input className={campo} value={l.unidadSat} disabled={bloqueado}
                        placeholder="H87"
                        onChange={(e) => cambiar(i, 'unidadSat', e.target.value.toUpperCase())} />
                    </td>
                    <td className="px-1">
                      {bloqueado ? (
                        <input className={campo} value={l.descripcion} disabled />
                      ) : (
                        <ComboProducto modo="descripcion" items={productos} value={l.descripcion}
                          onChange={(t) => cambiar(i, 'descripcion', t)}
                          onElegir={(p) => elegirProducto(i, p)} />
                      )}
                    </td>
                    <td className="px-1">
                      <input className={`${campo} text-right`} value={l.cantidad} disabled={bloqueado}
                        inputMode="decimal"
                        onChange={(e) => cambiar(i, 'cantidad', e.target.value)} />
                    </td>
                    <td className="px-1">
                      <input className={`${campo} text-right`} value={l.precio} disabled={bloqueado}
                        inputMode="decimal"
                        onChange={(e) => cambiar(i, 'precio', e.target.value)} />
                    </td>
                    <td className="px-1">
                      <div className="relative">
                        <input className={`${campo} text-right pr-5`} value={l.descuento}
                          disabled={bloqueado} inputMode="decimal" placeholder="0.00"
                          title={l.descripcion.trim() && pctDe(l) > 0
                            ? `Se descuentan ${mx(descuentoDe(l))}`
                            : 'Descuento del renglon, en por ciento'}
                          onChange={(e) => cambiar(i, 'descuento', e.target.value)} />
                        <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-gray-400 text-[11px]">%</span>
                      </div>
                    </td>
                    <td className="px-2 text-right tabular-nums text-gray-700">
                      {l.descripcion.trim() ? mx(importeDe(l)) : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-gray-50 font-semibold">
                <tr className="border-t-2">
                  <td colSpan={6} />
                  <td className="px-2 py-1 text-right">SUB-TOTAL</td>
                  <td className="px-2 py-1 text-right tabular-nums">{mx(totales.subtotal)}</td>
                </tr>
                <tr>
                  <td colSpan={6} />
                  <td className="px-2 py-1 text-right">IVA</td>
                  <td className="px-2 py-1 text-right tabular-nums">{mx(totales.iva)}</td>
                </tr>
                <tr className="text-base">
                  <td colSpan={6} />
                  <td className="px-2 py-1 text-right">TOTAL</td>
                  <td className="px-2 py-1 text-right tabular-nums">{mx(totales.total)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

      </div>

      {facturar && cot?.id && (
        <ModalFacturar cot={cot} lineas={lineas}
          onCerrar={(hecho) => { setFacturar(false); if (hecho) onCerrar(); }} />
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   CONVERTIR EN FACTURA — se pregunta A QUIÉN y QUÉ
   ═══════════════════════════════════════════════════════════════════════════ */

function ModalFacturar({ cot, lineas, onCerrar }: {
  cot: any; lineas: Linea[]; onCerrar: (hecho: boolean) => void;
}) {
  const conContenido = lineas.map((l, i) => ({ ...l, linea: i + 1 }))
    .filter((l) => l.descripcion.trim());
  const [elegidas, setElegidas] = useState<number[]>(conContenido.map((l) => l.linea));
  const [customerId, setCustomerId] = useState(cot.customer_id || '');
  const [err, setErr] = useState('');
  const [yendo, setYendo] = useState(false);

  const cli = useQuery({ queryKey: ['clientes-cot'], queryFn: () => api.getCustomers(1, 500) });
  const clientes: any[] = (cli.data as any)?.data?.customers || (cli.data as any)?.data || [];

  const sub = conContenido.filter((l) => elegidas.includes(l.linea))
    .reduce((s, l) => s + importeDe(l), 0);
  const descartados = conContenido.length - elegidas.length;

  const facturar = async () => {
    setYendo(true); setErr('');
    try {
      const r: any = await api.facturarCotizacion(cot.id, { customerId, lineas: elegidas });
      alert(r.message || 'Factura creada en borrador');
      onCerrar(true);
    } catch (e: any) {
      setErr(e?.response?.data?.message || 'No se pudo facturar');
    } finally { setYendo(false); }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[88vh] flex flex-col">
        <div className="px-4 py-3 border-b flex items-center gap-2">
          <Receipt size={18} className="text-emerald-600" />
          <b>Convertir {cot.serie}-{cot.folio} en factura</b>
          <button onClick={() => onCerrar(false)} className="ml-auto text-gray-400 hover:text-gray-700"><X size={18} /></button>
        </div>
        <div className="p-4 space-y-3 overflow-y-auto">
          {err && <div className="text-sm bg-rose-50 border border-rose-300 text-rose-700 rounded px-3 py-2">{err}</div>}

          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">
              ¿A qué cliente se le factura?
            </label>
            <select value={customerId} onChange={(e) => setCustomerId(e.target.value)}
              className="w-full border rounded-lg px-3 py-1.5 text-sm">
              <option value="">— elige el cliente —</option>
              {clientes.map((c) => (
                <option key={c.id} value={c.id}>{c.rfc} · {c.business_name}</option>
              ))}
            </select>
            <p className="text-[11px] text-gray-500 mt-1">
              La cotización se le manda a quien pregunta; el CFDI necesita RFC, régimen
              y código postal, así que el cliente se confirma aquí.
            </p>
          </div>

          <div>
            <p className="text-xs font-medium text-gray-600 mb-1">¿Qué renglones se facturan?</p>
            <div className="border rounded-lg divide-y max-h-64 overflow-y-auto">
              {conContenido.map((l) => (
                <label key={l.linea} className="flex items-center gap-2 px-3 py-1.5 text-sm hover:bg-sky-50 cursor-pointer">
                  <input type="checkbox" checked={elegidas.includes(l.linea)}
                    onChange={(e) => setElegidas((p) =>
                      e.target.checked ? [...p, l.linea] : p.filter((x) => x !== l.linea))} />
                  <span className="flex-1 truncate">{l.descripcion}</span>
                  <span className="tabular-nums text-gray-600">{mx(importeDe(l))}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="text-sm flex items-center gap-3">
            <span className="text-gray-600">Se facturan {elegidas.length} de {conContenido.length}:</span>
            <b className="tabular-nums">{mx(sub)}</b> <span className="text-gray-500">+ IVA</span>
          </div>

          {descartados > 0 && (
            <div className="text-sm bg-amber-50 border border-amber-300 text-amber-800 rounded-lg px-3 py-2">
              Los {descartados} renglón(es) que no elijas <b>se quitan de la cotización</b>:
              queda el documento con lo que sí se facturó. Si todavía los vas a vender,
              cierra esto y haz otra cotización con ellos antes de convertir ésta.
            </div>
          )}

          <div className="text-sm bg-sky-50 border border-sky-200 text-sky-800 rounded-lg px-3 py-2">
            La factura se crea en <b>BORRADOR</b>: nada se timbra todavía. Revísala en
            Facturas y ahí la timbras.
          </div>
        </div>
        <div className="px-4 py-3 border-t bg-gray-50 flex items-center gap-2 rounded-b-xl">
          <button onClick={() => onCerrar(false)} className="ml-auto border px-3 py-1.5 rounded-lg text-sm hover:bg-white">
            Cancelar
          </button>
          <button onClick={facturar} disabled={yendo || !customerId || !elegidas.length}
            className="bg-emerald-600 text-white px-3 py-1.5 rounded-lg text-sm hover:bg-emerald-700 disabled:opacity-50">
            {yendo ? 'Creando…' : 'Crear factura en borrador'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   EL PIE DEL FORMATO (una vez por empresa)
   ═══════════════════════════════════════════════════════════════════════════ */

function ModalFormato({ onCerrar }: { onCerrar: () => void }) {
  const [d, setD] = useState<any>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    api.getConfigCotizacion().then((r: any) => setD({
      serie: r.data.serie || 'COT',
      condiciones: r.data.condiciones || '',
      firmaNombre: r.data.firma_nombre || '',
      firmaPuesto: r.data.firma_puesto || '',
      bancoTexto: r.data.banco_texto || '',
    })).catch((e: any) => setErr(e?.response?.data?.message || 'No se pudo leer'));
  }, []);

  const guardar = async () => {
    setErr(''); setMsg('');
    try { await api.setConfigCotizacion(d); setMsg('Guardado'); }
    catch (e: any) { setErr(e?.response?.data?.message || 'No se pudo guardar'); }
  };

  const area = 'w-full border rounded-lg px-3 py-2 text-sm font-mono focus:ring-2 focus:ring-primary/30';

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-3xl max-h-[88vh] flex flex-col">
        <div className="px-4 py-3 border-b flex items-center gap-2">
          <Settings size={18} className="text-primary" />
          <b>Formato de la cotización</b>
          <button onClick={onCerrar} className="ml-auto text-gray-400 hover:text-gray-700"><X size={18} /></button>
        </div>
        {!d ? <p className="p-6 text-gray-500">Cargando…</p> : (
          <div className="p-4 space-y-3 overflow-y-auto">
            {err && <div className="text-sm bg-rose-50 border border-rose-300 text-rose-700 rounded px-3 py-2">{err}</div>}
            {msg && <div className="text-sm bg-emerald-50 border border-emerald-300 text-emerald-700 rounded px-3 py-2">{msg}</div>}
            <p className="text-xs text-gray-500">
              Esto sale en <b>todas</b> las cotizaciones de la empresa. Se captura una vez.
            </p>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Serie del folio</label>
              <input className="border rounded-lg px-3 py-1.5 text-sm w-32" value={d.serie}
                onChange={(e) => setD({ ...d, serie: e.target.value.toUpperCase() })} />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Condiciones de Venta</label>
              <textarea className={area} rows={9} value={d.condiciones}
                onChange={(e) => setD({ ...d, condiciones: e.target.value })} />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Firma — nombre</label>
                <input className="w-full border rounded-lg px-3 py-1.5 text-sm" value={d.firmaNombre}
                  onChange={(e) => setD({ ...d, firmaNombre: e.target.value })} />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Firma — puesto</label>
                <input className="w-full border rounded-lg px-3 py-1.5 text-sm" value={d.firmaPuesto}
                  onChange={(e) => setD({ ...d, firmaPuesto: e.target.value })} />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">
                Datos de transferencia electrónica
              </label>
              <textarea className={area} rows={6} value={d.bancoTexto}
                onChange={(e) => setD({ ...d, bancoTexto: e.target.value })} />
            </div>
          </div>
        )}
        <div className="px-4 py-3 border-t bg-gray-50 flex items-center gap-2 rounded-b-xl">
          <button onClick={onCerrar} className="ml-auto border px-3 py-1.5 rounded-lg text-sm hover:bg-white">Cerrar</button>
          <button onClick={guardar} className="btn-primary text-sm">Guardar</button>
        </div>
      </div>
    </div>
  );
}

export default CotizacionesPage;
