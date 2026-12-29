/**
 * Conciliación bancaria V1.2 — piezas de pantalla:
 *  - ModalComisionAsistida (§5.2): ventana flotante con fecha, banco, concepto, total, base/IVA,
 *    cuentas, RFC y UUID; «Vista previa de póliza» y «Confirmar registro». El IVA sale del CFDI
 *    o de lo que el usuario lea en su documento; sin CFDI, la documentación queda pendiente.
 *  - ModalPatronesComision (§5.1): los textos que SUGIEREN que un cargo es comisión.
 *  - ModalAltaCuentaBanco (§6): alta de cuenta bancaria con su cuenta contable sin salir de aquí.
 *  - PanelDudaBbva: movimientos cuyo lado (cargo/abono) el PDF no dijo; confirmar o voltear.
 *  - HistorialMovimiento (§8): método, versión del algoritmo, usuario y hora de cada paso.
 */
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { X, Eye, CheckCircle2, AlertTriangle, ArrowLeftRight, History, Plus } from 'lucide-react';
import api from '@/services/api';
import { ComboBuscable } from '@/components/ComboBuscable';
import { CampoFecha } from '@/components/CampoFecha';
import { avisar, confirmar } from '@/utils/avisos';

const money = (n: any) => Number(n || 0).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
const ddmm = (iso?: string | null) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})(.*)$/.exec(String(iso || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}${m[4]}` : '';
};
const msgErr = (e: any) => e?.response?.data?.message || e?.message || 'No se pudo.';

function Marco({ titulo, onClose, children, ancho = 'max-w-2xl' }: { titulo: string; onClose: () => void; children: any; ancho?: string }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-start justify-center overflow-y-auto p-4" onClick={onClose}>
      <div className={`bg-white rounded-xl shadow-xl w-full ${ancho} mt-10`} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3 border-b">
          <h3 className="font-semibold text-slate-800">{titulo}</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700"><X size={18} /></button>
        </div>
        <div className="p-5 space-y-3 text-sm">{children}</div>
      </div>
    </div>
  );
}

/* ════════════════════════ §5.2 COMISIÓN ASISTIDA ════════════════════════ */

export function ModalComisionAsistida({ movId, onClose, onListo }: { movId: string; onClose: () => void; onListo: () => void }) {
  const q = useQuery({ queryKey: ['comision-asistida', movId], queryFn: () => api.getComisionAsistida(movId) });
  const d: any = q.data?.data;
  const [fuente, setFuente] = useState<'CFDI' | 'DOCUMENTO' | 'SIN_DESGLOSE'>('SIN_DESGLOSE');
  const [uuid, setUuid] = useState('');
  const [iva, setIva] = useState('');
  const [ivaNota, setIvaNota] = useState('');
  const [previa, setPrevia] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (d?.candidatos?.length) { setFuente('CFDI'); setUuid(d.candidatos[0].uuid); }
  }, [d?.candidatos?.length]);
  useEffect(() => { setPrevia(null); setErr(''); }, [fuente, uuid, iva, ivaNota]);

  const cuerpo = () => ({ fuente, uuid: fuente === 'CFDI' ? uuid : null, iva: fuente === 'DOCUMENTO' ? Number(iva) : null, ivaNota });
  const verPrevia = async () => {
    setBusy(true); setErr('');
    try { setPrevia((await api.previaComision(movId, cuerpo())).data); } catch (e) { setErr(msgErr(e)); }
    setBusy(false);
  };
  const registrar = async () => {
    setBusy(true); setErr('');
    try {
      const r: any = (await api.registrarComision(movId, cuerpo())).data;
      avisar(`Comisión registrada: póliza #${r.folio}.${r.docPendiente ? ' La documentación (CFDI) queda pendiente.' : ''}`);
      onListo(); onClose();
    } catch (e) { setErr(msgErr(e)); }
    setBusy(false);
  };

  return (
    <Marco titulo="Registrar comisión bancaria" onClose={onClose}>
      {q.isLoading && <p className="text-gray-500">Cargando…</p>}
      {q.error && <p className="text-rose-700">{msgErr(q.error)}</p>}
      {d && (
        <>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs bg-slate-50 rounded p-3">
            <span className="text-gray-500">Fecha</span><span>{ddmm(d.movimiento.fecha)}</span>
            <span className="text-gray-500">Banco y cuenta</span><span>{d.banco.nombre} · {d.banco.alias}{d.banco.numero ? ` · ${d.banco.numero}` : ''}</span>
            <span className="text-gray-500">Concepto del banco</span><span>{d.movimiento.concepto}</span>
            <span className="text-gray-500">Importe {d.movimiento.esRetiro ? 'cobrado' : 'bonificado'}</span><b>{money(d.movimiento.total)}</b>
            <span className="text-gray-500">Cuenta de gasto</span><span>{d.cuentas.gastoCodigo ? `${d.cuentas.gastoCodigo} ${d.cuentas.gastoNombre || ''}` : <span className="text-rose-600">sin elegir («Cuentas de comisiones»)</span>}</span>
            <span className="text-gray-500">Cuenta de IVA acreditable</span><span>{d.cuentas.ivaCodigo ? `${d.cuentas.ivaCodigo} ${d.cuentas.ivaNombre || ''}` : <span className="text-gray-400">sin elegir</span>}</span>
            <span className="text-gray-500">Contrapartida (banco)</span><span>{d.banco.codigo ? `${d.banco.codigo} ${d.banco.cuentaNombre || ''}` : <span className="text-rose-600">la cuenta bancaria no tiene cuenta contable</span>}</span>
            <span className="text-gray-500">RFC</span><span>{d.movimiento.rfc || <span className="text-gray-400">no viene en el banco</span>}</span>
          </div>
          {d.movimiento.contabilizado && <p className="text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">Este movimiento ya está contabilizado o conciliado.</p>}
          {d.ivaAparte?.length > 0 && (
            <p className="text-xs text-sky-900 bg-sky-50 border border-sky-200 rounded p-2">
              El banco cargó IVA aparte ese día ({d.ivaAparte.map((x: any) => money(x.retiro)).join(', ')}). Ése se registra en su propio renglón
              como «IVA comisión»; aquí usa «sin desglose» para no contarlo dos veces.
            </p>
          )}

          <div className="space-y-2">
            <p className="font-medium text-slate-700">¿De dónde sale el desglose?</p>
            <label className="flex items-start gap-2">
              <input type="radio" checked={fuente === 'CFDI'} onChange={() => setFuente('CFDI')} disabled={!d.candidatos.length && !uuid} />
              <span>Del CFDI del banco {d.candidatos.length ? `(${d.candidatos.length} candidato(s) por importe y fecha)` : '(no se encontró ninguno por importe y fecha; puedes escribir el UUID)'}</span>
            </label>
            {fuente === 'CFDI' || !d.candidatos.length ? (
              <div className="pl-6 space-y-1">
                {d.candidatos.map((c: any) => (
                  <label key={c.uuid} className="flex items-center gap-2 text-xs">
                    <input type="radio" checked={uuid === c.uuid} onChange={() => { setFuente('CFDI'); setUuid(c.uuid); }} />
                    <span className="font-mono">{c.uuid.slice(0, 8)}…</span> {ddmm(c.fecha)} · {c.rfc} {c.nombre} · total {money(c.total)} · IVA {c.iva === null ? 'sin nodo' : money(c.iva)}
                  </label>
                ))}
                <input value={uuid} onChange={(e) => { setUuid(e.target.value.trim()); if (e.target.value.trim()) setFuente('CFDI'); }}
                  placeholder="…o escribe el UUID" className="border rounded px-2 py-1 text-xs w-full font-mono" />
              </div>
            ) : null}
            <label className="flex items-start gap-2">
              <input type="radio" checked={fuente === 'DOCUMENTO'} onChange={() => setFuente('DOCUMENTO')} />
              <span>Según mi documento (el estado de cuenta u otro comprobante trae el IVA desglosado)</span>
            </label>
            {fuente === 'DOCUMENTO' && (
              <div className="pl-6 grid grid-cols-2 gap-2">
                <label className="text-xs">IVA que trae el documento
                  <input value={iva} onChange={(e) => setIva(e.target.value)} inputMode="decimal" className="border rounded px-2 py-1 w-full" />
                </label>
                <label className="text-xs">¿Qué documento?
                  <input value={ivaNota} onChange={(e) => setIvaNota(e.target.value)} placeholder="estado de cuenta, pág. 3" className="border rounded px-2 py-1 w-full" />
                </label>
              </div>
            )}
            <label className="flex items-start gap-2">
              <input type="radio" checked={fuente === 'SIN_DESGLOSE'} onChange={() => setFuente('SIN_DESGLOSE')} />
              <span>Sin desglose: todo al gasto, y la documentación queda <b>pendiente</b>. NEXO no calcula el IVA por su cuenta.</span>
            </label>
          </div>

          {err && <p className="text-rose-700 bg-rose-50 border border-rose-200 rounded p-2">{err}</p>}
          {previa && (
            <div className="border rounded">
              <table className="w-full text-xs tabular-nums">
                <thead className="bg-gray-50 text-gray-600"><tr><th className="text-left px-2 py-1">Cuenta</th><th className="text-right px-2 py-1">Cargo</th><th className="text-right px-2 py-1">Abono</th></tr></thead>
                <tbody className="divide-y">
                  {previa.lineas.map((l: any, i: number) => (
                    <tr key={i}><td className="px-2 py-1">{l.codigo} {l.nombre}</td><td className="px-2 py-1 text-right">{l.cargo ? money(l.cargo) : ''}</td><td className="px-2 py-1 text-right">{l.abono ? money(l.abono) : ''}</td></tr>
                  ))}
                </tbody>
              </table>
              <p className="text-xs text-gray-600 px-2 py-1">Base {money(previa.base)} · IVA {money(previa.iva)} · total {money(previa.total)}
                {previa.uuid ? ` · UUID ${previa.uuid}` : ' · sin CFDI: documentación pendiente'}</p>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button onClick={onClose} className="border rounded px-3 py-1.5">Cancelar</button>
            <button onClick={verPrevia} disabled={busy || d.movimiento.contabilizado} className="border rounded px-3 py-1.5 flex items-center gap-1 disabled:opacity-50"><Eye size={14} /> Vista previa de póliza</button>
            <button onClick={registrar} disabled={busy || !previa || d.movimiento.contabilizado}
              title={previa ? '' : 'Primero mira la vista previa'}
              className="bg-emerald-600 text-white rounded px-3 py-1.5 flex items-center gap-1 disabled:opacity-50"><CheckCircle2 size={14} /> Confirmar registro</button>
          </div>
        </>
      )}
    </Marco>
  );
}

/* ═══════════════════════ §5.1 PATRONES DE COMISIÓN ═══════════════════════ */

export function ModalPatronesComision({ onClose, onGuardado }: { onClose: () => void; onGuardado: () => void }) {
  const q = useQuery({ queryKey: ['patrones-comision'], queryFn: () => api.getPatronesComision() });
  const [txt, setTxt] = useState<string | null>(null);
  const actual: string[] = q.data?.data?.patrones || [];
  const valor = txt ?? actual.join('\n');
  const guardar = async (restablecer = false) => {
    try {
      await api.setPatronesComision(restablecer ? null : valor.split('\n').map((s) => s.trim()).filter(Boolean));
      onGuardado(); onClose();
    } catch (e) { avisar(msgErr(e)); }
  };
  return (
    <Marco titulo="Textos que sugieren comisión" onClose={onClose} ancho="max-w-md">
      <p className="text-xs text-gray-600">Uno por renglón. Si el concepto del banco contiene uno de estos textos, el filtro «Comisiones bancarias»
        lo enseña. Sólo <b>sugiere</b>: nada se registra sin que tú lo confirmes. No pongas «SPEI» o «TRANSFERENCIA» solos: casi todo es una transferencia.</p>
      {q.data?.data?.deFabrica && <p className="text-xs text-gray-500">Hoy se usan los de fábrica.</p>}
      <textarea value={valor} onChange={(e) => setTxt(e.target.value)} rows={8} className="border rounded w-full px-2 py-1 font-mono text-xs" />
      <div className="flex justify-between">
        <button onClick={() => guardar(true)} className="text-xs text-gray-600 underline">Volver a los de fábrica</button>
        <div className="flex gap-2">
          <button onClick={onClose} className="border rounded px-3 py-1.5">Cancelar</button>
          <button onClick={() => guardar(false)} className="bg-blue-600 text-white rounded px-3 py-1.5">Guardar</button>
        </div>
      </div>
    </Marco>
  );
}

/* ═══════════════════════ §6 ALTA DE CUENTA BANCARIA ═══════════════════════ */

export function ModalAltaCuentaBanco({ onClose, onListo }: { onClose: () => void; onListo: (id: string) => void }) {
  const q = useQuery({ queryKey: ['alta-cuenta-apoyo'], queryFn: () => api.getApoyoAltaCuenta() });
  const a: any = q.data?.data || { bancos: [], cuentas: [], agrupadores: [] };
  const [f, setF] = useState<any>({ tipo: 'CHEQUES', moneda: 'MXN', activa: true, modo: 'existente' });
  const [sug, setSug] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));

  const tipoCta = f.tipo === 'TARJETA_CREDITO' ? 'PASIVO' : 'ACTIVO';
  const detalle = a.cuentas.filter((c: any) => c.tipo === tipoCta && !c.tiene_hijas);
  const padres = a.cuentas.filter((c: any) => c.tipo === tipoCta);
  const elegida = a.cuentas.find((c: any) => c.id === f.cuentaContableId);
  const opc = (lista: any[]) => lista.map((c: any) => ({ valor: c.id, etiqueta: `${c.codigo} ${c.nombre}${c.codigo_agrupador ? ` · SAT ${c.codigo_agrupador}` : ''}${c.ligada_a ? ` · usada por ${c.ligada_a}` : ''}` }));

  useEffect(() => {
    if (f.modo !== 'nueva' || !f.parentId) { setSug(null); return; }
    api.getAgrupadorSugerido(f.parentId).then((r: any) => {
      setSug(r.data);
      if (r.data?.codigo) setF((x: any) => (x.codigoAgrupador ? x : { ...x, codigoAgrupador: r.data.codigo }));
    }).catch(() => setSug(null));
  }, [f.modo, f.parentId]);

  const guardar = async (aunqueLigada = false) => {
    setBusy(true); setErr('');
    const banco = a.bancos.find((b: any) => b.code === f.bancoClave);
    try {
      const r: any = (await api.altaCuentaBancaria({
        bancoClave: f.bancoClave, bancoNombre: banco?.name || f.bancoNombre, alias: f.alias, numeroCuenta: f.numeroCuenta,
        clabe: f.clabe, moneda: f.moneda, tipo: f.tipo, fechaInicio: f.fechaInicio, activa: f.activa,
        cuentaContableId: f.modo === 'existente' ? f.cuentaContableId : null,
        nueva: f.modo === 'nueva' ? { parentId: f.parentId, nombre: f.nombreCuenta || f.alias, codigoAgrupador: f.codigoAgrupador || null } : null,
        aunqueLigada,
      })).data;
      if (r.requiereConfirmar) {
        setBusy(false);
        if (await confirmar(`${r.advertencia}\n\n¿Usarla de todos modos?`)) return guardar(true);
        return;
      }
      avisar(`Cuenta «${r.cuenta.alias}» dada de alta${r.cuentaContable ? ` con la cuenta contable ${r.cuentaContable.codigo}` : ''}.`);
      onListo(r.cuenta.id); onClose();
    } catch (e) { setErr(msgErr(e)); }
    setBusy(false);
  };

  const clabeOk = !f.clabe || /^\d{18}$/.test(String(f.clabe).replace(/\D/g, ''));
  return (
    <Marco titulo="Agregar cuenta bancaria" onClose={onClose}>
      <div className="grid grid-cols-2 gap-3">
        <label className="text-xs col-span-2">Banco
          <ComboBuscable opciones={a.bancos.map((b: any) => ({ valor: b.code, etiqueta: `${b.code} · ${b.name}` }))}
            value={f.bancoClave} onChange={(v) => set('bancoClave', v)} placeholder="Escribe el banco…" />
        </label>
        <label className="text-xs">Nombre de la cuenta
          <input value={f.alias || ''} onChange={(e) => set('alias', e.target.value)} placeholder="BBVA nómina" className="border rounded px-2 py-1 w-full" />
        </label>
        <label className="text-xs">Número o últimos dígitos
          <input value={f.numeroCuenta || ''} onChange={(e) => set('numeroCuenta', e.target.value)} className="border rounded px-2 py-1 w-full" />
        </label>
        <label className="text-xs">CLABE (opcional)
          <input value={f.clabe || ''} onChange={(e) => set('clabe', e.target.value)} inputMode="numeric" className={`border rounded px-2 py-1 w-full ${clabeOk ? '' : 'border-rose-400'}`} />
          {!clabeOk && <span className="text-rose-600">Son 18 dígitos</span>}
        </label>
        <label className="text-xs">Tipo
          <select value={f.tipo} onChange={(e) => { set('tipo', e.target.value); set('cuentaContableId', ''); set('parentId', ''); }} className="border rounded px-2 py-1 w-full">
            <option value="CHEQUES">Cheques</option><option value="INVERSION">Inversión</option><option value="TARJETA_CREDITO">Tarjeta de crédito</option>
          </select>
        </label>
        <label className="text-xs">Moneda
          <select value={f.moneda} onChange={(e) => set('moneda', e.target.value)} className="border rounded px-2 py-1 w-full">
            <option>MXN</option><option>USD</option><option>EUR</option><option>GBP</option>
          </select>
        </label>
        <label className="text-xs">Inicio de uso (opcional)
          <CampoFecha value={f.fechaInicio || ''} onChange={(v: string) => set('fechaInicio', v)} />
        </label>
        <label className="text-xs flex items-center gap-2 mt-4">
          <input type="checkbox" checked={f.activa} onChange={(e) => set('activa', e.target.checked)} /> Activa
        </label>
      </div>

      <div className="border-t pt-3 space-y-2">
        <p className="font-medium text-slate-700">Cuenta contable ({tipoCta === 'ACTIVO' ? 'activo, deudora' : 'pasivo, acreedora'})</p>
        <div className="flex gap-4 text-xs">
          <label className="flex items-center gap-1"><input type="radio" checked={f.modo === 'existente'} onChange={() => set('modo', 'existente')} /> Elegir una del catálogo</label>
          <label className="flex items-center gap-1"><input type="radio" checked={f.modo === 'nueva'} onChange={() => set('modo', 'nueva')} /> Crear una subcuenta nueva</label>
        </div>
        {f.modo === 'existente' ? (
          <>
            <ComboBuscable opciones={opc(detalle)} value={f.cuentaContableId} onChange={(v) => set('cuentaContableId', v)} placeholder="Escribe código o nombre…" />
            {elegida && (
              <p className="text-xs text-gray-600">
                {elegida.codigo} {elegida.nombre} · {elegida.naturaleza} · agrupador SAT {elegida.codigo_agrupador ? `${elegida.codigo_agrupador} ${elegida.agrupador_nombre || ''}` : <span className="text-amber-700">sin agrupador</span>}
                {elegida.ligada_a && <span className="text-amber-700"> · ya la usa «{elegida.ligada_a}»</span>}
              </p>
            )}
          </>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs col-span-2">Cuelga de
              <ComboBuscable opciones={opc(padres)} value={f.parentId} onChange={(v) => { set('parentId', v); set('codigoAgrupador', ''); }} placeholder="La cuenta de bancos de tu catálogo…" />
            </label>
            <label className="text-xs">Nombre de la subcuenta
              <input value={f.nombreCuenta ?? f.alias ?? ''} onChange={(e) => set('nombreCuenta', e.target.value)} className="border rounded px-2 py-1 w-full" />
            </label>
            <label className="text-xs">Código agrupador SAT
              <select value={f.codigoAgrupador || ''} onChange={(e) => set('codigoAgrupador', e.target.value)} className="border rounded px-2 py-1 w-full">
                <option value="">— sin agrupador —</option>
                {a.agrupadores.map((g: any) => <option key={g.codigo} value={g.codigo}>{g.codigo} {g.nombre}</option>)}
              </select>
              {sug && <span className="text-gray-500">Sugerido: {sug.codigo || 'ninguno'} ({sug.motivo}). Confírmalo o elige otro.</span>}
            </label>
            <p className="col-span-2 text-[11px] text-gray-500">El número de la subcuenta lo pone el catálogo según su máscara. NEXO no impone agrupadores: la sugerencia sale de tu propio catálogo.</p>
          </div>
        )}
      </div>

      {err && <p className="text-rose-700 bg-rose-50 border border-rose-200 rounded p-2">{err}</p>}
      <div className="flex justify-end gap-2">
        <button onClick={onClose} className="border rounded px-3 py-1.5">Cancelar</button>
        <button onClick={() => guardar(false)} disabled={busy || !f.bancoClave || !f.alias || !clabeOk}
          className="bg-blue-600 text-white rounded px-3 py-1.5 flex items-center gap-1 disabled:opacity-50"><Plus size={14} /> Dar de alta</button>
      </div>
    </Marco>
  );
}

