/**
 * Cambio o devolución de un ticket de mostrador.
 *
 * Se abre sobre la venta y plantea el movimiento en dos columnas, como pasa en
 * el mostrador: a la izquierda LO QUE REGRESA el cliente (sólo lo que trae ese
 * ticket, con su precio de ese día), a la derecha LO QUE SE LLEVA. Si la
 * derecha queda vacía, quiere su dinero.
 *
 * EL CAMINO NO SE ELIGE AQUÍ. El servidor dice si la venta va por cambio
 * DIRECTO —no hay comprobante todavía, es lo del mismo día— o con NOTA DE
 * CRÉDITO —ya quedó dentro de un CFDI—, y esta pantalla sólo lo enseña, en el
 * aviso de arriba y en el texto del botón. Decidirlo en el navegador sería un
 * error esperando: una pestaña abierta desde antes del cierre de caja creería
 * que el ticket sigue sin facturar.
 *
 * La diferencia de dinero se calcula a la vista mientras se arma el cambio,
 * porque es lo único que al cajero le urge saber: si cobra o si devuelve.
 */
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  X, RotateCcw, ShoppingBag, Plus, Minus, Trash2, AlertTriangle, CheckCircle2,
  ArrowLeftRight, Receipt, Banknote, Loader2,
} from 'lucide-react';
import api from '@/services/api';
import { ComboProductoId, useProductos } from '@/components/ComboCatalogo';
import { fechaHoraMx } from '@/utils/fecha';

const money = (n: number) =>
  Number(n ?? 0).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });

interface LineaLleva {
  productId: string;
  sku: string;
  name: string;
  quantity: number;
  unitPrice: number;
}

