/**
 * Invoices Page — listado, descarga PDF/XML, vista previa, timbrado y cancelación.
 *
 * Acciones por fila:
 *  📄 rojo   → descargar PDF
 *  ⬇ verde   → descargar XML
 *  🔍 azul   → vista previa del PDF en modal
 *  🛡 morado → timbrar (requiere CSD del emisor cargado)
 *  ✕ rojo    → cancelar (motivos Anexo 20 del SAT)
 */

import { useEffect, useState } from 'react';
import { confirmar } from '@/utils/avisos';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Plus, Download, FileDown, CheckCircle, Eye, Stamp, X, Ban, Loader2, Wallet, Coins, History,
  Mail, Send, FileText, FileMinus2, Pencil, Ship, Trash2, Copy,
} from 'lucide-react';
import api from '@/services/api';
import { useAuthStore } from '@/store/auth';
import { BanderaMoneda } from '@/components/BanderaMoneda';
import { Invoice } from '@/types';
import { fechaMx, fechaHoraMx } from '@/utils/fecha';

/* ───────────── Helpers de estado (español) ───────────── */

const STATUS_LABEL: Record<string, string> = {
  DRAFT: 'Capturada',
  READY: 'Lista',
  STAMPED: 'Timbrada',
  SENT: 'Enviada',
  PAID: 'Pagada',
  RECEIVED: 'Recibida',
  PARTIAL_PAYMENT: 'Pago parcial',
  CANCELLED: 'Cancelada',
};

const STATUS_COLOR: Record<string, { bg: string; text: string }> = {
  DRAFT:           { bg: 'bg-gray-100',    text: 'text-gray-800' },
  READY:           { bg: 'bg-yellow-100',  text: 'text-yellow-800' },
  STAMPED:         { bg: 'bg-blue-100',    text: 'text-blue-800' },
  SENT:            { bg: 'bg-purple-100',  text: 'text-purple-800' },
  PAID:            { bg: 'bg-green-100',   text: 'text-green-800' },
  RECEIVED:        { bg: 'bg-indigo-100',  text: 'text-indigo-800' },
  PARTIAL_PAYMENT: { bg: 'bg-amber-100',   text: 'text-amber-800' },
  CANCELLED:       { bg: 'bg-red-100',     text: 'text-red-800' },
};

/* ───────────── Motivos de cancelación (Anexo 20, c_MotivoCancelacion) ───────────── */

const CANCEL_REASONS: Array<{ key: string; label: string; needsUUID: boolean }> = [
  { key: '01', label: '01 — Comprobante emitido con errores con relación (sustitución)', needsUUID: true  },
  { key: '02', label: '02 — Comprobante emitido con errores sin relación',                needsUUID: false },
  { key: '03', label: '03 — No se llevó a cabo la operación',                              needsUUID: false },
  { key: '04', label: '04 — Operación nominativa relacionada en una factura global',      needsUUID: false },
];

/* ─────────────────────────────────────────────── */