/* ═══════════════════════ BBVA: MOVIMIENTOS EN DUDA ═══════════════════════ */

export function PanelDudaBbva({ estadoId, onCambio }: { estadoId: string; onCambio: () => void }) {
  const q = useQuery({ queryKey: ['bancos-duda', estadoId], queryFn: () => api.getMovimientosEnDuda(estadoId), enabled: !!estadoId, retry: false });
  const lista: any[] = q.data?.data || [];
  const [busy, setBusy] = useState('');
  if (!lista.length) return null;
  const resolver = async (m: any, voltear: boolean) => {
    if (voltear && !(await confirmar(`¿Voltear «${m.concepto}» de ${m.retiro > 0 ? 'cargo a abono' : 'abono a cargo'}? Se recalcula el saldo del estado; si lo volteas mal, deja de cuadrar.`))) return;
    setBusy(m.id);
    try {
      const r: any = (await api.resolverDudaMovimiento(m.id, voltear)).data;
      avisar(r.cuadra === null ? 'Listo.' : r.cuadra ? 'Listo: el estado cuadra contra el saldo final.' : `Listo, pero el estado NO cuadra: diferencia ${money(r.diferencia)}.`);
      q.refetch(); onCambio();
    } catch (e) { avisar(msgErr(e)); }
    setBusy('');
  };
  return (
    <div className="bg-amber-50 border border-amber-300 rounded-lg p-3 text-sm">
      <p className="font-medium text-amber-900 flex items-center gap-1.5"><AlertTriangle size={15} /> {lista.length} movimiento(s) con el lado en duda</p>
      <p className="text-xs text-amber-900 mb-2">El PDF no dijo si son cargo o abono y el saldo no alcanzó a decidirlo. Revísalos contra tu estado de cuenta: confírmalos como están o voltéalos.</p>
      <ul className="space-y-1">
        {lista.map((m) => (
          <li key={m.id} className="flex items-center gap-2 text-xs bg-white rounded border px-2 py-1">
            <span className="w-20">{ddmm(m.fecha)}</span>
            <span className="flex-1 truncate" title={m.concepto}>{m.concepto}</span>
            <span className={`tabular-nums ${m.retiro > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>{m.retiro > 0 ? `cargo ${money(m.retiro)}` : `abono ${money(m.deposito)}`}</span>
            <button disabled={!!busy} onClick={() => resolver(m, false)} className="border rounded px-2 py-0.5 hover:bg-gray-50">Está bien</button>
            <button disabled={!!busy} onClick={() => resolver(m, true)} className="border border-amber-400 rounded px-2 py-0.5 hover:bg-amber-100 flex items-center gap-1"><ArrowLeftRight size={12} /> Voltear</button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ═══════════════════════ §8 HISTORIAL DEL MOVIMIENTO ═══════════════════════ */

const ACCION: Record<string, string> = {
  CONCILIAR: 'Conciliado', DESHACER: 'Deshecho', REGISTRAR: 'Registrado', DESREGISTRAR: 'Póliza quitada',
  VOLTEAR_LADO: 'Lado volteado', CONFIRMAR_LADO: 'Lado confirmado',
};
const METODO: Record<string, string> = {
  AUTO_EXACTO: 'automático exacto', AUTO_TOLERANCIA: 'automático (±10¢)', MANUAL: 'manual', REGISTRO_ASISTIDO: 'registro asistido',
};

export function HistorialMovimiento({ movId, metodo, algoritmo, docPendiente }: { movId: string; metodo?: string | null; algoritmo?: string | null; docPendiente?: boolean }) {
  const [abierto, setAbierto] = useState(false);
  const q = useQuery({ queryKey: ['historial-mov', movId], queryFn: () => api.getHistorialMovimiento(movId), enabled: abierto });
  const lista: any[] = q.data?.data || [];
  return (
    <div className="text-xs text-gray-600 space-y-1">
      {(metodo || algoritmo || docPendiente) && (
        <p>
          {metodo && <>Método: <b>{METODO[metodo] || metodo}</b>. </>}
          {algoritmo && <>Algoritmo: <span className="font-mono">{algoritmo}</span>. </>}
          {docPendiente && <span className="text-amber-700 font-medium">Documentación (CFDI) pendiente.</span>}
        </p>
      )}
      <button onClick={() => setAbierto(!abierto)} className="flex items-center gap-1 text-primary hover:underline"><History size={12} /> {abierto ? 'Ocultar historial' : 'Ver historial'}</button>
      {abierto && (
        lista.length === 0 ? <p className="text-gray-400">Sin historial (las conciliaciones anteriores al 29/12/2026 no lo guardaban).</p> : (
          <ul className="space-y-0.5">
            {lista.map((h) => (
              <li key={h.id}>{ddmm(h.cuando)} · <b>{ACCION[h.accion] || h.accion}</b>{h.metodo ? ` (${METODO[h.metodo] || h.metodo})` : ''}
                {h.algoritmo ? ` · ${h.algoritmo}` : ''}{h.libro_importe != null ? ` · libro ${money(h.libro_importe)} ${ddmm(h.libro_fecha)}` : ''}
                {h.usuario ? ` · ${h.usuario}` : ''}{h.revierte_id ? ` · revierte #${h.revierte_id}` : ''}</li>
            ))}
          </ul>
        )
      )}
    </div>
  );
}