export function PanelCambio({
  saleId, onCerrar, onHecho,
}: {
  saleId: string;
  onCerrar: () => void;
  onHecho: (resultado: any) => void;
}) {
  const productos = useProductos();
  const [regresa, setRegresa] = useState<Record<string, number>>({});
  const [lleva, setLleva] = useState<LineaLleva[]>([]);
  const [motivo, setMotivo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [hecho, setHecho] = useState<any>(null);

  const q = useQuery({
    queryKey: ['pos-cambio', saleId],
    queryFn: () => api.getCambioVenta(saleId),
  });
  const d: any = (q.data as any)?.data;
  const partidas: any[] = d?.partidas || [];
  const via: 'DIRECTO' | 'NOTA_CREDITO' = d?.via || 'DIRECTO';
  const conNota = via === 'NOTA_CREDITO';

  const totalRegresa = useMemo(
    () => partidas.reduce((a, p) => a + (regresa[p.productId] || 0) * Number(p.unitPrice || 0), 0),
    [partidas, regresa]
  );
  const totalLleva = useMemo(
    () => lleva.reduce((a, l) => a + l.quantity * l.unitPrice, 0),
    [lleva]
  );
  const diferencia = Math.round((totalLleva - totalRegresa) * 100) / 100;
  const algoRegresa = Object.values(regresa).some((n) => n > 0);

  /* ── Lo que regresa ── */
  const mover = (p: any, delta: number) => {
    setRegresa((prev) => {
      const actual = prev[p.productId] || 0;
      const tope = Number(p.disponible || 0);
      const nuevo = Math.max(0, Math.min(tope, actual + delta));
      return { ...prev, [p.productId]: nuevo };
    });
  };
  const todo = (p: any) => {
    setRegresa((prev) => ({
      ...prev,
      [p.productId]: (prev[p.productId] || 0) >= Number(p.disponible || 0) ? 0 : Number(p.disponible || 0),
    }));
  };

  /* ── Lo que se lleva ── */
  const agregar = (prod: any) => {
    if (!prod?.id) return;
    setLleva((prev) => {
      const hit = prev.find((l) => l.productId === prod.id);
      if (hit) {
        return prev.map((l) => l.productId === prod.id ? { ...l, quantity: l.quantity + 1 } : l);
      }
      return [...prev, {
        productId: prod.id, sku: prod.sku, name: prod.name,
        quantity: 1, unitPrice: Number(prod.base_price || 0),
      }];
    });
  };
  const qtyLleva = (productId: string, delta: number) => {
    setLleva((prev) => prev
      .map((l) => l.productId === productId ? { ...l, quantity: Math.max(0, l.quantity + delta) } : l)
      .filter((l) => l.quantity > 0));
  };
  const precioLleva = (productId: string, v: string) => {
    setLleva((prev) => prev.map((l) =>
      l.productId === productId ? { ...l, unitPrice: Number(v) || 0 } : l));
  };

  /** Lo mismo que regresa, al mismo precio: el caso normal del mostrador. */
  const mismoImporte = () => {
    const falta = Math.round((totalRegresa - totalLleva) * 100) / 100;
    if (falta <= 0 || lleva.length === 0) return;
    setLleva((prev) => prev.map((l, i) =>
      i === prev.length - 1
        ? { ...l, unitPrice: Math.round((l.unitPrice + falta / l.quantity) * 100) / 100 }
        : l));
  };

  const confirmar = async () => {
    setBusy(true); setError('');
    try {
      const r = await api.hacerCambioPos(saleId, {
        devuelve: partidas
          .filter((p) => (regresa[p.productId] || 0) > 0)
          .map((p) => ({ productId: p.productId, quantity: regresa[p.productId] })),
        entrega: lleva.map((l) => ({
          productId: l.productId, quantity: l.quantity, unitPrice: l.unitPrice,
        })),
        motivo: motivo.trim() || undefined,
      });
      const res = (r as any).data ?? r;
      setHecho(res);
      onHecho(res);
    } catch (e: any) {
      setError(e?.response?.data?.message || e.message || 'No se pudo hacer el cambio');
    } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-start justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-5xl my-4">
        {/* ── Encabezado ── */}
        <div className="flex items-center justify-between px-5 py-4 border-b">
          <div className="flex items-center gap-3">
            <ArrowLeftRight className="text-blue-600" size={26} />
            <div>
              <h2 className="text-xl font-bold text-gray-900">
                Cambio o devolución{d?.venta ? ` · Ticket #${d.venta.folio}` : ''}
              </h2>
              {d?.venta && (
                <p className="text-xs text-gray-500">
                  {fechaHoraMx(d.venta.soldAt)} · {money(Number(d.venta.total))} · caja {d.venta.warehouseCode}
                  {d.venta.facturaFolio
                    ? ` · factura ${d.venta.facturaSerie || ''}${d.venta.facturaFolio}`
                    : ' · sin facturar'}
                </p>
              )}
            </div>
          </div>
          <button onClick={onCerrar} className="p-2 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-lg">
            <X size={22} />
          </button>
        </div>

        {q.isLoading && (
          <p className="p-10 text-center text-gray-500 flex items-center justify-center gap-2">
            <Loader2 className="animate-spin" size={18} /> Abriendo el ticket…
          </p>
        )}

        {/* ── Ya se hizo: el resultado, con los folios a la vista ── */}
        {hecho && (
          <div className="p-6 space-y-4">
            <div className="flex items-start gap-3 bg-emerald-50 border border-emerald-200 rounded-xl p-4">
              <CheckCircle2 className="text-emerald-600 shrink-0" size={24} />
              <div>
                <p className="font-semibold text-emerald-900">
                  Movimiento #{hecho.folio} registrado — {hecho.tipo === 'CAMBIO' ? 'cambio' : 'devolución'}
                </p>
                <p className="text-sm text-emerald-800 mt-0.5">{hecho.mensaje}</p>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {hecho.creditNote && (
                <Dato icono={<Receipt size={16} />} titulo="Nota de crédito"
                  valor={`${hecho.creditNote.serie}-${hecho.creditNote.folio}`}
                  nota={hecho.creditNote.uuid} />
              )}
              {hecho.nuevaVenta && (
                <Dato icono={<ShoppingBag size={16} />} titulo="Ticket nuevo"
                  valor={`#${hecho.nuevaVenta.folio}`}
                  nota={money(hecho.nuevaVenta.total)} />
              )}
              <Dato icono={<Banknote size={16} />} titulo="Caja"
                valor={Math.abs(hecho.diferencia) < 0.01
                  ? 'Sin movimiento'
                  : hecho.diferencia > 0 ? `Cobrar ${money(hecho.diferencia)}`
                                         : `Devolver ${money(Math.abs(hecho.diferencia))}`} />
            </div>
            {(hecho.nuevaVenta?.warnings || []).length > 0 && (
              <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                ⚠ {hecho.nuevaVenta.warnings.join(' · ')}
              </p>
            )}
            <div className="flex justify-end">
              <button onClick={onCerrar}
                className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-semibold">
                Listo
              </button>
            </div>
          </div>
        )}

        {/* ── El planteamiento ── */}
        {!hecho && d && (
          <div className="p-5 space-y-4">
            {/* Por dónde va y por qué, en palabras */}
            <div className={`flex items-start gap-3 rounded-xl border p-3.5 text-sm ${
              conNota
                ? 'bg-amber-50 border-amber-300 text-amber-900'
                : 'bg-emerald-50 border-emerald-300 text-emerald-900'}`}>
              {conNota ? <AlertTriangle className="shrink-0 mt-0.5" size={18} />
                       : <CheckCircle2 className="shrink-0 mt-0.5" size={18} />}
              <div>
                <p className="font-semibold">
                  {conNota ? 'Va con nota de crédito' : 'Cambio directo, sin comprobante'}
                </p>
                <p className="mt-0.5">{d.aviso}</p>
              </div>
            </div>

            {!d.puedeCambiar && (
              <p className="text-sm text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                Esta venta no admite cambios en este momento.
              </p>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* ── Lo que regresa ── */}
              <section className="border rounded-xl overflow-hidden">
                <header className="px-4 py-2.5 bg-rose-50 border-b border-rose-200 flex items-center gap-2">
                  <RotateCcw size={16} className="text-rose-600" />
                  <h3 className="font-bold text-rose-900">Regresa el cliente</h3>
                  <span className="ml-auto text-xs text-rose-700">del ticket #{d.venta.folio}</span>
                </header>
                <div className="divide-y max-h-80 overflow-y-auto">
                  {partidas.length === 0 && (
                    <p className="p-6 text-sm text-gray-400 italic text-center">
                      Este ticket ya no tiene productos.
                    </p>
                  )}
                  {partidas.map((p) => {
                    const n = regresa[p.productId] || 0;
                    const agotado = Number(p.disponible) <= 0;
                    return (
                      <div key={p.productId}
                        className={`flex items-center gap-2 px-3 py-2.5 ${n > 0 ? 'bg-rose-50/60' : ''}`}>
                        <button onClick={() => !agotado && todo(p)} disabled={agotado}
                          className="flex-1 min-w-0 text-left disabled:opacity-50"
                          title={agotado ? 'Ya se devolvió todo' : 'Marcar todo este renglón'}>
                          <p className="text-sm font-medium truncate">{p.name}</p>
                          <p className="text-[11px] text-gray-500 font-mono">
                            {p.sku} · {money(p.unitPrice)} c/u · llevó {p.cantidad}
                            {p.devuelta > 0 && ` · acreditado ${p.devuelta}`}
                            {p.devueltaDirecta > 0 && ` · ya cambió ${p.devueltaDirecta}`}
                          </p>
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          <button onClick={() => mover(p, -1)} disabled={n <= 0}
                            className="p-2 rounded-lg border text-gray-600 hover:bg-gray-100 disabled:opacity-40">
                            <Minus size={14} />
                          </button>
                          <span className="w-10 text-center text-lg font-bold">{n}</span>
                          <button onClick={() => mover(p, +1)} disabled={agotado || n >= Number(p.disponible)}
                            className="p-2 rounded-lg border text-gray-600 hover:bg-gray-100 disabled:opacity-40">
                            <Plus size={14} />
                          </button>
                        </div>
                        <span className="w-20 text-right text-sm font-semibold">
                          {n > 0 ? money(n * Number(p.unitPrice)) : ''}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* ── Lo que se lleva ── */}
              <section className="border rounded-xl overflow-hidden">
                <header className="px-4 py-2.5 bg-emerald-50 border-b border-emerald-200 flex items-center gap-2">
                  <ShoppingBag size={16} className="text-emerald-600" />
                  <h3 className="font-bold text-emerald-900">Se lleva</h3>
                  <span className="ml-auto text-xs text-emerald-700">
                    déjalo vacío si quiere su dinero
                  </span>
                </header>
                <div className="p-3 border-b bg-gray-50">
                  <ComboProductoId
                    value=""
                    onChange={() => { /* el producto se toma de onElegir */ }}
                    onElegir={agregar}
                    items={productos}
                    placeholder="Busca el producto que se lleva (nombre, clave o código)…"
                  />
                </div>
                <div className="divide-y max-h-64 overflow-y-auto">
                  {lleva.length === 0 && (
                    <p className="p-6 text-sm text-gray-400 italic text-center">
                      Nada todavía — así, la devolución es en dinero.
                    </p>
                  )}
                  {lleva.map((l) => (
                    <div key={l.productId} className="flex items-center gap-2 px-3 py-2.5 bg-emerald-50/40">
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium truncate">{l.name}</p>
                        <p className="text-[11px] text-gray-500 font-mono">{l.sku}</p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button onClick={() => qtyLleva(l.productId, -1)}
                          className="p-2 rounded-lg border text-gray-600 hover:bg-gray-100">
                          <Minus size={14} />
                        </button>
                        <span className="w-10 text-center text-lg font-bold">{l.quantity}</span>
                        <button onClick={() => qtyLleva(l.productId, +1)}
                          className="p-2 rounded-lg border text-gray-600 hover:bg-gray-100">
                          <Plus size={14} />
                        </button>
                      </div>
                      <input type="number" min="0" step="any" value={l.unitPrice}
                        onChange={(e) => precioLleva(l.productId, e.target.value)}
                        className="input w-24 text-right" />
                      <span className="w-20 text-right text-sm font-semibold">
                        {money(l.quantity * l.unitPrice)}
                      </span>
                      <button onClick={() => qtyLleva(l.productId, -l.quantity)}
                        className="p-1.5 text-rose-500 hover:bg-rose-100 rounded">
                        <Trash2 size={15} />
                      </button>
                    </div>
                  ))}
                </div>
                {lleva.length > 0 && Math.abs(diferencia) >= 0.01 && diferencia < 0 && (
                  <div className="px-3 py-2 border-t bg-white">
                    <button onClick={mismoImporte}
                      className="text-xs text-blue-700 hover:underline">
                      Ajustar el precio para que quede parejo ({money(Math.abs(diferencia))} de diferencia)
                    </button>
                  </div>
                )}
              </section>
            </div>

            {/* ── Motivo ── */}
            <input value={motivo} onChange={(e) => setMotivo(e.target.value)}
              placeholder="Motivo (opcional): talla, color, no le gustó…"
              className="input w-full" />

            {error && (
              <div className="flex items-start gap-2 bg-rose-50 border border-rose-300 text-rose-800 rounded-lg px-3 py-2.5 text-sm">
                <AlertTriangle size={16} className="shrink-0 mt-0.5" /> <span>{error}</span>
              </div>
            )}

            {/* ── La cuenta y el botón ── */}
            <div className="flex flex-wrap items-center gap-4 border-t pt-4">
              <Cifra titulo="Regresa" valor={totalRegresa} color="text-rose-700" />
              <Cifra titulo="Se lleva" valor={totalLleva} color="text-emerald-700" />
              <div className="px-4 py-2 rounded-xl bg-gray-900 text-white">
                <p className="text-[11px] uppercase tracking-wide text-gray-300">
                  {Math.abs(diferencia) < 0.01 ? 'Parejo'
                    : diferencia > 0 ? 'El cliente paga' : 'Se le devuelve'}
                </p>
                <p className="text-2xl font-bold">{money(Math.abs(diferencia))}</p>
              </div>
              <button onClick={confirmar} disabled={busy || !algoRegresa || !d.puedeCambiar}
                className={`ml-auto flex items-center gap-2 px-6 py-3 rounded-xl font-semibold text-white disabled:opacity-50 ${
                  conNota ? 'bg-amber-600 hover:bg-amber-700' : 'bg-emerald-600 hover:bg-emerald-700'}`}>
                {busy ? <Loader2 className="animate-spin" size={18} /> : <ArrowLeftRight size={18} />}
                {busy ? 'Registrando…'
                  : conNota
                    ? (lleva.length > 0 ? 'Emitir nota y cambiar' : 'Emitir nota y devolver')
                    : (lleva.length > 0 ? 'Hacer el cambio' : 'Devolver')}
              </button>
            </div>

            {/* ── Lo que ya se movió de este ticket ── */}
            {(d.movimientos || []).length > 0 && (
              <div className="border-t pt-3">
                <p className="text-xs font-semibold text-gray-500 uppercase mb-1.5">
                  Antes, en este ticket
                </p>
                <ul className="space-y-1">
                  {d.movimientos.map((m: any) => (
                    <li key={m.id} className="text-xs text-gray-600">
                      #{m.folio} · {m.tipo === 'CAMBIO' ? 'cambio' : 'devolución'}{' '}
                      {m.via === 'NOTA_CREDITO' ? `con nota ${m.nc_serie}-${m.nc_folio}` : 'directo'}
                      {' · '}{fechaHoraMx(m.created_at)}
                      {m.nueva_venta_folio ? ` · ticket nuevo #${m.nueva_venta_folio}` : ''}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Cifra({ titulo, valor, color }: { titulo: string; valor: number; color: string }) {
  return (
    <div>
      <p className="text-[11px] uppercase tracking-wide text-gray-500">{titulo}</p>
      <p className={`text-lg font-bold ${color}`}>{money(valor)}</p>
    </div>
  );
}

function Dato({ icono, titulo, valor, nota }: {
  icono: React.ReactNode; titulo: string; valor: string; nota?: string;
}) {
  return (
    <div className="border rounded-xl p-3">
      <p className="text-[11px] uppercase tracking-wide text-gray-500 flex items-center gap-1.5">
        {icono} {titulo}
      </p>
      <p className="text-lg font-bold text-gray-900">{valor}</p>
      {nota && <p className="text-[11px] text-gray-500 font-mono truncate" title={nota}>{nota}</p>}
    </div>
  );
}

export default PanelCambio;