export function InvoicesPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [stampingId, setStampingId] = useState<string | null>(null);
  const [mailTarget, setMailTarget] = useState<Invoice | null>(null);

  // estado de modales
  const [previewBlob, setPreviewBlob] = useState<{ url: string; filename: string } | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Invoice | null>(null);
  const [paymentTarget, setPaymentTarget] = useState<Invoice | null>(null);
  const [balanceTarget, setBalanceTarget] = useState<Invoice | null>(null);
  const [timbresTarget, setTimbresTarget] = useState<Invoice | null>(null);
  // Recordatorio ANTES de timbrar: muestra el Uso CFDI (y datos fiscales) para
  // cacharlo si está mal y no acabar cancelando la factura. El usuario confirma.
  const [timbrarTarget, setTimbrarTarget] = useState<Invoice | null>(null);

  const { data: invoicesData, isLoading } = useQuery({
    queryKey: ['invoices', page],
    queryFn: () => api.getInvoices(page, 10),
  });

  /* ───────────── PDF ───────────── */

  const handleDownloadPDF = async (invoice: Invoice) => {
    try {
      const blob = await api.generatePDF(invoice.id);
      const fname = `factura-${invoice.serie}-${String(invoice.folio).padStart(6, '0')}.pdf`;
      api.downloadFile(blob, fname);
    } catch (e: any) {
      console.error(e);
      alert(`No se pudo generar el PDF.\n\n${e.response?.data?.message || e.message}`);
    }
  };

  const handlePreviewPDF = async (invoice: Invoice) => {
    try {
      const blob = await api.previewPDF(invoice.id);
      const url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
      const fname = `factura-${invoice.serie}-${String(invoice.folio).padStart(6, '0')}.pdf`;
      setPreviewBlob({ url, filename: fname });
    } catch (e: any) {
      console.error(e);
      alert(`No se pudo generar la vista previa.\n\n${e.response?.data?.message || e.message}`);
    }
  };

  /* ───────────── XML ───────────── */

  const handleDownloadXML = async (invoice: Invoice) => {
    try {
      const blob = await api.getCFDIXML(invoice.id);
      const fname = `factura-${invoice.serie}-${String(invoice.folio).padStart(6, '0')}.xml`;
      api.downloadFile(blob, fname);
    } catch (e: any) {
      alert(`No se pudo descargar el XML.\nQuizá la factura todavía no tiene XML generado (aún está como Capturada).\n\n${e.response?.data?.message || e.message}`);
    }
  };

  /* ───────────── Timbrado (con validación de CSD) ───────────── */

  const handleStamp = async (invoice: Invoice) => {
    setStampingId(invoice.id);
    try {
      const result: any = await api.stampInvoice(invoice.id);
      const d = result?.data || {};
      alert(
        `✅ Factura timbrada con ${d.provider || 'el PAC'}\n\n` +
        `UUID: ${d.uuid || '—'}\n` +
        `Fecha timbrado: ${d.fecha_timbrado || ''}`
      );
      queryClient.invalidateQueries({ queryKey: ['invoices'] });
    } catch (e: any) {
      // El detalle COMPLETO queda en la consola (DevTools → Console) para diagnosticar;
      // el aviso muestra el mensaje legible. El `try/catch` evita que el error tumbe la
      // pantalla; el ErrorBoundary cubre cualquier crash de render aparte.
      const msg = e?.response?.data?.message || e?.response?.data?.error || e?.message || 'Error desconocido al timbrar.';
      // eslint-disable-next-line no-console
      console.error('[timbrado] error', { status: e?.response?.status, data: e?.response?.data, error: e });
      alert(`No se pudo timbrar.\n\n${msg}`);
    } finally {
      setStampingId(null);
    }
  };

  /* ───────────── Borrar borrador ───────────── */
  // Sólo para facturas NO timbradas (DRAFT/Capturada): quita los ejemplos o
  // borradores que no se van a usar. Las timbradas se cancelan, no se borran.
  const handleDelete = async (invoice: Invoice) => {
    if (!await confirmar(`¿Borrar la factura ${(invoice as any).serie || 'FAC'}-${(invoice as any).folio}? Es un borrador no timbrado; no se puede deshacer.`)) return;
    try {
      await api.deleteInvoice(invoice.id);
      queryClient.invalidateQueries({ queryKey: ['invoices'] });
    } catch (e: any) {
      alert(e.response?.data?.message || 'No se pudo borrar la factura.');
    }
  };

  /* ───────────── Cancelación ───────────── */

  const onCancelDone = () => {
    setCancelTarget(null);
    queryClient.invalidateQueries({ queryKey: ['invoices'] });
  };

  /* ───────────────────────────────────── */

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-4xl font-bold text-gray-900">Facturas</h1>
          <p className="text-gray-600 mt-2">Gestiona tus facturas electrónicas</p>
        </div>
        <button
          onClick={() => navigate('/invoices/new')}
          className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-6 py-3 rounded-lg transition-colors"
        >
          <Plus size={20} />
          Nueva Factura
        </button>
      </div>

      {/* Tabla */}
      <div className="bg-white rounded-lg shadow-lg overflow-hidden">
        <table className="w-full">
          <thead className="bg-gray-50 border-b border-gray-200">
            <tr>
              <th className="px-6 py-2 text-left text-sm font-semibold text-gray-900">Folio</th>
              <th className="px-6 py-2 text-left text-sm font-semibold text-gray-900">Cliente</th>
              <th className="px-6 py-2 text-left text-sm font-semibold text-gray-900">Fecha</th>
              <th className="px-6 py-2 text-right text-sm font-semibold text-gray-900">Total</th>
              <th className="px-6 py-2 text-right text-sm font-semibold text-gray-900">Saldo</th>
              <th className="px-6 py-2 text-left text-sm font-semibold text-gray-900">Estado</th>
              <th className="px-6 py-2 text-left text-sm font-semibold text-gray-900">Acciones</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200">
            {isLoading ? (
              <tr><td colSpan={7} className="px-6 py-8 text-center text-gray-600">Cargando…</td></tr>
            ) : invoicesData?.data?.invoices?.length === 0 ? (
              <tr><td colSpan={7} className="px-6 py-8 text-center text-gray-600">No hay facturas</td></tr>
            ) : (
              invoicesData?.data?.invoices?.map((invoice: Invoice) => {
                const canStamp  = !invoice.is_stamped && invoice.status !== 'CANCELLED' && invoice.status !== 'STAMPED';
                // canCancel abarca 2 escenarios:
                //   1. Factura viva → cancelar por primera vez (envía al PAC).
                //   2. Factura CANCELLED localmente pero pac_id=SW_SAPIEN → resend al PAC
                //      (para sincronizar cuando el bypass local se usó antes).
                const isResendable =
                  invoice.status === 'CANCELLED' &&
                  (invoice as any).pac_id === 'SW_SAPIEN';
                const canCancel = invoice.status !== 'CANCELLED' || isResendable;
                // Editar: solo antes de timbrar. Una vez timbrada la factura es
                // inmutable (regla SAT). El backend rechaza el PUT en no-DRAFT.
                const canEdit = !invoice.is_stamped && invoice.status === 'DRAFT';
                // Saldo real (total − pagos − NC). Si llega como 0 la factura ya está liquidada.
                const saldoReal = Number((invoice as any).balance ?? invoice.total);
                const liquidada = saldoReal <= 0.01;
                // COMPLEMENTO DE PAGO = SÓLO PPD (Anexo 20). Diferencia clave:
                //   · PUE (Pago en Una sola Exhibición): se paga al emitir con su forma
                //     de pago REAL (01 efectivo, 03 transferencia…); YA está pagada y NO
                //     lleva complemento. Por eso no debe salir el ícono de cartera.
                //   · PPD (Pago en Parcialidades o Diferido): forma de pago "99 Por
                //     definir"; por CADA pago recibido se timbra un complemento (CFDI P).
                const esPPD = String((invoice as any).payment_method || '').toUpperCase() === 'PPD';
                // Pago aplica solo si: es PPD, está timbrada, no cancelada/DRAFT y TIENE
                // SALDO PENDIENTE. Si una PARTIAL_PAYMENT quedó en saldo 0 por pagos+NC, no
                // debe permitir más complementos (no hay nada que cobrar).
                const canPay = esPPD &&
                  invoice.is_stamped &&
                  !['PAID', 'CANCELLED', 'DRAFT'].includes(invoice.status) &&
                  !liquidada;
                // ESTADO VISIBLE: una PUE está PAGADA desde que se timbra (se liquida
                // con su forma de pago real y NO lleva complemento), así que se muestra
                // «Pagada» aunque el status interno siga en STAMPED/SENT. Sólo la PPD
                // conserva su estado de cobranza. Ver [[pue-ppd-cobranza-regla]].
                const esPue = Boolean((invoice as any).es_pue) ||
                  String((invoice as any).payment_method || '').toUpperCase().startsWith('PUE');
                const estadoVisible =
                  esPue && invoice.is_stamped &&
                  invoice.status !== 'CANCELLED' && invoice.status !== 'DRAFT'
                    ? 'PAID'
                    : invoice.status;
                return (
                  <tr key={invoice.id} className="hover:bg-gray-50">
                    <td className="px-6 py-2 text-sm font-medium text-gray-900">
                      {invoice.serie}-{String(invoice.folio).padStart(6, '0')}
                    </td>
                    <td className="px-6 py-2 text-sm text-gray-600">{invoice.customer_name}</td>
                    <td className="px-6 py-2 text-sm text-gray-600">
                      {fechaMx(invoice.date_issued)}
                    </td>
                    <td className="px-6 py-2 text-sm font-semibold text-gray-900 text-right tabular-nums">
                      {/* La bandera va PEGADA al importe, no en su propia
                          columna: la moneda no es un dato suelto, es lo que
                          define qué significa ese número. Separarla obliga a
                          mirar dos lugares para leer una sola cosa.
                          La bandera ya es de ancho fijo (SVG cuadrado, shrink-0);
                          el importe lleva tabular-nums (en el <td>) para que los
                          dígitos caigan en columna de una fila a otra aunque
                          cambie la moneda (MXN/USD/EUR/GBP). */}
                      <span className="inline-flex items-center justify-end gap-2">
                        <BanderaMoneda moneda={(invoice as any).currency} />
                        <span>$ {Number(invoice.total).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                      </span>
                    </td>
                    <td className="px-6 py-2 text-sm text-right tabular-nums">
                      {(() => {
                        const bal = Number((invoice as any).balance ?? invoice.total);
                        const paid = Number((invoice as any).paid_total || 0);
                        const cred = Number((invoice as any).credited_total || 0);
                        const isSettled = bal <= 0.01;
                        return (
                          <div>
                            <span className={`font-bold ${isSettled ? 'text-emerald-700' : 'text-amber-700'}`}>
                              $ {bal.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </span>
                            {(paid > 0 || cred > 0) && (
                              <p className="text-[10px] text-gray-500 mt-0.5 leading-tight">
                                {paid > 0 && <>pagado ${paid.toLocaleString('es-MX', { minimumFractionDigits: 2 })}</>}
                                {paid > 0 && cred > 0 && ' · '}
                                {cred > 0 && <>NC ${cred.toLocaleString('es-MX', { minimumFractionDigits: 2 })}</>}
                              </p>
                            )}
                          </div>
                        );
                      })()}
                    </td>
                    <td className="px-6 py-2">
                      <StatusBadge status={estadoVisible} />
                    </td>
                    <td className="px-6 py-2">
                      <div className="flex items-center gap-1">
                        <IconBtn color="red"    title="Descargar PDF"     onClick={() => handleDownloadPDF(invoice)}><FileDown size={18} /></IconBtn>
                        <IconBtn color="green"  title="Descargar XML"     onClick={() => handleDownloadXML(invoice)}><Download size={18} /></IconBtn>
                        <IconBtn color="blue"   title="Vista previa"      onClick={() => handlePreviewPDF(invoice)}><Eye size={18} /></IconBtn>
                        {/* Rojo cuando la factura YA lleva Carta Porte.
                             El color distingue de un vistazo cuáles son de
                             traslado sin abrir ninguna: antes había que entrar
                             factura por factura para saberlo. */}
                        <IconBtn
                          color={(invoice as any).tiene_carta_porte ? 'red' : 'amber'}
                          title={
                            (invoice as any).tiene_carta_porte
                              ? 'Esta factura lleva Carta Porte — clic para verla'
                              : invoice.is_stamped
                                ? 'Carta Porte no disponible — las facturas timbradas ya no pueden anexar Carta Porte. Debe crearse antes del timbrado.'
                                : 'Carta Porte'
                          }
                          /* Con Carta Porte ya creada SÍ se puede abrir aunque
                             esté timbrada: bloquearlo impedía consultar la que
                             uno mismo emitió. Lo que no se permite es crear una
                             nueva sobre una factura timbrada. */
                          disabled={invoice.is_stamped && !(invoice as any).tiene_carta_porte}
                          onClick={() => ((invoice as any).tiene_carta_porte || !invoice.is_stamped)
                            && navigate(`/invoices/${invoice.id}/carta-porte`)}
                        ><Ship size={18} /></IconBtn>
                        {/* Clonar: crea una NUEVA factura con los mismos datos
                             (cliente, líneas, impuestos, moneda) pero folio y
                             fecha nuevos, lista para editar. Se muestra siempre
                             —incluso en timbradas— porque el caso típico es
                             rehacer una factura parecida a una que ya se emitió. */}
                        <IconBtn color="teal" title="Clonar factura (nueva, con folio y fecha de hoy, editable)"
                          onClick={() => navigate(`/invoices/new?clonar=${invoice.id}`)}>
                          <Copy size={18} />
                        </IconBtn>
                        {canEdit && (
                          <IconBtn color="sky" title="Editar factura (solo DRAFT)"
                            onClick={() => navigate(`/invoices/${invoice.id}/edit`)}>
                            <Pencil size={18} />
                          </IconBtn>
                        )}
                        {canEdit && (
                          <IconBtn color="red" title="Borrar borrador (no timbrado)"
                            onClick={() => handleDelete(invoice)}>
                            <Trash2 size={18} />
                          </IconBtn>
                        )}
                        {canStamp && (
                          <IconBtn color="purple" title="Timbrar (revisa el Uso CFDI antes)"
                            disabled={stampingId === invoice.id}
                            onClick={() => setTimbrarTarget(invoice)}>
                            {stampingId === invoice.id ? <Loader2 size={18} className="animate-spin" /> : <Stamp size={18} />}
                          </IconBtn>
                        )}
                        {canPay && (
                          <IconBtn color="green" title="Timbrar Complemento de Pago"
                            onClick={() => setPaymentTarget(invoice)}>
                            <Wallet size={18} />
                          </IconBtn>
                        )}
                        {(['PARTIAL_PAYMENT', 'PAID'] as string[]).includes(invoice.status) && (
                          <IconBtn color="amber" title="Ver abonos, notas de crédito y saldo"
                            onClick={() => setBalanceTarget(invoice)}>
                            <Coins size={18} />
                          </IconBtn>
                        )}
                        {invoice.is_stamped && (
                          <IconBtn color="indigo" title="Enviar por correo (PDF + XML al cliente)"
                            onClick={() => setMailTarget(invoice)}>
                            <Mail size={18} />
                          </IconBtn>
                        )}
                        {invoice.is_stamped && (
                          <IconBtn color="indigo" title="Historia de timbres (Factura, NC, Pagos)"
                            onClick={() => setTimbresTarget(invoice)}>
                            <History size={18} />
                          </IconBtn>
                        )}
                        {canCancel && (
                          <IconBtn
                            color="orange"
                            title={isResendable
                              ? 'Reintentar cancelación en el PAC (aún vigente en SW)'
                              : 'Cancelar factura'}
                            onClick={() => setCancelTarget(invoice)}>
                            <Ban size={18} />
                          </IconBtn>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Paginación */}
      {invoicesData?.data?.pagination && (
        <div className="flex items-center justify-between">
          <p className="text-sm text-gray-600">Página {page} de {invoicesData.data.pagination.totalPages}</p>
          <div className="flex gap-2">
            <button onClick={() => setPage(Math.max(1, page - 1))} disabled={!invoicesData.data.pagination.hasPrev}
              className="px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50 disabled:opacity-50">Anterior</button>
            <button onClick={() => setPage(page + 1)} disabled={!invoicesData.data.pagination.hasNext}
              className="px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50 disabled:opacity-50">Siguiente</button>
          </div>
        </div>
      )}

      {previewBlob && (
        <PreviewModal url={previewBlob.url} filename={previewBlob.filename}
          onClose={() => {
            URL.revokeObjectURL(previewBlob.url);
            setPreviewBlob(null);
          }}
        />
      )}

      {cancelTarget && (
        <CancelModal invoice={cancelTarget} onClose={() => setCancelTarget(null)} onDone={onCancelDone} />
      )}

      {balanceTarget && (
        <BalanceModal invoice={balanceTarget} onClose={() => setBalanceTarget(null)} />
      )}

      {timbresTarget && (
        <TimbresModal invoice={timbresTarget} onClose={() => setTimbresTarget(null)} />
      )}

      {mailTarget && (
        <MailWrapper invoice={mailTarget} onClose={() => setMailTarget(null)} />
      )}

      {paymentTarget && (
        <PaymentModal
          invoice={paymentTarget}
          onClose={() => setPaymentTarget(null)}
          onDone={() => {
            setPaymentTarget(null);
            queryClient.invalidateQueries({ queryKey: ['invoices'] });
            queryClient.invalidateQueries({ queryKey: ['invoice-balance'] });
          }}
        />
      )}

      {timbrarTarget && (
        <TimbrarRecordatorio invoice={timbrarTarget}
          onClose={() => setTimbrarTarget(null)}
          onTimbrar={() => { const inv = timbrarTarget; setTimbrarTarget(null); handleStamp(inv); }} />
      )}
    </div>
  );
}

/**
 * Recordatorio ANTES de timbrar: muestra los datos fiscales y —sobre todo— el
 * USO CFDI, para cacharlo si está mal y no acabar cancelando la factura (motivo
 * recurrente). No valida contra el SAT; es un último vistazo del humano.
 */
function TimbrarRecordatorio({ invoice, onClose, onTimbrar }: { invoice: Invoice; onClose: () => void; onTimbrar: () => void }) {
  const { data: invResp } = useQuery({ queryKey: ['invoice', invoice.id], queryFn: () => api.getInvoice(invoice.id) });
  const { data: usosResp } = useQuery({ queryKey: ['catalog', 'usoCfdi'], queryFn: () => api.getCatalog('usoCfdi'), staleTime: Infinity });
  const inv: any = (invResp as any)?.data;
  // El catálogo del SAT viene en `.data.entries` (cada entrada: catalog_key + description),
  // NO en `.data`. Con Array.isArray NUNCA truena aunque cambie la forma.
  const usosRaw = (usosResp as any)?.data?.entries;
  const usos: any[] = Array.isArray(usosRaw) ? usosRaw : [];
  const uso = inv?.cfdi_use || '';
  const usoLabel = usos.find((u: any) => u.catalog_key === uso)?.description || '';
  const fmt = (n: any) => Number(n || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-2xl max-w-md w-full" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3 border-b">
          <h3 className="font-bold text-gray-900 flex items-center gap-2"><Stamp size={18} className="text-purple-600" /> Antes de timbrar</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700"><X size={18} /></button>
        </div>
        <div className="p-5 space-y-3 text-sm">
          <p className="text-gray-600">Factura <b>{(invoice as any).serie || 'FAC'}-{String((invoice as any).folio).padStart(6, '0')}</b> a <b>{invoice.customer_name}</b></p>

          {/* USO CFDI — lo que más se equivoca, destacado */}
          <div className="rounded-lg border-2 border-amber-300 bg-amber-50 px-4 py-3">
            <p className="text-[11px] uppercase tracking-wide text-amber-700 font-semibold">Uso CFDI</p>
            <p className="text-lg font-bold text-amber-900">{uso || '—'}{usoLabel ? <span className="font-normal text-amber-800"> — {usoLabel}</span> : ''}</p>
            <p className="text-[11px] text-amber-700 mt-1">¿Corresponde a este cliente? Si está mal, <b>cancela y edítalo</b> antes de timbrar — una factura mal timbrada hay que cancelarla.</p>
          </div>

          {inv && (
            <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[13px] text-gray-600">
              <span>Forma de pago: <b className="text-gray-800">{inv.payment_form || '—'}</b></span>
              <span>Método: <b className="text-gray-800">{inv.payment_method || '—'}</b></span>
              <span>Moneda: <b className="text-gray-800">{inv.currency || 'MXN'}</b></span>
              <span>Total: <b className="text-gray-800 tabular-nums">$ {fmt(inv.total ?? (invoice as any).total)}</b></span>
            </div>
          )}
          <p className="text-[11px] text-gray-500">Se timbrará un CFDI real con el CSD del emisor. Esto no se puede deshacer sin cancelar.</p>
        </div>
        <div className="flex justify-end gap-2 px-5 py-3 border-t bg-gray-50">
          <button onClick={onClose} className="px-4 py-2 text-sm rounded-lg border text-gray-700 hover:bg-gray-100">Cancelar</button>
          <button onClick={onTimbrar} disabled={!inv}
            className="px-4 py-2 text-sm rounded-lg bg-purple-600 text-white font-medium hover:bg-purple-700 disabled:opacity-50 inline-flex items-center gap-1.5">
            <Stamp size={15} /> El Uso CFDI es correcto, timbrar
          </button>
        </div>
      </div>
    </div>
  );
}

/* ───────────── Modal de Complemento de Pago ───────────── */

function PaymentModal({
  invoice, onClose, onDone,
}: {
  invoice: Invoice;
  onClose: () => void;
  onDone: () => void;
}) {
  const [paymentDate, setPaymentDate] = useState(() => new Date().toISOString().slice(0, 16));
  const [paymentForm, setPaymentForm] = useState('03');
  const [paymentMethod, setPaymentMethod] = useState('PUE');
  const [amount, setAmount] = useState<number>(0);   // en la MONEDA DEL PAGO
  const [amountTouched, setAmountTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  /* Moneda de la FACTURA vs moneda EN QUE SE PAGA. Caso del usuario: factura en USD
   * cobrada en MXN → se captura el tipo de cambio y de ahí sale la diferencia cambiaria. */
  const monedaFactura = String((invoice as any).currency || 'MXN').toUpperCase();
  const esMonedaExtranjera = monedaFactura !== 'MXN';
  const [monedaPago, setMonedaPago] = useState(monedaFactura);
  const [tipoCambio, setTipoCambio] = useState<number>(0);
  // Se puede COBRAR en cualquiera de las monedas monitoreadas (el conector trae MXN/USD/
  // EUR/GBP). La lista sale del conector; MXN y la moneda de la factura siempre están.
  const monedasQ = useQuery({ queryKey: ['exrates-list'], queryFn: () => api.getExchangeRates(), staleTime: 5 * 60 * 1000 });
  const monitoreadas: string[] = (((monedasQ.data as any)?.items) || [])
    .map((x: any) => String(x?.moneda || '').toUpperCase()).filter(Boolean);
  const monedasPago = [...new Set(['MXN', monedaFactura, ...(monitoreadas.length ? monitoreadas : ['USD', 'EUR', 'GBP'])])];
  // El tipo de cambio es el del DÍA DEL PAGO (la «Fecha del pago» de arriba): así hay
  // diferencia cambiaria contra el de la factura. Se refresca al cambiar la fecha; si lo
  // escribes a mano se respeta (hasta que cambies la fecha).
  const [tcManual, setTcManual] = useState(false);
  const fechaPagoDia = (paymentDate || '').slice(0, 10);
  const tcQuery = useQuery({
    queryKey: ['exrate', monedaFactura, fechaPagoDia],
    queryFn: () => api.getExchangeRate(monedaFactura, fechaPagoDia || undefined),
    enabled: esMonedaExtranjera && !!fechaPagoDia,
  });
  useEffect(() => {
    const v = (tcQuery.data as any)?.valor ?? (tcQuery.data as any)?.data?.valor;
    if (v && !tcManual) setTipoCambio(Number(v));
  }, [tcQuery.data, tcManual]);

  /* OTRAS FACTURAS DEL MISMO CLIENTE.
   *
   * Un CFDI tipo P admite varios DoctoRelacionado, así que un depósito que cubre
   * tres facturas debe consumir UN timbre y generar UN comprobante. Antes había
   * que registrar tres pagos: tres timbres, tres folios y un cliente recibiendo
   * tres archivos por un solo movimiento bancario.
   *
   * Sólo del MISMO cliente: un comprobante tiene un receptor, y mezclar dos
   * sería imposible en el Anexo 20, no una limitación del sistema. */
  const [extras, setExtras] = useState<Record<string, number>>({});

  const otrasFacturas = useQuery({
    queryKey: ['invoices', 'pendientes', invoice.customer_id],
    queryFn: () => api.getInvoices(1, 100),
    enabled: !!invoice.customer_id,
  });

  const candidatas: any[] = (((otrasFacturas.data as any)?.data?.invoices)
    || ((otrasFacturas.data as any)?.data) || [])
    .filter((f: any) =>
      f.id !== invoice.id &&
      f.customer_id === invoice.customer_id &&
      f.cfdi_uuid &&
      ['STAMPED', 'PARTIAL_PAYMENT'].includes(f.status));

  const saldoDe = (f: any) =>
    Math.max(0, Number(f.total || 0) - Number(f.paid_total || 0) - Number(f.credited_total || 0));

  const alternar = (f: any) => {
    setExtras((prev) => {
      const copia = { ...prev };
      if (f.id in copia) delete copia[f.id];
      else copia[f.id] = saldoDe(f);   // por omisión, el saldo completo
      return copia;
    });
  };

  const totalExtras = Object.values(extras).reduce((a, n) => a + (Number(n) || 0), 0);
  const totalPago = amount + totalExtras;

  const formasPago = useQuery({
    queryKey: ['catalog', 'formapago'],
    queryFn: () => api.getCatalog('formapago'),
    staleTime: Infinity,
  });

  // Saldo REAL desde el endpoint que ya considera pagos + notas de crédito.
  // (Antes leíamos solo pagos previos y el restante quedaba inflado por no
  // descontar las NC aplicadas a la factura.)
  const balance = useQuery({
    queryKey: ['invoice-balance', invoice.id],
    queryFn: () => api.getInvoiceBalance(invoice.id),
  });

  const totals = balance.data?.data?.totals;
  const pagado    = Number(totals?.paid || 0);
  const acreditado = Number(totals?.credited || 0);
  const restante  = Number(totals?.remaining ?? invoice.total);

  /* Conversión moneda del PAGO ↔ moneda de la FACTURA. El «Monto del pago» se captura en
   * la moneda del pago (p. ej. 17,000 MXN) y se CONVIERTE a la de la factura para aplicarlo
   * al saldo (ImpPagado): el peso no es 1:1 con el dólar. */
  const tcPagoQuery = useQuery({
    queryKey: ['exrate', monedaPago, fechaPagoDia],
    queryFn: () => api.getExchangeRate(monedaPago, fechaPagoDia || undefined),
    enabled: monedaPago !== 'MXN' && monedaPago !== monedaFactura && !!fechaPagoDia,
  });
  const rateInvoiceMxn = monedaFactura === 'MXN' ? 1 : (tipoCambio > 0 ? tipoCambio : 0);
  const ratePagoMxn = monedaPago === 'MXN' ? 1
    : monedaPago === monedaFactura ? (tipoCambio > 0 ? tipoCambio : 0)
    : Number((tcPagoQuery.data as any)?.valor ?? (tcPagoQuery.data as any)?.data?.valor ?? 0);
  const necesitaConv = monedaPago !== monedaFactura;
  const factorPagoAFactura = (ratePagoMxn > 0 && rateInvoiceMxn > 0) ? ratePagoMxn / rateInvoiceMxn : 0;
  // Lo que este monto (en moneda del pago) aplica a la factura (en su moneda) = ImpPagado.
  const impPagadoFactura = !necesitaConv
    ? amount
    : (factorPagoAFactura > 0 ? Math.round(amount * factorPagoAFactura * 100) / 100 : 0);
  // Saldo expresado en la moneda del pago (para «Pago total» y la precarga).
  const saldoEnPago = !necesitaConv ? restante
    : (factorPagoAFactura > 0 ? Math.round(restante / factorPagoAFactura * 100) / 100 : restante);

  // Precarga el monto con el saldo (en la moneda del pago) mientras el usuario no lo toque.
  useEffect(() => {
    if (restante > 0 && !amountTouched) setAmount(saldoEnPago);
  }, [totals, saldoEnPago, amountTouched, restante]);

  const submit = async () => {
    setError('');
    if (amount <= 0) { setError('Captura un monto mayor que 0'); return; }
    // Si se paga en una moneda distinta a la de la factura, hace falta el tipo de cambio
    // para convertir (si no, no se puede validar contra el saldo ni armar el complemento).
    if (necesitaConv && factorPagoAFactura <= 0) {
      setError(`Captura el tipo de cambio (MXN por ${monedaFactura}) del día del pago.`);
      return;
    }
    // El monto se valida YA CONVERTIDO a la moneda de la factura contra el saldo (el peso
    // no es 1:1 con el dólar): 17,000 MXN ≈ 912 USD, que cabe en un saldo de 8,460 USD.
    if (impPagadoFactura > restante + 0.01) {
      setError(`El monto excede el saldo restante (${restante.toFixed(2)} ${monedaFactura}).`);
      return;
    }
    setBusy(true);
    try {
      const res = await api.createPayment({
        monedaP: monedaPago,
        ...(esMonedaExtranjera ? { tipoCambio } : {}),
        /* La factura desde la que se abrió el modal va primero; las demás
         * después, en el orden en que se marcaron. El backend valida cada una
         * ANTES de llamar al PAC: si alguna no puede pagarse, no se gasta el
         * timbre. */
        documentos: [
          // `monto` va en la moneda de la FACTURA (ImpPagado): el capturado, ya convertido.
          { invoiceId: invoice.id, monto: impPagadoFactura },
          ...Object.entries(extras).map(([invoiceId, monto]) => ({
            invoiceId,
            monto: Number(monto),
          })),
        ],
        paymentDate: new Date(paymentDate).toISOString(),
        paymentForm,
        paymentMethod,
      });
      /* El aviso NOMBRA AL PAC que timbró, en vez de etiquetar el modo.
       *
       * Antes anteponía "(MODO SIMULACIÓN)" y cerraba con una advertencia de
       * falta de validez fiscal. Esa etiqueta se decidía con
       * `is_mock !== false`, así que bastaba con que el backend no mandara el
       * campo para que un timbrado real apareciera rotulado como simulado —
       * exactamente lo que estaba pasando. Decir qué PAC firmó es un dato
       * verificable; decir "modo simulación" era una conclusión que el
       * frontend no está en posición de sacar. */
      alert(
        `✅ Complemento de Pago timbrado con ${res.data?.provider || 'el PAC'}\n\n` +
        `UUID: ${res.data?.payment?.uuid}\n` +
        `Nuevo estatus de la factura: ${res.data?.invoice?.new_status}\n` +
        `Saldo restante: $${(res.data?.invoice?.remaining || 0).toFixed(2)}`
      );
      onDone();
    } catch (e: any) {
      setError(e.response?.data?.message || e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg shadow-2xl w-full max-w-lg">
        <div className="flex items-center justify-between p-5 border-b border-gray-200">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-emerald-100 rounded-lg flex items-center justify-center">
              <Wallet className="text-emerald-700" size={20} />
            </div>
            <div>
              <h2 className="font-bold text-gray-900">Complemento de Pago</h2>
              <p className="text-xs text-gray-500">
                Factura {invoice.serie}-{String(invoice.folio).padStart(6, '0')} — CFDI tipo P
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-gray-100 rounded-lg"><X size={20} /></button>
        </div>

        <div className="p-5 space-y-4">
          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 px-3 py-2 rounded text-sm">{error}</div>
          )}

          <div className="bg-gray-50 border border-gray-200 rounded p-3 text-sm space-y-1">
            <div className="flex justify-between">
              <span className="text-gray-600">Total factura:</span>
              <span className="font-semibold">$ {Number(invoice.total).toLocaleString('es-MX', { minimumFractionDigits: 2 })}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-600">Pagos previos:</span>
              <span>− $ {pagado.toLocaleString('es-MX', { minimumFractionDigits: 2 })}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-600">Notas de crédito aplicadas:</span>
              <span className="text-rose-700">− $ {acreditado.toLocaleString('es-MX', { minimumFractionDigits: 2 })}</span>
            </div>
            <div className="flex justify-between text-base font-bold pt-1 border-t border-gray-300">
              <span>Saldo restante:</span>
              <span className="text-emerald-700">$ {restante.toLocaleString('es-MX', { minimumFractionDigits: 2 })}</span>
            </div>
            {balance.isLoading && <p className="text-xs text-gray-400 italic">cargando saldo…</p>}
          </div>

          <label className="block">
            <span className="text-sm font-medium text-gray-700 block mb-1">Fecha del pago</span>
            <input type="datetime-local" value={paymentDate}
              onChange={(e) => { setPaymentDate(e.target.value); setTcManual(false); }} className="input" />
          </label>

          {/* Moneda del pago + tipo de cambio. Para una factura en USD cobrada en pesos,
              aquí se elige MXN y se captura el tipo de cambio: de ahí sale la diferencia
              cambiaria y el complemento se timbra con MonedaP=MXN / EquivalenciaDR. */}
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-sm font-medium text-gray-700 block mb-1">Moneda del pago</span>
              <select value={monedaPago} onChange={(e) => setMonedaPago(e.target.value)} className="input">
                {monedasPago.map((m) => (
                  <option key={m} value={m}>
                    {m}{m === 'MXN' ? ' — Pesos' : m === monedaFactura ? ' (de la factura)' : ''}
                  </option>
                ))}
              </select>
            </label>
            {esMonedaExtranjera && (
              <label className="block">
                <span className="text-sm font-medium text-gray-700 block mb-1">Tipo de cambio (MXN/{monedaFactura})</span>
                <input type="number" step="0.0001" min={0} value={tipoCambio || ''}
                  onChange={(e) => { setTcManual(true); setTipoCambio(parseFloat(e.target.value) || 0); }}
                  placeholder={tcQuery.isLoading ? 'cargando…' : '0.0000'}
                  className="input text-right" />
              </label>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-sm font-medium text-gray-700 block mb-1">Forma de pago (c_FormaPago)</span>
              <select value={paymentForm} onChange={(e) => setPaymentForm(e.target.value)} className="input">
                {(formasPago.data?.data?.entries || [
                  { catalog_key: '03', description: 'Transferencia electrónica' },
                  { catalog_key: '01', description: 'Efectivo' },
                ]).map((f: any) => (
                  <option key={f.catalog_key} value={f.catalog_key}>{f.catalog_key} — {f.description}</option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-sm font-medium text-gray-700 block mb-1">Método</span>
              <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)} className="input">
                <option value="PUE">PUE — Una exhibición</option>
                <option value="PPD">PPD — Parcial / diferido</option>
              </select>
            </label>
          </div>

          <label className="block">
            <span className="text-sm font-medium text-gray-700 block mb-1">
              Monto del pago ({monedaPago})
            </span>
            <div className="flex gap-2">
              <input type="number" min={0.01} step="0.01"
                value={amount}
                onChange={(e) => { setAmountTouched(true); setAmount(parseFloat(e.target.value) || 0); }}
                className="input flex-1 text-right" />
              <button type="button" onClick={() => { setAmountTouched(true); setAmount(saldoEnPago); }}
                className="px-3 py-1 text-xs border border-gray-300 rounded hover:bg-gray-50">
                Pago total
              </button>
            </div>
            <span className="text-xs text-gray-500 block mt-1">
              {impPagadoFactura >= restante - 0.01 ? '→ Marca la factura como Pagada' : '→ Marca la factura como Pago parcial'}
            </span>
            {/* Si se paga en otra moneda, lo que REALMENTE se aplica a la factura (convertido). */}
            {necesitaConv && factorPagoAFactura > 0 && (
              <span className="text-xs text-emerald-700 block mt-0.5">
                ≈ {impPagadoFactura.toLocaleString('es-MX', { minimumFractionDigits: 2 })} {monedaFactura} se aplican a la factura
                <span className="text-gray-400"> · saldo {restante.toLocaleString('es-MX', { minimumFractionDigits: 2 })} {monedaFactura}</span>
              </span>
            )}
          </label>

          {/* CUBRIR OTRAS FACTURAS CON EL MISMO PAGO.
              Sólo aparece si el cliente tiene más facturas pendientes: cuando no
              las hay, un bloque vacío sería ruido en la pantalla que más se usa. */}
          {candidatas.length > 0 && (
            <div className="border border-slate-200 rounded-lg">
              <div className="px-3 py-2 bg-slate-50 border-b border-slate-200">
                <span className="text-sm font-medium text-slate-700">
                  Cubrir otras facturas del mismo cliente
                </span>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Un solo comprobante y un solo timbre para todas las que marques.
                </p>
              </div>
              <div className="max-h-44 overflow-y-auto divide-y divide-slate-100">
                {candidatas.map((f: any) => {
                  const marcada = f.id in extras;
                  const saldo = saldoDe(f);
                  return (
                    <div key={f.id} className="flex items-center gap-2 px-3 py-2">
                      <input
                        type="checkbox"
                        checked={marcada}
                        onChange={() => alternar(f)}
                        className="shrink-0"
                      />
                      <span className="text-sm text-slate-700 flex-1 truncate">
                        {f.serie}-{String(f.folio).padStart(6, '0')}
                        <span className="text-slate-400 text-xs"> · saldo ${saldo.toFixed(2)}</span>
                      </span>
                      <input
                        type="number"
                        min={0.01}
                        step="0.01"
                        max={saldo}
                        disabled={!marcada}
                        value={marcada ? extras[f.id] : ''}
                        onChange={(e) => setExtras((prev) => ({
                          ...prev,
                          [f.id]: parseFloat(e.target.value) || 0,
                        }))}
                        className="input w-28 text-right text-sm disabled:bg-slate-50"
                      />
                    </div>
                  );
                })}
              </div>
              {totalExtras > 0 && (
                <div className="px-3 py-2 bg-slate-50 border-t border-slate-200 flex justify-between text-sm">
                  <span className="text-slate-600">
                    Total del pago ({Object.keys(extras).length + 1} facturas)
                  </span>
                  <b className="text-slate-900">${totalPago.toFixed(2)}</b>
                </div>
              )}
            </div>
          )}

          <div className="bg-blue-50 border border-blue-200 text-blue-800 px-3 py-2 rounded text-xs">
            <b>Anexo 20:</b> el Complemento de Pago se emite cuando el método es PPD o cuando una factura PUE
            se cobra parcialmente. Plazo: a más tardar el 5° día natural del mes siguiente al pago.
          </div>
        </div>

        <div className="flex gap-3 p-5 border-t border-gray-200">
          <button onClick={onClose}
            className="flex-1 px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50">Cancelar</button>
          <button onClick={submit} disabled={busy}
            className="flex-1 flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-4 py-2 rounded-lg">
            <Wallet size={16} />
            {busy ? 'Timbrando…' : 'Timbrar Pago'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ───────────── helpers UI ───────────── */

function StatusBadge({ status }: { status: string }) {
  const c = STATUS_COLOR[status] || STATUS_COLOR.DRAFT;
  const label = STATUS_LABEL[status] || status;
  return (
    <span className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-sm font-medium ${c.bg} ${c.text}`}>
      {status === 'PAID' && <CheckCircle size={14} />}
      {label}
    </span>
  );
}

function IconBtn({
  color, title, onClick, disabled, children,
}: {
  color: 'red' | 'green' | 'blue' | 'purple' | 'orange' | 'amber' | 'indigo' | 'sky' | 'teal';
  title: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  const colors: Record<string, string> = {
    red: 'text-red-600 hover:bg-red-50',
    green: 'text-green-600 hover:bg-green-50',
    blue: 'text-blue-600 hover:bg-blue-50',
    purple: 'text-purple-600 hover:bg-purple-50',
    orange: 'text-orange-600 hover:bg-orange-50',
    amber: 'text-amber-600 hover:bg-amber-50',
    indigo: 'text-indigo-600 hover:bg-indigo-50',
    sky: 'text-sky-600 hover:bg-sky-50',
    teal: 'text-teal-600 hover:bg-teal-50',
  };
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={`p-2 rounded-lg transition-colors disabled:opacity-50 ${colors[color]}`}
    >
      {children}
    </button>
  );
}

/* ───────────── Detalle de saldo (abonos + NC + remanente) ───────────── */

function BalanceModal({ invoice, onClose }: { invoice: Invoice; onClose: () => void }) {
  const [showMail, setShowMail] = useState(false);
  const { data, isLoading } = useQuery({
    queryKey: ['invoice-balance', invoice.id],
    queryFn: () => api.getInvoiceBalance(invoice.id),
  });

  const fmt = (n: any) =>
    Number(n || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const d = data?.data;
  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between p-5 border-b border-gray-200">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-amber-100 rounded-lg flex items-center justify-center">
              <Coins className="text-amber-700" size={20} />
            </div>
            <div>
              <h2 className="font-bold text-gray-900">
                Saldo de {invoice.serie}-{String(invoice.folio).padStart(6, '0')}
              </h2>
              <p className="text-xs text-gray-500">Pagos parciales + Notas de crédito aplicadas</p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-gray-100 rounded-lg"><X size={20} /></button>
        </div>

        {isLoading || !d ? (
          <div className="p-8 text-center text-gray-500">Cargando…</div>
        ) : (
          <div className="p-5 space-y-4">
            <div className="grid grid-cols-4 gap-3">
              <Stat label="Total"      value={`$ ${fmt(d.totals.total)}`}      tone="slate" />
              <Stat label="Pagado"     value={`$ ${fmt(d.totals.paid)}`}       tone="emerald" />
              <Stat label="NC aplicadas" value={`$ ${fmt(d.totals.credited)}`} tone="rose" />
              <Stat label="Saldo"      value={`$ ${fmt(d.totals.remaining)}`}  tone={d.totals.remaining <= 0.01 ? 'emerald' : 'amber'} />
            </div>

            <div>
              <h3 className="text-sm font-semibold text-gray-700 mb-2">
                Abonos ({d.counts.payments})
              </h3>
              {d.payments.length === 0 ? (
                <p className="text-sm text-gray-500 italic">Sin pagos registrados.</p>
              ) : (
                <table className="w-full text-sm border border-gray-200 rounded">
                  <thead className="bg-gray-50 text-gray-600">
                    <tr>
                      <th className="px-3 py-2 text-left">Fecha</th>
                      <th className="px-3 py-2 text-left">Forma</th>
                      <th className="px-3 py-2 text-left">Ref.</th>
                      <th className="px-3 py-2 text-right">Importe</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {d.payments.map((p: any) => (
                      <tr key={p.id}>
                        <td className="px-3 py-2">{fechaMx(p.payment_date)}</td>
                        <td className="px-3 py-2">{p.payment_form || '—'}</td>
                        <td className="px-3 py-2 text-gray-500">{p.reference || '—'}</td>
                        <td className="px-3 py-2 text-right font-semibold">$ {fmt(p.payment_amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div>
              <h3 className="text-sm font-semibold text-gray-700 mb-2">
                Notas de crédito ({d.counts.creditNotes})
              </h3>
              {d.creditNotes.length === 0 ? (
                <p className="text-sm text-gray-500 italic">Sin NC aplicadas.</p>
              ) : (
                <table className="w-full text-sm border border-gray-200 rounded">
                  <thead className="bg-gray-50 text-gray-600">
                    <tr>
                      <th className="px-3 py-2 text-left">Folio NC</th>
                      <th className="px-3 py-2 text-left">Fecha</th>
                      <th className="px-3 py-2 text-left">Motivo</th>
                      <th className="px-3 py-2 text-right">Importe</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {d.creditNotes.map((n: any) => (
                      <tr key={n.id}>
                        <td className="px-3 py-2 font-medium">{n.serie}-{String(n.folio).padStart(6, '0')}</td>
                        <td className="px-3 py-2">{fechaMx(n.date_issued)}</td>
                        <td className="px-3 py-2 text-gray-500">{n.tipo_relacion} — {n.motivo}</td>
                        <td className="px-3 py-2 text-right font-semibold text-rose-700">−$ {fmt(n.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}

        <div className="flex items-center justify-between p-5 border-t border-gray-200 bg-gray-50">
          <button
            onClick={() => setShowMail(true)}
            disabled={!d}
            className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white px-4 py-2 rounded-lg shadow"
            title="Enviar factura + NCs + pagos por correo"
          >
            <Mail size={16}/> Enviar por correo
          </button>
          <button onClick={onClose} className="px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50">
            Cerrar
          </button>
        </div>

        {showMail && d && (
          <SendMailModal
            invoice={invoice}
            balance={d}
            onClose={() => setShowMail(false)}
          />
        )}
      </div>
    </div>
  );
}

/* ───────────── Modal: enviar PDF + XML por correo ─────────────
 * Recibe el balance ya cargado (factura + NCs + pagos) para mostrar
 * todos los documentos como checkboxes seleccionables.
 */
/** Wrapper que carga balance/NCs/pagos antes de abrir el modal de correo.
 *  Se usa desde el botón Mail de la tabla — no depende de otro modal. */
function MailWrapper({ invoice, onClose }: { invoice: Invoice; onClose: () => void }) {
  const balanceQ = useQuery({
    queryKey: ['invoice-balance', invoice.id],
    queryFn: () => api.getInvoiceBalance(invoice.id),
  });
  const stub = { creditNotes: [], payments: [], totals: {} };
  const balance = balanceQ.data?.data || stub;
  return <SendMailModal invoice={invoice} balance={balance} onClose={onClose} />;
}

function SendMailModal({
  invoice, balance, onClose,
}: {
  invoice: Invoice;
  balance: any;
  onClose: () => void;
}) {
  // Cargamos datos del cliente para prellenar el email destino
  const customerQ = useQuery({
    queryKey: ['customer', invoice.customer_id],
    queryFn: () => api.getCustomer(invoice.customer_id),
    enabled: !!invoice.customer_id,
  });
  const customerEmail = customerQ.data?.data?.email || '';

  const [to, setTo] = useState('');
  const [cc, setCc] = useState('');
  const [subject, setSubject] = useState(
    `Factura ${invoice.serie}-${String(invoice.folio).padStart(6, '0')}`
  );
  const [message, setMessage] = useState(
    'Adjuntamos la factura y documentos fiscales relacionados para su registro contable.\n\nQuedamos atentos a cualquier duda.'
  );

  /* EL PÁRRAFO DE LA CASA Y LOS DATOS DE DEPÓSITO.
   * El cuerpo de arriba es el de este envío; esto es lo que la empresa dejó
   * escrito una vez (condiciones, teléfono de cobranza, lo que sea) y el bloque
   * «Datos para tu pago». Los dos se prellenan con lo guardado y se pueden
   * cambiar aquí sin tocar la configuración: el depósito es dato para un cliente
   * NUEVO, no algo que repetirle cada mes a uno de años. */
  const { user } = useAuthStore();
  const empresaQ = useQuery({
    queryKey: ['empresa-correo', user?.companyId],
    queryFn: () => api.getCompany(user!.companyId!),
    enabled: !!user?.companyId,
  });
  const emp: any = (empresaQ.data as any)?.data || null;
  const [textoAdicional, setTextoAdicional] = useState('');
  const [incluirDeposito, setIncluirDeposito] = useState(false);
  const [tocado, setTocado] = useState(false);
  useEffect(() => {
    if (!emp || tocado) return;
    setTextoAdicional(emp.mail_texto_adicional || '');
    setIncluirDeposito(emp.mail_incluir_deposito === true);
  }, [emp, tocado]);
  const hayDeposito = !!(emp && (emp.deposito_banco || emp.deposito_clabe || emp.deposito_cuenta));

  // Prellenamos "to" cuando llega el cliente
  useEffect(() => { if (customerEmail && !to) setTo(customerEmail); }, [customerEmail]);

  // Selección de adjuntos — factura marcada por default (PDF+XML)
  const [sel, setSel] = useState<Record<string, boolean>>({
    [`invoice_pdf:${invoice.id}`]: true,
    [`invoice_xml:${invoice.id}`]: !!invoice.cfdi_uuid,
  });
  const toggle = (key: string) => setSel((s) => ({ ...s, [key]: !s[key] }));

  const invoiceHasXml = !!invoice.cfdi_uuid;

  /* Todo lo que SE PUEDE mandar de esta factura: sus PDF siempre, y los XML
   * sólo de lo que esté timbrado —un XML sin timbrar no ampara nada y mandarlo
   * al cliente invita a que lo registre—. */
  const disponiblesLista: string[] = [
    `invoice_pdf:${invoice.id}`,
    ...(invoiceHasXml ? [`invoice_xml:${invoice.id}`] : []),
    ...balance.creditNotes.flatMap((n: any) => [
      `credit_note_pdf:${n.id}`,
      ...(n.uuid ? [`credit_note_xml:${n.id}`] : []),
    ]),
    ...balance.payments.flatMap((p: any) => [
      `payment_pdf:${p.id}`,
      ...(p.uuid ? [`payment_xml:${p.id}`] : []),
    ]),
  ];
  /* La Carta Porte viaja DENTRO del CFDI —es un complemento—, así que no es un
   * adjunto aparte. Se detecta por la bandera de la factura para poder decirlo
   * y que nadie la busque en la lista creyendo que falta. */
  const tieneCartaPorte = !!(invoice as any).has_carta_porte ||
                          !!(invoice as any).carta_porte_id;

  const disponibles = disponiblesLista.length;
  const marcados = disponiblesLista.filter((k) => sel[k]).length;
  const marcarTodo = () =>
    setSel(Object.fromEntries(disponiblesLista.map((k) => [k, true])));

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setOk('');
    const attachments = Object.entries(sel)
      .filter(([_, v]) => v)
      .map(([k]) => {
        const [kind, id] = k.split(':');
        return { kind, id };
      });
    if (attachments.length === 0) {
      setError('Selecciona al menos un archivo para enviar'); return;
    }
    if (!to) { setError('Captura el correo destino'); return; }
    setBusy(true);
    try {
      const r = await api.sendInvoiceMail(invoice.id, {
        to, cc, subject, message, attachments,
        textoAdicional, incluirDeposito,
      });
      const attached = r.data?.attached ?? attachments.length;
      const skipped: Array<{ kind: string; message: string }> = r.data?.skipped || [];
      let msg = `Correo enviado a ${r.data.recipients.join(', ')} con ${attached} adjunto(s).`;
      if (skipped.length > 0) {
        msg += ` Omitidos (${skipped.length}): ` + skipped.map((s) => `${s.kind} — ${s.message}`).join(' · ');
      }
      setOk(msg);
    } catch (e: any) {
      setError(e.response?.data?.message || e.message);
    } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4">
      <form onSubmit={submit} className="bg-white rounded-lg shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between p-5 border-b">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-indigo-100 rounded-lg flex items-center justify-center">
              <Mail className="text-indigo-700" size={20}/>
            </div>
            <div>
              <h2 className="font-bold">Enviar documentos por correo</h2>
              <p className="text-xs text-gray-500">
                {invoice.serie}-{String(invoice.folio).padStart(6, '0')} — selecciona los archivos y captura el destinatario
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-2 hover:bg-gray-100 rounded"><X size={18}/></button>
        </div>

        <div className="p-5 space-y-4">
          {error && <div className="bg-red-50 border border-red-200 text-red-700 px-3 py-2 rounded text-sm">{error}</div>}
          {ok    && <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-3 py-2 rounded text-sm">{ok}</div>}

          {/* Destinatario */}
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-sm font-medium block mb-1">Para *</span>
              <input required type="email" value={to} onChange={(e)=>setTo(e.target.value)}
                placeholder="cliente@empresa.com" className="input w-full"/>
              {customerEmail && (
                <p className="text-[11px] text-gray-500 mt-1">
                  Prellenado con el correo del cliente ({customerEmail})
                </p>
              )}
            </label>
            <label className="block">
              <span className="text-sm font-medium block mb-1">CC (opcional)</span>
              <input type="email" value={cc} onChange={(e)=>setCc(e.target.value)}
                placeholder="copia@ejemplo.com" className="input w-full"/>
            </label>
          </div>

          {/* Asunto */}
          <label className="block">
            <span className="text-sm font-medium block mb-1">Asunto</span>
            <input value={subject} onChange={(e)=>setSubject(e.target.value)} className="input w-full"/>
          </label>

          {/* Mensaje */}
          <label className="block">
            <span className="text-sm font-medium block mb-1">Mensaje</span>
            <textarea value={message} onChange={(e)=>setMessage(e.target.value)}
              rows={4} className="input w-full font-sans"/>
          </label>

          {/* Texto adicional de la casa + datos de depósito (opcionales). */}
          <label className="block">
            <span className="text-sm font-medium block mb-1">
              Texto adicional <span className="font-normal text-gray-500">(opcional)</span>
            </span>
            <textarea value={textoAdicional}
              onChange={(e)=>{ setTocado(true); setTextoAdicional(e.target.value); }}
              rows={3} className="input w-full font-sans"
              placeholder="Va entre el mensaje y la firma. Lo que escribas aquí sale sólo en este correo; para dejarlo fijo, guárdalo en Datos de mi empresa."/>
          </label>

          <div className={`rounded-lg border px-3 py-2.5 ${incluirDeposito ? 'border-emerald-200 bg-emerald-50' : 'border-gray-200 bg-gray-50'}`}>
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input type="checkbox" checked={incluirDeposito} disabled={!hayDeposito}
                onChange={(e)=>{ setTocado(true); setIncluirDeposito(e.target.checked); }}
                className="w-4 h-4 mt-0.5 accent-emerald-600 disabled:opacity-40"/>
              <span className="text-sm">
                <b>Incluir los datos de depósito</b>
                <span className="block text-xs text-gray-600 mt-0.5">
                  {hayDeposito
                    ? 'Banco, titular, CLABE y la referencia con el RFC y el folio. Útil para un cliente nuevo; al de años le sobra.'
                    : 'Captura primero los datos bancarios en Datos de mi empresa → Depósito.'}
                </span>
              </span>
            </label>
          </div>

          {/* ── Selección de adjuntos ──
              "Todos los documentos" es lo que se manda casi siempre: el cliente
              registra la factura con sus notas de crédito y sus complementos, y
              que le falte uno significa un correo más. Marcarlos de uno en uno
              con dos NC y tres pagos son diez clics; por eso está el atajo. */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <p className="text-sm font-semibold text-gray-700">
                Adjuntos disponibles
                <span className="ml-2 text-xs font-normal text-gray-500">
                  {marcados} de {disponibles} seleccionado(s)
                </span>
              </p>
              <div className="flex items-center gap-2 text-xs">
                <button type="button" onClick={marcarTodo}
                  className="px-2.5 py-1 border rounded-lg text-primary hover:bg-blue-50">
                  Marcar todo
                </button>
                <button type="button" onClick={() => setSel({})}
                  className="px-2.5 py-1 border rounded-lg text-gray-600 hover:bg-gray-50">
                  Ninguno
                </button>
              </div>
            </div>
            <div className="border border-gray-200 rounded-lg divide-y divide-gray-100 max-h-[280px] overflow-y-auto">
              {/* Factura */}
              <AttachRow
                icon={<FileText size={16} className="text-amber-600"/>}
                title={`Factura ${invoice.serie}-${String(invoice.folio).padStart(6,'0')}`}
                pdfKey={`invoice_pdf:${invoice.id}`}
                xmlKey={`invoice_xml:${invoice.id}`}
                xmlDisabled={!invoiceHasXml}
                xmlHint={!invoiceHasXml ? 'Sin XML (no timbrada)' : undefined}
                sel={sel} toggle={toggle}
              />
              {/* NCs */}
              {balance.creditNotes.map((n: any) => (
                <AttachRow key={n.id}
                  icon={<FileMinus2 size={16} className="text-rose-600"/>}
                  title={`Nota de Crédito ${n.serie || 'NC'}-${String(n.folio).padStart(6,'0')}`}
                  subtitle={`${n.tipo_relacion || ''} · $${Number(n.total).toLocaleString('es-MX',{minimumFractionDigits:2})}`}
                  pdfKey={`credit_note_pdf:${n.id}`}
                  xmlKey={`credit_note_xml:${n.id}`}
                  xmlDisabled={!n.uuid}
                  xmlHint={!n.uuid ? 'Sin XML timbrado' : undefined}
                  sel={sel} toggle={toggle}
                />
              ))}
              {/* Pagos */}
              {balance.payments.map((p: any) => (
                <AttachRow key={p.id}
                  icon={<Wallet size={16} className="text-emerald-600"/>}
                  title={`Complemento de Pago ${p.serie || 'P'}-${String(p.folio || '').padStart(6,'0')}`}
                  subtitle={`${fechaMx(p.payment_date)} · $${Number(p.payment_amount).toLocaleString('es-MX',{minimumFractionDigits:2})}`}
                  pdfKey={`payment_pdf:${p.id}`}
                  xmlKey={`payment_xml:${p.id}`}
                  xmlDisabled={!p.uuid}
                  xmlHint={!p.uuid ? 'Sin XML timbrado' : undefined}
                  sel={sel} toggle={toggle}
                />
              ))}
              {balance.payments.length === 0 && balance.creditNotes.length === 0 && (
                <p className="px-4 py-3 text-xs text-gray-500 italic">
                  Esta factura no tiene notas de crédito ni complementos de pago todavía.
                  Cuando los tenga, aparecerán aquí para mandarlos junto con ella.
                </p>
              )}
            </div>
            {/* La Carta Porte no es un archivo aparte: es un complemento DENTRO
                del CFDI, así que viaja en el XML y en el PDF de la factura.
                Decirlo evita que alguien la busque en esta lista y crea que
                falta. */}
            {tieneCartaPorte && (
              <p className="mt-2 text-[11px] text-gray-500">
                La Carta Porte de esta factura va incluida en su XML y en su PDF:
                es un complemento del CFDI, no un archivo aparte.
              </p>
            )}
          </div>
        </div>

        <div className="flex justify-end gap-2 p-5 border-t bg-gray-50">
          <button type="button" onClick={onClose} className="px-4 py-2 border rounded-lg hover:bg-white">
            Cerrar
          </button>
          <button type="submit" disabled={busy}
            className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-5 py-2 rounded-lg shadow">
            <Send size={16}/> {busy ? 'Enviando…' : 'Enviar correo'}
          </button>
        </div>
      </form>
    </div>
  );
}

function AttachRow({
  icon, title, subtitle, pdfKey, xmlKey, xmlDisabled, xmlHint, sel, toggle,
}: {
  icon: React.ReactNode; title: string; subtitle?: string;
  pdfKey: string; xmlKey: string;
  xmlDisabled?: boolean; xmlHint?: string;
  sel: Record<string, boolean>; toggle: (k: string) => void;
}) {
  return (
    <div className="flex items-center justify-between px-4 py-2.5 hover:bg-gray-50">
      <div className="flex items-center gap-3 min-w-0">
        <div className="shrink-0">{icon}</div>
        <div className="min-w-0">
          <p className="text-sm font-medium text-gray-900 truncate">{title}</p>
          {subtitle && <p className="text-[11px] text-gray-500">{subtitle}</p>}
        </div>
      </div>
      <div className="flex items-center gap-4 shrink-0">
        <label className="flex items-center gap-1.5 text-sm cursor-pointer">
          <input type="checkbox" checked={!!sel[pdfKey]} onChange={()=>toggle(pdfKey)}/>
          <span className="text-red-600 font-mono text-xs">PDF</span>
        </label>
        <label
          className={`flex items-center gap-1.5 text-sm cursor-pointer ${xmlDisabled ? 'opacity-40 pointer-events-none' : ''}`}
          title={xmlHint}
        >
          <input type="checkbox" checked={!!sel[xmlKey]} disabled={xmlDisabled} onChange={()=>toggle(xmlKey)}/>
          <span className="text-blue-600 font-mono text-xs">XML</span>
        </label>
      </div>
    </div>
  );
}

/* ───────────── Historia de Timbres (CFDI I + P + E) ─────────────
 * Bitácora cronológica de todos los timbres ligados a una factura:
 *   · CFDI tipo I  → la factura original (Ingreso)
 *   · CFDI tipo P  → cada complemento de pago timbrado (Anexo 20)
 *   · CFDI tipo E  → cada nota de crédito timbrada (Egreso)
 * Cada renglón muestra UUID, fecha de timbrado, importe y permite descargar PDF.
 */
function TimbresModal({ invoice, onClose }: { invoice: Invoice; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ['invoice-balance', invoice.id],
    queryFn: () => api.getInvoiceBalance(invoice.id),
  });
  const d = data?.data;
  const [busyCancelId, setBusyCancelId] = useState<string | null>(null);

  const cancelDependent = async (
    kind: 'payment' | 'creditNote',
    id: string,
    label: string,
    folio: string
  ) => {
    const motivo = prompt(
      `Cancelar ${label} ${folio}\n\nEscribe el motivo (opcional). Esta acción marca el ` +
      `comprobante como CANCELADO y recalcula el saldo de la factura.`,
      ''
    );
    if (motivo === null) return; // cancel del prompt
    setBusyCancelId(id);
    try {
      if (kind === 'payment') await api.cancelPayment(id, motivo || undefined);
      else                    await api.cancelCreditNote(id, motivo || undefined);
      // Refresca este modal + la lista de facturas (status cambia)
      queryClient.invalidateQueries({ queryKey: ['invoice-balance', invoice.id] });
      queryClient.invalidateQueries({ queryKey: ['invoices'] });
    } catch (e: any) {
      alert(e.response?.data?.message || e.message);
    } finally {
      setBusyCancelId(null);
    }
  };

  const fmt = (n: any) =>
    Number(n || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtDate = (d: any) => (d ? fechaHoraMx(d) : '—');

  // Construye lista cronológica unificada (cada fila con descarga PDF + XML)
  const rows: Array<{
    id?: string;
    kind?: 'payment' | 'creditNote';
    tipo: 'I' | 'P' | 'E';
    label: string;
    folio: string;
    fecha: any;
    importe: number;
    uuid: string | null;
    isCancelled?: boolean;
    badgeBg: string;
    badgeText: string;
    onPdf?: () => Promise<void>;
    onXml?: () => Promise<void>;
  }> = [];

  if (d) {
    const folioInv = d.invoice.folio.replace(/\s+/g, '-');
    rows.push({
      tipo: 'I',
      label: 'Factura (Ingreso)',
      folio: d.invoice.folio,
      fecha: d.invoice.pac_timestamp || d.invoice.date_issued,
      importe: Number(d.invoice.total),
      uuid: d.invoice.cfdi_uuid,
      badgeBg: 'bg-blue-100',
      badgeText: 'text-blue-800',
      onPdf: async () => {
        const blob = await api.generatePDF(invoice.id);
        api.downloadFile(blob, `factura-${folioInv}.pdf`);
      },
      onXml: async () => {
        const blob = await api.getCFDIXML(invoice.id);
        api.downloadFile(blob, `factura-${folioInv}.xml`);
      },
    });
    for (const p of d.payments) {
      const f = `${p.serie || 'P'}-${String(p.folio || 0).padStart(6, '0')}`;
      rows.push({
        id: p.id,
        kind: 'payment',
        tipo: 'P',
        label: 'Complemento de Pago',
        folio: f,
        fecha: p.pac_timestamp || p.payment_date,
        importe: Number(p.payment_amount),
        uuid: p.uuid || p.payment_uuid,
        isCancelled: p.document_status === 'CANCELLED',
        badgeBg: 'bg-emerald-100',
        badgeText: 'text-emerald-800',
        onPdf: async () => {
          const blob = await api.paymentPDF(p.id);
          api.downloadFile(blob, `pago-${f}.pdf`);
        },
        onXml: async () => {
          const blob = await api.paymentXML(p.id);
          api.downloadFile(blob, `pago-${f}.xml`);
        },
      });
    }
    for (const n of d.creditNotes) {
      const f = `${n.serie || 'NC'}-${String(n.folio).padStart(6, '0')}`;
      rows.push({
        id: n.id,
        kind: 'creditNote',
        tipo: 'E',
        label: 'Nota de Crédito',
        folio: f,
        fecha: n.pac_timestamp || n.date_issued,
        importe: Number(n.total),
        uuid: n.uuid,
        isCancelled: n.status === 'CANCELLED',
        badgeBg: 'bg-rose-100',
        badgeText: 'text-rose-800',
        onPdf: async () => {
          const blob = await api.creditNotePDF(n.id);
          api.downloadFile(blob, `nota-credito-${f}.pdf`);
        },
        onXml: async () => {
          const blob = await api.creditNoteXML(n.id);
          api.downloadFile(blob, `nota-credito-${f}.xml`);
        },
      });
    }
    rows.sort((a, b) => new Date(a.fecha).getTime() - new Date(b.fecha).getTime());
  }

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg shadow-2xl w-full max-w-3xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between p-5 border-b border-gray-200">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-indigo-100 rounded-lg flex items-center justify-center">
              <History className="text-indigo-700" size={20} />
            </div>
            <div>
              <h2 className="font-bold text-gray-900">
                Historia de timbres — {invoice.serie}-{String(invoice.folio).padStart(6, '0')}
              </h2>
              <p className="text-xs text-gray-500">
                CFDI tipo I (Ingreso) · P (Pago) · E (Egreso/NC) — Anexo 20
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-gray-100 rounded-lg"><X size={20} /></button>
        </div>

        {isLoading || !d ? (
          <div className="p-8 text-center text-gray-500">Cargando bitácora…</div>
        ) : (
          <div className="p-5">
            <div className="space-y-3">
              {rows.map((r, idx) => (
                <div key={idx} className="border border-gray-200 rounded-lg p-4 hover:bg-gray-50">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <span className={`px-2 py-1 rounded text-xs font-bold ${r.badgeBg} ${r.badgeText}`}>
                        {r.tipo}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-gray-900">{r.label} <span className="text-gray-500 font-normal">· {r.folio}</span></p>
                        <p className="text-xs text-gray-500 mt-0.5">Timbrado: {fmtDate(r.fecha)}</p>
                        <p className="text-xs font-mono text-indigo-700 mt-1 break-all">
                          {r.uuid || <span className="text-amber-600 italic font-sans">pendiente de timbrar</span>}
                        </p>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <p className={`font-bold ${r.tipo === 'E' ? 'text-rose-700' : 'text-gray-900'} ${r.isCancelled ? 'line-through opacity-60' : ''}`}>
                        {r.tipo === 'E' ? '−' : ''}$ {fmt(r.importe)}
                      </p>
                      {r.isCancelled && (
                        <span className="inline-block mt-1 px-2 py-0.5 bg-gray-200 text-gray-700 text-[10px] font-bold rounded uppercase">
                          Cancelado
                        </span>
                      )}
                      <div className="flex justify-end gap-3 mt-1 flex-wrap">
                        {r.uuid && r.onPdf && (
                          <button
                            type="button"
                            onClick={() => r.onPdf!().catch((e) => alert(e?.message || 'Error PDF'))}
                            className="text-xs text-red-600 hover:text-red-800 hover:underline inline-flex items-center gap-1"
                          >
                            <FileDown size={12} /> PDF
                          </button>
                        )}
                        {r.uuid && r.onXml && (
                          <button
                            type="button"
                            onClick={() => r.onXml!().catch((e) => alert(e?.message || 'Error XML'))}
                            className="text-xs text-emerald-700 hover:text-emerald-900 hover:underline inline-flex items-center gap-1"
                          >
                            <Download size={12} /> XML
                          </button>
                        )}
                        {/* Cancelar — solo NC y pagos, y solo si no están ya cancelados.
                           Se muestra AUN sin UUID (pagos/NC en DRAFT o modo mock) para
                           que la factura no quede bloqueada por comprobantes sin timbre. */}
                        {r.kind && r.id && !r.isCancelled && (
                          <button
                            type="button"
                            disabled={busyCancelId === r.id}
                            onClick={() =>
                              cancelDependent(r.kind!, r.id!, r.label, r.folio)
                            }
                            className="text-xs text-orange-600 hover:text-orange-800 hover:underline inline-flex items-center gap-1 disabled:opacity-50"
                          >
                            <Ban size={12} />
                            {busyCancelId === r.id ? 'Cancelando…' : 'Cancelar'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
              {rows.length === 0 && (
                <p className="text-center text-gray-500 italic p-6">
                  Esta factura no ha sido timbrada todavía.
                </p>
              )}
            </div>

            {/* Resumen abajo */}
            <div className="mt-5 pt-4 border-t border-gray-200 grid grid-cols-3 gap-3 text-sm">
              <div className="text-center"><p className="text-xs text-gray-500">Total facturado</p>
                <p className="font-bold text-gray-900">$ {fmt(d.totals.total)}</p></div>
              <div className="text-center"><p className="text-xs text-gray-500">Cobrado + NC</p>
                <p className="font-bold text-emerald-700">$ {fmt(Number(d.totals.paid) + Number(d.totals.credited))}</p></div>
              <div className="text-center"><p className="text-xs text-gray-500">Saldo</p>
                <p className={`font-bold ${d.totals.remaining <= 0.01 ? 'text-emerald-700' : 'text-amber-700'}`}>
                  $ {fmt(d.totals.remaining)}
                </p></div>
            </div>
          </div>
        )}

        <div className="flex justify-end p-5 border-t border-gray-200">
          <button onClick={onClose} className="px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50">
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone: 'slate' | 'emerald' | 'rose' | 'amber' }) {
  const map = {
    slate:   'bg-slate-50 text-slate-800 border-slate-200',
    emerald: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    rose:    'bg-rose-50 text-rose-800 border-rose-200',
    amber:   'bg-amber-50 text-amber-800 border-amber-200',
  } as const;
  return (
    <div className={`rounded-lg border p-3 ${map[tone]}`}>
      <p className="text-[10px] uppercase tracking-wider opacity-70">{label}</p>
      <p className="text-base font-bold">{value}</p>
    </div>
  );
}

/* ───────────── Vista previa del PDF ───────────── */

function PreviewModal({ url, filename, onClose }: { url: string; filename: string; onClose: () => void }) {
  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg shadow-2xl w-full max-w-5xl h-[90vh] flex flex-col">
        <div className="flex items-center justify-between p-4 border-b border-gray-200">
          <h2 className="font-bold text-gray-900 truncate">Vista previa — {filename}</h2>
          <div className="flex gap-2">
            <a href={url} download={filename}
              className="flex items-center gap-1 text-sm bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 rounded-lg">
              <FileDown size={14} /> Descargar
            </a>
            <button onClick={onClose} className="p-2 hover:bg-gray-100 rounded-lg"><X size={20} /></button>
          </div>
        </div>
        <iframe src={url} className="flex-1 w-full" title="PDF preview" />
      </div>
    </div>
  );
}

/* ───────────── Modal de cancelación ───────────── */

function CancelModal({
  invoice, onClose, onDone,
}: {
  invoice: Invoice;
  onClose: () => void;
  onDone: () => void;
}) {
  const [motivo, setMotivo] = useState('02');
  const [folioSustitucion, setFolioSustitucion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Cuando SW responde 404 (bug de vault en sandbox), ofrecemos "cancelar solo
  // local" para destrabar al usuario sin que tenga que volver a abrir el modal.
  const [estatusSat, setEstatusSat] = useState<any | null>(null);
  const [consultando, setConsultando] = useState(false);

  /* Se consulta a petición y no al abrir el modal: el servicio del SAT es lento
   * y se cae con frecuencia, así que esperar por él antes de mostrar la pantalla
   * convertiría una caída suya en una cancelación que no se puede ni intentar. */
  const consultarEstatus = async () => {
    setConsultando(true);
    try {
      const r: any = await api.estatusSat(invoice.id);
      setEstatusSat(r?.data || null);
    } catch (e: any) {
      setEstatusSat({
        encontrado: false,
        resumen: `No se pudo consultar: ${e.response?.data?.message || e.message}`,
      });
    } finally {
      setConsultando(false);
    }
  };

  const [showForceLocal, setShowForceLocal] = useState(false);

  const selected = CANCEL_REASONS.find((r) => r.key === motivo);
  const needsUUID = !!selected?.needsUUID;

  const doCancel = async (forceLocal: boolean) => {
    setError('');
    setShowForceLocal(false);
    if (needsUUID && !/^[A-Z0-9]{8}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{12}$/i.test(folioSustitucion.trim())) {
      setError('El motivo 01 requiere el UUID del CFDI que sustituye (formato 8-4-4-4-12).');
      return;
    }
    setBusy(true);
    try {
      const r = await api.cancelInvoice(
        invoice.id,
        motivo,
        needsUUID ? folioSustitucion.trim().toUpperCase() : undefined,
        forceLocal || undefined
      );
      alert(
        forceLocal
          ? (`✅ Factura cancelada solo localmente\n\n` +
             `Motivo: ${selected?.label}\n` +
             `⚠ El PAC/SAT NO fue notificado. Si el CFDI llegó al SAT, ` +
             `debes cancelarlo por otro medio (panel del PAC).`)
          : (`✅ Cancelación procesada\n\n` +
             `Motivo: ${selected?.label}\n` +
             (needsUUID ? `Sustitución de UUID: ${folioSustitucion.toUpperCase()}\n\n` : '\n') +
             (r.message || 'Estatus actualizado.'))
      );
      onDone();
    } catch (e: any) {
      const msg = e.response?.data?.message || e.message;
      setError(msg);
      // Si el error viene del PAC (404, "vault", "no encuentra"), ofrecemos
      // el bypass local — común en sandbox de SW.
      if (/404|vault|no encuentra|SW/i.test(msg)) {
        setShowForceLocal(true);
      }
    } finally {
      setBusy(false);
    }
  };

  const submit = () => doCancel(false);
  const submitForceLocal = () => doCancel(true);

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg shadow-2xl w-full max-w-lg">
        <div className="flex items-center justify-between p-5 border-b border-gray-200">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-orange-100 rounded-lg flex items-center justify-center">
              <Ban className="text-orange-600" size={20} />
            </div>
            <div>
              <h2 className="font-bold text-gray-900">Cancelar factura</h2>
              <p className="text-xs text-gray-500">Folio {invoice.serie}-{String(invoice.folio).padStart(6, '0')}</p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-gray-100 rounded-lg"><X size={20} /></button>
        </div>

        <div className="p-5 space-y-4">
          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 px-3 py-2 rounded text-sm">
              {error}
            </div>
          )}

          {/* QUÉ DICE EL SAT, ANTES DE INTENTAR.
              Cuando el SAT responde "No cancelable" no explica por qué, y hasta
              ahora había que salir al portal a pegar el UUID y luego adivinar
              cuál de los comprobantes relacionados seguía vigente. Esto lo
              pregunta desde aquí y lo traduce a una frase entendible. */}
          <div className="bg-slate-50 border border-slate-200 rounded p-3">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-medium text-slate-700">Estatus ante el SAT</span>
              <button
                type="button"
                onClick={consultarEstatus}
                disabled={consultando}
                className="text-xs px-3 py-1.5 rounded bg-slate-700 text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {consultando ? 'Consultando…' : 'Consultar'}
              </button>
            </div>
            {estatusSat && (
              <div className="mt-2 space-y-1">
                <p className="text-sm text-slate-800">{estatusSat.resumen}</p>
                {estatusSat.encontrado && (
                  <p className="text-[11px] text-slate-500">
                    Estado: <b>{estatusSat.estado}</b> · {estatusSat.esCancelable}
                    {estatusSat.estatusCancelacion ? ` · ${estatusSat.estatusCancelacion}` : ''}
                  </p>
                )}
              </div>
            )}
          </div>

          <label className="block">
            <span className="text-sm font-medium text-gray-700 block mb-1">
              Motivo de cancelación (Anexo 20 — c_MotivoCancelacion)
            </span>
            <select
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              className="input"
            >
              {CANCEL_REASONS.map((r) => (
                <option key={r.key} value={r.key}>{r.label}</option>
              ))}
            </select>
          </label>

          {needsUUID && (
            <div className="bg-amber-50 border border-amber-200 p-3 rounded space-y-2">
              <p className="text-sm font-semibold text-amber-900">⚠ Motivo 01 requiere sustitución</p>
              <p className="text-xs text-amber-800">
                Antes de cancelar con este motivo debes haber emitido y timbrado un nuevo CFDI que
                <b> sustituya</b> al actual. Captura aquí el UUID (Folio Fiscal) del CFDI sustituto.
              </p>
              <label className="block">
                <span className="text-xs font-medium text-amber-900 block mb-1">UUID de sustitución</span>
                <input
                  type="text"
                  value={folioSustitucion}
                  onChange={(e) => setFolioSustitucion(e.target.value)}
                  placeholder="XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX"
                  className="input font-mono text-xs uppercase"
                  maxLength={36}
                />
              </label>
            </div>
          )}

          <p className="text-xs text-gray-500">
            <b>Regla del SAT (RMF 2027, reglas 2.7.1.33 y 2.7.1.34):</b> el receptor tiene <b>3 días</b>
            para aceptar o rechazar; si no contesta, el SAT la da por aceptada. <b>No</b> hace falta su
            aceptación si la factura es de hasta <b>$1,000</b> (salvo complemento de pagos o combustibles),
            de egreso, de traslado, al público en general, a un extranjero, o si se cancela a más tardar
            el <b>día hábil siguiente</b> a su emisión. Si tiene comprobantes relacionados, esos se cancelan
            primero. El motivo 03 ("no se llevó a cabo la operación") se usa cuando no hubo intercambio comercial real.
          </p>
        </div>

        <div className="p-5 border-t border-gray-200 space-y-3">
          {showForceLocal && (
            <div className="bg-amber-50 border border-amber-200 rounded p-3 space-y-2">
              <p className="text-sm font-semibold text-amber-900">
                ⚠ El PAC no pudo procesar la cancelación
              </p>
              <p className="text-xs text-amber-800">
                Esto marca la factura como CANCELADA <b>sólo en el sistema</b>. Ante
                el SAT seguirá vigente.
              </p>
              <p className="text-xs text-amber-800">
                Úsalo únicamente si ya <b>verificaste el UUID en swpanel.mx</b> y
                confirmaste que el CFDI no existe ahí, o que ya lo cancelaste desde
                el panel del PAC. Si el comprobante sigue vivo ante el SAT y aquí
                aparece cancelado, la contabilidad deja de cuadrar con la
                declaración.
              </p>
              <button
                type="button"
                onClick={submitForceLocal}
                disabled={busy}
                className="w-full flex items-center justify-center gap-2 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-sm px-3 py-2 rounded"
              >
                <Ban size={14} />
                Cancelar solo localmente (sin llamar al PAC)
              </button>
            </div>
          )}
          <div className="flex gap-3">
            <button onClick={onClose}
              className="flex-1 px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50">
              No cancelar
            </button>
            <button onClick={submit} disabled={busy}
              className="flex-1 flex items-center justify-center gap-2 bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white px-4 py-2 rounded-lg">
              <Ban size={16} />
              {busy ? 'Procesando…' : 'Cancelar factura'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
